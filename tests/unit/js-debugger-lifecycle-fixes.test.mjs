import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import vm from "node:vm";
import fs from "node:fs";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { spawn } from "node:child_process";
import { readOutputArtifact } from "../../tools/agent/output.mjs";
import { Cdp } from "../../tools/mcp/js-debugger-cdp.mjs";
import { callTool } from "../../tools/mcp/js-debugger-mcp.mjs";
import { DebugSession } from "../../tools/mcp/js-debugger-session.mjs";
import { logpointRingKey } from "../../tools/mcp/js-debugger-trace.mjs";
import { frame } from "../helpers/js-debugger-rig.mjs";

const target = { type: "page", id: "t", url: "about:blank", title: "fixture",
  webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" };
const endpoint = "http://127.0.0.1:9222";
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
const turn = () => new Promise(resolve => setImmediate(resolve));
const attachmentChanged = "Debugger attachment changed during the request. Read debugger_state again.";

class FakeCdp extends EventEmitter {
  constructor() { super(); this.calls = []; this.closed = false; }
  async send(method, params = {}) { this.calls.push({ method, params }); return {}; }
  close() { if (this.closed) return; this.closed = true; this.emit("disconnect", Error("closed")); }
}

class DelayedDisconnectCdp extends FakeCdp {
  close() { this.closed = true; }
  disconnectNow() { this.emit("disconnect", Error("delayed close")); }
}

class DelayedCleanupCdp extends DelayedDisconnectCdp {
  constructor(gate) { super(); this.gate = gate; }
  async send(method, params = {}) {
    this.calls.push({ method, params });
    if (method === "Runtime.releaseObjectGroup") return this.gate.promise;
    return {};
  }
}

class MemorySocket extends EventTarget {
  readyState = 1; calls = []; hold = () => false;
  message(body) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(body) })); }
  send(data) {
    const request = JSON.parse(data);
    this.calls.push(request);
    if (!this.hold(request)) this.message({ id: request.id, result: {} });
  }
  close() { this.readyState = 3; this.dispatchEvent(new Event("close")); }
}

test("a frameless pause can recover when CDP acknowledges resume without a resumed event", async t => {
  const socket = new MemorySocket(), client = new Cdp(socket);
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => socket.close());
  await session.attach(endpoint, "t");
  socket.hold = req => ["prior()", "next()"].includes(req.params?.expression);
  const prior = (await callTool(session, "debugger_run", { expression: "prior()" })).structuredContent;
  socket.message({ method: "Debugger.paused", params: { reason: "other", callFrames: [frame] } });
  socket.message({ method: "Runtime.executionContextDestroyed", params: { executionContextId: 7 } });
  const { pause, operations } = (await callTool(session, "debugger_state")).structuredContent;
  assert.deepEqual(pause.frames, []);
  assert.equal(operations[0].status, "paused");

  const next = await callTool(session, "debugger_run", { expression: "next()" });
  assert.equal(next.isError, false);
  assert.deepEqual(next.structuredContent.abandoned, [prior.operationId]);
  assert.equal(socket.calls.filter(req => req.method === "Debugger.resume").length, 1);
  assert.equal(session.state().paused, false);
  assert.equal(session.state().operations[0].status, "abandoned");
  const stale = await callTool(session, "debugger_evaluate", { pauseToken: pause.token, expression: "1" });
  assert.equal(stale.structuredContent.error, "Stale or missing pauseToken; read debugger_state again");

  const active = socket.calls.find(req => req.params?.expression === "next()");
  socket.message({ id: active.id, result: { result: { type: "number", value: 42 } } });
  await turn();
  const settled = (await callTool(session, "debugger_state", { operationId: next.structuredContent.operationId })).structuredContent;
  assert.equal(settled.operations[1].status, "completed");
  assert.equal(settled.operations[1].result.result.value, 42);
});

test("a delayed frameless-pause resume response does not erase a newer pause", async t => {
  const socket = new MemorySocket(), client = new Cdp(socket);
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => socket.close());
  await session.attach(endpoint, "t");
  socket.message({ method: "Debugger.paused", params: { reason: "other", callFrames: [frame] } });
  socket.message({ method: "Runtime.executionContextDestroyed", params: { executionContextId: 7 } });
  const oldToken = session.pause.token;
  socket.hold = req => req.method === "Debugger.resume";
  const pending = callTool(session, "debugger_run", { expression: "shouldStayUnexecuted()" });
  const resume = socket.calls.findLast(req => req.method === "Debugger.resume");
  socket.message({ method: "Debugger.paused", params: { reason: "step", callFrames: [{ ...frame, callFrameId: "new-frame" }] } });
  const newToken = session.pause.token;
  socket.message({ id: resume.id, result: {} });
  const result = await pending;
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error, "Use debugger_evaluate while paused");
  assert.notEqual(newToken, oldToken);
  assert.equal(session.state().pause.token, newToken);
  assert.equal(session.state().pause.frames[0].callFrameId, "new-frame");
  assert.equal(socket.calls.some(req => req.params?.expression === "shouldStayUnexecuted()"), false);
});

test("an acknowledged termination request preserves each actual evaluation outcome and releases its remote group", async t => {
  const socket = new MemorySocket(), client = new Cdp(socket);
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  socket.hold = req => req.method === "Runtime.terminateExecution" || req.params?.expression?.startsWith("fixture");
  const outcomes = [
    { name: "fixtureEarly", status: "completed", result: { result: { type: "number", value: 7 } }, beforeAcknowledgment: true },
    { name: "fixturePromise", status: "completed", result: { result: { type: "number", value: 9 } } },
    { name: "fixtureTerminated", status: "cancelled", error: { message: "Execution was terminated" } },
    { name: "fixtureThrown", status: "exception", result: { result: { type: "object", subtype: "error" },
      exceptionDetails: { text: "Uncaught", exception: { type: "object", description: "Error: Execution was terminated" } } } },
  ];
  for (const outcome of outcomes) {
    const { operationId } = (await callTool(session, "debugger_run", { expression: outcome.name, awaitPromise: true })).structuredContent;
    const evaluation = socket.calls.find(req => req.params?.expression === outcome.name);
    const cancel = callTool(session, "debugger_control", { action: "cancel" });
    const termination = socket.calls.findLast(req => req.method === "Runtime.terminateExecution");
    const replied = () => socket.message({ id: evaluation.id, ...(outcome.error ? { error: outcome.error } : { result: outcome.result }) });
    if (outcome.beforeAcknowledgment) { replied(); await turn(); }
    socket.message({ id: termination.id, result: {} });
    const ack = (await cancel).structuredContent;
    assert.equal(ack.operations.find(op => op.id === operationId).status, outcome.beforeAcknowledgment ? "completed" : "pending");
    assert.equal(ack.operations.find(op => op.id === operationId).cancelRequested, true);
    if (!outcome.beforeAcknowledgment) { replied(); await turn(); }
    const { operations } = (await callTool(session, "debugger_state", { operationId })).structuredContent;
    const operation = operations.find(op => op.id === operationId);
    assert.equal(operation.status, outcome.status);
    assert.equal(operation.cancelRequested, true);
    assert.equal(operation.result?.result?.value, outcome.result?.result?.value);
    if (outcome.error) assert.equal(operation.error, outcome.error.message);
    const group = evaluation.params.objectGroup;
    assert.equal(session.operationGroups.has(group), false);
    assert.equal(socket.calls.filter(req => req.method === "Runtime.releaseObjectGroup" && req.params.objectGroup === group).length, 1);
  }
});

