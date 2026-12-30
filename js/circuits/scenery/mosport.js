/* Apex 26 — MOSPORT scenery (data only), split out of js/circuits/mosport.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag.

   Brief: docs/tracks/mosport.md. 450 acres of rolling Ontario drumlin farmland
   at Bowmanville, opened 1961 and never rebuilt. Mature MIXED woodland
   (broadleaf AND conifer, never a pine monoculture) on the outside of almost
   every corner, almost no run-off, club-scale buildings. Reads closer to
   Donington than to Fuji: fast, narrow, wooded and old.

   CLOCKWISE, so +1 (right of the centreline) is the INFIELD — paddock, pit
   block and Event Centre live there. -1 is the outside, and that is where the
   woodland lives.

   Block -> brief row (§4) map:
     1  palette + local helpers             (§2 atmosphere, §6 modelling notes)
     2  s 0.970-0.004 +1  pit block (the pit building, on the bay row), broadcast, camera tower
     3  s 0.010  -1 18  start/finish stands, hoarding, gantry
     4  s 0.0183 -1 11  Turn One, the top of the descent
     5  s 0.0467 +1 16  Turn 1 infield — kept OPEN so the drop shows
     6  s 0.1483 -1 10  approach to Clayton, steepest pitch, footbridge
     7  s 0.1817 -1 14  Clayton Corner (T2/2a), the plunging left
     8  s 0.2800 +1 18  Clayton -> Quebec, dark and enclosed both sides
     9  s 0.3117 -1 12  Quebec Corner (T3)
    10  s 0.4200 -1 22  the run down to Moss, lowest and most enclosed
    11  s 0.4817 +1 15  MOSS CORNER (T5a/5b/5c), the double apex — signature
    12  s 0.5400 -1 20  Moss exit, the climb starts
    13  s 0.6600 -1 26  Mario Andretti Straightaway, the sky opens
    14  s 0.7400 +1 30  back-straight infield — drumlin farmland
    15  s 0.8017 -1 12  Turn 8, entry to the Esses, footbridge
    16  s 0.8817 -1 10  The Esses, the most claustrophobic stretch
    17  s 0.9183 +1 16  Whites Corner (T10) and the spectator tunnel
    18  s 0.9600 +1 34  the Event Centre
    19  whole lap: mixed-woodland scatter, sandy shoulders, continuous armco,
        marshal posts (§5, §6)

   Substitutions the emitter set forced (reported, not hidden):
   - Bridges: `circuitKit.pedestrianBridge` is on the frozen 112-member
     scenery(api) contract (silverstone.js uses `overheadSpan` directly), so
     the two crossings (§4, 0.1483 and 0.7930) span between their abutments.
   - The Whites spectator TUNNEL is a required Whites-tunnel modelGroup of
     portal headwalls plus a sunken `groundPatch` approach; nothing bores terrain.
   - Moss Corner's crowd bank is a required Moss-corner-bank modelGroup with
     positive-rake seat tiers — a spectatorHill+terrace pair coplanar-clips.

   Emitter note (measured on this tree, not assumed): forestEdge's opts
   `spacing` is INERT — changing it 20 -> 200 moved the vertex count by zero.
   Cost scales with the s-RANGE (~76k verts per pass per full lap) and the
   `spacing` keys below are kept only to match the sibling circuits' idiom.
   Density is therefore controlled by how far each rank runs, which is why the
   deep rank of mixedWood() covers only the core of its range. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["mosport"] =
  function (api) {
      const { mountain, n, hash, every, anchor, onTrack, terrainYAt, groundAt,
        tree, bush, hedge, forestEdge, vadd, MAT, modelGroup, seat,
        grandstandEx, spectatorHill, indexSolid,
        guardrail, fence, tyreWall, marshalPost, cameraTower, broadcastCompound,
        billboard, sponsorHoarding, gantry, groundPatch,
        place, ridge, circuitKit, track, ds, addBox } = api;

      // 1. PALETTE + LOCAL HELPERS
      //    Bright North American summer: warmer and more saturated than
      //    Donington's overcast English green, but still a green theme.
      //    Two tree families on purpose — broadleaf maple/oak and dark
      //    blue-green spruce — because §6 forbids a pine monoculture.
      const { K } = api;            // the contract's frac -> node index (normalised for negatives)

      const LEAF      = [0.24, 0.42, 0.18];   // mature broadleaf, full summer
      const LEAF_D    = [0.17, 0.31, 0.15];   // shaded depth of the wood
      const LEAF_L    = [0.33, 0.50, 0.22];   // sunlit maple crown
      const CONIF     = [0.12, 0.25, 0.19];   // spruce, dark and blue
      const CONIF_L   = [0.16, 0.31, 0.22];   // white pine, lighter
      const HEDGE_C   = [0.19, 0.32, 0.16];
      const GRASS     = [0.33, 0.45, 0.21];   // mown drumlin pasture
      const ROUGH     = [0.38, 0.43, 0.24];   // unmown field
      const SAND      = [0.66, 0.58, 0.42];   // dry sandy shoulder (§2)
      const ARMCO     = [0.76, 0.77, 0.78];
      const FENCE_C   = [0.58, 0.60, 0.60];
      const TYRE_R    = [0.76, 0.12, 0.13];
      // Board runs in 36 m blocks: red, white, club blue (#15316).
      const BOARDS = [[0.80, 0.11, 0.12], [0.93, 0.93, 0.91], [0.10, 0.26, 0.56]].flatMap((c) => [c, c, c]);
      const TYRE_Y    = [0.90, 0.90, 0.88];
      const WALL      = [0.82, 0.81, 0.77];   // pale club-scale cladding
      const WALL_2    = [0.72, 0.73, 0.71];
      const ROOF      = [0.40, 0.42, 0.44];
      const CONCRETE  = [0.64, 0.64, 0.62];
      const TARMACISH = [0.30, 0.30, 0.31];

      // Ridge parallel to the track. ridge()'s `ang` is a SCALAR heading,
      // derived from two anchor() reads. Centreline sample (side 1, dist 0,
      // four nodes ahead). Same spelling as Donington (#7151 C5c).
      const layRidge = CircuitKit.slopeRidge({
        anchor, onTrack, groundAt, ridge,
        headingAt: CircuitKit.headingAt({ anchor, n }),
      });
      // One well-spaced parkland specimen — broadleaf only, jittered so a row
      // never lines up. Used where the brief asks for OPEN ground.
      const specimen = (k, side, dist, seed) => {
        const h = hash(k * 17 + seed);
        const d = dist + h * 9;
        const a = anchor(k, side, d);
        if (onTrack(a.c[0], a.c[2], 9)) return;
        tree(k, side, d, 9.0 + h * 7.0, h < 0.4 ? LEAF_L : (h < 0.75 ? LEAF : LEAF_D));
      };
      // One tree from the MIXED bush: roughly a third conifer, and the
      // conifers stand taller and narrower than the maples around them.
      const mixedTree = (k, side, dist, seed) => {
        const h = hash(k * 23 + seed);
        const d = dist + h * 7;
        const a = anchor(k, side, d);
        if (onTrack(a.c[0], a.c[2], 8)) return;
        if (h < 0.34) tree(k, side, d, 13.0 + h * 22.0, h < 0.17 ? CONIF : CONIF_L);
        else tree(k, side, d, 8.5 + h * 7.5, h < 0.62 ? LEAF : (h < 0.86 ? LEAF_L : LEAF_D));
      };
      // A mixed wood: broadleaf front rank, conifer rank behind it. Two
      // forestEdge passes at different gaps is the only way to mix species.
      const mixedWood = (s0, s1, side, gap, depth, sp) => {
        const q = (s1 - s0) * 0.25;
        forestEdge(s0, s1, side, gap, { col: LEAF, spacing: sp });
        forestEdge(s0 + q * 0.4, s1 - q * 0.4, side, gap + depth * 0.5, { col: CONIF, spacing: sp + 3 });
        forestEdge(s0 + q, s1 - q, side, gap + depth, { col: LEAF_D, spacing: sp + 5 });
      };
      // The 2011 pedestrian crossings at Turns 2 and 7 — the circuit's only
      // built verticals over the road. Abutments AND a deck: a bridge you can
      // see daylight through is not a bridge.
      const footbridge = (s, seed) => {
        const k = K(s);
        circuitKit.pedestrianBridge({ id: "kit:mosport:foot-" + seed, frac: s,
          clearance: 5.5, depth: 3, thickness: 0.9, required: true });
        place(k, 1, 12, [3.2, 6.5, 4.5], CONCRETE);
        place(k, -1, 12, [3.2, 6.5, 4.5], CONCRETE);
        place(K(s + 0.0015), 1, 16, [2.4, 3.0, 3.0], WALL_2);
        place(K(s - 0.0015), -1, 16, [2.4, 3.0, 3.0], WALL_2);
        specimen(K(s + 0.004), -1, 24, seed);
      };

      // 2. s 0.970–0.004 +1 — PIT BLOCK, PADDOCK, BROADCAST, CAMERA TOWER
      //    §4: ONE long low flat-roofed garage run, club scale, NO tower
      //    stack. Highest point of the lap.
      //    It IS the pit building (`def.pit.building`): the engine keeps the
      //    lane, the twelve team bays and their door frames and drops its own
      //    garage shell, so the run stands ON the bay row, read off
      //    `track.pit` (it was a 128 m box centred on the start line: 4 m
      //    onto the lane, short of the first 52 m of bays, 48 m past the last).
      //    The row here falls 3.2 m and bows 0.63 m toward the lane, and the
      //    group is tested as ONE box: off the lane by 0.3 m, over every bay
      //    front within 1 m. So the block is STRAIGHT in plan — its front Q
      //    behind the chord through the row's two ends, which is 0.35 m behind
      //    the garage line at the end bays and 0.98 m at the middle ones — and
      //    pitched in six runs that follow the floor. Q passes from 0.334 to
      //    0.370 (measured; outside it the build fails loudly: the group is
      //    superseded, or `invalid` for a bay it does not cover). It cannot
      //    run past the row: the lane turns into Turn One there and every
      //    metre of overhang costs 3 cm of that window. So the short annex
      //    stands behind the north end instead of beyond it, footed down the
      //    paddock slope.
      {
        const P = track.pit, row = P.row, L = track.total, S = P.side, G = P.off.workOut, bays = row.boxes;
        const arc = (s) => ((s % L) + L) % L, span = arc(row.s1 - row.s0);
        const Q = 0.354, ROOM = 13.2, BACK = 14.4, E = 0.6, FOOT = -1.4, CEIL = 5.35, RUNS = 6, DARK = [0.22, 0.23, 0.24];
        // A point ON the garage line at arc s, on the pit floor.
        const onLine = (s) => {
          const kf = arc(s) / ds, k = Math.round(kf), a = anchor(k, S, G);
          return { p: vadd(vadd(a.c, a.t, (kf - k) * ds), a.u, 0.33), r: a.r };
        };
        // The plan frame: C along the chord from the first bay to the last, R the track's right, both level.
        const A = onLine(row.s0).p, B = onLine(row.s0 + span).p, rm = onLine(row.s0 + span / 2).r;
        const LC = Math.hypot(B[0] - A[0], B[2] - A[2]), C = [(B[0] - A[0]) / LC, 0, (B[2] - A[2]) / LC];
        const rd = rm[0] * C[0] + rm[2] * C[2], rl = Math.hypot(rm[0] - rd * C[0], rm[2] - rd * C[2]);
        const R = [(rm[0] - rd * C[0]) / rl, 0, (rm[2] - rd * C[2]) / rl];
        const zOf = (p) => (p[0] - A[0]) * C[0] + (p[2] - A[2]) * C[2];
        // Run j of RUNS: its floor joins the garage line's own height at both of its ends, so the
        // roofline follows the fall (0.4 % at the first bay, 4.8 % at the last) without a step.
        // x runs back from the chord, y up from the floor, z along from the run's start. Every
        // other run stands 3 cm (TrackGeom.MIN_SEP) higher and further back: each laps the next
        // by 8 cm (see garages), and two laps on one plane are what the coplanar sweep ratchets.
        const run = (j) => {
          const p0 = onLine(row.s0 + span * j / RUNS).p, p1 = onLine(row.s0 + span * (j + 1) / RUNS).p;
          const z0 = zOf(p0), dz = zOf(p1) - z0, dy = p1[1] - p0[1], len = Math.hypot(dz, dy);
          const T = [C[0] * dz / len, dy / len, C[2] * dz / len];
          const U = [R[1] * T[2] - R[2] * T[1], R[2] * T[0] - R[0] * T[2], R[0] * T[1] - R[1] * T[0]];
          const o = [A[0] + C[0] * z0, p0[1], A[2] + C[2] * z0], sep = (j & 1) * 0.03;
          return { len, z: (p) => (zOf(p) - z0) * len / dz, b: [R, U, T],
                   at: (x, y, z) => vadd(vadd(vadd(o, R, S * (x + sep)), U, y + sep), T, z) };
        };
        // One emitter, run twice: without a stage it only measures, so the declared box IS the built one
        // (the lane guard and the bay cover both read that box, and its front has centimetres to spare).
        const ext = [1e9, -1e9, 1e9, -1e9, 1e9, -1e9];
        const slab = (stage, f, x0, x1, y0, y1, z0, z1, col) => {
          if (stage) return addBox(stage, f.at((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), [x1 - x0, y1 - y0, z1 - z0], col, f.b);
          for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
            const p = f.at(x, y, z), v = [p[0] * R[0] + p[2] * R[2], p[1], p[0] * C[0] + p[2] * C[2]];
            for (let i = 0; i < 3; i++) { ext[2 * i] = Math.min(ext[2 * i], v[i]); ext[2 * i + 1] = Math.max(ext[2 * i + 1], v[i]); }
          }
        };
        const garages = (stage) => {
          for (let j = 0; j < RUNS; j++) {
            // A run's ends stand square to its own pitch, so as the fall steepens two neighbours
            // part at the roofline (6 cm at the last joint): each run laps the next by 8 cm.
            const f = run(j), last = j === RUNS - 1, z0 = j ? 0 : -E, z1 = f.len + (last ? E : 0.08);
            // One continuous flat-roofed garage run — club scale, no tower stack. Hollow over the
            // engine's bays: a roof, a fascia band above their lintels, a back wall behind their rooms.
            // The band starts at 5.35 m: a bay's room is level, so on the 4.7 % of the last
            // bay its ceiling stands 5.29 m over the pitched floor at its downhill end.
            slab(stage, f, Q, BACK + 0.6, 5.65, 6.0, z0, z1, ROOF);
            slab(stage, f, Q + 0.1, BACK, CEIL, 5.65, z0, z1, WALL);
            slab(stage, f, ROOM, BACK, FOOT, CEIL, z0, z1, WALL);
            // The end walls, clear of the first and the last bay's room (the pad falls away
            // 0.9 m within a metre of the first bay, so every wall is footed below it).
            if (!j) slab(stage, f, Q + 0.1, ROOM, FOOT, CEIL, z0, z0 + 0.3, WALL);
            if (last) slab(stage, f, Q + 0.1, ROOM, FOOT, CEIL, z1 - 0.3, z1, WALL);
            // Door bays (the stalls' two-tone doors) — on the paddock face now: the lane face is the engine's.
            for (let i = 0; i < bays.length - 2; i++) {
              if (Math.floor(i * RUNS / bays.length) !== j) continue;
              const zc = f.z(onLine(bays[i].s).p);
              slab(stage, f, BACK, BACK + 0.15, -0.1, 4.0, zc - 3.2, zc + 3.2, i & 1 ? WALL_2 : DARK);
            }
            // Short annex at the north end of the block (race admin / tech), behind the last two
            // bays; 3.5 m short of the end wall, clear of the tree that stands off that corner.
            if (last) {
              slab(stage, f, BACK - 0.2, BACK + 9, -3.8, 4.2, z1 - 21.5, z1 - 3.5, WALL_2);
              slab(stage, f, BACK, BACK + 9.4, 4.2, 4.5, z1 - 22, z1 - 3, ROOF);
            }
          }
        };
        garages(null);
        const mid = (i) => (ext[2 * i] + ext[2 * i + 1]) / 2;
        modelGroup("mosport-pit-garages", {
          center: [R[0] * mid(0) + C[0] * mid(2), mid(1), R[2] * mid(0) + C[2] * mid(2)],
          size: [ext[1] - ext[0], ext[3] - ext[2], ext[5] - ext[4]], basis: [R, [0, 1, 0], C],
        }, garages, { required: true });
        // Paddock apron behind the garages — gravel-grey club tarmac.
        groundPatch(Math.round(arc(row.s0 + span / 2) / ds), S, G + 16, [36, 0.18, 104], TARMACISH);
      }
      // Motorhome row omitted: awning posts bury on the paddock verge slope
      // (ground-audit 0.26–0.56 m). Club garages + broadcast already carry mass.
      broadcastCompound(K(0.0180), 1, 30, { vanCol: WALL_2 });
      cameraTower(K(0.0040), 1, 22, { h: 10.5 });
      // Paddock perimeter, not a spectator debris fence.
      fence(0.9500, 0.0540, 1, 30, 2.4, FENCE_C);
      marshalPost(K(0.0050), 1, 16);

      // 3. s 0.010 -1 18 — START/FINISH: TWO MODEST STEEL BANKS
      //    grandstandEx(s, side, gap, len, shell, crowd) — shell/crowd are
      //    COLOUR ARRAYS; null lets the emitter pick a livery.
      grandstandEx(0.0040, -1, 18, 68, null, null);
      grandstandEx(0.0300, -1, 18, 46, null, null);
      sponsorHoarding(0.9930, 0.0520, -1, 12.5, { step: 12, palette: BOARDS });
      fence(0.9880, 0.0600, -1, 11.5, 3.0, FENCE_C);
      gantry(0.0020, 7.0, [0.80, 0.80, 0.78]);
      spectatorHill(0.9850, 0.0450, -1, 30, { col: GRASS });

      // 4. s 0.0183 -1 11 — TURN ONE: the straight tips into the descent
      //    Almost no run-off (§5): armco hard on the outside, tyres at the
      //    apex, and the wood tight behind the barrier so it reads enclosed.
      guardrail(0.0120, 0.0560, -1, 11, ARMCO);
      tyreWall(0.0150, 0.0260, -1, 11.5, TYRE_R);
      marshalPost(K(0.0183), -1, 14);
      mixedWood(0.0130, 0.0650, -1, 16, 20, 11);
      groundPatch(K(0.0210), -1, 13, [7, 0.16, 46], SAND);

      // 5. s 0.0467 +1 16 — TURN 1 INFIELD: KEEP IT OPEN
      //    §4/§6: open mown grass falling away, a ridge running WITH the
      //    slope, a scatter of specimen trees. This is where the drop first
      //    shows, so nothing tall goes near the track edge.
      groundPatch(K(0.0467), 1, 22, [34, 0.16, 90], GRASS);
      layRidge(K(0.0480), 1, 74, 78, 22, 6.0, GRASS);
      layRidge(K(0.0900), 1, 96, 70, 18, 4.5, ROUGH);
      for (let i = 0; i < 7; i++) specimen(K(0.0300 + i * 0.0150), 1, 34 + (i % 3) * 13, 100 + i * 13);
      hedge(0.0650, 0.1150, 1, 52, 2.0, HEDGE_C);

      // 6. s 0.1483 -1 10 — APPROACH TO CLAYTON: the steepest pitch (§3)
      //    Armco and a continuous mixed wood. Nothing built. A pedestrian
      //    crossing (real: footbridge at Turn 2).
      guardrail(0.1050, 0.1750, -1, 10.5, ARMCO);
      mixedWood(0.1050, 0.1800, -1, 14, 22, 10);
      footbridge(0.1483, 11);
      groundPatch(K(0.1400), -1, 12, [6, 0.16, 60], SAND);
      marshalPost(K(0.1300), -1, 13);

      // 7. s 0.1817 -1 14 — CLAYTON CORNER (T2/2a; turns[1] = T2 apex 0.1495)
      //    A dramatic plunging left, 20 m of drop through the corner. Tyres
      //    on the OUTSIDE (+1, right of a left-hander) from the T2 apex through
      //    2a (built k peaks 0.150 / 0.185), clear of the footbridge piers at
      //    0.1483; armco and a spectator bank in the trees on the inside.
      guardrail(0.1700, 0.2300, -1, 11, ARMCO);
      tyreWall(0.1510, 0.1930, 1, 12.0, TYRE_R);
      // Bank pushed well past the tyre wall (clip was 1.56–1.59 m @ 0.188).
      spectatorHill(0.1700, 0.2050, -1, 42, { rows: 2, col: GRASS });
      marshalPost(K(0.1817), -1, 15);
      mixedWood(0.1780, 0.2450, -1, 28, 24, 11);
      fence(0.1680, 0.2150, -1, 20, 2.8, FENCE_C);

      // 8. s 0.2800 +1 18 — CLAYTON -> QUEBEC: dark and enclosed
      //    Woodland BOTH sides here, a small bank on the inside, continuous
      //    armco. The only stretch where the infield is allowed to close in.
      guardrail(0.2300, 0.3250, 1, 12, ARMCO);
      guardrail(0.2300, 0.3050, -1, 11, ARMCO);
      // Shorter bank, fewer rows — self-coplanar end-caps at gap 22 (flatCoplanar
      // 2.37 m²). Kept as a low inside knoll, not a full terrace.
      spectatorHill(0.2720, 0.2920, 1, 28, { rows: 2, col: GRASS });
      mixedWood(0.2350, 0.3200, 1, 36, 22, 13);
      mixedWood(0.2250, 0.3050, -1, 15, 24, 11);
      marshalPost(K(0.2800), 1, 16);

      // 9. QUEBEC CORNER (T3) at 0.2787, with protection through the exit.
      //    Armco and tyres near the apex, then a marshal post, wood,
      //    and a billboard on the exit fence.
      guardrail(0.2760, 0.3600, -1, 11, ARMCO);
      tyreWall(0.2760, 0.2930, -1, 12.0, TYRE_Y);
      marshalPost(K(0.3117), -1, 14);
      mixedWood(0.2980, 0.3700, -1, 14, 22, 10);
      fence(0.3000, 0.3500, -1, 15, 2.8, FENCE_C);
      billboard(K(0.3350), -1, 16, 9, 3.2, [0.74, 0.73, 0.70]);
      groundPatch(K(0.3150), -1, 13, [7, 0.16, 40], SAND);

      // 10. s 0.4200 -1 22 — THE RUN DOWN TO MOSS, still falling
      //     The lowest and most enclosed part of the lap. Continuous wood,
      //     sandy shoulder, one marshal post, nothing built.
      guardrail(0.3600, 0.4700, -1, 11.5, ARMCO);
      mixedWood(0.3600, 0.4700, -1, 18, 26, 11);
      groundPatch(K(0.4050), -1, 14, [8, 0.16, 70], SAND);
      // 12..22 m: it also covers the 0.44 sandy shoulder, so nothing else lays
      // one under it on the same plane.
      groundPatch(K(0.4400), -1, 12, [10, 0.16, 56], SAND);
      marshalPost(K(0.4200), -1, 16);
      // Infield stays OPEN here too — §6: the drop must read. Specimens stop
      // short of the Moss bank (0.4865) so crowns cannot fold into it.
      for (let i = 0; i < 4; i++) specimen(K(0.3750 + i * 0.0180), 1, 44 + (i % 2) * 16, 200 + i * 9);
      layRidge(K(0.4150), 1, 82, 72, 20, 5.0, ROUGH);

      // 11. s 0.4817 +1 15 — MOSS CORNER (T5a/5b/5c), THE SIGNATURE
      //     Double-apex complex Stirling Moss asked for (Wikipedia / IMSA).
      //     The operator map labels it 5a/5b/5c; turns[4] (T5) holds the
      //     5b hairpin apex, 0.4812. Tyres on both apexes; a required
      //     modelGroup bank on the inside (a spectatorHill+terrace pair
      //     coplanar-clips for 1.8 m / 8 m²).
      tyreWall(0.4700, 0.4830, 1, 12.5, TYRE_R);
      tyreWall(0.4900, 0.5030, 1, 12.5, TYRE_R);
      // Book the Moss bank + hairpin fold so deferred plantTree crowns cannot
      // grow through the required modelGroup (clip was 2.6 m). Both sides: the
      // hairpin folds -1 trees into the +1 bank in world XZ.
      indexSolid(0.465, 0.510, 1, 22, 28);
      indexSolid(0.465, 0.510, -1, 18, 24);
      {
        // Inside of Moss (+1). Short along-run: a 50 m AABB at the hairpin
        // cuts the opposite arm (footprint rejected). Rows rise away from track.
        const sMoss = 0.4865;
        const gap0 = 30;
        const a0 = anchor(K(sMoss), 1, gap0);
        if (!onTrack(a0.c[0], a0.c[2], 10)) {
          const b0 = [a0.r, a0.u, a0.t];
          modelGroup("mosport-moss-corner-bank", {
            center: vadd(a0.c, a0.u, 4.5), size: [14, 12, 28], basis: b0,
          }, (stage) => {
            const SEAT_C = [[0.78, 0.28, 0.22], [0.86, 0.86, 0.84], [0.22, 0.34, 0.56]];
            const len = 22;
            for (let t = 0; t < 4; t++) {
              const ai = anchor(K(sMoss), 1, gap0 + t * 2.6);
              const bi = [ai.r, ai.u, ai.t];
              // Stagger riser heights so consecutive tops are never coplanar.
              const h = 1.35 + t * 1.85 + (t % 2) * 0.12;
              const tierLen = len - t * 1.2;
              stage._mat = MAT.CONCRETE;
              seat.box(stage, vadd(ai.c, ai.u, h * 0.5),
                [2.6, h, tierLen], t % 2 ? CONCRETE : WALL_2, bi);
              // Seats ON the tread (not flush on the track face — that coplanared
              // 64 m² of shell vs fabric). Small lift clears the concrete top.
              stage._mat = MAT.FABRIC;
              seat.box(stage, vadd(ai.c, ai.u, h + 0.48 + t * 0.05),
                [2.0, 0.85, tierLen * 0.88], SEAT_C[t % 3], bi);
              stage._mat = 0;
            }
            // Grass berm behind the top row — set back so it cannot share a
            // face with the uppermost tread.
            const aB = anchor(K(sMoss), 1, gap0 + 14);
            stage._mat = MAT.CONCRETE;
            seat.box(stage, vadd(aB.c, aB.u, 2.4), [4.5, 4.4, len - 8], GRASS,
              [aB.r, aB.u, aB.t]);
            stage._mat = 0;
          }, { required: true });
        }
      }
      marshalPost(K(0.4865), 1, 15);
      fence(0.4620, 0.5150, 1, 20, 3.0, FENCE_C);
      sponsorHoarding(0.4830, 0.5050, 1, 18, { step: 12, palette: BOARDS });
      guardrail(0.4640, 0.5200, -1, 11, ARMCO);
      tyreWall(0.4780, 0.4960, -1, 12.0, TYRE_Y);
      // No near mixedWood at Moss: the hairpin folds -1 trees into the +1 bank
      // in world space (clip 2.6 m). Far belt only, well outside the fold.
      forestEdge(0.4600, 0.5250, -1, 50, { col: LEAF_D, spacing: 20 });   // mid belt: Moss is the enclosed low point
      forestEdge(0.4600, 0.5250, -1, 72, { col: LEAF_D, spacing: 22 });
      forestEdge(0.4700, 0.5150, -1, 92, { col: CONIF, spacing: 26 });

      // 12. s 0.5400 -1 20 — MOSS EXIT: THE CLIMB STARTS
      //     Armco, a low ridge carrying the ground up, the wood set BACK as
      //     the trees open out (§4).
      guardrail(0.5150, 0.6000, -1, 12, ARMCO);
      layRidge(K(0.5400), -1, 62, 76, 20, 6.0, GRASS);
      layRidge(K(0.5800), -1, 76, 68, 18, 4.5, ROUGH);
      forestEdge(0.5200, 0.6100, -1, 40, { col: LEAF, spacing: 15 });
      forestEdge(0.5400, 0.5950, -1, 58, { col: CONIF, spacing: 18 });
      marshalPost(K(0.5400), -1, 15);
      groundPatch(K(0.5500), -1, 15, [10, 0.16, 70], GRASS);

      // 13. s 0.6600 -1 26 — MARIO ANDRETTI STRAIGHTAWAY
      //     The fastest part of the lap, and climbing. Trees set BACK on both
      //     sides, hoarding on the fence, two billboards. The one place the
      //     sky opens (§4) — so nothing tall inside gap 26.
      guardrail(0.6000, 0.7400, -1, 12.5, ARMCO);
      guardrail(0.6000, 0.7400, 1, 13.5, ARMCO);
      fence(0.6100, 0.7300, -1, 17, 3.0, FENCE_C);
      sponsorHoarding(0.6200, 0.7000, -1, 15, { step: 12, palette: BOARDS });
      billboard(K(0.6400), -1, 20, 11, 3.6, [0.76, 0.75, 0.72]);
      billboard(K(0.6950), -1, 20, 11, 3.6, [0.70, 0.72, 0.74]);
      forestEdge(0.6000, 0.7400, -1, 46, { col: LEAF, spacing: 17 });
      forestEdge(0.6300, 0.7150, -1, 64, { col: CONIF, spacing: 20 });
      marshalPost(K(0.6600), -1, 18);

      // 14. s 0.7400 +1 30 — BACK-STRAIGHT INFIELD: DRUMLIN FARMLAND
      //     Mown grass, a hedge field boundary, isolated trees, a shallow
      //     ridge. Rural and empty (§4) — the Ontario tell.
      groundPatch(K(0.7000), 1, 34, [46, 0.16, 120], GRASS);
      groundPatch(K(0.7800), 1, 40, [40, 0.16, 90], ROUGH);
      hedge(0.6500, 0.7900, 1, 30, 2.1, HEDGE_C);
      hedge(0.7100, 0.7700, 1, 62, 2.0, HEDGE_C);
      layRidge(K(0.7400), 1, 88, 88, 24, 5.0, ROUGH);
      for (let i = 0; i < 8; i++) specimen(K(0.6450 + i * 0.0190), 1, 44 + (i % 3) * 18, 300 + i * 11);
      marshalPost(K(0.7400), 1, 20);

      // 15. s 0.8017 -1 12 — TURN 8, ENTRY TO THE ESSES
      //     Tyres at the apex, marshal post, wood tight. A pedestrian
      //     crossing (real: the Canadian Tire bridge between T7 and T8).
      guardrail(0.7700, 0.8300, -1, 11, ARMCO);
      tyreWall(0.7940, 0.8110, -1, 12.0, TYRE_R);
      marshalPost(K(0.8017), -1, 14);
      mixedWood(0.7700, 0.8400, -1, 14, 22, 10);
      footbridge(0.7930, 27);
      groundPatch(K(0.8050), -1, 13, [7, 0.16, 44], SAND);

      // 16. s 0.8817 -1 10 — THE ESSES: the most claustrophobic stretch
      //     A downhill flick with the woods closed right in. Armco BOTH
      //     sides, tyres on the blind apex, nothing built.
      guardrail(0.8350, 0.9100, -1, 10.5, ARMCO);
      guardrail(0.8350, 0.9100, 1, 11.5, ARMCO);
      tyreWall(0.8740, 0.8900, -1, 11.5, TYRE_Y);
      mixedWood(0.8350, 0.9150, -1, 13, 20, 9);
      mixedWood(0.8400, 0.9050, 1, 16, 18, 11);
      marshalPost(K(0.8817), -1, 13);

      // 17. s 0.9183 +1 16 — WHITES CORNER (T10) AND THE SPECTATOR TUNNEL
      //     The last corner onto the pit straight, still climbing. Tyres
      //     inside, a stand and hoarding on the exit, marshal post at the
      //     apex. A spectator tunnel passes under the track here — built as
      //     two portal headwalls and a sunken approach apron.
      tyreWall(0.9100, 0.9270, 1, 12.5, TYRE_R); // T10 inside tyre wall
      // Exit stand pushed past the tunnel portals (was clipping 1.65 m @ 0.922).
      grandstandEx(0.9480, 1, 32, 44, null, null);
      sponsorHoarding(0.9300, 0.9650, 1, 18, { step: 12, palette: BOARDS });
      marshalPost(K(0.9183), 1, 14);
      // No spectatorHill here — hill treads self-clipped at frac 0.911.
      fence(0.9000, 0.9600, 1, 20, 3.0, FENCE_C);
      // Spectator tunnel under Whites — INFIELD portal only inside the group
      // (a dual-side AABB covers the road → emitted footprint rejected).
      // Outside headwall is a separate place() beyond the barrier.
      // Book Whites portals so deferred roadside trees clear them.
      indexSolid(0.908, 0.930, 1, 18, 16);
      indexSolid(0.908, 0.930, -1, 16, 14);
      {
        const a = anchor(K(0.9183), 1, 24);
        if (!onTrack(a.c[0], a.c[2], 8)) {
          const b = [a.r, a.u, a.t];
          modelGroup("mosport-whites-tunnel", {
            center: vadd(a.c, a.u, 1.8), size: [10, 6, 12], basis: b,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            seat.box(stage, vadd(a.c, a.u, 1.4), [3.6, 2.8, 5.2], CONCRETE, b);
            seat.box(stage, vadd(vadd(a.c, a.t, 2.9), a.u, 0.95),
              [3.2, 1.9, 0.4], WALL_2, b);
            seat.box(stage, vadd(vadd(a.c, a.t, -2.9), a.u, 0.95),
              [3.2, 1.9, 0.4], WALL_2, b);
            stage._mat = 0;
          }, { required: true });
        }
      }
      place(K(0.9183), -1, 22, [3.6, 2.8, 5.2], CONCRETE);
      groundPatch(K(0.9183), 1, 30, [12, 0.18, 20], TARMACISH);
      // Outside of Whites — wood beyond the outside portal (clip @ 0.916).
      guardrail(0.8950, 0.9700, -1, 11, ARMCO);
      mixedWood(0.8950, 0.9100, -1, 36, 20, 12);
      mixedWood(0.9300, 0.9650, -1, 36, 20, 12);
      forestEdge(0.9050, 0.9350, -1, 70, { col: CONIF, spacing: 24 });

      // 18. s 0.9600 +1 34 — THE EVENT CENTRE
      //     Grand Prix Track Event Centre: ~23,000 sq ft multi-level hall with
      //     open-air rooftop overlooking the circuit (official CTMP facilities
      //     page; canadianracer: built 2013 outside turn 10 / front straight).
      {
        const a = anchor(K(0.9600), 1, 38);
        const foot = a.c.slice();
        const gy = groundAt(foot[0], foot[2]);
        if (gy != null) foot[1] = Math.max(foot[1], gy - 0.15);
        const b = [a.r, a.u, a.t];
        modelGroup("mosport-event-centre", {
          center: vadd(foot, a.u, 6.5), size: [28, 18, 64], basis: b,
        }, (stage) => {
          // Long low hall — contemporary cladding, not a GP palace.
          seat.box(stage, vadd(foot, a.u, 3.4), [20, 6.8, 52], WALL, b);
          // Floor-to-ceiling glass band facing the track (−r).
          stage._mat = MAT.GLASS;
          seat.box(stage, vadd(vadd(foot, a.r, -10.1), a.u, 3.6),
            [0.35, 5.2, 46], [0.28, 0.38, 0.48], b);
          stage._mat = MAT.CONCRETE;
          // Flat roof deck + open-air rooftop parapet (1,200 sq ft rooftop).
          seat.box(stage, vadd(foot, a.u, 7.0), [21.2, 0.45, 54], ROOF, b);
          seat.box(stage, vadd(vadd(foot, a.r, -9.5), a.u, 7.55),
            [0.35, 0.9, 48], WALL_2, b);
          seat.box(stage, vadd(vadd(foot, a.r, 9.5), a.u, 7.55),
            [0.35, 0.9, 48], WALL_2, b);
          // Stone fireplace mass on the far flank (official: double-sided stone).
          seat.box(stage, vadd(vadd(foot, a.r, 6.5), a.u, 3.2),
            [4.5, 6.0, 5.5], [0.48, 0.44, 0.40], b);
          // Annex / kitchen wing.
          const wing = vadd(foot, a.t, 32);
          seat.box(stage, vadd(wing, a.u, 2.1), [12, 4.2, 16], WALL_2, b);
          seat.box(stage, vadd(wing, a.u, 4.35), [12.8, 0.3, 17], ROOF, b);
          stage._mat = 0;
        }, { required: true });
      }
      groundPatch(K(0.9620), 1, 24, [22, 0.18, 52], TARMACISH);
      hedge(0.9440, 0.9860, 1, 20, 2.2, HEDGE_C);
      for (let i = 0; i < 4; i++) specimen(K(0.9500 + i * 0.0110), 1, 68, 400 + i * 7);

      // 19. WHOLE LAP — mixed-woodland scatter, base armco, marshal posts
      //     §1/§6: mature mixed woodland on the OUTSIDE of almost every
      //     corner; the infield stays open where the drop shows. The hash
      //     gate drops roughly half the candidates and the distance jitter
      //     breaks any rank, so the wood never reads as a planted row.
      every(23, (k) => {
        const s = k / n;
        const h = hash(k * 37 + 5);
        if (h < 0.46) return;
        for (const side of [-1, 1]) {
          // Infield stays OPEN where the descent has to read (§6).
          if (side > 0 && s > 0.015 && s < 0.145) continue;   // Turn 1 fall
          if (side > 0 && s > 0.345 && s < 0.530) continue;   // run to Moss + bank
          if (side > 0 && s > 0.630 && s < 0.800) continue;   // farmland
          if (side > 0 && s > 0.900 && s < 0.940) continue;   // Whites tunnel
          if (side > 0 && (s > 0.930 || s < 0.070)) continue; // paddock side
          // Outside wood clears the Whites outside portal / Moss armco.
          if (side < 0 && s > 0.455 && s < 0.520) continue;
          if (side < 0 && s > 0.900 && s < 0.940) continue;
          const g = hash(k * 53 + (side > 0 ? 11 : 3));
          if (g < 0.26) continue;
          const dist = 22 + g * 24 + (side < 0 ? 4 : 12);
          const a = anchor(k, side, dist);
          if (onTrack(a.c[0], a.c[2], 10)) continue;
          mixedTree(k, side, dist, 600 + (side > 0 ? 7 : 0));
          if (g > 0.84) bush(k, side, dist - 7, LEAF_D);
        }
      });

      // Deep wood belts behind the near rank, so the outside of the lap has a
      // horizon of trees rather than a single planted line.
      forestEdge(0.0150, 0.1000, -1, 58, { col: CONIF, spacing: 24 });
      forestEdge(0.1700, 0.2800, -1, 58, { col: CONIF, spacing: 24 });
      // Skip 0.38–0.48 Moss fold — near wood lives in the Moss block above.
      forestEdge(0.5250, 0.6000, -1, 52, { col: LEAF_D, spacing: 23 });
      forestEdge(0.8300, 0.9000, -1, 56, { col: CONIF, spacing: 25 });
      forestEdge(0.9400, 0.9900, -1, 56, { col: CONIF, spacing: 25 });
      forestEdge(0.2300, 0.3300, 1, 54, { col: CONIF, spacing: 26 });
      forestEdge(0.8500, 0.9000, 1, 46, { col: LEAF_D, spacing: 24 });

      // Drumlin field boundaries on the farmland side.
      hedge(0.1500, 0.2200, 1, 44, 2.0, HEDGE_C);
      hedge(0.5400, 0.6200, 1, 36, 2.0, HEDGE_C);

      // Almost no run-off anywhere (§5): armco IS the edge of the world.
      // Sponsor boards in 36 m one-colour blocks (#15316): Canadian red and white with a club blue.
      {
        const RED = [0.80, 0.11, 0.12], WHT = [0.93, 0.93, 0.91], BLU = [0.10, 0.26, 0.56];
        for (const [s0, s1, side, gap, a, b] of [
          [0.262, 0.292, -1, 13.4, RED, WHT],   // T3, outside
          [0.372, 0.4, 1, 15.4, BLU, WHT],   // T4, outside
          [0.866, 0.894, 1, 13, RED, WHT],   // T9, outside
        ]) sponsorHoarding(s0, s1, side, gap, { h: 1.2, step: 12, palette: [a, a, a, b, b, b] });
      }
      guardrail(0.0, 1.0, -1, 13.0, ARMCO);
      guardrail(0.055, 0.945, 1, 14.0, ARMCO);

      // Dry sandy shoulders rather than kerbing everywhere (§2).
      for (let i = 0; i < 9; i++) {
        const s = 0.02 + i * 0.105;
        if (i === 4 || i === 5) continue;  // Moss approach and exit have their own verge patches.
        groundPatch(K(s), -1, 12, [6, 0.14, 34], SAND);
      }

      // Posts on the eighths, skipping the ones already placed above.
      for (let i = 0; i < 8; i++) {
        const s = i / 8;
        if (s > 0.43 && s < 0.56) continue;
        marshalPost(K(s), 1, 18);
      }
        // ---------------------------------------------------------------- FAR HORIZON
      // Without a horizon the road rises and falls through a pancake-flat plane
      // that meets the sky at a hard edge: the road moves and nothing behind it
      // does, so the elevation reads as exaggerated.
      // These are the Oak Ridges moraine — low WOODED RIDGES, not peaks. Mosport sits in
      // rolling Durham-County drumlin country: nothing sharp, nothing alpine,
      // just a soft horizon a few hundred feet up.
      // Placed off the lap by anchor() so they follow the circuit's own frame,
      // and seated on terrainYAt so they rise out of the ground rather than
      // float on it.
      // snowline ABOVE the summit (the kit keeps 2): the default is 0.62, which put snow and
      // rock on the top 38% of hills this size — Oak Ridges moraine, mixed Ontario bush
      // carries neither.
      const farHill = CircuitKit.farHill({
        anchor, K, mountain,
        rough: 0.20,
        forest: [0.16, 0.30, 0.18],
        // rock covers every zone above 34% of height on a 50-77 m hill: the default
        // grey-brown read as a flat tan slab, so tint it wooded.
        rock: [0.19, 0.31, 0.19],
        // Raw on purpose / a probe, not a foot (#7874): far hills sit off the ribbon on the anchor height.
        ground: (a) => {
          const y = terrainYAt(a[0], a[2]);
          return y === null ? a[1] : y;
        },
      });
      farHill(0.1, 1, 1178, 1967, 68, -32);
      farHill(0.3, -1, 1302, 1640, 58, -30);
      farHill(0.55, 1, 1426, 2132, 77, -35);
      farHill(0.78, -1, 1116, 1558, 52, -27);
      farHill(0.92, 1, 1240, 1804, 62, -31);
  };
