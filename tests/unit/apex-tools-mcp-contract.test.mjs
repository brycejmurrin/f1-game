// apex-tools-mcp-contract.test.mjs — apex-tools MCP (local CLI wrap): schema contracts, stdio envelopes, atomic claims and spawn plumbing.
// APEX_MCP_MOCK=1 / dryRun only — no Chromium, no network. One of eight files split from the
// original apex-tools-mcp.test.mjs (T1-16, #3043); shared fixtures: tests/helpers/apex-tools-mcp.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT, MCP, mkOutsideTemp, rpc, callCli, LOCK, jid, extrasCtx } from "../helpers/apex-tools-mcp.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { pngBytesProblem } from "../../tools/lib/track-shot-survey.mjs";
import { createEvidencePack, EVIDENCE_PACK_SCHEMA, verifyEvidenceBundle } from "../../tools/mcp/apex-evidence-pack.mjs";
import { completedGraphParity } from "../../tools/mcp/graph-parity-receipt.mjs";
import { captureSetRecipe, planCaptureSet } from "../../tools/mcp/capture-set-plan.mjs";
import { planCaptureSetRetry } from "../../tools/mcp/capture-set-retry.mjs";
// The full listing (CLI list-tools): every tool, every hint, every measured outputSchema (#11184).
const fullListing = () => {
  const r = spawnSync(process.execPath, [MCP, "list-tools"], { encoding: "utf8", cwd: ROOT });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

const retryCells = [
  { id: "title", surface: "menu", screen: "title" },
  { id: "helmet", surface: "race", track: "bahrain", fraction: 0.31, raceCamera: "helmet", visor: "smoke" },
  { id: "bay", surface: "garage", team: "mclaren", frame: "bay" },
  { id: "settings", surface: "menu", screen: "settings" },
  { id: "other", surface: "race", track: "bahrain", fraction: 0.92, raceCamera: "helmet", visor: "off" },
];
const retryPlan = planCaptureSet({ cells: retryCells, timeoutS: 380, seed: 25 });
const retainedImage = { path: "artifacts/capture-sets/673779dd-3b80-4b12-9bc1-0b763766ef69/title/title.png",
  width: 1280, height: 720, bytes: 503298, sha256: "a".repeat(64) };
const captureRetryReport = () => ({
  version: 1, state: "partial", ok: false, cleanupComplete: true, verified: 1, requested: 5,
  plan: structuredClone(retryPlan), recipe: captureSetRecipe(retryPlan),
  cells: [
    { ...retryPlan.cells[3], status: "skipped", error: "set_timeout" },
    { ...retryPlan.cells[0], status: "verified", evidence: structuredClone(retainedImage) },
    { ...retryPlan.cells[2], status: "failed", error: "cell_timeout", cleanupComplete: true },
    { ...retryPlan.cells[1], status: "failed", error: "cell_evidence_unverified" },
    { ...retryPlan.cells[4], status: "failed", error: "unrecognized_future_failure" },
  ],
});

test("capture-set retry planning keeps recipe order, explicit settings and verified evidence", () => {
  const report = captureRetryReport(), before = structuredClone(report);
  const plan = planCaptureSetRetry(report, { jobState: "failed" });
  assert.deepEqual(plan, {
    retry: { tool: "apex_capture_set", args: {
      cells: retryCells.slice(1, 4), viewport: { width: 1280, height: 720 },
      backend: "webgl2", gpu: "swiftshader", timeoutS: 380, seed: 25,
    } },
    preserved: [{ id: "title", evidence: retainedImage }],
  });
  assert.deepEqual(planCaptureSet(plan.retry.args).cells, retryPlan.cells.slice(1, 4));
  assert.deepEqual(report, before);
  assert.notEqual(plan.preserved[0].evidence, report.cells[1].evidence);
  report.recipe.args.seed++;
  assert.equal(planCaptureSetRetry(report, { jobState: "failed" }).reason, "report-inconsistent");
});

test("capture-set retry planning suppresses active, successful and unresolved cleanup cases", () => {
  const report = captureRetryReport();
  assert.equal(planCaptureSetRetry(report, { jobState: "running" }).reason, "job-active");
  assert.equal(planCaptureSetRetry(report, { jobState: "starting" }).retry, null);
  assert.equal(planCaptureSetRetry({ ...report, state: "running" }, { jobState: "failed" }).reason, "report-not-terminal");
  assert.equal(planCaptureSetRetry({ ...report, state: "verified", ok: true }, { jobState: "done" }).retry, null);
  assert.equal(planCaptureSetRetry(report, { jobState: "failed", cleanupPending: true }).reason, "cleanup-pending");
  assert.equal(planCaptureSetRetry(report, { jobState: "failed", cleanupComplete: false }).reason, "cleanup-incomplete");
  assert.equal(planCaptureSetRetry({ ...report, cleanupComplete: false }, {
    jobState: "failed", cleanupComplete: true,
  }).reason, "cleanup-incomplete");
  assert.equal(planCaptureSetRetry(report, { jobState: "cancelled" }).reason, "cleanup-unconfirmed");
  assert.ok(planCaptureSetRetry(report, { jobState: "cancelled", cleanupPending: false, cleanupComplete: true }).retry);
  delete report.cells[2].cleanupComplete;
  assert.equal(planCaptureSetRetry(report, { jobState: "failed" }).reason, "cleanup-unconfirmed");
  report.cells[2] = { ...report.cells[2], status: "skipped", error: "cleanup_incomplete" };
  assert.equal(planCaptureSetRetry(report, { jobState: "failed", cleanupComplete: true }).reason, "cleanup-incomplete");
});

test("job status waits for a terminal durable browser lock to clear", async (t) => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { lockPayload } = await import("../../tools/mcp/job-admission.mjs");
  const root = mkTmpDir("job-wait-cleanup-");
  const kind = "shot_survey";
  const jobId = jid(kind, 315);
  const jobDir = "artifacts/logs/apex-jobs";
  const lockFile = path.join(root, "browser.lock");
  fs.mkdirSync(path.join(root, jobDir), { recursive: true });
  fs.writeFileSync(path.join(root, jobDir, jobId + ".json"), JSON.stringify({
    id: jobId, kind, state: "failed", exit: 1, browser: true, durableBrowserLock: true,
    started: Date.now(), ended: Date.now(), log: path.join(jobDir, jobId + ".log"), argv: [],
  }));
  fs.writeFileSync(lockFile, JSON.stringify({
    ...lockPayload("apex_job:shot_survey"),
    durableJob: { id: jobId, kind },
  }));

  const listeners = new Set(process.listeners("exit"));
  const { handlers } = createExtras(extrasCtx({ ROOT: root, captureLockPath: () => lockFile }).ctx);
  t.after(() => {
    for (const listener of process.listeners("exit")) if (!listeners.has(listener)) process.off("exit", listener);
  });
  const status = { jobId, detail: "summary" };
  const body = (reply) => JSON.parse(reply.content[0].text);
  assert.equal(body(handlers.apex_job_status(status)).cleanupPending, true);

  let settled = false;
  const waiting = handlers.apex_job_status({ ...status, wait: 5 }).then((reply) => {
    settled = true;
    return body(reply);
  });
  await new Promise(setImmediate);
  const settledWhileHeld = settled;
  fs.unlinkSync(lockFile);
  const result = await waiting;
  assert.deepEqual([settledWhileHeld, result.state, result.cleanupPending, result.stillRunning],
    [false, "failed", false, undefined]);
});

test("a clean capture-set worker exit is retryable once teardown is confirmed", () => {
  const report = captureRetryReport();
  const failed = report.cells.find(({ id }) => id === "other");
  failed.error = "cell_worker_exited";
  assert.deepEqual(planCaptureSetRetry(report, { jobState: "failed" }).retry.args.cells, retryCells.slice(1));
  failed.cleanupComplete = false;
  assert.equal(planCaptureSetRetry(report, { jobState: "failed" }).reason, "cleanup-incomplete");
});

test("older capture-set reports need trusted recipe and cleanup evidence", () => {
  const report = captureRetryReport();
  delete report.plan;
  delete report.recipe;
  delete report.cleanupComplete;
  const originalArgs = { cells: retryCells, timeoutS: 380 };
  const completedJob = { jobState: "failed", cleanupComplete: true };
  assert.equal(planCaptureSetRetry(report, { ...completedJob, originalArgs: undefined }).reason, "recipe-unavailable");
  assert.equal(planCaptureSetRetry(report, { jobState: "failed", originalArgs }).reason, "cleanup-unconfirmed");
  const plan = planCaptureSetRetry(report, { ...completedJob, originalArgs });
  assert.equal(plan.retry.args.timeoutS, 380);
  assert.equal(plan.retry.args.seed, 1);
  assert.deepEqual(plan.retry.args.cells, retryCells.slice(1, 4));
  delete report.cells[1].evidence;
  assert.deepEqual(planCaptureSetRetry(report, { ...completedJob, originalArgs }).preserved, [{ id: "title" }]);
  report.cells[0].id = "bay";
  assert.equal(planCaptureSetRetry(report, { ...completedJob, originalArgs }).reason, "report-inconsistent");
});

