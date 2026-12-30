/* Apex 26 — KYALAMI scenery (data only), split out of js/circuits/kyalami.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["kyalami"] =
  function (api) {
      const { K, lapBounds, out, MAT, n, pyMin, hash, every, anchor, vadd, onTrack, seat,
        tree, ridge, landmarkKit, building, spectatorHill, sponsorHoarding,
        broadcastCompound, gantry, marshalPost, motorhome,
        fence, guardrail, tyreWall, groundPatch, modelGroup,
        addBox, addCyl, addFrustum, forestEdge,
        acacia, mountain, circuitKit, addPyramid, groundUnder, terrainYAt, groundAt, floodMast } = api;

      const THORN = [0.24, 0.36, 0.20], THORN_D = [0.19, 0.30, 0.17];
      const GUM = [0.20, 0.34, 0.22];
      const SCRUB = [0.44, 0.40, 0.22], SCRUB_D = [0.36, 0.34, 0.19];
      const EARTH = [0.62, 0.44, 0.28];
      const BRICK = [0.58, 0.36, 0.27], BRICK_D = [0.48, 0.29, 0.22];
      const IRON = [0.72, 0.71, 0.68], OXIDE = [0.56, 0.26, 0.18];
      const DUMP = [0.78, 0.72, 0.52];          // pale cyanided reef sand

      // -side, matching the fleet idiom (albert_park:608, estoril:195,
      // interlagos:171, madrid, shanghai all write `const IN = -side`):
      // +1 along a.r points AT the track. This file had the sign inverted, so
      // everything built through it faced away — garages, race-control windows
      // and all five iron terraces, whose rows step `inw * (5.4 - t * 1.35)`
      // while y rises: with the wrong sign they climb TOWARD the tarmac and
      // the terrace rakes backwards.
      const IN = (side) => -side;

      // FRAME (2026-11-18, #5316 CIRC2-05). The lap runs ANTICLOCKWISE now, as
      // the real circuit does (def `reverse: false`; SRO/IGTC 2023 Kyalami 9 Hour
      // briefing notes p. 8). Every literal below was re-keyed from the old
      // clockwise authoring frame so the dressing stays where it stood: frac
      // f -> 1 - f, range [a, b] -> [1 - b, 1 - a]; the (k|s, side) helpers keep
      // their side (the reverse flag's side flip and the direction flip cancel),
      // the raw-side groundPatch / circuitKit negate it. The one deliberate move
      // is the pit straight: the engine's pit complex (`pit.side: -1`) is now
      // on the INFIELD, driver's left, as the SRO pit-lane drawing (p. 9) has
      // it, so the paddock group crossed to -1 and the main grandstand to +1,
      // both placed in metres from the new line with RACE(m).
      // Lap order (SRO): T1 The Kink, T2 Crowthorne, T3-4 Jukskei Sweep,
      // T5 Barbeque, T6 Sunset, T7 Clubhouse, T8-9 The Esses, T10 Leeukop,
      // T11, T12 Mineshaft, T13-14 The Crocodiles, T15 Cheetah, T16 Ingwe.
      const SHIFT = api.def._sceneryShift || 0;
      const RACE = (m) => (((m / (n * api.ds) - SHIFT) % 1) + 1) % 1;   // racing metres from the line -> authored frac

      // 1. HIGHVELD VELD — flat-topped acacia thorn trees scattered over open
      //    golden grass, plus the ranks of imported blue-gum along the
      //    boundary. Sparse and low: the veld reads as open, never wooded.
      //    api.acacia (nature.js) builds the flat-topped thorn as ONE connected
      //    trunk -> fork -> layered-slab stack; it replaced a hand-rolled
      //    single-box umbrella here (same sites, same hash, same sizes).
      const openArea = (s) => (s >= 0.90 || s <= 0.08) || (s >= 0.52 && s <= 0.64);
      every(30, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        const h = hash(k * 31);
        if (h < 0.42) return;
        const side = h < 0.5 ? -1 : 1, dist = 16 + h * 14;
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 8)) return;
        // +0.13 m: slab tops clear the generic acacia scatter's (furniture.tree)
        // by > MIN_SEP — at 5.0 one crown sat 16 mm under a scatter crown.
        acacia(k, side, dist, 5.13 + h * 3, h < 0.6 ? THORN : THORN_D,
          { spread: 7 + h * 3, layers: h < 0.75 ? 2 : 1 });
      });
      every(24, (k) => {
        const h = hash(k * 97 + 23);
        if (h < 0.48) return;
        const s = k / n;
        // Clear of spectator banks and the main-GS bowl (clip-audit).
        if ((s >= 0.70 && s <= 0.78) || (s >= 0.48 && s <= 0.58) || s >= 0.93) return;
        // Low wide mound of dry scrub (bush() is a green cone that read as a marker on straw ground).
        const side = h < 0.72 ? -1 : 1, a = anchor(k, side, 7 + h * 6);
        if (onTrack(a.c[0], a.c[2], 3)) return;
        // A mound at the foot of a cut wall reads the floor (one terrain sampler, #7132)
        // while the wall rises over its crown: skip it where any crown point is underground.
        const top = a.c[1] + 0.55;
        for (let i = 0; i < 4; i++) {
          const g = groundAt(a.c[0] + Math.cos(i * 1.5708) * 0.7, a.c[2] + Math.sin(i * 1.5708) * 0.7);
          if (g != null && g > top) return;
        }
        out._mat = MAT.FOLIAGE;
        addFrustum(out, vadd(a.c, a.u, -0.2), 1.5 + h * 0.8, 0.7, 0.75, h < 0.6 ? SCRUB : SCRUB_D, 5, [a.r, a.u, a.t]);
        out._mat = 0;
      });
      // Blue-gum windbreak rows on the boundary — tall, in lines; lobed eucalypt crowns (columnar read as conifers).
      // Park-circuit fold: 52 m off one edge can sit over a parallel stretch
      // (props-over-road S6 band-span at frac ~0.236, dark crown over the road).
      every(20, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        const side = (Math.floor(k / 20) % 2) ? 1 : -1;
        const dist = 52 + (k % 3) * 4;
        const h = 18 + hash(k * 7) * 6;
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 12)) return;
        tree(k, side, dist, h, GUM, { crown: "lobed" });
      });
      for (const [id, s, side, d, w, l] of [
        ["kyalami-earth-ingwe", 0.885, 1, 26, 22, 90],
        ["kyalami-earth-mineshaft", 0.670, -1, 30, 18, 70],
        ["kyalami-earth-clubhouse", 0.410, 1, 34, 20, 76],
        ["kyalami-earth-crocodiles", 0.750, -1, 28, 16, 62],  // worn walkway on the descent
        ["kyalami-earth-climb", 0.530, -1, 44, 20, 80],     // laterite approach below the climb terrace
      ]) groundPatch(K(s), side, d, [w, 0.16, l], EARTH, { id, samples: 6 });

      // The paddock is on -1 with the engine's pit complex (def `pit.side`:
      // the INFIELD, driver's left on the main straight, SRO briefing p. 9).
      // The complex builds the garages 14-27 m out along about -46..+86 m of
      // the line and keeps 30 m of the row's arc; anything whose footprint
      // enters that is superseded (models.js). So the brick block and race
      // control stand BEHIND the garages (the Suzuka idiom), 46 m out, and the
      // block's bays open onto the paddock (inw = IN(+1): away from the track)
      // rather than at the garage backs.
      {
        const a = anchor(K(RACE(20)), -1, 46), b = [a.r, a.u, a.t];
        const bays = 12, pitch = 7.4, len = bays * pitch, inw = IN(1);
        modelGroup("kyalami-pit-block", {
          center: vadd(a.c, a.u, 7), size: [20, 15, len + 6], basis: b,
        }, (stage) => {
          stage._mat = MAT.BRICK;
          seat.box(stage, a.c, [12, 7.6, len], BRICK, b);
          stage._mat = MAT.CONCRETE;
          for (let i = 0; i < bays; i++) {           // garage bays and lintels
            const p = vadd(vadd(a.c, a.t, (i - (bays - 1) / 2) * pitch), a.r, inw * 5.9);
            seat.box(stage, p, [0.5, 4.6, 5.6], [0.17, 0.19, 0.21], b);
            seat.box(stage, vadd(p, a.u, 4.6), [0.7, 0.5, 6.4], [0.80, 0.78, 0.74], b);
          }
          stage._mat = MAT.METAL;
          const eave = vadd(vadd(a.c, a.u, 8.0), a.r, inw * 9.0);
          for (let i = 0; i <= bays; i++) {
            const p = vadd(vadd(a.c, a.t, (i - bays / 2) * pitch), a.r, inw * 9.0);
            seat.cyl(stage, p, 0.13, 8.0, [0.66, 0.65, 0.62], 6, b);
            addBox(stage, vadd(vadd(p, a.u, 7.4), a.r, -inw * 1.6),
              [3.4, 0.16, 0.16], [0.66, 0.65, 0.62], b);   // knee brace
          }
          addBox(stage, vadd(vadd(a.c, a.u, 8.3), a.r, inw * 3.2), [12.4, 0.35, len + 4], IRON, b);
          addBox(stage, vadd(eave, a.u, 0.15), [0.5, 0.9, len + 4], OXIDE, b);
          // Corrugated deck over the block itself — ribs, not a smooth slab.
          for (let i = 0; i * 1.5 < len + 4; i++) {
            const p = vadd(a.c, a.t, -(len + 4) / 2 + i * 1.5 + 0.75);
            addBox(stage, vadd(vadd(p, a.u, 8.05), a.r, inw * 3.2), [12.4, 0.30, 0.8], [0.62, 0.62, 0.60], b);
          }
          stage._mat = 0;
        }, { required: true });
      }
      {
        const a = anchor(K(RACE(-40)), -1, 46), b = [a.r, a.u, a.t], inw = IN(-1);
        modelGroup("kyalami-race-control", {
          center: vadd(a.c, a.u, 15), size: [20, 34, 18], basis: b,
        }, (stage) => {
          stage._mat = MAT.BRICK;
          seat.box(stage, a.c, [12, 13, 14], BRICK_D, b);
          stage._mat = MAT.CONCRETE;
          for (let f = 1; f <= 3; f++) {
            seat.box(stage, vadd(vadd(a.c, a.u, f * 3.8), a.r, inw * 6.1),
              [0.4, 1.9, 12], [0.16, 0.20, 0.24], b);                    // window band
            seat.box(stage, vadd(vadd(a.c, a.u, f * 3.8 + 2.0), a.r, inw * 7.2),
              [2.6, 0.35, 12.8], [0.84, 0.82, 0.78], b);                 // sun louvre
          }
          seat.box(stage, vadd(a.c, a.u, 13), [13.5, 0.5, 15.5], [0.84, 0.82, 0.78], b);
          stage._mat = MAT.METAL;
          for (const [dr, dt] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]])
            seat.cyl(stage, vadd(vadd(vadd(a.c, a.r, dr), a.t, dt), a.u, 13.5), 0.16, 13, [0.60, 0.60, 0.58], 5, b);
          for (let i = 0; i < 5; i++)                 // lattice mast bracing
            addBox(stage, vadd(a.c, a.u, 15 + i * 2.5), [4.6, 0.13, 4.6], [0.60, 0.60, 0.58], b);
          seat.box(stage, vadd(a.c, a.u, 26.5), [5.2, 1.4, 5.2], OXIDE, b);
          stage._mat = 0;
        }, { required: true });
      }
      gantry(RACE(0), 8.5, [0.15, 0.15, 0.18]);     // the start/finish line
      gantry(0.032, 8.0, [0.15, 0.15, 0.18]);       // second gantry, 345 m on (where it always stood)
      for (const m of [-228, -170, -112, 115]) {
        building(K(RACE(m)), -1, 38, 25, 9, 19,
          { kind: "chevron", wall: [0.84, 0.80, 0.72], window: [0.32, 0.34, 0.38], floor: 4.5 });
      }
      // Paddock hospitality — sparse, far out. Closer pads buried into the
      // pit-straight grade (ground-audit).
      for (const [m, gap, w] of [[-60, 78, 10], [-5, 82, 9], [60, 80, 10]]) {
        const h = hash(K(RACE(m)) * 71);
        motorhome(K(RACE(m)), -1, gap, w, 4, 6, { wall: [0.68 + h * 0.22, 0.68, 0.68] });
      }
      broadcastCompound(K(RACE(235)), -1, 70, { vans: 3, dishes: 2, mastH: 9 });
      // Spectator side of the pit straight (outside, +1), opposite the pits.
      sponsorHoarding(RACE(-220), RACE(220), 1, 10.13, { h: 2.4, step: 12,
        palette: [[0.80, 0.10, 0.12], [0.80, 0.10, 0.12], [0.93, 0.93, 0.91], [0.93, 0.93, 0.91], [0.13, 0.13, 0.15], [0.13, 0.13, 0.15]] });

      // Sponsor boards in 36 m one-colour blocks (#15316): Kyalami's red, black and gold, with South African green on the outfield.
      {
        const RED = [0.80, 0.10, 0.12], WHT = [0.93, 0.93, 0.91], BLK = [0.13, 0.13, 0.15], GLD = [0.94, 0.72, 0.14], GRN = [0.06, 0.42, 0.26];
        for (const [s0, s1, side, gap, a, b] of [
          [0.045, 0.09, 1, 10.3, RED, WHT],   // before T2
          [0.172, 0.196, 1, 9.3, BLK, GLD],   // T5, outside
          [0.275, 0.312, -1, 9.3, GRN, WHT],   // T6, outside
          [0.44, 0.466, 1, 10.3, RED, BLK],   // T8, outside
          [0.598, 0.628, 1, 9.3, GLD, GRN],   // T11, outside
          [0.822, 0.852, -1, 9.3, RED, WHT],   // T15, outside
        ]) sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, palette: [a, a, a, b, b, b] });
      }
      const CROWD = [[0.86, 0.84, 0.80], [0.20, 0.24, 0.34], [0.72, 0.24, 0.20],
                     [0.24, 0.44, 0.30], [0.90, 0.72, 0.24], [0.42, 0.36, 0.32]];
      // A truss post stands on the ground under it, not the road frame: on the
      // Ingwe and Clubhouse falls (labelled Crowthorne and Leeukop then) the front
      // posts hung 0.5-0.6 m in the air (#5088).
      const post = (stage, foot, rad, h, b) => {
        const gy = groundAt(foot[0], foot[2]);
        const drop = Number.isFinite(gy) ? Math.min(6, Math.max(0, foot[1] - gy + 0.2)) : 0;
        seat.cyl(stage, [foot[0], foot[1] - drop, foot[2]], rad, h + drop, OXIDE, 5, b);
      };
      const ironTerrace = (id, k, side, dist, bays, opts) => {
        opts = opts || {};
        const rows = opts.rows || 6, pitch = 6.2, len = bays * pitch;
        const a = anchor(k, side, dist), b = [a.r, a.u, a.t], inw = IN(side);
        const backH = 2.0 + rows * 1.15;
        modelGroup(id, {
          center: vadd(a.c, a.u, (backH + 5) / 2), size: [16, backH + 6, len + 3], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          for (let t = 0; t < rows; t++) {           // stepped terracing
            const lat = inw * (5.4 - t * 1.35), y = t * 1.15;
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y), [1.35, 1.15, len], [0.74, 0.72, 0.67], b);
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y + 1.15), [1.15, 0.45, len - 1.5],
              (t % 2) ? [0.62, 0.60, 0.56] : [0.68, 0.66, 0.62], b);
            stage._mat = MAT.FABRIC;
            for (let j = 0; j * 0.85 < len - 2; j++) {
              const h2 = hash(k * 31 + t * 97 + j * 13);
              if (h2 < 0.42) continue;
              seat.box(stage, vadd(vadd(vadd(a.c, a.r, lat), a.t, -len / 2 + 1 + j * 0.85), a.u, y + 1.6),
                [0.5, 0.9, 0.42], CROWD[Math.floor(h2 * 97) % CROWD.length], b);
            }
            stage._mat = MAT.CONCRETE;
          }
          stage._mat = MAT.METAL;
          for (let i = 0; i <= bays; i++) {          // raked red-oxide trusses
            const p = vadd(a.c, a.t, (i - bays / 2) * pitch);
            post(stage, vadd(p, a.r, -inw * 6.0), 0.17, backH + 4.6, b);
            post(stage, vadd(p, a.r, inw * 6.2), 0.15, backH + 1.4, b);   // clear of row 0 (lat 5.4, 1.35 deep)
            addBox(stage, vadd(vadd(p, a.r, -inw * 0.3), a.u, backH + 3.0),
              [11.8, 0.16, 0.16], OXIDE, b);
            addBox(stage, vadd(vadd(p, a.r, -inw * 0.3), a.u, backH + 2.0),
              [11.8, 0.14, 0.14], OXIDE, b);
          }
          // Corrugated sheeting, laid rib by rib so the roof reads as iron.
          for (let i = 0; i * 1.4 < len; i++) {
            const p = vadd(a.c, a.t, -len / 2 + i * 1.4 + 0.7);
            addBox(stage, vadd(vadd(p, a.r, -inw * 0.3), a.u, backH + 3.6),
              [12.6, 0.28, 0.75], (i % 2) ? IRON : [0.65, 0.64, 0.61], b);
          }
          stage._mat = 0;
        });
      };
      // Gap 36 (was 13): dual_lite day S/F orbit (az 45 / el 20 / dist 42) puts
      // the eye ~28 m lateral — inside the old terrace roof / crowd mass, so
      // frac-0 orbit+trackside looked into/under the slatted bowl (#3316).
      ironTerrace("kyalami-terrace-main", K(RACE(115)), 1, 36, 15, { rows: 7 });
      // Ingwe exit, outside: the infield here is the pit entry road now.
      ironTerrace("kyalami-terrace-ingwe", K(0.922), 1, 20, 10, { rows: 6 });
      ironTerrace("kyalami-terrace-esses", K(0.435), -1, 22, 8, { rows: 5 });
      // Main grandstand opposite the pits on the S/F straight — face-brick /
      // sandstone bowl under a corrugated lean-to (Highveld vernacular; not a
      // Tilke cantilever). Sources: circuit visual brief; SAHO / official site
      // place the main spectator bank on the pit-straight (exact bay count and
      // seat total not surveyed — length kept modest ~80 m).
      // Emit body lives in a local fn so BATCH-01's 2200-char required window fits.
      // Side +1 (the outside, opposite the infield pits), centred 20 m past
      // the line. Gap 36 (was 16): past the dual_lite S/F orbit eye
      // (~28 m lateral) so start cells see the Highveld pit straight, not the
      // lean-to underside (#3316). Sponsor hoarding is at 10.1 m.
      {
        const side = 1, dist = 36, kGS = K(RACE(20));
        const a = anchor(kGS, side, dist);
        if (!onTrack(a.c[0], a.c[2], 10)) {
          const b = [a.r, a.u, a.t], inw = IN(side);
          const bays = 12, pitch = 6.6, len = bays * pitch, rows = 6;
          const backH = 2.0 + rows * 1.15;
          const SAND = [0.78, 0.72, 0.58], SAND_D = [0.70, 0.64, 0.52];
          const emitMainGS = (stage) => {
            stage._mat = MAT.CONCRETE;
            seat.box(stage, a.c, [14, 0.5, len + 2], SAND_D, b);
            for (let t = 0; t < rows; t++) {
              const lat = inw * (5.6 - t * 1.4), y = 0.5 + t * 1.15;
              seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y),
                [1.4, 1.15, len], t % 2 ? SAND : SAND_D, b);
              seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y + 1.15),
                [1.2, 0.4, len - 1.5], [0.66, 0.62, 0.54], b);
              stage._mat = MAT.FABRIC;
              for (let j = 0; j * 1.2 < len - 2; j++) {
                const h2 = hash(kGS * 31 + t * 97 + j * 13);
                if (h2 < 0.48) continue;
                seat.box(stage, vadd(vadd(vadd(a.c, a.r, lat), a.t, -len / 2 + 1 + j * 1.2), a.u, y + 1.55),
                  [0.5, 0.85, 0.42], CROWD[Math.floor(h2 * 97) % CROWD.length], b);
              }
              stage._mat = MAT.CONCRETE;
            }
            for (const dt of [-len / 2 - 0.4, len / 2 + 0.4])   // footed 0.08 m under the slab
              seat.box(stage, vadd(vadd(vadd(a.c, a.t, dt), a.r, -inw * 0.4), a.u, -0.08),
                [12, backH + 1.28, 0.7], SAND_D, b);
            stage._mat = MAT.METAL;
            for (let i = 0; i <= bays; i++) {
              const p = vadd(a.c, a.t, (i - bays / 2) * pitch);
              seat.cyl(stage, vadd(p, a.r, -inw * 6.2), 0.18, backH + 4.8, OXIDE, 5, b);
              seat.cyl(stage, vadd(p, a.r, inw * 6.2), 0.15, backH + 1.6, OXIDE, 5, b);   // clear of row 0 (lat 5.6, 1.4 deep)
              addBox(stage, vadd(vadd(p, a.r, -inw * 0.3), a.u, backH + 3.2),
                [12.2, 0.18, 0.18], OXIDE, b);
            }
            for (let i = 0; i * 1.4 < len; i++) {
              const p = vadd(a.c, a.t, -len / 2 + i * 1.4 + 0.7);
              addBox(stage, vadd(vadd(p, a.r, -inw * 0.3), a.u, backH + 3.8),
                [12.8, 0.28, 0.75], (i % 2) ? IRON : [0.65, 0.64, 0.61], b);
            }
            stage._mat = 0;
          };
          modelGroup("kyalami-main-grandstand", {
            center: vadd(a.c, a.u, (backH + 5) / 2), size: [18, backH + 8, len + 4], basis: b,
          }, emitMainGS, { required: true });
        }
      }

      // Corner run-off kits, anchored on def.turns (racing frame) rather than
      // frac literals: the old literals sat 78-130 m off their apexes and on the
      // INSIDE (corner-frames 2026-11-10). The two emitter families take the
      // same side convention on this forward lap: engine and authored -1 = the
      // driver's left. A left-hander's outside is the right (+1).
      const TURN = (i) => (((api.def.turns[i - 1] - SHIFT) % 1) + 1) % 1;

      // T16 Ingwe (left hairpin onto the straight): gravel + red tyre wall on
      // the outside (right). No spectatorHill on the drop — ironTerrace covers
      // seating; a bank here clipped bushes and hung unsupported over the grade.
      groundPatch(K(TURN(16)), 1, 6, [28, 0.18, 54], EARTH,
        { id: "kyalami-ingwe-gravel", samples: 8 });
      tyreWall(TURN(16) - 0.008, TURN(16) + 0.008, 1, 35, [0.86, 0.20, 0.18]);
      marshalPost(K(TURN(16) - 0.006), -1, 10);

      // T13 The Crocodiles (right hairpin): gravel + blue tyre wall on the outside (left).
      groundPatch(K(TURN(13)), -1, 5, [12, 0.18, 34], EARTH,
        { id: "kyalami-crocodiles-gravel", samples: 6 });
      tyreWall(TURN(13) - 0.007, TURN(13) + 0.007, -1, 18, [0.93, 0.93, 0.91]);
      marshalPost(K(TURN(13) - 0.004), 1, 9);

      // Spectator bank on the run down to T13 the Crocodiles (not a run-off kit).
      spectatorHill(0.715, 0.765, 1, 30, { rows: 2, rise: 0.95, depth: 1.6, density: 0.28, step: 11 });

      // T7 Clubhouse (left): gravel on the outside (right).
      groundPatch(K(TURN(7)), 1, 5, [26, 0.18, 34], EARTH,
        { id: "kyalami-clubhouse-gravel", samples: 6 });
      marshalPost(K(TURN(7) + 0.004), -1, 9);

      // T2 Crowthorne (left, the first heavy stop): gravel + yellow tyre wall on the outside (right).
      groundPatch(K(TURN(2)), 1, 5, [28, 0.18, 36], EARTH,
        { id: "kyalami-crowthorne-gravel", samples: 6 });
      tyreWall(TURN(2) - 0.007, TURN(2) + 0.007, 1, 34, [0.80, 0.10, 0.12]);
      marshalPost(K(TURN(2) - 0.004), -1, 9);

      // Crowthorne exit terrace (outside, ~56 m past the apex).
      ironTerrace("kyalami-terrace-crowthorne", K(0.115), 1, 18, 9, { rows: 5 });

      spectatorHill(0.49, 0.57, 1, 32, { rows: 2, rise: 0.95, depth: 1.6, density: 0.30, step: 11 });
      // 0.522, not the mirrored 0.530: on the forward lap the rake faces the road and
      // its low rows met the slope there (ground-audit buried 6 -> 8).
      ironTerrace("kyalami-terrace-climb", K(0.522), 1, 30, 10, { rows: 6 });

      for (const [s0, s1] of [[0.77, 0.89], [0.60, 0.72], [0.45, 0.54], [0.14, 0.40]]) {
        guardrail(s0, s1, -1, 8, [0.80, 0.81, 0.83]);
        guardrail(s0, s1,  1, 8, [0.80, 0.81, 0.83]);
      }
      // Pit straight: rail on the pit side (infield), catch fence on the spectator side.
      // The rail stops at the pit-exit line (+110 m): past it the exit road blends
      // back across its 4 m and a rail there stood 0.5 m proud of the ground (scenery-seats).
      guardrail(RACE(-270), RACE(110), -1, 4.0, [0.85, 0.85, 0.88]);
      fence(RACE(-224), RACE(270), 1, 10.3, 4, [0.74, 0.76, 0.80]);
      for (const s of [0.85, 0.68, 0.56, 0.38, 0.26, 0.10]) {
        marshalPost(K(s), hash(K(s)) < 0.5 ? -1 : 1, 9);
      }

      const { cx, cz, radius: rad } = lapBounds();
      if (landmarkKit) landmarkKit.ridgeRing(out, {
        cx, cz, rad, pyMin, jitter: 36, skirt: 34,
        hash, onTrack, ridge,
        rings: [
          [150, 40, 180, 50, 10, 6, [0.40, 0.38, 0.22]],
          [280, 32, 250, 70, 20, 12, [0.34, 0.34, 0.24]],
          [440, 24, 320, 92, 36, 20, [0.38, 0.40, 0.40]],
        ],
      });
      for (const [ang, r, baseR, topR, h] of [
        [0.55, 1.00, 150, 78, 44], [0.86, 1.16, 118, 62, 34],
        [1.18, 0.94, 132, 68, 39], [1.62, 1.22,  96, 48, 28],
      ]) {
        const rr = rad + 300 * r;
        const tx = cx + Math.cos(ang) * rr, tz = cz + Math.sin(ang) * rr;
        if (onTrack(tx, tz, baseR + 20)) continue;
        out._mat = MAT.SAND;
        // Four planar batters and a thin square cap produce the characteristic
        // engineered mine-dump mesa: straight sides and a dead-level skyline.
        addFrustum(out, [tx, pyMin - 1, tz], baseR, topR, h, DUMP, 4, null);
        addFrustum(out, [tx, pyMin - 1 + h, tz],
          topR, topR, 0.6, [0.72, 0.67, 0.48], 4, null);
        out._mat = 0;
      }
      {
        const k = K(0.45);
        for (let i = 0; i < 9; i++) {
          building(k, 1, 520 + i * 24, 16, 14 + (i % 4) * 5, 16,
            { kind: "podium", wall: [0.62 + i * 0.012, 0.64 + i * 0.012, 0.70], window: [0.54, 0.56, 0.62] });
        }
      }

      {
        const a = anchor(K(0.66), -1, 210);
        const b = [a.r, a.u, a.t];
        modelGroup("kyalami-headgear", {
          center: vadd(a.c, a.u, 20), size: [26, 48, 68], basis: b,
        }, (stage) => {
          stage._mat = MAT.METAL;
          // Winder-house mass is the ground pad (BFS root for the lattice).
          stage._mat = MAT.CONCRETE;
          seat.box(stage, a.c, [16, 10, 16], [0.56, 0.46, 0.38], b);
          stage._mat = MAT.METAL;
          const legs = [[-6, -6], [6, -6], [-6, 6], [6, 6]];
          for (const [dx, dz] of legs)
            seat.cyl(stage, vadd(vadd(a.c, a.r, dx), a.t, dz), 0.5, 30, [0.42, 0.38, 0.34], 6, b);
          for (let i = 1; i <= 5; i++) {
            const y = i * 5;
            addBox(stage, vadd(a.c, a.u, y), [12.6, 0.28, 0.28], [0.44, 0.40, 0.36], b);
            addBox(stage, vadd(a.c, a.u, y), [0.28, 0.28, 12.6], [0.44, 0.40, 0.36], b);
            addBox(stage, vadd(a.c, a.u, y - 2.5), [13.6, 0.24, 0.24], [0.40, 0.36, 0.33], b);
          }
          seat.box(stage, vadd(a.c, a.u, 30), [14, 4.5, 14], [0.48, 0.44, 0.40], b);
          // Two sheave wheels side by side, axles across the frame.
          for (const dz of [-3.2, 3.2])
            addCyl(stage, vadd(vadd(a.c, a.u, 36.6), a.t, dz), 4.2, 0.9,
              [0.34, 0.31, 0.28], 12, [a.r, a.t, a.u]);
          stage._mat = MAT.RUST;
          // Conveyor incline out to the dump: a leaning gantry on trestles.
          for (let i = 0; i < 5; i++) {
            const p = vadd(a.c, a.t, 10 + i * 4.2);
            seat.cyl(stage, p, 0.24, 6 + i * 1.6, [0.46, 0.34, 0.26], 5, b);
            addBox(stage, vadd(p, a.u, 6.6 + i * 1.6), [2.4, 1.0, 4.6], [0.50, 0.38, 0.28], b);
          }
          stage._mat = 0;
        }, { required: true });
      }
      {
        // Windpump — dam shares the tower's terrain sample via a short trough
        // so it cannot hang off a different grade sample 10 m out.
        const a = anchor(K(0.30), 1, 96), b = [a.r, a.u, a.t];
        modelGroup("kyalami-windpump", {
          center: vadd(a.c, a.u, 9), size: [28, 22, 20], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          seat.box(stage, a.c, [8.0, 0.5, 8.0], [0.62, 0.58, 0.50], b);
          stage._mat = MAT.METAL;
          // Central mast is the BFS spine through the head.
          seat.cyl(stage, a.c, 0.28, 14.0, [0.55, 0.54, 0.52], 6, b);
          for (const [dr, dt] of [[-1.9, -1.9], [1.9, -1.9], [-1.9, 1.9], [1.9, 1.9]])
            seat.cyl(stage, vadd(vadd(a.c, a.r, dr), a.t, dt), 0.12, 12.8, [0.55, 0.54, 0.52], 5, b);
          for (let i = 1; i <= 4; i++) {
            addBox(stage, vadd(a.c, a.u, i * 2.6), [4.2, 0.4, 0.4], [0.55, 0.54, 0.52], b);
            addBox(stage, vadd(a.c, a.u, i * 2.6), [0.4, 0.4, 4.2], [0.55, 0.54, 0.52], b);
          }
          // Hub / vane sit on the mast crown (overlap mast AABB).
          const hub = vadd(a.c, a.u, 13.5);
          addCyl(stage, hub, 0.7, 0.55, [0.60, 0.58, 0.55], 10, [a.r, a.t, a.u]);
          for (let i = 0; i < 8; i++) {
            const ang = i * 0.7854;
            const mid = vadd(vadd(hub, a.r, Math.cos(ang) * 1.5), a.u, Math.sin(ang) * 1.5);
            addBox(stage, mid, [Math.abs(Math.cos(ang)) * 2.2 + 0.55,
              Math.abs(Math.sin(ang)) * 2.2 + 0.55, 0.18], [0.72, 0.71, 0.68], b);
          }
          addBox(stage, vadd(vadd(hub, a.t, 2.4), a.u, 0.1), [0.14, 1.6, 2.8], [0.70, 0.68, 0.64], b);
          stage._mat = MAT.RUST;
          // Dam beside the pad — raised trough so pad/trough are not flat-coplanar;
          // dam foot sits slightly proud of the pad (was 0.33 m buried).
          const damFoot = vadd(vadd(a.c, a.r, 7.5), a.u, 0.35);
          seat.box(stage, vadd(vadd(a.c, a.r, 4.0), a.u, 0.3), [4.0, 0.35, 1.0], [0.50, 0.42, 0.32], b);
          seat.cyl(stage, damFoot, 4.6, 2.4, [0.52, 0.44, 0.34], 12, b);
          stage._mat = MAT.CONCRETE;
          seat.cyl(stage, vadd(damFoot, a.u, 2.4), 4.4, 0.2, [0.30, 0.36, 0.34], 12, b);
          stage._mat = 0;
        }, { required: true });
      }
      {
        // Infield paddock with the pits, past the garage row's exit end.
        const a = anchor(K(RACE(165)), -1, 66);
        const b = [a.r, a.u, a.t], inw = IN(-1);
        modelGroup("kyalami-clubhouse", {
          center: vadd(a.c, a.u, 7), size: [34, 16, 48], basis: b,
        }, (stage) => {
          stage._mat = MAT.BRICK;
          seat.box(stage, a.c, [14, 7.5, 38], BRICK, b);
          // Wing offset in Y so it is not flat-coplanar with the main mass.
          seat.box(stage, vadd(vadd(vadd(a.c, a.r, -inw * 9), a.t, -14), a.u, 0.35),
            [5, 3.2, 10], BRICK_D, b);
          stage._mat = MAT.ROOF;
          seat.prism(stage, vadd(a.c, a.u, 7.5), [15.2, 2.6, 39], [0.50, 0.28, 0.22], b);
          stage._mat = MAT.CONCRETE;
          // Stoep: raised floor, square brick piers, and a shading lean-to.
          // Lift 0.25 m vs the main pad so the floor is not coplanar with it.
          seat.box(stage, vadd(vadd(a.c, a.r, inw * 10.5), a.u, 0.25),
            [7.5, 0.6, 38], [0.78, 0.75, 0.70], b);
          for (let i = 0; i < 8; i++) {
            const p = vadd(vadd(vadd(a.c, a.t, (i - 3.5) * 5.2), a.r, inw * 13.4), a.u, 0.85);
            seat.box(stage, p, [0.7, 3.4, 0.7], BRICK_D, b);
          }
          stage._mat = MAT.METAL;
          addBox(stage, vadd(vadd(a.c, a.u, 4.65), a.r, inw * 10.5), [8.0, 0.3, 38], IRON, b);
          stage._mat = 0;
        }, { required: true });
      }
      // Camera masts — seat the pole so the head stays BFS-grounded.
      for (const [s, side, gap] of [[0.970, -1, 26], [0.922, -1, 40], [0.435, -1, 28], [0.115, 1, 26]]) {
        const a = anchor(K(s), side, gap);
        const b = [a.r, a.u, a.t];
        seat.cyl(out, a.c, 0.20, 17, [0.22, 0.22, 0.25], 6, b);
        addBox(out, vadd(a.c, a.u, 17.4), [1.4, 0.6, 2.8], [0.94, 0.92, 0.82], b);
      }
      // Blue-gum / thorn treeline further out than spectator banks.
      for (const [s0, s1] of [[0.66, 0.88], [0.1, 0.5]]) {
        for (const side of [-1, 1])
          forestEdge(s0, s1, side, 40, { density: 0.22, hMin: 6, hMax: 10, pineFrac: 0, col: GUM, col2: THORN });
      }

      // ── 2026-10 deep pass ─────────────────────────────────────────────────
      // Everything below is APPENDED so the hash phases, spectatorHill slots
      // and tree relocations of the dressing above stay byte-identical.
      // Side +1 is the lap's OUTSIDE on this build (measured: a +1 anchor
      // 60-220 m out never meets tarmac except across the 0.75-0.80 loop);
      // its terrain skirt falls from grade to the -15 m floor by ~120 m.

      // 2a. Outer veld thorn: Acacia karroo / Vachellia clumps on the open
      //     outside slope, a main tree plus a smaller companion 12 m along.
      const VELD_T = [0.30, 0.38, 0.21];
      every(36, (k) => {
        const s = k / n;
        if (openArea(s) || (s >= 0.74 && s <= 0.81)) return;
        const h = hash(k * 53 + 11);
        if (h < 0.38) return;
        const dist = 66 + h * 24;
        acacia(k, 1, dist, 4.5 + h * 3, h < 0.7 ? VELD_T : THORN_D,
          { spread: 6 + h * 3.5, layers: h < 0.6 ? 2 : 1 });
        if (h > 0.62) acacia(k + 3, 1, dist + 7, 3.6 + h * 1.5, THORN, { spread: 4.5, layers: 1 });
      });

      // 2b. Blue-gum woodlots: Highveld farms planted Eucalyptus in tight
      //     rectangular blocks (windbreak, pole and fuel timber), so they read
      //     as dark blue-grey squares on the horizon, taller than everything
      //     but the mine headgear. Outside skirt, 95-125 m out.
      const GUM_B = [0.27, 0.36, 0.33];
      for (const [s, rows, cols] of [[0.700, 3, 5], [0.495, 3, 4], [0.335, 4, 4], [0.210, 3, 5]]) {
        const k0 = K(s);
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const h = hash(k0 * 13 + r * 7 + c * 3);
          tree(k0 + c * 2, 1, 98 + r * 8 + (c % 2) * 2, 24 + h * 8, h < 0.5 ? GUM : GUM_B,
            { crown: "lobed", deadChance: 0 });
        }
      }

      // 2c. Spectator grass banks on the corner outsides (turn index ->
      //     racing frac from def.turns; side = away from the turn direction,
      //     measured with anchor tangents). Names are the SRO turn names
      //     (IGTC 2023 Kyalami 9 Hour briefing notes p. 8) on the built
      //     curvature peaks.
      const BANK = { rows: 3, rise: 0.95, depth: 1.6, density: 0.26, step: 12 };
      // Starts at 0.899, past the apex: run back to 0.886 its treads folded over
      // each other round the tight corner (clip-audit 1.23 m severe there).
      spectatorHill(0.899, 0.912, -1, 24, BANK);                       // T16 Ingwe, inside of the exit
      spectatorHill(0.822, 0.848, 1, 20, { ...BANK, rows: 2 });        // T15 Cheetah
      spectatorHill(0.600, 0.620, -1, 22, BANK);                       // T11
      spectatorHill(0.575, 0.595, -1, 22, { ...BANK, density: 0.22 }); // T10 Leeukop

      // 2d. Modern paddock (2015-16 Porsche SA rebuild): glazed hospitality
      //     units in the paddock BEHIND the engine-built garages and the brick
      //     block (side -1, the block 40-56 m out). Non-required kit; circuitKit
      //     takes the engine side and the shifted frac.
      if (circuitKit) {
        circuitKit.hospitality({ id: "kit:kyalami:hospitality-a", frac: RACE(20), side: -1, gap: 58,
          size: [16, 9, 44], modules: 5 });
        circuitKit.hospitality({ id: "kit:kyalami:hospitality-b", frac: RACE(-40), side: -1, gap: 58,
          size: [16, 9, 40], modules: 4 });
      }
      // Pit straight + main grandstand: furniture.lamp is "none"; registered floods
      // carry the night-race wash (bahrain / catalunya pattern).
      if (typeof floodMast === "function") {
        for (const [s, side, gap] of [
          [RACE(-120), -1, 36], [RACE(140), -1, 40], [RACE(-35), 1, 30], [RACE(75), 1, 34],
          [0.610, -1, 32], [0.590, -1, 36], [0.750, 1, 34],
        ]) floodMast(K(s), side, gap, { h: 38, cool: true, pool: false, arms: 2 });
      }
      // Kyalami International Convention Centre: a long, low exhibition hall
      // on the estate outside the main straight, on the flat floor beyond the skirt.
      building(K(0.955), 1, 150, 64, 15, 120,
        { kind: "hall", wall: [0.82, 0.80, 0.76], window: [0.30, 0.36, 0.42], floor: 5 });

      // 2e. Midrand suburbia: Kyalami's walled residential estates — single-
      //     storey plastered houses under hipped clay-tile or charcoal concrete
      //     roofs, on the flat floor beyond the outside skirt (gap >= 150 m).
      //     Seated on groundUnder(), not anchor(): out here anchor() reads a
      //     node-side height up to 0.8 m under the floor (house() buried /
      //     unsupported 18 prims, ground-audit 2026-10-04), and a lot is only
      //     used where every corner is OFF the terrain ribbon (flat floor).
      const WALLS = [[0.88, 0.84, 0.74], [0.82, 0.76, 0.64], [0.90, 0.88, 0.82], [0.74, 0.68, 0.58]];
      const ROOFS = [[0.56, 0.30, 0.22], [0.30, 0.30, 0.32], [0.62, 0.36, 0.26]];
      const estateHouse = (k, gap, w, d, wall, roof) => {
        const a = anchor(k, 1, gap + w / 2), b = [a.r, a.u, a.t];
        for (const [sx, sz] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6], [0, 0]]) {
          const x = a.c[0] + a.r[0] * sx * w + a.t[0] * sz * d, z = a.c[2] + a.r[2] * sx * w + a.t[2] * sz * d;
          // Raw on purpose / a probe, not a foot (#7874): a lot stands only off
          // the ribbon; groundAt would count 270 misses against cap 0.
          if (terrainYAt(x, z) != null) return;
        }
        if (onTrack(a.c[0], a.c[2], w + 6)) return;
        const g = groundUnder(a.c[0], a.c[2]);
        if (!Number.isFinite(g)) return;
        const foot = [a.c[0], g - 0.12, a.c[2]];
        out._mat = MAT.CONCRETE;
        seat.box(out, foot, [w, 3.32, d], wall, b);
        out._mat = MAT.ROOF;
        addPyramid(out, vadd(foot, a.u, 3.32), [w * 1.12, 2.0, d * 1.12], roof, b);
        out._mat = 0;
      };
      for (const [s0, s1] of [[0.65, 0.71], [0.14, 0.31]]) {
        every(30, (k) => {
          const s = k / n;
          if (s < s0 || s > s1) return;
          for (const [row, gap] of [[0, 152], [1, 180]]) {
            const h = hash(k * 17 + row * 41 + 5);
            if (h < 0.3) continue;
            estateHouse(k, gap + h * 6, 11 + h * 5, 9 + h * 3,
              WALLS[Math.floor(h * 97) % WALLS.length], ROOFS[Math.floor(h * 53) % ROOFS.length]);
          }
        });
      }
      // Midrand office park on the N1 side: low glazed blocks, not towers.
      for (let i = 0; i < 5; i++) {
        building(K(0.265 - i * 0.012), 1, 250 + (i % 2) * 26, 30, 12 + (i % 3) * 4, 26,
          { kind: i % 2 ? "clad" : "slab", wall: [0.74, 0.74, 0.72], window: [0.34, 0.42, 0.48], floor: 4 });
      }

      // 2f. Koppies: low rounded granite / quartzite outcrop hills with
      //     scrubby bush, dotted across the far Highveld horizon on the
      //     bearings the mine dumps and office skyline leave open.
      for (const [ang, w, h, seed] of [
        [2.35, 220, 34, 3], [3.05, 180, 26, 7], [3.85, 250, 40, 11], [4.70, 200, 30, 17], [5.45, 230, 36, 23],
      ]) {
        const rr = rad + 380 + hash(seed) * 60;
        mountain(cx + Math.cos(ang) * rr, cz + Math.sin(ang) * rr, pyMin, w, h,
          { rough: 0.55, seed, seg: 9, snowline: 2, rock: [0.50, 0.44, 0.36], forest: [0.34, 0.36, 0.21] });
      }

      // 2g. Winter firebreaks: burnt black strips mown and burned along the
      //     property boundary every May-August — the Highveld's dry-season mark.
      for (const [id, s, d, l] of [
        ["kyalami-firebreak-south", 0.68, 84, 150], ["kyalami-firebreak-west", 0.24, 82, 170],
        ["kyalami-firebreak-north", 0.13, 70, 90],
      ]) groundPatch(K(s), -1, d, [9, 0.12, l], [0.15, 0.13, 0.11], { id, samples: 8 });
    };
