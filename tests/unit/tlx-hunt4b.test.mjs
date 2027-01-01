/* TLX perf hunt 4, lane TLX-W (2026-10-14). No browser, no GPU: the REAL tlx-chunked packer, and three r186's REAL
 * WebGPURenderer({ forceWebGL }) over the no-op WebGL2 context (tests/helpers/fake-webgl2.mjs). A unit test of a
 * backend is not evidence it runs: the follow-up is a frozen TLX A/B and gpu-census.yml (macos).
 *   A-W2  4-byte vertex strides on three's WebGL2 backend (apex26.tlxPad4): every packed attribute that missed a
 *         4-byte stride (normal Int16x3n, colour Uint8x3n / Float16x3, mat Float16x1) is widened with the values
 *         the shader reads unchanged; WebGPU (fmt24) and the tools' raw pack are untouched.
 *   A-H5  the mirror target's mip chain capped (apex26.tlxMirMips, default 3 levels) at what the HUD inset's implicit
 *         LOD can reach; the cockpit glass latches the full chain.
 *   A-P1  the scene depth is discarded on frames whose post chain reads none of it (apex26.tlxDepthDiscard): the
 *         real tlx-post rule (GLX's needDepth) and the WebGL2 invalidateFramebuffer on the scene FBO.
 *   A-W1  the program warm's last stage DRAWS what the first frame draws (apex26.tlxDrawWarm; off on software
 *         adapters): the real startProgramWarm, every draw 1x1 and off the canvas, every touched state restored.
 *   #7601 #7420 row 4: the mirror pass skips a plain identity record whose padded rest box is outside its frustum;
 *         row 5: the post QuadMesh and its camera compose no matrix on a post render. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { ROOT, read } from "../helpers/root.mjs";




const CHUNKED = read("js/render/three/tlx-chunked.js");

installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
if (!globalThis.localStorage) globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
const TSL = THREE.TSL;
seedTlxUtil();
for (const f of ["js/render/three/tlx-util.js", "js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js",
  "js/render/three/tsl-viewport.js", "js/render/three/tsl-chunks.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js",
  "js/render/three/tsl-aa.js", "js/render/three/tsl-gi.js", "js/render/three/tsl-post.js", "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js",
  "js/render/three/tlx-shadow-math.js", "js/render/three/tlx-shadow.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });

// ── A-W2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// The real module, loaded with a given apex26.* store (the knob is read once, at load, like apex26.tlxPack).
function packer(ls = {}, constructors = {}) {
  const sb = { window: {}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null) }, Frustum: {},
    Float32Array, Uint32Array, Uint16Array, Uint8Array, Int16Array, Int32Array, Math, ...constructors };
  vm.createContext(sb);
  seedTlxUtil(sb, sb.localStorage);
  vm.runInContext(CHUNKED, sb, { filename: absSrc("js/render/three/tlx-chunked.js") });
  return sb.window.TLXShaders;
}
function decodeHalf(h) {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, m = h & 0x3ff;
  if (e === 0) return s * m * Math.pow(2, -24);
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * Math.pow(2, e - 15);
}
// What the GPU's vertex fetch hands the shader: one vertex's components, as floats.
function fetch(attr, v) {
  const a = attr.array, k = attr.itemSize, out = [];
  for (let c = 0; c < k; c++) {
    const x = a[v * k + c];
    out.push(attr.isFloat16BufferAttribute ? decodeHalf(x)
      : a instanceof Int16Array && attr.normalized ? Math.max(x / 32767, -1)
      : a instanceof Uint8Array && attr.normalized ? x / 255 : x);
  }
  return out;
}
const stride = (attr) => attr.itemSize * attr.array.BYTES_PER_ELEMENT;
// A small geometry covering every pack branch: unit normals (snorm16), in-range colours (unorm8), an HDR colour
// (emissive 2.6, half), whole and fractional MAT ids (half; 15.4 is the flag material's wave phase), and trk.
const N = 7;
const SRC = {
  nrm: Float32Array.from({ length: N * 3 }, (_, i) => [0.6, -0.8, 0, 1.00005, 0, -1, 0.267, 0.534, 0.802][i % 9]),
  col: Float32Array.from({ length: N * 3 }, (_, i) => [0, 0.5, 1, 0.25, 0.75, 0.125, 0.9, 0.1, 0.33][i % 9]),
  hdr: Float32Array.from({ length: N * 3 }, (_, i) => [2.6, 1.05, 0.25][i % 3]),
  mat: Float32Array.from({ length: N }, (_, i) => [0, 3, 15.4, 7, 255, 1, 15.4][i]),
  mat300: Float32Array.from({ length: N }, (_, i) => [0, 300, 2.5, 7, 1, 1, 15.4][i]),
  trk: Float32Array.from({ length: N * 3 }, (_, i) => i * 13.7),
};
const CASES = [["normal", "nrm", 3, "unit", 0], ["color", "col", 3, "unorm", 1], ["color (HDR)", "hdr", 3, "unorm", 1],
  ["mat", "mat", 1, "id", null], ["mat (> 255)", "mat300", 1, "id", null], ["trk", "trk", 3, null, null]];

test("WebGPU normal packing allocates only final storage and preserves the padded Float32 fetch", () => {
  const allocations = [];
  const constructors = Object.fromEntries([Float32Array, Int16Array].map(Type => [Type.name, new Proxy(Type, {
    construct(target, args) { const a = Reflect.construct(target, args); allocations.push(a.byteLength); return a; },
  })]));
  // Include values either side of a quantisation midpoint, float noise at
  // the admission edge, negative zero and ordinary non-Float32 JS inputs.
  const mid = 0.5 / 32767;
  const values = [mid - 1e-13, mid + 1e-13, -0, 1.00009, -1.00009, 0.3, -0.8, 0.6, 1];
  for (const src of [values, new Float32Array(values)]) for (const off of [false, true]) {
    const ls = off ? { "apex26.tlxPack": "0" } : {};
    const p = packer(ls, constructors), reference = packer(ls);
    const padded = new Float32Array(src.length / 3 * 4);
    for (let v = 0; v < src.length / 3; v++) padded.set(src.slice(v * 3, v * 3 + 3), v * 4);
    const expected = reference.packAttr(THREE, padded, padded.length, 4, "unit", true);
    allocations.length = 0;
    const actual = p.packAttr(THREE, src, src.length, 3, "unit", true);
    assert.deepEqual(allocations, [actual.array.byteLength], "one allocation: the final attribute, with no full-size temporary");
    assert.equal(actual.itemSize, expected.itemSize);
    assert.equal(actual.count, expected.count);
    assert.equal(actual.normalized, expected.normalized);
    assert.equal(actual.array.constructor.name, expected.array.constructor.name);
    assert.deepEqual(Array.from(actual.array), Array.from(expected.array));
    assert.equal(p.packStats.savedMB, reference.packStats.savedMB);
  }
  for (const invalid of [1.0001, -1.1, NaN, Infinity, -Infinity]) {
    const p = packer();
    const actual = p.packAttr(THREE, [invalid, 0, 1], 3, 3, "unit", true);
    assert.ok(actual.array instanceof Float32Array, "out-of-range / nonfinite normals retain the wide fallback");
    assert.deepEqual(Array.from(actual.array), [Math.fround(invalid), 0, 1, 0]);
    assert.equal(actual.itemSize, 4);
  }
});

test("A-W2: on WebGL2 every packed attribute has a 4-byte stride and fetches the same values; w is 0 (normal) / 1 (colour)", () => {
  const on = packer(), off = packer({ "apex26.tlxPad4": "0" });
  assert.equal(on.packStats.pad4On, true, "default ON");
  assert.equal(off.packStats.pad4On, false, "apex26.tlxPad4=0 restores the narrow strides");
  let narrowMisses = 0;
  for (const [name, key, k, kind, w] of CASES) {
    const len = N * k;
    const narrow = off.packAttr(THREE, SRC[key], len, k, kind, false);
    const wide = on.packAttr(THREE, SRC[key], len, k, kind, false);
    if (stride(narrow) % 4) narrowMisses++;
    assert.equal(stride(wide) % 4, 0, `${name}: ${wide.array.constructor.name}x${wide.itemSize} is a ${stride(wide)}-byte stride`);
    assert.equal(wide.array.length / wide.itemSize, N, `${name}: same vertex count`);
    for (let v = 0; v < N; v++) {
      const a = fetch(narrow, v), b = fetch(wide, v);
      assert.deepEqual(b.slice(0, k), a, `${name} vertex ${v}: the shader reads the same floats`);
      if (wide.itemSize === 4 && k === 3) assert.equal(b[3], w, `${name} vertex ${v}: w`);
    }
    if (narrow.isFloat16BufferAttribute && k === 1) {
      assert.ok(!wide.isFloat16BufferAttribute && wide.array instanceof Float32Array, `${name}: a 1-wide half becomes Float32`);
      assert.equal(wide.array[2], decodeHalf(narrow.array[2]), "the DECODED half (15.3984375), not the source 15.4");
    }
  }
  assert.equal(narrowMisses, 5, "control: normal, colour, HDR colour and both mats miss 4 bytes without the pad (trk does not)");
  assert.ok(on.packStats.pad4 >= 4 && on.packStats.pad4MB > 0, "packStats counts the widened attributes");
});

test("A-W2: padded WebGL2 normals allocate only final storage and preserve narrow quantization", () => {
  const mid = 0.5 / 32767;
  const values = [mid - 1e-13, mid + 1e-13, -0, 1.00009, -1.00009, 0.3, -0.8, 0.6, 1];
  for (const src of [values, new Float32Array(values), new Float64Array(values)]) {
    const allocations = [];
    class CountedInt16Array extends Int16Array {
      constructor(...args) { super(...args); allocations.push(this.byteLength); }
    }
    const sb = { window: {}, localStorage: { getItem: () => null }, Frustum: {},
      Float32Array, Uint32Array, Uint16Array, Uint8Array, Int16Array: CountedInt16Array, Int32Array, Math };
    seedTlxUtil(sb, sb.localStorage);
    vm.runInNewContext(CHUNKED, sb, { filename: absSrc("js/render/three/tlx-chunked.js") });
    const p = sb.window.TLXShaders;
    const narrow = packer({ "apex26.tlxPad4": "0" }).packAttr(THREE, src, src.length, 3, "unit", false);
    const actual = p.packAttr(THREE, src, src.length, 3, "unit", false);
    assert.deepEqual(allocations, [actual.array.byteLength], "no Int16x3 temporary before widening");
    assert.equal(actual.itemSize, 4); assert.equal(actual.count, src.length / 3); assert.equal(actual.normalized, true);
    for (let v = 0; v < actual.count; v++) {
      assert.deepEqual(fetch(actual, v), [...fetch(narrow, v), 0], "same quantization, with a zero fourth lane");
    }
    assert.equal(p.packStats.small, 1); assert.equal(p.packStats.pad4, 1);
    assert.equal(p.packStats.savedMB, src.length * 2 / 1048576);
    assert.equal(p.packStats.pad4MB, src.length / 3 * 2 / 1048576);
  }
  for (const invalid of [1.00011, -1.1, NaN, Infinity, -Infinity]) {
    const p = packer(), src = [invalid, 0, 1];
    const actual = p.packAttr(THREE, src, src.length, 3, "unit", false);
    assert.ok(actual.array instanceof Float32Array, "invalid normals retain the original wide fallback");
    assert.equal(actual.itemSize, 3); assert.equal(actual.normalized, false);
    assert.deepEqual(Array.from(actual.array), Array.from(new Float32Array(src)));
    assert.equal(p.packStats.pad4, 0);
  }
  const unpacked = packer({ "apex26.tlxPack": "0" }).packAttr(THREE, values, values.length, 3, "unit", false);
  assert.equal(unpacked.itemSize, 3); assert.ok(unpacked.array instanceof Float32Array);
});

test("A-W2: WebGPU (fmt24) and the tools' raw pack (no fmt24) are untouched by the knob", () => {
  const on = packer(), off = packer({ "apex26.tlxPad4": "0" });
  for (const fmt24 of [true, undefined]) {
    for (const [name, key, k, kind] of CASES) {
      const a = off.packAttr(THREE, SRC[key], N * k, k, kind, fmt24), b = on.packAttr(THREE, SRC[key], N * k, k, kind, fmt24);
      assert.equal(b.array.constructor.name, a.array.constructor.name, `${name} fmt24=${fmt24}: type`);
      assert.equal(b.itemSize, a.itemSize, `${name} fmt24=${fmt24}: width`);
      assert.deepEqual(Array.from(b.array), Array.from(a.array), `${name} fmt24=${fmt24}: bytes`);
    }
  }
  assert.equal(on.packStats.pad4, 0, "nothing widened");
  // Only explicit WebGL2 mode widens narrow packed strides. Compare the
  // actual shader fetch so the policy survives helper extraction.
  const narrow = off.packAttr(THREE, SRC.nrm, N * 3, 3, "unit", false);
  const wide = on.packAttr(THREE, SRC.nrm, N * 3, 3, "unit", false);
  assert.equal(narrow.itemSize, 3); assert.equal(wide.itemSize, 4);
  assert.equal(stride(narrow), 6); assert.equal(stride(wide), 8);
  for (let v = 0; v < N; v++) assert.deepEqual(fetch(wide, v).slice(0, 3), fetch(narrow, v));
  for (const fmt24 of [true, undefined]) {
    const a = on.packAttr(THREE, SRC.nrm, N * 3, 3, "unit", fmt24);
    assert.equal(a.itemSize, fmt24 === true ? 4 : 3);
  }
});

test("A-W2: the lit program reads a widened colour as vec3 and a Float32 mat as float — the same inputs, one wider fetch", async (t) => {
  const P = packer();
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow: null,
    ssrTag: false, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16 });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute("normal", P.packAttr(THREE, SRC.nrm, N * 3, 3, "unit", false));
  g.setAttribute("color", P.packAttr(THREE, SRC.col, N * 3, 3, "unorm", false));
  g.setAttribute("mat", P.packAttr(THREE, SRC.mat, N, 1, "id", false));
  g.setAttribute("trk", P.packAttr(THREE, SRC.trk, N * 3, 3, null, false));
  assert.equal(g.getAttribute("color").itemSize, 4);
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 0, 5); cam.updateMatrixWorld();
  const m = new THREE.Mesh(g, lit.makeMaterial({ roughness: 0.6 })); m.frustumCulled = false; scene.add(m);
  renderer.render(scene, cam);
  const vs = fg.shaders.find((s) => /\bin\s+vec4\s+color\b/.test(s));
  assert.ok(vs, "the vertex stage declares the widened colour as a vec4 input");
  assert.match(vs, /\bcolor\.xyz\b/, "and reads its .xyz (attribute(\"color\", \"vec3\"))");
  assert.match(vs, /\bin\s+float\s+mat\b/, "mat is a float input either way");
});

// ── A-H5 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const TLX = read("js/render/three/tlx.js");
// The mirror target's shape and mip rules (tlx-mirror.js, carved from tlx.js in #7875 PR B), evaluated INSIDE each
// rig so it reads that rig's localStorage / DevFlags stand-ins, as TLX.create's instance reads the page's.
const MIR_SRC = read("js/render/three/tlx-mirror.js");
const MIRROR = `const TLXMirror = (function () { ${MIR_SRC}\nreturn TLXMirror; })();`;
const tslice = (from, to) => {
  const a = TLX.indexOf(from), b = TLX.indexOf(to, a);
  assert.ok(a > 0 && b > a, `tlx.js block "${from.trim()}" moved — check this test, not the code`);
  return TLX.slice(a, b);
};
// #7601: the mirror loop's plain-record cull (#7420 row 4), verbatim; the rigs below run it.
const MIR_CULL = tslice("      const MIR_MOTION_PAD = 2,", "      function makeSplit(geo, data) {");
// prepareMirrorTarget and the H5 level rule, verbatim, over three r186 on the fake WebGL2; the surroundings are
// stand-ins. rect() is mirrorRect's canvas fractions at a 1280 x 720 render size.
async function mirrorRig(t, ls = {}) {
  const fg = makeFakeGL(1280, 720);
  const storage = [];
  let mips = 0;
  fg.gl.texStorage2D = (...a) => { storage.push(a[1]); };
  fg.gl.generateMipmap = () => { mips++; };
  const deleted = { tex: 0 }, hooks = { post: 0, fx: [] };
  fg.gl.deleteTexture = () => { deleted.tex++; };
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  const latchLs = { getItem: (k) => (k in ls ? ls[k] : null) };
  const latchBox = {};
  seedTlxUtil(latchBox, latchLs);
  const mk = new Function("THREE", "TSL", "localStorage", "TLXUtil", "hooks", "renderer", "scene", `"use strict";
    ${MIRROR}
    let mirRT = null, mirCam = null, _mirRect = null, _mirActive = false, _warmPending = null, _mirRenders = 0, _blitRT = null;
    let _mirReleaseWait = null, _mirReady = false, _mirFreeze = false, _litSharedFor = null;
    const W = 1280, H = 720, presentW = 1280, presentH = 720;
    const _instPerPass = true, skipBatches = () => false, _mirWarmSwap = () => {}, wantSpatialUpscale = () => false;
    const post = { hdrOk: () => true, releaseMirror: () => { hooks.post++; } };
    const fx = { updateFrame() {}, releaseTexture: (tex) => { hooks.fx.push(tex); } };
    const lit = { updateFrame() {} }, drawList = { n: 0 }, _mirVP = new Float32Array(16), _kidsMir = [];
    const _softBlit = false, _envActive = false, mirrorWarmGate = () => false, softGpu = () => hooks.soft === true;
    let envRT = null, envReady = false, _envBlank = false;   // mirrorBegin restores setEnvStr from these, as begin() does
    const isWebGPU = () => !!(renderer && renderer.backend && renderer.backend.isWebGPUBackend);   // tlx.js's one spelling (#7926)
    const resetRecs = () => {}, _kidsBegin = () => {}, _poolShow = () => {}, _hideUndrawnInstanced = () => {}, pinSkyMaterial = () => {}, softOutRT = () => null;
    let _mirDead = false, _mirErr, _mirEye, _mirCull, _mirFog, _mirUsed, _dMatUsed, _fxMatUsed, _gpuLastOperation;
    let _instStamp = 0, _poolBatch = 0, _mirFails = 0, _mirFlip = true, _mirGlass = 0;
    let mirrorRearView = false;
    const resetMirrorRoadStats = () => {};
    const _mirRectScratch = [0, 0, 0, 0];
    const _mirCapW = 1024, _mirCapH = 512;   // mirrorBegin's clamp below mirrorHi (ULTRA+ raises it to 2048 x 1024)
    ${MIR_CULL}
    ${tslice("      function prepareMirrorTarget(w, h, forWarm) {", "      let _envOptOut = true;")}
    const backend = { ${tslice("        mirrorBegin(frame, w, h, rearView) {", "        // THE COCKPIT'S LIVE GLASS (gfx.js; GLX post.js")} };
    return { backend, prepareMirrorTarget, rt: () => mirRT, cam: () => mirCam, rect(r) { _mirRect = r; }, release: backend.releaseMirror,
      busy(active, warm) { _mirActive = active; _warmPending = warm; }, blit(rt) { if (rt !== undefined) _blitRT = rt; return _blitRT; }, rendered() { _mirRenders++; }, renders: () => _mirRenders,
      glass(lod = Infinity) { _mt.glassDrawn(); _mt.noteGlass(lod, lod < Infinity); } };`);
  const M = mk(THREE, TSL, latchLs, latchBox.TLXUtil, hooks, renderer, scene);
  // One mirror frame: mirrorBegin's prepareMirrorTarget(w, h), then mirrorEnd's render into the target.
  const frame = (w, h) => {
    M.prepareMirrorTarget(w, h);
    renderer.setRenderTarget(M.rt()); renderer.render(scene, cam); renderer.setRenderTarget(null);
  };
  return { M, renderer, frame, storage, mipCount: () => mips, deleted, hooks };
}
// The census's helmet-cam mirror: a 461 x 132 target (SS 2) over its 230 x 66 px HUD rect — ratio 2.004, LOD ~1.
const RECT = [0.4, 0.02, 230.4 / 1280, 66 / 720];

test("A-H5: the mirror target stores and regenerates 3 levels, not 9, while only the inset reads it", async (t) => {
  const h = await mirrorRig(t);
  h.M.rect(RECT);
  h.frame(461, 132);
  const rt = h.M.rt();
  assert.equal(rt.texture.mipmaps.length, 3, "texture.mipmaps.length is the count three's Textures.getMipLevels takes");
  assert.equal(h.storage[0], 3, "texStorage2D allocates 3 colour levels (a 461 px chain is 9)");
  assert.ok(h.mipCount() >= 1, "the levels still regenerate after the mirror render");
  assert.equal(rt.texture.generateMipmaps, true);
  assert.equal(rt.texture.minFilter, THREE.LinearMipmapLinearFilter, "the same sampling state");
  // A rect the target over-samples further (ratio 7.7, LOD up to ~2.9): levels 0..3 can be touched, +slop -> 5.
  const h2 = await mirrorRig(t);
  h2.M.rect([0.4, 0.02, 60 / 1280, 17 / 720]);
  h2.frame(461, 132);
  assert.equal(h2.M.rt().texture.mipmaps.length, 5, "the cap yields to every level the inset's LOD can reach");
  // Same size, a rect that asks for more later: the target grows (and is re-allocated), never shrinks.
  h.M.rect([0.4, 0.02, 60 / 1280, 17 / 720]);
  h.frame(461, 132);
  assert.equal(h.M.rt().texture.mipmaps.length, 5);
  assert.equal(h.storage.filter((n) => n > 1).length, 2, "one re-allocation");
  h.M.rect(RECT); h.frame(461, 132);
  assert.equal(h.M.rt().texture.mipmaps.length, 5, "no shrink at the same size (no churn)");
});

test("perf hunt 5 F1: the cockpit glass grows the chain to its bounded LOD, not the full 9 levels", async (t) => {
  const h = await mirrorRig(t);
  h.M.rect(RECT);
  h.frame(461, 132);
  assert.equal(h.M.rt().texture.mipmaps.length, 3);
  h.M.glass(1.84);   // drawMirrorGlass at the live helmet pose (mip-footprint-lod.test.mjs)
  h.frame(461, 132);
  assert.equal(h.M.rt().texture.mipmaps.length, 4, "ceil(1.84 + 0.25) + 1 levels");
  assert.equal(h.storage.filter((n) => n > 1).at(-1), 4, "re-allocated with 4 levels, not 9");
  h.M.glass(1.2); h.frame(461, 132);
  assert.equal(h.M.rt().texture.mipmaps.length, 4, "the session max: a smaller footprint never shrinks it");
  h.M.glass(3.1); h.frame(461, 132);
  assert.equal(h.M.rt().texture.mipmaps.length, 5, "a larger one grows it");
});

test("A-H5: an UNBOUNDED glass latches the full chain; apex26.tlxMirMips=0 is the old chain, =N pins N under the glass", async (t) => {
  const h = await mirrorRig(t);
  h.M.rect(RECT);
  h.frame(461, 132);
  assert.equal(h.M.rt().texture.mipmaps.length, 3);
  h.M.glass();   // drawMirrorGlass with no bound (two straddling frames, no CPU arrays)
  h.frame(461, 132);
  assert.equal(h.M.rt().texture.mipmaps.length, 0, "the full chain again (an empty mipmaps array = three's own rule)");
  assert.equal(h.storage.filter((n) => n > 1).at(-1), 9, "re-allocated with all 9 levels");
  h.frame(500, 140);
  assert.equal(h.M.rt().texture.mipmaps.length, 0, "latched for the session, across a resize");

  const off = await mirrorRig(t, { "apex26.tlxMirMips": "0" });
  off.M.rect(RECT); off.frame(461, 132);
  assert.equal(off.M.rt().texture.mipmaps.length, 0);
  assert.equal(off.storage[0], 9, "knob 0: the full chain, as before");

  const pin = await mirrorRig(t, { "apex26.tlxMirMips": "2" });
  pin.M.rect(RECT); pin.frame(461, 132);
  assert.equal(pin.M.rt().texture.mipmaps.length, 3, "a pinned cap below the inset's need is raised to it");
  pin.M.glass(); pin.frame(461, 132);
  assert.equal(pin.M.rt().texture.mipmaps.length, 3, "pinned: the glass does not latch the full chain (the A/B lever)");
});

// #4219 (perf hunt 7): quit-to-menu frees the mirror target (colour + depth + mips) and its node / glass references;
// the next mirror frame re-allocates through prepareMirrorTarget, the existing lazy path.
test("#4219: releaseMirror frees mirRT and drops its references; the next mirror frame allocates a new one", async (t) => {
  const h = await mirrorRig(t);
  h.M.rect(RECT);
  h.frame(461, 132); h.M.rendered();
  const old = h.M.rt(), n0 = h.storage.length;
  let disposed = 0;
  old.addEventListener("dispose", () => { disposed++; });
  h.M.busy(true, null);
  assert.equal(h.M.release(), false, "never while a mirror pass records");
  const warm = Promise.withResolvers();
  const pending = warm.promise.finally(() => h.M.busy(false, null));
  h.M.busy(false, pending);
  assert.equal(h.M.release(), false, "never while a warm draws into it");
  assert.equal(h.M.release(), false, "a repeated quit request does not dispose during warm");
  assert.equal(h.M.rt(), old);
  warm.resolve();
  await pending;
  assert.equal(h.M.rt(), null, "the backend holds no mirror target");
  assert.equal(h.M.cam(), null);
  assert.equal(h.M.renders(), 0, "mirrorState().ready is false until the next mirror render");
  assert.equal(disposed, 1, "the target was disposed");
  assert.ok(h.deleted.tex >= 1, "its GL textures were deleted");
  assert.equal(h.hooks.post, 1, "the post chain's mirror texture nodes were reset");
  assert.deepEqual(h.hooks.fx, [old.texture], "the glass material naming the texture was retired");
  assert.equal(h.M.release(), true, "a second release is a safe no-op");
  assert.equal(disposed, 1); assert.equal(h.hooks.post, 1);
  h.frame(461, 132);
  assert.ok(h.M.rt() && h.M.rt() !== old, "the next mirror frame allocates a new target");
  assert.ok(h.M.cam(), "and its camera");
  assert.ok(h.storage.length > n0, "with fresh storage");
  assert.equal(h.M.rt().texture.mipmaps.length, 3, "the same capped chain");
});

test("#11341 R2: releaseMirror disposes and nulls the garage capture target, mirror or not", async (t) => {
  const h = await mirrorRig(t);
  let disposed = 0;
  const blit = { dispose() { disposed++; } };
  h.M.blit(blit);
  h.M.busy(true, null);
  assert.equal(h.M.release(), false);
  assert.equal(h.M.blit(), blit, "kept while a mirror pass records");
  h.M.busy(false, null);
  assert.equal(h.M.rt(), null, "no mirror target was ever made");
  assert.equal(h.M.release(), true);
  assert.equal(disposed, 1, "the quit release disposed _blitRT");
  assert.equal(h.M.blit(), null, "and nulled it: _ensureBlitRT re-makes it lazily");
  assert.equal(h.M.release(), true); assert.equal(disposed, 1, "a second release is a no-op");
  h.M.blit(blit); h.hooks.soft = true;
  assert.equal(h.M.release(), true);
  assert.equal(h.M.blit(), blit, "a soft GPU keeps it: re-made next frame, a readback may hold it");
});

test("#15222: the garage capture target is shed after 8 presents past the hold, never while captures continue or on a soft GPU", () => {
  const POST = read("js/render/three/tlx-post.js");
  const SHED = Number(/const SHED_FRAMES = (\d+)/.exec(POST)[1]), HOLD = Number(/const CAP_HOLD_MS = (\d+)/.exec(POST)[1]);
  const clock = { now: 0 }, hooks = { soft: false, post: 0 };
  class RenderTarget {
    constructor(w, h) { Object.assign(this, { width: w, height: h, texture: {}, disposed: 0 }); }
    setSize(w, h) { this.width = w; this.height = h; }
    dispose() { this.disposed++; }
  }
  const M = new Function("THREE", "TLXUtil", "performance", "softGpu", "post", `"use strict";
    let _blitRT = null, _blitIdle = 0, _blitT = 0, _captureSource = "canvas";
    ${["function _captureRT() {", "function _blitAsked() {", "function _shedCaptures() {", "function _ensureBlitRT(w, h) {"].map((f) => fnSource(TLX, f)).join("\n")}
    return { rt: () => _blitRT, present(src) { _captureSource = src; _shedCaptures(); }, read: _captureRT,
      shoot() { const rt = _ensureBlitRT(3840, 2160); _captureSource = "blit"; _shedCaptures(); return rt; } };`)(
    { RenderTarget }, { safeDispose: (rt) => rt.dispose() }, { now: () => clock.now }, () => hooks.soft, { shedCaptures() { hooks.post++; } });
  const present = (n, src = "canvas") => { for (let i = 0; i < n; i++) { clock.now += 16; M.present(src); } };

  const rt = M.shoot();
  present(3 * SHED);
  assert.equal(M.rt(), rt, "inside the hold a pending read may still name it");
  clock.now = HOLD;
  present(1);
  assert.equal(rt.disposed, 1); assert.equal(M.rt(), null);
  present(3 * SHED);
  assert.equal(rt.disposed, 1, "disposed once");

  const idle = M.shoot();
  clock.now += 10 * HOLD;
  present(SHED - 2);
  assert.equal(M.rt(), idle, "the hold alone is not enough: 8 presents too");
  present(1);
  assert.equal(M.rt(), null);

  const kept = M.shoot();
  for (let i = 0; i < 3 * SHED; i++) { clock.now += HOLD; assert.equal(M.shoot(), kept); }
  for (let i = 0; i < 3 * SHED; i++) { clock.now += HOLD; assert.equal(M.read(), kept, "a repeated read is a request too"); M.present("blit"); }
  assert.equal(kept.disposed, 0, "kept while captures continue");

  hooks.soft = true;
  for (let i = 0; i < 3 * SHED; i++) { clock.now += HOLD; present(1); }
  assert.equal(M.rt(), kept, "a soft GPU keeps it");

  hooks.soft = false; hooks.post = 0;
  present(2, "post");
  assert.equal(hooks.post, 0, "post.present() ran its own check");
  present(2, "canvas");
  assert.equal(hooks.post, 2, "a direct garage frame runs the post chain's check");
  assert.match(TLX, /_presentN\+\+;\n\s*_shedCaptures\(\);/, "present() runs it once a frame");
});

test("a mirror pass started after warm-up supersedes a deferred quit release", async (t) => {
  const h = await mirrorRig(t);
  h.M.rect(RECT);
  h.frame(461, 132);
  const old = h.M.rt();
  const warm = Promise.withResolvers();
  let began = false;
  const pending = warm.promise.finally(() => {
    h.M.busy(false, null);
    // A consumer already queued at settlement can run before pending.then.
    queueMicrotask(() => {
      const matrix = new THREE.Matrix4().elements;
      began = h.M.backend.mirrorBegin({ proj: matrix, view: matrix, viewProj: matrix }, 461, 132);
      if (began) h.M.backend.mirrorEnd();
    });
  });
  h.M.busy(false, pending);
  assert.equal(h.M.release(), false);
  warm.resolve();
  await pending;
  assert.equal(began, true);
  assert.equal(h.M.rt(), old, "the just-rendered mirror keeps its target");
  assert.equal(h.M.renders(), 1);
  assert.equal(h.hooks.post, 0);
  assert.equal(h.M.release(), true, "a later quit still releases the target");
  assert.equal(h.M.rt(), null);
});

test("mirror resize invalidates the old image until the resized target renders", async (t) => {
  const { M, renderer } = await mirrorRig(t);
  const matrix = new THREE.Matrix4().elements;
  const frame = { proj: matrix, view: matrix, viewProj: matrix };
  assert.equal(M.backend.mirrorBegin(frame, 461, 132), true);
  M.backend.mirrorEnd();
  assert.equal(M.backend.mirrorState().ready, true);
  const oldCount = M.backend.mirrorState().renders;

  const render = renderer.render.bind(renderer);
  renderer.render = () => { throw new Error("mirror draw failed after resize"); };
  assert.equal(M.backend.mirrorBegin(frame, 300, 90), true);
  M.backend.mirrorEnd();
  assert.equal(M.backend.mirrorState().ready, false, "the resized backing has never been painted");
  assert.equal(M.backend.mirrorState().renders, oldCount, "readiness is independent of the lifetime counter");

  renderer.render = render;
  assert.equal(M.backend.mirrorBegin(frame, 300, 90), true);
  M.backend.mirrorEnd();
  assert.equal(M.backend.mirrorState().ready, true);
  assert.equal(M.backend.mirrorState().renders, oldCount + 1);
});

test("A-H5: tlx.js wiring — the glass latch in drawMirrorGlass, mirrorState reports the levels", () => {
  assert.match(TLX, /_mirGlass\+\+;\s*_mt\.glassDrawn\(\);/);
  assert.match(TLX, /recCulled: _mirRecCulled,\s*\.\.\._mt\.mipState\(mirRT\) \};/);
  assert.match(TLX, /_mt\.noteGlass\(l, !!\(pa && ua\)\);/);
  assert.match(MIR_SRC, /TLXUtil\.parseMirMips\(/);
});

// ── A-P1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// Run fn with globalThis.localStorage answering from `ls` (the chain reads its knobs at construction).
function withStore(ls, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true,
    value: { getItem: (k) => (k in ls ? ls[k] : null), setItem() {}, removeItem() {} } });
  try { return fn(); } finally {
    if (had) Object.defineProperty(globalThis, "localStorage", had); else delete globalThis.localStorage;
  }
}
// The REAL post chain (tlx-post + tsl-post) on three r186 over the fake WebGL2, plus one lit mesh to draw.
async function postRig(t, { ls = {}, samples = 0, ssrTag = false, temporal = false, softDest = () => null,
  wantSpatialUpscale = () => false } = {}) {
  const fg = makeFakeGL(320, 180);
  const inv = [];
  fg.gl.invalidateFramebuffer = (target, list) => { inv.push([target, list.slice()]); };
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  if (temporal) {
    renderer.backend.isWebGPUBackend = true;
    const getExtension = fg.gl.getExtension.bind(fg.gl);
    fg.gl.getExtension = (name) => name === "EXT_color_buffer_float" ? {} : getExtension(name);
  }
  const shaders = globalThis.TLXShaders, makeGraph = shaders.post;
  let graph, post;
  try {
    shaders.post = (...args) => (graph = makeGraph(...args));
    post = withStore(ls, () => shaders.postChain(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, tagDiscard: ls["apex26.tlxTagDiscard"] !== "0", isMobile: !temporal, traa: temporal, hdrPeak: temporal ? 2 : 1,
      chunks: shaders.chunks(THREE, TSL), shadow: null, viz: null, ssrTag, softDest,
      wantSpatialUpscale, getPresentSize: () => ({ width: 320, height: 180 }), sceneSamples: samples }));
  } finally {
    shaders.post = makeGraph;
  }
  post.resize(320, 180);
  t.after(() => { post.dispose(); renderer.dispose(); });
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 0, 5); cam.updateMatrixWorld();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicNodeMaterial()); m.frustumCulled = false; scene.add(m);
  // tlx.js present()'s scene pass, verbatim in shape: depthBegin, the render into the scene target, depthEnd.
  const scenePass = (opts, F) => {
    renderer.setRenderTarget(post.sceneTarget());
    const keep = post.depthBegin(opts, F);
    renderer.render(scene, cam);
    const dropped = post.depthEnd();
    renderer.setRenderTarget(null);
    return { keep, dropped };
  };
  return { fg, renderer, post, graph, inv, scenePass, gl: fg.gl };
}
test("post warm-up does not spend the live target idle grace period", async (t) => {
  const { post } = await postRig(t);
  const closed = { bloom: 0, carReflect: 0, flareMul: 0 };
  post.present({ ...closed, bloom: 0.5 }, NIGHT);
  assert.equal(post.state().held.bloom, true);
  for (let i = 0; i < 7; i++) post.present(closed, NIGHT);
  await post.warm(closed, NIGHT);
  assert.equal(post.state().held.bloom, true, "compile warm is not a live frame");
  post.drawWarm(closed, NIGHT);
  await post.warmSettled();
  assert.equal(post.state().held.bloom, true, "scissored warm is not a live frame");
  post.present(closed, NIGHT);
  assert.equal(post.state().held.bloom, false, "the eighth live frame sheds the block");
});

test("a WebGPU garage photo draws once into a readable target after a race", async () => {
  const src = read("js/render/three/tlx.js");
  const paint = src.slice(src.indexOf("const paintCanvas ="), src.indexOf("const dropTo ="));
  const race = {}, garage = {};
  for (const soft of [false, true]) {
    const draws = []; let target, blits = 0;
    const sandbox = {
      _captureSource: "post", _captureDraw: false, _softBlit: soft, _blitRT: garage, post: { captureTarget: () => race },
      _displayCanvas: soft ? { width: 1, height: 1 } : null,
      ownGL: null, renderer: { backend: {}, setRenderTarget(rt) { target = rt; }, readRenderTargetPixelsAsync() {} },
      baySmooth: () => false,   // desktop: no phone bay resolve (#15769, tlx-round2)
      _xr: { paint: () => false },   // no eyes latched: the flat path (tlx-xr.js, #7875 PR B3)
      _readLdr: async rt => { assert.equal(rt, garage); return {w: 1, h: 1, data: [41, 52, 63, 255]}; },
      isWebGPU: () => true, pinSkyMaterial() {}, _gpuLastOperation: "", _ensureBlitRT: () => garage, _blitAsked() {},
      _queueSoftBlit() { blits++; }, _renderTimed() { draws.push(target); }, scene: {}, camera: {}, W: 1, H: 1,
    };
    const api = vm.runInNewContext(paint + fnSource(src, "function _captureRT() {")
      + "\n({ draw: () => paintCanvas({}), current: _captureRT, " + fnSource(src, "renderCaptureFrame(draw) {")
      + ", " + fnSource(src, "capturePixels() {") + "})", sandbox, { filename: absSrc("js/render/three/tlx.js") });
    assert.equal(api.current(), race);
    assert.equal(api.renderCaptureFrame(api.draw), true);
    assert.deepEqual(Array.from((await api.capturePixels()).data), [41, 52, 63, 255]);
    assert.deepEqual(draws, [garage]);
    assert.equal(blits, Number(soft));
    assert.equal(api.renderCaptureFrame(() => {}), false, "warm-up cannot save the previous frame");
    api.draw(); assert.equal(draws.at(-1), soft ? garage : null);
    sandbox.isWebGPU = () => false;
    assert.equal(api.renderCaptureFrame(() => {}), false);
    assert.equal(api.renderCaptureFrame(api.draw), true);
    assert.equal(draws.at(-1), soft ? garage : null);
  }
});

for (const fold of [true, false]) test(`FXAA capture replays the final full-size draw and the ${fold ? "folded" : "separate"} mirror (#6065)`, async (t) => {
  let soft = null;
  const { renderer, post, graph } = await postRig(t, { ls: { "apex26.tlxMirFold": fold ? "1" : "0" }, softDest: () => soft });
  const mirror = new THREE.DataTexture(new Uint8Array([90, 80, 70, 255]), 1, 1);
  mirror.needsUpdate = true;
  t.after(() => mirror.dispose());
  post.setMirror(mirror, [20, 10, 80, 48], false, true);
  const draws = [];
  const render = renderer.render.bind(renderer);
  renderer.render = (object, camera) => {
    const mat = object.material, rt = renderer.getRenderTarget();
    draws.push({ mat, rt, source: mat === graph.fxaa.mat ? graph.fxaa.tex.value : null,
      mirror: mat === graph.mirror.mat ? graph.mirror.tex.value
        : mat === graph.mirror.grade.mat ? graph.mirror.grade.tex.value : graph.fxaa.mirTex.value,
      rect: mat === graph.mirror.mat ? (rt ? rt.viewport : renderer.getViewport(new THREE.Vector4())).toArray() : null });
    return render(object, camera);
  };
  const opts = { bloom: 0, carReflect: 0, flareMul: 0 };
  post.present(opts, NIGHT);
  const canvasDraws = draws.filter((d) => !d.rt);
  assert.deepEqual(canvasDraws.map((d) => d.mat), fold ? [graph.fxaa.mat] : [graph.fxaa.mat, graph.mirror.mat]);
  assert.equal(canvasDraws[0].source, post.ldrTarget().texture);
  // #7813: the fold's inset is graded first (mirror.grade) from the mirror target into a target the size of the
  // rect, and the fold samples that; the separate inset pass grades in place and needs no pre-pass.
  const grade = draws.find((d) => d.mat === graph.mirror.grade.mat);
  if (fold) {
    assert.equal(grade.mirror, mirror, "the grade pre-pass reads the mirror target");
    assert.equal(grade.rt.texture.name, "TLXPostMirrorGrade");
    assert.deepEqual([grade.rt.width, grade.rt.height], [80, 48], "1:1 with the rect");
  } else assert.equal(grade, undefined);
  const shown = fold ? grade.rt.texture : mirror;
  assert.equal(canvasDraws.at(-1).mirror, shown);
  assert.ok(draws.every((d) => d.rt?.texture.name !== "TLXPostFXAACapture"));
  draws.length = 0;
  const count = post.mirrorComposites();
  renderer.setRenderTarget(post.sceneTarget(), 2, 1);
  renderer.autoClear = false;
  // The real capture entry point must submit its asynchronous read of the replay destination.
  const src = read("js/render/three/tlx.js");
  let readRT;
  const api = vm.runInNewContext(`${fnSource(src, "function _captureRT() {")}
    ({ ${fnSource(src, "capturePixels() {")} })`, {
    ownGL: null, renderer: { backend: {}, readRenderTargetPixelsAsync() {} }, post, _captureSource: "post", Uint8ClampedArray,
    _readLdr: async (rt) => { readRT = rt; return { w: rt.width, h: rt.height, data: new Uint8ClampedArray(4) }; },
  }, { filename: absSrc("js/render/three/tlx.js") });
  const shot = await api.capturePixels();
  assert.equal(readRT.texture.name, "TLXPostFXAACapture");
  assert.deepEqual([shot.width, shot.height], [renderer.domElement.width, renderer.domElement.height]);
  assert.deepEqual(draws.map((d) => d.mat), canvasDraws.map((d) => d.mat));
  assert.ok(draws.every((d) => d.rt === readRT));
  assert.equal(draws[0].source, canvasDraws[0].source);
  assert.equal(draws.at(-1).mirror, shown);
  if (!fold) assert.deepEqual(draws.at(-1).rect, canvasDraws.at(-1).rect);
  assert.equal(renderer.getRenderTarget(), post.sceneTarget());
  assert.equal(renderer.getActiveCubeFace(), 2);
  assert.equal(renderer.getActiveMipmapLevel(), 1);
  assert.equal(renderer.autoClear, false);
  assert.equal(post.mirrorComposites(), count);

  soft = new THREE.RenderTarget(320, 180);
  t.after(() => soft.dispose());
  post.present(opts, NIGHT);
  draws.length = 0;
  assert.equal(post.captureTarget(), soft);
  assert.equal(draws.length, 0, "soft presentation already has its final draw");
});

test("disabling spatial upscale releases its input texture before disposing the AA target", async (t) => {
  let upscale = true;
  const { post, graph, renderer } = await postRig(t, { wantSpatialUpscale: () => upscale });
  post.resize(160, 90);
  const mirror = new THREE.Texture();
  t.after(() => mirror.dispose());
  post.setMirror(mirror, [20, 10, 80, 48], false, true);
  const draws = [];
  renderer.render = (quad) => draws.push([quad.material, renderer.getRenderTarget()]);
  const opts = { bloom: 0, carReflect: 0, flareMul: 0 };
  post.present(opts, NIGHT);
  const aa = post.presentedTarget();
  assert.equal(aa.texture.name, "TLXPostAA");
  assert.deepEqual(graph.sgsr.V.size.value.toArray(), [320, 180], "the cover maps the full output");
  assert.equal(graph.sgsr.U.plain.value, 0, "the selected upscaler sharpens on orientation-cover phones");
  draws.length = 0;
  const shot = post.captureTarget();
  assert.deepEqual([shot.width, shot.height], [320, 180]);
  assert.deepEqual(draws, [[graph.sgsr.mat, shot], [graph.mirror.mat, shot]]);
  assert.equal(graph.mirror.tex.value, mirror);
  let sampledAA = false;
  const readsAA = () => graph.sgsr.tex.value === aa.texture;
  assert.equal(readsAA(), true);
  aa.addEventListener("dispose", () => { sampledAA = readsAA(); });
  upscale = false;
  post.resize(320, 180);
  assert.equal(post.presentedTarget(), post.ldrTarget());
  assert.equal(sampledAA, false, "the retiring target was detached from the shader first");
  assert.equal(readsAA(), false);
  upscale = true;
  post.resize(320, 180);
  post.present(opts, NIGHT);
  assert.notEqual(post.presentedTarget(), aa);
  assert.equal(post.presentedTarget().texture.name, "TLXPostAA");
});

test("temporal AA resolves the cinema output and captures its last live history with the mirror", async (t) => {
  const originalAA = globalThis.TLXAA, originalQuality = globalThis.GfxQuality;
  let input, cinema = true;
  globalThis.TLXAA = { ...originalAA, taa(three, tsl, ctx) {
    return originalAA.taa(three, { ...tsl, texture(value) {
      const node = tsl.texture(value);
      if (value === ctx.ldrTex) input = node;
      return node;
    } }, ctx);
  } };
  globalThis.GfxQuality = { detail: () => 2, FEATURES: { dof: 3, motionBlur: 3 },
    feature: (name) => cinema && (name === "dof" || name === "motionBlur") };
  t.after(() => { globalThis.TLXAA = originalAA; globalThis.GfxQuality = originalQuality; });
  const { post, graph, renderer } = await postRig(t, { temporal: true });
  const mirror = new THREE.Texture();
  t.after(() => mirror.dispose());
  post.setMirror(mirror, [20, 10, 80, 48], false, true);
  const draws = [];
  renderer.render = (quad) => draws.push({ mat: quad.material, target: renderer.getRenderTarget() });
  const opts = { bloom: 0, carReflect: 0, flareMul: 0 };
  post.present(opts, NIGHT);
  const dof = draws.find((d) => d.mat === graph.gi.dof.mat);
  assert.ok(dof);
  assert.equal(input.value, dof.target.texture);
  assert.equal(input.value.type, THREE.HalfFloatType, "cinema preserves the HDR resolve input");
  const canvasDraws = draws.filter((d) => !d.target);
  const canvasCopy = canvasDraws[0].mat;
  assert.equal(canvasCopy.name, "tlx-post-traa-out");
  // #7948 m1: the inset rides the history -> canvas copy (graded rect-sized first), not a second canvas pass.
  assert.equal(canvasDraws.length, 1, "the canvas takes one pass: the copy carries the mirror");
  assert.ok(draws.some((d) => d.mat === graph.mirror.grade.mat && d.target && d.target.texture.name === "TLXPostMirrorGrade"),
    "the inset is graded into its own rect-sized target first");
  assert.equal(post.state().aa.state.mirFold, true);
  const frames = post.state().aa.state.frames;
  draws.length = 0;
  const shot = post.captureTarget();
  assert.deepEqual(draws, [{ mat: canvasCopy, target: shot }, { mat: graph.mirror.mat, target: shot }]);
  assert.equal(graph.mirror.tex.value, mirror);
  assert.equal(post.state().aa.state.frames, frames, "capturing must not advance the temporal history");
  cinema = false;
  for (let i = 0; i < 16; i++) post.present(opts, NIGHT);
  const composite = draws.find((d) => d.mat === graph.composite.mat);
  assert.equal(input.value, composite.target.texture, "returning to the race uses the ordinary composite");
});

test("disposing a post chain abandons its queued canvas compiles", async (t) => {
  const { post, renderer } = await postRig(t);
  let compiles = 0;
  const compile = renderer.compileAsync.bind(renderer);
  renderer.compileAsync = (...args) => { compiles++; return compile(...args); };
  const opts = { bloom: 0, carReflect: 0, flareMul: 0 };
  post.drawWarm(opts, NIGHT);
  await post.warmSettled();
  assert.ok(compiles > 0, "an active chain runs the queued canvas warm");
  compiles = 0;
  post.drawWarm(opts, NIGHT);
  post.dispose();
  await post.warmSettled();
  assert.equal(compiles, 0, "retired materials must not be compiled again");
});

test("disposing a post chain stops a blocked warm without touching the replacement target", async (t) => {
  const { post, renderer } = await postRig(t);
  const gate = Promise.withResolvers();
  const targets = [];
  renderer.compileAsync = () => {
    targets.push(renderer.getRenderTarget());
    return gate.promise;
  };
  const warm = post.warm({ bloom: 0.5, carReflect: 0, flareMul: 0 }, NIGHT);
  assert.equal(targets.length, 1);
  assert.ok(targets[0]?.isRenderTarget, "the pending compile was using a post target");
  post.dispose();
  const afterDispose = renderer.getRenderTarget();
  const replacement = new THREE.RenderTarget(32, 32);
  t.after(() => replacement.dispose());
  renderer.setRenderTarget(replacement);
  gate.resolve();
  await warm;
  assert.equal(targets.length, 1, "retired targets must not be compiled after disposal");
  assert.equal(afterDispose, null, "dispose unbinds its own target before retiring it");
  assert.equal(renderer.getRenderTarget(), replacement);
});

const I16 = new THREE.Matrix4().toArray();
// A night frame: the key light below the horizon and dim, so the flare is off; no SSAO, godray or SSR inputs.
const VP = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000).projectionMatrix.toArray();   // looking down -z
const NIGHT = { proj: I16, invProj: I16, invVP: I16, viewProj: VP, upVS: [0, 1, 0], time: 0, sunVS: [0, 0, -1],
  sunDir: [0, -0.9, 0.3], sunColor: [0.05, 0.05, 0.08] };
const DAY = { ...NIGHT, sunDir: [0, 0.3, -0.95], sunColor: [1, 0.95, 0.9] };
// The same low sun in FRONT of the camera (sunScreen visible) but ~78 deg off axis: outside the 60 deg frustum.
/* global PostCommon */
const DAY_OFF = { ...DAY, sunDir: [0.95, 0.25, -0.2] };
const OFF = { ssao: 0, contact: 0, godray: 0, reflect: 0, carReflect: 0, bloom: 0.5, exposure: 1 };

