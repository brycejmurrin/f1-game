// geo-trace.test.mjs — tools/lib/geo-trace.cjs (the one lon/lat → metres projection) and
// tools/lib/circuit-features.cjs (the one circuit → feature-id map), #7408 row 11 / #7935 m5.
// Run: node --test tests/unit/geo-trace.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import geo from "../../tools/lib/geo-trace.cjs";
import features from "../../tools/lib/circuit-features.cjs";
import { CIRCUIT_MAP as ACCURACY_MAP } from "../helpers/track-accuracy-map.mjs";
import { project } from "../../tools/track/import-circuit-path.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = (await import("node:module")).createRequire(import.meta.url);

test("projector: mirrored x, closing duplicate dropped, bbox-centred, 0.1 m rounding, no -0", () => {
  // A 0.01° square at the equator, closed (last = first).
  const ring = [[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]];
  const { pts, at } = geo.projector(ring);
  assert.equal(pts.length, 4, "the closing duplicate is dropped");
  const side = 0.01 * (Math.PI / 180) * geo.R;
  assert.ok(Math.abs(Math.abs(pts[0][0] - pts[1][0]) - side) < 0.2, "x spacing is metres at the equator");
  assert.ok(pts[1][0] < pts[0][0], "+lon maps to -x (the game's +x is west)");
  for (const p of pts) for (const v of p) {
    assert.equal(Math.round(v * 10) / 10, v, "rounded to 0.1 m");
    assert.ok(!Object.is(v, -0));
  }
  // `at` lands any lon/lat in the same (unrounded) frame as a vertex.
  const v = at(0.01, 0.01);
  assert.ok(Math.hypot(v[0] - pts[2][0], v[1] - pts[2][1]) < 0.1);
});

test("project() in import-circuit-path is the shared projector plus the open-loop length", () => {
  const ring = [[10, 45], [10.004, 45], [10.004, 45.003], [10, 45.003]];
  const made = project(ring);
  assert.deepEqual(made.pts, geo.projector(ring).pts);
  assert.ok(made.len > 0);
});

test("segmentNearest clamps to the segment and survives a zero-length one", () => {
  assert.deepEqual(geo.segmentNearest([5, 3], [0, 0], [10, 0]), { t: 0.5, q: [5, 0], d: 3 });
  assert.equal(geo.segmentNearest([-4, 3], [0, 0], [10, 0]).d, 5, "clamped at t=0");
  assert.equal(geo.segmentNearest([14, 3], [0, 0], [10, 0]).t, 1, "clamped at t=1");
  assert.equal(geo.segmentNearest([3, 4], [0, 0], [0, 0]).d, 5, "zero-length segment");
});

test("metres agrees with metresPerDeg at the first point", () => {
  const a = { lat: 52, lon: -1 }, b = { lat: 52.001, lon: -0.999 };
  const { kx, kz } = geo.metresPerDeg(52);
  assert.equal(geo.metres(a, b), Math.hypot((b.lon - a.lon) * kx, (b.lat - a.lat) * kz));
});

test("one feature-id map: the accuracy map and startline-snap read the owner; groups partition it", () => {
  const { CALENDAR, CLASSICS, OSM, CIRCUIT_MAP } = features;
  assert.equal(ACCURACY_MAP, CIRCUIT_MAP, "tests/helpers re-exports the owner, not a copy");
  assert.equal(require("../../tools/track/startline-snap.cjs").FEATURE, CIRCUIT_MAP);
  const keys = [CALENDAR, CLASSICS, OSM].flatMap(Object.keys);
  assert.equal(new Set(keys).size, keys.length, "no id in two groups");
  assert.deepEqual(keys.sort(), Object.keys(CIRCUIT_MAP).sort());
  // The import sets import-circuit-path names (its --classics help says "all 16").
  assert.equal(Object.keys(CALENDAR).length, 24);
  assert.equal(Object.keys(CLASSICS).length, 16);
  // Every feature id resolves in the committed reference file.
  const geojson = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/f1-circuit-reference.geojson"), "utf8"));
  const ids = new Set(geojson.features.map((f) => f.properties.id));
  for (const [id, fid] of Object.entries({ ...CALENDAR, ...CLASSICS })) assert.ok(ids.has(fid), `${id} → ${fid}`);
});
