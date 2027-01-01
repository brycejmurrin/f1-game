/* Apex 26 — SILVERSTONE scenery (data only), split out of js/circuits/silverstone.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["silverstone"] =
  function (api) {
      const { lapBounds, out, MAT, n, ds, pyMin, every, onTrack, hash, pal,
              indexSolid,
              grandstandEx, building, motorhome, hedge: hedgeApi, billboard, mountain, anchor, vadd, addBox, marshalPost, fence, guardrail, tyreWall, addCyl, addCone, addPrism, addFrustum,
              forestEdge, ATM, modelGroup, overheadSpan, groundPatch,
              bleacher, broadleafFall, plane,
              groundedSegments, recordBarrier, circuitKit, landmarkKit,
              signBoard, seat, bankedKerbStrip,
              spectatorHill, cameraTower, sponsorHoarding, bakedModel, along, terrainYAt, groundAt,
              bush } = api;
      // backdrop() seats green hills on groundYAt (road-extrapolated floor at
      // large dist). Silverstone's mountain rings raise real terrain well above
      // that floor, so engine backdrop tops buried up to 6.8 m (ground-audit
      // #3362). Keep a deep skirt at the engine floor (campsites lean on that
      // AABB support chain) but grow the silhouette until the TOP clears the
      // drawn terrain — buried only flags a wholly submerged top.
      const backdrop = (kk, side, dist, sz, col) => {
        const a = anchor(kk, side, dist);
        if (onTrack(a.c[0], a.c[2], sz[0] / 2 + 6)) return;
        const greenDom = col[1] > col[0] && col[1] > col[2] * 1.05;
        if (greenDom) {
          const R = Math.max(sz[0], sz[2]) * 0.5 * (0.92 + hash(kk * 2.3 + side) * 0.2);
          const H = sz[1] * (0.9 + hash(kk * 3.7 + side * 1.3) * 0.35);
          const floor = a.c[1] - 2;                       // engine groundYAt skirt
          let crest = floor + 2 + H;                      // default top (= gy≈floor)
          // Raw on purpose (#7874): crest probes under far backdrops; a missed sample is skipped (744 misses).
          const gy = terrainYAt(a.c[0], a.c[2]);
          if (gy != null) crest = Math.max(crest, gy + H);
          for (let q = 0; q < 4; q++) {
            const sy = terrainYAt(a.c[0] + Math.cos(q * 1.5708) * R * 0.55,
                                  a.c[2] + Math.sin(q * 1.5708) * R * 0.55);
            if (sy != null) crest = Math.max(crest, sy + H * 0.85);
          }
          const hh = Math.max(H + 2, crest - floor);
          const c1 = col, c3 = [col[0] * 0.92, col[1] * 0.94, col[2] * 0.92];
          out._mat = MAT.FOLIAGE;
          addFrustum(out, [a.c[0], floor, a.c[2]], R, R * 0.5, hh * 0.5, c1, 7);
          addCone(out, [a.c[0], floor + hh * 0.5, a.c[2]], R * 0.5, hh * 0.5, c3, 7);
          out._mat = 0;
          return;
        }
        api.backdrop(kk, side, dist, sz, col);
      };
      // place() always sinks 0.8 m — fine for solid props, but a thin pad's TOP
      // ends under the terrain (ground-audit buried). Seat flash strips on the
      // drawn ground so their tops stay visible.
      const flash = (kk, side, dist, sz, col) => {
        const a = anchor(kk, side, dist);
        if (onTrack(a.c[0], a.c[2], sz[0] / 2 + 1.5)) return;
        // Raw on purpose (#7874): an off-ribbon strip keeps the anchor's height (8 misses).
        const gy = terrainYAt(a.c[0], a.c[2]);
        const lift = (gy != null ? gy - a.c[1] : 0) + sz[1] / 2 + 0.03;
        addBox(out, vadd(a.c, a.u, lift), sz, col, [a.r, a.u, a.t]);
      };

      const k = (s) => Math.round(s * n) % n;
      // Footprints the free-standing oaks must stay out of (marquees, barns):
      // [x, z, radius]. oak() is placed by lateral distance alone, and from a
      // neighbouring stretch its canopy grew through a roof.
      const OAK_KEEPOUT = [];
      // Every hedge row's node anchors, binned on a 16 m grid, so the campsite
      // fields can keep their tents and caravans off the hedgerows.
      const HEDGE_GRID = new Map();
      const hedge = (s0, s1, side, gap, h, col) => {
        hedgeApi(s0, s1, side, gap, h, col);
        for (let kk = k(s0); kk <= k(s1); kk++) {
          const c = anchor(kk, side, gap).c, key = Math.floor(c[0] / 16) + "|" + Math.floor(c[2] / 16);
          if (!HEDGE_GRID.has(key)) HEDGE_GRID.set(key, []);
          HEDGE_GRID.get(key).push(c);
        }
        // Understorey: a shrub tuft in front of the row every ~6th node.
        if (gap >= 90) for (let kk = k(s0); kk <= k(s1); kk += 6)
          bush(kk, side, gap - 4.5, hash(kk * 7 + gap) < 0.5 ? [0.13, 0.30, 0.14] : [0.20, 0.36, 0.17]);
      };
      const nearHedge = (c, r) => {
        const gx = Math.floor(c[0] / 16), gz = Math.floor(c[2] / 16);
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
          for (const q of HEDGE_GRID.get((gx + dx) + "|" + (gz + dz)) || [])
            if (Math.hypot(q[0] - c[0], q[2] - c[2]) < r) return true;
        return false;
      };
      const BARN_SITES = [[0.30, -1, 165], [0.62, -1, 170], [0.86, 1, 160]];

      if (circuitKit) {
        circuitKit.hospitality({
          id: "kit:silverstone:wing-hospitality", frac: 0.465,
          side: 1, gap: 76, size: [20, 9, 58], modules: 6,
        });
        // Was gap 92 / frac 0.935: kit seats on groundHeight (road-extrapolated),
        // but the National-straight outer verge rises under the mountain ring and
        // buried seven vehicle boxes up to 5.0 m (ground-audit #3362 / emitBox).
        // Push the yard further out onto flatter airfield apron.
        circuitKit.serviceCompound({
          id: "kit:silverstone:paddock-service", frac: 0.948,
          side: 1, gap: 128, size: [30, 5, 54], vehicles: 10,
        });
        circuitKit.cameraCrane({
          id: "kit:silverstone:camera-crane", frac: 0.30,
          side: -1, gap: 45, size: [6, 16, 6], required: true,
        });
      }

      // 2. British overcast sky + lusher grass (ATM.britishOvercast).
      if (ATM && ATM.britishOvercast) Object.assign(pal, ATM.britishOvercast);
      // Silverstone's run-off is mown grass with tarmac aprons at the fast corners,
      // not the generic bare-earth tan the shared pack carries (survey 2026-10-09).
      pal.runoff = [0.26, 0.36, 0.21];

      const COPSE  = [0.12, 0.36, 0.16];   // dark-green tree copses / hedgerows
      const COPSE2 = [0.16, 0.40, 0.18];   // slightly lighter broadleaf
      const PINEG  = [0.10, 0.30, 0.14];   // conifer needle green
      const WHITE  = [0.92, 0.92, 0.92];
      const RED    = [0.85, 0.15, 0.15];
      const STEEL  = [0.55, 0.56, 0.60];
      const CONC   = [0.74, 0.75, 0.76];
      // Airfield asphalt apron — former runway concrete, slightly lighter than racing line
      const APRON  = [0.38, 0.38, 0.40];   // tarmac run-off apron
      const CROWD_C = [
        [0.52, 0.30, 0.28], [0.28, 0.32, 0.46], [0.62, 0.60, 0.56],
        [0.26, 0.40, 0.30], [0.44, 0.32, 0.42], [0.60, 0.48, 0.30],
        [0.36, 0.38, 0.42], [0.50, 0.46, 0.38],
      ];
      // emissive-window tones (bright warm amber for lit interiors)
      const LIT_WIN = [0.95, 0.82, 0.40];  // warm amber — Wing/tower lit windows
      const LAMP_HEAD = SceneryLamps.lit(LIT_WIN, api.night);
      const LIT_COOL = [0.70, 0.85, 0.95]; // cool blue-white — upper control room
      const GLASS_WING = [0.16, 0.24, 0.32], WING_WHITE = [0.94, 0.95, 0.96];
      // Pit keep peaks at 30.1 m beyond the edge on the Hamilton Straight (a1 ≈
      // lat 38). Facades + wave roof sit just behind that outer wall so
      // modelGroup preflight emits them instead of "superseded by the pit
      // complex" — same reseat pattern as Jerez El Ovni (PR #983).
      const WING_DIST = 50;     // wave-roof mass behind the facade panels (was 31)
      const FACADE_DIST = 38;   // thin glazed face just behind pit keep (≤30.1)
      const PODIUM_DIST = 36;

      // Aerial perspective: the hills and backdrop slabs ignore the fog knob, so the far
      // ones carry their haze in the colour (survey 2026-10-09: crisp toy-like horizon;
      // fogDensityMul 3.6 changed nothing on them).
      const HZ = [0.72, 0.76, 0.82];
      const haze = (c, t) => [c[0] + (HZ[0] - c[0]) * t, c[1] + (HZ[1] - c[1]) * t, c[2] + (HZ[2] - c[2]) * t];

      every(110, (kk) => {
        for (const side of [-1, 1]) {
          backdrop(kk, side, 195 + hash(kk * 6 + side) * 60, [150, 15, 150], haze([0.16, 0.30, 0.16], 0.12));
          backdrop(kk, side, 260 + hash(kk * 9 + side) * 70, [170, 12, 170], haze([0.14, 0.28, 0.15], 0.22));
        }
      });

      // two overlapping rings of low green rises — dense enough to read as a wall
      const { cx, cz, radius: rad } = lapBounds();
      for (const [extra, count, wMin, hMin, hVar, fc, rc] of [
        [270, 20, 180,  9, 6, haze([0.16, 0.36, 0.18], 0.18), haze([0.22, 0.40, 0.22], 0.18)],
        [370, 18, 220, 11, 7, haze([0.14, 0.32, 0.16], 0.38), haze([0.20, 0.36, 0.20], 0.38)],
        [470, 16, 260, 14, 8, haze([0.12, 0.28, 0.14], 0.58), haze([0.18, 0.34, 0.18], 0.58)],
      ]) {
        const ring = rad + extra;
        const span = 2 * Math.PI * ring / count;
        for (let i = 0; i < count; i++) {
          const a = (i / count + hash(i + extra) * 0.05) * 6.2832, h = hash(i * 7 + extra);
          mountain(cx + Math.cos(a) * ring, cz + Math.sin(a) * ring, pyMin,
                   Math.max(wMin + h * 120, span * 1.5), hMin + h * hVar,
                   { snowline: 2, seg: 7, seed: i * 13 + extra, forest: fc, rock: rc });
        }
      }

      hedge(0.60, 0.615, -1, 30, 2.6, COPSE);  // Village/Loop boundary (stops before Village, where it folded)
      hedge(0.86, 0.94, -1, 32, 2.4, COPSE);   // Woodcote infield
      // Maggotts outer enclosure, split around the bend apex: 38 m out on the
      // inside of that turn the anchors bunch to 0.2 m apart (0.105-0.111) and
      // the hedge folded back through itself. End the approach at 0.101,
      // before the last two hedge boxes overlap on the corrected road profile.
      hedge(0.08, 0.101,  1, 38, 2.4, COPSE);
      hedge(0.112, 0.12,  1, 38, 2.4, COPSE);
      hedge(0.34, 0.38,  1, 36, 2.4, COPSE);   // Vale/Club outer
      hedge(0.70, 0.76,  1, 30, 2.4, COPSE);   // Aintree / Wellington
      hedge(0.76, 0.80, -1, 33, 2.4, COPSE);   // Brooklands infield (stops short of the apex, where it folded)
      hedge(0.20, 0.28,  1, 105, 2.4, COPSE);
      hedge(0.18, 0.22, -1, 120, 2.4, COPSE);
      // Outer farmland hedgerow grid — second ring of field strips.
      // This run's frac range (0.02-0.08) covers the Copse bank zone
      // (frac 0.0267, widthM 110) and its old gap of 150 sat beyond
      // terrainOuter (110) on the low side of that camber. anchor()'s
      // off-ribbon fallback there adds bankOffsetAt's curvature-camber lift
      // on top of groundYAt, a term the grounding audit's own closed-form
      // ground query does not replicate — the two disagree by more than the
      // float threshold right at this corner. Pulling the gap inside
      // terrainOuter keeps anchor() on the on-ribbon terrainYAt path, which
      // reads the same rendered terrain the audit does.
      hedge(0.02, 0.08, -1, 95, 2.2, COPSE);
      hedge(0.28, 0.32, -1, 165, 2.2, COPSE);
      hedge(0.48, 0.52, -1, 155, 2.2, COPSE);
      // 160 m out, 0.66-0.689 lies inside the Village/Loop complex: its anchors
      // jumped back and forth (0.1-42 m steps) and the row crossed itself nine
      // times. Only the coherent run past the Loop stays.
      hedge(0.689, 0.70, -1, 160, 2.2, COPSE);
      // Cross-field hedgerows (grid perpendicular lines — deeper farmland patchwork)
      hedge(0.10, 0.20, -1, 150, 2.2, COPSE2);
      hedge(0.42, 0.52, -1, 140, 2.2, COPSE2);
      hedge(0.70, 0.80,  1, 150, 2.2, COPSE2);
      hedge(0.24, 0.34, -1, 160, 2.2, COPSE2);

      forestEdge(0.14, 0.17, -1, 14, { density: 0.8, hMin: 9, hMax: 14, col: COPSE,  col2: COPSE2, pineFrac: 0.1  }); // Chapel/Cheese Copse
      forestEdge(0.61, 0.64,  1, 14, { density: 0.75,hMin: 8, hMax: 13, col: COPSE,  col2: COPSE2, pineFrac: 0.15 }); // Village-side copse
      forestEdge(0.69, 0.71, -1, 13, { density: 0.8, hMin: 9, hMax: 13, col: COPSE,  col2: COPSE2, pineFrac: 0.1  }); // Loop infield copse
      forestEdge(0.77, 0.80,  1, 14, { density: 0.75,hMin: 8, hMax: 13, col: COPSE,  col2: COPSE2, pineFrac: 0.1  }); // Brooklands outer
      forestEdge(0.89, 0.92, -1, 14, { density: 0.7, hMin: 8, hMax: 12, col: COPSE2, col2: COPSE,  pineFrac: 0.2  }); // Woodcote area
      forestEdge(0.34, 0.36,  1, 15, { density: 0.65,hMin: 8, hMax: 12, col: COPSE,  col2: COPSE2, pineFrac: 0.2  }); // Vale outfield copse
      forestEdge(0.57, 0.60, -1, 16, { density: 0.65,hMin: 9, hMax: 13, col: COPSE,  col2: COPSE2, pineFrac: 0.1  }); // Farm curve infield copse
      for (const [s0, s1, side, gap, dens] of [
        [0.048, 0.10, -1, 20, 0.10],  // Copse inside
        [0.02, 0.09,  1, 24, 0.08],   // Copse outfield, past the run-off
        [0.10, 0.18, -1, 24, 0.09],   // Maggotts/Becketts infield
        [0.30, 0.42, -1, 21, 0.10],   // Stowe > Vale infield
        [0.30, 0.42,  1, 30, 0.07],   // Vale/Club outfield, beyond the stands
        [0.52, 0.60,  1, 27, 0.08],   // Abbey/Farm outer
        [0.60, 0.76, -1, 18, 0.12],   // Village > Aintree infield woods
        [0.64, 0.76,  1, 24, 0.09],   // Wellington outer
        [0.76, 0.96,  1, 19, 0.11],   // Brooklands > Woodcote perimeter belt
        [0.80, 0.95, -1, 21, 0.09],   // Luffield infield
      ]) forestEdge(s0, s1, side, gap, { density: dens, hMin: 7, hMax: 12, col: COPSE, col2: COPSE2, pineFrac: 0.25 });

      // Run-off on each corner's OUTSIDE, in the real surface (2023-2025). Authored
      // apex = FIA turn frac - _sceneryShift 0.5233: Copse 0.000, Becketts T11 0.109 /
      // T12 0.137, Chapel 0.189, Stowe 0.334, Vale 0.415, Club 0.458, Abbey 0.547,
      // Village 0.630, Loop 0.653, Brooklands 0.818, Luffield 0.840, Woodcote 0.897.
      // Asphalt: Abbey (gravel lifted after Zhou 2022), Village/Loop, Brooklands,
      // Woodcote, Copse. Gravel: Luffield (T7 trap enlarged), Becketts T11/T12 (gravel
      // replaced tarmac), Chapel left, Stowe and the Club entry right (2024 track-limits
      // gravel). autosport.com/f1/news/silverstone-modifies-turn-1-run-off-in-response-to-scary-zhou-f1-crash/10459917/,
      // autosport.com/f1/news/f1s-austria-track-limits-solution-deployed-at-silverstone-too/10631397/,
      // en.wikipedia.org/wiki/Development_history_of_Silverstone_Circuit.
      // Depth stops in front of the barrier line (tyres 8.2 m, boards 9.5, fence 11.5).
      const GRAVEL = [0.62, 0.57, 0.47];
      const RUNOFF = [
        // id, s, side, surface, length (m)
        ["copse-a", 0.994, -1, APRON, 40], ["copse-b", 0.006, -1, APRON, 40],
        ["becketts-t11", 0.111, -1, GRAVEL, 40], ["becketts-t12", 0.139, 1, GRAVEL, 40],
        ["chapel", 0.190, -1, GRAVEL, 44], ["stowe", 0.338, -1, GRAVEL, 64],
        ["club-entry", 0.424, 1, GRAVEL, 44], ["club", 0.461, -1, APRON, 48],
        ["abbey", 0.552, -1, APRON, 56], ["village", 0.634, -1, APRON, 44],
        ["loop", 0.656, 1, APRON, 40], ["brooklands", 0.821, 1, APRON, 50],
        ["luffield", 0.845, -1, GRAVEL, 50], ["woodcote", 0.900, -1, APRON, 54],
      ];
      for (const [id, s, side, col, len] of RUNOFF)
        groundPatch(k(s), side, 1.5, [5.5, 0.28, len], col, { id: `silverstone-runoff-${id}`, samples: 4 });

      const STAND_LIVS = ["navy", "steel", "alu"];      // the def's standSet rotation
      const SIL_ROOF   = [0.16, 0.30, 0.58];             // shared Silverstone-blue roof
      const SIL_FASCIA = [0.24, 0.38, 0.66];             // shared deeper-blue fascia band
      let standI = 0;
      const nextLiv = () => STAND_LIVS[standI++ % STAND_LIVS.length];
      const stand = (s, side, gap, len, opts) =>
        grandstandEx(s, side, gap, len, null, null,
          Object.assign({ livery: nextLiv(), roofCol: SIL_ROOF, fasciaCol: SIL_FASCIA }, opts));

      // Copse corner — large main straight view
      stand(0.032, 1, 18, 42,  { tiers: 2, roof: "cantilever", suites: true, endWalls: true, pylons: true });
      stand(0.048, 1, 18, 42,  { tiers: 2, roof: "cantilever", endWalls: true });
      // Maggotts/Becketts complex
      stand(0.114, -1, 18, 40, { roof: "truss", endWalls: true });
      stand(0.128, -1, 18, 40, { roof: "truss" });
      // Stowe — large sweeping stand
      stand(0.292, 1, 16, 44,  { tiers: 2, roof: "cantilever", suites: true, endWalls: true, pylons: true });
      stand(0.309, 1, 16, 44,  { tiers: 2, roof: "cantilever", endWalls: true });
      // Club — fast corner seating
      stand(0.392, 1, 12, 46,  { roof: "flat" });
      stand(0.410, 1, 12, 46,  { roof: "truss", endWalls: true });
      // The Loop — hairpin seating (both sides)
      stand(0.66, -1, 14, 44,  { roof: "flat" });
      stand(0.67,  1, 16, 42,  { roof: "cantilever" });
      // Brooklands/Luffield — signature view
      stand(0.843, -1, 14, 44, { tiers: 2, roof: "cantilever", endWalls: true });
      stand(0.858, -1, 14, 44, { roof: "truss" });
      // Abbey (fast) — wide run-off viewing
      stand(0.544, 1, 22, 42,  { roof: "cantilever", endWalls: true });
      stand(0.558, 1, 22, 42,  { roof: "flat" });
      // Maggotts secondary stand (larger complex)
      stand(0.10,  1, 20, 46,  { roof: "cantilever" });
      // Chapel corner — fans favourite viewpoint
      stand(0.17, -1, 20, 46,  { roof: "truss", endWalls: true });

      const M = 1 / 5900;
      for (const [s, side, gap, len, rows] of [
        [0.105, -1, 34, 44, 8], // Maggotts approach
        // +2 m gap: #4967 lengthened outside-of-bend rows; the front tread
        // reached 0.53 m under the Becketts bank (ground-audit buried 3 > 2).
        [0.145,  1, 32, 46, 7], // Becketts exit
        [0.285,  1, 32, 46, 9], // Stowe entry
        [0.325, -1, 26, 46, 7], // Vale
        // +2 m gap: front tread tops were 0.29–0.37 m under the rising
        // Brooklands verge (ground-audit buried 2 @ #3362).
        [0.815, -1, 30, 46, 8], // Brooklands approach
        [0.875, -1, 28, 46, 7], // Luffield/Woodcote
      ]) bleacher(s - len * M / 2, s + len * M / 2, side, gap, {
        rows, rise: 0.70, setback: 0.92, density: 0.66, step: 12,
        frameCol: [0.58, 0.60, 0.64], plankCol: [0.64, 0.65, 0.68],
        crowd: CROWD_C,
      });

      for (const [s, side, gap, len, opts] of [
        [0.020,  1, 14, 46, {}],                            // Copse entry (National straight)
        [0.155, -1, 14, 44, {}],                             // Becketts inner
        [0.345,  1, 14, 62, { tiers: 2, endWalls: true }],   // Vale
        [0.375, -1, 16, 44, {}],                             // Vale inner
        [0.575, -1, 16, 48, {}],                             // Farm curve
        [0.620,  1, 13, 56, { roof: "truss" }],               // Village
        [0.635, -1, 15, 42, {}],                             // Village inner
        [0.715,  1, 14, 50, {}],                             // Aintree
        [0.790, -1, 15, 46, {}],                             // Brooklands entry
        [0.905, -1, 15, 58, { tiers: 2, endWalls: true }],   // Woodcote
        [0.940,  1, 16, 52, {}],                             // National straight (old pits side)
      ]) stand(s, side, gap, len, opts);

      // ── Chapel exit / Hangar Straight (built racing frac ~0.70–0.78) ──────
      // Measured sparse: 0–17 props per 0.02 bucket on the left (vs 300–900
      // elsewhere). The real Hangar Straight has grandstands at Chapel and
      // along the straight; this file's authored frame is racing − 0.524.
      stand(0.186, -1, 15, 56, { tiers: 2, roof: "truss" });
      // The two Hangar Straight stands sit in front of the RAF hangars.
      // Keep their single rakes and use the kit's exposed beam lines.
      stand(0.222, -1, 15, 48, { roof: "truss", suites: true, pylons: true });
      stand(0.246, -1, 15, 44, { roof: "truss", pylons: true, endWalls: true });
      if (circuitKit) {
        circuitKit.hospitality({
          id: "kit:silverstone:hangar-hospitality", frac: 0.204,
          side: -1, gap: 42, size: [16, 8, 40], modules: 4,
        });
      }
      for (let i = 0; i < 7; i++) {
        billboard(k(0.196 + i * 0.006), -1, 6, 8, 3.5,
          [[0.85, 0.16, 0.14], [0.12, 0.36, 0.70], [0.94, 0.76, 0.10]][i % 3]);
      }

      // ── The Wing — wave-3 hero: zig-zag roof + red/white edge trim ──────────
      // Research photo: long low white-grey slab, dark glass band, multi-peak
      // wing roofline with a continuous red/white border on the leading edge.
      // Four bays cover the pit-lane frontage; each bay owns one roof peak so
      // the silhouette reads as the Wing, not a flat slab.
      //
      // Engine pit keep owns the garage strip (keep ≤ 30.1 m). These bays sit
      // BEHIND that keep-out (FACADE_DIST) so they emit as required landmarks
      // instead of being pit-superseded. Always call modelGroup — do not
      // preflight-skip with onTrack (that hides a true reject from diagnostics).
      {
        const wingFracs = [0.455, 0.465, 0.475, 0.485];
        const ROOF_DK = [0.42, 0.44, 0.48];
        const ROOF_LT = [0.88, 0.90, 0.94];
        const SOFFIT  = [0.94, 0.93, 0.90];
        const GLASS_D = [0.10, 0.14, 0.22];
        const F_R = 2;
        const facadeIds = [
          "silverstone-wing-facade-1",
          "silverstone-wing-facade-2",
          "silverstone-wing-facade-3",
          "silverstone-wing-facade-4",
        ];
        for (let i = 0; i < wingFracs.length; i++) {
          const a = anchor(k(wingFracs[i]), 1, FACADE_DIST);
          const b = [a.r, a.u, a.t];
          const ac = (rr, uu, tt) => vadd(vadd(vadd(a.c, a.r, rr), a.u, uu), a.t, tt);
          // Zig-zag: bays 0/2 peak high, 1/3 dip — angular wing silhouette.
          const peakHi = (i % 2 === 0);
          const roofY = peakHi ? 14.8 : 11.2;
          const roofRise = peakHi ? 3.4 : 1.6;
          modelGroup(facadeIds[i], {
            // half-depth 5: FACADE_DIST+F_R-5 = 35 > keep 30.1; short chord
            // avoids the pit-entry curve reject that ate bay 1 at 64 m.
            center: ac(F_R, 8.2, 0), size: [10, 18, 48], basis: b,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            TrackGeom.addBox(stage, ac(F_R, 5.5, 0), [8, 11, 48], [0.86, 0.86, 0.88], b);
            // The Wing's garage level is visible at grazing angles between
            // the active garages. Use recessed-looking screen doors on
            // the concrete, alternating opaque lower leaves and fanlights.
            const panel = (x, y, top, left, right, col) => TrackGeom.emit(stage,
              [ac(x, y, left), ac(x, top, left), ac(x, top, right), ac(x, y, right)], col, a.c);
            for (let j = 0; j < 6; j++) {
              const z = (j - 2.5) * 7.72;
              stage._mat = MAT.METAL;
              panel(-2.04, 0.32, 3.48, z - 3.33, z + 3.33, j & 1 ? ROOF_DK : [0.33, 0.36, 0.42]);
              panel(-2.05, 4.45, 5.06, z - 3.41, z + 3.41, (i + j) % 3 ? GLASS_D : RED);
              stage._mat = MAT.GLASS;
              panel(-2.04, 3.53, 4.34, z - 3.33, z + 3.33, GLASS_D);
              stage._mat = MAT.METAL;
              for (const sign of [-1, 1]) {
                const edge = z + sign * 3.36;
                TrackGeom.emit(stage, [ac(-2.01, 0.28, edge), ac(-2.45, 0.28, edge),
                  ac(-2.45, 5.13, edge), ac(-2.01, 5.13, edge)], ROOF_LT, ac(-2, 0, edge + sign));
              }
            }
            addBox(stage, ac(-2.41, 5.36, 0), [1.01, 0.4, 47.61], SOFFIT, b);
            addBox(stage, ac(-2.87, 5.3, 0), [0.16, 0.21, 47.7], RED, b);
            // Expose the silver mullions on the road face of the dark glass.
            stage._mat = MAT.METAL;
            for (const tOff of [-16, -5, 5, 16]) {
              TrackGeom.addBox(stage, ac(F_R - 4.30, 7.75, tOff),
                [0.34, 4.25, 0.55], SOFFIT, b);
            }
            // Single glass band (was two coplanar sheets — flatCoplanar spots).
            stage._mat = MAT.GLASS;
            TrackGeom.addBox(stage, ac(F_R - 0.2, 7.8, 0), [8.2, 3.8, 46], GLASS_D, b);
            // Stepped zig-zag roof bands — back spine tallest, leading edge thin.
            // Lengths 44/42/40 (not 48): same-length boxes shared ±t end planes
            // with the concrete curtain and each other (coplanar-audit +4 spots).
            stage._mat = MAT.METAL;
            const bands = [
              { rOff:  F_R + 2.85, h: roofRise,       top: roofY + 0.6, len: 44 },
              { rOff:  F_R + 0.5, h: roofRise * 0.65, top: roofY - 0.4, len: 42 },
              { rOff:  F_R - 2.5, h: 0.55,            top: roofY - 1.6, len: 40 },
            ];
            for (const bd of bands) {
              TrackGeom.addBox(stage, ac(bd.rOff, bd.top - bd.h / 2, 0),
                [4.2, bd.h, bd.len], ROOF_LT, b);
            }
            // Cream soffit under the cantilevered leading edge.
            TrackGeom.addBox(stage, ac(F_R - 3.6, roofY - 2.0, 0),
              [2.2, 0.35, 44], SOFFIT, b);
            // Continuous graphite fascia and red return (Ash & Lacy Wing case study).
            TrackGeom.addBox(stage, ac(F_R - 4.63, roofY - 1.48, 0),
              [0.32, 0.82, 43.6], GLASS_D, b);
            TrackGeom.addBox(stage, ac(F_R - 4.78, roofY - 1.81, 0),
              [0.24, 0.22, 43.8], RED, b);
            // Dark roof top surface over the highest band.
            TrackGeom.addBox(stage, ac(F_R + 2.85, roofY + 0.85, 0),
              [4.0, 0.4, 46], ROOF_DK, b);
          }, { required: true });
        }
        // Checkered podium backdrop recessed into the Wing's right bay (photo).
        {
          const a = anchor(k(0.482), 1, PODIUM_DIST);
          if (!onTrack(a.c[0], a.c[2], 12)) {
            const b = [a.r, a.u, a.t];
            modelGroup("silverstone-wing-podium-check", {
              center: vadd(a.c, a.u, 5.5), size: [2.4, 12, 18], basis: b,
            }, (stage) => {
              stage._mat = MAT.FABRIC;
              for (let row = 0; row < 6; row++) {
                for (let col = 0; col < 8; col++) {
                  const chk = ((row + col) % 2 === 0) ? [0.08, 0.08, 0.10] : [0.94, 0.94, 0.92];
                  TrackGeom.addBox(stage,
                    vadd(vadd(vadd(a.c, a.t, -7 + col * 2), a.u, 1.2 + row * 1.6), a.r, 0),
                    [0.35, 1.5, 1.9], chk, b);
                }
              }
            }, { required: true });
          }
        }
      }

      // Hamilton Straight stand faces the Wing from the opposite side.
      // Circuit-credited built aerial (photo year unknown):
      // https://www.grandprix.com/photos/cfb499a3-9c15-409a-89ad-847dec0a233c/aerial-photograph-of-the-silverstone-wing
      // Measured row midpoint: racing .0033358, scenery shift .5232951.
      // The old .46 anchor sat on Club's curve; keep the stand on the straight.
      // standSet rotates "navy" first — pin concrete + light fascia so the
      // 110 m face reads as pale BRDC cladding, not a navy slab (survey 2026-10-09).
      stand(0.48004, -1, 12, 110, { tiers: 3, roof: "cantilever", suites: true,
        endWalls: true, pylons: true, livery: "concrete",
        roofCol: [0.78, 0.80, 0.82], fasciaCol: [0.70, 0.72, 0.76],
        suiteCol: [0.16, 0.20, 0.28] });
      // Tall stepped seating boxes flanking The Wing (research priority).
      stand(0.442, 1, 14, 48, { tiers: 3, roof: "cantilever", endWalls: true, pylons: true });
      stand(0.498, 1, 14, 48, { tiers: 3, roof: "cantilever", endWalls: true, pylons: true });

      // Stand back from the three-tier rear wall at 0.442. The flared cab crossed it at 32 m.
      {
        const tDist = 37;
        const ta = anchor(k(0.44), 1, tDist);
        const b = [ta.r, ta.u, ta.t];
        modelGroup("silverstone-control-tower", {
          center: vadd(ta.c, ta.u, 19.75), size: [7, 39.5, 7], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          TrackGeom.addFrustum(stage, ta.c, 3, 2, 26, [0.82, 0.83, 0.86], 8, b);
          stage._mat = MAT.GLASS;
          TrackGeom.addBox(stage, vadd(ta.c, ta.u, 28.61), [4.4, 0.48, 4.4], LIT_COOL, b);
          stage._mat = MAT.METAL;
          // Tapered airfield control cab. Project the sill over the shaft,
          // rake the corner mullions and carry a red wind lip around the cap.
          addBox(stage, vadd(ta.c, ta.u, 24.52), [6.09, 0.46, 6.09], WING_WHITE, b);
          addBox(stage, vadd(ta.c, ta.u, 27.97), [6.85, 0.41, 6.85], RED, b);
          addBox(stage, vadd(ta.c, ta.u, 28.28), [6.3, 0.26, 6.3], WING_WHITE, b);
          // The glass leans out, so it faces away from the cab's middle, not from the ground.
          const cab = vadd(ta.c, ta.u, 26.26);
          for (let f = 0; f < 4; f++) {
            const r = [ta.r, ta.t, ta.r.map(x => -x), ta.t.map(x => -x)][f];
            const t = [ta.t, ta.r.map(x => -x), ta.t.map(x => -x), ta.r][f];
            const at = (x, h, z) => vadd(vadd(vadd(ta.c, r, x), ta.u, h), t, z);
            stage._mat = MAT.GLASS;
            TrackGeom.emit(stage, [at(2.61, 24.71, -2.61), at(2.61, 24.71, 2.61),
              at(3.09, 27.81, 3.09), at(3.09, 27.81, -3.09)], GLASS_WING, cab);
            stage._mat = MAT.METAL;
            for (const z of [-1, -0.33, 0.33]) {
              const w = 0.095;
              TrackGeom.emit(stage, [at(2.65, 24.71, z * 2.61 - w), at(2.65, 24.71, z * 2.61 + w),
                at(3.13, 27.81, z * 3.09 + w), at(3.13, 27.81, z * 3.09 - w)], WING_WHITE, cab);
            }
          }
          TrackGeom.addCyl(stage, vadd(ta.c, ta.u, 27.9), 0.16, 11, [0.32, 0.32, 0.34], 4, b);
          TrackGeom.addCyl(stage, vadd(ta.c, ta.u, 38.9), 0.28, 0.5, [0.90, 0.20, 0.20], 6, b);
          TrackGeom.addBox(stage, vadd(ta.c, ta.u, 13.5), [4.6, 1.2, 4.6], LIT_WIN, b);
        }, { required: true });
      }

      // flag-mast cluster on the Wing apron
      {
        const a = anchor(k(0.455), 1, 10);
        for (const o of [-30, -10, 10, 30]) {
          addCyl(out, vadd(a.c, a.t, o), 0.14, 14, [0.54, 0.55, 0.60], 5, [a.r, a.u, a.t]);
          // small flag cap coloured alternately
          addBox(out, vadd(vadd(a.c, a.t, o), a.u, 14), [2.4, 1.0, 1.4],
                 o < 0 ? RED : [0.20, 0.38, 0.70], [a.r, a.u, a.t]);
        }
      }

      // low pit-lane wall along the start straight in front of the Wing
      groundedSegments({
        id: "silverstone-pit-wall",
        points: [0.452, 0.4595, 0.467, 0.4745, 0.482, 0.4880, 0.494].map((s) => ({
          k: k(s), side: 1, dist: 4,
        })),
        width: 0.6, height: 1.2, color: CONC,
      });
      recordBarrier(0.452, 0.494, 1, 4);  // strictly inside the pit window (entry engine ~0.969, exit ~0.019)

      // BRDC clubhouse set back (s≈0.48 R) — pale historical building
      building(k(0.48), 1, 28, 22, 9, 20, { kind: "chevron", wall: [0.76, 0.76, 0.72], window: [0.18, 0.24, 0.30] });
      for (let i = 0; i < 4; i++) {
        plane(k(0.470 + i * 0.0042), 1, 21, 12 + (i % 2) * 1.5, COPSE2,
              { stages: 2, spread: 0.8 });
      }

      // ── The Wing building + wave roof (behind the engine's garage block) ──
      // Real Wing (2011, Populous): ~390 m three-storey glazed pit/paddock
      // under a blade-like wave roof. Plinth + glazed storeys sit just behind
      // the garages' rear wall (keep a1 ≈ lat 38); WING_DIST 50 clears the
      // declared [21,…] footprint that 31 still clipped. Four roof crests
      // (zig-zag prisms) with overhanging white blades. The plane-tree row at
      // dist 39 stood here and was removed.
      {
        const a = anchor(k(0.479), 1, WING_DIST), rN = [-a.r[0], -a.r[1], -a.r[2]];
        const b = [a.r, a.u, a.t], L = 128, P = 32, TROUGH = 14.5, RISE = 5;
        const at = (rr, uu, tt) => vadd(vadd(vadd(a.c, a.r, rr), a.u, uu), a.t, tt);
        modelGroup("silverstone-wing-wave-roof", {
          center: at(8.2, 9, 0), size: [21, 24, L + 4], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, at(8.2, 1.5, 0), [16.4, 7, L], [0.86, 0.86, 0.88], b);         // garage-level plinth
          stage._mat = MAT.GLASS;
          addBox(stage, at(8.2, 9.7, 0), [16, 9.8, L - 1], GLASS_WING, b);            // glazed storeys
          stage._mat = MAT.METAL;
          addBox(stage, at(8.2, 9.6, 0), [16.6, 0.5, L + 0.4], [0.90, 0.91, 0.93], b); // floor band
          // Divide the curtain into glazed bays. The corners wrap around
          // the ends, so they remain visible from a low oblique approach.
          for (let t = -60; t <= 60; t += 8)
            addBox(stage, at(0.15, 9.76, t), [0.42, 9.62, 0.32], WING_WHITE, b);
          for (const end of [-1, 1]) {
            for (const r of [0.36, 5.5, 10.9, 16.04])
              addBox(stage, at(r, 9.69, end * 63.58), [0.38, 9.5, 0.4], WING_WHITE, b);
          }
          const graphite = [0.12, 0.15, 0.19];
          addBox(stage, at(-0.16, 14.42, 0), [0.72, 0.48, L - 0.2], graphite, b);
          // Each pair of inclined canopy braces bears on the floor edge.
          const braceLen = Math.hypot(5, 6);
          for (let j = 0; j < L / P; j++) {
            const valley = -L / 2 + j * P;
            for (const s of [-1, 1]) {
              const x = s * 6 / braceLen, y = 5 / braceLen;
              const up = a.u.map((v, i) => v * y + a.t[i] * x);
              const run = a.t.map((v, i) => v * y - a.u[i] * x);
              addBox(stage, at(-0.24, 12.05, valley + 16 + s * 3),
                [0.38, braceLen, 0.46], WING_WHITE, [a.r, up, run]);
            }
          }
          for (let j = 0; j < L / P; j++) {
            const tc = -L / 2 + (j + 0.5) * P;
            // Crest volume: ridge along r, base on the glazing top.
            stage._mat = MAT.CONCRETE;
            addPrism(stage, at(8.2, TROUGH, tc), [P, RISE, 16.2], [0.80, 0.81, 0.84], [a.t, a.u, rN]);
            // Deep graphite gable and a pair of fanned supports span the
            // clerestory between the floor-to-ceiling glass and folded roof.
            stage._mat = MAT.GLASS;
            TrackGeom.emit(stage, [at(0, 14.67, tc - 14.69), at(0, 19.28, tc), at(0, 14.67, tc + 14.69)],
              [0.11, 0.19, 0.26], at(3, 15, tc));
            stage._mat = MAT.METAL;
            for (const sign of [-1, 1]) {
              const length = Math.hypot(4.79, 5.4);
              const axis = a.u.map((v, n) => (v * 4.79 - sign * a.t[n] * 5.4) / length);
              const cross = a.t.map((v, n) => (v * 4.79 + sign * a.u[n] * 5.4) / length);
              addBox(stage, at(-0.22, 16.96, tc + sign * 2.7), [0.46, length, 0.4],
                WING_WHITE, [a.r, axis, cross]);
            }
            // Two blades per crest, lying on the prism slopes, 19 m wide so
            // they overhang front and back like the Wing's canopy.
            stage._mat = MAT.METAL;
            const half = P / 2, len = Math.hypot(half, RISE);
            for (const s of [-1, 1]) {
              // T runs along the slope in +t; N is its outward (upward)
              // normal. (T, N) is (t, u) rotated by ∓θ, so [r, N, T] keeps
              // the handedness of [r, u, t] and the winding stays outward.
              const ct = half / len, cu = RISE / len;
              const mix = (pt, pu) => [a.t[0] * pt + a.u[0] * pu, a.t[1] * pt + a.u[1] * pu, a.t[2] * pt + a.u[2] * pu];
              const T = mix(ct, -s * cu), N = mix(s * cu, ct);
              const mid = vadd(at(7.4, TROUGH + RISE / 2, tc + s * half / 2), N, 0.25);
              addBox(stage, mid, [19 + (s > 0 ? 0.3 : 0), 0.6, len + 0.4], WING_WHITE, [a.r, N, T]);
              // Carry the same dark reveal and red lip up each folded blade.
              const edge = vadd(mid, a.r, -9.45);
              addBox(stage, vadd(edge, N, -0.28), [0.32, 0.86, len + 0.14], graphite, [a.r, N, T]);
              addBox(stage, vadd(vadd(edge, a.r, -0.135), N, 0.19), [0.22, 0.26, len + 0.25], RED, [a.r, N, T]);
            }
          }
          stage._mat = 0;
        }, { required: true });
      }

      // Double-arm floodlight columns — distinctive at circuits (white/silver poles, twin heads)
      {
        // pit straight lamp posts (s 0.44–0.50, right side at dist≈6)
        for (const [sLamp, distLamp] of [
          [0.44, 8], [0.445, 8], [0.45, 8], [0.455, 8], [0.46, 8],
          [0.465, 8], [0.47, 8], [0.475, 8], [0.48, 8], [0.485, 8],
        ]) {
          const la = anchor(k(sLamp), 1, distLamp);
          if (onTrack(la.c[0], la.c[2], 1.2)) continue;
          // lamp column
          addCyl(out, la.c, 0.18, 12, [0.72, 0.74, 0.78], 6, [la.r, la.u, la.t]);
          addBox(out, vadd(la.c, la.u, 11.8), [0.28, 0.28, 5.4], [0.70, 0.72, 0.76], [la.r, la.u, la.t]);
          addBox(out, vadd(vadd(la.c, la.t, -2.2), la.u, 11.6), [1.8, 0.6, 1.0], LAMP_HEAD, [la.r, la.u, la.t]);
          addBox(out, vadd(vadd(la.c, la.t,  2.2), la.u, 11.6), [1.8, 0.6, 1.0], LAMP_HEAD, [la.r, la.u, la.t]);
        }
        // Copse corner lamp posts (s 0.02–0.07, right side)
        for (const [sLamp, distLamp] of [[0.03, 8], [0.05, 8], [0.07, 8]]) {
          const la = anchor(k(sLamp), 1, distLamp);
          if (onTrack(la.c[0], la.c[2], 1.2)) continue;
          addCyl(out, la.c, 0.18, 12, [0.72, 0.74, 0.78], 6, [la.r, la.u, la.t]);
          addBox(out, vadd(la.c, la.u, 11.8), [0.26, 0.26, 4.9], [0.70, 0.72, 0.76], [la.r, la.u, la.t]);
          addBox(out, vadd(vadd(la.c, la.t, -2.0), la.u, 11.6), [1.6, 0.5, 0.9], LAMP_HEAD, [la.r, la.u, la.t]);
          addBox(out, vadd(vadd(la.c, la.t,  2.0), la.u, 11.6), [1.6, 0.5, 0.9], LAMP_HEAD, [la.r, la.u, la.t]);
        }
      }

      // Paddock hall — warmer brick/cream walls (was plain grey slab); Kenney
      // commercial blocks and Racing Kit pit offices dress the yard behind it.
      building(k(0.97), 1, 36, 12, 8, 70, { kind: "hall", wall: [0.78, 0.72, 0.64], window: [0.18, 0.26, 0.34], floor: 4 });
      for (const [s, d, w, h, ln, col] of [
        [0.95, 40, 14, 7, 34, [0.76, 0.76, 0.72]],
        [0.99, 44, 16, 6, 30, [0.72, 0.74, 0.76]],
        [0.92, 38, 12, 6, 26, [0.78, 0.77, 0.73]],
      ]) motorhome(k(s), 1, d, w, h, ln, { wall: col, window: [0.28, 0.32, 0.36] });
      {
        // Paddock Racing Kit modules (#1617 Slice C) — pits / tents / awning
        // replace the retired synthetic industrial / commercial yard.
        // A pit block is a ROW of 5 m kit garages (the kit tiles): one garage
        // blown up x2.6 read as a plain beige block with no door (#3044). An
        // array id is a row centred on s, its scale snapped so a module is a
        // whole number of nodes wide and neighbours abut.
        // MAT.FLAT: the kit is flat-coloured; under the CONCRETE texture its red
        // trim and door read as one gridded slab. rotY turns each module's
        // front (local +z: door, red trim) to its road edge; the default yaw
        // showed the road its blank back.
        const yards = [
          [["k_pitsgarageclosed", "k_pitsgarage", "k_pitsgarageclosed"], 0.93, 1, 78, 1.8],
          [["k_pitsgarage", "k_pitsgarageclosed", "k_pitsgarage"], 0.96, 1, 82, 1.8],
          ["k_pitsoffice", 0.995, 1, 80, 2.6],
          ["k_tentclosedlong", 0.91, 1, 88, 2.4],
          ["k_pitsofficeroof", 0.94, 1, 100, 2.8],
          ["k_tentlong", 0.98, 1, 96, 2.6],
          ["k_grandstandawning", 0.915, -1, 70, 2.4],
        ];
        const pitRow = (ids, s, side, dist, sc) => {
          const row = [].concat(ids), step = Math.max(1, Math.round(5 * sc / ds));
          const scale = row.length > 1 ? step * ds / 5 : sc;
          let placed = 0;
          row.forEach((id, i) => {
            const km = k(s) + (i - (row.length - 1) / 2) * step;
            const a = anchor(km, side, dist), e = anchor(km, side, 0);
            const rotY = a && e ? Math.atan2(e.c[0] - a.c[0], e.c[2] - a.c[2]) : undefined;
            if (bakedModel(id, km, side, dist, { scale, mat: MAT.FLAT, rotY })) placed++;
          });
          return placed > 0;
        };
        for (const [ids, s, side, dist, sc] of yards) {
          if (!pitRow(ids, s, side, dist, sc))
            building(k(s), side, dist, 16, 12, 14,
              { kind: "hall", wall: [0.74, 0.70, 0.64], window: [0.22, 0.26, 0.30], floor: 4 });
        }
        bakedModel("k_bannertowergreen", k(0.945), 1, 90, { scale: 1.8 });
        // Pit-lane offices / garage modules (Racing Kit) — audit-gated below.
        for (const [id, s, side, dist, sc] of [
          ["k_pitsoffice", 0.455, 1, 58, 2.6],
          ["k_pitsofficecorner", 0.468, 1, 62, 2.6],
          [["k_pitsgarage", "k_pitsgarageclosed", "k_pitsgarage"], 0.490, 1, 54, 1.8],
          [["k_pitsgarageclosed", "k_pitsgarage", "k_pitsgarageclosed"], 0.502, 1, 56, 1.8],
        ]) {
          if (!pitRow(id, s, side, dist, sc))
            building(k(s), side, dist, 10, 6, 14,
              { kind: "hall", wall: [0.70, 0.72, 0.74], window: [0.20, 0.28, 0.36], floor: 2 });
        }
      }
      // Kenney Racing Kit (CC0) barriers and pylons on the National runoff.
      along(0.038, 0.05, 4.5, (kk) => {
        bakedModel("k_barrierred", kk, 1, 5.8, { scale: 1.5 });
      });
      along(0.039, 0.049, 6.0, (kk) => {
        bakedModel("k_pylon", kk, 1, 4.6, { scale: 1.3 });
      });
      // marquee / hospitality tents (white prism roofs) in the paddock
      for (const [s, d, tCol] of [
        [0.94, 60, [0.92, 0.93, 0.94]],
        [0.96, 72, [0.90, 0.91, 0.92]],
        [0.98, 64, [0.92, 0.93, 0.94]],
        [0.90, 58, [0.90, 0.91, 0.92]],
        [0.88, 66, [0.88, 0.90, 0.92]],  // extra tent
        [0.86, 54, [0.92, 0.91, 0.90]],  // extra tent
      ]) {
        const a = anchor(k(s), 1, d);
        OAK_KEEPOUT.push([a.c[0], a.c[2], 11.5]);
        // Book the marquee (14 x 18) so the deferred forest belts keep out of it.
        { const hf = (18 / 2 + 2) / (n * ds); indexSolid(s - hf, s + hf, 1, d - 7 - 2, 14 + 4); }
        addBox(out, vadd(a.c, a.u, 1.8), [14, 3.5, 18], tCol, [a.r, a.u, a.t]);
        seat.prism(out, vadd(a.c, a.u, 3.55), [14, 2.6, 18], [0.96, 0.97, 0.98], [a.r, a.u, a.t]);
        // marquee lit interior
        addBox(out, vadd(a.c, a.u, 2.2), [12, 2.8, 16], LIT_WIN, [a.r, a.u, a.t]);
      }

      fence(0.02, 0.08,  1,  9, 4.5, [0.74, 0.76, 0.80]);
      fence(0.28, 0.34,  1, 12, 4.5, [0.74, 0.76, 0.80]);
      fence(0.38, 0.44,  1,  9, 4.5, [0.74, 0.76, 0.80]);
      fence(0.83, 0.90, -1, 10, 4.5, [0.74, 0.76, 0.80]);
      fence(0.53, 0.58,  1, 12, 4.5, [0.74, 0.76, 0.80]);
      fence(0.64, 0.70, -1, 11, 4.5, [0.74, 0.76, 0.80]);  // The Loop

      guardrail(0.05, 0.10,  1, 5, [0.82, 0.82, 0.84]);
      guardrail(0.198, 0.22, -1, 5, [0.82, 0.82, 0.84]);  // starts past the Chapel gravel
      guardrail(0.50, 0.56,  1, 6, [0.82, 0.82, 0.84]);
      guardrail(0.72, 0.78,  1, 5, [0.82, 0.82, 0.84]);  // The Loop exit
      // Belt-fronted tyre barriers on each corner's outside, at the back of the
      // run-off above (they were on the INSIDE at Copse, Stowe, Club and Abbey).
      // Copse, Stowe and Club carry red/white TecPro blocks (permanent-circuit
      // research gallery, claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH): alternate
      // ~12 m runs of each colour; the rest are belt-faced tyre stacks.
      const BLUE = [0.2, 0.4, 0.8], ORANGE = [0.9, 0.6, 0.1];
      const TECPRO = "tecpro";
      for (const [s0, s1, side, col] of [
        [0.990, 0.999, -1, TECPRO], [0.000, 0.012, -1, TECPRO],    // Copse
        [0.105, 0.117, -1, BLUE], [0.133, 0.145, 1, BLUE],         // Becketts T11 / T12
        [0.185, 0.197, 1, ORANGE],                                 // Chapel (left-hander)
        [0.330, 0.348, -1, TECPRO],                                // Stowe
        [0.411, 0.421, 1, BLUE], [0.454, 0.468, -1, TECPRO],       // Vale / Club
        [0.544, 0.560, -1, RED],                                   // Abbey
        [0.627, 0.641, -1, BLUE], [0.648, 0.662, 1, ORANGE],       // Village / Loop
        [0.814, 0.828, 1, RED], [0.837, 0.852, -1, BLUE],          // Brooklands / Luffield
        [0.893, 0.907, -1, ORANGE],                                // Woodcote
      ]) {
        if (col !== TECPRO) { tyreWall(s0, s1, side, 8.2, col); continue; }
        const step = 12 / (n * ds);
        for (let s = s0, i = 0; s < s1 - 1e-6; s += step, i++)
          // Runs end one node short of the next: a shared end node stacks two blocks in one spot.
          tyreWall(s, Math.min(s1, s + step - 1 / n), side, 8.2, i % 2 ? WHITE : RED, { style: "tecpro" });
      }

      // Marshal posts at the FIA's own stations (2025 British GP circuit map,
      // fia.com/system/files/decision-document/2025_british_grand_prix_-_event_notes_-_circuit_map_v2.pdf):
      // post Ma.b stands b-tenths of the way from turn a to turn a+1; side read off
      // the map (the lap runs clockwise, so the infield is +1). Behind the catch fence.
      const TURN_A = [0.5472, 0.5862, 0.6300, 0.6533, 0.6868, 0.8182, 0.8395, 0.8970, 0.9996,
                      1.0913, 1.1091, 1.1372, 1.1632, 1.1885, 1.3336, 1.4151, 1.4274, 1.4575, 1.5472];
      for (const [m, side] of [
        [1, 1], [1.5, -1], [2.4, 1], [3, 1], [3.5, -1], [4.5, 1], [5.2, 1], [5.6, -1], [5.8, 1],
        [6, 1], [7, 1], [7.4, -1], [7.8, -1], [8.2, -1], [8.6, 1], [8.9, 1], [9, -1], [9.7, -1],
        [9.9, -1], [10, -1], [10.5, 1], [12, 1], [13.7, -1], [14.2, 1], [14.5, -1], [14.9, -1],
        [15.2, -1], [15.7, 1], [17.4, -1], [18.1, -1], [18.7, -1],
      ]) {
        const t = Math.floor(m), f = m - t;
        const s = (TURN_A[t - 1] + f * (TURN_A[t] - TURN_A[t - 1])) % 1;
        marshalPost(k(s), side, 13);
      }

      billboard(k(0.04),  1, 20, 12, 4.5, [0.18, 0.52, 0.28]);
      billboard(k(0.40),  1, 20, 14, 5.0, [0.85, 0.28, 0.18]);
      billboard(k(0.66), -1, 18, 12, 4.5, [0.18, 0.38, 0.68]);
      billboard(k(0.85), -1, 20, 14, 5.0, [0.88, 0.52, 0.08]);
      billboard(k(0.13), -1, 22, 12, 4.5, [0.78, 0.18, 0.28]);
      billboard(k(0.55),  1, 14, 14, 5.0, [0.18, 0.38, 0.68]);  // Abbey
      billboard(k(0.54), -1, 14, 14, 5.0, [0.86, 0.28, 0.18]);
      billboard(k(0.30),  1, 22, 14, 5.0, [0.18, 0.38, 0.68]);  // Stowe

      forestEdge(0.14, 0.17,  1, 17, { density: 0.35, hMin: 9, hMax: 15, col: PINEG, col2: COPSE2, pineFrac: 0.6 }); // Maggotts right (pre-Hangar)
      forestEdge(0.29, 0.42,  1, 18, { density: 0.35, hMin: 9, hMax: 15, col: PINEG, col2: COPSE2, pineFrac: 0.6 }); // Stowe right (post-Hangar)
      forestEdge(0.58, 0.68, -1, 15, { density: 0.35, hMin: 9, hMax: 15, col: PINEG, col2: COPSE2, pineFrac: 0.55}); // Abbey/Loop left
      forestEdge(0.78, 0.90, -1, 17, { density: 0.35, hMin: 9, hMax: 15, col: PINEG, col2: COPSE2, pineFrac: 0.6 }); // Luffield left
      forestEdge(0.05, 0.061, -1, 18, { density: 0.3, hMin: 9, hMax: 14, col: PINEG, col2: COPSE2, pineFrac: 0.55}); // Maggotts far side
      forestEdge(0.078, 0.12, -1, 18, { density: 0.3, hMin: 9, hMax: 14, col: PINEG, col2: COPSE2, pineFrac: 0.55});
      forestEdge(0.14, 0.17, -1, 18, { density: 0.4, hMin: 9, hMax: 14, col: COPSE, col2: COPSE2, pineFrac: 0.15 }); // Maggotts outer (pre-Hangar)
      forestEdge(0.71, 0.75,  1, 18, { density: 0.4,  hMin: 9, hMax: 14, col: COPSE, col2: COPSE2, pineFrac: 0.2  }); // Aintree outer copse
      forestEdge(0.35, 0.39, -1, 19, { density: 0.3,  hMin: 9, hMax: 13, col: COPSE, col2: COPSE2, pineFrac: 0.2  }); // Vale outer field copse
      // Very thin Hangar Straight fringe only — silhouette hangars need sky behind them
      // Keep the Hangar airfield horizon open: density .08 still means 8 m
      // trunk spacing; use an explicit sparse 24 m rhythm in these far belts.
      forestEdge(0.18, 0.28,  1, 160, { spacing: 24, density: 0.08, hMin: 7, hMax: 10, col: COPSE, col2: COPSE2, pineFrac: 0.3 });
      forestEdge(0.18, 0.28, -1, 160, { spacing: 24, density: 0.08, hMin: 7, hMax: 10, col: COPSE, col2: COPSE2, pineFrac: 0.3 });

      // Hangar Straight's RAF T2 halls: three long, shallow barrel silhouettes
      // parallel to the old perimeter track. Keep the 8%-density fringe above;
      // open sky around the roofs is more important here than woodland mass.
      // One left-side rank avoids the nearby Stowe/Vale foldback on the right
      // while preserving clear 95–110 m driver-eye silhouettes.
      {
        const T2_OLIVE = [0.34, 0.36, 0.30], T2_OLIVE_D = [0.28, 0.30, 0.26];
        const T2_DOOR  = [0.24, 0.26, 0.23];
        const emitHangar = (stage, a, col) => {
          const W = 35, LEN = 73, EAVE = 7.5, RISE = 3.6;
          const c = a.c, b = [a.r, a.u, a.t];
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(c, a.u, EAVE / 2), [W, EAVE, LEN], col, b);
          stage._mat = MAT.RUST;
          // Seven tangent strips form a shallow segmental barrel.
          const halfW = W / 2;
          const radius = (halfW * halfW + RISE * RISE) / (2 * RISE);
          const centerY = EAVE - (radius - RISE);
          const edgeAng = Math.asin(halfW / radius);
          const bands = 7, thick = 0.38;
          for (let i = 0; i < bands; i++) {
            const a0 = -edgeAng + (2 * edgeAng * i) / bands;
            const a1 = -edgeAng + (2 * edgeAng * (i + 1)) / bands;
            const ang = (a0 + a1) / 2;
            const rr = [
              a.r[0] * Math.cos(ang) - a.u[0] * Math.sin(ang),
              a.r[1] * Math.cos(ang) - a.u[1] * Math.sin(ang),
              a.r[2] * Math.cos(ang) - a.u[2] * Math.sin(ang),
            ];
            const uu = [
              a.r[0] * Math.sin(ang) + a.u[0] * Math.cos(ang),
              a.r[1] * Math.sin(ang) + a.u[1] * Math.cos(ang),
              a.r[2] * Math.sin(ang) + a.u[2] * Math.cos(ang),
            ];
            let roofC = vadd(c, a.r, radius * Math.sin(ang));
            roofC = vadd(roofC, a.u, centerY + radius * Math.cos(ang));
            roofC = vadd(roofC, uu, -thick / 2);
            addBox(stage, roofC,
              [radius * (a1 - a0) + 0.18, thick, LEN + 0.6],
              T2_OLIVE_D, [rr, uu, a.t]);
          }
          // Close the barrel at both ends. Use single faces for the crescent,
          // door leaves and the high daylight strips on the track side.
          const at = (x, y, z) => vadd(vadd(vadd(c, a.r, x), a.u, y), a.t, z);
          const trim = [0.53, 0.55, 0.49], pane = [0.38, 0.49, 0.53];
          stage._mat = MAT.METAL;
          for (const z of [-36.56, 36.56]) {
            const crown = [];
            for (let i = 0; i <= bands; i++) {
              const angle = edgeAng * (2 * i / bands - 1);
              crown.push(at(radius * Math.sin(angle), centerY + radius * Math.cos(angle), z));
            }
            TrackGeom.emit(stage, crown, col, c);
            for (let i = 0; i < 6; i++) {
              const x = i * 5 - 15, face = Math.sign(z) * 36.65;
              TrackGeom.emit(stage, [at(x, 0.14, face), at(x + 4.92, 0.14, face),
                at(x + 4.92, 6.83, face), at(x, 6.83, face)], i % 2 ? T2_DOOR : T2_OLIVE_D, c);
            }
            addBox(stage, at(0, 7.03, Math.sign(z) * 36.85), [34, 0.42, 0.76], trim, b);
            for (const x of [-15, 0, 15])
              addBox(stage, at(x, 3.45, Math.sign(z) * 36.69), [0.31, 6.89, 0.47], trim, b);
          }
          for (let i = 0; i < 8; i++) {
            const z = -36 + 9 * i;
            stage._mat = MAT.GLASS;
            TrackGeom.emit(stage, [at(17.57, 4.4, z + 0.6), at(17.57, 6.4, z + 0.6),
              at(17.57, 6.4, z + 8.4), at(17.57, 4.4, z + 8.4)], pane, c);
          }
          stage._mat = MAT.METAL;
          for (let i = -4; i <= 4; i++)
            addBox(stage, at(17.66, 3.55, 9 * i), [0.48, 7.0, 0.42], T2_DOOR, b);
          addBox(stage, at(17.76, 7.26, 0), [0.56, 0.39, 73.7], trim, b);
          stage._mat = 0;
        };
        const hangarBounds = (a) => ({
          center: vadd(a.c, a.u, (7.5 + 3.6) / 2),
          size: [37, 12.1, 75], basis: [a.r, a.u, a.t],
        });
        {
          const a = anchor(k(0.185), -1, 98);
          modelGroup("silverstone-t2-hangar-west", hangarBounds(a),
            (stage) => emitHangar(stage, a, T2_OLIVE), { required: true });
        }
        {
          const a = anchor(k(0.228), -1, 104);
          modelGroup("silverstone-t2-hangar-centre", hangarBounds(a),
            (stage) => emitHangar(stage, a, T2_OLIVE_D), { required: true });
        }
        {
          const a = anchor(k(0.272), -1, 96);
          modelGroup("silverstone-t2-hangar-east", hangarBounds(a),
            (stage) => emitHangar(stage, a, T2_OLIVE), { required: true });
        }
      }

      for (const [s, side, d, w, h, ln] of [
        [0.50,  1, 145, 24, 5, 34],
        [0.74,  1, 150, 20, 5, 26],
        [0.08,  1, 165, 20, 5, 28],
        [0.62,  1, 160, 18, 5, 24],
        [0.36, -1, 155, 22, 5, 30],
        [0.82,  1, 155, 20, 5, 24],
      ]) {
        const a = anchor(k(s), side, d);
        if (!onTrack(a.c[0], a.c[2], 18)) {
          // Book the yard so the deferred woodland (a nearby carriageway's
          // belt reaches 150 m out on this compact lap) does not grow through it.
          const hf = (ln / 2 + 6) / (n * ds);
          indexSolid(s - hf, s + hf, side, d - w / 2 - 4, w + 8);
          addBox(out, vadd(a.c, a.u, h * 0.4), [w, h * 0.8, ln], [0.56, 0.54, 0.50], [a.r, a.u, a.t]);
          addPrism(out, vadd(a.c, a.u, h * 0.8), [w, h * 0.4, ln], [0.46, 0.44, 0.42], [a.r, a.u, a.t]);
        }
      }

      for (const [s, side] of [[0.04, 1], [0.12, -1], [0.12, 1], [0.30, 1], [0.40, 1], [0.55, 1], [0.66, -1], [0.85, -1]]) {
        flash(k(s), side, 2, [0.5, 0.3, 8], side > 0 ? RED : WHITE);
        flash(k(s), side, 9, [12, 0.1, 14], CONC);
      }
      // Extra kerb at The Wing area
      flash(k(0.45), 1, 2, [0.4, 0.28, 6], RED);
      flash(k(0.45), 1, 8, [11, 0.1, 10], CONC);

      // ── Wave-3 identity kerbs — Copse + Maggotts–Becketts punctuation ─────
      // Red/white rumble strips at the two signature high-speed corners; safer
      // walls off so the apron stays open airfield runoff.
      if (typeof bankedKerbStrip === "function") {
        bankedKerbStrip(0.990, 0.020, -1, { safer: false, step: 3.0 }); // Copse outer (left; right-hander, apex 0.000)
        bankedKerbStrip(0.988, 0.012,  1, { safer: false, step: 3.0 }); // Copse inner (right)
        bankedKerbStrip(0.095, 0.145,  1, { safer: false, step: 3.0 }); // Maggotts–Becketts outer
        bankedKerbStrip(0.100, 0.155, -1, { safer: false, step: 3.0 }); // Maggotts–Becketts inner
      }

      // Northamptonshire wheat-gold field patches — flat airfield infield feel.
      {
        const WHEAT = [0.72, 0.62, 0.28], WHEAT_L = [0.78, 0.68, 0.34];
        for (const [sf, side, dist, w, ln, col] of [
          [0.22, -1, 55, 28, 40, WHEAT],
          [0.25,  1, 62, 32, 48, WHEAT_L],
          [0.58, -1, 48, 26, 36, WHEAT],
          [0.74,  1, 58, 30, 42, WHEAT_L],
          [0.88, -1, 52, 24, 34, WHEAT],
        ]) {
          const a = anchor(k(sf), side, dist);
          if (onTrack(a.c[0], a.c[2], Math.max(w, ln) * 0.45 + 8)) continue;
          // Tiled, each tile seated on the ground under it: one 30 x 40 m slab
          // at the anchor's height sank whole under the rising field (3 buried),
          // and groundPatch only follows the ground ACROSS, not along.
          const NX = 4, NZ = 5, tw = w / NX, tl = ln / NZ;
          for (let ix = 0; ix < NX; ix++) for (let iz = 0; iz < NZ; iz++) {
            const c = vadd(vadd(a.c, a.r, (ix + 0.5) * tw - w / 2), a.t, (iz + 0.5) * tl - ln / 2);
            c[1] = groundAt(c[0], c[2], { fallback: c[1] });
            addBox(out, vadd(c, a.u, -0.01), [tw, 0.22, tl], col, [a.r, a.u, a.t]);
          }
        }
      }

      {
        // The row starts at i = 4 (62 m): boxes at 6-48 m stood 9 m tall on the National straight verge and the paddock hall (36 m) now sits in front of them.
        for (let i = 4; i < 10; i++) {
          const gapStep = 14;
          const dist = 6 + i * gapStep;
          const gb = anchor(k(0.97), 1, dist);
          if (!onTrack(gb.c[0], gb.c[2], 4)) {
            // garage box
            addBox(out, vadd(gb.c, gb.u, 4.5), [10, 9, 15], [0.46, 0.48, 0.50], [gb.r, gb.u, gb.t]);
            // garage door aperture (dark rectangle on track-facing inner face)
            addBox(out, vadd(vadd(gb.c, gb.u, 5), gb.r, -5.2),
                   [0.2, 7, 12], [0.18, 0.18, 0.20], [gb.r, gb.u, gb.t]);
          }
        }
      }

      for (const [s, side, d] of BARN_SITES) {
        const a = anchor(k(s), side, d);
        OAK_KEEPOUT.push([a.c[0], a.c[2], 10]);                       // body 10x16
        const sc = vadd(a.c, a.r, -side * 8);
        OAK_KEEPOUT.push([sc[0], sc[2], 2.6]);                        // silo
      }
      const oak = (kk, side, dist, h, col) => {
        const p = anchor(kk, side, dist).c;
        // Canopy reach ~0.45 h (spread 1.35, three lobes).
        for (const [x, z, r] of OAK_KEEPOUT)
          if (Math.hypot(p[0] - x, p[2] - z) < r + h * 0.45) return;
        broadleafFall(kk, side, dist, h, col,
                      { lobes: 3, spread: 1.35, barkCol: [0.33, 0.30, 0.26] });
      };
      {
        for (let j = 0; j < 4; j++) {
          const kk = (k(0.04) + j) % n;
          oak(kk, 1, 55 + hash(kk * 7 + j) * 25, 11 + hash(kk * 11 + j) * 6, COPSE);
        }
        for (let j = 0; j < 3; j++) {
          const kk = (k(0.06) + j) % n;
          oak(kk, 1, 60 + hash(kk * 9 + j) * 18, 10 + hash(kk * 13 + j) * 5, COPSE);
        }
      }
      for (const [s, side, gap, h, alt] of [
        [0.132,  1, 26, 15, 0], [0.152, -1, 22, 17, 1],   // Chapel / Cheese Copse
        [0.335,  1, 28, 16, 0], [0.362, -1, 24, 14, 1],   // Vale outfield
        [0.588, -1, 25, 17, 0], [0.606,  1, 30, 15, 1],   // Farm curve
        [0.688, -1, 21, 16, 1], [0.704, -1, 32, 18, 0],   // Loop infield wood
        [0.782,  1, 27, 15, 0], [0.912, -1, 24, 16, 1],   // Brooklands / Woodcote
      ]) oak(k(s), side, gap, h, alt ? COPSE2 : COPSE);

      building(k(0.01), 1, 8, 9, 5, 11, { kind: "podium", wall: [0.76, 0.75, 0.70], window: [0.26, 0.30, 0.34] });

      {
        const maggFracs = [0.110, 0.120, 0.130];
        const maggDists = [85, 95, 100];
        const maggH = [12, 14, 13];
        for (let i = 0; i < maggFracs.length; i++) {
          oak(k(maggFracs[i]), 1, maggDists[i], maggH[i], COPSE);
        }
      }

      for (let i = 0; i < 5; i++) {
        const s = 0.80 + i * 0.012;
        oak(k(s), -1, 85 + hash(k(s) * 17) * 20, 11 + hash(k(s) * 19) * 5, [0.16, 0.32, 0.14]);
        oak(k(s), -1, 65 + hash(k(s) * 23) * 25, 10 + hash(k(s) * 29) * 6, [0.14, 0.30, 0.13]);
      }

      // Low sponsors/sector boards on the outer wall beyond pit lane
      for (const [s, col] of [
        [0.49, [0.20, 0.40, 0.72]], [0.51, [0.85, 0.20, 0.20]],
        [0.52, [0.95, 0.75, 0.10]], [0.53, [0.20, 0.40, 0.72]],
      ]) {
        billboard(k(s), -1, 20, 10, 4.0, col);
      }

      function heritageMuseum(kk, side, dist) {
        const w = 32, bodyH = 9, ln = 40;
        const a = anchor(kk, side, dist);
        if (onTrack(a.c[0], a.c[2], Math.max(w, ln) * 0.5 + 6)) return;
        const b = [a.r, a.u, a.t];
        out._mat = MAT.CONCRETE;
        addBox(out, vadd(a.c, a.u, bodyH / 2), [w, bodyH, ln], [0.84, 0.85, 0.86], b);   // re-clad hall
        out._mat = MAT.RUST;
        addCyl(out, vadd(vadd(a.c, a.u, bodyH), a.t, -ln / 2 - 0.2), w / 2, ln,
               [0.58, 0.60, 0.65], 8, [a.r, a.t, a.u]);                                   // original barrel roof, repainted
        // Lift the fascia 0.12 m so it no longer shares a plane with the barrel
        // roof (flatCoplanar 1280 m² heritageMuseum pair, #3362).
        out._mat = MAT.METAL;
        addBox(out, vadd(vadd(a.c, a.u, bodyH * 0.94 + 0.12), a.t, 0), [w + 0.4, 1.1, ln + 0.8], [0.10, 0.20, 0.44], b);
        // Glazed entrance gable + canopy at the trackside end.
        const gable = vadd(vadd(a.c, a.u, bodyH * 0.42), a.t, -(ln / 2 + 0.05));
        out._mat = MAT.GLASS;
        addBox(out, gable, [w * 0.5, bodyH * 0.72, 0.3], [0.16, 0.22, 0.32], b);
        out._mat = MAT.METAL;
        addBox(out, vadd(gable, a.u, bodyH * 0.42), [w * 0.56, 0.5, 3.0], [0.10, 0.20, 0.44], b); // entrance canopy
        // Forecourt sign panel — this reads as a museum now, not an aerodrome.
        addBox(out, vadd(vadd(a.c, a.u, bodyH + 1.3), a.t, ln * 0.28), [7.5, 1.7, 0.3], [0.94, 0.95, 0.96], b);
        out._mat = 0;
      }

      function barn(kk, side, dist) {
        const a = anchor(kk, side, dist);
        if (onTrack(a.c[0], a.c[2], 20)) return;
        const b = [a.r, a.u, a.t];
        // Timber barn, pitched roof, end door and a silo (landmarkKit farm
        // family, #7874 m3); the silo's cone cap stays here (no kit cone).
        if (!landmarkKit || !landmarkKit.barn(out, {
          center: a.c, size: [10, 6, 16], color: [0.52, 0.24, 0.18], basis: b, mat: MAT.WOOD,
          roof: { size: [10.4, 3.4, 16], color: [0.34, 0.20, 0.16], mat: MAT.RUST },
          door: { offset: [0, 3.5, 8.05], size: [4, 4, 0.3], color: [0.30, 0.16, 0.12], mat: MAT.WOOD },
          silo: { offset: [-side * 8, 0, 0], radius: 2.2, height: 9, color: [0.72, 0.72, 0.74], mat: MAT.METAL },
        })) return;
        out._mat = MAT.METAL;
        addCone(out, vadd(vadd(a.c, a.r, -side * 8), a.u, 9), 2.4, 2.2, [0.60, 0.60, 0.62], 10, b);
        out._mat = 0;
      }

      function heritagePlane(kk, side, dist) {
        const a = anchor(kk, side, dist);
        if (onTrack(a.c[0], a.c[2], 16)) return;
        const b = [a.r, a.u, a.t], green = [0.24, 0.32, 0.20], grey = [0.50, 0.52, 0.55];
        const body = vadd(a.c, a.u, 3.4);
        out._mat = MAT.METAL;
        addCyl(out, a.c, 0.5, 3.0, grey, 6, b);                                          // plinth pole
        addBox(out, body, [1.4, 1.4, 9], green, b);                                      // fuselage
        addCone(out, vadd(body, a.t, 4.5), 0.7, 2.2, [0.40, 0.16, 0.14], 6, [a.r, a.t, a.u]); // spinner nose
        addBox(out, body, [12, 0.4, 2.6], green, b);                                     // wings
        addBox(out, vadd(vadd(body, a.t, -3.8), a.u, 1.2), [0.3, 2.4, 1.8], green, b);   // tail fin
        addBox(out, vadd(body, a.t, -3.8), [4, 0.3, 1.4], green, b);                     // tailplane
        out._mat = MAT.GLASS;
        addBox(out, vadd(body, a.u, 1.0), [1.0, 0.7, 2.0], [0.30, 0.42, 0.50], b);       // canopy
        out._mat = 0;
      }

      function startGantryCluster(s) {
        const kb = k(s), L = anchor(kb, -1, 2.4), R = anchor(kb, 1, 2.4);
        const bL = [L.r, L.u, L.t], H = 8;
        overheadSpan({
          id: "silverstone-start-gantry", frac: s, clearance: H,
          thickness: 0.7, depth: 1.4, supportGap: 2, supportWidth: 0.8,
          color: [0.16, 0.17, 0.20], required: true,
        });
        out._mat = MAT.METAL;
        addCyl(out, L.c, 0.4, H, [0.20, 0.21, 0.24], 6, bL);
        addCyl(out, R.c, 0.4, H, [0.20, 0.21, 0.24], 6, [R.r, R.u, R.t]);
        // Beam and lights centre on the road, between the posts (not on the left post).
        const LR = [R.c[0] - L.c[0], R.c[1] - L.c[1], R.c[2] - L.c[2]], beam = vadd(vadd(L.c, LR, 0.5), L.u, H + 0.35);
        TrackGeom.addBox(out, vadd(beam, L.u, -0.75), [Math.hypot(LR[0], LR[2]) + 1, 2.0, 1.2],
                         [0.20, 0.21, 0.24], bL);
        for (let i = 0; i < 5; i++)
          TrackGeom.addBox(out, vadd(vadd(beam, L.u, -1.2), L.r, (i - 2) * 1.6),
                           [0.9, 1.2, 0.9], [0.65, 0.10, 0.10], bL);
        out._mat = 0;
      }

      for (const [s, side, d] of BARN_SITES) barn(k(s), side, d);
      heritageMuseum(k(0.95), 1, 115);
      heritagePlane(k(0.953), 1, 92);
      // Rich start-light gantry cluster spanning the National straight.
      startGantryCluster(0.995);

      groundPatch(k(0.235), 1, 64, [28, 0.16, 190], [0.36, 0.37, 0.38], {
        id: "silverstone-heritage-runway", samples: 8,
      });
      for (const d of [69, 75, 81, 87]) {
        flash(k(0.235), 1, d, [1.4, 0.12, 14], [0.84, 0.84, 0.80]);
      }

      for (const [id, s, side, gap, len] of [
        ["wing",     0.475, 1, 60, 92],   // was gap 44 — now behind the Wing building
        ["paddock",  0.930, 1, 46, 84],
        ["camping",  0.775, 1, 40, 110],
        ["infield",  0.320, -1, 38, 120],
        ["stowe",    0.290,  1, 42, 96],
      ]) groundPatch(k(s), side, gap, [8, 0.12, len], [0.28, 0.29, 0.30], {
        id: `silverstone-service-road-${id}`, samples: 7,
      });

      for (let field = 0; field < 3; field++) {
        const s = field === 2 ? 0.805 : 0.735 + field * 0.045;   // field 3 at 0.825 reached the Luffield loop (11 m)
        const a = anchor(k(s), 1, 56 + field * 12);
        const b = [a.r, a.u, a.t];
        const pitches = [];
        let minUp = 0, maxUp = 5.6;
        for (let i = 0; i < 8; i++) {
          const row = i < 4 ? -1 : 1, slot = i % 4;
          const tent = (i + field) % 3 === 0;
          const c = vadd(vadd(a.c, a.r, row * (9 + hash(field * 31 + i) * 4)),
                         a.t, (slot - 1.5) * 12);
          // Each pitch follows its own patch of field, rather than extending
          // the centre's tilted plane across all eight tents and campers.
          const ground = groundAt(c[0], c[2]);
          if (Number.isFinite(ground)) {
            // Camper floors clear the wheat field tiles and stand on wheels;
            // the tent's fabric skirt remains embedded in the grass.
            const baseY = ground + (tent ? -0.3 : 0.3);
            c[1] = baseY;
          }
          const localUp = (q) => (q[0] - a.c[0]) * a.u[0] + (q[1] - a.c[1]) * a.u[1] + (q[2] - a.c[2]) * a.u[2];
          minUp = Math.min(minUp, localUp(c)); maxUp = Math.max(maxUp, localUp(c) + (tent ? 2.7 : 2.5));
          const wheels = [];
          if (!tent) for (const side of [-1, 1]) for (const along of [-1.8, 1.8]) {
            const wheel = vadd(vadd(vadd(c, a.u, -0.05), a.r, side * 1.6 - 0.09), a.t, along);
            const wheelGround = groundAt(wheel[0], wheel[2]);
            if (Number.isFinite(wheelGround)) wheel[1] = wheelGround + 0.21;
            minUp = Math.min(minUp, localUp(wheel) - 0.3); maxUp = Math.max(maxUp, localUp(wheel) + 0.3);
            wheels.push(wheel);
          }
          pitches.push({ c, i, tent, wheels });
        }
        modelGroup(`silverstone-camping-field-${field + 1}`, {
          center: vadd(a.c, a.u, (minUp + maxUp) / 2),
          size: [54, maxUp - minUp, 58], basis: b,
        }, (stage) => {
          for (const { c, i, tent, wheels } of pitches) {
            if (tent) {
              stage._mat = MAT.FABRIC;
              TrackGeom.addPrism(stage, c, [4.8, 2.7, 6.5],
                                 i % 2 ? [0.78, 0.20, 0.18] : [0.20, 0.38, 0.62], b);
            } else {
              // Two axles, with each tyre entering the grass and its upper
              // shoulder meeting the chassis instead of a floating body box.
              stage._mat = MAT.FLAT;
              for (const wheel of wheels) {
                TrackGeom.addCyl(stage, wheel, 0.3, 0.18, [0.12, 0.13, 0.14], 6, [a.t, a.r, a.u]);
              }
              stage._mat = MAT.METAL;
              TrackGeom.addBox(stage, vadd(c, a.u, 1.25), [3.2, 2.5, 6.8],
                               [0.88, 0.88, 0.84], b);
              stage._mat = MAT.GLASS;
              TrackGeom.addBox(stage, vadd(vadd(c, a.u, 1.45), a.r, -1.62),
                               [0.12, 0.8, 2.2], [0.22, 0.30, 0.36], b);
            }
          }
        });
      }

      const BANK   = [0.34, 0.42, 0.24];   // packed-earth spectator mound
      const BANK2  = [0.20, 0.44, 0.20];   // grassed terrace tread
      const SPONSOR = [
        // Navy, white, red and green, each held for three 12 m panels: the runs already
        // line the lap, and one colour a panel read as confetti (#15316).
        [0.07, 0.16, 0.38], [0.92, 0.92, 0.94], [0.82, 0.11, 0.14], [0.92, 0.92, 0.94], [0.03, 0.36, 0.26],
      ].flatMap((c) => [c, c, c]);

      function marshalBay(id, s, side, gap) {
        const a = anchor(k(s), side, gap), b = [a.r, a.u, a.t];
        modelGroup(`silverstone-marshal-bay-${id}`, {
          center: vadd(a.c, a.u, 2.2), size: [10, 4.4, 22], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          TrackGeom.addBox(stage, vadd(a.c, a.u, 1.3), [5.0, 2.6, 8], [0.80, 0.81, 0.83], b);
          stage._mat = MAT.METAL;
          TrackGeom.addBox(stage, vadd(a.c, a.u, 2.75), [5.6, 0.3, 8.6], [0.95, 0.55, 0.08], b);
          // recovery tractor parked alongside
          const v = vadd(vadd(a.c, a.t, 8), a.r, side * 0.5);
          TrackGeom.addBox(stage, vadd(v, a.u, 1.0), [2.4, 2.0, 5.2], [0.90, 0.62, 0.10], b);
          TrackGeom.addBox(stage, vadd(v, a.u, 2.4), [2.0, 0.9, 2.2], [0.24, 0.28, 0.34], b);
        });
      }

      // Past a car's reach, in front of the gap 11.5 catch fence. The breaks are where a straight board would cut into
      // a tight bend, or stand on another stretch of road's run-off (#15350).
      for (const [s0, s1, side] of [
        [0.97, 0.09,  1], [0.97, 0.09, -1],   // Copse / National straight
        [0.09, 0.18, -1], [0.09, 0.108, 1], [0.1118, 0.18, 1],   // Maggotts > Chapel
        [0.28, 0.35,  1], [0.28, 0.35, -1],   // Stowe > Vale
        [0.36, 0.4235, 1], [0.36, 0.4112, -1], [0.419, 0.43, -1],   // Club
        [0.44, 0.52, -1],                      // pit straight, opposite the Wing
        [0.53, 0.60,  1], [0.53, 0.60, -1],   // Abbey / Farm
        [0.60, 0.6247, 1], [0.6346, 0.72, 1],   // Village / Loop / Aintree
        [0.60, 0.6494, -1], [0.6613, 0.6843, -1], [0.6901, 0.72, -1],
        [0.76, 0.8013, -1], [0.805, 0.8157, -1], [0.8215, 0.86, -1],   // Brooklands / Luffield
        [0.76, 0.8362, 1], [0.842, 0.8568, 1],
        [0.86, 0.96, -1], [0.88, 0.96,  1],   // Woodcote > National
      ]) sponsorHoarding(s0, s1, side, 10.65, { palette: SPONSOR, step: 12 });

      for (const [s0, s1, side] of [
        [0.96, 0.10,  1], [0.96, 0.10, -1],
        [0.09, 0.18, -1], [0.30, 0.35,  1],
        [0.35, 0.43,  1], [0.35, 0.43, -1],
        [0.53, 0.60, -1], [0.60, 0.72,  1],
        [0.60, 0.72, -1], [0.76, 0.86, -1],
        [0.86, 0.96, -1],
      ]) fence(s0, s1, side, 11.5, 5.0, [0.74, 0.76, 0.80]);

      const HILLS = [
        [0.024, 0.042, -1, 20, 3.6],   // Copse infield bank
        [0.068, 0.084,  1, 24, 3.2],   // Copse exit outer
        [0.108, 0.124, -1, 26, 3.4],   // Becketts infield (between the S-bends: on the apex its rows met)
        [0.296, 0.316,  1, 24, 3.8],   // Stowe approach bank (clear of the bend: its inside rows met)
        [0.347, 0.365, -1, 22, 3.4],   // Vale infield
        [0.556, 0.576,  1, 30, 3.6],   // Abbey outer bank
        [0.597, 0.615, -1, 22, 3.4],   // Farm infield
        [0.652, 0.670,  1, 22, 3.6],   // The Loop outer
        [0.726, 0.746, -1, 20, 3.4],   // Aintree / Wellington infield
        [0.796, 0.814,  1, 22, 3.4],   // Brooklands outer
        [0.915, 0.935, -1, 22, 3.4],   // Woodcote infield
      ];
      for (const [s0, s1, side, gap, rise] of HILLS) spectatorHill(s0, s1, side, gap, {
        rows: 3, rise: rise / 3, depth: 3.4, step: 7, density: 0.7,
        grass: BANK2, riser: BANK, crowd: CROWD_C,
      });

      for (const [s, side, gap, h] of [
        [0.045,  1, 22, 11], [0.125, -1, 22, 12], [0.235, 1, 26, 13],
        [0.305,  1, 24, 12], [0.405,  1, 18, 11], [0.475, -1, 20, 13],
        [0.555,  1, 26, 12], [0.665, -1, 20, 11], [0.845, -1, 20, 12],
        [0.915, -1, 22, 11],
      ]) cameraTower(k(s), side, gap, { h, col: STEEL });

      for (const [id, s, side, gap] of [
        ["copse", 0.055, 1, 26], ["becketts", 0.150, -1, 24],
        ["stowe", 0.320, 1, 28], ["club", 0.420, 1, 22],
        ["abbey", 0.575, 1, 30], ["loop", 0.680, -1, 22],
        ["brooklands", 0.795, -1, 24], ["woodcote", 0.895, -1, 24],
      ]) marshalBay(id, s, side, gap);

      // Corner-number boards on each apex's INSIDE (the outside carries the
      // run-off and tyre wall); +1 = a right-hander. Was 150-280 m off at Copse,
      // Stowe and Vale (written against the retired segs frame).
      for (const [s, side, num] of [
        [0.5472, 1, 1], [0.5862, -1, 2], [0.6300, 1, 3], [0.6533, -1, 4], [0.6868, -1, 5],
        [0.8182, -1, 6], [0.8395, 1, 7], [0.8970, 1, 8], [0.9996, 1, 9], [0.0913, -1, 10],
        [0.1091, 1, 11], [0.1372, -1, 12], [0.1632, 1, 13], [0.1885, -1, 14], [0.3336, 1, 15],
        [0.4151, -1, 16], [0.4274, 1, 17], [0.4575, 1, 18],
      ]) signBoard(k(s), side, 7.5, "corner", num);
      // 3-2-1 boards into the real heavy stops: Village, Brooklands, Stowe, Vale.
      for (const [s, side] of [[0.630, -1], [0.818, 1], [0.334, -1], [0.415, 1]])
        for (let i = 3; i >= 1; i--) signBoard(k(s - 0.010 - i * 0.006), side, 8, "braking", i);

      for (const [s, side, d, w, ln, tCol] of [
        [0.505, 1, 30, 12, 16, [0.92, 0.93, 0.94]],
        [0.520, 1, 32, 12, 16, [0.90, 0.91, 0.92]],
        [0.535, 1, 30, 12, 16, [0.92, 0.91, 0.90]],
        [0.800, 1, 34, 12, 16, [0.90, 0.91, 0.92]],
        [0.820, 1, 36, 12, 16, [0.92, 0.93, 0.94]],
        [0.700, 1, 32, 12, 16, [0.90, 0.90, 0.92]],
        [0.160, 1, 36, 12, 16, [0.92, 0.92, 0.93]],
        [0.330, 1, 38, 12, 16, [0.90, 0.92, 0.93]],
      ]) {
        const a = anchor(k(s), side, d), b = [a.r, a.u, a.t];
        if (onTrack(a.c[0], a.c[2], 14)) continue;
        // Book the pitch: the deferred forest belts (gap 18-30) otherwise grow through the roof.
        const hf = (ln / 2 + 4) / (n * ds);
        indexSolid(s - hf, s + hf, side, d - w / 2 - 4, w + 8);
        out._mat = MAT.FABRIC;
        seat.box(out, a.c, [w, 3.2, ln], tCol, b);
        seat.prism(out, vadd(a.c, a.u, 3.2), [w, 2.2, ln], [0.96, 0.97, 0.98], b);
        out._mat = 0;
        addBox(out, vadd(a.c, a.u, 1.7), [w - 1.6, 2.6, ln - 2], LIT_WIN, b);
      }

      for (let [s, side, d, w, h, ln] of [
        [0.060,  1, 30, 6, 3.2, 12], [0.135, -1, 32, 6, 3.2, 10],
        [0.300,  1, 34, 7, 3.4, 14], [0.410,  1, 26, 6, 3.2, 12],
        [0.560,  1, 34, 6, 3.2, 12], [0.670, -1, 26, 6, 3.2, 10],
        [0.810, -1, 30, 7, 3.4, 14], [0.890, -1, 30, 6, 3.2, 12],
        [0.955,  1, 28, 6, 3.2, 12],
      ]) {
        // Stand clear of a spectator bank on the same side: its three 3.4 m
        // rows start at `gap`, and at 0.300 / 0.560 the block sat on the treads.
        const hf = (ln / 2 + 2) / (n * ds);
        for (const [s0, s1, hs, gap] of HILLS)
          if (hs === side && s > s0 - hf && s < s1 + hf) d = Math.max(d, gap + 3 * 3.4 + 1 + w / 2 + 1.5);
        const a = anchor(k(s), side, d), b = [a.r, a.u, a.t];
        if (onTrack(a.c[0], a.c[2], 10)) continue;
        // Book the footprint so the deferred forest belts do not grow through it.
        indexSolid(s - hf, s + hf, side, d - w / 2 - 2, w + 4);
        out._mat = MAT.CONCRETE;
        seat.box(out, a.c, [w, h, ln], [0.80, 0.80, 0.78], b);
        out._mat = MAT.METAL;
        seat.prism(out, vadd(a.c, a.u, h), [w + 0.4, 0.9, ln], [0.46, 0.48, 0.52], b);
        out._mat = 0;
        addBox(out, vadd(vadd(a.c, a.u, h * 0.6), a.r, -side * (w / 2 + 0.05)),
               [0.12, h * 0.4, ln - 3], [0.26, 0.32, 0.38], b);
      }

      {
        const s = 0.375, side = -1;
        groundPatch(k(s), side, 34, [30, 0.14, 30], [0.30, 0.31, 0.33], {
          id: "silverstone-helipad", samples: 6,
        });
        const a = anchor(k(s), side, 46), b = [a.r, a.u, a.t];
        if (!onTrack(a.c[0], a.c[2], 16)) {
          // Lift the H markings just clear of the pad (was 0.22 — tops buried
          // 0.03–0.04 m under rising helipad ground-audit samples).
          for (const [dt, sz] of [[-2.6, [7, 0.06, 1.2]], [2.6, [7, 0.06, 1.2]], [0, [1.2, 0.06, 6]]])
            addBox(out, vadd(vadd(a.c, a.u, 0.32), a.t, dt), sz, [0.92, 0.92, 0.90], b);
          out._mat = MAT.METAL;
          seat.cyl(out, a.c, 0.14, 1.1, [0.30, 0.31, 0.34], 5, b);                       // skid strut
          addBox(out, vadd(a.c, a.u, 1.6), [1.8, 1.5, 6.4], [0.18, 0.30, 0.52], b);      // cabin
          addBox(out, vadd(vadd(a.c, a.u, 1.9), a.t, -5.2), [0.5, 0.5, 4.6], [0.18, 0.30, 0.52], b); // tail boom
          addBox(out, vadd(vadd(a.c, a.u, 2.6), a.t, -7.0), [0.16, 1.6, 0.6], [0.86, 0.86, 0.88], b); // fin
          addBox(out, vadd(a.c, a.u, 2.6), [0.5, 0.5, 0.5], [0.40, 0.42, 0.46], b);      // rotor head
          for (const ang of [0, Math.PI / 2]) {
            const rr = [a.r[0] * Math.cos(ang) + a.t[0] * Math.sin(ang), a.r[1],
                        a.r[2] * Math.cos(ang) + a.t[2] * Math.sin(ang)];
            addBox(out, vadd(a.c, a.u, 2.8), [11, 0.12, 0.5], [0.24, 0.25, 0.28], [rr, a.u, a.t]);
          }
          out._mat = 0;
        }
      }

      for (const [s, side, d] of [[0.385, -1, 30], [0.245, 1, 34]]) {
        const a = anchor(k(s), side, d), b = [a.r, a.u, a.t];
        if (onTrack(a.c[0], a.c[2], 4)) continue;
        out._mat = MAT.METAL;
        seat.cyl(out, vadd(a.c, a.u, -0.4), 0.13, 8.4, [0.72, 0.72, 0.74], 5, b);
        out._mat = MAT.FABRIC;
        addCone(out, vadd(vadd(a.c, a.u, 8.0), a.t, 3.4), 0.85, 3.4,
                [0.95, 0.45, 0.10], 7, [a.r, [-a.t[0], -a.t[1], -a.t[2]], a.u]);
        out._mat = 0;
      }

      // A row of national flags fronting the old pit complex.
      {
        const a = anchor(k(0.965), 1, 22), b = [a.r, a.u, a.t];
        for (let i = -4; i <= 4; i++) {
          const c = vadd(a.c, a.t, i * 7);
          out._mat = MAT.METAL;
          seat.cyl(out, vadd(c, a.u, -0.4), 0.11, 10.4, [0.86, 0.87, 0.90], 5, b);
          out._mat = 0;
          // The cloth's leading edge is sleeved around the mast; the previous
          // 0.20m setback left a visible gap beyond the 0.11m pole radius.
          addBox(out, vadd(vadd(c, a.u, 8.6), a.t, 1.1), [0.08, 1.2, 2.2],
                 SPONSOR[((i + 4) % SPONSOR.length + SPONSOR.length) % SPONSOR.length], b);
        }
      }

      {
        const TENT = [
          [0.82, 0.28, 0.20], [0.20, 0.36, 0.62], [0.86, 0.84, 0.78],
          [0.24, 0.48, 0.28], [0.90, 0.72, 0.20], [0.52, 0.30, 0.56],
        ];
        const VAN  = [0.88, 0.87, 0.83], VAN_D = [0.76, 0.76, 0.74];
        const AWN  = [0.30, 0.34, 0.40];
        for (const [s0, s1, side, gap, rows] of [
          // Gaps are chosen to CLEAR the existing far hedgerows, which sit at
          // 105/120/150/155/160/165 on specific arcs. The first cut put field 2
          // (rows from 152) across the s0.28-0.32 hedge at 165, and field 3
          // (rows from 146) across the s0.48-0.52 hedge at 155 — tents grew
          // straight through both, which is what tripped CI's prop-clipping
          // ratchet (silverstone 19 -> 21 severe). Moved out past them.
          // Gap 192-208, past ALL the authored planting — and indexSolid does
          // NOT let these come closer. Reserving a footprint only steers what
          // is placed AFTERWARDS and consults the index: the deferred generic
          // foliage. Silverstone's clashing treeline is this circuit's own
          // hedge()/forestEdge() calls, made EARLIER in this same scenery()
          // callback, so those trees already exist by the time the campsites
          // book their ground. Tried at 134-152 with the reservation in place:
          // clip 19 -> 21 severe AND coplanar to 14. The reservation below is
          // still worth keeping — it holds the generic scatter off — but the
          // distance is what actually fixes the authored planting.
          [0.055, 0.135,  1, 196, 5],   // Copse / Maggotts side
          [0.300, 0.395, -1, 208, 6],   // Hangar Straight / Stowe — Woodlands
          [0.470, 0.560,  1, 202, 5],   // Vale / Club overflow
          [0.760, 0.860, -1, 192, 5],   // Brooklands / Luffield — Whittlebury
        ]) {
          const span = (s1 - s0 + 1) % 1;
          // Book the whole field before pitching a tent in it: rows step out
          // 11 m each plus the marquee beyond them, and the reservation is
          // measured from the inner face, so the width covers the lot.
          indexSolid(s0, s1, side, gap - 6, rows * 11 + 34);
          const cols = Math.max(8, Math.round(span * n * ds / 12));
          // Column pitch is nominal CENTRELINE arc length, but these fields sit
          // 130-175 m out — and on the inside of a bend the anchors compress
          // far below that, so tents pitched at a fixed 12 m step grew through
          // each other. That is what tripped CI's prop-clipping ratchet
          // (silverstone 19 -> 21 severe); it is the same compression that took
          // Monza's park wall from 8 coplanar spots to 22. Measure the real
          // step and drop a column that lands too close to the one before it.
          let prevC = null;
          // Pitches already taken in this field: [x, z, radius]. The 7 m column
          // check only measures row 0; the outer rows compress further on the
          // inside of a bend and their tents grew through each other.
          const pitched = [];
          const pitch = (pc, r) => {
            for (const [x, z, pr] of pitched) if (Math.hypot(pc[0] - x, pc[2] - z) < r + pr) return false;
            if (nearHedge(pc, r + 2.5)) return false;
            pitched.push([pc[0], pc[2], r]);
            return true;
          };
          for (let c = 0; c < cols; c++) {
            const sf = (s0 + span * (c / cols)) % 1;
            const kk = k(sf);
            const probe = anchor(kk, side, gap);
            if (prevC && Math.hypot(probe.c[0] - prevC[0], probe.c[2] - prevC[2]) < 7) continue;
            prevC = probe.c;
            for (let r = 0; r < rows; r++) {
              const hv = hash(kk * 31 + r * 7 + gap);
              if (hv < 0.18) continue;                    // gaps: lanes and gaps
              const a = anchor(kk, side, gap + r * 11 + (c % 2) * 3.5);
              if (onTrack(a.c[0], a.c[2], 26)) continue;
              const b = [a.r, a.u, a.t];
              // Caravan + awning reach ~4 m from the anchor; a tent half its diagonal.
              if (!pitch(a.c, hv > 0.86 ? 4.2 : 0.5 * Math.hypot(2.2 + hv * 1.6, 2.6 + hv * 2.2))) continue;
              if (hv > 0.86) {
                // Caravan / camper with a pull-out awning beside it.
                addBox(out, vadd(a.c, a.u, 1.35), [2.4, 2.7, 6.2],
                       hv > 0.93 ? VAN_D : VAN, b);
                addBox(out, vadd(a.c, a.u, 2.85), [2.6, 0.3, 6.4], VAN_D, b);
                out._mat = MAT.FABRIC;
                addBox(out, vadd(vadd(a.c, a.r, -2.6), a.u, 2.2),
                       [2.8, 0.18, 4.0], AWN, b);
                out._mat = 0;
              } else {
                // Ridge tent — one prism, the whole point of the budget.
                const w = 2.2 + hv * 1.6, ln = 2.6 + hv * 2.2;
                out._mat = MAT.FABRIC;
                addPrism(out, a.c, [w, 1.5 + hv * 0.7, ln],
                         TENT[Math.floor(hv * 997) % TENT.length], b);
                out._mat = 0;
              }
            }
            // Tall flags carry the campsites above the hedgerow horizon.
            if (hash(kk * 13 + gap) > 0.72) {
              const a = anchor(kk, side, gap - 3);
              if (!onTrack(a.c[0], a.c[2], 22)) {
                const b = [a.r, a.u, a.t];
                addCyl(out, a.c, 0.09, 9.2, [0.80, 0.80, 0.82], 4, b);
                out._mat = MAT.FABRIC;
                addBox(out, vadd(vadd(a.c, a.u, 7.7), a.t, 1.5), [0.08, 1.4, 2.8],
                       TENT[Math.floor(hash(kk * 5) * 997) % TENT.length], b);
                out._mat = 0;
              }
            }
          }
          const mk = k((s0 + span * 0.5) % 1);
          const ma = anchor(mk, side, gap + rows * 11 + 14);
          if (!onTrack(ma.c[0], ma.c[2], 30)) {
            const mb = [ma.r, ma.u, ma.t];
            out._mat = MAT.FABRIC;
            // Seated on the skirt top (1.0 m) — base-anchored, not centred.
            addPrism(out, vadd(ma.c, ma.u, 1.2), [18, 5.8, 30],
                     [0.92, 0.91, 0.87], mb);
            out._mat = 0;
            addBox(out, vadd(ma.c, ma.u, 0.6), [18.4, 1.2, 30.4],
                   [0.84, 0.83, 0.79], mb);
            // Paired event flags flank the marquee and remain legible from
            // the circuit without pulling any occupied row through a hedge.
            for (const [off, col] of [[-19, TENT[0]], [19, TENT[1]]]) {
              const fc = vadd(ma.c, ma.t, off);
              addCyl(out, fc, 0.11, 11.5, [0.80, 0.80, 0.82], 5, mb);
              out._mat = MAT.FABRIC;
              addBox(out, vadd(vadd(fc, ma.u, 9.7), ma.t, 1.8),
                     [0.10, 1.8, 3.4], col, mb);
              out._mat = 0;
            }
          }
        }
      }
      // ── Racing Kit furniture (CC0, assets/pack) — survey 2026-10-09 found Silverstone
      // using 7 of 77 baked models. Every call keeps a procedural fallback or is a pure
      // enhancement (bakedModel returns false when the pack lacks the id). Ids are string
      // literals so ensureScenery fetches them.
      {
        // Floodlit pit straight, opposite the Wing, then the fast-corner exits.
        along(0.440, 0.500, 38, (kk) => { bakedModel("k_lightpostlarge", kk, -1, 7, { scale: 3 }); });
        // No [0.03, 1]: the Copse lamp post above already stands at k(0.03) side 1.
        for (const [s, side] of [[0.095, -1], [0.16, 1], [0.30, -1], [0.34, 1], [0.41, -1],
                                 [0.56, -1], [0.63, 1], [0.68, -1], [0.80, 1], [0.84, 1], [0.90, -1], [0.97, -1]])
          bakedModel("k_lightpostmodern", k(s), side, 9, { scale: 3 });
        // Banner towers punctuating the grandstand ends.
        for (const [s, side, red] of [[0.026, 1, 1], [0.054, 1, 0], [0.286, 1, 1], [0.316, 1, 0],
                                      [0.436, 1, 1], [0.504, 1, 0], [0.838, -1, 1], [0.866, -1, 0]])
          bakedModel(red ? "k_bannertowerred" : "k_bannertowergreen", k(s), side, 16, { scale: 2.4 });
        // TV camera pods at the signature corners.
        for (const [s, side] of [[0.07, 1], [0.13, -1], [0.34, 1], [0.42, 1], [0.58, -1], [0.66, -1], [0.85, -1]])
          bakedModel("k_camera_exclusive", k(s), side, 13, { scale: 3 });
        // Low sponsor boards along the Hangar Straight and the Wellington straight.
        bakedModel("k_tentlong", k(0.47), 1, 90, { scale: 2.4 });
        bakedModel("k_tentlong", k(0.96), -1, 60, { scale: 2.4 });
        bakedModel("k_tentlong", k(0.905), -1, 90, { scale: 2.4 });
        bakedModel("k_tentlong", k(0.49), 1, 78, { scale: 2.4 });  // paddock tent behind the pit garages
        bakedModel("k_tentlong", k(0.62), 1, 60, { scale: 2.4 });
        bakedModel("k_tentlong", k(0.1), 1, 60, { scale: 2.4 });
        bakedModel("k_tentlong", k(0.49), -1, 60, { scale: 2.4 });
        bakedModel("k_radarequipment", k(0.44), 1, 60, { scale: 2.5 });
        bakedModel("k_radarequipment", k(0.236), 1, 52, { scale: 2.5 });
      }
    };