test("an unsupported termination request leaves an evaluation tracked and able to finish", async t => {
  const socket = new MemorySocket(), client = new Cdp(socket);
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  socket.hold = req => req.method === "Runtime.terminateExecution" || req.params?.expression === "stillRunning()";
  const { operationId } = (await callTool(session, "debugger_run", { expression: "stillRunning()" })).structuredContent;
  const cancel = callTool(session, "debugger_control", { action: "cancel" });
  const request = socket.calls.findLast(req => req.method === "Runtime.terminateExecution");
  socket.message({ id: request.id, error: { message: "Runtime.terminateExecution is unavailable on this target" } });
  const result = await cancel;
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error, "Runtime.terminateExecution is unavailable on this target");
  assert.equal(session.state().operations[0].status, "pending");
  assert.equal(session.state().operations[0].cancelRequested, undefined);
  const evaluation = socket.calls.find(req => req.params?.expression === "stillRunning()");
  socket.message({ id: evaluation.id, result: { result: { type: "string", value: "finished" } } });
  await turn();
  const { operations } = (await callTool(session, "debugger_state", { operationId })).structuredContent;
  assert.equal(operations[0].result.result.value, "finished");
  assert.equal(operations[0].cancelRequested, undefined);
});

test("failed and zero-wait steps preserve actual CDP pause attribution", async t => {
  const socket = new MemorySocket(), client = new Cdp(socket);
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const pause = reason => socket.message({ method: "Debugger.paused", params: { reason, callFrames: [frame] } });
  pause("other");
  const start = session.state().pause;
  socket.hold = req => req.method === "Debugger.stepInto";
  const failed = callTool(session, "debugger_control", { action: "into", pauseToken: start.token, waitMs: 1000 });
  const attempted = socket.calls.findLast(req => req.method === "Debugger.stepInto");
  socket.message({ id: attempted.id, error: { message: "fixture step refused" } });
  assert.equal((await failed).structuredContent.error, "fixture step refused");
  assert.equal(session.state().pause.token, start.token);
  socket.message({ method: "Debugger.resumed", params: {} });
  pause("other");
  const unrelated = session.state().pause;
  assert.equal(unrelated.cause, start.cause);
  assert.notEqual(unrelated.token, start.token);

  socket.hold = () => false;
  const waitForPause = session.waitForPause.bind(session);
  let waits = 0;
  session.waitForPause = (...args) => { waits++; return waitForPause(...args); };
  const noWait = await callTool(session, "debugger_control", { action: "out", pauseToken: unrelated.token, waitMs: 0 });
  assert.equal(noWait.structuredContent.paused, false);
  assert.equal(noWait.structuredContent.note, "Step sent without waiting. Read debugger_state for the next pause.");
  assert.equal(waits, 0);
  pause("other");
  assert.equal(session.state().pause.cause, start.cause);
  pause("step");
  assert.equal(session.state().pause.cause, "step");
});

test("a failed temporary breakpoint batch rolls back only entries installed by that batch", async t => {
  const client = new FakeCdp();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const send = client.send.bind(client);
  let refuseCleanup = false;
  client.send = async (method, args) => {
    await send(method, args);
    if (method === "Debugger.removeBreakpoint" && refuseCleanup) throw Error("fixture remove refused");
    if (method !== "Debugger.setBreakpointByUrl") return {};
    if (args.lineNumber === 8) throw Error("fixture set refused");
    return { breakpointId: `fixture-${args.lineNumber + 1}`, locations: [] };
  };
  const original = await callTool(session, "debugger_breakpoint", { url: frame.url, line: 3, condition: "marker > 1" });
  assert.equal(original.isError, false);
  const breakpoints = [{ url: frame.url, line: 7 }, { url: frame.url, line: 9 }];
  const failed = await callTool(session, "debugger_break", { breakpoints, keep: false, trigger: "shouldNotRun()" });
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent.error, "fixture set refused");
  assert.deepEqual(session.state().breakpoints.map(row => [row.id, row.condition]), [["fixture-3", "marker > 1"]]);
  assert.deepEqual(client.calls.filter(row => row.method === "Debugger.removeBreakpoint").map(row => row.params.breakpointId), ["fixture-7"]);
  assert.equal(client.calls.some(row => row.params?.expression === "shouldNotRun()"), false);

  refuseCleanup = true;
  const refused = await callTool(session, "debugger_break", { breakpoints, keep: false });
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.error, "fixture set refused. Temporary breakpoints still armed. Use debugger_remove_breakpoint or debugger_detach. fixture-7: fixture remove refused");
  assert.deepEqual(session.state().breakpoints.map(row => row.id), ["fixture-3", "fixture-7"]);
  refuseCleanup = false;
  await callTool(session, "debugger_remove_breakpoint", { id: "fixture-7" });

  const kept = await callTool(session, "debugger_break", { breakpoints, keep: true });
  assert.equal(kept.isError, true);
  assert.deepEqual(session.state().breakpoints.map(row => row.id), ["fixture-3", "fixture-7"]);
});

test("a new pause invalidates old locals and the break workflow only removes its temporary breakpoint", async t => {
  const client = new FakeCdp();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const query = deferred(), firstScope = deferred();
  const send = client.send.bind(client);
  client.send = async (method, args) => {
    await send(method, args);
    if (method === "Debugger.setBreakpointByUrl") return { breakpointId: "temporary", locations: [] };
    if (method === "Runtime.getProperties" && args.objectId === "locals1") { query.resolve(); return firstScope.promise; }
    return {};
  };
  const breaking = callTool(session, "debugger_break", { breakpoints: [{ url: frame.url, line: 4 }], trigger: "start()", keep: false });
  await turn();
  const old = { ...frame, scopeChain: [...frame.scopeChain, { type: "closure", object: { type: "object", objectId: "old-closure" } }] };
  client.emit("Debugger.paused", { reason: "other", callFrames: [old], hitBreakpoints: ["temporary"] });
  await query.promise;
  client.emit("Debugger.resumed");
  client.emit("Debugger.paused", { reason: "other", callFrames: [{ ...frame, callFrameId: "new-frame", scopeChain: [] }] });
  const replacementToken = session.pause.token;
  firstScope.resolve({ result: [{ name: "outdated", value: { type: "number", value: 42 } }] });
  const result = await breaking;
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error, "Stale or missing pauseToken; read debugger_state again");
  assert.equal(client.calls.some(row => row.params?.objectId === "old-closure"), false);
  assert.deepEqual(client.calls.filter(row => row.method === "Debugger.removeBreakpoint").map(row => row.params.breakpointId), ["temporary"]);
  assert.equal(session.state().pause.token, replacementToken);
  assert.equal(session.state().pause.frames[0].callFrameId, "new-frame");
});

test("source retrieval refuses a recycled script ID while a prior read is in flight", async t => {
  const client = new FakeCdp();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const firstRead = deferred();
  const send = client.send.bind(client);
  let reads = 0;
  client.send = async (method, args) => {
    if (method === "Debugger.getScriptSource") return ++reads === 1 ? firstRead.promise : { scriptSource: "const replacement = 3;" };
    return send(method, args);
  };
  const reportScript = () => client.emit("Debugger.scriptParsed", { scriptId: frame.location.scriptId, url: frame.url, startLine: 0, endLine: 1 });
  reportScript();
  const pending = callTool(session, "debugger_source", { scriptId: frame.location.scriptId });
  client.emit("Runtime.executionContextsCleared");
  reportScript();
  firstRead.resolve({ scriptSource: "const discarded = 1;" });
  assert.equal((await pending).structuredContent.error, "Script changed during debugger_source; list scripts again");
  const fresh = await callTool(session, "debugger_source", { scriptId: frame.location.scriptId });
  assert.equal(fresh.structuredContent.source, "1: const replacement = 3;");
});