// Regression evidence from the tool survey: malformed callers must fail at
// the seam, before any tree command, browser occupancy check or VM boot.
test("every tool carries title and honest MCP annotations; tool-specific outputSchemas only; results mirror structuredContent", () => {
  // MCP 2025-06-18 ToolAnnotations default to destructiveHint: true and
  // openWorldHint: true — wrong for 25 of these 26 wraps. The hints derive from
  // the catalog's kind (docs/notes/AGENT-SURFACE-SURVEY-2026-10-05.md §4).
  // #11184: the compact tools/list drops outputSchema and default-valued hints; the full listing (CLI list-tools)
  // carries every hint and every measured shape, so the contract is read there.
  const listed = fullListing();
  const compact = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result.tools;
  assert.deepEqual(compact.map((t) => t.name).sort(), listed.map((t) => t.name).sort(), "includeRoutes publishes every tool");
  for (const t of compact) {
    const full = listed.find((x) => x.name === t.name);
    assert.equal(t.title, full.title, t.name);
    assert.equal(t.outputSchema, undefined, `${t.name}: the compact listing carries no outputSchema`);
    const defaults = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
    for (const [k, v] of Object.entries(full.annotations)) {
      if (k === "title") continue;
      assert.equal(t.annotations?.[k], defaults[k] === v ? undefined : v, `${t.name}.${k}: compact keeps a hint only off its default`);
    }
  }
  const readOnly = [], destructive = [], openWorld = [], withSchema = [];
  for (const t of listed) {
    assert.equal(t.title, t.name.replace(/^apex_/, "").replace(/_/g, " "), t.name);
    // The generic CLI envelope is not published (docs/notes/MCP-SINGLE-TOOL-REDESIGN-2026-10-20.md §6);
    // a tool with a measured shape still advertises it.
    if (t.outputSchema) {
      withSchema.push(t.name);
      assert.equal(t.outputSchema.type, "object", t.name);
      assert.equal(typeof t.outputSchema.properties.ok, "object", t.name);
    }
    const a = t.annotations;
    for (const k of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) assert.equal(typeof a[k], "boolean", `${t.name}.${k}`);
    if (a.readOnlyHint) readOnly.push(t.name);
    if (a.destructiveHint) destructive.push(t.name);
    if (a.openWorldHint) openWorld.push(t.name);
    if (a.readOnlyHint) assert.equal(a.idempotentHint, true, `${t.name}: read-only implies idempotent`);
    if (/^apex_(eval|shot|agent|garage|track|ui_fit|ui_shot|hud_shot|hud_survey)$/.test(t.name)) assert.equal(a.readOnlyHint, false, `${t.name} takes the browser lock and writes artifacts`);
  }
  assert.deepEqual(withSchema.sort(), ["apex_agent", "apex_bump_cache_check", "apex_catalog", "apex_doctor", "apex_evidence_compare",
    "apex_harness_issue", "apex_harness_sessions", "apex_help", "apex_hud_mock",
    "apex_hud_shot", "apex_hud_survey", "apex_job_status", "apex_pick_tests", "apex_select_specs",
    "apex_sim_trace", "apex_status", "apex_track_model_usage", "apex_viewer"], "exactly the tools with a measured result shape");
  assert.deepEqual(destructive.sort(), ["apex_cursor_control", "apex_grok_control", "apex_harness", "apex_harness_control", "apex_job_cancel"]);
  assert.deepEqual(openWorld.sort(), ["apex_claude_auth", "apex_claude_cloud_control",
    "apex_cursor_agents", "apex_cursor_control", "apex_grok_control", "apex_harness", "apex_harness_auth",
    "apex_harness_control", "apex_harness_inbox", "apex_harness_issue", "apex_harness_sessions"], "external routes declare network access");
  for (const n of ["apex_claude_agents", "apex_cursor_agents", "apex_harness_sessions", "apex_status", "apex_doctor", "apex_pick_tests", "apex_select_specs", "apex_bump_cache_check", "apex_job_status", "apex_frame_report", "apex_unit_test"]) assert.ok(readOnly.includes(n), `${n} is read-only`);
  for (const n of ["apex_claude_auth", "apex_claude_cloud_control", "apex_cursor_control", "apex_grok_control", "apex_harness_auth", "apex_evidence_pack", "apex_job_start", "apex_job_cancel", "apex_sim_trace", "apex_verify_change_fast", "apex_viewer"]) assert.ok(!readOnly.includes(n), `${n} is not read-only`);
  const call = rpc([{ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "apex_status", arguments: { dryRun: true } } }])[0].result;
  assert.deepEqual(call.structuredContent, JSON.parse(call.content[0].text), "structuredContent mirrors the first text block");
});

test("real results of the fast tree tools conform to their advertised outputSchema", () => {
  // MCP 2025-06-18: a server that advertises outputSchema MUST return
  // conforming structuredContent. The shapes were measured from these same
  // calls on 2026-10-05; a CLI that renames a key fails here, not in a client.
  const listed = fullListing();
  const schemaOf = (n) => listed.find((t) => t.name === n).outputSchema;
  const typeOk = (v, type) => (Array.isArray(type) ? type : [type]).some((t) =>
    t === "null" ? v === null
    : t === "array" ? Array.isArray(v)
    : t === "object" ? (v !== null && typeof v === "object" && !Array.isArray(v))
    : t === "integer" ? Number.isInteger(v)
    : typeof v === t);
  const validate = (value, schema, where, errors) => {
    if (schema.type && !typeOk(value, schema.type)) errors.push(`${where}: expected ${JSON.stringify(schema.type)}, got ${Array.isArray(value) ? "array" : value === null ? "null" : typeof value}`);
    if (schema.properties && value && typeof value === "object" && !Array.isArray(value)) {
      for (const [k, sub] of Object.entries(schema.properties)) if (k in value) validate(value[k], sub, `${where}.${k}`, errors);
    }
    return errors;
  };
  const calls = [
    ["apex_status", {}], ["apex_doctor", {}], ["apex_pick_tests", {}], ["apex_select_specs", { since: "HEAD~1" }],
    ["apex_bump_cache_check", {}], ["apex_job_status", {}], ["apex_sim_trace", { op: "record", dryRun: true }],
    ["apex_harness_sessions", { operation: "capabilities" }], ["apex_harness_issue", { issueNumber: 8679, dryRun: true }],
    ["apex_track_model_usage", { track: "monza", limit: 2 }],
    // The race-HUD pair's real result builder (hudResult), fed the mock CLI summary: a cell with no error must
    // omit `error` rather than send null (outputSchema types it string; null was MCP -32602 on async:false).
    ["apex_hud_shot", { cam: "chase", async: false }], ["apex_hud_survey", { matrix: "leads", async: false }],
  ];
  const results = rpc(calls.map(([name, args], i) => ({ jsonrpc: "2.0", id: 10 + i, method: "tools/call", params: { name, arguments: args } })));
  for (const [i, [name]] of calls.entries()) {
    const r = results.find((m) => m.id === 10 + i).result;
    assert.ok(r.structuredContent && typeof r.structuredContent === "object", `${name}: structuredContent present`);
    assert.deepEqual(validate(r.structuredContent, schemaOf(name), name, []), [], `${name} conforms to its outputSchema`);
  }
  const hudShot = results.find((m) => m.id === 10 + calls.findIndex(([n]) => n === "apex_hud_shot")).result.structuredContent;
  assert.ok(!Object.hasOwn(hudShot, "error"), "apex_hud_shot omits error when the cell has none (never error:null)");
  assert.ok(typeof hudShot.shot === "string" && hudShot.findings.length > 0, "the sync result still carries the shot and findings");
  for (const t of listed.filter((x) => x.outputSchema)) {
    assert.equal(t.outputSchema.additionalProperties, true, `${t.name}: a CLI may grow a key before the schema does`);
    assert.equal(t.outputSchema.required, undefined, `${t.name}: refusal and dryRun bodies share the tool, so nothing is required`);
  }
});

