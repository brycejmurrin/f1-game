// LEARN's THUMB DRILL (js/learn-drills/thumb-drill.js, #6927): the on-track scorer cuts each corner's window from the
// live input trace around the car's apex crossing and scores it with the trainer's own ThumbTrainer.score, so a
// scripted trace driven through a corner scores exactly what the off-track trainer gives the same inputs. A rewind
// drops what it undid; the line closes a lap. And the arc never reaches the driver: the drill reads no curvature or
// racing line and writes nothing to a car.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { bootLazy } from "../helpers/drill-boot.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";

const require = createRequire(import.meta.url);
const src = rel => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");

function load() {
  const ctx = vm.createContext({ Log: { info() {}, warn() {} } });
  ensureGameModes(ctx);
  for (const rel of ["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"]) vm.runInContext(src(rel), ctx, { filename: absSrc(rel) });
  return vm.runInContext("({ ThumbTrainer, ThumbDrill })", ctx);
}
function vegas(TT, TD) {
  const { Tracks } = require("../../tools/lib/track-build-vm.cjs").buildContext({});
  const def = Tracks.LIST.find(d => d.id === "vegas");
  const total = 6200;
  return { def, total, marks: TD.apexes(def, total, TT.CORNERS) };
}
// Drive one corner at a steady 40 m/s, 60 Hz, with inputs from `inputs(u)` at script time u; t0 is the race clock at u=0.
function drive(TT, mark, name, inputs, t0 = 100) {
  const C = TT.script(name), v = 40, rows = [], lead = 1.2;
  for (let i = 0; ; i++) {
    const u = -lead + i / 60;
    if (u > C.dur + 0.3) break;
    const x = inputs(u, C);
    rows.push({ u, t: t0 + u, s: mark.s + (u - C.apex) * v, a: x.a, b: x.b, g: x.g });
  }
  return rows;
}
const onScript = (u, C) => ({ a: C.target(Math.max(0, u)), b: C.brake(Math.max(0, u)), g: C.gas(Math.max(0, u)) });

test("the 17 marks are the Vegas apexes in CORNERS order, inside the lap", () => {
  const { ThumbTrainer: TT, ThumbDrill: TD } = load();
  const { def, total, marks } = vegas(TT, TD);
  assert.equal(marks.length, 17);
  assert.equal(def.turns.length, 17);
  marks.forEach((m, i) => {
    assert.equal(m.name, "T" + (i + 1));
    assert.ok(m.s > 0 && m.s < total);
    if (i) assert.ok(m.s > marks[i - 1].s, m.name + " after " + marks[i - 1].name);
  });
  // The spec jumps to lap fraction 0.978 to drive T17 into the line: T17's apex must lie ahead of it.
  assert.ok(def.turns[16] > 0.978 + 1.2 * 45 / total, "T17 apex " + def.turns[16]);
});

for (const [name, label, inputs] of [
  ["T6", "on the script", onScript],
  ["T6", "arrow 0.3 s late, gas early", (u, C) => ({ a: C.target(Math.max(0, u - 0.3)), b: C.brake(Math.max(0, u)), g: C.gas(Math.max(0, u + 0.25)) })],
  ["T7", "a lift held on gas", (u, C) => ({ a: C.target(Math.max(0, u)), b: 0, g: 1 })],
  ["T15", "the flick", onScript],
]) {
  test(`${name} ${label}: the live score equals ThumbTrainer.score on the same window`, () => {
    const { ThumbTrainer: TT, ThumbDrill: TD } = load();
    const { total, marks } = vegas(TT, TD);
    const mark = marks.find(m => m.name === name);
    const rows = drive(TT, mark, name, inputs);
    const scorer = TD.createScorer(TT, [mark], total);
    const scored = rows.flatMap(r => scorer.step({ t: r.t, s: r.s, a: r.a, b: r.b, g: r.g }).scored);
    assert.equal(scored.length, 1, "one score per corner");
    const C = TT.script(name);
    // The window the trainer would have recorded: script time 0..dur. The apex crossing is interpolated between
    // frames, so the window lines up with the script to within float noise.
    const rec = rows.filter(r => r.u >= -1e-9 && r.u <= C.dur + 1e-9).map(r => ({ t: r.u, s: r.a, b: r.b, g: r.g }));
    const want = TT.score(name, rec);
    for (const k of ["all", "arrow", "brake", "gas"]) assert.ok(Math.abs(scored[0][k] - want[k]) < 0.02, `${k}: ${scored[0][k]} vs ${want[k]}`);
    assert.deepEqual([...scored[0].tips], [...want.tips]);
    if (label === "on the script") assert.ok(scored[0].all >= 0.95, "the script itself scores clean: " + scored[0].all);
  });
}

