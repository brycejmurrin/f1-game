// #8030 / #7686 m1–m2. Pack meshes already instance only when (n-1)*verts
// clears MODEL_INST_MIN_SAVED. Graph models withheld every full placement
// (skipFuse) and so minted a batch for one or two copies of a small model.
// foldSmall runs once the placement count is known and replays the batches
// under that line back into the soup. meshCensus is the count flushModels
// uses so meshModel's compacted copy is built only for keys that instance.
//
// Run: node --test tests/unit/scenery-inst-min-saving.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// The same line build-props passes to foldSmall (MODEL_INST_MIN_SAVED).
const MIN = 1024;

function load() {
  const sandbox = {
    Math, Array, Object, JSON, Number, Infinity, isFinite, console,
    Uint8Array, Int32Array, Float32Array, Uint32Array,
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  seedLog(ctx);
  for (const rel of ["js/track/core/geom.js", "js/track/scenery/graph.js", "js/track/scenery/geo-buffers.js", "js/track/scenery/models.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var");
    vm.runInContext(src, ctx, { filename: absSrc(rel) });
  }
  return ctx;
}

const { TrackGraph, TrackGeom } = load();
const RAW = TrackGeom;
const buf = () => ({ pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 });
const AT = (o) => ({ o, r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] });
function emitter() {
  const wrap = (fn) => (out, ...args) => {
    if (out && (out._dryRun || out._absorbOnly)) return true;
    fn(out, ...args);
    return true;
  };
  return {
    addBox: wrap(RAW.addBox), addPrism: wrap(RAW.addPrism), addPyramid: wrap(RAW.addPyramid),
    addCyl: wrap(RAW.addCyl), addCone: wrap(RAW.addCone), addFrustum: wrap(RAW.addFrustum),
  };
}
const BOX = (rec) => rec.box([0, 0.5, 0], [1, 1, 1], [1, 0, 0]);

function place(n, prefer) {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  if (prefer) out._preferInstance = true;
  for (let i = 0; i < n; i++) g.instance("box", AT([i * 3, 0, 0]), BOX, { kind: "box" }, emitter(), out);
  return { g, out };
}

test("meshCensus counts referenced verts and matches the compacted mesh", () => {
  const g = TrackGraph.create({ raw: RAW });
  const mesh = {
    pos: [0, 0, 0, 1, 0, 0, 0, 1, 0, 9, 9, 9],
    nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    col: [1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1],
    mat: [3, 3, 3, 9],
    idx: [0, 1, 2],
  };
  const c = g.meshCensus(mesh);
  assert.equal(c.verts, 3, "the unreferenced fourth vertex is not part of the saving count");
  assert.equal(c.tris, 1);
  assert.equal(g.meshes.size, 0, "counting must not register a model");
  const m = g.meshModel("k", mesh, null);
  assert.equal(m.verts, c.verts);
  assert.equal(m.tris, c.tris);
  assert.equal(m.geo.pos.length / 3, 3);
  assert.equal(g.meshCensus(mesh).verts, g.meshModel("k", mesh, null).verts, "a second call reuses the registered model");
});

test("a graph batch under the saving line folds back into the soup", () => {
  const small = place(2, true);
  assert.equal(small.out.pos.length, 0, "skipFuse still withholds until foldSmall");
  const fused = place(2, false);
  const n = small.g.foldSmall(() => emitter(), small.out, MIN);
  assert.equal(n, 2);
  assert.deepEqual(small.out.pos, fused.out.pos);
  assert.deepEqual(small.out.nrm, fused.out.nrm);
  assert.deepEqual(small.out.col, fused.out.col);
  assert.deepEqual(small.out.idx, fused.out.idx);
  assert.deepEqual(small.out.mat, fused.out.mat);
  assert.equal(small.g.batches({ instancedOnly: true }).batches.length, 0);
  assert.equal(small.g.foldSmall(() => emitter(), small.out, MIN), 0, "a second fold must not write the triangles again");
  assert.equal(small.out.pos.length, fused.out.pos.length);
});

test("a graph batch that clears the saving line stays instanced", () => {
  const probe = place(1, false);
  const verts = probe.out.pos.length / 3;
  assert.ok(verts > 0);
  const nKeep = Math.ceil(MIN / verts) + 1;
  assert.ok((nKeep - 1) * verts >= MIN);
  const big = place(nKeep, true);
  assert.equal(big.g.foldSmall(() => emitter(), big.out, MIN), 0);
  assert.equal(big.out.pos.length, 0, "a saving batch must not fall back into the soup");
  const { batches } = big.g.batches({ instancedOnly: true });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].count, nKeep);
});

test("pine and marshalPost under the saving line stay instance batches", () => {
  for (const kind of ["pine", "marshalPost"]) {
    const g = TrackGraph.create({ raw: RAW });
    const out = buf();
    out._preferInstance = true;
    const at = (x) => g.instance(kind + "|a", AT([x, 0, 0]), BOX, { kind }, emitter(), out);
    at(0);
    at(4);
    assert.equal(out.pos.length, 0, kind + ": skipFuse withholds the placement");
    assert.equal(g.foldSmall(() => emitter(), out, MIN), 0, kind);
    assert.equal(out.pos.length, 0, kind + ": folding a short run would grow the authored soup");
    const { batches } = g.batches({ instancedOnly: true });
    assert.equal(batches.length, 1, kind);
    assert.equal(batches[0].count, 2, kind);
  }
});

test("one placement never clears the saving line", () => {
  const one = place(1, true);
  assert.equal(one.g.foldSmall(() => emitter(), one.out, MIN), 1);
  assert.equal(one.out.pos.length, place(1, false).out.pos.length);
  assert.equal(one.g.batches({ instancedOnly: true }).batches.length, 0);
});

test("an already-fused placement is not written again", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  out._preferInstance = true;
  g.instance("mast", Object.assign(AT([0, 0, 0]), { s: [1, 1, 3] }),
    (rec) => rec.cyl([0, 0, 0], 1, 4, [1, 1, 1], 6), { kind: "m" }, emitter(), out);
  const before = out.pos.length;
  assert.ok(before > 0, "non-uniform radial geometry fuses at placement time");
  assert.equal(g.foldSmall(() => emitter(), out, MIN), 0);
  assert.equal(out.pos.length, before);
});