test("all advertised schemas reject unknown keys; argument shapes, enums and bounds are enforced", () => {
  const listed = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result.tools;
  for (const tool of listed) {
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    const r = callCli(tool.name, { dryRun: true, unsupported: true });
    assert.equal(r.status, 1, tool.name);
    assert.equal(JSON.parse(r.stdout).error, "bad_args", tool.name);
  }
  const invalid = [
    ["apex_pick_tests", null], ["apex_pick_tests", []], ["apex_status", 2],
    ["apex_pick_tests", { files: "js/car/parts.js" }], ["apex_pick_tests", { files: [12] }],
    ["apex_pick_tests", { staged: "false" }], ["apex_status", { dryRun: "false" }],
    ["apex_eval", { track: "unknown" }], ["apex_garage", { op: "bogus" }],
    ["apex_garage", { seat: 2 }], ["apex_garage", { frame: [] }],
    ["apex_garage", { diff: ["one"] }], ["apex_graph_parity", { base: "HEAD", all: false }], ["apex_shot", { frac: 1.1 }],
    ["apex_agent", { command: "unknown" }], ["apex_agent", { limit: 1.5 }],
    ["apex_agent", { seconds: 121 }], ["apex_agent", { weather: "snow" }],
    ["apex_select_specs", { since: "HEAD", budgetMin: 0 }],
    ["apex_eval", { expr: "x".repeat(65537) }],
    ["apex_pick_tests", { files: Array(257).fill("js/car/parts.js") }],
    ["apex_pick_tests", JSON.parse('{"__proto__":{}}')],
  ];
  for (const [name, args] of invalid) {
    const r = callCli(name, args);
    assert.equal(r.status, 1, `${name}: ${r.stdout} ${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).error, "bad_args", `${name}: ${r.stdout}`);
    assert.doesNotMatch(r.stderr, /TypeError|uncaught/i);
  }
});

test("positional values cannot replace pinned CLI flags", () => {
  for (const [name, args] of [
    ["apex_graph_parity", { base: "HEAD", id: "--all" }],
    ["apex_graph_parity", { base: "--all", id: "monza" }],
    ["apex_pick_tests", { files: ["--since", "HEAD"] }],
    ["apex_select_specs", { since: "--all" }],
    ["apex_eval", { expr: "--backend=webgpu" }],
    ["apex_garage", { op: "open", team: "--out" }],
    ["apex_agent", { detail: "--url" }],
  ]) {
    const r = callCli(name, { ...args, dryRun: true });
    assert.equal(r.status, 1, r.stdout);
    assert.equal(JSON.parse(r.stdout).error, "bad_args");
  }
  assert.equal(callCli("apex_eval", { dryRun: true, expr: "-1" }).status, 0);
});

test("output preflight resolves existing and nearest ancestors without creating paths", () => {
  const outside = mkOutsideTemp("apex-mcp-output-");
  const dir = path.join(ROOT, "scratch", `apex-mcp-output-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(path.join(outside, "file.png"), "untouched");
    fs.symlinkSync(outside, path.join(dir, "escape"));
    fs.symlinkSync(path.join(outside, "file.png"), path.join(dir, "file.png"));
    fs.symlinkSync(path.join(outside, "missing"), path.join(dir, "dangling"));
    for (const out of [path.join(dir, "escape", "nested", "new.png"), path.join(dir, "file.png"), path.join(dir, "dangling", "new.png")]) {
      const r = callCli("apex_shot", { dryRun: true, out });
      assert.equal(r.status, 1, r.stdout);
      assert.ok(["path_escaped", "bad_args"].includes(JSON.parse(r.stdout).error));
    }
    const safe = path.join(dir, "not-created", "new.png");
    assert.equal(callCli("apex_shot", { dryRun: true, out: safe }).status, 0);
    assert.equal(fs.existsSync(path.dirname(safe)), false);
    assert.equal(fs.readFileSync(path.join(outside, "file.png"), "utf8"), "untouched");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test("read-only framing refuses executable shot sources; legacy literals require explicit CLI mode", async () => {
  const { readShots } = await import("../../tools/shot/frame-report.mjs");
  const dir = path.join(ROOT, "scratch", `apex-mcp-shots-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  const shot = { id: "test", dur: 0.5, ease: "linear", eye: [{ at: "start" }, { at: "start" }], look: [{ at: "start" }, { at: "start" }], fov: [45, 45] };
  try {
    const json = path.join(dir, "shots.json"), legacy = path.join(dir, "shots.js"), malicious = path.join(dir, "executable.json");
    fs.writeFileSync(json, JSON.stringify([shot]));
    fs.writeFileSync(legacy, `window.FlybyShots = [${JSON.stringify(shot).replace('"id":', 'id:')}];`);
    fs.writeFileSync(malicious, "(() => { globalThis.__apexFrameSurveyExecuted = true; return []; })()");
    assert.deepEqual(readShots(json), [shot]);
    assert.throws(() => readShots(legacy), /JSON data/);
    assert.deepEqual(readShots(legacy, { trustedJs: true }), [shot]);
    assert.throws(() => readShots(malicious), /JSON data/);
    assert.equal(globalThis.__apexFrameSurveyExecuted, undefined);
    for (const shots of [legacy, malicious]) {
      const r = callCli("apex_frame_report", { dryRun: true, track: "monza", shots });
      assert.equal(r.status, 1, r.stdout);
      assert.equal(JSON.parse(r.stdout).error, "bad_args");
      assert.match(JSON.parse(r.stdout).message, /JSON/);
    }
    assert.equal(callCli("apex_frame_report", { dryRun: true, track: "monza", shots: json, trustedShotsJs: true }).status, 1);
    fs.writeFileSync(json, "[{}]");
    assert.throws(() => readShots(json), /no string id/);
    assert.equal(callCli("apex_frame_report", { dryRun: true, track: "monza", shots: json }).status, 1);
    fs.writeFileSync(json, "[]");
    assert.deepEqual(readShots(json), []); // empty override keeps the live default
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("stdio survives null/scalar/batch/malformed envelopes and invalid arguments", () => {
  // One reply per request line: the count is the request list's, not a literal.
  const requests = [
    "null", "true", '"text"', "[]", '[{"jsonrpc":"2.0","id":1,"method":"ping"}]',
    "{", { jsonrpc: "1.0", id: 1, method: "ping" },
    { jsonrpc: "2.0", id: {}, method: "ping" },
    { jsonrpc: "2.0", id: 2, method: "ping", params: [] },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "apex_status", arguments: null } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: 3 } },
    { jsonrpc: "2.0", id: 99, method: "ping" },
    { jsonrpc: "2.0", id: 100, method: "tools/list", params: { includeRoutes: true } },
  ];
  const errors = rpc(requests);
  assert.equal(errors.length, requests.length);
  assert.deepEqual(errors.filter((r) => r.error).map((r) => r.error.code).sort(), [-32600, -32600, -32600, -32600, -32600, -32700, -32600, -32600, -32602, -32602, -32602].sort());
  assert.deepEqual(errors.find((r) => r.id === 99).result, {});
  assert.ok(errors.find((r) => r.id === 100).result.tools.some((t) => t.name === "apex_doctor"));
});

test("doctor wrapper pins inspection only and rejects caller-supplied command/root/catalog", () => {
  const r = callCli("apex_doctor", { dryRun: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).argv.slice(1), [path.join(ROOT, "tools/check/doctor.mjs"), "--tree", "--json"]);
  for (const key of ["root", "catalog", "command", "install", "url"]) {
    assert.equal(callCli("apex_doctor", { dryRun: true, [key]: "untrusted" }).status, 1, key);
  }
});

test("apex_doctor {hostToolNames} inspects the session catalog by name; a non-array is refused (#13990)", () => {
  const r = callCli("apex_doctor", { dryRun: true, hostToolNames: ["apex_tools__apex_status"] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).catalogSource, "caller-supplied-host-tool-names");
  assert.equal(callCli("apex_doctor", { dryRun: true, hostToolNames: "tools.json" }).status, 1);
});

test("apex_help takes topic as an alias of tool, and names tool when both are given (#13990)", () => {
  const r = callCli("apex_help", { topic: "apex_doctor" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).tool, "apex_doctor");
  const both = callCli("apex_help", { topic: "apex_doctor", tool: "apex_doctor" });
  assert.equal(both.status, 1);
  assert.equal(JSON.parse(both.stdout).message, "apex_help takes `tool`, not `topic`; pass only `tool`.");
});

test("probe backend and wait errors fail before dispatch; integer boundary plans remain exact", () => {
  const cli = path.join(ROOT, "tools/mcp/mcp-cli.mjs");
  for (const args of [["--backend", "bogus"], ["--backend"], ["--wait"], ["--wait", "NaN"], ["--wait", "Infinity"], ["--wait", "-1"], ["--wait", "0.5"], ["--wait", "180001"], ["--backend", "--dry-run"], ["--tlx-auto"], ["--backend", "three", "--tlx-auto", "--tlx-webgpu"], ["--lite", "--backend", "three"]]) {
    const r = spawnSync(process.execPath, [cli, "probe", "--dry-run", ...args], { encoding: "utf8", cwd: ROOT });
    assert.equal(r.status, 2, `${args}: ${r.stdout} ${r.stderr}`);
    assert.match(r.stderr, /probe:/);
    assert.doesNotMatch(r.stderr, /TypeError|uncaught|stack/i);
    assert.equal(r.stdout.trim(), "");
  }
  for (const wait of [0, 180000]) {
    const r = spawnSync(process.execPath, [cli, "probe", "--dry-run", "--wait", String(wait)], { encoding: "utf8", cwd: ROOT });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(JSON.parse(r.stdout).at(-1).arguments.function.includes(`setTimeout(r, ${wait})`));
  }
});

test("atomic browser claim preserves the competing owner that wins after preflight", async () => {
  const { acquireLock, releaseLock } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  const write = fs.writeFileSync, psBefore = process.env.APEX_MCP_PS;
  process.env.APEX_MCP_PS = "";
  let inserted = false;
  fs.writeFileSync = (file, ...args) => {
    if (file === LOCK && !inserted) {
      inserted = true;
      write(LOCK, JSON.stringify({ pid: process.pid, tool: "winner", since: Date.now() }));
    }
    return write(file, ...args);
  };
  try {
    const result = acquireLock("loser");
    assert.equal(inserted, true);
    assert.equal(JSON.parse(result.content[0].text).error, "lock_held");
    assert.equal(JSON.parse(fs.readFileSync(LOCK, "utf8")).tool, "winner");
  } finally {
    fs.writeFileSync = write;
    releaseLock();
    if (psBefore === undefined) delete process.env.APEX_MCP_PS; else process.env.APEX_MCP_PS = psBefore;
  }
});

test("partially written or malformed lock cannot be stolen during an atomic claim", async () => {
  const { acquireLock } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  fs.writeFileSync(LOCK, "");
  try {
    const result = acquireLock("loser");
    assert.equal(JSON.parse(result.content[0].text).error, "lock_held");
    assert.equal(fs.readFileSync(LOCK, "utf8"), "");
  } finally { fs.rmSync(LOCK, { force: true }); }
});

test("fake garage early exits, spawn errors and timeout settle open and retain ownership until child exit", { timeout: 5000 }, async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const { garageOpen, garageClose, acquireLock, releaseLock } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const psBefore = process.env.APEX_MCP_PS;
  process.env.APEX_MCP_PS = "";
  const fake = () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.pid = process.pid; child.kill = () => true;
    return child;
  };
  const body = (r) => JSON.parse(r.content[0].text);
  try {
    const early = fake();
    const earlyOpen = garageOpen({}, { spawnChild: () => { setImmediate(() => early.emit("exit", 2)); return early; } });
    assert.equal(body(await earlyOpen).error, "garage_boot_failed");
    assert.equal(fs.existsSync(LOCK), false);

    const failedSpawn = fake(); delete failedSpawn.pid;
    const failed = garageOpen({}, { spawnChild: () => { setImmediate(() => failedSpawn.emit("error", new Error("fixture ENOENT"))); return failedSpawn; } });
    assert.equal(body(await failed).error, "garage_boot_failed");
    assert.equal(fs.existsSync(LOCK), false);

    const thrown = await garageOpen({}, { spawnChild: () => { throw new Error("synchronous spawn failure"); } });
    assert.equal(body(thrown).error, "garage_boot_failed");
    assert.equal(fs.existsSync(LOCK), false);

    const timed = fake();
    const timeout = await garageOpen({}, { spawnChild: () => timed, readyTimeoutMs: 20 });
    assert.equal(body(timeout).error, "garage_boot_failed");
    assert.equal(fs.existsSync(LOCK), true, "timed-out child still owns its browser until exit");
    assert.equal(body(acquireLock("another")).error, "lock_held");
    timed.emit("exit", 1);
    assert.equal(fs.existsSync(LOCK), false);

    const ready = fake();
    const recovered = await garageOpen({}, { spawnChild: () => { setImmediate(() => ready.stdout.write('{"ready":true}\n')); return ready; } });
    assert.equal(body(recovered).ok, true, "a fresh session recovers after earlier failures");
    const closed = garageClose("fixture close");
    assert.equal(closed.closed, true);
    assert.equal(fs.existsSync(LOCK), true, "close alone cannot release the browser");
    assert.equal(body(acquireLock("another")).error, "lock_held");
    ready.emit("exit", 0);
    assert.equal(fs.existsSync(LOCK), false);
  } finally {
    garageClose("fixture teardown"); releaseLock();
    if (psBefore === undefined) delete process.env.APEX_MCP_PS; else process.env.APEX_MCP_PS = psBefore;
  }
});

test("graph-parity cleans partial archives and every load/build failure using small scratch fixtures", () => {
  const require = createRequire(import.meta.url);
  const { materialiseBaseline, main } = require("../../tools/track/graph-parity.cjs");
  const fixture = path.join(ROOT, "scratch", `graph-parity-cleanup-${process.pid}`);
  fs.mkdirSync(fixture, { recursive: true });
  const log = console.log, error = console.error;
  console.log = () => {}; console.error = () => {};
  try {
    for (const failedStage of ["git", "tar"]) {
      const commands = [];
      assert.throws(() => materialiseBaseline("HEAD", { scratchRoot: fixture, run(command, args) {
        commands.push(command);
        if (command === "tar") fs.writeFileSync(path.join(args.at(-1), "partial.json"), "fixture");
        if (command === failedStage) throw new Error(`fixture ${command} failed`);
        return Buffer.from("fixture archive");
      } }), new RegExp(`fixture ${failedStage} failed`));
      assert.deepEqual(fs.readdirSync(fixture), [], `${failedStage} failure leaked its tree`);
      assert.deepEqual(commands, failedStage === "git" ? ["git"] : ["git", "tar"]);
    }
    const tracks = { LIST: [{ id: "fixture" }], setKeepGeometry() {}, build() { return Object.fromEntries(["propsGeo", "glassGeo", "waterGeo", "roadGeo", "terrainGeo"].map((name) => [name, { pos: [] }])); } };
    for (const stage of ["baseline-load", "head-load", "unknown-track", "build", "comparison", "success"]) {
      let dir, loads = 0;
      const code = main({ args: [stage === "unknown-track" ? "missing" : "fixture"], baseRef: "HEAD", explicitBase: true,
        materialise() { dir = fs.mkdtempSync(path.join(fixture, "baseline-")); fs.writeFileSync(path.join(dir, "fixture.json"), "{}"); return dir; },
        loadContext() {
          loads++;
          if (stage === "baseline-load" && loads === 1 || stage === "head-load" && loads === 2) throw new Error(`fixture ${stage} failed`);
          if (stage === "build") return { ...tracks, build() { throw new Error("fixture build failed"); } };
          if (stage === "comparison") return { ...tracks, build() { return { get propsGeo() { throw new Error("fixture comparison failed"); } }; } };
          return tracks;
        },
      });
      assert.equal(code, stage === "success" ? 0 : 1, stage);
      assert.equal(fs.existsSync(dir), false, `${stage} leaked baseline`);
      assert.deepEqual(fs.readdirSync(fixture), [], stage);
    }
  } finally {
    console.log = log; console.error = error;
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test("graph-parity JSON distinguishes completed comparisons from failures and pins the archived commit", () => {
  const require = createRequire(import.meta.url);
  const { main } = require("../../tools/track/graph-parity.cjs");
  const baseCommit = "b".repeat(40), headCommit = "a".repeat(40);
  const baseRef = "fixture-baseline";
  const baseGeometry = {
    propsGeo: { pos: new Float32Array(6) }, glassGeo: { pos: [] }, waterGeo: { pos: [] },
    roadGeo: { pos: [0, 0, 0], idx: [0] }, terrainGeo: { pos: [] },
  };
  const changedGeometry = {
    ...baseGeometry,
    propsGeo: { pos: new Float32Array(3 * 166) },
    roadGeo: { pos: [0.01, 0, 0], idx: [1], col: [] },
  };
  const log = console.log, error = console.error;
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(ROOT, "scratch", "graph-parity-report-"));
  function run({ args = ["fixture", "--json"], changed = false, broken = false, explicitBase = true, unknownBase = false } = {}) {
    const stdout = [], stderr = [], archives = [];
    console.log = line => stdout.push(line);
    console.error = line => stderr.push(line);
    try {
      const exit = main({
        args, baseRef, explicitBase,
        runGit(command, argv) {
          assert.equal(command, "git");
          if (argv[0] === "status") return explicitBase ? "?? scratch-input.js\n" : "";
          if (argv.at(-1) === "HEAD^{commit}") return headCommit + "\n";
          assert.deepEqual(argv, ["rev-parse", "--verify", "--end-of-options", `${baseRef}^{commit}`]);
          if (unknownBase) throw new Error("fixture ref not found");
          return baseCommit + "\n";
        },
        materialise(ref) {
          archives.push(ref);
          return fs.mkdtempSync(path.join(scratch, "archive-"));
        },
        loadContext(root) {
          const onHead = root === ROOT;
          return {
            LIST: [{ id: "fixture" }, ...(broken ? [{ id: "broken" }] : [])],
            setKeepGeometry() {},
            build(def) {
              if (onHead && def.id === "broken") throw new Error("fixture head build failed");
              return onHead && changed ? changedGeometry : baseGeometry;
            },
          };
        },
      });
      assert.deepEqual(fs.readdirSync(scratch), [], "the temporary baseline is cleaned");
      if (args.includes("--json")) assert.equal(stdout.length, 1, "exactly one JSON document on stdout");
      return { exit, archives, stdout, stderr, out: args.includes("--json") ? JSON.parse(stdout[0]) : null };
    } finally {
      console.log = log;
      console.error = error;
    }
  }
  try {
    const equal = run();
    assert.equal(equal.exit, 0);
    assert.deepEqual(equal.archives, [baseCommit]);
    assert.deepEqual(equal.out.base, { ref: baseRef, commit: baseCommit });
    assert.deepEqual(equal.out.head, { kind: "working_tree", commit: headCommit, dirty: true });
    assert.deepEqual(equal.out.summary, { total: 1, equal: 1, different: 0, failed: 0 });
    assert.equal(equal.out.kind, "graph_parity");
    assert.equal(equal.out.schemaVersion, 1);
    assert.equal(equal.out.ok, true);
    assert.equal(equal.out.verdict, "equal");

    const different = run({ changed: true });
    assert.equal(different.exit, 1);
    assert.equal(different.out.ok, true);
    assert.equal(different.out.verdict, "different");
    const track = different.out.tracks[0];
    assert.deepEqual(track.buffers.find(buffer => buffer.name === "propsGeo"), {
      name: "propsGeo", baselineVertices: 2, currentVertices: 166, deltaVertices: 164, maxPositionDelta: null,
      changes: [{ field: "pos", metric: "vertex_count", baseline: 2, current: 166, delta: 164 }],
    });
    assert.deepEqual(track.buffers.find(buffer => buffer.name === "roadGeo").changes, [
      { field: "pos", metric: "max_delta", value: 0.01, tolerance: 0.000001 },
      { field: "col", metric: "length", baseline: null, current: 0 },
      { field: "idx", metric: "slot_delta", differingSlots: 1, maxDelta: 1, tolerance: 0 },
    ]);
    assert.deepEqual(different.stderr, [`FAIL fixture: ${track.problems.join("; ")}`]);

    const partial = run({ args: ["--json", "--all"], changed: true, broken: true });
    assert.equal(partial.exit, 1);
    assert.equal(partial.out.ok, false);
    assert.equal(partial.out.verdict, undefined);
    assert.deepEqual(partial.out.summary, { total: 2, equal: 0, different: 1, failed: 1 });
    assert.deepEqual(partial.out.tracks[1], {
      id: "broken", error: { stage: "build_track", arm: "head", message: "fixture head build failed" },
    });

    const missing = run({ unknownBase: true });
    assert.equal(missing.exit, 1);
    assert.equal(missing.out.ok, false);
    assert.equal(missing.out.stage, "resolve_baseline");
    assert.deepEqual(missing.archives, []);
    const vacuous = run({ explicitBase: false });
    assert.equal(vacuous.exit, 2);
    assert.equal(vacuous.out.error, "no_comparison");

    const text = run({ args: ["fixture"], changed: true });
    assert.equal(text.exit, 1);
    assert.deepEqual(text.archives, [baseRef]);
    assert.deepEqual(text.stdout, [`\n0/1 tracks at parity with ${baseRef}`]);
    assert.deepEqual(text.stderr, different.stderr);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("splitOut takes the trailing JSON block, never a number from inside it", async () => {
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const parseOut = (stdout) => splitOut(stdout).out;
  // apex_shot: a text line, then pretty-printed JSON whose last value line is a bare number.
  const shot = 'wrote x.png (20.3 KB)\n{\n  "frame": {\n    "tgt": [\n      -285.6,\n      563.528\n    ]\n  }\n}';
  assert.deepEqual(parseOut(shot), { frame: { tgt: [-285.6, 563.528] } });
  assert.equal(parseOut("42"), 42, "a whole-stdout scalar is still apex_eval's answer");
  assert.equal(parseOut("plain text\n  7"), null, "an indented scalar line is not a result");
  assert.deepEqual(parseOut('log\n{"a":1}'), { a: 1 });
  assert.equal(parseOut(""), null);
});

test("splitOut returns the JSON once: in out, and only the text before it in rest", async () => {
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const shot = 'wrote x.png (20 KB)\n{\n  "frame": 1\n}';
  assert.deepEqual(splitOut(shot), { out: { frame: 1 }, rest: "wrote x.png (20 KB)" });
  assert.deepEqual(splitOut('{"a":1}'), { out: { a: 1 }, rest: "" }, "pure JSON leaves no stdout");
  assert.deepEqual(splitOut("plain text"), { out: null, rest: "plain text" }, "unparsed text is kept whole");
  assert.deepEqual(splitOut(""), { out: null, rest: "" });
});


test("runSpawn never blocks, and a cancel or timeout kills the child's process group", async () => {
  const { runSpawn } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const body = (r) => JSON.parse(r.content[0].text);
  // A client's notifications/cancelled: the call ends at once, not after the child's 30 s.
  const ctl = new AbortController();
  const t0 = Date.now();
  const pending = runSpawn([process.execPath, "-e", "setTimeout(() => {}, 30000)"], { timeoutMs: 60000, signal: ctl.signal });
  setTimeout(() => ctl.abort(), 200);
  const cancelled = body(await pending);
  assert.equal(cancelled.error, "cancelled");
  assert.equal(cancelled.ok, false);
  assert.ok(Date.now() - t0 < 5000, `cancel took ${Date.now() - t0} ms`);
  // Its own timeout.
  const timedOut = body(await runSpawn([process.execPath, "-e", "setTimeout(() => {}, 30000)"], { timeoutMs: 300 }));
  assert.equal(timedOut.error, "timeout");
  // A normal run still splits stdout from out.
  const fine = body(await runSpawn([process.execPath, "-e", 'console.log("note"); console.log(JSON.stringify({a:1}))']));
  assert.equal(fine.ok, true);
  assert.deepEqual(fine.out, { a: 1 });
  assert.equal(fine.stdout, "note");
});

test("tree-tool schemas do not advertise target or url; browser tools keep them", () => {
  const tools = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result.tools;
  const by = (n) => tools.find((t) => t.name === n).inputSchema.properties;
  for (const n of ["apex_pick_tests", "apex_select_specs", "apex_verify_change_fast"]) {
    assert.ok(!("target" in by(n)) && !("url" in by(n)), n);
  }
  assert.ok("target" in by("apex_shot"));
});

function receipt(verdict) {
  const different = Number(verdict === "different");
  return { kind: "graph_parity", schemaVersion: 1, ok: true, verdict,
    tracks: [{ id: "bahrain", verdict }], summary: { total: 1, different, equal: 1 - different, failed: 0 } };
}

test("completed graph differences are verdicts alongside the comparator's normal success", () => {
  assert.equal(completedGraphParity(receipt("equal"), 0), true);
  assert.equal(completedGraphParity(receipt("different"), 1), true);
  assert.equal(completedGraphParity(receipt("different"), 0), false);
  assert.equal(completedGraphParity(receipt("equal"), 1), false);
});

test("a build failure or incomplete receipt cannot masquerade as a graph difference", () => {
  const out = receipt("different");
  assert.equal(completedGraphParity(null, 1), false);
  assert.equal(completedGraphParity({ ...out, ok: false }, 1), false);
  assert.equal(completedGraphParity({ ...out, tracks: [] }, 1), false);
  assert.equal(completedGraphParity({ ...out, tracks: [{ id: "bahrain", verdict: "failed" }] }, 1), false);
});

const capture = { jobId: "capture_shot-l8l8l8-100-a1234bcd7890", role: "capture" };
const shot = { jobId: "hud_shot-l8l8l8-101-b1234bcd7890", role: "shot" };
const report = { jobId: shot.jobId, role: "report" };
const findings = { jobId: "hud_survey-l8l8l8-102-c1234bcd7890", role: "findings" };
const previous = `sha256:${"0".repeat(64)}`;
const versionOf = bytes => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

function packWith(resolveEvidence, root) {
  const toolResult = body => ({ structuredContent: body, content: [{ type: "text", text: JSON.stringify(body) }] });
  const refuse = (error, message, fix) => ({ ...toolResult({ ok: false, error, message, fix }), isError: true });
  return createEvidencePack({ root, resolveEvidence, toolResult, refuse });
}

function png({ width = 96, height = 54, background = "#ff0000" } = {}) {
  return sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
}

test("the whole request is validated before resolving any evidence", async () => {
  let calls = 0;
  const pack = packWith(() => calls++);
  const maxSources = EVIDENCE_PACK_SCHEMA.properties.sources.maxItems;
  const invalid = [
    undefined,
    {},
    { sources: [] },
    { sources: Array(maxSources + 1).fill(capture) },
    { sources: Array(1) },
    { sources: [capture], path: "/test/private" },
    { sources: [capture], contactSheet: "true" },
    { sources: [capture], exportBundle: "true" },
    { sources: [capture, { ...shot, path: "../../test/private" }] },
    { sources: [capture, { ...shot, uri: "file:///test/private" }] },
    { sources: [capture, { jobId: "../../test/private", role: shot.role }] },
    { sources: [{ ...capture, jobId: `${capture.jobId}\n` }] },
    { sources: [{ ...capture, role: "constructor" }] },
    { sources: [{ ...capture, version: "latest" }] },
    { sources: [{ ...capture, version: `${previous}\n` }] },
    { sources: [{ ...capture, version: null }] },
  ];
  for (const args of invalid) {
    const result = await pack(args);
    const expected = { ok: false, error: "bad_args", message: "Invalid evidence pack arguments.",
      fix: "Pass one to twelve sources with jobId, role and an optional version." };
    assert.deepEqual(result.structuredContent, expected);
    assert.deepEqual(result.content, [{ type: "text", text: JSON.stringify(expected) }]);
    assert.equal(result.isError, true);
  }
  assert.equal((await pack({ sources: [capture], exportBundle: true })).structuredContent.error, "bad_args");
  assert.equal(calls, 0);
});

test("the manifest carries ordered originals with exact versions and typed missing and changed entries", async () => {
  const image = await png();
  const json = Buffer.from('  { "driver": "Élodie 🏁" }\r\n');
  const originalImage = Buffer.from(image);
  const calls = [];
  const pack = packWith((jobId, role) => {
    calls.push({ jobId, role });
    if (role === "findings") return null;
    if (role === "report") return { bytes: json, mimeType: "application/json", name: "survey-2.json", file: "/fixture/private/secret" };
    return { bytes: image, mimeType: "image/png", name: "C:\\fixture\\private\\secret.png", file: "/fixture/private/secret" };
  });
  const result = await pack({ contactSheet: false, sources: [capture, findings, { ...shot, version: previous }, { ...report, version: versionOf(json) }] });
  const { entries, contactSheet, ok } = result.structuredContent;
  assert.equal(ok, true);
  assert.equal(contactSheet, null);
  assert.deepEqual({ width: entries[0].width, height: entries[0].height }, { width: 96, height: 54 });
  assert.equal(Object.hasOwn(entries[3], "width"), false);
  assert.deepEqual(calls, [capture, findings, shot, report]);
  assert.deepEqual(entries.map(({ status }) => status), ["ready", "missing", "changed", "ready"]);
  assert.deepEqual(entries[1], { ...findings, status: "missing" });
  assert.deepEqual(entries[2], { ...shot, status: "changed", expectedVersion: previous, currentVersion: versionOf(image) });
  for (const [entry, original, bytes, name] of [[entries[0], capture, image, "capture.png"], [entries[3], report, json, "survey-2.json"]]) {
    const version = versionOf(bytes);
    assert.equal(entry.version, version);
    assert.equal(entry.name, name);
    assert.equal(entry.totalBytes, bytes.length);
    assert.deepEqual(entry.read, { tool: "apex_job_status", arguments: { jobId: original.jobId, evidence: { role: original.role, version } } });
    assert.equal(entry.uri, `apex://job-evidence/${original.jobId}/${original.role}`);
    assert.equal(entry.pinnedUri, `${entry.uri}?version=${version}`);
  }
  assert.deepEqual(result.content.slice(1).map(({ uri }) => uri), [entries[0].uri, entries[3].uri]);
  assert.doesNotMatch(JSON.stringify(result), /private|secret|description.*file:\/\/|Élodie/);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.deepEqual(image, originalImage);
});

test("the bounded JPEG preview is deterministic and places screenshots in source order", async () => {
  const red = await png();
  const green = await png({ background: "#00ff00" });
  const pack = packWith((_jobId, role) => role === "findings" ? null : {
    bytes: role === "capture" ? red : green,
    name: "frame.png",
    mimeType: "image/png",
  });
  const args = { sources: [capture, findings, shot] };
  const result = await pack(args);
  const contact = result.structuredContent.contactSheet;
  const image = result.content.at(-1);
  assert.equal(image.type, "image");
  assert.equal(contact.mimeType, "image/jpeg");
  assert.equal(image.mimeType, contact.mimeType);
  assert.deepEqual(contact.tiles.map(({ sourceIndex }) => sourceIndex), [0, 2]);
  assert.equal(result.structuredContent.entries[0].version, versionOf(red));
  assert.equal(result.structuredContent.entries[2].version, versionOf(green));
  assert.deepEqual(await pack(args), result);

  const jpeg = Buffer.from(image.data, "base64");
  assert.ok(jpeg.length < 512 * 1024);
  const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, contact.width);
  assert.equal(info.height, contact.height);
  const colors = contact.tiles.map(({ left, top, width, height }) => {
    const start = (Math.floor(top + height / 2) * info.width + Math.floor(left + width / 2)) * info.channels;
    return [...data.subarray(start, start + 3)];
  });
  assert.ok(colors[0][0] > 240 && colors[0][1] < 15);
  assert.ok(colors[1][0] < 15 && colors[1][1] > 240);
});

test("unrenderable and oversized previews leave the original manifests and version links available", async () => {
  const oversized = await png({ width: 9000, height: 1 });
  const corrupt = await png();
  corrupt[24] = 42; // IHDR bit depth unsupported by the decoder.
  corrupt.writeUInt32BE(crc32(corrupt.subarray(12, 29)), 29);
  assert.equal(pngBytesProblem(corrupt), null);
  const renderable = await png();
  const pack = packWith((jobId) => ({
    name: "frame.png", mimeType: "image/png",
    bytes: jobId === capture.jobId ? oversized : jobId === shot.jobId ? corrupt : renderable,
  }));
  const other = { ...capture, jobId: "capture_shot-l8l8l8-103-d1234bcd7890" };
  const result = await pack({ sources: [capture, shot, other, { ...other, version: previous }] });
  const { entries, previewOmitted, contactSheet } = result.structuredContent;
  assert.deepEqual(entries.map(({ status }) => status), ["ready", "ready", "ready", "changed"]);
  assert.deepEqual(entries.slice(0, 3).map(({ version }) => version), [oversized, corrupt, renderable].map(versionOf));
  assert.deepEqual({ width: entries[0].width, height: entries[0].height }, { width: 9000, height: 1 });
  assert.deepEqual(previewOmitted, [0, 1]);
  assert.deepEqual(contactSheet.tiles.map(({ sourceIndex }) => sourceIndex), [2]);
  assert.equal(result.content.filter(({ type }) => type === "resource_link").length, 3);
});

test("resolver failures and cancellation do not expose host paths or partial pack contents", async () => {
  const failure = await packWith(() => { throw new Error("cannot read /fixture/private/file"); })({ sources: [capture] });
  const expected = { ok: false, error: "evidence_pack_failed", message: "The job evidence resolver could not complete the request.",
    fix: "Retry the request or check apex_job_status for the job." };
  assert.deepEqual(failure.structuredContent, expected);
  assert.deepEqual(failure.content, [{ type: "text", text: JSON.stringify(expected) }]);

  const controller = new AbortController();
  const calls = [];
  const pack = packWith((jobId) => {
    calls.push(jobId);
    controller.abort();
    return null;
  });
  const result = await pack({ sources: [capture, shot] }, { signal: controller.signal });
  assert.equal(result.structuredContent.error, "cancelled");
  assert.equal(result.content.length, 1);
  assert.deepEqual(calls, [capture.jobId]);
  const before = await pack({ sources: [shot] }, { signal: controller.signal });
  assert.equal(before.structuredContent.error, "cancelled");
  assert.deepEqual(calls, [capture.jobId]);
});

test("pinned evidence bundles preserve originals, deduplicate them and verify through the offline CLI", async () => {
  const root = mkTmpDir("evidence-bundle-");
  const original = await png();
  const sourceFile = path.join(root, "original.png");
  fs.writeFileSync(sourceFile, original);
  const pack = packWith(() => ({ bytes: fs.readFileSync(sourceFile), mimeType: "image/png", name: "shot.png",
    requested: { surface: "race" }, observed: { track: "bahrain" } }), root);
  const source = { ...capture, version: versionOf(original) };
  const args = { sources: [source, source], exportBundle: true, contactSheet: false };
  const response = await pack(args);
  assert.equal(response.structuredContent.ok, true);
  const { bundle } = response.structuredContent;
  const directory = path.join(root, bundle.path);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, bundle.manifest), "utf8"));
  assert.deepEqual(manifest.entries.map(entry => entry.version), [source.version, source.version]);
  assert.deepEqual(manifest.entries[0].observed, { track: "bahrain" });
  assert.equal(manifest.entries[0].file, manifest.entries[1].file);
  assert.deepEqual(fs.readFileSync(path.join(directory, manifest.entries[0].file)), original);
  assert.deepEqual((await pack(args)).structuredContent.bundle, bundle);
  assert.equal(fs.readdirSync(path.dirname(directory)).length, 1);
  fs.rmSync(sourceFile);
  const cli = path.join(ROOT, "tools/mcp/apex-evidence-pack.mjs");
  const offline = spawnSync(process.execPath, [cli, "--verify", directory, bundle.version], { encoding: "utf8" });
  assert.equal(offline.status, 0, offline.stderr);
  assert.deepEqual(JSON.parse(offline.stdout), { ok: true, version: bundle.version, entries: 2, files: 1, totalBytes: original.length });
  assert.throws(() => verifyEvidenceBundle(directory, previous), /manifest digest/);
  const file = path.join(directory, manifest.entries[0].file);
  const tampered = Buffer.from(original);
  tampered[tampered.length - 1] ^= 1;
  fs.writeFileSync(file, tampered);
  assert.throws(() => verifyEvidenceBundle(directory, bundle.version), /file digest/);
  const failed = spawnSync(process.execPath, [cli, "--verify", directory], { encoding: "utf8" });
  assert.equal(failed.status, 1);
});

