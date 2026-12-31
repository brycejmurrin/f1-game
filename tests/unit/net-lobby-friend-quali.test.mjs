// A friend-race start that is cancelled or throws must release the lobby's hold
// on qualifying saves (friendQualifying gates Quali.persistOrder).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { gameModesGlobal } from "../helpers/game-modes-vm.mjs";
seedLogGlobal();
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
globalThis.M4 = eval(src("js/core/mat4.js") + ";M4");
globalThis.NetInterp = eval(src("js/net/interp.js") + ";NetInterp");
globalThis.NetSnapshot = eval(src("js/net/snapshot.js") + ";NetSnapshot");
globalThis.NetWire = eval(src("js/net/wire-schema.js") + ";NetWire");   // NetSession / QualiWire / NetPlay read the wire table
globalThis.NetSpectate = eval(src("js/net/spectate.js") + ";NetSpectate");   // NetPlay reads the spectator policy
globalThis.NetSession = eval(src("js/net/session.js") + ";NetSession");
globalThis.QualiWire = eval(src("js/net/quali-wire.js") + ";QualiWire");
globalThis.StrategyWire = eval(src("js/net/strategy-wire.js") + ";StrategyWire");
globalThis.NetPlay = eval(src("js/net/netplay.js") + ";NetPlay");
globalThis.NetBytes = eval(src("js/net/bytes.js") + ";NetBytes");
const NetIce = eval(src("js/net/ice.js") + ";NetIce");
const NetTransport = eval(src("js/net/transport.js") + ";NetTransport");
globalThis.NetTransport = NetTransport;
globalThis.NetLoopback = eval(src("js/net/transport-loopback.js") + ";NetLoopback");
globalThis.NetHandshake = eval(src("js/net/handshake.js") + ";NetHandshake");
globalThis.document = { getElementById: () => null, addEventListener: () => {} };
globalThis.Teams = { LIST: [
  { id: "alpha", name: "Alpha", drivers: [{ code: "AL1", name: "A One", num: 1 }, { code: "AL2", name: "A Two", num: 2 }] },
  { id: "bravo", name: "Bravo", drivers: [{ code: "BR1", name: "B One", num: 3 }, { code: "BR2", name: "B Two", num: 4 }] } ] };
globalThis.Tracks = { LIST: Array.from({ length: 6 }, (_, i) => ({ id: "track-" + i })) };
globalThis.ApexClipboard = eval(src("js/core/clipboard.js") + ";ApexClipboard");
globalThis.NetQr = { draw: () => false };
globalThis.NetScan = { supported: () => false, create: () => ({ start: async () => ({ ok: false }), stop() {} }) };
globalThis.LobbyCodes = eval(src("js/net/lobby-codes.js") + ";LobbyCodes");
globalThis.LobbyRoster = eval(src("js/net/lobby-roster.js") + ";LobbyRoster");
globalThis.LobbySettings = eval(src("js/net/lobby-settings.js") + ";LobbySettings");
gameModesGlobal();   // lobby.js writes flow/session through GameModes (#9562 m2)
const NetLobby = eval(src("js/net/lobby.js") + ";NetLobby");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function hostUp(startRace) {
  const G = { teamIdx: 0, driverIdx: 0, trackIdx: 0, raceLaps: 3, raceWeather: "dry", raceTimeOfDay: "day",
    raceQuali: true, raceGrid: "quali", difficulty: 1, raceChangeable: false, wxArcPlan: null,
    store: { get: (k, d) => d, set() {} },
    netPlay: { start: () => true }, startRace };
  // game.js hands raceSettings / qualiNet to NetLobby.create directly (#6496).
  const qualiNet = { onPeerQuali() {}, onPeerQualiLive() {}, openQualiForNet: (done) => { G._done = done; } };
  const lobby = NetLobby.create(G, { raceSettings: { setNetRoom() {} }, qualiNet });
  let far = null;
  lobby.setTransportFactory(() => {
    const [host, guest] = NetTransport.loopback({ latencyMs: 0 });
    // The first pump sets each wire clock's origin. Start both before the
    // handshake so a delayed guest hello cannot leave later events queued.
    const now = performance.now();
    host.pump(now);
    guest.pump(now);
    far = guest;
    return host;
  });
  const old = NetTransport.prefetchIce; NetTransport.prefetchIce = () => null;
  try { await lobby.host(); } finally { NetTransport.prefetchIce = old; }
  lobby.watchForOpen(); await sleep(400);
  const peerSays = (t, d) => { far.send("event", JSON.stringify({ t, d })); far.pump(performance.now()); };
  peerSays("hello", { team: "bravo", driver: 1 }); await sleep(80);
  peerSays("ready", { ready: true }); await sleep(80);
  lobby.setReady(true); await sleep(80);
  return { G, lobby, peerSays, far, qualiNet };
}

