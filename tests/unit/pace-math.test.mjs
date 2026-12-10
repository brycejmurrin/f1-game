// pace-math — pins the pre-refactor outputs of vTop/vStd/aStd, X-mode gains,
// ERS regen/otTime, aeroDfMult, gearHi, rpmFor and paceRef identity
// (js/race/pace-math.js). Golden captured from the inline game.js formulas
// before the extract (tests/data/pace-math-golden.json); a pure move must match.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { gameSource } from "../helpers/game-source.mjs";

const GOLDEN = JSON.parse(read("tests/data/pace-math-golden.json"));

const CAR_A = { aeroLoad: 0, aeroX: 0, ersDeploy: 0, ersRegen: 0, deploying: false };
const CAR_B = { aeroLoad: 1, aeroX: 1, ersDeploy: 1, ersRegen: 1, deploying: true };
const CAR_C = { aeroLoad: 0.5, aeroX: 0.5, ersDeploy: 0.5, ersRegen: 0.5, deploying: true };

function load() {
  let PACE = 1.0;
  let raceCtl = null;
  let cars = [];
  let track = { n: 8 };
  const ctx = { Math, Object, Float32Array, console };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("js/core/mat4.js") + "\nthis.M4 = M4;", ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/physics/consts.js"), ctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(read("js/race/pace-math.js") + "\nthis.PaceMath = PaceMath;", ctx, { filename: absSrc("js/race/pace-math.js") });
  const api = ctx.PaceMath.create({
    getPACE: () => PACE,
    getVMAX: () => ctx.PhysicsConsts.VMAX,
    getCars: () => cars,
    getTrack: () => track,
    getRaceCtl: () => raceCtl,
  });
  return {
    PaceMath: ctx.PaceMath,
    api,
    PC: ctx.PhysicsConsts,
    setPACE: (v) => { PACE = v; },
    setRaceCtl: (v) => { raceCtl = v; },
    setCars: (v) => { cars = v; },
    setTrack: (v) => { track = v; },
  };
}

function snapCars(api) {
  const one = (c) => ({
    xVmaxGain: api.xVmaxGain(c),
    xCoastCut: api.xCoastCut(c),
    xDfLoss: api.xDfLoss(c),
    isErs: api.isErsDeploying(c),
    regenFor: api.regenFor(c),
    otTimeFor: api.otTimeFor(c),
    aeroDfMult: api.aeroDfMult(c),
  });
  return {
    A: one(CAR_A), B: one(CAR_B), C: one(CAR_C),
    null: one(null), empty: one({}),
  };
}

test("PaceMath global is frozen; create returns the named surface", () => {
  const env = load();
  assert.ok(Object.isFrozen(env.PaceMath));
  for (const k of [
    "vTop", "vStd", "aStd", "xVmaxGain", "paceRef", "xCoastCut", "isErsDeploying",
    "regenFor", "otTimeFor", "aeroDfMult", "gearHi", "rpmFor", "xDfLoss", "drainFor",
    "deployTaper", "regenSpeedK",
  ]) {
    assert.equal(typeof env.api[k], "function", k);
  }
});

test("pins vTop/vStd/aStd/gearHi/rpmFor across PACE values (pre-refactor)", () => {
  const env = load();
  assert.equal(env.PC.VMAX, GOLDEN.VMAX);
  for (const g of GOLDEN.cases) {
    env.setPACE(g.pace);
    assert.equal(env.api.vTop(), g.vTop, "vTop@" + g.pace);
    assert.equal(env.api.vStd(0), g.vStd_0);
    assert.equal(env.api.vStd(40), g.vStd_40);
    assert.equal(env.api.vStd(env.api.vTop()), g.vStd_vTop);
    assert.equal(env.api.aStd(3.5), g.aStd_3_5);
    assert.equal(env.api.aStd(0), g.aStd_0);
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => env.api.gearHi(n)), g.gearHi);
    for (const row of g.rpmFor) {
      assert.equal(env.api.rpmFor(row.g, row.s), row.rpm,
        "rpm g=" + row.g + " s=" + row.s + " pace=" + g.pace);
    }
  }
  // PACE === 1 (OVERALL SPEED notch 14) is the identity for aStd — not the
  // retired "pace 5" notch of the old piecewise-linear slider.
  env.setPACE(1);
  assert.equal(env.api.aStd(3.5), 3.5);
  assert.equal(env.api.aStd(-2), -2);
});