test("evidence export leaves no bundle after stale pins, cancellation, overflow or publication failure", async t => {
  const root = mkTmpDir("evidence-bundle-failed-");
  const original = await png();
  const source = { ...capture, version: versionOf(original) };
  const args = { sources: [source], exportBundle: true, contactSheet: false };
  const image = { bytes: original, mimeType: "image/png", name: "shot.png" };
  const pack = packWith(() => image, root);
  const mixed = await pack({ ...args, sources: [source, { ...source, version: previous }] });
  assert.equal(mixed.structuredContent.error, "evidence_bundle_incomplete");
  assert.deepEqual(mixed.structuredContent.entries.map(entry => entry.status), ["ready", "changed"]);
  const aborted = new AbortController();
  const aborting = packWith(() => { aborted.abort(); return image; }, root);
  const cancelled = await aborting(args, { signal: aborted.signal });
  assert.equal(cancelled.structuredContent.error, "cancelled");
  const sources = [];
  const bytesByJob = new Map();
  for (let index = 0; index < 5; index++) {
    const bytes = Buffer.alloc(5 * 1024 * 1024, index);
    const jobId = jid("capture_shot", 7100 + index);
    sources.push({ jobId, role: "capture", version: versionOf(bytes) });
    bytesByJob.set(jobId, bytes);
  }
  const tooLarge = await packWith(jobId => ({ ...image, bytes: bytesByJob.get(jobId) }), root)({ ...args, sources });
  assert.equal(tooLarge.structuredContent.error, "evidence_bundle_limit");
  const output = path.join(root, "artifacts", "evidence-bundles");
  assert.equal(fs.existsSync(output), false);

  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (sourceDir, destination) => {
    if (path.dirname(sourceDir) === output) throw new Error("fixture: publication failed");
    return rename(sourceDir, destination);
  });
  assert.equal((await pack(args)).structuredContent.error, "evidence_bundle_failed");
  assert.deepEqual(fs.readdirSync(output), []);
});