for (const [name, startRace] of [
  ["cancelled start", async () => ({ kind: "canceled", reason: "superseded" })],
  ["failed start", async () => { throw new Error("scenery failed"); }],
]) {
  test(`friendQualifying after a ${name}`, async () => {
    const { G, lobby } = await hostUp(startRace);
    try {
      assert.equal(lobby.startFromRoom(), true, "race started from the room");
      assert.equal(lobby.qualifying(), true, "lobby owns qualifying");
      await G._done();   // TO THE GRID -> finishStart
      assert.equal(lobby.qualifying(), false, "qualifying flag must clear once the start is over");
    } finally { lobby.cancel(); }
  });
}

test("a failed start after the lobby closed lands on the menu WITH a visible notice, not a silent return (H30)", async () => {
  const { G, lobby } = await hostUp(async () => { throw new Error("scenery failed"); });
  const realGet = document.getElementById;
  const calls = [];
  G.quitToMenu = () => calls.push("quit");
  G.announce = (msg) => { calls.push("announce:" + msg); return true; };
  try {
    assert.equal(lobby.startFromRoom(), true);
    document.getElementById = (id) => (id === "vsfriend" ? { hidden: true, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, removeAttribute() {} } : null);
    await G._done();
    assert.deepEqual(calls.map((c) => c.split(":")[0]), ["quit", "announce"], "back to the menu, then say why: " + JSON.stringify(calls));
    assert.match(calls[1], /COULD NOT START THE RACE/);
  } finally { document.getElementById = realGet; lobby.cancel(); }
});

test("hunt fixes: SIMULATE / no valid lap still reports a time; tyres + reliability are race rules", async () => {
  const { readFileSync } = await import("node:fs");
  const r = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
  const game = r("js/game.js");
  // driven(Infinity) when every lap was deleted for track limits (NO TIME), else 0.
  assert.match(game, /quali\.simulate\(qualiNet\.driven\([^\n]*\? Infinity : 0\)\);[^\n]*\s*reportModelQuali\(\);/, "SIMULATE sends the model's time");
  assert.match(game, /if \(!\(myLap > 0\)\) reportModelQuali\(\);/, "a lap with no valid time sends the model's time");
  const lobby = r("js/net/lobby.js");
  assert.match(lobby, /tyres: G\.raceTyreWear, reliab: G\.raceReliability,/);
  // Applied in memory only (roomOnly puts the guest's save back) — behaviour
  // pinned in net-authority.test.mjs "never overwrite the guest's SAVED choice".
  // applySettings loops LobbySettings.RULES: the row names the store key roomOnly keeps; the loop is the one apply site.
  assert.match(lobby, /for \(const \[name, prop, key\] of RULES\) \{\n\s*if \(name === "track" \|\| !own\(next, name\)\) continue;\n\s*if \(key\) roomOnly\(G\.store, key, \(\) => \{ G\[prop\] = next\[name\]; \}\)/);
  assert.ok(r("js/net/lobby-settings.js").includes('["tyres", "raceTyreWear", "tyreWear"]'), "the tyres row names the store key");
});

// A FRIEND RACE RUNS ON UNDER THE PAUSE CARD, so the local car must brake
// (game.js inputOf → PAUSED_NET_INPUT), not coast or keep the live throttle.
// The real game in the VM, the room faked only at netPlay.active(). Each phase
// starts from the same spot and speed on Monza's main straight: the paused
// networked car, throttle HELD, must shed far more speed than a coasting one.
test("a paused friend race brakes the car (the real game, stepped under the pause)", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = g;
    apex.headless(true);
    assert.ok((await g.stepUntil(() => G.state === "race" && G.raceT > 1, { maxSteps: 60 * 30 })).ok, "lights out");
    const shed = (input, frames) => {
      apex.jump(0.01, 60, 0); apex.setInput(input);
      g.step(frames);
      return 60 - G.player.speed;
    };
    const coast = shed({ throttle: false, brake: false }, 30);
    const input = vm.runInContext("Input", g.ctx);
    const key = (type, code) => vm.runInContext("dispatchEvent", g.ctx)({ type, key: code, code, preventDefault() {} });
    const active = G.netPlay.active;
    G.netPlay.active = () => true;
    try {
      key("keydown", "ArrowUp");
      key("keydown", "ArrowLeft");
      assert.equal(input.throttleLevel(), 1, "the keyboard is driving before Pause");
      assert.ok(input.steer(1 / 60) < 0, "the keyboard is steering before Pause");
      G.els.pausebtn.onclick();
      assert.equal(G.paused, true, "the pause card is up");
      const t0 = G.raceT;
      const paused = shed(null, 30);
      assert.ok(G.raceT > t0, "a networked race keeps running under the card");
      assert.ok(coast >= 0, `coasting does not gain speed (${coast})`);
      assert.ok(paused > 2 * coast + 2, `paused + networked, throttle held: the car brakes (shed ${paused.toFixed(2)} m/s vs coast ${coast.toFixed(2)})`);
      assert.equal(G.player.steerCommand, 0, "held steering stays out of the paused car");
    } finally {
      key("keyup", "ArrowUp");
      key("keyup", "ArrowLeft");
      G.netPlay.active = active;
    }
  } finally { g.close(); }
});

