/* lod-select.test.mjs — #6547 steps 6 and 7: the GLX and TLX visible sets over a recorded camera path.
 *
 * CHARACTERIZATION PIN. The real js/render/glx/glx.js boots on the recording
 * WebGL2 mock (tests/helpers/glx-mock.mjs) and culls one celled instanced batch
 * (2,400 instances on a 600 m ring, the 72 m prop cell) along a 48-eye lap with
 * the draw-distance cap and the fog wall switching on and off. Each frame's
 * camera pack (the instance ids in pack order) and the lamp-reach shadow pack
 * are hashed. EXPECTED was recorded from the tip before LodSelect existed
 * (e2d5c439): routing cullInstances through LodSelect must not change one id
 * or its order, with the cell-set cache on and off (apex26.instCellCache=0). Step 7: TLX's real cullInstances
 * (lifted from js/render/three/tlx.js) walks the same path and must produce the same table.
 *
 * Run: node --test tests/unit/lod-select.test.mjs   (RECORD=1 prints the table)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { bootGlx } from "../helpers/glx-mock.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { nodeRun } from "../helpers/node-run.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const N = 2400, RING = 600, FRAMES = 48;

// Deterministic scatter (LCG): instance i carries its id in the translation's spare w-row slot.
function instances() {
  const m = new Float32Array(N * 16);
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, r = RING + (rnd() - 0.5) * 160, o = i * 16;
    m[o] = 1; m[o + 5] = 1; m[o + 10] = 1; m[o + 15] = 1;
    m[o + 12] = Math.cos(a) * r; m[o + 13] = rnd() * 25; m[o + 14] = Math.sin(a) * r;
    m[o + 3] = i;   // id (column 0 w): never read by the cull, copied by the pack
  }
  return m;
}
const BOX = { pos: [-2, 0, -2, 2, 0, -2, 2, 4, 2, -2, 4, 2], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  col: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2, 0, 2, 3] };

// Column-major perspective (GL clip) and lookAt.
function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2), nf = 1 / (near - far), o = new Float32Array(16);
  o[0] = f / aspect; o[5] = f; o[10] = (far + near) * nf; o[11] = -1; o[14] = 2 * far * near * nf;
  return o;
}
function lookAt(e, t) {
  let zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2];
  let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = zz, xy = 0, xz = -zx;   // up (0,1,0) × z
  l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  const o = new Float32Array(16);
  o[0] = xx; o[4] = xy; o[8] = xz; o[1] = yx; o[5] = yy; o[9] = yz; o[2] = zx; o[6] = zy; o[10] = zz;
  o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]); o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
  o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]); o[15] = 1;
  return o;
}
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let v = 0;
    for (let k = 0; k < 4; k++) v += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = v;
  }
  return o;
}
// The recorded path: a lap at chase height, the FOV breathing between 50° and 70°,
// the hard cap and the fog wall (flat and height-thinned) toggling frame to frame.
function framePath(i) {
  const a = (i / FRAMES) * Math.PI * 2, r = RING + Math.sin(i) * 30;
  const eye = [Math.cos(a) * r, 3 + (i % 5), Math.sin(a) * r];
  const at = [Math.cos(a + 0.2) * RING, 2, Math.sin(a + 0.2) * RING];
  const fov = (60 + Math.sin(i * 0.7) * 10) * Math.PI / 180;
  const proj = perspective(fov, 852 / 393, 0.5, 2500);
  const cullDist = [0, 400, 250, 0][i % 4];
  const cullFog = [null, null, [0.006, 0], [0.008, 0.02]][(i >> 1) % 4];
  return { eye, proj, viewProj: mul(proj, lookAt(eye, at)), cullDist, cullFog };
}
const fnv = (ids) => { let h = 0x811c9dc5; for (const v of ids) { h ^= v; h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };
const idsOf = (pack, n) => { const out = new Array(n); for (let j = 0; j < n; j++) out[j] = pack[j * 16 + 3]; return out; };

function walk(ls) {
  const h = bootGlx({ ls });
  const batch = h.GLX.createInstancedBatch(BOX, instances(), null, { cellSize: 72, radius: 4 });
  const rows = [];
  for (let i = 0; i < FRAMES; i++) {
    const f = framePath(i);
    h.GLX.begin(h.frame(f));
    const planes = h.GLX.makeFrustumPlanes(f.viewProj);
    const n = h.GLX.cullInstances(batch, planes);
    const again = h.GLX.cullInstances(batch, planes);   // the cache hit returns the same count
    assert.equal(again, n, `frame ${i}: a repeat cull is the same set`);
    const sn = h.GLX.cullInstances(batch, planes, { upload: false, reach: [f.eye[0], f.eye[1], f.eye[2], 180] });
    rows.push(`${n}:${fnv(idsOf(batch.packMatrices, n))}/${sn}:${fnv(idsOf(batch._shadowPacked, sn))}`);
  }
  return rows;
}

// Recorded at e2d5c439 (before LodSelect) with RECORD=1.
// Each row is `camera count:hash/shadow count:hash`.
const EXPECTED = ["818:c7283e79/152:8ba47b81","296:ead469fc/133:2c132834","187:35361731/147:dd99d653","872:cecfd4fc/145:571d94e2","385:7333f186/168:36e5588d","319:4e605490/152:bbd82007","193:c9a7afaf/153:97a07933","445:a27031c2/180:126e54e4","931:49598879/169:66389e05","318:ec0b28e3/169:191fbeb1","230:8b963070/182:1a824050","699:c17c8be0/158:c8bfba0f","404:5809df7b/184:89781617","322:1072dda0/173:2754b82b","188:8b026fcc/146:8153d83e","442:b7aef530/138:6915673c","675:df191d15/141:256baa3e","316:f18e38e2/151:ba1fbb8","188:adc7dabe/141:f1eaf31","907:9e70040f/179:673bc437","363:bb939de3/165:db9c6f09","316:8a9fdc38/172:16a4fdb7","225:d300d92a/175:59dc0f7c","442:949ed7bc/165:4644fb93","601:5e616d25/161:f6a3a343","291:34205259/140:7d4a151e","188:eaa5d590/146:a2685b9a","965:225090c0/138:4b33fd52","350:13879ca6/134:c35e3846","316:577cde92/166:2b2c430d","204:2b63e11f/156:7f71b1ba","438:1b6c210b/158:971649e2","888:1cee8384/165:503dbd36","309:bd6f4740/166:ca756dba","204:e6d66004/159:a37c5088","691:f399d030/158:c3cd58d","409:46f65f22/182:122806b9","321:97564106/158:c0ada66","188:68a26446/147:1c8f325b","407:44cee10f/140:35e0131b","959:43623cef/146:7e58356d","314:4cd547ce/163:57b67f8e","191:b4b75df4/141:a25a35c6","569:12290266/120:908aeefe","344:2e8e09a4/157:b78df0bc","308:9d00221a/166:c9d2df39","222:7bfbb513/174:4a27acba","441:436402c5/163:9b9e3329"];

test("GLX visible set over the recorded camera path equals the pre-LodSelect tip", () => {
  const rows = walk({});
  if (process.env.RECORD) { console.log(JSON.stringify(rows)); return; }
  assert.ok(rows.some((r) => !r.startsWith("0:")), "the path sees instances");
  assert.ok(rows.some((r) => r.startsWith("0:") || +r.split(":")[0] < N / 4), "the path culls");
  assert.deepEqual(rows, EXPECTED);
});

test("the cell-set cache off (apex26.instCellCache=0) culls the same set", () => {
  assert.deepEqual(walk({ "apex26.instCellCache": "0" }), walk({}));
});

// ---- LodSelect, pure (frustum.js + inst-cells.js + lod-select.js in a VM) ----
function loadPure() {
  const ctx = vm.createContext({ Math, Object, Array, Number, Float32Array, Float64Array, Int8Array, Int32Array, WeakMap, Map,
    URLSearchParams, localStorage: { getItem: () => null }, location: { search: "" } });
  for (const f of ["js/render/shared/frustum.js", "js/render/shared/inst-cells.js", "js/render/shared/lod-select.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  return vm.runInContext("({ Frustum, InstCells, LodSelect })", ctx);
}
function cellsOf(Frustum) {
  const m = instances();
  return Frustum.bucketInstances(m, N, BOX.pos, 72, 4);
}

test("LodSelect.select with no bands is InstCells.collectVisible over the path", () => {
  const { Frustum, InstCells, LodSelect } = loadPure();
  const cells = cellsOf(Frustum);
  const a = new Int32Array(cells.length), b = new Int32Array(cells.length);
  for (let i = 0; i < FRAMES; i++) {
    const f = framePath(i), planes = Frustum.makeFrustumPlanes(f.viewProj);
    for (const eye of [f.eye, null]) {
      const na = InstCells.collectVisible(planes, cells, a, Frustum.aabbInFrustum, eye, f.cullDist, f.cullFog);
      const nb = LodSelect.select(planes, cells, b, Frustum.aabbInFrustum, eye, f.cullDist, f.cullFog);
      assert.deepEqual(Array.from(b.subarray(0, nb)), Array.from(a.subarray(0, na)), `frame ${i} eye ${!!eye}`);
    }
  }
});

test("px bands: a metre cut at the reference view is the same cut in px", () => {
  const { LodSelect } = loadPure();
  assert.equal(LodSelect.REF.hPx, 1179, "iPhone 15 landscape, 393 CSS px at 3x");
  assert.ok(Math.abs(LodSelect.REF.fovY - Math.PI / 3) < 1e-12, "60 deg, FieldLod's reference lens");
  for (const [r, m] of [[6, 40], [1, 45], [2, 120], [12, 250]]) {
    const px = LodSelect.fromMetres(r, m);
    const metres = r * LodSelect.REF.hPx / (2 * LodSelect.REF.tanHalf * px);
    assert.ok(Math.abs(metres - m) < 1e-9, `${r} m radius at ${m} m round-trips`);
    const bands = [{ band: "near", px }, { band: "far", px: 0 }];
    assert.equal(LodSelect.bandIndex(bands, LodSelect.pxAt(r, m * 0.999)), 0, "inside the cut: near");
    assert.equal(LodSelect.bandIndex(bands, LodSelect.pxAt(r, m * 1.001)), 1, "past the cut: far");
  }
  // A taller view (the 2234 px MacBook panel) keeps the near band further out than the phone.
  const px = LodSelect.fromMetres(6, 40), bands = [{ band: "near", px }, { band: "far", px: 0 }];
  assert.equal(LodSelect.bandIndex(bands, LodSelect.pxAt(6, 70, 2234)), 0);
  assert.equal(LodSelect.bandIndex(bands, LodSelect.pxAt(6, 70)), 1);
});

test("bands hold within +-10 % of the distance (FieldLod's hysteresis)", () => {
  const { LodSelect } = loadPure();
  const cut = 50, px = LodSelect.fromMetres(1, cut), bands = [{ band: "near", px }, { band: "far", px: 0 }];
  const at = (m, prev) => LodSelect.bandIndex(bands, LodSelect.pxAt(1, m), prev);
  assert.equal(at(cut * 1.05, 0), 0, "near holds to +10 %");
  assert.equal(at(cut * 1.12, 0), 1, "and drops past it");
  assert.equal(at(cut * 0.95, 1), 1, "far holds to -10 %");
  assert.equal(at(cut * 0.88, 1), 0, "and returns inside it");
});

test("a banded batch keeps only its band's cells; the band batches partition the visible set", () => {
  const { Frustum, LodSelect } = loadPure();
  const cells = cellsOf(Frustum), f = framePath(3), planes = Frustum.makeFrustumPlanes(f.viewProj);
  const all = new Int32Array(cells.length);
  const nAll = LodSelect.select(planes, cells, all, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog);
  const bands = [{ band: "near", px: LodSelect.fromMetres(6, 120) }, { band: "far", px: 0 }];
  const prev = new Int8Array(cells.length).fill(-1), got = [];
  for (let band = 0; band < 2; band++) {
    const ks = new Int32Array(cells.length);
    const n = LodSelect.select(planes, cells, ks, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog, { r: 6, bands, band, prev });
    assert.ok(n > 0 && n < nAll, `band ${band} holds some of the ${nAll} cells`);
    got.push(...ks.subarray(0, n));
  }
  assert.deepEqual(got.sort((x, y) => x - y), Array.from(all.subarray(0, nAll)).sort((x, y) => x - y));
  // A shadow cull (eye null) ignores bands: casters stay whole.
  const ks = new Int32Array(cells.length);
  assert.equal(LodSelect.select(planes, cells, ks, Frustum.aabbInFrustum, null, 0, null, { r: 6, bands, band: 1, prev }),
    LodSelect.select(planes, cells, ks, Frustum.aabbInFrustum, null, 0, null));
});

test("GLX cullInstances routes its cell pick through LodSelect", () => {
  const h = bootGlx();
  const batch = h.GLX.createInstancedBatch(BOX, instances(), null, { cellSize: 72, radius: 4 });
  const LS = h.sandbox.LodSelect;
  let calls = 0;
  const real = LS.select;
  h.sandbox.LodSelect = Object.freeze({ ...LS, select: (...a) => { calls++; return real(...a); } });
  const f = framePath(0);
  h.GLX.begin(h.frame(f));
  h.GLX.cullInstances(batch, h.GLX.makeFrustumPlanes(f.viewProj));
  assert.equal(calls, 1);
});

// ---- TLX (#6547 step 7): the real cullInstances lifted from js/render/three/tlx.js over the same path ----
function tlxRig(ls = {}, { search = "", m = instances(), cellSize = 72 } = {}) {
  const ctx = vm.createContext({ Math, Object, Array, Number, Float32Array, Float64Array, Int8Array, Int32Array, WeakMap, Map,
    URLSearchParams, localStorage: { getItem: (k) => (k in ls ? ls[k] : null) }, location: { search },
    frameEye: null, _lodView: { hPx: 0, tanHalf: 0 }, frameCullDist: 0, frameCullFog: null, _mirActive: false, _mirEye: null, _mirCull: 0, _mirFog: null,
    _writeInstanceMatrices() {} });
  for (const f of ["js/render/shared/frustum.js", "js/render/shared/inst-cells.js", "js/render/shared/lod-select.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  ctx.TLXShaders = ctx.Frustum;
  const tlx = fs.readFileSync(path.join(ROOT, "js/render/three/tlx.js"), "utf8");
  vm.runInContext(fnSource(tlx, "function cellDroppedHead(batch, ks, kN) {") + "\n"
    + fnSource(tlx, "function cullInstances(batch, planes, opts) {") + "\nthis.cull = cullInstances;", ctx,
  { filename: absSrc("js/render/three/tlx.js") });
  const n = m.length / 16;
  const batch = { instances: n, visible: n, imesh: {}, srcMatrices: m, srcColors: null,
    packMatrices: new Float32Array(m.length), packColors: null, cells: ctx.Frustum.bucketInstances(m, n, BOX.pos, cellSize, 4) };
  return { ctx, batch };
}
function tlxWalk(ls) {
  const { ctx, batch } = tlxRig(ls);
  const rows = [];
  for (let i = 0; i < FRAMES; i++) {
    const f = framePath(i), planes = ctx.Frustum.makeFrustumPlanes(f.viewProj);
    ctx.frameEye = f.eye; ctx.frameCullDist = f.cullDist; ctx.frameCullFog = f.cullFog;
    const n = ctx.cull(batch, planes);
    assert.equal(ctx.cull(batch, planes), n, `frame ${i}: a repeat cull is the same set`);
    const sn = ctx.cull(batch, planes, { upload: false, reach: [f.eye[0], f.eye[1], f.eye[2], 180] });
    rows.push(`${n}:${fnv(idsOf(batch.packMatrices, n))}/${sn}:${fnv(idsOf(batch._shadowPack, sn))}`);
  }
  return { rows, ctx };
}

test("TLX visible set over the recorded camera path equals the collectVisible set (step 7)", () => {
  // EXPECTED is the pre-LodSelect GLX table, i.e. the InstCells.collectVisible pick: TLX's pack of the same
  // celled batch along the same path is the same ids in the same order, camera and lamp-reach shadow alike.
  assert.deepEqual(tlxWalk({}).rows, EXPECTED);
  assert.deepEqual(tlxWalk({ "apex26.instCellCache": "0" }).rows, EXPECTED, "cell-set cache off: same set");
});

test("TLX cullInstances routes its default camera pick through LodSelect", () => {
  const { ctx, batch } = tlxRig();
  let ls = 0, cv = 0;
  const L = ctx.LodSelect, I = ctx.InstCells;
  ctx.LodSelect = { ...L, select: (...a) => { ls++; return L.select(...a); } };
  ctx.InstCells = { ...I, collectVisible: (...a) => { cv++; return I.collectVisible(...a); } };
  const f = framePath(0);
  ctx.frameEye = f.eye; ctx.frameCullDist = f.cullDist; ctx.frameCullFog = f.cullFog;
  ctx.cull(batch, ctx.Frustum.makeFrustumPlanes(f.viewProj));
  assert.deepEqual([ls, cv], [1, 0]);
});

test("TLX instCellGroups only groups unbanded camera cells and preserves their packed order", () => {
  const n = 64, m = new Float32Array(n * 16);
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    m[o] = m[o + 5] = m[o + 10] = m[o + 15] = 1;
    m[o + 3] = i;
    m[o + 12] = i * 30;
  }
  const planes = [[1, 0, 0, -50], [-1, 0, 0, 225], [0, 1, 0, 100], [0, -1, 0, 100], [0, 0, 1, 100], [0, 0, -1, 100]];
  const cull = (search, model, opts) => {
    const { ctx, batch } = tlxRig({}, { search, m, cellSize: 30 });
    if (model) ctx.LodSelect.attachOpts(batch, { lod: { model, count: n, level: 1, twin: true } });
    ctx.frameEye = [0, 0, 0];
    let checks = 0;
    ctx.TLXShaders = { ...ctx.Frustum, aabbInFrustum: (...args) => {
      checks++;
      return ctx.Frustum.aabbInFrustum(...args);
    } };
    const count = ctx.cull(batch, planes, opts);
    return { ids: idsOf(opts ? batch._shadowPack : batch.packMatrices, count), checks };
  };
  const lab = "?lab=instCellGroups", ids = [2, 3, 4, 5, 6, 7];
  assert.deepEqual(cull(""), { ids, checks: 64 });
  assert.deepEqual(cull(lab), { ids, checks: 16 });
  assert.deepEqual(cull(lab, "mesh:pine_lod0"), { ids: [2, 3, 4, 5], checks: 64 });
  assert.deepEqual(cull(lab, "mesh:pine_lod1"), { ids: [6, 7], checks: 64 });
  assert.deepEqual(cull(lab, null, { upload: false }), { ids, checks: 64 });
});

test("lod-select.js evaluates twice in one realm (webgl2 + three groups: a TLX tab that later loads GLX)", () => {
  const ctx = vm.createContext({ Math, Object, Frustum: {} });
  const { loadJs } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  loadJs(ctx, "js/render/shared/lod-select.js");   // as shipped: no const->var rewrite
  assert.doesNotThrow(() => loadJs(ctx, "js/render/shared/lod-select.js"), "a second injection must not redeclare");
  assert.equal(typeof vm.runInContext("LodSelect.select", ctx), "function");
});

// ---- #9565 m2 (#6547 step 9): LodKinds, band ranges and the twin batches' shared band ------------------------------
const rec = (model, matrices) => ({ model, count: matrices.length / 16, matrices });

test("LodKinds: trees band lod0 / procedural / lod1 / cull, the crowd figure / cull; finest first, last px 0", () => {
  const { LodSelect } = loadPure();
  const { tree, crowd } = LodSelect.KINDS;
  assert.deepEqual(Array.from(tree.bands, (b) => b.band), ["lod0", "procedural", "lod1", "cull"]);
  assert.deepEqual(Array.from(crowd.bands, (b) => b.band), ["figure", "cull"]);
  for (const k of [tree, crowd]) {
    const px = k.bands.map((b) => b.px);
    assert.equal(px[px.length - 1], 0, `${k.name}: the last band is open-ended`);
    for (let i = 1; i < px.length; i++) assert.ok(px[i] < px[i - 1], `${k.name}: band ${i} is coarser than ${i - 1}`);
  }
  assert.equal(tree.minDetail, 1, "trees from ULTRA (treesHi)");
  assert.equal(crowd.minDetail, 2, "the crowd at EXTREME only (crowd3d)");
  assert.deepEqual(Array.from(tree.match(rec("mesh:pine_lod0|m7", new Float32Array(16)))), [0, 1]);
  assert.deepEqual(Array.from(tree.match(rec("mesh:pine_lod1", new Float32Array(16)))), [2, 2]);
  assert.equal(tree.match(rec("mesh:pine_lod00", new Float32Array(16))), null);
  assert.equal(tree.match(rec("pine|3", new Float32Array(16))), null, "procedural trees declare nothing yet");
  assert.deepEqual(Array.from(crowd.match(rec("crowd-fig|0|1", new Float32Array(16)))), [0, 0]);
});

test("castsShadow: a coarse twin, a shadow:false kind (crowd) and a TLX crowd batch never cast; anything else does (#13714)", () => {
  const { LodSelect } = loadPure();
  assert.equal(LodSelect.KINDS.crowd.shadow, false);
  assert.notEqual(LodSelect.KINDS.tree.shadow, false);
  assert.equal(LodSelect.castsShadow(null), false);
  assert.equal(LodSelect.castsShadow({}), true, "an unbanded batch casts");
  assert.equal(LodSelect.castsShadow({ lod: { kind: "tree", band: 0 } }), true, "the fine tree twin casts");
  assert.equal(LodSelect.castsShadow({ lod: { kind: "tree", band: 2 } }), false, "the coarse tree twin does not");
  assert.equal(LodSelect.castsShadow({ lod: { kind: "crowd", band: 0 } }), false, "crowd figures do not");
  assert.equal(LodSelect.castsShadow({ crowd: true }), false, "nor a TLX crowd batch with no lod (crowd3d under minDetail)");
});

test("attach: nothing below a kind's minDetail or for an undeclared batch; twins share one band record", () => {
  const { Frustum, LodSelect } = loadPure();
  const m = instances(), mk = () => ({ cells: Frustum.bucketInstances(m, N, BOX.pos, 72, 4) });
  const reg = new Map();
  for (const lv of [0, undefined, NaN]) {
    const b = mk();
    assert.equal(LodSelect.attach(b, rec("mesh:pine_lod0", m), lv, reg), null, `level ${lv}`);
    assert.equal(b.lod, undefined, "detail 0 hangs nothing: the batch draws as today");
  }
  const crowd = mk();
  assert.equal(LodSelect.attach(crowd, rec("crowd-fig|0|0", m), 1, reg), null, "crowd waits for EXTREME");
  assert.equal(LodSelect.attach(crowd, rec("crowd-fig|0|0", m), 2, reg), "crowd");
  const other = mk();
  assert.equal(LodSelect.attach(other, rec("mesh:kenney_barrier", m), 2, reg), null);
  const a = mk(), b = mk();
  assert.equal(LodSelect.attach(a, rec("mesh:pine_lod0", m), 1, reg), "tree");
  assert.equal(LodSelect.attach(b, rec("mesh:pine_lod1", m), 1, reg), "tree");
  assert.equal(a.lod.share, b.lod.share, "same placements: one per-cell band decision");
  assert.notEqual(crowd.lod.share, a.lod.share);
  assert.deepEqual([a.lod.band, a.lod.bandTo, b.lod.band, b.lod.bandTo], [0, 1, 2, 2]);
});

test("tree twins over the camera path: lod0 and lod1 never share a cell, and together draw every uncut cell", () => {
  const { Frustum, LodSelect } = loadPure();
  const m = instances(), reg = new Map();
  // lod1's geometry is smaller (its own cells' AABBs differ) but the placements are the same: index-aligned cells.
  const B1 = { ...BOX, pos: BOX.pos.map((v, i) => (i % 3 === 1 ? v : v * 0.75)) };
  const a = { cells: Frustum.bucketInstances(m, N, BOX.pos, 72, 4) }, b = { cells: Frustum.bucketInstances(m, N, B1.pos, 72, 3) };
  assert.equal(a.cells.length, b.cells.length);
  LodSelect.attach(a, rec("mesh:pine_lod0", m), 1, reg);
  LodSelect.attach(b, rec("mesh:pine_lod1", m), 1, reg);
  const plain = new Int32Array(a.cells.length), ka = new Int32Array(a.cells.length), kb = new Int32Array(a.cells.length);
  let seen0 = 0, seen1 = 0, cut = 0;
  for (let i = 0; i < FRAMES; i++) {
    const f = framePath(i), planes = Frustum.makeFrustumPlanes(f.viewProj);
    // Alternate which twin culls first: the shared decision must not depend on the order.
    const [x, y, kx, ky] = i % 2 ? [b, a, kb, ka] : [a, b, ka, kb];
    const nx = LodSelect.select(planes, x.cells, kx, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog, x.lod);
    const ny = LodSelect.select(planes, y.cells, ky, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog, y.lod);
    const [na, nb] = i % 2 ? [ny, nx] : [nx, ny];
    const sa = new Set(ka.subarray(0, na)), sb = new Set(kb.subarray(0, nb));
    for (const c of sa) assert.ok(!sb.has(c), `frame ${i}: cell ${c} drawn by both twins`);
    seen0 += na; seen1 += nb;
    // Every cell a twin's own plain (unbanded) pick keeps is drawn by the twin whose range holds the shared band;
    // past the cull band by neither.
    const np = LodSelect.select(planes, a.cells, plain, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog);
    for (const c of plain.subarray(0, np)) {
      const band = a.lod.share.prev[c];
      if (band === 3) { cut++; assert.ok(!sa.has(c) && !sb.has(c), `frame ${i}: cell ${c} past the cull band drawn`); }
      else if (band <= 1) assert.ok(sa.has(c), `frame ${i}: cell ${c} (band ${band}) not drawn by lod0`);
    }
    const pb = new Int32Array(b.cells.length), npb = LodSelect.select(planes, b.cells, pb, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog);
    for (const c of pb.subarray(0, npb)) if (a.lod.share.prev[c] === 2) assert.ok(sb.has(c), `frame ${i}: cell ${c} (band 2) not drawn by lod1`);
  }
  assert.ok(seen0 > 0 && seen1 > 0, `both twins draw somewhere on the path (lod0 ${seen0}, lod1 ${seen1} cells)`);
  assert.ok(cut > 0, "the path reaches past the cull band");
});

// ---- #9565 m2 wiring: the backend seam (opts.lod from TrackDetail's inst, LodSelect.attachOpts) and the view ---------
test("attachOpts: the backend attaches from a plain opts.lod spec; a twin-less lod0 draws every band but the cull", () => {
  const { Frustum, LodSelect } = loadPure();
  const m = instances(), mk = () => ({ cells: Frustum.bucketInstances(m, N, BOX.pos, 72, 4), srcMatrices: m });
  const spec = (model, extra) => ({ cellSize: 72, lod: { model, count: N, level: 1, twin: false, coarse: false, ...extra } });
  assert.equal(LodSelect.attachOpts(mk(), { cellSize: 72 }), null, "no spec: draws as today");
  assert.equal(LodSelect.attachOpts({ cells: null }, spec("mesh:pine_lod0")), null, "no cells: nothing to band");
  assert.equal(LodSelect.attachOpts(mk(), spec("mesh:pine_lod0", { level: 0 })), null, "detail 0");
  const solo = mk();
  assert.equal(LodSelect.attachOpts(solo, spec("mesh:pine_lod0|m5")), "tree");
  assert.deepEqual([solo.lod.band, solo.lod.bandTo], [0, 2], "no pine_lod1 twin: lod0 also covers the lod1 band");
  // A structured clone of the spec (the worker replay) attaches the same way; twins share one band record.
  const a = mk(), b = mk();
  LodSelect.attachOpts(a, structuredClone(spec("mesh:pine_lod0", { twin: true })));
  LodSelect.attachOpts(b, structuredClone(spec("mesh:pine_lod1", { coarse: true })));
  assert.deepEqual([a.lod.band, a.lod.bandTo, b.lod.band, b.lod.bandTo], [0, 1, 2, 2]);
  assert.equal(a.lod.share, b.lod.share, "the page registry pairs the replayed twins");
  const crowd = mk();
  assert.equal(LodSelect.attachOpts(crowd, spec("crowd-fig|0|0", { level: 2 })), "crowd");
  assert.deepEqual([crowd.lod.band, crowd.lod.bandTo], [0, 0], "the crowd's figure band is not widened over its cull");
});

test("viewOf: a projection's tan(fovY/2) and the buffer height; unknown parts fall back to the reference view", () => {
  const { LodSelect } = loadPure();
  const proj = new Float32Array(16); proj[5] = 1 / Math.tan(Math.PI / 6);
  const v = LodSelect.viewOf({ hPx: 0, tanHalf: 0 }, proj, 1179);
  assert.ok(Math.abs(v.tanHalf - LodSelect.REF.tanHalf) < 1e-6 && v.hPx === 1179);
  // At the reference view a band cut is its metre cut: a cell 160 m off picks the same band with and without the view.
  const bands = LodSelect.KINDS.tree.bands, k = (v.hPx / (2 * v.tanHalf)) * LodSelect.KINDS.tree.r;
  assert.equal(LodSelect.bandIndex(bands, k / 159), LodSelect.bandIndex(bands, LodSelect.pxAt(LodSelect.KINDS.tree.r, 159)));
  assert.deepEqual(LodSelect.viewOf({}, null, 0), { hPx: 0, tanHalf: 0 }, "no proj: select() uses the reference view");
});

test("TrackDetail's inst hands each batch its opts.lod spec; twin and coarse pair a model's _lod0 and _lod1 batches", () => {
  const sb = { Math, Number, Array, Object, Float32Array, Float64Array, Uint8Array, String, Set, Map, Infinity, Log: { info() {}, warn() {} } };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/scenery/detail.js"), "utf8") + "\nthis.TrackDetail = TrackDetail;", sb, { filename: absSrc("js/track/scenery/detail.js") });
  const mkTrack = () => ({ def: { id: "t", street: true, palette: {} }, _gfx: {} });
  assert.equal(sb.TrackDetail.attach(mkTrack(), { detail: 0 }), null, "detail 0: no hooks, so no opts.lod");
  const X = sb.TrackDetail.attach(mkTrack(), { detail: 2 });
  const all = [{ model: "mesh:pine_lod0|m5", count: 9 }, { model: "mesh:pine_lod1|m5", count: 9 },
    { model: "mesh:tree_lod0", count: 4 }, { model: "crowd-fig|0|0", count: 30 }];
  const lods = all.map((b) => X.inst(b, all).lod);
  assert.deepEqual(lods.map((l) => [l.model, l.count, l.level, l.twin, l.coarse]), [
    ["mesh:pine_lod0|m5", 9, 2, true, false], ["mesh:pine_lod1|m5", 9, 2, false, true],
    ["mesh:tree_lod0", 4, 2, false, false], ["crowd-fig|0|0", 30, 2, false, false]]);
  assert.equal(X.inst(all[3], all).crowd, true, "the crowd figures keep CROWD LIFE");
  assert.equal(JSON.stringify(structuredClone(lods[0])), JSON.stringify(lods[0]), "the spec survives the worker's structured clone");
});

test("lod-kinds lint accepts deploy and names bad band and model rows", () => {
  const dir = mkTmpDir("lod-kinds-");
  const lint = (args) => nodeRun("tools/check/lod-kinds.mjs", args);
  const valid = lint([]);
  assert.equal(valid.status, 0, valid.stderr);
  for (const [name, px, model, message] of [
    ["unsorted", [1, 3, 0], "pine_lod0", "unsorted: px thresholds must be strictly decreasing"],
    ["nonzero", [3, 2, 1], "pine_lod0", "nonzero: bands must end at 0 px and include a visible band"],
    ["unknown", [3, 2, 0], "missing_model", "unknown: unknown asset-pack model missing_model"],
  ]) {
    const bands = px.map((threshold, i) => ({ band: String(i), px: threshold }));
    const fixture = path.join(dir, name + ".js");
    fs.writeFileSync(fixture, 'const LodSelect = { KINDS: { ' + name + ': { name: "' + name +
      '", r: 1, bands: ' + JSON.stringify(bands) + ', match: (rec) => /^mesh:' + model +
      '$/.test(rec.model) } } };');
    const result = lint(["--source", fixture]);
    assert.equal(result.status, 1, result.stdout);
    assert.equal(result.stderr.trim(), message);
  }
});

test("new-kind dry run validates and prints a registry entry without writing", () => {
  const source = path.join(ROOT, "js/render/shared/lod-select.js");
  const before = fs.readFileSync(source, "utf8");
  const result = nodeRun("tools/gen/new-kind.mjs", [
    "--name", "banner", "--radius", "1", "--min-detail", "1",
    "--bands", JSON.stringify([{ band: "near", px: 32, model: "k_bannertowergreen" }, { band: "cull", px: 0 }]),
    "--dry-run",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const [entry] = result.stdout.split("\nRegistry entry: ");
  const kind = vm.runInNewContext(entry + "\nKIND_BANNER", {});
  assert.deepEqual(Array.from(kind.match({ model: "mesh:k_bannertowergreen|material" })), [0, 0]);
  assert.equal(kind.match({ model: "mesh:k_bannertowergreen_extra" }), null);
  assert.equal(fs.readFileSync(source, "utf8"), before);
});

test("band histogram counts finest-batch observations including coarse and culled cells once", () => {
  const { LodSelect } = loadPure();
  const cells = [20, 180, 900].map(d => ({ mn: [d, 0, 0], mx: [d + 1, 1, 1] }));
  const tree = LodSelect.KINDS.tree;
  const lod = { kind: tree.name, r: tree.r, bands: tree.bands, band: 0, bandTo: 1 };
  const pick = (eye, level) => LodSelect.select(null, cells, new Int32Array(3), () => true, eye, 0, null, level);
  pick([0, 0, 0], lod);
  pick([0, 0, 0], { ...lod, band: 2, bandTo: 2 });
  pick(null, lod);
  assert.deepEqual({ ...LodSelect.histogram(true) }, { lod0: 1, lod1: 1, cull: 1 });
  assert.deepEqual({ ...LodSelect.histogram() }, { lod0: 0, lod1: 0, cull: 0 });
});

test("band histogram leaves a mirror (forView) select out of the counts (#10470)", () => {
  const { LodSelect } = loadPure();
  const cells = [20, 180, 900].map(d => ({ mn: [d, 0, 0], mx: [d + 1, 1, 1] }));
  const tree = LodSelect.KINDS.tree;
  const lod = { kind: tree.name, r: tree.r, bands: tree.bands, band: 0, bandTo: 1, prev: new Int8Array(3).fill(-1) };
  LodSelect.histogram(true);
  const before = { ...LodSelect.histogram() };
  const n = LodSelect.select(null, cells, new Int32Array(3), () => true, [0, 0, 0], 0, null, LodSelect.forView(lod, "mirror"), null);
  assert.ok(n > 0, "the mirror still draws cells");
  assert.deepEqual({ ...LodSelect.histogram() }, before, "a mirror select leaves the counts unchanged");
  LodSelect.select(null, cells, new Int32Array(3), () => true, [0, 0, 0], 0, null, lod, null);
  assert.equal(LodSelect.histogram().lod0, (before.lod0 || 0) + 1, "the main view still counts");
});

for (const backend of ["GLX", "TLX"]) for (const cache of ["0", "1"]) {
  test(`${backend} stationary banded packs follow a reach trial and rollback (cache ${cache})`, () => {
    const ls = { "apex26.instCellCache": cache }, f = framePath(0);
    let ctx, batch, planes, cull;
    if (backend === "TLX") {
      ({ ctx, batch } = tlxRig(ls));
      ctx.frameEye = f.eye;
      planes = ctx.Frustum.makeFrustumPlanes(f.viewProj);
      cull = () => ctx.cull(batch, planes);
    } else {
      const h = bootGlx({ ls });
      ctx = h.sandbox;
      batch = h.GLX.createInstancedBatch(BOX, instances(), null, { cellSize: 72, radius: 4 });
      h.canvas.height = ctx.LodSelect.REF.hPx;
      h.GLX.begin(h.frame(f));
      planes = h.GLX.makeFrustumPlanes(f.viewProj);
      cull = () => h.GLX.cullInstances(batch, planes);
    }
    let reach = 1;
    ctx.PerfGov = { lodReach: () => reach };
    const bands = [{ band: "near", px: ctx.LodSelect.fromMetres(6, 400) }, { band: "far", px: 0 }];
    batch.lod = { r: 6, bands, band: 0, prev: new Int8Array(batch.cells.length).fill(-1) };
    const full = cull(), ids = idsOf(batch.packMatrices, full);
    assert.ok(full > 0);
    reach = 0.75;
    const short = cull();
    assert.ok(short < full, JSON.stringify({ short, full }));
    assert.equal(cull(), short);
    reach = 1;
    assert.equal(cull(), full);
    assert.deepEqual(idsOf(batch.packMatrices, full), ids);
  });
}

// ---- #10216 members 1 and 2: the GLX rear-view mirror's LOD pick ----------------------------------------------------
// The real GLX boots with a tree-banded batch (attachOpts, pine_lod0) and a spy on select that records each call's lod
// and view. (1) Inside mirrorBegin … mirrorEnd the view is null (LodSelect's reference view, TLX's rule), never the
// main view's canvas-height _lodView. (2) The mirror culls with its own band history (LodSelect.forView): an
// interleaved mirror pass from another eye leaves the main view's prev/share untouched and its next pick identical to
// a run with no mirror.
const MIR_N = 120;
// A row of trees down +z, 4 m apart, out to 480 m: it straddles the pine_lod0 kind's band cuts.
function mirRow() {
  const m = new Float32Array(MIR_N * 16);
  for (let i = 0; i < MIR_N; i++) {
    const o = i * 16;
    m[o] = m[o + 5] = m[o + 10] = m[o + 15] = 1;
    m[o + 3] = i; m[o + 14] = 4 + i * 4;
  }
  return m;
}
// A view from eye toward at (a slight sideways offset keeps the row inside the frustum).
function mirView(eye, at, aspect = 640 / 360) {
  const proj = perspective(Math.PI / 3, aspect, 0.5, 2500);
  return { eye, proj, viewProj: mul(proj, lookAt(eye, at)), cullDist: 0, cullFog: null };
}
const MAIN_A = mirView([3, 3, -10], [0, 2, 200]);
const MAIN_B = mirView([3, 3, 8], [0, 2, 200]);     // the next main frame: the car moved 18 m
const MIRROR = mirView([3, 3, 520], [0, 2, 0], 1024 / 292);   // a mirror looking back down the row from its far end

function mirRig() {
  const h = bootGlx();
  const batch = h.GLX.createInstancedBatch(BOX, mirRow(), null, { cellSize: 8, radius: 4 });
  const LS = h.sandbox.LodSelect;
  assert.equal(LS.attachOpts(batch, { lod: { model: "mesh:pine_lod0", count: MIR_N, level: 1, twin: true } }), "tree");
  const calls = [], real = LS.select;
  h.sandbox.LodSelect = Object.freeze({ ...LS, select: (planes, cells, ks, aabb, eye, cd, fog, lod, v, reach) => {
    const n = real(planes, cells, ks, aabb, eye, cd, fog, lod, v, reach);
    calls.push({ lod, view: v, ids: Array.from(ks.subarray(0, n)) });
    return n;
  } });
  const main = (f) => { h.GLX.begin(h.frame(f)); h.GLX.cullInstances(batch, h.GLX.makeFrustumPlanes(f.viewProj)); return calls.at(-1); };
  const mirror = (f) => {
    assert.equal(h.GLX.mirrorBegin(h.frame(f), 1024, 292), true, "the mirror pass begins");
    try { h.GLX.cullInstances(batch, h.GLX.makeFrustumPlanes(f.viewProj)); } finally { h.GLX.mirrorEnd(); }
    return calls.at(-1);
  };
  return { h, batch, main, mirror };
}

test("GLX mirror pass: the LOD view is null (reference view), not the main canvas-height view", () => {
  const { batch, main, mirror } = mirRig();
  const m = main(MAIN_A);
  assert.ok(m.view && m.view.hPx > 0, "the main pass bands with its own drawing-buffer view");
  assert.equal(m.lod, batch.lod, "the main pass culls with the batch's own lod");
  const r = mirror(MIRROR);
  assert.equal(r.view, null, "the mirror pass passes no main-view px (TLX: _mirActive ? null : _lodView)");
  assert.notEqual(r.lod, batch.lod, "the mirror pass culls with its own band history");
  assert.equal(r.lod.band, batch.lod.band, "same kind and band range");
  assert.equal(r.lod.bandTo, batch.lod.bandTo);
  assert.ok(r.ids.length > 0, "the mirror still draws trees");
  const again = main(MAIN_B);
  assert.equal(again.view, m.view, "the main view is restored after the mirror");
  assert.equal(again.lod, batch.lod);
});

test("an interleaved mirror pass leaves the main view's band history and its next pick unchanged", () => {
  const solo = mirRig();
  solo.main(MAIN_A);
  const want = solo.main(MAIN_B).ids;
  const wantPrev = Array.from(solo.batch.lod.prev);

  const mixed = mirRig();
  mixed.main(MAIN_A);
  const prevA = Array.from(mixed.batch.lod.prev), stamp = mixed.batch.lod.share.stamp;
  mixed.mirror(MIRROR);
  assert.deepEqual(Array.from(mixed.batch.lod.prev), prevA, "the mirror wrote none of the main view's prev");
  assert.equal(mixed.batch.lod.share.stamp, stamp, "nor re-stamped the main view's share");
  assert.deepEqual(mixed.main(MAIN_B).ids, want, "the main pick matches a run with no mirror");
  assert.deepEqual(Array.from(mixed.batch.lod.prev), wantPrev);
});

test("forView: twins share one keyed decision per view, apart from the main view's; no key is the lod itself", () => {
  const { LodSelect } = loadPure();
  const n = 8, m = new Float32Array(n * 16), reg = new Map();
  for (let i = 0; i < n; i++) m[i * 16 + 15] = 1;
  const twin = () => ({ cells: Array.from({ length: n }, () => ({})) });
  const a = twin(), b = twin();
  LodSelect.attach(a, { model: "mesh:pine_lod0", count: n, matrices: m }, 1, reg);
  LodSelect.attach(b, { model: "mesh:pine_lod1", count: n, matrices: m }, 1, reg);
  assert.equal(LodSelect.forView(a.lod), a.lod, "the main view (no key) keeps the batch's lod");
  const va = LodSelect.forView(a.lod, "mirror"), vb = LodSelect.forView(b.lod, "mirror");
  assert.equal(LodSelect.forView(a.lod, "mirror"), va, "made once per (lod, key)");
  assert.equal(va.share, vb.share, "the twins' mirror views share one band decision");
  assert.notEqual(va.share, a.lod.share, "apart from the main view's");
  assert.notEqual(va.prev, a.lod.prev);
  assert.equal(va.prev, va.share.prev);
  assert.deepEqual([va.band, va.bandTo, vb.band, vb.bandTo], [a.lod.band, a.lod.bandTo, b.lod.band, b.lod.bandTo]);
});

// ---- #10259: #10216 member 2 on TLX ----------------------------------------------------------------------------
// The real cullPassInstances → _passBatch → _mirOf → cullInstances (lifted from tlx.js, three.js stubbed). On desktop
// (_instPerPass) the mirror culls its own view batch: it must carry the batch's lod (banded like GLX's view, so the
// tree twins do not both draw) and cull with LodSelect.forView's "mirror" history, never the main view's prev/share.
function tlxMirRig({ perPass = true } = {}) {
  const { ctx, batch } = tlxRig({}, { m: mirRow(), cellSize: 8 });
  const tlx = fs.readFileSync(path.join(ROOT, "js/render/three/tlx.js"), "utf8");
  const attr = (n) => ({ array: new Float32Array(n * 16), count: n, setUsage() {} });
  Object.assign(ctx, {
    _instPerPass: perPass, _softAdapter: false, isWebGPU: () => false, skipBatches: () => false,
    _mirRenders: 0, _mirFreeze: false, _AI_ATTR: /^$/, unlitMat: {}, _instRegistry: [], _instAdd() {}, _instUsageOf: () => 0,
    _instColorAttr: () => null, _aiMesh: null,
    THREE: {
      BufferGeometry: class { constructor() { this.attributes = {}; this.drawRange = {}; } setIndex() {} setAttribute() {} addGroup() {} },
      InstancedMesh: class { constructor(g, m, n) { this.isInstancedMesh = true; this.instanceMatrix = attr(n); this.userData = {}; } },
    },
  });
  vm.runInContext([fnSource(tlx, "function _mirOf(batch) {"), fnSource(tlx, "function _passBatch(batch) {"),
    fnSource(tlx, "function cullPassInstances(batch, planes, opts) {"), "this.cullPass = cullPassInstances;"].join("\n"), ctx,
  { filename: absSrc("js/render/three/tlx.js") });
  const n = MIR_N;
  batch.geo = { index: null, attributes: {}, drawRange: { start: 0, count: 36 }, groups: [] };
  batch.imesh = { isInstancedMesh: true, userData: { tlxInstCap: n }, instanceMatrix: attr(n) };
  const LS = ctx.LodSelect;
  assert.equal(LS.attachOpts(batch, { lod: { model: "mesh:pine_lod0", count: n, level: 1, twin: true } }), "tree");
  const calls = [];
  ctx.LodSelect = { ...LS, select: (planes, cells, ks, aabb, eye, cd, fog, lod, v, reach) => {
    const k = LS.select(planes, cells, ks, aabb, eye, cd, fog, lod, v, reach);
    calls.push({ lod, view: v, ids: Array.from(ks.subarray(0, k)) });
    return k;
  } };
  const main = (f) => {
    ctx.frameEye = f.eye; ctx.frameCullDist = f.cullDist; ctx.frameCullFog = f.cullFog;
    LS.viewOf(ctx._lodView, f.proj, 360);
    ctx.cullPass(batch, ctx.Frustum.makeFrustumPlanes(f.viewProj));
    return calls.at(-1);
  };
  const mirror = (f) => {
    ctx._mirActive = true; ctx._mirEye = f.eye; ctx._mirCull = f.cullDist; ctx._mirFog = f.cullFog; ctx._mirRenders++;
    try { ctx.cullPass(batch, ctx.Frustum.makeFrustumPlanes(f.viewProj)); } finally { ctx._mirActive = false; }
    return calls.at(-1);
  };
  return { batch, main, mirror };
}

for (const perPass of [true, false]) {
  const where = perPass ? "desktop (the mirror's own view batch)" : "mobile (the main batch)";
  test(`TLX mirror pass, ${where}: banded, with its own band history`, () => {
    const { batch, main, mirror } = tlxMirRig({ perPass });
    const m = main(MAIN_A);
    assert.equal(m.lod, batch.lod, "the main pass culls with the batch's own lod");
    assert.ok(m.view && m.view.hPx > 0);
    const r = mirror(MIRROR);
    assert.equal(!!batch._mir, perPass, "desktop culls the mirror's view batch");
    if (perPass) assert.equal(batch._mir.lod, batch.lod, "the view batch carries the batch's lod");
    assert.equal(r.view, null, "the mirror passes no main-view px");
    assert.equal(r.lod, batch.lod.views.mirror, "the mirror culls with forView's keyed history");
    assert.ok(r.ids.length > 0, "the mirror still draws trees");
    assert.equal(main(MAIN_B).lod, batch.lod, "the main view is restored after the mirror");
  });

  test(`TLX, ${where}: an interleaved mirror pass leaves the main band history and next pick unchanged`, () => {
    const solo = tlxMirRig({ perPass });
    solo.main(MAIN_A);
    const want = solo.main(MAIN_B).ids;
    const wantPrev = Array.from(solo.batch.lod.prev);
    const mixed = tlxMirRig({ perPass });
    mixed.main(MAIN_A);
    const prevA = Array.from(mixed.batch.lod.prev), stamp = mixed.batch.lod.share.stamp;
    mixed.mirror(MIRROR);
    assert.deepEqual(Array.from(mixed.batch.lod.prev), prevA, "the mirror wrote none of the main view's prev");
    assert.equal(mixed.batch.lod.share.stamp, stamp, "nor re-stamped the main view's share");
    assert.deepEqual(mixed.main(MAIN_B).ids, want, "the main pick matches a run with no mirror");
    assert.deepEqual(Array.from(mixed.batch.lod.prev), wantPrev);
  });
}

// ---- #10469 member 1: the shadow pass casts one of a fine/coarse tree twin pair -----------------------------------
// A shadow cull has no eye, so select() applies no bands: the real GLX and TLX cullInstances keep every in-frustum
// cell of BOTH twins (pine_lod0 and its pine_lod1, same placements). The real _castPropBatchesShadow (lifted from
// js/render/shared/shadow-pass.js) therefore skips the coarse twin (its lod band range starts past band 0).
function twinPair(backend) {
  if (backend === "GLX") {
    const h = bootGlx(), mk = () => h.GLX.createInstancedBatch(BOX, mirRow(), null, { cellSize: 8, radius: 4 });
    return { LS: h.sandbox.LodSelect, cull: h.GLX.cullInstances, planesOf: h.GLX.makeFrustumPlanes, fine: mk(), coarse: mk(), plain: mk(), crowd: mk() };
  }
  const { ctx, batch } = tlxRig({}, { m: mirRow(), cellSize: 8 });
  const mk = () => { const m = mirRow(); return { instances: MIR_N, visible: MIR_N, imesh: {}, srcMatrices: m, srcColors: null,
    packMatrices: new Float32Array(m.length), packColors: null, cells: ctx.Frustum.bucketInstances(m, MIR_N, BOX.pos, 8, 4) }; };
  return { LS: ctx.LodSelect, cull: ctx.cull, planesOf: ctx.Frustum.makeFrustumPlanes, fine: batch, coarse: mk(), plain: mk(), crowd: mk() };
}
for (const backend of ["GLX", "TLX"]) {
  test(`${backend} shadow pass: a fine/coarse tree twin pair casts only the fine batch (#10469); a crowd batch casts nothing (#13714)`, () => {
    const r = twinPair(backend);
    const spec = (model, x) => ({ lod: { model, count: MIR_N, level: 1, ...x } });
    assert.equal(r.LS.attachOpts(r.fine, spec("mesh:pine_lod0", { twin: true })), "tree");
    assert.equal(r.LS.attachOpts(r.coarse, spec("mesh:pine_lod1", { coarse: true })), "tree");
    assert.equal(r.LS.attachOpts(r.crowd, { lod: { model: "crowd-fig|0|1|1|0", count: MIR_N, level: 2 } }), "crowd");
    const planes = r.planesOf(MAIN_A.viewProj);
    const fineN = r.cull(r.fine, planes, { upload: false }), coarseN = r.cull(r.coarse, planes, { upload: false });
    assert.ok(fineN > 0 && coarseN === fineN, `the shadow cull itself keeps both twins' cells: ${fineN}/${coarseN}`);

    const sp = fs.readFileSync(path.join(ROOT, "js/render/shared/shadow-pass.js"), "utf8");
    const casts = [];
    const ctx = vm.createContext({ LodSelect: r.LS,
      _shPlanes: [0, 0, 0, 0, 0, 0].map(() => new Float32Array(4)), CULL_NO_UPLOAD: { upload: false }, CULL_NO_UPLOAD_REACH: { upload: false, reach: [0, 0, 0, 0] },
      G: { track: { meshes: { propBatches: [r.fine, r.coarse, r.plain, r.crowd] } }, gfx: {
        shadowCullVP: MAIN_A.viewProj, makeFrustumPlanes: r.planesOf, cullInstances: r.cull,
        castShadowInstanced: (b, n) => casts.push({ b, n }) } } });
    vm.runInContext(fnSource(sp, "function _castPropBatchesShadow(reach) {") + "\nthis.cast = _castPropBatchesShadow;", ctx,
      { filename: absSrc("js/render/shared/shadow-pass.js") });
    ctx.cast(false);
    assert.deepEqual(casts.map((c) => c.b === r.fine ? "fine" : c.b === r.plain ? "plain" : "coarse"), ["fine", "plain"],
      "the coarse twin and the crowd figures cast nothing; an unbanded batch still casts");
    assert.equal(casts[0].n, fineN);
    casts.length = 0;
    ctx.G.gfx.cullInstances = null;   // the unculled fallback skips the coarse twin too
    ctx.cast(false);
    assert.deepEqual(casts.map((c) => c.b), [r.fine, r.plain]);
    casts.length = 0;
    ctx.LodSelect = undefined;   // no LodSelect: only the coarse-twin skip
    ctx.cast(false);
    assert.deepEqual(casts.map((c) => c.b), [r.fine, r.plain, r.crowd]);
  });
}

// ---- #10469 member 2: the unchanged-view early-out keys on the LOD view, not reach alone ---------------------------
// A render-scale or DPR change keeps the aspect, so the projection and the frustum planes are unchanged; only the
// drawing-buffer height (_lodView.hPx) moves. The early-out must re-pick: half the height halves every cell's px.
for (const backend of ["GLX", "TLX"]) {
  test(`${backend} a canvas-height change under identical planes re-picks the banded cells (#10469)`, () => {
    const f = framePath(0);
    let batch, cull, setH;
    if (backend === "TLX") {
      let ctx;
      ({ ctx, batch } = tlxRig({}));
      ctx.frameEye = f.eye;
      Object.assign(ctx._lodView, { hPx: ctx.LodSelect.REF.hPx, tanHalf: ctx.LodSelect.REF.tanHalf });
      const planes = ctx.Frustum.makeFrustumPlanes(f.viewProj);
      cull = () => ctx.cull(batch, planes);
      setH = (hPx) => { ctx._lodView.hPx = hPx; };
    } else {
      const h = bootGlx();
      batch = h.GLX.createInstancedBatch(BOX, instances(), null, { cellSize: 72, radius: 4 });
      const planes = h.GLX.makeFrustumPlanes(f.viewProj);
      setH = (hPx) => { h.canvas.height = hPx; h.GLX.begin(h.frame(f)); };
      setH(h.sandbox.LodSelect.REF.hPx);
      cull = () => h.GLX.cullInstances(batch, planes);
    }
    const ref = 393 * 3;
    const px = 6 * ref / (2 * Math.tan(Math.PI / 6) * 400);   // LodSelect.fromMetres(6, 400)
    batch.lod = { r: 6, bands: [{ band: "near", px }, { band: "far", px: 0 }], band: 0, prev: new Int8Array(batch.cells.length).fill(-1) };
    const full = cull();
    assert.ok(full > 0);
    assert.equal(cull(), full, "an unchanged view is the same pick");
    setH(Math.round(ref / 2));
    const half = cull();
    assert.ok(half < full, `half the canvas height draws fewer near-band cells: ${half} < ${full}`);
    setH(ref);
    const back = cull();
    assert.ok(back > half, `back to the full height re-picks finer (within the +-10 % hysteresis): ${back} > ${half}`);
  });
}

test("crowd batches with the same first placement do not share other cells' bands", () => {
  const { LodSelect } = loadPure();
  const draw = (x) => {
    const srcMatrices = new Float32Array(32);
    srcMatrices[28] = x;
    const cells = [0, x].map((d) => ({ mn: [d, 0, 0], mx: [d + 1, 1, 1] }));
    const batch = { cells, srcMatrices };
    LodSelect.attachOpts(batch, { lod: { model: "crowd-fig|0|0", level: 2, count: 2, twin: false } });
    return LodSelect.select(null, cells, new Int32Array(2), () => true, [0, 0, 0], 0, null, batch.lod);
  };
  assert.equal(draw(100), 2);
  assert.equal(draw(400), 1, "the rebuilt stand's distant figure is culled");
});

test("the tinted and fixed crowd batches own their history after pairing", () => {
  const { LodSelect } = loadPure();
  const reg = new Map(), matrices = instances();
  function attach(model) {
    const batch = { cells: [{}] };
    LodSelect.attach(batch, rec(model, matrices), 2, reg);
    return batch.lod.share;
  }
  const tinted = attach("crowd-fig|0|0");
  assert.equal(attach("crowd-fig|fixed|abc"), tinted);
  assert.equal(reg.size, 0, "no page reference after pairing");
  const fixed = attach("crowd-fig|fixed|abc");
  assert.notEqual(fixed, tinted);
  assert.equal(attach("crowd-fig|0|0"), fixed);
});

// ---- #14259 L1 / L2: the twin cull runs once per cell; the band tally folds once per select ------------------------
test("tree twins share one frustum + radial verdict per cell: one aabbInFrustum per cell across the pair (#14259 L1)", () => {
  const { Frustum, LodSelect } = loadPure();
  const m = instances(), reg = new Map();
  const B1 = { ...BOX, pos: BOX.pos.map((v, i) => (i % 3 === 1 ? v : v * 0.75)) };
  const a = { cells: Frustum.bucketInstances(m, N, BOX.pos, 72, 4) }, b = { cells: Frustum.bucketInstances(m, N, B1.pos, 72, 3) };
  LodSelect.attach(a, rec("mesh:pine_lod0", m), 1, reg);
  LodSelect.attach(b, rec("mesh:pine_lod1", m), 1, reg);
  let calls = 0;
  const counted = (p, mn, mx) => { calls++; return Frustum.aabbInFrustum(p, mn, mx); };
  const ka = new Int32Array(a.cells.length), kb = new Int32Array(b.cells.length), own = new Int32Array(a.cells.length);
  for (let i = 0; i < FRAMES; i++) {
    const f = framePath(i), planes = Frustum.makeFrustumPlanes(f.viewProj);
    const [x, y, kx, ky] = i % 2 ? [b, a, kb, ka] : [a, b, ka, kb];
    calls = 0;
    const nx = LodSelect.select(planes, x.cells, kx, counted, f.eye, f.cullDist, f.cullFog, x.lod);
    const ny = LodSelect.select(planes, y.cells, ky, counted, f.eye, f.cullDist, f.cullFog, y.lod);
    assert.equal(calls, a.cells.length, `frame ${i}: cells.length tests, not 2 x cells.length`);
    // Whichever twin culls first, neither drops a cell its OWN box keeps in its band range (the union box is conservative).
    for (const [t, ks, n] of [[x, kx, nx], [y, ky, ny]]) {
      const drawn = new Set(ks.subarray(0, n));
      const no = LodSelect.select(planes, t.cells, own, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog);
      for (const c of own.subarray(0, no)) {
        const band = t.lod.share.prev[c];
        if (band >= t.lod.band && band <= t.lod.bandTo) assert.ok(drawn.has(c), `frame ${i}: cell ${c} dropped by the ${t.lod.band ? "lod1" : "lod0"} twin`);
      }
    }
  }
  // A new view (same eye, other planes) re-tests; the same view again does not.
  const f = framePath(3), planes = Frustum.makeFrustumPlanes(f.viewProj);
  LodSelect.select(planes, a.cells, ka, counted, f.eye, f.cullDist, f.cullFog, a.lod);
  calls = 0;
  LodSelect.select(planes, b.cells, kb, counted, f.eye, f.cullDist, f.cullFog, b.lod);
  assert.equal(calls, 0, "the second twin reuses the verdict");
  const g = framePath(9);
  LodSelect.select(Frustum.makeFrustumPlanes(g.viewProj), b.cells, kb, counted, f.eye, f.cullDist, f.cullFog, b.lod);
  assert.equal(calls, b.cells.length, "new planes re-test every cell");
});

test("band histogram over the path equals one count per in-view cell of its band (#14259 L2)", () => {
  const { Frustum, LodSelect } = loadPure();
  const cells = cellsOf(Frustum), tree = LodSelect.KINDS.tree;
  const lod = { kind: tree.name, r: tree.r, bands: tree.bands, band: 0, bandTo: 1, prev: new Int8Array(cells.length).fill(-1) };
  const ks = new Int32Array(cells.length), plain = new Int32Array(cells.length);
  LodSelect.histogram(true);
  const expect = {};
  for (let i = 0; i < FRAMES; i++) {
    const f = framePath(i), planes = Frustum.makeFrustumPlanes(f.viewProj);
    const n = LodSelect.select(planes, cells, ks, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog, lod);
    const np = LodSelect.select(planes, cells, plain, Frustum.aabbInFrustum, f.eye, f.cullDist, f.cullFog);
    let inRange = 0;
    for (const c of plain.subarray(0, np)) {
      const key = tree.bands[lod.prev[c]].band;
      expect[key] = (expect[key] || 0) + 1;
      if (lod.prev[c] <= 1) inRange++;
    }
    assert.equal(n, inRange, `frame ${i}: kN is the in-view cells of bands 0..1`);
  }
  assert.ok(Object.keys(expect).length > 1, "the path crosses a band edge");
  assert.deepEqual({ ...LodSelect.histogram(true) }, expect);
});
