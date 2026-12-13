/* Apex 26 — TrackFixes: one-click remedies for the track designer's CHECKS
   (TrackValidate). Each remedy takes a design and one issue and returns a NEW
   design — never the input mutated — on the 0.25 m storage lattice with point
   0 still the start (except the start remedy, whose whole job is to move it)
   and every zone still where it was on the road: START moves the line to the
   straight the validator accepts (the designer's START HERE shift), LENGTH and
   BOUNDS scale or centre the loop, SPACING / POINTS merge and thin with RDP,
   KINK / RADIUS relax the control points under the issue, FOLD relaxes them or
   evens out the spacing into the corner, CROSSING adds a bridge, and
   CLEARANCE pushes two close sections apart. fixAll runs them over every RED
   (≤ 3 rounds). Pure; LAZY_EDITOR, after validate.js; needs TrackShape at eval,
   TrackValidate / CustomTracks / TrackPit / TrackZones (cumArc; zones.js loads
   after this file) at call time. */
const TrackFixes = (function () {
  "use strict";
  const S = TrackShape;
  const BRIDGE = Object.freeze({ halfM: 160, rise: 8 });
  const LAP = Object.freeze({ short: 4000, long: 6500 });
  const MAP = 9500, SPACING = 8, PTS_CAP = 180, PULL = 0.3, PASSES = 3, ROUNDS = 3;
  // fixAll's order: the start and the scale first (they move everything), the
  // point count before the local edits (an index window must stay put), the
  // bridge before clearance (a crossing is also the closest approach).
  const ORDER = Object.freeze(["start", "length", "bounds", "spacing", "points", "kink", "radius", "fold", "crossing", "clearance"]);
  const REPEAT = { crossing: 4, clearance: 3, fold: 4 };            // several crossings in one round; one try for the rest

  const q = CustomTracks.q;
  const lattice = (pts) => pts.map((p) => [q(p[0]), q(p[1])]);
  const km = (m) => DesignerProfile.fmtKm(m);
  const LIM = () => (typeof TrackValidate !== "undefined" && TrackValidate.LIMITS) || {
    lenMin: 2500, lenMax: 7000, lenAmber: 3500, rMin: 9, kinkMin: 7, bridgeSep: 7,
    ptsMin: CustomTracks.LIMITS.ptsMin,
  };
  const zonesCap = () => (typeof CustomTracks !== "undefined" && CustomTracks.LIMITS && CustomTracks.LIMITS.zones) || 24;
  const warn = (msg) => { if (typeof Log !== "undefined" && Log.warn) Log.warn("track", msg); };

  /** A clean copy of the control points, or null when any is malformed. */
  function ptsOf(d) {
    if (!d || typeof d !== "object" || !Array.isArray(d.pts)) return null;
    const out = [];
    for (const p of d.pts) {
      if (!Array.isArray(p) || p.length < 2) return null;
      const x = +p[0], z = +p[1];
      if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
      out.push([x, z]);
    }
    return out.length >= 3 ? out : null;
  }
  const clone = (d) => JSON.parse(JSON.stringify(d));
  const samePts = (a, b) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);

  /** Every zone list through one fraction map (the designer's zoneMap shapes). */
  function mapZones(d, at) {
    const pt = (key) => (z) => (z && Number.isFinite(z[key]) ? Object.assign({}, z, { [key]: M4.wrapMod(at(z[key]), 1) }) : z);
    const range = (z) => {
      if (!z || !Number.isFinite(z.s0) || !Number.isFinite(z.s1)) return z;
      // 0→1 is the whole lap, not two coincident point anchors. Moving the
      // start or remapping surviving controls must retain that width everywhere.
      if (z.s0 === 0 && z.s1 === 1) return Object.assign({}, z);
      return Object.assign({}, z, { s0: M4.wrapMod(at(z.s0), 1), s1: M4.wrapMod(at(z.s1), 1) });
    };
    const each = (list, fn) => (Array.isArray(list) ? list.map(fn) : list);
    const out = { hwZones: each(d.hwZones, range), bankZones: each(d.bankZones, pt("frac")), elevations: each(d.elevations, pt("s")), bridges: each(d.bridges, pt("s")) };
    if (Array.isArray(d.props)) out.props = each(d.props, pt("s"));   // authored scenery rides the road like any zone
    return out;
  }
  /** Zones follow the road through an edit: anchors are the control points both
   *  loops share (`pairs` [oldIdx, newIdx], starting [0, 0]); a zone keeps its
   *  share of the stretch between its two anchors, so one on an untouched
   *  segment stays on the same metre of road. */
  function remap(d, oldPts, newPts, pairs) {
    const cO = TrackZones.cumArc(oldPts), cN = TrackZones.cumArc(newPts), LO = cO[oldPts.length], LN = cN[newPts.length];
    if (!(LO > 0 && LN > 0)) return d;
    const A = pairs.map(([o, n]) => [cO[o], cN[n]]).concat([[LO, LN]]);
    const at = (f) => {
      const x = M4.wrapMod(f, 1) * LO;
      let k = 0;
      while (k < A.length - 2 && x >= A[k + 1][0]) k++;
      const span = A[k + 1][0] - A[k][0];
      return (A[k][1] + (span > 0 ? (x - A[k][0]) / span : 0) * (A[k + 1][1] - A[k][1])) / LN;
    };
    return Object.assign(d, mapZones(d, at));
  }
  /** [old, new] index pairs for points that survived by reference (enforceSpacing / rdp keep references). */
  function survivors(aligned, out) {
    const idx = new Map(aligned.map((p, i) => [p, i])), pairs = [];
    out.forEach((p, j) => { if (idx.has(p)) pairs.push([idx.get(p), j]); });
    return pairs.length && pairs[0][0] === 0 && pairs[0][1] === 0 ? pairs : null;
  }
  /** Fill each NaN in H (parallel to the closed loop pts) by arc length between
   *  the nearest known heights either side; no known height at all → 0. */
  function blendGaps(pts, H) {
    const N = pts.length, known = [];
    for (let i = 0; i < N; i++) if (Number.isFinite(H[i])) known.push(i);
    if (!known.length) return H.map(() => 0);
    const c = TrackZones.cumArc(pts), L = c[N], arc = (a, b) => ((c[b] - c[a]) % L + L) % L;
    return H.map((h, j) => {
      if (Number.isFinite(h)) return h;
      let k = 0;
      while (k < known.length && known[k] < j) k++;
      const a = known[(k + known.length - 1) % known.length], b = known[k % known.length];
      const span = arc(a, b);
      return span > 0 ? H[a] + (H[b] - H[a]) * (arc(a, j) / span) : H[a];
    });
  }
  /** The new design: a clone with `pts` (on the lattice) and zones + heights remapped by `pairs` (null: fractions stand). */
  function rebuilt(d, oldPts, newPts, pairs) {
    const out = clone(d);
    out.pts = lattice(newPts);
    // Heights are parallel to pts BY INDEX: a merged or thinned point would
    // otherwise slide every later height one point down the road. A survivor
    // keeps its height; a point evened() inserted has no pair, so it takes the
    // arc-length blend of its kept neighbours (a 0 there is a grade wall, #7714).
    if (pairs && Array.isArray(d.heights) && d.heights.length === oldPts.length) {
      const H = out.pts.map(() => NaN);
      for (const [o, n] of pairs) if (Number.isFinite(+d.heights[o])) H[n] = +d.heights[o];
      out.heights = blendGaps(out.pts, H);
    }
    return pairs ? remap(out, oldPts, out.pts, pairs) : out;
  }

  /** The built centreline: the verdict's / the tr passed in, else a fresh engine build. */
  function trOf(d, built) {
    if (built && built.px && built.total > 0) return built;
    if (built && built.tr && built.tr.px && built.tr.total > 0) return built.tr;
    if (typeof TrackValidate === "undefined" || !TrackValidate.build) return null;
    try { const b = TrackValidate.build(d); return b && b.tr && b.tr.total > 0 ? b.tr : null; } catch (_) { return null; }
  }
  /** The built lap length (m): built.total / built.tr.total / built.stats.lengthM, else a build, else the control polygon. */
  function lapOf(d, pts, built) {
    if (built && built.total > 0) return built.total;
    if (built && built.tr && built.tr.total > 0) return built.tr.total;
    if (built && built.stats && built.stats.lengthM > 0) return built.stats.lengthM;
    const tr = trOf(d, null);
    return tr ? tr.total : S.polyLen(pts, true);
  }
  /** The control point under built arc s: within ±8 % of the lap by arc fraction,
   *  the one nearest the built node at s (exact when the tr is known). skip0:
   *  never point 0. */
  function nearestCtrl(pts, tr, s, skip0) {
    const N = pts.length, c = TrackZones.cumArc(pts), L = c[N], Lb = tr ? tr.total : L, x = M4.wrapMod(s / Lb, 1) * L;
    const arcD = (i) => { const v = Math.abs(c[i] - x) % L; return Math.min(v, L - v); };
    let target = null;
    if (tr && tr.px && tr.n) { const k = ((Math.round(s / (tr.total / tr.n)) % tr.n) + tr.n) % tr.n; target = [tr.px[k], tr.pz[k]]; }
    const win = Math.max(0.08 * L, 150);
    let best = -1, bd = Infinity;
    for (let i = skip0 ? 1 : 0; i < N; i++) {
      const a = arcD(i);
      if (a > win) continue;
      const score = target ? Math.hypot(pts[i][0] - target[0], pts[i][1] - target[1]) : a;
      if (score < bd) { bd = score; best = i; }
    }
    if (best < 0) for (let i = skip0 ? 1 : 0; i < N; i++) { const a = arcD(i); if (a < bd) { bd = a; best = i; } }
    return best;
  }
  /** Three consecutive control indices around c that leave point 0 alone. */
  function windowAt(c, N) {
    const w = (i) => ((i % N) + N) % N;
    if (c === 0) return [N - 1, 1, 2];
    if (c === 1) return [1, 2, 3];
    if (c === N - 1) return [N - 3, N - 2, N - 1];
    return [w(c - 1), c, w(c + 1)];
  }
  const circ = (a, b, L) => { const v = Math.abs(a - b) % L; return Math.min(v, L - v); };
  /** Is a `code` issue at `level` (or worse) still within `nearM` of built arc s? */
  function stillThere(v, code, level, s, nearM) {
    if (!v || !Array.isArray(v.issues)) return true;
    const L = (v.tr && v.tr.total) || (v.stats && v.stats.lengthM) || 1;
    return v.issues.some((i) => i.code === code && (level === "amber" ? i.level !== "info" : i.level === "red") && (!Number.isFinite(i.s) || !Number.isFinite(s) || circ(i.s, s, L) < nearM));
  }
  const check = (d) => { try { return TrackValidate.check(d); } catch (_) { return null; } };

  // ── the remedies ─────────────────────────────────────────────────────────
  /** START: rotate point 0 to the control point whose built arc has the most
   *  straight road either side, scored with the validator's own straightRun
   *  (a different curvature measure left Silverstone 128 m short), and keep the
   *  first of the best six that the validator no longer calls red. Zones shift
   *  with the line (START HERE's rule); heights rotate with pts. */
  function startAt(pts, tr, j) {
    // Control j's built arc: the fraction-of-lap guess, refined to the nearest built node within ±8 % of the lap.
    const N = pts.length, c = TrackZones.cumArc(pts), n = tr.n, g = Math.round(c[j] / c[N] * n), win = Math.max(8, Math.round(0.08 * n));
    let bk = g, bd = Infinity;
    for (let o = -win; o <= win; o++) { const k = (((g + o) % n) + n) % n, dd = Math.hypot(tr.px[k] - pts[j][0], tr.pz[k] - pts[j][1]); if (dd < bd) { bd = dd; bk = k; } }
    return bk * (tr.total / n);
  }
  function rotated(d, pts, j) {
    const c = TrackZones.cumArc(pts), f = c[j] / c[pts.length], out = clone(d);
    out.pts = lattice(S.rotate(pts, j));
    Object.assign(out, mapZones(out, (v) => v - f));
    if (Array.isArray(out.heights) && out.heights.length === pts.length) out.heights = out.heights.slice(j).concat(out.heights.slice(0, j));
    return out;
  }
  function fixStart(d, pts, built) {
    const tr = trOf(d, built);
    if (!tr || !tr.px || typeof TrackValidate === "undefined" || !TrackValidate.straightRun) return null;
    const lim = LIM(), back = lim.startBackAmber || 240, fwd = lim.startFwdAmber || 240, cand = [];
    for (let j = 0; j < pts.length; j++) {
      const s = j ? startAt(pts, tr, j) : 0, sb = TrackValidate.straightRun(tr, s, -1, 600), sf = TrackValidate.straightRun(tr, s, +1, 600);
      if (sb < (lim.startBackRed || 150) || sf < (lim.startFwdRed || 70)) continue;
      // Both sides up to their amber length, then the total as the tie-break.
      cand.push({ j, score: Math.min(sb, back) / back + Math.min(sf, fwd) / fwd + (sb + sf) / 1e5 });
    }
    cand.sort((x, y) => y.score - x.score);
    if (cand.length && cand[0].j === 0) return null;   // the line already sits on the best straight
    for (const { j } of cand.slice(0, 6)) {
      if (!j) continue;
      const out = rotated(d, pts, j), v = check(out);
      if (v && !(v.issues || []).some((i) => i.code === "start" && i.level === "red")) return { design: out, msg: "Moved the start to the longest straight" };
    }
    return null;
  }
  /** Scale about the centroid by k; recentre and fit the map when that pushes a point past it. */
  function scaled(pts, k) {
    const c = S.centroid(pts);
    let out = pts.map((p) => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k]);
    if (out.some((p) => Math.abs(p[0]) > MAP || Math.abs(p[1]) > MAP)) out = out.map((p) => [p[0] - c[0], p[1] - c[1]]);
    return out;
  }
  /** LENGTH: scale the loop to 4 km (short) or 6.5 km (long) on the BUILT lap, one corrective build. */
  function fixLength(d, pts, built) {
    const lim = LIM(), L = lapOf(d, pts, built);
    if (!(L > 0)) return null;
    const target = L < lim.lenAmber ? LAP.short : L > lim.lenMax ? LAP.long : 0;
    if (!target) return null;
    let next = scaled(pts, target / L);
    const tr = trOf(Object.assign({}, d, { pts: lattice(next) }), null);
    if (tr && Math.abs(target / tr.total - 1) > 0.005) next = scaled(next, target / tr.total);
    // Shrinking can pull two points under the spacing floor: merge them (zones follow the survivors).
    const aligned = lattice(next), out = S.enforceSpacing(aligned, SPACING);
    if (out.length < lim.ptsMin) return null;
    const pairs = out.length === aligned.length ? null : survivors(aligned, out);
    const res = rebuilt(d, pts, out, pairs);
    if (samePts(res.pts, pts)) return null;
    return { design: res, msg: "Scaled the lap to " + km(target) };
  }
  /** BOUNDS: centroid to the origin, then into ±9.5 km. */
  function fixBounds(d, pts) {
    const max = (P) => P.reduce((m, p) => Math.max(m, Math.abs(p[0]), Math.abs(p[1])), 0);
    if (max(pts) <= 10000) return null;                     // in range: the refusal is the point count or a malformed record
    const c = S.centroid(pts);
    let next = pts.map((p) => [p[0] - c[0], p[1] - c[1]]);
    const m = max(next), fit = m > MAP;
    if (fit) next = next.map((p) => [p[0] * MAP / m, p[1] * MAP / m]);
    return { design: rebuilt(d, pts, next, null), msg: fit ? "Centred the loop and scaled it to fit the map" : "Centred the loop on the map" };
  }
  /** SPACING / POINTS: merge points under 8 m, then RDP with a growing tolerance to ≤ 180. */
  function fixSpacing(d, pts) {
    const lim = LIM(), base = S.enforceSpacing(pts, SPACING);
    let out = base;
    for (let eps = 0.5; out.length > PTS_CAP && eps < 1000; eps *= 1.6) out = S.rdp(base.concat([base[0]]), eps).slice(0, -1);
    if (out.length < lim.ptsMin || out.length === pts.length) return null;
    const pairs = survivors(pts, out);
    if (!pairs) return null;
    const dropped = pts.length - out.length;
    return { design: rebuilt(d, pts, out, pairs), msg: base.length < pts.length && out.length === base.length ? "Merged " + dropped + " point" + (dropped === 1 ? "" : "s") + " closer than " + SPACING + " m" : "Thinned the loop to " + out.length + " points" };
  }
  /** KINK / RADIUS / FOLD: pull the three control points under the issue 30 %
   *  toward their neighbours' midpoint, ≤ 3 passes, until the engine's road
   *  there clears the rule. */
  function fixSmooth(d, pts, issue, built) {
    if (!Number.isFinite(issue.s) || pts.length < 4) return null;
    const tr = trOf(d, built), N = pts.length;
    const c = nearestCtrl(pts, tr, issue.s, false);
    if (c < 0) return null;
    const win = windowAt(c, N);
    let cur = pts.slice();
    for (let pass = 0; pass < PASSES; pass++) {
      const next = cur.slice();
      for (const i of win) {
        const a = cur[(i - 1 + N) % N], b = cur[i], e = cur[(i + 1) % N];
        next[i] = [q(b[0] + PULL * ((a[0] + e[0]) / 2 - b[0])), q(b[1] + PULL * ((a[1] + e[1]) / 2 - b[1]))];
      }
      cur = next;
      if (typeof TrackValidate === "undefined") {
        const lim = LIM();
        if (win.every((i) => S.menger(cur[(i - 1 + N) % N], cur[i], cur[(i + 1) % N]) >= 2 * lim.rMin)) break;
      } else if (!stillThere(check(Object.assign({}, d, { pts: lattice(cur) })), issue.code, issue.level, issue.s, 150)) break;
    }
    if (samePts(lattice(cur), pts)) return null;
    const out = S.enforceSpacing(cur, SPACING);
    const pairs = survivors(cur, out);
    if (!pairs || out.length < LIM().ptsMin) return null;
    return { design: rebuilt(d, pts, out, pairs), msg: "Smoothed the " + (issue.code === "kink" ? "kink" : "corner") + " at " + km(issue.s) };
  }
  /** FOLD: the tightest radius-to-half-width ratio within 150 m of built arc s (higher is better). */
  function foldScore(tr, s) {
    if (!tr || !tr.px) return -Infinity;
    const n = tr.n, ds = tr.total / n, k0 = Math.round(s / ds), span = Math.round(150 / ds), P = (k) => [tr.px[(k + n) % n], tr.pz[(k + n) % n]];
    let worst = Infinity;
    for (let o = -span; o <= span; o++) { const k = k0 + o, hw = tr.hw[(k + n) % n] || 1; worst = Math.min(worst, S.menger(P(k - 1), P(k), P(k + 1)) / hw); }
    return worst;
  }
  /** FOLD: split a segment over 3× its neighbour's length next to the fold, so a
   *  long straight no longer runs straight into a hairpin of short segments
   *  (Korea: 688 m into 11–15 m) — smoothing alone moves that fold around. The
   *  window reaches two segments past the nearest control point: Buddh's 742 m
   *  exit straight starts there (#6342). */
  function evened(d, pts, issue, built) {
    const tr = trOf(d, built), N = pts.length;
    if (!tr || N + 4 > (LIM().ptsMax || PTS_CAP)) return null;
    const c = nearestCtrl(pts, tr, issue.s, false);
    if (c < 0) return null;
    const w = (i) => ((i % N) + N) % N, len = (i) => { const a = pts[w(i)], b = pts[w(i + 1)]; return Math.hypot(b[0] - a[0], b[1] - a[1]); };
    const point = (i, fromEnd, m) => { const a = pts[w(i)], b = pts[w(i + 1)], t = (fromEnd ? len(i) - m : m) / len(i); return [q(a[0] + (b[0] - a[0]) * t), q(a[1] + (b[1] - a[1]) * t)]; };
    const ins = new Map();
    for (let i = c - 3; i <= c + 2; i++) {
      const L = len(i), prev = len(i - 1), next = len(i + 1), add = [];
      if (L > 3 * prev && L > 48) add.push(point(i, false, Math.min(Math.max(2 * prev, 16), L / 3)));
      if (L > 3 * next && L > 48) add.push(point(i, true, Math.min(Math.max(2 * next, 16), L / 3)));
      if (add.length) ins.set(w(i), add);
    }
    if (!ins.size) return null;
    // Up to 2 inserts per segment over 6 segments: never hand back more than ptsMax (#10643 E1).
    let added = 0;
    ins.forEach((a) => { added += a.length; });
    if (N + added > (LIM().ptsMax || PTS_CAP)) return null;
    const out = [], pairs = [];
    pts.forEach((p, i) => { pairs.push([i, out.length]); out.push(p); if (ins.has(i)) out.push(...ins.get(i)); });
    return { design: rebuilt(d, pts, out, pairs), msg: "Evened out the points into the corner at " + km(issue.s) };
  }
  /** FOLD: even the spacing or smooth, whichever clears the fold; else the one that eases it most.
   *  Lazy: fixSmooth (up to 3 check() builds) runs only when evened() did not clear it (#11665). */
  function fixFold(d, pts, issue, built) {
    if (!Number.isFinite(issue.s)) return null;
    let best = null, bs = foldScore(trOf(d, built), issue.s);
    for (const make of [() => evened(d, pts, issue, built), () => fixSmooth(d, pts, issue, built)]) {
      const r = make();
      if (!r) continue;
      const v = check(r.design);
      if (!v) continue;
      if (!stillThere(v, "fold", "red", issue.s, 150)) return r;
      const sc = foldScore(v.tr, issue.s);
      if (sc > bs) { best = r; bs = sc; }
    }
    return best;
  }
  /** CROSSING: a bridge (sanitize's BUMP shape { s, halfM, rise }) over the road
   *  farther from the start line, when the other road clears its span. */
  function fixCrossing(d, issue, built) {
    if (!Number.isFinite(issue.s)) return null;
    const tr = trOf(d, built);
    const L = tr ? tr.total : 0;
    if (!(L > 0)) return null;
    let s2 = issue.s2;
    if (!Number.isFinite(s2)) {
      const ds = L / tr.n;
      let best = null, bd = Infinity;
      for (const x of S.crossings(tr.px, tr.pz, tr.n, 3)) {
        const di = circ(x.i * ds, issue.s, L), dj = circ(x.j * ds, issue.s, L);
        if (di < bd) { bd = di; best = x.j * ds; }
        if (dj < bd) { bd = dj; best = x.i * ds; }
      }
      if (best == null || bd > 40) return null;
      s2 = best;
    }
    if (circ(issue.s, s2, L) <= BRIDGE.halfM) return null;  // the span would lift both roads
    const bridges = Array.isArray(d.bridges) ? d.bridges : [];
    if (bridges.length >= zonesCap()) return null;
    for (const b of bridges) {
      if (!b || !Number.isFinite(b.s)) continue;
      const sb = M4.wrapMod(b.s, 1) * L, h = +b.halfM || 0;
      if (circ(sb, issue.s, L) < h || circ(sb, s2, L) < h) return null;   // already bridged here: not a second deck
    }
    // Lift the road farther from the line, so the grid stays flat.
    const up = circ(s2, 0, L) > circ(issue.s, 0, L) ? s2 : issue.s;
    const out = clone(d);
    out.pts = lattice(out.pts);
    out.bridges = bridges.map((b) => Object.assign({}, b)).concat([{ s: M4.wrapMod(up / L, 1), halfM: BRIDGE.halfM, rise: BRIDGE.rise }]);
    return { design: out, msg: "Added a bridge at " + km(up) };
  }
  /** The pit complex's reach past the road edge (validate.js's pitReach). */
  function pitReach(d, built) {
    if (typeof TrackPit === "undefined" || !TrackPit.resolve || typeof TrackValidate === "undefined") return 0;
    try {
      const def = (built && built.def) || TrackValidate.previewDef(d), off = def && TrackPit.resolve(def).off;
      return Math.max(0, ((off && off.workOut) || 0) - 0.9);
    } catch (_) { return 0; }
  }
  /** CLEARANCE: push the control points under s and s2 apart along the line
   *  joining the two roads, (limit − dist)/2 + 2 m each (their neighbours half
   *  that, so the road bends instead of spiking), ≤ 3 passes. */
  function fixClearance(d, pts, issue, built) {
    if (!Number.isFinite(issue.s) || !Number.isFinite(issue.s2)) return null;
    let tr = trOf(d, built), cur = pts.slice(), moved = false;
    const N = pts.length, reach = pitReach(d, built);
    for (let pass = 0; pass < PASSES && tr; pass++) {
      const n = tr.n, ds = tr.total / n, at = (s) => ((Math.round(s / ds) % n) + n) % n;
      // Re-find the pair near the issue on this build (the arc shifts as points move).
      let ki = at(issue.s), kj = at(issue.s2);
      const best = { d: Infinity };
      for (let a = -12; a <= 12; a++) for (let b = -12; b <= 12; b++) {
        const i = (ki + a + n) % n, j = (kj + b + n) % n, dd = Math.hypot(tr.px[i] - tr.px[j], tr.pz[i] - tr.pz[j]);
        if (dd < best.d) Object.assign(best, { d: dd, i, j });
      }
      ki = best.i; kj = best.j;
      const dist = best.d, need = tr.hw[ki] + tr.hw[kj], limit = need + Math.max(10, reach + 1);
      if (pass > 0 && dist >= limit) break;
      // Two roads that CROSS here want a bridge, not a shove.
      if (dist < 1 || S.crossings(tr.px, tr.pz, n, 3).some((x) => circ(x.i, ki, n) < 20 && circ(x.j, kj, n) < 20 || circ(x.j, ki, n) < 20 && circ(x.i, kj, n) < 20)) return null;
      const move = (limit - dist) / 2 + 2;
      if (!(move > 0)) break;
      const ux = (tr.px[kj] - tr.px[ki]) / dist, uz = (tr.pz[kj] - tr.pz[ki]) / dist;
      const ci = nearestCtrl(cur, tr, ki * ds, true), cj = nearestCtrl(cur, tr, kj * ds, true);
      if (ci < 0 || cj < 0 || ci === cj) return null;
      const next = cur.slice(), touched = new Set([0]);
      const push = (i, sgn, m) => { if (touched.has(i)) return; touched.add(i); next[i] = [cur[i][0] + sgn * ux * m, cur[i][1] + sgn * uz * m]; };
      push(ci, -1, move); push(cj, +1, move);
      for (const [c0, sgn] of [[ci, -1], [cj, +1]]) { push((c0 - 1 + N) % N, sgn, move / 2); push((c0 + 1) % N, sgn, move / 2); }
      cur = next.map((p) => [q(p[0]), q(p[1])]);
      moved = true;
      if (typeof TrackValidate === "undefined") break;
      const v = check(Object.assign({}, d, { pts: cur }));
      if (!v || !stillThere(v, "clearance", issue.level, issue.s, 200)) break;
      tr = v.tr;
    }
    if (!moved || samePts(cur, pts)) return null;
    const out = S.enforceSpacing(cur, SPACING), pairs = survivors(cur, out);
    if (!pairs || out.length < LIM().ptsMin) return null;
    return { design: rebuilt(d, pts, out, pairs), msg: "Moved the two close sections apart" };
  }

  const REMEDY = {
    start: (d, pts, it, b) => fixStart(d, pts, b),
    length: (d, pts, it, b) => fixLength(d, pts, b),
    bounds: (d, pts) => fixBounds(d, pts),
    spacing: (d, pts) => fixSpacing(d, pts),
    points: (d, pts) => (pts.length > PTS_CAP ? fixSpacing(d, pts) : null),
    kink: (d, pts, it, b) => fixSmooth(d, pts, it, b),
    radius: (d, pts, it, b) => fixSmooth(d, pts, it, b),
    fold: (d, pts, it, b) => fixFold(d, pts, it, b),
    crossing: (d, pts, it, b) => fixCrossing(d, it, b),
    clearance: (d, pts, it, b) => fixClearance(d, pts, it, b),
  };

  /** Does this issue have a one-click remedy? (validate.js tags each one with `fix`.) */
  function canFix(issue) {
    return !!(issue && typeof issue === "object" && issue.fix && Object.prototype.hasOwnProperty.call(REMEDY, issue.code));
  }
  /** One remedy: { design, msg } — a NEW design — or null when there is none or
   *  it cannot apply. `built`: the TrackValidate.check verdict (or its tr) the
   *  issue came from; optional, the engine is rebuilt when absent. Never throws. */
  function apply(design, issue, built) {
    try {
      if (!design || typeof design !== "object" || !issue || typeof issue !== "object") return null;
      const fn = Object.prototype.hasOwnProperty.call(REMEDY, issue.code) ? REMEDY[issue.code] : null;
      const pts = fn && ptsOf(design);
      if (!pts) return null;
      const r = fn(design, pts, issue, built || null);
      return r && r.design && Array.isArray(r.design.pts) ? r : null;
    } catch (e) {
      warn("TrackFixes." + (issue && issue.code) + " failed: " + (e && e.message || e));
      return null;
    }
  }
  /** Every RED, in ORDER, ≤ 3 rounds — stops when none is left or a round
   *  changed nothing. `check` is TrackValidate.check. Ambers stay. Returns
   *  { design, applied: [codes, first-applied order], msgs, verdict }; the
   *  input design itself when nothing applied. */
  function fixAll(design, check) {
    const judge = typeof check === "function" ? check : (typeof TrackValidate !== "undefined" ? TrackValidate.check : null);
    const applied = [], msgs = [];
    let d = design, v = null;
    try { v = judge ? judge(d) : null; } catch (_) { v = null; }
    for (let round = 0; round < ROUNDS && v && v.red > 0; round++) {
      let changed = false;
      for (const code of ORDER) {
        for (let t = 0; t < (REPEAT[code] || 1) && v && v.red > 0; t++) {
          const reds = (v.issues || []).filter((i) => i && i.level === "red" && i.code === code);
          let r = null;
          for (const it of reds) { r = apply(d, it, v); if (r) break; }
          if (!r) break;
          d = r.design; msgs.push(r.msg); changed = true;
          if (!applied.includes(code)) applied.push(code);
          try { v = judge(d); } catch (_) { v = null; }
        }
        if (!v || !(v.red > 0)) break;
      }
      if (!changed) break;
    }
    return { design: d, applied, msgs, verdict: v };
  }

  return { ORDER, canFix, apply, fixAll };
})();
Object.freeze(TrackFixes);
