/* ai-racecraft-sim-guards-vm.test.mjs — AI racing behaviour that could be broken in game.js with every test green
 * (tracker #14976, rows R4 R5 R6 R7 R12 R13). Each test steps the real sim and fails when the call it names is
 * neutralised; the measured numbers beside each limit are "working / broken".
 * Run: node --test tests/unit/ai-racecraft-sim-guards-vm.test.mjs   (~15 s, two boots)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const DT = 1 / 60;
let monza = null, monaco = null;
before(async () => {
  monza = await createGame({ track: "monza", carMeshes: false });
  monaco = await createGame({ track: "monaco", carMeshes: false });
});
after(() => { for (const g of [monza, monaco]) if (g) g.close(); });

const BRAKE = { steer: 0, throttle: false, brake: true };
// A fresh race with the player 0.4 of a lap up the road and the listed AI cars placed around lap fraction `frac`.
async function stage(g, track, frac, list) {
  const A = g.apex;
  await g.race(track, "day", "dry");
  A.headless(true);
  A.reset((frac + 0.4) % 1, 0, 0);
  const base = -0.4 * g.G.track.total;
  return A.rivals(list.map((q) => ({ ...q, dProg: base + q.d }))).map((i) => g.G.cars[i]);
}
const halfWidth = (T, s) => T.hw[Math.floor((((s % T.total) + T.total) % T.total) / T.total * T.n) % T.n];

// R4 (repassLock): the PASSED car has the pace edge, so without the lockout it attacks straight back.
async function counterAttack(frac, lockout) {
  const [P, Q] = await stage(monza, "monza", frac, [{ d: -3, dx: 0, speed: 58 }, { d: 0, dx: 2.4, speed: 52 }]);
  Q.phaseRoll = P.phaseRoll; P.energy = Q.energy = 0.5;
  P.skill = Q.skill; P.tierV = Q.tierV * 0.98;
  let crossed = null, latched = null;
  for (let i = 0; i < 3 * 60; i++) {
    if (!lockout) Q.passFailT = 0;
    monza.apex.act(BRAKE, DT, 1);
    if (crossed == null && P.prog > Q.prog) crossed = i * DT;
    if (crossed != null && latched == null && Q.passOf === P) latched = i * DT - crossed;
  }
  return { crossed, latched };
}
for (const frac of [0.02, 0.45, 0.9]) {
  test(`R4: a quicker car that was just passed waits out the re-pass lockout (monza ${frac})`, async () => {
    const r = await counterAttack(frac, true), free = await counterAttack(frac, false);
    assert.ok(r.crossed != null, "the pass happened");
    assert.ok(free.latched != null, "control: with the lockout cleared the passed car attacks (1.5 s), so the check below can fail");
    assert.equal(r.latched, null, `the passed car attacked back ${r.latched} s after it was passed`);
  });
}

// R5 (edgeHead): a neighbour holds the inside, one lane gap off, and the pass aims the car at the road's edge.
// The neighbour is kept outside the rub gap: inside it the position controller steers and edgeHead is not used.
for (const [frac, side, v] of [[0.883, 1, 45], [0.35, -1, 45], [0.383, -1, 45], [0.05, 1, 30]]) {
  test(`R5: an AI crowded toward the ${side > 0 ? "right" : "left"} wall stops short of it (monaco ${frac})`, async () => {
    const T = monaco.G.track, hw = halfWidth(T, frac * T.total);
    const lane = monaco.sandbox.AiDrive.minLatGap(hw, true) + 0.05;
    const [S, B] = await stage(monaco, "monaco", frac,
      [{ d: 0, dx: side * (hw - 1.5), speed: v }, { d: 2, dx: side * (hw - 1.5 - lane), speed: v }]);
    S.aiHead = 0; S.aiHeadV = v;
    let edge = -Infinity;
    for (let i = 0; i < 60; i++) {
      B.x = S.x - side * lane; B.prog = S.prog + 2; B.s = (S.s + 2) % T.total; B.speed = S.speed;
      S.passOf = B; S.passSide = side; S.passT = 3; S.passBest = 2;
      monaco.apex.act(BRAKE, DT, 1);
      edge = Math.max(edge, side * S.x - halfWidth(T, S.s));
    }
    assert.ok(edge > -1.2, `the car was crowded outward (${edge.toFixed(2)} m from the edge)`);
    assert.ok(edge < -0.3, `reached ${edge.toFixed(2)} m from the road edge (working -0.50, broken +0.10: the wall)`);
  });
}

// R6 (queueBrake): under a safety car, a car catching the back of the queue at speed.
for (const [gap, queueV, v] of [[60, 15, 60], [45, 8, 50]]) for (const frac of [0.05, 0.6]) {
  test(`R6: an AI catching the safety-car queue from ${v} to ${queueV} m/s keeps a gap (monza ${frac})`, async () => {
    const [S, B] = await stage(monza, "monza", frac, [{ d: -gap, dx: 0, speed: v }, { d: 0, dx: 0, speed: queueV }]);
    monza.apex.go();
    monza.G.holdCaution(3, "test");
    try {
      let closest = Infinity, touched = false;
      for (let i = 0; i < 5 * 60; i++) {
        B.speed = queueV;
        monza.apex.step(DT, 1);
        closest = Math.min(closest, B.prog - S.prog);
        if (S.contactT > 0) touched = true;
      }
      assert.equal(monza.apex.caution().level, 3, "the safety car stayed out");
      assert.ok(closest < 20, `it did close up (${closest.toFixed(1)} m)`);
      assert.equal(touched, false, "no contact");
      assert.ok(closest > 9, `closest ${closest.toFixed(1)} m (working 11.9-13.8, broken 7.1 at best, or straight past)`);
    } finally { monza.G.holdCaution(0); }
  });
}

// R7 (queueFloor, unstuckLatFloor): on a street circuit, behind a stopped car.
for (const frac of [0.3, 0.6]) {
  test(`R7: on a street an AI 10 m behind a stopped car creeps up and round it (monaco ${frac})`, async () => {
    const g = monaco, A = g.apex;
    await g.race("monaco", "day", "dry");
    A.headless(true);
    A.reset(frac, 0, 0);
    const S = g.G.cars[A.rival(-10, 0).rival], P = g.G.player;
    S.speed = 0;
    let clear = null;
    for (let i = 0; i < 6 * 60 && clear == null; i++) {
      A.jump(frac, 0, 0);
      A.act({ steer: 0, throttle: false, brake: false }, DT, 1);
      if (S.prog - P.prog > 5) clear = i * DT;
    }
    assert.ok(clear != null, "still behind the stopped car after 6 s (working 2.8 s, broken 12.2 s)");
  });

  test(`R7: on a street an AI boxed in at a standstill can still shuffle sideways (monaco ${frac})`, async () => {
    const cars = await stage(monaco, "monaco", frac,
      [{ d: 0, dx: 0, speed: 0 }, { d: 5, dx: 0, speed: 0 }, { d: 0, dx: 2.75, speed: 0 }, { d: 0, dx: -2.75, speed: 0 }]);
    const S = cars[0], pins = cars.map((c) => ({ c, s: c.s, prog: c.prog, x: c.x }));
    let moved = 0;
    for (let i = 0; i < 150; i++) {
      for (const p of pins) { p.c.s = p.s; p.c.prog = p.prog; p.c.speed = 0; if (p.c !== S) p.c.x = p.x; }
      monaco.apex.act(BRAKE, DT, 1);
      moved = Math.max(moved, Math.abs(S.x - pins[0].x));
    }
    assert.ok(S.stuckT > 1.15, `the car counts as stuck (${S.stuckT.toFixed(2)} s)`);
    assert.ok(moved > 0.6, `moved ${moved.toFixed(2)} m sideways (working 0.85, broken 0.36)`);
  });
}
test("R7: both street floors are above zero and no higher than the permanent-circuit ones", () => {
  const D = monaco.sandbox.AiDrive;
  for (const f of ["queueFloor", "unstuckLatFloor"])
    assert.ok(D[f](true) > 0 && D[f](true) <= D[f](false), `${f}: street ${D[f](true)}, permanent ${D[f](false)}`);
});

// R12 (dd.err): the mistake chance the sim really rolls, against the same driver's with the difficulty left out.
test("R12: AI drivers err more often on EASY than NORMAL, and on NORMAL than HARD", async () => {
  const D = monza.sandbox.AiDrive, real = D.mistakeChance, was = monza.G.difficulty, rate = {};
  try {
    for (const level of ["easy", "normal", "hard"]) {
      monza.G.difficulty = level;
      await monza.race("monza", "day", "dry");
      monza.apex.headless(true);
      monza.apex.go();
      let n = 0, sum = 0, plain = 0;
      D.mistakeChance = (t, press, err) => { const p = real(t, press, err); n++; sum += p; plain += real(t, press, 1); return p; };
      monza.apex.step(DT, 30 * 60);
      D.mistakeChance = real;
      assert.ok(n > 10, `${level}: only ${n} braking points rolled`);
      rate[level] = sum / plain;
    }
  } finally { D.mistakeChance = real; monza.G.difficulty = was; }
  const seen = JSON.stringify(rate);
  assert.ok(rate.normal > rate.hard * 1.3, `NORMAL over HARD: ${seen}`);
  assert.ok(rate.easy > rate.normal * 1.3, `EASY over NORMAL: ${seen}`);
});

// R13 (wantBoost's towCar and chaser): steps out of 30 on which the car deploys on a straight at a held charge.
async function deploys(energy, others) {
  const [S, ...rest] = await stage(monza, "monza", 0.15, [{ d: 0, dx: 0, speed: 60 }, ...others.map((d) => ({ d, dx: 0, speed: 60 }))]);
  let on = 0;
  for (let i = 0; i < 30; i++) {
    S.energy = energy;
    monza.apex.act(BRAKE, DT, 1);
    if (S.deploying) on++;
    for (const c of [S, ...rest]) c.speed = 60;
  }
  return on;
}
test("R13: an AI spends its battery to attack or defend, saves it when alone, and has none when empty", async () => {
  assert.equal(await deploys(0.35, []), 0, "alone at 35 %: saves");
  assert.ok(await deploys(0.35, [18]) > 20, "18 m behind a car at 35 %: deploys to attack");
  assert.equal(await deploys(0.2, []), 0, "alone at 20 %: saves");
  assert.ok(await deploys(0.2, [-10]) > 20, "a car 10 m behind at 20 %: deploys to defend");
  assert.equal(await deploys(0.01, [18, -10]), 0, "empty: nothing to deploy");
});