test("a detached health probe returns fresh read-only state and does not probe the replacement", async t => {
  const first = new FakeCdp(), next = new FakeCdp(), secondTarget = { ...target, id: "replacement" };
  const clients = [first, next];
  const session = new DebugSession({ discover: async () => [target, secondTarget], open: async () => clients.shift() });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const heldRun = deferred(), heldHealth = Promise.withResolvers();
  const send = first.send.bind(first);
  first.send = async (method, args) => {
    await send(method, args);
    if (method === "Runtime.evaluate" && args.expression === "pending()") return heldRun.promise;
    if (method === "Runtime.evaluate" && args.expression === "1") return heldHealth.promise;
    return {};
  };
  const run = await callTool(session, "debugger_run", { expression: "pending()" });
  session.operations.get(run.structuredContent.operationId).startedAt = Date.now() - 3000;
  const state = callTool(session, "debugger_state");
  await turn();
  assert.equal(first.calls.some(row => row.method === "Runtime.evaluate" && row.params.expression === "1"), true);
  assert.equal((await callTool(session, "debugger_detach")).isError, false);
  assert.equal((await callTool(session, "debugger_attach", { targetId: "replacement" })).isError, false);
  heldHealth.reject(Error("old target left"));
  heldRun.resolve({ result: { type: "undefined" } });
  const fresh = (await state).structuredContent;
  assert.equal(fresh.target.id, "replacement");
  assert.equal(fresh.connected, true);
  assert.equal(fresh.pageUnresponsive, undefined);
  assert.deepEqual(fresh.operations, []);
  assert.equal(next.calls.some(row => row.params.expression === "1"), false);
});

test("a partial profiler start disables the domain or exposes cleanup that can be retried", async t => {
  const client = new FakeCdp();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const send = client.send.bind(client);
  let refuseDisable = false;
  client.send = async (method, args) => {
    await send(method, args);
    if (method === "Profiler.setSamplingInterval") throw Error("fixture interval refused");
    if (method === "Profiler.disable" && refuseDisable) throw Error("fixture disable refused");
    if (method === "Profiler.stop") throw Error("fixture sampler never started");
    return {};
  };
  const failed = await callTool(session, "debugger_profile", { action: "start" });
  assert.equal(failed.structuredContent.error, "fixture interval refused");
  assert.deepEqual(client.calls.slice(-3).map(row => row.method), ["Profiler.enable", "Profiler.setSamplingInterval", "Profiler.disable"]);
  assert.equal(session.state().profiling, null);

  refuseDisable = true;
  const uncertain = await callTool(session, "debugger_profile", { action: "start" });
  assert.equal(uncertain.structuredContent.error, "fixture interval refused. Profiler cleanup unconfirmed (fixture disable refused). Retry debugger_profile stop or detach.");
  assert.equal((await callTool(session, "debugger_profile", { action: "status" })).structuredContent.profiling.cleanupPending, true);
  refuseDisable = false;
  const retry = await callTool(session, "debugger_profile", { action: "stop", save: false });
  assert.equal(retry.structuredContent.error, "fixture sampler never started");
  assert.equal(session.state().profiling, null);
  assert.deepEqual(client.calls.slice(-2).map(row => row.method), ["Profiler.stop", "Profiler.disable"]);
});

test("detach does not duplicate an in-flight profiler stop and an old profile cannot complete on a new attachment", async t => {
  const first = new FakeCdp(), next = new FakeCdp();
  const clients = [first, next];
  const session = new DebugSession({ discover: async () => [target], open: async () => clients.shift() });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const send = first.send.bind(first), stop = deferred();
  first.send = async (method, args) => {
    await send(method, args);
    if (method === "HeapProfiler.stopSampling") return stop.promise;
    return {};
  };
  assert.equal((await callTool(session, "debugger_profile", { action: "start", kind: "heap" })).isError, false);
  const stopping = callTool(session, "debugger_profile", { action: "stop", save: false });
  await turn();
  assert.equal(first.calls.filter(row => row.method === "HeapProfiler.stopSampling").length, 1);
  assert.equal((await callTool(session, "debugger_detach")).isError, false);
  assert.equal((await callTool(session, "debugger_attach", { targetId: "t" })).isError, false);
  assert.equal((await callTool(session, "debugger_profile", { action: "start", kind: "cpu" })).isError, false);
  stop.resolve({ profile: { head: { selfSize: 0 } } });
  const result = await stopping;
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error, attachmentChanged);
  assert.equal(first.calls.filter(row => row.method === "HeapProfiler.stopSampling").length, 1);
  assert.equal(first.calls.filter(row => row.method === "HeapProfiler.disable").length, 1);
  assert.equal(session.state().profiling.kind, "cpu");
  assert.equal(next.calls.some(row => row.method === "HeapProfiler.disable"), false);
});

test("a pending run preflight cannot evaluate on a target being detached", async t => {
  const socket = new MemorySocket(), client = new Cdp(socket);
  t.after(() => socket.close());
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  await session.attach(endpoint, "t");
  socket.message({ method: "Debugger.paused", params: { reason: "other", callFrames: [frame] } });
  socket.hold = request => ["Debugger.evaluateOnCallFrame", "Runtime.releaseObjectGroup"].includes(request.method);
  const expression = "fixtureMarker()";
  const run = callTool(session, "debugger_run", { expression });
  const probe = socket.calls.find(request => request.method === "Debugger.evaluateOnCallFrame");
  assert.ok(probe);
  const detach = callTool(session, "debugger_detach");
  await turn();
  assert.ok(socket.calls.some(request => request.method === "Runtime.releaseObjectGroup"), "detach cleanup is in flight");
  socket.message({ method: "Debugger.resumed", params: {} });
  socket.message({ id: probe.id, error: { message: "Invalid call frame" } });
  const refused = await run;
  for (const request of socket.calls.filter(r => r.method === "Runtime.releaseObjectGroup")) socket.message({ id: request.id, result: {} });
  assert.equal((await detach).isError, false);
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.operationId, undefined);
  assert.ok(!socket.calls.some(request => request.params.expression === expression));
});

test("an attach whose registry call was interrupted cannot report a connected target", async t => {
  const socket = new MemorySocket(), client = new Cdp(socket);
  t.after(() => socket.close());
  socket.hold = request => request.method === "Runtime.evaluate" && request.params.expression.includes("Object.defineProperty");
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  const attaching = callTool(session, "debugger_attach", { endpoint, targetId: "t" });
  await turn();
  assert.ok(socket.calls.some(socket.hold), "attach registration is in flight");
  assert.equal((await callTool(session, "debugger_detach")).isError, false);
  const result = await attaching;
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.connected, undefined);
  assert.equal(session.state().connected, false);
});

test("a new run cannot start while the previous target is detaching", async t => {
  const socket = new MemorySocket(), client = new Cdp(socket);
  t.after(() => socket.close());
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  await session.attach(endpoint, "t");
  socket.hold = request => request.method === "Runtime.releaseObjectGroup";
  const detach = callTool(session, "debugger_detach");
  await turn();
  assert.ok(socket.calls.some(socket.hold), "detach cleanup is in flight");
  const refused = await callTool(session, "debugger_run", { expression: "fixtureMarker()" });
  for (const request of socket.calls.filter(socket.hold)) socket.message({ id: request.id, result: {} });
  assert.equal((await detach).isError, false);
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.operationId, undefined);
  assert.ok(!socket.calls.some(request => request.params.expression === "fixtureMarker()"));
});

test("detach invalidates an attach pending in discovery", async () => {
  const discovery = deferred(); let opens = 0;
  const session = new DebugSession({ discover: () => discovery.promise, open: async () => { opens++; return new FakeCdp(); } });
  const attaching = session.attach(endpoint, "t"); await turn();
  assert.equal((await session.detach()).detached, true);
  discovery.resolve([target]);
  await assert.rejects(attaching, /cancelled.*detach/i);
  assert.equal(opens, 0, "a stale discovery must not open a socket");
  assert.equal(session.state().connected, false);
});

