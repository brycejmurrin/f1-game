/* soak-run.test.mjs — SoakRun (AUTO SOAK), in a VM with a fake G and a straight/curved road.
 *
 * Contract: idle until start(); the driver only ever writes G._testInput (never
 * physics state) and clears it when it ends; it brakes for a corner it has not
 * reached, steers toward the road, completes on time and starts/stops the recorder.
 *
 * Run: node --test tests/unit/soak-run.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = readFileSync(join(ROOT, "js/perf/soak-run.js"), "utf8");

function rig({ curveAt = null, k = 0.02, realRecorder = false, rafId } = {}) {
  const calls = { raf: [], cancel: 0, recStart: 0, recStop: 0, pauseClicks: 0, startRace: 0 };
  let now = 0;
  const G = {
    state: "menu", paused: false, seasonMode: true, timeTrial: true, duel: true,
    player: { s: 100, x: 0, head: 0, speed: 40 }, raceT: 0,
    track: { total: 5000 }, smp: { t: [0, 0, 1], hw: 7 },
    camMode: 0, raceLaps: 3, _testInput: null,
    wrapS: (s) => s % 5000,
    closeSettings() {},
    setCamMode(i) { G.camMode = i; },
    startRace() { calls.startRace++; G.state = "count"; return Promise.resolve(); },
    endWeatherSession() {},
  };
  const Tracks = {
    LIST: [{ id: "spa" }, { id: "monza" }],
    sample() {},
    curvature: (t, s) => (curveAt != null && s >= curveAt && s < curveAt + 80 ? k : 0),
  };
  const ctx = {
    Math, Promise, Object, Array, Number, performance: { now: () => now },
    requestAnimationFrame: (f) => { calls.raf.push(f); return rafId ?? calls.raf.length; },
    cancelAnimationFrame: () => { calls.cancel++; },
    document: { hidden: false, addEventListener(t, f) { calls.vis = f; }, removeEventListener() { calls.vis = null; }, getElementById: (id) => (id === "pausebtn" ? { click() { calls.pauseClicks++; } } : null) },
    window: { addEventListener(t, f) { (calls.win ||= {})[t] = f; }, removeEventListener(t) { if (calls.win) delete calls.win[t]; } },
    PitGeom: { inWindow: () => false, APPROACH_M: 100, CRAWL_V: 3, BOX_TOL: 0.5 },
    Tracks, CamModes: { CAM_MODES: [{ id: "tv" }, { id: "chase" }] },
    Log: { info() {} }, M4: { clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)) },   // the shared clamp soak-run.js calls
    PhoneRecorder: { start() { calls.recStart++; ctx.PhoneRecorder._on = true; return true; }, stop() { calls.recStop++; ctx.PhoneRecorder._on = false; }, isOn: () => !!ctx.PhoneRecorder._on },
  };
  if (realRecorder) {
    const spans = readFileSync(join(ROOT, "js/perf/spans.js"), "utf8");
    const src = readFileSync(join(ROOT, "js/perf/phone-recorder.js"), "utf8");
    const rec = { performance: ctx.performance };
    vm.runInNewContext(spans, rec, { filename: absSrc("js/perf/spans.js") });
    ctx.PhoneRecorder = vm.runInNewContext(src + "\n;PhoneRecorder", rec, { filename: absSrc("js/perf/phone-recorder.js") });
  }
  calls.hide = () => { ctx.document.hidden = true; calls.vis(); };
  const SoakRun = vm.runInNewContext(SRC + "\n;SoakRun", ctx);
  SoakRun.create(G);
  const frame = (ms) => { now += ms; const f = calls.raf.pop(); if (f) f(now); };
  return { SoakRun, G, calls, frame, recorder: ctx.PhoneRecorder, advance: (ms) => { now += ms; } };
}

// At 60 m/s this bend demands 10.8 m/s², below the dry braking threshold.
function policyStep({ x = 6, head = 0, hw = 7, speed = 60, k = 0.003, curveAt = 100, weather = "dry", name = "autopilot", cars = [] } = {}) {
  const { SoakRun, G } = rig({ curveAt, k });
  G.raceWeather = weather;
  G.state = "race";
  G.smp.hw = hw;
  G.cars = [G.player, ...cars];
  Object.assign(G.player, { x, head, speed });
  if (name === "box") {
    G.player.pitArmed = true;
    G.pits = { zoneOf: () => ({ side: 1 }), inLane: () => false, toEntry: () => 1000 };
  }
  const policy = SoakRun.policy(name);
  const input = policy.step(1 / 60);
  if (name === "box") assert.equal(policy.phase(), "lap");
  return input;
}

test("autopilot coasts under high cornering load near either road edge", () => {
  const right = policyStep();
  const left = policyStep({ x: -6, k: -0.003 });
  for (const input of [right, left]) {
    assert.equal(input.throttle, false);
    assert.equal(input.brake, false);
  }
  assert.ok(right.steer < 0);
  assert.equal(left.steer, -right.steer);
  assert.equal(policyStep({ speed: 40, k: 0.00675 }).throttle, false, "same load on a tighter, slower bend");
});

test("autopilot coasts through a sustained bend near the edge before peak load", () => {
  // 60 m/s on a 435 m radius demands 8.28 m/s², about 64% of the dry budget.
  const bend = { x: 5.4, k: 0.0023 }; // 77% of the half-width
  const edge = policyStep(bend);
  assert.equal(edge.throttle, false);
  assert.equal(edge.brake, false);
  assert.equal(policyStep({ ...bend, x: 3 }).throttle, true);
  assert.equal(policyStep({ ...bend, name: "box" }).throttle, true);
});

test("autopilot anticipates outward drift on either side and preserves recovery throttle", () => {
  for (const sign of [-1, 1]) {
    const bend = { x: sign * 4.8, k: sign * 0.0023 };
    // A 0.05 rad heading error at 60 m/s adds 0.6 m to the projected offset.
    const outward = policyStep({ ...bend, head: -sign * 0.05 });
    assert.equal(outward.throttle, false);
    assert.equal(outward.brake, false);
    assert.equal(policyStep({ ...bend, head: sign * 0.05 }).throttle, true);
    assert.equal(policyStep({ ...bend, head: 0 }).throttle, true);
    assert.equal(policyStep({ ...bend, head: -sign * 0.05, k: 0 }).throttle, true);
  }
});

test("autopilot keeps accelerating away from the edge or under light lateral load", () => {
  assert.equal(policyStep({ x: 0 }).throttle, true, "centreline");
  assert.equal(policyStep({ hw: 8 }).throttle, true, "same offset on a wider track");
  assert.equal(policyStep({ k: 0 }).throttle, true, "straight");
  assert.equal(policyStep({ speed: 40 }).throttle, true, "same bend at lower speed");
});

test("autopilot reserves grip for the approaching bend using the weather envelope", () => {
  const approach = { curveAt: 115, k: 0.0018 }; // 6.48 m/s² at the steering target, straight under the car
  assert.equal(policyStep(approach).throttle, true);
  assert.equal(policyStep({ ...approach, weather: "rain" }).throttle, false);
  assert.equal(policyStep({ ...approach, weather: "rain", curveAt: 140 }).throttle, true);
});

test("autopilot reserves braking grip on narrow roads and keeps steering gain across width transitions", () => {
  const bend = { x: 0, speed: 32, k: 0.011 }; // 11.26 m/s² between dry and wet targets
  assert.equal(policyStep({ ...bend, hw: 6 }).brake, true);
  assert.equal(policyStep({ ...bend, hw: 7 }).throttle, true);
  assert.equal(policyStep({ ...bend, hw: 6, name: "box" }).throttle, true);
  const straight = { k: 0, x: 1, speed: 30 };
  const narrow = policyStep({ ...straight, hw: 5 });
  assert.equal(narrow.steer, policyStep({ ...straight, hw: 7 }).steer);
  assert.equal(narrow.steer, policyStep({ ...straight, hw: 7.1 }).steer);
  assert.ok(narrow.steer < policyStep({ ...straight, name: "box" }).steer);
  assert.equal(narrow.throttle, true);
  assert.equal(policyStep({ ...straight, x: -1, hw: 5 }).steer, -narrow.steer);
});

test("narrow wet autopilot leaves room for the closest fast pass through overlap", () => {
  const left = { s: 85, x: -2, speed: 46 };
  const road = { x: 0, k: 0, speed: 32, hw: 5, weather: "wet", cars: [left] };
  const steer = policyStep(road).steer;
  assert.ok(steer > 0);
  assert.equal(policyStep({ ...road, cars: [{ ...left, x: 2 }] }).steer, -steer);
  assert.equal(policyStep({ ...road, cars: [{ ...left, s: 102 }] }).steer, steer);
  assert.equal(policyStep({ ...road, cars: [left, { ...left, s: 88, x: 2 }] }).steer, -steer);
  for (const change of [{ weather: "dry" }, { hw: 7 }, { name: "box" }]) {
    assert.equal(policyStep({ ...road, ...change }).steer, 0);
  }
  for (const change of [{ s: 75 }, { speed: 35 }, { retired: true }, { x: 0 }]) {
    assert.equal(policyStep({ ...road, cars: [{ ...left, ...change }] }).steer, 0);
  }
});

test("narrow autopilot slows for queued traffic ahead and ignores inactive or trailing cars", () => {
  const leader = { s: 125, speed: 14 };
  const road = { x: 0, k: 0, speed: 32, hw: 5, cars: [leader] };
  assert.equal(policyStep(road).brake, true);
  assert.equal(policyStep({ ...road, hw: 7 }).throttle, true);
  assert.equal(policyStep({ ...road, name: "box" }).throttle, true);
  for (const change of [{ s: 95 }, { speed: 40 }, { retired: true }, { finished: true }, { pitState: "lane" }, { pitState: "box" }]) {
    assert.equal(policyStep({ ...road, cars: [{ ...leader, ...change }] }).throttle, true);
  }
});

test("autopilot waits for a stopped queue across the lap line and resumes when clear", () => {
  const { SoakRun, G } = rig();
  G.state = "race";
  G.smp.hw = 5;
  Object.assign(G.player, { s: 4997, speed: 0 });
  const leader = { s: 2, x: 0, speed: 0 };
  G.cars = [G.player, leader];
  const drive = SoakRun.policy("autopilot");
  for (let tick = 0; tick < 15; tick++) {
    const input = drive.step(1 / 60);
    assert.equal(input.throttle, false);
    assert.equal(input.brake, false);
  }
  leader.s = 20;
  assert.equal(drive.step(1 / 60).throttle, true);
});

test("autopilot ignores a separate pit exit until the car rejoins the racing surface", () => {
  const { SoakRun, G } = rig();
  G.state = "race";
  G.smp.hw = 5;
  G.raceWeather = "rain";
  const leader = { s: 108, x: 2, speed: 10, pitState: "out" };
  G.cars = [G.player, leader];
  let separate = true;
  G.pits = { outsideQueue: c => separate && c === leader };
  const drive = SoakRun.policy("autopilot");
  assert.equal(drive.step(1 / 60).brake, false);
  separate = false;
  assert.equal(drive.step(1 / 60).brake, true);
  Object.assign(leader, { s: 95, speed: 55 });
  separate = true;
  assert.equal(drive.step(1 / 60).steer, 0);
  separate = false;
  assert.ok(drive.step(1 / 60).steer < 0);
});

test("box policy keeps accelerating on the same bend before pit approach", () => {
  assert.equal(policyStep({ name: "box" }).throttle, true);
});

test("idle until start(): no rAF, no input", () => {
  const { SoakRun, G, calls } = rig();
  assert.equal(SoakRun.active(), false);
  assert.equal(calls.raf.length, 0);
  assert.equal(G._testInput, null);
});

test("start sets a wet fixed-circuit race, picks the chase camera, then drives and records", async () => {
  const { SoakRun, G, calls, frame } = rig();
  assert.equal(await SoakRun.start({ minutes: 1 }), true);
  assert.equal(G.trackIdx, 1);
  assert.equal(G.raceWeather, "wet");
  assert.equal(G.seasonMode, false);
  assert.equal(G.timeTrial, false);
  assert.equal(G.duel, false);
  assert.equal(G.camMode, 1);
  assert.equal(calls.startRace, 1);
  frame(16);                                  // still counting down: the car waits, no recorder
  assert.deepEqual({ steer: G._testInput.steer, throttle: G._testInput.throttle, brake: G._testInput.brake }, { steer: 0, throttle: false, brake: false });
  assert.equal(calls.recStart, 0);
  G.state = "race";
  frame(16);
  assert.equal(calls.recStart, 1);
  assert.ok(G._testInput && typeof G._testInput.steer === "number");
  assert.equal(SoakRun.status().state, "racing");
});

test("it finishes on time: clears _testInput, pauses, stops the recorder, and cancels its rAF", async () => {
  const { SoakRun, G, calls, frame, advance } = rig();
  await SoakRun.start({ minutes: 1 });
  G.state = "race"; frame(16);
  advance(61000); frame(16);
  assert.equal(SoakRun.active(), false);
  assert.equal(G._testInput, null);
  assert.equal(calls.recStop, 1);
  assert.equal(calls.pauseClicks, 1, "the game's own pause button parks the car under the menu");
  assert.equal(SoakRun.status().state, "done");
});

test("the player quitting ends the soak and hands the input back", async () => {
  const { SoakRun, G, frame } = rig();
  await SoakRun.start({ minutes: 5 });
  G.state = "race"; frame(16);
  G.state = "menu"; frame(16);
  assert.equal(SoakRun.active(), false);
  assert.equal(G._testInput, null);
  assert.equal(SoakRun.status().reason, "left-race");
});

test("a second start while active is refused", async () => {
  const { SoakRun } = rig();
  assert.equal(await SoakRun.start(), true);
  assert.equal(await SoakRun.start(), false);
});

for (const late of ["resolve", "reject"]) {
  test(`a stopped soak's late ${late} leaves the replacement driving loop alone`, async () => {
    const { SoakRun, G, calls, frame } = rig();
    const first = Promise.withResolvers();
    G.startRace = () => first.promise;
    const oldStart = SoakRun.start();
    SoakRun.stop();
    G.startRace = () => Promise.resolve();
    await SoakRun.start({ cam: "tv" });
    first[late]();
    assert.equal(await oldStart, false);
    assert.equal(SoakRun.active(), true);
    assert.equal(G.camMode, 0, "the replacement's camera stays selected");
    assert.equal(calls.raf.length, 1, "one driver loop");
    G.state = "race";
    frame(16);
    assert.equal(calls.recStart, 1);
    assert.ok(G._testInput);
  });
}

// The shipped one-off rule is QUALIFYING (#6564). A player's startRace opens #quali; this scripted
// start grids on team tier for the call and hands the rule back, the same bypass as __apex.race (#8812).
function gridRule(G, rule) {
  let grid = rule, sheet = false, seen = null;
  Object.defineProperty(G, "raceGrid", { configurable: true, get: () => grid, set: (v) => { grid = v; } });
  Object.defineProperty(G, "raceQuali", { configurable: true, get: () => grid === "quali" || grid === "rev10" });
  G.session = "menu";
  G.startRace = () => {
    seen = grid;
    if (grid === "quali" || grid === "rev10") { sheet = true; G.session = "quali"; G.state = "menu"; return false; }
    G.state = "count"; G.session = "race";
    return Promise.resolve();
  };
  return { sheet: () => sheet, seen: () => seen, grid: () => grid };
}

test("a quali rule grids this start on tier, reaches the race, and hands the rule back", async () => {
  for (const rule of ["quali", "rev10"]) {
    const { SoakRun, G } = rig();
    const g = gridRule(G, rule);
    assert.equal(await SoakRun.start({ minutes: 1 }), true, rule);
    assert.equal(g.seen(), "tier", rule + " start grids on tier");
    assert.equal(g.sheet(), false, rule + " does not open #quali");
    assert.equal(G.state, "count", rule);
    assert.equal(G.session, "race", rule);
    assert.equal(g.grid(), rule, rule + " is restored once the start settles");
  }
});

test("an explicit non-qualifying rule is kept, and a failed or thrown start still restores quali", async () => {
  const kept = rig();
  const random = gridRule(kept.G, "random");
  assert.equal(await kept.SoakRun.start({ minutes: 1 }), true);
  assert.equal(random.seen(), "random");
  assert.equal(random.grid(), "random");
  assert.equal(kept.G.session, "race");
  for (const startRace of [
    () => false,
    () => Promise.resolve(false),
    () => { throw new Error("race setup failed"); },
    () => Promise.reject(new Error("race load failed")),
  ]) {
    const { SoakRun, G } = rig();
    const g = gridRule(G, "quali");
    const seen = [];
    G.startRace = () => { seen.push(G.raceGrid); return startRace(); };
    assert.equal(await SoakRun.start(), false);
    assert.deepEqual(seen, ["tier"], "the failed start still grids on tier");
    assert.equal(SoakRun.active(), false);
    assert.equal(g.grid(), "quali", "the shipped rule is back after a failed start");
    assert.notEqual(G.session, "quali");
  }
});

test("a stopped start's late settle does not put quali back under a replacement that is still loading", async () => {
  const { SoakRun, G } = rig();
  let grid = "quali", seen = null;
  Object.defineProperty(G, "raceGrid", { configurable: true, get: () => grid, set: (v) => { grid = v; } });
  Object.defineProperty(G, "raceQuali", { configurable: true, get: () => grid === "quali" || grid === "rev10" });
  const gate = Promise.withResolvers();
  G.startRace = () => gate.promise;
  const old = SoakRun.start();
  SoakRun.stop();
  let release;
  G.startRace = () => new Promise((res) => { release = () => { seen = grid; G.state = "count"; G.session = "race"; res(); }; });
  const second = SoakRun.start();
  gate.resolve();
  assert.equal(await old, false);
  assert.equal(grid, "tier", "the replacement still owns the tier pin");
  release();
  assert.equal(await second, true);
  assert.equal(seen, "tier");
  assert.equal(G.state, "count");
  assert.equal(G.session, "race");
  assert.equal(grid, "quali");
});

test("an unsuccessful race entry releases the pending soak without touching the game", async () => {
  for (const startRace of [
    () => { throw new Error("race setup failed"); },
    () => Promise.reject(new Error("race load failed")),
    () => Object.assign(Promise.resolve(), { outcome: Promise.resolve({ kind: "canceled" }) }),
    () => Object.assign(Promise.resolve(false), { outcome: Promise.resolve({ kind: "failed" }) }),
  ]) {
    const { SoakRun, G, calls } = rig();
    G.startRace = startRace;
    assert.equal(await SoakRun.start(), false);
    assert.equal(SoakRun.active(), false);
    assert.equal(calls.vis, null);
    assert.equal(calls.raf.length, 0);
    assert.equal(G.camMode, 0);
    assert.equal(calls.pauseClicks, 0);
  }
});

test("finishing an auto soak preserves an earlier or replacement manual recording", async () => {
  for (const preexisting of [true, false]) {
    const { SoakRun, G, frame, recorder } = rig({ realRecorder: true });
    if (preexisting) assert.equal(recorder.start(), true);
    await SoakRun.start();
    G.state = "race";
    frame(16);
    assert.equal(recorder.isOn(), true);
    if (!preexisting) {
      assert.equal(recorder.stop(), true, "SHARE ends the soak recording");
      assert.equal(recorder.start(), true, "a fresh recording begins during the drive");
    }
    SoakRun.stop();
    assert.equal(recorder.isOn(), true, "the manual recording stays live");
    assert.equal(recorder.stop(), true);
  }
});

test("a zero animation-frame ID still releases input and cancels the scheduled frame", async () => {
  const { SoakRun, G, calls, frame } = rig({ rafId: 0 });
  await SoakRun.start();
  G.state = "race";
  frame(16);
  assert.ok(G._testInput);
  SoakRun.stop();
  assert.equal(G._testInput, null);
  assert.equal(calls.cancel, 1);
});

test("the law brakes for a corner it has not reached and flat-outs a straight", () => {
  const straight = rig();
  straight.G.raceWeather = "wet";
  straight.G.player.speed = 30;
  const a = straight.SoakRun.control(straight.G, { hold: 94, stalled: 0, lastS: null }, 1 / 60);
  assert.equal(a.throttle, true);
  assert.equal(a.brake, false);
  const corner = rig({ curveAt: 160, k: 0.05 });
  corner.G.raceWeather = "wet";
  corner.G.player.speed = 80;
  const b = corner.SoakRun.control(corner.G, { hold: 94, stalled: 0, lastS: null }, 1 / 60);
  assert.equal(b.brake, true, "80 m/s into a 50 m radius corner 60 m ahead");
  assert.equal(b.throttle, false);
});

test("dry weather uses the dry envelope: same corner allows a higher target than wet", () => {
  // k=0.02 → wet vCorner=√(9/0.02)≈21.2, dry √(13/0.02)≈25.5; hold starts at 20 so both climb toward vT.
  const wet = rig({ curveAt: 100, k: 0.02 });
  wet.G.raceWeather = "wet";
  wet.G.player.speed = 20;
  const wetIn = wet.SoakRun.control(wet.G, { hold: 20, stalled: 0, lastS: null }, 1 / 60);
  const dry = rig({ curveAt: 100, k: 0.02 });
  dry.G.raceWeather = "dry";
  dry.G.player.speed = 20;
  const dryIn = dry.SoakRun.control(dry.G, { hold: 20, stalled: 0, lastS: null }, 1 / 60);
  // At 20 m/s both still throttle; raise speed into the wet gap between envelopes.
  wet.G.player.speed = 23;
  const wetFast = wet.SoakRun.control(wet.G, { hold: 23, stalled: 0, lastS: null }, 1 / 60);
  dry.G.player.speed = 23;
  const dryFast = dry.SoakRun.control(dry.G, { hold: 23, stalled: 0, lastS: null }, 1 / 60);
  assert.equal(wetFast.brake, true, "23 m/s is over the wet corner target");
  assert.equal(dryFast.brake, false, "23 m/s is still under the dry corner target");
  assert.equal(wetIn.throttle, true);
  assert.equal(dryIn.throttle, true);
});

test("it steers back toward the road: right of centre steers one way, left the other", () => {
  const r = rig();
  r.G.player.x = 3;
  const right = r.SoakRun.control(r.G, { hold: 94, stalled: 0, lastS: null }, 1 / 60).steer;
  r.G.player.x = -3;
  const left = r.SoakRun.control(r.G, { hold: 94, stalled: 0, lastS: null }, 1 / 60).steer;
  assert.ok(right * left < 0, "opposite signs");
  assert.ok(Math.abs(right) <= 1 && Math.abs(left) <= 1);
});

test("a hidden page ends the soak and hands the input back; the listener is removed on finish", async () => {
  const { SoakRun, G, calls, frame } = rig();
  await SoakRun.start({ minutes: 5 });
  G.state = "race"; frame(16);
  assert.equal(typeof calls.vis, "function", "listening only while a soak is active");
  rigDocHidden(calls);
  assert.equal(SoakRun.active(), false);
  assert.equal(G._testInput, null);
  assert.equal(SoakRun.status().reason, "hidden");
  assert.equal(calls.vis, null);
});
function rigDocHidden(calls) { calls.hide(); }

// DRIVE (the phone bridge's `drive`, #6397): agent control through the same seam, released by every way out.
async function driving(opts = { seconds: 60 }) {
  const r = rig();
  r.G.state = "race";
  const p = r.SoakRun.drive(opts);
  r.frame(16);
  assert.equal(r.SoakRun.driving(), true);
  assert.ok(r.G._testInput && typeof r.G._testInput.steer === "number", "the driver writes the input seam");
  return { ...r, p };
}

test("drive: idle until asked — no listener, no rAF, no input; refused in a menu or while a soak runs", async () => {
  const r = rig();
  assert.equal(r.SoakRun.driving(), false);
  assert.equal(r.calls.win, undefined, "no input listener while idle");
  await assert.rejects(r.SoakRun.drive({ seconds: 5 }), /running session/);
  await r.SoakRun.start({ minutes: 5 });
  r.G.state = "race";
  await assert.rejects(r.SoakRun.drive({ seconds: 5 }), /soak is running/);
  assert.equal(r.SoakRun.POLICY_NAMES.join(","), "autopilot,box");
  assert.equal(r.SoakRun.policy("nope"), null, "an unknown name is no policy");
});

test("drive: a REAL touch or key takes the car back; the bridge's own synthetic taps do not", async () => {
  const { SoakRun, G, calls, p } = await driving();
  calls.win.pointerdown({ isTrusted: false });
  assert.equal(SoakRun.driving(), true, "a synthetic (bridge) tap leaves the drive running");
  calls.win.pointerdown({ isTrusted: true });
  assert.equal(SoakRun.driving(), false);
  assert.equal(G._testInput, null, "the real Input owns the car again");
  assert.equal((await p).reason, "touch");
  assert.deepEqual(Object.keys(calls.win), [], "the listeners are removed");
});

test("drive handsOff (#6581): a real touch no longer takes the car back; a real key, a pause or stop still do", async () => {
  const { SoakRun, calls, p } = await driving({ seconds: 60, handsOff: true });
  assert.equal(SoakRun.driveStatus().handsOff, true);
  calls.win.pointerdown({ isTrusted: true, type: "pointerdown" });
  calls.win.touchstart({ isTrusted: true, type: "touchstart" });
  assert.equal(SoakRun.driving(), true, "an accidental brush leaves the drive running");
  calls.win.keydown({ isTrusted: true, type: "keydown" });
  assert.equal(SoakRun.driving(), false, "a real key still takes over");
  assert.equal((await p).reason, "touch");
  const again = await driving({ seconds: 60, handsOff: true });
  again.G.paused = true;
  again.frame(32);
  assert.equal((await again.p).reason, "paused", "the pause button still ends it");
});

test("drive: stop, a pause, a quit and a hidden page each release the input", async () => {
  let r = await driving();
  assert.equal(r.SoakRun.driveStop("bridge").reason, "bridge");
  assert.equal(r.G._testInput, null);
  r = await driving(); r.G.paused = true; r.frame(16);
  assert.equal((await r.p).reason, "paused"); assert.equal(r.G._testInput, null);
  r = await driving(); r.G.state = "menu"; r.frame(16);
  assert.equal((await r.p).reason, "state:menu"); assert.equal(r.G._testInput, null);
  r = await driving(); r.calls.hide();
  assert.equal((await r.p).reason, "hidden"); assert.equal(r.G._testInput, null);
  assert.equal(r.SoakRun.driveStatus().active, false);
  assert.equal(r.SoakRun.driveStatus().last.reason, "hidden");
});

test("drive: `seconds` ends as its own success and `laps` on the lap count", async () => {
  let r = await driving({ seconds: 1 });
  r.frame(1200);
  assert.equal((await r.p).reason, "seconds");
  r = await driving({ laps: 1 });
  r.G.player.lap = 1; r.frame(16);
  assert.equal((await r.p).reason, "laps");
  assert.equal(r.G._testInput, null);
});

test("box policy does not latch crawl speed while the car is moving in the bay", () => {
  const { SoakRun, G } = rig();
  G.state = "race";
  G.player.pitArmed = true;
  G.player.pitState = "lane";
  const pit = { atM: 95 };
  G.pits = {
    zoneOf: () => ({ side: 1 }),
    inLane: () => true,
    boxThroughFor: () => 100,
    info: () => pit,
    moveM: 5,
    limit: () => 14,
    approachV: () => 12,
    laneX: () => 0,
    laneCentre: () => 0,
    boxSquare: () => false,
    arm: () => true,
  };
  const drive = SoakRun.policy("box");
  const dt = 1 / 60;
  G.player.speed = 0;
  for (let i = 0; i < 120; i++) drive.step(dt);
  G.player.speed = 5;
  let unbraked = false;
  for (let i = 0; i < 90; i++) {
    const moving = drive.step(dt);
    assert.ok(moving);
    if (!moving.brake) unbraked = true;
  }
  assert.equal(unbraked, true, "after standstill the lane must accelerate past crawl once vMax is not latched");
});

test("box policy creeps into the box on the approach envelope without a second standstill", () => {
  const BOX_BRAKE = 8, BOX_TOL = 0.5, CRAWL_V = 3, MOVE_M = 5;
  const { SoakRun, G } = rig();
  G.state = "race";
  G.player.pitArmed = true;
  G.player.pitState = "lane";
  G.player.x = 0;
  const pit = { atM: 72 };
  const boxThrough = 100;
  G.pits = {
    zoneOf: () => ({ side: 1 }),
    inLane: () => true,
    boxThroughFor: () => boxThrough,
    info: () => pit,
    moveM: MOVE_M,
    limit: () => 14,
    approachV: () => {
      const togo = boxThrough - pit.atM;
      const v = Math.sqrt(2 * BOX_BRAKE * Math.max(0, togo - BOX_TOL * 0.5));
      return v >= CRAWL_V ? v : CRAWL_V;
    },
    laneX: () => 0,
    laneCentre: () => 0,
    boxSquare: () => pit.atM >= boxThrough - 0.2,
    arm: () => true,
  };
  const drive = SoakRun.policy("box");
  const dt = 1 / 60;
  let standstills = 0, lastSpeed = G.player.speed;
  for (let step = 0; step < 2400 && G.player.pitState === "lane"; step++) {
    const inp = drive.step(dt);
    assert.ok(inp);
    const target = Math.min(12, G.pits.approachV());
    if (inp.throttle) G.player.speed = Math.min(target, G.player.speed + 18 * dt);
    else if (inp.brake) G.player.speed = Math.max(0, G.player.speed - 20 * dt);
    pit.atM += G.player.speed * dt;
    if (pit.atM >= boxThrough) G.player.pitState = "box";
    if (G.player.speed < 0.05 && lastSpeed < 0.05) standstills++;
    lastSpeed = G.player.speed;
  }
  assert.equal(G.player.pitState, "box");
  assert.ok(standstills < 3, "expected one continuous creep, not repeated stop-go hunts");
});

test("probe returns through wrapPi when the player heading is not finite", () => {
  const { SoakRun, G } = rig();
  G.state = "race";
  G.player.head = Infinity;
  const input = SoakRun.control(G, { hold: 30, stalled: 0, lastS: null }, 1 / 60);
  assert.ok(input && typeof input.steer === "number" && Number.isFinite(input.steer));
});

test("drive: a policy that throws ends the drive at once and hands the input back (no steering on after a fault)", async () => {
  const r = await driving();
  r.G.player = { get s() { throw new Error("car gone"); }, x: 0, head: 0, speed: 40 };
  r.frame(16);
  assert.equal(r.SoakRun.driving(), false);
  assert.equal(r.G._testInput, null);
  assert.equal((await r.p).reason, "error: car gone");
});

test("a red-flag restart holds the throttle off at its green, as a start does (#16442)", async () => {
  const { SoakRun, G, frame } = rig();
  await SoakRun.start({ minutes: 1 });
  G.player.speed = 5;
  const pedal = (state, raceT) => { Object.assign(G, { state, raceT }); const down = G._testInput.throttle; frame(16); return down; };
  assert.deepEqual([pedal("count", 0), pedal("race", 0), pedal("race", 1), pedal("count", 1), pedal("race", 1), pedal("race", 1.1)], [false, false, true, false, false, true]);
});

// #16442 member 1: the input was worked out once per DRAWN frame, so a slower build drove a different race.
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
async function soakedGame(frameMs, { track = "monza", markS = 8 } = {}) {
  const g = await createGame({ track });
  try {
    vm.runInContext("(function(){" + SRC + ";globalThis.__soak = SoakRun;})()", g.ctx, { filename: "vm-composite:soak-run" });
    const soak = g.ctx.__soak, G = g.G;
    soak.create(G); G.seed = 42;
    let started = null, at = 1e7;
    soak.start({ minutes: 2, weather: "dry", cam: "helmet", markS }).then((v) => { started = v; });
    for (let i = 0; i < 4000 && started === null; i++) { g.flushTimers(true); g.pumpFrame(at += 16); await new Promise((r) => setImmediate(r)); }
    assert.equal(started, true);
    for (let i = 0; i < 20000 && !(G.state === "race" && G.raceT > markS + 0.5); i++) { g.flushTimers(true); g.pumpFrame(at += frameMs[i % frameMs.length]); }
    return { ...soak.fingerprint(), fined: !!G.player.jumpStartFined };
  } finally { g.close(); }
}
test("a soak drives the same race at 60 and at 30 drawn frames a second, and says how much race time slow frames cost (#16442)", async () => {
  const fast = await soakedGame([1000 / 60]), slow = await soakedGame([1000 / 30]), hitch = await soakedGame([16.7, 16.7, 16.7, 16.7, 300]);
  assert.ok(fast.cars, "the checksum was taken");
  assert.equal(fast.fined, false, "no throttle at the green itself: that is a false start");
  assert.equal(slow.cars, fast.cars, "every car in the same place at the same race time");
  assert.deepEqual([fast.droppedS, slow.droppedS, fast.carsAtS], [0, 0, 8]);
  assert.ok(hitch.droppedS > 1, `dropped ${hitch.droppedS}`);
  assert.equal(hitch.cars, fast.cars, "a hitch stops the race clock, it does not change the race");
});
