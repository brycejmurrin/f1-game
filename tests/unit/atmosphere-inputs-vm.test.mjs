// #7927 row 22 — one VM apply + tick per weather. The frame the weather
// branches write is pinned here so the inputs(G) snapshot cannot move it.
// Run: node --test tests/unit/atmosphere-inputs-vm.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

import { ROOT } from "../helpers/root.mjs";
import { fakeG } from "../helpers/fake-g.mjs";
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const WEATHERS = ["dry", "wet", "rain", "storm", "fog", "overcast"];
const TODS = ["day", "default", "night", "dawn", "dusk"];

/** @param {{ flood?: boolean, gfx?: object, files?: string[], stubs?: object }} [opts]
 *  files: extra real scripts loaded ahead of atmosphere.js; stubs: extra or replacement globals. */
function boot({ flood = false, gfx = null, files = [], stubs = {} } = {}) {
  const sandbox = {
    console,
    Assets: { env: () => null },
    LampBake: { prebake: () => null, budget: () => 0, forTrack: () => null },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    window: {}, document: { getElementById: () => null },
    ...stubs,
  };
  vm.createContext(sandbox);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/lighting/knobs.js", "js/lighting/presets.js", ...files, "js/lighting/atmosphere.js"])
    vm.runInContext(read(f), sandbox, { filename: absSrc(f) });
  vm.runInContext("LightTune = { LT: LightKnobs.LT, TUNE_DEFS: LightKnobs.TUNE_DEFS, buildTrackLights: () => [] };", sandbox);
  vm.runInContext(read("js/lighting/profiles.js"), sandbox, { filename: absSrc("js/lighting/profiles.js") });
  const G = fakeG({
    // slots the module writes later: declared on GameCtx, so the closed fake takes them
    camEye: [0, 2, 0], camTgt: [0, 2, 10], weatherArc: null,
    _cloudBase: undefined, _lastFloodEmit: undefined, _ltBase: undefined, _ltFlash: undefined, _ltNextT: undefined,
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    store: { get: (_k, d) => d, set() {} },
    satAdjust: (c) => c, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} },
    isFloodActiveSession: () => flood, _nightAmbientBand() {},
    applyLightTune: (f, o) => ltStore.apply(f, o),
    frame: { ambientSky: [0.3, 0.3, 0.3], ambientGround: [0.1, 0.1, 0.1], sunDir: [0, 1, 0], sunColor: [1, 1, 1], fogColor: [0.5, 0.5, 0.5] },
    frameSky: { zenith: [0.1, 0.2, 0.5], horizon: [0.6, 0.7, 0.8], sunDir: [0, 1, 0], sunColor: [1, 1, 1] },
    gfx, state: "menu", raceTimeOfDay: "day", raceWeather: "dry",
    track: { def: { id: "spa", night: false, palette: { sunDir: [0.4, 0.7, 0.3], sunColor: [1, 0.95, 0.9], sun: [1, 0.95, 0.9],
      ambientSky: [0.26, 0.33, 0.50], ambientGround: [0.24, 0.19, 0.12], zenith: [0.1, 0.3, 0.8], horizon: [0.7, 0.8, 0.9],
      fog: [0.66, 0.74, 0.88], fogDensity: 0.0012, cloud: 0.4 } } },
  });
  const ltStore = vm.runInContext("LightStore", sandbox).create(G);
  const atmo = vm.runInContext("Atmosphere", sandbox).create(G);
  return { G, atmo, sandbox };
}

const host = (v) => JSON.parse(JSON.stringify(v));
function shot(G) {
  const f = G.frame, s = G.frameSky;
  return host({
    sun: f.sunColor, fog: f.fogColor, fogD: f.fogDensity, exp: f.exposure,
    mist: f.groundMist, amb: f.ambientSky, gnd: f.ambientGround,
    cloud: s.cloud, zenith: s.zenith, horizon: s.horizon,
    moon: s.moon, stars: s.stars, glow: s.cityGlow, base: G._cloudBase,
  });
}

