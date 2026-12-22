/* extreme-lights-sky.test.mjs — the EXTREME `lightsHi` and `skyAtmo` extras (TLX only;
 * docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md).
 *
 *   lightsHi  LightBudget keeps 48 / 24 / 8 / 5 at detail 0 and on every non-TLX-WebGPU caller; on
 *             EXTREME TLX-WebGPU compiles 128 slots and bakes 48 lamps a grid cell, ranked by the lit
 *             shader's own attenuation; a governor shed slides back to today's 48 / 24 in about half
 *             a second with no recompile (the shader's cap is a uniform).
 *   skyAtmo   the CPU twin of the TSL single-scattering atmosphere (phase functions, optical depth,
 *             noon / sunset colour), the sky-view LUT against scatter() (#14257 S1), and the real sky
 *             factory built through three's WGSL and GLSL node builders over the fake GL: on adds one LUT
 *             tap to the sky fragment and apexSkyAtmo to the LUT's bake material; off is the old graph.
 *   cloudsVol the clear-sky early-out lab flag (#14257 S2) on a CPU twin of the column, and its graph.
 *
 * No GPU: none of this is evidence the picture looks right. That is gfx-probe + gpu-census.yml.
 * Run: node --test tests/unit/extreme-lights-sky.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";

seedTlxUtil();   // TLX files release through TLXUtil at call time (#7334)

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// One context holding the REAL quality preset (its FEATURES / SHED_ORDER) and the light island.
function lightsCtx(preset, { mobile = false, perfGov = null } = {}) {
  const clock = { t: 1000 };
  const store = { get: (k, d) => (k === "gfxPreset" ? preset : d), raw: () => null, set() {}, rawSet() {} };
  const ctx = vm.createContext({
    GameStore: { store }, GLX: { isMobile: mobile }, Log: { info() {}, warn() {} },
    LightKnobs: { LT: { lampCull: 40 } }, performance: { now: () => clock.t },
    ...(perfGov ? { PerfGov: perfGov } : {}),
  });
  for (const f of ["js/render/shared/light-budget.js", "js/render/shared/frustum.js", "js/render/shared/lamp-chunks.js",
    "js/perf/quality-preset.js", "js/render/shared/gfx-hi.js", "js/lighting/frame-lights.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const g = (n) => vm.runInContext(n, ctx);
  return { LB: g("LightBudget"), LC: g("LampChunks"), Q: g("GfxQuality"), FL: g("FrameLights"), HI: g("GfxHi"), clock };
}

test("lightsHi: detail 0 (HIGH, ULTRA, a phone) keeps 48 / 24 / 8 / 5 and never compiles past 48", () => {
  for (const [preset, mobile] of [["high", false], ["ultra", false], ["extreme", true], ["low", false]]) {
    const { LB, LC, HI } = lightsCtx(preset, { mobile });
    assert.deepEqual([LB.MAX, LB.CHUNK, LB.MIRROR, LB.TAIL_RESERVE, LB.MOBILE, LB.LITE], [48, 24, 8, 5, 24, 16]);
    assert.equal(LB.tlxSlots(true), 48, `${preset}: TLX WebGPU stays 48`);
    assert.equal(LB.setSlots(128), 48, `${preset}: a 128 request clamps to 48`);
    assert.equal(HI.frameMax(), 48);
    assert.equal(LB.bakeChunk(), 24);
    assert.equal(HI.chunkFor(1), 0, "no HI loop: no chunk-cap override");
    assert.equal(LC.capFor(1, LB.bakeChunk()), 24);
  }
});

test("lightsHi: EXTREME on TLX WebGPU compiles 128 / 48; WebGL2, GLX and WGX keep 48", () => {
  const { LB, LC, HI } = lightsCtx("extreme");
  assert.equal(HI.hiOn(), true);
  assert.equal(LB.tlxSlots(false), 48, "three's WebGL2 path keeps the uniform floor");
  assert.equal(LB.setSlots(48), 48, "GLX / WGX publish 48 and stay there on EXTREME");
  assert.equal(HI.frameMax(), 48);
  assert.equal(LB.bakeChunk(), 24);
  assert.equal(LB.setSlots(LB.tlxSlots(true)), 128);
  assert.equal(HI.frameMax(), 128);
  assert.equal(LB.bakeChunk(), 48);
  assert.equal(LC.capFor(1, 48), 48);
  assert.equal(LC.capFor(0.5, 48), 24);
  assert.equal(LC.capFor(0.05, 48), 8, "the floor of 8 still holds");
  assert.deepEqual([HI.chunkFor(1), HI.chunkFor(0.5), HI.chunkFor(0), HI.chunkFor(-1)], [48, 36, 24, 24]);
});

test("lightsHi: a governor shed (GfxQuality.setShed) drops frameMax to 48 within the poll, bake stays 48", () => {
  const { LB, Q, HI, clock } = lightsCtx("extreme");
  LB.setSlots(LB.tlxSlots(true));
  assert.equal(HI.frameMax(), 128);
  Q.setShed(7);   // lightsHi is SHED_ORDER[0]: the last extra the governor drops
  assert.equal(HI.frameMax(), 128, "cached inside the 250 ms poll");
  clock.t += 300;
  assert.equal(HI.frameMax(), 48, "today's budget after the poll");
  assert.equal(LB.bakeChunk(), 48, "boot-time: a shed never re-bakes");
  Q.setShed(0); clock.t += 300;
  assert.equal(HI.frameMax(), 128);
});

// A stride-15 lamp record: [x,y,z, r,g,b, rad, dir.., cone..].
function lampSet(recs) {
  const L = new Float32Array(recs.length * 15);
  recs.forEach(([x, y, z, rad], i) => { const o = i * 15; L[o] = x; L[o + 1] = y; L[o + 2] = z; L[o + 3] = L[o + 4] = L[o + 5] = 1; L[o + 6] = rad; });
  return L;
}

test("lightsHi bake: ranked by the shader's attenuation, capped at 48; the 24 bake is still nearest-first", () => {
  const { LC } = lightsCtx("extreme");
  const box = [{ min: [0, -1, -1], max: [10, 1, 1] }];
  // A 12 m kerb lamp 11 m off (at the end of its reach) against a 120 m floodlight 30 m off.
  const L = lampSet([[21, 0, 0, 12], [40, 0, 0, 120]]);
  assert.deepEqual(Array.from(LC.buildTable(L, box, 1).lists[0]), [0, 1], "today: nearest first");
  assert.deepEqual(Array.from(LC.buildTable(L, box, 1, 48).lists[0]), [1, 0], "HI: the brighter floodlight first");
  // 80 lamps reach the box: today keeps 24, HI 48, and the cache re-bakes when capMax changes.
  const many = lampSet(Array.from({ length: 80 }, (_, i) => [11 + i, 0, 0, 200]));
  assert.equal(LC.resolve(many, box, 1).lists[0].length, 24);
  const hi = LC.resolve(many, box, 1, 48);
  assert.equal(hi.lists[0].length, 48);
  assert.equal(LC.resolve(many, box, 0.5, 48).lists[0].length, 24, "the knob still scales the HI cap");
  assert.deepEqual(Array.from(LC.resolve(many, box, 0.5, 48).lists[0]), Array.from(hi.lists[0].slice(0, 24)), "a narrower cap is a prefix");
  assert.equal(LC.resolve(many, box, 1).lists[0].length, 24, "back to the 24 bake");
});

function frameRun(FL, n, cars) {
  const src = lampSet(Array.from({ length: n }, (_, i) => [(i % 20) * 10, 5, Math.floor(i / 20) * 10, 60]));
  const track = { _lights: src }, frame = { time: 0, perChunkLights: 0 };
  FL.setFrameLights(frame, track, cars, [0, 2, 0], 1, [0, 0, 1], false);
  return frame;
}

test("lightsHi frame set: 128 solo, 120 with traffic (the 8-slot tail reserve kept), 48 / 40 at detail 0", () => {
  const cars = [{}, {}, {}];
  const hi = lightsCtx("extreme");
  hi.LB.setSlots(hi.LB.tlxSlots(true));
  assert.equal(frameRun(hi.FL, 300, [{}]).lights.length / 15, 128);
  const f = frameRun(hi.FL, 300, cars);
  assert.equal(f.lights.length / 15, 120);
  assert.equal(f.chunkLampCap, 48);
  const lo = lightsCtx("high");
  lo.LB.setSlots(lo.LB.tlxSlots(true));
  assert.equal(frameRun(lo.FL, 300, [{}]).lights.length / 15, 48);
  const g = frameRun(lo.FL, 300, cars);
  assert.equal(g.lights.length / 15, 40);
  assert.equal(g.chunkLampCap, 0, "detail 0: tsl-lit keeps its compiled cap");
});

test("lightsHi shed with the governor up: the set slides 128 -> 48 in well under a second, one way per frame", () => {
  const gov = { tier: 0 };
  const h = lightsCtx("extreme", { perfGov: { tier: () => gov.tier } });
  h.LB.setSlots(h.LB.tlxSlots(true));
  assert.equal(frameRun(h.FL, 300, [{}]).lights.length / 15, 128);
  h.Q.setShed(7);
  let prev = 128, frames = 0, chunk = 48;
  while (prev > 48 && frames < 200) {
    h.clock.t += 16; frames++;
    const f = frameRun(h.FL, 300, [{}]);
    const n = f.lights.length / 15;
    assert.ok(n <= prev, "monotone");
    assert.ok(f.chunkLampCap <= chunk && f.chunkLampCap >= 24, "the cell cap slides with it");
    prev = n; chunk = f.chunkLampCap;
  }
  assert.equal(prev, 48);
  assert.ok(frames * 16 <= 900, `took ${frames * 16} ms`);
  h.clock.t += 16;
  assert.equal(frameRun(h.FL, 300, [{}]).chunkLampCap, 24, "the cell cap lands with the set");
  assert.ok(frames >= 20, "spread over frames, not a single-frame pop");
});

/* ── skyAtmo: the CPU model ─────────────────────────────────────────────── */
const skyCtx = vm.createContext({ window: {} });
seedTlxUtil(skyCtx);
vm.runInContext(read("js/render/three/tsl-sky.js"), skyCtx, { filename: absSrc("js/render/three/tsl-sky.js") });
const SA = skyCtx.window.TLXShaders.skyAtmo;
const sunAt = (deg) => { const r = deg * Math.PI / 180; return [Math.cos(r), Math.sin(r), 0]; };
const view = (el, az) => { const e = el * Math.PI / 180, a = az * Math.PI / 180; return [Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)]; };

