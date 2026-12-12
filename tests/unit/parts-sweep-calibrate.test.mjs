// #11507 m1: `parts-sweep --calibrate` must not throw when no row is scored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calibrateSummary } from "../../tools/car/parts-sweep.mjs";

const row = (o) => ({ cat: "aero", optionId: "x", signature: false, isDefault: false, broken: false,
  dHaus: 0.002, dHausVis: 0.001, movedArea: 0.1, colArea: 0.1, matArea: 0, dCorr: 0, where: "rear", ...o });

test("calibrate summary on an empty row set reports zero rows and does not throw", () => {
  assert.deepEqual(calibrateSummary([]), ["rows scored: 0"]);
});

test("calibrate summary skips default, signature-less and broken rows", () => {
  const rows = [row({ isDefault: true }), row({ broken: true })];
  assert.deepEqual(calibrateSummary(rows), ["rows scored: 0"]);
});

test("calibrate summary scores the real rows, smallest first", () => {
  const out = calibrateSummary([row({ optionId: "big", dHaus: 0.02 }), row({ optionId: "small", dHaus: 0.001, signature: true, isDefault: true })]);
  assert.equal(out[0], "rows scored: 2");
  assert.match(out[1], /^dHaus deciles \(mm\): 1\.00 .* max 20\.0$/);
  assert.match(out.find((l) => l.includes("<=  1 mm")), /:\s+1\s+\(SIGNATURE 1\)/);
  const smallest = out.slice(out.indexOf("\n40 smallest:") + 1);
  assert.deepEqual(smallest.map((l) => l.trim().split(/\s+/)[1]), ["small", "big"]);
});
