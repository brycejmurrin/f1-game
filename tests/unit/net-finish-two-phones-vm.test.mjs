/* Friend race finish: host and guest must publish the same result sheet.
 * Two real game VMs over NetTransport.loopback. Drive game.js's own finish
 * (penalty, invalid last lap, crash across the line, late message) and compare
 * classification rows. Check behaviour, not source text.
 * The host gates a remote lap (gateLap): jump through mid-track, wait the
 * SPEED_LIMIT floor, then cross. apex.step does not call netPlay.tick.
 * Run: node --test tests/unit/net-finish-two-phones-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const sheet = (g) => {
  const c = g.apex.classification();
  return (c && c.rows ? c.rows : []).map((r) => ({
    code: r.code, pos: r.pos, status: r.status,
    penalty: r.timePenaltyS || r.penalty || 0,
    time: r.time,
  }));
};

async function pairRace(opts = {}) {
  const host = await createGame({ track: "monza", carMeshes: false });
  const guest = await createGame({ track: "monza", carMeshes: false });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let netNow = 100000;
  const netTick = () => {
    netNow += 1000 / 60;
    host.apex.netTick(netNow);
    guest.apex.netTick(netNow);
  };
  const pump = async (pred, what, turns = 2400) => {
    for (let i = 0; i < turns && !pred(); i++) {
      await sleep(25);
      host.flushTimers(true); guest.flushTimers(true);
      netTick();
    }
    assert.ok(pred(), what);
  };
  host.apex.headless(true); guest.apex.headless(true);
  host.G.quitToMenu(); guest.G.quitToMenu();
  host.G.raceLaps = opts.laps || 1;
  host.G.seed = 4242;
  host.G.teamIdx = 0; guest.G.teamIdx = 1;
  const H = host.G.netLobby, J = guest.G.netLobby;
  let pair = null;
  H.setTransportFactory(() => (pair = host.sandbox.NetTransport.loopback({ latencyMs: opts.latencyMs || 0 }))[0]);
  J.setTransportFactory(() => pair[1]);
  H.open(); await H.host(); H.watchForOpen();
  J.open(); assert.equal((await J.join()).ok, true); J.watchForOpen();
  await pump(() => H.status().guests === 1 && J.status().connected && J.roomState().peer, "both lobbies reached the room");
  for (const L of [H, J]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
  J.setReady(true);
  await pump(() => H.roomState().peerReady, "the guest's READY reached the host");
  H.setReady(true);
  assert.equal(H.startFromRoom(), true);
  await pump(() => host.G.state === "count" && guest.G.state === "count", "both races reached the countdown");
  host.apex.go(); guest.apex.go();
  host.step(90); guest.step(90);
  netTick();
  await pump(() => host.G.state === "race" && guest.G.state === "race", "both races went green");
  for (const g of [host, guest]) {
    const ai = g.G.cars.map((c, i) => (!c.human ? i : -1)).filter((i) => i >= 0);
    for (let n = 1; n < ai.length; n++) g.apex.retire(ai[n]);
  }
  return {
    host, guest, H, J, pump, sleep, netTick,
    get netNow() { return netNow; },
    set netNow(v) { netNow = v; },
    close() { H.cancel(); J.cancel(); host.close(); guest.close(); },
  };
}

async function earnLap(host, guest, netTick) {
  const L = host.G.track.total;
  for (const g of [host, guest]) g.apex.jump(0.5, 80, 0);
  for (let i = 0; i < 20; i++) { host.step(1); guest.step(1); netTick(); }
  const wait = Math.ceil((L / 200) * 60) + 15;
  for (let i = 0; i < wait; i++) { host.step(1); guest.step(1); netTick(); }
  for (const g of [host, guest]) {
    g.apex.jump((L - 40) / L, 80, 0);
    g.apex.setInput({ throttle: true, steer: 0 });
  }
  const lapH = host.G.player.lap, lapG = guest.G.player.lap;
  for (let i = 0; i < 240 && (host.G.player.lap === lapH || guest.G.player.lap === lapG); i++) {
    host.step(1); guest.step(1); netTick();
  }
  for (let i = 0; i < 30; i++) { host.step(1); guest.step(1); netTick(); }
}

async function driveToResults(host, guest, netTick) {
  await earnLap(host, guest, netTick);
  await earnLap(host, guest, netTick);
  assert.equal(host.G.player.finished, true, "host crossed the line");
  assert.equal(guest.G.player.finished, true, "guest crossed the line");
  const remoteOnHost = () => host.G.cars.find((c) => c.human && !c.local);
  for (let i = 0; i < 180 && !(remoteOnHost() && remoteOnHost().finished); i++) {
    host.step(1); guest.step(1); netTick();
  }
  assert.equal(remoteOnHost() && remoteOnHost().finished, true, "host heard the guest finish");
  host.apex.finishRace();
  for (let i = 0; i < 60 && !guest.G.netPlay.peerResult(); i++) {
    host.step(1); guest.step(1); netTick();
    host.flushTimers(true); guest.flushTimers(true);
  }
  assert.ok(guest.G.netPlay.peerResult(), "guest received the host classification");
  guest.apex.finishRace();
  host.step(5); guest.step(5);
  netTick();
}

test("host and guest result sheets match after a penalty, an invalid last lap, and a crash across the line", async () => {
  const room = await pairRace({ laps: 1 });
  try {
    const { host, guest, netTick } = room;
    await earnLap(host, guest, netTick);
    guest.G.player.penalty = 12;
    guest.G.player.penaltyWhy = "track limits";
    guest.G.player._secValid = false;
    guest.G.player.incidentInvalidLap = true;
    host.apex.incident("crash");
    guest.apex.incident("crash");
    await earnLap(host, guest, netTick);
    assert.equal(host.G.player.finished, true);
    assert.equal(guest.G.player.finished, true);
    const remoteOnHost = host.G.cars.find((c) => c.human && !c.local);
    for (let i = 0; i < 180 && !(remoteOnHost && remoteOnHost.finished); i++) {
      host.step(1); guest.step(1); netTick();
    }
    host.apex.finishRace();
    for (let i = 0; i < 60 && !guest.G.netPlay.peerResult(); i++) {
      host.step(1); guest.step(1); netTick();
    }
    assert.ok(guest.G.netPlay.peerResult(), "guest received the host classification");
    for (let i = 0; i < 180 && guest.G.state !== "results"; i++) {
      host.step(1); guest.step(1); netTick();
    }
    assert.equal(host.G.state, "results");
    assert.equal(guest.G.state, "results", "the guest opens results from the host classification");
    const hs = sheet(host), gs = sheet(guest);
    assert.ok(hs.length > 1 && gs.length === hs.length, "both sheets list the field");
    assert.equal(gs.map((r) => r.code).join(","), hs.map((r) => r.code).join(","), "same order on both phones");
    const guestRowH = hs.find((r) => r.code === guest.G.player.code);
    const guestRowG = gs.find((r) => r.code === guest.G.player.code);
    assert.ok(guestRowH && guestRowG);
    assert.equal(guestRowG.penalty, guestRowH.penalty, "the guest's penalty is on both sheets");
    assert.ok(guestRowH.penalty >= 12, "the host adopted the owner's penalty");
    assert.equal(guestRowH.time, guestRowG.time, "both sheets carry the same guest finish time");
    assert.notEqual(guestRowH.status, "running", "the crash across the line still classified the guest");
    const remote = host.G.cars.find((c) => c.human && !c.local);
    assert.equal(remote && remote.retired, false, "the host did not retire the remote human");
  } finally { room.close(); }
});

test("a guest finish that arrives after a dropout still lands on the host sheet", async () => {
  const room = await pairRace({ laps: 1 });
  try {
    const { host, guest, netTick } = room;
    await earnLap(host, guest, netTick);
    const L = host.G.track.total;
    for (const g of [host, guest]) g.apex.jump(0.5, 80, 0);
    for (let i = 0; i < 20; i++) { host.step(1); guest.step(1); netTick(); }
    const wait = Math.ceil((L / 200) * 60) + 15;
    for (let i = 0; i < wait; i++) { host.step(1); guest.step(1); netTick(); }
    // Guest keeps driving; host hears silence past STALE_MS, then the finish lands.
    for (const g of [host, guest]) {
      g.apex.jump((L - 40) / L, 80, 0);
      g.apex.setInput({ throttle: true, steer: 0 });
    }
    for (let i = 0; i < 420; i++) {
      host.step(1); guest.step(1);
      host.apex.netTick(room.netNow + i * (1000 / 60));
    }
    room.netNow += 420 * (1000 / 60);
    await earnLap(host, guest, netTick);
    for (let i = 0; i < 180 && !host.G.cars.find((c) => c.human && !c.local).finished; i++) {
      host.step(1); guest.step(1); netTick();
    }
    host.apex.finishRace();
    guest.apex.finishRace();
    host.step(5); guest.step(5); netTick();
    assert.equal(host.G.state, "results");
    const row = sheet(host).find((r) => r.code === guest.G.player.code);
    assert.ok(row, "the guest is on the host sheet");
    assert.notEqual(row.status, "running", "a late finish is not left as still racing");
  } finally { room.close(); }
});

test("after the host leaves, the guest sheet still shows the host classification", async () => {
  const room = await pairRace({ laps: 1 });
  try {
    const { host, guest, H, netTick } = room;
    await driveToResults(host, guest, netTick);
    assert.equal(host.G.state, "results");
    const before = sheet(guest).map((r) => r.code);
    H.cancel();
    host.step(30); guest.step(30);
    guest.flushTimers(true);
    const hostOnGuest = guest.G.cars.find((c) => c.human && !c.local);
    if (hostOnGuest) { hostOnGuest.finished = false; hostOnGuest.retired = false; }
    guest.step(5);
    const after = sheet(guest).map((r) => r.code);
    assert.equal(guest.G.state, "results", "the guest stays on the host classification");
    assert.ok(after.length > 1, "the guest sheet still lists the field");
    assert.equal(after.join(","), before.join(","), "the kept host sheet stays on the guest");
    const kept = guest.G.netPlay.lastResult && guest.G.netPlay.lastResult();
    assert.ok(kept, "lastResult holds the host classification after the host left");
  } finally { room.close(); }
});