test("skyAtmo phase functions integrate to 1 over the sphere and Mie peaks forward", () => {
  const integ = (fn) => { let s = 0; const n = 4000; for (let i = 0; i < n; i++) { const mu = -1 + (i + 0.5) * 2 / n; s += fn(mu) * 2 * Math.PI * (2 / n); } return s; };
  assert.ok(Math.abs(integ(SA.phaseR) - 1) < 1e-3, "Rayleigh");
  assert.ok(Math.abs(integ((mu) => SA.phaseM(mu)) - 1) < 0.02, "Cornette-Shanks");
  assert.ok(SA.phaseM(1) > 50 * SA.phaseM(-1), "Mie is a forward lobe");
  assert.equal(SA.phaseR(0.3), SA.phaseR(-0.3), "Rayleigh is symmetric");
});

test("skyAtmo optical depth: the horizon path is far longer than the zenith, and grows toward it", () => {
  const z = SA.viewDepth([0, 1, 0]), h = SA.viewDepth(view(1, 0)), m = SA.viewDepth(view(20, 0));
  assert.ok(Math.abs(z[0] - 8) < 0.5, `zenith Rayleigh depth ~ the 8 km scale height (${z[0]})`);
  // 12 quadratic segments over 60 km: the 1.2 km Mie layer comes out ~20 % thin (0.96), the price of
  // the shader's step count; the bound says "the layer is sampled at all" (uniform steps gave 0.54).
  assert.ok(Math.abs(z[1] - 1.2) < 0.3, `zenith Mie depth ~ 1.2 km (${z[1]})`);
  assert.ok(m[0] > z[0] && h[0] > 10 * z[0], "monotone toward the horizon");
  const tNoon = SA.sunTransmit(sunAt(70)), tSet = SA.sunTransmit(sunAt(2));
  assert.ok(tNoon[2] > 0.7 && tNoon[0] > tNoon[2], "noon sun: slightly yellow, mostly through");
  assert.ok(tSet[0] / tSet[2] > 10 * (tNoon[0] / tNoon[2]), "sunset sun: red");
});

