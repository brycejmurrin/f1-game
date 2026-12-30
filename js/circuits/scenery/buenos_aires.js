/* Apex 26 — BUENOS_AIRES scenery (data only), split out of js/circuits/buenos_aires.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["buenos_aires"] =
  function (api) {
      const { K, lapBounds, out, MAT, n, pyMin, hash, every, anchor, vadd, onTrack,
        bush, ridge, landmarkKit, building, grandstandEx, spectatorHill, terrace,
        broadcastCompound, billboard, gantry, marshalPost, motorhome,
        cameraTower, sponsorHoarding,
        fence, guardrail, tyreWall, groundPatch, modelGroup,
        addBox, addCyl, forestEdge, plane, wall } = api;
      // Wall and board colours (#15315): celeste, white and navy, in blocks of 24 m or more with bare steel between.
      const WRAPS = { base: [0.66, 0.66, 0.65], wraps: [[0.44, 0.68, 0.86], [0.94, 0.93, 0.90], [0.10, 0.28, 0.52]] };
      const BOARDS = [...WRAPS.wraps, [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco

      const PLANE_D = [0.24, 0.42, 0.20];
      const EUC = [0.26, 0.40, 0.26];
      const GRAVEL = [0.68, 0.64, 0.50];
      const CELESTE = [0.44, 0.68, 0.86];   // Argentine light blue
      const CONC = [0.72, 0.71, 0.67], CONC_D = [0.62, 0.61, 0.58];
      const STONE = [0.84, 0.82, 0.76], STONE_D = [0.72, 0.70, 0.64];
      const BRONZE = [0.56, 0.46, 0.26];

      // Kit furniture plants the plane-tree avenue (def.furniture.tree:"plane").
      // A second hand-rolled crown avenue coplanared with those kit planes;
      // a deeper eucalyptus every() then floated 11–14 m over the lake shore
      // (float-audit + unsupported). Keep only sparse bushes + forestEdge.
      const openArea = (s) => (s >= 0.92 || s <= 0.10) || (s >= 0.38 && s <= 0.48)
        || (s >= 0.54 && s <= 0.70) || (s >= 0.86 && s <= 0.91);
      every(40, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        const h = hash(k * 97 + 23);
        if (h < 0.62) return;
        bush(k, h < 0.75 ? -1 : 1, 8 + h * 5, [0.22, 0.42, 0.20]);
      });
      // Sparse bush clumps instead of continuous hedge runs — hedge segment
      // caps were the flatCoplanar cluster (old :52/:53) and self-clipped.
      every(44, (k) => {
        const s = k / n;
        if (s < 0.14 || (s > 0.34 && s < 0.56) || s > 0.78) return;
        if (hash(k * 41) < 0.60) return;
        const side = s < 0.40 ? -1 : 1;
        bush(k, side, 26 + hash(k * 17) * 4, [0.19, 0.40, 0.19]);
      });

      // #3350 — Gálvez reads as vast open mass-concrete tribunas, not modest
      // coloured seat boxes. Shared terrace() follows the arc (brief §4/§6);
      // crowd bands stay pale concrete + sparse celeste, never bright fabric.
      const TERR_CROWD = [CONC_D, [0.78, 0.77, 0.74], CELESTE, [0.90, 0.89, 0.86]];
      const TERR_MAIN = {
        rows: 8, rise: 1.45, depth: 2.7, step: 10, density: 0.52,
        conc: CONC, concAlt: CONC_D, crowd: TERR_CROWD,
      };
      const TERR_MID = {
        rows: 6, rise: 1.4, depth: 2.6, step: 11, density: 0.44,
        conc: CONC, concAlt: CONC_D, crowd: TERR_CROWD,
      };
      // S/F + pit-straight left — continuous wrap past the start line (brief
      // 0.00–0.10 L). Gap 20 sits behind the kit pit-straight place() shells
      // (dist 14, half-depth 3 → outer ~17) so terrace risers do not z-fight
      // those faces (coplanar-audit: 4 spots @15 mm when gap was 12). Billboards
      // / hoardings at gap 14 stay in front of the bank. One front rank only:
      // a second bank clipped the plátano avenue.
      terrace(0.968, 0.048, -1, 20, TERR_MAIN);
      // Back of the pit straight (pre-portico) — denser mass for the S/F orbit.
      terrace(0.930, 0.965, -1, 12, TERR_MID);
      // T1 outside apron — open concrete bank opposite the gravel (starts
      // clear of the S/F wrap end so end-caps do not self-clip).
      terrace(0.062, 0.095, 1, 16, TERR_MID);
      // Curvón Salotto — arc-following front bank; required modelGroup below
      // keeps the BATCH-01 landmark id (deeper mass). Gap 18 clears grandstandEx@38.
      terrace(0.348, 0.412, 1, 18, {
        rows: 7, rise: 1.45, depth: 2.7, step: 10, density: 0.48,
        conc: CONC, concAlt: CONC_D, crowd: TERR_CROWD,
      });
      // Recta del Lago — open terrace so the lake loop reads from S/F orbit
      // (pastel grandstandEx@22 stays secondary covered seating behind).
      terrace(0.628, 0.682, -1, 14, TERR_MID);
      // Curvón terrace — literal modelGroup id required by BATCH-01 / landmarks.
      // Sits behind terrace()@18 (depth ~20 m → clear by gap 42). Muted crowd
      // bands (no bright fabric seat slabs); larger concrete mass for S/F orbit.
      {
        const s = 0.380, side = 1, gap = 42, len = 148, tiers = 7;
        const a = anchor(K(s), side, gap);
        const b = [a.r, a.u, a.t];
        modelGroup("baires-terrace-curvon", {
          center: vadd(vadd(a.c, a.r, side * (tiers * 1.6 - 0.6)), a.u, tiers * 1.4),
          size: [tiers * 3.2 + 2.4, tiers * 3.2, len + 4],
          basis: b,
        }, (stage) => {
          for (let t = 0; t < tiers; t++) {
            const hgt = 1.2 + t * 1.9;
            addBox(stage, vadd(vadd(a.c, a.r, side * t * 3.2), a.u, hgt * 0.5),
              [3.1, hgt, len], t % 2 ? CONC : CONC_D, b);
            stage._mat = MAT.CONCRETE;
            addBox(stage, vadd(vadd(a.c, a.r, side * t * 3.2), a.u, hgt + 0.45),
              [2.4, 0.85, len - 4],
              TERR_CROWD[t % TERR_CROWD.length], b);
            stage._mat = 0;
          }
          addBox(stage, vadd(vadd(a.c, a.r, side * tiers * 3.2), a.u, tiers * 1.5),
            [0.6, tiers * 3.0, len + 2], CONC_D, b);
        }, { required: true });
      }

      {
        const a = anchor(K(0.975), 1, 52);
        const b = [a.r, a.u, a.t];
        modelGroup("baires-pit-block", {
          center: vadd(a.c, a.u, 4), size: [16, 12, 116], basis: b,
        }, (stage) => {
          addBox(stage, vadd(a.c, a.u, 3.2), [11, 6.4, 112], [0.88, 0.87, 0.82], b);
          addBox(stage, vadd(a.c, a.u, 6.8), [12, 0.8, 113], [0.74, 0.73, 0.70], b);
          for (let i = 0; i < 14; i++) {
            const p = vadd(vadd(a.c, a.r, -6.4), a.t, (i - 6.5) * 8);
            addBox(stage, vadd(p, a.u, 2.4), [0.5, 4.8, 0.5], [0.78, 0.77, 0.74], b);
          }
          addBox(stage, vadd(vadd(a.c, a.r, -5.2), a.u, 5.0), [3.2, 0.4, 110],
            [0.84, 0.83, 0.79], b);
        }, { required: true });
      }
      // Simple square control tower — a plain concrete box on legs, not a spire.
      // UNCERTAIN whether the 1950s tower survives the 2026–27 renovation (city
      // news says a new race-control building is under construction); we keep
      // the classic look because the game uses classic: true (not the 2027 layout).
      {
        const a = anchor(K(0.995), 1, 66);
        const b = [a.r, a.u, a.t];
        modelGroup("baires-control-tower", {
          center: vadd(a.c, a.u, 10), size: [12, 24, 12], basis: b,
        }, (stage) => {
          for (const [dx, dz] of [[-3.4, -3.4], [3.4, -3.4], [-3.4, 3.4], [3.4, 3.4]]) {
            addCyl(stage, vadd(vadd(a.c, a.r, dx), a.t, dz), 0.42, 12, [0.76, 0.75, 0.72], 6, b);
          }
          addBox(stage, vadd(a.c, a.u, 14.5), [9, 5, 9], [0.86, 0.85, 0.81], b);
          addBox(stage, vadd(a.c, a.u, 14.5), [9.4, 2.2, 9.4], [0.34, 0.44, 0.54], b);
          addBox(stage, vadd(a.c, a.u, 17.4), [10, 0.6, 10], [0.70, 0.69, 0.66], b);
        }, { required: true });
      }
      gantry(0.0, 8.5, [0.15, 0.15, 0.18]);
      gantry(0.955, 8.0, [0.15, 0.15, 0.18]);
      for (let i = 0; i < 3; i++) {
        building(K(0.920 + i * 0.016), 1, 40, 22, 9, 22,
          { kind: "drum", wall: [0.86, 0.85, 0.80], window: [0.30, 0.34, 0.42], floor: 4.2 });
      }
      // Park on the level outer paddock apron above the road’s first dip.
      for (const s of [0.932, 0.950, 0.972, 0.992]) {
        const k = K(s), h = hash(k * 71 + 31);
        motorhome(k, 1, 82, 10, 4, 6, { wall: [0.70 + h * 0.2, 0.70, 0.72] });
      }
      broadcastCompound(K(0.908), 1, 72, { vans: 2, dishes: 2, mastH: 9 });
      // Low panel boards (kit default is arched — its crown prism floated
      // ~7.7 m above the posts, ground-audit unsupported).
      // Gap 14 clears grandstandEx crowd banks (coplanar face fights).
      for (const s of [0.978, 0.015])
        billboard(K(s), -1, 14, 9, 2.4, CELESTE, { style: "panel" });
      sponsorHoarding(0.945, 0.055, -1, 10.1, {
        h: 1.2, step: 14, palette: BOARDS,
      });

      groundPatch(K(0.075), -1, 5, [28, 0.18, 38], GRAVEL,
        { id: "baires-t1-gravel", samples: 7 });
      tyreWall(0.060, 0.092, -1, 4, [0.86, 0.20, 0.18]);
      marshalPost(K(0.070), 1, 9);

      groundPatch(K(0.380), -1, 6, [40, 0.18, 90], GRAVEL,
        { id: "baires-curvon-gravel", samples: 9 });
      tyreWall(0.352, 0.408, -1, 5, [0.20, 0.40, 0.85]);
      marshalPost(K(0.375), -1, 10);

      groundPatch(K(0.522), 1, 5, [24, 0.18, 32], GRAVEL,
        { id: "baires-esses-gravel", samples: 6 });
      marshalPost(K(0.518), -1, 9);

      groundPatch(K(0.850), 1, 5, [26, 0.18, 34], GRAVEL,
        { id: "baires-final-gravel", samples: 6 });
      tyreWall(0.836, 0.866, 1, 4, [0.85, 0.78, 0.20]);
      marshalPost(K(0.845), -1, 9);

      // Curvón Salotto / Recta del Lago covered stands (wave-6 brief: 0
      // grandstandEx before). Classic mass-concrete livery; short bays so the
      // chord does not clip the arc. Positive rake (rows rise away from track)
      // is grandstandEx's default. Sources: Wikipedia (Curvón / Recta del Lago
      // as named sections); city news (existing tribunas retained on classic).
      // Outside Curvón terrace@18 + required modelGroup@42 (tiers ~22 m deep).
      grandstandEx(0.355, 1, 68, 40, null, null,
        { livery: "concrete", tiers: 2, roof: "flat", endWalls: true, h: 10 });
      // Behind Recta del Lago terrace@14 (depth ~18 m → clear by gap 36).
      grandstandEx(0.650, -1, 36, 44, null, null,
        { livery: "pastel", tiers: 2, roof: "flat", endWalls: true, pylons: true, h: 10 });

      // Grass banks — wider step (9→14) kills coplanar tread pairs (old :160).
      spectatorHill(0.20, 0.28, -1, 16, { rows: 3, rise: 1.1, depth: 1.9, density: 0.32, step: 14 });
      spectatorHill(0.66, 0.72, 1, 18, { rows: 3, rise: 1.1, depth: 1.9, density: 0.32, step: 14 });
      // Talud embankment on Av. 27 de Febrero (city: new access "en el sector
      // del talud"). Outer ring near the late-lap return; GA grass bank only.
      spectatorHill(0.79, 0.87, -1, 28, { rows: 4, rise: 1.25, depth: 2.0, density: 0.34, step: 12 });

      for (const [s0, s1] of [[0.11, 0.34], [0.42, 0.50], [0.55, 0.82], [0.87, 0.91]]) {
        guardrail(s0, s1, -1, 7, [0.80, 0.81, 0.83]);
        guardrail(s0, s1,  1, 7, [0.80, 0.81, 0.83]);
      }
      wall(0.94, 0.06, 1, 4.0, 1.0, [0.80, 0.80, 0.82], 0.4, 0, WRAPS);   // pit wall
      sponsorHoarding(0.30, 0.34, -1, 7, RAIL_ADS);
      sponsorHoarding(0.4225, 0.48, -1, 7, RAIL_ADS);
      sponsorHoarding(0.784, 0.82, 1, 7.15, RAIL_ADS);   // bare rail through the tight bend: a 12 m board would stick out past it
      sponsorHoarding(0.8875, 0.9075, 1, 7.05, RAIL_ADS);   // bare rail through the tight bend: a 12 m board would stick out past it
      // 10.3, not 9: no wall in front, so a car's side reached 10.1 m (the 9 m run-off + its
      // half-width) and drove 1.1 m into the fence. Run-off unchanged (#5998).
      fence(0.95, 0.06, -1, 10.3, 4, [0.74, 0.76, 0.80]);
      for (const s of [0.16, 0.26, 0.46, 0.58, 0.70, 0.88]) {
        marshalPost(K(s), hash(K(s)) < 0.5 ? -1 : 1, 8.5);
      }

      const { cx, cz, radius: rad } = lapBounds();
      if (landmarkKit) landmarkKit.ridgeRing(out, {
        cx, cz, rad, pyMin, jitter: 30, skirt: 32,
        hash, onTrack, ridge,
        rings: [
          [115, 34, 150, 34, 12, 5, [0.22, 0.44, 0.20]],
          [210, 24, 200, 46, 15, 6, [0.19, 0.38, 0.19]],
        ],
      });
      // Porteño apartment blocks — mid-rise, pale, densely packed.
      {
        const k = K(0.62);
        for (let i = 0; i < 9; i++) {
          building(k, 1, 230 + i * 24, 15, 26 + (i % 5) * 8, 15,
            { kind: "slab", wall: [0.76 - (i % 3) * 0.04, 0.75, 0.72], window: [0.42, 0.46, 0.52], floor: 3.2 });
        }
      }

      // Flagpole row at the entrance — UNCERTAIN (repo survey only; no public
      // source found for a formal "flag avenue"). Generic poles, not a required
      // modelGroup("baires-flag-avenue").
      for (let i = 0; i < 8; i++) {
        const a = anchor(K(0.962 + i * 0.005), -1, 8);
        const b = [a.r, a.u, a.t];
        addCyl(out, a.c, 0.11, 9, [0.90, 0.90, 0.92], 6, b);
        addBox(out, vadd(vadd(a.c, a.u, 7.6), a.t, 1.0), [0.12, 1.4, 2.2],
          i % 2 ? CELESTE : [0.95, 0.94, 0.92], b);
      }
      // Plátano avenues (brief §6: disciplined, evenly spaced) on the open
      // outer side: behind the main terraces (s 0.94–0.065, skipping the
      // portico at 0.928) and along the back straight's perimeter road
      // (s 0.775–0.885, skipping the talud gate at 0.835). every() takes METRES (22 m ≈ 5 nodes).
      const PLANE_L = [0.30, 0.50, 0.24];
      // Gap 58 clears terrace() depth (~20 + 8*2.7 ≈ 44 m) on the S/F bank.
      every(22, (k) => {
        const s = k / n, h = hash(k * 53 + 7);
        if (s >= 0.94 || s <= 0.065) plane(k, -1, 58, 12 + h * 5, h < 0.5 ? PLANE_L : PLANE_D, { spread: 0.85 });
        else if (s >= 0.775 && s <= 0.885 && (s < 0.822 || s > 0.848))
          plane(k, -1, 62, 12 + h * 5, h < 0.5 ? PLANE_L : PLANE_D, { spread: 0.85 });
      });
      // Standing crowd on the grass outside the s≈0.56 hairpin (name — Horquilla
      // or otherwise — UNCERTAIN against the classic No.6 corner list).
      spectatorHill(0.548, 0.572, -1, 20, { rows: 3, rise: 1.1, depth: 1.9, density: 0.30, step: 14 });
      cameraTower(K(0.030), -1, 24, { h: 13 });
      cameraTower(K(0.380), 1, 40, { h: 16 });
      cameraTower(K(0.850), 1, 26, { h: 13 });
      // Stop forestEdge before Confitería (0.745) and the talud gate (0.830).
      // Eucalyptus ranks replace the removed hand-rolled avenue.
      for (const [s0, s1] of [[0.12, 0.32], [0.50, 0.53], [0.72, 0.78]]) {
        for (const side of [-1, 1])
          forestEdge(s0, s1, side, 40, { density: 0.36, hMin: 11, hMax: 15, pineFrac: 0.04, col: EUC, col2: PLANE_D });
      }

      {
        const a = anchor(K(0.928), -1, 48);
        const b = [a.r, a.u, a.t];
        modelGroup("baires-portico", {
          center: vadd(a.c, a.u, 11), size: [14, 26, 40], basis: b,
        }, (stage) => {
          stage._mat = MAT.STONE;
          for (const t of [-13, -9.5, 9.5, 13]) {
            const tall = Math.abs(t) < 11;
            addBox(stage, vadd(vadd(a.c, a.t, t), a.u, tall ? 8.5 : 7.0),
              [5.5, tall ? 17 : 14, 3.0], (t < 0) === (Math.abs(t) < 11) ? STONE : STONE_D, b);
          }
          addBox(stage, vadd(a.c, a.u, 17.6), [6.2, 2.6, 30], STONE, b);
          addBox(stage, vadd(a.c, a.u, 19.4), [7.0, 1.1, 32], STONE_D, b);
          addBox(stage, vadd(a.c, a.u, 20.4), [5.0, 0.9, 28], STONE, b);
          addBox(stage, vadd(vadd(a.c, a.r, -3.2), a.u, 17.6), [0.4, 1.4, 22], BRONZE, b);
          stage._mat = MAT.METAL;
          for (const t of [-16.5, 16.5]) {
            addCyl(stage, vadd(a.c, a.t, t), 0.13, 15, [0.90, 0.90, 0.92], 5, b);
            addBox(stage, vadd(vadd(vadd(a.c, a.t, t + 1.7), a.u, 12.6), a.r, 0),
              [0.15, 2.0, 3.2], CELESTE, b);
          }
          stage._mat = 0;
        }, { required: true });
      }

      // Confitería — classic named corner / trackside café-restaurant (still on
      // the classic No.6 layout the game uses; 2027 works remove Curva de la
      // Confitería from the NEW layout — do not model that hairpin). Placement
      // near the mid/late infield is approximate (exact frac UNCERTAIN vs OSM).
      // Source: Automundo 2026 (names Confitería among historic sections);
      // Wikipedia circuit description.
      {
        const a = anchor(K(0.745), 1, 34);
        const b = [a.r, a.u, a.t];
        modelGroup("baires-confiteria", {
          center: vadd(a.c, a.u, 5), size: [16, 12, 24], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(a.c, a.u, 3.2), [10, 6.4, 18], [0.90, 0.88, 0.82], b);
          addBox(stage, vadd(a.c, a.u, 6.8), [11.2, 0.5, 19.2], [0.78, 0.76, 0.70], b);
          addBox(stage, vadd(vadd(a.c, a.r, -4.8), a.u, 3.4), [0.35, 4.0, 14],
            [0.42, 0.52, 0.58], b);
          stage._mat = MAT.FABRIC;
          addBox(stage, vadd(vadd(a.c, a.r, -6.2), a.u, 5.4), [3.0, 0.25, 16],
            CELESTE, b);
          stage._mat = 0;
          for (let i = 0; i < 4; i++) {
            const p = vadd(vadd(a.c, a.r, -6.0), a.t, (i - 1.5) * 4.0);
            addCyl(stage, p, 0.16, 5.2, [0.70, 0.69, 0.66], 5, b);
          }
          addBox(stage, vadd(vadd(a.c, a.r, -5.2), a.u, 6.2), [0.3, 0.6, 8],
            [0.86, 0.30, 0.24], b);
        }, { required: true });
      }

      // Talud gate — new public access on Av. 27 de Febrero at the embankment
      // (Buenos Aires Ciudad, Sep 2026). Compact portal + ticket booths.
      {
        const a = anchor(K(0.835), -1, 48);
        const b = [a.r, a.u, a.t];
        modelGroup("baires-talud-gate", {
          center: vadd(a.c, a.u, 6), size: [14, 14, 18], basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          for (const t of [-6.5, 6.5]) {
            addBox(stage, vadd(vadd(a.c, a.t, t), a.u, 5.0),
              [2.8, 10, 2.4], CONC, b);
          }
          addBox(stage, vadd(a.c, a.u, 10.4), [3.6, 1.0, 16], CONC_D, b);
          addBox(stage, vadd(a.c, a.u, 11.2), [2.8, 0.45, 14], CELESTE, b);
          for (const t of [-3.6, 3.6]) {
            addBox(stage, vadd(vadd(a.c, a.t, t), a.u, 1.6),
              [3.2, 3.2, 2.6], [0.88, 0.87, 0.82], b);
          }
          stage._mat = MAT.METAL;
          addBox(stage, vadd(a.c, a.u, 6.5), [0.2, 0.3, 12], [0.25, 0.26, 0.28], b);
          stage._mat = 0;
        }, { required: true });
      }

      // PARK LAKE. The old waterSurface(K(0.655), 1, 96) was never visible:
      // waterSurface sits at pyMin - 0.82 (-3.0 m here) and its footprint,
      // centred ~(-330, 54), lies inside the terrain ribbon (terrain -0.2..-1.2
      // m, measured) — every infield point is < 125 m from some part of the lap,
      // so no reflective sheet can show inside it without an engine terrain
      // carve. Instead: a terrain-following sheet of thin cells in the widest
      // open infield (~94 m clearance at (160,-245); this one centred
      // (120,-285), inside the back straight s≈0.78–0.83). Exact real-world
      // lake position is UNCERTAIN (no source pinned it to the OSM trace).
      {
        const { groundAt, indexSolid } = api;
        const LAKE = [0.22, 0.34, 0.36], LCX = 120, LCZ = -285, RA = 42, RB = 24, C = 6;
        indexSolid(0.775, 0.825, 1, 15, 55);
        for (let x = LCX - RA; x < LCX + RA; x += C) {
          for (let z = LCZ - RB; z < LCZ + RB; z += C) {
            const mx = x + C / 2, mz = z + C / 2;
            const e = ((mx - LCX) / RA) ** 2 + ((mz - LCZ) / RB) ** 2;
            if (e > 1 - hash(mx * 0.31 + mz * 0.17) * 0.18) continue;
            if (onTrack(mx, mz, 20)) continue;
            const lo = groundAt(mx, mz, { size: [C, C], pick: "lo" });
            const hi = groundAt(mx, mz, { size: [C, C], pick: "hi" });
            if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
            const top = hi + 0.09, bot = lo - 0.14;
            addBox(out, [mx, (top + bot) / 2, mz], [C, top - bot, C], LAKE, null);
          }
        }
      }
    };
