/* Friend-race pit and tyre messages through the real encoder and decoder.
 * Each pit state, a second stop, and hards / inters / wets must survive the
 * wire; a pit-phase change must leave at once, with the fitted set, not wait
 * for the 1 Hz scalar refresh.
 *
 * Run: node --test tests/unit/net-strategy-wire-roundtrip.test.mjs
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
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");
globalThis.NetSpectate = eval(src("js/net/spectate.js") + ";NetSpectate");
globalThis.NetSession = eval(src("js/net/session.js") + ";NetSession");
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");
globalThis.Tracks = { sample: (_t, _s, o) => { o.t = [0, 0, 1]; return o; } };
const NetPlay = eval(src("js/net/netplay.js") + ";NetPlay");

const wire = StrategyWire.create();
const SETS = {
  hard: { id: "hard-1", code: "H", life: 1.05, tread: 0, off: -0.004, colour: [0.9, 0.9, 0.93] },
  inter: { id: "inter-1", code: "I", life: 1.00, tread: 1, off: -0.010, colour: [0.1, 0.72, 0.24] },
  wet: { id: "wet-1", code: "W", life: 1.10, tread: 2, off: -0.020, colour: [0.1, 0.4, 0.92] },
};

function car(over = {}) {
  return {
    tyreWear: 0.4, tyreWearF: 0.5, tyreWearR: 0.3, tyreTs: 95, tyreTb: 110,
    tyreGrain: 0.1, tyreBlister: 0, tyreLap0: 3, tyreStints: 1, pitStops: 1,
    pitT: 0, tyreLapAdj: 0.2, pitWorked: 0, pitOutT: 0, tread: 0,
    pitState: "none", pitArmed: false, pitFitted: false, tyreClass: "medium",
    compoundShortAtFinish: null, tyrePhysicalOffset: 0.05,
    tyre: { id: "med-1", code: "M", life: 0.74, tread: 0, off: 0, colour: [1, 1, 0] },
    pitNext: null,
    tyreLog: [{ code: "M", id: "med-1", colour: [1, 1, 0], lap0: 0, lap1: null }],
    ...over,
  };
}

function roundTrip(srcCar) {
  const payload = wire.strategyState(srcCar, 3, "monza", false);
  const encoded = JSON.parse(JSON.stringify(payload));
  const dst = { pitState: "lane", pitStops: 0, tyre: null, tyreClass: null };
  assert.equal(wire.applyStrategy(dst, encoded), true, "the real decoder accepts the encoded packet");
  return dst;
}

test("each pit state, a second stop, and hards inters and wets survive the real codec", () => {
  for (const pitState of ["none", "lane", "box", "out"]) {
    const dst = roundTrip(car({ pitState, pitStops: 2 }));
    assert.equal(dst.pitState, pitState, `pit state ${pitState} arrives`);
    assert.equal(dst.pitStops, 2, "a second stop is counted");
  }
  for (const [cls, set] of Object.entries(SETS)) {
    const dst = roundTrip(car({
      tyreClass: cls, tread: set.tread, tyre: set, pitStops: 2, pitState: "out",
      tyreLog: [
        { code: "M", id: "med-1", colour: [1, 1, 0], lap0: 0, lap1: 8 },
        { code: set.code, id: set.id, colour: set.colour, lap0: 8, lap1: null },
      ],
    }));
    assert.equal(dst.tyreClass, cls, `${cls} class arrives`);
    assert.equal(dst.tyre.id, set.id, `${cls} set id arrives`);
    assert.equal(dst.tyre.life, set.life, `${cls} life ${set.life} is inside the wire bound`);
    assert.equal(dst.pitStops, 2);
    assert.equal(dst.tyreLog.length, 2, `${cls} stint log keeps both stops`);
    assert.equal(dst.tyreLog[1].code, set.code);
  }
});

test("a pit-phase change is sent at once, with the fitted set, and none clears PIT", () => {
  const [ta, tb] = NetTransport.loopback({ latencyMs: 0 });
  const hs = NetSession.create({ transport: ta }), gs = NetSession.create({ transport: tb });
  const G = netStubG(2, 0, { track: { total: 5000, n: 500, def: { id: "monza" } } });
  const local = G.cars[0];
  Object.assign(local, car({ pitState: "none", pitStops: 0, tyreClass: "medium" }));
  const net = NetPlay.create(G);
  assert.equal(net.start({ role: "host", session: hs, sessions: [{ id: 1, session: hs }], peers: [{ id: 1, profile: null }] }).ok, true);
  const guestG = netStubG(2, 1, { track: { total: 5000, n: 500, def: { id: "monza" } } });
  const guest = NetPlay.create(guestG);
  assert.equal(guest.start({ role: "guest", session: gs }).ok, true);

  let now = 10_000;
  const pump = () => { hs.pump(now); gs.pump(now); net.tick(now); guest.tick(now); };
  for (let i = 0; i < 8; i++) { now += 25; pump(); }

  now += 50;
  local.pitState = "lane";
  local.pitStops = 1;
  pump();
  assert.equal(guestG.cars[0].pitState, "lane", "pit entry reaches the guest without waiting a second");
  assert.ok(guestG.cars[0].tyre, "a phase change carries the fitted set");

  now += 50;
  local.pitState = "box";
  local.tyre = SETS.hard;
  local.tyreClass = "hard";
  local.tread = 0;
  local.pitStops = 2;
  pump();
  assert.equal(guestG.cars[0].pitState, "box");
  assert.equal(guestG.cars[0].tyre.life, 1.05, "hards life 1.05 arrives on the phase packet");
  assert.equal(guestG.cars[0].pitStops, 2);

  now += 50;
  local.pitState = "out";
  pump();
  assert.equal(guestG.cars[0].pitState, "out");

  now += 50;
  local.pitState = "none";
  pump();
  assert.equal(guestG.cars[0].pitState, "none", "leaving the pits sends none, so the tower drops PIT");
  net.stop();
  guest.stop();
});
