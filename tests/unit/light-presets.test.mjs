/* light-presets.test.mjs — the shipped lighting values must name real knobs.
 *
 * js/lighting/presets.js contains the shipped lighting profiles, keyed "trackId|timeOfDay|weather", and it IS the look everyone sees
 * on the deployed build. Each key inside a profile is a `TUNE_DEFS` id.
 *
 * NOTHING CONNECTS THE TWO FILES. The presets are a baked export from the
 * in-game LIGHTING TUNER's COPY VALUES button — a data blob pasted in — and the
 * resolution in js/lighting/profiles.js reads `typeof L[d.id] === "number"`,
 * iterating TUNE_DEFS and looking each id up in the profile. A knob renamed in
 * lighting.js therefore does not throw and does not warn: the lookup simply
 * misses, the value falls back to the default, and every shipped profile that
 * set it silently stops applying. On a per-track basis, at night, in the rain —
 * conditions nobody checks after an unrelated rename.
 *
 * This is the same shape as the stale golden baseline found in the 2026-08 pass
 * (A18 in docs/notes/ARCHITECTURE-REVIEW.md): a committed ARTIFACT that encodes the
 * state of another file, where the two can diverge without anything being
 * syntactically wrong. Those are exactly the ones worth a guard, because the
 * failure mode is silence rather than an error.
 *
 * Green when written — all 1,921 settings resolve. The point is that it stays
 * that way through the next rename.
 *
 * Run: node --test tests/unit/light-presets.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { fakeG } from "../helpers/fake-g.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/** Every `id:` in TUNE_DEFS. Read from source rather than evaluated: lighting-knobs.js
 *  reaches for browser globals at load, and the id list is a flat literal. */
function tuneIds() {
  return new Set([...read("js/lighting/knobs.js").matchAll(/id:\s*"(\w+)"/g)].map((m) => m[1]));
}

/** The presets file assigns `window.LightPresets`; run it against a stub window. */
function presets() {
  const ctx = vm.createContext({ window: {}, Math, JSON, Object, Array });
  vm.runInContext(read("js/lighting/presets.js"), ctx, { filename: absSrc("js/lighting/presets.js") });
  const P = vm.runInContext("window.LightPresets", ctx);
  assert.ok(P && typeof P === "object", "light-presets.js did not assign window.LightPresets");
  return P;
}

test("every shipped preset knob is a real TUNE_DEFS id", () => {
  const ids = tuneIds();
  assert.ok(ids.size > 100, `only found ${ids.size} TUNE_DEFS ids — the scan broke, not the file`);

  const P = presets();
  const orphans = new Map();          // unknown id -> profiles that set it
  let settings = 0;
  for (const key of Object.keys(P)) {
    for (const id of Object.keys(P[key])) {
      settings++;
      if (ids.has(id)) continue;
      if (!orphans.has(id)) orphans.set(id, []);
      orphans.get(id).push(key);
    }
  }
  assert.ok(settings > 500, `only ${settings} knob settings found — the scan broke`);

  const bad = [...orphans.entries()]
    .map(([id, keys]) => `${id} (set by ${keys.length} profile(s), e.g. "${keys[0]}")`)
    .sort();
  assert.deepEqual(bad, [],
    "a shipped lighting preset names a knob that no longer exists in TUNE_DEFS. It will not throw — " +
    "the resolution in js/lighting/profiles.js just misses the lookup and falls back to the default, " +
    "so the shipped look for those conditions quietly stops applying. Rename it here too, or drop it.");
});

test("the global baseline profile, if present, is a plain knob map", () => {
  // "*" is the optional global baseline and resolves BELOW every per-condition
  // profile. A nested object here (a track key pasted one level too deep, which
  // is the natural COPY VALUES slip) would be read as a knob whose value is not
  // a number, and js/lighting/profiles.js's `typeof === "number"` test would skip
  // it — silently, and for every condition at once.
  const P = presets();
  assert.ok(P["*"] && typeof P["*"] === "object", 'LightPresets["*"] is the shipped global baseline and must exist');
  const wrong = Object.entries(P["*"]).filter(([, v]) => typeof v !== "number").map(([k]) => k);
  assert.deepEqual(wrong, [],
    'the "*" baseline holds a non-numeric value — a profile pasted one level too deep is skipped in silence');
});

test("shipped presets never pin wetness (look=drive)", () => {
  // LT.wetness ≥ 0 overrides trackWetness for frame.wetness. Baking it into
  // dry dawn/night profiles made dry races look wet while grip stayed dry.
  // Diagnostic pins stay on the live tuner / localStorage only.
  const P = presets();
  const bad = [];
  for (const key of Object.keys(P)) {
    if (P[key] && Object.prototype.hasOwnProperty.call(P[key], "wetness")) bad.push(key);
  }
  assert.deepEqual(bad, [],
    "a shipped LightPresets key sets wetness — strip it (AUTO) and use ssrDryNight/ssrDryDay for dry sheen");
});

const TOD = ["dawn", "day", "dusk", "night"];
const WX = ["dry", "wet", "rain", "storm", "fog", "overcast"];
const circuits = fs.readdirSync(path.join(ROOT, "js/circuits"))
  .filter(f => f.endsWith(".js")).map(f => f.slice(0, -3));

