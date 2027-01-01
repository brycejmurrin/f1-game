/* Apex 26 — MONTREAL scenery (data only), split out of js/circuits/montreal.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["montreal"] =
  function (api) {
      const { K, out, pyMin, place, backdrop, wall, grandstandEx,
        building, anchor, addBox, addCyl, addCone, addFrustum, vadd, hash,
        fence, tyreWall, hedge, billboard, gantry, marshalPost, bush,
        scaffoldStand, broadleafFall, tree, pine, seat, groundUnder, indexSolid,
        ferrisWheel, tower, onTrack, forestEdge, cityFront,
        modelGroup, overheadSpan, waterSurface, waterBand, groundPatch, foundation,
        broadcastCompound, cameraTower, sponsorHoarding, circuitKit,
        cross, norm, MAT, COL, frameAt, floodMast, track } = api;

      // ── strut(): thin cylinder between two world points (geodesic lattice) ────
      // Stays local (#9286 m2): a cylinder from `a` with its own up-basis, seg and target —
      // not landmarkKit.wheelStrut, which is a midpoint box on the wheel's radial axis.
      const strut = (a, c, rad, col, seg, target) => {
        const d = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const L = Math.hypot(d[0], d[1], d[2]) || 1e-6;
        const up = [d[0] / L, d[1] / L, d[2] / L];
        const ref = Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
        const right = norm(cross(ref, up));
        const fwd = norm(cross(up, right));
        addCyl(target || out, a, rad, L, col, seg || 3, [right, up, fwd]);
      };

      const BASE   = pyMin || 0;
      const BANK_T = BASE - 0.35;   // far-bank shore: above river (−0.45), below main island

      const WALL     = [0.78, 0.79, 0.80];   // pale concrete
      // Bright teal Olympic Basin + St. Lawrence — COL.basinTeal when available
      const TEAL     = (COL && COL.basinTeal) || [0.08, 0.55, 0.62];
      const RIVER    = TEAL;                 // St. Lawrence — bright basin teal
      const BASIN    = TEAL;                 // Olympic rowing lake (bright teal)
      const GRASS    = [0.24, 0.49, 0.20];   // park green — within 2 % of def.pal.grass so lawn-patch edges stop reading as slabs
      const FOLIAGE  = [0.16, 0.34, 0.18];   // deep tree green (darker summer deciduous)
      const FOLIAGE2 = [0.20, 0.40, 0.20];   // lighter June foliage
      const HEDGE    = [0.16, 0.32, 0.17];   // clipped hedge green

      const KERB_R = [0.82, 0.20, 0.18], KERB_W = [0.90, 0.90, 0.90];

      // ── Flag mast helper: slender pole with a coloured pennant box at the top ──
      const flagMast = (k, side, dist, h, col) => {
        const a = anchor(k, side, dist);
        const b = [a.r, a.u, a.t];
        if (onTrack(a.c[0], a.c[2], 1.5)) return;
        addCyl(out, a.c, 0.07, h, [0.30, 0.30, 0.33], 5, b);
        addBox(out, vadd(a.c, a.u, h - 0.7), [0.04, 1.4, 2.4], col, b);
      };

      const rowingTower = (id, s, side, dist, h) => {
        const a = anchor(K(s), side, dist);
        const b = [a.r, a.u, a.t];
        modelGroup(id, {
          center: vadd(a.c, a.u, h * 0.5 + 1.5),
          size: [8, h + 3.5, 9],
          basis: b,
        }, (stage) => {
          addBox(stage, vadd(a.c, a.u, h * 0.48),
            [4.6, h * 0.96, 6.2], [0.78, 0.80, 0.82], b);
          for (const y of [h * 0.34, h * 0.62, h * 0.82]) {
            addBox(stage, vadd(vadd(a.c, a.u, y), a.r, -2.36),
              [0.22, 1.55, 5.2], [0.30, 0.46, 0.56], b);
          }
          addBox(stage, vadd(a.c, a.u, h * 0.96 + 0.2),
            [7.2, 0.5, 8.0], [0.90, 0.91, 0.92], b);
          addCyl(stage, vadd(a.c, a.u, h * 0.96 + 0.45),
            0.10, 2.8, [0.36, 0.37, 0.39], 5, b);
        });
      };

      for (const [side, runs] of [[-1, [[0, 6], [8, 15]]], [1, [[0, 3], [5, 10], [12, 15]]]])
        for (const [a, b] of runs)
          waterBand(a / 16, (b + 1) / 16, side, 72, 180, 12, RIVER, {
            id: `montreal-river-${a}-${side < 0 ? "l" : "r"}`,
          });

      // ── Far-bank land strip: a flat shoreline slab across the water that the
      // downtown skyline / Biosphère / La Ronde stand ON (so they read as a city
      // and islands ACROSS the river, never floating on water). Raised just above
      // the water surface; track-aligned so its long face parallels the road.
      const FARBANK  = [0.34, 0.40, 0.30];   // muted river-bank green-grey
      const farBank = (k, side, near, far, lenM, col) => {
        const a = anchor(k, side, (near + far) / 2);
        const depth = far - near;
        const H = 5;
        // Lift so top face is at BANK_T (pyMin−0.35) — above river (−0.45) but
        // below the main island slab (−0.10), reading as a separate island bank.
        // anchor().c[1] reflects groundYAt for large dist (≈−2.46), NOT pyMin,
        // so we must compute the lift explicitly from BANK_T and that value.
        addBox(out, vadd(a.c, a.u, BANK_T - H / 2 - a.c[1]),
               [lenM, H, depth], col || FARBANK, [a.r, a.u, a.t]);
      };

      {
        const LAGOON = [0.13, 0.28, 0.38];   // park lagoon water (darker, muted)
        const SAND   = [0.88, 0.80, 0.58];   // Jean-Doré beach sand (pale tan)
        const lk = K(0.65);
        waterSurface(lk, -1, 54, [72, 0.25, 126], LAGOON, {
          id: "montreal-jean-dore-lagoon",
        });
        groundPatch(lk, -1, 40, [18, 0.35, 112], SAND, {
          id: "montreal-jean-dore-beach", samples: 6,
        });
      }

      // Painted red / white / Québec-blue blocks, every third bare concrete (#15314).
      const WRAPS = { wraps: [[0.80, 0.13, 0.13], [0.08, 0.24, 0.56], [0.80, 0.13, 0.13], [0.96, 0.96, 0.96]], base: WALL, wrapM: 30 };
      for (const side of [-1, 1]) {
        for (const [s0, s1, gap] of [
          // foldback bands: Senna S (T1-T2) and L'Épingle T10 (built apex turns[9] 0.6178;
          // was 0.55-0.59, 250 m early on the straight — corner-frames W5).
          [0.0, 0.05, 2.5], [0.05, 0.09, 3.5], [0.09, 0.60, 2.5],
          [0.60, 0.64, 3.5], [0.64, 1.0, 2.5],
        ]) wall(s0, s1, side, gap, 1.5, WALL, undefined, undefined, WRAPS);
      }

      // Catch / debris fence behind the walls — the tight street-style corridor.
      fence(0.0, 1.0, -1, 3.4, 3.0, [0.72, 0.74, 0.78]);
      fence(0.0, 1.0,  1, 3.4, 3.0, [0.72, 0.74, 0.78]);

      for (let i = 0; i < 8; i++) {
        const s = (0.88 + i * 0.025) % 1;
        groundPatch(K(s),  1, 8, [48, 0.35, 42], GRASS,
          { id: `montreal-pit-lawn-r-${i}`, samples: 6 });
        groundPatch(K(s), -1, 8, [44, 0.35, 40], GRASS,
          { id: `montreal-pit-lawn-l-${i}`, samples: 6 });
      }
      // Right verge: park lawns from Senna S through the Casino complex
      for (let i = 0; i < 14; i++) {
        if ([4, 9, 11, 12].includes(i)) continue; // nearby foldbacks own this ground
        // The hairpin return comes within 19 m of this verge at the southern end.
        groundPatch(K(0.08 + i * 0.058), 1, 9, [i === 10 ? 9 : 42, 0.35, 40], GRASS,
          { id: `montreal-park-lawn-r-${i}`, samples: 6 });
      }
      // Left verge: island interior from basin entry to back straight
      for (let i = 0; i < 10; i++) {
        // The Jean-Doré beach and its service path occupy the outer verge here.
        const lawnWidth = i === 8 || i === 9 ? 24 : 40;
        groundPatch(K(0.10 + i * 0.068), -1, 9, [lawnWidth, 0.35, 38], GRASS,
          { id: `montreal-park-lawn-l-${i}`, samples: 6 });
      }

      // Continuous low clipped hedge / treeline ribbon framing the verges
      // Leave openings inside the chicanes where successive hedge blocks overlap.
      hedge(0.13, 0.162, 1, 9, 1.6, HEDGE);
      hedge(0.175, 0.19, 1, 9, 1.6, HEDGE);
      hedge(0.38, 0.46, 1, 9, 1.4, HEDGE);
      hedge(0.468, 0.50, 1, 9, 1.4, HEDGE);
      hedge(0.62, 0.69, -1, 9, 1.6, HEDGE);
      hedge(0.73, 0.78, -1, 9, 1.6, HEDGE);
      hedge(0.78, 0.885, 1, 9, 1.6, HEDGE);

      // Marshal posts spaced around the lap (orange-roofed bunkers + flag pole)
      for (const s of [0.18, 0.32, 0.47, 0.56, 0.68, 0.82, 0.94]) {   // 0.05: the Senna S post below
        // 0.47 / 0.68 stand inside the 9 m hedge ribbons: stand them behind it instead (hedge x post clip)
        marshalPost(K(s), (Math.round(s * 100) % 2) ? 1 : -1, (s === 0.47 || s === 0.68) ? 13 : 8.5);
      }

      grandstandEx(0.02,  1,  8, 120, null, null,
        { livery: "teal", tiers: 2, roof: "truss", suites: true, endWalls: true, pylons: true });
      grandstandEx(0.0,  -1, 10,  90, null, null, { livery: "steel", roof: "cantilever", endWalls: true });
      // Keep the full seating rake on the approach to T1, before the ground rises.
      grandstandEx(0.055, 1,  9,  90, null, null, { livery: "alu", roof: "flat", endWalls: true });
      grandstandEx(0.96, -1, 11,  80, null, null, { livery: "teal", roof: "cantilever", endWalls: true });

      // Start/finish gantry spanning the main straight + a second timing arch
      gantry(0.005, 7.5, [0.14, 0.14, 0.18]);
      gantry(0.97,  6.5, [0.16, 0.16, 0.20]);

      // Flag masts flanking the start/finish line (Canadian red + maple leaf red)
      flagMast(K(0.005),  1, 10, 12, [0.88, 0.12, 0.16]);
      flagMast(K(0.005), -1, 10, 12, [0.88, 0.12, 0.16]);
      flagMast(K(0.999),  1,  9, 11, [0.88, 0.12, 0.16]);

      if (circuitKit) {
        circuitKit.pitBuilding({
          id: "kit:montreal:pit-building", frac: 0.995,
          side: -1, gap: 13, size: [18, 10, 260], garages: 16, required: true,
        });
        circuitKit.hospitality({
          id: "kit:montreal:espace-paddock", frac: 0.015,
          side: -1, gap: 30, size: [20, 15, 130], modules: 5,
        });
        // TV/service presence behind the paddock — none existed at all before.
        circuitKit.cameraCrane({
          id: "kit:montreal:camera-crane", frac: 0.945,
          side: -1, gap: 40, size: [6, 17, 6],
        });
        circuitKit.serviceCompound({
          id: "kit:montreal:service-compound", frac: 0.06,
          side: -1, gap: 45, size: [24, 5, 42], vehicles: 8,
        });
        circuitKit.trackSigns({
          id: "kit:montreal:pit-signage", frac: 0.05,
          side: 1, gap: 24, size: [2.2, 2.2, 60], count: 8,
        });
      }
      broadcastCompound(K(0.03), -1, 58, { vans: 3, dishes: 2, mastH: 10 });

      // DETAIL 2026-10-05 (sheet-04): close open pit-end shells locally.
      // modelGroup at the garage line is superseded by the pit complex
      // (12 bays wrap 0.988→0.019). RAW end walls just OUTSIDE that window
      // close the tube the S/F camera reads as an open shell.
      {
        const SHELL = [0.84, 0.86, 0.89];
        // workOut 14 + bay.depth/2 6.4 → garage centreline ~20.4 m.
        // One grounded slab per end — extra glass/roof floats (seat.box is
        // centre-anchored; stacked addBox was +9 m unsupported).
        for (const sf of [0.9855, 0.0215]) {
          const a = anchor(K(sf), -1, 20.4);
          if (onTrack(a.c[0], a.c[2], 1.2)) continue;
          const b = [a.r, a.u, a.t];
          const foot = a.c.slice();
          const gy = groundUnder(foot[0], foot[2]);
          if (gy !== null) foot[1] = gy;
          out._mat = MAT.CONCRETE;
          seat.box(out, foot, [13.6, 12.4, 0.7], SHELL, b);
          out._mat = 0;
        }
      }


      const STRAIGHT_HUES = [
        [0.90, 0.62, 0.14], [0.88, 0.82, 0.22], [0.86, 0.24, 0.20], [0.92, 0.50, 0.12],
      ];
      [0.01, 0.04, 0.97, 0.94].forEach((s, i) => {
        billboard(K(s), 1, 10, 14, 4, STRAIGHT_HUES[i]);
      });
      // Cooler basin zone starts here (Olympic Basin rowing lake) — teal/blue.
      billboard(K(0.07), -1, 11, 12, 4, [0.18, 0.52, 0.58]);

      // Kerb-paint pads: place() sinks 0.8 m (height = 0.8 + visible), so at
      // 0.2 every pad here and at 0.55 / 0.92 was laid wholly underground
      // (ground-audit buried). 0.84 = 4 cm proud and still under THIN_PROP_H:
      // a paint decal, never a driving limit.
      for (const side of [-1, 1]) {
        for (let j = 0; j < 4; j++) {
          place(K(0.04 + j * 0.004), side, 3, [3, 0.84, 4], (j % 2) ? KERB_W : KERB_R);
        }
      }
      // Tyre barriers stacked against the apex walls of the Senna S
      tyreWall(0.038, 0.058,  1, 3.2, [0.85, 0.30, 0.20]);
      tyreWall(0.042, 0.06,  -1, 3.2, [0.90, 0.90, 0.30]);
      marshalPost(K(0.05), 1, 9);

      {
        waterBand(0.065, 0.20, -1, 26, 136, 12, BASIN,
          { id: "montreal-olympic-basin-north" });
      }

      // DETAIL 2026-10-05: Olympic Basin shore edge (local only). flatTerrain
      // stays; we only add a near-shore lip tone + quay kerb + sparse reeds so
      // the flat teal plate no longer meets grass as a hard rectangle.
      {
        const SHORE = [TEAL[0] + 0.10, TEAL[1] + 0.12, TEAL[2] + 0.08];
        const QUAY = [0.72, 0.74, 0.76];
        // Lighter near-shore ribbon inside the north basin band.
        waterBand(0.072, 0.188, -1, 24, 34, 8, SHORE, {
          id: "montreal-basin-shore-north",
        });
        waterBand(0.575, 0.670, 1, 22, 32, 8, SHORE, {
          id: "montreal-basin-shore-straight",
        });
        for (const [s0, s1, side, gap] of [
          [0.08, 0.18, -1, 23],
          [0.58, 0.66, 1, 21],
        ]) {
          const steps = 6;
          for (let i = 0; i < steps; i++) {
            const sf = s0 + (i + 0.5) / steps * (s1 - s0);
            const a = anchor(K(sf), side, gap);
            if (onTrack(a.c[0], a.c[2], 3)) continue;
            const b = [a.r, a.u, a.t];
            const foot = a.c.slice();
            const gy = groundUnder(foot[0], foot[2]);
            if (gy !== null) foot[1] = gy;
            addBox(out, vadd(foot, a.u, 0.35), [1.6, 0.55, 14], QUAY, b);
            // Reed clumps — cheap cones, not another waterField.
            if (i % 2 === 0) {
              const r = vadd(vadd(foot, a.r, side * 2.2), a.u, 0.2);
              addCyl(out, r, 0.08, 1.6 + hash(i * 17) * 0.8, [0.30, 0.42, 0.22], 4, b);
              addCone(out, vadd(r, a.u, 1.5), 0.45, 0.9, [0.36, 0.48, 0.24], 5, b);
            }
          }
        }
      }

      // Split around the north rowing tower (0.135, 49 m): a belt tree grew
      // through it once the frame was corrected.
      for (const [s0, s1] of [[0.07, 0.128], [0.142, 0.19]]) forestEdge(s0, s1, -1, 42, {
        density: 0.75, hMin: 9, hMax: 16,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.2
      });
      // Far bank low treeline backdrop across the water (green → engine renders as rounded mounds)
      for (let i = 0; i < 12; i++) {
        const k = K(0.08 + (i / 12) * 0.12);
        backdrop(k, -1, 140 + hash(i * 11) * 25, [20, 7 + hash(i * 5) * 5, 20], [0.16, 0.30, 0.17]);
      }

      rowingTower("montreal-rowing-tower-north", 0.135, -1, 49, 17);
      for (let i = 0; i < 4; i++) {
        const s = 0.088 + i * 0.023;
        for (let lane = 0; lane < 3; lane++) {
          const a = anchor(K(s), -1, 30 + lane * 8);
          addBox(out, vadd(a.c, a.u, 0.18), [0.8, 0.35, 1.8],
            ((i + lane) % 2) ? [0.92, 0.84, 0.22] : [0.88, 0.24, 0.20],
            [a.r, a.u, a.t]);
        }
      }

      scaffoldStand(0.1575, 0.1725, 1, 17, {
        rows: 6, rise: 1.10, setback: 1.85, legEvery: 1,
        tubeCol: [0.66, 0.67, 0.70], deckCol: [0.70, 0.66, 0.58],
        bench: [[0.30, 0.36, 0.52], [0.80, 0.78, 0.74], [0.72, 0.24, 0.22]],
        density: 0.6,
      });

      {
        const k = K(0.10);
        const a = anchor(k, -1, 28);
        const b = [a.r, a.u, a.t];
        // Platform deck: 30 m long, 6 m wide, 3 m above ground
        addBox(out, vadd(a.c, a.u, 3.0), [6, 0.4, 30], [0.76, 0.77, 0.80], b);
        // Low railing walls along the long edges (track-side and water-side)
        addBox(out, vadd(vadd(a.c, a.u, 3.5), a.r,  3.1), [0.18, 0.8, 30], [0.72, 0.72, 0.74], b);
        addBox(out, vadd(vadd(a.c, a.u, 3.5), a.r, -3.1), [0.18, 0.8, 30], [0.72, 0.72, 0.74], b);
        // Four support columns
        for (const ot of [-11, -4, 4, 11]) {
          addCyl(out, vadd(vadd(a.c, a.t, ot), a.u, 0), 0.28, 3.0, [0.68, 0.68, 0.70], 6, b);
        }
      }

      forestEdge(0.13, 0.19, 1, 12, {
        density: 0.72, hMin: 8, hMax: 14,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.15
      });
      forestEdge(0.23, 0.35, 1, 12, {
        density: 0.72, hMin: 8, hMax: 14,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.15
      });
      // Left verge: treeline on the inner infield side
      forestEdge(0.13, 0.19, -1, 12, {
        density: 0.60, hMin: 7, hMax: 12,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.10
      });
      forestEdge(0.23, 0.30, -1, 12, {
        density: 0.60, hMin: 7, hMax: 12,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.10
      });

      const MAPLE_G  = [0.20, 0.42, 0.19];   // sugar maple, high summer
      const MAPLE_G2 = [0.26, 0.48, 0.22];   // lighter, sunlit crown
      const MAPLE_R  = [0.36, 0.14, 0.20];   // 'Crimson King' — deep purple-red
      for (const [s, side, gap, h, tone] of [
        [0.142,  1, 17, 13, 0], [0.151,  1, 22, 15, 1], [0.168,  1, 18, 12, 2],
        [0.178,  1, 24, 14, 0], [0.243,  1, 19, 13, 1], [0.256,  1, 25, 15, 0],
        [0.271,  1, 17, 12, 2], [0.288,  1, 22, 14, 0], [0.305,  1, 18, 13, 1],
        [0.146, -1, 16, 12, 0], [0.164, -1, 21, 14, 1], [0.256, -1, 17, 13, 2],
        [0.276, -1, 22, 15, 0],
        [0.392,  1, 17, 13, 1], [0.412,  1, 22, 14, 0], [0.433,  1, 18, 12, 2],
        [0.596, -1, 16, 13, 0], [0.612, -1, 21, 15, 1], [0.631, -1, 17, 12, 2],
        [0.648, -1, 23, 14, 0],
        [0.802, -1, 18, 13, 1], [0.821, -1, 23, 15, 0], [0.845, -1, 17, 12, 2],
        [0.862,  1, 19, 14, 0], [0.881,  1, 24, 13, 1], [0.898,  1, 18, 12, 0],
      ]) {
        broadleafFall(K(s), side, gap, h,
                      tone === 2 ? MAPLE_R : (tone ? MAPLE_G2 : MAPLE_G),
                      { lobes: 4, spread: 1.2, barkCol: [0.34, 0.30, 0.26] });
      }

      // Shrub clumps for low-level ground greenery detail
      for (let i = 0; i < 18; i++) {
        const s = 0.16 + i * 0.0088;
        if (s >= 0.19 && s <= 0.23) continue;
        bush(K(s), (i % 2) ? 1 : -1, 9 + hash(i * 11) * 5,
          (i % 2) ? [0.22, 0.42, 0.20] : [0.18, 0.38, 0.18]);
      }

      forestEdge(0.35, 0.50, 1, 12, {
        density: 0.65, hMin: 7, hMax: 13,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.12
      });
      forestEdge(0.35, 0.48, -1, 12, {
        density: 0.55, hMin: 7, hMax: 12,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.10
      });
      forestEdge(0.495, 0.535, -1, 24, {
        density: 0.62, hMin: 8, hMax: 15,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.12
      });
      forestEdge(0.655, 0.688, 1, 42, {
        density: 0.58, hMin: 8, hMax: 14,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.16
      });
      // Scattered bushes in the mid-island infield near the Casino approach
      for (let i = 0; i < 10; i++) {
        if ((i % 2) && 0.37 + i * 0.012 >= 0.38) continue;   // right side: the 0.38-0.50 hedge owns it (bush x hedge clip)
        bush(K(0.37 + i * 0.012), (i % 2) ? 1 : -1, 10 + hash(i * 7) * 4,
          (i % 2) ? [0.20, 0.40, 0.18] : [0.24, 0.44, 0.20]);
      }
      cameraTower(K(0.385), 1, 25, { h: 16 });
      sponsorHoarding(0.36, 0.44, 1, 11, {
        // Each colour three 9 m boards long (#15314).
        palette: [[0.14, 0.42, 0.68], [0.90, 0.90, 0.90], [0.90, 0.62, 0.14]].flatMap((c) => [c, c, c]),
      });
      billboard(K(0.44), -1, 10, 12, 4, [0.20, 0.46, 0.42]);

      // (the older 3-tier casino-like mass at 0.25 R 175 was removed: it competed with
      // the required 4-tier montreal-casino at 0.274 R 95 and read as a second casino.)

      for (let i = 0; i < 13; i++) {
        farBank(K(0.27 + i * 0.015), -1, 185, 320, 220);
      }

      {
        const a = anchor(K(0.335), -1, 210);
        if (!onTrack(a.c[0], a.c[2], 30)) {
          const b = [a.r, a.u, a.t];
          const foot = vadd(a.c, a.u, BANK_T - a.c[1]);
          const STEEL  = [0.78, 0.80, 0.83];
          const STEEL_D = [0.66, 0.68, 0.72];
          modelGroup("montreal-calder-trois-disques", {
            center: vadd(foot, a.u, 11), size: [26, 26, 26], basis: b,
          }, (stage) => {
            stage._mat = MAT.METAL;
            const LEGS = [[-1, -1, 1.00], [1, -1, 1.07], [-1, 1, 1.14], [1, 1, 1.21]];
            for (const [dr, dt, sc] of LEGS) {
              for (let i = 0; i < 6; i++) {
                const f = i / 5, f2 = (i + 1) / 5;
                const s1 = (1.2 + f * 6.2) * sc, s2 = (1.2 + f2 * 6.2) * sc;
                const y1 = 10.5 - f * 10.0, y2 = 10.5 - f2 * 10.0;
                const p1 = vadd(vadd(vadd(foot, a.r, dr * s1), a.t, dt * s1), a.u, y1);
                const p2 = vadd(vadd(vadd(foot, a.r, dr * s2), a.t, dt * s2), a.u, y2);
                strut(p2, p1, 0.78 - f * 0.15, i % 2 ? STEEL : STEEL_D, 7, stage);
              }
            }
            // Waist and body as round members, and ONE disc rather than three.
            // Three overlapping 14-segment disc rims share facet normals, and
            // together with the flat body plates they kept montreal at +1 on
            // coplanar-audit whatever the offsets (thickness, depth, splay,
            // placement). Rounding the body and reducing to a single disc
            // removes the last cluster of parallel flat faces — a
            // simplification of Calder's plate-steel form, but a decorative
            // landmark is not worth spending the ratchet budget it protects.
            // The four diagonal leg centres reach ~2.57 m from the waist axis
            // at their top segment, so their 0.85 m caps stop just outside a
            // 1.5 m waist radius (2.35 m combined): visually close, but a
            // disconnected floating cluster to the support graph.
            // A 1.8 m lower waist overlaps those caps without moving the body
            // or changing its upper silhouette.
            addFrustum(stage, vadd(foot, a.u, 11.0), 1.8, 1.1, 2.4, STEEL, 9, b);
            addFrustum(stage, vadd(foot, a.u, 13.2), 1.1, 0.7, 7.0, STEEL, 9, b);
            const disc = [a.u, a.r, a.t];
            addCyl(stage, vadd(foot, a.u, 19.4), 3.4, 0.35, STEEL, 14, disc);
            stage._mat = 0;
          });
        }
      }

      // ── JARDINS DES FLORALIES ────────────────────────────────────────────
      // The infield of Île Notre-Dame is not service compound, it is a formal
      // ornamental garden — the Floralies, laid out for the 1980 Floralies
      // Internationales and still planted, with canals, footbridges and
      // massed bedding. Half a million flowers go into its displays. The one
      // thing that must read is that the planting is GEOMETRIC: rectangular
      // parterres in blocks of single strong colour, edged in clipped green.
      // Scattered bushes would say park; blocks say Floralies.
      {
        const BED = [
          [0.86, 0.24, 0.26], [0.94, 0.72, 0.16], [0.88, 0.42, 0.62],
          [0.62, 0.34, 0.72], [0.96, 0.90, 0.82], [0.90, 0.52, 0.14],
        ];
        const EDGE = [0.20, 0.40, 0.20];
        const GRAVEL = [0.74, 0.71, 0.64];
        for (const [sf, side, gap] of [
          // Block gaps must clear each other. Rows step out 11 m x3, so a block
          // at gap G occupies G..G+22 plus a 10.4 m parterre width — the first
          // cut paired 54/72 and 60/80, which overlapped (76 vs 72, 82 vs 80)
          // and put two identical gravel pads at the same height on one plane.
          // That was montreal's +1 coplanar spot in CI.
          [0.205, 1, 54], [0.245, 1, 92], [0.560, 1, 60], [0.600, 1, 98],
        ]) {
          const kk = K(sf), a0 = anchor(kk, side, gap);
          if (onTrack(a0.c[0], a0.c[2], 26)) continue;
          const b = [a0.r, a0.u, a0.t];
          for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 4; c++) {
              const hv = hash(kk * 31 + r * 13 + c * 7);
              const p = vadd(vadd(a0.c, a0.r, r * 11), a0.t, (c - 1.5) * 11);
              if (onTrack(p[0], p[2], 14)) continue;
              const gy = groundUnder(p[0], p[2]);
              if (gy != null) p[1] = gy;
              // Gravel walk under and around each parterre.
              addBox(out, vadd(p, a0.u, 0.22), [10.4, 0.44, 10.4], GRAVEL, b);
              // Clipped green edging, then the massed colour inside it.
              out._mat = MAT.FOLIAGE;
              addBox(out, vadd(p, a0.u, 0.35), [8.6, 0.60, 8.6], EDGE, b);
              addBox(out, vadd(p, a0.u, 0.52), [7.0, 0.62, 7.0],
                     BED[Math.floor(hv * 997) % BED.length], b);
              out._mat = 0;
            }
          }
        }
      }


      // DETAIL 2026-10-05: island midfield densify — service paths, low park
      // sheds, tree variety. Sheet-04 overview was empty green between loops.
      // Preserves flatTerrain; no terrain mounds. Gaps clear of Floralies pads.
      (function islandMidfield() {
        const PATH = [0.62, 0.60, 0.54];
        const TECH = [0.74, 0.76, 0.78], TECH_D = [0.60, 0.62, 0.66];
        const WIN = [0.48, 0.60, 0.72];
        for (const [sf, side, gap, len, wid] of [
          [0.22, 1, 48, 90, 12],
          [0.30, 1, 62, 100, 13],
          [0.38, -1, 36, 80, 12],
          [0.48, 1, 52, 95, 13],
          [0.70, -1, 40, 85, 12],
          [0.78, 1, 55, 90, 12],
        ]) {
          groundPatch(K(sf), side, gap, [wid, 0.20, len], PATH, {
            id: `montreal-svc-${Math.round(sf * 1000)}-${side > 0 ? "r" : "l"}`,
            samples: 4,
          });
        }
        for (let i = 0; i < 8; i++) {
          const sf = 0.20 + i * 0.075;
          if (i === 1) continue; // casino plinth occupies this shed site
          if (sf > 0.57 && sf < 0.64) continue; // foldback keep-out: the two legs run <35 m apart over 0.585-0.655
          const side = (i % 2) ? 1 : -1;
          const gap = 55 + hash(i * 13) * 28;
          const a = anchor(K(sf), side, gap), b = [a.r, a.u, a.t];
          if (onTrack(a.c[0], a.c[2], 18)) continue;
          const foot = a.c.slice();
          const gy = groundUnder(foot[0], foot[2]);
          if (gy !== null) foot[1] = gy;
          const w = 14 + hash(i * 7) * 8;
          const h = 5.5 + hash(i * 11) * 3.5;
          const d = 16 + hash(i * 19) * 10;
          const hf = (d / 2 + 3) / track.total;
          indexSolid(sf - hf, sf + hf, side, gap - w / 2 - 2, w + 5);
          out._mat = MAT.CONCRETE;
          seat.box(out, foot, [w, h, d], i % 2 ? TECH : TECH_D, b);
          out._mat = MAT.METAL;
          addBox(out, vadd(foot, a.u, h + 0.22), [w * 1.06, 0.4, d * 1.06],
            [0.86, 0.87, 0.89], b);
          out._mat = MAT.GLASS;
          addBox(out, vadd(vadd(foot, a.u, h * 0.52), a.r, side * (w * 0.5 + 0.08)),
            [0.18, h * 0.38, d * 0.5], WIN, b);
          out._mat = 0;
        }
        // Casino approach plaza cue — pale pad + low bollards.
        {
          const a = anchor(K(0.255), 1, 95), b = [a.r, a.u, a.t];
          if (!onTrack(a.c[0], a.c[2], 20)) {
            groundPatch(K(0.255), 1, 95, [28, 0.18, 36], [0.70, 0.71, 0.72], {
              id: "montreal-casino-plaza", samples: 4,
            });
            for (let i = 0; i < 5; i++) {
              const p = vadd(vadd(a.c, a.t, (i - 2) * 6), a.u, 0.05);
              addCyl(out, p, 0.18, 0.9, [0.55, 0.56, 0.58], 5, b);
            }
          }
        }
        // Casino de Montréal — Expo 67 French pavilion mass + Quebec annex.
        // https://en.wikipedia.org/wiki/Montreal_Casino — Île Notre-Dame beside
        // the Olympic Basin; defines the “casino straight” sight-line from the
        // existing plaza / footbridge cues (side +1, basin side of the island).
        // DRY GROUND: the river band on this side (waterBand 72–180 m, s 5/16–11/16)
        // begins at s≈0.3125, so the earlier (0.308, 138 m) site stood in the river
        // (headless probe: 99 % of the footprint under water triangles). s 0.274 /
        // 95 m keeps the whole footprint (gap 47–143, incl. the annex) on the
        // terrain ribbon / grass floor with 0 water cells and ≥ 40 m to any road.
        {
          const ca = anchor(K(0.274), 1, 95);
          const cb = [ca.r, ca.u, ca.t];
          const foot = ca.c.slice();
          const gy = groundUnder(foot[0], foot[2]);
          if (gy !== null) foot[1] = gy;
          const FACE = [0.82, 0.84, 0.86];
          const FACE_D = [0.72, 0.74, 0.78];
          const GLAZING = [0.23, 0.36, 0.47];
          const GOLD = [0.82, 0.68, 0.32];
          modelGroup("montreal-casino", {
            center: vadd(vadd(foot, ca.u, 28), ca.t, 9.5),
            size: [76, 58, 82],   // x: plinth ±36; t: −30 (tiers) … +48 (annex)
            basis: cb,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            addBox(stage, vadd(foot, ca.u, 1.2), [72, 2.4, 58], FACE_D, cb);
            const tiers = [
              { w: 68, d: 52, h: 12, y: 2.4 },
              { w: 58, d: 44, h: 11, y: 14.4 },
              { w: 48, d: 36, h: 10, y: 25.4 },
              { w: 36, d: 28, h: 9, y: 35.4 },
            ];
            for (let ti = 0; ti < tiers.length; ti++) {
              const tier = tiers[ti];
              const inset = ti * 0.35;
              const w = tier.w - inset * 2, d = tier.d - inset * 2;
              const base = vadd(vadd(foot, ca.u, tier.y), ca.t, -4 + inset);
              seat.box(stage, base, [w, tier.h, d], ti % 2 ? FACE : FACE_D, cb);
              // Expo 67 French pavilion: staggered sun blades on the road and
              // approach faces. A single dark backing per face keeps the bays legible.
              for (const end of [false, true]) {
                const along = end ? ca.r : ca.t, normal = end ? ca.t : ca.r;
                const face = vadd(base, normal, -(end ? d : w) / 2);
                const span = (end ? w : d) - 4;
                const axes = end ? [ca.t, ca.u, ca.r] : cb;
                seat.box(stage, vadd(vadd(face, ca.u, 1.1), normal, -0.08),
                  [0.30, tier.h - 2.2, span], GLAZING, axes);
                const count = Math.round(span / 6);
                for (let j = 0; j < count; j++) {
                  const blade = vadd(face, along, span * ((j + 0.5) / count - 0.5));
                  const lift = 0.38 + 0.52 * ((ti + j) % 3);
                  seat.box(stage, vadd(vadd(blade, normal, -0.65), ca.u, lift),
                    [1.34, tier.h - lift - 0.28, 0.78], FACE, axes);
                }
              }
            }
            addBox(stage, vadd(vadd(vadd(foot, ca.u, 8.2), ca.t, 30), ca.r, 20),
              [21, 15.5, 36], GOLD, cb);
            addBox(stage, vadd(vadd(vadd(foot, ca.u, 18.4), ca.t, 30), ca.r, 20),
              [17, 9.5, 30], [0.88, 0.74, 0.38], cb);
            // Terrace collars wrap each change in section. The approach
            // sees the gold wing through a projecting glazed stair gallery.
            const at = (x, y, z) => vadd(vadd(vadd(foot, ca.r, x), ca.u, y), ca.t, z);
            for (let i = 0; i < tiers.length; i++) {
              const t = tiers[i];
              addBox(stage, at(0, t.y + t.h - 0.21, -4 + i * 0.35),
                [t.w + 3 - i * 0.7, 0.57, t.d + 2.86 - i * 0.7], FACE, cb);
            }
            addBox(stage, at(9.47, 9.16, 36), [1.48, 12.48, 21.9], GLAZING, cb);
            for (const z of [26, 31, 36, 41, 46])
              addBox(stage, at(8.64, 9.24, z), [0.49, 13.52, 0.41], FACE, cb);
            addBox(stage, at(10.2, 15.72, 36), [7.3, 0.68, 23.46], GOLD, cb);
            addBox(stage, at(0, 46.15, -3), [20, 3.56, 16], GLAZING, cb);
            addBox(stage, at(0, 48.1, -3), [23, 0.49, 19], FACE, cb);
            stage._mat = 0;
            return true;
          }, { required: true });
        }
        for (let i = 0; i < 14; i++) {
          const sf = 0.21 + i * 0.045;
          if (sf > 0.52 && sf < 0.58) continue;
          const side = (i % 3 === 0) ? -1 : 1;
          const gap = 28 + hash(i * 23) * 22;
          const ht = 7 + hash(i * 29) * 5;
          if (i % 4 === 0) pine(K(sf), side, gap, ht + 2, FOLIAGE);
          else if (i % 4 === 1) tree(K(sf), side, gap, ht, FOLIAGE2);
          else bush(K(sf), side, gap, (i % 2) ? [0.22, 0.42, 0.20] : [0.18, 0.38, 0.18]);
        }
      })();

      // ── Biosphère (Expo 67 US pavilion) — Île Sainte-Hélène, far bank. ─────
      // BIE, 10 Apr 2019: an open triangulated sphere, 76 m diameter / 61 m high.
      // https://ppp.bie-paris.org/site/en/latest/blog/entry/a-to-z-of-expo-architects-buckminster-fuller
      // Retain the existing approximate 62 m height (other references: 62 m);
      // this is a 61–62 m silhouette, not a surveyed footprint or bearing.
      // The former opaque frusta hid the frame and clipped the crown; their
      // midpoint origins also misused the base-anchored addFrustum contract.
      {
        const a = anchor(K(0.30), -1, 320);
        const b = [a.r, a.u, a.t];
        const R = 38, HEIGHT = 62, CY = HEIGHT - R;
        let foot = vadd(a.c, a.u, BANK_T - a.c[1]);
        const baseRadius = Math.sqrt(R * R - CY * CY);
        // The far-bank slab meets a higher island ribbon on one side. Seat
        // the level ring above its highest sampled ground, rather than bury
        // two whole members beneath that ribbon. Short piers bridge the low
        // side; the spherical frame keeps its shape and authored XZ site.
        let baseLift = 0;
        const basePoint = (phi) => vadd(vadd(foot, a.r, baseRadius * Math.cos(phi)),
          a.t, baseRadius * Math.sin(phi));
        for (let m = 0; m < 12; m++) {
          const p0 = basePoint(m / 12 * Math.PI * 2);
          const p1 = basePoint((m + 1) / 12 * Math.PI * 2);
          for (let j = 0; j <= 4; j++) {
            const f = j / 4;
            // Sample the actual polygon chord, including its finite width;
            // a circular arc alone misses terrain between the frame nodes.
            for (const side of [-1, 0, 1]) {
              const phi = (m + f) / 12 * Math.PI * 2;
              const p = p0.map((v, k) => v + (p1[k] - v) * f +
                side * 0.55 * (a.r[k] * Math.cos(phi) + a.t[k] * Math.sin(phi)));
              const gy = groundUnder(p[0], p[2]);
              if (gy !== null) baseLift = Math.max(baseLift, gy - p[1]);
            }
          }
        }
        // Radius + clearance keeps the lower member faces above the land,
        // rather than placing only their centreline on the highest surface.
        foot = vadd(foot, a.u, baseLift + 0.55 + 0.05);
        const emitBio = (stage) => {
          const FRAME = [0.80, 0.82, 0.85];
          const MUSEUM = [0.68, 0.70, 0.73];
          const MER = 12, levels = [0, 12, CY, 36, 48, 57];
          // All rings share one sphere. The equator is at CY, the crown at
          // HEIGHT; no below-ground frame or broad, flat cut across the top.
          const surf = (y, phi) => {
            const radius = Math.sqrt(Math.max(0, R * R - (y - CY) * (y - CY)));
            return vadd(vadd(vadd(foot, a.u, y),
              a.r, radius * Math.cos(phi)), a.t, radius * Math.sin(phi));
          };
          // Matte pale frame: preserves the steel's light daytime appearance
          // without the emissive-looking night response of the old METAL skin.
          stage._mat = MAT.CONCRETE;
          for (let j = 0; j < levels.length; j++) {
            for (let m = 0; m < MER; m++) {
              const phi = m / MER * Math.PI * 2;
              const next = (m + 1) / MER * Math.PI * 2;
              const p = surf(levels[j], phi);
              if (j === 0) {
                const gy = groundUnder(p[0], p[2]);
                if (gy !== null && p[1] - gy > 0.15) {
                  strut([p[0], gy - 0.1, p[2]], p, 0.65, MUSEUM, 3, stage);
                }
              }
              strut(p, surf(levels[j], next), 0.55, FRAME, 3, stage);
              if (j + 1 < levels.length) {
                strut(p, surf(levels[j + 1], phi), 0.55, FRAME, 3, stage);
                strut(p, surf(levels[j + 1], next), 0.45, FRAME, 3, stage);
              } else {
                strut(p, vadd(foot, a.u, HEIGHT), 0.55, FRAME, 3, stage);
              }
            }
          }
          // The source photograph shows museum platforms inside the frame.
          // These two decks and their grounded columns are a simplified cue;
          // their dimensions and arrangement are artistic, not surveyed.
          for (const x of [-9, 9]) for (const z of [-9, 9]) {
            const p = vadd(vadd(foot, a.r, x), a.t, z);
            const gy = groundUnder(p[0], p[2]);
            const bottom = p.slice();
            if (gy !== null) bottom[1] = Math.min(p[1], gy - 0.1);
            const h = 24.3 + p[1] - bottom[1];
            addBox(stage, vadd(bottom, a.u, h / 2),
              [1.4, h, 1.4], MUSEUM, b);
          }
          for (const y of [12, 24]) {
            addBox(stage, vadd(foot, a.u, y), [24, 0.8, 24], MUSEUM, b);
          }
          stage._mat = 0;
        };
        modelGroup("montreal-biosphere", {
          // Include the low-side piers as well as the raised spherical crown.
          center: vadd(foot, a.u, HEIGHT * 0.5 - 1),
          size: [R * 2 + 4, HEIGHT + 8, R * 2 + 4],
          basis: b,
        }, emitBio, { required: true });
      }

      for (let i = 0; i < 5; i++) {
        farBank(K(0.32 + i * 0.019), -1, 1500, 1760, 320, [0.36, 0.41, 0.40]);
      }

      cityFront(0.36, 0.41, -1, 1520, {
        minH: 55, maxH: 130, depth: 26, step: 30,
        palette: [
          [0.56, 0.60, 0.66], [0.60, 0.62, 0.68],
          [0.52, 0.56, 0.62], [0.58, 0.60, 0.66],
        ],
        lit: false,
        windowCol: [0.64, 0.78, 0.96],
        floor: 6,
      });
      // A couple of taller hero towers in the middle of the cluster (René-Lévesque)
      for (let i = 0; i < 5; i++) {
        const k = K(0.37 + (i / 5) * 0.03);
        backdrop(k, -1, 1560 + hash(i * 19) * 70,
                 [22, 100 + hash(i * 13) * 70, 22], [0.54, 0.58, 0.64]);
      }

      {
        const jk = K(0.37);
        const ja = anchor(jk, -1, 1400);
        const jb = [ja.r, ja.u, ja.t];
        const STEEL = [0.62, 0.64, 0.68];    // silver-grey painted steel truss
        const SPAN = 500, DECK_Y = 16, TOP_Y = 45, BAYS = 12;
        const half = SPAN / 2;
        // Deck (roadway) — continuous low chord along the span
        addBox(out, vadd(ja.c, ja.u, DECK_Y), [12, 2.4, SPAN], STEEL, jb);
        // Top chord of the through-truss
        addBox(out, vadd(ja.c, ja.u, TOP_Y), [8, 1.6, SPAN], STEEL, jb);
        let prevTop = vadd(vadd(ja.c, ja.t, -half), ja.u, TOP_Y);
        let prevBot = vadd(vadd(ja.c, ja.t, -half), ja.u, DECK_Y + 1.2);
        for (let i = 0; i <= BAYS; i++) {
          const off = -half + (SPAN / BAYS) * i;
          const top = vadd(vadd(ja.c, ja.t, off), ja.u, TOP_Y);
          const bot = vadd(vadd(ja.c, ja.t, off), ja.u, DECK_Y + 1.2);
          strut(bot, top, 0.5, STEEL, 4);        // vertical post
          if (i > 0) {
            strut(prevBot, top, 0.4, STEEL, 4);  // diagonal
            strut(prevTop, bot, 0.4, STEEL, 4);  // opposing diagonal (X-bracing)
          }
          prevTop = top; prevBot = bot;
        }
        // Main piers connect the underside of the deck to the riverbed.
        for (const off of [-half * 0.55, half * 0.55]) {
          const underside = vadd(vadd(ja.c, ja.t, off), ja.u, DECK_Y - 1.2);
          foundation(out, { center: underside, size: [6, 6], top: underside[1],
            ground: ja.c[1], basis: jb, col: [0.48, 0.49, 0.52] });
        }
      }

      {
        const hk = K(0.332);
        const ha = anchor(hk, -1, 790);
        const hb = [ha.r, ha.u, ha.t];
        const CUBE = 9;                        // module edge length (m)
        const TONE_A = [0.72, 0.70, 0.65];      // pale warm concrete
        const TONE_B = [0.80, 0.79, 0.75];      // lighter tone
        const LAYOUT = [
          [0, 0, 0], [1, 0, 0], [2, 0, 0.28], [3, 0, 0], [4, 0, 0],
          [-0.28, 1, 0.31], [1.12, 1, 0.36], [2.12, 1, 0.63], [3.65, 1, 0.32],
          [0.36, 2, 0.64], [1.52, 2, 0.95], [3.12, 2, 0.68],
          [0.67, 3, 1.0], [2.74, 3, 1.02],
          [0.36, 4, 1.34],
        ];
        modelGroup("montreal-habitat67", {
          center: vadd(vadd(vadd(ha.c, ha.t, CUBE * 2), ha.u, CUBE * 2.5), ha.r, -CUBE * 0.6),
          size: [CUBE * 5 + 6, CUBE * 5 + 6, CUBE * 6 + 6],
          basis: hb,
        }, (stage) => {
          for (let i = 0; i < LAYOUT.length; i++) {
            const [tOff, level, rJog] = LAYOUT[i];
            // Offset concrete homes expose the roof gardens of the level below.
            // At 790 m use one deep ribbon per module and broad planted parapets.
            const h = CUBE * 0.94;
            const base = vadd(vadd(vadd(ha.c, ha.t, tOff * CUBE), ha.u, level * h), ha.r, -rJog * CUBE);
            const at = (r, y, t = 0) => vadd(vadd(vadd(base, ha.r, r), ha.u, y), ha.t, t);
            stage._mat = MAT.CONCRETE;
            seat.box(stage, base, [8.8, h, 8.7], i % 2 ? TONE_A : TONE_B, hb);
            stage._mat = MAT.GLASS;
            // The ribbon stands 0.5 m off the precast wall: a few centimetres
            // would z-fight at 790 m. A roof terrace projects above every third.
            const z = i % 2 ? -0.44 : 0.44;
            TrackGeom.emit(stage, [at(4.9, 2.45, z - 3.23), at(4.9, 2.45, z + 3.23),
              at(4.9, 6.1, z + 3.23), at(4.9, 6.1, z - 3.23)], [0.22, 0.31, 0.36], base);
            if (i % 3 === 0)
              seat.box(stage, at(4.82, 6.24, z), [1.63, 0.42, 7.18], TONE_A, hb);
            // Exposed end faces only. A shared party wall gets no windows.
            if (i === 0 || i === 5 || i === 9 || i === 12 || i === 14)
              seat.box(stage, at(1.04, 2.6, -4.6), [4.8, 3.4, 1.0], [0.25, 0.33, 0.37], hb);
            stage._mat = MAT.CONCRETE;
            seat.box(stage, at(3.57, h, 0), [1.16, 0.95, 6.9], i % 3 ? FOLIAGE : FOLIAGE2, hb);
          }
          stage._mat = 0;
          return true;
        });
      }

      {
        const k = K(0.45);
        const frame = frameAt(0.45);
        const deckY = frame.c[1] + 8;
        for (const side of [-1, 1]) {
          const a = anchor(k, side, 5);
          const h = deckY - a.c[1];
          const capY = deckY - 0.4;        // underside of the pier head plate
          const center = vadd(a.c, a.u, h / 2);
          const basis = [a.r, a.u, a.t];
          modelGroup(`montreal-casino-footbridge-support-${side < 0 ? "left" : "right"}`, {
            center,
            size: [1.1, h, 3.4],
            basis,
          }, (stage) => {
            // Not plain boxes on anchor().c: that is deliberately sunk 0.3 m
            // BELOW the sampled surface (see the embed note in
            // js/track/scenery/nature.js) so a flat-based prop cannot float off
            // the downhill edge of a slope — right for a tree or a sign, wrong
            // for a BRIDGE PIER, whose feet would be buried.
            // foundation() is the engine's terrain-anchoring mechanism — it
            // samples the REAL terrain ribbon at the corners and centre of the
            // leg's own footprint and fills from `top` down to the lowest of
            // them, so each leg finds its own grade instead of inheriting one
            // point's offset. embed 0 because Île Notre-Dame is a dead-level
            // shelf (flatTerrain) — there is no slope seam here to hide, and a
            // pier that meets the ground is the whole point. `ground` is the
            // anchor's own surface reading, used only if the ribbon does not
            // cover the footprint, so a required model can never fail to build.
            let ok = false;
            for (const along of [-1.2, 1.2]) {
              ok = foundation(stage, {
                center: vadd(a.c, a.t, along),
                size: [0.65, 0.65],
                top: capY,
                basis,
                col: [0.60, 0.62, 0.64],
                embed: 0,
                ground: a.c[1] + 0.3,
              }) || ok;
            }
            addBox(stage, vadd(a.c, a.u, h - 0.2),
              [1.1, 0.4, 3.4], [0.66, 0.68, 0.70], basis);
            return ok;
          }, { required: true });
        }
        overheadSpan({
          id: "montreal-casino-footbridge",
          frac: 0.45,
          clearance: 8,
          thickness: 1,
          depth: 4,
          supportGap: 5,
          color: [0.68, 0.70, 0.72],
          required: true,
          supports: false,
        });
      }

      ferrisWheel(K(0.42), 1, 200, 34);
      // fairground tower beside ferris wheel
      tower(K(0.40), 1, 220, 14, 46,
        { col: [0.78, 0.62, 0.40], seg: 6, cap: true, capCol: [0.8, 0.3, 0.2], mast: 10 });

      // ── L'Épingle (T10) hairpin grandstands — wave-6 required landmark. ─────────
      // L'Épingle is the FIA turn 10; in THIS def it is turns[9]
      // (racing frac 0.6178, built |k| 0.062 → r ≈ 16 m, k < 0 = RIGHT-hander),
      // so its OUTSIDE is side −1 and the inside bulb is side +1. Re-seated
      // 2026-11-10 from 0.55 (the kit stood ~250 m early on the approach
      // straight with the sides inverted). Sources: grandprixgrandtours.com/
      // canada-circuit-guide/ (GS 15/21/24 outside the hairpin; GS 34 inside
      // the apex); motorsporttickets.com grandstand guide. GS 24 is the Lance
      // Stroll stand (not GS 21).
      // Only the apex stand is in the required group: an AABB spanning the
      // flank stands wraps the r ≈ 16 m hairpin and its emitted footprint
      // would cover the road, so the flank stands and GS 34 build into `out`.
      // No floating cantilever lips — those floated on the float-audit.
      {
        const CONC = [0.70, 0.72, 0.74], CONC2 = [0.64, 0.66, 0.68];
        const TEAL_F = [0.18, 0.48, 0.52];
        const HP = 0.6178;  // def.turns[9] (T10), the hairpin apex
        const stand = (dst, s, gap, len, rows, fascia) => {
          const a = anchor(K(s), -1, gap);
          const b = [a.r, a.u, a.t];
          dst._mat = MAT.CONCRETE;
          for (let t = 0; t < rows; t++) {
            const outLat = -1 * (2.0 + t * 1.5);
            addBox(dst, vadd(vadd(a.c, a.r, outLat), a.u, 0.7 + t * 1.0),
              [2.8, 1.0, len - t * 1.5], t & 1 ? CONC : CONC2, b);
          }
          dst._mat = MAT.METAL;
          addBox(dst, vadd(vadd(a.c, a.r, -1.6), a.u, 1.3),
            [0.28, 0.85, len * 0.9], fascia || TEAL_F, b);
          dst._mat = 0;
        };
        const a0 = anchor(K(HP), -1, 29);
        const b0 = [a0.r, a0.u, a0.t];
        modelGroup("montreal-hairpin-grandstands", {
          center: vadd(a0.c, a0.u, 5),
          size: [14, 12, 40],
          basis: b0,
        }, (stage) => {
          stand(stage, HP, 24, 34, 5, TEAL_F);   // apex stand, outside
          // Raked banks split at the centre stair. Rear rail above the
          // final row, with open ends for the flanking sections.
          const at = (x, y, z) => vadd(vadd(vadd(a0.c, a0.r, x), a0.u, y), a0.t, z);
          for (let j = 0; j < 5; j++) {
            const x = 3.72 - 1.5 * j;
            for (const end of [-1, 1])
              addBox(stage, at(x, 1.38 + j, end * 7.04), [0.8, 0.42, 12.27],
                j % 2 ? TEAL_F : [0.11, 0.26, 0.38], b0);
            addBox(stage, at(x + 0.31, 1.41 + j, 0), [0.71, 0.51, 1.63], CONC2, b0);
          }
          for (const z of [-13, 0, 13])
            addBox(stage, at(-3.94, 5.76, z), [0.16, 1.27, 0.17], TEAL_F, b0);
          addBox(stage, at(-3.94, 6.38, 0), [0.2, 0.18, 27.4], TEAL_F, b0);
        }, { required: true });
        // Flank stands around the outside of the hairpin (each on its own node).
        stand(out, HP - 0.004, 24, 30, 4, [0.86, 0.24, 0.20]);
        stand(out, HP + 0.004, 24, 30, 4, [0.90, 0.82, 0.22]);
        // GS 34 — in the inside bulb facing the apex (side +1). The bulb is
        // ~30 m across, so the rows run 10 m along t and step back along +r.
        {
          const a = anchor(K(HP), 1, 7);
          const b = [a.r, a.u, a.t];
          out._mat = MAT.CONCRETE;
          for (let t = 0; t < 5; t++) {
            const outLat = 1.6 + t * 1.65;
            addBox(out, vadd(vadd(a.c, a.r, outLat), a.u, 0.65 + t * 1.05),
              [3.0, 1.05, 10 - t * 0.6], t & 1 ? CONC : CONC2, b);
          }
          out._mat = MAT.METAL;
          addBox(out, vadd(vadd(a.c, a.r, 1.2), a.u, 1.4),
            [0.30, 0.9, 9], [0.22, 0.42, 0.62], b);
          out._mat = 0;
        }
      }
      // Apex blocks on the inside only (+1): the outside (−1) is the tyre wall
      // below, and a gap-3 block there clipped the kit furniture at the apex.
      for (let j = 0; j < 3; j++) place(K(0.614 + j * 0.004), 1, 3, [3, 0.84, 4], (j % 2) ? KERB_R : KERB_W);
      // T10 hairpin tyre walls + marshal post: braking-zone and apex OUTSIDE (−1).
      tyreWall(0.598, 0.607, -1, 4.5, [0.85, 0.30, 0.20]);
      tyreWall(0.608, 0.628, -1, 4.5, [0.90, 0.85, 0.20]);
      marshalPost(K(0.605), -1, 9);
      billboard(K(0.600), -1, 11, 12, 4, [0.24, 0.30, 0.62]);

      // DETAIL 2026-10-05: T10 hairpin stand livery densify + billboards (sheet-04).
      // End fascias on the three outside stands (side −1, same nodes) and
      // Canadian GP brand boards round the hairpin; re-seated with the stands.
      {
        const TEAL_S = [0.14, 0.46, 0.52], RED_S = [0.86, 0.22, 0.18];
        const YEL_S = [0.90, 0.82, 0.20];
        for (const [sf, side, gap, col] of [
          [0.6138, -1, 22, RED_S], [0.6178, -1, 22, TEAL_S], [0.6218, -1, 22, YEL_S],
        ]) {
          const a = anchor(K(sf), side, gap), b = [a.r, a.u, a.t];
          if (onTrack(a.c[0], a.c[2], 4)) continue;
          out._mat = MAT.METAL;
          for (const sgn of [-1, 1]) {
            addBox(out, vadd(vadd(a.c, a.t, sgn * 14), a.u, 3.2),
              [2.6, 5.8, 0.4], col, b);
          }
          out._mat = 0;
        }
        for (const [sf, side, gap, col] of [
          [0.604, 1, 4, [0.88, 0.18, 0.16]],
          [0.609, -1, 11, [0.14, 0.42, 0.68]],
          [0.628, 1, 4, [0.90, 0.78, 0.16]],
          [0.634, -1, 11, [0.10, 0.48, 0.42]],
        ]) {
          billboard(K(sf), side, gap, 11, 3.6, col);
        }
      }

      // Casino/back straight runs the length of the Olympic Basin — cool teal.
      billboard(K(0.58), -1, 11, 12, 4, [0.14, 0.46, 0.62]);

      {
        waterBand(0.565, 0.679, 1, 24, 144, 12, BASIN,
          { id: "montreal-olympic-basin-straight" });
      }
      // Small white regatta lane/start towers standing in the basin water
      for (const s of [0.60, 0.67]) {
        const a = anchor(K(s), 1, 22);
        if (onTrack(a.c[0], a.c[2], 2)) continue;
        const b = [a.r, a.u, a.t];
        addBox(out, vadd(a.c, a.u, 3.0), [2.0, 6.0, 2.0], [0.86, 0.87, 0.90], b);
        addBox(out, vadd(a.c, a.u, 6.2), [2.6, 0.5, 2.6], [0.70, 0.72, 0.76], b);
      }
      // Finish/announcer tower anchors the long Olympic Basin straight.
      rowingTower("montreal-rowing-tower-finish", 0.625, 1, 48, 19);
      // Right verge: island parkland trees on the FAR bank beyond the basin
      // Split around the finish tower (0.625, 48 m): a belt tree grew through it.
      for (const [s0, s1] of [[0.575, 0.609], [0.641, 0.65]]) forestEdge(s0, s1, 1, 38, {
        density: 0.70, hMin: 8, hMax: 14,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.20
      });
      // Left verge: infield trees along the Casino straight, split around the
      // three outside stands at the T10 turns[9] apex (0.6138-0.6218, side −1).
      for (const [s0, s1] of [[0.58, 0.608], [0.628, 0.65]]) forestEdge(s0, s1, -1, 28, {
        density: 0.60, hMin: 7, hMax: 12,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.15
      });

      grandstandEx(0.65, -1, 18, 80, null, null,
        { livery: "teal", tiers: 2, roof: "cantilever", endWalls: true });

      // Short open bank on the Casino Straight. Its bottom row meets
      // the island shelf. A tube stand
      // (awning + sparse legs) here is an 18 / 10.5 m unsupported cluster.
      {
        const a = anchor(K(0.74), -1, 16);
        if (!onTrack(a.c[0], a.c[2], 6)) {
          const b = [a.r, a.u, a.t];
          const DECK = [0.70, 0.66, 0.60], TUBE = [0.60, 0.62, 0.66];
          out._mat = MAT.WOOD;
          for (let t = 0; t < 4; t++) {
            const outLat = -1 * (1.5 + t * 1.7);
            addBox(out, vadd(vadd(a.c, a.r, outLat), a.u, 0.55 + t * 0.95),
              [3.0, 0.9, 42 - t * 2], DECK, b);
            out._mat = MAT.METAL;
            addCyl(out, vadd(vadd(a.c, a.r, outLat), a.u, -0.15),
              0.10, 0.55 + t * 0.95 + 0.15, TUBE, 4, b);
            out._mat = MAT.WOOD;
          }
          out._mat = 0;
        }
      }

      // Canal / water feature off the right verge — island park internal canal
      {
        for (let i = 0; i < 2; i++) {
          const ck = K(0.78 + i * 0.023);
          waterSurface(ck, 1, 70, [28, 0.3, 74], RIVER, {
            id: `montreal-park-canal-${i}`,
          });
        }
      }
      // Park canal frontage — cool green, matching the basin/canal identity.
      billboard(K(0.84), -1, 11, 12, 4, [0.18, 0.48, 0.30]);

      forestEdge(0.84, 0.92, 1, 14, {
        density: 0.68, hMin: 8, hMax: 14,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.15
      });
      // Left-side forestEdge resumes beyond the foldback around s=0.72.
      forestEdge(0.78, 0.90, -1, 25, {
        density: 0.60, hMin: 7, hMax: 13,
        col: FOLIAGE, col2: FOLIAGE2, pineFrac: 0.10
      });

      {
        const k = K(0.80);
        building(k, 1, 28, 18, 12, 16,
          { kind: "slab", wall: [0.74, 0.76, 0.80], window: [0.52, 0.64, 0.76], floor: 3 });
      }

      // Final chicane T13-T14 — turns[12] 0.8983 (k < 0, RIGHT, r ≈ 20 m) flicking LEFT
      // at T14 turns[13] 0.9052 onto the pit straight. Entry outside = −1, exit outside = +1
      // (the Wall of Champions, below). Re-seated 2026-11-10 from 0.915-0.935.
      for (const side of [-1, 1]) {
        // +1 starts one block later: at 0.896 the inside-apex block sank 0.27 m
        // into the verge (ground-audit buried).
        for (let j = side > 0 ? 1 : 0; j < 4; j++) place(K(0.896 + j * 0.004), side, 3, [3, 0.84, 4], (j % 2) ? KERB_W : KERB_R);
      }
      tyreWall(0.890, 0.902, -1, 3.0, [0.90, 0.85, 0.20]);   // entry-right outside
      marshalPost(K(0.890), 1, 9);
      grandstandEx(0.893, -1, 12, 70, null, null, { livery: "alu", roof: "flat" });

      // ── Wall of Champions + GS 16 — wave-6 required landmark. ──────────────
      // Sources: Wikipedia Circuit Gilles Villeneuve; grandprixgrandtours.com
      // (GS 16 opposite Main = Wall of Champions / pit entry). Painted
      // "Bienvenue au Québec" wall is well-known; keep a plain painted panel
      // (Québec blue + white cross) — no lettering (would not read at scale).
      // Stand + Bienvenue panel sit on the OUTSIDE (+1). The concrete WoC
      // barrier itself stays a trackside wall() — putting a gap-1 box in the
      // required modelGroup fails emitted-footprint. Pit-side (−1) on the
      // straight is inside the pit / onTrack envelope. Re-seated 2026-11-10 from
      // 0.955-0.99 onto the chicane exit (left flick 0.905; outside = +1).
      wall(0.906, 0.926, 1, 0.8, 3.6, [0.84, 0.85, 0.87], 0.7);
      {
        const a = anchor(K(0.917), 1, 12);
        const b = [a.r, a.u, a.t];
        const CONC = [0.70, 0.72, 0.74], CONC2 = [0.64, 0.66, 0.68];
        modelGroup("montreal-wall-of-champions-stand", {
          center: vadd(vadd(a.c, a.r, 5), a.u, 6),
          size: [20, 16, 64],
          basis: b,
        }, (stage) => {
          // GS 16 viewing bank — behind the Wall, rows rise away from track.
          stage._mat = MAT.CONCRETE;
          for (let t = 0; t < 6; t++) {
            const outLat = 1 * (1.8 + t * 1.7);
            addBox(stage, vadd(vadd(a.c, a.r, outLat), a.u, 0.7 + t * 1.1),
              [3.2, 1.1, 54 - t * 2], t & 1 ? CONC : CONC2, b);
          }
          stage._mat = MAT.METAL;
          addBox(stage, vadd(vadd(a.c, a.r, 1.4), a.u, 1.5),
            [0.32, 1.0, 50], [0.18, 0.48, 0.52], b);
          // No floating canopy — a lip at y≈9 without legs failed unsupported.
          // Bienvenue / Québec painted panel (plain, no glyphs) behind the Wall.
          const ap = anchor(K(0.917), 1, 4.0);
          const bp = [ap.r, ap.u, ap.t];
          for (const ot of [-8, -2.5, 2.5, 8]) {
            // Posts from slightly below grade so the support chain reaches terrain.
            addCyl(stage, vadd(ap.c, ap.t, ot), 0.14, 5.4, [0.32, 0.32, 0.35], 5, bp);
          }
          addBox(stage, vadd(ap.c, ap.u, 4.8), [0.14, 2.1, 20], [0.14, 0.32, 0.64], bp);
          addBox(stage, vadd(ap.c, ap.u, 4.8), [0.18, 0.45, 20], [0.94, 0.95, 0.98], bp);
          addBox(stage, vadd(ap.c, ap.u, 4.8), [0.18, 2.1, 0.55], [0.94, 0.95, 0.98], bp);
          addBox(stage, vadd(ap.c, ap.u, 3.6), [0.12, 0.28, 16], [0.88, 0.18, 0.16], bp);
          stage._mat = 0;
        }, { required: true });
      }
      // Red accent stripe on the WoC concrete face (Bienvenue cue; outside the
      // required group so emitted-footprint stays clear of the ribbon).
      {
        const aw = anchor(K(0.917), 1, 0.85);
        addBox(out, vadd(aw.c, aw.u, 1.8), [0.10, 0.60, 20], [0.88, 0.20, 0.18], [aw.r, aw.u, aw.t]);
      }
      billboard(K(0.96), -1, 12, 14, 4, [0.85, 0.30, 0.16]);
      // NIGHT LIGHTING (survey defect 1): def lamp is "none" and the def's lighting
      // exclusions (0.05-0.09, 0.60-0.64, pinned by montreal-foundation.spec) stay
      // as they are, so the race lighting is these scenery-only masts, which also
      // register point lights (catalunya / dijon idiom, #1930). Pit straight, Senna S,
      // hairpin approach + apex, the Casino straight and the final chicane.
      if (typeof floodMast === "function") {
        for (const [s, side, gap] of [
          [0.012, 1, 30], [0.034, 1, 34], [0.958, -1, 30], [0.975, -1, 32],
          [0.058, 1, 18], [0.078, 1, 18], [0.070, -1, 20],
          [0.545, -1, 16], [0.575, -1, 16], [0.612, -1, 18], [0.630, -1, 18],
          [0.665, -1, 16], [0.700, -1, 16], [0.780, -1, 16], [0.820, -1, 16],
          [0.700, 1, 16], [0.800, 1, 16], [0.860, 1, 16], [0.895, 1, 16],
          [0.265, 1, 16], [0.350, 1, 16], [0.430, 1, 16],
        ]) floodMast(K(s), side, gap, { h: 30, cool: true, pool: false, arms: 2 });
      }

    };
