/* Apex 26 — CATALUNYA scenery (data only), split out of js/circuits/catalunya.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["catalunya"] =
  function (api) {
      const { K, lapBounds, out, MAT, n, pyMin, hash, every, along, anchor, vadd, onTrack,
        pine, tree, bush, hedge, ridge, landmarkKit, building, grandstandEx, spectatorHill, bleacher,
        broadcastCompound, billboard, gantry, marshalPost, motorhome,
        fence, guardrail, tyreWall, groundPatch, modelGroup,
        floodMast, sailCanopy, sponsorHoarding, seat, stonePine, cameraTower, circuitKit,
        drape, addBox, addCyl, addCone, wall } = api;
      // Wall and board colours (#15315): Catalan red and yellow with white, in blocks of 24 m or more with bare steel between.
      const WRAPS = { base: [0.66, 0.66, 0.65], wraps: [[0.80, 0.14, 0.14], [0.94, 0.74, 0.10], [0.94, 0.93, 0.88]] };
      const BOARDS = [...WRAPS.wraps, [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco

      const PINE = [0.14, 0.31, 0.16], PINE_D = [0.11, 0.25, 0.14];
      const SCRUB = [0.33, 0.38, 0.20], SCRUB_D = [0.27, 0.32, 0.17];
      const GRAVEL = [0.70, 0.62, 0.46];
      const WHITE = [0.93, 0.92, 0.88], BONE = [0.86, 0.84, 0.78];
      const OCHRE = [0.76, 0.69, 0.55], SHADE = [0.66, 0.63, 0.58];

      function sunTerrace(s0, s1, side, gap, rows, step) {
        const SEATS = [[0.86, 0.85, 0.83], [0.72, 0.30, 0.24], [0.90, 0.78, 0.30]];
        let i = 0;
        // One node's chord at lateral d: on the inside of a bend the rows are
        // shorter than the centreline, so a fixed-length unit overlaps the next
        // one (the final-corner terraces folded 3.5 m into each other).
        const chord = (k, d) => {
          const p = anchor(k, side, d).c, q = anchor((k + 1) % n, side, d).c;
          return Math.hypot(q[0] - p[0], q[2] - p[2]);
        };
        along(s0, s1, step || 9, (k, spacing) => {
          const c0 = chord(k, 0);
          for (let t = 0; t < rows; t++) {
            const a = anchor(k, side, gap + t * 3.6);
            const b = [a.r, a.u, a.t];
            const h = 1.8 + t * 2.2;
            const seg = spacing * 0.88 * Math.min(1, chord(k, gap + t * 3.6) / c0);
            addBox(out, vadd(a.c, a.u, h * 0.5), [3.5, h, seg], t & 1 ? BONE : WHITE, b);
            addBox(out, vadd(a.c, a.u, h + 0.65), [2.7, 1.3, seg], SEATS[(i + t) % 3], b);
          }
          i++;
        });
      }

      // Fracs are the def's engine frame (no sceneryStartFrac): pit lane 0.945-0.024,
      // T1 0.158, Repsol 0.345, Seat 0.432-0.442, Campsa 0.609, La Caixa 0.727.
      // The Repsol, Seat and Campsa clusters keep the engine fracs they were
      // tuned at; T1's sits on the corner. docs/notes/DEFECT-LEDGER.md.
      const openInfield = (s) => (s >= 0.92 || s <= 0.12) || (s >= 0.558 && s <= 0.658);
      every(30, (k) => {
        const s = k / n;
        if (openInfield(s)) return;
        // Clear of Stadium stands + T10 (La Caixa→New Holland ~0.68–0.90) and
        // the mid-lap sun terrace that fought pine crowns (~0.36–0.41).
        if ((s >= 0.66 && s <= 0.90) || (s >= 0.35 && s <= 0.41)) return;
        const h = hash(k * 31);
        if (h < 0.42) return;
        pine(k, h < 0.5 ? -1 : 1, 14 + h * 12, 11 + h * 7, h < 0.6 ? PINE : PINE_D);
      });
      every(22, (k) => {
        const s = k / n;
        if (openInfield(s)) return;
        // Keep scrub off stadium stands and remaining sun-terrace banks.
        if ((s >= 0.66 && s <= 0.92) || (s >= 0.35 && s <= 0.41)) return;
        const h = hash(k * 97 + 23);
        if (h < 0.40) return;
        bush(k, h < 0.72 ? -1 : 1, 7 + h * 6, h < 0.6 ? SCRUB : SCRUB_D);
        if (h > 0.80) bush(k, h > 0.90 ? -1 : 1, 13 + h * 8, SCRUB_D);
      });
      every(64, (k) => {
        const s = k / n;
        if (openInfield(s)) return;
        // Clear of Main / Grandstand J / scoreboard corridor (clip at ~0.09).
        if (s > 0.96 || s < 0.16) return;
        const h = hash(k * 67 + 17);
        if (h < 0.60) return;
        tree(k, h < 0.5 ? -1 : 1, 48 + h * 26, 9 + h * 6, [0.24, 0.36, 0.19]);
      });

      {
        const COLUMN = [0.88, 0.87, 0.84], GLASS = [0.30, 0.42, 0.50];
        for (let i = 0; i < 6; i++) {
          const s = 0.944 + i * 0.011;
          const a = anchor(K(s), 1, 20);
          const b = [a.r, a.u, a.t];
          modelGroup(`catalunya-pit-bay-${i + 1}`, {
            center: vadd(a.c, a.u, 8), size: [24, 16, 30], basis: b,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            seat.box(stage, a.c, [16, 0.8, 28], BONE, b);
            addBox(stage, vadd(vadd(a.c, a.r, 2.0), a.u, 4.4), [11, 7.2, 28], WHITE, b);
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(vadd(a.c, a.r, -3.6), a.u, 3.0), [0.5, 4.6, 27], GLASS, b);
            stage._mat = MAT.CONCRETE;
            // Slim columns holding the shade structure off the glass line.
            for (let d = 0; d < 5; d++)
              addCyl(stage, vadd(vadd(a.c, a.r, -6.6), a.t, (d - 2) * 6.4),
                0.24, 10.5, COLUMN, 8, b);
            for (let l = 0; l < 4; l++)
              addBox(stage, vadd(vadd(a.c, a.r, -6.2), a.u, 4.4 + l * 1.9),
                [3.6, 0.28, 29], l & 1 ? BONE : WHITE, b);
            // Roof slab floating above the louvres on a shadow gap.
            addBox(stage, vadd(vadd(a.c, a.r, -2.0), a.u, 11.3), [19, 0.55, 30], WHITE, b);
            addBox(stage, vadd(vadd(a.c, a.r, -11.2), a.u, 11.1), [0.7, 0.9, 30], SHADE, b);
            // Rooftop plant: breaks up the flat slab (survey D7).
            stage._mat = MAT.METAL;
            for (let v = 0; v < 3; v++)
              addBox(stage, vadd(vadd(vadd(a.c, a.r, 1.5), a.t, (v - 1) * 8), a.u, 12.3),
                [3.2, 1.2, 2.4], [0.62, 0.64, 0.68], b);
            stage._mat = 0;
          }, { required: true });
        }
        // Race control stands on the paddock side of the pit lane. At 13 m it
        // stood inside the engine's pit complex (lane + garage line reach
        // 14.3 m past the edge here) and was superseded; 21 m puts its
        // lane-facing glass (5.7 m in from the anchor) just behind that line.
        const a = anchor(K(0.985), 1, 21);
        const b = [a.r, a.u, a.t];
        modelGroup("catalunya-race-control", {
          center: vadd(a.c, a.u, 18), size: [10, 44, 12], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(a.c, a.u, 13), [5.0, 26, 7.5], WHITE, b);
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(vadd(a.c, a.r, -2.2), a.u, 24.5), [5.4, 4.6, 9.0],
            [0.16, 0.24, 0.30], b);
          addBox(stage, vadd(vadd(a.c, a.r, -2.3), a.u, 24.5), [5.0, 3.6, 8.0],
            [0.92, 0.86, 0.60], b);
          stage._mat = MAT.CONCRETE;
          // The roof slab sits ON the cab (cab top 24.5 + 2.3 = 26.8). At 27.3 its
          // underside (27.0) hung 0.2 m clear of the glass with nothing between,
          // so the slab and the mast on it were unsupported (ground-audit).
          addBox(stage, vadd(vadd(a.c, a.r, -2.2), a.u, 27.1), [7.0, 0.6, 10.5], WHITE, b);
          stage._mat = MAT.METAL;
          for (let d = 0; d < 4; d++)
            addBox(stage, vadd(vadd(a.c, a.r, -2.4), a.u, 20.0 + d * 0.7),
              [5.6, 0.35, 8.4], d & 1 ? [0.86, 0.16, 0.14] : [0.92, 0.78, 0.14], b);
          // addCyl's position is its BASE: rooted inside the slab (26.8-27.4),
          // tip unchanged at 39.6.
          addCyl(stage, vadd(a.c, a.u, 27.1), 0.14, 12.5, [0.42, 0.43, 0.46], 4, b);
          stage._mat = 0;
        }, { required: true });
      }
      gantry(0.0, 8.5, [0.15, 0.15, 0.18]);
      gantry(0.965, 8.0, [0.15, 0.15, 0.18]);
      // ── Tilke main grandstand (2002) — LEFT of S/F, opposite the pits ─────
      // Sources: tilke.de/portfolio/circuit-de-barcelona-catalunya/ (9,580 seats,
      // new main grandstand); racingcircuits.info (metal-roofed Tilke stand +
      // giant electronic board at pit-lane end; railway parallel to this side);
      // oversteer48.com/main-granstand-circuit-de-catalunya-barcelona/ (stand on
      // LEFT of start/finish, opposite pit lane; T14 exit at its right end).
      // Roof: flat metal canopy over the REAR tiers (not over the track) —
      // grandstandEx roof:"flat" keeps the slab tight over the shell.
      grandstandEx(0.005, -1, 11, 170, null, null,
        { livery: "concrete", tiers: 2, roof: "flat", suites: true, endWalls: true, pylons: true,
          roofCol: [0.72, 0.74, 0.78] });
      // Wave-5 hero: white concrete rake + metal canopy lip + suite glazing.
      // Approximate silhouette for a ~9,580-seat stand — length/height not
      // surveyed; kept modest vs the long pit straight.
      {
        const a = anchor(K(0.005), -1, 14);
        if (!onTrack(a.c[0], a.c[2], 10)) {
          const b = [a.r, a.u, a.t];
          const METAL = [0.70, 0.72, 0.76], GLASS_S = [0.28, 0.40, 0.48];
          modelGroup("catalunya-main-grandstand", {
            center: vadd(a.c, a.u, 10), size: [18, 22, 160], basis: b,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            // No shell boxes here: grandstandEx above already builds the stepped
            // rear shell BEHIND its seating (gap+6..12.5). A 10 m x 11 m box at
            // gap 13..23 swallowed the raked tiers and read as a blank wall
            // (survey D1). This group carries only glazing, canopy and fascia.
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(vadd(a.c, a.r, 9.2), a.u, 14.5), [0.4, 3.2, 120], GLASS_S, b);
            stage._mat = MAT.METAL;
            // Flat metal canopy covering rear tiers only (lip sits over shell, not tarmac).
            addBox(stage, vadd(vadd(a.c, a.r, 5.5), a.u, 17.2), [14, 0.55, 155], METAL, b);
            addBox(stage, vadd(vadd(a.c, a.r, -0.5), a.u, 16.6), [0.45, 0.9, 152], SHADE, b);
            // Pale fascia stripe along the trackside face.
            addBox(stage, vadd(vadd(a.c, a.r, -5.0), a.u, 8.0),
              [0.35, 1.1, 148], [0.90, 0.88, 0.84], b);
            stage._mat = 0;
          }, { required: true });
        }
      }
      // Grandstand J (Tribuna J): smaller uncovered stand on the main straight
      // past the line (faces the straight, not a corner), opposite pit exit. Source: oversteer48.com/grandstand-j-circuit-de-catalunya-barcelona/
      // (LEFT of S/F; NOT covered; adjacent to Main on its right when facing track).
      // Length approximate — seating-plan zones suggest shorter than Main.
      grandstandEx(0.048, -1, 12, 72, null, null,
        { livery: "alu", roof: "none", endWalls: true, tiers: 1 });
      {
        const winLit = [0.97, 0.88, 0.54];
        // On the stand's back shell rather than inside the seating bowl.
        const a = anchor(K(0.005), -1, 24);
        addBox(out, vadd(a.c, a.u, 10.4), [0.22, 1.5, 150], winLit, [a.r, a.u, a.t]);
      }
      // End-of-pit-lane electronic scoreboard / scoring pylon. Sources:
      // racingcircuits.info ("gigantic electronic scoring board… end of the
      // pitlane"); oversteer48 Grandstand J page (scoring pylon at pit exit,
      // opposite Tribuna J). Height/face size not surveyed — modest approx.
      {
        const a = anchor(K(0.042), 1, 22);
        if (!onTrack(a.c[0], a.c[2], 8)) {
          const b = [a.r, a.u, a.t];
          const STEEL = [0.42, 0.44, 0.48], LED = [0.08, 0.10, 0.12];
          const LED_G = [0.18, 0.72, 0.32];
          modelGroup("catalunya-pit-end-scoreboard", {
            center: vadd(a.c, a.u, 14), size: [8, 32, 10], basis: b,
          }, (stage) => {
            stage._mat = MAT.METAL;
            // Totem mast (approx; real "Barcelona totem" proportions unverified).
            // Base pad seats on grade; mast + faces stay one touching stack so
            // ground-audit does not mark the crown screen unsupported.
            seat.box(stage, a.c, [3.6, 0.6, 3.6], BONE, b);
            addBox(stage, vadd(a.c, a.u, 12.2), [1.4, 24.4, 1.4], STEEL, b);
            // LED face toward the track (inward = -r when side is +1).
            addBox(stage, vadd(vadd(a.c, a.r, -1.2), a.u, 18), [0.35, 10, 7.5], LED, b);
            addBox(stage, vadd(vadd(a.c, a.r, -1.35), a.u, 20.5), [0.12, 1.2, 6.8], LED_G, b);
            addBox(stage, vadd(vadd(a.c, a.r, -1.35), a.u, 17.0), [0.12, 4.5, 6.8],
              [0.92, 0.92, 0.88], b);
            // Running-order screen on the mast crown — overlaps the mast top.
            addBox(stage, vadd(a.c, a.u, 24.6), [2.4, 2.2, 3.2], LED, b);
            stage._mat = 0;
          }, { required: true });
        }
      }
      // Railway line parallel to the main-grandstand side, behind the stand.
      // Source: racingcircuits.info — "the line runs parallel to the main
      // grandstand"; no station at the circuit. Low ballast + twin rails only;
      // no train. Lateral distance approximate (behind stand + verge).
      {
        const RAIL = [0.48, 0.48, 0.50], BALLAST = [0.55, 0.52, 0.46];
        along(0.975, 0.070, 12, (k, spacing) => {
          const a = anchor(k, -1, 42);
          if (onTrack(a.c[0], a.c[2], 6)) return;
          const b = [a.r, a.u, a.t];
          const seg = spacing * 0.98;
          // Ballast bed (~0.4 m proud) + twin rails.
          addBox(out, vadd(a.c, a.u, 0.22), [4.2, 0.4, seg], BALLAST, b);
          addBox(out, vadd(vadd(a.c, a.r, -0.75), a.u, 0.48), [0.12, 0.12, seg], RAIL, b);
          addBox(out, vadd(vadd(a.c, a.r, 0.75), a.u, 0.48), [0.12, 0.12, seg], RAIL, b);
        });
      }
      for (let i = 0; i < 4; i++) {
        building(K(0.920 + i * 0.014), 1, 40, 26, 11, 16,
          { kind: "fin", wall: [0.90, 0.89, 0.85], window: [0.34, 0.38, 0.44], floor: 4.5 });
      }
      every(46, (k) => {
        const s = k / n, h = hash(k * 71 + 31);
        // Clear of the broadcast compound at K(0.912), 76 m out.
        if (!(s > 0.90 || s < 0.05) || h < 0.52 || Math.abs(s - 0.912) < 0.008) return;
        // Seat on higher/flatter ground further out (was 0.37 m pad burial).
        if (h < 0.62) return;
        motorhome(k, 1, 70 + h * 12, 10, 4, 6, { wall: [0.64 + h * 0.26, 0.64, 0.66] });
      });
      broadcastCompound(K(0.912), 1, 76, { vans: 3, dishes: 2, mastH: 9 });
      for (const s of [0.975, 0.01, 0.03]) billboard(K(s), -1, 8, 12, 4.5, [0.90, 0.20, 0.16]);

      grandstandEx(0.145, 1, 20, 96, null, null,
        { livery: "orange", tiers: 2, roof: "cantilever", endWalls: true });
      // Mid-lap open terraces (keep clear of stonePine crowns — was 1.19 m clip
      // at ~0.40). Gap pushed out; stadium zone uses named stands below.
      sunTerrace(0.360, 0.400, -1, 28, 4, 11);
      sunTerrace(0.630, 0.655, 1, 22, 4, 12);
      // Soft GA bank on the Campsa→La Caixa drop (inside), not a fake stand wall.
      sunTerrace(0.880, 0.900, 1, 24, 3, 12);
      sunTerrace(0.920, 0.945, 1, 22, 3, 12);
      for (const [s, side, gap] of [[0.932, 1, 36], [0.845, -1, 42]]) {
        const a = anchor(K(s), side, gap);
        sailCanopy(a.c, [a.r, a.u, a.t],
          { rad: 15, rx: 9, rz: 17, h: 15, col: [0.94, 0.92, 0.86], ribs: 6, thick: 0.4 });
      }
      spectatorHill(0.438, 0.498, 1, 15, { rows: 3, rise: 1.0, depth: 1.8, density: 0.40, step: 9 });

      // ── Stadium section (T10–T14 / La Caixa → New Holland) ─────────────────
      // Sources: P1 Travel Barcelona grandstand guide; oversteer48 Tribuna B/G;
      // circuitcat F1 folio map (B/G/C cluster + H). Arena feel: uncovered B/G/C
      // as bleachers on the outside (−1) of the T12–T13 complex (grandstandEx
      // roof:"none" still builds a 12 m shell — wrong and expensive here),
      // covered H at T13, covered T10 on the La Caixa entry inside.

      // T10 braking-zone stand, covered: seated on the back-straight end ~120 m
      // before the La Caixa apex — the one roofed stand that sees this sector (oversteer48 B).
      grandstandEx(0.700, -1, 14, 40, null, null,
        { livery: "concrete", tiers: 1, roof: "flat", endWalls: true,
          roofCol: [0.72, 0.74, 0.78] });
      // Tribuna B — outside the T12 approach, uncovered (follows the arc).
      // https://oversteer48.com/grandstand-b-circuit-de-catalunya-barcelona/
      bleacher(0.778, 0.788, -1, 12, {
        rows: 6, rise: 0.55, setback: 0.85, frame: "steel",
        frameCol: [0.55, 0.56, 0.58], plankCol: [0.78, 0.30, 0.24], density: 0.35, step: 8,
      });
      // Tribuna G — larger neighbour curving T12→T13 (heart of the stadium).
      bleacher(0.790, 0.802, -1, 13, {
        rows: 6, rise: 0.55, setback: 0.85, frame: "steel",
        frameCol: [0.52, 0.53, 0.55], plankCol: BONE, density: 0.35, step: 8,
      });
      // Tribuna C — beside G at T12; farther gap (gravel runoff between).
      bleacher(0.804, 0.812, -1, 22, {
        rows: 5, rise: 0.55, setback: 0.85, frame: "steel",
        frameCol: [0.55, 0.56, 0.58], plankCol: [0.90, 0.78, 0.30], density: 0.30, step: 9,
      });
      // Tribuna H — covered, on T13 at the stadium exit (sees the stadium and the run onto the main straight).
      grandstandEx(0.860, -1, 14, 40, null, null,
        { livery: "concrete", tiers: 1, roof: "cantilever", endWalls: true, pylons: true,
          roofCol: [0.70, 0.72, 0.76] });

      // Gravel + tyre walls at the heavy-braking corners.
      // Elf is a right-hander: run-off, tyres and catch fence on its outside (-1).
      groundPatch(K(0.145), -1, 6, [40, 0.18, 54], GRAVEL,
        { id: "catalunya-t1-gravel", samples: 3 });
      tyreWall(0.130, 0.165, -1, 5, [0.86, 0.20, 0.18]);
      marshalPost(K(0.150), 1, 10);

      groundPatch(K(0.450), -1, 5, [24, 0.18, 32], GRAVEL,
        { id: "catalunya-chicane-gravel", samples: 3 });
      tyreWall(0.436, 0.466, -1, 4, [0.20, 0.40, 0.85]);
      marshalPost(K(0.453), 1, 9);

      groundPatch(K(0.685), 1, 5, [28, 0.18, 36], GRAVEL,
        { id: "catalunya-lacaixa-gravel", samples: 3 });
      tyreWall(0.668, 0.700, 1, 4, [0.85, 0.78, 0.20]);
      marshalPost(K(0.678), -1, 9);

      groundPatch(K(0.930), -1, 5, [26, 0.18, 34], GRAVEL,
        { id: "catalunya-final-gravel", samples: 3 });
      marshalPost(K(0.925), 1, 9);

      // The remaining outside-of-corner gravel (FIA T3 Renault, T4 Repsol, T9
      // Campsa; T10 La Caixa already has catalunya-lacaixa-gravel), keyed off def.turns (racing frame == authored,
      // startFrac 0). Rights (T3, T4, T9) are outside -1. One 24 m cell each and
      // 3-sample patches: the props-triangle ratchet (0.5 %) leaves room for only these.
      // Bounded visual estimates: widths and lengths are not surveyed.
      // [turn, side, length m, gap, depth]
      for (const [t, side, len, gap, depth] of [
        [3, -1, 24, 5, 18], [4, -1, 24, 5, 18], [9, -1, 24, 5, 20],
      ]) {
        groundPatch(K(api.def.turns[t - 1]), side, gap, [depth, 0.18, len], GRAVEL,
          { id: `catalunya-t${t}-gravel`, samples: 2 });
      }

      for (const [s0, s1] of [[0.17, 0.43], [0.47, 0.66], [0.72, 0.89]]) {
        guardrail(s0, s1, -1, 7, [0.80, 0.81, 0.83]);
        guardrail(s0, s1,  1, 7, [0.80, 0.81, 0.83]);
      }
      wall(0.94, 0.06, 1, 4.0, 1.0, [0.80, 0.80, 0.82], 0.4, 0, WRAPS);   // pit wall
      sponsorHoarding(0.188, 0.20, -1, 7.05, RAIL_ADS);   // bare rail through the tight bend: a 12 m board would stick out past it
      sponsorHoarding(0.395, 0.427, -1, 7.06, RAIL_ADS);
      sponsorHoarding(0.47, 0.50, -1, 7.16, RAIL_ADS);
      sponsorHoarding(0.63, 0.66, 1, 7, RAIL_ADS);
      sponsorHoarding(0.722, 0.76, 1, 7.15, RAIL_ADS);
      sponsorHoarding(0.85, 0.89, -1, 7.05, RAIL_ADS);
      fence(0.95, 0.08, -1, 10.3, 4, [0.74, 0.76, 0.80]);
      fence(0.13, 0.17, -1, 9, 4, [0.74, 0.76, 0.80]);
      fence(0.67, 0.71, -1, 9, 4, [0.74, 0.76, 0.80]);
      for (const s of [0.16, 0.22, 0.40, 0.46, 0.56, 0.78, 0.86]) {
        marshalPost(K(s), hash(K(s)) < 0.5 ? -1 : 1, 8.5);
      }

      // Far hills: generic low hazy Catalan countryside. A named Montseny
      // massif backdrop is UNCERTAIN (repo brief vs conflicting search notes) —
      // keep anonymous ridges, not a labelled mountain.
      const { cx, cz, radius: rad } = lapBounds();
      if (landmarkKit) landmarkKit.ridgeRing(out, {
        cx, cz, rad, pyMin, jitter: 34, skirt: 32,
        hash, onTrack, ridge,
        rings: [
          [130, 30, 150, 46, 14, 9, [0.42, 0.42, 0.26]],   // bleached near ridges
          [230, 26, 195, 60, 24, 14, [0.36, 0.37, 0.25]],
          [360, 22, 240, 74, 40, 24, [0.34, 0.36, 0.32]],  // far hazy hills (unnamed)
        ],
      });

      for (const [s, side, gap] of [
        [0.030, -1, 32], [0.155, 1, 34], [0.383, -1, 30],
        // Stadium: masts behind the B/G/C/H shells (was cone×terrace at ~0.91).
        [0.643, 1, 34], [0.700, -1, 48], [0.860, -1, 46], [0.935, 1, 48],
      ]) floodMast(K(s), side, gap, { h: 40, cool: true, pool: false, arms: 3 });

      for (const [i, s, gap] of [[0, 0.030, 46], [1, 0.045, 34], [2, 0.060, 46]]) {
        const a = anchor(K(s), 1, gap);
        const b = [a.r, a.u, a.t];
        modelGroup(`catalunya-paddock-club-${i + 1}`, {
          center: vadd(a.c, a.u, 7), size: [18, 14, 46], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(a.c, a.u, 4.2), [12, 8.4, 42], WHITE, b);
          addBox(stage, vadd(a.c, a.u, 8.8), [14.5, 0.5, 44], BONE, b);      // roof deck
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(vadd(a.c, a.r, -6.1), a.u, 5.6), [0.35, 2.4, 40],
            [0.34, 0.46, 0.56], b);
          stage._mat = MAT.METAL;
          // Pergola over the deck — every terrace here has one.
          for (let d = 0; d < 6; d++)
            addBox(stage, vadd(vadd(vadd(a.c, a.r, -1.5), a.t, (d - 2.5) * 7), a.u, 11.4),
              [11, 0.18, 0.5], SHADE, b);
          for (const t of [-1, 1])
            addCyl(stage, vadd(vadd(a.c, a.r, -6.8), a.t, t * 17), 0.18, 11.3, BONE, 6, b);
          stage._mat = 0;
        });
      }

      // Single-side hedges where both sides would share a plane.
      hedge(0.955, 0.045, -1, 16, 3.0, [0.18, 0.36, 0.18]);
      hedge(0.022, 0.078, 1, 16, 2.6, [0.19, 0.37, 0.19]);
      // Hedge on the T10 approach, behind the braking-zone stand only — not through the B/G/C rake.
      hedge(0.660, 0.695, -1, 28, 2.6, [0.19, 0.37, 0.19]);
      {
        // Cypress ranks — clear of Stadium B/G/C/H and pit boxes (clip was
        // addCone×addBox at ~0.09 / 0.69 / 0.90). Keep a short rank at pit entry
        // and one past New Holland; drop the stadium-cluster ranks.
        const CYP = [0.13, 0.28, 0.15], CYP_D = [0.10, 0.22, 0.13];
        for (const [s0, side, gap, count] of [
          [0.955, -1, 36, 3], [0.910, -1, 38, 2],
        ]) {
          for (let i = 0; i < count; i++) {
            const a = anchor(K(s0 + i * 0.008), side, gap + (i & 1) * 3.5);
            if (onTrack(a.c[0], a.c[2], 5)) continue;
            const b = [a.r, a.u, a.t];
            const h = 9 + hash(i * 13 + s0 * 100) * 3;
            addCyl(out, a.c, 0.16, h * 0.16, [0.34, 0.26, 0.18], 5, b);
            addCone(out, vadd(a.c, a.u, h * 0.10), 0.85, h * 0.55, i & 1 ? CYP : CYP_D, 6, b);
            addCone(out, vadd(a.c, a.u, h * 0.46), 0.60, h * 0.40, CYP, 6, b);
          }
        }
      }

      // Ochre farmland terrace bands — drape ON terrain (groundedSegments chords
      // buried up to 11–15 m into the hillside). Not a named massif.
      for (const [s0, s1, side, gap0] of [
        [0.145, 0.185, -1, 62], [0.340, 0.380, -1, 58],
        [0.590, 0.640, 1, 62], [0.625, 0.680, -1, 58],
      ]) {
        for (let t = 0; t < 3; t++) {
          const col = t & 1 ? OCHRE : [0.71, 0.66, 0.52];
          along(s0, s1, 14, (k) => {
            drape(k, side, gap0 + t * 14, [9, 0.14, 12], col, { res: 0.08 });
          });
        }
      }
      // Sponsor boards down the main straight on the T1 approach (they stop ~270 m short of the apex).
      sponsorHoarding(0.955, 0.100, -1, 10.1, { h: 1.25, step: 12, palette: BOARDS });
      // Braking-zone boards into Repsol (T4) and Campsa (T9) — the two
      // back-half TV shots that otherwise showed bare guardrail.
      sponsorHoarding(0.318, 0.342, 1, 9, { h: 1.1, step: 10, palette: BOARDS });
      sponsorHoarding(0.585, 0.606, -1, 9, { h: 1.1, step: 10, palette: BOARDS });

      // ── Back-half dressing: the 0.17–0.66 sweep was trees and guardrail only.
      // Stone pines (Pinus pinea) are the Vallès hillside tree around
      // Montmeló; a loose second rank well beyond the existing pines/scrub
      // (14–38 m) so the crowns never overlap the near row.
      every(26, (k) => {
        const s = k / n;
        // Skip the orange-stand corridor (K(0.145)) and the sun-terrace band (~0.36–0.41)
        // — crowns sat in those boxes (clip 0.50–1.19 m).
        if (!((s > 0.20 && s < 0.35) || (s > 0.42 && s < 0.556))) return;
        const h = hash(k * 43 + 11);
        if (h < 0.45) return;
        stonePine(k, h < 0.72 ? 1 : -1, 52 + h * 22, 10 + h * 5,
          h < 0.6 ? [0.20, 0.33, 0.17] : [0.16, 0.29, 0.15], { spread: 1.1 });
      });
      // Broadcast camera towers on the outside of the long corners (T3, Repsol,
      // Campsa, La Caixa) — the familiar high-angle feeds of this circuit.
      for (const [s, side, gap] of [[0.240, -1, 26], [0.352, 1, 24], [0.612, -1, 26], [0.735, 1, 36]]) {
        cameraTower(K(s), side, gap, { h: 14, col: [0.60, 0.62, 0.66] });
      }
      if (circuitKit) {
        // Marshal shelter on the T3-exit straight before the T4 (Repsol) braking zone (La Caixa already has a post).
        circuitKit.marshalShelter({
          id: "kit:catalunya:t5-marshal", frac: 0.300, side: 1, gap: 10, size: [3, 3, 3],
        });
        // Recovery truck bay behind the Campsa run-off.
        circuitKit.recoveryBay({
          id: "kit:catalunya:campsa-recovery", frac: 0.598, side: -1, gap: 30, size: [12, 5, 16],
        });
      }
    };
