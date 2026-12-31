// apex-tools-mcp-surface.test.mjs — apex-tools MCP (local CLI wrap): status, job waits, compact descriptions, UI inspector, garage plan and server lifecycle.
// APEX_MCP_MOCK=1, dryRun, or a Node VM probe — no Chromium, no network. One of eight files split from the
// original apex-tools-mcp.test.mjs (T1-16, #3043); shared fixtures: tests/helpers/apex-tools-mcp.mjs.
import "../helpers/git-fixture-env.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { ROOT, MCP, LOCK, mkOutsideTemp, rpc, callCli, callTools, extrasCtx, jid } from "../helpers/apex-tools-mcp.mjs";
import { controlClaudeCloud } from "../../tools/mcp/apex-claude-cloud-control.mjs";
import { controlCursor } from "../../tools/mcp/apex-cursor-control.mjs";
import { controlGrok } from "../../tools/mcp/apex-grok-control.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

// 2026-10-10: "does the running server need a restart?" was a guess all session. apex_status now says: the server's start time, and
// which of the files it loaded (tools/mcp/*.mjs and the tools/lib modules they import) changed after it.
test("serverFreshness: stale only when a loaded file is newer than the server; a missing file is not stale", async () => {
  const { serverFreshness } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const files = [path.join(ROOT, "fixture-dir", "alpha.mjs"), path.join(ROOT, "fixture-dir", "beta.mjs"), path.join(ROOT, "fixture-dir", "gone.mjs")];
  const mt = { [files[0]]: 1000, [files[1]]: 5000 };
  const fresh = serverFreshness(2000, [files[0], files[2]], (f) => { if (f in mt) return mt[f]; throw new Error("ENOENT"); });
  assert.equal(fresh.stale, false);
  assert.deepEqual(fresh.staleFiles, []);
  assert.equal(fresh.fix, undefined);
  const stale = serverFreshness(2000, files, (f) => { if (f in mt) return mt[f]; throw new Error("ENOENT"); });
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.staleFiles, [path.join("fixture-dir", "beta.mjs")]);
  assert.match(stale.fix, /restart the apex-tools MCP server/);
  assert.equal(/^[0-9a-f]{40}$/.test(fresh.checkout), true, "checkout is resolved on first status, not dropped");
  const src = fs.readFileSync(path.join(ROOT, "tools/mcp/apex-tools-mcp.mjs"), "utf8");
  assert.equal(src.split("const SERVER_CHECKOUT = spawnSync").length, 1);
  assert.equal(src.split("function serverCheckoutSha()").length, 2);
});

// #11505 m1: the watched list is the server's relative-import closure, not just the `../lib/` imports of two entries,
// and it is scanned once per process (serverFreshness on every apex_status re-ran readdir + regex before).
test("watchedSources: the transitive module graph, scanned once", async () => {
  const { watchedSources, moduleGraph } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const watched = watchedSources(), loaded = ["tools/mcp/apex-tools-mcp.mjs", "tools/shot/agent.mjs", "tools/shot/lib/survey-runner.mjs"];
  const watchedRel = new Set(watched.map((f) => path.relative(ROOT, f)));
  assert.deepEqual(loaded.filter((rel) => !watchedRel.has(rel)), [], "each module the server loads is watched");
  assert.ok(watched.every((f) => f.startsWith(ROOT + path.sep) && !f.includes(`${path.sep}node_modules${path.sep}`)));
  assert.equal(watchedSources(), watched, "the second call reuses the first scan");
  const src = { [path.join(ROOT, "x", "a.mjs")]: 'import { b } from "./b.mjs";\nconst c = await import("../y/c.mjs");',
    [path.join(ROOT, "x", "b.mjs")]: 'export * from "./a.mjs"; import "./gone.mjs";', [path.join(ROOT, "y", "c.mjs")]: "import fs from \"node:fs\";" };
  const graph = moduleGraph([path.join(ROOT, "x", "a.mjs")], (f) => { if (f in src) return src[f]; throw new Error("ENOENT"); });
  assert.deepEqual(graph, Object.keys(src).sort(), "transitive, cycle-safe, and a missing file is not watched");
});

test("apex_status reports the server and the open sessions", () => {
  const r = callCli("apex_status", {});
  assert.equal(r.status, 0, r.stderr);
  const b = JSON.parse(r.stdout);
  assert.equal(b.server.stale, false, "a one-shot call is a fresh process");
  assert.ok(b.server.watched >= 3, `watched ${b.server.watched}`);
  assert.ok(b.server.startedAt && b.server.version);
  assert.deepEqual(b.sessions.garage, null);
  assert.deepEqual(b.sessions.track, null);
});

// 2026-10-10: a bad `out` on apex_shot_survey / apex_track open threw an error that carried its refusal and nothing caught it:
// a bare JSON-RPC "path_escaped" over stdio, a stack trace from `call`.
test("a bad `out` is the normal refusal (with its fix), not a thrown error", () => {
  for (const [tool, args] of [["apex_shot_survey", { track: "monza", out: "probe-1", dryRun: true }], ["apex_track", { op: "open", track: "monza", out: "../etc" }]]) {
    const r = callCli(tool, args);
    assert.equal(r.status, 1, `${tool}: ${r.stderr}`);
    const b = JSON.parse(r.stdout);
    assert.equal(b.error, "path_escaped");
    assert.match(b.fix, /under artifacts\/ or scratch\//);
    assert.doesNotMatch(r.stderr, /at assertSafeOut|node:internal/, "no stack trace");
  }
});

// 2026-10-10: polling apex_job_status in a loop (or a Monitor on the manifest) for a 20-50 min survey; and a capped result that
// said only "see the log". `wait` holds the call; `topFindings` puts the worst findings in the reply.
test("apex_job_status wait holds until the job is done; a capped survey result carries topFindings", async () => {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const { splitOut } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const fake = fs.mkdtempSync(path.join(ROOT, "artifacts", "apex-jobs-test-"));
  try {
    fs.mkdirSync(path.join(fake, "tools", "track"), { recursive: true });
    fs.mkdirSync(path.join(fake, "artifacts", "survey"), { recursive: true });
    const findings = [
      ...Array.from({ length: 30 }, (_, i) => ({ cell: `c${i}`, kind: "overlap", severity: "medium", detail: "m".repeat(400) })),
      { cell: "worst", kind: "tinyText", severity: "high", detail: "h".repeat(400) },
      { cell: "info", kind: "lead", severity: "info", detail: "i" },
      { cell: "worst2", kind: "overlap", severity: "high", detail: "second" },
    ];
    const SURVEY_TOTAL = findings.length;   // the survey's own count of what it wrote
    fs.writeFileSync(path.join(fake, "artifacts/survey/report.json"), JSON.stringify({ findings }));
    fs.writeFileSync(path.join(fake, "tools/track/verify-track.cjs"),
      'setTimeout(() => { const cells = Array.from({ length: 3000 }, (_, i) => ({ c: "c" + i, pad: "x".repeat(20) }));\n'
      + 'console.log(JSON.stringify({ ok: true, report: "artifacts/survey/report.json", counts: { total: ' + SURVEY_TOTAL + ' }, cells })); }, 3500);\n');
    const toolResult = (b) => ({ content: [{ type: "text", text: JSON.stringify(b) }] });
    const x = createExtras({ ROOT: fake, toolResult, refuse: (e, m, f) => toolResult({ ok: false, error: e, message: m, fix: f }), acquireLock: () => null, releaseLock() {},
      occupancyRefuse: () => null, assertSafeOut: (p) => p, knownCircuits: () => ["monza"], runSpawn: null, splitOut, log() {}, mockMode: () => false });
    const body = (r) => JSON.parse(r.content[0].text);
    const j = body(x.handlers.apex_job_start({ kind: "verify_all" }));
    const short = body(await x.handlers.apex_job_status({ jobId: j.jobId, wait: 1 }));
    assert.equal(short.state, "running");
    assert.equal(short.stillRunning, true, "a wait that ran out says so");
    assert.ok(short.waitedS >= 1);
    const done = body(await x.handlers.apex_job_status({ jobId: j.jobId, wait: 20 }));
    assert.equal(done.state, "done");
    assert.equal(done.stillRunning, undefined);
    assert.equal(done.out.truncated, true);
    assert.equal(done.out.findingsTotal, SURVEY_TOTAL, "the total is the report's, though only ten are shipped");
    assert.equal(done.out.topFindings.length, 10, "the worst ten");
    assert.deepEqual(done.out.topFindings.slice(0, 2).map((f) => f.cell), ["worst", "worst2"], "high before medium before info");
    assert.ok(done.out.topFindings.every((f) => f.detail.length <= 200), "long details are cut");
    assert.deepEqual(body(await x.handlers.apex_job_status({ jobId: j.jobId })).state, "done", "no wait: unchanged");
  } finally { fs.rmSync(fake, { recursive: true, force: true }); }
});

// 2026-10-10 (apex_agent matrix, 17 real commands): `describe` with no id cost a ~100 s browser boot to learn "describe(id) needs an id",
// and the reply said error:null / message:null with that text buried in `out`.
test("apex_agent describe without an id is refused up front, with the id forms", () => {
  const [bad, ok] = callTools([
    ["apex_agent", { track: "monza", command: "describe", at: 0.3 }],
    ["apex_agent", { track: "monza", command: "describe", id: "corner:T3", dryRun: true }],
  ]).map((r) => r.body);
  assert.equal(bad.error, "bad_args");
  assert.match(bad.message, /describe needs id/);
  assert.match(bad.fix, /corner:T3/);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.argv.slice(-4), ["monza", "describe", "--id", "corner:T3"]);
});

test("apex_agent publishes a typed VM mode and validates frame and renderer requests before dispatch", () => {
  const [help, plan, browser, ...invalid] = callTools([
    ["apex_help", { tool: "apex_agent" }],
    ["apex_agent", { track: "bahrain", command: "track", what: "corners", vm: true, dryRun: true }],
    ["apex_agent", { command: "render", vm: false, dryRun: true }],
    ...["render", "frame", "plan", "visible"].map(command => ["apex_agent", { command, vm: true, dryRun: true }]),
    ["apex_agent", { command: "describe", vm: true, dryRun: true }],
    ["apex_agent", { vm: true, backend: "webgl2", dryRun: true }],
    ["apex_agent", { vm: true, track: "not-a-circuit", dryRun: true }],
    ["apex_agent", { vm: true, url: "http://127.0.0.1:3456", dryRun: true }],
    ["apex_agent", { vm: "true", dryRun: true }],
  ]).map(r => r.body);
  assert.equal(help.inputSchema.properties.vm.type, "boolean");
  assert.match(help.inputSchema.properties.vm.description, /no renderer and no browser lock/);
  assert.deepEqual(plan.argv.slice(-5), ["bahrain", "track", "--what", "corners", "--vm"]);
  assert.equal(plan.mode, "vm");
  assert.equal(plan.renderer, null);
  assert.equal(browser.mode, "browser");
  assert.equal(browser.renderer, "three");
  assert.equal(browser.argv.includes("--vm"), false);
  assert.equal(invalid.length, 9);
  for (const result of invalid) {
    assert.equal(result.ok, false);
    assert.equal(result.argv, undefined);
  }
  assert.equal(invalid[7].error, "url_not_supported");
  for (const result of invalid.slice(0, 4)) assert.match(result.message, /requires a drawn browser frame/);
});

// #15604: the page cap is 1000 objects and the tool had no offset, so the rest of a full circuit model was unreachable.
test("apex_agent takes offset for the full circuit model only", () => {
  const args = { command: "model", detail: "full", vm: true, dryRun: true, limit: 2 };
  const [help, page, first, ...invalid] = callTools([
    ["apex_help", { tool: "apex_agent" }],
    ["apex_agent", { ...args, offset: 1000 }],
    ["apex_agent", { ...args, offset: 0 }],
    ...[-1, 1.5, 2147483648, "10"].map((offset) => ["apex_agent", { ...args, offset }]),
    ["apex_agent", { ...args, offset: 1, detail: "summary" }],
    ["apex_agent", { ...args, offset: 1, detail: undefined }],
    ["apex_agent", { ...args, offset: 1, command: "scene" }],
    ["apex_agent", { ...args, offset: 0, command: undefined }],
  ]).map((r) => r.body);
  assert.equal(page.ok, true, page.message);
  assert.deepEqual(page.argv.slice(-5), ["--offset", "1000", "--limit", "2", "--vm"]);
  assert.deepEqual(first.argv.slice(-5), ["--offset", "0", "--limit", "2", "--vm"]);
  assert.equal(help.inputSchema.properties.offset.type, "integer");
  assert.equal(invalid.length, 8);
  for (const result of invalid) assert.equal(result.error, "bad_args", result.message);
  for (const result of invalid.slice(4)) assert.match(result.message, /offset requires a full circuit model/);
});

