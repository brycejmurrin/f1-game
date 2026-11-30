/* #7460 (from hunt #7459): three TLX entry-cost members, each pinned on the REAL code with no GPU.
 *   1  vendor patch 22: a plain Mesh drawing count > 1 instances keeps object.uuid in three's material cache key (the
 *      node-builder cache key) unless it sets __tlxSharedProgram. Two flagged meshes share ONE node build. Real
 *      vendored WebGPURenderer({ forceWebGL }) over the no-op WebGL2 context (tests/helpers/fake-webgl2.mjs).
 *   2  tlx.js createTextureArray lets the decoded strip go once every layer is copied into `data`, not at the first
 *      GPU upload. The real method body runs against stubs, and reachability is a WeakRef after a forced GC.
 *   3  tsl-fx.js decals keep the glow in `_tlxGlow`. three's key skips `_` names, so glow 0 (day) and glow 0.35
 *      (tails) share one node build. The real fx factory runs on the real bundle.
 * A unit test of a backend is not evidence that it runs: the device probe is renderer._nodes.nodeBuilderCache.size
 * after race entry and after a lap (#7459 N1). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import v8 from "node:v8";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const TLX = read("js/render/three/tlx.js");

installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
if (!globalThis.localStorage) globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
const TSL = THREE.TSL;

async function fakeRenderer(t) {
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  // Every render object that asks for a node-builder state, so its material cache key can be read back.
  const seen = [];
  const getForRender = renderer._nodes.getForRender;
  renderer._nodes.getForRender = function (ro, ...rest) { if (!seen.includes(ro)) seen.push(ro); return getForRender.call(this, ro, ...rest); };
  return { renderer, seen };
}
const scene0 = () => { const camera = new THREE.PerspectiveCamera(); camera.position.z = 3; return { scene: new THREE.Scene(), camera }; };

// ── member 1 ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Two plain Meshes as tlx.js _aiMesh builds them: count = 5, one material, each its own geometry with an equal
// attribute set (position, normal, iM0..3 over its own instance-rate buffer).
function aiMesh(mat, flag) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(5 * 16), 16, 1);
  for (let c = 0; c < 4; c++) geo.setAttribute("iM" + c, new THREE.InterleavedBufferAttribute(ib, 4, c * 4));
  const m = new THREE.Mesh(geo, mat);
  m.instanceMatrix = ib; m.count = 5; m.frustumCulled = false;
  if (flag) m.__tlxSharedProgram = true;
  return m;
}
for (const flag of [true, false]) {
  test(`patch 22: two count-5 plain Meshes ${flag ? "flagged share ONE" : "unflagged keep TWO"} node build(s)`, async (t) => {
    const { renderer, seen } = await fakeRenderer(t);
    const { scene, camera } = scene0();
    const mat = new THREE.MeshBasicNodeMaterial();
    const a = aiMesh(mat, flag), b = aiMesh(mat, flag);
    scene.add(a, b);
    await renderer.compileAsync(scene, camera);
    const ra = seen.find((ro) => ro.object === a), rb = seen.find((ro) => ro.object === b);
    assert.ok(ra && rb, "both meshes reached the node manager");
    if (flag) {
      assert.equal(ra.getMaterialCacheKey(), rb.getMaterialCacheKey(), "flagged: one material cache key");
      assert.equal(renderer._nodes.nodeBuilderCache.size, 1, "flagged: one node-builder state for both");
      assert.equal(ra.getNodeBuilderState(), rb.getNodeBuilderState(), "flagged: the same state object");
    } else {
      assert.notEqual(ra.getMaterialCacheKey(), rb.getMaterialCacheKey(), "unflagged: the uuid keeps the keys apart (upstream #29066)");
      assert.equal(renderer._nodes.nodeBuilderCache.size, 2, "unflagged: a build each, as upstream");
    }
  });
}

// The real _aiMesh and _coRun, cut from tlx.js and run against the real bundle (their closure state stubbed).
function cut(name) {
  const at = TLX.indexOf("function " + name + "(");
  assert.ok(at > 0, name + " moved");
  let depth = 0, i = TLX.indexOf("{", at);
  for (; i < TLX.length; i++) { if (TLX[i] === "{") depth++; else if (TLX[i] === "}" && --depth === 0) break; }
  return TLX.slice(at, i + 1);
}
function tlxInstancing(unlitMat) {
  const sandbox = { THREE, unlitMat, _coRuns: new Map(), CO_CAP: 8, CO_STRIDE: 19, _instUsage: THREE.StreamDrawUsage,
    _coReflect: new THREE.Matrix4().makeScale(-1, 1, 1), _instRegistry: [], _instAdd() {} };
  vm.createContext(sandbox);
  return vm.runInContext(cut("_aiMesh") + "\n" + cut("_coRun") + "\n({ _aiMesh, _coRun })", sandbox, { filename: absSrc("js/render/three/tlx.js") });
}

test("patch 22 in tlx.js: two _aiMesh batches (the prop batches and their _mirOf views) share one node build", async (t) => {
  const { renderer, seen } = await fakeRenderer(t);
  const { scene, camera } = scene0();
  const mat = new THREE.MeshBasicNodeMaterial();
  const { _aiMesh } = tlxInstancing(mat);
  const a = _aiMesh(new THREE.PlaneGeometry(1, 1), mat, 5), b = _aiMesh(new THREE.PlaneGeometry(1, 1), mat, 7);
  a.frustumCulled = b.frustumCulled = false;
  scene.add(a, b);
  await renderer.compileAsync(scene, camera);
  assert.equal(seen.filter((ro) => ro.object === a || ro.object === b).length, 2);
  assert.equal(renderer._nodes.nodeBuilderCache.size, 1, "one node build for both batches (was one each)");
});

test("patch 22 in tlx.js: _coWarm's count = 1 build is the key a live _coRun run uses", async (t) => {
  const { renderer, seen } = await fakeRenderer(t);
  const { scene, camera } = scene0();
  const mat = new THREE.MeshBasicNodeMaterial();
  const { _coRun } = tlxInstancing(mat);
  const warm = _coRun(new THREE.PlaneGeometry(1, 1), true).imesh, run = _coRun(new THREE.PlaneGeometry(1, 1), false).imesh;
  warm.count = 1; run.count = 6;   // _coWarm compiles a single instance; a run draws its visible count
  for (const m of [warm, run]) { m.visible = true; m.material = mat; scene.add(m); }
  await renderer.compileAsync(scene, camera);
  const rw = seen.find((ro) => ro.object === warm), rr = seen.find((ro) => ro.object === run);
  assert.equal(rw.getMaterialCacheKey(), rr.getMaterialCacheKey(), "the warm and the run share a key");
  assert.equal(renderer._nodes.nodeBuilderCache.size, 1, "the run reuses the warm's node build");
});

// ── member 2 ─────────────────────────────────────────────────────────────────────────────────────────────────────
// The real createTextureArray method, cut from tlx.js and compiled against stubs.
function textureArrayFactory(async) {
  const at = TLX.indexOf("createTextureArray(size, images, layers) {");
  assert.ok(at > 0, "createTextureArray moved");
  let depth = 0, i = TLX.indexOf("{", at);
  for (; i < TLX.length; i++) { if (TLX[i] === "{") depth++; else if (TLX[i] === "}" && --depth === 0) break; }
  const body = TLX.slice(at, i + 1);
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
      readLayerBytesAsync(size, images, n, data, onLayer) {
        const page = size * size * 4;
        for (let l = 0; l < n; l++) if (images[l]) { data.set(images[l].subarray(0, page), l * page); onLayer(l, data.subarray(l * page, (l + 1) * page)); }
        return new Promise((r) => resolvers.push(r));
      },
    },
    readbackTextureLayers(size, images, n, data) {
      const page = size * size * 4; let k = 0;
      for (let l = 0; l < n; l++) if (images[l]) { data.set(images[l].subarray(0, page), l * page); k++; }
      return k;
    },
    fill2dLayer() { return 0; },
    materialArrayAnisotropy: () => 1,
    TLXShaders: undefined,
  };
  vm.createContext(sandbox);
  const fn = vm.runInContext("({" + body + "}).createTextureArray", sandbox, { filename: absSrc("js/render/three/tlx.js") });
  return { fn, resolveAll: () => { for (const r of resolvers.splice(0)) r(); } };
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

// ── member 3 ─────────────────────────────────────────────────────────────────────────────────────────────────────
test("decal glow 0 and glow 0.35 share one material cache key and one node build; each draws its own glow", async (t) => {
  for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/three/tsl-chunks.js", "js/render/three/tsl-lit.js"])
    if (f.endsWith("tsl-lit.js") ? !globalThis.TLXShaders?.lit : true) vm.runInThisContext(read(f), { filename: absSrc(f) });
  if (!globalThis.TLXShaders.fx) vm.runInThisContext(read("js/render/three/tsl-fx.js"), { filename: absSrc("js/render/three/tsl-fx.js") });
  const { renderer, seen } = await fakeRenderer(t);
  const chunks = globalThis.TLXShaders.chunks(THREE, TSL);
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks, shadow: null, ssrTag: false, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16 });
  const fx = globalThis.TLXShaders.fx(THREE, TSL, { chunks, sharedUniforms: true, lit });
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); tex.needsUpdate = true;
  const day = fx.decalMaterialFor(tex, 0), tail = fx.decalMaterialFor(tex, 0.35);
  assert.notEqual(day, tail, "a material per glow");
  assert.deepEqual([day._tlxGlow, tail._tlxGlow], [0, 0.35], "each material keeps its own glow");
  assert.ok(!Object.keys(day).some((k) => /glow/i.test(k) && !k.startsWith("_")), "no glow property three's key would read");
  const { scene, camera } = scene0();
  const g = new THREE.PlaneGeometry(1, 1);
  const md = new THREE.Mesh(g, day), mt = new THREE.Mesh(g, tail);
  md.frustumCulled = mt.frustumCulled = false;
  scene.add(md, mt);
  await renderer.compileAsync(scene, camera);
  const rd = seen.find((ro) => ro.object === md), rt = seen.find((ro) => ro.object === mt);
  assert.equal(rd.getMaterialCacheKey(), rt.getMaterialCacheKey(), "one material cache key for glow 0 and glow 0.35");
  assert.equal(renderer._nodes.nodeBuilderCache.size, 1, "one node build (was two: the key reduced the glow to 0/1)");
  // The value the graph reads: the decal graph's material reference resolves each material's own glow at draw time.
  const refs = [];
  rd.getNodeBuilderState().updateNodes.forEach((n) => { if (n.isReferenceNode || n.property) refs.push(n); });
  const glowRef = refs.find((n) => n.property === "_tlxGlow");
  assert.ok(glowRef, "the graph reads _tlxGlow through a material reference");
  for (const [m, want] of [[day, 0], [tail, 0.35]]) {
    glowRef.updateReference({ material: m, object: null });
    glowRef.update({ material: m });
    assert.equal(glowRef.node.value, want, `the graph reads glow ${want}`);
  }
});
