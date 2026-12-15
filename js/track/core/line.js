/* Apex 26 — TrackLine: the baked RACING LINE, a lateral offset per centreline
 * node, computed once at track build beside track.curv.
 *
 * Aiming at `-k * 130 * hw` — a lateral target proportional to the curvature
 * 18-70 m ahead — is an inside-hugging line: it enters every corner already on
 * the inside, apexes wherever the mix leaves it (measured on monza: entry
 * +1..+3.6 m INSIDE, apex only +1.2 m inside on a 7 m half-width) and only
 * drifts wide on exit. A racing line is outside-inside-outside: the
 * turn-in from the outside edge, the apex on the inside edge, the exit released
 * back to the outside — the largest radius the road allows, which is why it is
 * faster and why everybody drives it (Game AI Pro ch. 39's "representing a race
 * track"; iRacing's "line optimality" skill axis).
 *
 * Geometry, per corner (a run of |curv| above K_ON, same-sign runs within
 * MERGE_M merged):
 *   apex   = the curvature-weighted centre of the run, on the inside edge
 *   turn-in = sqrt(2 * R * (2 * w)) before the apex — the distance a car needs
 *            to cross the road (2 w) on an arc of the corner's radius R —
 *            clamped to [25, 110] m, on the outside edge
 *   exit    = 1.25 x turn-in after the apex, on the outside edge (exits run wide)
 * Consecutive corners that overlap share one knot at the midpoint: opposite
 * signs straight-line a chicane through the middle, same signs stay outside
 * (a double apex keeps the outside between them). The apex is a plateau (the
 * car rides the inside for ~40 % of the corner). Knots joined with a cosine
 * ease are the SEED; the offset is then RELAXED (below) toward the line of
 * least curvature and shortest path, clamped to the road at every node.
 * `lineW` is 1 inside a corner window, easing to 0 over BLEND_M either side:
 * on a straight the line has no opinion and the car's own lane preference
 * spreads the field.
 *
 * RELAXATION (2026-09-08, docs/notes/RACING-LINE-RESEARCH.md). The knot line
 * alone was measured to be TIGHTER than the road in every corner — its
 * cosine swings and the 0.6–0.7 m/m lurch where two corner windows overlap
 * (Lesmos, Les Combes, Maggotts) cost 5–14 % of pure corner time against
 * driving the centreline. So the seed is relaxed node by node (Gauss-Seidel
 * with over-relaxation, alternating direction, coarse-to-fine so the long
 * corners converge — every 4th node, then every 2nd, then all: 120 / 40 / 30
 * passes, measured to give the same line as 250 / 60 / 60) toward
 * the minimum of  Σ κ_line²  +  RELAX_LAM · Σ κ_road · x  +  SLOPE_NU · Σ x'²
 * over the lap, κ_line the offset curve's EXACT curvature (relaxLine; the
 * first-order κ/(1+κx) − x'' taxes a 0.45 m/m road crossing 1.3× —
 * docs/notes/RACING-LINE-RESEARCH.md §11).
 * The first term is the minimum-curvature line (K1999, Coulom 2002; TUMFTM's
 * mincurv); the second is the path-length (shortest-path) term, and it is
 * what keeps a long constant-radius corner on the INSIDE — pure minimum
 * curvature runs the outside of Parabolica (measured: apex 3.8 m outside).
 * The converged line is then held under the lurch cap SLOPE_MAX by projected
 * relaxation (trimSlopes). Relaxed, the line is 1.5–4 % faster than the
 * centreline in the AI's corner-speed model and 7–14 % under a brake/accel
 * sweep (tools/track/line-audit.mjs), the lurches are gone (max lateral slope
 * 0.45 m/m), and the apexes sit on the inside clamp. `pathK` (below) is
 * unchanged: it is the AI's calibrated brake model, not the line's geometry.
 *
 * FAMILIES and HINTS. Beside `track.line` the bake keeps
 * `lineIn` and `lineOut` — the racing line shifted FAM_SHIFT_M toward and
 * away from the inside of each corner, weighted by `lineW` so they ARE the
 * racing line on a straight; `at(track, s, fam)` blends toward one.
 * `def.lineHints`
 * ([{ turn, apexShift, apexInside }], see resolveHints) lets a circuit
 * author a late apex or an apex kept to one side, as bounds the relaxation
 * honours rather than a hand-drawn line it would have to copy.
 *
 * Coordinates: x is +right, +curv is a LEFT turn (mesh.js), so the inside of a
 * corner is -sign(curv) in x. Everything here is static per track, so the
 * agent hooks and every AI car read the same table: `TrackLine.at(track, s)`.
 */
