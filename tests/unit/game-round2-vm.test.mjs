/* game-round2-vm.test.mjs — js/game.js findings of the round-2 hunt (2026-10-10), each
 * reproduced in the Node VM (tools/lib/game-vm.cjs) before its fix.
 *
 *   R4   BOOST was not gated by the pit limiter: the lane drained the battery.
 *   R5   the Detection Line EARNED an Overtake allowance inside the lane.
 *   I-03 the landscape lock quitToMenu dropped was never re-applied (still fullscreen).
 *   I-04 a launch that bypasses RACE! (Data Hub, Daily) never attached the gyro.
 *   I-07 a transient motion-permission rejection announced "switched to buttons".
 *   M5   a refused Data Hub / WATCH bundle said nothing.
 *   S1   a one-off GP's driven quali order outlived the GP (quitToMenu forgets it; a
 *        championship's order, and RACE AGAIN, keep it).
 *   S3   a STANDARD daily picked before the race-session bundle landed was prepared by
 *        the stub (a no-op): the bundle's hook prepares it.
 *   S4   the TT ghost car ran off the flying-start run-up clock.
 *   S6   quitToMenu mid-quali left `cars` trimmed to the player.
 *   CAM-1 a world-fixed TRACKSIDE / PIT WALL eye was damped in the CAR's frame.
 *   LT   the lightning bleach was not restored when the strike gate closed mid-flash.
 *   NET  openQuali's failed prepare quit without cancelling the lobby.
 *   DAILY a restored backup entry of the wrong shape threw in record().
 *
 * Run: node --test tests/unit/game-round2-vm.test.mjs
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { gameSource } from "../helpers/game-source.mjs";
import { bootPool } from "../helpers/vm-boot-pool.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const ev = (g, src) => vm.runInContext(src, g.ctx);

// BOOT REUSE (#7917 m1): the default-boot tests share ONE monza game through tests/helpers/vm-boot-pool.mjs (fresh
// race per test, leak guard + same-seed probe; APEX_VM_BOOT_PER_TEST=1 is the cold control). A test that seeds
// storage or hooks the sandbox keeps its own createGame. A test's spy on a VM global or a G member is declared with
// g.patchGlobal / g.patchProp so the fresh path puts it back.
const SCREEN_IDS = [...fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8").matchAll(/<[a-z]+\b[^>]*>/g)]
  .map((m) => m[0]).filter((t) => /\bclass="[^"]*\bscreen\b/.test(t)).map((t) => (/\bid="([^"]+)"/.exec(t) || [])[1]).filter(Boolean);
const { freshRace, closeAll } = bootPool({
  records: ["lastSession", "incidentLog", "season", "onboarded", "onboardRaces", "onboardRaceBase", "pitTaught",
    "badges", "crewVisit", "gfxBootBound", "daily.v1"].map((k) => "apex26." + k),
  modules: ["OvertakeMode", "ExtraRigs", "Droplets", "IncidentSim", "Assets", "Input", "UpdateCheck", "SeasonCal",
    "Particles", "TracksideCams", "GameAudio", "RaceEntryProfile", "PerfGov"],
  gObjects: ["pits", "netLobby", "daily"],
  sheets: [...new Set(["overlay", "hud", "lights", "loading", "announce", "pausemenu", "pmsettings", "standings",
    "howtoplay", "quali", "results", "race-settings", "pausebtn", ...SCREEN_IDS])],
});
after(closeAll);

test("R4: BOOST drains nothing and does not deploy while the pit limiter holds the car", async () => {
  const g = await freshRace();
  try {
    const G = g.G, a = g.apex;
    await g.race("monza", "day", "dry", { laps: 5 });
    a.go(); a.setInput({ throttle: true, steer: 0 });
    g.step(120);
    const P = G.player, held = G.pits.held;
    P.boostOn = true; P.energy = 1;
    g.step(10);
    assert.equal(P.deploying, true, "control: BOOST deploys outside the lane");
    G.pits.held = () => true;   // the limiter holds every car
    try {
      g.step(5);
      const e0 = P.energy;
      g.step(30);
      assert.equal(P.deploying, false, "no deploy while the limiter holds the car");
      assert.ok(P.energy >= e0 - 1e-9, "and no battery drain in the lane (" + e0 + " -> " + P.energy + ")");
    } finally { G.pits.held = held; }
  } finally { g.close(); }
});

test("R5: the Detection Line cannot earn an Overtake while the pit limiter holds the car", async () => {
  const g = await freshRace();
  try {
    const G = g.G, a = g.apex;
    await g.race("monza", "day", "dry", { laps: 5 });
    a.go(); a.setInput({ throttle: true, steer: 0 });
    g.patchGlobal("OvertakeMode");
    ev(g, `globalThis.__otOpen = []; { const orig = OvertakeMode.lines;
      OvertakeMode = Object.assign({}, OvertakeMode, { lines(c, t, gap, open) { if (c.isPlayer) __otOpen.push(open); return orig.apply(this, arguments); } }); }`);
    g.step(10);
    const seen = (n) => ev(g, "__otOpen.splice(0)").slice(-n);
    const free = seen(5);
    assert.ok(free.length > 0 && free.every((o) => o === true), "control: detection is open outside the lane " + JSON.stringify(free));
    const held = G.pits.held;
    G.pits.held = () => true;
    try {
      g.step(10);
      const lane = seen(5);
      assert.ok(lane.length > 0 && lane.every((o) => o === false), "detection is shut in the lane " + JSON.stringify(lane));
    } finally { G.pits.held = held; }
  } finally { g.close(); }
});

test("LT: a flash cut short by the gate closing restores the saved ambient and exposure", async () => {
  const g = await freshRace();
  try {
    const G = g.G, a = g.apex;
    g.step(30);
    assert.equal(G.viewRainfall(), 0, "dry: no falling rain");
    G._ltBase = { ambientSky: [0.1, 0.11, 0.12], ambientGround: [0.2, 0.21, 0.22], exposure: 1 };
    for (let i = 0; i < 3; i++) { G.frame.ambientSky[i] = 0.9; G.frame.ambientGround[i] = 0.9; }
    G.frame.exposure = 1.5;
    G._ltFlash = 0.0011;   // the last frame of the decay
    a.snapCam(true);
    assert.equal(G._ltFlash, 0);
    assert.deepEqual([...G.frame.ambientSky], [0.1, 0.11, 0.12], "ambient sky back to the base");
    assert.deepEqual([...G.frame.ambientGround], [0.2, 0.21, 0.22]);
    assert.equal(G.frame.exposure, 1, "exposure back to the base");
  } finally { g.close(); }
});

test("S4: the TT ghost car waits for the first line crossing (lap 0 is the run-up)", () => {
  // render() cannot run its car/ghost draw in the VM (the culling planes come from GLX, stubbed
  // here: every frame faults at game.js _carCullPlanes), so this pins the gate in the source, next
  // to the HUD's own (hud.js: `(player.lap | 0) >= 1 ? ghost.timeAt(...)`).
  const src = gameSource();
  const line = src.split("\n").find((l) => /replayGhost\.at\((?:player\.lapTime|ghostDrawTime\(player\))\)/.test(l));
  assert.ok(line, "the ghost car lookup exists");
  assert.match(line, /\(player\.lap \| 0\) >= 1 \?/, "and runs only once the line has been crossed");
});

test("CAM-1: a world-fixed TRACKSIDE eye is not dragged down-track by the car-frame damper", async () => {
  const g = await createGame({ track: "monza" });   // own boot: persists camMode and rewrites the cached track's _tsCams
  try {
    const G = g.G, a = g.apex;
    a.setInput({ throttle: true, steer: 0 });
    g.step(240);
    assert.ok(G.player.speed > 10, "the car is moving");
    const modes = ev(g, "CamModes.CAM_MODES.map((m) => m.id)");
    // Pin a real nearby fixed post. An arbitrary authored corner can now
    // select the moving elevated fallback, which has a different invariant.
    const s = G.player.s - 10;
    const sample = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
    ev(g, "Tracks").sample(G.track, s, sample);
    G.track._tsCams = [{ s, lookS: s, n: 1, fov: 42,
      eye: [sample.p[0], sample.p[1] + 6, sample.p[2]] }];
    ev(g, "TracksideCams").reset(G.track);
    G.setCamMode(modes.indexOf("trackside"), true);
    a.snapCam(true);
    assert.equal(G.track._tsFallback, false, "fixture selects a visible fixed post");
    const E0 = [...G.camEye];
    let drift = 0;
    for (let i = 0; i < 6; i++) {
      try { g.pumpFrame(1000 + i * 16.7); } catch (_) { /* the VM's draw stubs run dry after a few frames */ }
      assert.equal(G.track._tsFallback, false, "fixed-post coverage remains active");
      drift = Math.max(drift, Math.hypot(G.camEye[0] - E0[0], G.camEye[2] - E0[2]));
    }
    assert.ok(drift < 0.1, "the eye stays on its post while the car passes (drift " + drift.toFixed(2) + " m; ~2.2 m when damped in the car's frame)");
  } finally { g.close(); }
});

