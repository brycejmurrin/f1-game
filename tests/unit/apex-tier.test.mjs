// APEX (#7411, D-050; #7919): the opt-in desktop tier above EXTREME — contactSS (post) and aerialPersp (lit fog).
// Part 1 pins the preset plumbing: APEX is stored as EXTREME plus a flag, is never a default, never reaches a phone,
// and leaves every other preset's answers alone. Part 2 pins the contact march: its CPU twin, and that the post graph
// is today's unless tlx.js passes contactSS (three's node builder generates the shader text; nothing is compiled by a
// driver and no pixel is checked, so this is NOT evidence about a GPU).
//
// Run: node --test tests/unit/apex-tier.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeRng } from "../helpers/seeded-fuzz.mjs";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// The real GfxQuality over a plain-object store; GLX as given (undefined = a harness with no renderer).
function quality(data = {}, GLX, raw = {}) {
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; return true; },
    raw: (k) => (k in raw ? raw[k] : null), rawSet: (k, v) => { raw[k] = v; } };
  const ctx = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, GLX, setTimeout() {} });
  vm.runInContext(read("js/perf/quality-preset.js") + "\nthis.GfxQuality = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
  return { Q: ctx.GfxQuality, data };
}
const APEX_ON = { gfxPreset: "extreme", gfxApex: true };

test("APEX is EXTREME plus a flag: no stored value or detail level changes for any reader", () => {
  const { Q, data } = quality({ gfxPreset: "high" }, { apexTier: true });
  assert.equal(Q.set("apex", { noReload: true }), true);
  assert.equal(Q.current(), "apex");
  assert.deepEqual({ ...data }, APEX_ON, "the preset key every backend reads still says extreme");
  const on = quality({ ...APEX_ON }).Q;
  assert.equal(on.detail(), 2, "EXTREME's detail level, not a new one");
  assert.equal(on.feature("contactSS"), true);
  assert.equal(on.feature("aerialPersp"), true);
  assert.equal(on.feature("gtao"), true);
  Q.set("extreme", { noReload: true });
  assert.deepEqual({ ...data }, { gfxPreset: "extreme", gfxApex: false }, "leaving APEX clears the flag");
  Q.set("high", { noReload: true });
  assert.equal(data.gfxApex, false);
});

test("every other preset answers as before: the APEX extra is off and the flag alone does nothing", () => {
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    const { Q } = quality({ gfxPreset: preset });
    assert.equal(Q.feature("contactSS"), false, preset);
    assert.equal(Q.presetDefault("contactSS", preset), false, preset);
    assert.equal(Q.feature("aerialPersp"), false, preset);
  }
  assert.equal(quality({ gfxPreset: "high", gfxApex: true }).Q.feature("contactSS"), false, "a stray flag under HIGH");
  assert.equal(quality({ gfxPreset: "high", gfxApex: true }).Q.feature("aerialPersp"), false, "a stray flag under HIGH");
  assert.equal(quality({}).Q.defaultId(false), "high", "never the default");
  assert.equal(quality({}).Q.maxId(false), "extreme");
  assert.equal(quality({}).Q.FEATURES.contactSS, undefined, "not a detail-level feature: tsl-gi's plan never sees it");
});

test("never on a phone: capped, and no override or A/B key turns the extra on", () => {
  const phone = { isMobile: true };
  assert.equal(quality({}, phone).Q.capId("apex", true), "high");
  const { Q } = quality({ ...APEX_ON, gfxPhoneFeatureOverrides: { contactSS: true } }, phone, { "apex26.gfxx.contactSS": "1" });
  assert.equal(Q.feature("contactSS"), false);
  assert.equal(Q.feature("aerialPersp"), false);
  assert.equal(Q.supportsOption("contactSS"), false, "the Graphics details row is not listed on a phone");
  assert.equal(Q.supportsOption("aerialPersp"), false);
  assert.equal(Q.presetRule("contactSS"), null);
  assert.equal(Q.presetRule("aerialPersp"), null);
  assert.equal(Q.apexBlocked(), true);   // set() caps through capId(id, true) above (init() reads GLX.isMobile)
});

test("a renderer that is not desktop-class refuses APEX; an unknown one (pre-boot) does not", () => {
  const no = quality({ gfxPreset: "extreme" }, { apexTier: false });
  assert.equal(no.Q.apexBlocked(), true);
  assert.equal(no.Q.capId("apex", false), "extreme");
  no.Q.set("apex", { noReload: true });
  assert.deepEqual({ ...no.data }, { gfxPreset: "extreme" }, "GLX / WGX / a software adapter stay on EXTREME");
  const stored = quality({ ...APEX_ON }, { backend: "webgl2" }).Q;
  assert.equal(stored.presetDefault("contactSS", stored.current()), false, "a stored APEX the renderer refuses reads as EXTREME");
  const denied = new Proxy({}, { has: () => true, get: () => { throw new Error("storage denied"); } });
  assert.equal(quality({ ...APEX_ON }, undefined, denied).Q.feature("contactSS"), false, "a throwing raw read is off, not a crash");
  assert.equal(quality({}, {}).Q.apexBlocked(), false);
  for (const backend of ["webgl2", "webgpu", "three"]) assert.equal(quality({}, { backend }).Q.apexBlocked(), true, backend + " without apexTier");
  assert.equal(quality({}, { backend: "three", apexTier: true }).Q.apexBlocked(), false);
  assert.equal(quality({}, undefined).Q.apexBlocked(), false);
  assert.equal(quality({}, { apexTier: true }).Q.capId("apex", false), "apex");
});

test("overrides and the A/B key: On under EXTREME, Off under APEX", () => {
  assert.equal(quality({ gfxPreset: "extreme", gfxFeatureOverrides: { contactSS: true } }).Q.feature("contactSS"), true);
  assert.equal(quality({ ...APEX_ON, gfxFeatureOverrides: { contactSS: false } }).Q.feature("contactSS"), false);
  assert.equal(quality({ ...APEX_ON }, undefined, { "apex26.gfxx.contactSS": "0" }).Q.feature("contactSS"), false);
  assert.equal(quality({ gfxPreset: "high" }, undefined, { "apex26.gfxx.contactSS": "1" }).Q.feature("contactSS"), true);
  const { Q } = quality({ ...APEX_ON });
  assert.equal(Q.presetRule("contactSS"), "apex");
  assert.equal(Q.presetRule("aerialPersp"), "apex");
  assert.equal(Q.presetDefault("contactSS", "apex"), true);
  assert.equal(Q.presetDefault("aerialPersp", "apex"), true);
  assert.equal(Q.presetDefault("gtao", "apex"), true, "APEX keeps every EXTREME row on");
  assert.equal(Q.presetDefault("msaa", "apex"), true);
});

