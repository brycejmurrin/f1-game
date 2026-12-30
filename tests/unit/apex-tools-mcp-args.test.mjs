// pin-ignore: js/ui/ js/game.js (#14051: fixture strings; the editor-vm load still pins js/editor/)
// apex-tools-mcp-args.test.mjs — apex-tools MCP (local CLI wrap): minimal calls, bad_args guidance, catalogs and the optional-argument sweep.
// APEX_MCP_MOCK=1 / dryRun only — no Chromium, no network. One of eight files split from the
// original apex-tools-mcp.test.mjs (T1-16, #3043); shared fixtures: tests/helpers/apex-tools-mcp.mjs.
import "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CONTRACT, createGateway } from "../../tools/mcp/chat-gateway.mjs";
import { inputSchemaDigest } from "../../tools/mcp/doctor-catalog.mjs";
import { ROOT, MCP, rpc, callCli, callTools, jid } from "../helpers/apex-tools-mcp.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { scaledMs } from "../helpers/load-scale.mjs";

// 2026-10-10: a tool must say what it needs. Ten first calls in one session came back bad_args with no way forward
// ("arguments must match one of the advertised types", "tool needs file"); the survey dropped `cams` and still said ok.
// These keep every tool answerable to a minimal valid call, and every refusal self-explaining.
const samplePng = { jobId: jid("capture_shot", 404), role: "capture", version: `sha256:${"0".repeat(64)}` };
const MIN_ARGS = {
  apex_capture: { mode: "track_frame", track: "monza" },
  apex_evidence: { operation: "compare", before: samplePng, after: samplePng, heatmap: false },
  apex_harness_control: { provider: "claude-code", operation: "list", dryRun: true },
  apex_verify: { operation: "pick_tests" },
  apex_capture_set: { cells: [{ id: "title", surface: "menu", screen: "title" }] },
  apex_evidence_compare: { before: samplePng, after: samplePng, heatmap: false },
  apex_evidence_pack: { sources: [{ jobId: jid("capture_shot", 404), role: "capture" }], contactSheet: false },
  apex_unit_test: { file: "tests/unit/a11y-pwa-pass.test.mjs" },
  apex_cursor_agents: { verb: "digest" },
  apex_claude_agents: { verb: "capabilities" },
  apex_claude_cloud_control: { operation: "list", dryRun: true },
  apex_grok_control: { operation: "start", prompt: "fixture", dryRun: true },
  apex_claude_auth: { operation: "begin", account: "work" },
  apex_harness: { op: "sessions", operation: "capabilities" },
  apex_harness_auth: { operation: "status", provider: "cursor-cloud", account: "work" },
  apex_harness_sessions: { operation: "capabilities" },
  apex_harness_issue: { issueNumber: 1, dryRun: true },
  apex_harness_inbox: { dryRun: true },
  apex_cursor_control: { operation: "start", prompt: "Fixture-only preview", dryRun: true },
  apex_select_specs: { since: "HEAD~1" },
  apex_graph_parity: { base: "HEAD~1", id: "monza" },
  apex_sim_trace: { op: "record", dryRun: true },
  apex_track_model_usage: { track: "spa" },
  apex_frame_report: { track: "monza" },
  apex_shot_survey: { track: "monza" },
  apex_ui_fit: { screen: "title" },
  apex_profile: { track: "monza" },
  apex_ui_shot: { screen: "title" },
  apex_job_start: { kind: "verify_all" },
};

test("every tool answers a minimal valid call (mock): ok, not a bad_args refusal", () => {
  const out = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "apex_catalog", arguments: {} } }]);
  const tools = out.find((m) => m.id === 1).result.tools;
  assert.ok(tools.length >= 28, `catalog has ${tools.length} tools`);
  // A schema-aware client: an enum gives the value; a `track` that points at apex_catalog takes its first id there.
  const firstTrack = out.find((m) => m.id === 2).result.structuredContent.tracks[0];
  const valueFor = (spec) => spec.enum?.[0] ?? (/apex_catalog/.test(spec.description || "") && firstTrack ? (firstTrack.id ?? firstTrack) : "x");
  const skip = new Set(["apex_job_cancel", "apex_garage", "apex_track"]);   // need a prior job / a live session
  const calls = tools.filter((t) => !skip.has(t.name)).map((t) => {
    const args = { ...(MIN_ARGS[t.name] || {}) };
    for (const k of t.inputSchema.required || []) if (!(k in args)) args[k] = valueFor(t.inputSchema.properties[k]);
    return [t.name, args];
  });
  const res = callTools(calls);
  const bad = res.map((r, i) => [calls[i][0], r]).filter(([, r]) => r.body.error === "bad_args");
  assert.deepEqual(bad.map(([n, r]) => `${n}: ${r.body.message}`), [], "a minimal valid call must not be refused as bad_args");
});

test("guarded debug Chrome wrapper forwards the launch condition to the native stop", () => {
  const id = "281c2077-061c-4987-9c43-92e03a5a25b3";
  const [stop, legacy, badAction, badId] = callTools([
    ["apex_debug_chrome", {action:"stop", expectedLaunchId:id, dryRun:true}],
    ["apex_debug_chrome", {action:"stop", dryRun:true}],
    ["apex_debug_chrome", {action:"status", expectedLaunchId:id, dryRun:true}],
    ["apex_debug_chrome", {action:"stop", expectedLaunchId:"foreign", dryRun:true}],
  ]);
  assert.deepEqual(stop.body.argv.slice(-3), ["stop", "--if-launch", id]);
  assert.equal(legacy.body.argv.at(-1), "stop");
  assert.deepEqual([badAction.body.error,badId.body.error], ["bad_args","bad_args"]);
});

test("bad_args names the way forward: required hint, did-you-mean, valid keys, got-type", () => {
  const [needs, parity, key, en, type, chaseRoute] = callTools([
    ["apex_unit_test", {}],
    ["apex_graph_parity", { base: "HEAD" }],
    ["apex_shot", { track: "monza", fracc: 0.1 }],
    ["apex_shot", { track: "monza", cam: "orbt" }],
    ["apex_shot", { track: "monza", frac: "x" }],
    ["apex_capture", { mode: "track_frame", track: "monza", cam: "chase", dryRun: true }],
  ]).map((r) => r.body);
  assert.match(needs.fix, /Pass "file": string/, "required key: what to pass");
  assert.match(parity.message, /id or all:true/);
  assert.match(key.fix, /Did you mean "frac"\?.*Valid: track, frac, cam/, "unknown key: nearest + the valid list");
  assert.match(en.fix, /Did you mean "orbit"\?/);
  assert.match(type.message, /frac must be number, got string/);
  assert.match(chaseRoute.fix, /Valid: park, eye, orbit, cinematic, trackside/);
});

test("track model inventory forwards the exact continuation version through MCP and the raw CLI", () => {
  const expectedVersion = `sha256:${"0".repeat(64)}`;
  const request = { track: "spa", offset: 1, limit: 1, includeUnused: true, expectedVersion, dryRun: true };
  const dryRun = callCli("apex_track_model_usage", request);
  assert.equal(dryRun.status, 0, dryRun.stderr || dryRun.stdout);
  const { argv } = JSON.parse(dryRun.stdout);
  assert.deepEqual(argv.slice(2), ["--track", "spa", "--offset", "1", "--limit", "1",
    "--expected-version", expectedVersion, "--include-unused"]);

  const raw = spawnSync(argv[0], argv.slice(1), { cwd: ROOT, encoding: "utf8", timeout: scaledMs(30000) });
  assert.equal(raw.status, 1, raw.error?.message || raw.stderr || raw.stdout);
  const refusal = JSON.parse(raw.stdout);
  assert.equal(refusal.error, "inventory_version_mismatch");
  assert.equal(refusal.expectedVersion, expectedVersion);
  const digest = Buffer.from(refusal.inventoryVersion.slice(7), "hex");
  assert.equal(digest.length, 32);
  assert.equal(refusal.inventoryVersion, `sha256:${digest.toString("hex")}`);
  assert.equal(Object.hasOwn(refusal, "rows"), false);

  const invalid = callCli("apex_track_model_usage", { ...request, expectedVersion: `sha256:${"z".repeat(64)}` });
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.equal(JSON.parse(invalid.stdout).error, "bad_args");
});

test("parity, survey and spec selectors survive local discovery and the configured host-facing adapter", async (t) => {
  const local = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }])[0].result.tools;
  const client = new Client({ name: "selector-schema-test", version: "1" });
  const { command, args } = JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8")).mcpServers["apex-tools"];
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command, args, cwd: ROOT, env: { ...cleanEnv(), APEX_MCP_MOCK: "1" } }));
  const published = (await client.listTools()).tools;
  assert.ok(!published.some(tool => tool.name === "apex_select_specs"), "hosts see the router");
  assert.ok(["files", "since"].every(key => published.find(tool => tool.name === "apex_verify").inputSchema.properties[key]), "apex_verify carries the specs selectors");
  // #11184: apex_shot_survey is a route behind apex_capture; hosts see the router, which carries the survey selectors.
  assert.ok(!published.some(tool => tool.name === "apex_shot_survey"), "hosts see apex_capture, not the survey route");
  assert.ok(["track", "tracks", "reports"].every(key => published.find(tool => tool.name === "apex_capture").inputSchema.properties[key]), "apex_capture carries the survey selectors");
  const parity = "apex_graph_parity", survey = "apex_shot_survey", specs = "apex_select_specs";
  for (const [name, keys] of [[parity, ["base", "id", "all"]], [survey, ["track", "tracks", "reports"]], [specs, ["files", "since"]]]) {
    // #9419 / #11184: apex_select_specs and apex_shot_survey are routes behind a router, unlisted to hosts and still
    // callable by name below.
    for (const list of name === specs || name === survey ? [local] : [local, published]) {
      const schema = list.find(tool => tool.name === name).inputSchema;
      assert.equal(schema.type, "object");
      assert.equal(schema.anyOf, undefined, "host projection would discard the root fields");
      assert.deepEqual(schema.required || [], name === parity ? ["base"] : []);
      for (const key of [...keys, "dryRun", ...(list === published ? ["outputLevel"] : [])]) assert.ok(schema.properties[key], key);
    }
  }
  for (const [name, selectors] of [
    [parity, { base: "HEAD", id: "spa", all: false }], [parity, { base: "HEAD", all: true }],
    [survey, { track: "spa" }], [survey, { tracks: ["spa", "monza"] }],
    [survey, { reports: ["artifacts/track-survey/spa/findings.json"] }],
    [specs, { files: ["js/ui/hud.js"] }], [specs, { since: "HEAD" }], [specs, { since: "HEAD", files: ["js/ui/hud.js"] }],
  ]) {
    const result = await client.callTool({ name, arguments: { ...selectors, dryRun: true, outputLevel: "full" } });
    assert.equal(result.structuredContent.ok, true, JSON.stringify(result.content));
    assert.equal(result.structuredContent.dryRun, true);
  }
});

