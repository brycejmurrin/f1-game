/* Apex 26 — TrackPitMesh: the starting-grid boxes and the pit paint (lane ribbon, marks, hatch, painted boxes) for
   the tracks engine. Moved verbatim from core/mesh.js (#7151, #6484 row 5); TrackMesh re-exports every name, so callers
   are unchanged. The mesh twin of core/pit.js, which lays the pit model these paint. upOf and bankOffsetAt stay TrackMesh's,
   read at CALL time (mesh.js destructures this module at eval, so it loads first). */
const TrackPitMesh = (function () {
  "use strict";

  const __M = Math;

  const { cross } = TrackGeom;
  const upOf = (track, k) => TrackMesh.upOf(track, k);
  const bankOffsetAt = (track, k, o) => TrackMesh.bankOffsetAt(track, k, o);
  function finishSteps(it) {
    for (;;) { const r = it.next(); if (r.done) return r.value; }
  }

  // ---- STARTING GRID ----------------------------------------------------
  //
  // gridSlot() is the ONE definition of where slot `i` sits. js/game.js's
  // gridUp() places the cars from it and buildGridBoxes() paints the boxes from
  // it, so the paint cannot drift away from the cars — which it silently would
  // if each file carried its own copy of these constants.
  //
  // 8 m between slots is the real FIA pitch. Pole sits 14 m before the line.
  // The lateral stagger is symmetric here, unlike a real grid: 40% of the local
  // half-width, capped at 3 m, P1 left.
  // The DEFAULT box count — 11 fixed teams x 2 seats. It is a default and not a
  // constant because the field is not always 22: selecting MY TEAM adds a car
  // (and a MY TEAM career adds two), so the painted grid has to follow the
  // field or the last car lines up on bare tarmac — easy to miss, because the
  // box is behind you on the formation lap. buildGridBoxes() takes the count;
  // callers that do not know the field (tools, the VM builds, the circuit
  // sweeps) get this.
  const GRID_SLOTS = 22;
  const _gsSmp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
  function gridSlot(track, i) {
    let s = track.total - 14 - i * 8;
    s %= track.total; if (s < 0) s += track.total;
    TrackSpline.sample(track, s, _gsSmp);
    return { s, x: (i % 2 === 0 ? -1 : 1) * __M.min(_gsSmp.hw * 0.4, 3) };
  }

  // The painted boxes. APPENDED to the caller's buffers (tracks.js hands us the
  // start-line decal's own `out`), so they ride that mesh: same decal material,
  // same depthBias, same free path, same hideMeshes toggle, no new draw call.
  //
  // Open-coded quads ON PURPOSE — TrackGeom's emitters are traced by
  // tools/track/coplanar-audit.cjs, and a grid of addBox would land in every
  // circuit's coplanar baseline. buildStartLine open-codes for the same reason.
  //
  // Real geometry: a 2.7 m box (widened 20 cm in 2023), front and side lines
  // only — it is open at the rear, and legality is judged on the front tyres
  // being inside the front and side lines. The front line sits 2.0 m ahead of
  // the slot, so the front axle (car-local z 1.7) is inside it. The FIA's yellow
  // guide line goes just behind the front line, with a gap: two painted quads
  // that OVERLAP would z-fight, and a gap is cheaper than a second lift value.
  const BOX_HALF_W = 1.35, GRID_BOX_LEN = 5.0, BOX_FRONT = 2.0;
  // 0.20, deliberately bolder than the ~0.10-0.12 m of the real thing, for
  // LEGIBILITY, not because anything was broken. Measured 2026-09-01 by tinting
  // GUIDE_COL to an unmistakable magenta and counting only those pixels in one
  // top-down grid frame (a plain "is it yellow" test is useless here — it also
  // matches sand and kerbs, and counted 1032 px where the true figure was 247):
  //
  //     paint width   guide px, far half   guide px, whole frame
  //     0.12 m        32                   178
  //     0.20 m        45                   247
  //
  // The paint reaches EVERY slot at every distance in both cases — y 13 to y 606
  // of a 640 px frame, the full length of the grid — so there is no dropout to
  // fix; the far boxes were simply thin enough to read as absent. Widening buys
  // 1.4x the paint pixels, tracking the 1.67x width ratio. Depth bias was also
  // measured here and does NOT govern these quads: [-1,-2] against [-16,-32]
  // moved 468 of 640000 px, and a deliberately absurd [-600,-1200] moved 1261.
  const PAINT_W = 0.20, GUIDE_GAP = 0.06, GUIDE_W = 0.20, GUIDE_OUT = 0.6;
  const GRID_LIFT = 0.05;         // along the road normal, matching buildStartLine
  const GUIDE_COL = [0.92, 0.78, 0.12];
  function buildGridBoxes(track, out, slots) {
    const n = Math.max(2, Math.round(slots > 0 ? slots : (track._gridSlots || GRID_SLOTS)));
    const white = track.def.palette.line || [0.95, 0.95, 0.98];
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    for (let i = 0; i < n; i++) {
      const slot = gridSlot(track, i);
      TrackSpline.sample(track, slot.s, smp);
      const r = TrackGeom.norm(smp.r), t = TrackGeom.norm(smp.t);
      const u = TrackGeom.norm(cross(r, t));
      const P = smp.p, edge = __M.max(1.0, smp.hw - 0.2);
      // Held to the tarmac: a narrow street circuit must not get a box line
      // painted out on the runoff. (Not M4.clamp — this is a fixed +-edge rail,
      // and naming it `clamp` would shadow the shared one.)
      const onRoad = (o) => __M.max(-edge, __M.min(edge, o));
      const strip = (o0, o1, d0, d1, c) => {
        const base = out.pos.length / 3;
        const vert = (o, d) => {
          out.pos.push(P[0] + r[0] * o + t[0] * d + u[0] * GRID_LIFT,
                       P[1] + r[1] * o + t[1] * d + u[1] * GRID_LIFT,
                       P[2] + r[2] * o + t[2] * d + u[2] * GRID_LIFT);
          out.nrm.push(u[0], u[1], u[2]);
          out.col.push(c[0], c[1], c[2]);
        };
        // Same CCW winding as the road and as buildStartLine.
        vert(o0, d0); vert(o1, d0); vert(o0, d1); vert(o1, d1);
        out.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      };
      const oL = onRoad(slot.x - BOX_HALF_W), oR = onRoad(slot.x + BOX_HALF_W);
      const dF = BOX_FRONT, dB = BOX_FRONT - GRID_BOX_LEN;
      strip(oL, oR, dF - PAINT_W, dF, white);                       // front line
      strip(oL, oL + PAINT_W, dB, dF, white);                       // left side
      strip(oR - PAINT_W, oR, dB, dF, white);                       // right side
      const gF = dF - PAINT_W - GUIDE_GAP;                          // clear of the front line
      strip(onRoad(oL - GUIDE_OUT), onRoad(oR + GUIDE_OUT), gF - GUIDE_W, gF, GUIDE_COL);
    }
    return out;
  }

  // ── The pit lane, as an actual second road ──────────────────────────────────
  // The complex's TARMAC and its PAINT, built from track.pit (js/track/core/pit.js)
  // and nothing else: the entry road peeling off the racing surface, the fast
  // lane, the corridor, the working lane out to the garage line, and the exit
  // road blending back — one ribbon per node, its rails the model's bands
  // scaled by the model's easing. The wall, the platform and the garages are
  // 3D and live in js/track/scenery/pits.js; this is what lies on the ground.
  //
  // APPENDED to the start-line decal's buffers, like buildGridBoxes, and for the
  // same three reasons: it is flat paint-and-tarmac on the ground, it needs the
  // decal's depth bias to sit over the verge without z-fighting, and riding a
  // mesh all three backends already draw means GLX, WGX and TLX get it with no
  // per-backend work.
  const PIT_LIFT = 0.05;          // along the road normal, matching buildStartLine
  // PAINT ON THE LANE — the entry/exit lines, the chevrons, the boxes — rides
  // the ribbon's OWN surface this much higher. All of it shares the ribbon's
  // mesh and depth bias, so geometry is the only thing between them, and it
  // used to be none: flat planes at PIT_LIFT off one spline sample, which sat
  // BELOW the lane on 140 of Monza's 240 box vertices (-6.5..+8.4 mm), 144 of
  // Bahrain's and +-29 mm on Spa, the chevrons to -16 mm. pitPaint() lays each
  // vertex on the ribbon (laneAt) and cuts the quad at every node it crosses,
  // so no chord sags through a crease (tests/unit/pit-complex.test.mjs: >= 10 mm).
  const PIT_PAINT = 0.015;
  // The ribbon's vertex at node k, lateral `lat` (world-right, from the
  // centreline): buildPitLane's rule, so laneAt() and the ribbon cannot differ.
  function laneVert(track, k, lat, lift) {
    const u = upOf(track, k), by = bankOffsetAt(track, k, lat) + PIT_LIFT + lift;
    return [track.px[k] + track.rx[k] * lat + u[0] * by,
            track.py[k] + track.ry[k] * lat + u[1] * by,
            track.pz[k] + track.rz[k] * lat + u[2] * by];
  }
  // …and between nodes, lerped along the arc: the surface the ribbon's quads draw.
  function laneAt(track, s, lat, lift) {
    const n = track.n, L = track.total, fi = ((s % L + L) % L) / L * n;
    const i = Math.floor(fi) % n, f = fi - Math.floor(fi);
    const A = laneVert(track, i, lat, lift), B = laneVert(track, (i + 1) % n, lat, lift);
    return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, A[2] + (B[2] - A[2]) * f];
  }
  // One flat paint quad ON the lane, PIT_PAINT above it: rows at arc s + lon0
  // and s + lon1, laterals [a0, a1] on the first and [b0, b1] on the second
  // (b0 === b1 closes a triangle), cut at every node between. Rows ascend in
  // arc and laterals in world-right, so every triangle faces UP like the road
  // and the grid boxes — four of the five box quads were wound DOWN, and the
  // decal mesh is drawn single-sided, so they were culled on every backend.
  function pitPaint(track, out, s, lon0, lon1, a0, a1, b0, b1, col, nrm) {
    if (lon1 < lon0) { [lon0, lon1, a0, a1, b0, b1] = [lon1, lon0, b0, b1, a0, a1]; }
    const ds = track.total / track.n, rows = [lon0];
    for (let c = (Math.floor((s + lon0) / ds) + 1) * ds - s; c < lon1 - 1e-4; c += ds) if (c > lon0 + 1e-4) rows.push(c);
    rows.push(lon1);
    let prev = null;
    for (const lon of rows) {
      const t = lon1 > lon0 ? (lon - lon0) / (lon1 - lon0) : 0;
      const l0 = a0 + (b0 - a0) * t, l1 = a1 + (b1 - a1) * t;
      const row = [laneAt(track, s + lon, Math.min(l0, l1), PIT_PAINT), laneAt(track, s + lon, Math.max(l0, l1), PIT_PAINT)];
      if (prev) {
        const base = out.pos.length / 3;
        for (const P of [prev[0], prev[1], row[0], row[1]]) {
          out.pos.push(P[0], P[1], P[2]); out.nrm.push(nrm[0], nrm[1], nrm[2]); out.col.push(col[0], col[1], col[2]);
        }
        out.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
      prev = row;
    }
  }
  const PIT_LINE_W = 0.10;        // FIM §4.11.10: 10 cm lines
  const PIT_EDGE_W = 0.15;        // the lane's wall-side edge, a little bolder
  // The lane is laid in the CIRCUIT's asphalt (track.asphaltCol, buildRoad) and
  // shaded from it — the ribbon and the road it peels off must be one surface.
  // This is only the fallback for a track built without a road mesh.
  const PIT_TARMAC = [0.135, 0.145, 0.165];
  function buildPitLane(track, out) {
    return finishSteps(buildPitLaneSteps(track, out));
  }

  function* buildPitLaneSteps(track, out) {
    const p = track.pit;
    if (!p) return out;
    const { hw, n, total: L } = track;
    const white = track.def.palette.line || [0.95, 0.95, 0.98];
    const sd = p.side, o = p.off, ds = L / n;
    // The circuit's own asphalt (buildRoad), so the lane and the road it peels
    // off are the SAME surface; the working lane and the apron are shades of it
    // rather than unrelated greys.
    const road = track.asphaltCol || PIT_TARMAC;
    const shade = (f) => [road[0] * f, road[1] * f, road[2] * f];
    const TARMAC = shade(0.94), WORK = shade(1.12), APRON = shade(1.34);
    // The bands at one node as [offset beyond hw, colour of the band that starts
    // here], ascending outward. On the entry and exit roads (before the wall has
    // grown) the lane's inner edge is DASHED — it is the track edge you may
    // cross — and solid once the wall stands beside it.
    const bands = (k) => {
      const w = p.w[k];
      if (!(w > 0.01)) return null;
      const v = p.v[k], b = p.b ? p.b[k] : w;
      // The CORRIDOR and the WORKING lane ride `b` — they exist where the bays
      // do (TrackPit) — so the entry road, the exit road and the stretches
      // between are the fast lane alone. The APRON then paves everything from
      // the lane's outer edge to the complex's flattened FOOTPRINT: that ground
      // is already level (js/track/core/surface.js holds it flat to `keep`) and
      // was the circuit's own terrain, so the entrance and the exit had a strip
      // of GRASS beside them where the lane had narrowed. A pit complex is
      // paved end to end; this is the paving.
      const fi = o.fastIn * v, fo = o.fastOut * w;
      const co = fo + (o.corrOut - o.fastOut) * b, wo = co + (o.workOut - o.corrOut) * b;
      const apron = Math.max(wo, o.outer * w + 0.3);
      const dash = Math.floor((k * ds) / 2) % 2 === 0;
      const innerCol = v < 0.5 ? (dash ? white : TARMAC) : white;
      const edge = Math.min(PIT_EDGE_W, Math.max(0, fo - fi) * 0.5);
      const lw = Math.min(PIT_LINE_W, Math.max(0, co - fo) * 0.3);
      // …and the VERGE, from the racing surface's own edge out to the lane's
      // inner edge, where the platform and the wall stand. That strip was bare
      // terrain — the green band between the road and the pit wall in every
      // shot of the entrance and the exit — because the ribbon started at
      // `fastIn`. Paved, the complex reads as one surface from the white line
      // to the garage line.
      return [
        [0, TARMAC],
        [fi, innerCol], [fi + edge, TARMAC], [Math.max(fi + edge, fo - lw), white], [fo, TARMAC],
        [Math.max(fo, co - lw), white], [co, WORK], [Math.max(co, wo - lw), white], [wo, APRON],
        [apron, null],
      ];
    };
    const at = (k, lat) => laneVert(track, k, lat, 0);
    // World-right ordered laterals so the winding matches the road on either side.
    const lat = (k, off) => sd * (hw[k] + off);
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      if (k && k % 64 === 0) yield;
      const a = bands(k), b = bands(k2);
      if (!a || !b) continue;
      const ua = upOf(track, k), ub = upOf(track, k2);
      for (let i = 0; i + 1 < a.length; i++) {
        const c = a[i][1];
        if (!c) continue;
        if (Math.abs(a[i + 1][0] - a[i][0]) < 0.02 && Math.abs(b[i + 1][0] - b[i][0]) < 0.02) continue;
        const l0 = sd > 0 ? lat(k, a[i][0]) : lat(k, a[i + 1][0]);
        const l1 = sd > 0 ? lat(k, a[i + 1][0]) : lat(k, a[i][0]);
        const m0 = sd > 0 ? lat(k2, b[i][0]) : lat(k2, b[i + 1][0]);
        const m1 = sd > 0 ? lat(k2, b[i + 1][0]) : lat(k2, b[i][0]);
        const base = out.pos.length / 3;
        const vert = (P, u) => {
          out.pos.push(P[0], P[1], P[2]);
          out.nrm.push(u[0], u[1], u[2]);
          out.col.push(c[0], c[1], c[2]);
        };
        vert(at(k, l0), ua); vert(at(k, l1), ua);
        vert(at(k2, m0), ub); vert(at(k2, m1), ub);
        out.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }
    return buildPitMarks(track, out);
  }

  // THE LANE'S PAINT, appended after the ribbon it lies on (buildPitLane calls
  // it last; exported so tests/unit/pit-complex.test.mjs can measure it against
  // the ribbon alone). Every quad goes through pitPaint(), PIT_PAINT above it.
  function buildPitMarks(track, out) {
    const p = track.pit;
    if (!p) return out;
    const { n, total: L } = track, sd = p.side, o = p.off;
    const white = track.def.palette.line || [0.95, 0.95, 0.98];
    // THE ENTRY LINE AND THE EXIT LINE: a continuous 10 cm line across the
    // whole lane where the limiter comes on and where it goes off (FIM §4.11.10.1/.2).
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    for (const s of [p.sIn, p.sOut]) {
      const k = ((Math.round((s / L) * n) % n) + n) % n;
      if (!(p.w[k] > 0.5)) continue;
      TrackSpline.sample(track, s, smp);
      const uu = TrackGeom.norm(cross(TrackGeom.norm(smp.r), TrackGeom.norm(smp.t)));
      const x0 = sd * (smp.hw + o.fastIn * p.v[k] + 0.05), x1 = sd * (smp.hw + o.workOut * p.w[k] - 0.05);
      pitPaint(track, out, s, -0.05, 0.05, x0, x1, x0, x1, white, uu);
    }
    // ARROWS down the entry road: a white chevron every 12 m on the peel's
    // own centre, pointing into the lane — the paint a driver reads before
    // any board. Skipped while the road is still a sliver (w < 0.25).
    for (let d = 10; d < p.entryRoadM - 4; d += 12) {
      const s = ((p.sA + d) % L + L) % L, k = ((Math.round((s / L) * n) % n) + n) % n;
      if (!(p.w[k] > 0.25)) continue;
      TrackSpline.sample(track, s, smp);
      const uu = TrackGeom.norm(cross(TrackGeom.norm(smp.r), TrackGeom.norm(smp.t)));
      const xc = sd * (smp.hw + (o.fastIn * p.v[k] + o.workOut * p.w[k]) * 0.5);
      pitPaint(track, out, s, -1.2, 0.5, xc - 0.16, xc + 0.16, xc - 0.16, xc + 0.16, white, uu);   // the shaft
      pitPaint(track, out, s, 0.3, 1.4, xc - 0.7, xc + 0.7, xc, xc, white, uu);                     // the head (a triangle)
    }
    return out;
  }

  /** The entry hatch as pure numbers, one stripe per entry: `s` its arc
   *  position, `x0..x1` its lateral span measured from the centreline on the
   *  pit side (inside the road edge, never over the peel line), `w` its width.
   *  From the road's start to where the wall's fade begins (`v` reaching 0.5),
   *  one stripe every 2 m, 1.2 m in from the edge. Tested on its own
   *  (tests/unit/pit-complex.test.mjs) because the painted buffer cannot
   *  tell a stripe from a chevron. */
  function pitHatch(track) {
    const p = track && track.pit, out = [];
    if (!p || p.painted || !(p.entryRoadM > 0)) return out;
    const L = track.total, n = track.n, W = 1.2;
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    for (let d = 2; d < p.entryRoadM; d += 2) {
      const s = ((p.sA + d) % L + L) % L, k = ((Math.round((s / L) * n) % n) + n) % n;
      if (p.v[k] >= 0.5) break;
      TrackSpline.sample(track, s, smp);
      out.push({ s, x0: smp.hw - W, x1: smp.hw - 0.05, w: W });
    }
    return out;
  }

  /** THE HATCH, into the ROAD buffer: the FIA no-go fill on the road side of
   *  the peel line, a 45° white stripe every 2 m over the entry road's first
   *  stretch (pitHatch above). In the road's own buffer, not the decal's: a
   *  stripe at PIT_LIFT in the decal mesh was invisible under SwiftShader and
   *  visible only 15 cm up. The road draws with NO depth bias (js/game.js
   *  _wmRoadDryD — a road pulled toward the camera hid the cars standing on
   *  it), so only geometry keeps this above the asphalt: 2 cm over the road's
   *  +0.02. At 1 cm a spline sample's tangent left it 5.1 mm (Spa) to 9.1 mm
   *  (Monza) over the node-built road — 15+ mm now, measured in
   *  tests/unit/pit-complex.test.mjs. `trk` carries hw = 0 so the
   *  fragment-side marking SDF (roadMarkings) leaves it alone, as it does
   *  the kerbs. Paint, not prims: nothing for the clip audit, nothing to hit. */
  function buildPitHatch(track, out) {
    const hatch = pitHatch(track);
    if (!hatch.length) return out;
    const { n, total: L } = track, sd = track.pit.side;
    const white = track.def.palette.line || [0.95, 0.95, 0.98];
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    for (const h of hatch) {
      const k = ((Math.round((h.s / L) * n) % n) + n) % n;
      TrackSpline.sample(track, h.s, smp);
      const rr = TrackGeom.norm(smp.r), tt = TrackGeom.norm(smp.t), uu = TrackGeom.norm(cross(rr, tt));
      const P = (lon, x) => {
        const by = bankOffsetAt(track, k, x) + 0.04;   // the road is at +0.02 (buildRoad)
        return [smp.p[0] + rr[0] * x + tt[0] * lon + uu[0] * by,
                smp.p[1] + rr[1] * x + tt[1] * lon + uu[1] * by,
                smp.p[2] + rr[2] * x + tt[2] * lon + uu[2] * by, x];
      };
      // Laterals SORTED (lo/hi) like every road quad, so the winding faces up
      // on either pit side; a parallelogram sheared one hatch width along.
      const xa = Math.min(sd * h.x0, sd * h.x1), xb = Math.max(sd * h.x0, sd * h.x1);
      const base = out.pos.length / 3;
      for (const [lon, x] of [[-h.w, xa], [0, xb], [-h.w + 0.16, xa], [0.16, xb]]) {
        const Q = P(lon, x);
        out.pos.push(Q[0], Q[1], Q[2]); out.nrm.push(uu[0], uu[1], uu[2]); out.col.push(white[0], white[1], white[2]);
        if (out.mat) out.mat.push(TrackGeom.MAT.FLAT);
        if (out.trk) out.trk.push(h.s, x, 0);
      }
      out.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
    return out;
  }

  // THE PAINTED BOXES, one per row entry, at the positions the model laid out —
  // the same `row.boxes[i].s` js/race/pit-lane.js stops a car at and
  // js/track/scenery/pits.js puts a garage door behind. Painted in the WORKING
  // lane, 8 m long (the FIA grid slot; a real box's frontage), open at the rear
  // like the grid, with the team's colour on the front line and along the
  // garage edge. Colours are the grid's own (js/data/teams.js via TrackPit.row).
  function buildPitBoxes(track, out) {
    const p = track.pit;
    if (!p || !p.row) return out;
    const L = track.total, n = track.n, sd = p.side, o = p.off;
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    const white = track.def.palette.line || [0.95, 0.95, 0.98];
    const painted = [];
    for (const box of p.row.boxes) {
      const s = box.s;
      const k = ((Math.round((s / L) * n) % n) + n) % n;
      if (!(p.w[k] > 0.98)) continue;
      TrackSpline.sample(track, s, smp);
      const uu = TrackGeom.norm(cross(TrackGeom.norm(smp.r), TrackGeom.norm(smp.t)));
      // Each strip [lon0, lon1] x [lat0, lat1] in the box's own frame, laid on
      // the lane by pitPaint (on it, above it, facing up).
      const strip = (lon0, lon1, lat0, lat1, col) => pitPaint(track, out, s, lon0, lon1, lat0, lat1, lat0, lat1, col, uu);
      // Bay circuits paint the working lane; a bay-less complex (jeddah, jerez,
      // mont_tremblant) has none — the stop IS in the fast lane (TrackPit.at()
      // workCentre), so the box is painted across it, not on the apron past the wall.
      const lane = p.hasBays === false;
      const wi = sd * (smp.hw + (lane ? o.fastIn * p.v[k] + 0.15 : o.corrOut + 0.3));
      const wo = sd * (smp.hw + (lane ? o.fastOut * p.w[k] - 0.15 : o.workOut - 0.3));
      const x0 = Math.min(wi, wo), x1 = Math.max(wi, wo);
      const boxLen = p.row.boxLen, paint = 0.16;
      const outer = sd > 0 ? x1 : x0;
      const outerIn = sd > 0 ? x1 - 0.28 : x0 + 0.28;
      strip(boxLen / 2 - paint, boxLen / 2, x0, x1, white);                     // front line
      strip(-boxLen / 2, boxLen / 2, x0, x0 + paint, white);                    // side lines
      strip(-boxLen / 2, boxLen / 2, x1 - paint, x1, white);
      strip(boxLen / 2 + 0.25, boxLen / 2 + 0.55, x0, x1, box.col);             // the team's bar ahead
      strip(-boxLen / 2, boxLen / 2, Math.min(outer, outerIn), Math.max(outer, outerIn), box.col);   // …and along the garage edge
      painted.push(s);
    }
    p.row.painted = painted;
    return out;
  }

  // The garages are js/track/scenery/pits.js's, built into the props mesh from
  // the same row the boxes are painted from.

  return { gridSlot, buildGridBoxes, buildPitLane, buildPitLaneSteps, buildPitMarks, buildPitBoxes, pitHatch, buildPitHatch,
           GRID_SLOTS };
})();
Object.freeze(TrackPitMesh);
