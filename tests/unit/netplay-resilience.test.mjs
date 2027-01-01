/* Drop and spectate contracts for the race connection layer.
 *
 * A dropped driver's car goes to AI while the host race keeps running;
 * spectators share the host's connection fan-out but never consume a car seat
 * or publish authoritative state.
 */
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
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");   // NetSession / QualiWire / NetPlay read the wire table
globalThis.NetSession = eval(src("js/net/session.js") + ";NetSession");
const spectatePath = path.join(ROOT, "js/net/spectate.js");
globalThis.NetSpectate = fs.existsSync(spectatePath)
  ? eval(fs.readFileSync(spectatePath, "utf8") + ";NetSpectate")
  : undefined;
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");   // hand-back goes through CarFields.retire/unretire (#7930 m8b)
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
    sendState(bytes) { this.states.push(NetSnapshot.decodeSnapshot(bytes)); return true; },
    pump() { return true; },
    alive: () => true,
    synced: () => true,
    peerToLocal: (t) => t,
    setTimeoutMs: (ms) => ms,
    stats: () => ({}),
    close() { const fn = close; close = null; if (fn) fn("local"); },
    drop(why = "transport") { if (close) close(why); },
    feed(tick, wire, car, at = tick) {
      if (snap) snap(NetSnapshot.decodeSnapshot(NetSnapshot.encodeSnapshot(tick, [{ id: wire, car }])), at);
    },
    deliver(type, data) {
      for (const fn of events.get(type) || []) fn(data);
    },
  };
}

const pose = (s) => ({ s, x: 0, head: 0, speed: 60, gear: 5, lap: 1 });

test("a dropped driver hands its car to AI while the host race stays live", () => {
  const hostG = stubG(3, 0), guestG = stubG(3, 1);
  const host = NetPlay.create(hostG), guest = NetPlay.create(guestG);
  const firstWire = NetTransport.loopback({ latencyMs: 0 });
  const firstHost = NetSession.create({ transport: firstWire[0] });
  const firstGuest = NetSession.create({ transport: firstWire[1] });
  assert.equal(host.start({
    role: "host",
    session: firstHost,
    sessions: [{ id: "driver-a", session: firstHost, kind: "driver" }],
    peers: [{ id: "driver-a", kind: "driver" }],
  }).ok, true);
  assert.equal(guest.start({ role: "guest", session: firstGuest }).ok, true);
  let t = 1000;
  for (let i = 0; i < 20; i++) { t += 25; host.tick(t); guest.tick(t); }
  const wire = host.status().remotes[0].wire;
  const car = hostG.cars[wire];

  firstGuest.close();
  for (let i = 0; i < 5; i++) { t += 25; host.tick(t); guest.tick(t); }
  assert.equal(host.status().active, true, "the host race keeps running when its last driver drops");
  assert.equal(host.active(), false, "but it is nobody else's race now (#16043 N4)");
  assert.equal(guest.active(), false, "the dropped side leaves its old session");
  assert.equal(car.human, false, "AI covers the disconnected car");
  // H3-9 (2026-10-22): rejoin() had no production caller (the lobby never
  // re-adopts a race connection), so it and its REJOIN event were removed.
  assert.equal(host.rejoin, undefined, "NetPlay exposes no dead rejoin()");
});

test("#16043 N4: a host whose last friend's link drops is offline: pause, restart and the garage work again", () => {
  const G = stubG(3, 0), net = NetPlay.create(G), a = fakeSession(), b = fakeSession();
  let restored = 0;
  assert.equal(net.start({ role: "host", session: a, onStop: () => { restored++; },
    sessions: [{ id: "a", session: a, kind: "driver" }, { id: "b", session: b, kind: "driver" }],
    peers: [{ id: "a", kind: "driver" }, { id: "b", kind: "driver" }] }).ok, true);
  net.tick(1000);
  assert.equal(net.hostStart(), true);
  a.deliver("armed", {}); b.deliver("armed", {});
  assert.ok(G.netStart, "precondition: a shared start is named");
  a.drop();
  assert.equal(net.active(), true, "one friend is still racing");
  assert.ok(G.netStart, "on the shared start");
  b.drop();
  assert.equal(net.active(), false, "no friend left: the race is the host's own");
  assert.equal(G.netStart, null, "and so are the lights: a pause on the grid must not jump them");
  assert.equal(net.awaitingStart(), false);
  assert.equal(net.ownsRaceControl() && net.ownsClassification(), true, "it still runs the race and its result");
  assert.equal(net.status().reason, "transport", "the pause menu may say why");
  assert.equal(restored, 0, "the race goes on under its own rules");
  net.stop("local");
  assert.equal(restored, 1, "and the quit still ends it once");
});

