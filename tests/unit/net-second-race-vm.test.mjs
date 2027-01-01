/* Two friend races on the same page: the second start must be clean.
 * Two real game VMs over loopback. After race 1's results, start race 2 and
 * check leftover RESULT, wait clock, hostGoing and left wires are gone.
 * Run: node --test tests/unit/net-second-race-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

async function earnLap(games, netTick) {
  const L = games[0].G.track.total;
  for (const g of games) { g.apex.jump(0.5, 0, 0, { keepLap: true }); g.apex.setInput({ throttle: false, steer: 0 }); }
  for (let i = 0; i < 20; i++) { for (const g of games) g.step(1); netTick(); }
  const wait = Math.ceil((L / 200) * 60) + 15;
  for (let i = 0; i < wait; i++) { for (const g of games) g.step(1); netTick(); }
  for (const g of games) {
    g.apex.jump((L - 40) / L, 80, 0, { keepLap: true });
    g.apex.setInput({ throttle: true, steer: 0 });
  }
  const laps = games.map((g) => g.G.player.lap);
  for (let i = 0; i < 240 && games.some((g, n) => g.G.player.lap === laps[n]); i++) {
    for (const g of games) g.step(1); netTick();
  }
  for (let i = 0; i < 30; i++) { for (const g of games) g.step(1); netTick(); }
}

test("a second friend race starts with no leftover RESULT, wait clock, or GO flag", async () => {
  const host = await createGame({ track: "monza", carMeshes: false });
  const guest = await createGame({ track: "monza", carMeshes: false });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let netNow = 100000;
  const netTick = () => {
    netNow += 1000 / 60;
    if (host.G.netPlay.active()) host.apex.netTick(netNow);
    if (guest.G.netPlay.active()) guest.apex.netTick(netNow);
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
  host.G.raceLaps = 1; host.G.seed = 99;
  host.G.teamIdx = 0; guest.G.teamIdx = 1;
  const H = host.G.netLobby, J = guest.G.netLobby;
  let pairEnds = null;
  H.setTransportFactory(() => (pairEnds = host.sandbox.NetTransport.loopback({ latencyMs: 0 }))[0]);
  J.setTransportFactory(() => pairEnds[1]);
  const roomUp = async () => {
    H.open(); await H.host(); H.watchForOpen();
    J.open(); assert.equal((await J.join()).ok, true); J.watchForOpen();
    await pump(() => H.status().guests === 1 && J.status().connected && J.roomState().peer, "room up");
    await pump(() => guest.G.raceLaps === host.G.raceLaps, "guest took SETTINGS");
    for (const L of [H, J]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
  };
  const startRace = async () => {
    J.setReady(true);
    await pump(() => H.roomState().peerReady, "guest ready");
    H.setReady(true);
    assert.equal(H.startFromRoom(), true);
    await pump(() => host.G.state === "count" && guest.G.state === "count", "countdown");
    host.apex.go(); guest.apex.go();
    host.step(90); guest.step(90); netTick();
    await pump(() => host.G.state === "race" && guest.G.state === "race", "green");
    for (const g of [host, guest]) for (const c of g.G.cars) if (!c.human) g.apex.retire(g.G.cars.indexOf(c));
  };
  const finishRace = async () => {
    await earnLap([host, guest], netTick);
    await earnLap([host, guest], netTick);
    host.apex.finishRace();
    for (let i = 0; i < 60 && !guest.G.netPlay.peerResult(); i++) {
      host.step(1); guest.step(1); netTick();
    }
    guest.apex.finishRace();
    host.step(5); guest.step(5); netTick();
    assert.equal(host.G.state, "results");
    assert.equal(guest.G.state, "results");
  };
  try {
    await roomUp();
    await startRace();
    await finishRace();
    const first = guest.apex.classification().rows.map((r) => r.code + ":" + r.pos).join(",");
    assert.ok(first.length > 0);
    host.G.quitToMenu(); guest.G.quitToMenu();
    host.flushTimers(true); guest.flushTimers(true);
    await roomUp();
    await startRace();
    assert.equal(guest.G.netPlay.peerResult(), null, "race 2 green has no leftover RESULT");
    assert.equal(guest.G.state, "race");
    const live = guest.apex.classification();
    assert.equal(live.final, false, "race 2 classification is live, not race 1's final sheet");
    await finishRace();
    const second = guest.apex.classification().rows.map((r) => r.code + ":" + r.pos).join(",");
    assert.ok(second.length > 0);
  } finally { H.cancel(); J.cancel(); host.close(); guest.close(); }
});

test("a rival who left race 1 is a live human again in race 2", async () => {
  const host = await createGame({ track: "monza", carMeshes: false });
  const g1 = await createGame({ track: "monza", carMeshes: false });
  const g2 = await createGame({ track: "monza", carMeshes: false });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let netNow = 100000;
  const netTick = () => {
    netNow += 1000 / 60;
    for (const g of [host, g1, g2]) if (g.G.netPlay && g.G.netPlay.active()) g.apex.netTick(netNow);
  };
  const pump = async (pred, what, turns = 2400) => {
    for (let i = 0; i < turns && !pred(); i++) {
      await sleep(25);
      host.flushTimers(true); g1.flushTimers(true); g2.flushTimers(true);
      netTick();
    }
    assert.ok(pred(), what);
  };
  try {
    for (const g of [host, g1, g2]) { g.apex.headless(true); g.G.quitToMenu(); }
    host.G.raceLaps = 1;
    host.G.teamIdx = 0; g1.G.teamIdx = 1; g2.G.teamIdx = 2;
    const H = host.G.netLobby, J1 = g1.G.netLobby, J2 = g2.G.netLobby;
    const pairs = [];
    H.setTransportFactory(() => {
      const p = host.sandbox.NetTransport.loopback({ latencyMs: 0 });
      pairs.push(p); return p[0];
    });
    H.open(); await H.host(); H.watchForOpen();
    J1.setTransportFactory(() => pairs[0][1]);
    J1.open(); assert.equal((await J1.join()).ok, true); J1.watchForOpen();
    await pump(() => H.status().guests === 1, "g1");
    assert.equal((await H.inviteAnother()).ok, true);
    await H.host(); H.watchForOpen();
    J2.setTransportFactory(() => pairs[1][1]);
    J2.open(); assert.equal((await J2.join()).ok, true); J2.watchForOpen();
    await pump(() => H.status().guests === 2, "g2");
    await pump(() => g1.G.raceLaps === host.G.raceLaps && g2.G.raceLaps === host.G.raceLaps, "SETTINGS");
    for (const L of [H, J1, J2]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
    J1.setReady(true); J2.setReady(true); H.setReady(true);
    await pump(() => H.roomState().peerReady, "ready");
    assert.equal(H.startFromRoom(), true);
    await pump(() => host.G.state === "count" && g2.G.state === "count", "count", 2400);
    host.apex.go(); g1.apex.go(); g2.apex.go();
    host.step(90); g1.step(90); g2.step(90); netTick();
    await pump(() => g2.G.state === "race", "green");
    const leaverId = g1.G.player.driverId;
    J1.cancel();
    host.step(30); g2.step(30); netTick();
    await pump(() => H.status().guests === 1 || !g1.G.netPlay.active(), "g1 left race 1");
    host.G.quitToMenu(); g1.G.quitToMenu(); g2.G.quitToMenu();
    host.G.teamIdx = 0; g1.G.teamIdx = 1; g2.G.teamIdx = 2;
    const p2 = [];
    H.setTransportFactory(() => { const p = host.sandbox.NetTransport.loopback({ latencyMs: 0 }); p2.push(p); return p[0]; });
    H.open(); await H.host(); H.watchForOpen();
    J1.setTransportFactory(() => p2[0][1]);
    J1.open(); assert.equal((await J1.join()).ok, true); J1.watchForOpen();
    await pump(() => H.status().guests === 1 && J1.status().connected, "g1 rejoined");
    assert.equal((await H.inviteAnother()).ok, true);
    await H.host(); H.watchForOpen();
    J2.setTransportFactory(() => p2[1][1]);
    J2.open(); assert.equal((await J2.join()).ok, true); J2.watchForOpen();
    await pump(() => H.status().guests === 2, "g2 rejoined");
    await pump(() => g1.G.raceLaps === host.G.raceLaps && g2.G.raceLaps === host.G.raceLaps, "SETTINGS race 2");
    for (const L of [H, J1, J2]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
    J1.setReady(true); J2.setReady(true); H.setReady(true);
    await pump(() => H.roomState().peerReady, "ready race 2");
    assert.equal(H.startFromRoom(), true);
    await pump(() => g2.G.state === "count" || g2.G.state === "race", "race 2 started", 2400);
    host.apex.go(); g1.apex.go(); g2.apex.go();
    host.step(90); g1.step(90); g2.step(90); netTick();
    await pump(() => g2.G.state === "race", "race 2 green");
    const rival = g2.G.cars.find((c) => c.driverId === leaverId);
    assert.ok(rival, "the race-1 leaver is on the race-2 grid");
    assert.equal(rival.human, true, "race 2 does not keep race 1's LEFT");
    H.cancel(); J1.cancel(); J2.cancel();
  } finally { host.close(); g1.close(); g2.close(); }
});

