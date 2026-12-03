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
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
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
  "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js", "js/render/three/tsl-lit.js"])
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
    post = T.postChain(THREE, THREE.TSL, { renderer, isMobile: false, chunks: T.chunks(THREE, THREE.TSL), shadow, viz: null,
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
