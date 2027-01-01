/* TLX WebGPU perf pass (2026-10-30, docs/notes/TLX-WEBGPU-PERF-2026-10-30.md). No browser, no GPU: the REAL vendored
 * three r186 (its WebGPU attribute utility, and WebGPURenderer over the no-op WebGL2 for the post chain) driving the REAL
 * tlx-chunked / tsl-lit / tsl-fx / tlx-post code. Each test counts the work a fix removes; a unit test of a backend is
 * not evidence it runs (the follow-up is gpu-census.yml on macos-latest: Chromium/Dawn on Metal, not WebKit).
 *   W1  mergeVisible's index on WebGPU: a Uint16 merge carries the vendor's narrow-index mark (PATCHES §20), so a changed
 *       visible set uploads ITS indices — unmarked, three swapped in a Uint32 copy and every later set re-sent the first
 *   W2  a widening view regrows the merge index O(log) times with headroom and releases each outgrown one
 *   W3  the sun/lamp passes cast a chunked record's visible chunks as ONE merged caster (tlx.js castShadowChunked)
 *       and the sun's own pass casts it cell by cell (#15631)
 *   W4  setSsrMrt with an unchanged state walks no material (tsl-lit, tsl-fx)
 *   W5  frame-varying uniforms nothing reads skip their write: hazeTime with no haze, godray time on a clear sky
 *   (round 3, three r187, docs/notes/TLX-WEBGPU-PERF-3-2026-10-30.md)
 *   W6  the draw warm compiles the canvas passes, both sides of the upscale switch: the live present builds none
 *   W7  the sky cache's bake pipeline is warmed by a draw keyed like cacheStep's (no depth), not only by a compile */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { vendorModule, bindImports } from "../helpers/vendor-class.mjs";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";




installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const VENDOR = "vendor/three-0.187.0/three.webgpu.min.js";
const THREE = await import(pathToFileURL(path.join(ROOT, VENDOR)).href);
const CORE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.core.min.js")).href);
const TSL = THREE.TSL;
for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js",
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js", "js/render/three/tsl-fx.js",
  "js/render/three/tsl-post.js", "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });

// The actual generated WebGPUAttributeUtils (and the module-level writeBufferAligned r187 calls) over a byte-model queue.
const vmod = vendorModule(read(VENDOR));
const { code: utilsCode, imports: utilsImports } = vmod.closure([vmod.classWith("createAttribute", "updateAttribute", "getVertexBufferLayout")]);
const uctx = { Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array,
  GPUBufferUsage: { INDEX: 16, VERTEX: 32, STORAGE: 128 }, ...bindImports(utilsImports, THREE, CORE) };
const AttributeUtils = vm.runInNewContext(`${utilsCode};${vmod.classWith("createAttribute", "updateAttribute", "getVertexBufferLayout").id.name}`, uctx, { filename: absSrc(VENDOR) });

test("the r187 uniform upload lab bridges eligible gaps with identical GPU bytes", () => {
  const bindingClass = vmod.classWith("updateBinding", "createBindGroupIndex");
  const vendor = vmod.closure([bindingClass]);
  const BindingUtils = vm.runInNewContext(`${vendor.code};${bindingClass.id.name}`,
    bindImports(vendor.imports, THREE, CORE), { filename: absSrc(VENDOR) });
  const utilPath = "js/render/three/tlx-util.js";
  const U = vm.runInNewContext(read(utilPath) + "\nTLXUtil;", { Float32Array }, { filename: absSrc(utilPath) });
  const mirror = Float32Array.from({ length: 24 }, (_, i) => (i + 1) * 1.25);
  const ranges = [{ start: 1, count: 2 }, { start: 3, count: 1 }, { start: 8, count: 3 }, { start: 16, count: 2 }];
  const binding = { isNodeUniformsGroup: true, buffer: mirror, _updateRanges: ranges,
    get updateRanges() { return this._updateRanges; } };
  let writes = [], fail = false;
  const initial = new Float32Array(mirror);
  for (const { start, count } of ranges) initial.fill(0, start, start + count);
  const data = { buffer: new Uint8Array(initial.buffer.slice(0)) };
  const backend = {
    isWebGPUBackend: true,
    get: () => data,
    device: { queue: { writeBuffer(buffer, offset, array, start, count) {
      if (fail) throw new Error("queue failure");
      const size = array.BYTES_PER_ELEMENT;
      const bytes = new Uint8Array(array.buffer, array.byteOffset + start * size, count * size);
      buffer.set(bytes, offset);
      writes.push([offset, bytes.length]);
    } } },
  };
  const utils = backend.bindingUtils = new BindingUtils(backend);
  const original = utils.updateBinding;
  assert.equal(U.installUboRangeMerge(backend, "188"), false);
  assert.equal(utils.updateBinding, original);
  utils.updateBinding(binding);
  assert.deepEqual(writes, [[4, 12], [32, 12], [64, 8]]);
  const baseline = data.buffer.slice();
  data.buffer.set(new Uint8Array(initial.buffer));
  writes = [];
  assert.equal(U.installUboRangeMerge(backend, THREE.REVISION), true);
  const patched = utils.updateBinding;
  assert.equal(U.installUboRangeMerge(backend, THREE.REVISION), true);
  assert.equal(utils.updateBinding, patched, "installation is idempotent");
  utils.updateBinding(binding);
  assert.deepEqual(writes, [[4, 40], [64, 8]]);
  assert.deepEqual(data.buffer, baseline);
  assert.equal(binding.updateRanges, ranges);

  writes = [];
  binding.isNodeUniformsGroup = false;
  utils.updateBinding(binding);
  assert.deepEqual(writes, [[4, 12], [32, 12], [64, 8]]);
  binding.isNodeUniformsGroup = true;
  const unsorted = [ranges[2], ranges[0]];
  binding._updateRanges = unsorted;
  writes = [];
  utils.updateBinding(binding);
  assert.deepEqual(writes, [[32, 12], [4, 8]]);
  assert.equal(binding.updateRanges, unsorted);

  fail = true;
  binding._updateRanges = ranges;
  assert.throws(() => utils.updateBinding(binding), /queue failure/);
  assert.equal(binding.updateRanges, ranges, "queue errors restore the original array");
});