test("A-P1: no SSAO / contact / godray / SSR / flare input -> the depth is not needed; each one alone brings it back", async (t) => {
  const { post } = await postRig(t);
  assert.equal(post.needsDepth(OFF, NIGHT), false, "autoTier 4 / night: nothing samples the scene depth");
  assert.equal(post.needsDepth({ ...OFF, ssao: 0.5 }, NIGHT), true, "SSAO");
  assert.equal(post.needsDepth({ ...OFF, contact: 0.4 }, NIGHT), true, "contact shadows ride the SSAO pass");
  assert.equal(post.needsDepth({ ...OFF, reflect: 0.3 }, NIGHT), true, "wet-road SSR");
  assert.equal(post.needsDepth({ ...OFF, carReflect: 0.2 }, NIGHT), true, "car-paint SSR");
  const { carReflect, ...noCar } = OFF;
  assert.equal(post.needsDepth(noCar, NIGHT), true, "an omitted carReflect is the 0.05 knob default: car SSR still marches");
  assert.equal(post.needsDepth(OFF, DAY), true, "a day sun in front of the camera: the lens flare taps depth at sunUV");
  assert.equal(post.needsDepth({ ...OFF, flareMul: 0 }, DAY), false, "LENS FLARE 0: no tap");
  // B-H15: the composite taps depthAt(sunUV) only with sunUV inside [0,1]^2, so an in-front sun OFF screen keeps none.
  const offSun = PostCommon.sunScreen(DAY_OFF.sunDir, DAY_OFF.viewProj, DAY_OFF.sunColor, {});
  assert.ok(offSun.visible && offSun.flare > 0, "fixture: in front and bright, so only the screen bound decides");
  assert.ok(Math.abs(offSun.ndcx) > 1, "fixture: off screen");
  assert.equal(post.needsDepth(OFF, DAY_OFF), false, "a sun in front but off screen: the flare never taps depth");
  assert.equal(post.needsDepth(OFF, { ...DAY, sunDir: [0, 0.3, 0.95] }), false, "a day sun behind the camera: no tap");
  assert.equal(post.needsDepth({ ...OFF, ssao: 0.5 }, { ...NIGHT, invProj: null }), false, "no invProj: SSAO cannot run");
});

