/* Apex 26 — BAKU scenery (data only), split out of js/circuits/baku.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["baku"] =
  function (api) {
      const {
        K, out, MAT, ds, backdrop, groundPatch, waterBand, modelGroup, building, tower, wall,
        guardrail, tyreWall, grandstand, grandstandEx, sponsorHoarding, broadcastCompound,
        gantry, marshalPost, billboard,
        palm, anchor, along, onTrack, addBox, addCyl, addCone, addPrism,
        addFrustum, ferrisWheel, vadd, hash, cityFront,
        plane, cypress, terrace, groundAt, terrainYAt,
        bakedModel } = api;

      const SAND        = [0.62, 0.50, 0.34];        // Old-City sandstone
      const SAND_LIT    = [0.85, 0.62, 0.30];        // uplit sandstone
      const SAND_DARK   = [0.42, 0.34, 0.22];        // shadowed sandstone
      const GLASS       = [0.20, 0.28, 0.40];        // cool modern glass
      const WIN_WARM    = [0.95, 0.88, 0.55];        // warm lit windows
      const WIN_COOL    = [0.60, 0.70, 0.95];        // cool lit windows
      const FLAME       = [0.95, 0.35, 0.10];        // Flame Towers fire glow
      const FLAME_PALE  = [0.98, 0.55, 0.18];        // softer flame accent
      const DARK        = [0.08, 0.09, 0.13];        // far silhouette
      const DARK2       = [0.11, 0.12, 0.18];        // nearer hazed silhouette
      const CONCRETE    = [0.30, 0.30, 0.34];
      const ARMCO       = [0.74, 0.76, 0.82];        // steel guardrail
      const SEA         = [0.07, 0.10, 0.20];        // dark Caspian water (lifted: night frames read as a black void at 0.04/0.06/0.12)
      const TARMAC_AD   = [0.85, 0.20, 0.18];        // red ad accent
      const AZ_BLUE     = [0.10, 0.45, 0.78];        // Azerbaijan flag blue
      const LAMP_WARM   = [1.00, 0.96, 0.70];        // sodium lamp glow
      const LAMP_HEAD   = SceneryLamps.lit(LAMP_WARM, api.night);
      const AZ_TEAL     = [0.06, 0.66, 0.62];
      const AZ_ORANGE   = [0.94, 0.42, 0.10];

      // Sandstone facade palette for Old City streets
      const SAND_PAL = [
        [0.62, 0.50, 0.34],
        [0.68, 0.56, 0.38],
        [0.58, 0.47, 0.30],
        [0.72, 0.60, 0.42],
      ];
      // Modern glass palette for the Caspian / main-straight canyon
      const GLASS_PAL = [
        [0.17, 0.19, 0.27],
        [0.20, 0.22, 0.30],
        [0.14, 0.18, 0.28],
        [0.24, 0.22, 0.32],
      ];
      // Neoclassical/civic mid-tone palette for government district
      const CIVIC_PAL = [
        [0.42, 0.40, 0.38],
        [0.48, 0.45, 0.40],
        [0.52, 0.48, 0.43],
        [0.38, 0.37, 0.35],
      ];

      // The pit building is the engine's row of bays (TrackPit, STREET mode);
      // the kit one was a no-op under `pitBuilt` and a dead required spec.
      // The finish footbridge in Baku's maroon (#7913 m1): the kit's
      // pedestrianBridge takes the theme's neutral shell colour, so it is the
      // same span (frac, clearance, thickness, depth) laid directly.
      api.overheadSpan({
        id: "baku-finish-bridge", frac: 0.91, clearance: 7.2, minimumClearance: 4.8,
        thickness: 0.9, depth: 3.2, color: [0.46, 0.10, 0.16], required: true,
      });

      // The +1 (pit side) walls, fences and armco stop at the pit complex's
      // window (.9203-.0261) and resume after it: at 1.8-2.2 m they survive
      // the keep-out's placeable band and stood on the lane (62 slabs
      // measured) — docs/research/STREET-PIT-LANES-PLAN-2026-09.md §4.
      // The concrete wall stops where the castle wall (0.42-0.50, same gap,
      // h 11) stands: inside it, its slab shared the rampart's footing plane
      // on every node (ground-audit flatCoplanar, 115 pairs).
      wall(0.0261, 0.42, 1, 2.0, 1.3, CONCRETE, 0.4);
      wall(0.50, 0.65, 1, 2.0, 1.3, CONCRETE, 0.4);
      wall(0.82, 0.9203, 1, 2.0, 1.3, CONCRETE, 0.4);
      wall(0.0, 0.42, -1, 2.0, 1.3, CONCRETE, 0.4);
      wall(0.50, 0.62, -1, 2.0, 1.3, CONCRETE, 0.4);
      wall(0.97, 1.0, -1, 2.0, 1.3, CONCRETE, 0.4);

      // The debris fence is the engine's now (def.barrier.fence, #7704): one
      // continuous 3.5 m mesh just behind the wrapped wall, both sides, all
      // lap. The four partial runs here stood 1-3 m further out, a second line.
      guardrail(0.63, 0.9203, 1, 3.0, ARMCO);

      for (let i = 0; i < 22; i++) {
        const k = K(i / 22), side = (i % 2) ? 1 : -1;
        const a = anchor(k, side, 5);
        const b = [a.r, a.u, a.t];
        // Slim steel pole
        addCyl(out, a.c, 0.18, 13, [0.22, 0.22, 0.25], 5, b);
        // Horizontal lamp arm (short bracket)
        addBox(out, vadd(vadd(a.c, a.u, 12.5), a.r, side * 1.2), [2.4, 0.25, 0.5], [0.28, 0.28, 0.32], b);
        // Lamp head housing; the bulb hangs from it, so a rejected head takes
        // the bulb with it (one bulb hovered alone 9.8 m up, ground-audit).
        if (addBox(out, vadd(vadd(a.c, a.u, 12.0), a.r, side * 2.0), [1.4, 0.5, 1.4], [0.26, 0.26, 0.30], b) !== false)
          addBox(out, vadd(vadd(a.c, a.u, 11.8), a.r, side * 2.0), [1.2, 0.25, 1.2], LAMP_HEAD, b);
        // Small ground-level light-pool: low flat slab simulating spill, laid on
        // the ground under ITSELF — the pole's anchor sat up to 0.4 m below it.
        const pool = vadd(a.c, a.r, side * 1.0), pg = groundAt(pool[0], pool[2]);
        addBox(out, [pool[0], (pg != null ? Math.max(pg, a.c[1]) : a.c[1]) + 0.05, pool[2]],
          [3.0, 0.08, 5.0], [0.30, 0.28, 0.20], b);
      }

      // Extra waterfront lamp posts along the Caspian straight (denser)
      for (let i = 0; i < 12; i++) {
        const k = K(0.63 + i * 0.028), side = -1;
        const a = anchor(k, side, 6);
        const b = [a.r, a.u, a.t];
        addCyl(out, a.c, 0.16, 10, [0.22, 0.22, 0.25], 5, b);
        addBox(out, vadd(vadd(a.c, a.u, 9.7), a.r, side * 0.8), [1.6, 0.2, 0.4], [0.24, 0.24, 0.28], b);
        addBox(out, vadd(vadd(a.c, a.u, 9.6), a.r, side * 1.6), [1.2, 0.4, 1.2], [0.26, 0.26, 0.30], b);
        addBox(out, vadd(vadd(a.c, a.u, 9.4), a.r, side * 1.6), [1.0, 0.2, 1.0], LAMP_HEAD, b);
      }

      // Marshal posts spaced around the lap
      for (let i = 0; i < 9; i++) marshalPost(K(0.05 + i * 0.105), (i % 2) ? 1 : -1, 3.5);   // gap is to the hut CENTRE, guard onTrack(c, 3): 3.0 lost 7 of 9

      for (let i = 0; i < 8; i++) {
        const kC = K(i / 8 * 0.22);
        backdrop(kC, 1,  140 + hash(i * 5)  * 60,  [28 + hash(i * 7)  * 18, 32 + hash(i * 11) * 44, 22], DARK2);
        // Keep the inner skyline row clear of the façades across the first two turns.
        backdrop(kC, -1, 100 + hash(i * 9)  * 60,  [24 + hash(i * 3)  * 16, 28 + hash(i * 13) * 40, 20], DARK2);
        backdrop(kC, 1,  280 + hash(i * 15) * 120, [32 + hash(i * 17) * 24, 46 + hash(i * 19) * 80, 22], DARK);
        backdrop(kC, -1, 260 + hash(i * 21) * 110, [30 + hash(i * 23) * 22, 42 + hash(i * 25) * 72, 22], DARK);
      }
      // s 0.22–0.58: main straight + old city — glass towers R, open air haze L
      // Height capped at 26 so backdrop() skips the isBld window-band path
      // (body×glass shared the track-facing plane — coplanar 245 m² @ 0.9 mm).
      for (let i = 0; i < 10; i++) {
        const kM = K(0.22 + i / 10 * 0.36);
        backdrop(kM, 1,  160 + i * 0.37 + hash(i * 5 + 22) * 80, [30 + hash(i * 7 + 22) * 22, 18 + hash(i * 11 + 22) * 8, 22], DARK2);
        backdrop(kM, -1, 200 + hash(i * 9 + 22) * 70, [22 + hash(i * 3 + 22) * 12, 18 + hash(i * 13 + 22) * 8, 20], [0.08, 0.09, 0.14]);
        backdrop(kM, 1,  340 + hash(i * 15 + 22) * 160, [34 + hash(i * 17 + 22) * 28, 20 + hash(i * 19 + 22) * 6, 28], DARK);
      }
      // s 0.58–0.97: Caspian seafront — city skyline R, open Caspian L (no backdrops)
      for (let i = 0; i < 12; i++) {
        const kS = K(0.58 + i / 12 * 0.39);
        backdrop(kS, 1,  150 + hash(i * 5 + 58) * 70, [28 + hash(i * 7 + 58) * 20, 38 + hash(i * 11 + 58) * 62, 22], DARK2);
        backdrop(kS, 1,  320 + hash(i * 15 + 58) * 180, [32 + hash(i * 17 + 58) * 26, 48 + hash(i * 19 + 58) * 92, 24], DARK);
      }

      // Continuous civic facade — R side (gap=14 keeps it behind the concrete wall)
      cityFront(0.0261, 0.12, 1, 14, {
        minH: 14, maxH: 28, depth: 18, step: 20,
        palette: CIVIC_PAL, lit: true, windowCol: WIN_WARM, floor: 4,
      });

      // Continuous civic facade — L side of start straight
      cityFront(0.06, 0.12, -1, 14, {   // starts past the Absheron stands (0.99/0.04, side -1)
        minH: 12, maxH: 24, depth: 16, step: 20,
        palette: CIVIC_PAL, lit: true, windowCol: WIN_WARM, floor: 4,
      });

      // GOVERNMENT HOUSE: ornate neoclassical palace set well back from road.
      // Built from coordinated anchor offsets so sub-parts do NOT intersect.
      // Layout: central body + two independent corner towers set back.
      {
        const k = K(0.02);
        // Central palace body via building() — gap=42 keeps it well behind facade row
        building(k, 1, 42, 52, 22, 30, { kind: "dome", wall: SAND, window: WIN_WARM, floor: 4.5, lit: true });
        // Decorative base plinth (uplit, slightly wider than body, very low)
        const aBase = anchor(k, 1, 68);
        addBox(out, vadd(aBase.c, aBase.u, 1.1), [58, 3.0, 32], SAND_LIT, [aBase.r, aBase.u, aBase.t]);   // sunk 0.4 m (top 2.6 m): its faces shared the palace body's planes (ground-audit flatCoplanar)

        for (const tOff of [-20, 20]) {
          const aTow = anchor(k, 1, 75);
          const tc = vadd(aTow.c, aTow.t, tOff);
          const b  = [aTow.r, aTow.u, aTow.t];
          addBox(out, vadd(tc, aTow.u, 4.9), [14, 10.2, 14], SAND,   b);   // foot under the plinth's underside
          addCyl(out, vadd(tc, aTow.u, 10), 6.0, 20, SAND,     8, b);
          addFrustum(out, vadd(tc, aTow.u, 30), 6.5, 5.0, 3, SAND_LIT, 8, b);
          addFrustum(out, vadd(tc, aTow.u, 33), 5.0, 1.5, 6, SAND_LIT, 8, b);
          addCone(out, vadd(tc, aTow.u, 39), 1.5, 8, SAND_LIT, 8, b);
          addFrustum(out, vadd(tc, aTow.u, 29), 7.0, 6.5, 1.2, WIN_WARM, 8, b);
        }

        // Government House on Azadliq Square. The arcaded front returns
        // into the existing palace, leaving the first row of civic blocks.
        const g = anchor(k, 1, 40), axes = [g.r, g.u, g.t];
        const point = (x, y, z) => vadd(vadd(vadd(g.c, g.r, x), g.u, y), g.t, z);
        modelGroup("baku-government-arcade", {
          center: point(-0.2, 13.8, 0), size: [10, 29, 32], basis: axes,
        }, (stage) => {
          const ashlar = [0.82, 0.69, 0.50], pale = [0.92, 0.81, 0.62];
          const box = (x, y, z, w, h, d, c) => addBox(stage, point(x, y, z), [w, h, d], c, axes);
          // The existing palace plinth carries the rear wall at 2.6 m.
          box(0.435, 12.355, 0, 3.37, 19.69, 29.6, SAND);
          for (const side of [-1, 1]) box(-1.36, 1.18, side * 9.78, 1.52, 3.04, 10.84, SAND_DARK);
          // Reveal the blue-green glass behind the loggia at grazing angles.
          for (const y of [5.4, 10.6, 15.8, 20.0]) {
            box(-1.35, y, 0, 0.42, y === 20 ? 2.4 : 3.74, 28.5,
              y === 10.6 ? [0.36, 0.32, 0.25] : [0.15, 0.24, 0.28]);
            box(-1.61, y - (y === 20 ? 1.34 : 2.04), 0, 1.26, 0.39, 29.6, ashlar);
          }
          for (let i = -4; i <= 4; i++) {
            const z = 3.56 * i;
            box(-1.66, 12.34, z, 1.05, 19.7, 0.5, ashlar);
            for (const y of [7.03, 12.23, 17.43]) {
              addPrism(stage, point(-2.08, y, z), [1.32, 0.34, 0.55], pale, [g.t, g.r.map(v => -v), g.u]);
            }
          }
          box(-1.5, 22.17, 0, 2.24, 0.65, 30.75, pale);
          // Two terminal pavilions rise above the projecting cornice.
          for (const side of [-1, 1]) {
            const z = side * 12.5;
            box(0, 23.5, z, 5.17, 2.68, 4.22, ashlar);
            box(-2.66, 23.62, z, 0.22, 1.55, 2.67, GLASS);
            box(0, 24.97, z, 5.62, 0.38, 4.71, pale);
            addPrism(stage, point(0, 25.12, z), [4.58, 1.65, 5.24], [0.29, 0.39, 0.39], [g.t, g.u, g.r]);
            addCyl(stage, point(0, 26.65, z), 0.19, 1.22, SAND_LIT, 5, axes);
          }
          box(-2.48, 4.44, 0, 1.5, 9.56, 8.72, ashlar);
          box(-3.27, 3.23, 0, 0.25, 5.75, 5.25, [0.11, 0.16, 0.18]);
          for (const sign of [-1, 1]) {
            box(-3.33, 3.0, 3.02 * sign, 1.44, 6.52, 0.87, pale);
            box(-3.40, 3.15, 1.31 * sign, 0.13, 5.23, 2.24, [0.29, 0.18, 0.12]);
          }
          for (let i = 0; i < 9; i++) {
            const r = (i + 0.5) * Math.PI / 9, c = Math.cos(r), q = Math.sin(r);
            const axis = g.t.map((v, k) => v * c + g.u[k] * q);
            const tangent = g.u.map((v, k) => v * c - g.t[k] * q);
            addBox(stage, point(-3.43, 6.03 + 2.65 * q, 2.65 * c),
              [0.94, i === 4 ? 1.17 : 0.78, 0.96], i % 2 ? ashlar : pale, [g.r, axis, tangent]);
          }
          box(-2.87, 9.47, 0, 2.48, 0.55, 9.46, pale);
          addPrism(stage, point(-2.94, 9.74, 0), [9.25, 2.19, 1.98], ashlar, [g.t, g.u, g.r]);
          for (let i = 0; i < 3; i++) {
            box(-4.52 + i * 0.38, 0.12 + i * 0.22, 0, 0.84, 0.25, 5.8, i === 1 ? SAND : pale);
          }
        });

      }

      // (The five pit halls and the 1 m pit wall at .94-.02 are the engine's
      // bays and pit wall now: the halls were superseded, the wall survived at
      // 0.8-1.2 m and stood on the lane — 57 slabs measured.)
      // Absheron — main grandstand opposite the street pit (side +1). Named
      // after the Absheron Peninsula; covers the start/finish and pit action
      // (grandprixgrandtours.com/baku-circuit-guide; grandprixguides.com).
      if (grandstandEx) {
        grandstandEx(0.99, -1, 12, 88, null, null, {
          livery: "steel", tiers: 3, roof: "truss",
          pylons: true, endWalls: true, suites: true,
        });
        grandstandEx(0.04, -1, 12, 68, null, null, {
          livery: "steel", tiers: 2, roof: "truss",
          pylons: true, endWalls: true,
        });
      } else {
        grandstand(0.985, -1, 4, 70, [0.42, 0.36, 0.40], [0.50, 0.30, 0.34]);
        grandstand(0.05, -1, 4, 60, [0.42, 0.36, 0.40], [0.46, 0.30, 0.36]);
      }
      gantry(0.0, 7.5, [0.14, 0.14, 0.18]);
      gantry(0.96, 7.0, [0.14, 0.14, 0.18]);
      billboard(K(0.01), 1, 30, 14, 5, FLAME);   // K(): billboard takes a NODE, not a fraction; gap 30 clears the complex's tail

      if (broadcastCompound) {
        broadcastCompound(K(0.975), 1, 55, { vans: 4, dishes: 2, mastH: 10 });
      }

      {
        const flagOffs = [-12, 0, 12];
        const flagCols = [AZ_BLUE, [0.80, 0.16, 0.16], [0.14, 0.55, 0.28]];
        for (let fi = 0; fi < 3; fi++) {
          const aF = anchor(K(0.045), -1, 28);
          const b  = [aF.r, aF.u, aF.t];
          const fc = vadd(aF.c, aF.t, flagOffs[fi]);
          // Pole
          addCyl(out, fc, 0.18, 20, [0.72, 0.72, 0.76], 6, b);
          // Flag panel (3 colour stripes)
          addBox(out, vadd(fc, aF.u, 17), [0.15, 4, 7], flagCols[fi], b);
        }
      }

      // Civic plaza obelisk (L side, further back — gap well behind facade row)
      {
        const a = anchor(K(0.045), -1, 44);
        addFrustum(out, vadd(a.c, a.u, 0), 1.4, 0.3, 16, SAND_LIT, 4, [a.r, a.u, a.t]);
        addBox(out, vadd(a.c, a.u, 14), [1.0, 1.0, 1.0], WIN_WARM, [a.r, a.u, a.t]);
      }

      cityFront(0.12, 0.22, 1, 14, {
        minH: 18, maxH: 40, depth: 18, step: 18,
        palette: GLASS_PAL, lit: true, windowCol: WIN_COOL, floor: 4,
      });
      cityFront(0.12, 0.22, -1, 14, {
        minH: 14, maxH: 30, depth: 16, step: 18,
        palette: CIVIC_PAL, lit: true, windowCol: WIN_WARM, floor: 3.5,
      });

      {
        const k  = K(0.22);
        const aF = anchor(k, 1, 180);
        const b  = [aF.r, aF.u, aF.t];
        const heights   = [210, 240, 210];   // scaled to scene metres
        const towerOffs = [-50, 0, 50];      // along track-right axis (a.r)
        // Fire LED palette — orange / red / amber cycling full height
        const FIRE_BANDS = [
          FLAME, FLAME_PALE, [0.98, 0.42, 0.08], [0.88, 0.18, 0.06],
          [1.00, 0.62, 0.20], [0.95, 0.30, 0.08], [0.90, 0.50, 0.12],
        ];

        modelGroup("baku-flame-towers", {
          center: vadd(aF.c, aF.u, 133.5),
          size: [140, 267, 50],
          basis: b,
        }, (stage) => {
          for (let t = 0; t < 3; t++) {
            const H  = heights[t];
            const tc = vadd(aF.c, aF.r, towerOffs[t]);

            // Each flame has a leaning shoulder and swept tip. A single
            // continuous skin replaces the nested shaft and detached crowns.
            // Shared horizontal seams keep both faces of each band flush.
            const lean = t === 1 ? -1 : 1;
            const edge = q => {
              const radius = 16 + 4.5 * Math.sin(q * Math.PI) - 13 * q * q;
              const swing = lean * (17 * q * q * q - 5 * Math.sin(q * Math.PI));
              const foot = vadd(vadd(tc, aF.t, swing), aF.u, q * H);
              return { radius, swing, foot };
            };
            const course = (lo, hi, color) => {
              const bot = edge(lo), top = edge(hi);
              const h = H * (hi - lo);
              const axis = vadd(aF.u, aF.t, (top.swing - bot.swing) / h);
              addFrustum(stage, bot.foot, bot.radius, top.radius, h, color, 8, [aF.r, axis, aF.t]);
            };
            for (let band = 0; band < 16; band++) {
              const base = band / 16, next = (band + 1) / 16;
              const split = base + (band % 2 ? 0.71 : 0.79) / 16;
              const fire = FIRE_BANDS[band % FIRE_BANDS.length];
              course(base, split, fire);
              course(split, next, band % 2 ? GLASS : [0.29, 0.42, 0.52]);
              if (band % 2 === 0) {
                const f = edge((base + split) * 0.5);
                const hot = vadd(f.foot, aF.r, -f.radius);
                addBox(stage, hot, [0.7, (H / 16) * 0.62, 4.2],
                  band % 4 ? FLAME_PALE : [1.0, 0.72, 0.28], b);
              }
            }
            const cap = edge(1);
            addCone(stage, cap.foot, cap.radius, 27, FLAME_PALE, 8,
              [aF.r, vadd(aF.u, aF.t, lean * 0.25), aF.t]);
          }

          // Uplit ground wash at the Flame Towers base (warm fire spill)
          addBox(stage, vadd(aF.c, aF.u, 0.1), [160, 0.6, 60], [0.22, 0.08, 0.02], b);
          // Stepped dark hillside podium anchors the skyline above the city.
          addBox(stage, vadd(aF.c, aF.u, 1.0), [130, 2.0, 44], SAND_DARK, b);
          addBox(stage, vadd(aF.c, aF.u, 3.0), [110, 2.0, 38], [0.30, 0.25, 0.20], b);
          addBox(stage, vadd(aF.c, aF.u, 5.0), [88, 2.0, 32], [0.22, 0.20, 0.19], b);
          for (let t = 0; t < 3; t++) {
            const tc = vadd(aF.c, aF.r, (t - 1) * 50);
            addBox(stage, vadd(tc, aF.u, 0.2), [28, 0.5, 30], [0.30, 0.12, 0.03], b);
          }
        }, { required: true });
      }

      // R side: tall glass high-rises (the financial district facing the corniche)
      cityFront(0.22, 0.36, 1, 14, {
        minH: 30, maxH: 80, depth: 20, step: 22,
        palette: GLASS_PAL, lit: true, windowCol: WIN_COOL, floor: 4,
      });

      // L side: Baku Boulevard / Caspian corniche hotels and civic buildings
      cityFront(0.22, 0.36, -1, 14, {
        minH: 18, maxH: 48, depth: 18, step: 20,
        palette: CIVIC_PAL, lit: true, windowCol: WIN_WARM, floor: 4,
      });
      for (let i = 0; i < 6; i++) {
        const a = anchor(K(0.245 + i * 0.017), -1, 16.5);
        const b = [a.r, a.u, a.t];
        for (let floor = 0; floor < 3; floor++) {
          const deck = vadd(a.c, a.u, 5.0 + floor * 4.0);
          addBox(out, deck, [3.2, 0.28, 7.6], [0.66, 0.62, 0.54], b);
          const rail = vadd(vadd(deck, a.r, 1.48), a.u, 0.55);
          addBox(out, rail, [0.16, 1.0, 7.7], [0.78, 0.73, 0.64], b);
        }
      }
      const PLANE_LEAF = [0.24, 0.40, 0.20], CYPRESS_LEAF = [0.09, 0.20, 0.13];
      for (let i = 0; i < 14; i++) {
        const s = 0.23 + i * 0.009;
        const dist = 9 + (i % 2);
        if (i % 4 === 1) {
          cypress(K(s), -1, dist, 9.5 + hash(i * 5) * 3, CYPRESS_LEAF, { slim: 0.85 });
        } else if (i % 7 === 3) {
          palm(K(s), -1, dist, 8 + hash(i * 7) * 3, [0.18, 0.44, 0.24]);
        } else {
          plane(K(s), -1, dist, 9 + hash(i * 7) * 2.5, PLANE_LEAF,
                { stages: 2, spread: 0.62 });
        }
      }

      // Split around T7 (apex 0.4005, r 18 m): on the inside of that bend the 6-node slabs at gap 20 interpenetrate (1.2 m clip), so the rampart pauses there.
      wall(0.36, 0.389, 1, 20, 9, SAND, 1.2);
      wall(0.4129, 0.537, 1, 20, 9, SAND, 1.2);   // 0.4129 = node 609: keeps the 6-node slab grid of the original run
      wall(0.553, 0.56, 1, 20, 9, SAND, 1.2);

      // Crenellations — placed at y = wall height (9m top), so they sit
      // ON TOP of the wall, never through it. Each segment has its own anchor.
      // The wall this rests on only covers [0.36, 0.537) — clamp merlon nodes
      // to that same span so a wide tangential spread near either end can't
      // overshoot into the grandstand gap / off the wall's start with nothing
      // underneath (float-audit found exactly that at both ends). Also skip
      // the 0.42-0.50 castle squeeze: the narrowed hwZone there can suppress
      // the outer rampart wall segment (wall() drops a node whose anchor
      // reads onTrack when hw shrinks), leaving an unsupported gap under the
      // merlon even though its own position is otherwise fine.
      const wallLoK = K(0.36), wallHiK = K(0.537);
      const squeezeLoK = K(0.42), squeezeHiK = K(0.50);
      for (let p = 0; p < 10; p++) {
        if (p === 9) continue;  // s=0.54 — inside the grandstand gap, no wall there to sit on
        const k = K(0.36 + p * 0.020);
        for (let j = 0; j < 14; j++) {
          if (j % 2 === 0) {
            const kj = k + Math.round(((j - 6.5) * 3.8) / ds);
            if (kj < wallLoK || kj > wallHiK) continue;
            if (kj > K(0.389) - 8 && kj < K(0.412) + 8) continue;   // T7 pause in the wall above
            if (kj >= squeezeLoK && kj <= squeezeHiK) continue;
            const aj = anchor(kj, 1, 20);
            addBox(out, vadd(aj.c, aj.u, 9.9), [2.4, 1.8, 2.2], SAND, [aj.r, aj.u, aj.t]);
          }
        }
      }

      for (let i = 0; i < 22; i++) {
        const s = 0.362 + i * 0.0082;
        if (s > 0.535 && s < 0.556) continue;   // the terracing gap carved above
        if (s > 0.386 && s < 0.415) continue;   // T7 pause in the rampart: nothing to hang on
        const a = anchor(K(s), 1, 19.55), b = [a.r, a.u, a.t];
        const col = (i % 2) ? AZ_TEAL : AZ_ORANGE;
        addBox(out, vadd(a.c, a.u, 5.4), [0.14, 6.4, 1.9], col, b);
        addBox(out, vadd(a.c, a.u, 8.2), [0.18, 0.7, 2.1], [0.86, 0.72, 0.26], b);
      }

      for (const s of [0.365, 0.385, 0.405, 0.555]) {
        const a = anchor(K(s), 1, 17.6);   // 3.4 m plinth must clear the wall face at gap 19.4 (was 19.4: 1.2 m inside it)
        const b = [a.r, a.u, a.t];
        addBox(out, vadd(a.c, a.u, 4.4), [2.6, 9.2, 3.2], SAND_DARK, b);   // foot 0.2 under the plinth's
        addBox(out, vadd(a.c, a.u, 0.18), [3.4, 0.34, 3.8], SAND_LIT, b);
        addBox(out, vadd(vadd(a.c, a.u, 2.4), a.r, -0.75), [0.28, 3.2, 1.2],
          WIN_WARM, b);
      }

      // Old-City sandstone façades — R side BEFORE the castle squeeze only.
      // Was cityFront(0.36, 0.537) overlapping cityFront(0.42, 0.50) at gaps
      // 24/20: 46 buried (worst 7.35 m) + 260 m² flatCoplanar with section masses
      // on the 14 m castle rise. Squeeze zone is the wall landmark + palace.
      cityFront(0.36, 0.380, 1, 32, {
        minH: 6, maxH: 14, depth: 12, step: 16,
        palette: SAND_PAL, lit: true, windowCol: WIN_WARM, floor: 3,
      });
      // The rampart and terrace occupy the descending slope beyond the palace.

      for (let i = 0; i < 4; i++) {
        const dist = 38 + hash(i * 13) * 12;  // well behind the 10m wall gap
        const a    = anchor(K(0.365 + i * 0.028), 1, dist);
        const b    = [a.r, a.u, a.t];
        const shH  = 16 + hash(i * 7) * 6;    // shaft height
        addCyl(out, a.c, 1.6, shH, SAND, 8, b);              // minaret shaft
        addFrustum(out, vadd(a.c, a.u, shH),   2.2, 1.4, 3, SAND_LIT, 8, b);  // balcony ring
        addCone(out,   vadd(a.c, a.u, shH + 3), 1.4, 5,   SAND_LIT, 8, b);   // cone cap
        addBox(out, vadd(a.c, a.u, shH + 7.5), [0.8, 0.8, 0.8], WIN_WARM, b);
      }

      // Small dome silhouettes rising over the old town — addFrustum hemisphere
      for (let i = 0; i < 4; i++) {
        const dist = 48 + hash(i * 9) * 18;
        const a    = anchor(K(0.37 + i * 0.028), 1, dist);
        const b    = [a.r, a.u, a.t];
        const dH   = 6 + hash(i * 3) * 4;
        addFrustum(out, a.c, 5.0, 0.5, dH, SAND, 8, b);
        addCyl(out, vadd(a.c, a.u, dH), 0.4, 2.5, SAND_LIT, 6, b);
      }

      // L-side Old City façades stop well before the squeeze climb (was 4
      // buried at 7.2 m + 32 at 13.9 m when cityFront ran through the rise).
      cityFront(0.36, 0.390, -1, 26, {
        minH: 6, maxH: 12, depth: 10, step: 14,
        palette: SAND_PAL, lit: true, windowCol: WIN_WARM, floor: 2.5,
      });

      // Castle squeeze (0.42–0.50): wall() drops every node in the narrowed
      // hwZone (onTrack at gap 2.0) — one solid curtain per side, built per node
      // at the REAL walk spacing (step*ds) so it follows the road, + crenellated
      // piers. Curtain top sits 0.5 m under the pier tops (no coplanar faces).
      {
        const sqGap = 2.0, sqTh = 1.4, sqH = 11, sqTop = sqH + 0.4;
        // One node per box (step 4 ≈ ds): a 4 m tangent box barely leaves the
        // road's curve, where the 8 m one was culled on the tight inner bends.
        along(0.42, 0.50, 4, (k, spacing) => {
          for (const side of [-1, 1]) {
            const a = anchor(k, side, sqGap);
            addBox(out, vadd(a.c, a.u, 5.1), [sqTh, sqTop - 0.2, spacing * 0.98], SAND, [a.r, a.u, a.t]);
          }
        });
        along(0.42, 0.50, 7.2, (k) => {
          for (const side of [-1, 1]) {
            const a = anchor(k, side, sqGap);
            const b = [a.r, a.u, a.t];
            addBox(out, vadd(a.c, a.u, 5.5), [1.0, 11.4, 1.0], SAND, b);
            addBox(out, vadd(a.c, a.u, 11.7), [1.8, 1.4, 2.2], SAND, b);
          }
        });
      }
      // Gateway towers flank the narrowest point without entering the road mesh.
      {
        const aL = anchor(K(0.46), -1, 2.0);
        const aR = anchor(K(0.46),  1, 2.0);
        // Corner tower cylinder above wall height (y=11 upward)
        addCyl(out, vadd(aL.c, aL.u, 11), 1.4, 8, SAND, 8, [aL.r, aL.u, aL.t]);
        addCyl(out, vadd(aR.c, aR.u, 11), 1.4, 8, SAND, 8, [aR.r, aR.u, aR.t]);
        addCone(out, vadd(aL.c, aL.u, 19), 1.4, 4, SAND_LIT, 8, [aL.r, aL.u, aL.t]);
        addCone(out, vadd(aR.c, aR.u, 19), 1.4, 4, SAND_LIT, 8, [aR.r, aR.u, aR.t]);
        addBox(out, vadd(aL.c, aL.u, 22.5), [1.0, 0.8, 1.0], WIN_WARM, [aL.r, aL.u, aL.t]);
        addBox(out, vadd(aR.c, aR.u, 22.5), [1.0, 0.8, 1.0], WIN_WARM, [aR.r, aR.u, aR.t]);
      }

      // İÇERİŞƏHƏR bastion — UNESCO Walled City of Baku (whc.unesco.org/en/list/958).
      // Behind the squeeze walls (hwZones hw:3.8 untouched); crenellated curtain.
      {
        const k = K(0.46);
        const a = anchor(k, 1, 9.5);
        const c0 = [a.c[0], groundAt(a.c[0], a.c[2], { fallback: a.c[1] }) - 0.25, a.c[2]];
        const b = [a.r, a.u, a.t];
        if (!onTrack(c0[0], c0[2], 4)) {
          modelGroup("baku-icheri-sheher-wall", {
            center: vadd(c0, a.u, 9), size: [12, 22, 44], basis: b,
          }, (stage) => {
            addBox(stage, vadd(c0, a.u, 5.5), [3.6, 11.5, 38], SAND, b);
            // Parapet proud of the curtain face (avoids flatCoplanar with the mass)
            addBox(stage, vadd(vadd(c0, a.r, -0.4), a.u, 11.5), [1.2, 1.0, 40], SAND_LIT, b);
            for (let j = 0; j < 9; j++) {
              if (j % 2 === 0) continue;
              addBox(stage, vadd(vadd(vadd(c0, a.t, (j - 4) * 4.0), a.r, -0.4), a.u, 13.0),
                [1.2, 2.0, 2.2], SAND, b);
            }
            for (const off of [-16, 16]) {
              const tc = vadd(c0, a.t, off);
              addCyl(stage, vadd(tc, a.u, 0), 2.8, 13.5, SAND_DARK, 8, b);
              addCone(stage, vadd(tc, a.u, 13.5), 2.8, 4.2, SAND_LIT, 8, b);
              addBox(stage, vadd(tc, a.u, 17.2), [0.9, 0.7, 0.9], WIN_WARM, b);
            }
            // Recessed timber gate under a semicircular cut-stone archivolt.
            const at = (x, y, z) => vadd(vadd(vadd(c0, a.r, x), a.u, y), a.t, z);
            const block = (x, y, z, w, h, d, col) =>
              addBox(stage, at(x, y, z), [w, h, d], col, b);
            const lime = [0.77, 0.66, 0.47], oak = [0.24, 0.15, 0.09];
            block(-1.96, 2.88, 0, 0.53, 6.35, 6.12, SAND_DARK);
            addPrism(stage, at(-1.95, 6.0, 0), [6.12, 2.68, 0.52], SAND_DARK, [a.t, a.u, a.r]);
            for (const side of [-1, 1]) {
              block(-2.29, 2.8, 1.39 * side, 0.24, 5.99, 2.69, oak);
              block(-2.36, 2.88, 3.16 * side, 1.17, 6.2, 0.83, lime);
              block(-2.41, 5.94, 3.16 * side, 1.43, 0.4, 1.26, SAND_LIT);
              for (const y of [1.32, 3.37, 5.26])
                block(-2.43, y, 1.37 * side, 0.12, 0.19, 2.51, [0.11, 0.12, 0.13]);
              for (const z of [5.35, 9.04, 12.57]) {
                block(-1.84, 8.4, z * side, 0.23, 1.96, 0.4, DARK);
                block(-1.99, 7.42, z * side, 0.56, 0.26, 0.87, lime);
              }
            }
            for (let i = 0; i < 11; i++) {
              const phi = Math.PI * (i + 0.5) / 11, cs = Math.cos(phi), sn = Math.sin(phi);
              const along = a.t.map((v, k) => cs * v + sn * a.u[k]);
              const left = a.u.map((v, k) => cs * v - sn * a.t[k]);
              addBox(stage, at(-2.28, 5.92 + 3.15 * sn, 3.15 * cs),
                [1.25, i === 5 ? 1.28 : 0.86, 0.93], i % 2 ? SAND_PAL[3] : lime, [a.r, along, left]);
            }
            block(-1.96, 10.43, 0, 0.9, 0.42, 37.7, lime);
            for (const off of [-10, 0, 10])
              addBox(stage, vadd(vadd(vadd(c0, a.t, off), a.r, -1.9), a.u, 7.2),
                [0.35, 0.5, 0.35], LAMP_WARM, b);
          }, { required: true });
        }
      }

      // No cityFront inside the squeeze — the climb buried façades up to 13.9 m
      // (cityFront 0.42–0.50 both sides). Palace + wall landmarks take that slot.

      {
        const k = K(0.52);
        // The 24m-wide footprint needs a centre offset, not an edge clearance.
        const a = anchor(k, -1, 16);
        const b = [a.r, a.u, a.t];

        modelGroup("baku-maiden-tower", {
          center: vadd(a.c, a.u, 25.5),
          size: [24, 51, 24],
          basis: b,
        }, (stage) => {
          // Square stone base platform (buried 0.5m into ground for solid footing)
          addBox(stage, vadd(a.c, a.u, 1.5), [22, 3, 22], SAND_DARK, b);

          // The Maiden Tower has an oblong buttress, a cylindrical drum and
          // narrow openings (UNESCO nomination 958). Offset the drum along
          // the street so the rounded nose fits inside the original footprint.
          const drum = vadd(a.c, a.t, -2.3);
          // Build continuous courses rather than overlaying the drum. Each
          // course flares to a pale lip, then steps back into a shadow joint.
          const course = (y, lo, hi, h, col) =>
            addFrustum(stage, vadd(drum, a.u, y), lo, hi, h, col, 12, b);
          // Seat the ochre collar in the foot itself, clear of the upper flare.
          course(3, 8.7, 8.55, 0.8, SAND_LIT);
          course(3.8, 8.55, 8.25, 1.2, SAND_DARK);
          course(5, 8.25, 8.25, 6, SAND);
          for (let row = 0; row < 5; row++) {
            const y = 11 + row * 4.2;
            course(y, 8.25, 8.44, 0.28, SAND_DARK);
            course(y + 0.28, 8.44, 8.25, 0.38, SAND_PAL[3]);
            course(y + 0.66, 8.25, 8.25, 3.54, row % 2 ? SAND_PAL[1] : SAND);
          }
          course(32, 8.25, 8.57, 0.6, SAND_DARK);
          course(32.6, 8.57, 8.05, 0.42, SAND_PAL[3]);
          addCyl(stage, vadd(drum, a.u, 33.02), 8.05, 1.48, SAND_PAL[1], 12, b);

          const nose = vadd(a.c, a.t, 8.75);
          addBox(stage, vadd(vadd(a.c, a.t, 6.2), a.u, 18), [4, 30.2, 5.1], SAND, b);
          addFrustum(stage, vadd(nose, a.u, 2.9), 2.25, 2.04, 8, SAND_PAL[2], 8, b);
          addCyl(stage, vadd(nose, a.u, 10.9), 2.04, 22, SAND_PAL[1], 8, b);
          addBox(stage, vadd(vadd(a.c, a.t, 6.45), a.u, 33.26), [4.38, 0.62, 4.6], SAND_PAL[3], b);
          addCyl(stage, vadd(nose, a.u, 32.85), 2.18, 0.95, SAND_PAL[3], 8, b);

          // Use the dodecagon's facet normals, not its vertices. The dark
          // recess sits just proud of the 7.97 m apothem, behind its jambs.
          for (const side of [-3, -1, 1]) {
            const angle = side * Math.PI / 12;
            const c = Math.cos(angle), s = Math.sin(angle);
            const normal = a.r.map((v, i) => c * v + s * a.t[i]);
            const tangent = a.t.map((v, i) => c * v - s * a.r[i]);
            const face = [normal, a.u, tangent];
            const at = (r, y, t = 0) => vadd(vadd(vadd(drum, normal, r), a.u, y), tangent, t);
            for (let row = 0; row < 5; row++) {
              if (side !== -1 && row % 2) continue;
              const y = 13.18 + row * 4.2;
              addBox(stage, at(7.97, y), [0.22, 2.25, 0.76], DARK, face);
              for (const t of [-0.5, 0.5])
                addBox(stage, at(8.07, y, t), [0.42, 2.54, 0.3], SAND_PAL[3], face);
            }
            if (side !== -1) continue;
            // One arched entrance. Rotate the voussoirs around the spring
            // line and bring the keystone forward to catch the grazing light.
            addBox(stage, at(7.99, 6.4), [0.34, 2.8, 2.2], DARK2, face);
            addCyl(stage, at(7.92, 7.8), 1.1, 0.31, DARK2, 12, [tangent, normal, a.u]);
            for (const t of [-1.35, 1.35])
              addBox(stage, at(8.18, 6.4, t), [0.65, 2.8, 0.56], SAND_PAL[3], face);
            for (let i = -3; i <= 3; i++) {
              const theta = i * Math.PI / 7;
              const x = Math.sin(theta), y = Math.cos(theta);
              const radial = a.u.map((v, j) => v * y + tangent[j] * x);
              const across = tangent.map((v, j) => v * y - a.u[j] * x);
              addBox(stage, at(8.2, 7.8 + 1.35 * y, 1.35 * x),
                [i ? 0.69 : 0.9, i ? 0.61 : 0.84, 0.58], i % 2 ? SAND_PAL[1] : SAND_PAL[3],
                [normal, radial, across]);
            }
          }
        }, { required: true });

        groundPatch(k, -1, 1, [30, 0.5, 30], [0.20, 0.16, 0.08],
          { id: "baku-maiden-forecourt", samples: 6 });
      }

      {
        // Palace of the Shirvanshahs — 15th-c. UNESCO complex (958).
        // https://en.wikipedia.org/wiki/Palace_of_the_Shirvanshahs
        // Mausoleum dome 1435–36; night colour UNCERTAIN → warm limestone + sconces.
        const PAL = [0.72, 0.66, 0.54], PD = [0.58, 0.52, 0.40], PL = [0.86, 0.76, 0.58];
        const k = K(0.50);
        const a = anchor(k, 1, 32);
        // Highest terrain under the footprint — single-point seat buried the plinth 7.6 m.
        let baseY = a.c[1];
        for (const [to, ro] of [[0, 0], [22, 0], [-22, 0], [0, 10], [0, -8], [0, -11], [18, 8], [-18, 8], [18, -6], [-18, -6], [30, 4], [-30, 4]]) {
          const q = vadd(vadd(a.c, a.t, to), a.r, ro);
          // Raw on purpose (#7874): a max-probe; a missed sample is skipped (8 misses).
          const g = terrainYAt(q[0], q[2]);
          if (g != null && g > baseY) baseY = g;
        }
        const c0 = [a.c[0], baseY + 0.4, a.c[2]];
        const b = [a.r, a.u, a.t];
        if (!onTrack(c0[0], c0[2], 12)) {
          modelGroup("baku-shirvanshah-palace", {
            center: vadd(c0, a.u, 11), size: [28, 26, 70], basis: b,
          }, (stage) => {
            addBox(stage, vadd(c0, a.u, 7), [18, 14, 40], PAL, b);
            // Slim plinth — a fat one buried into the castle slope
            addBox(stage, vadd(c0, a.u, 0.8), [16, 0.9, 36], PD, b);
            // Portal proud of the hall face (avoids flatCoplanar with the niche)
            addBox(stage, vadd(vadd(c0, a.r, -9.9), a.u, 5.7), [2.4, 11, 9], PL, b);
            addBox(stage, vadd(vadd(c0, a.r, -11.0), a.u, 4), [0.8, 7, 4.5], PD, b);
            const mau = vadd(vadd(c0, a.t, 28), a.r, 2);
            addBox(stage, vadd(mau, a.u, 5), [11, 10, 11], PAL, b);
            addFrustum(stage, vadd(mau, a.u, 10), 6.14, 5.98, 0.72, PD, 8, b);
            addFrustum(stage, vadd(mau, a.u, 10.72), 5.98, 1.8, 4.78, PL, 8, b);
            addCone(stage, vadd(mau, a.u, 15.5), 2.0, 3.5, PL, 8, b);
            const min = vadd(vadd(c0, a.t, -26), a.r, 2);
            // Corbelled minaret balcony.
            addFrustum(stage, min, 1.2, 1.2, 12.6, PD, 8, b);
            addFrustum(stage, vadd(min, a.u, 12.6), 1.2, 1.89, 1.12, PAL, 8, b);
            addCyl(stage, vadd(min, a.u, 13.72), 1.89, 0.48, PL, 8, b);
            addCyl(stage, vadd(min, a.u, 14.2), 1.2, 1.8, PD, 8, b);
            addCone(stage, vadd(min, a.u, 16), 1.2, 3.0, PL, 8, b);
            addBox(stage, vadd(vadd(vadd(c0, a.t, -12), a.r, 8), a.u, 6), [12, 10, 14], PAL, b);
            // A projecting portal, with the arcade rhythm picked up on
            // both wings. A pointed head is a prism with its ridge along r.
            const at = (r, y, t = 0) => vadd(vadd(vadd(c0, a.r, r), a.u, y), a.t, t);
            const ridge = [a.t, a.u, a.r];
            const recess = [0.22, 0.17, 0.12];
            addPrism(stage, at(-11.2, 7.46), [4.5, 2.32, 0.46], PD, ridge);
            addBox(stage, at(-11.48, 3.5), [0.38, 5.8, 3], recess, b);
            addPrism(stage, at(-11.49, 6.38), [3, 1.86, 0.42], recess, ridge);
            // Pointed archivolts echo the entrance on each upper window.
            // A folded stone section closes against the existing wall.
            const outward = a.r.map(r => -r);
            const arch = (r, y, t, half, rise, width, depth) => {
              const len = Math.hypot(half, rise);
              for (const sign of [-1, 1]) {
                const along = a.u.map((u, k) => (u * rise + a.t[k] * half * sign) / len);
                const across = a.t.map((v, k) => (v * rise - a.u[k] * half * sign) / len);
                addPrism(stage, at(r, y + rise / 2, t - sign * half / 2),
                  [width, depth, len + 0.08], PL, [across, outward, along]);
              }
            };
            arch(-11.05, 7.52, 0, 2.58, 2.76, 0.53, 0.64);
            for (const side of [-1, 1]) {
              addCyl(stage, at(-11.37, 0.48, side * 2.52), 0.38, 7.2, PAL, 8, b);
              addBox(stage, at(-11.36, 7.65, side * 2.52), [1, 0.54, 1.12], PD, b);
              addBox(stage, at(-11.1, 5.63, side * 3.96), [0.62, 10.06, 0.52], PD, b);
              for (let bay = 0; bay < 4; bay++) {
                const t = side * (6.55 + 3.75 * bay);
                for (const y of [1.85, 8.2]) {
                  addBox(stage, at(-9.04, y + 1.26, t), [0.32, 2.52, 1.92], recess, b);
                  addPrism(stage, at(-9.06, y + 2.5, t), [1.92, 1.18, 0.36], recess, ridge);
                  addBox(stage, at(-9.19, y - 0.12, t), [0.62, 0.3, 2.36], PL, b);
                }
                addPrism(stage, at(-8.97, 7.13, t + 1.7 * side), [0.58, 0.45, 12.6], PL, [a.t, outward, a.u]);
              }
              addBox(stage, at(-9.25, 6.94, side * 12.18), [0.87, 0.36, 15.36], PD, b);
            }
            addBox(stage, at(-11.05, 11.06), [1.48, 0.66, 9.62], PAL, b);
            addBox(stage, at(-9.2, 13.54), [1.04, 0.64, 40.54], PL, b);
            // Timber leaves below the pointed transom. Strapwork and the
            // central joint sit on the door, clear of the stone surround.
            const timber = [0.38, 0.24, 0.14];
            for (const side of [-1, 1]) {
              addBox(stage, at(-11.67, 2.54, side * 0.66), [0.12, 3.78, 1.22], timber, b);
              for (const y of [1.33, 3.75])
                addBox(stage, at(-11.75, y, side * 0.72), [0.08, 0.15, 1.03], DARK2, b);
              // The crest wall obscures the lower bays from the road. Give
              // each upper opening a stone screen and a projecting drain.
              for (let bay = 0; bay < 4; bay++) {
                const t = side * (6.55 + 3.75 * bay);
                for (const dt of [-0.34, 0.34])
                  addPrism(stage, at(-9.15, 9.42, t + dt), [0.20, 0.21, 2.54], PD, [a.t, outward, a.u]);
                arch(-8.96, 10.72, t, 1.12, 1.38, 0.25, 0.46);
                addBox(stage, at(-9.29, 10.61, t), [0.26, 0.24, 2.1], PAL, b);
                addBox(stage, at(-9.76, 13.32, t + side * 1.7), [1.68, 0.37, 0.54], PD, b);
              }
              // Carry the recessed bays around both otherwise blank end walls.
              for (const r of [-5, 0, 5]) {
                addBox(stage, at(r, 9.15, side * 20.03), [1.86, 3.38, 0.3], recess, b);
                addPrism(stage, at(r, 10.82, side * 20.06), [1.86, 1.25, 0.34], recess, b);
                addBox(stage, at(r, 7.35, side * 20.18), [2.37, 0.32, 0.69], PL, b);
              }
            }
            // A smaller side entry and paired high vents on the east pavilion.
            addBox(stage, at(-3.55, 2.08, 28), [0.34, 3.86, 2.34], timber, b);
            addPrism(stage, at(-3.56, 4, 28), [2.34, 1.31, 0.38], recess, ridge);
            arch(-3.46, 4.03, 28, 1.31, 1.53, 0.25, 0.51);
            addBox(stage, at(-3.83, 5.81, 28), [0.98, 0.46, 3.84], PL, b);
            for (const t of [24.66, 31.34]) {
              addBox(stage, at(-3.55, 7.3, t), [0.36, 2.25, 1.2], recess, b);
              addBox(stage, at(-3.72, 7.29, t), [0.18, 2.34, 0.14], PD, b);
            }
            for (const off of [-12, 0, 12])
              addBox(stage, vadd(vadd(vadd(c0, a.t, off), a.r, -9.3), a.u, 6.2),
                [0.35, 0.5, 0.35], LAMP_WARM, b);
          }, { required: true });
        }
      }

      {
        const STONE = [0.58, 0.52, 0.42];
        const oldCityData = [
          [0.51, 1, 36, 10, 10, 14],
          [0.54, 1, 48, 12, 12, 12], // The castle terrace at gap 28 extends to ~40 m behind the road edge.
          [0.56, 1, 30, 14,  8, 16],
        ];
        for (const [i, [s, side, dist, w, h, d]] of oldCityData.entries()) {
          building(K(s), side, dist, w, h, d, {
            kind: ["hall", "arch", "dome", "chevron", "drum"][i % 5],
            wall: STONE, window: WIN_WARM, floor: 3, lit: true,
          });
        }
      }

      // Icheri Sheher grandstand — past the castle exit at T13 (FIA 2026 numbering; guides vary).
      // Gap 18 clears the rampart pillars at 19.4; positive rake via crowdBank.
      if (grandstandEx) {
        grandstandEx(0.532, 1, 18, 58, null, null, {
          livery: "sandstone", tiers: 2, roof: "cantilever",
          pylons: true, endWalls: true,
        });
      }
      if (typeof terrace === "function") {
        terrace(0.540, 0.552, 1, 28, {
          rows: 5, rise: 1.45, depth: 2.4, step: 16, density: 0.4,
          conc: [0.66, 0.58, 0.44], concAlt: [0.57, 0.50, 0.38],
          backWall: false,
        });
      }

      // Giz Galasi (Maiden Tower stand) — T20 / start of long straight
      // (grandprixguides.com; grandprixgrandtours.com). Gap clears Caspian rail.
      if (grandstandEx) {
        grandstandEx(0.830, -1, 16, 48, null, null, {
          livery: "scaffold", tiers: 2, roof: "truss",
          pylons: true, endWalls: true,
        });
      }

      wall(0.58, 0.96, -1, 5, 1.4, [0.76, 0.72, 0.64], 0.6);
      // Flame-orange emissive strip on the road face of the Caspian rail so the sea edge reads at night (survey #2).
      along(0.58, 0.96, 6, (k, spacing) => {
        const q = anchor(k, -1, 4.85);
        if (onTrack(q.c[0], q.c[2], 0.5)) return;
        // 0.2 (was 0.15): at 0.15 a strip's sunk underside stood 19 mm off a lamp's
        // light-pool underside and fought from 170 m at near 0.09 (#12815).
        addBox(out, vadd(q.c, q.u, 0.2), [0.5, 1.5, spacing * 0.9], [1.1, 0.62, 0.18], [q.r, q.u, q.t]);
      });
      // Sparse decorative balusters (thinned — was 32)
      for (let i = 0; i < 12; i++) {
        const s = 0.58 + i * 0.031;
        const a = anchor(K(s), -1, 5.7);
        addCyl(out, vadd(a.c, a.u, -0.1), 0.16, 1.9, [0.80, 0.74, 0.62], 6, [a.r, a.u, a.t]);   // from grade: at 0.7 up they hovered
      }

      // One far breakwater silhouette only (near piers culled for sea void)
      {
        const a = anchor(K(0.78), -1, 90);
        const b = [a.r, a.u, a.t];
        addBox(out, vadd(a.c, a.u, 0.5), [2.4, 1.0, 36], [0.40, 0.40, 0.46], b);
      }

      {
        const aFt = anchor(K(0.75), -1, 72);
        const b   = [aFt.r, aFt.u, aFt.t];
        addFrustum(out, vadd(aFt.c, aFt.u, 0.3), 6, 5.2, 0.8, [0.38, 0.38, 0.42], 10, b);
        addCone(out, vadd(aFt.c, aFt.u, 0.6), 1.0, 6, [0.60, 0.80, 0.95], 8, b);
        addCone(out, vadd(aFt.c, aFt.u, 4.5), 0.5, 3, WIN_COOL, 6, b);
      }

      // lit:false — with theme city dress excluded on +1 (#3340), cityFront's
      // night neon band vs drawFace detail was unmasked as coplanar growth.
      // Towers / billboards still light the boulevard; façades stay readable.
      // The flat seafront starts at T16. Step 22 (was 20): at 20 a tower's plinth
      // overhung its neighbour's footprint on the flat seafront, the two
      // undersides 3-18 mm apart (frac ~0.675), fighting from 165 m at near 0.09 (#12815).
      cityFront(0.663, 0.738, 1, 14, {
        minH: 40, maxH: 100, depth: 20, step: 22,
        palette: GLASS_PAL, lit: false, windowCol: WIN_COOL, floor: 4,
      });
      // Gap 48 (was 14): night_pass orbit at frac≈0.833 (az 45, dist 40) sits
      // ~21 m past the road edge on +1 — gap 14 buried the eye even after the
      // dress exclusion. building() outer ≈ gap+w (w≤30) → ~78; towers below
      // clear that shell.
      // Group the distant glazing into tall curtain-wall bays, keeping
      // every tower silhouette, vertical mullion and nearer storefront.
      cityFront(0.762, 0.9203, 1, 48, {
        minH: 40, maxH: 100, depth: 20, step: 26,
        palette: GLASS_PAL, lit: false, windowCol: WIN_COOL, floor: 17.5,
      });

      {
        const k  = K(0.70);
        const aH = anchor(k, 1, 78);   // Set the podium back from the boulevard façades.
        const b  = [aH.r, aH.u, aH.t];
        // Podium base
        addBox(out, vadd(aH.c, aH.u, 1.8), [48, 3.6, 36], [0.28, 0.28, 0.32], b);
        // Lower bowl — wide frustum flaring out from podium
        addFrustum(out, vadd(aH.c, aH.u, 3.6), 10, 20, 14, [0.18, 0.22, 0.32], 10, b);
        // Upper dome — narrowing frustum
        addFrustum(out, vadd(aH.c, aH.u, 17.6), 20, 12, 10, [0.20, 0.24, 0.36], 10, b);
        // Roof canopy disc (wide flat cylinder sitting just above the dome)
        addFrustum(out, vadd(aH.c, aH.u, 27), 23, 22, 1.8, [0.24, 0.30, 0.44], 10, b);
        // Glass curtain wall window band (mid-level, emissive cool white)
        addFrustum(out, vadd(aH.c, aH.u, 9), 20.5, 20.5, 5, WIN_COOL, 10, b);
        // Crown light ring at apex
        addFrustum(out, vadd(aH.c, aH.u, 26.5), 13, 12, 1.2, AZ_TEAL, 10, b);
        // Uplit forecourt wash
        addBox(out, vadd(aH.c, aH.u, 0.1), [54, 0.4, 44], [0.10, 0.12, 0.20], b);
      }

      if (grandstandEx) {
        // Filarmoniya side — inside of the kink, the larger of the pair.
        grandstandEx(0.75, 1, 14, 70, null, null, {
          livery: "scaffold", tiers: 3, roof: "truss",
          pylons: true, endWalls: true, suites: true,
        });
        // Azneft side — outside of the kink, facing the Caspian.
        grandstandEx(0.755, -1, 14, 70, null, null, {
          livery: "scaffold", tiers: 2, roof: "truss",
          pylons: true, endWalls: true,
        });
      } else {
        grandstand(0.75, 1, 14, 70, [0.50, 0.52, 0.56], [0.60, 0.40, 0.36]);
        grandstand(0.755, -1, 14, 70, [0.50, 0.52, 0.56], [0.60, 0.40, 0.36]);
      }

      // Centres 96+ (was 52+): clear cityFront outer ≈78 (gap 48 + w≤30) and
      // baseW/2 so tower near faces do not share a plane with the façade strip.
      for (let i = 0; i < 9; i++) {
        const k   = K(0.77 + i * 0.011);
        const isPortBaku = i === 2 || i === 3;
        const bW  = 14 + (i % 2) * 4;
        const h   = isPortBaku ? 150 : 85 + (i % 3) * 45;
        const gap = 96 + (i % 4) * 24;
        tower(k, 1, gap, bW, h,
          { col: GLASS, seg: 7, cap: true, capCol: i % 3 ? WIN_COOL : WIN_WARM });
        // Lit crown ring on each tower (emissive band near top)
        const a = anchor(k, 1, gap);
        addFrustum(out, vadd(a.c, a.u, h - 6), bW * 0.32 * 1.1, bW * 0.32 * 0.9, 4,
          i % 3 ? WIN_COOL : WIN_WARM, 7, [a.r, a.u, a.t]);
        if (isPortBaku) {
          addFrustum(out, vadd(a.c, a.u, h), bW * 0.30, bW * 0.14, 10, WIN_COOL, 7, [a.r, a.u, a.t]);
          addCone(out, vadd(a.c, a.u, h + 10), bW * 0.10, 6, WIN_COOL, 7, [a.r, a.u, a.t]);
        }
      }

      // Illuminated billboards along the Caspian straight
      for (let i = 0; i < 5; i++) {
        billboard(K(0.65 + i * 0.065), 1, 9, 14, 6, i % 2 ? AZ_ORANGE : AZ_TEAL);
      }

      if (sponsorHoarding) {
        sponsorHoarding(0.655, 0.738, 1, 2.4, {
          h: 1.2, step: 14, postCol: [0.20, 0.21, 0.24],
          palette: [AZ_TEAL, AZ_ORANGE, [0.90, 0.90, 0.92], AZ_BLUE, TARMAC_AD],
        });
        sponsorHoarding(0.762, 0.94, 1, 2.4, {
          h: 1.2, step: 14, postCol: [0.20, 0.21, 0.24],
          palette: [AZ_TEAL, AZ_ORANGE, [0.90, 0.90, 0.92], AZ_BLUE, TARMAC_AD],
        });
      }

      // The +1 tyre stacks and apron box at .955-.99 were the pit lane's ground
      // (52 stacks superseded); the -1 pair stays.
      tyreWall(0.955, 0.99, -1, 3.0, [0.9, 0.9, 0.92]);
      {
        const a = anchor(K(0.97), -1, 4);
        addBox(out, vadd(a.c, a.u, 1.0), [2, 0.3, 12], [0.9, 0.9, 0.92], [a.r, a.u, a.t]);
      }
      billboard(K(0.93), 1, 11, 18, 11, FLAME);
      billboard(K(0.99), -1, 8, 14, 8, WIN_COOL);

      // Cafe / palm mid-ground strip culled — Neftchilar L reads as open Caspian

      // Seafront billboard (s≈0.15)
      billboard(K(0.15), -1, 20, 14, 5, [0.85, 0.35, 0.10]);

      waterBand(0.63, 0.748, -1, 16, 236, 12, SEA, { id: "baku-caspian-a" });
      waterBand(0.748, 0.762, -1, 32, 236, 12, SEA, { id: "baku-caspian-b" });
      waterBand(0.762, 0.93, -1, 16, 236, 12, SEA, { id: "baku-caspian-c" });

      // ── BAKU EYE — Ferris wheel pushed to far silhouette (sea void mid culled)
      ferrisWheel(K(0.80), -1, 60, 28);   // 88 m left the wheel's lowest member 2.2 m clear of the shelf
      {
        const a = anchor(K(0.80), -1, 60);
        const b = [a.r, a.u, a.t];
        // Seat the plinth on the real terrain (as ferrisWheel does for its legs), not the road-level anchor.
        // Raw on purpose (#7874): the off-ribbon centre keeps the anchor's height (1 miss, fallback cap 0).
        const t0 = terrainYAt(a.c[0], a.c[2]);
        const gy = t0 != null ? t0 : a.c[1];
        let gHi = gy, gLo = gy;
        for (const [to, ro] of [[-16, -16], [-16, 16], [16, -16], [16, 16]]) {
          // Raw on purpose (#7874): a min/max probe; a missed corner is skipped (2 misses).
          const g = terrainYAt(a.c[0] + a.t[0] * to + a.r[0] * ro, a.c[2] + a.t[2] * to + a.r[2] * ro);
          if (g != null) { gHi = Math.max(gHi, g); gLo = Math.min(gLo, g); }
        }
        const pc = [a.c[0], gy, a.c[2]];
        addBox(out, vadd(pc, a.u, (gHi + 0.22 + gLo - 0.3) / 2 - gy), [32, gHi - gLo + 0.52, 32], [0.14, 0.12, 0.18], b);
        addCyl(out, vadd(pc, a.u, 28), 3.0, 2.8, AZ_TEAL, 14, b);
      }

      // ── CASPIAN MARINA — sparse far yachts only (near marina culled)
      const nightYacht = (a, sc, hullCol) => {
        const b = [a.r, a.u, a.t];
        const HULL = hullCol || [0.90, 0.91, 0.94];
        const L = 26 * sc, W = 7 * sc;
        out._mat = MAT.METAL;
        addBox(out, vadd(a.c, a.u, 1.8 * sc), [W, 3.0 * sc, L * 0.86], HULL, b);
        addPrism(out, vadd(vadd(a.c, a.t, L * 0.47), a.u, 1.8 * sc), [W, 3.0 * sc, L * 0.16], HULL, b);
        addBox(out, vadd(a.c, a.u, 0.5 * sc), [W * 1.02, 0.9 * sc, L * 0.88], [0.06, 0.08, 0.14], b);
        const sup = vadd(a.c, a.t, L * 0.02);
        addBox(out, vadd(sup, a.u, 4.2 * sc), [W * 0.82, 2.4 * sc, L * 0.5], [0.30, 0.34, 0.42], b);
        // The upper cabin spans the lower roof at 5.4 sc to the mast at 7.6 sc.
        addBox(out, vadd(sup, a.u, 6.5 * sc), [W * 0.66, 2.2 * sc, L * 0.32], [0.28, 0.32, 0.40], b);
        out._mat = 0;
        addBox(out, vadd(sup, a.u, 4.6 * sc), [W * 0.84, 0.7 * sc, L * 0.52], WIN_WARM, b);
        addBox(out, vadd(sup, a.u, 6.9 * sc), [W * 0.68, 0.6 * sc, L * 0.34], WIN_COOL, b);
        out._mat = MAT.METAL;
        // Stepped from the upper deck's roof (7.6 sc): at 8.2 sc the mast and
        // its beacon hung 0.6 sc clear of the yacht (ground-audit).
        addCyl(out, vadd(sup, a.u, 7.6 * sc), 0.12 * sc, 4.5 * sc, [0.80, 0.82, 0.86], 4, b);
        out._mat = 0;
        addBox(out, vadd(sup, a.u, 12.3 * sc), [0.4 * sc, 0.4 * sc, 0.4 * sc], [0.95, 0.30, 0.25], b);
      };
      for (let i = 0; i < 3; i++) {
        const k = K(0.64 + i * 0.10);
        const a = anchor(k, -1, 95 + hash(k * 7) * 40);
        if (onTrack(a.c[0], a.c[2], 10)) continue;
        const hull = (i % 2 === 0) ? [0.12, 0.14, 0.22] : [0.85, 0.86, 0.90];
        nightYacht(a, 0.7 + hash(k * 9) * 0.5, hull);
      }
      // Slim mast cluster further out on the water (far silhouettes)
      for (let i = 0; i < 5; i++) {
        if (i === 1) continue;  // s=0.705 — National Flag Square (below) takes this spot instead
        const k = K(0.65 + i * 0.055), a = anchor(k, -1, 110 + hash(k) * 40);
        addCyl(out, a.c, 0.2, 14 + hash(k * 3) * 8, [0.70, 0.72, 0.80], 4, [a.r, a.u, a.t]);
      }

      {
        const kFlag = K(0.705);
        const aFlag = anchor(kFlag, -1, 110);
        if (!onTrack(aFlag.c[0], aFlag.c[2], 2)) {
          const bFlag = [aFlag.r, aFlag.u, aFlag.t];
          const poleH = 150;
          // Plaza plinth (addBox centres its arg — 0.3 is plinthH/2, correct)
          const plinthH = 0.6;
          addBox(out, vadd(aFlag.c, aFlag.u, plinthH / 2), [16, plinthH, 16], [0.30, 0.30, 0.32], bFlag);
          const stage1H = poleH * 0.84, stage2H = poleH * 0.16;
          const stage1Base = plinthH, stage2Base = stage1Base + stage1H;
          const poleTop = stage2Base + stage2H;
          addCyl(out, vadd(aFlag.c, aFlag.u, stage1Base), 1.1, stage1H, [0.72, 0.73, 0.76], 8, bFlag);
          addCyl(out, vadd(aFlag.c, aFlag.u, stage2Base), 0.65, stage2H, [0.76, 0.77, 0.80], 8, bFlag);
          const flagY = plinthH + poleH * 0.86;
          const flagW = 22, flagH = 14;
          addBox(out, vadd(vadd(aFlag.c, aFlag.u, flagY + flagH / 3), aFlag.r, flagW / 2), [flagW, flagH / 3, 0.2], AZ_BLUE, bFlag);
          addBox(out, vadd(vadd(aFlag.c, aFlag.u, flagY), aFlag.r, flagW / 2), [flagW, flagH / 3, 0.2], [0.80, 0.16, 0.16], bFlag);
          addBox(out, vadd(vadd(aFlag.c, aFlag.u, flagY - flagH / 3), aFlag.r, flagW / 2), [flagW, flagH / 3, 0.2], [0.14, 0.55, 0.28], bFlag);
          // Finial ball + aircraft-warning beacon at the very tip — ball base
          // sits on the pole top (addCyl, base-anchored); beacon (addBox,
          // centred) sits on the ball top.
          addCyl(out, vadd(aFlag.c, aFlag.u, poleTop), 0.9, 1.4, [0.85, 0.72, 0.30], 8, bFlag);
          addBox(out, vadd(aFlag.c, aFlag.u, poleTop + 1.4 + 0.25), [0.5, 0.5, 0.5], [1.6, 0.2, 0.15], bFlag);
        }
      }

      // ── CARPET MUSEUM — pushed to far L silhouette (mid-ground culled)
      {
        const a = anchor(K(0.72), -1, 78);
        const rollB = [a.r, a.t, a.u];
        const b = [a.r, a.u, a.t];
        out._mat = MAT.STONE;
        addBox(out, vadd(a.c, a.u, 3), [36, 5, 22], [0.34, 0.32, 0.30], b);
        out._mat = MAT.FABRIC;
        addCyl(out, vadd(vadd(a.c, a.t, -14), a.u, 12), 9, 28, [0.62, 0.24, 0.18], 14, rollB);
        addCyl(out, vadd(vadd(a.c, a.t, 14), a.u, 12), 9.2, 1.8, [0.78, 0.66, 0.40], 14, rollB);
        out._mat = 0;
        for (let s = -2; s <= 2; s++) {
          addBox(out, vadd(vadd(a.c, a.t, s * 4.5), a.u, 20), [3.5, 0.4, 2.6],
                 s % 2 ? [0.90, 0.55, 0.20] : WIN_WARM, b);
        }
      }
      // ── Racing Kit paddock furniture (CC0 k_ models, assets/pack; #1618) ──
      // bakedModel is a pure enhancement (false when the pack lacks the id) and
      // carries its own road guard; ids stay string literals so ensureScenery
      // fetches them. Tents behind the paddock, TV camera pods at the big corners.
      for (const s of [0.965, 0.985, 0.01]) bakedModel("k_tentlong", K(s), -1, 95, { scale: 2.4 });
      for (const s of [0.088, 0.2705, 0.434, 0.663]) bakedModel("k_camera_exclusive", K(s), 1, 13, { scale: 3 });

      // #7911 member 2: painted run-off behind the street wall on the OUTSIDE of
      // Baku T1, T16 and T20 (green). def.turns are racing-frame fracs; the wrapped runoffApron wants an
      // authored node and side, so convert (origin shift, lap mirror, reverse).
      // Bounded visual estimates: depth and length are not surveyed.
      // [turn, side (racing frame), length m]
      for (const [t, side, len] of [[1, 1, 40], [16, 1, 36], [20, -1, 40]]) {
        const eng = Math.round(api.def.turns[t - 1] * api.n) % api.n;
        api.runoffApron(TrackSpace.sceneryNodeToAuthored(api.def, eng, api.n),
          api.def.reverse ? -side : side, 1.8, [6, 0.2, len], [0.10, 0.46, 0.22]);
      }
    };
