/* Apex 26 — ABUDHABI scenery (data only), split out of js/circuits/abudhabi.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["abudhabi"] =
  function (api) {
      const { K, lapBounds, out, MAT, pyMin, place, addBox, seat,
        anchor, onTrack, hash, vadd, building, motorhome, tower, grandstandEx, billboard,
        gantry, palm, bush, hedge, addCyl, addCone, addFrustum, addPrism,
        fence, guardrail, tyreWall, marshalPost, wall, along, recordBarrier,
        cityFront, backdrop, mountain, ferrisWheel, landmarkKit,
        modelGroup, overheadSpan, waterSurface, waterBand, groundPatch, circuitKit,
        bleacher, sailCanopy, floodMast, sponsorHoarding } = api;
      // Wall and board colours (#15315): Gulf teal, white and deep blue, in blocks of 24 m or more with bare steel between.
      const WRAPS = { base: [0.66, 0.66, 0.65], wraps: [[0.05, 0.56, 0.62], [0.92, 0.93, 0.94], [0.08, 0.20, 0.46]] };
      const BOARDS = [...WRAPS.wraps, [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco

      const LED_TEAL  = [0.20, 0.85, 0.95];
      const LED_MAG   = [0.95, 0.18, 0.72];
      const LED_AMBER = [1.00, 0.62, 0.18];
      const LED_CYCLE = [LED_TEAL, LED_MAG, LED_AMBER];
      const WARM      = [1.00, 0.74, 0.40];    // dock / base uplight
      const WIN       = [0.72, 0.80, 0.97];    // cool lit windows (bluish glass)
      const WIN_WARM  = [1.00, 0.86, 0.58];    // warm lit windows
      const WIN_EMI   = [0.92, 0.96, 1.00];    // bright emissive window highlight
      const FLOOD     = [1.00, 0.97, 0.84];    // floodlight cap — warm white
      const FLOOD_HEAD = SceneryLamps.lit(FLOOD, api.night);
      const POOL      = [0.98, 0.95, 0.78];    // light pool on ground under masts
      const POOL_SOFT = [0.82, 0.78, 0.55];    // softer secondary light spill
      // Yas Island: pale sand + paved apron (SkySat / hotel refs), not muddy brown.
      const SAND      = [0.86, 0.78, 0.62];
      const SAND_DK   = [0.72, 0.64, 0.48];    // shaded dune
      const PAVED     = [0.58, 0.59, 0.60];
      const WATER     = [0.04, 0.08, 0.14];
      const FERRARI   = [0.85, 0.08, 0.10];
      const DARK      = [0.10, 0.10, 0.14];
      // Yas Hotel gridshell: steel primary structure + fritted glass veil.
      // LEDs sit at lattice vertices only (Asymptote / Arup — not neon beams).
      const STEEL     = [0.46, 0.48, 0.52];
      const STEEL_DK  = [0.10, 0.11, 0.14];
      const GLASS_FRIT = [0.70, 0.76, 0.82];
      const fritTint = (led) => [
        Math.min(1, GLASS_FRIT[0] * 0.55 + led[0] * 0.55),
        Math.min(1, GLASS_FRIT[1] * 0.55 + led[1] * 0.55),
        Math.min(1, GLASS_FRIT[2] * 0.55 + led[2] * 0.55),
      ];

      // RACING-frame keys. This file is authored against the OLD scenery origin
      // (sceneryStartFrac 0.075 -> def._sceneryShift +0.1015 lap, ~536 m), so a
      // bare K(0.0) lands at racing 0.1015, not on the start line. Anything the
      // brief places at a real position — the pit complex at the line, the north
      // hairpin (T5, racing 0.248), the pit-exit tunnel — is keyed through
      // sl()/R(): sl(f) is the scenery key whose racing frac is f (the brands_hatch
      // idiom). The marina, Ferrari World, hotel and arena keep their authored
      // keys: they were tuned in this frame and sit where the brief wants them.
      const sl = (f) => (f + CircuitKit.startFrac(api.def)) % 1;
      const R = (f) => K(sl(f));
      const HP = 0.248;   // north hairpin apex (T5), racing frac

      if (circuitKit) {
        // Control tower closes the pit complex at the final-corner end.
        circuitKit.raceControl({
          id: "kit:abudhabi:race-control", frac: sl(0.985), side: 1, gap: 78,
          size: [12, 26, 14], style: "tapered", required: true,
        });
        {
          const a = anchor(R(0.985), 1, 78 + 6);   // kit centres the tower at gap + size[0]/2
          out._mat = MAT.CONCRETE;
          seat.cyl(out, a.c, 3.2, 25.5, [0.20, 0.21, 0.26], 8, [a.r, a.u, a.t]);
          out._mat = 0;
        }
        // Marina-club suites deepen the hospitality edge beyond the yacht basin.
        circuitKit.hospitality({
          id: "kit:abudhabi:marina-hospitality", frac: 0.735, side: 1, gap: 58,
          size: [18, 10, 42], modules: 6, required: true,
        });
        // A compact TV/service compound sits between T7 and T8, away from sightlines.
        circuitKit.serviceCompound({
          id: "kit:abudhabi:event-service", frac: 0.405, side: 1, gap: 74,
          size: [24, 6, 34], vehicles: 8, required: true,
        });
        // Broadcast cranes mark the two major spectator bowls.
        circuitKit.cameraCrane({
          id: "kit:abudhabi:north-hairpin-camera", frac: sl(HP - 0.004),
          side: -1, gap: 34, size: [6, 18, 6], required: true,
        });
        circuitKit.cameraCrane({
          id: "kit:abudhabi:marsa-camera", frac: 0.790,
          side: -1, gap: 34, size: [6, 18, 6], required: true,
        });
      }

      const spectatorCanopy = (id, s, side, col) => {
        const a = anchor(K(s), side, 27);
        const b = [a.r, a.u, a.t];
        const center = vadd(a.c, a.u, 12);
        modelGroup(id, { center, size: [18, 5, 28], basis: b }, (stage) => {
          stage._mat = MAT.METAL;
          addBox(stage, center, [18, 1.0, 28], [0.15, 0.16, 0.22], b);
          addBox(stage, vadd(vadd(center, a.u, -1.2), a.r, -side * 8.2),
            [0.8, 2.2, 27], col, b);
          stage._mat = 0;
        }, { required: true });
      };
      spectatorCanopy("yas-north-hairpin-led-left", sl(HP), -1, LED_TEAL);
      spectatorCanopy("yas-north-hairpin-led-right", sl(HP), 1, LED_AMBER);
      spectatorCanopy("yas-turn-9-led-canopy", 0.420, -1, LED_MAG);

      let ledSeq = 0;
      const ledFascia = (s, side, gap, len, tiers) => {
        const col = LED_CYCLE[ledSeq++ % LED_CYCLE.length];
        const a = anchor(K(s), side, gap + 5), b = [a.r, a.u, a.t];
        const roofY = 13 + 7.6 * (Math.max(1, tiers || 1) - 1);
        const lip = vadd(vadd(a.c, a.u, roofY + 0.62), a.r, -side * 5.7);
        addBox(out, lip, [0.34, 0.44, len + 1.6], col, b);
        addBox(out, vadd(lip, a.u, -1.35), [0.24, 0.55, len + 0.6],
          [col[0] * 0.34, col[1] * 0.34, col[2] * 0.34], b);
      };

      const { cx, cz, radius: trad } = lapBounds();
      {
        const ring = trad + 360;
        for (let i = 0; i < 36; i++) {
          const a = (i + 0.3) / 36 * 6.2832;
          const h = hash(i * 7 + 360), h2 = hash(i * 13 + 720);
          const mx = cx + Math.cos(a) * ring, mz = cz + Math.sin(a) * ring;
          const varH = 12 + h * 14 + (h2 - 0.5) * 6;
          mountain(mx, mz, pyMin, 300 + h * 200, varH,
                   { seg: 6, seed: i * 13 + 360, rough: 0.16, forest: SAND, rock: SAND, snowline: 2 });
        }
      }
      // Far dune backdrop — darker, hazier, fewer.
      {
        const ring = trad + 580;
        for (let i = 0; i < 28; i++) {
          const a = (i + 0.7) / 28 * 6.2832;
          const h = hash(i * 11 + 580);
          const mx = cx + Math.cos(a) * ring, mz = cz + Math.sin(a) * ring;
          const varH = 18 + h * 16;
          mountain(mx, mz, pyMin, 380 + h * 220, varH,
                   { seg: 6, seed: i * 17 + 580, rough: 0.18, forest: SAND_DK, rock: SAND_DK, snowline: 2 });
        }
      }

      cityFront(0.12, 0.22, 1, 72, {
        minH: 10, maxH: 24, depth: 16, lit: true,
        palette: [[0.18, 0.20, 0.30], [0.22, 0.22, 0.32], [0.16, 0.18, 0.28]],
        windowCol: WIN_WARM, step: 55,
      });
      cityFront(0.36, 0.38, -1, 80, {
        minH: 10, maxH: 22, depth: 14, lit: true,
        palette: [[0.15, 0.17, 0.26], [0.18, 0.20, 0.28]],
        windowCol: WIN_EMI, step: 60,
      });

      {
        const slots = [0.04, 0.14, 0.24, 0.34, 0.44, 0.80, 0.92, 0.98];
        for (let i = 0; i < slots.length; i++) {
          const k = K(slots[i]);
          const side = (i % 2) ? 1 : -1;
          const h = hash(i * 17 + 3);
          const bh = 16 + h * 14;   // 16–30m — shorter than before
          const bw = 40 + h * 40;
          const col = i % 3 === 0 ? [0.14, 0.15, 0.20]
                    : i % 3 === 1 ? [0.16, 0.17, 0.22]
                                  : [0.12, 0.14, 0.19];
          backdrop(k, side, 110 + h * 40, [bw, bh, 26], col);
        }
      }

      for (let i = 0; i < 6; i++) {
        place(R(0.006 + i * 0.012), 1, 12, [9, 6, 30], [0.30, 0.31, 0.36]);   // pit garages
        // deeper 0.1: its sunk foot shared the garage's underside (flat coplanar)
        place(R(0.006 + i * 0.012), 1, 12, [9.4, 1.0, 30.4], FLOOD, 0.1);     // lit fascia band
      }
      // gap 22 (was 18): at 18 every crowdBank riser hit a neighbouring leg
      // (hollow shell). Shared grandstandEx now suppresses rowless stands;
      // without this nudge the S/F photo boxes at +8.5 m become unsupported.
      grandstandEx(sl(0.0), -1, 22, 90, null, null,
        { livery: "darkSteel", tiers: 2, roof: "cantilever", suites: true, endWalls: true, pylons: true });
      ledFascia(sl(0.0), -1, 22, 90, 2);
      grandstandEx(sl(0.02), -1, 9, 70, null, null,
        { livery: "darkSteel", tiers: 2, roof: "cantilever", endWalls: true });
      ledFascia(sl(0.02), -1, 9, 70, 2);
      // The start gantry stands over the REAL line, re-keyed through sl() (the
      // brands_hatch idiom): this file's s = 0 is the scenery origin, and RS()
      // alone put the gantry — and the start lamps it carries — 536 m away.
      gantry(sl(0.0), 9, DARK);

      // s 0.03-0.06 R — PIT-EXIT TUNNEL: Yas Marina's pit lane surfaces via a
      // tunnel UNDER the main straight — an F1 first, and this circuit's
      // single most distinctive "spot the reference" feature. Was entirely
      // absent. Modelled as a dark portal mouth set back behind the pit
      // garage row, plus a shallow sunken apron leading into it; guarded as
      // one atomic model (modelGroup) so its footprint never reaches the
      // racing line.
      {
        const tk = R(0.045);
        const a = anchor(tk, 1, 40);
        const b = [a.r, a.u, a.t];
        modelGroup("abudhabi:pit-exit-tunnel-portal", {
          center: vadd(a.c, a.u, 3.5), size: [14, 7, 8], basis: b,
        }, (stage) => {
          // A recessed mouth facing +t. Separate piers leave a real opening
          // under the header, with shadow at the rear of the short bore.
          const at = (r, y, t) => vadd(vadd(vadd(a.c, a.r, r), a.u, y), a.t, t);
          stage._mat = MAT.CONCRETE;
          addBox(stage, at(0, 6.25, -0.14), [14, 1.5, 7.72], PAVED, b);
          for (const side of [-1, 1]) {
            addBox(stage, at(side * 6, 2.75, -0.12), [2, 5.5, 7.76], STEEL, b);
            addBox(stage, at(side * 4.78, 0.43, 0.14), [0.48, 0.68, 7.4], GLASS_FRIT, b);
            addBox(stage, at(side * 5.22, 2.73, 3.8), [0.48, 5.46, 0.34], WIN, b);
            addBox(stage, at(side * 4.96, 1.5, 0.1), [0.12, 0.44, 7.32], WRAPS.wraps[0], b);
          }
          stage._mat = 0;
          addBox(stage, at(0, 2.76, -3.83), [10, 5.48, 0.34], [0.02, 0.03, 0.05], b);
          addBox(stage, at(0, 0.24, 0.16), [9.94, 0.48, 7.64], DARK, b);
          stage._mat = MAT.METAL;
          for (const t of [-1.5, 1.25]) {
            addBox(stage, at(0, 5.36, t), [10.1, 0.36, 0.46], STEEL_DK, b);
          }
          addBox(stage, at(0, 6.28, 3.81), [13.84, 0.78, 0.32], WRAPS.wraps[0], b);
          // Hazard stripes face the approach and point away from the opening.
          for (const side of [-1, 1]) {
            const stripe = a.r.map((v, i) => 0.8 * v + side * 0.6 * a.u[i]);
            const cross = a.u.map((v, i) => 0.8 * v - side * 0.6 * a.r[i]);
            addBox(stage, at(side * 5.22, 1.47, 3.953), [0.5, 2.72, 0.05], STEEL_DK, b);
            for (let i = 0; i < 5; i++) {
              addBox(stage, at(side * 5.22, 0.43 + i * 0.52, 3.979),
                [0.46, 0.22, 0.036], [0.98, 0.68, 0.12], [stripe, cross, a.t]);
            }
            // Tubular rail on the existing curb, outside the clear lane.
            for (const t of [-3, 0, 3.42]) {
              addBox(stage, at(side * 4.73, 1.13, t), [0.1, 0.8, 0.1], STEEL_DK, b);
            }
            addBox(stage, at(side * 4.73, 1.51, 0.2), [0.14, 0.14, 6.64], GLASS_FRIT, b);
          }
          addBox(stage, at(0, 0.493, 3.6), [8.96, 0.04, 0.28], GLASS_FRIT, b);
          // Recessed utilities cabinet with a louvred door on the outer pier.
          addBox(stage, at(6.2, 1.58, 3.81), [1.04, 1.68, 0.25], STEEL_DK, b);
          addBox(stage, at(6.2, 1.58, 3.934), [0.9, 1.54, 0.054], GLASS_FRIT, b);
          for (let i = 0; i < 4; i++) {
            addBox(stage, at(6.2, 1.02 + i * 0.13, 3.965), [0.68, 0.054, 0.046], STEEL, b);
          }
          stage._mat = 0;
        }, { required: true });
        groundPatch(tk, 1, 6, [20, 0.5, 16], [0.16, 0.16, 0.18],
          { id: "abudhabi:pit-exit-trench", samples: 6 });
      }

      grandstandEx(sl(0.077), -1, 8, 70, null, null,
        { livery: "sandstone", tiers: 1, roof: "flat" });
      ledFascia(sl(0.077), -1, 8, 70, 1);
      billboard(R(0.077), -1, 10, 18, 11, LED_TEAL);

      {
        const k = K(0.18);
        // Wave-4 hero: Ferrari World — one required atomic roof + logo disc
        // (research: vast red sawtooth roof + central white/yellow Ferrari disc
        // on the desert side of the north loop). Was a bare place() + loose discs.
        const aRoof = anchor(k, 1, 100);
        const bRoof = [aRoof.r, aRoof.u, aRoof.t];
        modelGroup("abudhabi-ferrari-world", {
          center: vadd(aRoof.c, aRoof.u, 16), size: [190, 36, 160], basis: bRoof,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(aRoof.c, aRoof.u, 13), [180, 26, 150], FERRARI, bRoof);
          if (landmarkKit) {
            const fins = 6, finW = 180 / fins, finH = 4.5;
            for (let i = 0; i < fins; i++) {
              const off = (i + 0.5) / fins * 180 - 90;
              landmarkKit.roof(stage, {
                center: vadd(vadd(aRoof.c, aRoof.r, off), aRoof.u, 25.5 + finH / 2),
                size: [finW - 1.4, finH, 148], color: [0.62, 0.06, 0.08], basis: bRoof, kind: "sawtooth",
              });
            }
          } else {
            addBox(stage, vadd(aRoof.c, aRoof.u, 26.5), [184, 5, 154], [0.55, 0.05, 0.06], bRoof);
          }
          // Logo disc — white ring + yellow centre (Ferrari World cue).
          const aDisc = anchor(k, 1, 70);
          const bd = [aDisc.r, aDisc.u, aDisc.t];
          seat.cyl(stage, vadd(aDisc.c, aDisc.u, 25.5), 22, 3, [0.95, 0.93, 0.85], 14, bd);
          seat.cyl(stage, vadd(aDisc.c, aDisc.u, 28.5), 11, 2, [1.00, 0.85, 0.10], 12, bd);
          stage._mat = 0;
        }, { required: true });
      }

      // The hairpin bowl: OUTSIDE (+1) stands wrap the apex; the INSIDE (-1) ones
      // sit on the entry/exit straights, because at R 47 m a 90 m stand on the
      // inside of the curve has its inner face on the tarmac and is dropped whole.
      for (const [side, a, b] of [[1, HP - 0.01, HP + 0.01], [-1, HP - 0.026, HP + 0.034]]) {
        grandstandEx(sl(a), side, 7, 90, null, null,
          { livery: "teal", tiers: 2, roof: "cantilever", pylons: true });
        ledFascia(sl(a), side, 7, 90, 2);
        grandstandEx(sl(b), side, 7, 70, null, null,
          { livery: "teal", tiers: 2, roof: "cantilever", pylons: true });
        ledFascia(sl(b), side, 7, 70, 2);
      }

      for (let i = 0; i < 13; i++) {
        const side = (i % 2) ? 1 : -1;
        const tk = K(0.34 + i * 0.006);
        tower(tk, side, 16, 4, 34, { col: DARK, seg: 4, cap: true, capCol: FLOOD_HEAD });
      }
      // Floodlights ringing the pit straight on the grandstand side (the pits
      // are +1). Shared floodMast: it REGISTERS its lens, so these light the
      // straight at night instead of standing over painted pool discs.
      for (let i = 0; i < 6; i++) floodMast(R(0.006 + i * 0.012), -1, 20, { h: 36, pool: false });
      // Emit light from the mast heads on both sides of the hairpin.
      for (const side of [-1, 1])
        for (let i = 0; i < 3; i++)
          floodMast(R(HP - 0.014 + i * 0.014), side, 18, { h: 34, pool: false });

      grandstandEx(0.42, -1, 9, 80, null, null,
        { livery: "darkSteel", tiers: 1, roof: "truss", endWalls: true });
      ledFascia(0.42, -1, 9, 80, 1);
      groundPatch(K(0.42), -1, 2, [42, 0.35, 34], PAVED,
        { id: "turn-8-runoff", samples: 7 });
      if (typeof sailCanopy === "function") {
        for (let i = 0; i < 4; i++) {
          const sa = anchor(K(0.404 + i * 0.011), -1, 26);
          sailCanopy(sa.c, [sa.r, sa.u, sa.t], {
            rx: 13, rz: 9, h: 15.5, ribs: 7, thick: 0.5,
            col: (i % 2) ? [0.95, 0.94, 0.90] : [0.90, 0.90, 0.88],
          });
          addBox(out, vadd(sa.c, sa.u, 15.0), [16, 0.30, 12], LED_AMBER,
            [sa.r, sa.u, sa.t]);
        }
      }

      waterBand(0.52, 0.76, 1, 18, 200, 12, WATER, { id: "marina-water" });

      // Wave-4 hero: marina yacht basin — atomic hierarchy so the waterfront
      // reads as Yas Marina, not scattered boxes (research: yachts moored along
      // the second-half marina corridor opposite the hotel glow).
      {
        // All content relative to ONE far anchor — re-anchoring closer to the
        // road made child prims fail "emitted footprint rejected".
        const a0 = anchor(K(0.62), 1, 132);
        if (!onTrack(a0.c[0], a0.c[2], 24)) {
          // Moor the boats level on the flat waterBand, clear of the shoreline.
          const span = Math.hypot(a0.t[0], a0.t[2]);
          const alongDock = [a0.t[0] / span, 0, a0.t[2] / span];
          const acrossDock = [a0.r[0], 0, a0.r[2]];
          const up = [0, 1, 0];
          const waterline = [a0.c[0], pyMin - 0.82, a0.c[2]];
          const b0 = [acrossDock, up, alongDock];
          modelGroup("abudhabi-marina", {
            center: vadd(waterline, up, 4), size: [32, 14, 100], basis: b0,
          }, (stage) => {
            for (let i = 0; i < 8; i++) {
              const tOff = (i - 3.5) * 11;
              const rOff = (i % 3) * 6;
              const hc = vadd(vadd(waterline, alongDock, tOff), acrossDock, rOff);
              const big = (i % 5 === 0) ? 1.3 : (i % 2 === 0 ? 1.05 : 0.85);
              // A shallow V in profile lifts both ends out of the water.
              // The deck closes its open top and overhangs the dark wheelhouse.
              const boat = (y, z) => vadd(vadd(hc, up, y * big), alongDock, z * big);
              stage._mat = 0;
              addPrism(stage, boat(1.2, 0), [10 * big, 1.4 * big, 4 * big],
                [0.94, 0.95, 0.96], [alongDock, [0, -1, 0], acrossDock]);
              addBox(stage, boat(1.3, 0), [4.2 * big, 0.28 * big, 10.2 * big],
                [0.92, 0.86, 0.73], b0);
              stage._mat = MAT.GLASS;
              // A raked windscreen set aft of the bow, and a flying
              // bridge on the two large yachts. Leave each mast on its axis.
              addPrism(stage, boat(1.4, -0.45), [5.7 * big, 1.24 * big, 3.28 * big],
                [0.12, 0.24, 0.32], [alongDock, up, acrossDock]);
              stage._mat = 0;
              if (big > 1.2) {
                addBox(stage, boat(2.53, -0.45), [3.56 * big, 0.24 * big, 4.4 * big],
                  [0.96, 0.96, 0.94], b0);
              }
              seat.cyl(stage, vadd(hc, up, 1.8 * big), 0.16, 10 * big,
                [0.86, 0.88, 0.92], 4, b0);
            }
            for (let i = 0; i < 5; i++) {
              const p = vadd(waterline, alongDock, (i - 2) * 16);
              addCyl(stage, p, 0.35, 3.0, [0.72, 0.54, 0.28], 6, b0);
              addBox(stage, vadd(p, up, 3.3), [1.4, 0.7, 1.4], [0.85, 0.22, 0.12], b0);
            }
          }, { required: true });
        }
      }

      // Sparse outer yachts beyond the hero basin (kept light for perf).
      for (let i = 0; i < 4; i++) {
        const k = K(0.68 + i * 0.018);
        const a = anchor(k, 1, 55);
        if (onTrack(a.c[0], a.c[2], 8)) continue;
        addBox(out, vadd(a.c, a.u, 1.0), [3.6, 1.8, 9], [0.94, 0.95, 0.96], [a.r, a.u, a.t]);
        seat.cyl(out, vadd(a.c, a.u, 2.0), 0.16, 9, [0.86, 0.88, 0.92], 4, [a.r, a.u, a.t]);
      }

      // Marina hotel mass — gap ≥ 48 so the w=48 cylinder never sits in the
      // f58 run-off (survey: building in asphalt apron). Was gap 28/34.
      building(K(0.62), 1, 52, 36, 52, 28, { kind: "cylinder", wall: [0.20, 0.22, 0.30], lit: true, windowCol: WIN_EMI, floor: 6 });
      building(K(0.60), 1, 56, 28, 32, 22, { kind: "spire", wall: [0.18, 0.20, 0.28], lit: true, windowCol: WIN_WARM, floor: 5 });
      building(K(0.64), 1, 56, 28, 36, 22, { kind: "notch", wall: [0.18, 0.20, 0.28], lit: true, windowCol: WIN_EMI, floor: 5 });
      {
        const aH = anchor(K(0.62), 1, 52 + 18);
        addBox(out, vadd(aH.c, aH.u, 54), [38, 7, 30], WIN_EMI, [aH.r, aH.u, aH.t]);
      }
      {
        const aW1 = anchor(K(0.60), 1, 56 + 14);
        addBox(out, vadd(aW1.c, aW1.u, 34), [30, 5, 24], WIN_WARM, [aW1.r, aW1.u, aW1.t]);
        const aW2 = anchor(K(0.64), 1, 56 + 14);
        addBox(out, vadd(aW2.c, aW2.u, 38), [30, 5, 24], WIN_EMI, [aW2.r, aW2.u, aW2.t]);
      }
      place(K(0.62), 1, 72, [40, 4.0, 8], [1.0, 0.82, 0.46]);
      place(K(0.60), 1, 68, [30, 3.2, 7], [0.98, 0.78, 0.44]);
      place(K(0.64), 1, 68, [30, 3.2, 7], [0.98, 0.78, 0.44]);
      // Paved marina apron (pale concrete, not brown sand)
      groundPatch(K(0.58), 1, 10, [28, 0.35, 48], PAVED,
        { id: "yas-marina-paved-apron", samples: 8 });

      if (typeof bleacher === "function") {
        bleacher(0.678, 0.735, 1, 13, {
          rows: 7, rise: 0.74, setback: 1.0, step: 16, density: 0.5,
          frameCol: [0.62, 0.65, 0.70], plankCol: [0.30, 0.46, 0.50],
        });
      } else {
        grandstandEx(0.69, 1, 14, 35, null, null, { livery: "sandstone", roof: "none" });
        grandstandEx(0.72, 1, 14, 35, null, null, { livery: "sandstone", roof: "none" });
      }
      // Dock lamps: gap 24 (was 11) — f67 orbit had a pole filling the frame.
      for (let i = 0; i < 8; i++) {
        const lampK = K(0.69 + i * 0.005);
        const a = anchor(lampK, 1, 24);
        addCyl(out, a.c, 0.14, 5.5, [0.28, 0.24, 0.17], 4, [a.r, a.u, a.t]);
        addBox(out, vadd(a.c, a.u, 5.5), [1.4, 1.2, 1.4], SceneryLamps.lit(WARM, api.night), [a.r, a.u, a.t]);
        // Pool raised to 0.14 (was 0.08): new gap-24 verge buried the old disc.
        addCyl(out, vadd(a.c, a.u, 0.14), 3.5, 0.28, [0.96, 0.82, 0.44], 8, [a.r, a.u, a.t]);
      }

      grandstandEx(0.78, -1, 8, 100, null, null, { livery: "sandstone", roof: "truss", endWalls: true });
      ledFascia(0.78, -1, 8, 100, 1);
      grandstandEx(0.80, -1, 8, 70, null, null, { livery: "sandstone", roof: "truss" });
      ledFascia(0.80, -1, 8, 70, 1);

      {
        // W Abu Dhabi / Yas Hotel — twin towers + LED gridshell veil over the
        // track (Asymptote refs). Foundation pins arch-1..7, named supports,
        // and bridge-main / bridge-forward as required overhead emits.
        const k = K(0.88);
        const H = 100;
        // Landmark contract greps the literal modelGroup("id" … { required: true }).
        for (const side of [-1, 1]) {
          // 33 m out, not 30: the tower's 18 m base radius reaches 15 m back
          // toward the road, and at 30 it stood 2 m inside the pit complex's
          // working lane (the engine builds the lane 14 m out on the pit side).
          const a = anchor(k, side, 33);
          const b = [a.r, a.u, a.t];
          const towerBody = (stage) => {
            stage._mat = MAT.GLASS;
            addFrustum(stage, a.c, 18, 14, H, [0.13, 0.22, 0.29], 8, b);
            addBox(stage, vadd(a.c, a.u, 5), [26, 10, 34], [0.08, 0.09, 0.13], b);
            stage._mat = 0;
            addBox(stage, vadd(a.c, a.u, 1.2), [28, 2.8, 36], [1.0, 0.80, 0.44], b);
            addCyl(stage, vadd(a.c, a.u, 0.12), 14, 0.22, POOL, 10, b);
            // A continuous steel diamond lattice over the recessed glazing.
            // Share each octagon corner between faces and successive storeys.
            const radius = (y) => 18 - 4 * y / H;
            const radial = (j) => {
              const angle = j * Math.PI / 4;
              return a.r.map((r, i) => r * Math.cos(angle) + a.t[i] * Math.sin(angle));
            };
            const corner = (j, y) => vadd(vadd(a.c, a.u, y), radial(j), radius(y));
            const slope = 4 * Math.cos(Math.PI / 8) / H;
            const brace = (p, q, normal) => {
              const delta = q.map((v, i) => v - p[i]);
              const length = Math.hypot(...delta);
              const along = delta.map((v) => v / length);
              const across = normal.map((_, i) => {
                const j = (i + 1) % 3, k = (i + 2) % 3;
                return normal[j] * along[k] - normal[k] * along[j];
              });
              // The prism's open back seats just inside the glass face.
              const mid = vadd(vadd(p, delta, 0.5), normal, -0.04);
              addPrism(stage, mid, [0.88, 0.42, length + 0.18], GLASS_FRIT, [across, normal, along]);
            };
            stage._mat = MAT.METAL;
            const bays = 6, floorY = (i) => 10.6 + (H - 12.6) * i / bays;
            for (let j = 0; j < 8; j++) {
              const normal = radial(j + 0.5).map((v, i) => (v + a.u[i] * slope) / Math.hypot(1, slope));
              for (let i = 0; i < bays; i++) {
                const lo = floorY(i), hi = floorY(i + 1);
                brace(corner(j, lo), corner(j + 1, hi), normal);
                brace(corner(j + 1, lo), corner(j, hi), normal);
              }
            }
            // Wrap the slab edges back into the shaft, including the soffits
            // visible from below. Keep the entire envelope inside the base.
            for (let i = 0; i <= bays; i++) {
              const y = floorY(i), rim = Math.min(18, radius(y) + 1.15);
              addFrustum(stage, vadd(a.c, a.u, y - 0.54), radius(y - 0.54), rim, 0.54, STEEL, 8, b);
              addFrustum(stage, vadd(a.c, a.u, y), rim, radius(y + 0.42), 0.42, GLASS_FRIT, 8, b);
            }
            addCyl(stage, vadd(a.c, a.u, H - 0.1), 14.2, 0.6, GLASS_FRIT, 8, b);
            // Glazed rooftop lounge under two folded sunshades. A lower
            // awning at each end shelters the marina-facing arrival terrace.
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(a.c, a.u, H + 1.8), [17, 3.2, 19], [0.10, 0.20, 0.28], b);
            stage._mat = MAT.METAL;
            addBox(stage, vadd(a.c, a.u, H + 3.53), [21, 0.46, 23], GLASS_FRIT, b);
            for (const end of [-1, 1]) {
              const roof = vadd(vadd(a.c, a.u, H + 3.7), a.t, end * 6.6);
              addPrism(stage, roof, [20.8, 2.8, 9.4], [0.89, 0.92, 0.91], b);
              const porch = vadd(vadd(a.c, a.u, 7.5), a.t, end * 16.7);
              addPrism(stage, porch, [2.1, 2.25, 24], GLASS_FRIT, [a.u, a.t.map((v) => end * v), a.r]);
            }
            stage._mat = 0;
            addBox(stage, vadd(a.c, a.u, H + 5.5), [4, 5, 4], LED_MAG, b);
          };
          if (side < 0) {
            modelGroup("yas-hotel-left-tower", {
              center: vadd(a.c, a.u, 54), size: [30, 108, 40], basis: b,
            }, towerBody, { required: true });
          } else {
            modelGroup("yas-hotel-right-tower", {
              center: vadd(a.c, a.u, 54), size: [30, 108, 40], basis: b,
            }, towerBody, { required: true });
          }
        }

        const hotelSupport = (id, frac, side, gap, width, height, depth, col, mat) => {
          const sk = K(frac);
          const a = anchor(sk, side, gap + width / 2);
          const b = [a.r, a.u, a.t];
          const size = [width, height, depth];
          const center = vadd(a.c, a.u, height / 2);
          modelGroup(id, { center, size, basis: b }, (stage) => {
            stage._mat = mat;
            addBox(stage, center, size, col, b);
            stage._mat = 0;
          }, { required: true });
        };

        // Seven arches (foundation OVERHEAD_IDS) + off-track legs. supports:false
        // on the spans: legs are explicit modelGroups so float-audit grounds them.
        const shellClearances = [18, 22, 27, 31, 27, 22, 18];
        const shellThick = 0.65;
        const shellLegH = shellClearances[0] + shellThick / 2;
        // Rear pit-side leg at 0.884 (not under the last arch) clears the garage
        // keep; rear left stays under 0.888 so the last arch is not floating.
        for (const [label, frac, fracPit] of [["front", 0.872, 0.872], ["rear", 0.888, 0.884]]) {
          for (const side of [-1, 1])
            hotelSupport(`yas-hotel-gridshell-${label}-${side < 0 ? "left" : "right"}-support`,
              side > 0 ? fracPit : frac, side, 14.5, 1.2, shellLegH, 2.2, [0.06, 0.07, 0.10], MAT.METAL);
        }

        for (let i = 0; i < shellClearances.length; i++) {
          const frac = 0.872 + i * (0.016 / (shellClearances.length - 1));
          overheadSpan({
            id: `yas-hotel-gridshell-arch-${i + 1}`,
            frac, clearance: shellClearances[i], minimumClearance: 4.8,
            thickness: shellThick, depth: 2.2, span: 56,
            supportGap: 14.5, supportWidth: 1.2, supports: false,
            // Steel ribs — the LED colour lives on the frit veil / vertices, not
            // the primary arches (#3346 rainbow-skeleton read).
            color: STEEL, required: true,
          });
        }

        // LED gridshell VEIL (#3346): denser diamond lattice of steel struts +
        // fritted glass panel fills + small LED nodes at vertices. Real W Yas
        // Hotel is a continuous steel/glass envelope with LEDs at lattice
        // vertices (Asymptote), not sparse multi-colour neon beams.
        {
          const nA = shellClearances.length, step = 0.016 / (nA - 1);
          // 8 laterals (was 5): denser diamond cells so the shell reads as a
          // continuous veil silhouette from the S/F orbit, not a skeleton.
          // Kept ≤ baseline +0.5 % so this PR does not touch props-tris-baseline
          // (held by #3819 for estoril).
          const lats = [-22.5, -16, -9.5, -3, 3, 9.5, 16, 22.5];
          const crown = (i, lat) => {
            const ak = anchor(K(0.872 + i * step), 1, 0);
            return vadd(vadd(vadd(ak.c, ak.r, lat - 8), ak.u, shellClearances[i] + shellThick * 0.5),
              ak.t, 0);
          };
          const member = (p0, p1, col, th) => {
            const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
            const len = Math.hypot(d[0], d[1], d[2]) || 1;
            const t = [d[0] / len, d[1] / len, d[2] / len];
            const ak = anchor(K(0.88), 1, 0);
            const rr = ak.r;
            const dot = rr[0] * t[0] + rr[1] * t[1] + rr[2] * t[2];
            let r2 = [rr[0] - dot * t[0], rr[1] - dot * t[1], rr[2] - dot * t[2]];
            const rl = Math.hypot(r2[0], r2[1], r2[2]) || 1;
            r2 = [r2[0] / rl, r2[1] / rl, r2[2] / rl];
            const u2 = [t[1] * r2[2] - t[2] * r2[1], t[2] * r2[0] - t[0] * r2[2], t[0] * r2[1] - t[1] * r2[0]];
            const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
            addBox(out, mid, [th, th, len + 0.3], col, [r2, u2, t]);
          };
          const panel = (p00, p01, p10, p11, col) => {
            // Thin quad approximating the diamond cell (average of the four
            // corners); oriented by the cell's local tangent/up.
            const mid = [
              (p00[0] + p01[0] + p10[0] + p11[0]) / 4,
              (p00[1] + p01[1] + p10[1] + p11[1]) / 4,
              (p00[2] + p01[2] + p10[2] + p11[2]) / 4,
            ];
            const across = [p01[0] - p00[0], p01[1] - p00[1], p01[2] - p00[2]];
            const alongV = [p10[0] - p00[0], p10[1] - p00[1], p10[2] - p00[2]];
            const w = Math.hypot(across[0], across[1], across[2]) || 1;
            const d = Math.hypot(alongV[0], alongV[1], alongV[2]) || 1;
            const t = [alongV[0] / d, alongV[1] / d, alongV[2] / d];
            let r2 = [across[0] / w, across[1] / w, across[2] / w];
            const u2 = [
              t[1] * r2[2] - t[2] * r2[1],
              t[2] * r2[0] - t[0] * r2[2],
              t[0] * r2[1] - t[1] * r2[0],
            ];
            const ul = Math.hypot(u2[0], u2[1], u2[2]) || 1;
            const uu = [u2[0] / ul, u2[1] / ul, u2[2] / ul];
            // Re-orthogonalise right against up × tangent.
            r2 = [
              uu[1] * t[2] - uu[2] * t[1],
              uu[2] * t[0] - uu[0] * t[2],
              uu[0] * t[1] - uu[1] * t[0],
            ];
            addBox(out, mid, [w * 0.92, 0.12, d * 0.92], col, [r2, uu, t]);
          };
          out._mat = MAT.METAL;
          for (let i = 0; i < nA - 1; i++) {
            for (let j = 0; j < lats.length; j++) {
              member(crown(i, lats[j]), crown(i + 1, lats[j]), STEEL_DK, 0.28);
              if (j < lats.length - 1) {
                const flip = (i + j) % 2;
                member(crown(i, lats[j + flip]), crown(i + 1, lats[j + 1 - flip]), STEEL_DK, 0.22);
                // Fritted glass diamond fill — continuous veil silhouette.
                out._mat = MAT.GLASS;
                panel(
                  crown(i, lats[j]), crown(i, lats[j + 1]),
                  crown(i + 1, lats[j]), crown(i + 1, lats[j + 1]),
                  fritTint(LED_CYCLE[(i + j) % 3]),
                );
                out._mat = MAT.METAL;
              }
            }
          }
          // LED luminaires at lattice vertices only (real shell: one per diamond
          // corner). Small nodes so colour cycles read as a wash, not beams.
          {
            const akLed = anchor(K(0.88), 1, 0);
            const bLed = [akLed.r, akLed.u, akLed.t];
            out._mat = MAT.METAL;
            for (let i = 0; i < nA; i++) {
              for (let j = 0; j < lats.length; j++) {
                addBox(out, crown(i, lats[j]), [0.55, 0.55, 0.55],
                  LED_CYCLE[(i + j) % 3], bLed);
              }
            }
            out._mat = 0;
          }
        }

        // Landmark-pinned veil fragment (clear of the road) for scenery-api Must
        // landmarks — denser frit panels + steel frame, same language as the
        // over-track shell (not a sparse neon box grid).
        {
          const aLeg = anchor(k, -1, 28);
          const bLeg = [aLeg.r, aLeg.u, aLeg.t];
          modelGroup("yas-hotel-gridshell", {
            center: vadd(aLeg.c, aLeg.u, 22), size: [12, 46, 40], basis: bLeg,
          }, (stage) => {
            const rows = 7, cols = 4;
            stage._mat = MAT.METAL;
            // Each horizontal or vertical rail is continuous. Per-cell boxes
            // put redundant end caps inside the node housings at every join.
            const span = (cols - 1) * 6.5, height = (rows - 1) * 5.2;
            for (let row = 0; row < rows; row++) {
              const center = vadd(aLeg.c, aLeg.u, 5 + row * 5.2);
              addBox(stage, center, [0.22, 0.22, span], STEEL_DK, bLeg);
            }
            for (let col = 0; col < cols; col++) {
              const center = vadd(vadd(aLeg.c, aLeg.u, 5 + height / 2), aLeg.t, (col - 1.5) * 6.5);
              addBox(stage, center, [0.22, height, 0.22], STEEL_DK, bLeg);
            }
            stage._mat = MAT.GLASS;
            for (let row = 0; row < rows - 1; row++) {
              for (let col = 0; col < cols - 1; col++) {
                const c0 = vadd(vadd(aLeg.c, aLeg.u, 5 + row * 5.2 + 2.6), aLeg.t, (col - 1) * 6.5);
                // The veil is inside the left tower envelope. Fold each
                // road-facing panel, keeping the rear open towards the core.
                addPrism(stage, vadd(c0, aLeg.r, -0.07), [5.8, 0.14, 4.8],
                  fritTint(LED_CYCLE[(row + col) % 3]), [aLeg.t, aLeg.r, aLeg.u]);
              }
            }
            stage._mat = MAT.METAL;
            for (let row = 0; row < rows; row++) {
              for (let col = 0; col < cols; col++) {
                const node = vadd(vadd(aLeg.c, aLeg.u, 5 + row * 5.2), aLeg.t, (col - 1.5) * 6.5);
                addBox(stage, node, [0.5, 0.5, 0.5], LED_CYCLE[(row + col) % 3], bLeg);
              }
            }
            addCyl(stage, aLeg.c, 0.7, 28, STEEL_DK, 6, bLeg);
            stage._mat = 0;
          }, { required: true });
        }

        const bridges = [
          { id: "yas-hotel-bridge-main", frac: 0.88, clearance: 9.5,
            thickness: 2.4, depth: 32, span: 27, gap: 2.2, pierW: 2.0,
            col: [0.50, 0.52, 0.55] },
          { id: "yas-hotel-bridge-forward", frac: 0.875, clearance: 9.2,
            thickness: 1.8, depth: 22, span: 26, gap: 2.2, pierW: 1.8,
            col: [0.46, 0.48, 0.52] },
        ];
        for (const bridge of bridges) {
          overheadSpan({
            id: bridge.id, frac: bridge.frac, clearance: bridge.clearance,
            minimumClearance: 4.8, thickness: bridge.thickness,
            depth: bridge.depth, span: bridge.span,
            supportGap: bridge.gap, supportWidth: bridge.pierW, supports: false,
            color: bridge.col, required: true,
          });
          for (const side of [-1, 1]) {
            hotelSupport(`${bridge.id}-${side < 0 ? "left" : "right"}-pier`,
              bridge.frac, side, bridge.gap, bridge.pierW,
              bridge.clearance + bridge.thickness * 0.5,
              bridge.depth * 0.55, bridge.col, MAT.CONCRETE);
            recordBarrier(bridge.frac - bridge.depth / 2 / 5300,
              bridge.frac + bridge.depth / 2 / 5300, side, bridge.gap);
          }
        }

        // Reflecting pool at hotel base (R, clear of racing line)
        waterSurface(K(0.87), 1, 18, [70, 0.35, 55], WATER,
          { id: "yas-hotel-reflecting-pool" });
        // Hotel dock lights — gap 18 (was 10) keeps the f67 camera corridor clear.
        for (let i = 0; i < 5; i++) {
          const dockK = K(0.86 + i * 0.004);
          const da = anchor(dockK, 1, 18);
          addBox(out, vadd(da.c, da.u, 0.4), [2.4, 0.6, 2.4], LED_AMBER, [da.r, da.u, da.t]);
          addCyl(out, vadd(da.c, da.u, 0.08), 2.8, 0.12, [0.98, 0.88, 0.50], 7, [da.r, da.u, da.t]);
        }
      }

      billboard(R(0.95), 1, 9, 16, 10, LED_MAG);
      billboard(R(0.95), -1, 9, 16, 10, LED_TEAL);
      // MAIN GRANDSTAND flank, closing the bowl back toward the line
      grandstandEx(sl(0.96), -1, 8, 80, null, null, { livery: "darkSteel", roof: "cantilever", endWalls: true });
      ledFascia(sl(0.96), -1, 8, 80, 1);

      grandstandEx(0.08, -1, 8, 70, null, null, { livery: "sandstone", roof: "flat" });          // WEST
      ledFascia(0.08, -1, 8, 70, 1);
      grandstandEx(0.10, -1, 8, 60, null, null, { livery: "sandstone", roof: "flat" });           // WEST
      ledFascia(0.10, -1, 8, 60, 1);
      grandstandEx(0.22, -1, 8, 80, null, null, { livery: "teal", roof: "cantilever" });          // NORTH
      ledFascia(0.22, -1, 8, 80, 1);
      grandstandEx(0.36, 1, 8, 60, null, null, { livery: "teal", roof: "cantilever" });           // NORTH
      ledFascia(0.36, 1, 8, 60, 1);
      // Use the stand’s attached fascia so its trim follows the truss roof.
      grandstandEx(0.48, -1, 8, 60, null, null, { livery: "darkSteel", roof: "truss", fasciaCol: LED_TEAL });
      // f58 survey: gap-8 bleacher sat in the paved run-off. Seat it further
      // back (gap 22) so the apron stays clear.
      if (typeof bleacher === "function") {
        bleacher(0.545, 0.578, 1, 22, {
          rows: 6, rise: 0.74, setback: 1.0, step: 16, density: 0.5,
          frameCol: [0.62, 0.65, 0.70], plankCol: [0.30, 0.46, 0.50],
        });
      } else {
        grandstandEx(0.56, 1, 22, 70, null, null, { livery: "sandstone", roof: "none" });
      }
      // f83 survey: stand at gap 8 on the Marsa bank read tilted. Seat it on
      // flatter ground further out (gap 16) and use a bleacher rake that
      // follows groundYAt rather than a banked shell.
      if (typeof bleacher === "function") {
        // Span the Marsa bank with longer plank runs. Retain all seven
        // rakes, the crest rail, the existing footprint and crowd density.
        bleacher(0.808, 0.848, -1, 16, {
          rows: 7, rise: 0.72, setback: 1.0, step: 20, density: 0.55,
          frameCol: [0.70, 0.68, 0.62], plankCol: [0.78, 0.72, 0.58],
        });
      } else {
        grandstandEx(0.828, -1, 16, 60, null, null, { livery: "sandstone", roof: "flat" });
        ledFascia(0.828, -1, 16, 60, 1);
      }
      grandstandEx(sl(0.92), -1, 8, 60, null, null, { livery: "darkSteel", roof: "cantilever" });     // MAIN
      ledFascia(sl(0.92), -1, 8, 60, 1);

      building(K(0.44), 1, 42, 36, 48, 26, { kind: "cylinder", wall: [0.18, 0.20, 0.28], lit: true, windowCol: WIN_EMI, floor: 6 });
      building(K(0.45), 1, 44, 26, 34, 20, { kind: "fin", wall: [0.16, 0.18, 0.26], lit: true, windowCol: WIN_WARM, floor: 5 });
      building(K(0.43), 1, 48, 28, 28, 22, { kind: "twin", wall: [0.15, 0.17, 0.24], lit: true, windowCol: WIN_EMI, floor: 5 });
      // Was place gap 30 / w 46 → near face ~7 m into run-off.
      place(K(0.44), 1, 48, [36, 3.2, 8], [1.0, 0.84, 0.48]);
      // Lit crown highlights on Radisson towers
      {
        const rA = anchor(K(0.44), 1, 42 + 18);
        addBox(out, vadd(rA.c, rA.u, 50), [38, 7, 28], WIN_WARM, [rA.r, rA.u, rA.t]);
      }

      // More light towers along S2 sector + marina — each with a light pool
      for (let i = 0; i < 8; i++) {
        const side = (i % 2) ? 1 : -1;
        const tk = K(0.42 + i * 0.007);
        tower(tk, side, 18, 4, 32, { col: DARK, seg: 4, cap: true, capCol: FLOOD_HEAD });
        const pa = anchor(tk, side, 18);
        addCyl(out, vadd(pa.c, pa.u, 0.1), 8, 0.25, POOL, 10, [pa.r, pa.u, pa.t]);
        addCyl(out, vadd(pa.c, pa.u, 0.04), 14, 0.10, POOL_SOFT, 10, [pa.r, pa.u, pa.t]);
      }
      // Marina-side light towers: fewer + further out (f67 camera corridor).
      for (let i = 0; i < 3; i++) {
        const tk = K(0.57 + i * 0.014);
        tower(tk, 1, 28, 4, 30, { col: DARK, seg: 4, cap: true, capCol: FLOOD_HEAD });
        const pa = anchor(tk, 1, 28);
        addCyl(out, vadd(pa.c, pa.u, 0.1), 8, 0.25, POOL, 10, [pa.r, pa.u, pa.t]);
      }

      for (let i = 0; i < 6; i++) {
        const k = K(0.59 + i * 0.026);
        const a = anchor(k, 1, 46 + (i % 2) * 10);
        const off = ((i % 3) - 1) * 10;
        const hc = vadd(a.c, a.t, off);
        addBox(out, vadd(hc, a.u, 1.0), [3.2, 1.8, 8], [0.90, 0.91, 0.93], [a.r, a.u, a.t]);
        seat.cyl(out, vadd(hc, a.u, 1.9), 0.14, 9, [0.84, 0.85, 0.88], 4, [a.r, a.u, a.t]);
        // Amber deck raised off the hull underside (was coplanar at u+0.3).
        addBox(out, vadd(hc, a.u, 0.55), [3.4, 0.22, 8.2], LED_AMBER, [a.r, a.u, a.t]);
      }

      {
        const fingers = 8;
        for (let i = 0; i < fingers; i++) {
          const s = 0.53 + i * ((0.76 - 0.53) / (fingers - 1));
          const a = anchor(K(s), 1, 24);
          const b = [a.r, a.u, a.t];
          const len = 16 + hash(i * 5 + 900) * 8;
          addBox(out, vadd(vadd(a.c, a.r, len / 2), a.u, 0.35), [len, 0.5, 2.0],
            [0.30, 0.28, 0.24], b);
          for (const fs of [-1, 1]) {
            const alongF = 5 + hash(i * 11 + (fs > 0 ? 40 : 80)) * (len - 8);
            const hc = vadd(vadd(a.c, a.r, alongF), a.t, fs * 2.6);
            addBox(out, vadd(hc, a.u, 0.55), [1.4, 0.8, 3.8], [0.88, 0.90, 0.93], b);
          }
        }
        // Far outer yachts dropped — their thin masts read as unsupported over
        // the water shelf (ground-audit) and the basin modelGroup already sells
        // the marina.
      }

      // PALMS — using forestEdge() for sections near barriers so canopies
      // never clip through fence/wall geometry.
      // Bare palm() calls only where dist is safely large (20m+).
      // Marina-facing palm avenue — stop before hotel approach (was 0.74; palms
      // clipped pavilion/hotel geometry and raised severe clip spots).
      // forestEdge() is not used here: with pineFrac 0 its non-pine branch is the
      // broadleaf tree() cone (the "pines in the desert" of the survey, 49 guard
      // drops). palm() through along() keeps the avenue desert-true.
      along(0.50, 0.66, 14, (k) => {
        palm(k, 1, 22 + hash(k * 3.1) * 4, 8 + hash(k * 5.3) * 3, [0.25, 0.55, 0.20]);
      });
      // Marsa curve palms — end before the hotel gridshell at 0.88.
      along(0.78, 0.84, 14, (k) => {
        palm(k, -1, 16 + hash(k * 2.7) * 4, 9 + hash(k * 4.9) * 4, [0.27, 0.57, 0.22]);
      });
      // pit straight palms at safe distance (20m+) — no clipping risk
      for (let i = 0; i < 14; i++) {
        const side = (i % 2) ? 1 : -1;
        palm(K(0.0 + i * 0.010), side, 20 + hash(i * 9) * 6, 9 + hash(i * 7) * 2, [0.26, 0.56, 0.21]);
      }
      // pit-entry chicane palms at safe distance
      for (let i = 0; i < 12; i++) {
        const side = (i % 2) ? 1 : -1;
        palm(K(0.92 + i * 0.007), side, 20 + hash(i * 7) * 6, 8 + hash(i * 5) * 2, [0.26, 0.55, 0.20]);
      }
      // Palm avenue far side (well back from track)
      for (let i = 0; i < 18; i++) {
        const s = 0.0 + (i / 18) * 0.15;
        palm(K(s), (i % 2) ? 1 : -1, 22 + hash(i * 17) * 12, 11 + hash(i * 7) * 3, [0.25, 0.55, 0.20]);
      }
      for (let i = 0; i < 14; i++) {
        const s = 0.85 + (i / 14) * 0.12;
        palm(K(s), (i % 2) ? 1 : -1, 22 + hash(i * 23) * 12, 11 + hash(i * 11) * 3, [0.25, 0.55, 0.20]);
      }

      fence(0.03, 0.30, -1, 4.5, 4.5, [0.42, 0.45, 0.50]);
      fence(0.50, 0.86, 1, 4.5, 4.5, [0.42, 0.45, 0.50]);
      fence(0.30, 0.48, -1, 4.5, 4.0, [0.42, 0.45, 0.50]);
      recordBarrier(0.03, 0.30, -1, 4.5);
      recordBarrier(0.50, 0.86, 1, 4.5);
      recordBarrier(0.30, 0.48, -1, 4.5);
      // The concrete wall the fence stands on, at the line recorded above (same driving limit).
      wall(0.20, 0.30, -1, 4.5, 1.0, [0.80, 0.82, 0.86], 0.4, 0, WRAPS);
      wall(0.51, 0.60, 1, 4.5, 1.0, [0.80, 0.82, 0.86], 0.4, 0, WRAPS);
      // Pit-wall (solid concrete) along the start/finish straight, pit side
      wall(sl(0.985), sl(0.07), 1, 3.0, 1.1, [0.80, 0.82, 0.86], 0.6, 0, WRAPS);
      // Yas Marina's run-off is asphalt painted in red / white bands. Per-corner
      // aprons at T1 (L), T6 (L), T9 exit (L) and T12 (R); the outside is +1 for a left,
      // -1 for a right. Each band is its own draped patch laid end to end with 1 m
      // overlap (the COTA recipe). Paint only: the driving limit is the barrier.
      // Bounded visual estimates: widths and lengths are not surveyed.
      {
        const dsA = api.ds, nA = api.n;
        const bands = [[0.72, 0.14, 0.14], [0.90, 0.90, 0.92]];
        const bl = Math.max(1, Math.round(10 / dsA)) * dsA;
        // [turn, side, depth m, bands, lap offset from the apex]; T9 is 2.8 m deep: the recorded barrier and
        // fence stand at 4.5 m there (recordBarrier 0.50-0.86, side +1).
        for (const [t, side, depth, nb, off] of [[1, 1, 12, 8, 0], [6, 1, 10, 8, 0], [9, 1, 2.8, 6, 0.0285], [12, -1, 10, 6, 0]]) {
          const c = sl(api.def.turns[t - 1] + off);
          for (let i = 0; i < nb; i++)
            groundPatch(K(c + (-bl * nb / 2 + bl * (i + 0.5)) / (dsA * nA)), side, 1.5, [depth, 0.16, bl + 1],
              bands[i % 2], { id: `abudhabi-t${t}-runoff-${i}`, samples: 4 });
        }
      }
      // Armco guardrails on the open runoff edges
      guardrail(0.05, 0.18, -1, 6, [0.75, 0.77, 0.80]);
      guardrail(0.32, 0.42, 1, 6, [0.75, 0.77, 0.80]);
      guardrail(0.90, 0.99, -1, 6, [0.75, 0.77, 0.80]);
      sponsorHoarding(0.33, 0.41, 1, 6.16, RAIL_ADS);
      sponsorHoarding(0.902, 0.944, -1, 6.06, RAIL_ADS);   // bare rail through the tight bend: a 12 m board would stick out past it
      sponsorHoarding(0.957, 0.985, -1, 6, RAIL_ADS);
      // Tyre-wall stacks at the tight corner exits, keyed off def.turns[] (racing frame, via sl()).
      // +k is a LEFT turn, whose outside is the right (+1).
      const TW_T5 = api.def.turns[4] - 0.0035;                    // north hairpin T5 (left), wall centred 18 m before the apex
      const TW_T16 = api.def.turns[15];                           // final corner T16 (right)
      tyreWall(sl(TW_T5 - 0.02), sl(TW_T5 + 0.02), 1, 5, LED_TEAL);   // T5 is a left: the outside is +1
      // inside of the curve: caps overlap at R_in ~34 m, so only the straights either side
      tyreWall(sl(TW_T5 - 0.028), sl(TW_T5 - 0.015), -1, 5, LED_AMBER);
      tyreWall(sl(TW_T5 + 0.015), sl(TW_T5 + 0.028), -1, 5, LED_AMBER);
      tyreWall(sl(TW_T16 - 0.011), sl(TW_T16 + 0.022), -1, 5, LED_MAG);   // T16 is a right: the outside is -1
      tyreWall(sl(0.05), sl(0.085), -1, 5, LED_TEAL);
      // Marshal posts (orange roof + flag pole) spaced around the lap.
      // Skip 0.60–0.72 (marina camera corridor) — a post at gap 7 filled f67.
      for (let i = 0; i < 14; i++) {
        const s = i / 14;
        if (s > 0.60 && s < 0.72) continue;
        marshalPost(K(s), (i % 2) ? 1 : -1, 7);
      }

      {
        const ad = [LED_TEAL, LED_MAG, LED_AMBER, WIN];
        for (let i = 0; i < 12; i++) {
          const s = i / 12;
          // Skip marina approach billboards that sat at gap 11 in the f67 frame.
          if (s > 0.58 && s < 0.74) continue;
          const side = (i % 2) ? -1 : 1;
          billboard(K(s + 0.015), side, 14, 15, 8, ad[i % ad.length]);
        }
      }

      {
        // Long terrain-conforming paddock apron.
        groundPatch(R(0.045), 1, 20, [74, 0.45, 68], PAVED,
          { id: "yas-paddock-apron", samples: 10 });
        // team motorhome row (modern two-storey lit hospitality units) — was 3
        // stacked raw boxes per unit; now the purpose-built motorhome() model
        // (slide-out awning, window ribbon, livery accent stripe).
        for (let i = 0; i < 10; i++) {
          const k = R(0.005 + i * 0.010 + (i >= 4 ? 0.010 : 0));   // skip the tunnel portal at 0.045
          const wc = (i % 2) ? WIN : WIN_WARM;
          motorhome(k, 1, 36, 14, 8.5, 17, { window: wc, wall: [0.86, 0.87, 0.90],
            accent: (i % 2) ? [0.75, 0.10, 0.10] : [0.10, 0.30, 0.72] });
        }
        // pit-lane back wall + garage roof line (more prominent)
        for (let i = 0; i < 7; i++) {
          place(R(0.006 + i * 0.011), 1, 22, [11, 9, 30], [0.24, 0.25, 0.30]);
          // Gap 23.2 / deeper 0.25: separates from the gap-12 pit fascia (flatCoplanar).
          place(R(0.006 + i * 0.011), 1, 23.2, [11.4, 1.4, 30.4], [1.0, 0.95, 0.80], 0.25);
        }
        // Paddock floodlight masts
        for (let i = 0; i < 7; i++) {
          const tk = R(0.010 + i * 0.010 + (i >= 4 ? 0.010 : 0));
          tower(tk, 1, 50, 5, 32, { col: DARK, seg: 4, cap: true, capCol: FLOOD_HEAD });
        }
      }

      // Five static red boxes hung here at K(0.0) as the start lights until
      // 2026-10-04: lit through green running, and left floating once the
      // start gantry moved to the line. js/race/start-lights.js lights the
      // gantry's own lamps with the countdown instead.
      // a second photo/scoring gantry just before T1
      gantry(sl(0.035), 9, DARK);

      {
        const k = R(HP);
        const a = anchor(k, 1, 36);
        out._mat = MAT.CONCRETE;
        addFrustum(out, a.c, 14, 9, 40, [0.12, 0.13, 0.18], 10, [a.r, a.u, a.t]);
        out._mat = MAT.GLASS;
        // Glazed observation deck — bright emissive lit glass at night
        addBox(out, vadd(a.c, a.u, 22), [30, 8, 12], WIN_EMI, [a.r, a.u, a.t]);
        out._mat = 0;
        // Lit crown beacon
        addBox(out, vadd(a.c, a.u, 42), [10, 5, 10], FLOOD, [a.r, a.u, a.t]);
        addBox(out, vadd(a.c, a.u, 46.5), [4, 4, 4], LED_TEAL, [a.r, a.u, a.t]);   // on the beacon (top 44.5), not 0.5 m over it
        // Ground light pool at tower base
        addCyl(out, vadd(a.c, a.u, 0.10), 14, 0.20, POOL_SOFT, 10, [a.r, a.u, a.t]);
      }

      for (const [s, side] of [[sl(0.0), -1], [sl(HP), -1], [sl(HP), 1], [0.70, 1], [0.78, -1]]) {
        const a = anchor(K(s), side, 18);
        // Screen frame — sits atop the grandstand at ~8m height
        addBox(out, vadd(a.c, a.u, 8), [20, 10, 1.5], WIN_EMI, [a.r, a.u, a.t]);
        // Bright screen face
        addBox(out, vadd(vadd(a.c, a.u, 8), a.r, side * 0.8), [17, 8, 0.7], LED_TEAL, [a.r, a.u, a.t]);
      }

      hedge(0.10, 0.18, -1, 12, 2.2, [0.16, 0.22, 0.14]);
      // Leave breaks in the marina hedge at the two tight inside bends,
      // where a continuous row of 20 m-offset hedge segments folds onto itself.
      for (const [start, end] of [[0.64, 0.647], [0.655, 0.670], [0.679, 0.72]])
        hedge(start, end, 1, 20, 2.0, [0.16, 0.22, 0.14]);
      // low shrub clusters at safe distances
      for (let i = 0; i < 16; i++) {
        const s = i / 16;
        bush(K(s), (i % 2) ? 1 : -1, 12 + hash(i * 13) * 6, [0.15, 0.21, 0.13]);
      }
      // palm clusters at corner apex (strategic placement, safe distance)
      for (const s of [0.05, 0.18, 0.42, 0.55, 0.78, 0.95]) {
        for (let j = 0; j < 3; j++)
          palm(K(s + j * 0.005), (s < 0.5) ? -1 : 1, 18 + j * 2.5, 7 + hash(j * 3) * 4, [0.26, 0.56, 0.21]);
      }

      {
        // hero mega-yacht at marina mouth (s ~0.66)
        const k = K(0.66);
        const a = anchor(k, 1, 32);
        const hc = vadd(a.c, a.u, 2.8);
        // hull
        addBox(out, hc, [10, 5.5, 38], [0.96, 0.97, 0.98], [a.r, a.u, a.t]);
        // superstructure
        addBox(out, vadd(hc, a.u, 4.5), [8, 4.5, 25], [0.91, 0.92, 0.95], [a.r, a.u, a.t]);
        // bridge deck windows (lit)
        addBox(out, vadd(hc, a.u, 8), [6, 3.2, 14], [0.75, 0.82, 0.95], [a.r, a.u, a.t]);
        seat.cyl(out, vadd(hc, a.u, 9.6), 0.28, 16, [0.87, 0.88, 0.92], 4, [a.r, a.u, a.t]);
        // water reflection highlight
        addBox(out, vadd(hc, a.u, 0.6), [11, 0.5, 40], [1.0, 0.86, 0.50], [a.r, a.u, a.t]);
        // deck lighting accent
        addBox(out, vadd(hc, a.u, 5.5), [2.4, 0.6, 8], [0.85, 0.85, 0.88], [a.r, a.u, a.t]);
        // Pavilion tents dropped: gap-19 set sat in the f58 run-off; the gap-38
        // set still clipped forestEdge palms (severe spots 0.68/0.71).
        out._mat = MAT.WOOD;
        // jetty fingers — deck raised so the slab is not buried in the water
        // shelf (ground-audit buried the u+0.02 / u+0 pair).
        for (let i = 0; i < 4; i++) {
          const jk = anchor(K(0.55 + i * 0.028), 1, 16);
          addBox(out, vadd(jk.c, jk.u, 0.22), [2.5, 0.55, 24], [0.32, 0.30, 0.28], [jk.r, jk.u, jk.t]);
          addBox(out, vadd(jk.c, jk.u, 0.55), [1.0, 0.25, 22], [0.95, 0.82, 0.55], [jk.r, jk.u, jk.t]);
        }
        out._mat = 0;
      }

      {
        // Mid-field and far dune horizon. These were 15 backdrop() boxes — flat
        // brown slabs with hard edges and 9 guard drops; mountain() gives the same
        // low sand-coloured mass with a sloped, rounded profile. Skip the marina
        // corridor (0.52-0.74) so water + hotel glow read.
        const dune = (k, side, gap, w, h, col, seed) => {
          const a = anchor(k, side, gap);
          mountain(a.c[0], a.c[2], pyMin, w, h,
                   { seg: 7, seed, rough: 0.10, forest: col, rock: col, snowline: 2 });
        };
        const midSlots = [0.04, 0.12, 0.20, 0.28, 0.36, 0.44,
                          0.78, 0.86, 0.94];
        for (let i = 0; i < midSlots.length; i++) {
          const h = hash(i * 11 + 250);
          dune(K(midSlots[i]), (i % 2) ? 1 : -1, 200 + h * 80, 220 + h * 120, 10 + h * 10,
               [0.74, 0.62, 0.44], i * 19 + 250);
        }
        const farSlots = [0.06, 0.18, 0.30, 0.42, 0.80, 0.92];
        for (let i = 0; i < farSlots.length; i++) {
          const h = hash(i * 13 + 430);
          dune(K(farSlots[i]), (i % 2) ? 1 : -1, 340 + h * 100, 280 + h * 160, 14 + h * 12,
               [0.62, 0.51, 0.36], i * 23 + 430);
        }
      }

      const coasterLoop = (k, side, gap) => {
        const a = anchor(k, side, gap), b = [a.r, a.u, a.t];
        out._mat = MAT.METAL;
        const R = 24, base = vadd(a.c, a.u, 2);
        let prev = null, prevTh = 0;
        for (let i = 0; i <= 26; i++) {
          const th = i / 26 * Math.PI * 2;
          const p = vadd(vadd(base, a.r, Math.sin(th) * R), a.u, R - Math.cos(th) * R);
          if (prev) {
            const mid = [(prev[0] + p[0]) / 2, (prev[1] + p[1]) / 2, (prev[2] + p[2]) / 2];
            // Rail segment ROTATED onto the chord it spans. An axis-aligned
            // 1.3x1.5 box covered only a fraction of the 5.8 m step between ring
            // points, so the loop was 26 disconnected beads with 4 m of air
            // between them — each one unsupported, and the ring never read as
            // continuous rail. Chord components live in the (right, up) plane.
            const dr = R * (Math.sin(th) - Math.sin(prevTh));
            const du = R * (Math.cos(prevTh) - Math.cos(th));
            const len = Math.hypot(dr, du) || 1;
            const dir = [(a.r[0] * dr + a.u[0] * du) / len, (a.r[1] * dr + a.u[1] * du) / len,
                         (a.r[2] * dr + a.u[2] * du) / len];
            const nrm = [(a.u[0] * dr - a.r[0] * du) / len, (a.u[1] * dr - a.r[1] * du) / len,
                         (a.u[2] * dr - a.r[2] * du) / len];
            addBox(out, mid, [len + 0.3, 1.3, 1.6], FERRARI, [dir, nrm, a.t]);
          }
          prev = p; prevTh = th;
        }
        // rising launch ramp feeding the loop
        for (let i = 0; i < 12; i++) {
          const t = i / 11;
          const c = vadd(vadd(base, a.t, -34 + t * 28), a.u, t * t * 22);
          addBox(out, c, [1.5, 1.3, 3.2], FERRARI, b);
          if (i % 3 === 0) seat.cyl(out, [c[0], a.c[1], c[2]], 0.45, c[1] - a.c[1], [0.70, 0.70, 0.72], 5, b);
        }
        for (const dr of [-R, R])
          seat.cyl(out, vadd(vadd(a.c, a.r, dr), a.t, 1.2), 0.6, R + 2, [0.70, 0.70, 0.72], 6, b);
        out._mat = 0;
      };
      coasterLoop(K(0.185), 1, 58);

      // ── Etihad Arena — low domed entertainment arena ────────────────────
      const arena = (k, side, gap) => {
        const a = anchor(k, side, gap), b = [a.r, a.u, a.t];
        out._mat = MAT.METAL;
        addFrustum(out, a.c, 34, 30, 14, [0.20, 0.22, 0.30], 16, b);                     // drum
        out._mat = MAT.GLASS;
        addBox(out, vadd(a.c, a.u, 6), [70, 3, 62], WIN_WARM, b);                        // lit facade band
        out._mat = MAT.METAL;
        addFrustum(out, vadd(a.c, a.u, 14), 30, 11, 10, [0.24, 0.26, 0.34], 16, b);      // dome shoulder
        addCone(out, vadd(a.c, a.u, 24), 12, 6, [0.26, 0.28, 0.36], 16, b);              // dome cap
        out._mat = 0;
        addBox(out, vadd(a.c, a.u, 30), [3, 3, 3], LED_TEAL, b);                         // beacon
      };
      arena(K(0.52), 1, 110);

      ferrisWheel(K(0.20), 1, 150, 34);
    };
