/* race-session-lazy.test.mjs — LAZY_RACE_SESSION stub + ensureRaceSession. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import path from "path";
import vm from "vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { GAME_REL, gameSource, symbolSource } from "../helpers/game-source.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const src = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

test("manifest keeps session-stub on FULL and pit-lane in LAZY_RACE_SESSION", () => {
  const m = require("../../tools/manifest.cjs");
  assert.ok(m.FULL.includes("js/race/session-stub.js"));
  assert.ok(!m.FULL.includes("js/race/pit-lane.js"));
  assert.ok(m.LAZY_RACE_SESSION.includes("js/race/pit-lane.js"));
  assert.ok(m.LAZY_RACE_SESSION.includes("js/race/race-radio.js"));
  // #4748: the coach body is LAZY_RACE_SESSION; its FULL façade keeps DrivingCoach.create(G) for UiExperience.
  const deferred = (list) => list.filter((f) => f.startsWith("js/race/driving-coach") || f === "js/fx/visor-optics.js");
  assert.deepEqual([deferred(m.FULL), deferred(m.LAZY_RACE_SESSION)],
    [["js/race/driving-coach-boot.js"], ["js/fx/visor-optics.js", "js/race/driving-coach.js"]],
    "the coach façade stays FULL; its body and helmet optics load once with the race session");
});

test("camera rig modules ride the race session, not the shell", () => {
  const m = require("../../tools/manifest.cjs");
  const lb = src("js/core/lazy-bundles.js");
  const rigs = { "js/camera/extra-rigs.js": "ExtraRigs", "js/camera/trackside.js": "TracksideCams", "js/camera/cam-avoid.js": "CamAvoid" };
  const files = Object.keys(rigs);
  const row = (f) => lb.includes('"' + f + '": () => typeof ' + rigs[f] + ' !== "undefined"');
  const state = {
    inFull: files.filter((f) => m.FULL.includes(f)),
    inSession: files.filter((f) => m.LAZY_RACE_SESSION.includes(f)),
    readyRows: files.filter(row),
  };
  assert.deepEqual(state, { inFull: [], inSession: files, readyRows: files });
});

test("session stub installs PitLane/Reliability and create() is inert", () => {
  const sb = {
    console,
    Log: { info() {}, warn() {}, debug() {} },
  };
  vm.runInNewContext(src("js/race/session-stub.js"), sb, { filename: absSrc("js/race/session-stub.js") });
  assert.equal(sb.PitLane._stub, true);
  assert.ok(sb.Reliability.isLevel("off"));
  assert.equal(sb.Reliability.isLevel("nope"), false);
  const pits = sb.PitLane.create({});
  assert.equal(pits.inLane({}), false);
  // RaceSettings.buildRaceSettings / wireRaceSettings (menu, before ensure).
  assert.equal(pits.pinnedStops(), null);
  assert.equal(typeof pits.setPinnedStops, "function");
  assert.equal(pits.lossS(), 0);
  const radio = sb.RaceRadio.create({});
  assert.equal(radio.callsResult(), false);
  assert.equal(radio.chat(), "normal");
  assert.equal(radio.comm(), "tv");
  assert.equal(sb.Damage.blank().hits, 0);
});

test("ensureRaceSession reinjects real PitLane and calls onRaceSessionReady", async () => {
  const loader = src("js/core/script-loader.js");
  const bundles = src("js/core/lazy-bundles.js");
  const loaded = [];
  const ctx = vm.createContext({
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [],
      LAZY_RACE: [], LAZY_RACE_SESSION: ["js/race/pit-lane.js"], LAZY_RACE_SESSION_EDGES: [],
      LAZY_AUDIO: [], LAZY_AUDIO_EDGES: [],
      SCENERY_DIR: "", LAZY_SCENERY: [], LAZY_DATA: [], LAZY_DATA_EDGES: [],
      LAZY_NET: [], LAZY_NET_EDGES: [],
    },
    window: { __APEX_BUILD: "test" },
    PitLane: { _stub: true, create: () => ({ _stub: true }) },
    Tracks: { LIST: [], circuitPayloadResident: () => true, hydrate: () => true },
    Log: { warn() {}, info() {} },
    els: {},
    __ready: 0,
    queueMicrotask: (fn) => queueMicrotask(fn),
    requestIdleCallback() { return 1; },
    setTimeout() {},
    document: {
      createElement() { return { dataset: {}, remove() {} }; },
      head: { appendChild(node) {
        loaded.push(node.src);
        // Simulate reinjection: drop stub flag.
        ctx.PitLane = { _stub: false, create: () => ({ real: true }) };
        queueMicrotask(() => node.onload());
      } },
    },
  });
  vm.runInContext(loader + "\n" + bundles + `
    const lb = LazyBundles.create({
      els, loadBackendScripts: ScriptLoader.create().load,
      getContext: () => ({}),
      applyLightTuneIfReady() {},
      bindAgent() {}, createNetwork() { return { wire() {} }; },
      onAudioReady() {},
      onRaceSessionReady() { __ready++; },
    });
    globalThis.__ensure = lb.ensureRaceSession;
  `, ctx);
  const ok = await ctx.__ensure();
  assert.equal(ok, true);
  assert.equal(ctx.__ready, 1);
  assert.equal(ctx.PitLane._stub, false);
  assert.ok(loaded.some((u) => String(u).includes("pit-lane.js")));
});

test("lazy visor optics retry an incomplete load and bind the live context before race readiness", async () => {
  const files = ["js/fx/visor-optics.js"], G = { marker: "live-game-context" }, bound = [], ready = [];
  const ctx = vm.createContext({ ApexRoster: { ...require("../../tools/manifest.cjs"), LAZY_RACE_SESSION: files },
    window: {}, Log: { warn() {}, error() {} }, requestIdleCallback() { return 1; }, setTimeout() {} });
  vm.runInContext(src("js/core/lazy-bundles.js"), ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  const create = vm.runInContext("LazyBundles.create", ctx);
  let attempts = 0;
  const bundle = create({ els: {}, getContext: () => G, onRaceSessionReady() { ready.push(bound.at(-1)); },
    async loadBackendScripts(paths, edges, opts) {
      attempts++;
      if (attempts === 1) return false;
      ctx.VisorOptics = { bind: value => bound.push(value) };
      for (const file of paths) { assert.equal(opts.ready(file), true); opts.loaded.add(file); }
      return true;
    } });
  assert.equal(await bundle.ensureRaceSession(), false);
  assert.equal(ready.length, 0, "failed optics never reports a ready race session");
  assert.equal(await bundle.ensureRaceSession(), true);
  assert.deepEqual(bound, [G]);
  assert.deepEqual(ready, [G], "context is bound before session preparation callbacks");
  assert.equal(await bundle.ensureRaceSession(), true);
  assert.equal(attempts, 2, "completed optics are never reinjected");
  const resident = create({ els: {}, getContext: () => G,
    loadBackendScripts() { throw new Error("resident optics must not reload"); } });
  assert.equal(await resident.ensureRaceSession(), true);
  assert.deepEqual(bound, [G, G], "already-resident optics also bind at race readiness, never during eager game evaluation");
});

// #2625: a never-resolving file makes ScriptLoader call onSlow; the loading card's line changes.
test("ensureRaceSession slow load shows SLOW CONNECTION on the loading card", async () => {
  const loader = src("js/core/script-loader.js"), bundles = src("js/core/lazy-bundles.js"), card = src("js/ui/loading-card.js"), screen = src("js/ui/loading-screen.js");
  const gp = { textContent: "Please wait" }, root = { hidden: false };
  const ctx = vm.createContext({
    ApexRoster: { DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [], LAZY_RACE: [],
      LAZY_RACE_SESSION: ["js/race/pit-lane.js"], LAZY_RACE_SESSION_EDGES: [], LAZY_AUDIO: [], LAZY_AUDIO_EDGES: [],
      SCENERY_DIR: "", LAZY_SCENERY: [], LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_NET: [], LAZY_NET_EDGES: [] },
    window: { __APEX_BUILD: "test", setTimeout, clearTimeout },
    PitLane: { _stub: true }, Tracks: { LIST: [], circuitPayloadResident: () => true, hydrate: () => true },
    Log: { warn() {}, info() {} }, els: {}, queueMicrotask, requestIdleCallback() { return 1; },
    UpdateCheck: { prepareLazyLoad: async () => true, blocksLazyLoad: () => false },
    setTimeout, clearTimeout,
    document: {
      getElementById: (id) => (id === "loading" ? root : id === "ld-gp" ? gp : null),
      createElement: () => ({ dataset: {}, remove() {} }),
      head: { appendChild() { /* never loads */ } },
    },
  });
  vm.runInContext(loader + "\nthis.ScriptLoader = ScriptLoader;\n" + card + "\n" + screen + "\nthis.LoadingScreen = LoadingScreen;", ctx);
  vm.runInContext(bundles + `
    const lb = LazyBundles.create({ els, loadBackendScripts: (f, e, o) => ScriptLoader.create().load(f, e, Object.assign({ slowMs: 30, deadlineMs: 5000 }, o)), getContext() {}, onRaceSessionReady() {} });
    globalThis.__ensure = lb.ensureRaceSession;`, ctx);
  void ctx.__ensure();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(gp.textContent, "SLOW CONNECTION — still loading…");
});