test("every circuit ships a full tod×weather grid with no wetness pins", () => {
  const P = presets();
  assert.ok(circuits.length >= 52, `only ${circuits.length} circuit files found — the scan broke`);
  for (const track of circuits) {
    const keys = TOD.flatMap((tod) => WX.map((wx) => `${track}|${tod}|${wx}`));
    const missing = keys.filter((k) => !P[k] || typeof P[k] !== "object");
    assert.deepEqual(missing, [], `${track} must ship all 24 tod×weather keys (not "*" fallthrough)`);
    const wetPins = keys.filter((k) => Object.prototype.hasOwnProperty.call(P[k], "wetness"));
    assert.deepEqual(wetPins, [],
      `${track} must not pin LT.wetness (look=drive — road wetness follows physics)`);
  }
});

test("no lit condition ships the crushing stamp: ambientMul ≥ 0.15 and keyMul ≥ 0.1 outside night", () => {
  // AMBIENT FILL 0 makes every shadow pure black (knobs.js help), and a 0 key
  // turns the sun off. A COPY-ALL fan-out stamped ambientMul 0 / keyMul 0.115
  // onto 42 "<track>|dusk|wet" profiles and keyMul 0 + ambientMul 0 onto
  // nurburgring|dusk|dry; the owner judged the stamp "crushing" for Suzuka and
  // Silverstone (508b052e, 68df8a68) and it was replaced fleet-wide with the
  // same short delta (review-wgx-lighting item 4). dawn|dry had the same
  // ambientMul 0 pin; the fleet fill now lives on LightPresets["*|dawn|dry"]
  // (ambientMul 0.5, twilight keyMul 0.29) and per-track dawn|dry no longer
  // pins those two knobs.
  const P = presets();
  const bad = [];
  for (const [key, o] of Object.entries(P)) {
    const parts = key.split("|");
    const tod = parts[1];
    // "*" alone has no time of day; the two-part conditional layers ("*|<tod>")
    // resolve for every weather at that hour, so they are checked too.
    if (!tod || tod === "night") continue;
    const a = o.ambientMul ?? 1, k = o.keyMul ?? 1;
    if (a < 0.15 || k < 0.1) bad.push(`${key} ambientMul ${a} keyMul ${k}`);
  }
  assert.deepEqual(bad, [], "a non-night preset crushes ambient or switches the sun off");
});

/** Fleet-identical dawn|dry knobs hoisted to *|dawn|dry (Lighting R4 #5a). */
const DAWN_DRY_HOIST = Object.freeze({
  ambientMul: 0.5,
  keyMul: 0.29,
  bloomMul: 0.115,
  sunTemp: -0.42,
  sunElev: -2.7,
  grMul: 2.279,
  mistDensity: 1.25,
  tint: 0.16,
  beamCone: 1.831,
  bleedMul: 2.425,
  bounceK: 0.11025,
  floodEmitMul: 0.18,
  fogDensityMul: 2.037,
  glowAmp: 1.765,
  godrayAniso: 0.943,
  godrayBase: 0,
  godrayFloor: 0.055,
  godrayLowBoost: 0.612,
  lampFlicker: 0.011,
  lampLevel: 0.093,
  lampRadiusMul: 0.894,
  poolEnergy: 0.762,
  roadRough: 1.175,
  shadowStr: 1.22,
  ssrDryDay: 0.074,
  ssrDryNight: 0.014,
  ssrWetMul: 0.13,
  wetDark: 1.375,
});

test("shared *|dawn|dry stamp supplies the fleet dawn fill", () => {
  const P = presets();
  const shared = P["*|dawn|dry"];
  assert.ok(shared, "expected LightPresets['*|dawn|dry']");
  for (const [id, want] of Object.entries(DAWN_DRY_HOIST)) {
    assert.equal(shared[id], want, `*|dawn|dry.${id}`);
  }
  // sunAzim: most tracks pinned 128.5 per row; it is the stamp's now and
  // Paul Ricard, Suzuka and Shanghai have local sun angles (checked below).
  assert.equal(shared.sunAzim, 128.5, "*|dawn|dry.sunAzim is the fleet 128.5");
  const redundant = [];
  for (const key of Object.keys(P)) {
    if (!/\|dawn\|dry$/.test(key) || key.startsWith("*")) continue;
    const o = P[key];
    for (const [id, want] of Object.entries({ ...DAWN_DRY_HOIST, sunAzim: 128.5 })) {
      if (Object.prototype.hasOwnProperty.call(o, id) && o[id] === want) {
        redundant.push(`${key}.${id}=${o[id]}`);
      }
    }
  }
  assert.deepEqual(redundant, [],
    "per-track dawn|dry must not re-pin a knob at the same value as *|dawn|dry");
});

/** The REAL resolver (js/lighting/profiles.js) over the real knob registry and
 *  the shipped presets, for one (track, tod, weather). Returns the live LT after
 *  apply(), so a layering bug in LightStore fails the tests built on it. */
function resolveLive(trackId, tod, wx, extra = {}) {
  const defs = vm.createContext({ GLX: { isMobile: !!extra.mobile }, Math, Object });
  vm.runInContext(read("js/lighting/knobs.js"), defs, { filename: absSrc("js/lighting/knobs.js") });
  const TUNE_DEFS = vm.runInContext("LightKnobs.TUNE_DEFS", defs);
  const ctx = vm.createContext({
    window: { LightPresets: presets() },
    LightTune: { TUNE_DEFS, LT: {} },
    Tracks: { LIST: [] },
    Log: { info() {}, debug() {}, warn() {}, enabled: () => false, DEBUG: 0 },
    Math, JSON, Object, Array, Number, isFinite,
  });
  vm.runInContext(read("js/lighting/profiles.js"), ctx, { filename: absSrc("js/lighting/profiles.js") });
  const stored = { lightTune: extra.saved || null };
  const G = fakeG({
    store: { get: (k, d) => (stored[k] == null ? d : stored[k]), set: (k, v) => { stored[k] = v; } },
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    track: { def: { id: trackId, night: tod === "night" } },
    raceTimeOfDay: tod, raceWeather: wx, state: "race",
    applyRaceSettings() {}, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} },
    viewRainfall: () => ({ rain: 1, storm: 1, wet: 0.3 }[G.raceWeather] || 0),   // game.js always defines it; profiles.js gates the drizzle reseed on it
  });
  const store = vm.runInContext("LightStore", ctx).create(G);
  store.apply();
  return { LT: vm.runInContext("LightTune.LT", ctx), TUNE_DEFS, store, stored, G };
}