test("a logged exception's failed resume cannot publish on a replacement attachment", async t => {
  const oldClient = new FakeCdp(), newClient = new FakeCdp();
  const clients = [oldClient, newClient];
  const session = new DebugSession({ discover: async () => [target], open: async () => clients.shift() });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  await session.exceptionLogControl({ action: "start" });
  const firstResume = Promise.withResolvers();
  const send = oldClient.send.bind(oldClient);
  let auto = true;
  oldClient.send = async (method, params) => {
    if (method === "Debugger.resume" && auto) { auto = false; return firstResume.promise; }
    return send(method, params);
  };
  oldClient.emit("Debugger.paused", { reason: "promiseRejection", data: { type: "number", value: 1 }, callFrames: [frame] });
  await session.detach();
  await session.attach(endpoint, "t");
  firstResume.reject(Error("late failure on closed client"));
  await turn();
  const state = session.state();
  assert.equal(state.connected, true);
  assert.equal(state.paused, false);
  assert.equal(session.cdp, newClient);
});

test("a waiting break workflow never inspects or clears a replacement attachment", async t => {
  const oldClient = new FakeCdp(), newClient = new FakeCdp();
  const clients = [oldClient, newClient];
  const session = new DebugSession({ discover: async () => [target], open: async () => clients.shift() });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const oldRun = deferred();
  const send = oldClient.send.bind(oldClient);
  oldClient.send = async (method, params) => {
    if (method === "Runtime.evaluate" && params.expression === "old()") return oldRun.promise;
    return send(method, params);
  };
  const stale = callTool(session, "debugger_break", { breakpoints: [], trigger: "old()", stopOnTriggerComplete: true, timeoutMs: 2000, resume: true });
  await session.detach();
  await session.attach(endpoint, "t");
  newClient.emit("Debugger.paused", { reason: "other", callFrames: [frame] });
  const token = session.pause.token;
  oldRun.resolve({ result: { type: "number", value: 1 } });
  const result = await stale;
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error, "Debugger attachment changed during the request. Read debugger_state again.");
  assert.equal(oldClient.listenerCount("disconnect"), 1, "the old wait listener is retired");
  assert.equal(session.pause.token, token);
  assert.ok(!newClient.calls.some(call => call.method === "Debugger.resume"));
});

test("detach shares one bounded cleanup and resumes even if stopping the profiler never replies", { timeout: 2000 }, async () => {
  const client = new FakeCdp();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  await session.attach(endpoint, "t");
  await session.profileControl({ action: "start", kind: "cpu" });
  client.emit("Debugger.paused", { reason: "other", callFrames: [frame] });
  const send = client.send.bind(client);
  const profileStop = deferred();
  client.send = async (method, params) => {
    await send(method, params);
    if (method === "Profiler.stop") return profileStop.promise;
    if (method === "Debugger.resume") client.emit("Debugger.resumed");
    return {};
  };
  const first = session.detach(50), second = session.detach(50);
  try {
    assert.equal(first, second);
    const clean = await first;
    assert.equal(clean.detached, true);
    assert.equal(clean.resumedEventObserved, true);
    assert.deepEqual(clean.cleanupErrors, ["cleanup deadline 50 ms exceeded; local session dropped"]);
    assert.equal(client.calls.filter(r => r.method === "Profiler.stop").length, 1);
    assert.equal(client.calls.filter(r => r.method === "Debugger.resume").length, 1);
    assert.equal(client.closed, true);
  } finally { profileStop.resolve({}); }
});

test("a late open is closed and cannot replace a newer attachment", async () => {
  const oldOpen = deferred(), oldClient = new FakeCdp(), newClient = new FakeCdp(); let opens = 0;
  const session = new DebugSession({ discover: async () => [target], open: () => ++opens === 1 ? oldOpen.promise : Promise.resolve(newClient) });
  const stale = session.attach(endpoint, "t"); await turn();
  await session.detach();
  await session.attach(endpoint, "t");
  oldOpen.resolve(oldClient);
  await assert.rejects(stale, /cancelled.*detach/i);
  assert.equal(oldClient.closed, true, "late stale client is closed");
  assert.equal(session.cdp, newClient, "stale attach cleanup cannot clear the newer client");
  assert.equal(session.state().connected, true);
  await session.detach();
});

test("a delayed disconnect from the old client cannot clear newer session state", async () => {
  const oldClient = new DelayedDisconnectCdp(), newClient = new FakeCdp(); let opens = 0;
  const session = new DebugSession({ discover: async () => [target], open: async () => ++opens === 1 ? oldClient : newClient });
  await session.attach(endpoint, "t"); await session.detach(); await session.attach(endpoint, "t");
  newClient.emit("Debugger.scriptParsed", { scriptId: "new-script", url: "http://127.0.0.1:3456/new.js", startLine: 0, endLine: 2 });
  newClient.emit("Debugger.paused", { reason: "other", callFrames: [{ callFrameId: "new-frame", functionName: "newer",
    url: "http://127.0.0.1:3456/new.js", location: { scriptId: "new-script", lineNumber: 1, columnNumber: 0 },
    scopeChain: [{ type: "local", object: { type: "object", objectId: "new-object" } }] }] });
  session.breakpoints.set("new-bp", { id: "new-bp", locations: [] });
  session.logpoints.set("new-ring", { id: "new-ring", breakpointId: "new-bp" });
  session.logpointRings.add("new-ring");
  const token = session.pause.token;
  oldClient.disconnectNow();
  assert.equal(session.cdp, newClient);
  assert.equal(session.pause.token, token);
  assert.equal(session.scripts.has("new-script"), true);
  assert.equal(session.breakpoints.has("new-bp"), true);
  assert.equal(session.logpoints.has("new-ring"), true);
  assert.equal(session.logpointRings.has("new-ring"), true);
  await session.detach();
});

test("old detach finalization cannot clear a replacement attached during delayed cleanup", async () => {
  const cleanup = deferred(), oldClient = new DelayedCleanupCdp(cleanup), newClient = new FakeCdp(); let opens = 0;
  const session = new DebugSession({ discover: async () => [target], open: async () => ++opens === 1 ? oldClient : newClient });
  await session.attach(endpoint, "t");
  const detaching = session.detach(); await turn();
  oldClient.disconnectNow();
  await session.attach(endpoint, "t");
  newClient.emit("Debugger.scriptParsed", { scriptId: "replacement", url: "http://127.0.0.1:3456/replacement.js", startLine: 0, endLine: 1 });
  cleanup.resolve({}); await detaching;
  assert.equal(session.cdp, newClient);
  assert.equal(session.state().connected, true);
  assert.equal(session.scripts.has("replacement"), true);
  await session.detach();
});

class PageCdp extends FakeCdp {
  constructor() { super(); this.context = vm.createContext({ performance: { now: () => 1 } }); this.next = 0; this.failRingCleanupOnce = false; }
  async send(method, params = {}) {
    this.calls.push({ method, params });
    if (method === "Debugger.setBreakpointByUrl") {
      vm.runInContext(params.condition, this.context);
      return { breakpointId: `bp${++this.next}`, locations: [] };
    }
    if (method === "Runtime.evaluate") {
      if (this.failRingCleanupOnce && /__apexDbgLog/.test(params.expression)) { this.failRingCleanupOnce = false; throw Error("injected cleanup failure"); }
      return { result: { value: vm.runInContext(params.expression, this.context) } };
    }
    return {};
  }
  rings() { return [...vm.runInContext("Object.keys(globalThis.__apexDbgLog || {})", this.context)]; }
}
async function attachedPage() {
  const client = new PageCdp();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  await session.attach(endpoint, "t"); return { session, client };
}