test("a paused friend car brakes to rest and stays there", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex } = g;
    apex.headless(true);
    apex.seed(912);
    assert.ok((await g.stepUntil(() => G.state === "race" && G.raceT > 1, { maxSteps: 60 * 30 })).ok, "lights out");
    G.cars.forEach((car, i) => { if (!car.isPlayer) apex.retire(i, "bench"); });
    const active = G.netPlay.active;
    G.netPlay.active = () => true;
    try {
      for (const speed of [4, -4]) {
        apex.jump(0.01, speed, 0);
        apex.clearInput();
        G.els.pausebtn.onclick();
        assert.equal(G.paused, true);
        const t0 = G.raceT;
        g.step(1);
        assert.ok(Math.abs(G.player.speed) < Math.abs(speed), "Pause brakes against the direction of travel");
        assert.equal(Math.sign(G.player.axEstSm), -Math.sign(speed), "the load estimate follows the braking force");
        g.step(34);
        assert.equal(G.player.speed, 0, `the pause brake stops a car at ${speed} m/s`);
        const stoppedAt = G.player.s;
        g.step(85);
        assert.ok(G.raceT > t0 + 1.9, "the shared race clock keeps running");
        assert.equal(G.player.speed, 0, "the pause brake holds zero speed");
        assert.equal(G.player.s, stoppedAt, "the car stays where it stopped");
        assert.ok(Math.abs(G.player.axEstSm) < 1e-4, "the load estimate returns to zero at rest");
        G.$("pm-resume").onclick();
        assert.equal(G.paused, false);
      }
      apex.jump(0.01, 0, 0);
      g.step(30);
      assert.equal(G.player.speed, 0, "neutral input holds rest after Resume");
      apex.setInput({ brake: true });
      g.step(30);
      assert.ok(G.player.speed < -1, "a deliberate brake command can still reverse the car");
    } finally { G.netPlay.active = active; }
  } finally { g.close(); }
});

test("friend-race Resume waits for a fresh paired-phone driving sample", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex, ctx } = game;
    apex.headless(true);
    assert.ok((await game.stepUntil(() => G.state === "race" && G.raceT > 1, { maxSteps: 60 * 30 })).ok);
    const input = vm.runInContext("Input", ctx);
    const resume = vm.runInContext('document.getElementById("pm-resume").onclick', ctx);
    // The VM supplies neither layout nor mutation records. Give the pause card
    // a box, hide the portrait blocker on desktop, and refresh UiLayers.
    G.els.pausemenu.getBoundingClientRect = () => ({ width: 360, height: 280 });
    G.els.pmsettings.hidden = true;
    vm.runInContext(`{
      const style = getComputedStyle;
      getComputedStyle = (el) => el.id === "rotate-device" ? { display: "none" } : style(el);
    }`, ctx);
    const refreshLayers = () => vm.runInContext('dispatchEvent({ type: "resize" })', ctx);
    const active = G.netPlay.active;
    G.netPlay.active = () => true;
    const driving = { source: "phone", steer: 0.7, thr: 1, brk: 0.8, held: 1 };
    const controls = () => [input.throttleLevel(), input.brakeLevel(), input.steer(), input.lookingBack()];
    try {
      input.remoteSample(driving);
      assert.ok(controls().every(Boolean), "the phone is driving before Pause");
      G.els.pausebtn.onclick();
      refreshLayers();
      assert.equal(G.paused, true);
      assert.equal(G.els.pausemenu.hidden, false);
      input.remoteSample(driving);
      assert.deepEqual(controls(), [0, 0, 0, false], "a sample received while paused is gated");
      resume();
      refreshLayers();
      assert.equal(G.paused, false);
      assert.equal(input.remoteActive(), true, "the link stays live");
      assert.deepEqual(controls(), [0, 0, 0, false], "the paused sample cannot drive after Resume");
      input.remoteSample(driving);
      assert.ok(controls().every(Boolean), "the first fresh sample can drive");

      G.els.pausebtn.onclick();
      resume();
      refreshLayers();
      assert.deepEqual(controls(), [0, 0, 0, false], "a pre-menu sample cannot drive after a quick Pause and Resume");
    } finally { G.netPlay.active = active; }
  } finally { game.close(); }
});