test("S6: quitToMenu mid-quali gives the menu the whole field back", async () => {
  const g = await freshRace();
  try {
    const G = g.G;
    g.patchGlobal("ExtraRigs");
    ev(g, `globalThis.__auto = 0; ExtraRigs = Object.assign({}, ExtraRigs, { resetAuto() { __auto++; } })`);
    G.flow = "gp"; G.timeTrial = false; G.session = "quali";   // (timeTrial's setter writes the session)
    await G.startRace();
    assert.equal(G.cars.length, 1, "qualifying trims the grid to the player");
    G.quitToMenu();
    assert.equal(G.state, "menu");
    assert.ok(G.cars.length > 1, "the field is back (" + G.cars.length + ")");
    assert.equal(G.qualiSim(0).length, G.cars.length, "so the menu-time quali preview sees all of it");
    assert.equal(ev(g, "__auto"), 2, "the camera package's auto-cut state is reset on start and quit");
  } finally { g.close(); }
});

test("QUIT-FX: quitToMenu empties the particle pool and hides the lens drops (perf-debug-e5b2)", async () => {
  const g = await freshRace();
  try {
    const G = g.G;
    g.apex.setInput({ throttle: true, steer: 0 });
    g.step(60);
    ev(g, `Particles.sparks(${G.player.px}, 0.3, ${G.player.pz}, 0, 1, 40, 30)`);
    // The lens canvas needs a 2D context the VM does not have: spy the hide (the browser repro is in the PR).
    g.patchGlobal("Droplets");
    ev(g, `globalThis.__dropClear = 0; Droplets = Object.assign({}, Droplets, { clear() { __dropClear++; } })`);
    assert.ok(ev(g, "Particles.count()") > 0, "a race leaves live particles");
    G.quitToMenu();
    assert.equal(G.state, "menu");
    // The menu render returns before Particles.update / Droplets.tick, so nothing after this point would clear them.
    assert.equal(ev(g, "Particles.count()"), 0, "no smoke or sparks wait for the next flyby");
    assert.equal(ev(g, "__dropClear"), 1, "the lens canvas is hidden, not left over the title");
  } finally { g.close(); }
});

