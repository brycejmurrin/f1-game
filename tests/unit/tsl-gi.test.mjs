// tsl-gi.js (the TLX desktop-tier post passes, docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md): the pure maths the
// shaders are built from, the tier plan against the real GfxQuality, the budgets against today's tsl-post constants,
// and the node graphs themselves on three r187 over the fake WebGL2 context (three's node builder generates GLSL for
// every pass; nothing is compiled by a driver and no pixel is checked — this is NOT evidence about a GPU).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";




function loadGi() {
  const ctx = vm.createContext({ window: {}, Math });
  vm.runInContext(read("js/render/three/tsl-gi.js"), ctx, { filename: absSrc("js/render/three/tsl-gi.js") });
  return ctx.window.TLXShaders.gi;
}
const GI = loadGi();
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// The real GfxQuality for a stored preset (and optional apex26.gfxx.* overrides), as quality-preset.js reads them.
function gfxQuality(preset, raw = {}, mobile = false) {
  const store = { get: (k, d) => (k === "gfxPreset" ? preset : d), raw: (k) => (k in raw ? raw[k] : null), set() {}, rawSet() {} };
  const ctx = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, GLX: mobile ? { isMobile: true } : undefined });
  vm.runInContext(read("js/perf/quality-preset.js") + "\nthis.GfxQuality = GfxQuality;", ctx);
  return ctx.GfxQuality;
}
function envFor(Q, extra) {
  return Object.assign({ detail: Q.detail(), need: (n) => Q.FEATURES[n] | 0, feature: (n) => Q.feature(n),
    webgpu: true, mobile: false, phys: false, hdr: true }, extra || {});
}

test("the hi budgets build on today's index 0", () => {
  const B = GI.BUDGET;
  assert.deepEqual([B.ssaoTaps[0], B.raySteps[0], B.rayLamps[0], B.ssrMarch[0], B.ssrRefine[0], B.ssrStep[0], B.ssrGrowth[0]],
    [8, 16, 6, 24, 4, 0.55, 1.16], "today's budgets (the built graph proves tsl-post.js matches, below)");
  // Every hi budget is at least today's, and the hi sample counts double.
  assert.equal(B.ssaoTaps[1], 2 * B.ssaoTaps[0]);
  assert.equal(B.raySteps[1], 2 * B.raySteps[0]);
  assert.equal(B.rayLamps[1], 12, "the god-ray CPU fill's nearest-12 (was cut to the 6-slot march)");
  assert.ok(B.ssrMarch[1] > B.ssrMarch[0] && B.ssrRefine[1] > B.ssrRefine[0]);
});

test("ssrHi march: a finer first step that still reaches past today's march", () => {
  const B = GI.BUDGET;
  const today = GI.marchReach(B.ssrStep[0], B.ssrGrowth[0], B.ssrMarch[0]);
  const hi = GI.marchReach(B.ssrStep[1], B.ssrGrowth[1], B.ssrMarch[1]);
  assert.ok(near(GI.marchReach(1, 1, 5), 5));
  assert.ok(today > 100 && today < 130, `today's reach ${today}`);
  assert.ok(hi >= today, `hi reach ${hi} >= ${today}`);
  assert.ok(B.ssrStep[1] < B.ssrStep[0] && B.ssrGrowth[1] < B.ssrGrowth[0], "finer steps near the receiver");
});

test("16-tap SSAO kernel: evenly spaced, alternating radii, balanced", () => {
  const k = GI.ssaoKernel(16);
  assert.equal(k.length, 16);
  let sx = 0, sy = 0;
  k.forEach(([x, y], i) => {
    const r = Math.hypot(x, y);
    assert.ok(near(r, i % 2 ? 0.55 : 1, 1e-5), `tap ${i} radius ${r}`);
    const a = Math.atan2(y, x), want = (i / 16) * Math.PI * 2;
    assert.ok(near(Math.cos(a), Math.cos(want), 1e-5) && near(Math.sin(a), Math.sin(want), 1e-5), `tap ${i} angle`);
    sx += x; sy += y;
  });
  assert.ok(Math.abs(sx) < 1e-4 && Math.abs(sy) < 1e-4, "no directional bias");
});

test("GTAO slice integral: open flat = 1, closed = 0, monotone in the horizon", () => {
  const H = Math.PI / 2;
  assert.ok(near(GI.gtaoSliceVis(0, -H, H, 1), 1, 1e-12), "unoccluded, normal toward the eye");
  assert.ok(near(GI.gtaoSliceVis(0, 0, 0, 1), 0, 1e-12), "both horizons on the normal: fully occluded");
  assert.ok(near(GI.gtaoSliceVis(0, -H, H, 0.5), 0.5, 1e-12), "scaled by the projected normal length");
  let prev = -1;
  for (let h = 0; h <= H + 1e-9; h += H / 16) {
    const v = GI.gtaoSliceVis(0, -h, h, 1);
    assert.ok(v >= prev - 1e-12, `vis rises as the horizon opens (h=${h})`);
    prev = v;
  }
  // A tilted normal: the open slice integrates to cos n + n sin n (the shader clamps vis to [0, 1]); closing the
  // horizons symmetrically about n only ever lowers it.
  for (const n of [-1.2, -0.4, 0.3, 1.1]) {
    assert.ok(near(GI.gtaoSliceVis(n, n - H, n + H, 1), Math.cos(n) + n * Math.sin(n), 1e-9), `n=${n}`);
    let last = Infinity;
    for (const t of [1, 0.9, 0.4, 0]) {
      const v = GI.gtaoSliceVis(n, n - t * H, n + t * H, 1);
      assert.ok(v >= -1e-9 && v <= last + 1e-9, `n=${n} t=${t} v=${v}`);
      last = v;
    }
  }
  assert.equal(GI.gtaoFalloff(0, 1), 1);
  assert.ok(near(GI.gtaoFalloff(1, 1), 0, 1e-12));
  assert.ok(near(GI.gtaoFalloff(0.385, 1), 1, 1e-9));
  assert.ok(GI.gtaoFalloff(0.7, 1) > 0 && GI.gtaoFalloff(0.7, 1) < 1);
});

test("bilateral denoise: the gaussian is normalised and depth edges are rejected", () => {
  const [g0, g1, g2] = GI.BILATERAL_G;
  assert.ok(near(g0 + 2 * g1 + 2 * g2, 1, 1e-9));
  assert.equal(GI.bilateralDepthW(0, -10), 1);
  assert.ok(GI.bilateralDepthW(0.05, -10) > 0.8, "same surface keeps its weight");
  assert.ok(GI.bilateralDepthW(3, -10) < 0.01, "a 3 m step at 10 m (car over road) is rejected");
  assert.ok(GI.bilateralDepthW(1, -100) > GI.bilateralDepthW(1, -5), "relative: far geometry tolerates more");
});

