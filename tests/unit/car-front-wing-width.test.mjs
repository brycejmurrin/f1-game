// The front wing is NARROWER than the car it is bolted to.
//
// This is a regulation invariant, not a style preference. F1 caps the front
// wing roughly 100 mm inboard of the front tyre's outer face on each side
// (1800 mm against a 2000 mm car in 2022-25; ~1700 against 1900 for 2026), and
// that gap is what the endplate exists to use — the wake is pushed AROUND the
// outside of the tyre. A wing wider than the tyres is not a car.
//
// Ours was. Measured on the default build, the widest vertex in the whole car
// was (±1.045, 0.042, 2.570) — the endplate footplate, which grows outboard —
// against a tyre face at 0.950. The car was 2.09 m across the WING and 1.90 m
// across the WHEELS, where 1.90 m is exactly the 2026 maximum: the track was
// already right and the wing was the outlier.
//
// Swept over EVERY aero option rather than the default, because calibrating on
// the default alone is precisely what left `outwash_max` and `reg26_concept`
// sitting 5 mm proud — their spec-3 endplate adds an outboard kick and a curled
// outwash lip that the default endplate does not have.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadParts } from "../../tools/car/parts-sweep.mjs";

const M = loadParts();
// The tyre face is ONE datum, CarBodyGeom.FRONT_TYRE_OUTER (js/car/car-body-geom.js:
// addWheel's centre 0.79 + half its 0.32 width). Read, never restated: a copy here
// went stale silently when the track moved (#10148 m3). car-body-geom.js has no
// load-time dependency, so it evaluates alone.
const geomCtx = vm.createContext({ Math, Object, Array, Number, Map, Set, WeakMap, Float32Array });
const GEOM_SRC = absSrc("js/car/car-body-geom.js");
vm.runInContext(fs.readFileSync(GEOM_SRC, "utf8"), geomCtx, { filename: absSrc("js/car/car-body-geom.js") });
const FRONT_TYRE_OUTER = vm.runInContext("CarBodyGeom.FRONT_TYRE_OUTER", geomCtx);

test("the front tyre face is the car's widest point, inside the 2026 1.90 m cap", () => {
  // A widened track now passes the wing checks below on its own, so the
  // regulation cap is what fails it until someone re-reads the wing against it.
  assert.equal(typeof FRONT_TYRE_OUTER, "number");
  assert.ok(FRONT_TYRE_OUTER > 0.8 && FRONT_TYRE_OUTER * 2 <= 1.90 + 1e-9,
    `front track ${(FRONT_TYRE_OUTER * 2).toFixed(3)} m across the tyres; 2026 max 1.90 m`);
});

function wingHalfWidth(aeroId) {
  const setup = aeroId ? { aero: aeroId } : {};
  const tiers = M.Parts.getVisualTiers ? M.Parts.getVisualTiers(setup) : {};
  const d = M.Car3D.buildComplete([0.8, 0.4, 0.1], [0.1, 0.1, 0.1],
    { parts: tiers || {}, measure: true });
  const fw = (d.parts || []).find((p) => p.name === "frontWing");
  assert.ok(fw, `no frontWing section built for aero=${aeroId || "(default)"}`);
  return Math.abs(fw.centreM[0]) + fw.sizeM[0] / 2;
}

test("no aero option puts the front wing outboard of the front tyre", () => {
  const aero = M.Parts.CATALOG.find((c) => c.id === "aero");
  assert.ok(aero && aero.options.length >= 20,
    "expected the full aero catalog, got " + (aero ? aero.options.length : 0));
  const proud = [];
  for (const opt of aero.options) {
    const half = wingHalfWidth(opt.id);
    if (half > FRONT_TYRE_OUTER) proud.push(`${opt.id} ${half.toFixed(3)}`);
  }
  assert.deepEqual(proud, [],
    `front wing wider than the tyre face ${FRONT_TYRE_OUTER.toFixed(3)} m ` +
    `(a wing wider than the car is not a car)`);
});

test("no team wingStyle puts the front wing outboard of the tyre", () => {
  const proud = [];
  for (const team of M.Teams.LIST) {
    const d = M.Car3D.buildComplete(team.color, team.color2,
      { teamId: team.id, measure: true });
    const fw = (d.parts || []).find((p) => p.name === "frontWing");
    assert.ok(fw, `no frontWing section for team ${team.id}`);
    const half = Math.abs(fw.centreM[0]) + fw.sizeM[0] / 2;
    if (half > FRONT_TYRE_OUTER) proud.push(`${team.id} ${half.toFixed(3)}`);
  }
  assert.deepEqual(proud, [],
    `team wingStyle pushed the wing past the tyre face ${FRONT_TYRE_OUTER.toFixed(3)} m`);
});

test("the front wing still fills the width a wing should", () => {
  // The other direction, so "fix" the above by shrinking the wing to nothing
  // fails too. Real ratio is 1700/1900 = 0.895 of the tyre-face width; hold the
  // default within a sane band of it rather than pinning an exact number.
  const half = wingHalfWidth(null);
  const ratio = half / FRONT_TYRE_OUTER;
  assert.ok(ratio >= 0.82 && ratio <= 0.95,
    `default front wing is ${(ratio * 100).toFixed(1)}% of the tyre-face ` +
    `half-width; the regulation ratio is ~89.5%`);
});

test("FRONT_TYRE_OUTER is the built front tyre's tread face, not a restated number (#11841 B2)", () => {
  // The built front wheel's tread (the band at >= 94% of the 0.34 m radius) reaches
  // exactly the datum. Hub nut, sidewall bulge and ink sit a few mm proud of it by
  // design and are left out by the radius cut.
  const d = M.Car3D.buildComplete([0.8, 0.4, 0.1], [0.1, 0.1, 0.1], { parts: {}, measure: true });
  const w = d.parts.find((p) => p.name === "wheels"), A = M.Car3D.AXLES;
  assert.ok(w, "no wheels section built");
  let maxX = 0;
  for (let i = w.from; i < w.to; i++) {
    const x = Math.abs(d.pos[i * 3]), dy = d.pos[i * 3 + 1] - A.wheelY, dz = d.pos[i * 3 + 2] - A.frontZ;
    if (Math.abs(dz) < 0.5 && Math.hypot(dy, dz) >= 0.34 * 0.94) maxX = Math.max(maxX, x);
  }
  assert.ok(Math.abs(maxX - FRONT_TYRE_OUTER) < 1e-6,
    `built front tread face |x| ${maxX.toFixed(4)} m vs FRONT_TYRE_OUTER ${FRONT_TYRE_OUTER.toFixed(4)} m`);
});
