# Las Vegas Strip Circuit — Visual Design Brief

**Setting:** NIGHT race · theme `street_night` · ~6.2 km, 17 corners, anticlockwise.

## 1. Setting
A late-night street race threading the neon canyon of the Las Vegas Strip. Cars launch from a purpose-built pit/paddock zone, weave a technical sector around the MSG Sphere, then blast down Las Vegas Boulevard past the great casinos before snapping back through a tight final chicane. Pure spectacle over a pitch-black desert.

## 2. Atmosphere & Palette
Black, starless desert sky overhead. The world below is built entirely from light: saturated neon signage, white LED facades, and the Sphere's shifting color wash. Asphalt reads near-black, walls cool grey, glow is warm and electric.
- Sky / ambient: `[0.02, 0.02, 0.05]`
- Asphalt: `[0.10, 0.10, 0.12]`
- Warm casino glow: `[1.0, 0.78, 0.35]`
- Neon accents: magenta `[0.95, 0.15, 0.65]`, cyan `[0.15, 0.85, 0.95]`

## 3. Elevation
The built lap spans 16.3 m, in long gentle grades (steepest under 4%) — not a level plane. From the line (+3.9 m) the road drops to -1.0 m at T1, and its low point is -3.2 m at s≈0.360, in the Sphere sector. It then climbs the whole Strip to the high point, +13.1 m at s≈0.841 (T14), and falls back to the line. Seat scenery on the local ground height.

## 4. Landmarks & Surroundings by Lap Position

| s (0–1) | Side | Distance | Box-model description |
|---------|------|----------|------------------------|
| 0.00 | L | near | Pit building (Grand Prix Plaza): long low white-LED box block, bright rim |
| 0.965–0.05 | R | near | Main grandstands facing the pits |
| 0.05 | L | mid | Illuminated billboard towers: thin tall boxes, magenta/cyan faces |
| 0.15 | both | near | Concrete barriers + debris fence: continuous low grey box wall |
| 0.30 | L | near | MSG Sphere: single-hue cyan-blue LED orb (few frustum bands + equatorial wash) |
| 0.49 | L | mid | Venetian / Palazzo at Strip entry: warm-cream tower cluster + campanile |
| 0.55 | L | mid | High Roller (LINQ, east of Blvd): tall cyan-lit observation wheel |
| 0.62 | R | mid | Caesars Palace: wide ivory box, gold up-lights `[1.0,0.8,0.4]` |
| 0.68 | R | mid | Bellagio + fountains + reflective lake: long elegant box, blue pool strip |
| 0.74 | L | near | Paris Las Vegas — Eiffel replica: tapering tower, amber spotlights |
| 0.85 | both | near | Strip-side neon billboards + barrier walls flanking final straight |
| 0.95 | R | near | Harmon Ave chicane grandstands: tiered dark boxes with bright crowd-light flecks |

## 5. Track Features
- **The Strip straight** (~s 0.50–0.78): ~1.9 km dead-straight, top speeds >340 km/h — widest, longest box corridor, DRS.
- **90-degree corners**: hard right at T5 (s 0.117) and the T12 left onto the Strip (s 0.496); sharp box-wall apexes.
- **Sphere technical sector** (~s 0.28–0.40): tight chicane (T7/8) hugging the Sphere.
- **Walls everywhere**: continuous concrete barrier boxes line both sides — it's a street track, no run-off.
- **Kerbs**: red/white striped low boxes at every apex and chicane.

## 6. Modelling Notes
- Light does the work: keep geometry blocky and let emissive tints sell the neon. Buildings are simple tall boxes with bright self-lit faces.
- Layer three depth bands: barrier walls (near), casino facades (mid), mountain silhouette (far) — mountains nearly black against the void sky.
- The Sphere is the hero of its sector: one oversized single-hue LED orb (not a rainbow onion); keep Venetian off ~s 0.30.
- Strip corridor order (southbound): Venetian L → High Roller L/east → Caesars R → Bellagio+lake R → Paris/Eiffel L → Harmon. Cull off-route Luxor / Welcome / MGM.
- Make the Strip straight feel vast — taller, denser, warmer box clusters than the Sphere sector to contrast the canyon vs. the open paddock.
- Saturate accents (magenta/cyan/gold) but keep asphalt and sky near-black so glow pops.
- Wet-look neon as thin emissive strips on the verge only (never centerline / tarmac pools).

## Research pass — findings (not yet built)

Wikipedia's own landmark list for the Las Vegas Strip Circuit: **MSG Sphere,
Caesars Palace, Bellagio, and Paris Las Vegas**. Add from the venue's own
materials:

- **The Bellagio fountains** — the circuit runs right past the fountain lake,
  and the Bellagio Fountain Club is built around that view. The lake, the
  fountain jets and the arc of the hotel behind it are one composed landmark,
  not three props.