// ---------------------------------------------------------------------------------------------------------------
// The contact march.
// ---------------------------------------------------------------------------------------------------------------
installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js",
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-gi.js", "js/render/three/tsl-post.js", "js/render/three/tsl-aa.js",
  "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js",
  "js/render/three/tsl-sky.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });

test("contactLong: 16 taps, ordered, inside 1 m; full strength through today's 0.2 m, fading to 0", () => {
  const C = globalThis.TLXShaders.contactLong;
  assert.deepEqual([C.STEPS, C.REACH, C.FULL], [16, 1, 0.2]);
  assert.ok(0.05 + C.REACH * C.SLOPE >= Math.sin(8 * Math.PI / 180) * C.REACH, "the reject forgives an 8 degree normal error at full reach");
  for (const j of [0, 0.5, 0.999]) {
    let prev = 0;
    for (let i = 0; i < C.STEPS; i++) {
      const d = C.dist(i, j);
      assert.ok(d > prev && d <= C.REACH + 1e-9, `tap ${i} jitter ${j}: ${d}`);
      prev = d;
    }
  }
  assert.ok(C.dist(0, 0) < 0.01 && C.dist(C.STEPS - 1, 1) === C.REACH, "first tap at the contact, last at the reach");
  assert.ok(C.dist(1, 0.5) - C.dist(0, 0.5) < C.dist(15, 0.5) - C.dist(14, 0.5), "short steps near, long steps far");
  assert.equal(C.weight(0.1), 1);
  assert.equal(C.weight(0.2), 1);
  assert.equal(C.weight(1), 0);
  assert.ok(C.weight(0.4) > C.weight(0.6) && C.weight(0.6) > C.weight(0.9));
});

async function ssaoShader(t, contactSS, failLong = false) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const identity = new THREE.Matrix4().elements;
  const shadow = { sunTex: new THREE.DepthTexture(1, 1), S: { enabled: true, lightVP: identity, lampLightVP: identity, lampArmed: false, lampIdx: -1 } };
  const T = globalThis.TLXShaders, orig = T.post;
  let P = null;
  T.post = (...a) => { if (failLong && a[2].contactSS) throw new Error("long march failed to build"); return (P = orig(...a)); };
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  let post;
  try {
    post = T.postChain(THREE, THREE.TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: false, chunks: T.chunks(THREE, THREE.TSL), shadow, viz: null,
      ssrTag: true, softDest: () => null, wantSpatialUpscale: () => false, getPresentSize: () => [320, 180], sceneSamples: 0,
      ...(contactSS === undefined ? {} : { contactSS }) });
  } finally {
    T.post = orig;
    if (had) Object.defineProperty(globalThis, "localStorage", had); else delete globalThis.localStorage;
  }
  t.after(() => { post.dispose(); renderer.dispose(); });
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const builder = new THREE.WGSLNodeBuilder(new THREE.QuadMesh(P.ssao.mat), renderer);
  builder.camera = new THREE.PerspectiveCamera();
  builder.scene = new THREE.Scene();
  builder.build();
  return { wgsl: builder.fragmentShader, key: P.ssao.mat.customProgramCacheKey(), composite: P.composite.mat.customProgramCacheKey() };
}

test("the post graph is today's unless tlx.js passes contactSS; with it the march is the long one under its own key", async (t) => {
  const absent = await ssaoShader(t, undefined), off = await ssaoShader(t, false), on = await ssaoShader(t, true);
  assert.equal(off.wgsl, absent.wgsl, "contactSS false builds the same shader text as a chain that never heard of it");
  assert.equal(off.key, "tlx-post-ssao");
  assert.equal(off.composite, absent.composite);
  const loops = (w, n) => new RegExp(`< ${n}\\b`).test(w);
  assert.deepEqual([loops(off.wgsl, 6), loops(off.wgsl, 16)], [true, false], "the shipped 5-step loop");
  assert.notEqual(on.wgsl, off.wgsl);
  assert.equal(on.key, "tlx-post-ssao+cs", "a different program never shares a cache key");
  assert.deepEqual([loops(on.wgsl, 6), loops(on.wgsl, 16)], [false, true], "16 taps, fixed at graph build: the cost bound");
});

test("a long march that fails to build falls back to today's chain", async (t) => {
  const off = await ssaoShader(t, false), fell = await ssaoShader(t, true, true);
  assert.equal(fell.key, "tlx-post-ssao");
  assert.equal(fell.wgsl, off.wgsl);
});

test("a failed long march is retried without it on the SAME rung: the desktop tier survives", () => {
  const A = globalThis.TLXShaders.postAttempts, HI = { gtao: true }, EX0 = { agx: true, velTex: null, giTemporal: false };
  assert.deepEqual(A(HI, EX0, false), [[HI, EX0], [HI, null], [null, null]], "without contactSS: today's ladder");
  assert.deepEqual(A(null, null, false), [[null, null]]);
  const on = A(HI, EX0, true);
  assert.deepEqual(on.map(([hi, ex]) => [hi === HI, !!(ex && ex.agx), !ex || ex.contactSS !== false]), [
    [true, true, true], [true, true, false], [true, false, true], [true, false, false], [false, false, true], [false, false, false]]);
  // The first build a march-only failure accepts keeps hi AND the extras.
  const survivor = on.find(([, ex]) => ex && ex.contactSS === false);
  assert.deepEqual([survivor[0], survivor[1].agx], [HI, true]);
  assert.equal(EX0.contactSS, undefined, "the caller's extras are not mutated");
});

// ---------------------------------------------------------------------------------------------------------------
// aerialPersp lit fog (APEX #7919).
// ---------------------------------------------------------------------------------------------------------------
const normWgsl = (w) => w.replace(/nodeVar\d+/g, "NV").replace(/nodeUniform\d+/g, "NU");
async function litFogWgsl(t, aerialPersp) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const chunks = globalThis.TLXShaders.chunks(THREE, THREE.TSL);
  const lit = globalThis.TLXShaders.lit(THREE, THREE.TSL, {
    chunks, shadow: null, ssrTag: false, maxLights: 16,
    ...(aerialPersp === undefined ? {} : { aerialPersp }),
  });
  const g = new THREE.BufferGeometry();
  for (const [n, k, data] of [["position", 3, [0, 0, 0, 1, 0, 0, 0, 1, 0]], ["normal", 3, [0, 1, 0, 0, 1, 0, 0, 1, 0]],
    ["color", 3, new Array(9).fill(0.5)], ["mat", 1, [0.5, 0.5, 0.5]], ["trk", 2, [0.5, 0.5, 0.5, 0.5, 0.5, 0.5]]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(data), k));
  const mat = lit.makeMaterial({ carPaint: 0.5 });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const builder = new THREE.WGSLNodeBuilder(m, renderer);
  builder.camera = new THREE.PerspectiveCamera();
  builder.scene = new THREE.Scene();
  builder.build();
  t.after(() => { m.material.dispose(); g.dispose(); renderer.dispose(); });
  return { wgsl: builder.fragmentShader, key: mat.customProgramCacheKey() };
}