// #2625: on failure the card offers Retry and Back to menu.
test("LoadingScreen.failed shows Retry + Back to menu and resolves the choice", async () => {
  const screen = src("js/ui/loading-card.js") + "\n" + src("js/ui/loading-screen.js");
  const mk = () => {
    const els = {}, mkEl = () => { const e = { children: [], listeners: {}, textContent: "", appendChild(c) { e.children.push(c); }, remove() { e.removed = true; }, addEventListener(t, f) { e.listeners[t] = f; } }; return e; };
    els.loading = { hidden: false }; els["ld-gp"] = mkEl(); els["ld-text"] = mkEl();
    const ctx = vm.createContext({ document: { getElementById: (i) => els[i] || null, createElement: mkEl }, Log: { warn() {} } });
    vm.runInContext(screen + "\nthis.LoadingScreen = LoadingScreen;", ctx);
    return { ctx, els };
  };
  for (const [idx, want] of [[0, "retry"], [1, "back"]]) {
    const { ctx, els } = mk();
    const p = ctx.LoadingScreen.failed();
    const row = els["ld-text"].children[0];
    assert.deepEqual(row.children.map((b) => b.textContent), ["Retry", "Back to menu"]);
    assert.equal(els["ld-gp"].textContent, ctx.LoadingScreen.FAIL_TEXT);
    row.children[idx].listeners.click();
    assert.equal(await p, want);
  }
  const { ctx, els } = mk(); els.loading.hidden = true;
  assert.equal(await ctx.LoadingScreen.failed(), "back");
});

