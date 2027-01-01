// Source contract for DebrisWorld's two-tier idle: skip world.step when every
// live body is asleep AND no car is inside FURN_WAKE_M, but keep JS despawn
// bookkeeping (and zero panel force) so marbleGrip / PANEL_IDLE_DESPAWN_S stay
// honest. A sleep-only WASM gate without those hoists is the trap the comments
// in step() record — this file fails the moment either helper or the skip
// path is deleted.
//
// Run: node --test tests/unit/debris-step-skip.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/physics/debris-world.js"), "utf8");
// The pools (spawn / cull / wake gates, marble grip): LAZY_DEBRIS since #8255.
const POOLS = fs.readFileSync(path.join(ROOT, "js/physics/debris-pools.js"), "utf8");

function extractFn(src, name) {
  const i = src.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name}() not found in js/physics/debris-world.js / debris-pools.js — was it renamed?`);
  let depth = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(i, k + 1);
  }
  throw new Error(`unbalanced braces reading ${name}()`);
}

test("a fresh create() imports no Rapier: the boot burst stays clear until ready()/prime() asks", () => {
  // create() used to import 2.2 MB of Rapier + compile its WASM while shaders,
  // the asset pack and the first track were in flight. requestIdleCallback is a
  // no-op in the harness, so nothing may have been requested by create() alone.
  const d = lateRapier();
  assert.equal(d.imports(), 0, "create() must not start the Rapier load synchronously");
  assert.equal(d.M.active(), false);
  d.M.ready();
  assert.equal(d.imports(), 1, "a race arriving first starts it at once");
});

// pools: "eager" (the script evaluated first; the loader stub answers resident), "lazy" (LazyBundles.live()
// .ensureBundle evaluates it when asked, resolved by hand: d.land()) or "missing" (no loader in the realm at all).
function lateRapier({ enabled = true, pools = "eager" } = {}) {
  let finish, fail, imports = 0, builds = 0, solves = 0, imported, land;
  const asks = [];
  const urls = [], timers = [];
  const arm = () => { imported = new Promise((resolve, reject) => { finish = resolve; fail = reject; }); };
  arm();
  const G = { track: {}, cars: [{ s: 0, x: 0 }] };
  const ctx = vm.createContext({ PhysicsConsts,
    URL, document: {}, location: { href: "http://localhost/js/game.js" },
    GameStore: { store: { raw: () => enabled ? "1" : "0" } },
    localStorage: { getItem: () => null }, requestIdleCallback() {},
    // ready()'s cap timer, driven by hand (fire()) so no test sleeps 4 s.
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    Log: { warn() {}, info() {} },
    __importRapier: (url) => { imports++; urls.push(url); return imported; },
    __build: () => { builds++; },
    __solve: () => { solves++; },
    Tracks: { sample(_t, _s, out) { out.p = [0, 0, 0]; out.r = [1, 0, 0]; out.t = [0, 0, 1]; return out; } },
  });
  const poolsSrc = POOLS.replace("return { build, drop,",
    "return { __marbles: () => _marbles, __panels: () => _panels, __seat() { _panelHandles = new Map(); },\n" +
    "__seatForce(f) { _carForce = [f]; _lastForce = f; }, __force: () => _carForce[0], build, drop,");
  assert.notEqual(poolsSrc, POOLS, "DebrisPools' return line moved — update this rig's test hooks");
  if (pools === "lazy") ctx.LazyBundles = { live: () => ({ ensureBundle: (id) => { asks.push({ id, imports }); return new Promise((resolve) => {
    land = (ok = true) => { if (ok) vm.runInContext(poolsSrc, ctx, { filename: absSrc("js/physics/debris-pools.js") }); resolve(ok); }; }); } }) };
  if (pools === "eager") ctx.LazyBundles = { live: () => ({ ensureBundle: (id) => { asks.push({ id, imports }); return Promise.resolve(true); } }) };
  // Mock only the external import and costly WASM construction. All readiness,
  // activation and first-step decisions execute the real module.
  // Tests can seat a settled marble or a fault-injecting mirror without Rapier.
  const src = SRC.replace("import(url)", "__importRapier(url)").replace("return { create, active,", `return {
    __marbles: () => _P.__marbles(), __panels: () => _P.__panels(),
    __seatForce: (f) => _P.__seatForce(f), __force: () => _P.__force(), __floor(y) { _floorY = y; },
    __seatMirror(body) {
      _mirrors[0] = body;
      _mirrorPoseReset(_mirrors.length);
      return { dynamicCars: _dynCars, poseCached: _mpOk };
    },
    create, active,`)
    .replace(extractFn(SRC, "buildWorld"), `function buildWorld(track, cars) {
      __build(); world = { timestep: FIXED_DT, step() { __solve(); } }; _worldTrack = track;
      _mirrors = cars.map(() => ({ setNextKinematicTranslation() {}, setNextKinematicRotation() {} }));
      _P.__seat();
    }`);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8") + "; this.M4 = M4;", ctx, { filename: absSrc("js/core/mat4.js") });   // M4.rng32 binds at eval
  if (pools === "eager") vm.runInContext(poolsSrc, ctx, { filename: absSrc("js/physics/debris-pools.js") });
  vm.runInContext(src, ctx);
  const M = vm.runInContext("DebrisWorld", ctx);
  M.create(G);
  return { M, G, ctx, solves: () => solves, finish: (rapier = {}) => finish({ default: { init: () => Promise.resolve(), ...rapier } }), fail: (e) => fail(e), arm,
    imports: () => imports, builds: () => builds, urls, timers, asks, land: (ok) => land(ok),
    fire: () => { for (const t of timers) if (t.live) { t.live = false; t.fn(); } } };
}

test("two-tier idle: a settled marble far from every car skips the solve; a car inside the wake radius brings it back", async () => {
  const d = lateRapier();
  const p = d.M.ready(); d.finish(); await p;
  d.G.player = null;
  d.G.cars = [{ s: 0, x: 0, px: 5000, pz: 0 }];
  assert.equal(d.M.prime(), true);
  const marble = { live: true, restT: 0, body: { isSleeping: () => true, translation: () => ({ x: 0, y: 0.1, z: 0 }), setEnabled() {} } };
  d.M.__marbles().push(marble);
  const before = d.M.status();
  d.M.step(1 / 60);
  assert.equal(d.M.status().stepSkips, before.stepSkips + 1, "asleep and no car near: JS bookkeeping only");
  assert.equal(d.solves(), 0, "world.step is not called");
  d.G.cars[0].px = 3;   // inside FURN_WAKE_M of the settled marble
  d.M.step(1 / 60);
  assert.equal(d.solves(), 1, "a car in the wake radius runs the solve so it can punt the marble");
  assert.equal(d.M.status().stepSkips, before.stepSkips + 1, "and that frame is not counted as a skip");
  d.G.cars[0].px = 5000;
  marble.body.isSleeping = () => false;
  d.M.step(1 / 60);
  assert.equal(d.solves(), 2, "an awake body always solves");
});

test("race readiness waits for a late import: setup builds once and the first green step does not build", async () => {
  const d = lateRapier();
  assert.equal(d.M.prime(), false, "the old setup path can beat the import");
  const p = d.M.ready();
  d.M.ready();
  assert.equal(d.imports(), 1, "race entry shares the idle/prime load");
  let done = false;
  p.then(() => { done = true; });
  await Promise.resolve();
  assert.equal(done, false, "the countdown must wait for initialization");
  d.finish();
  assert.equal(await p, true);
  assert.equal(d.imports(), 1);
  assert.equal(d.M.prime(), true);
  assert.equal(d.builds(), 1);
  d.M.step(1 / 60);
  assert.equal(d.builds(), 1, "the first race step reuses the setup world");
});

// LAZY_DEBRIS (#8255): js/physics/debris-pools.js is ensured inside _load, in the same call as the Rapier import,
// so race entry (game.js awaits ready() beside ensureScenery) waits on one round trip, not two; and a pools miss is a
// load failure like a Rapier one: debris stays off, race entry never rejects, the next race or toggle retries.
test("LAZY_DEBRIS: the pools load beside the Rapier import, and a pools miss leaves debris off (#8255)", async () => {
  const d = lateRapier({ pools: "lazy" });
  const p = d.M.ready();
  assert.equal(d.imports(), 1, "the Rapier import starts at once");
  await Promise.resolve();   // the ask is one microtask in (inside the load's chain), not after the import
  assert.deepEqual(d.asks.map((a) => a.id), ["debrisPools"], "the pools bundle is asked for by the same load");
  assert.equal(d.asks[0].imports, 1, "beside the import, not after it");
  d.finish();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.M.status().loadState, 1, "Rapier alone does not finish the load");
  d.land();
  assert.equal(await p, true);
  assert.equal(d.M.prime(), true, "the world builds once both landed");

  const miss = lateRapier({ pools: "lazy" });
  const q = miss.M.ready();
  await Promise.resolve();
  miss.finish(); miss.land(false);
  assert.equal(await q, false, "a pools miss never rejects race entry");
  const st = miss.M.status();
  assert.equal(st.loadState, -1); assert.equal(miss.M.active(), false); assert.equal(miss.M.prime(), false);
  assert.deepEqual([st.live, st.queued, st.marbles, st.panels], [0, 0, 0, 0], "status() answers with the idle pools");
  assert.equal(miss.M.hazards().total, 0); assert.equal(miss.M.marbleGrip({ s: 0, x: 0 }), 1); assert.equal(miss.M.burst(3), 0);
  assert.equal(miss.M.positions().length, 0);
  assert.doesNotThrow(() => { miss.M.draw(); miss.M.reset(); miss.M.tyreMarble({ s: 0, x: 0 }, { lock: 1, slip: 1, speed: 40 }); });
  miss.arm();
  const again = miss.M.ready();
  await Promise.resolve();
  assert.equal(miss.asks.length, 2, "the next race entry asks for the pools again");
  miss.finish(); miss.land();
  assert.equal(await again, true);
  assert.equal(miss.M.active(), true);

  const none = lateRapier({ pools: "missing" });
  const n = none.M.ready(); none.finish();
  assert.equal(await n, false, "no loader and no pools: debris stays off");
  assert.equal(none.M.status().loadState, -1);
});

test("race readiness leaves debris disabled and degrades a failed import without rejecting", async () => {
  const off = lateRapier({ enabled: false });
  assert.equal(await off.M.ready(), false);
  assert.equal(off.imports(), 0, "the default-off setting loads no WASM");
  const failed = lateRapier();
  const p = failed.M.ready();
  failed.fail(new Error("offline"));
  assert.equal(await p, false, "optional debris never prevents racing");
  assert.equal(failed.M.active(), false);
  assert.equal(failed.M.prime(), false);
  assert.equal(failed.imports(), 1, "prime() does not re-import a failed load (no loop)");
});

// 3-F3 (round-3 hunt): race entry awaited the optional 2.2 MB Rapier import with
// no cap (a stalled fetch held the loading card), and a failed import latched
// _loadState -1 for the session: neither a later race nor DEBRIS OFF→ON ever
// imported again.
test("race readiness is capped, and a failed import is retried by the next race or toggle (3-F3)", async () => {
  const hang = lateRapier();
  let settled = null;
  hang.M.ready().then((v) => { settled = v; });
  await Promise.resolve();
  const cap = hang.timers.find((t) => t.live);
  assert.ok(cap, "ready() arms a cap while the import is in flight");
  assert.ok(cap.ms > 0 && cap.ms <= 5000, `cap ${cap.ms} ms is in the modelsReady range`);
  hang.fire();
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false, "past the cap the race starts without debris");
  hang.finish();
  await new Promise((r) => setImmediate(r));
  assert.equal(hang.M.active(), true, "the import that lands later still switches debris on (step() builds lazily)");

  const d = lateRapier();
  const p = d.M.ready();
  d.fail(new Error("dropped request"));
  assert.equal(await p, false);
  assert.equal(d.M.status().loadState, -1);
  d.arm();
  const again = d.M.ready();
  assert.equal(d.imports(), 2, "the next race entry imports again");
  assert.notEqual(d.urls[1], d.urls[0], "on a fresh URL: older engines cache a failed module fetch");
  d.fail(new Error("still down"));
  assert.equal(await again, false);
  d.arm();
  d.M.setEnabled(false); d.M.setEnabled(true);
  assert.equal(d.imports(), 3, "DEBRIS OFF→ON imports again");
  d.finish();
  assert.equal(await d.M.ready(), true);
  assert.equal(d.M.active(), true);
  assert.equal(d.M.status().error, null, "a landed retry clears the earlier failure");
});

test("idle Rapier mirrors start incidents at the current human and AI pose", async () => {
  const rapier = await import("../../vendor/rapier-0.19.3/rapier.mjs");
  const car = { s: 2000, x: 2, px: 2000, pz: -2, head: 1.1, speed: 50,
    vLat: 0, human: true, isPlayer: true, prog: 2000, lap: 1 };
  const G = { track: { total: 5000, n: 1000, height: 4, def: { id: "straight" } },
    cars: [car], player: car, gfx: { mobileTier: true }, PACE: 1, pace: { k: Math.max(1, 0.05) },
    vTop: () => 72, smp: {}, store: { rev: 0 }, rescuePlayer() {},
    worldFromTrack: (s, x) => ({ x: s, z: -x }) };
  const ctx = vm.createContext({ PhysicsConsts,
    URL, document: {}, location: { href: "http://localhost/js/game.js" },
    GameStore: { store: { raw: () => "1" } }, localStorage: { getItem: () => null },
    requestIdleCallback() {}, Log: { info() {}, warn() {} }, setTimeout, clearTimeout,
    __importRapier: () => Promise.resolve(rapier),
    LazyBundles: { live: () => ({ ensureBundle: () => Promise.resolve(true) }) },   // debris-pools.js is evaluated eagerly below
    Tracks: { sample(track, s, out) {
      out.p = [s, track.height, 0]; out.r = [0, 0, -1]; out.t = [1, 0, 0]; out.hw = 7;
      return out;
    }, wallAt: () => 7 },
  });
  for (const file of ["js/core/mat4.js", "js/physics/debris-pools.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js", "js/physics/contact-geometry.js",
    "js/race/race-control.js", "js/physics/incident-sim.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx);
  // Only substitute module loading; promotion, stepping and handback use the
  // shipped DebrisWorld, IncidentSim and vendored Rapier WASM implementation.
  vm.runInContext(SRC.replace("import(url)", "__importRapier()"), ctx);
  const debris = vm.runInContext("DebrisWorld", ctx);
  const incident = vm.runInContext("IncidentSim", ctx);
  debris.create(G);
  assert.equal(await debris.ready(), true);
  assert.equal(debris.prime(), true);
  incident.create(G, null, { trackFrom: (px, pz) => ({ s: px, x: -pz }) });   // game.js passes trackFrom in the create deps (#9281)
  try {
    for (const human of [true, false]) {
      incident.reset();
      Object.assign(car, { human, head: human ? 1.1 : 0, s: human ? 2000 : 3000,
        x: 2, speed: 50, vLat: 0, retired: false, finished: false });
      car.px = car.s; car.pz = -2; car.prog = car.s;
      const stepped = debris.status().stepped;
      for (let i = 0; i < 60; i++) debris.step(1 / 60);
      assert.equal(debris.status().stepped, stepped, "idle must still skip the WASM solve");
      incident.forceLaunch(); incident.preStep(1 / 60);
      assert.equal(incident.owns(car), true);
      const pose = debris.carBodyPose(0), yaw = human ? car.head : Math.PI / 2;
      assert.ok(Math.abs(pose.x - car.px) < 1e-4, "promotion must discard the stale mirror position");
      assert.ok(Math.abs(pose.z - car.pz) < 1e-4);
      assert.ok(Math.abs(pose.y - 4.45) < 1e-4, "seed current road height");
      assert.ok(Math.abs(pose.qy - Math.sin(yaw / 2)) < 1e-6, "AI uses tangent, human uses heading");
      debris.step(1 / 60); incident.postStep(1 / 60);
      assert.equal(debris.status().stepped, stepped + 1, "an owned car wakes the solve: exactly one WASM step");
      assert.equal(incident.status().fallbacks, 0, "the first dynamic step must survive position validation");
      assert.equal(incident.owns(car), true);
      assert.ok(car.px > (human ? 2000 : 3000), "launch advances from the current car position");
    }
  } finally { incident.reset(); debris.setEnabled(false); }
});

test("a failed mirror demotion keeps the dynamic index until a successful retry", async () => {
  const kinematic = Symbol("KinematicPositionBased");
  const calls = [];
  const mirror = { setBodyType(type, wakeUp) {
    calls.push([type, wakeUp]);
    if (calls.length === 1) throw new Error("body type transition failed");
  } };
  const d = lateRapier();
  const ready = d.M.ready();
  d.finish({ RigidBodyType: { KinematicPositionBased: kinematic } });
  assert.equal(await ready, true);
  assert.equal(d.M.prime(), true);
  const { dynamicCars, poseCached } = d.M.__seatMirror(mirror);
  dynamicCars.add(0);
  poseCached[0] = 1;

  assert.equal(d.M.demoteCarKinematic(0), false);
  assert.equal(dynamicCars.has(0), true, "mirror sync must keep skipping the dynamic body");
  assert.equal(poseCached[0], 1);

  assert.equal(d.M.demoteCarKinematic(0), true);
  assert.equal(dynamicCars.has(0), false);
  assert.equal(poseCached[0], 0, "successful demotion schedules a fresh kinematic pose");
  assert.deepEqual(calls, [[kinematic, true], [kinematic, true]]);

  dynamicCars.add(0);
  d.M.__seatMirror(null);
  assert.equal(d.M.demoteCarKinematic(0), false);
  assert.equal(dynamicCars.has(0), false, "a missing body still clears its stale index");
});

test("IncidentSim handback recovers a transient demotion and the next promotion is not stranded", async () => {
  const kinematic = Symbol("KinematicPositionBased");
  const dynamic = Symbol("Dynamic");
  const calls = [];
  let kinematicFails = 0;
  const mirror = {
    setBodyType(type) {
      calls.push(type);
      if (type === kinematic && kinematicFails > 0) { kinematicFails--; throw new Error("body type transition failed"); }
    },
    setTranslation() {}, setRotation() {}, setLinvel() {}, setAngvel() {},
  };
  const d = lateRapier();
  const ready = d.M.ready();
  d.finish({ RigidBodyType: { KinematicPositionBased: kinematic, Dynamic: dynamic } });
  assert.equal(await ready, true);
  assert.equal(d.M.prime(), true);
  const { dynamicCars, poseCached } = d.M.__seatMirror(mirror);
  const car = d.G.cars[0];
  Object.assign(car, { px: 0, pz: 0, head: 0.4, speed: 40, vLat: 0, yawRateCur: 0, human: true, isPlayer: true, prog: 0 });
  Object.assign(d.G, {
    player: car, pace: { k: 1 }, PACE: 1, vTop: () => 72, smp: {},
    worldFromTrack: (s, x) => ({ x: s, z: -x }),
  });
  d.G.track.total = 5000;
  for (const file of ["js/race/race-control.js", "js/physics/incident-sim.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), d.ctx, { filename: absSrc(file) });
  const incident = vm.runInContext("IncidentSim", d.ctx);
  incident.create(d.G, null, { trackFrom: (px, pz) => ({ s: px, x: -pz }) });
  const launch = () => { incident.forceLaunch(); incident.preStep(1 / 60); };

  kinematicFails = 1;
  launch();
  assert.equal(incident.owns(car), true, "the first promotion lands");
  assert.equal(dynamicCars.has(0), true);
  poseCached[0] = 1;
  const beforeHandback = calls.length;
  assert.equal(incident.release(car), true);
  assert.equal(incident.owns(car), false);
  assert.equal(dynamicCars.has(0), false, "the same-world retry clears the stranded index");
  assert.equal(poseCached[0], 0, "the successful retry re-poses the kinematic mirror");
  assert.deepEqual(calls.slice(beforeHandback), [kinematic, kinematic], "handback retries the rejected demotion once");
  launch();
  assert.equal(incident.owns(car), true, "the next promotion is not rejected after the retry");
  assert.equal(dynamicCars.has(0), true);
  assert.equal(incident.status().rejected.failedPromotion, 0);

  // Both handback attempts reject: the index stays, mirror sync still skips, and
  // the next promotion in this same world is accepted anyway.
  kinematicFails = 100;
  poseCached[0] = 1;
  assert.equal(incident.release(car), true);
  assert.equal(incident.owns(car), false);
  assert.equal(dynamicCars.has(0), true, "a failed demotion keeps the index so mirror sync skips the body");
  assert.equal(poseCached[0], 1, "a failed demotion does not re-pose the kinematic mirror");
  assert.doesNotThrow(() => d.M.step(1 / 60));
  launch();
  assert.equal(incident.owns(car), true, "a stranded index does not reject the next promotion");
  assert.equal(dynamicCars.has(0), true);
  assert.equal(incident.status().rejected.failedPromotion, 0);

  // A stuck re-promote whose velocity write throws, and whose kinematic revert
  // also throws, must keep the index. Dropping it would let mirror sync
  // pose-drive a body that stayed dynamic.
  kinematicFails = 100;
  poseCached[0] = 1;
  assert.equal(incident.release(car), true);
  assert.equal(dynamicCars.has(0), true);
  mirror.setLinvel = () => { throw new Error("linvel rejected"); };
  launch();
  assert.equal(incident.owns(car), false, "the thrown re-promote is not a takeover");
  assert.equal(dynamicCars.has(0), true, "a failed revert keeps the dynamic index");
  assert.equal(dynamicCars.stuck.has(0), true, "the stranded mark stays for the next promote");
  assert.doesNotThrow(() => d.M.step(1 / 60));
});

test("settled marble grip applies only on the car's road deck", () => {
  const constants = ["MARBLE_GRIP_R", "MARBLE_GRIP_PER", "MARBLE_GRIP_MIN", "HAZARD_Y_TOL"]
    .map(name => POOLS.match(new RegExp(`const ${name} = [^;]+;`))[0]).join("\n");
  const G = { track: { height: 0 } }, c = { s: 10, x: 0 };
  const marbles = Array.from({ length: 9 }, () => ({ live: true, sleeping: true,
    position: { x: 0, y: 0.025, z: 0 } }));
  for (const marble of marbles) marble.body = {
    isSleeping: () => marble.sleeping, translation: () => marble.position,
  };
  const W = { world: {}, marbleGripOn: true };   // DebrisWorld's façade, cut to what marbleGrip reads
  const ctx = vm.createContext({ PhysicsConsts, G, _marbles: marbles, W,
    _smp: {}, _bankScratch: {}, Tracks: {
      sample(track, s, out) { out.p = [0, track.height, 0]; out.r = [1, 0, 0]; },
      banking(track, s, x, out) {
        if (!track.slope) return null;
        out.dy = x * track.slope; return out;
      },
    },
  });
  vm.runInContext(`${constants}\n${extractFn(POOLS, "_anyLive")}\n${extractFn(POOLS, "marbleGrip")}`, ctx);
  const grip = vm.runInContext("marbleGrip", ctx);
  assert.equal(grip(c), 0.93, "same-deck cluster keeps the existing grip floor");
  G.track.height = 12;
  assert.equal(grip(c), 1, "marbles below the bridge cannot reduce grip upstairs");
  for (const marble of marbles) marble.position.y += 12;
  assert.equal(grip(c), 0.93, "marbles on the upper deck still reduce upper-deck grip");
  G.track.height = 0;
  assert.equal(grip(c), 1, "upper-deck marbles cannot reduce grip downstairs");
  for (const marble of marbles) marble.position.y = 0.025;
  marbles.forEach((marble, i) => { marble.sleeping = i === 0; });
  assert.equal(grip(c), 0.99, "only settled marbles count");
  c.x = 10;
  assert.equal(grip(c), 1, "same deck still requires horizontal proximity");
  G.track.slope = Math.tan(18 * Math.PI / 180); c.x = 6;
  for (const marble of marbles) {
    marble.sleeping = true;
    marble.position.x = c.x; marble.position.y = c.x * G.track.slope + 0.025;
  }
  assert.equal(grip(c), 0.93, "same-deck marbles on an 18-degree bank still reduce grip");
  G.track.height = 12;
  assert.equal(grip(c), 1, "bank lift does not admit marbles on the lower deck");
  G.track.height = 0; W.marbleGripOn = false;
  assert.equal(grip(c), 1, "disabled marble grip stays inert");
  W.marbleGripOn = true; W.world = null;
  assert.equal(grip(c), 1, "cold/disabled side-world stays inert");
});

// Live debugger hunt 2026-10-16: the world holds the road ribbon only, so a shard
// thrown off it free-falls (-12 m/s at tick 95 in the live capture), never
// sleeps, and is never "far" from a player standing above it. It held a pool slot
// for good and kept the asleep-skip off. The cull now has a kill plane.
test("_ageAndCullPool retires a body that fell below the floor, keeps one resting on it", () => {
  const ctx = vm.createContext({ PhysicsConsts });
  vm.runInContext(`const W = { floorY: -30 }; ${extractFn(POOLS, "_ageAndCullPool")}; globalThis.cull = _ageAndCullPool;`, ctx);
  const mk = (y, asleep) => ({ live: true, restT: 0, body: {
    isSleeping: () => asleep, translation: () => ({ x: 0, y, z: 0 }), enabled: true,
    setEnabled(v) { this.enabled = v; } } });
  const resting = mk(0.1, false), falling = mk(-31.5, false);
  const pool = [resting, falling];
  ctx.cull(pool, 1 / 60, 0, 0, true, 5, 400);
  assert.equal(resting.live, true, "a piece on the road survives");
  assert.equal(falling.live, false, "a piece below the floor is retired");
  assert.equal(falling.body.enabled, false, "and its Rapier body is disabled");
  // The floor also applies with no player (havePlayer false skipped the position read).
  const lone = mk(-31.5, false);
  ctx.cull([lone], 1 / 60, 0, 0, false, 5, 400);
  assert.equal(lone.live, false, "the kill plane does not depend on a player");
  assert.match(extractFn(SRC, "buildWorld"), /_floorY = lo - FLOOR_MARGIN_M/, "buildWorld sets the floor from the road mesh");
});

test("the cone wake gate's sorted lookup answers exactly as the cones × cars scan (#3109)", () => {
  const body = ["_furnArcs", "_nearArc", "_carNearFurn"].map((n) => extractFn(POOLS, n)).join("\n");
  const make = new Function("FURN_WAKE_M", `let _furn = []; let _furnSortedFor = null, _furnSortedN = -1, _furnS = new Float64Array(0);
    ${body}
    return { set(f) { _furn = f; }, near: _carNearFurn };`);
  const M = make(14);
  const scan = (track, cars, furn) => {   // the loop this replaced
    const L = (track && track.total) || 0;
    for (const f of furn) for (const c of cars) {
      let d = Math.abs((c.s || 0) - f.s);
      if (L) d = Math.min(d, L - d);
      if (d < 14) return true;
    }
    return false;
  };
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  let hits = 0, n = 0;
  for (let run = 0; run < 3000; run++) {
    const L = rnd() < 0.1 ? 0 : 1500 + rnd() * 5000;
    const span = L || 6000;
    const furn = Array.from({ length: 1 + ((rnd() * 20) | 0) }, () => ({ s: rnd() < 0.03 ? NaN : rnd() * span }));
    const cars = Array.from({ length: 1 + ((rnd() * 22) | 0) }, () => ({ s: rnd() < 0.02 ? undefined : rnd() < 0.05 ? -rnd() * 20 : rnd() * span * 1.01 }));
    M.set(furn);
    const want = scan({ total: L }, cars, furn), got = M.near({ total: L }, cars);
    assert.equal(got, want, `run ${run}`);
    if (want) hits++; n++;
  }
  assert.ok(hits > n * 0.2 && hits < n * 0.95, "the sweep must exercise both verdicts: " + hits + "/" + n);
});

function debrisDrawHarness(instancing = true) {
  const ctx = vm.createContext({ PhysicsConsts });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/debris-draw.js"), "utf8"), ctx, { filename: absSrc("js/physics/debris-draw.js") });
  const drawPool = vm.runInContext("DebrisDraw.drawPool", ctx);
  const calls = { translations: 0, rotations: 0, uploads: [], draws: 0, freed: 0, last: null };
  const gfx = {
    createInstancedBatch: (_geom, mats) => ({ instances: mats.length / 16 }),
    updateInstances: (_batch, mats, n) => { calls.uploads.push(Array.from(mats).slice(0, n * 16)); },
    drawInstanced: () => { calls.draws++; }, freeInstancedBatch: () => { calls.freed++; },
    createMesh: () => ({}), draw: (_mesh, mat) => { calls.draws++; calls.last = Array.from(mat); },
  };
  if (!instancing) delete gfx.updateInstances;
  const slot = x => {
    const state = { x, asleep: true };
    return { live: true, scale: 1, state, body: {
      isSleeping: () => state.asleep,
      translation: () => { calls.translations++; return { x: state.x, y: 2, z: -state.x }; },
      rotation: () => { calls.rotations++; return { x: 0, y: 0, z: 0, w: 1 }; },
    } };
  };
  return { calls, gfx, slot,
    draw: (list, generation, cap = 24, liveOnly = true, on = gfx) => drawPool(on, { key: "cone", geom: () => ({}), opts: {}, all: !liveOnly, unitScale: false }, cap, list, generation) };
}

test("debris draw: unchanged sleeping cones retain poses and upload once while drawing every frame", () => {
  const h = debrisDrawHarness(), list = Array.from({ length: 17 }, (_, i) => h.slot(i));
  for (let frame = 0; frame < 60; frame++) h.draw(list, 1);
  assert.equal(h.calls.translations, 17); assert.equal(h.calls.rotations, 17);
  assert.equal(h.calls.uploads.length, 1); assert.equal(h.calls.draws, 60);
  const m = h.calls.uploads[0];
  for (let i = 0; i < 17; i++) {
    assert.deepEqual(m.slice(i * 16, i * 16 + 16), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i, 2, -i, 1]);
  }
});

test("debris draw: wake, reseat generation, body replacement and scale each invalidate a sleeping pose", () => {
  const h = debrisDrawHarness(), s = h.slot(1), list = [s];
  h.draw(list, 1);
  // Every pose write bumps poseGen (the world step, W.posed(), buildWorld), so a
  // body that woke and moved always arrives with a new generation (#12615).
  s.state.asleep = false; s.state.x = 2; h.draw(list, 2);
  assert.equal(h.calls.uploads.at(-1)[12], 2, "a woken body that moved updates on its step");
  s.state.asleep = true; h.draw(list, 3);
  const reads = h.calls.translations;
  h.draw(list, 3); assert.equal(h.calls.translations, reads);
  s.state.x = 3; h.draw(list, 4);
  assert.equal(h.calls.uploads.at(-1)[12], 3, "a solve/reseat can wake, move and sleep between renders");
  s.scale = 2; h.draw(list, 4);
  assert.equal(h.calls.uploads.at(-1)[0], 2);
  const replacement = h.slot(4); s.body = replacement.body;
  h.draw(list, 4); assert.equal(h.calls.uploads.at(-1)[12], 4);
  replacement.state.x = 5; h.draw(list, 5);
  replacement.state.x = 6; h.draw(list, 6);
  assert.equal(h.calls.uploads.at(-1)[12], 6);
});

test("debris draw: awake bodies repack and upload once per poseGen, not once per render frame (#12615)", () => {
  const h = debrisDrawHarness(), list = Array.from({ length: 5 }, (_, i) => h.slot(i));
  for (const s of list) s.state.asleep = false;
  h.draw(list, 7);
  const reads = h.calls.translations, uploads = h.calls.uploads.length;
  assert.equal(uploads, 1);
  // Render frames outrun the 60 Hz step: the same poseGen draws again with no WASM read and no upload.
  for (let frame = 0; frame < 4; frame++) h.draw(list, 7);
  assert.equal(h.calls.translations, reads, "an awake body at an unchanged poseGen must not re-read its pose");
  assert.equal(h.calls.uploads.length, uploads, "an awake body at an unchanged poseGen must not re-upload the batch");
  assert.equal(h.calls.draws, 5, "every frame still draws");
  list[2].state.x = 9; h.draw(list, 8);
  assert.equal(h.calls.uploads.length, uploads + 1, "the next step's pose uploads");
  assert.equal(h.calls.uploads.at(-1)[2 * 16 + 12], 9);
});

test("debris draw: removals, reordering, pooled-slot reuse and capacity rebuilds update batch membership", () => {
  const h = debrisDrawHarness(), a = h.slot(1), b = h.slot(2);
  h.draw([a, b], 1, 2);
  h.draw([b, a], 1, 2);
  assert.deepEqual(h.calls.uploads.at(-1).filter((_, i) => i % 16 === 12), [2, 1]);
  b.live = false; h.draw([b, a], 1, 2);
  assert.equal(h.calls.uploads.at(-1).length, 16);
  a.live = false; const uploads = h.calls.uploads.length;
  h.draw([a, b], 1, 2); assert.equal(h.calls.uploads.length, uploads, "empty pools submit no upload");
  a.live = true; a.state.x = 9; h.draw([a, b], 2, 2);
  assert.equal(h.calls.uploads.at(-1)[12], 9);
  h.draw([a], 2, 4);
  assert.equal(h.calls.freed, 1); assert.equal(h.calls.uploads.at(-1)[12], 9);
  const fresh = h.slot(12); h.draw([fresh], 2, 4);
  assert.equal(h.calls.uploads.at(-1)[12], 12, "new-world slots cannot inherit prior matrices");
});

test("debris draw: a backend without instancing retains the per-body fallback", () => {
  const h = debrisDrawHarness(false), s = h.slot(1);
  h.draw([s], 1); s.state.x = 3; h.draw([s], 1);
  assert.equal(h.calls.draws, 2); assert.equal(h.calls.last[12], 3);
});

// ARC RULE (docs/PHYSICS.md §arc, DECISIONS #4, audit4 F1): settled marbles cut the PLAYER's grip
// (marbleGrip, player-forces), so what makes an AI shed them must be that car's own state — never
// track curvature. The AI hook used |k|·v²/g until 2026-10-26.
test("AI marble drops read the AI car's own state, never curvature (arc rule)", () => {
  const game = gameSource();
  const end = game.indexOf("DebrisWorld.tyreMarble(c, _marbleArg)");
  assert.ok(end > 0, "the AI marble hook in game.js was renamed or moved");
  const start = game.lastIndexOf("const vlOwn = ", end);
  assert.ok(start > 0 && end - start < 1500, "vlOwn (the AI's own lateral step) feeds the hook");
  const block = game.slice(start, end).replace(/\/\/[^\n]*/g, "");   // code only: the comments may name what is banned
  for (const re of [/\bk\b/, /curvature/, /\bkCur\b/, /\bkTurn\b/, /\bkAhead/, /latG/, /\bsmp\b/]) {
    assert.equal(re.test(block), false, `the AI marble block reads ${re}: a curvature-derived signal would reach the player's grip`);
  }
  // Three callers in game.js and its carved modules: the AI hook here, the player's own slip in
  // player-forces and the apex.js dev hook (constant args, the player's car). A fourth needs an arc-rule review.
  assert.equal(game.split("DebrisWorld.tyreMarble(").length - 1, 3, "a new tyreMarble caller needs an arc-rule review");
});

