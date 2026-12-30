/* Apex 26 — PORTIMAO scenery (data only), split out of js/circuits/portimao.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["portimao"] =
  function (api) {
      const { K, lapBounds, out, MAT, n, pyMin, hash, every, along, anchor, vadd, onTrack,
        pine, tree, bush, mountain, grandstandEx,
        billboard, gantry, marshalPost,
        fence, guardrail, tyreWall, groundPatch, modelGroup,
        cameraTower, sponsorHoarding, signBoard, groundedSegments, bankedKerbStrip,
        addBox, addCyl, addCone, addPrism, addFrustum, forestEdge, terrainYAt, groundAt, seat, track, ds } = api;

      {
        const CORK_LEAF  = [0.34, 0.38, 0.16];
        const CORK_LEAF2 = [0.40, 0.43, 0.20];
        const STRIPPED   = [0.55, 0.24, 0.14];   // freshly harvested trunk
        const BARK       = [0.44, 0.40, 0.33];   // corky grey above the strip
        const OLIVE_LEAF = [0.44, 0.48, 0.36];
        const OLIVE_BARK = [0.48, 0.45, 0.39];

        // Cork oaks: scattered, never in rows. Montado is grazed woodland, so
        // the spacing is wide and irregular and the ground between stays open.
        for (const [sf, side, gap] of [
          [0.055,  1,  72], [0.105, -1,  88], [0.165,  1, 104],
          [0.235, -1,  76], [0.300,  1,  92], [0.375, -1, 110],
          [0.440,  1,  80], [0.510, -1,  96], [0.585,  1, 116],
          [0.660, -1,  84], [0.735,  1, 100], [0.815, -1,  90],
          [0.885,  1,  74], [0.945, -1, 106],
        ]) {
          const kk = K(sf);
          const count = 2 + Math.floor(hash(kk * 17 + gap) * 3);
          for (let j = 0; j < count; j++) {
            const hv = hash(kk * 29 + j * 41 + gap);
            const a = anchor(kk + Math.round((j - 1) * 5 + (hv - 0.5) * 4),
                             side, gap + (j % 2) * 13 + (hv - 0.5) * 8);
            if (onTrack(a.c[0], a.c[2], 14)) continue;
            const b = [a.r, a.u, a.t];
            // Montado cork oak: LOW and WIDE (crown ~1.5x the height, flat-topped
            // and lobed), a thick freshly-stripped red-brown trunk. Stone pines
            // (furniture tree) stay tall and conical, so the two read apart.
            const h = 5.2 + hv * 2.0;
            const strip = h * 0.42;              // how far up the cork was cut
            out._mat = MAT.WOOD;
            addCyl(out, a.c, 0.62 + hv * 0.14, strip, STRIPPED, 6, b);
            addCyl(out, vadd(a.c, a.u, strip), 0.5 + hv * 0.12, h * 0.26, BARK, 6, b);
            out._mat = MAT.FOLIAGE;
            const spread = h * 1.5;
            const lobe = (hv - 0.5) * spread * 0.5;
            addFrustum(out, vadd(a.c, a.u, h * 0.52), spread * 0.8, spread * 1.0, h * 0.30,
                       hv < 0.5 ? CORK_LEAF : CORK_LEAF2, 8, b);
            addFrustum(out, vadd(vadd(a.c, a.r, lobe), a.u, h * 0.78), spread * 0.9, spread * 0.5, h * 0.24,
                       hv < 0.5 ? CORK_LEAF2 : CORK_LEAF, 8, b);
            out._mat = 0;
          }
        }

        for (const [sf, side, gap, rows] of [
          [0.140, -1, 118, 4], [0.410,  1, 126, 4],
          [0.630,  1, 108, 5], [0.860, -1, 122, 4],
        ]) {
          const kk = K(sf), a0 = anchor(kk, side, gap);
          if (onTrack(a0.c[0], a0.c[2], 26)) continue;
          for (let r = 0; r < rows; r++) {
            for (let c = -2; c <= 2; c++) {
              const hv = hash(kk * 23 + r * 13 + c * 7);
              const a = anchor(kk + c * 3, side, gap + r * 9);
              if (onTrack(a.c[0], a.c[2], 12)) continue;
              const b = [a.r, a.u, a.t];
              const h = 4.2 + hv * 1.4;
              // No tilled soil pad — flat world-Y boxes bury into hillside cut
              // banks on Portimão's slopes (ground-audit). Trunk seats on grade.
              // Raw (#7874): 30 of 64 trunks sit past the terrain grid and keep
              // the road height; groundAt would count them. Follow-up on #7874.
              const sgy = terrainYAt(a.c[0], a.c[2]);
              const trunk = a.c.slice();
              if (sgy != null) trunk[1] = Math.max(trunk[1], sgy - 0.05);
              out._mat = MAT.WOOD;
              addCyl(out, trunk, 0.30, h * 0.34, OLIVE_BARK, 5, b);
              out._mat = MAT.FOLIAGE;
              // Silver-green, small, rounded — an olive is a shrub on a leg.
              addFrustum(out, vadd(trunk, a.u, h * 0.30), h * 0.26, h * 0.40, h * 0.30,
                         OLIVE_LEAF, 7, b);
              addFrustum(out, vadd(trunk, a.u, h * 0.58), h * 0.40, h * 0.14, h * 0.34,
                         OLIVE_LEAF, 7, b);
              out._mat = 0;
            }
          }
        }
      }

      const PINE = [0.14, 0.31, 0.16], PINE_D = [0.11, 0.25, 0.14];
      const SCRUB = [0.34, 0.38, 0.21], SCRUB_D = [0.28, 0.32, 0.18];
      // Algarve terra rossa (#3372): R-dominant so chase/orbit reads red cut-bank
      // identity, not tan dirt shoulders against golf-course green.
      const EARTH = [0.72, 0.32, 0.20], EARTH_D = [0.58, 0.24, 0.15];
      const LIME = [0.95, 0.94, 0.90];          // whitewashed Algarve lime render
      const TERRA = [0.68, 0.36, 0.26];         // terracotta pantile
      const CONC = [0.76, 0.74, 0.70];

      const openArea = (s) => (s >= 0.93 || s <= 0.08) || (s >= 0.30 && s <= 0.42);
      // Built footprints the scattered vegetation must not grow through
      // (clip-audit): [s0, s1, side, nearDist, farDist]. Terraces span the
      // retaining wall at `gap` out to the escarpment prism (~46 m); the
      // groundedSegments cut banks sit at dist 20, 9 m wide.
      const KEEP_OUT = [
        [0.035, 0.095,  1, 15.5, 46], [0.470, 0.530, -1, 17.5, 46],
        [0.835, 0.890,  1, 15.5, 46], [0.280, 0.360,  1, 14.5, 46],
        [0.620, 0.700, -1, 14.5, 46],
        // farDist 36 (was 24.5): pine crowns at dist≈28–30 still clipped the
        // cut far edge with r=5.5 (clip-audit emitBox×tree).
        [0.100, 0.135, -1, 15.5, 36], [0.150, 0.235,  1, 15.5, 36],
        [0.400, 0.435,  1, 15.5, 36], [0.560, 0.612, -1, 15.5, 36],
        [0.745, 0.785,  1, 15.5, 36],
        // Scrub east of the T14 exit sits below the neighbouring hillside.
        [0.787, 0.795,  1, 30, 38],
      ];
      const keptOut = (k, side, dist, r) => KEEP_OUT.some(([s0, s1, zs, d0, d1]) =>
        zs === side && k >= K(s0 - 0.004) && k <= K(s1 + 0.004) &&
        dist + r > d0 && dist - r < d1);
      // World-XZ footprints of every terrace row / escarpment, so scattered
      // trees also stay off a terrace that belongs to a NEIGHBOURING leg (the
      // 0.28-0.36 right-hand terracing reaches to within ~35 m of the 0.50 leg).
      const TERRACE_FP = [];
      const onTerrace = (c, r) => TERRACE_FP.some((f) => {
        const dx = c[0] - f.x, dz = c[2] - f.z;
        const u = Math.max(0, Math.abs(dx * f.ax[0] + dz * f.ax[1]) - f.hx);
        const v = Math.max(0, Math.abs(dx * f.at[0] + dz * f.at[1]) - f.hz);
        return u * u + v * v < r * r;
      });
      // Red-earth cut banks (groundedSegments below): 9 m wide at dist 20.
      // Mid-lap + climb faces added so dual_lite orbits read Algarve red, not
      // a green/tan verge belt with only two local cuts (#3372).
      const CUTS = [
        ["portimao-cut-t1-exit", 0.100, 0.135, -1],
        ["portimao-cut-t3", 0.150, 0.235, 1],
        // Start beyond the bend: adjacent 9 m cut-bank tops overlap on its inside.
        ["portimao-cut-mid", 0.412, 0.435, 1],
        // Ends at 0.612: past it the bank ran into the 0.620 left terrace.
        ["portimao-cut-t11", 0.560, 0.612, -1],
        ["portimao-cut-final", 0.745, 0.785, 1],
      ];
      for (const [, s0, s1, side] of CUTS) {
        // Same polyline the cut is extruded along; registered up front so the
        // scatter below (and the T3 hairpin's opposite leg) keeps off it.
        let prev = null;
        for (let s = s0; s <= s1 + 1e-9; s += 0.004) {
          const c = anchor(K(s), side, 20).c;
          if (prev) {
            const dx = c[0] - prev[0], dz = c[2] - prev[2], len = Math.hypot(dx, dz) || 1;
            TERRACE_FP.push({ x: (c[0] + prev[0]) / 2, z: (c[2] + prev[2]) / 2, y: c[1],
              hx: 4.5, hz: len / 2, ax: [dz / len, -dx / len], at: [dx / len, dz / len] });
          }
          prev = c;
        }
      }
      const hillsideTerrace = (s0, s1, side, gap, opts) => {
        opts = opts || {};
        const rows = opts.rows || 7, rise = opts.rise || 1.5, depth = opts.depth || 2.9;
        const dens = opts.density != null ? opts.density : 0.55;
        // Footprints already laid by this terrace: near the centre of a tight
        // inside corner successive steps' rows still land on each other, so a
        // row that would sink >0.25 m into an earlier one is dropped.
        const laid = [];   // this terrace's rows; TERRACE_FP holds every terrace's
        const footprint = (c, ax, at, hx, hz, y) => {
          const al = Math.hypot(ax[0], ax[2]) || 1, tl = Math.hypot(at[0], at[2]) || 1;
          return { x: c[0], z: c[2], y, hx, hz,
            ax: [ax[0] / al, ax[2] / al], at: [at[0] / tl, at[2] / tl] };
        };
        const sinksInto = (f, g) => {
          if (Math.abs(f.y - g.y) >= rise + 0.3) return false;
          const dx = g.x - f.x, dz = g.z - f.z;
          for (const v of [f.ax, f.at, g.ax, g.at]) {
            const rad = (o) => o.hx * Math.abs(o.ax[0] * v[0] + o.ax[1] * v[1]) +
                               o.hz * Math.abs(o.at[0] * v[0] + o.at[1] * v[1]);
            if (rad(f) + rad(g) - Math.abs(dx * v[0] + dz * v[1]) < 0.25) return false;
          }
          return true;
        };
        along(s0, s1, opts.step || 7, (k, spacing) => {
          // Leave the marshal post clear on the inside of the T5 hairpin.
          if (opts.breakAt && k >= K(opts.breakAt[0]) && k <= K(opts.breakAt[1])) return;
          const a = anchor(k, side, gap);
          const b = [a.r, a.u, a.t];
          // Arc length scales with lateral offset through a corner: a fixed
          // segment overlapped its neighbour by up to 1.8 m on the inside rows
          // (clip-audit). Size each row to the local arc at its own offset.
          // SIGNED along the local tangent: past the centre of curvature of a
          // tight inside corner the offset curve runs backwards (cusp), and
          // rows there stacked through the ones before them.
          const arcAt = (off) => {
            const p = anchor(k - 1, side, off).c, q = anchor(k + 1, side, off).c;
            return (q[0] - p[0]) * a.t[0] + (q[2] - p[2]) * a.t[2];
          };
          const arc0 = arcAt(0) || 1;
          // Shorter of the two long edges: on the inside of a corner the far
          // edge is the short one, on the outside the near edge.
          const segAt = (off, d) => spacing * 0.96 *
            Math.min(1.25, arcAt(off - d * 0.5) / arc0, arcAt(off + d * 0.5) / arc0);
          const seg = segAt(gap, 0.9);
          // The wall line itself past the cusp: nothing to build here.
          if (!(seg >= spacing * 0.3)) return;
          out._mat = MAT.CONCRETE;
          // Retaining wall holding the first terrace off the run-off.
          addBox(out, vadd(a.c, a.u, 1.1), [0.9, 2.2, seg], CONC, b);
          for (let r = 0; r < rows; r++) {
            const back = 1.2 + r * depth, up = 1.6 + r * rise;
            const segR = segAt(gap + back, depth);
            // Rows that fan to a sliver near the centre of a tight inside
            // corner (T1, R ~43 m) are dropped, not stacked through each other.
            // `break`, not `continue`: every higher row stands on this one, and
            // a row over a dropped one floats (ground-audit "unsupported").
            if (segR < spacing * 0.3) break;
            const rc = vadd(vadd(a.c, a.r, side * back), a.u, up);
            const fp = footprint(rc, a.r, a.t, depth * 0.5, segR * 0.5, rc[1]);
            if (laid.some((g) => sinksInto(fp, g))) break;
            laid.push(fp);
            TERRACE_FP.push(fp);
            out._mat = MAT.CONCRETE;
            addBox(out, rc,
              [depth, rise + 0.3, segR], r & 1 ? CONC : [0.70, 0.68, 0.65], b);
            const h = hash(k * 17 + r * 11);
            if (h > dens) continue;
            out._mat = MAT.FABRIC;
            addBox(out, vadd(vadd(vadd(a.c, a.r, side * back),
              a.t, (h - 0.3) * segR * 0.7), a.u, up + rise * 0.5 + 0.55),
              [0.55, 1.0, 0.6],
              h < 0.2 ? [0.86, 0.30, 0.24] : h < 0.38 ? [0.92, 0.90, 0.86] : [0.24, 0.36, 0.62], b);
          }
          out._mat = 0;
          // Escarpment prism seats on terrain, not road+terrace stack: after the
          // SRTM bake the mid-sector "hillside" often falls away laterally, and a
          // prism stacked 10 m above the road floated ~10 m over the valley floor.
          const topBack = 1.2 + rows * depth;
          const lat = side * (topBack + 2.4);
          const wx = a.c[0] + a.r[0] * lat;
          const wz = a.c[2] + a.r[2] * lat;
          const gy = groundAt(wx, wz);
          if (gy == null) return;
          const roadTop = a.c[1] + 1.6 + rows * rise;
          // Skip when terrain is far below the terrace top — would read as a
          // floating red wedge rather than a cut face behind the seats.
          if (roadTop - gy > 4.5) return;
          addPrism(out, [wx, gy, wz], [6, 3.4, seg], EARTH_D, b);
          TERRACE_FP.push(footprint([wx, gy, wz], a.r, a.t, 3, seg * 0.5, gy));
        });
      };
      hillsideTerrace(0.035, 0.095, 1, 16, { rows: 8, density: 0.6 });   // Turn 1 amphitheatre
      // Split around ~0.51: SRTM drops the parallel lower shelf under the left
      // hillside and the full 0.47–0.53 run floated its escarpment there.
      hillsideTerrace(0.470, 0.500, -1, 18, { rows: 6 });
      hillsideTerrace(0.518, 0.530, -1, 18, { rows: 6 });
      hillsideTerrace(0.835, 0.890, 1, 16, { rows: 7 });
      hillsideTerrace(0.280, 0.360, 1, 15, { breakAt: [0.302, 0.315], rows: 6, rise: 1.4, depth: 2.7, density: 0.5, step: 8 });
      hillsideTerrace(0.620, 0.700, -1, 15, { rows: 6, rise: 1.4, depth: 2.7, density: 0.5, step: 8 });


      every(32, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        const h = hash(k * 31);
        if (h < 0.45) return;
        const side = h < 0.5 ? -1 : 1, dist = 16 + h * 14;
        if (keptOut(k, side, dist, 8) || onTerrace(anchor(k, side, dist).c, 8)) return;
        pine(k, side, dist, 9 + h * 6, h < 0.6 ? PINE : PINE_D);
      });
      // Scrub sits past the red-earth verge band (was dist 8–15): near-track
      // green bushes made dual_lite orbits read as golf-course strips (#3372).
      every(22, (k) => {
        const h = hash(k * 97 + 23);
        if (h < 0.50) return;
        const side = h < 0.72 ? -1 : 1, dist = 22 + h * 14;
        if (keptOut(k, side, dist, 2.5) || onTerrace(anchor(k, side, dist).c, 2.5)) return;
        bush(k, side, dist, h < 0.6 ? SCRUB : SCRUB_D);
      });
      every(46, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        const h = hash(k * 67 + 17);
        if (h < 0.58) return;
        const side = h < 0.5 ? -1 : 1, dist = 44 + h * 26;
        if (keptOut(k, side, dist, 7) || onTerrace(anchor(k, side, dist).c, 7)) return;
        tree(k, side, dist, 8 + h * 5, [0.26, 0.36, 0.20]);
      });
      // DETAIL 2026-10-05: midfield hills read empty from overview — far olive
      // scatter + service roads (no mid-slope bush belt: those buried 10 m into
      // the SRTM cuts). Keep openArea crests clear for brow views.
      every(40, (k) => {
        const s = k / n;
        if (openArea(s) || (s > 0.92 || s < 0.08)) return; // clear S/F stand belt
        const h = hash(k * 71 + 19);
        if (h < 0.55) return;
        const side = h < 0.48 ? -1 : 1, dist = 78 + h * 36;
        const a = anchor(k, side, dist);
        if (keptOut(k, side, dist, 6) || onTerrace(a.c, 6)) return;
        if (onTrack(a.c[0], a.c[2], 20)) return;
        // Seat only when terrain is near the road-anchored foot (skip gullies).
        const gy = groundAt(a.c[0], a.c[2]);
        if (gy != null && a.c[1] - gy > 2.5) return;
        tree(k, side, dist, 6 + h * 4, [0.44, 0.48, 0.36]);
      });
      // Service roads cutting the hills (asphalt ribbons; silverstone idiom).
      // Gaps stay outside hillsideTerrace KEEP_OUT belts (≤46 m).
      const ASPH = [0.30, 0.31, 0.32];
      for (const [id, s, side, gap, len] of [
        ["t1-ridge", 0.12, 1, 56, 55],
        ["mid-shelf", 0.40, -1, 58, 70],
        ["t11-cut", 0.58, 1, 54, 60],
        ["final-brow", 0.80, -1, 58, 55],
        ["paddock-link", 0.94, 1, 40, 48],
      ]) {
        groundPatch(K(s), side, gap, [6.5, 0.12, len], ASPH, {
          id: `portimao-service-${id}`, samples: 7,
        });
      }
      // Low scrub patches (ground-hugging; not bush() stems that bury in cuts).
      // Keep clear of quinta footprints (0.24/−1/60 and 0.68/+1/92).
      for (const [s, side, gap] of [
        [0.16, 1, 64], [0.42, -1, 66], [0.54, 1, 62], [0.84, -1, 64],
      ]) {
        groundPatch(K(s), side, gap, [16, 0.14, 24], SCRUB, {
          id: `portimao-scrub-${s}-${side}`, samples: 5,
        });
      }

      // Paddock: six structurally independent blocks (A–F) separated by
      // dilatation joints — Dimeconsult project notes for the 2008 AIA
      // paddock (A–D boxes + VIP suites, press in D; E race control, its
      // tower kept as its own required landmark; F media centre; two to four
      // raised service floors). One wave roof rides over all six.
      // https://dimeconsult.pt/projectos_desenv2.php?ano=2008&id=9&m=3
      // It IS the pit building (`def.pit.building`): the engine keeps the
      // lane, the twelve team bays and their door frames and drops its own
      // garage shell, so the blocks stand ON the bay row, read off
      // `track.pit` (x back from the garage line, y up from the pit floor,
      // z along the lap from the first bay's wall). A–D are the row itself,
      // three bays a block, so every joint falls on a party wall and the roof
      // bridges it; E and F run on up the lane from the first bay, the end
      // the race-control tower stands at (it rises behind D's first bay, 5 m
      // past the E joint). Nothing stands nearer the lane than 0.6 m behind
      // the garage line (its keep-out is 0.3 m), and the bay rooms stay
      // hollow: a deck over them at 5.3 m, a wall behind them at 13.2 m.
      {
        const P = track.pit, row = P.row, L = track.total, S = P.side, G = P.off.workOut;
        const arc = (s) => ((s % L) + L) % L;
        const ROW = arc(row.s1 - row.s0), BL = ROW / 4, LB = 28.8, ZA = -2 * LB, ZB = ROW + 1.4;
        const F = 0.6, FACE = 2.4, ROOM = 13.2, BACK = 15.6, DECK0 = 5.3, DECK1 = 5.7;
        const OFFW = [0.90, 0.89, 0.86], ROOF = [0.94, 0.94, 0.92], EDGE = [0.20, 0.44, 0.28];
        const GLAZE = [0.15, 0.22, 0.30], JOINT = [0.22, 0.24, 0.26], POST = [0.88, 0.88, 0.90];
        // A frame ON the garage line, z metres past the first bay's wall:
        // origin on the pit floor, axes the lane's own there. Each block takes
        // its own, so the building follows the ground instead of chording it.
        const frame = (z) => {
          const kf = arc(row.s0 + z) / ds, k = Math.round(kf), a = anchor(k, S, G);
          const o = vadd(vadd(a.c, a.t, (kf - k) * ds), a.u, 0.33);
          return { r: a.r, u: a.u, t: a.t, b: [a.r, a.u, a.t],
                   at: (x, y, zz) => vadd(vadd(vadd(o, a.r, S * x), a.u, y), a.t, zz - z) };
        };
        // One undulation over the whole building, phase read from block A's
        // end: crest over B, trough over E, still low where the tower stands.
        const wave = (z) => 1.5 * Math.sin((ZB - z) / (ZB - ZA) * Math.PI * 2);
        const mix = (p, q, c, s) => [p[0] * c + q[0] * s, p[1] * c + q[1] * s, p[2] * c + q[2] * s];
        // [z0, z1, storeys, on the bay row, roof z0, roof z1] — F, E, then D to A.
        const BLOCKS = [
          [ZA, -LB, 4, false, ZA, -LB], [-LB, 0, 2, false, 0.2 - LB, -0.4],
          [0, BL, 3, true, -0.2, BL], [BL, 2 * BL, 3, true, BL, 2 * BL],
          [2 * BL, 3 * BL, 3, true, 2 * BL, 3 * BL], [3 * BL, ROW + 1, 3, true, 3 * BL, ZB],
        ];
        const bodyOf = (storeys) => 3.6 + storeys * 2.4;
        // Named dresser keeps {required:true} inside the BATCH-01 2200-char window.
        const dressPitBlocks = (stage) => {
          BLOCKS.forEach(([z0, z1, storeys, onRow, r0, r1], i) => {
            const f = frame((z0 + z1) / 2), bodyH = bodyOf(storeys), tall = storeys >= 3;
            const u0 = z0 + 0.4, u1 = z1 - 0.4;   // the block's own mass, between its joints
            const slab = (x0, x1, y0, y1, za, zb, col) =>
              addBox(stage, f.at((x0 + x1) / 2, (y0 + y1) / 2, (za + zb) / 2), [x1 - x0, y1 - y0, zb - za], col, f.b);
            stage._mat = MAT.CONCRETE;
            if (onRow) {
              // Only a wall behind the engine's bay rooms (12.8 m deep), and
              // the end wall past the last one.
              slab(ROOM, BACK, -1.6, DECK0, z0, z1, LIME);
              if (i === BLOCKS.length - 1) slab(F, ROOM, -0.4, DECK0, ROW + 0.3, z1, LIME);
            } else {
              // No bays under E and F: one mass footed below the slope behind
              // the lane, 0.25 m clear of the first bay's room.
              slab(0.75, BACK, -2.2, DECK0, u0, i === 1 ? -0.15 : u1, LIME);
            }
            slab(F, BACK, DECK0, DECK1, z0, z1, OFFW);              // first-floor deck, over the bays
            slab(FACE, BACK, DECK1, bodyH, u0, u1, LIME);           // the raised service floors
            // Dilatation joint to the next block: a dark recess, not a gap.
            if (i + 1 < BLOCKS.length) {
              const top = Math.min(bodyH, bodyOf(BLOCKS[i + 1][2])) - 0.5;
              slab(FACE + 0.3, BACK - 0.3, DECK1, top, u1, z1 + 0.4, JOINT);
              if (i === 0) slab(FACE + 0.3, BACK - 0.3, -2.0, DECK0, u1, z1 + 0.4, JOINT);
            }
            // Upper hospitality / media setback (A–D and F).
            if (tall) slab(6.7, BACK - 0.3, bodyH, bodyH + 3.4, u0 + 2, u1 - 2, OFFW);
            stage._mat = MAT.GLASS;
            if (!onRow) slab(F, 0.85, 1.4, 5.0, u0 + 1.5, u1 - 1.5, GLAZE);
            if (tall) {
              slab(FACE - 0.2, FACE + 0.1, 5.95, 8.25, u0 + 1.5, u1 - 1.5, GLAZE);   // VIP suites over the boxes
              slab(6.5, 6.8, bodyH + 0.5, bodyH + 2.9, u0 + 3, u1 - 3, [0.16, 0.26, 0.34]);
            }
            stage._mat = MAT.METAL;
            // Wave roof: slabs pitched end to end along the undulation, a
            // green edge on the track side.
            const base = bodyH + (tall ? 5.3 : 2.1), nS = Math.round((r1 - r0) / 8.5);
            for (let p = 0; p < nS; p++) {
              const za = r0 + (r1 - r0) * p / nS, zb = r0 + (r1 - r0) * (p + 1) / nS;
              const ya = base + wave(za), yb = base + wave(zb), len = Math.hypot(zb - za, yb - ya);
              const c = (zb - za) / len, s = (yb - ya) / len;
              const tb = [f.r, mix(f.u, f.t, c, -s), mix(f.t, f.u, c, s)];
              addBox(stage, f.at(8.775, (ya + yb) / 2, (za + zb) / 2), [15.65, 0.45, len], ROOF, tb);
              addBox(stage, f.at(0.825, (ya + yb) / 2 - 0.4, (za + zb) / 2), [0.45, 0.55, len], EDGE, tb);
            }
            // Colonnade on the deck, up to the roof.
            for (const q of [1 / 6, 1 / 2, 5 / 6]) {
              const zc = u0 + (u1 - u0) * q;
              addCyl(stage, f.at(1.35, DECK1, zc), 0.14, base + wave(zc) - 0.2 - DECK1, POST, 6, f.b);
            }
            // Algarve identity band on the track-facing fascia (DETAIL 2026-10-05):
            // green, its last third red.
            const by = bodyH - 1.35, zr = u1 - 1 - (u1 - u0 - 2) * 0.31;
            slab(FACE - 0.2, FACE + 0.05, by - 0.425, by + 0.425, u0 + 1, zr, [0.16, 0.44, 0.26]);
            slab(FACE - 0.2, FACE + 0.05, by - 0.425, by + 0.425, zr, u1 - 1, [0.76, 0.16, 0.16]);
            stage._mat = 0;
          });
        };
        const mid = frame((ZA + ZB) / 2);
        modelGroup("portimao-pit-blocks", {
          center: mid.at(8.8, 9.1, (ZA + ZB) / 2), size: [16.6, 23, ZB - ZA + 1], basis: mid.b,
        }, dressPitBlocks, { required: true });
      }
      {
        // 39 m out, not 28: the engine's garage row + race-control tail keep
        // ~37.6 m from the centreline here; the tower stands just behind it.
        const a = anchor(K(0.992), 1, 39);
        const foot = a.c.slice();
        // Seat on the LOWEST of centre + shaft corners: the ridge falls away
        // behind the lane, and a centre-only seat floated the track side.
        let gy = null;
        for (const [dr, dt] of [[0, 0], [2.75, 2.75], [-2.75, 2.75], [2.75, -2.75], [-2.75, -2.75]]) {
          const p = vadd(vadd(foot, a.r, dr), a.t, dt), g = groundAt(p[0], p[2]);
          if (g != null) gy = gy == null ? g : Math.min(gy, g);
        }
        if (gy != null) foot[1] = gy - 0.15;
        const b = [a.r, a.u, a.t];
        modelGroup("portimao-race-control", {
          center: vadd(foot, a.u, 13), size: [14, 32, 14], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(foot, a.u, 10), [5.5, 20, 5.5], LIME, b);
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(vadd(foot, a.r, -2.2), a.u, 21.5), [11, 4.6, 11],
            [0.16, 0.22, 0.30], b);
          stage._mat = MAT.METAL;
          addBox(stage, vadd(vadd(foot, a.r, -2.2), a.u, 24.2), [12, 0.6, 12],
            [0.94, 0.94, 0.92], b);
          // Portuguese green/red band under the cab: two halves that abut at
          // t 0 (they overlapped 2.4 m, coplanar top and bottom faces).
          addBox(stage, vadd(vadd(vadd(foot, a.r, -2.2), a.t, -2.7), a.u, 18.9), [11.4, 0.7, 5.4],
            [0.16, 0.44, 0.26], b);
          addBox(stage, vadd(vadd(vadd(foot, a.r, -2.2), a.t, 2.7), a.u, 18.9),
            [11.4, 0.7, 5.4], [0.76, 0.16, 0.16], b);
          addCyl(stage, vadd(foot, a.u, 24.4), 0.12, 8, [0.88, 0.88, 0.90], 5, b);
          stage._mat = 0;
        }, { required: true });
      }
      gantry(0.0, 8.5, [0.15, 0.15, 0.18]);
      gantry(0.968, 8.0, [0.15, 0.15, 0.18]);
      // Main covered tribuna opposite the paddock — DETAIL 2026-10-05.
      // Sheet-07 showed one solid terracotta grandstandEx as a brown monolith;
      // split into four dilatation bays (Dimeconsult AIA main stand) with
      // whitewash shell, seat colour, Algarve green fascia (local only —
      // shared grandstandEx / city.js untouched).
      const ALG_GREEN = [0.16, 0.44, 0.26];
      const ALG_RED = [0.76, 0.16, 0.16];
      const SEAT_R = [0.84, 0.24, 0.20];
      const SEAT_B = [0.22, 0.38, 0.64];
      const ROOF_W = [0.94, 0.94, 0.92];
      for (const [sf, len, suites] of [
        [0.982, 34, false], [0.992, 34, true], [0.002, 34, true], [0.012, 34, false],
      ]) {
        grandstandEx(sf, -1, 11, len, LIME, SEAT_R, {
          tiers: 2, roof: "flat", suites, endWalls: true, pylons: true,
          roofCol: ROOF_W, fasciaCol: ALG_GREEN,
        });
      }
      {
        // Hero footing + Algarve branding so the S/F cameras never read an
        // empty brown box. Literal modelGroup id for BATCH-01 landmark scan.
        const side = -1, gap = 10;
        const a = anchor(K(0.0), side, gap + 7);
        const foot = a.c.slice();
        const gy = groundAt(foot[0], foot[2]);
        if (gy != null) foot[1] = Math.max(foot[1], gy - 0.1);
        const b = [a.r, a.u, a.t];
        const dressMainStand = (stage) => {
          // Footing slab + Algarve canopy lip / end fascias / dilatation joints.
          // Seat banks come from the four grandstandEx bays (avoid double stack).
          stage._mat = MAT.CONCRETE;
          seat.box(stage, foot, [12, 0.45, 130], CONC, b);
          // Canopy lip under the flat roofs + Portuguese green/red brand band.
          stage._mat = MAT.METAL;
          addBox(stage, vadd(vadd(foot, a.r, side * 2.2), a.u, 12.4),
            [8.5, 0.4, 128], ROOF_W, b);
          addBox(stage, vadd(vadd(foot, a.r, side * (-1.2)), a.u, 11.9),
            [0.4, 0.65, 126], ALG_GREEN, b);
          addBox(stage, vadd(vadd(vadd(foot, a.r, side * (-1.55)), a.t, 38), a.u, 11.9),
            [0.4, 0.65, 26], ALG_RED, b);
          // No extra dilatation slabs: each bay already has grandstandEx
          // endWalls, and a 9×11 t-normal stripe sat 2.8 mm off that shell
          // (same-facing, 2.2 m² — coplanar-audit portimao).
          // End fascias close the open shell from the S/F orbit.
          for (const sgn of [-1, 1]) {
            addBox(stage, vadd(vadd(foot, a.t, sgn * 64), a.u, 6.8),
              [11, 12.5, 0.55], LIME, b);
            addBox(stage, vadd(vadd(foot, a.t, sgn * 64), a.u, 11.2),
              [9, 0.9, 0.65], ALG_GREEN, b);
          }
          // Sparse seat-colour cubes along the front lip (crowd read without
          // coplanar fight against grandstandEx risers).
          stage._mat = MAT.FABRIC;
          for (let i = -18; i <= 18; i++) {
            const hv = hash(900 + i * 17);
            if (hv < 0.42) continue;
            seat.box(stage,
              vadd(vadd(foot, a.t, i * 3.4), a.r, side * 0.6),
              [0.55, 0.95, 0.5],
              hv < 0.7 ? SEAT_R : SEAT_B, b);
          }
          stage._mat = 0;
        };
        modelGroup("portimao-main-stand", {
          center: vadd(foot, a.u, 8), size: [20, 18, 140], basis: b,
        }, dressMainStand, { required: true });
      }
      // Grandstand Norte / MEO — uncovered multi-tier OUTSIDE Turn 1 braking
      // zone (3ddigitalvenue / ticket seating plans). "braking" on this head
      // line is load-bearing: corner-frames grants APPROACH_M (was judged as a
      // kit 96 m before T1 under KIT_M when "braking" lived on the next line).
      // Past the amphitheatre terraces (gap ≥ 42 clears 8×2.9 m rows from gap
      // 16) so the stand shells do not coplanar-fight the terrace slabs. Rows
      // rise away from the track. No Craig Jones statue (removed 2009).
      {
        const sT1 = 0.055;
        const a0 = anchor(K(sT1), 1, 48);
        if (!onTrack(a0.c[0], a0.c[2], 10)) {
          modelGroup("portimao-t1-stands", {
            center: vadd(a0.c, a0.u, 8), size: [16, 16, 52], basis: [a0.r, a0.u, a0.t],
          }, (stage) => {
            const len = 44;
            for (let t = 0; t < 5; t++) {
              const ai = anchor(K(sT1), 1, 42 + t * 2.6);
              const bi = [ai.r, ai.u, ai.t];
              const h = 1.6 + t * 1.85;
              const tierLen = len - t * 1.4;
              const shellCol = t % 2 ? CONC : [0.70, 0.68, 0.65];
              stage._mat = MAT.CONCRETE;
              addBox(stage, vadd(ai.c, ai.u, h * 0.5), [3.2, h, tierLen], shellCol, bi);
              // Track-facing seat strip: stand on +1, track toward -r.
              stage._mat = MAT.FABRIC;
              addBox(stage, vadd(vadd(ai.c, ai.r, -(3.2 * 0.5 + 0.55)), ai.u, h * 0.55),
                [0.9, h * 0.58, tierLen * 0.90],
                t % 2 ? [0.86, 0.30, 0.24] : [0.24, 0.36, 0.62], bi);
              stage._mat = 0;
            }
            const aB = anchor(K(sT1), 1, 56);
            stage._mat = MAT.CONCRETE;
            addBox(stage, vadd(aB.c, aB.u, 7), [2.0, 13, len - 6], CONC,
              [aB.r, aB.u, aB.t]);
            const aT = anchor(K(sT1), 1, 48);
            stage._mat = MAT.METAL;
            addBox(stage, vadd(aT.c, aT.u, 11.4), [6.5, 0.55, len - 10],
              [0.88, 0.88, 0.86], [aT.r, aT.u, aT.t]);
            stage._mat = 0;
          }, { required: true });
        }
      }
      // Rear motorhome / ziggurat hospitality row omitted — motorhome() posts
      // and neonTower dface panes buried on the ridge (ground-audit: 23+7+21).
      // Six pit blocks + race control already carry the paddock mass.
      // Broadcast vans deferred: hillside paddock apron buried OB trucks.
      for (const s of [0.975, 0.01, 0.03, 0.05]) {
        billboard(K(s), -1, 8, 12, 4.5, ALG_GREEN);
      }
      for (const s of [0.968, 0.988, 0.018]) {
        billboard(K(s), 1, 9, 10, 3.8, ALG_RED);
      }

      groundPatch(K(0.050), -1, 6, [34, 0.18, 46], EARTH,
        { id: "portimao-t1-gravel", samples: 8 });
      tyreWall(0.035, 0.070, -1, 5, [0.95, 0.50, 0.08]);
      marshalPost(K(0.055), 1, 10);

      groundPatch(K(0.300), 1, 5, [26, 0.18, 34], EARTH,
        { id: "portimao-t5-gravel", samples: 6 });
      tyreWall(0.288, 0.318, 1, 4, [0.05, 0.36, 0.66]);
      marshalPost(K(0.305), -1, 9);

      groundPatch(K(0.640), -1, 5, [28, 0.18, 36], EARTH,
        { id: "portimao-t11-gravel", samples: 6 });
      tyreWall(0.626, 0.656, -1, 4, [0.94, 0.94, 0.92]);
      marshalPost(K(0.645), 1, 9);

      groundPatch(K(0.900), 1, 5, [24, 0.18, 32], EARTH,
        { id: "portimao-final-gravel", samples: 6 });
      marshalPost(K(0.895), -1, 9);

      // Graded red runoff belts beside the ribbon (#3372). Continuous
      // runoffApron buried into hillsideTerrace (wave 6); these draped
      // groundPatches stay clear of KEEP_OUT / CUT footprints and carry the
      // Algarve red identity into chase and dual_lite orbits.
      for (const [id, s, side, gap, w, len] of [
        ["verge-sf-l",    0.015, -1, 7, 14, 32],
        ["verge-t1-r",    0.110,  1, 7, 14, 34],
        ["verge-esses-l", 0.170, -1, 7, 14, 32],
        ["verge-crest-l", 0.250, -1, 7, 14, 34],
        ["verge-mid-l",   0.430, -1, 7, 14, 34],
        ["verge-mid-r",   0.490,  1, 8, 14, 32],
        ["verge-t11-r",   0.580,  1, 7, 14, 32],
        ["verge-final-l", 0.780, -1, 7, 14, 34],
      ]) {
        groundPatch(K(s), side, gap, [w, 0.16, len], EARTH, {
          id: `portimao-${id}`, samples: 5,
        });
      }

      {
        const RK = [0.86, 0.13, 0.14], WK = [0.95, 0.95, 0.93];
        const BK = [0.14, 0.28, 0.62], YK = [0.90, 0.72, 0.12];
        for (const [s0, s1, side, red] of [
          [0.034, 0.078,  1, RK],   // Turn 1 apex (gravel + tyre wall sit on -1)
          [0.034, 0.076, -1, RK],   // Turn 1 exit kerb
          [0.135, 0.176, -1, BK],   // the downhill esses
          [0.190, 0.234,  1, YK],   // Turn 3 crest
          [0.284, 0.322, -1, RK],   // Turn 5 (tyre wall on +1)
          [0.360, 0.402,  1, BK],   // middle-sector chicane
          [0.468, 0.512,  1, RK],
          [0.560, 0.602, -1, YK],
          [0.624, 0.664,  1, RK],   // Turn 11 (tyre wall on -1)
          [0.758, 0.800, -1, BK],
          [0.884, 0.922, -1, RK],   // final corner apex (gravel on +1)
          [0.884, 0.920,  1, RK],   // final corner exit
        ]) bankedKerbStrip(s0, s1, side, { safer: false, step: 3.0, kerbRed: red, kerbWht: WK });
      }

      // Continuous runoffApron loop removed — slabs buried into the red cut
      // banks beside hillsideTerrace (ground-audit). Corner gravel + verge
      // groundPatch ribbons + groundedSegments cuts carry the Algarve red
      // earth colour (#3372).
      for (const [id, s0, s1, side] of CUTS) {
        const pts = [];
        for (let s = s0; s <= s1 + 1e-9; s += 0.012) pts.push({ k: K(s), side, dist: 20 });
        groundedSegments({ id, points: pts, width: 9, height: 5.5, color: EARTH_D });
      }

      // Keep the right rail closer through T8 to clear the hillside.
      for (const [s0, s1, rightGap] of [[0.09, 0.28, 7], [0.33, 0.48, 6], [0.53, 0.62, 7], [0.68, 0.85, 7]]) {
        guardrail(s0, s1, -1, 7, [0.80, 0.81, 0.83]);
        guardrail(s0, s1,  1, rightGap, [0.80, 0.81, 0.83]);
      }
      guardrail(0.94, 0.06, 1, 4.0, [0.85, 0.85, 0.88]);
      fence(0.95, 0.07, -1, 10.3, 4, [0.74, 0.76, 0.80]);
      // DETAIL: elevation-aware marshals on the brows / cut banks. Skip sites
      // that already have a post (0.055/0.305/0.645/0.895 + sparse every) —
      // stacked posts at T5 clipped 1.27 m (addBox×addBox).
      for (const [s, side, dist] of [
        [0.04, -1, 9], [0.12, 1, 10], [0.20, -1, 9],
        [0.36, 1, 9.5], [0.48, -1, 9], [0.58, 1, 9.5],
        [0.72, -1, 9], [0.82, 1, 9.5], [0.92, -1, 9],
      ]) marshalPost(K(s), side, dist);

      const { cx, cz, radius: rad } = lapBounds();
      // Monchique foothills: three rolling rings of rough, rounded hills (mountain()
      // = seamed, low-poly dome) instead of straight-edged ridge() slabs. Width
      // varies per hill so neighbours overlap into a soft, uneven skyline.
      for (const [extra, count, wMin, wVar, hMin, hVar, col, rock] of [
        [125, 24, 170, 110, 16, 14, [0.30, 0.36, 0.21], [0.36, 0.38, 0.24]],
        [225, 18, 260, 150, 30, 22, [0.31, 0.34, 0.25], [0.36, 0.37, 0.28]],
        [370, 11, 450, 200, 52, 34, [0.38, 0.38, 0.32], [0.42, 0.41, 0.35]],
      ]) {
        for (let i = 0; i < count; i++) {
          const a = (i + hash(i * 3 + extra) * 0.6) / count * 6.2832, h = hash(i * 7 + extra);
          const h2 = hash(i * 11 + extra * 3);
          const r = rad + extra + h * 34;
          mountain(cx + Math.cos(a) * r, cz + Math.sin(a) * r, pyMin + 1, wMin + h2 * wVar,
                   hMin + h * hVar, { seg: 5, seed: i * 13 + extra, rough: 0.30 + h2 * 0.2,
                                      forest: col, rock, snowline: 2 });
        }
      }

      {
        const board = [0.94, 0.94, 0.90];
        for (const [s, skyline] of [
          [0.045, true], [0.20, true], [0.35, false],
          [0.55, false], [0.77, false], [0.93, true],
        ]) {
          // POR-M3: T1, T3 and the final brow must leave a white silhouette
          // above the hidden road; secondary markers retain their lower scale.
          const skylineHeight = skyline ? 5.0 : 2.35;
          const boardH = skyline ? 2.4 : 1.5;
          const boardY = skylineHeight - boardH * 0.5;
          const postH = skylineHeight - boardH + 0.3;
          for (let i = 0; i < 3; i++) {
            const a = anchor(K(s + i * 0.006), 1, 7.5);
            addBox(out, vadd(a.c, a.u, boardY), [0.18, boardH, 2.0], board, [a.r, a.u, a.t]);
            addCyl(out, a.c, 0.10, postH, [0.25, 0.25, 0.28], 5, [a.r, a.u, a.t]);
          }
        }
      }
      const quinta = (id, s, side, gap, count) => {
        const a = anchor(K(s), side, gap);
        const b = [a.r, a.u, a.t];
        modelGroup(id, {
          center: vadd(a.c, a.u, 5), size: [26, 14, 22 + count * 11], basis: b,
        }, (stage) => {
          for (let i = 0; i < count; i++) {
            const h = hash(i * 13 + gap);
            const p = vadd(vadd(a.c, a.t, (i - (count - 1) / 2) * 11),
              a.r, side * (h < 0.5 ? -2.5 : 2.5));
            const w = 8 + h * 3, d = 8 + hash(i * 7) * 3, bh = 4.4 + h * 1.6;
            stage._mat = MAT.CONCRETE;
            addBox(stage, vadd(p, a.u, bh / 2), [w, bh, d], LIME, b);
            addPrism(stage, vadd(p, a.u, bh), [w + 0.5, 1.6, d + 0.5], TERRA, b);
            addBox(stage, vadd(vadd(p, a.t, d * 0.28), a.u, bh + 1.9),
              [1.1, 2.0, 1.1], LIME, b);
            stage._mat = 0;
            // Deep-shaded window and door openings.
            addBox(stage, vadd(vadd(p, a.r, -side * (w / 2 + 0.05)), a.u, bh * 0.55),
              [0.2, 1.3, d * 0.5], [0.22, 0.20, 0.20], b);
          }
          // Dry-stone yard wall closing the cluster off — seat on terrain.
          stage._mat = MAT.STONE;
          const wallC = vadd(vadd(a.c, a.r, side * 8), a.u, 0);
          const wgy = groundAt(wallC[0], wallC[2]);
          if (wgy != null) wallC[1] = wgy;
          addBox(stage, vadd(wallC, a.u, 0.8),
            [0.6, 1.6, count * 10], [0.84, 0.80, 0.72], b);
          stage._mat = 0;
        });
      };
      // 60, not 88: at 88 m the farm stood on the 0.369 carriageway (7 m from
      // its centreline) and the whole group was rejected; 60 clears it by 35 m.
      quinta("portimao-quinta-north", 0.24, -1, 60, 4);
      quinta("portimao-quinta-south", 0.68, 1, 92, 3);

      {
        const a = anchor(K(0.415), 1, 76);
        const foot = a.c.slice();
        const gy = groundAt(foot[0], foot[2]);
        if (gy != null) foot[1] = Math.max(foot[1], gy - 0.2);
        const b = [a.r, a.u, a.t];
        modelGroup("portimao-moinho", {
          center: vadd(foot, a.u, 6), size: [16, 16, 16], basis: b,
        }, (stage) => {
          stage._mat = MAT.STONE;
          addFrustum(stage, foot, 3.4, 2.6, 7.5, LIME, 10, b);
          stage._mat = MAT.WOOD;
          addCone(stage, vadd(foot, a.u, 7.5), 3.0, 2.4, [0.46, 0.34, 0.26], 10, b);
          const hub = vadd(vadd(foot, a.u, 8.0), a.r, -3.0);
          addCyl(stage, hub, 0.28, 1.2, [0.40, 0.30, 0.22], 6, [a.r, a.t, a.u]);
          for (let i = 0; i < 4; i++) {
            const ang = i * Math.PI / 2 + 0.4;
            const cA = Math.cos(ang), sA = Math.sin(ang);
            const dir = [], perp = [];
            for (let axis = 0; axis < 3; axis++) {
              dir[axis] = a.u[axis] * cA + a.t[axis] * sA;
              perp[axis] = a.t[axis] * cA - a.u[axis] * sA;
            }
            addBox(stage, vadd(hub, dir, 3.0), [0.35, 6.0, 0.22], [0.42, 0.32, 0.24],
              [a.r, dir, perp]);
          }
          stage._mat = 0;
        }, { required: true });
      }

      const APARTMENT_DROP = 1.15;
      for (let i = 0; i < 5; i++) {
        const a = anchor(K(0.905 + i * 0.012), 1, 54 + i * 9);
        const b = [a.r, a.u, a.t];
        // POR-M2: increasing gap sets every terrace farther behind the
        // paddock; this explicit cut into the slope lowers each successive
        // roofline as well, instead of letting local terrain erase the cascade.
        const base = vadd(a.c, a.u, -i * APARTMENT_DROP);
        modelGroup(`portimao-hillside-apartments-${i + 1}`, {
          center: vadd(base, a.u, 5), size: [18, 12, 30], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(base, a.u, 3.6), [12, 7.2, 26], LIME, b);
          addPrism(stage, vadd(base, a.u, 7.2), [12.6, 1.5, 26.6], TERRA, b);
          stage._mat = 0;
          // Continuous balcony slab facing back down the hill toward the track.
          addBox(stage, vadd(vadd(base, a.r, -6.4), a.u, 4.4), [1.6, 0.25, 25],
            [0.88, 0.86, 0.82], b);
          addBox(stage, vadd(vadd(base, a.r, -7.1), a.u, 5.0), [0.15, 1.0, 25],
            [0.80, 0.78, 0.74], b);
        });
      }

      for (let i = 0; i < 3; i++) signBoard(K(0.012 + i * 0.009), -1, 7, "braking", 3 - i);
      signBoard(K(0.055), 1, 7.5, "corner", 1);
      signBoard(K(0.300), -1, 7.5, "corner", 5);
      signBoard(K(0.618), 1, 7.5, "corner", 12);  // FIA 2021 T12 approach (turns[11] 0.624)
      // Board runs in 27-36 m blocks: Algarve blue, white, orange (#15316).
      const BOARDS = [[0.05, 0.36, 0.66], [0.94, 0.94, 0.92], [0.95, 0.50, 0.08]].flatMap((c) => [c, c, c]);
      sponsorHoarding(0.940, 0.060, -1, 10.1, { h: 1.15, step: 9, palette: BOARDS });
      // Algarve branding strips on the main straight (+1) and T1 approach
      // (-1). T1 starts after the S/F wrap (0.060) so two along() boards
      // cannot share a plane (5.8 m² / 8.8 mm — coplanar-audit portimao).
      sponsorHoarding(0.970, 0.040, 1, 3.2, { h: 1.05, step: 10, palette: BOARDS });
      sponsorHoarding(0.065, 0.090, -1, 10.1, { h: 1.1, step: 11, palette: BOARDS });
      // Sponsor boards in 36 m one-colour blocks (#15316): Algarve blue, white and orange, with the Portuguese green and red.
      {
        const BLU = [0.05, 0.36, 0.66], WHT = [0.94, 0.94, 0.92], ORG = [0.95, 0.50, 0.08], GRN = [0.05, 0.42, 0.24], RED = [0.82, 0.11, 0.13];
        for (const [s0, s1, side, gap, a, b] of [
          [0.134, 0.16, -1, 8.4, BLU, WHT],   // T3, outside
          [0.29, 0.316, 1, 6, ORG, WHT],   // T5, outside, behind the tyres
          [0.394, 0.42, -1, 8.4, GRN, RED],   // T7, outside
          [0.504, 0.526, 1, 10.3, BLU, WHT],   // T9, outside
          [0.668, 0.69, 1, 10.3, ORG, BLU],   // T13, outside
          [0.836, 0.862, -1, 10.3, BLU, WHT],   // T15, outside
        ]) sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, palette: [a, a, a, b, b, b] });
      }
      for (const s of [0.02, 0.08, 0.48, 0.70]) {
        billboard(K(s), hash(K(s)) < 0.5 ? -1 : 1, 11, 14, 5.0, [0.16, 0.44, 0.26]);
      }
      // Camera towers on the high ground, where the whole valley is visible.
      cameraTower(K(0.055), 1, 26, { h: 16 });
      cameraTower(K(0.500), -1, 28, { h: 18 });
      cameraTower(K(0.860), 1, 26, { h: 16 });
      // Two cuts. The inside of the T4 hairpin (left, 0.168-0.181): clearTreeDist
      // pushes that stretch's trees ~40 m out, into the terrain hollow between the
      // two carriageways, where they grounded up to 12 m in the air. And the two
      // hillsideTerraces above (0.470-0.530 left, 0.835-0.890 right): the belt
      // stood at the same 16 m gap and grew straight up through the terracing.
      // The belt also stood in the T3 / T11 cut banks (dist 20, 9 m wide) and
      // through the 0.620-0.700 left terrace: over the cuts it steps back to
      // gap 28 (canopy edge behind the bank); terrace runs are skipped, with a
      // few metres of margin at every terrace end.
      // Skip CUTS bands: gap-16 through cut-final (+1 0.745–0.785) and T1-exit
      // (−1 0.100–0.135) was 9 severe cone×box (clip-audit after #3372).
      // Never pass s0>s1 — along() wraps the full lap and plants through terraces.
      for (const [s0, s1, side, gap] of [[0.139, 0.168, -1, 16], [0.181, 0.28, -1, 16],
                                    [0.1, 0.130, 1, 16], [0.160, 0.239, 1, 28], [0.239, 0.274, 1, 16],
                                    [0.44, 0.464, -1, 16], [0.536, 0.556, -1, 16],
                                    [0.556, 0.614, -1, 28], [0.706, 0.91, -1, 16],
                                    [0.44, 0.741, 1, 16], [0.789, 0.829, 1, 16], [0.896, 0.91, 1, 16]]) {
        forestEdge(s0, s1, side, gap, { density: 0.52, hMin: 9, hMax: 16, pineFrac: 0.78, col: PINE, col2: PINE_D });
      }
    };
