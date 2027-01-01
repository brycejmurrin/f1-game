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
    G.raceGrid = "rev10";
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

async function pairLobbies(hostSetup) {
  const host = await createGame({ track: "monza", carMeshes: false });
  const guest = await createGame({ track: "monza", carMeshes: false });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pump = async (pred, what, turns = 800) => {
    for (let i = 0; i < turns && !pred(); i++) { await sleep(25); host.flushTimers(true); guest.flushTimers(true); }
    assert.ok(pred(), what);
  };
  host.apex.headless(true); guest.apex.headless(true);
  host.G.quitToMenu(); guest.G.quitToMenu();
  if (hostSetup) hostSetup(host, guest);
  const H = host.G.netLobby, J = guest.G.netLobby;
  let pair = null;
  H.setTransportFactory(() => (pair = host.sandbox.NetTransport.loopback({ latencyMs: 0 }))[0]);
  J.setTransportFactory(() => pair[1]);
  H.open(); await H.host(); H.watchForOpen();
  J.open(); assert.equal((await J.join()).ok, true); J.watchForOpen();
  await pump(() => H.status().guests === 1 && J.status().connected && J.roomState().peer, "both lobbies reached the room");
  for (const L of [H, J]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
  return { host, guest, H, J, pump, sleep };
}

const RULE_KEYS = ["raceLaps", "raceWeather", "raceTimeOfDay", "raceQuali", "raceGrid",
  "difficulty", "raceTyreWear", "raceReliability", "raceDirtyAir", "aiPace", "raceDamage",
  "raceChangeable", "seed", "raceRound"];

test("every host rule away from default lands on the guest, then leave restores the guest", async () => {
  const guestBefore = {};
  let guestDuel = false;
  const { host, guest, H, J, pump } = await pairLobbies((h, g) => {
    h.G.raceLaps = 7;
    h.G.raceWeather = "rain";
    h.G.raceTimeOfDay = "night";
    h.G.raceQuali = true;
    h.G.raceGrid = "quali";
    h.G.difficulty = "hard";
    h.G.raceTyreWear = "real";
    h.G.raceReliability = "real";
    h.G.raceDirtyAir = "real";
    h.G.aiPace = "real";
    h.G.raceDamage = true;
    h.G.raceChangeable = true;
    h.G.seed = 7777;
    h.G.raceRound = 4;
    h.G.duel = true;
    g.G.raceLaps = 3;
    g.G.raceWeather = "dry";
    g.G.raceTimeOfDay = "day";
    g.G.difficulty = "easy";
    g.G.seed = 1111;
    g.G.duel = false;
    g.G.wxArcPlan = { to: "dry", dur: 1 };
    for (const k of RULE_KEYS) guestBefore[k] = g.G[k];
    guestDuel = g.G.duel;
  });
  try {
    await pump(() => guest.G.raceLaps === 7 && guest.G.seed === 7777, "guest took the host rules");
    for (const k of RULE_KEYS) assert.equal(guest.G[k], host.G[k], "guest " + k + " matches host");
    assert.equal(guest.G.raceTimeOfDay, "night");
    assert.equal(guest.G.difficulty, "hard");
    assert.ok(host.G.wxArcPlan && host.G.wxArcPlan.to, "the host drew a weather arc");
    assert.equal(guest.G.wxArcPlan && guest.G.wxArcPlan.to, host.G.wxArcPlan.to, "guest holds the host weather arc");
    assert.equal(guest.G.wxArcPlan && guest.G.wxArcPlan.dur, host.G.wxArcPlan.dur);
    const hostParts = (H.roomState().peers[0] && H.roomState().peers[0].parts) || null;
    assert.ok(hostParts != null || guest.G.getTeamParts, "HELLO carried a parts setup");
    J.setReady(true);
    await pump(() => H.roomState().peerReady, "ready");
    H.setReady(true);
    assert.equal(H.startFromRoom(), true);
    await pump(() => host.G.state === "quali" || host.G.netLobby.qualifying() || host.G.state === "count", "start", 2400);
    assert.equal(host.G.duel, false, "the room race is not a duel");
    J.cancel(); H.cancel();
    host.flushTimers(true); guest.flushTimers(true);
    assert.equal(guest.G.raceLaps, guestBefore.raceLaps, "leave restored the guest lap count");
    assert.equal(guest.G.raceTimeOfDay, guestBefore.raceTimeOfDay, "leave restored time of day");
    assert.equal(guest.G.difficulty, guestBefore.difficulty, "leave restored difficulty");
    assert.equal(guest.G.duel, guestDuel, "leave restored duel");
    assert.equal(host.G.duel, true, "leave restored the host duel flag");
    assert.equal(guest.G.wxArcPlan, null, "leave cleared the borrowed weather arc");
  } finally { host.close(); guest.close(); }
});

test("a host qualifying time keeps three decimals on the guest sheet", async () => {
  const { host, guest, H, J, pump } = await pairLobbies((h, g) => {
    h.G.raceLaps = 3; h.G.raceQuali = true; h.G.raceGrid = "quali"; h.G.seed = 4242;
    h.G.teamIdx = 0; g.G.teamIdx = 1;
  });
  try {
    J.setReady(true);
    await pump(() => H.roomState().peerReady, "ready");
    H.setReady(true);
    assert.equal(H.startFromRoom(), true);
    await pump(() => H.qualifying() && J.qualifying(), "friend qualifying", 2400);
    host.sandbox.document.getElementById("q-sim").onclick();
    guest.sandbox.document.getElementById("q-sim").onclick();
    const hostId = host.G.player.driverId;
    assert.equal(H.reportQuali(hostId, 81.234), true);
    host.flushTimers(true); guest.flushTimers(true);
    await pump(() => {
      const driven = guest.made.QualiNet.driven(0);
      const t = driven && typeof driven.get === "function" ? driven.get(hostId) : null;
      return t != null && Math.abs(t - 81.234) < 1e-9;
    }, "guest sheet shows the host time to the thousandth", 400);
    const driven = guest.made.QualiNet.driven(0);
    assert.equal(+Number(driven.get(hostId)).toFixed(3), 81.234, "three decimal places survived the wire");
  } finally { H.cancel(); J.cancel(); host.close(); guest.close(); }
});

test("friend grid slots and the host countdown hold until the start moment", async () => {
  const { host, guest, H, J, pump } = await pairLobbies((h) => {
    h.G.raceLaps = 3; h.G.raceQuali = false; h.G.seed = 4242;
  });
  try {
    J.setReady(true);
    await pump(() => H.roomState().peerReady, "ready");
    H.setReady(true);
    assert.equal(H.startFromRoom(), true);
    await pump(() => host.G.state === "count" && guest.G.state === "count", "both countdowns", 2400);
    const humansH = host.G.cars.filter((c) => c.human);
    for (const c of humansH) {
      const g = guest.G.cars.find((x) => x.driverId === c.driverId);
      assert.ok(g);
      assert.equal(g.x, c.x, "human slot x matches");
      assert.equal(g.xVis, c.xVis, "human slot xVis matches");
    }
    host.step(20); guest.step(20);
    assert.equal(host.G.state, "count", "host holds until the moment is named");
    assert.equal(guest.G.state, "count", "guest holds until the moment is named");
    host.apex.go(); guest.apex.go();
    host.step(90); guest.step(90);
    await pump(() => host.G.state === "race" && guest.G.state === "race", "green");
    const orderH = host.G.cars.slice().sort((a, b) => a.gridPos - b.gridPos).map((c) => c.driverId).join(",");
    const orderG = guest.G.cars.slice().sort((a, b) => a.gridPos - b.gridPos).map((c) => c.driverId).join(",");
    assert.equal(orderG, orderH, "friend grid order matches");
  } finally { H.cancel(); J.cancel(); host.close(); guest.close(); }
});

test("BACK from friend qualifying returns the host to the room with pace freed", async () => {
  const { host, guest, H, J, pump } = await pairLobbies((h) => {
    h.G.raceQuali = true; h.G.raceGrid = "quali"; h.G.raceLaps = 3;
  });
  try {
    J.setReady(true);
    await pump(() => H.roomState().peerReady, "ready");
    H.setReady(true);
    assert.equal(H.startFromRoom(), true);
    await pump(() => H.qualifying(), "quali opened", 2400);
    assert.equal(H.abortQuali(), true);
    await pump(() => !H.qualifying(), "host BACK left qualifying", 800);
    assert.equal(H.roomState().qualiAborted, true);
    J.setReady(true); H.setReady(true);
    await pump(() => H.roomState().peerReady, "ready again after BACK");
    assert.equal(H.startFromRoom(), true, "host can start again after BACK");
  } finally { H.cancel(); J.cancel(); host.close(); guest.close(); }
});