test("parity and survey reject missing or conflicting selectors before dispatch", () => {
  const parity = "apex_graph_parity", survey = "apex_shot_survey";
  const cases = [
    [parity, { id: "spa" }, /needs base/],
    [parity, { base: "HEAD", all: false }, /exactly one of id or all:true/],
    [parity, { base: "HEAD", id: "spa", all: true }, /exactly one of id or all:true/],
    ...[{}, { track: "spa", tracks: ["monza"] }, { track: "spa", reports: ["scratch/a.json"] },
      { tracks: ["monza"], reports: ["scratch/a.json"] }].map(args => [survey, args, /exactly one of track, tracks or reports/]),
  ];
  const results = callTools(cases.map(([name, args]) => [name, { ...args, dryRun: true }]));
  for (const [i, result] of results.entries()) {
    assert.equal(result.body.error, "bad_args");
    assert.match(result.body.message, cases[i][2]);
  }
});

test("raw CLI replays the exact hosted Portimão two-shot dry run from the checkout root", async t => {
  const hosted = new Client({ name: "survey-presentation-fixture", version: "1" });
  const { command, args } = JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8")).mcpServers["apex-tools"];
  const env = cleanEnv({ APEX_MCP_MOCK: "1" });
  t.after(() => hosted.close());
  await hosted.connect(new StdioClientTransport({ command, args, cwd: ROOT, env }));

  const rawArgs = {
    track: "portimao", preset: "custom", fracs: [0.2, 0.315], cam: "park", backend: "webgl2",
    gl: "swiftshader", profile: "preview", async: true, dryRun: true,
  };
  const hostedPlan = await hosted.callTool({
    name: "apex_shot_survey", arguments: { ...rawArgs, outputLevel: "full" },
  });
  const raw = spawnSync("bash", ["./tools/mcp/apex-tools-mcp.sh", "call", "apex_shot_survey", JSON.stringify(rawArgs)],
    { cwd: ROOT, encoding: "utf8", env });
  assert.equal(raw.status, 0, raw.stderr);
  const plan = JSON.parse(raw.stdout);
  assert.deepEqual(hostedPlan.structuredContent, plan);
  assert.deepEqual([plan.ok, plan.dryRun, plan.track, plan.preset], [true, true, "portimao", "custom"]);
  assert.deepEqual(plan.shots.map(({ frac, cam }) => [frac, cam]), [[0.2, "park"], [0.315, "park"]]);
  assert.deepEqual([plan.options.backend, plan.options.gl, plan.options.profile, plan.options.async],
    ["webgl2", "swiftshader", "preview", true]);
});

test("the gateway advertises and plans five typed survey tracks without widening memory census", async t => {
  const upstream = new Client({ name: "survey-schema-upstream", version: "1" });
  const { command, args } = JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8")).mcpServers["apex-tools"];
  await upstream.connect(new StdioClientTransport({ command, args, cwd: ROOT, env: { ...cleanEnv(), APEX_MCP_MOCK: "1" } }));
  const gateway = await createGateway({
    captureWorkerUrl: "",
    connect: async family => family === "apex-tools" ? upstream : { listTools: async () => ({ tools: [] }), close: async () => {} },
  });
  const client = new Client({ name: "survey-schema-client", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await gateway.close(); await gateway.server.close(); });
  await gateway.server.connect(serverTransport);
  await client.connect(clientTransport);

  const routes = (await client.listTools()).tools;
  const jobName = "apex_tools__apex_job_start";
  // #11184: apex_shot_survey left the listing; its schema is apex_capture's track_survey variant (apex_help).
  assert.ok(!routes.some(tool => tool.name === "apex_tools__apex_shot_survey"), "the survey route is reached through apex_capture");
  const survey = (await client.callTool({ name: "apex_tools__apex_help", arguments: {
    tool: "apex_capture", variant: "track_survey", outputLevel: "full",
  } })).structuredContent.inputSchema;
  const job = routes.find(tool => tool.name === jobName).inputSchema;
  const surveyTracks = job.properties.tracks.anyOf.find(branch => branch.type === "array");
  assert.equal(surveyTracks.maxItems, 12);
  assert.equal(surveyTracks.maxItems, survey.properties.tracks.maxItems);
  assert.equal(survey.properties.seed.maximum, 4294967295);
  assert.equal(job.properties.seed.maximum, survey.properties.seed.maximum);

  const tracks = ["portimao", "monza", "spa", "bahrain", "suzuka"];
  const capture = "apex_tools__apex_capture";
  const captureSchema = routes.find(tool => tool.name === capture).inputSchema;
  assert.equal(captureSchema.anyOf, undefined);
  assert.equal(captureSchema.properties.tracks.maxItems, 12);
  assert.equal(captureSchema.properties.tracks.items.type, "string");
  assert.ok(captureSchema.properties.cells.items.properties.surface.enum.includes("race"));
  assert.equal(captureSchema.properties.requestId.pattern, job.properties.requestId.pattern);
  const variant = await client.callTool({ name: "apex_tools__apex_help", arguments: {
    tool: "apex_capture", variant: "track_survey", outputLevel: "full",
  } });
  assert.equal(variant.structuredContent.variant, "track_survey");
  assert.deepEqual(variant.structuredContent.inputSchema.properties.backend.enum, ["three", "webgl2"]);
  const shotArgs = { tracks, fracs: [0.2, 0.315], cam: "park", profile: "preview",
    backend: "webgl2", gl: "swiftshader", dryRun: true, outputLevel: "full" };
  const unified = await client.callTool({ name: capture, arguments: { mode: "track_survey", ...shotArgs } });
  // #11184: the chat gateway lists only listed tools, so the by-name route is compared on the apex-tools server itself.
  const native = await upstream.callTool({ name: "apex_shot_survey", arguments: shotArgs });
  assert.equal(unified.structuredContent.ok, true);
  assert.deepEqual(unified.structuredContent, native.structuredContent);
  assert.deepEqual(unified.structuredContent.tracks, tracks);
  const invalid = await client.callTool({ name: capture, arguments: {
    mode: "track_survey", ...shotArgs, options: { backend: "three" },
  } });
  assert.equal(invalid.structuredContent.error, "bad_args");
  const foreignField = await client.callTool({ name: capture, arguments: {
    mode: "track_survey", ...shotArgs, screen: "title",
  } });
  assert.equal(foreignField.structuredContent.error, "bad_args");
  const durable = await client.callTool({ name: capture, arguments: {
    mode: "durable_frame", track: "bahrain", frac: 0.2,
    options: { view: "park", width: 320, height: 180 }, backend: "webgl2", gpu: "swiftshader",
    requestId: "unified-capture-fixture", dryRun: true, outputLevel: "full",
  } });
  assert.equal(durable.structuredContent.ok, true);
  assert.ok(durable.structuredContent.argv.includes("320"));
  const badKind = await client.callTool({ name: capture, arguments: {
    mode: "durable_frame", track: "bahrain", options: { kind: "verify_all" }, dryRun: true, outputLevel: "full",
  } });
  assert.equal(badKind.structuredContent.error, "bad_args");
  const run = async (kind, value) => (await client.callTool({
    name: jobName, arguments: { kind, tracks: value, dryRun: true, outputLevel: "full" },
  })).structuredContent;
  for (const selector of [tracks, tracks.join(",")]) {
    const plan = await run("shot_survey", selector);
    assert.equal(plan.ok, true, JSON.stringify(plan));
    assert.equal(plan.argv[plan.argv.indexOf("--tracks") + 1], tracks.join(","));
  }
  assert.equal((await run("shot_survey", Array(13).fill("monza"))).error, "bad_args");
  assert.equal((await run("memory_census", tracks.slice(0, 4))).ok, true);
  const census = await run("memory_census", tracks);
  assert.equal(census.error, "bad_args");
  assert.match(census.message, /tracks must have 1\.\.4 items/);

  const hostSchemaDigests = routes.map(({ name, inputSchema }) => ({ name, digest: inputSchemaDigest(inputSchema) }));
  const compare = async digests => (await client.callTool({
    name: CONTRACT, arguments: { hostSchemaDigests: digests },
  })).structuredContent.comparison;
  const matched = await compare(hostSchemaDigests);
  assert.equal(matched.verdict, "match");
  assert.equal(matched.schemasCompared, routes.length);
  for (const change of [
    properties => { properties.tracks.anyOf.find(branch => branch.type === "array").maxItems = 4; },
    properties => { properties.gl.enum.pop(); },
    properties => { properties.gl.default = "swiftshader"; },
  ]) {
    const changed = structuredClone(job);
    change(changed.properties);
    const host = inputSchemaDigest(changed);
    const drift = await compare(hostSchemaDigests.map(row => row.name === jobName ? { name: jobName, digest: host } : row));
    assert.equal(drift.verdict, "drift");
    assert.deepEqual(drift.missingFromGateway.rows, []);
    assert.deepEqual(drift.missingFromHost.rows, []);
    assert.deepEqual(drift.schemaChanges.rows, [{ name: jobName, gateway: inputSchemaDigest(job), host }]);
  }
});

