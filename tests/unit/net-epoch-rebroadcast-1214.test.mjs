/* #11832 A1: a guest's new MODEL epoch re-sends strategy to THAT guest only. An epoch-flapping
   guest used to reset lastStrategy, and the next tick re-sent every relayed human and host AI car
   to ALL guests. */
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
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");
globalThis.NetSession = eval(src("js/net/session.js") + ";NetSession");
const spectatePath = path.join(ROOT, "js/net/spectate.js");
globalThis.NetSpectate = fs.existsSync(spectatePath) ? eval(fs.readFileSync(spectatePath, "utf8") + ";NetSpectate") : undefined;
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.CarFields = eval(src("js/race/car-fields.js") + ";CarFields");
const NetPlay = eval(src("js/net/netplay.js") + ";NetPlay");
globalThis.Tracks = { sample: (_track, _s, out) => { out.t[0] = 0; out.t[2] = 1; return out; } };

function fakeSession() {
  const events = new Map();
  let close = null;
  return {
    sent: [],
    clearHandlers() { events.clear(); close = null; return this; },
    onSnapshot() { return this; },
    onClose(fn) { close = fn; return this; },
    onEvent(type, fn) { if (!events.has(type)) events.set(type, []); events.get(type).push(fn); return this; },
    sendEvent(type, data) { this.sent.push({ type, data }); return true; },
    sendState() { return true; },
    pump() { return true; },
    alive: () => true,
    peerToLocal: (t) => t,
    setTimeoutMs: (ms) => ms,
    stats: () => ({}),
    close() { const fn = close; close = null; if (fn) fn("local"); },
    deliver(type, data) { for (const fn of events.get(type) || []) fn(data); },
  };
}

// A host with two guests, both epochs known, settled past the arrival burst. `flap` runs inside the
// measured tick window; returns the STRATEGY sends guest b received in that window.
function run(flap) {
  const G = netStubG(6, 0, { track: { total: 5000, n: 500, def: { id: "monza" } } });
  for (const c of G.cars) c.lap = 1;
  G.cars[5].retired = true; G.cars[5].dnf = "mechanical";   // a retired AI: its LAP is re-sent on arrival
  const net = NetPlay.create(G);
  const a = fakeSession(), b = fakeSession();
  assert.equal(net.start({ role: "host", session: a,
    sessions: [{ id: "a", session: a, kind: "driver" }, { id: "b", session: b, kind: "driver" }],
    peers: [{ id: "a", kind: "driver" }, { id: "b", kind: "driver" }] }).ok, true);
  const model = a.sent.find((m) => m.type === "model");
  assert.ok(model, "the host announces its model at start");
  const { physics, strategy } = model.data;
  net.tick(1000);
  a.deliver("model", { physics, strategy, epoch: "a-0", ack: true });
  b.deliver("model", { physics, strategy, epoch: "b-0", ack: true });
  for (let t = 1050; t <= 4000; t += 50) net.tick(t);
  const before = b.sent.length, beforeA = a.sent.length;
  flap(a, physics, strategy);
  net.tick(4020);   // inside one tick window: no 1 Hz refresh is due for the local car
  const toB = b.sent.slice(before).filter((m) => m.type === "strategy" || m.type === "lap");
  const toA = a.sent.slice(beforeA).filter((m) => m.type === "strategy");
  net.stop();
  return { toB, toA };
}

test("#11832 A1: 4 distinct MODEL epochs from one guest send no extra STRATEGY to the other guest", () => {
  const quiet = run(() => {});
  const flapped = run((a, physics, strategy) => {
    for (let i = 1; i <= 4; i++) a.deliver("model", { physics, strategy, epoch: "a-" + i, ack: true });
  });
  assert.equal(flapped.toB.filter((m) => m.type === "strategy").length,
    quiet.toB.filter((m) => m.type === "strategy").length,
    "guest b's STRATEGY count in the window is unchanged by a's epoch flapping");
  assert.equal(flapped.toB.length, quiet.toB.length, "nor its LAP re-sends");
  assert.ok(flapped.toA.length > quiet.toA.length, "the flapping guest itself gets the full re-send");
  // The host's 4/s model bucket may drop the last flap; every re-send carries ONE new epoch, never "a-0".
  const epochs = new Set(flapped.toA.map((m) => m.data.epoch));
  assert.equal(epochs.size, 1, "one tick, one epoch: " + [...epochs]);
  assert.notEqual([...epochs][0], "a-0", "stamped with its newest accepted epoch");
});
