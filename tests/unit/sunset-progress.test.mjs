/* sunset-progress.test.mjs — the SUNSET → NIGHT arc maths (#13589, js/lighting/sunset-progress.js).
 * Pure module: interpolation by race progress, the floodlight switch-on threshold,
 * solo-only gating, and the fixed time-of-day options left unchanged.
 * Run: node --test tests/unit/sunset-progress.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

function load(rel, name) {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(absSrc(rel), "utf8") + `\n;globalThis.__out = ${name};`, ctx, { filename: absSrc(rel) });
  return ctx.__out;
}
const SP = load("js/lighting/sunset-progress.js", "SunsetProgress");
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test("progress: lap 1 is dusk, NIGHT_AT of the distance is night, clamped either side", () => {
  assert.equal(SP.progress(0, 30), 0);
  assert.equal(SP.progress(30 * SP.NIGHT_AT, 30), 1);
  assert.equal(SP.progress(30, 30), 1, "the last third stays at night");
  assert.ok(near(SP.progress(5, 30), 5 / 30 / SP.NIGHT_AT));
  assert.equal(SP.progress(-1, 30), 0);
  assert.equal(SP.progress(3, 0), 0, "a bad target reads dusk, never NaN");
  assert.equal(SP.progress(NaN, 30), 0);
  let prev = -1;
  for (let l = 0; l <= 30; l += 0.5) { const t = SP.progress(l, 30); assert.ok(t >= prev, `monotone at ${l}`); prev = t; }
});

test("sunY runs from the dusk sun to below the horizon, monotone", () => {
  assert.ok(near(SP.sunY(0), SP.DUSK_SUN_Y));
  assert.ok(near(SP.sunY(1), SP.NIGHT_SUN_Y));
  assert.ok(SP.DUSK_SUN_Y > 0 && SP.NIGHT_SUN_Y < 0);
  for (let t = 0; t < 1; t += 0.05) assert.ok(SP.sunY(t + 0.05) <= SP.sunY(t) + 1e-12);
  assert.ok(near(SP.sunY(-2), SP.DUSK_SUN_Y) && near(SP.sunY(9), SP.NIGHT_SUN_Y), "clamped");
});

test("blend interpolates every snapshot field and never writes its inputs", () => {
  const dusk = { zenith: [0.1, 0.1, 0.3], exposure: 1.03, stars: 0, moon: 0, fogDensity: 0.0022 };
  const night = { zenith: [0.01, 0.02, 0.05], exposure: 0.90, stars: 1, moon: 0.85, fogDensity: 0.004 };
  const before = JSON.stringify([dusk, night]);
  const a = SP.blend(dusk, night, 0), b = SP.blend(dusk, night, 1), m = SP.blend(dusk, night, 0.5);
  assert.equal(JSON.stringify(a.zenith), JSON.stringify(dusk.zenith)); assert.equal(a.exposure, 1.03);
  assert.equal(JSON.stringify(b.zenith), JSON.stringify(night.zenith)); assert.equal(b.stars, 1); assert.equal(b.moon, 0.85);
  assert.ok(m.exposure < 1.03 && m.exposure > 0.90);
  assert.ok(near(m.exposure, (1.03 + 0.90) / 2), "smoothstep midpoint is the midpoint");
  assert.ok(near(m.sunY, SP.sunY(0.5)));
  assert.equal(JSON.stringify([dusk, night]), before);
  assert.ok(!("horizon" in m), "a field neither snapshot has stays absent");
  assert.equal(JSON.stringify(SP.blend({ exposure: 1 }, { moon: 0.8 }, 0.5)), JSON.stringify({ exposure: 1, moon: 0.8, sunY: SP.sunY(0.5) }));
});

test("shadows lengthen as the sun lowers and vanish below the horizon", () => {
  assert.ok(near(SP.shadowLen(0), 1));
  assert.ok(SP.shadowLen(0.3) > 1);
  assert.ok(SP.shadowLen(0.5) <= 4);
  assert.equal(SP.shadowLen(1), 0);
});

test("floods switch on once, partway through the arc, with hysteresis", () => {
  const tOn = SP.switchOnT();
  assert.ok(tOn > 0.2 && tOn < 0.8, `switch-on mid-arc (t=${tOn})`);
  assert.ok(SP.sunY(tOn) <= SP.SWITCH_ON_SUN_Y + 1e-6 && SP.sunY(tOn - 1e-3) > SP.SWITCH_ON_SUN_Y);
  assert.equal(SP.floodsOn(SP.DUSK_SUN_Y, false), false, "off at the dusk start");
  assert.equal(SP.floodsOn(SP.NIGHT_SUN_Y, false), true, "on at night");
  const mid = (SP.SWITCH_ON_SUN_Y + SP.SWITCH_OFF_SUN_Y) / 2;
  assert.equal(SP.floodsOn(mid, false), false, "inside the band: stays off");
  assert.equal(SP.floodsOn(mid, true), true, "inside the band: stays on");
  assert.equal(SP.floodsOn(NaN, true), true);
  // A whole race at 60 steps a lap: the lamps switch exactly once.
  let on = false, flips = 0;
  for (let i = 0; i <= 30 * 60; i++) { const n = SP.floodsOn(SP.sunY(SP.progress(i / 60, 30)), on); if (n !== on) flips++; on = n; }
  assert.equal(flips, 1); assert.equal(on, true);
});

test("solo-only gating: dusk start, setting on, no room, no time trial, no replay", () => {
  assert.equal(SP.applies({ enabled: true, tod: "dusk" }), true);
  assert.equal(SP.applies({ enabled: false, tod: "dusk" }), false);
  assert.equal(SP.applies({ enabled: true, tod: "dusk", netRoom: true }), false, "VS FRIEND rooms never run it");
  assert.equal(SP.applies({ enabled: true, tod: "dusk", timeTrial: true }), false);
  assert.equal(SP.applies({ enabled: true, tod: "dusk", replay: true }), false);
  assert.equal(SP.applies(), false);
  for (const tod of ["default", "dawn", "day", "night"]) assert.equal(SP.applies({ enabled: true, tod }), false, `${tod} is a fixed time`);
});

test("the stored opt-in: off by default, persisted under apex26.sunsetArc", () => {
  const mem = new Map();
  const store = { get: (k, d) => (mem.has(k) ? mem.get(k) : d), set: (k, v) => mem.set(k, v) };
  assert.equal(SP.STORE_KEY, "sunsetArc");
  assert.equal(SP.enabled(store), false);
  assert.equal(SP.enabled(null), false);
  assert.equal(SP.setEnabled(store, 1), true);
  assert.equal(mem.get("sunsetArc"), true);
  assert.equal(SP.applies({ enabled: SP.enabled(store), tod: "dusk" }), true);
  assert.equal(SP.setEnabled(store, false), false);
});
