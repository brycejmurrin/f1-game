// mat-lockstep.test.mjs — the MAT-id lockstep table: parsers and drift rows (tools/assets/mat-lockstep.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMatTable, parseMatLayers, parseScales, lockstep, readTables, liveScales } from "../../tools/assets/mat-lockstep.mjs";

const GEOM = `const MAT = { FLAT: 0, CONCRETE: 1, GLASS: 2,
  // ASPHALT (3): a comment with a 9: number
  ASPHALT: 3 };`;
const base = () => ({
  geomMat: parseMatTable(GEOM), genMat: parseMatTable(GEOM), genLayers: 4, runtimeLayers: 4,
  scales: parseScales("const SCALES = {\n  [MAT.CONCRETE]: 5.5, // x\n  [MAT.ASPHALT]: 3.5,\n};"),
  layers: [{ mat: 1, id: "concrete", scale: 5.5 }, { mat: 3, id: "asphalt", scale: 3.5 }],
});

test("parsers read the tables and ignore numbers inside comments", () => {
  assert.deepEqual(parseMatTable(GEOM), { FLAT: 0, CONCRETE: 1, GLASS: 2, ASPHALT: 3 });
  assert.equal(parseMatLayers("const MAT_LAYERS = 17;"), 17);
  assert.deepEqual(parseScales("const SCALES = { [MAT.SAND]: 11.0, [MAT.ROCK]: 8 };"), { SAND: 11, ROCK: 8 });
});

test("a table in lockstep has no drift", () => {
  assert.deepEqual(lockstep(base()).drift, []);
});

test("a missing SCALES table is drift, not a silent skip (#11494)", () => {
  assert.deepEqual(lockstep({ ...base(), scales: null }).drift, ["tools/gen/assets.mjs: no SCALES table found"]);
});

test("each kind of drift names the two tables", () => {
  const t = base();
  t.genMat = { ...t.genMat, ASPHALT: 4 };
  t.runtimeLayers = 3;
  t.layers = [{ mat: 1, id: "concrete", scale: 6 }, { mat: 2, id: "glass", scale: 1 }];
  assert.deepEqual(lockstep(t).drift, [
    "MAT.ASPHALT: geom.js=3 gen/assets.mjs=4",
    "MAT_LAYERS: shared/assets.js=3 but TrackGeom.MAT needs 4",
    "scale CONCRETE: manifest=6 gen SCALES=5.5",
    "manifest bakes GLASS (mat 2), which is never baked",
    "gen SCALES has ASPHALT but the manifest has no layer for mat 3 (rebake?)",
  ]);
});

test("--live scales are compared index by index", () => {
  assert.deepEqual(liveScales({ scales: { 0: 0, 1: 5.5, 2: 0, 3: 3.5 } }), [0, 5.5, 0, 3.5]);
  assert.deepEqual(lockstep({ ...base(), live: [0, 5.5, 0, 3.5] }).drift, []);
  assert.deepEqual(lockstep({ ...base(), live: [0, 0, 5.5, 3.5] }).drift, [
    "live scales[1] (CONCRETE) = 0, manifest says 5.5",
    "live scales[2] (GLASS) = 5.5, manifest says 0",
  ]);
});

test("the repo's own tables are in lockstep", () => {
  assert.deepEqual(lockstep(readTables()).drift, []);
});
