/* collide-sweep-teleport.test.mjs — the swept contact pass after a teleport (#7635, #7613 rows 2-4).
 * The real collide.js in a Node VM. Each test names the defect it pins; every one failed on 0775efa5. */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource, symbolSource } from "../helpers/game-source.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const root = new URL("../../", import.meta.url);
function setup() {
  const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
    Log: { info() {}, enabled() { return false; } },
    IncidentSim: { owns: () => false, notifyCar: () => {} },
    DebrisWorld: { active: () => false }, Tracks: { wallAt: () => 100 } });
  for (const path of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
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

// The game.js half: every teleport path forgets the car's sweep history.
test("rescuePlayer, the AI rescue and retireCar call collide.forgetMotion", () => {
  assert.match(symbolSource("function rescuePlayer(") + symbolSource("function retireCar("), /forgetMotion\(c\)[^]*forgetMotion\(c\)/);
  const src = gameSource(), at = src.indexOf("// back onto the track, clear of every car");
  assert.match(src.slice(at, src.indexOf("c.rescueT = 0;", at)), /collide\.forgetMotion\(c\)/, "AI rescue");
});
