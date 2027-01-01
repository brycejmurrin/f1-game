/* Guest screen in a friend race: flag zone, relative tower, camera, forecast,
 * minimap. Two real game VMs over loopback. Check what the guest sees.
 * Run: node --test tests/unit/net-guest-screen-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { runInContext } from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

function cacheMinimapCtx(sandbox) {
  const get = sandbox.document.getElementById.bind(sandbox.document);
  sandbox.document.getElementById = (id) => {
    const el = get(id);
    if (id === "minimap" && el && !el._mmCached) {
      el._mmCached = true;
      const orig = el.getContext.bind(el);
      let ctx = null;
      el.getContext = (kind) => {
        if (kind !== "2d") return orig(kind);
        if (!ctx) ctx = orig(kind);
        return ctx;
      };
    }
    return el;
  };
}

async function pairRace() {
  const host = await createGame({ track: "monza", carMeshes: false, onSandbox: cacheMinimapCtx });
  const guest = await createGame({ track: "monza", carMeshes: false, onSandbox: cacheMinimapCtx });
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
  host.G.raceLaps = 3; host.G.seed = 7; guest.G.seed = 99;
  host.G.raceChangeable = true;
  host.G.raceTyreWear = "real";
  host.G.teamIdx = 0; guest.G.teamIdx = 1;
  const H = host.G.netLobby, J = guest.G.netLobby;
  let pair = null;
  H.setTransportFactory(() => (pair = host.sandbox.NetTransport.loopback({ latencyMs: 0 }))[0]);
  J.setTransportFactory(() => pair[1]);
  H.open(); await H.host(); H.watchForOpen();
  J.open(); assert.equal((await J.join()).ok, true); J.watchForOpen();
  await pump(() => H.status().guests === 1 && J.status().connected && J.roomState().peer, "room");
  for (const L of [H, J]) for (const id of Object.keys(L.verifyCodes())) L.confirmCode(id);
  J.setReady(true);
  await pump(() => H.roomState().peerReady, "ready");
  H.setReady(true);
  assert.equal(H.startFromRoom(), true);
  await pump(() => host.G.state === "count" && guest.G.state === "count", "count");
  host.apex.go(); guest.apex.go();
  host.step(90); guest.step(90); netTick();
  await pump(() => host.G.state === "race" && guest.G.state === "race", "green");
  return { host, guest, H, J, pump, netTick, close() { H.cancel(); J.cancel(); host.close(); guest.close(); } };
}

test("the guest HUD shows the host's caution sector, not a blank zone", async () => {
  const room = await pairRace();
  try {
    const { host, guest, pump, netTick } = room;
    host.apex.caution(true);
    guest.apex.caution(true);
    runInContext(`Object.assign(DebrisWorld, {
      active: () => true,
      hazards: () => ({ total: 3, redTotal: 0, sectors: [3, 0, 0], worst: { sector: 0, count: 3, frac: 0.2 } })
    })`, host.ctx);
    for (let i = 0; i < 90; i++) { host.step(1); guest.step(1); netTick(); }
    host.flushTimers(true); guest.flushTimers(true);
    const hi = host.G.cautionInfo();
    assert.ok(hi.level >= 1, "host flew a caution");
    assert.ok(hi.sector >= 0, "the host caution names a sector");
    await pump(() => guest.G.cautionInfo().level === hi.level, "guest sees the same flag");
    const gi = guest.G.cautionInfo();
    assert.equal(gi.level, hi.level, "guest sees the same flag");
    assert.equal(gi.sector, hi.sector, "guest sees the host's sector");
  } finally { room.close(); }
});

test("the relative tower marks a rival in the pits as PIT, not the local player", async () => {
  const room = await pairRace();
  try {
    const { host, guest } = room;
    const rival = guest.G.cars.find((c) => c.human && !c.local);
    assert.ok(rival, "guest sees the host as a remote human");
    rival.s = (guest.G.player.s || 0) + 8;
    rival.prog = guest.G.player.prog;
    rival.pitState = "box";
    rival.tyre = { code: "M" };
    guest.G.player.pitState = "none";
    guest.G.player.tyre = { code: "S" };
    guest.sandbox.HudElements.set("rel", true);
    guest.G.refreshHud(true);
    guest.flushTimers(true);
    const root = guest.sandbox.document.getElementById("hud-rel");
    const rows = [];
    for (const el of root.children || []) {
      let code = "", tyre = "", self = false;
      for (const span of el.children || []) {
        const k = span.getAttribute && span.getAttribute("data-k");
        if (k === "code") code = span.textContent;
        if (k === "tyre") tyre = span.textContent;
      }
      if (el.getAttribute && el.getAttribute("data-self") != null) self = true;
      if (!el.hidden) rows.push({ code, tyre, self });
    }
    const rivalRow = rows.find((r) => r.code === rival.code);
    const selfRow = rows.find((r) => r.self);
    assert.ok(rivalRow, "the relative tower lists the remote human");
    assert.equal(rivalRow.tyre, "PIT", "the rival in the pits is marked PIT");
    assert.ok(selfRow, "the local car has its own row");
    assert.notEqual(selfRow.tyre, "PIT", "the local car on track is not marked PIT");
  } finally { room.close(); }
});

test("a finished guest in a friend race does not auto-cut to TV", async () => {
  const room = await pairRace();
  try {
    const { guest } = room;
    guest.G.player.finished = true;
    const Director = guest.sandbox.Director;
    const live = Director.live();
    assert.ok(live, "the live director is running");
    live.setAutoSpectate(true);
    for (let i = 0; i < 30; i++) { live.tick(1 / 60); guest.step(1); }
    const st = live.status();
    assert.equal(st.on, false, "friend-race finish keeps the guest camera");
    const CamModes = guest.sandbox.CamModes;
    assert.ok(CamModes && CamModes.activeId, "camera modes are loaded");
    assert.notEqual(CamModes.activeId(guest.G), "tv", "a finished guest is not cut to TV");
  } finally { room.close(); }
});

test("host and guest forecasts share the net seed, not each phone's sim seed", async () => {
  const room = await pairRace();
  try {
    const { host, guest } = room;
    host.step(20); guest.step(20); room.netTick();
    assert.equal(guest.G.netPlay.active(), true);
    assert.equal(guest.G.raceChangeable, true, "guest took the host changeable flag");
    const arcH = host.apex.weatherArc();
    const arcG = guest.apex.weatherArc();
    assert.ok(arcH && arcG && arcH.to, "both phones armed a weather arc");
    assert.equal(arcG.to, arcH.to, "guest forecast arc matches the host");
    assert.equal(arcG.dur, arcH.dur);
    const ForecastH = host.sandbox.Forecast, ForecastG = guest.sandbox.Forecast;
    assert.ok(ForecastH && ForecastG, "Forecast is loaded on both phones");
    const fcH = ForecastH.current(), fcG = ForecastG.current();
    assert.ok(fcH && fcG, "both phones published a forecast");
    assert.equal(fcG.to, fcH.to);
    assert.equal(JSON.stringify(fcG.events.map((e) => [e.kind, e.at, e.in])),
      JSON.stringify(fcH.events.map((e) => [e.kind, e.at, e.in])),
      "friend-race forecasts share the net seed");
    const arc = host.G.weatherArc;
    const lapS = host.G.track.total / 70;
    const seed0 = ForecastH.compute({ arc, raceT: host.G.raceT, lapS, lap: host.G.player.lap || 0, lapPos: 0, seed: 0, wetNow: host.G.trackWetness ? host.G.trackWetness() : undefined });
    const seedN = ForecastH.compute({ arc, raceT: host.G.raceT, lapS, lap: host.G.player.lap || 0, lapPos: 0, seed: host.G.simSeed(), wetNow: host.G.trackWetness ? host.G.trackWetness() : undefined });
    assert.ok(seed0 && seedN, "forecasts compute for both seeds");
    assert.equal(JSON.stringify(fcH.events.map((e) => [e.kind, e.at, e.in])),
      JSON.stringify(seed0.events.map((e) => [e.kind, e.at, e.in])),
      "the friend-race forecast used seed 0");
    assert.notEqual(JSON.stringify(seed0.events.map((e) => e.at)),
      JSON.stringify(seedN.events.map((e) => e.at)),
      "seed 0 and the sim seed disagree, so the seed check can fail");
  } finally { room.close(); }
});

test("the guest minimap marks the remote human, not the local car, as the rival", async () => {
  const room = await pairRace();
  try {
    const { guest } = room;
    const canvas = guest.sandbox.document.getElementById("minimap");
    assert.ok(canvas && canvas.getContext, "minimap canvas exists");
    const ctx = canvas.getContext("2d");
    const radii = [];
    const realArc = ctx.arc;
    ctx.arc = function (x, y, r) { radii.push(r); return realArc.call(ctx, x, y, r, arguments[3], arguments[4]); };
    guest.G.refreshHud(true);
    guest.flushTimers(true);
    room.netTick();
    ctx.arc = realArc;
    const remote = guest.G.cars.find((c) => c.human && !c.local);
    assert.ok(remote);
    assert.ok(radii.some((r) => r === 3), "a remote human is drawn as the rival marker");
    assert.ok(radii.some((r) => r === 4), "the local car is drawn as the player marker");
  } finally { room.close(); }
});
