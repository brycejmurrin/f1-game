# Bahrain International Circuit — Visual Design Brief

**Location:** Sakhir, Bahrain · **Setting:** NIGHT race, desert theme · 5.412 km, 15 corners, clockwise.

## 1. Setting
The circuit sits in the open Sakhir desert south of Manama — flat, exposed sand and scrub, no city skyline. The complex is an isolated island of asphalt and concrete ringed by gravel run-offs, with sculpted artificial dunes and sparse desert planting separating the track from the bare sand beyond. The defining built feature is the **Sakhir Tower**, a ~10-storey building wrapped full-height in video LEDs, standing over the Turn 1 braking zone — not the paddock.

**Two research facts that change how the surroundings should be modelled:**

- **The ground is rock, not sand sea.** Tilke chose Sakhir partly because it offered *some* elevation, and levelling it meant blasting ~2,000 tonnes of rock — crushed on site, because moving it would have wrecked the local road network. Sakhir is rocky desert pavement over a limestone shelf. Dressing the lap purely in soft dune mounds gives the horizon no hard edge; low flat-topped **limestone ledges** (bright sunlit cap, darker shadowed face, scree skirt at the foot) are what the real ground does between the dunes. Blown sand around the track is held down with a sprayed **adhesive crust**, so the apron ringing the circuit reads darker and harder than open desert.
- **BIC is a complex, not a circuit.** Six tracks share the site: the Grand Prix layout, the Outer, Endurance and Paddock circuits, the "Oasis" Inner circuit (its own pit lane and paddock, used by the F2/Porsche support fields), a flat oval, and a **1.2 km drag strip**. The drag strip is the one that matters visually — it lies parallel to the pit straight out past the paddock, and from the main straight it is the only built thing on that side. Model it with its twin prepped lanes (rubbered dark toward the start line), guard walls, low bleachers at the *launch* end, a starter/timing box, and the **Christmas tree** light stack — two pre-stage ambers, three staged ambers, green over red, per lane. At night it is unmistakable.

Other named specifics: **Turn 1 is officially the Michael Schumacher corner** (renamed 2014). Capacity ~70,000. Track surface is graywacke shipped from Bayston Hill quarry, Shropshire — the same aggregate as Yas Marina. Tilke placed deliberate emphasis on **local Gulf architecture** in the buildings and grandstands (barjeel wind-towers, arabesque marquees — both already modelled).

## 2. Atmosphere & palette
Black night sky lit by banks of white floodlights; the track reads as bright grey asphalt against warm sand under cool artificial light. Palette suggestions:
- Sky / horizon: deep indigo-black `[0.04, 0.05, 0.10]`
- Sand / desert ground: warm tan `[0.62, 0.50, 0.34]`, dune highlights `[0.74, 0.62, 0.44]`
- Asphalt: `[0.18, 0.18, 0.20]`
- Floodlight pools / lit concrete: `[0.90, 0.90, 0.85]`
- Kerbs: red `[0.85, 0.15, 0.15]` / white `[0.95, 0.95, 0.95]`
Fog: thin warm dust haze low to the ground, mild — preserves long-straight visibility but softens far dunes.

## 3. Elevation
The built lap spans 16.3 m, in two hills on low ground. Positions here are racing-lap fractions, not the table's scenery frame. The pit straight is level; the road climbs through T4 to the high point, +16.1 m at s≈0.279, then falls about 15 m through T5–T8 to s≈0.41. A short **rise into Turns 9–10** (+5.4 m at s≈0.46) follows. The second hill climbs from T11 to +15.5 m at s≈0.736 (T13) and falls back to the pit straight, with the low point (-0.1 m) at s≈0.975.

## 4. Landmarks & surroundings by lap position
**Frame:** the `s` column below is the SCENERY frame (`sceneryStartFrac: 0.2250`),
not the racing lap. Since 2026-10-04 the start line is the real pit straight
(`startFrac: 0`), which sits at s ≈ 0.730 in this frame (real T1 apex 0.8335).
The pit buildings, pit wall, start gantry, main and Victory-approach grandstands,
paddock hospitality/broadcast compound, Sakhir Tower, T1 grandstand and Schumacher
marker are keyed off `SF`/`T1F` in `js/circuits/scenery/bahrain.js` and now dress
that straight (pits RIGHT, main grandstand LEFT); rows below still at s 0.00–0.07
describe where they stood before. The drag strip (SF − 0.065 … SF + 0.055, RIGHT,
178 m — pit/paddock side, past the oasis grove; OSM way 271528378 ~175 m east
of the pit-lane axis) and the paddock palm grove (SF + 0.004 … + 0.028, RIGHT,
121–136 m — behind the hospitality kit, short of the strip) followed on
2026-10-05; both had stayed on the old diagonal. A same-day side check moved
the strip from LEFT (grandstand) to RIGHT after OSM/Esri confirmed the real
ribbon is east of the pit straight.