const PIN = {
  "day|dry": {
    "sun": [
      1.13,
      0.9075,
      0.822
    ],
    "fog": [
      0.694,
      0.76125,
      0.88
    ],
    "fogD": 0.0008190000000000001,
    "exp": 0.9219999999999999,
    "mist": 0,
    "amb": [
      0.324352,
      0.406368,
      0.6426864000000001
    ],
    "gnd": [
      0.21504,
      0.186048,
      0.139968
    ],
    "cloud": 0.607,
    "zenith": [
      0.21400000000000002,
      0.39049999999999996,
      0.773
    ],
    "horizon": [
      0.7135,
      0.791,
      0.9
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.7969999999999999
  },
  "day|wet": {
    "sun": [
      0.7684,
      0.6171,
      0.55896
    ],
    "fog": [
      0.6255999999999999,
      0.6525,
      0.712
    ],
    "fogD": 0.00182,
    "exp": 1,
    "mist": 0.156,
    "amb": [
      0.38372,
      0.43990000000000007,
      0.58406
    ],
    "gnd": [
      0.2544,
      0.20140000000000002,
      0.1272
    ],
    "cloud": 1,
    "zenith": [
      0.38968,
      0.49105999999999994,
      0.70916
    ],
    "horizon": [
      0.72622,
      0.7617200000000001,
      0.8232
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.96
  },
  "day|rain": {
    "sun": [
      0.565,
      0.45375,
      0.411
    ],
    "fog": [
      0.6268432384,
      0.6544766399999999,
      0.7150535680000001
    ],
    "fogD": 0.00182,
    "exp": 1.03,
    "mist": 0.23399999999999999,
    "amb": [
      0.39096000000000003,
      0.44820000000000004,
      0.59508
    ],
    "gnd": [
      0.2592,
      0.20520000000000002,
      0.1296
    ],
    "cloud": 0.96,
    "zenith": [
      0.47751999999999994,
      0.5413399999999999,
      0.6772400000000001
    ],
    "horizon": [
      0.73258,
      0.74708,
      0.7847999999999999
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.96
  },
  "day|storm": {
    "sun": [
      0.2825,
      0.226875,
      0.2055
    ],
    "fog": [
      0.539085185024,
      0.5628499104,
      0.6149460684800001
    ],
    "fogD": 0.004732,
    "exp": 1.03,
    "mist": 0.39,
    "amb": [
      0.31276800000000005,
      0.35856000000000005,
      0.47606400000000004
    ],
    "gnd": [
      0.20736,
      0.16416000000000003,
      0.10368
    ],
    "cloud": 0.98,
    "zenith": [
      0.4610287999999999,
      0.4943795999999999,
      0.5641256
    ],
    "horizon": [
      0.6336652,
      0.6340952,
      0.6529119999999999
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.98
  },
  "day|fog": {
    "sun": [
      0.6779999999999999,
      0.5445,
      0.49319999999999997
    ],
    "fog": [
      0.74,
      0.76,
      0.78
    ],
    "fogD": 0.002785515320334262,
    "exp": 1.08,
    "mist": 0.9,
    "amb": [
      0.3801,
      0.4357500000000001,
      0.5785500000000001
    ],
    "gnd": [
      0.252,
      0.1995,
      0.126
    ],
    "cloud": 0.85,
    "zenith": [
      0.5250999999999999,
      0.5685749999999999,
      0.65995
    ],
    "horizon": [
      0.74,
      0.76,
      0.78
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.7969999999999999
  },
  "day|overcast": {
    "sun": [
      0.7909999999999999,
      0.63525,
      0.5753999999999999
    ],
    "fog": [
      0.72972125,
      0.7424649999999999,
      0.7814
    ],
    "fogD": 0.003094,
    "exp": 1,
    "mist": 0.44200000000000006,
    "amb": [
      0.38372,
      0.43990000000000007,
      0.58406
    ],
    "gnd": [
      0.2544,
      0.20140000000000002,
      0.1272
    ],
    "cloud": 1,
    "zenith": [
      0.5250999999999999,
      0.5685749999999999,
      0.65995
    ],
    "horizon": [
      0.736025,
      0.73915,
      0.764
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.9
  },
  "default|dry": {
    "sun": [
      1,
      0.95,
      0.9
    ],
    "fog": [
      0.66,
      0.74,
      0.88
    ],
    "fogD": 0.0006776999999999999,
    "exp": 1.08,
    "mist": 0,
    "amb": [
      0.23296,
      0.323136,
      0.5832
    ],
    "gnd": [
      0.21504,
      0.186048,
      0.139968
    ],
    "cloud": 0.38000000000000006,
    "zenith": [
      0.1,
      0.3,
      0.8
    ],
    "horizon": [
      0.7,
      0.8,
      0.9
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.5700000000000001
  },
  "default|wet": {
    "sun": [
      0.68,
      0.646,
      0.6120000000000001
    ],
    "fog": [
      0.612,
      0.644,
      0.712
    ],
    "fogD": 0.0015059999999999997,
    "exp": 1.08,
    "mist": 0.156,
    "amb": [
      0.2756,
      0.34980000000000006,
      0.53
    ],
    "gnd": [
      0.2544,
      0.20140000000000002,
      0.1272
    ],
    "cloud": 1,
    "zenith": [
      0.3304,
      0.44399999999999995,
      0.7232000000000001
    ],
    "horizon": [
      0.7192,
      0.7664,
      0.8232
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.8900000000000001
  },
  "default|rain": {
    "sun": [
      0.5,
      0.475,
      0.45
    ],
    "fog": [
      0.612872448,
      0.645744896,
      0.7150535680000001
    ],
    "fogD": 0.0015059999999999997,
    "exp": 1.08,
    "mist": 0.23399999999999999,
    "amb": [
      0.28080000000000005,
      0.35640000000000005,
      0.54
    ],
    "gnd": [
      0.2592,
      0.20520000000000002,
      0.1296
    ],
    "cloud": 0.96,
    "zenith": [
      0.4456,
      0.516,
      0.6848000000000001
    ],
    "horizon": [
      0.7288,
      0.7496,
      0.7847999999999999
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.96
  },
  "default|storm": {
    "sun": [
      0.25,
      0.2375,
      0.225
    ],
    "fog": [
      0.52707030528,
      0.55534061056,
      0.6149460684800001
    ],
    "fogD": 0.003915599999999999,
    "exp": 1.08,
    "mist": 0.39,
    "amb": [
      0.22464000000000006,
      0.28512000000000004,
      0.43200000000000005
    ],
    "gnd": [
      0.20736,
      0.16416000000000003,
      0.10368
    ],
    "cloud": 0.98,
    "zenith": [
      0.449264,
      0.48504,
      0.566912
    ],
    "horizon": [
      0.632272,
      0.6350239999999999,
      0.6529119999999999
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.98
  },
  "default|fog": {
    "sun": [
      0.6,
      0.57,
      0.54
    ],
    "fog": [
      0.74,
      0.76,
      0.78
    ],
    "fogD": 0.002785515320334262,
    "exp": 1.08,
    "mist": 0.9,
    "amb": [
      0.273,
      0.34650000000000003,
      0.525
    ],
    "gnd": [
      0.252,
      0.1995,
      0.126
    ],
    "cloud": 0.85,
    "zenith": [
      0.508,
      0.5549999999999999,
      0.664
    ],
    "horizon": [
      0.74,
      0.76,
      0.78
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.5700000000000001
  },
  "default|overcast": {
    "sun": [
      0.7,
      0.6649999999999999,
      0.63
    ],
    "fog": [
      0.728,
      0.7315,
      0.761
    ],
    "fogD": 0.0025601999999999995,
    "exp": 1.08,
    "mist": 0.44200000000000006,
    "amb": [
      0.2756,
      0.34980000000000006,
      0.53
    ],
    "gnd": [
      0.2544,
      0.20140000000000002,
      0.1272
    ],
    "cloud": 1,
    "zenith": [
      0.508,
      0.5549999999999999,
      0.664
    ],
    "horizon": [
      0.74,
      0.73,
      0.74
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.9
  },
  "night|dry": {
    "sun": [
      0.12,
      0.14,
      0.22
    ],
    "fog": [
      0.015,
      0.017,
      0.035
    ],
    "fogD": 0.0018000000000000002,
    "exp": 0.9,
    "mist": 0.20800000000000002,
    "amb": [
      0.0034,
      0.0046,
      0.011
    ],
    "gnd": [
      0.0012,
      0.0015,
      0.0045
    ],
    "cloud": 0.22,
    "zenith": [
      0.01,
      0.02,
      0.05
    ],
    "horizon": [
      0.04,
      0.03,
      0.06
    ],
    "moon": 0.85,
    "stars": 1,
    "glow": [
      0.00999504,
      0.009659628,
      0.009003720000000002
    ],
    "base": 0.22
  },
  "night|wet": {
    "sun": [
      0.0816,
      0.09520000000000002,
      0.1496
    ],
    "fog": [
      0.015,
      0.017,
      0.035
    ],
    "fogD": 0.004,
    "exp": 0.9,
    "mist": 0.20800000000000002,
    "amb": [
      0.003604,
      0.004876,
      0.01166
    ],
    "gnd": [
      0.001272,
      0.00159,
      0.00477
    ],
    "cloud": 0.48200000000000004,
    "zenith": [
      0.01,
      0.02,
      0.05
    ],
    "horizon": [
      0.04,
      0.03,
      0.06
    ],
    "moon": 0.85,
    "stars": 1,
    "glow": [
      0.015992064,
      0.0154554048,
      0.014405952
    ],
    "base": 0.54
  },
  "night|rain": {
    "sun": [
      0.06,
      0.07,
      0.11
    ],
    "fog": [
      0.028395456,
      0.0298314368,
      0.063905984
    ],
    "fogD": 0.004,
    "exp": 0.9,
    "mist": 0.23399999999999999,
    "amb": [
      0.003672,
      0.004968,
      0.01188
    ],
    "gnd": [
      0.001296,
      0.0016200000000000001,
      0.00486
    ],
    "cloud": 0.74,
    "zenith": [
      0.01,
      0.02,
      0.05
    ],
    "horizon": [
      0.04,
      0.03,
      0.06
    ],
    "moon": 0.85,
    "stars": 1,
    "glow": [
      0.0200256,
      0.01770192,
      0.014980799999999999
    ],
    "base": 0.74
  },
  "night|storm": {
    "sun": [
      0.033,
      0.038500000000000006,
      0.060500000000000005
    ],
    "fog": [
      0.02214845568,
      0.023268520704,
      0.04984666752
    ],
    "fogD": 0.0088,
    "exp": 0.774,
    "mist": 0.39,
    "amb": [
      0.0030110399999999996,
      0.00407376,
      0.0097416
    ],
    "gnd": [
      0.0010368,
      0.0012960000000000003,
      0.003888
    ],
    "cloud": 0.84,
    "zenith": [
      0.006999999999999999,
      0.013999999999999999,
      0.034999999999999996
    ],
    "horizon": [
      0.031200000000000002,
      0.0234,
      0.0468
    ],
    "moon": 0.85,
    "stars": 1,
    "glow": [
      0.0200256,
      0.01770192,
      0.014980799999999999
    ],
    "base": 0.84
  },
  "night|fog": {
    "sun": [
      0.072,
      0.084,
      0.132
    ],
    "fog": [
      0.09,
      0.1,
      0.13
    ],
    "fogD": 0.002765167148163434,
    "exp": 0.95,
    "mist": 0.7,
    "amb": [
      0.00357,
      0.00483,
      0.01155
    ],
    "gnd": [
      0.0012599999999999998,
      0.001575,
      0.004725
    ],
    "cloud": 0.57,
    "zenith": [
      0.01,
      0.02,
      0.05
    ],
    "horizon": [
      0.04,
      0.03,
      0.06
    ],
    "moon": 0.85,
    "stars": 1,
    "glow": [
      0.0200256,
      0.01770192,
      0.014980799999999999
    ],
    "base": 0.22
  },
  "night|overcast": {
    "sun": [
      0.08399999999999999,
      0.098,
      0.154
    ],
    "fog": [
      0.015,
      0.017,
      0.035
    ],
    "fogD": 0.0068,
    "exp": 0.9,
    "mist": 0.44200000000000006,
    "amb": [
      0.003604,
      0.004876,
      0.01166
    ],
    "gnd": [
      0.001272,
      0.00159,
      0.00477
    ],
    "cloud": 0.972,
    "zenith": [
      0.01,
      0.02,
      0.05
    ],
    "horizon": [
      0.04,
      0.03,
      0.06
    ],
    "moon": 0.23800000000000002,
    "stars": 1,
    "glow": [
      0.0200256,
      0.01770192,
      0.014980799999999999
    ],
    "base": 0.72
  },
  "dawn|dry": {
    "sun": [
      0.9841740000000001,
      0.8438516000000001,
      0.555864
    ],
    "fog": [
      0.5710000000000001,
      0.445,
      0.459
    ],
    "fogD": 0.0019485,
    "exp": 1.08,
    "mist": 0.52,
    "amb": [
      0.2625,
      0.3025,
      0.42550000000000004
    ],
    "gnd": [
      0.17450000000000002,
      0.14700000000000002,
      0.134
    ],
    "cloud": 0.51,
    "zenith": [
      0.14650000000000002,
      0.1965,
      0.30400000000000005
    ],
    "horizon": [
      0.659,
      0.449,
      0.502
    ],
    "moon": 0.3,
    "stars": 0,
    "glow": null,
    "base": 0.56
  },
  "dawn|wet": {
    "sun": [
      0.6501990000000001,
      0.5757866,
      0.40004400000000007
    ],
    "fog": [
      0.40198757119999995,
      0.318412791296,
      0.342175986688
    ],
    "fogD": 0.00433,
    "exp": 1.08,
    "mist": 0.52,
    "amb": [
      0.27825000000000005,
      0.32065,
      0.4510300000000001
    ],
    "gnd": [
      0.18497000000000002,
      0.15582000000000004,
      0.14204000000000003
    ],
    "cloud": 0.7200000000000001,
    "zenith": [
      0.17362,
      0.20298,
      0.2656
    ],
    "horizon": [
      0.467,
      0.35612,
      0.38536000000000004
    ],
    "moon": 0.3,
    "stars": 0,
    "glow": null,
    "base": 0.8800000000000001
  },
  "dawn|rain": {
    "sun": [
      0.40259999999999996,
      0.37444,
      0.27984
    ],
    "fog": [
      0.27203214080000004,
      0.246835409408,
      0.258092391424
    ],
    "fogD": 0.00433,
    "exp": 1.08,
    "mist": 0.52,
    "amb": [
      0.28350000000000003,
      0.3267,
      0.45954000000000006
    ],
    "gnd": [
      0.18846000000000002,
      0.15876000000000004,
      0.14472000000000002
    ],
    "cloud": 0.96,
    "zenith": [
      0.18717999999999999,
      0.20622,
      0.2464
    ],
    "horizon": [
      0.37100000000000005,
      0.30968,
      0.32704
    ],
    "moon": 0.3,
    "stars": 0,
    "glow": null,
    "base": 0.96
  },
  "dawn|storm": {
    "sun": [
      0.17714399999999997,
      0.16475359999999997,
      0.12312959999999998
    ],
    "fog": [
      0.227579051264,
      0.21778255519743997,
      0.22523305029632
    ],
    "fogD": 0.011257999999999999,
    "exp": 1.08,
    "mist": 0.52,
    "amb": [
      0.22680000000000003,
      0.26136,
      0.36763200000000007
    ],
    "gnd": [
      0.150768,
      0.12700800000000004,
      0.11577600000000002
    ],
    "cloud": 0.98,
    "zenith": [
      0.16874920000000002,
      0.17920679999999997,
      0.20089599999999996
    ],
    "horizon": [
      0.26402,
      0.23969919999999997,
      0.24781759999999997
    ],
    "moon": 0.3,
    "stars": 0,
    "glow": null,
    "base": 0.98
  },
  "dawn|fog": {
    "sun": [
      0.563823,
      0.5090682000000001,
      0.364428
    ],
    "fog": [
      0.55400719,
      0.4869743338,
      0.5152250495
    ],
    "fogD": 0.00335,
    "exp": 1.08,
    "mist": 0.9,
    "amb": [
      0.275625,
      0.317625,
      0.4467750000000001
    ],
    "gnd": [
      0.18322500000000003,
      0.15435000000000001,
      0.14070000000000002
    ],
    "cloud": 0.7929999999999999,
    "zenith": [
      0.49288111149999997,
      0.44340318373,
      0.483541292075
    ],
    "horizon": [
      0.55400719,
      0.4869743338,
      0.5152250495
    ],
    "moon": 0.3,
    "stars": 0,
    "glow": null,
    "base": 0.56
  },
  "dawn|overcast": {
    "sun": [
      0.61305,
      0.57017,
      0.42611999999999994
    ],
    "fog": [
      0.3899007331328,
      0.3038280270848,
      0.32968204840959997
    ],
    "fogD": 0.005737249999999999,
    "exp": 1.08,
    "mist": 0.52,
    "amb": [
      0.27825000000000005,
      0.32065,
      0.4510300000000001
    ],
    "gnd": [
      0.18497000000000002,
      0.15582000000000004,
      0.14204000000000003
    ],
    "cloud": 0.962,
    "zenith": [
      0.14650000000000002,
      0.1965,
      0.30400000000000005
    ],
    "horizon": [
      0.659,
      0.449,
      0.502
    ],
    "moon": 0.3,
    "stars": 0,
    "glow": null,
    "base": 0.9
  },
  "dusk|dry": {
    "sun": [
      1.0014496,
      0.6456288,
      0.27391200000000004
    ],
    "fog": [
      0.512,
      0.331,
      0.21900000000000003
    ],
    "fogD": 0.0015255,
    "exp": 1.03,
    "mist": 0.28600000000000003,
    "amb": [
      0.35655600000000004,
      0.252984,
      0.298928
    ],
    "gnd": [
      0.2451,
      0.167826,
      0.09758
    ],
    "cloud": 0.585,
    "zenith": [
      0.14800000000000002,
      0.168,
      0.30550000000000005
    ],
    "horizon": [
      0.5499999999999999,
      0.35700000000000004,
      0.199
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.58
  },
  "dusk|wet": {
    "sun": [
      0.6546060800000001,
      0.44116224000000004,
      0.20285760000000003
    ],
    "fog": [
      0.35852923754905597,
      0.281979925377024,
      0.22335336884224
    ],
    "fogD": 0.00339,
    "exp": 1.03,
    "mist": 0.28600000000000003,
    "amb": [
      0.3756054880000001,
      0.26837843200000006,
      0.32005894400000007
    ],
    "gnd": [
      0.25819480000000006,
      0.17803844800000002,
      0.10447784000000002
    ],
    "cloud": 0.722,
    "zenith": [
      0.1744,
      0.18816,
      0.26638
    ],
    "horizon": [
      0.41031999999999996,
      0.30828,
      0.2278
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.8999999999999999
  },
  "dusk|rain": {
    "sun": [
      0.46678040000000004,
      0.32556120000000005,
      0.158313
    ],
    "fog": [
      0.259491301888,
      0.236250481152,
      0.22323116032
    ],
    "fogD": 0.00339,
    "exp": 1.03,
    "mist": 0.28600000000000003,
    "amb": [
      0.3731400000000001,
      0.27432,
      0.3391200000000001
    ],
    "gnd": [
      0.25650000000000006,
      0.18198000000000003,
      0.11070000000000002
    ],
    "cloud": 0.96,
    "zenith": [
      0.1876,
      0.19824,
      0.24681999999999998
    ],
    "horizon": [
      0.34048,
      0.28392,
      0.2422
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.96
  },
  "dusk|storm": {
    "sun": [
      0.23339020000000002,
      0.16278060000000003,
      0.0791565
    ],
    "fog": [
      0.22304799862784,
      0.21395818049536,
      0.21263755535360002
    ],
    "fogD": 0.008813999999999999,
    "exp": 1.03,
    "mist": 0.39,
    "amb": [
      0.29851200000000006,
      0.219456,
      0.2712960000000001
    ],
    "gnd": [
      0.20520000000000005,
      0.14558400000000002,
      0.08856000000000003
    ],
    "cloud": 0.98,
    "zenith": [
      0.168904,
      0.1762656,
      0.20105079999999997
    ],
    "horizon": [
      0.25277120000000003,
      0.23020480000000001,
      0.21654800000000002
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.98
  },
  "dusk|fog": {
    "sun": [
      0.5581967999999999,
      0.3908304,
      0.19119599999999998
    ],
    "fog": [
      0.44380572999999995,
      0.3812818446,
      0.3335210165
    ],
    "fogD": 0.002887931034482759,
    "exp": 1.03,
    "mist": 0.9,
    "amb": [
      0.36277500000000007,
      0.2667,
      0.32970000000000005
    ],
    "gnd": [
      0.24937500000000004,
      0.17692500000000003,
      0.10762500000000001
    ],
    "cloud": 0.7929999999999999,
    "zenith": [
      0.3994348705,
      0.34928956791,
      0.329317864025
    ],
    "horizon": [
      0.44380572999999995,
      0.3812818446,
      0.3335210165
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.58
  },
  "dusk|overcast": {
    "sun": [
      0.6444407199999999,
      0.45651815999999995,
      0.2273334
    ],
    "fog": [
      0.3433094499999999,
      0.2652699,
      0.20555215
    ],
    "fogD": 0.00493245,
    "exp": 1.03,
    "mist": 0.44200000000000006,
    "amb": [
      0.36623000000000006,
      0.26924000000000003,
      0.3328400000000001
    ],
    "gnd": [
      0.25175000000000003,
      0.17861000000000002,
      0.10865000000000001
    ],
    "cloud": 0.975,
    "zenith": [
      0.14800000000000002,
      0.168,
      0.30550000000000005
    ],
    "horizon": [
      0.5499999999999999,
      0.35700000000000004,
      0.199
    ],
    "moon": 0,
    "stars": 0,
    "glow": null,
    "base": 0.9
  }
};

test("low sun haze meets the final wet and overcast deck, including storm darkening", () => {
  const { G, atmo } = boot();
  for (const time of ["dawn", "dusk"]) for (const wx of ["wet", "rain", "storm", "overcast"]) {
    G.raceTimeOfDay = time;
    G.raceWeather = wx;
    atmo.applyRaceSettings();
    const { horizon, cloud, sunDir } = G.frameSky;
    // The fixture leaves saturation unchanged and uses a low sun.
    assert.ok(sunDir[1] * 1.4 < 0.35);
    const t = Math.min(1, Math.max(0, 2 * cloud - 1));
    const sheet = 0.6 * t * t * (3 - 2 * t);
    for (const [i, grey] of [0.58, 0.58, 0.60].entries()) {
      const expected = (1 - sheet) * horizon[i] + sheet * grey * 0.35;
      assert.ok(Math.abs(G.frame.fogColor[i] - expected) < 1e-12, time + " " + wx);
    }
  }
});

test("clearing skies and stratus crossfade and release their weights on a weather change", () => {
  const { G, atmo } = boot();
  G.raceTimeOfDay = "night";
  G.raceWeather = "wet";
  atmo.applyRaceSettings();
  const weights = () => [G.frameSky.dampAir, G.frameSky.stratus];
  assert.deepEqual(weights(), [1, 0]);
  G.raceWeather = "overcast";
  atmo.applyRaceSettings(2);
  assert.deepEqual(weights(), [1, 0]);
  atmo.tick(1);
  assert.deepEqual(weights(), [0.5, 0.5]);
  atmo.tick(1);
  assert.deepEqual(weights(), [0, 1]);
  for (const wx of ["dry", "rain", "storm", "fog"]) {
    G.raceWeather = wx;
    atmo.applyRaceSettings();
    assert.deepEqual(weights(), [0, 0], wx);
  }
});

test("VM apply + tick snapshot per weather is unchanged", () => {
  const got = {};
  for (const tod of TODS) {
    for (const weather of WEATHERS) {
      const { G, atmo } = boot();
      G.raceTimeOfDay = tod;
      G.raceWeather = weather;
      atmo.applyRaceSettings();
      atmo.tick(1 / 60);
      got[tod + "|" + weather] = shot(G);
    }
  }
  assert.deepEqual(got, PIN);
});

test("a settings apply asks for one frame that builds the switch-on's lamp table, on a flood-lit session only (#14720)", () => {
  for (const flood of [true, false]) {
    const { G, atmo } = boot({ flood });
    atmo.applyRaceSettings();
    assert.equal(G.frame.lampPrime, flood);
  }
});

test("a lamp bake blocks only before the race: the countdown and the race slice it over frames (#15405)", () => {
  for (const [state, sync] of [["menu", true], ["count", false], ["race", false]]) {
    const calls = [];
    const { G, atmo, sandbox } = boot({
      flood: true, gfx: { hasLampBake: true },
      stubs: { LampBake: { prebake: () => null, budget: () => 7, forTrack: (...a) => { calls.push(a); }, release() {} } },
    });
    G.state = state;
    vm.runInContext("LightKnobs.LT.lampBake = 1", sandbox);
    atmo.applyRaceSettings();
    assert.equal(calls.length, 1, `${state}: one bake`);
    assert.equal(calls[0][0], G.track);
    assert.equal(calls[0][4], sync, `${state}: the sync argument`);
  }
});

test("a snow race gets the snow sky from the settings pass (#15405)", () => {
  for (const [tod, scale] of [["day", () => 1], ["dusk", (S) => S.DUSK], ["night", (S) => S.NIGHT]]) {
    const { G, atmo, sandbox } = boot({ files: ["js/fx/snow.js"] });
    G.raceTimeOfDay = tod;
    G.raceWeather = "snow";
    atmo.applyRaceSettings();
    const S = host(vm.runInContext("Snow.K.SKY", sandbox)), k = scale(S);
    const { zenith, horizon, cloud } = host(G.frameSky);
    assert.deepEqual({ zenith, horizon, cloud },
      { zenith: S.zenith.map((v) => v * k), horizon: S.horizon.map((v) => v * k), cloud: S.CLOUD }, tod);
  }
});

test("a storm race sets the storm's heavier rain, and plain rain after it sets it back (#15405)", () => {
  const seen = [];
  const { G, atmo, sandbox } = boot({ files: ["js/race/storm.js"], stubs: { Particles: { rainIntensity: (k) => { seen.push(k); } } } });
  const Storm = vm.runInContext("Storm", sandbox);
  assert.notDeepEqual(host(Storm.rainK("storm")), host(Storm.rainK("rain")));
  for (const w of ["storm", "rain"]) {
    seen.length = 0;
    G.raceWeather = w;
    atmo.applyRaceSettings();
    assert.equal(seen.length, 1, w);
    assert.equal(seen[0], Storm.rainK(w), w);
  }
});

// See docs/notes/circuit-atmosphere.md for the paired corner checks that complement this model.
// A black, unlit road gets only roadFill (tsl-pbr), at minimum sheen even
// during a shower. Probe the low end of hdrGradeT before the display curve.
// This checks the available signal, not the contrast of a rendered corner.
function gradedFill(s, exposure, lt, paint) {
  const base = s.roadFill * 0.84 * (paint ? 1.4 : 0.8) * exposure * lt.exposureMul;
  const channel = k => {
    const lift = lt["lift" + k];
    return lift + (lt["gain" + k] - lift) * (base * s["tint" + k]) ** (1 / lt["gamma" + k]);
  };
  const y = 0.2126 * channel("R") + 0.7152 * channel("G") + 0.0722 * channel("B");
  const ramp = (a, b) => {
    const t = Math.min(1, Math.max(0, (Math.log2(y / 0.18) - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const black = lt.blacks * (1 - ramp(-4, -0.75));
  const shadow = lt.shadows * ramp(-4, -1.5) * (1 - ramp(-1, 0.75));
  const stops = 3 * black + 2 * shadow + lt.midtones * ramp(-2.5, -0.5);
  const lifted = y * 2 ** stops + 0.05 * black + 0.025 * shadow;
  return 0.18 * (Math.max(0, lifted) / 0.18) ** (2 ** lt.toe);
}

test("all 24 conditions retain distinct regional air, stable wind and graded road fill across camera positions", () => {
  const { G, atmo, sandbox } = boot({ files: ["js/render/three/tlx-util.js"] });
  const lt = vm.runInContext("LightKnobs.LT", sandbox);
  const seen = new Set(), regions = new Set(), palettes = new Set();
  // The same synthetic lap isolates each circuit's climate from its geometry.
  const lap = { n: 4, total: 4000, px: [0, 1000, 1000, 0], pz: [0, 0, 1000, 1000], py: [15, -10, 40, 15] };
  for (const file of fs.readdirSync(path.join(ROOT, "js/circuits")).filter(f => f.endsWith(".js"))) {
    G.track = { ...G.track, ...lap, def: { ...G.track.def, id: file.slice(0, -3) } };
    const style = atmo.weatherStyle();
    const signature = () => [style.windX, style.windZ, style.offsetX, style.offsetZ, style.form].join("/");
    const key = signature(), air = new Set();
    assert.ok(!seen.has(key), file);
    seen.add(key);
    for (const tod of TODS.filter(t => t !== "default")) for (const weather of WEATHERS) {
      G.raceTimeOfDay = tod;
      G.raceWeather = weather;
      atmo.applyRaceSettings();
      assert.equal(atmo.weatherStyle(), style);
      assert.equal(signature(), key);
      assert.ok(style.dust >= 0 && style.dust <= 1 && style.humidity >= 0 && style.humidity <= 1);
      assert.ok(style.stretch >= 0.55 && style.stretch <= 2.2 && style.tower >= 0 && style.tower <= 1);
      assert.ok([style.tintR, style.tintG, style.tintB].every(n => n >= 0.6 && n <= 1.4));
      assert.equal(style.night, +(tod === "night"));
      assert.equal(style.roadFill > 0, tod !== "day");
      for (const lobe of ["high", "low", "earth"]) {
        const channels = ["R", "G", "B"].map(c => style[lobe + c]);
        assert.ok(channels.every(c => c >= 0.5 && c <= 1.5));
        const [r, g, b] = channels;
        assert.ok(Math.abs(r * 0.2126 + g * 0.7152 + b * 0.0722 - 1) < 1e-12);
      }
      if (weather === "dry" && tod === "day") palettes.add([style.highR, style.lowG, style.earthB].join("/"));
      air.add([style.stretch, style.tower, style.dust, style.humidity, style.tintR, style.tintG, style.tintB].join("/"));
      assert.ok(Object.values(style).every(Number.isFinite));
      assert.ok(style.side >= 0 && style.side <= 0.6);
      if (tod === "night") assert.equal(style.side, 0);
      assert.equal(style.front > 0, weather === "storm");
      assert.equal(style.curtain > 0, weather === "rain" || weather === "storm");
      if (tod === "night") assert.equal(style.shaft, 0);
      const label = [file, tod, weather].join("/");
      const [grid, low, high, far] = lap.py.map((y, i) => {
        G.camEye = [lap.px[i], y + 2, lap.pz[i]];
        const s = atmo.weatherStyle();
        assert.equal(signature(), key, label);
        if (tod === "day") assert.equal(s.roadFill, 0, label);
        else {
          const road = gradedFill(s, G.frame.exposure, lt, false);
          const paint = gradedFill(s, G.frame.exposure, lt, true);
          assert.ok(road > 0.003 && road < paint && paint < 0.18, `${label} camera ${i} road ${road} paint ${paint}`);
        }
        return { ...s }; // the next camera reuses the live record
      });
      assert.ok(low.mist > high.mist && low.humidity > high.humidity, label);
      assert.ok(low.tintB - low.tintR > high.tintB - high.tintR, label);
      assert.ok(grid.glow > far.glow || grid.glow === 1, label);
      const palette = [grid.glow, far.glow, high.mist, low.tintB, high.tintR, far.dust].map(v => v.toFixed(2));
      const region = [tod, weather, ...palette].join("/");
      assert.ok(!regions.has(region), label + " duplicates " + region);
      regions.add(region);
    }
    assert.equal(air.size, 24, file);
  }
  assert.ok(seen.size >= 52);
  assert.equal(palettes.size, seen.size);
});

test("regional light follows fractional night weights during sunset", () => {
  const { G, atmo } = boot({ files: ["js/render/three/tlx-util.js"] });
  atmo.applyRaceSettings();
  for (const stars of [0, 0.25, 0.5, 0.75, 1]) {
    G.frameSky.stars = stars;
    assert.equal(atmo.weatherStyle().night, stars);
  }
});

test("storm fronts crossfade and the onboard meter ignores a flash and resets on a cut", () => {
  const { G, atmo } = boot({ files: ["js/render/three/tlx-util.js"] });
  G.raceWeather = "rain";
  atmo.applyRaceSettings();
  G.raceWeather = "storm";
  atmo.applyRaceSettings(2);
  assert.equal(atmo.weatherStyle().front, 0);
  atmo.tick(1);
  const half = atmo.weatherStyle().front;
  assert.ok(half > 0);
  atmo.tick(1);
  assert.equal(atmo.weatherStyle().front, half * 2);
  const gain = atmo.eyeGain(0.1, true, 1, true);
  assert.ok(gain > 1 && gain < 1.16);
  G._ltFlash = 1;
  assert.equal(atmo.eyeGain(0.1, true, 0, false), gain);
  assert.equal(atmo.eyeGain(0.1, false, 0, false), 1);
  G._ltFlash = 0;
  G.raceWeather = "dry";
  atmo.applyRaceSettings();
  atmo.weatherStyle();
  G.frame.sunDir = [0, 0, 1];
  assert.ok(atmo.eyeGain(0.1, true, 1, false) < 1);
});

test("a local shower follows the centreline, clears overhead and expires", () => {
  const { G, atmo } = boot({
    files: ["js/race/rain-cells.js", "js/render/three/tlx-util.js"],
    stubs: { Tracks: { sample: (_, s, out) => { out.p[0] = s; } } },
  });
  G.raceWeather = "storm";
  G.track.n = 4;
  G.track.py = [14, -3, 5, 8];
  G.track.total = 1000;
  G.weatherArc = { t: 0, cell: { c0: 0.5, v: 5, h: 0.2, total: 1000, life: 80 } };
  atmo.applyRaceSettings();
  assert.equal(atmo.weatherStyle(false).curtain, 0);
  const style = atmo.weatherStyle(true);
  assert.equal(style.mistBase, 5);
  assert.equal(style.curtainX, 1);
  assert.ok(style.curtain > 0);
  G.camEye[0] = 550;
  G.weatherArc.t = 10;
  assert.equal(atmo.weatherStyle(true).curtain, 0);
  G.weatherArc.t = 80;
  assert.equal(atmo.weatherStyle(true).curtain, 0);
});

test("sun shafts recede continuously during solo sunset", () => {
  const { G, atmo } = boot({ files: ["js/render/three/tlx-util.js"] });
  G.raceTimeOfDay = "dusk";
  atmo.applyRaceSettings();
  const start = atmo.weatherStyle().shaft;
  assert.ok(start > 0);
  for (const stars of [0.25, 0.5, 0.75, 1]) {
    G.frameSky.stars = stars;
    assert.ok(Math.abs(atmo.weatherStyle().shaft - start * (1 - stars)) < 1e-12);
  }
});

test("mineral haze, low stratus and tropical crowns ease across weather changes", () => {
  const { G, atmo } = boot({ files: ["js/render/three/tlx-util.js"] });
  G.raceTimeOfDay = "day";
  function at(id, weather, seconds = 0) {
    G.track = { ...G.track, def: { ...G.track.def, id } };
    G.raceWeather = weather;
    atmo.applyRaceSettings(seconds);
    return { ...atmo.weatherStyle() };
  }
  const gulf = at("bahrain", "dry");
  const coast = at("sepang", "dry");
  assert.ok(gulf.dust > coast.dust && gulf.stretch > coast.stretch);
  assert.ok(coast.humidity > gulf.humidity && coast.tower > gulf.tower);
  const flat = at("bahrain", "overcast");
  const start = at("bahrain", "fog", 2);
  assert.equal(start.dust, flat.dust);
  assert.equal(start.tower, flat.tower);
  atmo.tick(1);
  const mid = { ...atmo.weatherStyle() };
  atmo.tick(1);
  const fog = atmo.weatherStyle();
  assert.ok(flat.dust > mid.dust && mid.dust > fog.dust);
  assert.ok(flat.humidity < mid.humidity && mid.humidity < fog.humidity);
  assert.equal(flat.stretch, fog.stretch);
  assert.ok(flat.tower > mid.tower && mid.tower > fog.tower);
});
