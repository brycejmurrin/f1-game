/* track-accuracy-circuits.test.mjs — node port of the shape and direction
 * verdict in tests/specs/f1-track-accuracy.spec.js (#3039 TK2-10). Every
 * shipped circuit, built in the headless track VM (tools/track/verify-track.cjs),
 * against its pinned bacinger/f1-circuits reference
 * (tests/data/f1-circuit-reference.geojson) under the same per-circuit shapeBound()
 * (its measured SHAPE_ERROR row plus SHAPE_MARGIN; MAX_SHAPE_ERROR is the fallback).
 * The browser spec stays: it also proves the hydrate gate (ensureCircuit) and
 * renders the overview gallery. This port checks two inputs:
 *   1. the authored `path.pts` the spec reads, and
 *   2. the BUILT centreline sampled the way __apex.trackShape() samples it
 *      (Tracks.sample at n even lap fractions), so a build-pipeline distortion
 *      (spline, startFrac, reverse) fails here too, in seconds.
 * Run: node --test tests/unit/track-accuracy-circuits.test.mjs */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { compareCircuit, MAX_SHAPE_ERROR, SHAPE_ERROR, shapeBound, signedArea, validateMappings }
  from "../../tools/track/track-accuracy-validator.mjs";
import { refreshReferences } from "../../tools/track/refresh-f1-circuit-reference.mjs";
import { CIRCUIT_MAP, RACE_DIRECTION_OVERRIDES } from "../helpers/track-accuracy-map.mjs";
import { fixture } from "../helpers/validation-cli.mjs";

const require2 = createRequire(import.meta.url);
const { buildContext } = require2("../../tools/track/verify-track.cjs");
const Tracks = buildContext(undefined, { quiet: true });
const REFERENCE = JSON.parse(fs.readFileSync(new URL("../data/f1-circuit-reference.geojson", import.meta.url), "utf8"));
const references = new Map(REFERENCE.features.map((f) => [f.properties.id, f]));
const shipped = Tracks.LIST.filter((d) => !d.custom);

function referenceCoords(referenceId) {
  let coords = references.get(referenceId).geometry.coordinates;
  const want = RACE_DIRECTION_OVERRIDES[referenceId];
  const have = signedArea(coords) < 0 ? "CW" : "CCW";
  if (want && have !== want) coords = [...coords].reverse();
  return coords;
}

// __apex.trackShape()'s sampling (js/agent/apex.js), in east/north: the game's
// +z is south, so z is negated, as the spec does for path.pts.
function builtEastNorth(def, steps = 400) {
  const t = Tracks.buildCenterline(def, { line: false });   // the road only: the racing-line bake is not shape
  const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
  const out = [];
  for (let i = 0; i < steps; i++) { Tracks.sample(t, (i / steps) * t.total, smp); out.push([smp.p[0], -smp.p[2]]); }
  return out;
}

function verdicts(shapeOf) {
  const bad = [];
  for (const [gameId, referenceId] of Object.entries(CIRCUIT_MAP)) {
    const def = shipped.find((d) => d.id === gameId);
    const r = compareCircuit(referenceCoords(referenceId), shapeOf(def));
    if (!r.directionMatch) bad.push(`${gameId}: direction ${r.gameDirection} vs ${r.referenceDirection}`);
    const bound = shapeBound(gameId);
    if (!(r.shapeError <= bound)) bad.push(`${gameId}: shape ${r.shapeError.toFixed(3)} > ${bound}`);
  }
  return bad;
}

test("the circuit map covers every shipped circuit and every pinned reference, once", () => {
  const game = Object.fromEntries(shipped.map((d) => [d.id, { pts: d.path.pts, len: d.path.len, reverse: !!d.reverse }]));
  assert.deepEqual(validateMappings(CIRCUIT_MAP, game, references), []);
  assert.deepEqual(Object.keys(game).sort(), Object.keys(CIRCUIT_MAP).sort());
  assert.equal(references.size, Object.keys(CIRCUIT_MAP).length);
});

function referenceFixture(t) {
  const output = path.join(fixture(t), "reference.geojson");
  const prior = JSON.stringify(REFERENCE, null, 1) + "\n";
  fs.writeFileSync(output, prior);
  return { output, prior };
}

const mockUpstream = (features) => async () => ({
  ok: true,
  json: async () => ({ type: "FeatureCollection", features }),
});

