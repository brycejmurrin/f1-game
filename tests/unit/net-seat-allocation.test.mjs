/* net-seat-allocation.test.mjs — LobbyRoster.peerSeats / firstFreeSeat / seatMove (#7929 B): the VS FRIEND seat
   allocation as pure functions. Run: node --test tests/unit/net-seat-allocation.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const LobbyRoster = eval(fs.readFileSync(path.join(ROOT, "js/net/lobby-roster.js"), "utf8") + ";LobbyRoster");
const T = (id, n = 2, extra = {}) => Object.assign({ id, drivers: Array.from({ length: n }, (_, i) => ({ name: id + i })) }, extra);
const TEAMS = [T("alpha"), T("beta"), T("mine", 2, { custom: true }), T("legends", 2, { legends: true })];
const isReal = (t) => !t.custom && !t.legends;

test("peerSeats: empty off-line, filtered by keep, driver defaults to 0, unseated peers skipped", () => {
  const peers = new Map([["g1", { team: "alpha", driver: 1 }], ["g2", { team: "beta" }], ["g3", {}], ["g4", null]]);
  assert.deepEqual(LobbyRoster.peerSeats(peers, false), []);
  assert.deepEqual(LobbyRoster.peerSeats(peers, true), [{ team: "alpha", driver: 1 }, { team: "beta", driver: 0 }]);
  assert.deepEqual(LobbyRoster.peerSeats(peers, true, (k) => k === "g2"), [{ team: "beta", driver: 0 }]);
});

const FIRST_FREE = [
  ["nothing blocked, preferred team", "beta", [], { team: "beta", driver: 0 }],
  ["preferred driver 0 held -> its teammate", "alpha", [{ team: "alpha", driver: 0 }], { team: "alpha", driver: 1 }],
  ["preferred team full -> first real team with room", "alpha", [{ team: "alpha", driver: 0 }, { team: "alpha", driver: 1 }], { team: "beta", driver: 0 }],
  ["no preference (custom car) -> first real seat", null, [], { team: "alpha", driver: 0 }],
  ["unknown preference -> first real seat", "nope", [], { team: "alpha", driver: 0 }],
  ["every real seat held -> null (never custom/legends)", "alpha",
    [0, 1].flatMap((d) => ["alpha", "beta"].map((team) => ({ team, driver: d }))), null],
];
for (const [name, prefer, blocked, want] of FIRST_FREE) {
  test(`firstFreeSeat: ${name}`, () => assert.deepEqual(LobbyRoster.firstFreeSeat(TEAMS, isReal, prefer, blocked), want));
}

test("seatMove: keeps a free seat, yields a held one, leaves a custom car, reports a full grid", () => {
  const mine = { team: "alpha", driver: 0 };
  assert.equal(LobbyRoster.seatMove(TEAMS, isReal, mine, [], false), null, "nothing to yield to");
  assert.equal(LobbyRoster.seatMove(TEAMS, isReal, mine, [{ team: "alpha", driver: 1 }], false), null, "seat not held");
  assert.deepEqual(LobbyRoster.seatMove(TEAMS, isReal, mine, [{ team: "alpha", driver: 0 }], false), { move: { team: "alpha", driver: 1 } });
  assert.deepEqual(LobbyRoster.seatMove(TEAMS, isReal, { team: "mine", driver: 0 }, [], true), { move: { team: "alpha", driver: 0 } }, "custom always moves");
  const full = [0, 1].flatMap((d) => ["alpha", "beta"].map((team) => ({ team, driver: d })));
  assert.deepEqual(LobbyRoster.seatMove(TEAMS, isReal, mine, full, false), { move: null });
});

// #11948 D3: NetPlay.start seats ONE human car per peer id; a repeated id
// overwrote peerCar and left the first car orphaned as a human remote.
test("NetPlay.start: two peers with one id seat one human car", async () => {
  const { seedLogGlobal } = await import("../helpers/seed-log.mjs");
  const { netStubG } = await import("../helpers/fake-g.mjs");
  seedLogGlobal();
  const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
  for (const [name, rel] of [["M4", "js/core/mat4.js"], ["NetInterp", "js/net/interp.js"], ["NetSnapshot", "js/net/snapshot.js"],
    ["NetBytes", "js/net/bytes.js"], ["NetWire", "js/net/wire-schema.js"], ["NetSpectate", "js/net/spectate.js"],
    ["NetSession", "js/net/session.js"], ["QualiWire", "js/net/quali-wire.js"], ["StrategyWire", "js/net/strategy-wire.js"],
    ["CarFields", "js/race/car-fields.js"]]) globalThis[name] = (0, eval)(src(rel) + ";" + name);
  const NetPlay = (0, eval)(src("js/net/netplay.js") + ";NetPlay");
  globalThis.Tracks = { sample: (_t, _s, out) => { out.t[0] = 0; out.t[2] = 1; return out; } };
  const session = { clearHandlers() { return this; }, onSnapshot() { return this; }, onClose() { return this; }, onEvent() { return this; },
    sendEvent: () => true, sendState: () => true, pump: () => true, alive: () => true, lagMs: () => 0, rtt: () => 0, synced: () => true,
    peerToLocal: (t) => t, localToPeer: (t) => t, stats: () => ({}), close: () => true };
  const G = netStubG(3, 0, { raceT: 400, worldFromTrack: (s, x) => ({ x: s, z: x }), netRaceT: undefined });
  const net = NetPlay.create(G);
  const r = net.start({ role: "guest", session, peers: [{ id: "h" }, { id: "h" }] });
  assert.equal(r.ok, true, r.error || "");
  assert.equal(net.status().remotes.length, 1, "one remote for one id");
  assert.equal(G.cars.filter((c) => c._nHuman).length, 1, "no orphaned human car");
});
