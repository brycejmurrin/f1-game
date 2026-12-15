# Time-trial flying start: where the wheel passes, per circuit (#12269)

Kind: measurement · Re-measure-by: 2027-03-15

Measured 2026-12-15 on the real game in the Node VM (`createGame`, one boot, `__apex.tt(id)`, seed 1,
60 Hz frames): the time trial's drop-in and the moment `FlyingStart` hands the wheel over, for every
circuit in `Tracks.LIST`. A hand-over is **off** when the road from 40 m behind it to 1.5 s at vTop
ahead of it is bent tighter than R 600 m (the same rule `plan()` in `js/race/flying-start.js` uses).
Distances are metres before the line; v in m/s (vTop 60.5); R the radius at the hand-over point.
Re-measure-by: 2027-03-15, or on any change to `FlyingStart`, `RealRace.dropSpeed` or a circuit's last 1.5 km.

Reproduce: the per-circuit test in `tests/unit/flying-start.test.mjs` (one VM boot, ~30 s).

## Before (margin rule only: drop ~331 m out, wheel after 3 s)

15 of 51 off.

| circuit | drop | hand-over | v | R | verdict |
|---|---|---|---|---|---|
| bahrain | 328 | 143 | 64 | 100000 | OK |
| monaco | 332 | 236 | 35.7 | 427 | **off** — mid-bend R74 m at 272 m out |
| silverstone | 281 | 174 | 41.2 | 226 | **off** — mid-bend R41 m at 111 m out |
| spa | 332 | 245 | 37 | 14286 | OK |
| monza | 331 | 144 | 63.8 | 33333 | OK |
| suzuka | 331 | 141 | 63.1 | 227 | **off** — mid-bend R196 m at 161 m out |
| singapore | 332 | 210 | 43.6 | 518 | **off** — mid-bend R45 m at 247 m out |
| cota | 331 | 145 | 63.3 | 100000 | OK |
| interlagos | 331 | 144 | 63.6 | 14286 | OK |
| vegas | 331 | 144 | 62.7 | 90 | **off** — mid-bend R88 m at 141 m out |
| madrid | 331 | 144 | 63.8 | 50000 | OK |
| zandvoort | 331 | 143 | 64.2 | 50000 | OK |
| jeddah | 331 | 144 | 63.9 | 33333 | OK |
| albert_park | 331 | 144 | 63.9 | ∞ | OK |
| shanghai | 331 | 144 | 64 | ∞ | OK |
| miami | 331 | 144 | 62.8 | 2000 | OK |
| imola | 331 | 144 | 62.7 | 9091 | OK |
| montreal | 331 | 144 | 63.9 | 100000 | OK |
| redbull | 331 | 144 | 64 | 25000 | OK |
| hungaroring | 331 | 143 | 64.1 | 100000 | OK |
| baku | 331 | 144 | 63.9 | 20000 | OK |
| mexico | 331 | 147 | 61.9 | 7143 | **off** — corner exit behind R290 m at 186 m out |
| qatar | 331 | 143 | 64 | 100000 | OK |
| abudhabi | 332 | 215 | 38.9 | 9091 | OK |
| hockenheim | 332 | 173 | 52.1 | 2000 | **off** — corner exit behind R140 m at 212 m out |
| nurburgring | 331 | 143 | 64.3 | 11111 | OK |
| catalunya | 331 | 143 | 64.2 | 50000 | OK |
| sepang | 331 | 144 | 63.9 | ∞ | OK |
| istanbul | 331 | 144 | 63.5 | 25000 | OK |
| paul_ricard | 331 | 143 | 64 | ∞ | OK |
| portimao | 331 | 144 | 63.9 | 33333 | OK |
| sochi | 332 | 226 | 37.5 | 8333 | **off** — corner exit behind R255 m at 262 m out |
| mugello | 331 | 145 | 63.1 | 100000 | OK |
| magny_cours | 331 | 196 | 24.6 | 17 | **off** — mid-bend R16 m at 201 m out |
| estoril | 331 | 143 | 64.1 | 100000 | OK |
| kyalami | 332 | 226 | 32.7 | 292 | **off** — mid-bend R26 m at 262 m out |
| watkins_glen | 331 | 144 | 63.9 | 33333 | OK |
| indianapolis | 331 | 144 | 63.9 | 50000 | OK |
| buenos_aires | 331 | 144 | 63.9 | 100000 | OK |
| jacarepagua | 331 | 145 | 63.6 | 12500 | OK |
| fuji | 331 | 144 | 63.9 | ∞ | OK |
| okayama | 331 | 146 | 62.6 | 25000 | OK |
| korea | 331 | 144 | 63.6 | ∞ | OK |
| jerez | 332 | 238 | 39.7 | 513 | **off** — mid-bend R30 m at 277 m out |
| donington | 332 | 216 | 38.1 | 80 | **off** — mid-bend R31 m at 237 m out |
| anderstorp | 332 | 215 | 43.6 | 6667 | OK |
| brands_hatch | 331 | 143 | 63 | 909 | **off** — corner exit behind R575 m at 176 m out |
| zolder | 332 | 233 | 38.6 | 2632 | **off** — corner exit behind R503 m at 272 m out |
| dijon | 331 | 147 | 62.5 | 25000 | OK |
| buddh | 332 | 234 | 39.9 | 11111 | OK |
| mont_tremblant | 331 | 170 | 49.9 | 1786 | **off** — corner exit behind R417 m at 206 m out |
| mosport | 332 | 210 | 44.7 | 25000 | OK |

