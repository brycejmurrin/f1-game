/* Apex 26 — COTA scenery (data only), split out of js/circuits/cota.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["cota"] =
  function (api) {
      const { K, out, MAT, n, ds, hw, place, addBox, addPrism, addCyl, addCone, addFrustum, along, onTrack, anchor, vadd, hash, modelGroup, overheadSpan, groundPatch, waterSurface, grandstand, grandstandEx, spectatorHill, bleacher, scaffoldStand, terrace, acacia, plane, cameraTower, building, motorhome, billboard, marshalPost, fence, guardrail, tyreWall, wall, sponsorHoarding, forestEdge, cityFront, backdrop, terrainYAt, groundAt, seat, bakedModel } = api;
      // Wall and board colours (#15315): Texan red, white and blue, in blocks of 24 m or more with bare steel between.
      const WRAPS = { base: [0.66, 0.66, 0.65], wraps: [[0.76, 0.13, 0.17], [0.94, 0.94, 0.94], [0.10, 0.22, 0.50]] };
      const BOARDS = [...WRAPS.wraps, [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco

      // -- Speckled crowd palette (casual Texan race-day colours) --
      const crowdCols = [
        [0.86, 0.28, 0.24], [0.24, 0.42, 0.78], [0.94, 0.82, 0.28],
        [0.90, 0.90, 0.92], [0.26, 0.62, 0.38], [0.82, 0.46, 0.20],
        [0.52, 0.30, 0.66], [0.16, 0.30, 0.52],
      ];
      const mFrac = (m) => m / (ds * n);
      const span = (s, len) => [s - mFrac(len) / 2, s + mFrac(len) / 2];

      // -- Bespoke: Austin360 Amphitheater — proscenium shell + PA towers + LED wall + lawn --
      const amphiStage = (s, side, dist) => {
        const k = K(s), a = anchor(k, side, dist), bv = [a.r, a.u, a.t];
        const origin = vadd(a.c, a.r, 8);
        const center = vadd(origin, a.u, 13);
        modelGroup("cota-amphitheater", {
          center, size: [52, 30, 56], basis: bv,
        }, (stage) => {
          // raised black stage deck
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(origin, a.u, 2.4), [28, 4.8, 22], [0.18, 0.18, 0.21], bv);
          stage._mat = 0;
          // fan roof canopy — three tiered arcs stepping back over the stage
          stage._mat = MAT.METAL;
          for (let i = 0; i < 3; i++) {
            addFrustum(stage, vadd(vadd(origin, a.u, 17 + i * 3), a.r, i * 5),
                       27 - i * 5, 23 - i * 5, 2.6, [0.82 - i * 0.06, 0.82 - i * 0.06, 0.86], 18, bv);
          }
          stage._mat = 0;
          // proscenium back wall + big glowing LED video wall (wall base 4 cm
          // under the deck's, so the two undersides are not one plane)
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(vadd(origin, a.u, 10.96), a.r, -8), [2.2, 22, 30], [0.14, 0.14, 0.16], bv);
          stage._mat = 0;
          addBox(stage, vadd(vadd(origin, a.u, 11), a.r, -6.8), [0.6, 13, 22], [0.32, 0.56, 0.88], bv);
          // PA line-array towers flanking the stage
          stage._mat = MAT.METAL;
          for (const so of [-1, 1]) {
            const base = vadd(origin, a.t, so * 17);
            addCyl(stage, base, 0.55, 20, [0.12, 0.12, 0.14], 4, bv);
            for (let j = 0; j < 5; j++)
              addBox(stage, vadd(base, a.u, 11 + j * 1.5), [1.7, 1.3, 2.6], [0.06, 0.06, 0.08], bv);
          }
          stage._mat = 0;
          // packed lawn crowd OUTWARD of the stage (away from the track), speckled
          for (let r = 0; r < 6; r++)
            for (let c = 0; c < 22; c++) {
              const p = vadd(vadd(vadd(origin, a.r, 8 + r * 3), a.u, 0.9),
                             a.t, (c - 11) * 2.1 + (hash(r * 31 + c) - 0.5));
              addBox(stage, p, [0.8, 1.0, 0.7], crowdCols[(r * 7 + c) % crowdCols.length], bv);
            }
        }, { required: true });
      };

      // -- Palette (Texas Hill Country, DAY) --
      const dryGrass  = [0.55, 0.62, 0.30];
      const scrub     = [0.28, 0.38, 0.22];   // muted — avoids vivid green
      const oak       = [0.24, 0.36, 0.18];
      const cedar     = [0.20, 0.30, 0.18];
      const redSoil   = [0.62, 0.34, 0.24];
      const redSteel  = [0.86, 0.20, 0.16];
      const white     = [0.92, 0.92, 0.94];
      const darkSteel = [0.32, 0.34, 0.40];
      const glass     = [0.40, 0.56, 0.66];
      const cotaBlue  = [0.16, 0.30, 0.52];
      // emissive warm window tint
      const litWin    = [0.68, 0.72, 0.50];
      // lamp-post colours
      const lampPost  = [0.36, 0.36, 0.40];
      const lampHead  = SceneryLamps.lit([0.98, 0.94, 0.78], api.night);   // warm white sodium

      grandstandEx(0.00, 1, 8, 150, null, null,
        { livery: "darkSteel", tiers: 2, roof: "cantilever", suites: true, endWalls: true, pylons: true });
      {
        const kMain = K(0.00), segs_ = 10, roofY = 13 + 7.6; // matches tiers:2 (one 7.6 m tier lift)
        const aMain = anchor(kMain, 1, 8 + 5), mb = [aMain.r, aMain.u, aMain.t];
        for (let i = 0; i < segs_; i++) {
          const tt = (i + 0.5) / segs_ - 0.5;             // -0.5..0.5 along the 150 m stand
          const crown = Math.cos(tt * Math.PI) * 2.6;      // peaks at centre, 0 at the ends
          addBox(out, vadd(vadd(aMain.c, aMain.t, tt * 150), aMain.u, roofY + 1.1 + crown),
                 [11.6, 0.5, 150 / segs_], [0.30, 0.32, 0.37], mb);
        }
      }
      // Wave-4 hero: Main Grandstand red/white fascia — COTA's start/finish identity
      // (research: permanent Main Grandstand under Big Red's shadow).
      {
        // Guard = the group's half-depth (size[0] 14 / 2). It asked 16 m of a
        // point anchored 10 m off the edge, so it failed on every build and the
        // fascia never shipped; the fascia belongs on the grandstandEx front.
        const a = anchor(K(0.00), 1, 10);
        if (!onTrack(a.c[0], a.c[2], 7)) {
          const b = [a.r, a.u, a.t];
          modelGroup("cota-main-grandstand", {
            center: vadd(a.c, a.u, 10), size: [14, 22, 140], basis: b,
          }, (stage) => {
            stage._mat = MAT.METAL;
            // Red leading-edge fascia under the cantilever lip.
            addBox(stage, vadd(vadd(a.c, a.r, -5.8), a.u, 14.5),
              [0.4, 1.2, 130], redSteel, b);
            // White stripe below — stars-and-stripes cue without literal flags.
            addBox(stage, vadd(vadd(a.c, a.r, -5.8), a.u, 13.0),
              [0.35, 0.7, 128], white, b);
            // Dark steel nose panels breaking the long face.
            stage._mat = MAT.CONCRETE;
            for (const tOff of [-45, -15, 15, 45]) {
              addBox(stage, vadd(vadd(a.c, a.t, tOff), a.u, 8),
                [10, 12, 8], darkSteel, b);
            }
            stage._mat = 0;
          }, { required: true });
        }
      }
      // Opposite paddock-side stand on the main straight (s≈0.00, L)
      grandstandEx(0.985, -1, 16, 90, null, null, { livery: "darkSteel", endWalls: true });
      // Final-corner stepped stand leading onto the main straight (s≈0.95, R)
      grandstandEx(0.95, 1, 9, 80, null, null, { livery: "darkSteel", endWalls: true });
      grandstandEx(0.07, -1, 14, 80, null, null, { livery: "alu", roof: "none" });
      // T1-T2 descent stand (s≈0.11, L; outside of the T2 right) — uncovered alu
      grandstandEx(0.11, -1, 18, 60, null, null, { livery: "alu", roof: "none" });
      // T1 amphitheatre upper tier (s≈0.13, L) — uncovered alu
      grandstandEx(0.13, -1, 26, 64, null, null, { livery: "alu", roof: "none" });
      grandstandEx(0.20, -1, 16, 56, null, null,
        { livery: "sandstone", roof: "flat", endWalls: true, h: 9 });
      grandstandEx(0.24, 1, 18, 54, null, null,
        { livery: "sandstone", roof: "truss", pylons: true, h: 11 });
      grandstandEx(0.4566, -1, 12, 34, null, null,
        { livery: "sandstone", tiers: 2, roof: "cantilever", suites: true, endWalls: true, h: 12 });
      grandstandEx(0.4634, -1, 12, 34, null, null,
        { livery: "sandstone", tiers: 2, roof: "cantilever", suites: true, endWalls: true, h: 12 });
      grandstandEx(0.625, 1, 14, 70, null, null,
        { livery: "sandstone", roof: "cantilever", pylons: true, endWalls: true, h: 12 });
      grandstandEx(0.685, 1, 14, 55, null, null,
        { livery: "sandstone", roof: "none", h: 8 });
      grandstandEx(0.83, 1, 16, 64, null, null,
        { livery: "sandstone", roof: "truss", suites: true, endWalls: true, h: 11 });
      // Extra deep main-straight upper tier behind the front stand (s≈0.02, R far)
      // Three 43 m bays, not one 130 m shell at gap 30: grandstandEx seats its
      // crowd bank on ONE node's ground, and past ~25 m the SRTM-baked straight
      // (up to 10 m over the lap's low point) falls away toward the terrain
      // skirt, so the long stand straddled that drop and buried 67 crowd prims
      // up to 3.9 m deep (ground-audit). Each bay now stands on the shelf; the
      // middle one is 6 m nearer (clear of the main stand, which ends at 0.0136).
      for (const [off, gap] of [[-43.4, 22], [0, 16], [43.4, 22]])
        grandstandEx(0.02 + mFrac(off), 1, gap, 43, null, null, { livery: "darkSteel", roof: "flat" });

      // Pit garage on the paddock straight (s≈0.02–0.08, L) — terrain-footed bays.
      // The 0.97 end sits on the SRTM lift and buried a monolith 5+ m; the real
      // garages run beside the start/finish straight on the infield side.
      {
        const pitWall = [0.84, 0.84, 0.86];
        const bayPitch = 20, bays = 6;
        const a0 = anchor(K(0.02 + mFrac(-50)), -1, 24);
        const b0 = [a0.r, a0.u, a0.t];
        modelGroup("cota-pit-garages", {
          center: vadd(a0.c, a0.u, 5), size: [30, 12, bays * bayPitch + 8], basis: b0,
        }, (stage) => {
          for (let i = 0; i < bays; i++) {
            const a = anchor(K(0.02 + mFrac(-50 + i * bayPitch)), -1, 24);
            const b = [a.r, a.u, a.t];
            const foot = a.c.slice();
            const bw = 24, bd = bayPitch - 1.5;
            const gy = groundAt(foot[0], foot[2], {
              size: [bw, bd], basis: b, pick: "hi", fallback: foot[1],
            });
            foot[1] = Math.max(foot[1], gy - 0.12);
            stage._mat = MAT.CONCRETE;
            seat.box(stage, foot, [24, 8, bayPitch - 1.5], pitWall, b);
            stage._mat = MAT.GLASS;
            seat.box(stage, vadd(vadd(foot, a.r, 12), a.u, 4.2),
              [0.35, 2.8, bayPitch - 4], glass, b);
            stage._mat = 0;
          }
        });
      }
      motorhome(K(0.99), -1, 40, 30, 8, 60, { wall: [0.88, 0.88, 0.90], window: glass });
      motorhome(K(0.04), -1, 46, 26, 7, 44, { wall: [0.80, 0.80, 0.83], window: glass });
      // race-control / media tower at pit exit (s≈0.05, L) — set back 16m so inner face clear
      building(K(0.05), -1, 16, 16, 18, 22, { kind: "notch", wall: cotaBlue, window: glass, floor: 5 });

      motorhome(K(0.012), -1, 72, 24, 7, 38, { wall: white, window: glass });
      building(K(0.035), -1, 70, 20, 6, 34, { kind: "hall",
        wall: [0.72, 0.74, 0.78], window: litWin, floor: 2,
      });

      // DEFAULT BASIS, not [t,u,r]. These five carry their LONG dimension last
      // (60, 72, 48, 64, 64 m), which the default basis [r,u,t] runs ALONG the
      // track — the shape of a bank beside a straight. Swapped, that length ran
      // ACROSS the circuit, so every one of them overlapped the road and was
      // culled: Big Red and the esses mounds have never rendered. (The tent
      // ridges at :331 swap deliberately for variety — they are 2.6 m, and stay.)
      //
      // Wave-4: wrap Big Red as one required modelGroup so the Turn 1 climb
      // (research: 133 ft hill, packed red-soil banks + crowd terraces OUTSIDE
      // the left-hander — tower stays at T16–18) is a named identity landmark.
      {
        const k1 = K(0.10);
        const a1 = anchor(k1, 1, 16);
        addPrism(out, vadd(a1.c, a1.u, 4), [20, 12, 60], redSoil, [a1.r, a1.u, a1.t]);
        // large outer mound on the left side of the hill
        const a1L = anchor(k1, -1, 26);
        addPrism(out, vadd(a1L.c, a1L.u, 3), [28, 8, 72], [0.58, 0.36, 0.26], [a1L.r, a1L.u, a1L.t]);
        // extra red-soil apron on the climb apex (outside) — sells the Big Red bank
        const a1R = anchor(K(0.085), 1, 22);
        // Sunk 2 m further (same 6 m crest): the T1 hill falls away under its
        // outer edge, which the 0.416 scenery shift hid (float-audit 2.06 m).
        addPrism(out, vadd(a1R.c, a1R.u, 0.5), [16, 11, 48], redSoil, [a1R.r, a1R.u, a1R.t]);
        // Wave-4 hero marker: red lattice crest posts — compact required group
        // set well clear of the road (gap 48) so footprint never rejects.
        const aM = anchor(k1, -1, 48);
        if (!onTrack(aM.c[0], aM.c[2], 12)) {
          const bm = [aM.r, aM.u, aM.t];
          modelGroup("cota-turn1-big-red", {
            center: vadd(aM.c, aM.u, 6), size: [12, 14, 44], basis: bm,
          }, (stage) => {
            stage._mat = MAT.METAL;
            for (const tOff of [-16, -5, 5, 16]) {
              const p = vadd(aM.c, aM.t, tOff);
              addCyl(stage, p, 0.4, 10, redSteel, 5, bm);
              addBox(stage, vadd(p, aM.u, 10.2), [2.8, 0.45, 0.45], white, bm);
              addBox(stage, vadd(p, aM.u, 5.0), [1.2, 0.3, 1.2], redSteel, bm);
            }
            // Red soil apron pad under the posts.
            stage._mat = MAT.CONCRETE;
            addPrism(stage, vadd(aM.c, aM.u, 1.2), [10, 4, 40], redSoil, bm);
            stage._mat = 0;
          }, { required: true });
        }
      }

      const ke = K(0.18);
      const me = anchor(ke, -1, 32);
      addPrism(out, vadd(me.c, me.u, 2), [34, 6, 64], scrub, [me.r, me.u, me.t]);
      const me2 = anchor(ke, 1, 32);
      addPrism(out, vadd(me2.c, me2.u, 2), [34, 6, 64], scrub, [me2.r, me2.u, me2.t]);

      const ALU_FRAME = [0.70, 0.71, 0.75], ALU_PLANK = [0.78, 0.79, 0.82];
      // rail:false — bleacher()'s crest rail sits 0.27 m over its back leg and
      // only touches the top crowd row at rise <= ~0.8; at 1.45 it floated.
      const t1Rake = { rows: 8, rise: 1.45, setback: 2.1, step: 10, rail: false,
                       frameCol: ALU_FRAME, plankCol: ALU_PLANK,
                       crowd: crowdCols, density: 0.62 };
      bleacher(...span(0.095, 110), -1, 40, t1Rake);
      bleacher(...span(0.135, 70), -1, 46,
        Object.assign({}, t1Rake, { rows: 7, density: 0.55 }));
      terrace(...span(0.975, 120), 1, 34,
        { rows: 6, rise: 1.5, depth: 2.5, step: 9, crowd: crowdCols, density: 0.58,
          conc: [0.74, 0.72, 0.68], concAlt: [0.66, 0.64, 0.60] });

      // rise +0.15: outer row sat 0.19 m under terrain on the T1-T2 descent (ground-audit).
      spectatorHill(0.088, 0.118, -1, 58, { rows: 5, rise: 2.95, depth: 2.2, density: 0.55, grass: dryGrass });

      amphiStage(0.76, 1, 68);

      // Observation Tower — pale shaft + red tube veil (no rainbow rings)
      {
        const kt = K(0.78);
        const at = anchor(kt, 1, 82), tb = [at.r, at.u, at.t];
        const towerCenter = vadd(vadd(at.c, at.r, 12), at.u, 43);
        modelGroup("cota-observation-tower", {
          center: towerCenter, size: [58, 90, 42], basis: tb,
        }, (stage) => {
          const tBase = at.c;
          const pale = [0.86, 0.87, 0.90];
          const pale2 = [0.80, 0.81, 0.85];
          const deckH = 70;
          // pale elevator shaft in 3 tapered stages
          stage._mat = MAT.METAL;
          addFrustum(stage, tBase,                 4.6, 3.8, 28, pale,  8, tb);
          addFrustum(stage, vadd(tBase, at.u, 28), 3.8, 3.2, 28, pale2, 8, tb);
          addFrustum(stage, vadd(tBase, at.u, 56), 3.2, 2.6, 14, pale,  8, tb);
          // observation deck — pale ring + floor (red is reserved for the veil)
          const deckCen = vadd(tBase, at.u, deckH);
          addCyl(stage, deckCen, 7.8, 2.2, pale2, 10, tb);
          addBox(stage, vadd(tBase, at.u, deckH + 1.1), [13, 1.4, 13], white, tb);
          addCyl(stage, vadd(tBase, at.u, deckH + 2.6), 6.4, 1.6, [0.74, 0.76, 0.82], 8, tb);
          addCone(stage, vadd(tBase, at.u, deckH + 4.2), 3.8, 2.0, [0.68, 0.69, 0.74], 8, tb);
          addCyl(stage, vadd(tBase, at.u, deckH + 6.0), 0.24, 0.5, pale2, 5, tb);
          addBox(stage, vadd(tBase, at.u, deckH + 6.4), [0.5, 0.5, 0.5], [1.0, 0.82, 0.25], tb);
          stage._mat = 0;
          // red tube veil — ~14 thin tubes on the amphitheater face, full height
          stage._mat = MAT.METAL;
          for (let i = 0; i < 14; i++) {
            const tOff = (i - 6.5) * 0.85;
            const rOff = 3.2 + Math.abs(tOff) * 0.08;
            addCyl(stage, vadd(vadd(tBase, at.r, rOff), at.t, tOff),
                   0.20, deckH - 2, redSteel, 5, tb);
          }
          for (let i = 0; i < 9; i++) {
            const tOff = (i - 4) * 2.45;
            addBox(stage,
              vadd(vadd(vadd(tBase, at.r, 6.8 + Math.abs(i - 4) * 0.65),
                         at.u, deckH - 5.5), at.t, tOff),
              [9.5 + Math.abs(i - 4) * 1.3, 0.32, 0.34], redSteel, tb);
          }
          // cascading canopy flare — tubes spill outward/down over the stage
          for (let i = 0; i < 11; i++) {
            const tOff = (i - 5) * 3.2;
            const flare = 10 + i * 0.35;
            const y = 18 - Math.abs(i - 5) * 0.8;
            addBox(stage,
              vadd(vadd(vadd(tBase, at.r, flare), at.u, y), at.t, tOff),
              [14 + Math.abs(i - 5) * 1.2, 0.32, 0.38], redSteel, tb);
          }
          // lower veil ribs tying shaft to stage canopy
          for (let i = 0; i < 7; i++) {
            const tOff = (i - 3) * 4.0;
            addBox(stage,
              vadd(vadd(vadd(tBase, at.r, 18), at.u, 8), at.t, tOff),
              [22, 0.28, 0.32], redSteel, tb);
          }
          stage._mat = 0;
          // base plant room
          const plant = anchor(kt, 1, 73);
          addBox(stage, vadd(plant.c, plant.u, 2.2), [14, 6, 16], [0.84, 0.84, 0.86], [plant.r, plant.u, plant.t]);
          // deck glass strip
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(tBase, at.u, deckH + 0.5), [14.2, 0.7, 14.2], litWin, tb);
          stage._mat = 0;
        }, { required: true });
      }

      groundPatch(K(0.775), 1, 14, [40, 0.14, 34], [0.72, 0.71, 0.68],
                  { id: "cota-plaza-apron", samples: 8 });
      waterSurface(K(0.775), 1, 32, [22, 0.3, 12], [0.06, 0.22, 0.24],
                   { id: "cota-plaza-pool" });

      for (const [sf, dist, width, rise, len] of [
        [0.735, 44, 24, 4.0, 54],
        [0.758, 50, 28, 5.0, 62],
        [0.798, 48, 26, 4.5, 56],
      ]) {
        const aa = anchor(K(sf), 1, dist);
        // These banks run OUTWARD (ridge along r) down the hillside: the ground
        // falls ~17 m across the 0.735 one's 54 m (5 m at 12 m out, -12.8 m at
        // 60 m, #7292). One level prism seated on any sample either floated
        // (6.8-7.2 m on float-audit) or buried itself. Lay each bank as three
        // short prisms, each TILTED along its own inner→outer ground line
        // (groundAt with ribbon fallback) and sunk 0.4 m so its downhill toe
        // stays in the grass. Each end's own anchor is the off-ribbon fallback
        // (the floor slab out there), not the bank centre's height: one null
        // end would tilt the segment towards the wrong ground.
        const groundAtDist = (d) => {
          const e = anchor(K(sf), 1, d).c;
          // a probe, not a foot (#7874) — off-ribbon bank tilt uses ribbon Y when mesh misses.
          const g = terrainYAt(e[0], e[2]);
          return g == null ? e[1] : g;
        };
        const seg = len / 3;
        for (let j = -1; j <= 1; j++) {
          const m = vadd(aa.c, aa.r, j * seg);
          const yIn = groundAtDist(dist + j * seg - seg / 2);
          const yOut = groundAtDist(dist + j * seg + seg / 2);
          const rl = Math.hypot(aa.r[0] * seg, yOut - yIn, aa.r[2] * seg);
          const fr = [aa.r[0] * seg / rl, (yOut - yIn) / rl, aa.r[2] * seg / rl];
          // up = fr × t, flipped to point skyward.
          let up = [fr[1] * aa.t[2] - fr[2] * aa.t[1], fr[2] * aa.t[0] - fr[0] * aa.t[2], fr[0] * aa.t[1] - fr[1] * aa.t[0]];
          if (up[1] < 0) up = [-up[0], -up[1], -up[2]];
          const base = [m[0], Math.min(yIn, yOut) + Math.abs(yOut - yIn) / 2 - 0.4, m[2]];
          addPrism(out, base, [width, rise, seg + 1], dryGrass, [aa.t, up, fr]);
        }
      }

      bleacher(...span(0.112, 54), 1, 48,
        Object.assign({}, t1Rake, { rows: 5, step: 10, density: 0.55 }));
      scaffoldStand(...span(0.642, 72), 1, 40,
        { rows: 5, rise: 1.3, setback: 2.0, step: 9, legEvery: 2,
          crowd: crowdCols, density: 0.55, bench: [white, cotaBlue, redSteel] });

      billboard(K(0.615), 1, 32, 13, 4.2, redSteel);
      billboard(K(0.628), 1, 34, 13, 4.2, white);
      billboard(K(0.641), 1, 32, 13, 4.2, cotaBlue);

      const redFramework = (k, side, dist) => {
        const af = anchor(k, side, dist), fb = [af.r, af.u, af.t];
        if (onTrack(af.c[0], af.c[2], 24)) return;
        // Wings sit 4 cm lower and one slat 4 cm higher: their undersides / the
        // two slats' faces were coplanar with their neighbours' (ground-audit).
        addBox(out, vadd(af.c, af.u, 16),              [4, 32, 30], redSteel, fb);
        addBox(out, vadd(vadd(af.c, af.t,  14), af.u, 8.96), [4.2, 18, 22], redSteel, fb);
        addBox(out, vadd(vadd(af.c, af.t, -14), af.u, 8.96), [4.2, 18, 22], redSteel, fb);
        addBox(out, vadd(vadd(af.c, af.t,   7), af.u, 12), [6,  1, 18], white,    fb);
        addBox(out, vadd(vadd(af.c, af.t,  -7), af.u, 12.04), [6.2, 1, 18], white,    fb);
      };
      redFramework(K(0.65), 1, 46);
      redFramework(K(0.65), 1, 78);    // second red stand behind the first
      redFramework(K(0.84), 1, 52);    // red framework at the triple-apex sweeper
      redFramework(K(0.30), 1, 62);    // red framework over the dry-grass field

      {
        const tentCols = [
          [0.78, 0.22, 0.20], [0.20, 0.42, 0.70], [0.86, 0.78, 0.24],
          [0.30, 0.62, 0.34], [0.70, 0.42, 0.16], [0.46, 0.28, 0.60],
          [0.20, 0.58, 0.58], [0.82, 0.50, 0.62],
        ];
        const rvCols = [[0.90, 0.90, 0.88], [0.94, 0.92, 0.84], [0.86, 0.88, 0.90]];
        let camp = 0;
        along(0.285, 0.395, 15, (k) => {
          for (let row = 0; row < 3; row++) {
            const rowDist = 24 + row * 12;
            const jit = (hash(k * 5 + row * 11) - 0.5) * 5;
            const a = anchor(k, -1, rowDist + jit);
            const bv = [a.r, a.u, a.t];
            const h1 = hash(k * 7 + row * 3);
            if (row === 2 && h1 > 0.4) {
              // RV box, parked lengthwise along the field
              const col = rvCols[Math.floor(hash(k * 13 + row) * rvCols.length) % rvCols.length];
              addBox(out, vadd(a.c, a.u, 1.5), [2.5, 3.0, 8.0], col, bv);
            } else {
              // small gable tent — alternate ridge orientation for variety
              const swap = hash(k * 17 + row * 9) > 0.5;
              const basis = swap ? [a.t, a.u, a.r] : bv;
              const w = 2.6 + hash(k * 19 + row) * 0.8;
              const len_ = 1.8 + hash(k * 23 + row) * 0.7;
              addPrism(out, a.c, [w, 1.7 + hash(k * 29 + row) * 0.5, len_],
                       tentCols[(k + row * 5 + camp) % tentCols.length], basis);
            }
            camp++;
          }
        });
      }

      // Velocity Tower + water tower culled — open Hill Country frame (Top-3 #3).

      const hillAnchors = [
        [0.10, -1, 165, 280, 42, 60, [0.36, 0.44, 0.26]],
        [0.25,  1, 155, 260, 38, 55, [0.38, 0.46, 0.28]],
        [0.40, -1, 170, 300, 44, 65, [0.34, 0.42, 0.24]],
        [0.55,  1, 160, 270, 40, 58, [0.36, 0.44, 0.26]],
        [0.70, -1, 175, 290, 46, 62, [0.38, 0.46, 0.28]],
        [0.85,  1, 150, 260, 38, 55, [0.34, 0.42, 0.24]],
        // Mid ring — second layer adds depth (280–360 m out)
        [0.05, -1, 300, 350, 56, 70, [0.40, 0.48, 0.30]],
        [0.20,  1, 320, 380, 62, 75, [0.42, 0.50, 0.32]],
        [0.35, -1, 310, 360, 58, 72, [0.40, 0.48, 0.30]],
        [0.50,  1, 340, 400, 66, 80, [0.44, 0.52, 0.34]],
        [0.65, -1, 295, 340, 54, 68, [0.40, 0.48, 0.30]],
        [0.80,  1, 315, 370, 60, 74, [0.42, 0.50, 0.32]],
        // Far ring — misty horizon haze (480–560 m out)
        [0.15, -1, 500, 460, 76, 90, [0.44, 0.50, 0.36]],
        [0.45,  1, 520, 480, 80, 95, [0.46, 0.52, 0.38]],
        [0.75, -1, 510, 470, 78, 92, [0.44, 0.50, 0.36]],
      ];
      for (const [sf, side, dist, w, h, d, col] of hillAnchors) {
        backdrop(K(sf), side, dist, [w, h, d], col);
      }

      {
        const hillGrass = [0.40, 0.48, 0.26];
        // Staggered mounds on both sides of the climb — kept close so they read as earthworks
        for (const [sf, side, gapOff] of [
          [0.01, 1, 0], [0.02, -1, 4], [0.035, 1, 0], [0.045, -1, 6],
        ]) {
          const ah = anchor(K(sf), side, 34 + gapOff + hash(K(sf) * 3) * 14);
          addPrism(out, ah.c, [26, 9 + hash(K(sf) * 7) * 5, 44], hillGrass,
                   [ah.t, ah.u, ah.r]);
        }
      }

      // Short, sparse, far skyline so ridgelines + tower read; not a city wall.
      cityFront(0.38, 0.55, -1, 320, {
        minH: 28,
        maxH: 55,
        depth: 16,
        step: 48,
        lit: false,
        palette: [
          [0.52, 0.54, 0.62],
          [0.56, 0.58, 0.64],
          [0.48, 0.50, 0.58],
          [0.60, 0.60, 0.66],
          [0.50, 0.52, 0.60],
        ],
      });

      // Main straight / pit entry approach (right side, back from buildings)
      forestEdge(0.88, 0.98,  1, 22, { density: 0.50, hMin: 7, hMax: 13, col: cedar, col2: oak,   pineFrac: 0.4 });

      // Turn 1 approach — left side treeline behind grandstands
      forestEdge(0.06, 0.16, -1, 32, { density: 0.45, hMin: 8, hMax: 14, col: oak,   col2: cedar, pineFrac: 0.55 });

      // Esses sector — both sides, set back behind the guardrails
      forestEdge(0.16, 0.28, -1, 20, { density: 0.50, hMin: 7, hMax: 12, col: cedar, col2: oak,   pineFrac: 0.45 });
      forestEdge(0.16, 0.28,  1, 20, { density: 0.45, hMin: 6, hMax: 11, col: oak,   col2: cedar, pineFrac: 0.35 });

      // Mid-circuit sector (s≈0.28–0.40, right side — dry Texas scrub)
      forestEdge(0.28, 0.42,  1, 18, { density: 0.35, hMin: 6, hMax: 10, col: [0.22, 0.34, 0.18], col2: [0.26, 0.36, 0.20], pineFrac: 0.30 });

      // Back straight (s≈0.40–0.62, both sides — sparse Texas live oaks)
      forestEdge(0.40, 0.55, -1, 24, { density: 0.45, hMin: 7, hMax: 12, col: oak,   col2: cedar, pineFrac: 0.50 });
      forestEdge(0.40, 0.62,  1, 18, { density: 0.40, hMin: 6, hMax: 11, col: cedar, col2: oak,   pineFrac: 0.40 });

      // T12 hairpin and amphitheatre approach (s≈0.62–0.72)
      forestEdge(0.62, 0.74, -1, 20, { density: 0.45, hMin: 7, hMax: 12, col: oak,   col2: cedar, pineFrac: 0.45 });
      forestEdge(0.72, 0.84, -1, 20, { density: 0.45, hMin: 7, hMax: 12, col: oak,   col2: cedar, pineFrac: 0.45 });

      // Final sweeper sector (s≈0.84–0.96, both sides)
      forestEdge(0.84, 0.96, -1, 18, { density: 0.45, hMin: 7, hMax: 12, col: oak,   col2: cedar, pineFrac: 0.45 });
      forestEdge(0.84, 0.92,  1, 20, { density: 0.35, hMin: 6, hMax: 10, col: cedar, col2: oak,   pineFrac: 0.35 });

      const MESQUITE = [0.34, 0.40, 0.22], MESQ_D = [0.28, 0.34, 0.19];
      for (let i = 0; i < 16; i++) {
        const sf = 0.275 + i * 0.0095;
        const k = K(sf), h1 = hash(k * 37 + i * 5);
        const side = h1 < 0.45 ? 1 : -1;
        // Asymmetric on purpose, and measured rather than guessed. COTA folds
        // back on itself through here: anything past ~50 m to the LEFT lands on
        // the other leg of the lap and the on-track guard drops it outright
        // (six of these were dropped silently before this was probed). So the
        // left-side mesquite sits INSIDE the RV field's first row instead of
        // behind it — which is what a tailgate field looks like anyway, tents
        // pitched around the trees that were already there. The right side is
        // open ground and takes the deeper scatter.
        const dist = (side < 0 ? 15 : 28) + h1 * (side < 0 ? 6 : 24);
        const th = 5.5 + h1 * 3;
        acacia(k, side, dist, th, h1 < 0.5 ? MESQUITE : MESQ_D,
               { spread: th * (1.15 + h1 * 0.4), layers: h1 > 0.6 ? 2 : 1 });
      }

      const LIVE_OAK = [0.26, 0.35, 0.20];
      for (let i = 0; i < 7; i++) {
        const sf = 0.752 + i * 0.008;
        const k = K(sf), h1 = hash(k * 29 + i * 11);
        plane(k, 1, 20 + (i % 2) * 7, 8 + h1 * 3.5, LIVE_OAK,
              { stages: h1 > 0.55 ? 2 : 1, spread: 0.85 + h1 * 0.3 });
      }

      // supportGap 2 on the start line, as Bahrain's: the legs stand on the
      // pit-wall strip. At 4.5 the right leg lands inside the pit complex,
      // which supersedes it, since the pit lane runs beside the start straight.
      const cotaGantry = (s, id, clearance, supportGap = 4.5, startLights = false) => {
        const k = K(s), supportWidth = 0.8, thick = 0.9;
        const ok = overheadSpan({
          id, frac: s, clearance, thickness: thick, depth: 1.4,
          supportGap, supportWidth, startLights,
          span: hw[k] * 2 + supportGap * 2 + supportWidth * 2,
          color: darkSteel, required: true,
        });
        if (!ok) return;
        for (const side of [-1, 1]) {
          const a = anchor(k, side, supportGap + supportWidth / 2);
          const mastH = clearance + thick;
          modelGroup(`${id}-support-${side < 0 ? "left" : "right"}`, {
            center: vadd(a.c, a.u, mastH / 2),
            size: [supportWidth, mastH, 1.4],
            basis: [a.r, a.u, a.t],
          }, (stage) => {
            stage._mat = MAT.METAL;
            addCyl(stage, a.c, supportWidth / 2, mastH, darkSteel, 6, [a.r, a.u, a.t]);
          }, { required: true });
        }
      };
      cotaGantry(0.00, "cota-start-gantry", 7.5, 2, true);   // carries the countdown lamps (js/race/start-lights.js)
      cotaGantry(0.50, "cota-drs-gantry", 7.0);

      // Run-off at COTA's two defining braking zones (T1, T12) is PAVED, not
      // red soil: wide asphalt aprons painted in broad red / white / blue bands
      // across the escape road. Each band is its own draped patch, laid end to
      // end along the corner with 1 m of overlap; groundPatch lifts each patch
      // its own minSep step, so the overlap never shares a plane. The patches
      // are paint only: the driving limit is the barrier record, untouched.
      const paintedRunoff = (s, side, gap, depth, len, bands, id) => {
        const cols = [[0.70, 0.16, 0.14], [0.90, 0.90, 0.92], [0.14, 0.26, 0.52], [0.90, 0.90, 0.92]];
        // K() snaps to a node, so a band pitch that is not a whole number of
        // node steps left bare dirt between bands: snap the pitch to ds and
        // run each band 1 m long so neighbours meet on the outside of a curve.
        const bl = Math.max(1, Math.round(len / bands / ds)) * ds;
        for (let i = 0; i < bands; i++)
          groundPatch(K(s + mFrac(-bl * bands / 2 + bl * (i + 0.5))), side, gap, [depth, 0.16, bl + 1],
                      cols[i % cols.length], { id: `${id}-${i}`, samples: 4 });
      };
      paintedRunoff(0.075, 1, 1.2, 18, 76, 8, "cota-t1-runoff");
      // T12: 4.6 m deep, the strip in front of its TecPro (tyreWall gap 6).
      paintedRunoff(0.63, 1, 1.2, 4.6, 96, 8, "cota-t12-runoff");
      // 2024 track-limits works (motorsport.com, "Resurfaced Austin adds fake
      // gravel, grass…"): the asphalt verge on the INSIDE of T6, T13, T14 and
      // T15 was narrowed 1.5 m and turfed, and T11's exit run-off became a
      // resin-bound gravel insert. Insides from the built tangent turn: T6, T13
      // and T14 are rights (+1), T15 a left (-1); T11 is a left, its exit
      // run-off on the outside (+1).
      const turf = [0.30, 0.52, 0.22];
      for (const [s, side, len, gapT, id] of [
        [0.2326, 1, 44, 1.6, "cota-t6-turf"], [0.6737, 1, 16, 3.0, "cota-t13-turf"],
        [0.6911, 1, 16, 3.0, "cota-t14-turf"], [0.7260, -1, 36, 1.4, "cota-t15-turf"],
      ]) groundPatch(K(s), side, gapT, [1.5, 0.16, len], turf, { id, samples: 3 });
      groundPatch(K(0.4157 + mFrac(30)), 1, 1.2, [10, 0.16, 40], [0.58, 0.52, 0.42],
                  { id: "cota-t11-resin-gravel", samples: 4 });

      fence(0.00, 0.06,  1, 10.3, 3.4, [0.62, 0.64, 0.68]);   // main straight, R
      fence(0.94, 1.00,  1, 10.3, 3.4, [0.62, 0.64, 0.68]);   // run from the last apex to the line, R
      fence(0.46, 0.62, -1, 10.3, 3.4, [0.62, 0.64, 0.68]);   // back straight, L
      fence(0.08, 0.14, -1, 10.3, 3.4, [0.62, 0.64, 0.68]);   // T1-T2 hill descent, L
      wall(0.94, 0.06, -1, 2.2, 1.1, [0.72, 0.73, 0.76], 0.35, 0.08, WRAPS); // pit wall (alt: T1 slope overlaps its slabs)

      guardrail(0.15, 0.28,  1, 4, [0.80, 0.80, 0.82]);    // Esses, R
      guardrail(0.15, 0.28, -1, 4, [0.80, 0.80, 0.82]);    // Esses, L
      guardrail(0.78, 0.90,  1, 4, [0.80, 0.80, 0.82]);    // triple-apex sweeper, R
      guardrail(0.62, 0.70,  1, 5, [0.80, 0.80, 0.82]);    // T12 hairpin exit, R
      // Bare rail through the tight bends: a 12 m board would stick out past it. Each run opens on the next colour.
      const railAds = (gap, side, spans, step) => spans.forEach(([a, b], i) => sponsorHoarding(a, b, side, gap,
        { ...RAIL_ADS, step: step || 12, palette: BOARDS.map((_, j) => BOARDS[(j + (i % 3) * 3) % BOARDS.length]) }));
      railAds(4.15, 1, [[0.16, 0.175], [0.1805, 0.229], [0.236, 0.27]], 8);   // shorter boards through the Esses follow the rail
      railAds(4.15, -1, [[0.16, 0.188], [0.197, 0.2545], [0.2625, 0.27]], 8);
      railAds(4.15, 1, [[0.79, 0.798], [0.804, 0.819], [0.825, 0.89]]);
      railAds(5.15, 1, [[0.665, 0.669], [0.6795, 0.686], [0.694, 0.70]], 8);
      // Main straight, R: 9.4 in front of the two stands (their own barrier stops a car, and the
      // nearest seats start at 9.5); 10.4 between and beyond them, where a car's side reaches 10 m past the edge.
      sponsorHoarding(0.950, 0.956, 1, 9.4, { step: 12, palette: BOARDS });
      sponsorHoarding(0.959, 0.985, 1, 10.4, { step: 12, palette: BOARDS });
      sponsorHoarding(0.987, 0.013, 1, 9.4, { step: 12, palette: BOARDS });
      sponsorHoarding(0.0153, 0.05, 1, 10.4, { step: 12, palette: BOARDS });
      sponsorHoarding(0.50, 0.60, -1, 10.4, { step: 12, palette: BOARDS });   // back straight, past a car's reach (10 m)

      tyreWall(0.058, 0.076,  1, 20, redSteel);            // T1 hairpin outside, past the runoff
      tyreWall(0.61,  0.66,   1, 6, [0.95, 0.85, 0.1]);   // T12 hairpin
      tyreWall(0.30,  0.34,  -1, 6, [0.1, 0.5, 0.9]);     // mid-lap chicane

      billboard(K(0.07), -1, 14, 16, 6, redSteel);
      billboard(K(0.22),  1, 16, 18, 6, cotaBlue);
      billboard(K(0.40), -1, 18, 16, 6, [0.92, 0.5, 0.1]);
      billboard(K(0.50),  1, 18, 18, 6, [0.1, 0.6, 0.35]);
      billboard(K(0.70), -1, 16, 16, 6, redSteel);
      billboard(K(0.885), 1, 22, 16, 6, cotaBlue);

      [0.04, 0.12, 0.20, 0.28, 0.43, 0.58, 0.64, 0.80, 0.90].forEach((s, i) => {
        marshalPost(K(s), (i % 2 ? 1 : -1), 7);
      });

      [50, 100, 150].forEach((m, i) => {
        const km = K(0.085 - m * 0.00018);
        place(km,  1, 9 + i, [1.0, 2.4, 0.4], white);
        const kh = K(0.60  - m * 0.00018);
        place(kh, -1, 9 + i, [1.0, 2.4, 0.4], white);
      });

      [[0.10, -1, 22], [0.50, 1, 24], [0.84, -1, 24]].forEach(([s, side, d]) => {
        cameraTower(K(s), side, d, { h: 15, col: darkSteel });
      });

      const kp = K(0.55), ap = anchor(kp, -1, 72), pb = [ap.r, ap.u, ap.t];
      if (!onTrack(ap.c[0], ap.c[2], 44)) {
        for (let row = -1; row <= 1; row++) {
          for (let col = -2; col <= 2; col++) {
            const c = vadd(vadd(ap.c, ap.t, col * 7), ap.r, row * 5);
            const tint = hash(row * 7 + col * 11);
            const carCol = [0.32 + tint * 0.46, 0.28 + hash(col * 13) * 0.36, 0.30 + hash(row * 17) * 0.40];
            addBox(out, vadd(c, ap.u, 0.7), [2.0, 1.3, 4.0], carCol, pb);
          }
        }
      }

      along(0.94, 0.06, 80, (k) => {
        for (const side of [-1, 1]) {
          const pa = anchor(k, side, 5);
          if (onTrack(pa.c[0], pa.c[2], 1)) continue;
          addCyl(out, pa.c, 0.18, 10, lampPost, 5, [pa.r, pa.u, pa.t]);
          addBox(out, vadd(pa.c, pa.u, 9.5), [0.14, 0.14, 2.8], lampPost, [pa.r, pa.u, pa.t]);
          // Head hangs FROM the arm (arm underside 9.43): at 9.0 its top sat
          // 0.29 m below it, a lamp head floating free (ground-audit).
          addBox(out, vadd(vadd(pa.c, pa.t, -side * 1.2), pa.u, 9.32),
                 [0.6, 0.28, 1.2], lampHead, [pa.r, pa.u, pa.t]);
        }
      });
      // ── Racing Kit paddock furniture (CC0 k_ models, assets/pack; #1618) ──
      // bakedModel is a pure enhancement (false when the pack lacks the id) and
      // carries its own road guard; ids stay string literals so ensureScenery
      // fetches them. Tents behind the paddock, TV camera pods at the big corners.
      for (const s of [0.97, 0.995, 0.02]) bakedModel("k_tentlong", K(s), -1, 90, { scale: 2.4 });
      for (const [s, side] of [[0.0655, 1], [0.4155, 1], [0.6335, 1], [0.7655, 1], [0.9175, 1]])
        bakedModel("k_camera_exclusive", K(s), side, 13, { scale: 3 });
    };