test("#16043 N4: a host waiting for its only friend to build starts at once when that friend drops", () => {
  const G = stubG(3, 0), net = NetPlay.create(G), a = fakeSession();
  assert.equal(net.start({ role: "host", session: a, sessions: [{ id: "a", session: a, kind: "driver" }], peers: [{ id: "a", kind: "driver" }] }).ok, true);
  net.tick(1000);
  net.hostStart();
  assert.equal(net.awaitingStart(), true);
  a.drop();
  assert.equal(net.awaitingStart(), false, "nothing holds the lights");
  assert.equal(G.netStart, null, "and they count down on the host's own clock");
});

test("a spectator consumes no grid seat, receives field state, and cannot publish inputs", () => {
  assert.ok(NetSpectate, "js/net/spectate.js defines the spectator policy module");
  assert.equal(NetSpectate.DRIVER, undefined, "kind() still defaults to a driver; nothing outside reads the export");
  assert.match(src("js/net/lobby.js"), /const MAX_GUESTS = 3;/,
    "spectators share the connection layer without changing the three guest seats");
  const G = stubG(4);
  const net = NetPlay.create(G);
  const spectator = fakeSession();
  assert.equal(net.start({
    role: "host",
    session: spectator,
    sessions: [{ id: "watch-a", session: spectator, kind: "spectator" }],
    peers: [{ id: "watch-a", kind: "spectator" }],
  }).ok, true);

  assert.equal(net.status().remotes.length, 0, "a spectator-only audience occupies no car");
  assert.equal(net.status().spectators, 1);
  const before = G.cars.map((car) => car.human);
  spectator.feed(1000, 2, pose(999), 1000);
  net.tick(1000);
  assert.deepEqual(G.cars.map((car) => car.human), before, "spectator state has no authority");

  for (let t = 1050; t <= 1200; t += 50) net.tick(t);
  assert.ok(spectator.states.some((packet) => packet && packet.cars.length),
    "the host fan-out sends race state to the spectator");

  const SG = stubG(4, -1);
  const watch = NetPlay.create(SG);
  const host = fakeSession();
  assert.equal(watch.start({ role: "spectator", session: host }).ok, true);
  host.feed(2000, 0, pose(432), 2000);
  watch.tick(2000);
  assert.equal(SG.cars[0].s, 432, "the spectator renders received car state");
  assert.equal(host.states.length, 0, "a spectator never publishes a local snapshot");
  assert.equal(watch.sendEvent("lap", { lap: 2 }), false, "a spectator cannot publish race inputs/events");
  assert.equal(watch.ownsRaceControl(), false);
  assert.equal(watch.ownsClassification(), false);
});

test("#11010 G335: a spectator follows start and result sync like a guest", () => {
  const SG = stubG(4, -1);
  const watch = NetPlay.create(SG);
  const host = fakeSession();
  assert.equal(watch.start({ role: "spectator", session: host }).ok, true);
  SG.netNow = 1000;
  watch.tick(1000);
  assert.equal(watch.awaitingStart(), true, "the spectator holds for START like a guest");
  host.deliver("start", { at: 5000, hold: 1 });
  assert.equal(SG.netStart && SG.netStart.at, 5000);
  watch.tick(8000);
  assert.equal(watch.awaitingResult(8000), true, "spectator waits on the host verdict while active");
  const rows = SG.cars.map((c, i) => ({ d: c.driverId, t: 90 + i * 0.001, lap: 3, classified: true }));
  host.deliver("result", rows);
  watch.stop("bye");
  assert.deepEqual(watch.lastResult(), rows, "inactive spectator keeps the host classification");
});

test("host teardown closes every driver and spectator transport", () => {
  const net = NetPlay.create(stubG(4));
  const peers = ["driver", "spectator", "driver"].map((kind, i) => {
    const [wire] = NetTransport.loopback({ latencyMs: 0 });
    return { id: "peer-" + i, kind, wire, session: NetSession.create({ transport: wire }) };
  });
  assert.equal(net.start({ role: "host", session: peers[0].session, sessions: peers, peers }).ok, true);
  net.tick(1000);
  assert.equal(net.stop("local"), true);
  assert.deepEqual(peers.map(({ wire }) => wire.status), ["closed", "closed", "closed"]);
});

