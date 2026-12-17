/* net-peer-handlers.test.mjs — netplay.js's per-event handler table (#7929 PR C).
 *
 * bindSession registered ONE callback for every EV name that held a chain of
 * `if (name === EV.X)` blocks. They are now named handlers keyed by EV
 * (PEER_HANDLERS), and the start-sync state is one `startSync` object. The
 * refactor is behaviour-identical: this file pins that every EV is still bound,
 * that the table maps each event to the handler that owns it, and that each
 * handler still reaches the same code through a hand-fed session.
 *
 * Run: node --test tests/unit/net-peer-handlers.test.mjs   (npm run test:net-unit)
 */
import { test } from "node:test";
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
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");
globalThis.NetSpectate = eval(src("js/net/spectate.js") + ";NetSpectate");   // NetPlay reads the spectator policy
globalThis.NetSession = eval(src("js/net/session.js") + ";NetSession");
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");   // retirements go through CarFields.retire (#7930 m8)
const NETPLAY_SRC = src("js/net/netplay.js");
const NetPlay = eval(NETPLAY_SRC + ";NetPlay");
const EV = NetPlay.EV;

/** A session NetPlay can bind to, with a hand-fed inbound event channel. */
function fakeSession() {
  const handlers = new Map(), closeHandlers = [], sent = [];
  return {
    sent,
    clearHandlers() { handlers.clear(); closeHandlers.length = 0; return this; },
    onSnapshot() { return this; },
    onClose(fn) { closeHandlers.push(fn); return this; },
    onEvent(type, fn) { if (!handlers.has(type)) handlers.set(type, []); handlers.get(type).push(fn); return this; },
    sendEvent(t, d) { sent.push({ t, d }); return true; },
    sendState() { return true; },
    pump() { return true; },
    alive: () => true, lagMs: () => 0, rtt: () => 0, synced: () => true,
    peerToLocal: (t) => t, localToPeer: (t) => t, stats: () => ({}),
    close() { const fns = closeHandlers.slice(); handlers.clear(); closeHandlers.length = 0; for (const fn of fns) fn("local"); return true; },
    bound: () => [...handlers.keys()],
    /** Deliver an inbound event AS IF the peer on this connection had sent it. */
    deliver(type, data) { for (const fn of handlers.get(type) || []) fn(data); },
  };
}

function stubG(n, rec) {
  return netStubG(n, 0, {
    lapsTarget: undefined, raceT: undefined, worldFromTrack: undefined, retireCar: undefined,
    announce: (m) => { rec.announce.push(m); },
    applyCaution: (d) => { rec.caution.push(d); },
  });
}

/** A started NetPlay: a guest on one session, or a host holding `guests` sessions. */
function started(role, guests = 1) {
  const rec = { announce: [], caution: [] };
  const G = stubG(guests + 1, rec);
  const net = NetPlay.create(G);
  const ss = Array.from({ length: guests }, () => fakeSession());
  const opts = role === "host"
    ? { role, session: ss[0], sessions: ss.map((session, i) => ({ id: "p" + i, session })), peers: ss.map((_, i) => ({ id: "p" + i })) }
    : { role, session: ss[0] };
  const r = net.start(opts);
  assert.equal(r.ok, true, `start() must succeed for a ${role}: ${r.error || ""}`);
  return { G, net, ss, s: ss[0], rec };
}

test("start() binds every EV name on the race session", () => {
  const { s } = started("guest");
  assert.deepEqual(s.bound().filter((t) => Object.values(EV).includes(t)).sort(), Object.values(EV).sort());
});

test("PEER_HANDLERS maps each gameplay event to its one named handler", () => {
  const m = NETPLAY_SRC.match(/const PEER_HANDLERS = Object\.freeze\(\{([\s\S]*?)\}\);/);
  assert.ok(m, "the table is one frozen literal in netplay.js");
  const table = Object.fromEntries([...m[1].matchAll(/\[EV\.(\w+)\]: (\w+)/g)].map((x) => [x[1], x[2]]));
  assert.deepEqual(table, {
    MODEL: "onPeerModel", STRATEGY: "onPeerStrategy", BYE: "onPeerBye", START: "onPeerStart",
    ARMED: "onPeerArmed", LAP: "onPeerLap", RESULT: "onPeerResult", LEFT: "onPeerLeft", CAUTION: "onPeerCaution",
    DIGEST: "onPeerDigest",
  });
  for (const ev of Object.keys(table)) assert.ok(ev in EV, ev + " is an EV name");
  // The dispatch is the table, not a name chain: no `name === EV.X` block remains
  // in bindSession beyond the two gates (spectator, host rate).
  const bind = NETPLAY_SRC.slice(NETPLAY_SRC.indexOf("function bindSession("), NETPLAY_SRC.indexOf("function sendersOwnDriver("));
  assert.deepEqual([...bind.matchAll(/name === EV\.(\w+)/g)].map((x) => x[1]), ["LAP", "STRATEGY", "MODEL"]);
});

test("MODEL: an incompatible build ends a guest's session", () => {
  const { net, s } = started("guest");
  s.deliver(EV.MODEL, { physics: "not-this-build", strategy: 0 });
  assert.equal(net.active(), false);
  assert.equal(net.status().reason, "incompatible_physics");
});