// ── #7088 F10: tyreMarble's rate-limit roll must move between calls ─────────
// Its seed read _tick alone, which advances only on a STEPPED tick, so a fixed
// slip re-rolled the same number forever. The REAL tyreMarble and rng32 run in
// a VM over a stub world; step() never runs.
const MAT4 = fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8");
const constOf = (name) => {
  const m = POOLS.match(new RegExp("^const " + name + " = ([^;]+);", "m"));
  assert.ok(m, name + " not found in js/physics/debris-pools.js");
  return "const " + name + " = " + m[1] + ";";
};
// Every counter the seed may read, declared so base and fix both evaluate.
const COUNTERS = [...POOLS.matchAll(/^let (_\w+) = 0;/gm)].map((m) => "let " + m[1] + " = 0;").join("\n");

function harness() {
  const ctx = vm.createContext({ PhysicsConsts, Math, spawned: 0 });
  vm.runInContext([
    extractFn(MAT4, "rng32"),
    constOf("MARBLE_MIN_SPEED"), constOf("MARBLE_LOCK_GATE"), constOf("MARBLE_SLIP_GATE"),
    COUNTERS,
    "const W = { world: {}, tick: 0 }; const _marbles = [{}]; const G = { cars: [] };",
    "function spawnMarble() { spawned++; }",
    extractFn(POOLS, "_firstDraw"),
    extractFn(POOLS, "tyreMarble"),
  ].join("\n"), ctx, { filename: absSrc("js/physics/debris-pools.js") });
  return ctx;
}

