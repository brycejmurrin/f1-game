/* incident-pace-guard.test.mjs — #10144 m3: IncidentSim reads G.pace.k through one guarded
 * helper (like DebrisPools.paceSev), so a ctx without `pace` (a VM rig) never makes notifyCar
 * throw inside the collision loop. The real game always defines pace.
 * With pace, both closing-speed thresholds (Rapier 15 m/s, launch 24 m/s at PACE 1) scale by it (#14929).
 *
 * Run: node --test tests/unit/incident-pace-guard.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

function load() {
  const DebrisWorld = { active: () => true, rapierReady: () => true };
  const ctx = vm.createContext({ PhysicsConsts, DebrisWorld, console,
    TrackPit: { EXIT_WALL_W: 0.35 }, Tracks: { sample() {}, wallAt: () => 8, postLimits() {} } });
  seedLog(ctx);
  for (const f of ["js/core/mat4.js", "js/race/race-control.js", "js/physics/contact-geometry.js", "js/physics/incident-sim.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return vm.runInContext("IncidentSim", ctx);
}

test("notifyCar on a ctx without pace does not throw (#10144 m3)", () => {
  const IncidentSim = load();
  const cars = [{ s: 100, x: 0, speed: 40 }, { s: 103, x: 0, speed: 40 }];
  const sim = IncidentSim.create({ cars, player: cars[0], track: { total: 5000 }, vTop: () => 72 });
  assert.doesNotThrow(() => sim.notifyCar(cars[0], cars[1], 30));
  assert.doesNotThrow(() => sim.notifyCar(cars[0], cars[1], 1));
});

// Two cars closing at relV: did notifyCar turn the contact away, and did preStep class it as a launch (r2)?
// r2 is switched off, so a launch-class contact counts one `disabledKind` instead of building Rapier bodies.
function classify(IncidentSim, k, relV) {
  const cars = [{ s: 100, x: 0, speed: 40 }, { s: 103, x: 0, speed: 40 }];
  const sim = IncidentSim.create({ cars, player: cars[0], track: { total: 5000 }, vTop: () => 72 * k, pace: { k } });
  sim.reset();
  sim.setFlags({ r2Airborne: false, r3Contact: true, c1Pileup: true });
  sim.notifyCar(cars[0], cars[1], relV);
  const rejected = sim.status().rejected.belowThreshold;
  sim.preStep(1 / 60);
  return { rejected, launch: sim.status().rejected.disabledKind };
}

test("the contact and launch thresholds scale with PACE (#14929)", () => {
  const IncidentSim = load();
  for (const k of [0.5, 0.84, 1, 1.3]) {
    // Standard-scale closing speeds either side of each threshold; the real m/s is that times PACE.
    for (const [std, rejected, launch] of [[14, 1, 0], [16, 0, 0], [23, 0, 0], [25, 0, 1]])
      assert.deepEqual(classify(IncidentSim, k, std * k), { rejected, launch }, `PACE ${k}, ${std} m/s standard`);
  }
});
