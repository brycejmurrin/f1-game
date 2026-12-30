// apex-tools-mcp-jobs.test.mjs — apex-tools MCP (local CLI wrap): track sessions, resources, jobs and their logs.
// No Chromium or network. The unit-test reporter fixture runs the real Node test runner. One of eight files split from the
// original apex-tools-mcp.test.mjs (T1-16, #3043); shared fixtures: tests/helpers/apex-tools-mcp.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { ROOT, MCP, rpc, callCli, callTools, extrasCtx, jid } from "../helpers/apex-tools-mcp.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { captureIdentity } from "../../tools/lib/survey-scenarios.mjs";
import { describeJobDiagnosis } from "../../tools/mcp/apex-job-diagnosis.mjs";
import { handleRpc } from "../../tools/mcp/apex-tools-mcp.mjs";
import { createHudResourceRegistry } from "../../tools/mcp/hud-resource-evidence.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createGateway } from "../../tools/mcp/chat-gateway.mjs";

const captureFingerprint = (bytes) => ({ bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });

test("2026-10-03 tools: track session, jobs and UI pin their argv and refuse bad input", () => {
  const body = (r) => JSON.parse(r.stdout);
  const ok = (name, args, re) => {
    const r = callCli(name, { dryRun: true, ...args });
    assert.equal(r.status, 0, `${name} ${JSON.stringify(args)}: ${r.stdout}${r.stderr}`);
    const b = body(r);
    if (re) assert.match(JSON.stringify(b.argv ?? b.command), re, name);
    return b;
  };
  const bad = (name, args, code = "bad_args") => {
    const b = body(callCli(name, args));
    assert.equal(b.ok, false, `${name} ${JSON.stringify(args)} should refuse`);
    assert.equal(b.error, code, `${name} ${JSON.stringify(args)}: ${b.message}`);
  };
  ok("apex_track", { op: "open", track: "spa" }, /track-session\.mjs","--serve","--track","spa","--out",".*artifacts\/track-session\/spa/);
  bad("apex_track", { op: "open", track: "atlantis" });
  bad("apex_track", { op: "open", track: "spa", out: "/tmp/x" }, "path_escaped");
  bad("apex_track", { op: "shot", cam: "drone" });
  bad("apex_track", { op: "shot", frac: 2 });
  bad("apex_track", { op: "shot" }, "track_not_open");
  ok("apex_job_start", { kind: "survey_track", track: "monza", oblique: true }, /survey-track\.mjs","monza","--oblique/);
  const matrix = ok("apex_job_start", { kind: "ui_matrix", screens: "settings,garage", viewports: "ios-*", scale: "100,130" }, /--screens=settings,garage","--viewports=ios-\*","--scale=100,130/);
  assert.equal(typeof matrix.estimateMs, "number", "ui_matrix dryRun names estimateMs (hud_survey-style)");
  assert.ok(matrix.estimateMs > 0 && matrix.cells >= 2, `ui_matrix cells/estimate: ${JSON.stringify(matrix)}`);
  ok("apex_job_start", { kind: "flicker_gate", site: "a,b" }, /"--site","a","--site","b"/);
  ok("apex_job_start", { kind: "livery_contrast", team: "ferrari" }, /--team=ferrari/);
  bad("apex_job_start", { kind: "rm_rf" });
  bad("apex_job_start", { kind: "ui_gallery", screens: "--write" });
  bad("apex_job_start", { kind: "survey_track", track: "nope" });
  bad("apex_job_status", { jobId: "missing" });   // not the shape jobStart mints
  bad("apex_job_cancel", { jobId: "../missing" });
  bad("apex_job_status", { jobId: jid("float_all", 404) }, "unknown_job");
  bad("apex_job_cancel", { jobId: jid("float_all", 404) }, "unknown_job");
  ok("apex_ui_fit", { screen: "settings", scale: 130 }, /--screens=settings","--viewports=ios-iphone-landscape","--jobs=1","--json","--scale=130/);
  bad("apex_ui_fit", { screen: "--all" });
  bad("apex_ui_fit", { screen: "settings", scale: 500 });
  ok("apex_ui_shot", { screen: "garage", viewport: "desktop-1440x900" }, /--screen=garage","--viewport=desktop-1440x900/);
  // apex_unit_test: one file under tests/unit/, optional --test-name-pattern.
  const unit = ok("apex_unit_test", { file: "tests/unit/hud-layout.test.mjs" });
  assert.deepEqual(unit.argv.slice(1), ["--test", "--test-reporter=tap", "tests/unit/hud-layout.test.mjs"]);
  const pat = ok("apex_unit_test", { file: "tests/unit/hud-layout.test.mjs", pattern: "HELMET" });
  assert.deepEqual(pat.argv.slice(1), ["--test", "--test-reporter=tap", "--test-name-pattern", "HELMET", "tests/unit/hud-layout.test.mjs"]);
  bad("apex_unit_test", { file: "tests/specs/camera.spec.js" });
  bad("apex_unit_test", { file: "tests/unit/" + "no-such-file.test.mjs" });   // a missing file is refused (docs-integrity: not a path literal)
  bad("apex_unit_test", { file: "../etc/passwd" });
  bad("apex_unit_test", {});
  const src = fs.readFileSync(MCP, "utf8");
  for (const n of ["apex_track", "apex_ui_fit", "apex_ui_shot"]) assert.match(src, new RegExp(`name: "${n}",\\s*week: 7,\\s*kind: "browser"`), `${n} takes the browser lock`);
  for (const n of ["apex_job_start", "apex_job_status", "apex_job_cancel"]) assert.match(src, new RegExp(`name: "${n}",\\s*week: 7,\\s*kind: "tree"`), `${n} is a tree tool`);
});

test("UI fit requires fresh measured layout evidence for its screen, viewport and scale", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const fake = mkTmpDir("apex-ui-fit-");
  const report = path.join(fake, "artifacts", "layout-audit", "audit.json");
  const viewport = "ios-iphone-landscape";
  const screen = "settings";
  const row = { screen, viewport, rootPresent: true, docOverflowX: false, clipped: [] };
  const history = JSON.stringify({ rows: [row, { ...row, viewport: `${viewport}@130` }] });
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, history);
  let response;
  const calls = [];
  const { ctx, released } = extrasCtx({ ROOT: fake, runSpawn: async (argv) => {
    calls.push(argv);
    const { out, rest } = splitOut(response);
    return { content: [{ type: "text", text: JSON.stringify({ ok: true, exit: 0, stdout: rest, stderr: "producer diagnostic", out }) }] };
  } });
  const { handlers } = createExtras(ctx);
  const doc = (rows, ok = true) => JSON.stringify({ ok, outDir: "artifacts/layout-audit", rows });
  const fit = async (stdout, scale) => {
    response = stdout;
    const result = await handlers.apex_ui_fit({ screen, viewport, scale }, {});
    return JSON.parse(result.content[0].text);
  };
  const skip = doc([{ screen, viewport, skipped: "boot failed" }], false);
  const skipped = await fit(`BOOT FAILED\n  a skip is NOT a pass\n${skip}`);
  assert.deepEqual([skipped.ok, skipped.error, skipped.out.skipped, skipped.out.clean], [false, "measurement_skipped", "boot failed", false]);
  assert.equal(skipped.stderr, "producer diagnostic");
  assert.equal(skipped.stdout, "BOOT FAILED\n  a skip is NOT a pass");
  assert.equal((await fit(doc([{ screen, viewport: `${viewport}@130`, skipped: "boot failed" }], false), 130)).error, "measurement_skipped");
  assert.equal((await fit(`${skip}\n  a skip is NOT a pass`)).error, "no_result", "trailing text cannot revive historical evidence");
  assert.equal((await fit(doc([]))).error, "no_result");
  assert.equal((await fit(doc([row]), 130)).error, "no_result");
  assert.equal((await fit(doc([{ ...row, viewport: `${viewport}@130`, screen: "garage" }]), 130)).error, "no_result");
  assert.equal((await fit(doc([{ ...row, viewport: `${viewport}@130` }]), 130)).error, "no_result", "a requested tag does not prove both sliders applied");
  assert.equal((await fit(doc([{ ...row, viewport: `${viewport}@130`, scaleApplied: { ui: 130, hud: 100 } }]), 130)).error, "no_result");
  assert.equal((await fit(doc([{ screen, viewport }]))).error, "no_result", "an identity-only row was not measured");
  assert.equal((await fit(doc([row]), 100)).error, "no_result", "an untagged device default need not be 100%");
  assert.equal((await fit(doc([{ ...row, viewport: `${viewport}@100`, scaleApplied: { ui: 100, hud: 100 } }]), 100)).out.clean, true);
  assert.equal((await fit(doc([{ ...row, scaleApplied: { ui: 100, hud: 100 } }]), 100)).out.clean, true);
  assert.equal((await fit(doc([{ ...row, viewport: `${viewport}@51`, scaleApplied: { ui: 51, hud: 70 } }]), 51)).out.clean, true);
  assert.equal((await fit(doc([{ ...row, viewport: `${viewport}@51.13`, scaleApplied: { ui: 51.25, hud: 70 } }]), 51.13)).out.clean, true);
  assert.equal((await fit(doc([row]))).out.clean, true);
  const problems = await fit(doc([{ ...row, viewport: `${viewport}@130`, scaleApplied: { ui: 130, hud: 130 },
    clipped: [{ el: "#menu" }], docOverflowX: true }]), 130);
  assert.deepEqual([problems.out.clean, problems.out.problems], [false, [{ kind: "clipped", n: 1 }, { kind: "docOverflowX", n: 1 }]]);
  assert.deepEqual((await fit(doc([{ ...row, rootPresent: false }]))).out.problems, [{ kind: "missingRoot", n: 1 }]);
  const covered = await fit(doc([{ ...row, hudOverlap: ["x"] }]));
  assert.deepEqual([covered.out.clean, covered.out.problems], [false, [{ kind: "hudOverlap", n: 1 }]], "#15399: a readout over a control is a problem");
  assert.equal(released.n, calls.length);
  assert.deepEqual(calls.find((argv) => argv.includes("--scale=130")).slice(2),
    [`--screens=${screen}`, `--viewports=${viewport}`, "--jobs=1", "--json", "--scale=130"]);
  assert.deepEqual(fs.readdirSync(path.join(fake, "artifacts"), { recursive: true }).sort(), ["layout-audit", "layout-audit/audit.json"]);
  assert.equal(fs.readFileSync(report, "utf8"), history);
});

