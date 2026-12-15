// validation-cli-import-circuit.test.mjs — bounded negative contracts: an invalid or uncovered
// request cannot report green. tools/track/import-circuit-path.mjs: imports without fetching, validates options first, and does not claim success without coverage.
// The upstream OSM stitch CLI must also leave accepted output intact when it rejects a layout.
// Regrouped per tool out of validation-cli.test.mjs (#3043 T5-30), assertions unchanged.
// Run: node --test tests/unit/validation-cli-import-circuit.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { project, meanError, main as importMain } from "../../tools/track/import-circuit-path.mjs";
import { signedArgv, parseStart, shapeRing, asciiJson } from "../../tools/track/stitch-osm-ring.mjs";
import { cli, fixture } from "../helpers/validation-cli.mjs";

test("importer imports without fetching, and help/invalid options are validated before fetching", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls++; throw new Error("fetch forbidden"); };
  try {
    assert.equal(await importMain(["--help"]), 0);
    for (const args of [["--unknown", "monza:it-1922"], ["--source"], ["--self-check", "fuji"], ["not-a-pair"], []])
      await assert.rejects(importMain(args), /Unknown|requires|Unsupported|Expected|Pass/);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = original; }
  assert.throws(() => project([]), /coordinates/);
  assert.throws(() => project([[1, 2], [NaN, 3], [4, 5]]), /coordinates/);
});

test("importer preserves a valid triangle and removes its closing duplicate", () => {
  const triangle = [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0]];
  assert.deepEqual(project(triangle), { len: 380, pts: [[55.7, -55.7], [-55.7, -55.7], [-55.7, 55.7]] });
});

test("importer rejects paths that collapse after projecting or rounding the length", () => {
  const twoPoints = [[0, 0], [0.001, 0], [0, 0]];
  const roundedDuplicate = [[0, 0], [0.001, 0], [0.00100001, 0], [0, 0]];
  const roundsToZeroLength = [[0, 0], [0.0000009, 0], [0.0000018, 0], [0, 0]];
  for (const ring of [twoPoints, roundedDuplicate, roundsToZeroLength]) {
    assert.throws(() => project(ring), /projected circuit path/i, JSON.stringify(ring));
  }
});

test("importer CLI exits unsuccessfully without emitting a collapsed path", (t) => {
  const source = path.join(fixture(t), "collapsed.geojson");
  fs.writeFileSync(source, JSON.stringify({ type: "FeatureCollection", features: [{
    type: "Feature",
    properties: { id: "collapsed" },
    geometry: { type: "LineString", coordinates: [[0, 0], [0.001, 0], [0, 0]] },
  }] }));
  const result = cli("tools/track/import-circuit-path.mjs", ["--source", source, "--json", "bad:collapsed"]);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(),
    "import-circuit-path: Projected circuit path needs at least three distinct vertices and a positive finite length");
});

test("self-check error ignores a constant shift and a differing vertex count", () => {
  const ring = [[0, 0], [100, 0], [200, 50], [200, 150], [100, 200], [0, 150]];
  const shifted = ring.map(([x, z]) => [x, z - 3.5]);
  assert.ok(meanError(ring, shifted).err < 0.01);
  // a hand-added vertex on an edge is the same polyline, so it stays inside the 2 m bar
  const extra = [...ring.slice(0, 2), [150, 25], ...ring.slice(2)];
  assert.ok(meanError(ring, extra).err < 0.01);
  // a real deviation still reads
  const moved = ring.map(([x, z], i) => (i === 3 ? [x + 60, z] : [x, z]));
  assert.ok(meanError(ring, moved).err > 5);
});

test("importer does not claim success when source has no requested circuit coverage", (t) => {
  const dir = fixture(t), source = path.join(dir, "empty.geojson");
  fs.writeFileSync(source, JSON.stringify({ type: "FeatureCollection", features: [] }));
  const result = cli("tools/track/import-circuit-path.mjs", ["--source", source, "--self-check", "monza", "--json"]);
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.requested, 1);
  assert.equal(report.checked, 0);
  assert.equal(report.skipped.length, 1);
});

function circuitReferences() {
  return JSON.parse(fs.readFileSync(new URL("../data/f1-circuit-reference.geojson", import.meta.url), "utf8")).features;
}

function writeOsmCache(file, feature) {
  const geometry = feature.geometry.coordinates.map(([lon, lat]) => ({ lon, lat }));
  fs.writeFileSync(file, JSON.stringify({ elements: [{ type: "way", id: 1, geometry }] }));
}

test("OSM stitch preserves prior output on rejection and writes an accepted layout", (t) => {
  const dir = fixture(t), cache = path.join(dir, "cache.json"), out = path.join(dir, "circuits.geojson");
  const references = circuitReferences();
  const brands = references.find((feature) => feature.properties.id === "brands_hatch");
  const unrelated = references.find((feature) => feature.properties.id === "mosport");
  writeOsmCache(cache, brands);

  const stitch = (target) => cli("tools/track/stitch-osm-ring.mjs",
    ["brands_hatch", "--target", target, "--cache", cache, "--out", out, "--json"]);

  const missing = stitch("4207");
  assert.equal(missing.status, 1, missing.stderr);
  assert.equal(fs.existsSync(out), false, "a rejected layout cannot create an output file");
  const report = JSON.parse(missing.stdout);
  assert.equal(report.id, "brands_hatch");
  assert.equal(report.ok, false);
  assert.equal(report.target, 4207);
  assert.ok(report.errFrac < -0.02);

  const prior = JSON.stringify({ type: "FeatureCollection", features: [brands, unrelated] });
  fs.writeFileSync(out, prior);
  const rejected = stitch("4207");
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.deepEqual(JSON.parse(rejected.stdout), report);
  assert.equal(fs.readFileSync(out, "utf8"), prior, "a rejected layout cannot rewrite accepted output");

  const accepted = stitch("3916");
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(JSON.parse(accepted.stdout).ok, true);
  const { features } = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(features.length, 2);
  assert.equal(features[0].properties.id, "brands_hatch");
  assert.equal(features[0].properties.length, 3899);
  assert.deepEqual(features[1], unrelated);
});

