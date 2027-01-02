/* net-authority.test.mjs — WHO IS ALLOWED TO DECLARE WHAT, over a fake wire.
 *
 * js/net/netplay.js states its authority model in one place, as two predicates:
 *
 *     function ownsRaceControl()    { return !active || role === "host"; }
 *     function ownsClassification() { return !active || role === "host"; }
 *
 * The SEND sides have always consulted it — nameTheMoment() and reportCaution()
 * both refuse outright unless this side is the host. The RECEIVE side did not,
 * and that asymmetry is not covered by the star topology. The star protects the
 * GUESTS, who only ever hear from the host; it leaves the HOST exposed, because
 * a host holds one session per guest and bound these handlers to every one of
 * them. So a guest could set the host's netStart (lights out on the host's
 * screen, at a moment of the guest's choosing), apply a caution to the host's
 * race, or fill the field whose own declaration reads "the host's
 * classification, if sent".
 *
 * This is the EVENT-channel twin of a bug the same file already fixed on the
 * STATE channel and documented at length in onState(): "Routing on entry.id
 * alone let a guest pose any car on the grid — including another player's."
 * Same shape, same file, other channel — which is the reason these tests exist
 * as behaviour rather than as a note.
 *
 * The harness drives NetPlay with a stub G and a hand-rolled session, so the
 * whole thing runs in `node --test` in milliseconds. That matters: authority is
 * exactly the kind of property worth being able to test cheaply and often, and
 * before this file the only way to reach netplay.js at all was a browser spec.
 *
 * Run: node --test tests/unit/net-authority.test.mjs   (npm run test:net-unit)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { fakeG, netStubG } from "../helpers/fake-g.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameModesGlobal } from "../helpers/game-modes-vm.mjs";

seedLogGlobal();
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
// netplay.js closes over NetSnapshot and NetSession as globals, so they have to
// exist by the time create() runs. Loading the real ones (rather than stubbing)
// keeps the interp buffer honest and costs nothing.
globalThis.M4 = eval(src("js/core/mat4.js") + ";M4");   // shared math island — snapshot.js binds M4 at eval
globalThis.NetInterp = eval(src("js/net/interp.js") + ";NetInterp");
const NetSnapshot = eval(src("js/net/snapshot.js") + ";NetSnapshot");
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");   // NetSession / QualiWire / NetPlay read the wire table
globalThis.NetSpectate = eval(src("js/net/spectate.js") + ";NetSpectate");   // NetPlay reads the spectator policy
const NetSession = eval(src("js/net/session.js") + ";NetSession");
globalThis.NetSnapshot = NetSnapshot;
globalThis.NetSession = NetSession;
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");   // retirements go through CarFields.retire (#7930 m8)
const NetPlay = eval(src("js/net/netplay.js") + ";NetPlay");

test("quali-wire and strategy-wire evaluate before netplay", () => {
  const { LAZY_NET, LAZY_NET_EDGES } = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));
  const play = LAZY_NET.indexOf("js/net/netplay.js");
  for (const file of ["js/net/quali-wire.js", "js/net/strategy-wire.js"]) {
    const i = LAZY_NET.indexOf(file);
    assert.ok(i >= 0 && i < play, file + " loads before netplay.js");
    assert.ok(LAZY_NET_EDGES.some(([a, b]) => a === file && b === "js/net/netplay.js"), file + " is an eval-time edge");
  }
});

// Through a real instance a malformed RESULT is stopped at receipt (NetWire decodes fresh rows, then
// validClassification checks them against the field it arrived for), so these cases pin the whole path.
// netOrder's OWN bijection check guards the field classified NOW: the "moved"/"renamed" cases below.
test("a host RESULT must be a bijection before its timing mutates any guest car", () => {
  const classify = (verdict) => {
    const G = stubG(3), net = netOf(G), s = fakeSession();
    assert.equal(net.start({ role: "guest", session: s }).ok, true);
    const cars = G.cars;
    cars.forEach((c, i) => Object.assign(c, { driverId: "abc"[i], finishT: 10 * (i + 1) }));
    s.deliver("result", verdict);
    return { cars, order: Array.from(net.netOrder(cars.slice()), (c) => c.driverId), G, net };
  };
  for (const verdict of [
    [{ d: "a", t: 111 }, { d: "a", t: 222 }, { d: "b", t: 333 }],
    [{ d: "a", t: 111 }, { d: "b", t: 222 }, { d: "unknown", t: 333 }],
    [{ d: "a", t: 111 }, { d: "b", t: 222 }, { d: "c", t: "bad" }],
  ]) {
    const { cars, order } = classify(verdict);
    assert.deepEqual(order, ["a", "b", "c"]);
    assert.deepEqual(cars.map((c) => c.finishT), [10, 20, 30]);
  }
  const accepted = classify([{ d: "c", t: 31 }, { d: "a", t: 11 }, { d: "b", t: 21 }]);
  assert.deepEqual(accepted.order, ["c", "a", "b"]);
  assert.deepEqual(accepted.cars.map((c) => c.finishT), [11, 21, 31]);
  // The receipt check ran against the field the RESULT arrived for; netOrder re-checks the field it orders.
  const moved = classify([{ d: "c", t: 31 }, { d: "a", t: 11 }, { d: "b", t: 21 }]);
  moved.G.cars = moved.cars.slice(0, 2);
  const two = moved.G.cars.slice();
  assert.equal(moved.net.netOrder(two), two, "a verdict for another field changes nothing");
  const renamed = classify([{ d: "c", t: 31 }, { d: "a", t: 11 }, { d: "b", t: 21 }]);
  renamed.cars.forEach((c, i) => Object.assign(c, { driverId: "abx"[i], finishT: 10 * (i + 1) }));
  assert.deepEqual(Array.from(renamed.net.netOrder(renamed.cars.slice()), (c) => c.driverId), ["a", "b", "x"], "an id outside the field rejects the whole verdict");
  assert.deepEqual(renamed.cars.map((c) => c.finishT), [10, 20, 30]);
});

test("host RESULT preserves authoritative laps and NC status, with optional fields for older payloads", () => {
  const host = started("host"), guest = started("guest");
  for (const { G } of [host, guest]) {
    Object.assign(G.cars[0], { driverId: "winner", lap: 11, classified: true });
    Object.assign(G.cars[1], { driverId: "guest", lap: 10, classified: true });
  }
  const cars = guest.G.cars;
  host.G.cars[1].lap = 8; host.G.cars[1].classified = false;
  host.net.netOrder(host.G.cars);
  let verdict = host.s.sent.find((e) => e.t === "result").d;
  assert.equal(verdict[1].classified, false); assert.equal(verdict[1].lap, 8);
  // The guest's delayed pose had crossed another line and locally qualified.
  guest.s.deliver("result", verdict);
  guest.net.netOrder(cars);
  assert.equal(cars[1].lap, 8); assert.equal(cars[1].classified, false);
  verdict = [{ d: "winner" }, { d: "guest" }];
  guest.s.deliver("result", verdict);
  guest.net.netOrder(cars);
  assert.equal(cars[1].lap, 8); assert.equal(cars[1].classified, false, "absent fields preserve the existing verdict");
  for (const field of [{ classified: "false" }, { lap: -1 }, { lap: 2.5 }, { lap: 256 }]) {
    guest.s.deliver("result", [{ d: "winner", lap: 1, classified: false }, { d: "guest", ...field }]);
    guest.net.netOrder(cars);
    assert.equal(cars[0].lap, 11); assert.equal(cars[0].classified, true, "the entire verdict validates before any mutation");
  }
});

test("an AI car's faster lap reaches the guest with the RESULT, so its own best earns no FASTEST LAP (#14496 C)", () => {
  const field = (role) => {
    const G = stubG(3), net = netOf(G), s = fakeSession();
    assert.equal(net.start({ role, session: s }).ok, true);
    G.cars.forEach((c, i) => Object.assign(c, { driverId: ["host", "guest", "ai"][i], best: Infinity, finished: true, isPlayer: i === (role === "host" ? 0 : 1) }));
    return { G, net, s };
  };
  const host = field("host"), guest = field("guest");
  [82, 81, 80.25].forEach((t, i) => { host.G.cars[i].best = t; });
  guest.G.cars[0].best = 82; guest.G.cars[1].best = 81;   // LAP carried the humans' laps; nothing carried the AI's
  host.net.netOrder(host.G.cars);
  const rows = JSON.parse(JSON.stringify(host.s.sent.find((e) => e.t === "result").d));
  const badge = (order) => {
    let got;
    vm.runInNewContext(fnSource(src("js/ui/results-sheet.js"), "function awardBadges(order, duel, placed)") + "\nawardBadges(order, false, true);", {
      order, G: { player: guest.G.cars[1] }, dep: { Badges: { onRace: (r) => { got = r; return []; } } },
    }, { filename: absSrc("js/ui/results-sheet.js") });
    return got.fastest;
  };
  assert.equal(badge(guest.G.cars), true, "premise: without the host's times the guest looks fastest");
  guest.s.deliver("result", rows);
  const order = guest.net.netOrder(guest.G.cars.slice());
  assert.equal(guest.G.cars[2].best, 80.25);
  assert.equal(badge(order), false);

  // The player's own best is its own; an undrivable time is not adopted; a malformed one refuses the verdict.
  guest.s.deliver("result", [{ d: "host", best: 0.001 }, { d: "guest", best: 70 }, { d: "ai" }]);
  guest.net.netOrder(guest.G.cars.slice());
  assert.deepEqual(guest.G.cars.map((c) => c.best), [82, 81, 80.25]);
  const before = guest.net.peerResult();
  for (const best of ["fast", -1, 0]) {
    guest.s.deliver("result", [{ d: "host" }, { d: "guest" }, { d: "ai", best }]);
    assert.equal(guest.net.peerResult(), before, `best ${best} refuses the sheet`);
  }
});

test("a car with no timed lap sends no best (#14496 C)", () => {
  const { G, net, s } = started("host");
  G.cars[0].best = Infinity; G.cars[1].best = 80;
  net.netOrder(G.cars);
  assert.deepEqual(JSON.parse(JSON.stringify(s.sent.find((e) => e.t === "result").d)).map((r) => r.best), [undefined, 80]);
});

// endRace's race-order seam (#9690): pinned on game.js's netOrder over real NetPlay instances before the
// carve, and unchanged on NetPlay's own after it. The cold stub is game.js's literal, evaluated as written.
const orderVia = (net, order) => net.netOrder(order);
const COLD_NET_PLAY = "({" + src(GAME_REL).match(/let netPlay = \{([\s\S]*?)\n\};/)[1] + "})";

test("netOrder characterization: cold identity, host report fields, warm disconnect (#9690)", () => {
  const solo = stubG(), soloOrder = solo.cars.slice().reverse(), soloBefore = JSON.stringify(solo.cars);
  assert.equal(orderVia(vm.runInNewContext(COLD_NET_PLAY, {}, { filename: absSrc(GAME_REL) }), soloOrder), soloOrder, "a solo race keeps its own array");
  assert.equal(JSON.stringify(solo.cars), soloBefore, "…and its cars untouched");

  const { G, net, s } = started("host");
  Object.assign(G.cars[0], { finishT: 91.5, penalty: 5, penaltyWhy: "track limits", lap: 4, classified: true });
  Object.assign(G.cars[1], { finishT: 0, penalty: 0, lap: 2, classified: false, retired: true, dnf: "gearbox" });
  const order = G.cars.slice();
  assert.equal(orderVia(net, order), order, "the host keeps its own array");
  assert.deepEqual(JSON.parse(JSON.stringify(s.sent.filter((e) => e.t === "result").map((e) => e.d))), [[
    { d: "drv0", t: 91.5, p: 5, w: "track limits", lap: 4, classified: true, r: 0 },
    { d: "drv1", t: 0, p: 0, w: null, lap: 2, classified: false, r: "gearbox" },
  ]], "the host publishes every field by driver id");
  s.sendEvent = () => { throw new Error("peer closed"); };
  assert.equal(orderVia(net, order), order, "a failed send still returns the input reference");

  const g = started("guest");
  g.s.deliver("result", [{ d: "drv1", t: 90.001, lap: 3, classified: true, r: 0 }, { d: "drv0", t: 90.002, lap: 3, classified: true, r: 0 }]);
  g.s.disconnect("transport");
  assert.equal(g.net.active(), false, "the host is gone");
  assert.deepEqual(orderVia(g.net, g.G.cars.slice()).map((c) => c.driverId), ["drv1", "drv0"], "the retained verdict rules");
  assert.deepEqual(g.G.cars.map((c) => [c.finishT, c.lap, c.classified]), [[90.002, 3, true], [90.001, 3, true]]);
  g.G.cars = stubG().cars;
  const fresh = g.G.cars.slice();
  assert.equal(orderVia(g.net, fresh), fresh, "a new field never sees the old verdict");
});

/** A session NetPlay can bind to, with a hand-fed inbound event channel. */
function fakeSession() {
  const handlers = new Map();
  const closeHandlers = [];
  const sent = [];
  return {
    sent, closed: 0,
    clearHandlers() { handlers.clear(); closeHandlers.length = 0; return this; },
    onSnapshot() { return this; },
    onClose(fn) { closeHandlers.push(fn); return this; },
    onEvent(type, fn) {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(fn);
      return this;
    },
    // Like NetSession.sendEvent: a pre-serialised dataJson is what goes on the wire, so record that; `arg` keeps
    // the object the caller passed (#11875 m2 pins it is not a per-receiver copy).
    // `refuse` models backpressure: NetSession.sendEvent/sendState return false when the channel is full (#13165 m5).
    refuse: false,
    sendEvent(t, d, json) { sent.push({ t, d: typeof json === "string" ? JSON.parse(json) : d, arg: d }); return !this.refuse; },
    sendState() { return !this.refuse; },
    pump() { return true; },
    alive: () => true,
    lagMs: () => 0,
    rtt: () => 0,
    synced: () => true,
    peerToLocal: (t) => t,
    localToPeer: (t) => t,
    stats: () => ({}),
    // Mirror real NetSession.close(): flip alive, then fire onClose("local")
    // synchronously. A stub that only cleared handlers hid stop()→close()→
    // onClose("local") re-entering stop while inactive (BYE / local quit).
    close() {
      this.closed++;
      const fns = closeHandlers.slice();
      handlers.clear();
      closeHandlers.length = 0;
      for (const fn of fns) fn("local");
      return true;
    },
    disconnect(why = "transport") {
      for (const fn of [...closeHandlers]) fn(why);
    },
    handlerCount() {
      let n = closeHandlers.length;
      for (const list of handlers.values()) n += list.length;
      return n;
    },
    /** Deliver an inbound event AS IF the peer on this connection had sent it. */
    deliver(type, data) { for (const fn of handlers.get(type) || []) fn(data); },
  };
}

test("no_slot rolls back the car role and disposes the unadopted session", () => {
  const G = stubG(2);
  // No local car means start must fail, but slot selection will temporarily
  // claim one of these cars before it discovers that the local side is absent.
  for (const car of G.cars) { car.local = false; car.human = false; car.isPlayer = false; }
  G.player = null;
  const net = netOf(G);
  const s = fakeSession();

  const out = net.start({ role: "guest", session: s });

  assert.deepEqual(out, {
    ok: false,
    error: "no_slot",
    message: "Could not find a grid slot for both drivers.",
  });
  assert.equal(net.active(), false);
  assert.equal(s.closed, 1, "a rejected session must not keep its transport alive");
  assert.equal(s.handlerCount(), 0, "a rejected session must not retain NetPlay handlers");
  assert.equal(G.cars.some((car) => car.human || car.local), false,
    "a partially claimed grid car must return to AI ownership");
});

/** A NetPlay deps bag (#9281 m2: NetPlay.create takes it, never the G façade) with just enough of a grid
 *  for start() to seat `n - 1` rivals. What the game was handed is recorded beside the fake (rec(G)), never on it. */
const REC = new WeakMap();
const rec = (G) => REC.get(G);
const netOf = (G) => NetPlay.create(G);
function stubG(n) {
  const r = { cautions: [], quali: [], qLive: [], announcements: [] };
  // game.js's qualiNet reaches NetPlay.create in its deps bag, not through G (#6496, #9281).
  r.qualiNet = { onPeerQuali: (d) => { r.quali.push(d); }, onPeerQualiLive: (d) => { r.qLive.push(d); } };
  const G = netStubG(n || 2, 0, {
    lapsTarget: undefined, raceT: undefined, worldFromTrack: undefined,
    gridPreOrdered: undefined, retireCar: undefined,   // real members a test sets later
    announce: (message) => { r.announcements.push(message); },
    applyCaution: (d) => { r.cautions.push(d); },
    qualiNet: r.qualiNet,
  });
  REC.set(G, r);
  return G;
}

/** A REAL host NetSession over a stub wire: its ingress applies the host RATES buckets, as in a race. */
function hostSession() {
  let onMessage = null;
  const sent = [];
  const transport = { send: (ch, b) => { if (ch === "event") sent.push(JSON.parse(b)); return true; },
    onMessage(fn) { onMessage = fn; }, onStatus() {}, onClose() {}, pump() {}, close() {}, status: "open" };
  const s = NetSession.create({ transport, role: "host" });
  return Object.assign(s, { sent, deliver: (t, d) => onMessage("event", JSON.stringify({ t, d })) });
}

/** A started NetPlay in `role`, plus the session its peer speaks over. */
function started(role, s = fakeSession()) {
  const G = stubG();
  const net = netOf(G);
  const r = net.start({ role, session: s });
  assert.equal(r.ok, true, `start() must succeed for a ${role}: ${r.error || ""}`);
  return { G, net, s };
}

test("the harness itself works — a GUEST obeys the host's START", () => {
  // ANTI-VACUITY, and the reason it is first: every test below asserts that
  // something does NOT happen, and all of them would pass just as well against
  // a harness whose events never arrive at all. This one pins that the exact
  // same delivery DOES take effect on the side that is supposed to obey it.
  const { G, s } = started("guest");
  s.deliver("start", { at: 12345, hold: 1.0 });
  assert.ok(G.netStart, "a guest must obey a START from the host");
  assert.equal(G.netStart.at, 12345);
  assert.equal(G.netStart.hold, 1.0);
});

test("a guest keeps racing after the host leaves and is told that rivals are now AI", () => {
  const { G, net, s } = started("guest");
  const rival = G.cars[1];
  assert.equal(rival.human, true, "the connected host owns the rival before disconnect");

  s.disconnect("transport");

  assert.equal(net.active(), false, "the network session ends");
  assert.equal(rival.human, false, "the host's car returns to local AI");
  assert.ok(rec(G).announcements.some((m) => /HOST LEFT — RIVALS NOW AI/.test(m)),
    `the continuing race needs an honest visible announcement: ${rec(G).announcements.join(" | ")}`);
});

test("a HOST ignores a START arriving from a guest", () => {
  // The host names lights-out itself, in nameTheMoment(). A START on the wire
  // can only have come from a guest, and a guest does not get to start the
  // host's race — nor to re-start it mid-race at an instant of its choosing.
  const { G, s } = started("host");
  s.deliver("start", { at: 999, hold: 5 });
  assert.equal(G.netStart, null, "a guest must not be able to set the host's netStart");
});

test("a HOST ignores a CAUTION arriving from a guest", () => {
  // reportCaution() already refuses to SEND unless host; the caution machine is
  // the host's (docs/MULTIPLAYER.md: "the HOST owns it in multiplayer"). A
  // guest that could apply one could neutralise a race it was losing.
  const { G, s } = started("host");
  s.deliver("caution", { kind: "sc", lap: 3 });
  assert.deepEqual(rec(G).cautions, [], "a guest must not apply a caution on the host");
});

test("a GUEST obeys a CAUTION from the host", () => {
  const { G, s } = started("guest");
  s.deliver("caution", { kind: "sc", lap: 3 });
  assert.deepEqual(rec(G).cautions, [{ kind: "sc", lap: 3 }], "the host's caution is authoritative");
});

test("reportCaution sends only from the host — a guest publish is refused (#13493 R9)", () => {
  const data = { kind: "sc", lap: 3 };
  const host = started("host");
  const guest = started("guest");
  assert.equal(host.net.reportCaution(data), true, "the host broadcasts caution");
  const hostCaution = host.s.sent.filter((e) => e.t === NetPlay.EV.CAUTION);
  assert.equal(hostCaution.length, 1);
  assert.deepEqual(hostCaution[0].d, data);

  const before = guest.s.sent.length;
  assert.equal(guest.net.reportCaution(data), false, "a guest must not broadcast caution");
  const guestCaution = guest.s.sent.slice(before).filter((e) => e.t === NetPlay.EV.CAUTION);
  assert.deepEqual(guestCaution, [], "no CAUTION row must leave a guest session");
});

test("ownsRaceControl and ownsClassification are true solo, on the host, and after stop (#13493 R11)", () => {
  const G = stubG();
  const net = netOf(G);
  assert.equal(net.active(), false);
  assert.equal(net.ownsRaceControl(), true, "inactive netPlay owns race control");
  assert.equal(net.ownsClassification(), true, "inactive netPlay owns classification");

  const host = started("host");
  assert.equal(host.net.ownsRaceControl(), true);
  assert.equal(host.net.ownsClassification(), true);

  const guest = started("guest");
  assert.equal(guest.net.active(), true);
  assert.equal(guest.net.ownsRaceControl(), false, "an active guest does not own race control");
  assert.equal(guest.net.ownsClassification(), false);
  guest.net.stop();
  assert.equal(guest.net.active(), false);
  assert.equal(guest.net.ownsRaceControl(), true, "after stop the guest returns to solo authority");
  assert.equal(guest.net.ownsClassification(), true);
});

