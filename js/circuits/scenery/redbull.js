/* Apex 26 — REDBULL scenery (data only), split out of js/circuits/redbull.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["redbull"] =
  function (api) {
      const { K, lapBounds, out, MAT, n, px, pz, py, pyMin, hw, ds, hash, every, addBox, addFrustum, vadd, mountain, hedge, grandstandEx, spectatorHill, bleacher, scaffoldStand, broadleafFall, building, motorhome, tower, billboard, marshalPost, fence, guardrail, tyreWall, wall, anchor, along, addCyl, addCone, addPrism, onTrack, forestEdge, ATM, pal, drape, drapeRun, modelGroup, overheadSpan, cameraTower, broadcastCompound, landmarkKit } = api;
      // Shared pre-cull: the same onTrack question backdrop asks, before the
      // hill is staged (295 per build before the wrapper). The skip stays silent.
      const backdrop = SceneryGuards.preCullBackdrop(api);


      if (ATM && ATM.alpineGreen) {
        Object.assign(pal, ATM.alpineGreen, { runoff: [0.32, 0.52, 0.24] });
      }

      const { cx, cz, radius: rad } = lapBounds();
      const ranges = [
        { extra: 210, wMin: 160, hMin: 48, hVar: 56, count: 14, seg: 5, opts: { forest: [0.15, 0.28, 0.16], rock: [0.36, 0.34, 0.32], snow: [0.90, 0.92, 0.96], snowline: 0.75, rough: 0.40 } },
        { extra: 480, wMin: 280, hMin: 140, hVar: 100, count: 10, seg: 4, opts: { forest: [0.28, 0.38, 0.30], rock: [0.48, 0.50, 0.54], snow: [0.94, 0.95, 0.99], snowline: 0.50, rough: 0.32 } },
      ];
      for (const rg of ranges) {
        const ring = rad + rg.extra;
        const span = 2 * Math.PI * ring / rg.count;
        for (let i = 0; i < rg.count; i++) {
          const h = hash(i * 7 + rg.extra), j = hash(i * 19 + rg.extra + 3);
          const a = (i + (j - 0.5) * 0.35) / rg.count * 6.2832;
          const w = Math.max(rg.wMin + h * 110, span * 1.55);
          // The lap is elongated: a ring peak at the long-axis ends can sit
          // inside its own footprint of a parallel stretch, and mountain()
          // drops it (2 per build). Step it outward until its reach clears.
          let rr = ring;
          for (let push = 0; push < 5 && onTrack(cx + Math.cos(a) * rr, cz + Math.sin(a) * rr, 0.7 * w + 15); push++) rr += 80;
          mountain(cx + Math.cos(a) * rr, cz + Math.sin(a) * rr, pyMin,
                   w, rg.hMin + h * rg.hVar, Object.assign({ seg: rg.seg, seed: i * 13 + rg.extra }, rg.opts));
        }
      }

      every(9, (k) => {
        const hv = hash(k * 31 + 7);
        if (hv < 0.25) return;
        // Closer green foothills 80–130 m out, wide and low (Styrian meadow rolls).
        backdrop(k, hv < 0.55 ? -1 : 1, 80 + hv * 50,
                 [90 + hv * 70, 28 + hv * 18, 55 + hv * 35],
                 [0.18 + hv * 0.06, 0.40 + hv * 0.06, 0.18]);
      });
      every(14, (k) => {
        const hv = hash(k * 53 + 19);
        if (hv < 0.30) return;
        // Farther wooded hills 160–240 m out, taller for layered Alpine depth.
        backdrop(k, hv < 0.58 ? -1 : 1, 160 + hv * 80,
                 [110 + hv * 80, 42 + hv * 28, 70 + hv * 40],
                 [0.14 + hv * 0.08, 0.32 + hv * 0.08, 0.15]);
      });

      // canopy-clearance aware so trees never clip through guardrails/fences.
      // Sector 1 (start straight + T1 climb): left side forest backing the climb.
      // Open between 0.083 and 0.092: the sightline up the straight to the bull (#16577).
      for (const [s0, s1] of [[0.0, 0.083], [0.092, 0.18]]) forestEdge(s0, s1, -1, 10, { density: 0.55, hMin: 9, hMax: 16,
        col: [0.10, 0.26, 0.13], col2: [0.18, 0.38, 0.18], pineFrac: 0.70 });
      // Right side approach and crest: mixed alpine, sparser to let hills show.
      forestEdge(0.0, 0.18, 1, 16, { density: 0.42, hMin: 8, hMax: 14,
        col: [0.12, 0.28, 0.14], col2: [0.20, 0.40, 0.18], pineFrac: 0.65 });

      // Sector 2 (T3 Remus descent + back straight): dense Alpine pine on both sides.
      forestEdge(0.20, 0.48, -1, 9, { density: 0.65, hMin: 10, hMax: 18,
        col: [0.09, 0.23, 0.11], col2: [0.16, 0.34, 0.16], pineFrac: 0.75 });
      const remusForest = { density: 0.50, hMin: 9, hMax: 15,
        col: [0.11, 0.25, 0.12], col2: [0.18, 0.36, 0.17], pineFrac: 0.68 };
      // Leave a small opening in the near treeline for the quarter-lap scenery orbit.
      forestEdge(0.20, 0.253, 1, 10, remusForest);
      forestEdge(0.258, 0.48, 1, 10, remusForest);

      // Sector 3 (long back straight + stadium): lighter mixed forest, let grandstands show.
      forestEdge(0.50, 0.70, -1, 10, { density: 0.45, hMin: 8, hMax: 14,
        col: [0.12, 0.28, 0.14], col2: [0.22, 0.42, 0.20], pineFrac: 0.60 });
      forestEdge(0.50, 0.70, 1, 10, { density: 0.38, hMin: 8, hMax: 13,
        col: [0.14, 0.30, 0.15], col2: [0.22, 0.42, 0.20], pineFrac: 0.58 });

      // Final sector / stadium bowl: sparse scattered trees at the margins.
      forestEdge(0.70, 0.97, -1, 12, { density: 0.30, hMin: 8, hMax: 13,
        col: [0.13, 0.28, 0.14], col2: [0.22, 0.40, 0.20], pineFrac: 0.60 });
      forestEdge(0.70, 0.97, 1, 12, { density: 0.25, hMin: 7, hMax: 12,
        col: [0.14, 0.30, 0.15], col2: [0.24, 0.42, 0.20], pineFrac: 0.55 });

      // Trackside — matched to the real ring (sources: FIA 2024 circuit-update
      // note fia.com/news/f1-ringing-changes-how-fia-finding-limit-red-bull-ring-
      // thanks-key-circuit-updates; formula1.com "EXPLAINED: How key changes to
      // the Red Bull Ring…" 2024; pitpass.com/59498 for the 2017 barrier work).
      //  * Run-off is PAVED ASPHALT (the "asphalt verge" whose grip caused the
      //    2023 track-limits flood), not meadow: the old green pans read as grass.
      //    At T1, T3, T4 and T9-T10 it is painted in wide red/white candy stripes
      //    (aerial: commons.wikimedia.org, Vanessa Machelett, CC BY-SA 4.0, via the
      //    permanent-circuit reference gallery); T7-T8 stays plain grey.
      //  * Since 2024 a gravel strip sits directly behind the exit kerb at T1, T3,
      //    T4, T6 (1.8 m past the white line) and a 2.5 m strip at the T9 and T10
      //    exits on the LEFT, with "the usual asphalt run-off" beyond it.
      //  * Tyre barriers were deepened at T4, T7 and T8 (2017); they stand IN
      //    FRONT of the Armco at the back of the run-off, not behind a rail 3 m
      //    off the kerb. Elsewhere Armco + catch fence stays close to the road.
      const rbRed = [0.82, 0.10, 0.16], rbNavy = [0.10, 0.14, 0.40], rbYel = [0.95, 0.80, 0.10];
      const RB_ASPHALT = [0.30, 0.30, 0.32], RB_GRAVEL = [0.66, 0.60, 0.50];
      const RAIL = [0.86, 0.86, 0.90], MESH = [0.74, 0.76, 0.80];
      // Left (-1) = outside of the right-handers.
      // [s0, s1, barrier gap, tyre cap | null, candy stripes, gravel strip]
      // Gap stays 8 m: the Red Bull foundation spec wants >99 % of barrier sides within 8.99 m
      // of the road edge (wallStats tightFrac); the rail sits 0.8 m behind the tyres, inside it.
      const RB_RUNOFF = [
        [0.080, 0.130, 8, rbRed, true, true],    // T1 Niki Lauda: tyre wall at the back of the asphalt
        [0.2785, 0.3285, 8, rbYel, true, true],  // T3 Remus hairpin
        [0.467, 0.517, 8, rbRed, true, true],    // T4 Schlossgold (tyres deepened 2017)
        [0.700, 0.770, 8, rbNavy, false, false],  // T7-T8 (tyres deepened 2017)
        [0.856, 0.886, 8, null, true, true],     // T9 Jochen Rindt exit: asphalt beyond the gravel strip
        [0.909, 0.940, 8, null, true, true],     // T10 exit onto the pit straight
      ];
      let rbAt = 0;
      for (const [s0, s1, g, cap] of RB_RUNOFF) {
        guardrail(rbAt, s0, -1, 3.2, RAIL);
        fence(rbAt, s0, -1, 4.2, 4.5, MESH);
        if (cap) tyreWall(s0, s1, -1, g, cap);
        guardrail(s0, s1, -1, g + 0.8, RAIL);
        fence(s0, s1, -1, g + 1.8, 4.5, MESH);
        rbAt = s1;
      }
      guardrail(rbAt, 1.0, -1, 3.2, RAIL);
      fence(rbAt, 1.0, -1, 4.2, 4.5, MESH);
      // Sponsor boards in 36 m one-colour blocks (#15316): navy, red and yellow between the armco and the fence, as on the real edge.
      {
        const NVY = [0.08, 0.12, 0.36], RED = [0.82, 0.10, 0.16], YEL = [0.95, 0.80, 0.10], WHT = [0.93, 0.93, 0.94];
        for (const [s0, s1, side, gap, a, b] of [
          [0.948, 0.062, -1, 3.7, NVY, YEL],   // start straight
          [0.08, 0.126, -1, 9.3, RED, NVY],   // T1, outside
          [0.216, 0.246, 1, 3.7, NVY, RED],   // T2, outside
          [0.28, 0.326, -1, 9.3, NVY, YEL],   // T3, outside
          [0.47, 0.515, -1, 9.3, RED, WHT],   // T4, outside
          [0.59, 0.618, 1, 3.7, NVY, WHT],   // T5, outside
          [0.704, 0.766, -1, 9.3, NVY, RED],   // T8, outside
          [0.86, 0.884, -1, 9.3, YEL, NVY],   // after T9
        ]) api.sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, style: "panel", palette: [a, a, a, b, b, b] });
      }
      guardrail(0.0, 1.0, 1, 3.2, RAIL);
      fence(0.0, 1.0, 1, 4.2, 4.5, MESH);

      // Paint the run-off: gravel strip behind the kerb, asphalt out to the barrier.
      // Draped decals (colour only; the kerb and its grip are #7703's, not here).
      // Candy stripes run ACROSS the run-off, ~8 m bands, red then white.
      const RB_GRAVEL_AT = 1.2, RB_GRAVEL_D = 2.0, RB_STRIPE = 8;
      const RB_CANDY = [[0.80, 0.12, 0.13], [0.90, 0.90, 0.90]];
      for (const [s0, s1, g, , candy, gravel] of RB_RUNOFF) {
        const len = (s1 - s0) * n * ds, s = (s0 + s1) / 2;
        const at = gravel ? RB_GRAVEL_AT + RB_GRAVEL_D : RB_GRAVEL_AT;
        const depth = g - at - 0.4;
        if (gravel) drapeRun(s, -1, RB_GRAVEL_AT, [RB_GRAVEL_D, 0.18, len], RB_GRAVEL, 0.06, len);
        if (!candy) { drapeRun(s, -1, at, [depth, 0.18, len], RB_ASPHALT, 0.03, len); continue; }
        const bands = Math.max(2, Math.round(len / RB_STRIPE)), bl = len / bands;
        for (let i = 0; i < bands; i++) {
          const si = s0 + (i + 0.5) * bl / (n * ds);
          // One tile per band: drapeRun lays ~20 m stations, which stretched the 8 m bands.
          drape(K(si), -1, at, [depth, 0.18, bl], RB_CANDY[i & 1], { res: (i & 1) ? 0.09 : 0.03, line: true });
        }
      }
      // T6 (left-hander, outside on +1): gravel strip only, inside the Armco.
      drapeRun(0.689, 1, RB_GRAVEL_AT, [1.6, 0.18, 0.022 * n * ds], RB_GRAVEL, 0.06);
      const RB_HILL_CROWD = [
        [1.00, 0.58, 0.05], [0.98, 0.62, 0.10], [0.94, 0.66, 0.22],
        [0.90, 0.90, 0.92], [0.80, 0.80, 0.84],
        [0.10, 0.14, 0.40], [0.14, 0.18, 0.46], [0.18, 0.22, 0.50],
        [0.20, 0.20, 0.24],
      ];
      const rbSpan = (s, len) => { const h = (len / 2) / (ds * n); return [s - h, s + h]; };

      // Marshal posts spaced around the lap: white towers with an orange roof (#7760 B6).
      for (const [s, side] of [[0.05, -1], [0.15, 1], [0.27, -1], [0.40, 1], [0.52, -1], [0.66, 1], [0.80, -1], [0.92, 1]]) {
        marshalPost(Math.round(n * s) % n, side, 5.5, { style: "watchtower" });
      }

      // Trackside advertising hoardings around the lap.
      for (const [s, side, col] of [
        [0.04, 1, rbRed], [0.12, 1, rbNavy], [0.18, -1, rbYel], [0.335, 1, rbRed],
        [0.44, -1, rbNavy], [0.58, 1, rbRed], [0.68, -1, rbYel], [0.82, 1, rbNavy], [0.88, -1, rbRed],
      ]) billboard(Math.round(n * s) % n, side, 7, 11, 3.4, col);

      // Paddock on the PIT side (+1, as at the real ring): the engine's complex
      // reaches hw + 14 m (garage line) + 12.8 m bays, so The Wing's inner face
      // (38 - 7.25) and the motorhomes (gap 48; three more at 66-68, K(0.975/0.02/0.055)) stand clear behind the garages.
      // The pit-straight grandstands face them from -1 (below).
      {
        const a = anchor(K(0), 1, 38);
        modelGroup("redbull-wing", {
          center: vadd(a.c, a.u, 6),
          size: [14.5, 12.5, 70],
          basis: [a.r, a.u, a.t],
        }, (stage) => {
          addBox(stage, vadd(a.c, a.u, 3.2), [11, 8, 70], [0.92, 0.93, 0.95], [a.r, a.u, a.t]);
          addBox(stage, vadd(a.c, a.u, 11), [14, 0.7, 66], [0.86, 0.88, 0.92], [a.r, a.u, a.t]);
          // A closed upper gallery carries the canopy. Its floor and ceiling
          // already belong to the concrete plinth and roof. No internal posts.
          const at = (x, y, z) => vadd(vadd(vadd(a.c, a.r, x), a.u, y), a.t, z);
          const panel = (x, low, high, left, right, tint, inside = 0) =>
            TrackGeom.emit(stage, [at(x, low, left), at(x, high, left),
              at(x, high, right), at(x, low, right)], tint, at(inside, low, 0));
          const glass = [0.23, 0.38, 0.52];
          stage._mat = MAT.GLASS;
          panel(-5.59, 3.46, 6.43, -33, 33, [0.13, 0.23, 0.35]);
          for (const end of [-1, 1]) {
            panel(end * 4.72, 7.16, 10.70, -31.6, 31.6, glass);
            const z = end * 31.6;
            TrackGeom.emit(stage, [at(-4.72, 7.16, z), at(4.72, 7.16, z),
              at(4.72, 10.7, z), at(-4.72, 10.7, z)], glass, a.c);
          }
          stage._mat = MAT.METAL;
          addBox(stage, at(-5.92, 7.09, 0), [2.26, 0.38, 65], RAIL, [a.r, a.u, a.t]);
          panel(-7.13, 6.93, 7.24, -32.3, 32.3, rbRed);
          panel(-7.08, 10.69, 11.28, -32.9, 32.9, rbNavy);
          panel(7.08, 10.69, 10.88, -32, 32, [1.0, 0.96, 0.80]);
          // Baked mullions and two-sided flat-bar balcony guards. The strip
          // behind a window is solid, the upper rail can be seen from both sides.
          for (let j = -4; j <= 4; j++) {
            const z = j * 7.82;
            panel(-5.68, 3.28, 6.97, z - 0.22, z + 0.22, RAIL);
            panel(-4.81, 7.20, 10.69, z - 0.17, z + 0.17, RAIL);
          }
          for (const inside of [0, -8]) {
            panel(-6.89, 8.11, 8.25, -31.7, 31.7, MESH, inside);
            for (let j = -2; j <= 2; j++) {
              const z = j * 15.65;
              panel(-6.89, 7.24, 8.11, z - 0.11, z + 0.11, MESH, inside);
            }
          }
          stage._mat = 0;
          // Flared upper bays carry the existing broad canopy down to the gallery.
          stage._mat = MAT.METAL;
          for (const z of [-30.8, -15.65, 0, 15.65, 30.8]) {
            const bracket = [at(-4.76, 8.13, z), at(-6.95, 10.66, z), at(-6.01, 10.66, z), at(-4.76, 9.12, z)];
            for (const sign of [-1, 1]) TrackGeom.emit(stage, bracket, RAIL, at(-5, 9, z + sign));
          }
          panel(-7.14, 10.74, 11.25, -7.74, 7.74, rbRed);
          stage._mat = 0;
        }, { required: true });
      }
      motorhome(K(0), 1, 48, 18, 9, 22, { wall: [0.88, 0.90, 0.93], window: [0.20, 0.30, 0.42] });
      motorhome(K(0.04), 1, 48, 16, 7, 18, { wall: [0.80, 0.82, 0.86], window: [0.22, 0.32, 0.42] });
      motorhome(K(0.96), 1, 48, 16, 8, 20, { wall: [0.86, 0.88, 0.92], window: [0.20, 0.30, 0.42] });
      // Race-control / media tower over the start.
      tower(K(0.01), 1, 52, 9, 26, { col: [0.80, 0.82, 0.86], cap: true, capCol: rbNavy, mast: 7 });

      const scoringGantry = (s, h, id) => {
        const k = K(s), col = [0.12, 0.13, 0.16];
        for (const side of [-1, 1]) {
          const a = anchor(k, side, 4.0);
          addCyl(out, a.c, 0.3, h, col, 6, [a.r, a.u, a.t]);
        }
        overheadSpan({
          id,
          frac: s,
          clearance: h - 0.45,
          thickness: 0.9,
          depth: 1.4,
          supportGap: 4.0,
          span: hw[k] * 2 + 10,
          color: col,
          required: true,
        });
      };
      scoringGantry(0.005, 7.5, "redbull-start-gantry");
      scoringGantry(0.045, 7.0, "redbull-scoring-gantry");

      // Pit-lane side (+1): the engine's pit complex (0.952-0.026) owns the
      // lane tarmac past the verge. There the pole stood on the verge but the
      // complex took the 3 m cross-arm and the outer head, leaving the inner
      // head floating 8.8 m up (float-audit, five spots). Its canopy
      // luminaires light that side; these lamps resume past the pit exit.
      const pitSideLamp = (k) => { const f = k / n; return f > 0.945 || f < 0.055; };
      along(0.96, 0.08, 60, (k) => {
        for (const side of [-1, 1]) {
          if (side === 1 && pitSideLamp(k)) continue;
          // SRTM bowl at the pit exit: lamp heads on +1 near frac 0.044 sat
          // ~9 m over the dropped verge (float-audit after elevation bake).
          if (side === 1 && (k / n) > 0.035 && (k / n) < 0.06) continue;
          const a = anchor(k, side, 3.8);
          // continue, NOT return: `return` leaves the whole along() callback, so
          // a pole rejected on side -1 silently took side +1 with it — half the
          // lamps on this stretch never existed. Same shape as the hash guard
          // in the hedge loop below, which got this right.
          if (onTrack(a.c[0], a.c[2], 2)) continue;
          // pole
          addCyl(out, a.c, 0.12, 9.5, [0.74, 0.74, 0.78], 5, [a.r, a.u, a.t]);
          // cross-arm
          addBox(out, vadd(a.c, a.u, 9.5), [3.0, 0.18, 0.18], [0.70, 0.70, 0.74], [a.r, a.u, a.t]);
          // two lamp heads (warm white for Styrian sun effect at dusk)
          for (const ox of [-1.2, 1.2]) {
            addBox(out, vadd(vadd(a.c, a.r, ox), a.u, 9.2), [0.55, 0.28, 0.55], SceneryLamps.lit([0.98, 0.96, 0.82], api.night), [a.r, a.u, a.t]);
          }
          // Hand-built pole: register its lens so a dusk/night session lights it.
          api.lampPost({ pos: vadd(a.c, a.u, 9.0), k, side, kind: "halogen" });
        }
      });
      // Grandstand lamp posts flanking the stadium bowl (s≈0.70–0.95).
      // Scenery-orbit eye (az 45 / dist 45) sits ~22.5 m past the verge on +1;
      // posts at dist 18 put a grey pillar through the f75 frame (#3364). Seat
      // +1 past the orbit ring; −1 stays on the near bowl rim.
      // Lens at 19.5 m up × 18–36 m out is past the theme halogen radius (~36 m);
      // carry throw×1.5 like floodMast (identity.js) so the pool reaches the road
      // (lamp-fixture-anchor: 14 short by up to 10.4 m after the orbit push).
      along(0.70, 0.96, 80, (k) => {
        for (const side of [-1, 1]) {
          const a = anchor(k, side, side === 1 ? 36 : 18);
          if (onTrack(a.c[0], a.c[2], 3)) continue;   // per-side reject, not per-node (see above)
          addCyl(out, a.c, 0.18, 20, [0.70, 0.70, 0.74], 5, [a.r, a.u, a.t]);
          // floodlight head cluster
          addBox(out, vadd(a.c, a.u, 20), [4.5, 0.5, 1.2], SceneryLamps.lit([0.95, 0.92, 0.78], api.night), [a.r, a.u, a.t]);
          addBox(out, vadd(vadd(a.c, a.t, 0.8), a.u, 19.6), [4.5, 0.5, 1.2], SceneryLamps.lit([0.95, 0.92, 0.78], api.night), [a.r, a.u, a.t]);
          const lens = vadd(a.c, a.u, 19.5);
          const kk = M4.wrapIndex(k, n);
          const throwR = Math.hypot(lens[0] - px[kk], lens[1] - py[kk], lens[2] - pz[kk]);
          api.lampPost({ pos: lens, k, side, kind: "halogen",
            radius: Math.min(110, throwR * 1.5) });
        }
      });

      {
        // A grassy rise outside the T1 exit, its crown 7 m over the road, so bull and grass show
        // over the T1 wall all the way up the pit straight. At dist 70 it stood on the lap's low ground,
        // 20 m under the road and behind its bank (#16577).
        const kb = Math.round(n * 0.09) % n;
        const a = anchor(kb, -1, 45), crown = py[kb] + 7, back = vadd(a.c, a.r, -12);
        a.c = [a.c[0], crown, a.c[2]];
        out._mat = MAT.FOLIAGE;
        addFrustum(out, [a.c[0], crown - 11, a.c[2]], 33, 16, 11, [0.28, 0.52, 0.22], 14);
        addCone(out, a.c, 16, 0.7, [0.28, 0.52, 0.22], 14);   // a frustum has no top: close the crown
        // The bank falls away past the terrain ribbon: this tier carries the rise to the low ground.
        addFrustum(out, [back[0], pyMin - 3, back[2]], 56, 45, crown - 10.9 - (pyMin - 3), [0.27, 0.51, 0.215], 14);
        addCone(out, [back[0], crown - 10.9, back[2]], 45, 4, [0.27, 0.51, 0.215], 14);
        out._mat = 0;
        // Near-black at night is a hole in the sky, so the bull takes the tone of a floodlit bronze then. No
        // lampPost lights it: one here makes the shared masts drop or shift five road lamps round T1.
        const white = [0.90, 0.90, 0.93], dark = api.night ? [0.80, 0.66, 0.48] : [0.10, 0.10, 0.12];
        modelGroup("redbull-bull-plaza", {
          center: vadd(a.c, a.u, 14),
          size: [30, 28, 28],
          basis: [a.r, a.u, a.t],
        }, (stage) => {
          const xyz = (r, h, t) => vadd(vadd(vadd(a.c, a.r, r), a.u, h), a.t, t);

          // Spielberg's sculpture seen from the climb. The white arc is a hollow
          // band with an exposed inside edge. The bull is a single tapered shell.
          const rib = (j, radius, t) => {
            const angle = j * Math.PI / 7;
            return xyz(Math.cos(angle) * radius, Math.sin(angle) * radius * 1.76, t);
          };
          const sheet = (vertices, color, ref) => TrackGeom.emit(stage, vertices, color, ref);
          stage._mat = MAT.METAL;
          for (let j = 0; j < 7; j++) {
            const inside = rib(j + 0.5, 13.7, 0);
            for (const t of [-1.12, 1.12])
              sheet([rib(j, 12.9, t), rib(j, 14.6, t), rib(j + 1, 14.6, t), rib(j + 1, 12.9, t)], white, inside);
            for (const r of [12.9, 14.6])
              sheet([rib(j, r, -1.12), rib(j, r, 1.12), rib(j + 1, r, 1.12), rib(j + 1, r, -1.12)], white, inside);
          }
          const station = (t, w, lo, hi) => [xyz(-w, lo, t), xyz(w, lo, t), xyz(w, hi, t), xyz(-w, hi, t)];
          const ribs = [station(-7, 2, 5.7, 9.4), station(2, 3.4, 5.2, 12.3),
            station(6, 1.9, 8.6, 11.3), station(9.3, 1.1, 7.2, 9.6)];
          for (let i = 0; i < 3; i++) {
            const a0 = ribs[i], a1 = ribs[i + 1];
            for (let j = 0; j < 4; j++) {
              const k = (j + 1) % 4;
              sheet([a0[j], a0[k], a1[k], a1[j]], j === 2 ? [0.29, 0.25, 0.22] : dark, xyz(0, 9, i ? 6 : 0));
            }
          }
          sheet(ribs[0], dark, xyz(0, 9, 0));
          sheet(ribs[3], dark, xyz(0, 9, 0));
          for (const side of [-1, 1]) {
            // Swept horns and four splayed, triangular legs, seated in the plinth.
            const horn = [xyz(side, 10.08, 7), xyz(1.6 * side, 10, 8), xyz(1.8 * side, 9.86, 6.5)];
            for (let j = 0; j < 3; j++)
              sheet([horn[j], horn[(j + 1) % 3], xyz(3.93 * side, 13.8, 8.4)], white, xyz(1.48 * side, 10.05, 7.1));
            for (const t of [-4.8, 2.65]) {
              const top = [xyz(0.86 * side, 6.48, t - 0.7), xyz(2.62 * side, 6.48, t), xyz(1.02 * side, 6.48, t + 1.25)];
              const toe = xyz(2.34 * side, 1.28, t * 1.21);
              for (let j = 0; j < 3; j++)
                sheet([top[j], top[(j + 1) % 3], toe], dark, xyz(1.56 * side, 6.27, t));
            }
          }
          addBox(stage, xyz(0, 0.8, -0.6), [8.5, 1.6, 12], [0.55, 0.56, 0.58], [a.r, a.u, a.t]);
          stage._mat = 0;
          }, { required: true });
      }

      tower(K(0.01), 1, 30, 6.5, 40, { col: rbNavy, seg: 6, cap: true, capCol: rbRed, mast: 6 });
      tower(K(0.03), -1, 32, 5.5, 36, { col: [0.95, 0.60, 0.15], seg: 6, cap: true, capCol: rbRed, mast: 5 });
      tower(K(0.50), -1, 34, 5.5, 32, { col: rbRed, seg: 6, cap: true, capCol: [0.95, 0.95, 0.97], mast: 5 });
      tower(K(0.90), 1, 30, 6, 36, { col: [0.92, 0.93, 0.95], seg: 6, cap: true, capCol: rbRed, mast: 5 });
      tower(K(0.96), -1, 28, 5, 32, { col: rbNavy, seg: 6, cap: true, capCol: [0.95, 0.65, 0.10], mast: 5 });

      // Big freestanding sponsor billboards (oversized hoardings on the hills).
      billboard(Math.round(n * 0.18) % n, -1, 20, 20, 8, [0.95, 0.60, 0.15]);
      billboard(Math.round(n * 0.22) % n, 1, 22, 22, 7, rbRed);
      billboard(Math.round(n * 0.62) % n, -1, 24, 20, 6, rbNavy);
      billboard(Math.round(n * 0.74) % n, 1, 18, 18, 7, [0.70, 0.70, 0.72]);

      const shell = [0.40, 0.41, 0.46];
      grandstandEx(0.985, -1, 24, 30, shell, rbRed, { tiers: 2, roof: "cantilever", suites: true, endWalls: true, h: 13 });
      grandstandEx(0.005, -1, 24, 30, shell, rbNavy, { tiers: 2, roof: "truss", suites: true, pylons: true, h: 13 });
      grandstandEx(0.04, -1, 17, 30, shell, rbRed, { roof: "cantilever", h: 11 });
      grandstandEx(0.07, -1, 14, 26, shell, rbNavy, { roof: "flat", h: 11 });

      // Steiermark / Niki Lauda Kurve stand — uncovered multi-tier OUTSIDE T1
      // (apex ≈ 0.085). Official name Tribüne Steiermark; T1 renamed for Lauda
      // (redbullring.com; formula1.com 2019 rename). Seat rows rise away from
      // the track (positive rake); no roof — Steiermark is uncovered
      // (oversteer48.com/steiermark-grandstand-red-bull-ring-austria/).
      {
        // Just past T1 apex (0.085): at the apex itself every +1 footprint hits
        // the parallel climb (modelGroup "footprint rejected"). Steiermark
        // extends past the apex toward the runoff (oversteer48).
        const sLauda = 0.096;
        // Tiers were 22–36 m: the outer fascia sat in the scenery-orbit wedge
        // on the T1 exit. Seat the bank past the orbit eye (~30 m gap).
        const a0 = anchor(K(sLauda), 1, 38);
        if (!onTrack(a0.c[0], a0.c[2], 8)) {
          modelGroup("redbull-lauda-kurve-stand", {
            center: vadd(a0.c, a0.u, 7),
            size: [12, 14, 40],
            basis: [a0.r, a0.u, a0.t],
          }, (stage) => {
            const len = 36;
            for (let t = 0; t < 5; t++) {
              const ai = anchor(K(sLauda), 1, 30 + t * 2.6);
              const bi = [ai.r, ai.u, ai.t];
              const h = 1.5 + t * 1.8;
              const tierLen = len - t * 1.2;
              const shellCol = t % 2 ? [0.42, 0.43, 0.48] : [0.38, 0.39, 0.44];
              addBox(stage, vadd(ai.c, ai.u, h * 0.5), [3.2, h, tierLen], shellCol, bi);
              // Wrap each tier face and its leading edge. Use its own local
              // frame on the bank so a strip cannot sink into the next step.
              const pt = (r, y, z) => vadd(vadd(vadd(ai.c, ai.r, r), ai.u, y), ai.t, z);
              const tint = t % 2 ? rbRed : rbNavy;
              const half = tierLen * 0.46;
              TrackGeom.emit(stage, [pt(-1.68, h - 0.82, -half), pt(-1.68, h, -half),
                pt(-1.68, h, half), pt(-1.68, h - 0.82, half)], tint, ai.c);
              TrackGeom.emit(stage, [pt(-1.68, h + 0.05, -half), pt(-0.9, h + 0.05, -half),
                pt(-0.9, h + 0.05, half), pt(-1.68, h + 0.05, half)], tint, ai.c);
              const tread = [0.88, 0.87, 0.81];
              TrackGeom.emit(stage, [pt(-1.74, h + 0.14, -1.2), pt(1.05, h + 0.14, -1.2),
                pt(1.05, h + 0.14, 1.2), pt(-1.74, h + 0.14, 1.2)], tread, ai.c);
              TrackGeom.emit(stage, [pt(-1.76, h - 1.21, -1.2), pt(-1.76, h + 0.14, -1.2),
                pt(-1.76, h + 0.14, 1.2), pt(-1.76, h - 1.21, 1.2)], [0.72, 0.73, 0.69], ai.c);
            }
            const aB = anchor(K(sLauda), 1, 44);
            addBox(stage, vadd(aB.c, aB.u, 6), [2.0, 12, len - 4], [0.40, 0.41, 0.46],
              [aB.r, aB.u, aB.t]);
            // Brand fascia only — Steiermark has no roof canopy.
            const aT = anchor(K(sLauda), 1, 36);
            addBox(stage, vadd(aT.c, aT.u, 12.83), [5.4, 1.12, len - 3], rbNavy,
              [aT.r, aT.u, aT.t]);
            const rail = (x, y, z, size, col) => addBox(stage,
              vadd(vadd(vadd(aT.c, aT.r, x), aT.u, y), aT.t, z), size, col, [aT.r, aT.u, aT.t]);
            const steel = [0.74, 0.75, 0.77];
            for (const z of [-12.8, 12.8]) rail(1.68, 9.05, z, [0.49, 6.86, 0.49], steel);
            // Two-sided steel straps at the aisle and ends. Keep the
            // bars on the first step instead of projecting onto the bank.
            const bar = (y, z) => vadd(vadd(vadd(aT.c, aT.r, -7.48), aT.u, y), aT.t, z);
            for (const side of [-1, 1]) {
              const near = side * 1.33, far = side * 16.28;
              for (const dir of [-1, 1]) {
                const ref = vadd(aT.c, aT.r, -7.48 + dir);
                TrackGeom.emit(stage, [bar(4.0, near), bar(4.18, near), bar(4.18, far), bar(4.0, far)], steel, ref);
                for (const z of [1.46, 8.80, 16.15])
                  TrackGeom.emit(stage, [bar(2.38, side * z - 0.13), bar(4.0, side * z - 0.13),
                    bar(4.0, side * z + 0.13), bar(2.38, side * z + 0.13)], steel, ref);
              }
            }
            // Join the trim to the fascia, keeping the stand open above.
            addBox(stage, vadd(aT.c, aT.u, 13.59), [5.3, 0.46, len - 9], rbRed,
              [aT.r, aT.u, aT.t]);
            const xyz = (r, h, t) => vadd(vadd(vadd(aT.c, aT.r, r), aT.u, h), aT.t, t);
            const face = (r, bottom, top, l, u, color, ref = 0) =>
              TrackGeom.emit(stage, [xyz(r, bottom, l), xyz(r, top, l), xyz(r, top, u), xyz(r, bottom, u)],
                color, xyz(ref, bottom, l));

            // Carry the red-white-red motif on the upper edge above the trees.
            for (const z of [-11, -6, 6, 11]) {
              const color = Math.abs(z) === 11 ? rbRed : RAIL;
              face(-2.78, 12.31, 13.35, z - 2.48, z + 2.48, color);
            }
          }, { required: true });
        }
      }

      {
        const total = ds * n; // metres per lap (== track.total)
        const mToFrac = (m) => m / total;
        // Scenery survey orbit (az 45 / el 22 / dist 45) puts the eye ~29.5 m
        // lateral on +1 (~22.5 m past the verge). Climb shells at gap 8–9.5
        // swallowed that eye at f17 and put white roofs through f25 (#3364);
        // seat the +1 climb past the orbit ring. Gaps stay staggered so
        // neighbouring shells do not re-coplanar.
        const ORBIT_GAP = 30;
        const segs = [
          // Red Bull climb stand (largest permanent stand after T1 exit) —
          // Steiermark / Lauda Kurve owns the T1 apex as a named modelGroup above.
          { len: 100, gap: ORBIT_GAP,     h: 12, tiers: 2, roof: "cantilever", suites: true, livery: "crimson" },
          { len: 115, gap: ORBIT_GAP + 0.5, h: 13, tiers: 2, roof: "truss",      suites: true, pylons: true, shell: rbNavy, crowd: rbNavy },
          // Remus crest — tallest point. Was roof:"truss": measured via
          // float-audit, one bay of the truss's per-bay cross-braces lost
          // the support chain to the roof deck (same class as
          // albert_park's chicane-complex stand); switched to the solid
          // cantilever slab used by five of the other seven stands here.
          { len: 120, gap: ORBIT_GAP + 1.0, h: 14, tiers: 2, roof: "cantilever", suites: true, pylons: true, livery: "crimson" },
          { len: 110, gap: ORBIT_GAP + 0.5, h: 12, tiers: 2, roof: "cantilever", suites: true, shell: rbNavy, crowd: rbNavy },
          { len: 80,  gap: ORBIT_GAP + 1.5, h: 11, tiers: 1, roof: "cantilever", livery: "crimson" },
        ];
        let sCursor = 0.135; // after Steiermark / Lauda Kurve just past T1 apex
        segs.forEach((seg, i) => {
          const halfFrac = mToFrac(seg.len) / 2;
          const sCenter = sCursor + halfFrac;
          const opts = {
            h: seg.h, tiers: seg.tiers, roof: seg.roof, suites: !!seg.suites,
            pylons: !!seg.pylons, endWalls: i === 0 || i === segs.length - 1,
          };
          if (seg.livery) opts.livery = seg.livery;
          grandstandEx(sCenter, 1, seg.gap, seg.len, seg.shell || null, seg.crowd || null, opts);
          sCursor += halfFrac * 2;
        });
      }

      // T4 / Schlossgold amphitheatre face (descent side).
      grandstandEx(0.467, -1, 10, 28, shell, rbNavy, { tiers: 2, roof: "truss", pylons: true, h: 12 });
      grandstandEx(0.487, -1, 9, 26, shell, rbRed, { roof: "cantilever" });
      grandstandEx(0.507, -1, 8, 24, shell, rbNavy, { roof: "flat" });
      grandstandEx(0.34, -1, 8, 26, null, null, { livery: "steel", roof: "flat" });
      scaffoldStand(...rbSpan(0.62, 22), 1, 8,
        { rows: 5, rise: 1.25, setback: 1.9, step: 8, legEvery: 1,
          crowd: RB_HILL_CROWD, density: 0.55,
          bench: [[0.85, 0.85, 0.88], rbNavy, rbRed] });
      // Final sector dropping into the stadium bowl.
      // +1 bowl stands were gap 8–12: orbit eye at f75/f92 sat in / behind the
      // shell (grey wall half-frame at f92, #3364) and ground-audit flagged
      // unsupported addBox footprints ~17 m at frac 0.88. Seat +1 past the
      // scenery-orbit ring; −1 stays on the near bowl face.
      grandstandEx(0.70, 1, 30, 26, shell, rbNavy, { roof: "cantilever" });
      grandstandEx(0.72, -1, 8, 28, shell, rbRed, { tiers: 2, roof: "truss", pylons: true, h: 12 });
      grandstandEx(0.76, -1, 9, 24, shell, rbNavy, { roof: "flat" });
      grandstandEx(0.80, 1, 30, 22, shell, rbRed, { livery: "crimson", roof: "cantilever" });
      grandstandEx(0.86, -1, 8, 26, shell, rbRed, { tiers: 2, roof: "cantilever", suites: true, h: 12 });
      grandstandEx(0.88, 1, 31, 34, shell, rbNavy, { tiers: 2, roof: "truss", pylons: true, suites: true, h: 13 });
      grandstandEx(0.92, 1, 30, 28, shell, rbRed, { roof: "flat" });
      bleacher(...rbSpan(0.95, 22), 1, 10,
        { rows: 7, rise: 1.2, setback: 1.6, step: 8,
          frameCol: [0.70, 0.71, 0.75], plankCol: [0.78, 0.79, 0.82],
          crowd: RB_HILL_CROWD, density: 0.58 });

      // Roof-edge light strips removed: several hung unsupported when gap/y
      // drifted from the stand fascia (ground-audit gap ~9–12 m). Stands keep
      // their own under-roof warm strips from grandstandEx.

      // Wider step + shorter runs: coincident hedge caps (flatCoplanar) at the
      // old every(36) / 0.004 span sat on the same plane.
      every(52, (k) => {
        for (const side of [-1, 1]) {
          if (hash(k * 113 + side) > 0.55) continue;
          const frac = k / n;
          // Keep hedges off the Remus / Schlossgold spectator banks — hedge ×
          // spectatorHill tread pairs were the new severe clips (0.22 / 0.24).
          if (frac > 0.18 && frac < 0.40) continue;
          if (frac > 0.48 && frac < 0.56) continue;
          const d = 28 + hash(k * 127 + side) * 14;
          const p = anchor(k, side, d);
          if (onTrack(p.c[0], p.c[2], 10)) continue;   // per-side reject, not per-node (see above)
          // Inside the T6 exit the offset line compresses four metres of road
          // into 2.4 m of hedge. A single shrub fits the tightest part.
          const end = side < 0 && frac > 0.685 && frac < 0.696 ? frac : frac + 0.0025;
          hedge(frac, end, side, d, 0.85 + hash(k * 131 + side) * 0.25, [0.20, 0.44, 0.18]);
        }
      });

      {
        const GN = [0.28, 0.52, 0.22], GM = [0.22, 0.44, 0.18], GF = [0.16, 0.36, 0.14];
        // Remus outside (R): climbing ski-jump face
        backdrop(K(0.20), 1, 30, [75, 18, 52], GN);
        backdrop(K(0.22), 1, 42, [95, 26, 62], GM);
        backdrop(K(0.24), 1, 58, [115, 34, 72], GF);
        backdrop(K(0.26), 1, 48, [100, 28, 65], GM);
        // Crest→descent ridge (both sides) — taller than the framing hills
        for (const [sfrac, side, distOff, szW, szH, col] of [
          [0.28, -1,  0, 110, 32, GM], [0.28,  1,  0, 100, 28, GN],
          [0.30, -1, 14, 125, 38, GF], [0.30,  1, 12, 110, 32, GM],
          [0.32, -1,  0, 115, 34, GM], [0.32,  1,  0,  95, 26, GN],
        ]) {
          backdrop(K(sfrac), side, 52 + distOff, [szW, szH, 68], col);
        }
        // T3 Remus outside (L): amphitheatre bank on the descent to Schlossgold
        backdrop(K(0.33), -1, 34, [85, 20, 55], GN);
        backdrop(K(0.35), -1, 50, [105, 28, 68], GM);
        backdrop(K(0.37), -1, 68, [120, 34, 78], GF);
        spectatorHill(0.195, 0.285, 1, 24, { rows: 3, rise: 1.2, depth: 2.0, step: 9,
          density: 0.34, crowd: RB_HILL_CROWD, grass: [0.30, 0.54, 0.24] });
        spectatorHill(0.305, 0.385, -1, 26, { rows: 3, rise: 1.2, depth: 2.0, step: 9,
          density: 0.32, crowd: RB_HILL_CROWD, grass: [0.28, 0.50, 0.22] });
        // Sparse pines crowning the Remus amphitheatre rim (keep bull clear at s≈0.10).
        forestEdge(0.21, 0.36, 1, 72, { density: 0.32, hMin: 9, hMax: 15,
          col: [0.10, 0.24, 0.12], col2: [0.16, 0.34, 0.15], pineFrac: 0.80 });
        forestEdge(0.30, 0.38, -1, 70, { density: 0.28, hMin: 8, hMax: 14,
          col: [0.11, 0.26, 0.13], col2: [0.18, 0.36, 0.16], pineFrac: 0.75 });
      }

      {
        const kBank = Math.round(n * 0.52) % n;
        backdrop(kBank, 1, 32, [80, 18, 55], [0.28, 0.52, 0.22]);   // near bank face
        backdrop(kBank, 1, 55, [95, 24, 65], [0.22, 0.44, 0.18]);   // mid slope
        backdrop(kBank, 1, 80, [110, 30, 75], [0.18, 0.38, 0.15]);  // upper hillside
        spectatorHill(0.495, 0.545, 1, 24, { rows: 3, rise: 1.1, depth: 1.9, step: 8,
          density: 0.34, crowd: RB_HILL_CROWD, grass: [0.30, 0.54, 0.24] });
        // Sparse pines crowning the hilltop behind the bank.
        const hillPines = { density: 0.35, hMin: 10, hMax: 16,
          col: [0.10, 0.24, 0.12], col2: [0.16, 0.32, 0.14], pineFrac: 0.78 };
        // Follow the shoulder through the hairpin before the hillside widens.
        forestEdge(0.49, 0.497, 1, 38, hillPines);
        forestEdge(0.498, 0.56, 1, 78, hillPines);
      }

      billboard(Math.round(n * 0.87) % n, -1, 12, 8, 4, [1.0, 0.65, 0.0]);

      // Farther out on the meadow: at gap 18 the slab sat 0.5 m into the SRTM
      // bowl (ground-audit buried @ :394).
      building(Math.round(n * 0.55) % n, -1, 30, 12, 6, 15,
        { wall: [0.48, 0.50, 0.52], window: [0.30, 0.35, 0.40], floor: 2 });
      // Alpine farmhouse roof (A-frame prism above the building).
      {
        const kFarm = Math.round(n * 0.55) % n;
        const aFarm = anchor(kFarm, -1, 36);
        addPrism(out, vadd(aFarm.c, aFarm.u, 6), [14, 4, 16], [0.36, 0.20, 0.14], [aFarm.r, aFarm.u, aFarm.t]);
      }

      {
        const kPit = Math.round(n * 0.02) % n;
        for (const side of [-1, 1]) {
          const aPit = anchor(kPit, side, 5.5);
          if (!onTrack(aPit.c[0], aPit.c[2], 2)) {
            addCyl(out, aPit.c, 0.14, 8, [0.72, 0.72, 0.76], 5, [aPit.r, aPit.u, aPit.t]);
            addBox(out, vadd(aPit.c, aPit.u, 8), [2.4, 0.2, 0.2], [0.68, 0.68, 0.72], [aPit.r, aPit.u, aPit.t]);
            addBox(out, vadd(aPit.c, aPit.u, 7.8), [1.6, 0.32, 0.6], [1.0, 0.94, 0.76], [aPit.r, aPit.u, aPit.t]);
          }
        }
      }

      function chairlift(k, side, distNear, distFar, pylons) {
        const near = anchor(k, side, distNear);
        if (onTrack(near.c[0], near.c[2], 8)) return;
        out._mat = MAT.METAL;
        const seg = (p, q, col) => {
          const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
          const L = Math.hypot(dx, dy, dz) || 1, fwd = [dx / L, dy / L, dz / L];
          let up = [0, 1, 0];
          let rt = [fwd[1] * up[2] - fwd[2] * up[1], fwd[2] * up[0] - fwd[0] * up[2], fwd[0] * up[1] - fwd[1] * up[0]];
          const rl = Math.hypot(rt[0], rt[1], rt[2]) || 1; rt = [rt[0] / rl, rt[1] / rl, rt[2] / rl];
          up = [rt[1] * fwd[2] - rt[2] * fwd[1], rt[2] * fwd[0] - rt[0] * fwd[2], rt[0] * fwd[1] - rt[1] * fwd[0]];
          addBox(out, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], [0.12, 0.12, L], col, [rt, up, fwd]);
        };
        const tops = [];
        for (let i = 0; i < pylons; i++) {
          const f = pylons === 1 ? 0 : i / (pylons - 1);
          const a = anchor(k, side, distNear + f * (distFar - distNear)), bb = [a.r, a.u, a.t], h = 10 + f * 16;
          for (const lx of [-1.3, 1.3]) addCyl(out, vadd(a.c, a.t, lx), 0.22, h, [0.60, 0.61, 0.65], 5, bb);
          addBox(out, vadd(a.c, a.u, h), [0.5, 0.4, 4.2], [0.52, 0.53, 0.57], bb);   // crossarm along tangent
          tops.push([vadd(vadd(a.c, a.u, h), a.t, -1.8), vadd(vadd(a.c, a.u, h), a.t, 1.8), bb]);
        }
        for (let c = 0; c < 2; c++) {
          for (let i = 0; i < tops.length - 1; i++) {
            seg(tops[i][c], tops[i + 1][c], [0.12, 0.12, 0.13]);
            const p = tops[i][c], q = tops[i + 1][c], bb = tops[i][2];
            const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
            addCyl(out, vadd(mid, bb[1], -1.4), 0.05, 1.4, [0.2, 0.2, 0.22], 3, bb);
            addBox(out, vadd(mid, bb[1], -1.9), [1.0, 0.5, 1.4], c ? [0.82, 0.10, 0.16] : [0.10, 0.14, 0.40], bb);
          }
        }
        out._mat = 0;
      }

      function alpineChalet(k, side, dist, w, h, d) {
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], Math.max(w, d) * 0.6 + 3)) return;
        const b = [a.r, a.u, a.t];
        out._mat = MAT.STONE;
        addBox(out, vadd(a.c, a.u, h / 2), [w, h, d], [0.86, 0.82, 0.74], b);            // plaster body
        out._mat = MAT.WOOD;
        addBox(out, vadd(a.c, a.u, h * 0.72), [w * 1.02, h * 0.4, d * 1.02], [0.46, 0.30, 0.18], b); // timber band
        out._mat = MAT.ROOF;
        addPrism(out, vadd(a.c, a.u, h), [w * 1.4, h * 0.55, d * 1.2], [0.40, 0.24, 0.16], b);       // wide eaves
        out._mat = MAT.WOOD;
        addBox(out, vadd(vadd(a.c, a.u, h * 0.68), a.r, -side * (w * 0.5 + 0.4)), [0.8, 0.12, d * 0.9], [0.34, 0.22, 0.14], b); // balcony
        out._mat = 0;
        addBox(out, vadd(vadd(a.c, a.u, h * 0.5), a.r, -side * (w * 0.51 + 0.1)), [0.1, h * 0.28, d * 0.5], [0.98, 0.86, 0.52], b); // window
      }

      function campTerrace(k, side, dist, count) {
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 22)) return;
        const b = [a.r, a.u, a.t];
        for (let i = 0; i < count; i++) {
          // Single-anchor extrapolation: walking `a.t` up to +/-21 m (this
          // hillside campground, per the comment above) assumed flat ground
          // — float-audit measured RVs/tents at the row's ends 1-4 m off the
          // slope. Re-anchor per item on a nearby node instead of reusing
          // `a`'s one ground sample.
          const dk = Math.round((i - (count - 1) / 2) * 7 / ds);
          const ai = dk ? anchor(k + dk, side, dist) : a;
          const bi = dk ? [ai.r, ai.u, ai.t] : b;
          const base = ai.c;
          if (hash(k * 17 + i) < 0.5) {
            out._mat = MAT.METAL;
            addBox(out, vadd(base, ai.u, 1.7), [2.8, 2.4, 5.6], [0.84, 0.85, 0.86], bi);
            addBox(out, vadd(base, ai.u, 3.0), [2.9, 0.4, 5.6], [0.68, 0.68, 0.70], bi);
            out._mat = 0;
          } else {
            out._mat = MAT.FABRIC;
            addPrism(out, vadd(base, ai.u, 0.2), [3.2, 1.7, 3.8],
                     hash(k * 19 + i) < 0.5 ? [0.80, 0.14, 0.16] : [0.10, 0.14, 0.40], bi);
            out._mat = 0;
          }
        }
        out._mat = MAT.METAL;
        addCyl(out, vadd(a.c, a.r, -side * 3), 0.12, 11, [0.70, 0.70, 0.72], 5, b);
        out._mat = MAT.FABRIC;
        addBox(out, vadd(vadd(a.c, a.r, -side * 3), a.u, 9.5), [0.1, 1.8, 3.0], [0.82, 0.10, 0.16], b);
        out._mat = 0;
      }

      function pastureFence(s0, s1, side, dist) {
        // Post-only on the SRTM bowl — long rails bury midspan even at 9 m bays
        // (ground-audit still flagged 5 rails @ 0.78 m after the steep skip).
        along(s0, s1, 8, (k) => {
          const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
          if (onTrack(a.c[0], a.c[2], 2)) return;
          addCyl(out, a.c, 0.09, 1.15, [0.42, 0.30, 0.18], 5, b);
        });
      }

      function hayBale(k, side, dist) {
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 5)) return;
        const cols = [[0.68, 0.54, 0.20], [0.62, 0.48, 0.16]];
        for (let i = 0; i < 3; i++) {
          const c = vadd(vadd(a.c, a.t, (i - 1) * 1.9), a.u, 0.85);
          addCyl(out, c, 0.85, 1.6, cols[i % 2], 8, [a.u, a.t, a.r]);
        }
      }

      // Chairlifts riding the Remus crest. The mid-lap hillside lift
      // (was K(0.52), distFar 140) floated gondolas 20 m over the parallel
      // lower road once SRTM replaced the cosine plateaus — drop it; the
      // Remus crest lift still reads the ski-resort cue.
      chairlift(K(0.30), 1, 44, 150, 5);
      // Styrian chalets scattered on the surrounding meadows.
      // Farther setbacks: balcony/window prims at 58–66 m sat 6+ m into the
      // hillside bank on the SRTM bowl (ground-audit alpineChalet).
      alpineChalet(K(0.18), -1, 78, 10, 6, 12);
      alpineChalet(K(0.34),  1, 82, 9, 6, 11);
      alpineChalet(K(0.60), -1, 74, 10, 6, 12);
      alpineChalet(K(0.78),  1, 86, 9, 6, 10);
      // Spielberg camping terraces packed on the hillsides.
      campTerrace(K(0.15),  1, 46, 8);
      campTerrace(K(0.25), -1, 50, 7);
      campTerrace(K(0.85), -1, 44, 8);
      alpineChalet(K(0.505), -1, 56, 9, 5, 11);
      pastureFence(0.45, 0.55, 1, 20);
      pastureFence(0.46, 0.545, -1, 19);
      hayBale(K(0.435), 1, 22);
      hayBale(K(0.47), -1, 22);
      hayBale(K(0.565), 1, 24);
      hayBale(K(0.605), -1, 22);
      const MEADOW_LEAF = [0.24, 0.42, 0.18], MEADOW_LEAF_L = [0.31, 0.48, 0.22];
      for (let i = 0; i < 13; i++) {
        const sf = 0.395 + i * 0.019;
        const k = K(sf), hv = hash(k * 61 + i * 7);
        const side = hv < 0.48 ? 1 : -1;
        broadleafFall(k, side, 24 + hv * 20, 9 + hv * 5,
                      hv < 0.5 ? MEADOW_LEAF : MEADOW_LEAF_L,
                      { lobes: hv > 0.6 ? 3 : 2, spread: 0.85 + hv * 0.35 });
      }

      spectatorHill(0.80, 0.845, -1, 22, { rows: 3, rise: 1.1, depth: 1.8, step: 6,
        density: 0.40, crowd: RB_HILL_CROWD });

      forestEdge(0.39, 0.48, -1, 54, { density: 0.34, hMin: 11, hMax: 18,
        col: [0.08, 0.22, 0.11], col2: [0.15, 0.32, 0.14], pineFrac: 0.82 });
      forestEdge(0.58, 0.68, 1, 48, { density: 0.30, hMin: 10, hMax: 17,
        col: [0.09, 0.24, 0.12], col2: [0.17, 0.34, 0.15], pineFrac: 0.76 });

      {
        const a = anchor(K(0.58), -1, 76), b = [a.r, a.u, a.t];
        modelGroup("redbull-styrian-farmyard", {
          center: vadd(a.c, a.u, 9),
          size: [42, 18, 38],
          basis: b,
        }, (stage) => {
          if (!landmarkKit) return;
          // Barn + deep-eaved roof + silo (landmarkKit farm family, #7874 m3).
          // Silo clear of the barn eaves — was clipping the roof prism (clip-audit
          // severe 3.78 m at frac 0.55). Its cone cap stays here (no kit cone).
          landmarkKit.barn(stage, {
            center: a.c, size: [18, 9, 24], color: [0.52, 0.32, 0.18], basis: b,
            roof: { size: [22, 5.5, 27], color: [0.34, 0.18, 0.12] },
            silo: { offset: [18, 0, -8], radius: 3.0, height: 14, color: [0.68, 0.70, 0.68], segments: 8 },
          });
          const silo = vadd(vadd(a.c, a.r, 18), a.t, -8);
          addCone(stage, vadd(silo, a.u, 14), 3.1, 2.6, [0.40, 0.42, 0.40], 8, b);
          // Flat-topped implement shed.
          landmarkKit.barn(stage, {
            center: vadd(vadd(a.c, a.r, -13), a.t, 5), size: [8, 5, 12],
            color: [0.64, 0.48, 0.28], basis: b, roof: false,
          });
        });
      }

      motorhome(K(0.975), 1, 66, 15, 7, 18,
        { wall: [0.78, 0.80, 0.84], window: [0.16, 0.24, 0.34] });
      motorhome(K(0.02), 1, 68, 18, 8, 20,
        { wall: [0.90, 0.90, 0.92], window: [0.18, 0.28, 0.40] });
      motorhome(K(0.055), 1, 66, 14, 7, 17,
        { wall: [0.74, 0.76, 0.80], window: [0.20, 0.28, 0.38] });

      {
        const a = anchor(K(0.84), -1, 58), b = [a.r, a.u, a.t];
        modelGroup("redbull-stadium-fan-village", {
          center: vadd(a.c, a.u, 8),
          size: [44, 16, 40],
          basis: b,
        }, (stage) => {
          addPrism(stage, vadd(a.c, a.u, 0.3), [20, 8, 20], [0.92, 0.92, 0.94], b);
          const screen = vadd(vadd(a.c, a.r, 13), a.t, -5);
          addBox(stage, vadd(screen, a.u, 6), [1.0, 11, 14], rbNavy, b);
          addBox(stage, vadd(vadd(screen, a.r, -0.6), a.u, 7), [0.3, 3.2, 10], rbRed, b);
          addBox(stage, vadd(vadd(screen, a.r, -0.8), a.u, 7), [0.2, 1.0, 5.5], rbYel, b);
          for (const [i, col] of [[-1, rbRed], [0, rbYel], [1, rbNavy]]) {
            const mast = vadd(vadd(a.c, a.r, -11), a.t, i * 8);
            addCyl(stage, mast, 0.12, 12, [0.70, 0.70, 0.72], 5, b);
            addBox(stage, vadd(vadd(mast, a.u, 10.5), a.r, -0.8),
                   [0.12, 2.2, 3.4], col, b);
          }
        });
      }

      {
        const a = anchor(K(0.235), -1, 330);
        for (const [off, w, h, seed] of [[-150, 240, 112, 701], [0, 290, 148, 709], [165, 230, 105, 719]]) {
          const c = vadd(a.c, a.t, off);
          mountain(c[0], c[2], pyMin - 4, w, h, {
            seg: 5, seed, rough: 0.38, forest: [0.12, 0.26, 0.14],
            rock: [0.42, 0.43, 0.42], snow: [0.94, 0.95, 0.98], snowline: 0.68,
          });
        }
      }

      broadcastCompound(K(0.865), 1, 38, { vans: 3, dishes: 2, mastH: 9 });
      // Was dist 26 — sat in the f92 orbit wedge next to the bowl stands.
      cameraTower(K(0.855), 1, 36, { h: 16 });
    };