test("apex_agent runs the real Bahrain VM beside simulated browser occupancy without taking its lock", t => {
  const liveBrowser = "88 node /opt/cursor/node_modules/@playwright/mcp/cli.js --headless\n" +
    "91 /opt/pw-browsers/chromium --user-data-dir=/tmp/playwright-mcp-apex-test --headless\n";
  const call = (args) => {
    const r = spawnSync(process.execPath, [MCP, "call", "apex_agent", JSON.stringify(args)], {
      encoding: "utf8", cwd: ROOT, timeout: 30000,
      env: { ...cleanEnv(), APEX_MCP_MOCK: "0", APEX_MCP_PS: liveBrowser, APEX_SUBAGENT: "1", APEX_BROWSER_LOCK: LOCK },
    });
    assert.ifError(r.error);
    return { status: r.status, body: JSON.parse(r.stdout) };
  };
  const browser = call({ track: "bahrain", command: "track", dryRun: true });
  assert.equal(browser.status, 1);
  assert.equal(browser.body.error, "playwright_live");
  const vm = call({ track: "bahrain", command: "track", what: "corners", vm: true });
  assert.equal(vm.status, 0, vm.body.stderr);
  assert.equal(vm.body.mode, "vm");
  assert.equal(vm.body.renderer, null);
  assert.equal(vm.body.out.track.id, "bahrain");
  assert.equal(vm.body.out.corners.length, 13);
  assert.ok(vm.body.out.source);
  const full = call({ track: "bahrain", command: "model", detail: "full", limit: 1000, vm: true });
  const artifact = full.body.artifact?.path;
  if (artifact) t.after(() => fs.rmSync(path.join(ROOT, artifact), { force: true }));
  assert.equal(full.status, 0, full.body.stderr);
  assert.equal(full.body.ok, true);
  assert.equal(full.body.truncated, true);
  assert.equal(full.body.out, undefined);
  assert.ok(full.body.artifact.bytes > full.body.maxBytes);
  const saved = JSON.parse(fs.readFileSync(path.join(ROOT, artifact), "utf8"));
  assert.equal(saved.out.track.id, "bahrain");
  assert.equal(saved.out.detail, "full");
  assert.equal(saved.mode, "vm");
  const page = call({ track: "bahrain", command: "model", detail: "full", offset: 2, limit: 2, vm: true });
  assert.equal(page.status, 0, page.body.message);
  assert.equal(page.body.out.objectPage.offset, 2);
  assert.deepEqual(page.body.out.objects, saved.out.objects.slice(2, 4), "a later page continues the first one's order");
  assert.equal(fs.existsSync(LOCK), false);
});

test("chat gateway dispatches the agent VM while a browser call holds the ordered queue", async () => {
  const { createGateway } = await import("../../tools/mcp/chat-gateway.mjs");
  const browserStarted = Promise.withResolvers();
  const browserReleased = Promise.withResolvers();
  const forwarded = [];
  const gateway = await createGateway({ connect: async upstream => ({
    listTools: async () => ({ tools: [{ name: upstream === "apex-tools" ? "apex_agent" : "probe", description: "Browser test fixture", inputSchema: { type: "object" } }] }),
    callTool: async request => {
      forwarded.push(request);
      if (upstream === "chrome-devtools") {
        browserStarted.resolve();
        await browserReleased.promise;
      }
      return { content: [], structuredContent: { ok: true } };
    },
    close: async () => {},
  }) });
  const browser = gateway.call({ name: "chrome_devtools__probe" });
  try {
    await browserStarted.promise;
    const agent = { name: "apex_tools__apex_agent", arguments: { vm: true, command: "track" } };
    const vm = gateway.call(agent);
    await new Promise(setImmediate);
    assert.deepEqual(forwarded[1], { name: "apex_agent", arguments: agent.arguments });
    assert.equal((await vm).structuredContent.ok, true);
    browserReleased.resolve();
    await browser;
    assert.equal((await gateway.call({ ...agent, arguments: { vm: false } })).isError, true);
    assert.deepEqual(forwarded.map(call => call.name), ["probe", "apex_agent"]);
  } finally {
    browserReleased.resolve();
    await browser;
    await gateway.close();
  }
});


test('capture pilot stays on its worker while the local browser queue is occupied', {timeout: 5000}, async () => {
  const {createGateway} = await import('../../tools/mcp/chat-gateway.mjs');
  const jobId = 'capture_shot-abc-123-001122334455';
  const requestId = 'capture-request-0123';
  const captureUri = 'apex://job-evidence/' + jobId + '/capture';
  const localCalls = [], remoteCalls = [];
  let checkout = 'wrong', pid = 123, disconnectAfterProbe = false, missingRequest = true;
  const remote = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const {id, params} = JSON.parse(Buffer.concat(chunks));
    remoteCalls.push(params);
    if (params.name === 'apex_job_start') missingRequest = false;
    const result = params.name === 'apex_status'
      ? {content: [], structuredContent: {ok: true, server: {checkout, stale: false, pid, startedAt: '2026-12-09T10:00:00Z'}}}
      : params.name === 'apex_job_status' && params.arguments.requestId && missingRequest
        ? {content: [], structuredContent: {ok: true, requestState: 'not_found'}}
      : {content: [{type: 'resource_link', uri: captureUri}], structuredContent: {jobId}};
    if (params.name === 'apex_status' && disconnectAfterProbe) {
      res.setHeader('connection', 'close');
      pid++;
    }
    res.writeHead(200, {'content-type': 'application/json'});
    res.end(JSON.stringify({jsonrpc: '2.0', id, result}));
  }).listen(0, '127.0.0.1');
  await once(remote, 'listening');

  const entered = Promise.withResolvers(), resume = Promise.withResolvers();
  const connect = async () => ({
    listTools: async () => ({tools: [{name: 'probe', description: 'Browser test', inputSchema: {type: 'object'}}]}),
    callTool: async request => {
      localCalls.push(request);
      entered.resolve();
      await resume.promise;
      return {content: []};
    },
    close: async () => {},
  });
  const legacy = await createGateway({connect, captureWorkerUrl: ''});
  const gateway = await createGateway({connect, captureWorkerUrl: 'http://127.0.0.1:' + remote.address().port + '/mcp'});
  const active = gateway.call({name: 'chrome_devtools__probe'});
  const call = (action, args) => gateway.call({name: 'f1_pilot_capture_' + action, arguments: args});
  try {
    assert.equal((await legacy.catalog()).has('f1_pilot_capture_start'), false);
    assert.equal((await gateway.catalog()).has('f1_pilot_capture_start'), true);
    await entered.promise;
    await assert.rejects(call('start', {requestId}), /checkout/);
    assert.deepEqual(remoteCalls.map(r => r.name), ['apex_status']);
    checkout = '5375bf6a6263a0717c0f0cd474df64ead173791d';
    assert.equal((await call('start', {requestId})).structuredContent.jobId, jobId);
    assert.deepEqual(remoteCalls.at(-1).arguments, {
      kind: 'capture_shot', track: 'bahrain', frac: 0.2, view: 'park', raceCamera: 'helmet', backend: 'webgl2',
      gpu: 'swiftshader', width: 320, height: 180, timeoutS: 90, requestId,
    });
    await call('status', {requestId});
    const status = await call('status', {jobId, image: true});
    assert.equal(status.content[0].uri, 'apex://pilot-job-evidence/' + jobId + '/capture');
    assert.deepEqual(status.structuredContent.worker, {checkout, stale: false});
    missingRequest = true;
    assert.deepEqual((await call('status', {requestId})).structuredContent,
      {ok: true, requestState: 'not_found', worker: {checkout, stale: false}});
    await assert.rejects(call('cancel', {jobId: 'frame_fleet-abc-123-001122334455'}), /Invalid/);
    const unowned = 'capture_shot-abc-123-001122334456';
    await assert.rejects(call('cancel', {jobId: unowned}), /No owned capture receipt/);
    checkout = 'f'.repeat(40);
    await assert.rejects(call('status', {jobId}), /checkout/);
    await assert.rejects(call('cancel', {jobId}), /checkout/);
    checkout = '5375bf6a6263a0717c0f0cd474df64ead173791d';
    pid++;
    await assert.rejects(call('status', {requestId}), /instance/);
    await assert.rejects(call('cancel', {jobId}), /instance/);
    assert.equal(remoteCalls.some(r => r.name === 'apex_job_cancel'), false);
    pid--;
    await call('cancel', {jobId});
    assert.deepEqual(remoteCalls.at(-1), {name: 'apex_job_cancel', arguments: {jobId}});
    disconnectAfterProbe = true;
    await assert.rejects(call('cancel', {jobId}), /connection changed|socket hang up/);
    assert.equal(remoteCalls.filter(r => r.name === 'apex_job_cancel').length, 1);
    assert.deepEqual(localCalls.map(r => r.name), ['probe']);
  } finally {
    resume.resolve();
    await active;
    await Promise.all([gateway.close(), legacy.close()]);
    remote.close();
  }
});

test('capture pilot verifies an operator-pinned worker SHA', {timeout: 5000}, async (t) => {
  const {createCapturePilot} = await import('../../tools/mcp/capture-pilot.mjs');
  const checkout = '9201374e22c350a3cb019547c73c0afedbf5cee6';
  let observed = {checkout: '5375bf6a6263a0717c0f0cd474df64ead173791d', stale: false};
  const jobId = 'capture_shot-abc-123-001122334455';
  const lostJobId = 'capture_shot-abc-124-001122334456', lostRequestId = 'capture-reply-lost-1';
  const resourceSuffix = `${jobId}/capture?version=sha256:${'e'.repeat(64)}`;
  const evidence = `apex://pilot-job-evidence/${resourceSuffix}`;
  let resourceReads = 0, lostStarts = 0;
  const remote = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const {id, method, params} = JSON.parse(Buffer.concat(chunks));
    let result;
    if (method === 'resources/read') {
      resourceReads++;
      assert.equal(params.uri, `apex://job-evidence/${resourceSuffix}`);
      result = {contents: [{uri: params.uri, mimeType: 'image/png', blob: 'AA=='}]};
    } else if (params.name === 'apex_job_start') {
      if (params.arguments.requestId === lostRequestId) {
        lostStarts++;
        req.socket.destroy();
        return;
      }
      result = {structuredContent: {ok: true, jobId}};
    }
    else if (params.name === 'apex_job_status') result = {structuredContent: {ok: true,
      ...(params.arguments.requestId === 'foreign-request-1234' ? {jobId, requestState: 'launch_committed'}
        : params.arguments.requestId === lostRequestId && lostStarts ? {jobId: lostJobId, requestState: 'launch_committed'}
          : {requestState: 'not_found'}),
    }};
    else result = {structuredContent: {ok: true, server: {pid: 321, startedAt: '2026-12-09T10:00:00Z', ...observed}}};
    res.writeHead(200, {'content-type': 'application/json'});
    res.end(JSON.stringify({jsonrpc: '2.0', id, result}));
  }).listen(0, '127.0.0.1');
  t.after(() => remote.close());
  await once(remote, 'listening');
  const endpoint = `http://127.0.0.1:${remote.address().port}/mcp`;
  assert.throws(() => createCapturePilot(endpoint, '9201374e'), /full Git commit SHA/);
  const pilot = createCapturePilot(endpoint, checkout);
  const status = () => pilot.call('f1_pilot_capture_worker_status', {});
  await assert.rejects(status(), /checkout/);
  observed = {checkout, stale: false};
  assert.equal((await status()).structuredContent.server.checkout, checkout);
  await assert.rejects(pilot.call('f1_pilot_capture_start', {requestId: 'foreign-request-1234'}), /already belong/);
  await assert.rejects(pilot.readResource(evidence), /No owned capture receipt/);
  await pilot.call('f1_pilot_capture_start', {requestId: 'versioned-evidence-1'});
  const read = await pilot.readResource(evidence);
  assert.equal(read.contents[0].uri, evidence);
  assert.deepEqual(read._meta.worker, {checkout, stale: false});
  await assert.rejects(pilot.call('f1_pilot_capture_start', {requestId: lostRequestId}), /socket hang up/);
  const recovered = await pilot.call('f1_pilot_capture_status', {requestId: lostRequestId});
  assert.equal(recovered.structuredContent.jobId, lostJobId);
  assert.equal(lostStarts, 1, 'receipt lookup never launches a replacement');
  observed.stale = true;
  await assert.rejects(pilot.readResource(evidence), /freshness/);
  assert.equal(resourceReads, 1);
  await assert.rejects(status(), /freshness/);
});

