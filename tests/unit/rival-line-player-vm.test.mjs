/* rival-line-player-vm.test.mjs — "leave my car alone" (#16439): the rivals' wider line is theirs only.
 *
 * Two games are booted: the shipped one, and one whose rivals corner as they did before #16439 (no RIVAL_SHARE,
 * lineK = refK on the line, the road off it). A driven stretch is recorded in the first and the SAME inputs are replayed in the second, alone on
 * the road, with assists off and with the ROOKIE chip's assists on. Every number and flag on the player's car must be
 * identical at every step. Sanity: a rival's brake plan does differ between the two games, and ROOKIE moves the car.
 * Run: node --test tests/unit/rival-line-player-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
const TRACKS = ["monza", "silverstone"], DT = 1 / 60, STEPS = 1500;
let now = null, old = null;
before(async () => {
  now = await createGame({ carMeshes: false });
  old = await createGame({ carMeshes: false, onEval: (f, ctx) => { if (f === "js/physics/consts.js") ctx.PhysicsConsts.RIVAL_SHARE = [1, 1, 2, 1, 3, 1]; } });
});
after(() => { now?.close(); old?.close(); });

const numbers = (c) => Object.fromEntries(Object.entries(c).filter(([, v]) => typeof v === "number" || typeof v === "boolean"));

async function stage(g, id, rookie) {
  await g.race(id, "day", "dry");
  g.sandbox.document.getElementById(`pm-preset-${rookie ? "rookie" : "pro"}`).onclick();
  const { apex, G } = g;
  apex.headless(true); apex.go();
  G.cars.forEach((c, i) => { if (!c.isPlayer) apex.retire(i, "bench"); });
  if (g === old) { G.track.lineK.set(G.track.refK); G.track.offK.set(G.track.curv); }
  apex.jump(0.02, 40, 0);
}

/** Drives (no script) or replays (script) STEPS steps; the inputs used and every number of the car after each. */
function drive(g, script) {
  const { apex, G } = g, p = G.player, inputs = [], trace = [];
  for (let i = 0; i < STEPS; i++) {
    let u = script && script[i];
    if (!u) {
      let k = 0;
      for (let d = 0; d <= 90; d += 6) { const q = g.sandbox.Tracks.curvature(G.track, p.s + d); if (Math.abs(q) > Math.abs(k)) k = q; }
      const fast = p.speed > Math.sqrt(16 / Math.max(Math.abs(k), 1e-4));
      const steer = Math.max(-1, Math.min(1, -25 * g.sandbox.Tracks.curvature(G.track, p.s + p.speed * 0.25) - 0.06 * p.x));
      u = { steer, throttle: !fast, brake: fast };
    }
    inputs.push(u);
    apex.act(u, DT, 1);
    trace.push(numbers(p));
  }
  return { inputs, trace };
}

for (const id of TRACKS) {
  test(`${id}: the player's car is identical with the old and the new rival line, assists off and on`, { timeout: 300000 }, async () => {
    const seen = [];
    for (const rookie of [false, true]) {
      await stage(now, id, rookie);
      const a = drive(now, seen[0]?.inputs);
      await stage(old, id, rookie);
      const b = drive(old, a.inputs);
      const where = `${id} ${rookie ? "assists on" : "assists off"}`;
      assert.ok(a.trace.at(-1).prog - a.trace[0].prog > 300, `${where}: the car drove ${a.trace.at(-1).prog - a.trace[0].prog} m`);
      for (let i = 0; i < STEPS; i++) for (const k of Object.keys(a.trace[i])) {
        assert.ok(Object.is(a.trace[i][k], b.trace[i][k]), `${where} step ${i} ${k}: ${a.trace[i][k]} -> ${b.trace[i][k]}`);
      }
      seen.push(a);
    }
    assert.notDeepEqual(seen[0].trace.at(-1), seen[1].trace.at(-1), `${id}: the ROOKIE assists reached the car`);
    const plan = (g) => g.sandbox.AiDrive.rivalCornerSpeed(1 / 35, g.sandbox.PhysicsConsts.LAT_MAX);
    assert.ok(plan(now) < plan(old) - 0.5, "the two games' rivals do corner differently");
    assert.notDeepEqual(Array.from(now.G.track.lineK), Array.from(old.G.track.lineK), "and read a different line");
  });
}
