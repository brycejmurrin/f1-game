/* Apex 26 — TrackZones: zone lists follow the control polygon when the loop
   is edited. hwZones, bankZones, elevations, bridges and props are keyed by
   arc fraction of the control polygon; heights[] follows control-point
   identity. Pure aside from an eval bind of TrackShape (rotate) and
   ElevPresets.sanitize when that module has loaded. LAZY_EDITOR, after
   shape.js and elev-presets.js, before the screen. */
const TrackZones = (function () {
  "use strict";
  const S = TrackShape;

  // Every zone list is keyed by ARC fraction of the control polygon (toRaw maps
  // hwZones to the engine's index fractions; the rest are read as arc
  // fractions of the built lap). bankZones are { frac, angleDeg, widthM },
  // elevations / bridges { s, … }, hwZones { s0, s1, … } — sanitize's shapes.
  function cumArc(pts) {
    const c = [0];
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; c.push(c[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    return c;
  }
  /** Every zone list through one fraction map at(f, role) → f' | null (drop).
   *  A range asks for each end as a point first; an end that is dropped asks
   *  again as "s0"/"s1" (a clamp to the edit's edge); both ends gone drops it.
   *  flip swaps the ends (REVERSE). angleDeg is never touched: its SIGN is not
   *  the camber side (mesh.js reads that off curvature), a negative is adverse. */
  function zoneMap(d, at, flip) {
    const pt = (key) => (z) => { const f = at(z[key], "p"); return f == null ? null : Object.assign({}, z, { [key]: M4.wrapMod(f, 1) }); };
    const range = (z) => {
      // Full-lap width has no movable endpoints; retain its storage sentinel.
      if (z.s0 === 0 && z.s1 === 1) return Object.assign({}, z);
      let a = at(z.s0, "p"), b = at(z.s1, "p");
      if (a == null && b == null) return null;
      if (a == null) a = at(z.s0, "s0");
      if (b == null) b = at(z.s1, "s1");
      if (a == null || b == null) return null;
      if (flip) { const t = a; a = b; b = t; }
      a = M4.wrapMod(a, 1); b = M4.wrapMod(b, 1);
      // An end on the edit's edge with the other end clamped onto it: a
      // zero-length window pinches the preview and vanishes on save (G427).
      if (Math.abs(b - a) < 1e-9) return null;
      return Object.assign({}, z, { s0: a, s1: b });
    };
    const each = (list, fn) => (Array.isArray(list) ? list : []).map(fn).filter(Boolean);
    // Authored scenery props (slice H) are arc-fraction keyed like elevations —
    // reverse / START HERE / insert·delete·stamp must carry them or they strand.
    const out = {
      hwZones: each(d.hwZones, range),
      bankZones: each(d.bankZones, pt("frac")),
      elevations: each(d.elevations, pt("s")),
      bridges: each(d.bridges, pt("s")),
    };
    if (Array.isArray(d.props)) {
      out.props = each(d.props, pt("s"));
      // `side` is relative to the travel direction (+1 right): REVERSE turns the
      // road round, so the same bank is now the other side.
      if (flip) out.props = out.props.map((p) => Object.assign({}, p, { side: p.side < 0 ? 1 : -1 }));
    }
    return out;
  }
  /** Apply zoneMap and drop an emptied props list (absent, like look defaults). */
  function withZones(d, extra, at, flip) {
    const zm = zoneMap(d, at, flip);
    const next = Object.assign({}, d, extra || {}, zm);
    if (Array.isArray(zm.props) && !zm.props.length) delete next.props;
    return next;
  }
  /** After an insert / delete / stamp: a zone BEFORE the edited span keeps its
   *  arc distance from the start, one AFTER it its distance to the finish, one
   *  inside it is dropped (a range is clipped to the span's edge) — except a
   *  single insert, which splits its segment and keeps every zone on it. Anchors are
   *  the control points both loops share — the unchanged head walked forward,
   *  the unchanged tail walked back (a stamp may thin the tail with RDP, so its
   *  survivors are a subsequence) — and a zone between two anchors keeps its
   *  share of that stretch. When the edit moved the start onto a surviving old
   *  point (a stamp over a span that wraps the line, deleting point 0) the old
   *  loop is first rotated to that point, like setStart, so the zones keep their
   *  ground. A brand-new start has no anchor and the fractions stand — but heights
   *  are keyed by control-point identity (coordinates), so they remap regardless. */
  function remapZones(d, oldPts, newPts, rotated) {
    const N = oldPts.length, M = newPts.length;
    const same = (p, q) => p[0] === q[0] && p[1] === q[1];
    if (!N || !M) return d;
    if (!same(oldPts[0], newPts[0])) {
      const r = oldPts.findIndex((p) => same(p, newPts[0]));
      if (r <= 0) return Object.assign({}, d, { heights: remapHeights(d, oldPts, newPts) });
      const c = cumArc(oldPts), f = c[N] > 0 ? c[r] / c[N] : 0, hs = Array.isArray(d.heights) ? d.heights : [];
      const rot = withZones(d, hs.length === N ? { heights: hs.slice(r).concat(hs.slice(0, r)) } : null, (v) => v - f, false);
      return remapZones(rot, S.rotate(oldPts, r), newPts, true);
    }
    const head = [[0, 0]];
    let i = 1, j = 1;
    while (i < N && j < M && same(oldPts[i], newPts[j])) head.push([i++, j++]);
    // Rotated (the edit wrapped the line): the edited span is the loop's END,
    // and a stamp's RDP pass may have thinned the survivors ahead of it, so the
    // head is a subsequence like the tail.
    if (rotated) for (; j < M; j++) {
      let k = i;
      while (k < N && !same(oldPts[k], newPts[j])) k++;
      if (k >= N) break;
      head.push([k, j]); i = k + 1;
    }
    if (i === N && j === M) return d;                    // nothing changed
    const tail = [[N, M]];                               // both loops close back onto point 0
    for (let jn = M - 1, io = N - 1; jn >= j; jn--) {
      let k = io;
      while (k >= i && !same(oldPts[k], newPts[jn])) k--;
      if (k < i) break;                                  // a new point: the edit ends here
      tail.unshift([k, jn]); io = k - 1;
    }
    const cO = cumArc(oldPts), cP = cumArc(newPts), LO = cO[N], LP = cP[M];
    if (!(LO > 0 && LP > 0)) return d;
    const A = head.concat(tail).map(([o, n]) => [cO[o], cP[n]]), gap = head.length - 1, eps = 1e-9 * LO;
    // A single INSERT (M = N+1, the old loop intact around one new point) splits
    // segment a→b at the new point p: a zone on it keeps its place, mapped by its
    // projection onto a→b (before p's foot → a→p, after it → p→b), never dropped.
    const h = head[gap], t0 = tail[0];
    const ins = M === N + 1 && t0[0] === h[0] + 1 && t0[1] === h[1] + 2;
    let tp = 0.5;
    if (ins) {
      const a = oldPts[h[0]], b = oldPts[t0[0] % N], p = newPts[h[1] + 1], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
      if (l2 > 0) tp = Math.min(1 - 1e-6, Math.max(1e-6, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
    }
    const at = (f, role) => {
      const x = M4.wrapMod(f, 1) * LO;
      let k = 0;
      while (k < A.length - 2 && x > A[k + 1][0]) k++;
      if (ins && k === gap) {
        const seg = A[k + 1][0] - A[k][0], t = seg > 0 ? Math.min(1, Math.max(0, (x - A[k][0]) / seg)) : 0, sp = cP[h[1] + 1];
        return (t <= tp ? A[k][1] + (t / tp) * (sp - A[k][1]) : sp + ((t - tp) / (1 - tp)) * (A[k + 1][1] - sp)) / LP;
      }
      if (k === gap && x > A[k][0] + eps && x < A[k + 1][0] - eps) return role === "s0" ? A[k + 1][1] / LP : role === "s1" ? A[k][1] / LP : null;
      const span = A[k + 1][0] - A[k][0];
      return (A[k][1] + (span > 0 ? (x - A[k][0]) / span : 0) * (A[k + 1][1] - A[k][1])) / LP;
    };
    return withZones(d, { heights: remapHeights(d, oldPts, newPts) }, at, false);
  }
  /** cumArc's twin on the road the engine builds: TrackDef.realPoints' two
   *  Laplacian passes (L = 0.25), then the Catmull-Rom. A dragged point adds far
   *  less length there than on the polygon, whose fractions left a bank up to
   *  13 m off its apex (seeds 7, 11, 23; one 24 m drag). */
  function builtArc(pts) {
    const N = pts.length, SUB = 8;
    let p = pts;
    for (let it = 0; it < 2; it++) p = p.map((q, i) => {
      const a = p[(i + N - 1) % N], b = p[(i + 1) % N];
      return [q[0] + 0.25 * ((a[0] + b[0]) / 2 - q[0]), q[1] + 0.25 * ((a[1] + b[1]) / 2 - q[1])];
    });
    const c = cumArc(S.catmull(p, SUB));
    return c.filter((_, i) => i % SUB === 0);
  }
  /** After a move (drag or nudge of a point or a span): the control points keep
   *  their number and order, so each segment maps onto itself and a zone keeps
   *  its share of the segment it sits on. Nothing is inside an edited span, so
   *  no point zone is dropped; heights are index-aligned and stand as they are.
   *  hwZones map on the polygon (toRaw's frame), the rest on the built lap. */
  function moveZones(d, oldPts, newPts) {
    const N = oldPts.length;
    if (!N || newPts.length !== N) return d;
    const through = (cO, cN) => (f) => {
      const x = M4.wrapMod(f, 1) * cO[N];
      let k = 0;
      while (k < N - 1 && x >= cO[k + 1]) k++;
      const seg = cO[k + 1] - cO[k];
      return (cN[k] + (seg > 0 ? (x - cO[k]) / seg : 0) * (cN[k + 1] - cN[k])) / cN[N];
    };
    const pO = cumArc(oldPts), pN = cumArc(newPts), bO = builtArc(oldPts), bN = builtArc(newPts);
    if (!(pO[N] > 0 && pN[N] > 0 && bO[N] > 0 && bN[N] > 0)) return d;
    const next = withZones(d, null, through(bO, bN), false);
    next.hwZones = zoneMap({ hwZones: d.hwZones }, through(pO, pN), false).hwZones;
    return next;
  }
  /** Keep per-node heights on shared control points; a new point takes the
   *  arc-weighted blend of the nearest kept heights either side (0 m would carve
   *  a notch when it is inserted mid-hill). */
  function remapHeights(d, oldPts, newPts) {
    const oldH = Array.isArray(d.heights) ? d.heights : [];
    const idx = new Map();
    for (let i = 0; i < oldPts.length; i++) idx.set(oldPts[i][0] + "," + oldPts[i][1], i);
    const M = newPts.length, known = new Array(M);
    for (let j = 0; j < M; j++) {
      const k = idx.get(newPts[j][0] + "," + newPts[j][1]);
      known[j] = k != null && k < oldH.length && Number.isFinite(+oldH[k]) ? +oldH[k] : null;
    }
    const c = cumArc(newPts), L = c[M];
    const next = known.map((v, j) => {
      if (v != null || !known.some((u) => u != null)) return v != null ? v : 0;
      let a = j, b = j;
      while (known[a] == null) a = (a - 1 + M) % M;
      while (known[b] == null) b = (b + 1) % M;
      const back = (c[j] - c[a] + L) % L, fwd = (c[b] - c[j] + L) % L;
      return back + fwd > 0 ? known[a] + (known[b] - known[a]) * back / (back + fwd) : known[a];
    });
    return typeof ElevPresets !== "undefined" ? ElevPresets.sanitize(newPts, next) : next;
  }

  return Object.freeze({ wrap01: (v) => M4.wrapMod(v, 1), cumArc, withZones, remapZones, moveZones });
})();
Object.freeze(TrackZones);
