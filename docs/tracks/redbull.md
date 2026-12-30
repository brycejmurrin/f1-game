# Circuit Red Bull Ring — Visual Design Brief

**Setting:** DAY, green theme (Styrian alps). ~4.32 km, 10 turns, clockwise. ~65 m elevation change.

## 1. Setting
A short, punchy circuit cut into the green hills of Spielberg, Styria, Austria — over 600 m above sea level, ringed by forested Alpine mountains (≈60% of Styria is forest). Compact loop of long straights and big climbs, with a dramatic alpine backdrop and the giant charging-bull statue watching over the valley.

## 2. Atmosphere & palette
Bright, clear alpine daylight, vivid summer-green hills against forested dark-green mountains and snow-flecked peaks on the far horizon. Optional low valley fog clinging to the bowl at dawn.
- Alpine sky: `[0.52, 0.70, 0.88]` (clean high-altitude blue)
- Vivid green hills (foreground): `[0.36, 0.62, 0.24]`
- Forested mountains (mid/far): `[0.18, 0.34, 0.20]`, hazed: `[0.40, 0.52, 0.46]`
- Distant peaks: `[0.62, 0.68, 0.70]` (grey-blue, snow flecks white)
- Tarmac: `[0.27, 0.28, 0.30]`; green meadow run-off: `[0.32, 0.52, 0.24]` (ATM.alpineGreen sky + lush grass)
- Kerbs: red `[0.80, 0.14, 0.14]` / white `[0.90, 0.90, 0.90]`
- Red Bull brand red/navy: `[0.82, 0.10, 0.16]` / `[0.10, 0.14, 0.40]`

## 3. Elevation
Real Styrian bowl from the SRTM bake in `js/track/circuit-elevations.js`
(~64 m peak-to-trough: the line is the low point and the crest is at s≈0.322,
just past T3; steepest grade about 11%). Continuous climb and descent —
not three cosine bumps with flat shelves between them.
- Launch uphill into Turn 1 (Niki Lauda); crest near Remus / Turn 3.
- Long descent through Schlossgold and the downhill sweepers.
- Undulating final sector back into the stadium / start straight.

## 4. Landmarks & surroundings by lap position
| s | Side | Distance | Box description |
|------|------|----------|-----------------|
| 0.00 | R | near | The Wing (pit building): long low white slab box, thin floating roof-blade box on slim pillars |
| 0.00 | L | mid | Start-Ziel grandstand: tall tiered slab box, red Red Bull-tint banner strip on top |
| 0.05 | R | near | Pit-straight scoreboard / light gantry: tall thin pole-box with wide flat screen-box across the track |
| 0.096 | R | mid | **Steiermark / Niki Lauda Kurve stand** (`redbull-lauda-kurve-stand`): uncovered multi-tier just past T1 apex (outside), navy/red fascia, no roof |
| 0.10 | L | far | Charging-bull statue (`redbull-bull-plaza`): dark bull under white arch on green hillside (Yellow zone / near Mitte) |
| 0.125+ | R | mid | Red Bull climb stands: long permanent tribune after T1 exit toward Remus |
| 0.18 | both | far | Forested Alpine mountains: stacked dark-green box ridges climbing the horizon |
| 0.22 | R | near–mid | Remus crest amphitheatre: tiered stands + green hillside ski-jump ramp |
| 0.30 | both | mid | T3–T4 spectator amphitheatre: stacked green hillside mounds + pines on rim |
| 0.34 | L | near–mid | Schlossgold amphitheatre bank + green runoff apron |
| 0.45 | both | mid | Pine forest: dense clusters of tall narrow dark-green cone/box trees lining the descent |
| 0.55 | R | far | Snow-flecked far peaks: low grey-blue box band, white-tint caps, haze-faded |
| 0.70 | L | mid | Branded grandstand: tiered box, navy + red Red Bull-tint seat blocks |
| 0.85 | both | near | Green run-off aprons: flat green-tint box pans, marshal pole-boxes |
| 0.95 | R | near | Stadium grandstand bowl: tall wrapping tiered box hugging the final corner |

## 5. Track features
- Steep gradients — exaggerate the climb to T1/T3 and the long drop after.
- Fast uphill corners (T1, T3) taken at speed despite the gradient.
- Heavy braking zones into T1, T3, and T4 — wide run-off, big kerbs.
- Bold red/white kerbs with sausage-kerb box bumps on apexes and exits.

## 6. Modelling notes
- Make elevation the hero: tilt and raise the ground boxes so the climb to T3 and the descent read clearly from the camera.
- Layer the horizon — vivid green foreground hills, dark-green forested mid-ridges, grey-blue snow-flecked peaks behind, each haze-faded further back.
- Plant the dark bull-under-arch box on a green hillside above the lower sector; keep it oversized and silhouette-readable.
- Tint grandstands and gantry banners Red Bull red/navy; concentrate stands at the start, T3 crest, and the final stadium bowl.
- Scatter tall narrow cone-boxes as pine forest along the descending mid-sector; add a long smooth-green ski-jump-style ramp box on one far hillside.
- Use green-tinted run-off pans rather than grey asphalt aprons to keep the alpine-green theme dominant.

## Research pass — wave 6 (sourced vs uncertain)

### Sourced (built)
- **10 corners**; T1 is the **Niki Lauda Kurve** (renamed 2019); T3 Schlossgold / Remus; T9 Jochen Rindt. — https://www.redbullring.com/de/events-tickets/formel-1/formel-1-circuit/ ; https://www.formula1.com/en/latest/article/turn-1-in-austria-renamed-in-honour-of-niki-lauda.3CnJNtxF6jILY5JOKrgNpO
- **Tribüne Steiermark** at T1 (uncovered, outside the approach / apex) — named `redbull-lauda-kurve-stand`. Official stand roster also lists Start-Ziel, Red Bull, Nord (covered, T4), Mitte, T10. — https://www.redbullring.com/en/events-tickets/moto-gp/ ; https://oversteer48.com/steiermark-grandstand-red-bull-ring-austria/
- **Charging-bull statue** under arch (`redbull-bull-plaza`) already present near the hillside Yellow / Mitte area. — https://oversteer48.com/red-bull-ring-general-admission-views-tips-guide/

### Uncertain (not built as fact)
- Exact metre positions of every stand sector (fan-blog seating charts differ); names taken from redbullring.com.
- Bull statue physical size (no sourced dimension) — keep silhouette-scale only.