test("QUIT-INC: a mid-quali quit hands takeovers back against the 1-car trim, before the field swap", async () => {
  const g = await freshRace();
  try {
    const G = g.G;
    g.ctx.__G = G;
    g.patchGlobal("IncidentSim");
    ev(g, `globalThis.__incN = []; IncidentSim = Object.assign({}, IncidentSim, { reset() { __incN.push(__G.cars.length); } })`);
    G.flow = "gp"; G.timeTrial = false; G.session = "quali";
    await G.startRace();
    assert.equal(G.cars.length, 1, "qualifying trims the grid to the player");
    ev(g, "__incN.length = 0");
    G.quitToMenu();
    const seen = ev(g, "__incN.slice()");
    assert.equal(seen[0], 1, "the first hand-back sees the trim its indexes belong to (" + JSON.stringify(seen) + ")");
  } finally { g.close(); }
});

test("S1: quitToMenu forgets a one-off GP's quali order; a season's stays", async () => {
  const g = await createGame({ track: "monza" });   // own boot: leaves the season's quali order in memory
  try {
    const G = g.G;
    const SeasonCal = ev(g, "SeasonCal");
    const order = [{ id: "x", t: 80, human: true }];
    for (const [mode, kept] of [["gp", false], ["season", true]]) {
      G.flow = "gp";
      const s = G.season;
      s.qualiOrder = order; s.qualiTrack = "monza"; s.qualiMode = mode;
      SeasonCal.save(s);
      G.quitToMenu();
      assert.equal(!!G.season.qualiOrder, kept, mode + " order " + (kept ? "kept" : "forgotten") + " on quit");
    }
  } finally { g.close(); }
});