test("the HUD hides eligible garage work during a friend race and restores it when solo", () => {
  const dom = makeDom(), els = {};
  for (const key of ["minimap", "tyre", "workBtn", "gapA", "gapB"]) els[key] = dom.byId("hud-" + key);
  els.minimap.getContext = () => ({});
  const player = { rank: 1, lap: 1, lapTime: 1, best: Infinity, speed: 50, energy: 1, gear: 1, rpm: 5000, pitState: "box" };
  let networked = true, eligible = true;
  const G = {
    els, player, cars: [player], ranked: [player], state: "race", lapsTarget: 3,
    track: { total: 100, def: {} }, fmtTime: String, dashKph: (v) => v * 3.6, vTop: () => 90,
    tyres: { on: () => true, spent: () => 0.2 },
    pits: { commitFrac: () => 0, cue: () => null, canWork: () => eligible },
    netPlay: { active: () => networked },
  };
  const sb = { document: dom.document, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    performance: { now: () => 1000 }, Log: globalThis.Log, M4: globalThis.M4,
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000 } };
  sb.window = sb;
  vm.runInNewContext(src("js/ui/hud-minimap.js"), sb, { filename: absSrc("js/ui/hud-minimap.js") });   // GameHud.create builds its HudMinimap (#1656)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-radio-lane.js"), sb, { filename: absSrc("js/ui/hud-radio-lane.js") });   // …and its HudRadioLane (#3261)
  loadDom(sb);
  vm.runInNewContext(src("js/ui/hud-readouts.js"), sb, { filename: absSrc("js/ui/hud-readouts.js") });   // GameHud builds its sector painter from it (#6500)
  loadDom(sb);
  vm.runInNewContext(src("js/race/race-control.js"), sb, { filename: absSrc("js/race/race-control.js") });   // flag LEVEL/LABEL/ID (#7930 m5)
  vm.runInNewContext(src("js/ui/hud-fit.js"), sb, { filename: absSrc("js/ui/hud-fit.js") });
  const hud = vm.runInNewContext(src("js/ui/hud.js") + ";GameHud", sb, { filename: absSrc("js/ui/hud.js") }).create(G);
  const tick = () => hud.updateHud(true);
  tick();
  assert.equal(els.workBtn.hidden, true, "an eligible pit-box car cannot open the pausing garage in multiplayer");
  networked = false; tick();
  assert.equal(els.workBtn.hidden, false, "the same eligible car regains WORK ON CAR when the friend race ends");
  eligible = false; tick();
  assert.equal(els.workBtn.hidden, true, "solo still needs pit-work eligibility");
  eligible = true; tick();
  assert.equal(els.workBtn.hidden, false, "solo work returns when eligibility returns");
  networked = true; tick();
  assert.equal(els.workBtn.hidden, true, "rejoining a friend race hides the previously visible control");
});

test("a networked race clock is anchored to the SHARED green, so a peer that lost frames is not classified ahead", async () => {
  const { readFileSync } = await import("node:fs");
  const game = readFileSync(new URL("../../js/game.js", import.meta.url), "utf8");
  assert.match(game, /netGreen = netStart \? \{ base: netStart\.at - raceT \* 1000, now: netStart\.now \} : null;/,
    "set at EVERY green (a red-flag restart re-bases on the clock it resumes from); a solo green clears it");
  const clock = game.match(/ {2}if \(!realRace\.owns\(player\)\) raceT \+= dt;[^\n]*\n {2}if \(netGreen && !netPlay\.active\(\)\) netGreen = null;[^\n]*\n {2}if \(netGreen\) \{[\s\S]*?\n {2}\}/);
  assert.ok(clock, "the real simulation clock and shared-green catch-up are present");
  const body = clock[0];
  // Run the real catch-up: 5 s in a background tab -> the local sim summed only
  // 0.25 s (the dt clamp); wall time since green is 65 s.
  let raceT = 60, dt = 0.25, now = 1000 + 65000, live = true;
  let watching = false;
  const _stepOwed = 0, cars = [];   // one step a frame, nothing owed after it
  const player = {}, realRace = { owns: (c) => watching && c === player };
  const netPlay = { active: () => live };
  let netGreen = { base: 1000, now: () => now };
  eval(body.replace(/^ {2}/gm, ""));
  assert.equal(raceT, 65, "the clock carries the time the tab was away");
  now = 1000 + 64000; raceT = 64.9; dt = 0.016;
  eval(body.replace(/^ {2}/gm, ""));
  assert.ok(Math.abs(raceT - 64.916) < 1e-9, "never pulled BACK: the sim clock only ever catches up");
  // THE RIVAL LEFT, then the player paused 30 s: the race is solo now, and a
  // solo pause must not come back as 30 s of race clock.
  live = false; now += 30000; raceT = 70; dt = 0.016;
  eval(body.replace(/^ {2}/gm, ""));
  assert.ok(Math.abs(raceT - 70.016) < 1e-9, "no wall-clock catch-up once netPlay stopped");
  assert.equal(netGreen, null, "the shared anchor is dropped for good");
  watching = true; raceT = 90; dt = 0.25;
  eval(body.replace(/^ {2}/gm, ""));
  assert.equal(raceT, 90, "WATCH keeps the transport's clock instead of adding simulation time");
});

test("a reopened room code remembers the answers it already took (a guest's reposts are not a new joiner)", async () => {
  const { readFileSync } = await import("node:fs");
  const lobby = readFileSync(new URL("../../js/net/lobby.js", import.meta.url), "utf8");
  assert.match(lobby, /if \(!opts\.quiet \|\| !_answersSeen \|\| _answersSeen\.code !== code\) _answersSeen = \{ code, set: new Set\(\) \};/);
  assert.match(lobby, /const answersSeen = _answersSeen\.set;/);
});