test("a targeted reference refresh preserves the remaining pinned circuits", async (t) => {
  const { output } = referenceFixture(t);
  const monza = references.get(CIRCUIT_MAP.monza), mosport = references.get(CIRCUIT_MAP.mosport);
  const replacement = { ...monza, properties: { ...monza.properties, Name: "Refreshed Monza" } };
  const result = await refreshReferences([monza.properties.id], { output, fetchSource: mockUpstream([replacement]) });
  assert.deepEqual(result, { refreshed: 1, total: references.size });

  const refreshed = JSON.parse(fs.readFileSync(output, "utf8"));
  assert.equal(refreshed.source, REFERENCE.source, "mixed provenance remains documented");
  assert.equal(refreshed.license, REFERENCE.license);
  assert.deepEqual(refreshed.features, REFERENCE.features.map((feature) => feature === monza ? replacement : feature));
  assert.deepEqual(refreshed.features.find((feature) => feature.properties.id === mosport.properties.id), mosport);

  const allIds = [...references.keys()];
  const full = await refreshReferences(allIds, { output, fetchSource: mockUpstream(REFERENCE.features) });
  assert.deepEqual(full, { refreshed: allIds.length, total: allIds.length });
  assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")).features, REFERENCE.features);
});

test("reference refresh passes an abort signal so a hung upstream cannot stall it (#11443 T13)", async (t) => {
  const { output } = referenceFixture(t);
  const monza = references.get(CIRCUIT_MAP.monza);
  let init;
  const upstream = mockUpstream([monza]);
  await refreshReferences([monza.properties.id], { output, fetchSource: (url, i) => { init = i; return upstream(); } });
  assert.ok(init?.signal instanceof AbortSignal, "fetchSource got no signal in its init argument");
});

test("reference refresh rejects missing and ambiguous requested features without writing", async (t) => {
  const { output, prior } = referenceFixture(t);
  const ids = [CIRCUIT_MAP.monza, CIRCUIT_MAP.monaco];
  const monza = references.get(ids[0]);
  await assert.rejects(refreshReferences(ids, { output, fetchSource: mockUpstream([monza]) }), /missing requested ids: mc-1929/);
  assert.equal(fs.readFileSync(output, "utf8"), prior);
  await assert.rejects(refreshReferences(ids, { output, fetchSource: mockUpstream([monza, monza]) }),
    /multiple upstream features for requested id: it-1922/);
  assert.equal(fs.readFileSync(output, "utf8"), prior);
  await assert.rejects(refreshReferences(["unknown"], { output, fetchSource: () => assert.fail("unknown id reached fetch") }),
    /unknown pinned reference ids: unknown/);
  assert.equal(fs.readFileSync(output, "utf8"), prior);
});

test("every authored path matches its reference in direction and shape (the spec's verdict)", () => {
  assert.deepEqual(verdicts(authoredEastNorth), []);
});

test("every BUILT centreline (trackShape sampling) matches its reference in direction and shape", () => {
  assert.deepEqual(verdicts((def) => builtEastNorth(def)), []);
});

const authoredEastNorth = (def) => {
  const en = def.path.pts.map(([x, z]) => [x, -z]);
  return def.reverse ? [...en].reverse() : en;
};

test("every shipped circuit has its own SHAPE_ERROR row, inside the global fallback", () => {
  assert.deepEqual(Object.keys(SHAPE_ERROR).sort(), Object.keys(CIRCUIT_MAP).sort());
  for (const id of Object.keys(CIRCUIT_MAP)) assert.ok(shapeBound(id) <= MAX_SHAPE_ERROR, `${id}: ${shapeBound(id)}`);
});

// #10407 T2: under the one global bound 105 of 2652 ordered pairs passed each other's reference, so a def swapped
// for another circuit's stayed green. Every pair (A's authored path against B's reference, judged by B's bound)
// must now fail; the full matrix runs in well under a second.
test("no circuit's authored path passes another circuit's reference under that circuit's bound", () => {
  const ids = Object.keys(CIRCUIT_MAP);
  const shape = new Map(ids.map((id) => [id, authoredEastNorth(shipped.find((d) => d.id === id))]));
  const passes = [];
  let pairs = 0, globalPasses = 0;
  for (const b of ids) {
    const ref = referenceCoords(CIRCUIT_MAP[b]);
    for (const a of ids) {
      if (a === b) continue;
      pairs++;
      const { shapeError } = compareCircuit(ref, shape.get(a));
      if (shapeError <= MAX_SHAPE_ERROR) globalPasses++;
      if (shapeError <= shapeBound(b)) passes.push(`${a} passes ${b}: ${shapeError.toFixed(3)} <= ${shapeBound(b)}`);
    }
  }
  assert.equal(pairs, ids.length * (ids.length - 1));
  assert.ok(globalPasses > 0, "premise: the global fallback alone lets some cross pairs through (else this proves nothing)");
  assert.deepEqual(passes, []);
});
