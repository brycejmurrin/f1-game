/* Friend race: host and guest must build the SAME AI field and grid.
 * makeCars draws a lane and a skill roll per car and gridUp a jitter per car
 * from the sim stream. The guest's applySettings rewinds that stream to the
 * host's seed; the host used to keep wherever its earlier races left it
 * (lobby.beginRace now rewinds it with the same `G.seed = G.seed`). Two real
 * game VMs, no network: each runs its REAL js/net/lobby.js and they pair over
 * one NetTransport.loopback (#13170 m2), so the guest's seed arrives through
 * its own applySettings rather than a hand-written assignment. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const grid = (G) => G.cars.slice().sort((a, b) => a.gridPos - b.gridPos).map((c) => c.code).join(",");
const skills = (G) => G.cars.map((c) => c.skill).join(",");

// #13170 m2: the guest is a REAL lobby too. Two game VMs, each with its own
// js/net/lobby.js (G.netLobby), paired over ONE NetTransport.loopback: the host's
// SETTINGS reach the guest's applySettings, READY travels both ways, and GO
// starts the guest's own build. Skipping the guest's applySettings (it then
// never holds current settings, never READYs and keeps its own seed and laps)
// or deleting beginRace's host rewind turns this red.
test("a real host and guest lobby over loopback build the same field from the host's seed", async () => {
  const host = await createGame({ track: "monza" }), guest = await createGame({ track: "monza" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pump = async (pred, what, turns = 400) => {
    for (let i = 0; i < turns && !pred(); i++) { await sleep(25); host.flushTimers(true); guest.flushTimers(true); }
    assert.ok(pred(), what);
  };
  const H = host.G.netLobby, J = guest.G.netLobby;
  try {
    // A host that has raced on since its seed was set: its sim stream is NOT at
    // the seed's start, so only beginRace's rewind lines it up with the guest.
    host.apex.headless(true);
    host.G.seed = 4242; host.G.raceLaps = 5;
    host.G.quitToMenu(); await host.G.startRace(); host.step(120);   // makeCars/gridUp draw from the stream
    host.G.quitToMenu(); guest.G.quitToMenu();
    assert.notEqual(guest.G.seed, 4242, "the guest starts on its own seed");
    assert.notEqual(guest.G.raceLaps, 5, "…and its own lap count");
    let pair = null;
    H.setTransportFactory(() => (pair = host.sandbox.NetTransport.loopback({ latencyMs: 0 }))[0]);
    J.setTransportFactory(() => pair[1]);
    H.open(); await H.host(); H.watchForOpen();
    J.open(); assert.equal((await J.join()).ok, true); J.watchForOpen();
    await pump(() => H.status().guests === 1 && J.status().connected && J.roomState().peer, "both lobbies reached the room");
    const order = [];
    for (const [who, g] of [["host", host], ["guest", guest]]) {
      const real = g.G.startRace;
      g.G.startRace = function (...args) { order.push(who); return real.apply(this, args); };
    }
    for (const L of [H, J]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
    J.setReady(true);
    await pump(() => H.roomState().peerReady, "the guest's READY reached the host");
    assert.equal(guest.G.seed, 4242, "the guest's applySettings took the host's seed");
    assert.equal(guest.G.raceLaps, 5, "…and its laps");
    H.setReady(true);
    assert.deepEqual(order, [], "nothing starts before GO");
    assert.equal(H.startFromRoom(), true, "the host's room started");
    await pump(() => host.G.state === "count" && guest.G.state === "count", "both races reached the countdown", 2400);
    assert.deepEqual(order, ["host", "guest"], "the host builds on GO; the guest only once GO arrives");
    assert.equal(skills(guest.G), skills(host.G), "same AI skills");
    assert.equal(grid(guest.G), grid(host.G), "same grid order");
  } finally { H.cancel(); J.cancel(); host.close(); guest.close(); }
});

test("a guest without a qualifying classification grids in the order sent by the host", async () => {
  const guest = await createGame({ track: "monza" });
  try {
    const { G } = guest;
    guest.apex.headless(true);
    G.raceGrid = "quali";
    G.lastOut = true;
    const order = Array.from(G.cars, (c) => c.driverId).reverse();
    assert.ok(order.length > 1);
    await G.startRace({ friend: true, grid: order });
    assert.equal(G.state, "count");
    assert.equal(guest.sandbox.LastOut.run, null, "a solo Last Out preference never arms in a friend lobby");
    assert.deepEqual(Array.from(G.cars).sort((a, b) => a.gridPos - b.gridPos).map((c) => c.driverId), order);
  } finally { guest.close(); }
});

test("without the host rewind the second race diverges (the premise of the fix)", async () => {
  const host = await createGame({}), guest = await createGame({});
  try {
    await host.G.startRace();
    host.apex.headless(true); host.apex.go(); host.step(120);
    host.G.quitToMenu();
    await host.G.startRace();                 // no rewind: the old host path
    guest.G.seed = host.G.seed;
    await guest.G.startRace();
    assert.notEqual(skills(guest.G), skills(host.G));
  } finally { host.close(); guest.close(); }
});
