/* player-forces-grip-terms.test.mjs — the per-axle grip terms PlayerForces.step
 * multiplies into muF / muR (js/physics/player-forces.js), one test per term:
 * tyre wear split, damage, brake bias, anti-roll balance, marbles.
 *
 * Each test steps two cars that differ in ONE input and compares the axle grip
 * and the lateral force the step wrote. SetupTune and TyreModel are the real
 * modules (player-forces.test.mjs stubs SetupTune to 1); the damage record and the
 * debris world are stand-ins with set values. A term dropped from the step fails
 * its own test (#14929).
 *
 * Run: node --test tests/unit/player-forces-grip-terms.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const TUNE = { PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1.0, STEER_EXPO: 2.4 };
const marbles = { on: false, grip: 1, car: null };
const sandbox = vm.createContext({ Math, JSON, Object, Array, Number, isNaN, isFinite, console });
sandbox.window = sandbox;
seedLog(sandbox);
sandbox.GameStore = { store: { get: (_k, d) => d, set: () => {} } };
sandbox.DebrisWorld = { active: () => marbles.on, marbleGrip: (c) => { marbles.car = c; return marbles.grip; }, tyreMarble: () => {} };
sandbox.Input = { vibrate: () => {}, rumble: () => {} };
for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/garage/setup-tune.js", "js/physics/tyre-model.js",
  "js/physics/vehicle.js", "js/physics/player-forces.js"]) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sandbox, { filename: absSrc(f) });
}
const { PlayerForces, TyreModel, PhysicsConsts, SetupTune } = vm.runInContext("({ PlayerForces, TyreModel, PhysicsConsts, SetupTune })", sandbox);
const api = PlayerForces.create({});

/** One step from a cornering state with both axles sliding, so |Fy| follows the axle's grip. */
function step(car = {}, over = {}, wear = "off") {
  const tyres = TyreModel.create({ raceTyreWear: wear, store: { get: () => wear, set: () => {} } });
  const FW = PhysicsConsts.FRONT_WEIGHT, L = 3.2;
  const c = {
    human: true, isPlayer: false, speed: 50, axEstSm: 0, aeroX: 0, wake: 0, vLat: -9, yawRateCur: 0.3,
    head: 0, brakeStab: 1, rearUtil: 0, brakeBias: null, rollBalance: 0, lateralAccel: 0,
    offroad: false, tread: 0, flatSpot: 0, ...car,
  };
  api.step(c, {
    dt: 1 / 60, driverDelta: 0.2, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1,
    deploy: 0, braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1, loadF: FW, loadR: 1 - FW,
    vertLoad: 0, af: L - FW * L, ar: FW * L, sp: 1, steer: 0.6, weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0,
    vTopNow: 72, damage: null, tyres, tune: TUNE, ...over,
  });
  return c;
}
/** gripFront / gripRear / |force| of `a` over `b`. */
const ratio = (a, b) => ({
  f: a.gripFront / b.gripFront, r: a.gripRear / b.gripRear,
  Ff: Math.abs(a.forceFront) / Math.abs(b.forceFront), Fr: Math.abs(a.forceRear) / Math.abs(b.forceRear),
});
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 1e-9, `${what}: ${got}, want ${want}`);

test("tyre wear: each axle's grip follows its OWN wear, not only the set's", () => {
  const set = { tyreWear: 0.6, tyre: {} };
  const even = step({ ...set, tyreWearF: 0.6, tyreWearR: 0.6 }, {}, "real");
  const fronts = ratio(step({ ...set, tyreWearF: 1.1, tyreWearR: 0.6 }, {}, "real"), even);
  const rears = ratio(step({ ...set, tyreWearF: 0.6, tyreWearR: 1.1 }, {}, "real"), even);
  const worn = TyreModel._t.gripFor(1.1) / TyreModel._t.gripFor(0.6);
  assert.ok(worn < 0.97, `anti-vacuity: the extra wear costs grip (${worn})`);
  near(fronts.f, worn, "worn fronts, front grip");
  near(fronts.r, 1, "worn fronts, rear grip");
  near(rears.r, worn, "worn rears, rear grip");
  near(rears.f, 1, "worn rears, front grip");
  assert.ok(fronts.Ff < 0.99 && rears.Fr < 0.99, `the worn axle makes less force (${fronts.Ff}, ${rears.Fr})`);
});

