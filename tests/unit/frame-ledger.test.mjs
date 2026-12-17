/* frame-ledger.test.mjs — #6941 U0.3: the frame-phase ledger on the real game booted in the Node VM.
 * Behavioural only (no source pins): pumpFrame drives tickBody, so every mark that must run, runs.
 * Run: node --test tests/unit/frame-ledger.test.mjs */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const PHASES = ["input", "physics", "update", "ai", "collide", "car.brake", "car.long", "car.lat", "car.bike", "car.adv", "camera", "audio", "render", "present", "hud"];

let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

test("every phase is recorded by real frames", async () => {
  await g.race("monza");
  g.apex.go();
  const PerfSpans = g.sandbox.PerfSpans;
  PerfSpans.reset(); PerfSpans.on(true);
  let clock = g.sandbox.performance.now();
  for (let i = 0; i < 120; i++) { clock += 16.7; g.pumpFrame(clock); }
  const s = PerfSpans.stats();
  PerfSpans.on(false);
  for (const k of ["frame", ...PHASES]) assert.ok(s[k] && s[k].n > 0, `phase ${k} recorded (have ${Object.keys(s)})`);
  for (const k of PHASES) assert.ok(Number.isFinite(s[k].p99), `${k} p99 finite`);
});

test("nesting with a stub clock: car.* sum <= ai, update <= physics, accumulators flush once per frame", () => {
  const src = fs.readFileSync(new URL("../../js/perf/spans.js", import.meta.url), "utf8");
  const Spans = vm.runInNewContext(src + ";PerfSpans", { performance: { now: () => 0 } }, { filename: absSrc("js/perf/spans.js") });
  let t = 0;
  const ps = Spans.create(() => t);
  ps.on(true);
  for (let f = 0; f < 10; f++) {
    ps.begin("frame");
    ps.begin("physics");
    for (let step = 0; step < 2; step++) {
      ps.begin("update"); t += 1;
      ps.begin("ai");
      for (let c = 0; c < 3; c++) for (const n of ["car.brake", "car.long", "car.lat", "car.bike", "car.adv"]) { ps.begin(n); t += 0.1; ps.end(n); }
      ps.end("ai");
      ps.end("update");
    }
    ps.end("physics");
    t += 1; ps.end("frame");
  }
  const s = ps.stats();
  assert.equal(s.update.n, 10);           // one sample per frame, not per call
  assert.equal(s["car.long"].n, 10);
  assert.ok(Math.abs(s.update.p50 - 2 * (1 + 1.5)) < 1e-6, `update summed per frame: ${s.update.p50}`);
  const carSum = ["brake", "long", "lat", "bike", "adv"].reduce((a, k) => a + s["car." + k].p50, 0);
  assert.ok(carSum <= s.ai.mean * 2 + 1e-9, "car.* per frame <= ai per frame");   // ai is per call (one per step, 2 steps a frame)
  assert.ok(s.update.p50 <= s.physics.p50 + 1e-9, "update <= physics");
});

// #10915: a non-finite speed or vLat on one car must not spread to the other through the pair contact.
test("collide: a pair contact never spreads a non-finite speed or vLat to the other car (#10915)", async () => {
  const { readFileSync } = fs;
  const { join } = await import("node:path");
  const { PhysicsConsts } = await import("../helpers/physics-consts.mjs");
  const { ROOT } = await import("../helpers/root.mjs");
  const run = (cars) => {
    const ctx = vm.createContext({ PhysicsConsts, Math, Number, Object, WeakMap,
      Log: { info() {}, enabled: () => false }, Tracks: { wallAt: () => 100 },
      IncidentSim: { owns: () => false, notifyCar() {} }, DebrisWorld: { active: () => false, carImpact() {} } });
    for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"])
      vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
    const G = { track: { total: 6000 }, player: null, netPlay: { owns: () => false }, PACE: 1, pace: { k: 1 }, raceT: 0,
      wrapS: (s) => (s % 6000 + 6000) % 6000, worldFromTrack: (s, x) => ({ x, z: s }) };
    vm.runInContext("Collide", ctx).create(G, () => {}).resolveCollisions(cars, 1 / 60);
    return cars;
  };
  for (const bad of [Infinity, -Infinity, NaN]) {
    const [, b] = run([
      { id: "a", human: false, yawVis: 0, prog: 100, s: 100, x: 0, speed: bad, vLat: 0, yawRateCur: 0 },
      { id: "b", human: false, yawVis: 0, prog: 104.5, s: 104.5, x: 0.2, speed: 20, vLat: 0, yawRateCur: 0 },
    ]);
    assert.ok(Number.isFinite(b.speed) && Number.isFinite(b.vLat), `rear-end, rear speed ${bad}: front car keeps finite speed ${b.speed} / vLat ${b.vLat}`);
    const [, o] = run([
      { id: "p", human: true, isPlayer: true, yawVis: 0.9, prog: 100, s: 100, x: 0, speed: 30, vLat: bad, yawRateCur: 0 },
      { id: "o", human: true, yawVis: 0, prog: 100.4, s: 100.4, x: 1.9, speed: 30, vLat: 0, yawRateCur: 0 },
    ]);
    assert.ok(Number.isFinite(o.speed) && Number.isFinite(o.vLat), `yawed side strike, vLat ${bad}: other car keeps finite speed ${o.speed} / vLat ${o.vLat}`);
  }
});

