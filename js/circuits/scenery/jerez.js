/* Apex 26 — JEREZ scenery (data only), split out of js/circuits/jerez.js.
   LAZY_SCENERY (tools/manifest.cjs): no <script> tag.

   Brief: docs/tracks/jerez.md. Dry Andalusian country outside Jerez de la
   Frontera — bleached ochre earth, olive-grey scrub, hard high-contrast light,
   pale concrete terracing as the one built landmark. The outfield stays open:
   the horizon is visible almost everywhere, and there is NEVER a continuous
   tree line. Every spectatorHill here overrides the emitter's default GREEN
   `grass` with ochre earth, and every terrace overrides `conc`/`concAlt` with
   sun-bleached pale concrete — the defaults are northern-European and read
   flatly wrong under this sun.

   FRAME NOTE (2026-11-10, #5078): the line now sits on the real Lorenzo ->
   Expo '92 straight (def startFrac 0.2169), so racing = authored + 0.7827
   (def._sceneryShift) and built T1, the first right after the line (racing
   ~0.087), is the real Curva Expo '92. The authored fracs below sit on built
   turns exactly; the block NAMES were labels from an older corner order and
   were RELABELLED 2026-11-11 (#5316) to the built corner each block dresses
   (authored s = racing + 0.2173; def.turns names and sources in jerez.js).
   No geometry moved with a name except block 5's tyre wall (to the outside).
   Old label -> built corner: "T4, start of the climb" -> T1 Expo '92;
   "Sito Pons" -> T2 Michelin (infield); "Dry Sack" -> T2 exit / T3 left;
   "descent from Dry Sack" -> T4 left; "Turn 7" -> T5 Sito Pons entry;
   "Angel Nieto" -> T6 Pedrosa (ex-Dry Sack); "Peluqui" -> T7-T8 (Ezpeleta,
   Aspar); "Ferrari" -> T9 Angel Nieto; "final right" -> T10 Peluqui;
   "Expo '92 braking zone" / "T1 infield" -> T12; "T1 -> Michelin open
   country" -> the straight into Lorenzo; "Michelin -> Sito Pons stands" ->
   the Lorenzo (T13) inside and the start/finish straight (racing 0.909-0.055).
   Side: -1 is LEFT of travel, +1 RIGHT; a right-hander's outside is -1.

   Block -> brief §4 row map (authored s, side, dist; built corner):
     1  palette + helpers                      (§2 palette, §6 modelling notes)
     2  sl(0.005) -1  the line's own extras on block 7's terracing (masts, concourse)
     3  sl(0.010) +1  pit + paddock block (the only dense built mass)
     4  0.045  -1 32  T12 braking zone, outside: terrace steps + spectator hill
     5  0.0663 +1 14  T12 infield apex (nothing tall); tyre wall outside
     6  0.110  -1 45  open country on the straight into Lorenzo
     7  0.1447 -1 24  T13 Lorenzo stand complex (inside) down the main straight
     8  0.3043 -1 38  T1 Expo '92, outside: natural banking, no seating
     9  0.3563 +1 18  T2 Michelin infield broadcast compound
    10  0.3842 -1 22  T2 Michelin exit, outside, into the T3 left
    11  0.460  +1 50  T4 left, outside: descent ridges (§3 elevation)
    12  0.5228 -1 28  T5 Sito Pons entry, outside, standing room only
    13  0.6300 -1 65  far outfield on the back straight: olive rows + one farm
    14  0.7123 -1 26  T6 Pedrosa (ex-Dry Sack) hairpin, outside
    15  0.8417 -1 22  T7-T8 Ezpeleta / Aspar lefts, the stadium bowl (inside)
    16  0.9177 -1 20  T9 Angel Nieto, outside, terracing unbroken from the bowl
    17  0.9517 +1 12  T10 Peluqui, inside, beside the paddock
    18  circuit-wide: guardrail, marshal posts, sparse scrub, start gantry

   Every stand block also carries its BACK-OF-HOUSE (§4 gives the trackside
   face only): concourse apron, kiosk line, flag masts, a service block and the
   dusty spectator park behind it. That depth is what stops 150 m of terracing
   reading as a cardboard flat on empty ground, and a parked car is 24 verts.
   Everything placed past the barriers is clearance-checked here (clear(),
   scrub(), carPark(), kiosks()) rather than left to the scenery guard to cull:
   this infield folds back across itself, so a flat distance walks onto tarmac
   several times a lap. Keep it that way — verify-track must read
   `suppressed 0, invalid 0` with NO guard-drop line. */
