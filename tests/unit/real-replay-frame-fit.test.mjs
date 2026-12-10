// REAL REPLAY frame fit (js/race/real-replay.js, js/data/real-race-tab.js) on the real Baku build.
// OpenF1's x/y for one of Russell's laps (a 2 Hz excerpt in the fixture) lands on the game's centreline
// within the road width, mirrored and turned as the feed's frame is, running the lap forward and 5.9 km
// long; and the spatial search behind the fit keeps exhaustive nearest matches. Split from
// real-replay-vm.test.mjs (M1-15).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
import { ROOT, FIXTURE, TOTAL_REAL, host, line, transportReplay } from "../helpers/real-replay-fixtures.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

// The feed→world transform trackTrace applies, as an independent oracle (RealReplay exports no single-point mapper, #7319 R6).
const mapPoint = (fit, x, y) => { const yy = fit.refl * y, cos = Math.cos(fit.th), sin = Math.sin(fit.th); return [cos * x - sin * yy + fit.tx, sin * x + cos * yy + fit.ty]; };

test("Russell's real lap lands on the game's Baku centreline: mirrored, turned, forward, 5.9 km", async () => {
  const g = await createGame({ track: "baku" });
  try {
    const R = vm.runInContext("RealReplay", g.ctx);
    const track = g.G.track;
    assert.ok(track && track.n > 1000 && Math.abs(track.total - TOTAL_REAL) < 150, "the game's Baku is the real length: " + track.total);
    const ex = FIXTURE.locationExcerpt;
    const pts = ex.rows.map((r) => [r[1] / 10, r[2] / 10]);
    const fit = R.fitFrame(track, pts);
    assert.ok(fit, "a fit");
    assert.ok(fit.rms < 7, "inside the road width (the fit pairs against a coarse centreline): rms " + fit.rms);
    assert.equal(fit.refl, -1, "OpenF1's frame is the mirror of the game's (+Y up, x/z ground)");
    // The trace as the engine keeps it: [t, x, y]* with t in seconds from lights out.
    const raw = Float32Array.from(ex.rows.flatMap((r) => [r[0] / 1000, r[1] / 10, r[2] / 10]));
    const tr = R.trackTrace(track, fit, raw);
    assert.equal(tr.n, ex.rows.length);
    const point = mapPoint(fit, raw[114 * 3 + 1], raw[114 * 3 + 2]);
    const nearest = vm.runInContext("Tracks", g.ctx).project(track, point[0], point[1]);
    let gapError = tr.prog[114] - nearest.s; gapError -= track.total * Math.round(gapError / track.total);
    assert.ok(Math.abs(gapError) < 3, "the recorded 1.381s interval recovers its position: " + gapError);
    const len = tr.prog[tr.n - 1] - tr.prog[0];
    assert.ok(len > 5700 && len < 6100, "one lap of progress: " + len);
    let back = 0;
    for (let i = 1; i < tr.n; i++) if (tr.prog[i] < tr.prog[i - 1] - 0.5) back++;
    assert.equal(back, 0, "never backwards");
    let worst = 0;
    for (let i = 0; i < tr.n; i++) worst = Math.max(worst, Math.abs(tr.x[i]));
    assert.ok(worst < 14, "the racing line stays near the road: " + worst);
    const at = R.sampleAt(tr, (raw[3 * 100] + raw[3 * 101]) / 2, {});
    assert.ok(at.speed > 25 && at.speed < 95, "a racing speed between two samples: " + at.speed);
    assert.ok(!at.before && !at.ended);
    assert.ok(R.sampleAt(tr, raw[0] - 5, {}).before, "before its data: on the grid");
    assert.ok(R.sampleAt(tr, tr.end + R.ENDED_S + 1, {}).ended, "after its data: stopped");
    // buildTraces fits on the winner's fastest lap when the whole race is there; with only this
    // excerpt on the winner it falls back to the first minutes after the start.
    const built = R.buildTraces(track, { drivers: [{ num: 63, pos: 1, code: "RUS", laps: [], lapStart: [] }] }, { cars: { 63: raw } });
    assert.ok(built && built.fit && built.byNum.get(63).n === tr.n);
  } finally { g.close(); }
});

