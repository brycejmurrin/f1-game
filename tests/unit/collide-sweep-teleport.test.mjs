/* collide-sweep-teleport.test.mjs — the swept contact pass after a teleport (#7635, #7613 rows 2-4) and its arc broadphase (#7931 m8).
 * The real collide.js in a Node VM. Each test names the defect it pins; every one failed on 0775efa5. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource, symbolSource } from "../helpers/game-source.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const root = new URL("../../", import.meta.url);
function setup(math = Math) {
  const ctx = vm.createContext({ PhysicsConsts, Math: math, Number, Object, WeakMap,
    Log: { info() {}, enabled() { return false; } },
    IncidentSim: { owns: () => false, notifyCar: () => {} },
    DebrisWorld: { active: () => false }, Tracks: { wallAt: () => 100 } });
  for (const path of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
    vm.runInContext(readFileSync(new URL(path, root), "utf8"), ctx, { filename: absSrc(path) });
  const Collide = vm.runInContext("Collide", ctx);
  const G = { track: { total: 1000 }, player: null, netPlay: { owns: () => false }, PACE: 1, pace: { k: 1 }, raceT: 0,
    wrapS: (s) => (s % 1000 + 1000) % 1000, worldFromTrack: (s, x) => ({ x, z: s }) };
  return { collision: Collide.create(G, () => {}), G };
}
const car = (prog, speed, x = 0) => ({ prog, s: prog, x, speed, human: false, yawVis: 0 });
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// Row 2: a 5.2 m lateral jump is under the sweep's 6 m teleport gate, so a rescue that
// carried a car across another was "motion", and the TOI rollback put it back beside
// the car it was rescued past. forgetMotion is the rescue's way to say "not motion".
test("a rescue past a car keeps its rescued pose (forgetMotion)", () => {
  const { collision, G } = setup(), a = car(100, 0, -2.6), b = car(100, 0, 0);
  collision.resolveCollisions([a, b], 1 / 60);
  a.x = 2.6; G.raceT = 1 / 60;   // the rescue: across b, clear of it at the end
  assert.equal(typeof collision.forgetMotion, "function", "Collide instance exports forgetMotion");
  collision.forgetMotion(a);
  collision.resolveCollisions([a, b], 1 / 60);
  close(a.x, 2.6); close(b.x, 0);
});
// Anti-vacuity: without forgetMotion the same jump IS swept (the defect's mechanism).
test("anti-vacuity: the same jump without forgetMotion is rolled back", () => {
  const { collision, G } = setup(), a = car(100, 0, -2.6), b = car(100, 0, 0);
  collision.resolveCollisions([a, b], 1 / 60);
  a.x = 2.6; G.raceT = 1 / 60;
  collision.resolveCollisions([a, b], 1 / 60);
  assert.ok(a.x < 0, `swept back to b's left: a.x ${a.x}`);
});

// Row 3: a retirement is a static body (sepShares gives it no share), but the
// rollback moved it anyway: a car parked on the verge was dragged back toward the line.
test("a retired car's park move is never rolled back by the sweep", () => {
  const { collision, G } = setup(), a = car(100, 0, 0), b = car(100, 0, -2.6);
  collision.resolveCollisions([a, b], 1 / 60);
  b.retired = true; b.x = 2.6; G.raceT = 1 / 60;   // retireCar's park pose, no motion reset
  collision.resolveCollisions([a, b], 1 / 60);
  close(b.x, 2.6); close(b.prog, 100);
});

// Review of #7647: a mover sweeping into a retiree that carries a STALE motion entry must
// stop at the retiree's real (parked) pose: the retiree is static, so its TOI motion is zero.
test("a mover sweeping into a teleported retiree stops at its parked pose", () => {
  const { collision, G } = setup(), a = car(0, 600), b = car(9, 0, -3);
  collision.resolveCollisions([a, b], 0.03);
  b.retired = true; b.x = 0;   // parked in a's path, no motion reset
  a.prog = a.s = 18; G.raceT = 0.03;
  collision.resolveCollisions([a, b], 0.03);
  close(b.x, 0); close(b.prog, 9);
  assert.ok(a.prog <= 9 - 4.8 + 1e-6, `tunnelled into the retiree: a.prog ${a.prog}`);
});

// Row 4: the swept pass ran before the human's per-step punt budget was reset, so a
// swept shunt was capped by the PREVIOUS step's spend: a spent budget = no punt at all.
test("a swept punt gets this step's budget, not the last step's leftover", () => {
  const { collision, G } = setup(), h = car(10, 10), b = car(0, 600);
  h.human = true;
  collision.resolveCollisions([h, b], 0.03);
  h.prog = h.s = 10.3; b.prog = b.s = 18; G.raceT = 0.03;   // b crossed h between steps
  h._puntGot = 1e9;   // the previous step spent the whole budget
  collision.resolveCollisions([h, b], 0.03);
  assert.ok(h.prog > b.prog, `tunnelled: h ${h.prog}, b ${b.prog}`);
  assert.ok(h.speed > 10 + 1, `swept punt capped by last step's spend: h.speed ${h.speed}`);
  assert.ok(h.speed <= 10 + 2 * 8 + 1e-6, `punt above the per-step cap: h.speed ${h.speed}`);
});

// #11365 R3: the sweep had no finished-pair skip, while both discrete solvers do ("coasting home"), so two
// finishers closing over 1 m in a step took the full oriented response: impulse, collideFx, debris, incident.
function finishedPair(finished) {
  let fx = 0;
  const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
    Log: { info() {}, enabled() { return false; } },
    IncidentSim: { owns: () => false, notifyCar: () => {} },
    DebrisWorld: { active: () => false }, Tracks: { wallAt: () => 100 } });
  for (const path of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
    vm.runInContext(readFileSync(new URL(path, root), "utf8"), ctx, { filename: absSrc(path) });
  const G = { track: { total: 1000 }, player: null, netPlay: { owns: () => false }, PACE: 1, pace: { k: 1 }, raceT: 0,
    wrapS: (s) => (s % 1000 + 1000) % 1000, worldFromTrack: (s, x) => ({ x, z: s }) };
  const collision = vm.runInContext("Collide", ctx).create(G, () => { fx++; });
  const a = car(0, 600), b = car(9, 0);
  a.finished = b.finished = finished;
  collision.resolveCollisions([a, b], 0.03);
  a.prog = a.s = 18; G.raceT = 0.03;   // a crossed b in one step: the sweep's case
  collision.resolveCollisions([a, b], 0.03);
  return { a, b, fx };
}
test("#11365 R3: two finished cars are never swept into each other", () => {
  const { a, b, fx } = finishedPair(true);
  assert.equal(a.speed, 600); assert.equal(b.speed, 0);
  assert.equal(fx, 0, "no collideFx between finishers");
  close(a.prog, 18); close(b.prog, 9);
});
test("anti-vacuity: the same crossing between racing cars is swept, with FX", () => {
  const { a, b, fx } = finishedPair(false);
  assert.ok(a.prog < b.prog, `tunnelled: a ${a.prog}, b ${b.prog}`);
  assert.ok(a.speed < 600 && fx > 0, `no response: a.speed ${a.speed}, fx ${fx}`);
});

// The game.js half: every teleport path forgets the car's sweep history.
test("rescuePlayer, the AI rescue and retireCar call collide.forgetMotion", () => {
  assert.match(symbolSource("function rescuePlayer(") + symbolSource("function retireCar("), /forgetMotion\(c\)[^]*forgetMotion\(c\)/);
  const src = gameSource(), at = src.indexOf("// back onto the track, clear of every car");
  assert.match(src.slice(at, src.indexOf("c.rescueT = 0;", at)), /collide\.forgetMotion\(c\)/, "AI rescue");
});

// #7931 m8 — the sweepContacts arc broadphase. A/B against the same source with the broadphase forced off (the
// full all-pairs walk): the bucketed walk must leave every car bit-identical, the lap seam included.
const GATE = "let bucketed = ranked.length > 12 &&";
const L = 1000;
function setupAB(broadphase) {
  const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
    Log: { info() {}, enabled() { return false; } },
    IncidentSim: { owns: () => false, notifyCar: () => {} },
    DebrisWorld: { active: () => false }, Tracks: { wallAt: () => 100 } });
  for (const path of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"]) {
    let src = readFileSync(new URL(path, root), "utf8");
    if (path.endsWith("collide.js") && !broadphase) {
      const off = src.replace(GATE, "let bucketed = false &&");
      assert.notEqual(off, src, "the broadphase gate this test switches is in collide.js");
      src = off;
    }
    vm.runInContext(src, ctx, { filename: absSrc(path) });
  }
  const G = { track: { total: L }, player: null, netPlay: { owns: () => false }, PACE: 1, pace: { k: 1 }, raceT: 0,
    wrapS: (s) => (s % L + L) % L, worldFromTrack: (s, x) => ({ x, z: s }) };
  return { collision: vm.runInContext("Collide", ctx).create(G, () => {}), G };
}
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
// Packs of cars round the lap (one straddling the seam) at racing speeds, some fast enough to tunnel.
function field(seed, n) {
  const r = rng(seed), cars = [];
  const packs = [L - 6, 180, 420, 760];
  for (let i = 0; i < n; i++) {
    const s = ((packs[i % packs.length] + r() * 14 - 7) % L + L) % L;
    cars.push({ prog: s, s, x: r() * 6 - 3, speed: 20 + r() * 70, human: i === 3, yawVis: (r() - .5) * .4 });
  }
  return cars;
}
function run(broadphase, seed, n, steps, dt) {
  const { collision, G } = setupAB(broadphase), cars = field(seed, n), r = rng(seed ^ 0x9e37), moves = [];
  for (let k = 0; k < steps; k++) {
    collision.resolveCollisions(cars, dt);
    G.raceT += dt;
    for (const c of cars) {
      // Every 7th step one car lunges 4-9 m (the tunnelling case the sweep exists for); the rest drive on.
      const lunge = k % 7 === 3 && c === cars[(k * 5) % n] ? 4 + r() * 5 : 0;
      const d = c.speed * dt + lunge;
      c.prog += d; c.s = G.wrapS(c.s + d); c.x += (r() - .5) * .6;
    }
    moves.push(cars.map(c => c.prog));
  }
  return { cars: cars.map(c => ({ prog: c.prog, s: c.s, x: c.x, speed: c.speed, contactT: c.contactT })), moves };
}

test("bucketed sweep is bit-identical to the all-pairs walk on crowded fields (seam pack included)", () => {
  let contacts = 0;
  for (const [seed, n, dt] of [[1, 16, 1 / 60], [7, 20, 1 / 30], [42, 22, 0.05], [99, 13, 1 / 60]]) {
    const on = run(true, seed, n, 120, dt), off = run(false, seed, n, 120, dt);
    assert.deepEqual(on, off, `seed ${seed}, ${n} cars, dt ${dt}`);
    contacts += on.cars.filter(c => c.contactT > 0).length;
  }
  assert.ok(contacts > 0, "anti-vacuity: the packs made contact");
});

test("#7125 tow/blocker budgets are read from PhysicsConsts (34 / 4 / 2.2 / 22)", () => {
  assert.equal(PhysicsConsts.TOW_RANGE, 34);
  assert.equal(PhysicsConsts.TOW_HALF_W, 4);
  assert.equal(PhysicsConsts.BLOCKER_HALF_W, 2.2);
  assert.equal(PhysicsConsts.BRAKE, 22);
});

test("a tunnelling pair at the end of a 16-car order, across the lap seam, is still swept", () => {
  for (const broadphase of [true, false]) {
    const { collision, G } = setupAB(broadphase), cars = [];
    for (let i = 0; i < 14; i++) cars.push({ prog: 100 + i * 50, s: 100 + i * 50, x: 0, speed: 0, human: false, yawVis: 0 });
    const a = { prog: L - 4, s: L - 4, x: 0, speed: 600, human: false, yawVis: 0 }, b = { prog: L + 3, s: 3, x: 0, speed: 0, human: false, yawVis: 0 };
    cars.push(a, b);
    collision.resolveCollisions(cars, 0.03);
    a.prog = L + 12; a.s = 12; G.raceT = 0.03;   // a crossed b and the line in one step
    collision.resolveCollisions(cars, 0.03);
    assert.ok(a.prog < b.prog, `broadphase ${broadphase}: a tunnelled through b (a ${a.prog}, b ${b.prog})`);
  }
});

test("the sweep defers wrapping headings until a pair reaches the contact test but keeps the twist fallback", () => {
  let wraps = 0;
  const math = Object.create(Math);
  math.round = d => { wraps++; return Math.round(d); };   // M4.wrapDelta's period reduction
  const { collision, G } = setup(math);
  const cars = Array.from({ length: 22 }, (_, i) => car(40 * i, 50));
  collision.resolveCollisions(cars, 1 / 60);
  for (const c of cars) { c.prog += 0.8; c.s = c.prog; }
  G.raceT += 1 / 60;
  wraps = 0;
  collision.resolveCollisions(cars, 1 / 60);
  assert.equal(wraps, 0, "no heading change in the spaced field");

  // A sideways body sweeps out to x=2.4. After a quarter turn the fallback
  // uses axis-aligned boxes, which clear the rival at x=2.5.
  function crossing(endAngle) {
    const { collision, G } = setup();
    const a = car(0, 600), b = car(9, 0, 2.5);
    a.human = true; a.yawVis = Math.PI / 2;
    collision.resolveCollisions([a, b], 0.03);
    a.prog = a.s = 18; a.yawVis = endAngle; G.raceT = 0.03;
    collision.resolveCollisions([a, b], 0.03);
    return a.prog;
  }
  assert.ok(crossing(Math.PI / 2) < 9, "a steady sideways body reaches the rival");
  assert.equal(crossing(0), 18, "a turning body uses the axis-aligned fallback");
});
