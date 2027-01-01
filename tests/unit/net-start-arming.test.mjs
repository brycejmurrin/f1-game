/* net-start-arming.test.mjs — the guest that reaches the grid FIRST, and the
 * pose a host relays between guests, over a real loopback wire.
 *
 * ARMED: the guest sent it once, from start(). While the host was still inside
 * `await G.startRace()` its LOBBY session kept pumping (qualifying needs it),
 * found no ARMED handler and dropped it. Nothing re-sent it, so the host named
 * the moment only on the 20 s ARM_WAIT backstop — measured 19-20 s against
 * 25 ms when the host started first (bug hunt 2026-09-22).
 *
 * RELAY: the host poses a guest's car from interp.sample(now), which is
 * delayMs old, and used to stamp it `now` in its own packet — so another
 * guest's predict() placed that car ~8 m behind at 80 m/s.
 *
 * Run: node --test tests/unit/net-start-arming.test.mjs   (npm run test:net-unit)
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
globalThis.NetIce = eval(src("js/net/ice.js") + ";NetIce");
globalThis.NetTransport = eval(src("js/net/transport.js") + ";NetTransport");
globalThis.NetLoopback = eval(src("js/net/transport-loopback.js") + ";NetLoopback");
globalThis.NetInterp = eval(src("js/net/interp.js") + ";NetInterp");
globalThis.NetSnapshot = eval(src("js/net/snapshot.js") + ";NetSnapshot");
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");   // NetSession / QualiWire / NetPlay read the wire table
globalThis.NetSpectate = eval(src("js/net/spectate.js") + ";NetSpectate");   // NetPlay reads the spectator policy
globalThis.NetSession = eval(src("js/net/session.js") + ";NetSession");
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");   // hand-back goes through CarFields.retire/unretire (#7930 m8b)
globalThis.Tracks = { sample: (t, s, o) => { o.t = [0, 0, 1]; return o; } };
const NetPlay = eval(src("js/net/netplay.js") + ";NetPlay");

function stubG(n) {
  return netStubG(n, 0, {
    lapsTarget: undefined, raceT: undefined, applyCaution() {},
    worldFromTrack: (s, x) => ({ x: s, y: 0, z: x, px: s, pz: x, head: 0 }),
  });
}

test("a guest whose circuit built first still gets the start named promptly", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 20 });
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  hs.onEvent("hello", () => {});                  // the LOBBY's handlers: no ARMED among them
  let t = 0;
  for (let i = 0; i < 20; i++) { t += 25; hs.pump(t); gs.pump(t); }
  const Gg = stubG(2), ng = NetPlay.create(Gg);
  assert.equal(ng.start({ role: "guest", session: gs }).ok, true);
  // The host is still inside `await G.startRace()`: its lobby timer keeps pumping.
  for (let i = 0; i < 20; i++) { t += 25; hs.pump(t); ng.tick(t); }
  const Gh = stubG(2), nh = NetPlay.create(Gh);
  Gh.netNow = t;
  nh.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] });
  const h0 = t;
  nh.hostStart();
  let named = null;
  for (let i = 0; i < 1400 && named == null; i++) { t += 25; nh.tick(t); ng.tick(t); if (Gh.netStart) named = t; }
  assert.ok(named != null, "the host named the moment");
  assert.ok(named - h0 < 3000, `named ${named - h0} ms after hostStart — not the 20 s ARM_WAIT backstop`);
});

test("the snapshot interpolator reports the time it last posed", () => {
  const interp = NetSnapshot.createInterp({ delayMs: 100 });
  interp.push(1000, { s: 0, x: 0, lap: 1, speed: 80 });
  interp.push(1100, { s: 8, x: 0, lap: 1, speed: 80 });
  interp.sample(1200, {});
  assert.equal(interp.presentedAt(), 1100, "sample(now) poses now - delayMs, and a relay must stamp that time");
});

test("the named moment lands at the SAME instant on a guest whose clock is 5 s off the host's", () => {
  // rtc-sync-probe 2026-09-28: the guest went green 3.3 s before the host —
  // exactly the two pages' clock offset. START went out pre-converted to the
  // guest's clock (localToPeer) and armStart converted it AGAIN (peerToLocal).
  // Loopback peers share one clock, so no spec saw it. Here the guest's clock
  // runs SKEW ahead of the host's: each side pumps with its own time, the
  // sessions measure the offset from PING/PONG, and the instant must agree.
  const SKEW = 5000;
  const [ta, tb] = NetTransport.loopback({ latencyMs: 20 });
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  let t = 1000;
  const pump = () => { t += 25; hs.pump(t); gs.pump(t + SKEW); };
  for (let i = 0; i < 40; i++) pump();
  assert.ok(hs.synced() && gs.synced(), "both clocks synced over the loopback");
  assert.ok(Math.abs(hs.offset() - SKEW) < 30, `host sees the guest ${hs.offset()} ms ahead`);
  const Gh = stubG(2), nh = NetPlay.create(Gh);
  const Gg = stubG(2), ng = NetPlay.create(Gg);
  assert.equal(ng.start({ role: "guest", session: gs }).ok, true);
  nh.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] });
  Gh.netNow = t; Gg.netNow = t + SKEW;
  nh.hostStart();
  for (let i = 0; i < 200 && !(Gh.netStart && Gg.netStart); i++) {
    pump(); Gh.netNow = t; Gg.netNow = t + SKEW;
    nh.tick(t); ng.tick(t + SKEW);
  }
  assert.ok(Gh.netStart && Gg.netStart, "both sides hold a start");
  // The same physical instant: the guest's `at` is the host's `at` plus the skew.
  const err = Gg.netStart.at - (Gh.netStart.at + SKEW);
  assert.ok(Math.abs(err) < 40, `guest at − (host at + skew) = ${err} ms (was −${SKEW} with the double conversion)`);
  assert.equal(Gg.netStart.hold, Gh.netStart.hold, "one hold for both");
});

test("100 ARMED after the moment is named get at most one START back per half ARMED_RESEND_MS (#12492 N3)", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0 });
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  const starts = [];
  gs.onEvent("start", (d) => starts.push(d));
  let t = 1000;
  const Gh = stubG(2), nh = NetPlay.create(Gh);
  nh.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] });
  const step = () => { t += 25; Gh.netNow = t; hs.pump(t); gs.pump(t); nh.tick(t); gs.pump(t); };
  Gh.netNow = t;
  nh.hostStart();
  gs.sendEvent("armed", {});
  for (let i = 0; i < 4; i++) step();
  assert.ok(Gh.netStart, "the first ARMED named the moment");
  assert.equal(starts.length, 1, "named: one START");
  for (let i = 0; i < 100; i++) gs.sendEvent("armed", {});
  for (let i = 0; i < 4; i++) step();
  assert.ok(starts.length - 1 <= 1, `100 ARMED in one burst drew ${starts.length - 1} START sends (at most 1)`);
  // A guest that really missed it still hears the moment again on its next (jittered) re-send.
  for (let i = 0; i < 36; i++) step();
  const before = starts.length;
  gs.sendEvent("armed", {});
  for (let i = 0; i < 4; i++) step();
  assert.equal(starts.length, before + 1, "a late ARMED ~0.9 s after the last answer is answered");
  assert.deepEqual(starts.at(-1), starts[0], "with the same named moment");
});

// #3516: events flow with no sync gate, and pre-sync peerToLocal is the
// identity. A guest whose PING/PONG never landed accepted EV.START converted
// with offset 0 — the host's instant read on the guest's clock, off by the
// whole page-epoch skew — and the accept was terminal (startSync.seen), so the
// correct offset arriving later changed nothing. The guest's STATE sends are
// dropped here until `lossy` lifts: its pings and PONGs die, events pass.
test("a START heard before the guest clock syncs is held, then armed on the synced clock (#3516)", () => {
  const SKEW = 5000;
  const [ta, tb] = NetTransport.loopback({ latencyMs: 20 });
  let lossy = true;
  const send = tb.send.bind(tb);
  tb.send = (ch, data) => (lossy && ch === NetTransport.STATE ? true : send(ch, data));
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  let t = 1000;
  const pump = () => { t += 25; hs.pump(t); gs.pump(t + SKEW); };
  for (let i = 0; i < 40; i++) pump();
  assert.equal(gs.synced(), false, "the guest's clock has not synced");
  const Gh = stubG(2), nh = NetPlay.create(Gh);
  const Gg = stubG(2), ng = NetPlay.create(Gg);
  assert.equal(ng.start({ role: "guest", session: gs }).ok, true);
  nh.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] });
  const step = () => { pump(); Gh.netNow = t; Gg.netNow = t + SKEW; nh.tick(t); ng.tick(t + SKEW); };
  Gh.netNow = t; Gg.netNow = t + SKEW;
  nh.hostStart();
  for (let i = 0; i < 200 && !Gh.netStart; i++) step();
  assert.ok(Gh.netStart, "the host named the moment");
  for (let i = 0; i < 20; i++) step();             // START has reached the unsynced guest
  assert.equal(Gg.netStart, null, "no start armed on an unsynced clock (the HOLD_MAX backstop still owns it)");
  lossy = false;
  for (let i = 0; i < 40 && !Gg.netStart; i++) step();
  assert.ok(gs.synced() && Gg.netStart, "sync landed and the held START armed");
  const err = Gg.netStart.at - (Gh.netStart.at + SKEW);
  assert.ok(Math.abs(err) < 40, `guest at − (host at + skew) = ${err} ms (was −${SKEW}: converted with offset 0, then sticky)`);
});

// #2199: netOrder() (NetPlay's since #9690) returned the guest's own order as soon as the session was
// inactive, so a host that sent RESULT and quit to menu a moment later handed
// the guest a different classification on exactly the close finish the
// host-owned verdict exists for. And loopback close() dropped the RESULT itself.
test("a guest keeps the host's RESULT when the host quits before the guest's results (#2199)", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 20 });
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  let t = 0;
  for (let i = 0; i < 20; i++) { t += 25; hs.pump(t); gs.pump(t); }
  const Gh = stubG(2), nh = NetPlay.create(Gh);
  const Gg = stubG(2), ng = NetPlay.create(Gg);
  assert.equal(ng.start({ role: "guest", session: gs }).ok, true);
  nh.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] });
  for (let i = 0; i < 4; i++) { t += 25; nh.tick(t); ng.tick(t); }
  // The host's photo finish: drv1 ahead, which the guest's own order disagrees with.
  const rows = [{ d: "drv1", t: 90.001, lap: 3, classified: true, r: 0 }, { d: "drv0", t: 90.002, lap: 3, classified: true, r: 0 }];
  assert.ok(nh.reportResult(rows));
  nh.stop("local");                                   // back to menu at once
  for (let i = 0; i < 10; i++) { t += 25; gs.pump(t); ng.tick(t); }
  assert.equal(ng.active(), false, "the guest's session ended (BYE or close)");
  assert.deepEqual(ng.lastResult(), rows, "…but the host's verdict that arrived first is kept");

  const order = ng.netOrder(Gg.cars.slice()).map((c) => c.driverId);
  assert.deepEqual(order, ["drv1", "drv0"], "the guest's sheet is the host's classification");

  // A later race builds a new field: the kept verdict never reaches it.
  Gg.cars = stubG(2).cars;
  assert.equal(ng.lastResult(), null, "no stale verdict for the next race");
});

// #16043 N2: after friend qualifying the guest can leave the sheet a minute or more before the host does. Its own
// HOLD_MAX backstop (55 s) used to run out meanwhile, so it raced alone against a host still driving its lap.
function guestAheadOfHost(opts = {}) {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 20 });
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  const Gg = stubG(3), ng = NetPlay.create(Gg);
  const w = { t: 0, hs, gs, Gg, ng, said: [],
    lobbyFor(ms) { for (const end = w.t + ms; w.t < end;) { w.t += 25; hs.pump(w.t); ng.tick(w.t); } },
    hostUp() {
      const Gh = stubG(3), nh = NetPlay.create(Gh);
      Gh.netNow = w.t;
      nh.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] });
      nh.hostStart();
      return { Gh, nh };
    } };
  Gg.announce = (m) => { w.said.push(m); return true; };
  for (let i = 0; i < 20; i++) { w.t += 25; hs.pump(w.t); gs.pump(w.t); }
  assert.equal(ng.start({ role: "guest", session: gs, hostAi: false, ...opts }).ok, true);
  return w;
}

test("#16043 N2: a guest off the qualifying sheet first waits for a host that starts 70 s later", () => {
  const w = guestAheadOfHost();
  w.lobbyFor(70000);
  assert.equal(w.ng.awaitingStart(), true, "still holding the lights 70 s on");
  assert.equal(w.ng.owns(w.Gg.cars[1]), true, "the host's car is still the host's, not a local AI");
  const Gh = stubG(3), nh = NetPlay.create(Gh);
  Gh.netNow = w.t;
  nh.start({ role: "host", session: w.hs, sessions: [{ id: 1, session: w.hs }], peers: [{ id: 1, profile: null }] });
  nh.hostStart();
  for (let i = 0; i < 200 && !(Gh.netStart && w.Gg.netStart); i++) { w.t += 25; nh.tick(w.t); w.ng.tick(w.t); }
  assert.ok(Gh.netStart && w.Gg.netStart, "both count down");
  assert.ok(Math.abs(Gh.netStart.at - w.Gg.netStart.at) < 40, "to the same moment");
});

test("#16043 N2: the wait is still bounded once the host is up, or has sent word that it is not coming", () => {
  for (const type of ["model", "qabort"]) {
    const w = guestAheadOfHost();
    w.lobbyFor(60000);
    if (type === "qabort") w.hs.sendEvent("qabort", null);
    else NetPlay.create(stubG(3)).start({ role: "host", session: w.hs, sessions: [{ id: 1, session: w.hs }], peers: [{ id: 1, profile: null }] });
    w.lobbyFor(50000);
    assert.equal(w.ng.awaitingStart(), true, type + ": the full backstop runs from that moment");
    w.lobbyFor(6000);
    assert.equal(w.ng.awaitingStart(), false, type + ": and then the guest races alone rather than freeze");
  }
});

test("#16372: a host whose start fails gets the guest's connection handed back open, once, and only before its race is up", () => {
  const given = [], calls = [], w = guestAheadOfHost({ onHostFailed: (back) => given.push(back), onStop: () => calls.push("onStop") });
  w.gs.close = () => calls.push("close");
  w.lobbyFor(1000);
  assert.equal(w.gs.setTimeoutMs(), 25000, "anti-vacuity: the race's silence limit");
  w.hs.onEvent("bye", () => calls.push("bye"));
  w.hs.sendEvent("qabort", null); w.hs.sendEvent("qabort", null);
  w.lobbyFor(1000);
  for (let i = 0; i < 20; i++) { w.t += 25; w.hs.pump(w.t); w.gs.pump(w.t); }
  assert.equal(given.length, 1);
  assert.equal(given[0].length, 1); assert.equal(given[0][0].session, w.gs);
  assert.equal(w.gs.setTimeoutMs(), 6000, "the lobby's limit is back");
  assert.deepEqual(calls, [], "no BYE, no close, and the room's rules stay");
  assert.equal(w.ng.active(), false); assert.equal(w.ng.awaitingStart(), false);
  assert.equal(w.Gg.netStart, null);
  assert.equal(w.ng.owns(w.Gg.cars[1]), false, "no car is left to the wire");

  const late = []; const v = guestAheadOfHost({ onHostFailed: (back) => late.push(back) });
  v.lobbyFor(1000);
  const { nh } = v.hostUp();
  for (let i = 0; i < 200 && !v.Gg.netStart; i++) { v.t += 25; nh.tick(v.t); v.ng.tick(v.t); }
  v.hs.sendEvent("qabort", null);
  for (let i = 0; i < 20; i++) { v.t += 25; nh.tick(v.t); v.ng.tick(v.t); }
  assert.deepEqual(late, [], "a race that is up is never handed back");
  assert.equal(v.ng.active(), true);
});

// #16385 m2: the same wait with no qualifying. The guest's backstop ran from its OWN track being ready, so a host
// 66 s or more behind was still loading when the guest drove off, and was later credited with that head start.
test("#16385 m2: with no qualifying, a guest still waits for a host that starts 70 s later", () => {
  const w = guestAheadOfHost();
  w.lobbyFor(70000);
  assert.equal(w.ng.awaitingStart(), true, "still holding the lights 70 s on");
  assert.equal(w.ng.owns(w.Gg.cars[1]), true, "the host's car is still the host's, not a local AI");
  const { Gh, nh } = w.hostUp();
  for (let i = 0; i < 200 && !(Gh.netStart && w.Gg.netStart); i++) { w.t += 25; nh.tick(w.t); w.ng.tick(w.t); }
  assert.ok(Gh.netStart && w.Gg.netStart, "both count down");
  assert.ok(Math.abs(Gh.netStart.at - w.Gg.netStart.at) < 40, "to the same moment");
});

test("#16385 m2: a host whose link dies while the guest waits ends the wait", () => {
  const w = guestAheadOfHost();
  w.lobbyFor(70000);
  assert.equal(w.ng.awaitingStart(), true);
  for (const end = w.t + 30000; w.t < end;) { w.t += 25; w.ng.tick(w.t); }   // the host's phone is gone: nobody pumps it
  assert.equal(w.ng.awaitingStart(), false, "the silence closed the session, so the lights run");
  assert.equal(w.ng.active(), false);
});

test("#16385 m2: a guest that starts 100 s or more after the host takes the host's start time", () => {
  for (const late of [100000, 125000, 300000]) {
    const [ta, tb] = NetTransport.loopback({ latencyMs: 20 });
    const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
    let t = 0;
    for (let i = 0; i < 20; i++) { t += 25; hs.pump(t); gs.pump(t); }
    const Gh = stubG(3), nh = NetPlay.create(Gh);
    Gh.netNow = t;
    nh.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] });
    nh.hostStart();
    for (const end = t + late; t < end;) { t += 25; nh.tick(t); gs.pump(t); }   // the guest's lobby still pumps
    assert.ok(Gh.netStart, "the host named the moment on its own backstop");
    const Gg = stubG(3), ng = NetPlay.create(Gg);
    Gg.netNow = t;
    assert.equal(ng.start({ role: "guest", session: gs, hostAi: false }).ok, true);
    for (let i = 0; i < 200 && !Gg.netStart; i++) { t += 25; nh.tick(t); ng.tick(t); }
    assert.ok(Gg.netStart, late / 1000 + " s late: a start is armed");
    assert.ok(Math.abs(Gg.netStart.at - Gh.netStart.at) < 40, "the host's moment, already past, so both race clocks match");
  }
});

test("#16385 m2: an absurd start moment is still refused, past or future", () => {
  for (const off of [-3.6e6, 60000]) {
    const w = guestAheadOfHost();
    w.hs.sendEvent("start", { at: w.t + off, hold: 1 });
    w.lobbyFor(200);
    assert.equal(w.Gg.netStart, null, off + " ms");
  }
});

test("a clock step during the countdown slides the named start for a late ARMED", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0 });
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  let t = 1000;
  for (let i = 0; i < 20; i++) { t += 25; hs.pump(t); gs.pump(t); }
  const Gh = stubG(2), nh = NetPlay.create(Gh);
  const Gg = stubG(2), ng = NetPlay.create(Gg);
  assert.equal(ng.start({ role: "guest", session: gs }).ok, true);
  nh.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] });
  Gh.netNow = t;
  nh.hostStart();
  for (let i = 0; i < 80 && !Gh.netStart; i++) { t += 25; Gh.netNow = t; hs.pump(t); gs.pump(t); nh.tick(t); ng.tick(t); }
  assert.ok(Gh.netStart, "the host named the moment");
  const namedAt = Gh.netStart.at;
  const jumped = t - 4000;
  Gh.netNow = jumped;
  nh.tick(jumped);
  assert.ok(Math.abs(Gh.netStart.at - (namedAt - 4000)) < 1,
    `named.at slid with the clock, got ${Gh.netStart.at} from ${namedAt}`);
  // A late ARMED is answered from startSync.named, not from the host's own countdown.
  // startToldAt is not slid, so wait until the host clock passes the old answer window.
  let hostNow = jumped;
  for (let i = 0; i < 220; i++) {
    hostNow = jumped + i * 25;
    Gh.netNow = hostNow;
    hs.pump(hostNow); gs.pump(hostNow); nh.tick(hostNow); ng.tick(hostNow);
  }
  let late = null;
  gs.onEvent("start", (d) => { late = d; });
  gs.sendEvent("armed", {});
  hs.pump(hostNow); gs.pump(hostNow); nh.tick(hostNow); gs.pump(hostNow);
  assert.ok(late && Number.isFinite(late.at), "the host answered the late ARMED");
  assert.ok(Math.abs(late.at - Gh.netStart.at) < 2,
    `late ARMED carries the slid named moment, got ${late.at} vs ${Gh.netStart.at}`);
});

test("a guest clock step clears AI interpolators so old-offset poses are dropped", () => {
  const session = {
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
  const G = stubG(4);
  G.cars[1].human = false; G.cars[2].human = false; G.cars[3].human = false;
  const net = NetPlay.create(G);
  assert.equal(net.start({ role: "guest", session, hostAi: true }).ok, true);
  const ai = G.cars[2];
  const feed = (s, at) => session.snap(NetSnapshot.decodeSnapshot(NetSnapshot.encodeSnapshot(at, [{
    id: G.wireId(ai), car: { s, x: 0, head: 0, speed: 60, gear: 5, lap: 1 },
  }])), at);
  feed(100, 20_000);
  feed(106, 20_100);
  net.tick(20_200);
  assert.ok(ai.s > 90, "precondition: the AI pose landed, got " + ai.s);
  session.step();
  feed(200, 20_150);
  net.tick(20_200);
  assert.ok(ai.s > 180, "after the step the AI follows the new-offset pose, got " + ai.s);
  net.stop();
});