for (const failure of ["install", "read"]) {
  test(`collection rolls back its temporary logpoints after a failed ${failure}`, async t => {
    const { session, client } = await attachedPage();
    t.after(() => session.detach());
    const url = "http://127.0.0.1:3456/app.js";
    const existing = await session.setLogpoint({ url, line: 3, expression: "3" });
    const send = client.send.bind(client);
    client.send = async (method, params = {}) => {
      if (failure === "install" && method === "Debugger.setBreakpointByUrl" && params.lineNumber === 1) throw Error("injected install failure");
      if (failure === "read" && method === "Runtime.evaluate" && params.expression.includes("L.items.slice")) throw Error("injected read failure");
      return send(method, params);
    };
    const result = await callTool(session, "debugger_collect", {
      logpoints: [{ url, line: 1, expression: "1" }, { url, line: 2, expression: "2" }], waitMs: 50,
    });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, `injected ${failure} failure`);
    const removed = client.calls.filter(request => request.method === "Debugger.removeBreakpoint").map(request => request.params.breakpointId);
    assert.deepEqual(removed, failure === "install" ? ["bp2"] : ["bp2", "bp3"]);
    assert.deepEqual([...session.breakpoints.keys()], [existing.breakpointId]);
    assert.deepEqual(client.rings(), [logpointRingKey(session.generation, existing.id)]);
    assert.deepEqual([...session.logpointRings], [existing.id]);
  });
}

for (const keep of [false, true]) {
  test(`failed collection leaves still-armed logpoints readable with keep ${keep}`, async t => {
    const { session, client } = await attachedPage();
    t.after(() => session.detach());
    const send = client.send.bind(client);
    let removeAttempts = 0, failRead = true;
    client.send = async (method, params = {}) => {
      if (failRead && method === "Runtime.evaluate" && params.expression.includes("L.items.slice")) throw Error("injected read failure");
      if (method === "Debugger.removeBreakpoint" && ++removeAttempts === 1) throw Error("injected remove failure");
      return send(method, params);
    };
    const result = await callTool(session, "debugger_collect", {
      logpoints: [{ url: "http://127.0.0.1:3456/app.js", line: 1, expression: "1" }], waitMs: 50, keep,
    });
    assert.equal(result.isError, true);
    assert.equal(removeAttempts, keep ? 0 : 1);
    assert.deepEqual(client.rings(), [logpointRingKey(session.generation, "lp1")]);
    assert.ok(session.breakpoints.has("bp1"));
    failRead = false;
    const read = await callTool(session, "debugger_logpoint_read", { id: "lp1" });
    assert.equal(read.isError, false);
    assert.equal(read.structuredContent.logpoints[0].breakpointId, "bp1");
    assert.equal(read.structuredContent.logpoints[0].hits, 1);
  });
}

test("collection preserves logpoints when its trigger pauses the session", async t => {
  const { session, client } = await attachedPage();
  t.after(() => session.detach());
  const send = client.send.bind(client);
  client.send = async (method, params = {}) => {
    if (method === "Runtime.evaluate" && params.expression === "fixtureMarker()") {
      client.emit("Debugger.paused", { reason: "other", callFrames: [frame] });
      return {};
    }
    return send(method, params);
  };
  const result = await callTool(session, "debugger_collect", {
    logpoints: [{ url: "http://127.0.0.1:3456/app.js", line: 1, expression: "1" }], trigger: "fixtureMarker()", waitMs: 50,
  });
  assert.equal(result.isError, false);
  assert.equal(result.structuredContent.paused, true);
  assert.deepEqual(result.structuredContent.logpoints, [{ id: "lp1", breakpointId: "bp1" }]);
  assert.deepEqual(client.rings(), [logpointRingKey(session.generation, "lp1")]);
  assert.ok(!client.calls.some(request => request.method === "Debugger.removeBreakpoint"));
});

const asyncProbe = { url: "http://127.0.0.1:3456/app.js", line: 1, expression: "1" };
const collectStatus = (s, collectionId, waitMs = 0) => callTool(s, "debugger_collect_status", { collectionId, waitMs });

test("async collection starts before CDP acknowledges and exposes local status while installing", async t => {
  const { session, client } = await attachedPage();
  const gate = deferred(), send = client.send.bind(client);
  t.after(() => { gate.resolve(); return session.detach(); });
  client.send = async (method, params = {}) => {
    if (method === "Debugger.setBreakpointByUrl") await gate.promise;
    return send(method, params);
  };
  const start = await callTool(session, "debugger_collect", { logpoints: [asyncProbe], async: true, waitMs: 50 });
  assert.equal(start.isError, false);
  const { collectionId, status } = start.structuredContent;
  assert.equal(status, "running");
  assert.equal((await collectStatus(session, collectionId, 1)).structuredContent.waitExpired, true);
  const calls = client.calls.length;
  const state = await callTool(session, "debugger_state", { probe: false });
  assert.equal(state.structuredContent.connected, true);
  assert.equal(client.calls.length, calls, "local state never sends a CDP command");
  assert.equal((await callTool(session, "debugger_run", { expression: "2" })).structuredContent.error,
    "An asynchronous collection is in progress; use debugger_collect_status or debugger_collect_cancel");
  gate.resolve();
  const final = (await collectStatus(session, collectionId, 1000)).structuredContent;
  assert.equal(final.status, "done");
  assert.deepEqual(Array.from(final.result.logpoints[0].values), [1]);
  assert.equal(final.cleanup.complete, true);
  assert.deepEqual((await collectStatus(session, collectionId)).structuredContent, final);
});

test("async collection cancellation removes even keep:true probes without terminating its trigger", async t => {
  const { session, client } = await attachedPage();
  const started = deferred(), evaluation = deferred();
  t.after(() => { evaluation.resolve({}); return session.detach(); });
  const send = client.send.bind(client);
  client.send = (method, params = {}) => {
    if (method === "Runtime.evaluate" && params.expression === "heldTrigger()") {
      started.resolve();
      return evaluation.promise;
    }
    return send(method, params);
  };
  const owner = await session.setLogpoint({ ...asyncProbe, line: 2, expression: "5" });
  const { collectionId } = (await callTool(session, "debugger_collect", {
    async: true, logpoints: [asyncProbe], keep: true, trigger: "heldTrigger()", waitMs: 30000,
  })).structuredContent;
  await started.promise;
  [...session.operations.values()][0].startedAt -= 3000;
  const priorCalls = client.calls.length;
  const localState = await callTool(session, "debugger_state", { probe: false });
  assert.equal(localState.structuredContent.operations[0].status, "pending");
  assert.equal(client.calls.length, priorCalls, "probe:false skips even a due health check");
  const status = collectStatus(session, collectionId, 1000);
  const cancellation = await callTool(session, "debugger_collect_cancel", { collectionId });
  assert.equal(cancellation.structuredContent.status, "cancelling");
  const terminal = (await status).structuredContent;
  assert.equal(terminal.status, "cancelled");
  assert.equal(terminal.cleanup.complete, true);
  assert.deepEqual(client.rings(), [logpointRingKey(session.generation, owner.id)]);
  const { operations } = (await callTool(session, "debugger_state", { probe: false })).structuredContent;
  assert.equal(operations[0].status, "pending");
  assert.ok(!client.calls.some(row => row.method === "Runtime.terminateExecution" || row.method === "Debugger.resume"));
  evaluation.resolve({ result: { type: "number", value: 42 } });
  const wait = await callTool(session, "debugger_wait", { operationId: operations[0].id, timeoutMs: 1000 });
  assert.equal(wait.structuredContent.operation.result.result.value, 42);
});