test("updatePanels keeps a panel far from the origin when there is no player (#7399 row 18)", async () => {
  // _ageAndCullPool skips the distance cull unless _playerSample().have. updatePanels
  // used the same (0, 0) sample and retired the panel anyway. FAR_DESPAWN_M is 250.
  const d = lateRapier();
  const ready = d.M.ready(); d.finish(); await ready;
  d.G.player = null;
  d.G.cars = [{ s: 0, x: 0 }];
  assert.equal(d.M.prime(), true);
  const panel = {
    live: true, broken: false, joint: null, force: 0, restT: 0, anchor: {},
    body: { isSleeping: () => true, translation: () => ({ x: 400, y: 1, z: 0 }) },
  };
  d.M.__panels().push(panel);
  d.M.step(1 / 60);
  assert.equal(panel.live, true, "no player: a panel 400 m from the origin stays");
  panel.body.isSleeping = () => false;
  d.M.step(1 / 60);
  assert.equal(panel.live, true, "the solve path also keeps it when there is no player");
  d.G.player = { px: 0, pz: 0 };
  d.M.step(1 / 60);
  assert.equal(panel.live, false, "a player at the origin still distance-culls that panel");
});

test("#7088 F10: 200 tyreMarble calls at one fixed slip, no step(), shed at least one marble", () => {
  // Scan slips until one whose frozen-tick roll loses on the first draw: on
  // base that slip never spawns, however often it is called.
  const car = { s: 0, x: 0 };
  let slip = null;
  for (let i = 0; i < 400 && slip === null; i++) {
    const s = 0.1 + i * 0.002;
    const h = harness();
    vm.runInContext("tyreMarble", h)(car, { lock: 0, slip: s, speed: 40 });
    if (h.spawned === 0) slip = s;
  }
  assert.ok(slip !== null, "some slip loses its first 25% roll");
  const ctx = harness();
  const tyreMarble = vm.runInContext("tyreMarble", ctx);
  for (let i = 0; i < 200; i++) tyreMarble(car, { lock: 0, slip, speed: 40 });
  assert.ok(ctx.spawned >= 1, "slip " + slip.toFixed(3) + ": 200 hot calls spawned " + ctx.spawned);
  assert.ok(ctx.spawned < 200, "the 25% rate limit still holds (" + ctx.spawned + "/200)");
  // Still seeded, never Math.random: the same call sequence from a reset sheds the same marbles.
  const again = harness();
  const tm2 = vm.runInContext("tyreMarble", again);
  for (let i = 0; i < 200; i++) tm2(car, { lock: 0, slip, speed: 40 });
  assert.equal(again.spawned, ctx.spawned, "an identical sequence replays identically");
});

