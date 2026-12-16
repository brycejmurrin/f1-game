// @doc Barrier run-off jump probe: synthetic cliffs + feathered fleet caps (plan 2026-09-30 Slice 2).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const {
  maxAdjDelta,
  maxAdjOver,
  maxWallAtStep,
  summariseTrack,
  syntheticCliff,
} = require(path.join(ROOT, "tools/track/barrier-jumps.cjs"));
const {
  assertFleetCaps,
  measureTrack,
  probeFleet,
} = require(path.join(ROOT, "tests/helpers/barrier-runoff-probe.cjs"));
const CAPS = require(path.join(ROOT, "tests/data/ratchets.json")).barrierRunoffJumpCaps;
const INITIAL_CAPS = Object.freeze({ open: 7.9, street: 9.75 });
let fleetRows;

// Geometry assertions need full builds, but the audit context also retains every
// emitted buffer. Release both owners after each check, including failed checks.
function withTrack(env, def, check) {
  let track;
  try {
    track = env.Tracks.build(def);
    return check(track);
  } finally {
    env.trim(0);
    env.release(track);
  }
}

// The one featherBarrierEnds body is the engine's (build-props.js); the tool copy is gone (#12437 M1).
let engineFeather;
function featherBarrierEnds(arr, hw, cliff, nodes, protect) {
  if (!engineFeather) {
    const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
    engineFeather = buildContext().sandbox.TrackBuildProps.featherBarrierEnds;
    assert.equal(typeof engineFeather, "function", "engine featherBarrierEnds is exported");
  }
  return engineFeather(arr, hw, cliff, nodes, protect);
}

function measuredFleet() {
  if (!fleetRows) {
    const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
    fleetRows = probeFleet(buildContext());
  }
  return fleetRows;
}

test("synthetic one-node cliff of 7.9 is detected as maxAdj / maxWallStep", () => {
  // Open-circuit identity: RUNOFF_DEFAULT 9 − (tyreGap 2.2 − WALL_CLEAR 1.1) = 7.9.
  // Float32Array stores 7.9 imprecisely — compare with a centimetre tolerance.
  const arr = syntheticCliff(20, 5, 16.2, 8.3, 1);
  assert.ok(Math.abs(maxAdjDelta(arr) - 7.9) < 1e-5, `maxAdj=${maxAdjDelta(arr)}`);
  assert.ok(maxWallAtStep(arr) > 7.5, `maxWallStep=${maxWallAtStep(arr)}`);
});

test("fleet cap rejects a synthetic over-cap jump", () => {
  const hw = new Float32Array(4);
  const barL = new Float32Array(4);
  const barR = new Float32Array([0, CAPS.open + 1, 0, 0]);
  const row = measureTrack(
    { id: "synthetic-over-cap", street: false },
    { barL, barR, hw, n: hw.length, pit: null },
  );
  assert.throws(() => assertFleetCaps([row], CAPS), /synthetic-over-cap \(open\)/);
});

test("barrier jump caps are lower-only", () => {
  assert.deepEqual(Object.keys(CAPS).sort(), ["open", "street"]);
  for (const className of Object.keys(INITIAL_CAPS)) {
    assert.ok(Number.isFinite(CAPS[className]) && CAPS[className] > 0, `${className} cap must be positive`);
    assert.ok(CAPS[className] <= INITIAL_CAPS[className],
      `${className} cap ${CAPS[className]} raised above initial ${INITIAL_CAPS[className]}`);
  }
});

test("fleet: every circuit, including pit edges, stays within its class cap", () => {
  const rows = measuredFleet();
  assert.ok(rows.length >= 50, `only ${rows.length} circuits probed`);
  assert.deepEqual(new Set(rows.map((row) => row.className)), new Set(["open", "street"]));
  assertFleetCaps(rows, CAPS);
});

test("a 3-node authored ramp stays under 3 m (helper sanity)", () => {
  // high 16.2, low 8.3, cliff 7.9 — three-step ramp → steps of 7.9/4 = 1.975.
  const arr = syntheticCliff(40, 10, 16.2, 8.3, 3);
  assert.ok(maxAdjDelta(arr) < 3.0, `feathered maxAdj=${maxAdjDelta(arr)}`);
  assert.ok(maxWallAtStep(arr) < 3.0, `feathered maxWallStep=${maxWallAtStep(arr)}`);
});

