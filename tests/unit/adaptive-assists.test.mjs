/* adaptive-assists.test.mjs — #13580: adaptive driving assists step down after
 * clean laps and up after incidents, hold mid-corner, honour a manual override,
 * default on for first-time touch/tilt players, and keep daily records apart
 * by assist level.
 * Run: node --test tests/unit/adaptive-assists.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import path from "node:path";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const require = createRequire(import.meta.url);
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function fakeStore(init = {}) {
  const data = { ...init };
  return {
    rev: 1,
    get(k, d) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : d; },
    getStored(k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : undefined; },
    set(k, v) { data[k] = v; this.rev++; },
    data,
  };
}

function loadAssist(opts = {}) {
  const store = fakeStore(opts.store || { assistsAdaptive: true, drivingHelp: 5 });
  const announced = [];
  const applied = [];
  const G = {
    store,
    player: opts.player || { isPlayer: true, lap: 1, kCur: 0, speed: 50, vLat: 0, offroad: false, offT: 0, offCut: false, wrongWay: false, rescueT: 0 },
    paused: false,
    state: "race",
    daily: { current: () => opts.daily || null },
    announce: (m) => announced.push(m),
    ROAD_FOLLOW: 0,
    ...(opts.pace ? { pace: { vStd: (v) => v / opts.pace } } : {}),
  };
  const ctx = vm.createContext({
    G, AdaptiveAssists: undefined,
    SteerTuning: { apply() { applied.push(store.get("drivingHelp", 1)); G.ROAD_FOLLOW = (store.get("drivingHelp", 1) - 1) / 9 * 0.70; } },
  });
  if (opts.learn) for (const f of ["js/core/mat4.js", "js/learn-drills/registry.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext(read("js/input/adaptive-assists.js") + ";this.AdaptiveAssists = AdaptiveAssists;", ctx,
    { filename: absSrc("js/input/adaptive-assists.js") });
  const aa = ctx.AdaptiveAssists;
  aa.create(G);
  return { aa, G, store, announced, applied, ctx };
}

const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-9, `${got} is not ${want}`);

/** Put the live car at a forward / sideways speed (m/s) and run one tick. */
function slide(h, speed, vLat) {
  h.G.player.speed = speed; h.G.player.vLat = vLat;
  h.aa.tick();
}

function cleanLap(h) {
  h.G.player.kCur = 0;
  h.G.player.lap += 1;
  h.aa.onLap(h.G.player);
}

function bootTuning(opts = {}) {
  const disk = { ...(opts.disk || {}) };
  const noop = () => {};
  const els = {};
  const mk = () => {
    const attrs = {};
    const el = {
      value: "", textContent: "", hidden: false, oninput: null, onclick: null, listeners: [],
      parentNode: null,
      classList: { toggle: noop, add: noop, remove: noop },
      setAttribute: (key, value) => { attrs[key] = value; },
      getAttribute: (key) => attrs[key],
      addEventListener(t, f) { this.listeners.push([t, f]); },
      append() {},
      after() {},
    };
    return el;
  };
  // A row the module injects as markup: its ids become findable, as in the DOM.
  const injected = () => Object.defineProperty(mk(), "innerHTML", {
    set(html) { for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) els[id] ||= mk(); },
  });
  const $ = (id) => {
    if ((id === "pm-assists" || id === "pm-gripsteer" || id === "pm-wheelmodel") && !els[id]) return null;
    return (els[id] ||= mk());
  };
  $("pm-helplevel-jump").parentNode = { after() {} };
  $("pm-help").closest = () => ({ querySelector: () => null, appendChild: noop });   // hosts the injected GRIP STEER row
  const wires = {};
  const store = {
    get: (k, d) => (Object.prototype.hasOwnProperty.call(disk, k) ? disk[k] : d),
    getStored: (k) => (Object.prototype.hasOwnProperty.call(disk, k) ? disk[k] : undefined),
    set: (k, v) => { disk[k] = v; },
  };
  const sb = {
    Math, Object, Array, Number, String, JSON, isFinite,
    Log: { info: noop, warn: noop, debug: noop, error: noop },
    Input: new Proxy({ touchControlsNeeded: () => !!opts.touch }, { get: (t, k) => (k in t ? t[k] : noop) }),
    SettingRow: {
      build: (id) => { els[id] = els[id] || mk(); return { row: els[id] }; },
      wire: (id, o) => { wires[typeof id === "string" ? id : id && id.id] = o; },
      paint: noop,
    },
    Dom: { paintFold: noop },
    GameAudio: { uiSelect: noop },
    document: { createElement: () => injected() },
  };
  sb.window = {
    matchMedia: () => ({ matches: !!opts.coarse }),
    addEventListener: noop,
  };
  const ctx = vm.createContext(sb);
  if (opts.gripSteer) {
    sb.PhysicsConsts = PhysicsConsts;
    for (const f of ["js/core/mat4.js", "js/physics/grip-steer.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  vm.runInContext(read("js/input/steer-tuning.js"), ctx, { filename: absSrc("js/input/steer-tuning.js") });
  const G = {
    $, store, soundOn: false,
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    player: null, PACE: 1,
  };
  const steer = vm.runInContext("SteerTuning", ctx).create(G);
  const gripSteer = opts.gripSteer ? vm.runInContext("GripSteer", ctx) : null;
  const drag = (id, value) => els[id].oninput({ target: { value: String(value) } });
  return { disk, store, wires, G, gripSteer, drag, applySteerTuning: () => steer.applySteerTuning() };
}

test("#13580: three clean laps step driving help down one level and toast", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 5 } });
  cleanLap(h); cleanLap(h);
  assert.equal(h.store.get("drivingHelp"), 5, "two clean laps do not step yet");
  cleanLap(h);
  assert.equal(h.store.get("drivingHelp"), 1, "third clean lap steps MEDIUM -> OFF");
  assert.equal(h.announced.at(-1), "Driving help: LOW");
  assert.ok(h.applied.includes(1));
});