- **The Sphere** at T-Mobile Turn 5 — the whole exterior is an LED display, so
  the ledFacadeBands treatment applies here more literally than anywhere else
  on the calendar.
- **Paris Las Vegas** — half-scale Eiffel Tower and Montgolfier balloon sign,
  directly trackside; a very cheap and very unmistakable silhouette.
- **East Harmon Zone** holds the Main Grandstand, opposite the pit lane, and is
  where the pre/post-race ceremonies happen.


## Outcome

Most of the researched list was already built: the Sphere, the Bellagio hotel
with its lake and an 18-jet fountain show spread across the full frontage,
Caesars, the Venetian, the High Roller, the Eiffel replica / Montgolfier
balloon, and the Harmon grandstands.

**2026-10-05 — Shanghai-style frac drift.** After `startFrac` moved to 0.9899
with `sceneryStartFrac` held at 0.8575, bare authored fracs (Sphere `K(0.30)`,
Strip canyon `0.485–0.815`, Caesars/Bellagio/Paris) landed ~0.16 lap early —
Sphere on Koval, Strip densify on Sands Ave — so the racing Strip read thin
(PR #928 follow-up). Re-keyed heroes + Strip canyon through `sl()` onto the
racing frame; registered `tests/data/landmarks/vegas.json`.

**2026-10-06 — DETAIL pass.** Strengthened Sphere LED meridians (chunky ribs + magenta equator), Caesars pediment/columns, Bellagio crown + lake-edge posts, Paris tower rings, Wynn/Encore copper twins on Sands, Strip storefront pods with pylon signs + sidewalk pads, street-level Strip billboards, and far-skyline width variety. Hollow grey open-face buildings stay on shared `building()` (#1056); not closed here.

**2026-10-09 — Strip setback review (PR #1221).** `dressingExclusions` are AUTHORED-frame (`TrackSpace.sceneryRange` adds
`_sceneryShift` 0.8433), unlike the `sl()` racing fracs the hand-placed Strip uses: the Strip window is authored 0.642-0.972
(racing 0.485-0.815) and the Sphere/Koval one authored 0.377-0.497 (racing 0.22-0.34); the first draft wrote the racing numbers
and excluded racing 0.328-0.658 instead. With the window right, Strip towers j=1/5/7 and the Paris-side hotel are no longer
silently `massBlocked` by generic city units. Campanile moved clear of the Venetian twin's second slab (sl 0.495), High Roller
at lateral 132 with its screen building at gap 38 (they overlapped at 87-97 vs 72-108), mid-Strip skywalk centred on its piers.
Tall hotel massing sits at the pit (racing 0.096 / 0.136); the S/F approach keeps billboards, the Harmon stand and low
back-of-house `cityFront` rows (authored 0.12-0.20 = racing 0.963-0.04). The 90 m "screen" tower at racing 0.062 still yields
to a generic unit (as before this PR); only its megascreen board stands there.

**2026-10-10 — place() argument order (review F3).** `place(k, side, dist, [w, h, d], col)` rejects a box when
`onTrack(.., sz[0]/2 + 1.5)`, and `sz[0]` is the LATERAL width. Four forecourt strips (Venetian gold fascia, the two
Caesars strips, the Bellagio apron) had been written `[along-road length, h, depth]`, so each was culled on every build
(`dist=18 sz[0]=95` needed dist > 49). They are now `[depth, h, length]` and all four emit (0/1 -> 1/0 each, counted per
source line in the headless build). The Bellagio apron sits at dist 9 / 10 m deep (lateral 4-14, between kerb and the
lake-edge posts) rather than over the lake, and the second Caesars strip's foot is sunk 0.3 m so the pair is not coplanar.

## Re-survey 2026-11 (#6922)

Re-surveyed by the OpenF1 driven line (Bryce's driving lab, round 4, found the old
bacinger outline ~4.8 m RMS off the real line, with T5/T7/T17 far too tight).

- **Source:** `api.openf1.org/v1/location`, 2024 qualifying, session 9640, the 12 fastest laps
  (pole: #63 lap 24, 92.312 s). The laps agree with each other to ~0.8 m RMS. They were
  similarity-fitted onto the old plan (scale 1.0016, so the dressed world stays put),
  kernel-averaged (6 m) and resampled at ~8 m (777 vertices, was 99).
- **Driven line vs road:** OpenF1 is the line cars drive, not the road centre. With the road on that line,
  TrackLine cuts every corner again (slow corners got 1.5-2.9× the real radius). So in each corner the
  road is pulled back toward the centre by the game's own baked line offset (a fixed point, so TrackLine
  re-derives the real line). The weighting is full at T5/T7/T8/T10/T14/T15/T17, half at T6/T16 and 0.3 elsewhere.
  A full pull everywhere would put the line on the real line (0.99 m RMS) but the road 3.6 m RMS
  off the pole lap; #6922 asks for ≤ 2 m.
- **Turn apexes:** re-derived from physical positions, then T14 (left, 0.840) and T15 (right, 0.848) re-seated
  by hand onto the built centreline's curvature peaks, ~50 m apart, so LEARN's thumb trainer reads the right
  arrow and its T14 → T15 flick.
- **Result** (verify-track green; scripts are scratch-only and the numbers can be regenerated from the OpenF1 queries above):

| | old | new |
|---|---|---|
| Centreline vs 2024 pole lap, best fit | 4.78 m (3.31 m inside the road; 82 % inside) | 1.95 m (100 % inside) |
| T5 driven-line radius (real ~107 m) | ~68 m | ~106 m |
| T7 (real ~147 m) | ~98 m | ~171 m |
| T17 (real ~169 m) | ~108 m | ~172 m |
| Headless AI lap, PACE 1 (`corner-speeds.mjs`) | 116.3 s | 115.5 s |

  Slow corners stay within ~10 % of the real minimum speeds (T6 1.01, T9 0.94, T13 1.05, T14-15 1.08).
  The exception is T10, whose apex runs 1.31 (it was 1.25). Fast-corner speeds stay ~0.6-0.75 of real
  in every layout. That ceiling comes from the grip/downforce model (#6563), not the geometry.
- **Carried across:** the DEM height profile moves by arc position. startFrac and sceneryStartFrac
  are re-derived from the old physical start and scenery origin (both within 3 m). The same goes for hwZones (the
  narrowed cores) and turns/sectors. bankZones are now `{ turn }` anchors on T1/T5/T8/T11/T12, where the old frac rows landed.
- **Time trial:** `revision` 3, and n/total changed, so the layout key re-keys: Vegas boards start a new class.
- **Pit complex (garage bays):** the averaged laps left a ±0.01 /m S-wiggle on the pit straight (0 to +110 m),
  which the pole lap does not have. It shrank the derived pit window to 190 m, under the 201 m the twelve-bay row
  needs, so Vegas silently lost its garages (`pit-lane` "keeps its garage bays"). Fixes:
  - Vertices 753..6 are faired by bi-Laplacian relaxation, ends held: max 6.1 m, pole-lap RMS 1.81 → 1.74 m on the
    ICP fit in `scratch/`.
  - The real T17 (R ~190 m) runs to ~10 m before the line, and the row is pinned to the window's end. So the
    def authors `pit.exitM: 145` (new opt-in key, `TrackPit.window` in `js/track/core/pit.js`). That slides the
    row onto the straight; at the derived 110 m, the first two bays interpenetrated 3.45 m on T17's inside.
  - The restored row re-dresses the generated city. That needed three narrow city exclusions, and the Sands-side
    service block moved 0.26 → 0.264 (a ground-floor detail sank 1.2 m into a dip).
- **Pit-entry gate:** the entry signal's outer post (frac 0.9755) stands off any lane floor, on sand 0.19 m under
  the road grade (ground-audit unsupported 4). The engine fix is generic: the entry posts in
  `js/track/scenery/pits.js` now run 0.4 m below the floor, so they reach terrain that sits just under it.
- **Ready-CI follow-up (sweeps lane):** the accuracy spec was not the red. Vegas scores 0.094 against the
  pinned bacinger us-2023 outline (bar 0.31), so that reference stays as it is. What failed were the fleet sweeps:
  - The fairing made the lap 1552 nodes and put the plan-view pitch at 4.0004 m (the tip's was 3.9996).
    `round(6 / step)` in `build-props.js` flipped from 2 to 1, so every 6 m street item doubled (+13 % drawn at
    detail 0). The pitch is now snapped to the cm; fuji and portimao build the same triangles.
  - Eight turn markers re-seated onto the built curvature peaks (corner-frames). T2 stays at its OpenF1 position
    0.0696, on the exit of T1's single left arc, which has no second peak. It is a baselined, allow-listed
    corner-frames row (`vegas|T2`, 112 m; Bryce's decision A, 2026-11-27, relayed on PR #7027).
  - The census was re-measured: Vegas instanced is +0.93 %, from the 37 m longer lap and the restored pit row.
  - The start-line allowlist entry gains `lineK`, because the real T17 ends ~10 m before the line.
  - The coplanar baseline for vegas goes 1 → 0.
  - The odd-node seam test drops vegas.
  - The monza/monaco detail-0 props bytes were re-pinned for the longer pit-entry posts.
  - With the pitch snapped, the generic city back row stood a tower at node 1308 (racing ~0.843, side −1,
    68 m out, half off the terrain mesh) whose facade rail lay 7.2 m under the bank (ground-audit buried 1). A
    side −1 city exclusion at authored 0.0–0.0006 drops that one tower: buried 0, no yield cascade. An earlier
    guess put the tower at node 1296; excluding that node made the cascade worse (buried 3).