function gpu() {
  const data = new WeakMap(), bufs = new Map();
  const backend = {
    get(a) { if (!data.has(a)) data.set(a, {}); return data.get(a); },
    getBufferAttribute: (a) => (a.isInterleavedBufferAttribute ? a.data : a),   // r187 WebGPUBackend
    device: {
      createBuffer(d) { const bytes = new Uint8Array(d.size); return { bytes, getMappedRange: () => bytes.buffer, unmap() {}, destroy() {} }; },
      queue: { writeBuffer(b, off, arr, start = 0, count = arr.length - start) {
        out.written += count * arr.BYTES_PER_ELEMENT;
        b.bytes.set(new Uint8Array(arr.buffer, arr.byteOffset + start * arr.BYTES_PER_ELEMENT, count * arr.BYTES_PER_ELEMENT), off);
      } },
    },
  };
  const utils = new AttributeUtils(backend);
  const out = {
    written: 0,   // bytes through queue.writeBuffer
    // What three's Attributes.update does for an INDEX attribute: create once, then upload on a version bump.
    sync(attr) {
      const d = backend.get(attr);
      if (d.buffer === undefined) { utils.createAttribute(attr, 16); d.v = attr.version; bufs.set(attr, d); return; }
      if (d.v < attr.version) { utils.updateAttribute(attr); d.v = attr.version; }
    },
    // The `n` indices from `at` the GPU buffer behind `attr` holds, decoded at the width it was created with.
    decode(attr, n, at = 0) { const d = backend.get(attr); return Array.from(new attr.array.constructor(d.buffer.bytes.buffer)).slice(at, at + n); },
  };
  return out;
}

function chunkedSys(over = {}, Frustum = {}) {
  const sandbox = { window: {}, localStorage: { getItem: () => null }, Frustum,
    Float32Array, Uint32Array, Uint16Array, Uint8Array, Int16Array, Int32Array, Array, Map, Math };
  vm.createContext(sandbox);
  seedLog(sandbox);
  seedTlxUtil(sandbox, sandbox.localStorage);
  vm.runInContext(read("js/render/shared/chunk-bins.js").replace(/^const\b/gm, "var"), sandbox, { filename: absSrc("js/render/shared/chunk-bins.js") });
  vm.runInContext(read("js/render/three/tlx-chunked.js"), sandbox, { filename: absSrc("js/render/three/tlx-chunked.js") });
  return sandbox.window.TLXShaders.chunked(THREE, { isWebGPU: () => true, releaseGeometry() {}, ...over });
}
// A chunked record as tlx-chunked builds one: shared attributes, one marked Uint16 index per chunk (packIndex).
function record(nChunks, triPer = 1) {
  const pos = new THREE.BufferAttribute(new Float32Array(nChunks * triPer * 9), 3);
  const chunks = [];
  for (let c = 0; c < nChunks; c++) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", pos);
    const idx = new Uint16Array(triPer * 3);
    for (let k = 0; k < idx.length; k++) idx[k] = c * triPer * 3 + k;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.index.__apexUint16Index = true;
    chunks.push({ geo: g, min: [c, 0, 0], max: [c + 1, 1, 1], wrap: { __tlx: true, geo: g } });
  }
  return { __tlx: true, chunked: true, chunks };
}
const merge = (sys, mesh, ids, slot = 0) => {
  for (let i = 0; i < ids.length; i++) sys.visList[i] = mesh.chunks[ids[i]];
  return sys.mergeVisible(mesh, ids.length, slot);
};
const want = (mesh, ids) => ids.flatMap((c) => Array.from(mesh.chunks[c].geo.index.array));

test("W1: a changed visible set reaches the GPU index buffer on WebGPU (the merge index stays the array it writes)", () => {
  const sys = chunkedSys(), mesh = record(8), q = gpu();
  const g = merge(sys, mesh, [0, 1, 2, 3]);
  const attr = g.index;
  assert.equal(attr.__apexUint16Index, true, "the vendor's narrow-index opt-in, like every chunk index");
  q.sync(attr);
  assert.equal(attr.array.constructor, Uint16Array, "three kept the Uint16 array (unmarked it was swapped for a Uint32 copy)");
  assert.deepEqual(q.decode(attr, 12, g.drawRange.start), want(mesh, [0, 1, 2, 3]));
  for (const ids of [[4, 5, 6, 7], [7, 0, 3], [2, 6]]) {
    assert.equal(merge(sys, mesh, ids), g, "same slot geometry");
    assert.equal(g.index, attr, "no regrowth: the set shrank or held");
    q.sync(attr);
    assert.deepEqual(q.decode(attr, ids.length * 3, g.drawRange.start), want(mesh, ids), `GPU holds set ${ids}, not the first set`);
    assert.equal(g.drawRange.count, ids.length * 3);
  }
});

