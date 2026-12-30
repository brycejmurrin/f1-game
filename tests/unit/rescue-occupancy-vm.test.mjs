/* rescue-occupancy-vm.test.mjs — a rescue never lands on another car (#5775 R5).
 *
 * rescuePlayer keeps the car's arc position and used to set x = 0 blind: onto a car
 * stopped on the line (Monza, hunt 2026-11-18: shoved 1.76 m sideways in the same
 * step; Monaco: four rescues in 21 s, each ending nose to tail at 0 m/s). Now
 * Collide.rescueX picks centre, else a car's width to either side, clear of every car
 * within a length and a half of arc; the world position follows the chosen x.
 *
 * Run: node --test tests/unit/rescue-occupancy-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

test("Collide.rescueX: centre when clear, else a car's width aside, never onto a car", () => {
  const C = g.sandbox.Collide, L = 5000, W = C.WCAR, hw = 6;
  const me = { s: 100, x: 3 };
  assert.equal(C.rescueX(me, [me], L, hw), 0, "alone: the centre, as before");
  assert.equal(C.rescueX(me, [me, { s: 130, x: 0 }], L, hw), 0, "a car 30 m up the road does not move the rescue");
  const block = { s: 102, x: 0.3 };
  const x1 = C.rescueX(me, [me, block], L, hw);
  assert.ok(Math.abs(x1 - block.x) >= W, "clear of a car stopped on the line: " + x1);
  assert.ok(x1 > 0, "the side the car came off is tried first");
  const x2 = C.rescueX(me, [me, block, { s: 99, x: x1 }], L, hw);
  assert.ok(x2 < 0 && Math.abs(x2 - block.x) >= W, "that side taken too: the other side: " + x2);
  assert.ok(Math.abs(x2) + W / 2 < hw, "still on the road");
  const wrap = { s: 2, x: 3 };
  assert.ok(C.rescueX(wrap, [wrap, { s: L - 2, x: 0 }], L, hw) !== 0, "the arc window wraps at the line");
  assert.equal(C.rescueX(me, [me, { s: 101, x: 0, finished: true }], L, hw), 0, "a finished car has left the race");
});

// #6480 K3: with the centre and both side slots taken the rescue returned the centre, onto the
// middle car (the blind drop R5 removed). Now it takes the clearest point across the usable road.
test("Collide.rescueX: all three slots taken, clear road at the edge is used, never a car (#6480 K3)", () => {
  const C = g.sandbox.Collide, L = 5000, W = C.WCAR, hw = 7.5;
  const me = { s: 100, x: 3 }, off = Math.min(W + 1, hw - W / 2 - 0.3);
  const row = [me, { s: 101, x: 0 }, { s: 99, x: off }, { s: 100.5, x: -off }];
  const x = C.rescueX(me, row, L, hw);
  for (const o of row.slice(1)) assert.ok(Math.abs(x - o.x) >= W, `landed within a car width of the car at x ${o.x}: x ${x}`);
  assert.ok(Math.abs(x) + W / 2 <= hw, "still on the road: " + x);
  assert.ok(x > 0, "the side the car came off wins a tie: " + x);
  // A road with no clear gap: the least-crowded spot, not the centre car.
  const narrow = 5, o2 = Math.min(W + 1, narrow - W / 2 - 0.3);
  const row2 = [me, { s: 101, x: 0 }, { s: 99, x: o2 }, { s: 100.5, x: -o2 }];
  const x2 = C.rescueX(me, row2, L, narrow);
  const gap = (xx) => Math.min(...row2.slice(1).map((o) => Math.abs(xx - o.x)));
  assert.ok(gap(x2) > 1, "the clearest point, well off every car: gap " + gap(x2) + " at x " + x2);
  assert.ok(Math.abs(x2) + W / 2 <= narrow, "still on the road: " + x2);
  // No room to move across at all (half-width under a car and a margin): the centre, as on base.
  assert.equal(C.rescueX(me, row2, L, 1.2), 0, "a road too narrow for a side slot keeps the centre");
});

test("rescuePlayer beside a car stopped on the line puts the player clear of it, world position matching", async () => {
  const A = g.apex, G = g.G;
  await g.race("monza");
  A.reset(0.3, 30, 0); A.headless(true); A.go();
  const p = G.player, L = G.track.total;
  const r = G.cars.find((c) => !c.human && !c.isPlayer);
  for (const o of G.cars) if (o !== p) { o.s = (p.s + L / 2) % L; o.prog = p.prog + L / 2; }
  r.s = (p.s + 2.5) % L; r.prog = p.prog + 2.5; r.x = 0; r.speed = 0;   // the hunt's Monza row: a car 2.5 m ahead on the line
  p.x = 4;
  G.rescuePlayer(p);
  assert.ok(Math.abs(p.x - r.x) >= g.sandbox.Collide.WCAR, "rescued clear of the stopped car, not onto it: x " + p.x);
  const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  g.sandbox.Tracks.sample(G.track, p.s, smp);
  const rl = Math.hypot(smp.r[0], smp.r[2]) || 1;
  const ex = smp.p[0] + smp.r[0] / rl * p.x, ez = smp.p[2] + smp.r[2] / rl * p.x;
  assert.ok(Math.hypot(p.px - ex, p.pz - ez) < 1e-6, "world position follows the chosen x");
  assert.equal(p.xVis, p.x, "the drawn offset matches");
  // Nothing in the way: the centre line, as before.
  r.s = (p.s + L / 2) % L; p.x = 4;
  G.rescuePlayer(p);
  assert.equal(p.x, 0, "clear road: rescued to the centre");
});

// #6546 P3: the rescue is for a car going NOWHERE. A driver pulling away across the grass from rest sits under
// the beached gate for seconds while it climbs; it was teleported to the centreline at 3 s (Monza, x = +12, full
// throttle: 2.3 -> 4.6 -> 6.7 m/s at 1/2/3 s, then x ~ 0.6). Every OVERALL SPEED: the gate and the gain test are
// both PACE-scaled. A car held at the grass floor (the wrong-way-in-the-run-off case) is still rescued.
test("a car pulling away on the grass is not rescued while it gains speed; one held at the floor still is (#6546 P3)", async () => {
  const A = g.apex, G = g.G, pace0 = G.PACE;
  const park = (p) => { const L = G.track.total; for (const o of G.cars) if (o !== p) { o.s = (p.s + L / 2) % L; o.prog = p.prog + L / 2; } };
  try {
    for (const pace of [0.44, 0.84, 1.34]) {
      G.PACE = pace; A.reset(0.3, 0, 12); A.headless(true); A.go();
      const p = G.player; park(p);
      A.setInput({ throttle: true, steer: 0 });
      const v = [];
      for (let t = 1; t <= 6; t++) { g.step(60); v.push(p.speed); assert.equal(p.rescueLastT, null, `PACE ${pace}: rescued at ${t} s while pulling away (x ${p.x.toFixed(1)}, v ${v.map((s) => s.toFixed(1))})`); }
      assert.ok(p.offroad || p.x > 6, `PACE ${pace}: the car is still out in the run-off, not back on the road`);
      assert.ok(v[2] > v[0] + 1 && v[0] > 0.5, `PACE ${pace}: it really was climbing: ${v.map((s) => s.toFixed(1))}`);
    }
    // Held at the grass floor, gas down, going nowhere: rescued as before.
    G.PACE = 0.84; A.reset(0.3, 0, 12); A.headless(true); A.go();
    const p = G.player; park(p);
    A.setInput({ throttle: true, steer: 0 });
    const floor = 10.8 * 0.84 * 0.95;
    for (let i = 0; i < 360 && p.rescueLastT == null; i++) { p.x = 12; p.speed = floor; g.step(1); }
    assert.ok(p.rescueLastT != null, "a car stuck at the grass floor is still rescued");
  } finally { G.PACE = pace0; }
});

// #6877 P4/P5/P6: reset leaks — RECOVER and the red-flag re-grid reuse the car object.
test("rescuePlayer clears the spin's visual/slip state and the off-track strike latch (#6877 P4)", async () => {
  const A = g.apex, G = g.G;
  await g.race("monza"); A.reset(0.3, 30, 0); A.headless(true); A.go();
  const p = G.player;
  p.yawVis = 0.7; p.steerVis = 0.5; p.skidIntensity = 0.9; p.wheelLock = 0.6; p.towing = 0.4; p.offCut = true;
  G.rescuePlayer(p);
  for (const k of ["yawVis", "steerVis", "skidIntensity", "wheelLock", "towing"]) assert.equal(p[k], 0, k);
  assert.equal(p.offCut, false, "offCut");
});

test("red-flag re-grid clears offCut and cools the brake discs (#6877 P5, P6)", async () => {
  const A = g.apex, G = g.G;
  await g.race("monza"); A.reset(0.3, 30, 0); A.headless(true); A.go();
  const p = G.player, T = g.sandbox.WheelState;
  p.offCut = true; p.offT = -2; p.brakeTF = 900; p.brakeTR = 880; p.brakeFade = 0.7;
  assert.ok(A.redFlag(), "re-grid ran");
  const c = G.player;
  assert.equal(c.offCut, false, "offCut");
  assert.ok(c.brakeTF <= 100.001 && c.brakeTR <= 100.001, `discs ambient: ${c.brakeTF}/${c.brakeTR}`);
  assert.equal(c.brakeFade, 1);
  assert.equal(typeof T.resetThermal, "function");
});

test("an AI rescue leaves room for a sideways player at the same arc (#15453)", async () => {
  const { apex: A, G } = g;
  await g.race("monza");
  for (const yaw of [0, Math.PI / 2, -Math.PI / 2]) {
    A.reset(0.3, 0, 2.65, 1); A.headless(true); A.go();
    const p = G.player, i = G.cars.findIndex(c => !c.human && !c.isPlayer);
    const ai = G.cars[i];
    p.head += yaw;
    A.step(1 / 60, 1);   // let the game derive contact yaw from the player's heading
    assert.ok(Math.abs(Math.abs(p.yawVis) - Math.abs(yaw)) < 1e-6);
    A.aiPlace(i, 0.3, 0, -5);
    ai.rescueT = 99;   // force the road rescue this tick
    A.step(1 / 60, 1);
    assert.equal(ai.rescueT, 0, "rescue fired");
    assert.equal(p.contactT, 0, "rescue caused contact at yaw " + yaw);
    assert.ok(Math.abs(p.x - 2.65) < 1e-6, "player was shoved");
    assert.equal(ai.x, yaw ? -3 : 0, "centre only when the player fits beside it");
  }
});