test("apex_unit_test reports real pass/fail counts and preserves full TAP output", (t) => {
  const file = "tests/unit/visual-oracle.test.mjs";
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "unit-reporter-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const preload = path.join(dir, "failure.cjs");
  // Register the intentional failure only in the selected test worker.
  fs.writeFileSync(preload, [
    'if (process.env.NODE_TEST_CONTEXT && process.argv[1] === process.env.APEX_REPORTER_TEST_FILE) {',
    '  require("node:test")("reporter fixture", () => { throw Error("fixture failure"); });',
    '}',
  ].join("\n"));
  const run = (full, fail) => {
    const env = { APEX_MCP_MOCK: "0", NODE_TEST_CONTEXT: undefined };
    if (fail) {
      env.APEX_REPORTER_TEST_FILE = path.join(ROOT, file);
      env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--require="${preload}"`].filter(Boolean).join(" ");
    }
    const pattern = "^visual content|^reporter fixture$";
    const result = callCli("apex_unit_test", { file, full, pattern }, env);
    assert.equal(result.status, fail ? 1 : 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  const pass = run(false, false);
  assert.equal(pass.exit, 0);
  assert.deepEqual(pass.out, { tests: 1, pass: 1, fail: 0, failing: [] });
  const failed = run(false, true);
  assert.equal(failed.exit, 1);
  assert.deepEqual(failed.out, { tests: 2, pass: 1, fail: 1, failing: ["reporter fixture"] });
  assert.match(failed.stdout, /fixture failure/);
  const full = run(true, false);
  const lines = full.stdout.trimEnd().split("\n");
  assert.equal(lines[0], "TAP version 13");
  assert.deepEqual(lines.filter(line => line.startsWith("# pass ")), ["# pass 1"]);
});

test("resources/list and resources/read serve the agent references", () => {
  const out = rpc([
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", id: 2, method: "resources/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "apex://debug-hooks" } },
    { jsonrpc: "2.0", id: 4, method: "resources/read", params: { uri: "file:///etc/passwd" } },
    { jsonrpc: "2.0", id: 5, method: "resources/templates/list", params: {} },
    { jsonrpc: "2.0", id: 6, method: "resources/read", params: { uri: "apex://debug-hooks/cameras" } },
    { jsonrpc: "2.0", id: 7, method: "resources/read", params: { uri: "apex://debug-hooks/../../etc" } },
    { jsonrpc: "2.0", id: 8, method: "resources/read", params: { uri: "apex://start-here" } },
  ]);
  const byId = (i) => out.find((m) => m.id === i);
  assert.ok(byId(1).result.capabilities.resources);
  assert.equal(byId(1).result.instructions, byId(8).result.contents[0].text, "start-here is the instructions map");
  assert.ok(byId(1).result.instructions.length < 3600, "room for the gateway's sentence inside Claude Code's 4,096-char cap");
  assert.deepEqual(byId(2).result.resources.map((r) => r.name), ["start-here", "debug-hooks", "AGENT-SURFACE.md", "APEX-TOOLS-MCP.md"]);
  const index = byId(3).result.contents[0].text;
  const slugs = index.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2).split(" — ")[0]);
  assert.ok(slugs.some((s) => s === "cameras"), slugs);
  assert.equal(byId(4).error.code, -32002, "only the listed docs are readable");
  assert.equal(byId(5).result.resourceTemplates[0].uriTemplate, "apex://debug-hooks/{section}");
  const cameras = byId(6).result.contents[0].text;
  assert.equal(cameras.split("\n")[0], "## Cameras");
  assert.ok(cameras.length < 50000, "a section fits under Claude Code's 50,000-char spill threshold");
  assert.equal(byId(7).error.code, -32002);
  // Every section the index names is readable and fits; the sections rebuild the whole file.
  const parts = rpc(slugs.map((s, i) => ({ jsonrpc: "2.0", id: 100 + i, method: "resources/read", params: { uri: `apex://debug-hooks/${s}` } })));
  const texts = slugs.map((_, i) => parts.find((m) => m.id === 100 + i).result.contents[0].text);
  assert.ok(texts.every((t) => t.length < 50000), "every DEBUG-HOOKS section fits; split one that outgrows 50,000 chars");
  assert.equal(texts.join(""), fs.readFileSync(path.join(ROOT, "docs/DEBUG-HOOKS.md"), "utf8"));
});

test("synchronous HUD resource links read exact producer bytes through Apex and the gateway", async (t) => {
  const { default: sharp } = await import("sharp");
  const parent = path.join(ROOT, "artifacts");
  fs.mkdirSync(parent, { recursive: true });
  const outDir = fs.mkdtempSync(path.join(parent, "hud-resource-test-"));
  const rel = path.relative(ROOT, outDir);
  const oldMock = process.env.APEX_MCP_MOCK;
  process.env.APEX_MCP_MOCK = "1";
  t.after(() => {
    if (oldMock === undefined) delete process.env.APEX_MCP_MOCK;
    else process.env.APEX_MCP_MOCK = oldMock;
    fs.rmSync(outDir, { recursive: true, force: true });
  });
  const pixel = () => sharp({ create: { width: 4, height: 4, channels: 3, background: "#263610" } });
  const png = await pixel().png().toBuffer();
  const jpg = await pixel().jpeg().toBuffer();
  const report = JSON.stringify({ findings: [], note: "🏁" });
  const fixtures = new Map([
    ["report.json", ["application/json", report]], ["index.md", ["text/markdown", "# HUD index\n"]],
    ["findings.md", ["text/markdown", "# HUD findings\n"]], ["index.html", ["text/html", "<p>HUD preview</p>"]],
    ["mock-cell.png", ["image/png", png]], ["sheet.jpg", ["image/jpeg", jpg]],
  ]);
  fs.mkdirSync(path.join(outDir, "shots"));
  for (const [name, [, bytes]] of fixtures) fs.writeFileSync(path.join(outDir, name), bytes);
  fs.writeFileSync(path.join(outDir, "shots", "mock-cell.png"), png);

  let id = 0;
  const call = (method, params) => handleRpc({ jsonrpc: "2.0", id: ++id, method, params });
  const gateway = await createGateway({
    captureWorkerUrl: "",
    connect: async () => ({
      close: async () => {},
      readResource: async (params) => {
        const result = await call("resources/read", params);
        if (result.error) throw Object.assign(new Error(result.error.message), { code: result.error.code });
        return result.result;
      },
    }),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "hud-resource-fixture", version: "1" });
  t.after(async () => { await client.close(); await gateway.close(); await gateway.server.close(); });
  await gateway.server.connect(serverTransport);
  await client.connect(clientTransport);

  const tools = new Map([
    ["hud_mock", ["sheet.jpg", "index.md", "report.json", "mock-cell.png"]],
    ["hud_frame", ["mock-cell.png", "report.json"]],
    ["hud_survey", ["findings.md", "index.html", "report.json"]],
  ]);
  const runReports = [];
  for (const [mode, names] of tools) {
    const response = await call("tools/call", { name: "apex_capture", arguments: { mode, async: false, options: { out: rel } } });
    assert.equal(response.result?.structuredContent?.ok, true, JSON.stringify(response.error || response.result?.structuredContent));
    assert.equal(response.result.structuredContent.report, path.join(rel, "report.json"));
    const links = response.result.content.filter((item) => item.type === "resource_link");
    assert.deepEqual(links.map((link) => link.name), names);
    for (const { uri, name } of links) {
      const [mimeType, bytes] = fixtures.get(name);
      const expected = { uri, mimeType, ...(Buffer.isBuffer(bytes) ? { blob: bytes.toString("base64") } : { text: bytes }) };
      assert.deepEqual((await call("resources/read", { uri })).result.contents, [expected]);
      assert.deepEqual((await client.readResource({ uri })).contents, [expected]);
      if (name === "report.json") runReports.push(uri);
    }
  }
  assert.equal(new Set(runReports).size, tools.size);
  fs.writeFileSync(path.join(outDir, "report.json"), report.replace("🏁", "🏎"));
  for (const uri of [...runReports, runReports[0].replace(/\/\d+$/, "/99")]) {
    assert.equal((await call("resources/read", { uri })).error.code, -32002);
  }
});

test("synchronous HUD evidence refuses unsafe, oversized, missing and expired files", (t) => {
  const parent = path.join(ROOT, "artifacts");
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, "hud-resource-bounds-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "run");
  fs.mkdirSync(dir);
  const write = (name, body) => fs.writeFileSync(path.join(dir, name), body);
  write("ok.json", "{}");
  write("invalid.png", "not a PNG");
  write("large.json", JSON.stringify({ data: "x".repeat(512 * 1024) }));
  fs.writeFileSync(path.join(root, "outside.json"), "{}");
  fs.symlinkSync(path.join(dir, "ok.json"), path.join(dir, "leaf.json"));
  fs.symlinkSync(root, path.join(dir, "dir-link"));
  let time = 0;
  const registry = createHudResourceRegistry(ROOT, { now: () => time });
  const artifacts = ["ok.json", "invalid.png", "large.json", "missing.json", "leaf.json", "dir-link/outside.json", "../outside.json"]
    .map((name) => [path.relative(ROOT, path.join(dir, name)), name.endsWith(".png") ? "image/png" : "application/json", name]);
  const [link, ...extras] = registry.register(path.relative(ROOT, dir), artifacts);
  assert.deepEqual(extras, []);
  assert.equal(link.name, "ok.json");
  assert.deepEqual(registry.read(link.uri), { uri: link.uri, mimeType: "application/json", text: "{}" });
  fs.renameSync(path.join(dir, "ok.json"), path.join(dir, "saved.json"));
  fs.symlinkSync(path.join(dir, "saved.json"), path.join(dir, "ok.json"));
  assert.equal(registry.read(link.uri), null);
  fs.unlinkSync(path.join(dir, "ok.json"));
  fs.renameSync(path.join(dir, "saved.json"), path.join(dir, "ok.json"));
  time = 15 * 60 * 1000;
  assert.equal(registry.read(link.uri), null);
});

test("completed HUD job links resolve through MCP to the verified, bounded evidence", async (t) => {
  const { default: sharp } = await import("sharp");
  const root = fs.mkdtempSync(path.join(ROOT, "artifacts", "job-evidence-test-"));
  const outDir = path.join(root, "fixtures", "hud");
  const jobDir = path.join(ROOT, "artifacts", "logs", "apex-jobs");
  const records = [];
  t.after(() => {
    for (const file of records) fs.rmSync(file, { force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(jobDir, { recursive: true });
  const file = (name) => path.join(outDir, name);
  const rel = (abs) => path.relative(ROOT, abs);
  const png = await sharp({ create: { width: 30, height: 20, channels: 3, background: "#263610" } }).png().toBuffer();
  const report = JSON.stringify({ findings: [{ severity: "high", kind: "overlap", cell: "sample",
    detail: 'observed 🏁 fixtures/hud with "quotes"' }], padding: "x".repeat(16500) });
  const reportBytes = Buffer.from(report);
  const split = reportBytes.indexOf(Buffer.from("🏁")) + 1;
  const markdown = "# HUD index\n\nMeasure the chosen cell.\n";
  fs.writeFileSync(file("sample.png"), png);
  fs.writeFileSync(file("report.json"), report);
  fs.writeFileSync(file("index.md"), markdown);
  fs.writeFileSync(file("findings.md"), markdown);
  const write = (kind, serial, state, fields) => {
    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const id = `${kind}-t${serial}-${process.pid}-${suffix}`;
    const log = path.join(jobDir, `${id}.log`);
    const manifest = path.join(jobDir, `${id}.json`);
    const now = Date.now();
    fs.writeFileSync(log, JSON.stringify({ ok: state === "done", out: rel(outDir), ...fields }), { flag: "wx" });
    records.push(log);
    fs.writeFileSync(manifest, JSON.stringify({ id, kind, state, exit: state === "done" ? 0 : 1, started: now,
      ended: now, argv: [], log: rel(log), stderr: `${rel(log)}.err`, exitReceipt: true }), { flag: "wx" });
    records.push(manifest);
    return id;
  };
  const reportPath = rel(file("report.json"));
  const shot = write("hud_shot", 7301, "done", { report: reportPath, cells: [{ shot: rel(file("sample.png")), detail: "a".repeat(21000) }] });
  const mock = write("hud_mock", 7302, "done", { report: reportPath, index: rel(file("index.md")), unrelated: rel(file("sample.png")) });
  const failed = write("hud_shot", 7303, "failed", { report: reportPath });
  const survey = write("hud_survey", 7304, "done", { findingsMd: rel(file("findings.md")) });
  const asUri = (id, role) => `apex://job-evidence/${id}/${role}`;
  const get = (uri) => ["resources/read", { uri }];
  const stats = (args) => ["tools/call", { name: "apex_job_status", arguments: args }];
  const ask = (...calls) => {
    const replies = rpc(calls.map(([method, params], id) => ({ jsonrpc: "2.0", id, method, params })));
    return calls.map((_, id) => replies.find((r) => r.id === id));
  };
  const shotUri = asUri(shot, "shot"), reportUri = asUri(shot, "report"), indexUri = asUri(mock, "index");
  const findingsUri = asUri(survey, "findings");
  const [details, listing, imageRead, reportRead, indexRead, findingsRead, failedRead, wrongRole, malformed, templates] = ask(
    stats({ jobId: shot, wait: 1 }), stats({ kind: "hud_shot", state: "done", limit: 1 }),
    get(shotUri), get(reportUri), get(indexUri), get(findingsUri), get(asUri(failed, "report")), get(asUri(mock, "shot")), get(`${reportUri}/../index`),
    ["resources/templates/list", {}]);
  const [output, shotLink, reportLink] = details.result.content;
  assert.deepEqual(JSON.parse(output.text), details.result.structuredContent);
  assert.equal(details.result.structuredContent.out.truncated, true);
  assert.equal(details.result.structuredContent.out.report, reportPath);
  assert.equal(details.result.structuredContent.waitedS, 0);
  assert.deepEqual([shotLink, reportLink].map(({ type, uri, size }) => [type, uri, size]),
    [["resource_link", shotUri, png.length], ["resource_link", reportUri, Buffer.byteLength(report)]]);
  assert.deepEqual(listing.result.content.map(({ type }) => type), ["text"]);
  assert.deepEqual(imageRead.result.contents, [{ uri: shotUri, mimeType: "image/png", blob: png.toString("base64") }]);
  assert.deepEqual(reportRead.result.contents, [{ uri: reportUri, mimeType: "application/json", text: report }]);
  assert.deepEqual(indexRead.result.contents, [{ uri: indexUri, mimeType: "text/markdown", text: markdown }]);
  assert.deepEqual(findingsRead.result.contents, [{ uri: findingsUri, mimeType: "text/markdown", text: markdown }]);
  assert.deepEqual([failedRead, wrongRole, malformed].map((result) => result.error.code), [-32002, -32002, -32002]);
  assert.ok(templates.result.resourceTemplates.some(({ uriTemplate }) => uriTemplate === "apex://job-evidence/{jobId}/{role}"));

  const evidence = (id, role, page = {}) => stats({ jobId: id, evidence: { role, ...page } });
  const [first, binary, listed] = ask(evidence(shot, "report", { limit: split }), evidence(shot, "shot"), ["tools/list", {}]);
  const firstPage = first.result.structuredContent.evidence;
  const firstVersion = `sha256:${createHash("sha256").update(reportBytes).digest("hex")}`;
  const pinnedReportUri = `${reportUri}?version=${firstVersion}`;
  const [pinnedReport, malformedPin, duplicatePin] = ask(get(pinnedReportUri), get(`${reportUri}?version=invalid`),
    get(`${pinnedReportUri}&version=${firstVersion}`));
  assert.deepEqual(pinnedReport.result.contents, [{ uri: pinnedReportUri, mimeType: "application/json", text: report }]);
  assert.deepEqual([malformedPin, duplicatePin].map(({ error }) => error.code), [-32002, -32002]);
  assert.deepEqual(JSON.parse(first.result.content[0].text), first.result.structuredContent);
  assert.deepEqual([firstPage.uri, firstPage.offset, firstPage.bytes, firstPage.totalBytes, firstPage.nextOffset, firstPage.version],
    [reportUri, 0, split, reportBytes.length, split, firstVersion]);
  assert.equal(firstPage.encoding, "base64");
  assert.deepEqual(Buffer.from(firstPage.data, "base64"), reportBytes.subarray(0, split));
  assert.deepEqual(Buffer.from(binary.result.structuredContent.evidence.data, "base64"), png);
  const { detail: publishedDetail, evidence: published } = listed.result.tools.find((tool) => tool.name === "apex_job_status").inputSchema.properties;
  assert.deepEqual(publishedDetail.enum, ["summary", "diagnosis", "retry", "evidence_index", "capture_progress"]);
  assert.deepEqual(published.required, ["role"]);
  assert.deepEqual(Object.keys(published.properties), ["role", "cellId", "offset", "limit", "version", "checkpoint"]);
  assert.ok(published.properties.role.enum.includes("stdout"));
  assert.equal(published.properties.cellId.type, "string");

  const [middle, eof, ...invalid] = ask(evidence(shot, "report", { offset: firstPage.nextOffset, version: firstVersion, limit: 16384 }),
    evidence(shot, "report", { offset: reportBytes.length, version: firstVersion }),
    evidence(shot, "report", { offset: 7 }), evidence(shot, "report", { limit: 16385 }),
    evidence(shot, "report", { offset: reportBytes.length + 1, version: firstVersion }),
    evidence(shot, "report", { version: `sha256:${"g".repeat(64)}` }),
    evidence(shot, "report", { path: "fixtures/hud/report.json" }),
    stats({ evidence: { role: "report" } }), stats({ jobId: shot, wait: 1, evidence: { role: "report" } }),
    stats({ jobId: shot, offset: 0, evidence: { role: "report" } }));
  assert.deepEqual(invalid.map(({ result }) => [result.structuredContent.error, result.isError]), invalid.map(() => ["bad_args", true]));
  const middlePage = middle.result.structuredContent.evidence;
  assert.deepEqual([middlePage.offset, middlePage.bytes, middlePage.nextOffset, middlePage.version],
    [split, 16384, split + 16384, firstVersion]);
  const eofPage = eof.result.structuredContent.evidence;
  assert.deepEqual([eofPage.offset, eofPage.bytes, eofPage.nextOffset, eofPage.data], [reportBytes.length, 0, null, ""]);
  const [last] = ask(evidence(shot, "report", { offset: middlePage.nextOffset, version: firstVersion }));
  const lastPage = last.result.structuredContent.evidence;
  assert.equal(lastPage.nextOffset, null);
  assert.deepEqual(Buffer.concat([firstPage, middlePage, lastPage].map((page) => Buffer.from(page.data, "base64"))), reportBytes);

  const changedReport = report.replace("observed", "modified");
  fs.writeFileSync(file("report.json"), changedReport);
  const [changed, changedResource, stalePinnedResource, wrongJob, wrongEvidenceRole] = ask(evidence(shot, "report", { offset: split, version: firstVersion }),
    get(reportUri), get(pinnedReportUri), evidence(failed, "report"), evidence(mock, "shot"));
  assert.equal(changed.result.structuredContent.error, "job_evidence_changed");
  assert.equal(Object.hasOwn(changed.result.structuredContent, "evidence"), false);
  assert.equal(changedResource.result.contents[0].text, changedReport);
  assert.equal(stalePinnedResource.error.code, -32002);
  assert.deepEqual([wrongJob, wrongEvidenceRole].map(({ result }) => result.structuredContent.error),
    ["job_evidence_unavailable", "job_evidence_unavailable"]);

  // A link from a prior status must never serve bytes that fail current validation.
  fs.writeFileSync(file("sample.png"), png.subarray(0, 24));
  fs.writeFileSync(file("report.json"), "not JSON");
  fs.writeFileSync(file("index.md"), "a".repeat(512 * 1024 + 1));
  fs.writeFileSync(file("findings.md"), Buffer.from([0xc3, 0x20]));
  const [badImage, badReport, largeIndex, badFindings, badDetail, badMock] = ask(
    get(shotUri), get(reportUri), get(indexUri), get(findingsUri), stats({ jobId: shot }), stats({ jobId: mock }));
  assert.deepEqual([badImage, badReport, largeIndex, badFindings].map((result) => result.error.code), [-32002, -32002, -32002, -32002]);
  assert.deepEqual([badDetail, badMock].map((r) => r.result.content.map(({ type }) => type)), [["text"], ["text"]]);

  const neighbor = path.join(root, "neighbor.json");
  fs.writeFileSync(neighbor, report);
  fs.rmSync(file("report.json"));
  fs.symlinkSync(neighbor, file("report.json"));
  const [escaped, withoutLink, escapedPage] = ask(get(reportUri), stats({ jobId: shot }), evidence(shot, "report"));
  assert.equal(escaped.error.code, -32002);
  assert.equal(escapedPage.result.structuredContent.error, "job_evidence_unavailable");
  assert.deepEqual(withoutLink.result.content.map(({ type }) => type), ["text"]);
});

test("verbose completed job logs preserve evidence when the final JSON fits a read window", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "verbose-job-evidence-"));
  t.after(() => fs.rmSync(fake, { recursive: true, force: true }));
  const out = "artifacts/fixtures/hud";
  const report = `${out}/report.json`;
  const data = JSON.stringify({ findings: [{ severity: "high", detail: "fixture evidence" }] });
  fs.mkdirSync(path.join(fake, out), { recursive: true });
  fs.writeFileSync(path.join(fake, report), data);
  const jobId = jid("hud_mock", 7401);
  const base = `artifacts/logs/apex-jobs/${jobId}`;
  const log = path.join(fake, `${base}.log`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const now = Date.now();
  fs.writeFileSync(path.join(fake, `${base}.json`), JSON.stringify({ id: jobId, kind: "hud_mock", state: "done", exit: 0,
    exitReceipt: true, started: now, ended: now, argv: [], log: `${base}.log` }));
  const { ctx } = extrasCtx({ ROOT: fake, splitOut });
  const { handlers, readJobEvidence } = createExtras(ctx);
  const uri = `apex://job-evidence/${jobId}/report`;
  const status = (args = {}) => handlers.apex_job_status({ jobId, ...args });
  const body = (result) => JSON.parse(result.content[0].text);
  const progress = Buffer.alloc(5 * 1024 * 1024 + 200, 0x78);
  const output = { ok: true, out, report };
  const writeSummary = (text) => {
    fs.writeFileSync(log, progress);
    fs.appendFileSync(log, `\n${text}\n`);
  };
  const checkEvidence = () => {
    const detail = status();
    assert.equal(body(detail).out.report, report);
    assert.equal(detail.content[1].uri, uri);
    assert.deepEqual(readJobEvidence(uri), { uri, mimeType: "application/json", text: data });
    const page = body(status({ evidence: { role: "report" } })).evidence;
    assert.equal(Buffer.from(page.data, "base64").toString("utf8"), data);
    return page.version;
  };

  writeSummary(JSON.stringify(output, null, 2));
  const version = checkEvidence();
  const boundaryOverhead = Buffer.byteLength(JSON.stringify({ ...output, padding: "" })) + 1;
  writeSummary(JSON.stringify({ ...output, padding: "x".repeat(64 * 1024 - boundaryOverhead) }));
  assert.equal(checkEvidence(), version);
  writeSummary(JSON.stringify({ ...output, padding: "x".repeat(100000) }, null, 2));
  assert.equal(checkEvidence(), version);

  writeSummary(JSON.stringify({ ...output, padding: "x".repeat(5 * 1024 * 1024) }, null, 2));
  const detail = status();
  assert.equal(body(detail).out.report, report);
  assert.deepEqual(detail.content.map(({ type }) => type), ["text"]);
  assert.equal(readJobEvidence(uri), null);
  assert.equal(body(status({ evidence: { role: "report" } })).error, "job_evidence_unavailable");
});

test("terminal stdout paging recovers all capped graph parity rows and rejects unrelated evidence", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const root = mkTmpDir("job-stdout-");
  const { ctx } = extrasCtx({ ROOT: root, splitOut });
  const { handlers, readJobEvidence } = createExtras(ctx);
  const jobId = jid("graph_parity_all", 7402);
  const base = `artifacts/logs/apex-jobs/${jobId}`;
  const stdout = path.join(root, `${base}.log`);
  const sibling = path.join(path.dirname(stdout), `${jid("graph_parity_all", 7403)}.log`);
  fs.mkdirSync(path.dirname(stdout), { recursive: true });
  const now = Date.now();
  const manifest = { id: jobId, kind: "graph_parity_all", state: "done", exit: 0, exitReceipt: true,
    pid: process.pid, started: now, ended: now, argv: ["--all", "--json"], log: `${base}.log`, stderr: `${base}.err` };
  const writeManifest = (patch = {}) => fs.writeFileSync(path.join(root, `${base}.json`), JSON.stringify({ ...manifest, ...patch }));
  writeManifest();
  fs.writeFileSync(path.join(root, manifest.stderr), "stderr must never be returned as stdout");
  const tracks = Array.from({ length: 52 }, (_, i) => ({ id: `track-${i}`, verdict: "equal", problems: [],
    buffers: ["propsGeo", "glassGeo", "waterGeo", "roadGeo", "terrainGeo"].map(name => ({
      name, baselineVertices: 1000, currentVertices: 1000, deltaVertices: 0, maxPositionDelta: 0, changes: [],
    })) }));
  const parity = { kind: "graph_parity", schemaVersion: 1, ok: true, verdict: "equal", tracks,
    summary: { total: tracks.length, equal: tracks.length, different: 0, failed: 0 } };
  const bytes = Buffer.from(`🏁 parity progress\r\n${JSON.stringify(parity)}\n`);
  fs.writeFileSync(stdout, bytes);
  const status = (args = { jobId }) => JSON.parse(handlers.apex_job_status(args).content[0].text);
  const read = (opts = {}) => status({ jobId, evidence: { role: "stdout", ...opts } });

  const detail = status();
  assert.equal(detail.out.truncated, true);
  assert.equal(detail.out.verdict, "equal");
  assert.equal(Object.hasOwn(detail.out, "tracks"), false);
  assert.deepEqual(detail.stdoutRead, { jobId, evidence: { role: "stdout" } });
  assert.equal(readJobEvidence(`apex://job-evidence/${jobId}/stdout`), null, "stdout is available only through bounded paging");
  let page = status(detail.stdoutRead).evidence;
  const { version } = page;
  const continuation = { version, offset: page.nextOffset };
  assert.equal(version, `sha256:${createHash("sha256").update(bytes).digest("hex")}`);
  const pages = [Buffer.from(page.data, "base64")];
  while (page.nextOffset !== null) {
    page = read({ version, offset: page.nextOffset }).evidence;
    pages.push(Buffer.from(page.data, "base64"));
  }
  assert.deepEqual(Buffer.concat(pages), bytes);
  assert.deepEqual(JSON.parse(Buffer.concat(pages).toString("utf8").split("\n")[1]).tracks, tracks);
  const eof = read({ version, offset: bytes.length }).evidence;
  assert.deepEqual([eof.bytes, eof.nextOffset, eof.data], [0, null, ""]);
  assert.equal(read({ offset: 1 }).error, "bad_args");
  assert.equal(read({ offset: bytes.length + 1, version }).error, "bad_args");
  assert.equal(read({ cellId: "bay" }).error, "bad_args");
  fs.writeFileSync(stdout, bytes.toString().replace("progress", "complete"));
  assert.equal(read(continuation).error, "job_evidence_changed");

  const small = JSON.stringify({ ...parity, tracks: tracks.slice(0, 1), summary: { ...parity.summary, total: 1, equal: 1 } });
  fs.writeFileSync(stdout, small);
  assert.equal(status().stdoutRead, undefined);
  assert.equal(Buffer.from(read().evidence.data, "base64").toString(), small);
  writeManifest({ state: "running", exit: null });
  assert.equal(read().error, "job_evidence_unavailable");
  writeManifest({ state: "failed", exit: 1 });
  assert.equal(Buffer.from(read().evidence.data, "base64").toString(), small);

  fs.truncateSync(stdout, 512 * 1024 + 1);
  assert.equal(read().error, "job_evidence_too_large");
  fs.rmSync(stdout);
  assert.equal(read().error, "job_evidence_unavailable");
  fs.writeFileSync(sibling, small);
  fs.symlinkSync(sibling, stdout);
  assert.equal(read().error, "job_evidence_unavailable");
  fs.unlinkSync(stdout);
  fs.writeFileSync(stdout, small);
  for (const log of [sibling, manifest.stderr]) {
    writeManifest({ log });
    assert.equal(read().error, "job_evidence_unavailable");
  }
  assert.equal(status({ jobId: jid("graph_parity_all", 7403), evidence: { role: "stdout" } }).error, "unknown_job");
});

test("server instructions name every tool they route to, and only real ones", () => {
  const out = rpc([{ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }]);
  const names = new Set(out.find((m) => m.id === 2).result.tools.map((t) => t.name));
  const routed = new Set(out.find((m) => m.id === 1).result.instructions.match(/apex_\w+/g));
  for (const n of routed) assert.ok(names.has(n), `instructions route to unknown tool ${n}`);
  for (const n of names) if (!["apex_job_cancel", "apex_debug_chrome", "apex_ui_diff", "apex_ui_mission_plan", "apex_garage_plan"].includes(n)) assert.ok(routed.has(n), `instructions omit ${n}`);
});

test("thumbBlock returns an MCP image block a client can render", async () => {
  const { thumbBlock } = await import("../../tools/mcp/apex-extras.mjs");
  const sharp = (await import("sharp")).default;
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "thumb-test-"));
  try {
    const png = path.join(dir, "x.png");
    await sharp({ create: { width: 1280, height: 720, channels: 3, background: "#336699" } }).png().toFile(png);
    const b = await thumbBlock(png);
    assert.equal(b.type, "image");
    assert.equal(b.mimeType, "image/jpeg");
    const meta = await sharp(Buffer.from(b.data, "base64")).metadata();
    assert.equal(meta.width, 640);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 2026-10-05: three apex-tools defects (job log empty, graph_parity --all past
// the 180 s cap, apex_track unable to frame anything high in the air).
test("a job's reported log is the file holding its output, and status tails it", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  // A fake ROOT whose job CLIs report the way the real ones do: text, then JSON on stdout.
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-test-"));
  try {
    fs.mkdirSync(path.join(fake, "tools", "track"), { recursive: true });
    fs.writeFileSync(path.join(fake, "tools/track/verify-track.cjs"),
      'console.log("52/52 circuits ok"); console.error("a warning"); console.log(JSON.stringify({ ok: true, n: 52 }));\n');
    fs.writeFileSync(path.join(fake, "tools/track/graph-parity.cjs"),
      'console.log(`BASE=${process.env.BASE} args=${process.argv.slice(2).join(" ")}`);\n' +
      'console.log(JSON.stringify({kind:"graph_parity",schemaVersion:1,ok:true,verdict:"equal",' +
      'tracks:[{id:"monza",verdict:"equal"}],summary:{total:1,equal:1,different:0,failed:0}}));\n');
    const toolResult = (body, { isError = false } = {}) => ({ content: [{ type: "text", text: JSON.stringify(body) }], ...(isError || body.ok === false ? { isError: true } : {}) });
    const refuse = (error, message, fix) => toolResult({ ok: false, error, message, fix });
    const x = createExtras({ ROOT: fake, toolResult, refuse, acquireLock: () => null, releaseLock() {}, occupancyRefuse: () => null,
      assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, splitOut, log() {}, mockMode: () => false });
    const body = (r) => JSON.parse(r.content[0].text);
    const settle = async (jobId) => {
      for (let i = 0; i < 200; i++) {
        const b = body(x.handlers.apex_job_status({ jobId }));
        if (b.state !== "running") return b;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`job ${jobId} never finished`);
    };
    const started = body(x.handlers.apex_job_start({ kind: "verify_all" }));
    assert.match(started.log, /^artifacts\/logs\/apex-jobs\/verify_all-.*\.log$/);
    const done = await settle(started.jobId);
    assert.equal(done.state, "done", JSON.stringify(done));
    const logText = fs.readFileSync(path.join(fake, done.log), "utf8");
    assert.match(logText, /52\/52 circuits ok/, "the reported log holds the CLI's output, not 0 bytes");
    assert.match(fs.readFileSync(path.join(fake, done.stderr), "utf8"), /a warning/);
    assert.equal(done.tail, undefined, "a finished job whose log parsed carries out, not the same text again (#2672)");
    assert.deepEqual(done.out, { ok: true, n: 52 });
    assert.ok(!fs.readdirSync(path.join(fake, "artifacts/logs/apex-jobs")).some((f) => f.endsWith(".out")), "no unreported side file");

    // graph_parity_all: BASE travels by env, --all is pinned.
    const gp = body(x.handlers.apex_job_start({ kind: "graph_parity_all", base: "HEAD~1" }));
    const compared = await settle(gp.jobId);
    assert.equal(compared.state, "done");
    assert.equal(compared.out.verdict, "equal");
    assert.equal(fs.readFileSync(path.join(fake, compared.log), "utf8").split("\n")[0], "BASE=HEAD~1 args=--json --all");

    // Cached connector schemas can retrieve a preview without an image argument.
    fs.mkdirSync(path.join(fake, "tools/shot"));
    const { default: sharp } = await import("sharp");
    const fixture = sharp({ create: { width: 640, height: 320, channels: 3, background: "#263610" } });
    const full = await fixture.clone().png({ compressionLevel: 0 }).toBuffer();
    const preview = await fixture.clone().resize(16).jpeg().toBuffer();
    const evidence = { ...captureFingerprint(full), preview: captureFingerprint(preview) };
    fs.writeFileSync(path.join(fake, "full.png"), full);
    fs.writeFileSync(path.join(fake, "preview.jpg"), preview);
    fs.writeFileSync(path.join(fake, "tools/shot/capture-job.mjs"), `
      import fs from "node:fs";
      import path from "node:path";
      const artifact = process.argv[6];
      fs.mkdirSync(path.dirname(artifact), { recursive: true });
      fs.copyFileSync(${JSON.stringify(path.join(fake, "full.png"))}, artifact);
      fs.copyFileSync(${JSON.stringify(path.join(fake, "preview.jpg"))}, artifact + ".preview.jpg");
      console.log(JSON.stringify({ ok: true, artifact, camera: "helmet", backend: "webgl2", gpu: "SwiftShader", width: 640, height: 320,
        evidence: ${JSON.stringify(evidence)} }));
    `);
    const capture = body(x.handlers.apex_job_start({ kind: "capture_shot", track: "monza" }));
    const finished = await settle(capture.jobId);
    assert.equal(finished.state, "done");
    assert.equal(finished.captureEvidence, "producer-verified");
    const status = (args) => x.handlers.apex_job_status({ jobId: capture.jobId, ...args });
    const attachments = (image) => status({ image }).content.slice(1);
    const readPage = (args) => body(status({ evidence: { role: "capture", ...args } }));
    assert.deepEqual(attachments().map(c => c.mimeType), ["image/png", "image/jpeg"]);
    assert.equal(attachments()[1].data, preview.toString("base64"));
    assert.deepEqual(attachments(false).map(c => c.type), ["resource_link"]);
    assert.deepEqual(attachments(true).map(c => c.mimeType), ["image/png", "image/png"]);
    assert.equal(attachments(true)[1].data, full.toString("base64"));
    const { evidence: page } = readPage({ limit: 12 });
    const { uri, version } = page;
    assert.equal(uri, attachments(false)[0].uri);
    assert.equal(page.provenance, "producer-verified");
    assert.equal(version, `sha256:${evidence.sha256}`);
    assert.deepEqual(x.readJobEvidence(uri), { uri, mimeType: "image/png", blob: full.toString("base64") });
    const pages = [Buffer.from(page.data, "base64")];
    for (let offset = page.nextOffset; offset !== null;) {
      const { evidence: next } = readPage({ offset, limit: 16384, version });
      pages.push(Buffer.from(next.data, "base64"));
      offset = next.nextOffset;
    }
    assert.deepEqual(Buffer.concat(pages), full);
    const diagnosis = x.handlers.apex_job_status({ jobId: capture.jobId, detail: "diagnosis" });
    assert.deepEqual(diagnosis.content.slice(1).map(c => c.type), ["resource_link"]);
    assert.equal(body(diagnosis).diagnosis.requested.placement, "park");
    assert.equal(body(diagnosis).diagnosis.observed.camera, "helmet");
    const packEvidence = () => x.handlers.apex_evidence_pack({ sources: [{ jobId: capture.jobId, role: "capture", version }], contactSheet: false });
    const pack = await packEvidence();
    assert.equal(body(pack).entries[0].version, version);
    assert.deepEqual([body(pack).entries[0].width, body(pack).entries[0].height], [640, 320]);
    assert.equal(pack.content[1].uri, uri);

    const artifact = path.join(fake, finished.out.artifact);
    const replacement = (width) => sharp({ create: { width, height: 320, channels: 3, background: "#aaeedd" } });
    fs.writeFileSync(`${artifact}.preview.jpg`, await replacement(640).resize(16).jpeg().toBuffer());
    assert.deepEqual(attachments().map(c => c.type), ["resource_link"]);
    assert.equal(attachments(true)[1].data, full.toString("base64"));

    for (const width of [640, 320]) {
      const png = await replacement(width).png({ compressionLevel: 0 }).toBuffer();
      if (width === 640) assert.equal(png.length, full.length, "same geometry and byte count still require the producer digest");
      fs.writeFileSync(artifact, png);
      const changed = status({ image: true });
      assert.deepEqual([body(changed).state, body(changed).captureEvidence, changed.content.length], ["done", "changed", 1]);
      assert.equal(readPage().error, "job_evidence_changed");
      assert.equal(readPage({ offset: 12, version }).error, "job_evidence_changed");
      assert.equal(x.readJobEvidence(uri), null);
      assert.equal(x.readJobEvidence(`${uri}?version=${version}`), null);
      assert.equal(body(await packEvidence()).entries[0].status, "missing");
    }

    const log = path.join(fake, finished.log);
    const { evidence: _fingerprint, ...legacy } = finished.out;
    fs.writeFileSync(log, JSON.stringify(legacy));
    const legacyPage = readPage();
    assert.equal(legacyPage.evidence.provenance, "legacy-unpinned");
    assert.equal(body(status()).captureEvidence, "legacy-unpinned");
    fs.writeFileSync(artifact, full);
    assert.equal(readPage({ version: legacyPage.evidence.version }).error, "job_evidence_changed");
    const foreignArtifact = "artifacts/shot-jobs/other.png";
    fs.copyFileSync(artifact, path.join(fake, foreignArtifact));
    fs.writeFileSync(log, JSON.stringify({ ...finished.out, artifact: foreignArtifact }));
    assert.equal(readPage().error, "job_evidence_unavailable");

    fs.writeFileSync(log, JSON.stringify({ ...finished.out, width: 639 }));
    assert.equal(readPage().error, "job_evidence_changed", "the verifier tests the producer geometry even after a digest match");
  } finally { fs.rmSync(fake, { recursive: true, force: true }); }
});

test("job history merges memory and disk, filters before paging, and resumes past new arrivals", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { processBirth } = await import("../../tools/mcp/job-admission.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-history-test-"));
  t.after(() => fs.rmSync(fake, { recursive: true, force: true }));
  const child = Object.assign(new EventEmitter(), { pid: 2147483647, unref() {} });
  const { ctx } = extrasCtx({ ROOT: fake, spawnJob: () => child });
  const { handlers } = createExtras(ctx);
  const body = (r) => JSON.parse(r.content[0].text);
  const status = (args = {}) => body(handlers.apex_job_status(args));
  const ids = (p) => p.jobs.map((j) => j.jobId);
  const { jobId: memory } = body(handlers.apex_job_start({ kind: "float_all" }));
  assert.equal(typeof memory, "string");
  child.emit("exit", 0, null);
  const dir = "artifacts/logs/apex-jobs";
  const memoryManifest = path.join(fake, dir, `${memory}.json`);
  const record = JSON.parse(fs.readFileSync(memoryManifest, "utf8"));
  fs.writeFileSync(memoryManifest, JSON.stringify({ ...record, state: "failed", exit: 7 }));
  const write = (kind, n, state, started, extra = {}) => {
    const id = jid(kind, n);
    const base = `${dir}/${id}`;
    fs.writeFileSync(path.join(fake, `${base}.json`), JSON.stringify({ id, kind, state, started, ended: started + 1,
      exit: state === "done" ? 0 : 7, log: `${base}.log`, stderr: `${base}.err`, exitReceipt: true, argv: [], ...extra }));
    return id;
  };
  const tied = record.started - 2000;
  const last = write("float_all", 602, "done", tied);
  const middle = write("float_all", 601, "done", tied);
  const other = write("verify_all", 600, "done", tied);
  const failed = write("float_all", 603, "failed", tied - 1);
  for (let n = 610; n < 630; n++) write("verify_all", n, "done", tied - n);

  const first = status();
  assert.deepEqual(ids(first).slice(0, 5), [memory, middle, last, other, failed]);
  assert.deepEqual([first.total, first.offset, first.limit, first.count, first.nextOffset], [25, 0, 20, 20, 20]);
  assert.equal(typeof first.nextCursor, "string");
  assert.equal(first.jobs[0].state, "done");
  assert.equal(Object.hasOwn(first.jobs[0], "out"), false);
  assert.deepEqual(ids(status({ state: "failed", kind: "float_all" })), [failed]);
  assert.deepEqual(ids(status({ state: "running", kind: "float_all" })), []);

  const filters = { state: "done", kind: "float_all", limit: 2 };
  const filtered = status(filters);
  assert.deepEqual(ids(filtered), [memory, middle]);
  assert.deepEqual([filtered.total, filtered.count, filtered.nextOffset], [3, 2, 2]);
  const end = status({ ...filters, offset: filtered.nextOffset });
  assert.deepEqual(ids(end), [last]);
  assert.deepEqual([end.total, end.count, end.nextOffset, end.nextCursor], [3, 1, null, null]);
  const past = status({ ...filters, offset: 99 });
  assert.deepEqual([past.jobs, past.total, past.count, past.nextOffset, past.nextCursor], [[], 3, 0, null, null]);

  const newer = write("float_all", 604, "done", record.started + 1);
  assert.deepEqual(ids(status(filters)), [newer, memory]);
  const continued = status({ ...filters, cursor: filtered.nextCursor });
  assert.deepEqual(ids(continued), [last]);
  assert.deepEqual([continued.total, continued.offset, continued.count, continued.nextCursor], [4, 3, 1, null]);
  fs.rmSync(path.join(fake, dir, `${middle}.json`));
  assert.deepEqual(ids(status({ ...filters, cursor: filtered.nextCursor })), [last]);
  assert.equal(status({ ...filters, state: "failed", cursor: filtered.nextCursor }).error, "bad_args");
  assert.equal(status({ ...filters, cursor: filtered.nextCursor, offset: 0 }).error, "bad_args");

  const detail = status({ jobId: memory, state: "failed", limit: 1 });
  assert.equal(detail.state, "done");
  assert.equal(detail.exit, 0);
  assert.equal(Object.hasOwn(detail, "count"), false);
  assert.equal(Object.hasOwn(detail, "nextCursor"), false);

  const owner = { pid: process.pid, birth: processBirth(process.pid) };
  const olderStart = write("float_all", 605, "starting", tied, { owner, ended: null, exit: null });
  const newerStart = write("float_all", 606, "starting", tied + 1, { owner, ended: null, exit: null });
  const running = write("float_all", 607, "running", tied + 2, { ...owner, ended: null, exit: null });
  const starts = status({ state: "starting", limit: 1 });
  assert.deepEqual(ids(starts), [newerStart]);
  assert.equal(starts.total, 2);
  assert.deepEqual(ids(status({ state: "starting", cursor: starts.nextCursor })), [olderStart]);
  assert.equal(status({ state: "running", cursor: starts.nextCursor }).error, "bad_args");
  assert.deepEqual(ids(status({ state: "running" })), [running]);
});

test("job history validates bounded list options through the MCP tool", () => {
  const jobId = jid("float_all", 608);
  const bad = [{ kind: "unlisted" }, { offset: -1 }, { offset: 0.5 }, { offset: 100001 }, { limit: 0 }, { limit: 201 },
    { cursor: "invalid" }, { cursor: "a".repeat(257) }, { jobId, kind: "float_all", wait: 1 }, { jobId, offset: 0 }, { jobId, cursor: "invalid" },
    { detail: "evidence_index" }, { jobIds: [jobId], detail: "evidence_index" },
    { jobId, detail: "evidence_index", image: false }, { jobId, detail: "evidence_index", evidence: { role: "report" } }];
  const results = callTools(bad.map((args) => ["apex_job_status", args]));
  assert.deepEqual(results.map(({ body, isError }) => [body.error, isError]), bad.map(() => ["bad_args", true]));
  const [list] = callTools([["apex_job_status", { offset: 100000, limit: 200, kind: "float_all", state: "starting" }]]);
  assert.deepEqual([list.body.ok, list.body.count, list.body.nextOffset, list.body.nextCursor], [true, 0, null, null]);
});

test("batch and single job summaries read durable metadata without parsing job logs or evidence", async (t) => {
  const { createExtras, JOB_STATUS_BATCH_MAX } = await import("../../tools/mcp/apex-extras.mjs");
  const fake = mkTmpDir("apex-jobs-summary-");
  const dir = "artifacts/logs/apex-jobs";
  fs.mkdirSync(path.join(fake, dir), { recursive: true });
  let parsed = 0;
  const { ctx } = extrasCtx({ ROOT: fake, splitOut: (text) => {
    parsed++;
    return { out: JSON.parse(text) };
  } });
  const { handlers } = createExtras(ctx);
  const body = (r) => JSON.parse(r.content[0].text);
  const status = (args) => handlers.apex_job_status({ detail: "summary", ...args });
  const started = Date.now() - 1000;
  const write = (kind, n, state, exit, out) => {
    const jobId = jid(kind, n);
    const base = `${dir}/${jobId}`;
    fs.writeFileSync(path.join(fake, `${base}.json`), JSON.stringify({ id: jobId, kind, state, exit, started,
      ended: state === "running" ? null : started + 100, exitReceipt: true, pid: null,
      argv: ["test-argv-does-not-leak"], log: `${base}.log`, stderr: `${base}.err` }));
    fs.writeFileSync(path.join(fake, `${base}.log`), JSON.stringify(out));
    return jobId;
  };
  const done = write("capture_shot", 701, "done", 0, { ok: true, artifact: "artifacts/shot-jobs/ready.png" });
  const timeout = write("capture_shot", 702, "failed", 124, { ok: false, cleanupComplete: false });
  const partial = write("capture_set", 703, "failed", 1, { ok: false, cleanupComplete: false });
  const pending = write("float_all", 704, "running", null, {});
  const completed = write("float_all", 705, "running", null, {});
  const unknown = jid("float_all", 706);
  const refreshed = write("verify_all", 707, "running", null, {});
  const oversized = write("verify_all", 708, "done", 0, {});
  const legacy = write("float_all", 709, "running", null, { ok: true, detail: "x".repeat(96 * 1024) });
  const graph = write("graph_parity_all", 710, "running", null, {
    kind: "graph_parity", schemaVersion: 1, ok: true, verdict: "different",
    summary: { failed: 0, total: 1, equal: 0, different: 1 }, tracks: [{ verdict: "different" }],
  });
  const graphPath = path.join(fake, dir, `${graph}.json`);
  const originalGraph = JSON.stringify({ ...JSON.parse(fs.readFileSync(graphPath, "utf8")), argv: ["--json"] });
  fs.writeFileSync(graphPath, originalGraph);
  fs.writeFileSync(path.join(fake, dir, `${graph}.exit`), "1");
  const legacyPath = path.join(fake, dir, `${legacy}.json`);
  const legacyLog = path.join(fake, dir, `${legacy}.log`);
  const original = JSON.stringify({ ...JSON.parse(fs.readFileSync(legacyPath, "utf8")), exitReceipt: false });
  fs.writeFileSync(legacyPath, original);
  let legacyReads = 0;
  const readFile = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (file, ...args) => {
    if (file === legacyLog) legacyReads++;
    return readFile(file, ...args);
  });
  fs.appendFileSync(path.join(fake, dir, `${oversized}.json`), " ".repeat(64 * 1024));
  fs.writeFileSync(path.join(fake, dir, `${refreshed}.exit`), "0");
  fs.writeFileSync(path.join(fake, dir, `${pending}.cancelled`), JSON.stringify({ state: "cancelled", ended: started + 50 }));
  const marker = path.join(fake, dir, `${completed}.cancelled`);
  fs.writeFileSync(marker, JSON.stringify({ state: "cancelled", ended: started + 60, cleanup: { complete: false, pids: [] } }));

  const jobIds = [unknown, done, partial, pending, "invalid", completed, timeout, refreshed, oversized, legacy, graph];
  const batch = status({ jobIds });
  const { ok, jobs } = body(batch);
  assert.equal(ok, true);
  assert.deepEqual(jobs.map((job) => job.jobId), jobIds);
  assert.deepEqual(jobs.map((job) => [job.ok, job.state ?? job.error, job.cleanupPending ?? null, job.cleanupNeedsDetail ?? null]), [
    [false, "unknown_job", null, null], [true, "done", false, null], [false, "failed", false, true],
    [true, "cancelled", true, null], [false, "bad_args", null, null], [true, "cancelled", false, null],
    [false, "failed", false, true], [true, "done", false, null], [false, "unknown_job", null, null],
    [true, "unknown", false, null], [true, "unknown", false, null],
  ]);
  assert.deepEqual(jobs.slice(-2).map(job => [job.statusNeedsDetail, job.recordedState]),
    [[true, "running"], [true, "running"]]);
  assert.deepEqual(body(status({ jobId: done })), { ok: true, jobId: done, kind: "capture_shot", state: "done",
    exit: 0, elapsedMs: 100, durable: true, cleanupPending: false });
  assert.equal(body(await status({ jobId: done, wait: 1 })).waitedS, 0);
  const legacyWait = body(await status({ jobId: legacy, wait: 1 }));
  assert.deepEqual([legacyWait.state, legacyWait.waitedS, legacyWait.stillRunning], ["unknown", 0, undefined]);
  assert.equal(batch.content.length, 1);
  assert.equal(parsed, 0);
  assert.equal(legacyReads, 0);
  assert.equal(fs.readFileSync(legacyPath, "utf8"), original);
  assert.equal(fs.readFileSync(graphPath, "utf8"), originalGraph);
  assert.equal(fs.existsSync(path.join(fake, dir, ".admission")), false);
  assert.equal(JSON.parse(fs.readFileSync(marker, "utf8")).cleanup.complete, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(fake, dir, `${refreshed}.json`), "utf8")).state, "done");

  assert.equal(body(handlers.apex_job_status({ jobId: timeout, image: false })).out.cleanupComplete, false);
  assert.equal(parsed, 1);
  assert.equal(body(handlers.apex_job_status({ jobId: legacy })).state, "done");
  assert.ok(legacyReads > 0);
  assert.equal(JSON.parse(fs.readFileSync(legacyPath, "utf8")).state, "done");
  assert.equal(body(status({ jobId: legacy })).statusNeedsDetail, undefined);
  assert.equal(body(handlers.apex_job_status({ jobId: graph })).state, "done");
  assert.equal(body(status({ jobId: graph })).statusNeedsDetail, undefined);

  await t.test("rejects ambiguous or unbounded requests before job lookup", async () => {
    const jobId = jid("float_all", 710);
    const batch = { jobIds: [jobId], detail: "summary" };
    const invalid = [
      { jobIds: [jobId] }, { ...batch, jobIds: [] }, { ...batch, jobIds: "wrong type" },
      { ...batch, jobIds: [jobId, jobId] },
      { ...batch, jobIds: Array.from({ length: JOB_STATUS_BATCH_MAX + 1 }, (_, index) => jid("float_all", 716 + index)) },
      { ...batch, jobId }, { ...batch, image: false }, { ...batch, wait: 1 }, { ...batch, detail: "diagnosis" },
      { ...batch, state: "done" }, { ...batch, kind: "float_all" }, { ...batch, limit: 2 }, { ...batch, offset: 0 },
      { ...batch, cursor: "next" }, { ...batch, evidence: { role: "capture" } },
      { detail: "summary" }, { jobId, detail: "summary", image: false }, { jobId, detail: "summary", state: "done" },
      { jobId, detail: "summary", evidence: { role: "capture" } },
    ];
    for (const args of invalid) assert.equal(body(await handlers.apex_job_status(args)).error, "bad_args", JSON.stringify(args));
  });
});

