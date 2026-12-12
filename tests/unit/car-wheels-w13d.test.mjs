// W13d (#3414): STYLE Arc Script / Raised Letters sidewall lettering must clear
// the parts-sweep 20 mm garage-readable Hausdorff floor vs their equivalents.
// Run: node --test tests/unit/car-wheels-w13d.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { runInVm } from "../helpers/car-draw-vm.mjs";
import { loadParts, buildCar, compare, THRESHOLDS } from "../../tools/car/parts-sweep.mjs";

const M = loadParts();
const BASE = { ...M.Parts.DEFAULTS };
const CASES = [
  ["style_tyres_arcscript", "medium"],
  ["style_tyres_retroletter", "soft"],
];

for (const [id, eq] of CASES) {
  test(`tyres/${id} ΔHaus ≥ ${THRESHOLDS.WEAK_MM} mm vs ${eq}`, () => {
    const A = buildCar(M, "mclaren", { ...BASE, tyres: id });
    const B = buildCar(M, "mclaren", { ...BASE, tyres: eq });
    const r = compare(A, B);
    assert.ok(r.dHaus * 1000 >= THRESHOLDS.WEAK_MM,
      `${id}: Hausdorff ${(r.dHaus * 1000).toFixed(1)} mm (need ≥ ${THRESHOLDS.WEAK_MM})`);
    assert.ok(r.movedArea >= THRESHOLDS.MOVED_AREA_M2,
      `${id}: moved ${r.movedArea.toFixed(4)} m²`);
    // Same glyph count as before the boost — protrusion/height only.
    assert.ok(A.idx.length / 3 <= (B.idx.length / 3) * 1.6,
      `${id}: tris ${A.idx.length / 3} over 1.6× base ${B.idx.length / 3}`);
  });
}

// #11368 R1: the brake ring / far flare pick reads the REFERENCE-LENS distance (FieldLod.m2's units),
// so a rival 100 m away under the trackside 18° lens (≈ 27 reference metres) shows the hot ring.
test("brakeCue: a rival at 100 m under an 18° lens gets the ring, not the flare", () => {
  const ctx = vm.createContext({});
  for (const f of ["js/car/field-lod.js", "js/car/car-wheels.js"]) runInVm(ctx, f);
  const { FieldLod, CarWheels } = ctx;
  const ring = FieldLod.m2("ring"), flare = FieldLod.m2("flare"), d2 = 100 * 100;
  const k = FieldLod.lensK2(18 * Math.PI / 180);
  assert.equal(CarWheels.brakeCue(d2 * k, ring, flare), "ring");
  assert.equal(CarWheels.brakeCue(d2 * FieldLod.lensK2(Math.PI / 3), ring, flare), "flare", "same car at the 60° reference lens");
  assert.equal(CarWheels.brakeCue(300 * 300, ring, flare), null);
});
