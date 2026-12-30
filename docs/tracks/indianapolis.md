# Indianapolis Motor Speedway (road course) — Visual Design Brief

**Setting:** DAY, modern theme (the Speedway infield, Indiana). ~4.08 km as built (the 2008-13 modified Grand Prix course; F1 2000-07 ran 4.192 km), 13 turns, clockwise.

> This is the **F1 road course** — the infield section joined to the oval's front straight and banked Turn 1, run **CLOCKWISE**, the opposite direction to the Indianapolis 500. Nothing here should imply an oval lap.

## 1. Setting
Two completely different worlds in one lap. The oval portion is a walled bowl: a **continuous two- and three-tier wall of grandstand** running the whole front straight and both oval turns, enclosing the track like a stadium — nothing else on the calendar looks remotely like it — with the **Pagoda** control tower over the start line and the preserved **yard of bricks** at the line itself. Then the circuit turns into the infield and becomes an ordinary flat, grassy, open road course with temporary furniture. The site was graded level on Indiana farmland in 1909 and is deliberately, famously flat.

## 2. Atmosphere & palette
Flat Midwestern summer: high hazy sun, humid near-white horizon, no relief anywhere.
- Sky: zenith `[0.28, 0.48, 0.76]`, horizon `[0.84, 0.84, 0.80]`; sun `[1.0, 0.96, 0.84]`
- Fog `[0.82, 0.82, 0.80]`; grass `[0.24, 0.44, 0.20]`
- Concrete `[0.74, 0.73, 0.70]`; infield trees `[0.22, 0.44, 0.20]` / `[0.16, 0.36, 0.17]`
- **Bucket seat bands**: blue `[0.30, 0.42, 0.66]`, white `[0.86, 0.86, 0.84]`, red `[0.72, 0.20, 0.18]` — what makes an empty Speedway stand read as a Speedway stand
- Yard of bricks: alternating warm brick tones across the full track width
- Gravel `[0.66, 0.62, 0.50]`

## 3. Elevation
Essentially none. This is the flattest circuit in the game and that is a design decision, not an omission.
- s≈0.40: +1.8 m.
- s≈0.68: −1.5 m.
- Vary ground-box tops by ≤1 unit; the only vertical interest comes from the 9.2° banking at oval Turn 1 and from the grandstand wall itself.

## 4. Landmarks & surroundings by lap position
The F1 lap runs the oval clockwise, so the infield (pits, Pagoda, Gasoline Alley) is on the
driver's RIGHT and the outer wall and stands are on the LEFT.

| s | Side | Distance | Box description |
|------|------|----------|-----------------|
| 0.86–0.22 | L | near | **THE GRANDSTAND WALL**: unbroken two- and three-tier seating running the oval portion, banded blue/white/red. SF stretch owned by `indy-main-stands` |
| ≈0.00 | L | near | **`indy-main-stands`**: continuous Paddock / Tower Terrace face opposite the Pagoda (required modelGroup) |
| 0.90–0.20 | R | near | Inner infield stands facing back across the front straight |
| 0.005 | R | near | **THE PAGODA**: closed solid core under five diminishing glazed tiers with modest eaves + IMS red crown ring (`indy-pagoda`) |
| 0.00 | — | on road | **THE YARD OF BRICKS**: two staggered brick rows across the full track width at the start/finish line |
| 0.030 | R | near | **Scoring pylon**: dark LED shaft with amber digit panels + amber crown (`indy-scoring-pylon`) |
| 0.955 | R | near | **Pit stalls**: open-fronted boxes under one long flat roof with closed END walls (`indy-pit-stalls`) |
| 0.805 | R | far | **IMS Museum** campus (`indy-museum`) + asphalt parking lots |
| 0.47–0.63 | L | far | Brickyard Crossing golf fairways/ponds on the back-stretch infield |
| 0.92–0.98 | R | far | Gasoline Alley garage sheds + paddock motorhomes |
| 0.81–0.91 | — | — | **F1 Turn 13** uses oval Turn 1 in reverse. The model peaks at 9.2° around 0.86 and tapers into the short chute and front straight. |
| 0.86–0.22 | L | near | Continuous white concrete **retaining wall** along the whole oval section — a solid barrier, not armco |
| 0.84–0.99 | L | far | Tall lattice **light towers** ringing the oval, tallest things for miles |
| 0.24–0.70 | both | — | The infield: half-width drops to 6.4 m, world changes completely — low, open, grassy |
| 0.300 | L | near | Infield gravel apron, red tyre wall and scaffold stand outside the right-hander |
| 0.500 | L | near | Infield gravel + blue tyre wall; scaffold stand on R |
| 0.660 | R | near | Infield gravel apron; aluminium stand on L at 0.680 |
| 0.30–0.70 | both | mid | Sparse ornamental tree clumps only — the golf course and service roads occupy the middle |
| — | ring | far | Flat Indiana: a low treeline and the Speedway's own light towers are the whole horizon. No hills at all |