test("NET: a failed openQuali prepare cancels the lobby it was opened for", async () => {
  const g = await freshRace();
  try {
    const G = g.G;
    let cancelled = 0;
    g.patchProp(G.netLobby, "cancel");
    G.netLobby.cancel = () => { cancelled++; };
    g.patchGlobal("Assets");
    ev(g, `Assets = Object.create(Assets, { modelsReady: { value: () => Promise.reject(new Error("scenery down")) } })`);   // ensureScenery (the PREPARE step) rejects
    await g.made.QualiNet.openQualiForNet(() => {});
    assert.equal(cancelled, 1, "quitToMenu cancelled the lobby (friendQualifying would gate every later quali save)");
  } finally { g.close(); }
});

test("I-03/I-04: a launch that bypasses RACE! re-asks for the gyro and re-locks landscape", async () => {
  const g = await createGame({ storage: { steerMode: "tilt" } });   // no boot race: its startRace would ask first
  try {
    const G = g.G;
    ev(g, `globalThis.__in = { gyro: 0, lock: 0 }; { const real = Input;
      Input = Object.create(real, { requestGyro: { value() { __in.gyro++; return real.requestGyro(); } },
                                    lockLandscape: { value() { __in.lock++; return real.lockLandscape(); } } }); }`);
    ev(g, "document.fullscreenElement = {}");
    G.flow = "gp"; G.session = "race";
    await G.startRace();
    assert.equal(ev(g, "__in.gyro"), 1, "startRace attached the gyro");
    assert.ok(ev(g, "__in.lock") >= 1, "and re-applied the landscape lock while fullscreen");
    await G.startRace();
    assert.equal(ev(g, "__in.gyro"), 1, "asked once, not on every start");
  } finally { g.close(); }
});

test("I-07: a transient motion-permission rejection does not claim a switch to buttons", async () => {
  const g = await createGame({ track: "monza", storage: { steerMode: "tilt" } });   // own boot: seeds storage
  try {
    const G = g.G;
    ev(g, `DeviceOrientationEvent.requestPermission = () => Promise.reject(new Error("no user activation"))`);
    G.enableTilt();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const said = ev(g, `document.getElementById("audiostate").textContent`);
    assert.ok(!/switched/i.test(said), "no false 'switched' banner: " + said);
    assert.equal(G.getSteerMode(), "tilt", "and nothing was switched");
  } finally { g.close(); }
});