test("featherBarrierEnds turns a 7.9 cliff into steps under 1.5 m (would fail before)", () => {
  const n = 40;
  const hw = new Float32Array(n);
  for (let i = 0; i < n; i++) hw[i] = 7;
  // One-node cliff: over 9 → 1.1 at index 10 (absolute bar 16 → 8.1).
  const arr = new Float32Array(n);
  for (let i = 0; i < n; i++) arr[i] = hw[i] + 9;
  arr[10] = hw[10] + 1.1;
  assert.ok(maxAdjOver(arr, hw) > 7.5, "precondition: cliff present");
  featherBarrierEnds(arr, hw, 1.5, 5, null);
  assert.ok(maxAdjOver(arr, hw) < 1.5, `after feather maxOver=${maxAdjOver(arr, hw)}`);
  // Tight face must not rise.
  assert.ok(Math.abs((arr[10] - hw[10]) - 1.1) < 1e-5, `tight face raised to ${arr[10] - hw[10]}`);
});

// Three shapes the engine body must keep (#12437 M1: terminus, protected pit keep, short array).
test("featherBarrierEnds shapes: terminus, protected pit keep, short array", () => {
  // 1. Terminus: a run-off end across the seam, ramp on both sides, never raises a node.
  {
    const n = 48;
    const hw = new Float32Array(n);
    for (let i = 0; i < n; i++) hw[i] = 7 + (i % 5) * 0.3;
    const base = new Float32Array(n);
    for (let i = 0; i < n; i++) base[i] = hw[i] + 9;
    for (let i = 30; i < 36; i++) base[i] = hw[i] + 2;           // a wider tight stretch
    base[47] = hw[47] + 0.8;                                       // wraps across the seam
    const a = Float32Array.from(base);
    for (let pass = 0; pass < 3; pass++) featherBarrierEnds(a, hw, null, null, null);
    assert.ok(maxAdjOver(base, hw) > 6, "precondition: termini present");
    assert.ok(maxAdjOver(a, hw) < 1.5 + 1e-5, `terminus maxOver=${maxAdjOver(a, hw)}`);
    for (let i = 0; i < n; i++) assert.ok(a[i] <= base[i], `node ${i} raised ${base[i]} -> ${a[i]}`);
    assert.equal(a[47], base[47], "tight face at the seam held");
    assert.ok(a[46] < base[46] && a[0] < base[0], "both sides of the seam ramp");
  }
  // 2. Protected pit keep: the outer skip (k protected) and the inner per-node skip both hold.
  {
    const n = 48;
    const hw = new Float32Array(n).fill(7);
    const base = new Float32Array(n);
    for (let i = 0; i < n; i++) base[i] = hw[i] + 9;
    base[10] = hw[10] + 1.1;                                       // one-node cliff
    for (let i = 30; i < 36; i++) base[i] = hw[i] + 2;
    const keep = (k) => (k >= 27 && k <= 29) || k === 7 || k === 8;
    const a = Float32Array.from(base);
    featherBarrierEnds(a, hw, 2, 3, keep);
    for (const k of [7, 8, 27, 28, 29]) assert.equal(a[k], base[k], `protected node ${k} lowered`);
    assert.ok(a[9] < base[9], "unprotected ramp node 9 still feathered");
    assert.ok(a[36] < base[36], "far side of the tight stretch still feathered");
    const open = Float32Array.from(base);
    featherBarrierEnds(open, hw, 2, 3, null);
    assert.ok(open[29] < base[29] && open[8] < base[8], "same fixture without keep lowers those nodes");
  }
  // 3. Short arrays: under 2 nodes or mismatched lengths are no-ops; a 3-node ring wraps without raising.
  {
    const one = new Float32Array([16]);
    featherBarrierEnds(one, new Float32Array([7]), null, null, null);
    assert.equal(one[0], 16);
    const mis = new Float32Array([16, 8.5, 16]);
    featherBarrierEnds(mis, new Float32Array([7, 7]), null, null, null);
    assert.deepEqual(Array.from(mis), [16, 8.5, 16]);
    const hw = new Float32Array([7, 7, 7]);
    const base = new Float32Array([16, 8.1, 16]);
    const a = Float32Array.from(base);
    featherBarrierEnds(a, hw, null, 5, null);                      // nodes > n: the ramp wraps the ring
    for (let i = 0; i < 3; i++) {
      assert.ok(Number.isFinite(a[i]) && a[i] <= base[i], `node ${i}: ${base[i]} -> ${a[i]}`);
      assert.ok(a[i] - hw[i] >= base[1] - hw[1] - 1e-5, `node ${i} pulled below the tight face`);
    }
    assert.equal(a[1], base[1], "tight face held");
    assert.ok(a[0] < base[0] && a[2] < base[2], "both wide nodes lowered");
  }
});

