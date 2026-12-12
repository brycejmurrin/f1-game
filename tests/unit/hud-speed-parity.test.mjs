/* hud-speed-parity — the race HUD speed (#hud-speed-n, js/ui/hud.js) and the
 * cockpit wheel LCD (js/car/car-draw.js drawCockpitRig, plus the RETRO wheel in
 * js/car/cockpit-rig.js) must show ONE number. Both read G.dashKph(<car>.speed) —
 * km/h on the PACE-standardised dash scale — and both round through
 * HudReadouts.spdDigits (AppearanceOpts.speed + the 0..999 clamp). A Handling
 * survey reported 315 (HUD) vs 343 (wheel); a mutant that skewed the wheel by
 * +28 failed the live spec at 285 vs 257, proving the gate. Not the same
 * number as __apex obs().speedKph: that is TRUE ground km/h.
 *
 * Run: node --test tests/unit/hud-speed-parity.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { gameSource, symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";

const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const HUD = read("js/ui/hud.js");
const hudDepSlice = (src) => {
  const start = src.search(/const dep\s*=\s*Object\.freeze\(\{/);
  const tag = "});/*7923 m8*/";
  const end = src.indexOf(tag, start);
  assert.ok(start >= 0 && end > start);
  return src.slice(start, end + tag.length) + "\n";
};
const HUD_DEP_SLICE = hudDepSlice(HUD);
const DRAW = read("js/car/car-draw.js");
const MESH = read("js/car/cockpit-rig.js");
const RO = read("js/ui/hud-readouts.js");

test("game.js: dashKph is vStd(v) * 3.6, the one dash-scale accessor", () => {
  assert.match(symbolSource("function dashKph(v)"), /function dashKph\(v\) \{ return vStd\(v\) \* 3\.6; \}/);
  assert.match(gameSource(), /dashKph: \(v\) => dashKph\(v\)/);
});

test("HUD and every wheel readout feed G.dashKph(<car>.speed) then HudReadouts.spdDigits", () => {
  assert.match(HUD, /const kph = Math\.max\(0, G\.dashKph\(player\.speed\)\);/);
  assert.match(HUD, /_ro\.spdPlate\(kph\)/);
  // LCD wheels, RETRO wheel, CLASSIC gauges: all three call sites in drawCockpitRig.
  const calls = DRAW.match(/G\.dashKph\(c\.speed \|\| 0\)/g) || [];
  assert.equal(calls.length, 3, "drawCockpitRig: LCD + drawRetroTelemetry + drawClassicTelemetry");
  assert.match(DRAW, /drawRetroTelemetry\(_rigB,c,G\.dashKph\(c\.speed \|\| 0\)/);
  assert.match(DRAW, /drawClassicTelemetry\(base,c,G\.dashKph\(c\.speed \|\| 0\)/);
  assert.match(DRAW, /HudReadouts\.spdDigits\(dash\)/);
  assert.match(MESH, /HudReadouts\.spdDigits\(kph\)/);
});

test("no readout converts raw ground speed (m/s * 3.6) on its own", () => {
  const raw = /\.speed\s*\*\s*3\.6|3\.6\s*\*\s*[\w.]*speed/;
  for (const [name, code] of [["js/ui/hud.js", HUD], ["js/car/car-draw.js", DRAW], ["js/car/cockpit-rig.js", MESH], ["js/ui/hud-readouts.js", RO]]) {
    assert.doesNotMatch(code, raw, name + " must go through G.dashKph");
  }
});

// THE REAL SETTINGS MODULE (js/ui/appearance-opts.js) with its speed unit
// stored as `units`: the conversion the settings sheet shows, and the one
// km/h-per-mph constant HudReadouts reads (#11466).
const AO_SRC = read("js/ui/appearance-opts.js");
function loadAppearance(units) {
  const ctx = vm.createContext({ Math, Number, String, Object, Array, JSON, isFinite, console,
    GameStore: { store: { get: (k, d) => (k === "speedUnits" ? units : d), set() {} } } });
  seedDom(ctx);
  vm.runInContext(AO_SRC + "; this.AO = AppearanceOpts;", ctx, { filename: absSrc("js/ui/appearance-opts.js") });
  return ctx.AO;
}
// The one formatting path, as written in HudReadouts.spdDigits, over the real AppearanceOpts.
function loadReadouts(units) {
  const AO = loadAppearance(units);
  assert.equal(AO.units(), units);
  const ctx = vm.createContext({ Math, Number, Float32Array, AppearanceOpts: AO });
  vm.runInContext(RO.replace(/^const\b/gm, "var") + "; this.R = HudReadouts;", ctx);
  return { R: ctx.R, AO };
}

test("one km/h-per-mph: HudReadouts converts with AppearanceOpts' value, and js/ declares it once", () => {
  assert.equal(typeof loadAppearance("kmh").KPH_PER_MPH, "number");
  const decls = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + "/" + e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith(".js")) {
        for (const m of read(rel).matchAll(/\b(?:const|let|var)\s+\w+\s*=\s*1\.609344\b/g)) decls.push(rel + ": " + m[0]);
      }
    }
  };
  walk("js");
  assert.deepEqual(decls, ["js/ui/appearance-opts.js: const KPH_PER_MPH = 1.609344"]);
  assert.doesNotMatch(RO, /1\.609/, "hud-readouts.js holds no mile of its own");
  // Both conversions, run: the settings sheet's AppearanceOpts.speed and the HUD's
  // explicit-units branch of spdDigits (no AppearanceOpts.speed in that path).
  const { R, AO } = loadReadouts("mph");
  for (let kph = 0; kph <= 400; kph += 0.37) {
    assert.equal(R.spdDigits(kph, "mph"), AO.speed(kph), `${kph.toFixed(2)} km/h`);
    assert.equal(R.spdDigits(kph), AO.speed(kph), `${kph.toFixed(2)} km/h, units from settings`);
  }
});

