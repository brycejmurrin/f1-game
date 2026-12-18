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
    player: opts.player || { isPlayer: true, lap: 1, kCur: 0, slipDeg: 0, offroad: false, offT: 0, offCut: false, wrongWay: false, rescueT: 0 },
    paused: false,
    state: "race",
    daily: { current: () => opts.daily || null },
    announce: (m) => announced.push(m),
    ROAD_FOLLOW: 0,
  };
  const ctx = vm.createContext({
    G, AdaptiveAssists: undefined,
    SteerTuning: { apply() { applied.push(store.get("drivingHelp", 1)); G.ROAD_FOLLOW = (store.get("drivingHelp", 1) - 1) / 9 * 0.70; } },
  });
  vm.runInContext(read("js/input/adaptive-assists.js") + ";this.AdaptiveAssists = AdaptiveAssists;", ctx,
    { filename: absSrc("js/input/adaptive-assists.js") });
  const aa = ctx.AdaptiveAssists;
  aa.create(G);
  return { aa, G, store, announced, applied };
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
  const $ = (id) => {
    if ((id === "pm-assists" || id === "pm-gripsteer" || id === "pm-wheelmodel") && !els[id]) return null;
    return (els[id] ||= mk());
  };
  $("pm-helplevel-jump").parentNode = { after() {} };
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
    document: { createElement: () => mk() },
  };
  sb.window = {
    matchMedia: () => ({ matches: !!opts.coarse }),
    addEventListener: noop,
  };
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/input/steer-tuning.js"), ctx, { filename: absSrc("js/input/steer-tuning.js") });
  const G = {
    $, store, soundOn: false,
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    player: null, PACE: 1,
  };
  const steer = vm.runInContext("SteerTuning", ctx).create(G);
  return { disk, store, wires, G, applySteerTuning: () => steer.applySteerTuning() };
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
  h.G.player.offroad = false; h.G.player.offT = 0; h.G.player.offCut = false; h.G.player.slipDeg = 0;
  h.aa.tick();
  h.G.player.slipDeg = 70;
  h.aa.tick();
  assert.equal(h.store.get("drivingHelp"), 5, "second incident steps OFF -> MEDIUM");
  assert.equal(h.announced.at(-1), "Driving help: MEDIUM");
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
  G.ROAD_FOLLOW = 0;
  rec.prepareDaily();
  daily = { class: "standard" };
  assert.equal(G.ROAD_FOLLOW, 0, "STANDARD daily still forces driving help OFF");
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