"use strict";
(window.TrackScenery = window.TrackScenery || {})["jerez"] =
  function (api) {
      const { n, hash, every, anchor, onTrack, terrainYAt,
        tree, palm, bush, building, tower, grandstandEx,
        spectatorHill, terrace, guardrail, fence, tyreWall, marshalPost,
        cameraTower, broadcastCompound, billboard, sponsorHoarding, gantry,
        motorhome, groundPatch, runoffApron, place, ridge,
        modelGroup, vadd, addBox, addCyl, addFrustum, MAT } = api;

      // 1. PALETTE + HELPERS  (§2 bleached, §6 sparse olive / pale concrete)
      const { K } = api;            // the contract's frac -> node index (normalised for negatives)
      // Wall and board colours (#15315): Andalusian green and white with sherry red, in blocks of 24 m or more with bare steel between.
      const BOARDS = [[0.06, 0.42, 0.24], [0.93, 0.92, 0.88], [0.72, 0.16, 0.16], [0.62, 0.63, 0.65]].flatMap((c) => [c, c, c]);
      const RAIL_ADS = { h: 1.0, step: 12, style: "barrierTop", palette: BOARDS };   // boards bolted on the armco

      const OCHRE      = [0.74, 0.64, 0.45];   // bare pale earth
      const OCHRE_PALE = [0.82, 0.73, 0.55];   // sun-struck dust
      const DUST       = [0.67, 0.57, 0.40];
      const TARMAC     = [0.34, 0.33, 0.32];   // paddock apron
      const CONC       = [0.82, 0.80, 0.74];   // bleached terracing
      const CONC_ALT   = [0.73, 0.71, 0.65];
      const WHITEWASH  = [0.92, 0.90, 0.84];   // Andalusian farm white
      const OLIVE      = [0.34, 0.37, 0.26];   // olive canopy
      const OLIVE_D    = [0.28, 0.31, 0.22];
      const SCRUB      = [0.45, 0.45, 0.32];   // low grey-green scrub
      const ARMCO      = [0.80, 0.80, 0.82];
      const TYRE_CAP   = [0.86, 0.34, 0.18];

      // Bleached-earth terracing / banking option blocks, reused everywhere.
      const TERR  = { conc: CONC, concAlt: CONC_ALT, rows: 10, rise: 1.45, depth: 2.5 };
      const TERR_LO = { conc: CONC, concAlt: CONC_ALT, rows: 6, rise: 1.4, depth: 2.5 };
      // step 8 (#2204): default step 5 packed treads into each other on the
      // block-4 / block-10 bends; a wider stride lets the curve-scaled span close.
      const HILL  = { grass: OCHRE, riser: DUST, rows: 5, rise: 1.2, density: 0.45, step: 8 };
      const HILL_BARE = { grass: OCHRE, riser: DUST, rows: 4, rise: 1.1, density: 0.06, step: 8 };
      // Block 8's (T1 outside) four 2 m-deep treads occupy gap 36..44. Allow for
      // the clump's full 2.74 m crown, hill phase and curved end segments.
      const scrubCrown = 2.74, bankPhase = 0.3, bankDepth = 2;
      const drySackInner = 36 - scrubCrown - bankPhase;
      const drySackOuter = 36 + HILL_BARE.rows * bankDepth + scrubCrown + bankPhase;
      const drySackEnd = (8 + scrubCrown + bankPhase) / 4430;
      // groundPatch wants a vec3; these are flat slabs of bare earth, not grass.
      const slab = (w, d) => [w, 0.16, d];

      // Camera corridor: scenery survey orbit is dist 45 / az 45 (eye ~15–28 m
      // past the road edge on +1). Chase sits closer. Hot fracs clear further
      // so olives/palms never fill the car→orbit wedge (survey f17 / f83).
      const CAM_NEAR = 52;
      const ORBIT_HOT = 70;
      const camHot = (k) => {
        const f = ((k / n) % 1 + 1) % 1;
        // f17 Michelin + T1 approach, f83 Peluqui / Angel Nieto, S/F orbit
        return (f >= 0.05 && f <= 0.26) || (f >= 0.68 && f <= 0.92) ||
               f <= 0.04 || f >= 0.96;
      };
      // Clear the full car→orbit wedge on hot fracs (both sides — olives on
      // -1 still fill the f17 frame). Quiet fracs only need the +1 chase band.
      const blocksOrbitView = (side, dist, k) => {
        if (camHot(k)) return dist < (side === 1 ? ORBIT_HOT : 62);
        return side === 1 && dist < 40;
      };
      // Tall palms need more lateral room than a short olive crown.
      const blocksPalmView = (side, dist, k) =>
        dist < (camHot(k) ? (side === 1 ? 78 : 64) : (side === 1 ? 56 : CAM_NEAR));

      // A single olive: short, wide, never in a rank — and never in the orbit wedge.
      const olive = (k, side, dist, h) => {
        if (blocksOrbitView(side, dist, k) || !clear(k, side, dist, 14)) return;
        tree(k, side, dist, h, hash(k * 7 + dist) < 0.5 ? OLIVE : OLIVE_D);
      };

      // Scrub that never argues with the guard. Jerez's infield folds back on
      // itself, so a scatter written as a flat distance walks onto tarmac in
      // three or four places a lap and the guard silently drops it. Try the
      // wanted distance, then step outward; give up rather than be dropped.
      const scrub = (k, side, dist, col) => {
        for (let j = 0; j < 4; j++) {
          const d = dist + j * 12;
          if (blocksOrbitView(side, d, k)) continue;
          const s = ((k / n) % 1 + 1) % 1;
          if (side === -1 && s >= 0.286 - drySackEnd && s <= 0.326 + drySackEnd &&
              d >= drySackInner && d <= drySackOuter) continue;
          const a = anchor(k, side, d);
          if (onTrack(a.c[0], a.c[2], 10)) continue;
          bush(k, side, d, col || SCRUB);
          return;
        }
      };

      // One metre in lap fracs (~4.43 km lap) — the concourse rows below are
      // written in metres because that is how a car park is spaced. Node
      // spacing is coarser than a car, so ranks step 6.5 m along the track.
      const M = 1 / 4430;

      const clear = (k, side, dist, m) => {
        const a = anchor(k, side, dist);
        return !onTrack(a.c[0], a.c[2], m === undefined ? 10 : m);
      };

      // Dusty spectator car park — the thing that is ACTUALLY behind terracing
      // in Andalusia, and 24 verts a car. Hash-gapped so it never reads as a
      // grid, and every car is clearance-checked rather than left to the guard.
      const CAR = [[0.85, 0.85, 0.86], [0.70, 0.69, 0.68], [0.52, 0.14, 0.12],
                   [0.22, 0.25, 0.31], [0.86, 0.82, 0.58], [0.33, 0.34, 0.36]];
      // Columns are spaced along the TRACK, so on the inside of a bend they
      // converge out at the park and two cars can land in one bay: skip a car
      // whose centre is within a car length of one already parked (in any park).
      const parked = [];
      const carPark = (f0, side, d0, cols, ranks, seed) => {
        for (let i = 0; i < cols; i++) {
          const k = K(f0 + i * 6.5 * M);
          for (let r = 0; r < ranks; r++) {
            const d = d0 + r * 6;
            const h = hash(i * 17 + r * 83 + seed);
            if (h < 0.22) continue;                 // a car park is never full
            if (!clear(k, side, d, 11)) continue;
            const c = anchor(k, side, d).c;
            if (parked.some((q) => Math.hypot(q[0] - c[0], q[2] - c[2]) < (q[3] || 5))) continue;
            parked.push(c);
            place(k, side, d, [4.6, 2.25, 2.2], CAR[(i + r * 2 + seed) % 6]);   // 1.45 m showing (place sinks 0.8)
          }
        }
      };

      // Concourse kiosks / catering cabins behind a stand: white and pale sand,
      // jittered off the concourse line.
      const kiosks = (f0, side, dist, count, seed) => {
        for (let i = 0; i < count; i++) {
          const k = K(f0 + i * 17 * M);
          const h = hash(i * 29 + seed);
          if (h < 0.18) continue;
          const d = dist + h * 4;
          if (!clear(k, side, d, 11)) continue;
          place(k, side, d, [3.6, 2.9, 3.2],
            h < 0.55 ? WHITEWASH : [0.87, 0.83, 0.71]);
        }
      };

      // RE-KEYED THROUGH sl(). The start line sits on the real start/finish
      // straight (def startFrac: the Lorenzo -> Expo '92 run, 230 m along it),
      // and sceneryStartFrac holds the rest of this file on its real corners —
      // Dry Sack and the stadium section must not travel with the line. The
      // pit complex and the line's own furniture belong AT the line, so these
      // two blocks alone are shifted; sl(f) is the authored frac that lands at
      // the line (sl(0) = authored 0.2173, 1 m from block 7's 0.2160 stand).
      // 1 - def._sceneryShift, baked by buildCenterline before scenery() runs, at
      // the 4 dp the props were placed against (the unrounded value flips a few
      // K() nodes, so rounding keeps the geometry while a retuned startFrac still
      // moves the props).
      const sl = (f) => (f + CircuitKit.startFrac(api.def)) % 1;

      // 2. MAIN START/FINISH TERRACING — THE LINE'S OWN EXTRAS  (sl(0.005), -1)
      //    The terracing itself is block 7: its three stands, three terrace
      //    runs, hoarding, armco and tyre wall were authored on this straight
      //    (racing 0.909-0.055) and now face the pit lane. Until #5078 this
      //    block stood 250-400 m back and carried a second full set; moved onto
      //    the real straight that set landed INSIDE block 7's (terrace on
      //    terrace at gap 19 vs 22, a 2-tier stand in the 0.2160 stand, hoarding
      //    at 13 and 14, a billboard in the seating, its DUST apron rejected
      //    outright), so the duplicates are gone and the covered centre bay over
      //    the line is block 7's 0.2160 stand. What stays is what block 7 lacks
      //    at the line: a camera mast at each end
      //    and the concourse behind it.
      cameraTower(K(sl(0.9430)), -1, 17);
      cameraTower(K(sl(0.0560)), -1, 17);
      // No pale apron under the centre bay any more: block 6's OCHRE slab (the
      // returning leg's) folds under this stand, and the two lay 26.8 m2 on
      // one plane in two places (ground-audit flatCoplanar).
      //   ... and what is BEHIND it. A stand on bleached nothing reads like a
      //   model on a table, so the outfield gets the concourse it feeds from:
      //   kiosk line, two flag masts, a services block, then the spectator
      //   park out on the flat (block 7's DUST apron lies under all of it).
      kiosks(sl(0.9560), -1, 52, 12, 5);
      tower(K(sl(0.9700)), -1, 50, 1.1, 15);
      tower(K(sl(0.0400)), -1, 50, 1.1, 15);
      building(K(sl(0.9880)), -1, 57, 14, 5.5, 26,   // services block; the
        { wall: WHITEWASH }); // road returns at ~60
      carPark(sl(0.9620), -1, 96, 16, 2, 3);   // 96, not 82: clear of the spectator hill's back rows

      // 3. PIT + PADDOCK BLOCK  (0.010, +1, 8)
      //    The only dense built mass on the circuit: a low flat-roofed garage
      //    row, the taller control tower above the grid, motorhome rows
      //    behind, armco on the pit-wall line.
      guardrail(sl(0.9300), sl(0.0720), 1, 8, ARMCO);
      // Apron 10..42 m, not 10..54: the returning leg runs 60 m off this
      // straight and 4.5 m above it, and a draped tile that reaches its
      // ribbon (gap > ~47) spans the 6.5 m step down to the ground under that
      // road — two such tiles from this slab and the DUST one that lay over
      // it (28..74) were the 3.99 m / 1094 m3 clip at (-40,191). The DUST slab
      // is gone: past the fence at 44 there is only that embankment.
      // It starts at 15 m because the lane's keep-out reaches 14.3 m and a
      // slab that touches it is superseded whole.
      groundPatch(K(sl(0.0050)), 1, 15, slab(27, 200), TARMAC);
      // NO GARAGE ROW (#5078). The ten building()s that stood here at gap 11
      // were inside the lane's 14.3 m keep-out and emitted nothing on this
      // straight (one of ten survived at the old site). A row re-seated
      // behind it — seven abutting 20 m blocks at gap 16, 4 m deep, ahead of
      // El Ovni's foot (22-30 m) and the tower (20-28 m) — does emit, but
      // measured 3 new severe clips and 3 coplanar spots between neighbours,
      // so it is left out until it is built as ONE mass.
      // Control tower: the required jerez-control-tower modelGroup near the
      // finish line below.
      // Motorhomes belong to the paddock, so they key through sl() like the
      // rest of this block (raw fracs park them a fifth of a lap away, by T11, in its
      // infield). Both rows sit INSIDE the perimeter fence: past ~46 m the
      // guard eats them. Skip any pad where terrain disagrees with the
      // unembedded anchor baseline; anchor() deliberately sinks props 0.3 m.
      const seatOk = (k, side, gap) => {
        const a = anchor(k, side, gap);
        if (!a || onTrack(a.c[0], a.c[2], 10)) return false;
        // Raw on purpose (#7874): a probe, not a foot; an off-ribbon pad passes (3 misses).
        const gy = terrainYAt(a.c[0], a.c[2]);
        return !(gy != null && Math.abs(gy - (a.c[1] + 0.3)) > 0.1);
      };
      // The row starts at sl(0.9866), 60 m before the line, and every pad is at
      // gap 31 (#5078; was sl(0.9730) at gap 27, 33 for the last). A motorhome
      // is seated at its pad CENTRE and carries its livery stripe 0.3 m up the
      // road-facing wall: on the first two old pads the ground FALLS 0.5 m
      // from that wall to the centre, which put the stripe under the earth
      // (ground-audit buried 2, 0.37 m). From 60 m before the line the ground
      // rises toward the returning leg on all eight. Gap 31 clears El Ovni's
      // foot (to 29.75 m) and the tower (to 28 m), which stood on pads at 27.
      for (let i = 0; i < 8; i++) {                         // paddock motorhomes
        const kk = K(sl(0.9866 + i * 0.0068));
        const gap = 31;
        if (!seatOk(kk, 1, gap)) continue;
        motorhome(kk, 1, gap, 11, 4.4, 17,
          { wall: [0.86 + hash(i * 13) * 0.08, 0.86, 0.88] });
      }
      // Second paddock row removed: gap 34–40 floated / went unsupported on
      // the grade fold where the circuit doubles back (~45 m infield depth).
      // Paddock perimeter. Jerez's infield is only ~45 m deep here before the
      // circuit folds back across it, so the fence hugs the motorhome rows
      // instead of standing off at paddock-boundary distance; anything past
      // ~46 m is culled as on-track for two thirds of the pit straight.
      fence(sl(0.9600), sl(0.0440), 1, 44, 3, CONC_ALT);
      for (let i = 0; i < 9; i++) {                        // freight containers
        const k = K(sl(0.9660 + i * 0.0060));
        if (!clear(k, 1, 20, 10)) continue;
        // Block 7's car park (carPark 0.156 -1 110) folds back into this paddock:
        // register each container so no car lands in one (was a 1.04 m clip).
        parked.push(anchor(k, 1, 20).c.concat(6.5));
        place(k, 1, 20, [2.6, 2.6, 6.0],
          hash(i * 7) < 0.5 ? [0.72, 0.70, 0.66] : [0.64, 0.62, 0.58]);
      }
      // Paddock palms past the chase/orbit wedge (was gap 22 — filled f00–f08).
      if (!blocksPalmView(1, 54, K(sl(0.0060))))
        palm(K(sl(0.0060)), 1, 54, 12, OLIVE_D);
      if (!blocksPalmView(1, 56, K(sl(0.0180))))
        palm(K(sl(0.0180)), 1, 56, 11, OLIVE);

      // 4. T12 BRAKING ZONE, OUTSIDE  (0.045, -1, 32)
      //    Built on the right-hander before Lorenzo (racing 0.806-0.851, the
      //    apex 0.8488); was labelled "Expo '92", which is built T1.
      //    Open terrace steps cut into the natural rise with the hill
      //    continuing behind them, one camera mast. Bare pale ochre ground —
      //    groundPatch, not grass.
      terrace(0.0280, 0.0620, -1, 30, TERR_LO);
      spectatorHill(0.0240, 0.0680, -1, 52, HILL);
      cameraTower(K(0.0475), -1, 26);
      groundPatch(K(0.0400), -1, 12, slab(22, 120), OCHRE);
      groundPatch(K(0.0520), -1, 36, slab(40, 110), DUST);
      runoffApron(K(0.0520), -1, 11, 34, OCHRE_PALE);
      // Past the block-4 spectatorHill treads (was 86–106 — bush×tread at f07).
      for (let i = 0; i < 5; i++)
        scrub(K(0.0230 + i * 0.0060), -1, 110 + hash(i * 19) * 24, SCRUB);
      kiosks(0.0300, -1, 60, 7, 11);                        // behind the steps
      carPark(0.0300, -1, 82, 10, 2, 7);
      groundPatch(K(0.0420), -1, 84, slab(52, 150), DUST);

      // 5. T12 — INFIELD APEX OF THE RIGHT BEFORE LORENZO  (0.0663, +1, 14)
      //    Was labelled "T1 Curva Expo '92"; it builds on T12 (racing 0.8488).
      //    Marshal post and one billboard angled at the braking zone on the
      //    infield; the tyre wall stands on the OUTSIDE (-1) of this right,
      //    where the cars run wide (it stood on the +1 inside until #5316).
      //    NOTHING TALL: the horizon must stay visible over the infield.
      tyreWall(0.0580, 0.0790, -1, 12, TYRE_CAP);
      marshalPost(K(0.0663), 1, 16);
      billboard(K(0.0600), 1, 17, 12, 4.5, [0.88, 0.82, 0.32]);
      groundPatch(K(0.0663), 1, 20, slab(40, 90), OCHRE);
      // Infield: no scrub/olive — brief §4 "nothing tall"; near scrub was
      // filling the orbit eye at f17 and clipping the block-4 terrace treads.

      // 6. OPEN COUNTRY ON THE APPROACH TO LORENZO (T13)  (0.110, -1, 45)
      //    Racing 0.866-0.906, the short straight from T12 to the hairpin; was
      //    labelled "T1 -> Michelin". Scattered bush and a LOOSE scatter of
      //    olive-grey tree, never a continuous rank, on flat ochre. Empty to the horizon behind it.
      //    Thinned + set back off the f17 camera corridor (was 40–74 m).
      //    Stop short of the block-7 terrace (s≥0.125 canopy was clipping it).
      for (let i = 0; i < 10; i++) {
        const s = 0.0840 + i * 0.0038;
        if (s > 0.118) continue;
        const h = hash(i * 17 + 3);
        if (h < 0.55) continue;
        const d = 72 + h * 40;
        const a = anchor(K(s), -1, d);
        if (onTrack(a.c[0], a.c[2], 12)) continue;
        olive(K(s), -1, d, 5.4 + h * 2.4);
        if (h > 0.82) scrub(K(s), -1, d + 8, SCRUB);
      }
      groundPatch(K(0.1040), -1, 40, slab(70, 200), OCHRE);
      groundPatch(K(0.1240), -1, 112, slab(60, 160), OCHRE_PALE);
      for (let i = 0; i < 6; i++)
        scrub(K(0.0880 + i * 0.0055), -1, 68 + hash(i * 41) * 20, SCRUB);

      // 7. T13 — CURVA JORGE LORENZO STAND COMPLEX, INSIDE, DOWN THE MAIN STRAIGHT  (0.1447, -1, 24)
      //    Was labelled "Michelin -> Sito Pons"; it builds from the Lorenzo
      //    hairpin (racing 0.9262, a LEFT, so -1 is its inside) down the
      //    start/finish straight (racing 0.909-0.055). The larger permanent
      //    stand complex, terrace filling between the bays, hoarding at the
      //    base, armco and tyre wall at the edge (on the hairpin's inside).
      // Lead bay. Was 0.1447/23/150: crowdBank hit the neighbouring
      // leg fold → hollow suppress. s=0.130 gap=28 len=90 clears with positive
      // rake (probe HIT 600 prims, slope ~1.73).
      grandstandEx(0.1500, -1, 28, 40, null, null,
        { roof: "cantilever", roofCol: CONC, fasciaCol: CONC_ALT, h: 12 });
      // Keep the roofless bay between the neighbouring terraces. At 130 m its
      // shell shared a horizontal face with a crowd row on the surveyed grade.
      grandstandEx(0.1800, -1, 23, 76, null, null,
        { roof: "none", fasciaCol: CONC_ALT, h: 12 });
      // 0.2160 is the start/finish line (racing 0.9987): the one covered bay.
      grandstandEx(0.2160, -1, 24, 120, null, null,
        { roof: "flat", roofCol: CONC, fasciaCol: CONC_ALT, h: 12 });
      terrace(0.1580, 0.1700, -1, 22, TERR);
      terrace(0.1940, 0.2100, -1, 23, TERR);
      terrace(0.2280, 0.2720, -1, 24, TERR_LO);
      for (const [s0, s1] of [[0.1320, 0.1405], [0.1450, 0.2600]]) sponsorHoarding(s0, s1, -1, 14, { step: 12, palette: BOARDS });
      guardrail(0.1260, 0.2680, -1, 10, ARMCO);
      tyreWall(0.1340, 0.1600, -1, 11, TYRE_CAP);
      cameraTower(K(0.1690), -1, 21);
      marshalPost(K(0.2280), -1, 16);
      groundPatch(K(0.1900), -1, 50, slab(44, 220), DUST);
      //   DEPTH. 150 m of terracing with open country immediately behind it
      //   reads as a flat; the complex gets its back-of-house — concourse
      //   apron, kiosk line, the support paddock's truck row, two whitewashed
      //   service blocks, flag masts, and the park that fills the rest.
      kiosks(0.1400, -1, 54, 10, 13);
      for (let i = 0; i < 7; i++) {                         // support paddock
        const k = K(0.1480 + i * 0.0090 - (i === 0 ? 0.0055 : 0));
        // The first truck backs onto the folded terrace at gap 72;
        // move it along and back onto the level apron so its base stays visible.
        const gap = i === 0 ? 100 : 72;
        if (!clear(k, -1, gap, 14)) continue;
        if (!seatOk(k, -1, gap)) continue;
        motorhome(k, -1, gap, 10, 4.2, 15,
          { wall: [0.84 + hash(i * 19) * 0.08, 0.84, 0.86] });
      }
      building(K(0.1620), -1, 84, 16, 6, 28,
        { wall: WHITEWASH });
      building(K(0.2180), -1, 82, 14, 5, 20,
        { wall: WHITEWASH });
      tower(K(0.1500), -1, 52, 1.1, 15);
      tower(K(0.2500), -1, 52, 1.1, 15);
      carPark(0.1560, -1, 110, 18, 2, 17);
      groundPatch(K(0.2000), -1, 114, slab(70, 260), OCHRE_PALE);

      // 8. T1 — CURVA EXPO '92, OUTSIDE  (0.3043, -1, 38)
      //    Was labelled "T4, start of the climb"; it builds on T1 (racing
      //    0.0872, a RIGHT, so -1 is its outside). Natural banking with NO built seating — earth and scrub, a thin
      //    guardrail line, one marshal post.
      spectatorHill(0.2860, 0.3260, -1, 36, HILL_BARE);
      guardrail(0.2740, 0.3400, -1, 11, ARMCO);
      sponsorHoarding(0.2760, 0.3380, -1, 11, RAIL_ADS);
      marshalPost(K(0.3043), -1, 15);
      groundPatch(K(0.3043), -1, 46, slab(54, 160), OCHRE);
      for (let i = 0; i < 14; i++)
        scrub(K(0.2820 + i * 0.0036), -1, 48 + hash(i * 23) * 26, SCRUB);
      for (let i = 0; i < 6; i++) {
        const s = 0.2880 + i * 0.0075;
        const d = 66 + hash(i * 41) * 30;
        const a = anchor(K(s), -1, d);
        if (!onTrack(a.c[0], a.c[2], 10)) olive(K(s), -1, d, 5.0 + hash(i * 5) * 2);
      }

      // 9. T2 — CURVA MICHELIN, INSIDE (INFIELD)  (0.3563, +1, 18)
      //    Was labelled "Sito Pons"; it builds on the T2 right hairpin
      //    (racing 0.1385; +1 is its inside). The tyre wall below stays on
      //    the inside apex as authored (moving it outside is a parent call).
      //    Broadcast compound with a camera tower beside it, serving the
      //    whole upper loop; tyre wall on the apex side.
      broadcastCompound(K(0.3563), 1, 20);
      cameraTower(K(0.3470), 1, 18);
      tyreWall(0.3460, 0.3700, 1, 12, TYRE_CAP);
      marshalPost(K(0.3620), 1, 17);
      groundPatch(K(0.3520), 1, 30, slab(26, 70), DUST);
      for (let i = 0; i < 4; i++)
        scrub(K(0.3480 + i * 0.0060), 1, 58 + hash(i * 31) * 18, SCRUB);

      // 10. T2 — CURVA MICHELIN EXIT, OUTSIDE  (0.3842, -1, 22)
      //     Was labelled "Dry Sack" (that is T6, block 14). It builds from
      //     the Michelin exit (racing 0.1407) over the T3 left (0.1667), so
      //     its tyre wall (racing 0.153-0.183) is on T3's inside. The
      //     best-attended corner outside the stadium. Stepped terrace plus a grandstand block,
      //     deep tyre wall, marshal post, billboard at the braking zone.
      terrace(0.3640, 0.3800, -1, 21, TERR);
      terrace(0.3880, 0.4020, -1, 21, TERR);
      grandstandEx(0.3842, -1, 30, 125, null, null,
        { roof: "cantilever", roofCol: CONC, fasciaCol: CONC_ALT, tiers: 2, h: 14 });
      spectatorHill(0.3620, 0.4060, -1, 54, HILL);
      tyreWall(0.3700, 0.4000, -1, 11, TYRE_CAP);
      guardrail(0.3580, 0.4140, -1, 9, ARMCO);
      marshalPost(K(0.3900), -1, 15);
      billboard(K(0.3720), -1, 18, 16, 5.5, [0.88, 0.86, 0.80]);
      cameraTower(K(0.3960), -1, 20);
      sponsorHoarding(0.3660, 0.4020, -1, 13, { step: 12, palette: BOARDS });
      groundPatch(K(0.3842), -1, 76, slab(40, 170), OCHRE_PALE);
      // Block-10 palms past chase (was gap 26 — canopy filled the orbit eye).
      if (!blocksPalmView(-1, 58, K(0.4000)))
        palm(K(0.4000), -1, 58, 11, OLIVE);
      if (!blocksPalmView(-1, 56, K(0.3660)))
        palm(K(0.3660), -1, 56, 10, OLIVE_D);
      //   Best-attended corner outside the stadium: catering behind the steps,
      //   the overflow park on the flat above, masts on the skyline.
      kiosks(0.3680, -1, 68, 6, 23);
      carPark(0.3660, -1, 108, 14, 2, 29);
      groundPatch(K(0.3860), -1, 114, slab(64, 210), DUST);
      tower(K(0.3700), -1, 64, 1.1, 16);
      tower(K(0.4020), -1, 64, 1.1, 16);
      // Ground under a ridge, the anchor's height off the ribbon: a bare null
      // `- 2.2` reads as 0 - 2.2 (#7292). Raw on purpose (#7874): 5 ridges sit
      // off the ribbon by design, over the groundAt fallback cap of 0.
      const ridgeGround = (a) => { const y = terrainYAt(a.c[0], a.c[2]); return y == null ? a.c[1] : y; };
      for (let i = 0; i < 5; i++) {
        const a = anchor(K(0.3600 + i * 0.0140), -1, 146);
        if (onTrack(a.c[0], a.c[2], 37)) continue;
        const ang = Math.atan2(a.t[2], a.t[0]);
        ridge(a.c[0], a.c[2], ridgeGround(a) - 2.2, ang,
          62, 26, 4 + hash(i * 17) * 2.5, DUST);
      }

      // 11. T4 LEFT, OUTSIDE: THE DESCENT RIDGES  (0.460, +1, 50)
      //     Was labelled "descent away from Dry Sack"; racing 0.201-0.285,
      //     round the T4 left (0.2295; +1 is its outside).
      //     Bare ridge running parallel to the track with sparse bush — the
      //     FALL OF THE LAND is the landmark, not any prop. ridge() takes
      //     world x/z and a scalar heading; the long axis is +ang, so take it
      //     from the node tangent and set the ridge well back (its footprint
      //     half-extent is tested against the tarmac).
      for (let i = 0; i < 7; i++) {
        const s = 0.4240 + i * 0.0165;
        const a = anchor(K(s), 1, 62);
        // ridge() tests its own footprint half-extent against the tarmac and
        // drops the whole landform; on this tight infield that is a silent
        // hole, so pre-check with the same margin and simply skip.
        if (onTrack(a.c[0], a.c[2], 37)) continue;
        const ang = Math.atan2(a.t[2], a.t[0]);
        ridge(a.c[0], a.c[2], ridgeGround(a) - 2.0, ang,
          58, 24, 4.5 + hash(i * 13) * 3, DUST);
      }
      // Descent scrub past orbit (was 38–68 m on +1).
      for (let i = 0; i < 10; i++)
        scrub(K(0.4180 + i * 0.0065), 1, 56 + hash(i * 29) * 28, SCRUB);
      groundPatch(K(0.4600), 1, 50, slab(46, 140), OCHRE);
      guardrail(0.4180, 0.5020, 1, 12, ARMCO);

      // 12. T5 — CURVA SITO PONS ENTRY, OUTSIDE  (0.5228, -1, 28)
      //     Was labelled "Turn 7 left"; it builds on the approach to and
      //     first half of the long T5 right (racing 0.289-0.339, apex 0.3398;
      //     -1 is its outside).
      //     Guardrail and tyre wall, a LOW spectator hill with standing room
      //     only, one marshal post.
      guardrail(0.5040, 0.5460, -1, 10, ARMCO);
      sponsorHoarding(0.5060, 0.5440, -1, 10, RAIL_ADS);
      tyreWall(0.5100, 0.5360, -1, 11, TYRE_CAP);
      spectatorHill(0.5060, 0.5420, -1, 26,
        { grass: OCHRE, riser: DUST, rows: 3, rise: 1.05, density: 0.55 });
      marshalPost(K(0.5228), -1, 16);
      if (clear(K(0.5560), -1, 142, 20)) {                   // lone cortijo
        building(K(0.5560), -1, 142, 12, 5.5, 18,
          { wall: WHITEWASH });
        place(K(0.5600), -1, 138, [6, 3, 8], [0.80, 0.77, 0.70]);
        olive(K(0.5520), -1, 134, 5.6);
      }
      groundPatch(K(0.5228), -1, 40, slab(40, 130), DUST);
      for (let i = 0; i < 8; i++)
        scrub(K(0.5060 + i * 0.0048), -1, 44 + hash(i * 37) * 18, SCRUB);

      // 13. FAR OUTFIELD, THE QUIETEST STRETCH  (0.6300, -1, 65)
      //     The back straight (racing 0.38-0.44), before the Pedrosa hairpin.
      //     Widely spaced olive in FIELD ROWS and a single white farm set
      //     well back. Horizon unbroken above it: nothing here is tall.
      //     First row past the orbit eye; thinned so crowns do not stack.
      for (let row = 0; row < 3; row++) {
        const d = 78 + row * 22;
        for (let i = 0; i < 7; i++) {
          const s = 0.5980 + i * 0.0090;
          const h = hash(i * 11 + row * 97);
          if (h < 0.36) continue;
          const a = anchor(K(s), -1, d);
          if (onTrack(a.c[0], a.c[2], 12)) continue;
          // Skip olives whose road-follow embed sinks into a real hill —
          // was burying up to 1.64 m on the far-outfield grade.
          // Raw on purpose (#7874): a probe, not a foot; an off-ribbon olive is kept (7 misses).
          const gy = terrainYAt(a.c[0], a.c[2]);
          if (gy != null && Math.abs(gy - a.c[1]) > 0.7) continue;
          olive(K(s), -1, d, 4.6 + h * 1.9);
        }
      }
      // White farm: was gap 104 burying 1.64 m into the rise — seat further
      // out on flatter apron, or skip when terrain disagrees.
      if (seatOk(K(0.6300), -1, 118)) {
        building(K(0.6300), -1, 118, 18, 6.5, 12,
          { wall: WHITEWASH });
      }
      if (seatOk(K(0.6365), -1, 122))
        place(K(0.6365), -1, 122, [9, 4.5, 7], WHITEWASH);
      if (seatOk(K(0.6250), -1, 112))
        place(K(0.6250), -1, 112, [5, 3.2, 11], [0.78, 0.74, 0.66]);
      if (seatOk(K(0.6270), -1, 100))
        palm(K(0.6270), -1, 100, 12, OLIVE_D);
      //   A sherry bodega beyond the farm — long whitewashed shed under a
      //   terracotta roof, walled yard, water tower. Low and set well back so
      //   the horizon stays unbroken above it (§6).
      building(K(0.6540), -1, 132, 16, 6.5, 52,
        { wall: WHITEWASH });
      building(K(0.6660), -1, 128, 12, 5, 24,
        { wall: WHITEWASH });
      tower(K(0.6600), -1, 150, 2.4, 13);                   // water tower
      for (let i = 0; i < 5; i++) {                         // yard wall
        const k = K(0.6460 + i * 16 * M);
        if (clear(k, -1, 112, 12)) place(k, -1, 112, [1.0, 2.2, 7.0], WHITEWASH);
      }
      // Yard olives past the water tower (was gap 152 — crown×tower at f60).
      for (let i = 0; i < 6; i++) {
        const s = 0.6380 + i * 22 * M;
        if (s > 0.652 && s < 0.668) continue; // keep clear of the water tower
        const k = K(s);
        if (hash(i * 23) < 0.28) continue;
        if (!clear(k, -1, 168, 12)) continue;
        const a = anchor(k, -1, 168);
        // Raw on purpose (#7874): a probe, not a foot; an off-ribbon olive is kept (2 misses).
        const gy = terrainYAt(a.c[0], a.c[2]);
        if (gy != null && Math.abs(gy - a.c[1]) > 0.55) continue;
        olive(k, -1, 168, 4.4 + hash(i * 9) * 1.4);
      }
      for (let row = 0; row < 3; row++) {                   // vine rows (thinned for tris)
        const d = 96 + row * 7;
        for (let i = 0; i < 6; i++) {
          const k = K(0.6700 + i * 14 * M);
          if (!clear(k, -1, d, 12)) continue;
          place(k, -1, d, [1.1, 1.1, 8.5], [0.33, 0.36, 0.26]);
        }
      }
      groundPatch(K(0.6700), -1, 104, slab(46, 120), [0.88, 0.86, 0.80]);
      groundPatch(K(0.6560), -1, 124, slab(76, 190), OCHRE_PALE);
      groundPatch(K(0.6300), -1, 56, slab(80, 230), OCHRE_PALE);
      // Past the block-14 kiosk/tower band (was 32–52 — bush×mast at f71).
      // Skip the amphitheatre window where kiosks sit at gap 58.
      for (let i = 0; i < 8; i++) {
        const s = 0.6020 + i * 0.0055;
        if (s >= 0.690 && s <= 0.745) continue;
        scrub(K(s), -1, 72 + hash(i * 31) * 24, SCRUB);
      }

      // 14. T6 — CURVA DANI PEDROSA (EX-DRY SACK), OUTSIDE  (0.7123, -1, 26)
      //     Was labelled "Angel Nieto" (that is T9, block 16); it builds on
      //     the T6 right hairpin (racing 0.4955; -1 is its outside).
      //     Terrace returns as the stadium section opens up, with hoarding
      //     and a camera tower; guardrail and tyre wall at the edge.
      // Terrace slab still skips the unsupported dip (was gap 25 / 3.2 m
      // float) — the packed ochre spectatorHill is the MotoGP amphitheatre
      // bank (was HILL_BARE density 0.06 = empty earth). Satellite / OSM:
      // continuous tan hillside seating into the T7-T8 bowl.
      // https://www.openstreetmap.org/#map=16/36.7085/-6.0341
      // https://www.google.com/maps/@36.7085,-6.0341,16z/data=!3m1!1e3
      sponsorHoarding(0.6920, 0.7420, -1, 14, { step: 12, palette: BOARDS });
      cameraTower(K(0.7060), -1, 23);
      guardrail(0.6860, 0.7500, -1, 10, ARMCO);
      tyreWall(0.7000, 0.7280, -1, 11, TYRE_CAP);
      marshalPost(K(0.7180), -1, 16);
      // MotoGP amphitheatre bank — was HILL_BARE density 0.06 (empty earth).
      // density 0.18 packs the ochre hillside within the props-tris +0.5 %
      // ratchet (full HILL 0.45 overruns after Ovni+tower return).
      spectatorHill(0.6940, 0.7400, -1, 48,
        { grass: OCHRE, riser: DUST, rows: 5, rise: 1.2, density: 0.18 });
      groundPatch(K(0.7123), -1, 54, slab(36, 150), DUST);
      kiosks(0.6980, -1, 58, 6, 31);
      carPark(0.7000, -1, 84, 14, 2, 37);

      // 15. T7-T8 — EZPELETA AND ASPAR, THE STADIUM BOWL ON THE INSIDE  (0.8417, -1, 22)
      //     Was labelled "Peluqui" (that is T10, block 17); racing 0.535-0.669
      //     over the T7 (0.5592) and T8 (0.6249) lefts, so -1 is the inside.
      //     Continuous permanent terrace wrapping the outside, a grandstand
      //     on the highest bank, billboard above the run-off.
      terrace(0.7520, 0.8080, -1, 26, TERR_LO);   // bowl wrap from the hairpin exit
      // Leave a wide gap under the bowl grandstand (0.8417) so terrace
      // steps do not share faces with the stand's crowdBank (coplanar /
      // flatCoplanar).
      terrace(0.8120, 0.8280, -1, 26, TERR);
      terrace(0.8600, 0.8780, -1, 27, TERR);
      // Bowl high bank. Was gap=36 len=140: hollow suppress on the bowl
      // fold. gap=42 len=70 clears with positive rake.
      grandstandEx(0.8417, -1, 42, 70, null, null,
        { roof: "cantilever", roofCol: CONC, fasciaCol: CONC_ALT, h: 13 });
      sponsorHoarding(0.8140, 0.8730, -1, 13, { step: 12, palette: BOARDS });
      billboard(K(0.8290), -1, 17, 18, 6, [0.86, 0.84, 0.78]);
      guardrail(0.8100, 0.8860, -1, 10, ARMCO);
      // Two runs with a 22 m marshal gap: the wall is on the INSIDE of a 64 m
      // radius here, where conveyor caps laid at centreline pitch overlap, and
      // on this level ground two pairs shared a top plane (flatCoplanar at
      // nodes 676/677 and 688/689 once #5078 re-phased the nodes). The gap
      // takes out the second pair.
      tyreWall(0.8260, 0.8420, -1, 11, TYRE_CAP);
      tyreWall(0.8470, 0.8580, -1, 11, TYRE_CAP);
      runoffApron(K(0.8417), -1, 11, 30, OCHRE_PALE);
      marshalPost(K(0.8480), -1, 16);
      cameraTower(K(0.8680), -1, 24);
      //   The bowl's back-of-house: one continuous concourse from block 14
      //   to block 16 (T9), then the main spectator park on the outside of it.
      groundPatch(K(0.8000), -1, 56, slab(46, 300), DUST);
      kiosks(0.7700, -1, 54, 8, 41);
      tower(K(0.8000), -1, 54, 1.1, 15);
      building(K(0.7900), -1, 72, 14, 5, 22,
        { wall: WHITEWASH });
      carPark(0.7660, -1, 90, 16, 2, 43);

      // 16. T9 — CURVA ANGEL NIETO, OUTSIDE  (0.9177, -1, 20)
      //     Was labelled "Curva Ferrari"; it builds on the T9 right (racing
      //     0.7004; -1 is its outside). Terracing UNBROKEN from the bowl — terrace and grandstand,
      //     hoarding at the base, tyre wall and marshal post at the edge.
      terrace(0.8740, 0.9260, -1, 20, TERR);
      grandstandEx(0.9177, -1, 34, 135, null, null,
        { roof: "none", fasciaCol: CONC_ALT, tiers: 2, h: 13 });
      sponsorHoarding(0.8760, 0.9300, -1, 13, { step: 12, palette: BOARDS });
      tyreWall(0.9040, 0.9300, -1, 11, TYRE_CAP);
      marshalPost(K(0.9177), -1, 15);
      cameraTower(K(0.8880), -1, 24);
      groundPatch(K(0.9177), -1, 58, slab(34, 170), DUST);
      kiosks(0.8800, -1, 54, 9, 47);
      building(K(0.9000), -1, 70, 14, 5.5, 24,
        { wall: CONC });
      carPark(0.8820, -1, 86, 12, 2, 53);
      tower(K(0.9280), -1, 56, 1.1, 15);

      // 17. T10 — CURVA PELUQUI, INSIDE  (0.9517, +1, 12)
      //     Was labelled "final right onto the pit straight"; it builds on
      //     the T10 right (racing 0.7342; +1 is its inside), beside the
      //     paddock that the start straight's pit lane serves.
      //     Pit-exit guardrail merging in, paddock building mass and
      //     motorhome rows immediately behind it, marshal post on the apex.
      guardrail(0.9420, 0.9740, 1, 12, ARMCO);
      marshalPost(K(0.9517), 1, 14);
      building(K(0.9450), 1, 32, 22, 9, 15,
        { wall: CONC });
      // Final-sector motorhomes omitted: seatOk kept dropping them on the
      // grade, and survivors floated / buried against the block-16 (T9) terrace.
      groundPatch(K(0.9517), 1, 20, slab(20, 56), TARMAC);

      // 18. CIRCUIT-WIDE — continuous armco, marshal posts and a very sparse
      //     scrub scatter. Deliberately NO tree line anywhere (§6): the lone
      //     olives below are hash-gated hard so they never rank up, and the
      //     outfield stays open with the horizon visible. Scrub / olive set
      //     back past the chase+orbit corridor (was 21–49 / 46–78 — clipped
      //     the survey eye at f17 and tall palms at f83).
      for (const side of [-1, 1]) guardrail(0.0, 1.0, side, 13, ARMCO);

      for (let i = 0; i < 12; i++) marshalPost(Math.round((i / 12) * n) % n, 1, 17);

      every(32, (k) => {
        const h = hash(k * 37 + 11);
        if (h < 0.58) return;
        const side = h < 0.82 ? -1 : 1;
        // Always past kiosk/mast bands on hot fracs (block 14 gap 58).
        const dist = (camHot(k) ? ORBIT_HOT : CAM_NEAR) + h * 28;
        if (blocksOrbitView(side, dist, k)) return;
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 9)) return;
        scrub(k, side, dist, h < 0.60 ? SCRUB : OLIVE_D);
        if (h > 0.92) scrub(k, side, dist + 12 + h * 6, SCRUB);
      });

      // Very occasional lone olive / palm — hash-gated so the spacing can
      // never close up into a rank. Past the orbit wedge; palms rare.
      every(80, (k) => {
        const h = hash(k * 53 + 7);
        if (h < 0.74) return;
        const side = h < 0.90 ? -1 : 1;
        const dist = ORBIT_HOT + 8 + h * 36;
        if (blocksOrbitView(side, dist, k)) return;
        const a = anchor(k, side, dist);
        if (onTrack(a.c[0], a.c[2], 12)) return;
        if (h > 0.988) {
          if (!blocksPalmView(side, dist, k))
            palm(k, side, dist, 10 + h * 3, OLIVE_D);
        } else olive(k, side, dist, 5.2 + h * 2.2);
      });

      // The start gantry stands over the REAL line through the sl() above; RS()
      // alone put it — and the start lamps it carries — 556 m from the grid.
      // The second gantry rides the same sl() frame (raw 0.0345 was left
      // behind when the first moved and stood ~404 m BEFORE the line).
      gantry(sl(0.0), 8, CONC);
      gantry(sl(0.0345), 7.5, CONC_ALT);

      // ── EL OVNI (VIP platform) ───────────────────────────────────────────
      // Official circuit site + Box Repsol: the 2002 VIP viewing platform over
      // the finish line, 530 m² / ~120 guests, nicknamed "UFO". Relocated via
      // sl() onto the pit-side finish without touching startFrac /
      // sceneryStartFrac. Gap 28 (was 18): modelGroup preflight treats the
      // engine pit-complex band as superseded, so the required group at gap 18
      // never emitted (measured: suppressed "superseded by the pit complex").
      // R=10 keeps the declared footprint clear at that seat (R=11 needs gap 30).
      // Low-seg solids keep the props-tris ratchet.
      // https://circuitodejerez.com/en/circuito/
      // https://www.boxrepsol.com/en/motogp-en/jerez-much-more-than-the-motorcycle-capital-of-the-world/
      {
        const a = anchor(K(sl(0.002)), 1, 28);
        if (!onTrack(a.c[0], a.c[2], 12)) {
          const b = [a.r, a.u, a.t];
          const R = 10, STEM = 10;
          const OVNI_W = [0.93, 0.93, 0.91], OVNI_S = [0.80, 0.80, 0.78];
          const OVNI_G = [0.16, 0.22, 0.28];
          const base = vadd(a.c, a.r, -2);
          modelGroup("jerez-ovni", {
            center: vadd(base, a.u, STEM * 0.62),
            size: [R * 2 + 3, STEM + 8, R * 2 + 3], basis: b,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            addCyl(stage, base, 2.8, STEM, OVNI_S, 8, b);
            addBox(stage, base, [7.5, 0.5, 7.5], OVNI_S, b);
            addFrustum(stage, vadd(base, a.u, STEM - 2.6), R * 0.40, R * 0.88, 2.6, OVNI_S, 8, b);
            stage._mat = MAT.GLASS;
            addCyl(stage, vadd(base, a.u, STEM), R * 0.88, 3.0, OVNI_G, 8, b);
            stage._mat = MAT.CONCRETE;
            addCyl(stage, vadd(base, a.u, STEM + 3.0), R, 0.9, OVNI_W, 8, b);
            addFrustum(stage, vadd(base, a.u, STEM + 3.9), R * 0.72, R * 0.26, 1.8, OVNI_W, 8, b);
            stage._mat = MAT.METAL;
            addCyl(stage, vadd(base, a.u, STEM + 5.7), 0.14, 3.6, [0.55, 0.56, 0.58], 5, b);
            stage._mat = 0;
          }, { required: true });
        }
      }

      // ── CONTROL TOWER + TÍO PEPE ─────────────────────────────────────────
      // Box Repsol: 30 m race-control tower crowned by the ~8 m Tío Pepe
      // bottle-figure mascot. Gap 24 (was 14): gap 14 sat onTrack and the
      // whole modelGroup was skipped with no diagnostics — required landmark
      // silently absent. Exact bottle art UNCERTAIN — silhouette only.
      {
        const a = anchor(K(sl(0.012)), 1, 24);
        if (!onTrack(a.c[0], a.c[2], 8)) {
          const b = [a.r, a.u, a.t];
          const H = 28, R = 3.6;
          const TOWER = [0.88, 0.86, 0.80], GLASS = [0.18, 0.28, 0.36];
          const BOTTLE = [0.92, 0.90, 0.78], HAT = [0.12, 0.12, 0.14];
          modelGroup("jerez-control-tower", {
            center: vadd(a.c, a.u, (H + 7) * 0.48),
            size: [R * 2.6, H + 9, R * 2.6], basis: b,
          }, (stage) => {
            stage._mat = MAT.CONCRETE;
            addCyl(stage, a.c, R * 1.1, 2.8, TOWER, 8, b);
            addCyl(stage, vadd(a.c, a.u, 2.6), R, H - 2.6, TOWER, 8, b);
            stage._mat = MAT.GLASS;
            for (let i = 0; i < 5; i++) {
              addCyl(stage, vadd(a.c, a.u, 5 + i * 4.2), R + 0.06, 1.0, GLASS, 8, b);
            }
            stage._mat = MAT.CONCRETE;
            addBox(stage, vadd(a.c, a.u, H + 0.35), [R * 2.0, 0.6, R * 2.0], TOWER, b);
            stage._mat = MAT.METAL;
            addCyl(stage, vadd(a.c, a.u, H + 0.6), 1.15, 4.8, BOTTLE, 6, b);
            addFrustum(stage, vadd(a.c, a.u, H + 5.4), 1.15, 0.48, 1.2, BOTTLE, 6, b);
            addCyl(stage, vadd(a.c, a.u, H + 6.5), 0.48, 1.0, BOTTLE, 5, b);
            addCyl(stage, vadd(a.c, a.u, H + 7.4), 1.3, 0.3, HAT, 6, b);
            addCyl(stage, vadd(a.c, a.u, H + 7.65), 0.75, 0.75, HAT, 5, b);
            stage._mat = 0;
          }, { required: true });
        }
      }

      // ── CURVA JORGE LORENZO marker (final corner, renamed 2013) ──────────
      // Wikipedia / RacingCircuits.info. Signage art UNCERTAIN — abstract board.
      // Seated on def.turns[12] (built T13, the final corner) through sl(): the
      // old authored K(0.9517) built on T10 Peluqui, ~840 m before the corner it names.
      {
        const a = anchor(K(sl(api.def.turns[12])), -1, 16);
        if (!onTrack(a.c[0], a.c[2], 6)) {
          const b = [a.r, a.u, a.t];
          modelGroup("jerez-lorenzo-corner", {
            center: vadd(a.c, a.u, 2.4), size: [0.8, 5.2, 4.2], basis: b,
          }, (stage) => {
            stage._mat = MAT.METAL;
            addBox(stage, vadd(a.c, a.u, 2.2), [0.35, 4.4, 0.35], [0.55, 0.56, 0.58], b);
            addBox(stage, vadd(a.c, a.u, 4.6), [0.55, 1.6, 3.6], [0.12, 0.12, 0.14], b);
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(vadd(a.c, a.r, 0.32), a.u, 4.6),
              [0.06, 1.35, 3.2], [0.85, 0.78, 0.22], b);
            stage._mat = 0;
          }, { required: true });
        }
      }

      // ── CURVA DANI PEDROSA marker (T6 / Dry Sack, renamed 2019) ──────────
      // Wikipedia. Signage art UNCERTAIN — abstract board.
      // Seated on def.turns[5] (built T6, the hairpin after the back straight)
      // through sl(): the old authored K(0.3842) built on T3, ~1440 m early.
      {
        const a = anchor(K(sl(api.def.turns[5])), -1, 18);
        if (!onTrack(a.c[0], a.c[2], 6)) {
          const b = [a.r, a.u, a.t];
          modelGroup("jerez-dani-pedrosa", {
            center: vadd(a.c, a.u, 2.4), size: [0.8, 5.2, 4.2], basis: b,
          }, (stage) => {
            stage._mat = MAT.METAL;
            addBox(stage, vadd(a.c, a.u, 2.2), [0.35, 4.4, 0.35], [0.55, 0.56, 0.58], b);
            addBox(stage, vadd(a.c, a.u, 4.6), [0.55, 1.6, 3.6], [0.12, 0.12, 0.14], b);
            stage._mat = MAT.GLASS;
            addBox(stage, vadd(vadd(a.c, a.r, 0.32), a.u, 4.6),
              [0.06, 1.35, 3.2], [0.22, 0.45, 0.78], b);
            stage._mat = 0;
          }, { required: true });
        }
      }
  };
