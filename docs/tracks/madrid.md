# Madring — IFEMA Madrid Circuit — Visual Design Brief

**Theme:** `modern` (hybrid street/permanent) · **Time:** DAY · **Render:** procedural colored boxes, no textures

## 1. Setting
A hybrid street/permanent circuit with 22 corners wrapping the IFEMA Madrid
exhibition grounds in the Barajas/Valdebebas district, north-east Madrid.
The lap mixes wide public-road urban sections with a purpose-built northern loop.
Pit and paddock sit inside IFEMA's large rectangular exhibition halls. The defining
structure is **La Monumental**, a ~550 m, ~270° banked stadium curve ringed by tall
grandstands, evoking the city's Las Ventas bullring. Beyond the venue lie open dry
Castilian plains and, on the horizon, the **Sierra de Guadarrama** mountain range.

## 2. Atmosphere & palette
Bright, dry Spanish midday — hard sun, crisp shadows, minimal fog (a faint dusty haze low on the plains/Sierra for depth only).
- Sky: `[0.42, 0.66, 0.93]` clear bright blue
- Tarmac: `[0.33, 0.34, 0.36]` fresh modern asphalt
- Modern structures (halls, roofs): white/glass — `[0.90, 0.92, 0.94]` white, `[0.62, 0.74, 0.82]` glass-blue
- Dry plains / scrub ground: `[0.78, 0.70, 0.48]` straw-tan
- Sparse vegetation: muted olive `[0.42, 0.48, 0.30]`
- Sierra de Guadarrama (distant): hazy blue-grey `[0.55, 0.60, 0.66]`
- Barriers/concrete: pale grey `[0.74, 0.75, 0.77]`

## 3. Elevation
~26 m total change. Generally rolling; the urban mid-section climbs and dips ("El Búnker": ~8% rise then a sharp ~5% drop into a right). High point around the elevated urban sector near **s≈0.35–0.45**; the steepest drop follows just after (**s≈0.45–0.55**). La Monumental (Curve 12) is built at **s≈0.42–0.50**, straight after the Curve 10/11 chicane, on the descent from that high point.

## 4. Landmarks & surroundings by lap position
| s | Side | Dist | Landmark — box-modelling note |
|------|------|------|-------------------------------|
| 0.00 | R | close | Pit wall & garages — long low grey box |
| 0.00 | L | close | Main grandstand facing the pits — thin white-roof cap |
| 0.02 | both | mid | IFEMA exhibition halls — huge flat white rectangular boxes, glass-blue strip |
| 0.08 | both | mid | T1 chicane + **motorway overpass** — pale concrete portal deck cars pass under |
| 0.20 | L | far | Dry plains scrub — flat straw-tan ground plane, sparse olive shrub cubes |
| 0.35 | both | close | Elevated urban sector — grey concrete deck/wall boxes, ramp up |
| 0.38 | R | close | El Búnker — tall grey retaining-wall boxes + bunker-slot band (built 0.35–0.405, ends at the chicane) |
| 0.62 | L | far | Sierra de Guadarrama — hazy blue-grey ridge boxes on the horizon |
| 0.46 | both | close | **La Monumental** (Curve 12) banked right — continuous white nested bowl + flood ring; hero stand inside (+1) |
| 0.42–0.50 | both | mid | Monumental flood masts — tall dual-arm cool-white poles on the rim |
| 0.84 | both | mid | **Valdebebas pelouse** — open straw runoff gap (no city facade) post-bowl |
| 0.90 | R | mid | Modern IFEMA grandstands — stepped grey seating boxes, white canopy roofs |
| 0.96 | L | mid | Valdebebas plains edge — straw-tan ground, low scrub, fence-line boxes |
| all | both | close | Street = pale concrete walls; permanent/Monumental = open guardrail |

## 5. Track features
- **La Monumental:** signature ~24% banked stadium curve — render as a steeply tilted asphalt band wrapped 270° by tall grandstand boxes; the lap's hero feature.
- Mix of **street sections** (tight concrete barriers, flat road) and **permanent sections** (wider run-off, kerbs, grandstands).
- Bright red/white kerbs at chicanes and the banked entries; otherwise smooth modern flat tarmac.

## 6. Modelling notes
- Make the banked Monumental ring of **continuous white** grandstand tiers the instant signature — nested bowl + flood ring; keep any Las Ventas brick arcade thin and behind the rim.
- Contrast clean white/glass IFEMA hall boxes against the warm straw-tan dry-plain ground to read as modern Madrid — no lush forest edges.
- Hybrid rhythm: continuous pale-grey concrete walls on street sectors; open guardrail + runoff on the permanent northern loop / Monumental / pelouse.
- El Búnker retaining wall at the mid-lap climb/drop and a motorway overpass at the T1 chicane as silhouette landmarks.
- Float a hazy blue-grey Sierra de Guadarrama ridge on the far horizon for depth; keep it low-detail.
- Keep palette bright and dry — hard sun, sharp shadows, near-zero fog except a faint horizon haze.