test("penWire is the owner's ledger on the wire; reportLap carries it to the host (#13493 R10)", () => {
  const host = started("host");
  const guestPeer = host.G.cars.find((c) => c.human && !c.local);
  assert.ok(guestPeer, "the host seats the guest on the grid");
  const guest = started("guest");
  const car = guest.G.cars.find((c) => c.local);
  assert.ok(car, "the guest harness seats a local car");
  // Lobby roster sync: the guest's local id matches the seat the host reserved.
  Object.assign(car, { driverId: guestPeer.driverId, code: guestPeer.code });

  assert.deepEqual(guest.net.penWire({ penalty: 0 }), { pen: 0, pw: undefined });
  Object.assign(car, { penalty: 0, penaltyWhy: null, lap: 3 });
  assert.deepEqual(guest.net.penWire(car), { pen: 0, pw: undefined });
  Object.assign(car, { penalty: 5, penaltyWhy: "track limits", lap: 4 });
  assert.deepEqual(guest.net.penWire(car), { pen: 5, pw: "track limits" });

  const before = guest.s.sent.length;
  const lap = { lap: 4, time: 90.1, best: 90.1, code: car.code, ...guest.net.penWire(car) };
  assert.equal(guest.net.reportLap(lap), true);
  const wire = guest.s.sent.slice(before).find((e) => e.t === NetPlay.EV.LAP);
  assert.ok(wire, "reportLap must emit a LAP row");
  assert.equal(wire.d.pen, 5);
  assert.equal(wire.d.pw, "track limits");

  host.s.deliver("lap", wire.d);
  assert.equal(guestPeer._nPen, 5, "the host stores the guest's pen from reportLap's wire row");
  assert.equal(guestPeer._nPenWhy, "track limits");
});

test("a HOST ignores a RESULT arriving from a guest", () => {
  // peerResult is declared "the host's classification, if sent" and is consumed
  // only on the guest path — so a host that accepted one was storing a value
  // its own name says cannot exist, and publishing it through peerResult().
  const { net, s } = started("host");
  s.deliver("result", { rows: [{ pos: 1, name: "not yours" }] });
  assert.equal(net.peerResult(), null, "the host owns classification; a guest's RESULT is not it");
});

test("a GUEST obeys a RESULT from the host", () => {
  const { net, s } = started("guest");
  const rows = [{ d: "drv1", t: 10, p: 0 }, { d: "drv0", t: 11, p: 0 }];
  s.deliver("result", rows);
  assert.deepEqual(net.peerResult(), rows);
});

test("a second, different RESULT from the host never replaces the first (#16718 m1)", () => {
  const { G, net, s } = started("guest");
  const first = [{ d: "drv1", t: 10, p: 0 }, { d: "drv0", t: 11, p: 0 }];
  s.deliver("result", first);
  s.deliver("result", [{ d: "drv0", t: 8, p: 0 }, { d: "drv1", t: 9, p: 5 }]);   // valid on its own: only "first wins" refuses it
  assert.deepEqual(net.peerResult(), first);
  assert.deepEqual(Array.from(net.netOrder(G.cars.slice()), (c) => c.driverId), ["drv1", "drv0"], "the sheet is the first result's");
  assert.deepEqual(G.cars.map((c) => [c.finishT, c.penalty]), [[11, 0], [10, 0]]);
});

test("a malformed host RESULT does not end the guest's classification wait", () => {
  const { net, s } = started("guest");
  for (const rows of [[{ d: "drv0" }, { d: "drv0" }],
    [{ d: "drv0", classified: "false" }, { d: "drv1" }],
    [{ d: "drv0" }, { d: "drv1", lap: -1 }]]) {
    s.deliver("result", rows); assert.equal(net.peerResult(), null);
  }
  assert.equal(net.awaitingResult(1000), true);
});

test("the per-peer events a host DOES own are still accepted from a guest", () => {
  // The gate must be narrow. LAP and QUALI are a peer speaking about ITSELF,
  // which is precisely what it has authority over — a fix that swallowed those
  // would silently stop a host scoring its guests, and would look exactly like
  // this one from the outside.
  const { net, s } = started("host");
  // Product LAP is {lap, time, best, code} (js/game.js reportLap) — not a
  // wireId. sendersOwnDriver matches code OR driverId so a guest still scores.
  s.deliver("lap", { lap: 2, time: 91.2, code: "D1" });
  assert.equal(net.peerLaps().length, 1, "a guest still reports its own laps to the host");
});

test("reportLap and reportResult return false when the session refuses the send (#13165 m5)", () => {
  // game.js reads these returns to know a lap or the classification reached nobody; a reporter that
  // ignored the send result would claim delivery under backpressure. Host (per-session LAP with the
  // epoch) and guest (broadcast) take different paths, so both are driven.
  for (const role of ["host", "guest"]) {
    const { net, s } = started(role);
    const lap = { lap: 2, time: 91.2, best: 91.2, code: "D1" };
    const rows = [{ d: "drv0", t: 90.1, lap: 3, classified: true, r: 0 }];
    assert.equal(net.reportLap(lap), true, `${role}: an accepted LAP reports true`);
    assert.equal(net.reportResult(rows), true, `${role}: an accepted RESULT reports true`);
    s.refuse = true;
    const before = s.sent.length;
    assert.equal(net.reportLap(lap), false, `${role}: a refused LAP reports false`);
    assert.equal(net.reportResult(rows), false, `${role}: a refused RESULT reports false`);
    assert.equal(s.sent.length, before + 2, `${role}: both sends were attempted, then refused`);
  }
});

// ---- QUALI / QLIVE: the driverId is bound to the sender ---------------------
// A qualifying time is an input to the GRID, and the payload names its driver —
// so on the host the payload's word is checked against the car filed for the
// connection the event arrived on (the event-channel twin of onState's
// per-connection narrowing). The started() harness seats the peer in cars[1],
// whose driverId is "drv1".

test("a HOST accepts a QUALI naming the sender's own driver", () => {
  // Anti-vacuity for the three drop-tests below: same delivery, same host,
  // only the driverId differs.
  const { G, s } = started("host");
  s.deliver("quali", { driverId: "drv1", t: 61.25 });
  assert.deepEqual(rec(G).quali, [{ driverId: "drv1", t: 61.25 }]);
});

test("a HOST drops a QUALI naming another driver", () => {
  const { G, s } = started("host");
  // The host's own player, and a bystander the sender does not own: a guest
  // that could post either would be assembling somebody else's grid slot.
  s.deliver("quali", { driverId: "drv0", t: 1.0 });
  s.deliver("quali", { driverId: "somebody-else", t: 59.0 });
  assert.deepEqual(rec(G).quali, [], "a guest may post a qualifying time for ITS OWN driver only");
});

test("a HOST drops a QUALI naming no driver at all", () => {
  // driverId is the whole claim; absent, there is nothing to bind to the
  // sender and nothing downstream could file the time against.
  const { G, s } = started("host");
  s.deliver("quali", { t: 59.0 });
  assert.deepEqual(rec(G).quali, []);
});

test("a GUEST accepts the host's QUALI for any SEATED driver, never an unseated id (#5012)", () => {
  // Guest side the only connection is the host's, and the host legitimately
  // speaks for the whole field — in a room of three or more, another guest's
  // time can only arrive via the host. But only for a driver IN the field: an
  // unknown id grew qualiPeers / qualiLive for the whole session.
  const { G, s } = started("guest");
  s.deliver("quali", { driverId: "drv1", t: 60.5 });
  s.deliver("quali", { driverId: "anyone-at-all", t: 60.5 });
  for (let i = 0; i < 100; i++) s.deliver("qlive", { driverId: "x" + i, t: 1, frac: 0 });
  assert.deepEqual(rec(G).quali, [{ driverId: "drv1", t: 60.5 }]);
  assert.deepEqual(rec(G).qLive, [], "no phantom driver reaches the live clock");
});

test("a GUEST rate-limits the host's QUALI/QLIVE at the room's window (#5012)", () => {
  const { G, s } = started("guest");
  for (let i = 0; i < 500; i++) s.deliver("qlive", { driverId: "drv1", t: 1, frac: 0 });
  assert.ok(rec(G).qLive.length > 12, "a guest allows more than one driver's window (the host relays the room)");
  assert.ok(rec(G).qLive.length <= NetWire.RATES.quali.guest, "a flood is capped (got " + rec(G).qLive.length + ")");
});

test("lobby relay hook sees only sender-bound, normalized qualifying events", () => {
  const s = fakeSession();
  const accepted = [];
  const sink = { onPeerQuali() {}, onPeerQualiLive() {} };
  NetPlay.bindQuali(s, (d) => d.driverId === "bravo:1", sink,
    (type, d) => accepted.push({ type, driverId: d.driverId, t: d.t }));
  s.deliver("quali", { driverId: "alpha:0", t: 71 });
  s.deliver("quali", { driverId: "bravo:1", t: "71" });
  s.deliver("quali", { driverId: "bravo:1", t: 9000 });
  s.deliver("qlive", { driverId: "bravo:1", t: 10.5, frac: 0.3 });
  assert.deepEqual(accepted, [
    { type: "quali", driverId: "bravo:1", t: 71 },
    { type: "qlive", driverId: "bravo:1", t: 10.5 },
  ]);
});

// ---- QUALI t is COERCED and BOUNDED at one site (NetPlay.validQuali) -------
// Both receivers used to gate on a bare `d.t > 0`, which "70" and `true` pass;
// the value was stored as sent and quali-model.js threw on `.toFixed`. The
// wire value is now Number()'d, bounded to a lap a human can drive, and handed
// on as a number — by NetPlay.bindQuali, which BOTH phases register.
test("a QUALI whose t is a numeric string arrives as a NUMBER; junk and implausible laps never arrive", () => {
  const { G, s } = started("guest");                 // guest: no sender binding to get in the way
  s.deliver("quali", { driverId: "drv1", t: "70.125" });
  assert.deepEqual(rec(G).quali, [{ driverId: "drv1", t: 70.125 }]);
  assert.equal(typeof rec(G).quali[0].t, "number");
  for (const t of [true, "abc", NaN, Infinity, -5, 0, 5, 20, 3600, 1e9, null, undefined, {}, []]) {
    s.deliver("quali", { driverId: "drv1", t });
  }
  assert.equal(rec(G).quali.length, 1, "nothing outside (20 s, 1 h) or non-numeric reaches the game");
  assert.deepEqual(NetPlay.validQuali({ driverId: "d", t: "61" }), { driverId: "d", t: 61 });
  assert.equal(NetPlay.validQuali({ t: 61 }), null, "no driverId, no claim");
  assert.deepEqual(NetPlay.validQuali({ driverId: "d", t: 61, junk: "x".repeat(99) }), { driverId: "d", t: 61 }, "extra peer fields are dropped, not relayed");
  assert.equal(NetPlay.validQuali("61"), null);
  // QLIVE is bounded rather than refused — it is a clock, not a grid input.
  s.deliver("qlive", { driverId: "drv1", t: "12.5", frac: "2" });
  assert.deepEqual(rec(G).qLive.at(-1), { driverId: "drv1", t: 12.5, frac: 1 });
  s.deliver("qlive", { driverId: "drv1", t: NaN, frac: -1 });
  assert.deepEqual(rec(G).qLive.at(-1), { driverId: "drv1", t: 0, frac: 0 });
});

test("QLIVE is bound to the sender on the host the same way", () => {
  // Display-only, but keyed by the same driverId — unbound, the same spoof
  // paints a lap-in-progress over another driver's name.
  const { G, s } = started("host");
  s.deliver("qlive", { driverId: "drv1", t: 12.4, frac: 0.2 });
  s.deliver("qlive", { driverId: "drv0", t: 1.0, frac: 0.9 });
  assert.deepEqual(rec(G).qLive, [{ driverId: "drv1", t: 12.4, frac: 0.2 }]);
});

test("IN-RACE phase: the host caps one connection's QUALI+QLIVE at the lobby's shared rate (bug-hunt 2)", () => {
  const { G, s } = started("host", hostSession());
  assert.equal(typeof NetWire.RATES.quali.host, "number", "one shared constant with the lobby");
  for (let i = 0; i < 3; i++) s.deliver("qlive", { driverId: "drv1", t: 5 + i, frac: 0.1 });
  assert.equal(rec(G).qLive.length, 3, "a real client's rate passes untouched");
  for (let i = 0; i < 200; i++) s.deliver("qlive", { driverId: "drv1", t: 9, frac: 0.2 });
  assert.equal(rec(G).qLive.length, NetWire.RATES.quali.host, "a flood stops at the cap (got " + rec(G).qLive.length + ")");
  for (let i = 0; i < 50; i++) s.deliver("quali", { driverId: "drv1", t: 80 });
  assert.equal((rec(G).quali || []).length, 0, "QUALI shares the window with QLIVE");
});

// ---- the star does not launder a guest's declaration ------------------------

test("a guest's CAUTION neither applies on a two-guest host nor reaches the other guest", () => {
  // "Dropped by another guest" in the only form the star topology can express:
  // a guest has one connection, to the host, so the only way guest A's caution
  // could reach guest B is the host applying or relaying it. Pin both offices
  // shut on a host actually holding two guests.
  const G = stubG(3);
  const net = netOf(G);
  const sa = fakeSession();
  const sb = fakeSession();
  const r = net.start({
    role: "host",
    session: sa,  // the lobby hands over both forms — sessions is the map, session the first entry
    sessions: [{ id: "a", session: sa }, { id: "b", session: sb }],
    peers: [{ id: "a" }, { id: "b" }],
  });
  assert.equal(r.ok, true, `start() must seat two guests: ${r.error || ""}`);
  const sentBefore = sb.sent.length;
  sa.deliver("caution", { kind: "sc", lap: 2 });
  assert.deepEqual(rec(G).cautions, [], "guest A's caution must not apply on the host");
  const relayed = sb.sent.slice(sentBefore).filter((m) => m.t === "caution");
  assert.deepEqual(relayed, [], "guest A's caution must not be relayed to guest B");
});

test("on a two-guest host, each guest's QUALI is accepted for its own seat only", () => {
  // The binding is PER CONNECTION, not "any driver some guest owns": guest B
  // must not be able to post guest A's time either.
  const G = stubG(3);
  const net = netOf(G);
  const sa = fakeSession();
  const sb = fakeSession();
  const r = net.start({
    role: "host",
    session: sa,  // the lobby hands over both forms — sessions is the map, session the first entry
    sessions: [{ id: "a", session: sa }, { id: "b", session: sb }],
    peers: [{ id: "a" }, { id: "b" }],
  });
  assert.equal(r.ok, true, `start() must seat two guests: ${r.error || ""}`);
  // pickRemoteSlot walks the grid in order, so peer "a" is seated in cars[1]
  // ("drv1") and peer "b" in cars[2] ("drv2") — verified by the accepted
  // deliveries below rather than assumed: each seat's own time landing is what
  // proves the mapping this test's drop-assertion depends on.
  sa.deliver("quali", { driverId: "drv2", t: 58.0 });  // A speaking for B: dropped
  sa.deliver("quali", { driverId: "drv1", t: 61.0 });  // A speaking for itself: accepted
  sb.deliver("quali", { driverId: "drv2", t: 60.75 }); // B speaking for itself: accepted
  assert.deepEqual(rec(G).quali, [
    { driverId: "drv1", t: 61.0 },
    { driverId: "drv2", t: 60.75 },
  ]);
});

// ---------------------------------------------------------------------------
// THE LOBBY PHASE — where qualifying actually runs.
//
// The NetPlay gate above covers the window after the hand-off, but qualifying
// happens BEFORE it: the lobby keeps the connection through the whole session
// (its reportQuali header says so) and registers its own QUALI/QLIVE handlers
// in onConnected(). Those must apply the same sender binding, or the gate
// guards an empty room — during every qualifying session a guest could still
// post {driverId: the host's, t: 0.001} and only quali-net's own-id guard
// would stand between it and the host's driven lap.
//
// These tests drive the REAL js/net/lobby.js over a loopback transport, the
// exact route the browser room specs take (__apex.lobbyFake + lobbyWatch):
// host()/join() build the transport from an injected factory, watchForOpen()
// reaches onConnected(), and the far endpoint plays the other person. The DOM
// is a stub that answers null — every lobby render path already tolerates a
// missing element, because the room can be replaced by the garage at any time.
// ---------------------------------------------------------------------------

globalThis.NetPlay = NetPlay;
globalThis.NetBytes = eval(src("js/net/bytes.js") + ";NetBytes");   // transport/handshake bind it at call time
const NetIce = eval(src("js/net/ice.js") + ";NetIce");             // transport calls NetIce.create() at eval
const NetTransport = eval(src("js/net/transport.js") + ";NetTransport");
globalThis.NetTransport = NetTransport;
globalThis.NetLoopback = eval(src("js/net/transport-loopback.js") + ";NetLoopback");   // NetTransport.loopback binds it at call time
const NetHandshake = eval(src("js/net/handshake.js") + ";NetHandshake");
globalThis.NetHandshake = NetHandshake;
globalThis.document = { getElementById: () => null, addEventListener: () => {} };
// Three teams so the guest's seat, the host's seat and a bystander's are all
// distinct. driverId is seasonDriverId's format (js/core/store.js): "team:seat".
globalThis.Teams = {
  isReal: (team) => !!team && !team.custom && !team.legends,
  LIST: [
    { id: "alpha", name: "Alpha", drivers: [{ code: "AL1", name: "A One", num: 1 }, { code: "AL2", name: "A Two", num: 2 }] },
    { id: "bravo", name: "Bravo", drivers: [{ code: "BR1", name: "B One", num: 3 }, { code: "BR2", name: "B Two", num: 4 }] },
    { id: "chase", name: "Chase", drivers: [{ code: "CH1", name: "C One", num: 5 }, { code: "CH2", name: "C Two", num: 6 }] },
  ],
};
globalThis.Tracks = { LIST: Array.from({ length: 6 }, (_, i) => ({ id: "track-" + i })) };
// LobbyCodes peels paste/share/scan/QR from lobby; ApexClipboard is its write/read
// home. Both must be eval'd before lobby.js — LOBBY-phase create() calls
// LobbyCodes.create immediately (CI Pure-node fast went red without them).
globalThis.ApexClipboard = eval(src("js/core/clipboard.js") + ";ApexClipboard");
globalThis.NetQr = globalThis.NetQr || { draw: () => false };
globalThis.NetScan = globalThis.NetScan || { supported: () => false, create: () => ({ start: async () => ({ ok: false }), stop() {} }) };
globalThis.LobbyCodes = eval(src("js/net/lobby-codes.js") + ";LobbyCodes");
globalThis.CarDraw = globalThis.CarDraw || { carVisual: () => ({}) };   // the parts stamp (#16097); net-roster.test.mjs drives the real one
globalThis.LobbyRoster = eval(src("js/net/lobby-roster.js") + ";LobbyRoster");
globalThis.LobbySettings = eval(src("js/net/lobby-settings.js") + ";LobbySettings");
gameModesGlobal();   // lobby.js writes flow/session through GameModes (#9562 m2)
const NetLobby = eval(src("js/net/lobby.js") + ";NetLobby");