test("a roster peer with no string team is not a rival to wait for (bug-hunt 8.5)", () => {
  const QualiNet = eval(src("js/race/quali-net.js") + ";QualiNet");
  const peers = [{ team: "bravo", driver: 1 }, { driver: 1 }, { team: 7, driver: 0 }, { team: null }, null];
  const q = QualiNet.create({
    $: () => null, fmtTime: String, isQuali: () => false, getPlayer: () => ({ driverId: "alpha:0" }), getCars: () => [],
    openQuali: () => {}, applyPeerQuali: () => {},
    getNetPlay: () => ({ rivalDriverIds: () => [] }),
    getNetLobby: () => ({ roomState: () => ({ peers }) }),
  });
  q.arm(() => {});
  assert.equal(q.waiting(), true, "the real rival still gates the grid");
  q.onPeerQuali({ driverId: "bravo:1", t: 70 });
  assert.equal(q.waiting(), false, "…and once they have posted, nothing malformed keeps it locked");
});

test("a rival's lap arriving after ours was deleted keeps us at NO TIME, not a model lap (A·H1 Q1)", () => {
  const QualiNet = eval(src("js/race/quali-net.js") + ";QualiNet");
  let mine = null;
  const me = { driverId: "alpha:0", lastLap: 0, best: Infinity, qualiCut: true };
  const q = QualiNet.create({
    $: () => null, fmtTime: String, isQuali: () => true, getPlayer: () => me, getCars: () => [],
    openQuali: () => {}, applyPeerQuali: (t) => { mine = t; },
    getNetPlay: () => ({ rivalDriverIds: () => [] }),
    getNetLobby: () => ({ roomState: () => ({ peers: [] }) }),
  });
  q.onPeerQuali({ driverId: "bravo:1", t: 85.2 });
  const m = q.driven(mine);
  assert.equal(m.get("alpha:0"), Infinity, "every lap deleted: NO TIME, as endRace and q-sim set it");
  assert.equal(m.get("bravo:1"), 85.2);
  me.qualiCut = false;                       // never drove: the model still drives for us
  q.onPeerQuali({ driverId: "bravo:1", t: 85.2 });
  assert.equal(q.driven(mine).has("alpha:0"), false);
});

test("quitting an unfinished friend qualifying with a deleted lap reports NO TIME before canceling", () => {
  const QualiNet = eval(src("js/race/quali-net.js") + ";QualiNet");
  const calls = [];
  const q = QualiNet.create({
    getPlayer: () => ({ driverId: "alpha:0", lastLap: 0, best: Infinity, qualiCut: true }),
    getNetPlay: () => ({ active: () => false }),
    getNetLobby: () => ({
      reportQuali: (id, time) => calls.push([id, time]),
      cancel: () => calls.push("cancel"),
    }),
  });
  q.arm(() => {});
  q.resetOnQuitWithCancel(true);
  assert.deepEqual(calls, [["alpha:0", Infinity], "cancel"]);
  assert.equal(q.hasArmed(), false);

  calls.length = 0;
  q.arm(() => {});
  q.resetOnQuitWithCancel(false);
  assert.deepEqual(calls, ["cancel"], "leaving a finished sheet does not send a duplicate result");
});

// bug-hunt 2 follow-ups: a guest's BACK from the quali sheet, and the host-side relay cap.
test("#11010: a role-bound guest NetSession accepts host qabort on the wire", () => {
  const [hostT, guestT] = NetTransport.loopback({ latencyMs: 0 });
  const guest = NetSession.create({ transport: guestT, role: "guest" });
  const host = NetSession.create({ transport: hostT, role: "host" });
  const got = [];
  guest.onEvent("qabort", () => got.push(1));
  assert.equal(host.sendEvent("qabort", null), true);
  const now = performance.now();
  host.pump(now);
  guest.pump(now);
  assert.equal(got.length, 1, "host qabort must not be dropped at guest ingress (role)");
});

test("#11010 G337: host abortQuali broadcasts qabort to connected guests", async () => {
  const { lobby, far } = await hostUp(async () => ({ ok: true }));
  const got = [];
  far.onMessage((ch, data) => {
    if (ch !== "event") return;
    try { got.push(JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data)).t); } catch (e) { /* binary */ }
  });
  try {
    assert.equal(lobby.startFromRoom(), true);
    lobby.abortQuali();
    await sleep(80);
    far.pump(performance.now() + 200);
    assert.ok(got.includes("qabort"), "host cancel reaches guests on the wire (got " + got.join(",") + ")");
  } finally { lobby.cancel(); }
});

test("a guest that backs out of friend quali releases the host's wait on its lap", async () => {
  const { lobby, peerSays, qualiNet } = await hostUp(async () => ({ ok: true }));
  const laps = [];
  qualiNet.onPeerQuali = (q) => laps.push(q);
  try {
    assert.equal(lobby.startFromRoom(), true);
    assert.equal(lobby.qualifying(), true);
    peerSays("qabort", null); await sleep(30);
    assert.equal(lobby.qualifying(), true, "a guest abort does not end the host's quali session");
    assert.equal(laps.length, 1, "the host's sheet hears it");
    assert.equal(laps[0].driverId, "bravo:1");
    assert.equal(laps[0].t, Infinity, "no time: the wait clears, the rival grids last");
    assert.equal(laps[0].noTime, true);
  } finally { lobby.cancel(); }
});