test('pilot health classifies capture worker occupancy independently of the debugger worker', {timeout: 5000}, async (t) => {
  const {createGateway} = await import('../../tools/mcp/chat-gateway.mjs');
  const idle = {ok: true, lock: {held: false}, browserJob: null, debugChrome: {up: false}, chromeDaemon: {up: false},
    testBg: {browserRunning: []}, playwright: {live: true, busy: false},
    server: {checkout: '5375bf6a6263a0717c0f0cd474df64ead173791d', stale: false, pid: 123, startedAt: '2026-12-09T10:00:00Z'}};
  let observed = idle;
  const remote = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const {id} = JSON.parse(Buffer.concat(chunks));
    if (!observed) { res.writeHead(503).end(); return; }
    res.end(JSON.stringify({jsonrpc: '2.0', id, result: {structuredContent: observed}}));
  }).listen(0, '127.0.0.1');
  t.after(() => remote.close());
  await once(remote, 'listening');
  const gateway = await createGateway({captureWorkerUrl: `http://127.0.0.1:${remote.address().port}/mcp`, connect: async () => ({
    listTools: async () => ({tools: [{name: 'apex_status', description: 'Status', inputSchema: {type: 'object'}}]}),
    callTool: async () => ({structuredContent: {...idle, lock: {held: true}}}), close: async () => {},
  })});
  t.after(() => gateway.close());
  for (const [state, readiness, blocker] of [
    [idle, 'ready', null],
    [{...idle, debugChrome: {up: true}}, 'blocked', 'shared_debug_chrome'],
    [{...idle, chromeDaemon: {up: true}}, 'blocked', 'chrome_daemon'],
    [{...idle, testBg: {browserRunning: [{}]}}, 'blocked', 'host_browser_suite'],
    [{...idle, playwright: {busy: true}}, 'blocked', 'host_playwright'],
    [{...idle, playwright: {}}, 'unknown', 'host_status_unverified'],
    [{...idle, server: {...idle.server, checkout: 'e'.repeat(40)}}, 'unknown', 'capture_worker_unverified'],
    [null, 'unknown', 'host_status_unverified'],
  ]) {
    observed = state;
    const {capture, debugger: debug} = (await gateway.call({name: 'f1_pilot_health'})).structuredContent;
    assert.equal(capture.readiness, readiness);
    assert.equal(capture.blocker, blocker);
    if (state) assert.equal(capture.checkout, state.server.checkout);
    assert.equal(debug.readiness, 'blocked');
  }
});

test("a CLI that fails with its own {error, message, fix} has them lifted out of `out`", async () => {
  const { runSpawn } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const script = 'console.log(JSON.stringify({ ok: false, error: "BadArgumentError", message: "describe(id) needs an id", fix: "ids look like corner:T3" })); process.exit(2);';
  const r = await runSpawn([process.execPath, "-e", script], { timeoutMs: 15000 });
  const b = JSON.parse(r.content[0].text);
  assert.equal(b.ok, false);
  assert.equal(b.exit, 2);
  assert.equal(b.error, "BadArgumentError");
  assert.equal(b.message, "describe(id) needs an id");
  assert.equal(b.fix, "ids look like corner:T3");
  assert.equal(b.out.error, "BadArgumentError", "`out` still holds the CLI's own JSON");
  // a failure whose out carries no error is untouched
  const plain = JSON.parse((await runSpawn([process.execPath, "-e", 'console.log(JSON.stringify({ n: 1 })); process.exit(1);'], { timeoutMs: 15000 })).content[0].text);
  assert.equal(plain.ok, false);
  assert.equal(plain.error, undefined);
});

// 2026-10-10: apex_agent atmosphere {weather:"wet", tod:"dusk"} WORKS but took 269 s; the flat 180 s browser cap killed it (the other 14
// apex_agent commands took 100-130 s).
test("browserTimeoutMs: 180 s, 420 s for an apex_agent call that changes weather or time of day", async () => {
  const { browserTimeoutMs } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  assert.equal(browserTimeoutMs("apex_agent", { command: "world" }), 180000);
  assert.equal(browserTimeoutMs("apex_agent", { command: "atmosphere" }), 180000, "reading the atmosphere changes nothing");
  assert.equal(browserTimeoutMs("apex_agent", { command: "atmosphere", weather: "wet" }), 420000);
  assert.equal(browserTimeoutMs("apex_agent", { command: "atmosphere", tod: "dusk" }), 420000);
  assert.equal(browserTimeoutMs("apex_shot", { tod: "night" }), 180000, "only apex_agent rebuilds the scene on a tod");
  assert.ok(browserTimeoutMs("apex_agent", { weather: "wet" }) > 269000, "above the measured duration");
});