test("I-pm-calib: RECALIBRATE takes the zero a beat after the tap, not under the thumb", async () => {
  const g = await freshRace();
  try {
    g.patchGlobal("Input");
    ev(g, `globalThis.__cal = 0; { const real = Input; Input = Object.create(real, { calibrate: { value() { __cal++; return real.calibrate(); } } }); }`);
    await g.race("monza", "day", "dry", { laps: 5 });
    g.apex.go(); g.apex.setInput({ throttle: true, steer: 0 });
    g.step(30);
    const tap = () => ev(g, `document.getElementById("pm-calib")`).onclick();
    const wait = async () => { for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, 80)); g.flushTimers(); } };
    ev(g, `document.getElementById("pausebtn")`).onclick();   // RECALIBRATE lives on the pause card
    ev(g, "__cal = 0");   // the race start takes its own zero
    tap(); tap();   // #5027: a double tap is ONE resume
    assert.equal(ev(g, "__cal"), 0, "nothing is zeroed at the instant of the tap");
    await wait();
    assert.equal(ev(g, "__cal"), 1, "the zero lands once the delay has passed, once");
    assert.equal(g.G.paused, false, "and the race resumes");
    // #5027: the phone locked inside the 300 ms: the timer must not resume a hidden tab.
    ev(g, `document.getElementById("pausebtn")`).onclick();
    tap(); g.sandbox.document.hidden = true; g.sandbox.document._fire({ type: "visibilitychange" });
    await wait(); g.sandbox.document.hidden = false;
    assert.equal(g.G.paused, true, "a hidden tab stays paused");
    assert.equal(ev(g, "__cal"), 1, "and takes no zero mid-motion");
  } finally { g.close(); }
});

test("M5: a refused Data Hub bundle announces it (door and WATCH)", async () => {
  const g = await freshRace();
  try {
    const G = g.G;
    g.patchGlobal("UpdateCheck");
    ev(g, `UpdateCheck = Object.assign({}, UpdateCheck, { blocksLazyLoad: () => true })`);   // a newer build is out: every lazy load is refused
    G.quitToMenu();
    const said = () => ev(g, `document.getElementById("announce-text").textContent`);
    const settle = async () => { for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 10)); g.flushTimers(); } };
    ev(g, `document.getElementById("mb-data")`).onclick();
    await settle();
    assert.equal(said(), "UPDATE READY — RELOAD TO CONTINUE", "the DATA door says why nothing opened: a newer build is out (#16130)");
  } finally { g.close(); }
});

test("#16362 m3: a circuit that fails to load says UPDATE READY when a newer build is out, else CHECK CONNECTION", async () => {
  const g = await createGame({ track: "monza" });   // own boot: a failed start leaves timers in the shared one
  try {
    const G = g.G;
    ev(g, `globalThis.__newer = false; UpdateCheck = Object.assign({}, UpdateCheck, { blocksLazyLoad: () => __newer });
      Assets = Object.create(Assets, { modelsReady: { value: () => Promise.reject(new Error("circuit refused")) } })`);   // ensureScenery rejects
    for (const [newer, want] of [[false, "COULD NOT LOAD CIRCUIT — CHECK CONNECTION"], [true, "UPDATE READY — RELOAD TO CONTINUE"]]) {
      ev(g, `__newer = ${newer}; document.getElementById("announce-text").textContent = ""`);
      G.quitToMenu();
      await assert.rejects(G.startRace(), /circuit refused/);
      assert.equal(ev(g, `document.getElementById("announce-text").textContent`), want);
    }
  } finally { g.close(); }
});

test("S3: a STANDARD daily chosen before the race-session bundle landed is prepared when it lands", async () => {
  let deps = null;
  const g = await createGame({   // own boot: hooks the sandbox before the boot
    onSandbox: (sb) => {
      let v;
      Object.defineProperty(sb, "LazyBundles", { configurable: true, get: () => v, set: (x) => {
        v = x && typeof x.create === "function" ? Object.assign({}, x, { create(d) { deps = d; return x.create(d); } }) : x;
      } });
    },
  });
  try {
    const G = g.G;
    assert.ok(deps && typeof deps.onRaceSessionReady === "function", "the lazy-bundle hook is reachable");
    ev(g, `globalThis.__prep = 0; { const orig = SessionRecords.create;
      SessionRecords = Object.assign({}, SessionRecords, { create(Gm) { const r = orig.call(this, Gm); const p = r.prepareDaily; r.prepareDaily = () => { __prep++; return p(); }; return r; } }); }`);
    G.daily.select("2026-10-10", "standard");
    assert.equal(G.daily.current().class, "standard");
    deps.onRaceSessionReady();
    assert.equal(ev(g, "__prep"), 1, "the new records instance prepared the STANDARD tunables");
    G.daily.stop();
    deps.onRaceSessionReady();
    assert.equal(ev(g, "__prep"), 1, "no daily active: nothing to prepare");
  } finally { g.close(); }
});