test("damage: a broken wing costs its own axle, a knocked suspension costs both", () => {
  const whole = step();
  const hit = (d) => {
    const dmg = { aeroF: 1, aeroR: 1, grip: 1, axF: 1, axR: 1, ...d };
    return { ...ratio(step({}, { damage: dmg }), whole), dmg };
  };
  const front = hit({ aeroF: 0.5 }), rear = hit({ aeroR: 0.5 }), knock = hit({ grip: 0.95 });
  // The wing takes half of the aero load term at this speed (vTopNow 72, 50 m/s).
  const load = PhysicsConsts.DOWNFORCE * (50 / 72) ** 2, wing = (1 + load * 0.5) / (1 + load);
  assert.ok(wing < 0.9, `anti-vacuity: the wing matters at 50 m/s (${wing})`);
  near(front.f, wing, "front wing, front grip");
  near(front.r, 1, "front wing, rear grip");
  near(rear.r, wing, "rear wing, rear grip");
  near(rear.f, 1, "rear wing, front grip");
  near(knock.f, 0.95, "knock, front grip");
  near(knock.r, 0.95, "knock, rear grip");
  assert.ok(front.Ff < 0.99 && rear.Fr < 0.99, `the damaged axle makes less force (${front.Ff}, ${rear.Fr})`);
  near(front.dmg.axF, wing, "the applied front ratio is reported on the record");
});

test("brake bias: cornering grip on the brakes moves to the axle that brakes less", () => {
  const brake = { axEstSm: -0.7 * PhysicsConsts.BRAKE };
  const at = (brakeBias) => step({ ...brake, brakeBias }, { braking: true });
  const ref = at(SetupTune.BB_REF), fwd = at(0.62), back = at(0.5);
  const circle = (x) => Math.sqrt(1 - x * x);
  // Full pedal, no engine share: each axle's bias scale multiplies its whole charge.
  const share = (b) => ({ f: b / SetupTune.BB_REF, r: (1 - b) / (1 - SetupTune.BB_REF) });
  assert.ok(ref.axFracF > 0.2 && ref.axFracR > 0.2, `anti-vacuity: the pedal charges both axles (${ref.axFracF}, ${ref.axFracR})`);
  for (const [name, car, b] of [["forward", fwd, 0.62], ["rearward", back, 0.5]]) {
    const r = ratio(car, ref), s = share(b);
    near(r.f, circle(ref.axFracF * s.f) / circle(ref.axFracF), `${name} bias, front grip`);
    near(r.r, circle(ref.axFracR * s.r) / circle(ref.axFracR), `${name} bias, rear grip`);
  }
  assert.ok(fwd.gripFront < ref.gripFront && fwd.gripRear > ref.gripRear, "forward bias: less front, more rear");
  assert.ok(back.gripFront > ref.gripFront && back.gripRear < ref.gripRear, "rearward bias: more front, less rear");
  // The pedal itself costs both axles cornering grip at the reference bias.
  const coast = step({ ...brake, axEstSm: 0 });
  near(ref.gripFront / coast.gripFront, circle(ref.axFracF), "the front's share of the circle");
  near(ref.gripRear / coast.gripRear, circle(ref.axFracR), "the rear's share of the circle");
});

test("anti-roll balance: a stiffer front bar costs front grip and gives rear, only while cornering", () => {
  const corner = { lateralAccel: PhysicsConsts.LAT_REF };
  const FW = PhysicsConsts.FRONT_WEIGHT;
  const flat = step(corner), stiffF = step({ ...corner, rollBalance: 0.08 }), stiffR = step({ ...corner, rollBalance: -0.08 });
  for (const [name, car, bias] of [["front", stiffF, 0.08], ["rear", stiffR, -0.08]]) {
    const want = { ...SetupTune.axleGrip(bias, corner.lateralAccel, FW) }, r = ratio(car, flat);
    near(r.f, want.f, `stiff ${name} bar, front grip`);
    near(r.r, want.r, `stiff ${name} bar, rear grip`);
  }
  const f = ratio(stiffF, flat), r = ratio(stiffR, flat);
  assert.ok(f.f < 0.999 && f.r > 1.001, `stiff front bar: ${f.f} front, ${f.r} rear`);
  assert.ok(r.f > 1.001 && r.r < 0.999, `stiff rear bar: ${r.f} front, ${r.r} rear`);
  const straight = ratio(step({ rollBalance: 0.08 }), step());
  near(straight.f, 1, "no lateral load, front grip");
  near(straight.r, 1, "no lateral load, rear grip");
});

test("marbles: the debris world's scalar scales both axles, and only while it is active", (t) => {
  t.after(() => Object.assign(marbles, { on: false, grip: 1, car: null }));
  const clean = step();
  Object.assign(marbles, { on: false, grip: 0.93 });
  near(ratio(step(), clean).f, 1, "inactive world, front grip");
  marbles.on = true;
  const car = step(), r = ratio(car, clean);
  assert.equal(marbles.car, car, "the scalar is asked for the stepped car");
  near(r.f, 0.93, "front grip on marbles");
  near(r.r, 0.93, "rear grip on marbles");
  assert.ok(r.Ff < 0.99 && r.Fr < 0.99, `both axles make less force (${r.Ff}, ${r.Fr})`);
});
