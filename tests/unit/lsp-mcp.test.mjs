// apex-lsp (tools/mcp/lsp-mcp.mjs) driven as an MCP CLIENT drives it — stdio
// JSON-RPC, initialize → tools/list → tools/call — against the REAL js/ tree and
// TypeScript 7's native `tsc --lsp`. Proves cross-file definition, semantic
// references and workspace symbols resolve for script-global IIFEs (jsconfig.json),
// including guarded head aliases (`typeof H !== "undefined" ? H : {}`, `(typeof H && H) || {}`,
// `H || {}`) that feed PC.VMAX-style member reads. No browser. One shared MCP
// child (and its tsc --lsp) covers the real-tree client cases: cold start once,
// then tens–hundreds of ms per tool (docs/notes/LSP-MCP-TIMEOUT-2026-10-19.md).
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { nativeMcpConfig } from "../helpers/agent-output-launch.mjs";
import { lspFixture, jsconfig } from "../helpers/lsp-fixture.mjs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Lsp, TOOLS, callTool, classify, codeMask, inCommentOrString, fileScopedSymbol, installCloudCwdShim, shellQuote } from "../../tools/mcp/lsp-mcp.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";
import { scaledMs } from "../helpers/load-scale.mjs";


function client(env = process.env) {
  const p = spawn(process.execPath, [path.join(ROOT, "tools/mcp/lsp-mcp.mjs")], { cwd: ROOT, env, stdio: ["pipe", "pipe", "inherit"] });
  let buf = "", id = 0;
  const pending = new Map();
  p.stdout.on("data", d => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0;) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      pending.get(m.id)?.(m); pending.delete(m.id);
    }
  });
  const req = (method, params) => new Promise(r => { const n = ++id; pending.set(n, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  const call = async (name, args) => (await req("tools/call", { name, arguments: args })).result;
  return { p, req, call, close: () => { p.stdin.end(); p.kill(); } };
}

// One MCP child for the real-tree client cases: initialize once, share the
// warmed tsc project. Closing between cases re-paid the cold start and was the
// 90 s CI timeout (Pure-node unit suites (slow), run 39158195670).
let mcp;
async function sharedMcp() {
  if (mcp) return mcp;
  mcp = client();
  const init = await mcp.req("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "lsp-mcp.test", version: "0" } });
  assert.equal(init.result.serverInfo.name, "apex-lsp");
  return mcp;
}
after(() => { mcp?.close(); mcp = null; });

test("jsconfig.json makes js/ one script project with checkJs off", () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "jsconfig.json"), "utf8"));
  assert.equal(cfg.compilerOptions.allowJs, true);
  assert.equal(cfg.compilerOptions.noEmit, true);
  assert.equal(cfg.compilerOptions.checkJs, false, "checkJs on reports ~39k strict errors (docs/notes/LSP-MCP-2026-10-18.md)");
  // Match tsconfig.checkjs.json so // @ts-check files are not drowned in TS7006 /
  // empty-object TS2339 noise under apex-lsp's jsconfig project (CHECKJS-ROLLOUT).
  assert.equal(cfg.compilerOptions.noImplicitAny, false);
  assert.equal(cfg.compilerOptions.strictNullChecks, true);
  assert.deepEqual(cfg.compilerOptions.types, []);
  assert.ok(cfg.include.includes("js/**/*.js"));
});

