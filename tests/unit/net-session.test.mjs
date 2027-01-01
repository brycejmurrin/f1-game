/* net-session.test.mjs — clock sync, routing and liveness, over a fake wire.
 *
 * Two sessions are wired to each other through the loopback transport, with
 * the two peers given DELIBERATELY DIFFERENT clocks. That is the realistic
 * case — two browsers share no clock at all — and it is the case that silently
 * ruins interpolation if the offset estimate is wrong: every snapshot lands in
 * the buffer at the wrong moment, so rivals stutter or lead/lag by a constant
 * amount that looks like lag but isn't.
 *
 * Run: node --test tests/unit/net-session.test.mjs   (npm run test:net-unit)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { ROOT } from "../helpers/root.mjs";

seedLogGlobal();
const load = (rel, name) => eval(fs.readFileSync(path.join(ROOT, rel), "utf8") + ";" + name);
// The shared math island, published so the files below resolve M4 at eval time
// (a strict-mode direct eval keeps its own declarations to itself).
globalThis.M4 = load("js/core/mat4.js", "M4");
globalThis.NetBytes = load("js/net/bytes.js", "NetBytes");   // transport.js binds it at call time
const NetIce = load("js/net/ice.js", "NetIce");             // transport calls NetIce.create() at eval
const NetTransport = load("js/net/transport.js", "NetTransport");
globalThis.NetLoopback = load("js/net/transport-loopback.js", "NetLoopback");   // NetTransport.loopback binds it at call time
// session.js shares NetSnapshot's ONE toView() rather than keeping a second
// copy that can drift. Loading it is not optional decoration: without it every
// state packet throws inside the message handler, the transport swallows the
// throw (a handler bug must not read as a disconnect), and the session simply
// never syncs its clock — a failure mode with no error message at all.
const NetInterp = load("js/net/interp.js", "NetInterp");
const NetSnapshot = load("js/net/snapshot.js", "NetSnapshot");
globalThis.NetWire = load("js/net/wire-schema.js", "NetWire");   // the ingress table NetSession runs
globalThis.NetSpectate = load("js/net/spectate.js", "NetSpectate");   // NetPlay reads the spectator policy
const NetSession = load("js/net/session.js", "NetSession");
// netplay.js calls both create() while it evaluates. The delivery test below
// builds NetPlay with new Function, which resolves these names on the global.
globalThis.QualiWire = load("js/net/quali-wire.js", "QualiWire");
globalThis.StrategyWire = load("js/net/strategy-wire.js", "StrategyWire");
globalThis.CarFields = load("js/race/car-fields.js", "CarFields");   // hand-back goes through CarFields.retire/unretire (#7930 m8b)

const seededRnd = (seed) => {
  let s = (seed >>> 0) || 1;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 0x100000000; };
};

// Two peers whose clocks disagree by `skew` ms, on a link with `latency` ms
// each way. Driving both from one virtual clock keeps every assertion exact.
function pair({ latency = 50, skew = 0, jitter = 0, loss = 0, seed = 1 } = {}) {
  let skewNow = skew;   // mutable: setSkew() steps B's clock mid-run (an OS suspend)
  const [ta, tb] = NetTransport.loopback({ latencyMs: latency, jitterMs: jitter, loss, rnd: seededRnd(seed) });
  const a = NetSession.create({ transport: ta, pingEveryMs: 100 });
  const b = NetSession.create({ transport: tb, pingEveryMs: 100 });
  let t = 0;
  return {
    a, b,
    // A single virtual clock; B simply reads `skew` higher than A.
    // The step is 1 ms deliberately: a coarser pump quantises each leg of the
    // round trip by up to a step, which shows up as tens of ms of apparent
    // offset error and would be measuring this harness rather than the
    // estimator. The real game pumps every frame, which is finer than this.
    advance(ms, step = 1) {
      for (let i = 0; i < ms; i += step) {
        t += step;
        a.pump(t);
        b.pump(t + skewNow);
      }
      return t;
    },
    // The wire does not care that B's local clock stepped: shift B's loopback
    // epoch with it so wire time (what the link models) stays continuous.
    setSkew(v) { tb._epoch += v - skewNow; skewNow = v; },
    now: () => t,
  };
}

test("clock offset is recovered across peers with unrelated clocks", () => {
  // B's clock reads 10 s ahead of A's. A must learn that, or every snapshot B
  // sends lands 10 s in A's future and the rival never draws at all.
  const p = pair({ latency: 50, skew: 10000 });
  p.advance(1500);

  assert.ok(p.a.synced(), "A should have a clock sample");
  assert.ok(p.b.synced(), "B should have a clock sample");
  assert.ok(Math.abs(p.a.offset() - 10000) < 5, `A's offset should be ~+10000, got ${p.a.offset()}`);
  assert.ok(Math.abs(p.b.offset() + 10000) < 5, `B's offset should be ~-10000, got ${p.b.offset()}`);
});

test("a clock STEP on one peer is followed in seconds, not after the whole sample window (NP-3)", () => {
  // B's monotonic clock loses 3 s (suspend with the RTC link surviving). Every
  // new, correct sample has an equal-or-higher RTT than the pre-step best, so a
  // count-window lowest-RTT pick kept the stale offset for ~19.65 s: the rival
  // then lands 3 s in the (past|future) and is dropped / frozen.
  const p = pair({ latency: 50, skew: 5000 });
  p.advance(3000);
  assert.ok(Math.abs(p.a.offset() - 5000) < 5, `precondition: synced at +5000, got ${p.a.offset()}`);
  p.setSkew(2000);
  let followedAt = -1;
  const t0 = p.now();
  for (let i = 0; i < 20000 && followedAt < 0; i += 50) {
    p.advance(50);
    if (Math.abs(p.a.offset() - 2000) < 20) followedAt = p.now() - t0;
  }
  assert.ok(followedAt >= 0 && followedAt <= 2000, `offset must follow the step within 2 s, took ${followedAt} ms`);
  assert.ok(Math.abs(p.b.offset() + 2000) < 20, `B follows too, got ${p.b.offset()}`);
});

test("jitter spikes are NOT mistaken for a clock step", () => {
  const p = pair({ latency: 50, jitter: 40, skew: 3000, seed: 7 });
  p.advance(8000);
  assert.ok(Math.abs(p.a.offset() - 3000) < 25, `offset holds under jitter, got ${p.a.offset()}`);
});

test("round-trip time is measured, and the one-way lag is half of it", () => {
  const p = pair({ latency: 50 });
  p.advance(1500);
  assert.ok(Math.abs(p.a.rtt() - 100) < 5, `100 ms round trip expected, got ${p.a.rtt()}`);
  assert.ok(Math.abs(p.a._test.lagMs() - 50) < 3, `50 ms one-way expected, got ${p.a._test.lagMs()}`);
});

test("a peer timestamp converts onto our timeline and back", () => {
  const p = pair({ latency: 40, skew: -7500 });
  p.advance(1500);
  const theirs = 1234567;
  const ours = p.a.peerToLocal(theirs);
  assert.ok(Math.abs(p.a._test.localToPeer(ours) - theirs) < 0.001, "conversion must round-trip");
  assert.ok(Math.abs(ours - (theirs + 7500)) < 5, "their clock is 7.5 s behind ours");
});

test("jitter does not drag the offset estimate around", () => {
  // The lowest-RTT sample is kept rather than the mean, because a slow reply
  // is a queued reply and queuing is pure error in the offset. Averaging would
  // fold that error in; this asserts it does not.
  const p = pair({ latency: 50, jitter: 40, skew: 3000, seed: 7 });
  p.advance(4000);
  assert.ok(Math.abs(p.a.offset() - 3000) < 25,
    `offset should hold near 3000 despite jitter, got ${p.a.offset()}`);
});

// The two wire guards in addSample (#13165 m4): a PONG matched to a real ping of
// ours, but whose round trip is past MAX_PLAUSIBLE_RTT_MS or whose offset is not
// a number, must leave the clock exactly where it was. Fed as the FIRST reply so
// a dropped guard is visible: the bad sample would become `best` on its own.
function stubSession() {
  let inbound;
  const outbound = [];
  const transport = { onMessage(fn) { inbound = fn; }, onClose() {}, close() {},
    send(channel, data) { outbound.push({ channel, data }); return true; } };
  const session = NetSession.create({ transport });
  const lastPing = () => {
    const rows = outbound.filter((row) => row.channel === NetTransport.STATE &&
      NetSnapshot.toView(row.data).getUint8(0) === NetSession.PING);
    const dv = NetSnapshot.toView(rows[rows.length - 1].data);
    return { id: dv.getUint32(1), t0: dv.getFloat64(5) };
  };
  // Answer the newest PING: the peer stamps t1 (arrival) = t2 (departure).
  const pong = (t1, arriveAt) => {
    const { id, t0 } = lastPing();
    const dv = new DataView(new ArrayBuffer(29));
    dv.setUint8(0, NetSession.PONG); dv.setUint32(1, id);
    dv.setFloat64(5, t0); dv.setFloat64(13, t1); dv.setFloat64(21, t1);
    inbound(NetTransport.STATE, new Uint8Array(dv.buffer), arriveAt);
  };
  return { session, pong };
}

test("a PONG whose round trip exceeds MAX_PLAUSIBLE_RTT_MS leaves the offset unchanged (#13165 m4)", () => {
  const { session, pong } = stubSession();
  session.pump(1000);                              // PING out at t0 = 1000
  // The peer reads 7000 ms ahead; the reply lands 4500 ms later (> 4000).
  pong(1000 + 7000 + 2250, 1000 + 4500);
  assert.equal(session.synced(), false, "an implausible round trip is no clock sample");
  assert.equal(session.offset(), 0, "the offset stays where it was");
  assert.equal(session.stats().samples, 0);
  // Anti-vacuity: the same exchange inside the ceiling is taken.
  session.pump(6000);
  pong(6000 + 7000 + 20, 6000 + 40);
  assert.equal(session.synced(), true, "a plausible reply syncs the clock");
  assert.equal(session.offset(), 7000);
});

test("a PONG carrying a NaN offset leaves the offset unchanged (#13165 m4)", () => {
  const { session, pong } = stubSession();
  session.pump(1000);
  pong(NaN, 1010);                                 // a plausible RTT, a NaN offset
  assert.equal(session.synced(), false, "a NaN offset is no clock sample");
  assert.equal(session.offset(), 0, "the offset is still a number, and unchanged");
  assert.equal(session.stats().samples, 0);
  session.pump(1200);
  pong(1200 + 3000 + 5, 1210);
  assert.equal(session.offset(), 3000, "a finite reply on the same session is taken");
});

test("state packets are delivered to the game; ping/pong never are", () => {
  // Clock traffic shares the unreliable channel with snapshots, so the router
  // has to keep them apart — a ping reaching the snapshot decoder would be
  // read as a car at a garbage position.
  const p = pair({ latency: 20 });
  const got = [];
  p.b.onSnapshot((pkt) => got.push(pkt));
  // Sync first: unreliable STATE is held until synced() so a pre-PONG
  // snapshot cannot land at offset 0 and warp the rival when the clock lands.
  p.advance(1000);
  assert.ok(p.b.synced(), "clock must sync before game state is accepted");
  p.a.sendState(new Uint8Array([1, 0, 0, 0, 0, 0]));   // type 1, empty snapshot
  p.a.sendState(new Uint8Array([1, 2, 3, 4]));         // too short to decode
  p.advance(200);

  assert.equal(got.length, 1, `exactly one decoded snapshot expected, got ${got.length}`);
  assert.equal(got[0].type, 1);
  assert.equal(got[0].tick, 0);
  assert.deepEqual(got[0].cars, []);
});

test("a pre-sync snapshot is held and delivered once the clock lands", () => {
  const p = pair({ latency: 20 });
  const got = [];
  p.b.onSnapshot((pkt) => got.push(pkt));
  assert.equal(p.b.synced(), false);
  // A real empty snapshot (type=1, tick=0, n=0) — short stubs are not held.
  const snap = new Uint8Array([1, 0, 0, 0, 0, 0]);
  p.a.sendState(snap);
  // Snapshot one-way is 20 ms; the answering PONG needs the ping's 20+20.
  p.advance(30);
  assert.equal(got.length, 0, "unreliable STATE is held until the first PONG");
  p.advance(1000);
  assert.ok(p.b.synced(), "clock must sync");
  assert.equal(got.length, 1, "the held snapshot is flushed on PONG");
  assert.equal(got[0].type, 1);
  assert.equal(got[0].tick, 0);
  assert.deepEqual(got[0].cars, []);
});

test("pre-sync held state keeps the newest tick, not the last packet (#14660)", () => {
  const p = pair({ latency: 20 });
  const got = [];
  p.b.onSnapshot((pkt) => got.push(pkt));
  const snap = (tick) => NetSnapshot.encodeSnapshot(tick, []);
  p.a.sendState(snap(5000));
  p.a.sendState(snap(1000));
  p.advance(30);
  assert.equal(p.b.synced(), false);
  p.advance(1000);
  assert.ok(p.b.synced());
  assert.equal(got[0].tick, 5000, "the held replay is the newest tick, not the last packet");
});

test("a far-future pre-sync tick does not block a later plausible snapshot (#14660)", () => {
  const p = pair({ latency: 20 });
  const got = [];
  p.b.onSnapshot((pkt) => got.push(pkt));
  const snap = (tick) => NetSnapshot.encodeSnapshot(tick, []);
  const far = 80000;
  const good = 1200;
  p.a.sendState(snap(far));
  p.a.sendState(snap(good));
  p.advance(30);
  assert.equal(p.b.synced(), false);
  p.advance(1000);
  assert.ok(p.b.synced());
  assert.equal(got[0].tick, good, "a later tick displaces a far-future held snapshot");
});

test("a truncated pre-sync frame does not replace a held snapshot", () => {
  // Before the fix, any STATE bytes (including a 4-byte stub decode fails on)
  // overwrote heldState; the first PONG then flushed garbage and lost the good pose.
  const p = pair({ latency: 20 });
  const got = [];
  p.b.onSnapshot((pkt) => got.push(pkt));
  const good = new Uint8Array([1, 0, 0, 0, 0, 0]);
  p.a.sendState(good);
  p.a.sendState(new Uint8Array([1, 2, 3, 4]));   // truncated: must not displace `good`
  p.advance(1500);
  assert.ok(p.b.synced(), "clock must sync");
  assert.equal(got.length, 1, "only the valid held snapshot flushes");
  assert.equal(got[0].type, 1);
  assert.equal(got[0].tick, 0);
  assert.deepEqual(got[0].cars, []);
});

test("real session-to-NetPlay delivery decodes each field packet once", () => {
  let decodes = 0;
  const codec = { ...NetSnapshot, decodeSnapshot(bytes) { decodes++; return NetSnapshot.decodeSnapshot(bytes); } };
  // Evaluate the unmodified modules with a counted binding for the real codec.
  const Session = new Function("NetSnapshot", "NetTransport", "Log",
    fs.readFileSync(path.join(ROOT, "js/net/session.js"), "utf8") + ";return NetSession;")(codec, NetTransport, globalThis.Log);
  const tracks = { sample(_track, _s, out) { out.t[0] = 0; out.t[2] = 1; return out; } };
  const Play = new Function("NetSnapshot", "NetSession", "Log", "Tracks",
    fs.readFileSync(path.join(ROOT, "js/net/netplay.js"), "utf8") + ";return NetPlay;")(codec, Session, globalThis.Log, tracks);
  let inbound;
  const outbound = [];
  const transport = { onMessage(fn) { inbound = fn; }, onClose() {}, close() {},
    send(channel, data) { outbound.push({ channel, data }); return true; } };
  const session = Session.create({ transport });
  const cars = Array.from({ length: 22 }, (_, idx) => ({ idx, local: idx === 0, human: idx === 0,
    driverId: `drv${idx}`, code: `D${idx}`, s: 0, x: 0, head: 0, speed: 0, lap: 1, gear: 1 }));
  const G = { cars, player: cars[0], track: { total: 5000, def: { id: "monza" } }, lapsTarget: 5,
    gridPreOrdered: true, raceT: 10, COUNTDOWN_S: 3, wireId: (car) => car.idx,
    setCarRole(car, human, local) { car.human = human; car.local = local; },
    worldFromTrack: (s, x) => ({ x, z: s }) };
  const net = Play.create(G);
  net.start({ role: "guest", session, interpDelayMs: 0 });
  const decoded = [];
  session.onSnapshot((packet, at) => decoded.push({ packet, at }));
  net.tick(100); // sends the PING whose real-format PONG will release held state
  const packet = (tick, s) => NetSnapshot.encodeAged(cars.map((car) => ({ id: car.idx,
    car: { ...car, s }, at: tick })));
  const held = packet(100, 777);
  inbound(NetTransport.STATE, held, 110);
  assert.equal(decodes, 1);
  assert.equal(decoded.length, 0, "pre-sync packets stay held");
  inbound(NetTransport.STATE, new Uint8Array([1, 2, 3, 4]), 111);
  inbound(NetTransport.STATE, new Uint8Array([99, 0, 0, 0, 0, 0]), 112);
  assert.equal(session.stats().lastHeard, 110, "invalid frames neither replace held state nor refresh liveness");
  const ping = outbound.find((row) => row.channel === NetTransport.STATE && NetSnapshot.toView(row.data).getUint8(0) === NetSession.PING);
  const request = NetSnapshot.toView(ping.data), pong = new DataView(new ArrayBuffer(29));
  pong.setUint8(0, NetSession.PONG); pong.setUint32(1, request.getUint32(1));
  pong.setFloat64(5, request.getFloat64(5)); pong.setFloat64(13, 110); pong.setFloat64(21, 110);
  inbound(NetTransport.STATE, new Uint8Array(pong.buffer), 120);
  net.tick(125);
  assert.equal(session.synced(), true);
  assert.equal(decodes, 3, "flushing the decoded held packet does not parse it again in NetPlay");
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].packet.cars.length, 22);
  assert.equal(decoded[0].at, 110, "the decoded callback keeps the original transport arrival stamp");
  assert.equal(G.cars[0].s, 0, "the host packet cannot overwrite the local driver");
  assert.equal(G.cars[1].s, 777);
  assert.equal(G.cars[21].s, 777, "the whole AI field reaches the real NetPlay interpolators");
  const fresh = packet(140, 888);
  inbound(NetTransport.STATE, fresh, 150); net.tick(150);
  assert.equal(decodes, 4, "a synchronized full-field packet also incurs one decode");
  assert.equal(decoded.length, 2);
  assert.equal(G.cars[21].s, 888);
  inbound(NetTransport.STATE, new Uint8Array([1, 2]), 160);
  assert.equal(session.stats().lastHeard, 150);
  assert.equal(decoded.length, 2, "invalid synchronized frames never enter the decoded API");
  session.clearHandlers();
  inbound(NetTransport.STATE, fresh, 170);
  assert.equal(decoded.length, 2, "clearHandlers drops snapshot subscribers");
  net.stop();
});

test("events are typed, and only their own handler sees them", () => {
  const p = pair({ latency: 10 });
  const laps = [], settings = [];
  p.b.onEvent("lap", (d) => laps.push(d));
  p.b.onEvent("settings", (d) => settings.push(d));

  // A handler gets its NetWire row's DECODED value: LAP keeps only its
  // declared scalars, and a type no row declares is dropped and counted (#6859).
  p.a.sendEvent("lap", { lap: 4, time: 81.23, driver: 4 });
  p.a.sendEvent("settings", { track: "monza", laps: 5 });
  p.a.sendEvent("unhandled", { ignored: true });
  p.advance(200);

  assert.deepEqual(laps, [{ lap: 4, time: 81.23 }]);
  assert.deepEqual(settings, [{ track: "monza", laps: 5 }]);
  assert.equal(p.b.stats().wireDrops.undeclared, 1, "the undeclared type is counted, not delivered");
});

test("a host session rate-gates each row BEFORE its decode, and counts the rest as drops.rate (#12492 N2)", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(5) });
  const host = NetSession.create({ transport: tb, role: "host" });
  let handled = 0;
  host.onEvent("strategy", () => handled++);
  const frame = JSON.stringify({ t: "strategy", d: { blob: "x".repeat(4096) } });
  for (let i = 0; i < 1000; i++) ta.send("event", frame);
  host.pump(10);   // one tick: all 1000 arrive inside one EVENT_WINDOW_MS
  const limit = NetWire.RATES.strategy.host;
  assert.equal(handled, limit, `only the RATES limit (${limit}) reaches the decoder and handlers`);
  assert.equal(host.stats().wireDrops.rate, 1000 - limit, "every refused frame is counted");
  // A guest link (the host relaying the room) is not capped here: the lobby coalesces per sender.
  const [tc, td] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(6) });
  const guest = NetSession.create({ transport: td, role: "guest" });
  let relayed = 0;
  guest.onEvent("hello", () => relayed++);
  for (let i = 0; i < 20; i++) tc.send("event", JSON.stringify({ t: "hello", d: { from: i % 4 } }));
  guest.pump(10);
  assert.equal(relayed, 20);
  assert.equal(guest.stats().wireDrops.rate, undefined);
});

test("host ingress buckets match the handler gates: QUALI+QLIVE share one, each roster type its own (#12492 N2)", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(7) });
  const host = NetSession.create({ transport: tb, role: "host" });
  const got = { hello: 0, ready: 0, quali: 0, qlive: 0 };
  for (const t of Object.keys(got)) host.onEvent(t, () => got[t]++);
  const roster = NetWire.RATES.roster.host, quali = NetWire.RATES.quali.host;
  for (let i = 0; i < roster; i++) {
    ta.send("event", JSON.stringify({ t: "hello", d: { team: "x" } }));
    ta.send("event", JSON.stringify({ t: "ready", d: { ready: true } }));
  }
  for (let i = 0; i < quali; i++) ta.send("event", JSON.stringify({ t: "quali", d: { driverId: "d1", t: 80 + i } }));
  ta.send("event", JSON.stringify({ t: "qlive", d: { driverId: "d1", t: 20, frac: 0.2 } }));
  host.pump(10);
  assert.equal(got.hello, roster, "HELLO has its own roster bucket");
  assert.equal(got.ready, roster, "READY has its own roster bucket");
  assert.equal(got.quali + got.qlive, quali, "QUALI and QLIVE share one bucket");
  assert.equal(got.qlive, 0);
  assert.equal(host.stats().wireDrops.rate, 1);
});

test("a host session alone caps LAP at its RATES row; NetPlay has no second bucket (#12890 N5)", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(8) });
  const host = NetSession.create({ transport: tb, role: "host" });
  let laps = 0;
  host.onEvent("lap", () => laps++);
  const limit = NetWire.RATES.lap.host;
  assert.equal(limit, 4, "five LAP frames in one window is one over the host cap");
  for (let i = 0; i < 5; i++) ta.send("event", JSON.stringify({ t: "lap", d: { lap: i + 1, time: 80 + i, code: "D1" } }));
  host.pump(10);
  assert.equal(laps, limit);
  assert.equal(host.stats().wireDrops.rate, 1);
  // Only role "host" gates: a guest's one link is the host relaying the room.
  const [tc, td] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(9) });
  const guest = NetSession.create({ transport: td, role: "guest" });
  let relayed = 0;
  guest.onEvent("lap", () => relayed++);
  for (let i = 0; i < 5; i++) tc.send("event", JSON.stringify({ t: "lap", d: { lap: i + 1, time: 80 + i, code: "D1" } }));
  guest.pump(10);
  assert.equal(relayed, 5, "no host bucket on a guest's link");
});

test("events survive a lossy link because they ride the reliable channel", () => {
  // Lap times and race settings cannot be dropped. 60% loss on the state
  // channel must not touch them.
  const p = pair({ latency: 30, loss: 0.6, seed: 11 });
  const got = [];
  p.b.onEvent("lap", (d) => got.push(d.lap));
  for (let i = 0; i < 25; i++) p.a.sendEvent("lap", { lap: i });
  p.advance(500);
  assert.equal(got.length, 25, "every event must arrive");
  assert.deepEqual(got, Array.from({ length: 25 }, (_, i) => i));
});

test("a malformed event is dropped rather than thrown", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(3) });
  const b = NetSession.create({ transport: tb });
  let fired = 0;
  b.onEvent("x", () => fired++);
  ta.send("event", "{ not json");
  ta.send("event", JSON.stringify({ no: "type field" }));
  b.pump(10);                       // must not throw
  assert.equal(fired, 0);
  assert.equal(b.alive(), true, "a bad event is not a disconnect");
});

test("a text event frame is capped in UTF-8 bytes, not UTF-16 units (#9474)", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(5) });
  const b = NetSession.create({ transport: tb });
  const got = [];
  b.onEvent("settings", (d) => got.push(d.pad.length));
  const cap = NetWire.row("settings").maxBytes;
  const frame = (ch, n) => JSON.stringify({ t: "settings", d: { pad: ch.repeat(n) } });
  const n = Math.floor(cap / 2);          // half the cap in units: under it as ASCII, ~1.5x over it as "€"
  const euro = frame("€", n);
  assert.ok(euro.length < cap && new TextEncoder().encode(euro).byteLength > cap, "precondition: under in units, over in bytes");
  ta.send("event", frame("e", n));
  ta.send("event", euro);
  // Past the largest row's cap in bytes but not in units: refused at the frame gate.
  ta.send("event", frame("€", Math.floor(NetWire.MAX_FRAME_BYTES / 2)));
  b.pump(10);
  assert.deepEqual(got, [n], "only the ASCII frame is delivered");
  assert.equal(b.stats().wireDrops.oversize, 2, "both 3-byte-padded frames are counted oversize");
});

test("an open transport that never receives a valid packet times out", () => {
  let inbound, closed = 0;
  const transport = {
    onMessage(fn) { inbound = fn; }, onClose() {},
    send() { return true; }, close() { closed++; },
  };
  const s = NetSession.create({ transport, timeoutMs: 500 });
  const reasons = [];
  s.onClose((reason) => reasons.push(reason));
  s.pump(100);
  inbound(NetTransport.EVENT, JSON.stringify({ t: "unknown", d: {} }), 300);
  inbound(NetTransport.EVENT, "{", 400);
  for (let t = 401; t <= 701; t += 100) s.pump(t);
  assert.equal(s.alive(), false);
  assert.deepEqual(reasons, ["timeout"]);
  assert.equal(closed, 1);
  assert.equal(s.stats().lastHeard, null, "unhandled or malformed frames are not game liveness");
});

test("silence is detected, and reported once", () => {
  const p = pair({ latency: 20 });
  const closes = [];
  p.a.onClose((why) => closes.push(why));
  p.advance(600);
  assert.equal(p.a.alive(), true, "still talking");

  // Pull the wire: A keeps pumping but nothing arrives.
  p.b.close();
  const t = p.now();
  for (let i = 0; i < 400; i++) p.a.pump(t + i * 10);

  assert.equal(p.a.alive(), false, "A should have noticed the silence");
  assert.ok(closes.length >= 1, "close should fire");
  assert.ok(closes.filter((c) => c === "timeout").length <= 1, "timeout must fire at most once");
});

test("a stall in OUR loop is not silence from THEM", () => {
  // Reported from a real race, half a second after lights-out: the guest built
  // the circuit — several seconds of blocked main thread on a phone, during
  // which nothing pumps — and the first pump afterwards saw the whole stall as
  // peer silence and announced RIVAL DISCONNECTED, handing a perfectly healthy
  // rival back to the AI. The same shape covers a backgrounded tab and a GC
  // pause. A gap in our own pumping says nothing about the other end.
  const p = pair({ latency: 20 });
  const closes = [];
  p.a.onClose((why) => closes.push(why));
  p.advance(600);
  assert.equal(p.a.alive(), true, "talking before the stall");

  // Both peers freeze for 10 s — far past timeoutMs — then resume together,
  // exactly as two paused game loops do.
  const t = p.now();
  const after = t + 10000;
  p.a.pump(after);
  p.b.pump(after);
  assert.equal(p.a.alive(), true, "a shared stall must not read as a disconnect");
  assert.deepEqual(closes, []);

  // ...and the connection carries on working.
  for (let i = 1; i < 400; i++) { p.a.pump(after + i); p.b.pump(after + i); }
  assert.equal(p.a.alive(), true, "still alive after the stall");

  // The forgiveness must NOT make a real disconnect undetectable: once we are
  // pumping normally again, silence still kills.
  p.b.close();
  for (let i = 400; i < 1500; i++) p.a.pump(after + i * 10);
  assert.equal(p.a.alive(), false, "a genuine silence must still be caught");
});

test("a connecting transport gets its ICE window before the first-packet deadline", () => {
  // Do not start the first-packet deadline until the data channel is open.
  const [ta] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(5) });
  ta.status = "connecting";
  const a = NetSession.create({ transport: ta, timeoutMs: 500 });
  let closed = false;
  a.onClose(() => { closed = true; });
  for (let i = 0; i < 500; i++) a.pump(i * 10);   // 5 s, peer never replies
  assert.equal(closed, false, "a connection still establishing ICE is not a silent open channel");
  assert.equal(a.alive(), true);
});

test("a throwing state handler does not kill the session", () => {
  const p = pair({ latency: 10 });
  let second = 0;
  p.b.onSnapshot(() => { throw new Error("consumer bug"); });
  p.b.onSnapshot(() => second++);
  p.advance(200);   // sync before STATE is accepted
  assert.ok(p.b.synced());
  p.a.sendState(new Uint8Array([1, 0, 0, 0, 0, 0]));
  p.advance(200);
  assert.equal(second, 1, "the other handler should still run");
  assert.equal(p.b.alive(), true, "a consumer bug is not a disconnect");
});

test("a session that times out CLOSES ITS TRANSPORT, not just its bookkeeping", () => {
  // The leak, found by a survey read of the file: the timeout branch in pump()
  // set `alive = false` and fired the close handlers but never touched the
  // transport — and close() below it opens with `if (!alive) return;`, so once
  // the death clock had fired NOTHING could ever tear the connection down.
  // A peer that vanished (rather than saying BYE) therefore left its
  // RTCPeerConnection and both data channels open for the life of the tab, and
  // every timed-out session added another set. Invisible from the game: the
  // rival goes back to the AI either way, which is exactly why it survived.
  //
  // Asserted on the TRANSPORT, because that is the resource that leaked. The
  // spy wraps ONE side of a real loopback pair rather than standing alone: a
  // lone transport is never heard from, so its death clock never starts (see
  // "a slow connect is never mistaken for a disconnect") and a test built that
  // way passes while asserting nothing at all. The peer has to talk first.
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(11) });
  let closedTimes = 0;
  const spy = Object.create(ta);
  spy.close = () => { closedTimes++; ta.close(); };
  const a = NetSession.create({ transport: spy, pingEveryMs: 100, timeoutMs: 500 });
  const b = NetSession.create({ transport: tb, pingEveryMs: 100 });
  const whys = [];
  a.onClose((w) => whys.push(w));

  // Talk normally, so A has actually heard from B and the death clock starts.
  for (let t = 0; t < 600; t++) { a.pump(t); b.pump(t); }
  assert.equal(a.alive(), true, "the pair must be healthy before the wire is pulled");
  assert.equal(closedTimes, 0, "nothing closes a healthy transport");

  // Pull the wire: B stops pumping entirely and A hears nothing more.
  for (let t = 600; t < 3000; t++) a.pump(t);

  assert.equal(a.alive(), false, "A must have noticed the silence");
  assert.deepEqual(whys, ["timeout"], "the close reason must still be `timeout`");
  assert.equal(closedTimes, 1, "the transport must be closed exactly once on timeout");
  // And the guard that made this unrecoverable stays honest: the `!alive`
  // early return in close() must not let a later close() double-close.
  a.close();
  assert.equal(closedTimes, 1, "close() after a timeout must not close the transport again");
});

// ── round 8: release is latched separately from alive ────────────────────────
test("after the transport closes itself, session.close() neither throws nor re-closes", () => {
  // The transport's close event marks it RELEASED — it closed itself, there
  // is nothing left to release. A later session.close() must be a clean
  // no-op: the old shape (`if (!alive) return` before any transport work)
  // hid the opposite bug, where close() could never reach the transport at
  // all once an event had flipped `alive` first.
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(21) });
  let closedTimes = 0;
  const spy = Object.create(ta);
  spy.close = () => { closedTimes++; ta.close(); };
  const a = NetSession.create({ transport: spy, pingEveryMs: 100 });
  const whys = [];
  a.onClose((w) => whys.push(w));
  a.pump(0); tb.pump(0);
  tb.close();                          // peer side pulls the plug
  a.pump(1);                           // deliver the close
  assert.equal(a.alive(), false);
  assert.deepEqual(whys, ["transport"]);
  a.close();                           // must not re-close or re-fire
  assert.equal(closedTimes, 0, "the transport closed itself; nothing to release");
  assert.deepEqual(whys, ["transport"], "close handlers fire once");
});

// EVERY TEST ABOVE WIRES TWO SESSIONS TOGETHER, which is the one arrangement
// that cannot expose this bug: both ends run session.js, so a PING is always
// answered. __apex.netLoopback builds a different shape — a session on the
// game's side and a BARE NetTransport endpoint as the far end — and a bare
// endpoint answers nothing. synced() never becomes true, so every snapshot
// lands in heldState and the game is handed nothing, while the session still
// reports alive with a fresh lastHeard: connected, no rival, no error.
//
// That is exactly what the multiplayer-session browser specs were failing on
// (buffered: 0 on every one of them), and no unit test could see it because
// the only harness here was session-to-session. These two are the missing
// shape: bare endpoint without the responder, and with it.
function bareFarEnd({ latency = 0 } = {}) {
  const [ta, tb] = NetTransport.loopback({ latencyMs: latency, rnd: seededRnd(31) });
  const T0 = 1000;
  ta.pump(T0); tb.pump(T0);                       // both epochs, as netLoopback does
  return { near: ta, far: tb, T0 };
}
// A REAL-LENGTH snapshot, not a 4-byte stub: PING_BYTES is 13, so a short
// stub is rejected by the length check alone and the type check below never
// gets to prove itself (checked — with the type check removed a 4-byte body
// still passes, a 24-byte one does not).
const snapshotBytes = () => { const u = new Uint8Array(24); u[0] = 1; u[1] = 2; u[2] = 3; u[3] = 4; return u; };

test("a session talking to a BARE endpoint never syncs, and the game gets nothing", () => {
  const { near, far, T0 } = bareFarEnd();
  const session = NetSession.create({ transport: near });
  const got = [];
  session.onSnapshot((pkt) => got.push(pkt));
  session.pump(T0);                               // sends the first PING
  far.pump(T0);                                   // the far end receives it and ignores it
  far.send(NetTransport.STATE, snapshotBytes());
  session.pump(T0 + 10);

  assert.equal(session.synced(), false, "nothing can answer the PING, so no clock sample exists");
  assert.equal(got.length, 0, "the snapshot is held, not delivered");
  // The trap that makes this silent: none of the obvious health signals move.
  assert.equal(session.alive(), true, "the session still reports itself alive");
  assert.equal(session.stats().lastHeard, T0 + 10, "and still reports hearing the peer");
});

test("autoPong makes a bare endpoint stand in for a peer, and state flows", () => {
  const { near, far, T0 } = bareFarEnd();
  assert.equal(NetSession.autoPong(far), true, "autoPong attaches to a transport endpoint");
  const session = NetSession.create({ transport: near });
  const got = [];
  session.onSnapshot((pkt) => got.push(pkt));
  session.pump(T0);                               // PING out at t0
  far.pump(T0);                                   // PONG queued, stamped with the far clock
  far.send(NetTransport.STATE, snapshotBytes());
  session.pump(T0 + 10);                          // PONG then snapshot, in send order

  assert.equal(session.synced(), true, "one round trip is enough");
  assert.equal(session.rtt(), 10, "the round trip is the two pumps' separation");
  assert.equal(got.length, 1, "the snapshot reaches the game on the same pump");
  assert.equal(got[0].type, 1);
  assert.equal(got[0].tick, (2 << 24) | (3 << 16) | (4 << 8), "tick bytes are the peer's");
  assert.deepEqual(got[0].cars, []);
});

test("autoPong answers only PINGs, and refuses a transport it cannot use", () => {
  const { near, far, T0 } = bareFarEnd();
  NetSession.autoPong(far);
  const session = NetSession.create({ transport: near });
  const seen = [];
  session.onSnapshot((pkt) => seen.push(pkt));
  session.pump(T0); far.pump(T0);
  // A snapshot arriving at the far end must not be answered as if it were a
  // ping — a PONG built from snapshot bytes poisons offset for the session.
  near.send(NetTransport.STATE, snapshotBytes());
  far.pump(T0 + 5);
  session.pump(T0 + 10);
  assert.equal(session.stats().samples, 1, "exactly one clock sample: the PING's, not the snapshot's");
  assert.equal(NetSession.autoPong(null), false);
  assert.equal(NetSession.autoPong({}), false, "a thing with no onMessage/send is not a transport");
});

test("a second NetSession.create on one endpoint replaces the prior session handler", () => {
  // onMessage only pushes; without the replace, re-create stacked decode
  // handlers and every STATE/EVENT fired twice. autoPong must still keep its push.
  const [ta] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(91) });
  const first = NetSession.create({ transport: ta, pingEveryMs: 100 });
  const second = NetSession.create({ transport: ta, pingEveryMs: 100 });
  const firstEvents = [], secondEvents = [];
  first.onEvent("bye", (d) => firstEvents.push(d));
  second.onEvent("bye", (d) => secondEvents.push(d));
  const sessionHandlers = ta._handlers.message.filter((fn) => fn && fn._netSessionMsg);
  assert.equal(sessionHandlers.length, 1, "exactly one session message binder");
  // Deliver an EVENT through the wire-shaped path the binder owns.
  const payload = JSON.stringify({ t: "bye", d: { n: 1 } });
  for (const fn of ta._handlers.message) {
    if (fn && fn._netSessionMsg) fn(NetTransport.EVENT, payload, 0);
  }
  assert.equal(firstEvents.length, 0, "the replaced first session does not see the event");
  assert.equal(secondEvents.length, 1, "the live session receives it once");
  first.close();
  second.close();
});

// The handshake rides the SAME unreliable channel as the snapshots, and a
// snapshot is not handed to the game until synced() — so on a lossy link the
// rival simply does not appear, with no error and nothing on screen, for as
// long as the round trip keeps failing. At the steady-state 500 ms cadence and
// 50% loss (both legs must survive, so 25% per attempt) one second of pumping
// is a coin flip: 221 of 500 seeded links. Pinging every 100 ms UNTIL the
// first sample lands takes that to 473 of 500, and 4 s to 500 of 500.
test("an unsynced session pings harder than a synced one", () => {
  const sent = [];
  const fake = {
    onMessage() { return this; }, onClose() { return this; },
    send(channel, data) { sent.push({ channel, at: data && data.length }); return true; },
    pump() { return 0; }, close() {},
  };
  const s = NetSession.create({ transport: fake });
  // Nothing answers, so synced() stays false and the fast cadence holds.
  for (let t = 0; t <= 1000; t += 25) s.pump(t);
  assert.equal(s.synced(), false);
  const unsyncedPings = sent.length;
  assert.ok(unsyncedPings >= 9,
    `expected ~10 pings in 1 s at the 100 ms sync cadence, got ${unsyncedPings}`);
  // And the steady-state cadence is the slower one: a session given the SAME
  // second at 500 ms would send about two.
  const slow = NetSession.create({ transport: fake, syncPingEveryMs: 500 });
  const before = sent.length;
  for (let t = 0; t <= 1000; t += 25) slow.pump(t);
  const slowPings = sent.length - before;
  assert.ok(slowPings <= 3 && slowPings < unsyncedPings,
    `500 ms cadence should send ~2-3 pings in a second, got ${slowPings} against ${unsyncedPings}`);
});

test("the fast cadence stops once the clock has landed", () => {
  // A real loopback pair with an answering far end, so synced() actually flips,
  // and a counter on the near end's send so the cadence is measured on the
  // wire rather than inferred from sample counts (which saturate at
  // clockSamples and cannot tell 100 ms from 500 ms).
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(41) });
  NetSession.autoPong(tb);
  let pings = 0;
  const send = ta.send.bind(ta);
  ta.send = (channel, data) => {
    if (channel === NetTransport.STATE && data && data.length === 13) pings++;
    return send(channel, data);
  };
  const s = NetSession.create({ transport: ta, pingEveryMs: 500, syncPingEveryMs: 100 });
  let t = 0;
  const step = () => { t += 25; s.pump(t); tb.pump(t); };
  while (t < 300) step();
  assert.ok(s.synced(), "a clean link syncs inside 300 ms even at the slow cadence");
  const afterSync = pings;
  while (t < 1300) step();                 // one more second, now synced
  const steady = pings - afterSync;
  assert.ok(steady >= 1 && steady <= 3,
    `a synced session pings ~2x per second at 500 ms, sent ${steady}`);
});

// ── the PONG must answer a ping WE sent ──────────────────────────────────────
// A PONG carries the id and t0 the peer echoes, and both used to be trusted:
// whoever chose t0 chose our RTT and the offset every peer timestamp is
// converted through. Now only a PONG naming an outstanding ping with that
// ping's own t0 is a sample, and each is a sample once.
test("a PONG for a ping we never sent, or with a forged t0, is not a clock sample", () => {
  const { near, far, T0 } = bareFarEnd();
  const session = NetSession.create({ transport: near });
  const pong = (id, t0, t1) => {
    const dv = new DataView(new ArrayBuffer(21));
    dv.setUint8(0, NetSession.PONG); dv.setUint32(1, id >>> 0); dv.setFloat64(5, t0); dv.setFloat64(13, t1);
    return new Uint8Array(dv.buffer);
  };
  session.pump(T0);                               // PING id 1 at t0 = T0
  far.pump(T0);
  far.send(NetTransport.STATE, pong(99, T0, T0 + 5));          // unknown id
  far.send(NetTransport.STATE, pong(1, T0 - 100000, T0 + 5));  // our id, somebody else's t0
  session.pump(T0 + 10);
  assert.equal(session.synced(), false, "neither forged PONG may seed the clock");
  far.send(NetTransport.STATE, pong(1, T0, T0 + 5));           // the genuine echo
  far.send(NetTransport.STATE, pong(1, T0, T0 + 5));           // ...replayed
  session.pump(T0 + 20);
  assert.equal(session.synced(), true, "the genuine echo syncs");
  assert.equal(session.stats().samples, 1, "and a replay of it is not a second sample");
});

test("sentPings retains many unanswered sync bursts and evicts by age, not an eight-deep cap (#13492 R7)", () => {
  const { near, far, T0 } = bareFarEnd();
  const session = NetSession.create({ transport: near, syncPingEveryMs: 100, pingEveryMs: 500 });
  const pings = [];
  const realSend = near.send.bind(near);
  near.send = (channel, data) => {
    const ok = realSend(channel, data);
    if (channel === NetTransport.STATE && data && data.byteLength >= 13) {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (dv.getUint8(0) === NetSession.PING) {
        pings.push({ id: dv.getUint32(1), t0: dv.getFloat64(5) });
      }
    }
    return ok;
  };
  const pong = (id, t0, t1) => {
    const dv = new DataView(new ArrayBuffer(21));
    dv.setUint8(0, NetSession.PONG); dv.setUint32(1, id >>> 0); dv.setFloat64(5, t0); dv.setFloat64(13, t1);
    return new Uint8Array(dv.buffer);
  };
  let t = T0;
  for (let i = 0; i < 40; i++) {
    session.pump(t);
    far.pump(t);
    t += 100;
  }
  assert.equal(pings.length, 40, "forty unanswered sync cadence pings stay outstanding");
  const oldest = pings[0];
  far.send(NetTransport.STATE, pong(oldest.id, oldest.t0, oldest.t0 + 5));
  session.pump(t);
  assert.equal(session.synced(), true, "answering the oldest retained ping still yields a clock sample");
  assert.equal(session.stats().samples, 1);

  const stale = NetSession.create({ transport: near, syncPingEveryMs: 100, pingEveryMs: 500 });
  const stalePings = [];
  near.send = (channel, data) => {
    const ok = realSend(channel, data);
    if (channel === NetTransport.STATE && data && data.byteLength >= 13) {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (dv.getUint8(0) === NetSession.PING) {
        stalePings.push({ id: dv.getUint32(1), t0: dv.getFloat64(5) });
      }
    }
    return ok;
  };
  let t2 = T0 + 10_000;
  for (let i = 0; i < 50; i++) {
    stale.pump(t2);
    far.pump(t2);
    t2 += 100;
  }
  assert.ok(stalePings.length >= 40, "many pings were sent across a long unsynced span");
  const expired = stalePings[0];
  assert.ok(t2 - expired.t0 > 4000, "the first ping is older than MAX_PLAUSIBLE_RTT_MS");
  far.send(NetTransport.STATE, pong(expired.id, expired.t0, expired.t0 + 5));
  stale.pump(t2 + 50);
  assert.equal(stale.synced(), false, "a PONG for an age-evicted ping is not a sample");
  assert.equal(stale.stats().samples, 0);
});

// ── round 9: the PONG's hold is not path, and a local close() is "local" ─────
test("a single low-RTT outlier PONG cannot steal the offset before a step run confirms", () => {
  // clockStepRun exists so one disagreeing sample is not a step. Before the
  // hold-out fix, that sample still entered `samples`, and lowest-RTT election
  // made it `best` immediately — a hostile or post-suspend PONG with a tiny
  // RTT and a wild offset poisoned every peer timestamp until it aged out.
  const { near, far, T0 } = bareFarEnd();
  // Fast cadence so every tPing pump emits a PING; the receive pump may emit
  // another, which we leave unanswered (takePing only matches the one we echo).
  const session = NetSession.create({
    transport: near, pingEveryMs: 1, syncPingEveryMs: 1, clockStepRun: 3,
  });
  const pong = (id, t0, t1, t2) => {
    const dv = new DataView(new ArrayBuffer(29));
    dv.setUint8(0, NetSession.PONG); dv.setUint32(1, id >>> 0);
    dv.setFloat64(5, t0); dv.setFloat64(13, t1); dv.setFloat64(21, t2);
    return new Uint8Array(dv.buffer);
  };
  let lastPing = null;
  const realSend = near.send.bind(near);
  near.send = (channel, data) => {
    const ok = realSend(channel, data);
    if (channel === NetTransport.STATE && data && data.byteLength >= 13) {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (dv.getUint8(0) === NetSession.PING) lastPing = { id: dv.getUint32(1), t0: dv.getFloat64(5) };
    }
    return ok;
  };
  const exchange = (tPing, skew, rtt) => {
    lastPing = null;
    session.pump(tPing);
    far.pump(tPing);
    assert.ok(lastPing, "pump must emit a PING");
    const { id, t0 } = lastPing;
    // Peer stamps chosen so offset≈skew and measured rtt≈rtt (hold 0).
    far.send(NetTransport.STATE, pong(id, t0, t0 + skew + rtt / 2, t0 + skew + rtt / 2));
    session.pump(tPing + rtt);
  };
  for (let i = 0; i < 3; i++) exchange(T0 + i * 200, 0, 100);
  assert.equal(session.synced(), true);
  assert.equal(session.offset(), 0, "precondition: offset 0");
  assert.equal(session.rtt(), 100, "precondition: rtt 100");
  // One disagreeing PONG: offset +5000, rtt 2 — would win lowest-RTT if admitted.
  exchange(T0 + 800, 5000, 2);
  assert.equal(session.offset(), 0, "one outlier must not become best");
  // Two more matching outliers complete the step run → offset moves to +5000.
  exchange(T0 + 1000, 5000, 2);
  exchange(T0 + 1200, 5000, 2);
  assert.ok(Math.abs(session.offset() - 5000) < 5,
    `three agreeing outliers confirm the step, got ${session.offset()}`);
});

test("a clock step after 12 s of PONG silence stays synced and fires onClockStep (#9473)", () => {
  // Every sample is past clockMaxAgeMs when the first post-silence PONG lands.
  // Filtering after the step test emptied `samples` (synced() false) and the
  // next PONG seeded the new offset with no step handler: netplay kept its
  // old-offset interps.
  const { near, far, T0 } = bareFarEnd();
  const session = NetSession.create({
    transport: near, pingEveryMs: 1, syncPingEveryMs: 1, clockStepRun: 3, timeoutMs: 60000,
  });
  let steps = 0;
  let seen = null;
  // The listener reads the offset AT fire time: it must already be the new one (#11168).
  session.onClockStep(() => { steps++; seen = session.offset(); });
  let lastPing = null;
  const realSend = near.send.bind(near);
  near.send = (channel, data) => {
    const ok = realSend(channel, data);
    if (channel === NetTransport.STATE && data && data.byteLength >= 13) {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (dv.getUint8(0) === NetSession.PING) lastPing = { id: dv.getUint32(1), t0: dv.getFloat64(5) };
    }
    return ok;
  };
  const exchange = (tPing, skew, rtt) => {
    lastPing = null;
    session.pump(tPing);
    far.pump(tPing);
    const { id, t0 } = lastPing;
    const dv = new DataView(new ArrayBuffer(29));
    dv.setUint8(0, NetSession.PONG); dv.setUint32(1, id >>> 0);
    dv.setFloat64(5, t0); dv.setFloat64(13, t0 + skew + rtt / 2); dv.setFloat64(21, t0 + skew + rtt / 2);
    far.send(NetTransport.STATE, new Uint8Array(dv.buffer));
    session.pump(tPing + rtt);
  };
  for (let i = 0; i < 3; i++) exchange(T0 + i * 200, 0, 100);
  assert.equal(session.offset(), 0, "precondition: synced at offset 0");
  const quiet = T0 + 400 + 12000;          // 12 s, no PONGs
  exchange(quiet, 3000, 100);
  assert.equal(session.synced(), true, "one post-silence PONG does not un-sync the session");
  assert.equal(session.offset(), 0, "nor does it move the offset before a run confirms");
  exchange(quiet + 200, 3000, 100);
  exchange(quiet + 400, 3000, 100);
  assert.ok(Math.abs(session.offset() - 3000) < 5, `the run adopts +3000, got ${session.offset()}`);
  assert.equal(steps, 1, "and the step reaches onClockStep exactly once");
  assert.ok(Math.abs(seen - 3000) < 5, `a step listener reads the NEW offset, got ${seen}`);
});

test("a reply held by the peer for a frame does not bias the clock offset", () => {
  // The PONG used to carry only t1 (the PING's arrival); the reply left at
  // the peer's next pump, and that hold was counted as path and split
  // evenly — an offset error of half the hold (a 30 fps peer: −10 ms; a
  // hidden tab pumping at 1 Hz: hundreds). NTP's four stamps remove it.
  const { near, far, T0 } = bareFarEnd();
  const session = NetSession.create({ transport: near });
  const pong = (id, t0, t1, t2) => {
    const dv = new DataView(new ArrayBuffer(29));
    dv.setUint8(0, NetSession.PONG); dv.setUint32(1, id >>> 0);
    dv.setFloat64(5, t0); dv.setFloat64(13, t1); dv.setFloat64(21, t2);
    return new Uint8Array(dv.buffer);
  };
  session.pump(T0);                                // PING id 1 at t0 = T0
  far.pump(T0);
  // Peer clock = ours (true offset 0). The PING arrived at T0+50 (50 ms one
  // way), the peer held it 100 ms, the PONG lands at T0+200.
  far.send(NetTransport.STATE, pong(1, T0, T0 + 50, T0 + 150));
  session.pump(T0 + 200);
  assert.equal(session.synced(), true);
  assert.equal(session.rtt(), 100, "the hold leaves the round trip");
  assert.equal(session.offset(), 0, "and the offset is the truth, not −50");
});

test("a PONG without t2 (21 bytes) is still a sample, read as if unheld", () => {
  const { near, far, T0 } = bareFarEnd();
  const session = NetSession.create({ transport: near });
  const dv = new DataView(new ArrayBuffer(21));
  session.pump(T0); far.pump(T0);
  dv.setUint8(0, NetSession.PONG); dv.setUint32(1, 1); dv.setFloat64(5, T0); dv.setFloat64(13, T0 + 50);
  far.send(NetTransport.STATE, new Uint8Array(dv.buffer));
  session.pump(T0 + 100);
  assert.equal(session.synced(), true);
  assert.equal(session.offset(), 0);
});

// Truncated type=4 must not refresh lastHeardAt after sync — otherwise a silent
// (or hostile) peer keeps the 6 s timeout from firing and the rival freezes
// with no AI hand-back.
// #7312 row 1: a peer that only PINGs must not refresh lastHeardAt, and the
// 29-byte PONG we send back is capped near one per half the live ping cadence.
test("a peer that sends only PINGs is declared dead after the timeout (#7312 row 1)", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(13) });
  const near = NetSession.create({
    transport: ta, timeoutMs: 600, pingEveryMs: 500, syncPingEveryMs: 100,
  });
  let pongs = 0;
  const realSend = ta.send.bind(ta);
  ta.send = (channel, data) => {
    if (channel === NetTransport.STATE && data && data.byteLength === 29) {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (dv.getUint8(0) === NetSession.PONG) pongs++;
    }
    return realSend(channel, data);
  };
  const ping = (id, t0) => {
    const dv = new DataView(new ArrayBuffer(13));
    dv.setUint8(0, NetSession.PING);
    dv.setUint32(1, id >>> 0);
    dv.setFloat64(5, t0);
    return new Uint8Array(dv.buffer);
  };
  near.pump(0);
  tb.pump(0);
  for (let t = 25; t <= 1200; t += 25) {
    tb.send(NetTransport.STATE, ping(t, t));
    near.pump(t);
    tb.pump(t);
  }
  assert.equal(near.alive(), false, "PING-only traffic must not keep the session alive past timeoutMs");
  assert.ok(pongs >= 1, "a valid PING is still answered");
  assert.ok(pongs <= 20, "PONG replies stay near one per syncPingEveryMs/2, got " + pongs);
  near.close();
});

test("a truncated PONG after sync does not keep the session alive past timeout", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(77) });
  const realSend = tb.send.bind(tb);
  let answerPings = true;
  tb.onMessage((ch, data) => {
    if (!answerPings || ch !== NetTransport.STATE) return;
    const dv = NetSnapshot.toView(data);
    if (!dv || dv.byteLength < 13 || dv.getUint8(0) !== NetSession.PING) return;
    const out = new DataView(new ArrayBuffer(29));
    out.setUint8(0, NetSession.PONG);
    out.setUint32(1, dv.getUint32(1));
    out.setFloat64(5, dv.getFloat64(5));
    out.setFloat64(13, 0);
    out.setFloat64(21, 0);
    realSend(NetTransport.STATE, new Uint8Array(out.buffer));
  });
  const near = NetSession.create({
    transport: ta, timeoutMs: 600, pingEveryMs: 500, syncPingEveryMs: 100,
  });
  let t = 0;
  while (t < 400) { t += 25; near.pump(t); tb.pump(t); }
  assert.equal(near.synced(), true, "pair must sync before the truncated flood");
  answerPings = false;
  const heardAtSync = near.stats().lastHeard;
  for (; t <= 1400; t += 50) {
    realSend(NetTransport.STATE, new Uint8Array([NetSession.PONG]));
    near.pump(t);
    tb.pump(t);
  }
  assert.equal(near.alive(), false, "truncated PONGs must not defeat the silence timeout");
  assert.ok(near.stats().lastHeard === heardAtSync || near.stats().lastHeard < 400,
    "lastHeard must not track the truncated flood");
});

test("session.close() reports 'local' to its own handlers and 'transport' to the peer's", () => {
  // release() closes the transport, whose close event fires synchronously,
  // and the handler saw `alive` still true: our own close() was reported as
  // "transport" — the host dropping a wrong-build guest announced LEFT
  // {why: "transport"} and handBackToAI("transport").
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0, rnd: seededRnd(21) });
  const a = NetSession.create({ transport: ta });
  const b = NetSession.create({ transport: tb });
  const whysA = [], whysB = [];
  a.onClose((w) => whysA.push(w)); b.onClose((w) => whysB.push(w));
  a.pump(0); b.pump(0);
  a.close();
  b.pump(1);
  assert.deepEqual(whysA, ["local"]);
  assert.deepEqual(whysB, ["transport"]);
  a.close();
  assert.deepEqual(whysA, ["local"], "a second close() fires nothing");
});

// L8-e: a HIDDEN tab pumps on purpose at the platform's slow cadence
// (platform-session.js 500 ms, ~1 s in Chrome; the lobby's 25 ms interval at
// 1 Hz). Every such pump read as a stall and was forgiven, so a peer who had
// quit was never timed out while hidden. Hidden, silence is real silence.
test("a hidden tab still times out a gone peer; a visible stall is still forgiven", () => {
  const prior = globalThis.document;
  try {
    globalThis.document = { hidden: true };
    const p = pair({ latency: 20 });
    p.advance(600);
    assert.equal(p.a.alive(), true);
    p.b.close();
    const t = p.now();
    for (let i = 1; i <= 8; i++) p.a.pump(t + i * 1000);   // eight hidden 1 Hz pumps
    assert.equal(p.a.alive(), false, "hidden: a silent peer is gone after ~timeoutMs, not after the tab returns");

    // A hidden tab whose peer is ALIVE keeps the link: arrivals still count.
    const q = pair({ latency: 20 });
    q.advance(600);
    const u = q.now();
    for (let i = 1; i <= 12; i++) { q.b.pump(u + i * 1000); q.a.pump(u + i * 1000); }
    assert.equal(q.a.alive(), true, "hidden 1 Hz pumping with a live peer is not a timeout");

    globalThis.document = { hidden: false };
    const v = pair({ latency: 20 });
    v.advance(600);
    const w = v.now() + 10000;
    v.a.pump(w); v.b.pump(w);
    assert.equal(v.a.alive(), true, "visible: a 10 s local stall is still forgiven");
  } finally {
    if (prior === undefined) delete globalThis.document; else globalThis.document = prior;
  }
});

// L8-f: a race raises the silence that ends a session (NetPlay's 25 s grace);
// the lobby keeps the 6 s default.
test("setTimeoutMs raises the silence that ends the session", () => {
  const p = pair({ latency: 20 });
  p.advance(600);
  assert.equal(p.a.setTimeoutMs(25_000), 25_000);
  assert.equal(p.a.setTimeoutMs(-1), 25_000, "nonsense is ignored");
  const t = p.now();   // B stops pumping: silent, its transport still open
  for (let i = 1; i <= 200; i++) p.a.pump(t + i * 100);   // 20 s of silence
  assert.equal(p.a.alive(), true, "inside the grace");
  for (let i = 201; i <= 300; i++) p.a.pump(t + i * 100);  // 30 s
  assert.equal(p.a.alive(), false, "past it");
});

test("a confirmed clock step fires onClockStep (#6544 row 5)", () => {
  const p = pair({ latency: 50, skew: 5000 });
  let steps = 0;
  p.a.onClockStep(() => { steps++; });
  p.advance(3000);
  assert.equal(steps, 0, "no step during steady sync");
  p.setSkew(2000);
  p.advance(3000);
  assert.ok(steps >= 1, "the step reached the handler");
});

// #7312 rows 4 and 5 (js/net hunt 2026-11-27). Binary event frames (QLIVE,
// STRATEGY, LAP) used to build a fresh TextDecoder each; one decoder serves
// them all now. (Row 4, the dead includes() scan in addSample, changes no
// behaviour: the clock-sync tests above cover that path.)
test("binary event frames share one TextDecoder across a session", () => {
  const Real = globalThis.TextDecoder;
  let built = 0;
  globalThis.TextDecoder = class extends Real { constructor(...a) { super(...a); built++; } };
  try {
    const Session = new Function("NetSnapshot", "NetTransport", "Log",
      fs.readFileSync(path.join(ROOT, "js/net/session.js"), "utf8") + ";return NetSession;")(NetSnapshot, NetTransport, globalThis.Log);
    let inbound;
    const transport = { onMessage(fn) { inbound = fn; }, onClose() {}, close() {}, send() { return true; } };
    const session = Session.create({ transport });
    let got = 0;
    session.onEvent(NetWire.EV.BYE, () => { got++; });
    const frame = new TextEncoder().encode(JSON.stringify({ t: NetWire.EV.BYE, d: {} }));
    for (let i = 0; i < 50; i++) inbound(NetTransport.EVENT, frame, 100 + i);
    assert.equal(got, 50, "every binary frame still decodes and reaches its handler");
    assert.ok(built <= 1, `one decoder for 50 frames, built ${built}`);
  } finally { globalThis.TextDecoder = Real; }
});

// #11371 H1: __apex.netStop dropped the loopback far end without closing it, and a
// second netLoopback overwrote it the same way. Both ends of the pair must close.
test("__apex netLoopback → netStop closes the loopback pair; netPeerSend then answers false", () => {
  const Apex = new Function("NetTransport", "NetSession", "NetSnapshot", "performance",
    fs.readFileSync(path.join(ROOT, "js/agent/apex-net.js"), "utf8") + ";return ApexNet;")(
    NetTransport, NetSession, NetSnapshot, { now: () => 0 });
  let stops = 0;
  const G = { cars: [], netPlay: {
    start: () => ({ ok: true }), tick() {}, stop: () => { stops++; return true; },
    status: () => ({ active: true, remoteId: 1, remotes: [{ wire: 1 }] }),
  } };
  const api = Apex.hooks(G, { resetStartLights() {} });
  const peers = [];
  const realLoopback = NetTransport.loopback;
  NetTransport.loopback = (o) => { const p = realLoopback(o); peers.push(p); return p; };
  try {
    api.netLoopback({ nowMs: 0 });
    api.netLoopback({ nowMs: 0 });   // the second pair replaces the first: the first must close
    assert.equal(peers[0][1].status, NetTransport.STATUS.CLOSED, "a replaced far end is closed");
    assert.equal(api.netStop(), true);
    assert.equal(stops, 1);
    assert.equal(peers[1][1].status, NetTransport.STATUS.CLOSED, "netStop closes the far end");
    assert.equal(peers[1][0].status, NetTransport.STATUS.CLOSED, "...and so the near end too");
    assert.equal(api.netPeerSend({}), false);
  } finally { NetTransport.loopback = realLoopback; }
});

// netStop ends the race session only: the lobbyFake far end (a separate loopback) must survive it (#10714, #11387 review).
test("__apex netStop leaves the lobbyFake peer able to send", () => {
  const Apex = new Function("NetTransport", "NetSession", "NetSnapshot", "performance",
    fs.readFileSync(path.join(ROOT, "js/agent/apex-net.js"), "utf8") + ";return ApexNet;")(
    NetTransport, NetSession, NetSnapshot, { now: () => 0 });
  let factory = null;
  const G = { cars: [], netPlay: { stop: () => true },
    netLobby: { setTransportFactory: (f) => { factory = f; } } };
  const api = Apex.hooks(G, { resetStartLights() {} });
  assert.equal(api.lobbyFake(true), true);
  const near = factory({ role: "host" });   // the room opens: the lobby builds its loopback endpoint
  near.pump(0);
  try {
    assert.equal(api.netStop(), true);
    assert.equal(api.lobbyPeerEvent("hello", {}), true, "the lobby peer still sends after netStop");
  } finally { api.lobbyFake(false); }
  assert.equal(api.lobbyPeerEvent("hello", {}), false, "lobbyFake(false) drops it");
});

// #16478 m4: a PONG held until the next pump must stamp t1 as arrival and t2 as
// the pump that sent it. Stamping both with pump time counts the hold as path.
test("a PONG held until the next pump stamps arrival as t1 and send time as t2", () => {
  let inbound;
  const outbound = [];
  const transport = {
    onMessage(fn) { inbound = fn; }, onClose() {}, close() {},
    send(channel, data) { outbound.push({ channel, data }); return true; },
  };
  const session = NetSession.create({ transport, pingEveryMs: 10_000, syncPingEveryMs: 10_000 });
  session.pump(1000);   // lastNow = 1000
  session.pump(1100);   // lastNow = 1100; the PING arrived between the pumps
  const ping = new DataView(new ArrayBuffer(13));
  ping.setUint8(0, NetSession.PING); ping.setUint32(1, 7); ping.setFloat64(5, 1000);
  inbound(NetTransport.STATE, new Uint8Array(ping.buffer), 1050);
  const pongRow = outbound.find((row) => {
    const dv = NetSnapshot.toView(row.data);
    return dv && dv.byteLength >= 29 && dv.getUint8(0) === NetSession.PONG;
  });
  assert.ok(pongRow, "the held PING is answered");
  const dv = NetSnapshot.toView(pongRow.data);
  assert.equal(dv.getFloat64(13), 1050, "t1 is when the PING arrived");
  assert.equal(dv.getFloat64(21), 1100, "t2 is when the reply left, not the arrival");
});

test("three unrelated bad PONGs do not count as a clock step", () => {
  const { near, far, T0 } = bareFarEnd();
  const session = NetSession.create({
    transport: near, pingEveryMs: 1, syncPingEveryMs: 1, clockStepRun: 3,
  });
  let steps = 0;
  session.onClockStep(() => { steps++; });
  const pong = (id, t0, t1, t2) => {
    const dv = new DataView(new ArrayBuffer(29));
    dv.setUint8(0, NetSession.PONG); dv.setUint32(1, id >>> 0);
    dv.setFloat64(5, t0); dv.setFloat64(13, t1); dv.setFloat64(21, t2);
    return new Uint8Array(dv.buffer);
  };
  let lastPing = null;
  const realSend = near.send.bind(near);
  near.send = (channel, data) => {
    const ok = realSend(channel, data);
    if (channel === NetTransport.STATE && data && data.byteLength >= 13) {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (dv.getUint8(0) === NetSession.PING) lastPing = { id: dv.getUint32(1), t0: dv.getFloat64(5) };
    }
    return ok;
  };
  const exchange = (tPing, skew, rtt) => {
    lastPing = null;
    session.pump(tPing);
    far.pump(tPing);
    assert.ok(lastPing, "pump must emit a PING");
    const { id, t0 } = lastPing;
    far.send(NetTransport.STATE, pong(id, t0, t0 + skew + rtt / 2, t0 + skew + rtt / 2));
    session.pump(tPing + rtt);
  };
  for (let i = 0; i < 3; i++) exchange(T0 + i * 200, 0, 100);
  assert.equal(session.offset(), 0, "precondition: offset 0");
  exchange(T0 + 800, 5000, 2);
  exchange(T0 + 1000, 12000, 2);
  exchange(T0 + 1200, 19000, 2);
  assert.equal(session.offset(), 0, "three unrelated outliers leave the offset");
  assert.equal(steps, 0, "and they do not fire onClockStep");
});
