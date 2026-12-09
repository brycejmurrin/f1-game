# Autódromo José Carlos Pace (Interlagos) — Visual Design Brief

**Theme:** `green` (São Paulo) · **Time:** DAY · **Render:** procedural colored boxes, no textures

## 1. Setting
A hilly urban motor-park in the Cidade Dutra district on the south side of São Paulo, hemmed in by sprawling Brazilian city. The Represa do Guarapiranga lake sits just beyond the infield, and the lap rolls constantly over undulating ground. Beyond the catch-fences: green wooded banks, colourful favela houses stacked up the hillsides, and a hazy ring of São Paulo high-rises on the horizon. Anti-clockwise, compact, intimate.

## 2. Atmosphere & palette
Variable tropical sky — bright sun one moment, brooding grey cloud and rain the next. Lush greens, warm concrete, and bursts of favela colour. Apply a soft low fog for a humid, moody depth on the skyline.
- Sky: `[0.55, 0.68, 0.80]` hazy blue-grey (allow darkening for storm mood)
- Tarmac: `[0.30, 0.31, 0.33]` bumpy grey asphalt
- Grass/banks: `[0.28, 0.50, 0.24]` vivid tropical green
- Lake: `[0.22, 0.42, 0.50]` muddy blue-green
- Favela blocks: scattered saturated boxes — `[0.85,0.35,0.30]`, `[0.95,0.78,0.25]`, `[0.30,0.55,0.80]`, `[0.90,0.90,0.85]`
- City high-rises: desaturated `[0.55,0.58,0.62]` haze-greyed
- Kerbs: red/white `[0.80,0.18,0.18]` + `[0.92,0.92,0.92]`

## 3. Elevation
Real Interlagos relief from the SRTM bake in `js/track/circuit-elevations.js`
(~40 m peak-to-trough, grade capped at 5.5%). Continuous rolling — not one
cosine hill with a dead-flat infield between Senna S and the climb home.
High point is the start/finish plateau; the lap plunges into the Senna S,
runs low through the infield / Reta Oposta, then climbs back from Junção.

## 4. Landmarks & surroundings by lap position
| s | Side | Dist | Landmark — box-modelling note |
|------|------|------|-------------------------------|
| 0.00 | L | close | Pit garages and control tower on the inside of the anticlockwise lap. The tower is a concrete slab with dark window bands and a mast. |
| 0.01–0.02 | R | mid | Main grandstand and crowd banks facing the pits, with yellow/green terraces |
| 0.05 | both | close | Senna S hero corridor — thick red/white kerbs each apex, tropical forest frame, packed yellow/green stands |
| 0.15 | L | far | Favela hillside — fewer taller colourful house rows climbing a green slope (clear SP silhouette) |
| 0.25 | R | mid | Reta Oposta straight — open green banks, low advert-board boxes |
| 0.35 | L | far | Lago/Guarapiranga water — muddy blue-green plane beyond the trees |
| 0.45 | both | mid | Descida do Lago — downhill left-handers, grass run-off boxes, gravel tan trap |
| 0.60 | R | far | São Paulo high-rise skyline — row of tall haze-grey slab boxes on horizon |
| 0.70 | L | mid | Ferradura / infield esses — green banks, tyre-wall boxes (dark grey stacks) |
| 0.7414 | L | close | Junção (T12) — tight uphill left with kerbs at the start of the climb |
| 0.82–0.92 | both | mid | Later climb toward the line via Subida dos Boxes, with banked retaining slabs and the pit wall |

## 5. Track features
- Anti-clockwise direction — most corners turn left.
- Signature **Senna S**: a downhill left-right-left where each apex differs in radius and camber.
- Cambered/banked corners and the long climbing final straight; constant undulation throughout.
- Aggressive red-and-white kerbs at the S, Junção, and chicane-like apexes.
- Bumpy, old-surface tarmac feel — keep the ground subtly uneven.

## 6. Modelling notes
- Make the **downhill plunge into the Senna S** and the **uphill banked drag to the line** the two defining elevation beats — exaggerate the ramp.
- Pack yellow/green Brazilian crowd on Curva 1 stands; thick red/white kerbs + tropical forest frame the Senna S corridor.
- Cluster fewer, taller favela cubes up a green hillside as the instant São Paulo signifier.
- Ring the horizon with desaturated haze-grey high-rise slabs to read as a big-city park, not open countryside.
- Use a muddy blue-green lake plane beyond the trees on the lake side of the infield.
- Lean on vivid tropical-green bank boxes everywhere to contrast the grey tarmac and city haze.
- Keep the pit/control tower a tall distinctive slab with stacked window bands — the circuit's most recognisable built structure.

## Research pass — findings (not yet built)

- **The favelas lap right up to the boundary walls.** This is the single most
  characteristic thing about Interlagos' setting and the hardest to fake with
  generic city dressing: dense, small-footprint, irregular brick-and-render
  houses stacked up the hillsides in unplanned terraces, flat roofs, exposed
  red blockwork, water tanks and satellite dishes on top — pressed hard against
  the circuit perimeter rather than set back behind a landscaped buffer.
- The circuit sits in the Interlagos district — the name means "between lakes"
  — **between the Guarapiranga and Billings reservoirs**. Open water on the
  horizon is correct here.
- São Paulo's high-rise sprawl belongs on the far horizon behind the favela
  hillsides, not immediately trackside.


## Outcome

The favelas were already modelled, and modelled well — stacked houses climbing
a slope, flat *laje* roofs, occasional upper rooms, rooftop water tanks, alley
gaps. Two authenticity gaps remained:

- **Every house was painted.** The palette was twelve saturated colours and
  nothing else, and a hillside where every house is painted is the one thing
  that reads as a film set rather than São Paulo. In reality a house gets
  rendered and painted when its owner can afford it. Now ~46 % raw red-brown
  ceramic **blockwork**, ~14 % bare grey **screed**, the rest painted — with
  the painted ones reading as punctuation against the raw. An upper storey
  rolls its finish *separately* from the floor below, which is what happens
  when a family adds a room years later and never paints it.
- **Rooftop detail.** Satellite dishes (~38 % of roofs) and, on raw houses
  only, exposed **rebar stubs** on the unfinished slab — the *laje* left ready
  for a storey that may never come.

## DETAIL pass (2026-10-05)

Contact-sheet residuals after #963 (lake on terrain):

- Closed solid `addBox` favela / skyline cores (no `kind:"jenga"` / no shared
  `backdrop` isBld towers — open-face fix stays with the city.js agent).
- Favela hillside densified (extra patches + denser alleys).
- Guarapiranga shore boardwalk + pier (`interlagos-guarapiranga-shore`) and
  denser shoreline palms/trees.
- Senna S / Arquibancadas yellow–green livery, pit BR GP fascia, crowd cubes
  on main tribuna and Curva 1 banks.