test("async collection cancellation reports failed ring deletion and detach retries it", async t => {
  const { session, client } = await attachedPage();
  const installed = deferred(), send = client.send.bind(client);
  t.after(() => session.detach());
  client.send = async (method, params = {}) => {
    const result = await send(method, params);
    if (method === "Debugger.setBreakpointByUrl") installed.resolve();
    return result;
  };
  const { collectionId } = (await callTool(session, "debugger_collect", { async: true, logpoints: [asyncProbe], waitMs: 30000 })).structuredContent;
  await installed.promise;
  client.failRingCleanupOnce = true;
  await callTool(session, "debugger_collect_cancel", { collectionId });
  const final = (await collectStatus(session, collectionId, 1000)).structuredContent;
  assert.equal(final.status, "cancelled");
  assert.deepEqual(final.cleanup, { complete: false, remainingLogpoints: [], remainingRings: ["lp1"] });
  assert.equal((await session.detach()).cleanupAcknowledged, true);
  assert.deepEqual(client.rings(), []);
});

test("detaching an installing collection reports uncertainty and prevents old receipts crossing attachment", async t => {
  const gate = deferred(), oldClient = new PageCdp(), newClient = new PageCdp();
  const clients = [oldClient, newClient];
  const session = new DebugSession({ discover: async () => [target], open: async () => clients.shift() });
  t.after(() => { gate.resolve(); return session.detach(); });
  await session.attach(endpoint, "t");
  const send = oldClient.send.bind(oldClient);
  oldClient.send = async (method, params = {}) => {
    const result = await send(method, params);
    if (method === "Debugger.setBreakpointByUrl") await gate.promise;
    return result;
  };
  const { collectionId } = (await callTool(session, "debugger_collect", { async: true, logpoints: [asyncProbe] })).structuredContent;
  const waiting = collectStatus(session, collectionId, 1000);
  const detach = await callTool(session, "debugger_detach");
  assert.equal(detach.structuredContent.cleanupAcknowledged, false);
  assert.deepEqual(detach.structuredContent.cleanupErrors, ["Logpoint lp1 installation was not acknowledged before detach"]);
  const lost = (await waiting).structuredContent;
  assert.equal(lost.status, "detached");
  assert.equal(lost.cleanup.complete, false);
  assert.deepEqual(oldClient.rings(), [], "detach cleaned the pre-registered ring key");
  await session.attach(endpoint, "t");
  gate.resolve();
  assert.equal((await collectStatus(session, collectionId)).isError, true);
  const next = (await callTool(session, "debugger_collect", { async: true, logpoints: [asyncProbe], waitMs: 50 })).structuredContent;
  assert.equal((await collectStatus(session, next.collectionId, 1000)).structuredContent.cleanup.complete, true);
});

test("async collection retains only the eight most recent receipts", async t => {
  const { session } = await attachedPage();
  t.after(() => session.detach());
  const ids = [];
  for (let i = 0; i < 9; i++) {
    const args = { async: true, logpoints: [], trigger: "42", waitMs: 100 };
    const start = await callTool(session, "debugger_collect", args);
    const { collectionId } = start.structuredContent;
    assert.equal((await collectStatus(session, collectionId, 1000)).structuredContent.status, "done");
    ids.push(collectionId);
  }
  assert.equal((await collectStatus(session, ids[0])).isError, true);
  assert.equal((await collectStatus(session, ids[1])).structuredContent.status, "done");
});

test("an oversized collection retains all Unicode values before removing its rings", async t => {
  const { session, client } = await attachedPage();
  const dir = "artifacts/agent-output";
  const previous = new Set(existsSync(dir) ? readdirSync(dir) : []);
  let artifact;
  t.after(async () => {
    await session.detach();
    if (artifact) rmSync(artifact, { force: true });
  });
  const send = client.send.bind(client);
  const value = "🧪".repeat(80);
  client.send = async (method, params = {}) => {
    if (method === "Runtime.evaluate" && params.expression.includes("L.items.slice")) {
      const items = Array.from({ length: 100 }, (_, i) => ({ i: i + 1, v: value }));
      const rings = Object.fromEntries([...session.logpoints.keys()].map(id => [id, { hits: 100, retained: 100, items }]));
      return { result: { value: rings } };
    }
    if (method === "Debugger.removeBreakpoint" && !artifact) {
      const name = readdirSync(dir).find(file => file.startsWith("debugger-collect-") && !previous.has(file));
      assert.ok(name, "an artifact exists before the first ring is removed");
      artifact = `${dir}/${name}`;
    }
    return send(method, params);
  };
  const logpoints = Array.from({ length: 6 }, (_, index) => ({ url: "http://127.0.0.1:3456/app.js", line: index + 1, expression: "1" }));
  const result = await callTool(session, "debugger_collect", { logpoints, waitMs: 50, limit: 100 });
  assert.equal(result.isError, false);
  const body = result.structuredContent;
  assert.equal(body.truncated, true);
  assert.equal(body.artifact.path, artifact);
  assert.equal(body.removed.length, logpoints.length);
  assert.equal(client.rings().length, 0);
  assert.ok(body.logpoints.every(row => row.values.length === 0 && row.valuesInArtifact === 100));
  const retained = JSON.parse(readFileSync(artifact, "utf8"));
  assert.equal(retained.logpoints.length, logpoints.length);
  for (const row of retained.logpoints) assert.deepEqual(row.values, Array(100).fill(value));
  assert.ok(readOutputArtifact({ artifact, limit: 128 }).nextOffset > 0);
});

test("removing hit logpoints deletes each page ring and bounds repeated set/remove ownership", async () => {
  const { session, client } = await attachedPage();
  for (let i = 0; i < 25; i++) {
    const logpoint = await session.setLogpoint({ url: "http://127.0.0.1:3456/app.js", line: i + 1, expression: String(i), maxHits: 2 });
    assert.deepEqual(client.rings(), [logpointRingKey(session.generation, logpoint.id)], "condition fixture records a hit");
    await session.removeBreakpoint(logpoint.breakpointId);
    assert.deepEqual(client.rings(), [], "removal deletes the page-side ring");
    assert.equal(session.logpoints.size, 0);
    assert.equal(session.logpointRings.size, 0);
  }
  await session.detach();
  assert.equal(vm.runInContext("globalThis.__apexDbgLog", client.context), undefined);
});

test("detach retries an owned ring whose per-logpoint cleanup failed", async () => {
  const { session, client } = await attachedPage();
  const logpoint = await session.setLogpoint({ url: "http://127.0.0.1:3456/app.js", line: 1, expression: "42" });
  vm.runInContext("globalThis.__apexDbgLog.foreign={n:1,items:[]}", client.context);
  client.failRingCleanupOnce = true;
  await session.removeBreakpoint(logpoint.breakpointId);
  assert.deepEqual(client.rings().sort(), ["foreign", logpointRingKey(session.generation, logpoint.id)].sort());
  assert.equal(session.logpoints.size, 0, "removed breakpoint is no longer exposed as active");
  assert.equal(session.logpointRings.size, 1, "failed cleanup remains owned for detach retry");
  const detached = await session.detach();
  assert.deepEqual(detached.cleanupErrors, []);
  assert.deepEqual(client.rings(), ["foreign"], "detach preserves rings not owned by this session");
  assert.equal(session.logpointRings.size, 0);
});

test("detach drops the previous target's operations (B10)", async () => {
  const session = new DebugSession({ discover: async () => [target], open: async () => new FakeCdp() });
  await session.attach(endpoint, "t");
  session.operations.set(1, { id: 1, status: "completed" });
  assert.equal(session.state().operations.length, 1);
  await session.detach();
  assert.equal(session.state().operations.length, 0, "stale operations survived detach");
  assert.deepEqual(session.operations.size, 0);
});

test("debugger_state selects one retained operation result without rerunning it", async t => {
  const { session, client } = await attachedPage();
  t.after(() => session.detach());
  const first = session.run("10 + 20"); await turn();
  const latest = session.run("5 + 6"); await turn();

  const usual = (await callTool(session, "debugger_state")).structuredContent.operations;
  assert.equal(usual[0].id, first.operationId);
  assert.equal(usual[0].result, undefined);
  assert.equal(usual[1].result.result.value, 11);
  const selected = await callTool(session, "debugger_state", { operationId: first.operationId });
  assert.equal(selected.isError, false);
  const rows = selected.structuredContent.operations;
  assert.equal(rows[0].result.result.value, 30);
  assert.equal(rows[1].id, latest.operationId);
  assert.equal(rows[1].result, undefined);
  assert.equal(client.calls.filter(c => c.params.expression === "10 + 20").length, 1);
});