test("#13580: two incidents in a lap step driving help up one level", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 1 } });
  h.G.player.offroad = true; h.G.player.offT = 0.6;
  h.aa.tick();
  assert.equal(h.store.get("drivingHelp"), 1, "one incident does not step up");
  h.G.player.offroad = false; h.G.player.offT = 0; h.G.player.offCut = false;
  h.aa.tick();
  slide(h, 10, 27);   // 69.7 degrees
  assert.equal(h.store.get("drivingHelp"), 5, "second incident steps OFF -> MEDIUM");
  assert.equal(h.announced.at(-1), "Driving help: MEDIUM");
});

/** Off track twice, back on the road between: two incidents on one lap. */
function offTwice(h) {
  for (let i = 0; i < 2; i++) {
    h.G.player.offroad = true; h.G.player.offT = 0.6; h.aa.tick();
    h.G.player.offroad = false; h.G.player.offT = 0; h.aa.tick();
  }
}

test("#16644: mistakes in a LEARN drill leave the saved driving help alone", () => {
  for (const timeTrial of [false, true]) {   // Aero is a race session; Harvest Stop a Time Trial one
    const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 5 }, learn: true });
    let drill = { id: "x" };
    Object.assign(h.G, { practice: true, timeTrial, drills: () => ({ active: () => drill }) });
    offTwice(h);
    assert.equal(h.store.get("drivingHelp"), 5, "a drill never steps the help up");
    for (let i = 0; i < 3; i++) cleanLap(h);
    assert.equal(h.store.get("drivingHelp"), 5, "nor down after clean laps");
    assert.equal(h.announced.length, 0);

    drill = null;   // the next session, straight after: Time Trial keeps G.practice, a race does not
    h.G.practice = timeTrial;
    h.G.player.lap = 0; h.aa.tick(); h.G.player.lap = 1;
    offTwice(h);
    assert.equal(h.store.get("drivingHelp"), 9, "the same two mistakes outside a drill still step it up");
  }
});

test("#16644: the Vegas Thumb drill, a Time Trial outside the registry's host, counts as a drill", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 5 }, learn: true });
  Object.assign(h.G, { practice: true, timeTrial: true, drills: () => ({ active: () => null }) });
  const reg = vm.runInContext("DrillRegistry", h.ctx);
  reg.hold(true, () => true);   // what ThumbDrill.launch does
  offTwice(h);
  assert.equal(h.store.get("drivingHelp"), 5);
  reg.hold(false);
  offTwice(h);
  assert.equal(h.store.get("drivingHelp"), 9);
});

test("#16644: a session without the LEARN files never asks for the drill host", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 5 } });
  const drills = () => { throw new Error("made the drill host"); };
  Object.assign(h.G, { practice: true, timeTrial: true, drills });
  offTwice(h);
  assert.equal(h.store.get("drivingHelp"), 9);
  const race = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 5 }, learn: true });
  Object.assign(race.G, { practice: false, drills });
  offTwice(race);
  assert.equal(race.store.get("drivingHelp"), 9);
});