// GPU hunt 3 (#4272 item 3): the set sliding one chunk along the arc, through the vendor's Uint16 writeBuffer path.
test("W1: a one-chunk slide of the visible set writes that chunk's bytes, not the set after the first change", () => {
  const sys = chunkedSys(), mesh = record(40, 100), q = gpu();
  const span = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
  const g = merge(sys, mesh, span(5, 25));
  q.sync(g.index);
  for (const [a, b, bytes] of [[6, 26, 600], [5, 25, 0], [4, 24, 600]]) {
    const w0 = q.written;
    merge(sys, mesh, span(a, b)); q.sync(g.index);
    assert.equal(q.written - w0, bytes, `chunks ${a}..${b - 1}: ${bytes} B (the first-change rule: 12000 B)`);
    assert.deepEqual(q.decode(g.index, 6000, g.drawRange.start), want(mesh, span(a, b)));
  }
});

test("W2: a widening view regrows the merge index O(log) times and releases each outgrown buffer", () => {
  const released = [], sys = chunkedSys({ releaseAttribute: (a) => released.push(a) }), mesh = record(64);
  const seen = new Set();
  let g = null;
  for (let n = 2; n <= 64; n++) { g = merge(sys, mesh, Array.from({ length: n }, (_, i) => i)); seen.add(g.index); }
  // Before: an exact-fit array per new high, 63 index buffers for this sweep. 1.5x headroom: 2,3,5,8,12,18,27,41,62,64.
  assert.ok(seen.size <= 10, `index attributes created: ${seen.size}`);
  assert.equal(released.length, seen.size - 1, "every outgrown index released, the live one kept");
  assert.ok(released.every((a) => a !== g.index), "the live index is never released");
  assert.equal(g.index.array.length, 64 * 3, "capped at the record's whole index count");
});

function shadowChunkCaster(shadowSys, chunkedSys, merge, csmIndexSlot = false) {
  const TLX = read("js/render/three/tlx.js");
  const at = TLX.indexOf("castShadowChunked(mesh, model, reach) {");
  const body = TLX.slice(at, TLX.indexOf("shadowEnd()", at));
  return new Function("shadowSys", "chunkedSys", "_chunkMerge", "_shMergeWrap", "_csmIndexSlot",
    `return { ${body.trim().replace(/,\s*$/, "")} }.castShadowChunked;`)(shadowSys, chunkedSys, merge, { __tlx: true, geo: null }, csmIndexSlot);
}

// #16331 P1 — same lift pattern as shadowChunkCaster: the gfx forwarders must stay wired to shadowSys.
function shadowCarCaster(shadowSys) {
  const TLX = read("js/render/three/tlx.js");
  const at = TLX.indexOf("castShadow(mesh, model) {");
  assert.ok(at > 0, "castShadow(mesh, model) forwarder is where the test expects it");
  const body = TLX.slice(at, TLX.indexOf("// reach =", at)).trim().replace(/,\s*$/, "");
  return new Function("shadowSys", `return { ${body} };`)(shadowSys);
}

test("W3: castShadowChunked casts the visible chunks as one merged caster, with the per-chunk path as fallback", () => {
  // Lift the method over stubs: the real chunk system, a counting shadow system.
  const sys = chunkedSys(), mesh = record(10);
  const casts = [];
  const shadowSys = { S: { depthPassOn: true, lightVP: new Float32Array(16) },
    castShadow: (w, m) => casts.push(w.geo), castShadowChunked() { throw new Error("not the chunked fallback"); } };
  const chunked = { ...sys, cull: (m, vp, reach, r) => { for (let i = 0; i < m.chunks.length; i++) sys.visList[i] = m.chunks[i]; return m.chunks.length; } };
  shadowChunkCaster(shadowSys, chunked, true)(mesh, null, null);
  assert.equal(casts.length, 1, "10 visible chunks -> ONE caster (one pool slot, RenderObject and bind group)");
  assert.equal(casts[0].drawRange.count, 30, "drawing every visible chunk's triangles");
  assert.equal(casts[0], mesh._tlxMv[2].geo, "merge slot 2, beside the main (0) and mirror (1) slots");
  casts.length = 0;
  shadowChunkCaster(shadowSys, chunked, false)(mesh, null, null);
  assert.equal(casts.length, 10, "apex26.tlxChunkMerge=0: a caster per chunk, as before");
});

test("#16331 P1: the default gfx castShadow forwards each car mesh and model into the shadow map pass", () => {
  const got = [];
  const shadowSys = { castShadow(mesh, model) { got.push({ mesh, model }); }, primeCarCasters: () => 1 };
  const { castShadow, primeCast } = shadowCarCaster(shadowSys);
  const mesh = { draw: "car-mesh" }, model = { matrix: "car-model" };
  castShadow(mesh, model);
  assert.equal(got.length, 1);
  assert.equal(got[0].mesh, mesh);
  assert.equal(got[0].model, model);
  assert.equal(primeCast([mesh]), 1);
});

