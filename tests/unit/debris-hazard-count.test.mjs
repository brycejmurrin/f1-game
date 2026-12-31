/* debris-hazard-count.test.mjs — #14892 member 1: the counts that raise the flags.
 * The shipped DebrisPools.hazards() (js/physics/debris-pools.js) over shards its own spawn path
 * placed, on a really built circuit; race-control.test.mjs hands the machine made-up counts.
 * Only the Rapier bodies are stand-ins: a position and an asleep flag, all hazards() reads.
 * Run: node --test tests/unit/debris-hazard-count.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

const require = createRequire(import.meta.url);
const { Tracks } = require("../../tools/lib/track-build-vm.cjs").buildContext();
const track = Tracks.build(Tracks.LIST.find((d) => d.id === "monza"));
const SPLITS = track.def.sectors && track.def.sectors.length === 2 ? track.def.sectors : [1 / 3, 2 / 3];
/** The arc (m) in the middle of a sector. */
const midOf = (sector) => { const e = [0, ...SPLITS, 1]; return (e[sector] + e[sector + 1]) / 2 * track.total; };

/** Evaluate one shipped script; its top-level const is then readable by name in the context. */
function load(file, globals) {
  const ctx = withM4(vm.createContext({ Math, PhysicsConsts, ...globals }));
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  return ctx;
}

/** A desc whose builder calls all chain. */
const desc = () => new Proxy({}, { get: (_t, _k, self) => () => self });

function rig({ track: tr = track, marbles = 0, cones = null } = {}) {
  const bodies = [];
  const world = {
    createRigidBody() {
      const b = { p: { x: 0, y: 0, z: 0 }, asleep: false, on: false, translation: () => b.p, isSleeping: () => b.asleep,
        setTranslation(v) { b.p = { x: v.x, y: v.y, z: v.z }; }, setEnabled(on) { b.on = on; },
        setLinvel() {}, setAngvel() {}, setRotation() {} };
      bodies.push(b);
      return b;
    },
    createCollider: () => ({ handle: 0, setActiveEvents() {}, setContactForceEventThreshold() {} }),
  };
  const cars = [0, 1, 2].map((num) => ({ num, s: 0, x: 0, speed: 0 }));
  const G = { track: tr, cars, player: cars[0] };
  const P = vm.runInContext("DebrisPools", load("js/physics/debris-pools.js", { Tracks })).create({
    G, world, RAPIER: { RigidBodyDesc: { dynamic: desc }, ColliderDesc: { cuboid: desc }, ActiveEvents: {} },
    tick: 1, capFor: () => 48, marbleCapFor: () => marbles,
    furnCapFor: () => (cones ? cones.length : 0), furnList: cones, furnTrack: tr.def.id, FORCE_MIN: 1, posed() {} });
  P.build(tr, cars);

  /** Spawn what `hit` queues at arc s, and return the bodies it woke. */
  const shed = (s, hit) => {
    for (const c of cars) c.s = s;
    const before = new Set(bodies.filter((b) => b.on));
    hit(P, cars);
    P.spawnQueued(tr, 1 / 60);
    return bodies.filter((b) => b.on && !before.has(b));
  };
  return { P: Object.assign({}, P, { bodies }), shed };
}

const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
/** Seat a body at arc s, `lat` m right of the centreline, `up` m above the road. */
function seat(body, s, { lat = 0, up = 0.05, asleep = true } = {}) {
  Tracks.sample(track, s, smp);
  const rl = Math.hypot(smp.r[0], smp.r[2]) || 1;
  body.setTranslation({ x: smp.p[0] + smp.r[0] / rl * lat, y: smp.p[1] + up, z: smp.p[2] + smp.r[2] / rl * lat });
  body.asleep = asleep;
}

/** Four settled shards of a two-car hit in sector 2, one unattributed in sector 3, and four that must not count. */
function staged() {
  const { P, shed } = rig();
  const s = midOf(1);
  const pile = shed(s, (p, cars) => p.carImpact(cars[0], cars[1], 40));
  assert.equal(pile.length, 8, "a hard two-car hit sheds eight shards");
  Tracks.sample(track, s, smp);
  const hw = smp.hw;
  for (let i = 0; i < 4; i++) seat(pile[i], s + i, { lat: i - 1.5 });
  seat(pile[4], s, { asleep: false });            // still moving
  seat(pile[5], s, { asleep: false, lat: 1 });    // still moving
  seat(pile[6], s, { lat: hw + 3 });              // at rest off the road
  seat(pile[7], s, { up: 4 });                    // in the air
  const loose = shed(midOf(2), (p) => p.burst(1, 0.1));
  assert.equal(loose.length, 2);
  seat(loose[0], midOf(2));
  seat(loose[1], midOf(2), { asleep: false });
  return P;
}