test("aerialPersp off keeps today's fogColor mixes at factory time", () => {
  const src = read("js/render/three/tsl-lit.js");
  const fog = src.slice(src.indexOf("// fog stack"), src.indexOf("// SSR metadata"));
  assert.ok(fog.includes("AERIAL_PERSP ?"), "feature is compile-time gated");
  assert.ok(fog.includes(": vec3(U.fogColor);"), "off: the haze base stays uFogColor");
  assert.ok(fog.includes("mix(hazeHue, fogSun"), "on: sun scatter still mixes against the haze base");
});

test("with aerialPersp the lit shader adds a view-dependent sky haze path", async (t) => {
  const off = await litFogWgsl(t, false), on = await litFogWgsl(t, true);
  assert.notEqual(normWgsl(on.wgsl), normWgsl(off.wgsl));
  assert.ok(on.wgsl.length > off.wgsl.length, "on: the aerial haze path adds shader text");
  assert.ok((on.wgsl.match(/pow\s*\(\s*max/g) || []).length > (off.wgsl.match(/pow\s*\(\s*max/g) || []).length,
    "on: view-dependent sky gradient in the fog stack");
});

// ---------------------------------------------------------------------------------------------------------------
// rainHi (#7919 A5a): heavier rain streaks in js/fx/particles.js. Listed, never below APEX or on a phone, the drop
// count and the pool cap pinned, and the off path draws today's streaks byte for byte.
// ---------------------------------------------------------------------------------------------------------------
test("rainHi is an APEX key with a Graphics details row; off below APEX and on every phone", () => {
  const { Q } = quality({ ...APEX_ON });
  assert.equal(Q.feature("rainHi"), true);
  assert.equal(Q.presetRule("rainHi"), "apex");
  assert.equal(Q.presetDefault("rainHi", "apex"), true);
  assert.equal(Q.FEATURES.rainHi, undefined, "not a detail-level feature");
  const ui = vm.createContext({});
  vm.runInContext(read("js/ui/desktop-graphics.js") + "\nthis.D = DesktopGraphics;", ui, { filename: absSrc("js/ui/desktop-graphics.js") });
  assert.equal(ui.D.shedText(["rainHi"]), "1 effect reduced to hold frame rate: Heavier rain.", "the Graphics details row names it");
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    assert.equal(quality({ gfxPreset: preset }).Q.feature("rainHi"), false, preset);
    assert.equal(Q.presetDefault("rainHi", preset), false, preset);
  }
  const phone = quality({ ...APEX_ON, gfxPhoneFeatureOverrides: { rainHi: true } }, { isMobile: true }, { "apex26.gfxx.rainHi": "1" }).Q;
  assert.equal(phone.feature("rainHi"), false);
  assert.equal(phone.supportsOption("rainHi"), false);
  assert.equal(phone.presetRule("rainHi"), null);
});

// lensWaterHi (#7919 m5b): rain refraction on every onboard camera. Listed, never below APEX or on a phone.
test("lensWaterHi is an APEX key with a Graphics details row; off below APEX and on every phone", () => {
  const { Q } = quality({ ...APEX_ON });
  assert.equal(Q.feature("lensWaterHi"), true);
  assert.equal(Q.presetRule("lensWaterHi"), "apex");
  assert.equal(Q.presetDefault("lensWaterHi", "apex"), true);
  assert.equal(Q.FEATURES.lensWaterHi, undefined);
  const ui = vm.createContext({});
  vm.runInContext(read("js/ui/desktop-graphics.js") + "\nthis.D = DesktopGraphics;", ui, { filename: absSrc("js/ui/desktop-graphics.js") });
  assert.equal(ui.D.shedText(["lensWaterHi"]), "1 effect reduced to hold frame rate: Lens water.");
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    assert.equal(quality({ gfxPreset: preset }).Q.feature("lensWaterHi"), false, preset);
    assert.equal(Q.presetDefault("lensWaterHi", preset), false, preset);
  }
  const phone = quality({ ...APEX_ON, gfxPhoneFeatureOverrides: { lensWaterHi: true } }, { isMobile: true }, { "apex26.gfxx.lensWaterHi": "1" }).Q;
  assert.equal(phone.feature("lensWaterHi"), false);
  assert.equal(phone.supportsOption("lensWaterHi"), false);
  assert.equal(phone.presetRule("lensWaterHi"), null);
});

const PARTICLES = read("js/fx/particles.js");
// Today's rainFill, rebuilt from the source by deleting the rainHi factors (fails loudly if they move).
function todayForm(src) {
  const swaps = [
    ["    const hiW = 1 + 0.6 * _rainHi, hiK = 1 + 0.3 * _rainHi;\n", ""],
    [" * (LT.rainOpacity ?? 1) * hiK;", " * (LT.rainOpacity ?? 1);"],
    ["0.5 * RAIN_EXPO * hiK * _rlen[i]", "0.5 * RAIN_EXPO * _rlen[i]"],
    ["const halfW = (0.014 + dist * 0.0022) * hiW;", "const halfW = 0.014 + dist * 0.0022;"],
  ];
  for (const [now, was] of swaps) { assert.equal(src.split(now).length, 2, "one site: " + now.trim()); src = src.replace(now, was); }
  return src;
}
function streaks(src, { feature, mobileTier = false, apexTier = true } = {}) {
  const rng = makeRng(0x7919);
  const seededMath = Object.assign(Object.create(Math), { random: () => rng.unit() });
  const ctx = vm.createContext({
    Float32Array, Uint8Array, Array, Math: seededMath, Object,
    LightTune: { LT: { rainCount: 200, drizzleCount: 0.3, rainStreak: 1, rainWind: 0.18, windDir: 30, rainSpeed: 1, rainOpacity: 1 } },
    PerfGov: { autoShed: () => 0 },
    Log: { info() {}, warn() {}, error() {}, debug() {} },
    ...(feature ? { GfxQuality: { feature: (n) => feature(n) } } : {}),
  });
  const P = vm.runInContext(src + ";Particles", ctx, { filename: absSrc("js/fx/particles.js") });
  const frames = [];
  P.init({ mobileTier, apexTier, drawParticles: (data, floats, additive) => { if (!additive) frames.push(Float32Array.from(data.subarray(0, floats))); } });
  P.rainSeed(false); P.rainShow(true);
  for (let f = 0; f < 6; f++) { P.rainUpdate(1 / 60, [100 + f * 0.9, 5 + f * 0.05, -30 - f * 0.4], 1); P.draw(); }
  return { frames, P };
}
const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

