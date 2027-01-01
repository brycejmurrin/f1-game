/* #7460 (from hunt #7459), the members that change anything on the real TLX renderer:
 *   T2  tlx.js createTextureArray lets the decoded strip go once every layer is copied into `data`, not at the first
 *       GPU upload. The real method body runs against stubs, and reachability is a WeakRef after a forced GC.
 *   C2  tsl-fx.js DECAL_CACHE_CAP 24 -> 64: a 22-car race uses 23-24 texture|glow keys, so photo mode's extra atlases
 *       evicted and re-minted. The real fx factory runs on the real vendored bundle.
 * Dropped from the batch (PR #7623): L1 (vendor patch for the count > 1 uuid) and C3 (decal glow in three's key).
 * TLX replaces renderer._nodes.getForRenderCacheKey (tlx.js, "r185.1 keys the TSL node-builder cache") with
 * family|attributes|index|instancing|attachment. That key never reads initialCacheKey, so plain count > 1 meshes and
 * every decal glow already share one node build there. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import v8 from "node:v8";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";




const TLX = read("js/render/three/tlx.js");
const MATPACK = read("js/render/three/tlx-matpack.js");   // createTextureArray moved here (#7875 PR B2)

installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
if (!globalThis.localStorage) globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
const TSL = THREE.TSL;

// ── T2 ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// The real createTextureArray method, cut from tlx-matpack.js and compiled against stubs.
function textureArrayFactory(async) {
  const SRC = MATPACK;
  const at = SRC.indexOf("createTextureArray(size, images, layers) {");
  assert.ok(at > 0, "createTextureArray moved");
  let depth = 0, i = SRC.indexOf("{", at);
  for (; i < SRC.length; i++) { if (SRC[i] === "{") depth++; else if (SRC[i] === "}" && --depth === 0) break; }
  const body = SRC.slice(at, i + 1);
  const resolvers = [];
  const sandbox = {
    THREE: {
      RGBAFormat: 1, UnsignedByteType: 2, NoColorSpace: "", RepeatWrapping: 3, LinearMipmapLinearFilter: 4, LinearFilter: 5,
      DataArrayTexture: class {
        constructor(data, w, h, d) { this.image = { data, width: w, height: h, depth: d }; this.isTexture = true; this._l = {}; this.needsUpdate = false; }
        addEventListener(k, f) { (this._l[k] = this._l[k] || []).push(f); }
        dispose() { for (const f of this._l.dispose || []) f(); }
      },
    },
    _packAsync: async,
    // assets.js readLayerBytesAsync's contract: copy each layer into `data`, notify it, resolve later. It keeps
    // nothing of `images` past the call (the real one uploads synchronously inside the call).
    Assets: {
      calls: 0,
      readLayerBytesAsync(size, images, n, data, onLayer) {
        sandbox.Assets.calls++;
        const page = size * size * 4;
        for (let l = 0; l < n; l++) if (images[l]) { data.set(images[l].subarray(0, page), l * page); onLayer(l, data.subarray(l * page, (l + 1) * page)); }
        return new Promise((r) => resolvers.push(r));
      },
    },
    readbackTextureLayers(size, images, n, data) {
      sandbox.Assets.calls++;
      const page = size * size * 4; let k = 0;
      for (let l = 0; l < n; l++) if (images[l]) { data.set(images[l].subarray(0, page), l * page); k++; }
      return k;
    },
    fill2dLayer() { return 0; },
    materialArrayAnisotropy: () => 1,
    TLXShaders: undefined,
  };
  vm.createContext(sandbox);
  const fn = vm.runInContext("({" + body + "}).createTextureArray", sandbox, { filename: absSrc("js/render/three/tlx-matpack.js") });
  return { fn, resolveAll: () => { for (const r of resolvers.splice(0)) r(); }, copies: () => sandbox.Assets.calls };
}
v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");
// A strip as assets.js _decodeStrip hands it over: subarray views of one decoded buffer, indexed by MAT layer.
function strip(size, n) {
  const page = size * size * 4, pix = new Uint8Array(page * n);
  for (let i = 0; i < pix.length; i++) pix[i] = (i * 7) & 255;
  const out = new Array(n);
  for (let l = 0; l < n; l++) out[l] = pix.subarray(l * page, (l + 1) * page);
  return { out, pix };
}
const tick = () => new Promise((r) => setImmediate(r));

for (const async of [true, false]) {
  test(`createTextureArray (${async ? "async readback, after ready" : "sync readback"}): the decoded strip is unreachable before the first upload; the upload still gets every byte`, async () => {
    const size = 4, n = 3, page = size * size * 4;
    const { fn, resolveAll } = textureArrayFactory(async);
    let s = strip(size, n);
    const want = Uint8Array.from(s.pix);
    const refs = [new WeakRef(s.out), new WeakRef(s.pix.buffer)];
    const t = fn(size, s.out, n);
    s = null;
    assert.ok(t, "a texture");
    if (async) {
      assert.equal(t.pending, true);
      resolveAll();
      assert.equal(await t.ready, true, "every layer landed");
    }
    assert.equal(t.needsUpdate, true, "uploadable");
    assert.equal(typeof t.onUpdate, "function", "no upload has run yet");
    for (let k = 0; k < 4; k++) { await tick(); gc(); }
    assert.equal(refs[0].deref(), undefined, "the layer array is no longer reachable from the texture");
    assert.equal(refs[1].deref(), undefined, "the decoded strip buffer is no longer reachable from the texture");
    // The upload (three reads image.data, then calls onUpdate) still has the full copy.
    assert.equal(t.image.data.length, page * n);
    assert.deepEqual(Array.from(t.image.data), Array.from(want), "the upload receives every layer's bytes");
    t.onUpdate(t);
    assert.equal(t.image.data, null, "data goes after the upload, as before");
  });
}

// #7885 m3: a strip that carries its contiguous decode (packPix, assets.js / the strip worker) becomes the array's
// data as is: no 17-page allocation, no readback copy. Absent layers still read neutral RGBA; the upload gets the
// same bytes the copy path built.
for (const async of [true, false]) {
  test(`createTextureArray (${async ? "async" : "sync"} lane): a packPix strip is the texture's data, not a copy`, () => {
    const size = 4, n = 3, page = size * size * 4;
    const { fn, copies } = textureArrayFactory(async);
    const s = strip(size, n);
    delete s.out[1];                                   // MAT layer 1 absent from the pack
    s.out.packPix = s.pix;
    const want = Uint8Array.from(s.pix);
    for (let i = page; i < 2 * page; i++) want[i] = (i & 3) === 3 ? 255 : 128;
    const t = fn(size, s.out, n);
    assert.ok(t, "a texture");
    assert.equal(copies(), 0, "no readback or copy ran");
    assert.equal(t.pending, undefined, "nothing to wait for");
    assert.equal(t.needsUpdate, true, "uploadable at once");
    assert.equal(t.image.data.buffer, s.pix.buffer, "the decode's own buffer");
    assert.deepEqual(Array.from(t.image.data), Array.from(want), "present layers kept, the absent layer neutral");
    t.onUpdate(t);
    assert.equal(t.image.data, null, "data goes after the upload, as before");
  });
}
test("createTextureArray: a packPix whose views do not sit page for page takes the copy path", () => {
  const size = 4, n = 3;
  const { fn, copies } = textureArrayFactory(false);
  const s = strip(size, n);
  s.out.packPix = s.pix;
  s.out[2] = Uint8Array.from(s.out[2]);               // a layer from another buffer
  const t = fn(size, s.out, n);
  assert.equal(copies(), 1, "readbackTextureLayers copied");
  assert.notEqual(t.image.data.buffer, s.pix.buffer);
});

// ── C2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test("the decal cache keeps a photo-mode set of 30 texture|glow keys without evicting one", () => {
  for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/three/tsl-chunks.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
    if (!(f.endsWith("tsl-lit.js") && globalThis.TLXShaders?.lit)) vm.runInThisContext(read(f), { filename: absSrc(f) });
  if (!globalThis.TLXShaders.fx) vm.runInThisContext(read("js/render/three/tsl-fx.js"), { filename: absSrc("js/render/three/tsl-fx.js") });
  const chunks = globalThis.TLXShaders.chunks(THREE, TSL);
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks, shadow: null, ssrTag: false, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16 });
  const fx = globalThis.TLXShaders.fx(THREE, TSL, { chunks, sharedUniforms: true, lit });
  // 22 car atlases at glow 0 and 0.35 would be 44; a day race is 23-24 keys, photo mode adds a handful.
  const keys = Array.from({ length: 30 }, (_, i) => [new THREE.DataTexture(new Uint8Array(4), 1, 1), i % 2 ? 0.35 : 0]);
  // One decal per frame: last frame's materials are evictable again (tsl-fx updateFrame), as across race frames.
  const frame = { sunDir: [0, 1, 0], sunColor: [1, 1, 1], ambientSky: [0.3, 0.3, 0.3], ambientGround: [0.2, 0.2, 0.2] };
  const first = keys.map(([t, g]) => { fx.updateFrame(frame); return fx.decalMaterialFor(t, g); });
  assert.equal(new Set(first).size, 30, "a material per key");
  const again = keys.map(([t, g]) => { fx.updateFrame(frame); return fx.decalMaterialFor(t, g); });
  assert.deepEqual(again.map((m, i) => m === first[i]), first.map(() => true), "every key is still cached: none evicted and re-minted");
});

// #11344 R1: with every cached entry drawn this frame, the eviction used to find no victim and grow past the cap.
test("70 distinct decal keys in one frame leave the decal cache at or under DECAL_CACHE_CAP", () => {
  const CAP = Number(/const DECAL_CACHE_CAP = (\d+);/.exec(read("js/render/three/tsl-fx.js"))[1]);
  assert.equal(CAP, 64);
  const chunks = globalThis.TLXShaders.chunks(THREE, TSL);
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks, shadow: null, ssrTag: false, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16 });
  const fx = globalThis.TLXShaders.fx(THREE, TSL, { chunks, sharedUniforms: true, lit });
  const frame = { sunDir: [0, 1, 0], sunColor: [1, 1, 1], ambientSky: [0.3, 0.3, 0.3], ambientGround: [0.2, 0.2, 0.2] };
  const texs = Array.from({ length: 70 }, () => new THREE.DataTexture(new Uint8Array(4), 1, 1));
  fx.updateFrame(frame);
  const mats = texs.map((t) => fx.decalMaterialFor(t, 0));
  assert.ok(mats.every(Boolean), "every key still gets a material this frame");
  // A victim drawn this frame stays in the setSsrMrt registry until flushEvicted, so a later pass of the frame
  // still sets its mrtNode (tlx.js toggles SSR between passes).
  fx.setSsrMrt(true);
  assert.ok(mats[69].mrtNode, "the SSR MRT applies to live decals");
  assert.ok(mats.every((m) => m.mrtNode === mats[69].mrtNode), "and to every material drawn this frame, evicted or not");
  // releaseTexture drops each cached material bound to a texture and returns how many: their sum is the cache size.
  const size = texs.reduce((n, t) => n + fx.releaseTexture(t), 0);
  assert.ok(size <= CAP, `decal cache holds ${size} > cap ${CAP}`);
  assert.equal(size, CAP, "the cache stays full: one eviction per insert past the cap");
});

// ── #16428: the rivals' decal sheet ───────────────────────────────────────
// The real fx factory and three's real texture / geometry classes; the renderer records what it is asked to copy.
function decalSheet(layers = 4) {
  const chunks = globalThis.TLXShaders.chunks(THREE, TSL);
  const fx = globalThis.TLXShaders.fx(THREE, TSL, { chunks, sharedUniforms: true, lit: null });
  const copies = [], arrays = [];
  const renderer = {
    initTexture: (t) => { arrays.push(t); if (t.onUpdate) t.onUpdate(t); },
    copyTextureToTexture: (src, dst, _r, at) => copies.push({ src: src.image.id, flip: src.flipY, pre: src.premultiplyAlpha, layer: at.z, mips: dst.mipmapsAutoUpdate }),
  };
  return { sh: fx.decalSheet(renderer, layers), copies, arrays };
}
const atlas = (id, w = 256, h = 320) => ({ id, width: w, height: h, getContext() {} });
const quad = (x, n = 1) => {   // n quads, positions told apart by x
  const g = new THREE.BufferGeometry(), v = 4 * n;
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(v * 3).fill(x), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(v * 3).fill(1), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(v * 2), 2));
  const ix = []; for (let q = 0; q < n; q++) ix.push(4 * q, 4 * q + 1, 4 * q + 2, 4 * q, 4 * q + 2, 4 * q + 3);
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(ix), 1));
  return g;
};
const CAR = Float32Array.from([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1]);   // a reflected car at (5, 6, 7)

test("#16428: a field's atlases upload one layer each, mips once, and a livery change uploads one more", () => {
  const { sh, copies, arrays } = decalSheet(4);
  const layers = ["a", "b", "c"].map((id) => sh.take(atlas(id)).layer);
  assert.equal(new Set(layers).size, 3);
  assert.equal(arrays.length, 1, "one array texture");
  const g = sh.imesh.geometry;
  assert.deepEqual(Object.keys(g.attributes).sort(), ["normal", "position", "slot", "uv"], "the race-entry warm sees the attributes the race draws");
  assert.ok(g.index && g.drawRange.count === 0, "and nothing to draw yet");
  assert.equal(arrays[0].image.data, null, "no CPU copy of the pixels is kept");
  assert.ok(copies.every((c) => c.flip && c.pre && c.mips === false), "uploaded as createTexture does; no mips per copy");
  sh.begin();
  assert.deepEqual(copies.slice(3).map((c) => [c.src, c.layer, c.mips]), [["c", layers[2], true]], "the batch ends with one mip build");
  for (let f = 0; f < 50; f++) sh.begin();
  assert.equal(copies.length, 4, "race frames upload nothing");
  sh.drop(layers[1]);
  assert.equal(sh.take(atlas("b2")).layer, layers[1], "the freed layer is the one refilled");
  assert.equal(sh.stat.uploads, 4);
});

test("#16428: the sheet refuses an atlas it cannot hold, and takes a new size once empty", () => {
  const { sh, arrays } = decalSheet(2);
  const a = sh.take(atlas("a")).layer, b = sh.take(atlas("b")).layer;
  assert.ok(sh.full());
  assert.equal(sh.take(atlas("c")), null, "full");
  sh.drop(a);
  assert.equal(sh.take(atlas("big", 512, 640)), null, "another size beside live layers");
  sh.drop(b);
  assert.ok(sh.take(atlas("big", 512, 640)).layer >= 0);
  assert.equal(arrays.length, 2);
  assert.equal(sh.take({ width: 512, height: 640 }), null, "a bitmap keeps its own texture");
});

test("#16428: every rival lands in one geometry, placed by its slot", () => {
  const { sh } = decalSheet(4), geos = [quad(1, 2), quad(2), quad(3)];
  const layers = geos.map((_, i) => sh.take(atlas("t" + i)).layer);
  const mats = () => sh.imesh.material && sh.imesh.geometry;
  const draw = (ix) => { sh.begin(); for (const i of ix) assert.equal(sh.put(geos[i], CAR, layers[i], 0.35), true); return mats(); };
  let g = draw([0, 1, 2]);
  assert.equal(g.drawRange.count, 24, "2 + 1 + 1 quads in one draw range");
  assert.deepEqual(Array.from(g.attributes.slot.array.slice(0, 16)), [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]);
  assert.deepEqual(Array.from(g.index.array.slice(12, 18)), [8, 9, 10, 8, 10, 11], "indices are rebased");
  const kept = sh.imesh.geometry, rebuilds = sh.stat.rebuilds;
  g = draw([2, 0]);
  assert.equal(g, kept);
  assert.equal(sh.stat.rebuilds, rebuilds, "another subset in another order rewrites no geometry");
  sh.dropGeo(geos[1]); geos[1] = quad(9);
  g = draw([0, 1, 2]);
  const live = Array.from(g.index.array.slice(0, g.drawRange.count)).map((i) => g.attributes.position.array[i * 3]);
  assert.deepEqual([...new Set(live)].sort(), [1, 3, 9], "a freed mesh leaves the sheet, its replacement joins");
  assert.equal(draw([0, 0, 1]).drawRange.count, 24 + 12, "the same car twice in a pass is drawn twice");
});

// ── one winding for every plain decal ─────────────────────────────────────
test("#16428: a right-handed decal draws as its mirror image: same place, normal and facing, the player's winding", () => {
  const chunks = globalThis.TLXShaders.chunks(THREE, TSL);
  const fx = globalThis.TLXShaders.fx(THREE, TSL, { chunks, sharedUniforms: true, lit: null });
  const src = new THREE.BufferGeometry();
  src.setAttribute("position", new THREE.BufferAttribute(new Float32Array([1, 2, 3, 4, 2, 3, 4, 5, 3, 1, 5, 4]), 3));
  src.setAttribute("normal", new THREE.BufferAttribute(new Float32Array([0.6, 0, 0.8, 0.6, 0, 0.8, 0, 0, 1, 0, 0, 1]), 3));
  src.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  src.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
  src.__tlxScope = "circuit";
  const W = new THREE.Matrix4().makeRotationY(0.7).setPosition(5, 6, 7), M = W.clone().scale(new THREE.Vector3(-1, 1, 1));
  const freed = [], draw = (m) => ({ ...fx.decalFacing(src, m.elements || m, (g) => g, (g) => freed.push(g)) });
  assert.deepEqual(draw(M), { geo: src, sx: 1 }, "a car's own decal draws as it is");
  assert.deepEqual(draw(new Float32Array(16)), { geo: src, sx: 0 }, "primeRace's zero matrix");
  assert.ok(M.determinant() < 0);
  assert.ok(new THREE.Matrix4().fromArray(fx.DECAL_POINT).determinant() < 0, "which draws as a point of the cars' sign");
  // Each triangle in the world: corners by uv, its normals, and whether three calls the side it winds toward the front.
  const world = (g, m) => {
    const N = new THREE.Matrix3().getNormalMatrix(m), out = [], f = (v) => v.toArray().map((x) => +x.toFixed(5) + 0);
    for (let t = 0; t < g.index.count; t += 3) {
      const ids = [0, 1, 2].map((k) => g.index.array[t + k]);
      const p = ids.map((i) => new THREE.Vector3().fromBufferAttribute(g.attributes.position, i).applyMatrix4(m));
      const face = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).multiplyScalar(Math.sign(m.determinant()));
      const corners = ids.map((i, k) => JSON.stringify([g.attributes.uv.getX(i), g.attributes.uv.getY(i), f(p[k]),
        f(new THREE.Vector3().fromBufferAttribute(g.attributes.normal, i).applyMatrix3(N).normalize())])).sort();
      out.push({ corners, face: f(face) });
    }
    return out;
  };
  const { geo: twin, sx } = draw(W);
  assert.equal(sx, -1, "the matrix it draws with has the cars' sign");
  assert.deepEqual(world(twin, M), world(src, W));
  assert.deepEqual(Object.keys(twin.attributes), Object.keys(src.attributes), "one vertex layout, so one pipeline key");
  assert.ok(twin.index.array instanceof Uint16Array);
  assert.equal(twin.__tlxScope, "circuit", "counted where its source lives");
  assert.equal(draw(W).geo, twin, "made once");
  src.dispose(); src.dispose();
  assert.deepEqual(freed, [twin], "freed once, with its source");
});
