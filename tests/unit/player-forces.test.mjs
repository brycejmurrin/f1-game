/* player-forces.test.mjs — js/physics/player-forces.js, the human combined-slip
 * / grip-circle / Fy / yaw integrate carve (carve-headroom Slice A, 2026-09-30).
 * Pins what characterization cannot see alone:
 *
 *   - MODULE SURFACE. create(G) returns step (tyreSat is module-level); missing the extract
 *     leaves game.js calling an undefined PlayerForces (this test fails first).
 *   - tyreSat SIGN. Lateral force opposes slip (negative of mu·curve); a sign
 *     flip is a silent invert of the whole player model.
 *   - step WIRING. With wear off and neutral ctx, one step writes axFrac /
 *     gripFront / forceFront / yawRateCur without NaN — the call-site contract.
 *
 * Run: node --test tests/unit/player-forces.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
// The DriveTune bag PlayerForces.step reads as ctx.tune (#7894): DriveTune.create()'s grip/yaw defaults.
const TUNE = { PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1.0, STEER_EXPO: 2.4 };
const DT = 1 / 60;

function load(legacyRearCue = false) {
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, isNaN, isFinite, console,
  });
  ctx.window = ctx;
  seedLog(ctx);
  // Minimal SetupTune so step can resolve brake bias / roll balance.
  ctx.SetupTune = {
    BB_REF: 0.56,
    bbScales: () => ({ f: 1, r: 1 }),
    axleGrip: () => ({ f: 1, r: 1 }),
  };
  ctx.DebrisWorld = { active: () => false, marbleGrip: () => 1, tyreMarble: () => {} };
  ctx.Input = { vibrate: () => {}, rumble: () => {} };
  for (const f of [
    "js/core/mat4.js",
    "js/physics/consts.js",
    "js/physics/tyre-model.js",
    "js/physics/vehicle.js",
    "js/physics/player-forces.js",
  ]) {
    let source = fs.readFileSync(path.join(ROOT, f), "utf8");
    if (legacyRearCue && f.endsWith("player-forces.js")) source = source.replace("pastF = sat / TyreModel.CURVE_PEAK_X_F;", "pastF = sat / TyreModel.CURVE_PEAK_X;");
    vm.runInContext(source, ctx, { filename: absSrc(f) });
  }
  return {
    ctx,
    PlayerForces: vm.runInContext("PlayerForces", ctx),
    TyreModel: vm.runInContext("TyreModel", ctx),
    PhysicsConsts: vm.runInContext("PhysicsConsts", ctx),
  };
}

test("PlayerForces.create exposes step; tyreSat is a module export", () => {
  const { PlayerForces } = load();
  assert.equal(typeof PlayerForces, "object");
  assert.equal(typeof PlayerForces.create, "function");
  assert.equal(typeof PlayerForces.tyreSat, "function");
  const G = {
    PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0,
    YAW_INERTIA: 0.58, YAW_DAMP: 1.0,
  };
  const api = PlayerForces.create(G);
  assert.equal(typeof api.step, "function");
  assert.equal(api.tyreSat, undefined, "tyreSat is a module export only: no instance reader (#11251 H13)");
});

test("recoverBlocked refuses RECOVER in the pit lane or box (M42, #3978)", () => {
  const { PlayerForces } = load();
  const api = PlayerForces.create({});
  assert.equal(PlayerForces.recoverBlocked, undefined, "instance-only (#11600)");
  assert.equal(api.recoverBlocked({ pitState: null }, true), true, "in the lane");
  assert.equal(api.recoverBlocked({ pitState: "box" }, false), true, "serving a stop in the box");
  assert.equal(api.recoverBlocked({ pitState: "lane" }, true), true);
  assert.equal(api.recoverBlocked({ pitState: null }, false), false, "on the road: allowed");
  assert.equal(api.recoverBlocked({}, false), false);
});

test("tyreSat opposes slip (negative of mu · lateralCurve)", () => {
  const { PlayerForces } = load();
  const mu = 20, cs = 12, a = 0.1;
  const Fy = PlayerForces.tyreSat(cs, a, mu);
  assert.ok(Number.isFinite(Fy), "finite");
  // Positive slip → negative lateral force (standard bicycle sign).
  assert.ok(Fy < 0, `expected Fy < 0 for +slip, got ${Fy}`);
  const FyNeg = PlayerForces.tyreSat(cs, -a, mu);
  assert.ok(FyNeg > 0, `expected Fy > 0 for -slip, got ${FyNeg}`);
  assert.ok(Math.abs(Fy + FyNeg) < 1e-9, "odd in slip");
});

test("step writes axle/force/yaw fields without NaN (wear off)", () => {
  const { PlayerForces, TyreModel, PhysicsConsts } = load();
  const G = {
    PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0,
    YAW_INERTIA: 0.58, YAW_DAMP: 1.0,
  };
  const api = PlayerForces.create(G);
  const tyres = TyreModel.create({
    get raceTyreWear() { return "off"; },
    store: { get: () => "off", set: () => {} },
  });
  const c = {
    human: true, isPlayer: false, speed: 40, axEstSm: 0, aeroX: 0, wake: 0,
    vLat: 0, yawRateCur: 0, head: 0, brakeStab: 1, rearUtil: 0,
    brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false,
    tread: 0, flatSpot: 0,
  };
  // Neutral straight-line coast: no throttle/brake, small steer angle.
  const L = 3.2, FRONT_WEIGHT = PhysicsConsts.FRONT_WEIGHT;
  const ar = FRONT_WEIGHT * L, af = L - ar;
  api.step(c, {
    dt: DT, driverDelta: 0.05, assistDelta: 0, lineDelta: 0,
    onThrottle: false, throttleLvl: 0, gearMult: 1,
    deploy: 0, braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1,
    modsCornering: 1, loadF: FRONT_WEIGHT, loadR: 1 - FRONT_WEIGHT,
    vertLoad: 0, af, ar, sp: 1, steer: 0.2,
    weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0,
    vTopNow: 72, tyres, tune: TUNE,
  });
  for (const k of ["axFrac", "axFracF", "axFracR", "gripFront", "gripRear",
    "forceFront", "forceRear", "slipFront", "slipRear", "lateralAccel",
    "yawRateCur", "vLat", "head", "frontUtil", "rearUtil", "slipFactor"]) {
    assert.ok(Number.isFinite(c[k]), `${k} must be finite, got ${c[k]}`);
  }
  assert.ok(c.gripFront > 0 && c.gripRear > 0, "axle grip positive");
  // Small positive steer (δ=0.05 at 40 m/s) → a POSITIVE front force in a sane
  // band and the nose yawing the same way (measured forceFront ≈ 7.7, yaw ≈
  // 0.15). Sign and magnitude both: a negated force must fail (#13995).
  assert.ok(c.forceFront > 2 && c.forceFront < 20, `forceFront ${c.forceFront} outside (2, 20)`);
  assert.ok(c.yawRateCur > 0, `yawRateCur ${c.yawRateCur} must follow +steer`);
});

test("brake-to-reverse does not snap front slip by ~2·steer (dirS blend)", () => {
  // Fail-before: hard `speed < 0 ? -1 : 1` jumped slipFront by ≈ 2·δ when the
  // car crossed standstill with lock held (game-vm: −0.182 → +0.491 at δ≈0.34).
  const { PlayerForces, TyreModel, PhysicsConsts } = load();
  const G = {
    PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0,
    YAW_INERTIA: 0.58, YAW_DAMP: 1.0,
  };
  const api = PlayerForces.create(G);
  const tyres = TyreModel.create({
    get raceTyreWear() { return "off"; },
    store: { get: () => "off", set: () => {} },
  });
  const L = 3.2, FRONT_WEIGHT = PhysicsConsts.FRONT_WEIGHT;
  const ar = FRONT_WEIGHT * L, af = L - ar;
  const delta = 0.34;
  function slipAt(speed) {
    const c = {
      human: true, isPlayer: false, speed, axEstSm: -8, aeroX: 0, wake: 0,
      vLat: 0, yawRateCur: 0.25, head: 0, brakeStab: 1, rearUtil: 0.4,
      brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false,
      tread: 0, flatSpot: 0,
    };
    api.step(c, {
      dt: DT, driverDelta: delta, assistDelta: 0, lineDelta: 0,
      onThrottle: false, throttleLvl: 0, gearMult: 1,
      deploy: 0, braking: true, surfaceMu: 1, kerbGrip: 1, bankMu: 1,
      modsCornering: 1, loadF: FRONT_WEIGHT + 0.1, loadR: 1 - FRONT_WEIGHT - 0.1,
      vertLoad: 0, af, ar, sp: Math.min(1, Math.abs(speed) / 3), steer: 1,
      weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0,
      vTopNow: 72, tyres, tune: TUNE,
    });
    return c.slipFront;
  }
  const s0 = slipAt(0);
  const sRev = slipAt(-0.083);
  const dSlip = Math.abs(sRev - s0);
  // Hard flip costs ≈ 2·δ (~0.68). Soft blend over 1 m/s costs ≈ δ·0.083 (~0.03).
  assert.ok(dSlip < 0.15,
    `slipFront jump across standstill must stay small; got Δ=${dSlip.toFixed(4)} (s0=${s0.toFixed(4)}, sRev=${sRev.toFixed(4)})`);
  // Still reverses the steer contribution once fully in reverse.
  const sFull = slipAt(-2);
  // Signed: reverse ADDS +δ to slipFront relative to standstill (measured
  // +0.34 = δ), forward subtracts it. A flipped sign fails (#13995).
  const dRev = sFull - s0;
  assert.ok(dRev > 0.7 * delta && dRev < 1.3 * delta,
    `full reverse must shift slipFront by about +δ; got ${dRev.toFixed(4)}`);
  assert.ok(Math.abs(sFull - slipAt(2)) > Math.abs(delta),
    "forward vs reverse at |v|≥DIR_BLEND must differ by about 2·δ");
});

test("NaN driverDelta or non-finite dt must not poison car state", () => {
  // M4.clamp passes NaN (comparisons are false). A NaN driverDelta used to
  // write NaN into vLat / yawRateCur / head for the rest of the session.
  const { PlayerForces, TyreModel, PhysicsConsts } = load();
  const G = {
    PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0,
    YAW_INERTIA: 0.58, YAW_DAMP: 1.0,
  };
  const api = PlayerForces.create(G);
  const tyres = TyreModel.create({
    get raceTyreWear() { return "off"; },
    store: { get: () => "off", set: () => {} },
  });
  const L = 3.2, FRONT_WEIGHT = PhysicsConsts.FRONT_WEIGHT;
  const ar = FRONT_WEIGHT * L, af = L - ar;
  const baseCtx = {
    assistDelta: 0, lineDelta: 0,
    onThrottle: false, throttleLvl: 0, gearMult: 1,
    deploy: 0, braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1,
    modsCornering: 1, loadF: FRONT_WEIGHT, loadR: 1 - FRONT_WEIGHT,
    vertLoad: 0, af, ar, sp: 1, steer: 0.2,
    weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0,
    vTopNow: 72, tyres, tune: TUNE,
  };
  function car() {
    return {
      human: true, isPlayer: false, speed: 40, axEstSm: 0, aeroX: 0, wake: 0,
      vLat: 1.5, yawRateCur: 0.2, head: 0.1, brakeStab: 1, rearUtil: 0,
      brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false,
      tread: 0, flatSpot: 0,
    };
  }
  const cBad = car();
  api.step(cBad, { ...baseCtx, dt: DT, driverDelta: NaN });
  for (const k of ["vLat", "yawRateCur", "head", "slipFront", "gripFront"]) {
    assert.ok(Number.isFinite(cBad[k]), `NaN driverDelta poisoned ${k}=${cBad[k]}`);
  }
  const cSkip = car();
  const before = { vLat: cSkip.vLat, yawRateCur: cSkip.yawRateCur, head: cSkip.head };
  api.step(cSkip, { ...baseCtx, dt: NaN, driverDelta: 0.05 });
  assert.equal(cSkip.vLat, before.vLat, "non-finite dt must skip the integrate");
  assert.equal(cSkip.yawRateCur, before.yawRateCur);
  assert.equal(cSkip.head, before.head);
  // A NaN c.speed (#11218 H2): clamp() passes NaN, so |speed| fed every slip and yaw term and stuck for good.
  const cNaN = car();
  cNaN.speed = NaN;
  for (let i = 0; i < 30; i++) api.step(cNaN, { ...baseCtx, dt: DT, driverDelta: 0.05 });
  for (const k of ["head", "vLat", "yawRateCur", "speed"]) {
    assert.ok(Number.isFinite(cNaN[k]), `NaN c.speed poisoned ${k}=${cNaN[k]}`);
  }
});

test('coach telemetry records the applied wake loss and assistance without changing forces', () => {
  const { PlayerForces, TyreModel, PhysicsConsts: P } = load();
  const api = PlayerForces.create({ PLAYER_GRIP: 1.15, FRONT_GRIP: .94, DRIFT: 0, YAW_INERTIA: .58, YAW_DAMP: 1 });
  const tyres = TyreModel.create({ raceTyreWear: 'off', store: { get: () => 'off', set() {} } });
  const ctx = { dt: DT, driverDelta: .05, assistDelta: .02, lineDelta: 0, onThrottle: true, throttleLvl: .5,
    gearMult: 1, deploy: 0, braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1,
    loadF: P.FRONT_WEIGHT, loadR: 1 - P.FRONT_WEIGHT, vertLoad: 0, af: (1 - P.FRONT_WEIGHT) * 3.2,
    ar: P.FRONT_WEIGHT * 3.2, sp: 1, steer: .2, weatherGrip: 1, aeroDf: 1, dirtyMul: .9,
    coastCut: 0, vTopNow: 72, tyres, tune: TUNE };
  const car = { human: true, isPlayer: false, speed: 40, axEstSm: 0, aeroX: 0, wake: .8,
    vLat: 0, yawRateCur: 0, head: 0, brakeStab: 1, rearUtil: 0, brakeBias: null, rollBalance: .5,
    lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0 };
  api.step(car, ctx);
  assert.equal(car._dirtyAirMul, .9); assert.equal(car._coachAssisted, true);
  const grip = car._aeroGrip;
  ctx.dirtyMul = 1; ctx.assistDelta = 0; api.step(car, ctx);
  assert.equal(car._dirtyAirMul, 1); assert.equal(car._coachAssisted, false);
  assert.ok(Math.abs(grip - (1 + P.DOWNFORCE * (40 / 72) ** 2) * .9) < 1e-12, 'telemetry is the multiplier actually used');
});


test("rear cue compares each axle to its own edge without changing any force integration", () => {
  function run(driverDelta, legacy, modsBraking = 1) {
    const { ctx, PlayerForces, PhysicsConsts: pc } = load(legacy), events = [];
    ctx.Input.rumble = (...args) => events.push(args);
    const car = { human: true, isPlayer: true, speed: 40, axEstSm: 0, aeroX: 0, wake: 0, vLat: 9.8, yawRateCur: 0, head: 0, brakeStab: 1, rearUtil: 0, brakeBias: .56, rollBalance: .5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0 };
    PlayerForces.create({ PLAYER_GRIP: 1.15, FRONT_GRIP: .94, DRIFT: 0, YAW_INERTIA: .58, YAW_DAMP: 1 }).step(car, {
      dt: DT, driverDelta, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1, deploy: 0, braking: false,
      surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1, modsBraking, loadF: pc.FRONT_WEIGHT, loadR: 1 - pc.FRONT_WEIGHT,
      vertLoad: 0, af: 3.2 * (1 - pc.FRONT_WEIGHT), ar: 3.2 * pc.FRONT_WEIGHT, sp: 1, steer: .5,
      // aeroDf scales only the DOWNFORCE term: 0.65 / DOWNFORCE keeps this counterexample's 0.65 aero load (#7922).
      weatherGrip: 1, aeroDf: 0.65 / pc.DOWNFORCE, dirtyMul: 1, coastCut: 0, vTopNow: 72, tune: TUNE, tyres: { gripMul: () => 1, axleSplit: () => ({ f: 1, r: 1 }) },
    });
    return { events: events.filter((e) => e[2] === "throttle"), force: [car.forceFront, car.forceRear, car.yawRateCur, car.vLat, car.head], car };
  }
  const old = run(.08, true), corrected = run(.08, false);
  assert.equal(old.events.length, 1, "counterexample exercised the old rear cue");
  assert.equal(corrected.events.length, 0, "front further beyond its own peak must not trigger the rear discriminator");
  assert.deepEqual(corrected.force, old.force, "feedback correction changes no force or yaw number");
  const rear = run(.16, false), oldRear = run(.16, true);
  assert.equal(rear.events.length, 1, "genuine rear-dominant state retains the cue");
  assert.deepEqual(rear.events, oldRear.events);
  assert.deepEqual(rear.force, oldRear.force);
  assert.equal(corrected.car._cueConditionGrip, 1, "read-only capacity telemetry is neutral in dry fresh conditions");
  const weakBrakes = run(.16, false, .5);
  assert.equal(weakBrakes.car._cueBraking, .5);
  assert.deepEqual(weakBrakes.force, rear.force, "advisory braking-capacity field cannot feed forces");
});

test("frontUtil is normalised by CURVE_PEAK_X_F, not π/2 (M42)", () => {
  // After #1266 the front peaks at CURVE_PEAK_X_F (~0.83·π/2). Normalising by
  // CURVE_PEAK_X left frontUtil ≈ 0.83 at the true peak (BUGS M42).
  const { PlayerForces, TyreModel, PhysicsConsts } = load();
  const api = PlayerForces.create({
    PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1,
  });
  const tyres = TyreModel.create({
    get raceTyreWear() { return "off"; },
    store: { get: () => "off", set: () => {} },
  });
  const L = 3.2, FRONT_WEIGHT = PhysicsConsts.FRONT_WEIGHT;
  const ar = FRONT_WEIGHT * L, af = L - ar;
  const c = {
    human: true, isPlayer: false, speed: 40, axEstSm: 0, aeroX: 0, wake: 0,
    vLat: 0, yawRateCur: 0, head: 0, brakeStab: 1, rearUtil: 0,
    brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false,
    tread: 0, flatSpot: 0,
  };
  api.step(c, {
    dt: DT, driverDelta: 0.2, assistDelta: 0, lineDelta: 0,
    onThrottle: false, throttleLvl: 0, gearMult: 1, deploy: 0, braking: false,
    surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1,
    loadF: FRONT_WEIGHT, loadR: 1 - FRONT_WEIGHT, vertLoad: 0, af, ar, sp: 1, steer: 1,
    weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0, vTopNow: 72, tyres, tune: TUNE,
  });
  const sat = Math.abs(PhysicsConsts.CS_FRONT * c.slipFront) / Math.max(c.gripFront, 1e-3);
  const byPeak = sat / TyreModel.CURVE_PEAK_X_F;
  const byPi = sat / (Math.PI / 2);
  assert.ok(sat > 0.05, `fixture must produce measurable front slip (sat=${sat})`);
  assert.ok(Math.abs(c.frontUtil - byPeak) < 1e-9,
    `frontUtil must be sat/CURVE_PEAK_X_F (${byPeak}), got ${c.frontUtil}`);
  assert.ok(Math.abs(c.frontUtil - byPi) > 0.01,
    `frontUtil must not still be sat/(π/2) (${byPi})`);
  // Scaling: at the true front peak, util is 1.0; π/2-norm would read ~0.83.
  assert.ok(Math.abs(byPeak / byPi - (Math.PI / 2) / TyreModel.CURVE_PEAK_X_F) < 1e-9);
});

// A releasing locked front still spends its grip on longitudinal slip. The
// low-speed integrator must use that same combined-slip budget in every substep.
test("WheelState front-slip grip loss reaches yaw below the substep boundary", () => {
  const { ctx, PlayerForces, TyreModel, PhysicsConsts } = load();
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/wheel-state.js"), "utf8"), ctx, { filename: absSrc("js/physics/wheel-state.js") });
  vm.runInContext("WheelState.setEnabled(true)", ctx);
  const api = PlayerForces.create({
    PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1,
  });
  const tyres = TyreModel.create({
    raceTyreWear: "off", store: { get: () => "off", set: () => {} },
  });
  const loadF = PhysicsConsts.FRONT_WEIGHT, ar = 3.2 * loadF, af = 3.2 - ar;
  const opts = {
    dt: DT, driverDelta: 0.34, assistDelta: 0, lineDelta: 0,
    onThrottle: false, throttleLvl: 0, gearMult: 1, deploy: 0, braking: false,
    surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1,
    loadF, loadR: 1 - loadF, vertLoad: 0, af, ar, sp: 1, steer: 1,
    weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0, vTopNow: 72, tyres, tune: TUNE,
  };
  function step(speed, locked) {
    const c = {
      human: true, isPlayer: false, speed, axEstSm: 0, aeroX: 0, wake: 0,
      vLat: 0, yawRateCur: 0, head: 0, brakeStab: 1, rearUtil: 0,
      brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false,
      tread: 0, flatSpot: 0, vwF: locked ? 0 : speed,
      kappaF: locked ? -1 : 0, vwR: speed, kappaR: 0,
    };
    api.step(c, opts);
    return c;
  }
  for (const speed of [3, 4, 6, 8, 10]) {
    const free = step(speed, false), locked = step(speed, true);
    const forceRatio = locked.forceFront / free.forceFront;
    const yawRatio = locked.yawRateCur / free.yawRateCur;
    assert.ok(locked.kappaF < -0.5, `front still slipping at ${speed} m/s`);
    assert.ok(forceRatio < 0.5, `slip must reduce the front force at ${speed} m/s`);
    // Initial rear slip and yaw are zero, so the front supplies the first yaw
    // impulse. Substeps may change its slip slightly; they cannot restore most
    // of the force that WheelState removed (before: yawRatio .65 at 4 m/s).
    assert.ok(yawRatio <= forceRatio * 1.1,
      `${speed} m/s: yaw retains ${yawRatio}, front force retains ${forceRatio}`);
  }
});

test("#5022: the road-follow ease bites on into-corner over-rotation, never on countersteer", () => {
  const { PlayerForces } = load();
  const ease = PlayerForces.create({}).assistYawEase;
  const v = 60, k = 0.01, rNeed = v * k;   // +k = LEFT; a left turn yaws the nose LEFT (r < 0)
  assert.ok(ease(-1.5 * rNeed, rNeed) < 1, "left corner, over-rotating left: eased");
  assert.ok(ease(1.5 * rNeed, -rNeed) < 1, "right corner, over-rotating right: eased");
  assert.equal(ease(-1.5 * rNeed, rNeed), ease(1.5 * rNeed, -rNeed), "mirror-symmetric");
  assert.equal(ease(1.5 * rNeed, rNeed), 1, "yawing against the corner (countersteer): full assist");
  assert.equal(ease(-rNeed, rNeed), 1, "steady state: full assist");
  assert.equal(ease(0.3, 0), 1, "straight");
  assert.equal(ease(-10 * rNeed, rNeed), 0.3, "floor");
});

// #7399 row 13: aeroGrip / damage load divided by an unfloored vTopNow and the pedal bill by an
// unfloored longBudget (LONG_GRIP · weatherGrip). Unreachable today; the floor keeps step finite.
test("step stays finite at vTopNow 0 and weatherGrip 0 (floored divisors)", () => {
  const { PlayerForces, TyreModel, PhysicsConsts } = load();
  const L = 3.2, FW = PhysicsConsts.FRONT_WEIGHT, ar = FW * L, af = L - ar;
  // speed 0 with vTopNow 0 is the 0/0 the vTopSafe floor exists for; (40/0)² is Infinity, which min(1, ·) hides.
  for (const [vTopNow, weatherGrip, speed] of [[0, 1, 0], [0, 1, 40], [72, 0, 40]]) {
    const api = PlayerForces.create({ PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1.0 });
    const tyres = TyreModel.create({ get raceTyreWear() { return "off"; }, store: { get: () => "off", set: () => {} } });
    const c = {
      human: true, isPlayer: false, speed, axEstSm: -30, aeroX: 0, wake: 0,
      vLat: 0, yawRateCur: 0, head: 0, brakeStab: 1, rearUtil: 0,
      brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0,
    };
    api.step(c, {
      dt: DT, driverDelta: 0.05, assistDelta: 0, lineDelta: 0,
      onThrottle: false, throttleLvl: 0, gearMult: 1, deploy: 0, braking: true,
      surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1, loadF: FW, loadR: 1 - FW,
      vertLoad: 0, af, ar, sp: 1, steer: 0.2, weatherGrip, aeroDf: 1, dirtyMul: 1, coastCut: 0,
      vTopNow, tyres, tune: TUNE,
    });
    for (const k of ["axFrac", "axFracF", "axFracR", "gripFront", "gripRear", "forceFront",
      "forceRear", "lateralAccel", "yawRateCur", "vLat", "head"]) {
      assert.ok(Number.isFinite(c[k]), `vTopNow=${vTopNow} weatherGrip=${weatherGrip} speed=${speed}: ${k} = ${c[k]}`);
    }
  }
});

test("lock-up rumble reads the FINAL lock: κ with WheelState on, the heuristic off (#10141)", () => {
  function run(wheelOn, axEstSm) {
    const { ctx, PlayerForces, TyreModel, PhysicsConsts: pc } = load(), events = [];
    ctx.Input.rumble = (...args) => events.push(args);
    // Stub WheelState: a κ lock (0.8) that the legacy afF heuristic cannot see.
    ctx.WheelState = {
      enabled: () => wheelOn,
      stepPlayer: (c) => { c.wheelLock = 0.8; return { latScaleF: 1, latScaleR: 1, shortfall: 0 }; },
    };
    const car = { human: true, isPlayer: true, speed: 40, axEstSm, aeroX: 0, wake: 0, vLat: 0, yawRateCur: 0, head: 0,
      brakeStab: 1, rearUtil: 0, brakeBias: null, rollBalance: .5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0 };
    const tyres = TyreModel.create({ raceTyreWear: "off", store: { get: () => "off", set() {} } });
    PlayerForces.create({}).step(car, {
      dt: DT, driverDelta: 0, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1, deploy: 0,
      braking: true, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1, loadF: pc.FRONT_WEIGHT,
      loadR: 1 - pc.FRONT_WEIGHT, vertLoad: 0, af: 3.2 * (1 - pc.FRONT_WEIGHT), ar: 3.2 * pc.FRONT_WEIGHT, sp: 1,
      steer: 0, weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0, vTopNow: 72, tyres, tune: TUNE,
    });
    return { brake: events.filter((e) => e[2] === "brake"), car };
  }
  // afF = 0 (no deceleration yet): the heuristic is below onset either way.
  const on = run(true, 0);
  assert.equal(on.car.wheelLock, 0.8);
  assert.equal(on.brake.length, 1, "a κ lock below the heuristic's onset must rumble");
  assert.ok(Math.abs(on.brake[0][0] - (0.25 + 0.8 * 0.45)) < 1e-12, "strength from the κ lock");
  const off = run(false, 0);
  assert.equal(off.car.wheelLock, 0);
  assert.equal(off.brake.length, 0, "legacy: no lock, no rumble");
  // Legacy heavy stop: the heuristic lock still rumbles with WheelState off.
  const heavy = run(false, -60);
  assert.ok(heavy.car.wheelLock > 0.25, `heuristic lock engaged, got ${heavy.car.wheelLock}`);
  assert.equal(heavy.brake.length, 1);
  assert.ok(Math.abs(heavy.brake[0][0] - (0.25 + heavy.car.wheelLock * 0.45)) < 1e-12);
});

test("module bag is { create, tyreSat, wakeAeroGrip, wakeGripRatio } (#11600, #12417, #12434)", () => {
  const { PlayerForces } = load();
  assert.deepEqual(Object.keys(PlayerForces).sort(), ["create", "tyreSat", "wakeAeroGrip", "wakeGripRatio"]);
});

test("every ctx.<name> read in player-forces.js is documented in step()'s ctx comment (#11600)", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/physics/player-forces.js"), "utf8");
  const lines = src.split("\n");
  const start = lines.findIndex((l) => /^\s*\/\/ ctx \(all required unless noted\):/.test(l));
  assert.ok(start >= 0, "ctx contract comment found");
  let end = start + 1;
  while (end < lines.length && /^\s*\/\//.test(lines[end])) end++;
  const doc = lines.slice(start + 1, end).join("\n");
  const code = lines.filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l) => l.replace(/\/\/.*$/, "")).join("\n");
  const reads = [...new Set([...code.matchAll(/\bctx\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]))];
  assert.ok(reads.length > 20, `scan found ${reads.length} ctx reads`);
  const missing = reads.filter((n) => !new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\b`).test(doc));
  assert.deepEqual(missing, [], "add these to the ctx comment above step()");
});

// #12417 M1: the dirty-air wake came off the WHOLE grip term ((1 + DF·aeroDf·q)·dirtyMul), so CFD wake with
// X-mode flaps open fell below a no-downforce car. It now comes off the aero term only: aeroGrip >= 1 for every
// dirtyMul in [0, 1] and aeroDf in [0.22, 1], and Z-mode keeps the old value (the wake's size is unchanged).
test("wake costs aero grip only: aeroGrip >= 1 over dirtyMul [0,1] x aeroDf [0.22,1]; Z-mode unchanged", () => {
  const { PlayerForces, PhysicsConsts } = load();
  const DF = PhysicsConsts.DOWNFORCE, f = PlayerForces.wakeAeroGrip;
  assert.equal(typeof f, "function");
  for (let q = 0; q <= 1.0001; q += 0.05) {
    const aeroZ = DF * Math.min(1, q);
    for (let m = 0; m <= 1.0001; m += 0.01) {
      const dirtyMul = Math.min(1, m);
      for (let a = 0.22; a <= 1.0001; a += 0.02) {
        const aeroDf = Math.min(1, a), g = f(aeroZ, aeroDf, dirtyMul);
        assert.ok(g >= 1, `aeroGrip ${g} < 1 at q=${q} dirtyMul=${dirtyMul} aeroDf=${aeroDf}`);
        assert.ok(g <= 1 + aeroZ * aeroDf + 1e-12, "the wake never adds grip");
      }
    }
  }
  // Every wake the model can produce (DirtyAir.mul, any level/exposure/speed): Z-mode equals the old form.
  const D = PhysicsConsts.DirtyAir, vTop = 72;
  for (const mode of ["classic", "cfd"]) {
    for (const wake of [0.25, 0.5, 1]) {
      for (const v of [20, 45, 72]) {
        const dirtyMul = D.mul(wake, v, mode, DF, vTop), aeroZ = DF * Math.min(1, (v / vTop) ** 2);
        assert.ok(Math.abs(f(aeroZ, 1, dirtyMul) - (1 + aeroZ) * dirtyMul) < 1e-12, `Z-mode ${mode} w=${wake} v=${v}`);
      }
    }
  }
  // The reported case: CFD, full exposure, top speed, X-mode (aeroDf 0.22) was ~0.80 — now above 1.
  const cfd = D.mul(1, vTop, "cfd", DF, vTop);
  assert.ok((1 + DF * 0.22) * cfd < 1, "fail-before: the old form was below a no-downforce car");
  assert.ok(f(DF, 0.22, cfd) > 1);
  // Edges: a NaN wake reads as clear air (no NaN grip); a mul above 1 never adds grip.
  assert.equal(f(DF, 1, NaN), 1 + DF);
  assert.equal(f(DF, 0.22, 1.2), 1 + DF * 0.22);
  assert.equal(f(0, 1, 0.5), 1);
});

test("step: CFD wake in X-mode leaves c._aeroGrip >= 1 and still records c._dirtyAirMul", () => {
  const { PlayerForces, TyreModel, PhysicsConsts } = load();
  const api = PlayerForces.create({});
  const tyres = TyreModel.create({ get raceTyreWear() { return "off"; }, store: { get: () => "off", set: () => {} } });
  const L = 3.2, FW = PhysicsConsts.FRONT_WEIGHT, ar = FW * L, af = L - ar;
  const dirtyMul = PhysicsConsts.DirtyAir.mul(1, 72, "cfd", PhysicsConsts.DOWNFORCE, 72);
  const c = {
    human: true, isPlayer: false, speed: 72, axEstSm: 0, aeroX: 1, wake: 1,
    vLat: 0, yawRateCur: 0, head: 0, brakeStab: 1, rearUtil: 0,
    brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0,
  };
  api.step(c, {
    dt: DT, driverDelta: 0.02, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1,
    deploy: 0, braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1,
    loadF: FW, loadR: 1 - FW, vertLoad: 0, af, ar, sp: 1, steer: 0.1,
    weatherGrip: 1, aeroDf: 0.22, dirtyMul, coastCut: 0, vTopNow: 72, tyres, tune: TUNE,
  });
  assert.ok(c._aeroGrip >= 1, `_aeroGrip ${c._aeroGrip}`);
  assert.equal(c._dirtyAirMul, dirtyMul, "coach evidence keeps the applied wake multiplier");
});

// #12434: the LEARN drills' "grip lost" is 1 − wakeGripRatio. It is the grip step() actually kept, wakeAeroGrip over
// the clear-air grip from the same inputs, in X-mode and Z-mode; raw 1 − _dirtyAirMul is right only in Z-mode.
test("wakeGripRatio is wakeAeroGrip / clearGrip of what step() applied, X-mode and Z-mode (#12434)", () => {
  const { PlayerForces, TyreModel, PhysicsConsts } = load();
  const api = PlayerForces.create({});
  const tyres = TyreModel.create({ get raceTyreWear() { return "off"; }, store: { get: () => "off", set: () => {} } });
  const L = 3.2, FW = PhysicsConsts.FRONT_WEIGHT, ar = FW * L, af = L - ar, DF = PhysicsConsts.DOWNFORCE, VT = 70;
  const seen = { x: 0, z: 0 };
  for (const mode of ["classic", "cfd"]) for (const wake of [0, 0.4, 1]) for (const speed of [15, 45, 70, 80]) for (const aeroDf of [0.22, 0.6, 1]) {
    const dirtyMul = PhysicsConsts.DirtyAir.mul(wake, speed, mode, DF, VT);
    const c = {
      human: true, isPlayer: false, speed, axEstSm: 0, aeroX: aeroDf < 1 ? 1 : 0, wake,
      vLat: 0, yawRateCur: 0, head: 0, brakeStab: 1, rearUtil: 0,
      brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0,
    };
    api.step(c, {
      dt: DT, driverDelta: 0.02, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1,
      deploy: 0, braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1,
      loadF: FW, loadR: 1 - FW, vertLoad: 0, af, ar, sp: 1, steer: 0.1,
      weatherGrip: 1, aeroDf, dirtyMul, coastCut: 0, vTopNow: VT, tyres, tune: TUNE,
    });
    // The readout's formula at whatever speed the car has (step() integrates c.speed after it applies the grip)...
    const zNow = DF * Math.min(1, (Math.abs(c.speed) / VT) ** 2);
    assert.ok(Object.is(PlayerForces.wakeGripRatio(c, VT, aeroDf), PlayerForces.wakeAeroGrip(zNow, aeroDf, dirtyMul) / (1 + zNow * aeroDf)), "1 − loss = wakeAeroGrip / clearGrip");
    // ...and at the speed step() applied it, exactly the grip it kept: c._aeroGrip over the clear-air aero grip.
    const aeroZ = DF * Math.min(1, (speed / VT) ** 2), clearGrip = 1 + aeroZ * aeroDf;
    const r = PlayerForces.wakeGripRatio({ _dirtyAirMul: c._dirtyAirMul, speed }, VT, aeroDf);
    assert.ok(Math.abs(r - c._aeroGrip / clearGrip) < 1e-12, `${mode} w=${wake} v=${speed} df=${aeroDf}: ${r} vs ${c._aeroGrip / clearGrip}`);
    if (aeroDf === 1) {
      assert.ok(Math.abs(r - dirtyMul) < 1e-12, "Z-mode: the raw multiplier was already exact");
      if (dirtyMul < 1) seen.z++;
    } else if (dirtyMul < 1) {
      assert.ok(r > dirtyMul, `X-mode: the raw 1 − ${dirtyMul} overstated the loss (kept ${r})`);
      seen.x++;
    }
  }
  assert.ok(seen.x > 10 && seen.z > 5, `wakes swept: X ${seen.x}, Z ${seen.z}`);
  assert.equal(PlayerForces.wakeGripRatio({ speed: 50 }, VT, 1), 1, "no wake value yet: nothing lost");
  assert.equal(PlayerForces.wakeGripRatio({ _dirtyAirMul: 0.8, speed: 50 }, NaN, NaN), 1, "a NaN input reads as nothing lost");
});

test("the understeer haptic is silent while paused and speaks otherwise (#16221)", () => {
  function run(paused) {
    const { ctx, PlayerForces, TyreModel, PhysicsConsts: pc } = load(), events = [];
    ctx.Input.rumble = (...a) => events.push(["rumble", ...a]); ctx.Input.vibrate = (...a) => events.push(["vibrate", ...a]);
    const tyres = TyreModel.create({ raceTyreWear: "off", store: { get: () => "off", set() {} } });
    const api = PlayerForces.create({ paused });
    const car = { human: true, isPlayer: true, speed: 40, axEstSm: 0, aeroX: 0, wake: 0, vLat: 0, yawRateCur: 0, head: 0,
      brakeStab: 1, rearUtil: 0, brakeBias: null, rollBalance: .5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0 };
    for (let i = 0; i < 4; i++) api.step(car, {
      dt: DT, driverDelta: 0.5, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1, deploy: 0,
      braking: false, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1, loadF: pc.FRONT_WEIGHT,
      loadR: 1 - pc.FRONT_WEIGHT, vertLoad: 0, af: 3.2 * (1 - pc.FRONT_WEIGHT), ar: 3.2 * pc.FRONT_WEIGHT, sp: 1,
      steer: 1, weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0, vTopNow: 72, tyres, tune: TUNE,
    });
    return { events, dwell: car.uslipDwell };
  }
  const live = run(false), held = run(true);
  assert.ok(live.events.some((e) => e[0] === "vibrate") && live.events.some((e) => e[0] === "rumble"), "the slide is felt");
  assert.ok(held.dwell >= 2, "anti-vacuity: the paused car is past the cue's onset");
  assert.deepEqual(held.events, []);
});