test("rainHi off draws today's streaks byte for byte (no GfxQuality, feature false, a throwing feature)", () => {
  const base = streaks(todayForm(PARTICLES)).frames;
  assert.ok(base.length > 0 && base.at(-1).length > 600, "the field drew streaks");
  for (const [label, feature] of [["absent", null], ["false", () => false], ["throws", () => { throw new Error("no store"); }]]) {
    const run = streaks(PARTICLES, feature ? { feature } : {});
    assert.equal(run.frames.length, base.length, label);
    run.frames.forEach((f, i) => assert.ok(bytes(f).equals(bytes(base[i])), `${label}: frame ${i} is byte-identical`));
  }
  const blocked = streaks(PARTICLES, { feature: (n) => n === "rainHi", apexTier: false }).frames;
  blocked.forEach((f, i) => assert.ok(bytes(f).equals(bytes(base[i])), `GLX / WGX / a non-desktop TLX (no apexTier) frame ${i}: rainHi never applies`));
  const phoneOff = streaks(PARTICLES, { mobileTier: true }).frames;
  const phone = streaks(PARTICLES, { feature: (n) => n === "rainHi", mobileTier: true }).frames;
  assert.ok(phone.length > 0 && phone.length === phoneOff.length);
  phone.forEach((f, i) => assert.ok(bytes(f).equals(bytes(phoneOff[i])), `mobile tier frame ${i}: rainHi never applies`));
});

test("rainHi on: heavier streaks, the same drop count, the pool cap pinned", () => {
  const off = streaks(PARTICLES, { feature: () => false });
  const on = streaks(PARTICLES, { feature: (n) => n === "rainHi" });
  assert.equal(on.P.capacity(), off.P.capacity(), "MAX unchanged");
  assert.equal(on.P.capacity(), 256);
  const a = off.frames.at(-1), b = on.frames.at(-1);
  assert.equal(b.length, a.length, "same number of streak quads");
  // Per vertex: [cornerX, cornerY, x, y, z, r, g, b, size, alpha]; quad extent and alpha are each heavier.
  let wider = 0, brighter = 0;
  for (let q = 0; q < a.length; q += 60) {
    const span = (arr) => Math.hypot(arr[q + 2] - arr[q + 12], arr[q + 3] - arr[q + 13], arr[q + 4] - arr[q + 14]);
    if (span(b) > span(a) * 1.2) wider++;
    if (b[q + 9] > a[q + 9] * 1.2) brighter++;
  }
  const quads = a.length / 60;
  assert.ok(wider > quads * 0.9 && brighter === quads, `${wider} wider, ${brighter} brighter of ${quads}`);
});

// ---------------------------------------------------------------------------------------------------------------
// lampGlareHi (#7919 m2, D5 A): a 4-point starburst on the TLX lamp halos (tsl-fx.js glowMat). Listed, never below
// APEX or on a phone; without the flag the glow graph and its cache key are today's.
// ---------------------------------------------------------------------------------------------------------------
test("lampGlareHi is an APEX key with a Graphics details row; off below APEX and on every phone", () => {
  const { Q } = quality({ ...APEX_ON });
  assert.equal(Q.feature("lampGlareHi"), true);
  assert.equal(Q.presetRule("lampGlareHi"), "apex");
  assert.equal(Q.FEATURES.lampGlareHi, undefined, "not a detail-level feature");
  const ui = vm.createContext({});
  vm.runInContext(read("js/ui/desktop-graphics.js") + "\nthis.D = DesktopGraphics;", ui, { filename: absSrc("js/ui/desktop-graphics.js") });
  assert.equal(ui.D.shedText(["lampGlareHi"]), "1 effect reduced to hold frame rate: Floodlight starburst.");
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    assert.equal(quality({ gfxPreset: preset }).Q.feature("lampGlareHi"), false, preset);
    assert.equal(Q.presetDefault("lampGlareHi", preset), false, preset);
  }
  const phone = quality({ ...APEX_ON, gfxPhoneFeatureOverrides: { lampGlareHi: true } }, { isMobile: true }, { "apex26.gfxx.lampGlareHi": "1" }).Q;
  assert.equal(phone.feature("lampGlareHi"), false);
  assert.equal(phone.supportsOption("lampGlareHi"), false);
  assert.ok(/lampGlareHi: _apexTier && _gfxx\("lampGlareHi"\)/.test(read("js/render/three/tlx.js")), "tlx.js opens it on the APEX tier only");
});

async function glowWgsl(t, lampGlareHi) {
  if (!globalThis.TLXShaders.fx) vm.runInThisContext(read("js/render/three/tsl-fx.js"), { filename: absSrc("js/render/three/tsl-fx.js") });
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const T = globalThis.TLXShaders, TSL = THREE.TSL;
  const lit = T.lit(THREE, TSL, { chunks: T.chunks(THREE, TSL), shadow: null, ssrTag: false, maxLights: 16, sharedUniforms: true });
  const fx = T.fx(THREE, TSL, { chunks: T.chunks(THREE, TSL), sharedUniforms: true, lit,
    ...(lampGlareHi === undefined ? {} : { lampGlareHi }) });
  const g = new THREE.BufferGeometry();
  for (const [n, k] of [["position", 3], ["fxCorner", 2], ["fxCenter", 3], ["fxColor", 3], ["fxRadius", 1]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(3 * k), k));
  const m = new THREE.Mesh(g, fx.glowMat);
  m.frustumCulled = false;
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const builder = new THREE.WGSLNodeBuilder(m, renderer);
  builder.camera = new THREE.PerspectiveCamera();
  builder.scene = new THREE.Scene();
  builder.build();
  t.after(() => { g.dispose(); renderer.dispose(); });
  return { wgsl: builder.fragmentShader, key: fx.glowMat.customProgramCacheKey() };
}