// #10144 m1: idle() skipped the solve without draining forces, so the last solved tick's
// per-car force survived the skips and inflated the next queued impact's severity.
test("idle skips zero the stale car force: a sev-3 wall impact after them spawns at sev 3 (#10144 m1)", async () => {
  const d = lateRapier();
  const ready = d.M.ready(); d.finish(); await ready;
  d.G.player = null;
  const car = { s: 0, x: 0, px: 5000, pz: 0, speed: 0, num: 7 };
  d.G.cars = [car];
  assert.equal(d.M.prime(), true);
  d.M.__marbles().push({ live: true, restT: 0,
    body: { isSleeping: () => true, translation: () => ({ x: 0, y: 0.1, z: 0 }), setEnabled() {} } });
  d.M.__seatForce(5000);   // a solved hit worth sev 10 (FORCE_SEV_SCALE 500)
  const skips = d.M.status().stepSkips;
  for (let i = 0; i < 3; i++) d.M.step(1 / 60);
  assert.equal(d.M.status().stepSkips, skips + 3, "three idle skips, no solve");
  assert.equal(d.solves(), 0);
  assert.equal(d.M.__force(), 0, "a skipped tick solved no force");
  assert.equal(d.M.status().lastForce, 0, "status() does not read the stale force");
  d.M.wallImpact(car, 1, 3);   // vIn 3, speed 0, no G.pace: paceSev is identity → sev 3
  assert.equal(d.M.status().queued, 1);
  d.M.step(1 / 60);
  const imp = d.M.status().lastImpact;
  assert.equal(imp && imp.kind, "wall");
  assert.equal(imp.sev, 3, "the impact keeps its own severity");
});

