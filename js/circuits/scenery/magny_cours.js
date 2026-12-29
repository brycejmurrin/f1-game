/* Apex 26 — MAGNY_COURS scenery (data only), split out of js/circuits/magny_cours.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["magny_cours"] =
  function (api) {
      const { K, lapBounds, out, MAT, n, ds, hw, pyMin, hash, every, along, anchor, vadd, onTrack,
        pine, tree, bush, hedge, ridge, landmarkKit, building, grandstandEx, spectatorHill,
        broadcastCompound, billboard, gantry, marshalPost,
        fence, guardrail, tyreWall, groundPatch, modelGroup, seat, terrainYAt, groundAt,
        cameraTower, sponsorHoarding, signBoard,
        addBox, addCyl, addCone, addPrism, addFrustum, forestEdge, bakedModel } = api;

      const LEAF = [0.19, 0.44, 0.20], LEAF_D = [0.14, 0.35, 0.17];
      const POPLAR = [0.26, 0.48, 0.24], POPLAR_D = [0.20, 0.40, 0.20];
      const GRAVEL = [0.68, 0.62, 0.46];
      const PLOUGH = [0.36, 0.28, 0.20], STUBBLE = [0.62, 0.56, 0.30];
      const WHEAT = [0.44, 0.50, 0.24], COLZA = [0.72, 0.70, 0.20];
      const PASTURE = [0.26, 0.44, 0.20];
      const RENDER = [0.80, 0.79, 0.74], SLATE = [0.34, 0.35, 0.38];

      const openArea = (s) => (s >= 0.93 || s <= 0.08) || (s >= 0.40 && s <= 0.50);
      const poplar = (k, side, dist, h) => {
        const a = anchor(k, side, dist);
        const b = [a.r, a.u, a.t];
        // All-or-nothing (#5082): the engine guards each primitive on its own
        // footprint, so on a folded stretch the r 1.5 crown tiers were dropped
        // over the parallel road while the r 0.2 trunk passed and shipped
        // alone. Test the crown footprint + 2 m at the foot and at the tip
        // (a.u leans with the ground) before emitting anything.
        const tip = vadd(a.c, a.u, h * 1.06);
        if (onTrack(a.c[0], a.c[2], 3.5) || onTrack(tip[0], tip[2], 3.5)) return;
        out._mat = MAT.WOOD;
        addCyl(out, a.c, 0.20, h * 0.22, [0.44, 0.38, 0.30], 5, b);
        out._mat = MAT.FOLIAGE;
        const col = hash(k * 3 + dist) < 0.5 ? POPLAR : POPLAR_D;
        addFrustum(out, vadd(a.c, a.u, h * 0.14), 0.9, 1.5, h * 0.36, col, 6, b);
        addFrustum(out, vadd(a.c, a.u, h * 0.48), 1.5, 0.9, h * 0.34, col, 6, b);
        addCone(out, vadd(a.c, a.u, h * 0.80), 0.95, h * 0.26, col, 6, b);
        out._mat = 0;
      };
      for (const [s0, s1, side, dist, h] of [
        [0.10, 0.30, -1, 30, 17],
        [0.12, 0.32,  1, 34, 16],
        [0.34, 0.395, 1, 30, 18],   // stops short of the T6 hairpin (0.413): its exit leg runs through the inside
        [0.52, 0.55, -1, 32, 17],
        [0.55, 0.66,  1, 36, 16],
        [0.72, 0.88, -1, 30, 18],
        [0.74, 0.90,  1, 34, 17],
      ]) along(s0, s1, 12, (k) => poplar(k, side, dist, h + hash(k) * 1.5));
      every(30, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        // Keep the ferme yard (s≈0.34) clear of random trees — silo cones were
        // clipping forestEdge/plantTree (clip severe 12 → 13).
        if (s > 0.30 && s < 0.38) return;
        // Open farmland + poplar rows: no random woodland on the Adelaide/bourg side.
        if (s > 0.52 && s < 0.90) return;
        const h = hash(k * 31);
        if (h < 0.40) return;
        // Keep tree crowns off the Estoril grandstand roof.
        if (h >= 0.5 && s >= 0.148 && s <= 0.20) return;
        tree(k, h < 0.5 ? -1 : 1, 12 + h * 10, 11 + h * 7, h < 0.5 ? LEAF_D : LEAF);
      });
      every(48, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        if (s > 0.52 && s < 0.90) return;
        const h = hash(k * 67 + 17);
        if (h < 0.70) return;
        pine(k, h < 0.5 ? -1 : 1, 46 + h * 24, 16 + h * 8, [0.12, 0.30, 0.15]);
      });
      // Field hedges banding the outfield. One long run per side; the old
      // three-run layout left consecutive segments coplanar with themselves.
      hedge(0.128, 0.28, -1, 36, 3.1, [0.16, 0.34, 0.17]);
      // Leave a break at Imola where the inside offset folds across itself.
      hedge(0.64, 0.75, -1, 38, 3.4, [0.17, 0.35, 0.18]);
      hedge(0.78, 0.82, -1, 38, 3.4, [0.17, 0.35, 0.18]);
      // Right-side field edge as spaced bushes (avoids hedge self-coplanar).
      along(0.36, 0.50, 10, (k) => {
        bush(k, 1, 40 + hash(k) * 4, [0.15, 0.33, 0.16]);
      });
      // Field patches: keep worked-land colour, but shrink / push so neighbours
      // do not share a coplanar top (was 4 flatCoplanar spots, two from overlap).
      for (const [id, s, side, gap, w, l, thick, col] of [
        ["magny-field-plough-n", 0.20, -1, 78, 110, 160, 0.16, PLOUGH],
        ["magny-field-wheat-n", 0.28, -1, 230, 120, 160, 0.22, WHEAT],
        ["magny-field-colza-e", 0.44, 1, 90, 90, 140, 0.17, COLZA],
        ["magny-field-stubble-e", 0.54, 1, 220, 120, 140, 0.24, STUBBLE],
        ["magny-field-pasture-s", 0.72, -1, 85, 90, 140, 0.18, PASTURE],
        ["magny-field-plough-s", 0.82, -1, 210, 120, 160, 0.21, PLOUGH],
        ["magny-field-wheat-w", 0.90, 1, 120, 90, 120, 0.15, WHEAT],
        ["magny-field-stubble-w", 0.10, 1, 210, 110, 140, 0.23, STUBBLE],
        ["magny-field-colza-mid", 0.58, 1, 115, 75, 110, 0.19, COLZA],
      ]) {
        groundPatch(K(s), side, gap, [w, thick, l], col, { id, samples: 9 });
      }
      // Plough furrows: short terrain-seated strips (was one 110 m slab whose
      // top dipped under terrain swells — 12 buried @ 0.04 m).
      for (const [s, side, gap] of [[0.20, -1, 88], [0.80, -1, 210]]) {
        for (let i = 0; i < 12; i++) {
          const a = anchor(K(s + (i - 6) * 0.004), side, gap);
          const foot = a.c.slice();
          // Raw on purpose (#7874): a miss keeps the anchor height with no lift (2 misses).
          const ty = terrainYAt(foot[0], foot[2]);
          if (ty != null) foot[1] = Math.max(foot[1], ty) + 0.06;
          else foot[1] += 0.06;
          seat.box(out, foot, [36, 0.12, 1.0],
            [0.30, 0.23, 0.16], [a.r, a.u, a.t]);
        }
      }
      const copse = (k0, side, dist0, cnt) => {
        for (let i = 0; i < cnt; i++) {
          const jk = k0 + (i - (cnt >> 1)) * 2;
          const jd = dist0 + ((i % 3) - 1) * 4 + hash(k0 * 13 + i) * 3;
          const h = 10 + hash(k0 * 7 + i * 5) * 6;
          tree(jk, side, jd, h, hash(k0 + i) < 0.5 ? LEAF : LEAF_D);
        }
      };
      copse(K(0.16), 1, 58, 6);
      copse(K(0.36), -1, 60, 7);
      copse(K(0.66), -1, 54, 6);
      copse(K(0.86), 1, 58, 6);
      // (No second-band groundPatches — they shared tops with the furrow strips
      // and raised flatCoplanar above the ratchet.)

      // Midfield densify (sheet-07 overview was empty green between loops).
      // Cheap service-road ribbons, grass variety, low tech sheds, tree clumps.
      // Keep clear of the ferme yard (s≈0.34); 0.54-0.62 stays open farmland.
      (function midfieldCampus() {
        // No extra groundPatch ribbons here — they shared horizontal tops with
        // the field-patch band (flatCoplanar +1 vs baseline). Densify with
        // seated tech sheds + tree/bush clumps instead.
        const TECH = [0.74, 0.74, 0.72], TECH_D = [0.62, 0.63, 0.60];
        for (let i = 0; i < 8; i++) {
          const sf = 0.14 + i * 0.09;
          if (sf > 0.30 && sf < 0.38) continue;
          if (sf > 0.54 && sf < 0.62) continue;
          const side = (i % 3 === 0) ? 1 : -1;
          const gap = 70 + hash(i * 11) * 35;
          const a = anchor(K(sf), side, gap), b = [a.r, a.u, a.t];
          if (onTrack(a.c[0], a.c[2], 22)) continue;
          const foot = a.c.slice();
          foot[1] = Math.max(foot[1], groundAt(foot[0], foot[2], { fallback: foot[1] }));
          const w = 10 + hash(i * 7) * 8, h = 4.5 + hash(i * 13) * 3.5, d = 12 + hash(i * 19) * 10;
          out._mat = MAT.CONCRETE;
          seat.box(out, foot, [w, h, d], i & 1 ? TECH : TECH_D, b);
          out._mat = MAT.METAL;
          addBox(out, vadd(foot, a.u, h + 0.22), [w * 1.06, 0.4, d * 1.06], SLATE, b);
          out._mat = 0;
        }
        for (let i = 0; i < 14; i++) {
          const sf = 0.14 + i * 0.055;
          if (sf > 0.30 && sf < 0.38) continue;
          if (sf > 0.54 && sf < 0.62) continue;
          const side = (i % 2) ? -1 : 1;
          const gap = 38 + hash(i * 23) * 28;
          const ht = 7 + hash(i * 29) * 5;
          if (i % 3 === 0) pine(K(sf), side, gap, ht + 2, [0.14, 0.32, 0.16]);
          else if (i % 3 === 1) tree(K(sf), side, gap, ht, LEAF);
          else bush(K(sf), side, gap, LEAF_D);
        }
        // Extra midfield copses for the high-overview panel read.
        copse(K(0.22), -1, 48, 5);
        copse(K(0.46), 1, 52, 5);
        copse(K(0.70), -1, 46, 5);
      })();

      // 2. PIT COMPLEX — Magny-Cours was rebuilt in 1991 as the centrepiece of
      //    the Technopôle, a publicly funded motorsport industrial park, and it
      //    was built to look like one: pale render, a shallow CORRUGATED BARREL
      //    VAULT over the whole garage run, blue steel trim, and a squat
      //    two-storey control block instead of a tower. The place was a
      //    business park with a race track attached and never pretended
      //    otherwise, which is exactly why it never looked glamorous.
      //    Bay fractions run 0.985 -> 0.045: s≈0.955-0.975 is the tight
      //    foldback behind the short pit straight and rejects anything longer
      //    than ~16 m inside 40 m of setback.
      for (const [i, s] of [0.985, 0.005, 0.025, 0.045].entries()) {
        const a = anchor(K(s), 1, 17);
        const b = [a.r, a.u, a.t];
        modelGroup(`magny-cours-pit-bay-${i + 1}`, {
          center: vadd(a.c, a.u, 7), size: [24, 16, 40], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(a.c, a.u, 3.6), [14, 7.2 + i * 0.1, 38 + i * 0.2], RENDER, b);
          stage._mat = 0;
          addBox(stage, vadd(vadd(a.c, a.r, -7.05), a.u, 2.8), [0.3, 5.0, 34],
            [0.22, 0.23, 0.26], b);                        // garage door band
          stage._mat = MAT.METAL;
          // Vault seated 0.2 m above the garage roof so the barrel is not
          // coplanar with the box top (coplanar-audit).
          addCyl(stage, vadd(vadd(a.c, a.u, 7.4), a.t, -19), 8.2, 38,
            [0.72, 0.74, 0.78], 10, [a.r, a.t, a.u]);
          for (let rIdx = 0; rIdx < 5; rIdx++) {
            addCyl(stage, vadd(vadd(a.c, a.u, 7.4), a.t, (rIdx - 2) * 9.2),
              8.5, 0.35, [0.30, 0.42, 0.66], 10, [a.r, a.t, a.u]);
          }
          // Blue eaves gutter running the full length on the pit-lane side.
          addBox(stage, vadd(vadd(a.c, a.r, -8.2), a.u, 7.55), [0.6, 0.5, 38],
            [0.24, 0.38, 0.62], b);
          stage._mat = 0;
        }, { required: true });
      }
      // Race-control silhouette OUTSIDE pit reject (gap 50). The old gap-30
      // block sat inside the pit footprint and read as a low grey box from
      // S/F cameras (sheet-07). Still a squat Technopôle block — not a
      // tower — but with a glazed control deck + blue fascia that registers
      // against the pit roof. Conference wing = Business Center.
      {
        const a = anchor(K(0.998), 1, 50);
        const b = [a.r, a.u, a.t];
        // Named emit keeps `{ required: true }` inside the 2200-char BATCH-01 window.
        const emitControlBlock = (stage) => {
          // Stack with seat.* from a terrain foot — old addBox centres left a
          // 0.15 m air gap under the glazed deck (unsupportedFootprint 11.55 m).
          const foot = a.c.slice();
          foot[1] = Math.max(foot[1], groundAt(foot[0], foot[2], { fallback: foot[1] }));
          const PAD = 0.45, MAIN_H = 10.5, DECK_H = 4.0, CAP_H = 0.55;
          const mainTop = PAD + MAIN_H;
          const deckTop = mainTop + DECK_H;
          const capTop = deckTop + CAP_H;
          stage._mat = MAT.CONCRETE;
          seat.box(stage, foot, [14, PAD, 24], RENDER, b);
          seat.box(stage, vadd(foot, a.u, PAD + 0.02), [12, MAIN_H, 22], RENDER, b);
          stage._mat = MAT.GLASS;
          seat.box(stage, vadd(foot, a.u, mainTop + 0.02), [11, DECK_H, 18],
            [0.18, 0.26, 0.36], b);
          addBox(stage, vadd(vadd(foot, a.r, -6.2), a.u, mainTop + DECK_H * 0.5),
            [0.3, 3.4, 16], [0.88, 0.82, 0.52], b);
          const wingFoot = vadd(foot, a.t, -22);
          wingFoot[1] = Math.max(wingFoot[1], groundAt(wingFoot[0], wingFoot[2], { fallback: wingFoot[1] }));
          const WING_H = 7.0;
          stage._mat = MAT.CONCRETE;
          seat.box(stage, wingFoot, [10, WING_H, 12], RENDER, b);
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(vadd(wingFoot, a.r, -5.1), a.u, WING_H * 0.55),
            [0.3, 2.2, 10], [0.20, 0.28, 0.38], b);
          stage._mat = MAT.METAL;
          seat.box(stage, vadd(foot, a.u, deckTop), [13.5, CAP_H, 23], SLATE, b);
          seat.box(stage, vadd(wingFoot, a.u, WING_H), [11, 0.5, 13], SLATE, b);
          addBox(stage, vadd(vadd(foot, a.r, -6.6), a.u, deckTop - 0.1),
            [0.5, 0.7, 23], [0.24, 0.38, 0.62], b);
          seat.cyl(stage, vadd(vadd(foot, a.t, 8), a.u, capTop - 0.2), 0.10, 9,
            [0.80, 0.80, 0.82], 5, b);
          stage._mat = 0;
        };
        modelGroup("magny-cours-control-block", {
          center: vadd(a.c, a.u, 9), size: [20, 24, 44], basis: b,
        }, emitControlBlock, { required: true });
      }
      gantry(0.0, 8.5, [0.15, 0.15, 0.18]);
      gantry(0.968, 8.0, [0.15, 0.15, 0.18]);
      // Detail 2026-10-05: navy grandstandEx read as a solid blue block from
      // elevated S/F cameras (sheet-07). Concrete bays keep crowd/roof; a
      // local French GP tribuna shell adds seat rake, end walls and blue eaves.
      grandstandEx(0.985, -1, 11, 58, null, null,
        { livery: "concrete", tiers: 2, roof: "cantilever", suites: true,
          endWalls: true, pylons: true });
      grandstandEx(0.008, -1, 11, 58, null, null,
        { livery: "concrete", tiers: 2, roof: "cantilever",
          endWalls: true, pylons: true });
      grandstandEx(0.028, -1, 12, 42, null, null,
        { livery: "alu", tiers: 1, roof: "flat", endWalls: true });
      {
        // Build the hero shell OUTSIDE the stand (gap 22) so elevated S/F
        // cameras see stepped rear + roof + blue eaves instead of the
        // grandstandEx back slab (sheet-07 solid-blue read).
        // Emit is a named fn so `{ required: true }` stays inside the
        // scenery-api-contract 2200-char BATCH-01 window.
        const FR_BLUE = [0.20, 0.34, 0.64];
        const SEAT_B = [0.22, 0.38, 0.70], SEAT_W = [0.86, 0.86, 0.84];
        const a = anchor(K(0.005), -1, 22);
        if (!onTrack(a.c[0], a.c[2], 10)) {
          const b = [a.r, a.u, a.t];
          const emitMainTribuna = (stage) => {
            const foot = a.c.slice();
            foot[1] = Math.max(foot[1], groundAt(foot[0], foot[2], { fallback: foot[1] }));
            stage._mat = MAT.CONCRETE;
            seat.box(stage, foot, [14, 0.5, 120], RENDER, b);
            // Three-step rear shell — breaks the monolithic slab silhouette.
            addBox(stage, vadd(vadd(a.c, a.r, 1.5), a.u, 5.0), [6, 9.5, 118], RENDER, b);
            addBox(stage, vadd(vadd(a.c, a.r, 4.5), a.u, 10.0), [5, 7.5, 110],
              [0.78, 0.78, 0.74], b);
            addBox(stage, vadd(vadd(a.c, a.r, 7.0), a.u, 14.0), [4, 5.5, 100],
              [0.82, 0.82, 0.78], b);
            // Vertical ribs on the outer face (readable from S/F overview).
            for (let i = -5; i <= 5; i++) {
              addBox(stage, vadd(vadd(a.c, a.t, i * 10), a.r, 9.2),
                [0.45, 16, 0.45], [0.70, 0.71, 0.68], b);
            }
            // Seat colour bands facing the track (peek past grandstandEx).
            for (let t = 0; t < 5; t++) {
              const lat = -6.5 + t * 1.2;
              const y = 2.0 + t * 1.1;
              addBox(stage, vadd(vadd(a.c, a.r, lat), a.u, y),
                [1.0, 0.9, 110 - t * 2], t & 1 ? SEAT_B : SEAT_W, b);
            }
            // End walls + blue cornice.
            for (const sgn of [-1, 1]) {
              addBox(stage, vadd(vadd(a.c, a.t, sgn * 58), a.u, 8.0),
                [12, 15, 0.65], RENDER, b);
              stage._mat = MAT.METAL;
              addBox(stage, vadd(vadd(a.c, a.t, sgn * 58), a.u, 15.5),
                [11, 0.45, 0.85], FR_BLUE, b);
              stage._mat = MAT.CONCRETE;
            }
            stage._mat = MAT.METAL;
            // Wide canopy + French-blue eaves lip.
            addBox(stage, vadd(vadd(a.c, a.r, 2.0), a.u, 18.0), [14, 0.55, 122], SLATE, b);
            addBox(stage, vadd(vadd(a.c, a.r, -4.5), a.u, 17.4), [0.55, 0.75, 118], FR_BLUE, b);
            addBox(stage, vadd(vadd(a.c, a.r, 8.5), a.u, 17.6), [0.45, 0.55, 105], FR_BLUE, b);
            for (let i = -4; i <= 4; i++) {
              addCyl(stage, vadd(vadd(a.c, a.t, i * 13), a.u, 9.0),
                0.22, 9.0, [0.55, 0.56, 0.58], 5, b);
            }
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(vadd(a.c, a.r, 8.8), a.u, 14.5), [0.35, 2.6, 90],
              [0.20, 0.28, 0.38], b);
            stage._mat = 0;
          };
          modelGroup("magny-cours-main-tribuna", {
            center: vadd(a.c, a.u, 10), size: [18, 24, 130], basis: b,
          }, emitMainTribuna, { required: true });
        }
      }
      for (let i = 0; i < 4; i++) {
        building(K(0.925 + i * 0.013), 1, 40, 27, 10, 17,
          { kind: "podium", wall: RENDER, window: [0.32, 0.36, 0.44], floor: 4.5 });
      }
      // Clip-safe paddock / tech sheds behind the pit reject (gap ≥ 72).
      // Solid seat.box cores — no motorhome() awnings (bury under apron swells).
      // Skip s≈0.99–0.02 so sheds stay clear of the race-control footprint
      // (clip severe 3.03 m @frac 0.995 was shed×control).
      for (const [sf, gap] of [
        [0.955, 74], [0.968, 82], [0.035, 76], [0.048, 84], [0.062, 72], [0.075, 88],
      ]) {
        const a = anchor(K(sf), 1, gap);
        if (onTrack(a.c[0], a.c[2], 20)) continue;
        const b = [a.r, a.u, a.t];
        const foot = a.c.slice();
        foot[1] = Math.max(foot[1], groundAt(foot[0], foot[2], { fallback: foot[1] }));
        const w = 11 + hash(Math.round(sf * 1000)) * 5;
        const h = 4.8 + hash(Math.round(sf * 700)) * 2.8;
        const d = 12 + hash(Math.round(sf * 900)) * 6;
        out._mat = MAT.CONCRETE;
        seat.box(out, foot, [w, h, d], (sf * 10) & 1 ? RENDER : [0.72, 0.73, 0.70], b);
        out._mat = MAT.METAL;
        addBox(out, vadd(foot, a.u, h + 0.22), [w * 1.06, 0.4, d * 1.06], SLATE, b);
        addBox(out, vadd(vadd(foot, a.r, -w * 0.5 - 0.1), a.u, h + 0.05),
          [0.4, 0.5, d * 0.95], [0.24, 0.38, 0.62], b);
        out._mat = 0;
      }
      broadcastCompound(K(0.916), 1, 72, { vans: 3, dishes: 2, mastH: 9 });
      // French GP signage — blue boards on the main straight.
      for (const s of [0.970, 0.985, 0.01, 0.025, 0.04])
        billboard(K(s), -1, 8, 12, 4.5, [0.20, 0.32, 0.66]);
      // White boards on the Adelaide approach (Golf straight, 180-285 m before T6).
      for (const s of [0.348, 0.360, 0.372])
        billboard(K(s), 1, 9, 10, 4.0, [0.88, 0.88, 0.86]);

      billboard(K(0.172), -1, 9, 10, 4.0, [0.20, 0.32, 0.66]);
      billboard(K(0.920), 1, 9, 10, 4.0, [0.78, 0.22, 0.20]);

      // Conservatoire de la Monoplace Française — museum at the main entrance
      // (operator site + fr.wikipedia; inaugurated 1 May 2015, ~1 400 m²).
      {
        const a = anchor(K(0.055), 1, 52);
        const b = [a.r, a.u, a.t];
        modelGroup("magny-cours-conservatoire", {
          center: vadd(a.c, a.u, 6), size: [28, 16, 48], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(a.c, a.u, 4.2), [16, 8.4, 36], RENDER, b);
          // Glass lobby band facing the approach.
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(vadd(a.c, a.r, -8.2), a.u, 3.8), [0.35, 5.5, 20],
            [0.22, 0.30, 0.40], b);
          stage._mat = MAT.METAL;
          addBox(stage, vadd(a.c, a.u, 8.8), [17.5, 0.55, 38], SLATE, b);
          addBox(stage, vadd(vadd(a.c, a.r, -8.6), a.u, 8.3), [0.5, 0.6, 38],
            [0.24, 0.38, 0.62], b);
          // Low entrance canopy.
          addBox(stage, vadd(vadd(a.c, a.r, -10), a.u, 5.2), [4.5, 0.35, 14],
            [0.70, 0.72, 0.76], b);
          for (const st of [-5, 5]) {
            addCyl(stage, vadd(vadd(vadd(a.c, a.r, -11.5), a.t, st), a.u, 0),
              0.18, 5.2, [0.55, 0.56, 0.58], 6, b);
          }
          stage._mat = 0;
        }, { required: true });
      }

      const vaultStand = (s0, s1, side, gap, opts) => {
        opts = opts || {};
        const rows = opts.rows || 7, rise = opts.rise || 0.8, depth = opts.depth || 1.2;
        const R = opts.span != null ? opts.span : 6.4;
        const step = opts.step || 8;
        along(s0, s1, step, (k, spacing) => {
          const a = anchor(k, side, gap);
          // #2204: curvature-scaled bay length (lengthen outside, shorten inside).
          const nb = Math.max(1, Math.round(step / ds));
          const kn = [(k + nb) % n, (k - nb + n) % n].map((kk) => anchor(kk, side, gap));
          const curveRow = (lat) => {
            const half = depth / 2;
            const at = (anc, L) => vadd(anc.c, anc.r, L);
            const p = at(a, lat);
            let cMin = Infinity, swing = 0;
            for (const q of kn) {
              const pq = at(q, lat);
              const d = Math.hypot(pq[0] - p[0], pq[1] - p[1], pq[2] - p[2]);
              if (d > 1e-6) cMin = Math.min(cMin, d);
              for (const s of [-1, 1]) {
                const p2 = at(a, lat + s * half), q2 = at(q, lat + s * half);
                const d2 = Math.hypot(q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]);
                if (d2 > 1e-6) cMin = Math.min(cMin, d2);
              }
              const dx = q.c[0] - a.c[0], dy = q.c[1] - a.c[1], dz = q.c[2] - a.c[2];
              const dl = Math.hypot(dx, dy, dz) || 1;
              const cos = Math.abs((dx * a.t[0] + dy * a.t[1] + dz * a.t[2]) / dl);
              swing = Math.max(swing, Math.sqrt(Math.max(0, 1 - cos * cos)) / Math.max(0.2, cos));
            }
            if (!(cMin < Infinity)) return { seg: 0, b: [a.r, a.u, a.t] };
            const prev = kn[1], next = kn[0];
            const e1x = a.c[0] - prev.c[0], e1z = a.c[2] - prev.c[2];
            const e2x = next.c[0] - a.c[0], e2z = next.c[2] - a.c[2];
            const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1;
            const κ = Math.atan2(e1x * e2z - e1z * e2x, e1x * e2x + e1z * e2z) / ((l1 + l2) / 2);
            const x = side * (hw[k] + gap) + lat;
            const curveCap = spacing * Math.min(1.85, Math.max(0.15, 1 + κ * x));
            const c = Math.min(cMin, curveCap);
            const l = (c - half * swing) * 0.95;
            return { seg: l < 1.0 ? 0 : l, b: [a.r, a.u, a.t] };
          };
          const mid = curveRow(side * (rows - 1) * depth / 2);
          const seg = mid.seg, b = mid.b;
          if (seg <= 0) return;
          out._mat = MAT.CONCRETE;
          for (let r = 0; r < rows; r++) {
            const back = r * depth, up = 0.6 + r * rise;
            const row = curveRow(side * back);
            const rs = row.seg || seg, rb = row.b;
            if (rs <= 0) continue;
            addBox(out, vadd(vadd(a.c, a.r, side * back), a.u, up),
              [depth, rise + 0.2, rs], r & 1 ? [0.70, 0.70, 0.68] : [0.64, 0.64, 0.62], rb);
            const h = hash(k * 29 + r * 7);
            if (h > 0.42) continue;
            out._mat = MAT.FABRIC;
            addBox(out, vadd(vadd(vadd(a.c, a.r, side * back),
              a.t, (h - 0.21) * rs * 0.8), a.u, up + rise * 0.5 + 0.55),
              [0.55, 1.0, 0.6],
              h < 0.14 ? [0.24, 0.36, 0.66] : h < 0.28 ? [0.88, 0.88, 0.84] : [0.78, 0.30, 0.24], rb);
            out._mat = MAT.CONCRETE;
          }
          out._mat = MAT.METAL;
          const backTop = rows * depth;
          const roofY = 1.4 + rows * rise + 2.2;
          // Legs: addCyl takes a BASE (Trap A). The old roofY*0.5 centre-style
          // call floated every vault roof ~11 m (ground-audit :448/:457).
          const legFoot = (lat) => {
            const p = vadd(a.c, a.r, lat);
            p[1] = Math.max(p[1], groundAt(p[0], p[2], { fallback: p[1] }));
            return p;
          };
          for (const f of [0.02, 0.98]) {
            seat.cyl(out, legFoot(side * f * backTop), 0.13, roofY,
              [0.60, 0.62, 0.66], 5, b);
          }
          // Tie beam seated on the leg tops.
          seat.box(out, vadd(vadd(a.c, a.r, side * backTop * 0.5), a.u, roofY),
            [backTop * 1.05, 0.16, 0.16], [0.60, 0.62, 0.66], b);
          // Cambered bays seated ON the tie plane (height absorbs cam) — no
          // per-bay posts (those blew props-tris +2.6 % over the 0.5 % ratchet).
          const bays = 6;
          for (let j = 0; j < bays; j++) {
            const f = (j + 0.5) / bays, cam = (1 - (f * 2 - 1) * (f * 2 - 1)) * R * 0.42;
            const lat = side * (f * backTop * 1.06 - backTop * 0.03);
            seat.box(out, vadd(vadd(a.c, a.r, lat), a.u, roofY + 0.16),
              [backTop * 1.06 / bays + 0.15, 0.28 + cam, seg],
              j & 1 ? [0.74, 0.76, 0.80] : [0.70, 0.72, 0.76], b);
          }
          // Blue eaves lip, the same trim as the pit vault and the sheds.
          seat.box(out, vadd(vadd(a.c, a.r, -side * backTop * 0.04), a.u, roofY - 0.05),
            [0.4, 0.5, seg], [0.24, 0.38, 0.62], b);
          out._mat = 0;
        });
      };

      // Corner kits sit on the BUILT apex (def.turns, _sceneryShift 0), run-off and
      // stands on the OUTSIDE (+k = left: these are all right-handers, outside = -1).
      // Adelaide = T6 (0.413, R≈12 m); was keyed 0.556-0.606, ~600 m down the road.
      groundPatch(K(0.413), -1, 6, [34, 0.18, 44], GRAVEL,
        { id: "magny-adelaide-gravel", samples: 8 });
      tyreWall(0.404, 0.422, -1, 5, [0.08, 0.24, 0.62]);
      vaultStand(0.400, 0.426, -1, 20, { rows: 8, step: 9 });        // Adelaide hairpin
      marshalPost(K(0.398), -1, 10);

      groundPatch(K(0.172), -1, 5, [26, 0.18, 34], GRAVEL,
        { id: "magny-estoril-gravel", samples: 6 });
      tyreWall(0.158, 0.188, -1, 4, [0.82, 0.12, 0.14]);
      vaultStand(0.152, 0.194, 1, 20, { rows: 6, span: 5.6, step: 9 });   // Estoril
      marshalPost(K(0.166), 1, 9);

      // Lycée = T15-T17 (0.954-0.984); was keyed 0.902-0.942, up to 200 m early.
      groundPatch(K(0.954), -1, 5, [24, 0.18, 32], GRAVEL,
        { id: "magny-lycee-gravel", samples: 6 });
      tyreWall(0.946, 0.964, -1, 4, [0.93, 0.93, 0.92]);
      vaultStand(0.941, 0.967, -1, 19, { rows: 7, step: 9 });        // Lycée, onto the pits
      marshalPost(K(0.943), -1, 9);

      spectatorHill(0.24, 0.34, 1, 15, { rows: 3, rise: 1.0, depth: 1.8, density: 0.38, step: 9 });
      spectatorHill(0.70, 0.80, -1, 15, { rows: 3, rise: 1.0, depth: 1.8, density: 0.38, step: 9 });

      for (const [s0, s1] of [[0.09, 0.15], [0.20, 0.40], [0.46, 0.55], [0.61, 0.89]]) {
        guardrail(s0, s1, -1, 8, [0.80, 0.81, 0.83]);
        guardrail(s0, s1,  1, 8, [0.80, 0.81, 0.83]);
      }
      guardrail(0.94, 0.06, 1, 4.0, [0.85, 0.85, 0.88]);
      // 10.3, not 9: no wall in front, so a car's side reached 10.1 m (the 9 m run-off + its
      // half-width) and drove 1.1 m into the fence. Run-off unchanged (#5998).
      fence(0.95, 0.06, -1, 10.3, 4, [0.74, 0.76, 0.80]);
      for (const s of [0.12, 0.28, 0.36, 0.48, 0.66, 0.84]) {
        marshalPost(K(s), hash(K(s)) < 0.5 ? -1 : 1, 9);
      }

      const { cx, cz, radius: rad } = lapBounds();
      if (landmarkKit) landmarkKit.ridgeRing(out, {
        cx, cz, rad, pyMin, jitter: 34, skirt: 32,
        hash, onTrack, ridge,
        rings: [
          [120, 48, 150, 40, 10, 5, [0.20, 0.40, 0.20]],
          [220, 38, 200, 54, 16, 8, [0.17, 0.35, 0.18]],
          [360, 26, 260, 70, 26, 14, [0.24, 0.34, 0.26]],
        ],
      });

      {
        const a = anchor(K(0.34), 1, 58);
        const b = [a.r, a.u, a.t];
        modelGroup("magny-cours-ferme", {
          center: vadd(a.c, a.u, 8), size: [36, 20, 62], basis: b,
        }, (stage) => {
          const stone = [0.80, 0.78, 0.70];
          stage._mat = MAT.STONE;
          addBox(stage, vadd(a.c, a.u, 4.5), [12, 9, 26], stone, b);
          stage._mat = 0;
          addPrism(stage, vadd(a.c, a.u, 10.2), [12.4, 3.0, 26.4], SLATE, b);
          const barn = vadd(a.c, a.t, 20);
          stage._mat = MAT.WOOD;
          addBox(stage, vadd(barn, a.u, 4), [14, 8, 14], [0.68, 0.62, 0.54], b);
          stage._mat = MAT.RUST;
          addPrism(stage, vadd(barn, a.u, 9), [14.4, 2.6, 14.4], [0.40, 0.34, 0.30], b);
          stage._mat = MAT.METAL;
          const silo = vadd(vadd(a.c, a.r, -9), a.t, -14);
          addCyl(stage, silo, 2.6, 13, [0.84, 0.84, 0.82], 10, b);
          addCone(stage, vadd(silo, a.u, 13), 2.9, 3, [0.56, 0.56, 0.58], 10, b);
          // A second, squatter silo and the open-sided implement shed beside it.
          const silo2 = vadd(vadd(a.c, a.r, -9), a.t, -21);
          addCyl(stage, silo2, 2.1, 9, [0.78, 0.78, 0.76], 10, b);
          addCone(stage, vadd(silo2, a.u, 9), 2.4, 2.2, [0.52, 0.52, 0.54], 10, b);
          addBox(stage, vadd(vadd(a.c, a.r, 10), a.u, 3.2), [10, 0.4, 20],
            [0.52, 0.50, 0.48], b);
          for (const st of [-9, 0, 9]) {
            addCyl(stage, vadd(vadd(vadd(a.c, a.r, 14), a.t, st), a.u, 1.6),
              0.16, 3.2, [0.46, 0.44, 0.42], 5, b);
          }
          stage._mat = 0;
          // Round bales left out in the yard, which is where they always are.
          for (let i = 0; i < 5; i++) {
            const p = vadd(vadd(a.c, a.r, 6 + (i % 2) * 3), a.t, -26 + i * 3.4);
            addCyl(stage, vadd(p, a.u, 0.8), 0.85, 1.5, [0.76, 0.70, 0.44], 8,
              [a.r, a.t, a.u]);
          }
        }, { required: true });
      }
      {
        const a = anchor(K(0.62), 1, 235);
        const b = [a.r, a.u, a.t];
        modelGroup("magny-cours-bourg", {
          center: vadd(a.c, a.u, 9), size: [40, 30, 110], basis: b,
        }, (stage) => {
          stage._mat = MAT.STONE;
          for (let i = 0; i < 8; i++) {
            const h = hash(i * 11 + 3);
            const p = vadd(vadd(a.c, a.t, (i - 3.5) * 12), a.r, (h - 0.5) * 16);
            const bh = 5 + h * 2.5;
            addBox(stage, vadd(p, a.u, bh / 2), [8 + h * 3, bh, 9 + hash(i * 5) * 4],
              RENDER, b);
            addPrism(stage, vadd(p, a.u, bh), [9 + h * 3, 2.4, 10 + hash(i * 5) * 4],
              SLATE, b);
          }
          // Church: a short nave, a square tower and the spire on top of it.
          const ch = vadd(a.c, a.t, -30);
          // Nave and tower foot 4 / 8 cm deeper (same tops): their undersides
          // were one plane with each other and the houses' (ground-audit).
          addBox(stage, vadd(ch, a.u, 4.48), [10, 9.04, 18], RENDER, b);
          // Tower nudged back so its front face is not coplanar with the nave.
          addBox(stage, vadd(vadd(ch, a.t, -11.4), a.u, 8.96), [6.6, 18.08, 6.6], RENDER, b);
          stage._mat = 0;
          addPrism(stage, vadd(ch, a.u, 9.15), [10.5, 3.0, 18.5], SLATE, b);
          addCone(stage, vadd(vadd(ch, a.t, -11.4), a.u, 18), 4.4, 13, SLATE, 4, b);
        }, { required: true });
      }
      // Château d'Eau — concrete water tower that names turn 14 (apex ~0.817).
      // Corner re-profiled 2003 (racingcircuits.info / operator historic page).
      {
        const a = anchor(K(0.817), -1, 28);
        const b = [a.r, a.u, a.t];
        modelGroup("magny-cours-chateau-deau", {
          center: vadd(a.c, a.u, 12), size: [14, 28, 14], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addCyl(stage, a.c, 1.4, 14, RENDER, 10, b);
          addCyl(stage, vadd(a.c, a.u, 14), 4.2, 5.5, RENDER, 12, b);
          stage._mat = MAT.METAL;
          addCone(stage, vadd(a.c, a.u, 19.5), 4.6, 2.4, SLATE, 12, b);
          addCyl(stage, vadd(a.c, a.u, 21.5), 0.12, 4.5, [0.70, 0.72, 0.74], 5, b);
          stage._mat = 0;
        }, { required: true });
      }
      for (let i = 0; i < 4; i++) {
        const a = anchor(K(0.062 + i * 0.016), 1, 30 + (i % 2) * 16);
        const b = [a.r, a.u, a.t];
        modelGroup(`magny-cours-technopole-${i + 1}`, {
          center: vadd(a.c, a.u, 4), size: [26, 12, 40], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(a.c, a.u, 3.4), [18, 6.8, 34], RENDER, b);
          stage._mat = MAT.METAL;
          addBox(stage, vadd(a.c, a.u, 7.1), [19.5, 0.5, 35], SLATE, b);
          addBox(stage, vadd(vadd(a.c, a.r, -9.4), a.u, 6.6), [0.5, 0.6, 35],
            [0.24, 0.38, 0.62], b);
          stage._mat = 0;
          addBox(stage, vadd(vadd(a.c, a.r, -9.1), a.u, 2.6), [0.3, 4.2, 8],
            [0.24, 0.25, 0.28], b);                       // roller shutter
        });
      }
      // Signage and broadcast towers.
      // Corner numbers are this def's turns[] indices (Estoril T3, Adelaide T6, Lycée T15).
      signBoard(K(0.172), 1, 8, "corner", 3);
      signBoard(K(0.400), -1, 8, "corner", 6);
      signBoard(K(0.948), -1, 8, "corner", 15);
      // Adelaide braking boards 3-2-1, ~150/100/50 m before the T6 apex (0.413).
      for (let i = 0; i < 3; i++) signBoard(K(0.379 + i * 0.011), 1, 7.5, "braking", 3 - i);
      // Hoarding behind the main-straight stand (gap 14) so panels do not share
      // a plane with the crowdBand (gap raised 3.4→7.5 had added a coplanar spot).
      sponsorHoarding(0.948, 0.995, -1, 14, { h: 1.15, step: 12,
        palette: [[0.08, 0.24, 0.62], [0.08, 0.24, 0.62], [0.93, 0.93, 0.92], [0.93, 0.93, 0.92], [0.82, 0.12, 0.14], [0.82, 0.12, 0.14]] });
      sponsorHoarding(0.018, 0.048, -1, 14, { h: 1.15, step: 12,
        palette: [[0.08, 0.24, 0.62], [0.08, 0.24, 0.62], [0.93, 0.93, 0.92], [0.93, 0.93, 0.92], [0.82, 0.12, 0.14], [0.82, 0.12, 0.14]] });
      // Sponsor boards in 36 m one-colour blocks (#15316): French blue, white and red.
      {
        const BLU = [0.08, 0.24, 0.62], WHT = [0.93, 0.93, 0.92], RED = [0.82, 0.12, 0.14], SKY = [0.20, 0.56, 0.82];
        for (const [s0, s1, side, gap, a, b] of [
          [0.955, 0.045, 1, 5.4, BLU, WHT],   // pit straight, right
          [0.074, 0.1, 1, 9.3, BLU, RED],   // T1, outside
          [0.15, 0.182, -1, 6.6, WHT, BLU],   // T3, outside, behind the tyres
          [0.352, 0.4, -1, 9.3, RED, WHT],   // before T6
          [0.602, 0.628, 1, 9.3, SKY, WHT],   // T9, outside
          [0.744, 0.766, -1, 9.3, BLU, WHT],   // T12, outside
          [0.804, 0.826, -1, 9.3, RED, BLU],   // T14, outside
        ]) sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, palette: [a, a, a, b, b, b] });
      }
      cameraTower(K(0.030), -1, 26, { h: 16 });
      cameraTower(K(0.172), 1, 28, { h: 15 });
      cameraTower(K(0.413), -1, 30, { h: 17 });
      cameraTower(K(0.954), -1, 26, { h: 15 });
      // Split forestEdge so the ferme (s≈0.34 R) and Adelaide stands stay clear.
      // Measured on clip-audit: the R run past 0.48 put crowns 3.3 m into the
      // ferme silos; the L run starts past the Adelaide stand (0.400-0.426, gap 20).
      forestEdge(0.10, 0.28, -1, 32, { density: 0.38, hMin: 9, hMax: 16, pineFrac: 0.05, col: POPLAR_D, col2: LEAF });
      forestEdge(0.10, 0.28, 1, 34, { density: 0.36, hMin: 9, hMax: 16, pineFrac: 0.05, col: POPLAR_D, col2: LEAF });
      forestEdge(0.434, 0.50, -1, 32, { density: 0.36, hMin: 9, hMax: 15, pineFrac: 0.05, col: POPLAR_D, col2: LEAF });
      forestEdge(0.38, 0.48, 1, 36, { density: 0.34, hMin: 9, hMax: 15, pineFrac: 0.05, col: POPLAR_D, col2: LEAF });
      // Gap 0.785-0.812: that stretch of the back leg runs ~40 m behind the 0.400-0.426 vault stand (clip-audit 2026-11-10).
      forestEdge(0.64, 0.785, -1, 34, { density: 0.36, hMin: 9, hMax: 16, pineFrac: 0.05, col: POPLAR_D, col2: LEAF });
      forestEdge(0.812, 0.88, -1, 34, { density: 0.36, hMin: 9, hMax: 16, pineFrac: 0.05, col: POPLAR_D, col2: LEAF });
      forestEdge(0.62, 0.88, 1, 36, { density: 0.34, hMin: 9, hMax: 16, pineFrac: 0.05, col: POPLAR_D, col2: LEAF });
      // ── Racing Kit paddock furniture (CC0 k_ models, assets/pack; #1618) ──
      // bakedModel is a pure enhancement (false when the pack lacks the id) and
      // carries its own road guard; ids stay string literals so ensureScenery
      // fetches them. Tents behind the paddock, TV camera pods at the big corners.
      for (const s of [0.965, 0.985, 0.01]) bakedModel("k_tentlong", K(s), -1, 95, { scale: 2.4 });
      for (const s of [0.145, 0.413, 0.605, 0.817]) bakedModel("k_camera_exclusive", K(s), 1, 13, { scale: 3 });
    };
