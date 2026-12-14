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

// #11839 A3: a wheel pair with a null mesh (GLX createMesh on a lost context) is not cached under its stable
// key: uploadPair returns null (freeing the members it did build), BoundedCache.put refuses it, and the next
// getFieldWheelMeshes (here through the real drawPlayerWheels) builds again.
test("uploadPair: one null createMesh caches nothing; the next field-wheel fetch calls createMesh again", async () => {
  const { carDrawVm } = await import("../helpers/car-draw-vm.mjs");
  const v = carDrawVm();
  const c = v.field((_c, i) => 1000 - i).find((x) => !x.isPlayer);
  const gfx = v.G.gfx, real = gfx.createMesh;
  let calls = 0, failNext = true;
  gfx.createMesh = (buf) => { calls++; if (failNext) { failNext = false; return null; } return real(buf); };
  const base = new Float32Array(16);
  base[0] = base[5] = base[10] = base[15] = 1; base[14] = 20;
  const freed0 = v.rec.freed;
  v.rec.draws.length = 0;
  v.carDraw.drawPlayerWheels(c, base, 0.016, {});
  assert.equal(calls, 4, "one pair attempted: four uploads");
  assert.equal(v.rec.freed - freed0, 3, "the three meshes that did upload are freed");
  assert.equal(v.rec.draws.filter((d) => d.kind === "wheel").length, 0, "nothing drawn from a failed pair");
  v.carDraw.drawPlayerWheels(c, base, 0.016, {});
  assert.equal(calls, 8, "the next fetch builds the pair again (no null pair cached)");
  assert.equal(v.rec.draws.filter((d) => d.kind === "wheel").length, 4, "and draws it");
  v.carDraw.drawPlayerWheels(c, base, 0.016, {});
  assert.equal(calls, 8, "a whole pair is a cache hit");
});

test("createGarage.prepare: a null mesh keeps no key, so the next prepare rebuilds", () => {
  const ctx = vm.createContext({});
  runInVm(ctx, "js/car/car-wheels.js");
  let calls = 0, failNext = true, freed = 0;
  ctx.Car3D = { TYRE_BAND: [null, [1, 1, 0]], BRAKE_CALIPER: [null, [1, 0, 0]], AXLES: {},
    buildWheelLayers: () => ({ rotating: { kind: "rot" }, fixed: { kind: "fix" } }) };
  const g = ctx.CarWheels.createGarage({ createMesh: (d) => { calls++; if (failNext) { failNext = false; return null; } return d; },
    freeMesh: () => { freed++; } });
  const tiers = { tyres: 1, brakes: 1 };
  g.prepare("k", null, tiers);
  assert.equal(calls, 4);
  assert.equal(freed, 3, "the uploaded three are freed");
  g.prepare("k", null, tiers);
  assert.equal(calls, 8, "same key: rebuilt, not a hit on a null set");
  g.prepare("k", null, tiers);
  assert.equal(calls, 8, "a whole set is kept");
});