test("a rewind drops the open window and the corners after the car's new place", () => {
  const { ThumbTrainer: TT, ThumbDrill: TD } = load();
  const { total, marks } = vegas(TT, TD);
  const scorer = TD.createScorer(TT, marks, total);
  const t1 = marks[0], t2 = marks[1];
  // Drive from before T1 through T2 on a steady clock.
  let t = 10, s = t1.s - 150, done = [];
  while (s < t2.s + 120) { done.push(...scorer.step({ t, s, a: -1, b: 0, g: 1 }).scored); t += 1 / 60; s += 40 / 60; }
  assert.deepEqual([...done.map(d => d.name)], ["T1", "T2"]);
  // The coach puts the world back 10 s: the clock and the arc both jump back, to before T2.
  const r = scorer.step({ t: t - 10, s: t2.s - 50, a: 0, b: 0, g: 1 });
  assert.equal(r.jumped, true);
  assert.deepEqual([...scorer.results().keys()], ["T1"], "T2 was undone; T1 is still behind the car");
  assert.equal(scorer.pending().length, 0);
  // A teleport forward is a jump too: the corners it skipped were not driven.
  const fwdJump = scorer.step({ t: t - 9, s: marks[10].s + 20, a: 0, b: 0, g: 1 });
  assert.equal(fwdJump.jumped, true);
  assert.equal(fwdJump.scored.length, 0);
  assert.equal(scorer.pending().length, 0);
  // Rolling back a few metres (a spin, a reverse) is driving, not a teleport: the open window survives.
  const roll = TD.createScorer(TT, marks, total);
  let rt = 5, rs = t1.s - 100;
  while (rs < t1.s + 5) { roll.step({ t: rt, s: rs, a: -1, b: 0, g: 1 }); rt += 1 / 60; rs += 40 / 60; }
  assert.equal(roll.pending().length, 1, "T1's window is open");
  assert.equal(roll.step({ t: rt, s: rs - 0.5, a: 0, b: 0, g: 0 }).jumped, false);
  assert.equal(roll.pending().length, 1, "a 0.5 m roll-back keeps it");
  // A paused clock is not a jump.
  const p = scorer.step({ t: t - 9, s: marks[10].s + 20, a: 0, b: 0, g: 1 });
  assert.equal(p.jumped, false);
});

test("crossing the line closes the lap with its corners and their mean", () => {
  const { ThumbTrainer: TT, ThumbDrill: TD } = load();
  const { total, marks } = vegas(TT, TD);
  const last = marks[16];
  const scorer = TD.createScorer(TT, marks, total);
  let t = 50, s = last.s - 200, lap = null, scored = [];
  while (!lap) {
    const r = scorer.step({ t, s, a: -1, b: 0, g: 1 });
    scored.push(...r.scored);
    lap = r.lap || (t > 200 ? "none" : null);
    t += 1 / 60; s = (s + 40 / 60) % total;
  }
  assert.notEqual(lap, "none");
  assert.deepEqual([...lap.corners.map(c => c.name)], ["T17"]);
  assert.equal(lap.all, scored[0].all);
  assert.equal(lap.whole, false, "a run-up: the scorer reports it, the drill neither cards nor saves it as a lap");
  assert.equal(scorer.results().size, 0, "the next lap starts empty");
});

test("T17's window runs past the line at speed: the lap waits for it, and the next lap starts empty", () => {
  const { ThumbTrainer: TT, ThumbDrill: TD } = load();
  const { total, marks } = vegas(TT, TD);
  const last = marks[16], C = TT.script("T17");
  assert.ok((total - last.s) / 70 < C.dur - C.apex, "at 70 m/s the line comes before T17's window closes");
  const scorer = TD.createScorer(TT, marks, total);
  let t = 50, s = last.s - 200, lap = null, crossed = null;
  for (let i = 0; i < 600 && !lap; i++) {
    const before = s;
    const r = scorer.step({ t, s, a: -1, b: 0, g: 1 });
    lap = r.lap;
    t += 1 / 60; s = (s + 70 / 60) % total;
    if (s < before && crossed == null) crossed = t;
  }
  assert.ok(lap, "the lap closes");
  assert.deepEqual([...lap.corners.map(c => c.name)], ["T17"]);
  assert.equal(scorer.results().size, 0);
});

