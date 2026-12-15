// mcp-schema-handler-agree.test.mjs — #7227: a declared schema arg and its handler agree (hunt #7225 rows 4-8).
// No Chromium, no network: fake jobs, stub pages, fake MCP wrapper.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, extrasCtx, rpc } from "../helpers/apex-tools-mcp.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const body = (r) => JSON.parse(r.content[0].text);

test("apex_job_cancel {dryRun:true} previews and leaves the job running", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const root = fs.mkdtempSync(path.join(ROOT, "artifacts", "mcp-cancel-dry-"));
  const sleeper = spawn("sleep", ["60"], { stdio: "ignore" });
  const argv = process.argv[2];
  try {
    process.argv[2] = "call";
    const ex = createExtras(extrasCtx({ ROOT: root, spawnJob: () => {
      const child = new EventEmitter(); child.pid = sleeper.pid; child.unref = () => {};
      child.stdin = Object.assign(new EventEmitter(), { end() {} });
      return child;
    } }).ctx);
    const started = body(ex.handlers.apex_job_start({ kind: "parts_sweep" }));
    assert.equal(started.ok, true, JSON.stringify(started));
    const dry = body(await ex.handlers.apex_job_cancel({ jobId: started.jobId, dryRun: true }));
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.jobId, started.jobId);
    assert.equal(dry.state, "running");
    assert.equal(dry.wouldCancel, true);
    assert.equal(sleeper.exitCode, null, "the preview did not signal the job");
    assert.equal(sleeper.signalCode, null);
    assert.equal(body(ex.handlers.apex_job_status({ jobId: started.jobId })).state, "running");
  } finally { process.argv[2] = argv; sleeper.kill("SIGKILL"); fs.rmSync(root, { recursive: true, force: true }); }
});

test("ui-tools schemas declare no arg the dispatcher always refuses", async () => {
  const { UI_INSPECT_SCHEMA, UI_DIFF_SCHEMA, UI_MISSION_SCHEMA } = await import("../../tools/mcp/ui-tools.mjs");
  for (const s of [UI_INSPECT_SCHEMA, UI_DIFF_SCHEMA, UI_MISSION_SCHEMA]) {
    assert.ok(!("target" in s.properties) && !("url" in s.properties), "deploy/url are always refused, so not advertised");
  }
  assert.match(UI_MISSION_SCHEMA.properties.timeoutSeconds.description, /enforced.*replay CLI.*after the page boots/i);
});

test("lsp_symbols with an offset past the last row says so, not 'no symbol matches'", async () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/mcp/lsp-mcp.mjs"), "utf8");
  assert.match(src, /offset \$\{offset\} is past the last of \$\{all\.length\}/);
});

