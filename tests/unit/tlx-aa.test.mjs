// TLXAA (js/render/three/tsl-aa.js): the desktop-tier TRAA / supersample / HDR-out maths, plus the TRAA graph
// compiled to WGSL and GLSL through the vendored three. Numeric contracts and compilation only: no GPU here, so
// image quality, ghosting and cost still need the laptop / gpu-census (docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import * as THREE from "../../vendor/three-0.187.0/three.webgpu.min.js";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";

installThreeGlobals();
for (const file of ["tlx-util.js", "tsl-chunks.js", "tsl-post.js", "tsl-aa.js"]) {
  vm.runInThisContext(fs.readFileSync(new URL(`../../js/render/three/${file}`, import.meta.url), "utf8"), { filename: absSrc(`js/render/three/${file}`) });
}
const A = window.TLXAA;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test("Halton(2,3) jitter: 8 distinct phases inside (-0.5, 0.5) px, mean near the pixel centre, cycle repeats", () => {
  assert.equal(A.halton(1, 2), 0.5);
  assert.equal(A.halton(2, 2), 0.25);
  assert.equal(A.halton(3, 2), 0.75);
  assert.ok(near(A.halton(1, 3), 1 / 3) && near(A.halton(2, 3), 2 / 3) && near(A.halton(3, 3), 1 / 9));
  const seen = new Set();
  let sx = 0, sy = 0;
  for (let n = 0; n < A.PHASES; n++) {
    const [x, y] = A.jitterPx(n);
    assert.ok(x > -0.5 && x < 0.5 && y > -0.5 && y < 0.5, `phase ${n} inside the pixel`);
    seen.add(x.toFixed(6) + "," + y.toFixed(6)); sx += x; sy += y;
  }
  assert.equal(seen.size, A.PHASES, "no phase repeats inside a cycle");
  assert.ok(Math.abs(sx / A.PHASES) < 0.07 && Math.abs(sy / A.PHASES) < 0.07, "no net sub-pixel shift of the image");
  assert.deepEqual(A.jitterPx(A.PHASES + 3), A.jitterPx(3));
  assert.deepEqual(A.jitterNdc(0.5, -0.25, 1000, 500), [0.001, -0.001]);
});

function persp(fov, aspect, n, f) {
  const t = 1 / Math.tan(fov / 2), e = new Float32Array(16);
  e[0] = t / aspect; e[5] = t; e[10] = (f + n) / (n - f); e[11] = -1; e[14] = (2 * f * n) / (n - f);
  return e;
}
const toNdc = (m, p) => {
  const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14], w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return [x / w, y / w, z / w, w];
};

test("applyJitter shifts every projected point by exactly +jx, +jy in NDC, at any depth", () => {
  const P = persp(1.0, 16 / 9, 0.1, 2000);
  for (const p of [[1, 2, -5], [-30, 4, -400], [0.2, -0.1, -0.5]]) {
    const a = toNdc(P, p), J = A.applyJitter(Float32Array.from(P), 0.002, -0.0013), b = toNdc(J, p);
    assert.ok(near(b[0] - a[0], 0.002, 1e-6) && near(b[1] - a[1], -0.0013, 1e-6), `point ${p}`);
    assert.ok(near(b[2], a[2], 1e-7), "depth untouched");
  }
});

const M4 = (e) => new THREE.Matrix4().fromArray(e);
function viewProj(eye, target, P) {
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(...eye); cam.lookAt(...target); cam.updateMatrixWorld(true);
  const vp = M4(P).multiply(cam.matrixWorldInverse);
  return { vp: Float32Array.from(vp.elements), inv: Float32Array.from(vp.clone().invert().elements) };
}

test("reproject: a still camera maps a pixel to itself; a moved camera lands where the old view saw the point", () => {
  const P = persp(1.0, 2, 0.1, 1500);
  const a = viewProj([0, 2, 0], [0, 2, -10], P);
  const world = [3, 1, -20];
  const n = toNdc(a.vp, world);
  const uv = [n[0] * 0.5 + 0.5, n[1] * 0.5 + 0.5], d = n[2] * 0.5 + 0.5;
  const same = A.reproject(a.inv, a.vp, uv[0], uv[1], d, 0, 0);
  assert.ok(near(same.u, uv[0], 1e-4) && near(same.v, uv[1], 1e-4), "static: identity");
  assert.ok(near(same.wPrev, same.wCur, 1e-2) && near(same.wCur, 20, 1e-2), "view depth of the point");
  // The camera moved 1.5 m forward and yawed a little since the previous frame.
  const prev = viewProj([0.3, 2, 1.5], [0, 2, -10], P);
  const r = A.reproject(a.inv, prev.vp, uv[0], uv[1], d, 0, 0);
  const pn = toNdc(prev.vp, world);
  assert.ok(near(r.u, pn[0] * 0.5 + 0.5, 1e-4) && near(r.v, pn[1] * 0.5 + 0.5, 1e-4), "prev uv of the same world point");
  assert.ok(near(r.wPrev, pn[3], 1e-2), "its view depth in the previous frame");
  // Jitter: the depth was rasterised at the jittered spot, the unjitter puts it back on the point.
  const j = [0.004, -0.003], Pj = A.applyJitter(Float32Array.from(P), j[0], j[1]);
  const aj = viewProj([0, 2, 0], [0, 2, -10], Pj), nj = toNdc(aj.vp, world);
  const rj = A.reproject(a.inv, a.vp, nj[0] * 0.5 + 0.5, nj[1] * 0.5 + 0.5, nj[2] * 0.5 + 0.5, j[0], j[1]);
  assert.ok(near(rj.u, uv[0], 1e-4) && near(rj.v, uv[1], 1e-4), "unjittered reprojection");
  // The sky (depth 1 on an infinite far plane would divide by zero): clamped to a finite far point.
  const sky = A.reproject(a.inv, a.vp, 0.5, 0.9, 1, 0, 0);
  assert.ok(Number.isFinite(sky.u) && Number.isFinite(sky.v) && near(sky.u, 0.5, 1e-3) && near(sky.v, 0.9, 1e-3));
});

