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

// The x < 0 branch and a node where the road narrows under the kerb: the sample hw the car reads falls below the node
// hw[k] that Tracks.onKerb bands on, so the ramp anchors on hw[k] + 1.1 to keep the edge exact (pr-reviewer, PR #7654).
// Measured over 8 circuits, the narrowing gap at a kerbed node is at most 0.15 m (Monaco, whose barrier clamps a
// placed car, so the trial runs at Zandvoort: left kerb, node 204, 0.07 m); an anchor on the sample hw left at most
// ~0.06 of μ there, under this bound, so this case pins the left side rather than discriminating that anchor.
test("Zandvoort's left kerb where the road narrows: no decel step at the outer edge", async () => {
  const h = await createGame({ track: "zandvoort" });
  try {
    await h.race("zandvoort"); h.apex.headless(true); h.apex.go();
    h.G.cars.forEach((c, i) => { if (!c.isPlayer) h.apex.retire(i, "bench"); });
    const T = h.G.track, n = T.n, p = h.G.player;
    let worst = null;
    for (let i = 0; i < n; i++) {
      if (!T.kerbL[i] || !T.kerbL[(i + 1) % n]) continue;
      const gap = T.hw[i] - T.hw[(i + 1) % n];   // narrowing: the sample hw falls below hw[k] late in the node
      if (!worst || gap > worst.gap) worst = { i, gap };
    }
    assert.ok(worst && worst.gap > 0.05, `Zandvoort must have a left-kerbed node where the road narrows (max ${worst && worst.gap.toFixed(3)} m)`);
    const s = (worst.i + 0.9) / n * T.total, e = T.hw[worst.i] + (T.kerbStripL[worst.i] ? 1.9 : KERB_OUT);   // the outer edge onKerb reads (a banked strip, #7643, reaches 1.9)
    const dec = (x) => {
      h.apex.jump(s / T.total, 30, x); p.kerbGripSm = 1;
      const v0 = p.speed; h.apex.act({ steer: 0, throttle: false, brake: false }, DT, 1);
      return { d: (v0 - p.speed) / DT, onKerb: p.onKerb, off: p.offroad };
    };
    const on = dec(-(e - 0.02)), off = dec(-(e + 0.02));
    assert.ok(on.onKerb && !on.off && !off.onKerb && off.off, "the trial straddles the left kerb's outer edge");
    assert.ok(Math.abs(off.d - on.d) < DECEL_STEP_MAX, `node ${worst.i} left: decel step ${(off.d - on.d).toFixed(2)} m/s² (bound ${DECEL_STEP_MAX})`);
  } finally { h.close(); }
});

// #7643 interaction: a banked kerb strip reads as kerb out to hw + 1.9 (Tracks.onKerb), so the ramp must anchor on
// that edge (Tracks.kerbEdge), not on the painted band's hw + 1.1 (which put the ramp under the strip). Fails on the
// merged tree without kerbEdge: the car stepping off the strip lands 0.8 m into the ramp, a large one-tick step.
for (const id of ["albert_park"]) {   // one strip circuit: node-plan routes a circuit-only diff by the circuit ids a test names
  test(`${id}: no decel step at a banked kerb strip's outer edge`, async () => {
    const h = await createGame({ track: id });
    try {
      await h.race(id); h.apex.headless(true); h.apex.go();
      h.G.cars.forEach((c, i) => { if (!c.isPlayer) h.apex.retire(i, "bench"); });
      const T = h.G.track, n = T.n, p = h.G.player;
      let side = 1, i0 = -1;
      for (let i = Math.floor(n / 4); i < n && i0 < 0; i++) {   // (past the pit lane at the start) a strip node with the next one also in it, no painted kerb to muddy the edge
        for (const sd of [1, -1]) {
          const st = sd > 0 ? T.kerbStripR : T.kerbStripL, kb = sd > 0 ? T.kerbR : T.kerbL;
          if (st[i] && st[(i + 1) % n] && !kb[i] && !kb[(i + 1) % n]) { i0 = i; side = sd; break; }
        }
      }
      assert.ok(i0 >= 0, `${id} has a strip node`);
      const s = (i0 + 0.5) / n * T.total, e = T.hw[i0] + 1.9;
      const dec = (x) => {
        h.apex.jump(s / T.total, 30, x); p.kerbGripSm = 1;
        const v0 = p.speed; h.apex.act({ steer: 0, throttle: false, brake: false }, DT, 1);
        return { d: (v0 - p.speed) / DT, onKerb: p.onKerb, off: p.offroad };
      };
      const on = dec(side * (e - 0.02)), off = dec(side * (e + 0.02));
      assert.ok(on.onKerb && !on.off && !off.onKerb && off.off, `the trial straddles the strip's outer edge ${JSON.stringify({ on, off, i0, side, e, hw: T.hw[i0] })}`);
      assert.ok(Math.abs(off.d - on.d) < DECEL_STEP_MAX, `${id} node ${i0}: decel step ${(off.d - on.d).toFixed(2)} m/s² (bound ${DECEL_STEP_MAX})`);
    } finally { h.close(); }
  });
}