test("*|dawn|dry hoisted knobs resolve identically on every track", () => {
  // The REAL LightStore resolver (profiles.js), not a copy of its layering: a
  // resolver bug (shared stamp ignored, pin order swapped) must fail here. A
  // hoist that changed any cell makes two tracks disagree on a fleet knob.
  assert.ok(circuits.length >= 52, `only ${circuits.length} circuit files`);
  const P = presets();
  assert.ok(P["*|dawn|dry"], "expected LightPresets['*|dawn|dry']");
  const drift = [];
  for (const track of circuits) {
    const { LT, TUNE_DEFS } = resolveLive(track, "dawn", "dry");
    const byId = Object.fromEntries(TUNE_DEFS.map((d) => [d.id, d]));
    for (const [id, want] of Object.entries(DAWN_DRY_HOIST)) {
      assert.ok(byId[id], `DAWN_DRY_HOIST names a knob TUNE_DEFS lacks: ${id}`);
      const clamped = Math.min(byId[id].max, Math.max(byId[id].min, want));
      if (!Number.isFinite(LT[id]) || LT[id] !== clamped) drift.push(`${track}|dawn|dry.${id}=${LT[id]} want ${clamped}`);
    }
  }
  assert.deepEqual(drift, [],
    "every track must resolve the hoisted dawn|dry knobs to the shared stamp");
});

test("dawn glare corrections stay fixed across all six weather conditions", () => {
  const azimuth = {
    paul_ricard: 144.5, suzuka: 68.5, shanghai: 158.5,
    fuji: 164.5, redbull: 149.5, singapore: 98.5,
    sochi: 45.5, miami: 61.5, jeddah: 34.5, okayama: 176.5,
    catalunya: 67.5, estoril: 173.5, silverstone: 54.5,
  };
  const wrong = [];
  for (const track of circuits) for (const wx of WX) {
    const want = azimuth[track] ?? 128.5;
    const { LT } = resolveLive(track, "dawn", wx);
    if (LT.sunAzim !== want) wrong.push(`${track}|dawn|${wx} sunAzim=${LT.sunAzim} want ${want}`);
  }
  assert.deepEqual(wrong, []);
});

// ENV REFLECTION's knob default is OFF on phones (the probe's extra world pass
// can drop a mobile GL context), but the shared *|dawn|wet stamp pins 0.96 and
// turned it on for every device. On mobile the presets are capped at the knob's
// `shippedMax`; desktop keeps the stamp, and the player's own value still wins.
test("carEnvCube: a shipped preset cannot turn the env probe on on mobile; desktop and the player unchanged", () => {
  for (const track of ["spa", "monaco", "bahrain"]) {
    assert.equal(resolveLive(track, "dawn", "wet").LT.carEnvCube, 0.96, `${track} desktop keeps the stamp`);
    const m = resolveLive(track, "dawn", "wet", { mobile: true });
    assert.equal(m.LT.carEnvCube, 0, `${track} mobile: the stamp must not enable the probe`);
    m.store.set("carEnvCube", 0.5); m.store.persist();
    assert.equal(m.LT.carEnvCube, 0.5, `${track} mobile: the player's slider still reaches the probe`);
    const r = resolveLive(track, "dawn", "wet", { mobile: true, saved: m.stored.lightTune });
    assert.equal(r.LT.carEnvCube, 0.5, `${track} mobile: the player's saved value survives a reload`);
  }
  for (const tod of ["dawn", "day", "dusk", "night"]) for (const wx of ["dry", "wet", "rain", "overcast", "fog"])
    assert.equal(resolveLive("monza", tod, wx, { mobile: true }).LT.carEnvCube, 0, `monza|${tod}|${wx} mobile`);
});

test("shared *|night|dry stamp supplies the fleet night authenticity knobs", () => {
  const P = presets();
  const shared = P["*|night|dry"];
  assert.ok(shared, "expected LightPresets['*|night|dry']");
  assert.equal(shared.nightAmbLift, 1.45);
  assert.equal(shared.ambientMul, 1.05);
  assert.equal(shared.keyMul, 1.2);
  assert.equal(shared.lampLevel, 0.2);
  assert.equal(shared.floodEmitMul, 0.3);
  assert.equal(shared.bloomMul, 1.1);
  assert.equal(shared.glowAmp, 1.85);
  assert.equal(shared.exposureMul, 0.92);
  assert.equal(shared.poolEnergy, 0.6);
  assert.equal(shared.lampRadiusMul, 0.8);
  assert.equal(shared.cityGlowMul, 0.55);
  // Fleet core authenticity knobs must not re-pin the pre-stamp crush/wash values.
  const CORE = ["nightAmbLift", "ambientMul", "bloomMul", "glowAmp", "exposureMul"];
  const pinned = [];
  for (const key of Object.keys(P)) {
    if (!/\|night\|dry$/.test(key) || key.startsWith("*")) continue;
    const o = P[key];
    for (const id of CORE) {
      if (!Object.prototype.hasOwnProperty.call(o, id)) continue;
      pinned.push(`${key}.${id}=${o[id]}`);
    }
  }
  assert.deepEqual(pinned, [], "per-track night|dry must defer core authenticity knobs to *|night|dry");
});

