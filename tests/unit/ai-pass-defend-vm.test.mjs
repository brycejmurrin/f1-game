/* ai-pass-defend-vm.test.mjs — a car with a LATCHED pass (c.passOf) does not
 * also cover against its chaser (#1670, H31 "pass latch vs defendPull").
 *
 * game.js sums the lateral biases (`biasWant = overtake + defend + yieldPull +
 * sep`), so a defend move computed while the pass offset was live could cancel
 * the pass. Scenario: S has latched a pass on B (14 m ahead) while a faster C
 * sits 5 m behind S one metre to the side — the textbook cover trigger. Before
 * the gate S.defendSide went non-zero on the first frame; with it, it stays 0
 * for as long as the pass is latched.
 *
 * Run: node --test tests/unit/ai-pass-defend-vm.test.mjs   (~10 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null, step = null;   // step: game.js's per-car scratch (_ucS); step.vmax is the top-speed target after every lift
// _ucS is private to game.js, but it is built through CarFields.warmDoubles: keep the object that carries letPass + vmax.
function onEval(file, ctx) {
  if (file !== "js/race/car-fields.js") return;
  const orig = ctx.CarFields.warmDoubles;
  const warmDoubles = (o, keys) => { const r = orig(o, keys); if ("letPass" in o && "vmax" in o) step = r; return r; };
  ctx.CarFields = Object.assign({}, ctx.CarFields, { warmDoubles });
}
before(async () => { g = await createGame({ track: "monza", onEval }); });
after(() => { if (g) g.close(); });

async function run(latch) {
  const A = g.apex;
  await g.race("monza");
  A.jump(0.1, 40, 0);
  A.headless(true);
  A.reset(0.3, 0, 0);
  const sp = 60;
  A.rivals([{ dProg: -400, dx: 0, speed: sp }, { dProg: -386, dx: 0, speed: sp }, { dProg: -405, dx: 1, speed: sp + 8 }]);
  const ai = g.G.cars.filter((c) => !c.isPlayer);
  const [S, B] = ai;
  let covered = 0, latched = 0, anyCover = 0;
  for (let i = 0; i < 20; i++) {
    S.defendSide = 0;   // judge each frame on its own: defendSide is sticky by design
    if (latch) { S.passOf = B; S.passSide = 1; S.passT = 3; }
    A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
    if (S.passOf) latched++;
    if (S.defendSide) anyCover++;
    if (S.passOf === B && S.defendSide) covered++;
    S.speed = sp; B.speed = sp;
  }
  A.headless(false);
  return { covered, latched, anyCover };
}

test("a latched pass is not covered against", async () => {
  const r = await run(true);
  assert.ok(r.latched > 0, "the pass latch held for the probe");
  assert.equal(r.covered, 0, `defend fired ${r.covered} frames while the pass was latched`);
});

test("control: with no latch the same chaser IS covered against (the probe can see a cover)", async () => {
  const r = await run(false);
  assert.ok(r.anyCover > 0, "defend never fired without a latch: the scenario does not exercise defendPull");
});

// ── #15235: the flag is not the move ─────────────────────────────────────────
// Judged by the lateral bias, against the same run with nobody behind. The chaser is 12 m back, outside the
// separation scan's push, and a slower car, so the defender never concedes the cover to a pace edge.
const DEFEND_M = 0.26;   // about 70 % of the 0.38 m measured; unchased the bias is 0
async function defendBias(dx, chased, traits = {}, back = 12) {
  const A = g.apex;
  await g.race("monza");
  A.jump(0.1, 40, 0);
  A.headless(true);
  A.reset(0.3, 0, 0);
  const sp = 60;
  const [si, ci] = A.rivals([{ dProg: -400, dx: 0, speed: sp }, { dProg: chased ? -400 - back : -800, dx, speed: sp }]);
  const S = g.G.cars[si], C = g.G.cars[ci];
  C.phaseRoll = S.phaseRoll; C.tierV = S.tierV; C.skill = S.skill * 0.93;
  Object.assign(S, traits);
  for (let i = 0; i < 20; i++) {
    A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
    S.speed = sp; C.speed = sp;
  }
  A.headless(false);
  return { side: S.defendSide, bias: S.aiBias };
}

for (const dx of [1.5, -1.5]) {
  test(`#15235: a defender moves ${dx > 0 ? "right" : "left"} to cover a chaser on that side`, async () => {
    const r = await defendBias(dx, true), free = await defendBias(dx, false);
    assert.equal(r.side, Math.sign(dx), "the defend flag names the chaser's side");
    assert.equal(free.side, 0, "control: nobody to cover against");
    const moved = (r.bias - free.bias) * r.side;
    assert.ok(moved > DEFEND_M, `moved ${moved.toFixed(3)} m toward side ${r.side} (chased ${r.bias}, unchased ${free.bias})`);
  });
}

// ── #14976 R8: one driver's own craft and awareness change what the car does ──
test("#14976 R8: in the same duel a crafty defender covers further than a clumsy one", async () => {
  const move = async (craft) => {
    const r = await defendBias(1.5, true, { craft }), free = await defendBias(1.5, false, { craft });
    return r.bias - free.bias;
  };
  const clumsy = await move(0.2), crafty = await move(1);
  assert.ok(clumsy > 0, `precondition: the clumsy driver still covers (${clumsy} m)`);
  assert.ok(crafty > clumsy * 1.5, `craft 1 moved ${crafty.toFixed(3)} m, craft 0.2 ${clumsy.toFixed(3)} m`);
});

test("#14976 R8: an aware defender covers a chaser half a second back, a dull one does not", async () => {
  const at = (awareness) => defendBias(1.5, true, { awareness }, 30);   // 30 m at 60 m/s
  assert.equal((await at(1)).side, 1, "awareness 1 (0.7 s window) covers");
  assert.equal((await at(0)).side, 0, "awareness 0 (0.35 s window) has not reacted yet");
});

// ── #5557 finding 5: a blue-flagged AI steps AWAY from the car lapping it ────
// game.js picked the yield side from room alone. A lapper 6 m back is outside
// the lapped car's room scan, so with equal room the tie went right — into a
// lapper sitting 2.5 m to the right. L mid-road, the lapper C 6 m behind and a
// lap ahead in progress; the mirror case pins that the lapper's side decides.
async function yieldBias(dx) {
  const A = g.apex;
  await g.race("monza");
  A.jump(0.1, 40, 0);
  A.headless(true);
  A.reset(0.3, 0, 0);
  const sp = 60;
  A.rivals([{ dProg: -400, dx: 0, speed: sp }, { dProg: -406, dx, speed: sp }]);   // matched speed: the gap HOLDS at 6 m, outside L's room scan
  const [L, C] = g.G.cars.filter((c) => !c.isPlayer);
  C.prog += g.G.track.total;   // a lap ahead in progress: the blue-flag case
  let yielding = 0;
  for (let i = 0; i < 12; i++) {
    L.letPassT = 10;   // past any driver's letPassDelay: the yield is live
    A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
    if (L.letPassT > 5) yielding++;
    L.speed = sp; C.speed = sp;
  }
  A.headless(false);
  return { bias: L.aiBias, yielding, gap: L.s - C.s };
}

const YIELD_M = 0.95;   // about 70 % of the 1.39 m measured; with the yield pull gone the bias is 0.05 m or less, same sign

test("a lapped car yields left when the lapper is on its right", async () => {
  const r = await yieldBias(2.5);
  assert.ok(r.yielding > 0, "the let-pass case held for the probe");
  assert.ok(r.gap > 5.5, `gap ${r.gap}: the lapper drifted inside the room scan, which hides the bug`);
  assert.ok(r.bias < -YIELD_M, `bias ${r.bias}: did not step away from the lapper`);
});

test("and right when the lapper is on its left", async () => {
  const r = await yieldBias(-2.5);
  assert.ok(r.yielding > 0, "the let-pass case held for the probe");
  assert.ok(r.gap > 5.5, `gap ${r.gap}: the lapper drifted inside the room scan, which hides the bug`);
  assert.ok(r.bias > YIELD_M, `bias ${r.bias}: did not step away from the lapper`);
});

// ── #15235: the whole blue-flag yield, nothing written by hand ───────────────
// L on Monza's start straight, the quicker C 40 m behind on the road and a lap ahead. The clock, the step
// aside and the lift must all come from the game. `noLift` holds AiDrive.letPassEase at 1: the reference run.
async function blueFlag(noLift) {
  const A = g.apex, AD = g.sandbox.AiDrive, ease = AD.letPassEase;
  await g.race("monza");
  A.jump(0.1, 40, 0);
  A.headless(true);
  A.reset(0.1, 0, 0);
  const [li, ci] = A.rivals([{ dProg: -900, dx: 0, speed: 60 }, { dProg: -940, dx: 2, speed: 66 }]);
  const L = g.G.cars[li], C = g.G.cars[ci], T = g.G.track.total, delay = AD.letPassDelay(L);
  C.prog += T;
  // updateCarLongitudinal writes L.onKerb right after the last lift: read L's target there, before the next car's step.
  let onKerb = L.onKerb, target = 0;
  Object.defineProperty(L, "onKerb", { configurable: true, enumerable: true, get: () => onKerb, set: (v) => { target = step.vmax; onKerb = v; } });
  const start = L.letPassT || 0, ticks = [];
  if (noLift) AD.letPassEase = () => 1;
  try {
    for (let i = 0; i < 240; i++) {   // 4 s
      A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
      ticks.push({ clock: L.letPassT || 0, bias: L.aiBias, dx: L.x - C.x, gap: ((L.s - C.s) % T + T) % T, target });
    }
  } finally {
    AD.letPassEase = ease;
    Object.defineProperty(L, "onKerb", { configurable: true, enumerable: true, writable: true, value: onKerb });
    A.headless(false);
  }
  return { start, delay, ticks, at: ticks.findIndex((t) => t.clock > delay) };
}

test("#15235: a lapped car left alone runs out its patience, steps away from the lapper and lifts", async () => {
  const r = await blueFlag(false), ref = await blueFlag(true);
  assert.equal(r.start, 0, "control: the clock starts at zero");
  assert.ok(r.at > 60, `letPassT never passed the ${r.delay} s patience by itself (tick ${r.at}, last ${r.ticks.at(-1).clock})`);
  assert.equal(ref.at, r.at, "control: the reference run yields on the same tick");
  const before = r.ticks[r.at - 1], after = r.ticks[r.at + 60];   // the bias slews at 3 m/s: 1 s is ample
  assert.ok(after && after.gap > 10 && after.gap < 40, `gap ${after?.gap}: the lapper must still be behind when the yield is judged`);
  assert.ok(Math.abs(before.dx) > 0.3, `dx ${before.dx}: the lapper sits to one side, so "away" has a sign`);
  const away = after.bias * Math.sign(before.dx);
  assert.ok(away > YIELD_M, `bias ${after.bias} with the lapper at dx ${-before.dx}: did not step away`);
  // Skill and pace phase are drawn per race, so each run is scaled by its own target one tick before the yield.
  const kept = (run) => run.ticks[run.at].target / run.ticks[run.at - 1].target;
  assert.ok(Math.abs(kept(ref) - 1) < 0.002, `control: with the ease at 1 the target holds across that tick (${kept(ref)})`);
  const lift = 1 - kept(r) / kept(ref);
  assert.ok(lift > 0.01, `lift ${(lift * 100).toFixed(2)} % on the first yielding tick: the top-speed target did not drop`);   // measured 1.55 %
});

// ── #14775: a car a lap DOWN close behind is no pressure ─────────────────────
async function pressure(lapsDown) {
  const A = g.apex;
  await g.race("monza");
  A.jump(0.1, 40, 0);
  A.headless(true);
  A.reset(0.3, 0, 0);
  const sp = 60;
  const [li, ci] = A.rivals([{ dProg: -400, dx: 0, speed: sp }, { dProg: -415, dx: 0, speed: sp }]);
  const L = g.G.cars[li], C = g.G.cars[ci], T = g.G.track.total;
  C.prog -= lapsDown * T;
  let near = 0;
  for (let i = 0; i < 180; i++) {
    A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
    if (Math.abs(L.prog - lapsDown * T - C.prog - 15) < 2) near++;
    L.speed = sp; C.speed = sp; C.x = L.x;
    C.prog = L.prog - 15 - lapsDown * T; C.s = ((L.s - 15) % T + T) % T;
  }
  A.headless(false);
  return { pressT: L.pressT, near };
}

test("#14775: a car a lap down held 15 m behind builds no pressure; one on the lead lap does", async () => {
  const lead = await pressure(0), lapped = await pressure(1);
  assert.equal(lead.near, 180, "control: the chaser was held 15 m behind");
  assert.equal(lapped.near, 180, "the lapped car was held 15 m behind");
  assert.ok(lead.pressT > 2.5, `lead-lap chaser: pressT ${lead.pressT}`);
  assert.equal(lapped.pressT, 0, `lapped chaser: pressT ${lapped.pressT}`);
});

// ── #16068: the car lapping us is no pressure and gets no cover ──────────────
test("#16068: an AI a lap down does not cover the line against the car lapping it", async () => {
  const cover = async (lapsUp) => {
    const A = g.apex, AD = g.sandbox.AiDrive, pull = AD.defendPull;
    await g.race("monza");
    A.jump(0.1, 40, 0);
    A.headless(true);
    A.reset(0.3, 0, 0);
    const [li, ci] = A.rivals([{ dProg: -400, dx: 0, speed: 60 }, { dProg: -415, dx: 1.2, speed: 60 }]);
    const L = g.G.cars[li], C = g.G.cars[ci], T = g.G.track.total;
    let asked = 0, covered = 0;
    AD.defendPull = (q) => { const out = pull(q); if (q.other === C) { asked++; if (out) covered++; } return out; };
    try {
      for (let i = 0; i < 60; i++) {   // 1 s: inside the shortest let-pass patience
        L.speed = 60; C.speed = 64; C.x = L.x + 1.2;
        C.prog = L.prog - 15 + lapsUp * T; C.s = ((L.s - 15) % T + T) % T;
        A.act({ steer: 0, throttle: false, brake: true }, 1 / 60, 1);
      }
    } finally { AD.defendPull = pull; A.headless(false); }
    return { asked, covered, side: L.defendSide || 0, pressT: L.pressT };
  };
  const lead = await cover(0), lapper = await cover(1);
  assert.ok(lead.covered > 0, `control: a rival for position is covered (${JSON.stringify(lead)})`);
  assert.ok(lapper.asked > 0, "the lapper was the car behind");
  assert.deepEqual([lapper.covered, lapper.side, lapper.pressT], [0, 0, 0], JSON.stringify(lapper));
});