test("BYE: a guest's host leaving stops the session as a clean leave", () => {
  const { net, s } = started("guest");
  s.deliver(EV.BYE, {});
  assert.equal(net.active(), false);
  assert.equal(net.status().reason, "bye");
});

test("START: a guest arms the named moment once; ARMED stops after it", () => {
  const { G, net, s } = started("guest");
  G.netNow = 1000;
  net.tick(1000);
  const at = 1000 + 4000;
  s.deliver(EV.START, { at, hold: 1 });
  assert.equal(G.netStart && G.netStart.at, at);
  assert.equal(G.netStart.hold, 1);
  G.netStart = null;   // the countdown consumed it
  s.deliver(EV.START, { at: at + 500, hold: 1 });
  assert.equal(G.netStart, null, "ONE START per race (startSync.seen)");
  const before = s.sent.filter((m) => m.t === EV.ARMED).length;
  net.tick(5000);
  assert.equal(s.sent.filter((m) => m.t === EV.ARMED).length, before, "a guest that saw START stops re-sending ARMED");
});

test("ARMED: the host names the moment when the last guest arms, and tells a late ARMED again", () => {
  const { G, net, ss } = started("host", 2);
  G.netNow = 1000;
  assert.equal(net.hostStart(), true);
  assert.equal(G.netStart, null, "one guest unarmed: the host waits");
  assert.equal(net.awaitingStart(), true);
  ss[0].deliver(EV.ARMED, {});
  assert.equal(G.netStart, null);
  ss[1].deliver(EV.ARMED, {});
  assert.ok(G.netStart, "all armed: the moment is named");
  const starts = (s) => s.sent.filter((m) => m.t === EV.START);
  assert.equal(starts(ss[0]).length, 1);
  assert.equal(starts(ss[1]).length, 1);
  ss[1].deliver(EV.ARMED, {});
  assert.deepEqual(starts(ss[1])[1].d, starts(ss[1])[0].d, "a late ARMED is told the same moment");
  assert.equal(starts(ss[0]).length, 1, "and only on its own connection");
});

test("ARMED: the backstop names the moment and says who it waits for", () => {
  const { G, net, rec } = started("host", 1);
  G.netNow = 1000;
  net.hostStart();
  net.tick(1000 + 4000);
  assert.equal(rec.announce.length, 0, "ARM_SAY_EVERY_MS from saidAt 0: not yet");
  net.tick(1000 + 6000);
  assert.ok(rec.announce.some((m) => /^WAITING FOR RIVAL — \d+ s$/.test(m)));
  net.tick(1000 + 45000);
  assert.ok(G.netStart, "ARM_WAIT_MS elapsed: named without the guest");
  assert.equal(net.awaitingStart(), false);
});

test("LAP: the host keeps a guest's own lap and relays it to the other guest", () => {
  const { net, ss } = started("host", 2);
  ss[0].deliver(EV.LAP, { lap: 2, time: 91.2, driverId: "drv1", code: "D1" });
  assert.equal(net.peerLaps().length, 1);
  const relayed = ss[1].sent.filter((m) => m.t === EV.LAP);
  assert.equal(relayed.length, 1);
  assert.equal(relayed[0].d.driverId, "drv1");
  assert.equal(relayed[0].d.time, 91.2);
  assert.equal(ss[0].sent.filter((m) => m.t === EV.LAP).length, 0, "never back to the sender");
  ss[0].deliver(EV.LAP, { lap: 2, time: 90, driverId: "drv2", code: "D2" });
  assert.equal(net.peerLaps().length, 1, "a guest speaking for another seat is dropped");
});

test("LAP: a retirement arrives once", () => {
  const { G, net, ss } = started("host", 2);
  const car = G.cars[1];
  ss[0].deliver(EV.LAP, { lap: 3, time: null, best: null, driverId: "drv1", code: "D1", retired: "engine", invalid: true });
  assert.equal(car.retired, true);
  assert.equal(car.dnf, "engine");
  ss[0].deliver(EV.LAP, { lap: 3, time: null, best: null, driverId: "drv1", code: "D1", retired: "gearbox", invalid: true });
  assert.equal(car.dnf, "engine", "the first word stands");
  assert.equal(net.peerLaps().length, 2);
});

test("RESULT: a guest takes the host's valid classification", () => {
  const { net, s } = started("guest");
  const rows = [{ d: "drv1", t: 10, p: 0 }, { d: "drv0", t: 11, p: 0 }];
  s.deliver(EV.RESULT, rows);
  assert.deepEqual(net.peerResult(), rows);
});

test("LEFT: a guest hands the named rival back to the AI", () => {
  const { G, net, s } = started("guest");
  const car = G.cars[1];
  assert.equal(car.human, true);
  s.deliver(EV.LEFT, { wire: G.wireId(car), why: "peer_closed" });
  assert.equal(car.human, false);
  assert.equal(net.status().remotes.length, 0);
});

test("CAUTION: a guest applies the host's race control", () => {
  const { s, rec } = started("guest");
  s.deliver(EV.CAUTION, { kind: "sc", lap: 2 });
  assert.equal(rec.caution.length, 1);
});