test("#15224: two separate spins on the road step driving help up once", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 1 } });
  slide(h, 10, -27);
  assert.equal(h.aa._state().lapIncidents, 1, "a slide past 60 degrees is an incident, either way round");
  slide(h, 50, 1);
  assert.equal(h.aa._state().incidentOpen, false, "gripping again closes it");
  assert.equal(h.store.get("drivingHelp"), 1, "one spin does not step up");
  slide(h, 10, 27);
  assert.equal(h.store.get("drivingHelp"), 5, "the second spin steps LOW -> MEDIUM");
  assert.equal(h.announced.length, 1, "one step, one toast");
});

test("#15224: an incident stays open while the car still slides past 30 degrees", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 1 } });
  h.G.player.offroad = true; h.G.player.offT = 0.6;
  slide(h, 20, 15);
  h.G.player.offroad = false; h.G.player.offT = 0;
  slide(h, 20, 15);   // 36.9 degrees, back on the road
  assert.equal(h.aa._state().incidentOpen, true);
  slide(h, 10, 27);   // the same moment turning into a spin is not a second incident
  assert.equal(h.aa._state().lapIncidents, 1);
  slide(h, 2, 3);     // 56 degrees at walking pace: still sliding
  assert.equal(h.aa._state().incidentOpen, true);
  slide(h, 20, 5);    // 14 degrees
  assert.equal(h.aa._state().incidentOpen, false);
  assert.equal(h.store.get("drivingHelp"), 1);
});

test("#15224: one spin that stops or travels backwards counts once", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 1 } });
  slide(h, 10, 27);
  slide(h, -30, 0.3);   // backwards mid-rotation
  slide(h, -10, 25);
  slide(h, 0, 0);       // stopped
  h.G.player.rescueT = 1 / 60;   // pulling away from rest ticks the rescue timer
  slide(h, 0, 0);
  h.G.player.rescueT = 0;
  assert.equal(h.aa._state().lapIncidents, 1);
  assert.equal(h.store.get("drivingHelp"), 1);
  slide(h, 20, 0);
  assert.equal(h.aa._state().incidentOpen, false, "rolling forward again closes it");
});

test("#15224: the spin and recovery limits hold at every OVERALL SPEED", () => {
  for (const pace of [0.469, 0.84, 1, 1.3]) {
    const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 1 }, pace });
    slide(h, -5, 2);   // full-lock reverse crawl: flat m/s at every pace
    assert.equal(h.aa._state().lapIncidents, 0, `reverse crawl, pace ${pace}`);
    slide(h, 10 * pace, 27 * pace);
    assert.equal(h.aa._state().lapIncidents, 1, `spin, pace ${pace}`);
    slide(h, 0, 0);
    h.G.player.rescueT = 1 / 60;   // game.js ticks it while a car on the gas is under vStd 3
    slide(h, 2.9 * pace, 0);
    h.G.player.rescueT = 0;
    slide(h, 4.9 * pace, 0);
    assert.equal(h.aa._state().incidentOpen, true, `vStd 4.9 is not recovered, pace ${pace}`);
    slide(h, 5.1 * pace, 0);
    assert.equal(h.aa._state().incidentOpen, false, `vStd 5.1 is, pace ${pace}`);
    assert.equal(h.aa._state().lapIncidents, 1, `one spin counts once, pace ${pace}`);
  }
});

test("#15224: a sideways nudge at walking pace or in reverse is not an incident", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 1 } });
  for (const [speed, vLat] of [[0, 2], [1.4, 3], [0.5, -3], [-6, 2]]) {
    slide(h, speed, vLat);
    assert.equal(h.aa._state().lapIncidents, 0, `speed ${speed}, vLat ${vLat}`);
    slide(h, 0, 0);
  }
});

test("#15224: CAR WEIGHT defaults heavy on a coarse pointer and standard elsewhere", () => {
  const phone = bootTuning({ coarse: true });
  assert.equal(phone.store.getStored("carWeight"), undefined, "nothing saved");
  near(phone.G.YAW_INERTIA, 1.0); near(phone.G.YAW_DAMP, 1.4);
  const desk = bootTuning();
  near(desk.G.YAW_INERTIA, 0.58); near(desk.G.YAW_DAMP, 1.0);
});