// B·H26-R1 (GLX twin of B-H15): GLX's present() kept the scene depth (MSAA blit, or no invalidate on the direct
// phone path) for ANY daytime sun, behind the camera included, though its composite taps texture(uDepth, uSunUV)
// only under the same three terms as TLX. Both now ask the one shared predicate.
test("B·H26-R1: PostCommon.flareTapsDepth is the composite's flare-tap guard; GLX keeps depth for the flare only through it", () => {
  const sun = (F) => PostCommon.sunScreen(F.sunDir, F.viewProj, F.sunColor, {});
  assert.equal(PostCommon.flareTapsDepth(sun(DAY)), true, "a day sun on screen: the flare taps depth");
  assert.equal(PostCommon.flareTapsDepth(sun(DAY), 0), false, "LENS FLARE 0: uFlareStr is 0, no tap");
  assert.equal(PostCommon.flareTapsDepth(sun(DAY_OFF)), false, "in front, bright, off screen: no tap");
  assert.equal(PostCommon.flareTapsDepth(sun({ ...DAY, sunDir: [0, 0.3, 0.95] })), false, "behind the camera: no tap");
  assert.equal(PostCommon.flareTapsDepth(sun(NIGHT)), false, "night: the brightness gate zeroes the flare");
  const glx = read("js/render/glx/post.js");
  assert.match(glx, /const flareMaybe = PostCommon\.flareTapsDepth\(sun, flareMul\);/);
  assert.doesNotMatch(glx, /F\.sunDir\[1\] > -0\.02/, "the any-daytime-sun gate kept depth with the sun off screen");
  assert.match(glx, /gl\.uniform1f\(compU\.uFlareStr, flareStr \* flareMul\)/, "the uniform uses the same flareMul");
  // The predicate is exact only while the GLSL tap keeps these terms (glsl-post.js composite).
  assert.match(read("js/render/glx/shaders/glsl-post.js"),
    /float sunVis = \(uFlareStr > 0\.0 && uSunUV\.x >= 0\.0 && uSunUV\.x <= 1\.0 && uSunUV\.y >= 0\.0 && uSunUV\.y <= 1\.0\)\s*\? smoothstep\(0\.9990, 0\.9999, texture\(uDepth, uSunUV \* uUVScale\)\.r\) : 0\.0;/);
});