## 5. Track features
- At the end of the front straight, F1 Turn 1 turns right into the narrower infield.
- Barriers change character: solid concrete on the oval, ordinary armco in the infield. Show the contrast.
- Slow, tight, low-grip infield sequence with heavy braking zones and modest kerbs.
- After the short chute, the final right sweeps onto the front straight. IMS lists the oval turns at 9°12′ and the straights at 0°. [2007 IMS media guide](https://doctorindy.com/wp-content/uploads/2019/06/2007_indy500_media_guide.pdf)

## 6. Modelling notes
- Build the grandstand as ONE continuous wall, not a row of stands. Any daylight between segments and the Speedway stops being a Speedway.
- Band the seating blue/white/red; an unbanded grey terrace reads as generic even when it is the right shape.
- The Pagoda must be a stack of DIMINISHING tiers with overhanging eaves and a glass band per tier — the profile is the recognition, not the size.
- Pit boxes are open stalls under one flat roof, not enclosed garage bays. Every road course has the latter; this one never did.
- Keep the ground plane dead level. Nothing grows inside the oval and there are no hills anywhere on the horizon — resist adding either.
- The yard of bricks is a tiny detail and the one every broadcast opens with. Lay it across the full width at the line.
- Ring the oval with tall lattice flood masts outside the stand bank — without them the Speedway reads as a grey terrace, not a stadium (restored after the #928 side rewrite dropped the ring).

## Research pass — sourced vs uncertain (wave 6)

### Sourced (built from)
- F1 USGP road course used the oval front stretch + infield, **clockwise**, 13 turns, ~2.605 mi / 4.192 km official. The repo trace is the **2008-13 modified Grand Prix course** (2.534 mi / 4.078 km, Wikipedia infobox), not the F1 layout: its vertices sit within ~1 m of the current OSM IMS raceway ways (OSM API, 2026-12-02), which carry the post-2008 infield (the F1 double hairpin off the Hulman Straight and the T9-T10 "Mickey Mouse" were reworked for 2008). It builds 4.073 km; `lengthKm` is 4.078 to match (#7920). — [IMS USGP history](https://www.indymotorspeedway.com/idx-usgp.html), [Wikipedia: IMS](https://en.wikipedia.org/wiki/Indianapolis_Motor_Speedway)
- **Pagoda** control tower on the front stretch at start/finish; current tower completed for 2000, pagoda-style with glass decks. — [First Super Speedway — Pagoda history](https://www.firstsuperspeedway.com/articles/ims-pagoda-history), [ESPN 2002 Pagoda feature](http://a.espncdn.com/rpm/irl/2002/0522/1385623.html)
- **Yard of Bricks** at the start/finish line.
- **Scoring pylon** south of Gasoline Alley entrance; current LED pylon ~92 ft tall (2014). — [IMS / PRI 2014](https://www.performanceracing.com/magazine/industry-news/07-23-2014/ims-introduces-new-high-tech-scoring-pylon), [WRTV history](https://www.wrtv.com/lifestyle/history/the-history-of-the-scoring-pylon-at-the-indianapolis-motor-speedway)
- Front-stretch **Paddock / Tower Terrace** grandstands opposite the Pagoda; Gasoline Alley suites / garage complex in the infield. — [IMS facility map PDF](https://www.indianapolismotorspeedway.com/~/media/ims/pdf/track-maps/ims_facilitymap.pdf)
- Road-course viewing: Stand H / South Vista / Pit Road Terrace; infield viewing hills. — [indymotorspeedway.com road-course seating](http://www.indymotorspeedway.com/500sit-f1.html)

### UNCERTAIN — do not state as fact
- Exact Pagoda storey count / tip height in metres for the in-game silhouette (sources disagree: “ten stories”, “199 ft with flagpole”, ESPN “160-foot”). Modelled as a recognisable diminishing-tier pagoda profile, **not** a measured height.
- Individual grandstand bay capacities and exact Stand H/J frac mapping — placed by oval/front-stretch sector only.
- Precise Gasoline Alley shed count / door numbering — stylised rows, not a bay inventory.
