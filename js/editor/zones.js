/* Apex 26 — TrackZones: zone lists follow the control polygon when the loop
   is edited. hwZones are keyed by arc fraction of the control polygon;
   bankZones, elevations, bridges and props by that of the built lap;
   heights[] follows control-point identity. Pure aside from an eval bind of TrackShape (rotate) and
   ElevPresets.sanitize when that module has loaded. LAZY_EDITOR, after
   shape.js and elev-presets.js, before the screen. */
const TrackZones = (function () {
  "use strict";
  const S = TrackShape, SUB = 8;                         // built nodes per control point

  // Two frames: hwZones are ARC fractions of the control polygon (toRaw maps
  // them to the engine's index fractions); the rest are read as arc fractions
  // of the BUILT lap, so onRoad maps each list in its own frame. bankZones are
  // { frac, angleDeg, widthM }, elevations / bridges { s, … }, hwZones
  // { s0, s1, … } — sanitize's shapes.
  function cumArc(pts) {
    const c = [0];
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; c.push(c[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    return c;
  }
  /** cumArc's twin on the road the engine builds: TrackDef.realPoints' two
   *  Laplacian passes (L = 0.25), then the Catmull-Rom. A dragged point adds far
   *  less length there than on the polygon, whose fractions left a bank up to
   *  13 m off its apex (seeds 7, 11, 23; one 24 m drag). */
  function builtRoad(pts) {
    const N = pts.length;
    let p = pts;
    for (let it = 0; it < 2; it++) p = p.map((q, i) => {
      const a = p[(i + N - 1) % N], b = p[(i + 1) % N];
      return [q[0] + 0.25 * ((a[0] + b[0]) / 2 - q[0]), q[1] + 0.25 * ((a[1] + b[1]) / 2 - q[1])];
    });
    const xz = S.catmull(p, SUB), c = cumArc(xz);
    return { xz, c, ctrl: c.filter((_, i) => i % SUB === 0) };
  }
  /** Arc of the point of built road r nearest to p, searched between nodes a and
   *  b. Unwrapped: below 0 or past the lap when the foot is over the line. */
  function footOn(r, p, a, b) {
    const M = r.xz.length, L = r.c[M];
    let best = Infinity, s = 0;
    for (let k = a; k < b; k++) {
      const i = M4.wrapMod(k, M), u = r.xz[i], v = r.xz[(i + 1) % M], ex = v[0] - u[0], ez = v[1] - u[1], l2 = ex * ex + ez * ez;
      const t = l2 > 0 ? Math.min(1, Math.max(0, ((p[0] - u[0]) * ex + (p[1] - u[1]) * ez) / l2)) : 0;
      const d = Math.hypot(u[0] + t * ex - p[0], u[1] + t * ez - p[1]);
      if (d < best) { best = d; s = r.c[i] + t * (r.c[i + 1] - r.c[i]) + Math.floor(k / M) * L; }
    }
    return s;
  }
  /** map(at) → a design with its zone lists mapped, run in both frames:
   *  make(cO, cN, anchors, foot) builds at() from the arcs of the old and new
   *  control points, the built lap's for every list, the polygon's for hwZones.
   *  anchors(pairs) turns shared control points [oldIdx, newIdx] into
   *  [old arc, new arc]. On the built road the smoothing slides a point beside
   *  an edit a few metres along, so an unmoved point anchors on the road under
   *  its old place, not on its index. foot(k, n) is where new point n meets old
   *  segment k. Null when a loop has no length. */
  function onRoad(oldPts, newPts, make, map) {
    const N = oldPts.length, M = newPts.length;
    if (!N || !M) return null;
    const pO = cumArc(oldPts), pN = cumArc(newPts), rO = builtRoad(oldPts), rN = builtRoad(newPts), bO = rO.ctrl, bN = rN.ctrl;
    if (!(pO[N] > 0 && pN[M] > 0 && bO[N] > 0 && bN[M] > 0)) return null;
    const anchors = (pairs) => {
      let last = -Infinity;
      return pairs.map(([o, n]) => {
        const a = oldPts[o % N], b = newPts[n % M], w = Math.min(2, M / 2) * SUB;
        const s = a[0] === b[0] && a[1] === b[1] ? footOn(rN, rO.xz[(o % N) * SUB], n * SUB - w, n * SUB + w) : bN[n];
        return [bO[o], last = Math.max(last, s)];
      });
    };
    const flat = (k, n) => {
      const a = oldPts[k], b = oldPts[(k + 1) % N], p = newPts[n], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
      return pO[k] + (l2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)) : 0.5) * (pO[k + 1] - pO[k]);
    };
    const next = map(make(bO, bN, anchors, (k, n) => footOn(rO, rN.xz[n * SUB], k * SUB, (k + 1) * SUB)));
    next.hwZones = map(make(pO, pN, (pairs) => pairs.map(([o, n]) => [pO[o], pN[n]]), flat)).hwZones;
    return next;
  }
  /** Move the start to control point j (START HERE, the START fix): every list
   *  gives up the arc before j. `map` as in onRoad. */
  function onStart(pts, j, map) {
    return onRoad(pts, pts, (c) => { const f = c[j] / c[pts.length]; return (v) => v - f; }, map);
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
      const hs = Array.isArray(d.heights) ? d.heights : [];
      const turned = hs.length === N ? { heights: hs.slice(r).concat(hs.slice(0, r)) } : null;
      const rot = onStart(oldPts, r, (at) => withZones(d, turned, at, false));
      if (!rot) return d;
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
    const pairs = head.concat(tail), gap = head.length - 1;
    // A single INSERT (M = N+1, the old loop intact around one new point) splits
    // segment a→b at the new point p: a zone on it keeps its place, mapped by p's
    // foot on a→b (before it → a→p, after it → p→b), never dropped.
    const h = head[gap], t0 = tail[0];
    const ins = M === N + 1 && t0[0] === h[0] + 1 && t0[1] === h[1] + 2;
    const make = (cO, cP, anchors, foot) => {
      const LO = cO[N], LP = cP[M], A = anchors(pairs), eps = 1e-9 * LO;
      if (ins) {
        const a = A[gap], b = A[gap + 1], tiny = 1e-6 * (b[0] - a[0]);
        const x = Math.min(b[0] - tiny, Math.max(a[0] + tiny, foot(h[0], h[1] + 1)));
        A.splice(gap + 1, 0, [x, Math.min(b[1], Math.max(a[1], cP[h[1] + 1]))]);
      }
      return (f, role) => {
        const x = M4.wrapMod(f, 1) * LO;
        let k = 0;
        while (k < A.length - 2 && x > A[k + 1][0]) k++;
        if (!ins && k === gap && x > A[k][0] + eps && x < A[k + 1][0] - eps) return role === "s0" ? A[k + 1][1] / LP : role === "s1" ? A[k][1] / LP : null;
        const span = A[k + 1][0] - A[k][0];
        return (A[k][1] + (span > 0 ? (x - A[k][0]) / span : 0) * (A[k + 1][1] - A[k][1])) / LP;
      };
    };
    const heights = remapHeights(d, oldPts, newPts);
    return onRoad(oldPts, newPts, make, (at) => withZones(d, { heights }, at, false)) || d;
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
    return onRoad(oldPts, newPts, through, (at) => withZones(d, null, at, false)) || d;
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

  return Object.freeze({ wrap01: (v) => M4.wrapMod(v, 1), cumArc, onRoad, onStart, withZones, remapZones, moveZones });
})();
Object.freeze(TrackZones);
