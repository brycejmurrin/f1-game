/* #10869: rebaseTickClock must move interp's presentedAt with the tick clock (G034),
   and a second finishing LAP inside the slack must not replace finishT (G037). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { netStubG } from "../helpers/fake-g.mjs";
import { ROOT } from "../helpers/root.mjs";

seedLogGlobal();
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
globalThis.M4 = eval(src("js/core/mat4.js") + ";M4");
globalThis.NetInterp = eval(src("js/net/interp.js") + ";NetInterp");
globalThis.NetSnapshot = eval(src("js/net/snapshot.js") + ";NetSnapshot");
globalThis.NetIce = eval(src("js/net/ice.js") + ";NetIce");
globalThis.NetTransport = eval(src("js/net/transport.js") + ";NetTransport");
globalThis.NetLoopback = eval(src("js/net/transport-loopback.js") + ";NetLoopback");
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");
globalThis.NetSession = eval(src("js/net/session.js") + ";NetSession");
const spectatePath = path.join(ROOT, "js/net/spectate.js");
globalThis.NetSpectate = fs.existsSync(spectatePath)
  ? eval(fs.readFileSync(spectatePath, "utf8") + ";NetSpectate")
  : undefined;
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");
const NetPlay = eval(src("js/net/netplay.js") + ";NetPlay");
globalThis.Tracks = { sample: (_track, _s, out) => { out.t[0] = 0; out.t[2] = 1; return out; } };

function stubG(n = 4, local = 0) {
  const G = netStubG(n, local, { track: { total: 5000, n: 500, def: { id: "monza" } } });
  for (const c of G.cars) c.lap = 1;
  return G;
}

function fakeSession() {
  const events = new Map();
  let snap = null;
  let close = null;
  return {
    sent: [], states: [],
    clearHandlers() { events.clear(); snap = null; close = null; return this; },
    onSnapshot(fn) { snap = fn; return this; },
    onClose(fn) { close = fn; return this; },
    onEvent(type, fn) {
      if (!events.has(type)) events.set(type, []);
      events.get(type).push(fn);
      return this;
    },
    sendEvent(type, data) { this.sent.push({ type, data }); return true; },
    sendState(pkt) { this.states.push(pkt); return true; },
    pump() { return true; },
    alive: () => true,
    peerToLocal: (t) => t,
    onClockStep(fn) { this._clockStep = fn; return this; },
    stepClock() { if (this._clockStep) this._clockStep(); },
    setTimeoutMs: (ms) => ms,
    stats: () => ({}),
    close() { const fn = close; close = null; if (fn) fn("local"); },
    feed(tick, wire, car, at = tick) {
      if (snap) snap(NetSnapshot.decodeSnapshot(NetSnapshot.encodeSnapshot(tick, [{ id: wire, car }])), at);
    },
    deliver(type, data) { for (const fn of events.get(type) || []) fn(data); },
  };
}

const pose = (s, lap = 1) => ({ s, x: 0, head: 0, speed: 60, gear: 5, lap });

function hostWith2() {
  const G = stubG(3, 0); G.lapsTarget = 5;
  const net = NetPlay.create(G);
  const a = fakeSession(), b = fakeSession();
  const r = net.start({ role: "host", session: a,
    sessions: [{ id: "a", session: a, kind: "driver" }, { id: "b", session: b, kind: "driver" }],
    peers: [{ id: "a", kind: "driver" }, { id: "b", kind: "driver" }] });
  assert.equal(r.ok, true);
  return { G, net, a, b };
}

// Pose time of one car in an aged relay: header tick minus that car's age.
function relayedAt(pkt, wire) {
  const dec = NetSnapshot.decodeSnapshot(pkt);
  const car = dec && dec.cars.find((c) => c.id === wire);
  if (!dec || !car) return null;
  return dec.tick - car.age;
}

test("#10869 G034: a backward tick keeps the relayed pose on the new clock and accepts the next packet", () => {
  const { G, net, a, b } = hostWith2();
  const wire = net.status().remotes[0].wire;
  const car = G.cars[wire];
  const JUMP = 8_000;                 // past the 3 s "tick ahead" refusal
  const t0 = 20_000;
  a.feed(t0, wire, pose(141.25), t0);
  net.tick(t0);
  assert.ok(car.s < 150, "precondition: the first pose is on the car, got " + car.s);
  b.states.length = 0;
  const now = t0 - JUMP;
  net.tick(now);
  const stamped = b.states.map((pkt) => relayedAt(pkt, wire)).filter((t) => t != null);
  assert.ok(stamped.length, "the host still relays the rival after the clock step");
  assert.ok(stamped.every((t) => t <= now + 250),
    "presentedAt stays with the clock; relay stamp " + stamped.join(",") + " is not after " + now);

  // The peer's clock did not jump. Its next tick is ahead of our new arrival
  // by the whole step — that used to be refused, and the car stayed at 141.25.
  const peerTick = t0 + 800;
  const arrival = now + 800;
  a.feed(peerTick, wire, pose(197.5), arrival);
  net.tick(arrival);
  assert.ok(car.s > 170, "the post-jump pose is presented, got s=" + car.s);

  // The session offset then absorbs the same jump and drops the old-domain
  // buffer. Later poses are already on the new clock: they must interpolate,
  // not sit on the 250 ms extrapolation cap for the rest of the race.
  a.peerToLocal = (t) => t - JUMP;
  a.stepClock();
  const local = arrival + 200;
  a.feed(peerTick + 200, wire, pose(210), local);
  a.feed(peerTick + 300, wire, pose(216), local + 100);
  net.tick(local + 100);
  assert.ok(car.s >= 205 && car.s <= 216.5,
    "a pose after the clock step still interpolates, got s=" + car.s);
  net.stop();
});

test("#10869 G037: a second LAP inside the finish slack does not replace finishT or get relayed", () => {
  const { G, net, a, b } = hostWith2();
  G.lapsTarget = 2;
  G.raceT = 300;
  const wire = net.status().remotes[0].wire;
  const car = G.cars[wire];
  car.lap = 3;
  const lap = { time: 90, code: car.code, driverId: car.driverId };
  a.deliver("lap", { ...lap, fin: 300 });
  assert.equal(car.finished, true, "precondition: the first crossing finishes the car");
  assert.equal(car.finishT, 300);
  a.deliver("lap", { ...lap, fin: 295.15 });
  assert.equal(car.finishT, 300, "a second fin 4.85 s earlier must not overwrite the finish");
  const fins = b.sent.filter((m) => m.type === "lap" && m.data && m.data.fin != null).map((m) => m.data.fin);
  assert.deepEqual(fins, [300], "the host does not relay the replacement finish, got " + fins.join(","));
  net.stop();
});

test("#10869 G037: a second fin while the first is held does not replace it or the relay", () => {
  const { G, net, a, b } = hostWith2();
  G.lapsTarget = 2;
  G.raceT = 300;
  const wire = net.status().remotes[0].wire;
  const car = G.cars[wire];
  assert.ok(car.lap < 3, "precondition: the pose is short of the finishing lap");
  const lap = { time: 90, code: car.code, driverId: car.driverId, lap: 3 };
  a.deliver("lap", { ...lap, fin: 300 });
  assert.notEqual(car.finished, true, "precondition: the first fin waits for the pose");
  assert.equal(car._nFin, 300);
  a.deliver("lap", { ...lap, fin: 295.15 });
  assert.equal(car._nFin, 300, "the held finish stays the first crossing");
  const fins = () => b.sent.filter((m) => m.type === "lap" && m.data && m.data.fin != null).map((m) => m.data.fin);
  assert.deepEqual(fins(), [300], "the host does not relay the replacement, got " + fins().join(","));
  car.lap = 3;
  const t = 50_000;
  a.feed(t, wire, pose(100, 3), t);
  a.feed(t + 50, wire, pose(120, 3), t + 50);
  net.tick(t + 40);
  assert.equal(car.finished, true);
  assert.equal(car.finishT, 300, "the crossing latches the first fin, not the later one");
  assert.deepEqual(fins(), [300]);
  net.stop();
});

test("#10869 G037: the owner's first fin still replaces a pose-fallback finish", () => {
  const { G, net, a, b } = hostWith2();
  G.lapsTarget = 2;
  G.raceT = 300;
  const wire = net.status().remotes[0].wire;
  const car = G.cars[wire];
  car.lap = 3;
  const t = 50_000;
  a.feed(t, wire, pose(100, 3), t);
  a.feed(t + 50, wire, pose(120, 3), t + 50);
  net.tick(t + 40);
  assert.equal(car.finished, true, "precondition: the pose fallback finishes the car");
  assert.equal(car.finishT, 300);
  const lap = { time: 90, code: car.code, driverId: car.driverId, lap: 3 };
  a.deliver("lap", { ...lap, fin: 298.4 });
  assert.equal(car.finishT, 298.4, "the owner's crossing overrides the late pose stamp");
  a.deliver("lap", { ...lap, fin: 296 });
  assert.equal(car.finishT, 298.4, "a later fin does not move it again");
  const fins = b.sent.filter((m) => m.type === "lap" && m.data && m.data.fin != null).map((m) => m.data.fin);
  assert.deepEqual(fins, [298.4], "only the owner's first fin is relayed, got " + fins.join(","));
  net.stop();
});

test("#11625 m1: a backward tick keeps the AI strategy stagger and sends no retired-AI LAP again", () => {
  const G = stubG(8, 0); G.lapsTarget = 5;
  const net = NetPlay.create(G);
  const a = fakeSession();
  assert.equal(net.start({ role: "host", session: a,
    sessions: [{ id: "a", session: a, kind: "driver" }], peers: [{ id: "a", kind: "driver" }] }).ok, true);
  const retired = G.cars[7]; retired.retired = true; retired.dnf = "engine";
  const model = a.sent.find((m) => m.type === "model");
  assert.ok(model, "precondition: the host offered its model");
  a.deliver("model", { ...model.data, epoch: "guest-epoch", ack: true });
  const ai = G.cars.filter((c) => !c.local && !c.human && !c.retired).length;
  assert.ok(ai >= 4, "precondition: several live AI cars, got " + ai);
  const strat = () => a.sent.filter((m) => m.type === "strategy").length;
  const retiredLaps = () => a.sent.filter((m) => m.type === "lap" && m.data && m.data.driverId === retired.driverId).length;
  const t = 20_000;
  a.sent.length = 0;
  net.tick(t);
  assert.ok(strat() >= ai, "precondition: the epoch's arrival sends every AI car, got " + strat());
  assert.equal(retiredLaps(), 1, "precondition: the arrival re-sends the retired AI's LAP once");
  a.sent.length = 0;
  net.tick(t - 500);
  assert.equal(strat(), 0, "a backward tick sends no strategy burst (nothing is due 500 ms after the arrival), " + ai + " AI cars");
  assert.equal(retiredLaps(), 0, "a backward tick does not re-send the retired AI's LAP");
  net.stop();
});