## After (the wheel passes on the calm stretch nearest the old spot)

Where the last corner sits inside the old run-up (Las Vegas, Silverstone, Suzuka, Magny-Cours), the
drop moves upstream and the corner becomes part of the untimed run-up. A car dropped behind the
stretch that has not reached it when the count ends is held (the plate stays on 1) for up to 2 s:
Monaco 0.6 s, Kyalami 0.75 s, Donington 0.8 s, Hockenheim 0.25 s. Monaco has no straight inside 0.3
of a lap; its least-bent spot (90 m out, R 613 m, a flat R ~380 m kink 25 m ahead) is pinned in the test.

| circuit | drop | hand-over | v | R | verdict |
|---|---|---|---|---|---|
| bahrain | 331 | 147 | 64 | 100000 | OK |
| monaco | 275 | 90 | 53.6 | 613 | **off** — bend ahead R376 m at 65 m out |
| silverstone | 1235 | 1047 | 63.9 | 3704 | OK |
| spa | 326 | 231 | 38.9 | 6667 | OK |
| monza | 335 | 148 | 63.8 | 25000 | OK |
| suzuka | 790 | 601 | 62.8 | ∞ | OK |
| singapore | 320 | 161 | 50.3 | 5882 | OK |
| cota | 335 | 148 | 63.3 | 100000 | OK |
| interlagos | 335 | 148 | 63.6 | 16667 | OK |
| vegas | 540 | 352 | 64.1 | 5000 | OK |
| madrid | 335 | 148 | 63.8 | 50000 | OK |
| zandvoort | 335 | 147 | 64.1 | 100000 | OK |
| jeddah | 335 | 147 | 63.9 | 25000 | OK |
| albert_park | 335 | 147 | 63.8 | ∞ | OK |
| shanghai | 335 | 147 | 64 | ∞ | OK |
| miami | 335 | 147 | 62.8 | 1852 | OK |
| imola | 335 | 152 | 59 | 8333 | OK |
| montreal | 335 | 147 | 63.9 | 50000 | OK |
| redbull | 335 | 148 | 64 | 20000 | OK |
| hungaroring | 335 | 147 | 64.1 | 100000 | OK |
| baku | 335 | 147 | 63.9 | 20000 | OK |
| mexico | 315 | 129 | 62.3 | 5263 | OK |
| qatar | 335 | 147 | 64 | 100000 | OK |
| abudhabi | 301 | 200 | 39.6 | 12500 | OK |
| hockenheim | 315 | 149 | 52.2 | 4167 | OK |
| nurburgring | 335 | 147 | 64.3 | 12500 | OK |
| catalunya | 335 | 147 | 64.2 | 33333 | OK |
| sepang | 335 | 147 | 63.9 | ∞ | OK |
| istanbul | 335 | 148 | 63.5 | 25000 | OK |
| paul_ricard | 335 | 147 | 64.1 | ∞ | OK |
| portimao | 335 | 147 | 63.9 | 33333 | OK |
| sochi | 306 | 209 | 38.3 | 4000 | OK |
| mugello | 335 | 149 | 63.1 | 100000 | OK |
| magny_cours | 780 | 624 | 54.3 | 5263 | OK |
| estoril | 335 | 147 | 64.1 | 100000 | OK |
| kyalami | 286 | 170 | 39.3 | 2564 | OK |
| watkins_glen | 335 | 148 | 63.9 | 25000 | OK |
| indianapolis | 335 | 147 | 63.9 | 100000 | OK |
| buenos_aires | 335 | 147 | 63.9 | 100000 | OK |
| jacarepagua | 335 | 148 | 63.6 | 16667 | OK |
| fuji | 335 | 147 | 63.9 | ∞ | OK |
| okayama | 335 | 150 | 62.6 | 25000 | OK |
| korea | 335 | 148 | 63.6 | 100000 | OK |
| jerez | 301 | 194 | 42.7 | 5556 | OK |
| donington | 281 | 154 | 42.1 | 6667 | OK |
| anderstorp | 321 | 209 | 42.9 | 7143 | OK |
| brands_hatch | 310 | 121 | 63.4 | 1250 | OK |
| zolder | 316 | 223 | 38.3 | 4348 | OK |
| dijon | 335 | 150 | 62.4 | 25000 | OK |
| buddh | 331 | 231 | 40.3 | 11111 | OK |
| mont_tremblant | 315 | 156 | 50.5 | 2041 | OK |
| mosport | 321 | 204 | 44 | 20000 | OK |
