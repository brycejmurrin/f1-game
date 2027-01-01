/* Apex 26 — QATAR scenery (data only), split out of js/circuits/qatar.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["qatar"] =
  function (api) {
      const { K, lapBounds, out, MAT, n, pyMin, night, hash, vadd, every,
        place, anchor, addBox, addCyl, addFrustum, addPrism, addPyramid, seat,
        palm, building, fence, wall, mountain, guardrail, tyreWall,
        billboard, marshalPost, gantry, tower, bush, along,
        modelGroup, groundPatch, floodMast, floodMastRing, circuitKit,
        bankedKerbStrip, sponsorHoarding, bleacher, acacia,
        spectatorHill, terrainYAt, onTrack } = api;

      // sl(f) lands at RACING frac f (the brands_hatch idiom): this file's s = 0
      // is the scenery origin (sceneryStartFrac 0.80), not the start line.
      // 1 - def._sceneryShift at the 4 dp brands_hatch uses.
      const SL = CircuitKit.startFrac(api.def);
      const sl = (f) => (f + SL) % 1;
      // Pit straight sides. The engine's pit complex (garages, pit wall) takes
      // def.pit.side +1, the RIGHT: the FIA 2025 pit-lane drawing puts the lane
      // and F1 garages on the inside of T16, the infield of this clockwise lap.
      // This file had the paddock on the left and the main stand on the right;
      // mirrored as mexico / paul_ricard (DEFECT-LEDGER "paul_ricard — FIXED").
      const pitSide = SceneryGuards.pitSide(api.track), STAND = -pitSide;

      if (circuitKit) {
        circuitKit.hospitality({
          id: "kit:qatar:hospitality", frac: sl(0.86), side: pitSide, gap: 85,
          size: [18, 9, 34], modules: 4, required: true,
        });
        circuitKit.serviceCompound({
          id: "kit:qatar:paddock-service", frac: sl(0.895), side: pitSide, gap: 72,
          size: [24, 7, 42], vehicles: 8, required: true,
        });
        circuitKit.recoveryBay({
          id: "kit:qatar:recovery-bay", frac: sl(0.845), side: pitSide, gap: 58,
          size: [16, 6, 20], required: true,
        });
        circuitKit.marshalShelter({
          id: "kit:qatar:marshal-shelter", frac: 0.76, side: 1, gap: 30,
          size: [6, 3, 5], required: true,
        });
      }

      const DUNE   = [0.76, 0.64, 0.46], DUNE_N = [0.56, 0.48, 0.36];
      const SAND   = [0.64, 0.52, 0.36], SAND_D = [0.45, 0.36, 0.24];
      const STEEL  = [0.13, 0.13, 0.16];
      const FLOOD  = night ? [1.22, 1.28, 1.40] : [0.96, 1.00, 1.06];
      const LAMP   = night ? [1.08, 1.12, 1.20] : [0.88, 0.90, 0.94];
      const WIN_WARM = [0.88, 0.72, 0.32];
      const WIN_COOL = [0.52, 0.68, 0.88];
      const FROND  = [0.12, 0.28, 0.12];
      const GRASS  = [0.20, 0.42, 0.22];
      const WHITE  = [0.94, 0.94, 0.92];
      const AD = [
        [0.85, 0.18, 0.16], [0.16, 0.36, 0.72], [0.92, 0.74, 0.14],
        [0.10, 0.62, 0.42], [0.90, 0.90, 0.88], [0.62, 0.18, 0.55],
      ];

      const arabicSign = (k, side, gap, w, h, ink, panel) => {
        const a = anchor(k, side, gap), b = [a.r, a.u, a.t];
        if (typeof api.onTrack === "function" && api.onTrack(a.c[0], a.c[2], 3)) return;
        const lift = h * 0.5 + 2.2;
        const c = vadd(a.c, a.u, lift);
        // Board + posts
        addBox(out, c, [0.22, h, w], panel, b);
        for (const dz of [-w * 0.4, w * 0.4])
          addCyl(out, vadd(a.c, a.t, dz), 0.16, lift - h * 0.4, STEEL, 4, b);
        // Emboss the strokes directly in the solid board. Its face at
        // 0.11 m closes the unneeded back of each shallow relief.
        const face = vadd(c, a.r, -side * 0.109);
        const plane = [a.u, a.r.map(v => -side * v), a.t];
        const stroke = (dz, dy, len, tall) => {
          const centre = vadd(vadd(face, a.t, dz * w), a.u, dy * h);
          addPyramid(out, centre, [h * tall, 0.08, w * len], ink, plane);
        };
        stroke(0, -0.10, 0.86, 0.11);
        const asc = [0.40, 0.26, 0.05, -0.22, -0.36];
        for (let i = 0; i < asc.length; i++) {
          const tall = Math.min(0.53, 0.30 + hash(k * 3.1 + i * 7.7) * 0.34);
          stroke(asc[i], tall * 0.5 - 0.04, 0.035, tall);
        }
        for (const [dz, dy] of [[0.33, 0.24], [0.12, 0.26], [-0.05, -0.28], [-0.30, 0.22]])
          stroke(dz, dy, 0.030, 0.09);
      };
      const qatarStand = (id, s, side, gap, len, shell, crowd, required, main) => {
        const depth = 15, h = 18;
        const a = anchor(K(s), side, gap + depth / 2), b = [a.r, a.u, a.t];
        return modelGroup(id, {
          center: vadd(a.c, a.u, (h + 1) / 2),
          size: [depth + 4, h + 1, len + 2],
          basis: b,
        }, (stage) => {
          if (main) {
            // Five covered modules along the pit straight. Broad stepped banks
            // and contrasting access aisles carry the seating at racing speed.
            const at = (x, y, z) => vadd(vadd(vadd(a.c, a.r, x), a.u, y), a.t, z);
            const maroon = [0.52, 0.06, 0.18];
            addBox(stage, at(0, 2, 0), [depth, 4, len], shell, b);
            for (const z of [-18, 18]) {
              addBox(stage, at(7.48, 1.92, z), [0.34, 2.62, 31.6], STEEL, b);
            }
            for (let i = 0; i < 4; i++) {
              const back = -7.35 + i * 0.1, edge = 6.8 - i * 3.1;
              addBox(stage, at((edge + back) / 2, 5.25 + i * 2.5, 0),
                [edge - back, 2.5, len - 1.2 - i * 0.3], i % 2 ? maroon : crowd, b);
              addPrism(stage, at(edge - 0.02, 6.12 + i * 2.5, 0),
                [0.36, 0.18, len - 2.6], shell, [a.u, a.r, a.t]);
            }
            const pitch = Math.hypot(3.1, 2.5);
            const run = a.r.map((v, j) => (3.1 * v - 2.5 * a.u[j]) / pitch);
            const normal = a.u.map((v, j) => (3.1 * v + 2.5 * a.r[j]) / pitch);
            for (const z of [-30, -10, 10, 30]) {
              addBox(stage, at(2.15, 10.31, z), [3 * pitch + 0.5, 0.32, 1.55],
                WHITE, [run, normal, a.t]);
            }
            // Roof edge and triangular brackets over the existing supports.
            addBox(stage, at(7.86, 17.63, 0), [1.36, 0.38, len], maroon, b);
            for (const z of [-len * 0.42, len * 0.42]) {
              addPrism(stage, at(-1.5, 17.7, z), [11, 2.6, 0.48], STEEL,
                [a.r, a.u.map((v, j) => -v - 2 * a.r[j]), a.t]);
            }
          } else {
            addBox(stage, vadd(a.c, a.u, h * 0.28), [depth, h * 0.56, len], shell, b);
            addBox(stage, vadd(vadd(a.c, a.u, h * 0.62), a.r, -side * (depth * 0.34 + 0.06)),
              [depth * 0.32, h * 0.48, len * 0.94], crowd, b);
          }
          addBox(stage, vadd(a.c, a.u, h), [depth + 3, 0.7, len + 1.5], WHITE, b);
          addBox(stage,
            vadd(vadd(a.c, a.u, h * 0.96), a.r, -side * (depth * 0.52)),
            [0.25, 0.45, len * 0.90], FLOOD, b);
          for (const dz of [-len * 0.42, len * 0.42]) {
            addBox(stage,
              vadd(vadd(vadd(a.c, a.u, h * 0.5), a.r, side * depth * 0.45), a.t, dz),
              [0.55, h, 0.55], STEEL, b);
          }
        }, { required: !!required });
      };
      const SHELL_SANDSTONE = [0.58, 0.55, 0.50];
      const SHELL_STEEL     = [0.44, 0.45, 0.50];
      const SHELL_CONCRETE  = [0.51, 0.52, 0.53];

      (function duneRing() {
        const { cx, cz, radius: rad } = lapBounds();
        for (const [extra, wMin, hMin, count, sand, dark] of [
          [200, 140, 4,  22, SAND,   SAND_D],
          [360, 200, 7,  16, DUNE,   DUNE_N],
        ]) {
          const ring = rad + extra;
          for (let i = 0; i < count; i++) {
            const a  = i / count * 6.2832 + hash(i * 3 + extra) * 0.18;
            const hf = hash(i * 7 + extra);
            const rr = ring + (hash(i * 5 + extra) - 0.5) * extra * 0.5;
            const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
            const gy = (typeof terrainYAt === "function" && terrainYAt(x, z));   // raw on purpose: past the ribbon; a miss keeps pyMin (38 misses, #7874)
            const baseY = (gy != null && Number.isFinite(gy)) ? gy - 0.5 : pyMin;
            mountain(x, z, baseY,
                     wMin + hf * wMin * 0.9, hMin + hf * hMin * 0.5,
                     { seg: 6, seed: i * 4 + extra, rough: 0.32, snowline: 1.4,
                       forest: sand, rock: dark, snow: dark });
          }
        }
      })();

      // Musco-style ring: engine floodMast pools are fixed 7.5 m boxes on a
      // single anchor height, so on any relief their tops bury (ground-audit
      // attributed 146 of qatar's 163 buried to those pools). pool:false keeps
      // the cool-white banks + registered night lights; a few S/F groundPatch
      // washes seat on the ribbon instead of a full-lap wash ring (overlapping
      // washes coplanared). Densify the S/F ring (survey ask) without calling
      // blockAt from this closure — floodMast's own keep-out is engine.
      // Sources: wikipedia.org/wiki/Lusail_International_Circuit (Musco since
      // 2007; LED retrofit 2021); oversteer48.com/lusail-international-circuit-layout/
      const MAST_H = 46, MAST_H_SF = 50;
      floodMastRing(80, { h: MAST_H, dist: 34, cool: true, pool: false });
      // Start/finish densification: ~every 55 m along the pit straight.
      along(sl(0.89), sl(0.09), 55, (k) => {
        floodMast(k, pitSide, 36, { h: MAST_H_SF, cool: true, pool: false });
        floodMast(k, STAND, 36, { h: MAST_H_SF, cool: true, pool: false });
      });

      // The brief calls for "bold red-white sawtooth kerbs at every apex" and
      // `bankZones` above already lists the 7 real cambered apexes — it was
      // imported (see destructure) but never called. ±25 m window each side,
      // both track edges, kerb-only (no SAFER rail: the fence/guardrail/
      // tyreWall calls elsewhere already dress the runoff at these fracs).
      if (typeof bankedKerbStrip === "function") {
        const APEX = [0.0415, 0.1914, 0.4199, 0.4636, 0.6217, 0.7404, 0.8487]; // = bankZones[].frac
        const KERB_HALF = 25 / 5400; // ±25 m in lap-fraction terms (lengthKm 5.4)
        const KERB_R = [0.85, 0.15, 0.15], KERB_W = [0.92, 0.92, 0.90];
        for (const f of APEX) {
          for (const side of [-1, 1]) {
            bankedKerbStrip(f - KERB_HALF, f + KERB_HALF, side,
              { safer: false, kerbRed: KERB_R, kerbWht: KERB_W });
          }
        }
      }

      // Record-length pit building: Guinness 402.1 m / 50 garages (Ashghal /
      // Visit Qatar / Tilke). Race-control tower on the aft (pit-entry) end;
      // Paddock Club roof terrace along the upper deck. Sources:
      // https://tilke.de/portfolio/lusail-race-track-qatar/
      // https://www.qatar-tribune.com/article/86488/front/ashghal-sets-guinness-world-record-for-longest-motorsport-pitlane-building-at-lusail-intl-circuit
      // https://visitqatar.com/intl-en/things-to-do/adventure-sports/sports-venues/lusail-international-circuit
      //
      // THE PIT-STRAIGHT FRONTAGE IS RE-KEYED THROUGH sl() (the brands_hatch
      // idiom). This file's s = 0 is the scenery origin (sceneryStartFrac 0.80),
      // not the start line — bankZones' 0.0415 apex is a corner in this frame —
      // so K(0.00) stood the 402 m slab at engine frac ~0.695, in the T12-T14
      // complex, 0.3 of a lap from the engine pit lane (0.94-0.04, pit side) and
      // the start gantry. sl(f) lands at engine frac f: the slab, offices,
      // halls, pit wall, timing mast, media centre and the main stand opposite
      // now stand on the real pit straight. The villas, kits, S/F masts,
      // straight ads and the T1 block are sl()-keyed too (2026-10 review F2);
      // the mid-lap tables below keep their authoring frame.
      (function pitSlab() {
        // BEHIND the engine pit complex (TrackPit), which owns the lane and the
        // bays: its keep-out reaches 30.1 m past the road edge along the row
        // (measured), and at the old 10.5 m gap the slab stood in it and was
        // superseded whole. 40 m = 30.1 + half the 18 m footprint + a shoulder.
        const a = anchor(K(sl(0.00)), pitSide, 40), b = [a.r, a.u, a.t];
        const PIT_LEN = 402; // Guinness: 402.1 m — nearest whole metre
        const PIT_H = 12;
        const c = vadd(a.c, a.u, PIT_H * 0.55);
        // Emit body is factored out so `{ required: true }` stays within the
        // contract test's 2200-char window of the pit-slab modelGroup call
        // (do not put that id string in this comment — indexOf would match here).
        const emitPit = (stage) => {
          addBox(stage, vadd(a.c, a.u, 5.5), [16, 11, PIT_LEN], WHITE, b);
          // Tilke's stepped first floor between two white slab edges.
          // https://tilke.de/projects/lusail-race-track-qatar/
          const outward = a.r.map(v => -pitSide * v);
          const front = (h, offset) => vadd(vadd(a.c, a.u, h), a.r, -pitSide * offset);
          addBox(stage, front(10.1, 8.14), [1.54, 0.72, PIT_LEN - 1], WHITE, b);
          addBox(stage, front(5.7, 8.14), [1.4, 0.5, PIT_LEN - 2], WHITE, b);
          addBox(stage, front(7.85, 8.08), [0.28, 3.6, PIT_LEN - 4], [0.24, 0.32, 0.40], b);
          addBox(stage, vadd(a.c, a.u, 11.4), [17.2, 0.7, PIT_LEN + 1], WHITE, b);
          // Carry the terrace out to its trackside balustrade.
          addBox(stage, front(11.95, 1.25), [14.1, 0.5, PIT_LEN * 0.70], [0.88, 0.88, 0.86], b);
          const maroon = [0.50, 0.06, 0.20];
          const railLen = PIT_LEN * 0.68;
          addBox(stage, front(12.7, 8.15), [0.18, 1.0, railLen], WIN_COOL, b);
          addBox(stage, front(13.28, 8.15), [0.34, 0.2, railLen + 0.6], maroon, b);
          for (let j = -7; j <= 7; j++) {
            addBox(stage, vadd(front(12.73, 8.15), a.t, j * railLen / 14),
              [0.28, 1.14, 0.38], STEEL, b);
          }
          for (let i = -2; i <= 2; i++) {
            // Projecting bays line up with the rooftop suites. Recess the
            // glazing behind the white dividers on the track-facing side.
            const dz = i * 70;
            addBox(stage, vadd(front(7.84, 8.27), a.t, dz), [0.94, 3.8, 31], WIN_COOL, b);
            // Folded sun fins. Their open backs sit in the suite face at 8.74 m.
            for (const rib of [-7.75, 0, 7.75]) {
              addPrism(stage, vadd(front(7.83, 8.72), a.t, dz + rib),
                [0.54, 0.14, 3.76], WHITE, [a.t, outward, a.u]);
            }
            const pod = vadd(vadd(a.c, a.u, 13.5), a.t, dz);
            addBox(stage, pod, [9, 3.0, 14], WHITE, b);
            addBox(stage, vadd(pod, a.u, 0.1), [9.24, 2, 14.24], WIN_WARM, b);
            // Paired frames span both long faces. The canopy projects over
            // the trackside balcony and carries a narrow maroon fascia.
            for (const rib of [-2.3, 2.3]) {
              addBox(stage, vadd(vadd(pod, a.t, rib), a.u, 0.1), [9.5, 2.18, 0.38], STEEL, b);
            }
            addBox(stage, vadd(front(15.15, 0.55), a.t, dz), [11.2, 0.42, 16], WHITE, b);
            addBox(stage, vadd(front(15.02, 6.15), a.t, dz), [0.16, 0.32, 16.14], maroon, b);
          }
          // Race-control tower — Tilke: "on the southern end". Placed at the
          // pit-entry / T16 end of the slab. Geographic south not independently
          // verified here; aft end is the conventional race-control seat.
          const rcBase = vadd(vadd(a.c, a.t, -(PIT_LEN * 0.46)), a.r, pitSide * 2);
          addBox(stage, vadd(rcBase, a.u, 14), [12, 28, 12], WHITE, b);
          addBox(stage, vadd(rcBase, a.u, 22), [12.42, 10, 12.42], WIN_COOL, b);
          // Three storeys of wraparound glazing between projecting brows.
          for (const h of [17, 20.35, 23.65, 27]) {
            addBox(stage, vadd(rcBase, a.u, h), [13.36, 0.44, 13.36], WHITE, b);
          }
          const control = vadd(rcBase, a.u, 22);
          for (const rib of [-2, 2]) {
            addBox(stage, vadd(control, a.t, rib), [12.74, 9.84, 0.32], STEEL, b);
            addBox(stage, vadd(control, a.r, rib), [0.32, 9.72, 12.74], STEEL, b);
          }
          addBox(stage, vadd(rcBase, a.u, 28.32), [14, 0.7, 14], WHITE, b);
          addBox(stage, vadd(rcBase, a.u, 28.71), [13.8, 0.26, 13.8], maroon, b);
          addBox(stage, vadd(rcBase, a.u, 30.0), [7, 3.2, 7], [0.82, 0.84, 0.86], b);
          addBox(stage, vadd(rcBase, a.u, 30.12), [7.3, 1.4, 7.3], STEEL, b);
          // Mast base on the cabin roof (30 + 3.2/2 = 31.6; addCyl is base-anchored):
          // at 31.8 it stood 0.2 m clear of it (ground-audit unsupported, #7292).
          addCyl(stage, vadd(rcBase, a.u, 31.6), 0.18, 7, STEEL, 4, b);
          // Each panel stands for two doors. Keep them proud of the 8 m
          // half-depth shell, behind the engine's separate garage row.
          for (let g = 0; g < 25; g++) {
            const dz = (g - 12) * (PIT_LEN / 25);
            const col = (g % 2) ? [0.16, 0.16, 0.18] : [0.26, 0.26, 0.28];
            // Shallow pressed panels. The slab closes the backs at 8 m.
            addPyramid(stage, vadd(front(2.4, 7.995), a.t, dz),
              [4.6, 0.23, PIT_LEN / 25 - 0.48], col, [a.u, outward, a.t]);
          }
        };
        modelGroup("qatar-pit-slab", {
          center: c, size: [18, PIT_H + 20, PIT_LEN + 2], basis: b,
        }, emitPit, { required: true });
      })();
      // Secondary hospitality / team offices behind the pit face (not the
      // Guinness slab — that is qatar-pit-slab above).
      building(K(sl(0.01)), pitSide, 24, 12, 8, 80,
        { kind: "slab", wall: [0.90, 0.90, 0.88], window: WIN_COOL, floor: 3.2 });
      // Pit-lane keep-out wall; garage doors are modelled on the slab above.
      wall(sl(0.96), sl(0.08), pitSide, 3, 1.0, [0.85, 0.85, 0.85], 0.5, 0,
        { wraps: [[0.50, 0.06, 0.20], [0.86, 0.66, 0.22]], wrapM: 30, bare: 2 });   // maroon and gold blocks on bare concrete (#15316)

      for (let i = 0; i < 6; i++) {
        const s = (0.965 + i * 0.024) % 1;
        const hf = hash(i * 11 + 7);
        const hallH = 6 + hf * 3;
        building(K(sl(s)), pitSide, 42 + (i % 2) * 8, 12 + hf * 4, hallH, 18 + hf * 8,
          { kind: "hall", wall: WHITE, window: WIN_COOL, floor: 3.0 });
        const roofTop = hallH * 0.5;
        const a = anchor(K(sl(s)), pitSide, 46 + (i % 2) * 8), b = [a.r, a.u, a.t];
        addBox(out, vadd(a.c, a.u, roofTop - 0.05), [14, 0.55, 16], WHITE, b);
      }

      (function paddockMediaCentre() {
        const a = anchor(K(sl(0.925)), pitSide, 72), b = [a.r, a.u, a.t];
        modelGroup("qatar-paddock-media-centre", {
          center: vadd(a.c, a.u, 5.5), size: [30, 12, 76], basis: b,
        }, (stage) => {
          addBox(stage, vadd(a.c, a.u, 4.5), [28, 9, 74], [0.82, 0.83, 0.84], b);
          addBox(stage, vadd(vadd(a.c, a.u, 6.8), a.r, -pitSide * 14.05),
            [0.24, 2.0, 68], WIN_COOL, b);
          addBox(stage, vadd(a.c, a.u, 9.3), [30, 0.65, 76], WHITE, b);
          for (const dz of [-26, -13, 0, 13, 26]) {
            addBox(stage, vadd(vadd(a.c, a.u, 9.8), a.t, dz),
              [24, 0.20, 0.38], LAMP, b);
          }
        }, { required: true });
      })();

      // The start gantry stands over the REAL line, re-keyed through sl() (the
      // brands_hatch idiom): this file's s = 0 is the scenery origin, and RS()
      // alone put gantry(0.012) — and the start lamps it carries — 1.6 km away.
      gantry(sl(0.0), 7.5, [0.12, 0.12, 0.14]);
      // Slim timing mast at S/F (race control lives on qatar-pit-slab).
      tower(K(sl(0.985)), pitSide, 6, 4, 18, { col: [0.18, 0.18, 0.21], cap: true, capCol: FLOOD });

      // Main grandstand (STAND side, opposite the pits): long covered stand along the pit straight —
      // upgraded capacity ~40,000 (racingcircuits.info / PlanetF1). A continuous
      // raked roofed stand is sourced; a crescent plan is a survey ask without
      // an independent plan source, so we keep a gently stepped long stand
      // rather than inventing a crescent footprint.
      // https://www.racingcircuits.info/middle-east/qatar/lusail-international-circuit.html
      // https://www.planetf1.com/news/first-look-revamped-lusail-international-circuit-qatar
      //
      // Gap 36 (was 15): dual_lite day S/F orbit (az 45 / el 20 / dist 42) puts
      // the eye ~28 m on +1 (then the stand side; +1 is the pit side since the FIA
      // pit-side flip — the framing needs a re-capture) — inside the old bowl/roof, so the frame was a dark
      // slit onto sand (#3365). Past the orbit corridor the stand still reads as
      // the S/F hero from the track and from trackside beyond.
      (function mainGrandstand() {
        const MAIN_GAP = 36; // past dual_lite S/F orbit eye (~28 m lateral)
        for (let i = 0; i < 5; i++) {
          const s = 0.9565 + i * (82 / 5400); // 82 m pitch for 80 m stands: no 28 m gaps
          qatarStand(`qatar-main-stand-${i}`, sl(s % 1), STAND, MAIN_GAP, 80,
            [0.86, 0.86, 0.84], [0.18, 0.18, 0.22], i === 0, true);
        }
      })();

      (function straightAds() {
        let i = 0;
        along(sl(0.90), sl(0.085), 28, (k) => {
          if (i % 4 === 3) arabicSign(k, STAND, 5, 9, 3.2, [0.98, 0.94, 0.66], [0.10, 0.30, 0.20]);
          else billboard(k, STAND, 5, 9, 3.2, AD[i % AD.length]);
          i++;
        });
      })();
      arabicSign(K(0.205), 1, 30, 22, 4.6, [0.97, 0.95, 0.90], [0.44, 0.06, 0.18]);
      arabicSign(K(0.735), -1, 34, 20, 4.2, [0.97, 0.95, 0.90], [0.44, 0.06, 0.18]);
      arabicSign(K(0.935), 1, 26, 18, 4.0, [0.98, 0.90, 0.40], [0.12, 0.13, 0.17]);

      // T1 ensemble (2026-11 corner-frames fix): built T1 is a RIGHT-hander
      // running racing ~0.09-0.13, apex turns[0] 0.1157. The kits were keyed
      // ~0.045 lap early (on the pit straight, ~120 m before turn-in) with the
      // hill, stands and tyre wall on +1, the INSIDE of a right-hander. They
      // now sit on T1OUT = -1, the outside of the braking zone and run-off
      // (docs/tracks/qatar.md: Lusail Hill outside T1). The main stands (-1)
      // end ~racing 0.025, so the braking-zone stands start clear of them.
      // The VVIP villa + canopy follow on the T1 exit, outside, past the hill.
      const T1OUT = -1;
      qatarStand("qatar-t1-stand-a", sl(0.084), T1OUT, 20, 95,
        SHELL_SANDSTONE, [0.18, 0.18, 0.21], true);
      qatarStand("qatar-t1-stand-b", sl(0.100), T1OUT, 20, 65,
        SHELL_SANDSTONE, [0.18, 0.18, 0.21]);
      tyreWall(sl(0.088), sl(0.128), T1OUT, 5, [0.90, 0.86, 0.20]);
      marshalPost(K(sl(0.05)), -1, 6);
      billboard(K(sl(0.065)), 1, 6, 12, 3.8, AD[0]);

      // Lusail Hill — elevated general-admission terraces outside Turn 1,
      // set in green space beyond the gravel trap. Prop mound only (no road
      // elevation change; circuit stays flatTerrain). Sources:
      // https://www.racingcircuits.info/middle-east/qatar/lusail-international-circuit.html
      // https://oversteer48.com/lusail-hill-general-admission-qatar-gp/
      // https://www.lcsc.qa/ticket/general-admission-lusail-hill-3-day
      //
      // Day hero pass (#3365): raise the mound + terrace stack so the hill
      // keeps a silhouette against desert sand in daylight (night flood pools
      // previously carried the identity).
      (function lusailHill() {
        const HS = -T1OUT; // terraces step toward the track (authored for +1)
        const a = anchor(K(sl(0.114)), T1OUT, 62), b = [a.r, a.u, a.t];
        modelGroup("qatar-lusail-hill", {
          center: vadd(a.c, a.u, 7.2), size: [48, 17, 92], basis: b,
        }, (stage) => {
          // Earth core / landscaped mound (taller day silhouette).
          addFrustum(stage, a.c, 40, 26, 6.4, [0.42, 0.36, 0.26], 8, b);
          addFrustum(stage, vadd(a.c, a.u, 6.0), 26, 15, 4.2, [0.38, 0.32, 0.24], 8, b);
          // Artificial-grass terraces (green space / GA seating).
          for (let row = 0; row < 5; row++) {
            const y = 1.4 + row * 1.55;
            const inset = 7 + row * 3.2;
            const outR = 7 + row * 2.5;
            addBox(stage, vadd(vadd(a.c, a.u, y), a.r, -HS * outR),
              [17 - row * 1.4, 0.5, 74 - inset * 1.3], GRASS, b);
            addBox(stage, vadd(vadd(a.c, a.u, y - 0.4), a.r, HS * (-outR + 0.55)),
              [1.1, 0.95, 72 - inset * 1.3], [0.30, 0.26, 0.20], b);
          }
          // Viewing rail + crest path (raised with the mound).
          addBox(stage, vadd(vadd(a.c, a.u, 11.2), a.r, -HS * 14),
            [0.22, 1.15, 58], STEEL, b);
          addBox(stage, vadd(a.c, a.u, 10.4), [8, 0.32, 64], [0.50, 0.50, 0.47], b);
          // Day-facing crest wall — darker band so the hill rim reads against sand.
          addBox(stage, vadd(vadd(a.c, a.u, 9.6), a.r, -HS * 18),
            [0.35, 2.4, 50], [0.22, 0.20, 0.18], b);
        }, { required: true });
        // Soft GA bank further out than the required mound so ladders do not
        // share planes with qatar-lusail-hill terraces.
        if (typeof spectatorHill === "function") {
          spectatorHill(sl(0.104), sl(0.126), T1OUT, 88, {
            rows: 3, rise: 1.15, depth: 2.1, density: 0.42, step: 12,
            grass: GRASS, riser: [0.36, 0.32, 0.24],
          });
        }
      })();

      {
        const hallH = 7;
        building(K(sl(0.060)), 1, 54, 16, hallH, 34,
          { kind: "hall", wall: WHITE, window: WIN_WARM, floor: 3.0 });
        // Light bar over the concourse roof. Two bugs stacked here:
        // building()'s "hall" kind caps its own mass at hallH * 0.5, not
        // hallH, so the bar's fixed 8.2 m guessed the full hallH as the
        // roofline (real ridge is 3.5 m); and the bar was anchored at a
        // different k (0.068) than the hall it sits on (0.060) — 0.008 frac
        // is ~43 m of arc on this 5.4 km lap, so the bar's footprint never
        // overlapped the roof it was meant to rest on. Sharing the hall's
        // own k fixes the XZ overlap; roofTop fixes the Y gap.
        const roofTop = hallH * 0.5;
        const a = anchor(K(sl(0.060)), 1, 63), b = [a.r, a.u, a.t];
        addBox(out, vadd(a.c, a.u, roofTop - 0.05), [20, 0.30, 42], FLOOD, b);
      }
      // Arabic entrance signage over the North concourse gate.
      arabicSign(K(sl(0.064)), 1, 44, 16, 3.4, [0.98, 0.92, 0.60], [0.13, 0.14, 0.18]);

      // T1 VVIP — white villa + ~60 m branch-style sail canopy (replaces mosque)
      (function t1Vvip() {
        building(K(sl(0.125)), T1OUT, 36, 18, 9, 32,
          { kind: "dome", wall: WHITE, window: WIN_COOL, floor: 3.4 });
        building(K(sl(0.134)), T1OUT, 40, 14, 7, 24,
          { kind: "arch", wall: [0.91, 0.91, 0.89], window: WIN_WARM, floor: 3.2 });
        const a = anchor(K(sl(0.129)), T1OUT, 48), b = [a.r, a.u, a.t];
        // Reception terrace on the track-facing side of the mast. The
        // continuous plinth takes the counter, service wall and benches.
        const reception = (stage) => {
          const at = (r, h, t, size, col) => {
            const foot = vadd(vadd(vadd(a.c, a.r, r), a.u, h), a.t, t);
            seat.box(stage, foot, size, col, b);
          };
          const maroon = [0.50, 0.06, 0.20], sand = [0.79, 0.72, 0.61];
          at(5, -0.16, 0, [13, 0.92, 9.8], sand);
          at(11.98, -0.13, 0, [1.1, 0.66, 6.8], WHITE);
          at(3, 0.72, 0, [0.68, 3.42, 7.8], maroon);
          at(3.36, 1.36, 0, [0.14, 2.1, 5.8], [0.16, 0.28, 0.36]);
          at(4.79, 4.09, 0, [4.86, 0.35, 8.8], WHITE);
          at(7.2, 4.02, 0, [0.22, 0.31, 8.65], maroon);
          at(5.65, 0.73, 0, [0.94, 1.03, 5.1], maroon);
          at(5.65, 1.72, 0, [1.28, 0.18, 5.48], WHITE);
          for (const side of [-1, 1]) {
            at(6.64, 0.71, side * 3.77, [0.27, 3.45, 0.27], STEEL);
            at(5.6, 1.87, side * 1.56, [0.2, 0.52, 0.73], STEEL);
            at(8.69, 0.74, side * 4.09, [2.72, 0.36, 0.8], maroon);
            at(8.69, 1.07, side * 4.09, [2.84, 0.16, 0.92], WHITE);
            at(10.77, 0.72, side * 4.12, [1.02, 0.72, 1.1], WHITE);
            at(10.77, 1.4, side * 4.12, [0.9, 0.56, 0.94], FROND);
          }
        };
        modelGroup("qatar-t1-vvip-canopy", {
          center: vadd(a.c, a.u, 8.3), size: [62, 17, 38], basis: b,
        }, (stage) => {
          reception(stage);
          addCyl(stage, a.c, 0.55, 16, STEEL, 8, b);
          addBox(stage, vadd(a.c, a.u, 16.0), [58, 0.65, 32], WHITE, b);
          // Branches use the mast as their only foot.
          const branch = (x, y, dx, dy, dz, w) => {
            const span = Math.hypot(dx, dz), len = Math.hypot(span, dy);
            const run = a.r.map((v, i) => (dx * v + dz * a.t[i]) / span);
            const side = a.r.map((v, i) => (dx * a.t[i] - dz * v) / span);
            const axis = run.map((v, i) => (span * v + dy * a.u[i]) / len);
            const up = run.map((v, i) => (span * a.u[i] - dy * v) / len);
            const start = vadd(vadd(a.c, a.r, x), a.u, y);
            if (dx && dz) {
              // The eight upper struts terminate in steelwork and the roof.
              // Square open sections preserve the faces without buried caps.
              const corner = sign => up.map((v, i) => (v + sign * side[i]) * Math.SQRT1_2);
              const radius = w * Math.SQRT1_2;
              addFrustum(stage, start, radius, radius, len, STEEL, 4, [corner(1), axis, corner(-1)]);
            } else {
              addBox(stage, vadd(start, axis, len / 2), [len, w, w], STEEL, [axis, up, side]);
            }
          };
          for (const sign of [-1, 1]) {
            branch(0, 3.6, sign * 13, 6.4, 0, 1.12);
            branch(0, 7.5, 0, 8.35, sign * 11, 0.74);
            for (const dx of [-10, 10]) for (const dz of [-11, 11]) {
              branch(sign * 13, 10, dx, 5.88, dz, 0.64);
            }
            addBox(stage, vadd(vadd(a.c, a.t, sign * 11), a.u, 15.55), [54, 0.54, 0.86], STEEL, b);
            addBox(stage, vadd(vadd(a.c, a.r, sign * 28.8), a.u, 15.59),
              [0.62, 0.68, 31.8], [0.50, 0.06, 0.20], b);
          }
          for (const dx of [-18, -9, 0, 9, 18]) {
            addBox(stage, vadd(vadd(a.c, a.u, 16.55), a.t, dx * 0.75), [54, 0.28, 0.35], LAMP, b);
          }
          addBox(stage, vadd(a.c, a.u, 15.2), [48, 0.22, 1.2], FLOOD, b);
        }, { required: true });
      })();

      if (typeof acacia === "function") {
        for (let i = 0; i < 14; i++) {
          const k = (K(0.09) + i * Math.round(n * 0.014)) % n;
          const side = hash(k * 19 + i) < 0.5 ? -1 : 1;
          const hgt = 4.5 + hash(k * 7 + i) * 2.6;
          acacia(k, side, 44 + hash(k * 5 + i) * 46, hgt, [0.30, 0.36, 0.20],
                 { spread: hgt * (1.15 + hash(k * 11 + i) * 0.5), layers: 2 });
        }
      }
      for (let i = 0; i < 5; i++) {
        const k = (K(0.10) + i * Math.round(n * 0.006)) % n;
        palm(k, -1, 48 + hash(k * 5) * 24, 7.5 + hash(k * 9) * 2.5, FROND);
      }

      if (typeof bleacher === "function") {
        bleacher(0.152, 0.216, 1, 20, {
          rows: 6, rise: 0.78, setback: 1.05, step: 17, density: 0.42,
          frameCol: [0.56, 0.55, 0.54], plankCol: [0.66, 0.63, 0.58],
        });
      } else {
        for (const [i, s] of [0.162, 0.183, 0.204].entries()) {
          qatarStand(`qatar-t23-stand-${i}`, s, 1, 22, 52,
            SHELL_STEEL, [0.18, 0.18, 0.21]);
        }
      }
      guardrail(0.14, 0.24, 1, 4, [0.78, 0.78, 0.80]);
      marshalPost(K(0.19), 1, 6);
      billboard(K(0.21), 1, 6, 11, 3.4, AD[2]);

      for (let i = 0; i < 7; i++) {
        const k = (K(0.28) + i * Math.round(n * 0.009)) % n;
        const gap = 60 + i * 16 + hash(k * 3) * 18;
        const w   = 36 + hash(k * 5) * 18;
        const h   =  2.5 + hash(k * 7) * 2.5;
        const a = anchor(k, -1, gap + w * 0.62);
        // Seat on local terrain, not lap pyMin — pyMin buried dune skirts
        // several metres under the ribbon (ground-audit worst ~2.3–5.7 m).
        // Raw on purpose (#7874): 5 of these sit past the ribbon and keep the anchor.
        const gy = (typeof terrainYAt === "function" && terrainYAt(a.c[0], a.c[2]));
        const baseY = (gy != null && Number.isFinite(gy)) ? gy - 0.15 : a.c[1];
        mountain(a.c[0], a.c[2], baseY, w, h,
          { seg: 6, seed: k * 4 + 28, rough: 0.40, snowline: 1.6,
            forest: DUNE, rock: DUNE_N, snow: DUNE_N });
      }
      marshalPost(K(0.30), -1, 6);

      for (let i = 0; i < 5; i++) {
        const k = (K(0.305) + i * Math.round(n * 0.012)) % n;
        for (const side of [-1, 1]) {
          if (hash(k * 53 + side * 17) <= 0.38) {
            const dd = 26 + hash(k * 59 + side) * 36;
            const scrubCol = hash(k * 61 + side) < 0.5 ? [0.50, 0.46, 0.32] : [0.30, 0.36, 0.20];
            bush(k, side, dd, scrubCol);
          }
        }
      }
      if (typeof sponsorHoarding === "function") {
        sponsorHoarding(0.303, 0.357, 1, 6, { palette: [AD[4], AD[4], AD[4], [0.50, 0.06, 0.20], [0.50, 0.06, 0.20], [0.50, 0.06, 0.20]] });
      }

      for (let i = 0; i < 5; i++) {
        const k = (K(0.36) + i * Math.round(n * 0.014)) % n;
        for (const side of [-1, 1]) {
          const gap = 90 + i * 20 + hash(k * 7 + side) * 20;
          const w   = 40 + hash(k * 9 + side) * 18;
          const h   =  2.5 + hash(k * 11 + side) * 2.5;
          const a = anchor(k, side, gap + w * 0.62);
          const gy = (typeof terrainYAt === "function" && terrainYAt(a.c[0], a.c[2]));   // raw on purpose: 6 sit past the ribbon and keep the anchor (#7874)
          const baseY = (gy != null && Number.isFinite(gy)) ? gy - 0.15 : a.c[1];
          mountain(a.c[0], a.c[2], baseY, w, h,
            { seg: 6, seed: k * 5 + side * 3 + 40, rough: 0.38, snowline: 1.6,
              forest: SAND, rock: SAND_D, snow: SAND_D });
        }
      }
      // Sponsor boards in 36 m one-colour blocks (#15316): Qatari maroon and white, with gold on the straight.
      {
        const MAR = [0.50, 0.06, 0.20], WHT = [0.94, 0.94, 0.92], GLD = [0.86, 0.66, 0.22];
        for (const [s0, s1, side, gap, a, b] of [
          [0.268, 0.3, -1, 10.3, MAR, WHT],   // main straight, opposite the pits
          [0.312, 0.356, -1, 10.3, MAR, GLD],   // main straight, to the braking zone
          [0.396, 0.432, -1, 7, WHT, MAR],   // T1, outside, behind the tyres
          [0.574, 0.594, -1, 10.3, MAR, WHT],   // T4, outside
          [0.8, 0.822, -1, 4.7, MAR, WHT],   // T9, outside
          [0.954, 0.976, -1, 10.3, GLD, MAR],   // T12, outside
        ]) sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, palette: [a, a, a, b, b, b] });
      }
      guardrail(0.36, 0.50, -1, 4, [0.78, 0.78, 0.80]);
      marshalPost(K(0.43), 1, 6);

      (function katharaAndStadium() {
        const BRONZE = [0.20, 0.15, 0.10];
        const GOLD = [0.58, 0.46, 0.20], GOLD_ROOF = [0.66, 0.54, 0.26];
        // Real bearings from the OSM centre (Wikipedia 25.49°N 51.454°E): Katara
        // ~153° / 16 km, Lusail Stadium ~155° / 8.5 km (real distances; the props
        // sit at 740 / 720 m so they stay inside the fog and far plane), Aspire ~182° / 25 km
        // (Aspire deliberately omitted — not on the Lusail horizon).
        // PLACED BY COMPASS from the lap centroid (the Fuji pattern), NOT by a
        // road-normal anchor: the normal tracks the road's heading, and Qatar's
        // right-hand anchors at s 0.80/0.82 measured 305°/356° (NW/N, engine
        // build 2026-10), the opposite horizon. World frame: +X west, +Z north,
        // so bearing θ clockwise from north is (x, z) = (-sin θ, cos θ).
        // Every 140-170° ray clears the centreline by >= 120 m out to 900 m.
        const lb = lapBounds();
        const compass = (deg, dist) => {
          const th = deg * Math.PI / 180, ux = -Math.sin(th), uz = Math.cos(th);
          const x = lb.cx + ux * dist, z = lb.cz + uz * dist;
          // Beyond the terrain ribbon these landmarks stand on the rendered floor.
          // Raw on purpose (#7874): both sit past the ribbon, so the floor is the height (2 misses).
          const y = (terrainYAt(x, z) ?? api.track.surface.floorY) - 0.3;
          const t = [-uz, 0, ux];                 // across the sightline
          return { c: [x, y, z], t, u: [0, 1, 0], r: [-ux, 0, -uz] };
        };

        (function kataraTowers() {
          const a = compass(151, 740), b = [a.r, a.u, a.t];
          modelGroup("qatar-katara-towers", {
            center: vadd(a.c, a.u, 55), size: [40, 112, 40], basis: b,
          }, (stage) => {
            addBox(stage, vadd(a.c, a.u, 1.0), [34, 2.0, 34], BRONZE, b); // shared podium
            for (const dz of [-14, 14]) {
              const lean = dz > 0 ? 0.05 : -0.05; // tops splay apart (a bowed pair), not an A-frame
              const tiltU = [b[1][0] + b[2][0] * lean, b[1][1], b[1][2] + b[2][2] * lean];
              const base = vadd(a.c, a.t, dz);
              addFrustum(stage, base, 8.5, 4.0, 110, BRONZE, 4, [b[0], tiltU, b[2]]);
            }
          }, { required: true });
        })();

        // Lusail Stadium: wide low golden bowl/drum, ~45 m tall x 90 m wide.
        (function lusailStadium() {
          const a = compass(163, 720), b = [a.r, a.u, a.t];
          modelGroup("qatar-lusail-stadium", {
            center: vadd(a.c, a.u, 22.5), size: [92, 46, 92], basis: b,
          }, (stage) => {
            addCyl(stage, a.c, 45, 32, GOLD, 16, b);
            addFrustum(stage, vadd(a.c, a.u, 32), 45, 30, 13, GOLD_ROOF, 16, b);
          }, { required: true });
        })();
      })();

      for (let i = 0; i < 4; i++) {
        const k = (K(0.62) + i * 2) % n;
        place(k, 1, 26 + i * 5, [4, 4, 5], [0.90, 0.90, 0.88]);
        const a = anchor(k, 1, 26 + i * 5), bv = [a.r, a.u, a.t];
        // The red 0.65 m skirt, from 0.3 m under grade to 0.65 m over it. As a
        // place() its top sat 0.15 m UNDER the ground (0.8 m sink): invisible.
        // Raw box, no blockAt: the white box already bounds the car here.
        addBox(out, vadd(a.c, a.u, 0.475), [4.4, 1.25, 5.4], [0.55, 0.18, 0.16], bv);
        addBox(out, vadd(a.c, a.u, 2.8), [0.18, 1.4, 1.4], WIN_WARM, bv);
      }
      marshalPost(K(0.61), 1, 6);
      marshalPost(K(0.66), -1, 6);
      guardrail(0.58, 0.68, 1, 4, [0.78, 0.78, 0.80]);
      billboard(K(0.63), -1, 6, 10, 3.2, AD[3]);

      fence(0.66, 0.84, 1, 6, 3.4, [0.66, 0.68, 0.72]);
      fence(0.66, 0.84, -1, 6, 3.4, [0.66, 0.68, 0.72]);
      guardrail(0.66, 0.84, 1, 3.2, [0.78, 0.78, 0.80]);
      guardrail(0.66, 0.84, -1, 3.2, [0.78, 0.78, 0.80]);
      tyreWall(0.70, 0.74, -1, 5, [0.50, 0.06, 0.20]);
      marshalPost(K(0.76), 1, 6);
      billboard(K(0.72), 1, 6, 10, 3.2, AD[1]);
      billboard(K(0.80), -1, 6, 10, 3.2, AD[4]);

      if (typeof floodMast === "function") {
        for (const s of [0.63, 0.72, 0.80]) {
          floodMast(K(s), -1, 38, { h: MAST_H + 2, cool: true, pool: false, arms: 3 });
          floodMast(K(s),  1, 42, { h: MAST_H + 2, cool: true, pool: false, arms: 3 });
        }
      }

      for (let i = 0; i < 8; i++) {
        const k = (K(0.84) + i * Math.round(n * 0.008)) % n;
        palm(k, -1, 42 + i * 8, 7.2 + hash(k * 3) * 3, FROND);
      }
      marshalPost(K(0.88), 1, 6);

      // T11-T12 temporary open seating (as the mid-lap bleacher above), not a built stand.
      // Authored frame: 0.91-0.961 lands at racing 0.605-0.656 (built T11 0.6046 L,
      // T12 0.661 R), tyre wall on T11's outside. Not the Turn 16 stand the
      // fallback ids and docs/tracks/qatar.md name — that one is not built.
      if (typeof bleacher === "function") {
        bleacher(0.927, 0.961, 1, 15, {
          rows: 6, rise: 0.78, setback: 1.05, step: 17, density: 0.42,
          frameCol: [0.54, 0.53, 0.53], plankCol: [0.64, 0.61, 0.57],
        });
      } else {
        qatarStand("qatar-t16-stand-a", 0.930, 1, 17, 75,
          SHELL_CONCRETE, [0.18, 0.18, 0.21]);
        qatarStand("qatar-t16-stand-b", 0.952, 1, 17, 55,
          SHELL_CONCRETE, [0.18, 0.18, 0.21]);
      }
      tyreWall(0.91, 0.945, 1, 5, [0.90, 0.86, 0.20]);
      marshalPost(K(0.94), -1, 6);
      billboard(K(0.92), 1, 6, 12, 3.6, AD[5]);

      // Sparse desert scrub only (palms/oasis water culled)
      every(140, (k) => {
        for (const side of [-1, 1]) {
          if (hash(k * 29 + side * 7) <= 0.28) {
            const dd = 40 + hash(k * 31 + side) * 50;
            const scrubCol = hash(k * 41 + side) < 0.55 ? [0.50, 0.46, 0.32] : [0.30, 0.36, 0.20];
            bush(k, side, dd, scrubCol);
          }
        }
      });

      // Verge gap 1.5, not 0.3: a 14 m straight slab hugging the edge at 0.3 m
      // swings over the tarmac on every curve, and modelGroup's footprint test
      // rejected 129 of ~190 of these each build (verify-track's report).
      // Each patch is the walk's own step long (less 10 cm), not 14 m: the 2 m
      // overlap between consecutive patches draped the same terrain twice, one
      // lift slot apart — 41 flat-coplanar spots (ground-audit).
      //
      // Lusail's signature sandwich is artificial grass then warm sand runoff
      // (Wikipedia / F1 destination guide / brief §1). Green band first; sand
      // band immediately outside it. Sand uses a longer step + shorter chord
      // than the green band: at ~7 m out, inside-curve neighbours would otherwise
      // share faces (flatCoplanar) even when green at 1.5 m is clean.
      // Sources: https://en.wikipedia.org/wiki/Lusail_International_Circuit
      // https://www.formula1.com/en/latest/article/destination-guide-what-fans-can-eat-see-and-do-when-they-visit-qatar-for.6w898BzkTVMpvoYbQ9BHqJ
      const vergeStep = 14;
      const vergeLen = Math.max(1, Math.round(vergeStep / api.ds)) * api.ds - 0.4;
      const GREEN_GAP = 1.55, GREEN_W = 3.4;
      every(vergeStep, (k) => {
        // every() hands the AUTHORED-frame node; the pit wall (sl(0.96..0.08))
        // is keyed in RACING terms, so compare in racing terms too — the raw
        // authored s skipped racing 0.65-0.80 (T12-T15) instead of the straight.
        const s = (((k % n) + n) % n / n + 1 - SL) % 1;
        for (const side of [-1, 1]) {
          // Pit keep-out wall owns the pit shoulder on the S/F (gap 3).
          if (side === pitSide && (s >= 0.94 || s <= 0.10)) continue;
          groundPatch(k, side, GREEN_GAP + side * 0.08, [GREEN_W, 0.15, vergeLen], GRASS,
            { id: `qatar-green-verge-${k}-${side}`, samples: 2 });
        }
      });
      {
        // Per-corner gravel traps at the heavy-braking and exit corners (FIA map:
        // T1 R, T3 R, T6 L, T12 R): the outside is -1 for a right,
        // +1 for a left. Keyed by racing apex through sl(); bounded visual
        // estimates (widths and lengths are not surveyed). T10 and T16 are left
        // to the sand bays below: a trap there buried them (flatCoplanar 0 -> 2).
        const TRAP_COL = [0.74, 0.66, 0.48];
        // [turn, side, length m, depth m]
        for (const [t, side, len, depth] of [
          [1, -1, 70, 14], [3, -1, 50, 10], [6, 1, 50, 10], [12, -1, 50, 10],
        ]) {
          groundPatch(K(sl(api.def.turns[t - 1])), side, GREEN_GAP + GREEN_W + 0.4, [depth, 0.2, len], TRAP_COL,
            { id: `qatar-t${t}-gravel`, samples: 4 });
        }
      }
      {
        // Discrete sand bay spans (not a full-lap every()): at 7 m out, a
        // continuous chord ring flat-coplanars itself on every inside curve.
        // Hero runoff windows keep the green→sand sandwich where the camera
        // reads it; open desert beyond stays the dune ring.
        const SAND_W = 8.0, SAND_COL = [0.72, 0.58, 0.38];
        const SAND_GAP = GREEN_GAP + GREEN_W * 0.5 + SAND_W * 0.5 + 0.6; // ~8.3 m
        const bays = [
          // [s0, s1, side, step] — AUTHORED-frame fracs (racing = authored - 0.3047).
        // Re-keying them through sl() was tried: it moves bays onto inside curves and
        // flatCoplanar rises 2 -> 9 (ground-audit), so the windows stay where they
        // are and the labels below name where they really land.
          [0.10, 0.22, 1, 16],   // racing 0.795-0.915 (T15-T16, S/F)
          [0.10, 0.22, -1, 16],
          [0.26, 0.38, 1, 16],   // racing 0.955-0.075 (pit straight, T1)
          [0.26, 0.38, -1, 16],
          [0.52, 0.66, 1, 16],   // racing 0.215-0.355 (T3 exit-T5)
          [0.52, 0.66, -1, 16],
          [0.78, 0.90, 1, 16],   // racing 0.475-0.595 (T8 exit-T10)
          [0.78, 0.90, -1, 16],
        ];
        for (const [s0, s1, side, step] of bays) {
          const bayLen = Math.max(1, Math.round(step / api.ds)) * api.ds - 1.6;
          along(s0, s1, step, (k) => {
            groundPatch(k, side, SAND_GAP + side * 0.12, [SAND_W, 0.12, bayLen], SAND_COL,
              { id: `qatar-sand-apron-${k}-${side}`, samples: 2 });
          });
        }
      }

      // Team hospitality villas — Tilke 2023 rebuild: sixteen villas in four
      // groups of four, curved fronts contrasting the rectilinear 402 m pit
      // slab, with first-floor LED brand panels.
      // https://tilke.de/portfolio/lusail-race-track-qatar/
      (function hospitalityVillas() {
        const LED = [
          [0.85, 0.18, 0.16], [0.16, 0.42, 0.78], [0.92, 0.74, 0.14], [0.10, 0.62, 0.42],
        ];
        // Four clusters behind the pit / paddock face (pit side of S/F), spaced
        // along the Guinness slab so they read as one paddock ensemble.
        const emitVillaCluster = (stage, a0, b, g) => {
          for (let v = 0; v < 4; v++) {
            const dz = (v - 1.5) * 10.2;
            const base = vadd(a0.c, a0.t, dz);
            const wall = (v & 1) ? [0.93, 0.93, 0.91] : WHITE;
            // The old 18.4 m drums interpenetrated at the 10.2 m pitch.
            // Give each villa a separate curved lobby and a pale upper floor,
            // with a paved terrace facing the shared paddock court.
            stage._mat = MAT.STONE;
            seat.box(stage, vadd(base, a0.r, pitSide * 1.1),
              [13.2, 0.7, 9.2], [0.82, 0.82, 0.80], b);
            stage._mat = MAT.GLASS;
            addFrustum(stage, vadd(base, a0.u, 0.7), 4.55, 4.25, 2.5,
              [0.15, 0.32, 0.40], 6, b);
            stage._mat = MAT.STONE;
            addBox(stage, vadd(vadd(base, a0.r, -pitSide * 0.08), a0.u, 5.0),
              [8.98, 3.8, 7.8], wall, b);
            // Recess the entry into the curved lobby and give each unit
            // its own two-tone bench under the common gallery.
            const entry = vadd(base, a0.r, pitSide * 4.12);
            addBox(stage, vadd(entry, a0.u, 1.92), [1.08, 2.45, 2.46], WIN_WARM, b);
            const bench = vadd(vadd(base, a0.r, pitSide * 6.42), a0.t, 2.64);
            addBox(stage, vadd(bench, a0.u, 0.9), [0.72, 0.46, 2.42], STEEL, b);
            addBox(stage, vadd(bench, a0.u, 1.16), [0.86, 0.14, 2.66], WHITE, b);
            // First-floor LED brand screen (Tilke: "Imposing LED Screens") —
            // sits on the body face, not floating free.
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(vadd(base, a0.r, pitSide * 4.4), a0.u, 5.0),
              [0.20, 2.8, 6.4], LED[(g + v) % LED.length], b);
            stage._mat = MAT.STONE;
            // Roof slab bottom touches the upper storey top (5.0+1.9=6.9).
            addBox(stage, vadd(base, a0.u, 7.15), [9.6, 0.5, 8.6], WHITE, b);
            stage._mat = MAT.METAL;
            addBox(stage, vadd(vadd(base, a0.r, pitSide * 4.8), a0.u, 3.6),
              [2.2, 0.20, 6.6], LAMP, b);
            stage._mat = 0;
          }
          // One continuous arcade canopy seats into all four upper walls.
          const court = vadd(a0.c, a0.r, pitSide * 5.45);
          addBox(stage, vadd(court, a0.u, 3.24), [3.3, 0.22, 40.1], WHITE, b);
          addBox(stage, vadd(vadd(court, a0.r, pitSide * 1.64), a0.u, 3.15),
            [0.18, 0.28, 40.24], [0.50, 0.06, 0.20], b);
        };
        // Literal modelGroup("…") ids — scenery-api-contract scans the source.
        {
          const a0 = anchor(K(sl(0.955)), pitSide, 56), b = [a0.r, a0.u, a0.t];
          if (!(typeof onTrack === "function" && onTrack(a0.c[0], a0.c[2], 16))) {
            modelGroup("qatar-hospitality-villas-1", {
              center: vadd(a0.c, a0.u, 6.0), size: [20, 14, 46], basis: b,
            }, (stage) => emitVillaCluster(stage, a0, b, 0), { required: true });
          }
        }
        for (const [g, s0, id] of [
          [1, 0.975, "qatar-hospitality-villas-2"],
          [2, 0.995, "qatar-hospitality-villas-3"],
          [3, 0.025, "qatar-hospitality-villas-4"],
        ]) {
          const a0 = anchor(K(sl(s0)), pitSide, 56);
          if (typeof onTrack === "function" && onTrack(a0.c[0], a0.c[2], 16)) continue;
          const b = [a0.r, a0.u, a0.t];
          modelGroup(id, {
            center: vadd(a0.c, a0.u, 6.0), size: [20, 14, 46], basis: b,
          }, (stage) => emitVillaCluster(stage, a0, b, g));
        }
      })();
    };