// #7312 row 3 (js/net hunt 2026-11-27): one NetPlay lives for the page
// (game.js createNetwork), so status().events must restart with each race.
test("status().events is per race: start() clears the previous race's event log", () => {
  const hostG = stubG(3, 0);
  const host = NetPlay.create(hostG);
  const race = () => {
    const [a, b] = NetTransport.loopback({ latencyMs: 0 });
    const hs = NetSession.create({ transport: a });
    const gs = NetSession.create({ transport: b });
    const guest = NetPlay.create(stubG(3, 1));
    assert.equal(host.start({ role: "host", session: hs,
      sessions: [{ id: "driver-a", session: hs, kind: "driver" }],
      peers: [{ id: "driver-a", kind: "driver" }] }).ok, true);
    assert.equal(guest.start({ role: "guest", session: gs }).ok, true);
    return guest;
  };
  let guest = race();
  let t = 1000;
  for (let i = 0; i < 20; i++) { t += 25; host.tick(t); guest.tick(t); }
  assert.ok(host.status().events > 0, "the first race logs the guest's events");
  host.stop("local"); guest.stop("local");
  guest = race();
  assert.equal(host.status().events, 0, "a new race starts with an empty event log");
  host.stop("local"); guest.stop("local");
});

// #7928 m5 / #7509 Ph9, D4 A: the host's 1 Hz race-state digest. A guest logs a
// mismatch and status() carries the count and the wire id. Positions differ by
// design between the two machines and must not count.
test("a forced digest mismatch shows in NetPlay.status(), and a clean field does not", () => {
  const hostG = stubG(3, 0), guestG = stubG(3, 1);
  const host = NetPlay.create(hostG), guest = NetPlay.create(guestG);
  const [ha, ga] = NetTransport.loopback({ latencyMs: 0 });
  const hs = NetSession.create({ transport: ha, role: "host" });
  const gs = NetSession.create({ transport: ga, role: "guest" });
  assert.equal(host.start({
    role: "host", session: hs,
    sessions: [{ id: "driver-a", session: hs, kind: "driver" }],
    peers: [{ id: "driver-a", kind: "driver" }],
  }).ok, true);
  assert.equal(guest.start({ role: "guest", session: gs }).ok, true);
  Log.clear();
  for (const c of guestG.cars) { c.s += 800; c.x = 4; c.speed = 90; }
  host.tick(1000); guest.tick(1000);
  assert.equal(guest.status().digestMismatch, 0, "position is not part of the digest");
  assert.deepEqual(guest.status().digestMismatchWires, []);
  assert.equal(host.status().digestMismatch, 0, "the host does not grade its own digest");
  guestG.cars[2].lap = 9;
  host.tick(2000); guest.tick(2000);
  assert.equal(guest.status().digestMismatch, 1);
  assert.deepEqual(guest.status().digestMismatchWires, [2]);
  const logged = Log.records({ ns: "net", level: "warn" }).map((r) => r.msg);
  assert.ok(logged.some((m) => m.includes("wire 2")), "the guest logs the differing wire id: " + logged.join(" | "));
  host.tick(2999); guestG.cars[2].lap = 9; guest.tick(2999);
  assert.equal(guest.status().digestMismatch, 1, "a second frame inside the same second is not another digest");
  host.stop("local"); guest.stop("local");
});

// #16213 m1: a rival gone quiet was handed to the AI in silence; the player heard nothing until the link closed.
test("3 s of silence from a human rival says RIVAL SIGNAL LOST once, again after a return; a host AI car says nothing", () => {
  const said = [];
  const G = stubG(4, 0); G.announce = (m) => said.push(m);
  const net = NetPlay.create(G), s = fakeSession();
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  assert.equal(net.status().hostAi, 2, "precondition: two cars are the host's AI");
  s.deliver("model", { ...s.sent.find((e) => e.type === "model").data, ack: true });   // the host is up, as in any race under way (#16385 m2)
  const human = net.status().remotes[0].wire, ai = [1, 2, 3].find((w) => w !== human);
  const run = (from, to) => { for (let t = from; t <= to; t += 100) net.tick(t); };
  net.tick(1000);
  s.feed(1000, human, pose(100)); s.feed(1000, ai, pose(200));
  for (let t = 1100; t <= 5000; t += 100) { s.feed(t, human, pose(100 + t / 50)); net.tick(t); }
  assert.deepEqual(net.status().stale, [1, 2, 3].filter((w) => w !== human), "precondition: only the AI cars are quiet");
  assert.deepEqual(said, [], "an AI car's silence is not a friend's");
  run(5100, 8000);
  assert.equal(net.status().stale.length, 3, "precondition: the friend's car is the local AI's too");
  assert.deepEqual(said, ["RIVAL SIGNAL LOST"], "once, however long the silence");
  s.feed(8100, human, pose(400)); net.tick(8100);
  assert.equal(net.status().stale.length, 2, "precondition: the friend is back");
  run(8200, 11200);
  assert.deepEqual(said, ["RIVAL SIGNAL LOST", "RIVAL SIGNAL LOST"], "a second silence is news again");
});