test("day rain resolves the shared wet grade on every track (storm inherits it)", () => {
  // Bryce 2026-10-21: per-track saturation 0.80-0.92 washed rain out paler than dry.
  // M37 presets: lamp trio matches *|day|dry / *|day|wet (no mast wash / tunnel floor).
  const P = presets(), stamp = P["*|day|rain"], drift = [];
  assert.deepEqual({ ...stamp }, {
    saturation: 1.05, contrast: 1.12, exposureMul: 0.92,
    lampLevel: 0, alwaysLampFloor: 0.13, floodEmitMul: 0.08,
  });
  assert.ok(circuits.length >= 52, `only ${circuits.length} circuit files`);
  for (const track of circuits) {
    const { LT } = resolveLive(track, "day", "rain");
    for (const [id, want] of Object.entries(stamp)) if (LT[id] !== want) drift.push(`${track}|day|rain.${id}=${LT[id]} want ${want}`);
  }
  assert.deepEqual(drift, []);
});

test("M37: day rain/overcast/fog share the dry/wet day lamp floor on every track", () => {
  // Without *|day|{rain,overcast,fog} lamp stamps, LightStore fell through to
  // TUNE_DEFS lampLevel 0.26 / floodEmitMul 1.0 / alwaysLampFloor 0 — Monaco
  // tunnel always-on at 0.26 instead of the 0.13 day floor (docs/BUGS.md M37).
  const P = presets();
  const DAY_LAMP = { lampLevel: 0, alwaysLampFloor: 0.13, floodEmitMul: 0.08 };
  for (const wx of ["dry", "wet", "rain", "overcast", "fog"]) {
    const stamp = P[`*|day|${wx}`];
    assert.ok(stamp, `expected LightPresets['*|day|${wx}']`);
    for (const [id, want] of Object.entries(DAY_LAMP)) {
      assert.equal(stamp[id], want, `*|day|${wx}.${id}`);
    }
  }
  assert.ok(circuits.length >= 52, `only ${circuits.length} circuit files`);
  const drift = [];
  for (const wx of ["rain", "overcast", "fog"]) {
    for (const track of circuits) {
      const { LT } = resolveLive(track, "day", wx);
      for (const [id, want] of Object.entries(DAY_LAMP)) {
        if (LT[id] !== want) drift.push(`${track}|day|${wx}.${id}=${LT[id]} want ${want}`);
      }
    }
  }
  assert.deepEqual(drift, []);
});

test("M37: dawn rain/overcast/fog share dawn lamp pools (47+ rain fallthrough)", () => {
  // dawn|rain had no shared stamp: 47 circuits resolved lampLevel to the 0.26
  // knob default while dawn|wet ships 0.13. Rain inherits wet-dawn pools;
  // overcast/fog inherit dry-dawn pools (weather does not brighten lamps).
  const P = presets();
  const wet = P["*|dawn|wet"], dry = P["*|dawn|dry"];
  assert.equal(P["*|dawn|rain"].lampLevel, wet.lampLevel);
  assert.equal(P["*|dawn|rain"].floodEmitMul, wet.floodEmitMul);
  for (const wx of ["overcast", "fog"]) {
    assert.equal(P[`*|dawn|${wx}`].lampLevel, dry.lampLevel);
    assert.equal(P[`*|dawn|${wx}`].floodEmitMul, dry.floodEmitMul);
  }
  assert.ok(circuits.length >= 52, `only ${circuits.length} circuit files`);
  const drift = [];
  for (const track of circuits) {
    const rain = resolveLive(track, "dawn", "rain").LT;
    // Per-track dawn|rain lamp pins (abudhabi/jeddah/qatar/singapore/vegas) win.
    if (!P[`${track}|dawn|rain`] || typeof P[`${track}|dawn|rain`].lampLevel !== "number") {
      if (rain.lampLevel !== wet.lampLevel) drift.push(`${track}|dawn|rain.lampLevel=${rain.lampLevel}`);
      if (rain.floodEmitMul !== wet.floodEmitMul) drift.push(`${track}|dawn|rain.floodEmitMul=${rain.floodEmitMul}`);
    }
    for (const wx of ["overcast", "fog"]) {
      const LT = resolveLive(track, "dawn", wx).LT;
      const pin = P[`${track}|dawn|${wx}`];
      if (pin && typeof pin.lampLevel === "number") continue;
      if (LT.lampLevel !== dry.lampLevel) drift.push(`${track}|dawn|${wx}.lampLevel=${LT.lampLevel}`);
      if (!(pin && typeof pin.floodEmitMul === "number") && LT.floodEmitMul !== dry.floodEmitMul) {
        drift.push(`${track}|dawn|${wx}.floodEmitMul=${LT.floodEmitMul}`);
      }
    }
  }
  assert.deepEqual(drift, []);
});