test("maxAdjOver ignores a pure hw step with constant clearance", () => {
  const n = 8;
  const bar = new Float32Array(n);
  const hw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    hw[i] = i < 4 ? 7 : 9;
    bar[i] = hw[i] + 9; // constant over = 9
  }
  assert.equal(maxAdjOver(bar, hw), 0);
  assert.ok(maxAdjDelta(bar) >= 2); // absolute bar still steps with hw
});

test("fleet: open-circuit tyre termini stay under 1.5 m after feather (Slice 2)", () => {
  // Would fail on ship tip before featherBarrierEnds (maxOver ≈ 7.9).
  // Pit.keep edges on the PIT side are protected (openBoundary must stay open) —
  // exclude pairs that touch a keep node on THAT array only (those cliffs are
  // intentional); the opposite side is checked in full (M43, below).
  const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
  const env = buildContext(), { Tracks } = env;
  for (const id of ["monza", "spa", "bahrain", "silverstone"]) {
    withTrack(env, Tracks.LIST.find((d) => d.id === id), (track) => {
      const pit = track.pit;
      const keep = (k) => !!(pit && !pit.painted && pit.keep[k] > 0);
      const pitBar = pit && !pit.painted ? (pit.side > 0 ? track.barR : track.barL) : null;
      let maxOver = 0, maxWall = 0;
      for (let k = 0; k < track.n; k++) {
        const j = (k + 1) % track.n;
        for (const arr of [track.barL, track.barR]) {
          if (arr === pitBar && (keep(k) || keep(j))) continue;
          const d = Math.abs((arr[k] - track.hw[k]) - (arr[j] - track.hw[j]));
          if (d > maxOver) maxOver = d;
          const a = Math.min(arr[k], arr[j]);
          const b = Math.min(arr[j], arr[(j + 1) % track.n]);
          const w = Math.abs(a - b);
          if (w > maxWall) maxWall = w;
        }
      }
      assert.ok(maxOver < 1.5, `${id} maxOver=${maxOver} (want < 1.5, off-pit)`);
      assert.ok(maxWall < 1.5, `${id} maxWallStep=${maxWall} (want < 1.5, off-pit)`);
    });
  }
  // Interior of a known Monza stack face stays near hw+1.1 (feather must not raise it).
  withTrack(env, Tracks.LIST.find((d) => d.id === "monza"), (monza) => {
    const kTight = Math.round(0.305 * monza.n) % monza.n;
    const over = monza.barR[kTight] - monza.hw[kTight];
    assert.ok(over < 2.0, `mid-stack over should be ~1.1, got ${over} at k=${kTight}`);
  });
});

test("monaco pit keep nodes stay open; non-pit maxOver under 1.5 m", () => {
  const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
  const env = buildContext(), { Tracks } = env;
  withTrack(env, Tracks.LIST.find((d) => d.id === "monaco"), (track) => {
    const p = track.pit;
    assert.ok(p && !p.painted, "monaco has a street pit complex");
    const bar = p.side > 0 ? track.barR : track.barL;
    let checked = 0;
    for (let k = 0; k < track.n; k++) {
      if (!(p.keep[k] > 0)) continue;
      assert.ok(bar[k] > track.hw[k] + 2, `keep node ${k} bar ${bar[k]} not opened`);
      if (++checked >= 5) break;
    }
    assert.ok(checked >= 5, "expected keep nodes to check");
    // Clearance jumps off the pit side (and the whole opposite side) stay under budget.
    let maxOffPit = 0;
    for (let k = 0; k < track.n; k++) {
      const j = (k + 1) % track.n;
      for (const [side, arr] of [["L", track.barL], ["R", track.barR]]) {
        if (side === (p.side > 0 ? "R" : "L") && (p.keep[k] > 0 || p.keep[j] > 0)) continue;
        const d = Math.abs((arr[k] - track.hw[k]) - (arr[j] - track.hw[j]));
        if (d > maxOffPit) maxOffPit = d;
      }
    }
    assert.ok(maxOffPit < 1.5, `off-pit maxOver=${maxOffPit}`);
  });
});

test("fleet: the NON-pit side inside the pit window has no clearance step over 1.5 m (M43)", () => {
  // featherAfterOpen used to hand the pit.keep protect callback to BOTH barL and
  // barR, so the side openBoundary never opened kept its 7.9 m run-off cliffs
  // inside the window (silverstone, miami, abudhabi, nurburgring, magny_cours,
  // brands_hatch; 23 circuits over 1.5 m) and WallClamp turned each into a
  // sideways snap of c.x. Would fail on the base for those circuits.
  const rows = measuredFleet();
  const pitRows = rows.filter((row) => row.hasPitComplex);
  const bad = pitRows.filter((row) => row.nonPitWindowMax >= 1.5)
    .map((row) => `${row.id} ${row.nonPitWindowMax.toFixed(2)}`);
  assert.ok(pitRows.length >= 40, `only ${pitRows.length} pit complexes checked`);
  assert.deepEqual(bad, [], `non-pit side steps >= 1.5 m inside the pit window: ${bad.join(", ")}`);
});