test("a guest whose host goes quiet hears RIVAL SIGNAL LOST once, not once per rival", () => {
  const said = [];
  const G = stubG(3, 0); G.announce = (m) => said.push(m);
  const net = NetPlay.create(G), s = fakeSession();
  assert.equal(net.start({ role: "guest", session: s, peers: [{ id: "h" }, { id: "c" }] }).ok, true);
  const wires = net.status().remotes.map((r) => r.wire);
  assert.equal(wires.length, 2);
  net.tick(1000);
  for (const w of wires) s.feed(1000, w, pose(100 + w));
  for (let t = 1100; t <= 4000; t += 100) net.tick(t);
  assert.equal(net.status().stale.length, 2, "precondition: both rivals went quiet");
  assert.deepEqual(said, ["RIVAL SIGNAL LOST"]);
});

// #16213 m4: the last friend's QUIT ended the host's session, so its pause menu read "Disconnected", again after RESTART.
test("the last friend quits: the host races on alone, is told once that they left, and RESTART shows no old reason", () => {
  const said = [];
  const G = stubG(3, 0); G.announce = (m) => said.push(m);
  const net = NetPlay.create(G), a = fakeSession(), b = fakeSession();
  let restored = 0;
  assert.equal(net.start({ role: "host", session: a, onStop: () => { restored++; },
    sessions: [{ id: "a", session: a, kind: "driver" }, { id: "b", session: b, kind: "driver" }],
    peers: [{ id: "a", kind: "driver" }, { id: "b", kind: "driver" }] }).ok, true);
  net.tick(1000);
  a.deliver("bye", {});
  assert.deepEqual(said, ["RIVAL LEFT THE RACE"]);
  b.deliver("bye", {});
  assert.deepEqual(said, ["RIVAL LEFT THE RACE", "RIVAL LEFT THE RACE"], "one word per friend");
  assert.equal(net.status().active, true, "the race is still the host's");
  assert.equal(net.active(), false, "and nobody else's");
  assert.equal(net.status().reason, "bye");
  assert.ok(G.cars.slice(1).every((c) => !c.human), "the AI covers both cars");
  assert.equal(restored, 0, "the race goes on under its own rules");
  net.stop("local");   // what RESTART does for a host left alone
  assert.equal(restored, 1);
  assert.equal(net.status().reason, "local", "a local stop, which the pause menu does not report");
  assert.equal(said.length, 2, "and nothing more is said");
});

test("a guest whose host quits still loses the session and hears HOST LEFT", () => {
  const said = [];
  const G = stubG(3, 1); G.announce = (m) => said.push(m);
  const net = NetPlay.create(G), s = fakeSession();
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  s.deliver("bye", {});
  assert.equal(net.status().active, false);
  assert.equal(net.status().reason, "bye");
  assert.deepEqual(said, ["HOST LEFT — RIVALS NOW AI"]);
});

test("a guest is told whether the other friend quit or dropped", () => {
  for (const [why, text] of [["bye", "RIVAL LEFT THE RACE"], ["transport", "RIVAL DISCONNECTED"]]) for (const hostAi of [true, false]) {
    const said = [];
    const G = stubG(4, 0); G.announce = (m) => said.push(m);
    const net = NetPlay.create(G), s = fakeSession();
    assert.equal(net.start({ role: "guest", session: s, peers: [{ id: "h" }, { id: "c" }], hostAi }).ok, true);
    s.deliver("left", { wire: net.status().remotes[1].wire, why });
    assert.deepEqual(said, [text], `${why}, hostAi ${hostAi}`);
    assert.equal(net.status().active, true, "the race with the host goes on");
  }
});