test("A-P1: WebGL2 invalidates the scene FBO's depth after the scene pass only on frames that read none of it", async (t) => {
  const h = await postRig(t);
  const off = h.scenePass(OFF, NIGHT);
  assert.deepEqual(off, { keep: false, dropped: true });
  assert.equal(h.inv.length, 1);
  assert.equal(h.inv[0][0], h.gl.DRAW_FRAMEBUFFER, "the scene FBO, still bound for its pass");
  assert.deepEqual(h.inv[0][1], [h.gl.DEPTH_ATTACHMENT], "depth only — never the colour the composite reads");
  const fb = h.renderer.backend.state.currentBoundFramebuffers[h.gl.DRAW_FRAMEBUFFER];
  assert.ok(Object.values(h.renderer.backend.get(h.post.sceneTarget()).framebuffers).includes(fb));
  assert.equal(h.post.sceneTarget().resolveDepthBuffer, false);
  const on = h.scenePass({ ...OFF, ssao: 0.5 }, NIGHT);
  assert.deepEqual(on, { keep: true, dropped: false }, "a frame that reads depth keeps it");
  assert.equal(h.inv.length, 1, "no second invalidate");
  assert.equal(h.post.sceneTarget().resolveDepthBuffer, true, "and an MSAA target resolves it again");
  assert.deepEqual(h.post.state().depth, { discard: true, kept: true, discards: 1 });
  // depthEnd with nothing of ours bound (a caller that rendered elsewhere since) does nothing.
  h.post.depthBegin(OFF, NIGHT);
  h.renderer.backend.state.bindFramebuffer(h.gl.FRAMEBUFFER, null);
  assert.equal(h.post.depthEnd(), false, "never a guess: only the FBO three rendered the scene into");
  assert.equal(h.inv.length, 1);

  const knob = await postRig(t, { ls: { "apex26.tlxDepthDiscard": "0" } });
  assert.deepEqual(knob.scenePass(OFF, NIGHT), { keep: true, dropped: false }, "apex26.tlxDepthDiscard=0 always keeps it");
  assert.equal(knob.inv.length, 0);
});

test("A-P1: tlx.js brackets the scene pass with depthBegin / depthEnd, before post.present", () => {
  const at = TLX.indexOf('_gpuLastOperation = "render-scene";');
  assert.ok(at > 0);
  assert.match(TLX.slice(at, at + 420),
    /if \(post\.depthBegin\) post\.depthBegin\(opts, _postF\);[^\n]*\n\s*_renderTimed\(scene, camera\);\s*if \(post\.depthEnd\) post\.depthEnd\(\);\s*_gpuLastOperation = "render-post";\s*post\.present\(opts, _postF\);/);
});

// ── A-W1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// The REAL startProgramWarm with its draw stage (tlx.js, verbatim: the mirror target + H5 rule, the mirror swap,
// the ssrTag MRT node, the W1 block and the warm) over three r186 on the fake WebGL2, with the REAL lit material,
// post chain (tagged scene target, MRT) and shadow subsystem (one caster). Stand-ins: the sky, the late-lit /
// FX compiles, the instance registry, the soft-adapter verdicts. Every renderer.render() is recorded with the
// state it ran under; the warm's compile stages render nothing (compileAsync), so every record is the draw stage.
async function warmRig(t, { ls = {}, soft = false, noEnv = false } = {}) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());   // first: a throw below must not leave three's frame loop holding the process
  const shadowSys = globalThis.TLXShaders.shadowSys(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: false, softwareGL: false, isWarming: () => false });
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow: null,
    ssrTag: true, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16 });
  const post = globalThis.TLXShaders.postChain(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: false,
    chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow: null, viz: null, ssrTag: true, softDest: () => null,
    wantSpatialUpscale: () => false, getPresentSize: () => ({ width: 320, height: 180 }), sceneSamples: 0 });
  post.resize(320, 180);
  t.after(() => post.dispose());
  const scene = new THREE.Scene(); scene.matrixWorldAutoUpdate = false;
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 0, 5); camera.updateMatrixWorld();
  const g = new THREE.BufferGeometry();
  for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3).fill(0.5), k));
  const mesh = new THREE.Mesh(g, lit.makeMaterial({ roughness: 0.6 })); mesh.frustumCulled = false; mesh.updateMatrixWorld(); scene.add(mesh);
  // One real caster in castScene (the grid's casters are there when the warm runs).
  const VPm = new Float32Array(new THREE.Matrix4().elements);
  shadowSys.shadowBegin(VPm); shadowSys.castShadow({ geo: g }, new Float32Array(new THREE.Matrix4().elements)); shadowSys.shadowEnd();
  const latchLs = { getItem: (k) => (k in ls ? ls[k] : null) };
  const latchBox = {};
  seedTlxUtil(latchBox, latchLs);
  const mk = new Function("THREE", "TSL", "renderer", "scene", "camera", "lit", "post", "shadowSys", "localStorage", "TLXUtil", "Log", "SOFT", "NOENV", `"use strict";
    ${MIRROR}
    let mirRT = null, mirCam = null, _mirRect = null, _mirUsed = false, _glassProbeGeo = null;
    const W = 320, H = 180, presentW = 320, presentH = 180, wantSpatialUpscale = () => false;
    const _instPerPass = true, skipBatches = () => false, _instRegistry = [], _mirOf = () => null;
    const _instRootOn = false, instRoot = null, _instAdd = (m) => scene.add(m), _instRemove = (m) => scene.remove(m), _instShow = () => {};   // #3104 F3 helpers: the scene.add arm
    const fx = null, vizMat = null, softGpu = () => SOFT, softwareGL = SOFT, softContent = () => false;
    const isWebGPU = () => !!(renderer && renderer.backend && renderer.backend.isWebGPUBackend);   // tlx.js's one spelling (#7926)
    const pinSkyMaterial = () => {}, mintLateLit = () => {}, warmFxPrograms = async () => {}, warmLateLit = async () => {};
    const probeDraws = [], drawWarmProbes = (tg) => { probeDraws.push({ tg, mrt: renderer.getMRT() }); return tg ? 1 : 0; };   // tlx-warmprobe.js
    const coWarms = [], _coWarm = async (front = false) => { coWarms.push({ front, tg: renderer.getRenderTarget(), mrt: renderer.getMRT() }); };
    const warmPlusOn = () => true, casterWarmOn = warmPlusOn, wantMirrorWarm = () => true, softOutRT = () => null, baySmooth = () => false;
    const I = new THREE.Matrix4().toArray();
    const _postF = { proj: I, invProj: I, invVP: I, viewProj: I, upVS: [0, 1, 0], time: 0, sunVS: [0, 0, -1], noEnv: NOENV };
    const _warmHistory = [];   // tlx.js keeps every warm's stages (B·H8 prep timeline)
    const _warmStages = { at: 0, scene: null, fx: null, post: null, shadow: null, draw: null, drawn: null, garageScene: null, total: null, attempts: 0, failed: 0 };
    let _warmAt = 0, _warmAttempts = 0, _warmPending = null, _warmRequested = false, _warmDone = false, _gpuLastOperation = "";
    let _mirReady = false;
    ${tslice("      function prepareMirrorTarget(w, h, forWarm) {", "      let _envOptOut = true;")}
    ${tslice("      function _mirWarmSwap() {", "      function _showInstanced(rec, order) {")}
    ${tslice("      let _ssrMrt = null, _ssrMrtV = null;", "      let _poolNow = ")}
    ${tslice("      // A-W1 (perf hunt 4): THE DRAW WARM.", "      const ENV_PROBE_TRIES")}
    return { startProgramWarm, coWarms, probeDraws, pending: () => _warmPending, stages: _warmStages, history: _warmHistory, mrtNode: _ssrMrtNode, mirRT: () => mirRT };`);
  const W1 = mk(THREE, TSL, renderer, scene, camera, lit, post, shadowSys, latchLs, latchBox.TLXUtil,
    globalThis.Log, soft, noEnv);
  const calls = [];
  // r187 scissors a bound target by the TARGET's scissorTest (Renderer._renderScene); the backend's updateScissor
  // runs only when the render context it built has scissor on, so it is the effective-scissor witness.
  const be = renderer.backend, upd = be.updateScissor.bind(be);
  let effScissor = 0;
  be.updateScissor = (rc) => { effScissor++; return upd(rc); };
  const base = renderer.render.bind(renderer);
  renderer.render = (sc, cam) => {
    const tg = renderer.getRenderTarget(), e0 = effScissor;
    const rec = { tg, test: tg ? tg.scissorTest : renderer.getScissorTest(), sc: tg ? tg.scissor.clone() : null, ac: renderer.autoClear,
      mrt: renderer.getMRT(), name: tg && tg.texture ? tg.texture.name : null, size: tg ? [tg.width, tg.height] : null, eff: 0 };
    calls.push(rec);
    try { return base(sc, cam); } finally { rec.eff = effScissor - e0; }
  };
  const warm = async () => { W1.startProgramWarm({ ssao: 0.5, bloom: 0.5, godray: 0, reflect: 0.2, exposure: 1 }); await W1.pending(); };
  return { renderer, post, W1, calls, warm, fg };
}