test("apex_shot_survey reports rebuilds portable multi-custom-track HTML without a browser", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "survey-gallery-test-"));
  try {
    const reports = ["custom-first", "custom-second"].map((track, i) => {
      const image = path.join(dir, `image-${i}.jpg`);
      fs.writeFileSync(image, "JPEG fixture");
      const report = path.join(dir, `report-${i}.json`);
      fs.writeFileSync(report, JSON.stringify({ track: "monza", actualTrack: track, shots: [{ name: "aerial", file: image, cam: "orbit", frac: 0.5, tod: "day" }] }));
      return report;
    });
    const out = path.join(dir, "gallery");
    const r = callCli("apex_shot_survey", { reports, out });
    assert.equal(r.status, 0, r.stderr);
    const body = JSON.parse(r.stdout);
    assert.equal(body.ok, true);
    assert.equal(body.browser, false);
    const html = fs.readFileSync(body.indexHtml, "utf8");
    assert.match(html, /custom-first/);
    assert.match(html, /custom-second/);
    assert.equal(fs.readdirSync(path.join(out, "assets")).length, 2);
    const cli = spawnSync(process.execPath, [path.join(ROOT, "tools/shot/shot-survey.mjs"), "--reports", reports.join(","), "--out", path.join(dir, "cli-gallery")], { cwd: ROOT, encoding: "utf8", timeout: 15000 });
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(JSON.parse(cli.stdout).browser, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("apex_shot_survey report images cannot escape artifact roots", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "survey-gallery-test-"));
  try {
    const report = path.join(dir, "report.json");
    fs.writeFileSync(report, JSON.stringify({ track: "custom-a", shots: [{ name: "bad", file: path.join(ROOT, "outside.jpg") }] }));
    const r = callCli("apex_shot_survey", { reports: [report], out: path.join(dir, "gallery") });
    assert.equal(JSON.parse(r.stdout).ok, false);
    assert.match(JSON.stringify(JSON.parse(r.stdout)), /artifacts|scratch/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


test("saved gallery cannot write through an assets directory symlink", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "survey-gallery-symlink-"));
  const outside = mkOutsideTemp("apex-gallery-outside-");
  try {
    const image = path.join(dir, "source.jpg"), report = path.join(dir, "report.json"), out = path.join(dir, "out");
    fs.writeFileSync(image, "JPEG fixture");
    fs.writeFileSync(report, JSON.stringify({ track: "custom-a", shots: [{ name: "view", file: image }] }));
    fs.mkdirSync(out);
    fs.symlinkSync(outside, path.join(out, "assets"), "dir");
    const r = callCli("apex_shot_survey", { reports: [report], out });
    assert.equal(JSON.parse(r.stdout).ok, false);
    assert.equal(fs.readdirSync(outside).length, 0);
    assert.equal(fs.existsSync(path.join(out, "index.html")), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test("slimBody (#2672): doctor keeps failures + pass count, unit_test keeps counts + failing names, select_specs drops shard spec lists; full restores", async () => {
  const { slimBody } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const doc = { ok: true, out: { checks: [{ id: "a", status: "pass" }, { id: "b", status: "warn" }, { id: "c", status: "pass" }], summary: { pass: 2 } } };
  const d = slimBody("apex_doctor", doc);
  assert.deepEqual(d.out.checks.map((c) => c.id), ["b"]); assert.equal(d.out.passed, 2);
  assert.equal(slimBody("apex_doctor", doc, { full: true }).out.checks.length, 3);
  const tap = (fail) => ({ ok: !fail, out: null, stdout: `ok 1 - a\n${fail ? "not ok 2 - broken thing\n" : "ok 2 - b\n"}# tests 2\n# pass ${2 - fail}\n# fail ${fail}\n` });
  const ok = slimBody("apex_unit_test", tap(0));
  assert.deepEqual(ok.out, { tests: 2, pass: 2, fail: 0, failing: [] }); assert.equal(ok.stdout, "");
  const bad = slimBody("apex_unit_test", tap(1));
  assert.deepEqual(bad.out.failing, ["broken thing"]); assert.match(bad.stdout, /not ok 2/);
  const sel = slimBody("apex_select_specs", { out: { selected: [{ file: "x" }], shards: [{ name: "s1", specs: "a.js b.js" }] } });
  assert.deepEqual(sel.out.shards, [{ name: "s1", specCount: 2 }]);
});


test("hudEstimateMs (#2673): tracks measured cost and scales with cells; the kill budget is not the estimate", async () => {
  const { hudEstimateMs } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const { expandMatrix } = await import("../../tools/lib/hud-survey-matrix.mjs");
  assert.ok(hudEstimateMs("apex_hud_shot", {}) <= 90000 && hudEstimateMs("apex_hud_mock", {}) <= 90000);
  const id = expandMatrix("quick", {}).cells[0].id;
  const one = hudEstimateMs("apex_hud_survey", { matrix: "quick", only: [id] });
  const all = hudEstimateMs("apex_hud_survey", { matrix: "quick" });
  assert.ok(one <= 90000, `one cell ~47 s measured, got ${one}`);
  assert.ok(all > one * 3, "the full quick matrix costs several times one cell");
  assert.ok(all < 20 * 60000, "and far less than the old 18-minute claim for one cell");
});

// The discovery byte budget: 55,000 → 47,000 (#9419, 2026-12-08: 54,993 → 46,152 B when the 13 tree routes behind
// apex_verify / apex_evidence / apex_harness_* left tools/list) → 30,000 (#11184, 2026-12-12: 46,539 → 29,338 B
// when the seven capture routes, outputSchema, the title prefix and default hints left). Ratchet it down, never up
// past a measured need.
const LIST_BUDGET = 30000;
const CAPTURE_ROUTES = ["apex_shot", "apex_shot_survey", "apex_capture_set", "apex_hud_mock", "apex_hud_shot", "apex_hud_survey", "apex_ui_shot"];

test("#9419: tree routes leave tools/list but still resolve by name, through their router, and in apex_help", () => {
  const legacy = ["apex_pick_tests", "apex_select_specs", "apex_unit_test", "apex_bump_cache_check", "apex_verify_change_fast",
    "apex_evidence_compare", "apex_evidence_pack", "apex_claude_agents", "apex_cursor_agents", "apex_claude_auth",
    "apex_claude_cloud_control", "apex_cursor_control", "apex_grok_control",
    // #12228: the five vendor tools sit behind apex_harness {op}.
    "apex_harness_auth", "apex_harness_sessions", "apex_harness_issue", "apex_harness_inbox", "apex_harness_control"];
  const out = rpc([
    { jsonrpc: "2.0", id: "list", method: "tools/list" },
    { jsonrpc: "2.0", id: "all", method: "tools/list", params: { includeRoutes: true } },
    { jsonrpc: "2.0", id: "help", method: "tools/call", params: { name: "apex_help", arguments: {} } },
    { jsonrpc: "2.0", id: "init", method: "initialize", params: {} },
    ...["apex_pick_tests", "apex_select_specs", "apex_bump_cache_check", "apex_verify_change_fast"].map((name) =>
      ({ jsonrpc: "2.0", id: `call:${name}`, method: "tools/call", params: { name, arguments: { dryRun: true, ...(name === "apex_select_specs" && { since: "HEAD" }) } } })),
    { jsonrpc: "2.0", id: "router", method: "tools/call", params: { name: "apex_verify", arguments: { operation: "pick_tests", dryRun: true } } },
  ]);
  const by = (id) => out.find((m) => m.id === id);
  const listed = new Set(by("list").result.tools.map((t) => t.name));
  const all = new Set(by("all").result.tools.map((t) => t.name));
  for (const name of legacy) {
    assert.ok(!listed.has(name), `${name} is not listed`);
    assert.ok(all.has(name), `${name} is published with includeRoutes`);
  }
  // #11184: the capture routes leave too (the browser-guard matcher names apex_capture since #9953); routers stay.
  for (const name of CAPTURE_ROUTES) {
    assert.ok(!listed.has(name), `${name} is not listed`);
    assert.ok(all.has(name), `${name} is published with includeRoutes`);
  }
  for (const name of ["apex_verify", "apex_evidence", "apex_harness", "apex_capture",
    "apex_job_start", "output_read"].filter((n) => all.has(n))) assert.ok(listed.has(name), `${name} stays listed`);
  assert.equal(all.size - listed.size, legacy.length + CAPTURE_ROUTES.length);
  assert.equal(listed.size, 27, "27 here (#12228: five vendor tools behind apex_harness); the output gateway adds output_read for 28");
  const helpBody = by("help").result.structuredContent;
  assert.ok(!helpBody.tools.some((n) => legacy.includes(n)), "apex_help default lists only published tools");
  assert.deepEqual(helpBody.legacyRoutes.filter((n) => legacy.includes(n)).sort(), [...legacy].sort(), "legacy routes are listed separately");
  for (const name of ["apex_pick_tests", "apex_select_specs", "apex_bump_cache_check", "apex_verify_change_fast"]) {
    const body = by(`call:${name}`).result.structuredContent;
    assert.equal(body.ok, true, `${name} resolves by name: ${JSON.stringify(body).slice(0, 200)}`);
    assert.equal(body.dryRun, true);
  }
  assert.equal(by("router").result.structuredContent.ok, true, "the router reaches the same route");
  const instructions = by("init").result.instructions;
  const words = new Set(instructions.split(/[^\w]+/));
  assert.deepEqual([...legacy, ...CAPTURE_ROUTES].filter((name) => words.has(name)), [], "instructions do not route to an unlisted name");
  // 3,242 → 2,134 chars (#9419): the map names routers and their modes, not the routes behind them.
  assert.ok(instructions.length <= 2300, `instructions are ${instructions.length} chars`);
});

test("#11184: each unlisted capture route still runs by name and through apex_capture", () => {
  const modes = { apex_shot: "track_frame", apex_shot_survey: "track_survey", apex_capture_set: "capture_set", apex_hud_mock: "hud_mock",
    apex_hud_shot: "hud_frame", apex_hud_survey: "hud_survey", apex_ui_shot: "menu_frame" };
  const args = { apex_shot: { track: "monza" }, apex_shot_survey: { track: "spa" }, apex_ui_shot: { screen: "title" } };
  assert.deepEqual(Object.keys(modes).sort(), [...CAPTURE_ROUTES].sort());
  const out = rpc(Object.entries(modes).flatMap(([name, mode]) => [
    { jsonrpc: "2.0", id: `name:${name}`, method: "tools/call", params: { name, arguments: { dryRun: true, ...args[name] } } },
    { jsonrpc: "2.0", id: `router:${name}`, method: "tools/call", params: { name: "apex_capture", arguments: { mode, dryRun: true, ...args[name] } } },
  ]));
  for (const name of Object.keys(modes)) {
    const byName = out.find((m) => m.id === `name:${name}`).result.structuredContent;
    const routed = out.find((m) => m.id === `router:${name}`).result.structuredContent;
    assert.notEqual(byName.error, "unknown_tool", `${name} resolves by name`);
    assert.equal(routed.ok, byName.ok, `${name}: the router reaches the same route (${JSON.stringify(routed).slice(0, 160)})`);
    assert.equal(routed.error, byName.error, name);
    if (name !== "apex_capture_set") assert.equal(byName.ok, true, `${name} dry-runs: ${JSON.stringify(byName).slice(0, 200)}`);
    if (byName.argv) assert.deepEqual(routed.argv?.slice(0, 2), byName.argv.slice(0, 2), `${name} runs the same CLI`);
  }
});

test("tools/list stays compact and apex_help returns the full text it shortens", () => {
  const out = rpc([
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "apex_help", arguments: { tool: "apex_shot_survey" } } },
    { jsonrpc: "2.0", id: 4, method: "tools/list", params: { includeRoutes: true } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "apex_help", arguments: { tool: "apex_nope" } } },
  ]);
  const listed = out.find((m) => m.id === 1).result;
  assert.ok(JSON.stringify(listed).length < LIST_BUDGET, `tools/list is ${JSON.stringify(listed).length} bytes`);
  const help = listed.tools.find((t) => t.name === "apex_help");
  assert.equal(help.annotations.readOnlyHint, true);
  // #11184: the compact listing publishes no outputSchema, no "Apex 26 · " title and no default-valued hint.
  for (const t of listed.tools) {
    assert.equal(t.outputSchema, undefined, `${t.name} lists no outputSchema`);
    assert.doesNotMatch(t.title, /Apex 26/, `${t.name} title`);
    for (const [k, v] of Object.entries({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true })) {
      assert.notEqual(t.annotations?.[k], v, `${t.name} drops default ${k}`);
    }
    if (t.name === "apex_capture") {
      const cam = t.inputSchema.properties.cam;
      assert.ok(!cam.enum && /track_frame\|track_survey: park\|eye\|orbit\|cinematic\|trackside/.test(cam.description ?? ""),
        "apex_capture.cam is per-mode, not a merged HUD enum (#13145)");
    }
  }
  // apex_shot_survey is an unlisted route since #11184; its compact form is still what includeRoutes publishes.
  const short = out.find((m) => m.id === 4).result.tools.find((t) => t.name === "apex_shot_survey");
  const full = out.find((m) => m.id === 2).result.structuredContent;
  assert.equal(full.ok, true);
  assert.ok(full.description.length > short.description.length, "help carries the uncompacted description");
  assert.match(short.description, /apex_help/);
  assert.ok(Object.keys(full.inputSchema.properties.camera.properties).includes("fov"), "nested object bodies live in apex_help");
  for (const t of listed.tools) for (const k of t.inputSchema.required || []) assert.ok(t.inputSchema.properties[k], `${t.name} keeps required ${k}`);
  // Bryce 2026-10-20 ("All five"): the required circuit-id enum points at apex_catalog instead of listing 52 ids;
  // a shorter required enum (apex_job_start kind) stays inline, and the server still rejects an unknown id.
  for (const name of ["apex_frame_report"]) {
    const track = listed.tools.find((t) => t.name === name).inputSchema.properties.track;
    assert.equal(track.enum, undefined, `${name}.track lists no ids`);
    assert.ok(track.description.includes("apex_catalog"), `${name}.track points at apex_catalog`);
  }
  assert.ok(Array.isArray(listed.tools.find((t) => t.name === "apex_job_start").inputSchema.properties.kind.enum));
  const miss = out.find((m) => m.id === 3).result;
  assert.equal(miss.isError, true);
});

test("tools/list preserves every accepted top-level input for compact discovery tools", () => {
  const names = ["apex_ui_inspect", "apex_ui_diff", "apex_ui_mission_plan", "apex_garage_plan", "apex_viewer",
    "apex_garage", "apex_harness_sessions", "apex_harness_inbox"];
  const out = rpc([
    { jsonrpc: "2.0", id: "list", method: "tools/list" },
    // #12228: the two harness routes are unlisted; their compact schemas are still published with includeRoutes.
    { jsonrpc: "2.0", id: "all", method: "tools/list", params: { includeRoutes: true } },
    ...names.flatMap((tool) => [
      { jsonrpc: "2.0", id: tool, method: "tools/call", params: { name: "apex_help", arguments: { tool } } },
      { jsonrpc: "2.0", id: `${tool}:unknown`, method: "tools/call", params: { name: tool, arguments: { unsupportedDiscoveryInput: true } } },
    ]),
  ]);
  const listed = out.find((m) => m.id === "list").result;
  assert.ok(Buffer.byteLength(JSON.stringify(listed)) < LIST_BUDGET, "retain the discovery byte budget");
  // A small schema-aware client: exercise the published constraints, without invoking
  // browser tools or confusing a handler's business rules with JSON-schema admission.
  function accepts(value, spec) {
    if (spec.anyOf && !spec.anyOf.some((part) => accepts(value, part))) return false;
    if (Object.hasOwn(spec, "const") && value !== spec.const) return false;
    if (spec.enum && !spec.enum.includes(value)) return false;
    const type = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
    if (spec.type && !(Array.isArray(spec.type) ? spec.type : [spec.type]).some((t) => t === type || t === "integer" && Number.isInteger(value))) return false;
    if (typeof value === "number" && (spec.minimum != null && value < spec.minimum || spec.maximum != null && value > spec.maximum || spec.exclusiveMinimum != null && value <= spec.exclusiveMinimum || spec.exclusiveMaximum != null && value >= spec.exclusiveMaximum)) return false;
    if (typeof value === "string" && (spec.minLength != null && value.length < spec.minLength || spec.maxLength != null && value.length > spec.maxLength || spec.pattern && !new RegExp(spec.pattern).test(value))) return false;
    if (Array.isArray(value)) {
      if (spec.minItems != null && value.length < spec.minItems || spec.maxItems != null && value.length > spec.maxItems) return false;
      if (spec.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) return false;
      if (spec.items && !value.every((v) => accepts(v, spec.items))) return false;
    } else if (value && typeof value === "object") {
      if ((spec.required || []).some((key) => !Object.hasOwn(value, key))) return false;
      for (const [key, v] of Object.entries(value)) {
        if (!Object.hasOwn(spec.properties || {}, key)) {
          if (spec.additionalProperties === false) return false;
        } else if (!accepts(v, spec.properties[key])) return false;
      }
    }
    return true;
  }
  function sample(spec) {
    if (spec.enum) return spec.enum[0];
    if (spec.type === "boolean") return false;
    if (spec.type === "integer" || spec.type === "number") return spec.minimum ?? (spec.exclusiveMinimum != null ? spec.exclusiveMinimum + 1 : 0);
    if (spec.type === "array") return Array.from({ length: spec.minItems || 0 }, () => sample(spec.items || {}));
    if (spec.type === "object") return Object.fromEntries((spec.required || []).map((key) => [key, sample(spec.properties[key])]));
    return "x".repeat(spec.minLength || 1);
  }
  const routes = out.find((m) => m.id === "all").result.tools;
  // The listed router keeps every top-level input its five ops accept.
  const harness = listed.tools.find((tool) => tool.name === "apex_harness").inputSchema;
  for (const leaf of ["apex_harness_auth", "apex_harness_sessions", "apex_harness_issue", "apex_harness_inbox", "apex_harness_control"]) {
    for (const key of Object.keys(routes.find((tool) => tool.name === leaf).inputSchema.properties)) {
      assert.ok(Object.hasOwn(harness.properties, key), `apex_harness lists ${leaf}.${key}`);
    }
  }
  assert.deepEqual(harness.required, ["op"]);
  assert.equal(harness.additionalProperties, false);
  const patternedSamples = { "apex_harness_inbox.successor": "claude:session_Next" };
  for (const name of names) {
    const published = (listed.tools.find((tool) => tool.name === name) ?? routes.find((tool) => tool.name === name)).inputSchema;
    const full = out.find((m) => m.id === name).result.structuredContent.inputSchema;
    assert.deepEqual(Object.keys(published.properties).sort(), Object.keys(full.properties).sort(), `${name}: optional inputs remain discoverable`);
    assert.deepEqual(published.required || [], full.required || [], `${name}: required inputs retained`);
    assert.equal(published.additionalProperties, false, name);
    const base = sample(full);
    for (const [key, spec] of Object.entries(full.properties)) {
      const values = spec.enum ? [...spec.enum] : [patternedSamples[`${name}.${key}`] ?? sample(spec)];
      if (spec.minimum != null) values.push(spec.minimum);
      if (spec.maximum != null) values.push(spec.maximum);
      for (const value of values) {
        const args = { ...base, [key]: value };
        assert.ok(accepts(args, full), `${name}.${key}: fixture is valid against the full schema`);
        assert.ok(accepts(args, published), `${name}.${key}: valid full-schema value ${JSON.stringify(value)} survives discovery`);
      }
      const advertised = published.properties[key];
      if (advertised.enum) {
        assert.deepEqual(advertised.enum, spec.enum, `${name}.${key}: advertised enum stays accurate`);
        assert.equal(accepts({ ...base, [key]: "unsupported-enum-value" }, published), false, `${name}.${key}: advertised enum rejects invalid values`);
      }
      if (advertised.minimum != null) assert.equal(accepts({ ...base, [key]: advertised.minimum - 1 }, published), false, `${name}.${key}: advertised minimum rejects values below it`);
      if (advertised.maximum != null) assert.equal(accepts({ ...base, [key]: advertised.maximum + 1 }, published), false, `${name}.${key}: advertised maximum rejects values above it`);
      for (const bound of ["minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems"]) {
        if (advertised[bound] != null) assert.equal(advertised[bound], spec[bound], `${name}.${key}.${bound}`);
      }
    }
    for (const key of published.required || []) {
      const missing = { ...base };
      delete missing[key];
      assert.equal(accepts(missing, published), false, `${name}: missing ${key} rejected`);
    }
    assert.equal(accepts({ ...base, unsupportedDiscoveryInput: true }, published), false, `${name}: client rejects unknown keys`);
    assert.equal(out.find((m) => m.id === `${name}:unknown`).result.isError, true, `${name}: server still rejects unknown keys`);
  }
});

test("tool descriptions state the host ceiling and the per-call boot (#2673)", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/mcp/apex-tools-mcp.mjs"), "utf8");
  assert.match(src, /name: "apex_job_status"[\s\S]{0,500}at most \$\{JOB_STATUS_WAIT_MAX\}s/);
  assert.match(src, /name: "apex_agent"[\s\S]{0,300}COLD-BOOTS/);
});