test("skyAtmo colour: zenith bluer than horizon at noon, the sunward horizon red at sunset", () => {
  const br = (c) => c[2] / c[0];
  const noonZ = SA.scatter([0, 1, 0], sunAt(70)), noonH = SA.scatter(view(2, 90), sunAt(70));
  assert.ok(br(noonZ) > 2, `noon zenith blue (b/r ${br(noonZ).toFixed(2)})`);
  assert.ok(br(noonZ) > br(noonH), "the horizon is paler than the zenith");
  assert.ok(SA.lum(noonH) > SA.lum(noonZ), "and brighter");
  const setH = SA.scatter(view(2, 0), sunAt(1)), setZ = SA.scatter([0, 1, 0], sunAt(1));
  assert.ok(setH[0] > setH[1] && setH[1] > setH[2], "sunset horizon toward the sun: r > g > b");
  assert.ok(br(setH) < 0.1 * br(noonH), "far redder than the noon horizon");
  assert.ok(br(setZ) > br(setH), "the sunset zenith stays the bluer end");
  for (const c of [noonZ, noonH, setH, setZ, SA.scatter(view(10, 45), sunAt(-4))])
    assert.ok(c.every((v) => Number.isFinite(v) && v >= 0), "finite and non-negative, the sun below the horizon included");
});