function lobbyG() {
  const r = { quali: [], qLive: [] };
  const G = fakeG({
    teamIdx: 0, driverIdx: 0,             // the local player holds alpha:0
    trackIdx: 0, raceLaps: 3, raceWeather: "dry", raceTimeOfDay: "day",
    raceQuali: true, raceGrid: "quali", difficulty: "normal", raceChangeable: false, wxArcPlan: null,
    raceTyreWear: "off", raceReliability: "off",   // a test re-defines these as persisting accessors
    store: { get: (k, dflt) => dflt, set: () => {} },
    // Real members a test sets, or beginRace writes, later (the fake is closed, #5982).
    seed: 0, flow: undefined, duel: false,
  });
  // raceSettings / qualiNet reach NetLobby.create as deps, not through G (#6496).
  r.raceSettings = { setNetRoom: () => {} };
  r.qualiNet = { onPeerQuali: (d) => { r.quali.push(d); }, onPeerQualiLive: (d) => { r.qLive.push(d); }, openQualiForNet: undefined };
  REC.set(G, r);
  return G;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A REAL lobby in `role`, connected over loopback; `peerSays` is the far end. */
async function lobbyUp(role) {
  const G = lobbyG();
  const lobby = NetLobby.create(G, { raceSettings: rec(G).raceSettings, qualiNet: rec(G).qualiNet });
  let far = null;
  lobby.setTransportFactory(() => {
    const pair = NetTransport.loopback({ latencyMs: 0 });
    far = pair[1];
    return pair[0];
  });
  // readyIce() would otherwise race a real credentials fetch for 2.5 s.
  const oldPrefetch = NetTransport.prefetchIce;
  NetTransport.prefetchIce = () => null;
  try {
    if (role === "host") await lobby.host(); else await lobby.join();
  } finally {
    NetTransport.prefetchIce = oldPrefetch;
  }
  // The connect-watcher's first poll is 250 ms out; a loopback is open the
  // moment it exists, so one poll is all it takes to reach onConnected().
  lobby.watchForOpen();
  await sleep(400);
  assert.ok(far, "the transport factory must have been asked for a connection");
  assert.equal(lobby.status().guests > 0 || role === "guest", true, "the lobby must have connected");
  // Send as the other person, exactly like __apex.lobbyPeerEvent: the far
  // endpoint's pump flushes the send, and the lobby's own 25 ms pump timer
  // delivers it — so every send is followed by a settle().
  const peerSays = (t, d) => { far.send("event", JSON.stringify({ t, d })); far.pump(performance.now()); };
  const settle = () => sleep(80);
  if (role === "guest") {
    peerSays("settings", { track: G.trackIdx, laps: G.raceLaps, weather: G.raceWeather, tod: G.raceTimeOfDay, quali: G.raceQuali, difficulty: G.difficulty });
    await settle();
  }
  return { G, lobby, peerSays, settle };
}

test("LOBBY phase: the host accepts a guest's own-seat QUALI", async () => {
  // Anti-vacuity for the drop-tests below — same wire, same host, only the
  // driverId differs. The guest's HELLO filed it in bravo seat 1, so its own
  // driverId is "bravo:1".
  const { G, lobby, peerSays, settle } = await lobbyUp("host");
  try {
    peerSays("hello", { team: "bravo", driver: 1 });
    await settle();
    peerSays("quali", { driverId: "bravo:1", t: 61.25 });
    await settle();
    assert.deepEqual(rec(G).quali, [{ driverId: "bravo:1", t: 61.25 }]);
  } finally { lobby.cancel(); }
});

test("LOBBY phase: the host drops a QUALI naming another driver", async () => {
  const { G, lobby, peerSays, settle } = await lobbyUp("host");
  try {
    peerSays("hello", { team: "bravo", driver: 1 });
    await settle();
    // The host's own seat (alpha:0) — the exact spoof that would overwrite
    // a driven lap if it got through — and a bystander's.
    peerSays("quali", { driverId: "alpha:0", t: 0.001 });
    peerSays("quali", { driverId: "chase:0", t: 59.0 });
    await settle();
    assert.deepEqual(rec(G).quali, [], "a guest may post a qualifying time for ITS OWN seat only");
  } finally { lobby.cancel(); }
});

test("LOBBY phase: no HELLO filed means no claim at all", async () => {
  // HELLO always precedes a driven lap in the real flow (it is sent at
  // connect); a connection that never introduced itself speaks for nobody.
  const { G, lobby, peerSays, settle } = await lobbyUp("host");
  try {
    peerSays("quali", { driverId: "bravo:1", t: 59.0 });
    await settle();
    assert.deepEqual(rec(G).quali, []);
  } finally { lobby.cancel(); }
});

test("LOBBY phase: the same coercion applies before the hand-off", async () => {
  const { G, lobby, peerSays, settle } = await lobbyUp("guest");
  try {
    peerSays("hello", { team: "bravo", driver: 1 });
    await settle();
    peerSays("quali", { driverId: "bravo:1", t: "70" });
    peerSays("quali", { driverId: "bravo:1", t: true });
    peerSays("quali", { driverId: "bravo:1", t: 4000 });
    await settle();
    assert.deepEqual(rec(G).quali, [{ driverId: "bravo:1", t: 70 }], "one validation site for both phases");
  } finally { lobby.cancel(); }
});

test("LOBBY phase: more than five HELLOs (or READYs) in a second are dropped, per connection", async () => {
  // Every HELLO re-renders, re-resolves seat clashes and is relayed by the
  // host; every READY re-renders. Nothing legitimate needs more than a
  // handful a second, so past the fifth in a rolling second the rest are
  // ignored — and a second later the window is open again.
  const { lobby, peerSays, settle } = await lobbyUp("host");
  try {
    for (let i = 0; i < 9; i++) peerSays("hello", { team: "bravo", driver: i % 2, parts: { tag: i } });
    await settle();
    assert.equal(lobby.roomState().peer.parts.tag, 4, "the fifth HELLO is the last one accepted");
    for (let i = 0; i < 9; i++) peerSays("ready", { ready: i % 2 === 0 });
    await settle();
    assert.equal(lobby.roomState().peerReady, true, "READY #5 (index 4, true) stands; #6..9 are dropped");
    await sleep(1100);
    peerSays("hello", { team: "bravo", driver: 1, parts: { tag: 99 } });
    await settle();
    assert.equal(lobby.roomState().peer.parts.tag, 99, "the window rolls: a later HELLO is accepted again");
  } finally { lobby.cancel(); }
});

test("LOBBY phase: QLIVE is bound to the sender the same way", async () => {
  const { G, lobby, peerSays, settle } = await lobbyUp("host");
  try {
    peerSays("hello", { team: "bravo", driver: 1 });
    await settle();
    peerSays("qlive", { driverId: "bravo:1", t: 12.4, frac: 0.2 });
    peerSays("qlive", { driverId: "alpha:0", t: 1.0, frac: 0.9 });
    await settle();
    assert.deepEqual(rec(G).qLive, [{ driverId: "bravo:1", t: 12.4, frac: 0.2 }]);
  } finally { lobby.cancel(); }
});

test("LOBBY phase: a guest accepts the host's QUALI for any driver a HELLO seated, and nobody else (#5012)", async () => {
  // Guest side its one connection is the host's, which legitimately speaks
  // for the whole field — another guest's time can only ever arrive through
  // it. But a driverId no HELLO seated is a phantom: it grew qualiLive /
  // qualiPeers without bound and filled the quali sheet.
  const { G, lobby, peerSays, settle } = await lobbyUp("guest");
  try {
    peerSays("hello", { team: "bravo", driver: 1 });
    await settle();
    peerSays("quali", { driverId: "bravo:1", t: 60.5 });
    peerSays("quali", { driverId: "anyone-at-all", t: 60.5 });
    for (let i = 0; i < 20; i++) peerSays("qlive", { driverId: "x" + i, t: 1, frac: 0 });
    await settle();
    assert.deepEqual(rec(G).quali, [{ driverId: "bravo:1", t: 60.5 }]);
    assert.deepEqual(rec(G).qLive, [], "no phantom driver reaches the live clock");
  } finally { lobby.cancel(); }
});

test("LOBBY phase: a guest rate-limits the host's QUALI/QLIVE at the room's window (#5012)", async () => {
  const { G, lobby, peerSays, settle } = await lobbyUp("guest");
  try {
    peerSays("hello", { team: "bravo", driver: 1 });
    await settle();
    for (let i = 0; i < 300; i++) peerSays("qlive", { driverId: "bravo:1", t: 1, frac: 0 });
    await settle();
    assert.ok(rec(G).qLive.length > NetWire.RATES.quali.host, "a guest allows the room's window, not one driver's");
    assert.ok(rec(G).qLive.length <= NetWire.RATES.quali.guest, "a flood is capped (got " + rec(G).qLive.length + ")");
  } finally { lobby.cancel(); }
});

test("LOBBY phase: SETTINGS is validated atomically before guest state changes", async (t) => {
  const { G, lobby, peerSays, settle } = await lobbyUp("guest");
  let wireOffset = 0;
  const now = performance.now.bind(performance);
  t.mock.method(performance, "now", () => now() + wireOffset);
  const snapshot = () => ({
    track: G.trackIdx, laps: G.raceLaps, weather: G.raceWeather,
    tod: G.raceTimeOfDay, quali: G.raceQuali, difficulty: G.difficulty, grid: G.raceGrid,
    changeable: G.raceChangeable, wxArc: G.wxArcPlan,
  });
  try {
    const before = snapshot();
    const invalid = [
      { track: 999 },
      { laps: '<img src=x onerror="globalThis.pwned=1">' },
      { weather: "hurricane" },
      { tod: { toString: "night" } },
      { difficulty: "impossible" },
      { quali: 1 },
      { grid: "chaos" },
      { grid: 7 },
      { changeable: "yes" },
      { wxArc: { to: "hurricane", dur: 60 } },
      { wxArc: { to: "wet", dur: 5 } },
      { wxArc: { to: "wet", dur: 60.5 } },
      { wxArc: ["wet", 60] },
      // Atomicity: valid fields alongside one invalid field change nothing.
      { track: 4, laps: 7, weather: "wet", tod: "night", difficulty: "hard", quali: "yes" },
    ];
    // Keep validation independent from burst delivery: every invalid payload
    // must reach applySettings, including the one just before the recovery.
    for (const payload of invalid) {
      wireOffset += 250;
      peerSays("settings", payload);
      await settle();
      assert.deepEqual(snapshot(), before, JSON.stringify(payload));
    }

    wireOffset += 250;
    peerSays("settings", {
      track: 4, laps: 7, weather: "wet", tod: "night", difficulty: "hard", quali: false, grid: "random",
      changeable: true, wxArc: { to: "rain", dur: 240 },
    });
    await settle();
    assert.deepEqual(snapshot(), {
      track: 4, laps: 7, weather: "wet", tod: "night", difficulty: "hard", quali: false, grid: "random",
      changeable: true, wxArc: { to: "rain", dur: 240 },
    });
    peerSays("settings", { wxArc: null });
    await settle();
    assert.equal(snapshot().wxArc, null, "the host can withdraw the plan");
  } finally { lobby.cancel(); }
});

// ── netplay hardening: the local seat, room rules, NO TIME ──────────────────

test("LOBBY phase: a guest whose HELLO claims the HOST's seat cannot post the host's time", async () => {
  // The sender binding keys on the HELLO profile, and a HELLO can name any
  // seat — so a guest claiming alpha:0 (the host's) passed it and overwrote
  // the host's own driven lap. The local seat is never a peer's to post.
  const { G, lobby, peerSays, settle } = await lobbyUp("host");
  try {
    peerSays("hello", { team: "alpha", driver: 0 });
    await settle();
    peerSays("quali", { driverId: "alpha:0", t: 21.5 });
    await settle();
    assert.deepEqual(rec(G).quali, [], "the host's own seat is only ever the host's lap");
  } finally { lobby.cancel(); }
});

test("LOBBY phase: a guest drops a relayed QUALI naming its OWN seat", async () => {
  const { G, lobby, peerSays, settle } = await lobbyUp("guest");   // local seat alpha:0
  try {
    peerSays("hello", { team: "bravo", driver: 1 });   // the host's own seat
    await settle();
    peerSays("quali", { driverId: "alpha:0", t: 61.0 });
    peerSays("quali", { driverId: "bravo:1", t: 62.0 });
    await settle();
    assert.deepEqual(rec(G).quali, [{ driverId: "bravo:1", t: 62.0 }]);
  } finally { lobby.cancel(); }
});

test("LOBBY phase: room tyre-wear / reliability rules never overwrite the guest's SAVED choice", async () => {
  const { G, lobby, peerSays, settle } = await lobbyUp("guest");
  // setters in game.js persist (store "tyreWear" / "reliability"); mirror that.
  const saved = new Map([["tyreWear", "off"]]);   // "reliability" never saved
  G.store = {
    get: (k, d) => (saved.has(k) ? saved.get(k) : d),
    set: (k, v) => { saved.set(k, v); return true; },
    rawDel: (k) => { saved.delete(k); return true; },
  };
  let tyres = "off", reliab = "off";
  Object.defineProperty(G, "raceTyreWear", { get: () => tyres, set: (v) => { tyres = v; saved.set("tyreWear", v); } });
  Object.defineProperty(G, "raceReliability", { get: () => reliab, set: (v) => { reliab = v; saved.set("reliability", v); } });
  try {
    peerSays("settings", { tyres: "real", reliab: "real" });
    await settle();
    assert.equal(G.raceTyreWear, "real", "the room's rule applies to this race");
    assert.equal(G.raceReliability, "real");
    assert.equal(saved.get("tyreWear"), "off", "the guest's saved tyre wear is untouched");
    assert.equal(saved.has("reliability"), false, "an unset save stays unset");
  } finally { lobby.cancel(); }
});

test("NO TIME crosses as a marker, never as the synthetic back-of-grid time", () => {
  // A lap deleted for track limits is Infinity locally (quali-model's NO
  // TIME); the old sender posted the sheet's slow+1 filler as a real time.
  const sent = [];
  const rep = NetPlay.qualiReporters((type, d) => { sent.push(JSON.parse(JSON.stringify({ type, d }))); return true; }, () => true);
  assert.equal(rep.reportQuali("bravo:1", Infinity), true);
  assert.deepEqual(sent[0], { type: NetPlay.EV.QUALI, d: { driverId: "bravo:1", t: null, noTime: true } });
  const q = NetPlay.validQuali(sent[0].d);
  assert.equal(q.t, Infinity, "received as quali-model's own NO TIME value");
  assert.equal(q.noTime, true);
  // Without the marker an Infinity/null t is still junk.
  assert.equal(NetPlay.validQuali({ driverId: "x", t: null }), null);
  // End to end on a host: the guest's NO TIME lands as Infinity for its seat.
  const { G, s } = started("host");
  s.deliver("quali", { driverId: "drv1", t: null, noTime: true });
  assert.deepEqual(rec(G).quali, [{ driverId: "drv1", t: Infinity, noTime: true }]);
});

test("QualiNet: a peer entry never replaces the local player's time; NO TIME is kept", () => {
  const QualiNet = eval(src("js/race/quali-net.js") + ";QualiNet");
  const player = { driverId: "alpha:0", lastLap: 0, best: Infinity };
  const q = QualiNet.create({
    $: () => null, fmtTime: String, isQuali: () => false, getPlayer: () => player, getCars: () => [],
    openQuali: () => {}, applyPeerQuali: () => {}, getNetPlay: () => ({ rivalDriverIds: () => [] }), getNetLobby: () => null,
  });
  q.onPeerQuali({ driverId: "alpha:0", t: 30 });          // a spoof of OUR seat
  q.onPeerQuali({ driverId: "bravo:1", t: Infinity });    // a rival's NO TIME
  q.onPeerQuali({ driverId: "chase:0", t: 70 });
  const m = q.driven(80);
  assert.equal(m.get("alpha:0"), 80, "our own lap, never the peer's");
  assert.equal(m.get("bravo:1"), Infinity, "NO TIME reaches quali-model as Infinity");
  assert.equal(m.get("chase:0"), 70);
});

function qualiReportHarness(netPlay, netLobby, trace) {
  let time = 400;
  const QualiNet = vm.runInNewContext(src("js/race/quali-net.js") + ";QualiNet", {
    performance: { now() { throw new Error("reportLive throttles on the injected clock, not performance.now (#11698)"); } },
  }, { filename: absSrc("js/race/quali-net.js") });
  const q = QualiNet.create({
    getNetPlay() { trace.push("getNetPlay"); return netPlay; },
    getNetLobby() { trace.push("getNetLobby"); return netLobby; },
    now() { trace.push("clock"); return time; },
  });
  return { q, setTime(value) { time = value; } };
}

for (const [report, method, args, result] of [
  ["reportQuali", "reportQuali", ["alpha:0", Infinity], false],
  ["reportLive", "reportQualiLive", ["alpha:0", 15, 0.25], undefined],
]) {
  const reads = report === "reportLive"
    ? ["getNetPlay", "getNetLobby", "clock"] : ["getNetPlay", "getNetLobby"];

  test(`QualiNet ${report}: the active transport keeps its receiver, arity and return value`, () => {
    const trace = [];
    let calls = 0;
    const netPlay = {
      get active() {
        trace.push("active:get");
        return function () {
          trace.push("active:call");
          assert.equal(this, netPlay);
          assert.equal(arguments.length, 0);
          return true;
        };
      },
      get [method]() {
        trace.push("transport:get");
        return function (...sent) {
          trace.push("transport:call");
          calls++;
          assert.equal(this, netPlay);
          assert.deepEqual(sent, args);
          return result;
        };
      },
    };
    const netLobby = { get [method]() { throw new Error("the lobby must not be consulted"); } };
    const { q } = qualiReportHarness(netPlay, netLobby, trace);
    assert.equal(q[report](...args), result);
    assert.equal(calls, 1);
    assert.deepEqual(trace, [...reads, "active:get", "active:get", "active:call",
      "transport:get", "transport:get", "transport:call"]);
  });

  test(`QualiNet ${report}: an inactive or missing transport method can use the lobby`, () => {
    const trace = [];
    const netPlay = {
      active() { trace.push("active"); return true; },
      get [method]() { trace.push("transport:get"); return undefined; },
    };
    const netLobby = {
      get [method]() {
        trace.push("lobby:get");
        return function (...sent) {
          assert.equal(this, netLobby);
          assert.deepEqual(sent, args);
          trace.push("lobby:call");
          return result;
        };
      },
    };
    let harness = qualiReportHarness(netPlay, netLobby, trace);
    assert.equal(harness.q[report](...args), result);
    assert.deepEqual(trace.splice(0), [...reads, "active", "transport:get", "lobby:get", "lobby:get", "lobby:call"]);
    netPlay.active = () => { trace.push("inactive"); return false; };
    harness = qualiReportHarness(netPlay, netLobby, trace);
    assert.equal(harness.q[report](...args), result);
    assert.deepEqual(trace.splice(0), [...reads, "inactive", "lobby:get", "lobby:get", "lobby:call"]);
    harness = qualiReportHarness(null, null, trace);
    assert.equal(harness.q[report](...args), false);
    assert.deepEqual(trace, reads);
  });
}

test("QualiNet reportLive: the 400 ms throttle advances before a throwing sender can re-enter", () => {
  const trace = [];
  const senderError = new Error("send failed");
  const args = ["alpha:0", 15, 0.25];
  let sent = 0;
  const netPlay = {
    active() { trace.push("active"); return true; },
    reportQualiLive() {
      trace.push("send");
      if (++sent > 1) return true;
      assert.equal(q.reportLive(...args), false);
      throw senderError;
    },
  };
  const netLobby = { get reportQualiLive() { throw new Error("must not fall back after a throw"); } };
  const { q, setTime } = qualiReportHarness(netPlay, netLobby, trace);
  const reads = ["getNetPlay", "getNetLobby", "clock"];
  // A fresh session's first report is never throttled (#11698 R3: it used to start at 0 and drop t < 400).
  setTime(400);
  assert.throws(() => q.reportLive(...args), (error) => error === senderError);
  assert.deepEqual(trace.splice(0), [...reads, "active", "send", ...reads]);
  setTime(401);   // 1 ms after a send (even a throwing one) is inside the window
  assert.equal(q.reportLive(...args), false);
  assert.deepEqual(trace.splice(0), reads);
  assert.equal(q.reportLive(...args), false);
  setTime(799);
  assert.equal(q.reportLive(...args), false);
  assert.deepEqual(trace.splice(0), [...reads, ...reads]);
  setTime(800);
  assert.equal(q.reportLive(...args), true);
  assert.deepEqual(trace, [...reads, "active", "send"]);
});

function qualiGateHarness({ role = "host", rivals = ["beta:0"] } = {}) {
  const QualiNet = eval(src("js/race/quali-net.js") + ";QualiNet");
  const player = { driverId: "alpha:0", lastLap: 0, best: Infinity };
  const btn = { disabled: false, textContent: "" };
  let t = 1000;
  const timers = [];
  const reported = [];
  const lobby = { roomState: () => ({ role, peers: [] }), abortQuali() {}, reportQuali: (id, tt) => { reported.push([id, tt]); return true; } };
  const q = QualiNet.create({
    $: () => btn, fmtTime: String, isQuali: () => false, getPlayer: () => player, getCars: () => [],
    openQuali: () => {}, applyPeerQuali: () => {},
    getNetPlay: () => ({ rivalDriverIds: () => rivals }), getNetLobby: () => lobby,
    now: () => t,
    setTimeout: (fn, ms) => { timers.push({ fn, at: t + ms }); return timers.length; },
    clearTimeout: (h) => { if (timers[h - 1]) timers[h - 1].fn = null; },
  });
  const advance = (ms) => {
    t += ms;
    for (const k of timers) if (k.fn && k.at <= t) { const f = k.fn; k.fn = null; f(); }
  };
  return { q, btn, advance, reported };
}

test("QualiNet (NP-2): a silent rival cannot hold the gate past the cap", () => {
  const { q, btn, advance } = qualiGateHarness({ role: "guest" });
  q.arm(() => {});
  q.refreshQualiGate();
  assert.equal(q.waiting(), true, "held while the rival has no time");
  assert.equal(btn.disabled, true);
  advance(30000);
  assert.equal(q.waiting(), true, "a guest has no override before the cap");
  assert.equal(btn.disabled, true);
  advance(31000);   // timers re-evaluate the gate with no event arriving
  assert.equal(q.waiting(), false, "the cap opens the gate");
  assert.equal(btn.disabled, false, "the button is re-enabled by the timer, not only by an event");
  assert.match(btn.textContent, /TO THE GRID/);
  // The seat is gridded as NO TIME-less (absent from driven()), never as a fake lap.
  assert.equal(q.driven(80).has("beta:0"), false);
});

test("QualiNet (NP-2): the host can START ANYWAY early; a rival's lap still ends the wait", () => {
  const { q, btn, advance } = qualiGateHarness({ role: "host" });
  q.arm(() => {});
  q.refreshQualiGate();
  advance(5000);
  assert.equal(q.waiting(), true);
  assert.equal(q.canForce(), false, "too early");
  advance(11000);
  assert.equal(q.canForce(), true);
  assert.equal(q.waiting(), false, "host's q-go proceeds");
  assert.equal(btn.disabled, false);
  assert.equal(btn.textContent, "START ANYWAY");
  // A fresh arm() starts a new wait clock.
  q.arm(() => {});
  assert.equal(q.waiting(), true);
  q.onPeerQuali({ driverId: "beta:0", t: 75 });
  assert.equal(q.waiting(), false, "the lap arrived");
});

test("QualiNet: when the last rival posts, the gate wake-up timer is cleared", () => {
  const QualiNet = eval(src("js/race/quali-net.js") + ";QualiNet");
  const player = { driverId: "alpha:0", lastLap: 0, best: Infinity };
  const btn = { disabled: false, textContent: "" };
  let t = 1000, live = 0, cleared = 0;
  const timers = [];
  const q = QualiNet.create({
    $: () => btn, fmtTime: String, isQuali: () => false, getPlayer: () => player, getCars: () => [],
    openQuali: () => {}, applyPeerQuali: () => {},
    getNetPlay: () => ({ rivalDriverIds: () => ["beta:0"] }),
    getNetLobby: () => ({ roomState: () => ({ role: "guest", peers: [] }) }),
    now: () => t,
    setTimeout: (fn, ms) => { live++; timers.push({ fn, at: t + ms, dead: false }); return timers.length; },
    clearTimeout: (h) => { if (timers[h - 1] && !timers[h - 1].dead) { timers[h - 1].dead = true; timers[h - 1].fn = null; cleared++; live--; } },
  });
  q.arm(() => {});
  q.refreshQualiGate();
  assert.ok(live >= 1, "a wake-up timer arms while the gate holds");
  q.onPeerQuali({ driverId: "beta:0", t: 75 });
  assert.equal(q.waiting(), false, "the field is complete");
  assert.equal(live, 0, "no gate timer survives after the last rival posts");
  assert.ok(cleared >= 1);
  // A late tick from a cancelled timer must not re-arm or rewrite the button.
  const before = btn.textContent;
  for (const k of timers) if (k.fn) k.fn();
  assert.equal(live, 0);
  assert.equal(btn.textContent, before);
});

test("QualiNet: resetSoft clears peer times with the gate (hunt memory-leaks back)", () => {
  const QualiNet = eval(src("js/race/quali-net.js") + ";QualiNet");
  const player = { driverId: "alpha:0", lastLap: 0, best: Infinity };
  const q = QualiNet.create({
    $: () => ({ disabled: false, textContent: "" }), fmtTime: String, isQuali: () => false,
    getPlayer: () => player, getCars: () => [], openQuali: () => {}, applyPeerQuali: () => {},
    getNetPlay: () => ({ rivalDriverIds: () => ["beta:0"] }),
    getNetLobby: () => ({ roomState: () => ({ role: "guest", peers: [] }) }),
  });
  q.arm(() => {});
  q.onPeerQuali({ driverId: "beta:0", t: 75 });
  assert.equal(q.driven(0).get("beta:0"), 75, "precondition: a peer lap is held");
  q.resetSoft();
  assert.equal(q.driven(0), 0, "soft reset drops peer times so the next lobby starts empty");
});

test("QualiNet (NP-2): BACK before driving tells the room NO TIME", () => {
  const { q, reported } = qualiGateHarness({ role: "guest" });
  q.arm(() => {});
  q.resetOnBackWithAbort();
  assert.deepEqual(reported, [["alpha:0", Infinity]]);
});

// ── round 8: session-scoped state and the arming population ─────────────────

test("stop() clears the armed start — a quit mid-countdown must not leak into the next race", () => {
  // game.js clears netStart only when a countdown runs to COMPLETION, so a
  // friend race quit during the lights left a past-dated netStart behind and
  // the NEXT solo race lit all five lamps in one frame and skipped its
  // countdown. stop() owns the session's clock (it already nulls G.netNow);
  // the armed start is the same clock's state.
  const { G, net, s } = started("guest");
  s.deliver("start", { at: 12345, hold: 1.0 });
  assert.ok(G.netStart, "precondition: the guest armed the start");
  net.stop("local");
  assert.equal(G.netStart, null, "stop() must clear the armed start with the session");
});

test("a duplicate START after lights-out does not re-arm a past instant (NP-6)", () => {
  const { G, s } = started("guest");
  s.deliver("start", { at: 12345, hold: 1.0 });
  assert.ok(G.netStart, "precondition: armed");
  s.deliver("start", { at: 12345, hold: 1.0 });
  assert.ok(G.netStart, "a duplicate before lights-out is harmless");
  G.netStart = null;   // game.js: the countdown consumed it at lights-out
  s.deliver("start", { at: 12345, hold: 1.0 });
  assert.equal(G.netStart, null, "consumed means consumed");
});

test("a peer WITHOUT a grid slot cannot arm the start", () => {
  // armedPeers counts session ids while allArmed() compares against remotes
  // (wireId-keyed). A joiner that got no car (start()'s `if (!car) continue`)
  // still has a bound session — its ARMED alone used to satisfy allArmed()
  // and the host named lights-out while the SEATED peer was still building
  // its circuit: the skipped-countdown bug, reintroduced through the side
  // door. stubG(2) has exactly one free car, so peer 2 goes slotless.
  const G = stubG(2);
  const net = netOf(G);
  const seated = fakeSession(), slotless = fakeSession();
  const r = net.start({
    role: "host",
    session: seated,   // satisfies the no_transport gate; `sessions` wins below
    sessions: [{ id: 1, session: seated }, { id: 2, session: slotless }],
    peers: [{ id: 1, profile: null }, { id: 2, profile: null }],
  });
  assert.equal(r.ok, true, `host start must succeed: ${r.error || ""}`);
  assert.equal(net.hostStart(), true, "no one armed yet — the host waits");
  assert.equal(G.netStart, null, "precondition: the moment is not yet named");

  slotless.deliver("armed", {});
  assert.equal(G.netStart, null,
    "a slotless peer's ARMED must not name the moment while the seated peer builds");
  assert.deepEqual(seated.sent.filter((m) => m.t === "start"), [],
    "no START goes out on the slotless peer's word");

  seated.deliver("armed", {});
  assert.ok(G.netStart, "the SEATED peer's ARMED names the moment");
  assert.equal(seated.sent.filter((m) => m.t === "start").length, 1);
});

test("pickRemoteSlot keeps any-fallback only when profile is null", () => {
  const tagged = (n) => {
    const G = stubG(n);
    const ids = ["mclaren", "ferrari", "redbull"];
    for (let i = 1; i < G.cars.length; i++) {
      G.cars[i].team = { id: ids[(i - 1) % ids.length] };
      G.cars[i].seat = 0;
    }
    return G;
  };

  const Gany = tagged(4);
  const netAny = netOf(Gany);
  const ok = netAny.start({ role: "host", session: fakeSession() });
  assert.equal(ok.ok, true, `null profile must still seat any free car: ${ok.error || ""}`);
  assert.equal(netAny.status().slotFallback, "any");

  const Gmiss = tagged(4);
  const netMiss = netOf(Gmiss);
  const miss = netMiss.start({
    role: "host",
    session: fakeSession(),
    peerProfile: { team: "haas", driver: 0 },
  });
  assert.equal(miss.ok, false);
  assert.equal(miss.error, "no_slot");
  assert.equal(netMiss.status().slotFallback, "profile-miss");
});


test("strategy events require this race epoch and the sender's own car", () => {
  const G = stubG(3); G.track.def = { id: "monza" };
  const net = netOf(G), a = fakeSession(), b = fakeSession();
  net.start({ role: "host", session: a, sessions: [{id:"a",session:a},{id:"b",session:b}] });
  const model = a.sent.find(e => e.t === NetPlay.EV.MODEL).d;
  a.deliver(NetPlay.EV.MODEL, {...model, epoch:"peer-a"});
  b.deliver(NetPlay.EV.MODEL, {...model, epoch:"peer-b"});
  const data = {...NetPlay._test.strategyState({tyreWear:.7, pitState:"box"},1,"monza"),epoch:model.epoch};
  a.deliver(NetPlay.EV.STRATEGY,data);
  assert.equal(G.cars[1].tyreWear,.7);
  assert.equal(b.sent.filter(e=>e.t===NetPlay.EV.STRATEGY).at(-1).d.epoch,"peer-b");
  // #11875 m2: the epoch is spliced into the JSON; the object handed over is shared, not a per-receiver copy.
  const relayed = [a, b].map(s => s.sent.filter(e => e.t === NetPlay.EV.STRATEGY).at(-1));
  assert.equal(relayed[0].arg, relayed[1].arg, "one payload object for every receiver");
  assert.equal(relayed[0].arg.epoch, undefined, "no receiver's epoch is written into the shared object");
  assert.equal(relayed[0].d.epoch, "peer-a");
  a.deliver(NetPlay.EV.STRATEGY,{...data,wire:2});
  assert.equal(G.cars[2].tyreWear,undefined,"a guest cannot change another guest's tyres");
  a.deliver(NetPlay.EV.STRATEGY,{...data,wire:0});
  assert.equal(G.player.tyreWear,undefined,"a guest cannot change the host's tyres");
  a.deliver(NetPlay.EV.STRATEGY,{...data,epoch:"old-race",fields:{tyreWear:.1}});
  assert.equal(G.cars[1].tyreWear,.7,"same-track stale events are ignored");
  net.stop();
});

test("host AI strategy crosses real sessions with human state and survives host departure", () => {
  const host = poseG(3), guest = poseG(3);
  host.track.def = guest.track.def = { id: "monza" };
  host.gridPreOrdered = guest.gridPreOrdered = true;
  guest.cars[0].local = guest.cars[0].human = false;
  guest.cars[1].local = guest.cars[1].human = true; guest.player = guest.cars[1];
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0 });
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  const sent = [], guestSent = [];
  for (const [session, events] of [[hs, sent], [gs, guestSent]]) {
    const send = session.sendEvent.bind(session);
    session.sendEvent = (t, d, json) => { events.push({ t, d: typeof json === "string" ? JSON.parse(json) : d }); return send(t, d, json); };
  }
  const hn = netOf(host), gn = netOf(guest);
  hn.start({ role: "host", session: hs }); gn.start({ role: "guest", session: gs });
  const tyre = { id: "medium", code: "M", tread: 0, life: 0.9, colour: [0.9, 0.8, 0] };
  Object.assign(host.cars[0], { pitState: "box", pitStops: 1, tyreWear: 0.6 });
  Object.assign(host.cars[2], { s: 777, pitState: "box", pitArmed: true, pitT: 1.2, pitStops: 1,
    tyre, tyreStints: 2, tyreWear: 0.8, tyreWearF: 0.7, tyreWearR: 0.9, tyreLap0: 3 });
  for (let now = 10000; now <= 12000; now += 50) { hn.tick(now); gn.tick(now); }
  const ai = guest.cars[2];
  assert.equal(ai.s, 777, "the same real codec/session path still delivers AI poses");
  assert.equal(guest.cars[0].tyreWear, 0.6, "human strategy remains a positive control");
  assert.equal(guest.cars[0].pitState, "box");
  for (const key of ["pitState", "pitArmed", "pitT", "pitStops", "tyreStints", "tyreWear", "tyreWearF", "tyreWearR", "tyreLap0"]) {
    assert.equal(ai[key], host.cars[2][key], key);
  }
  assert.equal(ai.tyre.id, "medium");
  assert.equal(ai.tyre.life, 0.9);
  assert.equal(ai.tread, 0);
  assert.equal(gn.owns(ai), true, "the guest does not advance its own AI strategy");
  const strategies = sent.filter((e) => e.t === NetPlay.EV.STRATEGY);
  assert.deepEqual([...new Set(strategies.map((e) => e.d.wire))].sort(), [0, 1, 2], "AI strategy now accompanies the host's driver and the existing checked human relay");
  const receiverEpoch = guestSent.find((e) => e.t === NetPlay.EV.MODEL).d.epoch;
  assert.ok(strategies.every((e) => e.d.epoch === receiverEpoch), "every AI update is stamped for this receiver's race");
  hn.stop();
  gn.tick(12050); // loopback drains the reliable BYE before delivering the close
  assert.equal(gn.active(), false, "the real session's BYE hands back the host's field");
  assert.equal(gn.owns(ai), false);
  assert.equal(ai.pitStops, 1);
  assert.equal(ai.tyreWear, 0.8);
  assert.equal(ai.pitState, "box");
  assert.equal(ai.tyre.id, "medium", "local AI resumes with the host's fitted set");
  gn.stop();
});

