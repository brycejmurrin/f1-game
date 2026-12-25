# Sepang International Circuit — Visual Design Brief

**Setting:** DAY, green theme (Malaysian oil-palm plantation). ~5.54 km, 15 turns, clockwise.

## 1. Setting
Carved out of an oil-palm estate on reclaimed plantation land beside Kuala Lumpur International Airport. Two things make it unmistakable: the **Hibiscus Canopy** over the Main Grandstand opposite the pits — curved tensile petal bays on a steel spine (operator + structural-engineer naming; early press sometimes said banana leaf / hypar saddle — we follow the hibiscus/petal family) — and the ordered ranks of identical oil palms that ring everything else. Equatorial haze flattens the horizon; the air is visibly thick. KLIA's control tower sits on the skyline as the circuit's immediate neighbour.

F1/FIA confirmed Malaysia hosts the 2026 Bahrain Grand Prix weekend here (2–4 Oct 2026). Sources: formula1.com latest; fia.com news.

## 2. Atmosphere & palette
White-hot high sun almost directly overhead, heavy humidity, saturated jungle green under a bleached white sky.
- Sky: zenith `[0.30, 0.50, 0.76]`, horizon a near-white `[0.86, 0.86, 0.82]`; sun `[1.0, 0.97, 0.88]`
- Fog `[0.82, 0.84, 0.82]` at density ≈0.0034 — the haze is part of the look
- Palm frond `[0.16, 0.42, 0.18]` / `[0.12, 0.34, 0.15]`; jungle `[0.11, 0.34, 0.14]`, lit `[0.20, 0.46, 0.20]`
- Grass `[0.17, 0.42, 0.17]`; gravel `[0.68, 0.60, 0.44]`; drain water `[0.24, 0.32, 0.26]`
- Circuit green accent `[0.20, 0.50, 0.30]` on everything the venue owns
- Sun direction near-vertical `[0.20, 0.90, 0.14]` — short hard shadows