test("workflow routes preserve native read, control, evidence, and verification validation", () => {
  const pairs = [
    [
      ["apex_harness_sessions", { source: "claude-cli", operation: "capabilities", dryRun: true }],
      ["apex_claude_agents", { verb: "capabilities", dryRun: true }],
    ],
    [
      ["apex_harness_sessions", { source: "cursor-api", operation: "digest", dryRun: true }],
      ["apex_cursor_agents", { verb: "digest", dryRun: true }],
    ],
    [
      ["apex_harness_sessions", { source: "cursor-api", operation: "digest", account: "a", dryRun: true }],
      ["apex_cursor_agents", { verb: "digest", account: "a", dryRun: true }],
    ],
    [
      ["apex_harness_control", { provider: "grok-cloud", operation: "start", prompt: "Fixture", dryRun: true }],
      ["apex_grok_control", { operation: "start", prompt: "Fixture", dryRun: true }],
    ],
    [
      ["apex_verify", { operation: "select_specs", files: ["js/ui/hud.js"], dryRun: true }],
      ["apex_select_specs", { files: ["js/ui/hud.js"], dryRun: true }],
    ],
    [
      ["apex_evidence", { operation: "compare", before: samplePng, after: samplePng, heatmap: false, outputLevel: "full" }],
      ["apex_evidence_compare", { before: samplePng, after: samplePng, heatmap: false }],
    ],
  ];
  const responses = callTools(pairs.flat()).map(result => result.body);
  for (let i = 0; i < responses.length; i += 2) {
    const stable = ({ durationMs: _, ...rest }) => rest;
    assert.deepEqual(stable(responses[i]), stable(responses[i + 1]), pairs[i / 2][0][0]);
  }
  const rejected = callTools([
    ["apex_harness_control", { provider: "claude-code", operation: "cancel", dryRun: true }],
    ["apex_harness_control", { provider: "grok-cloud", operation: "start", prompt: "Fixture", ref: "HEAD", dryRun: true }],
    ["apex_harness_sessions", { source: "cursor-api", operation: "digest", account: "Not An Alias", dryRun: true }],
    ["apex_harness_sessions", { source: "scoped", operation: "digest", dryRun: true }],
    ["apex_verify", { operation: "fast", since: "HEAD~1", staged: true, dryRun: true }],
    ["apex_pick_tests", { since: "HEAD~1", staged: true, dryRun: true }],
    ["apex_job_start", { kind: "verify_change_fast", since: "HEAD~1", staged: true, dryRun: true }],
  ]);
  assert.ok(rejected.every(result => result.body.error === "bad_args"));
});

test("survey dry-run reports effective session cleanup and rejects out-of-range seeds", () => {
  const base = { track: "portimao", preset: "custom", fracs: [0.2], async: false, dryRun: true };
  const results = callTools([
    ["apex_shot_survey", { ...base, profile: "preview", keepSession: true }],
    ["apex_shot_survey", { ...base, keepSession: true }],
    ["apex_shot_survey", { ...base, closeSession: false }],
    ["apex_shot_survey", { ...base, seed: 4294967295 }],
    ["apex_shot_survey", { ...base, seed: 4294967296 }],
  ]).map(result => result.body);
  const [job, syncKeep, syncNoClose, maxSeed, invalidSeed] = results;
  assert.deepEqual([job.asyncDefault, job.options.closeSession, job.options.keepSession], [true, true, false]);
  assert.deepEqual([syncKeep.asyncDefault, syncKeep.options.closeSession, syncKeep.options.keepSession], [false, false, true]);
  assert.deepEqual([syncNoClose.asyncDefault, syncNoClose.options.closeSession, syncNoClose.options.keepSession], [false, false, true]);
  assert.equal(maxSeed.options.seed, 4294967295);
  assert.equal(invalidSeed.error, "bad_args");
});

test("apex_ui_fit / apex_ui_shot refuse an id the audit does not know instead of ok:true, out:null", () => {
  const [menu, typo, vp] = callTools([
    ["apex_ui_fit", { screen: "menu" }],
    ["apex_ui_shot", { screen: "settngs" }],
    ["apex_ui_fit", { screen: "settings", viewport: "phone-landscape-844x390" }],
  ]).map((r) => r.body);
  for (const b of [menu, typo, vp]) { assert.equal(b.ok, false); assert.equal(b.error, "bad_args"); }
  assert.match(typo.fix, /Did you mean settings\?/);
  assert.match(vp.fix, /ios-iphone-landscape-844/, "the phone-landscape id is in the list");
});

test("apex_hud_shot aliases layout-audit viewport ids and did-you-means a near miss", () => {
  const cases = [
    ["ios-iphone-landscape-844", "phone-landscape-844x390"],
    ["ios-iphone-landscape", "ios-iphone-landscape"],
    ["ios-iphone-portrait", "ios-iphone-portrait"],
    ["ios-iphone-landscape-safari", "ios-iphone-landscape-safari"],
    ["bryce-portrait", "bryce-393x852"],
  ];
  const results = callTools(cases.map(([device]) => ["apex_hud_shot", { device, dryRun: true }]));
  for (const [i, { body }] of results.entries()) {
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.equal(body.argv[body.argv.indexOf("--device") + 1], cases[i][1]);
  }
  const miss = callTools([["apex_hud_shot", { device: "phone-landscape-844", dryRun: true }]])[0].body;
  assert.equal(miss.ok, false);
  assert.equal(miss.error, "bad_args");
  assert.match(miss.fix, /Did you mean "phone-landscape-844x390"\?/, miss.fix);
});

test("menu and HUD shots resolve shared viewport names to the same CSS dimensions", async () => {
  const { VIEWPORTS } = await import("../../tools/ui/menu-screens.mjs");
  const { DEVICES } = await import("../../tools/lib/hud-survey-matrix.mjs");
  const names = ["ios-iphone-landscape", "ios-iphone-landscape-safari", "ios-iphone-portrait", "ios-iphone-landscape-844",
    "bryce-standalone", "bryce-safari", "ios-ipad-landscape", "ios-ipad-portrait",
    "desktop-1280x800", "desktop-1440x900", "desktop-1920x1080", "desktop-windowed-1920x937"];
  const results = callTools(names.flatMap((name) => [
    ["apex_ui_shot", { screen: "title", viewport: name, dryRun: true }],
    ["apex_hud_shot", { device: name, dryRun: true }],
  ]));
  for (const [i, name] of names.entries()) {
    const menu = results[2 * i].body, hud = results[2 * i + 1].body;
    assert.deepEqual(menu.argv.filter(arg => arg.startsWith("--viewport=")), [`--viewport=${name}`]);
    const device = DEVICES[hud.argv[hud.argv.indexOf("--device") + 1]];
    const [, context, , , owner] = VIEWPORTS.find(([id]) => id === name);
    assert.deepEqual({ width: device.w, height: device.h }, context.viewport, name);
    assert.equal(device.owner, owner?.bryce, name);
  }
});

test("explicit legacy HUD devices keep their original sizes", async () => {
  const { DEVICES } = await import("../../tools/lib/hud-survey-matrix.mjs");
  const cases = [["phone-landscape-844x390", 844, 390], ["phone-short-734x343", 734, 343],
    ["phone-portrait-390x844", 390, 844], ["desktop-1280", 1280, 720], ["desktop-1920", 1920, 1080],
    ["tablet-1180x820", 1180, 820]];
  const shots = callTools(cases.map(([device]) => ["apex_hud_shot", { device, dryRun: true }]));
  for (const [i, [id, w, h]] of cases.entries()) {
    const { argv } = shots[i].body;
    assert.equal(argv[argv.indexOf("--device") + 1], id);
    assert.deepEqual([DEVICES[id].w, DEVICES[id].h], [w, h], id);
  }
});

test("image and inlineImage are aliases across shot / ui_shot / hud_shot", () => {
  const hud = callTools([["apex_hud_shot", { image: true, dryRun: true }]])[0].body;
  assert.equal(hud.ok, true, `hud image→inlineImage: ${JSON.stringify(hud)}`);
  const ui = callTools([["apex_ui_shot", { screen: "title", inlineImage: true, dryRun: true }]])[0].body;
  assert.equal(ui.ok, true, `ui_shot inlineImage→image: ${JSON.stringify(ui)}`);
  const shot = callTools([["apex_shot", { track: "monza", inlineImage: false, dryRun: true }]])[0].body;
  assert.equal(shot.ok, true, `shot inlineImage→image: ${JSON.stringify(shot)}`);
});

test("apex_job_status {} is bounded: newest first, limit, state filter, total", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-test-"));
  try {
    const dir = path.join(fake, "artifacts/logs/apex-jobs");
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 1; i <= 5; i++) {
      fs.writeFileSync(path.join(dir, `${jid("float_all", i)}.json`), JSON.stringify({ id: jid("float_all", i), kind: "float_all", state: i % 2 ? "done" : "failed", exit: i % 2 ? 0 : 1,
        started: 1000 * i, ended: Date.now() - 5, argv: [], log: `artifacts/logs/apex-jobs/${jid("float_all", i)}.log`, stderr: "" }));   // recent: older than 7 days is pruned
    }
    const toolResult = (b) => ({ content: [{ type: "text", text: JSON.stringify(b) }] });
    const x = createExtras({ ROOT: fake, toolResult, refuse: (e, m, f) => toolResult({ ok: false, error: e, message: m, fix: f }), acquireLock: () => null, releaseLock() {},
      occupancyRefuse: () => null, assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, splitOut, log() {}, mockMode: () => false });
    const list = (a) => JSON.parse(x.handlers.apex_job_status(a).content[0].text);
    const two = list({ limit: 2 });
    assert.deepEqual(two.jobs.map((j) => j.jobId), [jid("float_all", 5), jid("float_all", 4)], "newest first");
    assert.equal(two.total, 5);
    assert.match(two.hint, /3 older job\(s\) not shown/);
    const failed = list({ state: "failed" });
    assert.deepEqual(failed.jobs.map((j) => j.jobId), [jid("float_all", 4), jid("float_all", 2)]);
    assert.equal(failed.hint, undefined, "nothing hidden, no hint");
  } finally { fs.rmSync(fake, { recursive: true, force: true }); }
});

