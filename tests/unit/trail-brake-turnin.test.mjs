/* trail-brake-turnin.test.mjs — capacity-scaled brake ellipse + yaw damp.
 *
 * Kits with mods.braking > 1 (the shipped Mercedes) used to bill absolute
 * deceleration against fixed LONG_GRIP / BRAKE in player-forces.js, so a full
 * pedal stamped ~0.98 of the front circle and saturated brakeYawDamp at 2.4×.
 * Measured: turn-in at 55 m/s / lock 0.75 gave yaw 1.037 coasting vs −0.224
 * braking on shipped (#1474). The fix scales the PEDAL bill and (when the
 * pedal is in) the yaw-damp denominator by max(1, mods.braking); pin /
 * coast / lift-off stay bit-identical.
 *
 * Targets (player-dyn bench):
 *   - braked turn-in yaw ≥ 0.6 × coasting (pin, shipped, big-brake kit)
 *   - mid-corner brake stamp: rear slip ≤ 8° and yaw mean rise ≤ 15% on
 *     EVERY seat (pin, shipped, big-brake kit)
 *
 * THE BIG-BRAKE KIT (#6572, Bryce's decision A, 2026-11-25). Since factory
 * parts race at ×1.0 (Parts.playerMods, PHYSICS.md §Parts parity) the shipped
 * car no longer carries mods.braking > 1 — it sits in the pin's regime, and
 * its mid-corner snap is the #1266 class filed as a tune-physics follow-up.
 * The capacity fix is still pinned on a kit that does: MY TEAM (no works
 * build, so playerMods is raw getMods) on the Mercedes works sheet, which
 * resolves to the universal equivalents (braking ≈ 1.49).
 *
 * THE ×1.0 SNAP (#6573). The capacity scale is a no-op at mods.braking ≤ 1,
 * so the pin and the ×1.0 shipped car kept the #1266 front-peak snap: braking
 * mid-corner, rear 14.5° / 18.2° and yaw +16 % / +29 %. The brake
 * over-rotation damp in player-forces.js (an extra yaw damp while the pedal is
 * in and |αR| > |αF|) holds them at 7.4° / 7.5° and −4 % (player-dyn, Monza,
 * PACE notch 11) — the pin's relative gate (rear < 2.6×, yaw < 1.25×) is now
 * the absolute one. A braked turn-in keeps |αR| ≤ |αF|, so trail-brake
 * rotation is untouched (pin 0.933 vs 0.912 coasting, as before).
 *
 * Run: node --test tests/unit/trail-brake-turnin.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { measure } from "../../tools/check/player-dyn.mjs";
import { ROOT } from "../helpers/root.mjs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource } from "../helpers/game-source.mjs";


const require = createRequire(import.meta.url);
const { neutralMods } = require("./neutral-mods-vm.cjs");
const { createGame } = require("../../tools/lib/game-vm.cjs");


let gPin = null, gShip = null, gKit = null, mPin = null, mShip = null, mKit = null;
before(async () => {
  gPin = await createGame({ track: "monza", seat: "pin", storage: { difficulty: "normal", autoThrottle: false, pace: 11 } });
  await gPin.race("monza", "day", "dry");
  {
    // The pin is the NEUTRAL ×1 car (statMult only) — the works McLaren before #6705's grip reserve, so every
    // pin anchor below is the car it was measured on. The reserve itself is the shipped seat's.
    gPin.G.player.mods = neutralMods(gPin);
  }
  mPin = measure(gPin, 0);
  gShip = await createGame({ track: "monza", seat: "shipped", storage: { difficulty: "normal", autoThrottle: false, pace: 11 } });
  await gShip.race("monza", "day", "dry");
  mShip = measure(gShip, 0);
  const S = gShip.sandbox, custom = S.Teams.LIST.findIndex((t) => t.id === "custom");
  gKit = await createGame({ track: "monza", seat: "pin", storage: { difficulty: "normal", autoThrottle: false, pace: 11,
    team: custom, driver: 0, "parts.custom": { ...S.Parts.FACTORY_PRESETS.mercedes } } });
  await gKit.race("monza", "day", "dry");
  assert.equal(gKit.G.player.team.id, "custom");
  assert.ok(gKit.G.player.mods.braking > 1.3, `big-brake kit braking ${gKit.G.player.mods.braking}`);
  mKit = measure(gKit, 0);
});
after(() => {
  if (gPin) gPin.close();
  if (gShip) gShip.close();
  if (gKit) gKit.close();
});

test("source: pedal and yaw damp key off brakeScale / yawBrakeCap, not bare BRAKE", () => {
  const forces = fs.readFileSync(path.join(ROOT, "js/physics/player-forces.js"), "utf8");
  assert.ok(/brakeScale\s*=\s*Math\.max\(\s*1\s*,/.test(forces), "brakeScale = max(1, mods.braking)");
  assert.ok(/longBudget\s*\*\s*brakeScale/.test(forces), "pedal divides by longBudget * brakeScale");
  assert.ok(/yawBrakeCap\s*=\s*BRAKE\s*\*\s*\(ctx\.classBraking > 0 \? ctx\.classBraking : 1\)\s*\*\s*\(1\s*\+\s*\(brakeScale\s*-\s*1\)\s*\*\s*brakeMix\)/.test(forces),
    "yawBrakeCap blends to BRAKE*classBraking*brakeScale only while the pedal is in");
  assert.ok(/clamp\(\s*decel\s*\/\s*yawBrakeCap/.test(forces), "brakeYawDamp uses yawBrakeCap");
  assert.ok(!/clamp\(\s*-\(c\.axEstSm\s*\?\?\s*0\)\s*\/\s*BRAKE/.test(forces),
    "no bare axEstSm / BRAKE yaw-damp (the saturating form)");
  // #1497 low-speed substep must stay intact.
  assert.ok(/LOW_YAW_V\s*=\s*8/.test(forces), "LOW_YAW_V = 8 intact");
  assert.ok(/LOW_YAW_SUBS\s*=\s*4/.test(forces), "LOW_YAW_SUBS = 4 intact");
});

function assertTurnIn(m, seat) {
  const co = m.turnIn_coast.yaw, br = m.turnIn_brake.yaw;
  assert.ok(co > 0, `${seat} coasting turn-in yaw must be positive (${co})`);
  assert.ok(br >= co * 0.6, `${seat} braked turn-in yaw ${br} < 0.6× coasting ${co}`);
  assert.ok(m.turnIn_brake.axFracF > 0.3 && m.turnIn_brake.axFracF < 0.9,
    `${seat} full pedal must not empty the front circle (axFracF=${m.turnIn_brake.axFracF})`);
}

function assertMidCorner(m, seat, { absRear = true } = {}) {
  const co = m.midCorner_coast, br = m.midCorner_brake;
  const rise = br.yawMean / Math.max(co.yawMean, 1e-9) - 1;
  assert.ok(rise <= 0.15, `${seat} mid-corner yaw rise ${(rise * 100).toFixed(1)}% > 15% (${br.yawMean} vs ${co.yawMean})`);
  if (absRear) {
    assert.ok(br.aRmax <= 8, `${seat} mid-corner rear slip ${br.aRmax}° > 8°`);
  }
}

test("pin seat: braked turn-in ≥ 0.6× coast; still rotates more than coasting", () => {
  assertTurnIn(mPin, "pin");
  // #8151 (DOWNFORCE 1.3) dropped this bench point (55 m/s, lock 0.75) to 0.965; #8153 restored it (1.049)
  // by moving the brake over-rotation damp's onset to 0.35° of αR − αF (js/physics/player-forces.js).
  assert.ok(mPin.turnIn_brake.yaw > mPin.turnIn_coast.yaw * 1.02,
    `pin trail-brake must out-rotate a coast (${mPin.turnIn_brake.yaw} vs ${mPin.turnIn_coast.yaw}; #8153)`);
});

test("shipped seat: braked turn-in ≥ 0.6× coast (was −0.224 vs 1.037)", () => {
  assertTurnIn(mShip, "shipped");
  assert.ok(mShip.turnIn_brake.yaw > 0.5, `shipped braked yaw must be clearly positive (${mShip.turnIn_brake.yaw})`);
});

test("big-brake kit: braked turn-in ≥ 0.6× coast", () => {
  assertTurnIn(mKit, "big-brake kit");
});

test("big-brake kit mid-corner brake stamp: rear ≤ 8°, yaw rise ≤ 15%", () => {
  assertMidCorner(mKit, "big-brake kit", { absRear: true });
});

test("pin (×1.0 works seat) mid-corner brake stamp: rear ≤ 8°, yaw rise ≤ 15% (#6573; was 14.5°, +16%)", () => {
  assertMidCorner(mPin, "pin", { absRear: true });
});

test("shipped seat mid-corner brake stamp: rear ≤ 8°, yaw rise ≤ 15% (#6573; was 18.2°, +29%)", () => {
  assertMidCorner(mShip, "shipped", { absRear: true });
});

test("step-steer and skidpad magnitudes barely move on any seat", () => {
  // Anchors from the pre-fix tip (player-dyn --json, monza FRAC 0), at PACE notch 11: every seat seeds it,
  // since #5977 moved the shipped default to 17 (the ground-speed scale, not the driving model).
  // #6572 (factory parts at ×1.0, Bryce's decision A) moved the SHIPPED car on purpose: skidpad 5.35 → 3.35 g,
  // step-steer 0.447 → 0.433. The big-brake kit carries the old shipped magnitudes (0.447, 5.29 g).
  // #6705 (Bryce's pick B, a half grip reserve on the works car) moved it back up: shipped skidpad 3.35 → 4.60 g.
  assert.ok(Math.abs(mPin.stepSteer.final - 0.435) < 0.02, `pin stepSteer ${mPin.stepSteer.final}`);
  assert.ok(Math.abs(mShip.stepSteer.final - 0.433) < 0.02, `shipped stepSteer ${mShip.stepSteer.final}`);
  assert.ok(Math.abs(mKit.stepSteer.final - 0.447) < 0.02, `big-brake kit stepSteer ${mKit.stepSteer.final}`);
  const skPin = mPin.skidpad.find((r) => r.v === 60 && r.steer === 0.8);
  const skShip = mShip.skidpad.find((r) => r.v === 60 && r.steer === 0.8);
  // #8151 (Bryce's pick A, DOWNFORCE 0.65 -> 1.3) moved every seat's 60 m/s skidpad on purpose:
  // pin 3.46 -> 4.25 g, shipped 4.60 -> 5.24 g, big-brake kit 5.29 -> 5.57 g (measured; step-steer unmoved).
  assert.ok(Math.abs(skPin.ay_g - 4.25) < 0.08, `pin skidpad ${skPin.ay_g}`);
  const skKit = mKit.skidpad.find((r) => r.v === 60 && r.steer === 0.8);
  assert.ok(Math.abs(skShip.ay_g - 5.24) < 0.08, `shipped skidpad ${skShip.ay_g}`);
  assert.ok(Math.abs(skKit.ay_g - 5.57) < 0.08, `big-brake kit skidpad ${skKit.ay_g}`);
});

/* THE CLASS BRAKING FACTOR — the brake yaw damp honours the class braking factor (#13058, hunt #13032 E3).
 *
 * brakeFade (js/game.js) normalises the smoothed decel by BRAKE × S.classDrive.braking, but player-forces.js billed
 * brakeYawDamp against bare BRAKE, so a GT full pedal (.63 of BRAKE) topped out near 1 + 1.4·0.63 against F1's 2.4:
 * the heavier classes rotated more under braking. Pins:
 *   - FORMULA. The shipped classBraking / yawBrakeCap / brakeYawDamp lines, evaluated in a VM, give the same
 *     full-pedal damp for F1, F2, F3 and GT at a matched decel fraction.
 *   - WIRING. game.js reads S.classDrive.braking once, into brakeFade and pf.classBraking; the pooled ctx defaults it.
 *   - F1 BIT-IDENTICAL. A whole PlayerForces.step with classBraking 1 equals one with it absent; GT's differs.
 *
 */

