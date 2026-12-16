// #2957 + workflow tools: Node targets, debugger_node_test (probes, captures, parallel files,
// child auto-attach, node --test runner, timeout), debugger_break / debugger_collect against a live
// Node inspector, and the pause-cause / step-wait / query-less URL fixes. Real Node processes, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, on, once } from "node:events";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { discoverTargets, presentTargets } from "../../tools/mcp/js-debugger-cdp.mjs";

const targets = async (endpoint, kind = "default") => presentTargets(await discoverTargets(endpoint), kind);
import { DebugSession, attachableUrl, breakpointTarget } from "../../tools/mcp/js-debugger-session.mjs";
import { callTool, TOOLS } from "../../tools/mcp/js-debugger-mcp.mjs";
import { descendsFrom, nodeTest, probeCondition, repoFile } from "../../tools/mcp/js-debugger-node.mjs";

const FX = "tests/fixtures/js-debugger";
async function inspectBrk(file, { ipc = false } = {}) {
  const stdio = ["ignore", "ignore", "pipe"];
  if (ipc) stdio.push("ipc");
  const p = spawn(process.execPath, ["--inspect-brk=127.0.0.1:0", file], { stdio });
  let err = "";
  p.stderr.on("data", d => { err += d; });
  while (!/ws:\/\/127\.0\.0\.1:(\d+)/.test(err)) await new Promise(r => setTimeout(r, 20));
  return { p, endpoint: `http://127.0.0.1:${err.match(/ws:\/\/127\.0\.0\.1:(\d+)/)[1]}` };
}

test("#2957: a Node inspector lists as type node; the default and node/all filters include it", async () => {
  const { p, endpoint } = await inspectBrk(`${FX}/live.fixture.cjs`);
  try {
    const rows = await targets(endpoint);
    assert.equal(rows.length, 1); assert.equal(rows[0].type, "node"); assert.match(rows[0].url, /^file:\/\/.*live\.fixture\.cjs$/);
    assert.equal((await targets(endpoint, "node")).length, 1);
    assert.equal((await targets(endpoint, "all")).length, 1);
    assert.equal((await targets(endpoint, "page")).length, 0);
  } finally { p.kill("SIGKILL"); }
});

test("attachable URLs: node file scripts and url-less workers attach; remote pages and url-less pages do not", () => {
  assert.equal(attachableUrl({ type: "node", url: "file:///repo/x.mjs" }), true);
  assert.equal(attachableUrl({ type: "worker", url: "" }), true);
  assert.equal(attachableUrl({ type: "page", url: "http://127.0.0.1:3456/" }), true);
  assert.equal(attachableUrl({ type: "page", url: "" }), false);
  assert.equal(attachableUrl({ type: "page", url: "https://brycejmurrin.github.io/f1-game/" }), false);
  assert.equal(attachableUrl({ type: "node", url: "https://evil.test/x.js" }), false);
});

test("query-less and bare-path breakpoint URLs match any ?v= query; Node targets take repo paths", () => {
  const re = new RegExp(breakpointTarget("js/agent/apex.js", { type: "page" }).urlRegex);
  for (const u of ["http://127.0.0.1:3456/js/agent/apex.js?v=dev", "http://127.0.0.1:3456/js/agent/apex.js?v=1695", "http://127.0.0.1:3456/js/agent/apex.js"]) assert.match(u, re);
  assert.doesNotMatch("http://127.0.0.1:3456/js/agent/apex.json", re);
  assert.doesNotMatch("http://127.0.0.1:3456/js/agent/xapex.js", re);
  assert.deepEqual(breakpointTarget("http://127.0.0.1:3456/a.js?v=1", { type: "page" }), { url: "http://127.0.0.1:3456/a.js?v=1" });
  // Node: a repo path matches the vm filename forms (absolute file://, repo-relative, bare name), not the same name in another directory.
  const node = new RegExp(breakpointTarget(`${FX}/lib.fixture.cjs`, { type: "node" }).urlRegex);
  for (const u of [`file:///repo/${FX}/lib.fixture.cjs`, `${FX}/lib.fixture.cjs`, "lib.fixture.cjs"]) assert.match(u, node);
  assert.doesNotMatch(["tests", "lib.fixture.cjs"].join("/"), node);
});

test("debugger_node_test: TAP TODO directives do not count as failures", async () => {
  const file = `${FX}/todo.fixture.mjs`;
  const expected = await nodeTest({ file, testNamePattern: "expected|with reason" });
  assert.equal(expected.ok, true, expected.runs[0].stdoutTail);
  assert.equal(expected.runs[0].summary.fail, 0);
  assert.deepEqual(expected.runs[0].summary.failed, []);

  const mixed = await nodeTest({ file });
  assert.equal(mixed.ok, false);
  assert.equal(mixed.runs[0].summary.fail, 1);
  assert.deepEqual(mixed.runs[0].summary.failed, [String.raw`real \# TODO in name`]);
});