test("skyAtmo exposure pins the model zenith to the authored zenith luminance, bounded", () => {
  const authored = [0.18, 0.40, 0.78];
  for (const deg of [70, 30, 5, 1]) {
    const k = SA.exposure(sunAt(deg), authored);
    const z = SA.scatter([0, 1, 0], sunAt(deg)).map((v) => v * k);
    assert.ok(Math.abs(SA.lum(z) - SA.lum(authored)) < 1e-9, `${deg} deg`);
  }
  assert.ok(SA.exposure(sunAt(-60), authored) <= 1e4);
  assert.equal(SA.exposure(sunAt(30), [0, 0, 0]), 0);
});

/* ── skyAtmo: the real factory through three's node builders ─────────────── */
installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
const TSL = THREE.TSL;
for (const f of ["js/render/three/tsl-chunks.js", "js/render/three/tsl-sky.js"]) vm.runInThisContext(read(f), { filename: absSrc(f) });

async function skyShader(lang, { atmo, vol = false, volSkip, lut = false }) {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  const had = globalThis.GfxQuality;
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });   // the WGSL builder asks; fake GL lacks it
    if (atmo || vol) globalThis.GfxQuality = { feature: (n) => (atmo && n === "skyAtmo") || (vol && n === "cloudsVol") };
    const sky = globalThis.TLXShaders.sky(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), cache: true, volSkip });
    const build = (m) => {
      const B = lang === "WGSL" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
      const b = new B(new THREE.Mesh(new THREE.PlaneGeometry(), m), renderer);
      b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
      return b.fragmentShader;
    };
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.colorNode = sky.node;
    const src = build(mat);
    // A noon update drives derive() + atmoDerive() through the real factory.
    sky.update({ sunDir: [0.3, 0.9, 0.3], sunColor: [1, 0.97, 0.9], zenith: [0.18, 0.4, 0.78], horizon: [0.6, 0.72, 0.86], cloud: 0.4, time: 10 });
    const out = { src, atmo: sky.atmo, volSkip: sky.volSkip, lutSrc: lut && sky.atmoLut ? build(sky.atmoLut.mat) : null };
    sky.dispose();
    return out;
  } finally {
    if (had === undefined) delete globalThis.GfxQuality; else globalThis.GfxQuality = had;
    renderer.dispose();
  }
}