test("overcast and fog nights retain their own lamp pools on every track", () => {
  // Weather does not brighten a street lamp: per-track lampLevel 0.28-0.50 made
  // an overcast/foggy night out-light a clear one (Bryce's 2026-10-21 matrices).
  const P = presets(), expected = { lampLevel: 0.2, poolEnergy: 0.6, lampRadiusMul: 0.8 }, drift = [];
  assert.ok(circuits.length >= 52, `only ${circuits.length} circuit files`);
  for (const wx of ["overcast", "fog"]) {
    for (const id of ["lampLevel", "poolEnergy", "lampRadiusMul"]) {
      assert.equal(P[`*|night|${wx}`][id], expected[id], `*|night|${wx}.${id}`);
    }
    for (const track of circuits) {
      const { LT } = resolveLive(track, "night", wx);
      for (const id of ["lampLevel", "poolEnergy", "lampRadiusMul"]) {
        if (LT[id] !== expected[id]) drift.push(`${track}|night|${wx}.${id}=${LT[id]} want ${expected[id]}`);
      }
    }
  }
  assert.deepEqual(drift, []);
});

test("shared *|dawn|wet stamp supplies the fleet wet-dawn look", () => {
  const P = presets();
  const shared = P["*|dawn|wet"];
  assert.ok(shared, "expected LightPresets['*|dawn|wet']");
  assert.equal(shared.exposureMul, 0.96);
  assert.equal(shared.ambientMul, 1.08);
  assert.equal(shared.keyMul, 0.62);
  assert.equal(shared.lampLevel, 0.13);
  assert.equal(shared.floodEmitMul, 0.22);
  assert.equal(shared.bloomMul, 0.34);
  assert.equal(shared.glowAmp, 2.35);
  assert.equal(shared.wetDark, 1.22);
  const ALLOW = new Set(["fogTint", "mistHeight"]);
  // At T5 the rising sun sits on the road. These tracks reduce only the
  // disc and flare relative to the wet-dawn stamp, keeping the light rig.
  const glare = new Set(["sunDiscSize", "flareMul", "sunCorona", "coronaAureole"]);
  const CORE = ["exposureMul", "ambientMul", "keyMul", "lampLevel", "floodEmitMul", "bloomMul", "glowAmp", "wetDark"];
  const pinned = [];
  for (const key of Object.keys(P)) {
    if (!/\|dawn\|wet$/.test(key) || key.startsWith("*")) continue;
    const o = P[key];
    const sunAhead = key === "suzuka|dawn|wet" || key === "silverstone|dawn|wet";
    if (sunAhead) for (const id of glare) assert.ok(o[id] > 0 && o[id] < shared[id], key + "." + id);
    for (const id of Object.keys(o)) {
      if (ALLOW.has(id) || (sunAhead && glare.has(id))) continue;
      if (CORE.includes(id) || id in shared) pinned.push(`${key}.${id}=${o[id]}`);
    }
  }
  assert.deepEqual(pinned, [], "unexpected override of the shared wet-dawn settings");
});

test("wet twilight balances city reflections, open-track texture and low sun glare", () => {
  const P = presets(), dawn = P["*|dawn|wet"];
  for (const id of circuits) {
    for (const time of ["dawn", "dusk"]) {
      const row = P[id + "|" + time + "|wet"];
      assert.ok(row.specKnee >= 1.5 && row.specKnee <= 5, id + " " + time);
      assert.equal(row.specKnee, Math.round(20 * row.specKnee) / 20);
    }
  }
  for (const id of ["suzuka", "silverstone"]) {
    const { LT } = resolveLive(id, "dawn", "wet");
    assert.ok(LT.specKnee < 2);
    assert.equal(LT.ssrWetMul, dawn.ssrWetMul);
    assert.equal(LT.wetDark, dawn.wetDark);
  }
  const city = resolveLive("monaco", "dusk", "wet").LT;
  const forest = resolveLive("mosport", "dusk", "wet").LT;
  assert.ok(city.ssrWetMul > forest.ssrWetMul && city.surfDetail < forest.surfDetail);
  assert.ok(forest.wetDark <= 0.76);
  for (const [id, mirror, absorption] of [["baku", 0.43, 0.62], ["vegas", 1.19, 0.58], ["mugello", 1.55, 1.04]]) {
    const row = P[id + "|dusk|wet"];
    assert.equal(row.ssrWetMul, mirror);
    assert.equal(row.wetDark, absorption);
  }
});

test("shared *|day|dry stamp supplies the fleet clear-daylight authenticity knobs", () => {
  const P = presets();
  const shared = P["*|day|dry"];
  assert.ok(shared, "expected LightPresets['*|day|dry']");
  assert.equal(shared.keyMul, 1.22);
  assert.equal(shared.sunElev, 6);
  assert.equal(shared.shadowTintAmt, 0.18);
  assert.equal(shared.cloudCover, -0.1);
  assert.equal(shared.tint, -0.04);
  assert.equal(shared.saturation, 1.02);
  assert.equal(shared.ambTemp, 0.04);
  assert.equal(shared.fogTint, -0.04);
  assert.equal(shared.exposureMul, 1.04);
  assert.equal(shared.lampLevel, 0);
  assert.equal(shared.floodEmitMul, 0.08);
  const redundant = [];
  for (const key of Object.keys(P)) {
    if (!/\|day\|dry$/.test(key) || key.startsWith("*")) continue;
    const o = P[key];
    for (const [id, v] of Object.entries(o)) {
      if (Object.prototype.hasOwnProperty.call(shared, id) && shared[id] === v) {
        redundant.push(`${key}.${id}=${v}`);
      }
    }
  }
  assert.deepEqual(redundant, [],
    "per-track day|dry must not re-pin a knob at the same value as *|day|dry");
});