test("servers boot with no node_modules: static import graphs (apex-tools, js-debugger) name only node: and relative modules", () => {
  // .mcp.json starts the server alongside SessionStart's npm install; a bare static import (sharp, 2026-10-18) crashed it to CONNECTION_CLOSED.
  const seen = new Set(), bare = [];
  const walk = (f) => {
    if (seen.has(f) || !fs.existsSync(f)) return;
    seen.add(f);
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']/gm)) {
      const spec = m[1] || m[2];
      if (spec.startsWith(".")) walk(path.resolve(path.dirname(f), spec));
      else if (!spec.startsWith("node:")) bare.push(`${spec} <- ${path.relative(ROOT, f)}`);
    }
  };
  walk(MCP);
  walk(path.join(ROOT, "tools/mcp/js-debugger-mcp.mjs"));
  assert.ok(seen.size > 3, `walked ${seen.size} files`);
  assert.deepEqual(bare, [], "load npm packages with a lazy `await import()` at the call site");
});

// Semantic inspection wrappers: browser-free contract tests, with injected CLI
// execution. A browser pass is owned by the parent and is not implied here.
test('UI inspector schema bounds sizes, selectors, flags and local target', () => {
  for (const args of [
    { viewports: Array(9).fill({ width: 844, height: 390 }) },
    { safe: [0, 1, 2] }, { safe: [0, 0, 201, 0] },
    { selector: 'x'.repeat(513) }, { screen: 'not-a-screen' },
    { boot: { width: 239, height: 390 } }, { flags: '--help' },
    { roundtrip: true },
  ]) {
    const r = callCli('apex_ui_inspect', { ...args, dryRun: true });
    assert.equal(r.status, 1, JSON.stringify(args));
    assert.equal(JSON.parse(r.stdout).error, 'bad_args');
  }
  const r = callCli('apex_ui_inspect', { screen: 'title', selector: '--help', styles: '#title', viewports: [{ width: 844, height: 390 }], touch: true, safe: [0, 59, 21, 59], roundtrip: true, dryRun: true });
  assert.equal(r.status, 0, r.stderr);
  const b = JSON.parse(r.stdout);
  assert.ok(b.argv.includes('--selector=--help'), 'selector cannot turn into CLI option');
  assert.ok(b.argv.includes('844x390'));
  assert.equal(b.lockOwner, 'tools/ui/explorer.mjs');
  for (const args of [{ target: 'deploy' }, { url: 'https://example.com' }, { out: '../escape' }]) {
    assert.equal(callCli('apex_ui_inspect', { ...args, dryRun: true }).status, 1);
  }
});