test("OSM stitch keeps the accepted circuit when another circuit misses tolerance", (t) => {
  const dir = fixture(t), out = path.join(dir, "circuits.geojson");
  const references = circuitReferences();
  const brands = references.find((feature) => feature.properties.id === "brands_hatch");
  const zandvoort = references.find((feature) => feature.properties.id === "nl-1948");
  writeOsmCache(path.join(dir, "cache-brands_hatch.json"), brands);
  writeOsmCache(path.join(dir, "cache-zandvoort.json"), zandvoort);
  fs.writeFileSync(out, JSON.stringify({ type: "FeatureCollection", features: [brands] }));

  const result = cli("tools/track/stitch-osm-ring.mjs", [
    "brands_hatch", "zandvoort", "--target", "4207",
    "--cache", path.join(dir, "cache.json"), "--out", out, "--json",
  ]);
  assert.equal(result.status, 1, result.stderr);
  const reports = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(reports.map(({ id, ok }) => [id, ok]), [["brands_hatch", false], ["zandvoort", true]]);
  const { features } = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(features.length, 2);
  assert.deepEqual(features[0], brands);
  assert.equal(features[1].properties.id, "zandvoort");
  assert.equal(features[1].properties.length, 4260);
});

test("OSM stitch --out the committed reference changes only the stitched feature, and the importer reads it", (t) => {
  // The documented route for a NEW circuit's reference feature (new-track workflow step 1).
  const dir = fixture(t), cache = path.join(dir, "cache.json"), out = path.join(dir, "reference.geojson");
  const original = fs.readFileSync(new URL("../data/f1-circuit-reference.geojson", import.meta.url), "utf8");
  const before = JSON.parse(original);
  const brands = before.features.find((feature) => feature.properties.id === "brands_hatch");
  writeOsmCache(cache, brands);
  fs.writeFileSync(out, original);

  const stitched = cli("tools/track/stitch-osm-ring.mjs", ["brands_hatch", "--target", "3916", "--cache", cache, "--out", out, "--json"]);
  assert.equal(stitched.status, 0, stitched.stderr);
  const text = fs.readFileSync(out, "utf8"), after = JSON.parse(text);
  const cut = (s) => s.slice(0, s.indexOf('"id": "brands_hatch"'));
  assert.equal(cut(text), cut(original), "header and the features sorted before it, \\u escapes included, are byte-identical");
  assert.equal(/[^\x00-\x7f]/.test(text), false);
  assert.deepEqual(after.features.map((f) => f.properties.id), before.features.map((f) => f.properties.id));
  assert.deepEqual(after.features.filter((f) => f.properties.id !== "brands_hatch"),
    before.features.filter((f) => f.properties.id !== "brands_hatch"));
  assert.equal(after.features.find((f) => f.properties.id === "brands_hatch").properties.length, 3899);
  assert.equal(asciiJson({ name: "Autódromo" }), '{\n "name": "Aut\\u00f3dromo"\n}\n');

  const imported = cli("tools/track/import-circuit-path.mjs", ["--source", out, "--json", "brands_hatch:brands_hatch"]);
  assert.equal(imported.status, 0, imported.stderr);
});

test("OSM stitch reads a southern --start and refuses an unparseable one (#11424)", (t) => {
  const argv = signedArgv(["east_london", "--start", "-33.03,27.87", "--bbox", "-33.05,27.85,-33.02,27.89"]);
  assert.deepEqual(argv, ["east_london", "--start=-33.03,27.87", "--bbox=-33.05,27.85,-33.02,27.89"]);
  assert.deepEqual(parseStart(argv[1].slice("--start=".length)), [-33.03, 27.87]);
  for (const bad of [null, "", "-33.03", "a,b", "1,2,3", "-33.03,"]) assert.equal(parseStart(bad), null, String(bad));
  const out = path.join(fixture(t), "rings.geojson");
  const refused = cli("tools/track/stitch-osm-ring.mjs", ["x", "--start", "south", "--out", out]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr.trim(), '--start wants lat,lon (two numbers), not "south"');
});

test("OSM stitch drops a closing vertex within snap, so the exact close leaves no stub (#11424)", () => {
  // A 40-vertex circle of radius ~200 m; the 41st point sits 1.2 m from vertex 0.
  const lat0 = 52, lon0 = 0, kz = 111320, kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ring = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 40) * 2 * Math.PI;
    return { lat: lat0 + (200 * Math.sin(a)) / kz, lon: lon0 + (200 * Math.cos(a)) / kx };
  });
  ring.push({ lat: ring[0].lat + 1.2 / kz, lon: ring[0].lon });
  const m = (a, b) => Math.hypot((a.lat - b.lat) * kz, (a.lon - b.lon) * kx);
  const pts = shapeRing(ring, { snap: 1.5, minPts: 10, maxPts: 150 });
  assert.equal(pts.length, 41, "40 vertices plus the exact close");
  assert.deepEqual(pts[pts.length - 1], pts[0]);
  const shortest = Math.min(...pts.slice(1).map((p, i) => m(pts[i], p)));
  assert.ok(shortest >= 2, `shortest segment ${shortest.toFixed(2)} m`);
});