## 3. Elevation
Formula 1’s longitudinal chart puts T3 at 27.7 m and T11 at 49.7 m. The built road reproduces the 22.0 m relief, with its low at 15.84% and crest at 58.36% of the lap. Their positions come from the geographic centreline and a 48-post terrain profile. The smaller rolls approximate the published outline. The reconstructed grades range from −5.14% to +5.32%. The adverse camber documented at T15 remains unmeasured in degrees and is still flat in the game. [F1 profile](https://www.formula1.com/en/latest/article/highs-and-lows-which-f1-track-has-the-most-elevation-changes-.7I9JEcBw3R2AqXbnJ6hyvc) · [Terrain data](https://open-meteo.com/en/docs/elevation-api)

## 4. Landmarks & surroundings by lap position
| s | Side | Distance | Box description |
|------|------|----------|-----------------|
| 0.95–1.00 | L | near | **Main Grandstand + Hibiscus Canopy** (`sepang-main-grandstand-canopy`): 6 curved petal bays on masts over a bare raked terrace; no over-track spans. Opposite the pit lane (`ownPitStraight`). |
| 0.95–1.00 | R | near | Engine pit complex (hand `sepang-pit-bay-*` groups are superseded). Paddock hospitality, asphalt car parks and a service lane sit further out on +1. |
| 0.006 | R | mid | Race control: tall glazed **fin** behind the pit complex (`sepang-race-control`); gap 14 sat inside the engine pits and never emitted |
| 0.065 | L | near | **K1 Grandstand** at T1–T2 (`sepang-t1-grandstand`): positive-rake covered stand on the outside of the right-hander |
| 0.02–0.05 | L | far | Long slatted **shaded walkway** on slim posts — every path on this site is covered |
| 0.06 | R | near | T1–T2 gravel apron (40×56) + red tyre wall |
| 0.18–0.28 | L | near | Deep open **monsoon drainage channel** running beside the run-off |
| 0.15–0.35 | both | mid | **Oil-palm plantation grid**: identical palms, identical spacing, alternate rows offset half a pitch into a quincunx |
| 0.34 | L | mid | Teal mid-lap stand at the T5–T6 sweep |
| 0.445 | L | mid | **F Grandstand** at T7–T8 (`sepang-t7-grandstand`): positive-rake covered stand |
| 0.30–0.40 | infield | far | Wide open infield — no planting; the width of this place is the point |
| 0.58 | R | near | T10–T11 gravel + blue tyre wall, steel stand outside |
| 0.62–0.72 | L | mid | Earth spectator bank; second drainage channel on R |
| 0.885 | L | near | **T15 final hairpin**: gravel apron + yellow tyre wall, big covered stand outside. *No* T15 umbrella canopy — that claim is search-synthesis only and was not verified against photos/satellite. |
| — | ring | far | Plantation horizon of ordered palm ranks; faint Selangor limestone hills behind; **KLIA control tower** and terminal roofline on the far skyline (`sepang-klia-skyline`) |

## 5. Track features
- Famously **wide** — 8 m base half-width. The operator publishes a 16 m minimum; the unsupported 13.6 m T3–T4 and 13.8 m T9 zones have been removed. The 13.2 m T15 zone remains a temporary geometry constraint: removing it exposes two centreline nodes tighter than the road half-width. It is not a sourced local width. Exact local widening remains unsurveyed.
- Two long straights joined by the T15 hairpin; vast tarmac run-off almost everywhere, so gravel is limited. 5.543 km, 15 turns, 16–22 m wide (Wikipedia / operator).
- Game banking settings are 3.5° at T1, 4° at T6 and 3° at T12 (fraction 0.660). The game leaves T15 flat. The 2016 redesign raised the inside kerb by one metre and gave the final left-hander adverse camber. The published kerb displacement does not establish the finished crossfall angle. [Dromo redesign briefing](https://www.motorsport.com/f1/news/analysis-why-revamped-sepang-means-step-into-unknown-for-f1-teams-830812/830812/)
- Tropical downpours define its races — the open drains beside the run-off should always be visible.
- No Petronas sponsor lettering on structures (uncertain / brand-policy).

Width evidence: the [operator architecture page](https://www.sepangcircuit.com/architecture) states a 16 m minimum and 22 m maximum. The [historical official Super GT guide](https://supergt.net/wp-content/archive/classic/supergt.net/supergt/circuit/sepang/circ_sepang.htm) independently gives a 16 m minimum (its 25 m maximum differs). [Reporting of Sepang/Dromo's 2016 briefing](https://www.motorsport.com/f1/news/analysis-why-revamped-sepang-means-step-into-unknown-for-f1-teams-830812/830812/) explicitly describes moving a track boundary line to maintain 16 m, separately from runoff. These sources justify removing unsupported sub-16 m zones; they do not register each local edge or widening station. The retained T15 constraint remains an accuracy defect, not an exception established by these sources.

## 6. Modelling notes
- Main canopy follows **hibiscus petal bays** (operator + KKL), not a single hypar saddle. Six along-track petal dishes on masts, fabric panels drooping toward the track; spine beam links the hubs. Say so if a survey still prefers hypar.
- Seam the fabric — alternate panel tone. A flat single colour over 1500 m² reads as plastic.
- The plantation must be REGULAR. Every other circuit hash-scatters its trees so they do not line up; here the lining-up is the signature. Fix height and species per rank, jitter nothing but the trunk lean.
- Stands under the main canopy have no roofs of their own — the canopy is their roof. Model them as bare terraces with positive rake (rows rise away from the track).
- Keep the haze heavy and the horizon near-white; crisp distance is wrong for the equator.
- Put green accent banding on venue-owned structures and nothing else.
- Paddock motorhomes sit on discrete pads behind the pit terrace and skip placements where `terrainYAt` disagrees with the anchor by >2.5 m (was burying props ~8 m on the verge slope).
- DETAIL 2026-10-06: register `sepang-race-control` (reseated outside the pit footprint) and `sepang-klia-skyline`; paddock hospitality + car parks on the pit +1 infield; extra billboards and an LED hoarding on the back straight. The 0.10–0.90 palm grid is unchanged.

## Sourced vs uncertain
| Claim | Status |
|---|---|
| Hibiscus / petal main canopy | **Sourced** — operator architecture page + KKL checking-engineer write-up |
| Hypar / banana-leaf alternative | **Uncertain** — early press / survey text; not modelled as the hero |
| K1 (T1–T2) and F (T7–T8) grandstands | **Sourced** — sepangcircuit.com ticket pages |
| T15 umbrella canopy | **Uncertain** — omitted |
| Petronas naming livery on structures | **Uncertain** — no sponsor text added |
| 2026 Bahrain GP hosted at Sepang | **Sourced** — F1 + FIA |