test("depth of field: CoC is zero at focus, grows both ways, clamps at maxPx", () => {
  const { aperture } = GI.DOF;
  assert.equal(GI.cocPx(6, 6, aperture, 10), 0);
  assert.ok(GI.cocPx(60, 6, aperture, 10) > GI.cocPx(12, 6, aperture, 10));
  assert.ok(GI.cocPx(1e6, 6, aperture, 10) <= 10 * aperture + 1e-9, "background tends to aperture * maxPx");
  assert.equal(GI.cocPx(0.5, 6, aperture, 10), 10, "near foreground clamps at maxPx");
  assert.equal(GI.cocPx(0, 6, aperture, 10), 0);
  assert.equal(GI.cocPx(5, 0, aperture, 10), 0);
  const k = GI.dofKernel(GI.BUDGET.dofTaps);
  assert.equal(k.length, 24);
  assert.ok(k.every(([x, y]) => Math.hypot(x, y) <= 1 + 1e-6), "inside the unit disc");
  const rs = k.map(([x, y]) => Math.hypot(x, y));
  assert.ok(rs.every((r, i) => i === 0 || r > rs[i - 1]), "radius increases along the spiral");
});

test("#14258 P3: closed-form view z equals viewPosNdc's z over a depth grid", () => {
  // A three-style perspective (column-major) and its inverse, as tlx-post.js setPersp fills ipZW = invProj (14, 11, 15).
  for (const [fov, aspect, n, f] of [[1, 2, 0.1, 1000], [0.6, 16 / 9, 0.05, 5000], [1.4, 1, 1, 50]]) {
    const t = 1 / Math.tan(fov / 2);
    const P = [t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0];
    // Inverse of that projection (closed form for a symmetric frustum).
    const ip = [aspect / t, 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, 0, 1 / P[14], 0, 0, -1, P[10] / P[14]];
    const ipZW = [ip[14], ip[11], ip[15]];
    for (let x = 0; x <= 1; x += 0.25) for (let y = 0; y <= 1; y += 0.25) for (let d = 0; d < 1; d += 1 / 64) {
      const nz = d * 2 - 1, nx = x * 2 - 1, ny = y * 2 - 1;
      // The full unproject viewPosNdc stands for: invProj * (nx, ny, nz, 1), then / w.
      const v = [0, 1, 2, 3].map((r) => ip[r] * nx + ip[4 + r] * ny + ip[8 + r] * nz + ip[12 + r]);
      const z = v[2] / v[3];
      assert.ok(near(GI.viewZ(ipZW, nz), z, Math.abs(z) * 1e-9 + 1e-9), `fov ${fov} d ${d}: ${GI.viewZ(ipZW, nz)} vs ${z}`);
    }
  }
});

test("autofocus: car taps win, else the centre, clamped to the lens range; the pull snaps on a cut", () => {
  assert.equal(GI.focusDistance([{ z: 5, car: true }, { z: 7, car: true }, { z: 90, car: false }], 40), 6);
  assert.equal(GI.focusDistance([{ z: 90, car: false }], 40), 40);
  assert.equal(GI.focusDistance([], 0), GI.FOCUS_MAX, "sky at the centre focuses at infinity");
  assert.equal(GI.focusDistance([{ z: 0.1, car: true }], 9), GI.FOCUS_MIN);
  assert.equal(GI.focusBlend(0.016, true), 1);
  assert.equal(GI.focusBlend(0, false), 1, "no elapsed time: first frame");
  const a = GI.focusBlend(0.016, false), b = GI.focusBlend(0.1, false);
  assert.ok(a > 0 && a < b && b < 1);
  assert.equal(GI.focusBlend(5, false), GI.focusBlend(0.25, false), "a long hitch does not overshoot");
});

test("motion blur velocity: shutter scale, max-length clamp, camera-cut reject", () => {
  const { shutter, maxLen, cutLen } = GI.MB;
  assert.deepEqual([...GI.mbVelocity(0, 0, shutter, maxLen, cutLen)], [0, 0]);
  const [vx, vy] = GI.mbVelocity(0.02, 0, shutter, maxLen, cutLen);
  assert.ok(near(vx, 0.02 * shutter) && vy === 0);
  const c = GI.mbVelocity(0.2, 0.1, shutter, maxLen, cutLen);
  assert.ok(near(Math.hypot(c[0], c[1]), maxLen, 1e-12), "long motion clamps to maxLen");
  assert.deepEqual([...GI.mbVelocity(0.3, 0, shutter, maxLen, cutLen)], [0, 0], "a cut blurs nothing");
});

