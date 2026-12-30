# Monza — Autodromo Nazionale Monza (Italy)

**Game setting:** DAY · green theme (royal park). This is a scenery research and
modelling brief. The current game combines procedural meshes with baked models
and PBR material textures; the box descriptions below describe landmark massing,
not a texture-free renderer contract. Objects use lap fraction `s` (0.0 at
start/finish, increasing in racing direction), Left/Right side, lateral distance
and tinted `[r,g,b]` 0–1. Consume fraction positions through the scenery API so
track shifting and reversal remain correct.

## Accuracy references and layout limits

The [2025 FIA Italian GP event documents](https://www.fia.com/news/f1-2025-italian-grand-prix-preview)
place the first sector line 233 m before Turn 4 and the second 215 m before
Turn 8. Measure these offsets on the built racing arc, using the curated turn
anchors; a raw path-length denominator is not the rendered spline length.
Driving Coach sector mastery keys include the split pair, keeping scores for
different timing boundaries separate. Legacy sector scores remain stored but
have no known boundary pair; full-lap and other drill records keep their keys.

The FIA's [2024 Italian GP preview](https://www.fia.com/news/f1-2024-italian-grand-prix-preview)
describes a 2.5 m gravel strip outside Turn 2 and a 2.5 m strip beside Turns
4–5, separated from the asphalt by 1 m. These support bounded visual runoff
margins; scenery gravel alone does not change driving traction or collision.

The old banking crossing is at Serraglio, between the Lesmos and Ascari. The
existing .70–.76 flyover row above is an unverified legacy authoring position,
not a surveyed anchor. Do not relocate it until an aerial/map crossing is
registered against the actual trace. The current road width and spline scale
also need independent measured registration before adjustment.

### Road banking at Curva Grande, Lesmo 1 and Parabolica

Registering the centreline to the [2025 FIA circuit map](https://www.fia.com/system/files/decision-document/2025_monza_event_-_circuit_map_-_monza_2025_0.pdf)
puts the T3 label near lap fraction 0.191. The game now marks T3 at the
nearby curvature feature at 0.1918. The old 0.1288 marker sat on the shorter
right kink after Rettifilo. The [circuit operator](https://www.monzanet.it/en/circuit/)
describes Biassono as a wide, approximately 300 m radius right-hander and
Parabolica as a long turn whose radius opens on exit.

The table measures the built road at stations where the absolute crossfall
exceeds 0.1°. The crossfall angles are existing game tuning values. The FIA
map and operator's guide establish the corner locations and shapes.

| Curve | Previous banked span | Current banked span | Built placement |
|---|---:|---:|---|
| Curva Grande (T3) | 839–1,050 m | 1,003–1,214 m | Peak of 3° on the sweep |
| Lesmo 1 (T6) | 2,150–2,275 m | 2,096–2,249 m | Crossfall of 3.3° and 3.5° at the two curvature peaks |
| Parabolica (T11) | 4,617–4,882 m | 4,713–4,978 m | Peak of 4° at T11, with 2.1° still present at 4,917 m |

## 1. Setting
The "Temple of Speed," opened 1922, set inside the **Royal Villa park of Monza** — Europe's largest walled park (~688 ha) just north of Milan. Track threads through dense woodland of **umbrella pines** and tall deciduous trees, past the neoclassical **Villa Reale**, ornamental lakes, and the crumbling old banked oval (Sopraelevata).

## 2. Atmosphere & palette
Bright Italian summer sky, warm low-downforce speed haze. Predominantly green: canopy `[0.18,0.45,0.20]`, shaded pine `[0.10,0.30,0.14]`, sunlit grass verge `[0.40,0.62,0.28]`. Sky `[0.55,0.74,0.95]`, gravel traps pale tan `[0.78,0.70,0.52]`. Light, low morning **fog** drifting between trees (especially Roggia, shaded under bridge/trees) — thin and dissipating, not heavy.

## 3. Elevation
Fairly **flat** throughout. Only minor undulations: the built lap spans 12.4 m on grades of about 2% or less. It rises steadily from the line through Variante della Roggia (T4–T5, s 0.306–0.312) to the high point just before Lesmo 1 (s≈0.337), falls through the Lesmos (s 0.369 and 0.432) to the Serraglio dip before Ascari (s≈0.60), and reaches its low point after Parabolica (s≈0.897).

## 4. Landmarks & surroundings by lap position
| s | Side | Distance | Box-modelling description |
|------|------|----------|---------------------------|
| 0.00 | L | near | **Tribuna Centrale** main grandstand: stepped stack of long grey-blue boxes `[0.55,0.58,0.62]`, red trim row |
| 0.00 | R | near | Pit wall + **podium tower** as tall slim white box `[0.90,0.90,0.88]` with red cap |
| 0.096 | L+R | near | **Variante del Rettifilo** (T1–T2, 0.096–0.102) chicane: red/white kerb punctuation both sides, gravel trap |
| 0.192 | L+R | mid | Dense **Curva Grande** (T3) pine wall both sides, dark-green corridor |
| 0.306 | L+R | near | **Variante della Roggia** (T4–T5, 0.306–0.312) chicane under tree shade; red/white kerbs, fog band |
| 0.369 / 0.432 | R | mid | **Lesmo 1 & 2** (T6 and T7) curves hugging woodland; tight tree boxes |
| 0.40 | R | far | **Park lake** (Villa Reale pond): flat reflective blue slab `[0.30,0.50,0.70]` |
| 0.55 | L | far | Old **Sopraelevata** banking ruin: tilted grey concrete ramp boxes `[0.62,0.60,0.58]`, moss-green `[0.35,0.45,0.30]` |
| 0.618–0.650 | L+R | near | **Variante Ascari** (T8–T10) chicane: red/white kerb punctuation, gravel run-offs |
| 0.62 | R | far | Glimpse of **Villa Reale**: cream neoclassical box block `[0.86,0.80,0.66]` |
| 0.70–0.76 | — | over | **Ascari Sopraelevata flyover**: tilted concrete bridge over the racing line (cars pass under), weathered grey + moss wings |
| 0.839 | L | near | **Parabolica / Curva Alboreto** (T11): long sweeping kerb arc, wide gravel slab outside |
| 0.96 | R | far | Distant **Milan skyline** silhouette: faint grey box towers on horizon `[0.62,0.66,0.72]` |

## 5. Track features
- Three long **straights** (start/finish, Curva Grande approach, back straight) — top-speed corridors.
- Three heavy-braking **chicanes** (Rettifilo, Roggia, Ascari) with aggressive sausage **kerbs**.
- Long fast **Curva Grande** and the iconic constant-radius **Parabolica** onto the main straight.
- Wide gravel run-offs; classic red/white kerbs everywhere.

## 6. Modelling notes
- Make green dominate: thick continuous pine/tree box walls lining nearly the whole lap sell the enclosed-park feel.
- Keep terrain flat — character comes from speed and tree corridors, not hills.
- Punctuate straights with bright red/white kerb boxes at each chicane for rhythm.
- One reflective blue lake slab + cream Villa box are enough to evoke the royal grounds.
- Tilted grey ramp boxes for the Sopraelevata ruin read instantly as the historic banking.
- Tribuna Centrale + slim podium tower frame the start/finish; thin drifting fog boxes add mood near shaded corners.

## 7. Research pass — the walled estate

Monza already had the pines, the Villa Reale, the Sopraelevata ruin, the park
lake and the Milan skyline. The thing it was missing is what makes those a
**park** rather than a forest: Monza sits inside the largest **walled** estate
in Europe (~688 ha), ringed by a continuous 19th-century brick boundary wall
with regular piers — the *Muro del Serraglio*. Without it the outfield read as
open countryside.

Modelling notes:
- Run it in **three arcs** behind the treeline (gap 62–78 m), not lap-wide. The
  wall should be something you catch *through* the pines, not a fence around
  the racing.
- **Brick-warm**, deliberately, so it separates from the grey concrete of the
  Sopraelevata ruin — the other long low mass out there.
- Panel heights vary slightly (2.5–2.85 m) with a stone cap and a pier every
  fourth panel: this is 19th-century brickwork on undulating ground, not a
  precast barrier.
- One monumental **gateway** (s≈0.172, L): stone piers, capped lintel blocks,
  and a pair of ironwork leaves standing open.
