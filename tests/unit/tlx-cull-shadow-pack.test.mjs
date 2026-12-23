/* tlx-cull-shadow-pack — TLX's sun-shadow instanced cull has its OWN pack (R3-RENDER-6).
 *
 * shadow-pass.js _castPropBatchesShadow culls every prop batch with the sun box
 * ({upload:false}) and hands the count to gfx.castShadowInstanced. TLX packed
 * that cull into batch.packMatrices — the CAMERA pack — so a mirror cull that
 * then HIT the cell-set cache (same cells as the last upload: no repack)
 * left the shadow pack in packMatrices, the entry module's drawWorldMeshes
 * recorder copied it into _mirMats, and the next frozen mirror frame
 * (instEvery 2) uploaded instances the mirror cannot see
 * (scratch/hunt3-render/tlx-mirpack.cjs). GLX/WGX were immune (_shadowPackFor).
 * The real cullInstances + castShadowInstanced (extracted from tlx.js), real
 * InstCells/Frustum, and the recorder extracted via gameSource(). No browser (~0.1 s).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fnSource } from "../helpers/fn-source.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
function span(src, from, endMark) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, "missing " + from);
  const b = src.indexOf(endMark, a);
  assert.ok(b > a, "missing end of " + from);
  return src.slice(a, b + endMark.length);
}

function load() {
  const tlx = read("js/render/three/tlx.js");
  const cull = span(tlx, "      function cullInstances(batch, planes, opts) {", "        return n;\n      }");
  const cast = span(tlx, "      function castShadowInstanced(batch, count) {", "\n      }");
  const game = gameSource().slice("// ==== js/game.js\n".length).split("\n// ==== ")[0];
  const rec = /if \(rec && n > 0 && b\.packMatrices\) \{[\s\S]*?b\._mirN = n;\n\s*\}/.exec(game);
  assert.ok(rec, "drawWorldMeshes' mirror recorder");
  const casts = [];
  const ctx = vm.createContext({ localStorage: { getItem: () => null }, Math, Float32Array, Float64Array, Int32Array, Array });
  vm.runInContext(read("js/render/shared/frustum.js").replace(/^const Frustum/m, "var Frustum"), ctx, { filename: absSrc("js/render/shared/frustum.js") });
  vm.runInContext(read("js/render/shared/inst-cells.js").replace(/^const InstCells/m, "var InstCells"), ctx, { filename: absSrc("js/render/shared/inst-cells.js") });
  vm.runInContext(read("js/render/shared/lod-select.js"), ctx, { filename: absSrc("js/render/shared/lod-select.js") });   // TLX's cell pick (#6547 step 7)
  Object.assign(ctx, { _mirActive: false, _lodView: { hPx: 0, tanHalf: 0 }, frameEye: null, frameCullDist: 0, frameCullFog: null });
  Object.assign(ctx, { _softAdapter: false, isWebGPU: () => false, _skipBatchesPin: false, _forceBatches: false,
    _forceHw: new Set(), _passBatch: b => b });
  ctx.TLXShaders = { aabbInFrustum: ctx.Frustum.aabbInFrustum };
  ctx._writeInstanceMatrices = (imesh, m, c, n) => { imesh.gpu = Array.from(m.subarray(0, n * 16)); };
  // tlx-shadow castInstanced's read, as shipped: packMatrices for a culled cast.
  ctx.shadowSys = { castInstanced: (b, count) => { const src = count !== undefined && b.packMatrices ? b.packMatrices : b.srcMatrices;
    casts.push(Array.from({ length: count === undefined ? b.instances : count }, (_, i) => src[i * 16 + 12])); } };
  vm.runInContext(["cellDroppedHead", "skipBatches", "cullPassInstances"].map(name => fnSource(tlx, "function " + name + "(")).join("\n")
    + "\n" + cull + "\n" + cast + "\nthis.cullInstances = cullInstances; this.cullPassInstances = cullPassInstances; this.castShadowInstanced = castShadowInstanced;"
    + "\nthis.record = function (rec, n, b) {" + rec[0] + "};", ctx, { filename: absSrc("js/render/three/tlx.js") });
  return { ctx, casts };
}

// 4 instances in two 72 m cells: cell 0 (x -40, -30), cell 1 (x 20, 30).
function batchOf(ctx) {
  const mats = new Float32Array(4 * 16);
  [-40, -30, 20, 30].forEach((x, i) => mats.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1], i * 16));
  return { instances: 4, srcMatrices: mats, srcColors: new Float32Array(12).fill(0.5), packMatrices: new Float32Array(mats.length),
    packColors: new Float32Array(12), imesh: {}, cells: ctx.Frustum.bucketInstances(mats, 4, new Float32Array([0.5, 0, 0, -0.5, 0, 0]), 72, 1) };
}
const P = (minX) => [[1, 0, 0, -minX], [-1, 0, 0, 200], [0, 1, 0, 100], [0, -1, 0, 100], [0, 0, 1, 100], [0, 0, -1, 100]].map((p) => new Float32Array(p));
const xsOf = (arr, n) => Array.from({ length: n }, (_, i) => arr[i * 16 + 12]);

test("software WebGPU with batches shed skips ignored camera and shadow packs and keeps the force paths", () => {
  const { ctx, casts } = load();
  Object.assign(ctx, { _softAdapter: true, isWebGPU: () => true });
  const b = batchOf(ctx);
  b.visible = 4;
  assert.equal(ctx.cullPassInstances(b, null, { upload: false }), 0);
  assert.equal(b.visible, 4, "the ignored shadow cull preserves the camera count");
  ctx.castShadowInstanced(b, 0);
  assert.equal(casts.length, 0);
  assert.equal(ctx.cullPassInstances(b, null), 0);
  assert.equal(b.visible, 0, "the game mirror recorder copies no ignored instances");
  assert.equal(b.imesh.gpu, undefined);
  assert.equal(b._cullPlanes, undefined);
  assert.equal(ctx.cullPassInstances(null, null), 0);

  const cases = [
    { _forceBatches: true },
    { _forceHw: new Set(["batches"]) },
    { isWebGPU: () => false },
    { _softAdapter: false, _skipBatchesPin: true },
  ];
  for (const flags of cases) {
    Object.assign(ctx, { _softAdapter: true, isWebGPU: () => true, _forceBatches: false, _forceHw: new Set() }, flags);
    const fresh = batchOf(ctx);
    assert.equal(ctx.cullPassInstances(fresh, P(0)), 2);
    assert.deepEqual(xsOf(fresh.imesh.gpu, 2), [20, 30]);
  }
});

test("a cache-hit mirror cull after a sun-shadow cull records the MIRROR's pack, not the shadow's", () => {
  const { ctx, casts } = load();
  const b = batchOf(ctx);
  ctx.cullInstances(b, P(0));                                         // main pass: cell 1 uploaded
  const ns = ctx.cullInstances(b, P(-100), { upload: false });        // sunPass rebuild: both cells
  ctx.castShadowInstanced(b, ns);
  assert.deepEqual(casts.pop(), [-40, -30, 20, 30], "the caster still gets the sun box's instances");
  const n = ctx.cullInstances(b, P(0.002));                           // mirror pass: same cell set -> key hit
  ctx.record(true, n, b);
  assert.deepEqual(xsOf(b._mirMats, b._mirN), b.imesh.gpu.filter((_, i) => i % 16 === 12), "recorded == what the mirror drew");
  assert.deepEqual(xsOf(b._mirMats, b._mirN), [20, 30]);
  assert.equal(b.visible, 2, "the camera count survives the shadow cull");
});

test("the shadow cast lends the shadow pack only for its own cull, and hands the camera pack back", () => {
  const { ctx, casts } = load();
  const b = batchOf(ctx);
  ctx.cullInstances(b, P(0));
  const cam = b.packMatrices;
  ctx.castShadowInstanced(b, ctx.cullInstances(b, P(-100), { upload: false }));
  assert.equal(b.packMatrices, cam, "packMatrices is the camera pack again after the cast");
  assert.deepEqual(xsOf(cam, 2), [20, 30], "and its contents were never overwritten");
  ctx.castShadowInstanced(b, 2);                                      // a count with no fresh shadow cull behind it
  assert.deepEqual(casts.pop(), [20, 30], "reads the camera pack, as before");
  ctx.castShadowInstanced(b);                                         // unculled cast: the source matrices
  assert.deepEqual(casts.pop(), [-40, -30, 20, 30]);
});

// Run every backend's real culler and the shared production predicates. Only
// uploads and renderer frame latches are stand-ins: selection/cache behavior is real.
function radialRig(backend, enabled) {
  let writes = 0;
  const ctx = vm.createContext({ Math, Float32Array, Float64Array, Int32Array, Array,
    localStorage: { getItem: () => enabled ? null : "0" },
    frameEye: [0, 0, 0], frameCullDist: 0, frameCullFog: [0, 0.018], _lodView: { hPx: 0, tanHalf: 0 },
    _mirActive: false, _mirEncoder: null, _mirEye: [700, 0, 0], _mirCull: 100, _mirFog: null,
    _mirFreeze: false, ctxGone: () => false, _passBatch: b => b, identInstanceBuf: null, _softAdapter: false,
    gl: { ARRAY_BUFFER: 1, bindBuffer() {}, bufferSubData() { writes++; } },
    device: { queue: { writeBuffer() { writes++; } } },
    _writeInstanceMatrices() { writes++; },
    _shadowPackFor: b => b._shadowPacked,
  });
  for (const file of ["js/render/shared/frustum.js", "js/render/shared/inst-cells.js", "js/render/shared/lod-select.js"])
    vm.runInContext(read(file).replace(/^const /gm, "var "), ctx);
  ctx.CHK = ctx.TLXShaders = ctx.Frustum;
  const path = backend === "tlx" ? "three/tlx" : backend === "glx" ? "glx/glx" : "webgpu/wgx";
  // TLX's cull calls its own dropped-head helper (#7385 S6), declared beside it.
  const own = backend === "tlx" ? fnSource(read("js/render/three/tlx.js"), "function cellDroppedHead(batch, ks, kN) {") + "\n" : "";
  vm.runInContext(own + fnSource(read("js/render/" + path + ".js"), "function cullInstances(batch, planes, opts) {")
    + "\nthis.cull = cullInstances;", ctx);
  const mats = new Float32Array(64);
  [10, 250, 700, 700].forEach((x, i) => mats[i * 16 + 12] = x);
  const cells = [10, 250, 700, 700].map((x, i) => ({ idx: [i], mn: [x - 1, 0, -1], mx: [x + 1, i === 3 ? 500 : 1, 1] }));
  const batch = { cells, instances: 4, visible: 4, srcMatrices: mats, srcColors: null,
    packMatrices: new Float32Array(64), packColors: null, _instPacked: new Float32Array(80),
    _shadowPacked: new Float32Array(80), imesh: {}, ibo: {}, instBuf: {} };
  return { ctx, batch, writes: () => writes };
}

const widePlanes = () => P(-1000).map(p => new Float32Array([p[0], p[1], p[2], 10000]));

for (const backend of ["tlx", "glx", "wgx"]) for (const enabled of [true, false]) {
  test(`${backend}: radial cull and scalar cache survive mutable frame inputs (cell cache ${enabled})`, () => {
    const { ctx, batch: b, writes } = radialRig(backend, enabled);
    const planes = widePlanes();
    assert.equal(ctx.cull(b, planes), 4);
    assert.equal(ctx.cull(b, planes), 4);
    assert.equal(writes(), 1, "identical planes and radial scalars reuse the physical pack");
    ctx.frameEye[2] = 1000;
    assert.equal(ctx.cull(b, planes), 4);
    assert.equal(writes(), 1, "an inactive radial budget adds no recull when eye moves");
    ctx.frameEye[2] = 0;
    ctx.frameCullFog[0] = 0.01;
    assert.equal(ctx.cull(b, planes), 3, "changed density with unchanged planes reselects; tall silhouette stays");
    assert.equal(writes(), 2);
    ctx.frameCullFog[1] = 0;
    assert.equal(ctx.cull(b, planes), 2, "changed height falloff drops only fully fogged tall cells");
    ctx.frameCullFog[1] = 0.018;
    assert.equal(ctx.cull(b, planes), 3);
    const before = writes();
    ctx.frameCullFog[0] = 0.009;
    assert.equal(ctx.cull(b, planes), 3);
    assert.equal(writes(), before + (enabled ? 0 : 1), "same cells still skip upload when enabled");
    ctx.frameCullFog[0] = 0;
    assert.equal(ctx.cull(b, planes), 4);
    ctx.frameCullDist = 200;
    assert.equal(ctx.cull(b, planes), 1, "radius-only change reselects unchanged planes");
    ctx.frameEye[0] = 700;
    assert.equal(ctx.cull(b, planes), 2, "mutating the same eye array changes selection");
    assert.equal((backend === "wgx" ? b._instPacked : b.packMatrices)[12], 700);
    const radial = Array.from(b._cullRadial), cameraVisible = b.visible;
    assert.equal(ctx.cull(b, planes, { upload: false }), 4, "camera radius and fog never cull shadow casters");
    assert.equal(b.visible, cameraVisible);
    assert.deepEqual(Array.from(b._cullRadial), radial, "shadow cull leaves camera cache scalars untouched");
  });
}

for (const backend of ["tlx", "wgx"]) test(`${backend}: held mirror uses its previous resident pack, including empty packs`, () => {
  const { ctx, batch: main, writes } = radialRig(backend, true);
  const { batch: mirror } = radialRig(backend, true);
  ctx._mirActive = true;
  ctx._mirCull = 0;
  ctx._mirEncoder = {};
  ctx._passBatch = ctx._mirrorView = () => mirror;
  if (backend === "tlx") {
    vm.runInContext(fnSource(read("js/render/three/tlx.js"), "function cullPassInstances(batch, planes, opts)") + "\nthis.cull = cullPassInstances;", ctx, { filename: absSrc("js/render/three/tlx.js") });
  }
  const empty = widePlanes(), all = widePlanes();
  empty[0][3] = -10000;
  const pass = (seq, freeze, planes) => {
    ctx._mirRenders = ctx._mirPassSeq = seq;
    ctx._mirFreeze = freeze;
    return ctx.cull(main, planes);
  };
  assert.equal(pass(1, false, empty), 0);
  let before = writes();
  assert.equal(pass(2, true, all), 0, "even a newly visible cell waits for the refresh");
  assert.equal(writes(), before);
  assert.equal(pass(3, false, all), 4);
  before = writes();
  assert.equal(pass(4, true, empty), 4);
  assert.equal(writes(), before);
  assert.equal(pass(6, true, empty), 0, "a batch skipped last pass must recull");
  mirror._cullPlanes = null; // updateInstances cleared the cull's ownership of these bytes
  assert.equal(pass(7, true, all), 4, "an overwritten pack must recull");
  assert.equal(main._cullPlanes, undefined, "the forward camera has its own pack");
});

test("TLX mirror instance cull uses the mirror eye and radius instead of the main camera", () => {
  const { ctx, batch: b } = radialRig("tlx", true);
  ctx.frameCullDist = 100;
  assert.equal(ctx.cull(b, widePlanes()), 1);
  ctx._mirActive = true;
  assert.equal(ctx.cull(b, widePlanes()), 2);
  assert.equal(b.packMatrices[12], 700);
});

for (const backend of ["tlx", "glx", "wgx"]) test(`${backend}: cell-key hit cannot mix old planes with a newer radial snapshot`, () => {
  const { ctx, batch: b, writes } = radialRig(backend, true);
  const all = widePlanes(), narrow = widePlanes(); narrow[1][3] = 100;
  ctx.frameCullDist = 200;
  assert.equal(ctx.cull(b, all), 1);
  ctx.frameEye[0] = 150;
  assert.equal(ctx.cull(b, narrow), 1);
  assert.equal(writes(), 1, "different planes and eye, identical cells: no upload");
  assert.equal(ctx.cull(b, all), 2, "old planes with newer eye is a different selection");
  assert.equal(writes(), 2);
});

// TLX lights the world from one lamp list per 72 m props cell, picked by the cell's box. The pit garages' rooms are
// their own mesh (#14456), and without them two okayama boxes shrank by up to 4 m and one lost a lamp in every view
// (#14567). The first draw decision grows the boxes back, over the real chunk preparation.
test("the props' lamp cells keep the boxes they had with the pit garages' rooms in them", () => {
  const ctx = vm.createContext({ window: {}, localStorage: { getItem: () => null } });
  seedLog(ctx);
  seedTlxUtil(ctx, ctx.localStorage);
  for (const f of ["js/render/shared/frustum.js", "js/render/shared/chunk-bins.js", "js/render/three/tlx-chunked.js", "js/track/scenery/pit-bays.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const S = ctx.window.TLXShaders;
  // 2100 one-metre triangles from x0 to x1: enough that the preparation bins them.
  const geo = (...spans) => {
    const g = { pos: [], nrm: [], col: [], mat: [], idx: [] };
    for (const [x0, x1] of spans) for (let i = 0; i < 2100; i++) {
      const x = x0 + (x1 - x0 - 1) * i / 2099, v = g.pos.length / 3;
      g.pos.push(x, 0, 5, x + 1, 0, 5, x, 1, 6);
      for (let k = 0; k < 3; k++) { g.nrm.push(0, 1, 0); g.col.push(0.5, 0.5, 0.5); g.mat.push(0); }
      g.idx.push(v, v + 1, v + 2);
    }
    return g;
  };
  const PROPS = [2, 30], ROOMS = [20, 100];   // one shared cell, and one cell only the rooms stand in
  const cellsOf = (list) => Array.from(list, (c) => [c.gx, c.gz, ...c.min, ...c.max].join()).sort();
  for (const merge of [1, 3]) {
    const handle = (g) => S.prepareChunks(g, 72, { ...S.chunkPrepareConfig(), merge }, false);
    const whole = handle(geo(PROPS, ROOMS)), want = cellsOf(whole.lampCells || whole.chunks);
    const meshes = { props: handle(geo(PROPS)), bays: handle(geo(ROOMS)) };
    assert.notDeepEqual(cellsOf(meshes.props.lampCells || meshes.props.chunks), want, "the split alone moves a cell");
    let first = null;
    for (const eyeZ of [500, -500]) {   // behind the door, then in front of it: joined either way, and only once
      assert.equal(ctx.SceneryPitBays.shown({ pitBays: { door: [0, 0, 0, -1] }, meshes }, [0, 2, eyeZ]), eyeZ < 0);
      assert.deepEqual(cellsOf(meshes.props.lampCells), want, `merge ${merge}`);
      assert.equal(meshes.bays.lampCells.length, 0, "the rooms add no cells of their own");
      first = first || meshes.props.lampCells;
      assert.equal(meshes.props.lampCells, first, "the grid's cell list is not rebuilt per draw");
    }
  }
});