test("the cue follows the script: approach, the apex, then the next corner's script (T14 into T15)", () => {
  const { ThumbTrainer: TT, ThumbDrill: TD } = load();
  const { total, marks } = vegas(TT, TD);
  const t6 = marks[5], C = TT.script("T6");
  const far = TD.cueAt(TT, marks, total, t6.s - 600, 40, 0, []);
  assert.equal(far.u, null);
  assert.equal(far.text, "Next: T6 ▶ big stop");
  const brakeZone = TD.cueAt(TT, marks, total, t6.s - (C.apex - 0.2) * 40, 40, 0, []);
  assert.equal(brakeZone.name, "T6");
  assert.equal(brakeZone.text, C.cues[0][1]);
  const exit = TD.cueAt(TT, marks, total, t6.s + 30, 40, 10 + (C.tOut - C.apex) + 0.1, [{ name: "T6", tApex: 10 }]);
  assert.equal(exit.text, "Exit: let the arrow go");
  // Past T14's exit with T15 under a second away, T15's own script takes the card.
  const t14 = marks[13], t15 = marks[14], C14 = TT.script("T14");
  const flick = TD.cueAt(TT, marks, total, t15.s - 20, 40, 10 + (C14.tOut - C14.apex) + 0.05, [{ name: "T14", tApex: 10 }]);
  assert.equal(flick.name, "T15");
  assert.ok(t15.s - t14.s < 60);
});

