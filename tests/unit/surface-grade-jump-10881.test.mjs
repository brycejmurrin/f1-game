/* surface-grade-jump-10881.test.mjs — G137 (#10881).
 * relaxSignSteps sizes its blend from the edge step |a-b|, then grows the
 * radius until the seam against the unsmoothed shoulder also holds
 * BANK_MAX_EDGE_GRADE (0.05). max(|a|,|b|) halved the radius. |a-b| alone
 * still leaves that seam over the cap when the shoulder is climbing.
 * Synthetic paths, no browser.
 * Run: node --test tests/unit/surface-grade-jump-10881.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = absSrc("js/track/core/surface.js");

function loadSurface(n, total, curv) {
  const src = fs.readFileSync(SRC, "utf8");
  const cap = Number((src.match(/const BANK_MAX_EDGE_GRADE = ([0-9.]+);/) || [])[1]);
  if (!(cap > 0)) throw new Error("BANK_MAX_EDGE_GRADE missing from surface.js");
  const ctx = vm.createContext({
    TrackGeom: { cross: () => [0, 1, 0], MAT: { SAND: 1, SNOW: 2, CONCRETE: 3, GRASS: 0 } },
    TrackSpline: { curvature: (_t, s) => curv(s), cr: () => 0 },
    TrackSpace: { wrap01: (v) => ((v % 1) + 1) % 1, sceneryOriginDelta: () => 0 },
    M4: { lerp: (a, b, t) => a + (b - a) * t, clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)) },
  });
  vm.runInContext(src + "\nglobalThis.TrackSurface = TrackSurface;", ctx, { filename: absSrc("js/track/core/surface.js") });
  return { TM: ctx.TrackSurface, cap };
}

function edgeGrade(prof, n, total) {
  const ds = total / n;
  let max = 0, cuts = 0, peak = 0;
  for (let k = 0; k < n; k++) {
    const a = prof.lift[k] * prof.bsign[k];
    const b = prof.lift[(k + 1) % n] * prof.bsign[(k + 1) % n];
    max = Math.max(max, Math.abs(b - a) / ds);
    if (a !== 0 && b !== 0 && (a > 0) !== (b > 0)) cuts++;
    peak = Math.max(peak, prof.lift[k]);
  }
  return { max, cuts, peak };
}

function flipAt(total, at) {
  return (s) => (((s / total) % 1 + 1) % 1) < at ? 0.02 : -0.02;
}

test("a camber reversal at the apex holds BANK_MAX_EDGE_GRADE (#10881)", () => {
  const n = 1000, total = 10000;
  const { TM, cap } = loadSurface(n, total, flipAt(total, 0.5));
  const prof = TM.bankingProfile({
    n, total, hw: new Float32Array(n).fill(6),
    def: { id: "grade-jump", bankZones: [{ frac: 0.5, angleDeg: 18, widthM: 400 }] },
  });
  assert.ok(prof, "the inflection zone builds a profile");
  const { max, cuts, peak } = edgeGrade(prof, n, total);
  assert.ok(cuts >= 1, "the inflection is an opposite-sign step, not a gap of flat nodes");
  assert.ok(peak > 1, `the zone still banks away from the blend (peak lift ${peak})`);
  assert.ok(max <= cap, `edge grade ${max} exceeds BANK_MAX_EDGE_GRADE ${cap}`);
});

test("a sign flip on a climbing shoulder holds BANK_MAX_EDGE_GRADE (#10881)", () => {
  // The hump is centred past the curvature flip, so |a-b| at the cut is smaller
  // than the shoulder the blend has to meet. ds = 4 m, as on the shipped circuits.
  const n = 2000, total = 8000;
  const { TM, cap } = loadSurface(n, total, flipAt(total, 0.5));
  const prof = TM.bankingProfile({
    n, total, hw: new Float32Array(n).fill(6),
    def: { id: "grade-seam", bankZones: [{ frac: 0.53, angleDeg: 18, widthM: 1000 }] },
  });
  assert.ok(prof, "the offset hump builds a profile");
  const { max, cuts, peak } = edgeGrade(prof, n, total);
  assert.ok(cuts >= 1, "the flip is an opposite-sign step");
  assert.ok(peak > 1, `the hump still banks (peak lift ${peak})`);
  assert.ok(max <= cap, `edge grade ${max} exceeds BANK_MAX_EDGE_GRADE ${cap}`);
});
