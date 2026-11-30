/* kerb-edge-ramp-vm.test.mjs — leaving a kerb's outer edge ramps grip and grass drag (#7642, hunts #7611 A2 / #7613 row 1).
 *
 * THE DEFECT, measured on 0775efa5 before the fix: the off-road grip ramp in updateCarLongitudinal (js/game.js) began
 * at the road edge hw, but a laid kerb reads as kerb out to hw + 1.1 (Tracks.onKerb), so a car stepping off the kerb
 * landed 1.1 m into a 1.5 m ramp: surfaceMu 1 → 0.575 and grass drag 0 → ~10 m/s² in one physics tick, player and AI
 * (one code path). Suzuka s 1228.4, right kerb (hw 7, outer edge 8.1), coasting at 30 m/s, one 1/60 s tick:
 *   base: decel 7.43 m/s² on the kerb (x 8.08) → 16.74 m/s² just off it (x 8.12), a +9.3 m/s² step;
 *   fix:  7.43 → 6.53 (the kerb's own damped cut lifting), and the grass drag grows from 0 with the distance past it.
 * Bryce's decision D1 A ("ramp", #7611): the ramp starts past a laid kerb's outer edge (updateCarLongitudinal).
 * Run: node --test tests/unit/kerb-edge-ramp-vm.test.mjs   (one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const DT = 1 / 60, S_KERB = 1228.4, KERB_OUT = 1.1;   // KERB_OUT: Tracks.onKerb's band (js/track/core/mesh.js)
// Stated bounds on the coasting decel, one 1/60 s tick: stepping off the kerb's outer edge may move it by at most
// 2 m/s² (base +9.3); a car crossing at 10 m/s lateral (0.167 m in one tick) at most 2 m/s² too (base +10.2).
const LAT_V = 10, DECEL_STEP_MAX = 2;
let g = null, t = null, k = 0, edge = 0;
before(async () => {
  g = await createGame({ track: "suzuka" });
  await g.race("suzuka");
  g.apex.headless(true); g.apex.go();
  g.G.cars.forEach((c, i) => { if (!c.isPlayer) g.apex.retire(i, "bench"); });
  t = g.G.track; k = Math.floor(S_KERB / t.total * t.n) % t.n; edge = t.hw[k] + KERB_OUT;
});
after(() => { if (g) g.close(); });

// One coasting tick at 30 m/s from (s, x): decel in m/s² and the surface flags (player and AI share the path).
function decel(s, x) {
  const p = g.G.player;
  g.apex.jump(s / t.total, 30, x); p.kerbGripSm = 1;
  const v0 = p.speed;
  g.apex.act({ steer: 0, throttle: false, brake: false }, DT, 1);
  return { d: (v0 - p.speed) / DT, onKerb: p.onKerb, off: p.offroad };
}

test("the trial site has a laid right kerb whose band ends at hw + 1.1", () => {
  assert.equal(t.kerbR[k], 1, "Suzuka s 1228.4 must carry a right kerb");
  const on = decel(S_KERB, edge - 0.02), off = decel(S_KERB, edge + 0.02);
  assert.ok(on.onKerb && !on.off, "just inside hw + 1.1 is kerb");
  assert.ok(!off.onKerb && off.off, "just past hw + 1.1 is grass");
});

test("coasting decel does not step at the kerb's outer edge", () => {
  const on = decel(S_KERB, edge - 0.02), off = decel(S_KERB, edge + 0.02);
  const jump = off.d - on.d;
  assert.ok(Math.abs(jump) < DECEL_STEP_MAX, `decel step at the edge ${jump.toFixed(2)} m/s² (bound ${DECEL_STEP_MAX}; +9.3 before #7642)`);
  const tick = decel(S_KERB, edge - 0.02 + LAT_V * DT);
  assert.ok(tick.d - on.d < DECEL_STEP_MAX, `one tick off the kerb at ${LAT_V} m/s lateral: +${(tick.d - on.d).toFixed(2)} m/s² (bound ${DECEL_STEP_MAX})`);
});

test("the ramp still reaches full grass drag, and a bare road edge ramps from hw as before", () => {
  const off = decel(S_KERB, edge + 0.02), deep = decel(S_KERB, edge + 1.6);
  assert.ok(deep.d > off.d + 8, `grass drag bites 1.5 m past the kerb (${deep.d.toFixed(2)} vs ${off.d.toFixed(2)} m/s²)`);
  const bare = Array.from({ length: t.n }, (_, i) => i).find((i) => !t.kerbR[i] && t.hw[i] === t.hw[(i + 1) % t.n]);
  const sB = (bare + 0.5) / t.n * t.total, hwB = t.hw[bare];
  const road = decel(sB, hwB - 0.3), grass = decel(sB, hwB + 0.75);
  assert.ok(!grass.onKerb && grass.off, "the bare-edge trial is on the grass");
  assert.ok(grass.d > road.d + 5, `no kerb: half-way down the ramp already drags (${grass.d.toFixed(2)} vs road ${road.d.toFixed(2)} m/s²)`);
});