// #10144 m2: a second hard hit at the same spot co-located new dynamic panels with live ones.
test("promoteBarrier twice at the same c.s keeps the panel count at n (#10144 m2)", () => {
  const ctx = vm.createContext({ PhysicsConsts,
    Tracks: { sample(_t, _s, out) { out.p = [0, 0, 0]; out.r = [1, 0, 0]; out.t = [0, 0, 1]; return out; },
              wallAt: () => 8 },
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8") + "; this.M4 = M4;", ctx, { filename: absSrc("js/core/mat4.js") });
  // build() seats the handle map beside the shard pools; the rig skips build, so seat it here.
  const src = POOLS.replace("let _panelHandles = null;", "let _panelHandles = new Map();");
  assert.notEqual(src, POOLS, "_panelHandles declaration moved — update this rig");
  vm.runInContext(src + "; this.DebrisPools = DebrisPools;", ctx, { filename: absSrc("js/physics/debris-pools.js") });
  let handle = 0, bodies = 0;
  const desc = () => { const o = { setTranslation: () => o, setRotation: () => o, setMass: () => o, setFriction: () => o, setRestitution: () => o }; return o; };
  const RAPIER = {
    RigidBodyDesc: { fixed: desc, dynamic: desc },
    ColliderDesc: { cuboid: desc },
    JointData: { fixed: () => ({}) },
    ActiveEvents: { CONTACT_FORCE_EVENTS: 1 },
  };
  const world = {
    createRigidBody: () => { bodies++; return {}; },
    createCollider: () => ({ handle: handle++, setActiveEvents() {}, setContactForceEventThreshold() {} }),
    createImpulseJoint: () => ({}),
  };
  const W = { G: { track: {}, cars: [] }, world, RAPIER, breakBarriers: true, FORCE_MIN: 1 };
  const P = vm.runInContext("DebrisPools", ctx).create(W);
  const c = { s: 120, x: 7 };
  const n = P.promoteBarrier(c, 1, 20);
  assert.ok(n >= 2, "a hard hit promotes a few panels (" + n + ")");
  assert.equal(P._panels().length, n);
  const made = bodies;
  assert.equal(P.promoteBarrier(c, 1, 20), 0, "the same spot reuses the live panels");
  assert.equal(P._panels().length, n, "the panel count stays at n");
  assert.equal(bodies, made, "no new Rapier bodies");
  assert.ok(P.promoteBarrier(c, -1, 20) > 0, "the far-side wall at the same s still promotes");
  assert.ok(P.promoteBarrier({ s: 400, x: 7 }, 1, 20) > 0, "a hit further down the same wall still promotes");
});

// #11013: start-line wrap — L-0.4 and 0.4 are the same barrier spot; second hit must not duplicate panels.
test("promoteBarrier wraps s: a hit just before and after the start line shares one cluster (#11013)", () => {
  const L = 1000;
  const ctx = vm.createContext({ PhysicsConsts,
    Tracks: { sample(_t, _s, out) { out.p = [0, 0, 0]; out.r = [1, 0, 0]; out.t = [0, 0, 1]; return out; },
              wallAt: () => 8 },
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8") + "; this.M4 = M4;", ctx, { filename: absSrc("js/core/mat4.js") });
  const src = POOLS.replace("let _panelHandles = null;", "let _panelHandles = new Map();");
  vm.runInContext(src + "; this.DebrisPools = DebrisPools;", ctx, { filename: absSrc("js/physics/debris-pools.js") });
  let handle = 0, bodies = 0;
  const desc = () => { const o = { setTranslation: () => o, setRotation: () => o, setMass: () => o, setFriction: () => o, setRestitution: () => o }; return o; };
  const RAPIER = {
    RigidBodyDesc: { fixed: desc, dynamic: desc },
    ColliderDesc: { cuboid: desc },
    JointData: { fixed: () => ({}) },
    ActiveEvents: { CONTACT_FORCE_EVENTS: 1 },
  };
  const world = {
    createRigidBody: () => { bodies++; return {}; },
    createCollider: () => ({ handle: handle++, setActiveEvents() {}, setContactForceEventThreshold() {} }),
    createImpulseJoint: () => ({}),
  };
  const W = { G: { track: { total: L }, cars: [] }, world, RAPIER, breakBarriers: true, FORCE_MIN: 1 };
  const P = vm.runInContext("DebrisPools", ctx).create(W);
  const n = P.promoteBarrier({ s: L - 0.4, x: 7 }, 1, 20);
  assert.ok(n >= 1, "first strike promotes panels");
  const count = P._panels().length;
  const made = bodies;
  assert.equal(P.promoteBarrier({ s: 0.4, x: 7 }, 1, 20), 0, "the wrap-equivalent spot reuses live panels");
  assert.equal(P._panels().length, count);
  assert.equal(bodies, made, "no duplicate Rapier bodies");
  assert.ok(P.promoteBarrier({ s: 3, x: 7 }, 1, 20) > 0, "a hit 3 m past the line still promotes");
});

// #11564 C2: updatePanels had only the far and rest tests, so a panel that fell through the world lived on
// until far/rest despawn. It now culls below W.floorY like _ageAndCullPool does.
test("updatePanels despawns a panel that fell below floorY on the next step", async () => {
  const d = lateRapier();
  const ready = d.M.ready(); d.finish(); await ready;
  d.G.player = { px: 0, pz: 0 };
  assert.equal(d.M.prime(), true);
  d.M.__floor(-30);   // buildWorld is stubbed in this rig; seat the kill plane by hand
  let y = 1;
  const panel = {
    live: true, broken: true, joint: null, force: 0, restT: 0, anchor: {},
    body: { isSleeping: () => false, translation: () => ({ x: 5, y, z: 0 }) },
  };
  d.M.__panels().push(panel);
  d.M.step(1 / 60);
  assert.equal(panel.live, true, "a panel above the floor, near the player and still moving stays");
  y = -31;
  d.M.step(1 / 60);
  assert.equal(panel.live, false, "below floorY it despawns on the next step");
});

// #12613 row 3: the spawn loop stops when the pool runs dry, so the stat must count bodies, not the ask.
test("a wall impact into an empty shard pool reports spawned 0, not the requested count (#12613)", async () => {
  const d = lateRapier();
  const ready = d.M.ready(); d.finish(); await ready;
  d.G.player = null;
  const car = { s: 0, x: 0, px: 5000, pz: 0, speed: 0, num: 7 };
  d.G.cars = [car];
  assert.equal(d.M.prime(), true);   // the rig's buildWorld seats no shard slots: cap 0
  const before = d.M.status().spawned;
  d.M.wallImpact(car, 1, 12);        // sev 12 asks for the most shards (8)
  assert.equal(d.M.status().queued, 1);
  d.M.step(1 / 60);
  const imp = d.M.status().lastImpact;
  assert.equal(imp && imp.kind, "wall");
  assert.equal(imp.spawned, 0, "no slot, no shard");
  assert.equal(d.M.status().spawned, before, "the running total agrees");
});

// #12613 row 2: drop() emptied _furn but kept the sorted-arc cache pointing at the dead world's cone list.
test("drop() releases the furniture arc cache with the dropped world's cones (#12613)", () => {
  const ctx = vm.createContext({ PhysicsConsts });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8") + "; this.M4 = M4;", ctx, { filename: absSrc("js/core/mat4.js") });
  const src = POOLS.replace("return { build, drop,",
    "return { __seatFurn(list) { _furn = list; }, __arcs: () => _furnArcs(), __sorted: () => [_furnSortedFor, _furnSortedN, _furnS.length], build, drop,");
  assert.notEqual(src, POOLS, "DebrisPools' return line moved — update this rig");
  vm.runInContext(src + "; this.DebrisPools = DebrisPools;", ctx, { filename: absSrc("js/physics/debris-pools.js") });
  const P = vm.runInContext("DebrisPools", ctx).create({ G: { track: {}, cars: [] } });
  const cones = [{ s: 40 }, { s: 10 }];
  P.__seatFurn(cones);
  assert.deepEqual(Array.from(P.__arcs()), [10, 40]);
  assert.equal(P.__sorted()[0], cones, "the cache holds the live cone list");
  P.drop();
  const [forList, n, len] = P.__sorted();
  assert.equal(forList, null, "the dropped world's cones are no longer referenced");
  assert.equal(n, -1);
  assert.equal(len, 0);
});

// #13061 D3 determinism pin: tyreMarble gates on the seed's first draw without building the rng32
// closure. The gate decision and the stream spawnMarble draws from must match the old
// `const r = rng32(seed); if (r() > 0.25) return; spawnMarble(c, m, r)` for every seed.
test("tyreMarble: closure-free gate keeps the gate decision and spawn stream bit-identical", () => {
  const M4ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8") + "; this.M4 = M4;", M4ctx, { filename: absSrc("js/core/mat4.js") });
  const realRng = vm.runInContext("M4.rng32", M4ctx);
  const constants = ["MARBLE_MIN_SPEED", "MARBLE_LOCK_GATE", "MARBLE_SLIP_GATE"]
    .map(name => POOLS.match(new RegExp(`const ${name} = [^;]+;`))[0]).join("\n");
  let made = 0;
  const spawns = [];
  const cars = [{ s: 0, x: 0 }, { s: 5, x: 1 }, { s: 9, x: -1 }];
  const ctx = vm.createContext({
    W: { world: {}, tick: 0 }, _marbles: [{}], G: { cars }, _marbleRoll: 0,
    rng32: (seed) => { made++; return realRng(seed); },
    spawnMarble: (c, m, r) => spawns.push([cars.indexOf(c), r(), r(), r(), r()]),
  });
  vm.runInContext(`${constants}\nvar _marbleRoll = 0;\n${extractFn(POOLS, "_firstDraw")}\n${extractFn(POOLS, "tyreMarble")}`, ctx,
    { filename: absSrc("js/physics/debris-pools.js") });
  const fd = vm.runInContext("_firstDraw", ctx), tyreMarble = vm.runInContext("tyreMarble", ctx);

  const edge = [0, 1, -1, 0x7fffffff, -0x80000000, 0x6D2B79F5, -0x6D2B79F5, 0x3A7B, 0x5EED];
  for (let i = 0; i < 4000; i++) edge.push(Math.imul(i + 1, 0x9E3779B1) ^ Math.imul(i, 0x85EBCA6B));
  for (const seed of edge) assert.equal(fd(seed), realRng(seed)(), `first draw differs for seed ${seed}`);

  // Reference: the pre-#13061 body, replayed from the same seed formula.
  const expected = [];
  let roll = 0, gated = 0;
  for (let tick = 0; tick < 300; tick++) {
    ctx.W.tick = tick;
    cars.forEach((c, ci) => {
      const m = { lock: 0.95, slip: 0.02 + ((tick * 7 + ci) % 13) * 0.01, speed: 40 };
      const seed = (Math.imul(tick + 1, 0x9E3779B1) ^ Math.imul(ci + 1, 0x85EBCA6B)
                  ^ Math.imul(++roll, 0xC2B2AE35) ^ (Math.floor(m.slip * 997) | 0)) | 0;
      const r = realRng(seed);
      if (r() > 0.25) gated++;
      else expected.push([ci, r(), r(), r(), r()]);
      tyreMarble(c, m);
    });
  }
  assert.deepEqual(spawns, expected, "gate decisions and spawn draws match the old rng32 path");
  assert.ok(gated > 0 && expected.length > 0, "the seed list exercises both sides of the gate");
  assert.equal(made, expected.length, "a gated-out call builds no rng32 closure");
});

test("debris draw: a new gfx builds its own batches and meshes, never the old one's (#16221)", () => {
  for (const instancing of [true, false]) {
    const h = debrisDrawHarness(instancing), list = [h.slot(1)], used = [];
    const backend = (name) => ({ ...h.gfx,
      createInstancedBatch: (_g, mats) => ({ instances: mats.length / 16, name }), createMesh: () => ({ name }),
      drawInstanced: (b) => { used.push(name + ":" + b.name); }, draw: (m) => { used.push(name + ":" + m.name); } });
    for (const name of ["old", "new"]) { Object.assign(h.gfx, backend(name)); h.draw(list, 1); }
    assert.deepEqual(used, ["old:old", "new:old"], "one gfx object keeps its handles");
    used.length = 0;
    const uploads = h.calls.uploads.length;
    h.draw(list, 1, 24, true, backend("other"));
    assert.deepEqual(used, ["other:other"]);
    if (instancing) assert.equal(h.calls.uploads.length, uploads + 1, "the new batch gets its matrices though no pose moved");
    assert.equal(h.calls.freed, 0, "the old gfx's handles are not freed through the new one");
  }
});
