/* Apex 26 — SceneryStands: bleacher, scaffold, terrace and tiered-bowl spans plus their shared crowd band;
   createCrowd: crowdBank, grandstand(Ex), spectatorHill. SceneryStructures.create passes its along() walker;
   SceneryNature.create calls createCrowd with its anchor(); bandSeq/hillSeq/standSeq stay local to one build. */
const SceneryStands = (function () {
  "use strict";

  // crowdPick(): the ONE crowd colour pick (#9286 m1). Day: the palette entry
  // the hash `t` lands on. Night: a phone flash over `flashAt`, else a dark body
  // (`dark` over `darkAt`, else `deep`). Each emitter keeps its own night
  // palette (D3 a): a seated bank, a standing hill and a band read differently.
  const NIGHT_SEATED = { flashAt: 0.955, flash: [2.6, 2.4, 2.0], darkAt: 0.55,
                         dark: [0.09, 0.10, 0.13], deep: [0.16, 0.16, 0.21] };
  const NIGHT_STANDING = { flashAt: 0.95, flash: [2.4, 2.2, 1.9], darkAt: -Infinity,
                           dark: [0.12, 0.13, 0.17], deep: [0.12, 0.13, 0.17] };
  const NIGHT_BAND = { flashAt: 0.945, flash: [2.5, 2.3, 1.9], darkAt: 0.55,
                       dark: [0.10, 0.11, 0.14], deep: [0.15, 0.16, 0.20] };
  function crowdPick(t, night, cols, pal) {
    if (!night) return cols[Math.floor(t * cols.length) % cols.length];
    return (t > pal.flashAt ? pal.flash : t > pal.darkAt ? pal.dark : pal.deep).slice();
  }

  /** @param {SceneryCtx} ctx */
  function create(ctx, along) {
    const { out, track, n, ds, hw, NIGHT, MAT,
            addBox, addCyl, addPrism,
            terrainYAt, hash, cross, vadd,
            anchor, rejBox } = ctx;
    const { CROWD_DAY } = TrackSceneryData;
    // crowdBand(): the ONE crowd primitive these stands share. A crowd is a
    // continuous banded run plus SPARSE SPECKLE standing proud of it — never one
    // box per spectator. At the ~1 m seat pitch the hand-rolled versions used,
    // a single bleacher emitted ~30 bodies per row per bay; that is how Vegas
    // reached 1.8 M prop verts. At night the individual bodies are invisible
    // anyway — what the eye picks up is the scatter of phone screens on top of
    // an unbroken dark mass, which is exactly what the speckle is for.
    // `len` is the ALONG-TRACK segment this band covers (see along()'s contract).
    // `side` is the stand's side, so the speckle can always be nudged TOWARD the
    // track (which is -side along r) rather than into the seating behind it.
    const CROWD_FALLBACK = [[0.86, 0.30, 0.24], [0.92, 0.90, 0.86],
                            [0.24, 0.36, 0.62], [0.72, 0.63, 0.30]];
    // Per-call MIN_SEP slot (as nature.js's hillSeq): a band crossing another
    // stand — fuji's terrace bays run through grandstandEx shells and rakes —
    // landed 7-13 mm off their faces, a fight from ~190 m. Each band moves
    // OUTWARD and ALONG by TrackGeom.SEP_SLOTS on two permutations, so
    // consecutive bands differ by >= MIN_SEP on both axes and neither side
    // faces nor end caps sit near the authored grid. <= 16.5 cm stays on its
    // own tread (the next row's riser is further back than that).
    // #2204 — tier rows on a bend. Size each row to the Euclidean chord to its
    // neighbours at that lateral (shorten inside, lengthen outside) WITHOUT
    // clamping to `spacing` (that left saw-tooth gaps outside). Cap the
    // lengthening at spacing·(1+|κ|·|x|) so a hairpin fold's back-row chord
    // cannot stretch a box across the apex. Aim along the neighbour chord on
    // moderate bends so the ends meet; past the centre of curvature drop the row.
    // #7345 row 4: a bay's rows share one anchor, so κ (anchor centres only)
    // is measured once, and a repeated lateral reuses its neighbour chord.
    const tierBay = new WeakMap();
    const curveTier = (a, kn, latFromAnchor, halfW, factor, spacing, side, gap, k) => {
      const prof = track && track._tierProfile;
      if (prof) prof.invocations++;
      let bay = tierBay.get(a);
      if (!bay || bay.kn !== kn) {
        bay = { kn, kappa: undefined, chords: new Map() };
        tierBay.set(a, bay);
      }
      const xAnchor = side * (hw[k] + gap);
      const lat = xAnchor + latFromAnchor;
      const at = (anc, L) => vadd(anc.c, anc.r, L);
      const p = at(a, latFromAnchor);
      const chordKey = latFromAnchor + "\0" + halfW;
      let chord = bay.chords.get(chordKey);
      if (chord) {
        if (prof) prof.chordCacheHits++;
      } else {
        if (prof) prof.chordBuilds++;
        let cMin = Infinity, swing = 0;
        const nbr = [];
        for (const q of kn) {
          const pq = at(q, latFromAnchor);
          const d = Math.hypot(pq[0] - p[0], pq[1] - p[1], pq[2] - p[2]);
          if (d > 1e-6) { cMin = Math.min(cMin, d); nbr.push(pq); }
          for (const s of [-1, 1]) {
            const p2 = at(a, latFromAnchor + s * halfW);
            const q2 = at(q, latFromAnchor + s * halfW);
            const d2 = Math.hypot(q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]);
            if (d2 > 1e-6) cMin = Math.min(cMin, d2);
          }
          const dx = q.c[0] - a.c[0], dy = q.c[1] - a.c[1], dz = q.c[2] - a.c[2];
          const dl = Math.hypot(dx, dy, dz) || 1;
          const cos = Math.abs((dx * a.t[0] + dy * a.t[1] + dz * a.t[2]) / dl);
          swing = Math.max(swing, Math.sqrt(Math.max(0, 1 - cos * cos)) / Math.max(0.2, cos));
        }
        chord = { cMin, swing, nbr };
        bay.chords.set(chordKey, chord);
      }
      const cMin = chord.cMin, swing = chord.swing, nbr = chord.nbr;
      if (!(cMin < Infinity)) return { seg: 0, off: null, b: [a.r, a.u, a.t] };
      let κ = bay.kappa;
      if (κ === undefined) {
        if (prof) prof.kappaBuilds++;
        κ = 0;
        if (kn.length >= 2) {
          const prev = kn[1], next = kn[0];
          const e1x = a.c[0] - prev.c[0], e1z = a.c[2] - prev.c[2];
          const e2x = next.c[0] - a.c[0], e2z = next.c[2] - a.c[2];
          const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1;
          κ = Math.atan2(e1x * e2z - e1z * e2x, e1x * e2x + e1z * e2z) / ((l1 + l2) / 2);
        }
        bay.kappa = κ;
      }
      // Hairpin / fold ceiling: never longer than the curvature-scaled arc.
      // This κ is the x-z cross product, NEGATIVE on a left turn (the opposite of
      // the track's +k = LEFT), and lat is +right, so the outside of a bend is
      // κ·lat < 0 (#4967, measured: every row whose neighbour chord exceeds
      // `spacing` has κ·lat < 0). `1 + κ·lat` shortened outside rows instead,
      // more for every tier further back. κ is measured on the ANCHOR curve
      // (offset xAnchor), whose arc is already longer; back it out to the
      // centreline's before scaling `spacing` (a centreline step) to `lat`.
      const κ0 = κ / Math.max(0.05, 1 + κ * xAnchor);
      const arc = 1 - κ0 * lat;
      // The 1.85 ceiling is the FOLD guard: a row aimed along its own tangent
      // (the sharp-bend branch below) or on the INSIDE must not stretch across
      // an apex. A row on the OUTSIDE of a moderate bend is aimed along the
      // neighbour chord, and that chord is already the exact length that meets
      // its neighbours: no cap there. Capping it (at 1.85x, then at the local
      // arc ratio) opened 4-12 m gaps behind Jerez's 10-row terraces, where the
      // anchors 26-54 m back are irregular (consecutive chords 13.5, 22.7, 25.8,
      // 13.9 m) and the local κ under-reads them (W30 / #2204, 2026-11-10).
      // FOLDED: past the centre of curvature the row's neighbour chord runs
      // BACKWARDS against the station's tangent (or nearly across it) — that,
      // not the local κ, is the fold the cap exists for. An unfolded chord-aimed
      // row on the INSIDE was capped to spacing x arc too: 1.5 m boxes on 8 m
      // stations at Jerez's 0.89 terrace, where the anchor kinks over-read κ.
      let folded = true;
      if (nbr.length >= 2) {
        const fx = nbr[0][0] - nbr[1][0], fy = nbr[0][1] - nbr[1][1], fz = nbr[0][2] - nbr[1][2];
        // The chord's SIGN against a.t is not a fold by itself (the aim below
        // flips a reversed chord: a stand authored s1 < s0, a tier anchor), so
        // on the OUTSIDE (arc > 1, which cannot be past the centre) only a
        // chord across the tangent counts; inside, a reversed one does too.
        const dt = (fx * a.t[0] + fy * a.t[1] + fz * a.t[2]), fl = Math.hypot(fx, fy, fz) || 1;
        folded = (arc > 1 ? Math.abs(dt) : dt) < 0.5 * fl;
      }
      const chordAimed = nbr.length >= 2 && Math.abs(κ * spacing) < 0.55;
      const curveCap = chordAimed && !folded && arc >= 0.9 ? Infinity : spacing * Math.max(0.15, Math.min(1.85, arc));
      // MIDPOINT TO MIDPOINT (chord-aimed rows). A row's box should run from
      // the midpoint of its chord to the previous station to the midpoint of
      // its chord to the next one: those midpoints are where its neighbours'
      // boxes end too, so the joints close. The box axis is already their
      // difference (next - prev, the chord aim below); its length is
      // |p_next - p_prev| / 2 and its centre (2p + p_prev + p_next) / 4 — off
      // the station by `off` (a sub-10 cm sideways part is dropped, below). A box
      // CENTRED on the station and sized to its SHORTER chord (the old rule)
      // left half the difference open on the long side wherever the chords
      // differ: 239 of 1508 Jerez row pairs over the 0.5 m contract, max
      // 12.3 m, where consecutive back-row chords run 13.5, 22.7, 25.8, 13.9 m
      // (W30 / #2204, 2026-11-10). Spanning (cN + cP) / 2 along t instead
      // overshoots both midpoints on a kink (buenos_aires: rows 1.6 m into the
      // next station's, clip-audit severe).
      // The ends are measured at the row's centre and both edges: on a bend the
      // edge with the longer span would open by the wedge (row depth x turn).
      // Sized to it, the short edge overlaps instead, inside the mass; that
      // overlap is held to JOINT_OVERLAP so a ~30 deg step cannot drive a row
      // >= 1 m into its neighbour (clip-audit severe). No swing shortening: that
      // is for a row aimed along its own tangent, whose corners swing into the
      // neighbour. A tangent-aimed row (sharp bend, or a lone neighbour at the
      // first / last station) keeps the old symmetric rule.
      const JOINT_OVERLAP = 0.8;
      let c, off = null, swingCut = halfW * swing;
      if (chordAimed && !folded && arc >= 0.9) {
        const prev = kn[1], next = kn[0];
        let lMin = Infinity, lMax = 0;
        for (const e of [0, -halfW, halfW]) {
          const pp = at(prev, latFromAnchor + e), pn = at(next, latFromAnchor + e);
          const le = Math.hypot(pn[0] - pp[0], pn[1] - pp[1], pn[2] - pp[2]) / 2;
          lMin = Math.min(lMin, le); lMax = Math.max(lMax, le);
        }
        c = Math.min(lMax, lMin + JOINT_OVERLAP, curveCap);
        const pp = at(prev, latFromAnchor), pn = at(next, latFromAnchor);
        const raw = [(pp[0] + pn[0] - 2 * p[0]) / 4, (pp[1] + pn[1] - 2 * p[1]) / 4, (pp[2] + pn[2] - 2 * p[2]) / 4];
        // A SMALL sideways (sagitta) part is dropped: under SAGITTA_SNAP it
        // closes next to nothing, but it is exactly the move that lands a row
        // face inside the 2 cm coplanar band of dressing a circuit laid flush
        // against the authored row line (mexico's seal-terrace riser lips stand
        // 24 mm proud of the row fronts; an 8-20 mm sagitta made 5 coplanar
        // spots, coplanar-faces 0 -> 5; the row's own rotation moves its face
        // too, so 6 cm still left one spot and 10 cm is the measured clear).
        // A larger one is kept: the deep bowl tiers and sharp terrace steps
        // need it to meet.
        const SAGITTA_SNAP = 0.10;
        const cx = pn[0] - pp[0], cy = pn[1] - pp[1], cz = pn[2] - pp[2], cl = Math.hypot(cx, cy, cz) || 1;
        const along = (raw[0] * cx + raw[1] * cy + raw[2] * cz) / cl;
        const slide = [cx / cl * along, cy / cl * along, cz / cl * along];
        const side3 = [raw[0] - slide[0], raw[1] - slide[1], raw[2] - slide[2]];
        off = Math.hypot(side3[0], side3[1], side3[2]) < SAGITTA_SNAP ? slide : raw;
        swingCut = 0;
      } else {
        c = Math.min(cMin, curveCap);
      }
      if (!(c > 1.0)) return { seg: 0, off: null, b: [a.r, a.u, a.t] };
      // The (1 − factor) pad is capped at 4 cm: a full 2 % of a ~4 m chord left
      // 7 cm between bays, and a legless bay's rows then hang free (ground-audit).
      const l = (c - swingCut) - (1 - factor) * Math.min(c, 2);
      let t = a.t;
      if (nbr.length >= 2 && Math.abs(κ * spacing) < 0.55) {
        let tx = nbr[0][0] - nbr[1][0], ty = nbr[0][1] - nbr[1][1], tz = nbr[0][2] - nbr[1][2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        t = [tx / tl, ty / tl, tz / tl];
        if (t[0] * a.t[0] + t[1] * a.t[1] + t[2] * a.t[2] < 0) t = [-t[0], -t[1], -t[2]];
      }
      let rx = a.r[0], ry = a.r[1], rz = a.r[2];
      const rt = rx * t[0] + ry * t[1] + rz * t[2];
      rx -= t[0] * rt; ry -= t[1] * rt; rz -= t[2] * rt;
      let rl = Math.hypot(rx, ry, rz);
      if (rl < 1e-6) { rx = a.r[0]; ry = a.r[1]; rz = a.r[2]; rl = 1; }
      const r = [rx / rl, ry / rl, rz / rl];
      const uu = cross(t, r);
      const ul = Math.hypot(uu[0], uu[1], uu[2]) || 1;
      let u = [uu[0] / ul, uu[1] / ul, uu[2] / ul];
      if (u[0] * a.u[0] + u[1] * a.u[1] + u[2] * a.u[2] < 0) {
        u = [-u[0], -u[1], -u[2]];
        return { seg: l < 1.0 ? 0 : l, off, b: [[-r[0], -r[1], -r[2]], u, t] };
      }
      return { seg: l < 1.0 ? 0 : l, off, b: [r, u, t] };
    };
    // A curveTier box's centre: the station point moved by its midpoint offset.
    const tierAt = (pt, ct) => (ct && ct.off ? vadd(pt, ct.off, 1) : pt);
    let bandSeq = 0;
    const crowdBand = (c, b, side, thick, h, len, pal, dens, seed) => {
      if (len <= 0.5) return;
      const slot = bandSeq++ % 4, SL = TrackGeom.SEP_SLOTS;
      c = vadd(vadd(c, b[0], side * SL[slot]), b[2], SL[(slot * 3 + 1) % 4]);
      const cols = (pal && pal.length) ? pal : (CROWD_DAY && CROWD_DAY.length ? CROWD_DAY : CROWD_FALLBACK);
      const pick = (t) => crowdPick(t, NIGHT, cols, NIGHT_BAND);
      const prevMat = out._mat;
      out._mat = MAT.FABRIC;
      const bt = hash(seed * 1.7);
      // Night mass is always the dark fabric slab; phone-screen speckle is separate below (#2204).
      const bandCol = NIGHT ? (bt > 0.55 ? NIGHT_BAND.dark : NIGHT_BAND.deep).slice()
        : pick(bt);
      addBox(out, c, [thick, h, len], bandCol, b);
      // One speckle head per ~6 m, capped — the same budget monza's tieredBowl
      // arrived at by hand. Each stands proud of the band (taller, nudged
      // trackward) so it is never coplanar with it: buried inside it would cost
      // vertices and show nothing.
      const cnt = Math.min(16, Math.floor(len / 6));
      for (let i = 0; i < cnt; i++) {
        const hp = hash(seed + i * 13.7);
        if (hp > dens) continue;
        const headH = NIGHT ? 0.16 : 0.30;
        const skin = [[0.83, 0.62, 0.44], [0.57, 0.35, 0.22], [0.94, 0.77, 0.60]][i % 3];
        const off = cnt > 1 ? (i / (cnt - 1) - 0.5) * (len - 2) : 0;
        addBox(out, vadd(vadd(vadd(c, b[2], off), b[1], h / 2 + headH / 2),
                         b[0], -side * thick * 0.25),
               [Math.min(thick * 0.5, 0.28), headH, NIGHT ? 0.18 : 0.28], NIGHT ? pick(hash(seed * 3.1 + i)) : skin, b);
      }
      out._mat = prevMat;
    };
    // Was the one DIVERGENT copy in the tree — `Math.max(lo, Math.min(hi, v))`
    // against everyone else's comparison ladder. VERDICT: not a bug. The two
    // forms differ only ABOVE an inverted range (lo > hi: the Math form pins to
    // lo, the ladder to hi), on -0, and on a non-number argument (Math coerces,
    // `<`/`>` do not). All eight call sites below pass literal lo < hi and a
    // finite number — every `rows`/`tiers`/`density` in js/circuits/ is a
    // numeric literal — so the swap is output-identical, verified by
    // tools/track/verify-track.cjs. Migrated rather than left so the divergence
    // cannot be mistaken for intent later.
    const clamp = M4.clamp;

    const bleacher = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const rows = clamp(Math.round(opts.rows || 7), 2, 16);
      const rise = opts.rise != null ? opts.rise : 0.72;      // per-row height gain
      const setback = opts.setback != null ? opts.setback : 0.95;   // per-row recede
      const timber = opts.frame === "timber";
      const frameCol = opts.frameCol || (timber ? [0.42, 0.33, 0.24] : [0.62, 0.63, 0.66]);
      const plankCol = opts.plankCol || (timber ? [0.55, 0.50, 0.43] : [0.60, 0.61, 0.64]);
      const riserCol = opts.riserCol || [plankCol[0] * 0.78, plankCol[1] * 0.78, plankCol[2] * 0.76];
      const dens = opts.density != null ? clamp(opts.density, 0.05, 1) : 0.62;
      const step = opts.step || 6;
      const lift = opts.lift || 0;
      const depth = rows * setback + 1.0;
      const topH = lift + 0.6 + rows * rise;
      ctx.noteSpan("bleacher", s0, s1, side, gap, { h: topH, rows });
      // A stand is a solid mass — index it so treelines and the roadside scatter
      // cannot grow through it (the hand-rolled versions never did this).
      ctx.indexSolid(s0, s1, side, gap, depth);
      along(s0, s1, step, (k, spacing) => {
        const a = anchor(k, side, gap);
        const nb = Math.max(1, Math.round(spacing / ds)); // = along()'s node step (#7639)
        const kn = [(k + nb) % n, (k - nb + n) % n].map((kk) => anchor(kk, side, gap));
        const mid = curveTier(a, kn, side * depth / 2, setback / 2, 0.98, spacing, side, gap, k);
        const seg = mid.seg, b = mid.b;
        if (seg <= 0) return;
        if (rejBox(tierAt(vadd(vadd(a.c, a.u, topH / 2), a.r, side * depth / 2), mid),
                   [depth, topH, seg], b)) return;
        const backLat = side * (rows - 0.5) * setback;
        out._mat = timber ? MAT.WOOD : MAT.METAL;
        addCyl(out, vadd(a.c, a.u, -0.4), 0.14, 1.4, frameCol, 5, b);                    // front stub leg
        // Back leg: it carries the crest rail (centre topH + 0.55, 0.16 thick),
        // so it runs up to the rail's mid-line. Stopping at topH + 0.2 left the
        // rail's underside floating 0.27 m over it — unsupported once the rows
        // rise past ~0.8 m and the top crowd band no longer bridges the gap.
        const legH = opts.rail !== false ? topH + 0.95 : topH + 0.6;
        addCyl(out, vadd(vadd(a.c, a.r, backLat), a.u, -0.4), 0.17, legH, frameCol, 5, b);   // back leg
        // Horizontal ledgers every ~2.2 m — what makes a frame read as a frame.
        for (let y = 1.6; y < topH; y += 2.2)
          addBox(out, vadd(vadd(a.c, a.r, backLat / 2), a.u, y),
                 [Math.abs(backLat) + 0.4, 0.12, 0.12], frameCol, b);
        // Diagonal cross-braces on the side face — bolted bleachers always
        // triangulate; without these the frame reads as a ladder of boxes.
        if (topH > 2.5 && Math.abs(backLat) > 1.2) {
          const braceCol = [frameCol[0] * 0.9, frameCol[1] * 0.9, frameCol[2] * 0.92];
          for (const sgn of [-1, 1]) {
            const midP = tierAt(vadd(vadd(a.c, a.r, backLat / 2), a.u, topH * 0.45), mid);
            addBox(out, vadd(midP, b[2], sgn * seg * 0.42),
                   [Math.abs(backLat) * 0.95, 0.10, 0.10], braceCol, b);
          }
        }
        for (let r = 0; r < rows; r++) {
          const lat = side * r * setback, y = lift + 0.6 + r * rise;
          const row = curveTier(a, kn, lat, setback / 2, 0.98, spacing, side, gap, k);
          const rc = tierAt(vadd(vadd(a.c, a.r, lat), a.u, y), row.seg ? row : mid);
          const rs = row.seg || seg, rb = row.b;
          out._mat = timber ? MAT.WOOD : MAT.METAL;
          addBox(out, rc, [setback * 1.05, 0.16, rs], plankCol, rb);                     // tread plank
          // Foot board: its nose MIN_SEP behind the plank's, its top at the
          // plank's mid-plane — at 12-22 mm off the plank's both faces fight
          // from ~240 m, and are flush outright at rise 1.0.
          addBox(out, vadd(vadd(rc, a.r, -side * (setback * 0.525 - 0.08 - TrackGeom.MIN_SEP)), a.u, -rise * 0.5),
                 [0.16, rise, rs], riserCol, rb);                                        // foot board
          // 0.60: the band's foot 13 cm over the plank (< ground-audit's 15 cm
          // GAP), so a curve-shortened bay's crowd still reads as seated (#2204).
          crowdBand(vadd(rc, a.u, 0.60), rb, side, 0.58, 0.78, rs - 0.6,
                    opts.crowd, dens, k * 13.1 + r * 97.3 + side * 5.7);
        }
        if (opts.rail !== false) {
          out._mat = timber ? MAT.WOOD : MAT.METAL;
          // Its own tier at the back lateral: sized from the mid-depth tier it
          // fell short on the outside of a bend (the rows behind it reach further).
          const rail = curveTier(a, kn, backLat, 0.09, 0.98, spacing, side, gap, k);
          addBox(out, tierAt(vadd(vadd(a.c, a.r, backLat), a.u, topH + 0.55), rail.seg ? rail : mid),
                 [0.18, 0.16, rail.seg || seg], frameCol, rail.seg ? rail.b : b);
        }
        out._mat = 0;
      }, `bleacher|${side}|${gap}|${rows}|${rise}|${setback}|${lift}|${step}`);
    };

    const scaffoldStand = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const rows = clamp(Math.round(opts.rows || 5), 2, 12);
      const rise = opts.rise != null ? opts.rise : 1.15;
      const setback = opts.setback != null ? opts.setback : 1.9;
      const tube = opts.tubeCol || [0.62, 0.63, 0.66];
      const deck = opts.deckCol || [0.70, 0.66, 0.60];
      const bench = (opts.bench && opts.bench.length) ? opts.bench
        : [[0.80, 0.78, 0.74], [0.30, 0.36, 0.52], [0.72, 0.28, 0.24]];
      const dens = opts.density != null ? clamp(opts.density, 0.05, 1) : 0.58;
      const step = opts.step || 6;
      const legEvery = Math.max(1, Math.round(opts.legEvery || 2));
      const depth = rows * setback + 1.2;
      const topH = 1.2 + rows * rise;
      ctx.noteSpan("scaffoldStand", s0, s1, side, gap, { h: topH, rows });
      ctx.indexSolid(s0, s1, side, gap, depth);
      let bay = 0;
      along(s0, s1, step, (k, spacing) => {
        const a = anchor(k, side, gap);
        const nb = Math.max(1, Math.round(spacing / ds)); // = along()'s node step (#7639)
        const kn = [(k + nb) % n, (k - nb + n) % n].map((kk) => anchor(kk, side, gap));
        const mid = curveTier(a, kn, side * depth / 2, setback / 2, 0.98, spacing, side, gap, k);
        const seg = mid.seg, b = mid.b;
        if (seg <= 0) { bay++; return; }
        if (rejBox(tierAt(vadd(vadd(a.c, a.u, topH / 2), a.r, side * depth / 2), mid),
                   [depth, topH, seg], b)) { bay++; return; }
        for (let r = 0; r < rows; r++) {
          const lat = side * r * setback, y = 1.2 + r * rise;
          const row = curveTier(a, kn, lat, setback / 2, 0.98, spacing, side, gap, k);
          const rc = tierAt(vadd(vadd(a.c, a.r, lat), a.u, y), row.seg ? row : mid);
          const rs = row.seg || seg, rb = row.b;
          out._mat = MAT.WOOD;
          addBox(out, rc, [setback * 1.02, 0.18, rs], deck, rb);                         // deck plank
          addBox(out, vadd(rc, a.u, 0.62), [setback * 0.5, 1.05, rs * 0.94],
                 bench[(bay + r) % bench.length], rb);                                    // bench
          crowdBand(vadd(rc, a.u, 1.55), rb, side, 0.55, 0.95, rs - 1.0,
                    opts.crowd, dens, k * 17.3 + r * 89.1 + side * 3.3);
          if (bay % legEvery === 0) {
            out._mat = MAT.METAL;
            addCyl(out, vadd(vadd(a.c, a.r, lat), a.u, -0.4), 0.09, y + 0.4, tube, 4, rb);
          }
        }
        out._mat = MAT.METAL;
        const backLat = side * (rows - 0.5) * setback;
        addCyl(out, vadd(vadd(a.c, a.r, backLat), a.u, -0.4), 0.13, topH + 1.6, tube, 5, b);  // back standard
        const rail = curveTier(a, kn, backLat, 0.06, 0.98, spacing, side, gap, k);       // own tier at the back lateral
        addBox(out, tierAt(vadd(vadd(a.c, a.r, backLat), a.u, topH + 0.9), rail.seg ? rail : mid),
               [0.11, 0.11, rail.seg || seg], tube, rail.seg ? rail.b : b);             // handrail
        // One leaning ledger per bay reads as the full X-brace at speed.
        addBox(out, vadd(vadd(a.c, a.r, backLat / 2), a.u, topH * 0.45),
               [Math.abs(backLat) + 0.6, 0.13, 0.13], tube, b);
        if (opts.awning) {
          const aw = (opts.awningCols && opts.awningCols.length) ? opts.awningCols
            : [[0.88, 0.86, 0.82], [0.80, 0.26, 0.22]];
          addCyl(out, vadd(vadd(a.c, a.r, backLat), a.u, topH + 1.4), 0.10, 2.6, tube, 5, b);
          out._mat = MAT.FABRIC;
          addBox(out, tierAt(vadd(vadd(a.c, a.r, backLat * 0.45), a.u, topH + 3.6), mid),
                 [Math.abs(backLat) + 1.6, 0.22, seg], aw[bay % aw.length], b);
        }
        out._mat = 0;
        bay++;
      }, `scaffold|${side}|${gap}|${rows}|${rise}|${setback}|${step}`);
    };

    const terrace = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const rows = clamp(Math.round(opts.rows || 6), 2, 16);
      const rise = opts.rise != null ? opts.rise : 1.5;
      const dep = opts.depth != null ? opts.depth : 2.6;
      const conc = opts.conc || [0.72, 0.71, 0.67];
      const concAlt = opts.concAlt || [0.64, 0.63, 0.59];
      const dens = opts.density != null ? clamp(opts.density, 0.05, 1) : 0.55;
      const step = opts.step || 7;
      const depth = rows * dep + 2.4;
      const topH = 1.4 + rows * rise;
      ctx.noteSpan("terrace", s0, s1, side, gap, { h: topH, rows });
      ctx.indexSolid(s0, s1, side, gap, depth);
      along(s0, s1, step, (k, spacing) => {
        const a = anchor(k, side, gap);
        // #2204: size + aim each row at the neighbour chord (lengthen outside, shorten inside).
        const nb = Math.max(1, Math.round(spacing / ds)); // = along()'s node step (#7639)
        const kn = [(k + nb) % n, (k - nb + n) % n].map((kk) => anchor(kk, side, gap));
        const rowAt = (back) => {
          const ct = curveTier(a, kn, back, dep / 2, 0.98, spacing, side, gap, k);
          return ct.seg < 1.2 ? { seg: 0, off: null, b: ct.b } : ct;
        };
        const mid = rowAt(side * depth / 2);
        if (mid.seg <= 0) return;
        if (rejBox(tierAt(vadd(vadd(a.c, a.u, topH / 2), a.r, side * depth / 2), mid),
                   [depth, topH, mid.seg], mid.b)) return;
        out._mat = MAT.CONCRETE;
        if (opts.retainer !== false) {
          const ret = rowAt(0);
          addBox(out, tierAt(vadd(a.c, a.u, 1.0), ret.seg ? ret : mid), [0.9, 2.2, ret.seg || mid.seg], concAlt, ret.b);
        }
        for (let r = 0; r < rows; r++) {
          const back = side * (1.0 + r * dep), up = 1.4 + r * rise;
          const row = rowAt(back);
          if (row.seg <= 0) continue;
          const tc = tierAt(vadd(vadd(a.c, a.r, back), a.u, up), row);
          out._mat = MAT.CONCRETE;
          addBox(out, tc, [dep, rise + 0.3, row.seg], r & 1 ? conc : concAlt, row.b);
          crowdBand(vadd(tc, a.u, rise * 0.5 + 0.6), row.b, side, dep * 0.6, 1.1, row.seg - 1.6,
                    opts.crowd, dens, k * 31.7 + r * 11.3 + side * 7.1);
        }
        const topBack = side * (1.0 + rows * dep);
        const backRow = rowAt(topBack);
        const tbSeg = backRow.seg || mid.seg;
        const bb = backRow.b, bShift = backRow.seg ? backRow : mid;
        if (opts.backWall !== false) {
          out._mat = MAT.CONCRETE;
          // The wall stands rows*dep beyond the anchor, where the verge can fall away. At full
          // length neighbouring walls overlapped and carried each other; cut to the chord they
          // stand alone, so take the foot down to the lowest terrain under the wall (jerez's
          // Angel Nieto bowl wrap floated 1.2-1.3 m, ground-audit --why).
          const wc = tierAt(vadd(a.c, a.r, topBack), bShift);
          let drop = 0;
          if (typeof terrainYAt === "function") {
            for (const o of [-0.5, 0, 0.5]) {
              const p = vadd(wc, bb[2], o * tbSeg), ty = terrainYAt(p[0], p[2]);
              if (ty != null) drop = Math.max(drop, (p[1] - ty) / Math.max(0.5, a.u[1]));
            }
          }
          const wallH = topH + drop;
          addBox(out, vadd(wc, a.u, topH - wallH * 0.5),
                 [0.7, wallH, tbSeg], concAlt, bb);                                       // plain back wall
        }
        if (opts.cut) {
          out._mat = 0;
          addPrism(out, tierAt(vadd(vadd(a.c, a.r, topBack), a.u, topH), bShift),
                   [6, 3.4, tbSeg], opts.cutCol || [0.52, 0.32, 0.22], bb);
        }
        out._mat = 0;
      }, `terrace|${side}|${gap}|${rows}|${rise}|${dep}|${step}`);
    };

    const tieredBowl = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const tiers = clamp(Math.round(opts.tiers || 4), 1, 8);
      const tierDepth = opts.tierDepth != null ? opts.tierDepth : 5.6;
      const base = opts.base != null ? opts.base : 3.0;    // first tier's riser height
      const rise = opts.rise != null ? opts.rise : 3.3;    // added per tier
      const shell = (opts.shell && opts.shell.length === 2) ? opts.shell
        : [[0.57, 0.58, 0.60], [0.51, 0.52, 0.55]];
      const fascia = opts.fascia || [0.93, 0.90, 0.80];
      const dens = opts.density != null ? clamp(opts.density, 0.05, 1) : 0.55;
      const step = opts.step || 8;
      const topH = base + (tiers - 1) * rise + 2.0;
      ctx.noteSpan("tieredBowl", s0, s1, side, gap, { h: topH, tiers });
      ctx.indexSolid(s0, s1, side, gap, tiers * tierDepth + 2);
      along(s0, s1, step, (k, spacing) => {
        const nb = Math.max(1, Math.round(spacing / ds)); // = along()'s node step (#7639)
        let seg = 0;
        for (let t = 0; t < tiers; t++) {
          const a = anchor(k, side, gap + t * tierDepth);
          const kn = [(k + nb) % n, (k - nb + n) % n].map((kk) => anchor(kk, side, gap + t * tierDepth));
          // #4967: the curve cap is measured at THIS tier's lateral, not the base gap.
          const row = curveTier(a, kn, 0, tierDepth * 0.465, 0.98, spacing, side, gap + t * tierDepth, k);
          if (row.seg <= 0) continue;
          const b = row.b, ac = tierAt(a.c, row);
          const h = base + t * rise;
          if (rejBox(vadd(ac, a.u, h / 2), [tierDepth * 0.93, h, row.seg], b)) continue;
          seg = row.seg; // #12422 D1: only a landed tier arms the roof below
          out._mat = MAT.CONCRETE;
          addBox(out, vadd(ac, a.u, h * 0.5), [tierDepth * 0.93, h, seg],
                 t % 2 ? shell[0] : shell[1], b);                                        // riser
          crowdBand(vadd(ac, a.u, h + 0.85), b, side, tierDepth * 0.8, 1.6, seg - 1.0,
                    opts.crowd, dens, k * 3.1 + t * 31.7 + side * 2.3);
          out._mat = 0;
          // seg, not seg + 0.5: with neighbouring tiers now meeting (#2204),
          // the 0.5 m overhang laid two lips' tops in one plane (mexico's
          // bowl, ground-audit flatCoplanar 0 -> 8).
          addBox(out, vadd(ac, a.u, h + 1.85), [tierDepth * 0.86, 0.32, seg],
                 fascia, b);                                                             // fascia lip
        }
        if (opts.roof && seg > 0) {
          const aR = anchor(k, side, gap + (tiers - 0.5) * tierDepth);
          const knR = [(k + nb) % n, (k - nb + n) % n].map((kk) => anchor(kk, side, gap + (tiers - 0.5) * tierDepth));
          const roof = curveTier(aR, knR, 0, tierDepth * 0.65, 0.98, spacing, side, gap + (tiers - 0.5) * tierDepth, k);
          const bR = roof.b, rSeg = roof.seg || seg, rc0 = tierAt(aR.c, roof.seg ? roof : null);
          const ry = base + (tiers - 1) * rise + 2.6;
          if (!rejBox(vadd(rc0, aR.u, ry), [tierDepth * 1.3, 0.5, rSeg + 1], bR)) {
            out._mat = MAT.METAL;
            addBox(out, vadd(rc0, aR.u, ry), [tierDepth * 1.3, 0.5, rSeg + 1],
                   opts.roofCol || [0.19, 0.19, 0.23], bR);
          }
        }
        out._mat = 0;
      }, `bowl|${side}|${gap}|${tiers}|${rise}|${tierDepth}|${step}`);
    };
    return { bleacher, scaffoldStand, terrace, tieredBowl };
  }

  // createCrowd(): the seated crowd bank, the shelled grandstand and the grass
  // spectator hill (moved out of nature.js, #9286 m1 / #6640 C8). SceneryNature.create
  // calls it with its own anchor() and groundUnder(); the returned helpers stay on
  // nature's surface, so ctx and the scenery(api) contract are unchanged.
  function createCrowd(ctx, anchor, groundUnder) {
    const { out, track, n, ds, hw, px, pz, NIGHT, MAT, def,
            addBox, addCyl, rejBox, recordBarrier, groundYAt,
            terrainYAt, hash, upOf, norm, vadd } = ctx;
    const { CROWD_DAY } = TrackSceneryData;
    // A plain spectator box: FABRIC everywhere (every backend rounds the id); the fraction, clear of
    // TrackDetail.crowdMat's codes, tells TLX's instanced vertex stage to hop it with frame.crowdExcite.
    const CROWD_BOX = MAT.FABRIC + 0.4;
    // Desktop EXTREME extras (js/track/scenery/detail.js); every flag is false at detail 0.
    const DF = ctx.detailFeatures || {};
    // LAYERED-BANK SLOT. spectatorHill is called in layered pairs (a tall pale
    // cut and a short red one over the same span at the same gap); the slot is
    // what keeps the two apart. It counts CALLS, not heights: a hash of
    // `opts.h` looks stable but is a chaotic map, and okayama's 6.0/2.8 pair
    // landed 1.6 mm apart on one such hash while its 6.5/3.0 pair landed 18 mm
    // apart — the separation has to be a property of the emitter, not luck.
    // Call order inside a circuit file is deterministic and layered calls are
    // always adjacent, so consecutive slots is exactly the guarantee needed.
    let hillSeq = 0, standSeq = 0;
    // Returns the number of riser slabs that cleared rejBox. Callers that need
    // a whole stand (grandstandEx) use this to refuse a hollow shell: when every
    // riser lands on the fold of a neighbouring leg, seating is gone and the
    // roof/shell alone read as a backwards/empty box (bahrain T1, 2026-09).
    // The riser pass is split out so an upper tier can ask before it builds:
    // crowdRows() runs each row's riser rejBox ONCE and returns the rows that
    // cleared; crowdBank() takes that list and emits without re-testing
    // (#11579 m1 — the old dry crowdBank ran every reject test twice).
    const crowdRows = (k, side, gap, rise, depth, len, lift) => {
      const a = anchor(k, side, gap), b = [a.r, a.u, a.t];
      const rows = Math.max(3, Math.round(rise / 1.4));
      const y0 = lift || 0, ok = [];
      for (let r = 0; r < rows; r++) {
        const f = (r + 0.5) / rows, up = y0 + f * rise, back = f * depth;
        // dark step riser behind each seating row (blocks sky/ground show-through).
        // Guarded (unlike the tiny spectator boxes): the riser is a wide flat slab,
        // so a mis-placed bank whose front row creeps toward the tarmac would
        // otherwise overhang the road here — the bypass an unguarded raw
        // addBox leaves open. rejBox drops only a riser actually over the
        // road; a bank safely behind the shell never trips it, so intended
        // crowds are unchanged.
        if (!rejBox(vadd(vadd(a.c, a.u, up), a.r, side * back), [1.3, 1.5, len], b)) ok.push(r);
      }
      return ok;
    };
    // `okRows` (from crowdRows over the same bank) skips the riser pass.
    const crowdBank = (k, side, gap, len, rise, depth, riserCol, lift, okRows) => {
      const a = anchor(k, side, gap), b = [a.r, a.u, a.t];
      const rows = Math.max(3, Math.round(rise / 1.4));
      const perRow = Math.max(6, Math.round(len / 1.15));
      const riser = riserCol || (NIGHT ? [0.10, 0.10, 0.13] : [0.28, 0.26, 0.27]);
      const y0 = lift || 0;
      const ok = Array.isArray(okRows) ? okRows : crowdRows(k, side, gap, rise, depth, len, lift);
      for (const r of ok) {
        const f = (r + 0.5) / rows, up = y0 + f * rise, back = f * depth;
        out._mat = MAT.CONCRETE;
        const riserC = vadd(vadd(a.c, a.u, up), a.r, side * back);
        ctx.instance("crowd-riser",
          { o: riserC, r: a.r, u: a.u, t: a.t, s: [1, 1, len], col: riser },
          (rec) => { rec.mat(MAT.CONCRETE); rec.box([0, 0, 0], [1.3, 1.5, 1], TrackGraph.NODE_COLOR); },
          { kind: "crowdRiser", k, side }, { unguarded: true });
        out._mat = MAT.FABRIC;
        // The seated crowd reaches ~0.35 m over the riser rejBox passed as
        // "below the road": shanghai's 0.095 straight had 8 bodies 0.2-0.3 m
        // under its asphalt (#5086). Guard their envelope too.
        if (rejBox(vadd(vadd(a.c, a.u, up + 0.55), a.r, side * back), [1.3, 1.1, len], b)) continue;
        for (let s2 = 0; s2 < perRow; s2++) {
          if (s2 % 10 === 9) continue;                       // aisle / vomitory gap
          const h1 = hash(k * 2.7 + r * 5.3 + s2 * 1.9 + side * 3.1);
          const h2 = hash(k * 1.3 + r * 8.1 + s2 * 4.7 + side * 2.2);
          if (h2 > 0.86) continue;                            // ~14% empty seats
          const along = ((s2 + 0.5) / perRow - 0.5) * len + (h1 - 0.5) * 0.45;
          const c = vadd(vadd(vadd(a.c, a.t, along), a.u, up + 0.55), a.r, side * back);
          // Night: a phone light / flash (HDR, blooms) over dark bodies.
          const col = crowdPick(h1, NIGHT, CROWD_DAY, NIGHT_SEATED);
          const place = { o: c, r: a.r, u: a.u, t: a.t, s: [1, 0.72 + h2 * 0.2, 1], col };
          // crowd3d: a seated figure (pose and skin from the seat hash, facing the track) inside the same envelope.
          if (DF.crowd3d && gap + back <= TrackDetail.CROWD_NEAR_M) {
            const pose = Math.floor(hash(k * 3.7 + r * 2.9 + s2 * 6.1 + side) * TrackDetail.POSES) % TrackDetail.POSES;
            const skin = Math.floor(hash(k * 5.1 + r * 1.3 + s2 * 2.3 + side * 7.9) * 3) % 3;
            ctx.instance(`crowd-fig|${pose}|${skin}|${side}|${NIGHT ? 1 : 0}`, place,
              (rec) => TrackDetail.crowdFigure(rec, MAT.FABRIC, pose, skin, -side, NIGHT, TrackGraph.NODE_COLOR),
              { kind: "crowd", k, side }, { unguarded: true });
            continue;
          }
          ctx.instance("crowd-body", place,
            (rec) => { rec.mat(CROWD_BOX); rec.box([0, 0, 0], [0.55, 1, 0.5], TrackGraph.NODE_COLOR); },
            { kind: "crowd", k, side }, { unguarded: true });
        }
      }
      out._mat = 0;
      return ok.length;
    };
    const grandstandEx = (s, side, gap, len, shell, crowd, opts) => {
      opts = opts || {};
      const lib = TrackSceneryData.STAND_LIVERIES || {};
      let liveryName = opts.livery;
      if (!liveryName && !shell) {
        // def.standSet (js/circuits/<id>.js) names the livery families this
        // venue rotates through; the three permanent-circuit greys otherwise.
        const set = (def && def.standSet) || TrackSceneryData.STAND_SET_DEF;
        if (set && set.length) {
          const kk = M4.wrapIndex(s * n, n);
          liveryName = set[Math.floor(hash(kk * 2.7 + side * 1.9) * set.length) % set.length];
        }
      }
      const liv = (liveryName && lib[liveryName]) || null;
      shell = shell || (liv && liv.shell) || null;
      crowd = crowd || (liv && liv.crowd) || null;
      const roofKind = opts.roof || "cantilever";
      const roofCol = opts.roofCol || (liv && liv.roof) || [0.86, 0.88, 0.92];
      const fasciaCol = opts.fasciaCol || (liv && liv.fascia) || shell || [0.40, 0.41, 0.46];
      const tiers = Math.max(1, Math.min(3, Math.round(opts.tiers || 1)));
      const shellH = opts.h != null ? Math.max(6, opts.h) : 12;

      const k = M4.wrapIndex(s * n, n);
      const halfFrac = (len / 2) / track.total;
      // The barrier and solid index are recorded only once the stand is known
      // to ship (after both suppression exits below): recorded first, a
      // suppressed stand left an invisible wall the car stopped at and a solid
      // that kept trees off empty ground (bahrain T1). They keep the AUTHORED
      // gap, not the MIN_SEP-nudged geometry gap.
      const gap0 = gap;
      const r = [track.rx[k], track.ry[k], track.rz[k]];
      const t = [track.tx[k], track.ty[k], track.tz[k]];
      const u = upOf(track, k);
      const oInner = side * (hw[k] + gap);
      const ifx = px[k] + r[0] * oInner, ifz = pz[k] + r[2] * oInner;
      if (SceneryGuards.refuseOnRoad(ctx, "grandstand", ifx, ifz, 0, () => `grandstand SUPPRESSED at s=${s} side=${side}: gap=${gap} (inner face on track)`)) {
        return;
      }
      const standRec = ctx.note("grandstand", [px[k] + r[0] * oInner, groundYAt(k, gap, side) + 6, pz[k] + r[2] * oInner],
               [10, 12, len], { k, side });
      // Per-call MIN_SEP slot, as spectatorHill's hillSeq: circuits lay stands
      // end to end (fuji's run() of 150 m walls) and over each other, and on a
      // curve two shells' faces landed 1.3 mm apart. Geometry only, and only
      // OUTWARD — the barrier, solid index (gap0) and on-track test keep `gap`.
      // Alternate 0 / MIN_SEP: consecutive stands differ by MIN_SEP and every
      // other stand is where it was. Measured 2026-09-24 against the 4-slot
      // TrackGeom.SEP_SLOTS nudge: fleet coplanar spots 259 vs 263 (a 3.5-16.5
      // cm shift lands shells on city facades — mexico +10 pairs).
      const standPhase = standSeq & 1;
      gap += (standSeq++ & 1) * TrackGeom.MIN_SEP;
      // Back shell + upper tiers. The crowd bank below runs from gap+1.5 back
      // 4.2 m (+ half a 1.3 m riser): its last row's back edge is at gap+5.93,
      // so the single-tier shell sits BEHIND it, gap+6 .. gap+12.5 (a 10 m
      // shell from gap+2.5 swallows four of five rows — P2,
      // docs/notes/SCENERY-QA-PLAN.md). Same back face, same footprint.
      //
      // A MULTI-TIER stand stacks each upper rake 4.6 m further back and 7.6 m
      // up, which puts tier 1 (gap+5.87 .. gap+10.53, from lift-0.05 up)
      // straight over that shell: a full-height shell (top ~11.2 m, 16.7 m on
      // fuji's 17.5 m walls) swallows the upper tier's lower rows, and the
      // 5.2 m concourse band (gap+3.5 .. 8.7, 5.8-7.6 m up) encloses the ground
      // tier's top two rows (2026-09-24, measured as enclosed FABRIC triangles
      // fleet-wide). So the shell is STEPPED: under each built upper rake it is
      // a section capped just below that rake's lowest riser, and only behind
      // the last rake does it run to full height. The concourse band is a
      // fascia stripe on the section's face, MIN_SEP clear of the rake in front
      // of it and of the section behind it. Footprint and indexSolid are
      // unchanged; no crowd row of the stand is inside any of these boxes.
      const SHELL_IN = 6, SHELL_OUT = 12.5, SEP = TrackGeom.MIN_SEP;
      const BANK_AT = 1.5, BANK_RISE = 7, BANK_DEPTH = 4.2, TIER_BACK = 4.6, TIER_LIFT = 7.6;
      const bankRows = Math.max(3, Math.round(BANK_RISE / 1.4));   // crowdBank's own row count
      // Back face of tier i's rake (last riser: row centre + half its 1.3 m
      // depth), and a rake's floor above its anchor (row 0's riser bottom).
      const rakeBack = (i) => BANK_AT + TIER_BACK * i + BANK_DEPTH * (bankRows - 0.5) / bankRows + 0.65;
      const rakeFloor = (lift) => lift + BANK_RISE * 0.5 / bankRows - 0.75;
      const shellCol = shell || [0.40, 0.41, 0.46];
      const dotU = (p) => p[0] * u[0] + p[1] * u[1] + p[2] * u[2];
      // One shell section from lateral a..b (metres past the road edge): full
      // height, or capped at the u-coordinate capU just below a rake.
      // A long stand is split into ~SHELL_SEG m sections along t, each seated
      // on its OWN Tracks.terrainY samples (the node's groundYAt where the
      // terrain has no answer): one sample at the stand's middle left a 150 m
      // shell's ends metres off a sloped verge (#7493 row 1). Sections abut
      // exactly (their shared end faces point apart); `top` is the LOWEST
      // section top, so the rear fascia over the full length reaches every one.
      // Neighbouring sections whose seats agree within SHELL_MERGE are one box
      // (seated on the lower): a flat verge keeps the single shell and its
      // triangle count, and only a real slope pays for the steps.
      // INSET: 5 SEP. 2 SEP put fuji 0.200's inset front face exactly on a
      // terrace crowd band's SEP_SLOTS-nudged face (84.095 m both), 3 and 4 a
      // shell back face on an abudhabi palm frond (2 mm); 5 clears both (#7887).
      const SHELL_SEG = 30, SHELL_SINK = 14, SHELL_MERGE = 0.25, INSET = 5 * SEP;
      const shellSection = (a, b, capU) => {
        if (b - a < 0.3) return null;
        const mid = (a + b) / 2, o = side * (hw[k] + gap + mid);
        const nSec = Math.max(1, Math.ceil(len / SHELL_SEG - 1e-6)), segLen = len / nSec;
        // Each section's seat, as the height its tilted bottom plane would have
        // at the stand's centre (along = 0), so seats along one run compare.
        const seat0 = [];
        for (let i = 0; i < nSec; i++) {
          const along = nSec === 1 ? 0 : (i + 0.5) * segLen - len / 2;
          const bx = px[k] + r[0] * o + t[0] * along, bz = pz[k] + r[2] * o + t[2] * along;
          // Seat on the LOWEST of the section's four footprint corners (each
          // corner's ground less its own rise in the tilted box), so no corner
          // hangs over a falling verge; the high side sinks into its bank.
          // Never more than SHELL_SINK under the centre sample, past a whole
          // shell height: a corner that reads another level (an underpass, a
          // cliff foot) must not drag the section down to it. redbull's
          // hillside stands need ~13 m (fleet probe 2026-12-01, #7887).
          const kk = nSec === 1 ? k : M4.wrapIndex(k + Math.round(along / ds), n);
          const ground = (x, z, dl) => { const ty = terrainYAt(x, z); return ty != null ? ty : groundYAt(kk, gap + dl, side); };
          const g0 = nSec === 1 ? groundYAt(k, gap + mid, side) : ground(bx, bz, mid);
          let gy = g0;
          for (const dl of [a, b]) for (const dt of [-segLen / 2, segLen / 2]) {
            const dr = side * (dl - mid);
            const cx = bx + r[0] * dr + t[0] * dt, cz = bz + r[2] * dr + t[2] * dt;
            gy = Math.min(gy, ground(cx, cz, dl) - r[1] * dr - t[1] * dt);
          }
          gy = Math.max(gy, g0 - SHELL_SINK);
          seat0.push(gy - t[1] * along);
        }
        // Where the old single box sat (the centre sample), the zero of the slide below.
        const seatRef = groundYAt(k, gap + mid, side) - 0.8;
        const rDotT = r[0] * t[0] + r[1] * t[1] + r[2] * t[2];
        const tPerpR = [t[0] - r[0] * rDotT, t[1] - r[1] * rDotT, t[2] - r[2] * rDotT];
        let top = Infinity;
        const runs = [];
        for (let i = 0; i < nSec;) {
          let j = i + 1, lo = seat0[i], hi = seat0[i];
          while (j < nSec && Math.max(hi, seat0[j]) - Math.min(lo, seat0[j]) <= SHELL_MERGE) {
            lo = Math.min(lo, seat0[j]); hi = Math.max(hi, seat0[j]); j++;
          }
          const runLen = (j - i) * segLen;
          const along = nSec === 1 ? 0 : (i + j) / 2 * segLen - len / 2;
          const bx = px[k] + r[0] * o + t[0] * along, bz = pz[k] + r[2] * o + t[2] * along;
          const base = [bx, lo + t[1] * along - 0.8, bz];
          i = j;
          // Every other run stands INSET inside its neighbours' front, back and
          // top planes: the stand basis is not exactly orthogonal, so two
          // abutting runs' faces skew into each other and z-fight (#7887).
          // Over 1 SEP: the rear fascia's front face is at shellFront + SEP.
          // The phase flips per stand (standSeq, as `gap` above): stands laid
          // end to end or overlapping (interlagos 0.826/0.8375) start opposite.
          // A single-run shell never insets.
          const inset = nSec > 1 ? ((runs.length + standPhase) & 1) * INSET : 0;
          let h = shellH - inset;
          if (capU != null) {
            // A capped run's top is the rake's own u-plane, which its abutting
            // neighbours share edge to edge (no overlap, no fight): no top
            // inset, or the rows above hang over the gap (indianapolis 0.1 m
            // past the support limit: 118 unsupported, #7887).
            h = Math.min(shellH, capU - dotU(base));
            if (h < 1) continue;
          }
          // The seat moves the run in WORLD y, and t climbs the grade: a run
          // sunk Δ under the centre sample slid its end faces t[1]·Δ along the
          // stand (interlagos 0.826: 14 m deep on a 5.5 % grade put its end
          // face 6 mm off its own end wall, #7887). Slide it back along t so
          // its ends stay at the stand's footprint, however deep it sits.
          // The slide runs along t less its r part (r, t are not exactly
          // orthogonal): along t itself it moved the back face 2 mm onto an
          // abudhabi palm frond.
          const c = vadd(capU == null ? [base[0], base[1] + h / 2, base[2]] : vadd(base, u, h / 2),
                         tPerpR, -t[1] * (base[1] - (seatRef + t[1] * along)));
          addBox(out, c, [b - a - 2 * inset, h, runLen], shellCol, [r, u, t]);
          top = Math.min(top, c[1] + h / 2);
          runs.push({ along, len: runLen, top: c[1] + h / 2 });
        }
        return top === Infinity ? null : { top, runs };
      };
      const riserTint = crowd ? [crowd[0] * 0.4, crowd[1] * 0.4, crowd[2] * 0.4] : null;
      // Seat first. A shell/roof with no rows is a hollow box that reads as a
      // backwards grandstand (bahrain T1 at the 0.20 fold: gap 24 cleared the
      // shell but every riser hit the neighbouring leg). If seating cannot
      // emit, suppress the whole stand rather than ship a rowless shell —
      // call sites that want the stand must move gap/s until crowdBank clears.
      const bankPlaced = crowdBank(k, side, gap + BANK_AT, len - 2, BANK_RISE, BANK_DEPTH, riserTint);
      if (bankPlaced === 0) {
        ctx.noteSuppressed("grandstand",
          `grandstand SUPPRESSED at s=${s} side=${side}: gap=${gap} (no seating rows cleared rejBox)`);
        if (ctx.unnote) ctx.unnote(standRec);
        return;
      }
      recordBarrier(s - halfFrac, s + halfFrac, side, gap0);
      ctx.indexSolid(s - halfFrac, s + halfFrac, side, gap0, 12.5);
      const tierLift = [];
      let prevBack = rakeBack(0), shellFront = SHELL_IN;
      for (let ti = 1; ti < tiers; ti++) {
        const lift = TIER_LIFT * ti, back = TIER_BACK * ti, tl = len - 2 - ti * 4;
        if (tl < 8) break;
        const ca = anchor(k, side, gap + BANK_AT + back);
        const cb = [ca.r, ca.u, ca.t];
        // Concourse fascia stripe under the deck: 0.5 m deep, its face SEP
        // behind the rake in front, its top 5 cm under the section's.
        const capU = dotU(ca.c) + rakeFloor(lift) - 0.1;
        const bandA = prevBack + SEP, bandO = side * (hw[k] + gap + bandA + 0.25);
        const bandBase = [px[k] + r[0] * bandO, 0, pz[k] + r[2] * bandO];
        const bandC = vadd(bandBase, u, capU - 0.05 - 0.9 - dotU(bandBase));
        // A tier whose every riser is rejected builds nothing: no fascia, no
        // shell section, no roof lift over an empty deck (#10153 m1).
        const okRows = rejBox(bandC, [0.5, 1.8, tl], cb) ? null
          : crowdRows(k, side, gap + BANK_AT + back, BANK_RISE, BANK_DEPTH, tl, lift);
        if (okRows && okRows.length) {
          addBox(out, bandC, [0.5, 1.8, tl], fasciaCol, cb);
          crowdBank(k, side, gap + BANK_AT + back, tl, BANK_RISE, BANK_DEPTH, riserTint, lift, okRows);
          // The shell under this rake, capped below its floor, 1.5 SEP behind
          // the stripe's face so the two front faces never share a plane.
          shellSection(Math.max(shellFront, bandA + 1.5 * SEP), Math.min(SHELL_OUT, rakeBack(ti)), capU);
          prevBack = rakeBack(ti);
          shellFront = prevBack + 2.5 * SEP;
          // Only a tier that actually BUILT raises the roof — a culled tier
          // must not lift the slab a full rake above the surviving stand.
          tierLift.push(lift);
        }
      }
      // Full height behind the last rake (the whole shell of a one-tier stand).
      const fullShell = shellSection(shellFront, SHELL_OUT, null);
      const topLift = tierLift.length ? tierLift[tierLift.length - 1] : 0;
      // Roof slab cantilevered over the crowd, lifted on the up axis
      const a = anchor(k, side, gap + 5);
      const roofY = 13 + topLift;
      const roofC = vadd(a.c, a.u, roofY);
      const roofW = roofKind === "truss" ? 12 : (roofKind === "flat" ? 10 : 12);
      // The rear fascia's lateral span (see below) and how far the slab must
      // reach back to sit on it: a three-tier stand's last rake ends at
      // gap+15.13, past a 12 m slab's back edge (gap+11), so a fascia behind
      // it would leave the slab floating (indianapolis). The slab grows back
      // to cover it; one- and two-tier cantilevers are unchanged (<= 1.5 cm).
      let f0 = 5 + roofW / 2 - 4.08, f1 = f0 + 4;
      if (tierLift.length) { f0 = Math.max(f0, shellFront + SEP); f1 = Math.max(f1, f0 + 0.3); }
      const roofExt = Math.max(0, f1 + 0.08 - (5 + roofW / 2));
      const slabC = vadd(roofC, a.r, side * roofExt / 2);
      if (roofKind !== "none") {
        if (roofKind === "truss") {
          addBox(out, slabC, [12 + roofExt, 0.35, len + 2], roofCol, [a.r, a.u, a.t]);
          const bays = Math.max(2, Math.min(14, Math.round(len / 9)));
          for (let i = 0; i < bays; i++) {
            const off = ((i + 0.5) / bays - 0.5) * len;
            addBox(out, vadd(vadd(a.c, a.t, off), a.u, roofY - 0.9), [11.4, 1.1, 0.5], roofCol, [a.r, a.u, a.t]);
          }
        } else {
          // "flat" sits tight over the shell; "cantilever" (default) overhangs.
          const rw = roofKind === "flat" ? 10 : 12;
          addBox(out, slabC, [rw + roofExt, 0.8, len + 2], roofCol, [a.r, a.u, a.t]);
        }
        // Support columns under the roof's outer (trackside) edge.
        //
        // ⚠ addCyl is BASE-anchored (geom.js §addPrism: "addCyl/addCone/
        // addFrustum are base-anchored the same way"). This passed the MIDPOINT
        // — vadd(pc, u, H/2) — so every pylon on every circuit hung exactly
        // half its own height in the air: 9.6 m of daylight under Abu Dhabi's
        // 20 m posts, and floaters on 8 more circuits off this one line. It is
        // the eighth instance of the base-vs-centroid defect the geom.js note
        // enumerates. Measured over the 9 affected circuits: 95 -> 56 floating
        // clusters from seating the base alone.
        //
        // The foot is then extended DOWNWARD to the ground under its own world
        // x/z. A per-node lateral sample will not do: `off` runs along the
        // tangent at node k while the track curves away, so on a long curved
        // stand the post's true lateral distance is nowhere near gap+0.4 and
        // the verge has eased metres further down by then (monaco 31 -> 28).
        // Only ever lowering a foot already in place keeps this monotone —
        // re-siting it onto the per-node frame instead moved the row onto
        // different terrain and made Red Bull Ring WORSE (13 -> 15 floating
        // primitives), because a foot that lands somewhere new can land worse.
        if (opts.pylons) {
          const posts = Math.max(2, Math.min(12, Math.round(len / 14)));
          const H = roofY - 0.5;
          for (let i = 0; i < posts; i++) {
            const off = ((i + 0.5) / posts - 0.5) * len;
            const pc = vadd(vadd(a.c, a.t, off), a.r, -side * 4.6);
            const drop = Math.max(0, pc[1] - groundUnder(pc[0], pc[2])) + 0.3;
            addCyl(out, vadd(pc, a.u, -drop), 0.28, H + drop,
                   fasciaCol, 6, [a.r, a.u, a.t]);
          }
        }
      }
      // Glazed hospitality band tucked under the roof at the back of the top rake.
      if (opts.suites) {
        const sc = anchor(k, side, gap + 7.0);
        const suiteC = vadd(sc.c, sc.u, roofY - 2.6);
        const suiteCol = opts.suiteCol || (NIGHT ? [1.10, 1.02, 0.80] : [0.34, 0.46, 0.58]);
        if (!rejBox(suiteC, [3.2, 3.0, len - 3], [sc.r, sc.u, sc.t]))
          addBox(out, suiteC, [3.2, 3.0, len - 3], suiteCol, [sc.r, sc.u, sc.t]);
      }
      if (opts.endWalls) {
        for (const sgn of [-1, 1]) {
          const base = vadd(a.c, a.t, sgn * (len / 2));
          const drop = Math.max(0, base[1] - groundUnder(base[0], base[2])) + 0.3;
          const h = roofY - 1 + drop;
          const ec = vadd(base, a.u, (roofY - 1) / 2 - drop / 2);
          if (!rejBox(ec, [11, h, 0.5], [a.r, a.u, a.t]))
            addBox(out, ec, [11, h, 0.5], fasciaCol, [a.r, a.u, a.t]);
        }
      }
      // Rear fascia — closes the gap between the back shell's top and the roof
      // underside. Without it the roof is a slab hanging in air on EVERY
      // grandstand on every circuit: the shell tops out at ground+11.2 while the
      // roof's underside sits at ground+12.3. The two are also sampled at
      // different lateral distances (gap+7.5 via groundYAt vs gap+5 via the
      // anchor's terrain raycast), so the shortfall varies with the verge slope
      // rather than being a fixed 1.1 m — hence solving it from the two pieces'
      // ACTUAL world-space tops instead of a constant. Placed at the roof's
      // outer edge (over the shell, behind the crowd) so it never occludes the
      // under-roof night strip, and is itself hidden by the roof from trackside.
      // On a multi-tier stand the fascia starts behind the LAST rake (one SEP
      // behind the full-height shell's face) — at the roof's edge it stood
      // over the upper tier and enclosed its rows. At least 0.3 m deep; the
      // slab above was widened to reach it (f0/f1, roofExt). Past the shell's
      // back face (three tiers) it stands on the ground.
      if (roofKind !== "none") {
        const fm = (f0 + f1) / 2, oF = side * (hw[k] + gap + fm);
        const roofUnder = roofC[1] - 0.4;
        // One piece per shell run, each closing ITS run's top: a full-length
        // piece down to the lowest run grew into the taller runs and the end
        // walls (coplanar faces, #7887). One run is the old single fascia.
        const pieces = fullShell && f1 <= SHELL_OUT ? fullShell.runs
          : [{ along: 0, len, top: groundYAt(k, gap + fm, side) - 0.8 }];
        // Each piece reads the slab's underside at ITS along (the slab climbs
        // with t): pieces sized off the centre's height left adjacent tilted
        // tops in one plane (bahrain, 6.8 mm). Its bottom stays 0.1 under the
        // underside and the run top, never ON the underside (imola: a sliver
        // piece's bottom 17 mm off the slab's, #7887).
        pieces.forEach((pc, pi) => {
          const ru = roofUnder + t[1] * pc.along;
          if (ru <= pc.top - 0.1) return;
          const inset = pieces.length > 1 ? ((pi + standPhase) & 1) * INSET : 0;   // as the shell runs
          const lo = Math.min(pc.top, ru) - 0.1, hi = ru + 0.1 - inset;
          addBox(out, [px[k] + r[0] * oF + t[0] * pc.along, (lo + hi) / 2, pz[k] + r[2] * oF + t[2] * pc.along],
                 [f1 - f0 - 2 * inset, hi - lo, pc.len], fasciaCol, [r, u, t]);
        });
      }
      if (NIGHT && roofKind !== "none")
        addBox(out, vadd(a.c, a.u, roofY - 0.65), [8.5, 0.28, len - 1], [1.30, 1.12, 0.74], [a.r, a.u, a.t]);
    };
    const grandstand = (s, side, gap, len, shell, crowd) =>
      grandstandEx(s, side, gap, len, shell, crowd, null);

    const spectatorHill = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      // LAYERED BANKS MUST NOT COINCIDE. Circuits paint a two-tone cut by
      // calling this twice over almost the same span at the SAME gap — a tall
      // pale bank and a shorter redder one (okayama 0.100/0.102, 0.320/0.322,
      // 0.614/0.616). Wherever the two row ladders line up the treads come out
      // BYTE-IDENTICAL: same centre, same size, same basis — 340 coincident
      // pairs on okayama alone (2026-09-22), the purest z-fight there is.
      // A deterministic per-call slot separates them: stable across builds
      // (no hash of position, no RNG) and strictly OUTWARD, so it can only
      // increase clearance from the tarmac.
      // Both axes have to move. `steps` and `h` do NOT reach the ladder
      // (rows/rise/depth are the defaults for every caller), so two layered
      // calls emit the SAME ladder: nudging only the gap leaves their treads'
      // END caps — the ±t faces, depth x (rise+0.5) = 3.3 m2 each — on exactly
      // the same planes, 400 coincident pairs on okayama's three clayCut()
      // pairs alone (2026-09-22, coplanar-audit --why). The slot moves the
      // frame OUTWARD (never toward the tarmac) and ALONG the road, on two
      // different permutations of the same five positions: TrackGeom.MIN_SEP
      // apart across the gap (at the 300 m window, fights beyond 388 m) and
      // 2 x MIN_SEP along it. The along-shift moves the tread and its crowd
      // together, so a call's ladder still tiles exactly — the only seam is
      // between two layers, where the whole point is that they differ.
      // The odd bases (0.017 across, 0.007 along) are not decoration: authored
      // props sit at whole metres and half metres, so a ladder offset by an
      // exact multiple of the slot step can still land flush on one (monza
      // gained a 12 m2 pair against a tracks.js place() prop that way). An odd
      // base breaks the tie with the authored grid without changing any
      // separation BETWEEN slots.
      const slot = hillSeq++ % 5, SEP = TrackGeom.MIN_SEP;
      gap += 0.017 + slot * SEP;
      const sShift = 0.007 + ((slot * 2) % 5) * SEP;
      const rows = Math.max(2, Math.min(8, Math.round(opts.rows || 4)));
      const rise = opts.rise != null ? opts.rise : 1.15;      // per-row height gain
      // `opts.h` (total bank height, passed by donington / mosport / okayama)
      // is deliberately NOT honoured. Measured 2026-09-25 with rise = h / rows:
      // clip-audit severe donington 20 -> 22, okayama 57 -> 60; coplanar
      // donington 2 -> 3 spots; ground-audit flatCoplanar donington 23 -> 24,
      // mosport 6 -> 7 — the taller banks push into the trees and terraces laid
      // around the default ladder. Those call sites keep `h` as a record of the
      // intended height; honouring it needs those circuits re-dressed first.
      // (okayama's `steps` is likewise unread — `rows` is the knob.)
      const depth = opts.depth != null ? opts.depth : 2.0;    // per-row setback
      // `col` is the older name some circuits pass for the tread colour
      // (donington, mosport, okayama): honoured when `grass` is absent.
      const grass = opts.grass || opts.col || [0.26, 0.42, 0.20];
      const riser = opts.riser || [0.30, 0.30, 0.28];
      const dens = opts.density != null ? Math.max(0.05, Math.min(1, opts.density)) : 0.65;
      const step = opts.step || 5;
      // The bank is a solid mass — index it so treelines cannot grow through it.
      ctx.indexSolid(s0, s1, side, gap, rows * depth + 1);
      ctx.along(s0, s1, step, (k, spacing) => {
        // ONE terrain sample per along-step, like crowdBank just above — every
        // row is offset from this SAME frame instead of re-anchoring per row.
        // Re-anchoring (the original implementation) samples a different
        // terrain point and a different terrain-tilted basis for every row, so
        // on any slope — not just a curve — independently-tilted boxes rotate
        // into each other: redbull's Green Hill measured 1.8 m of
        // interpenetration between rows this way. A single shared frame,
        // offset by translation, cannot self-intersect by construction.
        const a = anchor(k, side, gap);
        const b = [a.r, a.u, a.t];
        const ac = vadd(a.c, a.t, sShift);   // layer nudge, along the road
        // #2204 — Fit each tread to the neighbour bisector (shorten inside,
        // lengthen outside) without clamping to `spacing`, then cap at the
        // curvature-scaled arc so a hairpin fold cannot stretch a tread
        // across the apex. The neighbours and κ do not depend on the row (#9055).
        const nodes = Math.max(1, Math.round(spacing / ds));
        const prev = anchor((k - nodes + n) % n, side, gap);
        const next = anchor((k + nodes) % n, side, gap);
        const e1x = a.c[0] - prev.c[0], e1z = a.c[2] - prev.c[2];
        const e2x = next.c[0] - a.c[0], e2z = next.c[2] - a.c[2];
        const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1;
        const κ = Math.atan2(e1x * e2z - e1z * e2x, e1x * e2x + e1z * e2z) / ((l1 + l2) / 2);
        // #4967 / #7639: this κ is NEGATIVE on a left turn and x is +right, so
        // the outside of a bend is κ·x < 0 and its arc is `1 − κ0·x`, not
        // `1 + κ·x` (which cut outside treads short). κ is measured on the
        // anchor curve (offset xA); back it out to the centreline's first.
        const xA = side * (hw[k] + gap);
        const κ0 = κ / Math.max(0.05, 1 + κ * xA);
        let previousRow = false;
        for (let r = 0; r < rows; r++) {
          const back = r * depth, up = r * rise;
          // Terrace tread: a wide flat step. Guarded — a bank creeping toward
          // the tarmac must be dropped, not left overhanging the road.
          const tc = vadd(vadd(ac, a.u, up + rise * 0.5), a.r, side * back);
          const x = side * (hw[k] + gap + back);
          const curveCap = spacing * Math.min(1.85, Math.max(0.15, 1 - κ0 * x));
          let treadSpan = curveCap;
          for (const q of [prev, next]) {   // anchor(k ∓ nodes): the same frames
            const qc = vadd(vadd(vadd(q.c, q.t, sShift), q.u, up + rise * 0.5), q.r, side * back);
            const delta = [qc[0] - tc[0], qc[1] - tc[1], qc[2] - tc[2]];
            const d = Math.hypot(delta[0], delta[1], delta[2]);
            if (!(d > 0)) { treadSpan = 0; break; }
            const proj = (axis) => Math.abs((axis[0] * delta[0] + axis[1] * delta[1] + axis[2] * delta[2]) / d);
            const along = proj(a.t);
            const available = d - depth * proj(a.r) - (rise + 0.5) * proj(a.u);
            // Fixed radial/vertical support can fill the separating interval
            // even when its along projection is zero. Such a row cannot fit;
            // otherwise keep the actual positive span, however short it is.
            if (!(available > 0)) { treadSpan = 0; break; }
            // Cap at the Euclidean neighbour distance: available/along OVERSIZES
            // when along < 1 on a bend (jerez Expo bank measured 1.5 m overlap).
            if (along > 0) treadSpan = Math.min(treadSpan, available / along, d * 0.98);
          }
          // Live terrain only: |κ|·|x| shrink clears depth-corner re-overlap
          // after footing (jerez @0.252). scenery-kits fixtures omit
          // Tracks.terrainY, so they keep the bisector span and full crowd.
          if (treadSpan > 0 && typeof Tracks !== "undefined" &&
              typeof Tracks.terrainY === "function") {
            const bend = Math.min(0.35, Math.abs(κ0 * x));
            treadSpan *= 0.96 * (1 - bend);
          }
          if (!(treadSpan > 0) || rejBox(tc, [depth, rise + 0.5, treadSpan], b)) { previousRow = false; continue; }
          // The anchor reads the road-extrapolated ground, not the drawn
          // terrain: where the grade falls away under the bank (kyalami's
          // Barbecue bank, 0.4-1.5 m) the whole tread hangs. Carry the FRONT
          // row's underside down to the lowest drawn ground beneath it, top
          // unchanged; the rows behind rest on it, and an upper row extended
          // too grows the face it shares with the row in front into a
          // coplanar wall. The Tracks.terrainY presence check stays: kit fixtures
          // omit it and pass a flat terrainYAt, so this extend must not run there.
          // The sample is ctx.terrainYAt, the live build's Tracks.terrainY.
          let treadC = tc, treadH = rise + 0.5;
          if (r === 0 && a.u[1] > 0.1 && typeof Tracks !== "undefined" && typeof Tracks.terrainY === "function") {
            const bot = vadd(tc, a.u, -treadH / 2);
            let drop = 0;
            for (const [xz, zz] of [[-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]]) {
              const q = vadd(vadd(bot, a.r, xz * depth), a.t, zz * treadSpan);
              const y = terrainYAt(q[0], q[2]);
              if (!Number.isFinite(y)) { drop = NaN; break; }
              drop = Math.max(drop, q[1] - y);
            }
            if (drop > 0.05) {
              const ext = (drop + 0.05) / a.u[1];
              const c2 = vadd(tc, a.u, -ext / 2);
              if (!rejBox(c2, [depth, treadH + ext, treadSpan], b)) { treadC = c2; treadH += ext; }
            }
          }
          out._mat = MAT.CONCRETE;
          addBox(out, treadC, [depth, treadH, treadSpan], r % 2 ? riser : grass, b);
          // A tight bend can reject the lower rows but retain a narrow upper
          // tread. Give that island its own small pier instead of relying on
          // the old overlapping neighbour boxes to hold it above the ground.
          if (r > 0 && !previousRow) {
            const bottom = vadd(treadC, a.u, -treadH / 2);
            const pr = norm([a.r[0], 0, a.r[2]]), pt = norm([a.t[0], 0, a.t[2]]);
            const pb = [pr, [0, 1, 0], pt];
            const w = Math.min(0.4, depth * 0.5);
            const d = Math.min(0.4, treadSpan * Math.hypot(a.t[0], a.t[2]) * 0.5);
            let footY = Infinity;
            for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) {
              const q = vadd(vadd(bottom, pr, x), pt, z);
              // Fixtures have only terrainYAt. A live build's terrainYAt is Tracks.terrainY.
              const y = terrainYAt(q[0], q[2]);
              if (!Number.isFinite(y)) { footY = NaN; break; }
              footY = Math.min(footY, y);
            }
            if (Number.isFinite(footY) && bottom[1] > footY + 0.05) {
              const h = bottom[1] + 0.04 - (footY - 0.05);
              const c = [bottom[0], footY - 0.05 + h / 2, bottom[2]];
              if (!rejBox(c, [w, h, d], pb)) ctx.instance("spectator-hill-footing",
                { o: c, r: pr, u: pb[1], t: pt, s: [w, h, d], col: riser },
                (rec) => { rec.mat(MAT.CONCRETE); rec.box([0, 0, 0], [1, 1, 1], TrackGraph.NODE_COLOR); },
                { kind: "hill-footing", k, side });
            }
          }
          previousRow = true;
          out._mat = MAT.FABRIC;
          // Preserve the authored count wherever complete 0.5 x 0.46 m bodies
          // fit. Short chords need fewer slots; the whole footprint, including
          // jitter, stays on its tread rather than hanging past the ends.
          const bodyW = 0.5, bodyD = 0.46, edge = 0.03;
          const originalCount = Math.max(2, Math.round(spacing / 1.8));
          // The crowd stands ~1.1 m above a tread rejBox passed as "below the
          // road" — under ANOTHER section (estoril's Parabolica bank reaches
          // the 0.48 straight) its heads came to 0.1-0.3 m under the asphalt,
          // where they poke through (#5086). Guard the crowd's own envelope.
          const crowdC = vadd(vadd(ac, a.u, up + rise + 0.55), a.r, side * back);
          const crowdOK = !rejBox(crowdC, [depth, 1.1, treadSpan], b);
          const perRow = crowdOK && treadSpan >= bodyD + 2 * edge && depth >= bodyW + 2 * edge
            ? Math.min(originalCount, Math.max(1, Math.floor(treadSpan / 0.6))) : 0;
          const slotSpan = perRow ? treadSpan / perRow : 0;
          const alongJitter = Math.min(0.25, Math.max(0, slotSpan / 2 - bodyD / 2 - edge));
          const backJitter = Math.min(depth / 4, Math.max(0, depth / 2 - bodyW / 2 - edge));
          for (let i = 0; i < perRow; i++) {
            const h1 = hash(k * 3.3 + r * 7.1 + i * 2.3 + side * 1.9);
            if (h1 > dens) continue;
            const h2 = hash(k * 5.9 + r * 2.7 + i * 6.1 + side * 4.3);
            const off = ((i + 0.5) / perRow - 0.5) * treadSpan + (h2 - 0.5) * 2 * alongJitter;
            const c = vadd(vadd(vadd(ac, a.t, off), a.u, up + rise + 0.55),
                           a.r, side * (back + (h2 - 0.5) * 2 * backJitter));
            const col = crowdPick(h2, NIGHT, opts.crowd || CROWD_DAY, NIGHT_STANDING);
            ctx.instance("crowd-standing",
              { o: c, r: a.r, u: a.u, t: a.t, s: [1, 0.86 + h1 * 0.2, 1], col },
              (rec) => { rec.mat(CROWD_BOX); rec.box([0, 0, 0], [0.5, 1, 0.46], TrackGraph.NODE_COLOR); },
              { kind: "crowd", k, side }, { unguarded: true });
          }
          out._mat = 0;
        }
      });
    };
    return { crowdBank, grandstandEx, grandstand, spectatorHill };
  }

  return { create, createCrowd, crowdPick, NIGHT_SEATED, NIGHT_STANDING, NIGHT_BAND };
})();
Object.freeze(SceneryStands);
