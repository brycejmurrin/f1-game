// terrain-y.test.mjs — Tracks.terrainY keeps real gaps and covers whole grid edges.
//
// Two defects (#1940): _triY accepted a barycentric slack of 1 %, which scales with
// the triangle (two 100 m rects 1 m apart read as one surface across the gap), and
// terrainGrid's ceil(width/24) cell count floored an exact maximum edge one cell
// past the grid (a covered [0,24]x[0,24] quad answered null at x=24 or z=24).
// Synthetic meshes drive the real sampler, so no circuit build is needed.
//
// Run: node --test tests/unit/terrain-y.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/lib/track-build-vm.cjs");
const T = buildContext().Tracks;

const quad = (x0, x1, z0, z1, y = 0) => ({ pos: [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], idx: [0, 1, 2, 0, 2, 3] });
const merge = (a, b) => ({ pos: [...a.pos, ...b.pos], idx: [...a.idx, ...b.idx.map((i) => i + a.pos.length / 3)] });
const at = (geo, x, z) => T.terrainY({ terrainGeo: geo }, x, z);

test("a 1 m gap between two 100 m rectangles is not terrain", () => {
  const geo = merge(quad(0, 100, 0, 100), quad(101, 201, 0, 100));
  for (const x of [100.25, 100.5, 100.75]) assert.equal(at(geo, x, 50), null, `x=${x}`);
  assert.equal(at(geo, 99.5, 50), 0);
  assert.equal(at(geo, 101.5, 50), 0);
});

test("the gap stays a gap at other scales", () => {
  for (const k of [0.1, 1, 10, 1000]) {
    const geo = merge(quad(0, 10 * k, 0, 10 * k), quad(10 * k + 1, 20 * k + 1, 0, 10 * k));
    assert.equal(at(geo, 10 * k + 0.5, 5 * k), null, `scale ${k}`);
  }
});

test("a shared edge stays covered", () => {
  const geo = merge(quad(0, 100, 0, 100, 3), quad(100, 200, 0, 100, 3));
  for (const x of [99.996, 100, 100.004, 50]) assert.equal(at(geo, x, 50), 3, `x=${x}`);
});

// TRI_EPS (tracks.js) decides these: the quads do NOT touch, so a probe in the
// sliver between them is covered only by the 1 cm slack. TRI_EPS = 0 answers null
// on the first loop; an over-wide slack answers 3 on the second.
test("a float-sized crack (5 mm) is covered, a 5 cm gap is not", () => {
  const crack = merge(quad(0, 100, 0, 100, 3), quad(100.005, 200, 0, 100, 3));
  for (const x of [100.001, 100.0025, 100.004]) assert.equal(at(crack, x, 50), 3, `crack x=${x}`);
  const gap = merge(quad(0, 100, 0, 100, 3), quad(100.05, 200, 0, 100, 3));
  assert.equal(at(gap, 100.025, 50), null, "5 cm gap is real");
});

test("exact maximum grid edges are covered; just beyond is not", () => {
  const geo = quad(0, 24, 0, 24, 7);
  for (const [x, z] of [[23.999, 12], [0, 12], [24, 12], [12, 24], [24, 24], [0, 0]]) assert.equal(at(geo, x, z), 7, `${x},${z}`);
  for (const [x, z] of [[24.5, 12], [12, 24.5], [-0.5, 12], [12, -0.5]]) assert.equal(at(geo, x, z), null, `${x},${z}`);
});

test("negative coordinates and non-cell-aligned extents", () => {
  const geo = quad(-50, 13.7, -30.2, 41, 2);
  for (const [x, z] of [[-50, -30.2], [13.7, 41], [13.7, 0], [-20, 41], [0, 0]]) assert.equal(at(geo, x, z), 2, `${x},${z}`);
  for (const [x, z] of [[13.8, 0], [0, 41.1], [-50.1, 0]]) assert.equal(at(geo, x, z), null, `${x},${z}`);
  const cells = quad(0, 48, 0, 48, 1);
  assert.equal(at(cells, 48, 48), 1);
  assert.equal(at(cells, 24, 24), 1);
});

test("a point inside a sloped triangle interpolates height", () => {
  const geo = { pos: [0, 0, 0, 10, 10, 0, 0, 0, 10], idx: [0, 1, 2] };
  assert.ok(Math.abs(at(geo, 5, 0) - 5) < 1e-9);
  assert.equal(at(geo, 9, 9), null);
});

