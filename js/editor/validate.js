/* Apex 26 — TrackValidate: WYSIWYG validation for the track designer. A design
   is judged on the road the ENGINE would build from it — CustomTracks.toRaw →
   TrackDef.fromRaw → Tracks.buildCenterline (the two Laplacian passes, the
   Catmull-Rom, the 4 m resample, the curvature LUT) — never on the editor's own
   approximation, so what the player sees RED is what the car would meet. Rules
   mirror the engine's floors: TrackPit's entry/exit straights, the tarmac-fold
   test from tools/track/verify-track.cjs (R ≤ hw), the 15 % grade wall (8 % amber), and the
   hairpin floor the stamps are built to. RED blocks SAVE / RACE / SHARE; AMBER
   is advice. LAZY_EDITOR; needs TrackShape at eval, the engine at call time. */
const TrackValidate = (function () {
  "use strict";
  const S = TrackShape;
  const LIMITS = Object.freeze({
    lenMin: 2500, lenMax: 7000, lenAmber: 3500,
    // The fleet oracle (tests/unit/track-validate-fleet.test.mjs) sets these:
    // shipped hairpins build down to 10 m (Monaco, Korea), so RED sits at 9 m
    // with the hairpin floor as advice; real gradients reach 15-22 % over the
    // 40 m grade window (Spa reads 22.1 %), so grade is advice above 8 % and
    // RED only for a wall.
    rMin: 9, rAmber: 15, kinkMin: 7,                      // Korea's hairpin measures 8 m on a 24 m chord; a control-point kink reads 2-5
    gradeRed: 0.15, gradeAmber: 0.08, gradeWindowM: 40,
    // The start straight against the pit model (js/track/core/pit.js). BEHIND
    // the line: RED under ENTRY_MIN (the limiter window's floor); under gridM
    // the back of the grid stands in the last corner — AMBER, not RED, because
    // the fleet has real starts there (Mexico 184 m, Monaco 192 m). AHEAD: RED
    // under EXIT_MIN + ROAD_MIN, and RED whenever TrackPit's own window leaves
    // no room for the garage row (hasBays false: ~80-100 m ahead when the
    // straight behind is short) — judged by TrackPit.build, not a constant.
    startBackRed: 150, startBackAmber: 240, gridM: 198,     // ENTRY_MIN; ENTRY_MIN + ENTRY_ROAD + MOUTH_RUN; 14 + 23·8
    startFwdRed: 70, startFwdAmber: 240,                    // EXIT_MIN + ROAD_MIN; EXIT_M + EXIT_ROAD + MERGE_RUN
    bridgeSep: 7,                                           // overheadSpan's 4.8 m clearance + deck
    foldFrac: 0.67, foldAmberFrac: 0.8,                     // node-scale radius / half-width (see the fold rule)
    // Storage caps are the registry's. ptsAmber stays here: it is advice, not a stored limit.
    ptsMin: CustomTracks.LIMITS.ptsMin, ptsMax: CustomTracks.LIMITS.ptsMax, ptsAmber: 180,
    spacing: CustomTracks.LIMITS.spacing, hwMin: CustomTracks.LIMITS.hwMin, hwMax: CustomTracks.LIMITS.hwMax,
  });
  // The clearance scan's grid cell: a 3×3 neighbourhood sees every pair closer
  // than one cell, and the AMBER threshold reaches hw_i + hw_j + 10 m.
  const CLEAR_CELL = Math.max(24, 2 * LIMITS.hwMax + 10);
  const MAX_CROSSINGS = 64, MAP_HALF = CustomTracks.LIMITS.coord;

  /** The built-def for a design under its CONTENT id (CustomTracks.sanitize's
   *  it.id) — the id seeds the elevation ripple, so the preview is the saved
   *  circuit to the millimetre. Never registered: TrackDef.fromRaw only builds
   *  the LIST-shaped copy (nothing is pushed onto Tracks.LIST — that is
   *  CustomTracks.sync's job), so a preview cannot collide with a saved twin. */
  function previewDef(design) {
    // { loose: true }: a work in progress — a loop under the registry's storage
    // floor (too small, two points on top of each other) still builds, so the
    // length / spacing rules below can say what is wrong with it.
    const it = CustomTracks.sanitize(design, { loose: true });
    if (!it) return null;
    return TrackDef.fromRaw(CustomTracks.toRaw(it));
  }
  /** The engine's centreline for a design, without the racing-line bake (79 %
   *  of the build, and nothing here reads it): `{ line: false }`. */
  function build(design) {
    const def = previewDef(design);
    if (!def) return null;
    try { return { def, tr: Tracks.buildCenterline(def, { line: false }) }; } catch (e) { return { def, tr: null, error: String(e && e.message || e) }; }
  }

  /** True when the def wants garages (TrackPit.resolve) but the pit model built
   *  over this centreline has no room for the row (TrackPit.build → hasBays).
   *  False when TrackPit is not loaded or the model throws: advice, not a gate. */
  function noBays(tr, def) {
    if (typeof TrackPit === "undefined" || !TrackPit.build || !TrackPit.resolve) return false;
    try {
      if (!TrackPit.resolve(def).hasBays) return false;
      const pit = TrackPit.build(tr, def, Tracks.curvature);
      return !!pit && !pit.hasBays;
    } catch (_) { return false; }
  }
  /** How far the road stays straight from arc s0 in direction dir (±1), up to max (TrackPit.straightRun). */
  function straightRun(tr, s0, dir, max) {
    const K = (typeof TrackPit !== "undefined" && TrackPit.PIT_K) || 0.0035, STEP = 8, L = tr.total;
    let d = 0;
    for (; d < max; d += STEP) if (Math.abs(Tracks.curvature(tr, (((s0 + dir * (d + STEP / 2)) % L) + L) % L)) > K) break;
    return d;
  }
  /** Curated-style apex fractions from the built curvature (TrackMaps.detectCorners), ≥ 3. */
  function bakeTurns(tr) {
    let turns = [];
    try { if (typeof TrackMaps !== "undefined" && TrackMaps.detectCorners) turns = TrackMaps.detectCorners(tr).map((c) => c.f).filter(Number.isFinite); } catch (_) { turns = []; }
    if (turns.length < 3) {
      const n = tr.n, peaks = [];
      for (let k = 0; k < n; k++) { const v = Math.abs(tr.curv[k]); if (v >= Math.abs(tr.curv[(k - 1 + n) % n]) && v > Math.abs(tr.curv[(k + 1) % n]) && v > 0.002) peaks.push({ k, v }); }
      peaks.sort((a, b) => b.v - a.v);
      turns = peaks.slice(0, 3).map((p) => p.k / n);
    }
    return turns.map((f) => ((f % 1) + 1) % 1).sort((a, b) => a - b);
  }
  /** The point-mass speed (m/s) at every node: corner speed √(32/|k|) capped
   *  at 92 m/s, then 11 m/s² accel forward and 38 m/s² brake backward, twice
   *  round the loop. estLap integrates it; TrackInsight reads it (SPEED, passing). */
  function speedProfile(tr) {
    const n = tr.n, ds = tr.total / n, v = new Float64Array(n);
    for (let k = 0; k < n; k++) { const c = Math.abs(tr.curv[k]); v[k] = c > 1e-6 ? Math.min(92, Math.sqrt(32 / c)) : 92; }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 2 * n; i++) { const k = i % n, j = (k + 1) % n; v[j] = Math.min(v[j], Math.sqrt(v[k] * v[k] + 2 * 11 * ds)); }
      for (let i = 2 * n; i > 0; i--) { const k = i % n, j = (k - 1 + n) % n; v[j] = Math.min(v[j], Math.sqrt(v[k] * v[k] + 2 * 38 * ds)); }
    }
    return v;
  }
  const lapOf = (tr, v) => { const n = tr.n, ds = tr.total / n; let t = 0; for (let k = 0; k < n; k++) t += ds / Math.max(8, v[k]); return t; };
  /** Point-mass lap estimate (s) over speedProfile. */
  function estLap(tr) { return lapOf(tr, speedProfile(tr)); }

  /** The verdict: { ok, red, amber, issues, stats, def, tr, turns, v } — v: judge's speedProfile(tr), null unbuilt. */
  function check(design) {
    if (!design || typeof design !== "object") design = {};
    const issues = [];
    const add = (code, level, msg, extra) => issues.push(Object.assign({ code, level, msg }, extra || {}));
    const pts = design && Array.isArray(design.pts) ? design.pts : [];
    if (pts.length < LIMITS.ptsMin) add("points", "red", "Needs at least " + LIMITS.ptsMin + " points — keep drawing");
    // A malformed point (null, short, non-numeric) can be neither measured nor
    // built: refuse it here rather than throw in the spacing loop below.
    const bad = pts.findIndex((p) => !Array.isArray(p) || p.length < 2 || !Number.isFinite(+p[0]) || !Number.isFinite(+p[1]));
    if (bad >= 0) {
      add("points", "red", "Point " + (bad + 1) + " is malformed — redraw it", { ctrl: bad });
      return { ok: false, red: issues.filter((i) => i.level === "red").length, amber: 0, issues, stats: emptyStats(), def: null, tr: null, turns: [], v: null };
    }
    // A loop thousands of km long (a share code can spread 200 legal points over the
    // whole map) would build ~500 k nodes and scan them for crossings: judge the
    // control polygon first and say so without building. Past 2× the lap cap the
    // built lap is red on length whatever the smoothing does.
    const onMap = (p) => Array.isArray(p) && Math.abs(+p[0]) <= MAP_HALF && Math.abs(+p[1]) <= MAP_HALF;   // off the map is the `bounds` refusal below, which builds nothing
    const poly = pts.length >= LIMITS.ptsMin && pts.every(onMap) ? S.polyLen(pts.map((p) => [+p[0], +p[1]]), true) : 0;
    if (poly > 2 * LIMITS.lenMax) {
      add("length", "red", "Lap is " + (poly / 1000).toFixed(1) + " km — at most 7 km", { fix: "length" });
      const stats = Object.assign(emptyStats(), { lengthM: Math.round(poly) });
      return { ok: false, red: issues.length, amber: 0, issues, stats, def: null, tr: null, turns: [], v: null };
    }
    if (pts.length > LIMITS.ptsMax) add("points", "red", "Too many points (" + pts.length + "/" + LIMITS.ptsMax + ") — delete some", { fix: "points" });
    else if (pts.length > LIMITS.ptsAmber) add("points", "amber", pts.length + " points — near the " + LIMITS.ptsMax + " cap", { fix: "points" });
    for (let i = 0; i < pts.length && pts.length >= 2; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < LIMITS.spacing) { add("spacing", "red", "Two points closer than " + LIMITS.spacing + " m at point " + (i + 1), { ctrl: i, fix: "spacing" }); break; }
    }
    const hw = +design.baseHW;
    if (!(hw >= LIMITS.hwMin && hw <= LIMITS.hwMax)) add("width", "red", "Track half-width must be " + LIMITS.hwMin + "–" + LIMITS.hwMax + " m");
    const built = pts.length >= LIMITS.ptsMin ? build(design) : null;
    // The registry refused it even as a work in progress (a point off the
    // ±10 km map, a malformed point): nothing can be built, saved or raced —
    // never "All checks pass".
    // (More than ptsMax points is refused too, but "Too many points" above already says so.)
    if (pts.length >= LIMITS.ptsMin && pts.length <= LIMITS.ptsMax && !built) add("bounds", "red", "This loop cannot be built — keep every point inside the ±10 km map", { fix: "bounds" });
    if (built && built.error) add("build", "red", "The engine could not build this loop: " + built.error);
    const tr = built && built.tr;
    const j = tr ? judge(tr, design, built.def) : { issues: [], stats: emptyStats(), turns: [], v: null };
    issues.push(...j.issues);
    const red = issues.filter((i) => i.level === "red").length, amber = issues.filter((i) => i.level === "amber").length;
    return { ok: red === 0 && !!tr, red, amber, issues, stats: j.stats, def: built && built.def, tr, turns: j.turns, v: j.v };
  }
  const emptyStats = () => ({ lengthM: 0, turns: 0, minR: Infinity, estLapS: 0, startBackM: 0, startFwdM: 0, pitEntryM: 0, pitExitM: 0, elevM: 0, gradeMax: 0, crossings: 0, passZones: 0 });

  /** The road rules over a BUILT centreline (any track, a shipped circuit too —
   *  tests/unit/track-validate-fleet.test.mjs judges all 52 as the oracle).
   *  `design.bridges` is the only authored input read; `def` (default: the
   *  design itself, as for a shipped def) gives TrackPit its pit choices. */
  function judge(tr, design, def) {
    design = design || {};
    def = def || design;
    const issues = [];
    const add = (code, level, msg, extra) => issues.push(Object.assign({ code, level, msg }, extra || {}));
    const stats = emptyStats();
    let turns = [], v = null;
    {
      const n = tr.n, ds = tr.total / n, px = tr.px, pz = tr.pz, py = tr.py, curv = tr.curv, hwA = tr.hw;
      stats.lengthM = Math.round(tr.total);
      if (tr.total < LIMITS.lenMin) add("length", "red", "Lap is " + (tr.total / 1000).toFixed(2) + " km — at least 2.5 km", { fix: "length" });
      else if (tr.total > LIMITS.lenMax) add("length", "red", "Lap is " + (tr.total / 1000).toFixed(2) + " km — at most 7 km", { fix: "length" });
      else if (tr.total < LIMITS.lenAmber) add("length", "amber", "Lap is " + (tr.total / 1000).toFixed(2) + " km — F1 circuits run 3.5 km or more", { fix: "length" });
      // Radius from the engine's own LUT, plus a 12 m-chord Menger pass for kinks between nodes.
      // A tarmac fold (verify-track's roadGeoChecks) is a racing-surface rail
      // running backwards at a NODE-scale kink the ±12 m curvature window
      // averages away. Measured on the fleet (tests/unit/track-validate-fleet):
      // the 8 m-chord Menger radius over half-width is ≤ 0.64 on the four
      // circuits verify-track knows fold and ≥ 0.70 on every other (bahrain
      // read 0.57 until its start line moved 2026-10-04 and re-phased its
      // dense samples to 0.640; mexico 0.702 is the closest non-fold).
      // START FROM traces that fold (Spa's Bus Stop after a 3D resample) are
      // an insight/path problem, not a reason to sit this gate between the
      // known folds and mexico.
      let kMax = 0, kAt = 0, fold = null, foldAmber = null;
      const P = (i) => [px[(i + n) % n], pz[(i + n) % n]];
      for (let k = 0; k < n; k++) {
        const c = Math.abs(curv[k]);
        if (c > kMax) { kMax = c; kAt = k; }
        const R1 = S.menger(P(k - 1), P(k), P(k + 1));
        if (R1 <= hwA[k] * LIMITS.foldFrac) { if (!fold || R1 / hwA[k] < fold.R / fold.hw) fold = { k, R: R1, hw: hwA[k] }; }
        else if (R1 < hwA[k] * LIMITS.foldAmberFrac && !foldAmber) foldAmber = { k, R: R1 };
      }
      stats.minR = kMax > 1e-6 ? Math.round(1 / kMax) : Infinity;
      if (stats.minR < LIMITS.rMin) add("radius", "red", "Corner too tight: " + stats.minR + " m radius (minimum " + LIMITS.rMin + " m)", { s: kAt * ds, k: kAt, fix: "radius" });
      else if (stats.minR < LIMITS.rAmber) add("radius", "amber", "Very tight corner: " + stats.minR + " m radius (hairpins are " + LIMITS.rAmber + " m+)", { s: kAt * ds, k: kAt, fix: "radius" });
      // A kink between nodes the ±12 m curvature window averages away: Menger over a 24 m chord.
      let kinkR = Infinity, kinkAt = 0;
      for (let k = 0; k < n; k++) { const R = S.menger([px[(k - 3 + n) % n], pz[(k - 3 + n) % n]], [px[k], pz[k]], [px[(k + 3) % n], pz[(k + 3) % n]]); if (R < kinkR) { kinkR = R; kinkAt = k; } }
      if (kinkR < LIMITS.kinkMin && stats.minR >= LIMITS.rMin) add("kink", "red", "Kink in the road (" + Math.round(kinkR) + " m) — smooth the points here", { s: kinkAt * ds, k: kinkAt, fix: "kink" });
      if (fold) add("fold", "red", "Corner tighter than the road is wide — the tarmac folds here", { s: fold.k * ds, k: fold.k, fix: "fold" });
      else if (foldAmber) add("fold", "amber", "Corner nearly as tight as the road is wide", { s: foldAmber.k * ds, k: foldAmber.k, fix: "fold" });
      // Crossings: covered by a bridge (built height difference) or at grade.
      const bridges = Array.isArray(design.bridges) ? design.bridges : [];
      // Capped: a tangle of a thousand crossings is one message, not a thousand rows.
      const xs = S.crossings(px, pz, n, 3).slice(0, MAX_CROSSINGS);
      for (const c of xs) {
        stats.crossings++;
        const sep = Math.abs(py[c.i] - py[c.j]);
        if (sep >= LIMITS.bridgeSep) add("bridge", "info", "Crossing bridged (" + sep.toFixed(1) + " m clearance)", { s: c.i * ds, s2: c.j * ds, x: c.x, z: c.z });
        else add("crossing", "red", "The road crosses itself at grade — add a bridge", { s: c.i * ds, s2: c.j * ds, x: c.x, z: c.z, fix: "bridge" });
      }
      // Both roads of a bridge must not rise together. Authored bridge fracs are
      // pre-rotation racing space — the same `_sceneryShift` buildCenterline uses
      // when it raises the deck (tracks.js), or the window lands elsewhere.
      const dress = (def && def._sceneryShift) || 0;
      for (const b of bridges) for (const c of xs) {
        const sb = (((b.s + dress) % 1) + 1) % 1 * tr.total;
        const near = (s) => { let d = Math.abs(s - sb); d = Math.min(d, tr.total - d); return d < b.halfM; };
        if (near(c.i * ds) && near(c.j * ds)) { add("bridge", "red", "Both roads rise under this bridge — shorten it or move it", { s: sb }); break; }
      }
      // Clearance between non-adjacent spans at the same level.
      const Dnodes = Math.ceil(3 * (2 * tr.hw[0] + 10) / ds);
      // A custom design's pit complex reaches workOut past the road edge
      // (openBoundary stops the car 0.9 m short of that line). Two ribbons
      // whose centrelines clear the cars can still have the pit lane cross
      // the other road. Shipped defs have no design.pts, so the fleet oracle
      // does not take this gate.
      let pitReach = 0, pitSide = 1, pitIn = null;
      if (Array.isArray(design.pts) && typeof TrackPit !== "undefined" && TrackPit.resolve) {
        try {
          const pr = TrackPit.resolve(def), off = pr.off;
          pitReach = Math.max(0, ((off && off.workOut) || 0) - 0.9);
          pitSide = pr.side === -1 ? -1 : 1;
          // The complex stands only across the limiter window round s = 0 plus
          // its entry / exit roads: a close pair elsewhere has no pit between.
          const pw = TrackPit.window(tr, Tracks.curvature);
          const back = pw.entryM + (TrackPit.ENTRY_ROAD || 0), fwd = pw.exitM + (TrackPit.EXIT_ROAD || 0);
          pitIn = (k) => { const s = k * ds; return s <= fwd || s >= tr.total - back; };
        } catch (_) { pitReach = 0; }
      }
      // The cell must out-reach the widest threshold below (both half-widths + 10 m).
      const cell = Math.max(CLEAR_CELL, 2 * LIMITS.hwMax + 12);
      // Report the MOST SEVERE pair, not the first by centreline distance: each
      // rule's threshold rides the pair's half-widths, so the scan ranks by the
      // edge-to-edge gap and a closer narrow amber pair cannot mask a farther
      // wide red one. Within a level the smallest gap wins.
      let worst = null;
      const consider = (w, rank) => { if (rank > (worst ? worst.rank : 0) || (worst && rank === worst.rank && w.gap < worst.w.gap)) worst = { w, rank }; };
      for (const w of S.clearance(px, pz, py, n, Dnodes, LIMITS.bridgeSep, cell, 6, hwA)) consider(w, w.gap < 2 ? 3 : w.gap < 10 ? 1 : 0);
      // The pit opening, scanned on its own: a node inside the pit window, the
      // other road within the opening's reach on the PIT side of it (tr.rx/rz
      // is the +right normal; absent → either side), not bridged over it.
      // An overlap (rank 3) already outranks it; else the reach bound
      // (dist < need + pitReach ≤ 2·max hw + pitReach) hashes the other road
      // into cells of that size, so each window node visits its 3×3 block, not
      // the lap. Candidates run in ascending b, the order a full scan would.
      if (pitReach > 2 && pitIn && !(worst && worst.rank === 3)) {
        let hwTop = 0;
        for (let k = 0; k < n; k++) if (hwA[k] > hwTop) hwTop = hwA[k];
        const pc = 2 * hwTop + pitReach + 1, pg = new Map(), cand = [];
        const pk = (cx, cz) => cx * 65536 + cz;
        for (let k = 0; k < n; k++) { const key = pk(Math.floor(px[k] / pc), Math.floor(pz[k] / pc)); const l = pg.get(key); if (l) l.push(k); else pg.set(key, [k]); }
        for (let a = 0; a < n; a++) {
          if (!pitIn(a)) continue;
          const cx = Math.floor(px[a] / pc), cz = Math.floor(pz[a] / pc);
          cand.length = 0;
          for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) { const l = pg.get(pk(cx + ox, cz + oz)); if (l) for (let q = 0; q < l.length; q++) cand.push(l[q]); }
          cand.sort((u, v) => u - v);
          for (let q = 0; q < cand.length; q++) {
            const b = cand[q], dg = Math.abs(a - b);
            if (Math.min(dg, n - dg) <= Dnodes || Math.abs(py[a] - py[b]) >= LIMITS.bridgeSep) continue;
            const dist = Math.hypot(px[a] - px[b], pz[a] - pz[b]), need = hwA[a] + hwA[b];
            if (dist < need + 2 || dist >= need + pitReach) continue;
            if (tr.rx && tr.rz && ((px[b] - px[a]) * tr.rx[a] + (pz[b] - pz[a]) * tr.rz[a]) * pitSide <= 0) continue;
            consider({ i: a, j: b, dist, gap: dist - need }, 2);
          }
        }
      }
      if (worst) {
        const w = worst.w, at = { s: w.i * ds, s2: w.j * ds, fix: "clearance" };
        if (worst.rank === 3) add("clearance", "red", "Two parts of the track overlap (" + Math.round(w.dist) + " m apart)", at);
        else if (worst.rank === 2) add("clearance", "red", "The pit opening crosses the other part of the track", at);
        else add("clearance", "amber", "Two parts of the track run very close (" + Math.round(w.dist) + " m)", at);
      }
      // Grade over a gradeWindowM (40 m) window; elevation range for the stats.
      let lo = Infinity, hi = -Infinity, gMax = 0, gAt = 0;
      const W = Math.max(1, Math.round(LIMITS.gradeWindowM / ds));
      for (let k = 0; k < n; k++) { if (py[k] < lo) lo = py[k]; if (py[k] > hi) hi = py[k]; const g = Math.abs(py[(k + W) % n] - py[k]) / (W * ds); if (g > gMax) { gMax = g; gAt = k; } }
      stats.elevM = Math.round(hi - lo); stats.gradeMax = +(gMax * 100).toFixed(1);
      if (gMax > LIMITS.gradeRed) add("grade", "red", "Slope of " + stats.gradeMax + " % — that is a wall, not a hill", { s: gAt * ds, k: gAt });
      else if (gMax > LIMITS.gradeAmber) add("grade", "amber", "Steep: " + stats.gradeMax + " % slope (F1 circuits top out near 10 %)", { s: gAt * ds, k: gAt });
      // The start straight: grid behind the line, pit entry road before it, exit road after.
      stats.startBackM = straightRun(tr, 0, -1, 600); stats.startFwdM = straightRun(tr, 0, +1, 600);
      if (stats.startBackM < LIMITS.startBackRed) add("start", "red", "Only " + stats.startBackM + " m of straight before the start line — the grid and pit entry need " + LIMITS.startBackAmber + " m", { s: 0, fix: "start" });
      else if (stats.startBackM < LIMITS.gridM) add("start", "amber", stats.startBackM + " m of straight before the line — the back of the grid needs " + LIMITS.gridM + " m, the pit entry " + LIMITS.startBackAmber + " m", { s: 0, fix: "start" });
      else if (stats.startBackM < LIMITS.startBackAmber) add("start", "amber", stats.startBackM + " m of straight before the line — " + LIMITS.startBackAmber + " m fits the whole grid and pit entry", { s: 0, fix: "start" });
      if (stats.startFwdM < LIMITS.startFwdRed) add("start", "red", "Only " + stats.startFwdM + " m of straight after the start line — the pit exit needs " + LIMITS.startFwdRed + " m", { s: 0, fix: "start" });
      else if (noBays(tr, def)) add("start", "red", "The pit lane has no room for its garages — move the start line earlier on the straight (only " + stats.startFwdM + " m after it)", { s: 0, fix: "start" });
      else if (stats.startFwdM < LIMITS.startFwdAmber) add("start", "amber", stats.startFwdM + " m of straight after the line — " + LIMITS.startFwdAmber + " m lets the pit exit merge cleanly", { s: 0, fix: "start" });
      try { if (typeof TrackPit !== "undefined" && TrackPit.window) { const w = TrackPit.window(tr, Tracks.curvature); stats.pitEntryM = Math.round(w.entryM); stats.pitExitM = Math.round(w.exitM); } } catch (_) { /* informational */ }
      turns = bakeTurns(tr);
      stats.turns = turns.length;
      v = speedProfile(tr);
      stats.estLapS = +lapOf(tr, v).toFixed(1);
      // The FIA Grade 1 layout advice (js/editor/insight.js): AMBER only, never a gate.
      if (typeof TrackInsight !== "undefined") {
        try {
          stats.passZones = TrackInsight.passingZones(tr, v).length;
          issues.push(...TrackInsight.fia(tr, design, stats, { v, turns }));
        } catch (e) { if (typeof Log !== "undefined") Log.warn("track", "insight checks failed: " + (e && e.message || e)); }
      }
    }
    return { issues, stats, turns, v };
  }

  return { LIMITS, previewDef, build, check, judge, straightRun, noBays, bakeTurns, estLap, speedProfile };
})();
Object.freeze(TrackValidate);