test("evidence bundle export refuses a symlinked output root", async () => {
  const root = mkTmpDir("evidence-bundle-symlink-");
  const sibling = mkTmpDir("evidence-bundle-outside-");
  const bytes = await png();
  fs.symlinkSync(sibling, path.join(root, "artifacts"));
  const pack = packWith(() => ({ bytes, mimeType: "image/png" }), root);
  const result = await pack({ sources: [{ ...capture, version: versionOf(bytes) }], exportBundle: true, contactSheet: false });
  assert.equal(result.structuredContent.error, "evidence_bundle_failed");
  assert.deepEqual(fs.readdirSync(sibling), []);
});

test("issue workflow uses scoped public GitHub REST when gh is missing", async (t) => {
  const { readHarnessIssue } = await import("../../tools/mcp/apex-harness-issue.mjs");
  const repo = "brycejmurrin/f1-game";
  const url = `https://github.com/${repo}/issues/8679`;
  const issue = { number: 8679, html_url: url, state: "open", title: "Example", body: "Public issue" };
  const bin = mkTmpDir("missing-gh-");
  const curl = path.join(bin, "curl");
  const priorPath = process.env.PATH;
  process.env.PATH = bin;
  t.after(() => {
    if (priorPath === undefined) delete process.env.PATH;
    else process.env.PATH = priorPath;
  });
  const setReply = (reply) => fs.writeFileSync(curl, `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] !== "--disable" || args.at(-1) !== "https://api.github.com/repos/${repo}/issues/8679") process.exit(1);
console.log(${JSON.stringify(JSON.stringify(reply))});
`, { mode: 0o755 });
  const deps = { root: ROOT, origin: async () => repo };
  setReply(issue);
  const result = await readHarnessIssue({ issueNumber: 8679 }, deps);
  assert.equal(result.issue.url, url);
  assert.equal(result.issue.state, "open");
  setReply({ ...issue, pull_request: {} });
  assert.equal((await readHarnessIssue({ issueNumber: 8679 }, deps)).error, "not_issue");
});