test("neighbourhood clamp, disocclusion and camera-cut tests", () => {
  assert.deepEqual(A.clampRGB([0.9, 0.1, 0.5], [0.2, 0.2, 0.2], [0.6, 0.6, 0.6]), [0.6, 0.2, 0.5]);
  assert.equal(A.disoccluded(20, 20.5), false, "same surface");
  assert.equal(A.disoccluded(4, 20), true, "a car that has left the pixel");
  assert.equal(A.disoccluded(20, -1), true, "behind the old camera");
  const f = [0, 0, -1];
  assert.equal(A.camCut([0, 2, 0], [0, 2, -1.6], f, f), false, "350 km/h at 60 Hz");
  assert.equal(A.camCut([0, 2, 0], [0, 2, -40], f, f), true, "teleport / replay seek");
  const turned = [Math.sin(0.6), 0, -Math.cos(0.6)];
  assert.equal(A.camCut([0, 2, 0], [0, 2, 0], f, turned), true, "a cut to another camera angle");
  assert.equal(A.camCut(null, [0, 0, 0], f, f), true, "no history");
  const fw = A.forwardOf(viewProj([0, 2, 0], [0, 2, -10], persp(1, 2, 0.1, 1000)).inv);
  assert.ok(near(fw[2], -1, 1e-4) && near(fw[0], 0, 1e-4));
});

test("supersample ceiling: 1.5 at DPR <= 1.25, 2 in CINEMA, capped by the device limit and the pixel budget", () => {
  assert.equal(A.ssCeil({}), 1);
  assert.equal(A.ssCeil({ superSample: true, dpr: 1, presentW: 1920, presentH: 1080, maxDim: 8192 }), 1.5);
  assert.equal(A.ssCeil({ superSample: true, dpr: 2, presentW: 2880, presentH: 1800, maxDim: 8192 }), 1, "retina: already sampled by its DPR");
  assert.equal(A.ssCeil({ ss2x: true, dpr: 1, presentW: 1920, presentH: 1080, maxDim: 8192 }), 2);
  assert.equal(A.ssCeil({ ss2x: true, dpr: 2, presentW: 2880, presentH: 1800, maxDim: 8192 }), 1.78, "pixel budget");
  assert.equal(A.ssCeil({ ss2x: true, presentW: 5000, presentH: 1000, maxDim: 8192 }), 1.63, "device texture limit");
  assert.equal(A.ssCeil({ superSample: true, dpr: 1, presentW: 9000, presentH: 9000, maxDim: 8192 }), 1, "never below 1");
});

test("supersample on Retina (#6486 F2): RESOLUTION MAX lifts the DPR rule on desktop, guarded by memory and the pixel budget", () => {
  const mac = { superSample: true, dpr: 2, presentW: 3456, presentH: 2234, maxDim: 8192 };
  assert.equal(A.ssCeil(mac), 1, "HIGH / AUTO on a 2x panel: unchanged, already sampled by its DPR");
  assert.equal(A.ssCeil({ ...mac, maxRes: true }), 1.46, "MAX on the 16-inch panel: above native, capped by MAX_PX");
  assert.equal(A.ssCeil({ ...mac, maxRes: true, deviceMemory: 8 }), 1.46, "Chrome's 8 GB report passes");
  assert.equal(A.ssCeil({ ...mac, maxRes: true, deviceMemory: 4 }), 1, "memory guard: under 8 GB keeps the DPR rule");
  assert.equal(A.ssCeil({ ...mac, maxRes: true, deviceMemory: undefined }), 1.46, "unreported memory (Safari, Firefox) passes");
  assert.equal(A.ssCeil({ ...mac, maxRes: true, superSample: false }), 1, "superSample shed or off: no supersample at MAX");
  assert.equal(A.ssCeil({ superSample: true, maxRes: true, dpr: 3, presentW: 2962, presentH: 1915, maxDim: 8192 }), 1.5, "175% zoom at DPR 3");
  assert.equal(A.ssRetina({ maxRes: true }), true);
  assert.equal(A.ssRetina({ maxRes: false }), false);
  assert.equal(A.ssRetina({}), false);
});