test("A-W1: the warm's last stage DRAWS the scene, the post chain, the mirror and the casters — 1x1, never the canvas", async (t) => {
  const h = await warmRig(t);
  const target0 = h.renderer.getRenderTarget(), mrt0 = h.renderer.getMRT();
  h.renderer.autoClear = true;
  await h.warm();
  const sceneRT = h.post.sceneTarget();
  assert.equal(h.W1.stages.failed, 0, "the warm did not throw");
  assert.equal(h.W1.history.length, 1, "the warm left one stage record in the history (memState().warm.history)");
  assert.equal(h.W1.history[0].total, h.W1.stages.total, "the record is this warm's own stages");
  assert.ok(h.calls.length > 3, `draws were issued (${h.calls.length})`);
  for (const c of h.calls) {
    assert.ok(c.tg, "never the canvas: a draw there would present a black frame for the rest of the warm");
    assert.equal(c.ac, false, "autoClear off: a clear ignores the scissor");
  }
  const sc = h.calls.filter((c) => c.tg === sceneRT);
  assert.equal(sc.length, 1, "the scene, once, into the live scene target");
  assert.equal(sc[0].test, true, "under the TARGET's scissor test (r187 ignores renderer.setScissorTest for a bound target)");
  assert.ok(sc[0].eff >= 1, "three built a scissored render context: the backend applied the 1x1 rect");
  assert.deepEqual(sc[0].sc.toArray(), [0, 0, 1, 1], "a 1x1 scissor");
  assert.equal(sc[0].mrt, h.W1.mrtNode(), "with the ssrTag MRT exactly as present() sets it");
  const postDraws = h.calls.filter((c) => c.tg !== sceneRT && c.name !== "TLXWarmCast.color" && c.tg.width > 4);
  assert.ok(postDraws.length >= 3, `the post chain's passes, each into its own target (${postDraws.length})`);
  for (const c of postDraws) {
    assert.equal(c.test, true, "each post target's own scissorTest"); assert.deepEqual(c.sc.toArray(), [0, 0, 1, 1]);
    assert.ok(c.eff >= 1, "the backend applied the post pass's 1x1 scissor");
  }
  assert.equal(h.calls.filter((c) => c.size[0] === 4 && c.size[1] === 4).length, 1, "the mirror's world into a 4x4 copy of mirRT's state");
  assert.ok(h.calls.every((c) => c.tg !== h.W1.mirRT()), "never the live mirror target (a lite rung may composite it before it re-renders)");
  const casts = h.calls.filter((c) => c.name === "TLXWarmCast.color");
  assert.ok(casts.length >= 1 && casts.every((c) => c.size[0] === 1), "the casters into 1x1 scratch depth targets, never the live maps");
  // Everything restored.
  assert.equal(h.renderer.autoClear, true, "autoClear restored");
  assert.equal(h.renderer.getScissorTest(), false, "scissor test restored");
  assert.deepEqual(sceneRT.scissor.toArray(), [0, 0, 320, 180], "the scene target's scissor restored");
  assert.equal(sceneRT.scissorTest, false, "the scene target's scissorTest restored");
  for (const c of postDraws) {
    assert.deepEqual(c.tg.scissor.toArray(), [0, 0, c.tg.width, c.tg.height], "each post target's scissor restored");
    assert.equal(c.tg.scissorTest, false, "each post target's scissorTest restored");
  }
  assert.equal(h.renderer.getRenderTarget(), target0, "target restored");
  assert.equal(h.renderer.getMRT(), mrt0, "MRT restored");
  assert.deepEqual(h.W1.probeDraws.map((p) => [p.tg === sceneRT, p.mrt === h.W1.mrtNode()]), [[true, true]], "the compiled probes, once, into the scene target under its MRT (#16427)");
  const d = h.W1.stages.drawn;
  assert.equal(d.probes, 1); assert.equal(d.scene, 1); assert.equal(d.mirror, 1); assert.ok(d.post >= 3); assert.ok(d.casts >= 1);
  assert.equal(typeof h.W1.stages.draw, "number", "memState().warm.draw: the stage's ms, GPU settle included");
  assert.ok(h.fg.counts.fenceSync >= 1 && h.fg.counts.clientWaitSync >= 1, "WebGL2 waited on a fence for the GPU to settle");
});

test("A-W1: off on a software adapter (unset knob), forced on by apex26.tlxDrawWarm=1, off by =0", async (t) => {
  const soft = await warmRig(t, { soft: true });
  await soft.warm();
  assert.equal(soft.calls.length, 0, "SwiftShader CI pays nothing");
  assert.equal(soft.W1.stages.draw, null);
  assert.deepEqual(soft.W1.probeDraws.map((p) => p.tg), [null], "the probes are forgotten, not drawn");
  const forced = await warmRig(t, { soft: true, ls: { "apex26.tlxDrawWarm": "1" } });
  await forced.warm();
  assert.ok(forced.calls.length > 3, "=1 draws on any adapter (the A/B handle)");
  const off = await warmRig(t, { ls: { "apex26.tlxDrawWarm": "0" } });
  await off.warm();
  assert.equal(off.calls.length, 0, "=0: no draw stage");
  assert.equal(off.W1.stages.drawn, null);
});

// Execute the production uniform derivation with its real uniform defaults;
// this tests CPU illumination inputs, not the shader's per-ray If branches.
function skyUniformHarness() {
  const source = read("js/render/three/tsl-sky.js");
  const uniforms = source.slice(source.indexOf("    const U = {"), source.indexOf("    const C = ctx"));
  const helpers = source.slice(source.indexOf("    const sstep ="), source.indexOf("    function derive()"));
  const context = vm.createContext({ THREE, uniform: (value) => ({ value }), C: null });
  vm.runInContext(uniforms + helpers + fnSource(source, "function derive()") +
    fnSource(source, "function updateClock()") + fnSource(source, "function update(sky)") +
    "\n;globalThis.api = { U, D, derive, update };", context, { filename: absSrc("js/render/three/tsl-sky.js") });
  return context.api;
}

test("sky update copies the frame's inverse view-projection matrix in order", () => {
  const { U, update } = skyUniformHarness();
  const invViewProj = Array.from({ length: 16 }, (_, i) => i + 2);
  update({ invViewProj });
  assert.deepEqual(U.invViewProj.value.elements, invViewProj);
});

function skyDeriveHarness() {
  const { U, D, derive } = skyUniformHarness();
  return (stars, y) => {
    U.stars.value = stars;
    U.sunDir.value.set(Math.sqrt(1 - y * y), y, 0);
    U.cloud.value = 1;
    // The same cool authored sky isolates the phase treatment from palettes.
    U.zenith.value.set(0.01, 0.02, 0.05);
    U.horizon.value.set(0.04, 0.03, 0.06);
    derive();
    return { mie: D.mieK.value, horizonGlow: D.hGlowCol.value.toArray(),
      zenith: D.zenithO.value.toArray(), horizon: D.horizonO.value.toArray(),
      daytime: D.daytime.value };
  };
}

test("wet breaks and overcast sheets crossfade independently at the same cloud amount", () => {
  const { U, D, update } = skyUniformHarness();
  const shape = D.deckShape.value;
  for (const stars of [0, 1]) {
    for (const [dampAir, stratus] of [[1, 0], [0.75, 0.25], [0, 1]]) {
      update({ stars, cloud: 0.7, dampAir, stratus });
      assert.deepEqual(shape.toArray(), [dampAir, stratus]);
      assert.equal(U.cloud.value, 0.7);
    }
    update({ stars, cloud: 0.7 });
    assert.equal(shape.lengthSq(), 0, "dry has no residual sheet");
    update({ stars, cloud: 0.25, dampAir: 1 });
    assert.ok(shape.x > 0 && shape.x < 1);
    update({ stars, cloud: 0, stratus: 1 });
    assert.equal(shape.lengthSq(), 0, "clear sky wins");
  }
});

test("night cloud definition opens wet gaps and reveals detail under stratus without adding cloud", () => {
  const { U, D, update } = skyUniformHarness();
  for (const frame of [{ stars: 1, cloud: 0.7, dampAir: 1 }, { stars: 1, cloud: 0.7, stratus: 1 }]) {
    const channel = frame.dampAir ? "x" : "y";
    update({ ...frame, cloudDef: 0 });
    const soft = D.deckShape.value[channel];
    update({ ...frame, cloudDef: 1.2 });
    const sharp = D.deckShape.value[channel];
    assert.ok(frame.dampAir ? sharp > soft : sharp < soft);
    assert.equal(D.defMix.value, 0);
    assert.equal(U.cloud.value, 0.7);
    update({ ...frame, cloud: 0, cloudDef: 1.2 });
    assert.equal(D.deckShape.value.lengthSq(), 0);
    update({ ...frame, stars: 0.5, cloudDef: 0 });
    assert.equal(D.deckShape.value[channel], (soft + 1) / 2);
    update({ ...frame, stars: 0, cloudDef: 0 });
    assert.equal(D.deckShape.value[channel], 1);
  }
});

test("clock-only sky updates advance clouds and dither while reusing lighting", () => {
  const { U, D, update } = skyUniformHarness();
  const frame = { time: 1, zenith: [0.2, 0.3, 0.6], cloudDef: 0.5 };
  let lightingWrites = 0;
  const zenith = D.zenithO.value;
  const set = zenith.set.bind(zenith);
  zenith.set = (...args) => { lightingWrites++; return set(...args); };

  update(frame);
  const original = zenith.toArray();
  const drift = D.drift1.value.x;
  const dither = D.dthOff.value;
  frame.time = 2;
  update(frame);
  assert.equal(lightingWrites, 1);
  assert.equal(D.drift1.value.x, drift * 2);
  assert.notEqual(D.dthOff.value, dither);
  frame.zenith[0] = 0.8;
  update(frame);
  assert.equal(lightingWrites, 2);
  assert.notDeepEqual(zenith.toArray(), original);
  delete frame.cloudDef;
  update(frame);
  assert.equal(U.cloudDef.value, 1);
  assert.equal(lightingWrites, 3);
});

test("direct sky controls and storm flashes refresh shader uniforms without rebuilding lighting", () => {
  const { U, D, update } = skyUniformHarness();
  const frame = { time: 9, cloud: 0.8 };
  update(frame);
  let writes = 0;
  const zenith = D.zenithO.value, set = zenith.set.bind(zenith);
  zenith.set = (...args) => { writes++; return set(...args); };
  for (const field of ["moon", "starBright", "cloudSpeed", "skyGrad", "daySkyBlue", "starSize",
    "starTwinkle", "moonDiscSize", "moonHalo", "sunCorona", "cityGlowReach", "lightning"]) {
    const initial = U[field].value;
    frame[field] = 0.42;
    update(frame);
    assert.equal(U[field].value, 0.42);
    if (field === "cloudSpeed") assert.equal(D.drift1.value.x, frame.time * 0.42 * 0.0028);
    delete frame[field];
    update(frame);
    assert.equal(U[field].value, initial);
  }
  frame.cityGlow = [0.6, 0.4, 0.2];
  update(frame);
  assert.deepEqual(U.cityGlow.value.toArray(), frame.cityGlow);
  assert.equal(writes, 0);
  frame.cloud = 0.1;
  update(frame);
  assert.equal(writes, 1);
});

test("TLX sky floors a 0 / negative size knob at 1e-3 and keeps the shipped 1 when absent (#10308)", () => {
  const { U, update } = skyUniformHarness();
  update({ time: 1, sunDiscSize: 0, starSize: -1, moonDiscSize: 0 });
  assert.equal(U.sunDiscSize.value, 1e-3);
  assert.equal(U.starSize.value, 1e-3);
  assert.equal(U.moonDiscSize.value, 1e-3);
  update({ time: 2 });
  assert.equal(U.starSize.value, 1);
  assert.equal(U.moonDiscSize.value, 1);
});

test("sunset keeps fractional starlight, fades solar bands and hands off the shared disc smoothly", () => {
  const { U, D, update } = skyUniformHarness();
  const frame = { sunDir: [0.96, 0.18, 0.21], cloud: 0.65, moon: 0.85 };
  update({ ...frame, stars: false });
  const solar = [D.twilight, D.goldenK, D.lowK, D.mieK, D.bankK].map(u => u.value);
  assert.ok(solar.every(v => v > 0));
  for (const stars of [0.001, 0.25, 0.49999, 0.5, 0.50001, 0.75, 1, 0.33, 0]) {
    update({ ...frame, stars });
    assert.equal(U.stars.value, stars);
    assert.equal(D.nightSky.value, stars);
    for (const [i, u] of [D.twilight, D.goldenK, D.lowK, D.mieK, D.bankK].entries())
      assert.ok(Math.abs(u.value - solar[i] * (1 - stars)) < 1e-12);
    if (stars >= 0.5) assert.equal(D.coronaDamp.value, 0);
    if (stars <= 0.5) assert.equal(D.moonFade.value, 0);
    if (Math.abs(stars - 0.5) < 0.00002) assert.ok(D.coronaDamp.value + D.moonFade.value < 1e-8);
  }
  update({ ...frame, stars: true });
  assert.equal(D.moonFade.value, 1);
  update(frame);
  assert.equal(D.nightSky.value, 0);
  assert.equal(D.moonFade.value, 0);
});