test("apex_job_status {} prunes manifests older than 7 days and re-judges a pre-.exit failed job whose log says ok:true", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-test-"));
  try {
    const rel = "artifacts/logs/apex-jobs";
    const dir = path.join(fake, rel);
    fs.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const ids = { "old-done": jid("float_all", 1), "old-failed": jid("float_all", 2), "stale-failed": jid("float_all", 3),
      "real-failed": jid("float_all", 4), "exit-failed": jid("float_all", 5), "old-cancelled": jid("float_all", 6) };
    const names = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
    const mk = (name, state, ended, logText, exitText) => {
      const id = ids[name];
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, kind: "float_all", state, exit: state === "done" ? 0 : 1, started: ended - 10, ended, argv: [], log: `${rel}/${id}.log`, stderr: `${rel}/${id}.err` }));
      fs.writeFileSync(path.join(dir, `${id}.log`), logText);
      fs.writeFileSync(path.join(dir, `${id}.err`), "");
      if (exitText != null) fs.writeFileSync(path.join(dir, `${id}.exit`), exitText);
    };
    const old = now - 8 * 86400000;
    mk("old-done", "done", old, "{}", "0");
    mk("old-failed", "failed", old, "{}", "1");
    mk("old-cancelled", "cancelled", old, "{}", "1");
    fs.writeFileSync(path.join(dir, `${ids["old-cancelled"]}.cancelled`), JSON.stringify({
      state: "cancelled", ended: old, cleanup: { complete: true, pids: [] },
    }));
    mk("stale-failed", "failed", now - 1000, 'noise\n{"ok": true, "n": 3}\n');   // no .exit, log says ok:true
    mk("real-failed", "failed", now - 2000, '{"ok": false}\n');                   // no .exit, log says ok:false
    mk("exit-failed", "failed", now - 3000, '{"ok": true}\n', "1");               // has .exit: trust it
    const toolResult = (b) => ({ content: [{ type: "text", text: JSON.stringify(b) }] });
    const x = createExtras({ ROOT: fake, toolResult, refuse: (e, m, f) => toolResult({ ok: false, error: e, message: m, fix: f }), acquireLock: () => null, releaseLock() {},
      occupancyRefuse: () => null, assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, splitOut, log() {}, mockMode: () => false });
    const res = JSON.parse(x.handlers.apex_job_status({}).content[0].text);
    const state = Object.fromEntries(res.jobs.map((j) => [names[j.jobId], j.state]));
    assert.deepEqual(state, { "stale-failed": "done", "real-failed": "failed", "exit-failed": "failed" });
    assert.equal(res.total, 3);
    const retired = ["done", "failed", "cancelled"].map((state) => ({ id: ids[`old-${state}`], state, ended: old }));
    const expiredFiles = fs.readdirSync(dir).filter((file) => retired.some(({ id }) => file.startsWith(`${id}.`)));
    assert.deepEqual(expiredFiles.sort(), retired.map(({ id }) => `${id}.retired`).sort(),
      "expired manifests, logs, stderr, exit receipts and cancellation markers are gone");
    for (const receipt of retired) {
      const bytes = fs.readFileSync(path.join(dir, `${receipt.id}.retired`));
      assert.ok(bytes.length <= 256, "retirement receipts stay within the reader's bound");
      assert.deepEqual(JSON.parse(bytes), receipt);
    }
    assert.ok(fs.existsSync(path.join(dir, `${ids["real-failed"]}.log`)), "recent jobs keep their files");
  } finally { fs.rmSync(fake, { recursive: true, force: true }); }
});

// 2026-10-10: serve-http (127.0.0.1:3713 /mcp + /healthz) had no test. Real process, a FREE port (APEX_MCP_HTTP_PORT), mock mode.
test("serve-http answers /healthz and a JSON-RPC tools/list on loopback, then stops", async () => {
  const net = await import("node:net");
  const http = await import("node:http");
  const port = await new Promise((res, rej) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [MCP, "serve-http"], { cwd: ROOT, env: { ...cleanEnv(), APEX_MCP_MOCK: "1", APEX_MCP_HTTP_PORT: String(port) }, stdio: ["ignore", "ignore", "pipe"] });
  const req = (method, urlPath, body) => new Promise((res, rej) => {
    const r = http.request({ host: "127.0.0.1", port, path: urlPath, method, headers: body ? { "Content-Type": "application/json" } : {} }, (m) => {
      let d = ""; m.on("data", (c) => (d += c)); m.on("end", () => res({ status: m.statusCode, body: d ? JSON.parse(d) : null }));
    });
    r.on("error", rej); if (body) r.write(JSON.stringify(body)); r.end();
  });
  try {
    let health = null;
    const healthTries = Math.max(60, Math.ceil(scaledMs(15000) / 250));
    for (let i = 0; i < healthTries && !health; i++) {
      try { health = await req("GET", "/healthz"); } catch { await new Promise((r) => setTimeout(r, 250)); }
    }
    assert.ok(health, "serve-http never answered /healthz");
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.bind, "127.0.0.1", "loopback only, never 0.0.0.0");
    assert.ok(health.body.tools >= 28, `tools ${health.body.tools}`);
    const list = await req("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" });
    assert.equal(list.status, 200);
    assert.ok(list.body.result.tools.some((t) => t.name === "apex_status"));
    const bad = await req("POST", "/mcp", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "apex_shot", arguments: { track: "monza", fracc: 1 } } });
    assert.match(JSON.parse(bad.body.result.content[0].text).fix, /Did you mean "frac"/, "the same self-explaining refusals over HTTP");
    assert.equal((await req("GET", "/nope")).status, 404);
  } finally { child.kill("SIGTERM"); }
});

test("serve-http prints EADDRINUSE and exits 1", async () => {
  const http = await import("node:http");
  const held = http.createServer();
  await new Promise((resolve) => held.listen(0, "127.0.0.1", resolve));
  const port = held.address().port;
  const child = spawn(process.execPath, [MCP, "serve-http"], {
    cwd: ROOT,
    env: { ...cleanEnv(), APEX_MCP_MOCK: "1", APEX_MCP_HTTP_PORT: String(port) },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  try {
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`serve-http still running\n${stderr}`)), scaledMs(20000));
      child.on("exit", (c) => { clearTimeout(timer); resolve(c); });
    });
    assert.equal(code, 1, stderr);
    assert.equal(stderr.split("EADDRINUSE").length > 1, true, stderr);
    assert.equal(stderr.split("Unhandled 'error' event").length, 1, stderr);
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => held.close(resolve));
  }
});

// 2026-10-10: "2 jobs already running" sent the caller to a second call to learn which.
test("jobs_busy names the running jobs and the limit", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-test-"));
  try {
    const dir = path.join(fake, "artifacts/logs/apex-jobs");
    fs.mkdirSync(dir, { recursive: true });
    for (const [id, kind] of [[jid("hud_survey", 1), "hud_survey"], [jid("frame_fleet", 2), "frame_fleet"]]) {
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, kind, state: "running", exit: null, pid: process.pid, started: Date.now() - 5000, argv: [], log: `artifacts/logs/apex-jobs/${id}.log`, stderr: "" }));
    }
    const toolResult = (b) => ({ content: [{ type: "text", text: JSON.stringify(b) }] });
    const x = createExtras({ ROOT: fake, toolResult, refuse: (e, m, f) => toolResult({ ok: false, error: e, message: m, fix: f }), acquireLock: () => null, releaseLock() {},
      occupancyRefuse: () => null, assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, splitOut, log() {}, mockMode: () => false });
    const r = JSON.parse(x.handlers.apex_job_start({ kind: "verify_all" }).content[0].text);
    assert.equal(r.error, "jobs_busy");
    assert.match(r.message, /hud_survey-t1-1-000000000001 \(hud_survey, \d+s\)/);
    assert.match(r.message, /frame_fleet-t2-1-000000000002 \(frame_fleet, \d+s\)/);
    assert.match(r.fix, /At most 2 run at once/);
  } finally { fs.rmSync(fake, { recursive: true, force: true }); }
});

// apex_catalog: one read for every id the tools accept; it reads the tools' own schemas, so it cannot drift.
test("apex_catalog lists the ids the other tools accept, from their own schemas and the UI audit catalogs", () => {
  const r = callCli("apex_catalog", { limit: 100 });
  assert.equal(r.status, 0, r.stderr);
  const b = JSON.parse(r.stdout);
  assert.equal(b.ok, true);
  const list = JSON.parse(spawnSync(process.execPath, [MCP, "list-tools"], { encoding: "utf8", cwd: ROOT }).stdout);
  const enumOf = (tool, prop) => list.find((t) => t.name === tool).inputSchema.properties[prop].enum;
  assert.deepEqual(b.tracks, enumOf("apex_shot", "track"));
  assert.deepEqual(b.hudDevices, enumOf("apex_hud_shot", "device"));
  assert.deepEqual(b.shotPresets, enumOf("apex_shot_survey", "preset"));
  assert.ok(b.uiScreens.includes("settings") && b.uiViewports.includes("ios-iphone-landscape"), "the UI audit's catalogs");
  assert.ok(b.jobKinds.includes("ui_matrix") && b.jobKinds.includes("float_all"));
  assert.ok(!b.uiViewports.includes("phone-landscape-844x390"), "the two viewport families stay distinct");
});
test("apex_agent advertises and forwards its supported atmosphere options", () => {
  const [listed] = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }]);
  const { properties } = listed.result.tools.find(tool => tool.name === "apex_agent").inputSchema;
  assert.deepEqual(properties.weather.enum, ["dry", "wet", "rain", "overcast", "fog"]);
  assert.deepEqual(properties.tod.enum, ["dawn", "day", "dusk", "night"]);

  const common = { track: "monza", command: "atmosphere", vm: true, dryRun: true };
  const [valid, omitted, storm, blank, noon] = callTools([
    ["apex_agent", { ...common, weather: "rain", tod: "dusk" }],
    ["apex_agent", common],
    ["apex_agent", { ...common, weather: "storm" }],
    ["apex_agent", { ...common, weather: "" }],
    ["apex_agent", { ...common, tod: "noon" }],
  ]).map(result => result.body);
  const { argv } = valid;
  assert.equal(argv[argv.indexOf("--weather") + 1], "rain");
  assert.equal(argv[argv.indexOf("--tod") + 1], "dusk");
  assert.deepEqual(omitted.argv.filter(arg => arg === "--weather" || arg === "--tod"), []);
  for (const rejected of [storm, blank, noon]) assert.equal(rejected.error, "bad_args");
});