test("a qabort outside friend quali does nothing", async () => {
  const { lobby, peerSays, qualiNet } = await hostUp(async () => ({ ok: true }));
  const laps = [];
  qualiNet.onPeerQuali = (q) => laps.push(q);
  try {
    peerSays("qabort", null); await sleep(30);          // still in the room
    assert.equal(laps.length, 0);
  } finally { lobby.cancel(); }
});

test("the host drops a guest's QABORT flood: each one is a QUALI relayed to every other guest", async () => {
  const { lobby, peerSays, qualiNet } = await hostUp(async () => ({ ok: true }));
  const laps = [];
  qualiNet.onPeerQuali = (q) => laps.push(q);
  try {
    assert.equal(lobby.startFromRoom(), true);
    for (let i = 0; i < 200; i++) peerSays("qabort", null);
    await sleep(120);
    assert.ok(laps.length >= 1, "the first still releases the host's wait");
    assert.ok(laps.length <= 2, "a flood is capped per connection (got " + laps.length + ")");
  } finally { lobby.cancel(); }
});

test("the host drops a guest's QUALI/QLIVE flood past a small per-second cap", async () => {
  const { lobby, peerSays, qualiNet } = await hostUp(async () => ({ ok: true }));
  let live = 0, driven = 0;
  qualiNet.onPeerQualiLive = () => { live++; };
  qualiNet.onPeerQuali = () => { driven++; };
  try {
    assert.equal(lobby.startFromRoom(), true);
    // ~2.5 per second is what a real client sends (quali-net.js reportLive: 400 ms).
    for (let i = 0; i < 3; i++) peerSays("qlive", { driverId: "bravo:1", t: 5 + i, frac: 0.1 });
    await sleep(120);
    assert.equal(live, 3, "a real client's rate passes untouched");
    for (let i = 0; i < 200; i++) peerSays("qlive", { driverId: "bravo:1", t: 9, frac: 0.2 });
    await sleep(120);
    assert.ok(live <= 12, "a flood is capped (got " + live + ")");
    for (let i = 0; i < 50; i++) peerSays("quali", { driverId: "bravo:1", t: 80 });
    await sleep(120);
    assert.ok(driven < 50, "a QUALI flood is capped too (got " + driven + ")");
  } finally { lobby.cancel(); }
});

// Flow B item 1 + ship NP-2: an AFK rival must not trap the sheet; after
// GATE_TIMEOUT_MS the gate opens (NO LAP FROM THEM). MENU leave uses canLeave.
function timedQualiNet(peers, role) {
  const QualiNet = eval(src("js/race/quali-net.js") + ";QualiNet");
  const btn = { disabled: false, textContent: "" };
  let clock = 1000;
  const q = QualiNet.create({
    $: (id) => (id === "q-go" ? btn : null), fmtTime: String, isQuali: () => true,
    getPlayer: () => ({ driverId: "alpha:0", lastLap: 70, best: 70 }), getCars: () => [],
    openQuali: () => {}, applyPeerQuali: () => {},
    getNetPlay: () => ({ rivalDriverIds: () => [] }),
    getNetLobby: () => ({ roomState: () => ({ peers, role }) }),
    now: () => clock, setTimer: () => 0, clearTimer: () => {},
  });
  return { q, btn, tick: (ms) => { clock += ms; q.refreshQualiGate(); } };
}

test("friend quali: after the bounded wait TO THE GRID opens (NO LAP FROM THEM)", () => {
  const { q, btn, tick } = timedQualiNet([{ team: "bravo", driver: 1 }]);
  q.arm(() => {});
  q.markDone();
  q.refreshQualiGate();
  assert.equal(q.waiting(), true);
  assert.equal(btn.disabled, true);
  assert.equal(q.timedOut(), false);
  assert.equal(q.WAIT_MS, 60000, "WAIT_MS aliases GATE_TIMEOUT_MS");
  tick(q.WAIT_MS - 1);
  assert.equal(q.waiting(), true, "one tick short of the bound still waits");
  tick(2);
  assert.equal(q.waiting(), false, "the wait is over");
  assert.equal(q.timedOut(), true);
  assert.equal(btn.disabled, false);
  assert.match(btn.textContent, /NO LAP FROM THEM|TO THE GRID/);
  // Seat absent from driven() (model fills it) — not a fake/Infinity lap (NP-2).
  assert.equal(q.driven(70).has("bravo:1"), false);
});