test("W3: the sun pass casts monza's 72 m cells, never dropping a triangle with a corner in the light box (#15631)", () => {
  const { buildContext } = createRequire(import.meta.url)(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
  const T = buildContext().Tracks, track = T.build(T.LIST.find((d) => d.id === "monza"));
  const Frustum = vm.runInNewContext(read("js/render/shared/frustum.js") + "\nFrustum", {}, { filename: absSrc("js/render/shared/frustum.js") });
  const M4 = vm.runInContext("M4", withM4({}));
  const sys = chunkedSys({}, Frustum), { pos, idx } = track.meshes.props.__cap, nv = pos.length / 3;
  const mesh = sys.build({ pos, idx, nrm: new Float32Array(nv * 3), col: new Float32Array(nv * 3), mat: new Float32Array(nv), _keepPositions: true }, 72);
  const casts = [], S = { depthPassOn: true, lightVP: null, castCullVP: null };
  const cast = shadowChunkCaster({ S, castShadow: (w) => casts.push(w.geo) }, sys, true);
  const indices = (g) => g.index.array.subarray(g.drawRange.start, g.drawRange.start + g.drawRange.count);
  const planes = Array.from({ length: 6 }, () => new Float32Array(4));
  const sd = [0.4, 0.6, 0.3].map((v) => v / Math.hypot(0.4, 0.6, 0.3));
  let cells = 0, blocks = 0;
  for (const at of [0, 0.3, 0.6]) {
    // shadow-pass.js's default sun box: 160 m wide, looking down the sun at a point on the lap.
    const i = Math.floor(at * track.n), ctr = [track.px[i], track.py[i], track.pz[i]];
    const V = new Float32Array(16), P = new Float32Array(16), VP = new Float32Array(16);
    M4.lookAtTo(V, ctr.map((c, k) => c + sd[k] * 150), ctr, [0, 1, 0]);
    M4.orthoTo(P, -80, 80, -80, 80, 1, 320); M4.mulTo(VP, P, V);
    S.lightVP = VP; S.castCullVP = null; casts.length = 0;
    cast(mesh, null, null);
    assert.equal(casts.length, 1, "one merged caster");
    const got = indices(casts[0]);
    Frustum.extractPlanes(VP, planes);
    const inBox = (c) => Frustum.aabbInFrustum(planes, c.min, c.max);
    const count = (list) => list.filter(inBox).reduce((n, c) => n + c.count, 0);
    assert.equal(got.length, count(sys.fineCells(mesh).chunks), "exactly the cells that touch the light box");
    cells += got.length; blocks += count(mesh.chunks);
    const have = new Set();
    for (let k = 0; k < got.length; k += 3) have.add(`${got[k]},${got[k + 1]},${got[k + 2]}`);
    const inside = (v) => [0, 1, 2].every((r) =>
      Math.abs(VP[r] * pos[v * 3] + VP[4 + r] * pos[v * 3 + 1] + VP[8 + r] * pos[v * 3 + 2] + VP[12 + r]) < 0.9999);
    let need = 0, lost = 0;
    for (let k = 0; k < idx.length; k += 3) {
      if (!inside(idx[k]) && !inside(idx[k + 1]) && !inside(idx[k + 2])) continue;
      need++;
      if (!have.has(`${idx[k]},${idx[k + 1]},${idx[k + 2]}`)) lost++;
    }
    assert.ok(need > 100, `the box at ${at} holds casters (${need})`);
    assert.equal(lost, 0, "every triangle with a corner in the light box is cast");
    // A lamp or cascade pass (castCullVP up) keeps the blocks, in its own slot: the sun's resident window survives it.
    S.castCullVP = VP; casts.length = 0;
    const sunGeo = sys.fineCells(mesh)._tlxMv[2].geo;
    cast(mesh, null, null);
    assert.equal(casts.reduce((n, g) => n + (g.drawRange.count === Infinity ? g.index.count : g.drawRange.count), 0), count(mesh.chunks));
    assert.ok(casts.every((g) => g !== sunGeo), "not the sun's merge geometry");
  }
  assert.ok(cells < 0.75 * blocks, `cells cast ${cells} indices, blocks ${blocks}`);
  S.castCullVP = null; S.lightVP = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1e6, 0, 0, 1); casts.length = 0;
  cast(mesh, null, null);
  assert.equal(casts.length, 0, "no cell in the box: nothing is cast");
});