test("SSGI accumulation: history clamped to the spatial neighbourhood, weight 0.9, reject = spatial-only", () => {
  const W = GI.GI_ACC.weight;
  assert.equal(W, 0.9);
  const lo = [0.1, 0.1, 0.1], hi = [0.3, 0.3, 0.3];
  const b = [...GI.historyBlend([0.2, 0.2, 0.2], [0.25, 0.25, 0.25], lo, hi, W, false)];
  assert.ok(b.every((v) => near(v, 0.25 * 0.9 + 0.2 * 0.1, 1e-12)), "inside the box: a plain 0.9 blend");
  const ghost = GI.historyBlend([0.2, 0.2, 0.2], [2, 0, 0.2], lo, hi, W, false);
  assert.ok(near(ghost[0], 0.3 * 0.9 + 0.02, 1e-12) && near(ghost[1], 0.1 * 0.9 + 0.02, 1e-12), "a stale bounce is clamped first");
  assert.deepEqual([...GI.historyBlend([0.2, 0.4, 0.6], [9, 9, 9], lo, hi, W, true)], [0.2, 0.4, 0.6], "disocclusion: this frame alone");
  // The ray budget: 4 rays a frame + the accumulate taps cost no more than today's 6 x 8 march, and a converged
  // history holds more rays than today's single frame does.
  const B = GI.BUDGET;
  assert.ok(B.ssgiRaysT * B.ssgiSteps + B.giAccTaps <= B.ssgiRays * B.ssgiSteps, "per-frame cost equal or lower");
  assert.ok(GI.giEffectiveRays(B.ssgiRaysT, W, 30) > 4 * B.ssgiRays, "accumulated rays after half a second");
  assert.equal(GI.giEffectiveRays(B.ssgiRaysT, W, 1), B.ssgiRaysT, "a reset frame is the spatial-only frame");
  const seen = new Set();
  for (let n = 0; n < 32; n++) {
    const [x, y] = GI.giPhase(n);
    assert.ok(x >= 0 && x < 64 && y >= 0 && y < 64);
    seen.add(x.toFixed(3) + "," + y.toFixed(3));
  }
  assert.equal(seen.size, 32, "every frame rotates the rays to new directions");
  // The shader's taps, counted from its source: depth, velocity, 3x3 current (centre + 8), history.
  const src = read("js/render/three/tsl-gi.js");
  const acc = src.slice(src.indexOf("function giAccPass("), src.indexOf("if (plan.ssgi) {"));
  const textual = (acc.match(/\.sample\(/g) || []).length;   // velocity, centre, the loop body once, history
  assert.equal(textual + 7 + 1, B.giAccTaps, "the loop body runs 8 times; depthAt is the 12th tap");
  assert.match(acc, /velRej.*lessThanEqual\(float\(96\)\)\.not\(\)/s, "#11008 G320: giAcc rejects absurd object motion");
});

test("build plan against the real GfxQuality: HIGH / phones / fixed targets build nothing", () => {
  for (const p of ["low", "medium", "high"]) assert.equal(GI.anyBuilt(GI.buildPlan(envFor(gfxQuality(p)))), false, p);
  assert.equal(GI.anyBuilt(GI.buildPlan(envFor(gfxQuality("extreme"), { mobile: true }))), false, "phone");
  assert.equal(GI.anyBuilt(GI.buildPlan(envFor(gfxQuality("extreme", {}, true)))), false, "GLX.isMobile: detail 0");
  assert.equal(GI.anyBuilt(GI.buildPlan(envFor(gfxQuality("extreme"), { phys: true }))), false, "fixed targets");
  assert.equal(GI.anyBuilt(GI.buildPlan({})), false, "no GfxQuality");
});

test("build plan: ULTRA builds the constants, EXTREME the features, CINEMA extras build with EXTREME", () => {
  const ultra = GI.buildPlan(envFor(gfxQuality("ultra")));
  assert.deepEqual(Object.keys(ultra).filter((k) => ultra[k]).sort(), ["raysHi", "ssaoHi"]);
  const ext = GI.buildPlan(envFor(gfxQuality("extreme")));
  assert.deepEqual(Object.keys(ext).filter((k) => ext[k]).sort(), [...GI.NAMES].sort());
  // TLX on WebGL2 stops at ULTRA (the design's carve-out); DoF needs the HDR chain.
  const gl = GI.buildPlan(envFor(gfxQuality("extreme"), { webgpu: false }));
  assert.deepEqual(Object.keys(gl).filter((k) => gl[k]).sort(), ["raysHi", "ssaoHi"]);
  assert.equal(GI.buildPlan(envFor(gfxQuality("extreme"), { hdr: false })).dof, false);
  // apex26.gfxx.<name>: 0 keeps one out on EXTREME, 1 forces one on below its level (the A/B).
  assert.equal(GI.buildPlan(envFor(gfxQuality("extreme", { "apex26.gfxx.gtao": "0" }))).gtao, false);
  const forced = GI.buildPlan(envFor(gfxQuality("high", { "apex26.gfxx.ssgi": "1" }), { webgpu: false }));
  assert.deepEqual(Object.keys(forced).filter((k) => forced[k]), ["ssgi"]);
});

test("live plan follows the governor's shed and the cinema flag", () => {
  const Q = gfxQuality("extreme");
  const built = GI.buildPlan(envFor(Q));
  let live = GI.livePlan(built, (n) => Q.feature(n));
  assert.equal(live.ssgi && live.gtao && live.ssrHi, true);
  assert.equal(live.dof || live.motionBlur, false, "DoF / motion blur only in CINEMA");
  Q.setCinema(true);
  live = GI.livePlan(built, (n) => Q.feature(n));
  assert.equal(live.dof && live.motionBlur, true);
  Q.setShed(1);   // SHED_ORDER sheds from the end: ssgi first
  live = GI.livePlan(built, (n) => Q.feature(n));
  assert.equal(live.ssgi, false);
  assert.equal(live.ssrHi, true);
  Q.setShed(Q.SHED_ORDER.length);
  live = GI.livePlan(built, (n) => Q.feature(n));
  for (const n of ["raysHi", "ssaoHi", "gtao", "ssrHi", "ssgi"]) assert.equal(live[n], false, n);
  assert.equal(GI.livePlan(built, () => { throw new Error("x"); }).gtao, false, "a throwing feature() is off");
  assert.equal(GI.livePlan(null, () => true).gtao, false);
});

// ---------------------------------------------------------------------------------------------------------------
// The real graphs: three r187 over the fake WebGL2 context, the same rig as tlx-webgpu-perf.test.mjs.
// ---------------------------------------------------------------------------------------------------------------
installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const VENDOR = "vendor/three-0.187.0/three.webgpu.min.js";
const THREE = await import(pathToFileURL(path.join(ROOT, VENDOR)).href);
const TSL = THREE.TSL;
for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js",
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-gi.js", "js/render/three/tsl-post.js", "js/render/three/tsl-aa.js",
  "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });

function withStore(ls, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true,
    value: { getItem: (k) => (k in ls ? ls[k] : null), setItem() {}, removeItem() {} } });
  try { return fn(); } finally { if (had) Object.defineProperty(globalThis, "localStorage", had); else delete globalThis.localStorage; }
}
async function rig(t, features, tsl = TSL, { webgpu = false, search = null, ...postOpts } = {}) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  if (webgpu) renderer.backend.isWebGPUBackend = true;   // the decisions only: rendering still uses fake WebGL2
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
  const identity = new THREE.Matrix4().elements;
  const shadow = { sunTex: new THREE.DepthTexture(1, 1), S: { enabled: true, lightVP: identity, lampLightVP: identity, lampArmed: false, lampIdx: -1 } };
  const T = globalThis.TLXShaders, orig = T.post;
  let P = null, photo = null, shaderWebgpu;
  T.post = (...a) => {
    shaderWebgpu = a[2].webgpu;
    P = orig(...a);
    const make = P.makePhotoFocus;
    P.makePhotoFocus = () => (photo = make());
    return P;
  };
  const Q = gfxQuality("high");
  const on = new Set(features);
  // detail 0 + per-name forcing: the plan builds exactly `features` (the apex26.gfxx.<name>=1 path, WebGL2 here).
  globalThis.GfxQuality = { detail: () => 0, FEATURES: Q.FEATURES, feature: (n) => on.has(n) };
  const mats = [];
  const hadLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  let post;
  try {
    if (search !== null) Object.defineProperty(globalThis, "location", { configurable: true, value: { search } });
    post = withStore({}, () => T.postChain(THREE, tsl, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: false,
      chunks: T.chunks(THREE, TSL), shadow, viz: null, ssrTag: true, softDest: () => null,
      wantSpatialUpscale: () => false, getPresentSize: () => [320, 180], sceneSamples: 0, ...postOpts }));
  } finally {
    T.post = orig;
    if (search !== null) {
      if (hadLocation) Object.defineProperty(globalThis, "location", hadLocation);
      else delete globalThis.location;
    }
  }
  post.resize(320, 180);
  t.after(() => { post.dispose(); renderer.dispose(); delete globalThis.GfxQuality; });
  const lights = new Float32Array(15 * 14);
  for (let i = 0; i < 14; i++) { lights[i * 15] = i; lights[i * 15 + 6] = 30; lights[i * 15 + 13] = 1; }
  const frame = { invProj: identity, proj: identity, invVP: identity, viewProj: identity, upVS: [0, 1, 0],
    eye: [0, 0, 0], sunDir: [0, 1, 0], sunColor: [1, 1, 1], sunVS: [0, 0, -1], time: 0, cloud: 0, lights };
  const opts = { ssao: 0.8, contact: 0.5, godray: 0.8, bloom: 0.5, reflect: 0.5, carReflect: 0.3, mist: 0.5, lampVol: 0.5 };
  return { P, post, fg, mats, present: (o, F = frame) => post.present(o || opts, F), on, shadow, photo: () => photo, frame, renderer, shaderWebgpu };
}

