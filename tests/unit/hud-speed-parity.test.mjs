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
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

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

// The HUD side of this contract is run, not matched: the parity test below boots
// the real GameHud and reads #hud-speed-n back (#14134 H9).
test("every wheel readout feeds G.dashKph(<car>.speed) then HudReadouts.spdDigits", () => {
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

// THE TWO READOUTS, RUN. The HUD half is the REAL GameHud (js/ui/hud.js and the
// modules it boots beside, on tests/helpers/mini-dom.mjs — the hud-shift-leds
// harness), ticked through updateHud and read back from #hud-speed-n; the wheel
// half is the REAL CarDraw.drawCockpitRig (tests/helpers/car-draw-vm.mjs), whose
// LCD digits are read back from the getSpeedDigit meshes it draws. Both through
// the real HudReadouts, so a skew on either side (a stray scale, a second
// rounding, an offset at the spdPlate call) prints two numbers.
const vmSrc = (p) => read(p).replace(/^const\b/gm, "var");
function bootHud(extra, dashKph) {
  const dom = makeDom();
  const ctx2d = () => new Proxy({}, { get: () => () => {}, set: () => true });
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = rawCreate(tag);
    if (String(tag).toLowerCase() === "canvas") el.getContext = ctx2d;
    return el;
  };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date, parseFloat, parseInt, isFinite, Infinity, Float32Array,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, innerWidth: 852, innerHeight: 393, devicePixelRatio: 3,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: () => 0, clearTimeout: () => {}, performance: { now: () => 1000 },
    ...extra,
  };
  sb.window = sb;
  loadDom(sb);
  for (const f of ["js/ui/live-region.js", "js/ui/hud-skin.js", "js/ui/hud-minimap.js", "js/ui/hud-radio-lane.js", "js/race/race-control.js", "js/ui/hud-readouts.js", "js/ui/hud-fit.js", "js/ui/hud.js"]) {
    vm.runInNewContext(vmSrc(f), sb, { filename: absSrc(f) });
  }
  const $ = (id) => dom.byId(id);
  $("minimap").getContext = ctx2d;
  // index.html's <span class="hud-unit"> beside #hud-speed-n (speedUnitEl finds it through the parent).
  const unitEl = dom.document.createElement("span");
  unitEl.className = "hud-unit";
  $("hud-speed-n").parentElement.appendChild(unitEl);
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    btnOT: $("btn-ot"), btnAero: $("btn-aero"), btnBoost: $("btn-boost"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap: $("minimap"), gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
    announceLive: $("announce-live"),
  };
  const player = {
    team: { id: "t1", color: [1, 0, 0] }, code: "YOU", rank: 1, lap: 1, lapTime: 12, best: Infinity,
    speed: 0, energy: 0.5, gear: 4, rpm: 5000, boostOn: false,
    otT: 0, otArmed: false, otE: 0, otEarned: false, aeroX: 0, xArmed: false, s: 10, prog: 10, retired: false,
  };
  const G = {
    els, player, cars: [player], ranked: [player], timeTrial: false, state: "race",
    lapsTarget: 5, track: { map: [[0, 0], [0.5, 0.5], [1, 1]], total: 100, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity], fieldSectorBests: [Infinity, Infinity, Infinity],
    aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => (isFinite(t) && t > 0 ? t.toFixed(2) : "-"),
    dashKph, vTop: () => 90, otEnabled: () => true, cssCol: () => "#f00",
  };
  const hud = sb.GameHud.create(G);
  return { els, player, unit: () => unitEl, tick: () => hud.updateHud(true) };
}
function hudSpeedText(units) {
  const AO = loadAppearance(units);
  const h = bootHud({ AppearanceOpts: AO }, DASH);
  return (speed) => {
    h.player.speed = speed;
    h.tick();
    const text = String(h.els.speed.textContent);
    assert.ok(text.length > 0, "paintInstruments wrote #hud-speed-n");
    return text;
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
  // The booted HUD's own plate: the number AND the unit label beside it.
  for (const [units, label] of [["kmh", "KPH"], ["mph", "MPH"]]) {
    const h = bootHud({ AppearanceOpts: loadAppearance(units) }, DASH);
    h.player.speed = 0; h.tick();
    assert.equal(String(h.els.speed.textContent), "0", `${units}: standing still`);
    h.player.speed = 80; h.tick();
    assert.equal(String(h.els.speed.textContent), String(loadReadouts(units).R.spdDigits(DASH(80), units)), `${units} @ 80 m/s`);
    assert.equal(String(h.unit()?.textContent), label, `${units}: the .hud-unit plate`);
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