test("issue workflow checks scoped transcript pages and returns counts without transcript text", async () => {
  const { readHarnessIssue } = await import("../../tools/mcp/apex-harness-issue.mjs");
  const repo = "brycejmurrin/f1-game";
  const issue = { number: 8679, isPull: false, html_url: `https://github.com/${repo}/issues/8679`, state: "open",
    title: "Example", body: "x".repeat(5000) };
  const evidence = { scope: "run", turns: [{ turnId: "one", status: "completed", toolCoverage: "complete",
    toolActivity: "observed", toolCalls: [{ id: "call-1", name: "apex_harness_issue", status: "failed" }] }] };
  const calls = [];
  const deps = { root: ROOT, origin: async () => repo, issueRead: async () => issue, sessionRead: async (args) => {
    calls.push(args);
    return { ok: true, source: "test", nextCursor: "page2", evidence, items: [
      { role: "user", text: `Investigate ${repo}#8679.` },
      { role: "assistant", text: `See (${issue.html_url}).` },
      { role: "assistant", text: "#8679, other/repo#8679, x-brycejmurrin/f1-game#8679, brycejmurrin/f1-game#86790" },
      { role: "user", text: [".html", "@suffix", "%2Fextra"].map(suffix => issue.html_url + suffix).join(" ") },
      { role: "assistant", text: issue.html_url + "#issuecomment-123" },
      { role: "user", text: "https://githubXcom/brycejmurrin/f1-game/issues/8679" },
    ] };
  } };
  const args = { issueNumber: 8679, provider: "codex-local", sessionId: "test" };
  const context = await readHarnessIssue({ issueNumber: 8679 }, deps);
  assert.equal(context.issue.bodyTruncated, true);
  assert.equal(context.issue.bodyExcerpt.length, 4000);
  assert.equal(context.untrustedData, true);
  assert.equal(calls.length, 0);
  const result = await readHarnessIssue({ ...args, cursor: "page1" }, deps);
  assert.equal(calls[0].cursor, "page1");
  assert.deepEqual(result.transcript, { provider: "codex-local", sessionId: "test", source: "test",
    rowsChecked: 6, referencesOnPage: 3, roles: ["user", "assistant"], nextCursor: "page2", evidence,
    next: { issueNumber: 8679, provider: "codex-local", sessionId: "test", cursor: "page2" } });
  for (const [overrides, expected] of [
    [{ isPull: true }, "not_issue"], [{ state: "closed" }, "issue_closed"], [{ number: 2 }, "not_issue"],
    [{ html_url: issue.html_url + "9" }, "not_issue"],
  ]) {
    const failure = await readHarnessIssue(args, { ...deps, issueRead: async () => ({ ...issue, ...overrides }) });
    assert.equal(failure.error, expected);
  }
  assert.equal((await readHarnessIssue(args, { ...deps, origin: async () => "other/repo" })).error, "scope_required");
  assert.equal((await readHarnessIssue({ issueNumber: 1, cursor: "x" }, deps)).error, "bad_args");
  assert.equal(calls.length, 1);
  const denied = { ok: false, error: "session_out_of_scope" };
  assert.deepEqual(await readHarnessIssue(args, { ...deps, sessionRead: async () => denied }), denied);
  assert.equal((await readHarnessIssue({ ...args, runId: "older" }, deps)).error, "bad_args");
  const historical = await readHarnessIssue({ ...args, provider: "cursor-cloud",
    sessionId: "bc-deadbeef-2222-4444-8888-000000000001", runId: "older" }, {
    ...deps, sessionRead: async (query) => {
      assert.equal(query.runId, "older");
      return { ok: true, source: "cursor-cloud-api", runId: query.runId, items: [], nextCursor: null, evidence };
    },
  });
  assert.equal(historical.transcript.runId, "older");
});

