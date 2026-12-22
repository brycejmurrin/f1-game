// M-3b (#1647): drop road/terrain nrm/col/mat once both ribbon GPU copies exist; #13902 m1: free the fused copy.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));

const gfx = {
  mobileTier: false,
  chunkedTrackCoords: true,
  createMesh(g) { return { __tlx: true, geo: g, count: g.idx?.length || 0 }; },
  createChunkedMesh(g) {
    return { __tlx: true, chunked: true, chunks: [{ geo: {} }], count: g.idx?.length || 0 };
  },
  createInstancedBatch(g, m) { return { instances: (m.length / 16) | 0, geo: g }; },
  freeInstancedBatch() {},
};

test("player build with chunkRibbons drops ribbon CPU channels after upload", () => {
  const T = buildContext(null, { quiet: true });
  const tr = T.build(T.LIST.find((d) => d.id === "monza"), { gfx, retainGraph: false, chunkRibbons: true });
  assert.ok(tr.meshes.roadChunked && tr.meshes.terrainChunked);
  assert.equal(tr.roadGeo.nrm, null);
  assert.equal(tr.roadGeo.col, null);
  // pos/idx stay for debris, groundY and terrainY, re-typed like the worker's post (#3113 F7).
  for (const g of [tr.roadGeo, tr.terrainGeo]) assert.ok(g.pos instanceof Float64Array && g.idx instanceof Uint32Array);
  assert.equal(tr.terrainGeo.mat, null);
});

test("unchunked build keeps channels for a later quality-recovery chunk", () => {
  const T = buildContext(null, { quiet: true });
  const tr = T.build(T.LIST.find((d) => d.id === "monza"), { gfx, retainGraph: false, chunkRibbons: false });
  assert.ok(Array.isArray(tr.roadGeo.nrm));
  assert.ok(Array.isArray(tr.terrainGeo.col));
});

test("debris trimesh still builds from pos+idx after drop", () => {
  const T = buildContext(null, { quiet: true });
  const tr = T.build(T.LIST.find((d) => d.id === "monaco"), { gfx, retainGraph: false, chunkRibbons: true });
  assert.ok(tr.roadGeo.pos.length > 0 && tr.roadGeo.idx.length > 0);
  const pos = new Float32Array(tr.roadGeo.pos);
  const idx = new Uint32Array(tr.roadGeo.idx);
  assert.equal(pos.length % 3, 0);
  assert.ok(idx.length >= 3);
});

// #13902 m1: a governor shed after a fused (chunkRibbons:false) build lazily chunks the ribbons in drawWorldMeshes;
// the fused road + terrain are freed then, not left resident until Tracks.free.
function drawOnce(tr, createChunkedMesh, tier = 2, base = gfx) {
  const fused = [tr.meshes.road, tr.meshes.terrain], freed = [], drawn = [];
  const g = { ...base, createChunkedMesh, freeMesh(h) { if (h) freed.push(h); },
    draw: (h) => drawn.push(["draw", h]), drawChunked: (h, _m, _o, asFused) => drawn.push(["drawChunked", h, asFused]) };
  const ctx = vm.createContext({
    Math, track: tr, gfx: g, hideMeshes: { props: true, gate: true, startline: true }, MAT_IDENT: [],
    LT: { roadRough: 1, surfDetail: 1, roadChunkLamps: 0, perChunkLights: 0 },
    PerfGov: { tier: () => tier, autoShed: () => 0 }, _perChunkOff: false,
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    _wmFloorN: {}, _wmFloorD: {}, _wmTerrainN: {}, _wmTerrainD: {}, _wmRoadWetN: {}, _wmRoadWetD: {}, _wmRoadDryN: {}, _wmRoadDryD: {},
  });
  vm.runInContext(symbolSource("function drawWorldMeshes("), ctx, { filename: absSrc(GAME_REL) });
  vm.runInContext("drawWorldMeshes({}, false, false, 0, false, null)", ctx);
  const ribbon = new Set([tr.meshes.roadChunked, tr.meshes.terrainChunked, ...fused]);
  return { freed, drawn: drawn.filter((d) => ribbon.has(d[1])), at: (t) => { tier = t; drawn.length = 0;
    vm.runInContext("drawWorldMeshes({}, false, false, 0, false, null)", ctx); return drawn.filter((d) => ribbon.has(d[1])); } };
}

