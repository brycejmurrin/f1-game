/* Contact with a moving friend: two different poses, netPlay.tick, then the
 * real solver, compared with where the owner really is. Slow VM suite.
 *
 * Run: node --test tests/unit/net-contact-moving-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const DT = 1 / 60;

function fakeSession() {
  return {
    snap: null, step: null,
    clearHandlers() { this.snap = null; this.step = null; return this; },
    onSnapshot(f) { this.snap = f; return this; },
    onClose() { return this; },
    onEvent() { return this; },
    onClockStep(f) { this.step = f; return this; },
    sendEvent() { return true; }, sendState() { return true; },
    pump() { return true; }, alive: () => true, lagMs: () => 0, rtt: () => 0, synced: () => true,
    peerToLocal: (t) => t, localToPeer: (t) => t, stats: () => ({}), close() { return true; },
    setTimeoutMs() {},
  };
}

function solver(G, hooks = {}) {
  const ctx = vm.createContext({
    PhysicsConsts, Math, Number, Object, WeakMap,
    Log: { info() {}, enabled: () => false }, Tracks: { wallAt: () => 100 },
    TrackPit: { EXIT_WALL_W: 0.35 },
    IncidentSim: hooks.IncidentSim || { owns: () => false, notifyCar() {} },
    DebrisWorld: hooks.DebrisWorld || { active: () => false, carImpact() {} },
  });
  for (const file of ["js/core/mat4.js", "js/physics/ai-start.js", "js/physics/ai-band.js",
    "js/physics/ai-drive.js", "js/physics/contact-geometry.js", "js/physics/collide.js"]) {
    vm.runInContext(readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  return vm.runInContext("Collide", ctx).create(G, hooks.fx || (() => {}), () => false);
}

test("contact with a moving friend uses the predicted pose, not the delayed draw", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    await g.race("redbull", "day", "dry", { grid: "tier" });
    const G = g.G, session = fakeSession();
    assert.equal(G.netPlay.start({ role: "guest", session, hostAi: true }).ok, true);
    const me = G.player;
    const friend = G.cars.find((c) => c !== me && G.netPlay.owns(c));
    assert.ok(friend, "the guest holds a net-owned rival");
    const wire = G.wireId(friend);
    const feed = (s, x, speed, at) => session.snap(g.sandbox.NetSnapshot.decodeSnapshot(
      g.sandbox.NetSnapshot.encodeSnapshot(at, [{
        id: wire, car: { s, x, head: 0, speed, gear: 6, lap: 1, deploying: false, offroad: false, onKerb: false },
      }])), at);

    const t0 = 30_000;
    feed(200, -6, 40, t0);
    feed(208, 6, 80, t0 + 100);     // two DIFFERENT messages: the car moved across more than a yawed width
    G.netPlay.tick(t0 + 150);       // sample is mid-blend; predict is past the newer packet
    assert.equal(friend._nOk, true, "predict wrote a contact pose");
    assert.ok(Math.abs(friend._nSpd - 80) < 6, `contact speed follows the newer packet, got ${friend._nSpd}`);
    assert.ok(Math.abs(friend._nSpd - friend.speed) > 8,
      `contact speed is not the delayed draw (${friend.speed} vs ${_n(friend._nSpd)})`);
    assert.ok(friend._nProg > friend.prog + 2,
      `predicted prog ${_n(friend._nProg)} leads the delayed draw ${friend.prog}`);
    assert.ok(Math.abs(friend._nX - 6) < 0.6, `predicted lane follows the newer packet, got ${friend._nX}`);
    assert.ok(Math.abs(friend._nX - friend.x) > 3,
      `predicted lane leads the delayed draw ${friend.x} vs ${friend._nX}`);

    // Player sits on the PREDICTED pose. Drawn-pose contact would miss or hit late.
    me.s = friend._nProg - (friend.lap - 1) * G.track.total;
    me.prog = friend._nProg - 3.2;
    me.x = friend._nX;
    me.speed = 70;
    me.lap = friend.lap;
    const before = me.speed;
    const collide = solver(G);
    collide.resolveCollisions([me, friend], DT);
    assert.ok(me.speed < before - 0.4, `the solver hit the predicted car, speed ${before} -> ${me.speed}`);

    // Drawn-pose overlap with a gap to the prediction must NOT fire.
    const g2speed = 70;
    me.speed = g2speed;
    me.prog = friend.prog - 3.2;
    me.x = friend.x;
    me.s = friend.s;
    collide.resolveCollisions([me, friend], DT);
    assert.ok(Math.abs(me.speed - g2speed) < 0.35,
      `no phantom bump at the delayed draw, speed stayed ${me.speed}`);
  } finally { g.close(); }
});

function _n(v) { return Number(v).toFixed(2); }

test("a 22-car field buckets contact on the predicted progress", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    await g.race("redbull", "day", "dry", { grid: "tier" });
    const G = g.G, session = fakeSession();
    assert.equal(G.cars.length >= 22, true, "a full field");
    assert.equal(G.netPlay.start({ role: "guest", session, hostAi: true }).ok, true);
    const me = G.player;
    const friend = G.cars.find((c) => c !== me && G.netPlay.owns(c));
    const wire = G.wireId(friend);
    const feed = (s, at) => session.snap(g.sandbox.NetSnapshot.decodeSnapshot(
      g.sandbox.NetSnapshot.encodeSnapshot(at, [{
        id: wire, car: { s, x: 0, head: 0, speed: 140, gear: 6, lap: 1 },
      }])), at);
    feed(300, 40_000);
    feed(314, 40_100);   // 140 m/s: interp delay opens more than two yawed buckets
    G.netPlay.tick(40_250);
    assert.ok(friend._nProg - friend.prog > 12,
      `predicted prog leads the delayed draw by more than two buckets, ${friend.prog} vs ${friend._nProg}`);
    me.prog = friend._nProg - 3.0;
    me.s = friend.s;
    me.x = friend._nX;
    me.speed = 160;
    me.yawVis = 0;
    friend.yawVis = 0;
    for (const c of G.cars) {
      if (c === me || c === friend) continue;
      c.prog = me.prog + 80; c.s = (c.prog % G.track.total + G.track.total) % G.track.total; c.x = 8;
    }
    const before = me.speed;
    solver(G).resolveCollisions(G.cars.slice(), DT);
    assert.ok(me.speed < before - 0.3, `22-car contact still uses predicted prog, ${before} -> ${me.speed}`);
  } finally { g.close(); }
});

test("a net-owned friend is a static body: full bounce stays on the local car, either pair order", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    await g.race("redbull", "day", "dry", { grid: "tier" });
    const G = g.G, session = fakeSession();
    assert.equal(G.netPlay.start({ role: "guest", session, hostAi: true }).ok, true);
    const me = G.player;
    const friend = G.cars.find((c) => c !== me && G.netPlay.owns(c));
    const wire = G.wireId(friend);
    session.snap(g.sandbox.NetSnapshot.decodeSnapshot(g.sandbox.NetSnapshot.encodeSnapshot(50_000, [{
      id: wire, car: { s: me.s + 3, x: me.x, head: 0, speed: 20, gear: 4, lap: me.lap || 1 },
    }])), 50_000);
    session.snap(g.sandbox.NetSnapshot.decodeSnapshot(g.sandbox.NetSnapshot.encodeSnapshot(50_100, [{
      id: wire, car: { s: me.s + 3.2, x: me.x, head: 0, speed: 18, gear: 4, lap: me.lap || 1 },
    }])), 50_100);
    G.netPlay.tick(50_200);
    const hit = (order) => {
      friend.prog = friend._nProg; friend.x = friend._nX; friend.speed = 20; friend.vLat = 0;
      me.prog = friend._nProg - 2.2; me.x = friend._nX; me.speed = 70; me.vLat = 0;
      me.yawVis = 0.9; me.human = true; me.yawRateCur = 0;
      const beforeMe = me.speed, beforeFr = friend.speed;
      const beforeProg = friend.prog, beforeX = friend.x;
      solver(G).resolveCollisions(order.filter((c) => c === me || c === friend), DT);
      return {
        dMe: beforeMe - me.speed, dFr: Math.abs(friend.speed - beforeFr),
        dProg: Math.abs(friend.prog - beforeProg), dX: Math.abs(friend.x - beforeX),
      };
    };
    const friendFirst = hit([friend, me, ...G.cars.filter((c) => c !== me && c !== friend)]);
    const playerFirst = hit([me, friend, ...G.cars.filter((c) => c !== me && c !== friend)]);
    assert.ok(friendFirst.dMe > 50, `static friend takes none of the bounce, player lost ${friendFirst.dMe}`);
    assert.ok(playerFirst.dMe > 50, `player-first still dumps the bounce on the player, lost ${playerFirst.dMe}`);
    assert.ok(friendFirst.dMe > playerFirst.dMe * 0.7,
      `friend-first keeps full bounce, ${friendFirst.dMe} vs player-first ${playerFirst.dMe}`);
    assert.ok(friendFirst.dFr < 0.2, "the friend's posed speed is not rewritten");
    assert.ok(playerFirst.dFr < 0.2, "either pair order");
    assert.ok(friendFirst.dProg < 0.05 && friendFirst.dX < 0.05,
      `friend-first leaves the posed car parked, dProg ${friendFirst.dProg} dX ${friendFirst.dX}`);
    assert.ok(playerFirst.dProg < 0.05 && playerFirst.dX < 0.05,
      `player-first leaves the posed car parked, dProg ${playerFirst.dProg} dX ${playerFirst.dX}`);
  } finally { g.close(); }
});

test("rear-ending a friend does not hand that car to the local incident sim", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    await g.race("redbull", "day", "dry", { grid: "tier" });
    const G = g.G, session = fakeSession();
    assert.equal(G.netPlay.start({ role: "guest", session, hostAi: true }).ok, true);
    const me = G.player;
    const friend = G.cars.find((c) => c !== me && G.netPlay.owns(c));
    const wire = G.wireId(friend);
    session.snap(g.sandbox.NetSnapshot.decodeSnapshot(g.sandbox.NetSnapshot.encodeSnapshot(60_000, [{
      id: wire, car: { s: 400, x: 0, head: 0, speed: 30, gear: 4, lap: 1 },
    }])), 60_000);
    session.snap(g.sandbox.NetSnapshot.decodeSnapshot(g.sandbox.NetSnapshot.encodeSnapshot(60_100, [{
      id: wire, car: { s: 403, x: 0, head: 0, speed: 28, gear: 4, lap: 1 },
    }])), 60_100);
    G.netPlay.tick(60_200);
    me.prog = friend._nProg - 3.0; me.x = friend._nX; me.speed = 70;
    me.yawVis = 0; me.human = true; me.vLat = 0; friend.yawVis = 0; friend.x = friend._nX;
    const before = me.speed;
    const notified = [];
    solver(G, {
      IncidentSim: { owns: () => false, notifyCar(a, b) { notified.push([a, b]); } },
      DebrisWorld: { active: () => true, carImpact() {} },
      fx: () => {},
    }).resolveCollisions([me, friend], DT);
    assert.ok(me.speed < before - 0.3, `the rear-end actually hit, ${before} -> ${me.speed}`);
    assert.equal(notified.length, 0, "a net-owned friend is never a live incident body");
  } finally { g.close(); }
});

test("after a backwards tick clock, contact still predicts on the shifted timeline", async () => {
  const g = await createGame({ carMeshes: false });
  try {
    await g.race("redbull", "day", "dry", { grid: "tier" });
    const G = g.G, session = fakeSession();
    assert.equal(G.netPlay.start({ role: "guest", session, hostAi: true }).ok, true);
    const friend = G.cars.find((c) => c !== G.player && G.netPlay.owns(c));
    const wire = G.wireId(friend);
    const feed = (s, at) => session.snap(g.sandbox.NetSnapshot.decodeSnapshot(
      g.sandbox.NetSnapshot.encodeSnapshot(at, [{
        id: wire, car: { s, x: 0, head: 0, speed: 80, gear: 6, lap: 1 },
      }])), at);
    feed(100, 70_000);
    feed(108, 70_100);
    G.netPlay.tick(70_200);
    const before = friend._nProg;
    G.netPlay.tick(70_200 - 400);   // backwards step rebases the interp shift
    feed(109, 70_200 - 300);
    G.netPlay.tick(70_200 - 200);
    assert.equal(friend._nOk, true);
    assert.ok(friend._nProg > friend.prog + 2,
      `after the clock step predict still leads the delayed draw, ${friend.prog} vs ${friend._nProg}`);
    assert.ok(Math.abs(friend._nProg - before) < 20,
      `contact pose stayed on the moving car after the clock step, ${before} -> ${friend._nProg}`);
  } finally { g.close(); }
});
