/* regen-pedal-vm.test.mjs — brake regen follows the pedal (#7922 member 3, #6563 fix 3, #6550), against the real
 * game.js in the VM.
 *
 * The braking branch of updateCarLongitudinal harvested regenFor·1.6·regenSpeedK whatever the pedal travel, so a
 * brush of an analog trigger refilled the battery as fast as a stamp. It now scales by min(1, REGEN_PEDAL_K·brakeLvl):
 *   - brakeLevel 0.2 recovers less than 0.4× what brakeLevel 1.0 does;
 *   - brakeLevel 1.0 recovers what it always did: REGEN_BRAKE_MUL (1.6) × the coast harvest at the same speed.
 * One 1/60 s tick from the same spot and speed per case, so the speed fade (regenSpeedK) is 1 in every case.
 *
 * Run: node --test tests/unit/regen-pedal-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

// Energy recovered over one tick at 60 m/s on the start straight with `input`.
function harvest(input) {
  const A = g.apex, P = g.G.player;
  A.jump(0, 60, 0);
  Object.assign(P, { energy: 0.3, boostOn: false });
  A.setInput({ throttle: false, steer: 0, ...input });
  const e0 = P.energy;
  g.step(1, 1 / 60);
  return P.energy - e0;
}

test("brake regen is proportional to pedal travel; a full pedal keeps today's rate (#7922 m3)", () => {
  const A = g.apex;
  A.reset(0, 60, 0); A.headless(true); A.go();
  for (const c of g.G.cars) if (c !== g.G.player) { c.retired = true; c.x = 80; }
  try {
    const coast = harvest({ brake: false });
    const full = harvest({ brake: true, brakeLevel: 1 });
    const light = harvest({ brake: true, brakeLevel: 0.2 });
    const mid = harvest({ brake: true, brakeLevel: 0.4 });
    const mul = vm.runInContext("PhysicsConsts.REGEN_BRAKE_MUL", g.ctx);
    assert.equal(mul, 1.6, "the full-pedal multiplier is today's 1.6");
    assert.ok(coast > 0, `coasting at 60 m/s harvests: ${coast}`);
    assert.ok(Math.abs(full / coast - mul) < 1e-6, `a full pedal keeps today's 1.6× coast rate: ${full / coast}`);
    assert.ok(light < 0.4 * full, `brakeLevel 0.2 recovers < 0.4× of 1.0: ${light} vs ${full}`);
    assert.ok(light > 0, "a light pedal still harvests something");
    assert.ok(light < mid && mid <= full, `monotonic in pedal: ${light} < ${mid} <= ${full}`);
  } finally { A.clearInput(); }
});

// #11218 H2: updateCarLongitudinal integrates c.speed through max/min, which keep a NaN forever, and
// PlayerForces reads |c.speed| raw. A non-finite speed is zeroed at both entries.
test("a NaN player speed is zeroed through updateCarLongitudinal; head, vLat and yawRateCur stay finite (#11218)", () => {
  const A = g.apex, P = g.G.player;
  A.reset(0, 60, 0); A.headless(true); A.go();
  for (const c of g.G.cars) if (c !== P) { c.retired = true; c.x = 80; }
  try {
    A.setInput({ throttle: true, steer: 0.3 });
    P.speed = NaN;
    g.step(30);
    for (const k of ["speed", "head", "vLat", "yawRateCur", "axEstSm"]) assert.ok(Number.isFinite(P[k]), `NaN speed poisoned ${k}=${P[k]}`);
    assert.ok(P.speed > 0, `the car drives away from the reset (${P.speed})`);
  } finally { A.clearInput(); }
});
