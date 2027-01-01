/* Apex 26 — ZANDVOORT scenery (data only), split out of js/circuits/zandvoort.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds; all 40 together were 1,083 KB of the boot wall for
   a player who races one of them. tools/manifest.cjs and
   tests/unit/load-order.test.mjs hold the lockstep. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["zandvoort"] =
  function (api) {
      const { K, out, MAT, n, pyMin, seat, track,
              addBox, addCyl, addPrism, addCone, addFrustum, addMountain, anchor, vadd, onTrack, hash, every,
              along, bowlSeatWall,
              modelGroup, waterField, groundPatch, peak, bush, terrainYAt, hedge, grandstandEx, tower,
              pine, forestEdge,
              fence, guardrail, tyreWall, billboard, gantry, marshalPost, recordBarrier, sponsorHoarding, landmarkKit,
              groundAt } = api;

      const sand      = [0.81, 0.75, 0.58];
      const sandDk    = [0.71, 0.65, 0.48];
      const sandLt    = [0.87, 0.81, 0.64];
      const marramG   = [0.33, 0.49, 0.24];   // marram grass green
      const marramT   = [0.67, 0.63, 0.41];   // marram grass tan
      const seaCol    = [0.18, 0.40, 0.56];   // North Sea blue-grey
      const beachCol  = [0.89, 0.83, 0.66];   // wet-sand beach
      const orange    = [0.96, 0.42, 0.02];   // Verstappen-orange crowd
      const fenceCol  = [0.74, 0.76, 0.80];
      const railRW    = [0.86, 0.20, 0.18];   // red/white armco
      const kerbRed   = [0.80, 0.14, 0.14];
      const kerbWht   = [0.92, 0.92, 0.92];
      const { bankedKerbStrip } = api;
      // Corner tyre walls (gap 8) on each corner's OUTSIDE; run-off and the
      // sources are with RUNOFF further down. [s0, s1, side, cap colour].
      const CORNER_WALLS = [
        [0.076, 0.100, -1, [0.88, 0.42, 0.06]],   // Tarzan
        [0.158, 0.177, -1, [0.92, 0.92, 0.92]],   // Gerlachbocht
        [0.198, 0.220,  1, [0.88, 0.42, 0.06]],   // Hugenholtz
        [0.385, 0.408, -1, [0.18, 0.40, 0.65]],   // Scheivlak
        [0.476, 0.496, -1, [0.18, 0.40, 0.65]],   // T8
        [0.525, 0.546, -1, [0.18, 0.40, 0.65]],   // T9
        [0.898, 0.925, -1, [0.86, 0.38, 0.04]],   // Arie Luyendyk
      ];
      // A verge bush within 2.5 m of a corner wall's line grew through it.
      const nearWall = (s, side, gap) => CORNER_WALLS.some(([s0, s1, sd]) =>
        sd === side && s >= s0 - 0.004 && s <= s1 + 0.004 && gap < 10.5);

      for (const [i, s] of [0.30, 0.38, 0.46, 0.54, 0.62, 0.70, 0.78].entries()) {
        // waterField, not one waterSurface box: a 150 m box is rejected WHOLE
        // when any corner nears the lap, and north-sea-1/-2/-5 never landed
        // (footprint-rejected baseline, #7292). Same 310-460 m band, ±75 m of
        // lap, rejected per 25 m cell instead.
        waterField(K(s), 1, 310, 460, 75, 25, seaCol, {
          id: `north-sea-${i}`,
        });
        groundPatch(K(s), 1, 225, [72, 0.5, 105], beachCol, {
          id: `beach-band-${i}`,
          samples: 6,
        });
      }

      // DUNE BELT — the dominant visual.  The circuit weaves through the
      // Zandvoort dune belt; mounds should feel close, sandy and textured.
      //
      // Three sparse, broad layers. Dunes are low coastal landforms, not a
      // continuous ring of Alpine pyramids.
      //
      // All use anchor() so they sit on the terrain surface, never float.
      // mountain() baseY = a.c[1] (terrain-anchored ground Y at that lateral dist).

      // dune(): mountain() minus the skirts nobody can see. mountain()'s skirt
      // frustum stands at baseY - 2 with height 0.18 h, so under an 11 m dune
      // (most here) its top ring lies under the sand: 130 buried prims
      // (ground-audit) that the hidden-face strip already discarded. Same
      // fit/shrink rule and same skirt as mountain(); the skirt is emitted
      // only where some of its top ring (0.42 w) clears the ground.
      const ROAD_SKIRT = 2.6;
      const dune = (x, z, baseY, w, h, opts) => {
        const rough = opts.rough != null ? opts.rough : 0.34;
        const reach = (ww) => ROAD_SKIRT +
          Math.max(ww * 0.62, ww * 0.5 * (1 + 0.7 * rough) * (1 + 0.35 * rough));
        let fit = w;
        for (let i = 0; i < 6 && onTrack(x, z, reach(fit)); i++) fit *= 0.88;
        if (onTrack(x, z, reach(fit))) return;
        if (fit < w) h *= Math.sqrt(fit / w);
        w = fit;
        const top = baseY - 2 + h * 0.18;
        let seen = false, judged = 0;
        for (let i = 0; i <= 9 && !seen; i++) {
          const ang = i / 9 * 6.2832, rr = i === 9 ? 0 : w * 0.42;
          // Use the rendered terrain footprint: the outer ribbon ends within some rings.
          const g = terrainYAt(x + Math.cos(ang) * rr, z + Math.sin(ang) * rr);   // raw on purpose / a probe, not a foot (#7874)
          if (g == null) continue;          // off the ribbon: no ground to judge by
          judged++;
          seen = g - top <= 0.02;
        }
        if (!judged) seen = true;
        if (seen) addFrustum(out, [x, baseY - 2, z], w * 0.62, w * 0.42, h * 0.18, opts.forest, 9, null);
        addMountain(out, [x, baseY, z], w * 0.5, h, opts);
      };

      every(55, (k) => {
        const frac = k / n;
        const midLap = frac >= 0.20 && frac <= 0.58;
        for (const side of [-1, 1]) {
          let dist = midLap
            ? 42 + hash(k * 72 + side) * 26     // 42–68 m — sand-first
            : 80 + hash(k * 72 + side) * 30;    // 80–110 m
          if (side === 1 && frac >= 0.61 && frac <= 0.67) dist += 56;
          const a = anchor(k, side, dist);
          if (onTrack(a.c[0], a.c[2], 18)) continue;
          const h = (midLap ? 4 : 5) + hash(k * 73 + side) * (midLap ? 7 : 8);
          const w = (midLap ? 34 : 42) + hash(k * 74 + side) * (midLap ? 26 : 34);
          dune(a.c[0], a.c[2], a.c[1], w, h, {
            seg: 10, seed: k * 13 + side, rough: 0.35, snowline: 2,
            forest: marramT, rock: sandDk, snow: sand,
          });
        }
      });

      // 1b. Extra close sand shoulders on the mid-lap dune weave
      every(42, (k) => {
        const frac = k / n;
        if (frac < 0.22 || frac > 0.56) return;
        for (const side of [-1, 1]) {
          if (hash(k * 88 + side) > 0.30) continue;
          const dist = 42 + hash(k * 89 + side) * 18;
          const a = anchor(k, side, dist);
          const w = 30 + hash(k * 90 + side) * 18;
          const h = 3 + hash(k * 91 + side) * 5;
          dune(a.c[0], a.c[2], a.c[1], w, h, {
            seg: 10, seed: k * 17 + side, rough: 0.25, snowline: 2,
            forest: marramT, rock: sandDk, snow: sand,
          });
        }
      });

      // 2. Mid dune ridge band — slightly larger, set back further
      every(72, (k) => {
        for (const side of [-1, 1]) {
          const frac = k / n;
          let dist = 120 + hash(k * 81 + side) * 38;  // 120–158 m
          if (side === 1 && frac >= 0.61 && frac <= 0.67) dist += 70;
          const a = anchor(k, side, dist);
          if (onTrack(a.c[0], a.c[2], 18)) continue;
          const w = 58 + hash(k * 83 + side) * 42;
          const h = 8 + hash(k * 82 + side) * 10;
          dune(a.c[0], a.c[2], a.c[1], w, h, {
            seg: 10, seed: k * 19 + side, rough: 0.28, snowline: 2,
            forest: marramT, rock: sandDk,
            snow: hash(k * 84 + side) < 0.5 ? sand : sandLt,
          });
        }
      });

      // 3. Far backdrop dunes — distant horizon, rooted at pyMin.
      // peak() rejects a foot whose corners (w * 1.061 + 2.6) reach ANY leg, and
      // this lap is compact: 160-260 m out, some other leg is usually within a
      // 110-180 m dune's reach, so 35 of the 66 sites built nothing. Each site
      // now probes with peak()'s own guard (plus 1 m) and takes the first fit:
      // inland (left) the anchor walks OUT 70/140 m before the foot shrinks;
      // seaward (right, 0.28-0.80 — the North Sea band stands 235-385 m out)
      // it may only pull IN, then shrink in 0.8 steps down to a 40 m hillock.
      // Height follows sqrt(w / w0) so a shrunken dune keeps a plausible slope.
      every(130, (k) => {
        const frac = k / n;
        for (const side of [-1, 1]) {
          const dist0 = 160 + hash(k * 42 + side) * 100;  // 160–260 m
          const w0 = 110 + hash(k * 43 + side) * 70;
          const h0 = 10 + hash(k * 44 + side) * 10;
          const seaward = side === 1 && frac >= 0.28 && frac <= 0.80;
          const steps = side < 0 ? [0, 70, 140] : (seaward ? [0, -40, -70] : [0, -40, -70, 70, 140]);
          let placed = false;
          for (const dd of steps) {
            const a = anchor(k, side, dist0 + dd);
            for (let w = w0; w >= 40; w *= 0.8) {
              if (onTrack(a.c[0], a.c[2], w * 1.061 + 3.6)) continue;
              peak(a.c[0], a.c[2], pyMin, w, h0 * Math.sqrt(w / w0), sand);
              placed = true;
              break;
            }
            if (placed) break;
          }
        }
      });

      const pineCol  = [0.16, 0.34, 0.12];   // dark coastal pine
      const pineCol2 = [0.20, 0.38, 0.14];   // slightly lighter broadleaf scrub

      // Inland-side dune pine belt — thinned mid-lap so sand + marram dominate
      forestEdge(0.22, 0.46,  1, 65, { density: 0.28, hMin: 6, hMax: 11,
                                       col: pineCol, col2: pineCol2, pineFrac: 0.88 });
      forestEdge(0.22, 0.46, -1, 52, { density: 0.24, hMin: 5, hMax: 10,
                                       col: pineCol, col2: pineCol2, pineFrac: 0.85 });
      forestEdge(0.56, 0.82,  1, 65, { density: 0.32, hMin: 6, hMax: 12,
                                       col: pineCol, col2: pineCol2, pineFrac: 0.80 });
      forestEdge(0.56, 0.82, -1, 48, { density: 0.26, hMin: 5, hMax: 10,
                                       col: pineCol, col2: pineCol2, pineFrac: 0.82 });
      // Thinner pine fringe on the approaches to the grandstand complex
      forestEdge(0.88, 0.99,  1, 28, { density: 0.28, hMin: 5, hMax: 9,
                                       col: pineCol, col2: pineCol2, pineFrac: 0.75 });

      every(6, (k) => {
        for (const side of [-1, 1]) {
          if (hash(k * 61 + side * 5) > 0.40) continue;   // ~60% density
          const baseX = 10 + hash(k * 62 + side) * 8;     // 10–18 m from verge
          const a = anchor(k, side, baseX);
          if (onTrack(a.c[0], a.c[2], 3)) continue;
          const tuft = hash(k * 63 + side) < 0.5 ? marramG : marramT;
          const b = [a.r, a.u, a.t];
          const cnt = 3 + (hash(k * 64 + side) < 0.4 ? 1 : 0);
          for (let i = 0; i < cnt; i++) {
            const off = (i - (cnt - 1) / 2) * 1.2;
            const h = 1.6 + hash(k * 65 + i + side) * 0.7;
            addPrism(out, vadd(a.c, a.t, off), [0.7, h, 0.8], tuft, b);
          }
        }
      });

      // Marram dune-hedge — staggered short hedge() runs so consecutive
      // segments do not share one lateral face plane (ground-audit
      // flatCoplanar: 15 spots on the six former continuous hedge() calls).
      // Each chunk is ~one along-step long; gap jitters ±0.8 m between chunks.
      // Still api.hedge() so barrierClear / tyre-wall yield stays intact.
      // The chicane bowl walls (bowlSeatWall 0.700–0.730 L, 0.742–0.775 R, gap
      // 24) stand where the 22/26 m hedges run: the hedge chunks were built
      // straight through the seating mass. The dune grass stops at the bowl.
      // The last three (+1 side) are where the lap brings ANOTHER stretch of
      // road within 5 m of the hedge line (hedge()'s onTrack(…, 5) guard):
      // 0.196-0.198 (26 m run past Hugenholtz), 0.288-0.311 (32 m run at
      // Hunserug) and 0.656-0.673 (26 m run). The engine dropped those 66
      // segments every build (verify-track guard drops, 2026-10-18).
      const HEDGE_SKIP = [[0.687, 0.738, -1], [0.737, 0.782, 1],
                          [0.194, 0.200, 1], [0.286, 0.313, 1], [0.654, 0.675, 1]];
      const marramHedge = (s0, s1, side, gap, h, col) => {
        const step = 5 / track.total;
        let i = 0;
        for (let s = s0; s < s1 - step * 0.4; s += step, i++) {
          const e = Math.min(s + step * 0.88, s1);
          if (HEDGE_SKIP.some(([a, b, sd]) => sd === side && e > a && s < b)) continue;
          const gJ = gap + (hash(i * 11.3 + side * 7 + s0 * 40) - 0.5) * 1.6;
          const hJ = h * (0.92 + hash(i * 5.1 + side) * 0.16);
          hedge(s, Math.min(s + step * 0.88, s1), side, gJ, hJ, col);
        }
      };
      marramHedge(0.10, 0.19, 1,  26, 1.6, marramT);   // ends at Hugenholtz: its outside backs onto the paddock (#7920)
      marramHedge(0.22, 0.55, 1,  32, 1.1, marramT);   // mid-lap thin
      marramHedge(0.20, 0.58, -1, 28, 1.1, marramG);   // mid-lap thin
      marramHedge(0.55, 0.85, 1,  26, 1.5, marramG);
      marramHedge(0.65, 0.98, -1, 22, 1.5, marramT);
      marramHedge(0.80, 0.95, 1,  28, 1.4, marramG);

      // The orange campsites (modelGroup below, 25 x 34 m at 44 m out) are
      // reached by the verge bushes of the stretch the lap brings past them:
      // a bush grew through a tent at 0.188. No bush inside a camp's ground.
      const CAMPS = [[0, 0.205, -1], [1, 0.815, -1]];
      const campC = CAMPS.map(([, s, side]) => anchor(K(s), side, 44).c);
      every(8, (k) => {
        for (const side of [-1, 1]) {
          if (hash(k * 51 + side) > 0.35) continue;   // ~65% density
          const bd = 7 + hash(k * 52 + side) * 12, bp = anchor(k, side, bd).c;
          if (campC.some((c) => Math.hypot(c[0] - bp[0], c[2] - bp[2]) < 22)) continue;
          if (nearWall(k / n, side, bd)) continue;
          bush(k, side, bd,
               hash(k * 53 + side) < 0.5 ? marramG : marramT);
        }
      });

      // GRANDSTANDS — Orange Army Verstappen fans; Dutch GP sells out every year.
      // Positions chosen to not cluster (different s fractions, no duplicates).
      // Upgraded from the legacy grandstand() (one grey template, varying only
      // len + shell/shellLt — two near-identical greys) to grandstandEx(), which
      // rotates through the def's standSet ("orange"/"alu"/"scaffold") so the
      // permanent main stands, bare-aluminium temporary bleachers and Oranje-
      // liveried decks read as different structures. `crowd` is passed
      // explicitly as `orange` throughout — every seat in the ground is packed
      // with Verstappen fans regardless of the stand's own material, so only
      // the structure varies, never the crowd tint.
      // MODULAR DUNE DECK — the form grandstandEx structurally cannot make.
      // Two thirds of Zandvoort's capacity is trucked in and bolted together for
      // the weekend: a Nussli-style steel frame standing straight on the sand,
      // seat decks clipped onto it, open lattice below. Only the
      // pit straight and Tarzan carry a short upper module. grandstandEx always
      // emits a 10 m back shell and (bar roof:"none") a slab, so every stand it
      // makes reads permanent. These read exactly as temporary, which is what
      // separates a dune circuit from a Tilke campus.
      const duneDeck = (id, s, side, gap, bays, opts) => {
        opts = opts || {};
        const rows = opts.rows || 7, pitch = 6.0, len = bays * pitch;
        const a = anchor(K(s), side, gap + 4), b = [a.r, a.u, a.t];
        const IN = -side;                       // +1 along a.r points at the track
        const topH = 1.4 + rows * 1.32;
        const half = (len / 2) / track.total;
        recordBarrier(s - half, s + half, side, gap);
        modelGroup(id, {
          center: vadd(a.c, a.u, topH * 0.55 + (opts.upper ? 0.5 : 0)),
          size: [14, topH + (opts.upper ? 5.5 : 4.5), len + 5.6],
          basis: b,
        }, (stage) => {
          const TUBE = [0.62, 0.64, 0.67], DECK = [0.55, 0.57, 0.60];
          // One continuous raker per bay line replaces two separate rails.
          // Its upper edge meets each tread at the back of the 1.3 m pan.
          const slope = IN * 1.32 / 1.25, scale = Math.hypot(1, slope);
          const rake = a.r.map((v, i) => (v - slope * a.u[i]) / scale);
          const normal = a.u.map((v, i) => (v + slope * a.r[i]) / scale);
          stage._mat = MAT.METAL;
          for (let i = 0; i <= bays; i++) {
            const p = vadd(a.c, a.t, (i - bays / 2) * pitch);
            seat.cyl(stage, vadd(p, a.r, IN * -4.2), 0.16, topH, TUBE, 4, b);
            seat.cyl(stage, vadd(p, a.r, IN * 0.2), 0.16, topH * 0.72, TUBE, 4, b);
            seat.cyl(stage, vadd(p, a.r, IN * 4.2), 0.16, topH * 0.34, TUBE, 4, b);
            addBox(stage, vadd(p, a.u, 4.49), [8.45 * scale, 0.18, 0.21], DECK, [rake, normal, a.t]);
          }
          for (let t = 0; t < rows; t++) {
            const lat = IN * (4.0 - t * 1.25), y = 1.1 + t * 1.32;
            stage._mat = MAT.METAL;
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y), [1.3, 0.16, len], DECK, b);
            stage._mat = MAT.FABRIC;
            seat.box(stage, vadd(vadd(a.c, a.r, lat), a.u, y + 0.16),
              [1.0, 0.55, len - 1.2], orange, b);
            for (let j = 0; j * 0.95 < len - 2.5; j++) {
              const h2 = hash(K(s) * 13 + t * 71 + j * 23);
              if (h2 < 0.34) continue;
              seat.box(stage, vadd(vadd(vadd(a.c, a.r, lat), a.t, -len / 2 + 1.2 + j * 0.95),
                a.u, y + 0.71), [0.55, 0.95, 0.45],
                h2 > 0.72 ? orange : (h2 > 0.5 ? [0.94, 0.90, 0.82] : [0.20, 0.22, 0.28]), b);
            }
          }
          stage._mat = MAT.FABRIC;
          addBox(stage, vadd(vadd(a.c, a.r, IN * 4.4), a.u, 0.85),
            [0.12, 1.7, len], opts.fascia || [0.94, 0.92, 0.88], b);   // top 5 cm under row 0's seats
          // The back of a temporary deck is as legible from a return
          // bend as the track face. Alternate inclined bay braces between
          // the square-section posts without filling the open undercroft.
          const at = (r, y, t) => vadd(vadd(vadd(a.c, a.r, IN * r), a.u, y), a.t, t);
          stage._mat = MAT.METAL;
          for (let j = 0; j < bays; j++) {
            const z = (j + 0.5 - bays / 2) * pitch;
            const h = topH - 1.53, span = Math.hypot(h, pitch), dir = j % 2 ? 1 : -1;
            const up = a.u.map((v, n) => (h * v + dir * pitch * a.t[n]) / span);
            const side = a.t.map((v, n) => (h * v - dir * pitch * a.u[n]) / span);
            addBox(stage, at(-4.22, 0.83 + h / 2, z), [0.19, span, 0.24], TUBE, [a.r, up, side]);
          }
          // Oranje header with blue end panels and a bright rail.
          addBox(stage, at(-4.17, topH - 0.53, 0), [0.32, 1.23, len + 0.24], orange, b);
          addBox(stage, at(-4.16, topH + 0.17, 0), [0.38, 0.2, len + 0.35], TUBE, b);
          for (const sign of [-1, 1])
            addBox(stage, at(-4.18, topH - 0.47, sign * (len / 2 - 2.38)),
              [0.41, 1.18, 4.62], [0.11, 0.23, 0.42], b);
          // Temporary modules inspired by the Tarzan Paddock Club and
          // panoramic pit lounges (dutchgp.com, circuitzandvoort.nl).
          // Both span two bays on the header, leaving the dunes visible below.
          const navy = [0.08, 0.16, 0.26], white = [0.94, 0.94, 0.90];
          if (opts.upper === "panorama") {
            addBox(stage, at(-4, topH + 0.38, 9), [4.68, 0.43, 12.48], navy, b);
            stage._mat = MAT.GLASS;
            addBox(stage, at(-4.1, topH + 1.58, 9), [3.92, 2.07, 11.7], [0.16, 0.38, 0.49], b);
            stage._mat = MAT.METAL;
            for (const z of [3.2, 6.1, 9, 11.9, 14.8])
              addBox(stage, at(-2.1, topH + 1.56, z), [0.23, 2.25, 0.2], white, b);
            addBox(stage, at(-3.63, topH + 2.79, 9), [5.78, 0.47, 12.94], white, b);
            addBox(stage, at(-0.74, topH + 2.69, 9), [0.26, 0.48, 13.08], orange, b);
            addBox(stage, at(-3.85, topH + 1.52, 3.12), [0.28, 2.13, 0.23], navy, b);
            // Outriggers carry the white roof past the glazing.
            for (const z of [3.2, 9, 14.8])
              addBox(stage, at(-1.59, topH + 2.47, z), [1.65, 0.24, 0.26], navy, b);
            // Dutch tricolour on the short end facing the straight.
            for (const [y, col] of [[0.95, navy], [1.54, white], [2.13, kerbRed]])
              addBox(stage, at(-5.02, topH + y, 3.09), [1.92, 0.58, 0.21], col, b);
          } else if (opts.upper === "windbreak") {
            // A windward screen and three exposed timber cantilevers support
            // a pitched sail over the approach end of the pit-straight deck.
            stage._mat = MAT.WOOD;
            const timber = [0.63, 0.42, 0.22];
            const run = a.r.map((v, i) => (v + 0.16 * a.u[i]) / Math.hypot(1, 0.16));
            const up = a.u.map((v, i) => (v - 0.16 * a.r[i]) / Math.hypot(1, 0.16));
            const brace = a.r.map((v, i) => (v + a.u[i]) * Math.SQRT1_2);
            const cross = a.u.map((v, i) => (v - a.r[i]) * Math.SQRT1_2);
            for (const z of [-15, -9, -3]) {
              addBox(stage, at(-3.47, topH + 1.29, z), [2.1, 0.19, 0.22], navy, [brace, cross, a.t]);
              addBox(stage, at(-4.2, topH + 1.04, z), [0.32, 1.88, 0.32], timber, b);
              addBox(stage, at(-2, topH + 2.19, z), [5.72, 0.32, 0.24], timber, [run, up, a.t]);
            }
            stage._mat = MAT.GLASS;
            addBox(stage, at(-4.24, topH + 1.01, -9), [0.14, 1.64, 11.92], [0.23, 0.48, 0.58], b);
            stage._mat = MAT.FABRIC;
            addBox(stage, at(-2, topH + 2.42, -9), [6.03, 0.22, 13.33], white, [run, up, a.t]);
            addBox(stage, at(0.96, topH + 2.66, -9), [0.2, 0.59, 13.5], navy, b);
          }
          stage._mat = MAT.METAL;
          // Bolt-on stair tower at one end — always visible on a modular build.
          const st = vadd(vadd(a.c, a.t, len / 2 + 1.2), a.r, IN * -2.5);
          for (const off of [-1.25, 1.25]) {
            for (const edge of [-1.08, 1.08])
              seat.cyl(stage, vadd(vadd(st, a.t, off), a.r, edge), 0.14, topH, TUBE, 4, b);
          }
          for (let f2 = 0; f2 < rows; f2++) {
            // Alternate landings across a dogleg stair. The folded flights
            // meet the next platform instead of stacking disconnected slabs.
            const dir = f2 % 2 ? 1 : -1, level = 1.1 + f2 * 1.32;
            addBox(stage, vadd(vadd(st, a.u, level), a.r, dir * 0.96), [0.72, 0.13, 2.6], DECK, b);
            if (f2 === rows - 1) continue;
            const slope = Math.hypot(1.32, 1.26);
            const run = a.r.map((v, n) => (v * 1.26 - dir * a.u[n] * 1.32) / slope);
            const up = a.u.map((v, n) => (v * 1.26 + dir * a.r[n] * 1.32) / slope);
            addBox(stage, vadd(vadd(st, a.u, level + 0.66), a.t, dir * 0.61),
              [slope, 0.16, 1.14], DECK, [run, up, a.t]);
          }
          stage._mat = 0;
        });
      };

      grandstandEx(0.01, -1,  16, 36, null, orange,
        { livery: "steel", tiers: 2, roof: "cantilever", suites: true, endWalls: true, pylons: true }); // main pit straight L, facing the pits (largest, permanent grandstand)
      duneDeck("zandvoort-deck-tarzan", 0.05, 1, 14, 5,
        { rows: 7, upper: "panorama", fascia: [0.96, 0.42, 0.02] });   // Tarzan hairpin R
      grandstandEx(0.09, -1,  14, 26, null, orange,
        { livery: "orange", roof: "flat" }); // Tarzan exit L
      // Hugenholtz's outside (+1) backs onto the pit building (OSM: Pitgebouw 18-46 m off the
      // straight, the hairpin 43 m), so its stand stands inside the bowl (#7920).
      grandstandEx(0.205, -1,  14, 38, null, orange,
        { livery: "steel", tiers: 2, roof: "cantilever", endWalls: true }); // Hugenholtz inside (-1)
      duneDeck("zandvoort-deck-hugenholtz", 0.236, 1, 16, 5,
        { rows: 6, fascia: [0.92, 0.90, 0.86] });   // Hugenholtz exit R
      grandstandEx(0.48, -1,  28, 34, null, orange,
        { livery: "orange", roof: "truss" }); // Scheivlak approach L (gap was 28 in previous pass)
      grandstandEx(0.53,  1,  18, 28, null, orange,
        { livery: "alu", roof: "none", endWalls: true });
      grandstandEx(0.588, 1,  14, 42, null, orange,
        { livery: "steel", tiers: 2, roof: "cantilever", endWalls: true, pylons: true }); // T9 Mastersbocht outside (+1)
      grandstandEx(0.865, 1,  42, 36, null, orange,
        { livery: "alu", roof: "none" }); // Luyendyk approach R (gap 36→42: banked corner clearance) — uncovered temporary bleacher
      grandstandEx(0.915, 1,  28, 80, null, orange,
        { livery: "orange", tiers: 2, roof: "cantilever", suites: true, endWalls: true, pylons: true }); // Arie Luyendyk banked R (massive) (gap 22→28: VERY banked, roof overhang)
      grandstandEx(0.96,  1,  28, 32, null, orange,
        { livery: "scaffold", roof: "flat", pylons: true }); // (gap 22→28: post-banked transition)
      duneDeck("zandvoort-deck-pitstraight", 0.97, -1, 22, 5,
        { rows: 6, upper: "windbreak", fascia: [0.16, 0.20, 0.34] });   // pit straight L

      bowlSeatWall(0.405, 0.445, -1, 22, {
        h: 5.5, thick: 2.2, shell: sandDk, step: 9,
        crowdCols: [orange, [1.00, 0.58, 0.08], [0.88, 0.24, 0.02]],
      });
      // 0.73–0.76 is a chicane (built curv: R ~20 m right at k766–776, then
      // R ~33 m left at k779–800). A 24 m-gap wall on a bend's INSIDE sits
      // ~3 m from the centre of curvature: its 9 m segments fanned into one
      // another (2.0 m deep). Left wall: the straight approach (curv ~0.001,
      // ends on the right-hander's OUTSIDE). Right wall: the left-hander's
      // outside, from its turn-in.
      bowlSeatWall(0.692, 0.732, -1, 24, {
        h: 5.0, thick: 2.0, shell: sand, step: 9,
        crowdCols: [orange, [1.00, 0.64, 0.10], [0.82, 0.20, 0.02]],
      });   // Arena-In approach / T10 R outside
      bowlSeatWall(0.742, 0.778, 1, 24, {
        h: 5.0, thick: 2.0, shell: sand, step: 9,
        crowdCols: [orange, [1.00, 0.64, 0.10], [0.82, 0.20, 0.02]],
      });   // T11 L outside through Arena exit kink

      // Terrace 0 at 126 m, not 112: at 112 its footprint was rejected every
      // build and it never landed (footprint-rejected baseline, #7292).
      for (const [idx, s, dist] of [[0, 0.34, 126], [1, 0.675, 118]]) {
        const a = anchor(K(s), 1, dist), b = [a.r, a.u, a.t];
        modelGroup(`zandvoort-beach-terrace-${idx}`, {
          center: vadd(a.c, a.u, 4.5),
          size: [30, 10, 38],
          basis: b,
        }, (stage) => {
          stage._mat = MAT.WOOD;
          addBox(stage, vadd(a.c, a.u, 0.45), [28, 0.9, 36], [0.66, 0.52, 0.34], b);
          stage._mat = MAT.CONCRETE;
          addBox(stage, vadd(vadd(a.c, a.r, 5), a.u, 2.6),
                 [14, 4.4, 18], [0.91, 0.89, 0.82], b);
          stage._mat = MAT.GLASS;
          addBox(stage, vadd(vadd(vadd(a.c, a.r, -2.2), a.u, 2.8), a.t, 0),
                 [0.5, 2.4, 14], [0.30, 0.53, 0.63], b);
          stage._mat = MAT.ROOF;
          addPrism(stage, vadd(vadd(a.c, a.r, 5), a.u, 4.8),
                   [14.8, 1.8, 19], idx ? [0.88, 0.40, 0.18] : [0.20, 0.48, 0.65], b);
          // A striped retractable sunshade and a seaside wind screen on
          // timber posts, in the existing terrace footprint.
          const at = (r, y, t) => vadd(vadd(vadd(a.c, a.r, r), a.u, y), a.t, t);
          const stripe = idx ? orange : [0.16, 0.46, 0.62];
          stage._mat = MAT.WOOD;
          for (const z of [-7, -3.5, 0, 3.5, 7])
            addBox(stage, at(-6.76, 2.17, z), [0.21, 2.64, 0.21], [0.5, 0.37, 0.23], b);
          stage._mat = MAT.FABRIC;
          const r = a.r.map((v, n) => v * 0.98 + a.u[n] * 0.199);
          const up = a.u.map((v, n) => v * 0.98 - a.r[n] * 0.199);
          for (let j = 0; j < 8; j++) {
            const z = (j - 3.5) * 1.78;
            const col = j % 2 ? stripe : [0.97, 0.93, 0.82];
            addBox(stage, at(-4.51, 3.93, z), [5.14, 0.16, 1.77], col, [r, up, a.t]);
          }
          stage._mat = MAT.WOOD;
          addBox(stage, at(-6.77, 1.47, 0), [0.16, 1.17, 14.28], stripe, b);
          for (const off of [-12, 0, 12]) {
            stage._mat = MAT.METAL;
            addCyl(stage, vadd(vadd(a.c, a.t, off), a.u, 0.8),
                   0.10, 3.8, [0.48, 0.48, 0.46], 5, b);
            stage._mat = MAT.FABRIC;
            addCone(stage, vadd(vadd(a.c, a.t, off), a.u, 4.6),
                    3.2, 1.0, off === 0 ? orange : [0.94, 0.90, 0.72], 8, b);
          }
        });
      }

      for (const [idx, s, side] of CAMPS) {
        const a = anchor(K(s), side, 44), b = [a.r, a.u, a.t];
        modelGroup(`zandvoort-orange-camp-${idx}`, {
          center: vadd(a.c, a.u, 3.5),
          size: [25, 8, 34],
          basis: b,
        }, (stage) => {
          for (let i = -2; i <= 2; i++) {
            const p = vadd(vadd(a.c, a.t, i * 6), a.r, (i & 1) ? 3 : -2);
            stage._mat = MAT.FABRIC;
            // addPrism anchors at the BASE: at a.u 1.4 each tent hung 1.4 m
            // clear (ground-audit). Stand it on the ground under its own foot.
            const gy = groundAt(p[0], p[2]);
            addPrism(stage, gy != null ? [p[0], gy - 0.1, p[2]] : vadd(p, a.u, -0.1),
                     [4.4, 2.8, 4.8], i % 2 ? [0.94, 0.91, 0.82] : orange, b);
          }
          for (const off of [-13, 13]) {
            stage._mat = MAT.METAL;
            const pf = vadd(a.c, a.t, off), pg = groundAt(pf[0], pf[2]);
            const pb = pg != null ? [pf[0], pg - 0.3, pf[2]] : vadd(pf, a.u, -0.3);
            addCyl(stage, pb, 0.09, 6.8, [0.34, 0.34, 0.36], 5, b);
            stage._mat = MAT.FABRIC;
            // Flag flies FROM the pole (along t, inboard): offset 0.8 m across
            // it hung detached 4.5 m up.
            addBox(stage, vadd(vadd(pb, a.u, 5.9), a.t, -Math.sign(off) * 1.29),
                   [0.12, 1.6, 2.4], orange, b);
          }
        });
      }

      for (const [s0, s1, side] of [[0.255, 0.365, -1], [0.615, 0.728, -1]]) {   // 0.728: the chicane bowl wall (gap 24) begins at 0.700; bushes sit behind it
        along(s0, s1, 34, (k) => {
          const seed = k * 137 + side;
          // 32+: the -1 marram hedge runs at 28 m (2.4 m wide, +-0.8 jitter);
          // a 30 m bush (lobes ~2.3 m) grew into it at 0.316.
          bush(k, side, 32.5 + hash(seed) * 6,
               hash(seed + 1) < 0.5 ? marramG : marramT);
          if (hash(seed + 2) < 0.46)
            pine(k, side, 42 + hash(seed + 3) * 8,
                 6.5 + hash(seed + 4) * 2.5, pineCol);
        });
      }

      // Surf 1 at 0.42, not 0.43: at 0.43 its footprint was rejected every
      // build and it never landed (#7292).
      for (const [idx, s] of [0.31, 0.42, 0.56, 0.69].entries()) {
        const a = anchor(K(s), 1, 258), b = [a.r, a.u, a.t];
        modelGroup(`zandvoort-surf-${idx}`, {
          center: vadd(a.c, a.u, 0.25),
          size: [48, 1.0, 7],
          basis: b,
        }, (stage) => {
          stage._mat = MAT.FLAT;
          addBox(stage, vadd(a.c, a.u, 0.20), [46, 0.35, 2.2], [0.86, 0.91, 0.91], b);
          // Bottom 5.5 cm above the first line's: flush undersides z-fought.
          if (s === 0.56) return;   // the smaller foam line falls behind the dune here
          addBox(stage, vadd(vadd(a.c, a.u, 0.19), a.r, 4.5),
                 [38, 0.22, 1.2], [0.72, 0.84, 0.87], b);
        });
      }

      {
        const a = anchor(K(0.062), -1, 104), b = [a.r, a.u, a.t];
        const ORANJE = [0.96, 0.46, 0.06];
        const DARK   = [0.13, 0.13, 0.16];
        const TRUSS  = [0.72, 0.73, 0.76];
        modelGroup("zandvoort-fanzone-stage", {
          center: vadd(a.c, a.u, 9), size: [34, 22, 40], basis: b,
        }, (stage) => {
          // Deck, back wall and the LED screen that is the stage's real face.
          addBox(stage, vadd(a.c, a.u, 1.1), [16, 2.2, 30], DARK, b);
          addBox(stage, vadd(vadd(a.c, a.r, -7.4), a.u, 8.0), [1.6, 14, 30], DARK, b);
          addBox(stage, vadd(vadd(a.c, a.r, -6.4), a.u, 8.6), [0.5, 8.6, 22],
                 [0.30, 0.52, 0.86], b);
          stage._mat = MAT.METAL;
          for (const [dr, dt] of [[-7.0, -14], [7.0, -14], [-7.0, 14], [7.0, 14]]) {
            addCyl(stage, vadd(vadd(a.c, a.r, dr), a.t, dt), 0.34, 15.5, TRUSS, 5, b);
          }
          for (let i = 0; i < 7; i++) {
            addBox(stage, vadd(vadd(a.c, a.t, (i - 3) * 4.7), a.u, 15.2),
                   [15.5, 0.42, 0.42], TRUSS, b);
          }
          addBox(stage, vadd(a.c, a.u, 16.0), [17, 0.5, 31], DARK, b);
          // PA stacks flanking the deck, and a lighting bar of orange cans.
          for (const dt of [-12.5, 12.5]) {
            for (let j = 0; j < 4; j++) {
              addBox(stage, vadd(vadd(a.c, a.t, dt), a.u, 4.0 + j * 1.7),
                     [2.0, 1.5, 2.8], [0.07, 0.07, 0.09], b);
            }
          }
          for (let i = 0; i < 9; i++) {
            addBox(stage, vadd(vadd(a.c, a.t, (i - 4) * 3.3), a.u, 13.4),
                   [0.7, 0.9, 0.7], i % 2 ? ORANJE : [0.95, 0.92, 0.86], b);
          }
          stage._mat = 0;
          stage._mat = MAT.FABRIC;
          for (let r = 0; r < 7; r++) {
            for (let c = 0; c < 20; c++) {
              const hv = hash(r * 37 + c * 13);
              if (hv > 0.88) continue;
              addBox(stage, vadd(vadd(vadd(a.c, a.r, 6 + r * 2.6),
                                       a.t, (c - 9.5) * 1.7 + (hv - 0.5)), a.u, 0.9),
                     [0.7, 1.8, 0.6],
                     hv > 0.80 ? [0.95, 0.93, 0.88] : ORANJE, b);
            }
          }
          stage._mat = 0;
        });
      }

      // F1 Fanzone Ferris wheel — on-circuit festival wheel near Gate 2 /
      // behind the final corner (gpdestinations.com; scuderiafans trackside
      // guide; dutchgp.com 2026 wayfinding map lists "Ferris Wheel" next to
      // "F1 Fanzone Stage"). NOT the ~50 m village wheel at Badhuisplein
      // (Racefestival in town — dutchgp.com/zandvoort-racefestival).
      // Assumption: seat it beside the existing fanzone stage on side −1 near
      // S/F (T14 exit / pit-straight entry), ~120 m out — Gate-2 Fanzone
      // footprint relative to game turns is UNCERTAIN; height ~45 m (radius 20)
      // is approximate (on-circuit diameter not sourced).
      // Vegas pattern: local modelGroup + ±6 cm axis members (shared
      // ferrisWheel already does this; do not call it — we need a required id).
      // seg=10 (not 16): keeps props-tris growth under the 0.5 % ratchet.
      // Builder is closed over `a`/`hub`/`radius` so modelGroup(…, fn,
      // {required:true}) stays inside the contract test's 2200-char window.
      {
        const radius = 20;
        const k = K(0.048);
        const a0 = anchor(k, -1, 122);
        let hi = a0.c[1];
        for (const alongT of [-4, 0, 4]) {
          const q = vadd(a0.c, a0.t, alongT);
          const g = terrainYAt(q[0], q[2]);   // raw on purpose: 122 m out, past the ribbon; a miss keeps the anchor (3 misses, #7874)
          if (g != null) hi = Math.max(hi, g);
        }
        const lift = hi - a0.c[1] > 0.03 ? hi - a0.c[1] + 0.02 : 0;
        const a = Object.assign({}, a0, { c: vadd(a0.c, a0.u, lift) });
        const hub = vadd(a.c, a.u, radius + 5);
        const buildFerris = (stage) => {
          const rim = [];
          const seg = 10;
          const ORANJE = [0.96, 0.42, 0.02];
          const CREAM = [0.95, 0.93, 0.88];
          const RIM_COL = [0.62, 0.64, 0.70];
          stage._mat = MAT.METAL;
          // Flank the wheel with two trestles, clear of the cabins.
          for (const offset of [-2.2, 2.2]) {
            for (const alongT of [-4, 4]) {
              landmarkKit.wheelStrut(stage, {
                p0: vadd(a.c, a.t, alongT), p1: vadd(hub, a.u, -1.6), thick: 0.84,
                color: CREAM, offset, radial: a.r,
              });
            }
          }
          // Axis offset ±6 cm — landmarkKit.wheelStrut (structures.js ferris note).
          for (let i = 0; i < seg; i++) {
            const ang = i / seg * 6.2832;
            rim.push(vadd(vadd(hub, a.t, Math.cos(ang) * radius), a.u, Math.sin(ang) * radius));
          }
          const HUB_R = 1.8;
          for (let i = 0; i < seg; i++) {
            const d = [rim[i][0] - hub[0], rim[i][1] - hub[1], rim[i][2] - hub[2]];
            const L = Math.hypot(d[0], d[1], d[2]) || 1;
            const root = [hub[0] + d[0] / L * HUB_R, hub[1] + d[1] / L * HUB_R,
                          hub[2] + d[2] / L * HUB_R];
            landmarkKit.wheelStrut(stage, {
              p0: root, p1: rim[i], thick: 0.28, color: RIM_COL,
              offset: i % 2 ? 0.06 : -0.06, radial: a.r,
            });
            landmarkKit.wheelStrut(stage, {
              p0: rim[i], p1: rim[(i + 1) % seg], thick: 0.38, color: RIM_COL,
              offset: i % 2 ? -0.06 : 0.06, radial: a.r,
            });
            // Dark wraparound windows over alternating orange and cream tubs.
            addBox(stage, vadd(rim[i], a.u, -0.60), [2.05, 1.24, 2.05],
              [0.15, 0.21, 0.28], [a.r, a.u, a.t]);
            addBox(stage, vadd(rim[i], a.u, -1.64), [2.3, 0.94, 2.3],
              i % 2 ? ORANJE : CREAM, [a.r, a.u, a.t]);
          }
          // The axle spans both trestles and meets every spoke root.
          for (const axis of [a.r, a.r.map((x) => -x)])
            addCyl(stage, hub, 2.18, 2.9, ORANJE, 10, [a.t, axis, a.u]);
          stage._mat = 0;
        };
        modelGroup("zandvoort-ferris-wheel", {
          center: hub,
          size: [10, radius * 2 + 14, radius * 2 + 14],
          basis: [a.r, a.u, a.t],
        }, buildFerris, { required: true });
      }

      for (const s of [0.20, 0.34, 0.50, 0.62, 0.78]) {
        const k = K(s), a = anchor(k, 1, 300);
        if (onTrack(a.c[0], a.c[2], 60)) continue;
        tower(k, 1, 300, 7, 80, { col: [0.92, 0.92, 0.94], seg: 8 });   // white pole
        const hubPt = vadd(a.c, a.u, 80);                               // nacelle centre
        const b = [a.r, a.u, a.t];
        addCyl(out, vadd(hubPt, a.u, -1.2), 1.2, 2.4, [0.90, 0.90, 0.92], 6, b);  // nacelle
        for (let j = 0; j < 3; j++) {
          const ang = j * 2.0944;            // 0°, 120°, 240°
          const cs = Math.cos(ang), sn = Math.sin(ang);
          const bldR = [a.r[0] * cs + a.u[0] * sn,
                        a.r[1] * cs + a.u[1] * sn,
                        a.r[2] * cs + a.u[2] * sn];
          const perp = [a.u[0] * cs - a.r[0] * sn,
                        a.u[1] * cs - a.r[1] * sn,
                        a.u[2] * cs - a.r[2] * sn];
          // blade center is 15m out from hub in blade direction
          const bldC = [hubPt[0] + bldR[0] * 15,
                        hubPt[1] + bldR[1] * 15,
                        hubPt[2] + bldR[2] * 15];
          addBox(out, bldC, [30, 2, 1.5], [0.94, 0.94, 0.96], [bldR, perp, a.t]);
        }
      }

      const hutSpots = [];
      every(40, (k) => {
        const lapFrac = k / n;
        const sideProb = lapFrac > 0.3 && lapFrac < 0.7 ? 0.7 : 0.3;
        const side = hash(k * 8) < sideProb ? 1 : -1;
        const dist = 140 + hash(k * 7) * 35;     // 140–175 m from verge
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 16)) return;
        // 140–175 m out on a compact lap is back on ANOTHER stretch's verge:
        // its forest (48–65 m + canopy), hedges, bushes and bowl walls. Each
        // hut must clear every road by 75 m, and two hut rows from nearby
        // nodes (they converge on a bend's inside) must not share ground.
        const hutAt = (off) => vadd(a.c, a.t, off);
        const cols = [[0.88, 0.26, 0.18], [0.18, 0.48, 0.72],
                      [0.92, 0.87, 0.28], [0.20, 0.62, 0.38]];
        const b = [a.r, a.u, a.t];
        const hutH = 4.2;
        const hutCount = 2 + Math.floor(hash(k * 10) * 2.5);
        for (let i = 0; i < hutCount; i++) {
          const hutCol = cols[Math.floor(hash(k * 9 + i * 3) * 4) % 4];
          const offset = (i - (hutCount - 1) / 2) * 7.5;
          const hp = hutAt(offset);
          if (onTrack(hp[0], hp[2], 75)) continue;
          if (hutSpots.some(([x, z]) => Math.hypot(x - hp[0], z - hp[2]) < 9)) continue;
          hutSpots.push([hp[0], hp[2]]);
          // Center at a.c + u*(hutH/2) so base = a.c[1], no floating
          addBox(out, vadd(vadd(a.c, a.u, hutH / 2), a.t, offset),
                 [5.5, hutH, 5.5], hutCol, b);
          addPrism(out, vadd(vadd(a.c, a.u, hutH), a.t, offset),
                   [5.8, 1.6, 5.8], [0.72, 0.34, 0.18], b);
        }
      });

      // Sea glints: thin shore-parallel bands (a horizon line, not a pond), yawed a
      // few degrees and tinted per site; the two groundPlane "peeks" read as
      // rectangular ponds in the survey and are gone.
      for (const [s, dist, w, h] of [
        [0.26, 132, 96, 1.4],
        [0.32, 148, 120, 1.6],
        [0.38, 138, 104, 1.4],
        [0.44, 155, 124, 1.7],
        [0.51, 142, 100, 1.4],
        [0.58, 160, 112, 1.5],
        [0.66, 150, 118, 1.6],
        [0.72, 145, 102, 1.4],
        // The last glint at 0.79 is hidden by the dune at the chicane exit.
      ]) {
        const a = anchor(K(s), 1, dist);
        if (onTrack(a.c[0], a.c[2], 18)) continue;
        const j = hash(s * 977), yaw = (j - 0.5) * 0.12, cy = Math.cos(yaw), sy = Math.sin(yaw);
        const tint = 0.9 + j * 0.2;
        const t2 = [a.t[0] * cy + a.r[0] * sy, a.t[1] * cy + a.r[1] * sy, a.t[2] * cy + a.r[2] * sy];
        const r2 = [a.r[0] * cy - a.t[0] * sy, a.r[1] * cy - a.t[1] * sy, a.r[2] * cy - a.t[2] * sy];
        // long axis along the track (t), shallow in depth: raised just enough to peek over the dunes
        addBox(out, vadd(a.c, a.u, h * 0.5 + 0.15), [7, h, w], [seaCol[0] * tint, seaCol[1] * tint, seaCol[2] * tint], [r2, a.u, t2]);
      }

      // Banked kerbs only: the SAFER strips stood on the INSIDE of Hugenholtz
      // and Luyendyk; each bowl's outside now carries its tyre wall (below).
      bankedKerbStrip(0.190, 0.230, -1, { safer: false, kerbRed, kerbWht });
      bankedKerbStrip(0.194, 0.225,  1, { safer: false, kerbRed, kerbWht });
      bankedKerbStrip(0.885, 0.955,  1, { safer: false, kerbRed, kerbWht });
      bankedKerbStrip(0.890, 0.950, -1, { safer: false, kerbRed, kerbWht });

      // Catch / debris fencing in front of grandstands
      fence(0.00, 0.10, 1,  8.0, 4.2, fenceCol);
      // Gap 10.5 where a corner barrier (gap 8, below) stands in front.
      fence(0.04, 0.09, -1, 10.5, 4.2, fenceCol);
      fence(0.19, 0.23, 1,  10.5, 4.2, fenceCol);  // Hugenholtz outer-rim GA fence
      fence(0.48, 0.54, -1, 10.5, 4.0, fenceCol);
      fence(0.38, 0.42, -1, 10.5, 4.4, fenceCol);  // Scheivlak: the FIA fence on the left
      fence(0.86, 0.99, 1,  8.0, 4.4, fenceCol);
      fence(0.94, 1.00, -1, 8.0, 4.2, fenceCol);
      recordBarrier(0.00, 0.10, 1, 8.0);
      recordBarrier(0.04, 0.09, -1, 10.5);
      recordBarrier(0.19, 0.23, 1, 10.5);
      recordBarrier(0.48, 0.54, -1, 10.5);
      recordBarrier(0.38, 0.42, -1, 10.5);
      recordBarrier(0.86, 0.99, 1, 8.0);
      recordBarrier(0.94, 1.00, -1, 8.0);

      // Steel armco guardrail on fast dune stretches
      guardrail(0.235, 0.33, 1,  5.0, railRW);
      guardrail(0.235, 0.31, -1, 5.0, [0.85, 0.86, 0.88]);
      guardrail(0.36, 0.47, 1,  6.0, [0.85, 0.86, 0.88]);
      guardrail(0.57, 0.66, -1, 5.0, railRW);
      guardrail(0.326, 0.350, -1, 8.0, [0.85, 0.86, 0.88]);  // T6, behind its gravel
      guardrail(0.580, 0.600, 1, 7.5, [0.85, 0.86, 0.88]);   // T10
      guardrail(0.722, 0.743, -1, 7.5, [0.85, 0.86, 0.88]);  // T11
      guardrail(0.68, 0.80, 1,  5.0, [0.85, 0.86, 0.88]);
      guardrail(0.80, 0.86, -1, 5.0, railRW);

      tyreWall(0.025, 0.065, 1,  4.6, [0.88, 0.42, 0.06]);   // main straight, pit side

      // Run-off and barriers on each corner's OUTSIDE, in the real surface.
      // No sceneryStartFrac: authored = FIA turn frac (def.turns). A right-
      // hander's outside is side -1. T1 0.086 R (Tarzan), T2 0.1667 R
      // (Gerlachbocht), T3 0.2084 L (Hugenholtz), T4 0.2505 R, T5 0.2957 L,
      // T6 0.3368 R, T7 0.3953 R (Scheivlak), T8 0.4845 R, T9 0.5338 R,
      // T10 0.5889 L, T11 0.7312 R / T12 0.7558 L, T13 0.8327 R, T14 0.9105 R
      // (Arie Luyendyk). The old walls at Hugenholtz and Luyendyk stood on the
      // INSIDE, and Tarzan's raised gravel slab sat 200 m before the corner on
      // the inside (it read as a car park). Real: sand-coloured gravel nearly
      // everywhere, asphalt at Hugenholtz, a 1 m epoxy-bonded "fake gravel"
      // border at T11/T12 (autosport.com/f1/news/exclusive-zandvoort-trials-fake-
      // gravel-trap-solution-for-f1s-dutch-gp/10361014/), tyre walls at Tarzan,
      // Hugenholtz and Luyendyk (circuitzandvoort.nl/en/corners; research
      // gallery claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH). Barriers at gap 8
      // stand in front of the catch fences (10.5); where the dune Armco runs at
      // gap 5 the run-off stops short of it.
      const SAND = [0.80, 0.72, 0.54], ASPHALT = [0.38, 0.38, 0.40], EPOXY = [0.62, 0.54, 0.40];
      const RUNOFF = [
        // id, s, side, surface, length (m), gap, depth
        ["tarzan", 0.088, -1, SAND, 90, 1.5, 6], ["gerlachbocht", 0.168, -1, SAND, 60, 1.5, 6],
        ["hugenholtz", 0.209, 1, ASPHALT, 80, 1.5, 6],
        ["t4", 0.251, -1, SAND, 50, 1.5, 3], ["t5", 0.296, 1, SAND, 50, 1.5, 3],
        ["t6", 0.337, -1, SAND, 60, 1.5, 6], ["scheivlak", 0.397, -1, SAND, 90, 1.5, 6],
        ["t8", 0.486, -1, SAND, 60, 1.5, 6], ["t9", 0.535, -1, SAND, 60, 1.5, 6],
        ["t10", 0.590, 1, SAND, 50, 1.5, 5.5],
        ["t11-epoxy", 0.732, -1, EPOXY, 50, 1.5, 1], ["t11", 0.732, -1, SAND, 50, 2.6, 4.4],
        ["t12-epoxy", 0.757, 1, EPOXY, 44, 1.5, 1], ["t12", 0.757, 1, SAND, 44, 2.6, 2],
        ["t13", 0.834, -1, SAND, 50, 1.5, 3], ["luyendyk", 0.911, -1, SAND, 90, 1.5, 6],
      ];
      for (const [id, s, side, col, len, gap, depth] of RUNOFF)
        groundPatch(K(s), side, gap, [depth, 0.35, len], col, { id: `zandvoort-runoff-${id}`, samples: 6 });
      for (const [s0, s1, side, col] of CORNER_WALLS) tyreWall(s0, s1, side, 8, col);

      // Billboards / advertising hoardings
      const adCols = [[0.90, 0.20, 0.10], [0.10, 0.45, 0.75], [0.95, 0.55, 0.08],
                      [0.92, 0.86, 0.20], [0.20, 0.55, 0.35]];
      let adI = 0;
      every(110, (k) => {
        for (const side of [-1, 1]) {
          const a = anchor(k, side, 16);
          if (onTrack(a.c[0], a.c[2], 9)) continue;
          // Reverted to original gap=24 (the billboard-looking intrusions were actually beach pavilions)
          billboard(k, side, 24, 12, 4, adCols[(adI++) % adCols.length]);
        }
      });
      // Two-tone boards behind Tarzan's tyre wall (gap 8): flat colour with a
      // light band across each face, no logos or names (#7760 B6).
      sponsorHoarding(0.074, 0.102, -1, 10, { h: 1.2, step: 9, stripe: true,
        palette: [[0.96, 0.42, 0.02], [0.10, 0.30, 0.62], [0.86, 0.16, 0.14]].flatMap((c) => [c, c, c]) });

      // Sponsor boards in 36 m one-colour blocks (#15316): Dutch orange, red, white and blue; the dunes stay bare.
      {
        const ORG = [0.96, 0.42, 0.02], BLU = [0.08, 0.24, 0.58], WHT = [0.94, 0.94, 0.93], RED = [0.80, 0.10, 0.14], GRN = [0.02, 0.42, 0.22];
        for (const [s0, s1, side, gap, a, b] of [
          [0.945, 0.036, -1, 10.3, ORG, WHT],   // main straight, sea side
          [0.158, 0.176, -1, 9.8, RED, WHT],   // T2, outside
          [0.474, 0.498, -1, 9.6, BLU, ORG],   // T8, outside
          [0.7225, 0.741, -1, 9, GRN, WHT],   // T11, outside
          [0.818, 0.844, -1, 9.6, ORG, BLU],   // T13, outside
          [0.896, 0.926, -1, 9.8, ORG, WHT],   // T14, outside
        ]) sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, style: "panel", palette: [a, a, a, b, b, b] });
      }
      // Marshal posts
      for (const s of [0.05, 0.16, 0.29, 0.42, 0.55, 0.66, 0.79, 0.93]) {
        const side = hash(K(s) * 31) < 0.5 ? -1 : 1;
        // Not on a corner's run-off (RUNOFF above): the post would stand in it.
        if (RUNOFF.some(([, c, sd, , len]) => sd === side && Math.abs(s - c) * n * api.ds <= len / 2 + 6)) continue;
        marshalPost(K(s), side, 6.5, { style: "watchtower" });   // white tower, orange roof (#7760 B6)
      }

      // Start / finish and scoring gantries
      gantry(0.005, 7.5, [0.12, 0.13, 0.16]);
      gantry(0.99,  6.5, [0.14, 0.14, 0.18]);

      for (const [s, side, buntDist] of [[0.01, -1, 16], [0.915, 1, 28], [0.588, 1, 14]]) {
        const a = anchor(K(s), side, buntDist);
        if (onTrack(a.c[0], a.c[2], 6)) continue;
        const b = [a.r, a.u, a.t];
        const buntingCol = [0.96, 0.40, 0.02];
        const poleCol = [0.30, 0.31, 0.34];
        for (const e of [-1, 1])
          addBox(out, vadd(vadd(a.c, a.u, 5.2), a.t, e * 24.5), [0.3, 10.4, 0.3], poleCol, b);
        for (const cableY of [7.9, 10.3])
          addBox(out, vadd(a.c, a.u, cableY), [0.14, 0.14, 49], poleCol, b);
        for (let i = -5; i <= 5; i++)
          addBox(out, vadd(vadd(a.c, a.u, 7.2), a.t, i * 4.5),
                 [0.7, 1.4, 2.6], buntingCol, b);
        for (let i = -5; i <= 5; i++)
          addBox(out, vadd(vadd(a.c, a.u, 9.6), a.t, i * 4.5),
                 [0.7, 1.4, 2.6], buntingCol, b);
      }

      {
        const lampCol   = [0.28, 0.28, 0.32];   // dark grey pole
        const lightHead = SceneryLamps.lit([1.00, 0.96, 0.82], api.night);   // warm-white luminaire (emissive)
        const armCol    = [0.32, 0.32, 0.36];
        every(35, (k) => {
          for (const side of [-1, 1]) {
            const dist = 18;  // increased from 12 to clear banked/elevated sections
            const a = anchor(k, side, dist);
            if (onTrack(a.c[0], a.c[2], 3)) continue;
            const b = [a.r, a.u, a.t];
            // Pole — 9m tall, rooted at terrain
            addCyl(out, a.c, 0.14, 9, lampCol, 5, b);
            // Horizontal arm extending inward over the road
            addBox(out, vadd(vadd(a.c, a.u, 9), a.r, -side * 0.8),
                   [1.6, 0.16, 0.16], armCol, b);
            // Luminaire head — bright warm-white box at arm end
            addBox(out, vadd(vadd(a.c, a.u, 8.7), a.r, -side * 1.4),
                   [0.9, 0.3, 0.6], lightHead, b);
          }
        });
      }

      // (Removed 2026-10-18) A circuit-side roof-fascia strip + spot row used to
      // hang at a fixed 13.5 / 13.03 m on anchor(gap+5) under the 0.01, 0.205,
      // 0.588 and 0.915 stands. All four are `tiers: 2`: grandstandEx lifts the
      // roof to 13 + topLift (the built upper rake, js/track/scenery/nature.js
      // roofY), so those strips sat INSIDE the upper seat rake. The engine owns
      // the roof height and does not export it, and it already emits the
      // under-roof strip itself (NIGHT only, at roofY - 0.65), so the block is
      // dropped rather than re-deriving the engine constants here.

      function lighthouse(k, side, dist) {
        const a = anchor(k, side, dist);
        const b = [a.r, a.u, a.t], H = 34, bands = 6;
        modelGroup("zandvoort-lighthouse", {
          center: vadd(vadd(a.c, a.t, 3.5), a.u, 20),
          size: [12, 42, 17],
          basis: b,
        }, (stage) => {
          stage._mat = MAT.CONCRETE;
          for (let i = 0; i < bands; i++) {
            const y0 = i / bands * H, y1 = (i + 1) / bands * H;
            const rB = 4.2 - (y0 / H) * 2.0, rT = 4.2 - (y1 / H) * 2.0;
            addFrustum(stage, vadd(a.c, a.u, y0), rB, rT, y1 - y0,
                       i % 2 ? [0.86, 0.20, 0.16] : [0.94, 0.94, 0.95], 10, b);
          }
          stage._mat = MAT.METAL;
          addCyl(stage, vadd(a.c, a.u, H), 3.0, 1.2, [0.14, 0.14, 0.16], 10, b);
          stage._mat = MAT.GLASS;
          addCyl(stage, vadd(a.c, a.u, H + 1.2), 2.2, 3.2, [0.30, 0.42, 0.52], 8, b);
          stage._mat = 0;
          addCyl(stage, vadd(a.c, a.u, H + 1.6), 1.3, 2.2, [1.0, 0.96, 0.72], 8, b);
          stage._mat = MAT.METAL;
          addCone(stage, vadd(a.c, a.u, H + 4.4), 2.4, 2.6, [0.20, 0.20, 0.22], 8, b);
          stage._mat = MAT.STONE;
          addBox(stage, vadd(vadd(a.c, a.t, 8), a.u, 2), [7, 4, 6], [0.92, 0.92, 0.90], b);
          stage._mat = MAT.ROOF;
          addPrism(stage, vadd(vadd(a.c, a.t, 8), a.u, 4), [7, 2.2, 6], [0.72, 0.28, 0.20], b);
        }, { required: true });
      }

      function seasideTown(k, side, dist, width, tint) {
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], width * 0.5)) return;
        const b = [a.r, a.u, a.t];
        const cols = tint || [[0.86, 0.80, 0.70], [0.80, 0.74, 0.64], [0.72, 0.66, 0.58],
                      [0.88, 0.84, 0.78], [0.68, 0.58, 0.50]];
        const rows = Math.floor(width / 8);
        for (let i = 0; i < rows; i++) {
          const off = (i - (rows - 1) / 2) * 8 + (hash(k * 3 + i) - 0.5) * 2;
          const h = 5 + hash(k * 7 + i) * 6, w = 5 + hash(k * 11 + i) * 2;
          const c = cols[(hash(k * 13 + i) * cols.length) | 0];
          // Distant horizon building: use a.c X/Z but pyMin for Y baseline
          const bp = [a.c[0] + a.t[0] * off, pyMin, a.c[2] + a.t[2] * off];
          out._mat = MAT.STONE;
          // House body: center at pyMin + h/2 (base sits at pyMin, horizon level)
          addBox(out, vadd(bp, a.u, h / 2), [w, h, w], c, b);
          out._mat = MAT.ROOF;
          // Roof apex at pyMin + h
          addPrism(out, vadd(bp, a.u, h), [w * 1.02, h * 0.4, w], [0.52, 0.26, 0.20], b);
          out._mat = 0;
        }
        // Church tower: also anchored to pyMin baseline
        const cs = [a.c[0] + a.t[0] * ((hash(k * 5) - 0.5) * width * 0.4),
                    pyMin,
                    a.c[2] + a.t[2] * ((hash(k * 5) - 0.5) * width * 0.4)];
        out._mat = MAT.STONE;
        // Tower: 12m tall, center at pyMin + 6
        // Sunk 0.1 m: its underside shared the houses' pyMin plane.
        addBox(out, vadd(cs, a.u, 5.95), [5, 12.1, 5], [0.82, 0.80, 0.74], b);
        out._mat = 0;
        // Spire base at pyMin + 12
        addCone(out, vadd(cs, a.u, 12), 3.2, 9, [0.36, 0.30, 0.28], 4, b);
      }

      function beachPavilion(k, side, dist) {
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 16)) return;
        const b = [a.r, a.u, a.t];
        out._mat = MAT.WOOD;
        addBox(out, vadd(a.c, a.u, 1.4), [14, 0.4, 10], [0.70, 0.58, 0.40], b);      // deck
        for (const ox of [-6, 0, 6]) for (const oz of [-4, 4])
          addCyl(out, vadd(vadd(a.c, a.r, ox), a.t, oz), 0.2, 1.4, [0.5, 0.42, 0.30], 4, b);
        out._mat = MAT.CONCRETE;
        addBox(out, vadd(a.c, a.u, 3.4), [10, 3.6, 7], [0.90, 0.88, 0.82], b);       // clubhouse
        out._mat = MAT.ROOF;
        addPrism(out, vadd(a.c, a.u, 5.2), [10.4, 1.8, 7], [0.24, 0.52, 0.68], b);
        out._mat = 0;
        for (const oz of [-6, -2, 2, 6]) {
          out._mat = MAT.METAL;
          addCyl(out, vadd(vadd(a.c, a.t, oz), a.r, 8), 0.08, 5, [0.4, 0.4, 0.42], 4, b);
          out._mat = MAT.FABRIC;
          addBox(out, vadd(vadd(vadd(a.c, a.t, oz), a.r, 8), a.u, 4.4), [0.1, 1.0, 1.6],
                 [0.95, 0.45, 0.05], b);
          out._mat = 0;
        }
      }

      function watertoren(k, side, dist) {
        const a = anchor(k, side, dist);
        const b = [a.r, a.u, a.t];
        // Postwar Nieuwe Watertoren, scaled to the existing skyline envelope.
        // Octagonal brick shaft, tall window bays and setback observation room.
        const brick = [0.60, 0.47, 0.35], trim = [0.90, 0.83, 0.69];
        const glass = [0.17, 0.24, 0.29], slate = [0.25, 0.20, 0.18];
        const at = (h) => vadd(a.c, a.u, h);
        modelGroup("zandvoort-watertoren", {
          center: at(15.5), size: [10, 33, 10], basis: b,
        }, (stage) => {
          stage._mat = MAT.STONE;
          addCyl(stage, a.c, 4.35, 25.6, brick, 8, b);
          addCyl(stage, at(25.42), 4.55, 0.78, trim, 8, b);
          addCyl(stage, at(26.12), 2.88, 3.94, brick, 8, b);
          addCyl(stage, at(28.05), 3.06, 0.32, trim, 8, b);
          stage._mat = MAT.GLASS;
          addFrustum(stage, at(28.34), 2.96, 2.96, 1.55, glass, 8, b);
          for (let i = 0; i < 8; i++) {
            // The shaft's flat faces are half a segment past its vertices.
            const ang = (i + 0.5) * Math.PI / 4, c = Math.cos(ang), s = Math.sin(ang);
            const normal = a.r.map((r, j) => r * c + a.t[j] * s);
            const tangent = a.t.map((t, j) => t * c - a.r[j] * s);
            const face = [normal, a.u, tangent];
            const panel = (h, height, width, radius, color) =>
              addBox(stage, vadd(at(h), normal, radius), [0.23, height, width], color, face);
            stage._mat = MAT.GLASS;
            panel(3.38, 4.6, 1.65, 4.03, glass);
            panel(15.54, 12.9, 1.45, 4.02, glass);
            panel(23.76, 2.45, 2.65, 4.01, glass);
            addCyl(stage, vadd(at(7.21), normal, 3.95), 0.5, 0.2, glass, 8, [a.u, normal, tangent]);
            stage._mat = MAT.STONE;
            panel(15.55, 12.96, 0.24, 4.12, brick);
            panel(22.43, 0.37, 2.82, 4.13, trim);
            panel(29.12, 1.64, 0.23, 2.76, trim);
          }
          stage._mat = MAT.ROOF;
          addCone(stage, at(30), 3.32, 1.94, slate, 8, b);
        }, { required: true });
      }

      lighthouse(K(0.45), 1, 300);                 // hero on the seaward dune horizon
      watertoren(K(0.325), -1, 48);                 // scaled postwar landmark, inland side
      seasideTown(K(0.30), -1, 280, 70);           // Zandvoort village toward the inland arc
      seasideTown(K(0.62), -1, 300, 60);
      seasideTown(K(0.72),  1, 330, 55, [
        [0.62, 0.30, 0.22], [0.56, 0.26, 0.19], [0.68, 0.36, 0.26],
        [0.50, 0.22, 0.17], [0.60, 0.28, 0.20],
      ]);
      beachPavilion(K(0.40), 1, 250);              // beach clubs near the shore (165→200→250: clear banked Scheivlak approach)
      beachPavilion(K(0.55), 1, 250);              // (175→200→250: safety margin)
    };