test("fleet: no wallAt pocket over 3 m on the pit side at the lane taper (#5079)", () => {
  // openBoundary left taper nodes (lane narrower than a car) at the run-off
  // default between a wall-bound lane node and the run-off past the window,
  // and featherAfterOpen protects keep nodes: 30 pockets of 4.07-7.73 m on 24
  // circuits (estoril 6.10, monaco 7.73, baku 7.59). Fails on the old source.
  const rows = measuredFleet().filter((row) => row.hasPitComplex);
  const bad = rows.filter((row) => row.pitPocketMax > 3)
    .map((row) => `${row.id} ${row.pitPocketMax.toFixed(2)}`);
  assert.ok(rows.length >= 40, `only ${rows.length} pit complexes checked`);
  assert.deepEqual(bad, [], `pit-side wallAt pockets over 3 m: ${bad.join(", ")}`);
});

test("indianapolis oval retaining wall tightens wallAt (#6004)", () => {
  // The outer oval slabs (gap 1.4 m, side -1, s 0.765→0.140) were raw addBox
  // only: barL stayed at the 9 m run-off default and the car centre could sit
  // ~7.6 m past the visual face. recordBarrier must pull wallAt to ~hw+0.3
  // (gap − WALL_CLEAR) along that wrap span. Would fail on tip 91ceed8b18.
  const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
  const env = buildContext(), { Tracks } = env;
  const WALL_S0 = 0.765, WALL_S1 = 0.140, OUT = -1;
  const WALL_GAP = 1.4, WALL_CLEAR = 1.1;
  withTrack(env, Tracks.LIST.find((d) => d.id === "indianapolis"), (track) => {
    const n = track.n, L = track.total;
    const k0 = ((Math.round(WALL_S0 * n) % n) + n) % n;
    const k1 = ((Math.round(WALL_S1 * n) % n) + n) % n;
    const span = ((k1 - k0) + n) % n;
    assert.ok(span > 100, `oval wall span too short: ${span + 1} nodes`);
    let worstPastFace = -Infinity, loose = 0;
    for (let i = 0; i <= span; i++) {
      const k = (k0 + i) % n;
      const s = (k / n) * L;
      const over = Tracks.wallAt(track, s, OUT) - track.hw[k];
      const pastFace = over - WALL_GAP;
      if (pastFace > worstPastFace) worstPastFace = pastFace;
      // Interior of a recorded face sits near gap − WALL_CLEAR (~0.3). A node
      // still at the 9 m default (or even past the face by >2 m) is the bug.
      if (over > WALL_GAP + 2) loose++;
    }
    assert.equal(loose, 0,
      `${loose}/${span + 1} oval-wall nodes still leave >2 m past the 1.4 m face`);
    assert.ok(worstPastFace < 0.5,
      `car centre can still sit ${worstPastFace.toFixed(2)} m past the wall face (want < 0.5; tip measured 7.6)`);
    // Spot-check mid-front-stretch: wallAt ≈ hw + (gap − WALL_CLEAR).
    const mid = Tracks.wallAt(track, 0.05 * L, OUT);
    const hwMid = track.hw[Math.round(0.05 * n) % n];
    assert.ok(Math.abs((mid - hwMid) - (WALL_GAP - WALL_CLEAR)) < 0.35,
      `mid-stretch clearance ${ (mid - hwMid).toFixed(2) } m (want ~${(WALL_GAP - WALL_CLEAR).toFixed(1)})`);
  });
});

