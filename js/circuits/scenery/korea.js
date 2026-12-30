/* Apex 26 — KOREA scenery (data only), split out of js/circuits/korea.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag. game.js fetches the ONE
   circuit a session builds.

   Brief: docs/tracks/korea.md. Reclaimed land beside the Yeongam tidal flats;
   half permanent circuit, half never-finished marina. The identity is EMPTINESS
   — wide grey asphalt run-off, salt-bleached fill, blank unglazed apartment
   shells on the infield, seawall and open water on the outfield. Dead flat —
   the def carries undulate:false (SRTM measures 0.00 m of relief) — so no
   relief is added anywhere. Deliberately NO tree line: bare fill reads correct.

   SIDE CONVENTION IS INVERTED: Korea runs ANTI-CLOCKWISE, so -1 (left) is the
   INFIELD (main grandstand, marina towers) and +1 (right) is the OUTFIELD (pits
   and paddock, seawall, open water). The pit straight follows OpenStreetMap
   (fetched 2026-12-19; the oneway raceway ways are drawn in race direction):
   pit lane, garages, control centre and team buildings on the RIGHT, the main
   grandstand on the LEFT (def `pit.side` comment in js/circuits/korea.js).

   GEOMETRY NOTE (measured with tools/track/verify-track.cjs, not guessed): the
   layout folds back on itself hard enough that two lateral bands are OCCUPIED
   BY THE ROAD ITSELF and refuse every prop at every distance —
     s 0.0625..0.0655 on -1  (Turn 1-2 infield pinch)
     s 0.291 ..0.309  on +1  (Turn 3, the braking-zone apex)
   The Turn 3 band WIDENS with distance — clear to ~0.291/0.309 at 40 m out,
   but only to ~0.286/0.314 once you are 46 m or more from the white line.
   Every swept barrier below is split around those bands rather than run
   through them, which is why the front-half rails come in pairs. Do not
   "simplify" them back into single full-lap spans: that costs 11 culled
   segments on +1 and 3 on -1, and the barrier line ends up with a hole in it
   either way. Re-measure with verify-track after moving any of them.

   Block -> brief §4 row:
     1 palette/base fill    (§2, §6 salt-bleached reclaimed ground)
     2 lap barrier line     (§4 general, §6 wide asphalt run-off)
     3 the bay row +1  pit and paddock complex (def.pit.building)
     4 s=0.020 -1  main grandstand, hoarding (estuary stays on +1)
     5 s=0.065 +1  Turn 1 exit run-off apron
     6 s=0.083 -1  Turn 1-2 infield, bare fill
     7 s=0.190 +1  mid back straight — the emptiest view on the lap
     8 s=0.300 +1  Turn 3 braking zone
     9 s=0.306 -1  Turn 3 hairpin infield broadcast compound
    10 s=0.430 -1  Turns 4-6 infield scrub, shells first on the horizon
    11 s=0.549 +1  Turn 7 seawall and open water
    12 s=0.589 -1  Turn 8 small uncovered stand
    13 s=0.663 -1  Turn 10 — the marina that never happened
    14 s=0.723 +1  Turns 11-12 walled stadium entry
    15 s=0.760 -1  Turn 14 tower blocks behind the barrier
    16 s=0.797 +1  Turn 15 wall face
    17 s=0.864 -1  Turn 17 set-back barrier
    18 s=0.885 +1  final turn footbridge
    19 lap-wide marshal posts */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["korea"] =
  function (api) {
      const { n, hash, every, anchor, onTrack, groundAt,
        bush, guardrail, tyreWall, marshalPost, cameraTower, broadcastCompound,
        grandstandEx, sponsorHoarding, billboard, building, motorhome, tower,
        groundPatch, runoffApron, waterBand, fence,
        place, prop, backdrop, modelGroup, overheadSpan, vadd, seat, MAT, track, ds, addBox, wall } = api;

      const { K } = api;            // the contract's frac -> node index (normalised for negatives)
      // Wall and board colours (#15315): taegeuk red and blue with white, in blocks of 24 m or more with bare steel between.
      const WRAPS = { base: [0.66, 0.66, 0.65], wraps: [[0.78, 0.14, 0.20], [0.93, 0.93, 0.94], [0.10, 0.24, 0.56]] };
      const BOARDS = [...WRAPS.wraps, [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco

      // 1. PALETTE — flat coastal light, low contrast, nothing saturated.
      //    Reclaimed fill and salt-bleached grass; concrete left unfinished.
      const RAIL      = [0.80, 0.81, 0.83];  // armco
      const APRON     = [0.40, 0.41, 0.42];  // grey asphalt run-off (not gravel)
      const FILL      = [0.52, 0.51, 0.45];  // bare reclaimed fill
      const SALT      = [0.47, 0.49, 0.39];  // salt-bleached sparse grass
      const SCRUB     = [0.37, 0.41, 0.31];  // low scrub clumps
      const SHELL     = [0.61, 0.61, 0.59];  // unfinished grey concrete
      const SHELL_D   = [0.53, 0.53, 0.52];  // shaded shell face
      const SHELL_F   = [0.58, 0.58, 0.58];  // hazed-out far rank of shells
      const PALE      = [0.84, 0.85, 0.85];  // permanent pit fascia
      const STEEL     = [0.72, 0.74, 0.76];  // pale grey stand steel
      const SEAWALL   = [0.58, 0.57, 0.54];  // concrete embankment
      const RIPRAP    = [0.49, 0.48, 0.46];  // armour rock at the waterline
      const ESTUARY   = [0.38, 0.44, 0.46];  // flat hazy tidal water
      const MESH      = [0.63, 0.65, 0.65];  // galvanised fence mesh
      const LOT       = [0.45, 0.45, 0.46];  // paddock / car-park asphalt
      const TYRE_R    = [0.86, 0.24, 0.20];  // open-run-off tyre stack
      const TYRE_K    = [0.20, 0.22, 0.26];  // stadium-section tyre stack

      // Base ground: alternating bleached grass and bare fill, thinned hard so
      // it reads as patchy reclamation rather than a lawn. The mix is biased by
      // lap position — grass survives on the seaward outfield of the front half,
      // while the back half around the marina site is scraped fill.
      // Skip dedicated groundPatch footprints (wave-6 flatCoplanar cluster at
      // :91 overlapping :192 / :229 / :246 / :377 — 26 spots / 60 m²).
      every(64, (k) => {
        const h = hash(k * 17 + 3);
        if (h < 0.42) return;
        const f = k / n;
        const side = h < 0.71 ? -1 : 1;
        if (side === 1 && f > 0.15 && f < 0.24) return;   // mid back straight
        if (side === -1 && f > 0.03 && f < 0.04) return;  // under K(0.104)'s fill, same lift slot (#5080)
        if (side === -1 && f > 0.28 && f < 0.34) return;  // T3 broadcast fill
        if (side === -1 && f > 0.38 && f < 0.49) return;  // T4–6 scrub
        if (side === 1 && f > 0.87 && f < 0.94) return;   // final-turn forecourt
        const bare = f > 0.60 && f < 0.95 ? h < 0.80 : h < 0.58;
        groundPatch(k, side, 16 + h * 26, [26 + h * 30, 0.28, 34 + h * 40],
          bare ? FILL : SALT, { samples: 4 });
      });

      // 2. LAP BARRIER LINE — armco all the way round. Korea's run-off is wide
      //    grey asphalt, so the rail sits well back from the tarmac except in
      //    the walled stadium section, which blocks 14-17 pull in tight.
      //    Split around the two road-occupied bands (see the header note).
      guardrail(0.000, 0.061, -1, 13, RAIL);
      guardrail(0.067, 1.000, -1, 13, RAIL);
      guardrail(0.000, 0.291,  1, 15, RAIL);
      guardrail(0.308, 1.000,  1, 15, RAIL);

      // 3. PIT AND PADDOCK COMPLEX, on the engine's bay row.
      //    F1-standard permanent pit/paddock on the RIGHT (+1) of the main
      //    straight (OSM: pit lane, Paddock/Garage, GP Control Centre, Team
      //    Buildings; RacingCircuits.info; Wikipedia). Pale fascia garage run, motorhome
      //    row, camera tower. Four ranks: pit wall, garages, paddock, freight.
      //    Named hotels / yacht clubs are UNCERTAIN — not modelled.
      //    The garage run IS the pit building (`def.pit.building`): the engine
      //    keeps the lane, the twelve team bays and their door frames and drops
      //    its own garage shell, so the run stands ON the row, read off
      //    `track.pit` — side included, never assumed. Eight 22 m modules as
      //    before: six over the row (two bays each, hollow so the rooms show
      //    through the engine's doors) and two closed ones before it, where
      //    the lane has no working lane yet. The exit end stops at the last
      //    bay: the engine's race control stands 3 m past it.
      // Everything in the complex below stands on PS, the side the def puts the
      // pits on (track.pit.side, +1), so the two can never disagree again.
      const PS = track.pit.side;
      wall(0.962, 0.040, PS, 5.5, 1.0, RAIL, 0.4, 0, WRAPS);   // pit wall, to the pit exit
      {
        const P = track.pit, row = P.row, L = track.total, S = P.side, G = P.off.workOut;
        const arc = (s) => ((s % L) + L) % L;
        // F: the fascia, behind the garage line (the lane's keep-out is 0.3 m
        // plus the footprint's skew; shutters and the roof lip stand 0.1 m
        // proud of it). ROOM: the bay rooms end 12.9 m back. F was 0.7 on the
        // left; on the right the straight's 0.2 deg seam wobble (nodes
        // ~1360-1377) skews the 178 m footprint 0.25 m INTO the lane guard,
        // and 0.9 still failed (measured 2026-12-19); 1.0 ships.
        const F = 1.0, D = 16, TOP = 7.0, ROOM = 13.2, CLOSED = 2, PITCH = 2 * row.pitch;
        const MODS = CLOSED + row.boxes.length / 2, TAIL = 0.85;
        const s0 = row.s0 - CLOSED * PITCH, LEN = MODS * PITCH + TAIL;
        // A frame ON the garage line at arc s: x runs back from the line
        // (S * right, so it is outboard on either side), y up from the pit
        // floor, z along. The def is flat (undulate:false) and this straight
        // carries no bank, so the pit floor is the road's own height.
        const frame = (s) => {
          const kf = arc(s) / ds, k = Math.floor(kf) % n, a = anchor(k, S, G);
          const y = track.py[k] + (track.py[(k + 1) % n] - track.py[k]) * (kf - Math.floor(kf));
          const o = vadd([a.c[0], y, a.c[2]], a.t, (kf - Math.floor(kf)) * ds), b = [a.r, a.u, a.t];
          return { b, at: (x, y2, z) => vadd(vadd(vadd(o, a.r, S * x), a.u, y2), a.t, z) };
        };
        const mid = frame(s0 + LEN / 2);
        const emitPit = (stage) => {
          const slab = (f, x0, x1, y0, y1, z0, z1, col) =>
            addBox(stage, f.at((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), [x1 - x0, y1 - y0, z1 - z0], col, f.b);
          for (let m = 0; m < MODS; m++) {
            // One frame a module, a 6 cm joint between neighbours: the run
            // follows the straight instead of chording it, and no two
            // modules share a plane.
            const f = frame(s0 + (m + 0.5) * PITCH), h = PITCH / 2 - 0.03;
            const end = m === MODS - 1 ? h + TAIL : h;   // the last one runs on to its end wall
            stage._mat = MAT.CONCRETE;
            if (m < CLOSED) {
              // Closed module: one mass footed below the fill that falls
              // away behind the lane, 0.2 m clear of the first bay's room,
              // a dark shutter at each bay position.
              slab(f, F, F + D, -1.2, TOP, -h, m === CLOSED - 1 ? h - 0.1 : h, PALE);
              stage._mat = MAT.METAL;
              for (const z of [-row.pitch / 2, row.pitch / 2])
                slab(f, F - 0.1, F + 0.2, 0, 4.8, z - 2.7, z + 2.7, [0.28, 0.30, 0.32]);
            } else {
              // Over two engine bays: the fascia band above their lintels
              // and a back wall behind their rooms, nothing in the rooms.
              slab(f, F, F + D, 5.3, TOP, -h, end, PALE);
              slab(f, ROOM, F + D, -1.2, 5.3, -h, end, PALE);
              if (m === MODS - 1) slab(f, F, ROOM, -0.3, 5.3, h + TAIL - 0.55, end, PALE);
            }
            // Flat steel roof, a module long, 0.4 m shadow joint to the next.
            stage._mat = MAT.METAL;
            slab(f, F - 0.1, F + D + 0.6, TOP, TOP + 0.35, 0.2 - h, end - (m === MODS - 1 ? 0 : 0.2), STEEL);
          }
          stage._mat = 0;
        };
        modelGroup("korea-pit-complex", {
          center: mid.at(F + D / 2 + 0.25, 3.1, 0), size: [D + 0.8, 8.8, LEN + 1], basis: mid.b,
        }, emitPit, { required: true });
      }
      // Pit-exit block, split in two 30 m halves: one 60 m block's flat cap
      // (radius = half its length) reached the road, was culled whole, and
      // left its roof plant hanging 8 m up (float-audit, 2026-09-23).
      // Nudge heights apart so the two caps do not share a plane.
      building(K(0.0524), PS, 12, 16, 7.0, 28, { wall: PALE });
      building(K(0.0577), PS, 14, 15, 6.4, 28, { wall: STEEL });
      groundPatch(K(0.010), PS, 44, [56, 0.28, 230], LOT, { samples: 4 });
      for (let i = 0; i < 6; i++) motorhome(K(0.968 + i * 0.011), PS, 40, 9, 4.2, 16);
      building(K(0.020), PS, 68, 18, 6.0, 74, { wall: STEEL });  // team units, 2nd rank
      building(K(0.985), PS, 66, 16, 5.5, 52, { wall: STEEL });
      for (let i = 0; i < 7; i++) {                     // freight containers, 3rd rank
        const h = hash(i * 37 + 11);
        place(K(0.972 + i * 0.010), PS, 84 + h * 10, [12, 2.6 + (h < 0.4 ? 2.6 : 0), 6],
          h < 0.5 ? STEEL : SEAWALL);
      }
      fence(0.955, 1.000, PS, 98, 3.4, MESH);           // paddock perimeter
      fence(0.000, 0.052, PS, 98, 3.4, MESH);
      cameraTower(K(0.0), PS, 15);
      marshalPost(K(0.012), PS, 16);

      // 4. s=0.020 / -1 / 22 — MAIN GRANDSTAND facing the pit straight from
      //    the LEFT (infield), opposite the pits (OSM "Main Grandstand", way
      //    234773685, ~39 m left of the straight).
      //    Permanent covered stand (RacingCircuits.info permanent facilities;
      //    venue capacity 135k — Wikipedia). Pale grey steel canopy + sparse
      //    seating. Named harbour hotels are UNCERTAIN and omitted.
      //    GS: the grandstand side, opposite the pits.
      const GS = -PS;
      {
        const a = anchor(K(0.020), GS, 22);
        const b = [a.r, a.u, a.t];
        // `out`: away from the track on side GS (a.r is the track's right).
        const out = [GS * a.r[0], GS * a.r[1], GS * a.r[2]];
        const pad = [a.c[0], groundAt(a.c[0], a.c[2], { fallback: a.c[1] }) + 0.12, a.c[2]];
        const LEN = 160, ROWS = 5;
        const emitStand = (stage) => {
          stage._mat = MAT.CONCRETE;
          seat.box(stage, pad, [14, 0.4, LEN + 4], LOT, b);
          for (let t = 0; t < ROWS; t++) {
            // Rows rise AWAY from the track (along `out`).
            const lat = 1.2 + t * 1.55;
            const y = 0.55 + t * 1.15;
            stage._mat = MAT.CONCRETE;
            seat.box(stage, vadd(vadd(pad, out, lat), a.u, y),
              [1.4, 0.18, LEN - t * 1.2], STEEL, b);
            stage._mat = MAT.FABRIC;
            for (let j = 0; j < 14; j++) {
              const hj = hash(t * 41 + j * 13 + 7);
              if (hj < 0.55) continue;
              seat.box(stage, vadd(vadd(vadd(pad, out, lat), a.t,
                (j / 13 - 0.5) * (LEN - 10)), a.u, y + 0.2),
                [0.5, 0.9, 1.2],
                hj < 0.7 ? PALE : [0.22, 0.28, 0.40], b);
            }
          }
          // Cantilever steel roof — Tilke permanent canopy.
          stage._mat = MAT.METAL;
          seat.box(stage, vadd(vadd(pad, out, 5.5), a.u, 8.2),
            [12, 0.45, LEN + 2], STEEL, b);
          for (let i = 0; i <= 8; i++) {
            const p = vadd(pad, a.t, (i / 8 - 0.5) * LEN);
            seat.cyl(stage, vadd(p, out, 10.5), 0.22, 8.2, STEEL, 6, b);
          }
          stage._mat = 0;
        };
        modelGroup("korea-main-grandstand", {
          center: vadd(pad, a.u, 5), size: [18, 14, LEN + 8], basis: b,
        }, emitStand, { required: true });
      }
      sponsorHoarding(0.002, 0.050, GS, 18, { step: 12, palette: BOARDS });
      // The estuary stays on the outfield (+1), now behind the paddock.
      waterBand(0.0, 0.10, 1, 300, 640, 26, ESTUARY);
      place(K(0.020), GS, 70, [40, 6, 14], STEEL);   // low support shed behind
      for (let i = 0; i < 5; i++) {                 // concourse kiosks / WC units
        const h = hash(i * 29 + 5);
        place(K(0.002 + i * 0.012), GS, 82 + h * 8, [7, 3.2, 9], h < 0.5 ? PALE : STEEL);
      }
      fence(0.000, 0.058, GS, 96, 3.0, MESH);        // spectator boundary
      groundPatch(K(0.026), GS, 132, [150, 0.28, 190], LOT, { samples: 4 });
      groundPatch(K(0.026), GS, 210, [110, 0.28, 160], FILL, { samples: 4 });

      // 5. s=0.065 / +1 / 30 — TURN 1 EXIT. A wide grey asphalt apron rather
      //    than gravel, closed by tyres then armco at the far edge, with a
      //    marshal post set into the apron. The scale dwarfs the corner: the
      //    debris fence behind the rail is 50 m from the white line.
      runoffApron(K(0.062), 1, 8, 78, APRON);
      runoffApron(K(0.075), 1, 8, 62, APRON);
      tyreWall(0.048, 0.086, 1, 36, TYRE_R);
      guardrail(0.046, 0.090, 1, 44, RAIL);
      fence(0.044, 0.092, 1, 50, 3.6, MESH);
      marshalPost(K(0.066), 1, 22);

      // 6. s=0.083 / -1 / 15 — TURN 1-2 INFIELD. A marshal post and a lone
      //    billboard on bare fill, a thin scatter of bush clumps on bleached
      //    ground. Nothing else for a hundred metres.
      marshalPost(K(0.083), -1, 15);
      billboard(K(0.092), -1, 20, 14, 6, [0.86, 0.86, 0.84]);
      groundPatch(K(0.086), -1, 22, [70, 0.28, 90], SALT, { samples: 4 });
      groundPatch(K(0.104), -1, 40, [90, 0.28, 110], FILL, { samples: 4 });
      for (let i = 0; i < 5; i++) {
        const h = hash(i * 53 + 7);
        bush(K(0.070 + i * 0.009), -1, 17 + h * 16, SCRUB);
      }

      // 7. s=0.190 / +1 / 45 — MID BACK STRAIGHT, the emptiest view on the
      //    lap: bleached ground running flat to a low rail, one distant mast
      //    breaking the skyline, water beyond. No stands, no trees, no crowd.
      //    This block stays almost bare ON PURPOSE. The only thing added is the
      //    site boundary fence 85 m out, which measures the emptiness instead
      //    of filling it.
      groundPatch(K(0.175), 1, 45, [130, 0.28, 150], SALT, { samples: 4 });
      groundPatch(K(0.205), 1, 48, [110, 0.28, 130], FILL, { samples: 4 });
      fence(0.130, 0.270, 1, 85, 2.4, MESH);
      tower(K(0.190), 1, 150, 3.2, 58);
      waterBand(0.13, 0.27, 1, 280, 640, 26, ESTUARY);

      // 8. s=0.300 / +1 / 25 — TURN 3, the heavy braking zone ending the long
      //    full-throttle run: temporary stand on the outside, huge apron,
      //    tyre wall on its far edge, camera tower on the approach.
      //    The road itself occupies +1 across the apex (see the header note),
      //    so the tyre wall, the rail behind it and the debris fence behind
      //    that are each built as an APPROACH run and an EXIT run that stop
      //    short of the apex, each pulled in a little further than the last —
      //    which is also how the real thing reads, the apex side of the corner
      //    opening out into bare apron with nothing on it at all.
      cameraTower(K(0.282), 1, 24);
      runoffApron(K(0.296), 1, 9, 86, APRON);
      runoffApron(K(0.312), 1, 9, 64, APRON);
      grandstandEx(0.300, 1, 25, 96, null, null);
      tyreWall(0.262, 0.290, 1, 34, TYRE_R);
      tyreWall(0.310, 0.338, 1, 34, TYRE_R);
      guardrail(0.258, 0.288, 1, 44, RAIL);
      guardrail(0.309, 0.342, 1, 44, RAIL);
      fence(0.256, 0.286, 1, 46, 3.6, MESH);
      fence(0.314, 0.344, 1, 46, 3.6, MESH);
      marshalPost(K(0.292), 1, 28);

      // 9. s=0.306 / -1 / 18 — INSIDE THE TURN 3 HAIRPIN. Broadcast compound
      //    of trucks and dishes plus a marshal post, sitting on open fill with
      //    nothing screening it — the support paddock behind it is equally
      //    exposed, parked straight onto the reclaimed surface.
      broadcastCompound(K(0.306), -1, 18);
      marshalPost(K(0.316), -1, 16);
      groundPatch(K(0.306), -1, 26, [60, 0.28, 70], FILL, { samples: 4 });
      groundPatch(K(0.300), -1, 58, [64, 0.28, 80], LOT, { samples: 4 });
      for (let i = 0; i < 4; i++) {                  // support trucks, second rank
        const h = hash(i * 41 + 13);
        place(K(0.288 + i * 0.012), -1, 50 + h * 12, [11, 3.4, 5], h < 0.5 ? PALE : STEEL);
      }

      // 10. s=0.430 / -1 / 20 — TURNS 4-6 INFIELD: scrub, scattered bush, a
      //     marshal post per corner. The unfinished apartment shells first
      //     show as grey slabs on this horizon, still distant — four ranks of
      //     backdrop now, hazed and staggered, so it reads as a skyline that
      //     is still 2 km away rather than one flat card.
      //     (0.430 itself refuses a backdrop at every distance — road band.)
      for (const s of [0.395, 0.430, 0.468]) {
        marshalPost(K(s), -1, 18);
        groundPatch(K(s), -1, 24, [66, 0.28, 80], SALT, { samples: 4 });
      }
      for (let i = 0; i < 8; i++) {
        const h = hash(i * 71 + 19);
        bush(K(0.386 + i * 0.0115), -1, 20 + h * 20, SCRUB);
      }
      backdrop(K(0.405), -1, 300, [120, 30, 24], SHELL_D);
      backdrop(K(0.440), -1, 300, [150, 34, 26], SHELL_D);
      backdrop(K(0.470), -1, 340, [120, 30, 24], SHELL_D);
      backdrop(K(0.452), -1, 430, [180, 26, 24], SHELL_F);

      // 11. s=0.549 / +1 / 35 — TURN 7 OUTSIDE: armco hard against a raised
      //     seawall embankment, open water behind it. Hazy, no far shore.
      //     Two ranks: the concrete crest with its handrail, then the rock
      //     armour stepping down to the waterline.
      guardrail(0.510, 0.600, 1, 33, RAIL);
      // Segmented so the embankment follows the curve instead of cutting it.
      // Stagger height slightly so adjacent crest faces are not coplanar.
      for (let i = 0; i < 8; i++) {
        const h = hash(i * 23 + 5);
        prop(K(0.513 + i * 0.011), 1, 36, [10, 2.6 + h * 0.8, 58], SEAWALL);
      }
      fence(0.512, 0.598, 1, 41, 1.4, MESH);            // crest handrail
      for (let i = 0; i < 8; i++) {                     // rock armour below it
        const h = hash(i * 23 + 31);
        prop(K(0.514 + i * 0.011), 1, 52 + h * 4, [9, 1.3 + (h < 0.5 ? 0.4 : 0), 56], RIPRAP);
      }
      tower(K(0.560), 1, 190, 1.8, 16);                 // channel beacon offshore
      waterBand(0.49, 0.63, 1, 70, 460, 24, ESTUARY);

      // 12. s=0.589 / -1 / 16 — TURN 8 INFIELD: a small uncovered stand with
      //     hoarding across its front, mostly empty seats, no back wall — so
      //     the scaffold legs and the access track behind it are in full view.
      grandstandEx(0.589, -1, 16, 58, null, null);
      sponsorHoarding(0.576, 0.604, -1, 13, { step: 12, palette: BOARDS });
      marshalPost(K(0.600), -1, 17);
      groundPatch(K(0.589), -1, 40, [70, 0.28, 90], LOT, { samples: 4 });
      place(K(0.578), -1, 38, [6, 3.0, 8], STEEL);      // stand plant / cabins
      place(K(0.600), -1, 38, [6, 2.6, 7], PALE);
      fence(0.570, 0.612, -1, 48, 2.6, MESH);

      // 13. s=0.663 / -1 / 22 — TURN 10: marina that never happened.
      //    Planned hotels / restaurants / marina (RacingCircuits.info,
      //    Wikipedia, NYT 2015) were never finished — blank unglazed concrete
      //    shells. Do NOT invent named towers or yacht clubs (UNCERTAIN).
      // Plain concrete boxes, not cityFront(): building() glazes every block with
      // window panes (20 % lit), the opposite of an unfinished, unlit shell.
      for (let i = 0; i < 9; i++) {
        const h = hash(i * 53 + 11);
        prop(K(0.632 + i * 0.0078), -1, 22 + h * 8,
          [13 + h * 5, 24 + h * 16, 28 + h * 8], i % 2 ? SHELL_D : SHELL);
      }
      {
        // Gap 52 keeps the declared footprint clear of the ribbon (gap 22 with
        // size[0]=110 reached the road → required model rejected).
        const a = anchor(K(0.663), -1, 52);
        const b = [a.r, a.u, a.t];
        const pad = [a.c[0], groundAt(a.c[0], a.c[2], { fallback: a.c[1] }) + 0.1, a.c[2]];
        const emitShells = (stage) => {
          // seat.box takes the FOOT (bottom). Sample terrain under each slab.
          // Podiums kept short in `t` so they do not share a face with the
          // tower slabs (coplanar-audit was red at 12.8 m²).
          const grounded = (offR, offT) => {
            const p = vadd(vadd(pad, a.r, offR), a.t, offT);
            return [p[0], groundAt(p[0], p[2], { fallback: pad[1] }), p[2]];
          };
          stage._mat = MAT.CONCRETE;
          seat.box(stage, grounded(-20, 8), [12, 6.4, 28], SHELL, b);
          seat.box(stage, grounded(-18, 40), [11, 5.4, 24], SHELL_D, b);
          // Staggered heights / offsets so adjacent slab faces are not coplanar.
          const slabs = [
            { t: -28, r: 6,  w: 16, h: 30, d: 14, col: SHELL },
            { t: 4,   r: 12, w: 15, h: 36, d: 13, col: SHELL_D },
            { t: 32,  r: 8,  w: 14, h: 32, d: 13, col: SHELL },
          ];
          for (const s of slabs) {
            const foot = grounded(s.r, s.t);
            seat.box(stage, foot, [s.w, s.h, s.d], s.col, b);
          }
          stage._mat = MAT.METAL;
          seat.cyl(stage, grounded(26, -12), 2.2, 44, SHELL_F, 6, b);
          seat.cyl(stage, grounded(30, 20), 2.0, 40, SHELL_D, 6, b);
          stage._mat = 0;
        };
        modelGroup("korea-marina-shells", {
          center: vadd(pad, a.u, 20), size: [56, 52, 100], basis: b,
        }, emitShells, { required: true });
      }
      for (let i = 0; i < 4; i++) {                     // second rank, stepped back
        const h = hash(i * 61 + 23);
        place(K(0.632 + i * 0.022), -1, 96 + h * 28,
          [14 + h * 6, 28 + h * 14, 14 + h * 5], h < 0.5 ? SHELL_D : SHELL_F);
      }
      backdrop(K(0.665), -1, 260, [220, 38, 28], SHELL_F);
      groundPatch(K(0.663), -1, 64, [110, 0.28, 150], FILL, { samples: 4 });
      marshalPost(K(0.663), -1, 15);

      // 14. s=0.723 / +1 / 6 — TURNS 11-12, entry to the walled stadium
      //     section: armco backed by tyres tight to the track edge, marshal
      //     post in a cut-out. Sight lines shut down here — the debris fence
      //     right behind the wall is what you actually see.
      guardrail(0.700, 0.752, 1, 6, RAIL);
      tyreWall(0.700, 0.752, 1, 8.5, TYRE_K);
      fence(0.698, 0.754, 1, 11, 4.0, MESH);
      marshalPost(K(0.723), 1, 10);

      // 15. s=0.760 / -1 / 8 — TURN 14: tower blocks rise directly behind the
      //     barrier — blank frontage plus one tower carrying scaffold banding,
      //     close enough to read the empty window openings. A second rank
      //     stands behind them so the wall of shells has thickness.
      guardrail(0.735, 0.800, -1, 8, RAIL);
      sponsorHoarding(0.750, 0.795, -1, 8.15, RAIL_ADS);   // bare rail through the tight bend: a 12 m board would stick out past it
      sponsorHoarding(0.960, 0.055, -1, 13, RAIL_ADS);   // opposite the pits
      for (let i = 0; i < 8; i++) {                     // blank frontage, no glazing
        const h = hash(i * 41 + 7);
        prop(K(0.738 + i * 0.0078), -1, 14 + h * 6,
          [12 + h * 5, 22 + h * 14, 26 + h * 8], i % 2 ? SHELL : SHELL_D);
      }
      prop(K(0.760), -1, 20, [13, 44, 13], SHELL);      // tall bare core
      place(K(0.748), -1, 30, [16, 28, 16], SHELL);
      place(K(0.782), -1, 34, [14, 33, 15], SHELL_D);
      for (let i = 0; i < 4; i++) {                     // second rank behind
        const h = hash(i * 67 + 29);
        place(K(0.740 + i * 0.017), -1, 56 + h * 26,
          [15 + h * 7, 26 + h * 16, 15], h < 0.5 ? SHELL_D : SHELL_F);
      }
      prop(K(0.772), -1, 66, [8, 40, 8], SHELL_D);      // second bare core
      backdrop(K(0.768), -1, 250, [200, 34, 26], SHELL_F);

      // 16. s=0.797 / +1 / 10 — TURN 15: tyres across the wall face with
      //     hoarding running its full length; water glimpsed over the top of
      //     the barrier line.
      tyreWall(0.778, 0.818, 1, 11, TYRE_K);
      sponsorHoarding(0.778, 0.818, 1, 12.5, { step: 12, palette: BOARDS });
      guardrail(0.770, 0.826, 1, 9, RAIL);
      fence(0.768, 0.828, 1, 14, 4.0, MESH);
      waterBand(0.75, 0.85, 1, 90, 420, 24, ESTUARY);

      // 17. s=0.864 / -1 / 10 — TURN 17, where the wall was moved back for
      //     visibility (Wikipedia 2011 pit-entry visibility change): armco set
      //     back behind a narrow apron strip, marshal post + camera tower.
      // Split aprons with a gap so their tops are not one flatCoplanar pair.
      runoffApron(K(0.854), -1, 7, 26, APRON);
      runoffApron(K(0.874), -1, 8, 28, APRON);
      guardrail(0.846, 0.882, -1, 26, RAIL);
      fence(0.844, 0.884, -1, 31, 3.4, MESH);
      marshalPost(K(0.858), -1, 14);
      cameraTower(K(0.870), -1, 16);

      // 18. s=0.885 / +1 / 18 — FINAL TURN footbridge.
      //    Tilke footbridge drawing inspiration from local architecture
      //    (RacingCircuits.info). Required modelGroup = stair/lift tower;
      //    overheadSpan carries the deck over the ribbon.
      overheadSpan({
        id: "korea-final-span", frac: 0.885, clearance: 8.0,
        thickness: 1.1, depth: 4.2, supportGap: 2.6, supportWidth: 1.2,
        color: [0.78, 0.79, 0.80], required: true,
      });
      {
        const a = anchor(K(0.885), 1, 18);
        const b = [a.r, a.u, a.t];
        const pad = [a.c[0], groundAt(a.c[0], a.c[2], { fallback: a.c[1] }) + 0.1, a.c[2]];
        const emitBridge = (stage) => {
          stage._mat = MAT.CONCRETE;
          seat.box(stage, pad, [10, 12, 14], PALE, b);
          stage._mat = MAT.METAL;
          seat.box(stage, vadd(pad, a.u, 12), [11, 0.4, 15], STEEL, b);
          seat.box(stage, vadd(vadd(pad, a.r, -5.2), a.u, 6),
            [0.3, 4.5, 8], [0.22, 0.24, 0.28], b);
          seat.box(stage, vadd(vadd(pad, a.r, -8), a.u, 8.2),
            [6, 0.35, 10], [0.78, 0.79, 0.80], b);
          stage._mat = 0;
        };
        modelGroup("korea-final-footbridge", {
          center: vadd(pad, a.u, 7), size: [18, 16, 20], basis: b,
        }, emitBridge, { required: true });
      }
      building(K(0.885), -1, 16, 11, 12, 14, { wall: PALE });
      billboard(K(0.890), 1, 20, 16, 6, PALE);
      groundPatch(K(0.900), 1, 38, [60, 0.28, 80], LOT, { samples: 4 });

      // 19. LAP-WIDE MARSHAL POSTS — filling the gaps the brief rows leave, on
      //     the outfield side so they clear the wide asphalt run-off.
      for (const s of [0.135, 0.225, 0.360, 0.500, 0.640, 0.940]) {
        const k = K(s);
        const a = anchor(k, 1, 17);
        if (onTrack(a.c[0], a.c[2], 6)) continue;
        marshalPost(k, 1, 17);
      }
  };