test("ordinary TLX photo frames probe scene depth once, keep it on zoom, and use DoF for capture", async (t) => {
  const h = await rig(t, []);
  const quiet = { flareMul: 0, carReflect: 0, bloom: 0 };
  assert.equal(h.P.gi, null, "this graphics preset has no cinema passes");
  assert.equal(h.post.photoFocusAvailable(), true);
  assert.equal(h.post.needsDepth(quiet, h.frame), false);
  h.present(quiet);
  assert.equal(h.photo(), null);
  assert.equal(h.post.needsDepth({ ...quiet, photoFocus: null }, h.frame), true);
  assert.equal(h.post.needsTag({ ...quiet, photoFocus: null }, h.frame), true);
  h.present({ ...quiet, photoFocus: null });
  const { focus, dof } = h.photo();
  h.renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  for (const pass of [focus, dof]) {
    const builder = new THREE.WGSLNodeBuilder(new THREE.QuadMesh(pass.mat), h.renderer);
    builder.camera = new THREE.PerspectiveCamera();
    builder.scene = new THREE.Scene();
    builder.build();
    assert.ok(builder.fragmentShader.length > 500, `${pass.mat.name} generates WGSL`);
  }
  assert.equal(focus.U.tapMode.value, 0);
  const pick = { x: 0.15, y: 0.82 }, picked = { ...quiet, photoFocus: pick };
  assert.equal(h.post.needsDepth(picked, h.frame), true);
  h.present(picked);
  assert.deepEqual(focus.U.focusUV.value.toArray(), [0.15, 0.82]);
  assert.equal(focus.U.tapMode.value, 1);
  assert.notEqual(focus.prevTex.value, dof.focusTex.value, "never read the texture being written");
  const depth = dof.focusTex.value;
  assert.notEqual(h.P.fxaa.tex.value, dof.src.value, "AA reads DoF output");
  assert.ok(h.post.captureTarget());
  h.post.resize(640, 360);
  h.present(picked);
  assert.equal(focus.U.tapMode.value, 2);
  assert.equal(focus.prevTex.value, depth, "resize retains the picked depth");
  h.present({ ...quiet, photoFocus: { ...pick } });
  assert.equal(focus.U.tapMode.value, 1, "retapping even the same UV samples a new surface depth");
  h.present({ ...quiet, photoFocus: null });
  assert.equal(focus.U.tapMode.value, 0);
  assert.equal(focus.U.blend.value, 1, "auto discards the manual lock immediately");
  h.present(picked, { ...h.frame, noEnv: true });
  assert.equal(dof.src.value, h.post.sceneTarget().texture, "garage keeps its direct scene colour before applying DoF");
  assert.ok(h.post.captureTarget(), "capture replays the garage resolve as well");
  h.post.endPhotoFocus();
  assert.equal(dof.src.value, dof.focusTex.value, "leaving the studio releases unneeded colour and focus targets");
});

// #6908: Free Camera's DoF sliders reach TLX's photo DoF. game.js presents dbgCam.dof as o.photoDof; free-cam.js writes
// it only with Depth focus On (#6445), so a frame without it runs no DoF. A Photo Studio focus wins over the sliders.
test("Free Camera DoF sliders drive the TLX photo DoF pass and its capture; no photoDof, no DoF", async (t) => {
  const h = await rig(t, []);
  const quiet = { flareMul: 0, carReflect: 0, bloom: 0 };
  const GIM = globalThis.TLXShaders.gi;
  h.present(quiet);
  assert.equal(h.photo(), null, "no slider DoF, no Photo Studio focus: the photo optics are never built");
  assert.equal(h.post.needsDepth({ ...quiet, photoDof: { focus: 0.4, blur: 0.01 } }, h.frame), false, "under 2% blur is no pass");
  const slid = { ...quiet, photoDof: { focus: 0.4, blur: 0.5 } };
  assert.equal(h.post.needsDepth(slid, h.frame), true, "the slider DoF reads scene depth");
  h.present(slid);
  const { focus, dof } = h.photo();
  assert.equal(h.P.fxaa.tex.value === dof.src.value, false, "the slider frame runs the DoF pass: AA reads its output");
  const metres = Math.pow(GIM.FOCUS_MAX, 0.4);
  assert.ok(Math.abs(focus.U.fixed.value - metres) < 1e-3, "DoF FOCUS 40% is the fixed focus distance " + metres.toFixed(2) + " m");
  assert.ok(Math.abs(dof.U.aperture.value - GIM.DOF.aperture) < 1e-6, "DoF BLUR 50% is the shipped aperture");
  assert.equal(focus.U.tapMode.value, 0, "no tap: the fixed distance decides");
  h.present({ ...quiet, photoDof: { focus: 1, blur: 1 } });
  assert.ok(Math.abs(focus.U.fixed.value - GIM.FOCUS_MAX) < 1e-3, "FOCUS 100% is the far limit");
  assert.ok(Math.abs(dof.U.aperture.value - 2 * GIM.DOF.aperture) < 1e-6, "BLUR 100% doubles the aperture");
  // Capture path: renderCaptureFrame re-presents through the same opts at the capture size; the capture target replays
  // the AA resolve that reads the DoF output, so the slider look is in the saved image.
  h.post.resize(640, 360);
  h.present(slid);
  assert.ok(Math.abs(focus.U.fixed.value - metres) < 1e-3, "the capture-size frame keeps the slider focus");
  assert.ok(Math.abs(dof.U.aperture.value - GIM.DOF.aperture) < 1e-6, "and the slider blur");
  assert.ok(Math.abs(dof.U.maxPx.value - GIM.DOF.maxPx1080 * 360 / 1080) < 1e-6, "blur radius scales with the capture height");
  assert.notEqual(h.P.fxaa.tex.value, dof.src.value, "AA (and so the capture) reads the DoF output");
  assert.ok(h.post.captureTarget(), "the capture replays that resolve");
  h.present({ ...slid, photoFocus: { x: 0.2, y: 0.7 } });
  assert.equal(focus.U.fixed.value, 0, "a Photo Studio tap wins over the sliders");
  assert.ok(Math.abs(dof.U.aperture.value - GIM.DOF.aperture) < 1e-6, "and keeps the shipped aperture");
  focus.U.fixed.value = -1; dof.U.aperture.value = -1;   // sentinels: a DoF pass would overwrite both
  for (const off of [{ ...quiet, photoDof: null }, quiet, { ...quiet, photoDof: { focus: 0.4, blur: 0 } }]) {
    h.present(off);
    assert.equal(focus.U.fixed.value, -1, "Depth focus Off (no photoDof) or 0% blur: no DoF runs");
    assert.equal(dof.U.aperture.value, -1);
  }
});

