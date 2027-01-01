/* track-line-circuits.test.mjs — the RELAXED racing line on REAL circuits
 * (TrackLine.bake through the headless track build). The synthetic-track
 * geometry is track-line.test.mjs; this is the audit that motivated the
 * relaxation (docs/notes/RACING-LINE-RESEARCH.md): the line must stay on the
 * road, never lurch between nodes, and — in the AI's own corner-speed model,
 * evaluated on the line's OWN curvature — never be slower than driving the
 * centreline. The knot-only bake failed the last one on every circuit.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const require2 = createRequire(import.meta.url);
const { buildContext } = require2("../../tools/track/verify-track.cjs");
const { createGame } = require2("../../tools/lib/game-vm.cjs");
const Tracks = buildContext();
// Relative use only — the same model on both sides of every comparison, so
// no absolute speed here reaches anything (PHYSICS.md §curvature channels).
// The cornering, top-speed, brake and accel budgets are the DRIVING LINE's own
// build() fallbacks (DrivingLine.DEFAULTS), read from the module, not copied.

function loadDrivingLine() {
  const sandbox = { Math, Float32Array, console, M4: { clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) } };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/render/shared/driving-line.js"), "utf8"), ctx,
    { filename: absSrc("js/render/shared/driving-line.js") });
  return vm.runInContext("DrivingLine", ctx, { filename: "track-line-circuits:evaluate" });
}
const DL = loadDrivingLine().DEFAULTS;
const LAT = DL.latMax, VMAX = DL.vTop, MARGIN = 1.2;

function build(id) {
  const def = Tracks.LIST.find((d) => d.id === id);
  assert.ok(def, `no circuit ${id}`);
  return Tracks.build(def);
}
// The offset curve's curvature, exactly — the expression the bake minimises.
const lineCurv = (t) => Tracks._vmContext.TrackLine.lineCurvature(t);
// The centreline in the SAME frame: the node geometry the line is relaxed
// against (track.lineRoadK, line.js roadK), not track.curv's ±12 m smoothing,
// which reads every hairpin gentler than the road and so flattered the road.
const roadCurv = (t) => t.lineRoadK || t.curv;
const cornerTime = (k, n, ds) => {
  let s = 0;
  for (let i = 0; i < n; i++) s += ds / Math.min(VMAX, Math.sqrt(LAT / Math.max(Math.abs(k[i]), 1e-5)));
  return s;
};
// The same under a brake / accel budget — the DRIVING LINE display's own
// forward/backward sweep (js/render/shared/driving-line.js), so a straighter
// corner EXIT counts. cornerTime is grip-limited at every node and cannot see
// one; on the street circuits it reads the relaxed line as a hair slower than
// the centreline while this reads it 7-11 % faster (tools/track/line-audit.mjs).
const BRAKE = DL.brake * DL.brakeMul, ACCEL = DL.accel;
function lapTime(k, n, ds) {
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.min(VMAX, Math.sqrt(LAT / Math.max(Math.abs(k[i]), 1e-5)));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) { const nx = (i + 1) % n; v[i] = Math.min(v[i], Math.sqrt(v[nx] * v[nx] + 2 * BRAKE * ds)); }
    for (let i = 0; i < n; i++) { const pv = (i - 1 + n) % n; v[i] = Math.min(v[i], Math.sqrt(v[pv] * v[pv] + 2 * ACCEL * ds)); }
  }
  let s = 0;
  for (let i = 0; i < n; i++) s += ds / v[i];
  return s;
}

for (const id of ["monza", "spa", "silverstone"]) {
  test(`${id}: the line stays on the road, never lurches, and is no slower than the centreline`, () => {
    const t = build(id);
    const n = t.n, ds = t.total / n;
    assert.ok(t.line && t.line.length === n && t.lineCorners.length >= 8, `${id} baked ${t.lineCorners.length} corners`);
    let maxStep = 0;
    for (let i = 0; i < n; i++) {
      assert.ok(Math.abs(t.line[i]) <= Math.max(t.hw[i] - MARGIN, 0.5) + 1e-3, `${id}: off the road at node ${i}`);
      const d = Math.abs(t.line[(i + 1) % n] - t.line[i]);
      if (d > maxStep) maxStep = d;
    }
    // 0.5 m/m across a 4 m node: Monza's first chicane measures 0.46 (the road
    // itself turns 90° there); the knot bake's overlap lurches were 0.58–0.68.
    assert.ok(maxStep <= 0.5 * ds + 1e-6, `${id}: a ${maxStep.toFixed(2)} m step between nodes (${(maxStep / ds).toFixed(2)} m/m)`);
    const tLine = cornerTime(lineCurv(t), n, ds), tRoad = cornerTime(roadCurv(t), n, ds);
    assert.ok(tLine <= tRoad, `${id}: the line's own curvature costs ${tLine.toFixed(1)} s of corner time against the centreline's ${tRoad.toFixed(1)} s`);
  });
}

// Under the brake / accel sweep the line must beat the centreline on EVERY
// circuit shape — the street layouts included, where the grip-only model
// reads it as a wash (2026-09-16: +6.9 % zandvoort, +11 % baku / singapore).
// 5 % is well under every measured value and well over what a re-bake moves.
for (const id of ["monza", "spa", "silverstone", "monaco", "baku", "singapore", "zandvoort"]) {
  test(`${id}: under a brake/accel budget the line is at least 5 % faster than the centreline`, () => {
    const t = build(id);
    const n = t.n, ds = t.total / n;
    const lLine = lapTime(lineCurv(t), n, ds), lRoad = lapTime(roadCurv(t), n, ds);
    assert.ok(lLine <= 0.95 * lRoad, `${id}: ${lLine.toFixed(1)} s on the line against ${lRoad.toFixed(1)} s on the centreline (${(100 * (1 - lLine / lRoad)).toFixed(2)} %)`);
  });
}

test("monza: the long corners with a clear approach turn in from the outside and apex on the inside", () => {
  // Mirrors ai-racecraft-vm's live check (which drives an AI car through
  // them) on the baked table itself: approach 45 m before the turn-in on the
  // outside by 2.5 m, apex on the inside by 4 m of the 8 m half-width. The
  // AI blends lane and line, so the line must be further inside than the
  // car is asked to be.
  const t = build("monza");
  const at = (s) => { s = ((s % t.total) + t.total) % t.total; return t.line[Math.floor(s / t.total * t.n) % t.n]; };
  const all = t.lineCorners;
  const big = all.filter((k) => k.len > 40 && !all.some((o) => o !== k && Math.abs(o.sApex - k.sApex) < 120));
  assert.ok(big.length >= 3, `expected several long corners with a clear approach, got ${big.length}`);
  for (const k of big) {
    const ap = at(k.s0 - 45) * k.inside, apex = at(k.sApex) * k.inside;   // + = toward the inside
    assert.ok(ap <= -2.5, `corner at s=${k.s0.toFixed(0)}: approach not outside (${ap.toFixed(2)} m toward the inside)`);
    assert.ok(apex >= 4.0, `corner at s=${k.s0.toFixed(0)}: apex not inside (${apex.toFixed(2)} m)`);
  }
});

// #2545 — the lap's seam (node n-1 → 0) is no special place: every circuit's line crosses it with
// a step the slope cap allows. jeddah's seam step (0.898 m on a 4 m node) is the steepest, the
// middle of a smooth 0.7–1.1 m/node crossing, not a jump; mosport is next at 0.384 m.
test("every circuit: the line's step across the lap seam is within SLOPE_MAX", () => {
  const SLOPE_MAX = Tracks._vmContext.TrackLine.SLOPE_MAX;
  const bad = [];
  for (const def of Tracks.LIST) {
    const t = Tracks.build(def), n = t.n, ds = t.total / n;
    const seam = Math.abs(t.line[0] - t.line[n - 1]);
    if (!(seam <= SLOPE_MAX * ds + 1e-6)) bad.push(`${def.id}: ${seam.toFixed(3)} m > ${(SLOPE_MAX * ds).toFixed(3)} m`);
  }
  assert.deepEqual(bad, []);
});

// #16376 — a centreline whose points are too sparse for a corner puts the turning at one point and leaves the road
// either side nearly straight; the AI brakes for that point. Radius is the circle through three road points spread
// over `w` metres, the tightest in the stretch.
function minRadius(t, a, b, w) {
  const ds = t.total / t.n;
  const P = (s) => {
    const f = ((s % t.total) + t.total) % t.total / ds, i = Math.floor(f) % t.n, j = (i + 1) % t.n, u = f - Math.floor(f);
    return [t.px[i] + (t.px[j] - t.px[i]) * u, t.pz[i] + (t.pz[j] - t.pz[i]) * u];
  };
  let min = Infinity;
  for (let s = a; s <= b; s++) {
    const A = P(s - w / 2), B = P(s), C = P(s + w / 2);
    const area2 = Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]));
    min = Math.min(min, Math.hypot(A[0] - B[0], A[1] - B[1]) * Math.hypot(C[0] - B[0], C[1] - B[1]) * Math.hypot(A[0] - C[0], A[1] - C[1]) / (2 * area2));
  }
  return min;
}

test("baku: Turn 15 is the 30-40 m corner the real one is over 50-70 m of road (#16376)", () => {
  const t = build("baku");
  for (const w of [50, 60, 70]) {
    const r = minRadius(t, T15[0], T15[1], w);
    assert.ok(r > 29.5 && r < 40.5, `over ${w} m: ${r.toFixed(1)} m`);
  }
});

// The radius over 24 m against the radius over 100 m; the base measured 0.42-0.58 here.
for (const [id, a, b] of [["istanbul", 2200, 2800], ["catalunya", 2740, 2900], ["catalunya", 4180, 4380], ["madrid", 4060, 4260]]) {
  test(`${id} ${a}-${b} m: no single point is far tighter than the corner around it (#16376)`, () => {
    const t = build(id), near = minRadius(t, a, b, 24), wide = minRadius(t, a, b, 100);
    assert.ok(near > 0.7 * wide, `${near.toFixed(1)} m over 24 m against ${wide.toFixed(1)} m over 100 m`);
  });
}

// One AI car alone on the road at PACE 1: [s, km/h, planning on the racing line] per tick of one flying lap.
// Baku T15 by its curated turn (fraction 0.603 of the lap); the three Qatar places the issue names, from just before each brake to its end.
const T15 = [3500, 3700], QATAR = [[1600, 1710], [3440, 3540], [3710, 3770]];
async function soloLap(track) {
  const g = await createGame({ track, carMeshes: false, storage: { difficulty: "hard", tyreWear: "off" } });
  try {
    g.apex.setPhysics({ pace: 1 }); g.apex.seed(1); await g.race(track); g.aiOnly();
    const cars = g.G.cars, c = cars.filter((x) => !x.isPlayer).sort((a, b) => b.tierV * b.skill - a.tierV * a.skill)[0];
    cars.forEach((x, j) => { if (x !== c && !x.retired) g.apex.retire(j, "alone"); });
    const lap0 = (c.lap || 0) + 1, rows = [];
    for (let f = 0; f < 60 * 300 && (c.lap || 0) <= lap0; f++) {
      g.step(1, 1 / 60);
      if ((c.lap || 0) === lap0) rows.push([c.s, c.speed * 3.6, !!(c._lk && c._lk.on)]);
    }
    assert.ok(rows.length > 3600, `${track}: a whole flying lap (${rows.length} ticks)`);
    return rows;
  } finally { g.close(); }
}
const between = (rows, a, b) => rows.filter((r) => r[0] >= a && r[0] <= b);

test("qatar: an AI car alone plans its braking on the racing line through the linked fast corners (#16376)", { timeout: 300_000 }, async () => {
  const rows = await soloLap("qatar");
  const bad = [];
  for (const [a, b] of QATAR) {
    const seg = between(rows, a, b), off = seg.filter((r) => !r[2]);
    assert.ok(seg.length > 20, `${a}-${b} m sampled (${seg.length})`);
    if (off.length) bad.push(`${a}-${b} m: ${off.length} of ${seg.length} ticks planned on the road, first at ${off[0][0].toFixed(0)} m`);
  }
  assert.deepEqual(bad, []);
});

test("baku: an AI car alone takes Turn 15 under 110 km/h (#16376)", { timeout: 300_000 }, async () => {
  const low = Math.min(...between(await soloLap("baku"), ...T15).map((r) => r[1]));
  assert.ok(low < 110, `${low.toFixed(1)} km/h`);
});

test("istanbul: an AI car alone does not brake inside Turn 8 (#16376)", { timeout: 300_000 }, async () => {
  const seg = between(await soloLap("istanbul"), 2200, 2800);
  let peak = 0, drop = 0;
  for (const r of seg) { peak = Math.max(peak, r[1]); drop = Math.max(drop, peak - r[1]); }
  assert.ok(drop < 4, `it loses ${drop.toFixed(1)} km/h`);
});