test("a starting job stays active after a wait expires or the client aborts", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const { processBirth } = await import("../../tools/mcp/job-admission.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-wait-test-"));
  t.after(() => fs.rmSync(fake, { recursive: true, force: true }));
  const jobId = jid("float_all", 483);
  const base = `artifacts/logs/apex-jobs/${jobId}`;
  fs.mkdirSync(path.join(fake, path.dirname(base)), { recursive: true });
  const owner = { pid: process.pid, birth: processBirth(process.pid) };
  const manifest = JSON.stringify({
    id: jobId, kind: "float_all", state: "starting", pid: null, owner, exit: null, argv: [],
    started: Date.now(), log: `${base}.log`, stderr: `${base}.err`,
  });
  const manifestPath = path.join(fake, `${base}.json`);
  fs.writeFileSync(manifestPath, manifest);
  const toolResult = body => ({ content: [{ type: "text", text: JSON.stringify(body) }], structuredContent: body });
  const { handlers } = createExtras({ ROOT: fake, toolResult, splitOut, refuse: (error, message, fix) => toolResult({ ok: false, error, message, fix }) });
  assert.equal(handlers.apex_job_status({ jobId }).structuredContent.state, "starting");
  const controller = new AbortController();
  const wait = handlers.apex_job_status({ jobId, wait: 1 }, { signal: controller.signal });
  controller.abort();
  assert.equal((await wait).structuredContent.error, "cancelled");
  const expired = await handlers.apex_job_status({ jobId, wait: 1 });
  assert.deepEqual(JSON.parse(expired.content[0].text), expired.structuredContent);
  assert.deepEqual([expired.structuredContent.state, expired.structuredContent.stillRunning], ["starting", true]);
  assert.ok(expired.structuredContent.waitedS >= 1);
  assert.equal(fs.readFileSync(manifestPath, "utf8"), manifest);
  assert.equal(fs.existsSync(path.join(fake, `${base}.cancelled`)), false);
});