test("tier shed after a fused build frees the fused road and terrain once chunked (#13902 m1)", () => {
  const T = buildContext(null, { quiet: true });
  const tr = T.build(T.LIST.find((d) => d.id === "monza"), { gfx, retainGraph: false, chunkRibbons: false });
  const road = tr.meshes.road, terrain = tr.meshes.terrain;
  assert.ok(road && terrain && tr.meshes.roadChunked === undefined && tr.meshes.terrainChunked === undefined);
  const { freed, drawn } = drawOnce(tr, gfx.createChunkedMesh);
  assert.deepEqual(freed, [terrain, road]);   // drawWorldMeshes draws terrain, then road
  assert.equal(tr.meshes.road, null);
  assert.equal(tr.meshes.terrain, null);
  assert.ok(tr.meshes.roadChunked.chunks.length && tr.meshes.terrainChunked.chunks.length);
  assert.deepEqual(drawn.map((d) => d[0]), ["drawChunked", "drawChunked"]);
  // Tracks.free then sees only the chunked handles.
  const freeMesh = [], freeChunked = [];
  T.free(tr, { freeMesh: (h) => h && freeMesh.push(h), freeChunkedMesh: (h) => h && freeChunked.push(h) });
  assert.deepEqual(freeMesh.filter((h) => h === road || h === terrain), []);
  assert.deepEqual(freeChunked.filter((h) => h === tr.meshes.roadChunked || h === tr.meshes.terrainChunked).length, 2);
});

test("an empty chunked build keeps the fused road and terrain drawing (#13902 m1)", () => {
  const T = buildContext(null, { quiet: true });
  const tr = T.build(T.LIST.find((d) => d.id === "monza"), { gfx, retainGraph: false, chunkRibbons: false });
  const road = tr.meshes.road, terrain = tr.meshes.terrain;
  const { freed, drawn } = drawOnce(tr, () => ({ chunks: [] }));
  assert.deepEqual(freed, []);
  assert.equal(tr.meshes.road, road);
  assert.equal(tr.meshes.terrain, terrain);
  assert.deepEqual(drawn, [["draw", terrain], ["draw", road]]);
});

// #14443: TLX (chunkedTrackCoords false) chunks the terrain at every tier; GLX/WGX and every road keep the tier key.
const tlxGfx = { ...gfx, chunkedTrackCoords: false };
const lowOpts = (g) => ({ gfx: g, retainGraph: false, chunkRibbons: false, chunkTerrain: g.chunkedTrackCoords === false });
const monza = (T) => T.LIST.find((d) => d.id === "monza");

test("a tier-4 TLX build chunks the terrain and leaves the road one mesh; GLX/WGX stay fused (#14443 m1)", () => {
  const T = buildContext(null, { quiet: true });
  const tr = T.build(monza(T), lowOpts(tlxGfx));
  assert.equal(tr.meshes.terrain, null);
  assert.ok(tr.meshes.terrainChunked.chunks.length);
  assert.ok(tr.meshes.road);
  assert.equal(tr.meshes.roadChunked, undefined);
  const gl = T.build(monza(T), lowOpts(gfx));
  assert.ok(gl.meshes.road && gl.meshes.terrain);
  assert.equal(gl.meshes.roadChunked, undefined);
  assert.equal(gl.meshes.terrainChunked, undefined);
});

test("chunkTerrain is part of the build memo key (#14443)", () => {
  const T = buildContext(null, { quiet: true });
  const key = (o) => T.build(monza(T), { ...lowOpts(tlxGfx), ...o })._buildMemoKey;
  const keys = [key({}), key({ chunkTerrain: false }), key({ chunkRibbons: true })];
  assert.equal(new Set(keys).size, 3, keys.join(" / "));
});

test("tier 4 -> 2 never chunks a TLX terrain mid-race, and the fused look ends there for good (#14443 m2)", () => {
  const T = buildContext(null, { quiet: true });
  const tr = T.build(monza(T), lowOpts(tlxGfx)), terrain = tr.meshes.terrainChunked, road = tr.meshes.road;
  const never = () => { throw new Error("createChunkedMesh inside a frame"); };
  const h = drawOnce(tr, never, 4, tlxGfx);
  assert.deepEqual(h.drawn, [["drawChunked", terrain, true], ["draw", road]]);
  assert.deepEqual(h.at(2), [["drawChunked", terrain, false], ["draw", road]]);
  assert.deepEqual(h.at(4), [["drawChunked", terrain, false], ["draw", road]], "a later shed keeps the chunked material: no second program swap");
  assert.deepEqual(h.freed, []);
});