test("AI strategy publishes on phase changes, bounded cadence, and every new receiver epoch", () => {
  const G = poseG(4); G.track.def = { id: "monza" };
  const net = netOf(G), s = stateSession();
  net.start({ role: "host", session: s });
  const model = s.sent.find((e) => e.t === NetPlay.EV.MODEL).d;
  s.deliver(NetPlay.EV.MODEL, { ...model, epoch: "first-receiver" });
  const ai = G.cars[2];
  let logReads = 0;
  Object.defineProperty(ai, "tyreLog", { get() { logReads++; return []; } });
  for (let now = 10000; now < 11000; now += 50) net.tick(now);
  const updates = () => s.sent.filter((e) => e.t === NetPlay.EV.STRATEGY && e.d.wire === 2);
  assert.equal(updates().length, 1, "stable AI strategy is not a frame-by-frame reliable event");
  assert.equal(logReads, 1, "stable frames never read/copy the stint history before the publish gate");
  assert.equal(s.sent.some((e) => e.t === NetPlay.EV.STRATEGY && e.d.wire === 1), false,
    "the AI publisher never simulates or publishes a connected human owner's strategy");
  Object.assign(ai, { pitState: "box", pitStops: 1, tyreStints: 1, tyreWear: 0.4 });
  net.tick(10975);
  assert.equal(updates().length, 2, "a pit phase change is sent before the one-second deadline");
  assert.equal(updates().at(-1).d.fields.pitStops, 1);
  ai.tyreWear = 0.5;
  net.tick(11000); net.tick(11500);
  assert.equal(updates().length, 2, "continuous wear waits for the bounded cadence");
  net.tick(11975);
  assert.equal(updates().length, 3);
  assert.equal(updates().at(-1).d.fields.tyreWear, 0.5);
  assert.equal(updates().at(-1).d.tyreLog, undefined, "the 1 Hz refresh carries scalars only, never the stint history");
  assert.equal(updates().at(-1).d.tyre, undefined, "…nor the fitted set, which only a phase changes");
  s.deliver(NetPlay.EV.MODEL, { ...model, epoch: "late-receiver" });
  net.tick(12000);
  const late = updates().at(-1).d;
  assert.equal(updates().length, 4, "a new epoch receives AI state immediately");
  assert.equal(late.epoch, "late-receiver");
  const guest = poseG(4); guest.track.def = { id: "monza" };
  const gn = netOf(guest), gs = stateSession();
  gn.start({ role: "guest", session: gs });
  const epoch = gs.sent.find((e) => e.t === NetPlay.EV.MODEL).d.epoch;
  gs.deliver(NetPlay.EV.STRATEGY, { ...late, epoch });
  assert.equal(guest.cars[2].pitState, "box");
  assert.equal(guest.cars[2].tyreWear, 0.5, "a late-bound receiver initializes without a local pit simulation");
  ai.pitFitted = true; net.tick(12025);
  assert.equal(updates().length, 5, "service completion within the same box phase publishes immediately");
  ai.pitNext = { id: "hard", code: "H", life: 1.05, tread: 0 }; net.tick(12050);
  assert.equal(updates().length, 6, "a new pending compound publishes before the one-second deadline");
  ai.compoundShortAtFinish = true; net.tick(12075);
  assert.equal(updates().length, 7, "the flag-time compliance snapshot is an immediate phase change");
  assert.equal(logReads, 6, "history is copied once per FULL publication (phase or epoch), never on the 1 Hz refresh");
  net.stop(); gn.stop();
});

test("AI strategy rejects stale epochs, bad models/tracks, wrong hosts, and guest forgeries", () => {
  const G = poseG(4); G.track.def = { id: "monza" };
  const net = netOf(G), host = fakeSession(), forged = fakeSession();
  net.start({ role: "guest", session: host, sessions: [{ id: "host", session: host }, { id: "wrong", session: forged }],
    peers: [{ id: "host" }] });
  const epoch = host.sent.find((e) => e.t === NetPlay.EV.MODEL).d.epoch;
  const data = { ...NetPlay._test.strategyState({ pitState: "box", pitStops: 1, tyreWear: 0.7 }, 2, "monza"), epoch };
  forged.deliver(NetPlay.EV.STRATEGY, data);
  assert.equal(G.cars[2].pitStops, undefined, "a non-host connection cannot speak for AI");
  for (const altered of [{ epoch: "old-race" }, { track: "suzuka" }, { physics: "old-physics" }, { version: -1 }, { wire: 0 }]) {
    host.deliver(NetPlay.EV.STRATEGY, { ...data, ...altered });
    assert.equal(G.cars[2].pitStops, undefined, JSON.stringify(altered));
  }
  assert.equal(G.player.pitStops, undefined, "host strategy cannot overwrite the local driver");
  host.deliver(NetPlay.EV.STRATEGY, data);
  assert.equal(G.cars[2].pitStops, 1, "the connected host's valid current update is accepted");
  const hostG = poseG(4); hostG.track.def = { id: "monza" };
  const hn = netOf(hostG), a = fakeSession(), b = fakeSession();
  hn.start({ role: "host", session: a, sessions: [{ id: "a", session: a }, { id: "b", session: b }] });
  const hostEpoch = a.sent.find((e) => e.t === NetPlay.EV.MODEL).d.epoch;
  for (const wire of [0, 2, 3]) a.deliver(NetPlay.EV.STRATEGY, { ...data, epoch: hostEpoch, wire });
  assert.equal(hostG.cars[0].pitStops, undefined);
  assert.equal(hostG.cars[2].pitStops, undefined, "a guest cannot update another human");
  assert.equal(hostG.cars[3].pitStops, undefined, "a guest cannot update host AI");
  a.deliver(NetPlay.EV.STRATEGY, { ...data, epoch: hostEpoch, wire: 1 });
  assert.equal(hostG.cars[1].pitStops, 1, "the guest's own human strategy still works");
  net.stop(); hn.stop();
});

test("strategy service extensions validate atomically, stay bounded, and accept legacy v1", () => {
  const record = { id: "medium", code: "M", life: 0.74, tread: 0, colour: [1, 0.8, 0], mods: { speed: 0.92, arbitrary: {} } };
  const row = { id: "soft", code: "S", colour: [1, 0, 0], lap0: 1, lap1: null };
  const source = { tyre: record, tyreClass: "medium", tyreLog: [row], pitState: "box", pitFitted: true,
    pitNext: null, tyreStints: 2, tyreWear: 0.2, tyrePhysicalOffset: 1.5, tyreLapAdj: 1, compoundShortAtFinish: true };
  const data = NetPlay._test.strategyState(source, 2, "monza");
  assert.equal(data.tyre.mods.arbitrary, undefined);
  source.tyre.colour[0] = 0; source.tyreLog[0].code = "W";
  assert.equal(data.tyre.colour[0], 1); assert.equal(data.tyreLog[0].code, "S", "published records own their bounded history");
  for (const altered of [{ pitFitted: 1 }, { pitNext: {} }, { tyreClass: "unknown" }, { tyreLog: {} },
    { tyreLog: [{ ...row, lap0: -1 }] }, { tyreLog: Array(257).fill(row) }, { compoundShortAtFinish: 1 }, { tyrePhysicalOffset: Infinity }]) {
    const car = { tyreWear: 0.8, pitNext: record, tyreLog: [row] }, old = JSON.stringify(car);
    assert.equal(NetPlay._test.applyStrategy(car, { ...data, ...altered }), false);
    assert.equal(JSON.stringify(car), old, "invalid extension rejects before telemetry changes");
  }
  const car = { pitFitted: false, pitNext: record, tyreLog: [row] };
  assert.equal(NetPlay._test.applyStrategy(car, data), true);
  assert.equal(car.pitFitted, true); assert.equal(car.pitNext, null); assert.equal(car.tyreClass, "medium");
  assert.equal(car.tyrePhysicalOffset, 1.5); assert.equal(car.tyreLapAdj, 1); assert.equal(car.compoundShortAtFinish, true);
  const legacy = { version: data.version, physics: data.physics, fields: { tyreWear: 0.4 }, pitState: "box", pitArmed: false };
  assert.equal(NetPlay._test.applyStrategy(car, legacy), true);
  assert.equal(car.tyreWear, 0.4); assert.equal(car.pitFitted, true); assert.deepEqual(car.tyreLog, data.tyreLog);
  const long = Array.from({ length: 1000 }, (_, i) => ({ ...row, code: i === 0 ? "I" : i === 1 ? "H" : "S", lap0: i, lap1: i + 1 }));
  const bounded = NetPlay._test.strategyState({ tyreLog: long }, 2, "monza");
  assert.ok(bounded.tyreLog.length <= 256);
  assert.deepEqual([...new Set(bounded.tyreLog.map(e => e.code))], ["I", "H", "S"], "older compound evidence survives bounded history");
  assert.equal(bounded.tyreLog.at(-1).lap1, 1000);
});

test("a real PitLane stop handed back before or after fitting matches uninterrupted service", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const game = await createGame({ track: "bahrain", carMeshes: false, storage: { tyreWear: "real" } });
  try {
    const N = vm.runInContext("NetPlay", game.ctx), S = vm.runInContext("NetSession", game.ctx);
    const T = vm.runInContext("NetTransport", game.ctx), regs = vm.runInContext("SportingRegs", game.ctx);
    for (const phase of ["before-fit", "after-fit", "post-flag-fit"]) {
      await game.race("bahrain", "day", "dry", { laps: 10 });
      game.apex.go();
      const G = game.G, net = G.netPlay;
      G.tyres.setLevel("real");
      const [ta, tb] = T.loopback({ latencyMs: 0 });
      const sender = S.create({ transport: ta }), receiver = S.create({ transport: tb });
      let epoch;
      const send = receiver.sendEvent.bind(receiver);
      receiver.sendEvent = (t, d) => { if (t === N.EV.MODEL) epoch = d.epoch; return send(t, d); };
      assert.equal(net.start({ role: "guest", session: receiver }).ok, true);
      const ai = G.cars.find(c => !c.human && net.owns(c)), wire = G.wireId(ai);
      const host = { ...ai, tyreLog: [], pitState: "lane", pitArmed: true, pitStops: 0,
        pitNext: G.tyres.classRecord("medium"), tyreClass: "soft", tyreStints: 0, lap: 4, speed: 0 };
      const info = G.pits.info(host);
      host.s = G.wrapS(host.s + info.boxM - info.atM); host.x = G.pits.info(host).laneX;
      host.prog = 3 * G.track.total + host.s;
      G.tyres.fit(host, G.tyres.classRecord("soft")); G.pits.update(host, 1 / 60);
      assert.equal(host.pitState, "box"); assert.equal(host.pitFitted, false);
      const beforeFit = { ...N._test.strategyState(host, wire, "bahrain"), epoch };
      if (phase !== "before-fit") {
        for (let i = 0; i < 180 && !host.pitFitted; i++) G.pits.update(host, 1 / 60);
        assert.equal(host.pitFitted, true); assert.equal(host.tyre.code, "M");
        host.tyreWear = host.tyreWearF = host.tyreWearR = 0.2;
      }
      host.compoundShortAtFinish = phase === "post-flag-fit" ? true : null;
      // Deliberately make the guest's defaults disagree with the host.
      Object.assign(ai, { s: host.s, prog: host.prog, x: host.x, lap: host.lap, tyreClass: "hard", pitFitted: false,
        pitNext: G.tyres.classRecord("hard"), compoundShortAtFinish: null });
      sender.pump(1000); net.tick(1000);
      assert.equal(sender.sendEvent(N.EV.STRATEGY, beforeFit), true);
      sender.pump(1010); net.tick(1010);
      assert.equal(ai.pitFitted, false); assert.equal(ai.pitNext.code, "M"); assert.equal(ai.tyreStints, 1);
      if (phase !== "before-fit") {
        assert.equal(sender.sendEvent(N.EV.STRATEGY, { ...N._test.strategyState(host, wire, "bahrain"), epoch }), true);
        sender.pump(1015); net.tick(1015);
        assert.equal(ai.pitNext, null, "newer fitted state replaces the old pending choice");
      }
      assert.equal(ai.pitT, host.pitT); assert.equal(ai.pitFitted, host.pitFitted);
      assert.equal(ai.tyreClass, "soft");
      assert.deepEqual(Array.from(ai.tyreLog, e => e.code), Array.from(host.tyreLog, e => e.code));
      assert.equal(net.owns(ai), true);
      const currentLog = ai.tyreLog, wear = ai.tyreWear;
      const latest = { ...N._test.strategyState(host, wire, "bahrain"), epoch };
      sender.sendEvent(N.EV.STRATEGY, { ...latest, pitFitted: "false", fields: { tyreWear: 0.99 } });
      sender.pump(1016); net.tick(1016);
      assert.equal(ai.tyreWear, wear, "malformed JSON service state cannot partially update wear");
      assert.equal(ai.tyreLog, currentLog);
      const legacy = { version: latest.version, physics: latest.physics, epoch, wire, track: "bahrain", fields: latest.fields,
        tyre: latest.tyre, tread: latest.tread, pitState: latest.pitState, pitArmed: latest.pitArmed };
      sender.sendEvent(N.EV.STRATEGY, legacy); sender.pump(1017); net.tick(1017);
      assert.equal(ai.tyreLog, currentLog, "legacy v1 JSON preserves optional history and service state");
      assert.equal(ai.pitFitted, host.pitFitted);
      sender.close(); net.tick(1020);
      assert.equal(net.active(), false); assert.equal(net.owns(ai), false);
      const sample = c => ({ tyre: c.tyre.code, wear: c.tyreWear, stints: c.tyreStints, stops: c.pitStops,
        fitted: c.pitFitted, pit: c.pitState, log: Array.from(c.tyreLog, e => [e.code, e.lap0, e.lap1]) });
      G.pits.update(ai, 1 / 60); G.pits.update(host, 1 / 60);
      assert.deepEqual(sample(ai), sample(host), phase + ": the first adopted tick cannot repeat a fit");
      for (let i = 0; i < 240 && host.pitState === "box"; i++) { G.pits.update(ai, 1 / 60); G.pits.update(host, 1 / 60); }
      assert.deepEqual(sample(ai), sample(host), phase + ": the uninterrupted and adopted stops agree");
      assert.equal(ai.tyre.code, "M"); assert.equal(ai.tyreStints, 2); assert.equal(ai.pitStops, 1);
      assert.equal(ai.tyreWear, phase === "before-fit" ? 0 : 0.2);
      ai.finished = true;
      // compoundVerdict stays module-local; applyCompoundRule owns the public surface.
      regs.applyCompoundRule([ai], { applies: true });
      assert.equal(ai.dsq || null, phase === "post-flag-fit" ? "one dry compound" : null,
        "the frozen flag verdict survives independently of later service history");
      net.stop();
    }
  } finally { game.close(); }
});

