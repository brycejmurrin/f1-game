/* Apex 26 — SceneryPits: the pit complex's 3D furniture, built FROM TrackPit.
   The signalling platform and pit wall swept along the lane, the entry/exit
   boards and the exit lights, and the garages — the setup screen's own bay
   (GarageScene.buildStatic) placed once per team on the row the model laid
   out, under a roof and a hospitality storey that follow the arc bay by bay.
   Nothing here decides WHERE anything is: every position is track.pit's.
   Emits with the RAW emitters on purpose — the road guard now keeps every
   other prop out of the complex, and this is the complex. */
const SceneryPits = (function () {
  "use strict";

  const PLATFORM = [0.62, 0.62, 0.60];
  const WALL = [0.82, 0.82, 0.84], WALL_TOP = [0.46, 0.47, 0.50];
  const BARRIER = [0.86, 0.86, 0.88], GLASS = [0.24, 0.34, 0.44];
  const SHELL = [0.86, 0.87, 0.89], ROOF = [0.30, 0.32, 0.36], DARK = [0.16, 0.17, 0.19];
  const POST = [0.22, 0.24, 0.28];
  // The garage-bay mesh (typed cache, GarageScene.buildStatic) lives in
  // pit-bays.js. This IIFE reads SceneryPitBays while it evaluates.

  // THE COMPLEX AS STEPS (perf hunt 7): build-props yield*s it from Tracks.buildSteps,
  // yielding after the wall and after each bay's pass; build() drains it. Every
  // yield sits between whole emissions into `out` (nothing half-written), and
  // the deferred boards / panels / crests still emit after the bays, in order.
  // A phone empties the bay cache in a `finally`: build-run.js abandons a stale
  // build with it.return(), and that must not keep the cache either (#11260 m1).
  function* buildSteps(ctx) {
    try { return yield* complexSteps(ctx); }
    finally { SceneryPitBays.clearLowTier(); }
  }
  function* complexSteps(ctx) {
    const { track, out, rawBox, rawEmit, upOf, bankOffsetAt, terrainYAt } = ctx;
    const p = track && track.pit;
    if (!p || !out) return { bays: 0, wall: false, lamps: 0 };
    if (!ctx.exteriorOnly) track.pitBays = null;   // seat() starts this build's own record, also on a finished track (#14456)
    const night = !!ctx.night;
    const lensCol = ctx.lensAlbedo ? ctx.lensAlbedo("led") : [0.96, 1.00, 1.05];
    const MAT = TrackGeom.MAT;
    const { n, total: L, px, py, pz, rx, ry, rz, tx, ty, tz, hw } = track;
    const ds = L / n, sd = p.side, o = p.off;
    const wrap = (v) => ((v % L) + L) % L;
    const kOf = (s) => M4.wrapIndex(wrap(s) / ds, n);
    // A world point at node k, lateral offset `lat` (signed, +right) and
    // height y above the (banked) road plane there.
    const at = (k, lat, y) => {
      const u = upOf(track, k);
      const by = bankOffsetAt(track, k, lat) + y;
      return [px[k] + rx[k] * lat + u[0] * by, py[k] + ry[k] * lat + u[1] * by, pz[k] + rz[k] * lat + u[2] * by];
    };
    const basisAt = (k) => [[sd * rx[k], sd * ry[k], sd * rz[k]], upOf(track, k), [tx[k], ty[k], tz[k]]];
    // The row is laid out at EXACT arc positions (the box the car stops in),
    // not at the nearest node: nodes are ~4 m apart, and a bay snapped to one
    // lands up to 2 m off its pitch — neighbouring roof slices overlapped by
    // metres and the doors did not stand behind their boxes.
    const _smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    const frameAtS = (s) => {
      TrackSpline.sample(track, wrap(s), _smp);
      const r = TrackGeom.norm(_smp.r), t = TrackGeom.norm(_smp.t);
      const u = TrackGeom.norm(TrackGeom.cross(r, t));
      return { p: [_smp.p[0], _smp.p[1], _smp.p[2]], r, t, u, hw: _smp.hw,
               basis: [[sd * r[0], sd * r[1], sd * r[2]], u, t] };
    };
    const atF = (f, lat, y, k) => {
      const by = bankOffsetAt(track, k, lat) + y;
      return [f.p[0] + f.r[0] * lat + f.u[0] * by, f.p[1] + f.r[1] * lat + f.u[1] * by, f.p[2] + f.r[2] * lat + f.u[2] * by];
    };
    const pushMat = (count, m) => { if (out.mat) for (let i = 0; i < count; i++) out.mat.push(m); };

    // A bounded folded crown on the EXISTING row. All gameplay geometry,
    // garage bays, decals and canopy lights stay in their ordinary passes.
    // Shared exact-arc stations close the roof without per-bay end caps.
    const foldedRoof = () => {
      const a = p.architecture, row = p.row, B = p.bay;
      if (!a || !row || !B || typeof rawEmit !== "function" ||
          !Array.isArray(row.boxes) || row.boxes.length < 1 || row.boxes.length > 24) return null;
      const span = wrap(row.s1 - row.s0), profile = a.roofProfile;
      if (!(span > 0) || !Number.isFinite(span) || !Array.isArray(profile)) return null;
      const stations = profile.map((knot) => knot[0]);
      for (let i = 0; i <= row.boxes.length; i++) stations.push(i / row.boxes.length);
      stations.sort((x, y) => x - y);
      const us = stations.filter((u, i) => i === 0 || u - stations[i - 1] > 1e-9);
      if (us.length < 2 || us.length > 25) return null;
      const stage = { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 };
      const roofCol = a.roofColor || ROOF, fasciaCol = a.fasciaColor || SHELL;
      const soffitCol = a.soffitColor || SHELL, edgeCol = a.edgeColor || roofCol;
      const baseY = B.h + 4.2 + 2 * TrackGeom.MIN_SEP, thickness = 0.25;
      const frames = us.map((u) => {
        const s = wrap(row.s0 + u * span), f = frameAtS(s), k = kOf(s);
        let j = 0;
        while (j + 2 < profile.length && u > profile[j + 1][0]) j++;
        const l = profile[j], r = profile[j + 1], blend = (u - l[0]) / (r[0] - l[0]);
        const heights = [l[1] + (r[1] - l[1]) * blend, l[2] + (r[2] - l[2]) * blend];
        const point = (q, y) => atF(f, sd * (f.hw + o.workOut + q), y, k);
        return { u: f.u, r: f.r, t: f.t,
                 top: [point(0, heights[0]), point(B.depth, heights[1])],
                 low: [point(0, heights[0] - thickness), point(B.depth, heights[1] - thickness)],
                 base: [point(0, baseY), point(B.depth, baseY)] };
      });
      let valid = true;
      const triangle = (points, col, material, outward) => {
        if (!valid) return;
        if (!points.every((P) => P.every(Number.isFinite))) { valid = false; return; }
        const ab = points[1].map((v, i) => v - points[0][i]);
        const ac = points[2].map((v, i) => v - points[0][i]);
        if (Math.hypot(...TrackGeom.cross(ab, ac)) < 1e-8) { valid = false; return; }
        // A warped panel's volume centroid can be ABOVE one of its top
        // triangles. Orient each triangle against its intended exterior.
        const ref = centre(points).map((v, i) => v - outward[i]);
        stage._mat = material;
        if (rawEmit(stage, points, col, ref) === false) valid = false;
      };
      const quad = (points, col, material, outward) => {
        // Changing cross-slopes or the sampled road can warp a quad. Each
        // triangle gets its own geometric normal and outward winding.
        triangle([points[0], points[1], points[2]], col, material, outward);
        triangle([points[0], points[2], points[3]], col, material, outward);
      };
      const centre = (points) => [0, 1, 2].map((axis) => points.reduce((sum, P) => sum + P[axis], 0) / points.length);
      for (let i = 0; i + 1 < frames.length; i++) {
        const l = frames[i], r = frames[i + 1];
        const up = TrackGeom.norm(l.u.map((v, axis) => v + r.u[axis]));
        const across = TrackGeom.norm(l.r.map((v, axis) => v + r.r[axis]));
        quad([l.top[0], l.top[1], r.top[1], r.top[0]], roofCol, MAT.ROOF, up);
        quad([l.base[0], r.base[0], r.base[1], l.base[1]], soffitCol, MAT.METAL, up.map((v) => -v));
        for (const side of [0, 1]) {
          const outward = across.map((v) => v * sd * (side === 0 ? -1 : 1));
          quad([l.top[side], r.top[side], r.low[side], l.low[side]], edgeCol, MAT.METAL, outward);
          quad([l.low[side], r.low[side], r.base[side], l.base[side]], fasciaCol, MAT.METAL, outward);
        }
      }
      for (const i of [0, frames.length - 1]) {
        const f = frames[i], outward = f.t.map((v) => v * (i === 0 ? -1 : 1));
        quad([f.top[0], f.top[1], f.low[1], f.low[0]], edgeCol, MAT.METAL, outward);
        quad([f.low[0], f.low[1], f.base[1], f.base[0]], fasciaCol, MAT.METAL, outward);
      }
      const vertices = stage.pos.length / 3, triangles = stage.idx.length / 3;
      if (!valid || vertices > 1400 || triangles > 500 ||
          stage.nrm.length !== stage.pos.length || stage.col.length !== stage.pos.length ||
          stage.mat.length !== vertices ||
          ![stage.pos, stage.nrm, stage.col].every((values) => Array.from(values).every(Number.isFinite)) ||
          !Array.from(stage.idx).every((index) => Number.isInteger(index) && index >= 0 && index < vertices)) return null;
      // Same staged-buffer remap as TrackModels' private appendBuffer: VM
      // primitive captures still refer to stage until shipped() maps them.
      const base = out.pos.length / 3;
      (out.__blocks || (out.__blocks = [])).push({ base, from: stage, count: vertices, id: "pit-architecture-roof" });
      for (const key of ["pos", "nrm", "col", "mat"]) {
        if (out[key]) for (const value of stage[key]) out[key].push(value);
      }
      for (const index of stage.idx) out.idx.push(base + index);
      return { vertices, triangles, segments: us.length - 1, spanM: span };
    };

    // ── 1. The platform, the wall and the lane-side barrier ────────────────
    // Swept along the nodes where the wall has grown (v ~ 1): one continuous
    // strip per profile, so consecutive segments share no end caps and the
    // coplanar audit sees a wall rather than a hundred boxes. Profile points
    // are (offset beyond hw, height) and wind CCW seen from ahead.
    // The SIGNS (js/garage/pit-signs.js paints the atlas, game.js draws the
    // decal): twelve fascia cells on the lintels (§3) and the BOARDS —
    // cells 12 and 13 of the same atlas, on posts (TrackPit.SIGN.boards).
    // Corners [BL, BR, TR, TL] as seen by the reader, V flipped for the
    // FLIP_Y upload, U not (a world-space quad on the identity).
    const S = typeof TrackPit !== "undefined" ? TrackPit.SIGN : null;
    const signs = { pos: [], nrm: [], uv: [], idx: [], cells: [], boards: [], panels: [], crests: [], anchors: [], centre: null };
    // A lettered board on a post at node k, its face toward the oncoming
    // driver (normal -t; the reader's right is the road's +r), `cell` of the
    // atlas. The face is the decal; a dark body a few centimetres behind it
    // gives it a back and something for the decal's depth test.
    // Deferred until after the fascias (§3), so quad i is fascia i for the
    // twelve and the boards follow: the painter and the tests index them so.
    const boardsWanted = [];
    const boardAt = (k, lat, y, cell) => { if (S) boardsWanted.push([k, lat, y, cell]); };
    const emitBoard = (k, lat, y, cell) => {
      const c = at(k, lat, y), r = [rx[k], ry[k], rz[k]], u = upOf(track, k), t = [tx[k], ty[k], tz[k]];
      const hw2 = S.boardW / 2, hh = S.boardH / 2;
      const P = (sx, sy) => [c[0] + r[0] * sx * hw2 + u[0] * sy * hh, c[1] + r[1] * sx * hw2 + u[1] * sy * hh, c[2] + r[2] * sx * hw2 + u[2] * sy * hh];
      const corners = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)];
      const cx = (cell % S.cols) * S.cellW, cy = Math.floor(cell / S.cols) * S.cellH;
      const uL = cx / S.w, uR = (cx + S.cellW) / S.w, vT = 1 - cy / S.h, vB = 1 - (cy + S.cellH) / S.h;
      const uvs = [[uL, vB], [uR, vB], [uR, vT], [uL, vT]];
      const base = signs.pos.length / 3;
      for (let i = 0; i < 4; i++) {
        signs.pos.push(corners[i][0], corners[i][1], corners[i][2]);
        signs.nrm.push(-t[0], -t[1], -t[2]);
        signs.uv.push(uvs[i][0], uvs[i][1]);
      }
      signs.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      signs.boards.push({ cell, k });
      signs.anchors.push(c);
      const bs = basisAt(k);
      rawBox(out, [c[0] + t[0] * 0.05, c[1] + t[1] * 0.05, c[2] + t[2] * 0.05], [S.boardW + 0.06, S.boardH + 0.06, 0.06], DARK, bs);
      const postH = y - hh;
      rawBox(out, at(k, lat, postH / 2), [0.07, postH, 0.07], POST, bs);
    };
    // A team's crest PANEL on the pit wall opposite its bay (asked: the
    // team's logo on the wall outside): the bay's own atlas cell again, at
    // the cell's aspect, standing on the wall's top on a dark plate, and
    // read from BOTH sides — the lane face (normal +sd·r, the reader's right
    // +sd·t) for the driver in the lane, the track face (normal -sd·r, right
    // -sd·t) for the chase and TV cameras, the side a real pit wall shows
    // its names to. After the boards, so quad i is fascia i, then the
    // boards, then two quads per bay (lane, track): the painter and the
    // tests index them so.
    const panelsWanted = [];
    const panelAt = (f, k, cell) => { if (S) panelsWanted.push([f, k, cell]); };
    const PANEL_SCALE = 0.46, WALL_TOP_Y = 1.42;
    const emitPanel = (f, k, cell) => {
      const pw = S.quadW * PANEL_SCALE, ph = S.quadH * PANEL_SCALE;
      const wallLat = sd * (f.hw + p.bands.verge + 0.125);
      const cx = (cell % S.cols) * S.cellW, cy = Math.floor(cell / S.cols) * S.cellH;
      const uL = cx / S.w, uR = (cx + S.cellW) / S.w, vT = 1 - cy / S.h, vB = 1 - (cy + S.cellH) / S.h;
      const uvs = [[uL, vB], [uR, vB], [uR, vT], [uL, vT]];
      for (const face of [1, -1]) {                       // +1 the lane face, -1 the track face
        const c = atF(f, wallLat - sd * (face > 0 ? 0 : 0.08), WALL_TOP_Y + 0.03 + ph / 2, k);
        const right = [face * sd * f.t[0], face * sd * f.t[1], face * sd * f.t[2]], up = f.u;
        const nrm = [face * sd * f.r[0], face * sd * f.r[1], face * sd * f.r[2]];
        const P = (sx, sy) => [c[0] + right[0] * sx * pw / 2 + up[0] * sy * ph / 2,
                               c[1] + right[1] * sx * pw / 2 + up[1] * sy * ph / 2,
                               c[2] + right[2] * sx * pw / 2 + up[2] * sy * ph / 2];
        const corners = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)];
        const base = signs.pos.length / 3;
        for (let i = 0; i < 4; i++) {
          signs.pos.push(corners[i][0], corners[i][1], corners[i][2]);
          signs.nrm.push(nrm[0], nrm[1], nrm[2]);
          signs.uv.push(uvs[i][0], uvs[i][1]);
        }
        signs.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        signs.panels.push({ cell, k, face: face > 0 ? "lane" : "track" });
      }
      // The plate: a centimetre behind the decal, and grounded THROUGH the
      // wall — its body runs from the ground to the panel's top inside the
      // wall's 25 cm (the wall is a swept strip the float sweep cannot see
      // as a support, so a plate that merely sat on its top read as 1.44 m
      // of floating scenery on every circuit); only the part above the top
      // shows.
      const top = WALL_TOP_Y + 0.06 + ph;
      rawBox(out, atF(f, wallLat - sd * 0.04, top / 2, k), [0.06, top, pw + 0.06], DARK, f.basis);
    };
    // The team's CREST on the outside wall (asked): its square crest cell
    // (TrackPit.SIGN.crests, the crest alone on the team's colour) as a
    // plaque a centimetre proud of the door's approach-side pier — the pier
    // itself is the backing — facing the lane like the fascia. After the
    // panels in the quad order.
    const crestsWanted = [];
    const crestAt = (f, k, i, along) => { if (S && S.crests && i < S.crests) crestsWanted.push([f, k, i, along]); };
    const emitCrest = (f, k, i, along) => {
      const cw = S.crestW, h = f.hw;
      const lat = sd * (h + p.off.workOut - 0.13 - 0.125 - 0.01);   // the pier's lane face, a centimetre proud
      const c0 = atF(f, lat, S.crestY0 + cw / 2, k);
      const c = [c0[0] + f.t[0] * along, c0[1] + f.t[1] * along, c0[2] + f.t[2] * along];
      const right = [-sd * f.t[0], -sd * f.t[1], -sd * f.t[2]], up = f.u, nrm = [-sd * f.r[0], -sd * f.r[1], -sd * f.r[2]];
      const P = (sx, sy) => [c[0] + right[0] * sx * cw / 2 + up[0] * sy * cw / 2,
                             c[1] + right[1] * sx * cw / 2 + up[1] * sy * cw / 2,
                             c[2] + right[2] * sx * cw / 2 + up[2] * sy * cw / 2];
      const corners = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)];
      const cx = (i % S.crestCols) * S.crestPx, cy = S.crestY + Math.floor(i / S.crestCols) * S.crestPx;
      const uL = cx / S.w, uR = (cx + S.crestPx) / S.w, vT = 1 - cy / S.h, vB = 1 - (cy + S.crestPx) / S.h;
      const uvs = [[uL, vB], [uR, vB], [uR, vT], [uL, vT]];
      const base = signs.pos.length / 3;
      for (let q = 0; q < 4; q++) {
        signs.pos.push(corners[q][0], corners[q][1], corners[q][2]);
        signs.nrm.push(nrm[0], nrm[1], nrm[2]);
        signs.uv.push(uvs[q][0], uvs[q][1]);
      }
      signs.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      signs.crests.push({ cell: i, k });
    };

    // The entrance lamps' GREEN aspect: a quad a centimetre proud of the RED
    // face, on the atlas's green signal cell, in its OWN buffer
    // (track.pitSignal) so the painter can draw it only while the lane is open
    // TO YOU — the props mesh is built once, your pit stop is not. Red is the
    // steady state, and the pair goes green on the lap you are called in.
    const signal = { pos: [], nrm: [], uv: [], idx: [], quads: [] };
    let entryLamps = 0;
    const signalAt = (k, face, bs) => {
      if (!S || !S.signals) return;
      const w = S.signalW / 2, right = bs[0], up = bs[1], t = bs[2];
      const c = [face[0] - t[0] * 0.07, face[1] - t[1] * 0.07, face[2] - t[2] * 0.07];   // the aspect is 0.12 deep: its −t face + 1 cm
      const P = (sx, sy) => [c[0] + right[0] * sx * w + up[0] * sy * w, c[1] + right[1] * sx * w + up[1] * sy * w, c[2] + right[2] * sx * w + up[2] * sy * w];
      const corners = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)];
      const cx = 0, cy = S.signalY;                                          // cell 0: GREEN (cell 1, RED, is the painted face)
      const uL = cx / S.w, uR = (cx + S.signalPx) / S.w, vT = 1 - cy / S.h, vB = 1 - (cy + S.signalPx) / S.h;
      const uvs = [[uL, vB], [uR, vB], [uR, vT], [uL, vT]];
      const base = signal.pos.length / 3;
      for (let q = 0; q < 4; q++) {
        signal.pos.push(corners[q][0], corners[q][1], corners[q][2]);
        signal.nrm.push(-t[0], -t[1], -t[2]);
        signal.uv.push(uvs[q][0], uvs[q][1]);
      }
      signal.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      signal.quads.push({ k, cell: 0 });
    };

    let wallBuilt = false;
    if (p.hasWall) {
      const b = p.bands;
      // Nodes from `s0` forward while `keep(k)` holds, over at most `maxM`.
      // `seekM` lets the run SEARCH for its start: without it the walk breaks
      // on the first node, so a start that lands one step short of the keep
      // yields an EMPTY list and sweep() builds nothing at all.
      // Without `seekM` the start is taken as given, so the runs that already
      // begin on a satisfied node are untouched.
      const nodesFrom = (s0, keep, maxM, seekM) => {
        let s0b = s0;
        for (let d = 0; d < (seekM || 0) && !keep(kOf(s0b)); d += ds) s0b = wrap(s0b + ds);
        const list = [];
        for (let s = s0b; ; s = wrap(s + ds)) {
          const k = kOf(s);
          if (!keep(k)) break;
          if (!(list.length && list[list.length - 1] === k)) list.push(k);
          if (wrap(s - s0b) >= maxM || list.length > n) break;
        }
        return list;
      };
      // The wall's fade FINISHES at `sIn`, so whether the node at `sIn` has
      // reached 0.98 is node-grid luck: Magny-Cours sat at 0.954, Mexico and
      // Monaco at 0.97, and all three lost the platform, the wall, its rail
      // and the lane-side barrier — every sweep below — to an empty run.
      // Seek forward to the wall's own first node, the way the lamp gate
      // already does a few dozen lines down (`kGate`).
      const ks = nodesFrom(p.sIn, (k) => p.v[k] >= 0.98, p.lenM, 24);
      // `shift(k)`, when given, slides the whole profile laterally per node.
      const sweep = (ks, profile, col, mat, shift, blockId) => {
        if (ks.length < 2) return;
        const vert0 = out.pos.length / 3;
        const m = profile.length;
        const latOf = (k, q) => sd * (hw[k] + q[0] + (shift ? shift(k) : 0));
        for (let i = 0; i + 1 < ks.length; i++) {
          const k = ks[i], k2 = ks[i + 1];
          for (let e = 0; e < m; e++) {
            const a = profile[e], c = profile[(e + 1) % m];
            const A = at(k, latOf(k, a), a[1]), B = at(k, latOf(k, c), c[1]);
            const C = at(k2, latOf(k2, a), a[1]), D = at(k2, latOf(k2, c), c[1]);
            // Outward normal of this face of the extrusion: (along) x (around),
            // flipped by the side so the strip faces out on either side.
            const ax = C[0] - A[0], ay = C[1] - A[1], az = C[2] - A[2];
            const bx = B[0] - A[0], by = B[1] - A[1], bz = B[2] - A[2];
            let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
            const len = Math.hypot(nx, ny, nz) || 1; nx /= len; ny /= len; nz /= len;
            if (sd < 0) { nx = -nx; ny = -ny; nz = -nz; }
            const base = out.pos.length / 3;
            for (const P of [A, B, C, D]) { out.pos.push(P[0], P[1], P[2]); out.nrm.push(nx, ny, nz); out.col.push(col[0], col[1], col[2]); }
            pushMat(4, mat);
            if (sd > 0) out.idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
            else out.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
          }
        }
        // End caps, so the strip is closed where it starts and stops.
        for (const [k, flip] of [[ks[0], sd < 0], [ks[ks.length - 1], sd > 0]]) {
          const base = out.pos.length / 3;
          const t = [tx[k], ty[k], tz[k]];
          const nrm = flip ? t : [-t[0], -t[1], -t[2]];
          for (const q of profile) { const P = at(k, latOf(k, q), q[1]); out.pos.push(P[0], P[1], P[2]); out.nrm.push(nrm[0], nrm[1], nrm[2]); out.col.push(col[0], col[1], col[2]); }
          pushMat(m, mat);
          for (let e = 1; e + 1 < m; e++) {
            if (flip) out.idx.push(base, base + e + 1, base + e); else out.idx.push(base, base + e, base + e + 1);
          }
        }
        // S4: tag the strip so clip/coplanar/float can name pit-wall / etc.
        // Keep tip winding (TrackGeom.emit here coplanar-fought bay panels and
        // left hungaroring entry lamps floating over an unmatched platform).
        const count = out.pos.length / 3 - vert0;
        if (count > 0) {
          (out.__blocks || (out.__blocks = []))
            .push({ base: vert0, count, id: blockId || "pit-sweep" });
        }
      };
      const v0 = b.verge, v1 = b.verge + b.platform;
      // Platform: 35 cm above the lane (FIM §9.2).
      sweep(ks, [[v0, 0], [v1, 0], [v1, 0.35], [v0, 0.35]], PLATFORM, MAT.CONCRETE, null, "pit-platform");
      yield;
      // The pit wall on the TRACK side of the platform: 25 cm thick, 1 m high.
      sweep(ks, [[v0, 0.35], [v0 + 0.25, 0.35], [v0 + 0.25, 1.35], [v0, 1.35]], WALL, MAT.CONCRETE, null, "pit-wall");
      yield;
      sweep(ks, [[v0 - 0.02, 1.35], [v0 + 0.27, 1.35], [v0 + 0.27, 1.42], [v0 - 0.02, 1.42]], WALL_TOP, MAT.METAL, null, "pit-wall-cap");
      yield;
      // The 65 cm barrier between the platform and the lane.
      sweep(ks, [[v1 - 0.10, 0.35], [v1, 0.35], [v1, 1.0], [v1 - 0.10, 1.0]], BARRIER, MAT.METAL, null, "pit-lane-barrier");
      wallBuilt = ks.length >= 2;
      yield;

      // ── 1b. THE EXIT WALL: the pit wall carried on down the exit road ────
      // From the platform's line at the exit line to the road edge as the
      // wall fades (verge · v, the same easing the lane's inner edge follows),
      // then along the edge while the road keeps EXIT_WALL_W of its width —
      // a serviced car rejoins where the wall ends, not through it, and a
      // car on the track cannot cut across the exit road (game.js clamps
      // both sides off the same numbers). There was no wall here at all.
      const EXW = typeof TrackPit !== "undefined" && TrackPit.EXIT_WALL_W != null ? TrackPit.EXIT_WALL_W : 0.75;
      const kx = nodesFrom(p.sOut, (k) => p.w[k] >= EXW, p.exitRoadM);
      const slide = (k) => v0 * p.v[k];
      sweep(kx, [[-0.05, 0], [0.30, 0], [0.30, 1.0], [-0.05, 1.0]], WALL, MAT.CONCRETE, slide, "pit-exit-wall");
      sweep(kx, [[-0.07, 1.0], [0.32, 1.0], [0.32, 1.07], [-0.07, 1.07]], WALL_TOP, MAT.METAL, slide, "pit-exit-wall-cap");
      yield;

      // ── 1d. THE OUTER WALL: the lane's far side, wherever a bay is not ────
      // Along the ribbon's outer edge — the garage line, scaled by the
      // ribbon's own width on the roads — from where the entry road peels
      // off to where the exit road rejoins, leaving the row of bays and race
      // control to stand in it. With the platform wall, the exit wall and
      // this, the lane is walled on both sides from entrance to exit; the
      // driving boundary (TrackPit.openBoundary) stops a car's side at it.
      // …at the LANE's own outer edge (TrackPit.outerAt), which is the garage
      // line where the bays are and the fast lane's far side on the entry and
      // exit roads — at full width for the whole window, an entrance with no
      // garage beside it for 100-238 m would be as wide as the service area.
      // What it walls off is the APRON, paved (TrackMesh.buildPitLane).
      const outerShift = (k) => (typeof TrackPit !== "undefined" && TrackPit.outerAt
        ? TrackPit.outerAt(p, k) : o.workOut * p.w[k]);
      const outerWall = (ks2) => {
        sweep(ks2, [[0.02, 0], [0.32, 0], [0.32, 1.0], [0.02, 1.0]], WALL, MAT.CONCRETE, outerShift, "pit-outer-wall");
        sweep(ks2, [[0.0, 1.0], [0.34, 1.0], [0.34, 1.07], [0.0, 1.07]], WALL_TOP, MAT.METAL, outerShift, "pit-outer-wall-cap");
      };
      const hasRibbon = (k) => p.w[k] > 0.02;
      if (p.hasBays && p.row) {
        const gap0 = wrap(p.row.s0 - 0.5), gap1 = wrap(p.row.s1 + p.row.tail + 0.5);   // …to race control's far face
        outerWall(nodesFrom(wrap(p.sA + 6), hasRibbon, Math.max(0, wrap(gap0 - p.sA) - 6)));
        outerWall(nodesFrom(gap1, hasRibbon, wrap(p.sB - gap1)));
      } else {
        outerWall(nodesFrom(wrap(p.sA + 6), hasRibbon, wrap(p.sB - p.sA) - 6));
      }
      yield;

      // ── 1c. CONES down the entry road's inner edge ───────────────────────
      // Where the wall has not grown the peel is a painted line, and a line
      // is not a separation a driver reads at 200 km/h: one cone every 8 m
      // from the road's start until the wall's fade begins.
      const CONE = [0.95, 0.42, 0.08], CBAND = [0.97, 0.97, 0.97];
      for (let d = 6; d < p.entryRoadM; d += 8) {
        const k = kOf(p.sA + d);
        if (p.v[k] > 0.5 || !(p.w[k] > 0.05)) continue;
        const bs = basisAt(k), lat = sd * (hw[k] + 0.45);
        rawBox(out, at(k, lat, 0.03), [0.36, 0.06, 0.36], DARK, bs);
        rawBox(out, at(k, lat, 0.33), [0.20, 0.60, 0.20], CONE, bs);
        rawBox(out, at(k, lat, 0.46), [0.22, 0.08, 0.22], CBAND, bs);
      }

      // ── 2. Boards on the approach and at the entry line, lights at the exit
      // "PIT ENTRY" with an arrow, twice on the approach before the entry
      // road (TrackPit.SIGN.boardM back from where it peels off), just off
      // the road's pit-side edge and short of whatever barrier stands
      // there; "PIT LANE <limit> km/h" on the platform at the entry line.
      const kIn = kOf(p.sIn), kOut = kOf(p.sOut);
      if (S && S.boards) {
        // On the verge, its inner edge 0.3 m off the road, and only where the
        // barrier leaves the whole board room (a board through a fence post
        // is worse than no board; the arrows on the road remain).
        // …and only where no single-object prop of the circuit's own scenery
        // already stands on that verge — a trunk, a post, a hut. The circuit's
        // scenery is built before the complex (tracks.js), and every emitter
        // writes what it placed to track.props at placement, so the registry
        // is complete here. A board that would share the verge with one walks
        // a further 24 m back, 4 m at a time, and gives up rather than stand
        // through it (as Nürburgring's far board at 110 m would). Multi-part
        // records (a grandstand, a building, a backdrop) are skipped: their
        // box is the assembly's bounding box — at Bahrain a stand 5 m out
        // reaches the road with it and no board could stand anywhere — and
        // the barrier test already keeps a board off what stands behind the
        // fence. The mass hash (tracks.js massBlocked) is coarser still: a
        // claim, not a footprint.
        const bar = sd > 0 ? track.barR : track.barL;
        const SKIP = { structure: 1, building: 1, backdrop: 1, place: 1, grandstand: 1,
                       mountain: 1, ridge: 1, peak: 1, plane: 1 };   // …and the landforms, whose boxes are the horizon
        const props = (track.props && track.props.list) || [];
        const clear = (k, off) => {
          if (bar && bar[k] < off + S.boardW / 2 + 0.1) return false;   // a decimetre to spare: the board rides above barrier height
          const c = at(k, sd * off, 0), reach = S.boardW / 2 + 0.4;
          for (const r of props) {
            if (SKIP[r.kind] || !Number.isFinite(r.x)) continue;
            const rr = Math.max(r.w || 0, r.d || 0) / 2 + reach;
            const dx = r.x - c[0], dz = r.z - c[2];
            if (dx * dx + dz * dz < rr * rr) return false;
          }
          return true;
        };
        for (const back of S.boardM) {
          for (let extra = 0; extra <= 24; extra += 4) {
            const k = kOf(p.sA - back - extra);
            const off = hw[k] + 0.3 + S.boardW / 2;
            if (!clear(k, off)) continue;
            boardAt(k, sd * off, S.boardY, S.cells);
            break;
          }
        }
        if (p.v[kIn] >= 0.98) boardAt(kIn, sd * (hw[kIn] + v1 - 0.6), S.boardY, S.cells + 1);
      }
      // ── The ENTRANCE LAMPS (asked: two coloured lamps flanking the pit
      // entrance, one on each WALL CORNER either side of it, with the middle
      // of the lane between them). That pair of corners exists at exactly one
      // arc, and it is the ENTRY LINE, not the mouth: measured down Abu
      // Dhabi's entry road, the peel is a wedge
      // off the road edge with tarmac on its track side and only the OUTER
      // wall beside it, so a gate cannot stand at the mouth. At `sIn` the
      // platform wall's NOSE stands at 10.0 m and the outer wall at 22.0, the
      // fast lane's middle between them at 13.8 — a doorway the car drives
      // through, where the lane legally begins and the limit starts (the
      // "PIT LANE <limit>" board is already here, on the same platform).
      //
      // Each corner carries the exit signal's head on a short post off the
      // wall top, with a RED aspect toward the oncoming driver and a smaller
      // one on its lane face; a light record AT the aspect throwing at the
      // lane between them (docs/research/PIT-ENTRY-LAMPS-PLAN-2026-09.md).
      // RED is the steady state: it MARKS the entrance rather than permitting
      // it. The GREEN aspect is a decal quad on the same atlas
      // (track.pitSignal) that the signs painter lays over the red only while
      // this car is called in — the props mesh is build-time, the stop is not.
      // The gate stands on the WALL'S OWN first node, not on `kOf(sIn)`: the
      // platform wall is swept from the first node at or past `sIn` whose
      // `v` has reached 0.98, and node rounding can leave `kOf(sIn)` one step
      // short of it (Monaco lost both lamps to exactly that).
      let kGate = -1;
      if (!p.painted && p.hasWall) {
        for (let d = 0; d <= 24 && kGate < 0; d += 4) {
          const kk = kOf(p.sIn + d);
          if (p.v[kk] >= 0.98) kGate = kk;
        }
      }
      if (kGate >= 0) {
        const laneCentreAt = (kk) => {
          const fIn = hw[kk] + o.fastIn * p.v[kk], fOut = hw[kk] + o.fastOut * p.w[kk];
          return sd * (fIn + Math.max(fIn, fOut)) / 2;
        };
        // The aim is the lane's own middle a car's length in — both pools land
        // BETWEEN the posts, on the lane, so neither reaches the racing line.
        const kAim = kOf(p.sIn + 10);
        const aim = at(kAim, laneCentreAt(kAim), 0);
        // Each post stands on the LANE FLOOR, never on the wall top and never
        // on the 0.35 m platform slab alone. A box whose underside is 1.4 m up
        // with only swept wall beneath it is a FLOATING CLUSTER (float-audit
        // named all four prims of the far one on estoril/imola/interlagos/
        // istanbul/portimao). Footing the track-side post on the platform at
        // 0.35 m fixed float-audit (threshold 1.2 m) but left ground-audit
        // unsupported — the platform is a `sweep()` strip the prop support
        // BFS cannot see, so the post + head + aspects read as 0.38-2.5 m
        // gaps (suzuka 4, mexico 4 — 2026-10-07). Both posts now rise from
        // y=0 through the platform, plus FOOT below it for terrain just under
        // the grade (vegas #6922); the head stays at HEAD_Y.
        const HEAD_Y = 2.55, FOOT = 0.4;           // above / below the lane floor
        const posts = [{ lat: v0 + 0.55, toLane: 1 },        // the platform wall's nose, track side
                       { lat: o.workOut - 0.45, toLane: -1 }];  // the outer wall opposite
        for (const q of posts) {
          const c = at(kGate, sd * (hw[kGate] + q.lat), 0), bs = basisAt(kGate);
          const rise = HEAD_Y;
          rawBox(out, [c[0], c[1] + (rise - FOOT) / 2, c[2]], [0.14, rise + FOOT, 0.14], POST, bs);
          rawBox(out, [c[0], c[1] + rise, c[2]], [0.5, 0.9, 0.34], DARK, bs);
          const red = night ? [1.45, 0.22, 0.16] : [0.95, 0.14, 0.10];
          const face = [c[0] - bs[2][0] * 0.2, c[1] + rise - bs[2][1] * 0.2, c[2] - bs[2][2] * 0.2];
          rawBox(out, face, [S ? S.signalW : 0.34, S ? S.signalW : 0.34, 0.12], red, bs);
          const lf = [c[0] + bs[0][0] * q.toLane * 0.28, c[1] + rise, c[2] + bs[0][2] * q.toLane * 0.28];
          rawBox(out, lf, [0.12, 0.22, 0.22], red, bs);
          // The radius is the throw it needs and no more: the pool window is 0
          // past r, so the fixture-anchor rule wants r ≥ |lens→aim| (plus a
          // metre of slack against the node rounding), and every metre beyond
          // that is pool spilling where the lamp is not pointing.
          const radius = Math.ceil(Math.hypot(face[0] - aim[0], face[1] - aim[1], face[2] - aim[2])) + 1;
          if (typeof ctx.registerLamp === "function" &&
              ctx.registerLamp({ pos: face, k: kGate, side: sd, kind: "signal", radius, aimAt: aim, entry: true })) entryLamps++;
          signalAt(kGate, face, bs);
        }
      }
      if (p.v[kOut] >= 0.98) {
        // The post is footed on the LANE FLOOR, through the 0.35 m platform
        // slab, the way the entry posts stand on their own floor: a foot on
        // the platform's top rested on a raw sweep no prim records, so the
        // post and the three prims on it read as floating 0.38-4.2 m up on
        // ~35 circuits (ground-audit, 2026-09-24). The head stays 4.1 m up.
        const rise = 3.95;
        const c = at(kOut, sd * (hw[kOut] + v1 - 0.5), 0);
        const bs = basisAt(kOut);
        rawBox(out, [c[0], c[1] + rise / 2, c[2]], [0.16, rise, 0.16], POST, bs);
        rawBox(out, [c[0], c[1] + rise + 0.15, c[2]], [0.5, 0.9, 0.34], DARK, bs);
        // The exit signal. At night the lit aspect (green: the lane is open)
        // is over-white so the props draw blooms it, and the dead one is dark
        // glass, so it reads as a signal rather than two painted discs. No
        // light record: a halo would be 2 m wide on a 28 cm lamp.
        const go = night ? [0.30, 1.40, 0.45] : [0.2, 0.9, 0.3], stop = night ? [0.30, 0.06, 0.04] : [0.9, 0.15, 0.1];
        rawBox(out, [c[0] + bs[0][0] * 0.2, c[1] + rise + 0.35, c[2] + bs[0][2] * 0.2], [0.12, 0.28, 0.28], go, bs);
        rawBox(out, [c[0] + bs[0][0] * 0.2, c[1] + rise - 0.05, c[2] + bs[0][2] * 0.2], [0.12, 0.28, 0.28], stop, bs);
      }
    }
    yield;

    // ── 3. The garages: the setup screen's bay, once per team, on the row ──
    let bays = 0, lamps = 0, roof = null, own = false;
    const placed = [];
    // The team's SIGN on each lintel: a 5.2 x 0.7 m quad a centimetre proud
    // of the fascia, laid out here as pure numbers (track.pitSigns — the
    // headless builds see only these); js/garage/pit-signs.js paints the
    // atlas and uploads the texMesh where a canvas exists, and game.js
    // draws the twelve (and the boards above) as ONE decal after the sky.
    if (p.hasBays) {
      const B = p.bay, doorW = B.doorW || 5.4, doorH = B.doorH || 4.8;
      const garage = o.workOut;                 // the garage line, beyond the road edge
      const boxes = p.row.boxes, count = boxes.length;
      // def.pit.building — THE CIRCUIT'S OWN PIT BUILDING stands in for the shell. build-props hands over that
      // modelGroup's id and emitted footprint (`ctx.own`, `ctx.building`; no footprint if it never shipped). `own` drops what stands BEHIND
      // the garage line — roof slab, back wall, hospitality storey, end caps, the folded crown and the storey's
      // EXTREME trim — and only when the footprint covers every bay's room (its four corners, a metre of grace:
      // the guard keeps the building 0.3 m and its own skew off the line). Otherwise the generic shell stands whole and the build says why,
      // as a required `invalid` (verify-track fails on it): a bay never stands in the open. Everything on the
      // lane side of the line — door frame, sign, crest, canopy, lamps, neon, stop marks — is the engine's either
      // way. The GARAGE screen's detached row (no `diagnostics`) keeps the shell: its scenery is cut at the door.
      const foot = ctx.building, inFoot = (P, m) => {
        const dx = P[0] - foot.x, dz = P[2] - foot.z;
        return Math.abs(dx * foot.r[0] + dz * foot.r[1]) <= foot.hr + m && Math.abs(dx * foot.f[0] + dz * foot.f[1]) <= foot.hf + m;
      };
      if (ctx.own && ctx.diagnostics) {
        const miss = !foot ? -1 : boxes.findIndex((box) => {
          const f = frameAtS(box.s);
          return [0, B.depth].some((d) => [-B.w / 2, B.w / 2].some((a) => {
            const c = atF(f, sd * (f.hw + garage + d), 0, box.k);
            return !inFoot([c[0] + f.t[0] * a, 0, c[2] + f.t[2] * a], 1);
          }));
        });
        own = !!foot && miss < 0;
        if (!own) ctx.diagnostics.invalid.push({ id: ctx.own, required: true,
          reason: foot ? "pit.building does not cover bay " + miss : "pit.building did not ship" });
      }
      // Each bay's slice of roof / back wall, SHORT of the pitch: two slices
      // that overlapped shared a plane on top, which is the z-fighting the
      // coplanar sweep ratchets. The seam is 10 cm, not 2: TrackSpline.sample
      // walks the arc by node fraction, and the nodes are not quite evenly
      // spaced, so 11 m of arc lands anywhere from 10.92 to 11.08 m away in
      // the world (measured on Madrid's straight, ±8.5 cm). Invisible from
      // the lane, 27 m off.
      const seg = p.row.pitch - 0.10;
      // …measured at the CENTRELINE. A slice 27 m out on the inside of a
      // gently curving pit straight (Madrid, R ~ 500 m) is 0.7 m too long for
      // its pitch there and overlaps its neighbour's back wall on one plane,
      // so every slice is scaled by the arc's own factor at its lateral.
      const segAt = (kap, lat) => seg * Math.max(0.5, 1 + kap * lat);
      for (let i = 0; i < count; i++) {
        const box = boxes[i], k = box.k;
        const f = frameAtS(box.s), bs = f.basis, h = f.hw;
        const mesh = ctx.exteriorOnly ? null : SceneryPitBays.bayMesh(box);
        // Bay local +Z is the door end; it must point at the TRACK. addMesh
        // yaws about Y only, which a pit straight can afford.
        const rotY = Math.atan2(-sd * f.r[0], -sd * f.r[2]);
        const c = atF(f, sd * (h + garage + B.depth / 2), 0.02, k);
        if (mesh) {
          const v0 = out.pos.length / 3, at = { x: c[0], y: c[1], z: c[2], rotY };
          if (TrackGeom.addMesh(out, mesh, at)) { bays++; SceneryPitBays.seat(track, mesh, v0, at, B.depth); }
        }
        placed.push(box.s);
        // The skin the inward-wound bay does not have: jambs and a team lintel
        // in front of the door plane, a back wall, a roof slab, the glazed
        // hospitality storey and its roof — one slice per bay so the building
        // follows a gently curving pit straight instead of chording it. Every
        // other slice sits MIN_SEP (3 cm) higher: two slices on ONE plane are
        // what the coplanar sweep ratchets, and 6 mm still fights from 174 m.
        // 3 cm is invisible from the lane.
        // …and the VERTICAL faces get the same step sideways: on a gently
        // curving row two back walls stand end to end on one plane too.
        const lift = (i & 1) ? TrackGeom.MIN_SEP : 0, bump = sd * lift;
        const kap = ctx.curvature ? ctx.curvature(box.s) : 0;   // +k = left turn; lateral +x right
        // A detached garage owns its neighbors' complete ground storeys. Put
        // their upper storeys on that same mesh, outside the parked cutaway.
        const neighbor = ctx.neighborBay && ctx.neighborBay(i, box, c, rotY);
        if (!neighbor) {
          // The jambs' back face stands MIN_SEP proud of the baked bay's door
          // wall (at h + garage): at 5 mm the two fought from 159 m on every pit
          // row (coplanar-audit --fight 300, half of all the new spots).
          const front = sd * (h + garage - 0.125 - TrackGeom.MIN_SEP) - bump;
          const jamb = (B.w - doorW) / 2;
          for (const side of [-1, 1]) {
            const cj = atF(f, front, B.h / 2, k);
            rawBox(out, [cj[0] + bs[2][0] * side * (B.w / 2 - jamb / 2), cj[1] + bs[2][1] * side * (B.w / 2 - jamb / 2), cj[2] + bs[2][2] * side * (B.w / 2 - jamb / 2)],
                   [0.25, B.h, jamb], SHELL, bs);
          }
          const lintH = B.h - doorH + 0.6;
          const cl = atF(f, sd * (h + garage - 0.125 - 2 * TrackGeom.MIN_SEP) - bump, doorH + lintH / 2, k);   // one MIN_SEP proud of the jambs
          rawBox(out, cl, [0.25, lintH, doorW], box.col, bs);
        }
        if (S && i < S.cells) {
          const right = [-sd * f.t[0], -sd * f.t[1], -sd * f.t[2]];   // the viewer's right, facing the bay from the lane
          const lat = sd * (h + garage - S.proud) - bump, hw2 = S.quadW / 2;
          const lo = atF(f, lat, S.y0, k), hi = atF(f, lat, S.y0 + S.quadH, k);
          const cx = (i % S.cols) * S.cellW, cy = Math.floor(i / S.cols) * S.cellH;
          const uL = cx / S.w, uR = (cx + S.cellW) / S.w, vT = 1 - cy / S.h, vB = 1 - (cy + S.cellH) / S.h;
          const corners = [[lo, -1], [lo, 1], [hi, 1], [hi, -1]], uvs = [[uL, vB], [uR, vB], [uR, vT], [uL, vT]];
          const base = signs.pos.length / 3;
          for (let c2 = 0; c2 < 4; c2++) {
            const P = corners[c2][0], s2 = corners[c2][1] * hw2;
            signs.pos.push(P[0] + right[0] * s2, P[1] + right[1] * s2, P[2] + right[2] * s2);
            signs.nrm.push(-bs[0][0], -bs[0][1], -bs[0][2]);
            signs.uv.push(uvs[c2][0], uvs[c2][1]);
          }
          signs.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
          signs.cells.push({ i, team: box.team });
          if (i === (count >> 1)) signs.centre = atF(f, sd * (h + garage), 3, k);
        }
        if (!neighbor && !own) {
          const cr = atF(f, sd * (h + garage + B.depth / 2), B.h + 0.05 + 0.175 + lift, k);
          rawBox(out, cr, [B.depth + 0.5, 0.35, segAt(kap, sd * (h + garage + B.depth / 2))], ROOF, bs);
          // One MIN_SEP under the roof line, like the end caps below: at B.h + 0.4 the
          // shell's top shared the canopy roof's top plane and fought from any
          // camera above the pit row (40 circuits, up-facing, 0 mm); at the old
          // 2 cm it still fought from 174 m at the cockpit near plane 0.09 (#12815).
          const shellH = B.h + 0.4 - TrackGeom.MIN_SEP;
          const cb = atF(f, sd * (h + garage + B.depth + 0.2) + bump, shellH / 2 + lift, k);
          rawBox(out, cb, [0.3, shellH, segAt(kap, sd * (h + garage + B.depth + 0.2))], SHELL, bs);
        }
        const ch = atF(f, sd * (h + garage + B.depth / 2 + 0.6), B.h + 0.4 + 1.7 + lift, k);
        if (!own) rawBox(neighbor || out, ch, [B.depth - 1.0, 3.4, segAt(kap, sd * (h + garage + B.depth / 2 + 0.6))], GLASS, bs);
        const ct = atF(f, sd * (h + garage + B.depth / 2 + 0.6), B.h + 0.4 + 3.4 + 0.2 + lift, k);
        if (!own) rawBox(neighbor || out, ct, [B.depth - 0.4, 0.4, segAt(kap, sd * (h + garage + B.depth / 2 + 0.6))], ROOF, bs);
        if (!neighbor && !own && (i === 0 || i === count - 1)) {
          const capH = B.h + 0.4 - TrackGeom.MIN_SEP;   // one MIN_SEP under the roof line (#12815)
          const ce = atF(f, sd * (h + garage + B.depth / 2), capH / 2, k);
          const along = (i === 0 ? -1 : 1) * (seg / 2 + 0.15);
          rawBox(out, [ce[0] + bs[2][0] * along, ce[1] + bs[2][1] * along, ce[2] + bs[2][2] * along],
                 [B.depth + 0.5, capH, 0.3], SHELL, bs);
        }
        yield;
      }
      // ── 4. The canopy over the working lane, and its luminaires ─────────
      // A slab 2.6 m proud of the doors continuing the roof line, one slice
      // per bay like the roof, and under its soffit at every second party
      // line an LED luminaire: one fixture per 22 m — the engine's own pool
      // stride — six per row. The lens is painted from the same table as the
      // masts' and the light is registered AT the lens, throwing at the
      // working lane's centre (`aimAt`), so the lane is lit by a fixture the
      // player can see hanging there. Six of the 48 light slots while the car
      // is on the straight; the cull drops them with distance elsewhere
      // (docs/research/PIT-LIGHTING-PLAN-2026-09.md). A pass of its own, after
      // the bays, so a bay stays the eight prims the clip audit reads as one
      // model (its ADJ window) and two neighbours on a bending row are judged
      // as they would be without the canopy.
      for (let i = 0; i < count; i++) {
        const box = boxes[i], k = box.k;
        const f = frameAtS(box.s), bs = f.basis, h = f.hw;
        const lift = (i & 1) ? TrackGeom.MIN_SEP : 0, bump = sd * lift;
        const kap = ctx.curvature ? ctx.curvature(box.s) : 0;
        const canLat = sd * (h + garage - 1.45) - bump;
        rawBox(out, atF(f, canLat, B.h + 0.45 + lift, k), [2.6, 0.25, segAt(kap, canLat)], ROOF, bs);
        // The TEAM'S LED STRIP under the canopy's front edge: the bay's own
        // colour as a lit line the length of the bay — over-white at night so
        // the props pass blooms it (the luminaire lens works the same way),
        // a plain painted strip by day.
        const stripLat = sd * (h + garage - 2.70) - bump;
        const tc = box.col || [0.6, 0.6, 0.65];
        const led = night ? [tc[0] * 2.2 + 0.25, tc[1] * 2.2 + 0.25, tc[2] * 2.2 + 0.25] : [tc[0] * 1.15, tc[1] * 1.15, tc[2] * 1.15];
        rawBox(out, atF(f, stripLat, B.h + 0.45 - 0.125 - 0.05 + lift, k), [0.08, 0.06, segAt(kap, stripLat) - 0.5], led, bs);
        // NEON at the box (asked): the bay's colour as lit tubes a driver
        // reads from the lane — one up each jamb of the door, on the jambs'
        // lane face — and on the ground the STOP MARK: a bar across the
        // working lane just past the painted stop line, with a stub back
        // along each side of the box, so where to stop is a glowing gate at
        // night and a coloured one by day. Here, not in the bay's own pass,
        // so a bay stays the eight prims the clip audit reads as one model.
        // …and the strip's twin ON THE GROUND (asked: one on top, one on the
        // ground): the same lit line the length of the bay, on the apron
        // along the door line, just outside the painted box's outer band.
        rawBox(out, atF(f, sd * (h + garage - 0.16) - bump, 0.02 + lift, k), [0.08, 0.04, segAt(kap, stripLat) - 0.5], led, bs);
        const jamb2 = (B.w - doorW) / 2;
        const tubeLat = sd * (h + garage - 0.13 - 0.125 - 0.03) - bump;
        for (const side of [-1, 1]) {
          const ct = atF(f, tubeLat, 1.45, k), along = side * (doorW / 2 + 0.08);   // framing the door, on the piers' faces
          rawBox(out, [ct[0] + bs[2][0] * along, ct[1] + bs[2][1] * along, ct[2] + bs[2][2] * along], [0.04, 2.0, 0.05], led, bs);
        }
        // The crest plaque on the pier the driver reaches first (along -t).
        crestAt(f, k, i, -(B.w / 2 - jamb2 / 2));
        const lane0 = h + o.corrOut + 0.3, lane1 = h + o.workOut - 0.3;   // the painted box's own edges (TrackMesh.buildPitBoxes)
        const lon = p.row.boxLen / 2 + 0.9;
        const gc = atF(f, sd * (lane0 + lane1) / 2, 0.015, k);
        rawBox(out, [gc[0] + bs[2][0] * lon, gc[1] + bs[2][1] * lon, gc[2] + bs[2][2] * lon], [lane1 - lane0, 0.03, 0.08], led, bs);
        for (const e of [lane0 + 0.15, lane1 - 0.15]) {
          const sc = atF(f, sd * e, 0.015, k), l2 = lon - 0.64;
          rawBox(out, [sc[0] + bs[2][0] * l2, sc[1] + bs[2][1] * l2, sc[2] + bs[2][2] * l2], [0.08, 0.03, 1.2], led, bs);
        }
        if (p.hasWall && p.v[k] >= 0.98) panelAt(f, k, i);
        if ((i & 1) === 0 && i + 1 < count && typeof ctx.registerLamp === "function") {
          const along = seg / 2;                                   // the party line with bay i + 1
          const cl0 = atF(f, sd * (h + garage - 1.7), B.h + 0.45 - 0.125 - 0.04, k);   // its top 2 cm inside the soffit
          const lens = [cl0[0] + bs[2][0] * along, cl0[1] + bs[2][1] * along, cl0[2] + bs[2][2] * along];
          rawBox(out, lens, [0.5, 0.12, 2.4], lensCol, bs);
          const wc = atF(f, sd * (h + (o.corrOut + o.workOut) / 2), 0, k);
          if (ctx.registerLamp({ pos: lens, k, side: sd, kind: "led", radius: 18,
                                 aimAt: [wc[0] + bs[2][0] * along, wc[1] + bs[2][1] * along, wc[2] + bs[2][2] * along] })) lamps++;
        }
        yield;
      }
      // ── 4b. EXTREME props detail (TrackModels.propsHi; sources in models.js) ──
      // A pass of its own, after the canopy, so a bay stays the eight prims the clip
      // audit reads as one model. Per bay: a steel reveal lining the door opening, the
      // hospitality storey's mullions and transoms on its lane face, a glass balustrade
      // on the roof terrace in front of it, and — on the platform opposite — the team's
      // pit-wall stand (desk, posts, canopy, an LED bar). Visual only: no limit reads it.
      if (typeof TrackModels !== "undefined" && TrackModels.propsHi(track)) for (let i = 0; i < count; i++) {
        const box = boxes[i], k = box.k;
        const f = frameAtS(box.s), bs = f.basis, h = f.hw;
        const lift = (i & 1) ? TrackGeom.MIN_SEP : 0, bump = sd * lift, MS = TrackGeom.MIN_SEP;
        const slide = (c, a) => [c[0] + bs[2][0] * a, c[1] + bs[2][1] * a, c[2] + bs[2][2] * a];
        const STEEL = [0.20, 0.21, 0.24];
        const trimLat = sd * (h + garage - 0.29 - 2 * MS) - bump;
        for (const side of [-1, 1])
          rawBox(out, slide(atF(f, trimLat, (doorH + 0.12) / 2, k), side * (doorW / 2 - 0.05)), [0.10, doorH + 0.12, 0.10], STEEL, bs);
        rawBox(out, atF(f, trimLat, doorH + 0.06, k), [0.10, 0.12, doorW], STEEL, bs);
        const y0 = B.h + 0.4 + lift, glassLat = sd * (h + garage + 1.1 - 0.05);
        const nm = own ? -1 : Math.max(2, Math.round(seg / 1.8));   // own building: no storey, so none of its trim
        for (let j = 0; j <= nm; j++) {
          const a = (-0.5 + j / nm) * (seg - 0.3);
          rawBox(out, slide(atF(f, glassLat, y0 + 1.7, k), a), [0.14, 3.34, 0.10], STEEL, bs);
        }
        for (const y of own ? [] : [y0 + 0.10, y0 + 3.30])
          rawBox(out, atF(f, glassLat, y, k), [0.16, 0.10, seg * 0.98], STEEL, bs);
        const railLat = sd * (h + garage - 0.10);
        if (!own) rawBox(out, atF(f, railLat, y0 + 0.48, k), [0.05, 0.9, seg * 0.98], GLASS, bs);
        if (!own) rawBox(out, atF(f, railLat, y0 + 0.96, k), [0.09, 0.06, seg * 0.98], STEEL, bs);
        const pb = p.bands;
        if (p.hasWall && pb && p.v[k] >= 0.98 && pb.platform > 1.2) {
          const v0 = pb.verge + 0.25, v1 = pb.verge + pb.platform - 0.10, wb = basisAt(k);
          const lat = (q) => sd * (hw[k] + q);
          const mid = (v0 + v1) / 2, wid = v1 - v0;
          rawBox(out, at(k, lat(mid), 0.35 + 0.45), [wid * 0.7, 0.9, 2.8], STEEL, wb);           // desk
          for (const q of [v0 + 0.15, v1 - 0.15]) for (const a of [-1.6, 1.6]) {
            const c = at(k, lat(q), 0.35 + 1.4);
            rawBox(out, [c[0] + wb[2][0] * a, c[1] + wb[2][1] * a, c[2] + wb[2][2] * a], [0.10, 2.8, 0.10], STEEL, wb);
          }
          rawBox(out, at(k, lat(mid), 0.35 + 2.86), [wid + 0.3, 0.12, 3.6], ROOF, wb);           // canopy
          rawBox(out, at(k, lat(v1 - 0.2), 0.35 + 2.76), [0.08, 0.06, 3.0], lensCol, wb);        // LED bar
        }
      }
      roof = own ? null : foldedRoof();
      // Race control, stepped up at the exit end of the row: 12 m square,
      // its near face 3 m past the last bay's end wall, inside the row's
      // keep-out tail (TrackPit ROW_TAIL). Offset along the LAST BAY's own
      // tangent, not re-sampled at its arc position: where the row runs into
      // a bend, 14.5 m of arc at the garage line is a shorter step in the
      // world, and the building stood 7 m inside the last bay.
      const last = boxes[count - 1], sR = wrap(last.s + p.row.pitch / 2 + 9), kr = kOf(sR);
      const dp = track.def && track.def.pit;   // def.pit.raceControl: false — the circuit ships its own tower
      if (!(dp && dp.raceControl === false) && p.w[kr] > 0.98) {
        const f = frameAtS(last.s), bs = f.basis, h = f.hw, step = p.row.pitch / 2 + 9;
        const off = (lat, y) => {
          const c = atF(f, sd * (h + garage + lat), y, last.k);
          return [c[0] + f.t[0] * step, c[1] + f.t[1] * step, c[2] + f.t[2] * step];
        };
        // The upper floor follows pit level; extend its walls into the terrain
        // beneath the footprint where the ground falls away beyond the garages.
        const base = off(7, 0);
        if (own && inFoot(base, 6)) ctx.diagnostics.invalid.push({ id: ctx.own, required: true,
          reason: "pit.building stands on the generic race control (pit.raceControl: false omits it)" });
        let footing = 0;
        // build-props passes terrainYAt, the live sampler. GarageExteriorGeometry
        // .buildRegion calls buildSteps with its own pit ctx and no sampler
        // (js/garage/exterior-geometry.js, outside this change), so that footing
        // still reads Tracks.terrainY. On a live build the two are the same function.
        const groundY = typeof terrainYAt === "function"
          ? terrainYAt
          : (x, z) => Tracks.terrainY(track, x, z);
        for (const [r, t] of [[0, 0], [-6, -6], [-6, 6], [6, -6], [6, 6]]) {
          const x = base[0] + bs[0][0] * r + f.t[0] * t;
          const z = base[2] + bs[0][2] * r + f.t[2] * t;
          const ground = groundY(x, z);
          const floor = base[1] + bs[0][1] * r + f.t[1] * t;
          if (ground != null) footing = Math.max(footing, (floor - ground) / f.u[1]);
        }
        rawBox(out, off(7, 7 - footing / 2), [12, 14 + footing, 12], SHELL, bs);
        rawBox(out, off(7 - 6.2, 11.5), [0.3, 3.0, 11], GLASS, bs);
        rawBox(out, off(7, 14.3), [13, 0.6, 13], ROOF, bs);
      }
    }
    if (p.row) p.row.placed = placed;
    yield;
    for (const b of boardsWanted) emitBoard(b[0], b[1], b[2], b[3]);
    for (const q of panelsWanted) emitPanel(q[0], q[1], q[2]);
    for (const q of crestsWanted) emitCrest(q[0], q[1], q[2], q[3]);
    if (signs.cells.length || signs.boards.length) track.pitSigns = signs;
    if (signal.quads.length) track.pitSignal = signal;
    return { bays, wall: wallBuilt, lamps, entryLamps, signs: signs.cells.length, boards: signs.boards.length,
             panels: signs.panels.length, crests: signs.crests.length, ...(roof ? { roof } : {}),
             ...(own ? { building: ctx.own } : {}) };
  }

  function build(ctx) {
    const it = buildSteps(ctx);
    for (;;) { const r = it.next(); if (r.done) return r.value; }
  }

  return { build, buildSteps, packBay: SceneryPitBays.packBay, bayCacheSize: SceneryPitBays.bayCacheSize };
})();
Object.freeze(SceneryPits);