test("HDR peak: only a confirmed rgba16float + extended canvas on an HDR display; SDR (1) otherwise", () => {
  const cfg = { format: "rgba16float", toneMapping: { mode: "extended" } };
  assert.equal(A.hdrPeak({ want: true, webgpu: true, displayHdr: true, config: cfg }), A.HDR_PEAK);
  assert.equal(A.hdrPeak({ want: true, webgpu: true, displayHdr: false, config: cfg }), 1);
  assert.equal(A.hdrPeak({ want: true, webgpu: true, displayHdr: true, config: { format: "rgba16float", toneMapping: { mode: "standard" } } }), 1, "browser ignored the request");
  assert.equal(A.hdrPeak({ want: true, webgpu: true, displayHdr: true, config: null }), 1, "no getConfiguration: unknown");
  assert.equal(A.hdrPeak({ want: true, webgpu: true, soft: true, displayHdr: true, config: cfg }), 1, "soft present reads RGBA8");
  assert.equal(A.hdrPeak({ want: false, webgpu: true, displayHdr: true, config: cfg }), 1);
});

test("the stretched ACES curve keeps shadows and mid-tones and only lifts highlights (tsl-post.js hdrPeak, same formula)", () => {
  const aces = (x) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
  const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const hdr = (x, p) => { const s = aces(x); return s + Math.max(aces(x / p) * p - s, 0) * ss(0.7, 1.0, s); };
  for (const x of [0, 0.01, 0.05, 0.18, 0.4, 0.6]) assert.equal(hdr(x, 2.5), aces(x), `x=${x} unchanged (SDR out < 0.7)`);
  assert.ok(hdr(8, 2.5) > 1.5 && hdr(8, 2.5) <= 2.5, "a highlight rises above SDR white");
  for (let x = 0; x < 20; x += 0.05) assert.ok(hdr(x + 0.05, 2.5) >= hdr(x, 2.5), "monotone");
  for (let x = 0; x < 20; x += 0.5) assert.equal(hdr(x, 1), aces(x), "peak 1 is the SDR curve");
});

for (const language of ["WGSL", "GLSL"]) test(`TRAA resolve and copy compile (${language}); the controller resets, ping-pongs and only advances live`, async () => {
  const fake = makeFakeGL(64, 32);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const materials = [], targets = [], passes = [];
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    const ldr = new THREE.RenderTarget(64, 32); targets.push(ldr);
    const depth = new THREE.DepthTexture(64, 32);
    const aa = A.taa(THREE, THREE.TSL, {
      runPass: (m, t) => passes.push([m.name, t]), ownRT: (rt) => { targets.push(rt); return rt; },
      trackMaterial: (m) => materials.push(m), ldrTex: ldr.texture, depthTex: depth,
    });
    const P = persp(1, 2, 0.1, 1000), v = viewProj([0, 2, 0], [0, 2, -10], P);
    const F = { invVP: v.inv, viewProj: v.vp, eye: [0, 2, 0] };
    const j = aa.jitter(64, 32);
    assert.ok(Math.abs(j[0]) < 1 / 64 && Math.abs(j[1]) < 1 / 32, "under a pixel of NDC");
    const h1 = aa.resolve(F, 64, 32, null, false);
    assert.deepEqual(passes.map((p) => p[0]), ["tlx-post-traa", "tlx-post-traa-out"]);
    assert.equal(passes[0][1], h1, "the resolve writes the history the copy reads");
    assert.equal(passes[1][1], null, "the copy draws the destination (the canvas)");
    assert.equal(h1.texture.type, THREE.HalfFloatType, "history keeps half-float colour + depth alpha");
    assert.equal(aa.state().frames, 0, "a warm (not live) does not advance the history");
    const h2 = aa.resolve(F, 64, 32, null, true), h3 = aa.resolve(F, 64, 32, null, true);
    assert.notEqual(h2, h3, "ping-pong between the two history targets");
    assert.equal(aa.state().resets, 1, "first live frame resets; a still camera does not");
    aa.resolve({ ...F, eye: [0, 2, -50] }, 64, 32, null, true);
    assert.equal(aa.state().resets, 2, "a teleport resets");
    aa.skipped(); aa.resolve(F, 64, 32, null, true);
    assert.equal(aa.state().resets, 3, "a frame that skipped the TAA resets");
    aa.resolve(F, 32, 16, null, true);
    assert.equal(aa.state().resets, 4, "a resize resets");
    for (const name of ["tlx-post-traa", "tlx-post-traa-out"]) {
      const mat = materials.find((m) => m.name === name);
      const Builder = language === "WGSL" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
      const b = new Builder(new THREE.QuadMesh(mat), renderer);
      b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
      assert.ok(b.fragmentShader.length > 100, `${name} compiled`);
    }
    aa.dispose();
  } finally {
    for (const m of materials) m.dispose();
    for (const rt of targets) rt.dispose();
    renderer.dispose();
  }
});

