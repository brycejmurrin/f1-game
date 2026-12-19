# Korea International Circuit — Visual Design Brief

**Setting:** DAY, modern theme (reclaimed tidal flats). 5.615 km, 18 turns,
anti-clockwise. Tilke; Yeongam, South Jeolla, near Mokpo. Capacity 135,000.
Korean Grand Prix 2010–2013; pit exit lengthened around T1 for 2013
([Wikipedia](https://en.wikipedia.org/wiki/Korea_International_Circuit)).

## 1. Setting

Tilke-designed on reclaimed land beside the Yeongam tidal flats. Intended as
part permanent, part temporary harbour-side course
([RacingCircuits.info](https://www.racingcircuits.info/asia/south-korea/korea-international-circuit.html);
Wikipedia). The planned hotels / restaurants / marina village never arrived —
the identity is EMPTINESS: wide grey asphalt run-off, salt-bleached fill,
blank unglazed apartment shells, seawall and open water
([NYT 2015](https://www.nytimes.com/2015/02/16/world/asia/a-korean-auto-racing-debacle-but-hope-around-the-bend.html)).

## 2. Atmosphere & palette

Flat coastal light, high haze, low contrast. Water on the horizon. Grass is
sparse and salt-bleached over reclaimed fill.

## 3. Elevation

The playable road uses a flat fallback. SRTM surveyed the tidal flats in 2000, ten years before the circuit opened. Modern 90 m terrain cells range from 3 to 5 m on the approach to Turn 3. The circuit still needs a longitudinal pavement profile and transverse measurements for banking. [SRTM acquisition](https://data.nasa.gov/dataset/shuttle-radar-topography-mission-1-arc-second-global) · [Turn 3 terrain samples](https://api.open-meteo.com/v1/elevation?latitude=34.736903,34.737622,34.738372&longitude=126.413084,126.412153,126.411317)

## 4. Landmarks & surroundings by lap position

Anti-clockwise: **-1 is the infield** (main grandstand, unfinished marina
towers) and **+1 is the outfield** (pit complex, seawall, open water). Do not carry over the sign
convention from clockwise circuits.

| s | Side | Distance | Box description |
|---|---|---|---|
| bay row | pit side | 14.6 | **`korea-pit-complex`** (required): F1-standard permanent pit/paddock on the harbour-side half (RacingCircuits.info). Pale fascia garage run, motorhome row, camera tower. It is the def's `pit.building`: eight 22 m modules read off `track.pit`, six over the engine's twelve bays (hollow; the engine's doors, signs and canopy are the lane face) and two closed ones before the row, the fascia 1.0 m behind the garage line (0.7 m left a 0.2° heading wobble at the lap's stitch seam skewing the box 0.25 m into the lane guard on the right), 16 m deep, flat steel roof at 7 m. The engine's generic race control stays at the exit end. |
| 0.020 | -1 | 22 | **`korea-main-grandstand`** (required): permanent covered steel stand on the infield facing the pit straight; sponsor hoarding, car park behind. The estuary `waterBand` stays on +1, beyond the paddock. |
| 0.065 | +1 | 30 | Turn 1 exit: wide grey `runoffApron` (not gravel), `tyreWall` then `guardrail`, `marshalPost`. Pit exit lengthened around T1 in 2013 (Wikipedia). |
| 0.083 | -1 | 15 | Turn 1–2 infield: `marshalPost`, lone `billboard`, thin `bush` on salt-bleached fill. |
| 0.190 | +1 | 45 | Mid back straight — emptiest view: bleached `groundPatch`, distant mast, `waterBand`. No stands/trees/crowd. |
| 0.300 | +1 | 25 | Turn 3 braking: temporary `grandstandEx`, huge apron, tyre wall, camera tower. |
| 0.306 | -1 | 18 | Turn 3 hairpin infield: `broadcastCompound` + marshal on open fill. |
| 0.430 | -1 | 20 | Turns 4–6 infield scrub; unfinished shells first show as distant grey slabs. |
| 0.549 | +1 | 35 | Turn 7 seawall embankment + open water (hazy, no far shore). |
| 0.589 | -1 | 16 | Turn 8 small uncovered `grandstandEx` + hoarding. |
| 0.663 | -1 | 22 | **`korea-marina-shells`** (required): blank unglazed apartment shells — the marina/hotel village that never happened (RacingCircuits.info, Wikipedia, NYT). |
| 0.723 | +1 | 6 | Turns 11–12 stadium entry: tight armco + tyres. |
| 0.760 | -1 | 8 | Turn 14: tower blocks / `cityFront` close behind the barrier. |
| 0.797 | +1 | 10 | Turn 15: tyre wall + hoarding; water over the barrier. |
| 0.864 | -1 | 10 | Turn 17: wall moved back for pit-entry visibility (2011, Wikipedia). |
| 0.885 | +1 | 18 | **`korea-final-footbridge`** (required): Tilke pedestrian footbridge inspired by local architecture (RacingCircuits.info). |

## 5. Track features

- One of the longest full-throttle runs into a heavy braking zone at Turn 3.
- Tight walled stadium section through the back half.
- Anti-clockwise.

## 6. Modelling notes

- Half-built marina shells on the infield are the landmark. Blank, unlit, unfinished.
- Seawall and open water beyond the outfield.
- Wide grey asphalt run-off, not gravel.
- Deliberately NO tree line: bare fill reads correct.

## Sourced vs uncertain

**Sourced (built):**
- 5.615 km / 18 turns / Tilke / Yeongam near Mokpo / capacity 135,000 / F1 2010–13 / pit exit extended 2013 — Wikipedia.
- Part permanent / part temporary harbour-side intent; permanent F1 pit+paddock; marina/hotel village never delivered — RacingCircuits.info, Wikipedia, NYT.
- Final-turn footbridge with local-architecture styling — RacingCircuits.info.
- Turn 17 wall moved back 2011 for pit-entry visibility — Wikipedia.

**Pit side (checked 2026-12-19):** OpenStreetMap (ODbL), whose oneway raceway ways run in race direction, puts the "GP Pit Lane" (way 234767156) ~10 m, "Paddock/Garage" ~37 m, "GP Control Centre" ~36 m and the 16 "Team Building" blocks ~83 m on the driver's RIGHT of the start/finish straight, and the "Main Grandstand" (way 234773685) ~39 m and Stand K ~29 m on the LEFT. The def is `pit: { side: 1 }`; it was `-1` (mirrored) before. The real pit exit runs on round the outside of Turns 1-2 (OSM way 1291666918) and rejoins near built frac 0.09; the game's lane still exits before Turn 1.

**UNCERTAIN (not built as fact):**
- The pit building's storeys, length and facade. Junglim Architecture lists the F1 paddock as the Pit Building, Race Control Building, Media Center, fourteen Team Buildings and an Entrance Building ([Junglim](https://junglim.com/en/f1-korea-intl-circuit/)) and gives no dimensions; the model keeps the generic pale single-storey run.
- Named harbour hotels, yacht clubs, or specific tower brands — Wikipedia’s “hotels and yachts” phrasing describes the *planned* temporary section, not delivered buildings. Model only generic unfinished shells.