test("job status waiters share disk polling with independent deadlines and cancellation", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const fake = mkTmpDir("apex-job-waiters-");
  const jobId = jid("float_all", 484);
  const prefix = `artifacts/logs/apex-jobs/${jobId}`;
  const manifestPath = path.join(fake, `${prefix}.json`);
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify({
    id: jobId, kind: "float_all", state: "running", pid: process.pid, exitReceipt: true, exit: null,
    started: Date.now(), log: `${prefix}.log`, stderr: `${prefix}.err`,
  }));
  const { ctx } = extrasCtx({ ROOT: fake });
  const { handlers } = createExtras(ctx);
  const status = (wait, signal) => handlers.apex_job_status({ jobId, wait, detail: "summary" }, { signal });
  const body = (result) => JSON.parse(result.content[0].text);
  const open = fs.openSync;
  let polls = 0;
  t.mock.method(fs, "openSync", (file, ...options) => {
    if (file === manifestPath) polls++;
    return open(file, ...options);
  });
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });

  const first = status(1), long = status(3);
  const controller = new AbortController();
  const interrupted = status(3, controller.signal);
  assert.equal(polls, 1);
  controller.abort();
  assert.equal(body(await interrupted).error, "cancelled");
  assert.equal(polls, 1);

  t.mock.timers.tick(1000);
  assert.equal(polls, 2, "shared watcher polls the job once");
  const short = body(await first);
  assert.deepEqual([short.state, short.stillRunning], ["running", true]);
  assert.equal(polls, 3, "deadline formats only the expired subscriber's reply");

  fs.writeFileSync(path.join(fake, `${prefix}.exit`), "0");
  t.mock.timers.tick(1000);
  const done = body(await long);
  assert.deepEqual([done.state, done.exit, done.stillRunning], ["done", 0, undefined]);
  const settled = polls;
  t.mock.timers.tick(3000);
  assert.equal(polls, settled, "the last completion removes its polling timer");
});

test("job status wait limits reserve slots for other jobs and local exit wakes waiters", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const child = Object.assign(new EventEmitter(), { pid: 2147483647, unref() {} });
  const fake = mkTmpDir("apex-job-waiter-limits-");
  const { ctx } = extrasCtx({ ROOT: fake, spawnJob: () => child });
  const { handlers } = createExtras(ctx);
  const body = (result) => JSON.parse(result.content[0].text);
  const localId = body(handlers.apex_job_start({ kind: "float_all" })).jobId;
  const status = (jobId, signal) => handlers.apex_job_status({ jobId, wait: 45, detail: "summary" }, { signal });
  const controllers = [];
  const waiters = [];
  const subscribe = (jobId) => {
    const controller = new AbortController();
    controllers.push(controller);
    const waiter = status(jobId, controller.signal);
    waiters.push(waiter);
    return waiter;
  };
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let exited = false;
  t.after(async () => {
    if (!exited) child.emit("exit", 0);
    controllers.forEach((controller) => controller.abort());
    await Promise.allSettled(waiters);
  });

  for (let n = 0; n < 16; n++) subscribe(localId);
  assert.equal(body(await status(localId)).error, "job_status_wait_busy");
  const diskJobs = Array.from({ length: 4 }, (_, n) => jid("float_all", 500 + n));
  for (const jobId of diskJobs) {
    const prefix = `artifacts/logs/apex-jobs/${jobId}`;
    fs.writeFileSync(path.join(fake, `${prefix}.json`), JSON.stringify({
      id: jobId, kind: "float_all", state: "running", pid: process.pid, exitReceipt: true, exit: null,
      started: Date.now(), log: `${prefix}.log`, stderr: `${prefix}.err`,
    }));
  }
  for (const jobId of diskJobs.slice(0, 3)) for (let n = 0; n < 16; n++) subscribe(jobId);
  assert.equal(body(await status(diskJobs[3])).error, "job_status_wait_busy");
  controllers[0].abort();
  assert.equal(body(await waiters[0]).error, "cancelled");
  const spare = subscribe(diskJobs[3]);
  controllers.at(-1).abort();
  assert.equal(body(await spare).error, "cancelled");

  let ended;
  const observed = Promise.all(waiters.slice(1, 16)).then((replies) => { ended = replies.map((r) => body(r).state); });
  child.emit("exit", 0);
  exited = true;
  await new Promise(setImmediate);
  assert.deepEqual(ended, Array(15).fill("done"), "local exit completes active waits without a timer tick");
  await observed;
});

test("expired cancellations retire across owners without reoccupying job slots", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const root = mkTmpDir("apex-job-retirement-");
  const dir = path.join(root, "artifacts/logs/apex-jobs");
  const exitListeners = new Set(process.listeners("exit"));
  t.after(() => {
    for (const listener of process.listeners("exit")) if (!exitListeners.has(listener)) process.off("exit", listener);
    fs.rmSync(root, { recursive: true, force: true });
  });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const children = [];
  const { ctx, released } = extrasCtx({ ROOT: root, spawnJob: () => {
    const child = Object.assign(new EventEmitter(), { pid: process.pid, unref() {}, stdin: { on() {}, end() {} } });
    children.push(child);
    return child;
  }, killJobTree: () => assert.fail("retirement never signals a process") });
  const local = createExtras(ctx).handlers, peer = createExtras(ctx).handlers;
  const body = (result) => JSON.parse(result.content[0].text);
  const start = () => body(local.apex_job_start({ kind: "float_all" }));
  const ids = [start().jobId, start().jobId];
  const json = (id) => path.join(dir, `${id}.json`);
  const marker = (id) => path.join(dir, `${id}.cancelled`);
  const recordCancellation = (id, ended, cleanup) => {
    const manifest = JSON.parse(fs.readFileSync(json(id), "utf8"));
    fs.writeFileSync(json(id), JSON.stringify({ ...manifest, state: "cancelled", ended }));
    fs.writeFileSync(marker(id), JSON.stringify({ state: "cancelled", ended, cleanup }));
  };
  const complete = { complete: true, pids: [], identities: [], survivors: [] };
  for (const id of ids) recordCancellation(id, now, complete);
  const summary = (owner, jobId) => body(owner.apex_job_status({ jobId, detail: "summary" }));
  const history = (owner) => body(owner.apex_job_status({})).jobs.map((job) => job.jobId).sort();
  assert.deepEqual(history(peer), [...ids].sort());
  assert.equal(summary(peer, ids[0]).cleanupPending, false);
  // This owner has never observed the completed cancellation marker for either job.
  now += 8 * 86400000;
  const [blocked] = ids;
  const receipt = path.join(dir, `${blocked}.retired`);
  const rm = fs.rmSync;
  const deny = t.mock.method(fs, "rmSync", (file, options) => {
    if (file === path.join(dir, `${blocked}.log`)) throw Object.assign(new Error("blocked removal"), { code: "EACCES" });
    return rm(file, options);
  });
  assert.deepEqual(history(peer), [blocked]);
  assert.equal(summary(local, blocked).state, "cancelled");
  assert.equal(fs.existsSync(marker(blocked)), true);
  assert.equal(fs.existsSync(receipt), false);
  deny.mock.restore();
  for (const [fileToDeny, markerRemains] of [[marker(blocked), true], [json(blocked), false]]) {
    const denyUnlink = t.mock.method(fs, "rmSync", (file, options) => {
      if (file === fileToDeny) throw Object.assign(new Error("blocked retirement unlink"), { code: "EACCES" });
      return rm(file, options);
    });
    assert.deepEqual([peer, local].map((owner) => summary(owner, blocked).state), ["cancelled", "cancelled"]);
    assert.deepEqual([history(peer), history(local)], [[blocked], [blocked]]);
    assert.deepEqual([fs.existsSync(receipt), fs.existsSync(json(blocked)), fs.existsSync(marker(blocked))],
      [true, true, markerRemains], "the manifest remains public until the final unlink succeeds");
    denyUnlink.mock.restore();
  }
  assert.equal(summary(peer, blocked).error, "unknown_job", "direct lookup retires a clean expired cancellation too");
  assert.equal(summary(local, blocked).error, "unknown_job", "the persistent owner reconciles the completed retry");
  assert.deepEqual(history(local), []);
  assert.deepEqual(body(local.apex_job_status({ jobIds: ids, detail: "summary" })).jobs.map((job) => job.error),
    ["unknown_job", "unknown_job"]);
  assert.deepEqual(body(await local.apex_job_cancel({ jobId: ids[0] })).error, "unknown_job");
  for (const child of children) child.emit("exit", 0);
  assert.deepEqual(ids.map((id) => [fs.existsSync(json(id)), fs.existsSync(marker(id))]), [[false, false], [false, false]]);

  const pending = jid("float_all", 812), recent = jid("float_all", 813);
  for (const id of [pending, recent]) {
    fs.writeFileSync(json(id), JSON.stringify({ id, kind: "float_all", started: now - 8 * 86400000,
      log: `artifacts/logs/apex-jobs/${id}.log` }));
  }
  recordCancellation(pending, now - 8 * 86400000, undefined);
  recordCancellation(recent, now, complete);
  assert.deepEqual(history(peer), [pending, recent].sort());
  assert.equal(summary(local, pending).cleanupPending, true);
  assert.equal(summary(local, recent).cleanupPending, false);
  assert.equal(start().ok, true, "verified retired jobs no longer occupy slots");
  assert.equal(start().error, "jobs_busy", "expired unresolved cleanup still occupies a slot");
  children.at(-1).emit("exit", 0);
  assert.equal(released.n, 0);
});

test("expired browser job reconciliation leaves lock reaping to history", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { readLock } = await import("../../tools/mcp/job-admission.mjs");
  const root = mkTmpDir("apex-job-retirement-lock-");
  const dir = path.join(root, "artifacts/logs/apex-jobs");
  const lock = path.join(root, "browser.lock");
  const exitListeners = new Set(process.listeners("exit"));
  t.after(() => {
    for (const listener of process.listeners("exit")) if (!exitListeners.has(listener)) process.off("exit", listener);
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(dir, { recursive: true });
  const kind = "shot_survey", id = jid(kind, 814);
  const ended = Date.now() - 8 * 86400000;
  const exitFile = path.join(dir, `${id}.exit`), cancelFile = path.join(dir, `${id}.cancelled`);
  const log = `artifacts/logs/apex-jobs/${id}.log`;
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
    id, kind, state: "done", started: ended - 1, ended, log, exit: 0, browser: true, durableBrowserLock: true,
  }));
  fs.writeFileSync(exitFile, "0");
  const lockRecord = JSON.stringify({
    pid: 2147480000, birth: "proc:00000000-0000-0000-0000-000000000000:1", tool: `apex_job:${kind}`,
    token: randomUUID(), durableJob: { id, kind, exitFile, cancelFile },
  });
  fs.writeFileSync(lock, lockRecord);
  assert.deepEqual([readLock(lock).jobId, readLock(lock).stale], [id, true]);
  const child = Object.assign(new EventEmitter(), { pid: process.pid, unref() {}, stdin: { on() {}, end() {} } });
  const { ctx, released } = extrasCtx({ ROOT: root, captureLockPath: () => lock,
    spawnJob: () => child, killJobTree: () => assert.fail("retirement never signals a process") });
  const extras = createExtras(ctx);
  const { handlers } = extras;
  const body = (result) => JSON.parse(result.content[0].text);
  const status = () => body(handlers.apex_job_status({ jobId: id, detail: "summary" }));
  assert.equal(status().state, "done");
  assert.equal(extras.runningBrowserJob(), null);
  assert.equal(body(handlers.apex_job_start({ kind: "float_all" })).ok, true);
  child.emit("exit", 0);
  assert.equal(fs.readFileSync(lock, "utf8"), lockRecord);
  assert.equal(fs.existsSync(exitFile), true);
  assert.equal(released.n, 0);
  assert.deepEqual(body(handlers.apex_job_status({})).jobs.map((job) => job.kind), ["float_all"]);
  assert.equal(fs.existsSync(lock), false, "history retains its existing stale lock cleanup");
  assert.equal(status().error, "unknown_job");
  assert.equal(released.n, 0);
});

// 2026-10-09: a one-shot `call` parent dies before a job's exit handler runs, so a later apex_job_status (another
// process, disk manifest only) used to read the verdict off the log's last line: a plain-text CLI that exited 0 was
// "failed". The sh wrapper now leaves the real exit code beside the log. And a finished result over the cap
// (hud_survey: ~150 KB of cells) keeps its headline keys instead of blowing the client's reply limit.
test("job exit code survives the parent (disk-only status) and a huge result is capped", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-test-"));
  try {
    fs.mkdirSync(path.join(fake, "tools", "track"), { recursive: true });
    fs.writeFileSync(path.join(fake, "tools/track/verify-track.cjs"),
      'const big = Array.from({ length: 4000 }, (_, i) => ({ cell: "c" + i, pad: "x".repeat(20) }));\n'
      + 'console.log(JSON.stringify({ ok: true, counts: { total: 4000 }, cells: big }));\n');
    fs.writeFileSync(path.join(fake, "tools/track/graph-parity.cjs"),
      'console.log(JSON.stringify({kind:"graph_parity",schemaVersion:1,ok:true,verdict:"different",' +
      'tracks:[{id:"bahrain",verdict:"different"}],summary:{total:1,equal:0,different:1,failed:0}})); process.exitCode=1;\n');
    fs.writeFileSync(path.join(fake, "tools/track/float-audit.cjs"), 'console.log("nope"); process.exit(3);\n');
    const bin = path.join(fake, "bin"), trace = path.join(fake, "receipt-trace");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "mv"), `#!/bin/sh
[ ! -e "$3" ] && [ -s "$2" ] && [ "\${2%/*}" = "\${3%/*}" ] || exit 1
printf '%s\t%s\n' "$2" "$(cat "$2")" >> "$APEX_RECEIPT_TRACE"
exec /bin/mv "$@"
`, { mode: 0o700 });
    const toolResult = (body, { isError = false } = {}) => ({ content: [{ type: "text", text: JSON.stringify(body) }], ...(isError || body.ok === false ? { isError: true } : {}) });
    const refuse = (error, message, fix) => toolResult({ ok: false, error, message, fix });
    const mk = () => createExtras({ ROOT: fake, toolResult, refuse, acquireLock: () => null, releaseLock() {}, occupancyRefuse: () => null,
      assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, splitOut, log() {}, mockMode: () => false,
      spawnJob: (command, args, options) => spawn(command, args, { ...options, env: { ...options.env, PATH: `${bin}:${options.env.PATH}`, APEX_RECEIPT_TRACE: trace } }) });
    const body = (r) => JSON.parse(r.content[0].text);
    const first = mk();
    const settle = async (x, jobId) => {
      for (let i = 0; i < 200; i++) {
        const b = body(x.handlers.apex_job_status({ jobId }));
        if (b.state !== "running") return b;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`job ${jobId} never finished`);
    };
    const ok = body(first.handlers.apex_job_start({ kind: "graph_parity_all", base: "HEAD" }));
    const bad = body(first.handlers.apex_job_start({ kind: "float_all" }));
    await settle(first, ok.jobId); await settle(first, bad.jobId);
    const big = body(first.handlers.apex_job_start({ kind: "verify_all" }));   // two jobs at a time
    await settle(first, big.jobId);
    const dir = path.join(fake, "artifacts/logs/apex-jobs");
    assert.equal(fs.readFileSync(path.join(dir, `${ok.jobId}.exit`), "utf8"), "1");
    assert.equal(fs.readFileSync(path.join(dir, `${bad.jobId}.exit`), "utf8"), "3");
    const published = fs.readFileSync(trace, "utf8").trim().split("\n").map((line) => line.split("\t"));
    assert.deepEqual(published.map(([, code]) => code).sort(), ["0", "1", "3"], "only complete sibling receipts reach rename");
    for (const [staged] of published) assert.equal(fs.existsSync(staged), false, "rename consumes the staged receipt");

    // The parent "died" with the manifest still running: a fresh process judges by the exit file, not the log.
    for (const id of [ok.jobId, bad.jobId]) {
      const f = path.join(dir, `${id}.json`);
      const m = JSON.parse(fs.readFileSync(f, "utf8"));
      // The wrapper's shell may be an unreaped zombie: kill(pid, 0) still
      // succeeds. A live PID here proves the recorded .exit wins over that.
      Object.assign(m, { state: "running", exit: null, pid: process.pid, ended: null });
      fs.writeFileSync(f, JSON.stringify(m));
    }
    const second = mk();
    const okS = body(second.handlers.apex_job_status({ jobId: ok.jobId }));
    assert.equal(okS.state, "done", "classified comparator difference survives process restart");
    assert.equal(okS.exit, 1);
    assert.equal(okS.out.verdict, "different");
    assert.equal(body(second.handlers.apex_job_status({ jobId: bad.jobId })).exit, 3);
    const bigS = body(second.handlers.apex_job_status({ jobId: big.jobId }));
    assert.equal(bigS.out.truncated, true, "over the cap");
    assert.deepEqual(bigS.out.counts, { total: 4000 }, "headline keys survive");
    assert.ok(bigS.out.keys.includes("cells") && !("cells" in bigS.out), "the big array is named, not returned");
    assert.ok(JSON.stringify(bigS).length < 40000, `status reply stays small (${JSON.stringify(bigS).length})`);

    const report = { findings: [{ severity: "high", kind: "unsafe", cell: "owned", detail: "inside report" }] };
    const reportJson = JSON.stringify(report);
    const insideRel = `${path.relative(fake, dir)}/report.json`;
    fs.writeFileSync(path.join(fake, insideRel), reportJson);
    fs.writeFileSync(path.join(fake, "outside-report.json"), reportJson);
    const linkRel = `${path.relative(fake, dir)}/linked-report.json`;
    fs.symlinkSync(path.join(fake, "outside-report.json"), path.join(fake, linkRel));
    const log = path.join(fake, bigS.log);
    const payload = JSON.parse(fs.readFileSync(log, "utf8"));
    const withReport = (reportPath) => {
      fs.writeFileSync(log, JSON.stringify({ ...payload, report: reportPath }));
      return body(second.handlers.apex_job_status({ jobId: big.jobId })).out;
    };
    assert.deepEqual(withReport(insideRel).topFindings, report.findings);
    assert.equal(withReport("outside-report.json").topFindings, undefined);
    assert.equal(withReport(linkRel).topFindings, undefined);
    assert.equal(withReport(path.dirname(insideRel)).topFindings, undefined);
    fs.writeFileSync(path.join(fake, insideRel), JSON.stringify({ ...report, pad: "0".repeat(5 * 1024 * 1024) }));
    assert.equal(withReport(insideRel).topFindings, undefined);
  } finally { fs.rmSync(fake, { recursive: true, force: true }); }
});

// #9363: a reaped lock owner read dead (Z) and then alive (X, mid-reap), so readLock judged the lock held by a live
// owner with no cleanup row. A worker polls alive() while this thread kills and reaps; dead must stay dead.
test("alive() never reads a reaped process alive again once it read it dead", { skip: !fs.existsSync("/proc/self/stat") && "needs Linux /proc" }, async () => {
  const { Worker } = await import("node:worker_threads");
  const poller = new Worker(`
const { parentPort } = require("node:worker_threads");
const fs = require("node:fs");
import(${JSON.stringify(new URL("../../tools/lib/process-tree.mjs", import.meta.url).href)}).then(({ alive }) => {
  parentPort.postMessage("ready");
  parentPort.on("message", (pid) => {
    let dead = false, revived = 0;
    for (const t0 = Date.now(); Date.now() - t0 < 5000;) {
      if (!alive(pid)) dead = true; else if (dead) revived++;
      if (!fs.existsSync("/proc/" + pid)) break;
    }
    if (!alive(pid)) dead = true;   // a descheduled poller can miss Z and X; once gone it must read dead
    parentPort.postMessage({ pid, dead, revived });
  });
});`, { eval: true });
  const next = () => new Promise((resolve) => poller.once("message", resolve));
  try {
    await next();
    const results = [];
    for (let i = 0; i < 40; i++) {
      const child = spawn("sleep", ["30"], { stdio: "ignore" });
      await new Promise((resolve) => child.once("spawn", resolve));
      const result = next();
      poller.postMessage(child.pid);
      await delay(5);
      child.kill("SIGKILL");
      for (const t0 = Date.now(); Date.now() - t0 < 20;) { /* hold the zombie so the poller reads Z before the reap */ }
      results.push(await result);
    }
    assert.deepEqual(results.filter((r) => !r.dead || r.revived), []);
  } finally { await poller.terminate(); }
});

