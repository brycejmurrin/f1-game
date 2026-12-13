// js-debugger T1-T14 regressions: targets, aborted/timed-out runs, detach, alias keys. No browser.
// Split from js-debugger-mcp.test.mjs (T3-16); fixtures live in tests/helpers/js-debugger-rig.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cdp } from "../../tools/mcp/js-debugger-cdp.mjs";
import { DebugSession } from "../../tools/mcp/js-debugger-session.mjs";
import { callTool } from "../../tools/mcp/js-debugger-mcp.mjs";
import http from "node:http";
import { FakeCdp, frame, paused, attached } from "../helpers/js-debugger-rig.mjs";

test("break-and-inspect auto-resume retains a newer pause delivered before the resume acknowledgment", async () => {
  const { s, c } = await attached();
  c.reply = async method => {
    if (method === "Debugger.resume") { c.emit("Debugger.resumed"); paused(c); }
    return {};
  };
  setImmediate(() => paused(c));
  const result = await s.breakAndInspect({ resume: true, timeoutMs: 100 });
  assert.equal(result.resumed, true);
  assert.equal(s.state().paused, true);
  assert.equal(result.paused, true);
  assert.equal(result.token, s.pause.token, "caller receives the current pause token");
  await s.detach();
});

test("break workflow keeps trigger execution independent of the breakpoint wait budget", async () => {
  for (const executionTimeoutMs of [undefined, 2000]) {
    const { s, c } = await attached();
    let finish;
    c.reply = async (method, params) => {
      if (method === "Runtime.evaluate" && params.expression === "probe()") {
        setImmediate(() => paused(c));
        return new Promise(resolve => { finish = resolve; });
      }
      if (method === "Debugger.resume") {
        c.emit("Debugger.resumed");
        finish({ result: { type: "number", value: 42 } });
      }
      return {};
    };
    try {
      const args = { breakpoints: [], trigger: "probe()", timeoutMs: 100,
        ...(executionTimeoutMs === undefined ? {} : { executionTimeoutMs }) };
      const hit = await callTool(s, "debugger_break", args);
      assert.equal(hit.isError, false);
      assert.equal(hit.structuredContent.paused, true);
      assert.equal(c.calls.find(x => x.method === "Runtime.evaluate" && x.params.expression === "probe()").timeout, executionTimeoutMs ?? 600000);
      assert.equal((await callTool(s, "debugger_control", { action: "resume", pauseToken: hit.structuredContent.token })).isError, false);
      await new Promise(setImmediate);
      const operation = s.state(true).operations.find(x => x.id === hit.structuredContent.operation.id);
      assert.equal(operation.status, "completed");
      assert.equal(operation.result.result.value, 42);
      assert.equal(operation.timedOut, undefined);
    } finally { await s.detach(); }
  }
  const invalid = await callTool(new DebugSession(), "debugger_break", { breakpoints: [], executionTimeoutMs: 999 });
  assert.equal(invalid.isError, true, "invalid execution budgets fail before attaching");
});