test("shared *|day|wet stamp supplies the fleet wet-daylight authenticity knobs", () => {
  const P = presets();
  const shared = P["*|day|wet"];
  assert.ok(shared, "expected LightPresets['*|day|wet']");
  assert.equal(shared.ambientMul, 1.02);
  assert.equal(shared.keyMul, 0.9);
  assert.equal(shared.cloudCover, 0.2);
  assert.equal(shared.exposureMul, 0.94);
  assert.equal(shared.fogDensityMul, 1.12);
  assert.equal(shared.saturation, 0.92);
  assert.equal(shared.shadowStr, 0.88);
  assert.equal(shared.ssrWetMul, 1.28);
  assert.equal(shared.wetDark, 1.15);
  assert.equal(shared.tint, -0.15);
  assert.equal(shared.lampLevel, 0);
  const ALLOW = new Set(["fogDensityMul", "mistDensity", "daySkyBlue", "ambTemp", "weatherSunMute"]);
  const CORE = [
    "ambientMul", "keyMul", "cloudCover", "exposureMul", "fogDensityMul", "saturation",
    "shadowStr", "shadowTintAmt", "ssrWetMul", "wetDark", "tint", "lampLevel", "floodEmitMul",
  ];
  const pinned = [];
  for (const key of Object.keys(P)) {
    if (!/\|day\|wet$/.test(key) || key.startsWith("*") || key === "spa|day|wet") continue;
    const o = P[key];
    for (const id of Object.keys(o)) {
      if (ALLOW.has(id)) continue;
      if (CORE.includes(id) || id in shared) pinned.push(`${key}.${id}=${o[id]}`);
    }
  }
  assert.deepEqual(pinned, [], "per-track day|wet must defer to *|day|wet (fog/mist/sky exceptions only)");
  const spa = P["spa|day|wet"];
  assert.deepEqual({ ...spa }, {
    shadowTintAmt: 0.2, daySkyBlue: 1.14, gradeStr: 1.15, vibrance: 0.32, fogTint: -0.7,
  }, "Spa keeps its shadow tint and local colour grade over the shared wet-day lighting");
});

test("shared *|dusk|dry stamp supplies the fleet dry-twilight authenticity knobs", () => {
  const P = presets();
  const shared = P["*|dusk|dry"];
  assert.ok(shared, "expected LightPresets['*|dusk|dry']");
  assert.equal(shared.ambientMul, 1.08);
  assert.equal(shared.keyMul, 0.92);
  assert.equal(shared.lampLevel, 0.26);
  assert.equal(shared.floodEmitMul, 0.48);
  assert.equal(shared.bloomMul, 0.88);
  assert.equal(shared.glowAmp, 2.12);
  assert.equal(shared.exposureMul, 0.96);
  const CORE = ["ambientMul", "keyMul", "lampLevel", "floodEmitMul", "bloomMul", "glowAmp", "exposureMul"];
  const pinned = [];
  for (const key of Object.keys(P)) {
    if (!/\|dusk\|dry$/.test(key) || key.startsWith("*") || key === "spa|dusk|dry") continue;
    const o = P[key];
    for (const id of CORE) {
      if (!Object.prototype.hasOwnProperty.call(o, id)) continue;
      pinned.push(`${key}.${id}=${o[id]}`);
    }
  }
  assert.deepEqual(pinned, [], "per-track dusk|dry must defer core authenticity knobs to *|dusk|dry");
});

test("shared *|dusk|wet stamp supplies the fleet wet-twilight authenticity knobs", () => {
  const P = presets();
  const shared = P["*|dusk|wet"];
  assert.ok(shared, "expected LightPresets['*|dusk|wet']");
  assert.equal(shared.ambientMul, 0.84);
  assert.equal(shared.keyMul, 0.68);
  assert.equal(shared.lampLevel, 0.33);
  assert.equal(shared.floodEmitMul, 0.42);
  assert.equal(shared.bloomMul, 0.88);
  assert.equal(shared.glowAmp, 2.2);
  assert.equal(shared.exposureMul, 0.93);
  const CORE = ["ambientMul", "keyMul", "lampLevel", "floodEmitMul", "bloomMul", "glowAmp", "exposureMul"];
  const pinned = [];
  for (const key of Object.keys(P)) {
    if (!/\|dusk\|wet$/.test(key) || key.startsWith("*") || key === "spa|dusk|wet") continue;
    const o = P[key];
    for (const id of CORE) {
      if (!Object.prototype.hasOwnProperty.call(o, id)) continue;
      pinned.push(`${key}.${id}=${o[id]}`);
    }
  }
  assert.deepEqual(pinned, [], "per-track dusk|wet must defer core authenticity knobs to *|dusk|wet");
});

test("shared *|night|wet stamp supplies the fleet wet-night authenticity knobs", () => {
  const P = presets();
  const shared = P["*|night|wet"];
  assert.ok(shared, "expected LightPresets['*|night|wet']");
  assert.equal(shared.nightAmbLift, 1.08);
  assert.equal(shared.ambientMul, 0.88);
  assert.equal(shared.keyMul, 0.48);
  assert.equal(shared.lampLevel, 0.28);
  assert.equal(shared.floodEmitMul, 0.44);
  assert.equal(shared.bloomMul, 0.38);
  assert.equal(shared.glowAmp, 2.05);
  assert.equal(shared.exposureMul, 0.9);
  assert.equal(shared.poolEnergy, 0.64);
  assert.equal(shared.cityGlowMul, 0.88);
  const CORE = ["nightAmbLift", "ambientMul", "keyMul", "lampLevel", "floodEmitMul", "bloomMul", "glowAmp", "exposureMul"];
  const pinned = [];
  for (const key of Object.keys(P)) {
    if (!/\|night\|wet$/.test(key) || key.startsWith("*") || key === "spa|night|wet") continue;
    const o = P[key];
    for (const id of CORE) {
      if (!Object.prototype.hasOwnProperty.call(o, id)) continue;
      pinned.push(`${key}.${id}=${o[id]}`);
    }
  }
  assert.deepEqual(pinned, [], "per-track night|wet must defer core authenticity knobs to *|night|wet");
});