test("the terrain grid packs unsigned triangle offsets and keeps empty-cell floors", () => {
  const geo = merge(quad(0, 8, 0, 4, 2), quad(24, 32, 8, 16, 7));
  const track = { terrainGeo: geo };
  assert.equal(T.terrainY(track, 4, 2), 2);
  const { start, list, lo } = track._terrGrid;
  assert.equal(start.constructor.name, "Int32Array");
  assert.equal(list.constructor.name, "Uint32Array");
  assert.equal(lo.constructor.name, "Float64Array");
  assert.deepEqual(Buffer.from(start.buffer), Buffer.from(Int32Array.of(0, 2, 4, 6, 8, 8, 8, 10, 12).buffer));
  assert.deepEqual(Buffer.from(list.buffer), Buffer.from(Uint32Array.of(0, 3, 0, 3, 6, 9, 6, 9, 6, 9, 6, 9).buffer));
  const low = 2 - 1e-6, high = 7 - 1e-6;
  assert.deepEqual(Buffer.from(lo.buffer), Buffer.from(Float64Array.of(low, low, high, high, Infinity, Infinity, high, high).buffer));
});

// propTop/instTop (tracks.js) skip terrainY wherever y - lo[cell] cannot beat the
// best so far, so lo must sit under EVERY height terrainY returns in that cell —
// including the up-to-TRI_EPS extrapolation past a steep triangle's edge.
test("terrainGrid's per-cell floor lies under every terrainY answer", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const N = 12, S = 9, pos = [], idx = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) pos.push(i * S + (rnd() - 0.5) * 6, (rnd() - 0.5) * 80, j * S + (rnd() - 0.5) * 6);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const track = { terrainGeo: { pos, idx } };
  let probes = 0;
  for (let n = 0; n < 20000; n++) {
    // Half the probes on a triangle edge pushed 0-1.2 cm outward, where the slack extrapolates.
    let x = rnd() * N * S, z = rnd() * N * S;
    if (n & 1) {
      const t = 3 * Math.floor(rnd() * idx.length / 3), p = idx[t] * 3, q = idx[t + 1] * 3, f = rnd();
      const ex = pos[q] - pos[p], ez = pos[q + 2] - pos[p + 2], L = Math.hypot(ex, ez), o = (rnd() - 0.5) * 0.024;
      x = pos[p] + ex * f + (ez / L) * o; z = pos[p + 2] + ez * f - (ex / L) * o;
    }
    const y = T.terrainY(track, x, z);
    if (y == null) continue;
    const G = track._terrGrid;
    const i = Math.min(G.nx - 1, Math.max(0, Math.floor((x - G.mnx) / G.cell)));
    const k = Math.min(G.nz - 1, Math.max(0, Math.floor((z - G.mnz) / G.cell))) * G.nx + i;
    assert.ok(y >= G.lo[k], `terrainY ${y} at ${x},${z} under the cell floor ${G.lo[k]}`);
    probes++;
  }
  assert.ok(probes > 15000, "most probes hit terrain");
});

// The case the TRI_EPS term in the floor exists for: no neighbour covers the
// probe, so terrainY is the steep triangle's own extrapolation below its lowest
// vertex (y = 10x + 10z, probed 5 mm outside both edges at the origin: -0.1 m).
test("the floor covers a lone steep triangle's extrapolation past its lowest corner", () => {
  const track = { terrainGeo: { pos: [0, 0, 0, 5, 50, 0, 0, 50, 5], idx: [0, 1, 2] } };
  const y = T.terrainY(track, -0.005, -0.005);
  assert.ok(Math.abs(y + 0.1) < 1e-9, `extrapolated ${y}`);
  assert.ok(y >= track._terrGrid.lo[0], `floor ${track._terrGrid.lo[0]} over ${y}`);
});

// #3113 F7: a main-thread build leaves road/terrain pos/idx as push-grown plain
// arrays; once both ribbons are on the GPU they are re-typed like the worker's
// post (Float64Array / Uint32Array), and terrainY answers exactly as before.
test("dropRibbonCpuIfReady types a main-thread build's ribbon pos/idx", () => {
  const terrain = merge(quad(0, 100, 0, 100, 2), quad(100, 200, 0, 100, 5));
  const road = quad(10, 20, 10, 20, 1);
  const track = { terrainGeo: terrain, roadGeo: road, meshes: { roadChunked: { chunks: [1] }, terrainChunked: { chunks: [1] } } };
  const before = [[50, 50], [150, 50], [100, 50], [250, 50]].map(([x, z]) => T.terrainY(track, x, z));
  T.dropRibbonCpuIfReady(track);
  assert.ok(track._ribbonCpuDropped, "dropped");
  for (const g of [track.terrainGeo, track.roadGeo]) {
    assert.ok(g.pos instanceof Float64Array, "pos typed");
    assert.ok(g.idx instanceof Uint32Array, "idx typed");
  }
  assert.deepEqual([[50, 50], [150, 50], [100, 50], [250, 50]].map(([x, z]) => T.terrainY(track, x, z)), before);
});