const taps = (src) => (src.match(/\b(textureLod|textureSampleLevel)\s*\(/g) || []).length;
for (const lang of ["WGSL", "GLSL"]) test(`skyAtmo: the sky node builds in ${lang}; on adds one LUT tap, the march lives in the LUT bake`, async () => {
  const off = await skyShader(lang, { atmo: false }), on = await skyShader(lang, { atmo: true, lut: true });
  assert.deepEqual([off.atmo, on.atmo], [false, true]);
  // The layouted march: absent off, absent from the sky fragment on (#14257 S1), present in the LUT bake material.
  const march = /apexSkyAtmo/;
  assert.deepEqual([off.src, on.src, on.lutSrc].map((src) => march.test(src)), [false, false, true]);
  // Two more explicit-LOD taps: the cloud self-shadow cache tap (skyAtmo since #7919) and the one sky-view LUT tap.
  assert.equal(taps(on.src) - taps(off.src), 2, "on: the self-shadow tap plus exactly one LUT tap");
  // #14445: with the dome on, the painted gradient sits behind `A.w < 1`; without it the paint is unconditional.
  const guard = /if \( \( [\w.]+ < 1\.0 \) \) \{\s*if \( \( \w+(?:\.y)? >= 0\.0 \) \) \{/;
  assert.deepEqual([off.src, on.src].map((src) => guard.test(src)), [false, true]);
  const forcedOff = await (async () => {
    globalThis.GfxQuality = { feature: () => true };
    try {
      const fg = makeFakeGL(), r = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
      await r.init();
      const sky = globalThis.TLXShaders.sky(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), cache: true, atmo: false });
      r.dispose();
      return [sky.atmo, sky.atmoLut];
    } finally { delete globalThis.GfxQuality; }
  })();
  assert.deepEqual(forcedOff, [false, null], "ctx.atmo === false wins over the feature, and builds no LUT");
});

/* ── skyAtmo LUT (#14257 S1): the tap against scatter() ─────────────────── */
// IEEE half rounding (the RGBA16F target): 11 significant bits.
const half = (x) => { if (x === 0) return 0; const e = Math.max(Math.floor(Math.log2(Math.abs(x))), -14); const q = 2 ** (e - 10); return Math.round(x / q) * q; };
function lutTap(s) {
  const { W, H } = SA.LUT, az = SA.lutAz(s), tex = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) tex.push(SA.scatter(SA.lutDir(i / (W - 1), j / (H - 1), az), s).map(half));
  return (d) => {
    const [u, v] = SA.lutCoord(d, az), x = u * (W - 1), y = v * (H - 1);
    const i0 = Math.min(Math.floor(x), W - 2), j0 = Math.min(Math.floor(y), H - 2), fx = x - i0, fy = y - j0, T = (i, j) => tex[j * W + i];
    return [0, 1, 2].map((c) => (T(i0, j0)[c] * (1 - fx) + T(i0 + 1, j0)[c] * fx) * (1 - fy) + (T(i0, j0 + 1)[c] * (1 - fx) + T(i0 + 1, j0 + 1)[c] * fx) * fy);
  };
}
test("skyAtmo LUT: the bilinear fp16 tap matches scatter() x exposure within 1/255 on an (up, mu) grid", () => {
  const authored = [0.18, 0.40, 0.78];
  for (const [el, bound] of [[70, 1], [30, 1], [8, 1], [2, 1], [0.2, 1], [-2, 3]]) {
    const e = el * Math.PI / 180, s = [Math.cos(e) * 0.6, Math.sin(e), Math.cos(e) * 0.8];
    const k = SA.exposure(s, authored), tap = lutTap(s), az = SA.lutAz(s);
    let worst = 0;
    // The grid in (up, mu): elevation x azimuth from the sun's compass, both sides of its vertical plane.
    for (let a = -180; a <= 180; a += 2.3) for (let b = 0; b <= 90; b += 0.41) {
      const up = Math.sin(b * Math.PI / 180), r = Math.cos(b * Math.PI / 180), ca = Math.cos(a * Math.PI / 180), sa = Math.sin(a * Math.PI / 180);
      const d = [r * (ca * az[0] - sa * az[1]), Math.max(up, 0), r * (ca * az[1] + sa * az[0])];
      const ref = SA.scatter(SA.lutDir(...SA.lutCoord(d, az), az), s), got = tap(d);
      for (let c = 0; c < 3; c++) {   // the fragment's min(x k, 8); HDR above 1 is compared relative
        const R = Math.min(ref[c] * k, 8), G = Math.min(got[c] * k, 8);
        worst = Math.max(worst, Math.abs(G - R) / Math.max(1, R));
      }
    }
    assert.ok(worst * 255 <= bound, `sun ${el} deg: worst ${(worst * 255).toFixed(2)}/255 > ${bound}/255`);
  }
});