test("Spa keeps independent wet and dry night lamp settings", () => {
  const wet = resolveLive("spa", "night", "wet").LT, dry = resolveLive("spa", "night", "dry").LT;
  assert.equal(wet.lampRadiusMul, 0.9);
  assert.equal(dry.lampRadiusMul, 0.8);
  assert.equal(dry.beamCone, 0.5);
  assert.equal(dry.bleedMul, 0.6);
  const player = resolveLive("spa", "night", "rain", { saved: { "spa|night|rain": { lampLevel: 0 } } });
  assert.equal(player.LT.lampLevel, 0);
  player.store.reset();
  player.store.apply();
  assert.equal(player.LT.lampLevel, 0.235);
  assert.equal(resolveLive("spa", "night", "storm").LT.lampLevel, 0.235);
  assert.equal(resolveLive("monza", "night", "rain").LT.lampLevel, 0.479);
});

test("no preset sets a condition-gated knob where its gate is shut (dead entries)", () => {
  // Two knobs are read only under one condition, so a value anywhere else is
  // dead weight that a reader takes for a live setting:
  //  - lightning: js/game.js's strike loop runs only while isRaining()
  //    (trackWetness() >= 0.72). Wetness is 0 for overcast/fog/dry and at most
  //    0.5 for "wet", and an arc flips a stage at wetness <= 0.67 (weather-arc.js
  //    arcSeq), so only "rain" profiles are ever read.
  //  - nightAmbLift: read only by _nightAmbientBand() (js/game.js), which
  //    atmosphere.js calls for night sessions alone.
  //  - sunElev / sunAzim: keyed by track x time of day (js/lighting/profiles.js
  //    keyFor) — every weather reads the "|dry" profile's value.
  // 12 overcast lightning and 44 dawn|wet nightAmbLift entries were deleted
  // 2026-10-04 (review-wgx-lighting item 16), and 70 per-weather sun offsets
  // with the track x tod sun (item 2).
  const src = read("js/race/storm-flash.js");
  let strikeChecks = 0;
  const StormFlash = vm.runInNewContext(src + ";StormFlash", {
    Storm: { strikeIn() { strikeChecks++; return null; } },
  }, { filename: absSrc("js/race/storm-flash.js") });
  for (const raining of [false, true]) for (const hasBase of [false, true]) for (const lightning of [0, 1]) {
    const flash = StormFlash.create();
    if (hasBase) flash._ltBase = { ambientSky: [0, 0, 0], ambientGround: [0, 0, 0], exposure: 1 };
    strikeChecks = 0;
    flash.step(0, { raining, state: "race", raceT: 1, LT: { lightning },
      frame: { ambientSky: [0, 0, 0], ambientGround: [0, 0, 0], exposure: 1 } });
    assert.equal(strikeChecks, raining && hasBase && lightning > 0 ? 1 : 0,
      `lightning strike eligibility: rain=${raining}, base=${hasBase}, frequency=${lightning}`);
  }
  assert.match(read("js/lighting/atmosphere.js"), /if \(isNightSession\) _nightAmbientBand\(\);/, "the night-band gate moved — re-check this test");
  assert.match(read("js/lighting/profiles.js"), /const TOD_KEYED = new Set\(\["sunElev", "sunAzim"\]\);/, "the sun keying moved — re-check this test");
  const P = presets(), dead = [];
  for (const [key, o] of Object.entries(P)) {
    const [, tod, wx] = key.split("|");
    if (!wx) continue;
    if ("lightning" in o && wx !== "rain") dead.push(`${key}.lightning`);
    if ("nightAmbLift" in o && tod !== "night") dead.push(`${key}.nightAmbLift`);
    for (const id of ["sunElev", "sunAzim"]) if (id in o && wx !== "dry") dead.push(`${key}.${id}`);
  }
  assert.deepEqual(dead, [], "a preset sets a knob its condition never reads");
});

test("storm colours allow saved rain edits and temporary photo overrides", () => {
  const P = presets();
  const { LT, store } = resolveLive("monaco", "night", "storm", { saved: { "monaco|night|rain": { tint: 0.42 } } });
  assert.equal(LT.tint, 0.42);
  store.beginPhoto();
  assert.equal(LT.tint, P["monaco|night|storm"].tint);
  store.setPhoto("tint", 0.34);
  assert.equal(LT.tint, 0.34);
  store.endPhoto();
  assert.equal(LT.tint, 0.42);
});

