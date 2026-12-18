/* menu-quit-tail.test.mjs — MenuQuitTail.afterOverlay only needs the deps it reads.
 *
 * Run: node --test tests/unit/menu-quit-tail.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
const SRC = readFileSync(join(ROOT, "js/perf/menu-quit-tail.js"), "utf8");

function load() {
  const calls = { setFlow: [], consume: 0, career: 0, tyre: null };
  const docEl = { dataset: { team: "mclaren" } };
  const ctx = {
    Object, Array, String, RegExp, location: { hash: "" },
    document: { documentElement: docEl },
    MenuTeardown: undefined,
  };
  const MenuQuitTail = vm.runInNewContext(SRC + "\n;MenuQuitTail", ctx, {
    filename: absSrc("js/perf/menu-quit-tail.js"),
  });
  const deps = {
    _doc: docEl,
    mirrorPass: { cancelPreparation() { calls.mirror = true; } },
    stormFx: { _ltNextT: 1, _thunderT: 2 },
    setFlow(v) { calls.setFlow.push(v); },
    session: "quali",
    tyres: { setLevel(v) { calls.tyre = v; } },
    raceTyreWear: 0.4,
    IncidentSim: { reset() { calls.inc = true; } },
    DebrisWorld: { reset() { calls.deb = true; } },
    SeasonCal: { load() { return { round: 0 }; }, hasProgress() { return false; }, rounds() { return 24; } },
    season: null,
    $() { return { hidden: true }; },
    refreshCareerButton() { calls.career++; },
    CustomTracks: { consumeTrackHash() { calls.consume++; } },
    ensureNet() { return Promise.resolve(false); },
    netLobby: { openFromUrl() {} },
  };
  MenuQuitTail.wire(deps);
  return { MenuQuitTail, deps, calls };
}

test("afterOverlay resets session flow without needing forgetGp or unused wire fields", () => {
  const { MenuQuitTail, deps, calls } = load();
  assert.equal("team" in deps._doc.dataset, true);
  MenuQuitTail.afterOverlay("ignored");
  assert.equal(calls.mirror, true);
  assert.equal(deps.stormFx._ltNextT, 0);
  assert.equal(deps.stormFx._thunderT, -1);
  assert.deepEqual(calls.setFlow, ["gp"]);
  assert.equal(deps.session, "race");
  assert.equal(calls.tyre, 0.4);
  assert.equal(calls.inc, true);
  assert.equal(calls.deb, true);
  assert.equal(calls.consume, 1);
  assert.equal(calls.career, 1);
  assert.equal("team" in deps._doc.dataset, false);
});

// MenuTeardown (js/perf/menu-teardown.js): endQuit releases QUIT two frames later. A new quit inside that
// window must keep its own QUIT bit, or software GL loses the readback cover mid-quit (#4550 B6 finding 2).
test("MenuTeardown: a stale endQuit release does not clear a newer quit's cover", () => {
  const raf = [];
  const ctx = {
    PerfGov: { softwareRaster: () => true },
    requestAnimationFrame: (fn) => raf.push(fn),
    setTimeout: () => 1, clearTimeout: () => {},
    performance: { now: () => 0 },
    document: { getElementById: () => null },
  };
  const MT = vm.runInNewContext(readFileSync(join(ROOT, "js/perf/menu-teardown.js"), "utf8") + "\n;MenuTeardown", ctx,
    { filename: absSrc("js/perf/menu-teardown.js") });
  const flush = () => { while (raf.length) raf.shift()(); };
  MT.beginQuit();
  assert.equal(MT.cover(), true);
  MT.endQuit();
  MT.beginQuit();   // a second quit before the two-frame release ran
  flush();
  assert.equal(MT.cover(), true, "the second quit keeps its QUIT bit");
  assert.equal(MT.quitReadbackDefer(), true);
  MT.endQuit();
  flush();
  assert.equal(MT.cover(), false, "its own endQuit still releases");
});

// quitToMenu(then) (F1 of RUNTIME-HUNT-MODES-2026-11-25): on software GL the tail is deferred, and `then`
// runs only once the tail and endQuit have, so a screen opened from it is not reset to flow "gp" by the tail.
test("MenuTeardown.deferQuitTail runs its continuation after the deferred tail", () => {
  const raf = [], timers = [], order = [];
  const ctx = {
    PerfGov: { softwareRaster: () => true },
    requestAnimationFrame: (fn) => raf.push(fn),
    setTimeout: (fn, ms = 0) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {},
    performance: { now: () => 0 },
    document: { getElementById: () => null },
  };
  const MT = vm.runInNewContext(readFileSync(join(ROOT, "js/perf/menu-teardown.js"), "utf8") + "\n;MenuTeardown", ctx,
    { filename: absSrc("js/perf/menu-teardown.js") });
  MT.beginQuit();
  assert.equal(MT.deferQuitTail(() => order.push("tail"), () => order.push("then")), true);
  assert.deepEqual(order, [], "nothing runs in the click's task");
  while (raf.length) raf.shift()();
  for (;;) {
    const i = timers.findIndex((t) => t.ms !== 180000);
    if (i < 0) break;
    timers.splice(i, 1)[0].fn();
  }
  assert.deepEqual(order, ["tail", "then"]);
});

// #6713: the Aero Lab drill's restore() runs BEFORE this tail, so the tail's gp/race reset overwrote the
// player's flow. keepFlow is one-shot: it shapes the next quit only, and every other quit keeps gp/race.
test("keepFlow: the next quit restores the kept flow/session, later quits reset to gp/race", () => {
  const { MenuQuitTail, deps, calls } = load();
  MenuQuitTail.keepFlow("career", "quali");
  deps.session = "race";
  MenuQuitTail.afterOverlay();
  assert.deepEqual(calls.setFlow, ["career"]);
  assert.equal(deps.session, "quali");
  MenuQuitTail.afterOverlay();
  assert.deepEqual(calls.setFlow, ["career", "gp"], "a plain quit after it is unchanged");
  assert.equal(deps.session, "race");
});

function element() {
  return { hidden: false, width: 0, height: 0, setAttribute() {}, append() {}, addEventListener() {}, remove() {}, getContext: () => null };
}

test("Aero Lab drill: quitting returns the player to the flow and session they came from (#6713)", () => {
  const { MenuQuitTail, deps, calls } = load();
  const path = join(ROOT, "js/ui/learn-door.js");
  const levels = [];
  const ctx = {
    document: { createElement: element, body: { append() {} } },
    window: { matchMedia: () => ({ matches: false }) },
    DrivingLine: { STRIDE: 8 },
    Tracks: { LIST: [{ id: "bahrain" }, { id: "monza" }] },
    Wind: { level: () => levels.at(-1) ?? "calm", setLevel: (v) => levels.push(v) },
    UiExperience: { leavePracticePick() {} },
    Float32Array, MenuQuitTail,
  };
  ensureGameModes(ctx);
  const DrillRegistry = vm.runInNewContext(readFileSync(join(ROOT, "js/learn-drills/registry.js"), "utf8") + "\n;DrillRegistry", ctx, { filename: absSrc("js/learn-drills/registry.js") });
  ctx.DrillRegistry = DrillRegistry;
  ctx.DrillCard = vm.runInNewContext(readFileSync(join(ROOT, "js/learn-drills/drill-card.js"), "utf8") + "\n;DrillCard", ctx, { filename: absSrc("js/learn-drills/drill-card.js") });   // aero's guide builds through DrillCard.liveCard (#11878)
  ctx.AeroDrill = vm.runInNewContext(readFileSync(join(ROOT, "js/learn-drills/aero.js"), "utf8") + "\n;AeroDrill", ctx, { filename: absSrc("js/learn-drills/aero.js") });
  vm.runInNewContext(readFileSync(path, "utf8") + "\n;LearnDoor", ctx, { filename: absSrc("js/ui/learn-door.js") }).defineDrills();
  let goal = "none";
  const G = {
    state: "menu", netPlay: { active: () => false },
    flow: "career", session: "quali", trackIdx: 0, raceWeather: "wet", raceChangeable: true, raceGrid: "real",
    duel: true, raceDirtyAir: "modern",
    coach: { practiceGoal: () => goal, setPracticeGoal: (v) => { goal = v; } },
    startRace() { this.started = { flow: this.flow, session: this.session }; },
  };
  // The wired tail drives game.js's setFlow / session, which G.flow / G.session read in game.
  deps.setFlow = (v) => { calls.setFlow.push(v); G.flow = v; };
  Object.defineProperty(deps, "session", { get: () => G.session, set: (v) => { G.session = v; } });
  const drills = DrillRegistry.create(G, { setDirtyAir: () => {}, reopenLesson() {} });
  drills.launch("aero");
  assert.deepEqual(G.started, { flow: "gp", session: "race" }, "the drill races a GP");
  // quitToMenu: the host's end() restores first, then the (possibly deferred) tail.
  drills.end("quit");
  MenuQuitTail.afterOverlay();
  assert.equal(G.flow, "career");
  assert.equal(G.session, "quali");
  assert.deepEqual(calls.setFlow, ["career"], "the tail sets the player's flow, not gp");
});

test("keepFlow: a quit that throws before quit-session still consumes the kept flow", () => {
  const { MenuQuitTail, deps, calls } = load();
  MenuQuitTail.keepFlow("career", "quali");
  deps.mirrorPass = { cancelPreparation() { throw new Error("boom"); } };
  assert.throws(() => MenuQuitTail.afterOverlay());
  deps.mirrorPass = { cancelPreparation() {} };
  MenuQuitTail.afterOverlay();
  assert.deepEqual(calls.setFlow, ["gp"]);
  assert.equal(deps.session, "race");
});

// #10641 P5 + P4: the GARAGE bit was never armed, so its two release-only exports went; QUIT is the only bit,
// so arm() takes no bit and the one timer is QUIT's 180 s safety.
test("MenuTeardown: QUIT is the only bit, and its 180 s guard clears the cover", () => {
  let nowMs = 0;
  const timers = [];
  const ctx = {
    PerfGov: { softwareRaster: () => true },
    requestAnimationFrame: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {},
    performance: { now: () => nowMs },
    document: { getElementById: () => null },
  };
  const src = readFileSync(join(ROOT, "js/perf/menu-teardown.js"), "utf8");
  const MT = vm.runInNewContext(src + "\n;MenuTeardown", ctx, { filename: absSrc("js/perf/menu-teardown.js") });
  assert.deepEqual(Object.keys(MT).filter((k) => /GarageClose/.test(k)), [], "no *GarageClose export");
  assert.match(src, /function arm\(\) \{/, "arm takes no bit argument");
  assert.doesNotMatch(src, /const GARAGE\b/, "no GARAGE bit");
  assert.equal(MT.teardownActive, undefined, "teardownActive is not exported (#11695)");
  MT.beginQuit();
  assert.notEqual(MT.report().mask, 0, "a quit arms the teardown mask");
  const guard = timers.at(-1);
  assert.equal(guard.ms, 180000);
  nowMs = 180000;
  guard.fn();   // a quit whose endQuit never ran: the safety releases it
  assert.equal(MT.report().mask, 0);
  assert.equal(MT.quitRenderHold(), false, "the guard clears quitInProgress, not only the mask (#12620 Q1)");
});

// #12620 Q1: quitInProgress held quitRenderHold() true after the 180 s guard cleared only the mask.
test("MenuTeardown: advancing 180 s on the QUIT guard clears quitRenderHold without endQuit", () => {
  let now = 0;
  const timers = [];
  const ctx = {
    PerfGov: { softwareRaster: () => true },
    requestAnimationFrame: () => {},
    setTimeout: (fn, ms) => {
      const row = { fn, ms, id: timers.length + 1 };
      timers.push(row);
      return row.id;
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    performance: { now: () => now },
    document: { getElementById: () => null },
  };
  const MT = vm.runInNewContext(readFileSync(join(ROOT, "js/perf/menu-teardown.js"), "utf8") + "\n;MenuTeardown", ctx,
    { filename: absSrc("js/perf/menu-teardown.js") });
  MT.beginQuit();
  assert.equal(MT.quitRenderHold(), true);
  const guard = timers.find((t) => t.ms === 180000);
  assert.ok(guard, "the 180 s safety is armed");
  now = 180000;
  guard.fn();
  assert.equal(MT.quitRenderHold(), false);
  assert.equal(MT.report().mask, 0);
});

// #12767 review: an early timer fire (lagging performance.now) must re-arm, not leave QUIT stuck.
test("MenuTeardown: the QUIT guard re-arms when performance.now() is behind the deadline", () => {
  let nowMs = 0;
  const timers = [];
  const ctx = {
    PerfGov: { softwareRaster: () => true },
    requestAnimationFrame: () => {},
    setTimeout: (fn, ms) => {
      const row = { fn, ms, id: timers.length + 1 };
      timers.push(row);
      return row.id;
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    performance: { now: () => nowMs },
    document: { getElementById: () => null },
  };
  const MT = vm.runInNewContext(readFileSync(join(ROOT, "js/perf/menu-teardown.js"), "utf8") + "\n;MenuTeardown", ctx,
    { filename: absSrc("js/perf/menu-teardown.js") });
  MT.beginQuit();
  const guard = timers.find((t) => t.ms === 180000);
  guard.fn();   // wall fires early while nowMs is still 0
  assert.equal(MT.quitRenderHold(), true, "re-arms instead of clearing in progress");
  assert.notEqual(MT.report().mask, 0);
  const rearms = timers.filter((t) => t.ms === 180000);
  assert.ok(rearms.length >= 1, "scheduled the remaining delay");
  nowMs = 180000;
  rearms.at(-1).fn();
  assert.equal(MT.quitRenderHold(), false);
  assert.equal(MT.report().mask, 0);
});

// #12767 review: lagging clock + stale carried tail — guard re-arms, then releases and flush.
test("MenuTeardown: guard expiry flushes carried continuations when performance.now() lags", () => {
  let nowMs = 5;
  const timers = [];
  const rafs = [];
  const ctx = {
    PerfGov: { softwareRaster: () => true },
    requestAnimationFrame: (fn) => { rafs.push(fn); },
    setTimeout: (fn, ms) => { const row = { fn, ms, id: timers.length + 1 }; timers.push(row); return row.id; },
    clearTimeout: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    performance: { now: () => nowMs },
    document: { getElementById: () => null },
  };
  const MT = vm.runInNewContext(readFileSync(join(ROOT, "js/perf/menu-teardown.js"), "utf8") + "\n;MenuTeardown", ctx,
    { filename: absSrc("js/perf/menu-teardown.js") });
  const ran = [];
  MT.beginQuit();
  MT.deferQuitTail(() => ran.push("tail1"), () => ran.push("then1"));
  MT.beginQuit();
  rafs.shift()();
  timers.filter((t) => t.ms === 0).forEach((t) => t.fn());
  assert.deepEqual(ran, []);
  const guard = timers.filter((t) => t.ms === 180000).at(-1);
  assert.ok(guard, "quit 2 armed the 180 s safety");
  guard.fn();   // wall elapsed; performance.now() still at 5 → re-arm
  assert.equal(MT.quitRenderHold(), true);
  nowMs = 5 + 180000;
  timers.filter((t) => t.ms === 180000).at(-1).fn();
  assert.equal(MT.quitRenderHold(), false);
  assert.equal(MT.report().mask, 0);
  assert.deepEqual(ran, ["then1"], "the guard flushes the carried continuation");
});

function teardownVm(extra = {}) {
  const raf = [], timers = [];
  const ctx = {
    PerfGov: { softwareRaster: () => true },
    requestAnimationFrame: (fn) => raf.push(fn),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {},
    performance: { now: () => 0 },
    document: { getElementById: () => null },
    ...extra,
  };
  const MT = vm.runInNewContext(readFileSync(join(ROOT, "js/perf/menu-teardown.js"), "utf8") + "\n;MenuTeardown", ctx,
    { filename: absSrc("js/perf/menu-teardown.js") });
  return { MT, raf, timers };
}

// #11346 Q1: a second quit before the first tail fired made that tail stale, and its `then` (garage open,
// announce) was dropped with the overlay work. It is carried to the newer quit and runs exactly once.
test("MenuTeardown.deferQuitTail: a newer beginQuit before the tail still runs the continuation once", () => {
  const { MT, raf, timers } = teardownVm();
  const order = [];
  MT.beginQuit();
  MT.deferQuitTail(() => order.push("tail"), () => order.push("then"));
  MT.beginQuit();   // the newer quit, before the rAF
  MT.endQuit();     // it ends with no deferred tail of its own
  for (let i = 0; i < 8; i++) { raf.splice(0).forEach((f) => f()); timers.splice(0).forEach((t) => t.fn()); }
  assert.deepEqual(order, ["then"], "the stale tail skips its overlay work but not the caller's continuation");
});

// #11346 Q1, the other order: the stale tail fires while the newer quit is still in progress, so its
// continuation waits for the newer tail and runs once, after it.
test("MenuTeardown.deferQuitTail: a stale tail's continuation runs once, after the newer quit's tail", () => {
  const { MT, raf, timers } = teardownVm({ requestAnimationFrame: (fn) => fn() });
  const order = [];
  MT.beginQuit();
  MT.deferQuitTail(() => order.push("tail1"), () => order.push("then1"));
  MT.beginQuit();
  MT.deferQuitTail(() => order.push("tail2"));
  const queued = timers.filter((t) => t.ms === 0).map((t) => t.fn);
  queued[0]();
  assert.deepEqual(order, [], "nothing runs while quit 2 is in progress");
  queued[1]();
  assert.deepEqual(order, ["tail2", "then1"], "then1 runs once, after tail 2");
  assert.equal(raf.length, 0);
});

// #11346 Q2: endQuit on software GL dropped the 180 s guard and released QUIT only inside a double rAF; a tab
// hidden right after quit stalls rAF, so cover() stayed true. A timeout now backs the rAF pair.
test("MenuTeardown.endQuit: with rAF stalled, the timeout fallback releases QUIT", () => {
  const { MT, timers } = teardownVm({ requestAnimationFrame: () => {} });
  MT.beginQuit();
  assert.equal(MT.report().mask, 1);
  timers.length = 0;   // the 180 s guard is not the release under test
  MT.endQuit();
  assert.equal(MT.report().mask, 1, "the release still waits a beat");
  const fallback = timers.at(-1);
  assert.ok(fallback && fallback.ms <= 1000, "a short fallback timer is armed");
  fallback.fn();
  assert.equal(MT.report().mask, 0);
  assert.equal(MT.cover(), false);
});

test("MenuTeardown.runSync logs slow work to LoopHealth", () => {
  let nowMs = 0;
  const noteSync = [];
  const Log = { warn() {} };
  const LoopHealth = { noteSync: (ms, label) => noteSync.push({ ms, label }) };
  const { MT } = teardownVm({
    performance: { now: () => nowMs },
    Log,
    LoopHealth,
  });
  MT.runSync("quit-overlay", () => { nowMs += 60; });
  assert.equal(noteSync.length, 1);
  assert.equal(noteSync[0].label, "quit-overlay");
  assert.equal(noteSync[0].ms, 60);
  assert.equal(MT.report().lastSync.ms, 60);
});

test("MenuTeardown.deferUi logs defer failures and rethrows when Log.error throws", () => {
  const logs = [];
  const err = new Error("defer boom");
  const Log = {
    error(tag, msg, e) {
      logs.push([tag, msg, e]);
      throw new Error("logger down");
    },
  };
  const { MT, raf, timers } = teardownVm({ Log });
  MT.deferUi(() => { throw err; });
  raf.splice(0).forEach((f) => f());
  const run = timers.find((t) => t.ms === 0).fn;
  assert.throws(() => run(), (e) => e === err);
  assert.equal(logs.length, 1);
  assert.equal(logs[0][1], "menu teardown defer failed");
});