// A numeric reading of a built TSL node (three r187 node types) for the few node kinds the budget graphs use;
// `leaf(node)` answers the graph's inputs. The budget test asserts what the built post graph computes.
const OPS = { "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, ">": (a, b) => +(a > b) };
function tslEval(n, leaf = () => undefined) {
  const v = leaf(n);
  if (v !== undefined) return v;
  switch (n.type) {
    case "ConstNode": return n.value;
    case "VarNode": case "ConvertNode": return tslEval(n.node, leaf);
    case "ConditionalNode": return tslEval(n.condNode, leaf) ? tslEval(n.ifNode, leaf) : tslEval(n.elseNode, leaf);
    case "OperatorNode": return OPS[n.op](tslEval(n.aNode, leaf), tslEval(n.bNode, leaf));
    case "MathNode": if (n.method === "cos" || n.method === "sin") return Math[n.method](tslEval(n.aNode, leaf));
  }
  throw new Error(`tslEval: no reading for ${n.type} ${n.op || n.method || ""}`);
}
const kidsOf = (n) => ["aNode", "bNode", "node"].map((k) => n[k]).filter((x) => x && typeof x === "object");
const findIn = (n, pred) => (pred(n) ? n : kidsOf(n).reduce((hit, k) => hit || findIn(k, pred), null));

test("index 0 of every budget is what today's built post graph computes (tsl-post.js)", async (t) => {
  // Record what the post chain builds: every select (with its result), the Loop nest around each sun-shadow tap, and
  // the SSAO kernel rotations. Pass-through: the built programs are unchanged.
  const sel = [], vec2s = [], sunTaps = [], X = Object.assign({}, TSL);
  X.select = (...a) => { const r = TSL.select(...a); sel.push(r); return r; };
  X.vec2 = (...a) => { const r = TSL.vec2(...a); if (a.length === 2) vec2s.push(a); return r; };
  // Loop and If bodies run when three builds them, not when they are declared: each carries the Loop nest it was
  // declared in, so a tap knows the loop bounds around it.
  let nest = [];
  const scoped = (fn, inner) => (...a) => {
    const body = a[a.length - 1], outer = nest, mine = inner(a, outer);
    a[a.length - 1] = (...b) => { const prev = nest; nest = mine; try { return body(...b); } finally { nest = prev; } };
    return fn(...a);
  };
  X.Loop = scoped(TSL.Loop, (a, outer) => [...outer, tslEval(a[0].end)]);
  X.If = scoped(TSL.If, (a, outer) => outer);
  let sunTex = null;
  X.texture = (tex, ...r) => { if (tex && tex === sunTex) sunTaps.push(nest.join("/")); return TSL.texture(tex, ...r); };
  const h = await rig(t, [], X);
  sunTex = h.shadow.sunTex;
  h.present();
  const B = GI.BUDGET;
  // God-rays: the sun march runs B.raySteps[0] steps, and the pass carries B.rayLamps[0] lamp slots.
  assert.deepEqual([...new Set(sunTaps)], [String(B.raySteps[0])], "the sun shadow tap sits in a 16-step march");
  assert.equal(h.P.godray.maxLights, B.rayLamps[0]);
  assert.equal(h.P.godray.mat.customProgramCacheKey(), "tlx-post-godray");
  // SSAO: the taps the kernel loop builds (each tap's rotation at angle 0 is its kernel vector).
  const kernels = new Map();
  for (const a of vec2s) {
    const cos = a.every((x) => x && x.type === "OperatorNode") && findIn(a[0], (n) => n.type === "MathNode" && n.method === "cos");
    if (!cos) continue;
    const ang = cos.aNode, k = a.map((x) => tslEval(x, (n) => (n.id === ang.id ? 0 : undefined)));
    if (!kernels.has(ang.id)) kernels.set(ang.id, []);
    kernels.get(ang.id).push(k);
  }
  const sizes = [...new Set([...kernels.values()].map((k) => k.length))];
  assert.deepEqual(sizes, [B.ssaoTaps[0]], "every SSAO term (the pass and the god-ray fold) builds 8 taps");
  for (const k of kernels.values()) for (const [x, y] of k) assert.ok(near(Math.hypot(x, y), 1, 1e-4), `unit tap ${x},${y}`);
  // SSR: the per-quality ladders on the road budget (quality 0 full, 1 medium, 2 low), read off the selects that
  // branch on the SSR quality var; quality 0 is the budget's index 0.
  const qU = h.P.composite.U.ssrQuality.id;
  const qVar = sel.map((r) => r.condNode && r.condNode.aNode).find((n) => n && n.type === "VarNode" && n.node.type === "ConditionalNode"
    && n.node.elseNode.id === qU);
  assert.ok(qVar, "the SSR march's quality var (a car-dominant pixel's 0, else the ssrQuality uniform)");
  const seen = new Set(), ladders = [];
  for (const r of sel) {
    if (seen.has(r.id) || !r.condNode || !r.condNode.aNode || r.condNode.aNode.id !== qVar.id || r.elseNode.type !== "ConditionalNode") continue;
    seen.add(r.id);
    ladders.push([0, 1, 2].map((q) => +tslEval(r, (n) => (n.id === qVar.id ? q : undefined)).toFixed(6)));
  }
  assert.deepEqual([...new Set(ladders.map(String))], ["24,16,8", "4,2,1", "1.16,1.22,1.5", "0.55,0.75,1.4"],
    "march steps, refine steps, step growth, first step at quality 0 / 1 / 2");
  assert.deepEqual([ladders[0][0], ladders[1][0], ladders[2][0], ladders[3][0]], [B.ssrMarch[0], B.ssrRefine[0], B.ssrGrowth[0], B.ssrStep[0]]);
});

test("no desktop extra: today's material set, no hi state", async (t) => {
  const h = await rig(t, []);
  assert.equal(h.post.state().hi, null);
  assert.equal(h.P.ssaoHi, null); assert.equal(h.P.godrayHi, null); assert.equal(h.P.gi, null);
  assert.equal(h.P.composite.matHi, undefined);
  h.present();
  assert.equal(h.post.state().blocks.ssao, true);
});

test("every desktop extra builds and runs through three's node builder (GLSL generated, no throw)", async (t) => {
  const h = await rig(t, ["ssaoHi", "raysHi", "gtao", "ssrHi", "ssgi", "dof", "motionBlur"]);
  const st0 = h.post.state();
  assert.ok(st0.hi && st0.hi.built.gtao && st0.hi.built.dof, "built");
  assert.ok(h.P.ssaoHi && h.P.godrayHi && h.P.gi.gtao && h.P.gi.ssgi && h.P.gi.dof && h.P.gi.motionBlur);
  assert.equal(h.P.godrayHi.maxLights, 12);
  const before = h.fg.shaders ? h.fg.shaders.length : 0;
  // three reports a node-build problem through console.error / warn and carries on: none may appear.
  const said = [], ce = console.error, cw = console.warn;
  console.error = (...a) => said.push(a.join(" ")); console.warn = (...a) => said.push(a.join(" "));
  try { for (let i = 0; i < 3; i++) h.present(); } finally { console.error = ce; console.warn = cw; }
  assert.deepEqual(said, [], "three logged nothing while building and drawing the extras");
  const st = h.post.state();
  assert.deepEqual(st.hi.ran, { aoHi: 2, rays: 1, gi: true, ssrHi: true, dof: true, mblur: true });
  assert.equal(st.hi.aoFull, true, "GTAO runs at the full post size");
  assert.equal(st.blocks.ssao, true);
  if (h.fg.shaders) {
    const src = h.fg.shaders.slice(before).join("\n");
    assert.ok(src.length > 0, "three generated shader source for the passes");
    assert.match(src, /acos/, "the GTAO horizon integral reached the generated GLSL");
  }
  // GTAO shed -> the 16-tap SSAO; both shed -> today's half-res pass (live plan re-read on its cadence).
  h.on.delete("gtao");
  for (let i = 0; i < 17; i++) h.present();
  assert.equal(h.post.state().hi.ran.aoHi, 1);
  for (const n of ["ssaoHi", "raysHi", "ssrHi", "ssgi", "dof", "motionBlur"]) h.on.delete(n);
  for (let i = 0; i < 17; i++) h.present();
  const off = h.post.state();
  assert.deepEqual(off.hi.ran, { aoHi: 0, rays: 0, gi: false, ssrHi: false, dof: false, mblur: false });
  assert.equal(off.hi.aoFull, false, "the AO pair is back at half size");
  assert.equal(h.P.composite.mat, h.P.composite.matBase, "today's composite program");
  for (let i = 0; i < 9; i++) h.present();
  assert.deepEqual(h.post.state().hi.held, { gi: false, cine: false, focus: false }, "shed extras free their targets");
});

test("WebGL2 (forced extras): no velocity attachment, no SSGI accumulation, no AgX: today's two attachments", async (t) => {
  const h = await rig(t, ["ssgi", "motionBlur"]);
  h.present();
  const st = h.post.state();
  assert.equal(st.attachments, 2);
  assert.deepEqual(st.motion, { velocity: false, taaVel: false, mblurVel: false, agx: false, giAcc: null });
  assert.equal(h.P.gi.ssgi.mat.customProgramCacheKey(), "tlx-gi-ssgi", "today's 6-ray pass");
  assert.equal(h.P.gi.motionBlur.mat.customProgramCacheKey(), "tlx-gi-mblur");
  assert.equal(h.post.velocityOn(), false);
});

test("#16056 SSGI history depth: a car keeping pace with the camera keeps its history, a static disocclusion does not", () => {
  const wCur = 6, wPrev = 6 + 80 / 60, R = GI.historyDepthRejected;   // 80 m/s at 60 Hz
  assert.equal(R(wCur, wPrev, wCur, 20), false, "rides with the camera");
  assert.equal(R(40, wPrev, wCur, 20), true, "the background it uncovered");
  assert.equal(R(wCur, wPrev, wCur, 0), true, "a static pixel: the car that stood there is not its history");
  assert.equal(R(wPrev, wPrev, wCur, 0), false, "the static world");
  assert.equal(R(wCur, -1, wCur, 20), true, "behind the old camera");
});

test("velocity + SSGI accumulation + per-object motion blur graphs build and generate (GLSL)", () => {
  const T = globalThis.TLXShaders;
  const fg = makeFakeGL(64, 32);
  const tex = () => new THREE.RenderTarget(64, 32).texture;
  const base = { chunks: T.chunks(THREE, TSL), blackTex: tex(), whiteTex: tex(), sceneTex: tex(), sceneDepthTex: tex(),
    sceneTagTex: tex(), trackMaterial: () => {}, ownTexture: () => {}, hi: { ssgi: true, motionBlur: true } };
  const P = T.post(THREE, TSL, { ...base, velTex: tex(), giTemporal: true });
  assert.equal(P.gi.ssgi.mat.customProgramCacheKey(), "tlx-gi-ssgi-t");
  assert.ok(P.gi.ssgi.U.phase, "the per-frame ray rotation");
  assert.ok(P.gi.giAcc && P.gi.giAcc.velocity && P.gi.giAcc.mat.customProgramCacheKey() === "tlx-gi-ssgi-acc");
  assert.ok(P.gi.motionBlur.velocity && P.gi.motionBlur.mat.customProgramCacheKey() === "tlx-gi-mblur-v");
  const camOnly = T.post(THREE, TSL, { ...base, giTemporal: true });
  assert.equal(camOnly.gi.giAcc.velocity, false, "no attachment: camera reprojection");
  assert.equal(camOnly.gi.motionBlur.mat.customProgramCacheKey(), "tlx-gi-mblur", "no attachment: today's motion blur");
  const off = T.post(THREE, TSL, base);
  assert.equal(off.gi.giAcc, undefined, "no giTemporal: no accumulation pass");
  return (async () => {
    const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
    await renderer.init();
    try {
      const spans = [];
      for (const m of [P.gi.ssgi.mat, P.gi.giAcc.mat, P.gi.motionBlur.mat, camOnly.gi.giAcc.mat]) {
        const b = new THREE.GLSLNodeBuilder(new THREE.QuadMesh(m), renderer);
        b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
        assert.ok(b.fragmentShader.length > 500, `${m.customProgramCacheKey()} generated`);
        spans.push((b.fragmentShader.match(/clamp\( ?\w+\.[aw], min\(/g) || []).length);
      }
      assert.deepEqual(spans, [0, 1, 0, 0], "#16056: only the velocity accumulate widens the depth test");
    } finally { renderer.dispose(); }
  })();
});

test("the chain on (faked) native WebGPU: a velocity attachment, accumulation that resets on a teleport and a resize", async (t) => {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  renderer.backend.isWebGPUBackend = true;   // the decisions only: three still drives the fake WebGL2 context
  const identity = new THREE.Matrix4().elements;
  const shadow = { sunTex: new THREE.DepthTexture(1, 1), S: { enabled: true, lightVP: identity, lampLightVP: identity, lampArmed: false, lampIdx: -1 } };
  const Q = gfxQuality("high"), on = new Set(["ssgi", "motionBlur"]);
  globalThis.GfxQuality = { detail: () => 2, FEATURES: Q.FEATURES, feature: (n) => on.has(n) };
  const T = globalThis.TLXShaders;
  const post = withStore({ "apex26.tlxAgx": "1" }, () => T.postChain(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: false,
    chunks: T.chunks(THREE, TSL), shadow, viz: null, ssrTag: true, traa: true, softDest: () => null,
    wantSpatialUpscale: () => false, getPresentSize: () => [320, 180], sceneSamples: 0 }));
  t.after(() => { post.dispose(); renderer.dispose(); delete globalThis.GfxQuality; });
  post.resize(320, 180);
  const frame = { invProj: identity, proj: identity, invVP: identity, viewProj: identity, upVS: [0, 1, 0],
    eye: [0, 0, 0], sunDir: [0, 1, 0], sunColor: [1, 1, 1], sunVS: [0, 0, -1], time: 0, cloud: 0 };
  const opts = { ssao: 0.8, bloom: 0.5, reflect: 0.5 };
  const tex = post.sceneTarget().textures;
  assert.deepEqual(tex.map((x) => x.name), ["output", "ssrTag", "velocity"]);
  assert.equal(tex[2].format, THREE.RGFormat); assert.equal(tex[2].type, THREE.HalfFloatType);
  assert.equal(post.velocityOn(), true);
  for (let i = 0; i < 4; i++) post.present(opts, frame);
  let m = post.state().motion;
  assert.equal(post.state().attachments, 3);
  assert.deepEqual([m.velocity, m.taaVel, m.mblurVel, m.agx], [true, true, true, true]);
  assert.deepEqual([m.giAcc.frames, m.giAcc.resets, m.giAcc.held, m.giAcc.velocity], [4, 1, true, true], "one reset: the first frame");
  post.present(opts, { ...frame, eye: [0, 0, 50] });
  assert.equal(post.state().motion.giAcc.resets, 2, "a teleport resets the accumulation");
  post.present(opts, { ...frame, eye: [0, 0, 50] });
  assert.equal(post.state().motion.giAcc.resets, 2, "a still frame after it accumulates");
  post.resize(160, 90);
  post.present(opts, { ...frame, eye: [0, 0, 50] });
  assert.equal(post.state().motion.giAcc.resets, 3, "a resize resets it");
  assert.equal(post.setAgx(false), true, "the writer reports this chain's state (the flag is read once at build)");
});

const VELOCITY_LAB = "?lab=ssrReceiverEarly,velocityStoreDiscard";
const QUIET_POST = { bloom: 0, reflect: 0, carReflect: 0, flareMul: 0 };
function velocityFrame(h, F = h.frame) {
  const rt = h.post.sceneTarget();
  h.post.depthBegin(QUIET_POST, F);
  const mask = rt.apexDiscardColor | 0;
  h.post.depthEnd();
  assert.equal((rt.apexDiscardColor | 0) & 4, 0, "the per-pass hint clears");
  h.present(QUIET_POST, F);
  return { mask, ...h.post.state() };
}

test("velocity store lab switches only the store when a single-sample frame upscales instead of using TRAA", async (t) => {
  let upscale = true;
  const opts = { webgpu: true, traa: true, wantSpatialUpscale: () => upscale };
  const shipped = await rig(t, [], TSL, opts);
  assert.equal(shipped.shaderWebgpu, true, "TSL receives the renderer's WebGPU decision");
  assert.equal(velocityFrame(shipped).mask, 2, "default discards only the unused tag");
  assert.deepEqual(shipped.post.state().velocityStore, { on: false, discards: 0 });
  const lab = await rig(t, [], TSL, { ...opts, search: VELOCITY_LAB });
  const tex = lab.post.sceneTarget().textures[2];
  const scaled = velocityFrame(lab);
  assert.equal(scaled.mask, 6, "discard tag and unused velocity");
  assert.equal(scaled.blocks.sgsr, true);
  assert.equal(scaled.aa.taa, false);
  assert.deepEqual(scaled.velocityStore, { on: true, discards: 1 });
  assert.equal(lab.post.sceneTarget().textures[2], tex, "MRT still writes the same texture");
  await lab.post.warm(QUIET_POST, lab.frame);
  assert.equal(lab.post.state().velocityStore.discards, 1, "program warm does not arm a velocity discard");
  upscale = false;
  const temporal = velocityFrame(lab);
  assert.equal(temporal.mask, 2, "TRAA needs velocity again");
  assert.equal(temporal.aa.taa, true);
  assert.equal(temporal.velocityStore.discards, 1);
});

test("velocity store lab retains live GI and motion blur readers and protected paths", async (t) => {
  const opts = { webgpu: true, traa: true, search: VELOCITY_LAB, wantSpatialUpscale: () => true };
  const gi = await rig(t, ["ssgi"], TSL, opts);
  const withGi = velocityFrame(gi);
  assert.equal(withGi.motion.giAcc.velocity, true);
  assert.equal(withGi.hi.ran.gi, true);
  assert.equal(withGi.mask & 4, 0);
  const withoutGi = velocityFrame(gi, { ...gi.frame, invVP: null });
  assert.equal(withoutGi.mask & 4, 4, "spatial GI without matrices cannot run the velocity-reading accumulate pass");
  assert.equal(velocityFrame(gi, { ...gi.frame, invProj: null }).mask & 4, 4, "no GI without its projection matrix");
  const blur = await rig(t, ["motionBlur"], TSL, opts);
  const withBlur = velocityFrame(blur);
  assert.equal(withBlur.hi.ran.mblur, true);
  assert.equal(withBlur.motion.mblurVel, true);
  assert.equal(withBlur.mask & 4, 0);
  assert.equal(velocityFrame(blur, { ...blur.frame, noEnv: true }).mask & 4, 0, "garage remains protected");
  for (const [label, extra] of [["WebGL2", { webgpu: false }], ["MSAA", { sceneSamples: 4 }],
    ["debug viz", { viz: "scene" }], ["colour hint off", { tagDiscard: false }]]) {
    const h = await rig(t, [], TSL, { ...opts, ...extra });
    assert.equal(h.shaderWebgpu, extra.webgpu !== false, label);
    assert.equal(velocityFrame(h).mask & 4, 0, label);
    assert.equal(h.post.state().velocityStore.discards, 0, label);
  }
});

// #14265 (#14258 P2): the composite packs the car tag into its output alpha on a motion-blur frame, so each blur step
// is ONE texture read (colour + car-ness) instead of two. Counted in three's generated GLSL: depth + centre + mbTaps
// (+ the velocity attachment); before the change the camera pass was 3 + 2 x mbTaps = 27.
test("#14265 motion blur: mbTaps 12, one texture read per step (generated GLSL)", async () => {
  const T = globalThis.TLXShaders;
  const fg = makeFakeGL(64, 32);
  const tex = () => new THREE.RenderTarget(64, 32).texture;
  const base = { chunks: T.chunks(THREE, TSL), blackTex: tex(), whiteTex: tex(), sceneTex: tex(), sceneDepthTex: tex(),
    sceneTagTex: tex(), trackMaterial: () => {}, ownTexture: () => {}, hi: { motionBlur: true } };
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  try {
    for (const [extra, vel] of [[{}, 0], [{ velTex: tex() }, 1]]) {
      const M = T.post(THREE, TSL, { ...base, ...extra }).gi.motionBlur;
      const b = new THREE.GLSLNodeBuilder(new THREE.QuadMesh(M.mat), renderer);
      b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
      const reads = (b.fragmentShader.match(/\btexture\w*\s*\(/g) || []).length;
      // mbTaps 12 is pinned too: a tap cut is a look change, measure before/after first (#14265).
      assert.deepEqual({ taps: GI.BUDGET.mbTaps, velocity: M.velocity, reads }, { taps: 12, velocity: !!vel, reads: 14 + vel },
        `${M.mat.customProgramCacheKey()}: depth + centre + one read per step`);
    }
  } finally { renderer.dispose(); }
});

test("#14265 the composite writes the car tag into alpha only on frames motion blur reads and rewrites it", async (t) => {
  const h = await rig(t, ["motionBlur"]);
  const U = h.P.composite.U;
  assert.equal(U.tagA.value, 0, "off until a motion-blur frame");
  h.present();
  assert.equal(h.post.state().hi.ran.mblur, true);
  assert.equal(U.tagA.value, 1, "motion blur ran: the composite alpha is the tag");
  h.present(undefined, { ...h.frame, invVP: null });
  assert.equal(h.post.state().hi.ran.mblur, false);
  assert.equal(U.tagA.value, 0, "no reprojection, no blur: alpha stays 1");
  h.on.delete("motionBlur");
  for (let i = 0; i < 17; i++) h.present();
  assert.equal(U.tagA.value, 0, "motion blur shed: alpha stays 1");
  // Nothing downstream reads that alpha as opacity: the blur writes 1 and reads it as the tag; the resolves read rgb.
  const post = read("js/render/three/tsl-post.js"), aa = read("js/render/three/tsl-aa.js");
  // The swizzle right after each read's balanced call: `tex.sample(TL(p)).rgb` -> "rgb".
  const swizzles = (src, re) => [...src.matchAll(re)].map((m) => {
    let i = m.index + m[0].length, depth = 1;
    for (; depth > 0 && i < src.length; i++) depth += src[i] === "(" ? 1 : src[i] === ")" ? -1 : 0;
    return (/^\.(\w+)/.exec(src.slice(i)) || [null, ""])[1];
  });
  const fx = swizzles(post, /fxaaTex\.sample\(/g), sg = swizzles(post, /sgsrTex\.sample\(/g);
  const ta = swizzles(aa, /curT\.sample\(|sampleColor\(curT/g);
  const kinds = (a) => (a.length ? [...new Set(a)].sort() : ["none found"]);
  assert.deepEqual({ fxaa: kinds(fx), sgsr: kinds(sg), taa: kinds(ta) }, { fxaa: ["rgb"], sgsr: ["g", "rgb"], taa: ["rgb"] },
    "every resolve read of the composite output takes rgb (SGSR luma: g), never alpha");
});

// #14444: the generated GLSL of post-pass materials, and its if / else blocks as { cond, body, other, at, end }.
async function glslOf(hi, pick) {
  const T = globalThis.TLXShaders, fg = makeFakeGL(64, 32);
  const tex = () => new THREE.RenderTarget(64, 32).texture;
  const P = T.post(THREE, TSL, { chunks: T.chunks(THREE, TSL), blackTex: tex(), whiteTex: tex(), sceneTex: tex(), sceneDepthTex: tex(),
    sceneTagTex: tex(), velTex: tex(), giTemporal: true, trackMaterial: () => {}, ownTexture: () => {}, hi });
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  try {
    return pick(P).map((m) => {
      const b = new THREE.GLSLNodeBuilder(new THREE.QuadMesh(m), renderer);
      b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
      return b.fragmentShader.slice(b.fragmentShader.indexOf("void main()"));
    });
  } finally { renderer.dispose(); }
}
function blocksOf(src) {
  const close = (i) => { let d = 1; for (; d > 0; i++) d += src[i] === "{" ? 1 : src[i] === "}" ? -1 : 0; return i; };
  return [...src.matchAll(/if \((.*)\) \{/g)].map((m) => {
    const open = m.index + m[0].length, end = close(open), els = /^\s*else \{/.exec(src.slice(end));
    const from = els ? end + els[0].length : end, to = els ? close(from) : end;
    return { cond: m[1], body: src.slice(open, end), other: els ? src.slice(from, to) : "", at: m.index, end: to };
  });
}
// Counts calls in the GENERATED program (what the driver runs), not in our source.
const calls = (fn) => (glsl) => glsl.split(` ${fn}(`).length - 1;
const implicitReads = calls("texture"), lodReads = calls("textureLod");
const UNIFORM_ON = /^\s*\(\s*nodeUniform\d+ > 0\.5\s*\)\s*$/;

test("#14444 P1: a full-size AO target takes ONE composite read, a half-size one the depth-aware upsample", async () => {
  const [base, hi] = await glslOf({ gtao: true, ssgi: true }, (P) => [P.composite.matBase, P.composite.matHi]);
  // The upsample: 4 depth + 4 x (godray alpha | AO) reads; today's composite reads its own centre depth there too.
  for (const [name, src, slow] of [["base", base, 13], ["hi", hi, 12]]) {
    const hit = blocksOf(src).filter((b) => UNIFORM_ON.test(b.cond) && implicitReads(b.body) === 1 && implicitReads(b.other) === slow);
    assert.equal(hit.length, 1, `${name}: one branch on a uniform alone (implicit sampling stays legal), 1 read or ${slow}`);
  }
  // No full-size AO pass built: neither the branch nor a new program key.
  const [plain] = await glslOf({ ssrHi: true }, (P) => {
    assert.equal(P.composite.matBase.customProgramCacheKey(), "tlx-post-comp");
    return [P.composite.matBase];
  });
  assert.equal(implicitReads(base) - implicitReads(plain), 1, "the full-size tap is the only difference");
});

test("#14444 P1: aoFull follows the AO target's real size, off for the half-size and the folded AO", async (t) => {
  const h = await rig(t, ["gtao", "ssaoHi"]);
  const U = h.P.composite.U;
  h.present();
  assert.deepEqual([h.post.state().hi.ran.aoHi, U.aoFull.value, U.aoTexel.value.x], [2, 1, 1 / 320], "GTAO, full size");
  h.present({ ssao: 0, godray: 0.8 });
  assert.equal(U.aoFull.value, 0, "no AO this frame");
  h.on.delete("gtao");
  for (let i = 0; i < 17; i++) h.present();
  assert.deepEqual([h.post.state().hi.ran.aoHi, U.aoFull.value], [1, 1], "16-tap SSAO, full size");
  h.on.delete("ssaoHi");   // the governor's shed: the tier is unchanged, the target is half size
  for (let i = 0; i < 17; i++) h.present({ ssao: 0.8 });
  assert.deepEqual([U.aoAlpha.value, U.aoFull.value, U.aoTexel.value.x], [0, 0, 1 / 160], "half-size AO in its own target");
  h.present();
  assert.deepEqual([U.aoAlpha.value, U.aoFull.value], [1, 0], "AO folded into the god-ray target");
});

test("#14444 P2: the SSGI upsample skips sky and its taps are explicit level 0", async () => {
  const sky = GI.GI_ACC.skyD;
  assert.equal(sky, 0.999999, "not 0.99999: that is under 1 km away and would catch real geometry");
  const [hi] = await glslOf({ gtao: true, ssgi: true }, (P) => [P.composite.matHi]);
  // The shared centre depth is read when SSGI runs OR a half-size AO upsample needs it (else it would read as sky).
  const shared = blocksOf(hi).filter((b) => /> 0\.5 \) \|\| \( \w+ && \( nodeUniform\d+ < 0\.5 \) \)/.test(b.cond));
  assert.deepEqual(shared.map((b) => implicitReads(b.body)), [1], "giOn or (AO live and not full size): one depth read");
  const up = blocksOf(hi).filter((b) => b.cond.includes(`< ${sky}`) && b.cond.includes("> 0.5"));
  assert.equal(up.length, 1, "one gate: giOn and not sky");
  assert.deepEqual([implicitReads(up[0].body), lodReads(up[0].body)], [0, 8], "4 depth + 4 GI, the centre depth is shared");
});

test("#14444 P3: the bilateral blurs and the accumulate pass return their own value at sky depth", async () => {
  const srcs = await glslOf({ gtao: true, ssgi: true }, (P) => [P.gi.gtaoH, P.gi.gtaoV, P.gi.giH, P.gi.giV, P.gi.giAcc].map((x) => x.mat));
  // Reads inside the gate: 4 depth + 4 colour; velocity + 8 neighbours + history.
  srcs.forEach((src, i) => {
    const gate = blocksOf(src).filter((b) => b.cond.includes(`< ${GI.GI_ACC.skyD}`));
    assert.equal(gate.length, 1, `pass ${i}: one sky gate`);
    const outside = src.slice(0, gate[0].at) + src.slice(gate[0].end);
    assert.deepEqual([implicitReads(outside), lodReads(outside)], [2, 0], `pass ${i}: a sky pixel reads its depth and its own value`);
    assert.deepEqual([implicitReads(gate[0].body), lodReads(gate[0].body)], [0, i < 4 ? 8 : 10], `pass ${i}: level 0 inside`);
  });
});