for (const language of ["WGSL", "GLSL"]) test(`#7948 m1: the TRAA copy folds the graded mirror inset (${language}); capture and release keep the overlay path`, async () => {
  const fake = makeFakeGL(64, 32);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const materials = [], targets = [], passes = [];
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    const ldr = new THREE.RenderTarget(64, 32); targets.push(ldr);
    const graded = new THREE.RenderTarget(16, 8); targets.push(graded);
    const { uniform } = THREE.TSL;
    const mirrorU = { rect: uniform(new THREE.Vector4(4, 2, 16, 8)), hdr: uniform(1), flip: uniform(1) };
    const mk = (extra) => A.taa(THREE, THREE.TSL, { ...extra,
      runPass: (m, t) => passes.push([m.name, t]), ownRT: (rt) => { targets.push(rt); return rt; },
      trackMaterial: (m) => materials.push(m), ldrTex: ldr.texture, depthTex: new THREE.DepthTexture(64, 32) });
    const plain = mk({});
    assert.equal(plain.mirror(graded.texture), false, "built without mirrorU: no fold, the host keeps its overlay");
    const aa = mk({ mirrorU });
    const P = persp(1, 2, 0.1, 1000), v = viewProj([0, 2, 0], [0, 2, -10], P);
    const F = { invVP: v.inv, viewProj: v.vp, eye: [0, 2, 0] };
    assert.equal(aa.mirror(graded.texture), true);
    aa.release();
    assert.equal(aa.state().mirFold, false, "a release before the first resolve (no history yet) still drops the graded target");
    assert.equal(aa.mirror(graded.texture), true);
    assert.equal(aa.state().mirFold, true);
    passes.length = 0;
    aa.resolve(F, 64, 32, null, true);
    assert.deepEqual(passes.map((p) => p[0]), ["tlx-post-traa", "tlx-post-traa-out"], "still two draws: the fold adds none");
    passes.length = 0;
    aa.copyLast(null);
    assert.equal(aa.state().mirFold, true, "a capture copy restores the fold afterwards");
    assert.equal(aa.mirror(null), false, "no mirror this frame: the fold is off");
    assert.equal(aa.state().mirFold, false);
    aa.mirror(graded.texture); aa.release();
    assert.equal(aa.state().mirFold, false, "release drops the graded target");
    // The shader: one gradient tap of the mirror, inside one inset guard; the copy tap stays outside it.
    const outs = materials.filter((m) => m.name === "tlx-post-traa-out");
    const Builder = language === "WGSL" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
    const src = outs.map((mat) => {
      const b = new Builder(new THREE.QuadMesh(mat), renderer);
      b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
      return b.fragmentShader;
    });
    const grad = language === "WGSL" ? "textureSampleGrad" : "textureGrad";
    assert.equal((src[0].match(new RegExp(`\\b${grad}\\(`, "g")) || []).length, 0, "the plain copy is unchanged");
    const shader = src[1];
    const sampler = new RegExp(`${grad}\\(\\s*\\w+\\s*,\\s*(\\w+)`).exec(shader)?.[1];
    if (language === "WGSL") assert.ok(sampler && new RegExp(`var\\s+${sampler}\\s*:\\s*sampler\\b`).test(shader), "the cold placeholder declares the gradient sampler");
    assert.equal((shader.match(new RegExp(`\\b${grad}\\(`, "g")) || []).length, 1, "one explicit-gradient mirror tap");
    assert.doesNotMatch(shader, /\b(?:dpdx|dpdy|dFdx|dFdy)\s*\(/, "no lazy derivatives inside the varying guard");
    const guards = shader.split("\n").filter((l) => /\bif\s*\(/.test(l) && />=/.test(l));
    assert.equal(guards.length, 1, "one inset guard");
    assert.equal((guards[0].match(/>=/g) || []).length, 2, "inclusive left/top");
    assert.equal((guards[0].match(/<(?!=)/g) || []).length, 2, "exclusive right/bottom");
    const head = shader.slice(0, shader.indexOf(guards[0]));
    assert.match(head, /\b(?:textureSample|textureLoad|texture|texelFetch)\s*\(/, "the history copy tap runs before the guard (uniform control flow)");
    plain.dispose(); aa.dispose();
  } finally {
    for (const m of materials) m.dispose();
    for (const rt of targets) rt.dispose();
    renderer.dispose();
  }
});

// The chain's shed (shedIdle on !!_last.taa after every present) runs for real in tlx-post-rt-lifetimes.test.mjs (#13513 m2).
test("#7386 A1: release frees both history targets through dropRT; the next resolve re-allocates and resets", async () => {
  const fake = makeFakeGL(64, 32);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const materials = [], targets = [], dropped = [];
  try {
    await renderer.init();
    const ldr = new THREE.RenderTarget(64, 32); targets.push(ldr);
    const aa = A.taa(THREE, THREE.TSL, {
      runPass() {}, ownRT: (rt) => { targets.push(rt); return rt; }, dropRT: (rt) => { dropped.push(rt); rt.dispose(); },
      trackMaterial: (m) => materials.push(m), ldrTex: ldr.texture, depthTex: new THREE.DepthTexture(64, 32),
    });
    const P = persp(1, 2, 0.1, 1000), v = viewProj([0, 2, 0], [0, 2, -10], P);
    const F = { invVP: v.inv, viewProj: v.vp, eye: [0, 2, 0] };
    aa.resolve(F, 64, 32, null, true); aa.resolve(F, 64, 32, null, true);
    const held = targets.slice(1);
    assert.equal(held.length, 2, "one history pair");
    assert.equal(aa.state().resets, 1);
    aa.skipped();
    assert.ok(aa.state().held, "a skipped frame keeps the pair");
    aa.release();
    assert.equal(aa.state().held, false, "release frees the history");
    assert.deepEqual(dropped, held, "both targets went through the host's dropRT");
    assert.deepEqual(aa.state().size, [0, 0]);
    aa.release();
    assert.equal(dropped.length, 2, "release is idempotent");
    aa.copyLast(null);   // a stray copy after a release is a no-op, not a throw
    aa.resolve(F, 64, 32, null, true);
    assert.equal(targets.length, 5, "the next resolve re-allocates the pair");
    assert.ok(aa.state().held);
    assert.equal(aa.state().resets, 2, "and starts from a reset, as the session's first TAA frame does");
    aa.dispose();
  } finally {
    for (const m of materials) m.dispose();
    for (const rt of targets) rt.dispose();
    renderer.dispose();
  }
});

test("hdrOut: the hdrPeak uniform exists only on a confirmed HDR build, and that composite compiles", async () => {
  const fake = makeFakeGL(64, 32);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const materials = [], targets = [];
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    const tex = () => { const rt = new THREE.RenderTarget(64, 32); targets.push(rt); return rt.texture; };
    const mk = (extra) => window.TLXShaders.post(THREE, THREE.TSL, {
      chunks: window.TLXShaders.chunks(THREE, THREE.TSL), blackTex: tex(), whiteTex: tex(),
      sceneTex: tex(), sceneDepthTex: tex(), trackMaterial: (m) => materials.push(m), ...extra,
    });
    assert.equal(mk({}).composite.U.hdrPeak, undefined, "feature off: no uniform, today's program");
    assert.equal(mk({ hdrPeak: 1 }).composite.U.hdrPeak, undefined, "SDR canvas: no uniform");
    const p = mk({ hdrPeak: 2.5 });
    assert.equal(p.composite.U.hdrPeak.value, 2.5);
    const b = new THREE.WGSLNodeBuilder(new THREE.QuadMesh(p.composite.mat), renderer);
    b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
    assert.ok(b.fragmentShader.length > 100);
  } finally {
    for (const m of materials) m.dispose();
    for (const rt of targets) rt.dispose();
    renderer.dispose();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Per-object motion vectors (the scene's "velocity" attachment, three's VelocityNode) and the AgX opt-in.
// ---------------------------------------------------------------------------------------------------------------
const view = (eye, target) => {
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(...eye); cam.lookAt(...target); cam.updateMatrixWorld(true);
  return Float32Array.from(cam.matrixWorldInverse.elements);
};
const model = (pos, yaw) => Float32Array.from(new THREE.Matrix4().makeRotationY(yaw || 0).setPosition(...pos).elements);
const ndc = (P, V, M, p) => { const w = toNdc(M, p); return toNdc(Float32Array.from(M4(P).multiply(M4(V)).elements), w); };

test("velocity: a translating object's vector is its own screen motion; the reprojection lands on last frame's spot", () => {
  const P = persp(1.0, 2, 0.1, 1500), V = view([0, 2, 0], [0, 2, -10]);
  const p = [0.4, 0.3, 1.2];                                   // a point on the car (local)
  const Mprev = model([2, 0, -20]), M = model([2, 0, -21.6]);  // 1.6 m further away this frame (~350 km/h at 60 Hz)
  const v = A.velocity(P, V, M, P, V, Mprev, p);
  const a = ndc(P, V, M, p), b = ndc(P, V, Mprev, p);
  assert.ok(near(v[0], a[0] - b[0], 1e-6) && near(v[1], a[1] - b[1], 1e-6), "NDC now minus NDC then");
  assert.ok(Math.hypot(v[0], v[1]) > 1e-3, "it moved on screen");
  const r = A.velReproject(a[0] * 0.5 + 0.5, a[1] * 0.5 + 0.5, v[0], v[1], 0, 0);
  assert.ok(near(r[0], b[0] * 0.5 + 0.5, 1e-6) && near(r[1], b[1] * 0.5 + 0.5, 1e-6), "previous uv of the same point");
  // The camera follows the car (both moved by the same 1.6 m): the car's pixels hold still, the world's do not.
  const Vprev = view([0, 2, 1.6], [0, 2, -8.4]), Vnow = view([0, 2, 0], [0, 2, -10]);
  const car = A.velocity(P, Vnow, model([2, 0, -20]), P, Vprev, model([2, 0, -18.4]), p);
  assert.ok(Math.hypot(car[0], car[1]) < 1e-6, "a car moving with the camera has no motion vector");
  const world = A.velocity(P, Vnow, model([2, 0, -20]), P, Vprev, model([2, 0, -20]), p);
  assert.ok(Math.hypot(world[0], world[1]) > 1e-3, "the static world streams past");
  // Jitter never enters the vector (unjittered projection); the reprojection removes this frame's.
  const j = [0.004, -0.003];
  const rj = A.velReproject(a[0] * 0.5 + 0.5 + j[0] / 2, a[1] * 0.5 + 0.5 + j[1] / 2, v[0], v[1], j[0], j[1]);
  assert.ok(near(rj[0], r[0], 1e-9) && near(rj[1], r[1], 1e-9));
});

test("velocity: a rotating object (yaw about its own centre) and the camera-only answer agree with reproject()", () => {
  const P = persp(1.0, 2, 0.1, 1500), V = view([0, 2, 5], [0, 1, -20]);
  const p = [1.5, 0.2, 0];                                     // the front wing tip, 1.5 m off the yaw axis
  const Mprev = model([0, 0, -20], 0), M = model([0, 0, -20], 0.05);   // turning in: 0.05 rad this frame
  const v = A.velocity(P, V, M, P, V, Mprev, p);
  const a = ndc(P, V, M, p), b = ndc(P, V, Mprev, p);
  assert.ok(near(v[0], a[0] - b[0], 1e-6) && near(v[1], a[1] - b[1], 1e-6));
  assert.ok(Math.abs(v[0]) > 1e-4, "a yaw moves the wing tip on screen");
  const centre = A.velocity(P, V, M, P, V, Mprev, [0, 0, 0]);
  assert.ok(Math.hypot(centre[0], centre[1]) < 1e-6, "the yaw axis itself does not move");
  // A static object under a moving camera: the vector's reprojection is the depth reprojection TRAA already does.
  const Vprev = view([0.4, 2, 6.2], [0, 1, -20]), I = model([0, 0, 0]), w = [3, 1, -25];
  const vs = A.velocity(P, V, I, P, Vprev, I, w);
  const cur = viewProj([0, 2, 5], [0, 1, -20], P), prev = viewProj([0.4, 2, 6.2], [0, 1, -20], P);
  const n = toNdc(cur.vp, w);
  const byDepth = A.reproject(cur.inv, prev.vp, n[0] * 0.5 + 0.5, n[1] * 0.5 + 0.5, n[2] * 0.5 + 0.5, 0, 0);
  const byVel = A.velReproject(n[0] * 0.5 + 0.5, n[1] * 0.5 + 0.5, vs[0], vs[1], 0, 0);
  assert.ok(near(byVel[0], byDepth.u, 1e-4) && near(byVel[1], byDepth.v, 1e-4), "camera reprojection, two ways");
});

test("velocity reject: a vector far from the camera's answer is a teleport or a pooled slot changing owner", () => {
  assert.equal(A.velRejected(0.01, 0, 0.01, 0, 1920, 1080), false, "static: identical to the camera");
  assert.equal(A.velRejected(0.05, 0, 0, 0, 1920, 1080), false, "48 px of own motion is motion");
  assert.equal(A.velRejected(0.2, 0, 0, 0, 1920, 1080), true, "192 px in one frame is not");
  assert.equal(A.velRejected(NaN, 0, 0, 0, 1920, 1080), true, "garbage is rejected");
  assert.ok(near(A.objMotionPx(0.1, 0, 0, 0, 1000, 500), 50));
  assert.equal(A.VEL_MAX_PX, 96);
});

test("#16056 disocclusion: a car keeping pace with the camera at 80 m/s and 6 m keeps its history", () => {
  // The camera and the car both moved 80/60 m forward; the car's point is off the view axis, so the world streams past.
  const step = 80 / 60, P = persp(1.0, 2, 0.1, 1500), W = 1920, H = 1080;
  const cur = viewProj([0, 1, 0], [0, 1, -10], P), prev = viewProj([0, 1, step], [0, 1, step - 10], P);
  const w = [1, 0.5, -6], n = toNdc(cur.vp, w);
  const r = A.reproject(cur.inv, prev.vp, n[0] * 0.5 + 0.5, n[1] * 0.5 + 0.5, n[2] * 0.5 + 0.5, 0, 0);
  const camV = [n[0] - (r.u * 2 - 1), n[1] - (r.v * 2 - 1)];
  const car = A.objMotionPx(0, 0, camV[0], camV[1], W, H);              // rides with the camera: a zero vector
  assert.ok(car > A.OBJ_MOVE_PX && car < A.VEL_MAX_PX, `object motion ${car} px`);
  assert.ok(near(r.wCur, 6, 1e-2) && near(r.wPrev, 6 + step, 1e-2));
  assert.equal(A.disoccluded(6, r.wPrev, r.wCur, car), false, "its own surface, 6 m away in both frames");
  assert.equal(A.disoccluded(6 + step / 2, r.wPrev, r.wCur, car), false, "a car at half the camera's speed");
  assert.equal(A.disoccluded(r.wPrev, r.wPrev, r.wCur, car), false, "a car barely moving");
  assert.equal(A.disoccluded(40, r.wPrev, r.wCur, car), true, "the background it uncovered");
  assert.equal(A.disoccluded(3, r.wPrev, r.wCur, car), true, "a nearer car that was there");
  // The static world still answers to its own previous depth alone.
  assert.equal(A.disoccluded(6, r.wPrev, r.wCur, 0), true, "a static pixel: the car that stood there is not its history");
  assert.equal(A.disoccluded(r.wPrev, r.wPrev, r.wCur, 0), false);
  assert.equal(A.disoccluded(6, -1, r.wCur, car), true, "behind the old camera");
});

test("AgX (the JS twin of three's agxToneMapping): black to black, white to white, monotone, the bundle's constants", () => {
  const g = (x) => A.agx([x, x, x], 1);
  assert.ok(g(0).every((v) => v >= 0 && v < 1e-3), "black point");
  assert.ok(g(64).every((v) => v > 0.99 && v <= 1), "white point (the log2 range tops out at +4.03 EV)");
  let last = -1;
  for (let x = 0; x <= 32; x += 0.01) {
    const y = g(x)[1];
    assert.ok(y >= last - 1e-12, `monotone at ${x}`); last = y;
    assert.ok(y >= 0 && y <= 1);
  }
  const mid = g(0.18)[1];
  assert.ok(mid > 0.12 && mid < 0.3, `mid grey stays mid grey (${mid})`);
  const red = A.agx([4, 0.2, 0.2], 1);
  assert.ok(red[1] / red[0] > 0.3, "a bright saturated red desaturates towards white (its 0.05 ratio does not survive)");
  assert.deepEqual(A.agx([0.5, 0.5, 0.5], 2), g(1), "exposure scales the input");
  const src = fs.readFileSync(new URL("../../vendor/three-0.187.0/three.tsl.min.js", import.meta.url), "utf8");
  for (const c of ["-12.47393", "4.026069", "15.5", "40.14", "31.96", "6.868", ".4298", ".1191", ".00232", ".856627153315983", "1.6605"])
    assert.ok(src.includes(c), `three's AgX still carries ${c}`);
  assert.equal(typeof THREE.TSL.agxToneMapping, "function", "tsl-post.js uses the bundle's own function");
});

const depthSpans = (shader) => (shader.match(/clamp\( ?\w+\.[aw], min\(/g) || []).length;
for (const language of ["WGSL", "GLSL"]) test(`TRAA with the velocity attachment compiles (${language}); velocityMrt adds the output`, async () => {
  const fake = makeFakeGL(64, 32);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const materials = [], targets = [];
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    const ldr = new THREE.RenderTarget(64, 32); targets.push(ldr);
    const vel = new THREE.RenderTarget(64, 32, { type: THREE.HalfFloatType, format: THREE.RGFormat }); targets.push(vel);
    const mk = (extra) => A.taa(THREE, THREE.TSL, { runPass() {}, ownRT: (rt) => { targets.push(rt); return rt; },
      trackMaterial: (m) => materials.push(m), ldrTex: ldr.texture, depthTex: new THREE.DepthTexture(64, 32), ...extra });
    const plain = mk({}), withVel = mk({ velTex: vel.texture });
    assert.equal(plain.state().velocity, false);
    assert.equal(withVel.state().velocity, true);
    const Builder = language === "WGSL" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
    const src = materials.filter((m) => m.name === "tlx-post-traa").map((mat) => {
      const b = new Builder(new THREE.QuadMesh(mat), renderer);
      b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
      return b.fragmentShader;
    });
    assert.equal(src.length, 2);
    assert.ok(src[1].length > src[0].length, "the velocity resolve samples one more texture");
    // #16056: the history's own depth clamped into [static world, current] on pixels past OBJ_MOVE_PX.
    assert.deepEqual(src.map(depthSpans), [0, 1], "only the velocity resolve widens the depth test");
    const proj = new THREE.Matrix4();
    const node = A.velocityMrt(THREE, THREE.TSL, proj);
    assert.ok(node && node.has("velocity") && node.has("ssrTag") && node.has("output"), "output + ssrTag + velocity");
    assert.equal(THREE.TSL.velocity.projectionMatrix, proj, "the unjittered projection tlx.js keeps");
    assert.equal(A.velocityMrt(THREE, {}, proj), null, "no VelocityNode in the bundle: no velocity (today's MRT)");
    plain.dispose(); withVel.dispose();
  } finally {
    for (const m of materials) m.dispose();
    for (const rt of targets) rt.dispose();
    renderer.dispose();
  }
});

test("TRAA early rejection lab guards existing filtered reads without replacing the history targets", async () => {
  const fake = makeFakeGL(64, 32);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const ldr = new THREE.RenderTarget(64, 32);
  const vel = new THREE.RenderTarget(64, 32, { type: THREE.HalfFloatType, format: THREE.RGFormat });
  const depth = new THREE.DepthTexture(64, 32);
  const targets = [], materials = [], controllers = [];
  const previousLocation = window.location;
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    const build = (Builder, mat) => {
      const b = new Builder(new THREE.QuadMesh(mat), renderer);
      b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
      return b.fragmentShader;
    };
    for (const velocity of [false, true]) {
      for (const lab of [false, true]) {
        window.location = new URL(lab ? "https://example.test/?lab=other,traaRejectEarly" : "https://example.test/");
        const firstMaterial = materials.length;
        const aa = A.taa(THREE, THREE.TSL, {
          ldrTex: ldr.texture, depthTex: depth, velTex: velocity ? vel.texture : null,
          runPass() {}, ownRT(rt) { targets.push(rt); return rt; },
          trackMaterial(mat) { materials.push(mat); },
        });
        controllers.push(aa);
        const resolveMat = materials.slice(firstMaterial).find((mat) => mat.name === "tlx-post-traa");
        assert.ok(resolveMat);
        assert.equal(aa.state().rejectEarly, lab);
        const { vp, inv } = viewProj([0, 2, 0], [0, 2, -10], persp(1, 2, 0.1, 1000));
        const history = aa.resolve({ eye: [0, 2, 0], viewProj: vp, invVP: inv }, 64, 32, null, true);
        assert.equal(aa.state().resets, 1);
        assert.equal(history.texture.format, THREE.RGBAFormat, "history retains view depth in alpha");
        assert.equal(history.texture.type, THREE.HalfFloatType);
        const wgsl = build(THREE.WGSLNodeBuilder, resolveMat);
        const level0Depths = wgsl.split("\n").filter((line) => line.includes("textureSampleLevel("))
          .map((line) => line.search(/\S/));
        const implicitReads = wgsl.match(/\btextureSample\(/g)?.length || 0;
        assert.equal(implicitReads, lab ? 1 : velocity ? 11 : 10);
        assert.equal(depthSpans(wgsl), velocity ? 1 : 0, "#16056: both branches widen the depth test for moving objects");
        if (lab) {
          // One optional velocity read after the reset gate, one history read after
          // projection acceptance, and eight neighboring reads after depth acceptance.
          assert.deepEqual(level0Depths, [...(velocity ? [2] : []), 3, ...Array(8).fill(4)]);
          const glsl = build(THREE.GLSLNodeBuilder, resolveMat);
          assert.equal(glsl.match(/\btextureLod\(/g)?.length, velocity ? 10 : 9);
        } else {
          assert.deepEqual(level0Depths, []);
          // #14258 P1: a reset frame skips the taps. The optional velocity read and the current read sit at the top
          // level; the 3x3 neighbourhood (8) and the history read (1) sit in the reset test's Else.
          const lines = wgsl.split("\n");
          const tabs = (line) => line.search(/\S/);
          const implicit = lines.map((line, i) => [line, i]).filter(([line]) => /\btextureSample\(/.test(line));
          assert.deepEqual(implicit.map(([line]) => tabs(line)), [...(velocity ? [1] : []), 1, ...Array(9).fill(2)]);
          const firstNested = implicit[velocity ? 2 : 1][1];
          const elseAt = lines.slice(0, firstNested).findLastIndex((line) => /^\t\} else \{/.test(line));
          const ifAt = lines.slice(0, elseAt).findLastIndex((line) => /^\tif \(/.test(line));
          assert.ok(elseAt > 0 && ifAt >= 0 && /> 0\.5 \) \) \{$/.test(lines[ifAt]), "the taps follow the reset test's Else");
        }
      }
    }
  } finally {
    if (previousLocation === undefined) delete window.location;
    else window.location = previousLocation;
    for (const aa of controllers) aa.dispose();
    for (const mat of materials) mat.dispose();
    for (const rt of [ldr, vel, ...targets]) rt.dispose();
    depth.dispose();
    renderer.dispose();
  }
});