test("the CSM lab isolates the first static cascade's index uploads and releases its slot on free", () => {
  const SHADOW = read("js/render/three/tlx-shadow.js");
  const at = SHADOW.indexOf("get firstStaticCascade()");
  const getter = SHADOW.slice(at, SHADOW.indexOf("shadowEnd:", at)).trim();
  const csmRT = [{}, {}], csmStaticRT = [{}], sun = {}, lamp = {};
  const shadowSys = new Function("csmRT", "csmStaticRT", `
    let target, _csmCarsOpen;
    const S = { depthPassOn: true, lightVP: new Float32Array(16) };
    return { S, ${getter} setPass(rt, cars) { target = rt; _csmCarsOpen = cars; } };
  `)(csmRT, csmStaticRT);
  const span = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
  for (const lab of [false, true]) {
    const released = [], sys = chunkedSys({ releaseAttribute: a => released.push(a) });
    const mesh = record(48, 100), q = gpu();
    let vis, g;
    const chunked = { ...sys, cull() { vis.forEach((id, i) => { sys.visList[i] = mesh.chunks[id]; }); return vis.length; } };
    shadowSys.castShadow = w => { g = w.geo; q.sync(g.index); };
    const cast = shadowChunkCaster(shadowSys, chunked, true, lab);
    function draw(target, ids, slot, cars = false) {
      shadowSys.setPass(target, cars);
      vis = ids;
      const w0 = q.written;
      cast(mesh, null, null);
      assert.equal(g, mesh._tlxMv[slot].geo);
      assert.deepEqual(q.decode(g.index, ids.length * 300, g.drawRange.start), want(mesh, ids));
      return q.written - w0;
    }
    const slot = lab ? 3 : 2, first = span(4, 24), other = span(25, 44);
    draw(csmRT[0], first, slot);
    draw(sun, other, 2);
    const rewrite = draw(csmStaticRT[0], first, slot);
    assert.equal(rewrite, lab ? 0 : 12000, "a repeated cascade set survives the unrelated sun draw with the lab");
    draw(csmRT[0], other, 2, true);
    draw(csmRT[1], other, 2);
    draw(lamp, other, 2);
    const slotGeo = mesh._tlxMv[slot].geo, old = slotGeo.index;
    draw(csmStaticRT[0], span(0, 44), slot);
    assert.equal(mesh._tlxMv[slot].geo, slotGeo);
    assert.ok(released.includes(old), "growing the slot releases the old index attribute");
    const freed = new Set();
    sys.free(mesh, freed);
    assert.ok(freed.has(slotGeo), "the track free releases the cascade geometry with every other slot");
  }
});

test("W4: setSsrMrt with an unchanged state walks no material", () => {
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), ssrTag: true, maxLights: 16 });
  const fx = globalThis.TLXShaders.fx(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), sharedUniforms: true, lit });
  const mats = [lit.makeMaterial({}), lit.makeMaterial({ chunked: true }), lit.makeMaterial({ alpha: 0.4 }), fx.shadowMat, ...fx.particleMats];
  let writes = 0;
  for (const m of mats) {
    let v = m.mrtNode;
    Object.defineProperty(m, "mrtNode", { configurable: true, get: () => v, set: (x) => { writes++; v = x; } });
  }
  lit.setSsrMrt(true); fx.setSsrMrt(true);
  const armed = writes;
  assert.ok(armed >= mats.length, "a state change writes every material");
  assert.ok(mats.every((m) => m.mrtNode), "all armed");
  for (let i = 0; i < 3; i++) { lit.setSsrMrt(true); fx.setSsrMrt(true); }
  assert.equal(writes, armed, "repeated ON: 0 writes (before: one walk per call)");
  lit.setSsrMrt(false); fx.setSsrMrt(false);
  assert.ok(mats.every((m) => m.mrtNode === null), "OFF still clears every material");
  const off = writes;
  lit.setSsrMrt(false); fx.setSsrMrt(false);
  assert.equal(writes, off, "repeated OFF: 0 writes");
  const born = lit.makeMaterial({ instanced: true });
  assert.equal(born.mrtNode ?? null, null, "a material minted while OFF is born single-target");
  lit.setSsrMrt(true);
  assert.ok(born.mrtNode, "and the next change arms it");
});

// The post chain on three r187 (forceWebGL over the no-op context), its uniform set captured from TLXShaders.post.
function withStore(ls, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true,
    value: { getItem: (k) => (k in ls ? ls[k] : null), setItem() {}, removeItem() {} } });
  try { return fn(); } finally { if (had) Object.defineProperty(globalThis, "localStorage", had); else delete globalThis.localStorage; }
}
async function postRig(t, { up = false } = {}) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  // As tlx.js sets it: the post chain tone-maps, so three draws the canvas directly (no frame-buffer target).
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
  const identity = new THREE.Matrix4().elements;
  const shadow = { sunTex: new THREE.DepthTexture(1, 1), S: { enabled: true, lightVP: identity, lampLightVP: identity, lampArmed: false, lampIdx: -1 } };
  const T = globalThis.TLXShaders, orig = T.post;
  let P = null;
  T.post = (...a) => (P = orig(...a));
  let post;
  try {
    post = withStore({ "apex26.tlxAoFold": "0" }, () => T.postChain(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: true,
      chunks: T.chunks(THREE, TSL), shadow, viz: null, ssrTag: false, softDest: () => null,
      wantSpatialUpscale: () => up, getPresentSize: () => [320, 180], sceneSamples: 0 }));
  } finally { T.post = orig; }
  post.resize(320, 180);
  t.after(() => { post.dispose(); renderer.dispose(); });
  const frame = { invProj: identity, proj: identity, invVP: identity, viewProj: identity,
    eye: [0, 0, 0], sunDir: [0, 1, 0], sunColor: [1, 1, 1], time: 0, cloud: 0 };
  return { P, frame, post, renderer, present: (opts) => post.present(opts, frame),
    setUpscale(v) { up = v; post.resize(320, 180); } };
}