test(".mcp.json launches apex-lsp with the repo server", () => {
  const s = nativeMcpConfig(JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8"))).mcpServers["apex-lsp"];
  assert.ok(s, "apex-lsp missing from .mcp.json");
  assert.deepEqual([s.command, ...s.args], ["bash", "tools/mcp/lsp-mcp.sh", "serve"]);
});

test("argument errors come back as tool errors before tsc starts", async () => {
  assert.deepEqual(TOOLS.map(t => t.name), ["lsp_definition", "lsp_references", "lsp_callers", "lsp_outline", "lsp_symbols", "lsp_hover", "lsp_diagnostics", "lsp_diagnostics_change", "lsp_script_edges", "lsp_query_batch"]);
  const never = { prepare() { throw Error("must not start tsc"); } };
  for (const [name, args, re] of [["lsp_symbols", {}, /Missing argument: query/], ["lsp_outline", {}, /Missing argument: symbol/], ["lsp_definition", { sym: "X" }, /Unknown argument: sym/],
    ["lsp_references", { file: "js/game.js" }, /file needs line/], ["nope", {}, /Unknown tool/]]) {
    const r = await callTool(never, name, args);
    assert.equal(r.isError, true, name); assert.match(r.content[0].text, re);
  }
});

test("MCP client: manifest edges page in both directions without a TypeScript worker", { timeout: scaledMs(30000) }, async t => {
  const c = client(cleanEnv({ APEX_LSP_TSC: path.join(ROOT, "scratch", "missing-edge-test-tsc") }));
  t.after(() => c.close());
  await c.req("initialize", { protocolVersion: "2025-06-18" });
  const { result: { tools } } = await c.req("tools/list", {});
  // #12228: the listing carries the `lsp` router; `edges` is one of its ops and the old name still resolves.
  const router = tools.find(entry => entry.name === "lsp");
  assert.equal(router.annotations.readOnlyHint, true);
  assert.deepEqual(router.inputSchema.required, ["op"]);
  assert.deepEqual(router.inputSchema.properties.op.enum.filter(op => op === "edges"), ["edges"]);
  const tool = { name: "lsp_script_edges" };

  const file = "js/ui/settings-export.js";
  let finished = false;
  const scanning = c.call("lsp", { op: "edges", file, limit: 1 }).then(result => { finished = true; return result; });
  await delay(75);
  const [ping, list, invalid] = await Promise.all([c.req("ping", {}), c.req("tools/list", {}), c.call("lsp_symbols", {})]);
  assert.deepEqual(ping.result, {});
  assert.ok(list.result.tools.some(entry => entry.name === "lsp"));
  assert.equal(invalid.content[0].text, "Missing argument: query");
  assert.equal(finished, false, "metadata and independent typed calls do not wait for cold graph scanning");
  const first = await scanning;
  assert.equal(first.isError, false, first.content[0].text);
  const { rows, nextOffset, total, bundles } = first.structuredContent;
  assert.equal(bundles[0].name, "FULL");
  assert.deepEqual(rows.map(({ kind, provider, manifestKey }) => ({ kind, provider, manifestKey })),
    [{ kind: "declared", provider: "js/core/mat4.js", manifestKey: "HARD_EDGES" }]);
  assert.equal(nextOffset, 1);

  const rest = await c.call(tool.name, { file, offset: nextOffset });
  assert.equal(rest.isError, false, rest.content[0].text);
  assert.equal(rest.structuredContent.total, total);
  assert.equal(rest.structuredContent.nextOffset, null);
  assert.ok(rest.structuredContent.rows.some(row => row.kind === "derived-eval" && row.global === "M4"));
  const reverse = await c.call(tool.name, { file: "js/core/mat4.js", direction: "dependents", kind: "declared", limit: 100 });
  assert.equal(reverse.isError, false, reverse.content[0].text);
  assert.equal(reverse.structuredContent.scannedFiles, 0);
  assert.ok(reverse.structuredContent.rows.some(row => row.consumer === file));
});

test("script edge evidence follows edits, keeps ambiguous providers visible and flags unresolved inputs", async t => {
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const { dir, w } = lspFixture("script-edges-", scratch);
  const lsp = new Lsp({ root: dir });
  t.after(() => { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const fixtureScript = name => path.posix.join("js", `${name}.js`);
  const manifest = "tools/manifest.cjs";
  const a = fixtureScript("a"), b = fixtureScript("b"), reader = fixtureScript("reader");
  const deferred = fixtureScript("deferred"), lazyScript = fixtureScript("lazy"), omitted = fixtureScript("omitted");
  const catalog = provider => `module.exports = {
    FULL: ["${a}", "${b}", "${reader}"],
    DEFERRED: { renderer: ["${deferred}"] },
    LAZY_AUDIO: ["${lazyScript}"],
    HARD_EDGES: [["${provider}", "${reader}"]],
    LAZY_AUDIO_EDGES: [["${b}", "${lazyScript}"]]
  };\n`;
  w(manifest, catalog(a));
  w(a, "throw Error('game source must not run'); const EvalApi = {}, SharedApi = {};\n");
  w(b, "const CallApi = {}, OptionalApi = {}, SharedApi = {};\n");
  w(reader, `const value = EvalApi.value;
    const shared = SharedApi.value;
    const ready = typeof OptionalApi !== "undefined" && OptionalApi.ready;
    const dynamic = window[ready];
    function useAtCall() { return CallApi.value; }
  `);
  w(deferred, "const DeferredApi = {};\n");
  w(lazyScript, "const LazyApi = CallApi;\n");

  const call = args => callTool(lsp, "lsp_script_edges", args);
  const page = async args => {
    const response = await call({ file: reader, ...args });
    assert.equal(response.isError, false, response.content[0].text);
    return response.structuredContent;
  };
  const pending = page(), duplicate = page();
  const pendingA = page({ file: a }), pendingB = page({ file: b });
  const full = await call({ file: lazyScript });
  assert.equal(full.isError, true);
  assert.equal(full.content[0].text, "Script edge query queue is full; retry after an active query finishes");
  const [before, shared] = await Promise.all([pending, duplicate, pendingA, pendingB]);
  assert.equal(before, shared, "identical pending queries share one worker reply");
  assert.deepEqual(before.rows.map(({ kind }) => kind),
    ["declared", "derived-eval", "derived-call", "guarded", "unresolved", "unresolved"]);
  const byName = Object.fromEntries(before.rows.filter(row => row.global).map(row => [row.global, row]));
  assert.equal(byName.EvalApi.provider, a);
  assert.equal(byName.CallApi.provider, b);
  assert.equal(byName.OptionalApi.kind, "guarded");
  assert.deepEqual(byName.SharedApi.candidates, [a, b]);
  assert.equal(byName.SharedApi.reason, "multiple-providers");
  assert.equal(before.rows.find(row => row.reason === "computed-global-key").line, 4);
  const reverse = await page({ file: b, direction: "dependents", kind: "unresolved" });
  assert.deepEqual(reverse.rows.map(row => row.global), ["SharedApi"]);
  const lazy = await page({ file: lazyScript });
  assert.deepEqual(lazy.bundles, [{ name: "LAZY_AUDIO", position: 1 }]);
  assert.equal(lazy.rows[0].manifestKey, "LAZY_AUDIO_EDGES");

  // Equal bytes and pinned timestamps exercise a long-lived tool after same-checkout edits.
  for (const [relative, revised] of [[manifest, catalog(b)], [reader, fs.readFileSync(path.join(dir, reader), "utf8").replace("EvalApi", "CallApi")]]) {
    const absolute = path.join(dir, relative);
    const stamp = new Date("2025-01-01T00:00:00Z");
    fs.utimesSync(absolute, stamp, stamp);
    const previous = fs.statSync(absolute);
    w(relative, revised);
    fs.utimesSync(absolute, stamp, stamp);
    assert.equal(fs.statSync(absolute).size, previous.size);
    assert.equal(fs.statSync(absolute).mtimeMs, previous.mtimeMs);
  }
  const afterEdit = await page();
  assert.equal(afterEdit.rows[0].provider, b);
  assert.ok(afterEdit.rows.some(row => row.kind === "derived-eval" && row.global === "CallApi"));
  assert.ok(!afterEdit.rows.some(row => row.global === "EvalApi"));
  assert.deepEqual((await page({ offset: 1, limit: 2 })).rows, afterEdit.rows.slice(1, 3));
  assert.deepEqual((await page({ offset: 1000 })).rows, []);
  assert.equal(lsp.proc, null);

  w(manifest, "process.exit(45);\n");
  const crashed = await call({ file: reader });
  assert.equal(crashed.isError, true);
  assert.equal(crashed.content[0].text, "Script edge worker exited (code 45); retry the query");
  w(manifest, catalog(b));
  assert.deepEqual((await page()).rows, afterEdit.rows, "the next query starts a clean graph worker");

  // A late writer is evidence, never a guaranteed load-time provider.
  w(deferred, "function install() { window.LateApi = {}; }\n");
  w(reader, "const hasApi = typeof LateApi !== 'undefined', missing = typeof AbsentApi;\n");
  const guarded = await page({ kind: "guarded" });
  const late = guarded.rows.find(row => row.global === "LateApi");
  assert.deepEqual(late.candidates, [deferred]);
  assert.equal(late.reason, "call-time-providers");
  assert.equal(late.provider, undefined);
  assert.equal(guarded.rows.find(row => row.global === "AbsentApi").reason, "no-eval-provider");
  const readers = await page({ file: deferred, direction: "dependents", kind: "guarded" });
  assert.deepEqual(readers.rows, [late]);

  fs.unlinkSync(path.join(dir, reader));
  const partial = await page();
  assert.equal(partial.scanErrorCount, 1);
  assert.ok(partial.rows.some(row => row.reason === "scan-error" && row.detail.includes("ENOENT")));
  for (const [args, diagnostic] of [
    [{ file: "../outside.js" }, "path cannot contain traversal (..)"],
    [{ file: omitted }, `${omitted} is not a manifest-covered classic script`],
    [{ file: reader, limit: 101 }, "limit must be an integer from 1 to 100"],
    [{ file: reader, direction: "outbound" }, "direction must be one of: dependencies, dependents"],
  ]) {
    const response = await call(args);
    assert.equal(response.isError, true);
    assert.equal(response.content[0].text, diagnostic);
  }
});

test("MCP client: a batch preserves standalone results and reports errors by item", { timeout: scaledMs(60000) }, async () => {
  const c = await sharedMcp();
  const queries = [
    { id: "definition", tool: "lsp_definition", args: { symbol: "Liveries.forTeam" } },
    { id: "excluded", tool: "lsp_diagnostics", args: { file: "js/core/log.js" } },
    { id: "invalid", tool: "lsp_symbols", args: {} },
    { id: "hover", tool: "lsp_hover", args: { symbol: "G.wrapS" } },
  ];
  const response = await c.call("lsp_query_batch", { queries, budgetMs: 30000 });
  assert.equal(response.isError, false, response.content[0].text);
  const { items } = response.structuredContent;
  assert.deepEqual(items.map(item => [item.id, item.isError]), [["definition", false], ["excluded", true], ["invalid", true], ["hover", false]]);
  for (const index of [0, 3]) {
    const { tool, args } = queries[index];
    assert.equal(items[index].text, (await c.call(tool, args)).content[0].text);
  }
  assert.equal(items[1].tool, null);
  assert.equal(items[2].text, "Missing argument: query");
});

test("a batch refreshes once and clips aggregate output without retrying actions", async () => {
  let refreshes = 0, lookups = 0, idleArms = 0;
  const lsp = {
    generation: 1,
    async prepare() { refreshes++; },
    async outline({ limit }, prepare) { await prepare(); lookups++; assert.equal(limit, 20); return '漢"'.repeat(9000); },
    armIdle() { idleArms++; },
  };
  const queries = Array.from({ length: 6 }, (_, i) => ({ id: `outline-${i}`, tool: "lsp_outline", args: { symbol: "Liveries" } }));
  const result = await callTool(lsp, "lsp_query_batch", { queries });
  assert.equal(result.isError, false);
  assert.equal(refreshes, 1);
  assert.equal(lookups, 6);
  assert.equal(idleArms, 1);
  assert.ok(result.structuredContent.items.every(item => item.truncated && !item.isError));
  assert.ok(Buffer.byteLength(result.content[0].text) < 13 * 1024);

  const invalid = await callTool(lsp, "lsp_query_batch", { queries: [...queries, queries[0]] });
  assert.equal(invalid.isError, true);
  assert.equal(refreshes, 1);
  const badLimit = await callTool(lsp, "lsp_query_batch", {
    queries: [{ ...queries[0], args: { ...queries[0].args, limit: 21 } }],
  });
  assert.equal(badLimit.structuredContent.items[0].text, "Batch item limit must be at most 20");
  assert.equal(lookups, 6);
});

test("MCP client: definition, references and symbols on the real tree", { timeout: scaledMs(60000) }, async () => {
  const c = await sharedMcp();
  const list = await c.req("tools/list", {});
  assert.deepEqual(list.result.tools.map(t => t.name), ["lsp", "lsp_diagnostics"], "#12228: the listing is the two routers; the lsp_* calls below go by their unlisted names");

  // Warm the project with a cheap symbols call, then pipeline independent
  // lookups so the case stays well under the timeout on a contended runner.
  // (The MCP server still serializes tools/call; pipelining here keeps the
  // client honest and overlaps JSON-RPC write/read with the next enqueue.)
  await c.call("lsp_symbols", { query: "GameHud" });
  const [def, refs, sym, g, pc] = await Promise.all([
    c.call("lsp_definition", { symbol: "Liveries.forTeam" }),
    // Default page (200) is enough: assertions need ≥30 rows / ≥10 files, not the full 2000.
    c.call("lsp_references", { symbol: "Tracks.curvature" }),
    c.call("lsp_symbols", { query: "GameHud" }),
    c.call("lsp_hover", { symbol: "G.wrapS" }),
    c.call("lsp_definition", { symbol: "PhysicsConsts.IDLE_RPM" }),
  ]);

  // Liveries.forTeam is used in other files; the answer is its declaration in liveries.js.
  assert.equal(def.isError, false, def.content[0].text);
  assert.match(def.content[0].text, /^js\/car\/liveries\.js:\d+:\d+ {2}\[def\] function forTeam\(/m);
  assert.doesNotMatch(def.content[0].text.split("\n")[0], /query at js\/car\/liveries\.js/, "the query position is a use in another file");

  // Semantic references: many files, the declaration in tracks.js, no comment lines.
  assert.equal(refs.isError, false, refs.content[0].text);
  const rows = refs.content[0].text.split("\n").filter(r => /^js\//.test(r));
  const files = new Set(rows.map(r => r.split(":")[0]));
  assert.ok(rows.length >= 30 && files.size >= 10, `${rows.length} refs in ${files.size} files`);
  assert.ok(files.has("js/track/tracks.js") && files.has("js/game.js"));
  // The enclosing label can hold parentheses (tsgo names callbacks `scanDists.map() callback`).
  assert.ok(rows.every(r => /^\S+ {2}\[\w+\] \(.+?\) {2}\S/.test(r)), "every row: tag, enclosing function, source");
  assert.ok(rows.every(r => !/^\S+ {2}\[\w+\] \(.+?\) {2}(\/\/|\*|\/\*)/.test(r)), "a comment line is not a reference");

  assert.match(sym.content[0].text.split("\n")[0], /^GameHud {2}\w+ {2}js\/ui\/hud\.js:\d+:\d+$/);

  // The G façade answers from its contract, interface GameCtx in types/game-ctx.d.ts.
  assert.match(g.content[0].text, /\nat types\/game-ctx\.d\.ts:\d+:\d+ {2}\[def\] readonly wrapS/);
  assert.match(g.content[0].text, /^```typescript\n\(property\) GameCtx\.wrapS: \(s: number\) => number\n```/);
  // window.X globals are untyped for the checker: a labelled text answer, not "0 definitions".
  assert.match(pc.content[0].text, /text match.*\njs\/physics\/consts\.js:\d+:\d+ {2}\[def\] IDLE_RPM:/s);

  // Callers follow `const lerp = M4.lerp` aliases to the local calls behind them.
  // Header total (not the printed page) must stay ≥50; limit is only for rows.
  const lerp = await c.call("lsp_callers", { symbol: "M4.lerp" });
  assert.match(lerp.content[0].text, /\(via lerp\) {2}×\d+/, lerp.content[0].text.slice(0, 300));
  assert.ok(+/^(\d+) uses/.exec(lerp.content[0].text)[1] >= 50, "aliased helpers have far more callers than alias lines");
  // A case slip gets a suggestion, not a guess.
  assert.match((await c.call("lsp_definition", { symbol: "Tlx" })).content[0].text, /did you mean TLX \(js\/render\/three\/tlx\.js:\d+\)\?$/);
  // A game.js IIFE local is not on GameCtx: the façade miss names the next call.
  assert.match((await c.call("lsp_definition", { symbol: "G.updateCar" })).content[0].text, /has no member updateCar; .*try lsp_symbols updateCar/);
  // #7432 U1: a member of the instance create(G) returns resolves to its declaration inside create, not "no member".
  const inst = (await c.call("lsp_definition", { symbol: "AgentView.world" })).content[0].text.split("\n");
  assert.equal(inst.find((l) => l.includes("[def]"))?.split("  [def] ")[1], "function world(opts) {", inst.join("\n"));
  assert.equal(inst[0].includes("member of the object AgentView.create(G) returns"), true, inst[0]);

  const pos = await c.call("lsp_definition", { file: "js/ui/select-screen.js", line: 1, column: 1 });
  assert.equal(pos.isError, false, pos.content[0].text);
});

// Split from the case above: same warmed MCP child, separate timeout budget.
// These assertions landed on the ship tip after the 90 s failure and must not
// re-inflate that single case.
test("MCP client: pipeline isolation and freeze/assign exports", { timeout: scaledMs(60000) }, async () => {
  const c = await sharedMcp();
  // Pipelined requests must keep the diagnostic overlay isolated and recover
  // after an invalid tool argument without dropping the next response.
  // The server serializes tools/call (one LSP conversation); Promise.all still
  // proves the client does not drop a later response when an earlier one errors.
  const queued = await Promise.all([
    c.call("lsp_diagnostics", { file: "js/core/log.js", all: true }),
    c.call("lsp_symbols", { query: "GameHud", limit: -1 }),
    c.call("lsp_definition", { symbol: "Liveries.forTeam" }),
  ]);
  assert.deepEqual(queued.map(r => r.isError), [false, true, false]);
  assert.match(queued[2].content[0].text, /function forTeam/);
  const windowExport = await c.call("lsp_definition", { symbol: "CssZoom.of", body: true });
  assert.equal(windowExport.isError, false, windowExport.content[0].text);
  assert.match(windowExport.content[0].text, /js\/ui\/css-zoom\.js:35:.*function of/);
  // Pipeline the three assigned-export lookups (independent heads).
  const assigned = await Promise.all(["SHADOW_VS", "LIT_VS", "SKY_VS"].map(member =>
    c.call("lsp_definition", { symbol: `GLXShaders.${member}` })));
  for (let i = 0; i < assigned.length; i++) {
    assert.equal(assigned[i].isError, false, assigned[i].content[0].text);
    assert.match(assigned[i].content[0].text, new RegExp(["SHADOW_VS", "LIT_VS", "SKY_VS"][i]));
  }
});

// Field test 2026-10-30 regressions on the real tree (scratch/mcp-field-lsp-debugger-gateway.md A).
// Rows are parsed, not regex-pinned: the checker's own answers are the ground truth.
test("MCP client: wrapS callers keep same-file uses, bounds-checked positions, Tracks.curvature [def]", { timeout: scaledMs(60000) }, async () => {
  const c = await sharedMcp();
  // The game-loop wrapS (exported as G.wrapS), located through the checker, not a source read.
  const sym = (await c.call("lsp_symbols", { query: "wrapS", limit: 50 })).content[0].text;
  const decl = /^wrapS {2}function {2}(js\/game\.js):(\d+):(\d+)$/m.exec(sym);
  assert.ok(decl, sym);
  const at = { file: decl[1], line: +decl[2], column: +decl[3] };
  const hudLines = fs.readFileSync(path.join(ROOT, "js/ui/hud.js"), "utf8").replace(/\n$/, "").split("\n");
  const [callers, inFile, past, beyond, refs] = await Promise.all([
    c.call("lsp_callers", { ...at, limit: 2000 }),
    c.call("lsp_references", { ...at, includeDeclaration: false, format: "concise", limit: 2000 }),
    c.call("lsp_hover", { file: "js/ui/hud.js", line: 1, column: hudLines[0].length + 50 }),
    c.call("lsp_definition", { file: "js/ui/hud.js", line: 999999 }),
    c.call("lsp_references", { symbol: "Tracks.curvature", limit: 2000 }),
  ]);
  const rows = r => r.content[0].text.split("\n").slice(1).map(l => /^(\S+?):\d+(?::\d+)? {2}(?:\[(\w+)\])?/.exec(l)).filter(Boolean).map(m => ({ file: m[1], tag: m[2] }));
  const uses = rows(inFile).filter(r => r.file === at.file && r.tag === "use").length;
  const total = +/^(\d+) uses/.exec(callers.content[0].text)?.[1], callerFiles = new Set(rows(callers).map(r => r.file));
  assert.ok(uses >= 10, `lsp_references finds the in-file uses (${uses})`);
  assert.ok(callerFiles.has(at.file), `same-file callers survive the G.wrapS re-anchor: ${callers.content[0].text.slice(0, 300)}`);
  assert.ok(callerFiles.size > 1 && total > uses, `${total} uses: the ${uses} in ${at.file} plus the exported G.wrapS uses elsewhere`);
  assert.equal(past.isError, true);
  assert.equal(past.content[0].text, `line 1 of js/ui/hud.js has ${hudLines[0].length} characters; column ${hudLines[0].length + 50} is past its end`);
  assert.equal(beyond.isError, true);
  assert.equal(beyond.content[0].text, `js/ui/hud.js has ${hudLines.length} lines; line 999999 is out of range`);
  // The declaration behind Tracks' destructured re-export is a row, and the header names it
  // (never presenting the use-site anchor as the answer).
  assert.deepEqual(rows(refs).filter(r => r.tag === "def").map(r => r.file), ["js/track/core/spline.js"]);
  // Notes may follow (2026-11-20: refs now count uses reached through destructures, as callers did).
  assert.equal(/; declared at ([^\s;)]+):\d+:\d+[;)]/.exec(refs.content[0].text.split("\n")[0])?.[1], "js/track/core/spline.js");
});

test("tsc --lsp starts on the first call, exits when idle, and restarts on demand", { timeout: scaledMs(60000) }, async () => {
  const lsp = new Lsp({ idleMs: 300 });
  try {
    assert.equal(lsp.proc, null, "nothing spawned before a tool call");
    const first = await callTool(lsp, "lsp_symbols", { query: "GameHud" });
    assert.match(first.content[0].text, /js\/ui\/hud\.js/);
    const source = lsp.textOf("js/ui/hud.js");
    assert.ok(lsp.lexicalRefs("js/ui/hud.js").size > 0);
    const memberIndex = lsp._memberIndex = new Map();
    const pid = lsp.proc.pid;
    await new Promise(r => lsp.proc.once("exit", r));
    assert.equal(lsp.ready, null, "idle exit resets the client");
    assert.equal(lsp.lines.size, 0, "idle exit releases source, AST and lexical caches");
    assert.equal(lsp._memberIndex, memberIndex, "the compact member index can be reused");
    const again = await callTool(lsp, "lsp_symbols", { query: "GameHud" });
    assert.equal(again.content[0].text, first.content[0].text);
    assert.notEqual(lsp.textOf("js/ui/hud.js"), source);
    assert.notEqual(lsp.proc.pid, pid);
  } finally { lsp.stop(); }
});

// A fixture workspace (same jsconfig shape, three script files) proves the
// edge cases hermetically: edits on disk are seen without a restart, comments
// and strings never become query positions, window.X globals fall back to text,
// and a member the checker can see is never confused with a same-named local.
test("real tree: PhysicsConsts.VMAX refs include PC.VMAX behind guarded aliases", { timeout: scaledMs(90000) }, async () => {
  const lsp = new Lsp({ idleMs: 0 });
  try {
    const r = await callTool(lsp, "lsp_references", { symbol: "PhysicsConsts.VMAX", limit: 2000 });
    assert.equal(r.isError, false, r.content[0].text);
    const t = r.content[0].text;
    // The files that only spell VMAX as PC.VMAX after a guarded `const PC = …`.
    for (const f of ["js/physics/player-forces.js", "js/physics/brake-cue.js", "js/audio/driving-cues.js"]) {
      assert.match(t, new RegExp(f.replace(/\//g, "\\/") + ":\\d+:\\d+ {2}\\[\\w+\\].*PC\\.VMAX"), `${f} PC.VMAX missing:\n${t.slice(0, 800)}`);
    }
  } finally { lsp.stop(); }
});

test("classify tags a row by the identifier at the column", () => {
  const t = (line, word, nth = 0) => { let i = -1; for (let k = 0; k <= nth; k++) i = line.indexOf(word, i + 1); return classify(line, i); };
  assert.equal(t("  function forTeam(team) {", "forTeam"), "def");
  assert.equal(t("const v = (a, b) => a;", "v"), "def");
  assert.equal(t("  IDLE_RPM: 5000, MAX_RPM: 15000,", "MAX_RPM"), "def");
  assert.equal(t("  go() { return 1; },", "go"), "def");
  assert.equal(t("  readonly wrapS: (s: number) => number;", "wrapS"), "def");
  assert.equal(t("const clamp = M4.clamp, lerp = M4.lerp;", "clamp"), "alias");
  assert.equal(t("const clamp = M4.clamp, lerp = M4.lerp;", "lerp"), "alias");
  assert.equal(t("const { a, sample } = T;", "sample"), "alias");
  assert.equal(classify("    sample, wrapS } = ctx;", 4), "alias");
  assert.equal(classify("    sample, wrapS,", 4, "  } = ctx;"), "alias", "a destructure closing lines later");
  assert.equal(t("  return { a, sample };", "sample"), "export");
  assert.equal(classify("    sample, wrapS,", 4, "  };"), "export", "the middle of a multi-line export list");
  assert.equal(t("const { IDLE_RPM, MAX_RPM } = PhysicsConsts;", "PhysicsConsts"), "alias", "the head of a destructure");
  assert.equal(t("const K = PhysicsConsts, rev = 1;", "PhysicsConsts"), "alias");
  assert.equal(t("const lerp = M4.lerp;", "lerp", 1), "alias", "the member read only to rename it");
  assert.equal(t("const clamp = M4.clamp, lerp = M4.lerp;", "lerp", 1), "alias", "a later declarator");
  assert.equal(t("const k = Tracks.curvature(track, s);", "curvature"), "use", "a call is a use");
  assert.equal(t("x.sample(1)", "sample"), "use");
  assert.equal(t("const k = x ? sample : 1;", "sample"), "use");
  assert.equal(inCommentOrString('a = "T.x" + T.y', 6), true);
  assert.equal(inCommentOrString('a = "T.x" + T.y', 12), false);
  assert.equal(inCommentOrString("x = 1; // T.y", 10), true);
});

// The second wave (agent-use research, docs/notes/LSP-MCP-2026-10-18.md §Agent use):
// enclosing functions on rows, callers, outline, definition bodies, paging,
// concise rows, and diagnostics that report only what an edit introduced.
test("lsp-hint.py (PostToolUse) names the apex-lsp call after a symbol search, and stays quiet otherwise", () => {
  const hook = path.join(ROOT, ".claude/hooks/lsp-hint.py");
  assert.ok(fs.statSync(hook).mode & 0o111, "hook must be executable");
  const run = input => {
    const r = spawnSync("python3", [hook], { input: JSON.stringify({ hook_event_name: "PostToolUse", ...input }), encoding: "utf8", env: { ...cleanEnv(), APEX_LSP_HINT: "" } });
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  let h = run({ tool_name: "Grep", tool_input: { pattern: "Tracks\\.curvature", path: "js" } });
  assert.equal(h.hookEventName, "PostToolUse");
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8")).hooks;
  assert.ok(settings.PostToolUse.some(g => g.matcher === "Grep|Bash" && g.hooks.some(x => x.command.includes("lsp-hint.py"))), "registered PostToolUse Grep|Bash");
  assert.ok(!settings.PreToolUse.some(g => g.hooks.some(x => x.command.includes("lsp-hint.py"))), "never a PreToolUse guard: those block on failure");
  assert.equal(h.permissionDecision, undefined, "advisory: never decides the permission");
  assert.match(h.additionalContext, /lsp \{op: "references", symbol: "Tracks\.curvature"\}/);
  assert.match(run({ tool_name: "Grep", tool_input: { pattern: "function\\s+forTeam" } }).additionalContext, /lsp \{op: "definition", symbol: "forTeam"\}/);
  assert.match(run({ tool_name: "Bash", tool_input: { command: "grep -rn \"Liveries\\.forTeam\" js | head" } }).additionalContext, /Liveries\.forTeam/);
  for (const quiet of [{ tool_name: "Grep", tool_input: { pattern: "TODO: fix" } }, { tool_name: "Grep", tool_input: { pattern: "wrapS" } },
    { tool_name: "Grep", tool_input: { pattern: "GameHud", path: "css" } }, { tool_name: "Bash", tool_input: { command: "git status" } }])
    assert.equal(run(quiet), null, JSON.stringify(quiet));
  assert.equal(spawnSync("python3", [hook], { input: "not json", encoding: "utf8" }).stdout, "", "fails open");
});

test("lsp-eval: every pinned question answered correctly on the real tree", { timeout: scaledMs(90000) }, async () => {
  const { run } = await import("../../tools/mcp/lsp-eval.mjs");
  const rows = await run();
  assert.deepEqual(rows.filter(r => !r.ok).map(r => r.q), []);
});

// Review fixes (2026-10-18): the code mask, exportsIn, process lifecycle, input confinement.
test("codeMask carries comment, template and regex state across a file", () => {
  const code = (text, word) => !codeMask(text)[text.indexOf(word)];
  assert.equal(code('/"/.test(s); Tracks.curvature(1)', "Tracks"), true, "a quote inside a regex literal");
  assert.equal(code("/it's/; Tracks.x(1)", "Tracks"), true, "an apostrophe inside a regex literal");
  assert.equal(code("`a ${Tracks.curvature(1)} b`", "Tracks"), true, "a template interpolation is code");
  assert.equal(code("`multi\nend`; Tracks.x", "Tracks"), true, "after a multi-line template closes");
  assert.equal(code("a = b\n  * Tracks.curvature(s);", "Tracks"), true, "a wrapped multiplication is not a comment");
  assert.equal(code("n = a / b / Tracks.k", "Tracks"), true, "division is not a regex");
  assert.equal(code("x /* Tracks.curvature */ y", "Tracks"), false, "a mid-line block comment");
  assert.equal(code("/* a\n * Tracks.q\n */", "Tracks"), false, "inside a multi-line block comment");
  assert.equal(code('u = "https://a.b/c"; Tracks.y', "Tracks"), true, "// inside a string opens no comment");
});

test("process lifecycle: a failed start is not cached; stop() and a tsc crash both recover", { timeout: scaledMs(60000) }, async () => {
  const bad = new Lsp({ cmd: "/nonexistent/tsc", timeout: 3000, idleMs: 0 });
  for (let i = 0; i < 2; i++) {
    const r = await callTool(bad, "lsp_symbols", { query: "X" });
    assert.equal(r.isError, true); assert.match(r.content[0].text, /failed to start.*npm install/, `attempt ${i + 1}: ${r.content[0].text}`);
  }
  const lsp = new Lsp({ idleMs: 0 });
  try {
    const ok = q => callTool(lsp, "lsp_symbols", { query: q });
    assert.match((await ok("GameHud")).content[0].text, /js\/ui\/hud\.js/);
    lsp.stop();
    assert.match((await ok("GameHud")).content[0].text, /js\/ui\/hud\.js/, "the call right after stop() starts a fresh tsc");
    process.kill(lsp.proc.pid, "SIGKILL");
    await new Promise(r => lsp.proc ? lsp.proc.once("exit", r) : r());
    assert.match((await ok("GameHud")).content[0].text, /js\/ui\/hud\.js/, "and so does the call after tsc dies");
    // Very ambiguous bare names refuse instead of following one at random; .d.ts types resolve.
    const amb = await callTool(lsp, "lsp_references", { symbol: "create", files: true });
    assert.equal(amb.isError, true); assert.match(amb.content[0].text, /separate top-level declarations.*Head\.member/);
    assert.match((await callTool(lsp, "lsp_definition", { symbol: "TrackModel" })).content[0].text, /types\/game-ctx\.d\.ts:\d+:\d+ {2}\[def\] interface TrackModel/);
  } finally { lsp.stop(); }
});

test("lsp-hint.py: builtins and lowercase heads stay quiet; option values are not patterns", () => {
  const hook = path.join(ROOT, ".claude/hooks/lsp-hint.py");
  const hint = input => !!spawnSync("python3", [hook], { input: JSON.stringify({ hook_event_name: "PostToolUse", ...input }), encoding: "utf8", env: { ...cleanEnv(), APEX_LSP_HINT: "" } }).stdout.trim();
  for (const quiet of [{ tool_name: "Grep", tool_input: { pattern: "Math.max" } }, { tool_name: "Bash", tool_input: { command: "grep -n 'head.replace(' lib-x.mjs" } },
    { tool_name: "Grep", tool_input: { pattern: "GameHud", path: "docs", glob: "*.js" } },
    // A path outside js/ is text, not a script global (audit 2026-10-26 row 16).
    { tool_name: "Grep", tool_input: { pattern: "TURN", path: "artifacts/digest.txt" } }, { tool_name: "Grep", tool_input: { pattern: "GameHud", path: "tools/ci" } },
    { tool_name: "Bash", tool_input: { command: "grep -n TURN /root/x/digest.txt" } }, { tool_name: "Grep", tool_input: { pattern: "GameHud", path: "js", glob: "*.css" } }])
    assert.equal(hint(quiet), false, JSON.stringify(quiet));
  for (const loud of [{ tool_name: "Bash", tool_input: { command: "rg -t js GameHud js/" } }, { tool_name: "Bash", tool_input: { command: "grep -A 3 GameHud js/ui" } },
    { tool_name: "Bash", tool_input: { command: "grep -rn -e Tracks.curvature js" } }, { tool_name: "Grep", tool_input: { pattern: "G\\.player" } },
    { tool_name: "Grep", tool_input: { pattern: "GameHud", path: "./js/ui" } }, { tool_name: "Grep", tool_input: { pattern: "GameHud", path: "." } },
    { tool_name: "Bash", tool_input: { command: "grep -rn GameHud | head" } },
    // 2026-11-20 transcript survey (docs/notes/LSP-AND-TOOL-USAGE-2026-11-20.md): alternations, and camelCase locals in js/.
    { tool_name: "Bash", tool_input: { command: "grep -rn 'chainWindowRaf\\|XrBoot' js" } }, { tool_name: "Bash", tool_input: { command: "grep -n 'penaltyWhy' js/ui/results-sheet.js" } },
    { tool_name: "Grep", tool_input: { pattern: "wrapS", path: "js/track/core/spline.js" } }, { tool_name: "Bash", tool_input: { command: "rg -n 'mirrorMips|TEXTURE_MAX_LEVEL' js/render" } },
    // #7432 N2b: one outer group around the alternation (`\b(…|…)\b`, `(?:…)`, BRE `\(…\|…\)`).
    { tool_name: "Grep", tool_input: { pattern: "\\b(GameHud|PATH_FLOOR)\\b" } }, { tool_name: "Grep", tool_input: { pattern: "(?:Liveries|TURN)", path: "js" } },
    { tool_name: "Bash", tool_input: { command: "grep -rn '\\(GameHud\\|XrBoot\\)' js" } }])
    assert.equal(hint(loud), true, JSON.stringify(loud));
  // camelCase only inside an explicit js/ search; prose words never.
  for (const quiet of [{ tool_name: "Grep", tool_input: { pattern: "wrapS", path: "tools" } }, { tool_name: "Bash", tool_input: { command: "grep -rn 'the race\\|a lap' js/ui" } }])
    assert.equal(hint(quiet), false, JSON.stringify(quiet));
});

// #6469 (Bryce's decision: A+B, 2026-11-25): code-hunter searched mostly with compound Bash (128 of 159 calls), and
// only the first grep of a command was read. Every segment counts now; inside a subagent the hint names the exact call.
test("lsp-hint.py: every segment of a compound command is read; a subagent gets the exact lsp {op} call", () => {
  const hook = path.join(ROOT, ".claude/hooks/lsp-hint.py");
  const ctx = (command, extra = {}) => {
    const r = spawnSync("python3", [hook], { input: JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, ...extra }), encoding: "utf8", env: { ...cleanEnv(), APEX_LSP_HINT: "" } });
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : null;
  };
  const sub = { agent_id: "a1", agent_type: "code-hunter" };
  // The named symbols, and (in a subagent) the exact MCP calls the line spells out.
  const named = (t) => t && t.slice(t.indexOf("`") + 1, t.indexOf("`", t.indexOf("`") + 1));
  const calls = (t) => [...(t || "").matchAll(/mcp__apex-lsp__lsp \{op: "(\w+)", symbol: "([^"]+)"\}/g)].map((m) => m[1] + " " + m[2]);
  assert.deepEqual([
    named(ctx('grep -rn "TODO" docs; grep -rn GameHud js')),
    named(ctx("grep -n TURN x.txt && grep -rn GameHud js/ui | head")),
    named(ctx('ls js && grep -rn "foo bar" tools; rg -n Tracks.curvature js')),
  ], ["GameHud", "GameHud", "Tracks.curvature"], "a symbol grep after a text grep, after a grep outside js/, in the third segment");
  const both = ctx('cd /w && grep -rn GameHud js | head && grep -rn "function forTeam" js', sub);
  assert.deepEqual(calls(both), ["references GameHud", "definition forTeam"], "subagent: one exact call per symbol");
  assert.equal(both.includes("`tools used:`"), true, "names the report line the call counts toward");
  assert.deepEqual(calls(ctx("grep -rn GameHud js")), [], "the main session keeps the short hint");
  for (const quiet of ["ps aux | grep Chrome; git log | grep Merge", 'grep -rn "the race" js/ui && grep -n TURN /root/x.txt', "cd js && ls | head"])
    assert.equal(ctx(quiet, sub), null, quiet);
});

test("advertised argument constraints and JSON-RPC envelopes fail before starting tsc", async () => {
  const { handleRpc } = await import("../../tools/mcp/lsp-mcp.mjs");
  const never = { prepare() { throw Error("unexpected tsc start"); } };
  for (const [name, args] of [
    ["lsp_symbols", { query: "Beta", limit: -1 }], ["lsp_symbols", { query: "Beta", offset: 0.5 }],
    ["lsp_symbols", { query: "Beta", limit: 2001 }], ["lsp_symbols", { query: "" }],
    ["lsp_symbols", { query: 123 }], ["lsp_definition", { symbol: "Beta.[" }],
    ["lsp_definition", { file: "src/a.js", line: 0 }], ["lsp_definition", { symbol: "Beta", body: "true" }],
    ["lsp_references", { symbol: "Beta", format: "json" }], ["lsp_hover", { line: 1 }],
    ["lsp_outline", { symbol: "Beta", file: "src/a.js" }], ["lsp_symbols", null],
    ["lsp_symbols", []], ["lsp_symbols", JSON.parse('{"query":"Beta","__proto__":{}}')], ["lsp_references", { symbol: "Beta", includeDeclaration: 0 }],
  ]) {
    const r = await callTool(never, name, args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.doesNotMatch(r.content[0].text, /unexpected tsc start/);
  }
  for (const request of [null, [], { jsonrpc: "1.0", id: 1, method: "ping" },
    { jsonrpc: "2.0", id: {}, method: "ping" }, { jsonrpc: "2.0", id: 1, method: "ping", params: [] }])
    assert.equal((await handleRpc(never, request)).error.code, -32600);
  for (const params of [{}, { name: "lsp_symbols", arguments: [] }, { name: "lsp_symbols", arguments: null }])
    assert.equal((await handleRpc(never, { jsonrpc: "2.0", id: 1, method: "tools/call", params })).error.code, -32602);
  assert.equal(await handleRpc(never, { jsonrpc: "2.0", method: "notifications/initialized" }), null);
  assert.equal((await handleRpc(never, { jsonrpc: "2.0", id: null, method: "ping" })).id, null);
  assert.equal((await handleRpc(never, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: {} } })).error.code, -32602);
  assert.equal((await handleRpc(never, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "unsupported" } })).result.protocolVersion, "2025-06-18");
});

test("fileScopedSymbol: a declaration beats a bare call above it; method shorthand beats a call (#8079 review F5)", () => {
  const at = (src) => fileScopedSymbol({ root: ROOT, inRoot: Lsp.prototype.inRoot, textLines: () => src.split("\n") }, { symbol: "go", file: "package.json" });
  assert.deepEqual(at("go(1);\nfunction go(x) { return x; }"), { file: "package.json", line: 2, column: 10 });
  assert.deepEqual(at("go(1);\nconst o = {\n  go(x) { return x; },\n};"), { file: "package.json", line: 3, column: 3 });
  assert.deepEqual(at("go(1);\nif (go === 2) go(3);"), { file: "package.json", line: 1, column: 1 }, "no declaration: the first use");
});

test("fileScopedSymbol resolves the exact receiver and keeps the requested member line", () => {
  const at = (src, options = {}) => fileScopedSymbol({ root: ROOT, inRoot: Lsp.prototype.inRoot, textLines: () => src.split("\n"), moduleDeclarations: () => [] },
    { symbol: "Alpha.ping", file: "package.json", ...options });
  assert.deepEqual(at("const ping = 1;\nBeta.ping(); Alpha.ping();"), { file: "package.json", line: 2, column: 20 });
  assert.deepEqual(at("/*\nAlpha.ping();\n*/\nAlpha?.\n  ping();", { line: 5 }), { file: "package.json", line: 5, column: 3 });
  assert.throws(() => at("Beta.ping(); Bag . Alpha.ping();"), /Alpha\.ping does not appear/);
  assert.throws(() => at("Alpha.ping();\nBeta.ping();", { line: 2 }), /Alpha\.ping does not appear .* at line 2/);
});

test("file-scoped symbol matching skips non-code and accepts quoted access", () => {
  const at = (src, symbol, options = {}) => fileScopedSymbol({ root: ROOT, inRoot: Lsp.prototype.inRoot, textLines: () => src.split("\n"), moduleDeclarations: () => [] },
    { symbol, file: "package.json", ...options });
  assert.deepEqual(at("/*\nfunction go() {}\n*/\nconst sample = `\nfunction go() {}\n`;\ngo();", "go"),
    { file: "package.json", line: 7, column: 1 });
  assert.deepEqual(at("/*\nAlpha['ping']();\n*/\nAlpha?.[\n  'ping'\n]();", "Alpha.ping"),
    { file: "package.json", line: 5, column: 4 });
  assert.deepEqual(at('const x = Alpha["ping"]();', "Alpha.ping", { line: 1 }), { file: "package.json", line: 1, column: 18 });
  assert.throws(() => at("", "go", { file: "../outside.js" }), { message: "file must be inside the workspace: ../outside.js" });
});

test("a file-scoped symbol lookup reads the file as it is after an edit, and refuses an escaping symlink (#16086)", async () => {
  const { dir, w } = lspFixture("lsp-scoped-fresh-");
  w("jsconfig.json", jsconfig());
  w("src/core.js", "function go() {}\ngo();\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/core.js", idleMs: 0 });
  const at = async file => (await callTool(lsp, "lsp_definition", { symbol: "go", file })).content[0].text;
  try {
    // lib/ is outside the walked source directory, so it takes the other refresh path.
    for (const file of ["src/core.js", "lib/side.mjs"]) {
      w(file, "function go() {}\ngo();\n");
      assert.ok((await at(file)).includes(`${file}:1:10`), file);
      w(file, "// one\n// two\nfunction go() {}\ngo();\n");
      assert.ok((await at(file)).includes(`${file}:3:10`), `${file} after the edit`);
    }
    fs.symlinkSync(path.join(ROOT, "package.json"), path.join(dir, "src/escape.js"));
    const escaped = await callTool(lsp, "lsp_definition", { symbol: "name", file: "src/escape.js" });
    assert.equal(escaped.isError, true);
    assert.ok(escaped.content[0].text.includes("(a symlink resolves outside it)"), escaped.content[0].text);
  } finally {
    lsp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("bracket positions reach an untyped façade and the body uses the selected column", async () => {
  const { dir, w } = lspFixture("lsp-nav-positions-");
  w("jsconfig.json", jsconfig());
  w("src/core.js", 'function wrap(G) {\n  G["endRace"] = () => {};\n}\nconst decoy = 1; function wanted() {\n  return 42;\n}\n');
  const contract = "types/game-ctx.d.ts";
  w(contract, "interface GameCtx {\n  endRace(): void;\n}\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/core.js", idleMs: 0 });
  const define = async args => {
    const result = await callTool(lsp, "lsp_definition", { file: "src/core.js", ...args });
    assert.equal(result.isError, false, result.content[0].text);
    return result.content[0].text;
  };
  try {
    const positional = await define({ line: 2, column: 6 });
    assert.equal(positional.split("\n")[1].split("  ")[0], `${contract}:2:3`);
    assert.equal(await define({ symbol: "G.endRace", line: 2 }), positional);
    const body = await define({ symbol: "wanted", body: true });
    assert.deepEqual(body.split("\n\n").at(-1).split("\n").slice(2).map(line => line.trim()), ["5    return 42;", "6  }"]);
  } finally {
    lsp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("off-index reference and caller hints honor the same path scope", async () => {
  const { dir, w, git } = lspFixture("lsp-scoped-external-");
  w("jsconfig.json", jsconfig());
  w("src/core.js", "const Core = {};");
  w("outside/entry.mjs", "export function fetchThing() {}\n");
  w("scripts/inside.mjs", 'import { fetchThing } from "../outside/entry.mjs";\nfetchThing();\n');
  w("reference/elsewhere.mjs", 'import { fetchThing } from "../outside/entry.mjs";\nfetchThing();\n');
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "fixture");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/core.js", idleMs: 0 });
  try {
    for (const tool of ["lsp_references", "lsp_callers"]) {
      const result = await callTool(lsp, tool, { file: "outside/entry.mjs", symbol: "fetchThing", path: "scripts" });
      assert.equal(result.isError, false, result.content[0].text);
      const summary = result.content[0].text.split("\n")[0].split("; ");
      assert.equal(summary.find(note => note.startsWith("git grep")), "git grep -lw fetchThing: 1 other file: scripts/inside.mjs (verify each)");
    }
  } finally {
    lsp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("workspace symbol aliases do not hide an out-of-range page message", async () => {
  const location = { uri: "file:///workspace/symbols.js", range: { start: { line: 1, character: 0 } } };
  const lsp = { prepare: async () => {}, symbols: async () => [
    { name: "clamp", location }, { name: "clamp", location: { ...location, range: { start: { line: 2, character: 0 } } } },
  ], rel: () => "fixtures/symbols.js", tag: (_file, line) => line === 1 ? "def" : "alias", armIdle() {} };
  const result = await callTool(lsp, "lsp_symbols", { query: "clamp", limit: 3, offset: 99999 });
  assert.equal(result.isError, false);
  assert.deepEqual(result.content[0].text.split("\n"), ["offset 99999 is past the last of 1 row for clamp",
    "+ 1 alias (const x = Y.x / destructuring) — 1 of clamp, e.g. fixtures/symbols.js:3:1"]);
});

test("reference ownership excludes callbacks that start after the reference on the same line", async () => {
  const lsp = new Lsp();
  const range = (start, end) => ({ start: { line: 0, character: start }, end: { line: 0, character: end } });
  lsp.outlineOf = async () => [{ name: "Factory.create() callback", kind: 12, range: range(22, 40), selectionRange: range(22, 22) }];
  assert.equal(await lsp.where("fixture.js", 0, 4), "top level");
  assert.equal(await lsp.where("fixture.js", 0, 30), "Factory.create() callback");
  assert.equal(await lsp.where("fixture.js", 0, 40), "top level");
});

test("scoped supplemental reference patterns skip out-of-scope file analysis", () => {
  const lsp = new Lsp();
  lsp.mtimes.set("fixtures/in.js", "a"); lsp.mtimes.set("fixtures/out.js", "b");
  const reads = [];
  lsp.textOf = file => { reads.push(file); return { text: "Head.create()" }; };
  lsp.astOf = () => null;
  assert.deepEqual(lsp.patternRows("Head", "create", "fixtures/in.js"), { rows: [], others: [] });
  assert.deepEqual(reads, ["fixtures/in.js"]);
});

test("outline paging counts member rows only — section headers do not eat limit", async () => {
  const lsp = new Lsp();
  lsp.prepare = async () => {};
  lsp.repeatedIifeDecl = () => [];
  const rows = [
    "Symbol  :2  IIFE module: 1 exported, 0 internal",
    ...Array.from({ length: 14 }, (_, i) => `  [export] fn${i + 1}  function  :${i + 1}`),
  ];
  lsp.outlineRows = async () => ({ file: "mod.js", rows });
  const pageLines = async (offset, limit) => {
    const result = await callTool(lsp, "lsp_outline", { file: "mod.js", offset, limit });
    assert.equal(result.isError, false);
    return result.content[0].text.split("\n");
  };
  const first = await pageLines(0, 8);
  assert.equal(first[0], "mod.js");
  assert.equal(first[1], rows[0]);
  assert.equal(first.filter(l => l.startsWith("  [export]")).length, 8);
  assert.equal(first.at(-1), "… 6 more rows (offset: 8)");
  const second = await pageLines(8, 8);
  assert.equal(second.filter(l => l.startsWith("  [export]")).length, 6);
  assert.equal(second.at(-1)?.startsWith("…"), false);
  const seen = new Set();
  for (let offset = 0; offset < 14;) {
    const lines = await pageLines(offset, 8);
    for (const line of lines) if (line.startsWith("  [export]")) seen.add(line);
    const footer = lines.at(-1);
    const m = footer?.match(/^… (\d+) more rows \(offset: (\d+)\)$/);
    offset = m ? Number(m[2]) : 14;
  }
  assert.equal(seen.size, 14);
});

test("repeated declarations page across raw sections without inner page footers", async () => {
  const lsp = new Lsp();
  lsp.prepare = async () => {};
  lsp.repeatedIifeDecl = () => [{ file: "stub.js" }, { file: "stub.js" }, { file: "active.js" }];
  lsp.outlineRows = async ({ file }) => ({
    file, rows: file === "stub.js" ? Array.from({ length: 2001 }, (_, i) => `  member ${i + 1}`) : ["active.js", "  active member"],
  });
  const ask = async (offset, limit) => {
    const result = await callTool(lsp, "lsp_outline", { symbol: "Audio", offset, limit });
    assert.equal(result.isError, false);
    return result.content[0].text.split("\n");
  };
  const heading = "multiple declarations of Audio; runtime load order may determine the implementation";
  assert.deepEqual(await ask(1999, 2), [heading, "  member 2000", "  member 2001", "… 1 more rows (offset: 2001)"]);
  assert.deepEqual(await ask(2001, 2), [heading, "active.js", "  active member"]);
  assert.deepEqual(await ask(2002, 2), [heading, "offset 2002 is past the last of 2002 rows"]);
});

test("scoped supplemental caller scans and fallback hints stay inside the requested path", async () => {
  const { dir, w } = lspFixture("lsp-scoped-hints-");
  w("jsconfig.json", jsconfig());
  w("src/core.js", "const Head = { make() { return 1; }, hint() { return 2; } };\n");
  w("src/wanted.js", 'function wanted() { return Head["make"](); }\n');
  w("src/outside.js", "const value = other.hint();\n");
  w("index.html", "<script>Head.hint()</script>\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/core.js", idleMs: 0 });
  const patternRows = lsp.patternRows.bind(lsp), scopes = [];
  lsp.patternRows = (head, member, scope) => { scopes.push(scope); return patternRows(head, member, scope); };
  const query = async (name, symbol, path) => {
    const result = await callTool(lsp, name, { symbol, path });
    assert.equal(result.isError, false, result.content[0].text);
    return result.content[0].text;
  };
  try {
    const callers = await query("lsp_callers", "Head.make", "src/wanted.js");
    assert.deepEqual(scopes, ["src/wanted.js"]);
    assert.deepEqual(callers.split("\n").slice(1), ["src/wanted.js:1  wanted  ×1"]);
    const refs = await query("lsp_references", "Head.make", "src/wanted.js");
    assert.deepEqual(refs.split("\n").slice(1).map(row => row.split("  ")[0]), ["src/wanted.js:1:34"]);
    const scoped = await query("lsp_references", "Head.hint", "src/core.js");
    const page = await query("lsp_references", "Head.hint", "index.html");
    assert.deepEqual(lsp.memberTextHits("hint", "src/core.js"), []);
    assert.deepEqual(lsp.memberTextHits("hint").map(row => row.file), ["src/outside.js"]);
    assert.deepEqual(await lsp.outsideNote({ symbol: "Head.hint" }, null, "src/core.js"), []);
    assert.equal(scoped.split("\n")[0].split("; ").at(-1), 'scope path "src/core.js": 1 of 1 resolved references)');
    assert.equal(page.split("; ").at(-1).split(")")[0], "not indexed, verify each");
    assert.equal(page.split("\n")[0].split("): ").at(-1), "index.html:1)");
  } finally {
    lsp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("HTML hints report only JavaScript text in inline script bodies at original source lines", async () => {
  const { dir, w } = lspFixture("lsp-inline-hints-");
  const page = "fixtures/page.html", sideScript = "standalone.js";
  w(page, [
    "<!-- <script>Head.hint();</script> -->",
    '<div title="<script>Head.hint()</script>">Head.hint()</div>',
    "<style><script>Head.hint();</script></style>",
    "<textarea><script>Head.hint();</script></textarea>",
    "<template><template><script>Head.hint();</script></template></template>",
    '<script src="external.js">Head.hint();</script>',
    '<script type="application/json">{"probe":"Head.hint()"}</script>',
    "<script type=importmap>{\"imports\":{\"Head.hint\":\"./x.js\"}}</script>",
    '<script title="quoted >" data-src="inline">',
    "  // Head.hint();",
    "  /*",
    "     Head.hint();",
    "  */",
    '  const label = "Head.hint()";',
    "  const pattern = /Head.hint/;",
    "  const example = `Head.hint() ${Head.hint()}`;",
    "  <!-- Head.hint();",
    "  --> Head.hint();",
    "  Head.hint();",
    "</script>",
    '<script TYPE=" Module ">Head?.hint();</script>',
    "<SCRIPT TYPE=text/javascript1.5>Head.hint();</SCRIPT>",
  ].join("\r\n"));
  w(sideScript, "// Head.hint();\nHead.hint();\n");
  const lsp = new Lsp({ root: dir, src: "src" });
  const args = { symbol: "Head.hint" };
  try {
    assert.deepEqual(await lsp.outsideNote(args, null, page), [
      `4 inline script text matches of Head.hint outside src/ (text evidence; not indexed, verify each): ${page}:16, ${page}:19, ${page}:21, ${page}:22`,
    ]);
    const legacy = [`2 text matches of Head.hint outside src/ (inline scripts, service worker, other pages; not indexed, verify each): ${sideScript}:1, ${sideScript}:2`];
    assert.deepEqual(await lsp.outsideNote(args, null, sideScript), legacy);
    assert.deepEqual(await lsp.outsideNote(args, null), legacy, "automatic page discovery stays bounded");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("closure distinguishes a bounded frontier from a completed alias scan", async () => {
  const lsp = new Lsp(), file = "chain.js", uri = lsp.uriOf(file);
  const loc = line => ({ uri, range: { start: { line, character: 0 } } });
  lsp.mtimes.set(file, "stamp");
  lsp.ensureOpen = () => {};
  lsp.tag = (_file, line) => line === 2 ? "use" : "def";
  lsp.request = async (_, { position }) => [loc(position.line + 1)];
  assert.deepEqual(await lsp.memberClosure([loc(0)], { rounds: 1 }), { rows: [loc(1)], limited: true });
  assert.deepEqual(await lsp.memberClosure([loc(0)], { rounds: 2 }), { rows: [loc(1), loc(2)], limited: false });
});

// #10823 X5-4: inRoot was lexical only, so a symlink inside the root reached any file.
test("inRoot refuses a symlink that escapes the workspace; an in-root link still resolves", () => {
  const { dir, w } = lspFixture("lsp-inroot-");
  const outside = lspFixture("lsp-outside-");
  try {
    w("src/a.js", "var a = 1;\n");
    fs.writeFileSync(path.join(outside.dir, "secret.js"), "var s = 1;\n");
    fs.symlinkSync(path.join(outside.dir, "secret.js"), path.join(dir, "src/escape.js"));
    fs.symlinkSync(outside.dir, path.join(dir, "linkdir"));
    fs.symlinkSync(path.join(dir, "src/a.js"), path.join(dir, "src/alias.js"));
    const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
    assert.equal(lsp.inRoot("src/a.js"), "src/a.js");
    assert.equal(lsp.inRoot("src/alias.js"), "src/alias.js", "a link that stays inside the root is fine");
    assert.throws(() => lsp.inRoot("src/escape.js"), /inside the workspace.*symlink/);
    assert.throws(() => lsp.inRoot("linkdir/secret.js"), /inside the workspace.*symlink/);
    assert.throws(() => lsp.inRoot("../x.js"), /inside the workspace/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside.dir, { recursive: true, force: true });
  }
});

// #10823 X5-6: the cloud shim double-quoted the target, so `$` in the path expanded.
test("installCloudCwdShim single-quotes the target: `$`, backticks and quotes stay literal", () => {
  const { dir } = lspFixture("lsp-shim-");
  try {
    const repo = path.join(dir, "re'po$HOME`x`"), host = path.join(dir, "host");
    fs.mkdirSync(path.join(repo, "tools/mcp"), { recursive: true });
    const name = "fixture-probe.sh", target = path.join(repo, "tools", "mcp", name);
    fs.writeFileSync(target, 'printf "%s" "$0"\n');
    const { written } = installCloudCwdShim({ repoRoot: repo, hostCwd: host, scripts: [name] });
    assert.equal(shellQuote("a'b"), "'a'\\''b'");
    const r = spawnSync("bash", [written[0]], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, target, "the shim execs the literal path");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI exits 2 on an unknown -- flag instead of dropping it and answering (#10980)", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/mcp/lsp-mcp.mjs"), "edges", "js/core/log.js", "--totally-unknown-flag"],
    { cwd: ROOT, encoding: "utf8", env: cleanEnv(), timeout: scaledMs(15000) });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stdout, "", "no query ran");
  assert.equal(r.stderr, "apex-lsp: unknown flag --totally-unknown-flag for edges (run with --help)\n");
});
