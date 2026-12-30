/* Apex 26 — DONINGTON scenery (data only), split out of js/circuits/donington.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag.

   Brief: docs/tracks/donington.md. English parkland in Leicestershire, soft
   overcast light, club-circuit buildings, mature broadleaf WELL SPACED (never a
   forest wall) and the Craner fall left open so the drop reads.

   Block -> brief row (§4) map:
     1  palette + local helpers            (§2 atmosphere, §6 modelling notes)
     2  s 0.005  +1  pits / paddock / broadcast / camera tower
     3  s 0.022  -1  start-finish grandstand + hoarding + gantry
     4  s 0.048  +1  ex-Donington Collection (closed 2018), apron, hedge
     5  s 0.0663 -1  Redgate
     6  s 0.1698 -1  Hollywood — 2017–18 MSV grandstand + Garage 39
     7  s 0.2500 +1  mid-Craner infield, deliberately empty
     8  s 0.3212 -1  Craner Curves, enclosed and dark
     9  s 0.3342 +1  Old Hairpin bank
    10  s 0.4552 +1  Starkey's Bridge
    11  s 0.5162 -1  Schwantz Curve, trees only
     12  s 0.5713 +1  McLeans
    12b s 0.640  -1  East Midlands Airport airliner (parked, eastern apron)
    13  s 0.6803 -1  Coppice
    14  s 0.7592 -1  The Esses
    15  s 0.7887 +1  Melbourne Hairpin
    16  s 0.8700 -1  Melbourne return leg
    17  s 0.9437 +1  Goddards
    18  whole lap: parkland scatter, estate wood belts, hedgerows,
        continuous armco, marshal posts (§6)

   DEPTH RULE (this pass): every row gets a SECOND rank behind its front one —
   a back treeline, a car park, a service compound or a field boundary — so no
   feature reads as a single cardboard rank. Deep ranks go through rank() /
   safeBox() / carPark(), which pre-test onTrack() and simply skip: that is how
   this file keeps the guarded rows clean. forestEdge()/hedge()/spectatorHill()
   and the engine's own plantTree pass have no such guard: verify-track still
   reports ~139 engine tree drops (MEASURED 2026-10-15), so drops are NOT zero.

   Deviation from the brief's distance column: the Collection sits at gap 58,
   not 34 — the infield is narrow at s 0.048 and anything closer overlapped the
   tarmac and was guard-dropped. Everything else uses the brief's distance. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["donington"] =
  function (api) {
      const { mountain, n, hash, every, anchor, onTrack, out, terrainYAt, groundAt,
        tree, bush, hedge, forestEdge,
        building, grandstandEx, spectatorHill, terrace,
        guardrail, fence, tyreWall, marshalPost, cameraTower, broadcastCompound,
        billboard, sponsorHoarding, gantry, groundPatch,
        place, ridge, circuitKit, modelGroup, vadd, addBox, addCyl, addFrustum, seat, MAT, lapBounds, pyMin } = api;

      // 1. PALETTE + LOCAL HELPERS
      //    Overcast English green: desaturated, cool, low contrast. Nothing
      //    here climbs above ~0.8 in any channel.
      const { K } = api;            // the contract's frac -> node index (normalised for negatives)
      // Wall and board colours (#15315): British racing green, white and oxide red, in blocks of 24 m or more with bare steel between.
      const BOARDS = [[0.08, 0.32, 0.20], [0.90, 0.89, 0.85], [0.62, 0.16, 0.14], [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco

      const LEAF      = [0.20, 0.33, 0.17];   // mature broadleaf, damp
      const LEAF_D    = [0.15, 0.26, 0.14];   // shaded side of the wood
      const LEAF_L    = [0.26, 0.38, 0.21];   // sunlit-ish specimen
      const LEAF_Y    = [0.28, 0.35, 0.18];   // field maple / lime, olive cast
      const LEAF_B    = [0.17, 0.30, 0.20];   // wet blue-green, north faces
      const LEAF_C    = [0.22, 0.30, 0.24];   // copper beech gone grey-green
      const HEDGE_C   = [0.16, 0.28, 0.15];
      const HEDGE_L   = [0.19, 0.31, 0.17];   // cut face of a managed hedge
      const GRASS     = [0.29, 0.37, 0.22];
      const GRASS_D   = [0.25, 0.33, 0.20];   // unmown, shaded
      const ROUGH     = [0.32, 0.36, 0.24];
      const ARMCO     = [0.74, 0.75, 0.76];
      const FENCE_C   = [0.56, 0.58, 0.58];
      const WALL      = [0.78, 0.77, 0.74];   // pale rendered club buildings
      const WALL_2    = [0.70, 0.71, 0.70];
      const BRICK     = [0.44, 0.34, 0.30];   // estate red brick, muted
      const BRICK_D   = [0.38, 0.30, 0.27];
      const CREAM     = [0.80, 0.78, 0.72];
      const STEEL     = [0.55, 0.56, 0.57];   // portal-frame shed
      const ROOF      = [0.42, 0.44, 0.45];
      const ROOF_D    = [0.33, 0.35, 0.37];   // dark slate
      const ROOF_R    = [0.40, 0.33, 0.30];   // old clay tile
      const CONCRETE  = [0.62, 0.62, 0.60];
      const TARMACISH = [0.30, 0.30, 0.31];
      const GRAVEL    = [0.50, 0.49, 0.45];   // hardstanding / coach apron
      const TENT      = [0.79, 0.78, 0.75];   // marquee canvas
      const TW_R      = [0.62, 0.16, 0.14];
      const TW_Y      = [0.55, 0.52, 0.16];
      const TW_W      = [0.57, 0.58, 0.60];

      const LEAVES  = [LEAF, LEAF_L, LEAF_D, LEAF_Y, LEAF_B, LEAF_C];
      const TRUCKS  = [[0.72, 0.72, 0.71], [0.30, 0.33, 0.38], [0.45, 0.24, 0.22],
                       [0.60, 0.60, 0.58], [0.26, 0.34, 0.30]];
      const CARS    = [[0.55, 0.56, 0.58], [0.27, 0.29, 0.33], [0.44, 0.23, 0.21],
                       [0.63, 0.63, 0.61], [0.22, 0.28, 0.32], [0.36, 0.38, 0.36]];

      // Ridge parallel to the track. Centreline heading (side 1, dist 0, four
      // nodes ahead), 10 m onTrack skip, groundAt fallback, sink 0.35*h.
      // Same spelling as Mosport; the body is CircuitKit.slopeRidge (#7151 C5c).
      const layRidge = CircuitKit.slopeRidge({
        anchor, onTrack, groundAt, ridge,
        headingAt: CircuitKit.headingAt({ anchor, n }),
      });
      // A single well-spaced specimen: jittered so a row never lines up.
      const specimen = (k, side, dist, seed) => {
        const h = hash(k * 17 + seed);
        const d = dist + h * 9;
        const a = anchor(k, side, d);
        if (onTrack(a.c[0], a.c[2], 9)) return;
        tree(k, side, d, 8.5 + h * 6.5, LEAVES[(Math.floor(h * 6) + seed) % 6]);
      };
      // A guarded box: everything deep enough to risk the far side of the loop
      // goes through here, so a bad candidate is SKIPPED, never guard-dropped.
      const safeBox = (k, side, dist, dims, col) => {
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 8)) return;
        place(k, side, dist, dims, col);
      };
      // Small white marshal / observation hut.
      const hut = (k, side, dist, col) => safeBox(k, side, dist, [2.6, 2.8, 3.4], col || CREAM);
      // A back rank of broadleaf: guarded, jittered in gap and height, and
      // colour-mixed so the rank never reads as one wall of green.
      // `relief` (optional, metres): skip a tree whose 5 m ring of terrain
      // spans more than this — a trunk seated on a bank buries its low canopy.
      const rank = (f0, f1, side, dist, count, seed, hMin, hMax, relief) => {
        for (let i = 0; i < count; i++) {
          const t = count < 2 ? 0.5 : i / (count - 1);
          const h = hash(i * 31 + seed);
          const g = hash(i * 13 + seed + 7);
          const k = K(f0 + (f1 - f0) * t + (g - 0.5) * 0.004);
          const d = dist + h * 16;
          const a = anchor(k, side, d);
          if (onTrack(a.c[0], a.c[2], 9)) continue;
          if (relief != null) {
            let lo = Infinity, hi = -Infinity;
            for (const [dx, dz] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]]) {
              const y = groundAt(a.c[0] + dx, a.c[2] + dz);
              lo = Math.min(lo, y); hi = Math.max(hi, y);
            }
            if (hi - lo > relief) continue;
          }
          tree(k, side, d, hMin + h * (hMax - hMin), LEAVES[Math.floor(g * 6) % 6]);
          if (g > 0.88) bush(k, side, d - 7, LEAF_D);
        }
      };
      // Nose-in parking: rows along the track, ranks receding away from it.
      const carPark = (f0, f1, side, dist, rows, cols, seed) => {
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const h = hash(r * 29 + c * 7 + seed);
            if (h < 0.18) continue;                       // gaps in the rows
            const k = K(f0 + (f1 - f0) * ((r + 0.5) / rows));
            const d = dist + c * 6.5 + h * 1.4;
            const a = anchor(k, side, d);
            if (onTrack(a.c[0], a.c[2], 8)) continue;
            place(k, side, d, [4.3, 2.25, 1.9], CARS[Math.floor(h * 6) % 6]);   // 1.45 m showing (place sinks 0.8)
          }
        }
      };

      // 2. s 0.005 +1 14 — PITS, PADDOCK, BROADCAST, CAMERA TOWER
      //    Club-circuit pit block: one long, low, flat-roofed run. No towers.
      //
      //    RE-KEYED THROUGH sl(). The start line sits on a straight
      //    (def startFrac; v0 is in a 28 m hairpin), and sceneryStartFrac holds
      //    the rest of this file on its real corners — Redgate, Craner and the
      //    Old Hairpin must not travel with the line. But the PIT COMPLEX
      //    belongs AT the line wherever the line is, so these rows alone are
      //    shifted: sl(f) is the authored frac that lands at the line.
      //    Everything below block 3
      //    stays in the authoring frame on purpose.
      //    sl() wraps past 1 above f = 0.097, so keep every argument below it.
      // 1 - def._sceneryShift, baked by buildCenterline before scenery() runs, at
      // the 4 dp the props were placed against (the unrounded value flips a few
      // K() nodes, so rounding keeps the geometry while a retuned startFrac still
      // moves the props).
      const sl = (f) => (f + CircuitKit.startFrac(api.def)) % 1;
      // Garage run cut to its 52 m line-side half: on the Wheatcroft line the
      // upstream half of the old 108 m block lost its walls to the pit-complex
      // guard and left a roof slab 5.5 m over the ground (ground-audit
      // unsupported, also with gap 24 / depth 11); the engine pit garages
      // cover that stretch.
      building(K(sl(0.9748)), 1, 26, 14, 4.8, 52, { wall: WALL });
      building(K(sl(0.032)), 1, 19, 12, 5.5, 34, { wall: WALL_2 });
      // Race control / timing over the end of the garage run — still club scale.
      building(K(sl(0.004)), 1, 25, 10, 7.0, 16, { wall: CREAM });
      // Paddock apron behind the garages — keep patches apart so tops do not
      // share a plane (was flatCoplanar 42 m² between the two hardstandings).
      groundPatch(K(sl(0.000)), 1, 34, [32, 0.16, 70], TARMACISH);
      // Soft trailers as safeBoxes — motorhome() kept burying ≤0.15 m into the
      // paddock berm even at gap 46 (ground-audit); tents read the same from afar.
      for (let i = 0; i < 4; i++)
        safeBox(K(sl(0.978 + i * 0.012)), 1, 48 + (i % 2) * 4, [3.2, 3.0, 10], TRUCKS[i % 5]);
      broadcastCompound(K(sl(0.020)), 1, 32, { vanCol: WALL_2 });
      cameraTower(K(sl(0.004)), 1, 20, { h: 11 });
      // --- paddock DEPTH: transporter row, workshops, tyre bay, team awnings.
      for (let i = 0; i < 7; i++) safeBox(K(sl(0.966 + i * 0.009)), 1, 52, [3.4, 3.9, 13], TRUCKS[i % 5]);
      // Drop the brick workshop that kept burying into the paddock berm; steel
      // shed further out covers the depth rank.
      building(K(sl(0.984)), 1, 58, 14, 5.4, 26, { wall: STEEL, arch: "flat" });
      groundPatch(K(sl(0.994)), 1, 76, [22, 0.22, 54], GRAVEL);
      for (let i = 0; i < 3; i++) safeBox(K(sl(0.030 + i * 0.013)), 1, 62, [9, 4.0, 12], TENT);
      // Team/competitor parking behind the workshops, then the estate treeline.
      carPark(sl(0.950), sl(0.020), 1, 70, 7, 3, 61);
      hedge(sl(0.948), sl(0.062), 1, 80, 2.2, HEDGE_L);
      rank(sl(0.944), sl(0.070), 1, 92, 20, 610, 9.5, 15.5);
      // Paddock perimeter fencing, not spectator debris fence.
      fence(sl(0.955), sl(0.055), 1, 30, 2.4, FENCE_C);
      fence(sl(0.950), sl(0.062), 1, 66, 2.2, FENCE_C);

      // 3. s 0.022 -1 20 — START/FINISH STAND (modest, two shallow banks)
      //    shell/crowd are COLOUR ARRAYS; null lets the emitter pick a livery.
      //    Re-keyed with the pits — the stand and gantry face the line.
      grandstandEx(sl(0.014), -1, 32, 64, null, null,
        { roof: "cantilever", tiers: 1 });
      // Second S/F bank: gap 30 restores positive rake (was BACKWARDS at 21).
      grandstandEx(sl(0.040), -1, 32, 42, null, null,
        { roof: "cantilever", tiers: 1, endWalls: true });
      sponsorHoarding(sl(0.995), sl(0.062), -1, 13, { step: 12, palette: BOARDS });
      fence(sl(0.990), sl(0.070), -1, 12, 3.0, FENCE_C);
      gantry(sl(0.002), 7.2, [0.80, 0.80, 0.78]);
      // --- public side DEPTH: concourse units, trade stands, then the car park
      //     and a belt of estate trees closing the view out.
      for (let i = 0; i < 5; i++)
        safeBox(K(sl(0.996 + i * 0.013)), -1, 38, [6, 3.3, 9], i % 2 ? TENT : CREAM);
      building(K(sl(0.052)), -1, 44, 10, 4.6, 22, { wall: BRICK_D });
      building(K(sl(0.972)), -1, 42, 9, 4.2, 16, { wall: STEEL, arch: "flat" });
      groundPatch(K(sl(0.020)), -1, 62, [30, 0.16, 96], GRAVEL);
      carPark(sl(0.960), sl(0.070), -1, 66, 9, 4, 143);
      // relief 1.5: on the Wheatcroft line this rank reaches the Redgate
      // bank, where one tree buried 2.4 m into the slope (ground-audit).
      rank(sl(0.938), sl(0.088), -1, 86, 22, 720, 9.0, 15.0, 1.5);

      // 4. s 0.048 +1 34 — EX-DONINGTON COLLECTION (disused)
      //    The Donington Grand Prix Exhibition closed permanently on
      //    5 Nov 2018 (Derby Telegraph / Wikipedia). Keep the long hall as a
      //    disused exhibition block — do not present it as an open museum.
      //    gap 58, not the brief's 34: closer than ~55 the hall overlaps tarmac.
      building(K(0.048), 1, 58, 24, 7.5, 64, { wall: WALL, arch: "flat" });
      // The long hall's circular crown cannot clear the neighbouring road.
      // Seat its retained rooftop plant on a rectangular curb within the roof.
      {
        const a = anchor(K(0.048), 1, 70);
        addBox(out, vadd(a.c, a.u, 8.25), [7, 1.65, 20], CONCRETE,
          [a.r, a.u, a.t]);
      }
      building(K(0.072), 1, 28, 12, 4.8, 18, { wall: WALL_2, arch: "flat" });
      groundPatch(K(0.046), 1, 24, [26, 0.18, 54], TARMACISH);
      hedge(0.034, 0.060, 1, 17, 2.2, HEDGE_C);   // ends before the Redgate apex (0.0663)
      for (let i = 0; i < 4; i++) specimen(K(0.040 + i * 0.011), 1, 60, i * 7);
      // --- the closed museum still reads as a SITE: second wing, entrance
      //     block, coach apron and visitor parking (empty hardstanding).
      building(K(0.062), 1, 62, 18, 6.2, 34, { wall: CREAM, arch: "flat" });
      building(K(0.030), 1, 54, 10, 5.0, 16, { wall: BRICK });
      safeBox(K(0.050), 1, 40, [11, 3.8, 9], CONCRETE);          // entrance canopy
      groundPatch(K(0.052), 1, 38, [18, 0.16, 46], GRAVEL);      // coach apron
      for (let i = 0; i < 5; i++) safeBox(K(0.038 + i * 0.006), 1, 37, [3.0, 3.6, 12], TRUCKS[i % 5]);
      carPark(0.022, 0.040, 1, 44, 4, 3, 209);
      hedge(0.018, 0.052, 1, 76, 1.9, HEDGE_L);                  // estate boundary
      rank(0.014, 0.054, 1, 84, 14, 830, 9.0, 15.0);
      rank(0.056, 0.084, 1, 46, 8, 836, 9.5, 15.5);

      // 5. s 0.0663 -1 12 — REDGATE (first-corner right off the straight)
      guardrail(0.055, 0.098, -1, 12, ARMCO);
      sponsorHoarding(0.082, 0.098, -1, 12, RAIL_ADS);   // starts past the tyre wall
      tyreWall(0.060, 0.080, -1, 12.5, TW_R);
      spectatorHill(0.052, 0.105, -1, 22, { col: GRASS });
      marshalPost(K(0.0663), -1, 15);
      billboard(K(0.090), -1, 16, 9, 3.2, [0.72, 0.72, 0.70]);
      forestEdge(0.050, 0.110, -1, 48, { col: LEAF_D });
      // --- behind the Hollywood-side bank: observation box, a service
      //     hardstanding with a marshal unit, then a deeper broadleaf rank.
      safeBox(K(0.072), -1, 30, [4.2, 3.0, 6], WALL_2);          // commentary box
      billboard(K(0.056), -1, 17, 7, 2.6, [0.66, 0.68, 0.66]);
      groundPatch(K(0.084), -1, 32, [16, 0.16, 44], GRAVEL);
      carPark(0.078, 0.096, -1, 34, 3, 2, 311);
      hedge(0.044, 0.114, -1, 62, 2.0, HEDGE_C);
      rank(0.040, 0.120, -1, 70, 18, 940, 9.5, 16.0);

      // 6. s ~0.19 -1 — HOLLYWOOD, top of the Craner drop
      //    2017–18 MSV works: large permanent grandstand (Wikipedia; MSV GP
      //    map "Hollywood Grandstand"). grandstandEx suppressed on this fold;
      //    hero is modelGroup with positive rake. Frame debt: authored fracs
      //    only — do not edit startFrac/sceneryStartFrac.
      {
        const side = -1;
        // Footprint probe: s≈0.188 gap≥20 clears; s=0.17 rejects at any gap
        // (Craner fold). Authored frame — do not pre-shift.
        const sHollywood = 0.188;
        const a = anchor(K(sHollywood), side, 24);
        if (!onTrack(a.c[0], a.c[2], 10)) {
          const b = [a.r, a.u, a.t];
          const STEEL = [0.58, 0.59, 0.60], WHITE = [0.82, 0.81, 0.78];
          const SHELL = [0.74, 0.73, 0.70], FASCIA = [0.18, 0.42, 0.28]; // MSV green nod
          const CROWD = [[0.78, 0.22, 0.18], [0.22, 0.40, 0.62], [0.88, 0.86, 0.82],
                         [0.90, 0.78, 0.22], [0.30, 0.32, 0.34]];
          modelGroup("donington-hollywood-stand", {
            center: vadd(a.c, a.u, 7.0), size: [14, 14, 52], basis: b,
          }, (stage) => {
            const len = 46;
            const rows = 5;
            // Pad on the highest of centre + 4 corners.
            let padY = groundAt(a.c[0], a.c[2]);
            for (const [rr, tt] of [[-4, -24], [-4, 24], [4, -24], [4, 24]])
              padY = Math.max(padY, groundAt(...[0, 2].map((i) => a.c[i] + a.r[i] * rr + a.t[i] * tt)));
            const pad = [a.c[0], padY + 0.15, a.c[2]];
            stage._mat = MAT.CONCRETE;
            seat.box(stage, pad, [8, 0.4, len + 2], [0.52, 0.52, 0.50], b);
            for (let t = 0; t < rows; t++) {
              const back = 1.1 + t * 1.4;
              const y = 0.55 + t * 1.15;
              const foot = vadd(vadd(pad, a.r, side * back), a.u, y);
              stage._mat = MAT.CONCRETE;
              seat.box(stage, foot, [1.3, 0.18, len - t * 0.6],
                t & 1 ? [0.70, 0.69, 0.66] : [0.66, 0.65, 0.62], b);
              stage._mat = MAT.FABRIC;
              const cnt = Math.min(8, Math.floor(len / 7));
              for (let j = 0; j < cnt; j++) {
                const h2 = hash(K(sHollywood) * 17 + t * 41 + j * 13);
                if (h2 < 0.45) continue;
                seat.box(stage, vadd(vadd(foot, a.t, (j / Math.max(1, cnt - 1) - 0.5) * (len - 6)), a.u, 0.2),
                  [0.55, 0.95, 1.3], CROWD[Math.floor(h2 * 97) % CROWD.length], b);
              }
            }
            stage._mat = MAT.CONCRETE;
            addBox(stage, vadd(vadd(pad, a.r, side * 8.8), a.u, 6.2),
              [2.8, 11.5, len - 2], SHELL, b);
            for (const dt of [-(len / 2 + 0.3), len / 2 + 0.3]) {
              addBox(stage, vadd(vadd(pad, a.t, dt), a.r, side * 4.5),
                [10, 11, 0.65], WHITE, b);
            }
            stage._mat = MAT.METAL;
            addBox(stage, vadd(vadd(pad, a.r, side * 4.5), a.u, 11.6),
              [11, 0.4, len + 2], STEEL, b);
            addBox(stage, vadd(vadd(pad, a.r, side * 0.35), a.u, 1.4),
              [0.18, 1.9, len - 4], FASCIA, b);
            stage._mat = 0;
          }, { required: true });
        }
        // Garage 39 restaurant & bar — 2017–18 MSV works (Wikipedia; MSV map).
        // gap 58: at 48 the hall buried into the Hollywood bank grade.
        building(K(0.198), side, 58, 14, 5.5, 26, { wall: CREAM, arch: "flat" });
        building(K(0.208), side, 60, 8, 4.0, 14, { wall: WALL_2, arch: "flat" });
      }
      // Grass banks clear of the Hollywood stand footprint (was coplanar with
      // the modelGroup pad when the hill ran under s≈0.16–0.19).
      spectatorHill(0.118, 0.148, -1, 30, { col: GRASS });
      // Ends at 0.240 (was 0.255): the S/F stand (sl(0.014), gap 32) now
      // starts ~0.246 on the Wheatcroft line and its crowd bank z-fought this hill.
      spectatorHill(0.220, 0.240, -1, 30, { col: GRASS });
      forestEdge(0.120, 0.250, -1, 52, { col: LEAF, spacing: 15 });
      guardrail(0.120, 0.250, -1, 11, ARMCO);
      fence(0.130, 0.235, -1, 14, 3.2, FENCE_C);
      marshalPost(K(0.1698), -1, 14);
      sponsorHoarding(0.150, 0.1645, -1, 11, RAIL_ADS);   // ends before the tight bend, where a 12 m board would stick out past the rail
      // --- the crowd's own depth: catering row, store block, car park, treeline.
      for (let i = 0; i < 5; i++)
        safeBox(K(0.142 + i * 0.015), -1, 44, [5.4, 3.3, 8], i % 2 ? TENT : CREAM);
      building(K(0.225), -1, 50, 9, 4.2, 18, { wall: STEEL, arch: "flat" });
      building(K(0.134), -1, 48, 8, 4.0, 14, { wall: BRICK_D });
      groundPatch(K(0.190), -1, 54, [18, 0.16, 56], GRAVEL);
      carPark(0.150, 0.230, -1, 70, 8, 4, 407);
      hut(K(0.200), -1, 38, CREAM);
      billboard(K(0.230), -1, 18, 8, 3.0, [0.68, 0.70, 0.68]);
      rank(0.112, 0.258, -1, 82, 22, 1050, 10.0, 16.5);

      // 7. s 0.2500 +1 26 — MID-CRANER INFIELD: KEEP IT EMPTY
      //    Individual specimens on mown grass and one low ridge running with
      //    the slope. Nothing tall — the Hollywood bank is paying for this view.
      //    The only additions here are GROUND: mown/unmown patchwork and a
      //    second low ridge. No structures, no rank, nothing that blocks the
      //    fall from the bank above it.
      for (let i = 0; i < 7; i++) specimen(K(0.200 + i * 0.020), 1, 30 + (i % 3) * 12, 100 + i * 13);
      layRidge(K(0.245), 1, 66, 110, 24, 5.5, GRASS);
      layRidge(K(0.290), 1, 84, 90, 20, 4.0, ROUGH);
      layRidge(K(0.205), 1, 74, 80, 22, 3.5, GRASS_D);
      groundPatch(K(0.255), 1, 26, [30, 0.16, 70], GRASS);
      groundPatch(K(0.215), 1, 40, [26, 0.14, 64], GRASS_D);
      groundPatch(K(0.288), 1, 34, [24, 0.14, 58], ROUGH);

      // 8. s 0.3212 -1 13 — CRANER CURVES: enclosed and dark
      guardrail(0.255, 0.345, -1, 10.5, ARMCO);
      tyreWall(0.278, 0.294, -1, 11.5, TW_Y);
      tyreWall(0.312, 0.330, -1, 11.5, TW_Y);
      forestEdge(0.250, 0.355, -1, 18, { col: LEAF_D, spacing: 11 });
      forestEdge(0.255, 0.350, -1, 36, { col: LEAF, spacing: 14 });
      marshalPost(K(0.3212), -1, 14);
      // --- a THIRD rank deeper into the wood plus understorey, so the outside
      //     of the fall is a body of trees rather than a painted edge.
      rank(0.246, 0.360, -1, 58, 24, 1160, 10.5, 17.5);
      for (let i = 0; i < 6; i++) bush(K(0.258 + i * 0.017), -1, 26 + (i % 2) * 7, LEAF_D);
      hut(K(0.300), -1, 24, WALL_2);

      // 9. s 0.3342 +1 15 — OLD HAIRPIN (not the lap's low point: that is ~-26 m at 0.6175, Schwantz)
      // Leave breaks in the two hedgerows where the inside of the bend pinches
      // their offset paths together. Keep the guardrail continuous.
      spectatorHill(0.318, 0.372, 1, 18, { col: GRASS });
      hedge(0.314, 0.324, 1, 15, 1.9, HEDGE_C);
      hedge(0.344, 0.378, 1, 15, 1.9, HEDGE_C);
      guardrail(0.310, 0.380, 1, 12, ARMCO);
      marshalPost(K(0.3342), 1, 13);
      for (let i = 0; i < 4; i++) specimen(K(0.330 + i * 0.016), 1, 46, 200 + i * 9);
      // --- behind the viewing bank: a small terrace, a pit-side shed and a
      //     field boundary with a rank of hedgerow oaks beyond it.
      terrace(0.303, 0.331, 1, 32, { rows: 3, rise: 0.9, depth: 2.0, conc: CONCRETE });
      safeBox(K(0.350), 1, 32, [4.0, 2.8, 5], WALL_2);
      groundPatch(K(0.340), 1, 36, [20, 0.16, 56], ROUGH);
      hedge(0.306, 0.322, 1, 54, 2.1, HEDGE_L);
      hedge(0.353, 0.386, 1, 54, 2.1, HEDGE_L);
      rank(0.302, 0.392, 1, 64, 16, 1270, 9.5, 16.0);

      // 10. s 0.4552 +1 10 — STARKEY'S BRIDGE (the deck sits mid-descent, y ~ -18.7 m, per survey)
      guardrail(0.415, 0.495, 1, 11, ARMCO);
      guardrail(0.415, 0.495, -1, 11, ARMCO);
      sponsorHoarding(0.440, 0.472, 1, 12, { step: 12, palette: BOARDS });
      sponsorHoarding(0.440, 0.472, -1, 12, { step: 12, palette: BOARDS });
      place(K(0.4552), 1, 15, [4.0, 6.0, 14], CONCRETE);
      place(K(0.4552), -1, 15, [4.0, 6.0, 14], CONCRETE);
      // THE DECK. Both abutments existed and nothing crossed between them —
      // a landmark named "Bridge" that was a gap in the sky. The belief that
      // blocked it (copied into mosport.js as "there is no `bridge` emitter in
      // the scenery(api) contract") was simply wrong: circuitKit.pedestrianBridge
      // is on the frozen 112-member contract.
      circuitKit.pedestrianBridge({ id: "kit:donington:starkeys", frac: 0.4552,
        clearance: 5.6, depth: 4, thickness: 0.9, required: true });
      layRidge(K(0.452), 1, 44, 60, 16, 6.5, GRASS);
      layRidge(K(0.452), -1, 44, 60, 16, 6.0, GRASS);
      // Gap 13.1 (was 13): at 13 its flag panel (gap - 1.0) stood 2 cm off the
      // gap-12 hoarding and fought from 174 m at near 0.09 (coplanar-audit, #12290).
      marshalPost(K(0.470), 1, 13.1);
      // --- wing walls either side of the abutments, the access track over the
      //     embankment, and trees carrying the crossing into the parkland.
      safeBox(K(0.4482), 1, 22, [3.2, 4.2, 9], CONCRETE);
      safeBox(K(0.4482), -1, 22, [3.2, 4.2, 9], CONCRETE);
      safeBox(K(0.4622), 1, 22, [3.2, 4.2, 9], CONCRETE);
      safeBox(K(0.4622), -1, 22, [3.2, 4.2, 9], CONCRETE);
      hut(K(0.4680), 1, 20, CREAM);
      groundPatch(K(0.4552), 1, 40, [30, 0.16, 26], GRAVEL);
      rank(0.420, 0.492, 1, 58, 14, 1380, 9.0, 15.0);
      rank(0.418, 0.494, -1, 56, 14, 1420, 9.5, 15.5);

      // 11. s 0.5162 -1 22 — SCHWANTZ CURVE: trees, and nothing else
      forestEdge(0.490, 0.556, -1, 22, { col: LEAF, spacing: 14 });
      forestEdge(0.495, 0.552, -1, 44, { col: LEAF_D, spacing: 17 });
      guardrail(0.492, 0.556, -1, 12, ARMCO);
      marshalPost(K(0.5162), -1, 15);
      // --- deep wood: a third rank and scrub at the foot of it. No buildings,
      //     by the brief; the only man-made things here are the marshal post and the guardrail.
      rank(0.486, 0.562, -1, 64, 20, 1490, 10.0, 17.0);
      for (let i = 0; i < 7; i++) bush(K(0.494 + i * 0.010), -1, 30 + (i % 3) * 6, i % 2 ? LEAF_D : LEAF_B);

      // 12. s 0.5713 +1 18 — McLEANS
      tyreWall(0.562, 0.584, 1, 12, TW_Y);
      spectatorHill(0.558, 0.594, 1, 19, { col: GRASS });
      marshalPost(K(0.5713), 1, 14);
      for (let i = 0; i < 6; i++) specimen(K(0.556 + i * 0.013), 1, 40 + (i % 2) * 14, 300 + i * 11);
      guardrail(0.550, 0.600, 1, 12, ARMCO);
      // --- small standing bank with its own hut and a rough-grass apron, then
      //     hedgerow and parkland trees stepping back into the estate.
      safeBox(K(0.588), 1, 30, [3.6, 2.6, 5], WALL_2);
      groundPatch(K(0.574), 1, 34, [22, 0.16, 62], ROUGH);
      hedge(0.548, 0.606, 1, 56, 2.0, HEDGE_L);
      rank(0.544, 0.610, 1, 66, 16, 1600, 9.0, 15.5);

      // 12b. EAST MIDLANDS AIRPORT — parked airliner, eastern apron
      //    Wikipedia: EMA runway west end is ~365 m from the track's east end.
      //    Was authored as climb-out at +130 m (Madrid Barajas / Mexico pattern)
      //    and floated as two unsupported clusters (~128 m gap at racing frac
      //    0.617; #3341). Float-audit has no "airborne on purpose" flag, so the
      //    circuit-only fix seats it on a tarmac pad east of Coppice — still the
      //    EMA cue, never a trackside prop. Dunlop Bridge is NOT modelled:
      //    Adroit rebuild (2010) left it out (Wikipedia).
      {
        const sAir = 0.640;                         // between McLeans and Coppice
        const a = anchor(K(sAir), -1, 480);          // east of Coppice woods; ~EMA side
        // Raw on purpose (#7874): keeping a's height on a miss is the design (1 miss).
        const gy = terrainYAt(a.c[0], a.c[2]);
        const groundY = gy == null ? a.c[1] : gy;
        // Fuselage centre ~2.1 m above apron (narrow-body parked height).
        const c = [a.c[0], groundY + 2.1, a.c[2]];
        const bn = [a.r, a.u, a.t];
        const bf = [a.r, a.t, a.u];                 // cylinder axis along fuselage
        // Mid-grey fuselage (Mexico pattern): pale skin disappears into the
        // overcast English sky on the soft blit; dark reads as a silhouette.
        const FUSE = [0.58, 0.60, 0.64];
        const DARK = [0.28, 0.29, 0.32];
        const TAIL = [0.14, 0.34, 0.52];             // cool EMA-ish fin
        const APRON = [0.32, 0.32, 0.33];
        modelGroup("donington-ema-airliner", {
          center: [c[0], groundY + 4, c[2]], size: [48, 12, 48], basis: bn,
        }, (stage) => {
          const pad = [a.c[0], groundY + 0.12, a.c[2]];
          stage._mat = MAT.CONCRETE;
          seat.box(stage, pad, [40, 0.28, 52], APRON, bn);               // apron footing
          stage._mat = MAT.METAL;
          addCyl(stage, vadd(c, a.t, -16), 1.85, 34, FUSE, 8, bf);
          addBox(stage, c, [32, 0.65, 4.4], DARK, bn);                    // wings
          addBox(stage, vadd(c, a.t, 14.5), [0.55, 4.8, 3.8], TAIL, bn);  // fin
          addBox(stage, vadd(c, a.t, 13.6), [9.5, 0.5, 2.6], DARK, bn);   // tailplane
          // Short gear stubs so the silhouette reads parked, not hovering.
          for (const off of [-6, 4]) {
            addCyl(stage, vadd(vadd(c, a.t, off), a.u, -2.0), 0.18, 1.6, DARK, 4, bn);
          }
        }, { required: true });
      }

      // 13. s 0.6803 -1 14 — COPPICE, the woodland the uphill right runs into
      forestEdge(0.650, 0.720, -1, 16, { col: LEAF_D, spacing: 10 });
      forestEdge(0.655, 0.715, -1, 34, { col: LEAF, spacing: 13 });
      tyreWall(0.674, 0.690, -1, 12.5, TW_Y);
      guardrail(0.650, 0.730, -1, 11, ARMCO);
      sponsorHoarding(0.660, 0.725, -1, 11, RAIL_ADS);
      marshalPost(K(0.6803), -1, 14);
      // --- the coppice has BODY: a third rank, hazel scrub at its foot and a
      //     low ridge carrying the wood up the slope behind the corner.
      rank(0.644, 0.736, -1, 56, 22, 1710, 10.5, 17.5);
      for (let i = 0; i < 8; i++) bush(K(0.652 + i * 0.010), -1, 24 + (i % 3) * 5, i % 2 ? LEAF_D : LEAF_C);
      layRidge(K(0.700), -1, 62, 90, 22, 5.0, GRASS_D);

      // 14. s 0.7592 -1 12 — THE ESSES (spectator tunnel crossing)
      guardrail(0.735, 0.782, -1, 11, ARMCO);
      tyreWall(0.750, 0.768, -1, 12, TW_R);
      grandstandEx(0.756, -1, 24, 40, null, null,
        { roof: "cantilever", tiers: 1, endWalls: true });
      billboard(K(0.744), -1, 15, 8, 3.0, [0.72, 0.72, 0.70]);
      sponsorHoarding(0.730, 0.752, -1, 12.5, { step: 12, palette: BOARDS });
      sponsorHoarding(0.766, 0.790, -1, 12.5, { step: 12, palette: BOARDS });
      fence(0.732, 0.790, -1, 13.5, 3.0, FENCE_C);
      marshalPost(K(0.7592), -1, 15);
      // --- tunnel mouth and its retaining walls, the concourse units behind
      //     the stand, a second small bank, parking and a closing treeline.
      safeBox(K(0.7592), -1, 26, [7, 3.0, 5], CONCRETE);
      safeBox(K(0.7548), -1, 26, [2.4, 3.4, 6], CONCRETE);
      safeBox(K(0.7636), -1, 26, [2.4, 3.4, 6], CONCRETE);
      for (let i = 0; i < 4; i++)
        safeBox(K(0.736 + i * 0.012), -1, 34, [5.2, 3.2, 8], i % 2 ? TENT : CREAM);
      spectatorHill(0.726, 0.746, -1, 24, { col: GRASS });
      groundPatch(K(0.772), -1, 36, [20, 0.16, 58], GRAVEL);
      carPark(0.768, 0.792, -1, 40, 4, 3, 1823);
      hut(K(0.780), -1, 24, CREAM);
      rank(0.724, 0.798, -1, 62, 18, 1840, 9.5, 16.0);

      // 15. s 0.7887 +1 20 — MELBOURNE HAIRPIN: sparse and rural
      // Start both hedges beyond the pinch in their inside-offset paths.
      tyreWall(0.780, 0.800, 1, 13, TW_W);   // older grey stacks out at Melbourne
      hedge(0.784, 0.815, 1, 26, 2.1, HEDGE_C);
      marshalPost(K(0.7887), 1, 16);
      layRidge(K(0.795), 1, 56, 70, 18, 4.5, ROUGH);
      for (let i = 0; i < 3; i++) specimen(K(0.776 + i * 0.018), 1, 52, 400 + i * 15);
      // --- the rural tell: a brick farm building group well back behind the
      //     hedge, a field gate onto rough grazing, and hedgerow standards.
      building(K(0.802), 1, 74, 12, 5.2, 22, { wall: BRICK });
      building(K(0.812), 1, 70, 10, 4.4, 16, { wall: STEEL, arch: "flat" });
      for (let i = 0; i < 4; i++) safeBox(K(0.784 + i * 0.006), 1, 66, [3.4, 2.4, 4.5], i % 2 ? ROUGH : GRASS_D);
      groundPatch(K(0.792), 1, 44, [24, 0.14, 70], ROUGH);
      hedge(0.787, 0.822, 1, 60, 1.9, HEDGE_L);
      rank(0.762, 0.828, 1, 80, 14, 1950, 9.0, 15.0);

      // 16. s 0.8700 -1 30 — MELBOURNE RETURN LEG: the least developed stretch
      hedge(0.820, 0.920, -1, 32, 2.3, HEDGE_C);
      guardrail(0.815, 0.925, -1, 11, ARMCO);
      groundPatch(K(0.870), -1, 18, [22, 0.16, 80], ROUGH);
      groundPatch(K(0.905), -1, 18, [22, 0.16, 60], ROUGH);
      for (let i = 0; i < 5; i++) specimen(K(0.828 + i * 0.020), -1, 46, 500 + i * 19);
      // --- farmland beyond the boundary: a second hedge line making a field,
      //     a stock barn, bales on the stubble and hedgerow standards.
      hedge(0.836, 0.912, -1, 66, 2.0, HEDGE_L);
      building(K(0.884), -1, 78, 13, 5.0, 26, { wall: BRICK_D });
      safeBox(K(0.896), -1, 74, [8, 3.6, 12], STEEL);
      for (let i = 0; i < 6; i++) safeBox(K(0.842 + i * 0.008), -1, 56, [2.8, 2.2, 3.2], i % 2 ? ROUGH : GRASS_D);
      groundPatch(K(0.860), -1, 50, [26, 0.14, 74], GRASS_D);
      layRidge(K(0.890), -1, 58, 90, 22, 4.0, ROUGH);
      rank(0.822, 0.926, -1, 86, 18, 2060, 9.5, 16.0);

      // 17. s 0.9437 +1 13 — brief row "Goddards". Since the line moved onto
      //     the Wheatcroft straight (def startFrac 0.2551) this authored window
      //     is turn 9 of the racing lap (corner-frames), not the lap's closing corner.
      tyreWall(0.936, 0.954, 1, 13, TW_R);
      // No grandstandEx here — at every gap the crowdBank buried into the
      // Goddards exit berm (ground-audit). Viewing is the spectatorHill below
      // plus the S/F stands; Hollywood is the required landmark this wave.
      for (const [s0, s1] of [[0.930, 0.9425], [0.948, 0.972]]) sponsorHoarding(s0, s1, -1, 13, { step: 12, palette: BOARDS });
      marshalPost(K(0.9437), 1, 14);
      building(K(0.962), 1, 24, 8, 5.0, 10, { wall: WALL_2 });
      guardrail(0.925, 0.985, -1, 11.5, ARMCO);
      safeBox(K(0.970), 1, 17, [3.0, 3.4, 12], CONCRETE);
      building(K(0.978), 1, 26, 10, 4.6, 18, { wall: BRICK });
      groundPatch(K(0.968), 1, 38, [22, 0.16, 54], TARMACISH);
      for (let i = 0; i < 4; i++)
        safeBox(K(0.932 + i * 0.013), -1, 44, [5.2, 3.2, 8], i % 2 ? TENT : CREAM);
      // Dropped the floating Goddards terrace (unsupported 1.83 m / 0.54 m);
      // the grandstandEx + spectatorHill below cover viewing.
      rank(0.924, 0.992, -1, 66, 14, 2170, 9.0, 15.5);

      // 18. WHOLE LAP — parkland scatter, base armco, marshal posts
      //     Well-spaced mature broadleaf with mown grass between: the hash gate
      //     drops ~60% of candidates and the distance jitter breaks any rank.
      //     Skipped through the Craner fall (0.17–0.33) on the infield so the
      //     drop stays visible from the Hollywood bank.
      every(22, (k) => {
        const s = k / n;
        const h = hash(k * 37 + 5);
        if (h < 0.50) return;
        for (const side of [-1, 1]) {
          if (side > 0 && s > 0.16 && s < 0.34) continue;      // keep Craner open
          if (side > 0 && (s > 0.94 || s < 0.09)) continue;    // paddock side
          const g = hash(k * 53 + (side > 0 ? 11 : 3));
          if (g < 0.30) continue;
          const dist = 26 + g * 26 + (side < 0 ? 6 : 10);
          const a = anchor(k, side, dist);
          if (onTrack(a.c[0], a.c[2], 10)) continue;
          tree(k, side, dist, 9 + g * 7, LEAVES[Math.floor(g * 6) % 6]);
          if (g > 0.86) bush(k, side, dist - 8, LEAF_D);
        }
      });

      // Parkland woodland blocks: the estate's wood belts, set well back so the
      // near ground stays open grass. Kept off the Craner fall entirely.
      forestEdge(0.355, 0.430, 1, 54, { col: LEAF, spacing: 16 });
      forestEdge(0.480, 0.560, 1, 50, { col: LEAF_D, spacing: 17 });
      forestEdge(0.590, 0.660, -1, 40, { col: LEAF, spacing: 15 });
      forestEdge(0.600, 0.665, 1, 46, { col: LEAF_D, spacing: 18 });
      forestEdge(0.720, 0.760, -1, 38, { col: LEAF, spacing: 16 });
      forestEdge(0.800, 0.865, 1, 44, { col: LEAF, spacing: 18 });
      forestEdge(0.930, 1.000, -1, 46, { col: LEAF_D, spacing: 17 });

      // Far horizon belts BEHIND those: guarded, mixed and thinner, so the
      // parkland has a third distance instead of stopping at one wood edge.
      rank(0.356, 0.432, 1, 74, 14, 3010, 10.0, 16.5);
      rank(0.592, 0.662, -1, 64, 14, 3020, 10.0, 16.5);
      rank(0.598, 0.668, 1, 70, 14, 3030, 9.5, 16.0);
      rank(0.718, 0.762, -1, 60, 10, 3040, 10.0, 16.0);

      // Estate field boundaries: hedgerow with mown verge, the English tell.
      hedge(0.360, 0.440, 1, 24, 2.0, HEDGE_C);
      hedge(0.600, 0.668, 1, 26, 2.0, HEDGE_C);
      hedge(0.700, 0.745, -1, 26, 2.0, HEDGE_C);
      hedge(0.400, 0.448, 1, 46, 1.8, HEDGE_L);
      // Leave a field entrance where the offset hedge panels converge.
      hedge(0.612, 0.636, -1, 30, 1.8, HEDGE_L);
      hedge(0.641, 0.664, -1, 30, 1.8, HEDGE_L);

      // Debris fence on the public side of the lap.
      fence(0.545, 0.700, 1, 15, 2.8, FENCE_C);
      fence(0.780, 0.930, -1, 15, 2.8, FENCE_C);

      // Modest standing banks where the crowd actually gathers — keep clear of
      // the Goddards grandstandEx (was coplanar with its crowdBank).
      spectatorHill(0.660, 0.700, -1, 20, { col: GRASS });
      spectatorHill(0.910, 0.935, -1, 28, { col: GRASS });

      // Continuous armco on the PUBLIC (+1) side so the whole edge reads as a
      // circuit, not a lane. The side −1 lap-wide rail was dropped: the
      // sectional −1 runs above already carry it, and the pair doubled up.
      guardrail(0.10, 0.93, 1, 14.5, ARMCO);
      sponsorHoarding(sl(0.960), sl(0.040), 1, 14.5, RAIL_ADS);   // opposite the pits

      // Posts on the eighths, skipping the ones already placed above.
      for (let i = 0; i < 8; i++) {
        const s = i / 8;
        if (s > 0.30 && s < 0.40) continue;
        marshalPost(K(s), 1, 17);
      }
      // ── RATCLIFFE-ON-SOAR, ENE HORIZON ────────────────────────────────────
      // Donington Park (52.829° N, 1.376° W) → Ratcliffe station (52.861° N,
      // 1.256° W): ~8.8 km on a TRUE COMPASS BEARING of 66.1° (OS/Wikipedia),
      // NOT any road's outboard normal — the normal tracks the road's heading
      // and points 150° away from the station at every node of this lap. Same
      // pattern as scenery/fuji.js: +X is WEST and +Z is NORTH, so a bearing θ
      // clockwise from north is (x, z) = (-sin θ, cos θ), measured from the
      // lap centroid. Closed Sept 2024; cooling towers still standing,
      // demolition not before 2029 (Uniper / East Midlands CCA, 2025).
      // Distance is compressed to 3.4 km for the fog; the towers keep their
      // REAL size and proportions (114 m high, 87 m base, 55 m crown, 8 in two
      // rows of four on ~150 m centres; chimney 199 m), so they subtend ~2.6x
      // the real angle — they read as cooling towers, not silos.
      {
        const RAT_BEARING = 66.1 * Math.PI / 180, RAT_DIST = 3400;
        const rx = -Math.sin(RAT_BEARING), rz = Math.cos(RAT_BEARING);   // toward the station
        const sx = -rz, sz = rx;                                       // across the sightline
        const { cx, cz } = lapBounds();
        const hx = cx + rx * RAT_DIST, hz = cz + rz * RAT_DIST;
        // Raw on purpose (#7874): the hub sits off the ribbon; pyMin is the design (1 miss).
        const hg = terrainYAt(hx, hz);
        const hubY = hg === null ? pyMin : hg;
        const COOL = [0.60, 0.62, 0.64];
        const CHIM = [0.54, 0.56, 0.58];
        const UP = [[sx, 0, sz], [0, 1, 0], [rx, 0, rz]];
        const at = (across, depth) => [hx + sx * across + rx * depth, hz + sz * across + rz * depth];
        // Raw on purpose (#7874): the cooling towers stand off the ribbon on hubY (9 misses).
        const floor = (x, z) => { const g = terrainYAt(x, z); return (g === null ? hubY : g) - 1; };
        const TH = 114, TR0 = 43.5, TR_WAIST = 25, TR_TOP = 27.5;   // m; hyperbolic shell as two frusta
        const CHIM_H = 199, CHIM_R0 = 11, CHIM_R1 = 6.5;
        const CHIM_AT = [320, -60];
        modelGroup("donington-ratcliffe-power", {
          center: [at(31, 0)[0], hubY + 105, at(31, 0)[1]],
          size: [604, 230, 244],
          basis: UP,
        }, (stage) => {
          for (const across of [-225, -75, 75, 225]) {
            for (const depth of [-75, 75]) {
              const [x, z] = at(across, depth);
              const y = floor(x, z);
              addFrustum(stage, [x, y, z], TR0, TR_WAIST, TH * 0.46 + 1, COOL, 10, null);
              addFrustum(stage, [x, y + TH * 0.46, z], TR_WAIST, TR_TOP, TH * 0.54 + 1, COOL, 10, null);
            }
          }
          const [cxp, czp] = at(CHIM_AT[0], CHIM_AT[1]);
          addFrustum(stage, [cxp, floor(cxp, czp), czp], CHIM_R0, CHIM_R1, CHIM_H + 1, CHIM, 10, null);
        }, { required: true });
      }

        // ---------------------------------------------------------------- FAR HORIZON
      // Without a horizon the road rises and falls through a pancake-flat plane
      // that meets the sky at a hard edge: the road moves and nothing behind it
      // does, so the elevation reads as exaggerated.
      // These are gentle Leicestershire farmland. The park sits in the Trent valley's
      // shallow rise — the horizon is hedgerow and low ridge, deliberately the
      // softest of the four, because that is what is actually there.
      // Placed off the lap by anchor() so they follow the circuit's own frame,
      // and seated on terrainYAt so they rise out of the ground rather than
      // float on it.
      // snowline ABOVE the summit: the default is 0.62, which put snow and
      // rock on the top 38% of hills this size — Leicestershire hedgerow and pasture
      // carries neither.
      const farHill = CircuitKit.farHill({
        anchor, K, mountain,
        rough: 0.18,
        forest: [0.20, 0.34, 0.20],
        // Raw on purpose (#7874): far hills sit off the ribbon on the anchor height (5 misses).
        ground: (a) => {
          const y = terrainYAt(a[0], a[2]);
          return y === null ? a[1] : y;
        },
      });
      farHill(0.08, 1, 1178, 1886, 54, -25);
      farHill(0.28, -1, 1240, 1722, 47, -22);
      farHill(0.52, 1, 1364, 2050, 61, -27);
      farHill(0.72, -1, 1147, 1558, 44, -21);
      farHill(0.9, 1, 1271, 1804, 51, -23);
  };
