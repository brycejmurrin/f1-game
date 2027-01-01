/* Three-player friend race: the second guest must hear every host relay.
 * One host, two fake guests. Check behaviour on guest B, not source text.
 * Run: node --test tests/unit/net-third-player.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { netStubG } from "../helpers/fake-g.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

seedLogGlobal();
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
globalThis.M4 = eval(src("js/core/mat4.js") + ";M4");
globalThis.NetBytes = eval(src("js/net/bytes.js") + ";NetBytes");
globalThis.NetInterp = eval(src("js/net/interp.js") + ";NetInterp");
globalThis.NetSnapshot = eval(src("js/net/snapshot.js") + ";NetSnapshot");
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");
globalThis.NetSpectate = eval(src("js/net/spectate.js") + ";NetSpectate");
globalThis.NetSession = eval(src("js/net/session.js") + ";NetSession");
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");
const NetPlay = eval(src("js/net/netplay.js") + ";NetPlay");
const EV = NetPlay.EV;
globalThis.Tracks = { sample: (_t, _s, o) => { o.t = [0, 0, 1]; return o; } };

function fakeSession() {
  const handlers = new Map(), closeHandlers = [], sent = [];
  let snap = null;
  return {
    sent,
    clearHandlers() { handlers.clear(); closeHandlers.length = 0; snap = null; return this; },
    onSnapshot(fn) { snap = fn; return this; },
    onClose(fn) { closeHandlers.push(fn); return this; },
    onEvent(type, fn) { if (!handlers.has(type)) handlers.set(type, []); handlers.get(type).push(fn); return this; },
    sendEvent(t, d) { sent.push({ t, d }); return true; },
    sendState() { return true; },
    pump() { return true; },
    alive: () => true, lagMs: () => 0, rtt: () => 0, synced: () => true,
    peerToLocal: (t) => t, localToPeer: (t) => t, stats: () => ({}),
    close() { const fns = closeHandlers.slice(); handlers.clear(); closeHandlers.length = 0; for (const fn of fns) fn("local"); return true; },
    deliver(type, data) { for (const fn of handlers.get(type) || []) fn(data); },
    disconnect(why) { const fns = closeHandlers.slice(); handlers.clear(); closeHandlers.length = 0; for (const fn of fns) fn(why || "transport"); },
    feed(tick, wire, car, at = tick) {
      if (snap) snap(NetSnapshot.decodeSnapshot(NetSnapshot.encodeSnapshot(tick, [{ id: wire, car }])), at);
    },
  };
}

function stubG(n, rec, local = 0) {
  const G = netStubG(n, local, {
    lapsTarget: 5, raceT: 20,
    track: { total: 5000, n: 500, def: { id: "monza" } },
    announce: (m) => { rec.announce.push(m); },
    applyCaution: (d) => { rec.caution.push(d); },
    retireCar: (c, why) => { c.retired = true; c.dnf = why; },
    swapGridSlots: (a, b) => {
      rec.swaps.push([a.idx, b.idx]);
      for (const k of ["s", "x", "xVis", "gridPos", "prog", "lap"]) {
        const t = a[k]; a[k] = b[k]; b[k] = t;
      }
    },
    gridPreOrdered: rec.preOrdered === true,
  });
  for (let i = 0; i < G.cars.length; i++) {
    G.cars[i].gridPos = n - i;
    G.cars[i].xVis = 0;
  }
  return G;
}

function hostWith2(opts = {}) {
  const rec = { announce: [], caution: [], swaps: [], preOrdered: !!opts.preOrdered };
  const G = stubG(3, rec);
  const net = NetPlay.create(G);
  const a = fakeSession(), b = fakeSession();
  const peers = opts.peers || [
    { id: "a", mods: { tag: "A" } },
    { id: "b", mods: { tag: "B" } },
  ];
  const r = net.start({
    role: "host", session: a,
    sessions: [{ id: "a", session: a }, { id: "b", session: b }],
    peers,
  });
  assert.equal(r.ok, true, r.error || "host start");
  return { G, net, a, b, rec };
}

function sentOf(s, t) { return s.sent.filter((m) => m.t === t); }

test("host CAUTION reaches the second guest, not only the first session", () => {
  const { net, a, b } = hostWith2();
  const data = { level: 1, sector: 2, frac: 0.4, cause: "debris", total: 3, sectors: [2], sinceT: 1, phase: "hold" };
  assert.equal(net.reportCaution(data), true);
  assert.equal(sentOf(a, EV.CAUTION).length, 1);
  assert.equal(sentOf(b, EV.CAUTION).length, 1, "the second guest must hear the safety car");
  assert.equal(sentOf(b, EV.CAUTION)[0].d.sector, 2);
  net.stop();
});

test("guest A's retirement LAP is relayed to guest B with the retired reason", () => {
  const { G, net, a, b } = hostWith2();
  const carA = G.cars[net.status().remotes.find((r) => r.driverId === "drv1").wire] || G.cars[1];
  a.deliver(EV.LAP, { lap: 2, time: null, best: null, driverId: carA.driverId, code: carA.code, retired: "engine", invalid: true });
  const relay = sentOf(b, EV.LAP);
  assert.equal(relay.length, 1, "guest B hears A's lap");
  assert.equal(relay[0].d.retired, "engine");
  assert.equal(sentOf(a, EV.LAP).length, 0, "never echo to the sender");
  net.stop();
});

test("guest A's time penalty is relayed to guest B with its reason (#16372 n2)", () => {
  const { G, net, a, b } = hostWith2();
  const carA = G.cars[net.status().remotes.find((r) => r.driverId === "drv1").wire] || G.cars[1];
  a.deliver(EV.LAP, { lap: 2, time: null, best: null, driverId: carA.driverId, code: carA.code, invalid: true, pen: 5, pw: "track limits" });
  const relay = sentOf(b, EV.LAP);
  assert.equal(relay.length, 1);
  assert.equal(relay[0].d.pen, 5);
  assert.equal(relay[0].d.pw, "track limits");
  net.stop();
});

test("guest A's STRATEGY is relayed to guest B with the tyre log when the owner sent one", () => {
  const { G, net, a, b } = hostWith2();
  const model = a.sent.find((m) => m.t === EV.MODEL).d;
  a.deliver(EV.MODEL, { ...model, epoch: "peer-a" });
  b.deliver(EV.MODEL, { ...model, epoch: "peer-b" });
  const seat = net.status().remotes[0];
  const data = { ...NetPlay._test.strategyState({ tyreWear: 0.7, pitState: "box", tyreLog: [{ lap: 1, code: "M" }] }, seat.wire, "monza"), epoch: model.epoch };
  a.deliver(EV.STRATEGY, data);
  const relay = sentOf(b, EV.STRATEGY);
  assert.ok(relay.length >= 1, "guest B hears A's strategy");
  const last = relay.at(-1).d;
  assert.ok(Array.isArray(last.tyreLog), "a full owner payload keeps the tyre log on the relay");
  net.stop();
});

test("a rival that leaves is named by car wire on LEFT, including a late ARMED re-send", () => {
  const { net, a, b } = hostWith2();
  const wireB = net.status().remotes.find((r) => r.driverId === "drv2")?.wire
    ?? net.status().remotes[1].wire;
  b.disconnect("transport");
  const live = sentOf(a, EV.LEFT);
  assert.equal(live.length, 1);
  assert.equal(live[0].d.wire, wireB, "LEFT names the car, not the session id");
  a.deliver(EV.ARMED, {});
  const again = sentOf(a, EV.LEFT);
  assert.equal(again.length, 2, "a guest that arms late is told again");
  assert.equal(again[1].d.wire, wireB);
  net.stop();
});

test("guest B treats a LEFT rival as host AI, not a frozen human", () => {
  const rec = { announce: [], caution: [], swaps: [] };
  const G = stubG(3, rec);
  G.cars[0].local = true; G.cars[0].human = true;
  const net = NetPlay.create(G);
  const s = fakeSession();
  assert.equal(net.start({
    role: "guest", session: s,
    peers: [{ id: 1 }, { id: 2 }],
  }).ok, true);
  const leaver = G.cars.find((c) => c.human && !c.local && c.driverId === "drv2") || G.cars[2];
  assert.equal(leaver.human, true);
  const wire = G.wireId(leaver);
  s.feed(1000, wire, { s: 10, x: 0, head: 0, speed: 50, gear: 4, lap: 1 }, 1000);
  net.tick(1100);
  assert.equal(leaver.human, true, "while connected the rival stays a human");
  s.deliver(EV.LEFT, { wire, why: "bye" });
  assert.equal(leaver.human, false, "the host now drives that car");
  net.tick(3200);
  s.feed(3300, wire, { s: 40, x: 0, head: 0, speed: 50, gear: 4, lap: 1 }, 3300);
  net.tick(3400);
  assert.equal(leaver.human, false, "a later host pose must not turn the leaver back into a human");
  net.stop();
});

test("three humans are all laid onto the pace grid, sorted by wire id", () => {
  const rec = { announce: [], caution: [], swaps: [], preOrdered: false };
  const G = stubG(3, rec, 2);
  const net = NetPlay.create(G);
  const a = fakeSession(), b = fakeSession();
  assert.equal(net.start({
    role: "host", session: a,
    sessions: [{ id: "a", session: a }, { id: "b", session: b }],
    peers: [{ id: "a" }, { id: "b" }],
  }).ok, true);
  const humans = G.cars.filter((c) => c.human);
  assert.equal(humans.length, 3, "host plus two guests");
  const positions = humans.map((c) => c.gridPos).sort((x, y) => x - y);
  assert.equal(positions[1] - positions[0], 1, "human block is consecutive");
  assert.equal(positions[2] - positions[1], 1, "the second guest is in the human block");
  const byWire = humans.slice().sort((a, b) => G.wireId(a) - G.wireId(b));
  const slots = byWire.map((c) => c.gridPos);
  assert.deepEqual(slots, slots.slice().sort((a, b) => a - b), "wire order matches slot order");
  assert.ok(rec.swaps.length > 0, "separateGrid moved cars");
  net.stop();
});

test("each guest keeps its own mods, not the first peer's", () => {
  const { G, net } = hostWith2();
  const remotes = G.cars.filter((c) => c.human && !c.local);
  const tags = remotes.map((c) => c.mods && c.mods.tag).sort();
  assert.deepEqual(tags, ["A", "B"]);
  net.stop();
});

test("a guest that leaves mid-arming is dropped from armedPeers so START waits for who remains", () => {
  const { G, net, a, b } = hostWith2();
  G.netNow = 1000;
  assert.equal(net.hostStart(), true);
  a.deliver(EV.ARMED, {});
  assert.equal(G.netStart, null, "guest B has not armed");
  a.disconnect("transport");
  assert.equal(G.netStart, null, "A leaving must not count as B armed");
  b.deliver(EV.ARMED, {});
  assert.ok(G.netStart, "the remaining guest's ARMED names the moment");
  net.stop();
});

test("a short gap does not open a silence window for a stale finish stamp", () => {
  const rec = { announce: [], caution: [], swaps: [] };
  const G = stubG(3, rec);
  G.lapsTarget = 5;
  G.player.finished = true;
  const net = NetPlay.create(G);
  const a = fakeSession(), b = fakeSession();
  assert.equal(net.start({
    role: "host", session: a,
    sessions: [{ id: "a", session: a }, { id: "b", session: b }],
    peers: [{ id: "a" }, { id: "b" }],
  }).ok, true);
  const seat = net.status().remotes[0];
  const car = seat.car || G.cars.find((c) => c.human && !c.local);
  car.lap = 5; car.s = 100;
  G.raceT = 10;
  a.feed(1000, seat.wire, { s: 100, x: 0, head: 0, speed: 50, gear: 4, lap: 5 }, 1000);
  net.tick(1100);
  a.feed(2000, seat.wire, { s: 3000, x: 0, head: 0, speed: 50, gear: 4, lap: 5 }, 2000);
  net.tick(2100);
  G.raceT = 40;
  a.feed(3000, seat.wire, { s: 10, x: 0, head: 0, speed: 50, gear: 4, lap: 6 }, 3000);
  net.tick(3100);
  assert.equal(car.lap, 6, "the host posed the finishing crossing");
  G.raceT = 41;
  a.deliver(EV.LAP, { lap: 6, time: 80, best: 80, driverId: car.driverId, code: car.code, fin: 14 });
  assert.equal(!!car.finished, false, "a 7 s-old finish after a 1 s gap is refused");
  net.stop();
});

test("a finish stamp after a long dropout is kept for the full silence window", () => {
  const rec = { announce: [], caution: [], swaps: [] };
  const G = stubG(3, rec);
  G.lapsTarget = 5;
  G.player.finished = true;
  const net = NetPlay.create(G);
  const a = fakeSession(), b = fakeSession();
  assert.equal(net.start({
    role: "host", session: a,
    sessions: [{ id: "a", session: a }, { id: "b", session: b }],
    peers: [{ id: "a" }, { id: "b" }],
  }).ok, true);
  const seat = net.status().remotes[0];
  const car = seat.car || G.cars.find((c) => c.human && !c.local);
  car.lap = 5; car.s = 100;
  G.raceT = 10;
  a.feed(1000, seat.wire, { s: 100, x: 0, head: 0, speed: 50, gear: 4, lap: 5 }, 1000);
  net.tick(1100);
  a.feed(2000, seat.wire, { s: 3000, x: 0, head: 0, speed: 50, gear: 4, lap: 5 }, 2000);
  net.tick(2100);
  G.raceT = 40;
  a.feed(3000, seat.wire, { s: 10, x: 0, head: 0, speed: 50, gear: 4, lap: 6 }, 3000);
  net.tick(3100);
  assert.equal(car.lap, 6, "the host posed the finishing crossing");
  G.raceT = 48;
  a.feed(4000, seat.wire, { s: 20, x: 0, head: 0, speed: 50, gear: 4, lap: 6 }, 4000);
  net.tick(4100);
  for (let t = 49; t <= 55; t++) {
    G.raceT = t;
    a.feed(4000 + (t - 48) * 1000, seat.wire, { s: 20 + t, x: 0, head: 0, speed: 50, gear: 4, lap: 6 }, 4000 + (t - 48) * 1000);
    net.tick(4100 + (t - 48) * 1000);
  }
  a.deliver(EV.LAP, { lap: 6, time: 80, best: 80, driverId: car.driverId, code: car.code, fin: 42 });
  assert.equal(car.finished, true, "the late finish still lands inside gap + slack");
  assert.equal(car.finishT, 42, "the silence path keeps the owner finish stamp");
  net.stop();
});

test("a second NetPlay.start clears the previous race's RESULT wait and left wires", () => {
  const rec = { announce: [], caution: [], swaps: [] };
  const G = stubG(3, rec);
  const net = NetPlay.create(G);
  const a = fakeSession(), b = fakeSession();
  assert.equal(net.start({
    role: "guest", session: a,
    peers: [{ id: 1 }, { id: 2 }],
  }).ok, true);
  assert.equal(net.awaitingResult(1000), true, "race 1 starts the RESULT wait clock");
  a.deliver(EV.RESULT, [
    { d: "drv0", t: 10, p: 0 }, { d: "drv1", t: 11, p: 0 }, { d: "drv2", t: 12, p: 0 },
  ]);
  assert.ok(net.peerResult(), "race 1 stored the host sheet");
  assert.equal(net.awaitingResult(1000), false);
  net.stop("bye");
  const c = fakeSession();
  assert.equal(net.start({ role: "guest", session: c, peers: [{ id: 1 }] }).ok, true);
  assert.equal(net.peerResult(), null, "race 2 starts with no leftover RESULT");
  assert.equal(net.awaitingResult(5000), true, "the wait clock starts fresh");
  assert.equal(net.awaitingResult(5100), true);
  net.stop();
});

// Real three-lobby rooms: lobby.js mods, READY leave, and quali abort.
async function pairThree(opts = {}) {
  const host = await createGame({ track: "monza", carMeshes: false });
  const g1 = await createGame({ track: "monza", carMeshes: false });
  const g2 = await createGame({ track: "monza", carMeshes: false });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pump = async (pred, what, turns = 800) => {
    for (let i = 0; i < turns && !pred(); i++) {
      await sleep(25);
      host.flushTimers(true); g1.flushTimers(true); g2.flushTimers(true);
    }
    assert.ok(pred(), what);
  };
  for (const g of [host, g1, g2]) { g.apex.headless(true); g.G.quitToMenu(); }
  if (opts.laps) host.G.raceLaps = opts.laps;
  if (opts.quali) { host.G.raceQuali = true; host.G.raceGrid = "quali"; }
  host.G.teamIdx = 0;
  g1.G.teamIdx = 1;
  g2.G.teamIdx = Math.min(2, (g2.sandbox.Teams.LIST.length || 1) - 1);
  void opts.parts;
  const H = host.G.netLobby, J1 = g1.G.netLobby, J2 = g2.G.netLobby;
  const pairs = [];
  H.setTransportFactory(() => {
    const pair = host.sandbox.NetTransport.loopback({ latencyMs: 0 });
    pairs.push(pair);
    return pair[0];
  });
  H.open(); await H.host(); H.watchForOpen();
  J1.setTransportFactory(() => pairs[0][1]);
  J1.open(); assert.equal((await J1.join()).ok, true); J1.watchForOpen();
  await pump(() => H.status().guests === 1 && J1.status().connected && J1.roomState().peer, "guest 1 joined");
  assert.equal((await H.inviteAnother()).ok, true);
  await H.host(); H.watchForOpen();
  J2.setTransportFactory(() => pairs[1][1]);
  J2.open(); assert.equal((await J2.join()).ok, true); J2.watchForOpen();
  await pump(() => H.status().guests === 2 && J2.status().connected && J2.roomState().peer, "guest 2 joined");
  await pump(() => g1.G.raceLaps === host.G.raceLaps && g2.G.raceLaps === host.G.raceLaps, "both guests took SETTINGS");
  for (const L of [H, J1, J2]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
  return { host, g1, g2, H, J1, J2, pump, sleep, close() { H.cancel(); J1.cancel(); J2.cancel(); host.close(); g1.close(); g2.close(); } };
}

test("each guest's HELLO parts reach that guest's car, not the first peer's", async () => {
  const room = await pairThree({ laps: 3, parts: true });
  try {
    const { host, g1, g2, H, J1, J2, pump } = room;
    J1.setReady(true); J2.setReady(true); H.setReady(true);
    await pump(() => H.roomState().peerReady, "both guests ready");
    assert.equal(H.startFromRoom(), true);
    await pump(() => host.G.state === "count" && g1.G.state === "count" && g2.G.state === "count", "three countdowns", 2400);
    const remotes = host.G.cars.filter((c) => c.human && !c.local);
    assert.equal(remotes.length, 2);
    const teams = remotes.map((c) => c.team && c.team.id).sort();
    assert.equal(new Set(teams).size, 2, "the two guests kept different teams");
    assert.ok(remotes[0].mods && remotes[1].mods, "each guest's HELLO carried a parts setup");
    assert.notEqual(JSON.stringify(remotes[0].mods), JSON.stringify(remotes[1].mods), "the two guests kept different setups");
  } finally { room.close(); }
});

test("a guest who leaves unreadied is dropped from READY so the remaining ready guest can start", async () => {
  const room = await pairThree({ laps: 3 });
  try {
    const { g2, H, J1, J2, pump } = room;
    J1.setReady(true); J2.setReady(true);
    await pump(() => H.roomState().peers.length === 2, "both profiles arrived");
    await pump(() => g2.G.netLobby.roomState().peers.length === 2, "guest 2 sees both rivals");
    J1.cancel();
    await pump(() => H.status().guests === 1, "guest 1 left the host");
    await pump(() => g2.G.netLobby.roomState().peers.length === 1, "guest 2 dropped the leaver");
    const count = g2.sandbox.document.getElementById("vs-player-count");
    assert.equal(count && count.textContent, "2/4", "guest 2's room is itself plus the host, not the departed ready guest");
  } finally { room.close(); }
});

test("when one guest leaves qualifying the other guest hears that time as none", async () => {
  const room = await pairThree({ laps: 3, quali: true });
  try {
    const { host, g1, g2, H, J1, J2, pump } = room;
    J1.setReady(true); J2.setReady(true); H.setReady(true);
    await pump(() => H.roomState().peerReady, "ready for quali");
    void g1;
    assert.equal(H.startFromRoom(), true);
    const leaverTeam = g1.sandbox.Teams.LIST[g1.G.teamIdx] || g1.sandbox.Teams.LIST[0];
    const leaverId = leaverTeam.id + ":" + (g1.G.driverIdx || 0);
    await pump(() => H.qualifying() && J1.qualifying() && J2.qualifying(), "friend qualifying opened", 2400);
    g1.sandbox.document.getElementById("q-sim").onclick();
    g2.sandbox.document.getElementById("q-sim").onclick();
    host.sandbox.document.getElementById("q-sim").onclick();
    assert.equal(J1.abortQuali(), true);
    let lastDriven = null;
    for (let i = 0; i < 800; i++) {
      lastDriven = g2.made.QualiNet.driven(0);
      if (lastDriven && typeof lastDriven.get === "function" && lastDriven.get(leaverId) === Infinity) break;
      await room.sleep(25);
      host.flushTimers(true); g1.flushTimers(true); g2.flushTimers(true);
    }
    assert.equal(!!(lastDriven && typeof lastDriven.get === "function" && lastDriven.get(leaverId) === Infinity), true,
      "guest 2 heard the leaver as no time");
    const driven = g2.made.QualiNet.driven(0);
    assert.equal(driven.get(leaverId), Infinity);
    const rows = g2.apex.qualiSim(driven);
    assert.equal(!!(rows && rows.some((r) => r.driverId === leaverId && r.noTime)), true);
  } finally { room.close(); }
});