test("lampGlareHi off builds today's glow shader under today's key; on adds the star under its own key", async (t) => {
  const absent = await glowWgsl(t, undefined), off = await glowWgsl(t, false), on = await glowWgsl(t, true);
  assert.equal(normWgsl(off.wgsl), normWgsl(absent.wgsl), "false builds the same shader text as a factory that never heard of it");
  assert.equal(off.key, "tlx-fx-glow");
  const exps = (w) => (w.match(/\bexp\s*\(/g) || []).length;
  assert.equal(exps(off.wgsl), 2, "today's core + veil");
  assert.equal(on.key, "tlx-fx-glow+star", "a different program never shares a cache key");
  assert.equal(exps(on.wgsl), 4, "two thin diagonal rays (an X), no third streak term");
});

// ---------------------------------------------------------------------------------------------------------------
// cloudShadowHi (#7919 m3): TLX ground shade samples the sky's cloud field. Listed, never below APEX or on a
// phone. Without the flag the lit graph and its cache key are today's (identical program text, so EXTREME
// pixels match). Nothing here is a GPU pixel check.
// ---------------------------------------------------------------------------------------------------------------
test("cloudShadowHi is an APEX key with a Graphics details row; the map is on only at APEX, off below and on a phone", () => {
  const { Q } = quality({ ...APEX_ON });
  assert.deepEqual({ ...Q.APEX }, { contactSS: 1, aerialPersp: 1, rainHi: 1, lampGlareHi: 1, cloudShadowHi: 1, shadowUhd: 1, cloudsVol: 1, lensWaterHi: 1, fogVol: 1, wetHi: 1 });
  assert.equal(Q.feature("cloudShadowHi"), true);
  assert.equal(Q.presetRule("cloudShadowHi"), "apex");
  assert.equal(Q.presetDefault("cloudShadowHi", "apex"), true);
  assert.equal(Q.FEATURES.cloudShadowHi, undefined, "not a detail-level feature");
  const ui = vm.createContext({});
  vm.runInContext(read("js/ui/desktop-graphics.js") + "\nthis.D = DesktopGraphics;", ui, { filename: absSrc("js/ui/desktop-graphics.js") });
  assert.equal(ui.D.shedText(["cloudShadowHi"]), "1 effect reduced to hold frame rate: Sky-matched cloud shadows.");
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    assert.equal(quality({ gfxPreset: preset }).Q.feature("cloudShadowHi"), false, preset);
    assert.equal(Q.presetDefault("cloudShadowHi", preset), false, preset);
  }
  const phone = quality({ ...APEX_ON, gfxPhoneFeatureOverrides: { cloudShadowHi: true } }, { isMobile: true }, { "apex26.gfxx.cloudShadowHi": "1" }).Q;
  assert.equal(phone.feature("cloudShadowHi"), false);
  assert.equal(phone.supportsOption("cloudShadowHi"), false);
  assert.equal(phone.presetRule("cloudShadowHi"), null);
  assert.match(read("js/render/three/tsl-pbr.js"), /GfxQuality\.feature\("cloudShadowHi"\)/);
});

async function litCloudWgsl(t, mode, feat = "cloudShadowHi") {
  const prev = globalThis.GfxQuality;
  if (mode === "on") globalThis.GfxQuality = { feature: (n) => n === feat };
  else if (mode === "off") globalThis.GfxQuality = { feature: () => false };
  else delete globalThis.GfxQuality;
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const T = globalThis.TLXShaders;
  const lit = T.lit(THREE, THREE.TSL, { chunks: T.chunks(THREE, THREE.TSL), shadow: null, ssrTag: false, maxLights: 16, sharedUniforms: true });
  const g = new THREE.BufferGeometry();
  for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
  const m = lit.makeMaterial({});
  if (prev === undefined) delete globalThis.GfxQuality; else globalThis.GfxQuality = prev;
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const builder = new THREE.WGSLNodeBuilder(new THREE.Mesh(g, m), renderer);
  builder.camera = new THREE.PerspectiveCamera();
  builder.scene = new THREE.Scene();
  builder.build();
  t.after(() => { g.dispose(); renderer.dispose(); });
  return { wgsl: builder.fragmentShader, key: m.customProgramCacheKey() };
}

test("cloudShadowHi off builds today's lit shader under today's key; on samples the sky field under its own key", async (t) => {
  // The first WGSLNodeBuilder in a process parks the camera uniforms at the end of renderStruct; every later
  // build parks them at the front, with no GfxQuality in either build. Compare the off path to a second
  // absent build (full text) and to the first (the executable section). That is the byte-identical proof.
  const absent = await litCloudWgsl(t, "absent"), again = await litCloudWgsl(t, "absent");
  const off = await litCloudWgsl(t, "off"), on = await litCloudWgsl(t, "on");
  const code = (w) => normWgsl(w).slice(normWgsl(w).indexOf("// codes"));
  assert.equal(normWgsl(off.wgsl), normWgsl(again.wgsl), "feature false matches a factory that never heard of the key");
  assert.equal(code(off.wgsl), code(absent.wgsl), "the executable section matches the first build too");
  assert.equal(off.key, "tlx-lit");
  assert.match(off.wgsl, /vec2(?:<f32>)?\( 0\.0052 \)/, "today's deck scale is still the off path");
  // Pin the normalized executable shader text before moving the PBR and cloud leaves.
  const digest = (w) => createHash("sha256").update(code(w)).digest("hex");
  // #10215: +1e-5 half-vector / pow clamp moved both pins (off a5abf9bc → 08ee4201, on 8ce7a41e → 318bd2d9).
  // #13588: the rubber rescale on the road moved both (off 08ee4201 → a1351072, on 318bd2d9 → 63fec493).
  // #14251: the envBlend probe tap reuses the clearcoat tap; both moved (off: as tsl-road-marks wgsl; on: 63fec493 → 7c1d5dcc).
  // #14249: analytic ground/paint noise gradients, merged over #14251 (off 9c12f88f → a30c72f3, on 7c1d5dcc → 8472e5c2).
  // #15586: the painted pit lane left the road fragment (off: as tsl-road-marks wgsl; on: c02bb199 → a57e14a5).
  assert.equal(digest(off.wgsl), "b057ab951b91255de95181c3109ae3ab40c8df82f3d7fad8aa38898dae406ecc");
  assert.equal(digest(on.wgsl), "a57e14a5e86a05f112db8e0f782f11ce28ec0e725d6f55e9e2643baee996f4c2");
  assert.equal(on.key, "tlx-lit+cloud", "a different program never shares a cache key");
  assert.match(on.wgsl, /127\.1/, "the sky hash family");
  assert.match(on.wgsl, /0\.0028/, "the sky's drift1");
  assert.doesNotMatch(on.wgsl, /0\.0052/, "the old deck scale is not in the on program");
  assert.notEqual(code(on.wgsl), code(off.wgsl));
});

