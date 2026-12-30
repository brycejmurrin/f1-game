# Circuit de Monaco — Visual Design Brief

**Theme:** `street_day` (Mediterranean) · **Time:** DAY · **Render:** procedural colored boxes, no textures

## 1. Setting
A street circuit threaded through the principality of Monte Carlo on the French Riviera. The track hugs a steep coastal hillside that drops to a deep-blue Mediterranean harbour packed with super-yachts. Dense pastel apartment blocks, hotels, and the ornate Casino rise in tiers up the rock; there is no run-off — barriers sit inches from the racing line. Palm trees, marina railings, and grandstands line the streets.

## 2. Atmosphere & palette
Clear, bright midday sun, sharp shadows, warm Riviera glow. Minimal fog — just a faint haze over the harbour for depth.
- Sky: `[0.45, 0.68, 0.92]` clear blue
- Tarmac: `[0.32, 0.33, 0.35]` clean street asphalt
- Sea/harbour: `[0.10, 0.34, 0.55]` deep Mediterranean blue
- Buildings: warm pastels — cream `[0.92, 0.86, 0.72]`, terracotta `[0.80, 0.45, 0.32]`, ochre `[0.85, 0.70, 0.45]`
- Greenery (palms/planters): `[0.25, 0.45, 0.22]`
- Armco/barriers: galvanized grey `[0.70, 0.72, 0.74]`

## 3. Elevation
~41 m total change. Racing-lap fractions of THIS centreline (`def.turns`): the
line and **Sainte Devote** (T1, 0.067) sit at harbour level; a strong climb up
**Beau Rivage** to the crest at **Massenet / Casino Square** (T3–T4, 0.21–0.27,
~+38 m); the descent down **Mirabeau** and the **Fairmont hairpin** (T5–T7,
0.34–0.41) to **Portier** (T8, 0.434, ~+5 m); the tunnel; down to the **harbour
chicane** (T10–T11, 0.632–0.641, ~-1 m) and **Tabac** (T12, 0.717); the low point
at the pool (s≈0.80, ~-3 m); harbour level past Rascasse back to the line.

## 4. Landmarks & surroundings by lap position
| s | Side | Dist | Landmark — box-modelling note |
|------|------|-------|-------------------------------|
| 0.03 | R | close | Pit wall & start grandstand — long low grey box w/ thin railing boxes |
| 0.05 | R | mid | Sainte Devote chapel — small cream box, dark pitched-roof cap |
| 0.10 | both | close | Beau Rivage pastel street canyon — sparse cream/ochre boxes gap 2–4 m (not dense cityFront) |
| 0.185 | L | close | **Massenet statue** — Turn 3's namesake. Bronze seated composer on a stepped stone plinth in the Casino gardens |
| 0.20 | L | close | Casino de Monte-Carlo — ornate cream box w/ green-tinted roof boxes |
| 0.21 | R | close | Hôtel de Paris — Casino Square twin, cream mass + ochre mansard opposite Casino |
| 0.22 | both | close | Casino Square — high-point plaza, low planter boxes, grey kerbs |
| 0.228 | R | close | **Café de Paris** — the square's THIRD side. Lower and longer than either hotel: belle-époque pavilion under a glazed barrel roof, ochre cornice, and a terrace of red/white striped awning bays with parasols right up against the barrier |
| 0.40 | R | close | Fairmont hairpin hotel — tall pale block wrapping the tight bend |
| 0.55 | both | close | Tunnel — dark grey box roof + side walls enclosing the track |
| 0.65 | L | mid | Harbour & yachts — deep-blue water plane + white deck-stacked boxes, thin mast boxes |
| 0.72–0.82 | R | close | Tabac–pool inland pastel façade row — cream/terracotta slabs facing marina |
| 0.80 | L | close | Swimming Pool section — turquoise `[0.20,0.60,0.65]` rectangle, white pool-edge boxes |
| 0.90 | R | close | Rascasse / paddock buildings — low cream sheds, marina railing |
| all | both | close | Armco barriers — continuous thin grey boxes lining both sides |

## 5. Track features
- Uphill drag from Sainte Devote to Casino Square is the defining climb — exaggerate the ramp.
- The tunnel: dark enclosed box, then sudden bright emergence onto the harbourfront.
- Extremely tight barriers everywhere — boxes nearly touching the asphalt edge define the claustrophobic feel.
- Low red/white kerbs at chicanes and the hairpin; otherwise minimal kerbing, flat street surface.