test("a one-shot survey keeps the shared browser lock across checkouts until cleanup is proven", async (t) => {
  const extrasModule = new URL("../../tools/mcp/apex-extras.mjs", import.meta.url).href;
  const admissionModule = new URL("../../tools/mcp/job-admission.mjs", import.meta.url).href;
  const { createExtras } = await import(extrasModule);
  const { lockPayload, readLock, reapStaleLock, writeLock } = await import(admissionModule);
  const { alive } = await import("../../tools/lib/process-tree.mjs");
  const args = { kind: "shot_survey", track: "monza" };
  const body = (reply) => JSON.parse(reply.content[0].text);
  const launchSurvey = `
import { createExtras } from ${JSON.stringify(extrasModule)};
import { lockPayload, writeLock } from ${JSON.stringify(admissionModule)};
const lock = process.argv[1];
const toolResult = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const { handlers } = createExtras({
  ROOT: process.cwd(), toolResult, refuse: (error, message) => toolResult({ ok: false, error, message }),
  knownCircuits: () => ["monza"], assertSafeOut: (file) => file, mockMode: () => false, log() {},
  captureLockPath: () => lock, acquireLock: (tool) => writeLock(lock, lockPayload(tool)), releaseLock() {},
});
console.log(handlers.apex_job_start(${JSON.stringify(args)}).content[0].text);
`;
  const until = async (ready, description) => {
    for (let i = 0; i < 200; i++) {
      if (ready()) return;
      await delay(25);
    }
    throw new Error(`Timed out waiting for ${description}`);
  };

  for (const outcome of ["normal exit", "confirmed cancellation", "unverified supervisor loss"]) await t.test(outcome, async (t) => {
    const dir = mkTmpDir("durable-browser-lock-");
    const firstRoot = path.join(dir, "first");
    const secondRoot = path.join(dir, "second");
    const worker = path.join(firstRoot, "tools/shot/shot-survey.mjs");
    const ready = path.join(firstRoot, "ready");
    const finish = path.join(firstRoot, "finish");
    const lock = path.join(dir, "browser.lock");
    fs.mkdirSync(path.dirname(worker), { recursive: true });
    fs.mkdirSync(secondRoot);
    fs.writeFileSync(worker, `
import fs from "node:fs";
fs.writeFileSync("ready.tmp", JSON.stringify({ workerPid: process.pid, supervisorPid: process.ppid }));
fs.renameSync("ready.tmp", "ready");
const waiting = setInterval(() => { if (fs.existsSync("finish")) clearInterval(waiting); }, 25);
setTimeout(() => process.exit(1), 20000).unref();
`);
    const listeners = new Set(process.listeners("exit"));
    const claim = (tool) => {
      reapStaleLock(lock);
      return writeLock(lock, lockPayload(tool));
    };
    const first = createExtras(extrasCtx({ ROOT: firstRoot, captureLockPath: () => lock }).ctx);
    const { ctx: secondContext } = extrasCtx({ ROOT: secondRoot, captureLockPath: () => lock,
      acquireLock: (tool) => claim(tool) ? secondContext.refuse("lock_held") : null,
      spawnJob() { throw new Error("unexpected survey launch"); },
    });
    const second = createExtras(secondContext);
    let jobId, workerPid;
    const status = () => first.handlers.apex_job_status({ jobId, wait: 5, detail: "summary" });
    t.after(async () => {
      fs.writeFileSync(finish, "");
      if (jobId && outcome !== "unverified supervisor loss") await status();
      if (workerPid) await until(() => !alive(workerPid), "fixture worker exit");
      for (const listener of process.listeners("exit")) if (!listeners.has(listener)) process.off("exit", listener);
    });
    const launched = spawnSync(process.execPath, ["--input-type=module", "-e", launchSurvey, lock, "call"],
      { cwd: firstRoot, encoding: "utf8", env: cleanEnv(), timeout: 10000 });
    assert.equal(launched.status, 0, launched.error?.message || launched.stderr);
    const started = JSON.parse(launched.stdout);
    if (!started.ok) throw new Error(launched.stdout);
    jobId = started.jobId;
    await until(() => fs.existsSync(ready), "survey startup");
    const identity = JSON.parse(fs.readFileSync(ready, "utf8"));
    workerPid = identity.workerPid;

    const active = first.runningBrowserJob();
    const before = readLock(lock);
    const refused = body(second.handlers.apex_job_start(args));
    assert.deepEqual([active?.id, second.runningBrowserJob(), before.held, before.pid, active?.pid, refused.error],
      [jobId, null, true, identity.supervisorPid, identity.supervisorPid, "lock_held"]);

    if (outcome === "unverified supervisor loss") {
      process.kill(active.pid, "SIGKILL");
      await until(() => !alive(active.pid), "fixture supervisor exit");
      const lost = readLock(lock);
      const retry = body(second.handlers.apex_job_start(args));
      assert.deepEqual([alive(workerPid), lost.held, lost.cleanupPending, lost.cleanup, retry.error],
        [true, true, true, "unverified", "lock_held"]);
      return;
    }

    let terminal;
    if (outcome === "normal exit") {
      fs.writeFileSync(finish, "");
      const { state, exit } = body(await status());
      terminal = [state, exit];
    } else {
      const { state, survivors } = body(await first.handlers.apex_job_cancel({ jobId }));
      terminal = [state, survivors];
    }
    await until(() => !readLock(lock).held, "browser lock release");
    assert.deepEqual([terminal, claim("fixture-next-survey")],
      [outcome === "normal exit" ? ["done", 0] : ["cancelled", 0], null]);
  });
});

test("browser cancellation reports pending teardown and preserves the terminal job until proof", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { lockPayload, readLock, reapStaleLock, recordCaptureBrowserCleanup, writeLock } = await import("../../tools/mcp/job-admission.mjs");
  const { processBirth } = await import("../../tools/lib/process-tree.mjs");
  const dead = { pid: 2147483647, birth: "proc:12345678-1234-1234-1234-123456789012:1" };

  for (const kind of ["capture_shot", "capture_set", "shot_survey", "hud_shot", "float_all"]) await t.test(kind, async (t) => {
    const root = mkTmpDir("job-cancel-verdict-");
    const listeners = new Set(process.listeners("exit"));
    t.after(() => {
      for (const listener of process.listeners("exit")) if (!listeners.has(listener)) process.off("exit", listener);
      fs.rmSync(root, { recursive: true, force: true });
    });
    const dir = path.join(root, "artifacts/logs/apex-jobs");
    fs.mkdirSync(dir, { recursive: true });
    const lock = path.join(root, "browser.lock");
    const id = jid(kind, 9);
    const cancelFile = path.join(dir, `${id}.cancelled`);
    const exitFile = path.join(dir, `${id}.exit`);
    const browser = kind !== "float_all";
    const capture = kind.startsWith("capture_");
    const survey = kind === "shot_survey";
    const live = kind === "hud_shot" ? { pid: process.pid, birth: processBirth(process.pid) } : null;
    const owner = live || dead;
    const payload = { ...lockPayload(`apex_job:${kind}`), ...owner };
    const lease = { file: lock, id, token: payload.token };
    if (capture) assert.equal(writeLock(lock, { ...payload, captureId: id }), null);
    if (kind === "capture_shot") {
      assert.equal(recordCaptureBrowserCleanup(lease, "launch", { state: "tracked", identities: [dead] }), true);
    }
    if (survey) assert.equal(writeLock(lock, { ...payload, durableJob: { id, kind, exitFile, cancelFile } }), null);
    const started = Date.now() - 100;
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
      id, kind, state: browser ? "running" : "done", ...owner, started, argv: [], browser,
      log: `artifacts/logs/apex-jobs/${id}.log`,
      ...(capture && { captureLeaseToken: payload.token }),
      ...(survey && { durableBrowserLock: true }),
    }));
    const marker = (identities, complete = false) => fs.writeFileSync(cancelFile, JSON.stringify({
      state: "cancelled", ended: started + 50, cleanup: { identities, pids: identities.map((i) => i.pid), complete },
    }));
    if (browser) marker(survey ? [] : [owner]);
    const killAttempts = [];
    const { handlers } = createExtras(extrasCtx({
      ROOT: root, captureLockPath: () => lock,
      spawnJob() { assert.fail("the cancellation fixture must never launch a job"); },
      killJobTree(owned) { killAttempts.push(owned); return { survivors: owned }; },
    }).ctx);
    const cancel = async () => JSON.parse((await handlers.apex_job_cancel({ jobId: id })).content[0].text);
    const fields = (reply) => [reply.ok, reply.jobId, reply.state, reply.survivors, reply.cleanupPending, reply.error];
    if (!browser) {
      assert.deepEqual(fields(await cancel()), [true, id, "done", undefined, undefined, undefined]);
      assert.deepEqual(killAttempts, []);
      return;
    }

    const pending = [false, id, "cancelled", live ? 1 : 0, true, "job_cleanup_unverified"];
    const readStatus = () => JSON.parse(handlers.apex_job_status({ jobId: id, detail: "diagnosis" }).content[0].text);
    assert.deepEqual(fields(await cancel()), pending);
    const beforeProof = capture && readStatus().diagnosis.cleanup;
    assert.deepEqual(fields(await cancel()), pending, "repeated cancellation reports the same unresolved cleanup");
    assert.deepEqual(killAttempts, live ? [[live.pid], [live.pid]] : []);
    if (live) return;
    assert.equal(readLock(lock).held, true);
    assert.equal(reapStaleLock(lock).reaped, false, "new jobs remain blocked without teardown proof");
    if (kind === "capture_shot") {
      assert.equal(recordCaptureBrowserCleanup(lease, "worker", { state: "tracked", identities: [dead] }), true);
    } else if (kind === "capture_set") {
      const receipt = { version: 2, id, token: payload.token, supervisor: dead,
        coordinator: { ...dead, pid: dead.pid - 1 } };
      for (const [source, state] of [["launch", "started"], ["worker", "complete"]]) {
        fs.writeFileSync(`${lock}.${payload.token}.capture-${source}.json`, JSON.stringify({ ...receipt, state }));
      }
    } else marker([dead], true);
    reapStaleLock(lock);
    assert.equal(readLock(lock).held, false, "a verified teardown permits lease release");
    const cleared = await cancel();
    assert.deepEqual(fields(cleared), [true, id, "cancelled", 0, undefined, undefined]);
    if (capture) {
      assert.equal(cleared.cleanupVerified, true);
      const status = readStatus();
      assert.equal(status.cleanupVerified, true);
      assert.deepEqual([beforeProof, status.diagnosis.cleanup], [
        { pending: true, complete: false, remainingProcesses: null },
        { pending: false, complete: true, remainingProcesses: 0 },
      ]);
    }
  });
});