test("WATCH tries a second reference when the first lap has no samples", async () => {
  const g = await createGame({ track: "baku", carMeshes: false });
  try {
    const R = vm.runInContext("RealReplay", g.ctx);
    const raw = Float32Array.from(FIXTURE.locationExcerpt.rows.flatMap((r) => [r[0] / 1000, r[1] / 10, r[2] / 10]));
    const winner = { num: 63, pos: 1, code: "RUS", lapStart: [0, 115, 4000, 4120] };
    const alternate = { num: 1, pos: 2, code: "VER", lapStart: [0, 115, raw[0], raw.at(-3)] };
    const track = g.G.track;
    assert.equal(R.buildTraces(track, { drivers: [winner] }, { cars: { 63: raw } }), null, "the classified winner has no samples in its reference interval");
    const alternateOnly = R.buildTraces(track, { drivers: [alternate] }, { cars: { 1: raw } });
    assert.ok(alternateOnly && alternateOnly.fit.rms < 7);
    const built = R.buildTraces(track, { drivers: [winner, alternate] }, { cars: { 63: raw, 1: raw } });
    assert.ok(built, "a missed winner interval does not invalidate the alternate recording");
    assert.deepEqual(built.fit, alternateOnly.fit);
    assert.equal(built.byNum.get(63).n, FIXTURE.locationExcerpt.rows.length);
    assert.equal(built.byNum.get(1).n, FIXTURE.locationExcerpt.rows.length);
  } finally { g.close(); }
});

test("frame-fit spatial search preserves exhaustive nearest matches, ties, and the exact Baku fit", async () => {
  const source = fs.readFileSync(path.join(ROOT, "js/race/real-replay.js"), "utf8");
  const start = source.indexOf("    function index(ids, axis) {"), end = source.indexOf("    const cs = centroid(S), ct = centroid(C);");
  assert.ok(start > 0 && end > start, "the index and unchanged ICP boundary are present");
  // Keep the production fit and replace only its search with the previous
  // exhaustive oracle. Compare every returned float, not a looser RMS bound.
  const exhaustive = "    const near = (x, y) => { let b = 0, bd = Infinity; for (let i = 0; i < C.length; i++) { const dx = C[i][0] - x, dy = C[i][1] - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; b = i; } } return b; };\n";
  const load = (code) => vm.runInNewContext(code + "; RealReplay", { M4: { clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)) } });
  const oldMapper = "    const mapper = (refl, th, tx, ty) => (p) => { const x = p[0], y = refl * p[1], cos = Math.cos(th), sin = Math.sin(th); return [cos * x - sin * y + tx, sin * x + cos * y + ty]; };\n";
  const linear = load((source.slice(0, start) + exhaustive + source.slice(end)).replace(/    const mapper = [\s\S]*?(?=    let best = null;)/, oldMapper));
  // Observe just the nearest indices as well, so duplicate points and exact
  // distance ties cannot hide behind an otherwise acceptable final fit.
  const nearest = load(source.replace("    const cs = centroid(S), ct = centroid(C);", "    return pts.map((p) => near(p[0], p[1]));"));
  const coords = Array.from({ length: 96 }, (_, i) => [((i * 17) % 13) - 6, ((i * 7) % 11) - 5]);
  coords.push(...coords.slice(0, 16));
  const track = { n: coords.length, total: 1000, px: coords.map((p) => p[0]), pz: coords.map((p) => p[1]) };
  const queries = coords.concat(Array.from({ length: 128 }, (_, i) => [(i % 17) - 8.5, (i % 19) - 9.5]), [[1e6, 1e6], [-1e6, -1e6]]);
  const expected = queries.map(([x, y]) => {
    let best = 0, distance = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const dx = coords[i][0] - x, dy = coords[i][1] - y, d = dx * dx + dy * dy;
      if (d < distance) { distance = d; best = i; }
    }
    return best;
  });
  assert.deepEqual(host(nearest.fitFrame(track, queries)), expected, "smallest original index wins every nearest-neighbour tie");
  const g = await createGame({ track: "baku" });
  try {
    const R = vm.runInContext("RealReplay", g.ctx);
    const pts = FIXTURE.locationExcerpt.rows.map((r) => [r[1] / 10, r[2] / 10]);
    assert.deepEqual(host(R.fitFrame(g.G.track, pts)), host(linear.fitFrame(g.G.track, pts)), "same winning transform, handedness, residual, and sample count");
    for (const refl of [1, -1]) {
      const trace = coords.map(([x, y]) => [x * 0.8 - y * 0.6 + 150, refl * (x * 0.6 + y * 0.8) - 200]);
      assert.deepEqual(host(R.fitFrame(track, trace)), host(linear.fitFrame(track, trace)), "same fit on a repeated, crossing centreline with handedness " + refl);
    }
  } finally { g.close(); }
});