test("skyAtmo LUT: lutCoord inverts lutDir, and the elevation rows crowd the horizon", () => {
  const az = SA.lutAz([0.3, 0.5, -0.8]);
  for (const [u, v] of [[0, 0.5], [0.25, 0.1], [0.5, 0.9], [1, 0.3], [0.77, 1]]) {
    const [u2, v2] = SA.lutCoord(SA.lutDir(u, v, az), az);
    if (v < 1) assert.ok(Math.abs(u2 - u) < 1e-6, `u ${u}`);   // the zenith row has no azimuth
    assert.ok(Math.abs(v2 - v) < 1e-6, `v ${v}`);
  }
  const H = SA.LUT.H, el = (j) => Math.asin(SA.lutDir(0, j / (H - 1), az)[1]) * 180 / Math.PI;
  assert.ok(el(1) - el(0) < 0.02 && el(H - 1) - el(H - 2) > 1.5, "sub-0.02 deg rows at the horizon, > 1.5 deg at the zenith");
});

test("skyAtmo LUT: bakes once per sun move before the scene pass, restores the renderer, retires on a throw", async () => {
  globalThis.GfxQuality = { feature: (n) => n === "skyAtmo" };
  try {
    const sky = globalThis.TLXShaders.sky(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL) });
    const prev = { t: "scene-rt" };
    const r = { autoClear: true, t: prev, mrt: "mrt", draws: [], getRenderTarget() { return this.t; }, setRenderTarget(t) { this.t = t; },
      getMRT() { return this.mrt; }, setMRT(m) { this.mrt = m; }, render(sc) { this.draws.push({ sc, t: this.t, mrt: this.mrt, ac: this.autoClear }); } };
    const noon = { sunDir: [0.3, 0.9, 0.3], sunColor: [1, 1, 1], zenith: [0.18, 0.4, 0.78], horizon: [0.6, 0.7, 0.86], cloud: 0, time: 1 };
    sky.cacheDrawWarm(r);   // the draw warm ahead of any real sun: builds the pipeline, never marks the LUT ready
    assert.deepEqual([sky.atmoState().ready, sky.atmoState().dirty], [false, true]);
    r.draws.length = 0;
    sky.update(noon);
    assert.equal(sky.atmoState().weight, 0, "no bake yet: the painted dome only");
    sky.cacheStep(r);
    assert.deepEqual([r.draws.length, r.draws[0].t === sky.atmoLut.rt, r.draws[0].mrt, r.draws[0].ac], [1, true, null, false],
      "one draw into the LUT target, no MRT, no clear");
    assert.deepEqual([r.t, r.mrt, r.autoClear], [prev, "mrt", true], "the renderer as it was");
    assert.deepEqual([sky.atmoState().ready, sky.atmoState().weight], [true, 1]);
    sky.update({ ...noon, time: 2 }); sky.cacheStep(r);
    sky.update({ ...noon, zenith: [0.2, 0.4, 0.8] }); sky.cacheStep(r);
    assert.equal(r.draws.length, 1, "the clock and the authored zenith (exposure only) never re-bake");
    const before = sky.atmoState().azB;
    sky.update({ ...noon, sunDir: [-0.3, 0.85, 0.35] });
    assert.deepEqual(sky.atmoState().azB, before, "no bake yet: the tap still decodes by the baked compass");
    sky.cacheStep(r);
    assert.equal(r.draws.length, 2, "a sun move re-bakes");
    assert.notDeepEqual(sky.atmoState().azB, before, "the bake adopts the new compass");
    sky.update({ ...noon, sunDir: [0.3, 0.8, 0.4], stars: true }); sky.cacheStep(r);
    assert.equal(r.draws.length, 2, "night: weight 0, no bake");
    r.render = () => { throw new Error("lost"); };
    sky.update({ ...noon, sunDir: [0.2, 0.9, 0.3] });
    assert.throws(() => sky.cacheStep(r), /lost/, "the failure reaches tlx.js's log");
    assert.deepEqual([sky.atmoState().dead, sky.atmoState().weight], [true, 0], "retired: the painted dome");
    assert.equal(r.t, prev, "restored after the throw");
    sky.dispose();
  } finally { delete globalThis.GfxQuality; }
});