test("startRace retries the race-session load on Retry and quits to menu on Back", async () => {
  // The REAL startRaceBody (runStartRaceBody below): the load fails, the card
  // answers, and the body either loads again or falls through to the menu.
  let r = await runStartRaceBody({ sessionSeq: [false, true], choices: ["retry"] });
  assert.equal(r.v, "built", "fail -> Retry -> loaded: the race builds");
  assert.equal(r.loads, 2, "Retry re-ran ensureRaceSession");
  assert.equal(r.asked, 1, "the card asked once");
  assert.deepEqual(r.log, [], "no quit on a successful retry");
  r = await runStartRaceBody({ sessionSeq: [false, false, true], choices: ["retry", "retry"] });
  assert.equal(r.v, "built"); assert.equal(r.loads, 3, "every Retry loads again"); assert.equal(r.asked, 2);
  r = await runStartRaceBody({ sessionSeq: [false, false], choices: ["retry", "back"] });
  assert.equal(r.v, false); assert.equal(r.loads, 2); assert.equal(r.asked, 2);
  assert.deepEqual(r.log, ["quitToMenu"], "Back after a failed retry quits to the menu");
  r = await runStartRaceBody({ sessionSeq: [false], choices: ["back"] });
  assert.equal(r.v, false); assert.equal(r.loads, 1, "Back never loads again"); assert.deepEqual(r.log, ["quitToMenu"]);
});

