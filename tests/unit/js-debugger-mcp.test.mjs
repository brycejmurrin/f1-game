// No browser: protocol/transport fixtures preserve CDP event and response ordering.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, unlinkSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { createContext, runInContext } from "node:vm";
import { ARTIFACT_TTL_MS, readOutputArtifact, readOutputCollection } from "../../tools/agent/output.mjs";
import { ROOT } from "../helpers/root.mjs";
import { localUrl } from "../../tools/mcp/js-debugger-cdp.mjs";
import { DebugSession } from "../../tools/mcp/js-debugger-session.mjs";
import { callTool, TOOLS, validate } from "../../tools/mcp/js-debugger-mcp.mjs";
import {
  logpointRingKey, summarizeCpuProfile, hitchWindowsFromCpuProfile, summarizeHeapSample, shortUrl,
} from "../../tools/mcp/js-debugger-trace.mjs";
import http from "node:http";
import { debuggerRequest } from "../../tools/mcp/js-debugger-http.mjs";
import { FakeCdp, frame, paused, attached } from "../helpers/js-debugger-rig.mjs";

/** Minimal V8 CPU profile: one hot sample with an 80 ms timeDelta (hitch). */
function fixtureCpuProfile() {
  return {
    startTime: 0, endTime: 100000,
    nodes: [
      { id: 1, callFrame: { functionName: "(root)", url: "", lineNumber: -1, columnNumber: -1 }, children: [2] },
      { id: 2, callFrame: { functionName: "tick", url: "http://127.0.0.1:3456/js/game.js?v=dev", lineNumber: 9, columnNumber: 0 }, children: [] },
    ],
    samples: [2, 2, 2],
    timeDeltas: [1000, 80000, 2000],
  };
}

