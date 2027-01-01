/* brake-lookahead-shift.test.mjs — the AI brake look-ahead cache (car._lk) shifted on a node advance holds
 * the same floats as a full refill (#13900).
 *
 * updateCarBrakePlan keeps each AI car's look-ahead samples (curvature/pathK, |k|, bank, bankGrip) per node.
 * A forward advance of k < n nodes shifts the cached samples down and computes only the new tail; a sample is
 * a pure function of its absolute node ((node0 + i) * dsN), so the shifted window must equal a fresh one bit for bit.
 * Two games run in lockstep on the same seed: A as shipped, B with every car's cache emptied before each step
 * (lk.n = 0 forces the full refill). Every AI car's samples must match (Object.is per float) and the cars must
 * stay in the same place, across at least one full lap of every AI car, on two circuits.
 *
 * The last test pins which cars plan on the racing line at all (#8470, #14132).
 *
 * Run: node --test tests/unit/brake-lookahead-shift.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const DT = 1 / 60;
const MAX_FRAMES = 12000;   // 200 s: a lap for every AI car with a wide margin; the loop stops at the lap
const ARR = ["v", "a", "b", "m"];

async function boot(track) {
  const g = await createGame({ track, carMeshes: false, storage: { difficulty: "hard", tyreWear: "off", raceGrid: null } });
  g.apex.seed(1); await g.race(track, null, null, { laps: 3 });
  const player = g.G.cars.find((c) => c.isPlayer || c.human);
  g.aiOnly();
  return { g, ai: g.G.cars.filter((c) => c !== player && !c.human) };
}

for (const track of ["bahrain", "monza"]) {
  test(`${track}: a shifted look-ahead window equals a full refill, float for float, over a lap`, { timeout: 300_000 }, async () => {
    const A = await boot(track), B = await boot(track);
    try {
      const total = A.g.G.track.total;
      assert.equal(A.ai.length, B.ai.length);
      const n = A.ai.length, run = new Float64Array(n), prevS = A.ai.map((c) => c.s), prevNode = new Array(n).fill(-1), prevN = new Array(n).fill(0), prevOn = new Array(n).fill(null);
      let shifts = 0, samples = 0, frames = 0;
      for (; frames < MAX_FRAMES; frames++) {
        for (const c of B.ai) if (c._lk) c._lk.n = 0;   // B: every step a full refill
        A.g.step(1, DT); B.g.step(1, DT);
        for (let i = 0; i < n; i++) {
          const a = A.ai[i], b = B.ai[i], la = a._lk, lb = b._lk;
          assert.ok(Object.is(a.s, b.s) && Object.is(a.x, b.x) && Object.is(a.speed, b.speed), `${track} car ${i} frame ${frames}: the two games diverged`);
          let ds = a.s - prevS[i]; if (ds < -total / 2) ds += total; run[i] += ds; prevS[i] = a.s;
          if (!la || !lb) { assert.equal(!la, !lb, `car ${i}: one cache missing`); continue; }
          if (la.node !== lb.node) assert.fail(`${track} car ${i} frame ${frames}: node ${la.node} vs ${lb.node}`);
          assert.ok(la.n >= lb.n, `car ${i}: shifted window shorter than the refill (${la.n} < ${lb.n})`);
          for (const k of ARR) for (let j = 0; j < lb.n; j++) {
            if (!Object.is(la[k][j], lb[k][j])) assert.fail(`${track} car ${i} frame ${frames} node ${la.node} ${k}[${j}]: ${la[k][j]} vs refill ${lb[k][j]}`);
          }
          samples += lb.n;
          const step = la.node - prevNode[i];   // a true shift: a forward step of k < n on the same line choice
          if (prevNode[i] >= 0 && step > 0 && step < prevN[i] && la.on === prevOn[i]) shifts++;
          prevNode[i] = la.node; prevN[i] = la.n; prevOn[i] = la.on;
        }
        if (Math.min(...run) >= total) break;
      }
      assert.ok(Math.min(...run) >= total, `every AI car covers a lap (${(Math.min(...run) / total).toFixed(2)} laps in ${frames} frames)`);
      assert.ok(shifts > 1000, `shifted windows exercised (${shifts})`);
      assert.ok(samples > 100000, `samples compared (${samples})`);
    } finally { A.g.close(); B.g.close(); }
  });
}

test("monza: the brake plan uses the line when it passed over the car in the last 0.4 s, and the road when it stayed off to one side (#14132); a car alone also counts the line 0.4 s ahead and 0.6 s back (#16376)", { timeout: 300_000 }, async () => {
  const { g, ai } = await boot("monza");
  try {
    const TL = g.sandbox.TrackLine, track = g.G.track;
    const seen = { pack: { on: 0, off: 0 }, solo: { on: 0, off: 0 } };
    for (let f = 0; f < 3000; f++) {
      const at = (c, t) => TL.at(track, c.s + c.speed * t).x - c.x;
      const pre = ai.map((c) => ({ now: at(c, 0), b4: at(c, -0.4), b6: at(c, -0.6), ahead: at(c, 0.4), solo: c.laneClr > 0.5 }));
      g.step(1, DT);
      ai.forEach((c, i) => {
        if (!c._lk) return;
        const p = pre[i], solo = p.solo;
        if (solo !== c.laneClr > 0.5) return;   // the clear-air weight crossed the threshold inside this step
        const e = solo ? [p.now, p.b6, p.ahead] : [p.now, p.b4];
        if (e.some((x) => Math.abs(x) < 1.5)) return;   // near the line: the older rule
        const on = e.some((x) => x * p.now < 0), row = seen[solo ? "solo" : "pack"];
        row[on ? "on" : "off"]++;
        assert.equal(c._lk.on, on, `car ${i} frame ${f} (${solo ? "alone" : "in traffic"}): line offsets ${e.map((x) => x.toFixed(2)).join(" / ")} m`);
      });
    }
    assert.ok(seen.pack.on > 20 && seen.pack.off > 500 && seen.solo.on > 20 && seen.solo.off > 20, `every case seen (${JSON.stringify(seen)})`);
  } finally { g.close(); }
});