test("fog-only changes restore the twilight horizon and reset without changing a day or night lid", () => {
  const { U, D, update } = skyUniformHarness();
  const frame = { sunDir: [0.96, 0.18, 0.21], cloud: 0.85, horizon: [0.82, 0.44, 0.34], zenith: [0.12, 0.16, 0.28] };
  update(frame);
  const base = D.horizonO.value.clone(), high = D.zenithO.value.clone();
  update({ ...frame, fogBank: 0.5 });
  const halfway = D.horizonO.value.clone();
  update({ ...frame, fogBank: 1 });
  assert.deepEqual(D.horizonO.value.toArray(), frame.horizon);
  assert.ok(halfway.distanceTo(base.clone().lerp(D.horizonO.value, 0.5)) < 1e-12);
  assert.ok(D.zenithO.value.distanceTo(U.zenith.value) < high.distanceTo(U.zenith.value));
  update(frame);
  assert.deepEqual(D.horizonO.value, base);
  assert.deepEqual(D.zenithO.value, high);
  for (const state of [{ stars: 1 }, { sunDir: [0.6, 0.8, 0] }]) {
    update({ ...frame, ...state });
    const lid = D.horizonO.value.clone();
    update({ ...frame, ...state, fogBank: 1 });
    assert.deepEqual(D.horizonO.value, lid);
  }
});

test("sky derivation suppresses solar scattering for low and high night moon keys", () => {
  const derive = skyDeriveHarness();
  const low = derive(1, 0.214), high = derive(1, 0.8);
  for (const night of [low, high]) {
    assert.equal(night.mie, 0, "solar Mie must not follow the moon key");
    assert.deepEqual(night.horizonGlow, [0, 0, 0], "solar horizon glow must not follow the moon key");
  }
  assert.deepEqual(low.zenith, high.zenith, "night lid is independent of moon elevation");
  assert.deepEqual(low.horizon, high.horizon);
  const solar = derive(0, 0.214);
  assert.ok(solar.mie > 0, "low solar elevation still scatters by day");
  assert.ok(solar.horizonGlow.some((v) => v > 0));
});

test("overcast sky targets grow continuously from twilight illumination to daylight", () => {
  const derive = skyDeriveHarness();
  const phases = [0.08, 0.28, 0.34, 0.40, 0.8].map((y) => derive(0, y));
  const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  for (let i = 1; i < phases.length; i++) {
    assert.ok(lum(phases[i].zenith) >= lum(phases[i - 1].zenith), "cloudy zenith must not dim as daylight grows");
    assert.ok(lum(phases[i].horizon) >= lum(phases[i - 1].horizon), "cloudy horizon must not dim as daylight grows");
  }
  assert.ok(lum(phases[0].zenith) < 0.6 * lum(phases.at(-1).zenith), "twilight must not inherit the midday grey target");
  assert.ok(lum(phases[0].horizon) < 0.6 * lum(phases.at(-1).horizon));
  assert.equal(phases.at(-1).daytime, 1);
  assert.ok(phases.some((p) => p.daytime > 0 && p.daytime < 1), "fixture exercises the smooth transition");
});

// B·H16 (2026-10-21): a garage/menu frame sets noEnv and keeps proj (SSAO), and present() then paints WITHOUT post
// (`post && _postF.proj && !_postF.noEnv`). The warm took post for it anyway, so it compiled every program into the
// tagged scene target and the title prebuild's hidden garage frame re-linked them all on the main thread (3.8–5.8 s
// long task at 4x CPU, getProgramParameter LINK_STATUS). SwiftShader WebGPU then paid ~3× for a post-only warm that
// skipped the garage target — run the full post warm first, then stamp softOutRT (MRT null) for the garage frame.
test("garage warm: noEnv runs post warm then a garage-scene compile on softOutRT (MRT null), no draw stage", async (t) => {
  const spy = (rig) => {
    const seen = [], base = rig.renderer.compileAsync.bind(rig.renderer);
    rig.renderer.compileAsync = (sc, cam, ...rest) => { seen.push({ tg: rig.renderer.getRenderTarget(), mrt: rig.renderer.getMRT() }); return base(sc, cam, ...rest); };
    return seen;
  };
  const h = await warmRig(t, { noEnv: true });
  const compiles = spy(h);
  await h.warm();
  assert.equal(h.W1.stages.failed, 0, "the warm did not throw");
  assert.ok(compiles.length >= 2, "post warm and garage-scene compile both ran");
  assert.equal(compiles[0].tg, h.post.sceneTarget(), "first pass warms the race post path");
  const garageCompile = compiles[compiles.length - 1];
  assert.notEqual(garageCompile.tg, h.post.sceneTarget(), "garage pass never the post scene target");
  assert.equal(garageCompile.mrt, null, "garage pass: no ssrTag MRT");
  // #14451: the garage crew's coalesced run (single-sided, unreflected) is warmed into the target a show draws to.
  assert.deepEqual(h.W1.coWarms, [{ front: true, tg: garageCompile.tg, mrt: null }], "the crew run's warm, once, in the garage pass");
  assert.ok(Number.isFinite(h.W1.stages.garageScene) && h.W1.stages.garageScene >= 0, "garageScene stage timed");
  const sceneRT = h.post.sceneTarget();
  assert.ok(h.calls.some((c) => c.tg === sceneRT), "the post pass may run the draw warm into the scene target");
  assert.equal(h.calls.filter((c) => !c.tg).length, 0, "draw warm never targets softOutRT — the garage pass is compile-only");
  const race = await warmRig(t);
  const raceCompiles = spy(race);
  await race.warm();
  assert.equal(raceCompiles[0].tg, race.post.sceneTarget(), "a race frame (noEnv unset) still warms through post");
  assert.equal(raceCompiles[0].tg, race.post.sceneTarget(), "race warm compiles the scene into the post target");
  assert.deepEqual(race.W1.coWarms, [], "a race frame shows no garage crew run");
  const noPost = await warmRig(t, { noEnv: true });
  noPost.post.enabled = () => false;
  await noPost.warm();
  assert.equal(noPost.W1.stages.failed, 0);
  assert.deepEqual(noPost.W1.coWarms, [{ front: true, tg: null, mrt: null }], "post off: the one pass already targets the garage's canvas");
});

test("sky samples each new cloud texture only after all 16 bands have rendered", (t) => {
  vm.runInThisContext(read("js/render/three/tsl-sky.js"), { filename: absSrc("js/render/three/tsl-sky.js") });
  const shaders = globalThis.TLXShaders;
  // Keep the real sampler node. cacheState exposes only scalars, so it cannot identify the front texture.
  let sampler;
  const tsl = { ...TSL, texture(...args) { return sampler = TSL.texture(...args); } };
  const sky = shaders.sky(THREE, tsl, { chunks: shaders.chunks(THREE, TSL), cache: true, cacheSize: 64 });
  t.after(() => sky.dispose());
  const draws = [];
  const renderer = {
    target: null, autoClear: true,
    getRenderTarget() { return this.target; },
    setRenderTarget(target) { this.target = target; },
    render() { draws.push(this.target.texture); },
  };

  for (let fill = 1; fill <= 2; fill++) {
    // Advance the cloud drift far enough to trigger a second bake.
    sky.update({ cloud: 0.5, time: (fill - 1) * 30 });
    const front = sampler.value;
    draws.length = 0;
    for (let band = 1; band <= 16; band++) {
      sky.cacheStep(renderer);
      assert.equal(draws.length, band);
      assert.equal(draws[band - 1], draws[0]);
      assert.notEqual(draws[0], front);
      assert.equal(sky.cacheState().fills, band === 16 ? fill : fill - 1);
      assert.equal(sampler.value, band === 16 ? draws[0] : front, `fill ${fill}, band ${band}`);
    }
    assert.equal(sky.cacheState().on, 1);
  }
});

function cloudCacheHarness() {
  const source = read("js/render/three/tsl-sky.js");
  const block = source.slice(source.indexOf("    let cacheWarmPending"), source.indexOf("    derive();", source.indexOf("    let cacheWarmPending")));
  let renderer;
  const events = [], resources = Array.from({ length: 4 }, (_, i) => ({ texture: {}, dispose() {
    assert.ok(!resources.slice(0, 2).includes(renderer.getRenderTarget()), "cache retirement must not destroy a bound cache target");
    events.push("dispose" + i);
  } }));
  const C = { rts: resources.slice(0, 2), geo: resources[2], mat: resources[3], dead: false, filling: true, band: 0, N_BANDS: 4, front: 0, F: { y0: {}, y1: {} } };
  const D = { cacheOn: { value: 1 } }, U = { cloud: { value: 1 } };
  const context = vm.createContext({ C, D, U, TLXUtil: seedTlxUtil() });
  vm.runInContext(block + "\n;globalThis.api={cacheStep,cacheWarm,dispose};", context);
  renderer = { target: "original", mrt: "mrt", autoClear: true,
    getRenderTarget() { return this.target; }, getMRT() { return this.mrt; },
    setRenderTarget(t) { this.target = t; events.push("target:" + (typeof t === "string" ? t : "cache")); },
    setMRT(t) { this.mrt = t; events.push("mrt:" + t); },
    render() { throw new Error("cache failed"); },
  };
  return { api: context.api, renderer, events, C, D };
}

test("failed cloud cache restores render state before retiring optional resources once", () => {
  const h = cloudCacheHarness(); assert.throws(() => h.api.cacheStep(h.renderer), /cache failed/);
  assert.equal(h.renderer.autoClear, true); assert.equal(h.D.cacheOn.value, 0);
  assert.ok(h.events.indexOf("mrt:mrt") < h.events.indexOf("dispose0"));
  h.api.dispose(); h.api.dispose(); h.api.cacheStep(h.renderer);
  assert.equal(h.events.filter((e) => e.startsWith("dispose")).length, 4);
});

test("failed cloud cache defers retirement until an in-flight compile releases it", async () => {
  const h = cloudCacheHarness(); let settle;
  h.renderer.compileAsync = () => new Promise((r) => { settle = r; });
  const pending = h.api.cacheWarm(h.renderer);
  assert.throws(() => h.api.cacheStep(h.renderer), /cache failed/); h.api.dispose();
  assert.equal(h.events.filter((e) => e.startsWith("dispose")).length, 0);
  settle(); await pending;
  assert.equal(h.events.filter((e) => e.startsWith("dispose")).length, 4);
});


test("cloud retirement still flushes after a rejected compile and individual dispose errors", async () => {
  const h = cloudCacheHarness(); let reject;
  h.renderer.compileAsync = () => new Promise((_, r) => { reject = r; });
  h.C.rts[0].dispose = () => { h.events.push("dispose0"); throw new Error("already lost"); };
  const pending = h.api.cacheWarm(h.renderer); const rejected = assert.rejects(pending, /compile rejected/);
  h.api.dispose(); reject(new Error("compile rejected")); await rejected;
  assert.equal(h.events.filter((e) => e.startsWith("dispose")).length, 4);
  h.api.dispose(); assert.equal(h.events.filter((e) => e.startsWith("dispose")).length, 4);
});


for (const rejected of [false, true]) test(`cloud warm restores target and MRT before retirement (rejected=${rejected})`, async () => {
  const h = cloudCacheHarness(); let finish;
  h.renderer.compileAsync = () => new Promise((resolve, reject) => { finish = () => rejected ? reject(new Error("compile rejected")) : resolve(); });
  const pending = h.api.cacheWarm(h.renderer);
  const outcome = rejected ? assert.rejects(pending, /compile rejected/) : pending;
  assert.equal(h.renderer.target, h.C.rts[1]); assert.equal(h.renderer.mrt, null);
  h.api.dispose(); finish(); await outcome;
  assert.equal(h.renderer.target, "original"); assert.equal(h.renderer.mrt, "mrt");
  assert.ok(h.events.indexOf("target:original") < h.events.indexOf("dispose0"));
  assert.ok(h.events.indexOf("mrt:mrt") < h.events.indexOf("dispose0"));
  h.api.dispose(); assert.equal(h.events.filter((e) => e.startsWith("dispose")).length, 4);
});

test("stale cloud warm releases resources without overwriting a successor renderer target", async () => {
  const h = cloudCacheHarness(); let finish;
  h.renderer.compileAsync = () => new Promise((resolve) => { finish = resolve; });
  const pending = h.api.cacheWarm(h.renderer); h.api.dispose();
  h.renderer.setRenderTarget("successor"); h.renderer.setMRT("successor-mrt");
  finish(); await pending;
  assert.equal(h.renderer.target, "successor"); assert.equal(h.renderer.mrt, "successor-mrt");
  assert.equal(h.events.filter((e) => e.startsWith("dispose")).length, 4);
});

// ── A-P2 (phoneperf 2026-10-24): the ssrTag attachment, discarded like the depth ─────────────────────
test("A-P2: needsTag — the composite's SSR gate and the haze plume are the tag's only readers", async (t) => {
  const { post } = await postRig(t, { ssrTag: true });
  assert.equal(post.needsTag(OFF, NIGHT), false, "dry, carReflect 0, no haze: unread");
  assert.equal(post.needsTag({ ...OFF, reflect: 0.3 }, NIGHT), true, "wet road SSR reads it");
  assert.equal(post.needsTag({ ...OFF, carReflect: 0.2 }, NIGHT), true, "car-paint SSR reads it");
  assert.equal(post.needsTag({ ...OFF, reflect: 0.3 }, { ...NIGHT, upVS: null }), false, "ssrOk 0 (no view basis): the If never runs");
  assert.equal(post.needsTag({ ...OFF, haze: { u: 0.5, v: 0.5, str: 0.4 } }, NIGHT), true, "the plume's car mask reads it");
  assert.equal(post.needsTag({ ...OFF, haze: { u: 0.5, v: 0.5, str: 0.001 } }, NIGHT), false, "below the shader's 0.002 gate");
  assert.equal(post.needsTag({ ...OFF, carReflect: undefined, tune: { carReflect: 0.35 } }, NIGHT), true, "the knob default counts, as in needsDepth");
});

test("A-P2: WebGL2 invalidates depth AND the tag after a dry phone scene pass; a reader keeps the tag", async (t) => {
  const h = await postRig(t, { ssrTag: true });
  assert.equal(h.post.state().attachments, 2);
  assert.deepEqual(h.scenePass(OFF, NIGHT), { keep: false, dropped: true });
  assert.equal(h.inv.length, 1, "one invalidate call carries both");
  assert.deepEqual(h.inv[0][1], [h.gl.DEPTH_ATTACHMENT, h.gl.COLOR_ATTACHMENT1]);
  assert.deepEqual(h.post.state().tag, { discard: true, kept: false, discards: 1 });
  h.scenePass({ ...OFF, reflect: 0.4 }, NIGHT);   // wet: SSR reads depth and the tag
  assert.equal(h.inv.length, 1, "nothing invalidated on a frame that reads both");
  assert.equal(h.post.state().tag.kept, true);
  h.scenePass({ ...OFF, ssao: 0.5 }, NIGHT);      // SSAO reads depth only: the tag still goes
  assert.deepEqual(h.inv[1][1], [h.gl.COLOR_ATTACHMENT1], "tag alone");
  assert.deepEqual(h.post.state().depth.kept, true);
  const knob = await postRig(t, { ssrTag: true, ls: { "apex26.tlxTagDiscard": "0" } });
  knob.scenePass(OFF, NIGHT);
  assert.deepEqual(knob.inv[0][1], [knob.gl.DEPTH_ATTACHMENT], "apex26.tlxTagDiscard=0: depth only, the tag always kept");
  const one = await postRig(t, { ssrTag: false });
  one.scenePass(OFF, NIGHT);
  assert.deepEqual(one.inv[0][1], [one.gl.DEPTH_ATTACHMENT], "a one-attachment chain never names an attachment it lacks");
});