test("loopback validation refuses remote/rebinding/credentials and wrong protocols", () => {
  for (const u of ["http://example.com", "http://127.0.0.1.evil.test", "http://user@localhost", "https://localhost", "http://localhost/?secret=1"]) assert.throws(() => localUrl(u));
  for (const u of ["http://127.0.0.1:9222", "http://localhost:9222", "http://[::1]:9222"]) assert.equal(localUrl(u).protocol, "http:");
});
test("an unknown enum value names the valid values", async () => {
  const s = new DebugSession();
  const control = await callTool(s, "debugger_control", { action: "unknown" });
  assert.equal(control.isError, true);
  assert.equal(control.structuredContent.error, "Invalid action; valid: pause, resume, over, into, out, cancel");
  const exceptions = await callTool(s, "debugger_exceptions", { state: "sometimes" });
  assert.equal(exceptions.structuredContent.error, "Invalid state; valid: none, uncaught, all");
  const wait = await callTool(s, "debugger_wait", { operationId: 1, until: "unknown" });
  assert.equal(wait.structuredContent.error, "Invalid until; valid: settled, pause");
});
test("debugger_source and debugger_node_test reject {} at the schema before attach or nodeTest", () => {
  for (const name of ["debugger_source", "debugger_node_test"]) {
    const tool = TOOLS.find(t => t.name === name);
    assert.throws(() => validate(tool, {}), /Missing argument:/);
  }
});
test("tools expose actual debugger operations; malformed arguments fail before attachment", async () => {
  assert.equal(TOOLS.length, 26);
  assert.equal(TOOLS.find(tool => tool.name === "debugger_wait")?.annotations.readOnlyHint, true);
  const s = new DebugSession();
  for (const [name, args] of [["debugger_breakpoint", { url: "x", line: 0 }], ["debugger_control", { action: "unknown" }],
    ["debugger_wait", { operationId: 1, until: "unknown" }],
    ["debugger_source", { scriptId: "s1", count: 201 }], ["debugger_state", { surprise: true }], ["debugger_evaluate", { pauseToken: "x", expression: "x", allowSideEffects: "true" }]]) {
    const r = await callTool(s, name, args); assert.equal(r.isError, true); assert.doesNotMatch(r.content[0].text, /Attach a target/);
  }
});
test("incident bundles the latest exception, local page state and bounded screenshot", async () => {
  const { s, c } = await attached();
  await s.exceptionLogControl({ action: "start" });
  c.emit("Debugger.paused", { reason: "exception", data: { description: "boom", uncaught: true }, callFrames: [frame] });
  c.reply = async (method, params) => method === "Runtime.evaluate"
    ? { result: { value: params.expression === "location.href" ? "about:blank" : { available: true, info: { track: "monza" } } } }
    : method === "Page.captureScreenshot" ? { data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64") } : {};
  const result = await callTool(s, "debugger_incident", {});
  assert.equal(result.isError, false);
  assert.equal(result.structuredContent.exception.message, "boom");
  assert.equal(result.structuredContent.scene.info.track, "monza");
  assert.deepEqual(readFileSync(result.structuredContent.screenshot), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  assert.equal(result.content.filter(x => x.type === "resource_link").length, 2);
  assert.equal(c.calls.find(x => x.method === "Page.captureScreenshot").params.captureBeyondViewport, false);
  unlinkSync(result.structuredContent.screenshot); unlinkSync(result.structuredContent.report);
  paused(c);
  const refused = await callTool(s, "debugger_incident", {});
  assert.equal(refused.isError, true);
  assert.match(refused.structuredContent.error, /Resume before/);
  await s.detach();
});
test("incident can save a replay seed with build and exception source for the existing Explorer", async t => {
  const { s, c } = await attached();
  t.after(() => s.detach());
  await s.exceptionLogControl({ action: "start" });
  c.emit("Debugger.paused", { reason: "exception", data: { description: "boom", uncaught: true },
    callFrames: [{ ...frame, url: `${frame.url}?version=1` }] });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const seed = { v: 1, build: "local-test", track: "bahrain", tod: "dusk", wx: "wet", teamIdx: 0, teamId: "ferrari", halo: true,
    cam: { mode: "cockpit", tune: { height: 0, dist: 0, side: 0, pitch: 0, yaw: 0, fov: 0, cornerLead: 0.54, cornerHang: 1 } },
    cars: [{ i: 0, me: true, team: "ferrari", s: 8, x: 0, prog: 0.1, speed: 32 }] };
  let seedReads = 0;
  const getSeed = () => {
    seedReads++;
    return { ...seed, extra: "omit", cam: { ...seed.cam, tune: { ...seed.cam.tune, extra: "omit" } },
      cars: [{ ...seed.cars[0], extra: "omit" }] };
  };
  const scope = createContext({ location: { href: "http://127.0.0.1:3456/?session=discarded" },
    document: { querySelector: () => ({ content: "local-test" }) },
    __apex: { info: () => ({ state: "race", track: "bahrain" }), repro: getSeed } });
  c.reply = async (method, params) => {
    if (method === "Runtime.evaluate") return { result: { value: runInContext(params.expression, scope) } };
    if (method === "Page.captureScreenshot") return { data: jpeg.toString("base64") };
    return {};
  };
  const result = await callTool(s, "debugger_incident", { includeRepro: true });
  assert.equal(result.isError, false, result.content[0].text);
  const body = result.structuredContent;
  t.after(() => { unlinkSync(body.screenshot); unlinkSync(body.report); });
  const report = JSON.parse(readFileSync(body.report, "utf8"));
  assert.equal(seedReads, 1);
  assert.equal(c.calls.filter(call => call.method === "Page.captureScreenshot").length, 1);
  assert.equal(report.target.url, "http://127.0.0.1:3456/");
  assert.deepEqual(report.repro, seed);
  assert.equal(body.repro, undefined);
  assert.deepEqual(body.replay, report.replay);
  assert.equal(body.replay.available, true);
  assert.equal(body.replay.build, "local-test");
  assert.deepEqual(body.replay.exceptionSource, { url: frame.url, scriptId: "s1", line: 4, column: 3 });
  const out = path.join(path.dirname(body.report), path.basename(body.report, ".json") + "-replay");
  assert.equal(body.replay.argv[0], process.execPath);
  assert.equal(path.basename(body.replay.argv[1]), "explorer.mjs");
  assert.deepEqual(body.replay.argv.slice(2), ["scene", "--repro", body.report, "--scene-views", "original", "--out", out]);
  assert.equal(existsSync(out), false, "incident capture prepares a replay without launching one");
  assert.equal(body.note, "Screenshot and state were collected after the exception; this is not the exact failing frame.");
});
test("unavailable, invalid, or failed replay seeds preserve the incident report", async t => {
  const { s, c } = await attached();
  t.after(() => s.detach());
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64");
  let seed;
  const scope = createContext({ location: { href: "about:blank" }, document: { querySelector: () => ({ content: "current-build" }) },
    __apex: { info: () => ({ state: "race" }), repro: () => { if (seed === "timeout") throw Error("seed timed out"); return seed; } } });
  c.reply = async (method, params) => {
    if (method === "Page.captureScreenshot") return { data: jpeg };
    if (method === "Runtime.evaluate") return { result: { value: runInContext(params.expression, scope) } };
    return {};
  };
  for (const [candidate, reason] of [[null, "scene-unavailable"], [{ v: 1, cars: new Array(65) }, "invalid-scene-seed"],
    ["timeout", "scene-read-failed"]]) {
    seed = candidate;
    const result = await callTool(s, "debugger_incident", { includeRepro: true });
    assert.equal(result.isError, false, result.content[0].text);
    const body = result.structuredContent;
    t.after(() => { unlinkSync(body.screenshot); unlinkSync(body.report); });
    const report = JSON.parse(readFileSync(body.report, "utf8"));
    assert.equal(report.repro, undefined);
    assert.equal(body.replay.available, false);
    assert.equal(body.replay.reason, reason);
    assert.equal(body.replay.argv, undefined);
    assert.equal(body.replay.build, candidate === "timeout" ? null : "current-build");
    assert.equal(existsSync(body.screenshot), true);
  }
});
test("incident refuses a page that navigated away from loopback after attachment", async () => {
  const { s, c } = await attached();
  c.reply = async method => method === "Runtime.evaluate"
    ? { result: { value: "https://example.com/private" } } : {};
  const result = await callTool(s, "debugger_incident", {});
  assert.equal(result.isError, true);
  assert.match(result.structuredContent.error, /loopback|127\.0\.0\.1|localhost/i);
  assert.equal(c.calls.some(x => x.method === "Page.captureScreenshot"), false);
  await s.detach();
});
test("pause generation invalidates frames and objects after resume and re-pause", async () => {
  const { s, c } = await attached(); paused(c);
  const first = s.pause.token; assert.equal(s.pause.frames[0].line, 4); assert.equal(s.pause.frames[0].column, 3);
  assert.ok(s.objects.has("locals1")); c.emit("Debugger.resumed");
  assert.equal(s.objects.size, 0); await assert.rejects(s.evaluate(first, 0, "x"), /Stale/);
  paused(c); assert.notEqual(s.pause.token, first);
  await assert.rejects(s.properties(first, "locals1", 0, 10), /Stale/);
});

test("exception pauses expose bounded thrown values and own their object handles until resume", async () => {
  const { s, c } = await attached();
  for (const reason of ["exception", "promiseRejection"]) {
    c.emit("Debugger.paused", { reason, data: { type: "object", subtype: "error", objectId: "thrown1", description: "Error: fixture", uncaught: true }, callFrames: [frame] });
    const state = (await callTool(s, "debugger_state")).structuredContent;
    assert.equal(state.pause.exception.description, "Error: fixture");
    assert.equal(state.pause.exception.uncaught, true);
    const token = state.pause.token;
    assert.equal((await callTool(s, "debugger_properties", { pauseToken: token, objectId: "thrown1" })).isError, false);
    c.emit("Debugger.resumed");
    assert.equal(s.objects.has("thrown1"), false);
    assert.equal((await callTool(s, "debugger_properties", { pauseToken: token, objectId: "thrown1" })).isError, true);
  }
  c.emit("Debugger.paused", { reason: "exception", data: { type: "string", value: "x".repeat(200000), description: "x".repeat(200000) }, callFrames: [frame] });
  const result = await callTool(s, "debugger_state");
  assert.equal(result.isError, false, "large thrown primitives cannot hide the resume token");
  assert.equal(result.structuredContent.pause.exception.value.length, 2000);
  assert.equal(result.structuredContent.pause.exception.truncated, true);
  assert.ok(result.structuredContent.pause.token);
});

test("completed failed runs release remote Error graphs before bounded history eviction", async () => {
  const { s, c } = await attached();
  const retained = new Set(), groups = [];
  c.reply = async (method, params) => {
    if (method === "Runtime.evaluate") {
      retained.add(params.objectGroup); groups.push(params.objectGroup);
      return { result: { type: "object", subtype: "error", objectId: "error" + groups.length }, exceptionDetails: { text: "Uncaught" } };
    }
    if (method === "Runtime.releaseObjectGroup") retained.delete(params.objectGroup);
    return {};
  };
  for (let i = 0; i < 20; i++) {
    assert.equal((await callTool(s, "debugger_run", { expression: 'throw new Error("fixture")' })).isError, false);
    await new Promise(setImmediate);
    assert.equal(retained.size, 0, "a completed error result releases its remote object group");
  }
  assert.equal(new Set(groups).size, 20, "each operation owns a separate group");
  assert.equal(s.operations.size, 10);
  assert.equal(s.operationGroups.size, 0);
});

test("unknown execution and failed group release retain cleanup ownership until detach", async () => {
  const { s, c } = await attached();
  const send = c.send.bind(c); let late;
  c.send = (method, params, timeout, onLate) => {
    if (method === "Runtime.evaluate" && !late) late = onLate;
    return send(method, params, timeout);
  };
  c.reply = async method => { if (method === "Runtime.evaluate") throw Error("response timed out"); return {}; };
  s.run("pending()"); await new Promise(setImmediate);
  const unknownGroup = [...s.operationGroups][0];
  assert.ok(unknownGroup);
  assert.equal(s.state().operations.at(-1).status, "unknown");
  const again = s.run("again()"); await new Promise(setImmediate);
  assert.deepEqual(again.abandoned, [1], "a new run explicitly abandons the unknown operation");
  assert.equal(s.operations.get(1).status, "abandoned");
  assert.ok(s.operationGroups.has(unknownGroup), "abandonment does not end the old JavaScript execution");
  const nextUnknownGroup = [...s.operationGroups].find(group => group !== unknownGroup);
  assert.ok(nextUnknownGroup);
  assert.equal(c.calls.some(call => call.method === "Runtime.releaseObjectGroup"), false, "timeout does not mean execution ended");
  await late(null, { result: { type: "number", value: 42 } });
  assert.equal(s.operations.get(1).status, "abandoned", "a late reply cannot resurrect the abandoned operation");
  assert.equal(s.operations.get(1).result, undefined);
  assert.equal(s.operationGroups.has(unknownGroup), false, "its late reply still releases its remote group");
  assert.ok(s.operationGroups.has(nextUnknownGroup), "the second unknown execution retains cleanup ownership");
  await s.detach();
  for (const group of [unknownGroup, nextUnknownGroup]) assert.equal(c.calls.filter(call => call.method === "Runtime.releaseObjectGroup" && call.params.objectGroup === group).length, 1);
  assert.equal(s.operationGroups.size, 0);

  const next = await attached();
  next.c.reply = async method => {
    if (method === "Runtime.evaluate") return { result: { type: "number", value: 42 } };
    if (method === "Runtime.releaseObjectGroup") throw Error("temporary cleanup failure");
    return {};
  };
  next.s.run("42"); await new Promise(setImmediate);
  assert.equal(next.s.operationGroups.size, 1);
  assert.match(next.s.state(true).operations.at(-1).cleanupError, /cleanup failure/);
  next.c.reply = async () => ({});
  assert.deepEqual((await next.s.detach()).cleanupErrors, []);
  assert.equal(next.s.operationGroups.size, 0);
});

test("a final operation status waits for its remote group cleanup attempt", async () => {
  const { s, c } = await attached(); let release;
  c.reply = async method => {
    if (method === "Runtime.evaluate") return { result: { type: "number", value: 42 } };
    if (method === "Runtime.releaseObjectGroup") return new Promise(resolve => { release = resolve; });
    return {};
  };
  s.run("42"); await new Promise(setImmediate);
  assert.equal(s.state().operations.at(-1).status, "pending");
  assert.equal(s.operationGroups.size, 1);
  release({}); await new Promise(setImmediate);
  assert.equal(s.state().operations.at(-1).status, "completed");
  assert.equal(s.operationGroups.size, 0);
});
test("step acknowledgment alone never returns previous paused frame", async () => {
  const { s, c } = await attached(); paused(c); const token = s.pause.token;
  const r = await s.control("over", token); assert.equal(r.paused, false);
  paused(c); assert.notEqual(s.pause.token, token);
});
test("new pause arriving before step response remains authoritative", async () => {
  const { s, c } = await attached(); paused(c); const token = s.pause.token;
  c.reply = async method => { if (method === "Debugger.stepInto") { c.emit("Debugger.resumed"); paused(c); } return {}; };
  const r = await s.control("into", token); assert.equal(r.paused, true); assert.notEqual(r.pause.token, token);
});
test("URL breakpoint survives context clearing while scripts/frame handles expire", async () => {
  const { s, c } = await attached();
  await s.setBreakpoint(frame.url, 4, 3, "x === 1");
  // A query-less URL matches the script under any ?v= query (deferred backends load ?v=<n>).
  assert.deepEqual(c.calls.at(-1).params, { urlRegex: "^http://127\\.0\\.0\\.1:3456/fixture\\.js(?:[?#].*)?$", lineNumber: 3, columnNumber: 2, condition: "x === 1" });
  c.emit("Debugger.scriptParsed", { scriptId: "s1", url: frame.url, startLine: 0, endLine: 9 }); paused(c);
  c.emit("Runtime.executionContextsCleared");
  assert.equal(s.pause, null); assert.equal(s.scripts.size, 0); assert.equal(s.breakpoints.size, 1);
  await assert.rejects(s.source("s1", 1, 10), /stale/);
});
test("resolved breakpoint coordinates use the same one-based units as source and paused frames", async () => {
  const { s, c } = await attached();
  for (const scriptId of ["s1", "s2"]) c.emit("Debugger.scriptParsed", { scriptId, url: frame.url, startLine: 0, endLine: 9 });
  c.reply = async () => ({ breakpointId: "bp1", locations: [{ scriptId: "s1", lineNumber: 3, columnNumber: 2 }, { scriptId: "s2", lineNumber: 0 }] });
  const bp = await s.setBreakpoint(frame.url, 4, 3);
  assert.deepEqual(bp.locations, [{ scriptId: "s1", line: 4, column: 3 }, { scriptId: "s2", line: 1, column: 1 }]);
  paused(c);
  assert.equal(bp.locations[0].line, s.pause.frames[0].line);
  assert.equal(bp.locations[0].column, s.pause.frames[0].column);
  assert.deepEqual(s.state().breakpoints[0].locations, bp.locations);
});
test("URL breakpoint resolutions follow scriptParsed, legacy events and reload", async () => {
  const { s, c } = await attached();
  const bp = await s.setBreakpoint(frame.url, 4, 3);
  const location = { scriptId: "s1", lineNumber: 3, columnNumber: 2 };
  c.emit("Debugger.scriptParsed", { scriptId: "s1", url: frame.url, startLine: 0, endLine: 9,
    resolvedBreakpoints: [{ breakpointId: bp.id, location }] });
  c.emit("Debugger.breakpointResolved", { breakpointId: bp.id, location });
  assert.deepEqual(bp.locations, [{ scriptId: "s1", line: 4, column: 3 }], "equivalent CDP paths must not duplicate a location");
  c.emit("Debugger.globalObjectCleared");
  assert.deepEqual(bp.locations, []);
  c.emit("Debugger.breakpointResolved", { breakpointId: bp.id, location });
  assert.deepEqual(bp.locations, [], "late events for an expired script must not restore it");
  c.emit("Debugger.scriptParsed", { scriptId: "s2", url: frame.url, startLine: 0, endLine: 9 });
  c.emit("Debugger.breakpointResolved", { breakpointId: bp.id, location: { ...location, scriptId: "s2" } });
  assert.deepEqual(bp.locations, [{ scriptId: "s2", line: 4, column: 3 }]);
  c.emit("Runtime.executionContextsCleared");
  assert.deepEqual(bp.locations, []);
  assert.equal(s.breakpoints.size, 1, "URL ownership survives while resolution handles expire");
});
test("breakpoint resolutions are bounded, owned and pruned with individual script contexts", async () => {
  const { s, c } = await attached(); const bp = await s.setBreakpoint(frame.url, 4);
  for (let i = 0; i < 8; i++) {
    c.emit("Debugger.scriptParsed", { scriptId: "s" + i, url: frame.url, startLine: 0, endLine: 9, executionContextId: i });
    c.emit("Debugger.breakpointResolved", { breakpointId: bp.id, location: { scriptId: "s" + i, lineNumber: 3 } });
  }
  assert.equal(bp.locations.length, 5);
  c.emit("Debugger.breakpointResolved", { breakpointId: "foreign", location: { scriptId: "s7", lineNumber: 8 } });
  assert.equal(s.breakpoints.size, 1); assert.equal(bp.locations.length, 5);
  c.emit("Runtime.executionContextDestroyed", { executionContextId: 7 });
  assert.deepEqual(bp.locations.map(p => p.scriptId), ["s3", "s4", "s5", "s6"]);
  await s.removeBreakpoint(bp.id);
  c.emit("Debugger.breakpointResolved", { breakpointId: bp.id, location: { scriptId: "s6", lineNumber: 3 } });
  assert.equal(s.breakpoints.size, 0);
});
test("evaluation rejects side effects by default and reports JavaScript exceptions", async () => {
  const { s, c } = await attached(); paused(c); const token = s.pause.token;
  c.reply = async () => ({ result: { type: "undefined" }, exceptionDetails: { text: "side effect" } });
  const r = await callTool(s, "debugger_evaluate", { pauseToken: token, expression: "x++" });
  assert.equal(r.isError, true); assert.equal(c.calls.at(-1).params.throwOnSideEffect, true);
  await s.evaluate(token, 0, "x++", true); assert.equal(c.calls.at(-1).params.throwOnSideEffect, false);
});
test("evaluate errors stay compact unless diagnostic asks for full CDP dumps (#15056)", async () => {
  const { s, c } = await attached(); paused(c);
  const bulky = { text: "Uncaught", exception: { description: "ReferenceError: noSuchVar", objectId: "huge-graph" },
    lineNumber: 4, columnNumber: 2, exceptionId: 99 };
  c.reply = async () => ({ result: { type: "undefined" }, exceptionDetails: bulky });
  const compact = await callTool(s, "debugger_evaluate", { pauseToken: s.pause.token, expression: "noSuchVar.x" });
  assert.equal(compact.isError, true);
  assert.equal(compact.structuredContent.exception.description, "ReferenceError: noSuchVar");
  assert.equal(compact.structuredContent.exceptionDetails, undefined);
  assert.ok(JSON.stringify(compact.structuredContent).length < 800);
  const diagnostic = await callTool(s, "debugger_evaluate", { pauseToken: s.pause.token, expression: "noSuchVar.x", diagnostic: true });
  assert.equal(diagnostic.structuredContent.exceptionDetails.exceptionId, 99);
});
test("evaluate returns a one-line summary of an object result from V8's preview", async () => {
  const { s, c } = await attached(); paused(c);
  c.reply = async () => ({ result: { type: "object", objectId: "o1", description: "Object", preview: { overflow: false, properties: [{ name: "now", value: "31448" }, { name: "state", value: "menu" }] } } });
  const r = await s.evaluate(s.pause.token, 0, "({now, state})");
  assert.equal(r.summary, "{now: 31448, state: menu}"); assert.equal(c.calls.at(-1).params.generatePreview, true);
  assert.equal(r.result.preview, undefined);
});
test("property reads return getter descriptors without invoking them; rejects foreign objects", async () => {
  const { s, c } = await attached(); paused(c);
  c.reply = async () => ({ result: [{ name: "value", get: { type: "function", objectId: "getter1" } }] });
  const r = await s.properties(s.pause.token, "locals1", 0, 10);
  assert.equal(r.properties[0].get.objectId, "getter1"); assert.equal(c.calls.at(-1).method, "Runtime.getProperties");
  await assert.rejects(s.properties(s.pause.token, "foreign", 0, 10), /not owned/);
});
test("a property snapshot is scoped to its pause and object and invalidated even after a thrown evaluation", async t => {
  const { s, c } = await attached();
  t.after(() => s.detach());
  c.reply = async method => {
    if (method === "Runtime.getProperties") return { result: [
      { name: "value", value: { type: "object", objectId: "child" } },
      { name: "accessor", get: { type: "function", objectId: "getter" } },
    ] };
    if (method === "Debugger.evaluateOnCallFrame") throw Error("evaluation failed after writing");
    return {};
  };
  paused(c);
  const token = s.pause.token;
  const request = { pauseToken: token, objectId: "locals1", limit: 1 };
  const first = (await callTool(s, "debugger_properties", { ...request, snapshot: true })).structuredContent;
  assert.equal(first.nextOffset, 1);
  assert.equal(s.objects.has("getter"), false, "unpaged object handles do not become owned");
  const saved = { ...request, snapshotId: first.snapshotId, offset: 1 };
  const second = (await callTool(s, "debugger_properties", saved)).structuredContent;
  assert.equal(second.nextOffset, null);
  assert.equal(second.properties[0].get.objectId, "getter");
  const stale = "Unknown or stale property snapshot for this pause and object; read the object again";
  assert.equal((await callTool(s, "debugger_properties", { ...saved, objectId: "child" })).structuredContent.error, stale);
  assert.equal((await callTool(s, "debugger_properties", { ...saved, snapshot: true })).structuredContent.error,
    "Pass snapshot:true to create a snapshot or snapshotId to read it");
  const evaluated = await callTool(s, "debugger_evaluate", { pauseToken: token, expression: "throw fixture()", allowSideEffects: true });
  assert.equal(evaluated.structuredContent.error, "evaluation failed after writing");
  assert.equal((await callTool(s, "debugger_properties", saved)).structuredContent.error, stale);
  const newer = (await callTool(s, "debugger_properties", { ...request, snapshot: true })).structuredContent;
  c.emit("Debugger.resumed");
  paused(c);
  assert.equal((await callTool(s, "debugger_properties", { ...saved, pauseToken: s.pause.token, snapshotId: newer.snapshotId })).structuredContent.error, stale);
  const pending = (await callTool(s, "debugger_properties", { ...request, pauseToken: s.pause.token, snapshot: true })).structuredContent;
  c.emit("Inspector.detached", { reason: "target removed" });
  const detached = await callTool(s, "debugger_properties", { ...saved, pauseToken: s.pause.token, snapshotId: pending.snapshotId });
  assert.equal(detached.structuredContent.error, stale);
  await s.detach();
  assert.equal(s.propertySnapshots.size, 0);
  assert.equal((await callTool(s, "debugger_properties", { ...saved, snapshotId: pending.snapshotId })).isError, true);
});

test("property snapshots cap retained rows, bytes, and live snapshot IDs", async t => {
  const { s, c } = await attached();
  t.after(() => s.detach());
  paused(c);
  const params = { pauseToken: s.pause.token, objectId: "locals1", limit: 1 };
  let rows = [{ name: "small" }];
  c.reply = async method => method === "Runtime.getProperties" ? { result: rows } : {};
  const ids = [];
  for (let i = 0; i < 5; i++) {
    const result = await callTool(s, "debugger_properties", { ...params, snapshot: true });
    ids.push(result.structuredContent.snapshotId);
  }
  assert.equal(new Set(ids).size, 5);
  assert.equal((await callTool(s, "debugger_properties", { ...params, snapshotId: ids[0] })).isError, true);
  for (const oversized of [Array.from({ length: 513 }, (_, i) => ({ name: `p${i}` })),
    [{ name: "large", value: { type: "string", value: "x".repeat(65 * 1024) } }]]) {
    rows = oversized;
    const fallback = (await callTool(s, "debugger_properties", { ...params, snapshot: true })).structuredContent;
    assert.equal(fallback.snapshotUnavailable, "too-large");
    assert.equal(fallback.snapshotId, undefined);
    assert.equal(fallback.total, rows.length);
  }
  const preserved = (await callTool(s, "debugger_properties", { ...params, snapshotId: ids[4] })).structuredContent;
  assert.equal(preserved.properties[0].name, "small");
});
test("resume with explicit waitMs returns the next pause token", async () => {
  const { s, c } = await attached();
  paused(c);
  const token = s.pause.token;
  c.reply = async method => {
    if (method === "Debugger.resume") { c.emit("Debugger.resumed"); setTimeout(() => paused(c), 200); }
    return {};
  };
  const r = await callTool(s, "debugger_control", { action: "resume", pauseToken: token, waitMs: 3000 });
  assert.equal(r.structuredContent.paused, true);
  assert.notEqual(r.structuredContent.pause.token, token);
});
test("resume with explicit waitMs and no pause names the wait in a note", async () => {
  const { s, c } = await attached();
  paused(c);
  const token = s.pause.token;
  c.reply = async method => { if (method === "Debugger.resume") c.emit("Debugger.resumed"); return {}; };
  const r = await callTool(s, "debugger_control", { action: "resume", pauseToken: token, waitMs: 100 });
  assert.equal(r.structuredContent.paused, false);
  assert.equal(r.structuredContent.note, "No pause within 100 ms after resume. Read debugger_state.");
});
test("resume without waitMs does not wait for a later pause", async () => {
  const { s, c } = await attached();
  paused(c);
  const token = s.pause.token;
  const waitForPause = s.waitForPause.bind(s);
  let waits = 0;
  s.waitForPause = (...args) => { waits++; return waitForPause(...args); };
  let timerFired = false;
  const timer = setTimeout(() => { timerFired = true; }, 500);
  c.reply = async method => {
    if (method === "Debugger.resume") {
      c.emit("Debugger.resumed");
      setTimeout(() => paused(c), 600);
    }
    return {};
  };
  const r = await callTool(s, "debugger_control", { action: "resume", pauseToken: token });
  clearTimeout(timer);
  assert.equal(r.structuredContent.paused, false);
  assert.equal(waits, 0);
  assert.equal(timerFired, false, "resume should finish before a 500 ms timer");
});
test("pending Runtime evaluation cannot block an independent pause inspection and resume", async () => {
  const { s, c } = await attached(); let finish;
  c.reply = async method => {
    if (method === "Runtime.evaluate") { paused(c); return new Promise(resolve => { finish = resolve; }); }
    if (method === "Debugger.resume") { c.emit("Debugger.resumed"); finish({ result: { value: 42 } }); }
    return {};
  };
  const run = await callTool(s, "debugger_run", { expression: "fixture()" }); assert.equal(run.isError, false);
  const state = (await callTool(s, "debugger_state")).structuredContent; assert.equal(state.paused, true);
  await callTool(s, "debugger_control", { action: "resume", pauseToken: state.pause.token });
  await Promise.resolve(); assert.equal(s.state().operations[0].status, "completed");
});
test("concurrent mutations are refused while state remains readable", async () => {
  const { s, c } = await attached(); let done;
  c.reply = () => new Promise(resolve => { done = resolve; });
  const pending = callTool(s, "debugger_exceptions", { state: "all" });
  assert.equal((await callTool(s, "debugger_control", { action: "pause" })).isError, true);
  assert.equal((await callTool(s, "debugger_state")).isError, false);
  done({}); await pending;
});
test("detach resumes, removes owned breakpoints and never closes the browser", async () => {
  const { s, c } = await attached(); await s.setBreakpoint(frame.url, 4); paused(c);
  const result = await s.detach(); assert.deepEqual(result.cleanupErrors, []); assert.equal(s.state().connected, false);
  const methods = c.calls.map(x => x.method); assert.ok(methods.includes("Debugger.resume")); assert.ok(methods.includes("Debugger.removeBreakpoint"));
  assert.ok(methods.includes("Runtime.releaseObjectGroup")); assert.ok(!methods.includes("Browser.close"));
  assert.equal(result.cleanupAcknowledged, true); assert.equal(result.resumedEventObserved, false);
});
test("large execution result is bounded so later pause/state remains inspectable", async () => {
  const { s, c } = await attached();
  c.reply = async () => ({ result: { type: "string", value: "a".repeat(200000) } });
  s.run("large()"); await new Promise(setImmediate); paused(c);
  const r = await callTool(s, "debugger_state"); assert.equal(r.isError, false);
  assert.equal(r.structuredContent.operations[0].result.truncated, true); assert.ok(r.structuredContent.pause.token);
});
test("individual context destruction invalidates pause and script cache", async () => {
  const { s, c } = await attached(); paused(c); const token = s.pause.token;
  c.emit("Debugger.scriptParsed", { scriptId: "s1", url: frame.url, startLine: 0, endLine: 9, executionContextId: 123 });
  c.emit("Debugger.scriptParsed", { scriptId: "other", url: frame.url, startLine: 0, endLine: 9, executionContextId: 456 });
  c.emit("Runtime.executionContextDestroyed", { executionContextId: 123 });
  assert.equal(s.scripts.size, 1); assert.ok(s.scripts.has("other")); assert.equal(s.pause.reason, "executionContextDestroyed");
  assert.deepEqual(s.pause.frames, []); assert.notEqual(s.pause.token, token);
  await assert.rejects(s.evaluate(token, 0, "x"), /Stale/);
  await s.control("resume", s.pause.token); assert.equal(c.calls.findLast(x => x.method === "Debugger.resume").method, "Debugger.resume");
});
test("async expression can await its promise without blocking MCP control", async () => {
  const { s, c } = await attached();
  c.reply = async () => ({ result: { value: 42 } });
  s.run("Promise.resolve(42)", true); await new Promise(setImmediate);
  assert.equal(c.calls.find(x => x.method === "Runtime.evaluate" && !x.params.expression.includes("__apexDbgClients")).params.awaitPromise, true);
  assert.equal(s.state(true).operations[0].result.result.value, 42);
});
test("tool responses carry only the latest operation result, not the last ten", async () => {
  const { s, c } = await attached(); c.reply = async () => ({ result: { type: "string", value: "x".repeat(3000) } });
  for (let i = 0; i < 4; i++) { s.run(`op${i}()`); await new Promise(setImmediate); }
  const ops = (await callTool(s, "debugger_state")).structuredContent.operations;
  assert.equal(ops.length, 4); assert.deepEqual(ops.slice(0, 3).map(o => Object.keys(o).sort()), Array(3).fill(["id", "status"]));
  assert.ok(ops[3].result);
  assert.ok(!JSON.stringify(s.state()).includes("xxxx"), "attach/control responses carry no results");
});
test("a run paused on a breakpoint reports paused, then pending after resume, never unknown", async () => {
  const { s, c } = await attached(); let finish;
  c.reply = async method => {
    if (method === "Runtime.evaluate") { paused(c); return new Promise(r => { finish = r; }); }
    return {};
  };
  s.run("fixture()"); await new Promise(setImmediate);
  assert.equal(s.state().operations[0].status, "paused");
  assert.equal(c.calls.find(x => x.method === "Runtime.evaluate" && !x.params.expression.includes("__apexDbgClients")).timeout, 600000);
  c.emit("Debugger.resumed"); assert.equal(s.state().operations[0].status, "pending");
  finish({ result: { value: 1 } }); await new Promise(setImmediate); assert.equal(s.state().operations[0].status, "completed");
});
test("a slow Debugger.disable on detach is a warning, not a failed cleanup", async () => {
  const { s, c } = await attached();
  c.reply = async method => { if (method === "Debugger.disable") throw Error("Debugger.disable response timed out; execution may still be active"); return {}; };
  const r = await callTool(s, "debugger_detach");
  assert.equal(r.isError, false); assert.deepEqual(r.structuredContent.cleanupErrors, []);
  assert.match(r.structuredContent.cleanupWarnings[0], /Debugger\.disable/); assert.equal(r.structuredContent.detached, true);
});
test("a failed breakpoint removal on detach stays an error", async () => {
  const { s, c } = await attached(); await s.setBreakpoint(frame.url, 4);
  c.reply = async method => { if (method === "Debugger.removeBreakpoint") throw Error("timed out"); return { breakpointId: "bp1", locations: [] }; };
  assert.equal((await callTool(s, "debugger_detach")).isError, true);
});
test("dead endpoint and missing tool name give actionable messages", async () => {
  const { discoverTargets } = await import("../../tools/mcp/js-debugger-cdp.mjs");
  await assert.rejects(discoverTargets("http://127.0.0.1:1"), /Cannot reach a debug endpoint at http:\/\/127\.0\.0\.1:1/);
  const r = spawnSync(process.execPath, ["tools/mcp/js-debugger-cli.mjs", "call"], { encoding: "utf8" });
  assert.match(r.stdout, /call needs a tool name/);
  await assert.rejects(debuggerRequest("/healthz", null, 1), /on port 1|nothing listening on 127\.0\.0\.1:1/);
});
test("CLI profile prints exactly one JSON object when detach fails after a good profile (#11518)", async t => {
  const { profileRtc } = await import("../../tools/mcp/js-debugger-cli.mjs");
  class Session {
    async listTargets() { return { targets: [{ id: "p", type: "page", url: "http://127.0.0.1:3456/" }] }; }
    async attach() {}
    async profileControl() { return { hitches: [] }; }
    async detach() { throw Error("detach timed out"); }
  }
  const out = [];
  t.mock.method(process.stdout, "write", chunk => { out.push(String(chunk)); return true; });
  const code = await profileRtc(["--endpoint", "http://127.0.0.1:9", "--hitch", "--ms", "100"], { Session });
  t.mock.restoreAll();
  const text = out.join("");
  const lines = text.split("\n").filter(line => /^\{/.test(line));
  assert.equal(lines.length, 1, text);
  assert.deepEqual(JSON.parse(text), { ok: false, error: "detach timed out" });
  assert.equal(code, 1);
});
test("T5: a timed-out (unknown) or pending run no longer blocks; it is marked abandoned and its late result dropped", async () => {
  const { s, c } = await attached(); c.reply = async () => { throw Error("response timed out; execution may still be active"); };
  s.run("forever()"); await new Promise(setImmediate);
  assert.equal(s.state().operations[0].status, "unknown");
  let late; c.reply = () => new Promise(resolve => { late = resolve; });
  const second = s.run("again()"); assert.deepEqual(second.abandoned, [1]);
  assert.equal(s.state().operations[0].status, "abandoned");
  const third = s.run("third()"); assert.deepEqual(third.abandoned, [2]);
  late({ result: { value: 1 } }); await new Promise(setImmediate);
  assert.equal(s.state().operations.find(o => o.id === 2).status, "abandoned", "late result must not resurrect an abandoned run");
});
test("T6: debugger_run is documented as always mutating and refuses allowSideEffects with a pointer to debugger_evaluate", async () => {
  const run = TOOLS.find(t => t.name === "debugger_run"), ev = TOOLS.find(t => t.name === "debugger_evaluate");
  assert.match(run.description, /ALWAYS mutating/); assert.match(run.description, /no allowSideEffects/);
  assert.ok(ev.inputSchema.properties.allowSideEffects); assert.ok(!run.inputSchema.properties.allowSideEffects);
  const { s } = await attached(); const r = await callTool(s, "debugger_run", { expression: "1", allowSideEffects: true });
  assert.equal(r.isError, true); assert.match(r.structuredContent.error, /only on debugger_evaluate/);
});
test("T1: scripts hide anonymous rows by default, list named URLs first, report total/truncated, and eviction keeps game.js", async () => {
  const { s, c } = await attached();
  for (let i = 0; i < 250; i++) c.emit("Debugger.scriptParsed", { scriptId: "a" + i, url: "", startLine: 0, endLine: 1 });
  c.emit("Debugger.scriptParsed", { scriptId: "g", url: "http://127.0.0.1:3456/js/game.js?v=dev", startLine: 0, endLine: 9 });
  let r = await s.scriptsList("game.js");
  assert.deepEqual(r.scripts.map(x => x.scriptId), ["g"]); assert.equal(r.total, 1); assert.equal(r.truncated, false);
  r = await s.scriptsList("", { includeAnonymous: true });
  assert.equal(r.scripts.length, 50); assert.equal(r.truncated, true);   // default limit (#2672)
  r = await s.scriptsList("", { includeAnonymous: true, limit: 200 });
  assert.equal(r.scripts.length, 200); assert.equal(r.total, 251); assert.equal(r.truncated, true); assert.equal(r.scripts[0].scriptId, "g");
  r = await s.scriptsList("js/(game|core)\\.js", { regex: true }); assert.equal(r.total, 1);
  assert.equal((await s.scriptsList("")).anonymousHidden, 250);
  for (let i = 0; i < 2100; i++) c.emit("Debugger.scriptParsed", { scriptId: "b" + i, url: "", startLine: 0, endLine: 1 });
  assert.ok(s.scripts.has("g"), "2000-entry eviction must drop anonymous scripts before a named one");
});
test("T1: an unresolved breakpoint warns loudly and suggests the exact parsed URL", async () => {
  const { s, c } = await attached();
  c.emit("Debugger.scriptParsed", { scriptId: "g", url: "http://127.0.0.1:3456/js/game.js?v=dev", startLine: 0, endLine: 9 });
  const bp = await s.setBreakpoint("http://127.0.0.1:3456/js/game.js?v=old", 5);
  assert.deepEqual(bp.locations, []); assert.match(bp.warning, /NO LOCATIONS/); assert.match(bp.warning, /game\.js\?v=dev/);
  const r = await callTool(s, "debugger_breakpoint", { url: "http://127.0.0.1:3456/never.js", line: 1 });
  assert.match(r.structuredContent.warning, /not parsed yet/);
});
test("T4: setting a breakpoint at an owned location removes the old CDP breakpoint by id first, even when unresolved", async () => {
  const { s, c } = await attached(); let n = 0;
  c.reply = async method => method === "Debugger.setBreakpointByUrl" ? { breakpointId: "same", locations: [] } : {};
  const a = await s.setBreakpoint(frame.url, 4, 3, "x === 1"); assert.deepEqual(a.locations, []);
  const b = await s.setBreakpoint(frame.url, 4, 3, "x === 2");
  const seq = c.calls.map(x => x.method).filter(m => m.includes("Breakpoint"));
  assert.deepEqual(seq, ["Debugger.setBreakpointByUrl", "Debugger.removeBreakpoint", "Debugger.setBreakpointByUrl"]);
  assert.equal(b.condition, "x === 2"); assert.equal(s.breakpoints.size, 1);
  assert.deepEqual(c.calls.find(x => x.method === "Debugger.removeBreakpoint").params, { breakpointId: "same" });
  c.reply = async method => { if (method === "Debugger.removeBreakpoint") throw Error("cdp down"); return { breakpointId: "same", locations: [] }; };
  await assert.rejects(s.setBreakpoint(frame.url, 4, 3, "x === 3"), /old condition may still be armed/);
  assert.equal(s.breakpoints.get("same").condition, "x === 2", "a failed remove must not claim the new condition");
});
test("temporary collection refuses occupied or repeated positions before touching existing breakpoints", async () => {
  const { s, c } = await attached();
  const picked = await s.setBreakpoint(frame.url, 7, 1, "speed > 100");
  const other = { url: frame.url, line: 8, expression: "speed" };
  const before = c.calls.length;
  const occupied = await callTool(s, "debugger_collect", {
    logpoints: [other, { ...other, line: 7 }], trigger: "simulate()",
  });
  assert.equal(occupied.isError, true);
  assert.deepEqual([...s.breakpoints.keys()], [picked.id]);
  const duplicate = await callTool(s, "debugger_collect", {
    logpoints: [other, { ...other, column: 1, expression: "gear" }], trigger: "simulate()",
  });
  assert.equal(duplicate.isError, true);
  assert.equal(s.logpoints.size, 0);
  assert.equal(c.calls.length, before, "invalid collections must neither install probes nor run their trigger");
  assert.equal(s.breakpoints.get(picked.id).condition, "speed > 100");
});
async function attachedLogpoint({ expression = "sample", maxHits = 100, maxChars = 200, evidenceRoot,
  context = createContext({ performance: { now: () => 1 } }) } = {}) {
  const { s, c } = await attached();
  if (evidenceRoot) s.evidenceRoot = evidenceRoot;
  const r = await callTool(s, "debugger_logpoint", { url: frame.url, line: 4, expression, maxHits, maxChars });
  assert.equal(r.isError, false);
  const { id, breakpointId } = r.structuredContent;
  const { condition } = c.calls.find(x => x.method === "Debugger.setBreakpointByUrl").params;
  const run = sample => { context.sample = sample; return runInContext(condition, context); };
  const evaluate = async (method, params) => {
    if (method !== "Runtime.evaluate") return {};
    const value = runInContext(params.expression, context);
    return { result: { value: JSON.parse(JSON.stringify(value)) } };
  };
  c.reply = evaluate;
  return { s, c, id, key: logpointRingKey(s.generation, id), breakpointId, context, run, evaluate };
}

test("A1: logpoint condition never pauses, records into a page ring, and read/clear go through Runtime.evaluate", async () => {
  const { s, c, key, context, run } = await attachedLogpoint({ expression: "sample * 2" });
  assert.equal(run(2), false); run(NaN); run(Infinity);
  const ring = context.__apexDbgLog[key];
  assert.deepEqual(Array.from(ring.items, i => i.v), [4, "NaN", "Infinity"]); assert.equal(ring.n, 3);
  for (let i = 0; i < 150; i++) run(i); assert.equal(ring.items.length, 100, "ring is bounded"); assert.equal(ring.n, 153);
  const read = await callTool(s, "debugger_logpoint_read", { clear: true });
  assert.equal(read.isError, false);
  assert.equal(read.structuredContent.logpoints[0].hits, 153);
  assert.equal(read.structuredContent.logpoints[0].items.length, 50);
  assert.equal(read.structuredContent.cleared, true);
  assert.equal(ring.n, 0);
  assert.equal(ring.items.length, 0);
  assert.deepEqual((await callTool(s, "debugger_state", { evidenceOnly: true })).structuredContent.evidenceReceipts, []);
  paused(c); assert.equal((await callTool(s, "debugger_logpoint_read", {})).isError, true);
});
for (const cleanup of ["remove", "detach"]) {
  test(`two debugger attachments isolate equal logpoint IDs across clear and ${cleanup}`, async t => {
    const first = await attachedLogpoint();
    const second = await attachedLogpoint({ context: first.context });
    t.after(async () => { await first.s.detach(); await second.s.detach(); });
    assert.equal(first.id, second.id);
    first.run("first target value");
    second.run("second target value");
    const cleared = await callTool(first.s, "debugger_logpoint_read", { id: first.id, clear: true });
    assert.equal(cleared.isError, false);
    assert.equal(cleared.structuredContent.cleared, true);
    assert.deepEqual(cleared.structuredContent.logpoints[0].items.map(row => row.v), ["first target value"]);
    first.run("first after clear");
    second.run("second after clear");
    const result = cleanup === "remove" ? await callTool(first.s, "debugger_remove_breakpoint", { id: first.breakpointId }) :
      await callTool(first.s, "debugger_detach");
    assert.equal(result.isError, false);
    assert.deepEqual(Object.keys(first.context.__apexDbgLog), [second.key]);
    const remain = await callTool(second.s, "debugger_logpoint_read", { id: second.id });
    assert.equal(remain.isError, false);
    assert.deepEqual(remain.structuredContent.logpoints[0].items.map(row => row.v), ["second target value", "second after clear"]);
  });
}
test("oversized logpoint clear saves exact values before trimming and preserves intervening hits", async t => {
  const { s, c, id, run, evaluate } = await attachedLogpoint({ maxHits: 300, maxChars: 500 });
  const dir = "artifacts/agent-output";
  const previous = new Set(existsSync(dir) ? readdirSync(dir) : []);
  const value = "🧪".repeat(225);
  for (let i = 1; i <= 300; i++) run(`${i}:${value}`);
  let artifact;
  t.after(() => { if (artifact) unlinkSync(artifact); });
  let evaluations = 0;
  c.reply = async (method, params) => {
    if (method === "Runtime.evaluate" && ++evaluations === 2) {
      const name = readdirSync(dir).find(file => file.startsWith("debugger-logpoint-clear-") && !previous.has(file));
      assert.ok(name, "the pre-clear snapshot exists before the target discards history");
      artifact = `${dir}/${name}`;
      run("first new hit");
      run("second new hit");
    }
    return evaluate(method, params);
  };
  const result = await callTool(s, "debugger_logpoint_read", { id, clear: true, limit: 300 });
  assert.equal(result.isError, false);
  const body = result.structuredContent;
  assert.equal(body.cleared, true);
  assert.equal(body.artifact.path, artifact);
  assert.equal(body.truncated, true);
  assert.equal(body.logpoints[0].itemsInArtifact, 300);
  assert.deepEqual(body.logpoints[0].items, []);
  const { evidenceReceipts: [receipt] } = (await callTool(s, "debugger_state", { evidenceOnly: true })).structuredContent;
  assert.equal(receipt.receiptId, body.receiptId);
  assert.equal(receipt.status, "cleared");
  assert.equal(receipt.logpointId, id);
  assert.equal(receipt.logpointCount, 1);
  assert.deepEqual(receipt.artifact, body.artifact);
  const saved = JSON.parse(readFileSync(artifact, "utf8"));
  assert.equal(saved.cleared, false);
  assert.deepEqual(saved.logpoints[0].items.map(i => i.v), Array.from({ length: 300 }, (_, i) => `${i + 1}:${value}`));
  const page = readOutputCollection({ artifact, pointer: "/logpoints/0/items", offset: 298, limit: 2 });
  assert.deepEqual(page.items.map(i => i.i), [299, 300]);
  assert.equal(page.nextOffset, null);
  const after = await callTool(s, "debugger_logpoint_read", { id });
  assert.equal(after.structuredContent.logpoints[0].hits, 2);
  assert.deepEqual(after.structuredContent.logpoints[0].items.map(({ i, v }) => [i, v]), [[1, "first new hit"], [2, "second new hit"]]);
});
test("an interrupted oversized clear receipt survives a new target attachment and a late old acknowledgment", async t => {
  const { s, c, id, key, context, run, evaluate } = await attachedLogpoint({ maxHits: 300, maxChars: 500 });
  const value = "🧪".repeat(225);
  for (let i = 0; i < 150; i++) run(value);
  const trimming = Promise.withResolvers(), releaseAck = Promise.withResolvers();
  let evaluations = 0;
  c.reply = async (method, params) => {
    const result = await evaluate(method, params);
    if (method === "Runtime.evaluate" && ++evaluations === 2) {
      trimming.resolve();
      await releaseAck.promise;
    }
    return result;
  };
  const pendingClear = callTool(s, "debugger_logpoint_read", { id, clear: true, limit: 300 });
  t.after(() => { releaseAck.resolve(); });
  await Promise.race([trimming.promise, pendingClear]);
  const beforeReads = c.calls.length;
  const pending = await callTool(s, "debugger_state", { evidenceOnly: true });
  assert.equal(pending.isError, false);
  assert.equal(pending.structuredContent.scope, "debugger-session");
  const [receipt] = pending.structuredContent.evidenceReceipts;
  t.after(() => unlinkSync(receipt.artifact.path));
  assert.equal(receipt.status, "pending");
  assert.equal(receipt.target.id, "t");
  assert.equal(c.calls.length, beforeReads);
  assert.equal(context.__apexDbgLog[key].n, 0, "the target applied the clear before its response was lost");
  const { items } = readOutputCollection({ artifact: receipt.artifact.path, pointer: "/logpoints/0/items", limit: 1 });
  assert.equal(items[0].v, value);
  const detached = await callTool(s, "debugger_detach");
  assert.equal(detached.structuredContent.cleanupAcknowledged, true);
  const detachedReceipt = (await callTool(s, "debugger_state", { evidenceOnly: true })).structuredContent.evidenceReceipts[0];
  assert.deepEqual(detachedReceipt, { ...receipt, status: "unconfirmed" });

  const replacement = new FakeCdp();
  s.discover = async () => [{ type: "page", id: "replacement", url: "about:blank", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/replacement" }];
  s.open = async () => replacement;
  const reattached = await callTool(s, "debugger_attach", { targetId: "replacement" });
  assert.equal(reattached.structuredContent.target.id, "replacement");
  releaseAck.resolve();
  const lost = await pendingClear;
  assert.equal(lost.structuredContent.clearStatus, "unconfirmed");
  assert.equal(lost.structuredContent.receiptId, receipt.receiptId);
  const finalState = (await callTool(s, "debugger_state", { evidenceOnly: true })).structuredContent;
  assert.deepEqual(finalState.evidenceReceipts, [detachedReceipt]);
  assert.equal((await callTool(s, "debugger_state")).structuredContent.evidenceReceipts, undefined);
  await callTool(s, "debugger_detach");
});
test("recent evidence receipts are bounded, expire, and are separate from operation lookup", async t => {
  const { s, c } = await attached();
  t.mock.timers.enable({ apis: ["Date"] });
  const ids = [];
  for (let i = 0; i < 10; i++) {
    const artifact = { path: `artifacts/agent-output/fixture-${i}.json`, bytes: 140_000, kind: "json", tool: "debugger-logpoint-clear" };
    const record = s.registerLogpointClearEvidence(c, s.attachGeneration, artifact, { logpointCount: 1 });
    record.finish("cleared");
    ids.push(record.receiptId);
  }
  const state = await callTool(s, "debugger_state", { evidenceOnly: true });
  assert.deepEqual(state.structuredContent.evidenceReceipts.map(row => row.receiptId), ids.slice(-8).reverse());
  const mixed = await callTool(s, "debugger_state", { evidenceOnly: true, operationId: 1 });
  assert.equal(mixed.isError, true);
  t.mock.timers.tick(ARTIFACT_TTL_MS);
  const expired = await callTool(s, "debugger_state", { evidenceOnly: true });
  assert.deepEqual(expired.structuredContent.evidenceReceipts, []);
});
test("a fresh debugger recovers only receipts under the preselected recovery capability", async t => {
  const root = mkdtempSync("artifacts/debugger-restart-test-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const recoveryKey = randomBytes(32).toString("hex");
  const { s, c, id, run, evaluate } = await attachedLogpoint({ maxHits: 300, maxChars: 500, evidenceRoot: root });
  const value = "🧪".repeat(225);
  for (let i = 0; i < 150; i++) run(value);
  const before = c.calls.length;
  assert.equal((await callTool(s, "debugger_logpoint_read", { id, recoveryKey })).isError, true);
  assert.equal((await callTool(s, "debugger_logpoint_read", { id, clear: true, recoveryKey: "g".repeat(64) })).isError, true);
  assert.equal(c.calls.length, before);
  const restarted = new DebugSession({ evidenceRoot: root });
  const query = key => callTool(restarted, "debugger_state", { evidenceOnly: true, recoveryKey: key });
  let during;
  let evaluations = 0;
  c.reply = async (method, params) => {
    if (method === "Runtime.evaluate" && ++evaluations === 2) during = (await query(recoveryKey)).structuredContent.evidenceReceipts[0];
    return evaluate(method, params);
  };
  const result = await callTool(s, "debugger_logpoint_read", { id, clear: true, limit: 300, recoveryKey });
  assert.equal(result.isError, false);
  assert.equal(during.status, "unconfirmed");
  assert.equal(during.receiptId, result.structuredContent.receiptId);
  const recovered = (await query(recoveryKey)).structuredContent;
  assert.equal(recovered.scope, "debugger-recovery");
  const [receipt] = recovered.evidenceReceipts;
  assert.deepEqual(receipt, { ...during, status: "cleared" });
  assert.equal(readOutputCollection({ root, artifact: receipt.artifact.path, pointer: "/logpoints/0/items", limit: 1 }).items[0].v, value);
  assert.deepEqual((await query(randomBytes(32).toString("hex"))).structuredContent.evidenceReceipts, []);
  assert.deepEqual((await callTool(restarted, "debugger_state", { evidenceOnly: true })).structuredContent.evidenceReceipts, []);
  assert.equal((await callTool(restarted, "debugger_state", { recoveryKey })).isError, true);

  const dir = `${root}/artifacts/debugger-receipts`;
  const [file] = readdirSync(dir);
  assert.equal(statSync(dir).mode & 0o077, 0);
  assert.equal(statSync(`${dir}/${file}`).mode & 0o077, 0);
  const restored = readFileSync(`${dir}/${file}`, "utf8");
  assert.equal(restored.includes(recoveryKey), false);
  writeFileSync(`${dir}/${file}`, JSON.stringify({ ...receipt, artifact: { ...receipt.artifact, path: "artifacts/agent-output/../private.json" } }));
  assert.deepEqual((await query(recoveryKey)).structuredContent.evidenceReceipts, []);
  writeFileSync(`${dir}/${file}`, restored);
  t.mock.timers.enable({ apis: ["Date"], now: receipt.expiresAt });
  assert.deepEqual((await query(recoveryKey)).structuredContent.evidenceReceipts, []);
});
test("small keyed clears persist the selected hits before trimming", async t => {
  const root = mkdtempSync("artifacts/debugger-small-clear-test-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { s, c, id, key, context, run, evaluate } = await attachedLogpoint({ evidenceRoot: root });
  const restarted = new DebugSession({ evidenceRoot: root });
  const recover = async recoveryKey =>
    (await callTool(restarted, "debugger_state", { evidenceOnly: true, recoveryKey })).structuredContent.evidenceReceipts;
  for (const losesReply of [false, true]) {
    const recoveryKey = randomBytes(32).toString("hex");
    const value = losesReply ? "late hit" : "one selected hit";
    if (!losesReply) run(value);
    let pending;
    c.reply = async (method, params) => {
      if (method !== "Runtime.evaluate" || !params.expression.includes(".items.filter")) return evaluate(method, params);
      [pending] = await recover(recoveryKey);
      assert.equal(pending.status, "unconfirmed");
      assert.equal(readOutputCollection({ root, artifact: pending.artifact.path, pointer: "/logpoints/0/items", limit: 1 }).items[0].v, value);
      if (!losesReply) run("late hit");
      const result = await evaluate(method, params);
      if (losesReply) throw Error("fixture lost trim reply");
      return result;
    };
    const clear = await callTool(s, "debugger_logpoint_read", { id, clear: true, recoveryKey });
    assert.equal(clear.isError, losesReply);
    assert.equal(clear.structuredContent.cleared, losesReply ? null : true);
    assert.equal(clear.structuredContent.logpoints[0].items[0].v, value);
    assert.equal(clear.structuredContent.receiptId, pending.receiptId);
    assert.equal(JSON.stringify(clear).includes(recoveryKey), false);
    assert.deepEqual(await recover(recoveryKey), [{ ...pending, status: losesReply ? "unconfirmed" : "cleared" }]);
    assert.deepEqual(await recover(randomBytes(32).toString("hex")), []);
    assert.deepEqual(Array.from(context.__apexDbgLog[key].items, hit => hit.v), losesReply ? [] : ["late hit"]);
  }
  await s.detach();
});
test("failed durable receipt storage leaves even a small target ring untouched", async t => {
  const root = mkdtempSync("artifacts/debugger-restart-test-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(`${root}/artifacts`);
  mkdirSync(`${root}/outside`, { mode: 0o700 });
  symlinkSync("../outside", `${root}/artifacts/debugger-receipts`, "dir");
  const { s, c, id, key, context, run } = await attachedLogpoint({ evidenceRoot: root });
  run("one retained hit");
  const before = c.calls.length;
  const result = await callTool(s, "debugger_logpoint_read", { id, clear: true, limit: 300, recoveryKey: randomBytes(32).toString("hex") });
  assert.equal(result.isError, true);
  assert.equal(c.calls.length - before, 1);
  assert.equal(context.__apexDbgLog[key].n, 1);
  const read = await callTool(s, "debugger_logpoint_read", { id });
  assert.equal(read.structuredContent.logpoints[0].items[0].v, "one retained hit");
  assert.deepEqual(readdirSync(`${root}/outside`), []);
  await s.detach();
});
test("logpoint clear distinguishes a replaced ring from a lost acknowledgment", async () => {
  for (const replaced of [true, false]) {
    const { s, c, id, key, context, run, evaluate } = await attachedLogpoint();
    run("captured value");
    let evaluations = 0;
    c.reply = async (method, params) => {
      if (method === "Runtime.evaluate" && ++evaluations === 2) {
        if (replaced) {
          delete context.__apexDbgLog[key];
          run("replacement ring");
        } else {
          await evaluate(method, params);
          throw Error("fixture lost the clear acknowledgment");
        }
      }
      return evaluate(method, params);
    };
    const result = await callTool(s, "debugger_logpoint_read", { id, clear: true });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.cleared, replaced ? false : null);
    assert.equal(result.structuredContent.clearStatus, replaced ? "snapshot-changed" : "unconfirmed");
    assert.equal(result.structuredContent.logpoints[0].items[0].v, "captured value");
    const after = await callTool(s, "debugger_logpoint_read", { id });
    assert.deepEqual(after.structuredContent.logpoints[0].items.map(row => row.v), replaced ? ["replacement ring"] : []);
  }
});
test("a logpoint snapshot above the CDP budget fails before clearing the ring", async () => {
  const { s, c, id, key, context, run } = await attachedLogpoint();
  run("fixture placeholder");
  const [item] = context.__apexDbgLog[key].items;
  item.v = "x".repeat(2_100_000);
  const before = c.calls.length;
  const result = await callTool(s, "debugger_logpoint_read", { id, clear: true });
  assert.equal(result.isError, true);
  assert.equal(c.calls.length - before, 1);
  assert.equal(context.__apexDbgLog[key].n, 1);
  assert.equal(context.__apexDbgLog[key].items[0], item);
  assert.equal(Object.hasOwn(context.__apexDbgLog[key], "clearToken"), false);
});
test("A2: exception log records message/location/top-5 stack and auto-resumes without surfacing a pause", async () => {
  const { s, c } = await attached();
  assert.equal((await callTool(s, "debugger_exception_log", { action: "read" })).isError, true);
  await s.exceptionLogControl({ action: "start", state: "all", max: 2 });
  assert.deepEqual(c.calls.at(-1), { method: "Debugger.setPauseOnExceptions", params: { state: "all" }, timeout: undefined });
  const frames = Array.from({ length: 8 }, (_, i) => ({ ...frame, functionName: "f" + i, callFrameId: "cf" + i }));
  for (let i = 0; i < 3; i++) c.emit("Debugger.paused", { reason: "exception", data: { description: "TypeError: boom " + (i % 2) + "\n    at x", uncaught: i === 2 }, callFrames: frames });
  assert.equal(s.pause, null, "no visible pause"); assert.equal(c.calls.filter(x => x.method === "Debugger.resume").length, 3);
  const r = await s.exceptionLogControl({ action: "read" });
  assert.equal(r.total, 3); assert.equal(r.entries.length, 2, "bounded ring"); assert.equal(r.entries[1].stack.length, 5);
  assert.match(r.entries[1].message, /^TypeError: boom 0$/); assert.match(r.entries[1].at, /fixture\.js:4$/); assert.equal(r.counts["TypeError: boom 0"], 2);
  c.emit("Debugger.paused", { reason: "other", callFrames: [frame] }); assert.ok(s.pause, "non-exception pauses still surface");
  assert.equal((await s.exceptionLogControl({ action: "clear" })).cleared, true);
  assert.equal((await s.exceptionLogControl({ action: "read" })).total, 0);
  await s.exceptionLogControl({ action: "stop" }); assert.equal(c.calls.at(-1).params.state, "none"); assert.equal(s.exceptionLog, null);
});
test("A3: listeners counts by type via DOMDebugger.getEventListeners and releases the object group", async () => {
  const { s, c } = await attached();
  c.reply = async (method, params) => {
    if (method === "Runtime.evaluate") return { result: { objectId: "w1" } };
    if (method === "DOMDebugger.getEventListeners") return { listeners: [{ type: "keydown", scriptId: "s1", lineNumber: 1, columnNumber: 0 }, { type: "keydown", scriptId: "s1", lineNumber: 2, columnNumber: 0 }, { type: "resize", scriptId: "s1", lineNumber: 3, columnNumber: 0 }] };
    return {};
  };
  c.emit("Debugger.scriptParsed", { scriptId: "s1", url: frame.url, startLine: 0, endLine: 9 });
  const r = await callTool(s, "debugger_listeners", { target: "#hud", detail: 2 });
  assert.deepEqual(r.structuredContent.byType, { keydown: 2, resize: 1 }); assert.equal(r.structuredContent.total, 3);
  assert.equal(r.structuredContent.listeners[0].url, frame.url); assert.equal(r.structuredContent.listeners.length, 2);
  assert.match(c.calls.find(x => x.method === "Runtime.evaluate" && !x.params.expression.includes("__apexDbgClients")).params.expression, /querySelector\("#hud"\)/);
  assert.ok(c.calls.some(x => x.method === "Runtime.releaseObjectGroup" && x.params.objectGroup === "apex-dbg-listeners"));
});
test("A4: instances queries the prototype, reads the array length and releases the group", async () => {
  const { s, c } = await attached();
  c.reply = async (method, params) => {
    if (method === "Runtime.evaluate") return { result: { objectId: "p1" } };
    if (method === "Runtime.queryObjects") { assert.equal(params.prototypeObjectId, "p1"); return { objects: { objectId: "arr1" } }; }
    if (method === "Runtime.callFunctionOn") { assert.equal(params.objectId, "arr1"); return { result: { value: 7 } }; }
    return {};
  };
  const r = await callTool(s, "debugger_instances", { expression: "AudioNode" });
  assert.equal(r.structuredContent.count, 7);
  assert.ok(c.calls.some(x => x.method === "Runtime.releaseObjectGroup" && x.params.objectGroup === "apex-dbg-instances"));
  c.reply = async () => ({ result: {}, exceptionDetails: { text: "x" } });
  assert.equal((await callTool(s, "debugger_instances", { expression: "Nope" })).isError, true);
});

test("W25a: summarizeCpuProfile ranks self time and hitch windows", () => {
  const scriptUrl = "http://127.0.0.1:3456/js/game.js?v=dev";
  assert.equal(shortUrl(scriptUrl), new URL(scriptUrl).pathname.slice(1));
  const summary = summarizeCpuProfile(fixtureCpuProfile(), { top: 5 });
  assert.equal(summary.kind, "cpu");
  assert.ok(summary.totalMs >= 80);
  assert.ok(summary.byFnSelf[0].name.includes("tick"));
  const hitches = hitchWindowsFromCpuProfile(fixtureCpuProfile(), { thresholdMs: 50 });
  assert.equal(hitches.windows.length, 1);
  assert.equal(hitches.windows[0].durationMs, 80);
  const heap = summarizeHeapSample({
    head: { callFrame: { functionName: "(root)", url: "", lineNumber: -1, columnNumber: -1 }, selfSize: 0,
      children: [{ callFrame: { functionName: "alloc", url: "http://127.0.0.1/js/x.js", lineNumber: 2, columnNumber: 0 }, selfSize: 4096, children: [] }] },
  });
  assert.equal(heap.totalKb, 4);
});

test("W25a: debugger_profile start/stop cpu returns bounded summary", async () => {
  const { s, c } = await attached();
  c.reply = async (method) => method === "Profiler.stop" ? { profile: fixtureCpuProfile() } : {};
  assert.equal((await callTool(s, "debugger_profile", { action: "start", kind: "cpu", intervalUs: 500 })).isError, false);
  assert.equal((await callTool(s, "debugger_profile", { action: "status" })).structuredContent.profiling.kind, "cpu");
  const stopped = await callTool(s, "debugger_profile", { action: "stop", kind: "cpu", thresholdMs: 50, top: 5 });
  assert.equal(stopped.isError, false, JSON.stringify(stopped.structuredContent));
  assert.equal(stopped.structuredContent.summary.samples, 3);
  assert.equal(stopped.structuredContent.summary.nodes, 2);
  assert.equal(Object.hasOwn(stopped.structuredContent.summary, "allocationNodes"), false);
  assert.equal(stopped.structuredContent.summary.hitches.windows[0].durationMs, 80);
  const receipt = stopped.structuredContent.artifact;
  assert.match(receipt.path, /^artifacts\/agent-output\//);
  assert.ok(existsSync(receipt.devtoolsFile));
  const raw = JSON.parse(readOutputArtifact({ root: ROOT, artifact: receipt.path }).text);
  assert.deepEqual(raw.samples, fixtureCpuProfile().samples);
  unlinkSync(receipt.devtoolsFile);
  assert.deepEqual(
    c.calls.map(x => x.method).filter(m => m.startsWith("Profiler")),
    ["Profiler.enable", "Profiler.setSamplingInterval", "Profiler.start", "Profiler.stop", "Profiler.disable"],
  );
  await s.detach();
});

for (const kind of ["cpu", "heap"]) {
  const stop = kind === "cpu" ? "Profiler.stop" : "HeapProfiler.stopSampling";
  const disable = kind === "cpu" ? "Profiler.disable" : "HeapProfiler.disable";
  test(`debugger_profile keeps a failed ${kind} stop recoverable when disable also fails`, async t => {
    const { s, c } = await attached();
    t.after(() => s.detach());
    let failing = true;
    c.reply = async method => {
      if (failing && method === stop) throw Error("injected stop failure");
      if (failing && method === disable) throw Error("injected disable failure");
      if (method === stop) return { profile: kind === "cpu" ? fixtureCpuProfile() : { head: {} } };
      return {};
    };
    assert.equal((await callTool(s, "debugger_profile", { action: "start", kind })).isError, false);
    const failed = await callTool(s, "debugger_profile", { action: "stop", save: false });
    assert.equal(failed.isError, true);
    assert.equal(failed.structuredContent.stopped, undefined);
    assert.deepEqual(c.calls.slice(-2).map(call => call.method), [stop, disable]);
    const pending = (await callTool(s, "debugger_profile", { action: "status" })).structuredContent.profiling;
    assert.equal(pending.kind, kind);
    assert.equal(pending.cleanupPending, true);
    assert.equal((await callTool(s, "debugger_state", {})).structuredContent.profiling.cleanupPending, true);
    failing = false;
    const retried = await callTool(s, "debugger_profile", { action: "stop", save: false });
    assert.equal(retried.isError, false);
    assert.equal(retried.structuredContent.kind, kind);
    assert.equal(s.state().profiling, null);
  });

  test(`debugger_profile disables ${kind} profiling before inspecting a malformed profile`, async t => {
    const { s, c } = await attached();
    t.after(() => s.detach());
    c.reply = async () => ({});
    assert.equal((await callTool(s, "debugger_profile", { action: "start", kind })).isError, false);
    const failed = await callTool(s, "debugger_profile", { action: "stop", save: false });
    assert.equal(failed.isError, true);
    assert.equal(failed.structuredContent.summary, undefined);
    assert.deepEqual(c.calls.slice(-2).map(call => call.method), [stop, disable]);
    assert.equal(s.state().profiling, null);
  });
}

test("debugger_profile clears a failed stop after disable acknowledges cleanup", async t => {
  const { s, c } = await attached();
  t.after(() => s.detach());
  c.reply = async method => {
    if (method === "Profiler.stop") throw Error("injected stop failure");
    return {};
  };
  assert.equal((await callTool(s, "debugger_profile", { action: "start" })).isError, false);
  const failed = await callTool(s, "debugger_profile", { action: "stop", save: false });
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent.error, "injected stop failure");
  assert.equal(c.calls.at(-1).method, "Profiler.disable");
  assert.equal(s.state().profiling, null);
});

test("W25a: debugger_profile refuses while paused; hitch uses evaluate", async () => {
  const { s, c } = await attached();
  paused(c);
  const refused = await callTool(s, "debugger_profile", { action: "start" });
  assert.equal(refused.isError, true);
  assert.match(refused.structuredContent.error, /Resume before profiling/);
  c.emit("Debugger.resumed");
  c.reply = async (method, params) => {
    if (method === "Runtime.evaluate" && /requestAnimationFrame/.test(params?.expression || "")) {
      return { result: { value: { ok: true, durationMs: 200, thresholdMs: 50, frames: 12, windows: [{ t: 1, durationMs: 60, sinceStartMs: 10 }] } } };
    }
    return {};
  };
  const hitch = await callTool(s, "debugger_profile", { action: "hitch", durationMs: 200 });
  assert.equal(hitch.isError, false);
  assert.equal(hitch.structuredContent.windows[0].durationMs, 60);
  await s.detach();
});

test("W25a: debugger_profile heap counts samples separately from allocation nodes", async t => {
  function node(id, functionName, selfSize, children = []) {
    return { id, callFrame: { functionName, url: "http://127.0.0.1/js/perf/render-rate.js", lineNumber: 0, columnNumber: 0 }, selfSize, children };
  }
  const one = node(1, "(root)", 0, [node(2, "buf", 8192)]);
  const three = node(1, "(root)", 0, [node(2, "small", 1024), node(3, "buf", 5120), node(4, "medium", 2048)]);
  const sizes = [1024, 5120, 2048];
  const singleTop = [["buf js/perf/render-rate.js:1", 8]];
  const cases = [
    { name: "three samples at one node", head: one, ids: [2, 2, 2], count: 3, allocationNodes: 1, top: singleTop },
    { name: "three samples across three nodes", head: three, ids: [2, 3, 4], count: 3, allocationNodes: 3,
      top: [["buf js/perf/render-rate.js:1", 5], ["medium js/perf/render-rate.js:1", 2], ["small js/perf/render-rate.js:1", 1]] },
    { name: "empty sample array", head: one, ids: [], count: 0, allocationNodes: 1, top: singleTop },
    { name: "missing sample array", head: one, count: null, allocationNodes: 1, top: singleTop },
  ];
  for (const { name, head, ids, count, allocationNodes, top } of cases) {
    await t.test(name, async t => {
      const { s, c } = await attached();
      t.after(() => s.detach());
      const profile = { head };
      if (ids) profile.samples = ids.map((nodeId, i) => ({ nodeId, size: sizes[i], ordinal: i + 1 }));
      c.reply = async method => method === "HeapProfiler.stopSampling" ? { profile } : {};
      assert.equal((await callTool(s, "debugger_profile", { action: "start", kind: "heap" })).isError, false);
      const { params } = c.calls.find(call => call.method === "HeapProfiler.startSampling");
      assert.equal(params.includeObjectsCollectedByMinorGC, true, "allocation sampling counts garbage (#6505)");
      assert.equal(params.includeObjectsCollectedByMajorGC, true);
      const stopped = await callTool(s, "debugger_profile", { action: "stop", kind: "heap", save: false });
      assert.equal(stopped.isError, false);
      const { summary, artifact } = stopped.structuredContent;
      assert.equal(summary.samples, count);
      assert.equal(summary.allocationNodes, allocationNodes);
      assert.equal(summary.totalBytes, 8192);
      assert.equal(summary.totalKb, 8);
      assert.deepEqual(summary.top.map(({ name, kb }) => [name, kb]), top);
      assert.equal(artifact, undefined);
    });
  }
});

test("a rejected endpoint is not remembered as the default; a successful connect is", async () => {
  const s = new DebugSession({ discover: async () => { throw Error("ECONNREFUSED"); }, sharedEndpoint: () => null });
  await assert.rejects(s.listTargets("http://127.0.0.1:9333"), /ECONNREFUSED/);
  assert.equal(s.lastEndpoint, null);
  await assert.rejects(s.attach("http://127.0.0.1:9333", "t"), /ECONNREFUSED/);
  assert.equal(s.lastEndpoint, null);
  const row = { type: "page", id: "t", url: "about:blank", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/t" };
  const failing = new DebugSession({ discover: async () => [row], open: async () => { throw Error("socket refused"); }, sharedEndpoint: () => null });
  await assert.rejects(failing.attach("http://127.0.0.1:9222", "t"), /socket refused/);
  assert.equal(failing.lastEndpoint, null);
  const { s: ok } = await attached();
  assert.equal(ok.lastEndpoint, "http://127.0.0.1:9222");
  const listed = new DebugSession({ discover: async () => [row], sharedEndpoint: () => null });
  await listed.listTargets("http://127.0.0.1:9222");
  assert.equal(listed.lastEndpoint, "http://127.0.0.1:9222");
});

test("breakpoint/logpoint URL guidance recommends the query-less form; page-JS tools are annotated destructive", () => {
  const byName = Object.fromEntries(TOOLS.map(t => [t.name, t]));
  for (const name of ["debugger_breakpoint", "debugger_logpoint"]) {
    const url = byName[name].inputSchema.properties.url.description;
    assert.equal(url.startsWith("Script URL WITHOUT the ?v= query (matches the script under any query), or a bare repo path"), true, name);
  }
  for (const name of ["debugger_breakpoint", "debugger_logpoint", "debugger_instances", "debugger_evaluate", "debugger_run"]) {
    assert.equal(byName[name].annotations.readOnlyHint, false, name);
    assert.equal(byName[name].annotations.destructiveHint, true, name);
  }
  assert.equal(byName.debugger_remove_breakpoint.annotations.destructiveHint, false);
  assert.equal(byName.debugger_exceptions.annotations.destructiveHint, false);
});

test("a 70 KB tools/call line gets an id-matched -32600 naming the size, not a null-id parse error (#13046 m3)", () => {
  const pad = "x".repeat(70 * 1024);
  const head = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call",
    params: { name: "debugger_evaluate", arguments: { expression: pad } } });
  const tail = `{"jsonrpc":"2.0","method":"tools/call","params":{"name":"debugger_evaluate","arguments":{"expression":"${pad}"}},"id":"req-9"}`;
  const garbage = "{" + pad; // oversized with no readable id: still the size error, id null
  const r = spawnSync(process.execPath, ["tools/mcp/js-debugger-mcp.mjs"],
    { cwd: ROOT, input: `${head}\n${tail}\n${garbage}\n{not json\n`, encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const replies = r.stdout.trim().split("\n").map(l => JSON.parse(l));
  assert.equal(replies.length, 4, r.stdout.slice(0, 2000));
  const [a, b, c, d] = replies;
  assert.equal(a.id, 7);
  assert.equal(b.id, "req-9");
  assert.equal(c.id, null);
  for (const [x, line] of [[a, head], [b, tail], [c, garbage]]) {
    assert.equal(x.error.code, -32600);
    assert.equal(x.error.message, `request too large (${line.length} chars; limit 64000 chars)`);
  }
  assert.equal(d.id, null);
  assert.equal(d.error.code, -32700);
});