// THE TWO READOUTS, RUN. The HUD half is hud.js's own paintInstruments (the
// #hud-speed-n write); the wheel half is the REAL CarDraw.drawCockpitRig
// (tests/helpers/car-draw-vm.mjs), whose LCD digits are read back from the
// getSpeedDigit meshes it draws. Both through the real HudReadouts, so a skew
// on either side (a stray scale, a second rounding) prints two numbers.
function hudSpeedText(units) {
  const begin = HUD.indexOf("function paintInstruments(player) {");
  const end = HUD.indexOf("\n}", begin) + 2;
  assert.ok(begin >= 0 && end > begin, "hud.js paintInstruments");
  const { R } = loadReadouts(units);
  const writes = [];
  const ctx = vm.createContext({
    Math, IDLE_RPM: 1000, MAX_RPM: 10000, _redline: false, _rpmPct: -1,
    clamp: (n, lo, hi) => Math.max(lo, Math.min(n, hi)),
    HudElements: { isOn: (id) => id === "speed" },
    document: { body: { classList: { contains: () => false } } },
    G: { dashKph: DASH }, _ro: R,
    els: { gear: "gear", rpmFill: "rpm", tach: "tach", speed: "speed" },
    speedUnitEl: () => "unit",
    hText: (el, v) => writes.push([el, v]), hStyle() {}, hToggle() {},
  });
  vm.runInContext(HUD_DEP_SLICE + HUD.slice(begin, end), ctx, { filename: absSrc("js/ui/hud.js") });
  return (speed) => {
    writes.length = 0;
    ctx.paintInstruments({ rpm: 5000, gear: 4, speed });
    const w = writes.find(([el]) => el === "speed");
    assert.ok(w, "paintInstruments wrote #hud-speed-n");
    return String(w[1]);
  };
}
function wheelLcdText(units) {
  const v = carDrawVm({ cam: "cockpit", carMesh: { getSpeedDigit: (d) => ({ carMesh: "getSpeedDigit", d }) } });
  const { ctx, G } = v;
  const { AO } = loadReadouts(units);
  ctx.AppearanceOpts = AO;
  vm.runInContext(RO.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/hud-readouts.js") });
  ctx.CockpitOpts = { wheel: () => "f1", interior: () => "carbon", wheelHasScreen: () => true,
    layout: () => ({ wheelS: 1, wheelY: 0, wheelZ: 0 }), haloSize: () => 2, body: () => "standard" };
  ctx.Car3D.cockpitMirrorGlass = () => [];
  Object.assign(G, { raceTimeOfDay: "day", track: { total: 5000, def: {} }, dashKph: DASH, raceT: 0 });
  v.field(() => 1000);
  const c = Object.assign(G.player, { gear: 4, rpm: 5000, energy: 0 });
  const digits = [];
  G.gfx.draw = (mesh) => { if (mesh && mesh.carMesh === "getSpeedDigit") digits.push(mesh.d); };
  const base = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return (speed) => {
    digits.length = 0;
    c.speed = speed;
    v.carDraw.drawCockpitRig(c, base, 1 / 60, {}, false);
    assert.ok(digits.length >= 1, "the f1 wheel LCD drew its speed digits");
    return digits.join("");
  };
}
// A dash scale that is NOT the identity, so a readout that skips it shows up.
const DASH = (v) => v * 3.6 * 1.04;

test("the wheel LCD draws the digits #hud-speed-n shows, for the same car speed (km/h and mph)", () => {
  for (const units of ["kmh", "mph"]) {
    const hud = hudSpeedText(units), lcd = wheelLcdText(units);
    for (let speed = -8; speed <= 300; speed += 0.731) {
      assert.equal(lcd(speed), hud(speed), `${units} @ ${speed.toFixed(3)} m/s`);
    }
  }
  const { R } = loadReadouts("kmh");
  assert.equal(R.spdPlate(300).unit, "KPH");
  assert.equal(loadReadouts("mph").R.spdPlate(300).unit, "MPH");
  assert.equal(R.spdDigits(-5), 0, "LCD clamp 0");
  // Clamp is on the DISPLAY integer (after mph convert), so pin it in km/h.
  assert.equal(R.spdDigits(1500), 999, "LCD clamp 999");
});

test("hidden instruments skip visual derivation and resume with current values and redline state", () => {
  const begin = HUD.indexOf("function paintInstruments(player) {");
  const end = HUD.indexOf("\n}", begin) + 2;
  assert.ok(begin >= 0 && end > begin);
  const writes = [], formatted = [];
  const on = { speed: false, gear: false };
  let cockpit = false;
  const ctx = vm.createContext({
    Math, IDLE_RPM: 1000, MAX_RPM: 10000, _redline: false, _rpmPct: -1,
    clamp: (n, lo, hi) => Math.max(lo, Math.min(n, hi)),
    HudElements: { isOn: id => on[id] },
    document: { body: { classList: { contains: () => cockpit } } },
    G: { dashKph: n => { formatted.push(n); return n; } },
    _ro: { spdPlate: n => ({ n: Math.round(n), unit: "MPH" }) },
    els: { gear: "gear", rpmFill: "rpm", tach: "tach", speed: "speed" },
    speedUnitEl: () => "unit",
    hText: (el, v) => writes.push([el, v]), hStyle: (el, k, v) => writes.push([el, k, v]), hToggle: (el, k, v) => writes.push([el, k, v]),
  });
  vm.runInContext(HUD_DEP_SLICE + HUD.slice(begin, end), ctx, { filename: absSrc("js/ui/hud.js") });
  const p = { rpm: 9500, gear: 5, speed: 150 };
  ctx.paintInstruments(p);
  assert.equal(ctx._redline, true, "hysteresis enters while gearbox is hidden");
  p.rpm = 9000; p.gear = 6; p.speed = 187;
  ctx.paintInstruments(p);
  assert.equal(ctx._redline, true, "held in the hysteresis band");
  assert.deepEqual(writes, []); assert.deepEqual(formatted, []);
  on.speed = true; ctx.paintInstruments(p);
  assert.deepEqual(writes, [["speed", "187"], ["unit", "MPH"]]);
  writes.length = 0; on.speed = false; on.gear = true;
  ctx.paintInstruments(p);
  assert.deepEqual(writes[0], ["gear", "6"]);
  assert.deepEqual(writes.at(-1), ["tach", "redline", true]);
  writes.length = 0; on.gear = false; p.rpm = 8800; ctx.paintInstruments(p);
  assert.equal(ctx._redline, false, "hysteresis exits while hidden");
  on.gear = true; ctx.paintInstruments(p);
  assert.deepEqual(writes.at(-1), ["tach", "redline", false]);
  writes.length = 0; cockpit = true; ctx.paintInstruments(p);
  assert.deepEqual(writes, [], "cockpit retains its separate gearbox suppression");
  delete ctx.HudElements; cockpit = false; ctx.paintInstruments(p);
  assert.ok(writes.some(([el]) => el === "speed"), "missing policy defaults visible");
});