// ---------------------------------------------------------------------------------------------------------------
// cloudsVol (#7919 m8a/m8b): TLX sky marches the existing deck. Listed, never below APEX or on a phone. Without
// the flag the sky graph is today's (identical program text). The on march is seven steps centered on scale
// 0.42. m8b lights each step (thickness, sunward Beer shadow) and reads the widened cloud cache. Nothing here
// is a GPU pixel check.
// ---------------------------------------------------------------------------------------------------------------
test("cloudsVol is an APEX key with a Graphics details row; the map is on only at APEX, off below and on a phone", () => {
  const { Q } = quality({ ...APEX_ON });
  assert.equal(Q.feature("cloudsVol"), true);
  assert.equal(Q.presetRule("cloudsVol"), "apex");
  assert.equal(Q.presetDefault("cloudsVol", "apex"), true);
  assert.equal(Q.FEATURES.cloudsVol, undefined, "not a detail-level feature");
  const ui = vm.createContext({});
  vm.runInContext(read("js/ui/desktop-graphics.js") + "\nthis.D = DesktopGraphics;", ui, { filename: absSrc("js/ui/desktop-graphics.js") });
  assert.equal(ui.D.shedText(["cloudsVol"]), "1 effect reduced to hold frame rate: Volumetric clouds.");
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    assert.equal(quality({ gfxPreset: preset }).Q.feature("cloudsVol"), false, preset);
    assert.equal(Q.presetDefault("cloudsVol", preset), false, preset);
  }
  const phone = quality({ ...APEX_ON, gfxPhoneFeatureOverrides: { cloudsVol: true } }, { isMobile: true }, { "apex26.gfxx.cloudsVol": "1" }).Q;
  assert.equal(phone.feature("cloudsVol"), false);
  assert.equal(phone.supportsOption("cloudsVol"), false);
  assert.equal(phone.presetRule("cloudsVol"), null);
  const heights = [0, 1, 2, 3, 4, 5, 6].map((i) => 0.42 + 0.12 * ((i / 6) * 2 - 1));
  assert.equal(heights.length, 7);
  assert.equal(heights[0], 0.30);
  assert.equal(heights[3], 0.42);
  assert.equal(heights[6], 0.54);
});

async function skyVolWgsl(t, mode) {
  const prev = globalThis.GfxQuality;
  if (mode === "on") globalThis.GfxQuality = { feature: (n) => n === "cloudsVol" };
  else if (mode === "off") globalThis.GfxQuality = { feature: () => false };
  else delete globalThis.GfxQuality;
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const sky = globalThis.TLXShaders.sky(THREE, THREE.TSL, { chunks: globalThis.TLXShaders.chunks(THREE, THREE.TSL), cache: true, cacheSize: 64 });
  if (prev === undefined) delete globalThis.GfxQuality; else globalThis.GfxQuality = prev;
  const geo = new THREE.PlaneGeometry();
  const material = new THREE.MeshBasicNodeMaterial();
  material.fragmentNode = sky.node;
  const builder = new THREE.WGSLNodeBuilder(new THREE.Mesh(geo, material), renderer);
  builder.camera = new THREE.PerspectiveCamera();
  builder.scene = new THREE.Scene();
  builder.build();
  t.after(() => { geo.dispose(); material.dispose(); sky.dispose(); renderer.dispose(); });
  return { wgsl: builder.fragmentShader, vol: sky.cloudsVol };
}

function volFnBody(wgsl) {
  const at = wgsl.indexOf("fn apexSkyCloudVol");
  if (at < 0) return "";
  const end = wgsl.indexOf("\nfn ", at + 1);
  return wgsl.slice(at, end < 0 ? wgsl.length : end);
}
function hits(s, needle) { return s.split(needle).length - 1; }

test("cloudsVol off builds today's sky shader; on marches seven steps of the same field", async (t) => {
  const absent = await skyVolWgsl(t, "absent"), again = await skyVolWgsl(t, "absent");
  const off = await skyVolWgsl(t, "off"), on = await skyVolWgsl(t, "on");
  const code = (w) => normWgsl(w).slice(normWgsl(w).indexOf("// codes"));
  assert.equal(off.vol, false);
  assert.equal(on.vol, true);
  assert.equal(normWgsl(off.wgsl), normWgsl(again.wgsl), "feature false matches a factory that never heard of the key");
  assert.equal(code(off.wgsl), code(absent.wgsl), "the executable section matches the first build too");
  assert.equal(hits(off.wgsl, "apexSkyCloudVol"), 0, "off: the march function is not built");
  assert.equal(hits(on.wgsl, "apexSkyCloudVol") > 0, true, "on: the layouted march is emitted");
  const body = volFnBody(on.wgsl);
  assert.equal(body.length > 0, true);
  assert.equal(hits(body, "< 7") + hits(body, "<7"), 1, "one loop, seven steps");
  assert.equal(hits(body, "apexSkyFbm("), 4, "coverage, billow, thickness and the sunward sample, on a cache miss");
  assert.equal(hits(body, "textureSample") > 0, true, "the march reads the cloud cache when the window holds");
  assert.equal(hits(body, "exp(") > 0, true, "a sunward Beer shadow on each step");
  assert.equal(hits(body.slice(0, 160), "vec4") > 0, true, "the march returns light and coverage");
  assert.equal(hits(body, "0.42") > 0, true, "the slab is centered on today's plane");
  assert.notEqual(code(on.wgsl), code(off.wgsl));
});

// shadowUhd (#7919 m6): APEX-only smoother sun and car shadows. 16 blocker taps, 16 far / 24 near filter taps,
// 8 car taps, and only when tlx-shadow.js saw float32-filterable. Off (below APEX, a phone, no float32-filterable)
// the lit graph and its tap counts are today's. GLX and WGX do not read the key. Nothing here is a GPU pixel check.
// ---------------------------------------------------------------------------------------------------------------
test("shadowUhd is an APEX key with a Graphics details row; the map is on only at APEX, off below and on a phone", () => {
  const { Q } = quality({ ...APEX_ON });
  assert.equal(Q.feature("shadowUhd"), true);
  assert.equal(Q.presetRule("shadowUhd"), "apex");
  assert.equal(Q.presetDefault("shadowUhd", "apex"), true);
  assert.equal(Q.FEATURES.shadowUhd, undefined, "not a detail-level feature");
  const ui = vm.createContext({});
  vm.runInContext(read("js/ui/desktop-graphics.js") + "\nthis.D = DesktopGraphics;", ui, { filename: absSrc("js/ui/desktop-graphics.js") });
  assert.equal(ui.D.shedText(["shadowUhd"]), "1 effect reduced to hold frame rate: Smoother sun shadows.");
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) {
    assert.equal(quality({ gfxPreset: preset }).Q.feature("shadowUhd"), false, preset);
    assert.equal(Q.presetDefault("shadowUhd", preset), false, preset);
  }
  const phone = quality({ ...APEX_ON, gfxPhoneFeatureOverrides: { shadowUhd: true } }, { isMobile: true }, { "apex26.gfxx.shadowUhd": "1" }).Q;
  assert.equal(phone.feature("shadowUhd"), false);
  assert.equal(phone.supportsOption("shadowUhd"), false);
  assert.equal(phone.presetRule("shadowUhd"), null);
  assert.match(read("js/render/three/tlx-shadow.js"), /TLXUtil\.gfxFeature\("shadowUhd", \{ strict: true \}\)/);
  assert.match(read("js/render/three/tlx-shadow.js"), /_f32Filt\(\)/);
  assert.doesNotMatch(read("js/render/glx/shaders/glsl-lit.js"), /shadowUhd/);
  assert.doesNotMatch(read("js/render/webgpu/wgsl-chunks.js"), /shadowUhd/);
});