## Research pass — verified, already covered

Checked against madring.com, F1.com and racingcircuits.info. The Madring is a
hybrid: public roads around the **IFEMA** halls joined to permanent sections
built on adjacent **Valdebebas** land, with **two short tunnels** linking the
Recinto Ferial to the Valdebebas expansion and back.

The game declares `lengthKm: 5.416` and `gpLaps: 57`. Its built OSM trace
measures roughly 5.343 km. The source audit records 5.414 km from Formula 1's
September 2026 race guide, while the circuit definition cites 5.416 km. The
difference between those published figures is unresolved. [Track source audit](../research/TRACK-SOURCE-AUDIT-2026-10-19.md#madrid)

Main straight ~523 m; 12 m wide except the main straight and Turn 1 (15 m).
Its single most distinctive real-world fact is that it sits minutes from
**Adolfo Suárez Madrid-Barajas** airport. Designer: Studio Dromo (Jarno
Zaffelli). First GP weekend: 11–13 Sep 2026.

Already modelled: IFEMA halls, La Monumental banked bowl, both tunnel portals,
and a Barajas control tower with an airliner on approach, on the true
bearing 51° (north-east) from the lap centroid, distance compressed from the
real ~5.9 km to ~1.4 km (it was 165°, south-south-east, until 2026-10-10). The Estadio
Metropolitano (~3 km south) stays off the skyline — too far.

## Wave 6 scenery (landmark)

- **`madrid-monumental-stands`** (required `modelGroup`): raked seating on the
  **inside** of the banked curve (positive slope — rows rise away from the
  track) with rim flood masts. Capacity context: ~45,000 across the Monumental
  sector (madring.com Curve 12; F1.com guide). Banking 24% / ~13.5°, ~550 m
  (F1.com; madring.com lists 547.82 m).
- Outside bowl ring retained denser (Motor Sport Magazine: hospitality inside,
  grandstand mass on the outside). Ticket grandstand numbers 9 / 9A / 10 / 10A /
  11 / 12 are from seating guides, **not** the organiser — place by the
  Monumental sector only; do not label as fact.
- Geometry: IFEMA stand roof prism seated on its spine (was 11.4 m unsupported);
  madringDeck fascia hung off the front row (was buried on the rising verge);
  wrap-around wall split away from engine corner tyre-caps (coplanar fights).

## DETAIL pass 2026-10-05 (sheet-03)

- **`madrid-sf-tribuna`** (required): footing + columns + Madrid-red fascia under
  the S/F `grandstandEx` bays (closes the floating red / open-shell read).
- IFEMA stands: thick closed backs + end walls + seat colour; midfield service
  roads, plaza pads, low pavilion sheds.
- Cuatro Torres + nearer skyline: solid closed box cores (no `city.js` edit).
- Pit/paddock: motorhomes, hospitality tents, tyre stacks, denser Madrid GP
  billboards / hoarding.

### Sources
- https://www.formula1.com/en/latest/article/circuit-guide-everything-you-need-to-know-about-the-madring.NF7Mh3iag3w9GUPlihwJA
- https://en.wikipedia.org/wiki/Madring
- https://www.madring.com/en/circuit
- https://www.motorsportmagazine.com/articles/single-seaters/f1/madrings-la-monumental-the-banked-corner-thats-unlike-anything-else-in-f1/
- https://www.tracksideseats.com/f1/guides/madring-grandstand-guide (grandstand numbering — UNCERTAIN vs turns)
- https://www.ifema.es/en (IFEMA pavilion campus identity)

## Placement fix 2026-11-18 (#5316 CIRC2-02)

La Monumental, its 13.5° (24 %) bank and the whole bowl dressing stood on an
ordinary 67° LEFT at s≈0.75 (built 3920–4025 m). madring.com/en/circuit puts
Curve 12 (547.82 m, 24 %) straight after the Curve 10 (right) / 11 (left)
chicane and before Curve 13, a slow ~84° corner braked from 300 km/h;
formula1.com's guide says the same ("a chicane paves the way for La
Monumental"). On this trace that sequence is the right at 0.378, the left at
0.398, the 207° right built 2246–2666 m (0.4205–0.4991) and the 82° left at
0.572 after a 344 m run, so the bowl is now there (`bankZones[0]` frac 0.456,
widthM 548; inside = side +1). The engine paints the bank as a cosine window:
13.5° mid-arc, about 9–11° at the arc's quarter points. Left for later: the
`turns` list still splits Curve 12 into two apexes (T10 0.433 / T11 0.447) and
numbers the corners after it one low; the 18 m elevation hump peaks at 0.40,
not at Curve 7.