test("#15224: dragging CAR WEIGHT moves yaw inertia and damping together and saves", () => {
  const b = bootTuning();
  b.drag("pm-weight", 10);
  near(b.G.YAW_INERTIA, 1.0); near(b.G.YAW_DAMP, 1.4);
  assert.equal(b.disk.carWeight, 10);
  b.drag("pm-weight", 1);
  near(b.G.YAW_INERTIA, 0.50); near(b.G.YAW_DAMP, 0.90);
  assert.equal(b.disk.carWeight, 1);
});

test("#15224: dragging GRIP STEER reaches the real GripSteer level", () => {
  const b = bootTuning({ gripSteer: true });
  assert.equal(b.gripSteer.level(), 1, "ships OFF");
  b.drag("pm-gripsteer", 7);
  assert.equal(b.gripSteer.level(), 7);
  assert.equal(b.disk.gripSteer, 7);
});

test("#14935: a saved GRIP STEER notch reaches the real GripSteer at boot and caps the lock", () => {
  // Full lock at 45 m/s asks for more than the front tyre holds, so an engaged cap must cut it.
  const steer = (b) => b.gripSteer.forPlayer(0.7, { speed: 45, vLat: 0, yawRateCur: 0 },
    { muF: 22, csFront: 130, af: 1.3, ar: 1.5, braking: false, shaped: 1, dt: 1 / 60 });
  assert.equal(steer(bootTuning({ gripSteer: true })), 0.7, "OFF leaves the driver's lock alone");
  const b = bootTuning({ gripSteer: true, disk: { steerSchema: 5, gripSteer: 8 } });
  assert.equal(b.gripSteer.level(), 8, "the reload applies the saved notch");
  assert.ok(steer(b) < 0.7, "notch 8 caps the lock");
  b.drag("pm-gripsteer", 1);
  assert.equal(steer(b), 0.7, "back to OFF");
});

test("#13580: a pending step holds while the car is mid-corner", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 5 } });
  const cornerLap = () => { h.G.player.kCur = 0.02; h.G.player.lap += 1; h.aa.onLap(h.G.player); };
  cornerLap(); cornerLap(); cornerLap();
  assert.equal(h.store.get("drivingHelp"), 5, "mid-corner holds the step-down");
  assert.equal(h.aa._state().pending, -1);
  h.G.player.kCur = 0;
  h.aa.tick();
  assert.equal(h.store.get("drivingHelp"), 1, "the held step applies on the straight");
  assert.equal(h.announced.at(-1), "Driving help: LOW");
});

test("#13580: a manual driving-help change turns adaptive off", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 5 } });
  h.aa.manual();
  assert.equal(h.store.get("assistsAdaptive"), false);
  cleanLap(h); cleanLap(h); cleanLap(h);
  assert.equal(h.store.get("drivingHelp"), 5, "manual override stops further steps");

  const boot = bootTuning({ disk: { assistsAdaptive: true, drivingHelp: 5 } });
  assert.equal(boot.wires["pm-helplevel"] != null, true);
  boot.wires["pm-helplevel"].write("low");
  assert.equal(boot.store.get("assistsAdaptive"), false);
  assert.equal(boot.store.get("drivingHelp"), 1);
  assert.equal(boot.wires["pm-assists"] != null, true);
  boot.wires["pm-assists"].write("adaptive");
  assert.equal(boot.store.get("assistsAdaptive"), true);

  const preset = bootTuning({ disk: { assistsAdaptive: true, drivingHelp: 5 } });
  preset.G.$("pm-preset-standard").onclick();
  assert.equal(preset.store.get("assistsAdaptive"), false, "a preset bundle is a manual override");
  assert.equal(preset.store.get("drivingHelp"), 1);

  const custom = bootTuning({ disk: { assistsAdaptive: false, drivingHelp: 2 } });
  custom.wires["pm-assists"].write("adaptive");
  assert.equal(custom.store.get("assistsAdaptive"), true);
  assert.equal(custom.store.get("drivingHelp"), 5, "re-enabling ADAPTIVE from CUSTOM help seeds MEDIUM");
});

test("#13580: MANUAL on touch survives applySteerTuning after reload", () => {
  const boot = bootTuning({ touch: true, disk: { assistsAdaptive: false, drivingHelp: 5 } });
  assert.equal(boot.store.get("assistsAdaptive"), false);
  boot.applySteerTuning();
  assert.equal(boot.store.get("assistsAdaptive"), false);
  assert.equal(boot.wires["pm-assists"].read(), "manual");
});