/* ── cloudsVol clear-sky early-out (#14257 S2) ──────────────────────────── */
// A CPU twin of the column's coverage (cloudVol's dens, the caller's mid-slice f and plane cov) in the SKY noise
// family. Colour is left out: a skipped column contributes volMean 0, so coverage lost is the whole error.
const fr = (x) => x - Math.floor(x), lerp = (a, b, t) => a + (b - a) * t;
const sst = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const h2 = (x, y) => { let px = fr(x * 127.1), py = fr(y * 311.7); const d = px * (px + 34.5) + py * (py + 34.5); px += d; py += d; return fr(px * py); };
const vn = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  return lerp(lerp(h2(ix, iy), h2(ix + 1, iy), fx), lerp(h2(ix, iy + 1), h2(ix + 1, iy + 1), fx), fy); };
const fb = (x, y) => { let s = 0, a = 0.5; for (let o = 0; o < 4; o++) { s += vn(x, y) * a; x *= 2.02; y *= 2.02; a *= 0.5; } return s; };
function slab(cloud, dx, dz, up, drift) {
  const covLo = 0.5 - cloud * 0.42, defMix = 0.85, fade = sst(0.013, 0.05, up);
  const dens = (cx, cz) => { const f = fb(cx, cz), bl = fb(cx * 2.3 + 11.7, cz * 2.3 + 4.3);
    let v = sst(covLo, 0.84, f) * fade; v = lerp(v, Math.max(v, sst(0.42, 0.80, f * 0.6 + bl * 0.45) * fade), defMix);
    return { f, v: lerp(v, sst(0.18, 0.82, v), 0.5) }; };
  let acc = 0;
  for (let i = 0; i < 7; i++) { const h = 0.42 + 0.12 * (i / 3 - 1); acc += dens(dx / up * h + drift[0], dz / up * h + drift[1]).v; }
  const mid = dens(dx / up * 0.42 + drift[0], dz / up * 0.42 + drift[1]);
  return { column: acc / 7, f: mid.f, cov: mid.v, covLo };
}
test("cloudsVol early-out: on a fixed seed it skips clear sky and loses under 1/255 of coverage on average", () => {
  const drift = [0.1, 0.04];
  for (const [cloud, minSkip, maxWorst] of [[0.2, 0.4, 0.15], [0.44, 0.3, 0.01], [0.8, 0, 0.001]]) {
    let n = 0, skip = 0, lost = 0, worst = 0;
    for (let el = 1; el < 89; el += 0.7) for (let az = 0; az < 360; az += 2.1) {
      const e = el * Math.PI / 180, a = az * Math.PI / 180, up = Math.sin(e);
      if (up <= 0.012) continue;
      const c = slab(cloud, Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), up, drift);
      n++;
      // The TSL gate: march unless up < VOL_SKIP_UP, the plane is covered, or f is within VOL_SKIP_M of covLo.
      if (up < 0.2 || c.cov > 0 || c.f >= c.covLo - 0.15) continue;
      skip++;
      const l = Math.max(0, c.column - c.cov); lost += l; worst = Math.max(worst, l);
    }
    assert.ok(skip / n >= minSkip, `cloud ${cloud}: skipped ${(100 * skip / n).toFixed(1)} %`);
    assert.ok(lost / n < 1 / 255, `cloud ${cloud}: mean coverage lost ${(lost / n).toFixed(5)}`);
    // The tail is why the flag ships off: a wisp the mid slice missed, up to ~0.1 at thin cloud.
    assert.ok(worst <= maxWorst, `cloud ${cloud}: worst column lost ${worst.toFixed(4)}`);
  }
});

