/* Friend race finish: host and guest must publish the same result sheet.
 * Two real game VMs over NetTransport.loopback. Drive game.js's own finish
 * (penalty, invalid last lap, a crash across the line and a late message) and compare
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
  if (opts.reliability) host.G.raceReliability = opts.reliability;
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
  if (!opts.keepAi) {
    for (const g of [host, guest]) {
      const ai = g.G.cars.map((c, i) => (!c.human ? i : -1)).filter((i) => i >= 0);
      for (let n = 1; n < ai.length; n++) g.apex.retire(ai[n]);
    }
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
  for (const g of [host, guest]) { g.apex.jump(0.5, 0, 0, { keepLap: true }); g.apex.setInput({ throttle: false, steer: 0 }); }
  for (let i = 0; i < 20; i++) { host.step(1); guest.step(1); netTick(); }
  const wait = Math.ceil((L / 200) * 60) + 15;
  for (let i = 0; i < wait; i++) { host.step(1); guest.step(1); netTick(); }
  for (const g of [host, guest]) {
    g.apex.jump((L - 40) / L, 80, 0, { keepLap: true });
    g.apex.setInput({ throttle: true, steer: 0 });
  }
  const lapH = host.G.player.lap, lapG = guest.G.player.lap;
  for (let i = 0; i < 240 && (host.G.player.lap === lapH || guest.G.player.lap === lapG); i++) {
    host.step(1); guest.step(1); netTick();
  }
  for (let i = 0; i < 30; i++) { host.step(1); guest.step(1); netTick(); }
}

function stubRapier(g) {
  const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  const DebrisWorld = g.sandbox.DebrisWorld;
  DebrisWorld.active = () => true;
  DebrisWorld.rapierReady = () => true;
  DebrisWorld.worldGen = () => 1;
  DebrisWorld.promoteCarDynamic = () => true;
  DebrisWorld.demoteCarKinematic = () => {};
  DebrisWorld.carBodyPose = (i) => {
    const c = g.G.cars[i];
    if (!c || !g.G.track || !g.G.worldFromTrack) return null;
    const L = g.G.track.total;
    const spd = Math.max(c.speed || 0, 40);
    let s = (c.s || 0) + spd / 60;
    if (s >= L) s -= L;
    const w = g.G.worldFromTrack(s, c.x || 0, smp);
    const head = Math.atan2(smp.t[0], smp.t[2]);
    return {
      x: w.x, y: 0, z: w.z,
      qx: 0, qy: Math.sin(head / 2), qz: 0, qw: Math.cos(head / 2),
      vx: Math.sin(head) * spd, vy: 0, vz: Math.cos(head) * spd,
      wx: 0, wy: 0, wz: 0, sleeping: false,
    };
  };
}

async function hearRemoteFinish(host, guest, netTick) {
  const remoteOnHost = () => host.G.cars.find((c) => c.human && !c.local);
  for (let i = 0; i < 180 && !(remoteOnHost() && remoteOnHost().finished); i++) {
    host.step(1); guest.step(1); netTick();
  }
  assert.equal(remoteOnHost() && remoteOnHost().finished, true, "host heard the guest finish");
  return remoteOnHost();
}

function walk(el, visit) {
  if (!el) return;
  visit(el);
  for (const c of el.children || []) walk(c, visit);
}

function sheetRows(g) {
  const table = g.sandbox.document.getElementById("results-table");
  let ranking = null;
  walk(table, (el) => {
    if (!ranking && el.getAttribute && el.getAttribute("data-results-part") === "ranking") ranking = el;
  });
  const rows = [];
  walk(ranking, (el) => {
    if (!String(el.className || "").split(/\s+/).includes("res-row")) return;
    let name = "";
    walk(el, (child) => {
      if (!name && String(child.className || "").split(/\s+/).includes("res-name")) name = String(child.textContent || "");
    });
    const code = name.trim().split(/\s+/)[0];
    if (code) rows.push({ code, text: name });
  });
  return rows;
}

function sheetCodes(g) {
  return sheetRows(g).map((r) => r.code);
}

async function openSheets(host, guest, netTick) {
  host.apex.finishRace();
  for (let i = 0; i < 120 && !guest.G.netPlay.peerResult(); i++) {
    host.step(1); guest.step(1); netTick();
    host.flushTimers(true); guest.flushTimers(true);
  }
  assert.ok(guest.G.netPlay.peerResult(), "guest received the host classification");
  for (let i = 0; i < 90 && guest.G.state !== "results"; i++) {
    host.step(1); guest.step(1); netTick();
    host.flushTimers(true); guest.flushTimers(true);
  }
  assert.equal(guest.G.state, "results", "the guest opens results from the host classification");
}

test("host and guest result sheets match after a valid flagged finish with a penalty", async () => {
  const room = await pairRace({ laps: 1 });
  try {
    const { host, guest, netTick } = room;
    await earnLap(host, guest, netTick);
    guest.G.player.penalty = 12;
    guest.G.player.penaltyWhy = "track limits";
    const L = host.G.track.total;
    for (const g of [host, guest]) { g.apex.jump(0.5, 0, 0, { keepLap: true }); g.apex.setInput({ throttle: false, steer: 0 }); }
    for (let i = 0; i < 20; i++) { host.step(1); guest.step(1); netTick(); }
    const wait = Math.ceil((L / 200) * 60) + 15;
    for (let i = 0; i < wait; i++) { host.step(1); guest.step(1); netTick(); }
    for (const g of [host, guest]) {
      g.apex.jump((L - 40) / L, 80, 0, { keepLap: true });
      g.apex.setInput({ throttle: true, steer: 0 });
    }
    for (let i = 0; i < 240 && !(host.G.player.finished && guest.G.player.finished); i++) {
      host.step(1); guest.step(1); netTick();
    }
    assert.equal(host.G.player.finished, true);
    assert.equal(guest.G.player.finished, true);
    assert.ok(Number.isFinite(guest.G.player.lastLap), "the flagged finish lap stayed valid");
    const finishStamp = guest.G.player.finishT;
    for (let i = 0; i < 60; i++) {
      guest.step(1);
      host.step(1);
      host.apex.netTick(room.netNow + i * (1000 / 60));
    }
    room.netNow += 60 * (1000 / 60);
    const remote = await hearRemoteFinish(host, guest, netTick);
    assert.ok(Number.isFinite(remote.finishT), "the host stored the guest finish stamp");
    assert.ok(Math.abs(remote.finishT - finishStamp) < 0.2, "the host used the owner's finishT, not the last-lap time");
    assert.ok(remote.finishT > 40, "finishT is race time, not a single lap duration");
    assert.ok(Math.abs(remote.finishT - guest.G.player.lastLap) > 1, "the host stamp is race time, not the last-lap duration");
    assert.ok(Math.abs(remote.finishT - guest.G.raceT) < 3, "finishT sits on the race clock");
    await openSheets(host, guest, netTick);
    assert.equal(host.G.state, "results");
    const hs = sheet(host), gs = sheet(guest);
    assert.ok(hs.length > 1 && gs.length === hs.length, "both sheets list the field");
    assert.equal(gs.map((r) => r.code).join(","), hs.map((r) => r.code).join(","), "same order on both phones");
    const guestRowH = hs.find((r) => r.code === guest.G.player.code);
    const guestRowG = gs.find((r) => r.code === guest.G.player.code);
    assert.ok(guestRowH && guestRowG);
    assert.equal(guestRowG.penalty, guestRowH.penalty, "the guest's penalty is on both sheets");
    assert.ok(guestRowH.penalty >= 12, "the host adopted the owner's penalty");
    assert.equal(guestRowH.time, guestRowG.time, "both sheets carry the same guest finish time");
    const remoteAfter = host.G.cars.find((c) => c.human && !c.local);
    assert.equal(remoteAfter && remoteAfter.retired, false, "the host did not retire the remote human");
  } finally { room.close(); }
});

test("a crash across the line still publishes the finish stamp to the host", async () => {
  const room = await pairRace({ laps: 1 });
  try {
    const { host, guest, netTick } = room;
    stubRapier(host); stubRapier(guest);
    await earnLap(host, guest, netTick);
    const L = host.G.track.total;
    for (const g of [host, guest]) { g.apex.jump(0.5, 0, 0, { keepLap: true }); g.apex.setInput({ throttle: false, steer: 0 }); }
    const settle = Math.ceil((L / 200) * 60) + 15;
    for (let i = 0; i < settle; i++) { host.step(1); guest.step(1); netTick(); }
    for (const g of [host, guest]) {
      g.apex.jump((L - 40) / L, 80, 0, { keepLap: true });
      g.apex.setInput({ throttle: true, steer: 0 });
    }
    host.apex.incident({ launch: true });
    guest.apex.incident({ launch: true });
    host.step(2); guest.step(2); netTick();
    assert.ok(guest.apex.incident().owned >= 1, "the crash still owns the guest car");
    assert.equal(guest.G.player.incidentInvalidLap, true, "the crash spoiled the last lap");
    for (let i = 0; i < 240 && !(host.G.player.finished && guest.G.player.finished); i++) {
      host.step(1); guest.step(1); netTick();
    }
    assert.equal(host.G.player.finished, true, "host crashed across the line");
    assert.equal(guest.G.player.finished, true, "guest crashed across the line");
    const crashStamp = guest.G.player.finishT;
    for (let i = 0; i < 200; i++) {
      guest.step(1);
      host.step(1);
      host.apex.netTick(room.netNow + i * (1000 / 60));
    }
    room.netNow += 200 * (1000 / 60);
    const remote = await hearRemoteFinish(host, guest, netTick);
    assert.ok(Number.isFinite(remote.finishT), "the crash finish stamp reached the host");
    assert.ok(Math.abs(remote.finishT - crashStamp) < 0.05, "the host kept the crash finish time");
    assert.ok(remote.finishT > 40, "the crash stamp is race time, not a missing fin");
    host.apex.finishRace();
    for (let i = 0; i < 120 && !guest.G.netPlay.peerResult(); i++) {
      host.step(1); guest.step(1); netTick();
      host.flushTimers(true); guest.flushTimers(true);
    }
    assert.ok(guest.G.netPlay.peerResult(), "guest received the host classification");
    for (let i = 0; i < 240 && guest.G.state !== "results"; i++) {
      host.step(1); guest.step(1); netTick();
      host.flushTimers(true); guest.flushTimers(true);
    }
    assert.equal(guest.G.state, "results", "the guest opens results from the host classification");
    const row = sheet(host).find((r) => r.code === guest.G.player.code);
    assert.ok(row, "the guest is on the host sheet");
    assert.notEqual(row.status, "running", "the crash across the line still classified the guest");
  } finally { room.close(); }
});

test("a guest finish that arrives after a dropout still lands on the host sheet", async () => {
  const room = await pairRace({ laps: 1 });
  try {
    const { host, guest } = room;
    await earnLap(host, guest, room.netTick);
    const L = host.G.track.total;
    for (const g of [host, guest]) g.apex.jump(0.5, 80, 0, { keepLap: true });
    for (let i = 0; i < 20; i++) { host.step(1); guest.step(1); room.netTick(); }
    const wait = Math.ceil((L / 200) * 60) + 15;
    for (let i = 0; i < wait; i++) { host.step(1); guest.step(1); room.netTick(); }
    for (const g of [host, guest]) {
      g.apex.jump((L - 40) / L, 80, 0, { keepLap: true });
      g.apex.setInput({ throttle: true, steer: 0 });
    }
    // Hold the guest LAP: the host does not pump until the gap passes STALE_MS.
    const STALE_MS = 2000;
    const holdStart = room.netNow;
    const holdFrames = Math.ceil((STALE_MS / 1000) * 60) + 15;
    for (let i = 0; i < holdFrames; i++) {
      guest.step(1);
      host.step(1);
      room.netNow += 1000 / 60;
      guest.apex.netTick(room.netNow);
    }
    assert.equal(guest.G.player.finished, true, "the guest crossed during the dropout");
    const guestId = guest.G.player.driverId;
    const remoteOf = () => host.G.cars.find((c) => c.driverId === guestId);
    assert.ok(room.netNow - holdStart >= STALE_MS, "the hold lasted past STALE_MS");
    assert.equal(!!(remoteOf() && remoteOf().finished), false, "the finish LAP had not arrived before STALE_MS");
    for (let i = 0; i < 240 && !(remoteOf() && remoteOf().finished); i++) {
      host.step(1); guest.step(1); room.netTick();
    }
    const remote = remoteOf();
    assert.ok(remote, "the host still has the guest car");
    assert.equal(remote.finished, true, "a late finish still lands on the host");
    assert.ok(Math.abs(remote.finishT - guest.G.player.finishT) < 0.35, "the late stamp is the owner's finishT, not the last-lap time");
    host.apex.finishRace();
    guest.apex.finishRace();
    host.step(5); guest.step(5); room.netTick();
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
    await earnLap(host, guest, netTick);
    await earnLap(host, guest, netTick);
    await hearRemoteFinish(host, guest, netTick);
    host.apex.finishRace();
    for (let i = 0; i < 120 && !guest.G.netPlay.peerResult(); i++) {
      host.step(1); guest.step(1); netTick();
      host.flushTimers(true); guest.flushTimers(true);
    }
    assert.ok(guest.G.netPlay.peerResult(), "guest received the host classification");
    assert.equal(host.G.state, "results");
    const hostRows = sheetRows(host);
    assert.ok(hostRows.length > 1, "the host results sheet lists the field");
    H.cancel();
    host.step(30); guest.step(30);
    guest.flushTimers(true);
    guest.apex.finishRace();
    guest.step(5);
    guest.flushTimers(true);
    const kept = guest.G.netPlay.lastResult && guest.G.netPlay.lastResult();
    assert.ok(kept, "lastResult holds the host classification after the host left");
    const keptOrder = guest.G.cars.slice().sort((a, b) => (a.finPos || 99) - (b.finPos || 99));
    for (const c of guest.G.cars) {
      c.finishT = (c.finishT || 0) + 30;
      c.penalty = 40;
      c.penaltyWhy = "local scramble";
    }
    const Sheet = guest.sandbox.GameResultsSheet;
    assert.ok(Sheet && typeof Sheet.create === "function", "the results sheet painter is loaded");
    Sheet.create(guest.G).buildResults(keptOrder, {});
    const after = sheetRows(guest);
    assert.equal(guest.G.state, "results", "the guest stays on the host classification");
    assert.ok(after.length > 1, "the guest sheet still lists the field");
    assert.equal(after.map((r) => r.code).join(","), hostRows.map((r) => r.code).join(","), "the kept host sheet stays on the guest");
    assert.equal(after.map((r) => r.text).join("|"), hostRows.map((r) => r.text).join("|"), "the kept host penalties stay on the guest sheet");
  } finally { room.close(); }
});

test("a friend race waits the net finish delay while AI cars are still running", async () => {
  const room = await pairRace({ laps: 1, keepAi: true });
  try {
    const { host, guest, netTick } = room;
    const facts = guest.sandbox.RaceFacts.create();
    let finishEvT = null;
    const watchFacts = () => {
      const { ev } = facts.observe(guest.G, 1 / 60);
      if (finishEvT != null) return;
      const hit = (ev || []).find((e) => e.type === "finish" && e.car === guest.G.player);
      if (hit) finishEvT = guest.G.raceT;
    };
    const tickFacts = () => { netTick(); watchFacts(); };
    await earnLap(host, guest, tickFacts);
    await earnLap(host, guest, tickFacts);
    assert.equal(host.G.player.finished, true);
    assert.equal(guest.G.player.finished, true);
    watchFacts();
    const said = [];
    const was = guest.G.announce;
    guest.G.announce = (msg, ...rest) => { said.push({ t: guest.G.raceT, m: String(msg) }); return was ? was(msg, ...rest) : undefined; };
    const winCall = () => said.find((x) => /WINS THE RACE|WINS IT|HOLDS ON BY|YOU WIN THE RACE|GET IN THERE! RACE WINNER/.test(x.m));
    const finishAt = Math.min(host.G.player.finishT, guest.G.player.finishT);
    assert.equal(!!winCall(), false, "a friend-race finish call waits the net grace");
    for (let i = 0; i < 180 && guest.G.raceT < finishAt + 0.4; i++) { host.step(1); guest.step(1); tickFacts(); }
    assert.equal(!!winCall(), false, "the finish call is still held inside the net grace");
    assert.equal(finishEvT == null || finishEvT - finishAt >= 0.45, true, "the RaceFacts finish event is still held inside the net grace");
    for (let i = 0; i < 180 && (finishEvT == null || !winCall()); i++) { host.step(1); guest.step(1); tickFacts(); }
    const hit = winCall();
    assert.ok(hit, "the finish call lands after the net grace");
    assert.ok(hit.t - finishAt >= 0.45, "the call waited the net grace");
    assert.ok(finishEvT != null, "RaceFacts emitted the finish event");
    assert.ok(finishEvT - finishAt >= 0.45, "the RaceFacts finish event waited the net grace");
    await hearRemoteFinish(host, guest, netTick);
    const runningAi = host.G.cars.some((c) => !c.human && !c.finished && !c.retired);
    assert.equal(runningAi, true, "AI cars are still on track");
    for (let i = 0; i < 900 && host.G.state !== "results"; i++) { host.step(1); guest.step(1); netTick(); }
    assert.equal(host.G.state, "results", "the net delay opens results once both humans are in");
    assert.ok(host.G.raceT < 75, "results opened on the net delay, not the 75 s cap");
  } finally { room.close(); }
});

test("the host does not retire a remote human when reliability DNFs come due", async () => {
  const room = await pairRace({ laps: 2, reliability: "real", keepAi: true });
  try {
    const { host, guest, netTick } = room;
    const remote = host.G.cars.find((c) => c.human && !c.local);
    assert.ok(remote, "host sees the guest");
    remote.dnfAt = 0;
    remote.dnfWhy = "engine";
    await earnLap(host, guest, netTick);
    for (let i = 0; i < 90; i++) { host.step(1); guest.step(1); netTick(); }
    assert.equal(remote.retired, false, "the host left the remote human racing");
    assert.equal(guest.G.player.retired, false, "the guest is still racing on its own phone");
  } finally { room.close(); }
});