test('UI inspector delegates locking to the canonical CLI and summarizes unknown bindings', async () => {
  const { createUITools } = await import('../../tools/mcp/ui-tools.mjs');
  const dir = mkTmpDir('apex-ui-contract-');
  const report = { viewport: { width: 844, height: 390 }, controls: [
    { selector: '#a', binding: { status: 'matches' } },
    { selector: '#b', binding: { status: 'unavailable' } },
    { selector: '#c', binding: { status: 'unmapped' } },
  ], issues: [{ kind: 'small-target', selector: '#a' }], settlement: { stable: false } };
  const result = body => ({ content: [{ type: 'text', text: JSON.stringify(body) }] });
  let spawned = 0;
  const ctx = { ROOT: dir, assertSafeOut: p => path.resolve(dir, p), mockMode: () => false,
    occupancyRefuse: () => null, toolResult: result,
    refuse: (error, message) => result({ ok: false, error, message }),
    runSpawn: async (argv, options) => {
      spawned++; assert.equal(options.timeoutMs, 180000);
      const out = argv[argv.indexOf('--out') + 1];
      fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'inspection.json'), JSON.stringify(report));
      return result({ ok: true });
    } };
  try {
    const handlers = createUITools(ctx).handlers;
    const b = JSON.parse((await handlers.apex_ui_inspect({})).content[0].text);
    assert.equal(spawned, 1); assert.equal(b.ok, true);
    assert.equal(b.records[0].bindings.unavailable, 1);
    assert.equal(b.records[0].bindings.unmapped, 1);
    assert.equal(b.records[0].advisoryTotal, 1);
    assert.equal(b.records[0].settlement.stable, false);
    assert.match(b.limitation, /not a UI pass/);
    const busy = createUITools({ ...ctx, occupancyRefuse: () => result({ ok: false, error: 'lock_held' }) }).handlers;
    assert.equal(JSON.parse((await busy.apex_ui_inspect({})).content[0].text).error, 'lock_held');
    assert.equal(spawned, 1, 'busy check must prevent CLI spawn');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('saved UI diffs are browser free, reject incompatible or oversized evidence, and bound findings', async () => {
  const { createUITools } = await import('../../tools/mcp/ui-tools.mjs');
  const dir = mkTmpDir('apex-ui-diff-');
  const result = body => ({ content: [{ type: 'text', text: JSON.stringify(body) }] });
  const ctx = { ROOT: dir, assertSafeOut: p => path.resolve(dir, p), mockMode: () => false,
    toolResult: result, refuse: (error, message) => result({ ok: false, error, message }),
    runSpawn: () => { throw new Error('must not spawn'); }, occupancyRefuse: () => { throw new Error('must not inspect browser'); } };
  const handler = createUITools(ctx).handlers.apex_ui_diff;
  const save = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  const report = { provenance: { screen: 'title' }, viewport: { width: 844, height: 390 }, controls: [{ selector: '#a', value: 'one', binding: { status: 'unmapped' } }], issues: [] };
  try {
    save('before', report); save('after', { ...report, controls: [{ ...report.controls[0], value: 'two' }], issues: Array(101).fill({ kind: 'test' }) });
    let b = JSON.parse(handler({ before: 'before', after: 'after' }).content[0].text);
    assert.equal(b.ok, true); assert.equal(b.browser, false);
    assert.equal(b.comparisons[0].changedTotal, 1); assert.equal(b.comparisons[0].issues.length, 100); assert.equal(b.comparisons[0].totals.issues, 101);
    save('after', { ...report, viewport: { height: 390, width: 844 }, controls: [{ binding: { status: 'unmapped' }, value: 'one', selector: '#a' }] });
    b = JSON.parse(handler({ before: 'before', after: 'after' }).content[0].text);
    assert.equal(b.ok, true);
    assert.equal(b.comparisons[0].changedTotal, 0);
    assert.equal(b.comparisons[0].viewportChanged, false);

    const large = (letter, largeDiagnostics = false) => ({ provenance: report.provenance,
      records: [{ width: 844, height: 390 }, { width: 390, height: 844 }].map(viewport => ({
        phase: 'forward', requestedViewport: viewport, inspection: {
          viewport, controls: Array.from({ length: 100 }, (_, i) => ({
            selector: `#control-${i}`, name: letter.repeat(512), description: letter.repeat(512), value: letter.repeat(512),
            ...(i === 0 ? { box: { x: letter === 'a' ? 0 : 8 } } : {}),
          })), issues: letter === 'a' ? [] : [{ kind: 'test' }],
        },
      })),
      errors: largeDiagnostics ? Array.from({ length: 10 }, () => ({ kind: 'pageerror',
        details: Array.from({ length: 40 }, () => Array(4).fill(letter.repeat(512))),
      })) : [],
    });
    save('before', large('a')); save('after', large('b', true));
    const compact = handler({ before: './'.repeat(256 * 1024) + 'before', after: 'after' }).content[0].text;
    b = JSON.parse(compact);
    assert.equal(b.ok, true);
    assert.equal(b.truncated, true);
    assert.ok(Buffer.byteLength(compact) <= 512 * 1024);
    assert.equal(b.beforeFile, 'before');
    assert.equal(b.afterFile, 'after');
    assert.deepEqual(b.comparisons.map(({ index, viewport, changedTotal, totals, truncated }) =>
      ({ index, viewport, changedTotal, totals, truncated })), [
      { index: 0, viewport: { width: 844, height: 390 }, changedTotal: 100, totals: { added: 0, removed: 0, layout: 1, layoutContexts: 0, issues: 1 }, truncated: true },
      { index: 1, viewport: { width: 390, height: 844 }, changedTotal: 100, totals: { added: 0, removed: 0, layout: 1, layoutContexts: 0, issues: 1 }, truncated: true },
    ]);
    assert.ok(b.comparisons.every(c => !Object.hasOwn(c, 'changed')));
    assert.equal(b.afterDiagnostics.pageErrors, 10);
    assert.equal(b.afterDiagnostics.truncated, true);

    save('before', report);
    save('after', { ...report, viewport: { width: 1280, height: 800 } });
    assert.equal(JSON.parse(handler({ before: 'before', after: 'after' }).content[0].text).error, 'incompatible_inspections');
    // Matching requests cannot establish matching measured page sizes.
    const sweep = viewport => ({ records: [{ requestedViewport: report.viewport, phase: 'forward', inspection: { ...report, viewport } }] });
    for (const [before, after] of [
      [sweep(report.viewport), sweep({ width: 390, height: 844 })],
      [sweep(undefined), sweep(undefined)],
      [{ controls: [] }, { controls: [] }],
      [sweep({ width: 0, height: 390 }), sweep({ width: 0, height: 390 })],
    ]) {
      save('before', before);
      save('after', after);
      assert.equal(JSON.parse(handler({ before: 'before', after: 'after' }).content[0].text).error, 'incompatible_inspections');
    }
    save('before', report);
    save('after', { invalid: true });
    assert.equal(JSON.parse(handler({ before: 'before', after: 'after' }).content[0].text).error, 'bad_args');
    fs.writeFileSync(path.join(dir, 'after'), 'x'.repeat(5 * 1024 * 1024 + 1));
    assert.equal(JSON.parse(handler({ before: 'before', after: 'after' }).content[0].text).error, 'bad_args');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('named UI mission plans cannot supply actions or unbounded capture budgets', () => {
  for (const args of [{ mission: 'anything' }, { mission: 'first-race', maxShots: 6 }, { mission: 'first-race', timeoutSeconds: 181 }, { mission: 'first-race', actions: [] }]) {
    assert.equal(callCli('apex_ui_mission_plan', { ...args, dryRun: true }).status, 1);
  }
  const r = callCli('apex_ui_mission_plan', { mission: 'first-race', maxShots: 2, timeoutSeconds: 60, dryRun: true });
  assert.equal(r.status, 0, r.stderr);
  const b = JSON.parse(r.stdout);
  assert.equal(b.planOnly, true); assert.equal(b.written, false);
  assert.equal(b.limits.missions, 1); assert.equal(b.limits.maxShots, 2); assert.equal(b.limits.timeoutMs, 60000);
  assert.ok(b.argv.includes('replay'));
});

test('a named mission dry-run plan executes directly without a scenario file or browser', () => {
  const out = path.join(mkTmpDir('apex-named-replay-'), 'planned');
  const result = callCli('apex_ui_mission_plan', { mission: 'settings-persistence', out, maxShots: 2, timeoutSeconds: 45, dryRun: true });
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  const planDir = path.dirname(path.resolve(ROOT, plan.scenario));
  assert.equal(path.dirname(planDir), out);
  assert.deepEqual(plan.argv.slice(2), ['replay', '--mission', 'settings-persistence', '--out', path.join(planDir, 'run'), '--max-shots', '2', '--timeout-seconds', '45']);
  assert.equal(plan.written, false);
  assert.equal(fs.existsSync(out), false);
  const run = spawnSync(plan.argv[0], [...plan.argv.slice(1), '--dry-run'], {
    cwd: ROOT, encoding: 'utf8', timeout: 15000, env: { ...cleanEnv(), APEX_SUBAGENT: '1' },
  });
  assert.equal(run.status, 0, run.stderr);
  const replay = JSON.parse(run.stdout);
  assert.equal(replay.browser, false);
  assert.equal(replay.planOnly, true);
  assert.equal(replay.mission, plan.mission);
  assert.equal(replay.oracle, 'binding');
  assert.deepEqual(replay.limits, { missions: 1, actions: 13, maxShots: 2, timeoutMs: 45000, timeoutScope: 'guided-actions-and-evidence-after-boot' });
  assert.deepEqual(replay.limits, plan.limits);
  assert.deepEqual(replay.evidence, plan.evidence);
  assert.equal(fs.existsSync(out), false);
});

test('named mission plans isolate evidence and scenario snapshots under a shared output parent', () => {
  const out = mkTmpDir('apex-named-plans-');
  const plans = ['first-race', 'settings-persistence', 'first-race'].map(mission => {
    const result = callCli('apex_ui_mission_plan', { mission, out }, { APEX_MCP_MOCK: '0' });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  });
  assert.equal(new Set(plans.map(plan => plan.evidence.reportJson)).size, plans.length);
  assert.equal(new Set(plans.map(plan => plan.scenario)).size, plans.length);
  for (const plan of plans) {
    assert.equal(plan.written, true);
    const snapshot = path.resolve(ROOT, plan.scenario);
    assert.equal(path.dirname(path.dirname(snapshot)), out);
    assert.equal(JSON.parse(fs.readFileSync(snapshot)).id, plan.mission);
    assert.equal(fs.existsSync(path.dirname(plan.evidence.reportJson)), false, 'the browser-run directory is reserved for replay');
  }
});

test('garage plan uses canonical frame/paint/team selectors and explicit budgets without a browser', () => {
  for (const args of [
    { team: 'invented' }, { frames: ['unknown'] },
    { frames: ['spineTop', 'spineSide'], maxShots: 1 },
    { field: 'spineLogo', options: ['unknown'] },
    { field: 'spineLogo' }, { maxShots: 17 }, { budgetSeconds: 181 },
  ]) assert.equal(callCli('apex_garage_plan', { ...args, dryRun: true }).status, 1, JSON.stringify(args));
  const r = callCli('apex_garage_plan', { team: 'mclaren', frames: ['spineTop'], maxShots: 1, budgetSeconds: 180 });
  assert.equal(r.status, 0, r.stderr);
  const b = JSON.parse(r.stdout);
  assert.equal(b.browser, false); assert.equal(b.planOnly, true);
  assert.equal(b.plan.shotCount, 1); assert.equal(b.plan.budget, 180);
  const gloss = callCli('apex_garage_plan', { team: 'mclaren', frames: ['spineTop'], field: 'finish', options: ['gloss', 'chrome'], maxShots: 2, budgetSeconds: 180 });
  assert.equal(gloss.status, 0, gloss.stderr + gloss.stdout);
  const finishPlan = JSON.parse(gloss.stdout);
  assert.equal(finishPlan.browser, false); assert.equal(finishPlan.planOnly, true);
  assert.equal(finishPlan.plan.shotCount, 2); assert.equal(finishPlan.withinBudget, true);
  const help = JSON.parse(callCli('apex_help', { tool: 'apex_garage_plan' }).stdout);
  assert.deepEqual(help.inputSchema.dependentRequired, { field: ['options'], options: ['field'] });
});

test('canonical catalog and car filters integrate with the published MCP schemas', () => {
  let r = callCli('apex_catalog', { section: 'parts', category: 'fuel', team: 'haas', limit: 2 });
  assert.equal(r.status, 0, r.stderr);
  let b = JSON.parse(r.stdout);
  assert.equal(b.section, 'parts'); assert.ok(b.rows.length <= 2);
  assert.ok(b.rows.every(row => row.category === 'fuel'));
  for (const [name, args] of [
    ['apex_job_start', { kind: 'parts_sweep', categories: ['fuel'], team: 'haas' }],
  ]) {
    r = callCli(name, { ...args, dryRun: true });
    assert.equal(r.status, 0, r.stderr);
    b = JSON.parse(r.stdout);
    assert.ok(b.argv.includes('--cats=fuel')); assert.ok(b.argv.includes('--team=haas'));
    assert.equal(callCli(name, { ...args, team: 'invented', dryRun: true }).status, 1);
  }
});

test('named circuit locations are discoverable through the paged browser-free catalog', () => {
  const args = { section: 'locations', track: 'bahrain', limit: 1 };
  const [firstPage, secondPage, match, missingTrack] = callTools([
    ['apex_catalog', args], ['apex_catalog', { ...args, offset: 1 }],
    ['apex_catalog', { ...args, filter: 'sakhir tower' }], ['apex_catalog', { section: 'locations' }],
  ]);
  const first = firstPage.body, second = secondPage.body, filtered = match.body;
  assert.equal(first.ok, true);
  assert.equal(first.browser, false);
  assert.equal(first.rows[0].track, 'bahrain');
  assert.equal(first.nextOffset, second.offset);
  assert.notEqual(second.rows[0].id, first.rows[0].id);
  assert.equal(filtered.rows[0].id, 'bahrain/sakhir-tower');
  assert.equal(missingTrack.body.error, 'bad_args');
});

test('the four diagnostics job kinds stay on apex_job_start (the apex_diagnostics wrap left 2026-11-03)', async () => {
  const { DIAGNOSTIC_JOB_KINDS } = await import('../../tools/mcp/diagnostics-tools.mjs');
  assert.deepEqual([...DIAGNOSTIC_JOB_KINDS], ['memory_census', 'gpu_memory_census', 'renderer_probe', 'vm_lifecycle']);
  for (const kind of DIAGNOSTIC_JOB_KINDS) {
    const run = callCli('apex_job_start', { kind, dryRun: true });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const plan = JSON.parse(run.stdout);
    assert.equal(plan.kind, kind);
    assert.ok(plan.argv.some(s => s.endsWith('/tools/perf/diagnostics.mjs')), 'persistent bounded supervisor owns execution');
  }
  assert.equal(callCli('apex_job_start', { kind: 'shell', dryRun: true }).status, 1);
});

test("track-session accepts the flags shot-survey passes (--output-root, --designs): apex_shot_survey died with 'unknown flag'", async () => {
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, ["tools/shot/track-session.mjs", "--serve", "--track", "monza", "--output-root", "scratch/none", "--designs", "scratch/none.json"], { encoding: "utf8", timeout: 20000 });
  assert.doesNotMatch(r.stderr, /unknown flag/);
});

// ── robustness (code-hunter 2026-10-18) ──────────────────────────────────
test("serve exits through process.on('exit') on SIGTERM, so its child cleanup hooks run", { timeout: 15000 }, async () => {
  // Node's default SIGTERM skips exit hooks: every detached runSpawn group, garage, job and track session outlived the server.
  const dir = path.join(ROOT, "scratch", `apex-mcp-sig-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  const marker = path.join(dir, "exit-hook"), preload = path.join(dir, "hook.cjs");
  fs.writeFileSync(preload, `process.on("exit", (c) => require("fs").writeFileSync(${JSON.stringify(marker)}, String(c)));\n`);
  try {
    const child = spawn(process.execPath, ["-r", preload, MCP, "serve"], { cwd: ROOT, env: { ...cleanEnv(), APEX_MCP_MOCK: "1" }, stdio: ["pipe", "pipe", "ignore"] });
    const exited = new Promise((r) => child.on("exit", (code, sig) => r({ code, sig })));
    const replied = new Promise((r) => child.stdout.once("data", r));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
    await replied;   // the handlers are in place once serve answers
    child.kill("SIGTERM");
    const { code, sig } = await exited;
    assert.equal(sig, null, "the server exits itself instead of dying on the signal");
    assert.equal(code, 143);
    assert.equal(fs.readFileSync(marker, "utf8"), "143", "process.on('exit') hooks ran");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


async function openMockTrack(t) {
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  // A stand-in track-session child: ready line, one reply per request, exits on stdin EOF. No browser.
  const FIX = `process.stdout.write('{"ready":true}\\n');let b="";process.stdin.on("data",(d)=>{b+=d;let i;while((i=b.indexOf("\\n"))>=0){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);process.stdout.write(JSON.stringify({id:m.id,ok:true})+"\\n");}});`;
  let child;
  const { ctx, released } = extrasCtx({ spawnChild: (_c, _a, opts) => (child = spawn(process.execPath, ["-e", FIX], opts)) });
  const ex = createExtras(ctx);
  t.after(() => ex.closeAll("fixture cleanup"));
  const open = JSON.parse((await ex.handlers.apex_track({ op: "open", track: "monza" })).content[0].text);
  assert.equal(open.ok, true, JSON.stringify(open));
  return { ex, child, released };
}

test("apex_track close with dryRun reports the session and closes nothing; a real close still closes it", { timeout: 15000 }, async (t) => {
  const { ex, child, released } = await openMockTrack(t);
  const close = async (args) => JSON.parse((await ex.handlers.apex_track({ op: "close", ...args })).content[0].text);
  const preview = await close({ dryRun: true });
  assert.deepEqual([preview.ok, preview.dryRun, preview.op, preview.wouldClose?.track], [true, true, "close", "monza"]);
  assert.equal(ex.sessionInfo()?.track, "monza", "the session is still open");
  assert.equal(child.stdin.writableEnded, false);
  assert.equal(released.n, 0, "the browser lock is still held");

  const real = await close({});
  assert.deepEqual([real.closed, real.lockFree, ex.sessionInfo(), released.n], [true, true, null, 1]);
  assert.deepEqual(await close({ dryRun: true }), { ok: true, dryRun: true, op: "close", wouldClose: null, reason: "not open" });
});

test("closeAll ends an open apex_track session and frees its lock; a stdin EPIPE does not crash the server", { timeout: 15000 }, async (t) => {
  const { ex, child, released } = await openMockTrack(t);
  assert.doesNotThrow(() => child.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" })));
  const closing = ex.closeAll("stdio closed");
  assert.equal(ex.sessionInfo(), null, "the session is gone at once");
  const done = await closing;
  assert.equal(done.closed, true);
  assert.equal(released.n, 1, "the browser lock is released once the tree is gone");
  assert.equal(await ex.closeAll("again"), null, "closeAll with nothing open is a no-op");
});

test("garage stdin EPIPE on a dying child is logged, not an unhandled 'error'", { timeout: 5000 }, async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const { garageOpen, garageClose, releaseLock } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  // Hermetic occupancy (#5787): its own lock file and test-bg registry, so a parallel file holding the shared
  // scratch/apex-browser.lock (the contract and occupancy suites write it with their live pid) cannot refuse the open.
  const envKeys = ["APEX_MCP_PS", "APEX_BROWSER_LOCK", "APEX_TEST_BG_STATE"];
  const envBefore = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "apex-mcp-garage-epipe-"));
  process.env.APEX_MCP_PS = "";
  process.env.APEX_BROWSER_LOCK = path.join(dir, "apex-browser.lock");
  process.env.APEX_TEST_BG_STATE = path.join(dir, "test-bg.json");
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.pid = process.pid; child.kill = () => true;
  try {
    const r = await garageOpen({}, { spawnChild: () => { setImmediate(() => child.stdout.write('{"ready":true}\n')); return child; } });
    assert.equal(JSON.parse(r.content[0].text).ok, true, r.content[0].text);
    assert.equal(fs.existsSync(process.env.APEX_BROWSER_LOCK), true, "the open took this test's own lock");
    assert.doesNotThrow(() => child.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" })));
  } finally {
    garageClose("fixture teardown"); child.emit("exit", 0); releaseLock();
    for (const k of envKeys) { if (envBefore[k] === undefined) delete process.env[k]; else process.env[k] = envBefore[k]; }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a running browser job on disk is occupancy even after its one-shot `call` owner died", async () => {
  // jobStart via `call` records the CALL pid in the lock; it dies at once, the lock reads stale, and the job's browser runs on.
  const { createExtras } = await import("../../tools/mcp/apex-extras.mjs");
  const root = path.join(ROOT, "scratch", `apex-mcp-jobs-${process.pid}`);
  const dir = path.join(root, "artifacts", "logs", "apex-jobs");
  fs.mkdirSync(dir, { recursive: true });
  try {
    const ex = createExtras(extrasCtx({ ROOT: root }).ctx);
    assert.equal(ex.runningBrowserJob(), null);
    const manifest = (id, browser) => fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, kind: browser ? "hud_shot" : "verify_all",
      state: "running", pid: process.pid, browser, started: Date.now(), log: `artifacts/logs/apex-jobs/${id}.log` }));
    manifest(jid("verify_all", 1), false);
    assert.equal(ex.runningBrowserJob(), null, "a node-only job is not browser occupancy");
    manifest(jid("hud_shot", 2), true);
    assert.deepEqual(ex.runningBrowserJob(), { id: jid("hud_shot", 2), kind: "hud_shot", pid: process.pid });
    fs.writeFileSync(path.join(dir, `${jid("hud_shot", 2)}.exit`), "0");
    assert.equal(ex.runningBrowserJob(), null, "the job's recorded exit frees it");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const src = fs.readFileSync(MCP, "utf8");
  assert.match(src, /function occupancyRefuse\(\) \{[^}]*?lockInfo\(\)[\s\S]{0,800}?runningBrowserJob\(\)/, "occupancyRefuse consults the job list");
});

test("chrome-devtools-mcp.sh run tolerates a missing Chromium instead of exiting under set -e", () => {
  // SessionStart may still be installing Chromium when the MCP server starts; detect_chrome's exit 1 killed it for the session.
  const sh = fs.readFileSync(path.join(ROOT, "tools/mcp/chrome-devtools-mcp.sh"), "utf8");
  const fn = sh.match(/^wait_chrome\(\) \{[\s\S]*?^\}$/m);
  assert.ok(fn, "wait_chrome()");
  assert.match(sh, /run_mcp\(\) \{[\s\S]*?\n  local chrome\n  chrome="\$\(wait_chrome\)"/);   // the preflight lines sit between the brace and `local chrome`
  const r = spawnSync("bash", ["-c", `set -euo pipefail\nfind_chrome() { return 1; }\n${fn[0]}\nc="$(wait_chrome)"\nargs=(--x \${c:+--executablePath "$c"})\necho "rc=$? c=[$c] n=\${#args[@]}"`],
    { encoding: "utf8", env: { ...cleanEnv(), APEX_CHROME_WAIT_S: "0" }, timeout: 10000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /rc=0 c=\[\] n=1/);
  assert.match(r.stderr, /starting without --executablePath/);
});


// ---- apex_cursor_agents: one tool, a verb argument, a four-property listing -------------------------------------------

// W25 (2026-11-10): the instructions named 29 of 34 tools; apex_bump_cache_check advertised since (the CLI exits 2 on
// --since) plus target/url that changed nothing; apex_graph_parity {base:"HEAD"} on a clean tree diffed the tree with itself.
test("the server instructions name every tool in the table, and a tool the prose misses is appended", async () => {
  const out = rpc([{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/list" }]);
  const instructions = out.find((m) => m.id === 1).result.instructions;
  const names = out.find((m) => m.id === 2).result.tools.map((t) => t.name).filter((n) => n.startsWith("apex_"));
  assert.equal(names.length, 27, names.join(",")); // 31 since #11184 (capture routes unlisted); 27 since #12228 (apex_harness)
  const missing = names.filter((n) => !new RegExp(`\\b${n}\\b`).test(instructions));
  assert.deepEqual(missing, [], "every registered apex_* tool appears in the instructions");
  assert.ok(instructions.length <= 4096, `Claude Code keeps 4,096 chars of instructions (got ${instructions.length})`);
  const { routesFor } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const extra = routesFor([{ name: "apex_status" }, { name: "apex_zz_new", description: "Tree (no browser) — does a new thing, briefly; more text." }]);
  assert.equal(extra.split("\n").at(-1), "Also: apex_zz_new (does a new thing, briefly).");
});

test("apex_bump_cache_check: every schema field maps to a flag bump-cache.mjs accepts (dryRun is the wrapper's)", () => {
  const usage = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/bump-cache.mjs"), "--bogus-flag"], { encoding: "utf8", cwd: ROOT });
  assert.equal(usage.status, 2);
  const accepted = new Set((usage.stderr.match(/accepts: (.*)/) || [])[1].trim().split(/\s+/));
  assert.ok(accepted.has("--check") && accepted.has("--json"), usage.stderr);
  const tools = rpc([{ jsonrpc: "2.0", id: 1, method: "tools/list", params: { includeRoutes: true } }]).find((m) => m.id === 1).result.tools;
  const props = tools.find((t) => t.name === "apex_bump_cache_check").inputSchema.properties;
  const flagsOf = (argv) => argv.slice(2).filter((a) => a.startsWith("-"));
  const base = JSON.parse(callCli("apex_bump_cache_check", { dryRun: true }).stdout);
  assert.equal(base.dryRun, true, "dryRun plans without running");
  for (const f of flagsOf(base.argv)) assert.ok(accepted.has(f), `${f} is not a bump-cache flag`);
  const sample = { string: "HEAD~1", boolean: true, number: 1, integer: 1 };
  for (const [key, spec] of Object.entries(props)) {
    if (key === "dryRun") continue;
    const r = JSON.parse(callCli("apex_bump_cache_check", { dryRun: true, [key]: spec.enum ? spec.enum.at(-1) : sample[spec.type] }).stdout);
    assert.notEqual(r.error, "bad_args", `${key}: ${r.message}`);
    const added = flagsOf(r.argv || []).filter((f) => !flagsOf(base.argv).includes(f));
    assert.ok(added.length, `${key} is advertised but changes nothing in the argv (${JSON.stringify(r.error || "")})`);
    for (const f of added) assert.ok(accepted.has(f), `${key} maps to ${f}, which bump-cache.mjs rejects`);
  }
  const real = JSON.parse(callCli("apex_bump_cache_check", {}, { APEX_MCP_MOCK: "" }).stdout);
  assert.notEqual(real.exit, 2, `the pinned argv is accepted by the CLI: ${real.stderr}`);
});

test("graph parity: selfParity spots a base that IS the working tree (tracked diff and untracked files count)", async () => {
  const { selfParity } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const repo = fs.mkdtempSync(path.join(ROOT, "scratch", "graph-parity-self-"));
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  try {
    git("init", "-q");
    const engine = path.join(repo, "js", "engine.js");
    fs.mkdirSync(path.dirname(engine));
    fs.writeFileSync(engine, "1\n");
    fs.writeFileSync(path.join(repo, "README"), "x\n");
    git("add", ".");
    git("commit", "-qm", "base");
    assert.equal(selfParity("HEAD", repo), true, "clean tree vs HEAD is a self-comparison");
    fs.writeFileSync(path.join(repo, "README"), "y\n");
    assert.equal(selfParity("HEAD", repo), true, "a change outside js/ and the manifest does not affect parity");
    fs.writeFileSync(engine, "2\n");
    assert.equal(selfParity("HEAD", repo), false, "a tracked js/ edit is a real diff");
    fs.writeFileSync(engine, "1\n");
    fs.writeFileSync(path.join(repo, "js", "added.js"), "new\n");
    assert.equal(selfParity("HEAD", repo), false, "an untracked js/ file is a real diff");
    assert.equal(selfParity("no-such-ref", repo), false, "an unknown ref is left to the CLI to report");
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("apex_graph_parity refuses a base that is the working tree itself; dryRun still shows the plan", async (t) => {
  const { selfParity } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  if (!selfParity("HEAD")) return t.skip("js/ or tools/manifest.cjs differs from HEAD in this checkout, so HEAD is a real base here");
  for (const args of [{ base: "HEAD", id: "monza" }, { base: "HEAD", all: true }]) {
    const r = callCli("apex_graph_parity", args, { APEX_MCP_MOCK: "" });
    const body = JSON.parse(r.stdout);
    assert.equal(body.error, "bad_args", r.stdout.slice(0, 600));
    assert.equal(body.message.startsWith('apex_graph_parity: base "HEAD" is the working tree itself'), true, body.message);
    assert.equal(body.argv, undefined, "refused before graph-parity.cjs spawns");
  }
  assert.equal(JSON.parse(callCli("apex_graph_parity", { base: "HEAD", id: "monza", dryRun: true }, { APEX_MCP_MOCK: "" }).stdout).dryRun, true);
});

test("MCP concurrency: the first cancel marker is published whole; a concurrent reader never parses a partial file (#5695)", { timeout: 20000 }, async () => {
  const { publishJobFileOnce } = await import("../../tools/mcp/job-admission.mjs");
  const root = fs.mkdtempSync(path.join(ROOT, "artifacts", "mcp-cancel-marker-"));
  const marker = path.join(root, "job.cancelled"), write = fs.writeFileSync;
  // A marker big enough that a non-atomic write lands in several chunks.
  const body = { state: "cancelled", ended: 1, exit: null, cleanup: { pids: Array.from({ length: 4000 }, (_, i) => i + 1), complete: false } };
  let reader;
  try {
    // Deterministic half: while the bytes are being written the marker name does not exist yet.
    let checked = false;
    fs.writeFileSync = (file, ...rest) => {
      if (String(file).startsWith(`${marker}.`)) { checked = true; assert.equal(fs.existsSync(marker), false, "marker name is visible before its bytes"); }
      return write(file, ...rest);
    };
    assert.equal(publishJobFileOnce(marker, body), true);
    fs.writeFileSync = write;
    assert.ok(checked, "the marker is written through a sibling temp file");
    assert.deepEqual(JSON.parse(fs.readFileSync(marker, "utf8")), body);
    // A second canceller neither throws nor replaces the first marker, and leaves no temp file.
    assert.equal(publishJobFileOnce(marker, { ...body, ended: 2 }), false);
    assert.equal(JSON.parse(fs.readFileSync(marker, "utf8")).ended, 1, "first canceller wins");
    assert.deepEqual(fs.readdirSync(root), ["job.cancelled"]);
    fs.rmSync(marker);
    // Loaded-reader half: another OS process polls the marker the way readCancellation does.
    const done = path.join(root, "done");
    reader = spawn(process.execPath, ["-e", `
      const fs=require('node:fs'); let seen=0, torn=0;
      while (!fs.existsSync(${JSON.stringify(done)})) {
        let text; try { text = fs.readFileSync(${JSON.stringify(marker)}, 'utf8'); } catch { continue; }
        seen++; try { JSON.parse(text); } catch { torn++; }
      }
      process.stdout.write(JSON.stringify({ seen, torn }));
    `], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    reader.stdout.on("data", (d) => { out += d; });
    const exited = new Promise((resolve) => reader.on("exit", resolve));
    const deadline = Date.now() + 3000;
    for (let i = 0; i < 400 && Date.now() < deadline; i++) {
      assert.equal(publishJobFileOnce(marker, { ...body, ended: i }), true);
      await new Promise((r) => setImmediate(r));
      fs.rmSync(marker);
    }
    write(done, "");
    await exited;
    const { seen, torn } = JSON.parse(out);
    assert.equal(torn, 0, `reader parsed ${torn} partial markers of ${seen} reads`);
  } finally { fs.writeFileSync = write; if (reader?.exitCode === null) reader.kill(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("MCP concurrency: apex-extras writes no job marker or manifest in place (#5695)", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/mcp/apex-extras.mjs"), "utf8");
  assert.doesNotMatch(src, /writeFileSync\(\s*(jobCancelPath|jobManifestPath|mf\b)/, "use publishJobFileOnce / publishJobManifest (tmp in the same dir, then link or rename)");
});

// #10805: the flat tools/list schema is the distinct argument names, not a union of
// operations. Each provider's operations and arguments are its variant. dryRun only.
test("#10805: apex_harness_control variants match each provider and the flat schema does not", async () => {
  const BC = "bc-11111111-1111-4111-8111-111111111111";
  const RUN = "run-11111111-1111-4111-8111-111111111111";
  const PROMPT = "Preview the next step.";
  const SESSION = "session_preview";
  const PAGE = `1.${"ab".repeat(32)}`;
  const admitted = {
    "claude-code": {
      list: { limit: 5, cursor: PAGE },
      verify: { sessionId: SESSION },
      start: { prompt: PROMPT },
      followup: { sessionId: SESSION, prompt: PROMPT },
      steer: { sessionId: SESSION, prompt: PROMPT },
    },
    "cursor-cloud": {
      start: { prompt: PROMPT, sessionId: BC, ref: "main" },
      followup: { sessionId: BC, prompt: PROMPT },
      steer: { sessionId: BC, prompt: PROMPT },
      cancel: { sessionId: BC, runId: RUN },
      archive: { sessionId: BC },
      unarchive: { sessionId: BC },
    },
    "grok-cloud": {
      start: { prompt: PROMPT },
      status: { sessionId: BC, runId: RUN },
      followup: { sessionId: BC, prompt: PROMPT },
      steer: { sessionId: BC, prompt: PROMPT },
      cancel: { sessionId: BC, runId: RUN },
      archive: { sessionId: BC },
      unarchive: { sessionId: BC },
    },
  };
  const leaves = {
    "claude-code": controlClaudeCloud,
    "cursor-cloud": controlCursor,
    "grok-cloud": controlGrok,
  };
  const providers = Object.keys(admitted);
  const calls = [
    { jsonrpc: "2.0", id: "list", method: "tools/list", params: { includeRoutes: true } },
    { jsonrpc: "2.0", id: "help", method: "tools/call", params: { name: "apex_help", arguments: { tool: "apex_harness_control" } } },
    ...providers.map((provider) => ({
      jsonrpc: "2.0", id: `variant:${provider}`, method: "tools/call",
      params: { name: "apex_help", arguments: { tool: "apex_harness_control", variant: provider } },
    })),
    ...providers.flatMap((provider) => Object.entries(admitted[provider]).map(([operation, args]) => ({
      jsonrpc: "2.0", id: `route:${provider}:${operation}`, method: "tools/call",
      params: { name: "apex_harness_control", arguments: { provider, operation, ...args, dryRun: true } },
    }))),
    { jsonrpc: "2.0", id: "bad", method: "tools/call", params: { name: "apex_harness_control", arguments: { provider: "cursor-cloud", operation: "list", limit: 5, dryRun: true } } },
  ];
  const out = rpc(calls);
  const by = (id) => out.find((message) => message.id === id);
  const listed = by("list").result.tools.find((tool) => tool.name === "apex_harness_control");
  const help = by("help").result.structuredContent;
  assert.equal(help.ok, true);
  assert.deepEqual(help.variantNames, providers);
  // #13911: the no-variant help names each variant; {variant} serves its schema.
  const variants = Object.fromEntries(providers.map((p) => [p, by(`variant:${p}`).result.structuredContent.inputSchema]));
  assert.equal(listed.inputSchema.additionalProperties, false);
  assert.deepEqual(listed.inputSchema.required, ["provider", "operation"]);
  assert.equal(listed.inputSchema.properties.operation.enum, undefined);
  assert.equal(help.inputSchema.properties.operation.enum, undefined);
    assert.ok(help.description.length <= 270, `description is ${help.description.length} chars`);
    // #12228: unlisted behind apex_harness {op: "control"}; apex_help still carries each provider's operations.
    assert.equal(listed.description, "Tree — compatibility route. Prefer apex_harness. See apex_help.");
    const described = help.description.slice("Tree — one provider. ".length, help.description.indexOf(". See apex_help"));
    assert.deepEqual(described.split(". "), providers.map((provider) =>
      `${provider}: ${variants[provider].properties.operation.enum.join(", ")}`));
  assert.equal(help.inputSchema.properties.limit.description, "claude-code only.");
  assert.equal(help.inputSchema.properties.ref.description, "cursor-cloud only.");
  assert.equal(help.inputSchema.properties.runId.description, "cursor-cloud, grok-cloud only.");
  const union = new Set(["provider"]);
  for (const provider of providers) {
    const schema = variants[provider];
    const shown = by(`variant:${provider}`).result.structuredContent;
    assert.equal(shown.variant, provider);
    assert.deepEqual(shown.inputSchema, schema);
    const ops = schema.properties.operation.enum;
    assert.deepEqual([...ops].sort(), Object.keys(admitted[provider]).sort(), provider);
    const used = new Set(["operation", "dryRun"]);
    for (const [operation, args] of Object.entries(admitted[provider])) {
      for (const key of Object.keys(args)) used.add(key);
      const leaf = await leaves[provider]({ operation, ...args, dryRun: true }, { root: ROOT });
      assert.equal(leaf.ok, true, `${provider} ${operation}: ${JSON.stringify(leaf)}`);
      assert.equal(leaf.dryRun, true, provider);
      const routed = by(`route:${provider}:${operation}`).result.structuredContent;
      assert.equal(routed.ok, true, `${provider} ${operation} route: ${JSON.stringify(routed)}`);
      assert.equal(routed.dryRun, true);
    }
    assert.deepEqual([...used].sort(), Object.keys(schema.properties).sort(), `${provider} arguments`);
    for (const key of Object.keys(schema.properties)) union.add(key);
    const foreign = providers.flatMap((other) => (other === provider ? [] : Object.keys(admitted[other]))).find((op) => !ops.includes(op));
    assert.equal(typeof foreign, "string", provider);
    const refused = await leaves[provider]({ operation: foreign, dryRun: true }, { root: ROOT });
    assert.equal(refused.ok, false, `${provider} must refuse ${foreign}`);
    assert.equal(refused.error, "bad_args");
  }
  assert.deepEqual(Object.keys(listed.inputSchema.properties).sort(), [...union].sort());
  assert.equal(variants["grok-cloud"].properties.operation.enum.includes("status"), true);
  assert.equal(variants["claude-code"].properties.operation.enum.includes("status"), false);
  assert.equal(variants["cursor-cloud"].properties.operation.enum.includes("status"), false);
  assert.equal(Object.hasOwn(variants["cursor-cloud"].properties, "limit"), false);
  const cursorOps = variants["cursor-cloud"].properties.operation.enum.join(", ");
  const bad = by("bad").result.structuredContent;
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "bad_args");
  assert.equal(bad.message, `cursor-cloud operation must be one of ${cursorOps}; unknown argument limit.`);
});

test("#13911: every router's no-variant apex_help fits NATIVE_MAX and names every variant", async () => {
  const { NATIVE_MAX } = await import("../../tools/agent/output.mjs");
  const listed = rpc([{ jsonrpc: "2.0", id: "list", method: "tools/list", params: { includeRoutes: true } }])
    .find((m) => m.id === "list").result.tools.map((t) => t.name);
  const helps = rpc(listed.map((name) => ({ jsonrpc: "2.0", id: name, method: "tools/call",
    params: { name: "apex_help", arguments: { tool: name } } })));
  const routers = helps.filter((m) => m.result?.structuredContent?.variantNames);
  for (const name of ["apex_capture", "apex_evidence", "apex_harness", "apex_verify", "apex_harness_control"]) {
    assert.ok(routers.some((m) => m.id === name), `${name} lists variantNames`);
  }
  const shown = rpc(routers.flatMap((m) => m.result.structuredContent.variantNames.map((variant) => ({
    jsonrpc: "2.0", id: `${m.id}:${variant}`, method: "tools/call",
    params: { name: "apex_help", arguments: { tool: m.id, variant } } }))));
  for (const m of routers) {
    const help = m.result.structuredContent;
    const size = JSON.stringify(help).length;
    assert.ok(size <= NATIVE_MAX, `${m.id} help is ${size} B > ${NATIVE_MAX}`);
    assert.equal(Object.hasOwn(help, "variants"), false, m.id);
    assert.deepEqual(Object.keys(help.variantSummary), help.variantNames, m.id);
    for (const variant of help.variantNames) {
      assert.equal(typeof help.variantSummary[variant], "string", `${m.id}:${variant}`);
      const one = shown.find((r) => r.id === `${m.id}:${variant}`).result.structuredContent;
      assert.equal(one.ok, true, `${m.id}:${variant}`);
      assert.equal(one.inputSchema.type, "object", `${m.id}:${variant}`);
    }
  }
  const capture = JSON.stringify(routers.find((m) => m.id === "apex_capture").result.structuredContent).length;
  assert.ok(capture < 4000, `apex_capture help is ${capture} B (was 25,152)`);
});

// #13910: ui-tools.mjs needs only the screen-id enum; menu-screens.mjs loads playwright (~290 ms) for its
// device descriptors. A resolve hook that refuses `playwright` proves neither ui-tools nor the apex-tools server
// reaches it at import, and the enum is still the full SCREENS list.
test("ui-tools.mjs and apex-tools-mcp.mjs import no playwright; the screen enum matches SCREENS", async () => {
  // Both doors: an ESM resolve hook (import) and Module._load (createRequire's require, as menu-screens uses).
  const hook = "data:text/javascript," + encodeURIComponent(
    "export async function resolve(s, c, next) { if (/^playwright(-core)?($|\\/)/.test(s)) throw new Error('playwright imported via ' + c.parentURL); return next(s, c); }");
  const probe = (file) => `import M, { register } from "node:module"; register(${JSON.stringify(hook)});
const load = M._load; M._load = function (r, ...a) { if (/^playwright(-core)?($|\\/)/.test(r)) throw new Error("playwright required"); return load.call(this, r, ...a); };
await import(${JSON.stringify(path.join(ROOT, file))});`;
  for (const file of ["tools/mcp/ui-tools.mjs", "tools/mcp/apex-tools-mcp.mjs"]) {
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe(file)],
      { cwd: ROOT, encoding: "utf8", env: cleanEnv(), timeout: 30000 });
    assert.equal(r.status, 0, `${file} import closure reached playwright:\n${r.stderr}`);
  }
  assert.notEqual(spawnSync(process.execPath, ["--input-type=module", "-e", probe("tools/ui/menu-screens.mjs")],
    { cwd: ROOT, encoding: "utf8", env: cleanEnv(), timeout: 30000 }).status, 0, "the probe must catch menu-screens' own require");
  const { UI_INSPECT_SCHEMA } = await import("../../tools/mcp/ui-tools.mjs");
  const { SCREENS } = await import("../../tools/ui/menu-screens.mjs");
  assert.deepEqual(UI_INSPECT_SCHEMA.properties.screen.enum, SCREENS.map((s) => s.id));
});