// WP-G4 (review 2026-10-27 r2 F4): Career.markWeekendStarted() stamps
// season.startedRound, escrows planning and saves. It ran right after the first
// yield, so a failed session load + BACK, a save conflict or a lost GPU context
// locked the round's brief with no race run. Run the REAL startRaceBody in a VM
// with every dependency stubbed (game-vm UA: no yields) and read the stamp.
function runStartRaceBody({ sessionOk = true, conflict = false, ctxLost = false, sessionSeq = null, choices = null, needsQuali = false } = {}) {
  const season = { round: 5 }, log = [];
  // sessionSeq: successive ensureRaceSession() results; choices: successive LoadingScreen.failed() answers.
  const seq = sessionSeq ? [...sessionSeq] : null, picks = choices ? [...choices] : null, n = { loads: 0, asked: 0 };
  const STOP = new Error("past the mark");
  const fn = () => {}, obj = new Proxy({}, { get: (t, k) => (k === "then" ? undefined : fn) });
  const ctx = vm.createContext({
    navigator: { userAgent: "Mozilla/5.0 apex-game-vm" }, window: { LightPresets: {} },
    RaceEntryProfile: obj, LoadingScreen: { failed: async () => { n.asked++; return picks && picks.length ? picks.shift() : "back"; } }, loadingScreen: obj,
    isCareer: () => true,
    Career: { inCareer: () => false, conflicted: () => conflict, markWeekendStarted() { if (!conflict) season.startedRound = season.round; } },
    ensureCareerBody: async () => true, ensureRaceSession: async () => { n.loads++; return seq ? !!seq.shift() : sessionOk; }, ensureAudio: async () => true, lazyBundles: { ensureResultsSheet: async () => true }, ensureLightPresets: async () => true,
    quitToMenu: () => log.push("quitToMenu"), quitToMenuAfterCtxLost: () => log.push("ctxLost"), announce: fn,
    radioVoice: obj, flow: "race", season, SeasonCal: { conflicted: () => false, canRace: () => true, lapsFor: (n) => n },
    resultsCam: obj, RaceCeremony: { resetLive: fn }, _roadReflectionTransition: {}, IncidentSim: obj, raceCtl: obj, wxArc: obj, DebrisWorld: obj, Scopes: obj,
    banner: obj, raceMessageHistory: null, announcer: {}, hud: {}, _menuGate: {},
    loadTrack: fn, trackIdx: 0, drills: null, gfxContextLost: () => ctxLost, releaseFieldScratch: fn, makeCars: fn, garageBuild: { prepare: fn }, coach: obj, PerfGov: obj,
    cars: [], player: {}, raceLaps: 5, isQuali: () => false, duelOn: () => false, isTimeTrial: () => false, applyRaceSettings: fn, lapRec: {}, frame: {},
    isWetRoad: () => false, Particles: obj, gridFromQuali: () => needsQuali, runBackOrder: () => null, quali: { order: () => null },   // #12405 G1: a required grid, no stored order
    openQuali: async () => log.push("openQuali"), G: {}, LastOut: { start: () => { throw STOP; } },
  });
  vm.runInContext(symbolSource("async function startRaceBody()") + "\nglobalThis.__run = startRaceBody;", ctx, { filename: "vm-slice:startRaceBody" });
  return ctx.__run().then((v) => ({ v, season, log, ...n }), (e) => { if (e !== STOP) throw e; return { v: "built", season, log, ...n }; });
}

test("startRaceBody locks the career brief only once the session loaded, no conflict and the track built", async () => {
  let r = await runStartRaceBody({ sessionOk: false });
  assert.equal(r.v, false); assert.deepEqual(r.log, ["quitToMenu"]);
  assert.notEqual(r.season.startedRound, r.season.round, "session bundle failed + BACK: no race ran, the brief stays open");
  r = await runStartRaceBody({ conflict: true });
  assert.equal(r.v, false); assert.notEqual(r.season.startedRound, r.season.round, "save conflict: quit before the stamp");
  r = await runStartRaceBody({ ctxLost: true });
  assert.equal(r.v, false); assert.deepEqual(r.log, ["ctxLost"]);
  assert.notEqual(r.season.startedRound, r.season.round, "GPU context lost during the build: no race ran");
  r = await runStartRaceBody();
  assert.equal(r.v, "built"); assert.equal(r.season.startedRound, r.season.round, "a race that reaches the grid locks the brief");
  // #12405 G1: a career race that needs qualifying and has no stored order redirects to the quali sheet: no race ran.
  r = await runStartRaceBody({ needsQuali: true });
  assert.equal(r.v, false); assert.deepEqual(r.log, ["openQuali"]);
  assert.notEqual(r.season.startedRound, r.season.round, "quali redirect: the weekend is not marked started");
});

