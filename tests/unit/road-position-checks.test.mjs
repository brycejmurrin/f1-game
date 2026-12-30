// road-position-checks.test.mjs — the position-based road-ribbon checks (#1943).
//
// verify-track's index/duplicate/fold checks accept three injected defects on a real
// circuit (Monza), because they never read a position: a collapsed running-surface
// section, every skirt bottom lifted onto its top, and one main-road vertex lifted 50 m.
// checkRoadPositions must reject each one, accept the unmodified circuit (and a fold-clamped
// street circuit, whose coincident rails must not trip it), and not ban zero-area triangles.
//
// Run: node --test tests/unit/road-position-checks.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/lib/track-build-vm.cjs");
const { checkRoadPositions, roadPositionMetrics, V } = require("../../tools/lib/road-position-checks.cjs");

const env = buildContext();
const build = (id) => env.Tracks.build(env.Tracks.LIST.find((t) => t.id === id));
// A view of a built track whose roadGeo positions are a private copy we may damage.
const copy = (track) => {
  const src = track.roadGeo.pos._data || track.roadGeo.pos;
  return { n: track.n, total: track.total, roadGeo: { pos: Float64Array.from(src) } };
};

const monza = build("monza");

test("an unmodified circuit passes, with fleet-like margins", () => {
  assert.deepEqual(checkRoadPositions(monza), []);
  const m = roadPositionMetrics(monza);
  assert.ok(m.minRunWidth > 10 && m.minSkirtDepth > 1 && m.detachedSkirts === 0 && m.maxRise < 0.5, JSON.stringify(m));
  assert.equal(m.skirtPairs, 2 * monza.n);
});

test("a fold-clamped street circuit with coincident rails passes", () => {
  assert.deepEqual(checkRoadPositions(build("monaco")), []);
});

test("Both procedural stripes have geometric coverage at clamped nodes", () => {
  const mesh = vm.runInContext("TrackMesh", env.sandbox);
  const centre = (id) => env.Tracks.buildCenterline(env.Tracks.LIST.find((t) => t.id === id), { line: false });
  const fuji = centre("fuji");
  const road = mesh.buildRoad(fuji);
  const control = centre("dijon");
  const dijon = mesh.buildRoad(control);
  // Negative control: the same mesh with the nominal half-width written on every marked column.
  const nominal = { idx: road.idx, pos: road.pos, trk: Array.from(road.trk) };
  for (let i = 0; i < fuji.n * V; i++) if (nominal.trk[i * 3 + 2] > 0) nominal.trk[i * 3 + 2] = fuji.hw[Math.floor(i / V)];
  const z = (geo, node, col) => geo.trk[(node * V + col) * 3 + 2];
  const strip = (geo, node) => geo.idx.slice(node * (V - 1) * 6, (node + 1) * (V - 1) * 6);
  const hasStripe = (geo, node, side) => {
    const indices = strip(geo, node);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      const P = geo.pos;
      const area = (P[b] - P[a]) * (P[c + 2] - P[a + 2]) - (P[c] - P[a]) * (P[b + 2] - P[a + 2]);
      if (Math.abs(area) <= 1e-8 || [a, b, c].some((j) => side * geo.trk[j + 1] <= 0 || geo.trk[j + 2] <= 0)) continue;
      // The shader's signed edge distance before abs(). A sign change means
      // the stripe centre crosses a triangle that can actually rasterize.
      const d = [a, b, c].map((j) => side * geo.trk[j + 1] - geo.trk[j + 2] + 0.10);
      if (Math.min(...d) < 0 && Math.max(...d) > 0) return true;
    }
    return false;
  };
  for (const k of [799, 1016]) {
    assert.ok(!hasStripe(nominal, k, 1), `nominal width misses the right stripe at Fuji node ${k}`);
    for (const side of [-1, 1]) {
      assert.ok(hasStripe(road, k, side), `Fuji node ${k}, side ${side}`);
      for (const [t, geo] of [[control, dijon], [monza, monza.roadGeo]]) {
        const node = Math.round(k / fuji.n * t.n);
        assert.equal(z(geo, node, side < 0 ? 2 : 11), t.hw[node], "unclamped marking width stays nominal");
        assert.ok(hasStripe(geo, node, side), `${t.def.id} unclamped stripe at node ${node}`);
      }
    }
  }
  const ribbonIndexCount = fuji.n * (V - 1) * 6;
  assert.ok(road.idx.slice(0, ribbonIndexCount).every((v) => road.trk[v * 3 + 2] > 0), "road triangles have positive widths");
  assert.ok(road.idx.slice(ribbonIndexCount).every((v) => road.trk[v * 3 + 2] === 0), "skirts and kerbs keep the zero sentinel");
  const seam = fuji.n * V;
  for (let v = 0; v < V; v++) {
    const i = (seam + v) * 3;
    assert.equal(road.trk[i], fuji.total);
    assert.deepEqual(road.trk.slice(i + 1, i + 3), road.trk.slice(v * 3 + 1, v * 3 + 3));
  }
});

test("a running-surface section collapsed to zero width is rejected", () => {
  const t = copy(monza), P = t.roadGeo.pos;
  for (let k = 200; k < 218; k++) // 18 rows: every running column onto the centre column
    for (let v = 2; v <= 11; v++) for (let a = 0; a < 3; a++) P[(k * V + v) * 3 + a] = P[(k * V + 5) * 3 + a];
  const fails = checkRoadPositions(t);
  assert.ok(fails.some((f) => /collapsed: 0\.00 m wide/.test(f)), fails.join("\n"));
});

test("a section collapsed along the lap (consecutive rows coincide) is rejected", () => {
  const t = copy(monza), P = t.roadGeo.pos;
  for (let k = 300; k < 306; k++) for (let v = 0; v < V; v++) for (let a = 0; a < 3; a++) P[(k * V + v) * 3 + a] = P[(300 * V + v) * 3 + a];
  assert.ok(checkRoadPositions(t).some((f) => /along the lap/.test(f)));
});

test("skirts collapsed onto their tops are rejected", () => {
  const t = copy(monza), P = t.roadGeo.pos, base = (monza.n + 1) * V;
  for (let i = 0; i < 4 * monza.n; i += 2) P[(base + i + 1) * 3 + 1] = P[(base + i) * 3 + 1];
  const fails = checkRoadPositions(t);
  assert.ok(fails.some((f) => /skirt depth 0\.00/.test(f)), fails.join("\n"));
});

test("a skirt top detached from the ribbon edge is rejected", () => {
  const t = copy(monza), P = t.roadGeo.pos, base = (monza.n + 1) * V;
  P[(base + 2 * 40) * 3] += 5;
  assert.ok(checkRoadPositions(t).some((f) => /not on the ribbon edge/.test(f)));
});

test("a main-road vertex lifted 50 m is rejected", () => {
  const t = copy(monza), P = t.roadGeo.pos;
  P[(500 * V + 6) * 3 + 1] += 50;
  const fails = checkRoadPositions(t);
  assert.ok(fails.some((f) => /vertical discontinuity \d+\.\d+ m at node 5(00|01|99)/.test(f)), fails.join("\n"));
});