// #10915 G203: an Infinity Rapier velocity at handback falls back to the last raw speed, never undefined.
test("incident-sim: a non-finite Rapier velocity keeps a finite car speed (#10915 G203)", async () => {
  const { readFileSync } = fs;
  const { join } = await import("node:path");
  const { PhysicsConsts } = await import("../helpers/physics-consts.mjs");
  const { ROOT } = await import("../helpers/root.mjs");
  const { seedLog } = await import("../helpers/seed-log.mjs");
  const pose = { x: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vz: 12 };
  const DebrisWorld = { active: () => true, rapierReady: () => true, worldGen: () => 1,
    promoteCarDynamic: () => true, demoteCarKinematic() {}, carBodyPose: () => pose };
  const ctx = vm.createContext({ PhysicsConsts, Math, JSON, Object, Array, String, Number, Map, Set, Uint8Array,
    isNaN, isFinite, console, DebrisWorld, TrackPit: { EXIT_WALL_W: 0.35 },
    Tracks: { sample() {}, wallAt: () => 8, postLimits() {} } });
  seedLog(ctx);
  for (const file of ["js/core/mat4.js", "js/race/race-control.js", "js/physics/contact-geometry.js", "js/physics/incident-sim.js"])
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  const mkCar = (s, human) => ({ px: 0, pz: 0, head: 0, speed: 40, s, x: 0, vLat: 0, yawRateCur: 0, prog: s, finished: false, retired: false, human });
  const cars = [mkCar(100, true), mkCar(103, false)];
  const G = { cars, player: cars[0], track: { total: 5000 }, PACE: 1, pace: { k: 1 }, vTop: () => 72,
    worldFromTrack: () => ({ x: 0, z: 0 }), rescuePlayer() {}, smp: {} };
  const sim = vm.runInContext("IncidentSim", ctx).create(G, null, { trackFrom: () => ({ s: 100, x: 0 }) });
  sim.notifyCar(cars[0], cars[1], 30);
  sim.preStep(1 / 60);
  assert.equal(sim.status().owned, 2, "the pair is incident-owned");
  sim.postStep(1 / 60);
  assert.ok(Math.abs(cars[0].speed - 12) < 1e-9, "the first tick takes Rapier's forward speed: " + cars[0].speed);
  pose.vz = Infinity;
  sim.postStep(1 / 60);
  assert.ok(Number.isFinite(cars[0].speed), "an Infinity velocity keeps the last raw speed: " + cars[0].speed);
  assert.ok(Number.isFinite(cars[0].vLat), "vLat stays finite: " + cars[0].vLat);
});

// #12615: while an incident is live, postStep copied _incidents and inc.cars
// (.slice), allocated a fresh last-good snapshot and raw-pose literal per owned
// car, and refiltered _incidents, on every tick. Steady-state ticks now copy no
// arrays and store no new map entries: the snapshots are rewritten in place.
test("incident-sim: a live incident's postStep copies no arrays and allocates no snapshots per tick (#12615)", async () => {
  const { readFileSync } = fs;
  const { join } = await import("node:path");
  const { PhysicsConsts } = await import("../helpers/physics-consts.mjs");
  const { ROOT } = await import("../helpers/root.mjs");
  const { seedLog } = await import("../helpers/seed-log.mjs");
  const pose = { x: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vz: 12, wx: 0, wy: 0, wz: 0, sleeping: false };
  const DebrisWorld = { active: () => true, rapierReady: () => true, worldGen: () => 1,
    promoteCarDynamic: () => true, demoteCarKinematic() {}, carBodyPose: () => pose };
  let stored = new Set(), counting = false;
  class CountingMap extends Map { set(k, v) { if (counting && v && typeof v === "object") stored.add(v); return super.set(k, v); } }
  const ctx = vm.createContext({ PhysicsConsts, Math, JSON, Object, Array, String, Number, Map: CountingMap, Set, Uint8Array,
    isNaN, isFinite, console, DebrisWorld, TrackPit: { EXIT_WALL_W: 0.35 },
    Tracks: { sample() {}, wallAt: () => 8, postLimits() {} } });
  seedLog(ctx);
  for (const file of ["js/core/mat4.js", "js/race/race-control.js", "js/physics/contact-geometry.js", "js/physics/incident-sim.js"])
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  // Array literals in the module belong to the context realm: count its copies.
  const copies = { slice: 0, filter: 0 };
  const AP = vm.runInContext("Object.getPrototypeOf([])", ctx);
  for (const name of ["slice", "filter"]) {
    const orig = AP[name];
    AP[name] = function (...args) { if (counting) copies[name]++; return orig.apply(this, args); };
  }
  const mkCar = (s, human) => ({ px: 0, pz: 0, head: 0, speed: 40, s, x: 0, vLat: 0, yawRateCur: 0, prog: s, finished: false, retired: false, human });
  const cars = [mkCar(100, true), mkCar(103, false)];
  const G = { cars, player: cars[0], track: { total: 5000 }, PACE: 1, pace: { k: 1 }, vTop: () => 72,
    worldFromTrack: () => ({ x: 0, z: 0 }), rescuePlayer() {}, smp: {} };
  const sim = vm.runInContext("IncidentSim", ctx).create(G, null, { trackFrom: () => ({ s: 100, x: 0 }) });
  sim.notifyCar(cars[0], cars[1], 30);
  sim.preStep(1 / 60);
  assert.equal(sim.status().owned, 2, "the pair is incident-owned");
  sim.postStep(1 / 60);   // the first tick seats the raw-pose entries
  counting = true;
  for (let t = 0; t < 30; t++) sim.postStep(1 / 60);
  counting = false;
  assert.equal(sim.status().owned, 2, "the incident is still live (no handback during the window)");
  assert.deepEqual(copies, { slice: 0, filter: 0 }, "steady-state postStep must not copy arrays");
  assert.equal(stored.size, 0, "steady-state postStep must not store new snapshot objects");
  assert.ok(Math.abs(cars[0].speed - 12) < 1e-9, "the in-place snapshots still track Rapier: " + cars[0].speed);
});
