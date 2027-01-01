/* netplay lap and clock sync (#6766): relayed LAP clamp, silent-host lap resync, clock step clears interp. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { netStubG } from "../helpers/fake-g.mjs";
import { ROOT } from "../helpers/root.mjs";
import { gameSource } from "../helpers/game-source.mjs";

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
    sendState() { return true; },
    pump() { return true; },
    alive: () => true,
    peerToLocal: (t) => t,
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

test("a backwards pump clock lets publishing resume within one interval (#7312 row 7)", () => {
  const G = stubG(3, 1);
  const net = NetPlay.create(G);
  const s = fakeSession();
  const states = [];
  s.sendState = (pkt) => { states.push(pkt); return true; };
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  net.tick(10_000);
  assert.equal(states.length, 1, "the first tick publishes");
  states.length = 0;
  net.tick(10_040);
  assert.equal(states.length, 0, "precondition: still inside the 50 ms publish interval");
  net.tick(5_000);
  net.tick(5_050);
  assert.ok(states.length >= 1,
    "publishing resumes within one interval after the clock steps back, got " + states.length);
  net.stop();
});

test("a backwards pump clock does not stretch the arm wait (#7312 row 7)", () => {
  const { G, net } = hostWith2();
  net.tick(10_000);
  assert.equal(net.hostStart(), true);
  assert.equal(G.netStart, null, "the host is still waiting for both guests to arm");
  net.tick(0);
  net.tick(45_000);
  assert.ok(G.netStart, "the arm deadline follows the clock instead of waiting out the step");
  net.stop();
});

test("W5: a relayed LAP clamps the owner's lap to lapsTarget+1", () => {
  const { G, net, a, b } = hostWith2();
  const wireA = net.status().remotes[0].wire;
  a.feed(1000, wireA, pose(100), 1000);
  net.tick(1000);
  a.deliver("lap", { lap: 999, time: 90, code: G.cars[wireA].code, driverId: G.cars[wireA].driverId });
  const out = b.sent.filter((m) => m.type === "lap");
  assert.ok(out.length, "host relays the LAP to the other guest");
  assert.ok(out[0].data.lap <= G.lapsTarget + 1, "relayed lap " + out[0].data.lap + " is clamped");
  a.deliver("lap", { lap: -5, time: 90, code: G.cars[wireA].code, driverId: G.cars[wireA].driverId });
  assert.equal(b.sent.filter((m) => m.type === "lap").pop().data.lap, 0, "a negative lap clamps to 0");
});

test("#6544 row 5: a clock step clears the rivals' interpolation buffers", () => {
  const G = stubG(3, 1);
  const net = NetPlay.create(G);
  const s = fakeSession();
  let stepFn = null;
  s.onClockStep = function (fn) { stepFn = fn; return this; };
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  assert.equal(typeof stepFn, "function", "netplay subscribes to the session's clock step");
  s.feed(1000, 0, pose(50), 1000);
  net.tick(1000);
  const buffered = () => net.status().remotes.map((r) => r.buffered).reduce((x, y) => x + y, 0);
  assert.ok(buffered() > 0, "precondition: a pose is buffered");
  stepFn();
  assert.equal(buffered(), 0, "the step dropped poses stamped with the old offset");
});

test("W4: a host that was silent across two crossings resyncs the lap on goWire", () => {
  const { G, net, a } = hostWith2();
  const w = net.status().remotes[0].wire, car = G.cars[w];
  G.raceT = 10;
  a.feed(1000, w, pose(4900, 1), 1000);
  net.tick(1000);
  net.tick(1100);
  // silent for 2200 ms (> STALE_MS): the car goes to the local AI
  net.tick(3300);
  G.raceT = 400;   // 390 s of race clock: two 5000 m laps fit at 200 m/s
  assert.equal(car.human, false, "silent rival is the local AI's");
  a.feed(3300, w, pose(200, 3), 3300);
  for (let t = 3350; t <= 3600; t += 50) net.tick(t);
  assert.equal(car.lap, 3, "lap resynced to the wire's, not prev+1");
});

function silentThen(packets, spoof) {
  const { G, net, a } = hostWith2();
  const w = net.status().remotes[0].wire, car = G.cars[w];
  G.raceT = 10;
  a.feed(1000, w, pose(4900, 1), 1000);
  net.tick(1000); net.tick(1100);
  net.tick(3300);
  G.raceT = 400;
  for (const [at, p] of packets) a.feed(at, w, p, at);
  for (let t = 3350; t <= 3600; t += 50) net.tick(t);
  return { G, net, a, w, car, spoof };
}

test("W4: two packets before the tick keep the first gap (resync still happens)", () => {
  const { car } = silentThen([[3300, pose(200, 3)], [3310, pose(205, 3)]]);
  assert.equal(car.lap, 3);
});

test("W4: the resync allowance expires: a later lap jump with no crossing is refused", () => {
  const { G, net, a, w, car } = silentThen([[3300, pose(200, 1)]]);
  assert.equal(car.lap, 1);
  G.raceT = 420;   // past the 2 s window
  for (let t = 3650, i = 0; i < 6; i++, t += 50) { a.feed(t, w, pose(210 + i, 4), t); net.tick(t); }
  assert.ok(car.lap <= 2, "no multi-lap jump without a crossing, got " + car.lap);
});

test("#7711 row 2: on a host, one guest's clock step clears only that guest's car", () => {
  const G = stubG(3, 0);
  const net = NetPlay.create(G);
  const a = fakeSession(), b = fakeSession();
  const steps = new Map();
  for (const [id, s] of [["a", a], ["b", b]]) s.onClockStep = function (fn) { steps.set(id, fn); return this; };
  assert.equal(net.start({ role: "host", session: a,
    sessions: [{ id: "a", session: a, kind: "driver" }, { id: "b", session: b, kind: "driver" }],
    peers: [{ id: "a", kind: "driver" }, { id: "b", kind: "driver" }] }).ok, true);
  const [ra, rb] = net.status().remotes;
  a.feed(1000, ra.wire, pose(50), 1000);
  b.feed(1000, rb.wire, pose(80), 1000);
  net.tick(1000);
  const buffered = (wire) => net.status().remotes.find((r) => r.wire === wire).buffered;
  assert.ok(buffered(ra.wire) > 0 && buffered(rb.wire) > 0, "precondition: both cars buffered");
  steps.get("a")();
  assert.equal(buffered(ra.wire), 0, "the stepping guest's poses carry the old offset");
  assert.ok(buffered(rb.wire) > 0, "the other guest's car keeps interpolating");
  net.stop();
});

test("#7711 row 1: setOnStop arms the local-stop hook while NetPlay is inactive", () => {
  const net = NetPlay.create(stubG(3, 0));
  let ran = 0;
  net.setOnStop(() => { ran++; });
  net.stop("remote");
  assert.equal(ran, 0, "a drop is not the end of the race");
  net.stop("local");
  net.stop("local");
  assert.equal(ran, 1, "the hook runs once, on the local stop");
});

// #10162 m1: EVERY tick-clock stamp rebases on a backwards step, not just the
// last-sent trio. A stamp left in the future kept `now - stamp` negative.
test("#10162 m1: a backwards tick clock leaves no stuck timer (stale, ARMED re-send, start hold)", () => {
  const { net, a } = hostWith2();
  const w = net.status().remotes[0].wire;
  a.feed(100_000, w, pose(100), 100_000);
  net.tick(100_000);
  assert.deepEqual(net.status().stale, [], "precondition: the rival was heard");
  for (let t = 1_000; t <= 4_000; t += 100) net.tick(t);
  assert.ok(net.status().stale.includes(w), "a silent rival still goes stale after the clock steps back");
  net.stop();

  const Gg = stubG(3, 1), ng = NetPlay.create(Gg), s = fakeSession();
  assert.equal(ng.start({ role: "guest", session: s }).ok, true);
  s.deliver("model", { ...s.sent.find((m) => m.type === "model").data, ack: true });   // the host is up: the start hold runs (#16385 m2)
  ng.tick(100_000);
  assert.equal(ng.awaitingStart(), true, "precondition: the guest holds its lights");
  const armed = () => s.sent.filter((m) => m.type === "armed").length;
  const before = armed();
  for (let t = 1_000; t <= 3_500; t += 50) ng.tick(t);
  assert.ok(armed() > before, "ARMED is re-sent after the step, got " + (armed() - before));
  for (let t = 3_500; t <= 120_000; t += 1_000) ng.tick(t);
  assert.equal(ng.awaitingStart(), false, "the start hold runs out on the stepped clock");
  assert.equal(ng.awaitingResult(120_000), true, "precondition: the results wait starts");
  ng.tick(10_000);
  assert.equal(ng.awaitingResult(14_000), false, "the results wait runs out on the stepped clock");
  ng.stop();
});

test("#10162 m2: a second race on the same car starts with clear gap fields", () => {
  const { G, net, car } = silentThen([[3300, pose(200, 1)]]);
  assert.ok(car._nGapLaps > 0, "precondition: the first race left a resync allowance, got " + car._nGapLaps);
  net.stop();
  const s1 = fakeSession(), s2 = fakeSession();
  assert.equal(net.start({ role: "host", session: s1,
    sessions: [{ id: "a", session: s1, kind: "driver" }, { id: "b", session: s2, kind: "driver" }],
    peers: [{ id: "a", kind: "driver" }, { id: "b", kind: "driver" }] }).ok, true);
  assert.equal(car._nGapLaps, 0, "gap laps cleared");
  assert.equal(car._nGapUntil, null, "gap window cleared");
  net.stop();
});

test("#10162 m3: two NetPlay instances keep separate lap targets", () => {
  const { G, net, a } = hostWith2();
  G.lapsTarget = 2; G.raceT = 300;
  const other = stubG(3, 0); other.lapsTarget = 50;
  NetPlay.create(other);   // a second instance must not re-point the first's target
  const w = net.status().remotes[0].wire, car = G.cars[w];
  car.lap = 3;
  a.deliver("lap", { time: 90, fin: 300, code: car.code, driverId: car.driverId });
  assert.equal(car.finished, true, "finish lap is THIS instance's lapsTarget + 1 (3), not the other's (51)");
  assert.equal(car._nFinLap ?? null, null);
  net.stop();
});

// #10206 m7: netGreen (game.js's shared-green anchor, made from netStart.at as the
// race goes green) is on the same tick clock, so a backwards step moves it too.
// The real G.netNow setter runs against a real NetPlay tick.
test("#11010 G334: host reportLap stamps epoch so guest aiRemotes adopt the lap", () => {
  const Gh = stubG(4, 0), Gg = stubG(4, 1);
  Gh.lapsTarget = Gg.lapsTarget = 5;
  const nh = NetPlay.create(Gh), ng = NetPlay.create(Gg);
  const [ha, ga] = NetTransport.loopback({ latencyMs: 0 });
  const hs = NetSession.create({ transport: ha, role: "host" });
  const gs = NetSession.create({ transport: ga, role: "guest" });
  assert.equal(nh.start({
    role: "host", session: hs,
    sessions: [{ id: "g1", session: hs, kind: "driver" }],
    peers: [{ id: "g1", kind: "driver" }],
  }).ok, true);
  assert.equal(ng.start({ role: "guest", session: gs, peers: [{ id: "host" }] }).ok, true);
  assert.ok(ng.status().hostAi >= 1, "precondition: the guest mirrors the host's AI");
  const ai = Gh.cars[2];
  assert.ok(nh.reportLap({ lap: 2, time: 88.5, code: ai.code, driverId: ai.driverId }));
  let t = 1000;
  for (let i = 0; i < 12; i++) { t += 25; hs.pump(t); gs.pump(t); ng.tick(t); }
  assert.equal(Gg.cars[2].lastLap, 88.5, "the stamped LAP reaches aiRemotes without the guest supplying epoch");
  nh.stop(); ng.stop();
});

test("#10206 m7: a backwards tick-clock step moves netGreen.base with netStart.at", () => {
  const body = gameSource().match(/set netNow\(v\) (\{.*?netNow = v; \})/);
  assert.ok(body, "game.js's G.netNow setter");
  const scope = { netGreen: null, netNow: null };
  const setNow = (0, eval)("(function (s, v) { with (s) " + body[1] + " })");   // sloppy: `with` binds the scope
  const G = stubG(3, 0); G.lapsTarget = 5;
  Object.defineProperty(G, "netNow", { get: () => scope.netNow, set: (v) => setNow(scope, v), configurable: true });
  const net = NetPlay.create(G), a = fakeSession(), b = fakeSession();
  assert.equal(net.start({ role: "host", session: a,
    sessions: [{ id: "a", session: a, kind: "driver" }, { id: "b", session: b, kind: "driver" }],
    peers: [{ id: "a", kind: "driver" }, { id: "b", kind: "driver" }] }).ok, true);
  net.tick(100_000);
  G.netStart = { at: 104_000, hold: 0, now: () => scope.netNow };
  scope.netGreen = { base: 104_000, now: () => scope.netNow };   // green at 104 s, raceT 0
  net.tick(110_000);
  const wallBefore = (scope.netGreen.now() - scope.netGreen.base) / 1000;
  assert.equal(wallBefore, 6, "precondition: 6 s since green");
  net.tick(10_000);   // the tick clock steps back 100 s
  assert.equal(G.netStart.at, 4_000, "NetPlay rebased netStart.at by the step");
  assert.equal(scope.netGreen.base, 4_000, "netGreen.base moved by the same step");
  assert.equal((scope.netGreen.now() - scope.netGreen.base) / 1000, 6, "the race clock lost no time");
  net.tick(11_000);
  assert.equal(scope.netGreen.base, 4_000, "a forward tick leaves the base alone");
  net.stop();
  assert.equal(scope.netNow, null, "precondition: stop nulls the session clock");
  assert.equal(scope.netGreen.base, 4_000, "a stop's null write is not a backwards step");
});

// #14965 R1/R2: the REAL frame loop (game-vm: tickBody, the 5-step cap, update()) under a shared green, one pumped
// frame at a time. `now` is the frame stamp, as netPlay.tick publishes it.
async function sharedGreenRace(run) {
  const { createRequire } = await import("node:module");
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza" });
  const { G } = g, active = G.netPlay.active, tick = G.netPlay.tick;
  try {
    await G.startRace();
    g.apex.headless(true);
    let now = 100000;
    G.netPlay.active = () => true;
    G.netPlay.tick = () => {};
    g.pumpFrame(now);   // seeds tickBody's lastFrame
    const at = now + 1000;
    G.netStart = { at, hold: 0.2, now: () => now };
    const frame = (ms) => { now += ms; g.pumpFrame(now); };
    const wall = () => (now - at) / 1000;
    const toGreen = (ms) => { for (let i = 0; i < 400 && G.state === "count"; i++) frame(ms); assert.equal(G.state, "race", "the shared green came"); };
    await run({ G, frame, wall, toGreen });
  } finally { G.netPlay.active = active; G.netPlay.tick = tick; g.close(); }
}
const STEP_S = 1 / 60;
const onClock = (G, wall, why) => {
  if (!(G.raceT > 0)) return;   // no step since the green
  const ahead = G.raceT - wall();
  assert.ok(ahead < 1e-6, `${why}: raceT ${(ahead * 1000).toFixed(1)} ms ahead of the shared clock`);
  assert.ok(ahead > -STEP_S - 1e-6, `${why}: raceT ${(-ahead * 1000).toFixed(1)} ms behind, more than the unspent step`);
};

for (const hz of [60, 30, 144, 20]) test(`#14965 R1: at ${hz} Hz the online race clock never runs ahead of the shared clock`, async () => {
  await sharedGreenRace(async ({ G, frame, wall, toGreen }) => {
    toGreen(1000 / hz);
    for (let i = 0; i < hz * 2; i++) { frame(1000 / hz); onClock(G, wall, `frame ${i}`); }
  });
});

test("#14965 R1: a hitch, at the green or in the race, leaves the online race clock on the shared clock", async () => {
  await sharedGreenRace(async ({ G, frame, wall, toGreen }) => {
    toGreen(1000 / 60 * 4.5);
    onClock(G, wall, "a multi-step green");
    for (let i = 0; i < 30; i++) frame(1000 / 60);
    for (const ms of [70, 100, 400, 5000]) {
      frame(ms); onClock(G, wall, `the ${ms} ms frame`);
      for (let i = 0; i < 20; i++) { frame(1000 / 60); onClock(G, wall, `after ${ms} ms`); }
    }
  });
});

test("#14965 R2: an online lap clock keeps the time the step cap and a hidden tab drop; solo it still counts steps", async () => {
  await sharedGreenRace(async ({ G, frame, wall, toGreen }) => {
    toGreen(1000 / 60);
    for (let i = 0; i < 30; i++) frame(1000 / 60);
    const lap = G.cars.map((c) => c.lapTime), t0 = G.raceT, w0 = wall();
    frame(5000);
    for (let i = 0; i < 30; i++) frame(1000 / 60);
    assert.ok(Math.abs(wall() - w0 - 5.5) < 1e-6, "precondition: 5.5 s of wall time");
    G.cars.forEach((c, i) => assert.ok(Math.abs((c.lapTime - lap[i]) - (G.raceT - t0)) < 1e-6,
      `car ${i}: lap +${(c.lapTime - lap[i]).toFixed(3)} s, race clock +${(G.raceT - t0).toFixed(3)} s`));
    const done = G.cars.find((c) => c !== G.player), kept = done.lapTime;
    done.finished = true;
    frame(5000);
    assert.equal(done.lapTime, kept, "a finished car's lap clock is stopped: lost time is not added");
    // The rival left: solo again, so a hitch costs the lap only its simulated steps.
    G.netPlay.active = () => false;
    const s0 = G.player.lapTime;
    frame(5000);
    assert.ok(Math.abs(G.player.lapTime - s0 - 5 * STEP_S) < 1e-9, "solo: five capped steps, no wall time");
  });
});

// #16043 N3: a finish taken during a 5-25 s dropout. Last heard at race time 300, 90 m short of the last line; the
// owner crosses at 301.5; its link is back at 312. The host filed 312.05.
function finishInDropout(first, fin = 301.5) {
  const { G, net, a, b } = hostWith2();
  const w = net.status().remotes[0].wire, car = G.cars[w];
  car.lap = 5; G.raceT = 260;
  a.feed(500, w, pose(2500, 5), 500);     // seen mid-lap, so the host counts the crossing
  net.tick(500); net.tick(600);
  G.raceT = 300;
  a.feed(1000, w, pose(4910, 5), 1000);
  net.tick(1000); net.tick(1100);
  net.tick(3300);
  assert.equal(car.human, false, "precondition: the silent rival is the local AI's");
  car.s = 1500; car.lap = 6;            // the local AI's own drive across the line is no evidence
  const lap = () => a.deliver("lap", { lap: 6, time: null, best: null, code: car.code, driverId: car.driverId, fin });
  const drive = (t0) => { for (let i = 0; i < 5; i++) { const t = t0 + i * 50; a.feed(t, w, pose(600 + i, 6), t); net.tick(t); } };
  G.raceT = 312;
  if (first === "lap") { lap(); assert.equal(!!car.finished, false, "no finish before the pose is past the line"); drive(13000); }
  else { drive(13000); assert.equal(car.finishT, 312, "precondition: the pose alone can only say now"); lap(); }
  return { G, net, a, b, w, car, lap, drive };
}

test("#16043 N3: a finish taken in a 12 s dropout keeps the owner's time, whichever message is first back", () => {
  for (const first of ["lap", "pose"]) {
    const { net, b, car } = finishInDropout(first);
    assert.equal(car.finished, true, first);
    assert.equal(car.finishT, 301.5, first + " first: the owner's own crossing");
    assert.equal(b.sent.filter((m) => m.type === "lap").at(-1).data.fin, 301.5, "and the other guests are told the same");
    net.stop();
  }
});

test("#16043 N3: a dropout is no licence: an impossible, future or too late claim is still refused", () => {
  for (const [why, fin] of [["90 m in 0.2 s", 300.2], ["before it was last heard", 250], ["after now", 340]]) {
    const { net, car } = finishInDropout("lap", fin);
    assert.equal(car.finishT, 312, why);
    net.stop();
  }
  // And the window closes.
  const { G, net, car, w, a } = finishInDropout("pose", 250);
  G.raceT = 340;   // past 312 + 12 + 5
  a.feed(13300, w, pose(700, 6), 13300); net.tick(13300);
  const late = { lap: 6, time: null, best: null, code: car.code, driverId: car.driverId, fin: 301.5 };
  a.deliver("lap", late);
  assert.equal(car.finishT, 312, "a claim long after the reconnect");
  net.stop();
});

test("#16043 N3: a guest cut off from the host keeps the host's finish time too", () => {
  const G = stubG(3, 1); G.lapsTarget = 5;
  const net = NetPlay.create(G), s = fakeSession();
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  const w = net.status().remotes[0].wire, car = G.cars[w];
  G.raceT = 300;
  s.feed(1000, w, pose(4910, 5), 1000);
  net.tick(1000); net.tick(1100); net.tick(3300);
  G.raceT = 312;
  s.deliver("lap", { lap: 6, time: null, best: null, code: car.code, driverId: car.driverId, fin: 301.5 });
  for (let t = 13000; t < 13250; t += 50) { s.feed(t, w, pose(600, 6), t); net.tick(t); }
  assert.equal(car.finishT, 301.5);
  net.stop();
});