test("grades differ across circuits and conditions and storms only override rain colours", () => {
  const byCondition = new Map();
  const P = presets();
  const colour = ["tint", "gradeStr", "shadowHue", "hiHue", "saturation", "fogTint", "shadows"];
  for (const track of circuits) {
    const looks = new Map();
    const { G, LT, store } = resolveLive(track, "dawn", "dry");
    for (const tod of TOD) {
      G.raceTimeOfDay = tod;
      let rain;
      for (const wx of WX) {
        G.raceWeather = wx;
        store.apply();
        const key = [track, tod, wx].join("|");
        const grade = colour.map(id => LT[id]).join(",");
        assert.ok(!looks.has(grade), key + " duplicates " + looks.get(grade));
        looks.set(grade, key);
        // Compare the colours of the same scene across circuits, independently
        // of exposure and road lift. Numeric uniqueness still needs image review.
        const signature = [tod, wx, LT.shadowHue, LT.hiHue, LT.tint, LT.saturation, LT.fogTint].join("|");
        assert.ok(!byCondition.has(signature), key + " shares a palette with " + byCondition.get(signature));
        byCondition.set(signature, key);
        if (wx === "rain") {
          assert.ok(LT.rainWind > 0, key + " rain must follow live wind");
          rain = { ...LT };
        }
        if (wx !== "storm") continue;
        const row = P[key];
        assert.notEqual(LT.tint, rain.tint, key);
        for (const id of Object.keys(row)) {
          assert.ok(["tint", "shadowHue", "saturation", "fogTint"].includes(id), key + "." + id);
          assert.equal(LT[id], row[id], key + "." + id);
        }
        for (const id of Object.keys(rain)) if (!(id in row)) assert.equal(LT[id], rain[id], key + "." + id);
      }
    }
  }
});

test("twilight separates fog, broken cloud and overcast without saturating the deck", () => {
  const p = presets();
  for (const time of ["dawn", "dusk"]) {
    const shapes = new Set();
    for (const track of circuits) {
      const key = track + "|" + time + "|";
      const sheet = p[key + "overcast"], fog = p[key + "fog"], wet = p[key + "wet"];
      const wetCloud = (time === "dawn" ? 0.88 : 0.90) + (wet.cloudCover ?? p["*|" + time + "|wet"].cloudCover);
      const cover = 0.90 + sheet.cloudCover;
      assert.ok(wetCloud < 0.8 && cover >= 0.9 && cover < 1, key);
      assert.ok(fog.cloudDef < sheet.cloudDef && sheet.cloudDef < wet.cloudDef, key);
      assert.equal(fog.skyColorSat, fog.fogColorSat, key);
      assert.ok(wet.mistHeight < sheet.mistHeight && sheet.mistHeight < fog.mistHeight, key);
      shapes.add([sheet.cloudCover, fog.mistHeight, wet.cloudDef, sheet.skyColorSat].join("/"));
    }
    assert.equal(shapes.size, circuits.length);
  }
});

test("wet nights reveal the sky and hold mist below the overcast deck across the calendar", () => {
  const p = presets();
  const decks = new Set();
  for (const track of circuits) {
    const wet = p[track + "|night|wet"], sheet = p[track + "|night|overcast"];
    const cover = 0.22 + 0.50 + sheet.cloudCover;
    assert.ok(cover < 1 && cover > 0.85, track);
    assert.ok(0.22 + 0.32 + wet.cloudCover < 0.55, track);
    assert.ok(wet.mistHeight < sheet.mistHeight && wet.cloudDef > sheet.cloudDef, track);
    assert.notEqual(wet.hiHue, sheet.hiHue, track);
    decks.add([sheet.cloudCover, sheet.cloudDef, wet.skyColorSat].join("/"));
  }
  assert.equal(decks.size, circuits.length);
  const { LT } = resolveLive("sepang", "night", "wet", {
    saved: { "sepang|night|wet": { cloudCover: 0, lampFogHaze: 0, ssrWetMul: 0 } },
  });
  assert.deepEqual([LT.cloudCover, LT.lampFogHaze, LT.ssrWetMul], [0, 0, 0]);
});

test("night storms retain the circuit skyline and the local rain character", () => {
  const vegas = resolveLive("vegas", "night", "storm").LT;
  const spa = resolveLive("spa", "night", "storm").LT;
  // The sky shader raises the horizon term to a power. A smaller exponent
  // spreads the city glow higher up the sky.
  assert.ok(vegas.cityGlowReach < 1 && spa.cityGlowReach > 1);
  assert.ok(vegas.skyColorSat > spa.skyColorSat);
  assert.ok(vegas.rainStreak < 1 && spa.rainStreak > 1);
  const baku = resolveLive("baku", "day", "overcast").LT;
  const jeddah = resolveLive("jeddah", "day", "overcast").LT;
  assert.ok(baku.cloudDef < jeddah.cloudDef);
});

test("Bahrain lifts the shadowed T1 approach while keeping the shared night pools", () => {
  for (const wx of ["dry", "overcast", "fog"]) {
    const { LT } = resolveLive("bahrain", "night", wx);
    assert.ok(LT.shadows > 0 && LT.blacks > 0 && LT.toe < 0, wx);
    assert.equal(LT.lampBehindBias, 2.5);
    assert.equal(LT.lampRadiusMul, 0.8);
    assert.equal(LT.poolEnergy, 0.6);
  }
});

test("twilight storms keep the rain trails and separate cool morning fronts from evening fronts", () => {
  const P = presets();
  for (const track of circuits) {
    const am = P[track + "|dawn|rain"], pm = P[track + "|dusk|rain"];
    assert.ok(am.rainStreak < pm.rainStreak && am.rainOpacity > pm.rainOpacity, track);
    assert.ok(am.cloudDef < pm.cloudDef, track);
    const morning = P[track + "|dawn|storm"], evening = P[track + "|dusk|storm"];
    assert.ok(evening.fogTint > morning.fogTint + 0.5 && evening.shadowHue > morning.shadowHue, track);
    for (const row of [morning, evening]) assert.ok(Math.abs(row.fogTint) < 2.5, track);
  }
});