test("debugger_state rejects unknown, expired, and invalid operation IDs", async t => {
  const { session } = await attachedPage();
  t.after(() => session.detach());
  const expired = session.run("1").operationId; await turn();
  const unknown = await callTool(session, "debugger_state", { operationId: expired + 100 });
  assert.equal(unknown.isError, true);
  assert.equal(unknown.structuredContent.operations, undefined);
  for (let i = 0; i < 10; i++) { session.run("2"); await turn(); }
  const stale = await callTool(session, "debugger_state", { operationId: expired });
  assert.equal(stale.isError, true);
  const state = await callTool(session, "debugger_state");
  assert.deepEqual(state.structuredContent.operations.map(row => row.id), Array.from({ length: 10 }, (_, i) => expired + i + 1));
  const invalid = await callTool(session, "debugger_state", { operationId: 0 });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.structuredContent.operations, undefined);
});

test("debugger_wait separates its deadline from a retained operation's result", async t => {
  const client = new FakeCdp(), evaluation = deferred();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  const send = client.send.bind(client);
  client.send = (method, params) => method === "Runtime.evaluate" && params.expression === "pending()" ? evaluation.promise : send(method, params);
  const { operationId } = session.run("pending()");
  const priorCalls = client.calls.length;
  const expired = await callTool(session, "debugger_wait", { operationId, timeoutMs: 5 });
  assert.equal(expired.structuredContent.outcome, "wait-expired");
  assert.equal(expired.structuredContent.operation.status, "pending");
  assert.equal(expired.structuredContent.operation.timedOut, undefined);
  assert.equal(client.calls.length, priorCalls);
  assert.equal(session.operationWaiters.size, 0);
  const waiting = callTool(session, "debugger_wait", { operationId, timeoutMs: 10000 });
  evaluation.resolve({ result: { type: "number", value: 42 } });
  const settled = (await waiting).structuredContent;
  assert.equal(settled.outcome, "settled");
  assert.equal(settled.operation.result.result.value, 42);
  assert.equal(session.operationWaiters.size, 0);
  const immediate = (await callTool(session, "debugger_wait", { operationId, timeoutMs: 0 })).structuredContent;
  assert.deepEqual(immediate, settled);
  assert.equal((await callTool(session, "debugger_wait", { operationId, timeoutMs: 10001 })).isError, true);
  assert.equal((await callTool(session, "debugger_wait", { operationId: operationId + 1 })).isError, true);
});

test("debugger_wait ends when detach begins and cannot follow a replacement attachment", async t => {
  const cleanup = deferred(), evaluation = deferred();
  const first = new DelayedCleanupCdp(cleanup), second = new FakeCdp();
  const clients = [first, second];
  const session = new DebugSession({ discover: async () => [target], open: async () => clients.shift() });
  t.after(() => { cleanup.resolve({}); evaluation.resolve({}); return session.detach(); });
  await session.attach(endpoint, "t");
  const send = first.send.bind(first);
  first.send = (method, params) => method === "Runtime.evaluate" && params?.expression === "original()" ? evaluation.promise : send(method, params);
  const { operationId } = session.run("original()");
  const waiting = callTool(session, "debugger_wait", { operationId, until: "pause", timeoutMs: 10000 });
  const detaching = callTool(session, "debugger_detach");
  assert.deepEqual((await waiting).structuredContent, { operationId, outcome: "detached" });
  assert.equal(session.operationWaiters.size, 0);
  cleanup.resolve({});
  assert.equal((await detaching).structuredContent.cleanupAcknowledged, true);
  await session.attach(endpoint, "t");
  const sendReplacement = second.send.bind(second);
  second.send = (method, params) => method === "Runtime.evaluate" && params?.expression === "replacement()"
    ? Promise.resolve({ result: { type: "number", value: 2 } }) : sendReplacement(method, params);
  const replacement = session.run("replacement()");
  evaluation.resolve({ result: { type: "number", value: 1 } });
  assert.equal((await callTool(session, "debugger_wait", { operationId })).isError, true);
  const next = (await callTool(session, "debugger_wait", { operationId: replacement.operationId })).structuredContent;
  assert.equal(next.operation.id, replacement.operationId);
  assert.equal(next.outcome, "settled");
  assert.equal(next.operation.result.result.value, 2);
});

test("debugger_wait sees abandonment, context resets, and unexpected target loss", async t => {
  const client = new FakeCdp(), evaluation = deferred();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => { evaluation.resolve({}); return session.detach(); });
  await session.attach(endpoint, "t");
  const send = client.send.bind(client);
  client.send = (method, params) => method === "Runtime.evaluate" && params.expression.startsWith("held") ? evaluation.promise : send(method, params);
  const first = session.run("heldFirst()");
  const firstWait = callTool(session, "debugger_wait", { operationId: first.operationId });
  const second = session.run("heldSecond()");
  const abandoned = (await firstWait).structuredContent;
  assert.equal(abandoned.outcome, "settled");
  assert.equal(abandoned.operation.status, "abandoned");
  const secondWait = callTool(session, "debugger_wait", { operationId: second.operationId });
  client.emit("Runtime.executionContextsCleared");
  const aborted = (await secondWait).structuredContent;
  assert.equal(aborted.outcome, "settled");
  assert.equal(aborted.operation.error, "aborted: context destroyed (page reload or navigation)");
  const third = session.run("heldThird()");
  const thirdWait = callTool(session, "debugger_wait", { operationId: third.operationId });
  client.close();
  assert.deepEqual((await thirdWait).structuredContent, { operationId: third.operationId, outcome: "detached" });
  assert.equal(session.operationWaiters.size, 0);
});

test("large operation values and exceptions remain retrievable after newer runs and bounded state eviction", async () => {
  const { session, client } = await attachedPage();
  const original = { result: { type: "string", value: "é\"".repeat(10000) },
    exceptionDetails: { text: "fixture exception", exception: { description: "stack".repeat(3000), objectId: "remote-error" } } };
  const artifacts = [];
  const send = client.send.bind(client);
  client.send = async (method, params = {}) => {
    if (method === "Runtime.evaluate" && params.expression === "once()") {
      client.calls.push({ method, params }); return original;
    }
    return send(method, params);
  };
  try {
    const { operationId } = session.run("once()"); await turn();
    const row = session.state(true).operations.at(-1);
    assert.equal(row.id, operationId); assert.equal(row.status, "exception");
    assert.equal(row.result.truncated, true);
    const artifact = row.result.artifact.path; artifacts.push(artifact);
    assert.deepEqual(JSON.parse(readFileSync(artifact, "utf8")), original);
    assert.equal(statSync(artifact).mode & 0o777, 0o600);
    const page = readOutputArtifact({ artifact, limit: 80 });
    assert.ok(JSON.stringify(page).length < 2000);
    assert.equal(client.calls.filter(c => c.method === "Runtime.evaluate" && c.params.expression === "once()").length, 1);
    assert.equal(client.calls.filter(c => c.method === "Runtime.releaseObjectGroup" && c.params.objectGroup.endsWith(`:run:${operationId}`)).length, 1);
    session.run("1"); await turn();
    assert.equal(session.state(true).operations[0].artifact.path, artifact);
    for (let i = 0; i < 11; i++) { session.run("1"); await turn(); }
    assert.equal(session.operations.size, 10);
    assert.ok(JSON.stringify(session.state(true)).length < 6000);
    assert.deepEqual(JSON.parse(readFileSync(artifact, "utf8")), original, "eviction does not destroy the retained original");
    assert.equal(client.calls.filter(c => c.method === "Runtime.evaluate" && c.params.expression === "once()").length, 1);
  } finally {
    await session.detach();
    for (const artifact of artifacts) rmSync(artifact, { force: true });
  }
});

