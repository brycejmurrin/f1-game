# Kerb inventory · November 30, 2026

Kind: measurement · Re-measure-by: 2027-03-01

Bryce (2026-11-30): "I noticed we have multiple kinds of berms or curbs that are red and white some we can drive over some we can't" (#7703). The rule is now **looks like a kerb ⇒ drives like a kerb**. `node tools/track/kerb-inventory.cjs [id …] [--md|--json|--all]` builds each circuit in the node VM and checks every kerb-looking thing it draws. `tests/unit/kerb-strip-surface.test.mjs` pins the result.

## What counts and how it is read

- **Track kerb ribbon** (`TrackMesh.buildKerbs`; `def.kerbStyle` flat / sausage / rumble, and no shipped circuit sets one): one row per contiguous `kerbL`/`kerbR` run. The ribbon is drawn over hw+0.05..1.1. `Tracks.onKerb` reads it for a car centre at hw−0.6..1.1.
- **Scenery kerbs**: triangles in the circuit's scenery output that are kerb red or kerb white, at kerb height (90 % of the element under 0.7 m over the road surface, and not buried) and within hw−0.6..hw+6. Each row is one outermost `scenery(api)` call (bankedKerbStrip, place, addBox, along …) on one side, split into runs of nodes. A row counts as kerb-looking when it is striped (red and white) or is a `bankedKerbStrip`.
- **onKerb** is the share of the reachable samples that `Tracks.onKerb` reads as kerb, one sample per kerb-coloured triangle. **blocked** is the share a car centre cannot reach (`barL/barR`, `Tracks.wallAt`). **WALLED** (blocked ≥ 0.9) stands behind a barrier, where no car reaches it, so it is not a mismatch. A mismatch is GRASS or partial (onKerb < 0.9).

## Before (deploy tip a8195c3c)

28 kerb-looking elements on 6 circuits drove as grass. All 1610 ribbon runs on 52 circuits already drove as kerb.

| circuit | element | count | drawn where | why |
|---|---|---|---|---|
| silverstone | `bankedKerbStrip` (Copse, Maggotts–Becketts) | 4 | hw+0.83..1.87 | no `kerbStrips` in the def (#7648 did only 4 circuits) |
| miami | `bankedKerbStrip` | 2 | hw+0.83..1.87 | the same |
| monza | raised red/white blocks: 3 chicanes, start straight | 12 | hw+3.7..5.0, 0.4–0.5 m tall | run-off paint, no kerb physics |
| mexico | `kerb()` red + white accent strips | 7 | hw+1.75..4.9 | the same |
| montreal | kerb-paint pads (Senna S) | 2 | hw+1.5..4.5 | the same |
| interlagos | apex paint at 0.6629 | 1 | hw+1.5..4.5 | the same |

Madrid is **not** on the list: its La Monumental bowl deliberately does not use `bankedKerbStrip` (scenery/madrid.js, "THE BANKING, MADE VISIBLE").

## Fix

A `kerbStrips` entry takes an optional lateral band, `[s0, s1, side, lo, hi]`. The default is #7648's hw+0.8..1.9. `js/track/core/mesh.js` keeps the band per node (`kerbStripBand`), and `onKerb` reads it. Each of the 6 defs lists the spans of its scenery calls in the scenery's frame. No drawn geometry changed. Short `place()` pads get spans padded by one ~4 m node each side, because `K()` seats the box on a rounded node and the mask rounds again.

Nothing kerb-looking had to stay non-drivable, so no paint changed. Not counted as kerb-looking and left as they are:
- **WALLED, never reachable**: low striped `sponsorHoarding` at Baku (4) and Singapore (7), and Montreal's 0.896 hairpin pads (2) behind the tyre wall.
- **Solid single-colour markers** (not red and white): Silverstone, Imola, Jeddah, Hungaroring and Singapore. `--all` lists them as `scenery:red` / `scenery:white`.
- **Buried, never drawn**: Interlagos's 0.6265 and 0.7414 pads are 0.18 m boxes that `place()` buries whole.

## After (this branch)

`node tools/track/kerb-inventory.cjs --md`: 52 circuits, 1610 ribbon runs (0 not ok), 66 kerb-looking scenery elements, 0 mismatches.

| circuit | kind | source | side | s0–s1 | nodes | lateral | top m | onKerb | blocked | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| silverstone | scenery:kerb | bankedKerbStrip | 1 | 0.5483–0.5791 | 45 | hw+0.83..1.87 | 0.46 | 0.99 | 0 | ok |
| silverstone | scenery:kerb | bankedKerbStrip | 1 | 0.6181–0.6687 | 74 | hw+0.83..1.87 | 0.45 | 0.99 | 0 | ok |
| silverstone | scenery:kerb | bankedKerbStrip | -1 | 0.551–0.5763 | 37 | hw+0.83..1.87 | 0.46 | 0.99 | 0 | ok |
| silverstone | scenery:kerb | bankedKerbStrip | -1 | 0.6235–0.679 | 81 | hw+0.83..1.87 | 0.46 | 0.99 | 0 | ok |
| monza | scenery:kerb | addBox | -1 | 0.0042–0.0083 | 2 | hw+4.05..4.95 | 0.22 | 1 | 0 | ok |
| monza | scenery:kerb | addBox | -1 | 0.0118–0.0159 | 2 | hw+4.05..4.95 | 0.22 | 1 | 0 | ok |
| monza | scenery:kerb | addBox | -1 | 0.0235–0.0277 | 2 | hw+4.05..4.95 | 0.22 | 1 | 0 | ok |
| monza | scenery:kerb | addBox | -1 | 0.0353–0.0395 | 2 | hw+4.05..4.95 | 0.22 | 1 | 0 | ok |
| monza | scenery:kerb | addBox | -1 | 0.0429–0.0471 | 2 | hw+4.05..4.95 | 0.22 | 1 | 0 | ok |
| monza | scenery:kerb | addBox | -1 | 0.0547–0.0589 | 2 | hw+4.05..4.95 | 0.22 | 1 | 0 | ok |
| monza | scenery:kerb | addBox | -1 | 0.0623–0.0665 | 2 | hw+4.05..4.95 | 0.22 | 1 | 0 | ok |
| monza | scenery:kerb | along | 1 | 0.0838–0.115 | 42 | hw+3.72..4.68 | 0.41 | 0.94 | 0.81 | ok |
| monza | scenery:kerb | along | 1 | 0.2902–0.3158 | 37 | hw+3.72..4.68 | 0.42 | 0.98 | 0.16 | ok |
| monza | scenery:kerb | along | 1 | 0.6233–0.6537 | 44 | hw+3.72..4.68 | 0.32 | 0.99 | 0.14 | ok |
| monza | scenery:kerb | along | -1 | 0.0873–0.1115 | 34 | hw+3.72..4.68 | 0.41 | 0.98 | 0.17 | ok |
| monza | scenery:kerb | along | -1 | 0.2853–0.3206 | 50 | hw+3.72..4.68 | 0.42 | 0.95 | 0.8 | ok |
| singapore | scenery:kerb | sponsorHoarding | -1 | 0.533–0.5387 | 6 | hw+4.79..5.06 | 0.45 | 0 | 1 | WALLED |
| singapore | scenery:kerb | sponsorHoarding | -1 | 0.5477–0.5534 | 6 | hw+4.61..5.06 | 0.38 | 0 | 1 | WALLED |
| singapore | scenery:kerb | sponsorHoarding | -1 | 0.5632–0.5681 | 6 | hw+4.88..5.08 | 0.44 | 0 | 1 | WALLED |
| singapore | scenery:kerb | sponsorHoarding | -1 | 0.5778–0.5827 | 6 | hw+4.94..5.15 | 0.44 | 0 | 1 | WALLED |
| singapore | scenery:kerb | sponsorHoarding | -1 | 0.5917–0.5982 | 7 | hw+3.05..5.06 | 0.12 | 0 | 1 | WALLED |
| singapore | scenery:kerb | sponsorHoarding | -1 | 0.6072–0.6121 | 6 | hw+4.94..5.06 | 0.46 | 0 | 1 | WALLED |
| singapore | scenery:kerb | sponsorHoarding | -1 | 0.6218–0.6267 | 6 | hw+4.94..5.06 | 0.47 | 0 | 1 | WALLED |
| interlagos | scenery:kerb | place | 1 | 0.662–0.6648 | 3 | hw+1.53..4.53 | -0.16 | 1 | 0 | ok |
| zandvoort | scenery:kerb | bankedKerbStrip | -1 | 0.1898–0.2306 | 43 | hw+0.83..1.87 | 0.16 | 0.99 | 0 | ok |
| zandvoort | scenery:kerb | bankedKerbStrip | 1 | 0.8852–0.9564 | 75 | hw+0.82..1.87 | 0.34 | 0.99 | 0 | ok |
| albert_park | scenery:kerb | bankedKerbStrip | 1 | 0.0289–0.0753 | 61 | hw+0.83..1.87 | 0.45 | 0.98 | 0 | ok |
| albert_park | scenery:kerb | bankedKerbStrip | 1 | 0.1795–0.1954 | 21 | hw+0.83..1.88 | 0.45 | 0.95 | 0 | ok |
| albert_park | scenery:kerb | bankedKerbStrip | 1 | 0.2494–0.2608 | 15 | hw+0.83..1.87 | 0.46 | 0.93 | 0 | ok |
| albert_park | scenery:kerb | bankedKerbStrip | 1 | 0.584–0.6015 | 23 | hw+0.82..1.87 | 0.44 | 0.95 | 0 | ok |
| albert_park | scenery:kerb | bankedKerbStrip | 1 | 0.7795–0.8167 | 46 | hw+0.83..1.88 | 0.46 | 0.98 | 0 | ok |
| albert_park | scenery:kerb | bankedKerbStrip | -1 | 0.219–0.2365 | 23 | hw+0.83..1.87 | 0.45 | 0.95 | 0 | ok |
| albert_park | scenery:kerb | bankedKerbStrip | -1 | 0.5293–0.5711 | 55 | hw+0.83..1.87 | 0.44 | 0.98 | 0 | ok |
| albert_park | scenery:kerb | bankedKerbStrip | -1 | 0.7589–0.816 | 75 | hw+0.83..1.87 | 0.45 | 0.99 | 0 | ok |
| miami | scenery:kerb | bankedKerbStrip | 1 | 0.8964–0.924 | 37 | hw+0.83..1.87 | 0.44 | 0.97 | 0 | ok |
| miami | scenery:kerb | bankedKerbStrip | -1 | 0.8979–0.9225 | 33 | hw+0.83..1.87 | 0.44 | 0.97 | 0 | ok |
| montreal | scenery:kerb | place | -1 | 0.0469–0.0543 | 6 | hw+1.54..4.56 | 0.06 | 1 | 0.5 | ok |
| montreal | scenery:kerb | place | -1 | 0.896–0.9006 | 2 | hw+1.56..4.63 | 0.06 | 0 | 1 | WALLED |
| montreal | scenery:kerb | place | 1 | 0.0386–0.0534 | 6 | hw+1.56..4.63 | 0.06 | 1 | 0.75 | ok |
| montreal | scenery:kerb | place | 1 | 0.8979–0.9089 | 5 | hw+1.56..4.66 | 0.04 | 0 | 1 | WALLED |
| baku | scenery:kerb | sponsorHoarding | 1 | 0.7661–0.7749 | 8 | hw+2.33..2.47 | 0.24 | 0 | 1 | WALLED |
| baku | scenery:kerb | sponsorHoarding | 1 | 0.7797–0.7885 | 8 | hw+2.32..2.48 | 0.24 | 0 | 1 | WALLED |
| baku | scenery:kerb | sponsorHoarding | 1 | 0.7932–0.802 | 8 | hw+2.32..2.48 | 0.22 | 0 | 1 | WALLED |
| baku | scenery:kerb | sponsorHoarding | 1 | 0.8068–0.8156 | 8 | hw+2.33..2.47 | 0.26 | 0 | 1 | WALLED |
| mexico | scenery:kerb | place | -1 | 0.1987–0.2015 | 3 | hw+1.81..5.03 | 0.06 | 1 | 0 | ok |
| mexico | scenery:kerb | place | -1 | 0.2649–0.2677 | 3 | hw+1.92..4.94 | 0.06 | 1 | 0 | ok |
| mexico | scenery:kerb | place | -1 | 0.7593–0.7621 | 3 | hw+1.81..5.03 | 0.06 | 1 | 0 | ok |
| mexico | scenery:kerb | place | 1 | 0.2043–0.2071 | 3 | hw+1.92..4.94 | 0.06 | 1 | 0 | ok |
| mexico | scenery:kerb | place | 1 | 0.4188–0.4216 | 3 | hw+1.82..5.04 | -0.76 | 1 | 0 | ok |
| mexico | scenery:kerb | place | 1 | 0.7994–0.8022 | 3 | hw+1.91..4.93 | 0.06 | 1 | 0 | ok |
| mexico | scenery:kerb | place | 1 | 0.9338–0.9366 | 3 | hw+1.89..5.07 | -0.78 | 1 | 0 | ok |
| qatar | scenery:kerb | bankedKerbStrip | -1 | 0.1543–0.1647 | 14 | hw+0.83..1.87 | 0.02 | 0.96 | 0 | ok |
| qatar | scenery:kerb | bankedKerbStrip | -1 | 0.5393–0.5504 | 15 | hw+0.83..1.87 | 0.17 | 0.95 | 0 | ok |
| qatar | scenery:kerb | bankedKerbStrip | 1 | 0.1098–0.1209 | 15 | hw+0.83..1.87 | 0.03 | 0.96 | 0 | ok |
| qatar | scenery:kerb | bankedKerbStrip | 1 | 0.3116–0.3227 | 15 | hw+0.83..1.87 | 0.22 | 0.96 | 0 | ok |
| qatar | scenery:kerb | bankedKerbStrip | 1 | 0.431–0.4421 | 15 | hw+0.83..1.87 | 0 | 0.96 | 0 | ok |
| qatar | scenery:kerb | bankedKerbStrip | 1 | 0.7322–0.7418 | 13 | hw+0.83..1.87 | 0.27 | 0.95 | 0 | ok |
| qatar | scenery:kerb | bankedKerbStrip | 1 | 0.882–0.8924 | 13 | hw+0.83..1.87 | 0.18 | 0.95 | 0 | ok |
| portimao | scenery:kerb | bankedKerbStrip | 1 | 0.0337–0.0795 | 52 | hw+0.83..1.87 | 0.42 | 0.99 | 0 | ok |
| portimao | scenery:kerb | bankedKerbStrip | 1 | 0.191–0.2351 | 26 | hw+0.83..1.87 | 0.41 | 1 | 0 | ok |
| portimao | scenery:kerb | bankedKerbStrip | 1 | 0.3613–0.4028 | 26 | hw+0.83..1.87 | 0.43 | 1 | 0 | ok |
| portimao | scenery:kerb | bankedKerbStrip | 1 | 0.8842–0.9205 | 42 | hw+0.82..1.87 | 0.46 | 0.99 | 0 | ok |
| portimao | scenery:kerb | bankedKerbStrip | -1 | 0.1357–0.1755 | 27 | hw+0.83..1.87 | 0.46 | 1 | 0 | ok |
| portimao | scenery:kerb | bankedKerbStrip | -1 | 0.2844–0.2982 | 16 | hw+0.82..1.87 | 0.33 | 0.97 | 0 | ok |
| portimao | scenery:kerb | bankedKerbStrip | -1 | 0.7589–0.8012 | 25 | hw+0.83..1.87 | 0.41 | 1 | 0 | ok |
| portimao | scenery:kerb | bankedKerbStrip | -1 | 0.8842–0.9231 | 45 | hw+0.82..1.87 | 0.45 | 0.99 | 0 | ok |

| circuit | kerb style | ribbon runs | ribbon nodes | not ok |
|---|---|---|---|---|
| bahrain | flat | 31 | 406 | 0 |
| monaco | flat | 38 | 506 | 0 |
| silverstone | flat | 38 | 605 | 0 |
| spa | flat | 36 | 585 | 0 |
| monza | flat | 20 | 342 | 0 |
| suzuka | flat | 39 | 634 | 0 |
| singapore | flat | 35 | 388 | 0 |
| cota | flat | 47 | 501 | 0 |
| interlagos | flat | 29 | 609 | 0 |
| vegas | flat | 50 | 504 | 0 |
| madrid | flat | 46 | 751 | 0 |
| zandvoort | flat | 25 | 667 | 0 |
| jeddah | flat | 37 | 510 | 0 |
| albert_park | flat | 32 | 485 | 0 |
| shanghai | flat | 27 | 737 | 0 |
| miami | flat | 35 | 562 | 0 |
| imola | flat | 31 | 260 | 0 |
| montreal | flat | 26 | 271 | 0 |
| redbull | flat | 19 | 364 | 0 |
| hungaroring | flat | 28 | 422 | 0 |
| baku | flat | 34 | 245 | 0 |
| mexico | flat | 35 | 300 | 0 |
| qatar | flat | 28 | 494 | 0 |
| abudhabi | flat | 29 | 465 | 0 |
| hockenheim | flat | 28 | 392 | 0 |
| nurburgring | flat | 31 | 478 | 0 |
| catalunya | flat | 28 | 718 | 0 |
| sepang | flat | 30 | 695 | 0 |
| istanbul | flat | 36 | 429 | 0 |
| paul_ricard | flat | 35 | 666 | 0 |
| portimao | flat | 32 | 474 | 0 |
| sochi | flat | 36 | 460 | 0 |
| mugello | flat | 31 | 652 | 0 |
| magny_cours | flat | 29 | 394 | 0 |
| estoril | flat | 22 | 481 | 0 |
| kyalami | flat | 29 | 431 | 0 |
| watkins_glen | flat | 21 | 554 | 0 |
| indianapolis | flat | 31 | 529 | 0 |
| buenos_aires | flat | 38 | 488 | 0 |
| jacarepagua | flat | 27 | 681 | 0 |
| fuji | flat | 28 | 576 | 0 |
| okayama | flat | 27 | 421 | 0 |
| korea | flat | 39 | 447 | 0 |
| jerez | flat | 26 | 475 | 0 |
| donington | flat | 26 | 310 | 0 |
| anderstorp | flat | 17 | 493 | 0 |
| brands_hatch | flat | 25 | 459 | 0 |
| zolder | flat | 34 | 376 | 0 |
| dijon | flat | 18 | 636 | 0 |
| buddh | flat | 30 | 443 | 0 |
| mont_tremblant | flat | 35 | 483 | 0 |
| mosport | flat | 26 | 645 | 0 |