const FORCES = fs.readFileSync(path.join(ROOT, "js/physics/player-forces.js"), "utf8");
const GAME = gameSource();
const CLASSES = { F1: 1, F2: 0.89, F3: 0.74, GT: 0.63 };   // the class braking factors named in #13058
const TUNE = { PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1.0, STEER_EXPO: 2.4 };
const DT = 1 / 60;

function line(re, what) {
  const m = FORCES.match(re);
  assert.ok(m, `player-forces.js: ${what} line not found`);
  return m[0];
}

// The three shipped lines as one function of (ctx, decel, brakeMix, brakeScale, coastYaw, BRAKE).
function dampFn() {
  const src = [
    line(/const yawBrakeCap = [^\n]*;/, "yawBrakeCap"),
    line(/const brakeYawDamp = [^\n]*;/, "brakeYawDamp"),
  ].join("\n");
  const ctxVm = vm.createContext({ Math, Number, clamp: (v, a, b) => Math.min(b, Math.max(a, v)) });
  return vm.runInContext(`(function (ctx, decel, brakeMix, brakeScale, coastYaw, BRAKE) {\n${src}\nreturn brakeYawDamp; })`, ctxVm, { filename: absSrc("js/physics/player-forces.js") });
}

test("formula: full-pedal brakeYawDamp is equal across F1/F2/F3/GT at a matched decel fraction", () => {
  const damp = dampFn(), BRAKE = 30;
  for (const frac of [1, 0.6, 0.3]) {
    const want = 1 + 1.4 * frac;
    for (const [cls, k] of Object.entries(CLASSES)) {
      const got = damp({ classBraking: k }, BRAKE * k * frac, 1, 1, 0, BRAKE);
      assert.ok(Math.abs(got - want) < 1e-12, `${cls} at decel fraction ${frac}: brakeYawDamp ${got}, want ${want}`);
    }
  }
  // Fail-before shape: a GT full pedal billed against bare BRAKE reaches only 1 + 1.4·0.63.
  assert.ok(Math.abs(damp({ classBraking: 0.63 }, BRAKE * 0.63, 1, 1, 0, BRAKE) - 2.4) < 1e-12, "GT reaches 2.4×");
});

