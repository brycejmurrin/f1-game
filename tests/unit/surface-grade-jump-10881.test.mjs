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
    Log: { info() {}, warn() {}, error() {}, enabled: () => false },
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

// #11011 G346: a blend radius over n (a tiny loop) indexed signed[] with a
// negative `(x + n) % n`, so every window summed NaN and no node was relaxed:
// the full 7.65 m camber flip stood as one step.
test("a blend radius larger than n wraps every index (#11011 G346)", () => {
  const n = 16, total = 16;
  const { TM } = loadSurface(n, total, (s) => (((s / total) % 1 + 1) % 1 < 0.5 ? 0.3 : -0.3));
  const prof = TM.bankingProfile({
    n, total, hw: new Float32Array(n).fill(6),
    def: { id: "tiny-loop", bankZones: [{ frac: 0.5, angleDeg: 18, widthM: total }] },
  });
  assert.ok(prof, "the zone builds a profile");
  for (let k = 0; k < n; k++) assert.ok(Number.isFinite(prof.lift[k]), `lift[${k}] ${prof.lift[k]}`);
  let step = 0;
  for (let k = 0; k < n; k++) {
    const a = prof.lift[k] * prof.bsign[k], b = prof.lift[(k + 1) % n] * prof.bsign[(k + 1) % n];
    step = Math.max(step, Math.abs(b - a));
  }
  assert.ok(step < 1, `the camber flip was relaxed (largest edge step ${step.toFixed(3)} m)`);
});

// #11011 G342: the pit-side ease returned before the `dist >= outerW` floor
// clamp, so with the complex's edge within 8 m of outerW the ground at outerW
// sat between the apron level and the floor.
test("the pit-side ease reaches the floor by outerW (#11011 G342)", () => {
  const n = 100, total = 400;
  const { TM } = loadSurface(n, total, () => 0);
  const track = {
    n, total, hw: new Float32Array(n).fill(6), py: new Float32Array(n).fill(5),
    px: new Float32Array(n), pz: new Float32Array(n),
    pit: { side: 1, painted: false, off: { outer: 20 }, bay: { depth: 6 },
           keep: new Float32Array(n).fill(26), w: new Float32Array(n).fill(1) },
  };
  const p = TM.profile({ id: "pit-blend", terrainOuter: 30 }, track);
  assert.equal(p.outerW, 30);
  assert.equal(p.heightAt(5, 30, 1), p.floorY, "the pit side at outerW is the floor");
  assert.equal(p.heightAt(5, 30, 1), p.heightAt(5, 30, 0), "both sides agree at outerW");
  assert.ok(Math.abs(p.heightAt(5, 26, 1) - (5 - 0.03)) < 1e-9, "the apron edge still holds level");
  const mid = p.heightAt(5, 28, 1);
  assert.ok(mid < 5 - 0.03 && mid > p.floorY, `the ease runs between them (${mid})`);
});

// #12419 M3: the pit-side branch ran before the floor clamp, so a complex whose
// edge (`keep`) lies past outerW held the apron level beyond outerW.
test("a pit complex wider than outerW still meets the floor past outerW (#12419 M3)", () => {
  const n = 100, total = 400;
  const { TM } = loadSurface(n, total, () => 0);
  const track = {
    n, total, hw: new Float32Array(n).fill(6), py: new Float32Array(n).fill(5),
    px: new Float32Array(n), pz: new Float32Array(n),
    pit: { side: 1, painted: false, off: { outer: 40 }, bay: { depth: 6 },
           keep: new Float32Array(n).fill(40), w: new Float32Array(n).fill(1) },
  };
  const p = TM.profile({ id: "pit-wide", terrainOuter: 30 }, track);
  assert.equal(p.outerW, 30);
  for (const dist of [30, 35, 40, 60]) assert.equal(p.heightAt(5, dist, 1), p.floorY, `pit side at ${dist} m is the floor`);
  assert.ok(Math.abs(p.heightAt(5, 20, 1) - (5 - 0.03)) < 1e-9, "inside outerW the apron still holds level");
});