// #15603: the hidden grid button is polled through our own lap, which used to spend the whole wait.
test("friend quali: the wait starts at our own result, and keeps what already arrived", () => {
  const peers = [{ team: "bravo", driver: 1 }, { team: "haas", driver: 0 }];
  for (const role of ["host", "guest"]) {
    const { q, btn, tick } = timedQualiNet(peers, role);
    q.arm(() => {});
    q.refreshQualiGate();
    tick(20000);
    q.onPeerQuali({ driverId: "haas:0", t: 81 });
    tick(70000);                        // 90 s of our own driving
    q.markDone(85);
    q.refreshQualiGate();
    assert.equal(btn.disabled, true, role + ": still waiting for the silent rival");
    assert.equal(btn.textContent, "WAITING FOR THEIR LAP…", role + ": one lap outstanding, the other kept");
    assert.equal(q.driven(85).get("haas:0"), 81);
    assert.equal(q.canLeave(), false);
    tick(14999);
    assert.equal(btn.disabled, true, role + ": 15 s not up");
    tick(2);
    assert.equal(btn.textContent, role === "host" ? "START ANYWAY" : "WAITING FOR THEIR LAP…");
    assert.equal(btn.disabled, role !== "host");
    tick(q.WAIT_MS - 15001);
    assert.equal(btn.textContent, "NO LAP FROM THEM — TO THE GRID", role);
    assert.equal(q.canLeave(), true);
  }
});

test("friend quali: the rival's live row ages on the injected clock, not performance.now (#12892)", () => {
  const { q, btn, tick } = timedQualiNet([{ team: "bravo", driver: 1 }]);
  q.arm(() => {});
  q.markDone();
  q.onPeerQualiLive({ driverId: "bravo:1", t: 65.4, frac: 0.8 });
  assert.match(btn.textContent, /65\.4…$/, "a fresh live lap shows its running time");
  tick(2900);
  assert.match(btn.textContent, /65\.4…$/, "still inside the 3 s window on the fake clock");
  tick(600);
  assert.equal(btn.textContent, "WAITING FOR THEIR LAP…", "3.5 s of fake clock drops the stale live row");
});

test("friend quali: a late real lap after the cap still replaces the empty seat", () => {
  const { q, btn, tick } = timedQualiNet([{ team: "bravo", driver: 1 }]);
  q.arm(() => {});
  q.refreshQualiGate();
  tick(q.WAIT_MS + 1);
  assert.equal(q.timedOut(), true);
  q.onPeerQuali({ driverId: "bravo:1", t: 80 });
  assert.equal(q.driven(70).get("bravo:1"), 80);
  assert.equal(btn.textContent, "TO THE GRID", "their real time clears the timed-out label");
});

test("friend quali: leaving is open once timed out, and re-arming forgets the timeout", () => {
  const { q, tick } = timedQualiNet([{ team: "bravo", driver: 1 }]);
  q.arm(() => {});
  q.markDone();
  q.refreshQualiGate();
  assert.equal(q.canLeave(), false, "BACK/Escape still shake while the rival may yet post");
  tick(q.WAIT_MS + 1);
  assert.equal(q.canLeave(), true);
  q.arm(() => {});
  assert.equal(q.timedOut(), false);
  assert.equal(q.canLeave(), false);
});

test("the host tells guests it went on after friend quali (qgo), so a guest that backed out can follow", async () => {
  const { G, lobby, peerSays, far } = await hostUp(async () => ({ ok: true }));
  G.netPlay = { start: () => ({ ok: true }), hostStart() {} };
  const got = [];
  far.onMessage((ch, data) => { try { got.push(JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data)).t); } catch (e) { /* binary */ } });
  try {
    assert.equal(lobby.startFromRoom(), true);
    peerSays("qabort", null); await sleep(30);
    await G._done();
    for (let i = 0; i < 5; i++) { far.pump(performance.now() + 100); await sleep(30); }
    assert.ok(got.includes("qgo"), "the aborted guest is told the host went on (got " + got.join(",") + ")");
  } finally { lobby.cancel(); }
});

// H3-8: a host MENU (or the last rival leaving) must not leave a dead TO THE GRID.
test("TO THE GRID after every connection closed lands on the menu with a notice, not a blank screen", async () => {
  const { G, lobby, far } = await hostUp(async () => ({ ok: true }));
  const calls = [];
  G.quitToMenu = () => calls.push("quit");
  G.announce = (msg) => { calls.push("announce:" + msg); return true; };
  try {
    assert.equal(lobby.startFromRoom(), true);
    far.close();                                 // the only rival's connection goes
    for (let i = 0; i < 20 && lobby.status().guests; i++) await sleep(50);
    await G._done();                             // TO THE GRID: q-go already closed the sheet for this press
    assert.ok(calls.includes("quit"), "the player is taken to the menu");
    assert.ok(calls.some((c) => /EVERYONE LEFT/.test(c)), "and told why: " + calls.join(" | "));
    assert.equal(lobby.qualifying(), false);
  } finally { lobby.cancel(); }
});