test("shot surveys take the authored location ids shot-survey.mjs --list-locations prints (apex_locations left 2026-11-03)", async () => {
  // The catalog is a plain CLI now: the same listSurveyLocations the CLI prints feeds apex_shot_survey.location.
  const { listSurveyLocations } = await import("../../tools/lib/survey-scenarios.mjs");
  assert.ok(listSurveyLocations("monaco").some((l) => l.id === "monaco/turn-1"));
  assert.ok(listSurveyLocations("spa").some((l) => l.id === "spa/eau-rouge" && l.aliases.includes("eau rouge")));
  const plan = JSON.parse(callCli("apex_shot_survey", { track: "monaco", location: "monaco/turn-1",
    angles: ["apex"], dryRun: true }).stdout);
  assert.equal(plan.shots[0].location, "monaco/turn-1");
  assert.equal(plan.options.profile, 'preview');
  const batch = JSON.parse(callCli('apex_shot_survey', { tracks: ['monaco', 'spa'],
    locations: ['monaco/turn-1', 'spa/eau-rouge'], angles: ['overview'], dryRun: true }).stdout);
  assert.equal(batch.ok, true);
  assert.equal(batch.plans.spa.shots[0].location, 'spa/eau-rouge');
  assert.equal(batch.plans.monaco.shots[0].location, 'monaco/turn-1');
  assert.equal(batch.options.profile, 'preview');
  const comparison = JSON.parse(callCli('apex_shot_survey', { track: 'monaco', location: 'monaco/turn-1', profile: 'comparison', dryRun: true }).stdout);
  assert.equal(comparison.options.profile, 'comparison');
});

test("Apex and the raw CLI sum each prepared survey track's shot count", () => {
  const tracks = ["spa", "monaco"];
  const firstLocations = ["spa/eau-rouge", "monaco/turn-1"];
  for (const [locations, counts, estimateMs] of [
    [firstLocations, [3, 3], 150000],
    [[...firstLocations, "spa/la-source"], [6, 3], 195000],
  ]) {
    const cli = spawnSync(process.execPath, [path.join(ROOT, "tools/shot/shot-survey.mjs"), "--tracks", tracks.join(","),
      "--locations", locations.join(","), "--gl", "swiftshader", "--dry-run"], { cwd: ROOT, encoding: "utf8", env: cleanEnv(), timeout: scaledMs(60000) });
    const mcp = callCli("apex_shot_survey", { tracks, locations, dryRun: true });
    for (const result of [cli, mcp]) {
      assert.equal(result.status, 0, result.stderr);
      const body = JSON.parse(result.stdout);
      assert.equal(body.ok, true);
      assert.deepEqual(tracks.map((track) => body.plans[track].shots.length), counts);
      assert.equal(body.estimateMs, estimateMs);
    }
  }
});