// ---- the HOST's AI retires on the guest too ------------------------------
// Bug hunt 2026-10-05 G5. retireCar reported only the LOCAL car, so a guest
// posed a host-retired AI as running: it counted in the guest's order and
// contact, the sheet printed "0 pts" for a DNF, and after the host left the
// guest's own AI drove the parked car off the wall.
function guestWithHostAi() {
  const G = stubG(3);                                  // 0 = us, 1 = the host's human, 2 = the host's AI
  const retired = [];                                  // what retireCar was handed (not a G member)
  G.retireCar = (c, why) => { c.retired = true; c.dnf = why; retired.push(c.code); };
  const net = netOf(G);
  const s = fakeSession();
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  return { G, net, s, ai: G.cars[2], retired };
}

test("a GUEST parks the host's AI when the host reports its retirement", () => {
  const { net, s, ai, retired } = guestWithHostAi();
  assert.equal(net.owns(ai), true, "precondition: the host's AI is posed from the wire");
  const epoch = (s.sent.find((e) => e.t === "model" || e.t === NetPlay.EV.MODEL) || {}).d?.epoch;
  s.deliver("lap", { lap: 4, time: null, best: null, code: ai.code, driverId: ai.driverId, retired: "engine", invalid: true, epoch });
  assert.equal(ai.retired, true, "retired on the guest as on the host");
  assert.equal(ai.dnf, "engine");
  assert.deepEqual(retired, [ai.code], "through retireCar: parked and announced once");
  s.deliver("lap", { lap: 4, time: null, best: null, code: ai.code, driverId: ai.driverId, retired: "engine", invalid: true });
  assert.deepEqual(retired, [ai.code], "a repeat changes nothing");
  s.disconnect("transport");
  assert.equal(ai.retired, true, "after the host leaves the car stays out (updateCar never drives a retirement)");
});

test("a HOST ignores a guest's claim that one of the host's AI retired", () => {
  const G = stubG(3);
  G.retireCar = () => { throw new Error("a guest cannot retire the host's AI"); };
  const net = netOf(G);
  const s = fakeSession();
  assert.equal(net.start({ role: "host", session: s }).ok, true);
  const ai = G.cars.find((c) => !c.human);
  s.deliver("lap", { lap: 4, time: null, best: null, code: ai.code, driverId: ai.driverId, retired: "engine", invalid: true });
  assert.equal(!!ai.retired, false);
});

// ---- a finish is the OWNER's crossing, a retirement the owner's word -------
// Bug hunt 2026-09-28. A LAPPED car is flagged out at a lap BELOW lapsTarget
// (RaceControl.lineTransition) and reports its `fin` with that lap; the
// receiver gated the finish on `lap > lapsTarget`, so the fin sat in _nFin
// for good and finishDelay held the other screen to the 360 s/lap hard cap.
test("a lapped rival's finish (fin at a lap below the target) finishes it on the other peer", () => {
  const { G, s } = started("host");
  G.lapsTarget = 3; G.raceT = 100;
  G.player.finished = true; G.player.lap = 4;           // the host has already raised the flag
  const rival = G.cars[1];
  rival.lap = 2;                                       // its pose: on lap 2, flagged out at this crossing
  s.deliver("lap", { lap: 2, time: null, best: null, code: "D1", fin: 99.5, invalid: true });
  assert.equal(rival.finished, true, "the owner's crossing lap is the finishing crossing");
  assert.equal(rival.finishT, 99.5);
  assert.equal(rival._nFin, null);
});

test("a fin ahead of the pose waits for the pose to reach THAT lap, not the target", () => {
  const { G, s } = started("host");
  G.lapsTarget = 3; G.raceT = 100;
  G.player.finished = true; G.player.lap = 4;
  const rival = G.cars[1];
  rival.lap = 1;                                       // the pose trails the crossing by the interp delay
  s.deliver("lap", { lap: 2, time: null, best: null, code: "D1", fin: 99.5, invalid: true });
  assert.equal(!!rival.finished, false, "not yet: the drawn car has not crossed");
  assert.equal(rival._nFin, 99.5);
  assert.equal(rival._nFinLap, 2, "…and it is lap 2 it waits for, not lapsTarget + 1");
});

test("a full-distance finish still needs the pose past the target, as before", () => {
  const { G, s } = started("host");
  G.lapsTarget = 3; G.raceT = 200;
  const rival = G.cars[1];
  rival.lap = 3;
  s.deliver("lap", { lap: 4, time: 90, best: 90, code: "D1", fin: 199.8 });
  assert.equal(!!rival.finished, false);
  assert.equal(rival._nFinLap, 4);
  rival.lap = 4;
  s.deliver("lap", { lap: 4, time: null, best: null, code: "D1", fin: 199.8, invalid: true });
  assert.equal(rival.finished, true);
});

test("a rival's retirement arrives on the LAP event and parks it as retired, once", () => {
  // Nothing carried it: the 13 B snapshot has no flag, so a retired rival
  // stood "still running" and the other screen waited for the hard cap.
  const { G, s } = started("host");
  G.lapsTarget = 3; G.raceT = 50;
  const rival = G.cars[1];
  s.deliver("lap", { lap: 1, time: null, best: null, code: "D1", retired: "engine", invalid: true });
  assert.equal(rival.retired, true);
  assert.equal(rival.dnf, "engine");
  s.deliver("lap", { lap: 1, time: null, best: null, code: "D1", fin: 49.9, invalid: true });
  assert.equal(!!rival.finished, false, "a retired car does not also finish");
  const other = started("host");
  other.G.lapsTarget = 3;
  other.s.deliver("lap", { lap: 1, code: "D1", retired: 12, invalid: true });
  assert.equal(!!other.G.cars[1].retired, false, "a retirement is a reason string, nothing else");
});

test("a rival handed back to the AI does not time the rest of its lap as a whole one", () => {
  // While net-owned the car skipped updateCar, so lapTime never ran: the AI's
  // first crossing after a handback timed the REMAINING part of the lap as a
  // whole one — a 25 s "fastest lap" for a rival that had left.
  const { G, s } = started("guest");
  const rival = G.cars[1];
  rival.lapTime = 0; rival._secT0 = 0;
  s.disconnect("transport");
  assert.equal(rival.incidentInvalidLap, true, "the lap in progress is untimed");
  assert.equal(rival.lapTime, 0);
  assert.equal(rival._secT0, null);
});

test("a stale disconnect reason does not outlive the race: stop() on an inactive session forgets it", () => {
  const { net, s } = started("guest");
  s.disconnect("transport");
  assert.equal(net.status().reason, "transport", "during THIS race the pause menu may say so");
  assert.equal(net.stop("local"), false, "nothing to stop…");
  assert.equal(net.status().reason, null, "…but the next solo race must not read 'Disconnected'");
});

// stop() closes sockets after active=false. Real NetSession.close() fires
// onClose("local") synchronously; that used to re-enter stop("local") while
// inactive, clear lastReason, and fire onStop — so a mid-race BYE restored
// the guest's lobby rules (restoreOwnRules) and erased the disconnect reason.
// Transport drops delete the session before stop() and never hit this path;
// the old fakeSession.close() also never fired onClose, so the suite missed it.
test("a mid-race BYE keeps lastReason and does not fire onStop (race continues offline)", () => {
  for (const role of ["guest", "host"]) {
    const G = stubG();
    const net = netOf(G);
    const s = fakeSession();
    let onStopCalls = 0;
    assert.equal(net.start({ role, session: s, onStop: () => { onStopCalls++; } }).ok, true);
    s.deliver("bye", {});
    assert.equal(net.active(), false, `${role}: nobody is on the line`);
    assert.equal(net.status().active, role === "host", `${role}: a host races on alone (#16213 m4); a guest's session ends`);
    assert.equal(net.status().reason, "bye", `${role}: the clean leave reason must survive stop()→close()`);
    assert.equal(onStopCalls, 0, `${role}: onStop is local-quit only; a peer BYE keeps racing with AI`);
    assert.equal(G.cars[1].human, false, `${role}: the rival returns to AI`);
  }
  // Host with another guest still racing: close() reports "local", but the
  // leave was clean — reason must stay "bye" while active remains true.
  const G = stubG(3);
  const net = netOf(G);
  const sA = fakeSession(), sB = fakeSession();
  let onStopCalls = 0;
  assert.equal(net.start({
    role: "host", session: sA, onStop: () => { onStopCalls++; },
    sessions: [{ id: "a", session: sA }, { id: "b", session: sB }],
  }).ok, true);
  sA.deliver("bye", {});
  assert.equal(net.active(), true, "one of two guests leaving does not end the race");
  assert.equal(net.status().reason, "bye");
  assert.equal(onStopCalls, 0);
  assert.equal(sB.sent.some((m) => m.t === "left"), true);
});

// Live-confirmed (js-debugger, 2026-10-16): the BYE handler closes the leaver,
// close() fires onClose("local") synchronously, and the LEFT the other guests
// received said why:"local" for a clean leave.
test("a guest BYE tells the other guests why:\"bye\", not the close() artefact \"local\"", () => {
  const G = stubG(3);
  const net = netOf(G);
  const sA = fakeSession(), sB = fakeSession();
  assert.equal(net.start({
    role: "host", session: sA,
    sessions: [{ id: "a", session: sA }, { id: "b", session: sB }],
  }).ok, true);
  sA.deliver("bye", {});
  const left = sB.sent.filter((m) => m.t === "left");
  assert.equal(left.length, 1, "the remaining guest is told once");
  assert.equal(left[0].d.why, "bye");
  assert.equal(net.status().reason, "bye");
});

// Same close() artefact on the host's incompatible-build drop (found while fixing the BYE one).
test("dropping one incompatible guest tells the others why:\"incompatible_physics\", not \"local\"", () => {
  const G = stubG(3);
  const net = netOf(G);
  const sA = fakeSession(), sB = fakeSession();
  assert.equal(net.start({
    role: "host", session: sA,
    sessions: [{ id: "a", session: sA }, { id: "b", session: sB }],
  }).ok, true);
  sA.deliver("model", { physics: "not-this-build", strategy: -1 });
  assert.equal(net.active(), true, "one incompatible guest does not end the race");
  const left = sB.sent.filter((m) => m.t === "left");
  assert.equal(left.length, 1);
  assert.equal(left[0].d.why, "incompatible_physics");
});

test("a local stop fires onStop once and keeps reason local through socket teardown", () => {
  const G = stubG();
  const net = netOf(G);
  const s = fakeSession();
  let onStopCalls = 0;
  assert.equal(net.start({ role: "guest", session: s, onStop: () => { onStopCalls++; } }).ok, true);
  assert.equal(net.stop("local"), true);
  assert.equal(onStopCalls, 1, "restoreOwnRules runs once for a deliberate local quit");
  assert.equal(net.status().reason, "local", "close()'s onClose(local) must not clear the stop reason");
});

// ---- the own-car snapshot is stamped when its POSE is, not when the frame is ----
// netPlay.tick runs BEFORE the frame's physics steps, so the pose it publishes
// is last frame's. Stamped `now`, every rival drew us 16–33 ms (a metre or more
// at speed) behind where we actually were (bug hunt 2026-09-28).
test("the published snapshot carries the pose time the game loop hands in", () => {
  const G = stubG();
  const net = netOf(G);
  const s = fakeSession();
  const ticks = [];
  s.sendState = (bytes) => { const d = NetSnapshot.decodeSnapshot(bytes); if (d) ticks.push(d.tick); return true; };
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  net.tick(10000, 9978);                         // pose 22 ms old: last frame's physics
  assert.deepEqual(ticks, [9978], "stamped with the pose time");
  net.tick(20000);                               // a test pumping by hand: the pose is `now`
  assert.deepEqual(ticks.slice(1), [20000]);
  net.tick(30000, 30050);                        // from the future: not a clock we trust
  net.tick(40000, 39000);                        // a second old: a stall, not last frame
  assert.deepEqual(ticks.slice(2), [30000, 40000], "out-of-bounds pose times fall back to the frame");
});

// ---- L8-e netcode polish: arrival stamps, a fixed 20 Hz, one relay datagram per guest ----
function stateSession() {
  const s = fakeSession();
  s.states = [];
  s.onSnapshot = function (fn) { this._snap = fn; return this; };
  // Tests still hand this double encoded bytes. Decode here, the way the
  // removed NetPlay byte fallback used to, then deliver a snapshot.
  s._state = function (bytes, at) { this._snap(NetSnapshot.decodeSnapshot(bytes), at); };
  s.sendState = function (bytes) { this.states.push(NetSnapshot.decodeSnapshot(bytes)); return true; };
  s.feed = function (tick, id, car, at) { this._state(NetSnapshot.encodeSnapshot(tick, [{ id, car }]), at); };
  return s;
}
function poseG(n) {
  if (!globalThis.Tracks.sample) globalThis.Tracks.sample = (_t, _s, out) => { out.t[0] = 0; out.t[2] = 1; return out; };
  const G = stubG(n);
  G.lapsTarget = 5; G.raceT = 10;
  G.worldFromTrack = (sv, x) => ({ x, y: 0, z: sv, nx: 0, nz: 1 });
  return G;
}
const lapPose = (sv) => ({ s: sv, x: 0, head: 0, speed: 60, gear: 5, lap: 1 });

test("the host relays every other guest's car in ONE aged datagram per guest, each with its own stamp", () => {
  const G = poseG(4);
  const net = netOf(G);
  const ss = { a: stateSession(), b: stateSession(), c: stateSession() };
  assert.equal(net.start({ role: "host", session: ss.a,
    sessions: Object.entries(ss).map(([id, session]) => ({ id, session })),
    peers: [{ id: "a" }, { id: "b" }, { id: "c" }] }).ok, true);
  // a → cars[1], b → cars[2], c → cars[3] (pickRemoteSlot walks the grid in order).
  let t = 10_000;
  for (let k = 0; k < 12; k++, t += 50) {
    for (const s of Object.values(ss)) s.states.length = 0;
    ss.a.feed(t - 30, 1, lapPose(100 + k), t - 10);
    ss.b.feed(t - 70, 2, lapPose(200 + k), t - 10);
    ss.c.feed(t - 50, 3, lapPose(300 + k), t - 10);
    G.netNow = t;
    net.tick(t);
  }
  for (const [name, own] of [["a", 1], ["b", 2], ["c", 3]]) {
    const got = ss[name].states;
    const relays = got.filter((p) => p && p.type === NetSnapshot.TYPE_AGED);
    assert.equal(relays.length, 1, `guest ${name}: one relay datagram per publish, not one per car`);
    assert.deepEqual(relays[0].cars.map((c) => c.id).sort(), [0, 1, 2, 3].filter((i) => i !== own),
      `guest ${name}: the host and every OTHER guest, never its own car`);
    assert.equal(got.length, 1, `guest ${name}: ONE datagram, the host's own car inside the relay (was own + relay, before that 1 + 2)`);
    assert.equal(relays[0].cars.find((c) => c.id === 0).age, 0, `guest ${name}: the host's car is the newest pose (age 0)`);
  }
  net.stop();
});

test("the host stops relaying a rival that has gone quiet instead of stamping its frozen pose fresh (NP-5)", () => {
  const G = poseG(4);
  const net = netOf(G);
  const ss = { a: stateSession(), b: stateSession(), c: stateSession() };
  assert.equal(net.start({ role: "host", session: ss.a,
    sessions: Object.entries(ss).map(([id, session]) => ({ id, session })),
    peers: [{ id: "a" }, { id: "b" }, { id: "c" }] }).ok, true);
  // Relayed RIVALS: the host's own car (id 0) rides the same packet since perf hunt 9.
  const relayedIds = (s) => s.states.filter((p) => p && p.type === NetSnapshot.TYPE_AGED).flatMap((p) => p.cars.map((c) => c.id)).filter((id) => id !== 0);
  let t = 10_000;
  for (let k = 0; k < 12; k++, t += 50) {
    ss.a.feed(t - 30, 1, lapPose(100 + k), t - 10);
    ss.b.feed(t - 70, 2, lapPose(200 + k), t - 10);
    ss.c.feed(t - 50, 3, lapPose(300 + k), t - 10);
    G.netNow = t; net.tick(t);
  }
  // c goes silent; a and b keep talking. Its frozen pose must not ride
  // the relay, even after fallback AI crosses and claims the target lap.
  const last = t;
  for (let k = 0; k < 64; k++, t += 50) {
    ss.a.feed(t - 30, 1, lapPose(120 + k), t - 10);
    ss.b.feed(t - 70, 2, lapPose(220 + k), t - 10);
    for (const s of Object.values(ss)) s.states.length = 0;
    G.netNow = t; net.tick(t);
    if (t - last >= 700) {
      if (t - last > 2100) { G.cars[3].lap = G.lapsTarget + 1; G.cars[3].s = 5; }
      assert.deepEqual(relayedIds(ss.a), [2], "a hears b, never the silent c");
      assert.deepEqual(relayedIds(ss.b), [1], "b hears a, never the silent c");
    }
  }
  net.stop();
});

test("the host relays nothing for a guest it has not heard, then its real pose and brakes (#16477)", () => {
  const G = poseG(4);
  const net = netOf(G);
  const ss = { a: stateSession(), b: stateSession() };
  assert.equal(net.start({ role: "host", session: ss.a,
    sessions: Object.entries(ss).map(([id, session]) => ({ id, session })), peers: [{ id: "a" }, { id: "b" }] }).ok, true);
  const seen = (s, id) => s.states.flatMap((p) => p.cars).filter((c) => c.id === id);
  const run = (from, n, feedB) => {
    let t = from;
    for (let k = 0; k < n; k++, t += 50) {
      ss.a.feed(t - 30, 1, { ...lapPose(100 + k), brakeDemand: 1 }, t - 10);
      if (feedB) ss.b.feed(t - 30, 2, lapPose(200 + k), t - 10);
      G.netNow = t; net.tick(t);
    }
    return t;
  };
  const t = run(10_000, 20, false);
  assert.deepEqual(seen(ss.a, 2), [], "b has not spoken: the host's own guess at its pose stays home");
  assert.ok(seen(ss.b, 1).length > 10, "a, heard, is relayed");
  assert.equal(seen(ss.b, 1).at(-1).braking, true, "with the brakes it sent");
  run(t, 20, true);
  const b = seen(ss.a, 2);
  assert.ok(b.length > 10, "b is relayed once it has spoken");
  assert.ok(b.every((c) => c.s >= 199 && c.s < 225), `only real poses: ${b.map((c) => c.s)}`);
  net.stop();
});

test("poseRemote samples the spline once per pose: the world position's sample feeds the yaw (perf hunt 9)", () => {
  const G = poseG(3);
  const orig = globalThis.Tracks.sample;
  let samples = 0;
  globalThis.Tracks.sample = (t, sv, out) => { samples++; return orig(t, sv, out); };
  // The real façade (game.js worldFromTrack) fills `out` with the sample at s when the caller hands one in.
  G.worldFromTrack = (sv, x, out) => { samples++; if (out) orig(null, sv, out); return { x, z: sv }; };
  try {
    const net = netOf(G);
    const s = stateSession();
    assert.equal(net.start({ role: "guest", session: s }).ok, true);
    let poses = 0;
    for (let k = 0; k < 20; k++) {
      const tick = 10_000 + k * 50;
      s.feed(tick, 1, lapPose(100 + k), tick + 30);
      G.netNow = tick + 130; samples = 0; net.tick(tick + 130);
      if (G.cars[1].s > 0) { poses++; assert.equal(samples, 1, "one sample per posed remote per tick (was 2)"); }
    }
    assert.ok(poses > 10, "the remote was posed: " + poses);
    assert.ok(Math.abs(G.cars[1].yawVis) < 1e-9, "yaw from the shared sample (tangent +z, head 0)");
    net.stop();
  } finally { globalThis.Tracks.sample = orig; }
});

test("a guest poses each entry of an aged relay at ITS OWN stamp (tick − age)", () => {
  const G = poseG(3);
  const net = netOf(G);
  const s = stateSession();
  // A guest seats the host and the relayed second guest (the lobby's roster).
  assert.equal(net.start({ role: "guest", session: s, peers: [{ id: "peer" }, { id: "g2" }] }).ok, true);
  // The host relays cars 1 and 2 posed 0 and 40 ms before the header tick;
  // the packet lands at 5010. Each entry's lag is arrival − ITS OWN stamp.
  s._state(NetSnapshot.encodeAged([
    { id: 1, car: lapPose(100), at: 5000 }, { id: 2, car: lapPose(200), at: 4960 },
  ]), 5010);
  const lag = Object.fromEntries(net.status().remotes.map((r) => [r.wire, Math.round(r.timing.lagMs)]));
  assert.deepEqual(lag, { 1: 10, 2: 50 });
  net.stop();
});