test("formula: classBraking absent, non-finite or ≤ 0 reads as 1 (F1)", () => {
  const damp = dampFn(), BRAKE = 30, ref = damp({ classBraking: 1 }, 20, 0.7, 1.1, 0.05, BRAKE);
  for (const ctx of [{}, { classBraking: NaN }, { classBraking: 0 }, { classBraking: -1 }, { classBraking: undefined }]) {
    assert.equal(damp(ctx, 20, 0.7, 1.1, 0.05, BRAKE), ref, `ctx ${JSON.stringify(ctx)}`);
  }
});

test("wiring: game.js reads the class braking factor once, for brakeFade and pf.classBraking", () => {
  assert.ok(/const classBraking = S\.classDrive\?\.braking \?\? 1, brakeFade = [^\n]*\/ \(BRAKE \* classBraking\)/.test(GAME),
    "brakeFade divides by BRAKE * classBraking");
  assert.ok(/pf\.classBraking = classBraking;/.test(GAME), "pf.classBraking takes the same local");
  assert.ok(/const _pfCtx = \{[^}]*classBraking: 1,/.test(GAME), "the pooled ctx defaults classBraking to 1");
  assert.ok(!/BRAKE \* \(S\.classDrive\?\.braking \?\? 1\)\), 0, 1\)/.test(GAME), "no second inline factor in brakeFade");
});