test('custom survey collection flows through the location catalog and async job argv', async () => {
  const { design } = await import('../helpers/editor-vm.mjs');
  const { loadSurveyDesigns } = await import('../../tools/lib/custom-survey-locations.mjs');
  const { listSurveyLocations } = await import('../../tools/lib/survey-scenarios.mjs');
  // designs is read only under artifacts/ or scratch/
  fs.mkdirSync(path.join(ROOT, 'scratch'), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, 'scratch', 'mcp-custom-survey-')), file = path.join(dir, 'designs.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ format: 'apex26.tracks', v: 1, items: [design({ props: [{ kind: 'pond', s: .25, side: 1, gap: 40 }] })] }));
    const custom = loadSurveyDesigns(file);
    const id = custom.designs[0].id;
    const locations = listSurveyLocations(id, custom);
    assert.equal(locations[0].id, `${id}/pond-1`);
    const plan = JSON.parse(callCli('apex_shot_survey', { track: id, designs: file, location: `${id}/pond-1`, angles: ['overhead'], dryRun: true }).stdout);
    assert.equal(plan.ok, true);
    assert.equal(plan.options.profile, 'preview');
    assert.deepEqual(plan.shots[0].target, locations[0].target);
    const cli = spawnSync(process.execPath, [path.join(ROOT, "tools/shot/shot-survey.mjs"), "--track", id, "--designs", file,
      "--location", `${id}/pond-1`, "--angles", "overhead", "--gl", "swiftshader", "--dry-run"],
    { cwd: ROOT, encoding: "utf8", env: cleanEnv(), timeout: scaledMs(60000) });
    assert.equal(cli.status, 0, cli.stderr);
    const local = JSON.parse(cli.stdout);
    assert.deepEqual(local.tracks, [id]);
    assert.deepEqual(local.shots, plan.shots);
    const { buildTrackShotSurveyPlan } = await import('../../tools/lib/track-shot-survey.mjs');
    const selected = buildTrackShotSurveyPlan({ preset: 'quick' }).shots[0].name;
    const job = JSON.parse(callCli('apex_job_start', { kind: 'shot_survey', track: id, designs: file, preset: 'quick', select: [selected], profile: 'preview', dryRun: true }).stdout);
    assert.equal(job.ok, true);
    assert.equal(job.argv[job.argv.indexOf('--designs') + 1], file);
    assert.equal(job.argv[job.argv.indexOf('--profile') + 1], 'preview');
    assert.equal(job.argv[job.argv.indexOf('--select') + 1], selected);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A misspelled key used to hide behind "tool needs <required>" / the anyOf message; the typo is the likelier mistake.
test("a misspelled key is reported with a did-you-mean before the missing required argument", () => {
  const msg = (name, args) => { const b = JSON.parse(callCli(name, args).stdout); return `${b.message} | ${b.fix}`; };
  assert.match(msg("apex_unit_test", { fil: "x" }), /unknown argument fil \| Did you mean "file"\?/);
  assert.match(msg("apex_graph_parity", { bse: "HEAD", id: "monza" }), /unknown argument bse \| Did you mean "base"\?/);
  assert.match(msg("apex_shot_survey", { trak: "monza" }), /unknown argument trak \| Did you mean "track"\?/);
  // No typo: the missing required argument is still named.
  assert.match(msg("apex_unit_test", {}), /tool needs file \| Pass "file"/);
});

// apex_verify_change_fast is ~10 min (tooling-fast on one job): past the host cap and its own 600 s. It runs as a job.
test("apex_verify_change_fast routes to a background verify_change_fast job, pinned --fast --json, sync:true opts out", () => {
  const body = (r) => JSON.parse(r.stdout);
  const job = body(callCli("apex_job_start", { kind: "verify_change_fast", since: "HEAD~1", dryRun: true }));
  assert.equal(job.ok, true);
  assert.deepEqual(job.argv.slice(1).map((a) => a.replace(/^.*\/tools\//, "tools/")), ["tools/ci/verify-change.mjs", "--fast", "--json", "--since", "HEAD~1"]);
  const staged = body(callCli("apex_job_start", { kind: "verify_change_fast", staged: true, dryRun: true }));
  assert.equal(staged.ok, true);
  assert.deepEqual(staged.argv.slice(-3), ["--fast", "--json", "--staged"]);
  assert.equal(job.browser, false, "a tree job: no browser lock");
  assert.match(body(callCli("apex_job_start", { kind: "verify_change_fast", since: "--wait", dryRun: true })).message, /may not start with a CLI flag|since must be a git ref/);
  // The tool: dryRun keeps its plan; a real call routes (mock mode: no process is started).
  assert.equal(body(callCli("apex_verify_change_fast", { dryRun: true })).out.plan, true);
  const routed = body(callCli("apex_verify_change_fast", { since: "HEAD~1" }, { APEX_MCP_MOCK: "1" }));
  assert.equal(routed.routed, "apex_job_start verify_change_fast", JSON.stringify(routed));
  assert.equal(routed.kind, "verify_change_fast");
  assert.match(routed.hint, /apex_job_status/);
  // sync:true is still accepted (it blocks); its dryRun shows the same pinned argv.
  const sync = body(callCli("apex_verify_change_fast", { since: "HEAD~1", sync: true, dryRun: true }));
  assert.ok(sync.argv.includes("--fast") && sync.argv.includes("--json") && !sync.argv.includes("--wait"));
});

test("fast verification binds sync, durable and recovered verdicts to complete producer output", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const { fastVerificationCallResult } = await import("../../tools/mcp/fast-verification-receipt.mjs");
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-test-"));
  try {
    fs.mkdirSync(path.join(fake, "tools", "ci"), { recursive: true });
    fs.mkdirSync(path.join(fake, "tools", "track"), { recursive: true });
    fs.writeFileSync(path.join(fake, "tools/track/verify-track.cjs"), "process.exit(2);\n");
    const toolResult = (body, { isError = false } = {}) => ({ content: [{ type: "text", text: JSON.stringify(body) }], ...(isError || body.ok === false ? { isError: true } : {}) });
    const refuse = (error, message, fix) => toolResult({ ok: false, error, message, fix });
    const fixture = () => createExtras({ ROOT: fake, toolResult, refuse, acquireLock: () => null, releaseLock() {}, occupancyRefuse: () => null,
      assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, splitOut, log() {}, mockMode: () => false });
    const x = fixture();
    const recovered = fixture().handlers.apex_job_status;
    const body = (r) => JSON.parse(r.content[0].text);
    const verify = (verdict, extra = {}) => ({ verdict, selection: "matched", files: 1,
      phases: [{ name: "cache", ok: true }], batches: [], notRun: [], ...extra });
    const settle = async (jobId) => body(await x.handlers.apex_job_status({ jobId, wait: 30, image: false }));
    for (const [exit, stdout, expected] of [
      [0, JSON.stringify(verify("pass")), "done"],
      [2, JSON.stringify(verify("partial", { notRun: ["browser"] })), "done"],
      [2, JSON.stringify(verify("nothing-ran", { selection: "none", files: 0, phases: [] })), "done"],
      [2, JSON.stringify({ verdict: "no-deploy-base", error: "no deploy base" }), "failed"],
      [2, "", "failed"],
      [2, "{", "failed"],
      [2, JSON.stringify({ verdict: "partial" }), "failed"],
      [0, JSON.stringify(verify("partial")), "failed"],
      [2, JSON.stringify(verify("pass")), "failed"],
    ]) {
      const parsed = splitOut(stdout).out;
      const sync = fastVerificationCallResult({ exit, ok: exit === 0, out: parsed, stderr: "fixture stderr" });
      assert.equal(sync.ok, expected === "done", stdout);
      assert.equal(sync.out, parsed, "retain the producer verdict");
      assert.equal(sync.stderr, "fixture stderr");

      fs.writeFileSync(path.join(fake, "tools/ci/verify-change.mjs"),
        `process.stdout.write(${JSON.stringify(stdout)}); process.stderr.write("fixture stderr"); process.exit(${exit});\n`);
      const jobId = body(x.handlers.apex_job_start({ kind: "verify_change_fast" })).jobId;
      const result = await settle(jobId);
      assert.equal(result.state, expected, JSON.stringify(result));
      assert.equal(result.exit, exit);
      assert.deepEqual(result.out ?? null, parsed);
      const manifest = path.join(fake, "artifacts", "logs", "apex-jobs", `${jobId}.json`);
      const saved = JSON.parse(fs.readFileSync(manifest, "utf8"));
      delete saved.fastVerificationValidated;
      for (const state of ["running", "done"]) {
        // Simulate a caller lost before the exit callback and an older false completion.
        fs.writeFileSync(manifest, JSON.stringify({ ...saved, state }));
        assert.equal(body(recovered({ jobId, detail: "summary" })).statusNeedsDetail, true);
        assert.equal(body(await recovered({ jobId, image: false })).state, expected, stdout);
        assert.equal(body(recovered({ jobId, detail: "summary" })).state, expected);
      }
    }
    // The same exit 2 from another kind is a failure.
    const other = await settle(body(x.handlers.apex_job_start({ kind: "verify_all" })).jobId);
    assert.equal(other.state, "failed", JSON.stringify(other));
  } finally { fs.rmSync(fake, { recursive: true, force: true }); }
});

// ui_fit / ui_shot / ci_status / rotate_markings_check refine a CLI body by rewriting content[0].text; the spec's primary
// channel is structuredContent, which used to keep the raw CLI body (ui_fit: no `clean`; ci_status: out null).
test("syncStructured makes structuredContent match the refined text body, and leaves consistent results alone", async () => {
  const { syncStructured } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const stale = { content: [{ type: "text", text: JSON.stringify({ ok: true, out: { clean: true } }) }], structuredContent: { ok: true, out: { rows: [1] } } };
  assert.deepEqual(syncStructured(stale).structuredContent, { ok: true, out: { clean: true } });
  const same = { content: [{ type: "text", text: JSON.stringify({ ok: true }) }], structuredContent: { ok: true } };
  assert.deepEqual(syncStructured(same).structuredContent, { ok: true });
  // No structuredContent (a refusal-free text result) and non-JSON text are untouched.
  const bare = { content: [{ type: "text", text: "not json" }], structuredContent: { ok: true, keep: 1 } };
  assert.deepEqual(syncStructured(bare).structuredContent, { ok: true, keep: 1 });
  assert.deepEqual(syncStructured({ content: [{ type: "text", text: "{}" }] }), { content: [{ type: "text", text: "{}" }] });
});

// 2026-10-10: async surveys silently dropped `cams` (and cam/az/el/dist/h/side/hud/shots/cols/sheetName) and still said ok.
// This is the class guard: for every optional argument of every dry-run-able tool, SOME value must change the dry-run plan (or the
// call must be refused as invalid), unless the argument is exempt below WITH a reason. A new argument that does nothing fails here
// until it is wired or exempted; an exemption that has become unnecessary fails too, so the table cannot rot.
const ARG_BASES = {
  apex_ui_inspect: [{ screen: "title" }],
  apex_ui_diff: [{ before: "scratch/before.json", after: "scratch/after.json" }],
  apex_ui_mission_plan: [{ mission: "first-race" }],
  apex_garage_plan: [{}],
  apex_catalog: [{ section: "parts" }],
  apex_shot: [{ track: "monza" }],
  apex_agent: [{ track: "monza" }],
  apex_eval: [{ track: "monza", expr: "1" }],
  apex_frame_report: [{ track: "monza" }],
  apex_hud_shot: [{ track: "monza" }],
  apex_hud_survey: [{}],
  apex_shot_survey: [{ track: "monza" }, { track: "monza", async: false }],
  apex_ui_fit: [{ screen: "title" }],
  apex_ui_shot: [{ screen: "title" }],
  apex_unit_test: [{ file: "tests/unit/a11y-pwa-pass.test.mjs" }],
  apex_select_specs: [{ since: "HEAD~1" }],
  apex_graph_parity: [{ base: "HEAD", id: "monza" }],
  apex_pick_tests: [{}],
  apex_viewer: [{}],
  apex_garage: [{ op: "open", team: "ferrari" }, { op: "team", team: "mercedes" }, { op: "design" }, { op: "design", design: { stripe: "#ffffff" } }, { op: "shot" }, { op: "sheet" }],   // each op reads its own keys; base only with a design
  apex_track: [{ op: "survey", track: "monza" }, { op: "survey", track: "monza", count: 1 }, { op: "shot" }, { op: "eval" }],
  apex_job_start: [
    { kind: "shot_survey", track: "monza" }, { kind: "survey_track", track: "monza" },
    { kind: "capture_shot", track: "monza" }, { kind: "graph_parity_all", base: "HEAD" },
    { kind: "flicker_gate" }, { kind: "livery_contrast" }, { kind: "ui_matrix" },
    { kind: "profile" }, { kind: "parts_sweep" }, { kind: "verify_change_fast" },
  ],
};
const ARG_EXEMPT = {
  "apex_hud_shot.async": "routing only: job vs inline; never part of the pinned argv",
  "apex_hud_shot.inlineImage": "output only: attach the PNG inline; not part of the pinned argv",
  "apex_hud_survey.async": "routing only: job vs inline; never part of the pinned argv",
  "apex_select_specs.full": "reply shaping only (slimBody): keeps shard spec lists; never part of the argv",
  "apex_unit_test.full": "reply shaping only (slimBody): keeps the whole TAP stream; never part of the argv",
};
const ARG_ALWAYS = new Set(["dryRun", "target", "url", "image"]);   // transport / output flags of every tool
const argCandidates = (spec) => {
  if (spec.enum) return spec.enum;
  if (spec.type === "boolean") return [true, false];
  if (spec.type === "integer" || spec.type === "number") {
    const lo = spec.exclusiveMinimum != null ? spec.exclusiveMinimum + 1 : (spec.minimum ?? 0) + 1;
    return [lo, lo + 1];
  }
  if (spec.type === "array") return spec.items?.enum ? [[spec.items.enum[0]], [spec.items.enum.at(-1)]] : [spec.items?.type === "number" ? [0.3] : spec.items?.type === "object" ? [{}] : ["a"]];
  if (spec.type === "object") return [{ a: 1 }];
  return [spec.pattern ? "probe-1" : "probe"];
};
test("every optional argument of every dry-run-able tool changes the plan (or is exempt with a reason)", () => {
  const tools = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }]).find((m) => m.id === 1).result.tools;
  const cases = [];
  for (const t of tools) {
    const bases = ARG_BASES[t.name];
    if (!bases || !t.inputSchema.properties.dryRun) continue;
    for (const base of bases) {
      cases.push({ tool: t.name, base, key: null, args: base });
      for (const [k, spec] of Object.entries(t.inputSchema.properties)) {
        if (ARG_ALWAYS.has(k) || k in base) continue;
        for (const v of argCandidates(spec)) cases.push({ tool: t.name, base, key: k, args: { ...base, [k]: v } });
      }
    }
  }
  const norm = (b) => JSON.stringify(b, (k, v) => (k === "durationMs" ? undefined : v)).replace(/20\d\d-\d\d-\d\dT[\d.:-]+Z?/g, "T").replace(/-[a-z0-9]{8,}-\d+/g, "");
  const res = callTools(cases.map((c) => [c.tool, { ...c.args, dryRun: true }])).map((r) => r.body);
  const baseline = new Map();
  cases.forEach((c, i) => { if (c.key === null) baseline.set(c.tool + JSON.stringify(c.base), res[i]); });
  const used = new Map();   // "tool.key" -> true once any case under any base shows an effect or a validation refusal
  cases.forEach((c, i) => {
    if (c.key === null) return;
    const id = `${c.tool}.${c.key}`;
    const b = res[i], bb = baseline.get(c.tool + JSON.stringify(c.base));
    const effect = b && (b.ok === false || (bb && norm(b) !== norm(bb)));
    if (!used.has(id)) used.set(id, false);
    if (effect) used.set(id, true);
  });
  const dead = [...used].filter(([id, u]) => !u && !(id in ARG_EXEMPT)).map(([id]) => id);
  assert.deepEqual(dead, [], "these optional arguments change nothing in the dry-run plan: wire them, or exempt each in ARG_EXEMPT with a reason");
  const stale = Object.keys(ARG_EXEMPT).filter((id) => used.get(id) === true || !used.has(id));
  assert.deepEqual(stale, [], "these exemptions are no longer needed (the argument now has an effect) or name no argument: remove them");
});

test("job admission and detailed help accept only fields consumed by the selected kind", () => {
  const capture = { kind: "capture_shot", track: "Bahrain", dryRun: true };
  const frame = { mode: "durable_frame", track: capture.track, dryRun: true };
  const refusals = [
    ...Object.entries({ gl: "llvmpipe", profile: "comparison", out: "scratch/schema-fixture" })
      .flatMap(([key, value]) => [
        ["apex_job_start", { ...capture, [key]: value }],
        ["apex_capture", { ...frame, options: { [key]: value } }],
      ]),
    ["apex_job_start", { kind: "verify_all", staged: true, dryRun: true }],
    ["apex_job_start", { kind: "capture_shot", dryRun: true }],
    ["apex_job_start", { kind: "graph_parity_all", dryRun: true }],
  ];
  const rejected = callTools(refusals).map(({ body }) => body);
  rejected.forEach((result, index) => {
    assert.equal(result.error, "bad_args", JSON.stringify(refusals[index]));
    assert.equal(Object.hasOwn(result, "argv"), false);
  });

  const [direct, wrapped, staged, help, generic, diagnostic] = callTools([
    ["apex_job_start", { ...capture, gpu: "llvmpipe" }],
    ["apex_capture", { ...frame, gpu: "llvmpipe" }],
    ["apex_job_start", { kind: "verify_change_fast", staged: true, dryRun: true }],
    ["apex_help", { tool: "apex_job_start", variant: "capture_shot" }],
    ["apex_help", { tool: "apex_job_start" }],
    ["apex_job_start", { kind: "renderer_probe", warm: 10, dryRun: true }],
  ]).map(({ body }) => body);
  assert.equal(diagnostic.error, "bad_args");
  for (const result of [direct, wrapped]) {
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.argv[3], "bahrain");
    assert.equal(result.argv[result.argv.indexOf("--gpu") + 1], "llvmpipe");
  }
  assert.deepEqual(staged.argv.slice(2), ["--fast", "--json", "--staged"]);
  assert.equal(help.variant, "capture_shot");
  assert.deepEqual(help.inputSchema.required, ["kind", "track"]);
  assert.deepEqual(help.inputSchema.properties.kind.enum, ["capture_shot"]);
  assert.deepEqual(help.inputSchema.properties.gpu.enum, ["swiftshader", "llvmpipe", "hardware", "lavapipe"]);
  for (const key of ["gl", "profile", "out", "staged"]) {
    assert.equal(Object.hasOwn(help.inputSchema.properties, key), false);
    assert.equal(Object.hasOwn(generic.inputSchema.properties, key), true);
  }
  assert.equal(Object.hasOwn(generic, "variants"), false);
  assert.equal(Object.hasOwn(generic.inputSchema, "anyOf"), false);
});

