// No browser: real session/trace routes with documented CDP RemoteObject fixtures.
// https://chromedevtools.github.io/devtools-protocol/tot/Runtime/#type-RemoteObject
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import vm from "node:vm";
import { DebugSession } from "../../tools/mcp/js-debugger-session.mjs";
import { callTool } from "../../tools/mcp/js-debugger-mcp.mjs";
import { hitchWindowsFromCpuProfile, hitchSamplerExpression } from "../../tools/mcp/js-debugger-trace.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

class FakeCdp extends EventEmitter {
  closed = false;
  calls = [];
  listenerTypes = [];
  async send(method, params) {
    this.calls.push({ method, params });
    if (method === "Runtime.evaluate") return { result: { type: "object", objectId: "window" } };
    if (method === "DOMDebugger.getEventListeners") return { listeners: this.listenerTypes.map(type => ({ type })) };
    return {};
  }
  close() { this.closed = true; this.emit("disconnect", Error("fixture closed")); }
}
async function attached(t) {
  const cdp = new FakeCdp();
  const session = new DebugSession({
    discover: async () => [{ id: "fixture", type: "page", url: "about:blank",
      webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/fixture" }],
    open: async () => cdp,
  });
  await session.attach("http://127.0.0.1:9222", "fixture");
  t.after(() => session.detach());
  return { session, cdp };
}
const throwRemote = (cdp, data) => cdp.emit("Debugger.paused", { reason: "exception", data, callFrames: [] });
async function tool(session, name, args) {
  const result = await callTool(session, name, args);
  assert.equal(result.isError, false, result.content[0].text);
  // Verify dictionaries retain their keys across the actual MCP JSON representation.
  return JSON.parse(result.content[0].text);
}

test("exception counts accept inherited object names before and after clear/restart", async t => {
  const { session, cdp } = await attached(t);
  for (const action of ["start", "clear", "start"]) {
    await tool(session, "debugger_exception_log", { action });
    for (const value of ["constructor", "toString", "__proto__", "__proto__"])
      throwRemote(cdp, { type: "string", value });
    const result = await tool(session, "debugger_exception_log", { action: "read" });
    assert.equal(result.total, 4);
    assert.deepEqual(result.counts, JSON.parse('{"constructor":1,"toString":1,"__proto__":2}'));
    assert.equal(session.pause, null);
  }
  assert.equal(cdp.calls.filter(c => c.method === "Debugger.resume").length, 12);
});

test("exception log preserves primitive throws and CDP unserializable values", async t => {
  const { session, cdp } = await attached(t);
  await tool(session, "debugger_exception_log", { action: "start" });
  const cases = [
    ["0", { type: "number", value: 0 }, "0"],
    ["false", { type: "boolean", value: false }, "false"],
    ["null", { type: "object", subtype: "null", value: null }, "null"],
    ["undefined", { type: "undefined" }, "undefined"],
    ["NaN", { type: "number", unserializableValue: "NaN" }, "NaN"],
    ["-0", { type: "number", unserializableValue: "-0" }, "-0"],
    ["Infinity", { type: "number", unserializableValue: "Infinity" }, "Infinity"],
    ["-Infinity", { type: "number", unserializableValue: "-Infinity" }, "-Infinity"],
    ["12n", { type: "bigint", unserializableValue: "12n" }, "12n"],
    ['""', { type: "string", value: "" }, ""],
  ];
  for (const [source, remote] of cases) {
    // Each fixture represents a value that real JavaScript can throw, including falsy values.
    assert.equal(vm.runInNewContext(`try { throw (${source}); } catch (value) { typeof value; }`), remote.type);
    throwRemote(cdp, remote);
  }
  const result = await tool(session, "debugger_exception_log", { action: "read" });
  assert.deepEqual(result.entries.map(e => e.message), cases.map(c => c[2]));
  for (const [, , message] of cases) assert.equal(result.counts[message], 1);
});

test("exception log keeps bounded first-line descriptions and per-message counts", async t => {
  const { session, cdp } = await attached(t);
  await tool(session, "debugger_exception_log", { action: "start", max: 1 });
  throwRemote(cdp, { type: "object", subtype: "error", description: "Error: boom\n    at fixture" });
  throwRemote(cdp, { type: "string", value: "x".repeat(400) });
  const result = await tool(session, "debugger_exception_log", { action: "read" });
  assert.equal(result.total, 2);
  assert.equal(result.retained, 1);
  assert.equal(result.counts["Error: boom"], 1);
  assert.equal(result.entries[0].message, "x".repeat(300));
});

test("exception logging keeps auto-resuming after a failed stop and retries CDP", async t => {
  const { session, cdp } = await attached(t);
  const send = cdp.send.bind(cdp);
  let stopAttempts = 0, acknowledge;
  cdp.send = async (method, params) => {
    if (method === "Debugger.setPauseOnExceptions" && params.state === "none") {
      if (++stopAttempts === 1) throw Error("injected stop rejection");
      if (stopAttempts === 2) return new Promise(resolve => { acknowledge = resolve; });
    }
    return send(method, params);
  };
  await tool(session, "debugger_exception_log", { action: "start" });
  const refused = await callTool(session, "debugger_exception_log", { action: "stop" });
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.stopped, undefined);
  throwRemote(cdp, { type: "string", value: "after failed stop" });
  assert.equal(session.pause, null);
  assert.equal((await tool(session, "debugger_exception_log", { action: "read" })).total, 1);

  const stopping = callTool(session, "debugger_exception_log", { action: "stop" });
  assert.equal(stopAttempts, 2);
  throwRemote(cdp, { type: "string", value: "during retry" });
  assert.equal(session.pause, null);
  assert.equal(cdp.calls.filter(c => c.method === "Debugger.resume").length, 2);
  acknowledge({});
  const stopped = await stopping;
  assert.equal(stopped.isError, false);
  assert.equal(stopped.structuredContent.active, false);
  assert.equal(stopped.structuredContent.stopped, true);
  assert.deepEqual(stopped.structuredContent.entries.map(entry => entry.message), ["after failed stop", "during retry"]);
  assert.equal(session.exceptionLog, null);
});

test("failed exception logging starts restore the previous policy and history", async t => {
  const { session, cdp } = await attached(t);
  const send = cdp.send.bind(cdp);
  let rejectAll = true;
  cdp.send = async (method, params) => {
    if (method === "Debugger.setPauseOnExceptions" && params.state === "all" && rejectAll) throw Error("injected mode rejection");
    return send(method, params);
  };
  assert.equal((await callTool(session, "debugger_exception_log", { action: "start" })).isError, true);
  assert.equal((await callTool(session, "debugger_exception_log", { action: "read" })).isError, true);
  rejectAll = false;
  await tool(session, "debugger_exceptions", { state: "all" });
  throwRemote(cdp, { type: "string", value: "ordinary exception pause" });
  const state = await tool(session, "debugger_state");
  assert.equal(state.pause.exception.value, "ordinary exception pause");
  await tool(session, "debugger_control", { action: "resume", pauseToken: state.pause.token });

  await tool(session, "debugger_exception_log", { action: "start", state: "uncaught", max: 2 });
  throwRemote(cdp, { type: "string", value: "retained entry" });
  rejectAll = true;
  assert.equal((await callTool(session, "debugger_exception_log", { action: "start", max: 10 })).isError, true);
  const log = await tool(session, "debugger_exception_log", { action: "read" });
  assert.equal(log.state, "uncaught");
  assert.deepEqual(log.entries.map(row => row.message), ["retained entry"]);
});

test("automatic exception resume cannot publish a pause after an authoritative resume or newer pause", async t => {
  const { session, cdp } = await attached(t);
  const send = cdp.send.bind(cdp);
  let resume;
  cdp.send = async (method, params) => {
    if (method === "Debugger.resume" && resume) {
      const { promise } = resume;
      return promise;
    }
    return send(method, params);
  };
  await tool(session, "debugger_exception_log", { action: "start" });
  resume = Promise.withResolvers();
  throwRemote(cdp, { type: "string", value: "obsolete exception" });
  cdp.emit("Debugger.resumed");
  resume.reject(Error("late failure after resume"));
  assert.equal((await tool(session, "debugger_state")).paused, false);

  resume = Promise.withResolvers();
  throwRemote(cdp, { type: "string", value: "older exception" });
  cdp.emit("Debugger.paused", { reason: "other", callFrames: [] });
  const token = (await tool(session, "debugger_state")).pause.token;
  resume.reject(Error("late failure after newer pause"));
  const state = await tool(session, "debugger_state");
  assert.equal(state.pause.token, token);
  assert.equal(state.pause.reason, "other");
  assert.equal(state.pause.autoResumeError, undefined);
  assert.equal((await tool(session, "debugger_exception_log", { action: "read" })).total, 2);
  resume = null;
});

test("CDP explicitly reporting execution is running does not restore a logged exception pause", async t => {
  const { session, cdp } = await attached(t);
  const send = cdp.send.bind(cdp);
  cdp.send = async (method, params) => {
    if (method === "Debugger.resume") throw Error("Can only perform operation while paused.");
    return send(method, params);
  };
  await tool(session, "debugger_exception_log", { action: "start" });
  throwRemote(cdp, { type: "string", value: "already resumed" });
  const state = await tool(session, "debugger_state");
  assert.equal(state.paused, false);
  assert.equal(state.pause, null);
  assert.equal((await tool(session, "debugger_exception_log", { action: "read" })).total, 1);
});

test("listener counts include custom event types named after inherited object properties", async t => {
  const { session, cdp } = await attached(t);
  cdp.listenerTypes = ["constructor", "toString", "__proto__", "__proto__", "click"];
  const result = await tool(session, "debugger_listeners", {});
  assert.equal(result.total, 5);
  assert.deepEqual(result.byType, JSON.parse('{"constructor":1,"toString":1,"__proto__":2,"click":1}'));
  assert.ok(cdp.calls.some(c => c.method === "Runtime.releaseObjectGroup" && c.params.objectGroup === "apex-dbg-listeners"));
});

test("CPU hitch windows rank the whole profile: the worst stall is kept even after maxWindows earlier ones", () => {
  const deltas = [60, 61, 62, 63, 64, 500].map(ms => ms * 1000);
  const profile = { nodes: [{ id: 1, callFrame: { functionName: "tick", url: "http://127.0.0.1:3456/js/agent/apex.js" } }],
    samples: deltas.map(() => 1), timeDeltas: deltas };
  const { windows } = hitchWindowsFromCpuProfile(profile, { thresholdMs: 50, maxWindows: 3 });
  assert.deepEqual(windows.map(w => w.durationMs), [500, 64, 63]);
});

test("rAF hitch sampler keeps the worst windows when more hitches than the cap occur", async () => {
  // Frame gaps: four 60 ms hitches, then a 400 ms one; cap 2 must report 400 first.
  const times = []; let t = 0;
  for (const gap of [60, 60, 60, 60, 400]) times.push(t += gap);
  while (t <= 1000) times.push(t += 40);   // sub-threshold frames until the 1 s window closes
  const queue = [];
  const sandbox = { performance: { now: () => 0 }, requestAnimationFrame: fn => queue.push(fn) };
  const done = vm.runInNewContext(hitchSamplerExpression({ durationMs: 1000, thresholdMs: 50, maxWindows: 2 }), sandbox, { filename: absSrc("tools/mcp/js-debugger-trace.mjs") });
  for (const ft of times) { const fn = queue.shift(); if (fn) fn(ft); }
  const r = JSON.parse(JSON.stringify(await done));
  assert.deepEqual(r.windows.map(w => w.durationMs), [400, 60]);
  assert.equal(r.hitches, 5);
});

test("CPU hitch caps rank exact deltas before rounding and keep the earliest exact tie", () => {
  const profile = {
    nodes: ["early", "worst", "tied"].map((functionName, id) => ({ id: id + 1, callFrame: { functionName } })),
    samples: [1, 2, 3], timeDeltas: [60100, 60400, 60400],
  };
  const { windows, scannedSamples } = hitchWindowsFromCpuProfile(profile, { maxWindows: 1 });
  assert.equal(scannedSamples, 3);
  assert.deepEqual(windows.map(w => [w.functionName, w.startMs, w.durationMs]), [["worst", 60, 60]]);
});

test("rAF hitch caps rank raw frame gaps before rounding to tenths", async () => {
  const queue = [];
  const sandbox = { performance: { now: () => 0 }, requestAnimationFrame: fn => queue.push(fn) };
  const done = vm.runInNewContext(hitchSamplerExpression({ durationMs: 100, maxWindows: 1 }), sandbox, { filename: absSrc("tools/mcp/js-debugger-trace.mjs") });
  queue.shift()(60.01);
  queue.shift()(120.05);
  const result = await done;
  assert.equal(result.hitches, 2);
  assert.equal(result.windows[0].t, 120);
  assert.equal(result.windows[0].durationMs, 60);
});

test("CPU hitch cap ranks raw sample gaps before rounding for display", () => {
  const nodes = ["early", "late"].map((functionName, id) => ({ id, callFrame: { functionName } }));
  const profile = { nodes, samples: [0, 1], timeDeltas: [60010, 60040] };
  const { windows } = hitchWindowsFromCpuProfile(profile, { maxWindows: 1 });
  assert.deepEqual(windows.map(w => [w.functionName, w.startMs, w.durationMs]), [["late", 60, 60]]);
});

test("rAF hitch cap ranks raw frame gaps before rounding for display", async () => {
  let tick;
  const sandbox = { performance: { now: () => 0 }, requestAnimationFrame: fn => { tick = fn; } };
  const done = vm.runInNewContext(hitchSamplerExpression({ durationMs: 100, maxWindows: 1 }), sandbox,
    { filename: absSrc("tools/mcp/js-debugger-trace.mjs") });
  tick(60.01);
  tick(120.05);
  const result = await done;
  assert.equal(result.hitches, 2);
  assert.deepEqual([result.windows[0].t, result.windows[0].durationMs], [120, 60]);
});
