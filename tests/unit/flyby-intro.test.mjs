/* FLYBY INTRO LIFECYCLE — how raceIntro / the menu build prepare, plan, cancel
 * and hand over the flyby (js/game.js through the extracted intro modules).
 *
 * Split out of tests/unit/flyby-shots.test.mjs (2026-10-19, test review #2952
 * R1-10): none of these builds a circuit, they read game.js source and run
 * its functions in small vm harnesses, so they run beside the real-VM file in
 * parallel instead of behind it.
 */
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { gameSource, symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const gameFile = () => absSrc("js/game.js");   // every vm load below names it


const RACE_ENTRY_PROFILE_STUB = {
  spanAsync: async (_n, fn) => fn(),
  span: (_n, fn) => fn(),
  mark: () => {},
  noteFallback: () => {},
  lap: () => {},
  beginUi: () => {},
  setProgressSink: () => {},
};

test("the menu build warms its shaders BEFORE the slow extras (lamp pre-bake, flyby plans)", () => {
  // The lamp pre-bake (seconds of slices) ran before the warm frames: a RACE! tap
  // mid-bake met cold shaders and the loading screen's flyby froze on its first frames.
  const game = gameSource();
  const i = game.indexOf("async function menuFinish(current, key)"), body = game.slice(i, game.indexOf("\n}\n", i));
  assert.ok(i > 0, "menuFinish exists");
  const warm = body.indexOf("_menuGate.warm = 2"), lamp = body.indexOf("menuLampBake(current)"), plan = body.indexOf("FlybySeq.planSteps(");
  assert.ok(warm > 0 && warm < lamp && lamp < plan, "car assets -> warm -> lamp bake -> flyby plans");
  assert.match(body, /if \(lit && await menuIdle\(current\)\) \{ warmPrograms\("\|lit"\); FlybySeq\.reset\(\); _menuGate\.warm = 2; \}/, "and warm again once a baked (dark) world is in — only then, under its own tag");
  // THE PROGRAM WARM IS REQUESTED WITH THE HIDDEN FRAMES, both times: the first
  // hidden present starts it while the player reads the sheet, so the warm at
  // the lights finds its programs built (17 s of held card after the flyby
  // under SwiftShader before this; see warmPrograms).
  assert.match(body, /if \(await menuIdle\(current\)\) \{ warmPrograms\(\); FlybySeq\.reset\(\); _menuGate\.warm = 2; \}/, "the first warm pair requests the program warm first");
  assert.match(game, /const k = buildKey\(trackIdx\) \+ tag, fresh = !_warmed\.has\(k\); if \(fresh\) \{ _warmed\.add\(k\); gfx\.warm\(\); \} carDraw\.warmCockpitTelemetry\(\); return fresh;/, "warmPrograms asks the program warm once per world per session but queues cockpit telemetry every call (_rigDone dedupes; #3673, #3766 DAILY)");
  // …and the lights skip their own request for that world: with every program
  // built, compileAsync(scene) still walked the race scene for 7.5 s and linked
  // nothing (scratch/ld-link-probe.mjs, 2026-09-28).
  const srb = game.slice(game.indexOf("async function startRaceBody()"), game.indexOf("const sessionEntry ="));
  assert.match(srb, /RaceEntryProfile\.requestWarm\(gfx, _warmKey === menuKey\(trackIdx\)\)/,
    "startRaceBody warms only a world the menu did not");
  assert.match(fs.readFileSync(path.join(ROOT, "js/perf/race-entry-profile.js"), "utf8"),
    /function requestWarm\(gfx, alreadyWarmed\) \{[\s\S]*?gfx\.warm\(\)/,
    "requestWarm still gates gfx.warm() on the un-warmed world");
  assert.match(game, /const planned = world && _menuFly && _menuFly\.track === track && _menuFly\.key === _menuGate\.ready/);
});

test("RACE! before the menu's build: prepare under the card, then drive out and fly", () => {
  const game = gameSource();
  const i = game.indexOf("function raceIntro(go)"), body = game.slice(i, game.indexOf("\n}\n", i));
  assert.match(body, /if \(!built && !menuWorld\(\) && introBuild\(go\)\) return;/, "no world: raceIntro diverts to the build");
  const j = game.indexOf("function introBuild(go)"), ib = game.slice(j, game.indexOf("\n}\n", j));
  const handoff = game.slice(game.indexOf("function afterGarageOut("), game.indexOf("function studioOpen("));
  const b = ib.indexOf("studioOpen(n, info0)"), l = ib.indexOf("loadTrackStepped(idx, live)"), p = ib.indexOf("introPrepare(live, key, info0, n, true)");
  const h = ib.indexOf("afterGarageOut(n, key, go, prepared, live, stage)");
  assert.ok(l > 0 && p > l && b > p && h > b, "build and plans precede the outgoing animation and afterGarageOut handoff");
  assert.match(ib, /_menuGate\.ready = key; _menuGate\.track = track;/, "the build is keyed like the menu's, so menuWorld() sees it");
  assert.match(handoff, /_introKey = key; raceIntro\(go\)/, "the hand-over marks itself, so a failed build falls back to the card instead of looping");
  assert.match(game, /_mq = [^;]*matchMedia\("\(prefers-reduced-motion: reduce\)"\)/, "…and motionReduced still reads the OS flag");
  assert.match(game, /function motionReduced\(\) \{\s*return typeof TitleFx[^;]*TitleFx\.mode\(\) === "reduce"[^;]*_mq && _mq\.matches/, "intro motion honors the resolved preference, with an OS fallback");
  const pa = ib.indexOf("prepareMenuCarAssets(");
  assert.ok(pa > l && p > pa && b > p, "assets precede overlapping plans/shaders, both settle before drive-out");
  assert.match(handoff, /try \{ _introKey = key; raceIntro\(go\); \} catch \(e\) \{[^}]*loadingScreen\.stop\(\); go\(\); \}/, "a throw in raceIntro never strands the timer-less build card");
  assert.equal((ib.match(/await awaitIntroWarm\(live\)/g) || []).length, 1, "the old scene releases compilation before rebuilding");
  assert.match(ib, /introPrepare\(live, key, info0, n, true\)/, "new-world compilation settles through the shared preparation barrier");
  // Pages 39710316089: claim join before standing the menu down; await a mismatched-tier abort.
  const own = ib.indexOf("if (join) mp.owner = live"), gen = ib.indexOf("_menuGate.generation++"), prior = ib.indexOf("else if (prior) await prior.catch");
  assert.ok(own > 0 && gen > own, "join owner is claimed before generation++ so the in-flight build does not abort on null owner");
  assert.ok(prior > gen && prior < l, "a non-join still awaits the picker's abort before loadTrackStepped");
  assert.match(handoff, /if \(!prepared && live\(\)\) announce\("PREPARATION FAILED/,
    "a still-live failed intro announces instead of a silent sheetRelease");
});

test("reduced motion still builds, plays the garage-out, then the card and the flyby (introBuild and introGarage run)", async () => {
  // Behaviour, not a comment: with motionReduced() true the REAL introBuild /
  // introGarage (sliced from game.js) must still load the world, open the
  // studio drive-out (setup-camera tunes its pace) and hand over to raceIntro.
  const game = gameSource();
  const a = game.indexOf("function cancelIntro()"), b = game.indexOf("\nfunction introWarm(go)", a);
  for (const flow of ["introBuild", "introGarage"]) {
    let now = 0;
    const events = [];
    const c = { trackIdx: 0, track: {}, state: "menu", _introRun: 0, _introKey: "", _menuFly: null, flybyShots: null, reloadFlybyShots() {},
      RaceEntryProfile: RACE_ENTRY_PROFILE_STUB,
      _menuGate: { generation: 0, warm: 0 }, flybyBuildTimer: 0,
      entrySettings: () => "one", menuKey: () => "world", motionReduced: () => true, titleIfBare: () => events.push("bare"),
      clearTimeout() {}, setTimeout: f => f(), requestAnimationFrame: f => f(),
      performance: { now: () => now }, loadingInfo: () => ({}),
      loadingScreen: { prep: () => events.push("prep"), building: () => events.push("build"), garage: () => events.push("garage"),
        stop: () => events.push("stop"), phase: () => "", nextFlyMs: () => 24000 },
      ensureScenery: async () => {},
      loadTrackStepped: async (idx, liveNow) => { events.push("load"); return liveNow(); }, prepareMenuCarAssets: async () => {}, _atmo: { prebakeLamps: () => null },
      warmPrograms() {}, gfx: { warming: () => false },
      menuSlice: async () => { now += 1000; if (c.setupPreviewOn) c.studioShown(); },
      FlybySeq: { reset() {}, setDuration() {}, DEFAULT: [], vary: () => [], planSteps: () => () => true },
      raceIntro: () => events.push("intro"),
      quitToMenu: () => events.push("recover"), announce: () => events.push("message"), Log: { warn() {} },
      LoadingScreen: { SHORT_FLY_MS: 12000 }, headlessMode: false, document: { hidden: false, addEventListener() {} },
      setupPreviewOn: false, setupCam: { startDriveOut: () => { events.push("driveOut"); return 5000; }, stopDriveOut() {}, driveOutLeft: () => Math.max(0, 5000 - now) },
      buildKey: () => "tier" };
    vm.createContext(c); vm.runInContext(game.slice(a, b), c, { filename: gameFile() });
    assert.equal(c[flow](() => events.push("go")), true, flow + ": reduced motion does not decline the intro");
    for (let i = 0; i < 250; i++) await Promise.resolve();
    if (flow === "introBuild") assert.ok(events.includes("load"), flow + ": the world is built: " + events.join(","));
    assert.ok(events.includes("driveOut") && events.includes("garage"), flow + ": the garage-out plays: " + events.join(","));
    assert.ok(events.includes("intro"), flow + ": then the card + flyby (raceIntro): " + events.join(","));
    assert.ok(events.indexOf("garage") < events.indexOf("intro"), flow + ": garage-out before the flyby");
    assert.equal(events.includes("recover") || events.includes("bare"), false, flow + ": no recovery path: " + events.join(","));
  }
});

test("introBuild awaits a mismatched-tier picker abort before its own loadTrackStepped", async () => {
  // Pages 39710316089: join=false (buildKey tier bit) used to start a second
  // loadTrackStepped while the picker's step was still freeing — track!==null
  // → false → silent sheetRelease. Owner-before-generation++ + await prior.
  const game = gameSource();
  const a = game.indexOf("function cancelIntro()"), b = game.indexOf("\nfunction introWarm(go)", a);
  let held = { id: "partial" }, loadCalls = 0, sawHeldAtLoad = false;
  let resolveMenu;
  const menuStep = new Promise((r) => { resolveMenu = r; });
  const events = [];
  const c = {
    trackIdx: 0, track: held, state: "menu", _introRun: 0, _introKey: "", _menuFly: null,
    RaceEntryProfile: RACE_ENTRY_PROFILE_STUB,
    _menuGate: {
      generation: 0, warm: 0,
      prep: { building: true, want: 0, bkey: "picker-tier", step: menuStep, owner: null, current: () => false },
    },
    flybyBuildTimer: 0, settings: "one",
    entrySettings: () => c.settings, menuKey: () => "world", motionReduced: () => false, titleIfBare: () => {},
    clearTimeout() {}, setTimeout: (f) => f(), requestAnimationFrame: (f) => f(),
    performance: { now: () => 0 }, loadingInfo: () => ({}),
    loadingScreen: { prep: () => events.push("prep"), building: () => {}, garage: () => events.push("garage"),
      stop: () => events.push("stop"), phase: () => "", nextFlyMs: () => 24000 },
    ensureScenery: async () => {},
    loadTrackStepped: async (idx, liveNow) => {
      loadCalls++;
      sawHeldAtLoad = held != null;
      assert.equal(held, null, "picker abort must finish before intro loadTrackStepped");
      assert.equal(liveNow(), true);
      c.track = { id: "ok" };
      return true;
    },
    prepareMenuCarAssets: async () => {}, _atmo: { prebakeLamps: () => null },
    warmPrograms() {}, gfx: { warming: () => false },
    menuSlice: async () => {},
    FlybySeq: { reset() {}, setDuration() {}, DEFAULT: [], vary: () => [], planSteps: () => () => true },
    raceIntro: () => events.push("intro"),
    quitToMenu: () => events.push("recover"), announce: (m) => events.push("message:" + m), Log: { warn() {} },
    LoadingScreen: { SHORT_FLY_MS: 12000 }, headlessMode: false, document: { hidden: false, addEventListener() {} },
    setupPreviewOn: false, setupCam: { startDriveOut: () => 100, stopDriveOut() {}, driveOutLeft: () => 0 },
    // Free name: sliced introBuild reads buildKey from the vm context.
    buildKey: () => "race-tier",   // mismatches prep.bkey → join false
  };
  vm.createContext(c);
  vm.runInContext(game.slice(a, b), c);
  assert.equal(c.introBuild(() => events.push("go")), true);
  assert.equal(c._menuGate.prep.owner, null, "join false: no owner claim");
  assert.ok(c._menuGate.generation >= 1, "menu current() stood down");
  // Drain ensureScenery / rAF / awaitIntroWarm so intro reaches `await prior`.
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(loadCalls, 0, "must not load while the picker step is still pending");
  held = null; c.track = null;
  resolveMenu(false);
  for (let i = 0; i < 200; i++) await Promise.resolve();
  assert.equal(loadCalls, 1, "exactly one intro load after the abort");
  assert.equal(sawHeldAtLoad, false);
  assert.ok(events.includes("intro") || events.includes("garage") || events.includes("prep"),
    "intro progressed: " + events.join(","));
});

test("intro builds cancel at async boundaries and never fly over pending compilation", async () => {
  const game = gameSource();
  // Slice only the cancel + await helper + introBuild — ship's introWarm(go) is a
  // separate race-start path (loading-card.test.mjs) and must not shadow the helper.
  const a = game.indexOf("function cancelIntro()"), b = game.indexOf("\nfunction introWarm(go)", a);
  for (const mode of ["ready", "slow", "quit", "supersede", "settings", "plan-cancel", "timeout", "old-timeout", "fetch-fail"]) {
    let resolveScenery, rejectScenery, now = 0, warming = mode === "old-timeout", slices = 0;
    const events = [];
    const c = { trackIdx: 0, track: {}, state: "menu", _introRun: 0, _introKey: "", _menuFly: null, flybyShots: null, reloadFlybyShots() {},
      RaceEntryProfile: RACE_ENTRY_PROFILE_STUB,
      _menuGate: { generation: 0, warm: 0 }, flybyBuildTimer: 0, settings: "one",
      entrySettings: () => c.settings, menuKey: () => "world", motionReduced: () => false, titleIfBare: () => {},
      clearTimeout() {}, setTimeout: f => f(), requestAnimationFrame: f => f(),
      performance: { now: () => now }, loadingInfo: () => ({}),
      loadingScreen: { prep: () => { c._ph = "prep"; events.push("prep"); }, building: () => { c._ph = "build"; events.push("build"); }, garage: () => { c._ph = "garage"; events.push("garage"); },
        stop: () => { c._ph = ""; events.push("stop"); }, phase: () => c._ph || "", nextFlyMs: () => 24000 },
      ensureScenery: () => new Promise((r, j) => { resolveScenery = r; rejectScenery = j; }),
      loadTrackStepped: async (idx, liveNow) => { events.push("load"); return liveNow(); }, prepareMenuCarAssets: async () => {}, _atmo: { prebakeLamps: () => null },
      warmPrograms: () => { warming = mode !== "ready" && mode !== "plan-cancel"; }, gfx: { warming: () => warming },
      menuSlice: async () => {
        now += 1000; slices++;
        if (mode === "slow" && now >= 20000) warming = false;
        // Model render's successful garage present after compilation releases
        // the backend; merely opening the studio no longer uncovers it.
        if (c.setupPreviewOn && !warming) c.studioShown();
        if (mode === "supersede" || mode === "plan-cancel") c.cancelIntro();
        if (mode === "settings") c.settings = "two";
      },
      FlybySeq: { reset() {}, setDuration: () => events.push("duration"), DEFAULT: [], vary: () => [],
        // A real planner step consumes CPU before the async cancellation boundary.
        planSteps: () => () => { now += 4; return mode !== "plan-cancel" || slices > 0; } },
      raceIntro: () => { assert.equal(warming, false, mode + ": never start unseen shots"); events.push("intro"); },
      quitToMenu: () => { c.cancelIntro(); c.loadingScreen.stop(); events.push("recover"); },
      announce: () => events.push("message"), Log: { warn() {} },
      // The studio drive-out, on in every mode: no path may leave the garage preview up.
      LoadingScreen: { SHORT_FLY_MS: 12000 }, headlessMode: false, document: { hidden: false, addEventListener() {} },   // introNow()'s visibility ledger registers at load
      setupPreviewOn: false, setupCam: { startDriveOut: () => 5000, stopDriveOut() {}, driveOutLeft: () => Math.max(0, 5000 - now) } };
    vm.createContext(c); vm.runInContext(game.slice(a, b), c);
    c.introBuild(() => events.push("go"));
    if (mode === "quit") c.quitToMenu();
    if (mode === "fetch-fail") rejectScenery(new Error("offline")); else resolveScenery();
    for (let i = 0; i < 250; i++) await Promise.resolve();
    const success = mode === "ready" || mode === "slow";
    assert.equal(events.includes("intro"), success, mode);
    assert.equal(!!c._menuFly, success, mode + ": no stale plan committed");
    assert.equal(c.setupPreviewOn, false, mode + ": the studio drive-out is closed");
    // A warm already pending at RACE! draws nothing, so prep scrim covers it (studioOpen); otherwise the garage, never the race card.
    assert.equal(events[0], "prep", mode + ": cold preparation opens on prep scrim (race card hidden)");
    assert.equal(events.includes("garage"), success, mode + ": only successful preparation starts outgoing motion");
    if (mode === "quit" || mode === "old-timeout") assert.equal(events.includes("load"), false, mode);
    if (mode.includes("timeout") || mode === "fetch-fail") {
      assert.ok(events.includes("recover") && events.includes("message"), mode + ": recover visibly");
      assert.equal(events.includes("go"), false, "recovery must not start an unsafe race");
    }
  }
  for (const name of ["quitToMenu", "clearMenuScreens"]) {
    const body = symbolSource("function " + name + "()");
    if (name === "quitToMenu") {
      const teardown = body.indexOf("  pendingFinishQuit = false;");
      assert.ok(teardown > 0, "normal quit teardown follows the deferred finish branch");
      assert.doesNotMatch(body.slice(0, teardown), /cancelIntro\(\)/, "a deferred quit retains the active race");
      assert.match(body.slice(teardown), /cancelIntro\(\)/, "normal quit teardown cancels intro ownership");
    } else assert.match(body, /cancelIntro\(\)/);
  }
});

test("cold intros await compilation before drive-out and cut directly afterward; cancellation and failure omit motion, a cover-time press does not (#7696)", async () => {
  const game = gameSource();
  const planStart = game.indexOf("async function introPlan(");
  const handoff = game.slice(game.indexOf("function afterGarageOut("), game.indexOf("function studioOpen("));
  for (const flow of ["introBuild", "introWarm"]) for (const mode of ["ready", "cancel", "skip", "fail"]) for (const authored of [false, true]) {
    const start = game.indexOf("function " + flow + "(go)");
    const source = handoff + game.slice(planStart, game.indexOf("// A ready, warm world", planStart)) + game.slice(start, game.indexOf("\n}\n", start) + 2);
    let finishGarage, finishWarm, failWarm, warmWait, steps = 0, slices = 0, now = 0, warming = false;
    const events = [], savedShots = [{ id: "authored" }];
    const c = { trackIdx: 0, track: {}, state: "menu", _introRun: 0, _introKey: "", _menuFly: null, flybyShots: null,
      RaceEntryProfile: RACE_ENTRY_PROFILE_STUB,
      _menuGate: { generation: 0, warm: 0 }, flybyBuildTimer: 0, _studio: null, _warmKey: "", gfx: { warm() {}, warming: () => warming },
      entrySettings: () => "settings", menuKey: () => "world", motionReduced: () => false,
      clearTimeout() {}, setTimeout: f => f(), performance: { now: () => now }, introNow: () => now, requestAnimationFrame: f => { c._menuGate.warm--; f(); },
      loadingInfo: () => ({}), loadingScreen: { nextFlyMs: () => 24000, stop() {}, building: (info, skip) => { c.skip = skip; } },
      studioSkip: n => { if (c._studio) c._studio.skip = true; }, studioReady() {}, introCover: (info, n) => c.loadingScreen.building(info, () => c.studioSkip(n)),
      studioOpen() { assert.equal(warming, false, "no outgoing motion before compilation settles"); c._studio = {}; events.push("out"); },
      studioDone: () => new Promise(r => { finishGarage = r; }), studioClose() { if (c._studio) { events.push("close"); c._studio = null; } },
      ensureScenery: async () => {}, loadTrackStepped: async () => true, prepareMenuCarAssets: async () => {}, _atmo: { prebakeLamps: () => null },
      awaitIntroWarm: async live => { if (warming) await warmWait; return live(); },
      warmPrograms: () => { events.push("warm"); warming = true; warmWait = new Promise((r, j) => { finishWarm = () => { warming = false; r(); }; failWarm = j; }); return true; },
      menuSlice: async (ms) => { assert.equal(events.includes("out"), false, "plans complete before outgoing motion"); assert.equal(ms, 4, "introPlan yields 4 ms, not the 32 ms menu default (#13701)"); slices++; now += 4; },
      FlybySeq: { reset() {}, setDuration() {}, DEFAULT: [], vary: () => [],
        planSteps: (track, shots) => { if (authored) assert.strictEqual(shots, savedShots); return () => { events.push("plan"); now += 3; return ++steps >= 3; }; } },   // 3 ms of planner CPU: each step yields (#13701)
      raceIntro: () => events.push("intro"), titleIfBare() {},
      quitToMenu: () => { c.state = "menu"; c._introRun++; events.push("recover"); }, announce() {}, Log: { warn() {} } };
    c.reloadFlybyShots = () => { c.flybyShots = authored ? savedShots : null; };
    vm.createContext(c); vm.runInContext(source, c);
    assert.equal(c[flow](() => {}), true);
    for (let i = 0; i < 30; i++) await Promise.resolve();
    assert.equal(steps, 3); assert.equal(warming, true); assert.equal(events.includes("out"), false);
    assert.equal(slices, 2, "the planner yielded between its 3 ms steps, through menuSlice(4)");
    assert.equal(c._menuFly, null, "pending compilation retains ownership");
    if (mode === "cancel") c._introRun++;
    if (mode === "skip") c.skip();
    if (mode === "fail") failWarm(new Error("compile failed")); else finishWarm();
    for (let i = 0; i < 30; i++) await Promise.resolve();
    if (mode === "ready" || mode === "skip") {   // a press under the cover is ignored (no skip before ready): the garage still plays
      assert.equal(events.includes("out"), true); assert.equal(events.includes("intro"), false);
      const preparedEvents = events.length;
      finishGarage();
      for (let i = 0; i < 30; i++) await Promise.resolve();
      assert.deepEqual(events.slice(preparedEvents), ["close", "intro"], "the final outgoing pose cuts straight to the flyby without another plan or warm");
    } else {
      assert.equal(events.includes("out"), false, "abandoned or skipped preparation never starts deferred motion");
      assert.equal(events.includes("intro"), false);
      if (mode === "fail") assert.equal(events.includes("recover"), true);
    }
  }
});

test("raceIntro reuses identically authored prepared shots but honours edits made after planning", () => {
  const game = gameSource();
  const body = game.slice(game.indexOf("function raceIntro(go)"));
  const start = body.indexOf("  reloadFlybyShots();"), end = body.indexOf("  _menuFly = null;", start);
  const source = body.slice(start, end);
  for (const edited of [false, true]) {
    const shots = [{ id: "authored", dur: 1 }], track = {};
    const c = { world: true, track, _menuGate: { ready: "world" }, _menuFly: { key: "world", track, shots }, flybyShots: null };
    c.reloadFlybyShots = () => { c.flybyShots = JSON.parse(JSON.stringify(shots)); if (edited) c.flybyShots[0].dur = 2; };
    vm.createContext(c); vm.runInContext(source, c);
    assert.equal(c.flybyShots === shots, !edited, "unchanged authored lists retain their plan cache identity");
    assert.equal(c.flybyShots[0].dur, edited ? 2 : 1, "the latest authored settings remain authoritative");
  }
});

test("every flyby run opens on a CUT: FlybySeq.reset() before the run and before hidden warm frames", () => {
  const game = gameSource();
  const i = game.indexOf("function raceIntro(go)"), body = game.slice(i, game.indexOf("\n}\n", i));
  assert.ok(body.indexOf("FlybySeq.reset();") > 0 && body.indexOf("FlybySeq.reset();") < body.indexOf("loadingScreen.run("), "raceIntro resets the sequencer before run()");
  const f = game.indexOf("async function menuFinish(current, key)"), fin = game.slice(f, game.indexOf("\n}\n", f));
  assert.equal((fin.match(/FlybySeq\.reset\(\); _menuGate\.warm = 2;/g) || []).length, 2, "both of menuFinish's warm passes");
});

test("the world key includes the grid size, and a failed build does not keep the old id", () => {
  const game = gameSource();
  assert.match(game, /const menuKey = \(idx\) => \[idx, raceTimeOfDay, raceWeather, fieldSize\(\), customTeam\.rowRev\(\)\]\.join\("\|"\);/);
  assert.equal((game.match(/\[(trackIdx|want|idx), (raceTimeOfDay|tod), (raceWeather|weather)\]\.join\("\|"\)/g) || []).length, 0, "every menu key goes through menuKey()");
  assert.match(game, /track = null; builtTrackId = null;/, "a build that throws must force the next loadTrack to rebuild");
  assert.match(game, /const menuBlank = \(state === "menu" && !setupPreviewOn && !homeTrack && \(!track \|\| !loadingScreen\.active\(\) \|\| !menuWorld\(\) \|\| \(typeof MenuTeardown !== "undefined" && MenuTeardown\.cover && MenuTeardown\.cover\(\)\)\)\)\s*\|\| \(\(loadingScreen\.phase\(\) === "build" \|\| loadingScreen\.phase\(\) === "busy"\) && !setupPreviewOn\);/, "the no-world card shows no stale circuit, nor a build/busy card over the results");
});

function introOverlapDeferred() {
  let resolve, reject;
  const promise = new Promise((r, j) => { resolve = r; reject = j; });
  return { promise, resolve, reject };
}
function introOverlapHarness({ cold = true, planThrows = false, cancelDuringPlan = false, lampSlices = 0, lampThrows = false, existingWarm = false, lampFactory = null } = {}) {
  const game = gameSource();
  const start = game.indexOf("async function introPrepare(");
  assert.ok(start >= 0, "production preparation barrier exists");
  const source = game.slice(start, game.indexOf("\n}\n", start) + 2);
  const plan = introOverlapDeferred(), warm = introOverlapDeferred(), events = [];
  let wanted = true, result, error, settled = false, planCurrent, warmCurrent, pendingWarm = existingWarm, lampSteps = 0;
  const lampWaits = [];
  const fly = { key: "world", shots: [{ id: "test-shot" }] };
  const c = {
    RaceEntryProfile: RACE_ENTRY_PROFILE_STUB,
    _menuGate: { warm: 0 }, gfx: { warming: () => pendingWarm },
    _atmo: { prebakeLamps() {
      assert.equal(pendingWarm, false, "light inputs cannot mutate while an old compile owns the scene");
      events.push("lamps:inputs");
      if (lampFactory) return lampFactory();
      if (!lampSlices) return null;
      return budget => {
        assert.equal(budget, pendingWarm ? 3 : 12, "lamp CPU work is sliced: 3 ms beside a warm, 12 ms without (#13701)");
        events.push("lamps:step"); lampSteps++;
        if (lampThrows) throw new Error("lamp slice failed");
        return lampSteps >= lampSlices;
      };
    } },
    setTimeout(fn, ms) { assert.equal(ms, pendingWarm ? 8 : 0, "lamp yields: 8 ms beside a warm, 0 ms without (#13701)"); lampWaits.push(fn); },
    introPlan: async current => {
      events.push("plan:start"); planCurrent = current;
      if (cancelDuringPlan) wanted = false;
      if (planThrows) throw new Error("planning failed immediately");
      return plan.promise;
    },
    warmPrograms() { events.push("warm:request"); },
    FlybySeq: { reset() { events.push("camera:reset"); } },
    requestAnimationFrame(fn) { c._menuGate.warm--; fn(); },
    awaitIntroWarm: async current => { events.push("warm:wait"); warmCurrent = current; await warm.promise; return current(); },
    introNow: () => Date.now(),   // the intro's hidden-time-frozen clock (game.js); the sandbox is never hidden
  };
  vm.createContext(c); vm.runInContext(source, c);
  const done = c.introPrepare(() => wanted, "world", {}, 1, cold).then(
    value => { settled = true; result = value; },
    reason => { settled = true; error = reason; });
  const drain = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  return { c, plan, warm, fly, events, done, drain,
    cancel() { wanted = false; }, result: () => result, error: () => error,
    lampSteps: () => lampSteps, lampWaits, releaseExistingWarm() { pendingWarm = false; warm.resolve(); }, setWarm(v) { pendingWarm = v; },
    settled: () => settled, planLive: () => planCurrent(), warmLive: () => warmCurrent && warmCurrent() };
}

test("cold intro planning and compilation overlap and both must finish before readiness", async () => {
  for (const first of ["plan", "warm"]) {
    const h = introOverlapHarness();
    await h.drain();
    assert.equal(h.events.filter(e => e === "warm:request").length, 1,
      "shader preparation starts while planning remains unresolved");
    assert.equal(h.events.includes("warm:wait"), true);
    assert.equal(h.settled(), false);
    h[first].resolve(first === "plan" ? h.fly : undefined); await h.drain();
    assert.equal(h.settled(), false, first + " alone cannot open the garage");
    h[first === "plan" ? "warm" : "plan"].resolve(h.fly); await h.done;
    assert.equal(h.error(), undefined);
    assert.strictEqual(h.result().fly, h.fly);
    assert.equal(h.events.filter(e => e === "warm:request").length, 1);
  }
});

test("intro preparation that already owns compilation does not request another warm", async () => {
  const h = introOverlapHarness({ cold: false });
  await h.drain();
  assert.equal(h.events.includes("warm:request"), false);
  assert.equal(h.events.includes("camera:reset"), false);
  assert.equal(h.events.includes("warm:wait"), true);
  h.plan.resolve(h.fly); h.warm.resolve(); await h.done;
  assert.strictEqual(h.result().fly, h.fly);
});

test("an intro canceled before shader kickoff never requests a stale warm", async () => {
  const h = introOverlapHarness({ cancelDuringPlan: true });
  await h.drain();
  assert.equal(h.events.includes("warm:request"), false);
  assert.equal(h.events.includes("warm:wait"), false);
  h.plan.resolve(h.fly); await h.done;
  assert.equal(h.result(), null);
});

test("cancellation during overlapped preparation retires both continuations", async () => {
  const h = introOverlapHarness();
  await h.drain(); h.cancel();
  assert.equal(h.planLive(), false);
  assert.equal(h.warmLive(), false);
  h.plan.resolve(h.fly); h.warm.resolve(); await h.done;
  assert.equal(h.result(), null);
  assert.equal(h.events.filter(e => e === "warm:request").length, 1);
});

test("immediate planning failure prevents shader kickoff and is handled", async () => {
  const h = introOverlapHarness({ planThrows: true });
  await h.done;
  assert.match(h.error().message, /planning failed immediately/);
  assert.equal(h.settled(), true);
});

test("failure in either preparation branch retires its sibling and handles late rejection", async () => {
  for (const failed of ["plan", "warm"]) {
    const h = introOverlapHarness();
    await h.drain();
    h[failed].reject(new Error(failed + " failed")); await h.done;
    assert.equal(h.error().message, failed + " failed");
    assert.equal(h.planLive(), false);
    assert.equal(h.warmLive(), false);
    // Promise.all must keep a rejection handler on the abandoned sibling.
    h[failed === "plan" ? "warm" : "plan"].reject(new Error("late sibling failure"));
    await h.drain();
    assert.equal(h.error().message, failed + " failed");
    assert.equal(h.events.filter(e => e === "warm:request").length, 1);
  }
});

test("skipped shot planning still waits for required shader preparation", async () => {
  const h = introOverlapHarness();
  await h.drain(); h.plan.resolve(null); await h.drain();
  assert.equal(h.settled(), false);
  h.warm.resolve(); await h.done;
  assert.equal(h.result().fly, null, "a skip omits shots but preserves readiness");
});

test("night lamp preparation overlaps shaders but readiness waits for its final slice", async () => {
  const h = introOverlapHarness({ lampSlices: 3 });
  await h.drain();
  assert.ok(h.events.indexOf("lamps:inputs") < h.events.indexOf("warm:request"), "resolve light inputs before the new shader warm");
  assert.equal(h.lampSteps(), 1);
  assert.equal(h.events.includes("warm:wait"), true);
  h.plan.resolve(h.fly); h.warm.resolve(); await h.drain();
  assert.equal(h.settled(), false, "finished plans and shaders do not skip a partial night bake");
  h.lampWaits.shift()(); await h.drain();
  assert.equal(h.lampSteps(), 2); assert.equal(h.settled(), false);
  h.lampWaits.shift()(); await h.done;
  assert.strictEqual(h.result().fly, h.fly);
  assert.equal(h.lampSteps(), 3);
  assert.equal(h.events.filter(e => e === "warm:request").length, 1, "lamp completion does not request another traversal");
});

test("the lamp leg runs at full duty with no warm and drops to 3 ms / 8 ms only while one is in flight (#13701)", async () => {
  const h = introOverlapHarness({ cold: false, lampSlices: 3 });
  await h.drain();   // step 1 ran at 12 ms (asserted in the harness) and queued a 0 ms yield
  assert.equal(h.lampSteps(), 1);
  h.setWarm(true); h.lampWaits.shift()(); await h.drain();   // a warm arrives: step 2 at 3 ms, then an 8 ms yield
  assert.equal(h.lampSteps(), 2);
  h.setWarm(false); h.plan.resolve(h.fly); h.warm.resolve(); h.lampWaits.shift()(); await h.done;
  assert.equal(h.lampSteps(), 3); assert.strictEqual(h.result().fly, h.fly);
});

test("warm-ready garage preparation finishes partial lamps without another shader request", async () => {
  const h = introOverlapHarness({ cold: false, lampSlices: 2 });
  await h.drain(); h.plan.resolve(h.fly); h.warm.resolve(); await h.drain();
  assert.equal(h.events.includes("warm:request"), false);
  assert.equal(h.settled(), false);
  h.lampWaits.shift()(); await h.done;
  assert.equal(h.lampSteps(), 2); assert.strictEqual(h.result().fly, h.fly);
});

test("existing compilation releases the scene before lamp inputs are resolved", async () => {
  const h = introOverlapHarness({ existingWarm: true, lampSlices: 1 });
  await h.drain();
  assert.equal(h.events.includes("lamps:inputs"), false);
  assert.equal(h.events.includes("plan:start"), true, "#7918 m5b: CPU-only planning runs under the warm in flight");
  assert.equal(h.events.includes("warm:request"), false);
  h.releaseExistingWarm(); await h.drain();
  assert.equal(h.events.includes("lamps:inputs"), true);
  h.plan.resolve(h.fly); await h.done;
  assert.equal(h.lampSteps(), 1);
});

test("#7918 m5b: a plan finished under the warm in flight is not re-run after it", async () => {
  const h = introOverlapHarness({ cold: false, existingWarm: true });
  await h.drain(); h.plan.resolve(h.fly); await h.drain();
  assert.equal(h.settled(), false, "readiness still waits for the warm");
  h.releaseExistingWarm(); await h.done;
  assert.equal(h.events.filter(e => e === "plan:start").length, 1);
  assert.strictEqual(h.result().fly, h.fly);
});

test("#7918 m5b: a plan failure under the warm in flight surfaces once the warm releases, never unhandled", async () => {
  const h = introOverlapHarness({ cold: false, existingWarm: true, planThrows: true });
  await h.drain();
  assert.equal(h.warmLive(), false, "the failed plan retires the warm wait");
  h.releaseExistingWarm(); await h.done;
  assert.equal(h.error() && h.error().message, "planning failed immediately");
  assert.equal(h.events.includes("lamps:inputs"), false);
});

test("#7918 m5b: cancelled under the warm in flight resolves null with no lamp work", async () => {
  const h = introOverlapHarness({ cold: false, existingWarm: true });
  await h.drain(); h.cancel(); h.plan.resolve(null); h.releaseExistingWarm(); await h.done;
  assert.equal(h.result(), null);
  assert.equal(h.events.includes("lamps:inputs"), false);
});

test("canceling a lamp slice cannot run or install its queued continuation", async () => {
  const h = introOverlapHarness({ lampSlices: 3 });
  await h.drain(); h.cancel();
  h.plan.resolve(h.fly); h.warm.resolve(); h.lampWaits.shift()(); await h.done;
  assert.equal(h.lampSteps(), 1, "no stale second step is executed");
  assert.equal(h.result(), null);
});

test("lamp failure retires planning and shader continuations with no unhandled late failure", async () => {
  const h = introOverlapHarness({ lampSlices: 3, lampThrows: true });
  await h.done;
  assert.match(h.error().message, /lamp slice failed/);
  assert.equal(h.planLive(), false);
  h.plan.reject(new Error("late planner failure")); h.warm.reject(new Error("late compile failure"));
  await h.drain();
  assert.equal(h.lampSteps(), 1);
});

test("prepared night lamps make the actual synchronous flyby bake a cache hit", async () => {
  let now = 0;
  const track = {}, lights = [0, 8, 0, 1, 1, 1, 8, 0, -1, 0, 1, 0.5, 0.1, 0, 0];
  const context = vm.createContext({
    Log: { info() {}, warn() {} }, performance: { now: () => ++now },
    G: { track, gfx: { hasLampBake: true, mobileTier: true } },
    LT: { lampBake: 1, tailLightEmit: 0, lampNearClamp: 4, floodDay: 0 },
    _tune() {}, isFloodActiveSession: () => true, buildTrackLights: () => lights,
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/lighting/lamp-bake.js"), "utf8"), context, { filename: absSrc("js/lighting/lamp-bake.js") });
  const atmo = fs.readFileSync(path.join(ROOT, "js/lighting/atmosphere.js"), "utf8");
  const start = atmo.indexOf("function prebakeLamps()");
  vm.runInContext(atmo.slice(start, atmo.indexOf("\n}\n", start) + 2), context);
  const lamps = vm.runInContext("LampBake", context);
  const h = introOverlapHarness({ lampFactory: () => context.prebakeLamps() });
  await h.drain(); h.plan.resolve(h.fly); h.warm.resolve(); await h.drain();
  for (let i = 0; i < 100 && !h.settled(); i++) {
    assert.ok(h.lampWaits.length, "unfinished lamp work has a scheduled slice");
    h.lampWaits.shift()(); await h.drain();
  }
  assert.equal(h.settled(), true); assert.equal(h.error(), undefined);
  assert.strictEqual(track._lights, lights);
  const before = lamps.gen(); assert.equal(before, 1, "sliced preparation installed exactly one bake");
  const baked = lamps.forTrack(track, track._lights, 4, undefined, true, lamps.budget(context.G.gfx));
  assert.ok(baked);
  assert.equal(lamps.gen(), before, "flyby settings reuse the prepared bake without rebuilding");
  assert.equal(h.events.filter(e => e === "warm:request").length, 1);
});

function introPlanBudgetHarness({ stepMs = 20, yieldMs = 10000, shotCount = 11, interrupt = null, interruptAtStep = 0 } = {}) {
  const game = gameSource();
  const start = game.indexOf("async function introPlan(");
  const source = game.slice(start, game.indexOf("\n}\n", start) + 2);
  let now = 0, steps = 0, yields = 0, wanted = true;
  const c = {
    _menuFly: null, track: {}, trackIdx: 0, flybyShots: null,
    performance: { now: () => now }, reloadFlybyShots() {},
    loadingScreen: { nextFlyMs: () => 24000 },
    FlybySeq: {
      DEFAULT: [], vary: () => Array.from({ length: shotCount }, (_, i) => ({ id: 'shot-' + i })), setDuration() {},
      planSteps: () => () => {
        steps++; now += stepMs;
        if (steps === interruptAtStep) {
          if (interrupt === "cancel") wanted = false;
          if (interrupt === "skip") c._studio = c._studio && { ...c._studio, skip: true };   // a garage skip (#7696) ends the drive-out only: planning goes on
        }
        return steps >= shotCount;
      },
    },
    menuSlice: async () => {
      yields++; now += yieldMs;
      if (interrupt === "cancel") wanted = false;
      if (interrupt === "skip") c._studio = c._studio && { ...c._studio, skip: true };   // a garage skip (#7696) ends the drive-out only: planning goes on
    },
  };
  vm.createContext(c); vm.runInContext(source, c);
  return { run: () => c.introPlan(() => wanted, "world", {}, 1),
    steps: () => steps, yields: () => yields, elapsed: () => now };
}

test("intro planning completes every cheap shot despite long compiler delays between slices", async () => {
  const h = introPlanBudgetHarness();
  const fly = await h.run();
  assert.ok(fly);
  assert.equal(h.steps(), 11, "all 11 shot plans finish; shader waits do not exhaust planner CPU budget");
  assert.equal(h.yields(), 10);
  assert.equal(h.elapsed(), 100220, "100 seconds of artificial waiting cost only 220ms of planning");
});

test("intro planning retains an 800ms active work budget and yields only when more work is allowed", async () => {
  const h = introPlanBudgetHarness({ stepMs: 200, shotCount: 20 });
  assert.ok(await h.run(), "a partial plan remains usable by the later flyby warmer");
  assert.equal(h.steps(), 4, "800ms of active work stops further planning");
  assert.equal(h.yields(), 3, "no unnecessary timer after the CPU budget is exhausted");
});

test("one indivisible expensive shot cannot trigger another step beyond the planning budget", async () => {
  const h = introPlanBudgetHarness({ stepMs: 1000, shotCount: 20 });
  assert.ok(await h.run());
  assert.equal(h.steps(), 1);
  assert.equal(h.yields(), 0);
});

test("intro planning rechecks cancellation after a delayed yield; a garage skip keeps planning (the flyby still flies it)", async () => {
  const h = introPlanBudgetHarness({ interrupt: "cancel" });
  assert.equal(await h.run(), null, "cancel");
  assert.equal(h.steps(), 1, "cancel: obsolete work stops before another shot");
  assert.equal(h.yields(), 1);
  const s = introPlanBudgetHarness({ interrupt: "skip" });
  assert.ok(await s.run(), "skip: a tap in the garage ends the drive-out only — the plan is still the flyby's");
  assert.equal(s.steps(), 11, "skip: every shot is still planned");
});

// Append beside the existing introOverlapHarness tests. No fixture edits needed.
test("finished cold compilation retires hidden frames while shot planning is still pending", async () => {
  const h = introOverlapHarness();
  // Simulate RAF callbacks while compilation withholds actual world renders.
  h.c.requestAnimationFrame = fn => fn();
  await h.drain();
  assert.equal(h.c._menuGate.warm, 2);
  h.warm.resolve(); await h.drain();
  assert.equal(h.c._menuGate.warm, 0, "no expensive hidden world frame while the remaining planner finishes");
  assert.equal(h.settled(), false, "retiring warm frames does not bypass planning readiness");
  h.plan.resolve(h.fly); await h.done;
  assert.strictEqual(h.result().fly, h.fly);
});

test("an obsolete cold compilation cannot retire its successor's hidden frame allowance", async () => {
  const h = introOverlapHarness();
  h.c.requestAnimationFrame = fn => fn();
  await h.drain(); h.cancel();
  h.c._menuGate.warm = 2; // a newer owner has queued its own hidden frames
  h.warm.resolve(); await h.drain();
  assert.equal(h.c._menuGate.warm, 2);
  h.plan.resolve(h.fly); await h.done;
  assert.equal(h.result(), null);
  assert.equal(h.c._menuGate.warm, 2);
});

test("a noncold preparation branch cannot retire another owner's hidden frames", async () => {
  const h = introOverlapHarness({ cold: false });
  h.c._menuGate.warm = 2;
  await h.drain(); h.warm.resolve(); await h.drain();
  assert.equal(h.c._menuGate.warm, 2);
  h.plan.resolve(h.fly); await h.done;
  assert.equal(h.c._menuGate.warm, 2);
});


test("intro planning batches cheap shots without per-shot timer latency", async () => {
  const h = introPlanBudgetHarness({ stepMs: 0.25, yieldMs: 32 });
  assert.ok(await h.run());
  assert.equal(h.steps(), 11);
  assert.equal(h.yields(), 0, "eleven cheap steps fit in one 3ms slice");
  assert.equal(h.elapsed(), 2.75);
});

test("intro planning yields after 3ms active batches, excluding delayed timers", async () => {
  const h = introPlanBudgetHarness({ stepMs: 1, yieldMs: 10000 });
  assert.ok(await h.run());
  assert.equal(h.steps(), 11);
  assert.equal(h.yields(), 3, "three batches of three and one final batch of two");
  assert.equal(h.elapsed(), 30011, "yield time spends neither active budget");
});

test("intro planning checks ownership between cheap steps in one batch; a garage skip does not cancel it", async () => {
  const h = introPlanBudgetHarness({ stepMs: 0.25, interrupt: "cancel", interruptAtStep: 2 });
  assert.equal(await h.run(), null, "cancel");
  assert.equal(h.steps(), 2);
  assert.equal(h.yields(), 0, "cancellation needs no additional work or timer");
  const s = introPlanBudgetHarness({ stepMs: 0.25, interrupt: "skip", interruptAtStep: 2 });
  assert.ok(await s.run(), "skip: planning runs to the end");
  assert.equal(s.steps(), 11);
});

test("intro planning still yields after every indivisible 50ms cold shot", async () => {
  const h = introPlanBudgetHarness({ stepMs: 50, yieldMs: 32 });
  assert.ok(await h.run());
  assert.equal(h.steps(), 11);
  assert.equal(h.yields(), 10);
  assert.equal(h.elapsed(), 870);
});

function menuPlanBatchHarness({ stepMs = 1, yieldMs = 32, shotCount = 11, cancelAtStep = 0, cancelAtYield = 0 } = {}) {
  const game = gameSource();
  const start = game.indexOf("async function menuFinish(");
  const source = game.slice(start, game.indexOf("\n}\n", start) + 2);
  let now = 0, steps = 0, yields = 0, wanted = true, warms = 0;
  const c = {
    track: {}, trackIdx: 0, _menuFly: null, _menuGate: { warm: 0 },
    performance: { now: () => now }, prepareMenuCarAssets: async () => {},
    menuIdle: async current => current(), menuLampBake: async () => false,
    warmPrograms: () => { warms++; return false; },
    loadingScreen: { nextFlyMs: () => 24000 },
    FlybySeq: {
      DEFAULT: [], vary: () => Array.from({ length: shotCount }, (_, i) => ({ id: 'shot-' + i })),
      reset() {}, setDuration() {},
      planSteps: () => () => {
        steps++; now += stepMs;
        if (steps === cancelAtStep) wanted = false;
        return steps >= shotCount;
      },
    },
    menuSlice: async () => {
      yields++; now += yieldMs;
      if (yields === cancelAtYield) wanted = false;
    },
  };
  vm.createContext(c); vm.runInContext(source, c);
  return { run: () => c.menuFinish(() => wanted, "world"), c,
    steps: () => steps, yields: () => yields, elapsed: () => now, warms: () => warms };
}

test("menu planning batches cheap shots but gives queued world warming one render opportunity", async () => {
  const h = menuPlanBatchHarness({ stepMs: 0.25 });
  await h.run();
  assert.equal(h.steps(), 11);
  assert.equal(h.yields(), 1, "one render opportunity, not a timer per shot");
  assert.equal(h.elapsed(), 34.75);
  assert.equal(h.c._menuFly.shots.length, 11);
  assert.equal(h.warms(), 1);
  assert.equal(h.c._menuGate.warm, 2, "existing hidden-frame allowance is preserved even when no compile is requested");
});

test("menu planning yields at 3ms active batches despite long timer delays", async () => {
  const h = menuPlanBatchHarness({ yieldMs: 10000 });
  await h.run();
  assert.equal(h.steps(), 11);
  assert.equal(h.yields(), 3);
  assert.equal(h.elapsed(), 30011);
  assert.equal(h.c._menuFly.shots.length, 11);
});

test("menu planning checks ownership between cheap steps and never publishes abandoned plans", async () => {
  const h = menuPlanBatchHarness({ stepMs: 0.25, cancelAtStep: 2 });
  await h.run();
  assert.equal(h.steps(), 2);
  assert.equal(h.yields(), 0);
  assert.equal(h.c._menuFly, null);
});

test("menu planning rechecks ownership after yielding before any more shot work", async () => {
  const h = menuPlanBatchHarness({ cancelAtYield: 1 });
  await h.run();
  assert.equal(h.steps(), 3);
  assert.equal(h.yields(), 1);
  assert.equal(h.c._menuFly, null);
});

test("menu planning retains full completion beyond the intro's 800ms active budget", async () => {
  const h = menuPlanBatchHarness({ stepMs: 200 });
  await h.run();
  assert.equal(h.steps(), 11);
  assert.equal(h.yields(), 10, "each indivisible expensive shot yields on its own");
  assert.equal(h.elapsed(), 2520);
  assert.equal(h.c._menuFly.shots.length, 11);
});


test("menu planning rechecks ownership after its final warm rendering opportunity", async () => {
  const h = menuPlanBatchHarness({ stepMs: 0.25, cancelAtYield: 1 });
  await h.run();
  assert.equal(h.steps(), 11);
  assert.equal(h.yields(), 1);
  assert.equal(h.c._menuFly, null, "the old plan is not published after a new request takes ownership");
});

test("re-entering an already prepared menu world re-runs nothing: no warm presents owed, no flyby replan (#11416)", async () => {
  // The REAL menuFinish + scheduleFlybyTrack (sliced from game.js), the world already built for the key:
  // the first schedule finishes the menu (2 hidden warm presents, a planned flyby); the second, for the
  // same key, finds _menuGate.done === key and must owe no presents and keep the plan it has.
  const game = gameSource();
  const slice = (sig) => { const i = game.indexOf(sig); assert.ok(i >= 0, sig); return game.slice(i, game.indexOf("\n}\n", i) + 2); };
  const source = slice("async function menuFinish(current, key)") + slice("function scheduleFlybyTrack(settle)");
  const track = { def: {} }, calls = { finish: 0, garage: 0 };
  let seed = 0;
  const c = { trackIdx: 0, track, state: "menu", setupPreviewOn: false, raceTimeOfDay: "default", raceWeather: "dry",
    _menuGate: { warm: 0, generation: 0, ready: "k", track, done: "", prep: null }, _menuFly: null, flybyBuildTimer: 0,
    menuKey: () => "k", buildKey: () => "b", bareStale: () => false, builtTrackId: "t", Tracks: { LIST: [{ id: "t" }] }, dropTrackWorld() {},
    els: { select: { hidden: false } }, $: () => ({ hidden: true }), uiExperience: null, kickRaceBundles() {}, ensureScenery: async () => {},
    gfx: { warming: () => false }, clearTimeout() {}, setTimeout: (f) => { f(); return 1; }, performance: { now: () => 0 }, Date: { now: () => ++seed },
    prepareMenuCarAssets: async () => { calls.finish++; }, menuIdle: async () => true, warmPrograms: () => true, menuLampBake: async () => false,
    menuSlice: async () => {}, loadingScreen: { nextFlyMs: () => 24000 }, bootMark() {}, garagePrewarm: async () => { calls.garage++; },
    FlybySeq: { reset() {}, setDuration() {}, DEFAULT: [], vary: (_d, s) => ["plan" + s], planSteps: () => () => true }, Log: { warn() {}, info() {} } };
  vm.createContext(c); vm.runInContext(source, c, { filename: gameFile() });
  const settle = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
  c.scheduleFlybyTrack(false); await settle();
  assert.equal(c._menuGate.done, "k", "the first schedule runs menuFinish to its end");
  assert.equal(c._menuGate.warm, 2, "and owes the new world its 2 hidden warm presents");
  const fly = c._menuFly;
  assert.ok(fly && fly.key === "k", "with a planned flyby");
  c._menuGate.warm = 0;   // the render loop drew them
  c.scheduleFlybyTrack(false); await settle();
  assert.equal(c._menuGate.warm, 0, "the same key again owes no hidden presents");
  assert.equal(c._menuFly, fly, "and keeps its flyby plan (no replan, no new seed)");
  assert.deepEqual(calls, { finish: 1, garage: 2 }, "menuFinish ran once; the garage prewarm (its own dedupe) still runs");
});

test("isFloodActiveSession returns a boolean for every session (#11416)", () => {
  const game = gameSource();
  const i = game.indexOf("const sessionDarkFor ="), src = game.slice(i, game.indexOf(";\n", i) + 2) + symbolSource("function isFloodActiveSession()");
  for (const track of [null, { def: null }, { def: { night: undefined } }, { def: { night: 1 } }, { def: { night: false } }])
    for (const raceTimeOfDay of ["default", "day", "night", "dusk", "dawn"]) {
      const c = { track, raceTimeOfDay };
      vm.createContext(c); vm.runInContext(src + "\nthis.out = isFloodActiveSession();", c, { filename: gameFile() });
      assert.equal(typeof c.out, "boolean", JSON.stringify({ track, raceTimeOfDay }));
      assert.equal(c.out, raceTimeOfDay !== "day" && (raceTimeOfDay !== "default" || !!(track && track.def && track.def.night)));
    }
});

test("_menuGate declares every field it carries, prep included (#11416)", () => {
  const game = gameSource(), i = game.indexOf("const _menuGate = {"), c = {};
  vm.createContext(c); vm.runInContext(game.slice(i, game.indexOf("};", i) + 2) + "\nthis.gate = _menuGate;", c, { filename: gameFile() });
  assert.equal("prep" in c.gate && c.gate.prep, null, "prep is in the literal, null until the first schedule");
});

test("warmPrograms dedupes on the build key: weather asks no second warm, darkness and tier do (#13704)", () => {
  const game = gameSource(), line = (t) => { const a = game.indexOf(t); assert.ok(a >= 0, t + " moved"); return game.slice(a, game.indexOf("\n", a)); };
  let warms = 0, dark = false, tier = 4, rev = "";
  const c = {
    trackIdx: 0, raceTimeOfDay: "default", raceWeather: "dry", Tracks: { LIST: [{ id: "t0" }] }, sessionDarkFor: () => dark,
    fieldSize: () => 20, PerfGov: { tier: () => tier }, gfx: { warm: () => { warms++; } }, carDraw: { warmCockpitTelemetry() {} },
    customTeam: { rowRev: () => rev }, LT: { festive: 0 },
    menuKey: (idx) => [idx, c.raceTimeOfDay, c.raceWeather, 20].join("|"),
  };
  vm.createContext(c);
  vm.runInContext(["let _warmKey = \"\";", line("const buildKey = (idx) =>"), line("const _warmed = new Set();"), line("const warmPrograms = (tag = \"\") =>"),
    "this.warm = warmPrograms; this.key = () => _warmKey;"].join("\n"), c, { filename: gameFile() });
  assert.equal(c.warm(), true); assert.equal(warms, 1);
  c.raceWeather = "wet";
  assert.equal(c.warm(), false, "a weather-only change is not a new build"); assert.equal(warms, 1);
  assert.equal(c.key(), "0|default|wet|20", "_warmKey still names the menu world, so the race entry skips its own warm");
  c.raceTimeOfDay = "dusk";
  assert.equal(c.warm(), false, "a same-darkness time change is not a new build"); assert.equal(warms, 1);
  dark = true;
  assert.equal(c.warm(), true, "a darkness change builds a new world"); assert.equal(warms, 2);
  assert.equal(c.warm("|lit"), true, "a dark world's lit warm keeps its own key"); assert.equal(c.warm("|lit"), false); assert.equal(warms, 3);
  tier = 2;
  assert.equal(c.warm(), true, "a tier crossing below 3 rebuilds the world, so it warms again"); assert.equal(warms, 4);
  rev = "NOV";
  assert.equal(c.warm(), true, "a MY TEAM edit is a new build (#14964)"); assert.equal(warms, 5);
});

test("the menu lights a dry DEFAULT night circuit after its lamp bake, and leaves a day one to the build (#16156)", async () => {
  const game = gameSource(), i = game.indexOf("const sessionDarkFor ="), order = [];
  const c = {
    trackIdx: 0, raceTimeOfDay: "default", raceWeather: "dry", setTimeout,
    Tracks: { LIST: [{ id: "bahrain", night: true }, { id: "monza", night: false }] },
    applyRaceSettings: () => { order.push("light"); },
    _atmo: { prebakeLamps: () => { let n = 0; return () => { order.push("bake"); return ++n === 2; }; } },
  };
  vm.createContext(c);
  vm.runInContext(game.slice(i, game.indexOf(";\n", i) + 2) + symbolSource("async function menuLampBake(current)") + "\nthis.bake = menuLampBake;", c, { filename: gameFile() });
  const run = async (trackIdx, raceTimeOfDay) => { Object.assign(c, { trackIdx, raceTimeOfDay }); await c.bake(() => true); return order.splice(0); };
  assert.deepEqual(await run(0, "default"), ["bake", "bake", "light"], "dry DEFAULT at night");
  assert.deepEqual(await run(0, "night"), ["bake", "bake", "light"], "an explicit night takes the same pass");
  assert.deepEqual(await run(1, "default"), ["bake", "bake"], "a bright session was already lit when its build landed");
});