test("debugger_node_test: exact hit counts, values, locals captures, TAP failures, probes in another file", async () => {
  const r = await nodeTest({ file: `${FX}/sample.fixture.mjs`, probes: [
    { line: 7, expression: "({a, b, sum})", captureLocals: 2 },
    { file: `${FX}/lib.fixture.cjs`, line: 4, expression: "x * k" },
    { line: 6, condition: "a === 1" }, { line: 7, column: 3 }] });
  const run = r.runs[0];
  assert.equal(r.ok, false); assert.deepEqual(r.failed, [`${FX}/sample.fixture.mjs`]);
  assert.equal(run.exitCode, 1); assert.equal(run.summary.tests, 3, run.stdoutTail);
  assert.equal(run.summary.pass, 2, run.stdoutTail); assert.equal(run.summary.fail, 1, run.stdoutTail);
  assert.deepEqual(run.summary.failed, ["fails on purpose"]);
  const [p1, p2] = run.probes;
  assert.equal(p1.hits, 1501); assert.deepEqual(p1.resolved, [7]);
  assert.equal(p1.values.length, 20); assert.equal(p1.values[0], '{"a":0,"b":1,"sum":1}');
  assert.equal(p1.captures.length, 2); assert.deepEqual([p1.captures[1].locals.a, p1.captures[1].locals.sum], [1, 2]);
  assert.match(p1.captures[0].stack[0], /^add tests\/fixtures\/js-debugger\/sample\.fixture\.mjs:7:/);
  assert.match(p1.captures[0].locals.add, /^function add\(a, b\) \{$/);
  assert.equal(p2.hits, 1); assert.deepEqual(p2.values, [6]);
  assert.equal(run.probes[2].hits, 2); // a === 1 in "adds" and in "fails on purpose"
  // Line 7 col 1 and col 3 resolve to the same `return`: both count, captures stay with p1.
  assert.equal(run.probes[3].hits, 1501); assert.equal(run.probes[3].captures.length, 0);
});

test("debugger_node_test runs files in parallel, each on its own inspector port", async () => {
  const started = Date.now();
  const r = await nodeTest({ files: [`${FX}/sample.fixture.mjs`, `${FX}/sample.fixture.mjs`, `${FX}/spawner.fixture.mjs`], probes: [{ file: `${FX}/lib.fixture.cjs`, line: 4 }], concurrency: 3 });
  assert.equal(r.files, 3);
  assert.deepEqual(r.runs.map(x => x.probes[0].hits), [1, 1, 0]);
  assert.equal(r.runs[2].exitCode, 0);
  assert.ok(Date.now() - started < 20000);
});

test("children:true auto-attaches a spawned Node process; runner:test debugs the real node --test child", async () => {
  const kids = (await nodeTest({ file: `${FX}/spawner.fixture.mjs`, children: true, probes: [{ file: `${FX}/lib.fixture.cjs`, line: 4, expression: "x" }] })).runs[0];
  assert.equal(kids.exitCode, 0); assert.equal(kids.processes.length, 1);
  assert.equal(kids.probes[0].hits, 1); assert.deepEqual(kids.probes[0].values, [5]);
  const viaTest = (await nodeTest({ file: `${FX}/sample.fixture.mjs`, runner: "test", probes: [{ line: 7, expression: "sum" }] })).runs[0];
  assert.equal(viaTest.runner, "test"); assert.equal(viaTest.probes[0].hits, 1501); assert.equal(viaTest.summary.fail, 1);
});

test("R4: a probe hits vm-loaded copies under relative, absolute and no filename; vmTopLevel adds top-level lines", async () => {
  const probe = { file: `${FX}/vmlib.fixture.js`, line: 4, expression: "x" };
  // Default: relative + absolute bind by URL, the unnamed copy by source inside its pre-run pause,
  // so all three loads count both triple(1) at load and triple(2), plus the top-level line.
  const run = (await nodeTest({ file: `${FX}/vm.fixture.mjs`, probes: [probe, { file: `${FX}/vmlib.fixture.js`, line: 6 }] })).runs[0];
  assert.equal(run.exitCode, 0, run.stdoutTail);
  assert.equal(run.probes[0].hits, 6); assert.equal(run.probes[0].contexts, 3); assert.equal(run.probes[1].hits, 3);
  assert.equal(run.probes[0].boundBy, "source (unnamed vm script)");
  // vmTopLevel:false binds off scriptParsed. The two named copies bind by URL before they run, so they count exactly
  // (triple(1) at load + triple(2)) = 4. The unnamed copy binds asynchronously (getScriptSource + setBreakpoint) while
  // the load's own tick keeps running, so it is BEST EFFORT by design (see instrument() in js-debugger-node.mjs): it
  // adds 0 to 2 hits depending on whether the bind beats the calls (a loaded box lets it win: 6 seen on Pages 39542220581).
  const parsed = (await nodeTest({ file: `${FX}/vm.fixture.mjs`, vmTopLevel: false, probes: [probe] })).runs[0];
  assert.ok(parsed.probes[0].hits >= 4 && parsed.probes[0].hits <= 6, `the named copies give 4, the unnamed one adds 0..2: ${parsed.probes[0].hits}`);
  assert.ok(parsed.probes[0].contexts >= 2, `both named copies were hit: ${parsed.probes[0].contexts} contexts`);
  // A pause budget of 1 disarms at the first script execution and says so.
  const capped = (await nodeTest({ file: `${FX}/vm.fixture.mjs`, vmPauseBudget: 1, probes: [probe] })).runs[0];
  assert.equal(capped.vmPauses, 1); assert.match(capped.vmNote, /stopped after 1 script executions/);
  // Same split as above: later scripts bind off scriptParsed, so the unnamed copy may add 0..2 hits.
  assert.ok(capped.probes[0].hits >= 4 && capped.probes[0].hits <= 6, `capped run: the named copies give 4, the unnamed one adds 0..2: ${capped.probes[0].hits}`);
});

test("a hanging test is killed at timeoutMs and reported, not left running", async () => {
  const run = (await nodeTest({ file: `${FX}/hang.fixture.mjs`, timeoutMs: 2500 })).runs[0];
  assert.equal(run.timedOut, true); assert.equal(run.signal, "SIGKILL"); assert.match(run.note, /Killed after timeoutMs 2500/);
});

test("node_test refuses files outside the repository and malformed probes before spawning", async () => {
  assert.throws(() => repoFile("/etc/passwd"), /outside the repository/);
  assert.throws(() => repoFile("../x.test.mjs"), /outside the repository/);
  const s = new DebugSession();
  for (const args of [{ file: "/etc/hosts" }, { file: `${FX}/sample.fixture.mjs`, probes: [{ line: 7, surprise: 1 }] },
    { file: `${FX}/sample.fixture.mjs`, probes: [{ expression: "x" }] }, { files: new Array(9).fill(`${FX}/sample.fixture.mjs`) }]) {
    const r = await callTool(s, "debugger_node_test", args);
    assert.equal(r.isError, true, JSON.stringify(args));
  }
  assert.match(probeCondition("p1", { expression: "x", pauses: 2 }), /return __apexDbgK<=2/);
});

test("attach a live Node target: Break on start, debugger_break returns locals, debugger_collect counts, detach lets it exit", async () => {
  const { p, endpoint } = await inspectBrk(`${FX}/live.fixture.cjs`);
  const s = new DebugSession();
  try {
    const [{ id }] = (await s.listTargets(endpoint)).targets;
    const st = await s.attach(endpoint, id);
    assert.match(st.note, /Break on start/);
    assert.ok(await s.waitForPause(3000)); assert.equal(s.pause.cause, "start");
    // No trigger while paused at start: set, resume, run to the next pause (none here: mul is idle).
    const idle = (await callTool(s, "debugger_break", { breakpoints: [], timeoutMs: 300 })).structuredContent;
    assert.equal(idle.paused, false); assert.equal(s.pause, null);
    const hit = await callTool(s, "debugger_break", { breakpoints: [{ url: `${FX}/live.fixture.cjs`, line: 4 }], trigger: "mul(6, 7)", frames: 1 });
    const b = hit.structuredContent;
    assert.equal(b.paused, true, JSON.stringify(b)); assert.equal(b.cause, "breakpoint");
    assert.deepEqual([b.locals[0].vars.a, b.locals[0].vars.b, b.locals[0].vars.product], [6, 7, 42]);
    assert.match(b.stack[0], /^mul .*live\.fixture\.cjs:4:/);
    const ev = await callTool(s, "debugger_evaluate", { pauseToken: b.token, expression: "product + 1" });
    assert.equal(ev.structuredContent.result.value, 43);
    await s.control("resume", b.token, 0);
    for (const bp of [...s.breakpoints.values()]) await s.removeBreakpoint(bp.id);
    const c = (await callTool(s, "debugger_collect", { logpoints: [{ url: `${FX}/live.fixture.cjs`, line: 4, expression: "product" }],
      trigger: "[1,2,3].map(n => mul(n, 10)).length" })).structuredContent;
    assert.equal(c.logpoints[0].hits, 3, JSON.stringify(c)); assert.deepEqual(c.logpoints[0].values, [10, 20, 30]);
    assert.equal(c.removed.length, 1); assert.equal(s.breakpoints.size, 0);

    await s.setBreakpoint(`${FX}/live.fixture.cjs`, 4);
    const { operationId } = (await callTool(s, "debugger_run", { expression: "mul(6, 7)" })).structuredContent;
    const waiting = { operationId, until: "pause", timeoutMs: 3000 };
    const observed = (await callTool(s, "debugger_wait", waiting)).structuredContent;
    assert.equal(observed.outcome, "paused");
    assert.equal(observed.operation.status, "paused");
    assert.equal(observed.pause.cause, "breakpoint");
    assert.equal(s.pause.token, observed.pause.token);
    const settling = callTool(s, "debugger_wait", { operationId, timeoutMs: 3000 });
    const resume = await callTool(s, "debugger_control", { action: "resume", pauseToken: observed.pause.token });
    assert.equal(resume.isError, false);
    const finished = (await settling).structuredContent;
    assert.equal(finished.outcome, "settled");
    assert.equal(finished.operation.result.result.value, 42);

    const timed = await callTool(s, "debugger_run", { awaitPromise: true,
      expression: "new Promise(resolve => setTimeout(() => resolve(mul(8, 9)), 0))" });
    const timerPause = (await callTool(s, "debugger_wait", { ...waiting, operationId: timed.structuredContent.operationId })).structuredContent;
    assert.equal(timerPause.outcome, "paused");
    const snapshot = (await callTool(s, "debugger_state", { includeAsyncStack: true })).structuredContent;
    assert.ok(snapshot.pause.asyncStack.segments.some(segment => segment.description === "Timeout"));
    assert.ok(snapshot.pause.asyncStack.segments.some(segment => segment.frames.some(item => item.line >= 1)));
    await s.control("resume", timerPause.pause.token, 0);
    assert.equal((await callTool(s, "debugger_state", { includeAsyncStack: true })).structuredContent.pause, null);

    for (const bp of [...s.breakpoints.values()]) await s.removeBreakpoint(bp.id);
    const start = await callTool(s, "debugger_collect", { async: true,
      logpoints: [{ url: `${FX}/live.fixture.cjs`, line: 4, expression: "product" }],
      trigger: "new Promise(resolve => setTimeout(() => resolve(mul(4, 7)), 100))", waitMs: 3000 });
    assert.equal(start.structuredContent.status, "running");
    const asyncResult = await callTool(s, "debugger_collect_status", { collectionId: start.structuredContent.collectionId, waitMs: 3000 });
    assert.equal(asyncResult.structuredContent.status, "done");
    assert.deepEqual(asyncResult.structuredContent.result.logpoints[0].values, [28]);
    assert.equal(asyncResult.structuredContent.cleanup.complete, true);
  } finally {
    await s.detach();
    p.kill("SIGKILL");
  }
});

test("property snapshot pages on an owned Node pause use one CDP request and never invoke getters", async () => {
  const { p, endpoint } = await inspectBrk(`${FX}/live.fixture.cjs`);
  const s = new DebugSession();
  try {
    const [{ id }] = (await s.listTargets(endpoint)).targets;
    await s.attach(endpoint, id);
    assert.equal(await s.waitForPause(3000), "paused");
    const pauseToken = s.pause.token;
    const object = await callTool(s, "debugger_evaluate", { pauseToken, allowSideEffects: true, expression: `(() => {
      globalThis.getterReads = 0;
      const o = Object.fromEntries(Array.from({length:199}, (_,i) => ["p"+i,i]));
      Object.defineProperty(o, "accessor", {get() {globalThis.getterReads++; return 7;}, enumerable:true});
      return o;
    })()` });
    assert.equal(object.isError, false, object.content[0].text);
    const objectId = object.structuredContent.result.objectId;
    const cdp = s.cdp, send = cdp.send.bind(cdp);
    const requests = [];
    cdp.send = (method, ...args) => {
      if (method === "Runtime.getProperties") requests.push(args[0]);
      return send(method, ...args);
    };
    let snapshotId;
    const cached = [], live = [];
    for (const offset of [0, 50, 100, 150]) {
      const page = await callTool(s, "debugger_properties", { pauseToken, objectId, offset, limit: 50,
        ...(snapshotId ? { snapshotId } : { snapshot: true }) });
      assert.equal(page.isError, false, page.content[0].text);
      snapshotId = page.structuredContent.snapshotId;
      assert.equal(typeof snapshotId, "string");
      assert.equal(page.structuredContent.nextOffset, offset === 150 ? null : offset + 50);
      cached.push(...page.structuredContent.properties);
    }
    assert.equal(requests.length, 1);
    for (const offset of [0, 50, 100, 150]) {
      const page = await callTool(s, "debugger_properties", { pauseToken, objectId, offset, limit: 50 });
      assert.equal(page.isError, false, page.content[0].text);
      live.push(...page.structuredContent.properties);
    }
    assert.equal(requests.length, 5, "regular paging performs four more CDP reads");
    assert.equal(requests.every(request => request.ownProperties && !request.generatePreview), true);
    const comparable = ({ name, enumerable, configurable, value, get }) => ({ name, enumerable, configurable, value: value?.value, getter: get?.type });
    assert.equal(cached.length, 200);
    assert.equal(cached.at(-1).get.type, "function");
    assert.deepEqual(cached.map(comparable), live.map(comparable));
    const reads = await callTool(s, "debugger_evaluate", { pauseToken, expression: "getterReads" });
    assert.equal(reads.structuredContent.result.value, 0);
  } finally {
    await s.detach();
    p.kill("SIGKILL");
  }
});

test("probe and logpoint conditions never shadow frame locals (a `var G` once blanked the game's G)", async () => {
  const { logpointCondition } = await import("../../tools/mcp/js-debugger-trace.mjs");
  const sent = [];
  globalThis.__apexDbgEmit = m => sent.push(JSON.parse(m));
  try {
    for (const name of ["G", "R", "L", "N", "n", "v", "s", "e", "k"]) {
      const frame = new Function(name, "cond", "return eval(cond)");
      sent.length = 0;
      assert.equal(frame({ state: "race" }, probeCondition("p9", { expression: `${name}.state`, condition: `${name}.state === "race"`, pauses: 0 })), false);
      assert.deepEqual(sent.map(m => m.v), ["race"], name);
      frame({ state: "race" }, logpointCondition(`lp-${name}`, `${name}.state`, 5, 50));
      assert.equal(globalThis.__apexDbgLog[`lp-${name}`].items.at(-1).v, "race", name);
    }
  } finally { delete globalThis.__apexDbgEmit; delete globalThis.__apexDbgLog; delete globalThis.__apexDbgN; }
});

class FakeCdp extends EventEmitter {
  calls = []; closed = false;
  async send(method, params) {
    this.calls.push({ method, params });
    if (method === "Debugger.setBreakpointByUrl") return { breakpointId: "mine", locations: [] };
    if (method === "Debugger.stepOver") setTimeout(() => this.emit("Debugger.paused", { reason: "other", callFrames: [] }), 30);
    return {};
  }
  close() { this.closed = true; this.emit("disconnect", Error("x")); }
}
test("pause cause says when a pause is not ours; a step waits for and returns the new token", async () => {
  const c = new FakeCdp();
  const s = new DebugSession({ discover: async () => [{ type: "page", id: "t", url: "about:blank", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" }], open: async () => c });
  await s.attach("http://127.0.0.1:9222", "t");
  await s.setBreakpoint("about:blank", 1);
  c.emit("Debugger.paused", { reason: "other", hitBreakpoints: ["theirs"], callFrames: [] });
  assert.match(s.pause.cause, /^unowned: .*ANOTHER debugger client/);
  c.emit("Debugger.paused", { reason: "other", hitBreakpoints: ["mine"], callFrames: [] });
  assert.equal(s.pause.cause, "breakpoint");
  const before = s.pause.token;
  const st = await s.control("over", before);
  assert.equal(st.paused, true); assert.notEqual(st.pause.token, before); assert.equal(st.pause.cause, "step");
  assert.equal(TOOLS.filter(t => ["debugger_break", "debugger_collect", "debugger_node_test"].includes(t.name)).length, 3);
});

test("attach warns only when ANOTHER live js-debugger session registered on the target, and detach unregisters", async () => {
  for (const [rows, warned] of [[[{ gen: "other", pid: process.ppid }], true], [[{ gen: "gone", pid: 2 ** 22 + 7 }], false], [[], false]]) {
    const c = new FakeCdp();
    c.send = async function (method, params) { this.calls.push({ method, params }); return method === "Runtime.evaluate" && params.expression.includes("__apexDbgClients") ? { result: { value: rows } } : {}; };
    const s = new DebugSession({ discover: async () => [{ type: "page", id: "t", url: "about:blank", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" }], open: async () => c });
    const st = await s.attach("http://127.0.0.1:9222", "t");
    assert.equal(!!st.warning, warned, JSON.stringify(rows));
    if (warned) assert.match(st.warning, new RegExp(`pid ${process.ppid}`));
    await s.detach();
    assert.ok(c.calls.some(x => x.method === "Runtime.evaluate" && /delete M\[/.test(x.params.expression)));
  }
});

// #8554 rows 1-3: Node-target gaps. Row 1: Node dispatches no inspector command while a debugger_run is
// executing, so cancel times out; the tool now says why. Row 2: a vm context past maxValues reports
// hitsExact:false. Row 3: a pause this client requested is attributed to it, and page-only tools refuse
// a Node target up front.
test("#8554 row 2: a vm-context probe past maxValues is flagged a lower bound, not a silent clamp", async () => {
  // vm.fixture loads vmlib three times, each in its own vm context; line 4 runs twice per context.
  const probe = { file: `${FX}/vmlib.fixture.js`, line: 4, expression: "x" };
  const capped = (await nodeTest({ file: `${FX}/vm.fixture.mjs`, maxValues: 1, probes: [probe] })).runs[0];
  assert.equal(capped.exitCode, 0, capped.stdoutTail);
  const p = capped.probes[0];
  // Before the fix each context reported 1 (its maxValues) for a total of 3; hit maxValues+1 now reports its count.
  assert.equal(p.hits, 6, JSON.stringify(p));
  assert.equal(p.hitsExact, false); assert.equal(p.hitsAtLeast, 6); assert.match(p.hitsNote, /lower bound/);
  assert.ok(p.values.length <= 1, "values stay capped at maxValues");
  const exact = (await nodeTest({ file: `${FX}/vm.fixture.mjs`, probes: [probe] })).runs[0].probes[0];
  assert.equal(exact.hits, 6); assert.equal(Object.hasOwn(exact, "hitsExact"), false, JSON.stringify(exact));
});

test("#8554 row 2: the main context is flushed at exit, so passing maxValues there stays exact", async () => {
  const run = (await nodeTest({ file: `${FX}/sample.fixture.mjs`, maxValues: 1, probes: [{ line: 7, expression: "sum" }] })).runs[0];
  const p = run.probes[0];
  assert.equal(p.hits, 1501, JSON.stringify(p));
  assert.equal(Object.hasOwn(p, "hitsExact"), false, JSON.stringify(p));
});

test("#8554 row 3a: a pause requested by debugger_control is attributed to that call on a Node target", async () => {
  const { p, endpoint } = await inspectBrk(`${FX}/live.fixture.cjs`);
  const s = new DebugSession();
  try {
    const [{ id }] = (await s.listTargets(endpoint)).targets;
    await s.attach(endpoint, id);
    assert.ok(await s.waitForPause(3000));
    await s.control("resume", s.pause.token, 0);
    // Send the pause while program-started JS (a timer's busy loop, not this debugger_run) executes:
    // Node then interrupts and breaks at once. An idle-loop pause request was timing-dependent on CI.
    const { operationId } = await s.runTool("setTimeout(() => { const t = Date.now(); while (Date.now() - t < 3000) {} }, 0), 1");
    await s.waitForOperation({ operationId, timeoutMs: 3000 });
    await new Promise(r => setTimeout(r, 200));
    const r = (await callTool(s, "debugger_control", { action: "pause", waitMs: 3000 })).structuredContent;
    assert.equal(r.paused, true, JSON.stringify(r));
    assert.match(r.pause.cause, /^pause request \(this debugger_control call; inferred/);
    assert.equal(s.pause.cause, r.pause.cause, "debugger_state reads the same cause");
    // Already paused: a second pause request changes nothing and claims nothing new.
    const again = (await callTool(s, "debugger_control", { action: "pause" })).structuredContent;
    assert.equal(again.pause.token, r.pause.token);
    // Page-only tools refuse before running page JavaScript (row 3b).
    await s.control("resume", s.pause.token, 0);
    const hitch = await callTool(s, "debugger_profile", { action: "hitch", durationMs: 200 });
    assert.equal(hitch.isError, true); assert.match(hitch.structuredContent.error, /hitch \(requestAnimationFrame\) needs a page target; the attached target is type node/);
    const listeners = await callTool(s, "debugger_listeners", {});
    assert.equal(listeners.isError, true); assert.match(listeners.structuredContent.error, /needs a page target/);
  } finally {
    await s.detach();
    p.kill("SIGKILL");
  }
});

test("debugger_node_test releases children beyond the auto-attach limit and reports incomplete coverage", async () => {
  const run = (await nodeTest({
    file: `${FX}/spawner.fixture.mjs`, children: true, timeoutMs: 15000,
    probes: [{ file: `${FX}/lib.fixture.cjs`, line: 4 }],
  }, {
    // Fill the 16 slots before the fixture starts its real child.
    spawnNode(cmd, args, options) {
      const prelude = 'const {execFile} = require("node:child_process");' +
        'Promise.all(Array.from({length:16}, () => require("node:util").promisify(execFile)(process.execPath, ["-e","void 0"])))' +
        '.then(() => import(process.argv[1]))';
      return spawn(cmd, [...args.slice(0, -1), "-e", prelude, args.at(-1)], options);
    },
  })).runs[0];
  assert.equal(run.timedOut, false);
  assert.equal(run.exitCode, 0, run.stderrTail);
  assert.equal(run.summary.pass, 1);
  assert.equal(run.processes.length, 16);
  assert.equal(run.skippedChildren, 1);
  assert.equal(run.probes[0].hitsExact, false);
  assert.equal(run.probes[0].hitsAtLeast, 0);
});

test("#8554 row 6: a failed child attach releases waitForDebugger instead of stalling to timeoutMs", async () => {
  const { Cdp } = await import("../../tools/mcp/js-debugger-cdp.mjs");
  const realOpen = Cdp.open.bind(Cdp);
  let opens = 0;
  const open = async url => {
    opens++;
    if (opens === 1) return realOpen(url);
    throw new Error("CDP open failed (test stub)");
  };
  const started = Date.now();
  const run = (await nodeTest({
    file: `${FX}/spawner.fixture.mjs`, children: true, timeoutMs: 8000,
    probes: [{ file: `${FX}/lib.fixture.cjs`, line: 4, expression: "x" }],
  }, { open })).runs[0];
  assert.ok(Date.now() - started < 6000, `expected a fast fail, took ${Date.now() - started} ms`);
  assert.equal(run.timedOut, false, JSON.stringify(run));
  assert.equal(run.processes.length, 1);
  assert.match(run.processes[0].error, /CDP open failed/);
});

test("a late auto-attach error stays with the process whose connection failed", async () => {
  const { Cdp } = await import("../../tools/mcp/js-debugger-cdp.mjs");
  let opens = 0, secondStarted;
  const second = new Promise(resolve => { secondStarted = resolve; });
  const run = (await nodeTest({ file: `${FX}/spawner.fixture.mjs`, children: true, timeoutMs: 8000 }, {
    spawnNode(cmd, args, options) {
      const script = 'for (let i = 0; i < 2; i++) require("node:child_process").execFile(process.execPath, ["-e", "void 0"]);';
      return spawn(cmd, [...args.slice(0, -1), "-e", script], options);
    },
    async open(url) {
      const index = opens++; // Entry process, then two children in the report's order.
      if (index === 1) { await second; throw Error("first child connection failed"); }
      if (index === 2) secondStarted();
      return Cdp.open(url);
    },
  })).runs[0];
  assert.equal(run.timedOut, false);
  assert.equal(run.processes.length, 2);
  assert.equal(run.processes[0].error, "first child connection failed");
  assert.equal(run.processes[1].error, undefined);
});

test("#8554 row 6: instrument() failure on an auto-attached child still releases waitForDebugger", async () => {
  const { Cdp } = await import("../../tools/mcp/js-debugger-cdp.mjs");
  const realOpen = Cdp.open.bind(Cdp);
  let opens = 0;
  const open = async url => {
    opens++;
    const cdp = await realOpen(url);
    if (opens > 1) {
      const send = cdp.send.bind(cdp);
      cdp.send = async (method, ...args) => {
        if (method === "Runtime.enable") throw new Error("instrument failed (test stub)");
        return send(method, ...args);
      };
    }
    return cdp;
  };
  const started = Date.now();
  const run = (await nodeTest({
    file: `${FX}/spawner.fixture.mjs`, children: true, timeoutMs: 8000,
    probes: [{ file: `${FX}/lib.fixture.cjs`, line: 4, expression: "x" }],
  }, { open })).runs[0];
  assert.ok(Date.now() - started < 6000, `expected a fast fail, took ${Date.now() - started} ms`);
  assert.equal(run.timedOut, false, JSON.stringify(run));
  assert.match(run.processes[0].error, /instrument failed/);
});

test("#8554 row 1: a cancel that times out on a Node target explains the Node dispatch limit", async () => {
  const timeout = Error("Runtime.terminateExecution response timed out; execution may still be active");
  const fake = type => ({ target: { type }, pause: null, toolBusy: false, control: async () => { throw timeout; } });
  const node = await callTool(fake("node"), "debugger_control", { action: "cancel" });
  assert.equal(node.isError, true);
  assert.match(node.structuredContent.error, /^Runtime\.terminateExecution response timed out.*Node dispatches no inspector command while a debugger_run/);
  // A page target keeps the plain error: the gap is Node's, a page is unverified here (no browser).
  const page = await callTool(fake("page"), "debugger_control", { action: "cancel" });
  assert.equal(page.structuredContent.error, timeout.message);
});

async function startAndObserveLoop(child, marker, start) {
  const lines = createInterface({ input: child.stderr });
  const entered = async () => {
    for await (const [line] of on(lines, "line", { close: ["close"], signal: AbortSignal.timeout(3000) })) {
      if (line === marker) return;
    }
    assert.fail(`Fixture exited before entering the loop: ${marker}`);
  };
  try {
    const [, result] = await Promise.all([entered(), Promise.resolve().then(start)]);
    return result;
  } finally {
    lines.close();
  }
}

test("#8554 row 1 live: a Node debugger_run busy loop is not cancellable", async () => {
  const { p, endpoint } = await inspectBrk(`${FX}/live.fixture.cjs`);
  const s = new DebugSession();
  try {
    const [{ id }] = (await s.listTargets(endpoint)).targets;
    await s.attach(endpoint, id);
    assert.ok(await s.waitForPause(3000));
    await s.control("resume", s.pause.token, 0);
    s.cdp.timeout = 1000; // the terminateExecution reply would wait the default 5 s
    // A debugger_run expression still executing: Node dispatches no inspector command until it returns.
    const marker = "debugger loop started";
    const { operationId } = await startAndObserveLoop(p, marker, () => s.runTool(
      `(() => {
        process.getBuiltinModule("node:fs").writeSync(2, ${JSON.stringify(marker + "\n")});
        const t = Date.now();
        while (Date.now() - t < 2500) {}
        return "finished-spin";
      })()`,
    ));
    const cancel = await callTool(s, "debugger_control", { action: "cancel" });
    assert.equal(cancel.isError, true, JSON.stringify(cancel.structuredContent));
    assert.equal(cancel.structuredContent.error.split(";")[0], "Runtime.terminateExecution response timed out");
    const settled = await s.waitForOperation({ operationId, timeoutMs: 5000 });
    assert.equal(settled.outcome, "settled", JSON.stringify(settled));
    const op = settled.operation;
    assert.equal(op.status, "completed", JSON.stringify(op)); // ran to its end, not cancelled
    assert.equal(op.result.result.value, "finished-spin");
  } finally {
    await s.detach();
    p.kill("SIGKILL");
  }
});

test("#8554 row 1 live: cancelling program JS ends the Node process", async () => {
  // A fresh inspector isolates program execution from any late debugger_run cancellation.
  const { p, endpoint } = await inspectBrk(`${FX}/live.fixture.cjs`, { ipc: true });
  const exited = once(p, "exit");
  const s = new DebugSession();
  try {
    const [{ id }] = (await s.listTargets(endpoint)).targets;
    await s.attach(endpoint, id);
    assert.ok(await s.waitForPause(3000));
    await s.control("resume", s.pause.token, 0);
    s.cdp.timeout = 1000;
    await startAndObserveLoop(p, "fixture program loop started", () => new Promise((resolve, reject) => {
      p.send("start-cancellation-loop", error => { if (error) reject(error); else resolve(); });
    }));
    const started = Date.now();
    const ack = await callTool(s, "debugger_control", { action: "cancel" });
    assert.notEqual(ack.isError, true, JSON.stringify(ack.structuredContent));
    // An acknowledged cancel may leave Node on its ordinary exit path, which waits for the inspector.
    await s.detach();
    const [code] = await exited;
    assert.equal(code, 1);
    assert.ok(Date.now() - started < 3000, "the process ended before the 5 s loop could finish");
  } finally {
    await s.detach();
    p.kill("SIGKILL");
  }
});

// #11490 m3: the APEX_DBG_CHILDREN jsonl is child-written, so a row naming a PID outside the spawned
// test's group or tree must never be SIGKILLed when its inspector cannot be opened.
test("#11490 a child row naming an unrelated PID is never killed", async () => {
  const { writeFileSync } = await import("node:fs");
  const run = async (owns) => {
    const kills = [];
    const spawnNode = (_cmd, _args, { env }) => {
      const child = new EventEmitter();
      Object.assign(child, { pid: 2147480000, stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} });
      // the row names this test runner: alive, and no descendant of the fake child
      writeFileSync(env.APEX_DBG_CHILDREN, JSON.stringify({ pid: process.pid, ppid: 1, argv: ["node"], url: "ws://127.0.0.1:1/x" }) + "\n");
      setTimeout(() => child.emit("exit", 0, null), 300);
      return child;
    };
    const open = async () => { throw Error("no inspector"); };
    const r = (await nodeTest({ file: `${FX}/sample.fixture.mjs`, runner: "test", children: true },
      { spawnNode, open, kill: (pid, sig) => kills.push([pid, sig]), ...(owns ? { owns } : {}) })).runs[0];
    assert.equal(r.processes.length, 1, "the row was read and its attach failed");
    return kills;
  };
  assert.deepEqual(await run(), [], "default ownership check: an unrelated PID is not signalled");
  assert.deepEqual(await run(() => true), [[process.pid, "SIGKILL"]], "a verified descendant is still released by SIGKILL");
  assert.equal(descendsFrom(process.pid, 2147480000, { group: () => null, tree: (r) => [r] }), false);
  assert.equal(descendsFrom(4321, 1234, { group: () => 1234, tree: () => [] }), true, "same process group");
  assert.equal(descendsFrom(4321, 1234, { group: () => 1, tree: () => [1234, 4321] }), true, "a descendant");
  assert.equal(descendsFrom(1234, 1234, { group: () => 1234, tree: () => [1234] }), false, "never the root itself");
});