test("the arc never reaches the driver: no curvature or racing-line read, no write to a car", () => {
  const code = src("js/learn-drills/thumb-drill.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  // Curvature (Tracks.curvature, road.curv), the driving or racing line, and the AI's drive law: none of them.
  assert.doesNotMatch(code, /curvature|\bcurv\b|DrivingLine|TrackLine|racing_?line|\.line\b|aiDrive/i, "thumb-drill.js reads the arc");
  // Assignments to the player or to any `c.` car field (comparisons and arrow functions excepted).
  assert.doesNotMatch(code, /\b(?:c|player|G\.player|car)\.\w+(?:\.\w+)*\s*(?:[-+*/]?=)(?!=|>)/, "thumb-drill.js writes a car field");
  // It reads inputs through Input's read-only levels, never a setter.
  for (const m of code.matchAll(/\bInput\.(\w+)/g)) assert.ok(["touchLevels", "brakeLevel", "throttleLevel", "debugState", "tiltActive", "touchDrivingControls", "touchControlsNeeded"].includes(m[1]), "Input." + m[1]);
});

/** Minimal window + G so ThumbDrill.launch installs its desktop arrow fallback (#7346 row 10). */
function thumbDrillKeysHarness() {
  const dom = makeDom();
  const winListeners = new Map();
  const { Tracks } = require("../../tools/lib/track-build-vm.cjs").buildContext({});
  const vegas = Tracks.LIST.findIndex((d) => d.id === "vegas");
  const sb = {
    Math, Object, Array, Map, Set, JSON, Promise, String, Number, document: dom.document, devicePixelRatio: 1,
    Log: { info() {}, warn() {} },
    performance: { now: () => 5000 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    Tracks,
    Input: { touchLevels: () => ({ left: 0, right: 0 }), brakeLevel: () => 0, throttleLevel: () => 1 },
    DrillRegistry: { hold() {}, active: () => null },
    MenuQuitTail: { keepFlow() {} },
    UiExperience: { leavePracticePick() {} },
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    removeEventListener(t, fn) {
      const l = winListeners.get(t);
      if (l) {
        const i = l.indexOf(fn);
        if (i >= 0) l.splice(i, 1);
      }
    },
    dispatchEvent(ev) {
      const l = winListeners.get(ev.type);
      if (l) for (const fn of [...l]) fn.call(sb, ev);
    },
  };
  sb.window = sb;
  ensureGameModes(sb);
  for (const rel of ["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"]) {
    vm.runInNewContext(src(rel), sb, { filename: absSrc(rel) });
  }
  const TD = vm.runInNewContext("ThumbDrill", sb);
  const G = {
    state: "menu",
    flow: "gp",
    session: "tt",
    trackIdx: vegas,
    track: null,
    player: { s: 100, speed: 40 },
    coach: { practiceGoal: () => null, setPracticeGoal() {}, canPractice: () => true, mark: () => true },
    drills: () => ({ active: () => null }),
    netPlay: { active: () => false },
    startRace: () => {
      G.state = "race";
      G.track = { def: Tracks.LIST[vegas], total: 6200 };
      return Promise.resolve();
    },
  };
  Object.defineProperty(G, "flow", { get: () => G._flow, set: (v) => { G._flow = v; } });
  Object.defineProperty(G, "session", { get: () => G._session, set: (v) => { G._session = v; } });
  Object.defineProperty(G, "trackIdx", { get: () => G._trackIdx, set: (v) => { G._trackIdx = v; } });
  G._flow = "gp"; G._session = "tt"; G._trackIdx = vegas;
  return { TD, G, winListeners, dom, sb };
}

test("arrow keys clear on blur and visibilitychange without a keyup (#7346 row 10)", () => {
  const { TD, G, sb, dom } = thumbDrillKeysHarness();
  assert.equal(TD.launch(G), true);
  G.state = "race";
  sb.dispatchEvent({ type: "keydown", key: "ArrowLeft" });
  assert.equal(TD.state().arrow, -1, "left held");
  sb.dispatchEvent({ type: "blur" });
  assert.equal(TD.state().arrow, 0, "blur clears latched keys");
  sb.dispatchEvent({ type: "keydown", key: "ArrowRight" });
  assert.equal(TD.state().arrow, 1);
  Object.defineProperty(dom.document, "hidden", { value: true, configurable: true });
  dom.document.dispatchEvent({ type: "visibilitychange" });
  assert.equal(TD.state().arrow, 0, "visibilitychange clears latched keys");
  TD.stop();
  assert.equal(TD.state(), null);
});

test("the drill is LAZY_LEARN, never the eager shell, and needs no game.js branch", () => {
  const manifest = require("../../tools/manifest.cjs");
  assert.ok(new Set(manifest.LAZY_LEARN).has("js/learn-drills/thumb-drill.js"));
  assert.ok(!new Set(manifest.FULL).has("js/learn-drills/thumb-drill.js"));
  assert.equal(gameSource().indexOf("ThumbDrill"), -1, "the drill stages and restores the session through G");
});

// #12619: the cue card wrote cue/sub textContent every frame; an unchanged frame now touches no DOM.
test("the cue card writes textContent only when a line changes: 0 writes on an unchanged frame (#12619)", () => {
  const { TD, G, sb, dom } = thumbDrillKeysHarness();
  const frames = [];
  sb.requestAnimationFrame = (f) => frames.push(f);
  assert.equal(TD.launch(G), true);
  G.state = "race";
  G.raceT = 1;
  G.track = { def: G.track?.def || sb.Tracks.LIST.find((d) => d.id === "vegas"), total: 6200 };
  const root = dom.document.getElementById("thumb-drill");
  const [cue, sub] = root.children;
  let writes = 0;
  for (const e of [cue, sub]) {
    let v = e.textContent;
    Object.defineProperty(e, "textContent", { get: () => v, set: (x) => { writes++; v = x; }, configurable: true });
  }
  frames.pop()();   // first race frame: the cue appears
  assert.ok(writes >= 1 && cue.textContent.length > 0, "the first frame paints the cue: " + cue.textContent);
  writes = 0;
  frames.pop()();   // same clock, same place: nothing changed
  frames.pop()();
  assert.equal(writes, 0, "an unchanged frame writes no textContent");
  TD.stop();
});

// #12624: the menu timeout must track startRace, not #loading hiding early.
test("with #loading hidden, a 6 s startRace pending does not run onFail (#12624)", async () => {
  let now = 0;
  const frames = [];
  const dom = makeDom();
  const { Tracks } = require("../../tools/lib/track-build-vm.cjs").buildContext({});
  const vegas = Tracks.LIST.findIndex((d) => d.id === "vegas");
  const sb = {
    Math, Object, Array, Map, Set, JSON, Promise, String, Number, document: dom.document,
    Log: { info() {}, warn() {} },
    performance: { now: () => now },
    requestAnimationFrame: (f) => frames.push(f),
    cancelAnimationFrame() {},
    Tracks,
    Input: { touchLevels: () => ({ left: 0, right: 0 }), brakeLevel: () => 0, throttleLevel: () => 1 },
    DrillRegistry: { hold() {}, registryHostBusy: () => false },
    MenuQuitTail: { keepFlow() {} },
    UiExperience: { leavePracticePick() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
  };
  sb.window = sb;
  ensureGameModes(sb);
  for (const rel of ["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"]) {
    vm.runInContext(src(rel), sb, { filename: absSrc(rel) });
  }
  const TD = vm.runInContext("ThumbDrill", sb);
  const loading = dom.document.createElement("div");
  loading.id = "loading";
  loading.hidden = true;
  dom.document.body.appendChild(loading);
  let fails = 0;
  let resolveRace;
  const G = {
    state: "menu",
    flow: "gp",
    session: "tt",
    trackIdx: vegas,
    track: null,
    player: null,
    coach: { practiceGoal: () => null, setPracticeGoal() {}, canPractice: () => true, mark: () => true },
    drills: () => ({ active: () => null }),
    netPlay: { active: () => false },
    startRace: () => new Promise((r) => { resolveRace = () => { G.state = "race"; G.track = { def: Tracks.LIST[vegas], total: 6200 }; r(true); }; }),
  };
  Object.defineProperty(G, "flow", { get: () => G._flow, set: (v) => { G._flow = v; } });
  Object.defineProperty(G, "session", { get: () => G._session, set: (v) => { G._session = v; } });
  Object.defineProperty(G, "trackIdx", { get: () => G._trackIdx, set: (v) => { G._trackIdx = v; } });
  G._flow = "gp"; G._session = "tt"; G._trackIdx = vegas;
  assert.equal(TD.launch(G, { onFail: () => fails++ }), true);
  now = 6100;
  frames.pop()();
  assert.equal(fails, 0, "onFail must not fire while startRace is still pending");
  resolveRace();
  await Promise.resolve();
  assert.equal(fails, 0);
  TD.stop();
});

test("a startRace that resolves after the drill tore down calls G.quitToMenu (#12624)", async () => {
  let now = 0;
  const frames = [];
  const dom = makeDom();
  const { Tracks } = require("../../tools/lib/track-build-vm.cjs").buildContext({});
  const vegas = Tracks.LIST.findIndex((d) => d.id === "vegas");
  const sb = {
    Math, Object, Array, Map, Set, JSON, Promise, String, Number, document: dom.document,
    Log: { info() {}, warn() {} },
    performance: { now: () => now },
    requestAnimationFrame: (f) => frames.push(f),
    cancelAnimationFrame() {},
    Tracks,
    Input: { touchLevels: () => ({ left: 0, right: 0 }), brakeLevel: () => 0, throttleLevel: () => 1 },
    DrillRegistry: { hold() {}, registryHostBusy: () => false },
    MenuQuitTail: { keepFlow() {} },
    UiExperience: { leavePracticePick() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
  };
  sb.window = sb;
  ensureGameModes(sb);
  for (const rel of ["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"]) {
    vm.runInContext(src(rel), sb, { filename: absSrc(rel) });
  }
  const TD = vm.runInContext("ThumbDrill", sb);
  let quits = 0;
  let resolveRace;
  const G = {
    state: "menu",
    flow: "gp",
    session: "tt",
    trackIdx: vegas,
    track: null,
    player: null,
    coach: { practiceGoal: () => null, setPracticeGoal() {}, canPractice: () => true, mark: () => true },
    drills: () => ({ active: () => null }),
    netPlay: { active: () => false },
    quitToMenu: () => quits++,
    startRace: () => new Promise((r) => { resolveRace = () => { G.state = "race"; G.track = { def: Tracks.LIST[vegas], total: 6200 }; r(true); }; }),
  };
  Object.defineProperty(G, "flow", { get: () => G._flow, set: (v) => { G._flow = v; } });
  Object.defineProperty(G, "session", { get: () => G._session, set: (v) => { G._session = v; } });
  Object.defineProperty(G, "trackIdx", { get: () => G._trackIdx, set: (v) => { G._trackIdx = v; } });
  G._flow = "gp"; G._session = "tt"; G._trackIdx = vegas;
  assert.equal(TD.launch(G), true);
  TD.stop();
  assert.equal(TD.state(), null);
  resolveRace();
  await Promise.resolve();
  assert.equal(quits, 1, "late resolve must not leave a stray race running");
});

/** The drill in its own frame loop, driven at 45 m/s from `s`. drive(until) runs frames to `until()` or 200 s. */
function drivenDrill({ s = 5669, total = 6209 } = {}) {
  const { TD, G, sb, dom } = thumbDrillKeysHarness();
  const frames = [], coach = { active: false, world: null, marks: [], canPractice: () => G.state === "race",
    practiceGoal: () => null, setPracticeGoal() {},
    mark(o) { if (o?.drill) return { own: true }; coach.active = true; coach.world = { t: G.raceT, s: G.player.s }; coach.marks.push(G.player.s); return true; },
    retry() { if (!coach.world) return false; G.raceT = coach.world.t; G.player.s = coach.world.s; return true; } };
  const store = new Map();
  sb.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  sb.requestAnimationFrame = (f) => frames.push(f);
  G.coach = coach;
  G.startRace = () => { G.state = "race"; G.raceT = 0; G.track = { def: sb.Tracks.LIST[G.trackIdx], total }; G.player = { s, speed: 45 }; return Promise.resolve(); };
  assert.equal(TD.launch(G), true);
  const frame = () => frames.pop()();
  function drive(until, seen) {
    for (let i = 0; i < 200 * 60; i++) {
      G.raceT += 1 / 60; G.player.s = (G.player.s + 45 / 60) % total;
      frame(); seen?.();
      if (until()) return true;
    }
    return false;
  }
  const TT = vm.runInNewContext("ThumbTrainer", sb), best = () => TT.readBest().track || {};
  // RESTART as game.js stages it: new cars and coach.reset() while the state is still "race" and the clock is stopped.
  function restart() {
    G.player = { s: 0, speed: 0 }; coach.active = false; coach.world = null; coach.marks.length = 0;
    frame(); frame();
    assert.equal(coach.world, null, "no checkpoint of the half-built grid");
    G.raceT = 0; G.player.s = s; G.player.speed = 45;
  }
  return { TD, G, sb, dom, coach, frame, drive, best, restart, total };
}

test("the run-up over T17 is not a lap: no card, no lap best; the full lap after it is both (#14486 R3)", () => {
  const { TD, G, coach, drive, best } = drivenDrill();
  let carded = false;
  assert.ok(drive(() => G.player.s > 300 && G.player.s < 400, () => { carded ||= TD.state().lap; }), "over the line, on to T1");
  assert.equal(carded, false, "no lap card for the run-up");
  assert.equal(best().lap, undefined, "no lap best from the run-up");
  assert.equal(typeof best().T17, "number", "T17 itself was driven: its corner best stays");
  assert.ok(coach.marks.length === 2 && coach.marks[1] < 1, "the checkpoint moved to the line: " + coach.marks);
  assert.ok(drive(() => TD.state().lap), "the full lap cards");
  assert.equal(TD.state().laps.length, 1);
  assert.equal(best().lap, TD.state().laps[0]);
  TD.stop();
});

test("RESTART mid-lap clears the scorer and arms practice again, so RETRY LAP moves the car (#14486 R4, R5)", () => {
  const { TD, G, coach, drive, best, restart } = drivenDrill();
  drive(() => G.player.s > 300 && G.player.s < 400);
  assert.ok(drive(() => TD.state().scored >= 6), "six corners into the lap");
  restart();
  drive(() => true);
  assert.equal(TD.state().scored, 0, "no corner of the old race is left");
  assert.equal(TD.state().marked, true);
  assert.equal(coach.active, true, "practice is armed again");
  let carded = false;
  drive(() => G.player.s > 100 && G.player.s < 200, () => { carded ||= TD.state().lap; });
  assert.equal(carded, false, "the run-up after a restart is no lap either");
  assert.equal(best().lap, undefined);
  assert.ok(drive(() => TD.state().lap), "the next full lap cards");
  const t = G.raceT;
  G.coach.retry();
  assert.ok(G.raceT < t - 60 && G.player.s < 1, "RETRY LAP goes back to the start of the lap just driven");
  TD.stop();
});

test("a lap re-entered backwards over the line is not whole; a retry inside the lap is", () => {
  const { ThumbTrainer: TT, ThumbDrill: TD } = load();
  const { total, marks } = vegas(TT, TD);
  for (const [back, whole] of [[total - 400, false], [1, true]]) {
    const scorer = TD.createScorer(TT, marks, total);
    let t = 50, s = total - 100, lap = null;
    const run = (until) => { while (!until()) { lap = scorer.step({ t, s, a: -1, b: 0, g: 1 }).lap || lap; t += 1 / 60; s = (s + 45 / 60) % total; } };
    run(() => s > 500 && s < 600);
    lap = null; t -= 12; s = back;
    run(() => lap);
    assert.equal(lap.whole, whole, "back to " + back);
  }
});

test("reversing over the line and driving T17 again is no whole lap: the clock never went back", () => {
  const { ThumbTrainer: TT, ThumbDrill: TD } = load();
  const { total, marks } = vegas(TT, TD);
  const scorer = TD.createScorer(TT, marks, total);
  let t = 50, s = total - 100, lap = null;
  const run = (until) => { while (!until()) { lap = scorer.step({ t, s, a: -1, b: 0, g: 1 }).lap || lap; t += 1 / 60; s = (s + 45 / 60) % total; } };
  run(() => s > 100 && s < 110);
  lap = null; s = total - 90;
  assert.ok(s < marks[16].s, "back behind T17's apex");
  run(() => lap);
  assert.deepEqual([...lap.corners.map(c => c.name)], ["T17"]);
  assert.equal(lap.whole, false);
});

test("the real game: RESTART re-arms practice, so laps stay off the Time Trial board, and RETRY LAP moves the car (#14486 R5)", async () => {
  const g = await bootLazy({ track: "vegas" }, ["js/ui/thumb-trainer.js", "js/learn-drills/registry.js", "js/learn-drills/thumb-drill.js"]);
  try {
    const TD = vm.runInContext("ThumbDrill", g.ctx), G = g.G;
    let clock = g.sandbox.performance.now();
    const pump = (n) => { for (let i = 0; i < n; i++) g.pumpFrame(clock += 50); };
    const racing = async (old) => {
      assert.ok(await g.settle(() => G.player && G.player !== old && G.state === "count", 6000), "the grid is built");
      pump(1);   // the drill's first frame of the new race drops the old race's guards
      for (let i = 0; i < 200 && !TD.state().marked; i++) pump(1);
    };
    if (G.state !== "menu") G.quitToMenu();
    const old = G.player;
    assert.equal(TD.launch(G), true);
    await racing(old);
    assert.equal(G.coach.practiceActive(), true, "armed at the first start");
    pump(40);
    const before = G.player;
    g.sandbox.document.getElementById("pm-restart").onclick();
    await racing(before);
    assert.equal(G.coach.practiceActive(), true, "armed again after RESTART: game.js voids a lap while practice is active");
    const at = { t: G.raceT, s: G.player.s };
    pump(60);
    assert.ok(G.raceT > at.t + 1 && Math.abs(G.player.s - at.s) > 20, "the car drove on");
    assert.equal(G.coach.retry(), true);
    assert.ok(Math.abs(G.raceT - at.t) < 0.2 && Math.abs(G.player.s - at.s) < 20, `RETRY LAP moved the car back: ${G.player.s} vs ${at.s}`);
    TD.stop();
  } finally { g.close(); }
});

// #15378: the drill read only the on-screen buttons and the literal arrow keys, so every other way of steering scored
// as "You never pressed the arrow".
test("the real Input: A/D, a rebound key and a pad each press the arrow the way they steer (#15378)", async () => {
  const g = await bootLazy({ track: "vegas" }, ["js/ui/thumb-trainer.js", "js/learn-drills/registry.js", "js/learn-drills/thumb-drill.js"]);
  try {
    const { TD, Input } = vm.runInContext("({ TD: ThumbDrill, Input })", g.ctx), G = g.G, sb = g.sandbox;
    if (G.state !== "menu") G.quitToMenu();
    const old = G.player;
    assert.equal(TD.launch(G), true);
    assert.ok(await g.settle(() => G.player && G.player !== old && G.state === "count", 6000), "the grid is built");
    const arrow = () => TD.state().arrow;
    const key = (code, down) => sb.dispatchEvent({ type: down ? "keydown" : "keyup", code, key: code, repeat: false, preventDefault() {}, stopPropagation() {} });
    const press = (code, want) => {
      key(code, true); assert.equal(arrow(), want, code + " held");
      key(code, false); assert.equal(arrow(), 0, code + " released");
    };
    press("ArrowLeft", -1); press("ArrowRight", 1);
    press("KeyA", -1); press("KeyD", 1);
    // Both down (the roll-over in a chicane): the newer press steers, as it does the car.
    key("KeyA", true); arrow(); key("KeyD", true);
    assert.equal(arrow(), 1, "A then D");
    key("KeyA", false); key("KeyD", false);
    Input.setKeyBinding("left", 0, "KeyJ"); Input.setKeyBinding("right", 0, "KeyL");
    press("KeyJ", -1); press("KeyL", 1);
    press("ArrowLeft", 0);   // the literal key no longer steers, so it is no arrow either

    const pad = { id: "pad", index: 0, connected: true, mapping: "standard", timestamp: 1, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    sb.navigator.getGamepads = () => [pad];
    sb.dispatchEvent({ type: "gamepadconnected", gamepad: pad });
    for (const [x, want] of [[-0.8, -1], [0.8, 1], [0, 0]]) {
      pad.axes[0] = x; pad.timestamp++; Input.poll();
      assert.equal(arrow(), want, "stick at " + x);
    }
    pad.connected = false; sb.navigator.getGamepads = () => [];
    TD.stop();
  } finally { g.close(); }
});

const shape = (t) => t.replace(/\d+%/g, "N%").replace(/^T\d+ /, "T ");   // a card's line without its numbers
/** drivenDrill with an Input that reports `state` over an idle readout; the brake and gas are the harness's own. */
function steeredDrill(state, { tilt = false, touch = true } = {}) {
  const d = drivenDrill();
  Object.assign(d.sb.Input, {
    debugState: () => ({ steerMode: "buttons", touchActive: false, key: { left: false, right: false }, pad: { connected: false, steer: 0 },
      remote: { steers: false, stick: null }, ...state() }),
    tiltActive: () => tilt, touchDrivingControls: () => touch, touchControlsNeeded: () => touch,
  });
  return d;
}
for (const [name, state, opts, says] of [
  ["tilt", () => ({ steerMode: "tilt" }), { tilt: true }, "TILT"],
  ["drag", () => ({ steerMode: "touch", touchActive: true }), {}, "DRAG"],
  ["a paired phone's roll", () => ({ remote: { steers: true, stick: null } }), {}, "TILT"],
]) test(`${name} steering: the card says before the lap that the arrow is not scored, and never that none was pressed (#15378)`, () => {
  const { TD, frame, drive, best, dom } = steeredDrill(state, opts);
  frame();
  assert.equal(TD.state().sub, says + " steering: the arrow is not scored, only brake and gas.", "the first card");
  const seen = new Set(), tips = new Set();
  assert.ok(drive(() => TD.state().lap, () => { seen.add(TD.state().cue); tips.add(TD.state().sub); }), "a full lap cards");
  const scored = [...seen].filter(t => /^T\d+ \d+%/.test(t));
  assert.ok(scored.length >= 17, "every corner is scored: " + scored.length);
  assert.deepEqual([...new Set(scored.map(shape))], ["T N% · arrow not scored · brake N% · gas N%"]);
  assert.equal(tips.has("You never pressed the arrow."), false);
  assert.equal(shape(dom.byId("thumb-drill-lap").children[0].textContent), "LAP THUMBS N% · 17/17 corners · arrow not scored");
  assert.deepEqual(Object.keys(best()), [], "a score without its arrow sets no best");
  TD.stop();
});

test("switching from buttons to tilt starts a new lap average: the two scores are different measures (#15378)", () => {
  let mode = "buttons";
  const { TD, drive, dom } = steeredDrill(() => ({ steerMode: mode }), { tilt: true });
  const head = () => shape(dom.byId("thumb-drill-lap").children[0].textContent);
  assert.ok(drive(() => TD.state().lap));
  assert.equal(head(), "LAP THUMBS N% · 17/17 corners · best N%");
  mode = "tilt";
  assert.ok(drive(() => !TD.state().lap) && drive(() => TD.state().lap), "the next lap");
  assert.equal(head(), "LAP THUMBS N% · 17/17 corners · arrow not scored", "no 'lap 2, avg'");
  assert.equal(TD.state().laps.length, 1);
  assert.ok(drive(() => !TD.state().lap) && drive(() => TD.state().lap), "a second tilt lap");
  assert.equal(head(), "LAP THUMBS N% · 17/17 corners · arrow not scored · lap 2, avg N%");
  TD.stop();
});

test("a keyboard or pad player whose saved mode is TILT or DRAG is scored, with no notice (#15378)", () => {
  for (const [steerMode, over] of [["tilt", { key: { left: true, right: false } }], ["touch", { pad: { connected: true, steer: -0.6 } }], ["touch", { remote: { steers: true, stick: -0.6 } }],
    ["buttons", { remote: { steers: true, stick: null }, pad: { connected: true, steer: -0.6 } }]]) {
    const { TD, frame, drive, best } = steeredDrill(() => ({ steerMode, ...over }), { touch: false });
    frame();
    assert.equal(TD.state().sub, "");
    assert.equal(TD.state().arrow, -1);
    assert.ok(drive(() => /^T17 \d+%/.test(TD.state().cue)), "T17, a left, is scored");
    assert.equal(shape(TD.state().cue), "T N% · arrow N% · brake N% · gas N%");
    assert.notEqual(TD.state().sub, "You never pressed the arrow.");
    drive(() => best().T17 != null);
    assert.equal(typeof best().T17, "number", "its best is saved");
    TD.stop();
  }
});
