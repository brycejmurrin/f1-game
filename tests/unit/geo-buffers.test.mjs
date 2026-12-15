// Pin the geometry-buffer toolkit and the one typedRibbon (#7927 m3a, #7668 rows 6 and 19).
// Passes on the tip (TrackModels holds the toolkit; build-worker.js holds typedRibbon) and after
// the carve (TrackGeoBuffers holds both; TrackModels forwards the toolkit). m3b adds
// normaliseOverhead and pitClear to that export list (#7668 rows 11 and 8).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
const GEO = "js/track/scenery/geo-buffers.js";
const MODELS = "js/track/scenery/models.js";
const WORKER = "js/track/build-worker.js";
const TRACKS = "js/track/tracks.js";

const EXPORTS = [
  "HI_NEAR", "cPost", "create", "drapeKit", "drapeNearestNode", "drapeQuantNormal", "lightMesh", "lightPrimitive",
  "lightRecords", "normaliseOverhead", "pitClear", "propsHi", "scratch", "sealGeometry",
  "setDrapeCellTap", "validateGeometry", "wBeam",
];

function run(ctx, rel) {
  const source = fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var");
  vm.runInContext(source, ctx, { filename: absSrc(rel) });
}

function loadModels() {
  const sandbox = {
    console, Math, Array, Object, Number, Float32Array, Float64Array, Uint32Array, ArrayBuffer, Map, Set,
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  run(ctx, "js/core/log.js");
  run(ctx, "js/core/mat4.js");
  run(ctx, "js/track/core/geom.js");
  if (fs.existsSync(path.join(ROOT, GEO))) run(ctx, GEO);
  run(ctx, MODELS);
  return sandbox.TrackModels;
}

// Before the carve the worker keeps a local function. After, one TrackGeoBuffers.typedRibbon
// serves the worker (every channel) and the main-thread drop (pos and idx only).
function loadTypedRibbon() {
  if (fs.existsSync(path.join(ROOT, GEO))) {
    const sandbox = { Math, Array, Float32Array, Float64Array, Uint32Array };
    sandbox.window = sandbox;
    const ctx = vm.createContext(sandbox);
    run(ctx, GEO);
    return sandbox.TrackGeoBuffers.typedRibbon;
  }
  const src = fs.readFileSync(path.join(ROOT, WORKER), "utf8");
  const start = src.indexOf("const isU32");
  const end = src.indexOf("// Every mesh the reply carries");
  assert.ok(start >= 0 && end > start, "worker typedRibbon slice");
  const ctx = vm.createContext({ Math, Array, Float64Array, Uint32Array });
  vm.runInContext(src.slice(start, end) + "\nthis.typedRibbon = typedRibbon;", ctx, { filename: absSrc(WORKER) });
  return ctx.typedRibbon;
}

test("TrackModels' export list stays the catalogue plus the geometry helpers", () => {
  const keys = Object.keys(loadModels()).sort();
  assert.deepEqual(keys, [...EXPORTS].sort());
});

// drapeKit's foreign-node test (#12403): an integer-keyed 24 m grid, empty
// cells read a shared array. Pinned on a small grid against brute force, across
// cell edges, negative coordinates and the R cap (nothing within R returns R).
test("drapeNearestNode returns the nearest node within R, else R", () => {
  const TM = loadModels();
  const px = [0, 23.9, 24, -0.1, -48, 100, 5, -30];
  const pz = [0, 0, 24, -0.1, 30, -100, 47.9, -70];
  const nn = TM.drapeNearestNode(px.length, px, pz);
  const brute = (x, z, R) => {
    let best = R * R;
    for (let i = 0; i < px.length; i++) best = Math.min(best, (px[i] - x) ** 2 + (pz[i] - z) ** 2);
    return Math.sqrt(best);
  };
  assert.equal(nn(0, 0, 10), 0, "a node exactly at the query");
  assert.ok(Math.abs(nn(12, 0, 20) - 11.9) < 1e-9, "the nearer of two nodes either side of a cell edge");
  assert.equal(nn(-47, 31, 5), Math.SQRT2, "a node in a negative cell");
  assert.equal(nn(300, 300, 7), 7, "nothing within R returns R");
  assert.equal(nn(100, -95, 4), 4, "a node just past R is not seen");
  for (const [x, z, R] of [[1, 1, 30], [-20, -50, 40], [60, -60, 80], [3, 40, 12], [-0.05, -0.05, 1]]) {
    assert.equal(nn(x, z, R), brute(x, z, R), `(${x}, ${z}, R ${R})`);
  }
});

test("validateGeometry accepts a finite mesh and names the layout it rejects", () => {
  const TM = loadModels();
  const ok = TM.validateGeometry({
    pos: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0],
    col: [1, 1, 1, 1, 1, 1, 1, 1, 1],
    idx: [0, 1, 2],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.vertices, 3);
  assert.equal(ok.indices, 3);
  assert.equal(TM.validateGeometry({ pos: [0, 0], idx: [] }).reason, "invalid position layout");
  assert.equal(TM.validateGeometry({ pos: [0, NaN, 0], idx: [0] }).reason, "non-finite position");
  assert.equal(TM.validateGeometry({
    pos: [0, 0, 0], nrm: [0, 1], idx: [0],
  }).reason, "invalid or non-finite normal");
  assert.equal(TM.validateGeometry({
    pos: [0, 0, 0], col: [1, Infinity, 1], idx: [0],
  }).reason, "invalid or non-finite color");
  assert.equal(TM.validateGeometry({ pos: [0, 0, 0] }).reason, "invalid index");
  assert.equal(TM.validateGeometry({ pos: [0, 0, 0], idx: [-1] }).reason, "invalid index");
  assert.equal(TM.validateGeometry({ pos: [0, 0, 0], idx: [1.5] }).reason, "invalid index");
  assert.equal(TM.validateGeometry({ pos: [0, 0, 0], idx: [1] }).reason, "invalid index");
  const u32 = new Uint32Array([4]);
  assert.equal(TM.validateGeometry({ pos: [0, 0, 0], idx: u32 }).reason, "invalid index");
  assert.equal(TM.validateGeometry({ pos: [0, 0, 0], idx: new Uint32Array([0]) }).ok, true);
});

test("sealGeometry trims accumulators: f64 pos and mat, f32 col, u32 idx", () => {
  const TM = loadModels();
  const acc = TM.scratch(2);
  const precise = 1 + 2 ** -40;
  acc.pos.push(0, precise, -0);
  acc.nrm.push(0, 1, 0);
  acc.col.push(0.5, 0, 1);
  acc.mat.push(15.125);
  acc.idx.push(0);
  const sealed = TM.sealGeometry(acc);
  assert.ok(sealed.pos instanceof Float64Array);
  assert.equal(sealed.pos.length, 3);
  assert.equal(sealed.pos[1], precise);
  assert.ok(sealed.nrm instanceof Float64Array);
  assert.ok(sealed.mat instanceof Float64Array);
  assert.equal(sealed.mat[0], 15.125);
  assert.ok(sealed.col instanceof Float32Array);
  assert.equal(sealed.col.length, 3);
  assert.equal(sealed.col[0], 0.5);
  assert.ok(sealed.idx instanceof Uint32Array);
  assert.deepEqual(Array.from(sealed.idx), [0]);
  assert.equal(TM.validateGeometry(sealed).ok, true);
});

test("typedRibbon round-trips Float64 and Uint32, and a non-u32 idx stays plain", () => {
  const typedRibbon = loadTypedRibbon();
  const precise = 1 + 2 ** -40;
  const geo = {
    pos: [precise, -0, 2],
    nrm: [0, 1, 0],
    idx: [0, 1, 4294967295],
  };
  typedRibbon(geo);
  assert.ok(geo.pos instanceof Float64Array);
  assert.equal(geo.pos[0], precise);
  assert.equal(geo.pos[1], -0);
  assert.ok(geo.idx instanceof Uint32Array);
  assert.deepEqual(Array.from(geo.idx), [0, 1, 4294967295]);

  const bad = { pos: [1, "2", 3], idx: [0, -1, 2] };
  typedRibbon(bad);
  assert.ok(Array.isArray(bad.pos) && !(bad.pos instanceof Float64Array));
  assert.ok(Array.isArray(bad.idx) && !(bad.idx instanceof Uint32Array));
  assert.deepEqual(bad.idx, [0, -1, 2]);

  const wide = { idx: [0, 4294967296] };
  typedRibbon(wide);
  assert.ok(!(wide.idx instanceof Uint32Array));
  const frac = { idx: [0, 1.5] };
  typedRibbon(frac);
  assert.ok(!(frac.idx instanceof Uint32Array));
  assert.equal(typedRibbon(null), undefined);
});

test("one typedRibbon: the worker's local function, or the shared helper both call sites use", () => {
  const worker = fs.readFileSync(path.join(ROOT, WORKER), "utf8");
  const tracks = fs.readFileSync(path.join(ROOT, TRACKS), "utf8");
  const local = /function typedRibbon\(/.test(worker);
  const shared = worker.includes("TrackGeoBuffers.typedRibbon(")
    && tracks.includes('TrackGeoBuffers.typedRibbon(geo, ["pos", "idx"])');
  assert.ok(local !== shared, "exactly one home: the worker function before the carve, the shared helper after");
  if (shared) assert.equal(local, false);
});