test("#13580: first-time touch/tilt players default to ADAPTIVE at MEDIUM", () => {
  const touch = bootTuning({ touch: true });
  assert.equal(touch.store.get("assistsAdaptive"), true);
  assert.equal(touch.store.get("drivingHelp"), 5);

  const tilt = bootTuning({ disk: { steerMode: "tilt" } });
  assert.equal(tilt.store.get("assistsAdaptive"), true);
  assert.equal(tilt.store.get("drivingHelp"), 5);

  const returning = bootTuning({ touch: true, disk: { drivingHelp: 1 } });
  assert.equal(returning.store.getStored("assistsAdaptive"), undefined);
  assert.equal(returning.store.get("drivingHelp"), 1);

  const desktop = bootTuning();
  assert.equal(desktop.store.getStored("assistsAdaptive"), undefined);
  assert.notEqual(desktop.store.get("assistsAdaptive"), true);
});

test("#13580: daily / TT record keys stay separate by assist level", () => {
  let daily = null;
  const G = {
    player: { team: { id: "mclaren" }, tierV: 1 }, track: { def: { id: "monza" }, n: 1, total: 1 },
    session: "tt", raceWeather: "dry", difficulty: "normal", raceTimeOfDay: "day", store: { rev: 1 },
    recordControls: null, announce() {}, daily: { current: () => daily },
    PACE: 0.84, DRIFT: 0, FRONT_GRIP: 0.94, PLAYER_GRIP: 1.15, ROAD_FOLLOW: 0,
    STEER_EXPO: 2.4, STEER_MAX_SLIP: 0.29, STEER_SPEED_REF: 41.7, WHEELBASE: 3.6, YAW_DAMP: 1, YAW_INERTIA: 0.58, raceLineAssist: 0,
  };
  const ctx = vm.createContext({
    G, Teams: { LIST: [{ id: "mclaren" }] }, Input: { setSteerSpeedRef() {} },
    PhysicsConsts: { REVISION: 1 }, Ghost: { contextKey: (c) => JSON.stringify(c) },
    Wind: { level: () => "real" },
    GripSteer: { level: () => 1, setLevel() {} },
    WheelState: { enabled: () => false, setEnabled() {} },
  });
  vm.runInContext(read("js/race/session-phys.js") + ";globalThis.SessionPhys = SessionPhys;", ctx, { filename: absSrc("js/race/session-phys.js") });
  vm.runInContext(read("js/race/session-records.js"), ctx, { filename: absSrc("js/race/session-records.js") });
  G.recordControls = () => ctx.SessionPhys.controls({ autoThrottle: false, gearsManual: false, steerMode: "touch", aero: "auto" });
  const rec = vm.runInContext("SessionRecords.create(G)", ctx);
  const off = rec.current();
  G.ROAD_FOLLOW = (5 - 1) / 9 * 0.70;
  const med = rec.current();
  assert.notEqual(med, off, "MEDIUM driving help is its own record class");
  G.ROAD_FOLLOW = (9 - 1) / 9 * 0.70;
  const high = rec.current();
  assert.notEqual(high, med, "HIGH driving help is its own record class");
  G.raceLineAssist = 1;
  assert.ok(G.ROAD_FOLLOW > 0, "premise: HIGH driving help is on going into the daily");
  rec.prepareDaily();
  daily = { class: "standard" };
  assert.equal(G.ROAD_FOLLOW, 0, "STANDARD daily still forces driving help OFF");
  assert.equal(G.raceLineAssist, 0, "and the racing-line assist OFF");
});

test("#13580: STANDARD daily pauses adaptive steps so the class stays OFF", () => {
  const h = loadAssist({ store: { assistsAdaptive: true, drivingHelp: 5 }, daily: { class: "standard" } });
  cleanLap(h); cleanLap(h); cleanLap(h);
  assert.equal(h.store.get("drivingHelp"), 5);
});

test("#13580: adaptive-assists.js rides LAZY_RACE_SESSION, not the eager shell", () => {
  const man = require("../../tools/manifest.cjs");
  assert.equal(man.LAZY_RACE_SESSION.includes("js/input/adaptive-assists.js"), true);
  assert.equal(man.FULL.includes("js/input/adaptive-assists.js"), false);
});
