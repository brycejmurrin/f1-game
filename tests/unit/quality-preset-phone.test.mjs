/* quality-preset-phone.test.mjs — phone-class GRAPHICS caps (D·IP1).
 *
 * BrowserStack 2026-10-21 (docs/perf/iphone-browserstack-2026-10-21.md): ULTRA
 * on iPhone 15 averaged 24.5 fps with no recovery; iPhone 13 idled ~25 fps on
 * the previous MEDIUM default. This file pins the phone ceiling (HIGH), the
 * disabled ULTRA row note, weak-phone LOW default, and set()/cycle skip, and
 * the LodLadder table every derived tier list must equal (#7919 m10, at the end).
 *
 * Run: node --test tests/unit/quality-preset-phone.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { seedStoreGlobal } from "../helpers/seed-store.mjs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

seedLogGlobal();
seedStoreGlobal();

function loadQuality(navigator = globalThis.navigator) {
  const qsrc = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
  return eval(qsrc + ";GfxQuality");
}

test("facade applies the phone memory cap on the first legacy/import boot", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/render/shared/glx-facade.js"), "utf8");
  const boot = (ua, high, touch = 0) => vm.runInNewContext(src + ";GLX", {
    navigator: { userAgent: ua, maxTouchPoints: touch },
    localStorage: { getItem: (key) => key === "apex26.gfxHigh" ? high : null },
  }, { filename: absSrc("js/render/shared/glx-facade.js") });
  assert.equal(boot("iPhone", "1").mobileTier, true);
  assert.equal(boot("iPhone", null).mobileTier, true);
  assert.equal(boot("Macintosh", "1", 5).mobileTier, true);
  assert.equal(boot("Macintosh", "1").mobileTier, false);
  assert.equal(boot("Macintosh", null).mobileTier, false);
});

test("capId / maxId: phones never keep ULTRA; desktop does", () => {
  const Q = loadQuality();
  assert.equal(Q.PHONE_MAX_ID, "high");
  assert.equal(Q.maxId(true), "high");
  assert.equal(Q.maxId(false), "extreme");
  assert.equal(Q.capId("extreme", false), "extreme");
  assert.equal(Q.capId("extreme", true), "high");
  assert.equal(Q.capId("ultra", true), "high");
  assert.equal(Q.capId("high", true), "high");
  assert.equal(Q.capId("medium", true), "medium");
  assert.equal(Q.capId("low", true), "low");
  assert.equal(Q.capId("ultra", false), "ultra");
  assert.equal(Q.capId("nope", true), "medium");
});

test("defaultId: weak phones LOW, capable MEDIUM, desktop HIGH, legacy phone HIGH", () => {
  const Q = loadQuality();
  GameStore.store.rawSet("apex26.gfxHigh", null);
  assert.equal(Q.defaultId(false), "high");
  assert.equal(Q.defaultId(true, { weak: false }), "medium");
  assert.equal(Q.defaultId(true, { weak: true }), "low");
  GameStore.store.rawSet("apex26.gfxHigh", "1");
  assert.equal(Q.defaultId(true, { weak: true }), "high",
    "legacy opt-in still cannot land ULTRA on a phone");
  GameStore.store.rawSet("apex26.gfxHigh", null);
});

test("a fresh WebGPU-capable iPhone uses LOW; an iPad or Android phone uses MEDIUM", () => {
  for (const [userAgent, expected] of [["Mozilla/5.0 (iPhone; CPU iPhone OS 18)", "low"], ["iPad", "medium"], ["Android", "medium"]]) {
    assert.equal(loadQuality({ userAgent, gpu: {} }).defaultId(true), expected);
  }
});

test("isWeakPhone: deviceMemory < 4 and missing navigator.gpu", () => {
  const Q = loadQuality();
  assert.equal(Q.isWeakPhone(null), false);
  assert.equal(Q.isWeakPhone({}), false, "bare object without gpu key is not weak");
  assert.equal(Q.isWeakPhone({ deviceMemory: 2 }), true);
  assert.equal(Q.isWeakPhone({ deviceMemory: 8 }), false);
  assert.equal(Q.isWeakPhone({ gpu: undefined }), true,
    "own gpu:undefined (older Safari / no WebGPU) is weak");
  assert.equal(Q.isWeakPhone({ gpu: {} }), false);
});

test("set() on a phone clamps ULTRA to HIGH and skips it in cycle()", () => {
  const Q = loadQuality();
  const disk = new Map();
  globalThis.localStorage = makeStorage(disk);
  globalThis.GLX = { isMobile: true };
  globalThis.PerfGov = { setUserTier() {} };
  GameStore.store.set("gfxPreset", null);
  GameStore.store.rawSet("apex26.gfxHigh", null);
  Q.init();
  assert.notEqual(Q.current(), "ultra");
  assert.equal(Q.set("ultra", { noReload: true }), true);
  assert.equal(Q.current(), "high", "set(ultra) on a phone lands on HIGH");
  assert.equal(GameStore.store.get("gfxPreset", null), "high");
  assert.notEqual(GameStore.store.raw("apex26.gfxHigh"), "1",
    "HIGH must not leave the desktop-memory boot bit set");

  // cycle must never visit ultra while isMobile
  const seen = new Set();
  for (let i = 0; i < 8; i++) { Q.cycle(); seen.add(Q.current()); }
  assert.equal(seen.has("ultra"), false, "cycle skips ULTRA on phones");
  assert.ok(seen.has("low") && seen.has("medium") && seen.has("high"));

  delete globalThis.GLX;
  delete globalThis.localStorage;
  delete globalThis.PerfGov;
});

test("phone ULTRA row is disabled with the NOT ON PHONES note", () => {
  const Q = loadQuality();
  assert.ok(Q.PHONE_ULTRA_NOTE.includes("NOT ON PHONES"));
  // Drive the real paint path: SettingRow.paint gets [id, label, disabled].
  const painted = [];
  globalThis.SettingRow = {
    paint(_row, _cur, values) { painted.push(values); },
    build(_id, _label, values) {
      painted.push(values);
      return { row: { title: "" } };
    },
    wire() {},
  };
  const disk = new Map();
  globalThis.localStorage = makeStorage(disk);
  globalThis.document = {
    readyState: "complete",
    getElementById: (id) => (id === "pm-gfx"
      ? { parentNode: { replaceChild(a) { this._row = a; } }, title: "", hidden: true, textContent: "" }
      : null),
    addEventListener() {},
  };
  globalThis.GLX = { isMobile: true };
  globalThis.PerfGov = { setUserTier() {} };
  GameStore.store.set("gfxPreset", "medium");
  GameStore.store.rawSet("apex26.gfxHigh", null);
  Q.init();
  assert.ok(painted.length >= 1, "SettingRow must receive the GRAPHICS values");
  const ultra = painted[painted.length - 1].find((row) => row[0] === "ultra");
  assert.ok(ultra, "ULTRA stays in the list");
  assert.equal(ultra[2], true, "ULTRA is the disabled option on phones");
  assert.ok(String(ultra[1]).includes("NOT ON PHONES"), "disabled label carries the cap note");
  const extremePhone = painted[painted.length - 1].find((row) => row[0] === "extreme");
  assert.equal(extremePhone[2], true, "EXTREME is disabled on phones too");
  assert.ok(!String(extremePhone[1]).includes(Q.EXTREME_NOTE), "a phone shows the cap note, not the desktop note");
  delete globalThis.SettingRow;
  delete globalThis.GLX;
  delete globalThis.localStorage;
  delete globalThis.document;
  delete globalThis.PerfGov;
});

// DESKTOP DETAIL SEAM: detail() is a boot-time level, feature() gates every extra, the governor's
// setShed() drops extras from the end of SHED_ORDER, and apex26.gfxx.<name> forces one off / on.
test("desktop EXTREME row says desktop / THREE.JS WebGPU only, in the phone note style", () => {
  const Q = loadQuality();
  const painted = [];
  let built = null;
  globalThis.SettingRow = {
    paint(_row, _cur, values) { painted.push(values); },
    build(_id, _label, values) { painted.push(values); built = { title: "" }; return { row: built }; },
    wire() {},
  };
  globalThis.document = {
    readyState: "complete",
    getElementById: (id) => (id === "pm-gfx"
      ? { parentNode: { replaceChild() {} }, title: "", hidden: true, textContent: "" }
      : null),
    addEventListener() {},
  };
  globalThis.GLX = { isMobile: false };
  globalThis.PerfGov = { setUserTier() {} };
  GameStore.store.set("gfxPreset", "high");
  Q.init();
  const rows = painted[painted.length - 1];
  const extreme = rows.find((row) => row[0] === "extreme");
  assert.equal(extreme[2], undefined, "EXTREME is selectable on desktop");
  assert.equal(extreme[1], "EXTREME" + Q.EXTREME_NOTE);
  assert.equal(rows.find((row) => row[0] === "ultra")[1], "ULTRA", "ULTRA's label is unchanged");
  assert.equal(built.title.includes("looks like ULTRA"), true, "the row title explains GLX / WGX equal ULTRA");
  delete globalThis.SettingRow;
  delete globalThis.GLX;
  delete globalThis.document;
  delete globalThis.PerfGov;
});

test("detail / feature: HIGH 0, ULTRA 1, EXTREME 2; phones 0; shed, cinema and the per-feature override", () => {
  const boot = (preset, mobile, raw = {}) => {
    const store = { get: (k, d) => (k === "gfxPreset" ? preset : d), raw: (k) => (k in raw ? raw[k] : null), set() {}, rawSet() {} };
    const src = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
    return vm.runInNewContext(src + ";GfxQuality", { GameStore: { store }, GLX: { isMobile: !!mobile }, Log: { info() {} } },
      { filename: absSrc("js/perf/quality-preset.js") });
  };
  const hi = boot("high"), ul = boot("ultra"), ex = boot("extreme"), ph = boot("extreme", true);
  assert.deepEqual([hi.detail(), ul.detail(), ex.detail(), ph.detail()], [0, 1, 2, 0]);
  for (const name of Object.keys(ex.FEATURES)) assert.equal(hi.feature(name), false, `${name} is off on HIGH`);
  for (const name of Object.keys(ex.FEATURES)) assert.equal(ph.feature(name), false, `${name} is off on a phone`);
  assert.equal(ul.feature("mirrorHi"), true);
  assert.equal(ul.feature("csm"), false);
  assert.equal(ex.feature("csm"), true);
  assert.equal(ex.feature("nope"), false);
  assert.equal(ex.feature("dof"), false, "CINEMA extras wait for setCinema");
  ex.setCinema(true);
  assert.equal(ex.feature("dof"), true);
  ul.setCinema(true);
  assert.equal(ul.feature("dof"), false, "CINEMA needs EXTREME");
  const last = ex.SHED_ORDER[ex.SHED_ORDER.length - 1], first = ex.SHED_ORDER[0];
  assert.equal(ex.feature(last), true);
  ex.setShed(1);
  assert.equal(ex.feature(last), false, "the last extra sheds first");
  assert.equal(ex.feature(first), true);
  ex.setShed(99);
  assert.equal(ex.shed(), ex.SHED_ORDER.length);
  assert.equal(ex.feature(first), false);
  assert.equal(ex.feature("csm"), true, "an extra outside SHED_ORDER never sheds");
  for (const name of ex.SHED_ORDER) assert.ok(ex.FEATURES[name], `${name} is a feature`);
  assert.equal(boot("high", false, { "apex26.gfxx.csm": "1" }).feature("csm"), true);
  assert.equal(boot("high", false, { "apex26.gfxDetail": "2" }).detail(), 2, "the numeric override forces the level on a desktop");
  assert.equal(boot("extreme", false, { "apex26.gfxDetail": "0" }).detail(), 0);
  assert.equal(boot("high", true, { "apex26.gfxDetail": "2" }).detail(), 0, "never on a phone");
  assert.equal(boot("ultra", false, { "apex26.gfxDetail": "9" }).detail(), 1, "an unknown value is ignored");
  const held = boot("extreme", false, { "apex26.gfxHoldExtras": "1" });
  held.setShed(99);
  for (const name of held.SHED_ORDER) assert.equal(held.feature(name), true, `${name} stays on while the extras are held`);
  assert.equal(held.feature("dof"), false, "holding the extras does not turn CINEMA on");
  assert.equal(boot("extreme", false, { "apex26.gfxx.csm": "0" }).feature("csm"), false);
});

test("desktop scene effects are independent opt-ins, including in cinema mode", () => {
  const names = ["garageProbeParallax", "rainCurtains", "rivalLiveryLod", "circuitSurfaces", "tyreWearVisual"];
  const src = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
  for (const mobile of [true, false]) {
    for (const selected of names) {
      const store = { get: (key) => key === "gfxPreset" ? "extreme" : { [selected]: true }, raw: () => null };
      const q = vm.runInNewContext(src + ";GfxQuality", { GameStore: { store }, GLX: { isMobile: mobile } });
      q.setCinema(true);
      for (const name of names) {
        const supported = !mobile || name === "garageProbeParallax";
        assert.equal(q.supportsOption(name), supported);
        assert.equal(q.feature(name), supported && name === selected);
      }
    }
  }
});

test("enabling distant team colours on High loads the palette builder on desktop", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
  const store = { get: (k, fallback) => k === "gfxFeatureOverrides" ? { rivalLiveryLod: true } : fallback, raw: () => null };
  for (const mobile of [true, false]) {
    const q = vm.runInNewContext(src + ";GfxQuality", { GameStore: { store }, GLX: { isMobile: mobile } });
    assert.equal(q.needsBundle(), !mobile);
  }
});

test("automatic desktop effects follow the saved preset and independent overrides", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
  const effects = ["adaptiveModels", "brakeLightSpill", "gravelDebris"];
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    for (const mobile of [false, true]) {
      const prefs = { gfxPreset: preset, gfxFeatureOverrides: { brakeLightSpill: false, gravelDebris: true },
        gfxPhoneFeatureOverrides: { gravelDebris: true } };
      const store = { get: (k, fallback) => prefs[k] ?? fallback };
      const q = vm.runInNewContext(src + ";GfxQuality", { GameStore: { store }, GLX: { isMobile: mobile } });
      assert.deepEqual(effects.map(k => q.feature(k)), [
        !mobile && ["high", "ultra", "extreme"].includes(preset), false, !mobile,
      ]);
      assert.ok(effects.every(k => q.supportsOption(k) === !mobile));
    }
  }
});

// ---- GfxQuality.LodLadder (#6547 step 2, #7919 m10) ----------------------------------------------------------------
// The one table of what each tier builds. The lists that used to be
// typed by hand — DETAIL, FEATURES's scenery rows, phoneEffects's scenery rows and TrackDetail.NAMES — are derived
// from it, and this test pins every one to its literal from before the table (tip 4802e27d), so the step is neutral.
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
// The pre-table literals (js/perf/quality-preset.js :35-42, :89-90; js/track/scenery/detail.js :15).
const OLD_DETAIL = { ultra: 1, extreme: 2 };
const OLD_FEATURES = {
  mirrorHi: 1, ssaoHi: 1, raysHi: 1, superSample: 1, liveryHi: 1, meshHi: 1,
  csm: 2, lampShadows: 2, traa: 2, gtao: 2, ssgi: 2, ssrHi: 2, hdrOut: 2, lightsHi: 2, skyAtmo: 2,
  matDetail: 2, packHd: 2, envAll: 2, heroCar: 2, crowd3d: 2, treesHi: 2, kerbProfile: 2, farTerrain: 2, density: 2,
  carSurf: 2, propsHi: 2, garageHi: 2, crewHi: 2, closeLayers: 2, wearMask: 2,
  dof: 3, motionBlur: 3, ss2x: 3,
};
const OLD_PHONE = ["garageProbeParallax", "anisotropy", "skyAtmo", "meshHi", "heroCar", "rivalLod", "garageHi", "crewHi",
  "crowd3d", "treesHi", "kerbProfile", "farTerrain", "density", "propsHi"];
const OLD_NAMES = ["crowd3d", "treesHi", "kerbProfile", "farTerrain", "density", "propsHi"];

function gfxQuality({ preset = "high", mobile = false, overrides = {} } = {}) {
  const store = { get: (k, d) => (k === "gfxPreset" ? preset : /FeatureOverrides$/.test(k) ? overrides : d), raw: () => null, set() {}, rawSet() {} };
  const ctx = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, GLX: mobile ? { isMobile: true } : undefined });
  vm.runInContext(read("js/perf/quality-preset.js") + "\nthis.GfxQuality = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
  return ctx.GfxQuality;
}
function trackDetail(GfxQuality) {
  const ctx = vm.createContext(GfxQuality ? { GfxQuality } : {});
  vm.runInContext(read("js/track/scenery/detail.js") + "\nthis.TrackDetail = TrackDetail;", ctx, { filename: absSrc("js/track/scenery/detail.js") });
  return ctx.TrackDetail;
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("FEATURES derived from the ladder equals today's literal", () => {
  assert.deepEqual(plain(gfxQuality().FEATURES), OLD_FEATURES);
});

test("TrackDetail.NAMES: the page (ladder) and the worker / VM copy both equal today's literal", () => {
  const Q = gfxQuality();
  assert.deepEqual([...trackDetail(Q).NAMES], OLD_NAMES, "page build: read off GfxQuality.LodLadder");
  assert.deepEqual([...trackDetail(null).NAMES], OLD_NAMES, "worker / Node VM build: no GfxQuality");
  assert.deepEqual(plain(Q.LodLadder.scenery.map((s) => s.name)), OLD_NAMES);
});

test("phoneEffects derived from the ladder equals today's set (a phone offers exactly the old rows)", () => {
  const names = new Set([...Object.keys(OLD_FEATURES), ...OLD_PHONE, "anisotropy", "rivalLod", "garageProbeParallax", "msaa"]);
  const Q = gfxQuality({ mobile: true });
  const offered = [...names].filter((n) => Q.supportsOption(n));
  assert.deepEqual(offered.sort(), [...OLD_PHONE].sort());
  // A phone opting into one scenery row turns that flag on, and only that one (option() goes through phoneEffects).
  const P = gfxQuality({ mobile: true, overrides: { treesHi: true, ssgi: true } });
  assert.equal(P.option("treesHi", false), true);
  assert.equal(P.option("ssgi", false), false, "a non-phone row stays unsupported");
});

test("DETAIL derived from the ladder's tier rows keeps every preset's level", () => {
  for (const id of ["low", "medium", "high", "ultra", "extreme"]) {
    assert.equal(gfxQuality({ preset: id }).detail(), OLD_DETAIL[id] || 0, id);
  }
  const L = gfxQuality().LodLadder;
  assert.deepEqual(plain(L.tiers.map((t) => t.id)), ["low", "medium", "high", "ultra", "extreme"]);
  assert.deepEqual(plain(L.bands), ["hero", "near", "mid", "far", "sil", "cull"], "#6547 §2.2 canonical band names");
  // reach mirrors FieldLod.init: 2 at any detail above 0 (the rivalLod default), else 1.
  for (const t of L.tiers) assert.equal(t.reach, t.detail > 0 ? 2 : 1, t.id);
  assert.ok(Object.isFrozen(L) && Object.isFrozen(L.tiers[0]) && Object.isFrozen(L.scenery[0]), "the table is frozen");
  assert.deepEqual(plain(L.nearM), [40, 45, 45], "#6547 step 3 near radii treesHi,crowd3d,propsHi");
  // #6547 step 4: FieldLod's old literals, plus the two car-draw cuts that were never on T.
  assert.deepEqual(plain(L.car), {
    wheel: 50, flaps: 80, flame: 60, decal: 120, far: 250, shadow: 50, mirror: 6, ring: 40, flare: 240,
  });
  assert.ok(Object.isFrozen(L.car), "the car section is frozen");
});

// fogVol (#7919 m7): the god-ray march. Listed, never below APEX or on a phone, and not a shed or a detail feature.
test("fogVol is an APEX key with a Graphics details row; off below APEX and on a phone", () => {
  const boot = (data, GLX, raw = {}) => {
    const store = { get: (k, d) => (k in data ? data[k] : d), raw: (k) => (k in raw ? raw[k] : null), set() {}, rawSet() {} };
    const ctx = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, GLX });
    vm.runInContext(read("js/perf/quality-preset.js") + "\nthis.Q = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
    return ctx.Q;
  };
  const on = boot({ gfxPreset: "extreme", gfxApex: true });
  assert.equal(on.APEX.fogVol, 1);
  assert.equal(on.feature("fogVol"), true);
  assert.equal(on.presetRule("fogVol"), "apex");
  assert.equal(on.presetDefault("fogVol", "apex"), true);
  assert.equal(on.FEATURES.fogVol, undefined);
  assert.equal(on.SHED_ORDER.some((name) => name === "fogVol"), false);
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    assert.equal(boot({ gfxPreset: preset }).feature("fogVol"), false, preset);
    assert.equal(on.presetDefault("fogVol", preset), false, preset);
  }
  const phone = boot({ gfxPreset: "extreme", gfxApex: true, gfxPhoneFeatureOverrides: { fogVol: true } }, { isMobile: true }, { "apex26.gfxx.fogVol": "1" });
  assert.equal(phone.feature("fogVol"), false);
  assert.equal(phone.supportsOption("fogVol"), false);
  assert.equal(phone.presetRule("fogVol"), null);
  const ui = vm.createContext({});
  vm.runInContext(read("js/ui/desktop-graphics.js") + "\nthis.D = DesktopGraphics;", ui, { filename: absSrc("js/ui/desktop-graphics.js") });
  assert.equal(ui.D.shedText(["fogVol"]), "1 effect reduced to hold frame rate: Volume fog shafts.");
});

// #10153 m3: models.js keeps a literal HI_NEAR for the worker / Node VM build (no GfxQuality); the page overrides it
// with LodLadder.nearM[2]. Pin the fallback to the ladder, as detail.js's CROWD_NEAR_M is above.
test("TrackModels.HI_NEAR: the worker / VM fallback equals LodLadder.nearM[2] and the page reads the ladder", () => {
  const models = (GfxQuality) => {
    const sandbox = { console, Math, Array, Object, Number, Float32Array, Float64Array, Uint32Array, ArrayBuffer, Map, Set };
    if (GfxQuality) sandbox.GfxQuality = GfxQuality;
    sandbox.window = sandbox;
    const ctx = vm.createContext(sandbox);
    for (const rel of ["js/core/log.js", "js/core/mat4.js", "js/track/core/geom.js", "js/track/scenery/geo-buffers.js", "js/track/scenery/models.js"]) {
      vm.runInContext(read(rel).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(rel) });
    }
    return sandbox.TrackModels;
  };
  const Q = gfxQuality();
  assert.equal(models(null).HI_NEAR, Q.LodLadder.nearM[2], "worker / Node VM build: the literal");
  assert.equal(models(Q).HI_NEAR, Q.LodLadder.nearM[2], "page build: read off GfxQuality.LodLadder");
});

// #12623 D1: GRAPHICS and RENDERER used to carry their own copy of the sentinel-disarming reload (260 vs 350 ms).
// Both now go through RendererPicker.reloadSoon: one disarm, one named delay, one reload.
test("#12623: GRAPHICS and RENDERER both disarm the sentinel and reload through RendererPicker.reloadSoon", () => {
  const arms = [], timers = [], store = new Map();
  let reloads = 0;
  const leave = [];   // #16046 L3: the leave prompt is stood down right before the reload, never when the timer is set
  const rawStore = { raw: (k) => store.get(k) ?? null, rawSet: (k, v) => store.set(k, v), rawDel: (k) => store.delete(k),
    get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) };
  const ctx = vm.createContext({
    console, Log: { info() {}, warn() {} }, GameStore: { store: rawStore },
    PlatformSession: { allowLeave: () => leave.push(reloads) },
    PerfGov: { sentinelArm: (on) => arms.push(on) },
    navigator: { userAgent: "Macintosh" },
    document: { readyState: "loading", body: { dataset: {} }, getElementById: () => null, addEventListener() {} },
    location: { reload() { reloads++; } },
    sessionStorage: { getItem: () => null, removeItem() {} },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
  });
  ctx.window = ctx;
  for (const f of ["js/perf/quality-preset.js", "js/perf/renderer-picker.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  const RP = vm.runInContext("RendererPicker", ctx), Q = vm.runInContext("GfxQuality", ctx);
  assert.equal(typeof RP.reloadSoon, "function", "RendererPicker exports the one reload helper");
  assert.equal(RP.RELOAD_DELAY_MS, 350, "one named delay for every settings reload");

  const fire = (label) => {
    assert.deepEqual(arms, [false], label + ": the crash sentinel is disarmed first");
    assert.equal(timers.length, 1, label + ": one reload timer");
    assert.equal(timers[0].ms, RP.RELOAD_DELAY_MS, label + ": the shared delay");
    assert.deepEqual(leave, [], label + ": the leave prompt still guards until the reload");
    timers[0].fn();
    assert.equal(reloads, 1, label + ": the timer reloads");
    assert.deepEqual(leave, [0], label + ": allowLeave() runs once, before the reload");
    arms.length = 0; timers.length = 0; reloads = 0; leave.length = 0;
  };

  // GRAPHICS: HIGH -> ULTRA on a desktop crosses the boot-time detail and reloads.
  // The preset file holds no reload, timer delay or sentinel call (asserted below), so this disarm and this
  // RELOAD_DELAY_MS timer can only come from RendererPicker.reloadSoon.
  assert.equal(Q.set("ultra"), true);
  fire("GRAPHICS");

  // RENDERER: a pick off track writes the pref and reloads through the same helper.
  assert.equal(RP.applyBackend("webgl2", null), true);
  fire("RENDERER");

  // No second copy left behind: the preset owns no timer, reload or sentinel call of its own.
  const qsrc = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
  for (const re of [/location\.reload/, /sentinelArm/, /RELOAD_DELAY_MS/]) assert.doesNotMatch(qsrc, re);
  const rsrc = fs.readFileSync(path.join(ROOT, "js/perf/renderer-picker.js"), "utf8");
  assert.equal((rsrc.match(/location\.reload\(\)/g) || []).length, 1, "the picker holds the one reload call");
});
