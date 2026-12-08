// SceneryCellGrid (js/track/scenery/cell-grid.js): the XZ spatial hash TrackBuildProps'
// mass and barrier indexes share (#9285 m1). Executes the shipped IIFE in a VM.
// Pins: an id lands in every cell its rect touches (negative coords floor, not truncate);
// forRect visits cells x-then-z and each bucket in insertion order, stops at the first
// hit, and returns false when nothing hits; size counts occupied cells.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const REL = "js/track/scenery/cell-grid.js";
const SRC = fs.readFileSync(path.join(ROOT, REL), "utf8");
const load = () => {
  const ctx = vm.createContext({ Math, Map });
  vm.runInContext(SRC, ctx, { filename: absSrc(REL) });
  return vm.runInContext("SceneryCellGrid", ctx);
};

test("insertRect buckets an id in every touched cell, floors negatives", () => {
  const g = load().create(10);
  assert.equal(g.size, 0);
  g.insertRect(-1, -1, 1, 1, 7);      // cells (-1,-1) (-1,0) (0,-1) (0,0)
  assert.equal(g.size, 4);
  g.insertRect(2, 2, 3, 3, 8);        // cell (0,0) again: no new cell
  assert.equal(g.size, 4);
  g.insertRect(25, 0, 25, 0, 9);      // cell (2,0)
  assert.equal(g.size, 5);
});

test("forRect visits x-then-z, bucket order, stops at the first hit", () => {
  const g = load().create(10);
  g.insertRect(-5, -5, -5, -5, 1);    // (-1,-1)
  g.insertRect(5, -5, 5, -5, 2);      // (0,-1)
  g.insertRect(-5, 5, -5, 5, 3);      // (-1,0)
  g.insertRect(5, 5, 5, 5, 4);        // (0,0)
  g.insertRect(5, 5, 5, 5, 5);        // (0,0), after 4
  const seen = [];
  assert.equal(g.forRect(-9, -9, 9, 9, (id) => { seen.push(id); return false; }), false);
  assert.deepEqual(seen, [1, 3, 2, 4, 5]);
  const upTo = [];
  assert.equal(g.forRect(-9, -9, 9, 9, (id) => { upTo.push(id); return id === 2; }), true);
  assert.deepEqual(upTo, [1, 3, 2]);
});

test("a wide id reports once per cell; empty cells are skipped", () => {
  const g = load().create(24);
  g.insertRect(0, 0, 47, 1, 42);      // cells (0,0) and (1,0)
  const seen = [];
  g.forRect(-100, -100, 100, 100, (id) => { seen.push(id); return false; });
  assert.deepEqual(seen, [42, 42]);
  assert.equal(g.forRect(200, 200, 210, 210, () => true), false);
});
