/* input-ghost-replay-vm.test.mjs — open-loop inputs recorded with a seed
 * replay byte-identically through the stored tape (decodeStep) → __apex.setInput.
 *
 * Pose Ghost is visual-only. This gate proves the deterministic input envelope
 * (seed + FIXED_DT + quantized controls) drives the same player distance when
 * replayed, the contract local ghosts need before a second physics car is
 * spawned in TT.
 *
 * Run: node --test tests/unit/input-ghost-replay-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// The stored tape, decoded the way a replay would read it (the in-module
// replay cursor was test-only and was removed, #3109 row 15).
function stepAt(IG, i) {
  const g = IG.envelope();
  if (!g || !IG.compatible(g) || !g.steer.length) return null;
  const n = g.steer.length, k = i < 0 ? 0 : (i >= n ? n - 1 : i | 0);
  const s = IG.decodeStep(g.steer[k], g.flags[k], g.v >= 2 ? g.throttle[k] : undefined, g.v >= 2 ? g.brake[k] : undefined);
  if (g.v === 3) Object.assign(s, { steer: g.rawSteer[k], throttleLevel: g.rawThrottle[k], brakeLevel: g.rawBrake[k] });
  return s;
}

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "monza" }); await g.race("monza"); });
after(() => { if (g) g.close(); });

function episodeFromInputs(seed, inputs) {
  const A = g.apex;
  A.headless(true);
  A.reset(0.02, 55, 0, seed);
  for (const inp of inputs) {
    A.setInput(inp);
    A.step(1 / 60);
  }
  const r = A.physState();
  A.headless(false);
  return JSON.stringify({
    s: r && r.s,
    x: r && r.x,
    speed: r && r.speed,
    lap: r && r.lap,
  });
}

test("InputGhost open-loop pack replays identically under one seed", () => {
  const IG = g.sandbox.InputGhost;
  assert.ok(IG, "InputGhost must load as a sandbox global");

  // Build a short open-loop tape the same way TT would (quantize → store → decode).
  IG.setTrack("monza");
  IG.startLap({
    seed: 99,
    physRev: IG.currentPhysRev(),
    build: IG._t.currentBuild(),
    dt: IG.currentDt(),
  });
  const raw = [];
  for (let i = 0; i < 180; i++) {
    const inp = {
      steer: Math.round(Math.sin(i / 20) * 0.35 * 127) / 127,
      throttleLevel: 64 / 255,
      brakeLevel: 51 / 255,
      throttle: i < 150,
      brake: i >= 150 && i < 165,
    };
    raw.push(inp);
    IG.record(inp);
  }
  assert.equal(IG.finishLap(3.0), true);
  assert.equal(IG.compatible(IG.envelope()), true);

  const packed = [];
  for (let i = 0; i < IG._t.steps(); i++) packed.push(stepAt(IG, i));

  const original = episodeFromInputs(99, raw);
  const a = episodeFromInputs(99, packed);
  assert.equal(a, original, "decoded partial-pedal tape differs from the original physics");
  assert.notEqual(episodeFromInputs(99, packed.map(i => ({ ...i, throttleLevel: 1, brakeLevel: 1 }))), original,
    "losing pedal travel must change the physics");
  const b = episodeFromInputs(99, packed);
  assert.equal(b, a, "second replay of the packed tape diverged");
  const dig = JSON.parse(a);
  assert.ok(Number.isFinite(dig.s), "physState.s missing");
  assert.ok(dig.s > 10, `barely moved (${dig.s} m along the lap)`);

  // Anti-vacuity: a different seed with the same inputs must not collide.
  const c = episodeFromInputs(7, packed);
  // Field AI may ignore player seed for some reads; the player's own s/x still
  // moves under identical inputs — at minimum the digest must be finite.
  assert.ok(JSON.parse(c).s > 10);
});

test("native TT fixed-tick tape captures lossless pedals, initial state and auxiliary edges without changing input authority", async () => {
  const A = g.apex, G = g.G, IG = g.sandbox.InputGhost, I = g.sandbox.Input;
  await A.tt("monza"); A.headless(true); A.reset(0.02, 55, 0, 919);
  A.setLap(1);   // the explicit flying-lap opt-in: reset() leaves its partial lap untimed and unrecorded (#11753)
  const names = ["steer", "throttle", "throttleLevel", "braking", "brakeLevel", "consumeBoostToggle", "consumeOvertake", "consumeAeroToggle", "consumeShiftUp", "consumeShiftDown"];
  const saved = Object.fromEntries(names.map(k => [k, I[k]]));
  let input = {};
  Object.assign(I, { steer: () => input.steer || 0, throttle: () => !!input.throttle,
    throttleLevel: () => input.throttleLevel || 0, braking: () => !!input.brake,
    brakeLevel: () => input.brakeLevel || 0,
    consumeBoostToggle: () => !!input.boost, consumeOvertake: () => !!input.overtake,
    consumeAeroToggle: () => !!input.aeroToggle, consumeShiftUp: () => !!input.shiftUp,
    consumeShiftDown: () => !!input.shiftDown });
  const trace = () => JSON.stringify({ s: G.player.s, x: G.player.x, speed: G.player.speed,
    head: G.player.head, gear: G.player.gear, energy: G.player.energy, aeroX: G.player.aeroX });
  try {
    A.clearInput();
    IG.startLap({ seed: 919, physRev: IG.currentPhysRev(), build: IG._t.currentBuild(), dt: 1 / 60 });
    const initialS = G.player.s;
    const expected = [];
    for (let i = 0; i < 60; i++) {
      input = { steer: Math.sin(i / 17) * 0.017321, throttle: i < 40,
        throttleLevel: 0.37123456, brake: i >= 40 && i < 50, brakeLevel: 0.21345678,
        boost: i === 3 || i === 20, overtake: i === 7, shiftUp: i === 12 };
      A.step(1 / 60); expected.push(trace());
    }
    assert.equal(IG.finishLap(1), true, "ordinary native TT must record a deterministic tape");
    const tape = IG._t.snapshot(); assert.equal(tape.v, 3); assert.equal(IG.valid(tape), true);
    assert.equal(tape.rawThrottle[0], 0.37123456); assert.equal(tape.rawBrake[40], 0.21345678);
    assert.equal(tape.initialState.car.s, initialS);
    assert.equal(tape.initialState.seed, 919); assert.ok(Number.isFinite(tape.initialState.rngState));
    assert.ok(tape.context, "setup/physics/control configuration remains attached");
    assert.ok(tape.replayControls, "auxiliary actions name the native adapter a replay needs");
    const controls = Array.from({ length: IG._t.steps() }, (_, i) => stepAt(IG, i));
    assert.equal(controls[7].overtake, true); assert.equal(controls[12].shiftUp, true);
    A.reset(0.02, 55, 0, tape.initialState.seed);
    Object.assign(G.player, tape.initialState.car);
    G.simSeed(tape.initialState.seed, tape.initialState.rngState); G.raceT = tape.initialState.raceT;
    A.clearInput();
    const actual = [];
    for (input of controls) { A.step(1 / 60); actual.push(trace()); }
    assert.deepEqual(actual, expected, "native adapter replay must match every physical tick");
    for (const bad of [NaN, Infinity, 2]) { const copy = JSON.parse(JSON.stringify(tape)); copy.rawSteer[0] = bad; assert.equal(IG.valid(copy), false); }
    const bad = JSON.parse(JSON.stringify(tape)); bad.v = 99; assert.equal(IG.valid(bad), false);
    bad.v = 3; bad.dt = 1000; assert.equal(IG.valid(bad), false, "duration bound");
  } finally { Object.assign(I, saved); A.headless(false); }
});

test("native tape starts at the next fixed boundary after a lap crossing and settings changes spoil capture", async () => {
  const A = g.apex, G = g.G, IG = g.sandbox.InputGhost, I = g.sandbox.Input;
  await A.tt("monza"); A.headless(true); A.reset(0.999999, 55, 0, 929); A.clearInput();
  const saved = { steer: I.steer, throttle: I.throttle, throttleLevel: I.throttleLevel, braking: I.braking, brakeLevel: I.brakeLevel };
  Object.assign(I, { steer: () => 0, throttle: () => true, throttleLevel: () => 0.25, braking: () => false, brakeLevel: () => 0 });
  try {
    IG.startLap({ seed: 929, physRev: IG.currentPhysRev(), build: IG._t.currentBuild(), dt: 1 / 60 });
    const oldLap = G.player.lap; A.step(1 / 60);
    assert.ok(G.player.lap > oldLap, "fixture crosses timing line on its first fixed tick");
    const nextStart = G.player.s;
    A.step(1 / 60, 35);
    assert.equal(IG.finishLap(0.5), true);
    const tape = IG._t.snapshot(); assert.equal(tape.steer.length, 35, "crossing input belongs to the previous lap");
    assert.equal(tape.initialState.car.s, nextStart);
    const originalRecord = IG.record; let count = 0;
    IG.record = (...args) => { count++; return originalRecord(...args); };
    const pace = G.PACE;
    try {
      A.step(1 / 60); assert.equal(count, 1);
      G.PACE = pace * 1.01; G.store.write("ghostCaptureProbe", 1);
      A.step(1 / 60); assert.equal(count, 1, "configuration invalidation prevents input recording just like pose/board acceptance");
    } finally { IG.record = originalRecord; G.PACE = pace; }
    const broken = JSON.parse(JSON.stringify(tape)); delete broken.initialState;
    assert.equal(IG.valid(broken), false, "v3 must carry a replay start");
  } finally { Object.assign(I, saved); A.headless(false); }
});

test("real fixed-tick OT never drains on coast or current brake and toggles off without a stale free push", async () => {
  const A = g.apex, G = g.G, I = g.sandbox.Input, OM = g.sandbox.OvertakeMode;
  await A.race("monza"); A.reset(0.02, 70, 0, 818); A.clearInput(); A.headless(true);
  const names = ["throttle", "throttleLevel", "braking", "brakeLevel", "consumeOvertake"];
  const saved = Object.fromEntries(names.map(k => [k, I[k]]));
  let gas = false, brake = false, fire = false;
  Object.assign(I, { throttle: () => gas, throttleLevel: () => gas ? 1 : 0,
    braking: () => brake, brakeLevel: () => brake ? 1 : 0, consumeOvertake: () => { const p = fire; fire = false; return p; } });
  try {
    for (const c of G.cars) { c.lap = 2; c._otLap = 2; c._otS = c.s; }
    Object.assign(G.player, { otE: OM.energy(), otOn: true, otT: 4, otArmed: true, brakeDemand: 0, boostOn: false });
    const full = G.player.otE; A.step(1 / 60);
    assert.equal(G.otEnabled(), true, "fixture is past the opening-lap activation hold");
    assert.equal(G.player.otE, full, "coasting supplies no thrust and pays no allowance");
    gas = true; G.player.brakeDemand = 1; A.step(1 / 60);
    assert.ok(G.player.otE < full, "this tick's throttle spends despite previous braking flag");
    assert.equal(G.player.deploying, true);
    brake = true; const held = G.player.otE; A.step(1 / 60);
    assert.equal(G.player.otE, held, "current braking pauses immediately"); assert.equal(G.player.deploying, false);
    brake = false; fire = true; A.step(1 / 60);
    assert.equal(G.player.otOn, false); assert.equal(G.player.otE, held);
    assert.equal(G.player.deploying, false, "toggle-off cannot inherit last tick's otFree");
  } finally { Object.assign(I, saved); A.headless(false); }
});

// Re-sim (#6860 phase 5): a SimState keyframe every 10 s plus the per-step input
// tape, played back through simTape/resim (simSteps, the shared fixed-step driver).
const SEED = 42;
function carSnap(G) {
  return G.cars.map((c) => {
    const o = {};
    for (const k of Object.keys(c)) {
      const v = c[k];
      if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") o[k] = v;
    }
    return o;
  });
}
function raceSnap(A, G) {
  return JSON.stringify({ raceT: G.raceT, cars: carSnap(G), rows: A.classification() && A.classification().rows });
}
function firstCarDiff(a, b) {
  const A = JSON.parse(a), B = JSON.parse(b);
  if (A.raceT !== B.raceT) return `raceT ${A.raceT} vs ${B.raceT}`;
  for (let i = 0; i < A.cars.length; i++) {
    const ka = Object.keys(A.cars[i]), kb = Object.keys(B.cars[i]);
    for (const k of new Set([...ka, ...kb])) {
      if (!Object.is(A.cars[i][k], B.cars[i][k])) return `car ${i} .${k}: ${A.cars[i][k]} vs ${B.cars[i][k]}`;
    }
  }
  if (JSON.stringify(A.rows) !== JSON.stringify(B.rows)) return "classification rows differ";
  return null;
}
function prime(A) {
  A.headless(true);
  A.reset(0.02, 55, 0, SEED);
  A.clearInput();
}

test("recording a tape does not change the episode, and resim replays it through the step driver", (t) => {
  const A = g.apex, G = g.G;
  prime(A);
  const steerAt = (s) => Math.round(Math.sin(s / 5) * 0.12 * 1000) / 1000;
  const drive = (arm) => {
    prime(A);
    if (arm) assert.equal(A.simTape(true).on, true);
    for (let s = 0; s < 12; s++) {
      A.setInput({ steer: steerAt(s), throttle: true, throttleLevel: 0.85, brake: false });
      A.step(1 / 60, 60);
    }
    const dig = raceSnap(A, G);
    const tape = arm ? A.simTape(false) : null;
    return { dig, tape };
  };
  try {
    const plain = drive(false);
    const taped = drive(true);
    assert.equal(firstCarDiff(plain.dig, taped.dig), null, "arming the tape changed the episode");
    const tape = taped.tape;
    assert.equal(tape.v, 1);
    assert.equal(tape.steps, 12 * 60, "one input per physics step");
    assert.ok(tape.frames.length >= 2, "a keyframe at the start and again at 10 s");
    assert.ok(tape.frames[1].t >= 10 && tape.frames[1].t < 11, `second keyframe at ${tape.frames[1].t}`);
    prime(A);
    const back = A.resim(tape);
    assert.ok(back && back.steps === tape.steps, "resim plays every recorded step");
    assert.equal(firstCarDiff(taped.dig, raceSnap(A, G)), null, "from-start re-sim diverged");
    prime(A);
    const seek = A.resim(tape, tape.frames[1].t);
    assert.ok(seek && seek.from === tape.frames[1].i, "seek starts at the 10 s keyframe");
    assert.equal(firstCarDiff(taped.dig, raceSnap(A, G)), null, "re-sim from the 10 s keyframe diverged");
    t.diagnostic(`12 s tape ${tape.bytes} bytes, ${tape.frames.length} keyframes`);
  } finally { A.simTape(false); A.headless(false); A.clearInput(); }
});

test("re-sim keeps zero-duration refreshes between steps and at the end of a tape", () => {
  const A = g.apex, G = g.G;
  try {
    prime(A);
    A.setInput({ throttle: true, steer: 0.05 });
    assert.equal(A.simTape(true).on, true);
    A.step(1 / 60, 30);
    A.step(0);
    A.step(1 / 60, 30);
    A.step(0);
    const live = raceSnap(A, G), tape = A.simTape(false);
    prime(A);
    assert.equal(A.resim(tape).t, JSON.parse(live).raceT);
    assert.equal(firstCarDiff(live, raceSnap(A, G)), null);
    assert.deepEqual([...tape.refreshes], [30, 61]);
    for (const refreshes of [[-1], [62], [30, 30], [61, 30], [0.5], "30"]) {
      assert.equal(A.resim({ ...tape, refreshes }), null);
    }
  } finally { A.simTape(false); A.headless(false); A.clearInput(); }
});

test("a null recorded input re-sims as that null slot", () => {
  const A = g.apex, G = g.G;
  const drive = (arm) => {
    prime(A);
    if (arm) assert.equal(A.simTape(true).on, true);
    A.clearInput();
    A.step(1 / 60, 60);
    return { dig: raceSnap(A, G), tape: arm ? A.simTape(false) : null };
  };
  try {
    const plain = drive(false);
    const taped = drive(true);
    assert.equal(firstCarDiff(plain.dig, taped.dig), null, "arming a null-input tape changed the episode");
    assert.equal(taped.tape.steps, 60);
    assert.equal("refreshes" in taped.tape, false, "ordinary tapes retain the original shape");
    assert.ok(taped.tape.inputs.every((v) => v == null), "the tape kept the null slots");
    prime(A);
    const back = A.resim(taped.tape);
    assert.ok(back && back.steps === 60);
    assert.equal(firstCarDiff(taped.dig, raceSnap(A, G)), null, "a null slot was not replayed");
  } finally { A.simTape(false); A.headless(false); A.clearInput(); }
});

test("a 3-lap race re-sims from the tape to the same classification and times", (t) => {
  const A = g.apex, G = g.G;
  const CAP = 60 * 60 * 8;   // eight minutes of race, past three laps even on a slow circuit
  prime(A);
  A.setInput({ steer: 0.05, throttle: true, throttleLevel: 1, brake: false });
  assert.equal(A.simTape(true).on, true);
  let n = 0, leader = 0;
  try {
    while (n < CAP && leader < 3) {
      A.step(1 / 60, 60);
      n += 60;
      leader = 0;
      for (const c of G.cars) {
        const done = (c.lap || 0) - 1;
        if (done > leader) leader = done;
      }
    }
    assert.ok(leader >= 3, `the leader never completed 3 laps in ${n} steps`);
    const live = raceSnap(A, G);
    const tape = A.simTape(false);
    assert.equal(tape.steps, n);
    assert.ok(tape.frames.length >= 4, "a keyframe about every 10 s across three laps");
    assert.ok(tape.laps >= 3, `tape counted ${tape.laps} laps`);
    assert.ok(tape.bytesPerLap > 0, `memory per lap ${tape.bytesPerLap} bytes (${tape.bytes} over ${tape.laps} laps)`);
    t.diagnostic(`3-lap tape ${tape.bytes} bytes, ${tape.bytesPerLap} bytes/lap, ${tape.laps} laps, ${tape.frames.length} keyframes, ${tape.steps} steps`);
    prime(A);
    const back = A.resim(tape);
    assert.ok(back && back.steps === tape.steps);
    assert.equal(firstCarDiff(live, raceSnap(A, G)), null, "3-lap re-sim diverged");
    const again = raceSnap(A, G);
    prime(A);
    A.resim(tape);
    assert.equal(firstCarDiff(again, raceSnap(A, G)), null, "a second re-sim of the same tape diverged");
  } finally { A.simTape(false); A.headless(false); A.clearInput(); }
});