test("trackTrace reuses one transform per trace and reads the fit on every call", () => {
  const source = fs.readFileSync(path.join(ROOT, "js/race/real-replay.js"), "utf8");
  const calls = { sin: 0, cos: 0 }, math = Object.create(Math);
  for (const key of ["sin", "cos"]) math[key] = (x) => { calls[key]++; return Math[key](x); };
  const track = { total: 10000 }, fit = { refl: -1, th: 0.41, tx: 120, ty: -44 };
  const project = (_track, x, z) => ({ s: x + 500, lat: z });
  const R = vm.runInNewContext(source + "; RealReplay", { Math: math, M4: { clamp: (x) => x }, Tracks: { project } }, { filename: absSrc("js/race/real-replay.js") });
  const raw = Float32Array.from(Array.from({ length: 1000 }, (_, i) => [i * 0.5, i * 2, Math.sin(i / 30)]).flat());
  const actual = R.trackTrace(track, fit, raw);
  assert.deepEqual(calls, { sin: 1, cos: 1 }, "one trig pair per trace, independent of sample count");
  const expected = Array.from({ length: actual.n }, (_, i) => {
    const w = mapPoint(fit, raw[i * 3 + 1], raw[i * 3 + 2]);
    return project(track, w[0], w[1]);
  });
  assert.deepEqual(Array.from(actual.prog), Array.from(Float32Array.from(expected.map((p) => p.s))), "unchanged projection floats");
  assert.deepEqual(Array.from(actual.x), Array.from(Float32Array.from(expected.map((p) => p.lat))), "unchanged lateral floats");
  fit.th += 0.25;
  assert.notDeepEqual(Array.from(R.trackTrace(track, fit, raw).prog), Array.from(actual.prog), "a mutated fit angle is read on the next trace, not cached");
  assert.equal(R.mapPoint, undefined, "no test-only single-point mapper is exported (#7319 R6)");
});

test("WATCH projection recovers telemetry gaps on straights, corners and the lap seam", () => {
  const { buildContext } = require("../../tools/track/verify-track.cjs");
  const Tracks = buildContext();
  const R = vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/race/real-replay.js"), "utf8") + "; RealReplay", { Tracks, M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) } }, { filename: absSrc("js/race/real-replay.js") });
  const track = Tracks.buildCenterline(Tracks.LIST.find((d) => d.id === "monza"), { line: false });
  const frame = { refl: 1, th: 0, tx: 0, ty: 0 }, pose = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
  for (const start of [100, 550, track.total - 220]) {
    const raw = [], truth = [];
    for (let t = 0; t <= 8; t += 0.25) {
      if (t > 0.5 && t < 4.5) continue;
      const s = start + t * 80; Tracks.sample(track, s, pose);
      raw.push(t, pose.p[0], pose.p[2]); truth.push(s);
    }
    const trace = R.trackTrace(track, frame, Float32Array.from(raw));
    const shift = trace.prog[0] - truth[0];
    for (let i = 0; i < truth.length; i++) {
      // Ordinary hinted projection deliberately pays CONT * deltaArc². On
      // Monza's corner, truth=570 with hint=550 projects to 568.155m even
      // without any missing samples. Its existing contract is <6m; the first
      // returning gap sample must instead recover within 1m immediately.
      const returned = trace.t[i] === 4.5;
      assert.ok(Math.abs(trace.prog[i] - truth[i] - shift) < (returned ? 1 : 6),
        `start ${start}, t ${trace.t[i]}: expected ${truth[i] + shift}, got ${trace.prog[i]}`);
      if (returned) {
        const stale = Tracks.project(track, raw[i * 3 + 1], raw[i * 3 + 2], truth[i - 1]);
        assert.ok(stale.dist > 200, "the original local window cannot reach the returning sample");
      }
    }
  }
});

test("gap recovery keeps the established branch through a crossing with an identical world point", () => {
  // Both legs share x/z at the crossing. The unrestricted nearest point owns
  // the earlier deck, while a continuous car belongs to the later deck.
  const n = 1000, total = 4000, crossing = 2200;
  const track = { n, total };
  const project = (_track, x, _z, hint) => {
    const choices = [x, x + 2000];
    let s = hint == null ? choices[0] : choices.reduce((a, b) => Math.abs(a - hint) < Math.abs(b - hint) ? a : b);
    if (hint != null) s = Math.max(hint - 64, Math.min(hint + 64, s));
    return { s, lat: 0, dist: Math.min(...choices.map((a) => Math.abs(a - s))) };
  };
  const R = vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/race/real-replay.js"), "utf8") + "; RealReplay", { Tracks: { project }, M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) } }, { filename: absSrc("js/race/real-replay.js") });
  // Establish the later branch before returning to its shared world position.
  const raw = Float32Array.from([0, 1900, 0, 0.25, 1920, 0, 0.5, 1940, 0, 3.75, crossing - 2000, 0, 4, 220, 0]);
  const trace = R.trackTrace(track, { refl: 1, th: 0, tx: 0, ty: 0 }, raw);
  assert.ok(Math.abs(trace.prog[3] - crossing) < 1);
  assert.ok(Math.abs(trace.prog[4] - 2220) < 1);
});