test("probe --json prints a 5000-char evaluate result in full", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "mcp-probe-json-"));
  try {
    const fake = path.join(dir, "fake-mcp.cjs");
    const big = "x".repeat(5000);
    fs.writeFileSync(fake, `#!/usr/bin/env node
let b = "";
process.stdin.on("data", d => { b += d; let i; while ((i = b.indexOf("\\n")) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); if (!l.trim()) continue;
  const m = JSON.parse(l); if (m.id == null) continue;
  const text = m.method === "tools/call" && m.params.name === "evaluate_script" ? ${JSON.stringify(big)} : "ok";
  console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/list" ? { tools: [] } : { content: [{ type: "text", text }] } })); } });
`, { mode: 0o755 });
    const run = (flags) => spawnSync(process.execPath, [path.join(ROOT, "tools/mcp/mcp-cli.mjs"), "probe", "--wait", "0", "--eval", "1", ...flags],
      { encoding: "utf8", env: { ...cleanEnv(), APEX_MCP_WRAPPER: fake }, timeout: 30000 });
    const cut = run([]), full = run(["--json"]);
    assert.ok(!cut.stdout.includes(big), "default output is cut at 2500");
    assert.ok(full.stdout.includes(big), `--json prints it whole: ${full.stdout.length} ${full.stderr.slice(0, 200)}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("browser-http: eval of undefined keeps text, a hung eval cannot hang close(), opens are serialised", async () => {
  const { startBrowserMcp } = await import("../../tools/mcp/browser-http.mjs");
  let contexts = 0, evalImpl = () => undefined;
  const page = { url: () => "x", evaluate: (...a) => evalImpl(...a) };
  const deps = {
    startStaticServer: async () => ({ url: "http://127.0.0.1:1/", close: async () => {} }),
    launchChromium: async () => ({ close: async () => {} }),
    openBrycePhone: async () => { contexts++; await new Promise((r) => setTimeout(r, 20)); return { context: { close: async () => {} }, page }; },
    gotoGame: async () => {}, installProbeInit: async () => {},
  };
  const mcp = await startBrowserMcp({ port: 0, token: "t", deps, evalTimeoutMs: 100 });
  const call = async (name, args = {}) => {
    const res = await fetch(mcp.url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer t" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    return res.json();
  };
  try {
    page.evaluate = (f) => (typeof f === "function" ? { title: "", apex: true } : evalImpl(f));
    await Promise.all([call("browser_open"), call("browser_open")]);
    assert.equal(contexts, 1, "concurrent opens build one context");
    const u = await call("browser_eval", { expression: "undefined" });
    assert.equal(typeof u.result.content[0].text, "string");
    evalImpl = () => new Promise(() => {});
    const hung = await call("browser_eval", { expression: "while(1){}" });
    assert.ok(hung.error || hung.result?.isError, "a never-settling eval is reported, not awaited forever");
  } finally {
    await Promise.race([mcp.close(), new Promise((_, rej) => setTimeout(() => rej(new Error("close() hung")), 3000))]);
  }
});

test("apex_job_status wait schema maximum equals the handler cap", async () => {
  const { JOB_STATUS_WAIT_MAX } = await import("../../tools/mcp/apex-extras.mjs");
  const listed = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }])[0].result.tools;
  const wait = listed.find((tool) => tool.name === "apex_job_status").inputSchema.properties.wait;
  assert.equal(wait.maximum, JOB_STATUS_WAIT_MAX);
  assert.equal(JOB_STATUS_WAIT_MAX, 45);
  assert.equal(JOB_STATUS_WAIT_MAX <= 100, true);
  const hinted = [];
  let examples = 0;
  for (const name of fs.readdirSync(path.join(ROOT, "tools/mcp"))) {
    if (!name.endsWith(".mjs")) continue;
    const text = fs.readFileSync(path.join(ROOT, "tools/mcp", name), "utf8");
    for (const match of text.matchAll(/apex_job_status \{jobId, wait:(\d+)\}/g)) hinted.push(`${name} wait:${match[1]}`);
    for (const _hit of text.matchAll(/apex_job_status \{jobId, wait:\$\{JOB_STATUS_WAIT_MAX\}\}/g)) examples += 1;
  }
  assert.deepEqual(hinted, []);
  assert.equal(examples, 4);
});

const SCHEMA_COMBINATORS = ["anyOf", "oneOf", "allOf"];

test("js-debugger and lsp published inputSchema omit top-level JSON Schema combinators", async () => {
  const { TOOLS: dbgTools } = await import("../../tools/mcp/js-debugger-mcp.mjs");
  const { TOOLS: lspTools } = await import("../../tools/mcp/lsp-mcp.mjs");
  for (const tool of [...dbgTools, ...lspTools]) {
    for (const key of SCHEMA_COMBINATORS) assert.equal(Object.hasOwn(tool.inputSchema, key), false, `${tool.name}.${key}`);
  }
});

test("js-debugger and lsp_outline handlers reject {} before handler preconditions", async () => {
  const { TOOLS: dbgTools, validate } = await import("../../tools/mcp/js-debugger-mcp.mjs");
  for (const name of ["debugger_source", "debugger_node_test"]) {
    const tool = dbgTools.find(entry => entry.name === name);
    assert.ok(tool.requiredAnyOf?.length, name);
    assert.throws(() => validate(tool, {}), /Missing argument/);
  }
  const { TOOLS: lspTools, callTool } = await import("../../tools/mcp/lsp-mcp.mjs");
  const outline = lspTools.find(entry => entry.name === "lsp_outline");
  assert.ok(outline.requiredOneOf?.length, "lsp_outline");
  const never = { prepare() { throw Error("must not start tsc"); } };
  const empty = await callTool(never, "lsp_outline", {});
  assert.equal(empty.isError, true);
  assert.match(empty.content[0].text, /Missing argument: symbol/);
});

test("#11187: the lsp and js-debugger listings drop handler-only keys, and the handlers still enforce them", async () => {
  const lsp = await import("../../tools/mcp/lsp-mcp.mjs");
  const dbg = await import("../../tools/mcp/js-debugger-mcp.mjs");
  // #12228 Shape A: apex-lsp lists its two routers; the ten route names stay in TOOLS, callable and unlisted.
  assert.deepEqual(lsp.LISTED_TOOLS.map(t => t.name), ["lsp", "lsp_diagnostics"]);
  assert.deepEqual(dbg.LISTED_TOOLS.map(t => t.name), dbg.TOOLS.map(t => t.name));
  for (const [listed, full] of [[lsp.LISTED_TOOLS, lsp.ROUTERS], [dbg.LISTED_TOOLS, dbg.TOOLS]]) {
    for (const [i, tool] of listed.entries()) {
      assert.deepEqual(tool.inputSchema.required, full[i].inputSchema.required, `${tool.name} required`);
      assert.deepEqual(Object.keys(tool.inputSchema.properties), Object.keys(full[i].inputSchema.properties), `${tool.name} properties`);
      assert.equal("requiredOneOf" in tool || "requiredAnyOf" in tool, false, tool.name);
    }
  }
  const lspText = JSON.stringify(lsp.LISTED_TOOLS), dbgText = JSON.stringify(dbg.LISTED_TOOLS);
  const carried = ["minLength", "maxLength", "minimum", "maximum", "destructiveHint", "ONE-based"].filter(key => lspText.split(key).length > 1);
  assert.deepEqual(carried, [], "apex-lsp listing carries handler-only bounds or repeated prose");
  let started = 0;
  const never = { prepare() { started++; throw Error("must not start tsc"); } };
  const long = await lsp.callTool(never, "lsp_symbols", { query: "x".repeat(401) });
  const low = await lsp.callTool(never, "lsp_symbols", { query: "G", limit: 0 });
  assert.deepEqual([long.isError, low.isError, started], [true, true, 0], "out-of-bound args are refused before tsc starts");
  assert.equal(dbgText.split("ONE-based").length, 1, "js-debugger listing repeats ONE-based");
});

test("#12228: lsp {op} and lsp_diagnostics {mode} reach every route, and every old lsp_* name still resolves", async () => {
  const lsp = await import("../../tools/mcp/lsp-mcp.mjs");
  const routes = lsp.TOOLS.map(t => t.name);
  assert.deepEqual([...Object.values(lsp.LSP_OPS), ...Object.values(lsp.DIAGNOSTIC_MODES)].sort(), [...routes].sort(), "every route sits behind a router");
  // The router's flat schema carries every field of every route it runs, so a schema-aware client can send it.
  const flat = name => Object.keys(lsp.LISTED_TOOLS.find(t => t.name === name).inputSchema.properties);
  for (const [router, map] of [["lsp", lsp.LSP_OPS], ["lsp_diagnostics", lsp.DIAGNOSTIC_MODES]]) {
    for (const route of Object.values(map)) for (const key of Object.keys(lsp.TOOLS.find(t => t.name === route).inputSchema.properties)) {
      assert.ok(flat(router).includes(key), `${router} lacks ${route}.${key}`);
    }
    assert.equal(JSON.stringify(lsp.LISTED_TOOLS.find(t => t.name === router).inputSchema).includes('"oneOf"'), false);
  }
  const never = { prepare() { throw Error("must not start tsc"); } };
  const text = async (name, args) => { const r = await lsp.callTool(never, name, args); return [r.isError, r.content[0].text]; };
  // An old name and its op refuse the same bad call the same way: the name resolved to a handler, not "Unknown tool".
  for (const [op, route] of Object.entries(lsp.LSP_OPS)) {
    const [oldError, oldText] = await text(route, { bogus: 1 });
    const [newError, newText] = await text("lsp", { op, bogus: 1 });
    assert.deepEqual([oldError, newError], [true, true], route);
    assert.equal(oldText.startsWith("Unknown argument: bogus; valid: "), true, route);
    assert.equal(newText, oldText.replace("Unknown argument:", `Unknown argument for lsp op ${op}:`), op);
  }
  assert.deepEqual(await text("lsp_diagnostics_change", { bogus: 1 }), [true, "Unknown argument: bogus; valid: dryRun, includeDependents, maxFiles, budgetMs"]);
  assert.equal((await text("lsp_diagnostics", { mode: "change", file: "js/core/log.js" }))[1].split(";")[0], "Unknown argument for lsp_diagnostics mode change: file");
  assert.deepEqual(await text("lsp_diagnostics", {}), [true, "Missing argument for lsp_diagnostics mode file: file"]);
  assert.equal((await text("lsp", {}))[1], "Missing argument: op; op must be one of: definition, references, callers, outline, symbols, hover, edges, batch");
  assert.equal((await text("lsp", { op: "grep" }))[1].split(";")[0], "Unknown op");
  assert.deepEqual(await text("lsp", { op: "symbols" }), [true, "Missing argument for lsp op symbols: query"]);
  assert.deepEqual(await text("lsp_no_such", {}), [true, "Unknown tool: lsp_no_such"]);
  // A batch item names its op; the old {tool} item still runs.
  const batch = await lsp.callTool(never, "lsp", { op: "batch", queries: [{ id: "a", op: "symbols", args: { bogus: 1 } }, { id: "b", tool: "lsp_hover", args: { bogus: 1 } }, { id: "c", op: "edges" }] });
  assert.deepEqual(batch.structuredContent.items.map(item => [item.tool, item.text.split(";")[0]]),
    [["lsp_symbols", "Unknown argument: bogus"], ["lsp_hover", "Unknown argument: bogus"], [null, "Tool must be one of: lsp_definition, lsp_references, lsp_callers, lsp_outline, lsp_symbols, lsp_hover (as op: definition, references, callers, outline, symbols, hover)"]]);
});