// #12405 G2: skipToResults on a scrubbed replay (platform-session's hide handler after the finish) called
// G.endRace, which returns early while replayBuf.isScrubbing(): the round was left unscored. The stub endRace
// models that guard (js/game.js endRace) and stands in for the career save.
test("skipToResults ends a replay scrub so the results settle (career save written)", () => {
  let scrubbing = true; const saves = [];
  const ctx = vm.createContext({
    postFinishWait: () => true, resultT: 5, $: () => ({}), addEventListener() {},   // the slice carries the next lines (button + key wiring)
    replayBuf: { isScrubbing: () => scrubbing, endScrub: () => { const was = scrubbing; scrubbing = false; return was; } },
    G: { endRace(forced, quitting) { if (ctx.replayBuf.isScrubbing()) return; saves.push({ quitting: !!quitting }); } },
  });
  vm.runInContext(symbolSource("function skipToResults(") + "\nglobalThis.__skip = skipToResults;", ctx, { filename: "vm-slice:skipToResults" });
  assert.equal(ctx.__skip(), true);
  assert.equal(scrubbing, false, "the scrub ended before endRace");
  assert.deepEqual(saves, [{ quitting: false }], "endRace settled the round");
  saves.length = 0; assert.equal(ctx.__skip(true), true); assert.deepEqual(saves, [{ quitting: true }], "no scrub: endRace runs as before");
});

// #12405 G3: startRaceBody entered "count" (countT = 0) before awaiting warmCockpitRig and mirrorPass.prepareRace,
// and the frame loop's solo countT += … ran under the loading cover. Run the REAL body against a stub-everything
// global, hold the rig warm open, and tick the REAL countdown lines (the frame loop's credit, update()'s guard).
test("countT holds at 0 while the cockpit rig warms, then counts", async () => {
  const fn = () => {}, any = new Proxy(fn, { get: (t, k) => (k === "then" ? undefined : any), apply: () => undefined });
  let release; const rig = new Promise((r) => { release = r; });
  const known = {
    navigator: { userAgent: "Mozilla/5.0 apex-game-vm" }, document: { hidden: false, body: { classList: any } }, window: { LightPresets: {} },
    state: "menu", feel: {}, headlessMode: false, player: { team: {} }, cars: [], season: { round: 1 }, flow: "race", drills: null,
    setState(st) { known.state = st; }, isCareer: () => false, gfxContextLost: () => false, LastOut: undefined,
    ensureRaceSession: async () => true, ensureAudio: async () => true, lazyBundles: { ensureResultsSheet: async () => true },
    SeasonCal: { conflicted: () => false, canRace: () => true, lapsFor: (n) => n }, Career: { inCareer: () => false, conflicted: () => false },
    gridFromQuali: () => false, runBackOrder: () => null, isQuali: () => false, duelOn: () => false, isTimeTrial: () => false, isWetRoad: () => false, realRace: { status: () => ({ active: false }), isWatch: () => false },
    els: { hud: {}, lights: { children: [], classList: any }, pausebtn: {} },
    RaceEntryProfile: { lap: fn, mark: fn, span: (n, f) => f(), spanAsync: (n, f) => f(), requestWarm: fn, raiseHandoff: fn },
    carDraw: { warmCockpitRig: () => rig }, mirrorPass: { prepareRace: async () => {} }, carWarmed: async (f) => f(), warmCarAssetsAsync: async () => {},
    vTop: () => 0, gripMult: () => 1, driveTune: { PACE: 0, ROAD_FOLLOW: 0 }, raceLineAssist: 0, playerMods: null,
    quitToMenu: () => { throw new Error("quitToMenu"); }, quitToMenuAfterCtxLost: () => { throw new Error("ctxLost"); },
    netStart: null, netPlay: null, _dtMs: 100, dt: 0.1, dropped: 0, startLights: { countCredit: (s) => s }, StartLights: { tape: { arm: fn, count: (c, d) => c + d } },
  };
  const ctx = vm.createContext(new Proxy(known, {
    has: () => true, get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : any), set: (t, k, v) => { t[k] = v; return true; },
  }));
  const game = gameSource();
  const credit = game.split("\n").find((l) => l.includes("countT += startLights.countCredit("));
  const guard = game.split("\n").find((l) => l.includes("drills?.active()?.staging) return;"));
  assert.ok(credit && guard, "the two countdown lines are found in the game source");
  vm.runInContext(symbolSource("async function startRaceBody()") + "\n__run = startRaceBody;" +
    `\n__credit = function () { ${credit}\n};\n__tick = function () { __credit();\n if (state === "count") (function () { ${guard}\n countT = StartLights.tape.count(countT, dt); })(); };`, ctx, { filename: "vm-slice:startRaceBody" });
  const done = known.__run();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(known.state, "count", "the body entered the countdown and waits on the rig warm");
  for (let i = 0; i < 5; i++) known.__credit();
  assert.equal(known.countT, 0, "the frame loop's solo credit holds under the cover");
  for (let i = 0; i < 5; i++) known.__tick();
  assert.equal(known.countT, 0, "update()'s count branch holds too: no lamp time burns under the cover");
  release(); await done;
  known.__tick();
  assert.ok(known.countT > 0, "the lights count once the warms resolve");
});

