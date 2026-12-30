/* race-entry-profile.test.mjs — RaceEntryProfile legs, marks, longtask ring.
 *
 * The freeze outside loadTrack is what PERF-OPTIONS-2026-09-16.md measured;
 * this module is the stopwatch that attributes it. Behaviour under test is
 * the profiler itself (would fail before the module existed): begin/lap/mark
 * order, synthetic longtasks sum into blockMs/maxBlockMs, notePresent records
 * warming then ready once, and tickFrame ends the window after ready.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { loadingProbeReady } from "../../tools/shot/loading-probe.mjs";
import { gameSource, symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
const SRC = fs.readFileSync(path.join(ROOT, "js/perf/race-entry-profile.js"), "utf8");

test("loading probe waits past countdown until a ready presentation closes the plate", () => {
  const run = (state, hidden, names) => vm.runInNewContext('(' + loadingProbeReady.toString() + ')()', {
    document: { getElementById: () => ({ hidden }) },
    window: { __apex: { info: () => ({ state }), raceEntryProfile: () => ({ marks: names.map(n => ({ n })) }) } },
  });
  assert.equal(run('count', false, ['handoff:raise']), false);
  assert.equal(run('count', true, ['handoff:raise']), false);
  assert.equal(run('count', false, ['present:ready', 'handoff:lower']), false);
  assert.equal(run('menu', true, ['present:ready', 'handoff:lower']), false);
  assert.equal(run('count', true, ['present:ready', 'handoff:lower-lost']), false);
  assert.equal(run('count', true, ['present:ready', 'handoff:lower']), true);
  assert.equal(run('race', true, ['present:ready', 'handoff:lower']), true);
});

function load(env = {}) {
  const sandbox = { console, performance: { now: () => env.now ?? 1000 }, ...env };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  // IIFE assigns `const RaceEntryProfile` — promote to var so the sandbox sees it.
  vm.runInNewContext(SRC.replace(/^const\b/m, "var"), sandbox, { filename: absSrc("js/perf/race-entry-profile.js") });
  return sandbox.RaceEntryProfile;
}

test("legs match the startRaceBody stopwatch shape", () => {
  let t = 1000;
  const P = load({ performance: { now: () => t } });
  P.begin("startRace");
  t = 1010; P.lap("scenery");
  t = 1050; P.lap("resets");
  t = 2050; P.lap("loadTrack");
  const legs = P.legs();
  assert.equal(legs.length, 3);
  assert.equal(legs[0].n, "scenery"); assert.equal(legs[0].ms, 10);
  assert.equal(legs[1].n, "resets"); assert.equal(legs[1].ms, 40);
  assert.equal(legs[2].n, "loadTrack"); assert.equal(legs[2].ms, 1000);
  const snap = P.snapshot().legs;
  assert.equal(snap.length, 3);
  assert.equal(snap[2].n, "loadTrack");
});

test("marks record handoff / warm / present readiness once", () => {
  let t = 0;
  const P = load({ performance: { now: () => t } });
  P.begin("startRace");
  t = 100; P.mark("handoff:raise");
  t = 200; P.notePresent(true);
  t = 250; P.notePresent(true);   // second warming: ignored
  t = 500; P.notePresent(false);
  t = 550; P.notePresent(false);  // second ready: ignored
  const names = P.snapshot().marks.map((m) => m.n);
  assert.ok(names.includes("begin:startRace"));
  assert.ok(names.includes("handoff:raise"));
  assert.equal(names.filter((n) => n === "present:warming").length, 1);
  assert.equal(names.filter((n) => n === "present:ready").length, 1);
});

test("synthetic longtasks feed blockMs and maxBlockMs", () => {
  const P = load();
  P.begin("startRace");
  P._injectTask(400, 10, "self");
  P._injectTask(1200, 50, "self");
  const s = P.snapshot();
  assert.equal(s.blockMs, 1600);
  assert.equal(s.maxBlockMs, 1200);
  assert.equal(s.longTasks.length, 2);
});

test("tickFrame ends the window two frames after present:ready", () => {
  const P = load();
  P.begin("startRace");
  assert.equal(P.armed(), true);
  P.notePresent(false);
  assert.equal(P.armed(), true);
  P.tickFrame();
  assert.equal(P.armed(), true);
  P.tickFrame();
  assert.equal(P.armed(), false);
  assert.ok(P.snapshot().marks.some((m) => m.n === "end"));
});

test("entry totals count only overlapping task time and drain queued records at close", () => {
  let t = 100, callback;
  const queue = [];
  class Observer {
    constructor(fn) { callback = fn; }
    observe() {}
    takeRecords() { return queue.splice(0); }
    disconnect() { queue.length = 0; }
  }
  const profile = load({ PerformanceObserver: Observer, performance: { now: () => t } });
  profile.begin("race");
  t = 115;
  callback({ getEntries: () => [
    { startTime: 40, duration: 60 },
    { startTime: 20, duration: 90 },
  ] });
  queue.push({ startTime: 120, duration: 60 });
  t = 200;
  profile.end();
  const snapshot = profile.snapshot();
  // The straddling task (20 → 110) keeps its whole 90 ms; blockMs sums only the in-window part (10 + 60).
  assert.deepEqual(Array.from(snapshot.longTasks, task => [task.start, task.ms, task.overlapMs]), [[20, 90, 10], [120, 60, 60]]);
  assert.equal(snapshot.blockMs, 70);
  assert.equal(snapshot.maxBlockMs, 90);
});

// perf hunt 2026-11-24 #6: the clip to winT0 read maxBlockMs 147-237 ms against 246-306 ms seen independently.
test("a task straddling winT0 reports its full duration, its in-window part beside it", () => {
  let cb = null;
  class FakePO { constructor(fn) { cb = fn; } observe() {} disconnect() {} }
  FakePO.supportedEntryTypes = ["longtask"];
  const P = load({ PerformanceObserver: FakePO, performance: { now: () => 1000 } });
  P.begin("race");
  cb({ getEntries: () => [{ startTime: 900, duration: 300, name: "self" }, { startTime: 800, duration: 150, name: "self" }] });
  const s = P.snapshot();
  assert.deepEqual(Array.from(s.longTasks, (k) => [k.start, k.ms, k.overlapMs]), [[900, 300, 200]], "the whole task; one that ended before the window is dropped");
  assert.equal(s.maxBlockMs, 300);
  assert.equal(s.blockMs, 200);
});

test("entry totals include tasks beyond the retained detail limit and reset for the next race", () => {
  let t = 0, callback;
  class Observer {
    constructor(fn) { callback = fn; }
    observe() {}
    disconnect() {}
  }
  const profile = load({ PerformanceObserver: Observer, performance: { now: () => t } });
  profile.begin("race");
  const tasks = Array.from({ length: 65 }, (_, i) => ({ startTime: i * 60, duration: i === 64 ? 90 : 50 }));
  t = 3930;
  callback({ getEntries: () => tasks });
  profile.end();
  const snapshot = profile.snapshot();
  assert.equal(snapshot.longTasks.length, 64);
  assert.equal(snapshot.blockMs, 3290);
  assert.equal(snapshot.maxBlockMs, 90);
  profile.begin("second race");
  assert.equal(profile.snapshot().blockMs, 0);
  assert.equal(profile.snapshot().maxBlockMs, 0);
});

test("PerformanceObserver longtask entries are recorded when supported", () => {
  let cb = null;
  class FakePO {
    constructor(fn) { cb = fn; }
    observe() {}
    disconnect() { cb = null; }
  }
  FakePO.supportedEntryTypes = ["longtask"];
  const P = load({ PerformanceObserver: FakePO, performance: { now: () => 1000 } });
  P.begin("x");
  assert.equal(P.supported(), true);
  assert.ok(cb);
  cb({
    getEntries: () => [
      { startTime: 1005, duration: 800, name: "self" },
      { startTime: 100, duration: 50, name: "self" }, // before window — dropped
    ],
  });
  const s = P.snapshot();
  assert.equal(s.longTasks.length, 1);
  assert.equal(s.longTasks[0].ms, 800);
  P.end();
  assert.equal(P.armed(), false);
});

test("menu entry session stays armed through present:ready and resumes into startRace", () => {
  let t = 0;
  const P = load({ performance: { now: () => t } });
  P.beginUi("race");
  P.mark("flyby:start");
  P.notePresent(false);
  P.tickFrame();
  P.tickFrame();
  P.tickFrame();
  assert.equal(P.armed(), true, "present:ready must not end the menu-entry window");
  P.continueWindow("startRace");
  const names = P.snapshot().marks.map((m) => m.n);
  assert.ok(names.includes("entry:race"));
  assert.ok(names.includes("flyby:start"));
  assert.ok(names.includes("begin:startRace"));
  assert.equal(P.snapshot().entry, "race");
});

test("beginUi + afterPaint + continueWindow keep UI cover marks into startRace", async () => {
  let t = 0;
  const P = load({ performance: { now: () => t } });
  P.beginUi("uiStart");
  assert.equal(P.armed(), true);
  assert.ok(P.snapshot().marks.some((m) => m.n === "begin:uiStart"));
  t = 10;
  const painted = P.afterPaint();
  await painted;
  const names = P.snapshot().marks.map((m) => m.n);
  assert.ok(names.includes("ui:cover"));
  assert.ok(names.includes("ui:painted"));
  t = 20;
  P.continueWindow("startRace");
  const after = P.snapshot().marks.map((m) => m.n);
  assert.ok(after.includes("begin:uiStart"), "UI window not wiped");
  assert.ok(after.includes("ui:painted"), "cover→paint marks survive into startRace");
  assert.ok(after.includes("begin:startRace"));
  P.beginUi("uiStart");
  assert.ok(P.snapshot().marks.some((m) => m.n === "ui:tap"), "second tap while armed marks ui:tap");
});

test("continueWindow restarts the leg clock: the body's first lap is not the garage-out and flyby", () => {
  let t = 0;
  const P = load({ performance: { now: () => t } });
  P.beginUi("uiStart");
  t = 9000;   // garage-out, flyby and intro build under the UI window
  P.continueWindow("startRace");
  t = 9010; P.lap("scenery");
  t = 9060; P.lap("resets");
  assert.equal(JSON.stringify(P.snapshot().legs.map((l) => [l.n, l.ms])), JSON.stringify([["scenery", 10], ["resets", 50]]));
});

test("continueWindow after a finished beginUi window calls begin(): sawReady resets so the next race can end", () => {
  let t = 0;
  const P = load({ performance: { now: () => t } });
  P.beginUi("uiStart");
  t = 100;
  P.notePresent(false);
  P.continueWindow("startRace");
  P.clearMenuEntrySession();
  t = 120; P.tickFrame();
  t = 140; P.tickFrame();
  assert.equal(P.armed(), false, "first entry window ends after ready + two frames");
  assert.ok(P.snapshot().windowMs >= 140, "finished window kept its span");
  const marksBefore = P.snapshot().marks.map((m) => m.n);
  assert.ok(marksBefore.some((n) => /^entry:/.test(n)));
  t = 5000;
  P.continueWindow("startRace");
  assert.equal(P.armed(), true);
  assert.equal(P.snapshot().marks.some((m) => /^entry:/.test(m.n)), false,
    "begin() cleared the previous entry: marks");
  assert.ok(P.snapshot().marks.some((m) => m.n === "begin:startRace"));
  P.notePresent(false);
  assert.ok(P.snapshot().marks.some((m) => m.n === "present:ready"));
  t = 5010; P.tickFrame();
  t = 5020; P.tickFrame();
  assert.equal(P.armed(), false, "second entry can still end");
});

test("manifest lists the module before quality-preset (load order)", () => {
  const man = fs.readFileSync(path.join(ROOT, "tools/manifest.cjs"), "utf8");
  const a = man.indexOf('"js/perf/race-entry-profile.js"');
  const b = man.indexOf('"js/perf/quality-preset.js"');
  assert.ok(a > 0 && b > a, "race-entry-profile must be in FULL ahead of quality-preset");
});

test("requestWarm / raiseHandoff / span / afterPresent keep game.js thin", () => {
  const P = load();
  P.begin("startRace");
  let warmed = 0;
  P.requestWarm({ warm() { warmed++; } }, false);
  assert.equal(warmed, 1);
  assert.ok(P.snapshot().marks.some((m) => m.n === "warm:request"));
  P.requestWarm({ warm() { warmed++; } }, true);
  assert.equal(warmed, 1);
  assert.ok(P.snapshot().marks.some((m) => m.n === "warm:skipped-menu"));
  let handoffs = 0, stops = 0;
  const screen = {
    phase: () => "handoff",
    handoff() { handoffs++; },
    stop() { stops++; },
  };
  P.raiseHandoff(screen);
  assert.equal(handoffs, 1);
  let ran = 0;
  P.span("warmCarAssets", () => { ran++; });
  assert.equal(ran, 1);
  const names = P.snapshot().marks.map((m) => m.n);
  assert.ok(names.includes("warmCarAssets:start"));
  assert.ok(names.includes("warmCarAssets:end"));
  P.afterPresent(screen, { warming: () => false });
  assert.equal(stops, 1);
  assert.ok(P.snapshot().marks.some((m) => m.n === "handoff:lower"));
});

test("afterPresent lowers handoff on ctxLost even while warming (race-start fail-fast)", () => {
  // Without this, a lost device left warming() true / begin() false and never
  // reached afterPresent — HUD Wave 3 surveys hung on "race start never completes".
  const P = load();
  P.begin("startRace");
  let stops = 0;
  const screen = { phase: () => "handoff", stop() { stops++; } };
  const gfx = {
    warming: () => true,
    backendState: () => ({ ctxLost: true }),
  };
  P.afterPresent(screen, gfx, true);
  assert.equal(stops, 1);
  assert.ok(P.snapshot().marks.some((m) => m.n === "handoff:lower-lost"));
});

const ENTRY_SRC = fs.readFileSync(path.join(ROOT, "js/race/session-entry.js"), "utf8");

test("hidden mirror preparation keeps the handoff up until its main present", () => {
  const P = load();
  P.begin("startRace");
  let stops = 0;
  const screen = { phase: () => "handoff", stop() { stops++; } };
  const gfx = { warming: () => false };
  P.afterPresent(screen, gfx, true);
  P.afterPresent(screen, gfx, true);
  assert.equal(stops, 0);
  assert.ok(!P.snapshot().marks.some((m) => m.n === "present:ready"));
  P.afterPresent(screen, gfx, false);
  assert.equal(stops, 1);
  assert.ok(P.snapshot().marks.some((m) => m.n === "handoff:lower"));
});

test("race-entry ticks pump input and network while holding physics and governor", () => {
  const source = gameSource();
  const start = source.indexOf("function tickBody(now) {");
  const end = source.indexOf("  if ((paused || UiExperience.resumeHolding(dt)) && !netPlay.active())", start);
  const calls = [];
  let preparing = true, warming = false;
  const ctx = {
    lastFrame: 100, paused: false, raceRestarting: false, state: "count", _poseAt: null,
    mirrorPass: { preparing: () => preparing }, gfx: { warming: () => warming },
    FieldLod: { updateModelBudget: dt => calls.push(["modelBudget", dt]) },
    PerfGov: { tick: dt => calls.push(["governor", dt]) }, RenderRate: { drew: () => true }, scheduleGfxResize: {},
    performance: { now: () => 260 }, PerfSpans: { begin() {}, end() {} },
    Input: { poll: () => calls.push("input"), clearEdges: () => calls.push("clear") },
    BrakeCue: { tick() {} }, onboard: { tick() {} },
    director: { tick() {} },
    netPlay: { tick: () => calls.push("network") },
    render: dt => calls.push(["render", dt]),
  };
  vm.runInNewContext(source.slice(start, end) + 'throw new Error("physics reached");\n}', ctx);
  ctx.tickBody(200);
  assert.deepEqual(calls, ["input", "network", "clear", ["render", 0]]);
  assert.equal(ctx.lastFrame, 260, "preparation time must not accumulate into the next tick");
  preparing = false;
  assert.throws(() => ctx.tickBody(276), /physics reached/);
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === "governor" && call[1] === 16));
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === "modelBudget" && call[1] === 16));
  preparing = true;
  calls.length = 0; warming = true;
  ctx.tickBody(300);
  assert.deepEqual(calls, ["input", "network", "clear"], "compiler keeps renderer ownership");
  warming = false; preparing = false;
  assert.throws(() => ctx.tickBody(316), /physics reached/);
  assert.ok(calls.some(call => Array.isArray(call) && call[0] === "governor"));
});

test("hiding or leaving the page cancels preparation when animation frames stop", () => {
  // Lifecycle listeners live in PlatformSession.wireLifecycle (extracted from game.js).
  const source = fs.readFileSync(path.join(ROOT, "js/ui/platform-session.js"), "utf8");
  const start = source.indexOf('document.addEventListener("visibilitychange", () => {');
  const end = source.indexOf("// LOSING FOCUS", start);
  assert.ok(start >= 0 && end > start, "PlatformSession wireLifecycle visibilitychange block");
  const handlers = {}, calls = [];
  const ctx = {
    document: { hidden: false, addEventListener: (name, fn) => { handlers[name] = fn; } },
    window: { addEventListener: (name, fn) => { handlers[name] = fn; } },
    G: { state: "count", netPlay: { active: () => false } },
    disarmProbeOnLeave() {},
    cancelMirrorPrep: () => calls.push("cancel"),
    setPaused: () => calls.push("pause"), netStarting: () => false,
    PerfGov: { sentinelArm() {}, sentinelResume() {} },
    raceWakeLock: { wanted: () => false, hold() {} },
    clearInterval() {}, setInterval() { return 1; },
  };
  const helpers = source.slice(source.indexOf("const live = () =>"), source.indexOf("function wireLifecycle() {"));
  vm.runInNewContext(helpers + source.slice(start, end), ctx);
  handlers.visibilitychange();
  assert.deepEqual(calls, []);
  ctx.document.hidden = true;
  handlers.visibilitychange();
  assert.deepEqual(calls, ["cancel", "pause"]);
  calls.length = 0; ctx.document.hidden = false;
  handlers.pagehide();
  assert.deepEqual(calls, ["cancel"]);
});

function profileDeferred() {
  let resolve, reject;
  const promise = new Promise((r, j) => { resolve = r; reject = j; });
  return { promise, resolve, reject };
}

test("a superseded asynchronous preparation cannot mark the next entry", async () => {
  const P = load(), held = profileDeferred();
  P.begin("old");
  const pending = P.spanAsync("mirrorPrepare", () => held.promise);
  P.begin("new");
  held.resolve();
  await pending;
  assert.deepEqual(Array.from(P.snapshot().marks, m => m.n), ["begin:new"]);
});

function profileSessionHarness() {
  const observers = [], failures = [];
  class FakeObserver {
    constructor(callback) { this.callback = callback; this.disconnects = 0; observers.push(this); }
    observe() {}
    disconnect() { this.disconnects++; }
  }
  FakeObserver.supportedEntryTypes = ["longtask"];
  const P = load({ PerformanceObserver: FakeObserver, performance: { now: () => 1000 } });
  const context = {};
  vm.runInNewContext(ENTRY_SRC.replace(/^const\b/m, "var"), context,
    { filename: absSrc("js/race/session-entry.js") });
  const entry = context.SessionEntry.create();
  function start(key, { body = () => true, valid = () => true } = {}) {
    const held = profileDeferred(), entered = profileDeferred();
    const prepare = () => { entered.resolve(); return held.promise; };
    const fail = (e) => failures.push(e);
    const request = P.runSession(entry, key, prepare, body, valid, fail);
    return { request, entered: entered.promise, held, prepare, body, valid, fail };
  }
  const idle = { phase: () => "idle", stop() { assert.fail("no handoff to stop"); } };
  return { P, entry, observers, failures, start, idle };
}

test("runSession duplicates retain latch identity, marks, and a single observer", async () => {
  const h = profileSessionHarness(), a = h.start("same");
  const duplicate = () => h.P.runSession(h.entry, "same", a.prepare, a.body, a.valid, a.fail);
  assert.strictEqual(duplicate(), a.request, "duplicate before preparation shares the original promise");
  await a.entered;
  h.P.mark("keep-this-mark");
  assert.strictEqual(duplicate(), a.request, "duplicate during preparation shares the original promise");
  assert.equal(h.observers.length, 1);
  assert.equal(h.observers[0].disconnects, 0);
  assert.ok(h.P.snapshot().marks.some((m) => m.n === "keep-this-mark"));
  assert.equal(h.P.snapshot().marks.filter((m) => m.n === "begin:startRace").length, 1);
  a.held.resolve();
  assert.equal(await a.request, true);
  h.P.end();
});

test("runSession cancellation disconnects the observer without committing", async () => {
  const h = profileSessionHarness();
  let commits = 0;
  const a = h.start("cancel", { body: () => { commits++; } });
  await a.entered;
  h.entry.cancel(); a.held.resolve();
  assert.equal((await a.request).kind, "canceled");
  assert.equal(commits, 0);
  assert.equal(h.P.armed(), false);
  assert.equal(h.observers[0].disconnects, 1);
  assert.equal(h.failures.length, 0, "superseded cancellation does not invoke recovery");
});

test("an older prerequisite settlement cannot end or append marks to the newer window", async () => {
  const h = profileSessionHarness(), a = h.start("old");
  await a.entered;
  const b = h.start("new"); await b.entered;
  h.P.mark("new-owner");
  const before = h.P.snapshot().marks.map((m) => m.n);
  a.held.resolve();
  assert.equal((await a.request).kind, "canceled");
  assert.equal(h.P.armed(), true);
  assert.deepEqual(h.P.snapshot().marks.map((m) => m.n), before);
  assert.equal(h.observers.length, 2);
  assert.equal(h.observers[0].disconnects, 1);
  assert.equal(h.observers[1].disconnects, 0);
  b.held.resolve(); assert.equal(await b.request, true);
  assert.equal(h.P.snapshot().marks.filter((m) => m.n === "ensureScenery:end").length, 1);
  h.P.end();
});

test("an older rejected prerequisite cannot end the newer window", async () => {
  const h = profileSessionHarness(), a = h.start("old"); await a.entered;
  const b = h.start("new"); await b.entered;
  a.held.reject(new Error("old prerequisite failure"));
  assert.equal((await a.request).kind, "canceled");
  assert.equal(h.P.armed(), true);
  assert.equal(h.observers[1].disconnects, 0);
  assert.equal(h.failures.length, 0);
  b.held.resolve(); await b.request; h.P.end();
});

test("observer callbacks are conservatively scoped to the owning generation", async () => {
  // Synthetic callback delivery checks ownership, not browser scheduling behavior.
  const h = profileSessionHarness(), a = h.start("old"); await a.entered;
  const b = h.start("new"); await b.entered;
  const records = { getEntries: () => [{ startTime: 1000, duration: 75, name: "self" }] };
  h.observers[0].callback(records);
  assert.equal(h.P.snapshot().longTasks.length, 0);
  h.observers[1].callback(records);
  assert.equal(h.P.snapshot().longTasks.length, 1);
  assert.equal(h.P.snapshot().blockMs, 75);
  a.held.resolve(); await a.request;
  b.held.resolve(); await b.request; h.P.end();
});

test("stageTable and diffStages summarise span legs for probes", () => {
  let t = 0;
  const P = load({ performance: { now: () => t }, PerfGov: { softwareRaster: () => true } });
  P.begin("race");
  t = 50;
  P.mark("awaitIntroWarm:start");
  t = 1050;
  P.mark("awaitIntroWarm:end");
  P.lap("afterWarm");
  t = 1100;
  P.lap("loadTrack");
  const table = P.stageTable();
  assert.equal(table.entry, "race");
  assert.equal(table.budgetMs, 45000);
  assert.ok(table.stages.some((r) => r.n === "awaitIntroWarm" && r.ms === 1000));
  assert.ok(table.stages.some((r) => r.n === "loadTrack" && r.ms === 50));
  const other = { legs: [{ n: "loadTrack", ms: 10 }], marks: [{ n: "awaitIntroWarm:start", t: 0 }, { n: "awaitIntroWarm:end", t: 40 }] };
  const diff = P.diffStages(P.snapshot(), other);
  assert.ok(diff.rows.some((r) => r.n === "awaitIntroWarm" && r.deltaMs > 900));
});

test("nested spans report selfMs: gridCountdown minus the car warm it encloses (#3674)", () => {
  const P = load({ performance: { now: () => 0 } });
  // startRaceBody's shape, measured on the Monza night cold entry: grid encloses the car warm and debris prime.
  const marks = [[0, "gridCountdown:start"], [22, "warmCarAssets:start"], [3934, "warmCarAssets:end"],
    [3934, "debrisPrime:start"], [3936, "debrisPrime:end"], [3936, "gridCountdown:end"],
    [3940, "mirrorPrepare:start"], [3941, "programWarm:start"], [3960, "programWarm:end"], [3962, "mirrorPrepare:end"],
    [3970, "open:start"]].map(([t, n]) => ({ n, t }));
  const rows = P.stagesFromSnapshot({ legs: [{ n: "loadTrack", ms: 5 }], marks });
  const row = (n) => rows.find((r) => r.n === n);
  assert.equal(row("gridCountdown").ms, 3936);
  assert.equal(row("gridCountdown").selfMs, 22, "the grid's own work, not the car warm again");
  assert.equal(row("warmCarAssets").selfMs, 3912);
  assert.equal(row("mirrorPrepare").selfMs, 3);
  assert.equal(row("programWarm").selfMs, 19);
  assert.equal(row("open").selfMs, undefined, "an open span has no self time");
  assert.equal(row("loadTrack").selfMs, undefined, "legs are sequential already");
  const sum = rows.filter((r) => r.selfMs != null).reduce((s, r) => s + r.selfMs, 0);
  assert.equal(sum, 3936 + 22, "selfMs sums to the covered time, counted once");
});

test("selfMs subtracts the union of crossing siblings, nested children and touching ranges", () => {
  const P = load({ performance: { now: () => 0 } });
  const marks = [
    [0, "introPrepare:start"], [10, "introPlan:start"], [10, "planSlice:start"],
    [30, "planSlice:end"], [50, "lampBake:start"], [80, "introPlan:end"],
    [120, "lampBake:end"], [120, "upload:start"], [140, "upload:end"],
    [160, "open:start"], [200, "introPrepare:end"],
  ].map(([t, n]) => ({ n, t }));
  const rows = P.stagesFromSnapshot({ marks });
  const row = (n) => rows.find((r) => r.n === n);
  assert.equal(row("introPrepare").ms, 200);
  assert.equal(row("introPrepare").selfMs, 70, "inside ranges cover 10 to 140 once");
  assert.equal(row("introPlan").selfMs, 50, "same-start contained step covers 20 ms");
  assert.equal(row("lampBake").selfMs, 70, "its overlap with introPlan is still part of the lamp span");
  assert.equal(row("open").selfMs, undefined);
});

test("software GL reports span starts to the progress sink", () => {
  let t = 0;
  const labels = [];
  const P = load({ performance: { now: () => t }, PerfGov: { softwareRaster: () => true } });
  P.beginUi("race");
  P.setProgressSink((label) => labels.push(label));
  P.mark("introPrepare:start");
  P.mark("introPrepare:end");
  assert.deepEqual(labels, ["Prepare", "Prepare"]);
});

test("introBudgetLeft reaches 0 after the soft budget elapses", () => {
  let t = 1;   // snapshot.budgetLeftMs is null when introBudgetT0 is 0 (falsy stamp)
  const P = load({ performance: { now: () => t }, PerfGov: { softwareRaster: () => true } });
  P.begin("race");
  assert.equal(P.introBudgetLeft(), 45000);
  assert.equal(P.snapshot().budgetLeftMs, 45000);
  t = 45002;
  assert.equal(P.introBudgetLeft(), 0);
  assert.equal(P.snapshot().budgetLeftMs, 0);
});

test("intro budget uses the hardware ceiling when softwareRaster is false", () => {
  let t = 10;
  const P = load({ performance: { now: () => t }, PerfGov: { softwareRaster: () => false } });
  P.begin("race");
  assert.equal(P.introBudgetLeft(), 120000);
  assert.equal(P.snapshot().budgetMs, 120000);
  t = 50010;
  assert.equal(P.introBudgetLeft(), 70000);
});

test("re-arming after a software race picks the hardware intro budget", () => {
  let t = 0;
  let soft = true;
  const P = load({
    performance: { now: () => t },
    PerfGov: { softwareRaster: () => soft },
  });
  P.begin("softRace");
  assert.equal(P.snapshot().budgetMs, 45000);
  t = 50000;
  assert.equal(P.introBudgetLeft(), 0);
  soft = false;
  P.begin("hardRace");
  assert.equal(P.snapshot().budgetMs, 120000);
  assert.equal(P.introBudgetLeft(), 120000);
  t = 60000;
  assert.equal(P.introBudgetLeft(), 110000);
});

test("successful completion waits for presentation even when no handoff exists", async () => {
  const h = profileSessionHarness(), a = h.start("success"); await a.entered;
  h.P.afterPresent(h.idle, { warming: () => false });
  h.P.afterPresent(h.idle, { warming: () => false });
  assert.equal(h.P.armed(), true);
  assert.equal(h.P.snapshot().marks.some((m) => m.n === "present:ready"), false,
    "menu presents during preparation cannot complete race-entry profiling");
  a.held.resolve(); assert.equal(await a.request, true);
  assert.equal(h.P.armed(), true, "promise completion is distinct from presentation");
  assert.ok(h.P.snapshot().marks.some((m) => m.n === "session:committed"));
  h.P.afterPresent(h.idle, { warming: () => true });
  h.P.afterPresent(h.idle, { warming: () => true });
  assert.equal(h.P.armed(), true);
  assert.equal(h.P.snapshot().marks.filter((m) => m.n === "present:warming").length, 1);
  h.P.afterPresent(h.idle, { warming: () => false });
  assert.equal(h.P.armed(), true, "first ready present retains the existing frame tail");
  h.P.afterPresent(h.idle, { warming: () => false });
  assert.equal(h.P.armed(), false);
  assert.equal(h.P.snapshot().marks.filter((m) => m.n === "present:ready").length, 1);
  assert.equal(h.observers[0].disconnects, 1);
});

test("a raised handoff observes ready presentation before an asynchronous body settles", async () => {
  const h = profileSessionHarness(), bodyHeld = profileDeferred(), bodyEntered = profileDeferred();
  let phase = "idle", stops = 0;
  const screen = {
    phase: () => phase,
    handoff() { phase = "handoff"; },
    stop() { phase = "idle"; stops++; },
  };
  const a = h.start("handoff", { body: () => {
    h.P.raiseHandoff(screen); bodyEntered.resolve(); return bodyHeld.promise;
  } });
  await a.entered; a.held.resolve(); await bodyEntered.promise;
  h.P.afterPresent(screen, { warming: () => true });
  assert.equal(stops, 0);
  h.P.afterPresent(screen, { warming: () => false });
  assert.equal(stops, 1);
  assert.equal(h.P.armed(), true);
  h.P.afterPresent(screen, { warming: () => false });
  assert.equal(h.P.armed(), false);
  bodyHeld.resolve(true); await a.request;
  assert.equal(h.P.armed(), false, "later success must not re-arm a completed window");
});

test("false commit, invalid settings, and failures release only their active observer", async () => {
  for (const mode of ["false", "invalid", "prepare-fails", "body-fails"]) {
    const h = profileSessionHarness();
    const a = h.start(mode, {
      valid: () => mode !== "invalid",
      body: () => {
        if (mode === "body-fails") throw new Error(mode);
        return mode === "false" ? false : true;
      },
    });
    await a.entered;
    if (mode === "prepare-fails") a.held.reject(new Error(mode)); else a.held.resolve();
    if (mode.endsWith("fails")) await assert.rejects(a.request, new RegExp(mode));
    else if (mode === "invalid") assert.equal((await a.request).kind, "canceled");
    else assert.equal(await a.request, false);
    assert.equal(h.P.armed(), false, mode);
    assert.equal(h.observers[0].disconnects, 1, mode);
    assert.equal(h.P.snapshot().marks.filter((m) => m.n === "end").length, 1, mode);
    assert.equal(h.failures.length, mode === "false" ? 0 : 1, mode + ": recovery runs once");
  }
});

test("ended duration stays fixed and a new window resets its terminal clock", () => {
  let t = 1000;
  const P = load({ performance: { now: () => t } });
  P.begin("race"); t = 1500; P.end();
  assert.equal(P.snapshot().windowMs, 500);
  t = 61500; P.end(); assert.equal(P.snapshot().windowMs, 500);
  P.begin("next"); t += 20; assert.equal(P.snapshot().windowMs, 20);
  P.end(); t += 1000; assert.equal(P.snapshot().windowMs, 20);
});

// game.js's G and loadingScreen live inside its async IIFE: another script can never read them
// by name, so stallHandoffCover's countdown / loading-phase / software-GL legs were dead in the
// browser while a VM that injected a global G passed. This sandbox injects NO G or loadingScreen.
test("stallHandoffCover reads game state and loading phase through bindGame, never a bare global", () => {
  let state = "menu", phase = "", soft = false;
  const P = load({ PerfGov: { softwareRaster: () => soft } });
  assert.equal(P.stallHandoffCover(), false, "nothing bound, nothing armed: no cover");
  P.bindGame({ state: () => state, loadPhase: () => phase });
  state = "count";
  assert.equal(P.stallHandoffCover(), true, "the countdown is a handoff cover");
  state = "menu";
  for (const ph of ["handoff", "busy", "build", "garage", "prep"]) {
    phase = ph;
    assert.equal(P.stallHandoffCover(), true, `loading phase ${ph} is a cover`);
  }
  phase = "idle";
  assert.equal(P.stallHandoffCover(), false);
  // Software GL: the race's intro budget is a cover while it lasts.
  soft = true; state = "race";
  assert.ok(P.introBudgetLeft() > 0, "the software intro budget is open");
  assert.equal(P.stallHandoffCover(), true, "software GL race inside the intro budget");
  // The readback defer must NOT take that leg: a software-GL capture in the race's first 45 s read an
  // unread #game-soft (camera.spec "chase presented meaningful pixels", hud-mirror GLX glass bands 0; #5296).
  assert.equal(P.readbackCover(), false, "a live software-GL race is no readback cover");
  state = "count";
  assert.equal(P.readbackCover(), true, "the countdown still defers readback");
  state = "race";
  soft = false;
  assert.equal(P.stallHandoffCover(), false, "hardware GL race: no cover");
  P.bindGame({ state: () => { throw new Error("mid-boot"); } });
  assert.equal(P.stallHandoffCover(), false, "a probe that throws is no cover");
});

// COMPILE IN P2, NEVER P3 (#6609 step 9, #7918 m5): RACE! may wait on the menu's warm; a warm it starts is the
// fallback, noted by the intro (noteFallback) and carried on raceEntryStages().compile.
test("compileVerdict: a menu-warmed entry holds P2; a warm inside the window does not", () => {
  const P = load();
  const v = (names, fallback = null) => ({ ...P.compileVerdict({ fallback, marks: names.map((n, i) => ({ n, t: i * 10 })) }) });   // out of the VM realm
  assert.deepEqual(v(["entry:race", "introGarage:start", "warm:skipped-menu", "introGarage:end"]),
    { fallback: null, raceWarms: 0, waitMs: 0, postDropped: 0, held: true });
  assert.deepEqual(v(["entry:race"], "unbuilt"), { fallback: "unbuilt", raceWarms: 0, waitMs: 0, postDropped: 0, held: false });
  const leak = v(["entry:race", "warm:where:loading", "warm:where:race"]);
  assert.equal(leak.raceWarms, 2);
  assert.equal(leak.held, false, "a warm that ran inside the entry window is P3 compile, noted or not");
  // Shaders: the time RACE! spent waiting on a warm (awaitIntroWarm spans, summed).
  assert.equal(v(["awaitIntroWarm:start", "awaitIntroWarm:end", "x", "awaitIntroWarm:start", "awaitIntroWarm:end"]).waitMs, 20);
  assert.deepEqual({ ...P.compileVerdict(null) }, { fallback: null, raceWarms: 0, waitMs: 0, postDropped: 0, held: true });
});

test("compileVerdict.postDropped: the post jobs the newest warm left at its deadline, sticky into the window (#13708)", () => {
  const P = load();
  const pj = (total, completed, deadlineJob) => ({ where: "menu", postJobs: { total, completed, deadlineJob } });
  // A menu warm drops 3 of 16 jobs before any window opens: the next begin() adopts the note.
  P.noteWarm(pj(16, 13, 13));
  P.begin("race");
  assert.equal(P.snapshot().postDropped, 3);
  assert.equal(P.compileVerdict(P.snapshot()).postDropped, 3);
  P.end();
  // A later full menu warm compiled them: the next window starts clean.
  P.noteWarm(pj(16, 16, null));
  P.begin("race");
  assert.equal(P.compileVerdict(P.snapshot()).postDropped, 0);
  // A warm inside the window that drops jobs is marked and counted.
  P.noteWarm({ ...pj(10, 4, 4), where: "race" });
  const s = P.snapshot();
  assert.equal(s.postDropped, 6);
  assert.ok(s.marks.some((m) => m.n === "warm:post-deadline"));
  // A warm with no post stage (postJobs null) says nothing about the dropped jobs.
  P.noteWarm({ where: "race", postJobs: null });
  assert.equal(P.snapshot().postDropped, 6);
  P.end();
});

test("noteFallback survives the window opening AFTER the intro (startRaceFromSheet, real race, designer)", () => {
  let t = 1000;
  const P = load({ performance: { now: () => t } });
  P.noteFallback("unwarmed");             // introWarm, unarmed: no beginUi on these routes
  t = 1050; P.continueWindow("startRace");  // runSession: not a UI handoff, so begin()
  P.noteFallback("race");                 // the first note wins
  t = 1100;
  const c = P.stageTable().compile;
  assert.equal(c.fallback, "unwarmed", "the note made before begin() reaches the verdict");
  assert.equal(c.held, false);
  P.end(); P.begin("startRace");
  assert.equal(P.stageTable().compile.fallback, null, "adopted once: the next window starts clean");
});

test("the START tap's window owns its notes; an abandoned intro's note does not leak into it", () => {
  const P = load();
  P.noteFallback("unbuilt");   // an intro cancelled before any window opened
  P.beginUi("race");
  assert.equal(P.stageTable().compile.fallback, null);
  P.noteFallback("unwarmed");
  const c = P.stageTable().compile;
  assert.equal(c.fallback, "unwarmed");
  assert.ok(P.snapshot().marks.some((m) => m.n === "warm:fallback:unwarmed"), "armed: also a mark on the timeline");
});

test("startRaceBody's warm request is the race fallback; game.js notes the intro fallbacks", () => {
  const P = load();
  P.begin("startRace");
  let warmed = 0;
  P.requestWarm({ warm: () => warmed++ }, false);
  assert.equal(warmed, 1);
  assert.equal(P.stageTable().compile.fallback, "race");
  assert.match(symbolSource("function introWarm(go)"), /if \(cold\) \{ RaceEntryProfile\.noteFallback\("unwarmed"\)/,
    "the cold branch (built, never warmed) notes RACE!'s warm");
  assert.match(symbolSource("function introBuild(go)"), /RaceEntryProfile\.noteFallback\("unbuilt"\)/,
    "a RACE! with no menu world notes its build and warm");
});

test("a cancelled or failed UI intro closes its window: the retry's beginUi gets a fresh winT0 (#10519 T1)", () => {
  // game.js cancelIntro (failed() reaches it too) calls abandonUi.
  const env = { now: 1000 };
  const P = load({ performance: { now: () => env.now } });
  P.beginUi("race");
  assert.equal(P.armed(), true);
  assert.equal(P.snapshot().winT0, 1000);
  env.now = 9000;
  P.abandonUi();
  assert.equal(P.armed(), false, "the window closed on cancel");
  assert.equal(P.menuEntrySession(), false);
  env.now = 20000;
  P.beginUi("race");
  assert.equal(P.armed(), true);
  assert.equal(P.snapshot().winT0, 20000, "a fresh window, not the abandoned tap's");
  // Once startRace's runSession took the handoff (continueWindow), runSession owns end(): abandonUi is a no-op.
  P.continueWindow("startRace");
  P.abandonUi();
  assert.equal(P.armed(), true);
});