function loadForces() {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, isNaN, isFinite, console });
  ctx.window = ctx;
  seedLog(ctx);
  ctx.SetupTune = { BB_REF: 0.56, bbScales: () => ({ f: 1, r: 1 }), axleGrip: () => ({ f: 1, r: 1 }) };
  ctx.DebrisWorld = { active: () => false, marbleGrip: () => 1, tyreMarble: () => {} };
  ctx.Input = { vibrate: () => {}, rumble: () => {} };
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/physics/vehicle.js", "js/physics/player-forces.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return { PlayerForces: vm.runInContext("PlayerForces", ctx), TyreModel: vm.runInContext("TyreModel", ctx), PC: vm.runInContext("PhysicsConsts", ctx) };
}

test("step: F1 (classBraking 1) is bit-identical to the ctx without it; GT damps harder", () => {
  const { PlayerForces, TyreModel, PC } = loadForces();
  const api = PlayerForces.create({ PLAYER_GRIP: 1.15, FRONT_GRIP: 0.94, DRIFT: 0, YAW_INERTIA: 0.58, YAW_DAMP: 1.0 });
  const tyres = TyreModel.create({ get raceTyreWear() { return "off"; }, store: { get: () => "off", set: () => {} } });
  const L = 3.2, ar = PC.FRONT_WEIGHT * L, af = L - ar;
  const run = (extra, decel) => {
    const c = { human: true, isPlayer: false, speed: 45, axEstSm: -decel, aeroX: 0, wake: 0, vLat: 0.3, yawRateCur: 0.4, head: 0,
      brakeStab: 1, rearUtil: 0.4, brakeBias: null, rollBalance: 0.5, lateralAccel: 0, offroad: false, tread: 0, flatSpot: 0 };
    api.step(c, Object.assign({ dt: DT, driverDelta: 0.08, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 1,
      deploy: 0, braking: true, surfaceMu: 1, kerbGrip: 1, bankMu: 1, modsCornering: 1, modsBraking: 1,
      loadF: PC.FRONT_WEIGHT + 0.1, loadR: 1 - PC.FRONT_WEIGHT - 0.1, vertLoad: 0, af, ar, sp: 1, steer: 0.3,
      weatherGrip: 1, aeroDf: 1, dirtyMul: 1, coastCut: 0, vTopNow: 72, tyres, tune: TUNE }, extra));
    return c;
  };
  const gtDecel = PC.BRAKE * 0.63;
  const base = run({}, gtDecel), f1 = run({ classBraking: 1 }, gtDecel), gt = run({ classBraking: 0.63 }, gtDecel);
  for (const k of ["yawRateCur", "vLat", "head", "forceFront", "forceRear", "slipFront", "slipRear", "axFrac"]) {
    assert.ok(Object.is(f1[k], base[k]), `F1 ${k}: ${f1[k]} vs ${base[k]}`);
  }
  assert.ok(Math.abs(gt.yawRateCur) < Math.abs(f1.yawRateCur),
    `GT's full pedal damps yaw more than the same decel billed as F1: ${gt.yawRateCur} vs ${f1.yawRateCur}`);
});
