/* NetPlay's deps bag (#9281 m2): NetPlay.create takes game.js's netPlayDeps() bag, never the G façade. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { netStubG, netPlayDepsIn, netPlayDepsMembers } from "../helpers/fake-g.mjs";
import { ROOT } from "../helpers/root.mjs";

seedLogGlobal();
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
globalThis.M4 = eval(src("js/core/mat4.js") + ";M4");
globalThis.NetInterp = eval(src("js/net/interp.js") + ";NetInterp");
globalThis.NetSnapshot = eval(src("js/net/snapshot.js") + ";NetSnapshot");
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");
globalThis.NetSpectate = eval(src("js/net/spectate.js") + ";NetSpectate");
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");
globalThis.Tracks = { sample: (_track, _s, out) => { out.t[0] = 0; out.t[2] = 1; return out; } };
const NetPlay = eval(src("js/net/netplay.js") + ";NetPlay");

/** The deps members netplay.js reads (comments stripped). */
function reads() {
  const code = src("js/net/netplay.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return new Set([...code.matchAll(/\bdeps\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
}

/** A bag that throws on any read of a name game.js's netPlayDeps() does not carry. */
function strictBag(n) {
  const have = netPlayDepsMembers(), bag = netStubG(n, 0, { track: { total: 5000, n: 500, def: { id: "monza" } } });
  return new Proxy(bag, {
    get(t, k, r) {
      if (typeof k === "string" && !have.has(k)) throw new Error("NetPlay read a non-dep: " + k);
      return Reflect.get(t, k, r);
    },
  });
}

const session = () => ({
  onSnapshot() { return this; }, onClose() { return this; }, onEvent() { return this; }, clearHandlers() { return this; },
  sendEvent: () => true, sendState: () => true, pump: () => true, alive: () => true, close() {},
  peerToLocal: (t) => t, setTimeoutMs: (ms) => ms, stats: () => ({}),
});

test("game.js netPlayDeps() carries exactly the members NetPlay reads", () => {
  const have = netPlayDepsMembers(), need = reads();
  assert.deepEqual([...need].filter((k) => !have.has(k)), [], "NetPlay reads a member the bag lacks");
  assert.deepEqual([...have].filter((k) => !need.has(k)), [], "the bag carries a member NetPlay never reads");
});

test("netPlayDeps() reads live state, never a snapshot of a let, and writes netNow/netStart through G", () => {
  let now = null;
  const G = {
    get cars() { return scope.cars; }, get raceT() { return scope.raceT; },
    get netNow() { return now; }, set netNow(v) { now = v; },
    get netStart() { return null; }, set netStart(_v) {},
  };
  for (const k of ["track", "player", "lapsTarget", "wireId", "setCarRole", "retireCar", "announce", "applyCaution",
    "cautionLevel", "worldFromTrack"]) G[k] = null;
  const scope = { G, Object, Number, Math, cars: [1], raceT: 4, gridPreOrdered: false, qualiNet: null, state: "race", netGreen: null };
  const bag = netPlayDepsIn(scope);
  scope.cars = [1, 2]; scope.raceT = 9; scope.gridPreOrdered = true; scope.qualiNet = "q";
  assert.deepEqual(bag.cars, [1, 2]);
  assert.equal(bag.raceT, 9);
  assert.equal(bag.gridPreOrdered, true);
  assert.equal(bag.qualiNet, "q");
  assert.equal(bag.netRaceT, 9, "no shared green yet: the session clock is the local raceT");
  scope.netGreen = { base: 0, now: () => 12000 };
  assert.equal(bag.netRaceT, 12, "racing on a shared green: its elapsed seconds");
  bag.netNow = 77;
  assert.equal(now, 77, "a NetPlay write lands on G's own netNow");
});

test("a host starts and ticks on a bag that throws on any non-member read (no G anywhere)", () => {
  assert.equal(typeof globalThis.G, "undefined");
  const net = NetPlay.create(strictBag(3));
  assert.equal(net.start({ role: "host", session: session() }).ok, true);
  for (let i = 1; i <= 5; i++) net.tick(1000 + i * 50);
  assert.equal(net.active(), true);
});