test("neutral HDR grade skips all five vector writes and restores current knobs when re-enabled", async (t) => {
  const h = await postRig(t);
  const C = h.P.composite.U;
  assert.equal(C.sceneHdr.value, 1);
  let writes = 0;
  for (const name of ["tone0", "tone1", "lift", "gamma", "gain"]) {
    const v = C[name].value, set = v.set;
    v.set = function (...values) { writes++; return set.apply(this, values); };
  }
  const tune = { shadows: 0.2 };
  h.present({ tune });
  assert.equal(writes, 5);
  assert.equal(C.tone0.value.y, 0.2);
  tune.shadows = 0;
  h.present({ tune });
  assert.equal(C.hdrGradeOn.value, 0);
  assert.equal(writes, 5);
  tune.gainG = 1.2;
  h.present({ tune });
  assert.equal(writes, 10);
  assert.equal(C.hdrGradeOn.value, 1);
  assert.equal(C.tone0.value.y, 0);
  assert.equal(C.gain.value.y, 1.2);
});

test("W5: a clear sky and no exhaust haze leave the frame-varying time uniforms unwritten; both write once read", async (t) => {
  const h = await postRig(t);
  const opts = { ssao: 0, contact: 0, godray: 0.8, bloom: 0, reflect: 0, carReflect: 0, mist: 0 };
  h.frame.time = 1; h.present(opts);
  assert.equal(h.P.godray.U.str.value > 0, true, "the godray pass ran");
  const gr0 = h.P.godray.U.time.value, hz0 = h.P.composite.U.hazeTime.value;
  for (const time of [2, 3, 4]) { h.frame.time = time; h.present(opts); }
  assert.equal(h.P.godray.U.time.value, gr0, "cloud 0: gCloud never reads time, no per-frame range");
  assert.equal(h.P.composite.U.hazeTime.value, hz0, "no haze: the composite never reads hazeTime");
  h.frame.cloud = 0.5; h.frame.time = 5;
  h.present({ ...opts, haze: { u: 0.5, v: 0.5, str: 1 } });
  assert.equal(h.P.godray.U.time.value, 5, "clouds: the march reads the current time");
  assert.equal(h.P.composite.U.hazeTime.value, 5, "haze: the plume reads the current time");
});

test("#16331 P2: present exposure and grade strength reach the composite uniforms on the default renderer", async (t) => {
  const h = await postRig(t);
  const opts = { ssao: 0, contact: 0, godray: 0, bloom: 0.5, reflect: 0, carReflect: 0, mist: 0,
    threshold: 0.9, exposure: 1.3, grade: { str: 0.6 } };
  h.present(opts);
  assert.equal(h.P.composite.U.exposure.value, 1.3);
  assert.equal(h.P.composite.U.gradeStr.value, 0.6);
});

test("#16331 P3: a live bloom chain copies the bright-pass threshold from present opts", async (t) => {
  const h = await postRig(t);
  const opts = { ssao: 0, contact: 0, godray: 0, bloom: 0.5, reflect: 0, carReflect: 0, mist: 0,
    threshold: 0.9, exposure: 1.3, grade: { str: 0.6 } };
  h.present(opts);
  assert.ok(h.P.bright, "bloom>0 runs the bright pass in postRig");
  assert.equal(h.P.bright.U.threshold.value, 0.9);
});

// Every render pipeline three builds from here on, named by material: the backend call itself.
function pipelineBuilds(renderer) {
  const built = [], be = renderer.backend, orig = be.createRenderPipeline;
  be.createRenderPipeline = function (ro, ...rest) {
    built.push((ro.material.name || ro.material.type) + "#" + ro.material.id);
    return orig.call(this, ro, ...rest);
  };
  return built;
}
const settle = () => new Promise((r) => setTimeout(r, 300));   // compileAsync yields per object

test("W6: the draw warm compiles the canvas passes on both sides of the upscale switch; the live presents build none", async (t) => {
  // Census 41021224706 (Dawn/Metal): createShaderModule x2 mid-race from runPass, FXAA into the canvas. The draw warm
  // skipped every canvas pass (a draw there presents) and the WebGPU post warm() is off. Warm at scale < 1 (SGSR to the
  // canvas), then race across 1.0 (FXAA to the canvas). A canvas compile alone is not enough: QuadMesh.render() swaps
  // three's quad vertex node in for the draw only, so compileAsync(quad) built a different program (tlx-post setQuadMat).
  const h = await postRig(t, { up: true });
  const opts = { ssao: 0, contact: 0, godray: 0, bloom: 0, reflect: 0, carReflect: 0, mist: 0 };
  h.post.drawWarm(opts, h.frame);
  await h.post.warmSettled();       // the canvas compiles themselves, not a wall-clock wait (flaked under load)
  const built = pipelineBuilds(h.renderer);
  h.present(opts);                  // SGSR -> canvas
  h.setUpscale(false);
  h.present(opts);                  // FXAA -> canvas
  await settle();
  assert.deepEqual(built, [], "no pipeline is built by a live present after the draw warm");
});