| s (0–1) | Side | Dist | Box-model description |
|--------|------|------|------------------------|
| 0.00 | R | close | Pit/control building: long low white box, ~12 m, glass-grey top stripe |
| 0.00 | L | close | **Main tribuna** (`bahrain-main-tribuna`): closed cream shell, blue/slate seat rake, roof canopy + end walls (DETAIL 2026-10-05 — replaces grey placeholder bars) |
| SF+0.008 | R | mid | **Race-control tower** (`bahrain-control-tower`): cream shaft + cool glass cab + beacon |
| 0.05 | L | far | **Sakhir Tower**: ~10-storey shaft over the Turn 1 braking zone, wrapped full-height in bright LED video bands, flat capped roofline (no sail canopy) |
| 0.05 | R | mid | **Turn 1 Grandstand**: covered single-tier cream shell with blue seating (~72 m), truss roof — outside of the Michael Schumacher Corner overtaking zone |
| 0.048 | L | mid | **Schumacher Corner marker**: trackside board naming T1 (renamed 2014); design of the real plaque is UNCERTAIN — naming only |
| 0.18 | R | mid | **University Grandstand** (`bahrain-university-grandstand`): three cream slabs + blue seat rake + cantilever canopy |
| 0.52 | R | mid | **Beyon (ex-Batelco)** covered single-tier stand (`bahrain-beyon-grandstand`) on the infield of the T9–10 DRS straight + opposite light bank / TV wall (oversteer48 / bahrain.gp; lean mesh — full `grandstandEx` exceeds props-tris) |
| 0.97 | R | mid | Victory-approach stand: covered seating (~48 m) near final corner / pit entry |
| 0.20 | both | mid | Floodlight masts: tall dual-arm cool-white poles + lens banks, **~36–42 m** |
| 0.30 | L | far | Sculpted dunes: low rounded tan wedges, 3–6 m |
| 0.42 | R | mid | Turn 8 hairpin grandstand: low grey arc, ~12 m |
| 0.50 | both | far | Open desert sand flats, near-ground tan plane (sparse dry scrub — no oasis planting) |
| 0.62 | L | far | Marshal/timing huts: small white cubes, ~4 m |
| 0.80 | R | mid | Back-straight catch-fence + tall flood ring |
| SF−0.04–SF | R | close | Pit entry wall + garage roofline returning to start |
| 0.665–0.785 | R | very far (~178 m) | **Drag strip**: twin prepped lanes parallel to the pit straight on the paddock/east side, darkening toward the start line; guard walls, centre stripe, launch-end bleachers, starter box, and the **Christmas tree** light stack (2 pre-stage + 3 staged ambers, green, red — per lane). Its own 28 m flood masts |
| 0.135 / 0.225 / 0.345 / 0.475 / 0.605 / 0.705 / 0.845 | alternating | far (74–96 m) | **Limestone shelves**: low stepped flat-topped ledges, bright sunlit cap over a darker face, scree skirt at the foot — the rocky pavement the circuit was blasted out of. Sparse, so the dune bands keep the skyline |

## 5. Track features
Signature corners: **Turn 1** right-hand hairpin (heavy braking, prime overtake), **Turn 4** right hairpin after the Turn 3 kink/DRS, the flowing **Turns 5-6-7 sweep**, **Turn 8** right hairpin, and the technical **Turns 9-10** left-hand sequence. T10 is downhill and off-camber. Wide asphalt with generous gravel/asphalt run-off; bold red-white sawtooth kerbs at every apex and exit.

### GP-layout numbering and source limits

The [Formula 1 2025 Bahrain guide and numbered map](https://www.formula1.com/en/racing/2025/bahrain)
(11–13 April 2025 event; consulted 19 October 2026) identify the 5.412 km GP
layout: T5/6/7 are left/right/left, T8 is the right hairpin, T9/10 are lefts,
and T14/15 are the final two rights. The circuit definition's `turns` table
matches those physical bends in the built trace, in racing arc fractions.
It must not be rotated by `_sceneryShift`. These markers drive numbered corner
boards as well as agent descriptions; fifteen entries alone do not establish
correct numbering.

The guide explicitly describes T10 as downhill and **off-camber**. The earlier
3–4° positive-camber suggestions were unmeasured artistic suggestions, not
survey evidence. They should not be used
to certify the current banking profile. Likewise the heights in §3
are read off the built centreline, not surveyed. Correcting numbering
does not certify banking, elevation, absolute length, sector timing loops or
start-line position; those require separate evidence.

## 6. Modelling notes
- Light from above: bake bright top faces / floodlit pools so night track reads against black sky.
- **Sakhir Tower** = ~10-storey shaft wrapped full-height in bright LED video bands, flat capped roofline (no sail canopy) — single hero over the Turn 1 braking zone, not the start/finish straight.
- Surround with warm tan sand and rounded dune wedges; keep desert **sparse** (dry scrub/rocks only — no green palm oasis or gateway clutter).
- Repeat tall cool-white floodlight masts (~36–42 m) around the lap for night-race drama.
- Grandstands = stepped cream slabs with darker/blue seating faces; vary height to distinguish main vs minor stands.
- Saturated red/white kerb boxes at apexes give the strongest "this is Bahrain" colour pop against grey asphalt.