test("park placement keeps the driving camera unless helmet is requested", async () => {
  const { parseShotArgv } = await import("../../tools/shot/shot-jobs.mjs");
  const args = { kind: "capture_shot", track: "bahrain", view: "park", dryRun: true };
  const [plain, pinned, wrapped, orbit, invalid] = callTools([
    ["apex_job_start", args],
    ["apex_job_start", { ...args, raceCamera: "helmet" }],
    ["apex_capture", { mode: "durable_frame", track: args.track, options: { raceCamera: "helmet" }, dryRun: true }],
    ["apex_job_start", { ...args, view: "orbit", raceCamera: "helmet" }],
    ["apex_job_start", { ...args, raceCamera: "unknown" }],
  ]).map(result => result.body);
  for (const [result, raceCamera] of [[plain, undefined], [pinned, "helmet"], [wrapped, "helmet"]]) {
    assert.equal(result.ok, true, JSON.stringify(result));
    const [job] = parseShotArgv(result.argv.slice(3), ROOT).jobs;
    assert.deepEqual([job.cam, job.raceCamera], ["park", raceCamera]);
  }
  for (const result of [orbit, invalid]) assert.equal(result.error, "bad_args");
});

test("capture_shot admits typed render settings and rejects an invalid timeout", () => {
  const args = { kind: "capture_shot", track: "bahrain", view: "orbit", frac: 0.25,
    backend: "webgl2", gpu: "swiftshader", width: 640, height: 360, timeoutS: 90, dryRun: true };
  const [valid, invalid] = callTools([
    ["apex_job_start", args],
    ["apex_job_start", { ...args, timeoutS: 601 }],
  ]).map(result => result.body);
  assert.equal(valid.ok, true);
  assert.equal(valid.browser, true);
  assert.match(valid.argv[1], /\/capture-job\.mjs$/);
  assert.deepEqual(valid.argv.slice(2, 6), ["90", "bahrain", "0.25", "orbit"]);
  assert.match(valid.argv[6], /\/artifacts\/shot-jobs\/bahrain-[a-f0-9-]+\.png$/);
  assert.deepEqual(valid.argv.slice(7), ["--backend", "webgl2", "--gpu", "swiftshader",
    "--width", "640", "--height", "360", "--dpr", "1", "--tod", "day", "--clear"]);
  assert.equal(invalid.error, "bad_args");
});