test("shadowUhd on the shadow system requires float32-filterable and stays off on a phone; the sun map stays 2048", () => {
  const mk = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : mk()), apply: () => mk(), construct: () => mk(), set: () => true });
  const boot = ({ mobile = false, filt = false, feature = null } = {}) => {
    const renderer = { backend: { isWebGPUBackend: true }, getRenderTarget: () => null, setRenderTarget() {}, render() {}, autoClear: true,
      hasFeature: (n) => filt && n === "float32-filterable" };
    const ls = { getItem: () => null };
    const ctx = vm.createContext({ window: {}, localStorage: ls, Log: { warn() {} },
      Float32Array, Math, Array, Object, WeakMap, Map, Set, Number,
      ...(feature == null ? {} : { GfxQuality: { feature: (n) => feature && n === "shadowUhd" } }) });
    seedTlxUtil(ctx, ls);
    vm.runInContext(read("js/render/three/tlx-shadow-math.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow-math.js") });
    vm.runInContext(read("js/render/three/tlx-shadow.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow.js") });
    return ctx.window.TLXShaders.shadowSys(mk(), mk(), { renderer, isWebGPU: () => true, isMobile: mobile, softwareGL: false });
  };
  const on = boot({ filt: true, feature: true });
  assert.equal(on.shadowUhd, true);
  assert.equal(on.sunSize, 2048, "the sun map size is unchanged");
  assert.equal(boot({ filt: false, feature: true }).shadowUhd, false, "no float32-filterable");
  assert.equal(boot({ filt: true, feature: false }).shadowUhd, false, "key off");
  assert.equal(boot({ filt: true, feature: true, mobile: true }).shadowUhd, false, "a phone");
  assert.equal(boot({ filt: true }).shadowUhd, false, "no GfxQuality");
});

function callsBySampler(wgsl, re) {
  const map = {};
  for (const m of wgsl.matchAll(re)) map[m[1]] = (map[m[1]] || 0) + 1;
  return Object.values(map).sort((a, b) => a - b);
}

async function litShadowWgsl(t, uhd) {
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const depth = () => { const tex = new THREE.DepthTexture(4, 4); tex.compareFunction = THREE.LessEqualCompare; return tex; };
  const shadow = { S: { enabled: true, carEnabled: true, lampEnabled: false, pcssEnabled: true },
    sunTex: depth(), carTex: depth(), blockerTex: new THREE.DataTexture(new Float32Array(16), 4, 4, THREE.RedFormat, THREE.FloatType),
    sunSize: 2048, carSize: 1024, blockerSize: 512 };
  if (uhd !== undefined) shadow.shadowUhd = uhd;
  const T = globalThis.TLXShaders;
  const lit = T.lit(THREE, THREE.TSL, { chunks: T.chunks(THREE, THREE.TSL), shadow, ssrTag: false, maxLights: 16, sharedUniforms: true });
  const g = new THREE.BufferGeometry();
  for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
  const m = lit.makeMaterial({});
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const builder = new THREE.WGSLNodeBuilder(new THREE.Mesh(g, m), renderer);
  builder.camera = new THREE.PerspectiveCamera();
  builder.scene = new THREE.Scene();
  builder.build();
  t.after(() => { g.dispose(); renderer.dispose(); });
  return { wgsl: builder.fragmentShader, key: m.customProgramCacheKey() };
}

