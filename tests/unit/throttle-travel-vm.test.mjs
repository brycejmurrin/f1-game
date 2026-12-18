/* throttle-travel-vm.test.mjs — #13172 m1: pedal TRAVEL reaches the forces, not just the input layer.
 *
 * Input.throttleLevel() is tested alone (touch-pedals.spec.js) and player-forces is tested with a hand-built ctx
 * (player-forces.test.mjs); the glue between them — game.js reading drive.throttleLevel into throttleLvl, the
 * speed integrator's `mods.accel * throttleLvl` and PlayerForces' rear-axle throttle demand
 * (`c.human ? throttleLvl : 1`) — had no test that drives the real game. This one boots the real js/game.js
 * headless, retires the field, keeps every assist off, and holds the same straight-line run at half and full
 * pedal from the same start.
 *
 * Deliberate breaks this must catch (each passed every other test before this file):
 *   js/physics/player-forces.js  `(c.human ? throttleLvl : 1)` -> `(c.human ? 1 : 1)`   (rear demand ignores travel)
 *   js/game.js                   `(drive.throttleLevel ?? 1)` -> `1`                    (travel never reaches the car)
 * Run: node --test tests/unit/throttle-travel-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const DT = 1 / 60, STEPS = 180;   // 3 s of held pedal
let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

function run(level) {
  const A = g.apex, G = g.G, p = G.player;
  A.jump(0.02, 20, 0);
  A.act({ steer: 0, throttle: true, brake: false, throttleLevel: 1 }, DT, 2);   // settle the teleport, same for both
  const v0 = G.pace.vStd(p.speed);
  let fr = 0, demand = 0;
  for (let i = 0; i < STEPS; i++) {
    A.act({ steer: 0, throttle: true, brake: false, throttleLevel: level }, DT, 1);
    fr += p.axFracR; demand += p.throttleDemand;
  }
  return { dv: G.pace.vStd(p.speed) - v0, axFracR: fr / STEPS, demand: demand / STEPS };
}

test("half pedal gains less speed and asks less of the rear axle than full pedal (assists off)", async () => {
  await g.race("monza");
  const A = g.apex, G = g.G;
  A.headless(true); A.go();
  G.cars.forEach((c, i) => { if (!c.isPlayer) A.retire(i, "bench"); });
  assert.equal(G.ROAD_FOLLOW, 0, "ROAD_FOLLOW ships at 0");
  assert.equal(G.raceLineAssist, 0, "raceLineAssist ships at 0");
  assert.equal(typeof G.pace.vStd, "function", "speeds compare through vStd (AGENTS.md §Physics)");

  const half = run(0.5), full = run(1), again = run(0.5);
  const msg = JSON.stringify({ half, full });
  assert.deepEqual(again, half, "the same start and pedal give the same run");
  assert.ok(Math.abs(half.demand - 0.5) < 1e-9 && Math.abs(full.demand - 1) < 1e-9, "the car saw the pedal's travel: " + msg);
  // The speed integrator: engine pull scales with travel.
  assert.ok(full.dv > 3, "full pedal accelerates: " + msg);
  assert.ok(half.dv > 0.25 * full.dv, "half pedal still drives: " + msg);
  assert.ok(half.dv < 0.75 * full.dv, "half pedal gains clearly less vStd than full: " + msg);
  // PlayerForces: the rear axle's throttle share of the friction circle scales with travel too.
  assert.ok(full.axFracR > 0.2, "full pedal loads the rear axle longitudinally: " + msg);
  assert.ok(half.axFracR < 0.75 * full.axFracR, "half pedal asks clearly less of the rear grip budget: " + msg);
});