test("T7: targets lists worker/service_worker rows on request, attach accepts them (including blob: workers)", async () => {
  const rows = [{ type: "page", id: "p", url: "http://127.0.0.1:3456/", title: "g", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/p" },
    { type: "service_worker", id: "sw", url: "http://127.0.0.1:3456/sw.js", title: "sw", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/sw" },
    { type: "worker", id: "w", url: "blob:http://127.0.0.1:3456/abc", title: "", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/w" },
    { type: "iframe", id: "f", url: "http://127.0.0.1:3456/f", title: "" }];
  const srv = http.createServer((q, r) => r.end(JSON.stringify(rows.map(x => ({ ...x, webSocketDebuggerUrl: x.webSocketDebuggerUrl?.replace(":9222", ":" + srv.address().port) })))));
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const endpoint = `http://127.0.0.1:${srv.address().port}`;
  try {
    const { discoverTargets, presentTargets } = await import("../../tools/mcp/js-debugger-cdp.mjs");
    const t = async (endpoint, kind = "default") => presentTargets(await discoverTargets(endpoint), kind);
    assert.deepEqual((await t(endpoint)).map(x => x.id), ["p"]);
    assert.deepEqual((await t(endpoint, "service_worker")).map(x => [x.id, x.type]), [["sw", "service_worker"]]);
    assert.deepEqual((await t(endpoint, "all")).map(x => x.id), ["p", "sw", "w"]);
    await assert.rejects(t(endpoint, "browser"), /targetType/);
    const s = new DebugSession({ open: async () => new FakeCdp() });
    try {
      const worker = await s.attach(endpoint, "w"); assert.equal(worker.connected, true); assert.equal(worker.target.type, "worker");
      await s.detach();
      const serviceWorker = await s.attach(endpoint, "sw"); assert.equal(serviceWorker.connected, true); assert.equal(serviceWorker.target.id, "sw");
      const r = await callTool(s, "debugger_targets", { endpoint, targetType: "worker" });
      assert.deepEqual(r.structuredContent.targets.map(x => x.id), ["w"]);
    } finally { await s.detach(); }
  } finally { srv.close(); }
});

test("#9855: filtered discovery and exact attachment are independent of the display cap", async t => {
  const workers = Array.from({ length: 100 }, (_, i) => ({
    type: "worker", id: `w${i}`, url: "blob:http://127.0.0.1/fixture",
  }));
  const page = { type: "page", id: "p", url: "http://127.0.0.1/fixture" };
  let rows;
  const server = http.createServer((q, r) => r.end(JSON.stringify(rows.map(row => ({
    ...row, webSocketDebuggerUrl: `ws://127.0.0.1:${server.address().port}/devtools/page/${row.id}`,
  })))));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  const opened = [];
  const session = new DebugSession({ open: async url => {
    opened.push(new URL(url).pathname);
    return new FakeCdp();
  } });
  for (const count of [99, 100]) {
    rows = [...workers.slice(0, count), page];
    const all = (await session.listTargets(endpoint, "all")).targets;
    assert.equal(all.length, 100);
    assert.equal(all.some(row => row.id === "p"), count === 99);
    assert.deepEqual((await session.listTargets(endpoint, "page")).targets.map(row => row.id), ["p"]);
    assert.equal((await session.attach(endpoint, "p")).target.id, "p");
    await session.detach();
  }
  await assert.rejects(session.attach(endpoint, "missing"), /Unknown targetId/);
  rows.push({ ...page, url: "http://127.0.0.1/another-page" });
  await assert.rejects(session.attach(endpoint, "p"), /Duplicate targetId/);
  assert.deepEqual(opened, ["/devtools/page/p", "/devtools/page/p"]);
});
test("T8: a run pending across a reload/navigation (or a lost target) fails as aborted instead of staying pending", async () => {
  const { s, c } = await attached(); c.reply = () => new Promise(() => {});
  s.run("longAsync()", true);
  c.emit("Runtime.executionContextsCleared");
  const op = s.state().operations[0]; assert.equal(op.status, "aborted");
  assert.match(s.operations.get(1).error, /aborted: context destroyed/);
  const next = s.run("again()"); assert.equal(next.abandoned, undefined, "aborted run must not block or count as abandoned");
  c.close(); assert.equal(s.operations.get(2).status, "aborted"); assert.match(s.operations.get(2).error, /target disconnected/);
});
test("T9: a timed-out run stays tracked as timedOut; its late result is recorded; timeoutMs is per call", async () => {
  const { s, c } = await attached(); let lateCb, release;
  c.send = async function (method, params, timeout, late) {
    this.calls.push({ method, params, timeout });
    if (method === "Runtime.evaluate") { lateCb = late; throw Error("Runtime.evaluate response timed out; execution may still be active"); }
    if (method === "Runtime.releaseObjectGroup") return new Promise(resolve => { release = resolve; });
    return {};
  };
  const r = await callTool(s, "debugger_run", { expression: "slow()", awaitPromise: true, timeoutMs: 3000 });
  assert.equal(r.structuredContent.timeoutMs, 3000); await new Promise(setImmediate);
  assert.equal(c.calls.at(-1).timeout, 3000);
  assert.deepEqual([s.state().operations[0].status, s.state().operations[0].timedOut], ["unknown", true]);
  const completion = lateCb(null, { result: { type: "number", value: 5 } });
  assert.equal(s.state().operations[0].status, "unknown", "the late result is not final until remote cleanup settles");
  assert.equal(s.operationGroups.size, 1);
  release({}); await completion;
  const op = s.state(true).operations[0]; assert.equal(op.status, "completed"); assert.equal(op.late, true); assert.equal(op.result.result.value, 5);
  assert.equal(s.operationGroups.size, 0);
  assert.equal((await callTool(s, "debugger_run", { expression: "x", timeoutMs: 5 })).isError, true, "below 1000 ms is out of range");
});
test("T9: Cdp keeps a timed-out call's id so the late response reaches the handler", async () => {
  const socket = new EventTarget(); socket.readyState = 1; socket.send = () => {}; socket.close = () => {};
  const c = new Cdp(socket, 5); let got;
  await assert.rejects(c.send("Runtime.evaluate", {}, 5, (e, r) => { got = [e, r]; }), /timed out/);
  assert.equal(c.pending.size, 1);
  socket.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify({ id: 1, result: { result: { value: 9 } } }) }));
  assert.deepEqual(got, [null, { result: { value: 9 } }]); assert.equal(c.pending.size, 0);
});
test("run capacity counts abandoned work through timeout, cancellation and object-group cleanup", async t => {
  const socket = new EventTarget();
  socket.readyState = 1;
  socket.close = () => {};
  const client = new Cdp(socket);
  const endpoint = "http://127.0.0.1:9222";
  const session = new DebugSession({ discover: async () => [{ type: "page", id: "t", url: "about:blank",
    webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" }], open: async () => client });
  t.after(() => session.detach());
  const sendReply = msg => socket.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(msg) }));
  const dispatched = [];
  let heldGroup, heldCleanup;
  socket.send = wire => {
    const msg = JSON.parse(wire);
    if (msg.method === "Runtime.evaluate" && msg.params.expression === "unsent()") throw Error("fixture send failed");
    dispatched.push(msg);
    if (msg.method === "Runtime.evaluate" && msg.params.expression === "hold()") return;
    if (msg.method === "Runtime.releaseObjectGroup" && msg.params.objectGroup === heldGroup) { heldCleanup = msg.id; return; }
    queueMicrotask(() => sendReply({ id: msg.id, result: {} }));
  };
  await session.attach(endpoint, "t");
  const { limit } = session.state().runCapacity;
  for (let i = 0; i < limit; i++) session.run("hold()", false, 5);
  const held = dispatched.filter(msg => msg.params.expression === "hold()");
  heldGroup = held[0].params.objectGroup;
  await new Promise(resolve => setTimeout(resolve, 10));
  const state = session.state(true);
  assert.equal(state.operations.length, 10);
  assert.equal(state.operations.at(-1).timedOut, true);
  assert.equal(client.pending.size, limit);
  assert.deepEqual(state.runCapacity, { inUse: limit, limit });
  const before = dispatched.length;
  const blocked = await callTool(session, "debugger_run", { expression: "blocked()" });
  assert.equal(blocked.isError, true);
  assert.equal(blocked.structuredContent.error,
    `Debugger run capacity is full (${limit} unsettled executions or cleanup groups). Check debugger_state; wait for replies or detach.`);
  assert.equal(dispatched.length, before);
  assert.deepEqual(session.state(true).operations, state.operations);
  const ack = await callTool(session, "debugger_control", { action: "cancel" });
  assert.equal(ack.structuredContent.operations.at(-1).cancelRequested, true);
  assert.equal(ack.structuredContent.runCapacity.inUse, limit);

  sendReply({ id: held[0].id, error: { message: "Execution was terminated" } });
  assert.ok(heldCleanup);
  assert.equal(session.state().runCapacity.inUse, limit, "the termination reply does not acknowledge group cleanup");
  sendReply({ id: heldCleanup, result: {} });
  await new Promise(setImmediate);
  assert.equal(session.state().runCapacity.inUse, limit - 1);
  assert.equal(session.state().operations.some(op => op.id === 1), false, "a late reply never resurrects an evicted row");
  heldGroup = undefined;

  sendReply({ id: held[1].id, error: { message: "Cannot find execution context" } });
  await new Promise(setImmediate);
  assert.equal(session.state().runCapacity.inUse, limit - 2, "a definitive CDP error settles transport ownership");
  const unsent = await callTool(session, "debugger_run", { expression: "unsent()" });
  assert.equal(unsent.isError, false, "run retains its immediate operation-ID contract");
  assert.equal(session.state().runCapacity.inUse, limit - 2, "failed sends leave no remote cleanup group");
  assert.equal(session.state(true).operations.at(-1).status, "unknown");

  const accepted = await callTool(session, "debugger_run", { expression: "hold()" });
  assert.equal(accepted.isError, false);
  assert.equal(session.state().runCapacity.inUse, limit - 1);
  await session.detach();
  assert.equal(client.pending.size, 0);
  assert.equal(session.state().runCapacity.inUse, 0);
});

test("late cleanup acknowledgments free run capacity only for the current attachment", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const socket = new EventTarget();
  socket.readyState = 1;
  socket.close = () => {};
  const client = new Cdp(socket);
  const endpoint = "http://127.0.0.1:9222";
  const session = new DebugSession({ discover: async () => [{ type: "page", id: "t", url: "about:blank",
    webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" }], open: async () => client });
  const sendReply = msg => socket.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(msg) }));
  const held = [];
  let holdCleanup = true;
  socket.send = wire => {
    const msg = JSON.parse(wire);
    if (msg.method === "Runtime.releaseObjectGroup" && holdCleanup) { held.push(msg.id); return; }
    const result = msg.method === "Runtime.evaluate" ? { result: { type: "number", value: 1 } } : {};
    queueMicrotask(() => sendReply({ id: msg.id, result }));
  };
  t.after(() => { holdCleanup = false; return session.detach(); });
  await session.attach(endpoint, "t");
  const { limit } = session.state().runCapacity;
  for (let i = 0; i < limit; i++) session.run("1");
  await new Promise(setImmediate);
  assert.equal(held.length, limit);
  t.mock.timers.tick(1001);
  await new Promise(setImmediate);
  assert.equal(session.state().runCapacity.inUse, limit);
  const lastOperation = session.operations.get(limit);
  assert.ok(lastOperation.cleanupError);
  assert.throws(() => session.run("2"), /capacity is full/);

  sendReply({ id: held[0], error: { message: "cleanup refused" } });
  assert.equal(session.state().runCapacity.inUse, limit);
  sendReply({ id: held.at(-1), result: {} });
  assert.equal(session.state().runCapacity.inUse, limit - 1);
  assert.equal(lastOperation.cleanupError, undefined);

  // Detach advances the attachment generation before closing the socket.
  holdCleanup = false;
  const detaching = session.detach();
  sendReply({ id: held[1], result: {} });
  assert.equal(session.state().runCapacity.inUse, limit - 1);
  await detaching;
  assert.equal(session.state().runCapacity.inUse, 0);
  assert.equal(client.pending.size, 0);
});

test("async ancestry is opt-in, bounded, local to a pause and exposes no handles", async t => {
  const { s, c } = await attached();
  t.after(() => s.detach());
  const frameFromEvent = { functionName: "scheduled", url: frame.url, scriptId: "s1", lineNumber: 3, columnNumber: 2,
    callFrameId: "must-not-leak" };
  const trace = { description: "await", callFrames: [frameFromEvent], parent: {
    description: "timer", callFrames: [frameFromEvent], parentId: { id: "external-stack" },
  } };
  c.emit("Debugger.paused", { reason: "other", callFrames: [frame], asyncStackTrace: trace });
  const count = c.calls.length;
  const normal = (await callTool(s, "debugger_state")).structuredContent;
  assert.equal(normal.pause.asyncStack, undefined);
  const read = async () => (await callTool(s, "debugger_state", { includeAsyncStack: true })).structuredContent.pause;
  const { asyncStack } = await read();
  assert.deepEqual(asyncStack, { segments: ["await", "timer"].map(description => ({ description,
    frames: [{ functionName: "scheduled", url: frame.url, scriptId: "s1", line: 4, column: 3 }],
  })), truncated: false, externalParent: true });
  assert.equal(c.calls.length, count, "opt-in stack state is already in the pause event");

  const largeFrame = { ...frameFromEvent, url: "\u0000".repeat(1000) };
  c.emit("Debugger.paused", { reason: "other", callFrames: [frame], asyncStackTrace: {
    description: "many frames", callFrames: new Array(100).fill(largeFrame),
  } });
  const bounded = (await read()).asyncStack;
  assert.equal(bounded.truncated, true);
  assert.ok(bounded.segments[0].frames.length > 0 && bounded.segments[0].frames.length < 32);
  assert.ok(Buffer.byteLength(JSON.stringify(bounded)) <= 12 * 1024);

  let deep = { callFrames: [] };
  for (let i = 0; i < 10; i++) deep = { parent: deep, callFrames: [] };
  c.emit("Debugger.paused", { reason: "other", callFrames: [frame], asyncStackTrace: deep });
  assert.equal((await read()).asyncStack.segments.length, 8);
  assert.equal((await read()).asyncStack.truncated, true);

  c.emit("Debugger.resumed");
  assert.equal(await read(), null);
  paused(c);
  assert.equal((await read()).asyncStack, undefined);
});
test("T10: state reports pageUnresponsive and distinguishes a termination request from its result", async () => {
  const { s, c } = await attached();
  let ended;
  c.send = async function (method, params, timeout) {
    this.calls.push({ method, params, timeout });
    if (method === "Runtime.evaluate" && params.expression === "1") throw Error("Runtime.evaluate response timed out");
    if (method === "Runtime.evaluate") return new Promise((_, reject) => { ended = reject; });
    return {};
  };
  s.run("for(;;){}"); s.operations.get(1).startedAt -= 5000;
  const st = (await callTool(s, "debugger_state")).structuredContent;
  assert.equal(st.pageUnresponsive, true); assert.match(st.pageNote, /cancel/);
  const requested = await callTool(s, "debugger_control", { action: "cancel" });
  assert.equal(c.calls.at(-1).method, "Runtime.terminateExecution"); assert.equal(requested.isError, false);
  assert.equal(s.operations.get(1).status, "pending");
  assert.equal(s.operations.get(1).cancelRequested, true);
  ended(Error("Execution was terminated"));
  await new Promise(setImmediate);
  assert.equal(s.operations.get(1).status, "cancelled");
  s.run("quick()"); // fresh pending op younger than 2 s is not probed
  c.send = async () => { throw Error("must not probe"); };
  assert.equal((await callTool(s, "debugger_state")).structuredContent.pageUnresponsive, undefined);
});
test("T11: a lost target reads detached: target gone; a deliberate detach does not", async () => {
  const { s, c } = await attached(); c.close();
  const st = s.state(); assert.equal(st.connected, false); assert.match(st.detached, /^target gone: CDP connection closed/);
  const b = await attached(); await b.s.detach(); assert.equal(b.s.state().detached, undefined);
  const d = await attached(); d.c.emit("Inspector.detached", { reason: "target_closed" }); d.c.close();
  assert.equal(d.s.state().detached, "target gone: target_closed");
});
test("T2: debugger_state carries only the latest operation's result, however many ran (fixed in #2535)", async () => {
  const { s, c } = await attached(); c.reply = async () => ({ result: { type: "string", value: "x".repeat(3000) } });
  for (let i = 0; i < 12; i++) { s.run("r" + i); await new Promise(setImmediate); }
  const ops = s.state(true).operations; assert.equal(ops.length, 10);
  assert.equal(ops.filter(o => o.result).length, 1); assert.ok(ops.at(-1).result);
  assert.ok(JSON.stringify(ops).length < 6000, "response size must not grow with the number of past runs");
});
test("T12: attach remembers the last endpoint; common parameter aliases are accepted and every rejection names the right key", async () => {
  const { s, c } = await attached(); await s.detach();
  const unconfigured = new DebugSession({ sharedEndpoint: () => null });
  assert.equal((await callTool(unconfigured, "debugger_attach", { targetId: "t" })).structuredContent.error.includes("endpoint is required"), true);
  s.discover = async () => [{ type: "page", id: "t", url: "about:blank", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" }];
  await s.listTargets("http://127.0.0.1:9222");
  const c2 = new FakeCdp(); s.open = async () => c2;
  assert.equal((await callTool(s, "debugger_attach", { targetId: "t" })).isError, false, "endpoint omitted after debugger_targets");
  paused(c2); const token = s.pause.token;
  c2.reply = async () => ({ result: { type: "number", value: 1 } });
  const ev = await callTool(s, "debugger_evaluate", { pauseToken: token, frameIndex: 0, expression: "1" });
  assert.equal(ev.isError, false); assert.equal(c2.calls.at(-1).params.callFrameId, "frame1");
  const bad = await callTool(s, "debugger_evaluate", { pauseToken: token, expression: "1", bogus: 1 });
  assert.match(bad.structuredContent.error, /Unknown argument: bogus; valid arguments: pauseToken, frame, expression, allowSideEffects/);
  assert.match((await callTool(s, "debugger_evaluate", { expression: "1" })).structuredContent.error, /Missing argument: pauseToken \(Current pause\.token/);
  assert.equal((await callTool(s, "debugger_exceptions", { mode: "none" })).isError, false);
  assert.deepEqual(c2.calls.at(-1), { method: "Debugger.setPauseOnExceptions", params: { state: "none" }, timeout: undefined });
  c2.emit("Debugger.scriptParsed", { scriptId: "s1", url: frame.url, startLine: 0, endLine: 20 });
  c2.reply = async () => ({ scriptSource: Array.from({ length: 20 }, (_, i) => "line" + (i + 1)).join("\n") });
  const src = (await callTool(s, "debugger_source", { url: frame.url, startLine: 3, endLine: 5 })).structuredContent;
  assert.equal(src.source, "3: line3\n4: line4\n5: line5");
  assert.match((await callTool(s, "debugger_source", {})).structuredContent.error, /Missing argument/);
});
test("#9855: source lookup preserves exact URL identity and requires unique shorthand", async t => {
  const { s, c } = await attached();
  t.after(() => s.detach());
  const parse = (scriptId, url) => c.emit("Debugger.scriptParsed", { scriptId, url, startLine: 0, endLine: 10 });
  const build = "http://127.0.0.1/fixture/race-loop.js?v=current#bundle";
  parse("old", "http://127.0.0.1/fixture/old-race-loop.js");
  parse("previous", "http://127.0.0.1/fixture/race-loop.js?v=previous");
  parse("first", build);
  parse("newest", build);
  parse("menu", "http://127.0.0.1/ui/menu.js?v=current");
  parse("false-suffix", "http://127.0.0.1/otherui/menu.js");
  c.reply = async (method, params) => ({ scriptSource: method === "Debugger.getScriptSource" ? params.scriptId : "" });

  const lookup = args => callTool(s, "debugger_source", args);
  for (const url of ["race-loop.js?v=missing", "http://127.0.0.1/fixture/race-loop.js?v=current", "fixture/oldest-race-loop.js"]) {
    assert.equal((await lookup({ url })).structuredContent.error, `No parsed script with url ${url}; list it with debugger_scripts {filter}`);
  }
  for (const url of ["race-loop.js", "fixture/race-loop.js", "menu.js"]) {
    assert.equal((await lookup({ url })).structuredContent.error, `Ambiguous script path ${url}; use an exact URL or scriptId from debugger_scripts`);
  }
  assert.deepEqual((await lookup({ url: build })).structuredContent, {
    scriptId: "newest", url: build, startLine: 1, totalLines: 1, source: "1: newest",
  });
  assert.equal((await lookup({ url: "ui/menu.js" })).structuredContent.scriptId, "menu");
  assert.equal((await lookup({ scriptId: "previous", url: build })).structuredContent.scriptId, "previous");

  const longQuery = "a".repeat(2000);
  parse("long", `http://127.0.0.1/ui/menu.js?v=${longQuery}`);
  assert.equal((await lookup({ url: "ui/menu.js" })).structuredContent.error,
    "Script path ui/menu.js matches a truncated URL; use scriptId from debugger_scripts");
  const longResult = (await lookup({ scriptId: "long" })).structuredContent;
  assert.deepEqual([longResult.scriptId, longResult.url.length, longResult.urlTruncated], ["long", 2000, true]);
  assert.equal((await lookup({ url: "otherui/menu.js" })).structuredContent.scriptId, "false-suffix");
});
test("T13: detach always drops the local session, even when every CDP call hangs, and the daemon can attach again", async () => {
  const { s, c } = await attached(); await s.setBreakpoint(frame.url, 4); paused(c);
  c.send = () => new Promise(() => {}); // wedged page: no CDP answer ever
  s.toolBusy = true; // a stuck command must not block the recovery path
  const r = await callTool(s, "debugger_detach", {});
  assert.equal(r.structuredContent.detached, true); assert.ok(r.structuredContent.cleanupErrors.length, "failures are reported");
  assert.equal(s.cdp, null); assert.equal(s.breakpoints.size, 0); assert.equal(s.pause, null); assert.equal(s.state().connected, false);
  const c2 = new FakeCdp(); s.open = async () => c2;
  await s.attach("http://127.0.0.1:9222", "t"); assert.equal(s.state().connected, true);
}, { timeout: 15000 });
test("a command from before detach cannot release the replacement debugger command", async () => {
  const { s, c } = await attached();
  const retired = Promise.withResolvers();
  const current = Promise.withResolvers();
  c.reply = async (method, params) => method === "Debugger.setPauseOnExceptions" && params.state === "all"
    ? retired.promise : {};
  const oldCall = callTool(s, "debugger_exceptions", { state: "all" });
  assert.equal((await callTool(s, "debugger_detach")).structuredContent.detached, true);

  const replacement = new FakeCdp();
  s.open = async () => replacement;
  assert.equal((await callTool(s, "debugger_attach", { targetId: "t" })).isError, false);
  replacement.reply = async (method, params) => method === "Debugger.setPauseOnExceptions" && params.state === "uncaught"
    ? current.promise : {};
  const newCall = callTool(s, "debugger_exceptions", { state: "uncaught" });
  retired.resolve({});
  await oldCall;

  try {
    const contender = await callTool(s, "debugger_exceptions", { state: "none" });
    assert.match(contender.structuredContent.error ?? "", /Another debugger command is in progress/);
  } finally {
    current.resolve({});
    await newCall;
    await callTool(s, "debugger_detach");
  }
});
test("T14a: a pause whose resumed event never arrived does not block debugger_run; a live pause still does", async () => {
  const { s, c } = await attached(); paused(c);
  c.reply = async method => { if (method === "Debugger.evaluateOnCallFrame") throw Error("Invalid call frame id"); return {}; };
  const ok = await callTool(s, "debugger_run", { expression: "1" }); assert.equal(ok.isError, false); assert.equal(s.pause, null);
  paused(c); c.reply = async () => ({ result: { value: 0 } });
  const live = await callTool(s, "debugger_run", { expression: "1" }); assert.equal(live.isError, true); assert.match(live.structuredContent.error, /while paused/);
  // synthetic frameless pause (iframe destroyed): resume probe says the thread is not paused
  c.emit("Runtime.executionContextDestroyed", { executionContextId: 99 }); assert.deepEqual(s.pause.frames, []);
  c.reply = async method => { if (method === "Debugger.resume") throw Error("Can only perform operation while paused."); return {}; };
  assert.equal((await callTool(s, "debugger_run", { expression: "2" })).isError, false);
});
test("T14b: a refused paused evaluate (e.g. localStorage read) says to retry with allowSideEffects:true", async () => {
  const { s, c } = await attached(); paused(c);
  c.reply = async () => ({ result: { type: "object" }, exceptionDetails: { text: "Uncaught", exception: { description: "EvalError: Possible side-effect in debug-evaluate" } } });
  const r = await callTool(s, "debugger_evaluate", { pauseToken: s.pause.token, expression: "localStorage.getItem('apex26.x')" });
  assert.equal(r.isError, true); assert.match(r.structuredContent.hint, /allowSideEffects:true/);
  const ok = await callTool(s, "debugger_evaluate", { pauseToken: s.pause.token, expression: "localStorage.getItem('apex26.x')", allowSideEffects: true });
  assert.equal(ok.structuredContent.hint, undefined);
});
test("boot lane: a non-matching or invalid filter returns nothing / a clear error, never everything", async () => {
  const { s, c } = await attached();
  c.emit("Debugger.scriptParsed", { scriptId: "g", url: "http://127.0.0.1:3456/js/game.js", startLine: 0, endLine: 9 });
  c.emit("Debugger.scriptParsed", { scriptId: "h", url: "http://127.0.0.1:3456/js/hud.js", startLine: 0, endLine: 9 });
  assert.equal((await s.scriptsList("")).total, 2);
  const none = await s.scriptsList("no-such-script.js"); assert.deepEqual([none.scripts, none.total], [[], 0]);
  assert.equal((await s.scriptsList("^http.*/hud\\.js$", { regex: true })).scripts[0].scriptId, "h");
  const bad = await callTool(s, "debugger_scripts", { filter: "(", regex: true }); assert.equal(bad.isError, true); assert.match(bad.structuredContent.error, /regular expression/i);
});
test("boot lane: attaching a non-local page is refused with a message that says why", async () => {
  const c = new FakeCdp();
  const s = new DebugSession({ discover: async () => [{ type: "page", id: "t", url: "https://brycejmurrin.github.io/f1-game/", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" }], open: async () => c });
  await assert.rejects(s.attach("http://127.0.0.1:9222", "t"), /only attaches pages served from 127\.0\.0\.1, localhost or \[::1\] \(local repros only/);
});