test("Grok Cloud reports unsupported for Build 1.x without calling a Cloud command", () => {
  const dir = mkTmpDir("grok-cloud-v1-");
  const binary = path.join(dir, "grok");
  const calls = path.join(dir, "calls");
  fs.writeFileSync(binary, `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)) + "\\n");
if (process.argv[2] === "--version") console.log("grok 1.0.104");
else process.exit(1);
`, { mode: 0o700 });
  const invoke = (args) => {
    const result = spawnSync(process.execPath, [MCP, "call", "apex_harness_sessions", JSON.stringify(args)],
      { cwd: ROOT, encoding: "utf8", timeout: 10_000, env: { ...cleanEnv(), APEX_MCP_MOCK: "0", APEX_GROK_BIN: binary } });
    assert.ifError(result.error);
    return JSON.parse(result.stdout);
  };
  const list = invoke({ operation: "list", provider: "grok-cloud" });
  assert.equal(list.ok, false);
  assert.equal(list.error, "provider_unsupported");
  assert.match(list.next, /Grok Build 2\.x/);
  const capability = invoke({ operation: "capabilities", provider: "grok-cloud", probe: true });
  assert.deepEqual(capability.providers[0].readiness, {
    check: "scoped_list", state: "unsupported", error: list.error, next: list.next,
  });
  assert.equal(fs.readFileSync(calls, "utf8"), '["--version"]\n["--version"]\n');
});