test("W7: the depthless sky draw alone warms the live WebGPU key and preserves bake state", async (t) => {
  // r187 compileAsync keys the render context's depth from renderer.depth; render() from the target's depthBuffer,
  // and the cache targets have none. Census 41021224706 built the bake's pipeline mid-race from cacheStep.
  vm.runInThisContext(read("js/render/three/tsl-sky.js"), { filename: absSrc("js/render/three/tsl-sky.js") });
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const gpu = new THREE.WebGPUBackend({ canvas: fg.canvas });
  gpu.renderer = renderer;
  gpu.attributeUtils.getVertexBufferLayoutCacheKey = () => "same bake layout";
  const previousTarget = new THREE.RenderTarget(8, 8), previousMRT = TSL.mrt({ output: TSL.vec4(0) });
  t.after(() => previousTarget.dispose());
  renderer.setRenderTarget(previousTarget);
  renderer.setMRT(previousMRT);
  let stage, keys;
  const builds = pipelineBuilds(renderer);
  const getForRender = renderer._pipelines.getForRender;
  renderer._pipelines.getForRender = function (ro, ...rest) {
    if (ro.material.customProgramCacheKey() === "tlx-sky-cache") {
      for (const tex of ro.context.textures) gpu.get(tex).format = "rgba16float";
      assert.equal(renderer.getMRT(), null);
      assert.equal(renderer.getRenderTarget().depthBuffer, false);
      keys[stage] = gpu.getRenderCacheKey(ro);
    }
    return getForRender.call(this, ro, ...rest);
  };
  const T = globalThis.TLXShaders;
  for (const compile of [true, false]) {
    const sky = T.sky(THREE, TSL, { chunks: T.chunks(THREE, TSL), cache: true, cacheSize: 64 });
    t.after(() => sky.dispose());
    keys = {};
    if (compile) { stage = "compile"; await sky.cacheWarm(renderer); }
    const before = sky.cacheState(), autoClear = renderer.autoClear;
    stage = "draw";
    assert.equal(sky.cacheDrawWarm(renderer), 1);
    assert.deepEqual(sky.cacheState(), before, "zero-height draw advances no cache band");
    assert.equal(renderer.getRenderTarget(), previousTarget);
    assert.equal(renderer.getMRT(), previousMRT);
    assert.equal(renderer.autoClear, autoClear);
    builds.length = 0;
    stage = "live";
    sky.uniforms.cloud.value = 0.5;
    sky.cacheStep(renderer);
    assert.ok(keys.live && keys.draw === keys.live, "the draw and live WebGPU cache keys match");
    if (compile) assert.notEqual(keys.compile, keys.live, "compileAsync uses the extra depth key");
    assert.deepEqual(builds, [], "the first live bake creates no pipeline in the fixture");
  }
});


test("W8: the production draw warm awaits the queued canvas compiles before it settles and opens the live present", () => {
  // drawWarm only QUEUES the SGSR/FXAA canvas compiles (serialised); _gpuSettled waits on submitted GPU work, not on them.
  const src = read("js/render/three/tlx.js");
  const i = src.indexOf("_warmStages.drawn = drawWarmStage(usePost, useTag, opts, _warmStages.mirror !== null,");
  assert.ok(i > 0, "the entry draw warm call is where the test expects it");
  const after = src.slice(i, src.indexOf("_gpuSettled(5000)", i));
  assert.match(after, /await post\.warmSettled\(\)/, "warmSettled is awaited between drawWarmStage and _gpuSettled");
});

/* #16429 m1 — finishing-pass target pixels on the fake-GPU TLX post rig (852×393 CSS, 3× DPR fixed targets).
 * Counts every quad render during post.present(): width×height per pass and the summed shaded pixels. */
const PHONE_W = 852, PHONE_H = 393, PHONE_PW = PHONE_W * 3, PHONE_PH = PHONE_H * 3;
const MAST_LIGHT = [0, 8, 3, 0, 0, 0, 20, 0, -1, 0, 1, 0, 0, 1, 0];
const OFF = { ssao: 0, contact: 0, godray: 0, bloom: 0, reflect: 0, carReflect: 0, mist: 0, flareMul: 0, lampVol: 0 };
const TIER_PRESENT = {
  LOW: { ...OFF, bloom: 0.55, bloomLevels: 2, grLite: true },
  MEDIUM: { ...OFF, ssao: 0.95, godray: 0.8, lampVol: 0.4, mist: 0.4, bloom: 0.55, bloomLevels: 3, grLite: true, reflect: 0.08 },
  HIGH: { ...OFF, ssao: 0.95, godray: 0.8, lampVol: 0.4, mist: 0.4, bloom: 0.55, bloomLevels: 0, grLite: false, reflect: 0.15, ssrQuality: 1 },
};

/** @param {{w:number,h:number}[]} rows */
function finishHist(rows) {
  const m = new Map();
  for (const { w, h } of rows) {
    const k = `${w}x${h}`;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => {
    const [w, h] = k.split("x").map(Number);
    return { w, h, n };
  });
}

function assertFinishCell(got, expect) {
  assert.equal(got.total, expect.total, "total shaded target pixels");
  assert.equal(got.n, expect.n, "pass count");
  assert.deepEqual(got.hist, expect.hist, "per-target-size pass histogram");
}