test("circuit catch fences sit behind the run-off edge (#6007)", () => {
  // Tip 18d8386688: spa / shanghai / hockenheim / nurburgring catch fences at
  // gap 6–9 m had faces inside Tracks.wallAt + 1.1 m car half-width (worst
  // past −4.1 / −2.1 / −2.1 / −1.1 m). fence() is geometry-only, so the car
  // drove through them. Would fail on that tip for the spans below.
  const CAR_HALF = 1.1;
  const OFFENDERS = [
    { id: "spa", maxGap: 7.5 },
    { id: "shanghai", maxGap: 9.5 },
    { id: "hockenheim", maxGap: 9.5 },
    { id: "nurburgring", maxGap: 9.5 },
  ];
  const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
  const env = buildContext(), { Tracks } = env;
  const bad = [];
  for (const { id, maxGap } of OFFENDERS) {
    withTrack(env, Tracks.LIST.find((d) => d.id === id), (track) => {
      const n = track.n, L = track.total;
      const spans = (track.props && track.props.spans) || [];
      const fences = spans.filter((s) => s.kind === "fence" && s.gap <= maxGap);
      // After the fix every former offender is at 10.3; nothing at gap ≤ maxGap
      // may still sit inside the car's reach.
      for (const f of fences) {
        const k0 = ((Math.round(f.s0 * n) % n) + n) % n;
        const k1 = ((Math.round(f.s1 * n) % n) + n) % n;
        const span = ((k1 - k0) + n) % n;
        let worst = 0, inside = 0;
        for (let i = 0; i <= span; i++) {
          const k = (k0 + i) % n;
          const edge = Tracks.wallAt(track, (k / n) * L, f.side) - track.hw[k];
          const past = f.gap - (edge + CAR_HALF);
          if (past < -0.05) {
            inside++;
            if (past < worst) worst = past;
          }
        }
        if (inside) bad.push(`${id} fence ${f.s0}-${f.s1} gap ${f.gap}: ${inside} nodes inside (worst ${worst.toFixed(2)} m)`);
      }
      // Named residuals must have moved to ≥ 10.3 (not merely gained a wall in front).
      const moved = spans.filter((s) => s.kind === "fence" && Math.abs(s.gap - 10.3) < 0.05);
      assert.ok(moved.length >= 1, `${id}: expected a 10.3 m catch fence after #6007`);
    });
  }
  assert.deepEqual(bad, [], bad.join("; "));
});

test("street barrier: the last panel closes on node 0, not past it (10-F2, odd n)", () => {
  // The panel walk stepped k += 2 and wrapped the last span with `% n`: on an odd node
  // count the final panel ran n-1, 0, 1 (two nodes, ~8 m) on top of the first (0, 1, 2).
  // Singapore 1227 and Baku 1475 are odd. Would fail on the base (the k = n-1
  // panel measures ~8.07 m there; one node is ~4.06). Vegas (1543) left the list when the
  // #6922 re-survey made it 1552 nodes, even.
  const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
  const env = buildContext(), { Tracks } = env;
  let seen = 0;
  for (const id of ["singapore", "baku"]) {
    const before = seen;
    withTrack(env, Tracks.LIST.find((d) => d.id === id), (track) => {
      const n = track.n, ds = track.total / n;
      assert.equal(n % 2, 1, `${id} is no longer an odd-node circuit`);
      for (const nd of track.graph.nodes) {
        const m = nd.meta;
        if (!m || m.kind !== "streetBarrier" || m.k !== n - 1) continue;
        seen++;
        assert.ok(nd.s[2] < 1.5 * ds, `${id} side ${m.side}: the n-1 panel is ${nd.s[2].toFixed(2)} m long (one node is ${ds.toFixed(2)}): it wraps onto node 1`);
      }
    });
    assert.ok(seen > before, `${id}: no seam panel found at k = n-1`);
  }
});

// #11782 F2: the city-façade LOD is one function (TrackBuildProps.cityLod). A phone backend and the garage
// exterior's renderer-less build both get 0.72; the garage asks with an explicit `phoneLod` option instead of a fake
// `{ mobileTier: true }` renderer stub. Desktop stays 1, EXTREME density 1.3.
test("cityLod: 0.72 for a phone backend and for the garage exterior's explicit ask; 1 / 1.3 on desktop", () => {
  const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
  const { cityLod } = buildContext().sandbox.TrackBuildProps;
  assert.equal(typeof cityLod, "function", "TrackBuildProps exports cityLod");
  // A phone: the GLX façade and every backend set mobileTier = isMobile; the build worker's gfx stub carries mobileTier.
  assert.equal(cityLod({ isMobile: true, mobileTier: true }, {}), 0.72, "phone backend");
  assert.equal(cityLod({ mobileTier: true }, {}), 0.72, "build-worker gfx stub on a phone");
  assert.equal(cityLod({ isMobile: true, mobileTier: true }, { density: true }), 0.72, "density never grows a phone");
  // The garage exterior (js/garage/exterior-geometry.js): a detached CPU soup with no renderer flags.
  assert.equal(cityLod({}, {}, true), 0.72, "garage exterior (phoneLod: true)");
  assert.equal(cityLod({ isMobile: false, mobileTier: false }, {}), 1);
  assert.equal(cityLod({}, { density: true }), 1.3);
  assert.equal(cityLod(null, {}), 1);
});