// #8563 row 2: `out:"artifacts"` passed assertSafeOut, so a job wrote its cells straight into the shared root.
test("assertSafeOut refuses the bare artifacts/ and scratch/ roots but keeps paths inside them", async () => {
  const { assertSafeOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  for (const root of ["artifacts", "scratch", "artifacts/", "./scratch", "artifacts/x/.."]) {
    assert.throws(() => assertSafeOut(root), (e) => e.message === "path_escaped", root);
  }
  assert.equal(assertSafeOut("artifacts/hud-mock/x"), path.join(ROOT, "artifacts/hud-mock/x"));
  assert.equal(assertSafeOut("scratch/a.png"), path.join(ROOT, "scratch/a.png"));
  assert.throws(() => assertSafeOut("artifacts/../tools"), (e) => e.message === "path_escaped");
});

test("Cursor transcript deduplicates tool updates and separates tool outcomes from completed turns", async (t) => {
  const { readHarnessSessions } = await import("../../tools/mcp/apex-harness-sessions.mjs");
  const scratch = path.join(ROOT, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, "cursor-run-evidence-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const args of [["init", "-q"], ["config", "--local", "remote.origin.url", "https://github.com/apex/example.git"]]) {
    assert.equal(spawnSync("git", args, { cwd: root }).status, 0);
  }
  const sessionId = "bc-deadbeef-2222-4444-8888-000000000001";
  const runId = "run-cursor-fixture";
  const earlierRunId = "run-cursor-earlier";
  const frame = (event, payload) => `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  const update = (type, extra = {}) => frame("interaction_update", { type, ...extra });
  const end = (status = "FINISHED", id = runId) => update("turn-ended") + frame("result", { runId: id, status }) + frame("done", {});
  const tool = (callId, status, extra = {}) => frame("tool_call", { callId, name: "mcp", status, ...extra });
  const privateData = "an-opaque-fixture-value";
  const visible = frame("user", { text: "first" }) + frame("assistant", { text: "second" });
  let stream = visible + tool("call-1", "running") + update("tool-call-started", { callId: "call-1" }) +
    tool("call-1", "running", { args: { toolName: "apex_harness_issue", issue: privateData } }) +
    tool("call-1", "completed", { result: { success: { content: [{ text: privateData }] } } }) +
    update("tool-call-completed", { callId: "call-1" }) +
    tool("call-2", "completed", { args: { toolName: "other_tool" },
      result: { success: { content: [{ text: JSON.stringify({ ok: false, message: privateData }) }] } } }) + end();
  const readPaths = [];
  let earlierRunAgent = sessionId;
  const fetchImpl = async (url) => {
    readPaths.push(url.pathname);
    if (url.pathname.endsWith(`/${earlierRunId}/stream`)) return new Response(visible + end("FINISHED", earlierRunId));
    if (url.pathname.endsWith("/stream")) return new Response(stream);
    if (url.pathname.endsWith(`/${earlierRunId}`)) return Response.json({ id: earlierRunId, agentId: earlierRunAgent });
    return Response.json({ id: sessionId, latestRunId: runId, repos: [{ url: "https://github.com/apex/example" }] });
  };
  const read = (args = {}) => readHarnessSessions({ operation: "transcript", provider: "cursor-cloud", sessionId, limit: 1, ...args },
    { root, env: { CURSOR_API_KEY: "fixture" }, fetchImpl });
  const first = await read();
  const turn = { turnId: runId, status: "completed", toolCoverage: "complete", toolActivity: "observed", toolCalls: [
    { id: "call-1", name: "apex_harness_issue", status: "succeeded" },
    { id: "call-2", name: "other_tool", status: "failed" },
  ] };
  assert.deepEqual(first.evidence, { scope: "run", turns: [turn] });
  assert.deepEqual(first.items, [{ role: "user", text: "first" }]);
  assert.ok(!JSON.stringify(first).includes(privateData));
  const second = await read({ cursor: first.nextCursor });
  assert.deepEqual(second.items, [{ role: "assistant", text: "second" }]);
  assert.deepEqual(second.evidence, first.evidence);

  stream = visible + end();
  const noCalls = { ...turn, toolActivity: "none", toolCalls: [] };
  assert.deepEqual((await read()).evidence.turns, [noCalls]);
  assert.equal((await read({ cursor: first.nextCursor })).error, "stale_cursor", "tool evidence changed while text stayed the same");
  stream = visible + end("ERROR");
  assert.deepEqual((await read()).evidence.turns, [{ ...noCalls, status: "failed" }]);
  const unknown = { turnId: null, status: "unknown", toolCoverage: "unknown", toolActivity: "unknown", toolCalls: [] };
  stream = visible + update("turn-ended") + frame("result", { runId, status: "FINISHED" });
  assert.deepEqual((await read()).evidence.turns, [unknown]);
  stream = visible + "event: tool_call\ndata: {unreadable\n\n" + end();
  assert.deepEqual((await read()).evidence.turns, [unknown]);
  stream = visible + update("tool-call-started", { callId: "call-1" }) +
    tool("call-1", "completed", { args: { toolName: "apex_harness_issue" }, truncated: { result: true } }) + end();
  assert.deepEqual((await read()).evidence.turns, [{ ...turn, toolCoverage: "partial",
    toolCalls: [{ id: "call-1", name: "apex_harness_issue", status: "unknown", statusReason: "truncated" }] }]);
  stream = visible + update("tool-call-started", { callId: "call-1" }) + update("tool-call-completed", { callId: "call-1" }) + end();
  assert.deepEqual((await read()).evidence.turns, [{ ...turn, toolCoverage: "partial",
    toolCalls: [{ id: "call-1", name: null, status: "unknown", statusReason: "not_recorded" }] }]);
  stream = visible + tool("anonymous", "completed", { result: { success: {} }, truncated: { args: true } }) + end();
  const unidentified = (await read()).evidence.turns[0];
  assert.equal(unidentified.toolCoverage, "partial");
  assert.deepEqual(unidentified.toolCalls[0], { id: "anonymous", name: null, status: "succeeded", identityReason: "truncated" });
  stream = visible + tool("mismatch", "running", { args: { toolName: "first_tool" } }) +
    tool("mismatch", "completed", { args: { toolName: "other_tool" }, result: { success: {} } }) +
    tool("clipped-error", "completed", { args: { toolName: "other_tool" },
      result: { error: { message: privateData } }, truncated: { result: true } }) +
    tool("logical-error", "completed", { args: { toolName: "other_tool" }, result: { success: { isError: false,
      structuredContent: { success: false } } } }) + end();
  assert.deepEqual((await read()).evidence.turns[0].toolCalls, [
    { id: "mismatch", name: null, status: "unknown", statusReason: "ambiguous" },
    { id: "clipped-error", name: "other_tool", status: "failed" },
    { id: "logical-error", name: "other_tool", status: "failed" },
  ]);
  const issueUrl = "https://github.com/brycejmurrin/f1-game/issues/8679";
  const completeFrame = frame("result", { runId, status: "FINISHED", text: issueUrl });
  stream = visible + update("turn-ended") + frame("assistant", { text: "another turn" }) + update("turn-ended") +
    completeFrame + frame("done", {});
  const multiple = await read({ limit: 10 });
  assert.deepEqual(multiple.items.map(({ text }) => text), ["first", "second", "another turn", issueUrl]);
  assert.deepEqual(multiple.run, { id: runId, status: "FINISHED" });
  assert.equal(multiple.evidence.run.status, "completed");
  stream = visible + completeFrame + frame("assistant", { text: "late" }) + frame("done", {});
  assert.deepEqual((await read()).transcriptCompleteness, { state: "partial", reason: "invalid_terminal" });
  const compositeId = `call-3\n${privateData}`;
  stream = visible + tool(compositeId, "running", { args: { toolName: "apex_harness_issue" } }) +
    tool(compositeId, "completed", { result: { error: { message: privateData } } }) +
    tool(compositeId, "running") + tool(compositeId, "completed", { result: { success: {} } }) + end("ERROR");
  const composite = (await read()).evidence.turns[0];
  assert.equal(composite.status, "failed");
  assert.equal(composite.toolCoverage, "complete");
  assert.equal(composite.toolCalls.length, 1);
  assert.equal(composite.toolCalls[0].id, "cursor-call-c23cac2117be35e66eeb868dc1101f19");
  assert.equal(composite.toolCalls[0].status, "failed");
  assert.ok(!JSON.stringify(composite).includes(privateData));
  stream = visible + update("turn-ended") + end();
  assert.deepEqual((await read()).evidence.turns, []);

  const old = await read({ runId: earlierRunId });
  assert.equal(old.runId, earlierRunId);
  assert.deepEqual(old.evidence.turns, [{ ...noCalls, turnId: earlierRunId }]);
  assert.deepEqual(readPaths.slice(-3), [`/v1/agents/${sessionId}`, `/v1/agents/${sessionId}/runs/${earlierRunId}`,
    `/v1/agents/${sessionId}/runs/${earlierRunId}/stream`]);
  const exact = await read({ operation: "status", runId: earlierRunId });
  assert.deepEqual(exact.run, { id: earlierRunId, status: "UNKNOWN" });
  earlierRunAgent = "another-agent";
  assert.equal((await read({ runId: earlierRunId })).error, "run_out_of_scope");
  assert.equal(readPaths.at(-1), `/v1/agents/${sessionId}/runs/${earlierRunId}`);
  const readsBeforeInvalidSelectors = readPaths.length;
  assert.equal((await read({ runId: "../other-run" })).error, "bad_args");
  assert.equal((await read({ runId: earlierRunId, provider: "grok-cloud" })).error, "bad_args");
  assert.equal((await read({ sessionId: "unsupported-id", dryRun: true })).error, "bad_args");
  assert.equal(readPaths.length, readsBeforeInvalidSelectors);

  const prefix = "A synthetic transcript sentence. ".repeat(70);
  stream = frame("user", { text: prefix + "first bounded tail" }) + frame("assistant", { text: "reply" }) + end();
  const anchored = await read();
  assert.ok(anchored.nextCursor);
  stream = frame("user", { text: prefix + "changed bounded tail" }) + frame("assistant", { text: "reply" }) + end();
  assert.equal((await read({ cursor: anchored.nextCursor })).error, "stale_cursor");
  stream = visible + tool("proof", "completed", { args: { toolName: "apex_harness_issue" },
    result: { success: { structuredContent: { ok: true, issue: { number: 8679, state: "open", url: issueUrl } } } } }) + end();
  assert.deepEqual((await read()).evidence.turns[0].toolCalls[0].issue, { ok: true, issueNumber: 8679, state: "open" });
});

test("profile refuses backend by naming the kinds that accept it, and the flat schema says so", () => {
  const listed = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }])[0].result.tools;
  const job = listed.find((tool) => tool.name === "apex_job_start");
  const backend = job.inputSchema.properties.backend;
  const kinds = "memory_census, renderer_probe, shot_survey, capture_shot";
  assert.equal(backend.description, `Only ${kinds}. profile does not take backend.`);
  const [{ body: refused }, { body: help }, { body: survey }] = callTools([
    ["apex_job_start", { kind: "profile", backend: "webgl2", dryRun: true }],
    ["apex_help", { tool: "apex_job_start", variant: "profile" }],
    ["apex_job_start", { kind: "shot_survey", track: "monza", backend: "webgl2", dryRun: true }],
  ]);
  assert.equal(refused.error, "bad_args");
  assert.equal(refused.message, "backend is not an argument of profile");
  assert.equal(refused.fix, `Kinds that accept backend: ${kinds}.`);
  assert.equal(Object.hasOwn(refused, "argv"), false);
  assert.equal(Object.hasOwn(help.inputSchema.properties, "backend"), false);
  assert.equal(survey.ok, true, JSON.stringify(survey));
  assert.equal(survey.argv[survey.argv.indexOf("--backend") + 1], "webgl2");
  const wait = listed.find((tool) => tool.name === "apex_job_status").inputSchema.properties.wait;
  assert.equal(wait.maximum, 45);
  assert.equal(wait.description, "Max 45s. Returns waitedS and stillRunning.");
  const over = JSON.parse(callCli("apex_job_status", { jobId: "float_all-t1-1-000000000001", wait: 46 }).stdout);
  assert.equal(over.error, "bad_args");
  assert.equal(over.message, "wait outside permitted range 1..45");
});

test("hud_mock summary reports the clearance verdict, not only overlaps (#10804)", async () => {
  const { hudMockResult } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const { CLEARANCE_GAP_PX } = await import("../../tools/lib/hud-geometry.mjs");
  const cell = (id, clearance) => ({ id, shot: `artifacts/hud-mock/x/${id}.png`, overlaps: [], clearance, unsafe: [], minFont: [], smallTaps: [] });
  const sum = { ok: true, out: "artifacts/hud-mock/x", cells: [cell("crowded", [{ pair: "gearbox+energy", gapPx: 3 }]), cell("clear", [])] };
  const raw = { content: [{ type: "text", text: JSON.stringify({ ok: true, argv: [], out: sum }) }] };
  const text = hudMockResult(raw).content[1].text;
  assert.deepEqual(text.split("\n").slice(1), [`- crowded: no overlaps; clearance < ${CLEARANCE_GAP_PX}px: gearbox+energy 3px`, "- clear: no overlaps"]);
});

test("#13911 member 3: apex_eval exprs runs N expressions after one boot (argv + refusals)", () => {
  const cli = (args) => JSON.parse(callCli("apex_eval", args).stdout);
  const plan = cli({ track: "monza", exprs: ["a.info()", "a.corners().length"], dryRun: true });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.deepEqual(plan.argv.slice(-3), ["monza", "--exprs", JSON.stringify(["a.info()", "a.corners().length"])]);
  const vm = cli({ track: "monza", exprs: ["1"], vm: true, dryRun: true });
  assert.deepEqual(vm.argv.slice(-3), ["--exprs", "[\"1\"]", "--vm"]);
  assert.equal(cli({ exprs: ["1"], expr: "2", dryRun: true }).error, "bad_args");
  assert.equal(cli({ exprs: [], dryRun: true }).error, "bad_args");
  assert.equal(cli({ exprs: ["  "], dryRun: true }).error, "bad_args");
  assert.equal(cli({ exprs: Array(33).fill("1"), dryRun: true }).error, "bad_args");
  assert.equal(cli({ expr: "1", fresh: true, dryRun: true }).error, "bad_args");
});

test("#13911 member 3: apex-eval --exprs parse and verdict are pure", async () => {
  const { parseExprs, exprsVerdict, EXPRS_MAX } = await import("../../tools/shot/apex-eval.mjs");
  assert.deepEqual(parseExprs('["a.info()","1"]'), ["a.info()", "1"]);
  for (const bad of ["a.info()", "[]", "[1]", '[""]', JSON.stringify(Array(EXPRS_MAX + 1).fill("1"))]) {
    assert.throws(() => parseExprs(bad), /--exprs/, bad);
  }
  assert.deepEqual(exprsVerdict([{ ok: true, val: 3 }, { err: "boom" }]), { out: [{ ok: true, val: 3 }, { ok: false, err: "boom" }], code: 1 });
  assert.deepEqual(exprsVerdict([{ ok: true, val: undefined }]), { out: [{ ok: true, val: null }], code: 0 });
});