test("shadowUhd off keeps today's tap counts and shader graph; on compiles 16 blocker, 16-24 filter and 8 car taps", async (t) => {
  const absent = await litShadowWgsl(t), off = await litShadowWgsl(t, false), on = await litShadowWgsl(t, true), again = await litShadowWgsl(t);
  const code = (w) => normWgsl(w).slice(normWgsl(w).indexOf("// codes"));
  assert.equal(normWgsl(off.wgsl), normWgsl(again.wgsl), "false matches a shadow system that never heard of the key");
  assert.equal(code(off.wgsl), code(absent.wgsl), "the executable section matches the first build too");
  assert.equal(off.key, "tlx-lit");
  assert.equal(on.key, "tlx-lit+uhd", "a different program never shares a cache key");
  const compare = (w) => callsBySampler(w, /textureSampleCompare\(\s*(\w+)/g);
  const load = (w) => callsBySampler(w, /textureLoad\(\s*(\w+)/g);
  assert.deepEqual(compare(off.wgsl), [4, 8], "today: 4 car taps and 8 sun taps");
  assert.deepEqual(compare(on.wgsl), [8, 24], "on: 8 car taps and 24 sun taps");
  const offLoad = load(off.wgsl), onLoad = load(on.wgsl);
  assert.equal(Math.max(...offLoad), 4, "today's blocker search is 4 taps");
  assert.equal(Math.max(...onLoad), 16, "the on blocker search is 16 taps");
  assert.deepEqual(offLoad.filter((n) => n !== 4), onLoad.filter((n) => n !== 16), "only the blocker load count changes");
  // Far fragments take the 16 sun taps outside the near-LOD if (* 1/16). The if adds 8 (* 1/24).
  const nearAt = on.wgsl.indexOf("* 0.041666666666666664"), farAt = on.wgsl.indexOf("* 0.0625");
  const ifAt = on.wgsl.lastIndexOf("if (", nearAt);
  assert.ok(ifAt > 0 && nearAt > ifAt && farAt > nearAt);
  const nCompare = (s) => { let n = 0; for (const _ of s.matchAll(/textureSampleCompare\(/g)) n++; return n; };
  assert.equal(nCompare(on.wgsl.slice(0, ifAt)), 16, "16 sun taps on every fragment");
  assert.equal(nCompare(on.wgsl.slice(ifAt, nearAt)), 8, "8 more sun taps inside the near-LOD if");
  assert.equal(nCompare(on.wgsl.slice(farAt)), 8, "the 8 car taps follow the sun filter");
  assert.doesNotMatch(off.wgsl, /0\.0625|0\.041666666666666664/);
  assert.notEqual(code(on.wgsl), code(off.wgsl));
});

// ---------------------------------------------------------------------------------------------------------------
// wetHi (#7919 m4, D6 A: TLX only): the film ripples, the pool is glassier, and the lit pass tags the puddle for
// the hi composite's sharp-vs-blurred SSR. Listed, never below APEX or on a phone. Without the flag the lit graph
// and both cache keys are today's (GLX and WGX keep today's wet road). Nothing here is a GPU pixel check.
// ---------------------------------------------------------------------------------------------------------------
test("wetHi is an APEX key with a Graphics details row; off below APEX and on a phone", () => {
  const { Q } = quality({ ...APEX_ON });
  assert.equal(Q.feature("wetHi"), true);
  assert.equal(Q.presetRule("wetHi"), "apex");
  assert.equal(Q.FEATURES.wetHi, undefined, "not a detail-level feature");
  assert.equal(Q.SHED_ORDER.includes("wetHi"), false);
  const ui = vm.createContext({});
  vm.runInContext(read("js/ui/desktop-graphics.js") + "\nthis.D = DesktopGraphics;", ui, { filename: absSrc("js/ui/desktop-graphics.js") });
  assert.equal(ui.D.shedText(["wetHi"]), "1 effect reduced to hold frame rate: Wet road detail.");
  for (const preset of ["low", "medium", "high", "ultra", "extreme"]) assert.equal(quality({ gfxPreset: preset }).Q.feature("wetHi"), false, preset);
  const phone = quality({ ...APEX_ON, gfxPhoneFeatureOverrides: { wetHi: true } }, { isMobile: true }, { "apex26.gfxx.wetHi": "1" }).Q;
  assert.equal(phone.feature("wetHi"), false);
  assert.equal(phone.supportsOption("wetHi"), false);
});

test("wetHi off builds today's lit shader under today's key; on ripples the film and glasses the pool under its own key", async (t) => {
  const absent = await litCloudWgsl(t, "absent", "wetHi"), again = await litCloudWgsl(t, "absent", "wetHi");
  const off = await litCloudWgsl(t, "off", "wetHi"), on = await litCloudWgsl(t, "on", "wetHi");
  const code = (w) => normWgsl(w).slice(normWgsl(w).indexOf("// codes"));
  assert.equal(normWgsl(off.wgsl), normWgsl(again.wgsl), "feature false matches a factory that never heard of the key");
  assert.equal(code(off.wgsl), code(absent.wgsl), "the executable section matches the first build too");
  assert.equal(off.key, "tlx-lit");
  assert.equal(on.key, "tlx-lit+wet", "a different program never shares a cache key");
  assert.match(on.wgsl, /0\.008\b/, "the glassier pool");
  assert.doesNotMatch(off.wgsl, /0\.008\b/);
  assert.notEqual(code(on.wgsl), code(off.wgsl));
});

// #11782 F3: the lit pass (ripples, glassier pool, puddle tag) and the post pass (the hi composite that reads the tag)
// gate wetHi through ONE predicate, TLXShaders.wetHiOn: APEX, not a phone. The post pass's real postCtx.wetHi is read
// off a live postChain build; the lit pass's from its program key, with the GLX façade's isMobile as tlx.js sets it.
async function postWetHi(t, isMobile) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const T = globalThis.TLXShaders, orig = T.post, prevQ = globalThis.GfxQuality;
  let seen = null;
  T.post = (...a) => { if (seen === null) seen = !!a[2].wetHi; return orig(...a); };
  globalThis.GfxQuality = { feature: (n) => n === "wetHi" };
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  let post;
  try {
    post = T.postChain(THREE, THREE.TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile, chunks: T.chunks(THREE, THREE.TSL),
      shadow: null, viz: null, ssrTag: true, softDest: () => null, wantSpatialUpscale: () => false, getPresentSize: () => [320, 180], sceneSamples: 0 });
  } finally {
    T.post = orig;
    if (prevQ === undefined) delete globalThis.GfxQuality; else globalThis.GfxQuality = prevQ;
    if (had) Object.defineProperty(globalThis, "localStorage", had); else delete globalThis.localStorage;
  }
  t.after(() => { if (post) post.dispose(); renderer.dispose(); });
  return seen;
}

test("wetHi: the lit pass and the post pass agree, on a phone (off) and off one (on), through TLXShaders.wetHiOn", async (t) => {
  const T = globalThis.TLXShaders, prevGLX = globalThis.GLX;
  assert.equal(typeof T.wetHiOn, "function");
  for (const isMobile of [false, true]) {
    globalThis.GLX = { isMobile };
    let lit;
    try { lit = (await litCloudWgsl(t, "on", "wetHi")).key === "tlx-lit+wet"; }
    finally { if (prevGLX === undefined) delete globalThis.GLX; else globalThis.GLX = prevGLX; }
    const post = await postWetHi(t, isMobile);
    assert.equal(post, lit, `isMobile ${isMobile}: post wetHi ${post}, lit wetHi ${lit}`);
    assert.equal(lit, !isMobile, `isMobile ${isMobile}: wetHi is APEX, not a phone`);
  }
});

// #13501 m3: every set("apex") above passes noReload, so the extreme↔apex reload decision never ran for APEX.
// The real GfxQuality with a RendererPicker.reloadSoon spy and a GRAPHICS button to read the note from.
function reloading({ race = false } = {}) {
  const data = { gfxPreset: "extreme" };
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; return true; },
    raw: () => null, rawSet() {} };
  const btn = { textContent: "" };
  const reloads = [];
  const document = { body: { dataset: race ? { race: "1" } : {} }, getElementById: (id) => (id === "pm-gfx" ? btn : null),
    addEventListener() {}, removeEventListener() {} };
  const ctx = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, GLX: { apexTier: true }, setTimeout() {},
    document, RendererPicker: { reloadSoon: () => reloads.push(1) } });
  vm.runInContext(read("js/perf/quality-preset.js") + "\nthis.GfxQuality = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
  const Q = ctx.GfxQuality;
  Q.set("extreme", { noReload: true });
  reloads.length = 0;
  // The note set() appended: the text after the label's last " — ".
  const note = () => btn.textContent.slice(btn.textContent.lastIndexOf(" — "));
  return { Q, btn, reloads, data, note };
}

test("desktop extreme→apex and apex→extreme request a reload; in a race they say it applies after one", () => {
  const h = reloading();
  assert.equal(h.Q.set("apex"), true);
  assert.equal(h.Q.current(), "apex");
  assert.equal(h.reloads.length, 1, "extreme→apex reloads on a desktop");
  assert.equal(h.note(), " — RELOADING…");
  assert.equal(h.Q.set("extreme"), true);
  assert.equal(h.reloads.length, 2, "apex→extreme reloads on a desktop");
  assert.deepEqual({ ...h.data }, { gfxPreset: "extreme", gfxApex: false });
  const r = reloading({ race: true });
  r.Q.set("apex");
  assert.equal(r.reloads.length, 0, "the race is not ended for a preset already live");
  assert.equal(r.note(), " — FULLY APPLIES AFTER A RELOAD");
  r.Q.set("extreme");
  assert.equal(r.reloads.length, 0);
  assert.equal(r.note(), " — FULLY APPLIES AFTER A RELOAD");
});
