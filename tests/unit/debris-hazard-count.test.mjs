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

function rig() {
  const bodies = [];
  const world = {
    createRigidBody() {
      const b = { p: { x: 0, y: 0, z: 0 }, asleep: false, on: false, translation: () => b.p, isSleeping: () => b.asleep,
        setTranslation(v) { b.p = { x: v.x, y: v.y, z: v.z }; }, setEnabled(on) { b.on = on; },
        setLinvel() {}, setAngvel() {}, setRotation() {} };
      bodies.push(b);
      return b;
    },
    createCollider: () => ({ handle: 0 }),
  };
  const cars = [0, 1, 2].map((num) => ({ num, s: 0, x: 0, speed: 0 }));
  const G = { track, cars, player: cars[0] };
  const P = vm.runInContext("DebrisPools", load("js/physics/debris-pools.js", { Tracks })).create({
    G, world, RAPIER: { RigidBodyDesc: { dynamic: desc }, ColliderDesc: { cuboid: desc } },
    tick: 1, capFor: () => 48, marbleCapFor: () => 0, furnCapFor: () => 0, furnList: null });
  P.build(track, cars);
  /** Spawn what `hit` queues at arc s, and return the bodies it woke. */
  const shed = (s, hit) => {
    for (const c of cars) c.s = s;
    const before = new Set(bodies.filter((b) => b.on));
    hit(P, cars);
    P.spawnQueued(track, 1 / 60);
    return bodies.filter((b) => b.on && !before.has(b));
  };
  return { P, shed };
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

test("#16055: debris-pools includes bankDy() when spawning and counting hazards on banked turns", () => {
  const zand = Tracks.build(Tracks.LIST.find((d) => d.id === "zandvoort"));
  let bankS = 0, bankX = 6, dy = 0;
  for (let s = 0; s < zand.total; s += 20) {
    const b = Tracks.banking(zand, s, bankX);
    if (b && Math.abs(b.dy) > 1.8) { bankS = s; dy = b.dy; break; }
  }
  assert.ok(Math.abs(dy) > 1.8, `zandvoort has steep bank > 1.8m (got ${dy})`);
  const bodies = [];
  const world = {
    createRigidBody() {
      const b = { p: { x: 0, y: 0, z: 0 }, asleep: true, on: false, translation: () => b.p, isSleeping: () => b.asleep,
        setTranslation(v) { b.p = { x: v.x, y: v.y, z: v.z }; }, setEnabled(on) { b.on = on; },
        setLinvel() {}, setAngvel() {}, setRotation() {} };
      bodies.push(b);
      return b;
    },
    createCollider: () => ({ handle: 0, setActiveEvents() {}, setContactForceEventThreshold() {} }),
  };
  const cars = [{ num: 0, s: bankS, x: bankX, speed: 30 }];
  const G = { track: zand, cars, player: cars[0] };
  const P = vm.runInContext("DebrisPools", load("js/physics/debris-pools.js", { Tracks })).create({
    G, world, RAPIER: {
      RigidBodyDesc: { dynamic: desc }, ColliderDesc: { cuboid: desc },
      ActiveEvents: { CONTACT_FORCE_EVENTS: 1 },
    },
    tick: 1, capFor: () => 16, marbleCapFor: () => 4, furnCapFor: () => 0,
    furnList: [{ s: bankS, x: bankX }], furnTrack: "zandvoort", FORCE_MIN: 1,
  });
  P.build(zand, cars);
  Tracks.sample(zand, bankS, smp);
  assert.ok(Math.abs(bodies[0].p.y - (smp.p[1] + dy + 0.30)) < 0.2, `cone Y includes bankDy (${bodies[0].p.y} vs ${smp.p[1] + dy})`);
  P.wallImpact(cars[0], 1, 25);
  P.spawnQueued(zand, 1 / 60);
  const shards = bodies.filter((b) => b.on);
  assert.ok(shards.length >= 2);
  for (const b of shards) b.p.y = smp.p[1] + dy + 0.05;
  assert.equal(P.hazards().total, shards.length, "hazards() counts settled shards resting on banked surface");
});