test("the publish rate is a fixed 20 Hz at 30, 60 and 144 fps", () => {
  for (const fps of [30, 60, 144]) {
    const G = poseG(2);
    const net = netOf(G);
    const s = stateSession();
    assert.equal(net.start({ role: "guest", session: s }).ok, true);
    const frame = 1000 / fps;
    for (let t = 10_000; t < 20_000; t += frame) { G.netNow = t; net.tick(t); }
    const own = s.states.filter((p) => p && p.type === NetSnapshot.TYPE_SNAPSHOT).length;
    assert.ok(Math.abs(own - 200) <= 2, `${fps} fps published ${own} in 10 s, want 200 (20 Hz)`);
    net.stop();
  }
});

test("a rival's lag is measured from the transport's ARRIVAL stamp, not the frame that drained it", () => {
  const run = (stamp) => {
    const G = poseG(2);
    const net = netOf(G);
    const s = stateSession();
    assert.equal(net.start({ role: "guest", session: s }).ok, true);
    // Every packet ARRIVES 40 ms after its tick and is drained by a frame 30 ms later.
    for (let k = 0; k < 80; k++) {
      const tick = 10_000 + k * 50;
      G.netNow = tick + 70;
      s.feed(tick, 1, lapPose(100 + k), stamp ? tick + 40 : undefined);
    }
    const timing = net.status().remotes[0].timing;
    net.stop();
    return timing;
  };
  const arrived = run(true), drained = run(false);
  assert.ok(Math.abs(arrived.lagMs - 40) < 3, "lag read from the arrival stamp: " + arrived.lagMs);
  assert.ok(Math.abs(drained.lagMs - 70) < 3, "no stamp: the frame time, as before: " + drained.lagMs);
});

// ---- L8-f: AI replication + the race silence grace (docs/notes/MULTIPLAYER-AI-REPLICATION.md) ----
test("the host publishes its AI field at 10 Hz in each guest's aged packet, never that guest's own car", () => {
  const G = poseG(5);                 // cars[0] host, [1] guest a, [2..4] AI
  const net = netOf(G);
  const a = stateSession();
  assert.equal(net.start({ role: "host", session: a }).ok, true);
  let t = 10_000;
  a.feed(t - 20, 1, lapPose(50), t - 10);
  for (let k = 0; k < 20; k++, t += 50) { G.netNow = t; net.tick(t); }   // 20 publishes = 1 s
  const aged = a.states.filter((p) => p && p.type === NetSnapshot.TYPE_AGED);
  assert.equal(aged.length, 10, "AI rides every other publish: 10 Hz");
  for (const p of aged) assert.deepEqual(p.cars.map((c) => c.id).sort(), [0, 2, 3, 4], "the AI and the host's own car — never guest a's own car");
  assert.equal(a.states.filter((p) => p && p.type === NetSnapshot.TYPE_SNAPSHOT).length, 10, "the plain own snapshot only on the publishes without the AI field");
  assert.equal(a.states.filter((p) => p && p.cars.some((c) => c.id === 0)).length, 20, "the host's own car still at 20 Hz");
  assert.equal(a.states.length, 20, "perf hunt 9: 20 datagrams a second to the guest (was 30: 20 own + 10 aged)");
  net.stop();
});

test("a guest seats the host's AI as host-owned remotes and poses them from the packet", () => {
  const G = poseG(4);                 // cars[0] guest (local), [1] host, [2..3] AI
  const net = netOf(G);
  const s = stateSession();
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  const ai = G.cars[2];
  assert.equal(net.status().hostAi, 2, "both AI cars are the host's");
  assert.equal(net.owns(ai), true, "updateCar skips it: this screen never simulates the host's AI");
  assert.equal(ai.human, false, "its role stays AI");
  for (let k = 0; k < 10; k++) {
    const tick = 10_000 + k * 100;
    s._state(NetSnapshot.encodeAged([{ id: 2, car: lapPose(400 + k * 5), at: tick }, { id: 3, car: lapPose(900), at: tick }]), tick + 30);
    G.netNow = tick + 30; net.tick(tick + 30);
  }
  assert.ok(ai.s > 400 && ai.s < 450, "posed from the host's packets: s=" + ai.s);
  assert.equal(net.owns(G.cars[1]), true, "the host's own car is a human rival as before");
  // Without replication (hostAi: false) the guest simulates its own AI, as before.
  const G2 = poseG(4), net2 = netOf(G2);
  assert.equal(net2.start({ role: "guest", session: stateSession(), hostAi: false }).ok, true);
  assert.equal(net2.owns(G2.cars[2]), false);
  net.stop(); net2.stop();
});

test("the host's actual AI retirement reaches a guest, including one that binds after it happened", (t) => {
  const host = poseG(3), guest = poseG(3);
  host.track.def = guest.track.def = { id: "monza" };
  guest.cars[0].local = guest.cars[0].human = false;
  guest.cars[1].local = guest.cars[1].human = true; guest.player = guest.cars[1];
  const hn = netOf(host), gn = netOf(guest), hs = stateSession(), gs = stateSession();
  hn.start({ role: "host", session: hs }); gn.start({ role: "guest", session: gs });
  const hm = hs.sent.find((e) => e.t === "model").d, gm = gs.sent.find((e) => e.t === "model").d;
  hs.deliver("model", gm); gs.deliver("model", hm);
  // Execute the game's real sender, not a reproduction of its local/host gate.
  vm.runInNewContext(symbolSource("function retireCar(c, reason)") + ";retireCar(car, 'engine');", {
    car: host.cars[2], CarFields, netPlay: hn, incidentSim: { release() {} }, collide: { forgetMotion() {} }, track: host.track,
    smp: { hw: 8, t: [0, 0, 1] }, Tracks: { sample() {}, wallAt: () => 10, inPitLane: () => false }, Collide: { WCAR: 2 },
    clamp: M4.clamp, worldFromTrack: (s, x) => ({ x, z: s }), IDLE_RPM: 4000,
    OvertakeMode: { reset() {} }, announce() {}, RetiredCard: { notice: () => [] }, soundOn: false, pits: { clearArm() {} },   // retireCar clears a stale pit arm (bug-hunt 7.3)
  });
  const event = hs.sent.filter((e) => e.t === "lap" && e.d.driverId === "drv2").at(-1);
  assert.ok(event, "the host sends an AI retirement immediately");
  assert.equal(event.d.epoch, gm.epoch, "state belongs to the receiver's race");
  gs.deliver(event.t, event.d);
  assert.equal(guest.cars[2].retired, true);
  assert.equal(guest.cars[2].dnf, "engine");
  assert.equal(guest.cars.filter((c) => !c.retired).includes(guest.cars[2]), false, "the game's ranked/collision filter excludes it");
  assert.equal(gn.owns(guest.cars[2]), true, "the parked car is still posed by its host");
  gs.feed(10000, 2, lapPose(1200), 10000); gn.tick(10000);
  assert.equal(guest.cars[2].retired, true, "an older unreliable pose cannot resurrect terminal state");
  // A new receiver epoch simulates late binding/rejoining after the DNF event.
  const late = poseG(3); late.track.def = { id: "monza" };
  const ln = netOf(late), ls = stateSession(); ln.start({ role: "guest", session: ls });
  hs.deliver("model", ls.sent.find((e) => e.t === "model").d);
  hs.sent.length = 0; hn.tick(10000);
  const repeated = hs.sent.find((e) => e.t === "lap" && e.d.driverId === "drv2");
  assert.ok(repeated, "the existing reliable sync repeats terminal AI state");
  ls.deliver(repeated.t, repeated.d);
  assert.equal(late.cars[2].retired, true);
  // ONCE per arriving receiver, not once a second for the rest of the race: every repeat was a reliable
  // event per retired car per guest, filling a frozen guest's inbox.
  hs.sent.length = 0; hn.tick(11500); hn.tick(13000);
  assert.ok(hs.sent.some((e) => e.t === NetPlay.EV.STRATEGY), "the 1 s strategy block ran on both ticks");
  assert.equal(hs.sent.filter((e) => e.t === "lap" && e.d.driverId === "drv2").length, 0, "the terminal state is not re-broadcast");
  // Another receiver binds: a NEW race epoch, past the MODEL rate window (#6623) — now it is owed again.
  const wall = performance.now.bind(performance);
  t.mock.method(performance, "now", () => wall() + 5000);
  hs.deliver("model", { ...ls.sent.find((e) => e.t === "model").d, epoch: "rebound" });
  hs.sent.length = 0; hn.tick(14500);
  assert.equal(hs.sent.filter((e) => e.t === "lap" && e.d.driverId === "drv2").length, 1);
  hn.stop(); gn.stop(); ln.stop();
});

test("AI retirements require the host and the current receiver epoch", () => {
  const G = poseG(3), net = netOf(G), s = stateSession();
  net.start({ role: "guest", session: s });
  const epoch = s.sent.find((e) => e.t === "model").d.epoch;
  const retirement = { driverId: "drv2", code: "D2", lap: 1, retired: "engine", invalid: true };
  for (const d of [retirement, { ...retirement, epoch: "previous-race" }]) {
    s.deliver("lap", d); assert.equal(!!G.cars[2].retired, false);
  }
  s.deliver("lap", { ...retirement, epoch }); assert.equal(G.cars[2].retired, true);
  net.stop();
  const host = poseG(3), hn = netOf(host), hs = stateSession();
  hn.start({ role: "host", session: hs });
  hs.deliver("lap", { ...retirement, epoch: hs.sent.find((e) => e.t === "model").d.epoch });
  assert.equal(!!host.cars[2].retired, false, "a guest cannot retire host AI");
  assert.equal(!!host.cars[1].retired, false, "nor can the spoof retire another car by accident");
  hn.stop();
});

// ---- #6623: MODEL is rate-gated, and only a NEW epoch forces the full strategy resend ----
const strategySends = (sent) => sent.filter((e) => e.t === NetPlay.EV.STRATEGY).length;

test("a repeated same-epoch MODEL forces no further full strategy rebroadcast (#6623)", (t) => {
  const host = poseG(4), hn = netOf(host), a = stateSession(), b = stateSession();
  host.track.def = { id: "monza" };
  assert.equal(hn.start({ role: "host", session: a, sessions: [{ id: "a", session: a }, { id: "b", session: b }],
    peers: [{ id: "a" }, { id: "b" }] }).ok, true);
  const model = { physics: a.sent.find((e) => e.t === "model").d.physics, strategy: a.sent.find((e) => e.t === "model").d.strategy, epoch: "a" };
  let wall = 0;
  t.mock.method(performance, "now", () => wall);
  b.deliver("model", { ...model, epoch: "b" });   // a receiver hears strategy only under its own epoch
  a.deliver("model", model);
  b.sent.length = 0; hn.tick(10_000);
  const burst = strategySends(b.sent);
  assert.ok(burst >= 2, "the first epoch still gets every car's state: " + burst);
  // 100 repeats, one per host tick (and one per 600 ms of wall time, inside MODEL_RATE): no tick inside the
  // 1 s cadence may send a strategy to guest B again. Before the fix every tick re-sent the whole field.
  b.sent.length = 0;
  for (let i = 1; i <= 100; i++) { wall += 600; a.deliver("model", model); hn.tick(10_000 + i * 5); }
  assert.equal(strategySends(b.sent), 0, "same epoch: no rebroadcast");
  assert.equal(a.sent.filter((e) => e.t === "model" && e.d.ack).length, 101, "each MODEL under the rate is still acked");
  // A NEW epoch is a new race for that receiver: it is owed the full state once more — that receiver
  // only, never the other guests (#11832 A1).
  a.sent.length = 0;
  wall += 600; a.deliver("model", { ...model, epoch: "a2" }); hn.tick(10_600);
  assert.equal(strategySends(b.sent), 0, "another guest's new epoch re-sends nothing to b");
  assert.ok(strategySends(a.sent) >= 2, "a new epoch resends the field once, to its own guest");
  hn.stop();
});

test("the host drops a MODEL beyond MODEL_RATE per connection (#6623)", () => {
  const host = poseG(3), hn = netOf(host), a = hostSession();
  host.track.def = { id: "monza" };
  assert.equal(hn.start({ role: "host", session: a }).ok, true);
  const mine = a.sent.find((e) => e.t === "model").d;
  a.sent.length = 0;
  for (let i = 0; i < 20; i++) a.deliver("model", { physics: mine.physics, strategy: mine.strategy, epoch: "e" + i });
  assert.equal(NetWire.RATES.model.host, 4);
  assert.equal(a.sent.filter((e) => e.t === "model" && e.d.ack).length, NetWire.RATES.model.host, "a MODEL past the cap is dropped, not acked");
  assert.equal(hn.status().events, NetWire.RATES.model.host, "the session refuses the rest before NetPlay sees them");
  hn.stop();
});

// ---- #6624: the host never retains a peer's unvalidated payload ----
test("an oversized LAP is accepted but peerLaps keeps only its whitelisted fields (#6624)", () => {
  const { net, s } = started("host");
  const junk = "x".repeat(200_000);
  s.deliver("lap", { lap: 2, time: 91.2, best: 90.5, code: "D1", junk, nested: { junk } });
  s.deliver("quali", { driverId: "nobody", t: 1, junk });   // rejected by its own gate: still logged by type only
  const laps = net.peerLaps();
  assert.equal(laps.length, 1, "a guest still reports its own laps");
  assert.deepEqual(laps[0], { lap: 2, time: 91.2, best: 90.5, code: "D1" });
  s.deliver("lap", { lap: 3, time: 92, code: "D1", epoch: junk });   // an over-long string field is not kept
  assert.equal(net.peerLaps().length, 2);
  assert.equal("epoch" in net.peerLaps()[1], false);
  net.stop();
});

test("a fresh peer gets ONE full strategy for an AI car whose phase changes in the same tick (#11972)", (t) => {
  const host = poseG(4), hn = netOf(host), a = stateSession(), b = stateSession();
  host.track.def = { id: "monza" };
  assert.equal(hn.start({ role: "host", session: a, sessions: [{ id: "a", session: a }, { id: "b", session: b }],
    peers: [{ id: "a" }, { id: "b" }] }).ok, true);
  const mine = a.sent.find((e) => e.t === "model").d;
  const model = { physics: mine.physics, strategy: mine.strategy };
  let wall = 0;
  t.mock.method(performance, "now", () => wall);
  a.deliver("model", { ...model, epoch: "a" }); b.deliver("model", { ...model, epoch: "b" });
  for (let tick = 10_000; tick <= 13_000; tick += 50) hn.tick(tick);   // settled past the arrival burst
  const ai = host.cars.find((c) => !c.local && !c.human && host.cars.indexOf(c) > 0);
  assert.ok(ai, "the field has a host AI car");
  const toCar = (sent) => sent.filter((e) => e.t === NetPlay.EV.STRATEGY && e.d.wire === ai.idx);
  // Control: a new epoch with no phase change still owes that peer the car's full state, once.
  a.sent.length = 0; b.sent.length = 0;
  wall += 600; a.deliver("model", { ...model, epoch: "a2" }); hn.tick(13_020);
  assert.equal(toCar(a.sent).length, 1, "a new epoch alone: one full strategy to the fresh peer");
  assert.ok(toCar(a.sent)[0].d.tyreLog !== undefined, "and it is the full state, with the stint history");
  // The bug: the phase change's broadcast to all AND the fresh re-send both reached the fresh peer.
  a.sent.length = 0; b.sent.length = 0;
  wall += 600; a.deliver("model", { ...model, epoch: "a3" });
  ai.pitState = ai.pitState === "box" ? "none" : "box";
  hn.tick(13_040);
  assert.equal(toCar(a.sent).length, 1, "fresh peer + same-tick phase change: exactly one STRATEGY for that car");
  assert.ok(toCar(a.sent)[0].d.tyreLog !== undefined, "the one it gets is full");
  assert.equal(toCar(b.sent).length, 1, "the other guest still hears the phase change");
  hn.stop();
});

test("bindSession hands its race handler NetWire's decoded LAP, even from a non-NetSession double (#6859)", () => {
  const { net, s } = started("host");
  s.deliver("lap", { lap: 2, time: 91.2, code: "D1", nested: { x: 1 } });
  const lap = net.peerLaps()[0];
  assert.deepEqual(lap, NetWire.ROWS.lap.decode({ lap: 2, time: 91.2, code: "D1" }));
  assert.equal(Object.isFrozen(lap), true, "the stored record is the LAP row's frozen value, not a copy of the raw payload");
  s.deliver("lap", "junk");
  s.deliver("lap", [1, 2]);
  assert.equal(net.peerLaps().length, 1, "a non-object LAP never reaches the handler");
  net.stop();
});

// ---- #4270 §3: retired AI must leave the aged AI relay (stale-handoff proof) ----
// Tip proof (deploy 0d6e65b783): withAi still relayPush()'s every non-human car,
// including c.retired. Guests keep posing a parked DNF at 10 Hz. Stopping that
// needs a proof that a quiet retired host-AI handoff still leaves the car
// parked (updateCar early-outs on c.retired) while live AI and reconnect stay intact.
test("the host stops relaying a retired AI car in the aged AI field (#4270)", () => {
  const G = poseG(5);                 // cars[0] host, [1] guest a, [2..4] AI
  const net = netOf(G);
  const a = stateSession();
  assert.equal(net.start({ role: "host", session: a }).ok, true);
  a.feed(9_980, 1, lapPose(50), 9_990);
  let t = 10_000;
  for (let k = 0; k < 8; k++, t += 50) { G.netNow = t; net.tick(t); }
  const before = a.states.filter((p) => p && p.type === NetSnapshot.TYPE_AGED);
  assert.ok(before.length >= 2, "AI field was riding before retirement");
  assert.ok(before.every((p) => p.cars.some((c) => c.id === 2)), "AI wire 2 was in the aged packet");
  // Park one AI the way retireCar does on the host (terminal; no further motion).
  Object.assign(G.cars[2], { retired: true, dnf: "engine", dnfAt: null, speed: 0 });
  a.states.length = 0;
  for (let k = 0; k < 20; k++, t += 50) { G.netNow = t; net.tick(t); }
  const aged = a.states.filter((p) => p && p.type === NetSnapshot.TYPE_AGED);
  assert.ok(aged.length >= 5, "AI publishes continue after a teammate retires");
  for (const p of aged) {
    assert.equal(p.cars.some((c) => c.id === 2), false, "retired AI must leave the aged relay");
    assert.deepEqual(p.cars.map((c) => c.id).sort(), [0, 3, 4], "live AI + host own car still ride; guest's car never does");
  }
  net.stop();
});

test("stale handoff after a retired host-AI goes quiet: car stays parked, live AI still relays, reconnect resumes (#4270)", () => {
  const host = poseG(4), guest = poseG(4);
  host.track.def = guest.track.def = { id: "monza" };
  guest.cars[0].local = guest.cars[0].human = false;
  guest.cars[1].local = guest.cars[1].human = true; guest.player = guest.cars[1];
  const hn = netOf(host), gn = netOf(guest);
  const hs = stateSession(), gs = stateSession();
  hn.start({ role: "host", session: hs }); gn.start({ role: "guest", session: gs });
  const hm = hs.sent.find((e) => e.t === "model").d, gm = gs.sent.find((e) => e.t === "model").d;
  hs.deliver("model", gm); gs.deliver("model", hm);
  // Real order: pose while live, then the LAP retirement, then the host stops
  // the aged relay. A leftover aged packet after retired must not move it.
  let t = 10_000;
  gs._state(NetSnapshot.encodeAged([
    { id: 2, car: { s: 321, x: 0, head: 0, speed: 12, gear: 3, lap: 1 }, at: t },
    { id: 3, car: lapPose(900), at: t },
  ]), t + 20);
  gn.tick(t + 130);
  assert.ok(Math.abs(guest.cars[2].s - 321) < 1, "live pose lands before retirement: s=" + guest.cars[2].s);
  const parkedS = guest.cars[2].s;
  Object.assign(host.cars[2], { retired: true, dnf: "engine", dnfAt: null, s: parkedS, speed: 0 });
  gs.deliver("lap", { lap: 1, time: null, best: null, code: host.cars[2].code,
    driverId: host.cars[2].driverId, retired: "engine", invalid: true, epoch: gm.epoch });
  assert.equal(guest.cars[2].retired, true);
  // A post-retirement aged leftover must not re-pose the DNF.
  gs._state(NetSnapshot.encodeAged([
    { id: 2, car: { s: 999, x: 0, head: 0, speed: 80, gear: 5, lap: 2 }, at: t + 100 },
    { id: 3, car: lapPose(920), at: t + 100 },
  ]), t + 120);
  gn.tick(t + 230);
  assert.equal(guest.cars[2].s, parkedS, "retired: leftover aged packets are ignored");
  assert.ok(guest.cars[3].s > 900, "live AI still poses");
  // Silence past STALE_MS: host-AI remotes goLocal (scrubForHandBack). Retired
  // must survive that handoff — updateCar early-outs on c.retired — while a
  // LIVE AI still arrives on the next packet.
  t += 2500;
  gs._state(NetSnapshot.encodeAged([{ id: 3, car: lapPose(950), at: t }]), t + 20);
  gn.tick(t + 130);
  assert.equal(guest.cars[2].retired, true, "stale handoff must not clear retirement");
  assert.equal(guest.cars[2].dnf, "engine");
  assert.equal(guest.cars[2].s, parkedS, "retired car stays where the last live pose left it");
  assert.ok(guest.cars[3].s > 900, "live AI still poses after the retired car went quiet");
  // Reconnect: a fresh pose for a LIVE AI after its own silence resumes owns().
  assert.equal(gn.owns(guest.cars[3]), true, "live AI remains host-owned while packets flow");
  t += 2500;
  gn.tick(t);   // quiet long enough that wire 3 would go stale without a packet
  assert.equal(gn.owns(guest.cars[3]), false, "silence hands a live AI to local until it speaks");
  gs._state(NetSnapshot.encodeAged([{ id: 3, car: lapPose(980), at: t + 50 }]), t + 70);
  gn.tick(t + 180);
  assert.equal(gn.owns(guest.cars[3]), true, "reconnect resumes host ownership of live AI");
  assert.ok(guest.cars[3].s > 950, "reconnect pose lands");
  assert.equal(guest.cars[2].retired, true, "retired AI stays out through the live-AI reconnect");
  hn.stop(); gn.stop();
});