async function measureFinishingPasses(t, tier, scene) {
  const fg = makeFakeGL(PHONE_PW, PHONE_PH);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  renderer.backend.isWebGPUBackend = true;
  const rows = [];
  const render = renderer.render.bind(renderer);
  renderer.render = (...args) => {
    const rt = renderer.getRenderTarget();
    const w = rt ? rt.width : renderer.domElement.width;
    const h = rt ? rt.height : renderer.domElement.height;
    rows.push({ w, h });
    return render(...args);
  };
  const identity = new THREE.Matrix4().elements;
  const shadow = { sunTex: new THREE.DepthTexture(1, 1), S: { enabled: true, lightVP: identity, lampLightVP: identity, lampArmed: false, lampIdx: -1 } };
  const post = withStore({ "apex26.tlxAoFold": "0", "apex26.tlxFixedTargets": "1" }, () => globalThis.TLXShaders.postChain(THREE, TSL, {
    renderer, isWebGPU: () => true, isMobile: true,
    chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow, viz: null, ssrTag: true, softDest: () => null,
    wantSpatialUpscale: () => false, getPresentSize: () => [PHONE_W, PHONE_H], sceneSamples: 0, userSpatialUpscale: () => false,
  }));
  post.resize(PHONE_W, PHONE_H, PHONE_PW, PHONE_PH);
  t.after(() => { post.dispose(); renderer.dispose(); });
  const frame = { invProj: identity, proj: identity, invVP: identity, viewProj: identity,
    eye: [0, 0, 0], sunDir: [0, 1, 0], sunColor: [1, 1, 1], time: 1, cloud: 0,
    lights: null, upVS: [0, 1, 0] };
  const opts = { ...TIER_PRESENT[tier] };
  if (scene === "night") {
    opts.godray = Math.max(opts.godray || 0, 0.8);
    opts.lampVol = Math.max(opts.lampVol || 0, 0.4);
    frame.lights = MAST_LIGHT;
    frame.sunColor = [0.08, 0.08, 0.12];
  }
  if (scene === "wet") {
    opts.reflect = Math.max(opts.reflect || 0, 0.45);
    opts.mist = Math.max(opts.mist || 0, 0.35);
    frame.cloud = 0.35;
  }
  post.present(opts, frame);
  const total = rows.reduce((n, r) => n + r.w * r.h, 0);
  return { total, n: rows.length, hist: finishHist(rows) };
}

const FINISH_PIXEL_TABLE = {
  LOW: {
    day: { total: 3536226, n: 5, hist: [{ w: 213, h: 98, n: 1 }, { w: 2556, h: 1179, n: 1 }, { w: 426, h: 196, n: 2 }, { w: 852, h: 393, n: 1 }] },
    night: { total: 3786714, n: 8, hist: [{ w: 213, h: 98, n: 1 }, { w: 2556, h: 1179, n: 1 }, { w: 426, h: 196, n: 5 }, { w: 852, h: 393, n: 1 }] },
    wet: { total: 3536226, n: 5, hist: [{ w: 213, h: 98, n: 1 }, { w: 2556, h: 1179, n: 1 }, { w: 426, h: 196, n: 2 }, { w: 852, h: 393, n: 1 }] },
  },
  MEDIUM: {
    day: { total: 4063270, n: 13, hist: [{ w: 106, h: 49, n: 1 }, { w: 213, h: 98, n: 2 }, { w: 2556, h: 1179, n: 1 }, { w: 426, h: 196, n: 8 }, { w: 852, h: 393, n: 1 }] },
    night: { total: 4063270, n: 13, hist: [{ w: 106, h: 49, n: 1 }, { w: 213, h: 98, n: 2 }, { w: 2556, h: 1179, n: 1 }, { w: 426, h: 196, n: 8 }, { w: 852, h: 393, n: 1 }] },
    wet: { total: 4063270, n: 13, hist: [{ w: 106, h: 49, n: 1 }, { w: 213, h: 98, n: 2 }, { w: 2556, h: 1179, n: 1 }, { w: 426, h: 196, n: 8 }, { w: 852, h: 393, n: 1 }] },
  },
  HIGH: {
    day: { total: 4238312, n: 19, hist: [{ w: 106, h: 49, n: 2 }, { w: 213, h: 98, n: 2 }, { w: 2556, h: 1179, n: 1 }, { w: 26, h: 12, n: 1 }, { w: 426, h: 196, n: 10 }, { w: 53, h: 24, n: 2 }, { w: 852, h: 393, n: 1 }] },
    night: { total: 4238312, n: 19, hist: [{ w: 106, h: 49, n: 2 }, { w: 213, h: 98, n: 2 }, { w: 2556, h: 1179, n: 1 }, { w: 26, h: 12, n: 1 }, { w: 426, h: 196, n: 10 }, { w: 53, h: 24, n: 2 }, { w: 852, h: 393, n: 1 }] },
    wet: { total: 4238312, n: 19, hist: [{ w: 106, h: 49, n: 2 }, { w: 213, h: 98, n: 2 }, { w: 2556, h: 1179, n: 1 }, { w: 26, h: 12, n: 1 }, { w: 426, h: 196, n: 10 }, { w: 53, h: 24, n: 2 }, { w: 852, h: 393, n: 1 }] },
  },
};

for (const tier of Object.keys(FINISH_PIXEL_TABLE)) {
  for (const scene of Object.keys(FINISH_PIXEL_TABLE[tier])) {
    test(`finishing passes target pixels: ${tier} ${scene} at 852x393 3x`, async (t) => {
      const got = await measureFinishingPasses(t, tier, scene);
      assertFinishCell(got, FINISH_PIXEL_TABLE[tier][scene]);
    });
  }
}

test("promoting one half-size godray-class pass to full size fails the pixel oracle", () => {
  const cell = FINISH_PIXEL_TABLE.HIGH.night;
  const half = cell.hist.find((h) => h.w === 213 && h.h === 98);
  assert.ok(half, "precondition: a half-res finishing target is pinned");
  const extra = half.w * half.h * (4 - 1);   // four times the pixels for one pass
  const bad = { ...cell, total: cell.total + extra };
  assert.throws(() => assertFinishCell(bad, cell), (e) => e instanceof assert.AssertionError && /total shaded target pixels/.test(e.message));
});