test("pins X-mode / ERS / aeroDfMult car snaps (pace-invariant; pre-refactor)", () => {
  const env = load();
  env.setPACE(1);
  assert.deepEqual(snapCars(env.api), GOLDEN.cars);
  env.setPACE(2);
  assert.deepEqual(snapCars(env.api), GOLDEN.cars);
});

test("pins wet (lowGrip) half-trade on X-mode gains (pre-refactor)", () => {
  const env = load();
  env.setPACE(1);
  env.setRaceCtl({ lowGrip: () => true });
  assert.equal(env.api.xVmaxGain(CAR_C), GOLDEN.wet.xVmaxGain_C);
  assert.equal(env.api.xCoastCut(CAR_C), GOLDEN.wet.xCoastCut_C);
  assert.equal(env.api.aeroDfMult(CAR_B), GOLDEN.wet.aeroDfMult_B);
});

test("paceRef caches per cars identity and track.n (#7399 row 12)", () => {
  const env = load();
  env.setTrack({ n: 8 });
  const cars1 = [];
  env.setCars(cars1);
  const r1 = env.api.paceRef();
  const r2 = env.api.paceRef();
  assert.equal(r1, r2);
  assert.equal(r1.length, 8);
  assert.equal(r1.cars, cars1);
  const cars2 = [];
  env.setCars(cars2);
  const r3 = env.api.paceRef();
  assert.notEqual(r1, r3);
  assert.equal(r3.cars, cars2);
  env.setTrack({ n: 12 });
  env.setCars(cars2);
  const r4 = env.api.paceRef();
  assert.notEqual(r3, r4, "a new track length reallocates even when the cars array is unchanged");
  assert.equal(r4.length, 12);
  env.setCars([]);
  assert.equal(env.api.paceRef().length, 12);
});

// #5791 decision B: an AI car's X-mode trade reads the NEUTRAL wing, whatever its own; a human
// car (and a synthetic {aeroLoad} such as the garage bench) keeps its own — the player's trade is unchanged.
test("X-mode: an AI car (human === false) trades at the neutral wing; a human keeps its own", () => {
  const { api } = load();
  const mid = { aeroLoad: 0.5, aeroX: 1 };
  for (const fn of ["xVmaxGain", "xDfLoss", "xCoastCut", "aeroDfMult"]) {
    for (const w of [0, 0.19, 1]) {
      assert.equal(api[fn]({ aeroLoad: w, aeroX: 1, human: false }), api[fn](mid), `${fn}: AI at wing ${w} reads the neutral wing`);
      assert.equal(api[fn]({ aeroLoad: w, aeroX: 1, human: true }), api[fn]({ aeroLoad: w, aeroX: 1 }), `${fn}: a human at wing ${w} keeps its own`);
    }
  }
  assert.ok(api.xVmaxGain({ aeroLoad: 1, human: true }) > api.xVmaxGain({ aeroLoad: 0, human: true }), "the player's big wing still gains more from opening");
});

