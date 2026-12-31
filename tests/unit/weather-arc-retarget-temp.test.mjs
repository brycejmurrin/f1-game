// weather-arc-retarget-temp — re-targeting a live weather arc keeps air and asphalt temperature continuous (#9140 H3).
//
// WeatherArc.startArc while an arc is live seeds the new ramp's wetness (w0) and intensity (i0) from the road NOW;
// TyreModel's ambientAt/trackTempAt blended tAmb(from) -> tAmb(to), so the re-target stepped the air from the old
// arc's mid value (~21.5 C) to the new `from`'s nominal (wet: 16 C) in one tick. The arc now carries amb0/trk0.
//
// Real weather-arc and tyre-model in a VM. No browser.
// Run: node --test tests/unit/weather-arc-retarget-temp.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";
import { fakeG } from "../helpers/fake-g.mjs";

function boot() {
  const ctx = vm.createContext({ Math, Float32Array, Float64Array, Uint8Array, Array, Object, Number, JSON, WeakMap, Error });
  ctx.window = ctx;
  seedLog(ctx);
  ctx.Career = { inCareer: () => false, hash: () => 0.1 };
  ctx.Particles = { rainShow() {}, rainSeed() {} };
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/race/rain-cells.js", "js/race/weather-arc.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const G = fakeG({
    raceWeather: "dry", soundOn: false, track: null, announce() {}, applyRaceSettings() {},
    simSeed: () => 1, raceRound: 0, lapsTarget: 3, raceLaps: 3,
    wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} }, 
  });
  const wa = ctx.WeatherArc.create(G, { isTimeTrial: () => false, isQuali: () => false });
  const TM = ctx.TyreModel;
  // The instance the race reads (game.js hands TyreModel.create an env with these getters).
  const tm = TM.create({ get weatherArc() { return wa.arc; }, get raceWeather() { return G.raceWeather; } });
  return { G, wa, TM, tm };
}

const temps = (tm) => [tm.ambient(), tm.trackTemp()];

test("H3: a re-target at f=0.5 of dry->rain to wet->dry does not step ambient or track temperature", () => {
  const { G, wa, tm, TM } = boot();
  wa.setWeatherLive("dry");
  wa.startArc("dry", "rain", 100);
  for (let t = 0; t < 50 - 1e-9; t += 0.1) wa.tick(0.1);
  assert.ok(Math.abs(wa.arc.t / wa.arc.dur - 0.5) < 0.01, `arc at f=${wa.arc.t / wa.arc.dur}`);
  const [aBefore, kBefore] = temps(tm);
  assert.ok(aBefore > TM._t.T_AMBIENT.wet + 3, `mid-arc air ${aBefore} is well above wet's nominal, so a step would show`);
  wa.startArc("wet", "dry", 60);
  assert.equal(wa.arc.t, 0, "the re-targeted arc starts at t=0");
  const [aAfter, kAfter] = temps(tm);
  assert.ok(Math.abs(aBefore - aAfter) < 1, `ambient steps ${aBefore} -> ${aAfter} on the re-target`);
  assert.ok(Math.abs(kBefore - kAfter) < 1, `track temp steps ${kBefore} -> ${kAfter} on the re-target`);
  // ...and the new ramp still ends at `to`'s nominal.
  for (let t = 0; t < 60; t += 0.5) wa.tick(0.5);
  if (wa.arc) {
    const [aEnd, kEnd] = temps(tm);
    assert.ok(Math.abs(aEnd - TM._t.T_AMBIENT.dry) < 1e-6, `air at the ramp end ${aEnd}`);
    assert.ok(Math.abs(kEnd - TM._t.T_AMBIENT.dry - TM._t.T_TRACK_DELTA.dry) < 1e-6, `track at the ramp end ${kEnd}`);
  } else {
    assert.equal(G.raceWeather, "dry");
    const [aEnd] = temps(tm);
    assert.equal(aEnd, TM._t.T_AMBIENT.dry);
  }
});

test("H3: a fresh arc (none live) still starts at `from`'s nominal", () => {
  const { wa, tm, TM } = boot();
  wa.setWeatherLive("dry");
  wa.startArc("dry", "rain", 100);
  assert.equal(wa.arc.amb0, undefined, "no seed on a fresh arc");
  const [a, k] = temps(tm);
  assert.equal(a, TM._t.T_AMBIENT.dry);
  assert.equal(k, TM._t.T_AMBIENT.dry + TM._t.T_TRACK_DELTA.dry);
});

// Hunt 2026-12-12 H8 (#11221): an arc with trk0 but no amb0 gave trk0 - undefined = NaN and froze tyre temperature.
test("H8: an arc carrying trk0 without amb0 still gives a finite track temperature", () => {
  const { TM } = boot();
  const arc = { dur: 10, t: 5, from: "dry", to: "rain", trk0: 40 };
  const tm = TM.create({ weatherArc: arc, raceWeather: "dry" });
  assert.ok(Number.isFinite(tm.trackTemp()), `trackTemp ${tm.trackTemp()}`);
  assert.equal(tm.trackTemp(), tm.ambient() + TM._t.T_TRACK_DELTA.dry + (TM._t.T_TRACK_DELTA.rain - TM._t.T_TRACK_DELTA.dry) * 0.5,
    "falls back to the from/to deltas");
});

test("#15546: at night a re-target steps neither temperature, and the ramp ends at the night figures", () => {
  const { G, wa, TM } = boot();
  const tm = TM.create({ raceTyreWear: "real", night: true, get weatherArc() { return wa.arc; }, get raceWeather() { return G.raceWeather; } });
  wa.setWeatherLive("dry");
  const [a0, k0] = temps(tm);
  wa.startArc("dry", "rain", 100);
  assert.deepEqual(temps(tm), [a0, k0], "arming the arc steps nothing");
  for (let t = 0; t < 50 - 1e-9; t += 0.1) wa.tick(0.1);
  const [aBefore, kBefore] = temps(tm);
  wa.startArc("wet", "dry", 60);
  const [aAfter, kAfter] = temps(tm);
  assert.ok(Math.abs(aBefore - aAfter) < 1e-6, `air ${aBefore} -> ${aAfter}`);
  assert.ok(Math.abs(kBefore - kAfter) < 1e-6, `asphalt ${kBefore} -> ${kAfter}`);
  for (let t = 0; t < 60; t += 0.5) wa.tick(0.5);
  const [aEnd, kEnd] = temps(tm);
  assert.ok(Math.abs(aEnd - a0) < 1e-6 && Math.abs(kEnd - k0) < 1e-6, `ends at the dry night figures: ${aEnd}/${kEnd}`);
});
