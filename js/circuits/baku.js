/* Apex 26 — BAKU circuit definition (data only). */
(function () {
  "use strict";
  (window.TrackDefs = window.TrackDefs || []).push(
  {
    id: "baku",
    revision: 3,
    reverse: false, // real-world CW/CCW direction
    // startFrac defaults to 0 — Already correct per docs/tracks/START-LINES.md
    name: "BAKU",
    gp: "Azerbaijan GP",
    country: "Azerbaijan",
    // The Azerbaijan GP is a DAYTIME race (lights out 15:00 local, 2026 FIA
    // timetable). Default to day; NIGHT stays selectable from the race TIME
    // setting (raceTimeOfDay), which keeps the "baku|night|*" lighting rows.
    night: false,
    theme: "street_day",
    street: true,
    // The pit complex (TrackPit): the STREET one, on +1 where this def's pit
    // art has always stood (the real lane is on the inside — a survey-track
    // job with the grandstands and the Caspian exclusion, not a key flip).
    pit: { side: 1 },
    lengthKm: 6,
    tyreSeverity: 0.82,  // Long straights, low lateral deg; one-stop Baku band below Monaco 1.01 (Pirelli previews)
    baseHW: 6,
    barrierGap: 1.0,
    sceneryCoordinates: "racing",
    dressingExclusions: [
      // A back-row tower at the T6 exit otherwise occupies a Neftchilar façade
      // on the nearby return leg. The authored street frontage fills this block.
      { kinds: ["city"], s0: 0.354, s1: 0.36, side: -1 },
      { kinds: ["city", "foliage", "lighting"], s0: 0.36, s1: 0.56 },
      // Preserve the Caspian void on the left of Neftchilar Avenue.
      { kinds: ["city", "foliage", "lighting"], s0: 0.58, s1: 0.97, side: -1 },
      // #3340: theme-dress front-row neonTowers (gap 13–25) buried night_pass
      // orbit at frac≈0.833 (az 45, dist 40) on +1 — black-scene-with-edge-
      // content. Hand-authored cityFront/towers in scenery/baku.js sit past
      // the orbit ring (gap 48 / 72+); keep generic city off this side.
      { kinds: ["city"], s0: 0.58, s1: 0.97, side: 1 },
      // Day theme (2026-11-10): street_day dresses generic city boxes on the
      // start/finish straight, where the authored neon towers already stand
      // (clip-audit: 6 m place x neonTowerBody at frac 0.00-0.02).
      { kinds: ["city"], s0: 0.97, s1: 1.0 },
      { kinds: ["city"], s0: 0.0, s1: 0.07 },
    ],
    // Day palette: a hazy Caspian afternoon (pale horizon, mid-blue zenith,
    // sandstone-warm ground bounce). The old night palette is what the
    // "baku|night|*" presets now light when NIGHT is picked.
    pal: { zenith: [0.30, 0.52, 0.82], horizon: [0.74, 0.78, 0.82], sunColor: [1.0, 0.94, 0.82], sun: [1, 0.96, 0.86], ambientSky: [0.52, 0.60, 0.70], ambientGround: [0.40, 0.36, 0.30], fogColor: [0.72, 0.76, 0.82], fogDensity: 0.0012 },
    hwZones: [
      { s0: 0.3719, s1: 0.4427, hw: 3.8, ease: 0.0177 },      // Castle Section
      { s0: 0.0774, s1: 0.1057, hw: 5.3, ease: 0.0106 },  // T2 tight left
      { s0: 0.2282, s1: 0.2863, hw: 5.4, ease: 0.0106 },  // T4 to T5 into the Old City
      { s0: 0.8435, s1: 0.8960, hw: 5.4, ease: 0.0106 },  // T20 seafront kink
    ],
    // Formula 1's "Highs and lows" gives 26.8 m from the seafront to T13.
    // Approximate the old-town climb and descent to the T16 boulevard.
    elevations: [{ s: 0.529, halfM: 790, rise: 26.8 }],

    // ── Per-circuit data (this def is its single home; the engine reads it off the built def) ──
    // turns: FIA 2026 event-map numbering (T1-T20), one apex per FIA corner, from
    // "2026 Azerbaijan Grand Prix - Competition Notes - Circuit Map, Pit Lane Drawing,
    // Emergency Exits Map and Red Zone"; apexes at built curvature peaks (T9 = the
    // short right kink between the T8 and T10 lefts; T14 = the flat left kink).
    // sectors and turns are RACING-LAP fractions
    // (post startFrac/reverse), never fmap'd — tools/track/rotate-markings.cjs
    // re-seats turns when the start line moves.
    sectors: [0.3184, 0.6537],   // FIA 2026 event-map lines on the built lap (#14782)
    otDetectFrac: 0.678,   // OVERTAKE detection line, FIA 2026 map: 90 m after T16 (#14782)
    turns: [0.0315, 0.0880, 0.2340, 0.2705, 0.3260, 0.3355, 0.4005, 0.4340, 0.4380, 0.4430, 0.4495, 0.4605, 0.5290, 0.5645, 0.6030, 0.6630, 0.6900, 0.7375, 0.7600, 0.8240],
    // Street edge (#7704, research gallery 2026-11-30): grey concrete blocks
    // in long one-colour sponsor wraps (navy, red, maroon), a 3.5 m mesh
    // debris fence on top; a/b/c stay for the tyre ring only.
    barrier: { a: [0.93, 0.94, 0.96], b: [0.00, 0.62, 0.58], c: [0.95, 0.45, 0.08], night: [0.08, 0.22, 0.22], tyre: [0.00, 0.62, 0.58],
               base: [0.66, 0.65, 0.62], wraps: [[0.08, 0.13, 0.32], [0.74, 0.08, 0.10], [0.42, 0.07, 0.18]], wrapM: 30, fence: 3.5 },
    // Pavement and stone at the edge, not grass (#7704).
    terrainMat: "CONCRETE",
    furniture: { tree: "palm",  fol: [0.30, 0.42, 0.20], lamp: "globe", lc: [1.0, 0.82, 0.50] },  // Caspian boulevard palms
    kit: { marshal: "hut",       rail: "armco",       fence: "chainlink",  tyre: "tecpro",  board: "fascia",    gantry: "portal",     camera: "scaffold",  hoarding: "barrierTop" },
    standSet: ["scaffold", "sandstone", "steel"],
    // cityStyle: neon / dayPal name TrackSceneryData.NC / .DC colours
    cityStyle: { neon: ["orange", "red", "amber", "gold", "cyan", "white"], bias: 0.40, fh: [10, 26], bh: [38, 84],
                 kinds: ["setback", "slab", "tiered", "podium", "spire", "cylinder", "dome", "chevron", "arch", "hall"], neonKinds: ["clad", "antenna"], tone: { n: [0.16, 0.14, 0.13], d: [0.62, 0.56, 0.46] },
                 dayPal: ["sand", "cream", "tan", "stone", "ochre", "terra", "paleblue"] },
    // Real centreline: OSM trace (bacinger/f1-circuits, ODbL) — [x,z] metres,
    // recentred, one lap, open loop. tools/track/import-circuit-path.mjs regenerates it.
    // T15 is refitted by hand (#16376): an arc of closer points, since the trace built a 52 m radius where the real road turns in 30-40 m. Keep 96 points: hwZones are fractions of them. Re-importing loses it.
    path: { len: 5949, pts: [[-1053.9,416.3],[-1204.5,480.9],[-1212.5,487.2],[-1217.6,496.6],[-1218.6,505.6],[-1216,518.6],[-1185.4,597.9],[-1133.7,698.2],[-1091,795.3],[-1084,799.9],[-1075,801.5],[-930.9,743.8],[-754.7,675.6],[-514.2,567.5],[-306.9,472.5],[-293.4,458.3],[-293.4,438.9],[-361.1,263.2],[-361.6,249.5],[-351.1,237.4],[-233.1,181.8],[-166.4,145],[-76.5,87.4],[-71,80],[-73,69.5],[-88,36.5],[-87.5,27],[-80,19.7],[-45.9,-10.3],[159,-168.8],[193.6,-200.2],[208.1,-210.2],[222.7,-209.6],[234.8,-196.5],[289,-37],[295.5,-30.2],[305.5,-28.1],[318.6,-28.1],[338.2,-16],[350.2,-12.9],[362.8,-13.4],[374.8,-14.5],[387.9,-9.2],[394.4,0.8],[405.9,38.5],[411.4,45.4],[419.5,50.6],[431.5,51.2],[517.9,21.3],[655.5,-46],[746.3,-100.5],[764.4,-115.3],[778.4,-133.5],[791.5,-160.9],[836.1,-312.5],[839.2,-333],[831.1,-417.9],[823,-502.8],[820.8,-524],[819.7,-536.9],[819.2,-542.2],[818.4,-553.1],[817.9,-554.4],[815.1,-558.7],[814.1,-559.7],[804.5,-564.8],[799.8,-567.5],[788.5,-573.7],[769.9,-584.3],[704.4,-619.9],[660.2,-647.6],[560.9,-694.1],[544.2,-698.7],[525.4,-702.5],[507.5,-699.2],[494.3,-690.3],[485.7,-680.8],[429.5,-577],[416.4,-552.8],[401.4,-533.5],[241.3,-387.5],[228.2,-369.1],[221.7,-351.3],[207.6,-255.3],[201.6,-236.5],[189.6,-218.5],[175.5,-206],[-54.9,-27.1],[-86.1,-6.6],[-121.2,12.3],[-153.8,28],[-257.7,71.6],[-350.1,114.7],[-575.4,211.2],[-666.9,252.7],[-900.8,352.3]] },
  }
  );
})();