test("DAILY: record() survives a restored entry of the wrong shape", async () => {
  const g = await freshRace();
  try {
    const G = g.G;
    const day = "2026-10-10";
    const d = G.daily;
    d.select(day, "open");
    for (const bad of [5, "x", [1], { laps: "3", best: "fast", classes: { k: 7 } }, { laps: null, best: NaN, classes: [] }]) {
      G.store.set("daily.v1", { days: { [day]: bad }, streak: { count: 0, last: null } });
      const label = JSON.stringify(bad);
      let e;
      assert.doesNotThrow(() => { e = d.record(61.5, "k"); }, "bad entry " + label);
      assert.equal(e.laps, 1, "restarted from a clean count: " + label);
      assert.equal(e.best, 61.5);
      assert.equal(e.classes.k.laps, 1);
    }
    G.store.set("daily.v1", { days: { [day]: 5 }, streak: { count: 0, last: null } });
    assert.equal(d.today(), null, "today() treats a non-object entry as no entry");
    d.stop();
  } finally { g.close(); }
});

test("SSR-UP: a menu frame reads world-up for the wet-road normal, not the stale race car's road (#11415)", async () => {
  // quitToMenu keeps `player` (the last race's car), and the flyby may be on another circuit: its `s` names an
  // unrelated spot. Own boot: the UiExperience instance is captured at eval and stubbed to draw the home track.
  let ux = null;
  const onEval = (f, ctx) => {
    if (f !== "js/ui/experience.js") return;
    const mod = ctx.UiExperience, orig = mod.create;
    ctx.UiExperience = Object.freeze(Object.assign({}, mod, { create() { return (ux = orig.apply(this, arguments)); } }));
  };
  const g = await createGame({ track: "spa", onEval });
  try {
    const G = g.G, T = ev(g, "Tracks"), smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0] };
    let steep = 0, steepS = 0;
    for (let s = 0; s < G.track.total; s += 5) {
      T.sample(G.track, s, smp);
      if (Math.abs(smp.t[1]) > steep) { steep = Math.abs(smp.t[1]); steepS = s; }
    }
    assert.ok(steep > 0.08, "spa has a real grade to sample (" + steep.toFixed(3) + ")");
    G.quitToMenu();
    assert.equal(G.state, "menu");
    assert.ok(G.player, "quitToMenu leaves the race car in place");
    G.player.s = steepS;
    // Draw the home track: renderHome hands the frame on, trackCamera(dt) defers to the flyby, trackCamera() shifts nothing.
    ux.renderHome = () => false; ux.trackActive = () => true;
    ux.trackCamera = (dt) => (dt === undefined ? { shiftX: 0, shiftY: 0 } : null);
    g.pumpFrame(1000);
    const f = G.frame, up = f.upViewDir;
    assert.ok(up, "the menu frame reached the SSR up-vector");
    // view = invProj · viewProj (column-major); world-up in view space is its second column.
    const V = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) V[c * 4 + r] += f.invProj[k * 4 + r] * f.viewProj[c * 4 + k];
    const l = Math.hypot(V[4], V[5], V[6]);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(up[i] - V[4 + i] / l) < 1e-4, "upViewDir is world-up [" + [...up].map((v) => v.toFixed(4)) + "]");
  } finally { g.close(); }
});