test("A-P2: discardAttachments acts only on the FBO three has bound; the mirror hands it depth + tag", async (t) => {
  const h = await postRig(t, { ssrTag: true });
  const rt = h.post.sceneTarget();
  h.renderer.setRenderTarget(rt);
  h.renderer.render(new THREE.Scene(), new THREE.PerspectiveCamera());
  assert.equal(h.post.discardAttachments(rt, [h.gl.DEPTH_ATTACHMENT]), true);
  assert.deepEqual(h.inv.at(-1), [h.gl.DRAW_FRAMEBUFFER, [h.gl.DEPTH_ATTACHMENT]]);
  h.renderer.backend.state.bindFramebuffer(h.gl.FRAMEBUFFER, null);   // setRenderTarget(null) alone binds nothing until the next render
  assert.equal(h.post.discardAttachments(rt, [h.gl.DEPTH_ATTACHMENT]), false, "another FBO bound: no guess");
  assert.equal(h.post.discardAttachments(rt, []), false);
  assert.match(TLX, /renderer\.render\(scene, mirCam\);\s*\} finally \{ if \(mrt\) _mirMrtArm\(false, prevMrt\); if \(hinted\) post\.discardHintOff\(mirRT\); \}\s*\n[^\n]*\n[^\n]*\n\s*if \(hinted \|\| \(post && post\.discardAttachments && post\.discardAttachments\(mirRT, _mt\.inv\(mrt\)\)\)\) _mirDiscards\+\+;/,
    "tlx.js: the mirror discards right after its render, before anything else binds");
  assert.match(MIR_SRC, /return mrt \? invDT : invD;/, "tag only when the mirror target carries one");
});

// ── A-P2W (#3681): the WebGPU twin — vendored three patch 17 reads rt.apexDiscardColor / apexDiscardDepth at
// beginRender, so the decision rides on the target BEFORE the pass and comes off after it. The fake GL cannot
// run three's WebGPU backend; the backend flag is flipped after the chain is built, and the pass is depthBegin →
// (what beginRender would read) → depthEnd, with no draw in between.
function gpuPass(h, opts, F) {
  const rt = h.post.sceneTarget(), bk = h.renderer.backend;
  bk.isWebGPUBackend = true;
  try {
    const keep = h.post.depthBegin(opts, F);
    const seen = { color: rt.apexDiscardColor | 0, depth: rt.apexDiscardDepth === true };
    const dropped = h.post.depthEnd();
    return { keep, seen, dropped, after: { color: rt.apexDiscardColor | 0, depth: rt.apexDiscardDepth === true } };
  } finally { delete bk.isWebGPUBackend; }
}

test("A-P2W: WebGPU — a dry phone pass hints depth + tag discard before the pass and clears it after", async (t) => {
  const h = await postRig(t, { ssrTag: true });
  const r = gpuPass(h, OFF, NIGHT);
  assert.deepEqual(r.seen, { color: 2, depth: true }, "bit 1 = the ssrTag attachment; the depth");
  assert.equal(r.dropped, true);
  assert.deepEqual(r.after, { color: 0, depth: false }, "off after the pass: a later render into the target stores");
  assert.equal(h.inv.length, 0, "no WebGL invalidate on the WebGPU leg");
  assert.equal(h.post.state().tag.discards, 1); assert.equal(h.post.state().depth.discards, 1);
  assert.deepEqual(gpuPass(h, { ...OFF, reflect: 0.4 }, NIGHT).seen, { color: 0, depth: false }, "wet: SSR reads both, nothing hinted");
  assert.deepEqual(gpuPass(h, { ...OFF, ssao: 0.5 }, NIGHT).seen, { color: 2, depth: false }, "SSAO reads depth: the tag alone");
});

test("A-P2W: the A/B switches gate the WebGPU hint; MSAA and a one-attachment chain never hint what they lack", async (t) => {
  const tag0 = await postRig(t, { ssrTag: true, ls: { "apex26.tlxTagDiscard": "0" } });
  assert.deepEqual(gpuPass(tag0, OFF, NIGHT).seen, { color: 0, depth: true }, "tlxTagDiscard=0: the tag is stored");
  const dep0 = await postRig(t, { ssrTag: true, ls: { "apex26.tlxDepthDiscard": "0" } });
  assert.deepEqual(gpuPass(dep0, OFF, NIGHT).seen, { color: 2, depth: false }, "tlxDepthDiscard=0: the depth is stored");
  const one = await postRig(t, { ssrTag: false });
  assert.deepEqual(gpuPass(one, OFF, NIGHT).seen, { color: 0, depth: true }, "one attachment: no tag bit");
  const msaa = await postRig(t, { ssrTag: true, samples: 4 });
  assert.deepEqual(gpuPass(msaa, OFF, NIGHT).seen, { color: 0, depth: false }, "MSAA: single-sample hint only (r186's storeMultisampled* owns MSAA)");
});

test("A-P2W: discardHint is a no-op off WebGPU", async (t) => {
  const h = await postRig(t, { ssrTag: true });
  const rt = h.post.sceneTarget();
  assert.equal(h.post.discardHint(rt, 2, true), false, "WebGL2 leg: the invalidate path owns it");
  assert.equal(rt.apexDiscardColor, undefined);
});

// ── phoneperf 2026-10-24: scene colour R11F_G11F_B10F on phones where renderable (KNOWN-WINS row 15) ───────
// Own rig (postRig above is pinned to a one-attachment phone chain by the A-P1 tests): the real post chain over the
// fake WebGL2, which exposes EXT_color_buffer_float, so the 11/11/10 format is renderable here as on a phone GPU.
async function rig11(t, { ls = {}, isMobile = true, ssrTag = true, wgpu = false } = {}) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  if (wgpu) renderer.backend.isWebGPUBackend = true;   // the gate reads this flag; nothing else in the chain's construction does
  const post = withStore(ls, () => globalThis.TLXShaders.postChain(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile,
    chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow: null, viz: null, ssrTag, softDest: () => null,
    wantSpatialUpscale: () => false, getPresentSize: () => ({ width: 320, height: 180 }), sceneSamples: 0 }));
  post.resize(320, 180);
  t.after(() => { post.dispose(); renderer.dispose(); });
  return { post, renderer, gl: fg.gl };
}

test("scene11: WebGL2 keeps RGBA16F on every path (the 2026-10-25 revert of #3690's WebGL2 leg)", async (t) => {
  // Device Farm iPhone 14 WebGL2: rg11b10 42.5 fps vs RGBA16F 45.7 / 47.0; 55 vs 13-19 frames over 33 ms.
  for (const [name, o] of [["phone", {}], ["phone, forced on", { ls: { "apex26.tlxScene11": "1" } }],
    ["one-attachment phone", { ssrTag: false }], ["desktop, forced on", { isMobile: false, ls: { "apex26.tlxScene11": "1" } }]]) {
    const h = await rig11(t, o);
    assert.equal(h.post.sceneTarget().textures[0].type, THREE.HalfFloatType, name + ": scene colour is RGBA16F");
    assert.equal(h.post.state().sceneFormat, "rgba16f", name);
    assert.equal(h.post.hdrOk(), true);
  }
});

test("scene11: the WebGPU leg keeps its rg11b10 phone default (vendored patch 18, #3711); the tag attachment stays half float", async (t) => {
  const h = await rig11(t, { wgpu: true });
  const rt = h.post.sceneTarget();
  assert.equal(rt.textures[0].type, THREE.UnsignedInt101111Type);
  assert.equal(rt.textures[0].format, THREE.RGBFormat);
  assert.equal(rt.textures[1].type, THREE.HalfFloatType, "attachment 1 (ssrTag) keeps the chain's hdrType");
  assert.equal(h.post.state().sceneFormat, "rg11b10");
  assert.equal(h.post.hdrOk(), true, "the scene is still float HDR to every reader");
  const off = await rig11(t, { wgpu: true, ls: { "apex26.tlxScene11": "0" } });
  assert.equal(off.post.sceneTarget().textures[0].type, THREE.HalfFloatType, "apex26.tlxScene11=0 keeps RGBA16F");
  const desk = await rig11(t, { wgpu: true, isMobile: false });
  assert.equal(desk.post.sceneTarget().textures[0].type, THREE.HalfFloatType, "desktop keeps RGBA16F by default");
  const deskOn = await rig11(t, { wgpu: true, isMobile: false, ls: { "apex26.tlxScene11": "1" } });
  assert.equal(deskOn.post.sceneTarget().textures[0].type, THREE.UnsignedInt101111Type, "=1 forces it on the WebGPU leg");
  const one = await rig11(t, { wgpu: true, ssrTag: false });
  assert.equal(one.post.sceneTarget().textures[0].type, THREE.UnsignedInt101111Type, "a one-attachment chain too");
  const bloomOff = await rig11(t, { wgpu: true, ls: { "apex26.tlxBloom11": "0" } });
  assert.equal(bloomOff.post.sceneTarget().textures[0].type, THREE.UnsignedInt101111Type, "the bloom knob does not reach the scene target");
  const post = read("js/render/three/tlx-post.js");
  assert.ok(post.includes("const _r11Blendable = r11Renderable && isWebGPU();"), "the gate reads the backend kind");
});

test("scene11: the probe is read before the bloom knob, and no post reader samples scene alpha", () => {
  const post = read("js/render/three/tlx-post.js");
  assert.ok(post.includes("const r11Renderable = bloom11 && hdr && THREE.UnsignedInt101111Type != null && THREE.RGBFormat != null;"), "the probe is its own const");
  assert.ok(post.indexOf("const r11Renderable") < post.indexOf('latchOn("apex26.tlxBloom11")'), "the probe is read before the bloom knob can clear it");
  const tslPost = read("js/render/three/tsl-post.js");
  assert.ok(!/sceneT\.sample\([^)]*\)\)?\.[aw]\b/.test(tslPost) && !/\bscn\.[aw]\b/.test(tslPost), "scene alpha is never read: RGB-only storage is lossless for the composite");
});

// ── #2649 phone bandwidth trims: godray11 counted oracle, shadow r187 gate, FB-invalidate canaries ─────────────
// Godray present needs a shadow stub with S.enabled (sun shafts) and aoFold off so rg11b10 is allowed.
async function godrayRig(t, { ls = {}, wgpu = true, aoFold = "0" } = {}) {
  const store = { "apex26.tlxAoFold": aoFold, ...ls };
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  if (wgpu) renderer.backend.isWebGPUBackend = true;
  const identity = new THREE.Matrix4().elements;
  const shadow = { sunTex: new THREE.DepthTexture(1, 1),
    S: { enabled: true, lightVP: identity, lampLightVP: identity, lampArmed: false, lampIdx: -1 } };
  const post = withStore(store, () => globalThis.TLXShaders.postChain(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: true,
    chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow, viz: null, ssrTag: false, softDest: () => null,
    wantSpatialUpscale: () => false, getPresentSize: () => ({ width: 320, height: 180 }), sceneSamples: 0 }));
  post.resize(320, 180);
  t.after(() => { post.dispose(); renderer.dispose(); });
  const frame = { invProj: identity, proj: identity, invVP: identity, viewProj: identity,
    eye: [0, 0, 0], sunDir: [0, 1, 0], sunColor: [1, 1, 1], time: 0, cloud: 0 };
  return { post, frame, renderer, sun: shadow.S, present: (opts) => post.present(opts, frame) };
}

test("godray11: default stays rgba16f; knob halves pair bytes on unfolded WebGPU frames", async (t) => {
  const off = await godrayRig(t);
  off.present({ ssao: 0, contact: 0, godray: 0.8, bloom: 0, reflect: 0, carReflect: 0, mist: 0 });
  const s0 = off.post.state();
  assert.equal(s0.formats.godray, "rgba16f", "default: RGBA16F (AO fold may need alpha)");
  assert.equal(s0.godray11, false);
  assert.equal(s0.godrayPairBytes, 160 * 90 * 8 * 2, "half of 320×180, 8 B/px, two targets");

  const on = await godrayRig(t, { ls: { "apex26.tlxGodray11": "1" }, aoFold: "0" });
  on.present({ ssao: 0, contact: 0, godray: 0.8, bloom: 0, reflect: 0, carReflect: 0, mist: 0 });
  const s1 = on.post.state();
  assert.equal(s1.formats.godray, "rg11b10", "knob + unfolded + WebGPU renderable → rg11b10");
  assert.equal(s1.godray11, true);
  assert.equal(s1.godrayPairBytes, 160 * 90 * 4 * 2, "counted oracle: half the colour bytes");
  assert.equal(s1.godrayPairBytes * 2, s0.godrayPairBytes, "4 B/px is half of RGBA16F's 8");
});

test("godray11: a folded AO frame keeps RGBA16F even with the knob (alpha carries AO)", async (t) => {
  const h = await godrayRig(t, { ls: { "apex26.tlxGodray11": "1" }, aoFold: "1" });
  // Both AO and godray live → D7 fold writes AO into godray alpha; ensureGR(false).
  h.present({ ssao: 0.5, contact: 0, godray: 0.8, bloom: 0, reflect: 0, carReflect: 0, mist: 0 });
  const s = h.post.state();
  assert.equal(s.formats.godray, "rgba16f");
  assert.equal(s.godray11, false);
  assert.equal(s.godrayPairBytes, 160 * 90 * 8 * 2);
});

test("godray11: WebGL2 leg never takes rg11b10 (scene11 / bloom11 WebGPU-only gate)", async (t) => {
  const h = await godrayRig(t, { ls: { "apex26.tlxGodray11": "1" }, wgpu: false, aoFold: "0" });
  h.present({ ssao: 0, contact: 0, godray: 0.8, bloom: 0, reflect: 0, carReflect: 0, mist: 0 });
  assert.equal(h.post.state().formats.godray, "rgba16f");
  assert.equal(h.post.state().godray11, false);
});

test("lamp-only shafts skip the pass and depth store when no light emits", async (t) => {
  const { post, frame, renderer, sun, present } = await godrayRig(t, { aoFold: "1" });
  const draws = [];
  const render = renderer.render.bind(renderer);
  renderer.render = (...args) => {
    draws.push(renderer.getRenderTarget()?.width ?? null);
    return render(...args);
  };
  const opts = { ...OFF, bloom: 0, flareMul: 0, mist: 0.4, lampVol: 0.4, grLite: true };
  const mast = [0, 8, 3, 0, 0, 0, 20, 0, -1, 0, 1, 0, 0, 1, 0];
  const draw = (lights, extra) => {
    draws.length = 0;
    frame.lights = lights;
    const o = { ...opts, ...extra };
    const kept = post.depthBegin(o, frame);
    post.depthEnd();
    present(o);
    return { kept, draws: draws.slice(), blocks: post.state().blocks };
  };
  const noLight = { kept: false, draws: [320, null], blocks: { ssao: false, bloom: false,
    shafts: false, ssr: false, fxaa: true, sgsr: false } };
  sun.enabled = false;
  assert.deepEqual(draw([], {}), noLight, "no lamps: composite and FXAA still draw");
  const faint = mast.slice();
  faint[5] = 1e-7;
  const lit = draw([...mast, ...faint], {});
  assert.equal(lit.kept, true, "a faint emitter still needs depth");
  assert.equal(lit.blocks.shafts, true);
  assert.deepEqual(lit.draws, [160, 160, 160, 320, null]);
  assert.deepEqual(draw(mast, {}), noLight, "zero RGB after a lit frame: no stale shafts or depth store");
  const ao = draw(mast, { ssao: 0.5 });
  assert.equal(ao.kept, true, "standalone AO still needs depth");
  assert.equal(ao.blocks.ssao, true);
  assert.equal(ao.blocks.shafts, false);
  assert.deepEqual(ao.draws, [160, 160, 160, 320, null]);
  const folded = draw(faint, { ssao: 0.5 });
  assert.equal(folded.blocks.ssao, true);
  assert.equal(folded.blocks.shafts, true);
  assert.deepEqual(folded.draws, ao.draws, "AO still folds into a live shaft pass");
  sun.enabled = true;
  const sunny = draw(mast, { godray: 0.8 });
  assert.equal(sunny.kept, true, "sun shafts still need depth");
  assert.equal(sunny.blocks.shafts, true);
});

