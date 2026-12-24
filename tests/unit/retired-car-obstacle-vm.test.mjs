/* retired-car-obstacle-vm.test.mjs — a car parked ON the road is a body (#2162).
 *
 * retireCar parks a DNF past the verge when there is room. On a street circuit
 * the wall is ~0.1 m beyond the road edge, so the car stays about 2 m on the
 * racing surface (singapore s≈50: hw 6.0, parked x 5.1). Retirements are not in
 * `ranked`, which feeds collisions and traffic, so the player and the AI drove
 * straight through a car that was drawn on track: 0 contact frames, 29.9 m/s at
 * the pass, |dx| 0.07 m. Now an on-road retirement (c.parkedOnRoad) joins the
 * collision list as a static body (no momentum or positional share), and the
 * AI holds its aim a lane clear of it (Collide.parkedAhead). Off-road
 * retirements stay ghosts, as before.
 *
 * Run: node --test tests/unit/retired-car-obstacle-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const DT = 1 / 60;
let g = null;
before(async () => { g = await createGame({ track: "singapore" }); });
after(() => { if (g) g.close(); });

// A rival retired `ahead` m up the road from the player (lap fraction `frac`,
// rival on the `xR` side), the rest of the field half a lap away.
async function parkAhead(frac = 0, ahead = 50, xR = 4) {
  const A = g.apex, G = g.G;
  await g.race("singapore");
  A.reset(frac, 30, 0); A.headless(true); A.go();
  const p = G.player, L = G.track.total;
  const r = G.cars.find((c) => !c.human && !c.isPlayer);
  r.s = (p.s + ahead) % L; r.prog = p.prog + ahead; r.x = xR;
  A.retire(G.cars.indexOf(r));
  for (const o of G.cars) if (o !== p && o !== r) { o.s = (p.s + L / 2) % L; o.prog = p.prog + L / 2; }
  const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  g.sandbox.Tracks.sample(G.track, r.s, smp);
  return { A, G, p, r, L, hw: smp.hw };
}
function laneSteer(A, xT) {
  const pr = A.probe();
  const Lk = Math.max(8, Math.min(38, pr.speed * 0.6));
  return Math.max(-1, Math.min(1, 2.2 * (Math.atan2(xT - pr.x, Lk) - pr.angle)));
}

test("singapore: a car retired with no runoff is parked on the road and flagged so", async () => {
  const { r, hw } = await parkAhead();
  assert.ok(r.retired, "retired");
  assert.ok(Math.abs(r.x) - 1.0 < hw - 0.3, `the street wall leaves no room: x ${r.x.toFixed(2)}, hw ${hw}`);
  assert.equal(r.parkedOnRoad, true);
});

test("Bahrain retirement at the road edge escalates to VSC only when the parked body overlaps the road", async () => {
  const game = await createGame({ track: "bahrain", carMeshes: false });
  try {
    const { apex: A, G, sandbox } = game;
    for (const [side, onRoad, want] of [[-1, true, 2], [1, false, 1]]) {
      A.seed(42);
      await A.race("bahrain", "day", "dry", { laps: 3 });
      A.headless(true);
      A.go();
      A.caution(true);
      A.jump(498 / G.track.total, 0, 0);
      const { rival } = A.rival(50, side * 4);
      A.retire(rival);
      const car = G.cars[rival];
      const sample = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 0 };
      sandbox.Tracks.sample(G.track, car.s, sample);
      assert.ok(Math.abs(car.x) > sample.hw, "both retirement centres are outside the white line");
      assert.equal(Math.abs(car.x) - sandbox.Collide.WCAR / 2 < sample.hw, onRoad, "only the left car's footprint reaches the road");
      assert.equal(car.parkedOnRoad, onRoad, "the collision path's actual footprint classification");

      A.jump(0.75, 0, 0);
      A.step(DT, 240);
      assert.equal(A.caution().level, 1, "both positions initially raise a local yellow");
      A.step(DT, 720);
      assert.equal(A.caution().level, want, `caution after the dwell for side ${side}`);
    }
  } finally { game.close(); }
});

test("the player driven at a car parked on the road hits it instead of passing through", async () => {
  const { A, p, r, L } = await parkAhead();
  const xPark = r.x, sPark = r.s;
  let contact = 0, minV = Infinity, through = false;
  for (let i = 0; i < 240; i++) {
    A.setInput({ throttle: p.speed < 30, steer: laneSteer(A, xPark) });
    A.step(DT, 1);
    if (p.contactT > 0) contact++;
    const d = ((r.s - p.s) % L + L) % L;
    if (d < 6 || d > L - 6) minV = Math.min(minV, p.speed);
    if (d > L / 2 && d < L - 3 && Math.abs(p.x - xPark) < 1.5) through = true;   // came out the far side in its lane
  }
  A.clearInput();
  assert.ok(contact > 0, "no contact frames against the parked car");
  assert.ok(minV < 15, `kept ${minV.toFixed(1)} m/s through a parked car`);
  assert.ok(!through, "drove out the far side of the parked car in its lane");
  assert.equal(r.x, xPark, "the parked car is static: not shoved sideways");
  assert.equal(r.s, sPark, "nor along the road");
});

// Where the AI's own line runs through the parking spot: singapore s≈2717,
// left side (x −4.5 against a parked −5.5, scanned from a lone AI lap). The
// GHOST run (parkedOnRoad cleared — what every retirement was before) is the
// control: there the AI drives through the car, so the pass below is earned.
async function aiPast(ghost) {
  const { A, G, p, r, L } = await parkAhead(2600 / g.G.track.total, 120, -4);
  if (ghost) r.parkedOnRoad = false;
  const pIdx = G.cars.indexOf(p);
  A.carRole(pIdx, { human: false });
  try {
    let contact = 0, passed = false, minDx = Infinity, vPass = 0;
    for (let i = 0; i < 900 && !passed; i++) {
      A.step(DT, 1);
      if (p.contactT > 0) contact++;
      const d = ((r.s - p.s + L / 2) % L + L) % L - L / 2;
      if (Math.abs(d) < 4.8) { minDx = Math.min(minDx, Math.abs(p.x - r.x)); vPass = p.speed; }
      if (d < -10) passed = true;
    }
    return { passed, contact, minDx, vPass };
  } finally {
    A.carRole(pIdx, { human: true });
  }
}

test("an AI whose line runs through a car parked on the road steers round it at speed", async () => {
  const ghost = await aiPast(true);
  assert.ok(ghost.passed && ghost.minDx < 2.0,
    `control: the ghost run should drive through the parked car (minDx ${ghost.minDx.toFixed(2)}) — else this test proves nothing`);
  const live = await aiPast(false);
  assert.ok(live.passed, "the AI never got past the parked car (stuck behind it?)");
  assert.equal(live.contact, 0, "the AI ran into the parked car");
  assert.ok(live.minDx >= 2.0, `the AI passed ${live.minDx.toFixed(2)} m from the parked car's centre (bodies overlap under 2.0)`);
  assert.ok(live.vPass > 15, `the AI slowed to ${live.vPass.toFixed(1)} m/s to get by`);
});

// #5539: a ROW of retirements along a street's start straight, at full speed. The aim was only
// AiDrive.minLatGap (2.2 m at Monaco) off a 2.0 m body and the racing line's slope carried the
// car past it: HUL reached x -2.65 beside a car parked at -4.50 at 59 m/s, stopped dead for 7 s
// (t 83.5 s) and two cars queued behind. The repro is the sampled field quali-pace-parity ran
// before it lifted its benched cars off the circuit: monaco, PACE 1.34, every grid slot not a
// multiple of four retired where it stands, the first racing lap and the pass that follows it.
test("monaco: the field passes a row of cars parked on the start straight without touching one", { timeout: 120000 }, async () => {
  const m = await createGame({ track: "monaco", carMeshes: false });
  try {
    const a = m.apex, G = m.G;
    a.headless(true); a.setPhysics({ pace: 1.34 });
    await m.race("monaco", "day", "dry", { laps: 3 });
    a.setPhysics({ pace: 1.34 });
    m.aiOnly();
    G.cars.forEach((c, i) => { if (!c.retired && i % 4 !== 0) a.retire(i, "bench"); });
    const parked = G.cars.filter((c) => c.retired && c.parkedOnRoad), live = G.cars.filter((c) => !c.retired);
    assert.ok(parked.length >= 6 && live.length >= 4, `the scenario: ${parked.length} parked on the road, ${live.length} racing`);
    const L = G.track.total;
    let contact = 0, stopped = 0, minDx = Infinity, passes = 0, t = 0;
    const was = live.map(() => false);
    for (let f = 0; f < 100 * 60; f++) {
      m.step(1, DT); t += DT;
      if (t < 8) continue;   // off the grid first: the launch is not a pass
      live.forEach((c, i) => {
        let near = false;
        for (const p of parked) {
          const d = ((p.s - c.s + L / 2) % L + L) % L - L / 2;
          if (Math.abs(d) < 5.6) { near = true; minDx = Math.min(minDx, Math.abs(c.x - p.x)); }
        }
        if (near && !was[i]) passes++;
        was[i] = near;
        if (near && c.contactT > 0) contact++;
        if (c.speed < 1 && !c.inPit && !c.inPitLane) stopped++;
      });
    }
    assert.ok(passes >= live.length * 6, `the field came past the row: ${passes} car-by-car passes`);
    assert.equal(contact, 0, "contact frames beside a parked car");
    assert.equal(stopped, 0, "frames a racing car spent stopped on the road");
    assert.ok(minDx >= 2.0, `closest pass ${minDx.toFixed(2)} m centre to centre (bodies overlap under 2.0)`);
  } finally { m.close(); }
});

// #14775: a retirement 45 m BEYOND a stopped player won the hazard pick outright, so the AI steered for
// the far car and drove into the near one. Several approaches, because a single one can miss by luck.
for (const at of [45, -30]) test(`#14775: monaco, an AI misses a stopped player and a retired car parked ${Math.abs(at)} m ${at > 0 ? "beyond" : "short of"} them`, { timeout: 120000 }, async () => {
  const m = await createGame({ track: "monaco", carMeshes: false });
  try {
    const { apex: A, G } = m, hits = [];
    let wrecks = 0;
    for (const px of [-2, 0, 2]) for (const dx of [-1, 1]) {
      await m.race("monaco");
      A.seed(1); A.headless(true); A.reset(0.3, 35, px);
      const [ai, wreck] = A.rivals([{ dProg: Math.min(at, 0) - 90, dx, speed: 35 }, { dProg: at, dx: 4 - px, speed: 0 }]);
      A.retire(wreck);
      if (G.cars[wreck].parkedOnRoad) wrecks++;
      let hit = false;
      for (let i = 0; i < 8 * 60 && !hit; i++) {
        A.jump(0.3, 0, px);
        A.act({ steer: 0, throttle: false, brake: false }, DT, 1);
        hit = G.player.contactT > 0 || G.cars[ai].contactT > 0;
      }
      if (hit) hits.push(`px ${px} dx ${dx}`);
    }
    assert.equal(wrecks, 6, "control: every wreck is parked on the road");
    assert.deepEqual(hits, [], "the AI hit a standing car");
  } finally { m.close(); }
});