test("WATCH gap recovery preserves both actual Suzuka crossing branches", () => {
  const { buildContext } = require("../../tools/track/verify-track.cjs");
  const Tracks = buildContext(), track = Tracks.buildCenterline(Tracks.LIST.find((d) => d.id === "suzuka"), { line: false });
  const R = vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/race/real-replay.js"), "utf8") + "; RealReplay", { Tracks, M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) } }, { filename: absSrc("js/race/real-replay.js") });
  const pose = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
  for (const frac of [0.437, 0.845]) {
    const start = frac * track.total - 200, raw = [], times = [0, 0.25, 0.5, 2.5, 2.75, 3];
    for (const t of times) { Tracks.sample(track, start + t * 80, pose); raw.push(t, pose.p[0], pose.p[2]); }
    const trace = R.trackTrace(track, { refl: 1, th: 0, tx: 0, ty: 0 }, Float32Array.from(raw));
    const shift = trace.prog[0] - start;
    for (let i = 1; i < times.length; i++) assert.ok(Math.abs(trace.prog[i] - shift - start - times[i] * 80) < 6,
      `Suzuka branch ${frac}, t ${times[i]}: ${trace.prog[i]}`);
  }
});

test("a trace that joins mid-race takes its lap from the recorded lap starts, not lap 0 (#3665)", () => {
  // A 1 km loop whose arc is x mod 1000; the car's first position is at t=600 s,
  // 100 m into its seventh lap (lap starts every 100 s from lights out).
  const total = 1000, track = { n: 1000, total };
  const project = (_track, x) => ({ s: ((x % total) + total) % total, lat: 0, dist: 0 });
  const R = vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/race/real-replay.js"), "utf8") + "; RealReplay", { Tracks: { project }, M4: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) } }, { filename: absSrc("js/race/real-replay.js") });
  const starts = [0, 100, 200, 300, 400, 500, 600];
  const raw = Float32Array.from([600, 100, 0, 601, 110, 0, 602, 120, 0]);
  const frame = { refl: 1, th: 0, tx: 0, ty: 0 };
  const tr = R.trackTrace(track, frame, raw, starts);
  assert.ok(Math.abs(tr.prog[0] - 6100) < 1e-3, "seventh lap, 100 m in: " + tr.prog[0]);
  assert.ok(Math.abs(tr.prog[2] - 6120) < 1e-3, "and it runs on from there: " + tr.prog[2]);
  // Timing says the lap began, the position still reads just behind the line: the same lap, not one more.
  const late = R.trackTrace(track, frame, Float32Array.from([600.5, 995, 0, 601, 1005, 0]), starts);
  assert.ok(Math.abs(late.prog[0] - 5995) < 1e-3, "the wrap nearest the timing: " + late.prog[0]);
  // buildTraces passes each driver's lap starts through.
  const built = R.buildTraces(track, { drivers: [{ num: 7, pos: 1, code: "AAA", lapStart: starts, laps: [] }] }, { fit: frame, cars: { 7: raw } });
  assert.ok(Math.abs(built.byNum.get(7).prog[0] - 6100) < 1e-3, "buildTraces anchors by lap timing: " + built.byNum.get(7).prog[0]);
  // A trace from the grid keeps the lights-out convention.
  const grid = R.trackTrace(track, frame, Float32Array.from([-5, 980, 0, 0, 990, 0, 1, 1010, 0]), starts);
  assert.ok(Math.abs(grid.prog[1] + 10) < 1e-3, "on the grid, behind the line: " + grid.prog[1]);
});

test("WATCH reuses its position interval during playback and searches again on a seek", (t) => {
  const trace = line(0, 50, 0, 0, 2048);
  let reads = 0;
  class Counted extends Float32Array {
    static from(input) {
      const values = Float32Array.from(input);
      return input === trace.t ? new Proxy(values, { get(a, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return a[key];
      } }) : values;
    }
  }
  const { replay, options, cars } = transportReplay({ Float32Array: Counted });
  options.traces.cars[1] = trace;
  replay.start(options);
  replay.seek(1200);
  reads = 0;
  for (let i = 1; i <= 600; i++) {
    replay.tick(1 / 60);
    assert.ok(Math.abs(cars[0].prog - (1200 + i / 60) * 50) < 1e-6);
  }
  t.diagnostic(reads + " timestamp reads for 600 frames of one 4097-position trace");
  assert.ok(reads < 4200, "a frame inside its known interval avoids a full binary search");
  for (const time of [8, 1800.5, 1800, 0, 2048, 1200]) {
    replay.seek(time);
    assert.equal(cars[0].prog, time * 50, "exact trace position after seeking to " + time);
  }
  replay.stop();
});
