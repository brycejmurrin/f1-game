/* Apex 26 — ESTORIL scenery (data only), split out of js/circuits/estoril.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["estoril"] =
  function (api) {
      const { K, groundAt, lapBounds, out, MAT, n, pyMin, hash, every, anchor, vadd, onTrack, seat, bush, ridge, landmarkKit, mountain, grandstandEx, spectatorHill, sponsorHoarding,
        broadcastCompound, billboard, gantry, marshalPost,
        fence, guardrail, tyreWall, groundPatch, modelGroup, track, ds,
        addBox, addCyl, addFrustum, cameraTower, acacia, circuitKit, wall } = api;
      // Wall and board colours (#15315): Portuguese green, red and yellow, in blocks of 24 m or more with bare steel between.
      const WRAPS = { base: [0.66, 0.66, 0.65], wraps: [[0.10, 0.40, 0.22], [0.82, 0.16, 0.16], [0.94, 0.80, 0.18]] };
      const BOARDS = [...WRAPS.wraps, [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco

      const LIME = [0.95, 0.94, 0.90], LIME_D = [0.86, 0.85, 0.80];
      const TILE = [0.68, 0.33, 0.21], TILE_D = [0.54, 0.27, 0.18];
      const AZUL = [0.24, 0.42, 0.66];          // azulejo blue
      const TUBE = [0.60, 0.58, 0.56];
      const PINE = [0.16, 0.31, 0.17], PINE_D = [0.12, 0.25, 0.14];
      const SCRUB = [0.33, 0.38, 0.21], SCRUB_D = [0.27, 0.32, 0.18];
      const GRAVEL = [0.66, 0.58, 0.42];

      const stonePine = (k, side, dist, h, col) => {
        const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
        const lean = (hash(k * 13 + dist) - 0.5) * 0.9;   // the Atlantic wind
        const foot = vadd(a.c, a.r, lean * 0.6);
        out._mat = MAT.WOOD;
        seat.cyl(out, foot, 0.20 + h * 0.014, h * 0.66, [0.40, 0.31, 0.23], 5, b);
        out._mat = MAT.FOLIAGE;
        const crown = vadd(vadd(foot, a.u, h * 0.60), a.r, lean);
        // Flared underside then a shallow dome: a parasol, not a spire.
        seat.frustum(out, crown, h * 0.12, h * 0.44, h * 0.16, col, 7, b);
        seat.cone(out, vadd(crown, a.u, h * 0.16), h * 0.44, h * 0.22, col, 7, b);
        out._mat = 0;
      };
      const openArea = (s) => (s >= 0.92 || s <= 0.10) || (s >= 0.34 && s <= 0.46);
      // Plateau dress: survey batch-1 scored estoril 2/5 / lightest props tris —
      // tighten gaps and lower skip thresholds so Atlantic stone-pine + scrub
      // read as a filled plateau without inventing beachfront (#3345).
      every(18, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        const h = hash(k * 31);
        if (h < 0.22) return;
        stonePine(k, h < 0.5 ? -1 : 1, 12 + h * 12, 11 + h * 8, h < 0.55 ? PINE : PINE_D);
        if (h > 0.62) stonePine(k, h > 0.82 ? -1 : 1, 30 + h * 18, 13 + h * 8, PINE_D);
      });
      every(16, (k) => {
        const s = k / n;
        // Skip main-straight / Parabólica / hairpin open zones — near-curb
        // scrub there clips scaffoldStand and the shared along hedges.
        if (openArea(s)) return;
        const h = hash(k * 97 + 23);
        if (h < 0.32) return;
        bush(k, h < 0.72 ? -1 : 1, 9 + h * 7, h < 0.6 ? SCRUB : SCRUB_D);
      });
      every(32, (k) => {
        const s = k / n;
        if (openArea(s)) return;
        const h = hash(k * 67 + 19);
        if (h < 0.42) return;
        stonePine(k, h < 0.5 ? -1 : 1, 48 + h * 20, 10 + h * 4, PINE_D);   // no generic yellow tiered tree
      });

      // ── SCENERY FRACS ARE ENGINE FRACS HERE ───────────────────────────────
      // No `sceneryStartFrac` (a 0.96 frame key misplaces the dressing —
      // docs/BUGS.md); do not reintroduce one. Fracs below are engine fracs,
      // same space as `def.turns`.
      //
      // 2. PIT TERRACE — official Autódromo Fernanda Pires da Silva pit
      //    building: 30 boxes 17×6.70 m with a terrace roof (three stair
      //    accesses). Limewash + pantile + azulejo band; no glazed modern
      //    paddock. https://www.circuito-estoril.pt/en/technical-data/
      //    It IS the pit building (`def.pit.building`): the engine keeps the
      //    lane, the twelve team bays and their door frames and drops its own
      //    garage shell, so the terrace stands ON the bay row, read off
      //    `track.pit` — its front 0.6 m behind the garage line (the lane's
      //    keep-out is 0.3 m), hollow over the bays (their rooms show
      //    through the engine's doors), 17 m deep. The row's 132 m takes the
      //    place of ~20 official boxes; five more, shut, run on at 6.70 m
      //    toward the timing tower and stop 5 m short of it. The exit end
      //    stops at the last bay: the engine's race control stands 3 m past it.
      {
        const P = track.pit, row = P.row, L = track.total, S = P.side, G = P.off.workOut;
        const arc = (s) => ((s % L) + L) % L;
        const F = 0.6, D = 17, PITCH = 6.7, SHUT = 5, ROOM = 13.2, DOOR = [0.19, 0.21, 0.23];
        const s0 = row.s0 - SHUT * PITCH, s1 = s0 + SHUT * PITCH + arc(row.s1 - row.s0) + 0.85, LEN = s1 - s0;
        // A frame ON the garage line at arc s: origin on the pit floor, pitched
        // with the straight (it steepens 0.6 % along the building, so each run
        // below takes its own). x runs back from the garage line, y up, z along.
        const frame = (s) => {
          const kf = arc(s) / ds, k = Math.round(kf), a = anchor(k, S, G);
          const o = vadd(vadd(a.c, a.t, (kf - k) * ds), a.u, 0.33), b = [a.r, a.u, a.t];
          return { b, at: (x, y, z) => vadd(vadd(vadd(o, a.r, S * x), a.u, y), a.t, z) };
        };
        const mid = frame(s0 + LEN / 2);
        const terrace = (stage) => {
          stage._mat = 0;   // plain: limewash must not be greyed by the concrete layer
          const slab = (f, x0, x1, y0, y1, z0, z1, col) =>
            addBox(stage, f.at((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), [x1 - x0, y1 - y0, z1 - z0], col, f.b);
          const run = (a0, a1, ground) => {
            const f = frame((a0 + a1) / 2), h = (a1 - a0) / 2;
            ground(f, h);
            slab(f, F, F + D, 5.3, 7.0, -h, h, LIME);                    // first floor, over the bays
            // Azulejo band at first-floor level — the one piece of colour on it.
            slab(f, F - 0.1, F + 0.2, 5.7, 6.4, -h, h, AZUL);
            // Terrace deck (official roof terrace), balustrade, posts, pantile.
            slab(f, F - 0.1, F + D + 0.75, 7.0, 7.4, -h, h, LIME_D);
            slab(f, F - 0.05, F + 0.25, 7.4, 8.45, -h, h, LIME);
            for (let z = PITCH / 2 - h; z < h; z += PITCH)
              seat.cyl(stage, f.at(F + 0.6, 7.4, z), 0.15, 3.4, LIME, 6, f.b);
            stage._mat = MAT.ROOF;
            seat.prism(stage, f.at(F + D / 2 + 0.35, 10.8, 0), [D + 0.9, 2.1, a1 - a0], TILE, f.b);
            stage._mat = 0;
          };
          // The shut boxes: one mass footed below the slope behind the apron, a dark door a box.
          run(s0, row.s0, (f, h) => {
            slab(f, F, F + D, -3.6, 5.3, -h, h - 0.3, LIME);   // 0.4 m clear of the first bay's room
            for (let i = 0; i < SHUT; i++)
              slab(f, F - 0.1, F + 0.25, 0, 4.4, (i + 0.5) * PITCH - h - 2.6, (i + 0.5) * PITCH - h + 2.6, DOOR);
          });
          // Over the engine's bays, in two runs: only a back wall behind their
          // rooms (12.8 m deep), and the end wall past the last one.
          const half = (row.s0 + s1) / 2, back = (f, h) => slab(f, ROOM, F + D, -1.6, 5.3, -h, h, LIME);
          run(row.s0, half, back);
          run(half, s1, (f, h) => { back(f, h); slab(f, F, ROOM, -0.3, 5.3, h - 0.55, h, LIME); });
          // Three stair towers on the Paddock face, a gap clear of the back
          // wall so their track-facing side is not coplanar with it.
          for (const t of [1 / 6, 1 / 2, 5 / 6]) {
            const f = frame(s0 + LEN * t);
            slab(f, F + D + 0.6, F + D + 2.8, -3.6, 7.2, -1.6, 1.6, LIME_D);
          }
        };
        modelGroup("estoril-pit-terrace", {
          center: mid.at(10.5, 4.7, 0), size: [20.16, 17.4, LEN + 1], basis: mid.b,
        }, terrace, { required: true });
      }
      {
        const a = anchor(K(0.978), 1, 22), b = [a.r, a.u, a.t];
        modelGroup("estoril-timing-tower", {
          center: vadd(a.c, a.u, 13), size: [14, 30, 14], basis: b,
        }, (stage) => {
          stage._mat = 0;   // plain: limewash must not be greyed by the concrete layer
          seat.box(stage, a.c, [8, 19, 8], LIME, b);
          for (let f = 1; f <= 4; f++)                       // shaded window slots
            seat.box(stage, vadd(vadd(a.c, a.u, f * 4.0), a.r, -4.15), [0.3, 1.6, 6.4], [0.18, 0.21, 0.25], b);
          // Open observation deck under the cap.
          seat.box(stage, vadd(a.c, a.u, 19), [11, 0.4, 11], LIME_D, b);
          seat.box(stage, vadd(vadd(a.c, a.u, 19.4), a.r, -5.4), [0.3, 1.1, 11], LIME, b);
          for (const [dr, dt] of [[-5.2, -5.2], [5.2, -5.2], [-5.2, 5.2], [5.2, 5.2]])
            seat.cyl(stage, vadd(vadd(vadd(a.c, a.r, dr), a.t, dt), a.u, 19.4), 0.16, 3.0, LIME, 6, b);
          // External stair — a leaning slab, which is how it reads at speed.
          seat.box(stage, vadd(vadd(a.c, a.r, 4.6), a.u, 0), [1.6, 19, 1.6], LIME_D, b);
          stage._mat = MAT.ROOF;
          // Based on the main tower shaft's top (19) — thin corner posts are
          // not a reliable float-audit support. Widens through the deck zone.
          addFrustum(stage, vadd(a.c, a.u, 18.8), 6.4, 1.0, 7.2, TILE, 4, b);
        }, { required: true });
      }
      gantry(0.0, 8, [0.15, 0.15, 0.18]);
      gantry(0.968, 7.5, [0.15, 0.15, 0.18]);
      // Motorhome row omitted — every() at gap 52–62 buried posts up to 5.6 m
      // into the Alcabideche hillside (was the sole ground-audit buried line).
      // Hungaroring made the same call; seated paddock boxes deferred to keep
      // the tris ratchet after the 30-bay terrace.
      broadcastCompound(K(0.918), 1, 90, { vans: 2, dishes: 2, mastH: 9 });
      sponsorHoarding(0.955, 0.045, -1, 10.1, { h: 2.2, step: 12, palette: BOARDS });

      const BENCH = [[0.84, 0.30, 0.24], [0.90, 0.88, 0.82], [0.28, 0.42, 0.66], [0.72, 0.64, 0.32]];
      const CROWD = [[0.90, 0.88, 0.84], [0.22, 0.28, 0.40], [0.78, 0.26, 0.20],
                     [0.26, 0.46, 0.32], [0.92, 0.76, 0.28], [0.46, 0.40, 0.36]];
      const scaffoldStand = (id, k, side, dist, bays, opts) => {
        opts = opts || {};
        const rows = opts.rows || 4, pitch = 6.4, len = bays * pitch;
        const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
        const IN = -side;                       // +1 along a.r points at the track
        const topH = 2.6 + rows * 1.55;
        // Keep the lowest bench above the uphill end, and seat each post locally.
        let lift = 0;
        for (let i = 0; i <= bays; i++) {
          const front = vadd(vadd(a.c, a.t, (i - bays / 2) * pitch), a.r, IN * 3.6);
          const ground = groundAt(front[0], front[2], { fallback: front[1] });
          lift = Math.max(lift, ground - front[1]);
        }
        a.c = vadd(a.c, a.u, lift / a.u[1]);
        const post = (stage, foot, radius, height) => {
          const ground = groundAt(foot[0], foot[2], { fallback: foot[1] });
          const extension = (foot[1] - ground) / a.u[1];
          seat.cyl(stage, vadd(foot, a.u, -extension), radius, Math.max(0.15, height + extension), TUBE, 6, b);
        };
        modelGroup(id, {
          center: vadd(a.c, a.u, topH * 0.6), size: [11, topH + (opts.awning ? 6 : 1), len + 2], basis: b,
        }, (stage) => {
          stage._mat = MAT.METAL;
          for (let i = 0; i <= bays; i++) {
            const p = vadd(a.c, a.t, (i - bays / 2) * pitch);
            post(stage, vadd(p, a.r, IN * -3.6), 0.15, topH);
            post(stage, vadd(p, a.r, IN * 3.6), 0.15, 2.4);
            // One leaning tube per bay reads as the full X-brace at speed.
            addBox(stage, vadd(vadd(p, a.r, 0), a.u, topH * 0.45),
              [7.6, 0.13, 0.13], TUBE, b);
          }
          for (let t = 0; t < rows; t++) {
            const lat = IN * (3.2 - t * 1.55), y = 1.5 + t * 1.55;
            stage._mat = MAT.WOOD;
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y), [1.5, 0.22, len], [0.70, 0.66, 0.60], b);
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y + 0.22), [1.1, 0.85, len - 2],
              BENCH[t % BENCH.length], b);
            // Spectators on the planks. An unpeopled bespoke stand reads as
            // bare scaffolding next to grandstandEx's built-in crowd, which is
            // the one thing this form must not look like.
            stage._mat = MAT.FABRIC;
            for (let j = 0; j * 0.9 < len - 3; j++) {
              const h2 = hash(k * 17 + t * 89 + j * 29);
              if (h2 < 0.45) continue;
              seat.box(stage, vadd(vadd(vadd(a.c, a.r, lat), a.t, -len / 2 + 1.5 + j * 0.9), a.u, y + 1.07),
                [0.55, 0.95, 0.45], CROWD[Math.floor(h2 * 89) % CROWD.length], b);
            }
          }
          if (opts.awning) {
            stage._mat = MAT.FABRIC;
            for (let i = 0; i <= bays; i++)
              seat.cyl(stage, vadd(vadd(a.c, a.t, (i - bays / 2) * pitch), a.r, IN * -3.6),
                0.12, topH + 3.4, TUBE, 6, b);
            // Striped canvas awning, the period alternative to a cantilever.
            for (let i = 0; i < bays; i++)
              seat.box(stage, vadd(vadd(vadd(a.c, a.t, (i - (bays - 1) / 2) * pitch), a.u, topH + 3.4), a.r, IN * -0.6),
                [8.4, 0.22, pitch - 0.5], (i % 2) ? [0.92, 0.90, 0.86] : [0.80, 0.24, 0.20], b);
          }
          stage._mat = 0;
        });
      };
      // Main-straight / Parabólica stand mass (#3345): survey found a single
      // grandstandEx and thin scaffold bays. Grow the main-straight scaffold,
      // add a mid-straight grandstandEx bay, and twin the Parabólica exit so
      // the gravel apron reads as a stand cluster (clip-safe bay counts).
      scaffoldStand("estoril-stand-parabolica-exit", K(0.005), -1, 13, 20, { rows: 5, awning: true });
      scaffoldStand("estoril-stand-parabolica-mid", K(0.028), -1, 15, 12, { rows: 4, awning: true });
      scaffoldStand("estoril-stand-main-straight", K(0.078), -1, 20, 16, { rows: 5, awning: true });
      scaffoldStand("estoril-stand-main-straight-upper", K(0.108), -1, 28, 10, { rows: 4 });
      scaffoldStand("estoril-stand-pitlane-superseded", K(0.140), 1, 20, 9, { rows: 4 });
      scaffoldStand("estoril-stand-t13", K(0.900), 1, 18, 16, { rows: 5, awning: true });
      grandstandEx(0.048, -1, 14, 64, null, null,
        { livery: "terracotta", roof: "none", endWalls: true, h: 7 });
      grandstandEx(0.955, -1, 12, 78, null, null,
        { livery: "terracotta", roof: "none", endWalls: true, h: 8 });

      groundPatch(K(0.078), 1, 5, [30, 0.18, 40], GRAVEL,
        { id: "estoril-pit-entry-gravel-superseded", samples: 7 });
      tyreWall(0.062, 0.096, 1, 4, [0.86, 0.20, 0.18]);
      marshalPost(K(0.072), -1, 9);

      groundPatch(K(0.420), -1, 5, [26, 0.18, 34], GRAVEL,
        { id: "estoril-t5-gravel", samples: 6 });
      tyreWall(0.406, 0.436, -1, 4, [0.20, 0.40, 0.85]);
      marshalPost(K(0.424), 1, 9);

      groundPatch(K(0.780), 1, 5, [24, 0.18, 32], GRAVEL,
        { id: "estoril-t11-gravel", samples: 6 });
      marshalPost(K(0.775), -1, 9);

      // EST-M2: Parabolica owns both superlatives on the lap: the widest
      // gravel apron and the most densely populated crowd bank. Density is
      // the crowd (figures never clip); rows and span are terrace boxes, and
      // on this curve six rows or a 0.855-0.940 span put adjacent treads
      // through each other (clip-audit: 3-5 severe spots against the
      // baseline's 1), so the bank keeps four rows over 0.865-0.935.
      // gap 6 put the innermost of the 9 lateral boxes at 6.0-11.3 m against a
      // 7 m road half-width, so preflight rejected the EMITTED footprint and
      // dropped the whole apron (verify-track "suppressed 3", only 2 of them
      // the intentional pit-complex pair). gap 10 clears the road edge by 3 m.
      // ONE 104 m slab could not be placed at all: rejBox tests the EMITTED
      // axis-aligned union, and a straight slab that long beside a R~122 m
      // corner always swallows road, whatever its lateral offset (gap 6 and 10
      // both rejected). Three shorter patches each take their own K(s) basis
      // and follow the arc, which is what the apron actually is.
      for (const [g, id] of [[0.876, "z"], [0.884, "a"], [0.900, "b"], [0.916, "c"], [0.928, "d"]])
        groundPatch(K(g), -1, 10, [44, 0.18, 34], GRAVEL,
          { id: "estoril-t13-gravel-" + id, samples: 9 });
      tyreWall(0.870, 0.932, -1, 5, [0.85, 0.78, 0.20]);
      // Keep four rows (six rows clip on this R~122 m arc); raise density and
      // add a second outer bank so Parabólica reads as a filled stand cluster.
      spectatorHill(0.865, 0.935, 1, 32, { rows: 4, rise: 1.2, depth: 1.9, density: 0.78, step: 6 });
      spectatorHill(0.878, 0.922, 1, 42, { rows: 3, rise: 1.0, depth: 1.7, density: 0.55, step: 8 });
      marshalPost(K(0.895), 1, 10);
      for (const s of [0.875, 0.890, 0.905, 0.920]) billboard(K(s), -1, 14, 12, 4.5, [0.88, 0.20, 0.16]);

      for (const [s0, s1] of [[0.11, 0.32], [0.37, 0.52], [0.57, 0.72], [0.78, 0.86]]) {
        guardrail(s0, s1, -1, 7, [0.80, 0.81, 0.83]);
        guardrail(s0, s1,  1, 7, [0.80, 0.81, 0.83]);
      }
      wall(0.94, 0.06, 1, 4.0, 1.0, [0.80, 0.80, 0.82], 0.4, 0, WRAPS);   // pit wall
      sponsorHoarding(0.122, 0.15, 1, 7.1, RAIL_ADS);   // bare rail through the tight bend: a 12 m board would stick out past it
      sponsorHoarding(0.3725, 0.40, -1, 7, RAIL_ADS);
      sponsorHoarding(0.44, 0.48, -1, 7, RAIL_ADS);
      sponsorHoarding(0.81, 0.854, -1, 7.05, RAIL_ADS);
      // 10.3, not 9: no wall in front, so a car's side reached 10.1 m (the 9 m run-off + its
      // half-width) and drove 1.1 m into the fence. Run-off unchanged (#5998).
      fence(0.95, 0.06, -1, 10.3, 4, [0.74, 0.76, 0.80]);
      for (const s of [0.16, 0.26, 0.48, 0.62, 0.70, 0.83]) {
        marshalPost(K(s), hash(K(s)) < 0.5 ? -1 : 1, 8.5);
      }

      const { cx, cz, radius: rad } = lapBounds();
      // ── NO ATLANTIC. THE CIRCUIT IS INLAND. ──────────────────────────────
      // No waterBand and no `seaward` gap in the hill ring: Estoril sits on the
      // Alcabideche plateau at 38.7506 N 9.3942 W; the nearest water is
      // Guincho at 7.2 km on bearing 254° and Cascais bay at 7.1 km on 198°,
      // with the Malveira ridge between. What you really can see from the
      // track is hills in every direction. No lighthouse either; see
      // `estoril-deposito` below.
      if (landmarkKit) landmarkKit.ridgeRing(out, {
        cx, cz, rad, pyMin, jitter: 32, skirt: 32,
        hash, onTrack, ridge,
        rings: [
          [120, 42, 130, 42, 14, 8, [0.24, 0.34, 0.19]],
          [220, 32, 180, 58, 26, 16, [0.26, 0.31, 0.21]],
          [360, 24, 240, 76, 48, 28, [0.36, 0.38, 0.36]],
        ],
      });
      // ── SERRA DE SINTRA ──────────────────────────────────────────────────
      // What actually closes the skyline here, and the reason the plateau is
      // called one. Cruz Alta (528 m) is at 38.7878 N 9.4283 W: 5.09 km from
      // the circuit on bearing 324.4°, and the circuit stands at ~180 m, so
      // 348 m of relief subtending 3.9°. +X is WEST and +Z is NORTH
      // (tools/track/import-circuit-path.mjs), so bearing θ is (-sin θ, cos θ).
      {
        const bear = (deg) => { const r = deg * Math.PI / 180; return [-Math.sin(r), Math.cos(r)]; };
        for (const [deg, dist, w, h, sd] of [
          [324.4, 5090, 3400, 348, 7],    // Cruz Alta, the massif's high point
          [312.0, 5400, 2300, 262, 13],   // the eastern shoulder toward Pena
          [336.5, 5600, 2100, 224, 19],   // the western fall to Peninha
        ]) {
          const [dx, dz] = bear(deg);
          mountain(cx + dx * dist, cz + dz * dist, pyMin - 10, w, h,
            { seg: 14, seed: sd, rough: 0.34, snowline: 1.6,
              forest: [0.17, 0.26, 0.17], rock: [0.38, 0.36, 0.33] });
        }
      }

      {
        // Aldeia silhouette inland of the back section — limewashed cubes
        // around a church with a square campanile. Houses stay on the
        // downslope (−r) so they never share a face with the church mass
        // (was 20.8 m² flatCoplanar). Dist/size match the pre-wave emit that
        // cleared the parallel stretch; only the house lateral sign flipped.
        const a = anchor(K(0.26), -1, 96), b = [a.r, a.u, a.t];
        modelGroup("estoril-aldeia", {
          center: vadd(a.c, a.u, 11), size: [32, 26, 64], basis: b,
        }, (stage) => {
          stage._mat = 0;   // plain: limewash must not be greyed by the concrete layer
          for (let i = 0; i < 6; i++) {
            const h = hash(i * 29 + 5);
            // Always −r (downslope): (h-0.5)*11 let cubes land on the church.
            // Pitch 11 clears neighbouring roof prisms (8.6 left 2.09 m² coplanar).
            const p = vadd(vadd(a.c, a.t, (i - 2.5) * 11), a.r, -(4 + h * 8));
            p[1] = groundAt(p[0], p[2], { fallback: p[1] });
            const w = 6.5 + h * 2.5, ht = 4.5 + h * 2.5, d = 6 + hash(i * 41) * 2.5;
            seat.box(stage, p, [w, ht, d], h < 0.4 ? LIME_D : LIME, b);
            stage._mat = MAT.ROOF;
            seat.prism(stage, vadd(p, a.u, ht), [w + 0.4, 1.5, d + 0.4], h < 0.5 ? TILE : TILE_D, b);
            stage._mat = 0;   // plain: limewash must not be greyed by the concrete layer
          }
          // Church on the uphill (+r) spine, clear of the house row.
          const c = vadd(a.c, a.r, 10);
          seat.box(stage, c, [11, 8, 18], LIME, b);
          // Campanile separated by a 2 m gap along t (church ends at t−9,
          // camp half-depth 3 → centre at t−14) — a flush/overlapping join
          // still read as flatCoplanar.
          const camp = vadd(c, a.t, -14);
          seat.box(stage, camp, [6, 17, 6], LIME, b);
          seat.box(stage, vadd(vadd(camp, a.u, 12.5), a.r, -3.1),
            [0.3, 3.2, 3.0], [0.16, 0.16, 0.18], b);        // belfry opening
          stage._mat = MAT.ROOF;
          seat.prism(stage, vadd(c, a.u, 8), [11.5, 2.6, 18.5], TILE, b);
          addFrustum(stage, vadd(camp, a.u, 17), 4.4, 0.5, 3.2, TILE_D, 4, b);
          stage._mat = 0;
        }, { required: true });
      }
      {
        // A DEPÓSITO DE ÁGUA, not a lighthouse: Cabo Raso and Santa Marta are
        // 7 km away on the actual coast. What does stand over every Portuguese
        // town of this size is the elevated water tank — a tall pale cylinder
        // outfield accent that is really there.
        const a = anchor(K(0.62), -1, 150), b = [a.r, a.u, a.t];
        modelGroup("estoril-deposito", {
          center: vadd(a.c, a.u, 13), size: [20, 32, 40], basis: b,
        }, (stage) => {
          stage._mat = 0;   // plain: limewash must not be greyed by the concrete layer
          addFrustum(stage, a.c, 2.6, 2.1, 17, LIME, 10, b);                        // shaft
          seat.cyl(stage, vadd(a.c, a.u, 8.5), 2.35, 0.5, LIME_D, 10, b);           // mid collar
          addFrustum(stage, vadd(a.c, a.u, 17), 3.0, 4.6, 5.4, LIME, 12, b);        // flared tank underside
          seat.cyl(stage, vadd(a.c, a.u, 22.4), 4.6, 2.6, LIME, 12, b);             // tank barrel
          seat.cyl(stage, vadd(a.c, a.u, 21.2), 4.75, 0.35, LIME_D, 12, b);         // shadow band
          stage._mat = MAT.ROOF;
          seat.cyl(stage, vadd(a.c, a.u, 25.0), 4.8, 0.4, TILE_D, 12, b);           // cap slab
          seat.cone(stage, vadd(a.c, a.u, 25.4), 3.6, 1.6, TILE_D, 12, b);
          stage._mat = 0;   // plain: limewash must not be greyed by the concrete layer
          seat.cyl(stage, vadd(a.c, a.u, 27.0), 0.5, 1.4, [0.42, 0.42, 0.44], 6, b); // vent stack
          const cot = vadd(a.c, a.t, 11);
          seat.box(stage, cot, [9, 4.2, 12], LIME, b);                              // pump house
          stage._mat = MAT.ROOF;
          seat.prism(stage, vadd(cot, a.u, 4.2), [9.5, 1.5, 12.5], TILE, b);
          stage._mat = 0;
        }, { required: true });
      }
      {
        // Moinho kept as an existing landmark. UNCERTAIN as a circuit feature:
        // web search found no windmill on the Autódromo itself (Alcabideche
        // has historic mills a few km away). Leave prior model as-is; do not
        // extend. Brief wave-6.
        const a = anchor(K(0.44), 1, 118), b = [a.r, a.u, a.t];
        modelGroup("estoril-moinho", {
          center: vadd(a.c, a.u, 8), size: [18, 20, 18], basis: b,
        }, (stage) => {
          stage._mat = MAT.STONE;
          addFrustum(stage, a.c, 3.4, 2.6, 7.5, LIME, 9, b);
          stage._mat = MAT.ROOF;
          seat.cone(stage, vadd(a.c, a.u, 7.5), 3.2, 2.6, TILE_D, 9, b);
          stage._mat = MAT.WOOD;
          // Four sails on a hub facing out from the hill.
          const hub = vadd(vadd(a.c, a.u, 8.4), a.t, -3.0);
          for (let i = 0; i < 4; i++) {
            const ang = i * 1.5708 + 0.4;
            const dr = Math.cos(ang), du = Math.sin(ang);
            const mid = vadd(vadd(hub, a.r, dr * 3.6), a.u, du * 3.6);
            addBox(stage, mid, [Math.abs(dr) * 7 + 0.35, Math.abs(du) * 7 + 0.35, 0.25],
              [0.62, 0.55, 0.44], b);
          }
          stage._mat = 0;
        }, { required: true });
      }
      // Camera masts.
      for (const [s, side, gap] of [[0.030, -1, 24], [0.078, -1, 40], [0.900, 1, 34]]) {
        const a = anchor(K(s), side, gap);
        addCyl(out, a.c, 0.19, 16, [0.22, 0.22, 0.25], 6, [a.r, a.u, a.t]);
        addBox(out, vadd(a.c, a.u, 16.4), [1.3, 0.6, 2.6], [0.94, 0.92, 0.82], [a.r, a.u, a.t]);
      }
      // Pine belts: stone pines only (forestEdge's stacked-cone firs are a
      // northern look, wrong for Sintra's Atlantic coast).
      every(12, (k) => {
        const s = k / n;
        if (!((s >= 0.12 && s <= 0.32) || (s >= 0.48 && s <= 0.90))) return;
        for (const side of [-1, 1]) {
          const h = hash(k * 41 + side * 7);
          if (h < 0.44) continue;
          stonePine(k, side, 24 + h * 14, 10 + h * 6, h < 0.77 ? PINE : PINE_D);
          if (h > 0.78)
            stonePine(k, side, 40 + h * 16, 9 + h * 5, PINE_D);
        }
      });

      // ── HAIRPIN MEADOW (0.34–0.46) — the one open stretch was bare grass.
      // Scattered cork oaks (sobreiros): the low, spreading, dark-crowned tree
      // of the Portuguese plateau, kept 40 m+ back so the hairpin sightline
      // stays open. acacia()'s flat umbrella + low fork is the closest form.
      // Far scrub only (28 m+) — near-curb meadow bushes clip the along hedge.
      every(14, (k) => {
        const s = k / n;
        if (s < 0.345 || s > 0.455) return;
        const h = hash(k * 59 + 7);
        if (h < 0.40) return;
        acacia(k, h < 0.75 ? -1 : 1, 40 + h * 30, 6 + h * 3,
          h < 0.65 ? [0.20, 0.27, 0.15] : [0.17, 0.23, 0.13],
          { spread: 1.25, barkCol: [0.36, 0.24, 0.17] });
      });
      every(14, (k) => {
        const s = k / n;
        if (s < 0.345 || s > 0.455) return;
        const h = hash(k * 113 + 3);
        if (h < 0.42) return;
        bush(k, h < 0.55 ? -1 : 1, 28 + h * 16, h < 0.6 ? SCRUB : SCRUB_D);
      });
      // Braking boards into the hairpin and the high camera over it.
      sponsorHoarding(0.388, 0.412, -1, 9, { h: 1.2, step: 12, palette: BOARDS });
      cameraTower(K(0.430), 1, 26, { h: 14, col: [0.58, 0.60, 0.64] });
      cameraTower(K(0.700), -1, 24, { h: 12, col: [0.58, 0.60, 0.64] });
      if (circuitKit) {
        circuitKit.recoveryBay({
          id: "kit:estoril:hairpin-recovery", frac: 0.405, side: -1, gap: 30, size: [12, 5, 16],
        });
      }
    };