// ERS-PURE (#6550 addition 1, #6559 step 6): deployTaper / regenSpeedK moved from game.js into PaceMath. OLD is the
// game.js text as it was before the move (deployTaper and regenSpeedK in js/game.js at tip f7819205); the new instance and pure functions must
// return the same value, bit for bit, at every vStd 0..90 m/s (0.25 steps), with OVERTAKE on and off, at four PACEs.
test("deployTaper / regenSpeedK: old game.js = new PaceMath over vStd 0..90, OVERTAKE on and off", () => {
  const env = load();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));   // M4.clamp
  const { TAPER_LO, TAPER_HI, TAPER_FLOOR, REGEN_FULL_V } = env.PC;
  let n = 0;
  for (const pace of [0.5, 1, 1.37, 2]) {
    env.setPACE(pace);
    const vStd = env.api.vStd;
    const OLD = {
      deployTaper(c) {
        if (c.otT > 0) return 1;
        const t = clamp(1 - (vStd(c.speed) - TAPER_LO) / (TAPER_HI - TAPER_LO), 0, 1);
        return TAPER_FLOOR + (1 - TAPER_FLOOR) * t;
      },
      regenSpeedK(c) { return clamp(vStd(c.speed) / REGEN_FULL_V, 0, 1); },
    };
    for (let k = 0; k <= 360; k++) {
      const vs = k * 0.25, speed = vs * env.api.vTop() / env.PC.VMAX;
      for (const otT of [0, 1.5]) {
        const c = { speed, otT };
        assert.equal(Object.is(env.api.deployTaper(c), OLD.deployTaper(c)), true, `taper pace ${pace} vs ${vs} ot ${otT}`);
        assert.equal(Object.is(env.api.regenSpeedK(c), OLD.regenSpeedK(c)), true, `regen pace ${pace} vs ${vs}`);
        n++;
      }
      assert.equal(env.PaceMath.taperAt(vs, true), 1);
      assert.equal(env.PaceMath.regenSpeedAt(vs), clamp(vs / REGEN_FULL_V, 0, 1));
    }
  }
  assert.equal(n, 4 * 361 * 2);
  // The documented shape: full below TAPER_LO, the floor above TAPER_HI, reversing harvests nothing.
  assert.equal(env.PaceMath.taperAt(TAPER_LO - 1, false), 1);
  assert.equal(env.PaceMath.taperAt(TAPER_HI + 1, false), TAPER_FLOOR);
  assert.equal(env.PaceMath.regenSpeedAt(-3), 0);
});

// #10444 TR8 (TR C5.2.12): no MGU-K deploy at the race-start launch below 50 km/h, measured in vStd so OVERALL SPEED
// does not move it. game.js holds a started car in startDeployHeld until startDeployOpen(vStd(c.speed)).
test("start deploy floor: closed below 50 km/h vStd from a standing start, open at and above it, at every PACE", () => {
  const env = load();
  const { startDeployOpen, START_DEPLOY_FLOOR } = env.PaceMath;
  assert.equal(START_DEPLOY_FLOOR, 50 / 3.6);
  for (const pace of [0.5, 0.84, 1, 2]) {
    env.setPACE(pace);
    const ground = (kmh) => kmh / 3.6 * env.api.vTop() / env.PC.VMAX;   // a vStd km/h as this PACE's ground speed
    for (const kmh of [0, 10, 30, 49.9]) assert.equal(startDeployOpen(env.api.vStd(ground(kmh))), false, `held at ${kmh} km/h pace ${pace}`);
    for (const kmh of [50, 51, 120]) assert.equal(startDeployOpen(env.api.vStd(ground(kmh))), true, `open at ${kmh} km/h pace ${pace}`);
  }
});

test("game.js gates the ERS deploy on the start floor for every car, and arms it only at a standing start", () => {
  const GAME = gameSource();
  const deploy = GAME.split("\n").find((l) => l.includes("deploy = DEPLOY_A * pace.k * deployTaper(c)"));
  assert.match(deploy, /!startDeployHeld\.has\(c\)/, "the deploy line reads the hold");
  assert.match(GAME, /startDeployHeld\.has\(c\) && PaceMath\.startDeployOpen\(vStd\(c\.speed\)\)\) startDeployHeld\.delete\(c\)/, "cleared at the floor");
  assert.match(GAME, /c\.launchOn = false; startDeployHeld\.delete\(c\)/, "a rolling start holds nothing");
});