const TrackLine = (function () {
  "use strict";

  const clamp = M4.clamp, lerp = M4.lerp;
  const K_ON = 0.006;       // rad/m (R < ~170 m) — gentler bends are flat-out kinks, not corners to apex
  const K_OFF = 0.0036;     // a corner that has begun ENDS only once the road is this straight (hysteresis:
                            // a long opening-radius bend like Parabolica keeps the inside to its real end)
  const MERGE_M = 30;       // same-sign runs closer than this are one corner
  const MIN_LEN_M = 12;     // shorter runs are wiggles, not corners
  const MARGIN = 1.2;       // m inside the road edge the line keeps
  const BLEND_M = 45;       // m over which the line's weight eases in/out at a corner window
  const RELAX_LAM = 0.001;  // 1/m² — path-length weight against curvature² (see header; 0.003 turns in too early)
  const RELAX_OMEGA = 1.5;  // over-relaxation
  const RELAX_PASSES = 30;  // fine passes (see the header: 120/40/30 measures the same line as 250/60/60)
  const RELAX_COARSE = 4;   // coarse stride (nodes) and its pass count — the long corners' wavelengths
  const RELAX_CPASSES = 120;
  const RELAX_MPASSES = 40; // a stride-2 level between: a 25 m road crossing is 1.5 cells on the 16 m
                            // coarse grid, and the fine sweep relocates a crossing one node per pass
  const SLOPE_NU = 1e-4;    // 1/m² — weight of Σ x'² (the crossing angle) against Σ κ² (relaxLine):
                            // a light, smooth regulariser that keeps the sweep stable and the line
                            // from wiggling on a straight; it is NOT what holds the crossings down
                            // (measured: ×30 before it moved a hairpin exit's slope, and by then it
                            // had halved the line's gain).
  const SLOPE_MAX = 0.45;   // m/m — the steepest road crossing the line ships with (24°), held by
  const TRIM_ROUNDS = 6;    // rounds of {TRIM_RELAX relaxation passes, TRIM_PASSES projected trims}
  const TRIM_RELAX = 5;     // AFTER the relaxation has converged: projected relaxation, so a crossing
  const TRIM_PASSES = 10;   // the trim lengthens is re-smoothed rather than left with a kink.
                            // The exact curvature does not overstate a steep crossing's cost the way
                            // the first-order form does (its dropped (1+x'²)^{3/2} is a 1.3× tax at
                            // 0.45 m/m), and the honest optimum at a hairpin or chicane EXIT is
                            // 0.54–0.64 m/m (Monza's first chicane, Spa's La Source) — followable at
                            // those corners' 15–25 m/s (lateral speed v·x' under STEER_VMAX) but
                            // outside the lurch cap tests/unit/track-line-circuits pins. Trimming is
                            // a last step on purpose: the same bound inside the sweep, as a projected
                            // box, let a crossing relocate one node per pass and stalled in an
                            // asymmetric chicane line; as a piecewise penalty it was stiff enough that
                            // over-relaxing it sent a Spa crossing to 3.4 m/m and damping it stalled
                            // the same way (2026-09-16, docs/notes/RACING-LINE-RESEARCH.md §11).
  const FAIR_PASSES = 2;         // [1 2 1] fairing passes after the last trim (fairLine)
  const FAM_SHIFT_M = 1.5;       // m the INNER / OUTER families sit off the racing line inside a corner
  const HINT_SNAP_M = 80;        // a hint's turn must sit within this of a baked corner's apex

  // MEMO. Rebuilding the SAME circuit (the menu TIME chip, a field-size change)
  // re-ran this whole bake — 127–187 ms of an 820–1100 ms desktop build,
  // ~0.5–0.75 s on a phone — for a byte-identical LUT. The key is EVERYTHING
  // bakeFresh reads: n, total, the curv and hw arrays (compared bit-for-bit, so
  // a -0 or NaN cannot alias) and def.lineHints / def.turns (resolveHints);
  // the constants above are the rest of its input. The two most recent
  // circuits are kept, as private copies, and a hit hands out fresh copies, so
  // no two tracks share a mutable array. A hit skips resolveHints' dropped-hint
  // Log.warn — the miss that baked the entry already said it.
  const MEMO_MAX = 2;
  const OUT = ["line", "lineW", "lineIn", "lineOut", "lineK", "lineRoadK", "attackQ", "toTurnIn"];
  const _memo = [];
  // realm-safe (a Node VM test hands in the host's Float32Array)
  const isF32 = (a) => Object.prototype.toString.call(a) === "[object Float32Array]";
  const bits = (a) => new Uint32Array(a.buffer, a.byteOffset, a.length);
  function sameBits(a, b) {
    if (a.length !== b.length) return false;
    const u = bits(a), v = bits(b);
    for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
    return true;
  }
  const copyOut = (src, dst) => {
    for (const f of OUT) if (src[f]) dst[f] = new Float32Array(src[f]);
    dst.lineCorners = src.lineCorners.map((c) => ({ ...c }));
    return dst;
  };
  function bake(track) {
    const curv = track.curv, hw = track.hw, def = track.def;
    if (!isF32(curv) || !isF32(hw)) return bakeFresh(track);
    const kr = track.lineRoadK = roadK(track);   // the geometry, so a moved node is a miss
    const hints = JSON.stringify([def && def.lineHints, def && def.turns]);
    const hit = _memo.findIndex((m) => m.n === track.n && m.total === track.total && m.hints === hints &&
      sameBits(m.curv, curv) && sameBits(m.hw, hw) && sameBits(m.out.lineRoadK, kr));
    if (hit >= 0) { const m = _memo.splice(hit, 1)[0]; _memo.unshift(m); return copyOut(m.out, track); }
    bakeFresh(track);
    _memo.unshift({ n: track.n, total: track.total, hints, curv: new Float32Array(curv), hw: new Float32Array(hw), out: copyOut(track, {}) });
    _memo.length = Math.min(_memo.length, MEMO_MAX);
    return track;
  }

  // THE ROAD AS THE LINE SEES IT. track.curv is a heading difference over
  // ±12 m of interpolated tangents (TrackSpline.curvatureRaw) — the right
  // smoothing for the AI's look-ahead and corner detection, but it reads a
  // hairpin 1.5–2x gentler than the road the car drives: Monza's 1764 m
  // corner is a 22 m radius in track.curv and 14 m in the node geometry.
  // Relaxed against it, the line "opened" that corner to an 85 m radius while
  // the path a car actually traces through p + r·x was 17 m — the optimiser
  // was satisfied with a line that was jagged in the world
  // (docs/notes/RACING-LINE-RESEARCH.md §12). TUMFTM's mincurv keeps the same
  // promise by refitting until its model curvature is within 0.01 rad/m of
  // the geometry (iqp_curverror_allowed). This is the curvature of the node
  // polyline itself — the turn of the chord through nodes i ± ROADK_SPAN —
  // so the offset curve the bake minimises is the one the world draws.
  // A track without node positions (the synthetic unit tracks) is its own
  // geometry: curv.
  const ROADK_SPAN = 1;
  function roadK(track) {
    const n = track.n, px = track.px, pz = track.pz;
    if (!px || !pz || n < 8) return track.curv;
    const ds = track.total / n, m = ROADK_SPAN, k = new Float32Array(n);
    const head = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      head[i] = Math.atan2(px[b] - px[a], pz[b] - pz[a]);   // TrackSpline.curvatureRaw's atan2(tx, tz)
    }
    for (let i = 0; i < n; i++) {
      let d = head[(i + m) % n] - head[(i - m + n) % n];
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      k[i] = d / (2 * m * ds);
    }
    return k;
  }

  function bakeFresh(track) {
    const n = track.n, L = track.total, ds = L / n, curv = track.curv, hw = track.hw;
    const x = new Float32Array(n), w = new Float32Array(n);
    if (!n || !curv) { track.line = x; track.lineW = w; track.lineCorners = []; return track; }
    const wrapI = (i) => ((i % n) + n) % n;
    // 1. corner runs (wrap-aware): start the scan at a node the hysteresis cannot be holding
    //    (|curv| <= K_OFF), so no corner is split at the scan seam. A start that was merely
    //    below K_ON could sit inside a corner's K_OFF..K_ON band (jeddah node 6, |k| 0.0041,
    //    with nodes 0-5 above K_ON): the run then began one band late and the line jumped
    //    0.9 m at node 0 (#2545).
    let start = 0;
    for (let i = 0; i < n; i++) if (Math.abs(curv[i]) <= K_OFF) { start = i; break; }
    const runs = [];
    let cur = null;
    for (let step = 0; step < n; step++) {
      const i = wrapI(start + step), k = curv[i], ak = Math.abs(k);
      const sgn = k > 0 ? 1 : -1;
      const on = cur && cur.sgn === sgn ? ak > K_OFF : ak > K_ON;
      if (on && cur && cur.sgn === sgn) { cur.i1 = step; cur.sumK += ak; cur.sumKS += ak * step; if (ak > cur.kMax) cur.kMax = ak; cur.ks.push(ak); }
      else if (on) { if (cur) runs.push(cur); cur = { i0: step, i1: step, sgn, sumK: ak, sumKS: ak * step, kMax: ak, ks: [ak] }; }
      else if (cur) { runs.push(cur); cur = null; }
    }
    if (cur) runs.push(cur);
    // A lap with no node at or below K_OFF cannot be cut at a straight: the scan seam sits inside
    // a run, so a corner (or two same-sign ones closer than MERGE_M) is split across the wrap.
    // Join the last run to the first, the first shifted one lap, so the pair is one run.
    if (runs.length > 1) {
      const f = runs[0], l = runs[runs.length - 1];
      if (f.sgn === l.sgn && (f.i0 + n - l.i1) * ds < MERGE_M) {
        for (let g = l.i1 + 1; g < f.i0 + n; g++) l.ks.push(0);
        l.ks = l.ks.concat(f.ks);
        l.sumKS += f.sumKS + n * f.sumK; l.sumK += f.sumK; l.kMax = Math.max(l.kMax, f.kMax);
        l.i1 = f.i1 + n;
        runs.shift();
      }
    }
    // merge same-sign runs separated by less than MERGE_M
    const merged = [];
    for (const r of runs) {
      const p = merged[merged.length - 1];
      if (p && p.sgn === r.sgn && (r.i0 - p.i1) * ds < MERGE_M) {
        for (let g = p.i1 + 1; g < r.i0; g++) p.ks.push(0);   // the gap's nodes, so ks stays aligned with i0..i1
        p.i1 = r.i1; p.sumK += r.sumK; p.sumKS += r.sumKS; p.kMax = Math.max(p.kMax, r.kMax); p.ks = p.ks.concat(r.ks);
      } else merged.push({ ...r, ks: r.ks.slice() });
    }
    // 2. corners with their knots (in scan-relative node units, may exceed n; wrapped on write)
    const corners = [];
    for (const r of merged) {
      if ((r.i1 - r.i0 + 1) * ds < MIN_LEN_M) continue;
      const apexStep = r.sumKS / r.sumK;
      const apexI = wrapI(start + Math.round(apexStep));
      const inside = -r.sgn;                                   // x sign of the inside edge
      const wRoad = Math.max(hw[apexI] - MARGIN, 0.5);
      // The path's radius is larger than the road's (that is the point of the
      // line): 1.5 R for the crossing distance.
      const R = 1.5 / Math.max(r.kMax, 1e-4);
      const turnIn = clamp(Math.sqrt(2 * R * 2 * wRoad), 25, 110);
      const exit = clamp(turnIn * 1.25, 30, 140);
      // The apex is a PLATEAU, not a point: the car rides the inside wherever
      // the road is still tight — every node at or above 55 % of the corner's
      // peak curvature, at least 6 m of it — or the box filter below shaves a
      // narrow peak two metres off the edge, and a long corner is released
      // while it is still bending.
      let pIn = -1, pOut = -1;
      for (let q = 0; q < r.ks.length; q++) if (r.ks[q] >= 0.55 * r.kMax) { if (pIn < 0) pIn = q; pOut = q; }
      let apexIn = r.i0 + pIn, apexOut = r.i0 + pOut;
      const minP = 6 / ds;
      if (apexOut - apexIn < minP) { const m = (apexIn + apexOut) / 2; apexIn = m - minP / 2; apexOut = m + minP / 2; }
      corners.push({ apexStep, inside, wRoad, kMax: r.kMax, sgn: r.sgn,
        apexIn, apexOut,
        entryStep: apexIn - turnIn / ds, exitStep: apexOut + exit / ds,
        i0: r.i0, i1: r.i1 });
    }
    // AUTHORED HINTS (def.lineHints, copied through tracks.js): per turn,
    // `apexShift` metres moves the whole corner's knots later (a late apex —
    // the entry onto a long straight) and `apexInside` (−1..1, a fraction of
    // the usable half-width) is a bound the apex plateau must keep on the
    // inside (positive) or the outside (negative, a double-apex's first half
    // or a corner taken wide on purpose). `turn` is 1-based into def.turns —
    // racing-space, no shift — the bankZones idiom (js/track/core/mesh.js).
    const hints = resolveHints(track, corners, start, ds);
    for (const h of hints) if (h.apexShift) {
      const d = h.apexShift / ds, c = h.corner;
      c.apexStep += d; c.apexIn += d; c.apexOut += d; c.entryStep += d; c.exitStep += d;
    }
    track.lineCorners = corners.map((c) => ({
      s0: TrackSpace.wrapS({ total: L }, (start + c.entryStep) * ds), sApex: TrackSpace.wrapS({ total: L }, (start + c.apexStep) * ds), s1: TrackSpace.wrapS({ total: L }, (start + c.exitStep) * ds),
      k: c.kMax * c.sgn, inside: c.inside, len: (c.i1 - c.i0 + 1) * ds,
    }));
    if (!corners.length) {
      // corner-free track: still bake the AI tables (pathK reads lineK)
      track.line = x; track.lineW = w;
      bakeAttack(track, ds); bakePathK(track, ds);
      return track;
    }
    // 3. knots: entry (outside), apex (inside), exit (outside); overlapping neighbours share a midpoint knot
    const knots = [];
    for (let ci = 0; ci < corners.length; ci++) {
      const c = corners[ci], prev = corners[ci - 1];
      const out = -c.inside * c.wRoad, apx = c.inside * c.wRoad;
      if (prev && prev.exitStep > c.entryStep) {
        // overlap: replace prev's exit knot and this entry knot with one shared knot
        const last = knots[knots.length - 1];
        const mid = (prev.apexStep + c.apexStep) / 2;
        const xm = (-prev.inside * prev.wRoad + out) / 2;
        last.step = mid; last.x = xm; last.shared = true;
      } else knots.push({ step: c.entryStep, x: out, edge: "entry" });
      knots.push({ step: c.apexIn, x: apx, edge: "apex" });
      knots.push({ step: c.apexOut, x: apx, edge: "apex" });
      knots.push({ step: c.exitStep, x: out, edge: "exit" });
    }
    // wrap closure: the lap's last exit joins the first entry
    knots.sort((a, b) => a.step - b.step);
    const first = knots[0], last = knots[knots.length - 1];
    if (last.step - n > first.step) { // the last exit wraps past the first entry: share
      const mid = (last.step - n + first.step) / 2, xm = (last.x + first.x) / 2;
      first.step = mid; first.x = xm; first.shared = true; knots.pop();
    }
    // 4. interpolate knots around the lap with a cosine ease
    const K = knots.length;
    for (let ki = 0; ki < K; ki++) {
      const a = knots[ki], b = knots[(ki + 1) % K];
      const bStep = ki + 1 < K ? b.step : b.step + n;
      const span = Math.max(bStep - a.step, 1e-6);
      const i0 = Math.ceil(a.step), i1 = Math.ceil(bStep);
      for (let i = i0; i < i1; i++) {
        const t = clamp((i - a.step) / span, 0, 1);
        const e = 0.5 - 0.5 * Math.cos(Math.PI * t);
        x[wrapI(start + i)] = lerp(a.x, b.x, e);
      }
    }
    // 5. weight: 1 from entry to exit of each corner window, easing over BLEND_M outside it
    const blendN = BLEND_M / ds;
    const insideSgn = new Float32Array(n);   // which way is the INSIDE of the corner at this node
    for (const c of corners) {
      const e0 = c.entryStep - blendN, e1 = c.exitStep + blendN;
      for (let i = Math.floor(e0); i <= Math.ceil(e1); i++) {
        let v = 1;
        if (i < c.entryStep) v = clamp((i - e0) / blendN, 0, 1);
        else if (i > c.exitStep) v = clamp((e1 - i) / blendN, 0, 1);
        const idx = wrapI(start + i);
        if (v > w[idx]) { w[idx] = v; insideSgn[idx] = c.inside; }
      }
    }
    // 6. bounds (the road, MARGIN in, plus any authored apex bound), the seed
    //    clamped to them, then relaxed (header): coarse first, then fine.
    const lo = new Float32Array(n), hi = new Float32Array(n);
    for (let i = 0; i < n; i++) { const l = Math.max(hw[i] - MARGIN, 0.5); lo[i] = -l; hi[i] = l; }
    for (const h of hints) if (h.apexInside) {
      const c = h.corner, f = clamp(h.apexInside, -1, 1), side = f > 0 ? c.inside : -c.inside, m = Math.abs(f);
      for (let q = Math.floor(c.apexIn); q <= Math.ceil(c.apexOut); q++) {
        const i = wrapI(start + q), l = Math.max(hw[i] - MARGIN, 0.5);
        if (side < 0) hi[i] = Math.min(hi[i], -m * l); else lo[i] = Math.max(lo[i], m * l);
      }
    }
    for (let i = 0; i < n; i++) x[i] = clamp(x[i], lo[i], hi[i]);
    const kr = track.lineRoadK || (track.lineRoadK = roadK(track));
    relaxCoarse(x, kr, lo, hi, n, ds, RELAX_LAM, RELAX_CPASSES, RELAX_COARSE);
    relaxCoarse(x, kr, lo, hi, n, ds, RELAX_LAM, RELAX_MPASSES, 2);
    relaxLine(x, kr, lo, hi, n, ds, RELAX_PASSES, RELAX_LAM);
    for (let r = 0; r < TRIM_ROUNDS; r++) {
      trimSlopes(x, lo, hi, n, ds, TRIM_PASSES);
      relaxLine(x, kr, lo, hi, n, ds, TRIM_RELAX, RELAX_LAM);
    }
    trimSlopes(x, lo, hi, n, ds, TRIM_PASSES);
    fairLine(x, lo, hi, n, FAIR_PASSES);
    // FAMILIES — the racing line shifted FAM_SHIFT_M toward the inside of the
    // corner (INNER: the defensive line and the inside pass) and toward the
    // outside (OUTER: the pass around the outside), weighted by `lineW` so
    // both families ARE the racing line on a straight and diverge only through
    // a corner, and clamped to the same road bounds. The AI blends toward one
    // while defending or passing (game.js, `TrackLine.at`'s `fam`), so a move
    // is one coherent line from entry to exit instead of a sideways push.
    //
    // These were two more relaxations (λ ×4 and λ 0) until they were measured:
    // they cost as much as the racing line itself — TrackLine.bake was 487 ms
    // of an 1113 ms monza build, 44 % of building a circuit — for a target the
    // AI damps into over ~0.7 s and never follows exactly. This construction
    // is O(n), lands within 0.25 m of where the relaxed inner family sat at
    // the turn-in, and cannot leave the road.
    const xi = new Float32Array(n), xo = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = w[i] * FAM_SHIFT_M * insideSgn[i];
      xi[i] = clamp(x[i] + d, lo[i], hi[i]);
      xo[i] = clamp(x[i] - d, lo[i], hi[i]);
    }
    track.line = x; track.lineW = w; track.lineIn = xi; track.lineOut = xo;
    bakeAttack(track, ds);
    bakePathK(track, ds);
    return track;
  }

  // def.lineHints → [{ corner, apexShift, apexInside }]: each hint's turn (a
  // racing-lap fraction in def.turns) is snapped to the nearest baked corner's
  // apex; a hint that lands more than HINT_SNAP_M from any apex names a corner
  // the bake did not find and is dropped with a warning, never guessed.
  function resolveHints(track, corners, start, ds) {
    const def = track.def, out = [];
    const list = def && def.lineHints, turns = def && def.turns;
    if (!list || !list.length || !turns || !turns.length || !corners.length) return out;
    const L = track.total, claimed = new Set();
    for (const h of list) {
      if (!h || !Number.isFinite(h.turn)) continue;
      const ti = ((Math.round(h.turn) - 1) % turns.length + turns.length) % turns.length;
      const sT = TrackSpace.wrapS({ total: L }, (((turns[ti] % 1) + 1) % 1) * L);
      let best = null, bd = Infinity;
      for (const c of corners) {
        const sA = TrackSpace.wrapS({ total: L }, (start + c.apexStep) * ds);
        let d = Math.abs(sA - sT); if (d > L / 2) d = L - d;
        if (d < bd) { bd = d; best = c; }
      }
      if (!best || bd > HINT_SNAP_M) {
        try { Log.warn("track", "lineHints: turn " + h.turn + " of " + def.id + " is " + Math.round(bd) + " m from any baked corner — dropped"); } catch (_) { /* no Log in a bare VM */ }
        continue;
      }
      // one hint per corner, or its apexShift applies twice
      if (claimed.has(best)) {
        try { Log.warn("track", "lineHints: turn " + h.turn + " of " + def.id + " shares a corner — dropped"); } catch (_) { /* no Log in a bare VM */ }
        continue;
      }
      claimed.add(best);
      out.push({ corner: best, apexShift: +h.apexShift || 0, apexInside: +h.apexInside || 0 });
    }
    return out;
  }

  // THE OFFSET CURVE'S CURVATURE, exactly. The line is p = c + x·n (n the
  // right normal, +κ a left turn), so p' = (1+κx)·t − x'·n_L and
  //   κ_line = [(1+κx)²κ − (1+κx)x'' + x'(κ'x + 2κx')] / ((1+κx)² + x'²)^{3/2}.
  // The first-order form κ/(1+κx) − x'' is the linearisation every
  // min-curvature QP makes (TUMFTM's opt_min_curv re-linearises iteratively
  // for the same reason); at a 0.45 m/m crossing its dropped (1+x'²)^{3/2}
  // alone is a 1.3× overstatement, taxing every road crossing about a third
  // more than the geometry does. This solver
  // costs three square roots per node and nothing else. `lineCurvature`
  // (exported) is the same expression for the audits and tests, so what they
  // measure is what the bake minimises.
  function lineCurvature(track) {
    const n = track.n, ds = track.total / n, x = track.line, k = track.lineRoadK || track.curv, out = new Float32Array(n);
    if (!x || !k) return out;
    const h = 0.5 / ds, inv2 = 1 / (ds * ds);
    for (let i = 0; i < n; i++) {
      const a = i ? i - 1 : n - 1, b = i + 1 < n ? i + 1 : 0;
      const u = 1 + k[i] * x[i], xp = (x[b] - x[a]) * h, xpp = (x[a] - 2 * x[i] + x[b]) * inv2, kp = (k[b] - k[a]) * h;
      out[i] = (u * u * k[i] - u * xpp + xp * (kp * x[i] + 2 * k[i] * xp)) / Math.pow(u * u + xp * xp, 1.5);
    }
    return out;
  }

  // One SOR sweep per pass over the 3-node stencil of  Σ κ_line² + λ Σ κ x
  // (header). κ at i−1, i, i+1 all depend on x[i]; the step is the 1-D
  // Gauss-Newton step of that local sum (Σ κ_j ∂κ_j/∂x_i + λκ_i/2 over
  // Σ (∂κ_j/∂x_i)²), over-relaxed and clamped to the road. The partials are
  // those of the exact κ_line above, written out per neighbour.
  function relaxLine(x, curv, lo, hi, n, ds, passes, lamK) {
    const inv2 = 1 / (ds * ds), h = 0.5 / ds, lam = 0.5 * lamK;
    for (let p = 0; p < passes; p++) {
      // Alternate the sweep direction (symmetric SOR). A one-way sweep settles a
      // conflict the bounds cannot both satisfy — a chicane whose two apexes
      // are closer than SLOPE_MAX lets the line cross — in favour of whichever
      // corner it reaches second; measured on the synthetic chicane, first
      // apex −3.4 m against the second's −5.5. Alternating sweeps hand that
      // decision back to the objective.
      const fwd = (p & 1) === 0;
      for (let q = 0; q < n; q++) {
        const i = fwd ? q : n - 1 - q;
        const a = i ? i - 1 : n - 1, b = i + 1 < n ? i + 1 : 0;
        const aa = a ? a - 1 : n - 1, bb = b + 1 < n ? b + 1 : 0;
        const ci = curv[i], ca = curv[a], cb = curv[b];
        const xi = x[i], xa = x[a], xb = x[b], xaa = x[aa], xbb = x[bb];
        // node i: u depends on x_i, x'' does, x' does not
        const ui = Math.max(1 + ci * xi, 0.2), xpi = (xb - xa) * h, xppi = (xa - 2 * xi + xb) * inv2, kpi = (cb - ca) * h;
        const ri = Math.sqrt(ui * ui + xpi * xpi), Di = ri * ri * ri;
        const ki = (ui * ui * ci - ui * xppi + xpi * (kpi * xi + 2 * ci * xpi)) / Di;
        const gi = ((2 * ui * ci * ci - ci * xppi + 2 * ui * inv2 + xpi * kpi) - ki * 3 * ui * ci * ri) / Di;
        // node a: x_i is its NEXT neighbour (∂x'_a = h, ∂x''_a = inv2)
        const ua = Math.max(1 + ca * xa, 0.2), xpa = (xi - xaa) * h, xppa = (xaa - 2 * xa + xi) * inv2, kpa = (ci - curv[aa]) * h;
        const ra = Math.sqrt(ua * ua + xpa * xpa), Da = ra * ra * ra;
        const ka = (ua * ua * ca - ua * xppa + xpa * (kpa * xa + 2 * ca * xpa)) / Da;
        const ga = ((-ua * inv2 + h * (kpa * xa + 4 * ca * xpa)) - ka * 3 * xpa * h * ra) / Da;
        // node b: x_i is its PREVIOUS neighbour (∂x'_b = −h, ∂x''_b = inv2)
        const ub = Math.max(1 + cb * xb, 0.2), xpb = (xbb - xi) * h, xppb = (xi - 2 * xb + xbb) * inv2, kpb = (curv[bb] - ci) * h;
        const rb = Math.sqrt(ub * ub + xpb * xpb), Db = rb * rb * rb;
        const kb = (ub * ub * cb - ub * xppb + xpb * (kpb * xb + 2 * cb * xpb)) / Db;
        const gb = ((-ub * inv2 - h * (kpb * xb + 4 * cb * xpb)) + kb * 3 * xpb * h * rb) / Db;
        // + the crossing-angle term: residuals √ν·(x_i − x_a)/ds and
        // √ν·(x_b − x_i)/ds on the two edges, whose Gauss-Newton contribution
        // is −ν·x''_i over 2ν/ds² — a Laplacian, linear and SPD, so the
        // over-relaxed sweep stays stable.
        const num = ki * gi + ka * ga + kb * gb + lam * ci - SLOPE_NU * xppi;
        const den = gi * gi + ga * ga + gb * gb + 2 * SLOPE_NU * inv2;
        const xn = xi - RELAX_OMEGA * num / den;
        x[i] = xn > hi[i] ? hi[i] : xn < lo[i] ? lo[i] : xn;
      }
    }
  }
  // The lurch cap (SLOPE_MAX), as alternating projected sweeps over the EDGES
  // of the converged line: an edge steeper than the cap has its two ends moved
  // toward each other by half the excess, inside the road. Each sweep hands
  // that excess to the neighbouring edges, so a crossing that is too steep
  // gets LONGER rather than kinked — a per-node box (move x_i so both its
  // edges fit) cannot do this, because on a uniform ramp above the cap every
  // node's two neighbours are already further apart than two caps allow and
  // its box is empty. Only the two or three steepest exits on a lap are
  // touched; the rest of the line is already under the cap.
  function trimSlopes(x, lo, hi, n, ds, passes) {
    const sm = SLOPE_MAX * ds;
    for (let p = 0; p < passes; p++) {
      const fwd = (p & 1) === 0;
      for (let q = 0; q < n; q++) {
        const i = fwd ? q : n - 1 - q, b = i + 1 < n ? i + 1 : 0;
        const d = x[b] - x[i], ad = d < 0 ? -d : d;
        if (ad <= sm) continue;
        const e = (ad - sm) * 0.5 * (d < 0 ? -1 : 1);
        const xi = x[i] + e, xb = x[b] - e;
        x[i] = xi > hi[i] ? hi[i] : xi < lo[i] ? lo[i] : xi;
        x[b] = xb > hi[b] ? hi[b] : xb < lo[b] ? lo[b] : xb;
      }
    }
  }

  // FAIRING, the last step. trimSlopes leaves each capped crossing a straight
  // ramp with a corner at both ends — the line's curvature zig-zagged
  // 0.025 → 0.042 → 0.031 → 0.015 → 0.030 node to node across Monza's first
  // chicane. A [1 2 1]/4 pass rounds those corners and cannot break the cap:
  // each new edge is a convex mix of three old edges, all already under it.
  // Clamped to the road after each pass (hw can change node to node).
  function fairLine(x, lo, hi, n, passes) {
    const y = new Float32Array(n);
    for (let p = 0; p < passes; p++) {
      for (let i = 0; i < n; i++) y[i] = (x[i ? i - 1 : n - 1] + 2 * x[i] + x[i + 1 < n ? i + 1 : 0]) * 0.25;
      for (let i = 0; i < n; i++) x[i] = y[i] > hi[i] ? hi[i] : y[i] < lo[i] ? lo[i] : y[i];
    }
  }

  // Coarse-to-fine: relax every st-th node as its own lap (long wavelengths
  // converge in a fraction of the passes), then interpolate back.
  function relaxCoarse(x, curv, lo, hi, n, ds, lamK, passes, st) {
    const m = Math.floor(n / st);
    if (m < 8) return;
    const xc = new Float32Array(m), kc = new Float32Array(m), loc = new Float32Array(m), hic = new Float32Array(m);
    for (let j = 0; j < m; j++) { const i = j * st; xc[j] = x[i]; kc[j] = curv[i]; loc[j] = lo[i]; hic[j] = hi[i]; }
    relaxLine(xc, kc, loc, hic, m, ds * st, passes, lamK);
    for (let j = 0; j < m; j++) {
      const x0 = xc[j], x1 = xc[j + 1 < m ? j + 1 : 0];
      const span = j + 1 < m ? st : n - j * st;                 // the last span wraps to node 0
      for (let q = 0; q < span; q++) x[j * st + q] = x0 + (x1 - x0) * q / span;
    }
  }

  // THE PATH'S CURVATURE. The line is faster than the centreline because its
  // radius is larger: the widest arc that touches the outside edge at the
  // corner's ends and the inside edge at its apex. For a corner of centreline
  // radius R turning θ on a road with usable half-width w (a = R + w the
  // outside, b = R - w the inside), that arc's radius is
  //   ρ = (a² + b² - 2ab cos(θ/2)) / (2 (b - a cos(θ/2)))
  // — the classical result, and for a slow corner on a wide road it is two or
  // three times R. The AI's corner-speed model is a calibrated abstraction
  // (sqrt(LAT_MAX grip / k)), tuned on the ROAD's curvature against what the
  // player can actually do, so the whole gain cannot be handed over without an
  // AI on rails through every hairpin: the baked curvature is the road's eased
  // toward the arc's, never below 85 % of it (an 8 % corner-speed edge for
  // being on the line). The AI's brake target reads it when the car is ON the
  // line (game.js) — off it, fighting, it gets the road's own curvature, so
  // being off-line costs what it costs a real car.
  //
  // LINKED ESSES (#8470) are the exception. Where a corner's window overlaps an
  // OPPOSITE-sign neighbour's (Maggotts–Becketts, the Esses at Suzuka) the
  // single-corner arc above does not exist: the relaxed line runs apex to apex
  // across the pair and its radius is set by the PAIR, not by either corner.
  // There the per-corner arc and its 0.85 floor capped Silverstone's T11 at
  // ~68 m while the baked line itself ran ~130 m and real cars ~110 m
  // (TUMFTM min-curvature line, #8154), so the AI took 163 km/h where a pole
  // lap takes 230. Through a linked corner the target is therefore the
  // LINE's own curvature (lineCurvature, ±ESS_HALF_M mean, the geometry the
  // car drives when it is on the line), never tighter than the road, and
  // never below ESS_FLOOR of it. Off the line the AI still reads the road
  // (game.js), so this changes only what a car on the baked line brakes for.
  const ESS_HALF_M = 25;    // m half-window of the line-curvature mean (the #8154 survey's window)
  const ESS_FLOOR = 0.4;    // the line may open a linked corner to 2.5× the road radius, no more
  // Only FAST esses: both corners of the pair at least this radius (lineCorners k, the
  // ±12 m curv peak). A slow chicane (Vale 20/25 m, Spa's Bus Stop 17/15, Suzuka's Casio
  // 20/23, Monza's Rettifilo 16/15) is braking- and kerb-limited, and the line cutting it
  // read 1.28–1.43× Vale's real minimum (measured, #8470); the esses it is for sit at
  // 32 m and up (Ascari 32/82, Suzuka's Esses 43–70, Maggotts 124/55/71/61).
  const ESS_MIN_R = 30;
  function linkedCorners(cs, L) {
    const sorted = cs.slice().sort((a, b) => a.sApex - b.sApex), out = new Set(), m = sorted.length;
    if (m < 2) return out;
    const kLim = 1 / ESS_MIN_R;
    for (let ci = 0; ci < m; ci++) {
      const a = sorted[ci], b = sorted[(ci + 1) % m];
      if (Math.sign(a.k) === Math.sign(b.k) || Math.abs(a.k) > kLim || Math.abs(b.k) > kLim) continue;
      // b's entry lies inside a's window (wrap-aware): the line shares a knot between them
      if (TrackSpace.wrapS({ total: L }, b.s0 - a.s0) < TrackSpace.wrapS({ total: L }, a.s1 - a.s0)) { out.add(a); out.add(b); }
    }
    return out;
  }
  const PATH_FLOOR = 0.85;
  function bakePathK(track, ds) {
    const n = track.n, curv = track.curv;
    const pk = new Float32Array(n), seen = new Uint8Array(n);
    pk.set(curv);
    const wrapI = (i) => ((i % n) + n) % n;
    const linked = track.line ? linkedCorners(track.lineCorners || [], track.total) : new Set();
    let kSm = null;
    if (linked.size) {
      const kl = lineCurvature(track), h = Math.max(1, Math.round(ESS_HALF_M / ds));
      kSm = new Float32Array(n);
      let acc = 0;
      for (let q = -h; q <= h; q++) acc += kl[wrapI(q)];
      for (let i = 0; i < n; i++) { kSm[i] = acc / (2 * h + 1); acc += kl[wrapI(i + h + 1)] - kl[wrapI(i - h)]; }
    }
    for (const c of track.lineCorners || []) {
      const i0 = Math.floor(c.s0 / (track.total) * n), i1 = Math.floor(c.s1 / track.total * n);
      const len = ((i1 - i0) % n + n) % n;
      if (linked.has(c)) {
        for (let q = 0; q <= len; q++) {
          const i = wrapI(i0 + q), k = curv[i], ak = Math.abs(k);
          if (ak < 1e-6) continue;
          const eased = Math.min(ak, Math.max(Math.abs(kSm[i]), ESS_FLOOR * ak));
          // overlapping windows: the tighter of two corners' readings stands
          if (seen[i] && Math.abs(pk[i]) > eased) continue;
          pk[i] = k >= 0 ? eased : -eased; seen[i] = 1;
        }
        continue;
      }
      // the corner's angle: |k| integrated over its window
      let theta = 0; for (let q = 0; q <= len; q++) theta += Math.abs(curv[wrapI(i0 + q)]) * ds;
      const R = 1 / Math.max(Math.abs(c.k), 1e-4);
      const iA = Math.floor(c.sApex / track.total * n) % n;
      const w = Math.max(track.hw[iA] - MARGIN, 0.5);
      const a = R + w, b = R - w, cs = Math.cos(Math.min(theta, Math.PI) / 2);
      const den = 2 * (b - a * cs);
      // den <= 0: the arc would need the straights beyond the corner's ends —
      // an even larger radius than the formula can express, so the floor.
      const rho = den > 1e-3 ? (a * a + b * b - 2 * a * b * cs) / den : Infinity;
      const kArc = 1 / Math.max(rho, R);   // never tighter than the road
      for (let q = 0; q <= len; q++) {
        const i = wrapI(i0 + q), k = curv[i], ak = Math.abs(k);
        if (ak < 1e-6) continue;
        const eased = Math.max(Math.min(ak, kArc), PATH_FLOOR * ak);
        // overlapping windows: the tighter reading stands in either order (#11826 T1)
        if (seen[i] && Math.abs(pk[i]) > eased) continue;
        pk[i] = k >= 0 ? eased : -eased; seen[i] = 1;
      }
    }
    track.lineK = pk;
  }

  function pathK(track, s) {
    const pk = track.lineK;
    if (!pk) return 0;
    const n = track.n, L = track.total;
    s %= L; if (s < 0) s += L;
    const fi = s / L * n;
    const i = Math.floor(fi) % n, j = (i + 1) % n, f = fi - Math.floor(fi);
    return lerp(pk[i], pk[j], f);
  }

  // ATTACK ZONES. Overtaking that feels deliberate happens where it is ON: a
  // braking zone at the end of a straight, on a road wide enough for two. Each
  // corner's zone is the ZONE_M before its turn-in; its quality q is the length
  // of the straight feeding it (0 at 60 m, 1 at 450 m) times the road width
  // there (0 at 4 m half-width, 1 at 6.5 m). Game AI Pro ch. 39 keeps this as
  // per-corner "overtaking entry" flags on the track data; Assetto Corsa's
  // ai_hints DANGER zones are the same idea inverted. `toTurnIn` is the metres
  // to the next turn-in, for the give-up rule (a pass not half alongside by
  // the turn-in is a lunge, and is abandoned).
  const ZONE_M = 130;
  function bakeAttack(track, ds) {
    const n = track.n, L = track.total, cs = track.lineCorners || [], hw = track.hw;
    const q = new Float32Array(n), toIn = new Float32Array(n);
    toIn.fill(L);
    track.attackQ = q; track.toTurnIn = toIn;
    if (!cs.length) return;
    const sorted = cs.slice().sort((a, b) => a.s0 - b.s0);
    for (let ci = 0; ci < sorted.length; ci++) {
      const c = sorted[ci], prev = sorted[(ci - 1 + sorted.length) % sorted.length];
      // `sorted` is ascending by s0, so a NEGATIVE gap means two different
      // things depending on where we are. At ci === 0 the previous corner is
      // the last one on the lap and the gap wraps the seam: += L is right.
      // Anywhere else it means prev's exit window OVERLAPS this corner's
      // entry — a chicane or an esses, fed by no straight at all — and += L
      // would turn that into a near-lap-length straight, so qc saturates and
      // the AI grades the exit of a chicane as the best passing place on the
      // circuit. Measured 2026-09-22: 233 such pairs across 52 circuits,
      // Monaco 15 of 22 corners, a -60.8 m overlap read as 3234 m of straight
      // on a 3295 m lap. The seam case has the same trap: when the last
      // corner's window ITSELF wraps (prev.s1 < prev.s0, its exit already past
      // the seam), prev.s1 is in this lap's frame, so a negative gap is an
      // overlap there too, not a lap-length straight.
      let straight = c.s0 - prev.s1;
      if (straight < 0) straight = ci === 0 && prev.s1 >= prev.s0 ? straight + L : 0;
      if (sorted.length === 1) straight = L - (((c.s1 - c.s0) % L) + L) % L;   // a corner across s=0 wraps (#11011 G348)
      const iMid = Math.floor(TrackSpace.wrapS({ total: L }, c.s0 - ZONE_M / 2) / L * n) % n;
      const width = clamp((hw[iMid] - 4) / 2.5, 0, 1);
      const qc = clamp((straight - 60) / 390, 0, 1) * width;
      const i0 = Math.floor(TrackSpace.wrapS({ total: L }, c.s0 - ZONE_M) / L * n), i1 = Math.floor(c.s0 / L * n);
      for (let i = i0; i <= i0 + ((i1 - i0 + n) % n); i++) { const idx = ((i % n) + n) % n; if (qc > q[idx]) q[idx] = qc; }
    }
    // metres to the next turn-in, walking backwards from each corner's s0
    const s0s = sorted.map((c) => c.s0);
    for (let i = 0; i < n; i++) {
      const s = i * ds; let best = L;
      for (const s0 of s0s) { let d = s0 - s; if (d < 0) d += L; if (d < best) best = d; }
      toIn[i] = best;
    }
  }

  const _atk = { q: 0, toTurnIn: 0 };
  function attackAt(track, s) {
    if (!track.attackQ) { _atk.q = 0.5; _atk.toTurnIn = 1e9; return _atk; }
    const n = track.n, L = track.total;
    s %= L; if (s < 0) s += L;
    if (s >= L) s = 0;   // s = -1e-14 wraps to exactly L (#11011 G345)
    const i = Math.floor(s / L * n) % n;
    const ds = L / n;
    let to = track.toTurnIn[i] - (s - i * ds);
    if (to < 0) to = track.toTurnIn[(i + 1) % n] + ((i + 1) * ds - s);
    _atk.q = track.attackQ[i]; _atk.toTurnIn = to;
    return _atk;
  }

  const _out = { x: 0, w: 0 };
  _out.w = 0.5; _out.w = 0;   // born a Double field: a 0 literal is a Smi, and the first fractional lineW split the map mid-race (PERF-HUNT-5)
  // O(1) index + lerp, same math as TrackSpline.curvature. Returns a shared object.
  // `fam` (optional, −1..1) blends toward a FAMILY: +1 the inner line, −1 the
  // outer (bake step 6). 0 / absent is the racing line.
  function at(track, s, fam) {
    const ln = track.line;
    if (!ln) { _out.x = 0; _out.w = 0; return _out; }
    const n = track.n, L = track.total;
    if (!(n > 0) || !(L > 0) || !isFinite(s)) { _out.x = 0; _out.w = 0; return _out; }
    s = TrackSpace.wrapS({ total: L }, s);
    const fi = s / L * n;
    const i = Math.floor(fi) % n, j = (i + 1) % n, f = fi - Math.floor(fi);
    let xv = lerp(ln[i], ln[j], f);
    if (fam) {
      const alt = fam > 0 ? track.lineIn : track.lineOut;
      if (alt) xv = lerp(xv, lerp(alt[i], alt[j], f), Math.min(Math.abs(fam), 1));
    }
    _out.x = xv;
    _out.w = lerp(track.lineW[i], track.lineW[j], f);
    return _out;
  }

  return { bake, at, attackAt, pathK, lineCurvature, K_ON, MARGIN, PATH_FLOOR, ESS_FLOOR, ESS_MIN_R, SLOPE_MAX };
})();
Object.freeze(TrackLine);