test("silence grace: a rival quiet > 2 s is the local AI's, back on the wire when it speaks; the race session waits 25 s", () => {
  const G = poseG(3);
  const net = netOf(G);
  const s = stateSession();
  let timeout = null;
  s.setTimeoutMs = (ms) => { timeout = ms; return ms; };
  assert.equal(net.start({ role: "host", session: s }).ok, true);
  assert.equal(timeout, 25_000, "the race session's silence grace (the lobby keeps 6 s)");
  const rival = G.cars[1];
  let t = 10_000;
  s.feed(t, 1, lapPose(100), t + 10);
  G.netNow = t + 20; net.tick(t + 20);
  assert.equal(net.owns(rival), true);
  assert.equal(rival.human, true);
  t += 2_100; G.netNow = t; net.tick(t);                       // 2.1 s of nothing
  assert.equal(net.owns(rival), false, "silent: the local AI drives it, it is not parked on the line");
  assert.equal(rival.human, false);
  assert.equal(rival.dnfAt, null, "no stale AI reliability plan may retire it meanwhile");
  assert.deepEqual(net.status().stale, [1]);
  s.feed(t + 100, 1, lapPose(300), t + 110);                   // it speaks again
  t += 150; G.netNow = t; net.tick(t);
  assert.equal(net.owns(rival), true, "back on the wire");
  assert.equal(rival.human, true);
  assert.deepEqual(net.status().stale, []);
  net.stop();
});

test("reordered poses cannot renew ownership of a rival whose newest pose stopped advancing", () => {
  for (const role of ["host", "guest"]) {
    const G = poseG(3), net = netOf(G), s = stateSession();
    assert.equal(net.start({ role, session: s }).ok, true);
    const rival = G.cars[1];
    s.feed(10000, 1, lapPose(100), 10010);
    G.netNow = 10020; net.tick(10020);
    assert.equal(net.owns(rival), true);
    // Unique reordered datagrams still enter the interpolation ring, but none
    // supplies a pose newer than the one that has already exhausted prediction.
    for (let i = 1; i <= 5; i++) {
      const at = 10010 + i * 500;
      s.feed(9000 + i, 1, lapPose(90), at);
      G.netNow = at; net.tick(at);
    }
    assert.equal(net.owns(rival), false, role + ": stale poses must allow AI fallback");
    s.feed(9500, 1, lapPose(95), 12600);
    G.netNow = 12600; net.tick(12600);
    assert.equal(net.owns(rival), false, role + ": old backlog cannot reclaim the car");
    s.feed(12700, 1, lapPose(300), 12710);
    G.netNow = 12720; net.tick(12720);
    assert.equal(net.owns(rival), true, role + ": a new pose restores wire ownership");
    net.stop();
  }
});

test("temporary fallback cannot finish a connected human or remove it from the result wait", () => {
  const RaceControl = eval(src("js/race/race-control.js") + ";RaceControl");
  for (const crossing of [false, true]) {
    const G = poseG(2), net = netOf(G), s = stateSession();
    G.track.total = 5000; G.lapsTarget = 3; G.raceT = 120;
    net.start({ role: "host", session: s, interpDelayMs: 0 });
    const rival = G.cars[1];
    rival.lap = 3; rival.s = 4995; rival._nMid = true;
    s.feed(10000, 1, { ...lapPose(4995), lap: 3, speed: 0 }, 10000); net.tick(10000);
    net.tick(12100);
    assert.equal(net.owns(rival), false);
    if (crossing) {
      const cross = RaceControl.lineTransition(rival, 4995, 5, 10, 5000, 3, G.cars, 122.1, 1 / 60);
      assert.equal(cross.flagged, false, "fallback motion does not raise the race flag");
      assert.equal(!!rival.finished, false);
      assert.equal(rival.finishT == null, true);
      assert.equal(RaceControl.flagOut(G.cars), false);
    }
    G.player.finished = true; G.player.finishT = 123;
    assert.equal(RaceControl.finishDelay(G.cars, 124, 3, 0), 0, "connected owner still racing during silence");
    s.feed(12200, 1, { ...lapPose(4970), lap: 3, speed: 0 }, 12200); net.tick(12200);
    assert.equal(rival.lap, 3); assert.equal(!!rival.finished, false);
    assert.equal(rival.finishT == null, true);
    assert.equal(RaceControl.finishDelay(G.cars, 124, 3, 0), 0);
    net.stop();
    assert.equal(RaceControl.finishDelay(G.cars, 124, 3, 0), 2.2, "a real disconnect releases human membership");
  }
});

test("an owner finish arriving during fallback is preserved when its finishing pose resumes", () => {
  const G = poseG(2), net = netOf(G), s = stateSession();
  G.track.total = 5000; G.lapsTarget = 3; G.raceT = 120;
  net.start({ role: "host", session: s, interpDelayMs: 100 });
  const rival = G.cars[1];
  rival.lap = 3; rival.s = 4995; rival._nMid = true;
  s.feed(10000, 1, { ...lapPose(4995), lap: 3, speed: 0 }, 10000); net.tick(10000);
  net.tick(12100); G.raceT = 122;
  // Local fallback crosses first, but cannot supply the owner's lap evidence.
  const RaceControl = eval(src("js/race/race-control.js") + ";RaceControl");
  RaceControl.lineTransition(rival, 4995, 5, 10, 5000, 3, G.cars, 122, 1 / 60);
  s.deliver(NetPlay.EV.LAP, { code: rival.code, driverId: rival.driverId, lap: 4, fin: 121.9, invalid: true });
  assert.equal(!!rival.finished, false, "owner event waits for owner pose, not fallback lap");
  s.feed(12200, 1, { ...lapPose(5), lap: 4, speed: 0 }, 12200); net.tick(12200);
  s.feed(12300, 1, { ...lapPose(6), lap: 4, speed: 0 }, 12300); net.tick(12300);
  assert.equal(rival.finished, true); assert.equal(rival.finishT, 121.9);
  net.tick(14400);
  s.feed(14500, 1, { ...lapPose(10), lap: 4, speed: 0 }, 14500); net.tick(14500);
  assert.equal(rival.finished, true); assert.equal(rival.finishT, 121.9, "later fallback/resume preserves genuine terminal state");
  net.stop();
});

// ---- #16385 m1: the stand-in's crossing is not an owner's finish, but it is not nothing either ----
// The local AI crossing the line for a silent friend cannot finish them (they may be back). When they never come
// back that crossing used to be forgotten: the car raced on a lap past every finisher and was classified first.
function friendSilentNearTheFlag({ metres = 300, n = 2 } = {}) {
  const RaceControl = eval(src("js/race/race-control.js") + ";RaceControl");
  const G = poseG(n), net = netOf(G), s = stateSession();
  G.track.total = 5000; G.lapsTarget = 3; G.raceT = 45;
  net.start({ role: "host", session: s, interpDelayMs: 0 });
  const host = G.cars[0], friend = G.cars[1], L = 5000;
  const w = { G, net, s, host, friend, RaceControl,
    /** Two packets round now, so the pose is a real sample: an extrapolated one never finishes a car. */
    speak(sv, lap) {
      const at = Math.round(G.raceT * 1000); friend._nMid = true;
      for (const t of [at - 1, at + 1]) s.feed(t, 1, { ...lapPose(sv), lap, speed: 0 }, at);
      net.tick(at);
    },
    /** Both cars drive to race clock `to` at 60 Hz: the host its own, the friend's only while the AI has it. */
    run(to) {
      for (const dt = 1 / 60; G.raceT < to - 1e-9;) {
        G.raceT += dt; net.tick(G.raceT * 1000);
        for (const [c, v] of [[host, 80], [friend, 60]]) {
          if (c.finished || net.owns(c)) continue;
          const old = c.s; c.s = (old + v * dt) % L;
          RaceControl.lineTransition(c, old, c.s, v * dt, L, G.lapsTarget, G.cars, G.raceT, dt);
          c.prog = (c.lap - 1) * L + c.s;
        }
      }
    },
    /** endRace's order: owner ledgers first, then the three piles (js/game.js). */
    order() {
      net.adoptOwnerPenalties(G.cars);
      const fin = G.cars.filter((c) => c.finished).sort(RaceControl.finishOrder), run = G.cars.filter((c) => !c.finished);
      return Array.from(RaceControl.classify(G.cars, fin, run.sort(RaceControl.runOrder(60)), []), (c) => c.driverId);
    },
  };
  host.lap = 3; host.s = L - 80 * 1.47;                 // takes the flag at 46.47
  friend.lap = 3; friend.s = L - metres;
  w.speak(L - metres, 3);
  return w;
}

test("#16385 m1: a friend whose link dies for good near the flag is filed at the stand-in's crossing, behind the winner", () => {
  for (const metres of [300, 700]) {
    const w = friendSilentNearTheFlag({ metres });
    w.run(70);
    assert.equal(w.host.finished, true);
    assert.ok(Math.abs(w.host.finishT - 46.47) < 0.02, `the host won at ${w.host.finishT}`);
    assert.equal(!!w.friend.finished, false, "while the friend may still be back, the stand-in finishes nobody");
    w.s.disconnect("timeout");
    assert.equal(w.friend.finished, true, "gone for good: the crossing is their finish");
    const crossed = 47 + metres / 60;                   // the AI took over 2 s into the silence
    assert.ok(Math.abs(w.friend.finishT - crossed) < 0.1, `filed at ${w.friend.finishT}, crossed at ${crossed}`);
    assert.equal(w.friend.lap, 4, "on the lap it crossed on");
    w.run(80);
    assert.deepEqual(w.order(), ["drv0", "drv1"], metres + " m: the real winner is first");
    w.net.stop();
  }
  const lapped = friendSilentNearTheFlag();             // a lap down, crossing before anyone takes the flag: no finish
  lapped.friend.lap = 2; lapped.speak(4700, 2); lapped.host.s = 1000;
  lapped.run(70); lapped.s.disconnect("timeout");
  assert.equal(lapped.friend.lap, 3); assert.equal(!!lapped.friend.finished, false, "it races on as an AI car");
  lapped.net.stop();
});

test("#16385 m1: a race that ends during the silence files the crossing too", () => {
  const w = friendSilentNearTheFlag();
  w.run(60);
  assert.deepEqual(w.order(), ["drv0", "drv1"]);
  assert.equal(w.friend.finished, true);
  w.net.stop();
});

test("#16385 m1: a friend back in time keeps their own finish, and the stand-in's crossing is thrown away", () => {
  const w = friendSilentNearTheFlag();
  w.run(54);                                            // the stand-in crossed at 52
  w.speak(4990, 3);
  assert.equal(w.net.owns(w.friend), true, "back on the wire");
  assert.equal(w.friend.lap, 3, "short of the line, where they really are");
  w.run(55);
  w.s.deliver(NetPlay.EV.LAP, { code: w.friend.code, driverId: w.friend.driverId, lap: 4, fin: 54.5, invalid: true });
  w.speak(5, 4);
  assert.equal(w.friend.finished, true); assert.equal(w.friend.finishT, 54.5);
  w.s.disconnect("timeout");
  assert.equal(w.friend.finishT, 54.5, "a later drop changes nothing");
  assert.deepEqual(w.order(), ["drv0", "drv1"]);
  w.net.stop();

  const again = friendSilentNearTheFlag();
  again.run(54); again.speak(4000, 3); again.run(54.1);
  again.s.disconnect("timeout");
  assert.equal(!!again.friend.finished, false, "back, then gone 1 km short: the old crossing is not theirs");
  again.net.stop();
});

test("#16385 m1: the owner's own finish time, heard before the link died, beats the stand-in's", () => {
  const w = friendSilentNearTheFlag();
  w.run(49);
  w.s.deliver(NetPlay.EV.LAP, { code: w.friend.code, driverId: w.friend.driverId, lap: 4, fin: 48.75, invalid: true });
  w.run(70);
  w.s.disconnect("timeout");
  assert.equal(w.friend.finished, true); assert.equal(w.friend.finishT, 48.75);
  w.net.stop();
});

test("#16385 m1: a guest files the crossing too, on the host's LEFT and when the host itself is gone", () => {
  const RaceControl = eval(src("js/race/race-control.js") + ";RaceControl");
  for (const how of ["left", "host gone"]) {
    const G = poseG(3), net = netOf(G), s = stateSession();
    G.track.total = 5000; G.lapsTarget = 3; G.raceT = 120;
    assert.equal(net.start({ role: "guest", session: s, interpDelayMs: 0, peers: [{ id: 1 }, { id: 2 }] }).ok, true);
    const friend = G.cars[2];
    s.feed(10000, 2, { ...lapPose(4990), lap: 3, speed: 0 }, 10000); net.tick(10000);
    net.tick(12100); G.raceT = 122;
    assert.equal(net.owns(friend), false, "precondition: silent, the local AI drives it");
    friend.lap = 3;
    RaceControl.lineTransition(friend, 4995, 5, 10, 5000, 3, G.cars, 122, 1 / 60);
    assert.equal(!!friend.finished, false, "not while they may be back");
    if (how === "left") s.deliver(NetPlay.EV.LEFT, { wire: 2, why: "timeout" }); else s.disconnect("timeout");
    assert.equal(friend.finished, true, how);
    assert.equal(friend.lap, 4); assert.ok(Math.abs(friend.finishT - 122) < 0.02, how + ": at the crossing, " + friend.finishT);
    net.stop();
  }
});

// ---- a rival that left while a guest was still BUILDING (sibling register 8.1) ----
// The host's race-phase LEFT ({wire}) reached a guest whose session still held the LOBBY's handlers,
// which read only the lobby phase's `from`: it seated the leaver as a human nobody would move, and
// finishDelay waited the 360 s/lap hard cap on it.
test("the host tells a guest that arms late about a rival that left before it was built", () => {
  const host = poseG(3), hn = netOf(host);
  const ss = { a: stateSession(), b: stateSession() };
  assert.equal(hn.start({ role: "host", session: ss.a,
    sessions: Object.entries(ss).map(([k, session], i) => ({ id: i + 1, session })),
    peers: [{ id: 1 }, { id: 2 }] }).ok, true);
  const lefts = (sess) => sess.sent.filter((e) => e.t === NetPlay.EV.LEFT);
  ss.b.disconnect("transport");                                   // guest b leaves while guest a is still building
  assert.equal(lefts(ss.a).length, 1, "the live broadcast, which a still-building guest cannot read");
  ss.a.deliver(NetPlay.EV.ARMED, {});                              // a's circuit is built; its handlers are bound
  assert.equal(lefts(ss.a).length, 2, "…so ARMED earns the LEFT again");
  assert.deepEqual(lefts(ss.a)[1].d, { wire: 2, why: "transport" });
  ss.a.deliver(NetPlay.EV.ARMED, {});                              // ARMED is re-sent each second until START lands
  assert.equal(lefts(ss.a).length, 2, "…once per arriving guest, not on every repeat");
  // The guest that was building: seated b as a human rival; the resent LEFT frees it.
  const guest = poseG(3), gn = netOf(guest), gs = stateSession();
  assert.equal(gn.start({ role: "guest", session: gs, peers: [{ id: 1 }, { id: 2 }] }).ok, true);
  assert.equal(guest.cars[2].human, true, "precondition: seated as a human rival");
  gs.deliver(NetPlay.EV.LEFT, lefts(ss.a)[1].d);
  assert.equal(guest.cars[2].human, false, "the leaver is the local AI's");
  hn.stop(); gn.stop();
});

test("a human rival that never speaks is the local AI's after the start's own backstop, not never", () => {
  const G = poseG(3), net = netOf(G), s = stateSession();
  assert.equal(net.start({ role: "guest", session: s, peers: [{ id: 1 }, { id: 2 }] }).ok, true);
  const rival = G.cars[2];
  let t = 10_000;
  s.deliver(NetPlay.EV.MODEL, { ...s.sent.find((e) => e.t === NetPlay.EV.MODEL).d, ack: true });   // the host is up: the backstop runs (#16385 m2)
  G.netNow = t; net.tick(t);
  t += 54_000; G.netNow = t; net.tick(t);
  assert.equal(rival.human, true, "a rival still building stays parked where it is, as before");
  t += 2_000; G.netNow = t; net.tick(t);
  assert.equal(rival.human, false, "past HOLD_MAX_MS of silence it is handed to the local AI");
  assert.equal(net.owns(rival), false);
  assert.ok(net.status().stale.includes(2));
  s.feed(t + 100, 2, lapPose(300), t + 110);                      // a packet still brings it back
  t += 150; G.netNow = t; net.tick(t);
  assert.equal(net.owns(rival), true);
  net.stop();
});

test("a session ending hands the HOST's AI cars back scrubbed too, not only the human rivals", () => {
  // aiRemotes skipped updateCar like any net-owned car, so their lapTime never
  // advanced: the first line crossing after the host timed out recorded a
  // short bogus best lap for ~19 cars (fastest-lap badge, radio call, results).
  const G = poseG(4);                 // cars[0] guest, [1] host, [2..3] the host's AI
  const net = netOf(G);
  assert.equal(net.start({ role: "guest", session: stateSession() }).ok, true);
  assert.equal(net.status().hostAi, 2, "two cars are the host's AI");
  for (const c of G.cars.slice(1)) { c.lapTime = 0; c._secT0 = 0; c.incidentInvalidLap = false; c.dnfAt = 5; c.dnfWhy = "x"; c._nOk = true; }
  net.stop("timeout");
  for (const c of G.cars.slice(1)) {
    assert.equal(c.incidentInvalidLap, true, c.code + ": the lap in progress is untimed");
    assert.equal(c.lapTime, 0, c.code);
    assert.equal(c._secT0, null, c.code);
    assert.equal(c.dnfAt, null, c.code);
    assert.equal(c._nOk, false, c.code);
  }
});

test("a hidden tab keeps pumping the session but publishes no pose; it resumes on return", () => {
  // Physics runs from rAF only, so a backgrounded tab's pose is frozen at the
  // last speed. Publishing it made peers solve contact against a ghost and
  // kept the silence rule (-> local AI) from ever firing.
  const G = stubG();
  const net = netOf(G);
  const s = fakeSession();
  const published = [];
  let pumps = 0;
  s.sendState = (bytes) => { published.push(NetSnapshot.decodeSnapshot(bytes)); return true; };
  s.pump = () => { pumps++; return true; };
  assert.equal(net.start({ role: "guest", session: s }).ok, true);
  const had = Object.getOwnPropertyDescriptor(globalThis, "document");
  try {
    globalThis.document = { hidden: true };
    net.tick(10000); net.tick(10500); net.tick(11000);
    assert.equal(pumps, 3, "pings still pumped: the session stays alive");
    assert.equal(published.length, 0, "no own-car entry while hidden");
    globalThis.document = { hidden: false };
    net.tick(11500);
    assert.equal(published.length, 1, "publishing resumes the moment the tab is back");
    assert.equal(published[0].cars.length, 1);
  } finally {
    if (had) Object.defineProperty(globalThis, "document", had); else delete globalThis.document;
  }
});


test("QUALI and QLIVE reject a rival driverId even with the sender's code", () => {
  const { G, s } = started("host");
  const code = G.cars[1].code;
  s.deliver("quali", { driverId: "drv0", code, t: 61 });
  s.deliver("qlive", { driverId: "drv0", code, t: 62 });
  assert.deepEqual(rec(G).quali, []);
  assert.deepEqual(rec(G).qLive, []);
  s.deliver("quali", { driverId: "drv1", code, t: 63 });
  assert.equal(rec(G).quali.length, 1);
});

test("a 20-car field's strategy wire: scalars on the 1 Hz refresh, one JSON.stringify per broadcast (perf hunt 6)", (t) => {
  const G = poseG(20); G.track.def = { id: "monza" };
  const tyre = { id: "medium", code: "M", tread: 0, life: 0.9, colour: [0.9, 0.8, 0] };
  const log = [{ code: "S", id: "soft", colour: [1, 0, 0], lap0: 0, lap1: 12 }, { code: "M", id: "medium", colour: [0.9, 0.8, 0], lap0: 12, lap1: null }];
  for (const c of G.cars) Object.assign(c, { tyre, tyreLog: log, tyreStints: 1, tyreWear: 0.3, pitState: "none" });
  const net = netOf(G);
  const peers = [stateSession(), stateSession(), stateSession()];
  const sendEvent0 = peers[0].sendEvent;
  peers[0].sentJson = [];
  peers[0].sendEvent = function (t, d, json) { if (t === NetPlay.EV.STRATEGY) this.sentJson.push(json); return sendEvent0.call(this, t, d, json); };
  net.start({ role: "host", session: peers[0], sessions: peers.map((session, i) => ({ id: "p" + i, session })) });
  const model = peers[0].sent.find((e) => e.t === NetPlay.EV.MODEL).d;
  peers.forEach((p, i) => p.deliver(NetPlay.EV.MODEL, { ...model, epoch: 'r"\\' + i }));
  const realStringify = JSON.stringify;
  let stringifies = 0, broadcasts = 0;
  JSON.stringify = function (...a) { stringifies++; return realStringify.apply(this, a); };
  const before = peers[0].sent.length;
  try {
    for (let now = 20000; now < 80000; now += 50) {    // a fake 60 s of racing, wear moving
      for (const c of G.cars) c.tyreWear += 1e-4;
      net.tick(now);
    }
  } finally { JSON.stringify = realStringify; }
  const sent = peers[0].sent.slice(before);
  const strat = sent.filter((e) => e.t === NetPlay.EV.STRATEGY);
  const digests = sent.filter((e) => e.t === NetPlay.EV.DIGEST);
  broadcasts = strat.length;
  const perWire = new Map();
  for (const e of strat) perWire.set(e.d.wire, (perWire.get(e.d.wire) || 0) + 1);
  assert.ok(perWire.size >= 15, `the field publishes (${perWire.size} cars)`);
  for (const [wire, n] of perWire) assert.ok(n >= 58 && n <= 62, `car ${wire} still refreshes once a second (${n} in 60 s)`);
  const bytes = strat.reduce((n, e) => n + realStringify({ t: e.t, d: e.d }).length, 0);
  const full = strat.reduce((n, e) => n + realStringify({ t: e.t, d: { ...NetPlay._test.strategyState(G.cars[e.d.wire] || G.cars[0], e.d.wire, "monza"), epoch: e.d.epoch } }).length, 0);
  t.diagnostic(`strategy B/s per receiver: ${Math.round(bytes / 60)} (full every refresh: ${Math.round(full / 60)}); ${broadcasts} broadcasts, ${digests.length} digests, ${stringifies} stringify calls, ${peers.length} receivers`);
  assert.ok(bytes < full * 0.6, `scalar refresh: ${Math.round(bytes / 60)} B/s vs ${Math.round(full / 60)} B/s full, per receiver`);
  // The receivers' escaped epochs were cached at the handshake; each strategy consumes only one stringify.
  // The race-state digest is its own broadcast, also once per frame, at 1 Hz across this 60 s.
  assert.equal(digests.length, 60, "the race-state digest is 1 Hz for the 60 s");
  assert.equal(stringifies, broadcasts + digests.length, `JSON.stringify calls ${stringifies} for ${broadcasts} strategy broadcasts and ${digests.length} digests to ${peers.length} receivers`);
  const sample = strat.at(-1);
  const wireJson = peers[0].sentJson.at(-1);
  assert.equal(typeof wireJson, "string", "the broadcast hands each session the pre-serialised payload");
  assert.deepEqual(JSON.parse(wireJson), JSON.parse(realStringify(sample.d)), "the spliced payload parses to the same event");
  net.stop();
});