test("optional garage exterior coalesces loading and retries without holding a race-session promise", async () => {
  const manifest = require("../../tools/manifest.cjs"), files = manifest.LAZY_GARAGE_EXTERIOR;
  assert.deepEqual(files, ["js/garage/exterior-geometry.js", "js/garage/exterior.js"]);
  let settle, calls = 0;
  const pending = new Promise(resolve => { settle = resolve; });
  const ctx = vm.createContext({ ApexRoster: { ...manifest, LAZY_RACE_SESSION: ["test-session.js"] }, window: {}, Log: {warn(){}},
    loadScripts(list, _edges, options) { calls++; assert.deepEqual(Array.from(list), files); assert.equal(options.strict, true); if (calls === 1) return pending; ctx.GarageExterior = {}; ctx.GarageExteriorGeometry = {}; return Promise.resolve(true); } });
  vm.runInContext(src("js/core/lazy-bundles.js"), ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  const bundles = vm.runInContext("LazyBundles", ctx).create({els:{},loadBackendScripts:ctx.loadScripts});
  const first = bundles.ensureGarageExterior();
  assert.equal(bundles.ensureGarageExterior(), first); assert.equal(calls, 1);
  assert.equal(await bundles.ensureRaceSession(), true, "resident race session never waits for optional exterior");
  settle(false); assert.equal(await first, false);
  assert.equal(await bundles.ensureGarageExterior(), true); assert.equal(calls, 2, "a failed optional fetch can retry");
  assert.equal(await bundles.ensureGarageExterior(), true); assert.equal(calls, 2, "resident globals need no extra fetch");
});

// #4274 item 15: the wave is preloaded together, then evaluated one file at a time in edge order with a
// main-thread yield between evals (it used to inject every file at once: one long frame of evals).
test("ensureRaceSession evaluates its wave one file at a time, a yield between, after one preload of the whole wave", async () => {
  const bundles = src("js/core/lazy-bundles.js");
  const ev = [];
  const files = ["js/race/duel.js", "js/race/spotter.js", "js/race/pit-lane.js"];
  const ctx = vm.createContext({
    ApexRoster: { DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [], LAZY_RACE: [],
      LAZY_RACE_SESSION: files, LAZY_RACE_SESSION_EDGES: [["js/race/pit-lane.js", "js/race/duel.js"]], LAZY_AUDIO: [], LAZY_AUDIO_EDGES: [],
      SCENERY_DIR: "", LAZY_SCENERY: [], LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_NET: [], LAZY_NET_EDGES: [] },
    Duel: { _stub: true }, Spotter: { _stub: true }, PitLane: { _stub: true },
    window: {}, Tracks: { LIST: [] }, Log: { warn() {}, info() {}, error() {} }, els: {}, queueMicrotask,
    requestIdleCallback() { return 1; }, setTimeout() {}, clearTimeout() {},
    scheduler: { yield: () => { ev.push("yield"); return Promise.resolve(); } },
    ScriptLoader: { preload: (f) => { ev.push("preload " + f.join(",")); return f.length; } },
    __load: async (f, edges, o) => {
      ev.push("load " + f.join(","));
      const G = { "js/race/duel.js": "Duel", "js/race/spotter.js": "Spotter", "js/race/pit-lane.js": "PitLane" };
      for (const x of f) { ctx[G[x]] = { _stub: false }; if (o.ready(x)) o.loaded.add(x); }
      return true;
    },
  });
  vm.runInContext(bundles + `
    const lb = LazyBundles.create({ els, loadBackendScripts: __load, getContext() {}, onRaceSessionReady() {} });
    globalThis.__ensure = lb.ensureRaceSession;`, ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  assert.equal(await ctx.__ensure(), true);
  assert.deepEqual(ev, ["preload js/race/duel.js,js/race/spotter.js,js/race/pit-lane.js",
    "load js/race/spotter.js", "yield", "load js/race/pit-lane.js", "yield", "load js/race/duel.js"],
    "one preload, then one eval per task; pit-lane before duel (its edge)");
});

// #16130: after a deploy every retry of a refused file fails, so a door that says "check your connection" is a dead end.
// The real failText over an UpdateCheck that has (or has not) seen a newer build, at each door that uses it.
function failDoor(newer) {
  const els = {}, mkEl = () => ({ children: [], textContent: "", appendChild(c) { this.children.push(c); }, remove() {}, addEventListener() {} });
  els.loading = { hidden: false }; els["ld-gp"] = mkEl(); els["ld-text"] = mkEl();
  const asked = [];
  const ctx = vm.createContext({ document: { getElementById: (i) => els[i] || null, createElement: mkEl }, Log: { info() {}, warn() {} },
    UpdateCheck: { blocksLazyLoad: (o) => { asked.push(o && o.quiet); return newer; } } });
  for (const rel of ["js/ui/loading-card.js", "js/ui/loading-screen.js"]) vm.runInContext(src(rel), ctx, { filename: absSrc(rel) });
  vm.runInContext("this.LoadingScreen = LoadingScreen;", ctx);
  return { ctx, els, asked };
}
test("#16130: the loading card's failure names a newer build when there is one", () => {
  const old = failDoor(true);
  old.ctx.LoadingScreen.failed();
  assert.equal(old.els["ld-gp"].textContent, "UPDATE READY — go back to the menu to reload");
  assert.deepEqual(old.asked, [true], "asked quietly: the refusal was already spoken");
  const cur = failDoor(false);
  cur.ctx.LoadingScreen.failed();
  assert.equal(cur.els["ld-gp"].textContent, cur.ctx.LoadingScreen.FAIL_TEXT);
});
test("#16130: a refused Data Hub says UPDATE READY under a newer build, else names the connection", async () => {
  for (const [newer, want] of [[true, "UPDATE READY — RELOAD TO CONTINUE"], [false, "COULD NOT LOAD — CHECK YOUR CONNECTION OR RELOAD"]]) {
    const { ctx } = failDoor(newer), said = [];
    Object.assign(ctx, { said, titleVisit: 1, homeDataHubActivation: 0, state: "menu", announce: (t) => said.push(t), ensureDataHub: async () => false });
    const game = gameSource(), body = game.match(/\nfunction openDataHub\([\s\S]*?\n\}\n/);
    assert.ok(body, "game.js declares openDataHub");
    vm.runInContext(body[0] + "\nthis.openDataHub = openDataHub;", ctx, { filename: absSrc(GAME_REL) });
    assert.equal(await ctx.openDataHub("home"), false);
    assert.deepEqual(said, [want]);
  }
});