test("Grok Cloud MCP transcript preserves bounded receipts and leaves historical claims unverified", () => {
  const dir = mkTmpDir("grok-cloud-mcp-");
  const binary = path.join(dir, "grok");
  const sessionId = "bc-11111111-1111-1111-1111-111111111111";
  const outerName = "call_mcp_tool";
  const chosenName = "mcp__f1__apex_harness_issue";
  const issue = { number: 8679, state: "open", url: "https://github.com/brycejmurrin/f1-game/issues/8679" };
  const line = (role, item) => ({ role, message: { content: [item] } });
  const text = (role, value) => line(role, { type: "text", text: value });
  const call = (id, name = outerName) => line("assistant", { type: "tool_use", id, name, input: { hidden: "private arguments" } });
  const receipt = (id, output) => text("tool", JSON.stringify({ tool_call_id: id, tool_name: outerName,
    tool_result: { resultType: "mcpResult", value: { selectedTool: chosenName, result: JSON.stringify(output) } } }));
  const terminal = (id, exitCode, isRunningInBackground) => text("tool", JSON.stringify({ tool_call_id: id, tool_name: "terminal",
    tool_result: { resultType: "runTerminalCommandV2Result", value: { exitCode, isRunningInBackground } } }));
  const rows = [text("user", `Read the issue. ${"a".repeat(4_020)} original scanned suffix`), call(),
    receipt("call-failed", { isError: false, content: [{ type: "text", text: '{"ok":false,"error":"private output"}' }] }),
    call(), receipt("call-ok", { structuredContent: { ok: true, issue } }),
    call("duplicate"), call("duplicate", "different_tool"), receipt("duplicate", { ok: true }),
    call("terminal-finished", "terminal"), terminal("terminal-finished", 0, false),
    call("terminal-running", "terminal"), terminal("terminal-running", 0, true),
    call("terminal-failed", "terminal"), terminal("terminal-failed", 3, false),
    call(), call(), receipt("call-unpaired", { other: true }), text("assistant", "The issue is open."),
    text("user", "Recall the same state."), text("assistant", "The issue is open.")];
  const recent = Array.from({ length: 13 }, (_, index) => [call(), receipt(`last-${index}`, { ok: true })]).flat();
  rows.push(text("user", "Read the issue again."), ...recent, text("assistant", "Updated."));
  fs.writeFileSync(binary, `#!/usr/bin/env node
const rows = ${JSON.stringify(rows)};
const [, , command, verb] = process.argv;
if (command === "--version") console.log("grok 2.0.13");
if (verb === "get") console.log(JSON.stringify({bcId:${JSON.stringify(sessionId)}, repoUrl:"https://github.com/brycejmurrin/f1-game", status:"FINISHED"}));
if (verb === "transcript") for (const row of rows) console.log(JSON.stringify(row));
`, { mode: 0o700 });
  const args = { operation: "transcript", provider: "grok-cloud", sessionId, limit: 1 };
  const invoke = (params, status = 0) => {
    const result = spawnSync(process.execPath, [MCP, "call", "apex_harness_sessions", JSON.stringify(params)],
      { cwd: ROOT, encoding: "utf8", timeout: 10_000, env: { ...cleanEnv(), APEX_MCP_MOCK: "0", APEX_GROK_BIN: binary } });
    assert.equal(result.status, status, result.stderr);
    return JSON.parse(result.stdout);
  };
  const first = invoke(args);
  const changedPrivatePayloads = fs.readFileSync(binary, "utf8")
    .replaceAll("private arguments", "changed arguments").replaceAll("private output", "changed output");
  fs.writeFileSync(binary, changedPrivatePayloads);
  assert.deepEqual(invoke(args), first, "changing private arguments and results must preserve the entire public page");
  assert.equal(first.ok, true);
  assert.equal(first.session.status, "FINISHED");
  assert.equal(first.items.length, 1);
  assert.ok(first.nextCursor);
  assert.equal(first.evidence.scope, "session");
  assert.equal(first.evidence.truncated, true);
  assert.deepEqual(first.transcriptCompleteness, { state: "unknown", reason: "provider_export_has_no_completion_marker" });
  assert.deepEqual(first.pagination, { offset: 0, exportedEntries: 6 });
  const [original, recall, capped] = first.evidence.turns;
  assert.equal(original.status, "unknown");
  assert.equal(original.toolCoverage, "partial");
  assert.deepEqual(original.toolCalls, [
    { id: "call-failed", name: chosenName, status: "failed" },
    { id: "call-ok", name: chosenName, status: "succeeded", issue: { ok: true, issueNumber: 8679, state: "open" } },
    { id: "duplicate", name: null, status: "unknown", statusReason: "ambiguous" },
    { id: "terminal-finished", name: "terminal", status: "succeeded" },
    { id: "terminal-running", name: "terminal", status: "running" },
    { id: "terminal-failed", name: "terminal", status: "failed" },
    { id: null, name: outerName, status: "unknown", statusReason: "missing_receipt" },
    { id: null, name: outerName, status: "unknown", statusReason: "missing_receipt" },
    { id: "call-unpaired", name: chosenName, status: "unknown", statusReason: "outcome_not_recorded" },
  ]);
  assert.deepEqual(recall, { turnId: null, status: "unknown", statusReason: "terminal_outcome_not_recorded", toolCoverage: "unknown",
    toolActivity: "unknown", toolCalls: [] });
  assert.equal(capped.toolCoverage, "partial");
  assert.equal(capped.toolCalls.length, 12);
  assert.equal(capped.toolCalls[0].id, "last-1");
  const second = invoke({ ...args, cursor: first.nextCursor });
  assert.deepEqual(second.evidence, first.evidence);
  assert.deepEqual(second.pagination, { offset: 1, exportedEntries: 6 });
  fs.writeFileSync(binary, changedPrivatePayloads.replace("original scanned suffix", "changed scanned suffix"));
  assert.equal(invoke({ ...args, cursor: first.nextCursor }, 1).error, "stale_cursor");
});

test("Grok CLI wire evidence separates turn completion, logical errors and tool-free recall", async () => {
  const { readGrokStreamEvidence } = await import("../../tools/mcp/apex-harness-grok.mjs");
  const modelStart = { type: "available_commands" };
  const finish = { type: "end", stopReason: "end_turn", sessionId: "session-1", requestId: "turn-1", cwd: ROOT };
  const wireId = "request-id\ncall-id";
  const toolCall = { type: "tool_call", toolCallId: wireId, toolName: "use_tool", status: "pending" };
  const update = (output) => ({ type: "tool_call_update", toolCallId: wireId, status: "completed",
    rawOutput: { type: "MCP", tool_name: "apex_harness_issue", server_name: "f1", output } });
  const parse = (...rows) => readGrokStreamEvidence(rows.map((row) => JSON.stringify(row)).join("\n"));
  const failedWith = (message, thought) => parse(modelStart, toolCall,
    update({ OkayOutput: JSON.stringify({ ok: false, error: "issue_read_failed", message }) }),
    { type: "thought", data: thought }, { type: "plan", entries: [] },
    { type: "text", data: "The lookup failed." }, finish);
  const failed = failedWith("private output", "private thought");
  assert.deepEqual(failed, failedWith("different output", "different thought"));
  assert.equal(failed.evidence.turns[0].status, "completed");
  assert.equal(failed.evidence.turns[0].toolCoverage, "complete");
  assert.equal(failed.tools[0].id, "receipt:39bc9cfab812bf0993a5e28cab49c07a");
  assert.equal(failed.tools[0].status, "failed");
  assert.equal(failed.tools[0].error, "issue_read_failed");
  assert.equal(failed.tools[0].issue, undefined);
  const readIssue = (body) => parse(modelStart, toolCall, update({ OkayOutput: JSON.stringify({
    ok: true, issue: { number: 8679, state: "open", url: "https://github.com/brycejmurrin/f1-game/issues/8679", body },
  }) }), finish);
  const succeeded = readIssue("private output");
  assert.deepEqual(succeeded.tools[0].issue, { issueNumber: 8679, state: "open", ok: true });
  assert.deepEqual(succeeded, readIssue("different private issue body"));
  const recall = parse(modelStart, { type: "text", data: "The issue is open." }, finish);
  assert.deepEqual(recall.evidence.turns[0], { turnId: "turn-1", status: "completed", stopReason: "end_turn",
    toolCoverage: "complete", toolCalls: [] });
  for (const [stopReason, status] of [["max_tokens", "limited"], ["max_turn_requests", "limited"],
    ["refusal", "refused"], ["cancelled", "cancelled"]]) {
    const turn = parse(modelStart, { ...finish, stopReason }).evidence.turns[0];
    assert.equal(turn.stopReason, stopReason);
    assert.equal(turn.status, status);
  }
  const conflicting = parse(modelStart, toolCall, update({ OkayOutput: { ok: true } }),
    update({ OkayOutput: { ok: false } }), finish);
  assert.equal(conflicting.evidence.turns[0].toolCalls.length, 1);
  assert.equal(conflicting.evidence.turns[0].toolCalls[0].statusReason, "ambiguous");
  assert.equal(parse(modelStart, { type: "tool_call_unknown" }, finish).evidence.turns[0].toolCoverage, "unknown");
  assert.equal(parse(modelStart, { type: "tool_call", status: "pending" }, finish).evidence.turns[0].toolCoverage, "unknown");
  assert.throws(() => parse(finish), SyntaxError);
  assert.throws(() => parse(), SyntaxError);
});

test("#11031 G456 a garage child exiting during a second open yields an error result, not a TypeError", { timeout: 5000 }, async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const { garageOpen, garageClose, releaseLock } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const psBefore = process.env.APEX_MCP_PS;
  process.env.APEX_MCP_PS = "";
  const body = (r) => JSON.parse(r.content[0].text);
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.pid = process.pid; child.kill = () => true;
  try {
    const opened = await garageOpen({}, { spawnChild: () => { setImmediate(() => child.stdout.write('{"ready":true}\n')); return child; } });
    assert.equal(body(opened).ok, true);
    // The status probe of the second open reaches the child, which dies before replying.
    child.stdin.once("data", () => setImmediate(() => child.emit("exit", 1)));
    const again = await garageOpen({});
    assert.equal(again.isError, true);
    assert.equal(body(again).error, "garage_failed");
    assert.equal(fs.existsSync(LOCK), false, "the dead child released the lock");
  } finally {
    garageClose("fixture teardown"); releaseLock();
    if (psBefore === undefined) delete process.env.APEX_MCP_PS; else process.env.APEX_MCP_PS = psBefore;
  }
});