test("shadow depth-only on r187: no colour attachment on the phone maps, PCSS keeps R32F (#34782, #2649)", async (t) => {
  // The base tree (three r186) carries an R8 attachment: depthOnly false, 1024² colour bytes on a phone sun map.
  assert.equal(+(THREE.REVISION || 0) >= 187, true, "vendored three is r187+");
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const phone = globalThis.TLXShaders.shadowSys(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: true, softwareGL: false, isWarming: () => false });
  assert.equal(phone.S.depthOnly, true);
  assert.equal(phone.S.sunColorBytes, 0, "phone 1024² sun map: 0 colour bytes (r186: 1,048,576)");
  assert.equal(!!phone.sunTex, true, "the lit pass still samples the depth texture");
  // The drawWarm path builds its probe targets through the same factory, and a pass renders into one.
  assert.doesNotThrow(() => phone.drawWarm());
});

test("FB-invalidate audit: depthEnd / discardAttachments / discardHint stay on the live post chain", async (t) => {
  const { post } = await postRig(t, { ssrTag: true });
  assert.equal(typeof post.depthEnd, "function");
  assert.equal(typeof post.depthBegin, "function");
  assert.equal(typeof post.discardAttachments, "function");
  assert.equal(typeof post.discardHint, "function");
  assert.equal(typeof post.needsDepth, "function");
  // Dry night frame: depth discarded (A-P1 already covers the invalidate path).
  const r = (await postRig(t)).scenePass(OFF, NIGHT);
  assert.equal(r.keep, false);
  assert.equal(r.dropped, true);
});

// ── #7601 (#7420 rows 4 and 5) ───────────────────────────────────────────────────────────────────────────────────
vm.runInThisContext(read("js/render/shared/frustum.js") + "\nglobalThis.Frustum = Frustum;", { filename: absSrc("js/render/shared/frustum.js") });
const FR = { aabbInFrustum: globalThis.Frustum.aabbInFrustum, makeFrustumPlanes: globalThis.Frustum.makeFrustumPlanes };
// The mirror camera at the origin looking down -z (the GL-convention viewProj frame.viewProj carries).
function mirrorVP() {
  const cam = new THREE.PerspectiveCamera(60, 2, 0.1, 500);
  cam.updateMatrixWorld();
  return Float32Array.from(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements);
}
function boxGeo(cx, cy, cz, h = 1) {
  const g = new THREE.BufferGeometry(), p = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) p.push(cx + sx * h, cy + sy * h, cz + sz * h);
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(p), 3));
  return g;
}
function cullRig() {
  return new Function("THREE", "TLXShaders", "vp", `"use strict";
    ${MIR_CULL}
    TLXShaders.makeFrustumPlanes(vp, _mirPlanes);
    return { visible: mirrorRecVisible };`)(THREE, FR, mirrorVP());
}

test("#7420 row 4: a plain record behind the mirror is skipped; in front, near the edge (motion pad) or unmeasurable it draws", () => {
  const R = cullRig();
  assert.equal(R.visible(boxGeo(0, 0, -20)), true, "in front of the mirror camera");
  assert.equal(R.visible(boxGeo(0, 0, 20)), false, "behind it: nothing of it reaches the mirror target");
  // Just outside the left plane at z -20 (half-width ~23.1 m): inside the 2 m pad, so it still draws.
  assert.equal(R.visible(boxGeo(-25.5, 0, -20)), true, "a box within MOTION_PAD of the frustum draws (sway may carry it in)");
  assert.equal(R.visible(boxGeo(-40, 0, -20)), false, "well outside the side plane");
  assert.equal(R.visible(new THREE.BufferGeometry()), true, "no positions: draw, as before");
  const freed = boxGeo(0, 0, 20); freed.computeBoundingBox(); freed.attributes.position.array = new Float32Array(0);
  assert.equal(R.visible(freed), true, "an emptied array that is not a released mirror: draw");
  freed.__tlxFreed = true;
  assert.equal(R.visible(freed), false, "a released mirror culls by the bounds releaseGeoMirrors cached");
});

test("#7420 row 4: a box that can go stale never culls (streams, dynamic usage, interleaved, moved positions)", () => {
  const R = cullRig();
  const pinned = boxGeo(0, 0, 20); pinned.__tlxPin = true;
  assert.equal(R.visible(pinned), true, "a pinned stream geometry (skid marks, driving line)");
  const dyn = boxGeo(0, 0, 20); dyn.attributes.position.setUsage(THREE.DynamicDrawUsage);
  assert.equal(R.visible(dyn), true, "a dynamic position attribute");
  const il = new THREE.BufferGeometry(), ib = new THREE.InterleavedBuffer(new Float32Array(24).fill(20), 3);
  il.setAttribute("position", new THREE.InterleavedBufferAttribute(ib, 3, 0));
  assert.equal(R.visible(il), true, "an interleaved position stream");
  const moved = boxGeo(0, 0, 20);
  assert.equal(R.visible(moved), false, "static and behind: culled");
  moved.attributes.position.array.fill(-20); moved.attributes.position.needsUpdate = true;
  assert.equal(R.visible(moved), true, "its positions moved (version bump): it draws");
  moved.attributes.position.array.fill(20);
  assert.equal(R.visible(moved), true, "and keeps drawing: a geometry that moved once is never boxed again");
  const stale = boxGeo(0, 0, -20); stale.computeBoundingBox(); stale.boundingBox.min.set(0, 0, 50); stale.boundingBox.max.set(1, 1, 51);
  assert.equal(R.visible(stale), true, "the box is read from the positions, never a cached geometry.boundingBox");
});

test("#7420 row 4: the real mirrorEnd pools only the records the mirror can see, and counts the rest", () => {
  const front = boxGeo(0, 0, -20), behind = boxGeo(0, 0, 20), pooled = [];
  const drawList = [{ geo: front, m: null }, { geo: behind, m: null }, { geo: behind, m: new Float32Array(16) }];
  drawList.n = drawList.length;
  const ctx = vm.createContext({ THREE, TLXShaders: FR, _mirVP: mirrorVP(), _mirActive: true, _poolBatch: 0, drawList,
    acquireMesh: (geo, m) => { pooled.push([geo === front ? "front" : "behind", m ? "matrix" : "identity"]); return {}; },
    _showInstanced() {}, chunkedSys: null, meshPool: [], _hideUndrawnInstanced() {}, scene: { backgroundNode: null },
    pinSkyMaterial() {}, mirRT: {}, mirCam: {}, _gpuLastOperation: "", _mirRenders: 0, _mirReady: false, _mirFails: 0,
    _mirDead: false, _mirErr: null, _kidsBegin() {}, _kidsMir: [], _poolShow() {}, _mirMrt: () => false, _mirMrtArm() {},
    post: null, _mirInv: () => null, _mirDiscards: 0, mirrorRearView: false, resetRecs() {}, softOutRT: () => null,
    _dMatUsed: 0, _fxMatUsed: 0, renderer: { setRenderTarget() {}, render() {} } });
  const src = { filename: absSrc("js/render/three/tlx.js") };
  vm.runInContext(MIR_CULL, ctx, src);
  const me = tslice("        mirrorEnd() {", "        mirrorRect(r, flip)");
  vm.runInContext("({" + me.replace(/,\s*$/, "") + "})", ctx, src).mirrorEnd();
  assert.equal(ctx._mirRenders, 1, "the mirror rendered");
  assert.deepEqual(pooled, [["front", "identity"], ["behind", "matrix"]],
    "the identity record behind the mirror is never pooled (base: all three); a matrix record is not boxed");
  assert.equal(vm.runInContext("_mirRecCulled", ctx), 1, "mirrorState().recCulled's count");
});

test("#7420 row 5: the post quad and its camera compose no matrix on a post render", async (t) => {
  const POST = read("js/render/three/tlx-post.js");
  const a = POST.indexOf("    quad = new THREE.QuadMesh();"), b = POST.indexOf("    let _quadVN = null;", a);
  assert.ok(a > 0 && b > a, "the tlx-post quad block moved — check this test, not the code");
  const quad = new Function("THREE", `"use strict"; let quad; ${POST.slice(a, b)} return quad;`)(THREE);
  quad.material = new THREE.MeshBasicNodeMaterial();
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  let quadN = 0, camN = 0;
  const qU = quad.updateMatrix, cU = quad.camera.updateMatrix;
  quad.updateMatrix = function () { quadN++; return qU.call(this); };
  quad.camera.updateMatrix = function () { camN++; return cU.call(this); };
  t.after(() => { delete quad.updateMatrix; delete quad.camera.updateMatrix; });
  for (let i = 0; i < 3; i++) quad.render(renderer);
  assert.ok((fg.counts.drawArrays || 0) + (fg.counts.drawElements || 0) >= 3, "the quad really drew");
  assert.equal(quadN, 0, "the quad (the render's scene) is not recomposed (base: one per render)");
  assert.equal(camN, 0, "nor its camera");
  assert.equal(quad.matrixWorld.equals(new THREE.Matrix4()), true, "identity world: the picture is the same");
  assert.equal(quad.camera.matrixWorldInverse.equals(new THREE.Matrix4()), true, "identity view");
});

// ── #14260 T3 / T2 / S-gap ──────────────────────────────────────────────────────────────────────────────────────
// T3: createMesh takes the cull box right after buildGeometry, so the first mirrorEnd reads no position. The real
// buildGeometry + recBoxTake run here (stand-ins for the packers); a proxy then counts position element reads.
function builtGeo(z) {
  const build = new Function("THREE", "TLXShaders", "vp", `"use strict";
    ${MIR_CULL}
    TLXShaders.makeFrustumPlanes(vp, _mirPlanes);
    const _pk = null, isWebGPU = () => false, _regGeo = (g) => g;
    ${fnSource(TLX, "function buildGeometry(data) {")}
    return { buildGeometry, take: recBoxTake, visible: mirrorRecVisible, mainVisible: (g) => recBoxVisible(g, _mainPlanes), _mainPlanes };`);
  const R = build(THREE, { ...FR, packIndex: null }, mirrorVP());
  const pos = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) pos.push(sx, sy, z + sz);
  const geo = R.buildGeometry({ pos, idx: [0, 1, 2] });
  const cm = tslice("        createMesh(data) {", "        createTexMesh(data) {");
  assert.ok(cm.indexOf("recBoxTake(geo);") > cm.indexOf("buildGeometry(data)"), "createMesh boxes the geometry it builds");
  R.take(geo);
  return { R, geo };
}
function countReads(geo) {
  const p = geo.attributes.position, raw = p.array, n = { reads: 0 };
  p.array = new Proxy(raw, { get(t, k) { if (typeof k === "string" && /^\d+$/.test(k)) n.reads++; const v = t[k]; return typeof v === "function" ? v.bind(t) : v; } });
  return n;
}

test("#14260 T3: buildGeometry boxes the record; the first mirror test reads no position", () => {
  const { R, geo } = builtGeo(20);
  assert.ok(Array.isArray(geo.__tlxMirBox), "the box was taken at createMesh (base: at the first mirrorEnd)");
  const n = countReads(geo);
  assert.equal(R.visible(geo), false, "behind the mirror camera: culled, from the build-time box");
  assert.equal(n.reads, 0, "no position element read inside the mirror test");
  const front = builtGeo(-20);
  const m = countReads(front.geo);
  assert.equal(front.R.visible(front.geo), true);
  assert.equal(m.reads, 0);
});

test("#14260 T3: the real mirrorEnd scans no position of a built record", () => {
  const { geo } = builtGeo(20), pooled = [];
  const n = countReads(geo);
  const drawList = [{ geo, m: null }];
  drawList.n = 1;
  const ctx = vm.createContext({ THREE, TLXShaders: FR, _mirVP: mirrorVP(), _mirActive: true, _poolBatch: 0, drawList,
    acquireMesh: (g) => { pooled.push(g); return {}; },
    _showInstanced() {}, chunkedSys: null, meshPool: [], _hideUndrawnInstanced() {}, scene: { backgroundNode: null },
    pinSkyMaterial() {}, mirRT: {}, mirCam: {}, _gpuLastOperation: "", _mirRenders: 0, _mirReady: false, _mirFails: 0,
    _mirDead: false, _mirErr: null, _kidsBegin() {}, _kidsMir: [], _poolShow() {}, _mirMrt: () => false, _mirMrtArm() {},
    post: null, _mirInv: () => null, _mirDiscards: 0, mirrorRearView: false, resetRecs() {}, softOutRT: () => null,
    _dMatUsed: 0, _fxMatUsed: 0, renderer: { setRenderTarget() {}, render() {} } });
  const src = { filename: absSrc("js/render/three/tlx.js") };
  // The box buildGeometry took travels on the geometry; this context has never seen it.
  vm.runInContext(MIR_CULL, ctx, src);
  const me = tslice("        mirrorEnd() {", "        mirrorRect(r, flip)");
  vm.runInContext("({" + me.replace(/,\s*$/, "") + "})", ctx, src).mirrorEnd();
  assert.equal(ctx._mirRenders, 1);
  assert.deepEqual(pooled, [], "culled");
  assert.equal(n.reads, 0, "the first mirrorEnd read no position (base: a whole-array scan)");
});

test("#14260 T2: the main pass culls a plain identity record by the same padded box, against the frame planes", () => {
  const { R, geo } = builtGeo(20);
  FR.makeFrustumPlanes(mirrorVP(), R._mainPlanes);
  assert.equal(R.mainVisible(geo), false, "behind the frame camera");
  assert.equal(R.mainVisible(builtGeo(-20).geo), true, "in front");
  const pinned = builtGeo(20).geo; pinned.__tlxPin = true;
  assert.equal(R.mainVisible(pinned), true, "a stream always draws");
});

test("#14260 S-gap: the non-post and noEnv photo paths bake the sky LUT before the scene draws", () => {
  const post = tslice("            } else if (post && _postF.proj && (!_postF.noEnv || photoFocus)) {", "              const _tag = ");
  const gate = post.indexOf("if (!_postF.noEnv || (skyMesh && skyMesh.visible)) skyCacheStep();");
  assert.notEqual(gate, -1, "the post branch bakes on a noEnv photo focus too, before the MRT and the scene pass (base: !noEnv only)");
  const direct = tslice("              // #14260 S-gap: the direct path", "            painted = true;");
  const bake = direct.indexOf("if (skyMesh && skyMesh.visible) skyCacheStep();"), draw = direct.indexOf("paintCanvas(this);");
  assert.ok(bake > 0 && draw > bake, "the direct (no-post) branch bakes before paintCanvas draws the sky");
});
