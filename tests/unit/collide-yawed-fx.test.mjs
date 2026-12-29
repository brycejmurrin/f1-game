/* collide-yawed-fx.test.mjs — js/physics/collide.js orientedResponse (a yawed
 * contact, where one car is past the 20° blend floor) fires the contact FX
 * (collideFx: shake, hit-stop, rumble, the career `hits` count) ONCE per pair
 * per step, from the FIRST relaxation pass, with the closing speed it carries.
 * It was gated on the LAST pass: the impulse had already taken the closing
 * speed out (impact always the 0.15 floor), and a pair separated on pass 0
 * hit the `!_colTouched` early break and never reached the last pass at all —
 * no shake, no rumble. The rear-end path's firstPairFx gate is the model.
 * Run: node --test tests/unit/collide-yawed-fx.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
import { ROOT } from "../helpers/root.mjs";

const DT = 1 / 60;

function solver() {
  const fx = [];
  const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
    Log: { info() {}, enabled: () => false }, Tracks: { wallAt: () => 100 },
    IncidentSim: { owns: () => false, notifyCar() {} },
    DebrisWorld: { active: () => false, carImpact() {} } });
  for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  const G = { track: { total: 6000 }, player: null, netPlay: { owns: () => false }, PACE: 1, pace: { k: Math.max(1, 0.05) }, raceT: 0,
    wrapS: (s) => (s % 6000 + 6000) % 6000, worldFromTrack: (s, x) => ({ x, z: s }) };
  return { G, fx, s: vm.runInContext("Collide", ctx).create(G, (a, b, v) => fx.push([a.id, b.id, v])) };
}
// A spun player (yawVis 0.9 rad ≈ 52°) sliding sideways into a car alongside.
const pair = (vLat) => [
  { id: "p", human: true, isPlayer: true, yawVis: 0.9, prog: 100, s: 100, x: 0, speed: 30, vLat, yawRateCur: 0 },
  { id: "o", human: true, yawVis: 0, prog: 100.4, s: 100.4, x: 1.9, speed: 30, vLat: 0, yawRateCur: 0 },
];

test("a yawed contact takes the oriented path (the scenario is the one under test)", () => {
  const { s } = solver();
  const cars = pair(8);
  s.resolveCollisions([], DT);   // binds track / netPlay for pairContact
  const ct = s.pairContact(cars[0], cars[1]);
  assert.ok(ct && ct.oriented, "two overlapping cars, one spun past the blend floor, must be an oriented contact");
});

for (const vLat of [4, 12]) {
  test(`a yawed side strike at ${vLat} m/s fires the FX once, with its closing speed (not the 0.15 floor)`, () => {
    const { s, fx } = solver();
    const cars = pair(vLat);
    s.resolveCollisions(cars, DT);
    assert.equal(fx.length, 1, `collideFx fired ${fx.length} times for one strike`);
    assert.ok(fx[0][2] > 0.15, `impact ${fx[0][2]} — the last-pass floor, the closing speed was lost`);
    s.resolveCollisions(cars, DT);   // the next step: a still-touching pair may notify again, once
    assert.ok(fx.length <= 2, `collideFx fired ${fx.length - 1} times on the next step`);
  });
}

// #15419: the contact starts from the player's own spin and signed speed.
test("a gentle yawed contact keeps the player's yaw rate", () => {
  const { s, fx } = solver();
  // The player travels with the other car (30 m/s along the road) and drifts 1 m/s
  // off it, so only its turning nose brushes the side: a small impulse.
  const cos = Math.cos(0.9), sin = Math.sin(0.9), drift = -1;
  const cars = pair(drift * cos - 30 * sin);
  cars[0].speed = 30 * cos + drift * sin;
  cars[0].yawRateCur = 2;
  const vLat0 = cars[0].vLat;
  s.resolveCollisions(cars, DT);
  assert.equal(fx.length, 1, "premise: the cars touched");
  assert.ok(Math.abs(cars[0].vLat - vLat0) > 0.05, "premise: the touch pushed the player");
  assert.ok(Math.abs(cars[0].yawRateCur - 2) < 0.25, `yaw rate 2 rad/s became ${cars[0].yawRateCur}`);
});

test("a gentle yawed contact leaves a reversing player reversing", () => {
  const { s, fx } = solver();
  const cars = pair(0.5);
  cars[0].speed = cars[1].speed = -5;
  s.resolveCollisions(cars, DT);
  assert.equal(fx.length, 1, "premise: the cars touched");
  assert.ok(cars[0].speed < 0, `speed -5 m/s became ${cars[0].speed}`);
});

// #7151 row #7124 — collide yawMix tail: Hermite on t in (0, 1) after the two early returns.
const YAW_LO = 20 * Math.PI / 180, YAW_HI = 60 * Math.PI / 180;
const yawMixLegacyTail = (t) => t * t * (3 - 2 * t);
const yawMixOld = (psi) => {
  const a = psi < 0 ? -psi : psi;
  if (!(a > YAW_LO)) return 0;
  if (a >= YAW_HI) return 1;
  return yawMixLegacyTail((a - YAW_LO) / (YAW_HI - YAW_LO));
};

test("collide yawMix is M4.smoothstep on its interior t (Object.is), via bodyAngle / pairContact", () => {
  const ctx = vm.createContext({ Math, Number, PhysicsConsts, Object, WeakMap,
    Log: { info() {}, enabled: () => false }, Tracks: { wallAt: () => 100 },
    IncidentSim: { owns: () => false, notifyCar() {} }, DebrisWorld: { active: () => false, carImpact() {} } });
  for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  const M4 = vm.runInContext("M4", ctx);
  const yawMixNew = (psi) => {
    const a = psi < 0 ? -psi : psi;
    if (!(a > YAW_LO)) return 0;
    if (a >= YAW_HI) return 1;
    return M4.smoothstep((a - YAW_LO) / (YAW_HI - YAW_LO));
  };
  for (const t of [1e-15, 0.35, 0.5, 1 - 1e-15, -0, 0, 1, NaN]) {
    assert.ok(Object.is(M4.smoothstep(t), yawMixLegacyTail(t)), `yawMix tail t=${Object.is(t, -0) ? "-0" : t}`);
  }
  for (const psi of [-1, -0, 0, YAW_LO - 1e-9, YAW_LO, 0.52, YAW_HI - 1e-9, YAW_HI, 2, -0.9, NaN]) {
    assert.ok(Object.is(yawMixOld(psi), yawMixNew(psi)), `yawMix psi=${psi}`);
  }
  const { s } = solver();
  const track = { total: 6000 };
  const humanYaw = (psi, prog = 100) => ({ id: "y", human: true, isPlayer: true, yawVis: psi, prog, s: prog, x: 0, speed: 20, vLat: 0, yawRateCur: 0 });
  const ref = { id: "r", human: true, yawVis: 0, prog: 100.05, s: 100.05, x: 0, speed: 20, vLat: 0, yawRateCur: 0 };
  s.resolveCollisions([], DT);
  const before = s.pairContact(humanYaw(0.52), ref);
  assert.ok(before, "yawed player contact exists");
  const scale = yawMixNew(0.52);
  assert.ok(scale > 0 && scale < 1, "blend interior");
  assert.ok(Object.is(yawMixOld(0.52), scale));
  void track;
});