test("a one-shot capture set releases a shared lease only on explicit teardown or gate abort", async (t) => {
  const extrasModule = new URL("../../tools/mcp/apex-extras.mjs", import.meta.url).href;
  const admissionModule = new URL("../../tools/mcp/job-admission.mjs", import.meta.url).href;
  const workerModule = new URL("../../tools/shot/capture-set.mjs", import.meta.url);
  const { createExtras } = await import(extrasModule);
  const { lockPayload, readLock, reapStaleLock, writeLock } = await import(admissionModule);
  const { alive } = await import("../../tools/lib/process-tree.mjs");
  const args = { cells: [{ id: "title", surface: "menu", screen: "title" }] };
  const body = (reply) => JSON.parse(reply.content[0].text);
  const launch = `
import { spawn } from "node:child_process";
import { createExtras } from ${JSON.stringify(extrasModule)};
import { lockPayload, writeLock } from ${JSON.stringify(admissionModule)};
const lock = process.argv[1];
const toolResult = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const { handlers } = createExtras({
  ROOT: process.cwd(), toolResult, refuse: (error, message) => toolResult({ ok: false, error, message }),
  mockMode: () => false, log() {}, captureLockPath: () => lock,
  assertSafeOut: (file) => file,
  acquireLock: (tool) => writeLock(lock, lockPayload(tool)), releaseLock() {},
  spawnJob(...spawnArgs) {
    const child = spawn(...spawnArgs);
    if (process.argv[3] === "gate-abort") {
      const end = child.stdin.end.bind(child.stdin);
      child.stdin.end = () => end();
    }
    return child;
  },
});
console.log(handlers.apex_capture_set(${JSON.stringify(args)}).content[0].text);
`;
  const until = async (ready, description) => {
    for (let i = 0; i < 200; i++) {
      if (ready()) return;
      await delay(25);
    }
    throw new Error(`Timed out waiting for ${description}`);
  };
  for (const [outcome, expectedExit, clear] of [
    ["success", 0, true], ["clean-error", 1, true], ["incomplete", 0, false],
    ["workload-125", 125, false], ["signal", 143, false], ["cancelled", null, true], ["gate-abort", 125, true],
  ]) await t.test(outcome, async (t) => {
    const dir = mkTmpDir("capture-set-lock-");
    const firstRoot = path.join(dir, "first");
    const secondRoot = path.join(dir, "second");
    const worker = path.join(firstRoot, "tools/shot/capture-set.mjs");
    const lock = path.join(dir, "browser.lock");
    const ready = path.join(firstRoot, "ready");
    const finish = path.join(firstRoot, "finish");
    fs.mkdirSync(path.dirname(worker), { recursive: true });
    fs.mkdirSync(secondRoot);
    fs.writeFileSync(worker, `
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { captureBrowserLeaseFromEnv, readJobCancellation, recordCaptureSetBrowserCleanup } from ${JSON.stringify(admissionModule)};
if (process.argv[2] === "--gate-aborted") {
  process.argv[1] = ${JSON.stringify(workerModule.pathname)};
  await import(${JSON.stringify(workerModule.href)});
} else {
  const outcome = ${JSON.stringify(outcome)};
  const lease = captureBrowserLeaseFromEnv(process.env, "capture_set");
  if (lease && !recordCaptureSetBrowserCleanup(lease, "started")) throw new Error("cannot write launch receipt");
  fs.writeFileSync("ready.tmp", JSON.stringify({ pid: process.pid, supervisor: process.ppid }));
  fs.renameSync("ready.tmp", "ready");
  for (let i = 0; i < 200 && !fs.existsSync("finish") && readJobCancellation(process.env.APEX_JOB_CANCEL_FILE) === null; i++) await delay(25);
  if (outcome === "signal") process.kill(process.pid, "SIGTERM");
  if (lease && outcome !== "workload-125" && !recordCaptureSetBrowserCleanup(lease, outcome === "incomplete" ? "unknown" : "complete")) {
    throw new Error("cannot write cleanup receipt");
  }
  if (outcome === "cancelled") {
    const out = "artifacts/capture-sets/" + process.argv[2];
    const cells = JSON.parse(process.argv[3]).cells.map((cell) => ({ ...cell, status: "failed", error: "cell_process_failed" }));
    console.log(JSON.stringify({ state: "failed", out, report: out + "/capture-set.json", cells }));
  }
  process.exitCode = outcome === "workload-125" ? 125 : Number(outcome === "clean-error");
}
`);
    const oldListeners = new Set(process.listeners("exit"));
    t.after(async () => {
      fs.writeFileSync(finish, "");
      if (fs.existsSync(ready)) await until(() => !alive(JSON.parse(fs.readFileSync(ready)).pid), "fixture capture-set exit");
      for (const listener of process.listeners("exit")) if (!oldListeners.has(listener)) process.off("exit", listener);
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const { handlers: owner } = createExtras(extrasCtx({ ROOT: firstRoot, captureLockPath: () => lock,
      splitOut(text) { return { out: text.trim() ? JSON.parse(text) : null, rest: "" }; },
    }).ctx);
    const { ctx: peerContext } = extrasCtx({ ROOT: secondRoot, captureLockPath: () => lock, acquireLock(tool) {
      reapStaleLock(lock);
      return writeLock(lock, lockPayload(tool)) ? peerContext.refuse("lock_held") : null;
    } });
    const { handlers: peer } = createExtras(peerContext);
    const launched = spawnSync(process.execPath, ["--input-type=module", "-e", launch, lock, "call", outcome],
      { cwd: firstRoot, encoding: "utf8", env: cleanEnv(), timeout: 10000 });
    assert.equal(launched.status, 0, launched.error?.message || launched.stderr);
    const start = JSON.parse(launched.stdout);
    assert.equal(start.state, "running", launched.stdout);
    const status = () => body(owner.apex_job_status({ jobId: start.jobId, detail: "summary" }));
    const supervisor = readLock(lock).pid;
    assert.equal(readLock(lock).captureId ?? readLock(lock).captureLease?.id, start.jobId);
    if (outcome !== "gate-abort") {
      await until(() => fs.existsSync(ready), "capture-set start");
      assert.equal(supervisor, JSON.parse(fs.readFileSync(ready)).supervisor);
      assert.equal(body(peer.apex_capture_set(args)).error, "lock_held");
    }
    if (outcome === "cancelled") {
      const cancelled = body(await owner.apex_job_cancel({ jobId: start.jobId }));
      assert.deepEqual([cancelled.ok, cancelled.state, cancelled.survivors], [true, "cancelled", 0]);
      const { retryPlan } = body(owner.apex_job_status({ jobId: start.jobId, detail: "retry" }));
      assert.deepEqual(retryPlan.retry?.args.cells.map((cell) => cell.id), ["title"]);
    } else fs.writeFileSync(finish, "");
    await until(() => !alive(supervisor), "fixture capture-set shell exit");
    const terminal = status();
    assert.deepEqual([terminal.exit, terminal.cleanupPending, terminal.cleanupVerified === true, readLock(lock).held],
      [expectedExit, !clear, clear, !clear]);
    if (clear) assert.equal(peerContext.acquireLock("next-browser"), null);
    else assert.equal(body(peer.apex_capture_set(args)).error, "lock_held");
  });
});

// 2026-10-09: the async survey job carried only preset/fracs/tod/count, so cams (and cam/az/el/dist/h/side/hud/shots)
// vanished: {cams:[orbit,eye]} came back orbit-only. shot-survey.mjs takes the rest as --plan-json.
test("shot-survey --plan-json carries cams into the plan", () => {
  const run = (...extra) => JSON.parse(spawnSync(process.execPath, [path.join(ROOT, "tools/shot/shot-survey.mjs"),
    "--tracks", "monza", "--preset", "custom", "--fracs", "0.1", "--dry-run", ...extra], { encoding: "utf8", cwd: ROOT }).stdout);
  assert.equal(run().shotsPerTrack, 1);
  const two = run("--plan-json", JSON.stringify({ cams: ["orbit", "eye"] }));
  assert.deepEqual(two.shots.map((x) => x.cam), ["orbit", "eye"]);
});

test("typed shot_survey jobs carry the requested camera into the CLI plan", () => {
  const input = { kind: "shot_survey", track: "portimao", preset: "custom", fracs: [0.2, 0.315], cam: "park", dryRun: true };
  const job = callCli("apex_job_start", input);
  assert.equal(job.status, 0, job.stderr || job.stdout);
  const [node, ...argv] = JSON.parse(job.stdout).argv;
  const dryRun = spawnSync(node, [...argv, "--dry-run"], { encoding: "utf8", cwd: ROOT });
  assert.equal(dryRun.status, 0, dryRun.stderr || dryRun.stdout);
  assert.deepEqual(JSON.parse(dryRun.stdout).shots.map(({ frac, cam }) => [frac, cam]), [[0.2, "park"], [0.315, "park"]]);
});

test("typed shot_survey jobs validate their plan before launch", () => {
  const survey = { kind: "shot_survey", track: "portimao", dryRun: true };
  const invalidPlans = [
    [{ preset: "unknown" }, /preset must be/],
    [{ preset: "constructor" }, /preset must be/],
    [{ fracs: [1.2] }, /fracs must be numbers in 0\.\.1/],
    [{ tracks: "monza" }, /exactly one of track or tracks/],
    [{ count: 0, fracs: [0.2] }, /count must be a positive integer/],
    [{ select: ["missing"] }, /select/i],
  ];
  const rejections = invalidPlans.map(([args, reason]) => {
    const result = JSON.parse(callCli("apex_job_start", { ...survey, ...args }).stdout);
    return { args, error: result.error, mismatch: reason.test(result.message) ? null : result.message };
  });

  const valid = JSON.parse(callCli("apex_job_start", {
    kind: "shot_survey", tracks: "portimao, monza", preset: "custom", fracs: [0.2], dryRun: true,
  }).stdout);
  const tracks = valid.argv?.[valid.argv.indexOf("--tracks") + 1];
  assert.deepEqual({ rejections, ok: valid.ok, tracks }, {
    rejections: invalidPlans.map(([args]) => ({ args, error: "bad_args", mismatch: null })),
    ok: true,
    tracks: "portimao,monza",
  });
});

// 2026-10-07 (#1192): apex_hud_shot / apex_hud_survey outlast the host's
// ~60–120 s MCP call, so they default to hud_* jobs. Those kinds run only the
// argv the server built and pinned — never one a JSON caller supplies.
test("hud_shot / hud_survey jobs take a server-pinned argv only", async () => {
  const body = (r) => JSON.parse(r.stdout);
  for (const kind of ["hud_shot", "hud_survey"]) {
    const bare = body(callCli("apex_job_start", { dryRun: true, kind }));
    assert.equal(bare.error, "bad_args", `${kind} without a pinned argv must refuse`);
    const smuggled = body(callCli("apex_job_start", { dryRun: true, kind, _argv: ["/bin/sh", "-c", "id"] }));
    assert.equal(smuggled.error, "bad_args", `${kind} must reject a caller argv`);
  }
  const { createExtras, HUD_JOB_ARGV, JOB_KINDS } = await import("../../tools/mcp/apex-extras.mjs");
  assert.ok(JOB_KINDS.includes("hud_shot") && JOB_KINDS.includes("hud_survey"));
  assert.equal(typeof HUD_JOB_ARGV, "symbol");
  const toolResult = (b, { isError = false } = {}) => ({ content: [{ type: "text", text: JSON.stringify(b) }], ...(isError || b.ok === false ? { isError: true } : {}) });
  const refuse = (error, message, fix) => toolResult({ ok: false, error, message, fix });
  const x = createExtras({ ROOT, toolResult, refuse, acquireLock: () => null, releaseLock() {}, occupancyRefuse: () => null,
    assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, splitOut: () => ({}), log() {}, mockMode: () => false });
  const argv = [process.execPath, "tools/shot/hud-survey.mjs", "--device", "desktop-1280", "--cam", "chase"];
  const planned = JSON.parse(x.handlers.apex_job_start({ kind: "hud_shot", dryRun: true, [HUD_JOB_ARGV]: argv }).content[0].text);
  assert.equal(planned.ok, true, JSON.stringify(planned));
  assert.deepEqual(planned.argv, argv);
  assert.equal(planned.browser, true, "hud jobs hold the browser lock");
  const viaString = JSON.parse(x.handlers.apex_job_start({ kind: "hud_shot", dryRun: true, "Symbol(apex.hudJobArgv)": argv }).content[0].text);
  assert.equal(viaString.error, "bad_args", "a string key never stands in for the Symbol");
});

test("apex_graph_parity all:true routes to the graph_parity_all job, never the 180 s spawn", () => {
  const body = (r) => JSON.parse(r.stdout);
  const all = callCli("apex_graph_parity", { dryRun: true, base: "HEAD~1", all: true });
  assert.equal(all.status, 0, all.stdout + all.stderr);
  const b = body(all);
  assert.equal(b.kind, "graph_parity_all");
  assert.equal(b.routed, "apex_job_start graph_parity_all");
  assert.deepEqual(b.env, { BASE: "HEAD~1" });
  assert.deepEqual([path.basename(b.argv[1]), ...b.argv.slice(2)], ["graph-parity.cjs", "--json", "--all"]);
  const job = body(callCli("apex_job_start", { dryRun: true, kind: "graph_parity_all", base: "origin/main" }));
  assert.deepEqual(job.env, { BASE: "origin/main" });
  for (const args of [{ kind: "graph_parity_all" }, { kind: "graph_parity_all", base: "--output=/x" }, { kind: "graph_parity_all", base: "a b" }]) {
    const r = body(callCli("apex_job_start", { dryRun: true, ...args }));
    assert.equal(r.error, "bad_args", JSON.stringify(args));
  }
  assert.equal(body(callCli("apex_graph_parity", { dryRun: true, all: true })).error, "bad_args", "base stays required");
});

test("apex_track shot carries el and h: eye pitch / eye height, orbit aim height", () => {
  const body = (r) => JSON.parse(r.stdout);
  const eye = body(callCli("apex_track", { dryRun: true, op: "shot", frac: 0.523, cam: "eye", el: -12, h: 206 }));
  assert.equal(eye.ok, true, JSON.stringify(eye));
  assert.equal(eye.command.el, -12);
  assert.equal(eye.command.h, 206);
  const orbit = body(callCli("apex_track", { dryRun: true, op: "shot", frac: 0.523, cam: "orbit", el: 15, dist: 120, h: 206 }));
  assert.deepEqual([orbit.command.cam, orbit.command.h, orbit.command.dist], ["orbit", 206, 120]);
  for (const bad of [{ h: 5000 }, { h: -500 }, { h: "206" }, { el: 120 }, { dist: 0 }, { az: 1e6 }]) {
    const r = body(callCli("apex_track", { dryRun: true, op: "shot", ...bad }));
    assert.equal(r.error, "bad_args", JSON.stringify(bad));
  }
  assert.equal(body(callCli("apex_track", { op: "shot", h: 10 })).error, "track_not_open", "a real shot still needs a session");
  // The page half: h reaches eyeAt / orbit, an explicit el re-aims eye through view({eye,yaw,pitch}).
  const ts = fs.readFileSync(path.join(ROOT, "tools/shot/track-session.mjs"), "utf8");
  assert.match(ts, /a\.eyeAt\(o\.frac, o\.lat \|\| 0, o\.h == null \? 2\.5 : o\.h, o\.lookFrac\)/);
  assert.match(ts, /a\.view\(\{ eye: r\.eye, yaw, pitch: o\.pitch \}\)/);
  assert.match(ts, /a\.orbit\(o\.frac, o\.az, o\.el, o\.dist, o\.h == null \? 1\.5 : o\.h, \{ clear: o\.clear \}\)/);
  assert.match(ts, /clear: !op\.through/, "survey shots step round blockers like shot.mjs unless op.through");
});

test("apex-eval: the shapeOf helper it injects into the page parses (named fn expr, no source rewrite)", async () => {
  // 2026-10-05: a global /shapeOf\(/ -> "window.__shape(" rewrite also hit the
  // declaration and injected `function window.__shape(` — a SyntaxError that
  // failed EVERY browser apex_eval. Rebuild the injected string from source.
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../tools/shot/apex-eval.mjs", import.meta.url), "utf8");
  assert.ok(!/SHAPE\.replace\(/.test(src), "the injected helper must not be source-rewritten");
  const body = src.slice(src.indexOf("function shapeOf("), src.indexOf("\nconst SHAPE"));
  const shapeLine = src.match(/^const SHAPE = (.+);$/m)[1];
  const SHAPE = new Function("shapeOf", "return " + shapeLine)(new Function("return " + body)());
  const win = {};
  new Function("window", SHAPE)(win);
  assert.equal(typeof win.__shape, "function");
  assert.equal(win.__shape([1, 2]).startsWith("Array(2)"), true);
});

function runCaptureFixture(childSource, status = 1, flags = []) {
  const fixture = mkTmpDir("shot-capture-job-");
  const worker = "tools/shot/capture-job.mjs";
  for (const source of [worker, "tools/mcp/job-admission.mjs", "tools/lib/process-tree.mjs", "tools/lib/proc-stat-reader.mjs", "tools/lib/cli-args.mjs"]) {
    const destination = path.join(fixture, source);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(ROOT, source), destination);
  }
  fs.writeFileSync(path.join(fixture, "tools/shot/shot.mjs"), childSource);

  const result = spawnSync(process.execPath, [worker, "30", "bahrain", "0.2", "park", "capture.png", ...flags], {
    cwd: fixture,
    encoding: "utf8",
    timeout: 15_000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  assert.equal(result.status, status, result.stderr);
  return { verdict: JSON.parse(result.stdout), stderr: result.stderr, fixture };
}

test("capture job reports the first failure phase through child shutdown", () => {
  const { verdict, stderr } = runCaptureFixture(`
    console.error("[capture-phase] race-entry");
    console.error("[capture-failure] race-entry");
    console.error("[capture-phase] shutdown");
    console.error("[capture-failure] shutdown");
    process.exitCode = 7;
  `);

  assert.deepEqual(verdict, {
    ok: false,
    error: "capture_failed",
    phase: "race-entry",
    childExit: 7,
    signal: null,
  });
  assert.match(stderr, /^\[capture-phase\] shutdown$/m);
});

test("capture job rejects malformed evidence after a successful child exit", () => {
  const { verdict, stderr } = runCaptureFixture(`
    import { writeFileSync } from "node:fs";
    const output = process.argv[5];
    writeFileSync(output + ".capture.json", "{broken JSON");
  `);

  assert.deepEqual(verdict, {
    ok: false,
    error: "capture_output_invalid",
    phase: "verify-output",
  });
  assert.match(stderr, /capture output verification failed:/);
});

function cameraFixture(mode, flags, status) {
  return runCaptureFixture(`
    import { writeFileSync } from "node:fs";
    import sharp from "sharp";
    const output = process.argv[5];
    const width = 800, height = 320;
    await sharp({ create: { width, height, channels: 3, background: "#448877" } }).png({ compressionLevel: 0 }).toFile(output);
    writeFileSync(output + ".capture.json", JSON.stringify({ viewport: { width, height },
      renderer: { positive: true, actual: "webgl2" }, pixels: { meaningful: true }, browser: { actual: { renderer: "fixture" } },
      frame: { camera: { mode: ${JSON.stringify(mode)} } }, state: { render: { scale: 1 } } }));
  `, status, flags);
}

test("capture job rejects a different observed camera when pinned", () => {
  const { verdict, stderr } = cameraFixture("chase", ["--race-camera=helmet"], 1);
  assert.deepEqual(verdict, { ok: false, error: "capture_output_invalid", phase: "verify-output" });
  assert.equal(stderr.trim(), "capture output verification failed: requested helmet, observed chase");
});

test("capture job accepts the active driving camera for unpinned park", () => {
  const { verdict } = cameraFixture("chase", [], 0);
  assert.deepEqual([verdict.requestedView, verdict.requestedRaceCamera, verdict.camera], ["park", null, "chase"]);
});

test("capture job fingerprints the decoded PNG and producer preview bytes", () => {
  const { verdict, fixture } = cameraFixture("helmet", ["--race-camera", "helmet"], 0);
  assert.deepEqual([verdict.ok, verdict.width, verdict.height], [true, 800, 320]);
  assert.deepEqual([verdict.requestedView, verdict.requestedRaceCamera, verdict.camera], ["park", "helmet", "helmet"]);
  const png = fs.readFileSync(path.join(fixture, verdict.artifact));
  const preview = fs.readFileSync(path.join(fixture, `${verdict.artifact}.preview.jpg`));
  assert.deepEqual(verdict.evidence, { ...captureFingerprint(png), preview: captureFingerprint(preview) });
});

const mixedCaptureCells = [
  { id: "title", surface: "menu", screen: "title" },
  { id: "settings", surface: "menu", screen: "settings" },
  { id: "bay", surface: "garage", team: "ferrari", frame: "bay" },
  { id: "helmet", surface: "race", track: "bahrain", fraction: 0.2, raceCamera: "helmet", visor: "clear" },
];

test("capture sets publish the typed cells and return a browser-free ordered plan", () => {
  // #11184: apex_capture_set is a route behind apex_capture, published with includeRoutes.
  const listed = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result.tools;
  const shape = listed.find((tool) => tool.name === "apex_capture_set").inputSchema;
  assert.deepEqual(shape.properties.cells.items.required, ["id", "surface"]);
  assert.deepEqual(Object.keys(shape.properties.cells.items.properties),
    ["id", "surface", "screen", "team", "frame", "track", "fraction", "raceCamera", "visor"]);
  assert.deepEqual(shape.properties.viewport.properties.width.enum, [1280]);
  assert.equal(shape.properties.seed.default, 1);
  const [
    { body }, { body: duplicate }, { body: crossed }, { body: bare }, { body: oversized }, ...seeds
  ] = callTools([
    ["apex_capture_set", { cells: mixedCaptureCells, dryRun: true }],
    ["apex_capture_set", { cells: [mixedCaptureCells[0], mixedCaptureCells[0]], dryRun: true }],
    ["apex_capture_set", { cells: [{ ...mixedCaptureCells[0], visor: "clear" }], dryRun: true }],
    ["apex_job_start", { kind: "capture_set", dryRun: true }],
    ["apex_capture_set", { cells: Array(9).fill(mixedCaptureCells[0]), dryRun: true }],
    ...[0, 1.5, 4294967296].map(seed => ["apex_capture_set", { cells: mixedCaptureCells, seed, dryRun: true }]),
  ]);
  assert.equal(body.browser, false);
  assert.equal(body.plan.browserBoots, 3);
  assert.deepEqual(body.plan.viewport, { width: 1280, height: 720 });
  assert.deepEqual(body.plan.cells.map((cell) => cell.id), ["title", "settings", "bay", "helmet"]);
  assert.equal(body.recipe.version, 1);
  const digest = createHash("sha256").update(JSON.stringify({ version: 1, args: body.recipe.args })).digest("hex");
  assert.equal(body.recipe.digest, `sha256:${digest}`);
  assert.equal(body.recipe.args.seed, 1);
  const title = { id: "title", surface: "menu", screen: "title" };
  const race = { id: "helmet", surface: "race" };
  const [{ body: replay }, { body: reversed }, { body: seeded }, { body: defaults }, { body: explicit }] = callTools([
    ["apex_capture_set", { ...body.recipe.args, dryRun: true }],
    ["apex_capture_set", { ...body.recipe.args, cells: [...body.recipe.args.cells].reverse(), dryRun: true }],
    ["apex_capture_set", { ...body.recipe.args, seed: 4294967295, dryRun: true }],
    ["apex_capture_set", { cells: [title, race], dryRun: true }],
    ["apex_capture_set", { cells: [title, mixedCaptureCells.at(-1)], seed: 1, dryRun: true }],
  ]);
  assert.deepEqual(replay.recipe, body.recipe);
  assert.notEqual(reversed.recipe.digest, body.recipe.digest);
  assert.notEqual(seeded.recipe.digest, body.recipe.digest);
  assert.deepEqual(defaults.recipe, explicit.recipe);
  for (const error of [duplicate, crossed, bare, oversized, ...seeds.map(({ body }) => body)]) {
    assert.equal(error.error, "bad_args");
  }
});

test("capture-set runner pins helmet/visor flags and bounds sequential partial evidence", async (t) => {
  const { planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { runCaptureSet } = await import("../../tools/shot/capture-set.mjs");
  const { parseShotArgv } = await import("../../tools/shot/shot-jobs.mjs");
  const dir = mkTmpDir("capture-set-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plan = planCaptureSet({ cells: mixedCaptureCells, timeoutS: 30, seed: 37 });
  const boxes = [];
  let active = 0, elapsed = 0;
  const result = await runCaptureSet(dir, "fdcacac8-f36d-4c9d-a43a-bbed477802eb", plan, {
    now: () => elapsed,
    runCell: async (argv, cellDir, root, timeout) => {
      assert.equal(active++, 0);
      const cell = path.basename(cellDir);
      boxes.push({ cell, timeout });
      await Promise.resolve();
      active--;
      if (cell === "helmet") {
        const shot = parseShotArgv(argv.slice(2), root).jobs[0];
        assert.equal(shot.capture.gpu, "swiftshader");
        assert.equal(shot.capture.scope, "page");
        assert.equal(shot.capture.seed, plan.seed);
        assert.equal(shot.backend, "webgl2");
        assert.equal(shot.cam, "park");
        assert.equal(shot.raceCamera, "helmet");
        assert.equal(shot.visor, "clear");
        assert.equal(shot.showHud, true);
        return { error: "cell_timeout", cleanupComplete: true };
      }
      elapsed += 7000;
      return {};
    },
    verify: async (_, __, cell) => {
      if (cell.id === "settings") throw new Error("Fixture unavailable");
      return { path: cell.id + ".png" };
    },
  });
  assert.deepEqual(boxes.map(c => [c.cell, c.timeout]), [
    ["title", 30000], ["settings", 23000], ["bay", 16000], ["helmet", 9000],
  ]);
  assert.deepEqual(result.cells.map(c => c.status), ["verified", "failed", "verified", "failed"]);
  assert.equal(result.state, "partial");
  assert.equal(result.ok, false);
  assert.equal(result.cells.at(-1).cleanupComplete, true);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, result.report), "utf8"));
  assert.deepEqual(saved.cells, result.cells);
  assert.deepEqual(saved.recipe, result.recipe);
  assert.deepEqual(planCaptureSet(saved.recipe.args), plan);
});

test("capture-set race evidence rejects wrong seed, camera, compositor state or PNG dimensions", async (t) => {
  const { default: sharp } = await import("sharp");
  const { planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { verifyCellEvidence } = await import("../../tools/shot/capture-set.mjs");
  const { captureSetCellProvenance } = await import("../../tools/mcp/capture-set-evidence.mjs");
  const dir = mkTmpDir("capture-set-race-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plan = planCaptureSet({ cells: [mixedCaptureCells.at(-1)], seed: 37 });
  const cell = plan.cells[0];
  const png = path.join(dir, "shot.png");
  const sidecar = {
    renderer: { actual: "webgl2", api: "webgl2", positive: true }, pixels: { meaningful: true },
    browser: { actual: { renderer: "ANGLE SwiftShader" } }, frame: { camera: { mode: "helmet" } },
    state: { info: { track: "bahrain" }, lapFraction: 0.2, seed: plan.seed, visor: {
      helmet: true, setting: "clear", portPresent: true, portDisplayed: true,
    } }, image: { scope: "page" },
  };
  const writeSidecar = () => fs.writeFileSync(png + ".capture.json", JSON.stringify(sidecar));
  const bytes = await sharp({
    create: { width: 2, height: 1, channels: 3, background: "#000000" },
  }).composite([{
    input: Buffer.from([255, 255, 255]), raw: { width: 1, height: 1, channels: 3 }, left: 1, top: 0,
  }]).png().toBuffer();
  await sharp(bytes).resize(1280, 720, { fit: "fill" }).png().toFile(png);
  writeSidecar();
  const verified = await verifyCellEvidence(dir, dir, cell, plan);
  assert.equal(captureSetCellProvenance({ ...cell, evidence: verified }).observed.seed, plan.seed);
  assert.equal(verified.observed.visorEvidence, "page-compositor-state");
  assert.equal(verified.observed.visorPortDisplayed, true);
  assert.deepEqual([verified.width, verified.height], [1280, 720]);
  assert.equal(verified.sha256, createHash("sha256").update(fs.readFileSync(png)).digest("hex"));
  sidecar.state.seed = 1;
  writeSidecar();
  await assert.rejects(verifyCellEvidence(dir, dir, cell, plan), /seed did not verify/);
  sidecar.state.seed = plan.seed;
  sidecar.frame.camera.mode = "chase";
  writeSidecar();
  await assert.rejects(verifyCellEvidence(dir, dir, cell, plan), /helmet camera/);
  sidecar.frame.camera.mode = "helmet";
  sidecar.state.visor.portDisplayed = false;
  writeSidecar();
  await assert.rejects(verifyCellEvidence(dir, dir, cell, plan), /visor state/);
  sidecar.state.visor.portDisplayed = true;
  writeSidecar();
  fs.writeFileSync(png, bytes);
  await assert.rejects(verifyCellEvidence(dir, dir, cell, plan), /1280x720 PNG/);
});

test("capture-set partial durable job exposes exact native report and verified cell PNGs", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const { default: sharp } = await import("sharp");
  const dir = mkTmpDir("capture-set-job-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const shot = path.join(dir, "tools", "shot");
  fs.mkdirSync(shot, { recursive: true });
  const png = await sharp({ create: { width: 1280, height: 720, channels: 3, background: "#137704" } }).png().toBuffer();
  const small = await sharp(png).resize(16, 9).png().toBuffer();
  fs.writeFileSync(path.join(dir, "full.png"), png);
  fs.writeFileSync(path.join(dir, "small.png"), small);
  fs.writeFileSync(path.join(shot, "capture-set.mjs"), [
    'import fs from "node:fs";',
    'import { createHash } from "node:crypto";',
    'const out = "artifacts/capture-sets/" + process.argv[2];',
    'const report = out + "/capture-set.json";',
    'const cells = JSON.parse(process.argv[3]).cells.map((cell) => {',
    '  const dir = out + "/" + cell.id;',
    '  fs.mkdirSync(dir, {recursive:true});',
    '  const file = dir + "/shot.png";',
    '  const bytes = fs.readFileSync(cell.id === "helmet" ? "small.png" : "full.png");',
    '  fs.writeFileSync(file, bytes);',
    '  const evidence = { path: file, width:1280, height:720, bytes:bytes.length, sha256:createHash("sha256").update(bytes).digest("hex"),',
    '    observed:{backend:"webgl2", team:"ferrari", ignoredPath:"/do/not/expose", cameraPose:{az:1.2, active:true, pan:[0,1]}} };',
    '  return { ...cell, evidence, ...(cell.id === "settings" ? {status:"failed",error:"cell_process_failed"} : {status:"verified"}) };',
    '});',
    'const result = { version:1, ok:false, state:"partial", out, report, cells, requested:cells.length, verified:cells.length-1, cleanupComplete:true };',
    'fs.writeFileSync(report, JSON.stringify(result));',
    'console.log(JSON.stringify(result)); process.exitCode = 1;',
  ].join("\n"));
  const admissions = [];
  const { ctx, released } = extrasCtx({ ROOT: dir, splitOut, acquireLock: (label) => { admissions.push(label); return null; } });
  const { handlers, readJobEvidence, resolveJobEvidence } = createExtras(ctx);
  const body = (r) => JSON.parse(r.content[0].text);
  const start = body(handlers.apex_capture_set({ cells: mixedCaptureCells }));
  assert.equal(start.state, "running");
  assert.equal(start.report, `artifacts/capture-sets/${start.argv[2]}/capture-set.json`);
  assert.deepEqual(admissions, ["apex_job:capture_set"]);
  const head = `apex://job-evidence/${start.jobId}`;
  const captureUri = (id) => `${head}/capture/${id}`;
  assert.equal(readJobEvidence(captureUri("bay")), null);
  const planRetry = () => body(handlers.apex_job_status({ jobId: start.jobId, detail: "retry" })).retryPlan;
  const evidenceIndex = () => handlers.apex_job_status({ jobId: start.jobId, detail: "evidence_index" });
  assert.equal(planRetry().reason, "job-active");
  assert.equal(body(evidenceIndex()).error, "job_evidence_unavailable");
  const reply = await handlers.apex_job_status({ jobId: start.jobId, wait: 5 });
  assert.equal(body(reply).state, "failed");
  assert.equal(body(reply).out.state, "partial");
  assert.equal(released.n, 1);
  const open = fs.openSync;
  let pngOpens = 0;
  const trackingOpens = t.mock.method(fs, "openSync", (file, ...options) => {
    if (typeof file === "string" && file.endsWith(".png")) pngOpens++;
    return open(file, ...options);
  });
  const indexResult = evidenceIndex();
  const index = body(indexResult).evidenceIndex;
  assert.equal(pngOpens, 0);
  assert.deepEqual(indexResult.content.map(({ type }) => type), ["text"]);
  assert.equal(index.receiptOnly, true);
  assert.deepEqual(index.cells.map(({ cellId, status }) => [cellId, status]), mixedCaptureCells.map(({ id }) =>
    [id, id === "settings" ? "failed" : "verified"]));
  assert.equal(index.cells.find(({ cellId }) => cellId === "settings").read, undefined);
  const bay = index.cells.find(({ cellId }) => cellId === "bay");
  assert.deepEqual([bay.uri, bay.width, bay.height, bay.bytes], [captureUri("bay"), 1280, 720, png.length]);
  const version = `sha256:${createHash("sha256").update(png).digest("hex")}`;
  assert.deepEqual(bay.read, { jobId: start.jobId, evidence: { role: "capture", cellId: "bay", version } });
  assert.equal(body(handlers.apex_job_status(bay.read)).evidence.version, version);
  assert.equal(pngOpens, 1);
  assert.equal(bay.pinnedUri, `${bay.uri}?version=${version}`);
  assert.deepEqual(readJobEvidence(bay.pinnedUri), { uri: bay.pinnedUri, mimeType: "image/png", blob: png.toString("base64") });
  assert.equal(pngOpens, 2);
  trackingOpens.mock.restore();

  assert.deepEqual(reply.content.filter((item) => item.type === "resource_link").map(({ uri }) => uri),
    [`${head}/report`, captureUri("title"), captureUri("bay")]);
  const resource = readJobEvidence(`${head}/report`);
  assert.equal(JSON.parse(resource.text).state, "partial");
  const statusPage = (evidence) => body(handlers.apex_job_status({ jobId: start.jobId, evidence }));
  const page = statusPage({ role: "report" });
  assert.equal(Buffer.from(page.evidence.data, "base64").toString(), resource.text);

  const image = readJobEvidence(captureUri("bay"));
  assert.equal(image.mimeType, "image/png");
  assert.deepEqual(Buffer.from(image.blob, "base64"), png);
  for (const id of ["settings", "helmet", "../bay", "bay?q=1", "bay/"]) assert.equal(readJobEvidence(captureUri(id)), null);
  assert.equal(readJobEvidence(`${head}/report/bay`), null);
  assert.equal(statusPage({ role: "capture" }).error, "bad_args");
  assert.equal(statusPage({ role: "report", cellId: "bay" }).error, "bad_args");
  assert.equal(statusPage({ role: "capture", cellId: "settings" }).error, "job_evidence_unavailable");
  assert.equal(statusPage({ role: "capture", cellId: "bay", offset: 1 }).error, "bad_args");

  const resolved = resolveJobEvidence(start.jobId, "capture", "bay");
  assert.equal(resolved.uri, captureUri("bay"));
  assert.equal(Object.hasOwn(resolved, "file"), false);
  assert.equal(resolved.requested.team, "ferrari");
  assert.deepEqual(resolved.observed, { team: "ferrari", backend: "webgl2", cameraPose: { az: 1.2, active: true, pan: [0, 1] } });
  const first = statusPage({ role: "capture", cellId: "bay", limit: 19 }).evidence;
  assert.deepEqual([first.cellId, first.width, first.height], ["bay", 1280, 720]);
  assert.equal(first.version, `sha256:${createHash("sha256").update(png).digest("hex")}`);
  const last = statusPage({ role: "capture", cellId: "bay", offset: first.nextOffset, version: first.version, limit: 16384 }).evidence;
  assert.equal(last.nextOffset, null);
  assert.deepEqual(Buffer.concat([first, last].map(({ data }) => Buffer.from(data, "base64"))), png);

  const { retry, preserved } = planRetry();
  assert.equal(retry.tool, "apex_capture_set");
  assert.deepEqual(retry.args.cells, [mixedCaptureCells[1]]);
  assert.equal(retry.args.backend, "webgl2");
  const saved = preserved.find(({ id }) => id === "bay").evidence;
  assert.equal(saved.uri, first.uri);
  assert.equal(saved.version, first.version);
  assert.equal(preserved.find(({ id }) => id === "helmet").evidenceUnavailable, true);
  assert.deepEqual(admissions, ["apex_job:capture_set"], "retry planning never starts a job");
  const source = { jobId: start.jobId, role: "capture", cellId: "bay", version: first.version };
  const pack = body(await handlers.apex_evidence_pack({ sources: [source], contactSheet: false }));
  assert.equal(pack.entries[0].uri, first.uri);
  assert.equal(pack.entries[0].pinnedUri, bay.pinnedUri);
  assert.deepEqual(pack.entries[0].read.arguments, { jobId: start.jobId, evidence: { role: "capture", cellId: "bay", version: first.version } });

  const reportPath = path.join(dir, start.report);
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  const modifiedPath = path.join(dir, report.cells.find((cell) => cell.id === "bay").evidence.path);
  fs.writeFileSync(modifiedPath, small);
  assert.deepEqual(body(evidenceIndex()).evidenceIndex, index, "the receipt is still available after on-disk drift");
  assert.equal(body(handlers.apex_job_status(bay.read)).error, "job_evidence_changed");
  assert.equal(readJobEvidence(captureUri("bay")), null);
  assert.equal(readJobEvidence(bay.pinnedUri), null);
  assert.equal(statusPage({ role: "capture", cellId: "bay", offset: first.nextOffset, version: first.version }).error, "job_evidence_changed");
  fs.rmSync(modifiedPath);
  fs.symlinkSync(path.join(dir, report.cells[0].evidence.path), modifiedPath);
  assert.equal(resolveJobEvidence(start.jobId, "capture", "bay"), null, "another cell's exact bytes cannot substitute for this file");
  report.cells[0].evidence.observed.team = "tampered";
  fs.writeFileSync(reportPath, JSON.stringify(report));
  assert.equal(readJobEvidence(captureUri("title")), null, "report and durable job result must agree");
  assert.deepEqual([body(evidenceIndex()).error, planRetry()], [
    "job_evidence_unavailable", { retry: null, preserved: [], reason: "report-inconsistent" },
  ]);
});

test("cancelled capture sets retain canonical evidence independently of retry cleanup", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const { planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { runCaptureSet } = await import("../../tools/shot/capture-set.mjs");
  const { default: sharp } = await import("sharp");
  const root = mkTmpDir("capture-cancelled-evidence-");
  const pid = 2147483647;
  const child = Object.assign(new EventEmitter(), { pid, unref() {} });
  const { ctx } = extrasCtx({ ROOT: root, splitOut, spawnJob: () => child });
  const { handlers } = createExtras(ctx);
  const body = (response) => JSON.parse(response.content[0].text);
  const start = body(handlers.apex_capture_set({ cells: mixedCaptureCells.slice(0, 2) }));
  const plan = planCaptureSet(JSON.parse(start.argv[3]));
  const png = await sharp({ create: { width: 1280, height: 720, channels: 3, background: "#137704" } }).png().toBuffer();
  const sha256 = createHash("sha256").update(png).digest("hex");
  const result = await runCaptureSet(root, start.argv[2], plan, {
    async runCell(_, dir) {
      if (path.basename(dir) === "settings") return { error: "cell_timeout", cleanupComplete: true };
      fs.writeFileSync(path.join(dir, "shot.png"), png);
      return {};
    },
    async verify(base, dir) {
      return { path: path.relative(base, path.join(dir, "shot.png")), width: 1280, height: 720, bytes: png.length, sha256 };
    },
  });
  assert.equal(result.state, "partial");
  const log = path.join(root, start.log);
  const savedOutput = JSON.stringify(result) + "\n";
  fs.writeFileSync(log, savedOutput);
  child.emit("exit", 1);

  const manifestPath = log.replace(/\.log$/, ".json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath));
  const birth = "proc:12345678-1234-1234-1234-123456789012:1";
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, birth }));
  const cancelPath = log.replace(/\.log$/, ".cancelled");
  const markCancelled = (cleanup) => fs.writeFileSync(cancelPath, JSON.stringify({
    state: "cancelled", ended: Date.now(), exit: 1, cleanup,
  }));
  const provenCleanup = { complete: true, pids: [pid], identities: [{ pid, birth }] };
  markCancelled(provenCleanup);

  const { handlers: reopened, readJobEvidence } = createExtras(ctx);
  const request = (args) => reopened.apex_job_status({ jobId: start.jobId, ...args });
  const read = (evidence) => body(request({ evidence }));
  const retryPlan = () => body(request({ detail: "retry" })).retryPlan;
  const progress = () => body(request({ detail: "capture_progress" })).captureProgress;
  assert.equal(body(request()).state, "cancelled");
  const { retry, preserved } = retryPlan();
  assert.equal(retry.args.cells[0].id, "settings");
  const [saved] = preserved;
  const version = `sha256:${sha256}`;
  const { role, cellId } = saved.evidence;
  const terminalRead = { role, cellId, version: saved.evidence.version, limit: 16384 };
  const terminalPage = read(terminalRead);
  assert.equal(terminalPage.ok, true, JSON.stringify(terminalPage));
  const page = terminalPage.evidence;
  const resource = readJobEvidence(saved.evidence.pinnedUri);
  const checkpointRead = progress().cells[0].read.evidence;
  const checkpoint = read({ ...checkpointRead, limit: 16384 }).evidence;
  const index = body(request({ detail: "evidence_index" })).evidenceIndex;
  assert.deepEqual(index.cells[0].read.evidence, { role: "capture", cellId: "title", version });
  assert.equal(page.version, version);
  assert.equal(checkpoint.version, version);
  assert.equal(checkpoint.checkpoint, true);
  assert.equal(createHash("sha256").update(Buffer.from(page.data, "base64")).digest("hex"), sha256);
  assert.equal(resource.blob, page.data);
  assert.equal(checkpoint.data, page.data);
  assert.equal(read({ ...checkpointRead, version: undefined }).error, "bad_args");
  assert.deepEqual(request().content.filter(({ type }) => type === "resource_link").map(({ uri }) => uri),
    [`apex://job-evidence/${start.jobId}/report`, saved.evidence.uri]);

  markCancelled({ complete: false, pids: [pid, process.pid], identities: [{ pid, birth }] });
  const blocked = retryPlan();
  assert.deepEqual([blocked.retry, blocked.reason], [null, "cleanup-pending"]);
  assert.equal(blocked.preserved[0].evidence.pinnedUri, saved.evidence.pinnedUri);
  assert.equal(read(terminalRead).evidence.version, version);
  markCancelled(provenCleanup);

  const reportPath = path.join(root, start.report);
  const report = fs.readFileSync(reportPath, "utf8");
  fs.rmSync(reportPath);
  assert.equal(readJobEvidence(saved.evidence.uri), null);
  assert.deepEqual(retryPlan(), { retry: null, preserved: [], reason: "report-inconsistent" });
  const wrongRecipe = { ...result.recipe, digest: `sha256:${"f".repeat(64)}` };
  fs.writeFileSync(reportPath, JSON.stringify({ ...JSON.parse(report), recipe: wrongRecipe }));
  fs.writeFileSync(log, JSON.stringify({ ...result, recipe: wrongRecipe }) + "\n");
  assert.equal(readJobEvidence(saved.evidence.uri), null, "the retained recipe must match the original job");
  fs.writeFileSync(reportPath, report);
  fs.writeFileSync(log, "");
  assert.equal(retryPlan().reason, "report-not-terminal");
  assert.equal(readJobEvidence(saved.evidence.uri), null);
  assert.equal(read(checkpointRead).evidence.version, version);
  fs.writeFileSync(log, savedOutput);

  const image = path.join(root, result.cells[0].evidence.path);
  fs.writeFileSync(image, await sharp(png).resize(16, 9).png().toBuffer());
  assert.equal(read(terminalRead).error, "job_evidence_changed");
  assert.equal(read(checkpointRead).error, "job_evidence_changed");
  assert.equal(readJobEvidence(saved.evidence.uri), null);
  assert.deepEqual(retryPlan().preserved, [{ id: "title", evidenceUnavailable: true }]);
});

test("capture checkpoints retain versioned cell reads after a worker exits before terminal stdout", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { runCaptureSet } = await import("../../tools/shot/capture-set.mjs");
  const { default: sharp } = await import("sharp");
  const root = mkTmpDir("capture-checkpoint-");
  const child = Object.assign(new EventEmitter(), { pid: process.pid, unref() {} });
  const { ctx } = extrasCtx({ ROOT: root, spawnJob: () => child });
  const { handlers } = createExtras(ctx);
  const body = (result) => JSON.parse(result.content[0].text);
  const start = body(handlers.apex_capture_set({ cells: mixedCaptureCells.slice(0, 2) }));
  const plan = planCaptureSet(JSON.parse(start.argv[3]));
  const report = path.join(root, start.report);
  const image = "shot.png";
  const png = await sharp({ create: { width: 1280, height: 720, channels: 3, background: "#137704" } }).png().toBuffer();
  const paused = Promise.withResolvers(), resume = Promise.withResolvers();
  const worker = runCaptureSet(root, start.argv[2], plan, {
    async runCell(_, dir) {
      if (path.basename(dir) === "settings") { paused.resolve(); await resume.promise; }
      fs.writeFileSync(path.join(dir, image), png);
      return {};
    },
    async verify(base, dir) {
      return { path: path.relative(base, path.join(dir, image)), width: 1280, height: 720, bytes: png.length,
        sha256: createHash("sha256").update(png).digest("hex") };
    },
  });
  const { handlers: reopened, readJobEvidence } = createExtras(ctx);
  const status = (args) => body(reopened.apex_job_status({ jobId: start.jobId, ...args }));
  const progress = () => status({ detail: "capture_progress" });
  try {
    await Promise.race([paused.promise, worker.then(() => assert.fail("worker never reached the second cell"))]);
    const open = fs.openSync;
    let pngOpens = 0;
    const tracker = t.mock.method(fs, "openSync", (file, ...options) => {
      if (typeof file === "string" && file.endsWith(".png")) pngOpens++;
      return open(file, ...options);
    });
    try {
      const working = progress();
      assert.equal(working.state, "running");
      assert.equal(working.captureProgress.source, "checkpoint");
      assert.equal(working.captureProgress.recipeDigest, start.recipe.digest);
      const [ready, active] = working.captureProgress.cells;
      assert.deepEqual([ready.cellId, ready.status, ready.width, ready.height], ["title", "verified", 1280, 720]);
      assert.deepEqual(active, { cellId: "settings", status: "capturing" });
      assert.equal(pngOpens, 0, "checkpoint status does not open PNGs");
      assert.equal(status({ detail: "evidence_index" }).error, "job_evidence_unavailable");

      child.emit("exit", null, "SIGTERM");
      const after = progress();
      assert.equal(after.state, "failed");
      assert.deepEqual(after.captureProgress, working.captureProgress, "the last checkpoint survives a reopen and premature exit");
      assert.equal(after.cleanupVerified, undefined);
      assert.equal(status({ detail: "retry" }).retryPlan.reason, "report-not-terminal");
      assert.equal(readJobEvidence(`apex://job-evidence/${start.jobId}/capture/title`), null);
      assert.equal(status({ evidence: { role: "capture", cellId: "title", checkpoint: true } }).error, "bad_args");
      const evidence = (overrides) => body(reopened.apex_job_status({
        ...ready.read, evidence: { ...ready.read.evidence, ...overrides },
      }));
      const page = evidence({ limit: 16384 }).evidence;
      assert.deepEqual(Buffer.from(page.data, "base64"), png);
      assert.equal(page.checkpoint, true);
      assert.equal(page.version, ready.read.evidence.version);
      assert.equal(evidence({ version: `sha256:${"0".repeat(64)}` }).error, "job_evidence_changed");

      const checkpoint = JSON.parse(fs.readFileSync(report));
      const saved = JSON.stringify(checkpoint);
      const file = path.join(root, checkpoint.cells[0].evidence.path);
      fs.writeFileSync(file, Buffer.from("changed"));
      assert.equal(evidence().error, "job_evidence_changed");
      fs.writeFileSync(file, png);
      for (const corrupt of [
        { ...checkpoint, report: checkpoint.report.replace(start.argv[2], randomUUID()) },
        { ...checkpoint, recipe: { ...checkpoint.recipe, digest: `sha256:${"1".repeat(64)}` } },
        { ...checkpoint, cells: [...checkpoint.cells].reverse() },
        { ...checkpoint, padding: "x".repeat(64 * 1024) },
      ]) {
        fs.writeFileSync(report, JSON.stringify(corrupt));
        assert.equal(progress().error, "job_evidence_unavailable");
        assert.equal(evidence().error, "job_evidence_unavailable");
      }
      fs.writeFileSync(report, saved);
      assert.equal(evidence().evidence.version, page.version);
    } finally { tracker.mock.restore(); }
  } finally {
    resume.resolve();
    await worker;
  }
});

test("capture-set garage evidence distinguishes requested frame from live team and pose", async (t) => {
  const { default: sharp } = await import("sharp");
  const { planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { verifyCellEvidence } = await import("../../tools/shot/capture-set.mjs");
  const dir = mkTmpDir("capture-set-garage-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plan = planCaptureSet({ cells: [mixedCaptureCells[2]] });
  const cell = plan.cells[0];
  const shot = {
    team: "ferrari", cam: "bay", png: "bay.png", spread: 52,
    renderer: { backend: "webgl2", api: "webgl2", contextLost: false, gpuErrors: 0 },
    observedTeam: "mclaren", cameraPose: {
      active: true, az: 2.136, el: 0.26, configuredDistance: 9.2, effectiveDistance: 11.5, pan: [0, 0],
    },
  };
  const put = () => fs.writeFileSync(path.join(dir, "ferrari-angles.json"), JSON.stringify({
    shots: [shot], browserEvidence: { actual: { renderer: "ANGLE SwiftShader" } },
  }));
  put();
  await assert.rejects(verifyCellEvidence(dir, dir, cell, plan), /live camera pose/);
  shot.observedTeam = "ferrari";
  shot.cameraPose.active = false;
  put();
  await assert.rejects(verifyCellEvidence(dir, dir, cell, plan), /live camera pose/);
  shot.cameraPose.active = true;
  put();
  const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="white"/><rect width="640" height="720" fill="black"/></svg>');
  await sharp(image).png().toFile(path.join(dir, shot.png));
  const { observed } = await verifyCellEvidence(dir, dir, cell, plan);
  assert.equal(observed.team, "ferrari");
  assert.equal(observed.requestedFrame, "bay");
  assert.equal(observed.frameIdentityVerified, false);
  assert.equal(observed.cameraPose.effectiveDistance, 11.5);
  assert.equal(observed.cameraPose.configuredDistance, 9.2);
});

const argv = ["node", "/checkout/tools/shot/capture-job.mjs", "360", "bahrain", "0.2", "park", "/capture.png",
  "--backend", "webgl2", "--gpu", "swiftshader", "--width", "1280", "--height", "720"];

test("job diagnosis keeps a failure phase even after shutdown begins", () => {
  const stderr = "[capture-phase] race-entry\n[capture-failure] race-entry\n[capture-phase] shutdown";
  const view = { kind: "capture_shot", state: "failed", exit: 124, argv, cleanupPending: true,
    out: { error: "capture_timeout", cleanupComplete: false, remainingProcesses: 2 } };
  assert.deepEqual(describeJobDiagnosis(view, stderr), {
    phase: "race-entry", failure: { code: "capture_timeout", exit: 124 },
    cleanup: { pending: true, complete: false, remainingProcesses: 2 },
    requested: { track: "bahrain", fraction: 0.2, placement: "park", timeoutS: 360,
      backend: "webgl2", gpu: "swiftshader", width: 1280, height: 720 },
  });
});

test("job diagnosis distinguishes requested placement from observed race camera", () => {
  const view = { kind: "capture_shot", state: "done", exit: 0, argv,
    out: { ok: true, track: "bahrain", fraction: 0.2, backend: "webgl2", gpu: "ANGLE (SwiftShader)",
      camera: "helmet", width: 1280, height: 720 } };
  const detail = describeJobDiagnosis(view, "[capture-phase] shutdown");
  assert.equal(detail.failure, null);
  assert.equal(detail.requested.placement, "park");
  assert.equal(detail.observed.camera, "helmet");
  assert.equal(detail.observed.renderer, "ANGLE (SwiftShader)");
  assert.equal(detail.cleanup.complete, null);
});

test("job diagnosis reconciles a stale producer result with the current lease", () => {
  const view = { kind: "capture_shot", state: "failed", argv, cleanupVerified: true,
    out: { cleanupComplete: false, remainingProcesses: 2 } };
  assert.deepEqual(describeJobDiagnosis(view, "").cleanup, { pending: false, complete: true, remainingProcesses: 0 });
  assert.deepEqual(view.out, { cleanupComplete: false, remainingProcesses: 2 });
  const stale = { ...view, cleanupVerified: false, out: { cleanupComplete: true, remainingProcesses: 0 } };
  assert.deepEqual(describeJobDiagnosis({ ...stale, cleanupPending: true }, "").cleanup,
    { pending: true, complete: false, remainingProcesses: null });
  assert.deepEqual(describeJobDiagnosis(stale, "").cleanup, { pending: false, complete: true, remainingProcesses: 0 });
});

test("a running job has no inferred failure or verified renderer", () => {
  const detail = describeJobDiagnosis({ kind: "capture_shot", state: "running", argv }, "[capture-phase] present");
  assert.equal(detail.phase, "present");
  assert.equal(detail.failure, null);
  assert.equal(detail.observed, undefined);
});

// #8563 row 3: a failed running-state manifest publish removed the manifest but left the empty .log/.err behind.
test("a failed running-manifest publish removes the job's log and stderr and releases the lock", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-publish-fail-test-"));
  t.after(() => fs.rmSync(fake, { recursive: true, force: true }));
  const dir = path.join(fake, "artifacts/logs/apex-jobs");
  const child = Object.assign(new EventEmitter(), { pid: 2147483647, unref() {}, stdin: { on() {}, end() {} } });
  // Inject the publish failure: a directory where the manifest goes makes its atomic rename fail.
  const spawnJob = () => {
    const manifest = fs.readdirSync(dir).find((f) => f.endsWith(".json") && fs.statSync(path.join(dir, f)).isFile());
    fs.rmSync(path.join(dir, manifest)); fs.mkdirSync(path.join(dir, manifest, "blocker"), { recursive: true });
    return child;
  };
  // float_all holds no browser lock; survey_track does, and the failed start must release it exactly once.
  for (const [args, locks] of [[{ kind: "float_all" }, 0], [{ kind: "survey_track", track: "monza" }, 1]]) {
    const { ctx, released } = extrasCtx({ ROOT: fake, spawnJob });
    const { handlers } = createExtras(ctx);
    const r = JSON.parse(handlers.apex_job_start(args).content[0].text);
    assert.equal(r.error, "job_spawn_failed", JSON.stringify(r));
    const left = fs.readdirSync(dir).filter((f) => /\.(log|err)$/.test(f));
    assert.deepEqual(left, [], `${args.kind}: no orphan .log/.err under artifacts/logs/apex-jobs/`);
    assert.equal(released.n, locks, `${args.kind}: browser lock released ${locks} time(s)`);
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  }
});

// #8563 row 3: a capture lease transfer that throws must reach the same cleanup (the catch once called the
// shadowed local `log`, a path string, and the TypeError escaped before cleanupPrelaunch ran).
test("a capture_shot whose lease transfer throws removes its log and stderr and releases the lock once", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { lockPayload, writeLock } = await import("../../tools/mcp/job-admission.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-lease-fail-test-"));
  t.after(() => fs.rmSync(fake, { recursive: true, force: true }));
  const dir = path.join(fake, "artifacts/logs/apex-jobs");
  const lock = path.join(fake, "capture.lock");
  const child = Object.assign(new EventEmitter(), { pid: process.pid, unref() {}, stdin: { on() {}, end() {} } });
  const logged = [];
  const { ctx, released } = extrasCtx({ ROOT: fake, spawnJob: () => child, captureLockPath: () => lock,
    acquireLock: (tool) => writeLock(lock, lockPayload(tool)), log: (line) => logged.push(line),
    bindCaptureLease: () => { throw new Error("lease rename failed"); } });
  const r = JSON.parse(createExtras(ctx).handlers.apex_job_start({ kind: "capture_shot", track: "monza" }).content[0].text);
  assert.equal(r.error, "job_spawn_failed", JSON.stringify(r));
  assert.deepEqual(fs.readdirSync(dir).filter((f) => /\.(log|err|json)$/.test(f)), [], "no orphan job files");
  assert.equal(released.n, 1, "browser lock released once");
  assert.ok(logged.some((l) => l.includes("capture lease publication failed: lease rename failed")), logged.join("\n"));
});

test("capture request receipts recover one reserved launch across independent owners", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { captureRequestFiles, processBirth, takeJobAdmission } = await import("../../tools/mcp/job-admission.mjs");
  const dir = mkTmpDir("capture-requests-");
  const originalListeners = new Set(process.listeners("exit"));
  t.after(() => {
    for (const listener of process.listeners("exit")) if (!originalListeners.has(listener)) process.off("exit", listener);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const jobDir = path.join(dir, "artifacts/logs/apex-jobs");
  const revision = "a".repeat(40);
  const requestId = "capture-request-public-1234";
  const shotRequestId = "capture-shot-request-5678";
  const intendedPlan = { requestId, cells: [{ id: "private-cell", surface: "race" }] };
  const read = (reply) => JSON.parse(reply.content[0].text);
  const createOwner = (options) => createExtras(extrasCtx({ ROOT: dir, captureRequestRevision: () => revision, ...options }).ctx).handlers;
  const peer = createOwner({ acquireLock: () => assert.fail("recovery must skip browser admission"),
    spawnJob: () => assert.fail("recovery must skip spawn") });
  const gates = [], launched = [];
  let lookupDuringSpawn, replayDuringSpawn;
  const owner = createOwner({ spawnJob: (_cmd, args) => {
    if (!launched.length) {
      lookupDuringSpawn = read(peer.apex_job_status({ requestId }));
      replayDuringSpawn = read(peer.apex_capture_set(intendedPlan));
    }
    const stdin = Object.assign(new EventEmitter(), { end: value => gates.push(value) });
    const child = Object.assign(new EventEmitter(), { pid: 2147483647, stdin, unref() {} });
    launched.push({ args, child });
    return child;
  } });

  const started = read(owner.apex_capture_set(intendedPlan));
  assert.equal(started.requestState, "launch_committed");
  assert.equal(lookupDuringSpawn.requestState, "pending");
  assert.equal(lookupDuringSpawn.jobId, started.jobId);
  assert.equal(replayDuringSpawn.jobId, started.jobId);
  assert.equal(replayDuringSpawn.report, started.report);
  assert.equal(read(peer.apex_job_status({ requestId })).jobId, started.jobId);
  assert.equal(read(peer.apex_job_status({ requestId, wait: 1 })).error, "bad_args");
  const release = takeJobAdmission(path.join(jobDir, ".admission"), { pid: process.pid, birth: processBirth(process.pid) }, processBirth);
  try {
    const same = read(peer.apex_capture_set({ ...started.recipe.args, requestId }));
    assert.equal(same.reused, true);
    assert.equal(same.jobId, started.jobId);
    assert.equal(same.report, started.report);
    assert.equal(Object.hasOwn(same, "recipe"), false);
    assert.equal(read(peer.apex_capture_set({ ...intendedPlan, seed: 2 })).error, "job_request_conflict");
  } finally { release(); }
  const occupied = [jid("float_all", 981), jid("verify_all", 982)];
  for (const id of occupied) {
    fs.writeFileSync(path.join(jobDir, `${id}.json`), JSON.stringify({ id, kind: id.split("-")[0], state: "starting",
      owner: { pid: process.pid, birth: processBirth(process.pid) }, started: Date.now() }));
  }
  assert.equal(read(peer.apex_capture_set({ ...intendedPlan, requestId: "new-capture-when-busy" })).error, "jobs_busy");
  assert.equal(read(peer.apex_capture_set(intendedPlan)).jobId, started.jobId);
  for (const id of occupied) fs.rmSync(path.join(jobDir, `${id}.json`));
  const otherRevision = createOwner({ captureRequestRevision: () => "b".repeat(40) });
  assert.equal(read(otherRevision.apex_capture_set(intendedPlan)).error, "job_request_conflict");
  assert.equal(read(otherRevision.apex_job_status({ requestId })).jobId, started.jobId);

  const { reservation, outcome } = captureRequestFiles(jobDir, requestId);
  assert.deepEqual(JSON.parse(fs.readFileSync(reservation, "utf8")), {
    version: 1, jobId: started.jobId, kind: "capture_set", revision, report: started.report,
    inputDigest: captureIdentity({ kind: "capture_set", inputs: started.recipe.args }),
  });
  fs.rmSync(outcome); // Simulate an interrupted sender that never published the gate outcome.
  fs.rmSync(path.join(jobDir, `${started.jobId}.json`)); // Retained receipts are independent of job history.
  const restarted = createOwner({ spawnJob: () => assert.fail("pending receipts must prevent a restart from launching again") });
  assert.equal(read(restarted.apex_capture_set(intendedPlan)).requestState, "pending");
  assert.equal(read(restarted.apex_job_status({ requestId })).jobId, started.jobId);
  launched[0].child.emit("exit", 0, null);

  const shot = read(owner.apex_job_start({ requestId: shotRequestId, kind: "capture_shot", track: "monza" }));
  const sameShot = read(peer.apex_job_start({ requestId: shotRequestId, kind: "capture_shot", track: "monza", frac: 0.2, view: "park" }));
  assert.equal(shot.jobId, sameShot.jobId);
  assert.equal(read(peer.apex_job_start({ requestId: shotRequestId, kind: "capture_shot", track: "monza", raceCamera: "helmet" })).error, "job_request_conflict");
  assert.equal(read(peer.apex_job_start({ requestId: shotRequestId, kind: "capture_shot", track: "monza", frac: 0.3 })).error, "job_request_conflict");
  assert.equal(read(peer.apex_job_start({ requestId, kind: "capture_shot", track: "monza" })).error, "job_request_conflict");
  assert.deepEqual(gates, ["go\n", "go\n"]);
  assert.equal(launched[0].args.includes(requestId), false);
  assert.equal(launched[1].args.includes(shotRequestId), false);
  launched[1].child.emit("exit", 0, null);

  const failedId = "capture-spawn-failed-fixture";
  const failedOwner = createOwner({ spawnJob: () => { throw Error("sensitive fixture launch path"); } });
  const failed = read(failedOwner.apex_capture_set({ ...intendedPlan, requestId: failedId }));
  assert.equal(failed.error, "job_spawn_failed");
  assert.equal(failed.requestState, "not_started");
  assert.equal(JSON.stringify(failed).includes("sensitive fixture"), false);
  assert.equal(read(peer.apex_job_status({ requestId: failedId })).jobId, failed.jobId);
  assert.equal(read(peer.apex_capture_set({ ...intendedPlan, requestId: failedId })).error, "job_request_not_started");
  fs.writeFileSync(captureRequestFiles(jobDir, failedId).reservation, "{\"version\":1");
  assert.equal(read(peer.apex_capture_set({ ...intendedPlan, requestId: failedId })).error, "job_request_receipt_unavailable");
});

test("capture request recovery requires durable gate or exact terminal producer proof", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { captureRequestFiles } = await import("../../tools/mcp/job-admission.mjs");
  const { default: sharp } = await import("sharp");
  const dir = mkTmpDir("capture-request-proof-");
  const listeners = new Set(process.listeners("exit"));
  t.after(() => {
    for (const listener of process.listeners("exit")) if (!listeners.has(listener)) process.off("exit", listener);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const jobDir = path.join(dir, "artifacts/logs/apex-jobs");
  const worker = path.join(dir, "tools/shot/capture-job.mjs");
  const png = await sharp({ create: { width: 16, height: 9, channels: 3, background: "#137704" } }).png().toBuffer();
  fs.mkdirSync(path.dirname(worker), { recursive: true });
  fs.writeFileSync(worker, `
    import fs from "node:fs";
    import path from "node:path";
    const output = process.argv[6];
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, Buffer.from(${JSON.stringify(png.toString("base64"))}, "base64"));
    console.log(JSON.stringify({ ok: true, artifact: path.relative(process.cwd(), output) }));
  `);
  const body = (result) => JSON.parse(result.content[0].text);
  const args = (requestId) => ({ kind: "capture_shot", track: "monza", requestId });
  const base = { ROOT: dir, captureRequestRevision: () => "a".repeat(40),
    splitOut: (line) => ({ out: line.trim() && JSON.parse(line), rest: "" }) };
  const peer = createExtras(extrasCtx({ ...base, spawnJob: () => assert.fail("request replay launched a duplicate") }).ctx).handlers;
  const status = (requestId) => body(peer.apex_job_status({ requestId }));
  let launches = 0;
  for (const scenario of ["worker-gate", "pre-go-abort", "legacy-success"]) {
    const requestId = `capture-proof-${scenario}`;
    const files = captureRequestFiles(jobDir, requestId);
    let exit, beforeGate;
    const owner = createExtras(extrasCtx({ ...base, spawnJob: (command, argv, options) => {
      launches++;
      const child = spawn(command, argv, options);
      child.unref = () => {};
      exit = new Promise((resolve, reject) => {
        child.once("exit", resolve);
        child.once("error", reject);
      });
      const end = child.stdin.end.bind(child.stdin);
      child.stdin.end = (go) => {
        beforeGate = status(requestId);
        return end(scenario === "pre-go-abort" ? undefined : go);
      };
      return child;
    } }).ctx).handlers;
    const original = body(owner.apex_job_start(args(requestId)));
    assert.equal(beforeGate.requestState, "pending");
    assert.equal(beforeGate.jobId, original.jobId);
    assert.equal(await exit, scenario === "pre-go-abort" ? 125 : 0);
    fs.rmSync(files.outcome);
    const manifest = path.join(jobDir, `${original.jobId}.json`);
    if (scenario === "legacy-success") {
      fs.rmSync(files.gate, { force: true });
      const { argv } = JSON.parse(fs.readFileSync(manifest, "utf8"));
      const artifact = path.resolve(dir, argv[6]);
      fs.renameSync(artifact, `${artifact}.hidden`);
      assert.equal(status(requestId).requestState, "pending", "exit zero without the producer artifact proves nothing");
      fs.renameSync(`${artifact}.hidden`, artifact);
    } else {
      fs.rmSync(manifest);
    }
    const wanted = scenario === "pre-go-abort" ? "not_started" : "launch_committed";
    assert.equal(status(requestId).requestState, wanted, scenario);
    const replay = body(peer.apex_job_start(args(requestId)));
    assert.equal(replay.jobId, original.jobId);
    assert.equal(replay.requestState, wanted);
    assert.equal(replay.reused ?? replay.error, scenario === "pre-go-abort" ? "job_request_not_started" : true);
    assert.equal(body(peer.apex_job_start({ ...args(requestId), frac: 0.8 })).error, "job_request_conflict");
    if (scenario === "legacy-success") {
      fs.rmSync(manifest);
      assert.equal(status(requestId).requestState, "launch_committed", "the reconciled outcome survives job-history removal");
    }
  }
  assert.equal(launches, 3);
});

test("capture request IDs are discoverable and dry-run calls reserve no receipt", () => {
  const names = ["apex_capture_set", "apex_job_start", "apex_job_status"];
  // #11184: apex_capture_set is a route behind apex_capture, published with includeRoutes.
  const listed = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result.tools;
  for (const name of names) {
    const info = listed.find((tool) => tool.name === name).inputSchema.properties.requestId;
    assert.equal(info.minLength, 16);
    assert.equal(info.maxLength, 96);
  }
  const requestId = randomUUID();
  const short = "short";
  const [{ body: set }, { body: shot }, { body: lookup }, { body: wrongKind }, { body: invalid }] = callTools([
    [names[0], { cells: mixedCaptureCells, requestId, dryRun: true }],
    [names[1], { kind: "capture_shot", track: "monza", requestId, dryRun: true }],
    [names[2], { requestId }],
    [names[1], { kind: "float_all", requestId, dryRun: true }],
    [names[2], { requestId: short }],
  ]);
  assert.equal(set.dryRun, true);
  assert.equal(shot.dryRun, true);
  assert.equal(Object.hasOwn(set.recipe.args, "requestId"), false);
  assert.equal(JSON.stringify(shot).includes(requestId), false);
  assert.deepEqual(lookup, { ok: true, requestState: "not_found" });
  assert.equal(wrongKind.error, "bad_args");
  assert.equal(invalid.error, "bad_args");
  assert.equal(JSON.stringify(invalid).includes(short), false);
});

test("a job status wait above the host cap returns at the cap with stillRunning", async (t) => {
  const { createExtras, JOB_STATUS_WAIT_MAX } = await import("../../tools/mcp/apex-extras.mjs");
  const fake = mkTmpDir("apex-job-wait-cap-");
  const jobId = jid("float_all", 10806);
  const prefix = `artifacts/logs/apex-jobs/${jobId}`;
  fs.mkdirSync(path.dirname(path.join(fake, `${prefix}.json`)), { recursive: true });
  fs.writeFileSync(path.join(fake, `${prefix}.json`), JSON.stringify({
    id: jobId, kind: "float_all", state: "running", pid: process.pid, exitReceipt: true, exit: null,
    started: Date.now(), log: `${prefix}.log`, stderr: `${prefix}.err`,
  }));
  const { handlers } = createExtras(extrasCtx({ ROOT: fake }).ctx);
  const read = (result) => JSON.parse(result.content[0].text);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const pending = handlers.apex_job_status({ jobId, wait: 120, detail: "summary" });
  t.mock.timers.tick((JOB_STATUS_WAIT_MAX - 1) * 1000);
  const early = await Promise.race([pending.then(() => "done"), Promise.resolve("waiting")]);
  assert.equal(early, "waiting", "the handler does not block for the rejected 120s ask");
  t.mock.timers.tick(1000);
  const capped = read(await pending);
  assert.equal(capped.state, "running");
  assert.equal(capped.stillRunning, true);
  assert.equal(typeof capped.waitedS, "number");
  assert.ok(capped.waitedS <= JOB_STATUS_WAIT_MAX);
});

test("a hud_mock cell shot resolves by cellId and packs without changing index or report", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const { default: sharp } = await import("sharp");
  const fake = mkTmpDir("apex-hud-mock-shot-");
  const out = "artifacts/hud-mock/run";
  const outDir = path.join(fake, out);
  fs.mkdirSync(outDir, { recursive: true });
  const phone = await sharp({ create: { width: 30, height: 20, channels: 3, background: "#263610" } }).png().toBuffer();
  const chase = await sharp({ create: { width: 30, height: 20, channels: 3, background: "#10263a" } }).png().toBuffer();
  const index = "# HUD index\n\nMeasure the chosen cell.\n";
  const report = JSON.stringify({ cells: ["phoneL", "chase-default"] });
  fs.writeFileSync(path.join(outDir, "phoneL.png"), phone);
  fs.writeFileSync(path.join(outDir, "chase-default.png"), chase);
  fs.writeFileSync(path.join(outDir, "index.md"), index);
  fs.writeFileSync(path.join(outDir, "report.json"), report);
  const jobId = jid("hud_mock", 10806);
  const base = `artifacts/logs/apex-jobs/${jobId}`;
  fs.mkdirSync(path.dirname(path.join(fake, `${base}.log`)), { recursive: true });
  const now = Date.now();
  const output = {
    ok: true, out, report: `${out}/report.json`, index: `${out}/index.md`,
    cells: [
      { id: "phoneL", shot: `${out}/phoneL.png` },
      { id: "chase-default", shot: `${out}/chase-default.png` },
    ],
  };
  fs.writeFileSync(path.join(fake, `${base}.log`), JSON.stringify(output));
  fs.writeFileSync(path.join(fake, `${base}.json`), JSON.stringify({
    id: jobId, kind: "hud_mock", state: "done", exit: 0, exitReceipt: true, started: now, ended: now,
    argv: [], log: `${base}.log`,
  }));
  const { handlers, resolveJobEvidence, readJobEvidence } = createExtras(extrasCtx({ ROOT: fake, splitOut }).ctx);
  const read = (result) => JSON.parse(result.content[0].text);
  const phoneShot = resolveJobEvidence(jobId, "shot", "phoneL");
  const chaseShot = resolveJobEvidence(jobId, "shot", "chase-default");
  assert.ok(phoneShot?.bytes.equals(phone));
  assert.ok(chaseShot?.bytes.equals(chase));
  assert.equal(resolveJobEvidence(jobId, "shot"), null);
  assert.equal(resolveJobEvidence(jobId, "shot", "missing"), null);
  assert.equal(resolveJobEvidence(jobId, "shot", ".."), null);
  assert.equal(resolveJobEvidence(jobId, "shot", "a/b"), null);
  assert.equal(resolveJobEvidence(jobId, "index", "phoneL"), null);
  assert.equal(resolveJobEvidence(jobId, "index").text, index);
  assert.equal(resolveJobEvidence(jobId, "report").text, report);
  const uri = `apex://job-evidence/${jobId}/shot/phoneL`;
  assert.deepEqual(readJobEvidence(uri), { uri, mimeType: "image/png", blob: phone.toString("base64") });
  const page = read(handlers.apex_job_status({ jobId, evidence: { role: "shot", cellId: "phoneL" } }));
  assert.equal(page.evidence.cellId, "phoneL");
  assert.deepEqual(Buffer.from(page.evidence.data, "base64"), phone);
  const detail = handlers.apex_job_status({ jobId });
  assert.ok(detail.content.some((item) => item.uri === uri));
  const packed = read(await handlers.apex_evidence_pack({
    sources: ["phoneL", "chase-default"].map(cellId => ({ jobId, role: "shot", cellId })), contactSheet: false,
  }));
  assert.equal(packed.ok, true, JSON.stringify(packed));
  assert.equal(packed.entries[0].status, "ready");
  assert.equal(packed.entries[0].cellId, "phoneL");
  assert.equal(packed.entries[0].role, "shot");
  const { createEvidenceCompare, EVIDENCE_COMPARE_SCHEMA } = await import("../../tools/mcp/apex-evidence-compare.mjs");
  const compare = createEvidenceCompare({ ...extrasCtx().ctx, resolveEvidence: resolveJobEvidence });
  const [before, after] = packed.entries.map(({ jobId, role, cellId, version }) => ({ jobId, role, cellId, version }));
  const result = read(await compare({ before, after }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.pixels, { changed: 600, total: 600, fraction: 1, format: "rgba8-srgb" });
  const schema = EVIDENCE_COMPARE_SCHEMA.properties.before.properties.cellId;
  assert.equal(new RegExp(schema.pattern).test(before.cellId), true);
  assert.equal(read(await compare({ before, after: { ...after, version: before.version } })).error, "job_evidence_changed");
  assert.equal(read(await compare({ before, after: { ...after, cellId: "bad/id" } })).error, "bad_args");
  const bare = read(await handlers.apex_evidence_pack({
    sources: [{ jobId, role: "shot" }], contactSheet: false,
  }));
  assert.equal(bare.entries[0].status, "missing");
  assert.equal(read(await handlers.apex_evidence_pack({
    sources: [{ jobId, role: "index", cellId: "phoneL" }], contactSheet: false,
  })).error, "bad_args");
});

// #11504 m2: a newer owner's lock moved aside by a reaper must survive a failed restore, and the result must not
// claim `restored` when the link did not happen.
test("reapStaleLock keeps a newer owner's lock bytes when the restore link fails", async () => {
  const { reapStaleLock } = await import("../../tools/mcp/job-admission.mjs");
  const dir = mkTmpDir("apex-reap-restore-");
  try {
    const lock = path.join(dir, "browser.lock");
    fs.writeFileSync(lock, JSON.stringify({ pid: 2147483000, since: "old", tool: "stale" }));
    const fresh = JSON.stringify({ pid: process.pid, since: "new", tool: "newer-owner" });
    // The judge reads the stale bytes, then a newer owner takes the name before the reaper moves it.
    const alive = () => { fs.rmSync(lock); fs.writeFileSync(lock, fresh); return false; };
    const eacces = () => { const e = new Error("EACCES: permission denied, link"); e.code = "EACCES"; throw e; };
    const r = reapStaleLock(lock, { alive, birthOf: () => null, link: eacces });
    assert.equal(r.reaped, false);
    assert.notEqual(r.restored, true, JSON.stringify(r));
    assert.equal(r.error, "EACCES");
    assert.equal(fs.readFileSync(r.aside, "utf8"), fresh, "the newer owner's lock bytes survive");

    // EEXIST: yet another owner holds the name, so the moved copy is superseded, not restored.
    fs.writeFileSync(lock, JSON.stringify({ pid: 2147483000, since: "old", tool: "stale" }));
    const eexist = () => { const e = new Error("EEXIST"); e.code = "EEXIST"; throw e; };
    const s = reapStaleLock(lock, { alive, birthOf: () => null, link: eexist });
    assert.equal(s.restored, false);
    assert.equal(s.superseded, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
