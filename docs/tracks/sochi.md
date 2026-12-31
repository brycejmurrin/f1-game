# Sochi Autodrom — Visual Design Brief

**Setting:** DAY, modern theme (2014 Olympic Park, Black Sea coast). ~5.85 km, 18 turns, clockwise.
**Layout note:** the game models the **2014–21 GP layout** (`classic: true`). Since 15 Dec 2023 only the 2.313 km short layout is used locally and the GP loop section through Medals Plaza has been taken out of regular use; the venue was renamed **Sirius Autodrom** on 1 Apr 2024. Do **not** “update” the playable lap to the short layout — keep the classic GP loop as the historic F1 circuit.

Sources: [Sochi Autodrom (Wikipedia)](https://en.wikipedia.org/wiki/Sochi_Autodrom), [Sirius Autodrom — about](https://siriusautodrom.ru/about), [Sochi Olympic Park (Wikipedia)](https://en.wikipedia.org/wiki/Sochi_Olympic_Park), [Ice Cube Curling Center (Wikipedia)](https://en.wikipedia.org/wiki/Ice_Cube_Curling_Center).

## 1. Setting
The only circuit on this list that runs through a finished Olympic park. Sochi's first third threads between the 2014 venues across acres of open paved plaza — Fisht Stadium, the Bolshoy Ice Dome, the Adler Arena, the flame tower and its reflecting pool — with no trees, no crowd banks and no vegetation of any kind, just architecture and hard standing. The defining corner is **Turn 2**, a 180° left that wraps the whole way around the Medals Plaza and lasts long enough to feel like a lap of its own. Beyond the park the circuit reverts to ordinary subtropical coastal planting, with the Caucasus closing every wide shot. The start/finish sits on the **north edge, with the Olympic Park railway station across the road from the pits**.

## 2. Atmosphere & palette
Soft humid Black Sea light, hazy horizon, subtropical green outside the park and pale grey paving inside it.
- Sky: zenith `[0.26, 0.46, 0.76]`, horizon `[0.80, 0.82, 0.80]`; sun `[1.0, 0.95, 0.82]`
- Fog `[0.78, 0.80, 0.80]` at density ≈0.0030
- Plaza paving `[0.78, 0.76, 0.74]`; grass `[0.22, 0.42, 0.20]`; gravel `[0.68, 0.62, 0.48]`
- Broadleaf `[0.20, 0.44, 0.20]` / `[0.15, 0.36, 0.18]`
- Reflecting pool `[0.30, 0.48, 0.66]`
- Kerbs red `[0.80, 0.16, 0.16]` / white `[0.92, 0.92, 0.90]`

## 3. Elevation
Reclaimed coastal flat — nearly level. Keep box heights near-constant.
- s≈0.34: +1.02 m on the outer loop.
- s≈0.68: −0.88 m coming back.

The model retains the authored crest and trough positions. The 2019 event media kit gives an altitude range of 21.4–23.3 m. [FIA event media kit](https://www.fia.com/sites/default/files/2019_russian_media_kit_eng_1-min.pdf)

## 4. Landmarks & surroundings by lap position
| s | Side | Distance | Box description |
|------|------|----------|-----------------|
| 0.00 | R | near | Pit lane and garages (engine `TrackPit`, the default side) |
| 0.045 | L | near | Turn 1 gravel apron + red tyre wall |
| 0.062 | R | mid | **Olympic rings** sculpture on a concrete plinth |
| 0.09 | R | mid | **Medals Plaza**: one enormous paved slab (120×260) filling the inside of the Turn 2 loop |
| 0.115 | R | mid | **Olympic flame tower** (~50 m Firebird stele) + rectangular reflecting pool with jets |
| 0.150 | R | far | **Bolshoy Ice Dome**: low silver dome |
| 0.18 | R | far | **Fisht Stadium**: big translucent shell — the largest silhouette on the circuit |
| 0.225 | R | far | **Adler Arena**: long low glass box (speed skating) |
| 0.245 | R | far | **Shayba Arena**: puck / snowflake drum |
| 0.290 | R | far | **Iceberg Skating Palace** under an oversailing arc roof |
| 0.00–0.30 | both | — | Foliage and lamps suppressed entirely — the park is paving and architecture, nothing wild |
| 0.05–0.30 | both | near | Tall slim park **lighting columns** in a very regular rhythm |
| 0.255 | L | near | Turn 5–6 gravel + blue tyre wall; concrete stand on R |
| 0.30–0.42 | both | mid | Clipped hedging along the plaza edges — landscaped, not wild |
| 0.42–0.58 | both | mid | Outer loop: ordinary subtropical broadleaf planting takes over |
| 0.545 | R | near | Turn 13–14 gravel; steel stand opposite on L |
| 0.815 | L | near | Turn 16–17 gravel + yellow tyre wall |
| 0.875 | R | far | **Ice Cube Curling Center** — cubic white/blue glass hall before the paddock funnel |
| 0.90 | — | — | Long final sequence, gently cambered (3.5°), back onto the straight |
| 0.950 | L | far | **Olympic Park railway station** — glass hall + canopy behind the civic blocks (OSM way 209179369) |
| 0.986 | R | mid | **Race control** tower on the paddock side, behind the engine's pit row, which is the pit building. Real pits: right-hand side ([OSM pit lane way 306234479](https://www.openstreetmap.org/way/306234479), [Paddock Club way 250086800](https://www.openstreetmap.org/way/250086800)) |
| 0.992 | L | near | Main grandstand, covered, across the road from the pits. The real one spans s 0.960-0.024 (about 370 m, five storeys) with its front about 24 m from the centreline ([OSM way 207638109](https://www.openstreetmap.org/way/207638109)); the model is one tier and 130 m to hold the triangle budget |
| 0.96–0.99 | R | mid | Motorhomes and broadcast compound, in the paddock behind the pits |
| — | inland | far | **The Caucasus**: high mountain ridges closing the inland horizon |

## 5. Track features
- **Turn 2**: a 180° left held over a 260 m width zone at 5° of camber — the longest single corner on the calendar when it ran, and the whole reason to build the plaza.
- Long straights joined by 90° street-style junctions; permanent circuit on street-like alignments, so long continuous armco is right for most of the lap.
- Three pinch points (T5–6, T13–14, T16–17); modern flat kerbs.
- Very low tyre degradation surface — visually smooth, uniform, new-looking tarmac.

## Turn numbering (#5652 survey, 2026-11-25)

`turns[]` follows the 18-turn F1 numbering. T10 opens the back straight and the second DRS zone. T11 (right, 0.6149) and T12 (left, 0.7557) are the flat-out sweeps along it; drivers are still exiting T12 as they brake for T13. T13 is the heavy-braking right (0.778), T14 the 90° left (0.795), and T15–T16 the left-right pair (0.8405/0.856). The TUMFTM `Sochi.csv` centreline puts its curvature peaks within 8 m of each of these. The older list put T11/T12 on the real T13/T14 and two spare entries on T14's exit. Sources: [RaceFans track data](https://www.racefans.net/?p=318418), [F1 2014 "Sochi uncovered"](https://www.formula1.com/en/latest/features/2014/10/Sochi-uncovered---the-inside-track-on-Russias-first-F1-circuit.html), [TUMFTM racetrack-database](https://github.com/TUMFTM/racetrack-database) (LGPL-3.0).

## 6. Modelling notes
- The park section must be architecturally led: big, clean, geometric volumes on open paving, each venue a distinct silhouette (shell / dome / glass box / spire / cube). Do not dress it with trees or crowd banks.
- Make Turn 2 read as a wrap: put the plaza and the flame tower INSIDE it, so the whole corner is spent looking at the same object from changing angles.
- Keep the lighting columns strictly regular. That rhythm is what says "municipal park" rather than "racing circuit".
- Landscape, do not naturalise — clipped hedge banding at the plaza edges, ordered planting on the outer loop only.
- Let the Caucasus close every distant view; without them the site reads as a flat industrial estate.
- Keep the ground plane dead level and the tarmac uniform; Sochi's smoothness is part of its identity.

## Uncertain / do not build as fact
- **Night / illumination shows** at Medals Plaza (singing fountains) are not sourced for race weekends — day palette only.
- Exact metre offsets of each venue from the racing line are best-effort from circuit descriptions and park maps; placement is silhouette-led, not survey-grade.
- Post-2023 short-layout barriers and dismantled GP fencing are out of scope while `classic: true`.

## Research pass — wave 6
Required assemblies: Fisht, Bolshoy, Adler, flame tower, Iceberg, Olympic rings, Shayba, race control, **Ice Cube**, **Olympic Park station**. Ground-audit: neonTower `cross` arm lifted by `MIN_SEP` in `city.js`; rings stemmed to the plinth; Sochi kit rail `jersey` → `armco` (jersey buried on camber); cityStyle dropped `cross`.