test("TrackTerrainQuery exports exactly terrainY, propTop, instTop, retainGrid (#12402, #15008)", () => {
  const Q = buildContext().sandbox.TrackTerrainQuery;
  assert.ok(Q, "TrackTerrainQuery is a sandbox global");
  assert.deepEqual(Object.keys(Q).sort(), ["instTop", "propTop", "retainGrid", "terrainY"]);
});

// #15008 X2: the live track owns its grid; Tracks.free hands it to the memo, a return takes it back.
const memoTrack = (key, geo) => ({ terrainGeo: geo, _buildMemoKey: key, _buildMemoCache: true, meshes: {} });
const noGfx = { freeMesh() {} };

test("grid memo: a freed circuit's own arrays come back on return, uncopied; a live one is not in the memo", () => {
  const C = buildContext().Tracks, geoA = quad(0, 100, 0, 100, 3), geoB = quad(0, 60, 0, 60, 5);
  const a = memoTrack("A", geoA);
  assert.equal(C.terrainY(a, 50, 50), 3);
  const twin = memoTrack("A", geoA);
  C.terrainY(twin, 50, 50);
  assert.notEqual(twin._terrGrid.list, a._terrGrid.list, "nothing is kept while A is live");
  C.free(a, noGfx);
  const b = memoTrack("B", geoB);
  assert.equal(C.terrainY(b, 30, 30), 5);
  C.free(b, noGfx);   // the last freed circuit is the one kept
  const b2 = memoTrack("B", quad(0, 60, 0, 60, 5));
  assert.equal(C.terrainY(b2, 30, 30), 5);
  for (const k of ["start", "list", "lo"]) assert.equal(b2._terrGrid[k], b._terrGrid[k], `${k} is handed over, not copied`);
  assert.equal(b2._terrGrid.geo, b2.terrainGeo, "bound to the new track's terrain");
  const b3 = memoTrack("B", geoB);
  C.terrainY(b3, 30, 30);
  assert.notEqual(b3._terrGrid.list, b2._terrGrid.list, "taken out of the memo by the hit");
});

test("grid memo: A, B, A in the game's order (each freed before the next is built) finds A's grid", () => {
  const C = buildContext().Tracks, geo = quad(0, 100, 0, 100, 3);
  const visit = (key) => { const t = memoTrack(key, geo); C.terrainY(t, 1, 1); C.terrainY(t, 2, 2); return t; };
  const a = visit("A"); C.free(a, noGfx);
  const b = visit("B"); C.free(b, noGfx);
  const back = visit("A");
  assert.equal(back._terrGrid.list, a._terrGrid.list);
  C.free(back, noGfx);
  assert.equal(visit("B")._terrGrid.list, b._terrGrid.list, "and B's on the next return");
});

test("grid memo: beside a live circuit only the last freed one is kept", () => {
  const C = buildContext().Tracks, geo = quad(0, 100, 0, 100, 3);
  const visit = (key) => { const t = memoTrack(key, geo); C.terrainY(t, 1, 1); C.terrainY(t, 2, 2); return t; };
  const a = visit("A"); C.free(a, noGfx);
  const b = visit("B"); C.free(b, noGfx);
  visit("C");   // live
  assert.notEqual(visit("A")._terrGrid.list, a._terrGrid.list);
  assert.equal(visit("B")._terrGrid.list, b._terrGrid.list);
});

test("grid memo: A, B, B leaves one row each, and a straight rebuild (cache off) does not read its own", () => {
  const C = buildContext().Tracks, geo = quad(0, 100, 0, 100, 3);
  const a = memoTrack("A", geo); C.terrainY(a, 1, 1); C.free(a, noGfx);
  const b = memoTrack("B", geo); C.terrainY(b, 1, 1); C.free(b, noGfx);
  const again = { ...memoTrack("B", geo), _buildMemoCache: false };
  C.terrainY(again, 1, 1);
  assert.notEqual(again._terrGrid.list, b._terrGrid.list);
  C.free(again, noGfx);
  const back = memoTrack("A", geo); C.terrainY(back, 1, 1);
  assert.equal(back._terrGrid.list, a._terrGrid.list, "B's rebuild did not push A out");
});