test("an open pause menu enables Restart when the guest becomes solo", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex, sandbox } = game;
    // The VM lacks browser CSS, so apply the desktop rotation-blocker state.
    const style = sandbox.getComputedStyle;
    sandbox.getComputedStyle = (el) => el.id === "rotate-device" ? { display: "none" } : style(el);
    await game.race("monza", "day", "dry", { grid: "tier", laps: 1 });
    apex.headless(true);
    const { pausebtn, pausemenu } = G.els;
    const restart = G.$("pm-restart"), resume = G.$("pm-resume");
    let now = sandbox.performance.now();
    const joinGuest = () => {
      assert.equal(apex.netLoopback({ role: "guest", nowMs: now, seed: 7 }).ok, true);
      assert.equal(apex.net().active, true);
    };
    const leaveHost = () => {
      assert.equal(apex.netPeerClose(), true);
      apex.netTick(now += 25);
      assert.equal(apex.net().active, false);
      assert.equal(apex.net().reason, "transport");
      game.pumpFrame(now += 25);
    };
    joinGuest();
    pausebtn.onclick();
    assert.equal(pausemenu.hidden, false);
    assert.equal(restart.disabled, true, "Restart is disabled while online");
    leaveHost();
    assert.equal(pausemenu.hidden, false, "the guest stays on the same pause menu");
    assert.equal(restart.disabled, false, "Restart is enabled as soon as the paused guest becomes solo");

    resume.onclick();
    joinGuest();
    pausebtn.onclick();
    resume.onclick();
    leaveHost();
    assert.equal(pausemenu.hidden, true);
    assert.equal(restart.disabled, true, "the hidden menu is not repainted");
    pausebtn.onclick();
    assert.equal(restart.disabled, false, "opening Pause after departure paints solo eligibility");

    resume.onclick();
    joinGuest();
    game.made.QualiNet.arm(() => {});
    pausebtn.onclick();
    leaveHost();
    assert.equal(restart.disabled, true, "an armed qualifying session still blocks Restart");
  } finally { game.close(); }
});

test("#16130: Restart after a host's last friend left starts a solo race, with the friend session ended", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex, sandbox } = game;
    await game.race("monza", "day", "dry", { grid: "tier", laps: 1 });
    apex.headless(true);
    let now = sandbox.performance.now();
    assert.equal(apex.netLoopback({ role: "host", nowMs: now, seed: 7 }).ok, true);
    assert.equal(apex.netPeerClose(), true);
    apex.netTick(now += 25);
    assert.equal(G.netPlay.status().active, true, "the host still holds the friend session");
    assert.equal(G.netPlay.active(), false, "with nobody on the line");
    const old = G.cars;
    G.els.pausebtn.onclick();
    G.$("pm-restart").onclick();
    await game.settle(() => G.cars !== old && G.state === "count", 8000);
    assert.equal(G.state, "count");
    assert.equal(G.netPlay.status().active, false, "the new race is a solo race");
  } finally { game.close(); }
});

test("#16130: Restart by a guest whose host dropped keeps the host's rules until the race ends", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const game = await createGame({ track: "monza", carMeshes: false });
  try {
    const { G, apex, sandbox } = game;
    await game.race("monza", "day", "dry", { grid: "tier", laps: 3 });
    apex.headless(true);
    let now = sandbox.performance.now(), restored = 0;
    assert.equal(apex.netLoopback({ role: "guest", nowMs: now, seed: 7 }).ok, true);
    G.netPlay.setOnStop(() => { restored++; G.raceLaps = 9; });   // the lobby's restoreOwnRules: the guest's own rules come back
    assert.equal(apex.netPeerClose(), true);
    apex.netTick(now += 25);
    assert.equal(G.netPlay.status().active, false);
    const old = G.cars;
    G.els.pausebtn.onclick();
    G.$("pm-restart").onclick();
    await game.settle(() => G.cars !== old && G.state === "count", 8000);
    assert.equal(G.state, "count");
    assert.equal(restored, 0, "the hook waits for the quit");
    assert.equal(G.raceLaps, 3, "the restarted race keeps its length");
  } finally { game.close(); }
});

test("#11698 R3: the live-report throttle runs on the injected clock and a new session's first report sends", () => {
  const QualiNet = vm.runInNewContext(src("js/race/quali-net.js") + ";QualiNet", { Log: globalThis.Log, performance, setTimeout, clearTimeout },
    { filename: absSrc("js/race/quali-net.js") });
  let clock = 1000;
  const sent = [];
  const q = QualiNet.create({
    $: () => null, fmtTime: String, isQuali: () => true, getPlayer: () => ({ driverId: "alpha:0" }), getCars: () => [],
    openQuali: () => {}, applyPeerQuali: () => {},
    getNetPlay: () => ({ active: () => false, rivalDriverIds: () => [] }),
    getNetLobby: () => ({ roomState: () => ({ peers: [] }), reportQualiLive: (id, t, frac) => { sent.push([id, t, frac]); return true; } }),
    now: () => clock, setTimer: () => 0, clearTimer: () => {},
  });
  q.arm(() => {});
  assert.equal(q.reportLive("alpha:0", 1, 0.1), true, "the first report sends");
  assert.equal(q.reportLive("alpha:0", 1.1, 0.11), false, "a second at the same fake instant is throttled");
  clock += 500;
  assert.equal(q.reportLive("alpha:0", 1.5, 0.15), true, "500 fake ms later the next one sends (the throttle reads hooks.now)");
  assert.equal(sent.length, 2);
  q.resetSoft();   // gateReset: a fresh session
  q.arm(() => {});
  assert.equal(q.reportLive("alpha:0", 0.2, 0.01), true, "right after gateReset the first report of the new session sends");
  assert.equal(sent.length, 3);
});