test("hazards() counts only shards at rest on the road, in their own sector", () => {
  const h = staged().hazards();
  assert.deepEqual([...h.sectors], [0, 4, 1]);
  assert.equal(h.total, 5);
  assert.equal(h.redTotal, 4, "the shard no car is named for never counts towards a red");
  assert.equal(h.worst.sector, 1);
  assert.equal(h.worst.count, 4);
  assert.ok(Math.abs(h.worst.frac - midOf(1) / track.total) < 0.002, `worst.frac ${h.worst.frac}`);
});

test("one car's shards never count towards a red flag; a second car's make them all count", () => {
  const { P, shed } = rig();
  const s = midOf(0);
  const own = shed(s, (p, cars) => p.wallImpact(cars[0], 1, 20));
  own.forEach((b, i) => seat(b, s + i * 0.3));
  assert.ok(own.length >= 2);
  assert.deepEqual([P.hazards().total, P.hazards().redTotal], [own.length, 0]);
  const other = shed(s, (p, cars) => p.wallImpact(cars[1], 1, 20));
  other.forEach((b, i) => seat(b, s + i * 0.3));
  const n = own.length + other.length;
  assert.deepEqual([P.hazards().total, P.hazards().redTotal], [n, n]);
});

test("those counts, handed to RaceControl, raise a yellow in that sector", () => {
  const P = staged();
  const RC = vm.runInContext("RaceControl", load("js/race/race-control.js",
    { DebrisWorld: { active: () => true, hazards: P.hazards } }));
  const rc = RC.create({ state: "race", ranked: [],
    netPlay: { active: () => false, ownsRaceControl: () => true, reportCaution() {} },
    store: { get: (k, d) => (k === "caution" ? true : d), set() {} } });
  for (let i = 0; i < 60; i++) rc.update(1 / 60);
  const flag = rc.info();
  assert.equal(flag.label, "YELLOW");
  assert.equal(flag.sector, 1);
  assert.equal(flag.total, 5);
});

// #16055: Tracks.sample's p[1] is the centreline. Zandvoort's banking lifts the road edge about 2 m off it, more
// than HAZARD_Y_TOL: bodies spawned under (or over) the road, and a shard at rest near the edge raised no flag.
test("on a banked corner every pool spawns on the road under it, and a resting shard is counted (#16055)", () => {
  const banked = Tracks.build(Tracks.LIST.find((d) => d.id === "zandvoort"));
  const L = banked.total;
  const roadY = (s, lat) => { Tracks.sample(banked, s, smp); return smp.p[1] + (Tracks.banking(banked, s, lat)?.dy || 0); };
  let s = 0, best = 0;
  for (let q = 0; q < L; q += 5) {
    Tracks.sample(banked, q, smp);
    const dy = Math.abs(Tracks.banking(banked, q, smp.hw * 0.9)?.dy || 0);
    if (dy > best) { best = dy; s = q; }
  }
  assert.ok(best > 1.6, `anti-vacuity: the bank lifts the edge ${best.toFixed(2)} m`);
  Tracks.sample(banked, s, smp);
  const edge = smp.hw * 0.9;
  for (const x of [edge, -edge]) {
    const { P, shed } = rig({ track: banked, marbles: 8, cones: [{ s, x }] });
    const height = (b) => {   // above the road at the body's own lateral, at the arc it was placed from
      Tracks.sample(banked, s, smp);
      const rl = Math.hypot(smp.r[0], smp.r[2]) || 1;
      const lat = ((b.p.x - smp.p[0]) * smp.r[0] + (b.p.z - smp.p[2]) * smp.r[2]) / rl;
      return b.p.y - roadY(s, lat);
    };
    const cone = P.bodies[P.bodies.length - 1];
    assert.ok(Math.abs(height(cone) - 0.24) < 0.02, `cone at x ${x.toFixed(1)}: ${height(cone)}`);
    const shards = shed(s, (p, cars) => { cars[0].x = x; p.wallImpact(cars[0], Math.sign(x), 20); });
    assert.ok(shards.length >= 2);
    for (const b of shards) assert.ok(height(b) > 0.3 && height(b) < 0.9, `shard at x ${x.toFixed(1)}: ${height(b)}`);
    const marbles = shed(s, (p, cars) => {
      cars[0].x = x;
      for (let i = 0; i < 200; i++) p.tyreMarble(cars[0], { lock: 1, slip: 0, speed: 40 });
    });
    assert.ok(marbles.length >= 2);
    for (const b of marbles) assert.ok(Math.abs(height(b) - 0.12) < 0.02, `marble at x ${x.toFixed(1)}: ${height(b)}`);
    for (const b of shards) {   // come to rest on the road where the impact was
      Tracks.sample(banked, s, smp);
      const rl = Math.hypot(smp.r[0], smp.r[2]) || 1;
      b.setTranslation({ x: smp.p[0] + smp.r[0] / rl * x, y: roadY(s, x) + 0.05, z: smp.p[2] + smp.r[2] / rl * x });
      b.asleep = true;
    }
    assert.equal(P.hazards().total, shards.length, `resting shards at x ${x.toFixed(1)} count`);
  }
});
