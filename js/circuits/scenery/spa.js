/* Apex 26 — SPA scenery (data only), split out of js/circuits/spa.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["spa"] =
  function (api) {
      const { K, lapBounds, out, MAT, seat, n, pyMin, hash, every, backdrop, pal,
              addBox, addCyl, addCone, addPrism, addFrustum, addPyramid, vadd, anchor,
              mountain, pine, forestEdge, building, motorhome,
              marshalPost, gantry, fence, guardrail, tyreWall, wall,
              modelGroup, overheadSpan, groundPatch, circuitKit, ATM, onTrack,
              grandstandEx, spectatorHill, broadcastCompound, sponsorHoarding,
              waterSurface, terrainYAt, groundAt, bakedModel, along, foundation } = api;

      // 1. Cool Ardennes atmosphere — grey zenith/horizon/fog; kill alpine sun.
      if (ATM && ATM.dampArdennes) Object.assign(pal, ATM.dampArdennes);
      // Spa's run-off is mown grass, not the bare-earth tan dampArdennes still
      // carries for sky/fog. Must land AFTER the ATM assign — terrain meshes
      // upload before and after this callback, and a mid-build pal.runoff flip
      // made buildSteps diverge from build() (CI sweeps, #1403).
      pal.runoff = [0.20, 0.30, 0.16];

      // The start gantry stands over the REAL line, re-keyed through sl() (the
      // brands_hatch idiom): this file's s = 0 is the scenery origin, and RS()
      // alone put the gantry — and the start lamps it carries — 296 m away.
      const SL = CircuitKit.startFrac(api.def);
      const sl = (f) => (f + SL) % 1;
      gantry(sl(0.0), 7.5, [0.26, 0.28, 0.32]);

      const { cx, cz, radius: rad } = lapBounds();
      const ranges = [
        // near forested wall — wMin/wVar sized so max(w)*0.62 < extra-8 (guard won't fire)
        { extra: 280, wMin: 160, hMin: 38, hVar: 30, wVar: 80, count: 32, phase: 0.0,
          opts: { seg: 7, rough: 0.14, forest: [0.06, 0.18, 0.13], rock: [0.10, 0.26, 0.16], snowline: 2 } },
        // mid forested wall — offset to fill the seams of the near ring
        { extra: 290, wMin: 340, hMin: 73, hVar: 46, wVar: 150, count: 26, phase: 0.5,
          opts: { seg: 7, rough: 0.17, forest: [0.12, 0.26, 0.21], rock: [0.19, 0.34, 0.25], snowline: 2 } },
        // far hazed range — paler damp grey-green (no snow)
        { extra: 450, wMin: 380, hMin: 122, hVar: 58, wVar: 150, count: 22, phase: 0.0,
          opts: { seg: 7, rough: 0.20, forest: [0.22, 0.33, 0.34], rock: [0.30, 0.42, 0.41], snowline: 2 } },
      ];
      for (const rg of ranges) {
        const ring = rad + rg.extra;
        for (let i = 0; i < rg.count; i++) {
          const a = (i + rg.phase + rg.extra * 0.004) / rg.count * 6.2832, h = hash(i * 7 + rg.extra);
          // jitter the radius inward/outward so the wall has depth but never opens a gap
          const rr = ring - rg.wMin * 0.18 + hash(i * 5 + rg.extra) * rg.wMin * 0.30;
          mountain(cx + Math.cos(a) * rr, cz + Math.sin(a) * rr, pyMin,
                   rg.wMin + h * rg.wVar, rg.hMin + h * rg.hVar, Object.assign({
                     profile: "massif", crest: 0.34 + h * 0.56, seed: i * 13 + rg.extra,
                   }, rg.opts));
        }
      }

      every(64, (k) => {
        for (const side of [-1, 1]) {
          // ~100 m of relief: past the ribbon a backdrop settles to the lap's
          // low baseline (build-props.js), so where it lands on ANOTHER leg's
          // hillside its lower frustum can be entirely buried. Let the real
          // hillside supply the silhouette where it reaches the forest crown.
          const dist = 200 + hash(k * 13 + side) * 100, a = anchor(k, side, dist);
          // Raw on purpose: a probe 200-300 m out, past the grid; a miss means no
          // hillside, so groundAt would count 158 (#7874).
          const gy = terrainYAt(a.c[0], a.c[2]);
          const crownBase = api.track.surface.floorY - 2 + 22 * 0.5;
          if (gy != null && gy > crownBase) continue;
          backdrop(k, side, dist, [110, 22, 90], [0.13, 0.30, 0.16]);
        }
      });

      // Pit side (FIA 2026 pit lane drawing): the pits, paddock and race
      // control are on the driver's RIGHT of the main straight, matching
      // def.pit.side; the main-straight grandstands face them from the LEFT.
      const pitSide = SceneryGuards.pitSide(api.track), STAND = -pitSide;

      // Dressing OPEN windows (authored fracs [s0, s1, dMin, dMax] m beyond the
      // edge). Hoisted above the front pine ranks so trackside emitters and the
      // deep Ardennes forest mass share one exclusion map — early every() pines
      // used to ignore it and drove the severe pine×motorhome / pine×crowd clips
      // (clip-audit --why: spa.js motorhomes + spectatorHill vs pine).
      // Frame: authored = racing + 0.0423 (measured from the built centreline).
      const OPEN = {
        "1": [
          [0.975, 1.001, 0, 200], [0.0, 0.070, 0, 200],   // pit lane, garages, paddock (pit side)
          [0.060, 0.116, 0, 80],    // La Source exit stand 0.068, camp
          [0.127, 0.143, 30, 76],   // camp K(0.135)
          [0.136, 0.174, 0, 80],    // Gold-3 row, grass bank, jumbotron, catch fence
          [0.168, 0.214, 0, 72],    // old Eau Rouge road + its own trees
          [0.200, 0.220, 52, 92],   // chalets
          [0.294, 0.306, 50, 82],   // chalet
          [0.555, 0.595, 0, 52],    // Pouhon outside spectator bank
          [0.714, 0.726, 54, 86],   // chalet
          [0.765, 0.800, 0, 26],    // Stavelot run-off
          [0.812, 0.829, 30, 68],   // camp
          [0.838, 0.862, 0, 52],    // concrete stand 0.848, Blanchimont shelter
          [0.886, 0.900, 0, 20],    // Blanchimont camera tower
          [0.897, 0.936, 0, 50],    // Blanchimont terrace, Bus Stop stand
        ],
        "-1": [
          [0.975, 1.001, 0, 200], [0.0, 0.118, 0, 200],   // main-straight stands, old pits, village, brook
          [0.123, 0.147, 0, 76],    // Kemmel terrace, chalet
          [0.170, 0.196, 0, 30],    // Eau Rouge brook, bridge, base wall
          [0.186, 0.218, 0, 36],    // Raidillon terrace (inside bank)
          [0.345, 0.358, 0, 20],    // Les Combes camera tower
          [0.474, 0.488, 34, 72],   // camp
          [0.518, 0.566, 0, 34],    // Pouhon inside bank
          [0.544, 0.556, 48, 78],   // chalet
          [0.558, 0.573, 0, 42],    // recovery bay
          [0.594, 0.607, 0, 42],    // Fagnes terrace
          [0.654, 0.676, 0, 28],    // Fagnes bank
          [0.700, 0.712, 50, 82],   // chalet
          [0.740, 0.782, 30, 86],   // broadcast compound + pads
        ],
      };
      const isOpen = (side, f, dist) => {
        for (const w of OPEN[String(side)]) {
          if (f >= w[0] && f <= w[1] && dist + 4 >= w[2] && dist - 4 <= w[3]) return true;
        }
        return false;
      };

      // Crown clearance for the pine ranks below. pine() guards the tree at
      // h*0.225 from the road edge, but its lowest tier is ~h*0.26 wide (2.7 m
      // at H=12, x1.15 jitter) and the engine's per-primitive road guard
      // (onRoadHit) drops that tier alone when it reaches ANY leg of road —
      // the tiers above it then hang in the air. Spa's Bus Stop doubles back
      // 11.6 m from a pine planted 25 m off the other leg (k≈0.946): tiers
      // 1-3 floated 8-15 m up. Skip a pine whose full crown would be clipped.
      const crownClear = (k, side, dist, h) => {
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], h * 0.32)) return false;
        // ~100 m of relief leaves steep banks where two legs' terrain meets
        // (right of Bruxelles, racing 0.45: 20 m within a crown's width). A
        // pine seated there hangs its crown over the drop (ground-audit
        // unsupported, 25-39 m gaps) — skip a footprint whose ground varies
        // more than a steep-hillside slope across the crown.
        const r = h * 0.3;
        let lo = Infinity, hi = -Infinity;
        for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
          const y = groundAt(a.c[0] + dx, a.c[2] + dz);
          if (y == null) continue;
          if (y < lo) lo = y; if (y > hi) hi = y;
        }
        return !(hi - lo > 2 + r * 0.6);   // a real slope (≲30 %) passes; a cliff does not
      };
      const plantPine = (k, side, dist, h, col, opts) => {
        if (isOpen(side, k / n, dist)) return;
        if (!crownClear(k, side, dist, h)) return;
        pine(k, side, dist, h, col, opts);
      };
      every(44, (k) => {
        for (const side of [-1, 1]) {
          const s = hash(k * 41 + side);
          if (s < 0.26) continue;
          const dist = 8 + s * 20, h = 9 + s * 9;
          plantPine(k, side, dist, h, [0.09 + s * 0.05, 0.30, 0.14]);
          if (s > 0.70)
            plantPine(k, side, dist + 12 + s * 16, h + 3, [0.11 + s * 0.05, 0.28, 0.13]);
        }
      });
      // Fill the sparse stretches: a staggered front-line rank offset from the above.
      every(64, (k) => {
        for (const side of [-1, 1]) {
          const s = hash(k * 67 + side * 5 + 3);
          if (s < 0.58) continue;
          const dist = 6 + s * 10, h = 8 + s * 7;
          plantPine(k, side, dist, h, [0.10 + s * 0.04, 0.31, 0.15]);
        }
      });
      // La Source and the beginning of its descent: the scenery shift maps
      // authored .045–.12 to racing .003–.078. Keep a modest outer-left
      // woodland edge and clear the stand-side foreground.
      every(12, (k) => {
        const s = k / n;
        if (s < 0.045 || s > 0.12) return;
        const side = -1, r = hash(k * 53 + side);
        const dist = 26 + r * 12, h = 8 + r * 8;
        plantPine(k, side, dist, h, [0.08 + r * 0.05, 0.29, 0.15], { sparse: true, tiers: 3 });
      });

      if (circuitKit) {
        circuitKit.pitBuilding({
          id: "kit:spa:pit-building", frac: 0.006, side: pitSide, gap: 9,
          size: [14, 11, 64], garages: 16, required: true,
        });
        // Was gap 45: lattice tower sat on the steep pit apron with 19–23 m
        // unsupported footprints (ground-audit landmark-kit @ racing ≈0.972).
        circuitKit.raceControl({ style: "lattice",
          id: "kit:spa:race-control", frac: 0.014, side: pitSide, gap: 28,
          size: [12, 24, 14], required: true,
        });
      }
      // Paddock motorhomes: was gap 24, which planted them inside the front
      // pine rank (clip-audit 2.13 m pine×motorhome @ racing 0.957). Seat them
      // on the open apron behind the OPEN paddock window.
      // Pit side (+1) since the FIA 2026 pit-lane flip: 8 m deep across the
      // slope (16 m buried 0.5-0.8 m into the rising right-hand bank).
      motorhome(Math.round(n * 0.001) % n, pitSide, 38, 8, 8, 20, { wall: [0.88, 0.89, 0.91], window: [0.30, 0.38, 0.46] });
      motorhome(Math.round(n * 0.006) % n, pitSide, 38, 8, 7, 18, { wall: [0.82, 0.84, 0.88], window: [0.32, 0.40, 0.48] });
      motorhome(Math.round(n * 0.994) % n, pitSide, 38, 8, 7, 18, { wall: [0.86, 0.87, 0.90], window: [0.30, 0.38, 0.46] });
      // Lone weathered old pit building on the original Kemmel straight (s≈0.10, far left).
      building(Math.round(n * 0.10) % n, -1, 40, 14, 9, 44,
        { kind: "chevron", wall: [0.78, 0.76, 0.70], window: [0.36, 0.36, 0.34], floor: 4 });
      broadcastCompound(K(0.755), -1, 45, { vans: 3, dishes: 2, mastH: 9 });

      {
        // Paddock / Kemmel Racing Kit modules (#1617 Slice C) — pits and tents
        // replace the retired synthetic commercial / industrial boxes.
        const pads = [
          ["k_pitsoffice", 0.748, -1, 58, 2.6],
          ["k_pitsgarage", 0.772, -1, 56, 2.6],
          ["k_tentclosedlong", 0.105, -1, 52, 2.4],
          ["k_bannertowerred", 0.018, pitSide, 52, 2.0],
        ];
        for (const [id, s, side, dist, sc] of pads) {
          if (!bakedModel(id, K(s), side, dist, { scale: sc }))
            building(K(s), side, dist, 16, 12, 14,
              { kind: "hall", wall: [0.70, 0.68, 0.64], window: [0.30, 0.32, 0.34], floor: 4 });
        }
      }
      // Jersey barriers on the stand-side verge before La Source (Racing Kit;
      // tyreWall stays). Authored 0.015-0.028 = racing 0.973-0.986: the pit
      // lane runs on the other side there.
      along(0.015, 0.028, 4.5, (k) => {
        bakedModel("k_barrierwhite", k, STAND, 6.2, { scale: 1.5 });
      });
      along(0.016, 0.027, 6.0, (k) => {
        bakedModel("k_pylon", k, STAND, 5.0, { scale: 1.3 });
      });

      const ARD_TIMBER = [0.46, 0.36, 0.26];   // creosote-dark plank
      const ARD_STEEL  = [0.62, 0.64, 0.66];   // galvanised frame
      const ARD_ROOF   = [0.14, 0.24, 0.18];   // dark green painted sheet
      const ARD_FANS = [
        [0.96, 0.44, 0.06], [0.94, 0.50, 0.10], [0.98, 0.56, 0.14], [0.90, 0.40, 0.05],
        [0.84, 0.16, 0.14], [0.90, 0.82, 0.22], [0.16, 0.16, 0.18], [0.88, 0.88, 0.86],
      ];
      function ardennesTerrace(id, k, side, dist, bays, opts) {
        opts = opts || {};
        const rows = opts.rows || 7, pitch = 6.4, len = bays * pitch;
        const fans = opts.fans || ARD_FANS;
        // `roof: false` leaves the terrace open: seen from the chase camera a
        // roofed terrace is a run of dark-green slats and nothing else (the
        // Blanchimont report, 2026-10). `skip` is the empty-seat hash floor.
        const roofed = opts.roof !== false, skip = opts.skip != null ? opts.skip : 0.38;
        const backH = 2.2 + rows * 1.3;
        const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
        const IN = -side;                        // +1 along a.r faces the track
        modelGroup(id, {
          center: vadd(a.c, a.u, (backH + 5.4) / 2),
          size: [15, backH + 5.4, len + 3], basis: b,
        }, (stage) => {
          for (let i = 0; i <= bays; i++) {
            const p = vadd(a.c, a.t, (i - bays / 2) * pitch);
            stage._mat = MAT.METAL;
            seat.cyl(stage, vadd(p, a.r, IN * 5.0), 0.15, 2.2, ARD_STEEL, 5, b);
            seat.cyl(stage, vadd(p, a.r, -IN * 5.0), 0.17, (roofed ? backH + 4.2 : backH + 1.2), ARD_STEEL, 5, b);
            addBox(stage, vadd(p, a.u, backH * 0.45), [10.2, 0.14, 0.14], ARD_STEEL, b);
            if (roofed) addBox(stage, vadd(p, a.u, backH + 2.6), [11.4, 0.16, 0.16], ARD_STEEL, b);
          }
          for (let t = 0; t < rows; t++) {
            const lat = IN * (4.5 - t * 1.26), y = 1.2 + t * 1.3;
            stage._mat = MAT.WOOD;
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y), [1.26, 0.2, len], ARD_TIMBER, b);
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y + 0.2), [0.95, 0.75, len - 1.4],
              (t % 2) ? [0.52, 0.41, 0.30] : [0.44, 0.35, 0.26], b);
            stage._mat = MAT.FABRIC;
            for (let j = 0; j * 0.92 < len - 3; j++) {
              const h2 = hash(k * 29 + t * 71 + j * 37);
              if (h2 < skip) continue;
              seat.box(stage,
                vadd(vadd(vadd(a.c, a.r, lat), a.t, -len / 2 + 1.5 + j * 0.92), a.u, y + 0.9),
                [0.52, 0.95, 0.44], fans[Math.floor(h2 * 71) % fans.length], b);
            }
          }
          stage._mat = MAT.METAL;
          if (roofed) {
            for (let i = 0; i * 1.5 < len; i++) {
              const p = vadd(a.c, a.t, -len / 2 + i * 1.5 + 0.75);
              addBox(stage, vadd(vadd(p, a.r, -IN * 0.4), a.u, backH + 3.3),
                [11.8, 0.24, 0.8], (i % 2) ? ARD_ROOF : [0.18, 0.28, 0.21], b);
            }
            addBox(stage, vadd(vadd(a.c, a.r, IN * 5.5), a.u, backH + 3.0),
              [0.34, 0.34, len], [0.50, 0.52, 0.54], b);
          } else {
            // Open terrace: a galvanised crush rail along the back row instead.
            addBox(stage, vadd(vadd(a.c, a.r, -IN * 5.0), a.u, backH + 1.0),
              [0.12, 0.12, len], ARD_STEEL, b);
          }
          stage._mat = 0;
        });
      }

      const GOLD3 = [0.46, 0.47, 0.50];   // darker concrete — Raidillon Gold 3 mass
      // Main-straight grandstands ~s 0.00–0.02, facing the pits across the road.
      // Gaps 11.5 / 12.5 (were 8): catch fence at 10.3 behind the 9 m run-off
      // (#6007); stagger keeps the two shells from going coplanar on the move.
      grandstandEx(0.00, STAND, 11.5, 52, null, null,
        { livery: "darkSteel", tiers: 3, roof: "cantilever", suites: true, endWalls: true, pylons: true });
      grandstandEx(0.018, STAND, 12.5, 30, null, null,
        { livery: "crimson", roof: "truss", endWalls: true, tiers: 2, h: 10 });
      // Gold 3 Raidillon amphitheatre: dual-bay stand row + jumbotron on the
      // OUTSIDE of the descent into the Eau Rouge compression (authored
      // 0.142-0.17 = racing 0.10-0.13), facing the valley floor (racing ≈0.14)
      // and the Raidillon climb. Was authored 0.068-0.092 = racing 0.026-0.05,
      // the La Source exit, before the elevation fix put the valley where it is.
      // Gaps 14/15 (were 8/9): shell reaches gap+12.5, so 11.5 put the back
      // face into the spectatorHill at 24 (clip-audit SEVERE 1.58 m). Pull the
      // row clear of the 10.3 m fence and keep the hill/jumbotron offset.
      // Lengths 30/20/12 (were 30/32/28). The two downhill bays ride the Eau
      // Rouge grade, so a 32 m shell's axis-aligned box is ~23 m tall and covers
      // the wide2 crest's lap (49% visible, by grandstand). Shorter bays clear
      // that ray; the gaps stay behind the fence.
      for (const [s, gp, len] of [[0.142, 14, 30], [0.154, 15, 20], [0.166, 15, 12]]) {
        grandstandEx(s, 1, gp, len, GOLD3, [0.96, 0.46, 0.08],
          { tiers: 2, roof: "cantilever", pylons: true, roofCol: [0.62, 0.63, 0.66], fasciaCol: GOLD3 });
      }
      ardennesTerrace("spa-terrace-raidillon", K(0.200), -1, 16, 7, { rows: 7 });   // Raidillon inside bank
      {
        // Gold 3 amphitheatre hero: two unmistakable screen bays in one deep
        // fascia mass, high enough to read from the Raidillon climb and Kemmel.
        // Same footprint relative to the stand row as before (gap was 19 with
        // stands at 8/9; now 25 with stands at 14/15).
        const a = anchor(K(0.159), 1, 25), b = [a.r, a.u, a.t];
        const SCREEN = [0.025, 0.035, 0.055], FASCIA = [0.88, 0.52, 0.08];
        const LEG = [0.30, 0.32, 0.34];
        if (foundation) {
          foundation(out, {
            center: a.c, size: [3.4, 32], top: a.c[1] + 0.1,
            basis: b, col: [0.42, 0.43, 0.45], embed: 0.7,
          });
        }
        modelGroup("spa-raidillon-gold-dual-jumbotron", {
          center: vadd(a.c, a.u, 7.2), size: [4.2, 14.4, 37], basis: b,
        }, (stage) => {
          stage._mat = MAT.METAL;
          // Four seated legs — seat.box puts the underside on the plinth/grade.
          for (const z of [-14.5, 14.5]) {
            for (const x of [-0.35, 1.05]) {
              const p = vadd(vadd(a.c, a.t, z), a.r, x);
              seat.box(stage, p, [0.8, 6.0, 0.8], LEG, b);
            }
          }
          addBox(stage, vadd(vadd(a.c, a.r, 0.35), a.u, 9.4),
            [2.8, 8.0, 35], [0.12, 0.14, 0.16], b);
          stage._mat = MAT.GLASS;
          for (const z of [-8.3, 8.3]) {
            addBox(stage, vadd(vadd(vadd(a.c, a.r, -1.10), a.t, z), a.u, 9.4),
              [0.32, 6.5, 14.8], SCREEN, b);
          }
          stage._mat = MAT.METAL;
          addBox(stage, vadd(vadd(a.c, a.r, -1.30), a.u, 9.4),
            [0.38, 7.3, 1.15], FASCIA, b);
          addBox(stage, vadd(vadd(a.c, a.r, -0.05), a.u, 13.1),
            [3.5, 1.35, 37], FASCIA, b);
          addBox(stage, vadd(vadd(a.c, a.r, -0.15), a.u, 5.7),
            [3.4, 0.65, 35.5], [0.60, 0.42, 0.12], b);
          stage._mat = 0;
        }, { required: true });
      }
      // Grass spectator bank climbing the R hillside behind the Gold-3 row.
      // Was five free-standing grey slabs (seat.box, one per anchor, 16-20 m
      // long with 8+ m gaps between them): from the outside they read as
      // disconnected concrete blocks stepped down the hill. spectatorHill walks
      // the arc, so the bank is continuous, carries a standing crowd and
      // indexes its own footprint against the treelines.
      // The relocated bank spans authored .146–.170; the matching OPEN
      // window below keeps the deep forest ranks clear of its footprint.
      // Gap 30.5 (was 24): keeps the ~16.5 m stand-to-hill offset after the
      // Gold-3 row moved to 14 (#6007 clip-audit).
      spectatorHill(0.146, 0.170, 1, 30.5, { rows: 5, rise: 1.5, density: 0.6, step: 6,
        grass: [0.22, 0.36, 0.18], riser: [0.34, 0.33, 0.30] });
      // Just behind the driving limit: at 2.9 on open run-off the car drove through it (#15323).
      sponsorHoarding(0.10, 0.18, -1, 10.13, { h: 1.2, step: 12,
        palette: [[0.93, 0.93, 0.92], [0.03, 0.36, 0.24], [0.82, 0.10, 0.12]].flatMap((c) => [c, c, c]) });
      // Sponsor boards in 36 m one-colour blocks (#15316): Belgian black, yellow and red with white, behind the corner tyres; the forest stretches stay bare.
      {
        const BLK = [0.12, 0.12, 0.13], YEL = [0.97, 0.80, 0.08], RED = [0.82, 0.10, 0.12], WHT = [0.93, 0.93, 0.92], GRN = [0.03, 0.36, 0.24];
        for (const [s0, s1, side, gap, a, b] of [
          [0.064, 0.094, -1, 10.3, YEL, RED],   // T1, outside
          [0.356, 0.386, -1, 10.3, RED, WHT],   // T5, outside
          [0.45, 0.47, -1, 6.6, BLK, YEL],   // T8, outside
          [0.556, 0.608, 1, 10.3, WHT, RED],   // T11, outside
          [0.716, 0.742, -1, 10.3, GRN, WHT],   // T14, outside
          [0.852, 0.904, 1, 9.8, YEL, BLK],   // T16, outside
          [0.972, 0.989, -1, 10.3, RED, YEL],   // T18, outside
        ]) sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, palette: [a, a, a, b, b, b] });
      }
      ardennesTerrace("spa-terrace-kemmel", K(0.135), -1, 14, 6, { rows: 5 });
      // La Source exit stand (authored 0.068 = racing 0.026); was 0.16, where
      // the Gold-3 row now overlooks the Eau Rouge compression.
      // Gap 11.5 (was 8): behind the 10.3 m catch fence (#6007).
      grandstandEx(0.068, 1, 11.5, 30, null, null,
        { livery: "orange", roof: "flat", endWalls: true });
      ardennesTerrace("spa-terrace-fagnes", K(0.60), -1, 16, 6, { rows: 6 });
      // Blanchimont (racing 0.862) outside terrace: open (no slat roof hiding
      // the crowd from the chase camera), longer, and a fuller crowd.
      ardennesTerrace("spa-terrace-busstop", K(0.905), 1, 15, 7, { rows: 6, roof: false, skip: 0.12 });
      // Bus Stop chicane: braking-zone stand facing the final complex.
      // Gap 11.5 (was 8): behind the 10.3 m catch fence (#6007). The cantilever
      // roof's inner edge is ~gap-1, so 11.5 keeps it off the fence; a closer
      // gap would put the slab through it. endWalls off: with them on, the
      // moved bay went coplanar with the 0.848 concrete shell (coplanar-audit
      // 50 m² same-facing pair). Bay at 0.848 stays at 12.
      // Authored 0.923 (was 0.92, ~21 m down the straight). At 0.92 the bay's
      // box sat on the wide crest's ray and the planner left that eye for one
      // that sees 54% of the lap (under the report's 56% floor).
      grandstandEx(0.923, 1, 11.5, 28, null, null, { livery: "steel", roof: "cantilever", pylons: true, endWalls: false });
      grandstandEx(0.848, 1, 12, 36, null, null,
        { livery: "concrete", tiers: 2, roof: "truss" });

      // [s0, s1, side] of the corner run-offs laid further down (RUNOFF).
      const RUNOFF_SPANS = [[0.070, 0.094, -1], [0.190, 0.214, -1], [0.362, 0.382, -1],
        [0.560, 0.608, 1], [0.720, 0.740, -1], [0.850, 0.910, 1], [0.977, 0.996, -1]];
      every(120, (k) => {
        const side = hash(k * 33) < 0.5 ? -1 : 1;
        const f = k / n;
        // Eau Rouge valley wall (authored 0.172–0.192, gap 3.6) shares the
        // ribbon with these 4 m posts — clip-audit 1.20 m marshal×wall @ 0.130.
        if (side === -1 && f >= 0.168 && f <= 0.198) return;
        // Nor on a corner's gravel or run-off (below): the post stands behind it.
        if (RUNOFF_SPANS.some(([s0, s1, sd]) => sd === side && f >= s0 && f <= s1)) return;
        marshalPost(k, side, 4);
      });
      // Extra marshal posts flanking pit entry (s≈0.97).
      marshalPost(Math.round(n * 0.97) % n, -1, 4);
      marshalPost(Math.round(n * 0.97) % n, 1, 4);

      // 3a. Pouhon marshal cluster (s≈0.55 L) — orange-capped posts at the sweeper.
      for (const ds of [-0.010, -0.004, 0.002, 0.008]) {
        marshalPost(K(0.55 + ds), -1, 4.2);
      }

      // Eau Rouge valley floor (authored 0.172-0.192 = racing 0.13-0.15): the
      // thickened base wall, the brook and its service bridge sit at the
      // lowest point of the descent, where the stream really crosses.
      // The wall IS the thickening. Two bare place() slabs (28 m and 24 m) used
      // to sit behind it and read as loose grey blocks in the run-off from the
      // Raidillon side, the same defect the Gold-3 bank below was rebuilt for.
      wall(0.172, 0.192, -1, 3.6, 1.8, [0.55, 0.55, 0.52], 1.2, 0,
        { wraps: [[0.97, 0.80, 0.08], [0.82, 0.10, 0.12]], wrapM: 30, bare: 2 });   // painted blocks on bare concrete (#15316)
      {
        const BROOK = [0.18, 0.28, 0.22];
        // OSM ways 77352254/77352255 locate the culvert at racing fraction
        // 0.132. The open channel exits to the right, across the valley floor.
        waterSurface(K(sl(0.1324)), 1, 13, [2.6, 0.14, 9], BROOK, { id: "spa-eau-rouge-brook-a" });
        waterSurface(K(sl(0.1336)), 1, 22, [2.3, 0.14, 9], BROOK, { id: "spa-eau-rouge-brook-b" });
        waterSurface(K(sl(0.1341)), 1, 32, [2.0, 0.14, 11], BROOK, { id: "spa-eau-rouge-brook-c" });

        // A short concrete service bridge crosses the middle brook strip.
        // The raised deck, paired abutments and rails make the Eau Rouge
        // crossing explicit without inventing an overhead track span.
        const a = anchor(K(sl(0.1336)), 1, 23), b = [a.r, a.u, a.t];
        modelGroup("spa-eau-rouge-brook-crossing", {
          center: vadd(a.c, a.u, 0.9), size: [7.6, 2.2, 4.8], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          for (const x of [-3.1, 3.1]) {
            addBox(stage, vadd(vadd(a.c, a.r, x), a.u, 0.42),
              [1.0, 0.84, 4.4], [0.48, 0.49, 0.47], b);
          }
          addBox(stage, vadd(a.c, a.u, 0.94),
            [7.5, 0.42, 4.2], [0.60, 0.61, 0.58], b);
          stage._mat = MAT.METAL;
          for (const z of [-1.95, 1.95]) {
            addBox(stage, vadd(vadd(a.c, a.t, z), a.u, 1.38),
              [7.5, 0.13, 0.13], [0.72, 0.73, 0.70], b);
            for (const x of [-3.2, 0, 3.2]) {
              addBox(stage, vadd(vadd(vadd(a.c, a.r, x), a.t, z), a.u, 1.0),
                [0.13, 1.25, 0.13], [0.62, 0.63, 0.61], b);
            }
          }
          stage._mat = 0;
        }, { required: true });
      }

      // 3b. Paul Frère inside (authored 0.75-0.81 R): Armco against the treeline.
      // The run-off and tyre wall that stood here were on the INSIDE of the
      // right-handers; Stavelot's gravel and wall are now on the outside (below).
      guardrail(0.748, 0.800, 1, 3.5, [0.84, 0.85, 0.88]);   // ends where the Blanchimont rail starts: the two overlapped 10 cm apart (#15321)

      // Keep the original floor unless the uphill part of this footprint
      // reaches above it. Account for the building's tilted local floor,
      // rather than seating a whole unit on one downhill terrain sample.
      function footprintFloor(base, b, w, d, feet) {
        const floor = base.slice();
        for (const x of [-w / 2, 0, w / 2]) for (const z of [-d / 2, 0, d / 2]) {
          const p = vadd(vadd(base, b[0], x), b[2], z);
          const gy = groundAt(p[0], p[2]);
          if (gy != null) {
            floor[1] = Math.max(floor[1], gy - b[0][1] * x - b[2][1] * z + 0.02);
            if (feet) feet.low = Math.min(feet.low, gy);
          }
        }
        return floor;
      }

      // Bound the same world-Y support box foundation() emits, including its
      // embedded foot. A tilted basis moves that box along the local tangent.
      function foundationBounds(c, b, size, top) {
        let low = Infinity;
        for (const x of [-0.5, 0, 0.5]) for (const z of [-0.5, 0, 0.5]) {
          const wx = c[0] + b[0][0] * x * size[0] + b[2][0] * z * size[1];
          const wz = c[2] + b[0][2] * x * size[0] + b[2][2] * z * size[1];
          const gy = groundAt(wx, wz);
          if (gy != null) low = Math.min(low, gy);
        }
        const h = top - low + 0.6;
        return Number.isFinite(low) && h > 0.05
          ? { center: [c[0], low - 0.6 + h / 2, c[2]], size: [size[0], h, size[1]] } : null;
      }

      function partsBounds(b, parts) {
        const dot = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (const part of parts) if (part) for (let axis = 0; axis < 3; axis++) {
          const p = dot(part.center, b[axis]);
          let reach = 0;
          for (let j = 0; j < 3; j++) reach += Math.abs(dot(b[j], b[axis])) * part.size[j] / 2;
          lo[axis] = Math.min(lo[axis], p - reach);
          hi[axis] = Math.max(hi[axis], p + reach);
        }
        let center = [0, 0, 0];
        for (let axis = 0; axis < 3; axis++) center = vadd(center, b[axis], (lo[axis] + hi[axis]) / 2);
        return { center, size: hi.map((v, axis) => v - lo[axis]), basis: b };
      }

      function chalet(k, side, dist, w, h, d, wallCol, roofCol) {
        const a = anchor(k, side, dist);
        const b = [a.r, a.u, a.t];
        const originalY = a.c[1];
        a.c = footprintFloor(a.c, b, w, d);
        const bounds = partsBounds(b, [
          { center: vadd(a.c, a.u, h / 2), size: [w, h, d] },
          { center: vadd(a.c, a.u, h * 1.35), size: [w * 1.05, h * 0.7, d] },
          { center: vadd(vadd(vadd(a.c, a.u, h * 1.5), a.t, d * 0.28), a.r, w * 0.26),
            size: [w * 0.16, h * 0.85, w * 0.16] },
          { center: vadd(vadd(a.c, a.u, h * 0.5), a.r, -side * (w * 0.5 + 0.06)),
            size: [0.12, h * 0.34, d * 0.42] },
          a.c[1] > originalY + 0.05 && foundation ? foundationBounds(a.c, b, [w, d], a.c[1] + 0.02) : null,
        ]);
        modelGroup(`spa-chalet-${k}-${side}`, bounds, (stage) => {
          if (a.c[1] > originalY + 0.05 && foundation)
            foundation(stage, { center: a.c, size: [w, d], top: a.c[1] + 0.02,
              basis: b, col: [0.42, 0.40, 0.38], embed: 0.6 });
          stage._mat = MAT.STONE;
          addBox(stage, vadd(a.c, a.u, h / 2), [w, h, d], wallCol, b);              // body
          stage._mat = MAT.ROOF;
          addPrism(stage, vadd(a.c, a.u, h), [w * 1.05, h * 0.7, d], roofCol, b);   // steep roof
          stage._mat = MAT.STONE;
          addBox(stage, vadd(vadd(vadd(a.c, a.u, h + h * 0.5), a.t, d * 0.28), a.r, w * 0.26),
                 [w * 0.16, h * 0.85, w * 0.16], [0.42, 0.40, 0.38], b);            // stone chimney
          stage._mat = 0;
          addBox(stage, vadd(vadd(a.c, a.u, h * 0.5), a.r, -side * (w * 0.5 + 0.06)),
                 [0.12, h * 0.34, d * 0.42], [0.98, 0.85, 0.50], b);                // warm-lit window
        });
      }

      function rvCamp(k, side, dist, count, opts) {
        const a = anchor(k, side, dist);
        const b = [a.r, a.u, a.t];
        const sourceK = opts && Number.isInteger(opts.sourceK) ? opts.sourceK : k;
        const vanCols = [[0.86, 0.87, 0.88], [0.80, 0.44, 0.26], [0.72, 0.74, 0.78], [0.60, 0.66, 0.58]];
        const tentCols = [[0.78, 0.30, 0.24], [0.24, 0.44, 0.62], [0.86, 0.74, 0.30], [0.40, 0.56, 0.34]];
        const units = [];
        for (let i = 0; i < count; i++) {
          const row = i % 2, col = (i / 2) | 0;
          const off = (col - count / 4) * 9;
          const base = vadd(vadd(a.c, a.t, off), a.r, -side * (row * 9));
          const g0 = groundAt(base[0] + a.t[0] * 2.6, base[2] + a.t[2] * 2.6);
          const g1 = groundAt(base[0] - a.t[0] * 2.6, base[2] - a.t[2] * 2.6);
          if (g0 != null && g1 != null)
            base[1] = Math.max(a.c[1] - 3, Math.min(a.c[1] + 3, Math.min(g0, g1)));
          const van = hash(sourceK * 3 + i) < 0.55;
          const size = van ? [3.1, 6.2] : [3.4, 4.2];
          const feet = { low: Infinity };
          const floor = footprintFloor(base, b, size[0], size[1], feet);
          units.push({ base: floor, size, van, raised: floor[1] > base[1] + 0.05,
            low: Number.isFinite(feet.low) ? feet.low : floor[1] });
        }
        const id = `spa-rv-camp-${sourceK}-${side}`;
        const emitUnit = (stage, i) => {
            const { base, size, van, raised } = units[i];
            let complete = true;
            if (raised && foundation)
              complete = foundation(stage, { center: base, size, top: base[1] + (van ? 0.02 : 0.22),
                basis: b, col: [0.42, 0.43, 0.42], embed: 0.6 }) !== false;
            if (van) {
              const vc = vanCols[(hash(sourceK * 7 + i) * 4) | 0];
              stage._mat = MAT.METAL;
              complete = addBox(stage, vadd(base, a.u, 1.25), [3.0, 2.6, 6.2], vc, b) !== false && complete;
              complete = addBox(stage, vadd(base, a.u, 2.65), [3.1, 0.5, 6.2],
                     [vc[0] * 0.8, vc[1] * 0.8, vc[2] * 0.8], b) !== false && complete;
              stage._mat = 0;
            } else {
              const tc = tentCols[(hash(sourceK * 11 + i) * 4) | 0];
              stage._mat = MAT.FABRIC;
              complete = addPrism(stage, vadd(base, a.u, 0.2), [3.4, 1.9, 4.2], tc, b) !== false && complete;
              stage._mat = 0;
            }
            return complete;
        };
        const emitShared = (stage) => {
          stage._mat = MAT.FABRIC;
          addBox(stage, vadd(a.c, a.u, 2.6), [7, 0.15, 5], [0.90, 0.90, 0.86], b); // shared awning
          stage._mat = 0;
          addCone(stage, a.c, 0.6, 1.0, [0.95, 0.55, 0.15], 5, b);                 // campfire glow
        };
        const unitParts = units.map(({ base, size, van, raised }) => [
          ...(van ? [
            { center: vadd(base, a.u, 1.25), size: [3.0, 2.6, 6.2] },
            { center: vadd(base, a.u, 2.65), size: [3.1, 0.5, 6.2] },
          ] : [{ center: vadd(base, a.u, 1.15), size: [3.4, 1.9, 4.2] }]),
          raised && foundation ? foundationBounds(base, b, size, base[1] + (van ? 0.02 : 0.22)) : null,
        ]);
        const sharedParts = [
          { center: vadd(a.c, a.u, 2.6), size: [7, 0.15, 5] },
          { center: vadd(a.c, a.u, 0.5), size: [1.2, 1.0, 1.2] },
        ];
        if (opts && opts.unitGroups) {
          // Separate complete units prevent empty camp space at an uphill
          // unit's height from rejecting a clear downhill neighbour.
          for (let i = 0; i < count; i++) {
            modelGroup(`${id}:unit-${i}`, partsBounds(b, unitParts[i]), (stage) => emitUnit(stage, i));
          }
          modelGroup(id, partsBounds(b, sharedParts), emitShared);
        } else {
          modelGroup(id, partsBounds(b, unitParts.flat().concat(sharedParts)), (stage) => {
            for (let i = 0; i < count; i++) emitUnit(stage, i);
            emitShared(stage);
          });
        }
      }

      function timingTower(k, side, dist) {
        const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
        modelGroup("spa-timing-tower", {
          center: vadd(a.c, a.u, 16), size: [10, 32, 10], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(a.c, a.u, 6), [8, 12, 8], [0.80, 0.78, 0.72], b);      // base office
          stage._mat = MAT.METAL;
          addFrustum(stage, vadd(a.c, a.u, 12), 3.4, 2.6, 10, [0.84, 0.82, 0.76], 6, b);// shaft
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(a.c, a.u, 23), [5.5, 3.2, 5.5], [0.18, 0.22, 0.28], b);// glazed timing box
          stage._mat = 0;
          addBox(stage, vadd(a.c, a.u, 23), [5.6, 1.6, 5.6], [0.90, 0.92, 0.86], b);// lit interior band
          stage._mat = MAT.METAL;
          addBox(stage, vadd(a.c, a.u, 24.7), [6, 0.6, 6], [0.30, 0.30, 0.34], b);  // roof slab
          addCyl(stage, vadd(a.c, a.u, 24.8), 0.12, 6, [0.42, 0.42, 0.46], 4, b);   // flag mast
          stage._mat = 0;
          addBox(stage, vadd(vadd(a.c, a.u, 14), a.r, -side * 3.3), [0.2, 2.4, 2.4],
                 [0.94, 0.93, 0.88], b);                                           // trackside clock face, hung on the shaft (at 4.05 m it floated 15.5 m, ground-audit)
        }, { required: true });
      }

      function footbridge(s, deckCol) {
        const kb = K(s);
        const L = anchor(kb, -1, 3), R = anchor(kb, 1, 3);
        const span = Math.hypot(R.c[0] - L.c[0], R.c[2] - L.c[2]) + 3;
        const h = 6.5, id = `spa-footbridge-${Math.round(s * 1000)}`;
        // One set of piers: overheadSpan's ground-anchored legs. A second
        // Frenet 6.5 m modelGroup box at the same feet shared those 3×3 faces
        // (~15 mm, 17.6 m²) after SRTM elevation moved the legs (coplanar-
        // audit, two spots). Dropping the span legs instead left the deck
        // hanging (ground-audit unsupported 4 > 3). supportWidth 3 m keeps
        // the chunky Ardennes piers without a duplicate mesh.
        overheadSpan({
          id, frac: s, clearance: h, thickness: 0.5, depth: 3.4, span,
          supportWidth: 3.0, supportGap: 1.5, color: deckCol, required: true,
        });
      }

      // Ardennes chalets tucked on the wooded hillsides around the lap.
      chalet(K(0.13), -1, 55, 8, 5, 12, [0.80, 0.78, 0.72], [0.34, 0.20, 0.16]);
      chalet(K(0.30),  1, 62, 7, 5, 11, [0.78, 0.76, 0.70], [0.32, 0.22, 0.18]);
      chalet(K(0.55), -1, 58, 8, 5, 12, [0.82, 0.80, 0.74], [0.30, 0.20, 0.16]);
      chalet(K(0.72),  1, 66, 7, 5, 10, [0.80, 0.77, 0.71], [0.34, 0.22, 0.16]);

      // Forest campsites on the Eau Rouge/Raidillon banking and Kemmel hillside.
      // Clearance search moved only this camp along La Source's outer area.
      // Keep its original unit choices, colors and stable ids at sourceK(.075).
      rvCamp(K(0.065), 1, 40, 8, { unitGroups: true, sourceK: K(0.075) });
      rvCamp(K(0.10), -1, 46, 7);
      rvCamp(K(0.135), 1, 52, 8);
      rvCamp(K(0.48), -1, 48, 6);
      rvCamp(K(0.82),  1, 44, 6);

      // Historic timing tower behind the pit straight; spectator footbridges.
      // Was gap 30: glazed timing box floated with a 21 m unsupported footprint
      // on the pit apron (ground-audit timingTower glass @ racing ≈0.942). Seat closer.
      timingTower(K(0.985), pitSide, 30);
      footbridge(0.125, [0.62, 0.34, 0.20]);   // Kemmel crossing
      footbridge(0.50,  [0.40, 0.42, 0.46]);   // mid-forest crossing

      // Ardennes fir walls. dressingExclusions foliage is full-lap, so these
      // bespoke forestEdge belts carry the look. density > 0.6 unlocks the
      // engine back-row stagger; pineFrac high keeps the belt conifer-dominant
      // (the residual tree() calls supply rounded broadleaf crowns).
      const PINE_D = [0.07, 0.24, 0.11], PINE_M = [0.10, 0.30, 0.14], PINE_L = [0.13, 0.34, 0.15];
      // Eau Rouge / Raidillon climb is too steep for forestEdge: crowns plant at
      // trackside height and hang over the valley (float-audit 11–25 m gaps at
      // frac≈0.05). Gold-3 stands + jumbotron already own that amphitheatre;
      // fir walls resume past Les Combes (0.18+) and Blanchimont below.
      // Behind the main-straight grandstands (the paddock owns the pit side).
      forestEdge(0.00, 0.04, STAND, 44, { density: 0.70, hMin: 11, hMax: 20,
        col: PINE_M, col2: PINE_L, pineFrac: 0.90 });

      // Banks read as mown Ardennes grass, not the engine's timber-brown riser.
      const HILL_GRASS = [0.15, 0.31, 0.16], HILL_RISER = [0.16, 0.25, 0.14];
      // Pouhon inside bank. Ends at 0.539: on the new 7-9 % descent its top
      // treads met a roadside slab flush at authored 0.544 (ground-audit flat).
      spectatorHill(0.525, 0.539, -1, 11, { rows: 4, density: 0.55, step: 6, grass: HILL_GRASS, riser: HILL_RISER });
      spectatorHill(0.658, 0.672, -1, 10, { rows: 3, density: 0.42, step: 6, grass: HILL_GRASS, riser: HILL_RISER });

      chalet(K(0.205),  1, 64, 7, 4.8, 10, [0.72, 0.69, 0.62], [0.28, 0.19, 0.15]);
      chalet(K(0.214),  1, 72, 6, 4.3, 9,  [0.76, 0.73, 0.66], [0.31, 0.21, 0.16]);
      chalet(K(0.706), -1, 62, 7, 4.7, 11, [0.75, 0.72, 0.65], [0.29, 0.19, 0.15]);

      if (circuitKit) {
        // Les Combes: gap 14 (was 7). 10.5 clipped the Gold-3 / fence stack
        // (clip-audit SEVERE addBox×addCyl @frac 0.126). Blanchimont 10.5
        // (was 8) clears the 9 m run-off + car half-width (#6007).
        circuitKit.marshalShelter({ id: "kit:spa:les-combes-shelter", frac: 0.168,
          side: -1, gap: 14, size: [5, 3.2, 5] });
        circuitKit.recoveryBay({ id: "kit:spa:pouhon-recovery", frac: 0.565,
          side: -1, gap: 18, size: [12, 4.5, 18] });
        circuitKit.marshalShelter({ id: "kit:spa:blanchimont-shelter", frac: 0.858,
          side: 1, gap: 10.5, size: [5, 3.2, 5], detail: "structure" });
      }

      for (const [s, side, seed] of [[0.50, -1, 811], [0.57, -1, 827],
                                    [0.70,  1, 843], [0.79,  1, 859]]) {
        const a = anchor(K(s), side, 230 + hash(seed) * 35);
        // Keep the original local relief: mountain() sizes its footing to
        // 18% of height, and lowering these terrain-adjacent hills buries
        // whole skirts. Their softer wooded colors still match the backdrop.
        mountain(a.c[0], a.c[2], a.c[1] - 2, 142 + hash(seed + 1) * 34,
                 42 + hash(seed + 2) * 18, { seg: 7, seed,
                   profile: "massif", crest: 0.68, rough: 0.16, forest: [0.07, 0.21, 0.13],
                   rock: [0.14, 0.30, 0.17], snowline: 2 });
      }

      // Mid-lap + Blanchimont fir belts — dense, pine-led (not broadleaf).
      forestEdge(0.18, 0.42, -1, 14, { density: 0.74, hMin: 13, hMax: 24,
        col: PINE_D, col2: PINE_M, pineFrac: 0.92 });
      forestEdge(0.18, 0.42,  1, 16, { density: 0.72, hMin: 12, hMax: 22,
        col: PINE_M, col2: PINE_L, pineFrac: 0.90 });
      forestEdge(0.42, 0.58, -1, 11, { density: 0.82, hMin: 14, hMax: 26,
        col: PINE_D, col2: PINE_M, pineFrac: 0.94 });
      forestEdge(0.42, 0.58,  1, 12, { density: 0.78, hMin: 13, hMax: 24,
        col: PINE_D, col2: PINE_M, pineFrac: 0.93 });
      // A bounded mixed edge around racing Pouhon (.508–.588 after the
      // scenery shift). Substitute species on the existing 4 m row; no extra
      // ranks or denser scattering. The rest of the woodland stays pine-led.
      // along() includes both ends: the next belt alone owns the seam node.
      // Only existing broadleaf placements opt into lobed crowns, at most
      // 30 accepted substitutions on each side; guards/overflow keep legacy trees.
      const mixedEnd = 0.63 - 1 / n;
      forestEdge(0.55, mixedEnd,  1, 14, { density: 0.74, hMin: 13, hMax: 24,
        col: PINE_D, col2: PINE_M, pineFrac: 0.80,
        treeOptions: { crown: "lobed", maxDetailed: 30 } });
      forestEdge(0.63, 0.74,  1, 14, { density: 0.74, hMin: 13, hMax: 24,
        col: PINE_D, col2: PINE_M, pineFrac: 0.92 });
      forestEdge(0.55, mixedEnd, -1, 13, { density: 0.72, hMin: 12, hMax: 23,
        col: PINE_M, col2: PINE_L, pineFrac: 0.80,
        treeOptions: { crown: "lobed", maxDetailed: 30 } });
      forestEdge(0.63, 0.74, -1, 13, { density: 0.72, hMin: 12, hMax: 23,
        col: PINE_M, col2: PINE_L, pineFrac: 0.90 });
      forestEdge(0.74, 0.88,  1, 12, { density: 0.78, hMin: 13, hMax: 24,
        col: PINE_D, col2: PINE_M, pineFrac: 0.93 });
      forestEdge(0.74, 0.88, -1, 14, { density: 0.74, hMin: 12, hMax: 23,
        col: PINE_M, col2: PINE_L, pineFrac: 0.91 });
      forestEdge(0.88, 0.98,  1, 14, { density: 0.72, hMin: 12, hMax: 22,
        col: PINE_D, col2: PINE_M, pineFrac: 0.90 });
      forestEdge(0.88, 0.98, -1, 16, { density: 0.70, hMin: 12, hMax: 22,
        col: PINE_M, col2: PINE_L, pineFrac: 0.90 });
      // ARDENNES FOREST MASS (2026-10 survey). The forestEdge belts above are
      // ONE rank of trunks 15-20 m off the edge (~35 trees per side per 140 m,
      // measured); behind them the hillsides ran bare grass out to the
      // mountain ring, so Eau Rouge, Kemmel, Les Combes and Pouhon read as
      // isolated pines on lawn. Real Spa sits in spruce/beech forest that
      // closes in right behind the run-off. Deeper staggered ranks of
      // instanced pine fill that, except where the dressing keeps ground open
      // (OPEN / isOpen / plantPine defined above the front pine ranks).
      {
        const forestRank = (s0, s1, gap, stepM, hMin, hMax, seed) => {
          for (const side of [-1, 1]) {
            along(s0, s1, stepM, (k) => {
              const r1 = hash(k * 17.3 + side * 5.1 + seed);
              const r2 = hash(k * 31.7 + side * 2.3 + seed * 3.7);
              if (r1 < 0.08) return;                        // natural clearing
              const dist = gap + (r2 - 0.5) * stepM * 0.8;  // stagger off the rank line
              // Align neighbouring ranks in groves of mature dark spruce and
              // lower yellow-green regrowth. Keep each rank's height envelope.
              const grove = 0.5 + 0.5 * Math.sin(k / n * Math.PI * 84 + side * 2);
              // Keep the original crown clearances through the Gold-3 stand
              // and Eau Rouge structures (racing 0.126, authored ~0.168).
              const growth = k / n < 0.22 ? r1 : 0.65 * r1 + 0.35 * grove;
              plantPine(k, side, dist, hMin + growth * (hMax - hMin),
                        [0.18 - grove * 0.13, 0.30 + r2 * 0.06 - grove * 0.13, 0.10 + r2 * 0.04]);
            });
          }
        };
        // Front rank on the La Source -> Eau Rouge descent (authored
        // 0.115-0.18), where the forestEdge belts deliberately stop.
        forestRank(0.115, 0.180, 14, 6, 12, 22, 1);
        // Deep ranks, lap-wide minus the OPEN windows: taller toward the back
        // so the canopy steps up into a wall.
        forestRank(0.000, 0.999, 28, 8, 15, 26, 2);
        forestRank(0.000, 0.999, 44, 12, 17, 29, 3);
        forestRank(0.000, 0.999, 62, 16, 18, 31, 4);
      }

      // Pouhon (racing 0.515-0.548): the grass spectator bank on the OUTSIDE
      // of the double-left, behind the run-off. (A Raidillon left bank at
      // authored 0.192-0.212 was tried and dropped: it pushed one forestEdge
      // tree onto the road guard, a new suppression. Its OPEN window stays so
      // the deep ranks leave that verge as the open grass it is.)
      spectatorHill(0.560, 0.590,  1, 20, { rows: 4, density: 0.55, step: 6, grass: HILL_GRASS, riser: HILL_RISER });
      // Kemmel straight marshal posts, and broadcast camera towers at the
      // Raidillon crest, the Les Combes braking zone and Blanchimont.
      for (const [s, side] of [[0.245, -1], [0.285, 1], [0.325, -1]]) marshalPost(K(s), side, 4.2);
      if (api.cameraTower) {
        api.cameraTower(K(0.212), 1, 9, { h: 12 });
        api.cameraTower(K(0.352), -1, 10, { h: 13 });
        api.cameraTower(K(0.893), 1, 10, { h: 12 });
      }

      // Sparse fir accents on pit / Les Combes verges (not broadleaf oaks).
      // Dropped [0.16, 1]: those three pines sat inside the Gold-3 spectator
      // hill (clip-audit 2.00 m pine×hill tread @ racing 0.119).
      for (const [s, side] of [[0.01, 1], [0.30, -1], [0.62, 1], [0.78, -1]]) {
        for (let j = 0; j < 3; j++) {
          const kk = (K(s) + j) % n;
          const hv = hash(kk * 5 + j);
          plantPine(kk, side, 18 + hv * 14, 10 + hv * 5, [0.09 + hv * 0.04, 0.30, 0.14]);
        }
      }

      // 10.3, not 6/7: no wall in front, so a car's side reached 10.1 m (the
      // 9 m run-off + its half-width) and drove into these stand catch fences.
      // Stands above moved to 11.5 so the fence does not run through them (#6007).
      fence(0.0, 0.03, STAND, 10.3, 4.2, [0.74, 0.76, 0.80]);  // main straight stand
      fence(0.06, 0.11, 1, 10.3, 4.6, [0.74, 0.76, 0.80]);     // La Source exit stand
      fence(0.14, 0.18, 1, 10.3, 4.6, [0.74, 0.76, 0.80]);     // Gold-3 amphitheatre (Eau Rouge)
      fence(0.90, 0.94, 1, 10.3, 4.2, [0.74, 0.76, 0.80]);     // Bus Stop
      guardrail(0.42, 0.58, -1, 3.4, [0.84, 0.85, 0.88]);     // Pouhon sweep
      guardrail(0.80, 0.90,  1, 3.4, [0.84, 0.85, 0.88]);     // Blanchimont
      tyreWall(0.015, 0.03, STAND, 4.4, [0.78, 0.12, 0.12]);  // straight, stand side
      tyreWall(0.155, 0.175, 1, 4.6, [0.20, 0.36, 0.62]);     // Eau Rouge, outside of the left
      tyreWall(0.46, 0.49,  -1, 4.6, [0.97, 0.80, 0.08]);     // Bruxelles, outside of the right
      tyreWall(0.912, 0.925, 1, 4.4, [0.78, 0.12, 0.12]);     // Blanchimont exit

      // Run-off and barriers on each corner's OUTSIDE, in the real surface.
      // Authored apex = FIA turn frac - _sceneryShift 0.9577: La Source 0.077,
      // Eau Rouge 0.173 / Raidillon 0.186, Les Combes 0.368, Bruxelles 0.459,
      // Pouhon 0.565 / 0.599, Stavelot 0.728, Blanchimont 0.858 / 0.908,
      // Bus Stop 0.986. (Old labels were a frame off: "Les Combes" stood at Eau
      // Rouge, "Pouhon" at Bruxelles, "Bus Stop" at Blanchimont, and Stavelot's
      // run-off on the inside.) 2022 works: gravel at La Source, Raidillon, Les
      // Combes, Stavelot and Blanchimont (asphalt strip replaced, barrier pushed
      // back) - motorsport.com/f1/news/spa-reveals-eau-rouge-and-raidillon-run-off-changes-in-latest-update/7087606/,
      // motorsportmagazine.com/archive/article/march-2022/11/spas-winter-overhaul-revealed.
      // TecPro at Les Combes, Raidillon and the Bus Stop (research gallery,
      // claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH). Depth stops at the tyre line
      // (8 m), in front of the 10.3 m stand fences.
      const GRAVEL = [0.62, 0.57, 0.47], TARMAC = [0.38, 0.38, 0.40];
      const RUNOFF = [
        // id, s, side, surface, length (m)
        ["la-source", 0.082, -1, GRAVEL, 50], ["raidillon", 0.202, -1, GRAVEL, 70],
        ["les-combes", 0.372, -1, GRAVEL, 56], ["pouhon-a", 0.572, 1, GRAVEL, 60],
        ["pouhon-b", 0.600, 1, GRAVEL, 50], ["stavelot", 0.731, -1, GRAVEL, 56],
        ["blanchimont-a", 0.862, 1, GRAVEL, 90],
        ["blanchimont-b", 0.900, 1, GRAVEL, 80], ["bus-stop", 0.985, -1, TARMAC, 56],
      ];
      for (const [id, s, side, col, len] of RUNOFF)
        groundPatch(K(s), side, 1.5, [6, 0.35, len], col, { id: `spa-runoff-${id}`, samples: 3 });
      const TECPRO = "tecpro", step = 12 / (n * api.ds);
      for (const [s0, s1, side, col] of [
        [0.070, 0.092, -1, [0.78, 0.12, 0.12]],          // La Source
        [0.193, 0.214, -1, TECPRO],                       // Raidillon top
        [0.362, 0.382, -1, TECPRO],                       // Les Combes
        [0.560, 0.606, 1, [0.97, 0.80, 0.08]],           // Pouhon
        [0.720, 0.740, -1, [0.20, 0.36, 0.62]],          // Stavelot
        [0.852, 0.906, 1, [0.78, 0.12, 0.12]],           // Blanchimont
        [0.977, 0.992, -1, TECPRO],                       // Bus Stop (ends short of the main-straight stand)
      ]) {
        if (col !== TECPRO) { tyreWall(s0, s1, side, 8.0, col); continue; }
        // Alternate ~12 m red/white runs; each ends a node short of the next
        // (a shared end node stacks two blocks in one spot).
        for (let s = s0, i = 0; s < s1 - 1e-6; s += step, i++)
          tyreWall(s, Math.min(s1, s + step - 1 / n), side, 8.0,
            i % 2 ? [0.92, 0.92, 0.92] : [0.82, 0.12, 0.12], { style: "tecpro" });
      }

      {
        const a0 = anchor(K(0.170), 1, 16);
        const dir = a0.t, rgt = a0.r, up = a0.u;
        const b = [rgt, up, dir];
        // TRAP B (docs/SCENERY-API.md §2): everything below is placed by
        // walking `dir` from ONE anchor — up to 248 m out and 46 m lateral — and
        // this is Spa, which climbs. Reusing a0's height that far left the
        // treeline hanging up to 17 m in the air and the village huts 10-12 m.
        // Re-seat each piece on the ground actually under it; terrainYAt returns
        // null off the rendered ribbon, where a0's height is the best guess left.
        // Raw on purpose (#7874): keeping a0's height on a miss is the design (4 misses).
        const seatY = (p) => { const y = terrainYAt(p[0], p[2]); if (y != null) p[1] = y; return p; };
        const OLD_TAR  = [0.29, 0.29, 0.30];
        const OLD_EDGE = [0.62, 0.61, 0.57];
        const ARMCO    = [0.74, 0.75, 0.76];
        // Each slab spans ITS OWN chord between two re-seated centreline points
        // and is tilted to the ground under it (pitch from the chord, roll from
        // samples 4.6 m either side). The old form laid sixteen level boxes all
        // facing a0's tangent, each seated at its own centre: on this hillside
        // they read from the outside as grey slabs stepped down the slope
        // (2026-10 survey), buried their downhill ends up to 1.4 m, and opened
        // wedge gaps where the road curves away from a0's heading.
        const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
        const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
        const unit = (p) => { const l = Math.hypot(p[0], p[1], p[2]) || 1; return [p[0] / l, p[1] / l, p[2] / l]; };
        const crs = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
        const roadAt = (i) => seatY(vadd(vadd(a0.c, dir, 14 + i * 15), rgt, i * i * 0.16));
        let laid = 0;
        for (let i = 0; i < 16; i++) {
          const p0 = roadAt(i - 0.5), p1 = roadAt(i + 0.5);
          const c = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
          if (onTrack(c[0], c[2], 18)) continue;
          const t = unit(sub(p1, p0));
          // Horizontal right of the chord, on the same side as the track's right.
          let rh = unit([t[2], 0, -t[0]]);
          if (dot(rh, rgt) < 0) rh = [-rh[0], -rh[1], -rh[2]];
          const pl = seatY(vadd(c, rh, -4.6)), pr = seatY(vadd(c, rh, 4.6));
          let rr = sub(pr, pl);
          rr = unit(sub(rr, [t[0] * dot(rr, t), t[1] * dot(rr, t), t[2] * dot(rr, t)]));
          // rr (right), uu (up), t (forward) point the same ways as a0's
          // [rgt, up, dir], so the basis keeps its handedness (face winding).
          let uu = unit(crs(t, rr));
          if (uu[1] < 0) uu = [-uu[0], -uu[1], -uu[2]];
          const bb = [rr, uu, t];
          // Seat on the LOWER of the centre and the chord-mid ground so a
          // convex crest never leaves the slab's middle hanging.
          const cy = seatY([c[0], c[1], c[2]]);
          const base = [c[0], Math.min(c[1], cy[1]) + 0.04, c[2]];
          const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) + 0.6;
          // Old road is NARROW: two lanes of a 1960s Ardennes highway.
          addBox(out, vadd(base, uu, 0.08), [8.2, 0.24, L], OLD_TAR, bb);
          for (const side of [-1, 1]) {
            const edge = vadd(base, rr, side * 4.6);
            // Check both ends as the hillside can climb faster than the chord.
            let raise = 0;
            for (const at of [-0.5, 0, 0.5]) {
              const point = vadd(edge, t, at * L);
              const ground = groundAt(point[0], point[2]);
              if (ground != null) raise = Math.max(raise, ground - point[1]);
            }
            edge[1] += raise;
            addBox(out, vadd(edge, uu, 0.12), [1.2, 0.26, L], OLD_EDGE, bb);
          }
          if (i % 2 === 0) {
            const post = seatY(vadd(base, rr, -5.6));
            addBox(out, vadd(post, [0, 1, 0], 0.62), [0.14, 0.34, L - 0.6], ARMCO, bb);
            addCyl(out, vadd(post, [0, 1, 0], -0.3), 0.09, 0.92, [0.55, 0.55, 0.56], 4, bb);
          }
          laid++;
        }
        if (laid > 4) {
          const m = seatY(vadd(vadd(a0.c, dir, 26), rgt, -9));
          if (!onTrack(m[0], m[2], 12)) {
            out._mat = MAT.STONE;
            addBox(out, vadd(m, up, 0.9), [1.1, 1.8, 2.4], [0.68, 0.66, 0.62], b);
            addBox(out, vadd(m, up, 1.95), [1.3, 0.24, 2.6], [0.58, 0.56, 0.52], b);
            out._mat = 0;
          }
          for (let i = 0; i < 9; i++) {
            const t = seatY(vadd(vadd(a0.c, dir, 40 + i * 26),
                           rgt, -16 - (i % 3) * 7 + i * i * 0.14));
            if (onTrack(t[0], t[2], 14)) continue;
            const hv = hash(i * 37 + 11), ht = 15 + hv * 9;
            out._mat = MAT.WOOD;
            addCyl(out, t, 0.4, ht * 0.4, [0.26, 0.21, 0.16], 5, b);
            out._mat = MAT.FOLIAGE;
            addCone(out, vadd(t, up, ht * 0.3), 3.0 + hv, ht * 0.75,
                    hv < 0.5 ? [0.10, 0.30, 0.14] : [0.14, 0.34, 0.17], 6, b);
            out._mat = 0;
          }
        }
      }

      {
        const STONE  = [0.68, 0.66, 0.62], STONE_W = [0.78, 0.76, 0.71];
        const SLATE  = [0.26, 0.27, 0.31], SLATE_D = [0.20, 0.21, 0.25];
        const TRIM   = [0.86, 0.85, 0.80];
        for (let i = 0; i < 14; i++) {
          const sf = 0.018 + i * 0.0075;
          const kk = K(sf), hv = hash(kk * 29 + i * 5);
          const gap = 88 + (i % 3) * 26 + hv * 14;
          const a = anchor(kk, -1, gap);
          if (onTrack(a.c[0], a.c[2], 22)) continue;
          const b = [a.r, a.u, a.t];
          const w = 8 + hv * 4, d = 9 + hv * 5, wallH = 5.5 + hv * 2.4;
          out._mat = MAT.STONE;
          addBox(out, vadd(a.c, a.u, wallH * 0.5), [w, wallH, d],
                 hv < 0.4 ? STONE_W : STONE, b);
          out._mat = 0;
          addPrism(out, vadd(a.c, a.u, wallH), [w * 1.12, w * 0.62, d * 1.06],
                   hv < 0.5 ? SLATE : SLATE_D, b);
          // Window band + a chimney on the ridge.
          addBox(out, vadd(vadd(a.c, a.r, -w * 0.5), a.u, wallH * 0.58),
                 [0.16, 1.1, d * 0.66], TRIM, b);
          addBox(out, vadd(vadd(a.c, a.t, d * 0.28), a.u, wallH + w * 0.55),
                 [0.9, 1.8, 0.9], STONE, b);
        }
        {
          const a = anchor(K(0.062), -1, 104);
          if (!onTrack(a.c[0], a.c[2], 26)) {
            const b = [a.r, a.u, a.t];
            modelGroup("spa-francorchamps-church", {
              center: vadd(a.c, a.u, 11), size: [14, 30, 24], basis: b,
            }, (stage) => {
              stage._mat = MAT.STONE;
              // Nave ±9 m in t; tower centre -13.5 (half-width 3.5) leaves a
              // ~1 m gap so the join is not a shared side plane (flatCoplanar).
              addBox(stage, vadd(a.c, a.u, 4.6), [10, 9.2, 18], STONE_W, b);
              addBox(stage, vadd(vadd(a.c, a.t, -13.5), a.u, 8.0), [7, 16, 7], STONE_W, b);
              stage._mat = 0;
              addPrism(stage, vadd(a.c, a.u, 12.4), [10.6, 5.4, 18.4], SLATE_D, b);
              addPyramid(stage, vadd(vadd(a.c, a.t, -13.5), a.u, 15.8), [7.4, 9.5, 7.4],
                         SLATE, b);
              // Clock face and the cross above the spire.
              addBox(stage, vadd(vadd(vadd(a.c, a.t, -13.5), a.r, -3.6), a.u, 13.5),
                     [0.3, 1.9, 1.9], TRIM, b);
              stage._mat = MAT.METAL;
              addCyl(stage, vadd(vadd(a.c, a.t, -13.5), a.u, 25.1), 0.09, 2.2,
                     [0.60, 0.58, 0.52], 4, b);
              stage._mat = 0;
            });
          }
        }
      }
    };