test("cloudsVol early-out: the lab flag is off by default; on, the march sits behind one branch", async () => {
  const def = await skyShader("GLSL", { atmo: false, vol: true });
  const off = await skyShader("GLSL", { atmo: false, vol: true, volSkip: false });
  const on = await skyShader("GLSL", { atmo: false, vol: true, volSkip: true });
  assert.deepEqual([def.volSkip, off.volSkip, on.volSkip], [false, false, true]);
  assert.equal(def.src, off.src, "default: today's graph, node for node");
  assert.notEqual(on.src, off.src, "on: the march sits behind the skip branch");
});

// #10301 m3: the cloudsVol march's silver lining raised the loop-invariant sun dot to the 6th power on every one of the
// VOL_N steps. Built through three's real GLSL builder, the layouted apexSkyCloudVol body now takes that pow before its
// step loop and none inside it.
test("cloudsVol: apexSkyCloudVol computes pow(sd, 6.0) once, before its step loop", async () => {
  const { src } = await skyShader("GLSL", { atmo: false, vol: true });
  const at = src.search(/vec4 apexSkyCloudVol\s*\(/);
  assert.ok(at >= 0, "the layouted cloud-volume function is emitted");
  const loop = src.indexOf("for (", at);
  let i = src.indexOf("{", loop), depth = 0, end = -1;
  for (; i < src.length; i++) { if (src[i] === "{") depth++; else if (src[i] === "}" && --depth === 0) { end = i; break; } }
  assert.ok(loop > at && end > loop, "a step loop with a closed body");
  const pow6 = (s) => (s.match(/pow\( [^,()]+, 6\.0 \)/g) || []).length;
  assert.equal(pow6(src.slice(loop, end)), 0, "no 6th power inside the step loop");
  assert.equal(pow6(src.slice(at, loop)), 1, "the 6th power is taken once, before the loop");
});