## 6. Modelling notes
- Lean on tiered pastel building boxes climbing the hillside to read instantly as Monte Carlo.
- Make the deep-blue harbour plane + clustered white yacht boxes the signature visual on the back half.
- Continuous grey Armco boxes on both sides sell the "no margin" street-circuit identity.
- Use the dark tunnel box as a dramatic light/dark beat mid-lap.
- Keep tarmac clean grey and ground flat except for the Sainte Devote→Casino ramp and the descent to the tunnel.
- Turquoise pool rectangle and green palm/planter boxes add Riviera colour accents.

## 7. Corner names — what each one is actually named after

Research pass (F1.com's corner-naming piece, Wikipedia). Monaco's corner names
are almost all *objects that are still there*, which makes them a scenery
checklist rather than trivia:

| Corner | Named after | Modelled? |
|---|---|---|
| T1 Sainte Dévote | The small chapel to Monaco's patron saint, hidden behind the barriers | yes |
| T2 Beau Rivage | "Beautiful shore" — the uphill run along the coastline | n/a (geometry) |
| T3 Massenet | Jules Massenet, opera composer — **a statue of him stands by the corner** | yes (added) |
| T4 Casino Square | Casino de Monte-Carlo, opened 1865, and its fountains | yes |
| T5/T7 Mirabeau Sup./Inf. | The former Mirabeau Hotel, right of T7 — **now an apartment block** | yes (`monaco-mirabeau-apartments`) |
| T6 Hairpin | Was the *Station* Hairpin (a railway station stood there); then Loews, Grand Hotel, now **Fairmont** | yes (`monaco-fairmont-main` + wings) |
| T8 Portier | Le Portier, the residential quarter | n/a |
| T9 Tunnel | — | yes |
| T10/11 Nouvelle Chicane | Was Chicane du Port; rebuilt and renamed 1986 | yes |
| T12 Tabac | A tobacconist's shop nestled into the corner | yes (`monaco-tabac-shop`) |
| T13–16 Swimming Pool | **Stade Nautique Rainier III**, which the 1973 layout was rerouted around | yes |
| T18 La Rascasse | The bar over the barriers, named for a Mediterranean fish | yes |
| T19 Antony Noghès | Founder of the Monaco GP; also originated the chequered flag | n/a |

DETAIL pass 2026-10-05: Tabac shop (striped awning + fascia), Mirabeau
apartments (balcony rails + night glow), Fairmont hairpin hotel as closed
`monaco-fairmont-*` modelGroups with balcony rails, harbour quay steps /
shore lip / bollard densify (local only — no shared water core), S/F +
Rascasse fence banners, harbour-side paddock motorhomes, quay night glow.

## Turn numbers (2026-11-11, #5316 leftovers)

Source: F1 live-timing circuit corner markers (`https://api.multiviewer.app/api/v1/circuits/22/2026`, the data FastF1 `get_circuit_info()` reads), fitted onto the built centreline by `tools/track/official-corners.cjs` (rms 5.6 m), checked against the FIA 2026 event circuit map (19 turns: Ste Dévote, Beau Rivage, Massenet, Casino, Mirabeau Haute, Grand Hotel hairpin, Mirabeau Bas, Portier, tunnel, Nouvelle chicane (T10-T11), Tabac, Swimming Pool (T13-T16), T17, Rascasse, Anthony Noghès). Each `turns[k-1]` is the built curvature apex nearest official marker k (corner-frames: 0 turn offenders), except T3: it stays on Massenet's FIRST apex (0.2135), 68 m before the apex nearest its marker (0.2341), because the Massenet bank zone is keyed `{turn: 3}` and moving it there slowed the driven lap 9 % at PACE 1.34 (`quali-pace-parity-vm`).

Old list drifted from Casino on (Casino was def T6, the tunnel T9 had no entry, the chicane was def T12). Mirabeau bank zone re-keyed turn 7 -> 5; the Massenet zone keyed turn 3 still builds on Massenet's first apex, where it always stood. Open: the FIA marker for T17 sits on a gentle left kink (0.8459) while the tight right at 0.8797 (T18) is where the Rascasse bar and bank stand; left as built, needs a look at the FIA PDF.