test("a receiver that arrives late still gets a relayed human's full tyre state, not only its scalar echo (perf hunt 6 review)", () => {
  const G = poseG(4); G.track.def = { id: "monza" };
  const net = netOf(G), a = stateSession(), b = stateSession();
  net.start({ role: "host", session: a, sessions: [{ id: "a", session: a }, { id: "b", session: b }] });
  const model = a.sent.find((e) => e.t === NetPlay.EV.MODEL).d;
  a.deliver(NetPlay.EV.MODEL, { ...model, epoch: "peer-a" });
  net.tick(10000);
  const tyre = { id: "soft", code: "S", tread: 0, life: 0.8, colour: [1, 0, 0] };
  const log = [{ code: "M", id: "medium", colour: [0.9, 0.8, 0], lap0: 0, lap1: 9 }, { code: "S", id: "soft", colour: [1, 0, 0], lap0: 9, lap1: null }];
  const full = { ...NetPlay._test.strategyState({ tyre, tyreLog: log, tyreStints: 2, tyreWear: 0.2 }, 1, "monza"), epoch: model.epoch };
  a.deliver(NetPlay.EV.STRATEGY, full);                                             // guest A's phase publish (B not here yet)
  a.deliver(NetPlay.EV.STRATEGY, { ...NetPlay._test.strategyState({ tyre, tyreLog: log, tyreStints: 2, tyreWear: 0.3 }, 1, "monza", true), epoch: model.epoch });
  assert.equal(G.cars[1].tyreLog.length, 2, "the host applied A's history");
  b.deliver(NetPlay.EV.MODEL, { ...model, epoch: "peer-b" });                       // B's epoch lands mid-stint
  net.tick(10050);
  const toB = b.sent.filter((e) => e.t === NetPlay.EV.STRATEGY && e.d.wire === 1 && e.d.epoch === "peer-b");
  assert.ok(toB.some((e) => Array.isArray(e.d.tyreLog) && e.d.tyreLog.length === 2 && e.d.tyre && e.d.tyre.id === "soft"),
    "B receives A's fitted set and stint history with its own epoch");
  assert.equal(toB.at(-1).d.fields.tyreWear, 0.3, "…at A's latest wear");
  net.stop();
});

test("broadcast() serialises an event ONCE for every session, and each session's wire bytes are unchanged", () => {
  // #4270 §3: broadcast() used to JSON.stringify the same payload once per session (real NetSession.sendEvent
  // without dataJson). Pinned: one stringify of the payload per broadcast however many guests, and the bytes on
  // every wire equal the plain per-session encoding, {"t":type,"d":data}.
  const G = stubG(4);
  const wires = [[], [], []];
  const sessions = wires.map((w, i) => ({ id: "g" + i, session: NetSession.create({ transport: { send: (ch, b) => { if (ch === "event") w.push(b); return true; }, onMessage() {}, onClose() {} } }) }));
  const net = netOf(G);
  const r = net.start({ role: "host", session: sessions[0].session, sessions, peers: sessions.map((s) => ({ id: s.id })) });
  assert.equal(r.ok, true, r.error || "");
  for (const w of wires) w.length = 0;
  const data = { lap: 3, code: "D0", driverId: "drv0", fin: 83.25, time: 81.0625, nested: { a: [1, 2.5, null], s: "é\"q" } };
  const real = JSON.stringify;
  let payloadStringifies = 0;
  JSON.stringify = function (v, ...rest) { if (v === data || (v && v.d === data)) payloadStringifies++; return real.call(this, v, ...rest); };
  try { assert.equal(net.sendEvent(NetPlay.EV.LAP, data), true); } finally { JSON.stringify = real; }
  assert.equal(payloadStringifies, 1, "the payload must be serialised once, not once per session");
  const want = JSON.stringify({ t: NetPlay.EV.LAP, d: data });
  for (const w of wires) assert.deepEqual(w, [want], "each session's wire carries the same bytes as the per-session encoding");
});

test("a partial lobby roster seats connected drivers awaiting HELLO after named peers", () => {
  const G = stubG(4);
  G.cars[1].team = { id: "alpha" }; G.cars[1].seat = 0;
  const net = netOf(G);
  const profiled = fakeSession(), late = fakeSession(), watching = fakeSession();
  const started = net.start({
    role: "host", session: profiled,
    sessions: [{ id: "late", session: late }, { id: "watch", kind: "spectator", session: watching },
      { id: "known", session: profiled }],
    peers: [{ id: "known", profile: { team: "alpha", driver: 0 } }],
  });
  assert.equal(started.ok, true);
  assert.deepEqual(net.status().remotes.map((r) => r.id), [1, 2]);
  assert.equal(net.status().spectators, 1);
  net.hostStart();
  profiled.deliver("armed", {});
  assert.equal(G.netStart, null, "the profiled driver alone cannot release the late driver's grid hold");
  late.deliver("armed", {});
  assert.ok(G.netStart, "both connected drivers are seated; a spectator does not hold the grid");
  net.stop();
});

test("a guest receives the last host settings after a burst and cancels a pending revision on exit", async () => {
  const { G, lobby, peerSays, settle } = await lobbyUp("guest");
  let starts = 0; rec(G).qualiNet.openQualiForNet = () => { starts++; };
  const send = (laps, revision) => peerSays("settings", {
    track: 1, laps, weather: "dry", tod: "day", quali: true, difficulty: "normal", revision,
  });
  try {
    for (let i = 0; i < 8; i++) send(3 + i, i + 1);
    await settle();
    assert.ok(G.raceLaps < 10, "the burst is still rate limited");
    lobby.setReady(true);
    assert.equal(lobby.roomState().selfReady, false, "a guest cannot confirm stale rules");
    peerSays("go", {}); await settle();
    assert.equal(starts, 0, "revisionless GO waits for current rules");
    await sleep(1050);
    assert.equal(G.raceLaps, 10, "the final valid snapshot reached the guest");
    lobby.setReady(true);
    assert.equal(lobby.roomState().selfReady, true, "the final revision can be confirmed");
    for (let i = 0; i < 8; i++) send(4 + i, i + 9);
    await settle();
    lobby.cancel();
    const restored = G.raceLaps;
    await sleep(1050);
    assert.equal(G.raceLaps, restored, "the expired room cannot apply its queued snapshot");
  } finally { lobby.cancel(); }
});

test("a GO behind a burst of unchanged settings starts the approved race once", async () => {
  const { G, lobby, peerSays, settle } = await lobbyUp("guest");
  let starts = 0; rec(G).qualiNet.openQualiForNet = () => { starts++; };
  try {
    lobby.setReady(true);
    for (let i = 0; i < 6; i++) peerSays("settings", {
      track: G.trackIdx, laps: G.raceLaps, weather: G.raceWeather, tod: G.raceTimeOfDay,
      quali: G.raceQuali, difficulty: G.difficulty,
    });
    peerSays("go", { revision: 0 });
    await settle();
    assert.equal(starts, 0);
    await sleep(1050);
    assert.equal(starts, 1);
  } finally { lobby.cancel(); }
});

// ---- a guest's time penalty reaches the host's classification (#10267) ----
// The host never charges a remote car (updateCar returns before track limits; the
// SC and blue-flag watches tick the player only), so the owner's `pen` on its LAP
// is the only way its ledger reaches the sheet. netOrder republishes it; the guest
// applies the host's verdict, and both sides must agree.
test("a guest's +5 s rides its LAP to the host, survives classify + netOrder, and both sheets agree", () => {
  const RaceControl = vm.runInNewContext(src("js/race/race-control.js") + ";RaceControl", {}, { filename: absSrc("js/race/race-control.js") });
  const { G, net, s } = started("host");
  G.lapsTarget = 3; G.raceT = 200;
  const [hostCar, guestCar] = G.cars;
  Object.assign(hostCar, { finished: true, finishT: 198, lap: 4, penalty: 0 });
  guestCar.lap = 4; guestCar.penalty = 0;
  s.deliver("lap", { lap: 4, time: 90, best: 90, code: guestCar.code, fin: 197, pen: 5, pw: "track limits" });
  assert.equal(guestCar.finished, true);
  const adopted = () => { net.adoptOwnerPenalties(G.cars); return [guestCar.penalty, guestCar.penaltyWhy]; };
  assert.equal(guestCar.penalty, 5, "the owner's word counts as it arrives: finishDelay holds the race open for it (#16372 n2)");
  assert.deepEqual(net.ownerPenalty(hostCar), null, "the host's own car is its own ledger");
  assert.deepEqual(adopted(), [5, "track limits"], "endRace adds it no second time");
  s.deliver("lap", { lap: 4, time: null, best: null, code: guestCar.code, pen: -1, invalid: true });   // the host takes 4 LAPs a window; net-wire-schema pins the other bounds
  s.deliver("lap", { lap: 4, time: null, best: null, code: guestCar.code, pen: 0, invalid: true });
  assert.deepEqual(adopted(), [5, "track limits"], "an invalid or smaller report never lowers it (the rest of pen's bounds: net-wire-schema)");
  s.deliver("lap", { lap: 4, time: null, best: null, code: guestCar.code, invalid: true, pen: 15, pw: "track limits; overtaking under caution" });
  assert.equal(guestCar.finishT, 197, "a post-flag ledger resend (scPassCall) changes no finish");
  assert.deepEqual(adopted(), [15, "track limits; overtaking under caution"], "a give-back charged at the flag still reaches the host");
  Object.assign(guestCar, { penalty: 5, penaltyWhy: "track limits" });

  const classifyOn = (cars) => {
    const fin = cars.filter((c) => c.finished && !c.retired).sort(RaceControl.finishOrder);
    return RaceControl.classify(cars, fin, cars.filter((c) => !c.finished && !c.retired), cars.filter((c) => c.retired));
  };
  const hostOrder = Array.from(net.netOrder(classifyOn(G.cars)), (c) => c.driverId);
  const rows = s.sent.filter((e) => e.t === "result").at(-1).d;
  assert.equal(hostOrder.indexOf(hostCar.driverId) < hostOrder.indexOf(guestCar.driverId), true, "197 + 5 s ranks behind 198");
  assert.equal(rows.find((e) => e.d === guestCar.driverId).p, 5, "netOrder publishes the guest's penalty");

  // The guest's own screen: its car carries the +5 s it saw on track; the host's verdict rules.
  const guest = started("guest"), guestCars = guest.G.cars;
  G.cars.forEach((c, i) => Object.assign(guestCars[i], { driverId: c.driverId, code: c.code, lap: c.lap, finished: c.finished, finishT: c.finishT, penalty: 0 }));
  guestCars[1].penalty = 5;
  guest.s.deliver("result", rows);
  const guestOrder = Array.from(guest.net.netOrder(guestCars.slice()), (c) => c.driverId);
  assert.equal(guestCars[1].penalty, 5, "the sheet keeps the +5 s instead of wiping it to 0");
  assert.equal(guestCar.penalty, 5);
  assert.deepEqual(guestOrder, hostOrder, "both peers show the same order");
});

for (const role of ["host", "guest"]) test(`a penalty that reaches the ${role} after it filed its order changes nothing (#16718 m1)`, () => {
  const { G, net, s } = started(role);
  G.lapsTarget = 3; G.raceT = 200;
  const friend = G.cars[1], lap = (best, pen) => s.deliver("lap", { lap: 4, time: null, best, code: friend.code, invalid: true, pen, pw: "track limits" });
  G.cars.forEach((c, i) => Object.assign(c, { finished: true, finishT: 197 + i, lap: 4, penalty: 0 }));
  lap(90, 5);
  assert.equal(friend.penalty, 5, "before the order is filed the owner's penalty counts");
  net.netOrder(G.cars.slice());
  lap(80, 15);
  assert.equal(friend.best, 80, "the late LAP did arrive");
  assert.equal(friend.penalty, 5, "the race is settled");
  assert.equal(net.ownerPenalty(friend).pen, 5, "nothing is kept for a later sheet either");
});

// #10714: __apex.lobbyFake(true)'s 25 ms pump was cleared only by lobbyFake(false), so a lobby cancel
// or peer close left it ticking for the life of the page. Fake timers: the pump must stop on its own.
test("lobbyFake pump stops after the peer closes, and after netStop", () => {
  const timers = new Map(); let nextId = 1; let pumps = 0; let far = null;
  const { OPEN, CLOSED } = NetTransport.STATUS;
  const ctx = vm.createContext({
    setInterval: (fn) => { const id = nextId++; timers.set(id, fn); return id; },
    clearInterval: (id) => { timers.delete(id); },
    performance: { now: () => 0 },
    NetSession: { autoPong() {} },
    NetTransport: { STATUS: NetTransport.STATUS, loopback: () => [{}, (far = { status: OPEN, pump() { pumps++; } })] },
    Object,
  });
  vm.runInContext(src("js/agent/apex-net.js") + ";globalThis.ApexNet = ApexNet;", ctx, { filename: absSrc("js/agent/apex-net.js") });
  const advance = (ms) => { for (let t = 0; t < ms; t += 25) for (const fn of [...timers.values()]) fn(); };
  let factory = null;
  const G = { netLobby: { setTransportFactory(f) { factory = f; } }, netPlay: { stop: () => true } };
  const hooks = ctx.ApexNet.hooks(G, { resetStartLights() {} });

  assert.equal(hooks.lobbyFake(true), true);
  factory({ role: "host" });                  // the lobby builds its transport
  advance(100);
  assert.equal(pumps, 4, "the pump runs while the peer is open");
  far.status = CLOSED;                        // a lobby cancel/close closes the far end
  advance(100);
  assert.equal(pumps, 4, "the pump callback did not run again on a closed peer");
  assert.equal(timers.size, 0, "the interval is cleared");

  factory({ role: "guest" });                 // netStop ends a live pump too
  advance(50);
  assert.equal(pumps, 6);
  hooks.netStop();
  advance(100);
  assert.equal(pumps, 6);
  assert.equal(timers.size, 0);
});

// ---- a friend's failed car, and where a retired car is solid (#16476) ------
/** One real game on a street circuit (no run-off: a retired car stays on the road), NetPlay fed by hand. */
async function streetRace(role, fn, s = fakeSession()) {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const game = await createGame({ track: "singapore", carMeshes: false });
  try {
    await game.race("singapore", "day", "dry", { laps: 5 });
    game.apex.headless(true); game.apex.go();
    const { G } = game, net = G.netPlay;
    assert.equal(net.start({ role, session: s }).ok, true);
    const friend = G.cars.find((c) => c.human && !c.local), L = G.track.total;
    const place = (c, at, x, speed, lap = 2) => {
      c.s = at; c.x = c.xVis = x; c.lap = lap; c.prog = (lap - 1) * L + at; c.speed = speed;
      const w = G.worldFromTrack(at, x); c.px = w.x; c.pz = w.z;
    };
    return await fn({ game, G, net, s, friend, place, L });
  } finally { game.close(); }
}
/** What the banner says about retirements while `act` runs and for 6 s of frames after it (a second one would queue). */
function retirementBanners(game, act) {
  const doc = game.sandbox.document, el = doc.getElementById("announce-text"), card = doc.getElementById("announce"), got = [];
  let t = performance.now(), text = el.textContent;
  for (let i = 0; i < 1200 && !card.hidden; i++) game.pumpFrame(t += 1000 / 60);
  assert.ok(card.hidden, "the banner is free first");
  Object.defineProperty(el, "textContent", { configurable: true, get: () => text, set(v) { text = v; if (/RETIRE/.test(v)) got.push(String(v)); } });
  try { act(); for (let i = 0; i < 360; i++) game.pumpFrame(t += 1000 / 60); } finally { delete el.textContent; }
  return got;
}

for (const role of ["host", "guest"]) for (const reason of ["engine", "stationary"])
  test(`on the ${role}'s phone a friend out with "${reason}" is parked at the roadside, announced once, not sent back`, () =>
    streetRace(role, ({ game, G, s, friend, place }) => {
      s.sent.length = 0;
      const out = { lap: 2, time: null, best: null, code: friend.code, driverId: friend.driverId, retired: reason, invalid: true };
      const said = retirementBanners(game, () => { place(friend, 400, 1, 60); s.deliver("lap", out); s.deliver("lap", out); });
      assert.equal(friend.retired, true); assert.equal(friend.dnf, reason);
      assert.equal(friend.speed, 0, "not frozen at its last speed");
      assert.ok(Math.abs(friend.x) > 4, `pulled over to the barrier: x ${friend.x}`);
      assert.equal(friend.parkedOnRoad, true, "on a street circuit it is a body the others avoid");
      assert.deepEqual(said, ["RETIREMENT — " + friend.code], "one banner, and it names the friend");
      assert.deepEqual(s.sent.filter((e) => e.t === "lap"), [], "the owner's own word is not sent back");
      assert.equal(G.player.retired, false);
    }));

test("a friend's retirement that lands while the host's AI stands in is parked, and not sent as the host's own", () =>
  streetRace("host", ({ G, s, net, friend, place }) => {
    place(friend, 400, 1, 60);
    G.setCarRole(friend, false, false);   // what goLocal does to a silent friend
    s.sent.length = 0;
    s.deliver("lap", { lap: 2, time: null, best: null, code: friend.code, retired: "engine", invalid: true });
    assert.equal(friend.retired, true); assert.equal(friend.speed, 0);
    assert.deepEqual(s.sent.filter((e) => e.t === "lap"), []);
    assert.equal(net.reportLap({ lap: 2 }), true, "the host's next report goes out as usual");
  }));

test("a silent friend's retirement, then a pose: the car stays whole where it was parked", () =>
  streetRace("host", ({ G, s, net, friend, place }) => {
    const wire = G.wireId(friend), pose = (at) => ({ s: at, x: 1, head: 0, speed: 50, gear: 5, lap: 1 });
    let t = 100_000;
    for (let i = 0; i < 10; i++, t += 50) { s.feed(t, wire, pose(100 + i), t); net.tick(t); }
    assert.equal(friend.human, true); assert.ok(friend.s > 95 && friend.s < 115, `posed from the wire: s ${friend.s}`);
    net.tick(t += 30_000);
    assert.equal(friend.human, false, "precondition: the host's AI stands in");
    place(friend, 900, 1, 50, 1);   // it drove on
    s.deliver("lap", { lap: 1, time: null, best: null, code: friend.code, retired: "engine", invalid: true });
    const parked = [friend.s, friend.lap, friend.prog, friend.px, friend.pz];
    for (let i = 0; i < 4; i++) { t += 50; s.feed(t, wire, pose(140), t); net.tick(t); }
    assert.equal(friend.human, true, "precondition: the friend is back");
    assert.deepEqual([friend.s, friend.lap, friend.prog, friend.px, friend.pz], parked, "one place for contact, avoidance and flags");
    assert.equal(friend.speed, 0);
  }, stateSession()));

test("a networked car that retires stops blocking the place it was last predicted, and is solid where it is parked", () =>
  streetRace("guest", ({ game, G, s, net, place, L }) => {
    const ai = G.cars.find((c) => !c.human && net.owns(c)), me = G.player;
    const epoch = s.sent.find((e) => e.t === "model").d.epoch;
    for (const c of G.cars) if (c !== me && c !== ai) place(c, L / 2, 0, 0);
    place(ai, 60, 0.5, 30);
    Object.assign(ai, { _nOk: true, _nProg: ai.prog, _nX: 0.5, _nSpd: 10 });   // as tick() leaves a moving remote
    s.deliver("lap", { lap: 2, time: null, best: null, code: ai.code, driverId: ai.driverId, retired: "engine", invalid: true, epoch });
    assert.equal(ai.retired, true); assert.equal(ai.parkedOnRoad, true);
    const Collide = vm.runInContext("Collide", game.ctx), dt = 1 / 60;
    const drive = (x) => {   // through the real contact pass, at a steady 30 m/s
      const col = Collide.create(G, () => {}); place(me, 40, x, 30);
      for (let i = 0; i < 90; i++) {
        me.s += me.speed * dt; me.prog += me.speed * dt;
        col.resolveCollisions([me, ai], dt);
      }
      return me.speed;
    };
    assert.equal(drive(0.5), 30, "nothing is there any more");
    assert.ok(drive(ai.x) < 29, "the parked car still is");
  }));

test("the host's results wait for a friend's +5 s: an AI car 3 s behind finishes ahead", () => {
  const RC = vm.runInNewContext(src("js/race/race-control.js") + ";RaceControl", {}, { filename: absSrc("js/race/race-control.js") });
  const G = stubG(3), net = netOf(G), s = fakeSession();
  assert.equal(net.start({ role: "host", session: s }).ok, true);
  const [host, friend, ai] = G.cars;
  G.lapsTarget = 3; G.raceT = 200;
  Object.assign(host, { finished: true, finishT: 195, lap: 4, penalty: 0 });
  friend.lap = 4; Object.assign(ai, { lap: 3, finished: false });
  s.deliver("lap", { lap: 4, time: 90, best: 90, code: friend.code, fin: 200, pen: 5, pw: "track limits" });
  assert.equal(friend.finished, true);
  assert.equal(RC.finishDelay(G.cars, 202.5, 3), 0, "the race stays open while the penalty runs");
  Object.assign(ai, { finished: true, finishT: 203, lap: 4, penalty: 0 });
  assert.ok(RC.finishDelay(G.cars, 203, 3) > 0, "everyone is home: settle");
  net.adoptOwnerPenalties(G.cars);
  assert.deepEqual([...G.cars].sort(RC.finishOrder).map((c) => c.code), [host.code, ai.code, friend.code]);
});
