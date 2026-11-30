// COTA trackside pins (trackside-accuracy pass, 2026-11-30).
//
// Builds cota in the track VM and checks the run-off/verge patches by id:
//   1. T1 and T12 run-off are painted paved bands (red / white / blue), not
//      the red-soil slab that read as a dirt bank.
//   2. The 2024 track-limits turf verges (inside T6, T13, T14, T15) and the
//      T11 exit resin-gravel insert all emit — none footprint-rejected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));

const env = buildContext({ assets: false });
const def = env.Tracks.LIST.find((d) => d.id === "cota");
const track = env.Tracks.build(def, {});
const diag = track.modelDiagnostics || null;

test("cota builds with model diagnostics", () => {
  assert.ok(diag && Array.isArray(diag.emitted), "modelDiagnostics.emitted present");
});

test("T1 and T12 run-off are eight painted bands each", () => {
  const ids = new Set(diag.emitted.map((e) => e.id));
  for (const base of ["cota-t1-runoff", "cota-t12-runoff"])
    for (let i = 0; i < 8; i++) assert.ok(ids.has(`${base}-${i}`), `${base}-${i} emitted`);
  assert.equal(ids.has("cota-t1-runoff"), false, "the single red-soil slab is gone");
});

test("2024 turf verges and T11 resin gravel emit, none suppressed", () => {
  const ids = new Set(diag.emitted.map((e) => e.id));
  const want = ["cota-t6-turf", "cota-t13-turf", "cota-t14-turf", "cota-t15-turf", "cota-t11-resin-gravel"];
  for (const id of want) assert.ok(ids.has(id), `${id} emitted`);
  const sup = diag.suppressed.map((d) => d.id).filter((id) => want.includes(id));
  assert.equal(sup.length, 0, `suppressed: ${sup.join(", ")}`);
});

test("T12 paint stays in front of its TecPro (gap + depth < tyreWall gap)", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/circuits/scenery/cota.js"), "utf8");
  const paint = /paintedRunoff\(0\.63, 1, ([\d.]+), ([\d.]+),/.exec(src);
  const wallGap = /tyreWall\(0\.61,\s*0\.66,\s*1, ([\d.]+),/.exec(src);
  assert.ok(paint && wallGap, "T12 paint and T12 tyreWall present");
  assert.ok(Number(paint[1]) + Number(paint[2]) < Number(wallGap[1]), "paint ends before the barrier");
});