test("oversized exception logs survive a storage failure during clear or stop", async t => {
  const { session, client } = await attachedPage();
  t.after(() => session.detach());
  const entries = Array.from({ length: 300 }, (_, i) => ({ message: "é\"".repeat(600), n: i + 1 }));
  for (const action of ["clear", "stop"]) {
    const start = await callTool(session, "debugger_exception_log", { action: "start", max: 300 });
    assert.equal(start.isError, false);
    Object.assign(session.exceptionLog, { total: entries.length, entries: [...entries] });
    const stops = () => client.calls.filter(c => c.method === "Debugger.setPauseOnExceptions" && c.params.state === "none").length;
    const before = stops();
    const write = fs.writeFileSync;
    const deny = t.mock.method(fs, "writeFileSync", (file, ...args) => {
      if (typeof file === "string" && file.includes("/debugger-exception-log-")) throw Error("could not save fixture");
      return write(file, ...args);
    });
    const failed = await callTool(session, "debugger_exception_log", { action });
    deny.mock.restore();
    assert.equal(failed.isError, true);
    assert.deepEqual(session.exceptionLog.entries, entries);
    if (action === "stop") {
      const rejectedStart = await callTool(session, "debugger_exception_log", { action: "start" });
      assert.equal(rejectedStart.isError, true);
      assert.deepEqual(session.exceptionLog.entries, entries);
    }

    const retried = await callTool(session, "debugger_exception_log", { action });
    assert.equal(retried.isError, false, retried.content[0].text);
    const receipt = retried.structuredContent;
    assert.equal(receipt.retained, entries.length);
    assert.equal(receipt[action === "clear" ? "cleared" : "stopped"], true);
    assert.equal(receipt.active, action === "clear");
    const artifact = receipt.artifact.path;
    t.after(() => rmSync(artifact, { force: true }));
    assert.deepEqual(JSON.parse(readFileSync(artifact, "utf8")).entries, entries);
    assert.equal(stops() - before, action === "stop" ? 1 : 0);
    assert.deepEqual(session.exceptionLog?.entries, action === "clear" ? [] : undefined);
  }
});

test("shutdown signal handlers log a rejecting detach and exit without unhandledRejection", async t => {
  const unhandled = [];
  const onRejection = reason => unhandled.push(reason);
  process.on("unhandledRejection", onRejection);
  t.after(() => process.off("unhandledRejection", onRejection));
  const stderr = [];
  const exit = t.mock.method(process, "exit", () => {});
  const write = t.mock.method(process.stderr, "write", chunk => { stderr.push(String(chunk)); return true; });
  const { bindShutdownSignals } = await import("../../tools/mcp/js-debugger-mcp.mjs");
  bindShutdownSignals(async () => { throw Error("detach cleanup failed"); });
  const termHandler = process.listeners("SIGTERM").at(-1);
  const intHandler = process.listeners("SIGINT").at(-1);
  t.after(() => {
    process.off("SIGTERM", termHandler);
    process.off("SIGINT", intHandler);
    exit.mock.restore();
    write.mock.restore();
    process.exitCode = 0;
  });
  termHandler();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(unhandled.length, 0);
  assert.equal(exit.mock.calls.at(-1)?.arguments[0], 1);
  assert.match(stderr.join(""), /detach cleanup failed/);
});

test("leaving loopback after attach blocks commands via navigation events (#15056)", async t => {
  const client = new FakeCdp();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  client.emit("Page.frameNavigated", { frame: { url: "http://127.0.0.1:3456/index.html?backend=three" } });
  assert.equal(session.state().blocked, undefined);
  assert.match(session.target.url, /backend=three/);
  client.emit("Page.frameNavigated", { frame: { url: "https://brycejmurrin.github.io/f1-game/" } });
  const blocked = session.state();
  assert.match(blocked.blocked, /left loopback/);
  assert.match(blocked.target.url, /github\.io/);
  const run = await callTool(session, "debugger_run", { expression: "location.href" });
  assert.equal(run.isError, true);
  assert.match(run.structuredContent.error, /left loopback/);
  assert.equal(client.calls.filter(c => c.method === "Runtime.evaluate" && c.params?.expression === "location.href").length, 0);
});

test("listTargets prefers shared debug chrome over the last Node inspector endpoint (#15056)", async () => {
  const s = new DebugSession({
    discover: async ep => ep === "http://127.0.0.1:9222" ? [target] : [],
    sharedEndpoint: () => "http://127.0.0.1:9222",
  });
  s.lastEndpoint = "http://127.0.0.1:9339";
  const listed = await s.listTargets();
  assert.equal(listed.endpoint, "http://127.0.0.1:9222");
  assert.equal(listed.targets[0].id, "t");
});

test("resume without pauseToken uses the current pause (#15056)", async t => {
  const client = new FakeCdp();
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => session.detach());
  await session.attach(endpoint, "t");
  client.emit("Debugger.paused", { reason: "other", callFrames: [frame] });
  const resumed = await callTool(session, "debugger_control", { action: "resume" });
  assert.equal(resumed.isError, false);
  assert.equal(client.calls.some(c => c.method === "Debugger.resume"), true);
});

test("a cancelled run that never settles eventually frees run capacity (#15056)", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const socket = new MemorySocket(), client = new Cdp(socket);
  const session = new DebugSession({ discover: async () => [target], open: async () => client });
  t.after(() => { t.mock.timers.reset(); return session.detach(); });
  await session.attach(endpoint, "t");
  socket.hold = req => req.method === "Runtime.evaluate" && req.params?.expression?.includes("hang()");
  const started = (await callTool(session, "debugger_run", { expression: "(async()=>hang())()", awaitPromise: true })).structuredContent;
  assert.equal(session.state().runCapacity.inUse, 1);
  assert.equal((await callTool(session, "debugger_control", { action: "cancel" })).isError, false);
  assert.equal(session.state().operations.find(op => op.id === started.operationId).cancelRequested, true);
  t.mock.timers.tick(5000);
  await turn();
  assert.equal(session.state().runCapacity.inUse, 0);
  assert.equal(session.state().operations.find(op => op.id === started.operationId).status, "cancelled");
});

test("attach does not warn about a registered debugger whose pid is a zombie (#4481)", { skip: !existsSync("/proc/self/stat") && "needs /proc" }, async () => {
  // A python parent forks a child that exits at once and never wait()s: the child stays a zombie, which kill(pid, 0) still reports alive.
  const parent = spawn("python3", ["-I", "-c", "import os,sys,time\npid=os.fork()\nif pid==0: os._exit(0)\nprint(pid,flush=True)\ntime.sleep(30)"], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    const zpid = Number(await new Promise(res => parent.stdout.once("data", d => res(String(d).trim()))));
    await new Promise(r => setTimeout(r, 200));
    assert.equal(readFileSync(`/proc/${zpid}/stat`, "utf8").split(") ").pop()[0], "Z");
    const c = new FakeCdp();
    c.send = async function (method, params) { this.calls.push({ method, params }); return method === "Runtime.evaluate" && params.expression.includes("__apexDbgClients") ? { result: { value: [{ gen: "z", pid: zpid }] } } : {}; };
    const s = new DebugSession({ discover: async () => [{ type: "page", id: "t", url: "about:blank", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" }], open: async () => c });
    const st = await s.attach("http://127.0.0.1:9222", "t");
    assert.equal(st.warning, undefined);
    await s.detach();
  } finally { parent.kill("SIGKILL"); }
});
