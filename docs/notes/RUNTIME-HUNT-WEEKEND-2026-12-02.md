# Runtime hunt (weekend) — 2026-12-02

Kind: measurement · Re-measure-by: 2027-03-02

Mode B scripted play of the race weekend: practice, qualifying, pit stops, tyre changes, weather, safety car, flags. One persistent `__apex` session (`apex_track` on Monza, SwiftShader, headless physics). No game code was changed.

Deploy tip read after `git fetch`: `6c07971e5dc9f22eabaf1ee1868f50f2a801da9c` (`origin/claude/f1-game-project-26h3ng`). The session ran on the tree at `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0`. Between those shas, `js/race/pit-lane.js` and `js/race/pit-geom.js` are unchanged. `js/game.js` only gains the time-trial out-lap invalidation and a `recompute` pass into lap retry.

Calibration case #6390 (black time-trial garage) was not re-run. The row below is hook state (`pit`, `physState`, `tyres`), not a pixel readout.

## Flows driven

| Flow | Calls | Result |
|---|---|---|
| Race entry | `race("monza")` then `go()` | `state` count → race. One scenery warn. No error logs. |
| Flags | `caution(true)` then `caution({force})` and `step` | Green, yellow, VSC, safety car, and back to green all stick after a step. `force: 4` stays safety car; red is `redFlag()`. |
| Red flag during a latched stop | `redFlag()` while `pit().state` is `box` | Returns `count`. Stop clears (`state` none, `stops` 0, `armed` false). |
| Weather arc | `weatherArc("dry","rain",20)` and step | Arc advances. At t=25, weather `rain`, wetness 0.80, rainfall 1. `tyres().grip` stays the thermal multiplier (~0.99). Not ranked: that field is `gripMul`, and weather grip is `carGrip` (`js/physics/tyre-model.js:633`). |
| Qualifying | `race(..., {grid:"quali"})` | Promise rejects "Race start did not reach the grid" with the sheet already classified (player P6). `#q-go` (TO THE GRID) reaches `state` count, session race, no errors. |
| Practice | click `#pm-practice-arm` after `go()` | `info().practice` becomes true. The control is `hidden` until the pause practice panel is open. |
| Pit stop, on the mark | `pit({arm:true})`, `jump` onto lane centre 19.25 at 2.2 m/s | Latches on the next step: `state` `box`, `stops` 1, speed held at 0. |
| Pit stop, just short | same arm, `jump(0.997, 2.5, 15.5)` then coast | F1 |

## Ranked findings

### F1 — A stop that dies just short of the garage is never served

- **Repro (this session):** `tyres({level:"real"})`, `pit({arm:true})`, `jump(0.997, 2.5, 15.5)`, `setInput({throttle:false, brake:false})`, `step`. The car is in `state` `lane` at `atM` 243.2, `boxM` 252, speed 0.00, `stops` 0, and stays there for the rest of the sample (30 steps). `x` is 15.50 while `laneX` at that spot is 19.25.
- **Same session, the mark works:** `jump` to s=5768 (at 250.4) at 2.2 m/s with `x` 19.25 latches immediately (`state` `box`, `stops` 1).
- **Holding brake in the lane:** `jump(0.986, 22, 14)` and `setInput({brake:true})`. Speed reaches 0 at `atM` ~187 (box at 252), then sits at −5 m/s and `atM` walks backward. `stops` stays 0.
- **Code:** the latch is `js/race/pit-lane.js:1039` (`at` inside `BOX_TOL` of the garage and `speed < vTop() * BOX_SPEED_FRAC`). `BOX_SPEED_FRAC` is 0.06 and `BOX_TOL` is 8 (`js/race/pit-geom.js:79`, `js/race/pit-geom.js:86`). The window therefore opens at 244 m. The measured stop is 0.8 m before that, at speed 0. The local-player square test (`js/race/pit-lane.js:767`) also requires `x` within `BOX_SQUARE_LAT` (1.2 m, `js/race/pit-geom.js:185`) of a centre that has swept from ~15.5 m to 19.25 m. Brake-to-reverse is `js/game.js:5586`: once speed is 0 and the brake is still down, speed goes to `REVERSE_MAX` (−5 m/s measured). The box hold that zeros speed (`js/game.js:5645`) runs only after the latch.
- **Player impact:** the stop you called never happens. The car sits in the pit lane, or rolls backward if you keep braking. The crew does not fit tyres. Letting off and getting on the gas from that standstill climbs through the ~3.6 m/s latch (0.06 × vTop, with the limiter measured at 18.6 m/s) before the garage.
- **Fix sketch:** while `pitState` is `lane` and the garage is still ahead, hold 0 under brake instead of reversing. Treat a car already under the box speed and within a couple of metres short of `boxAt - BOX_TOL` as in the window, or let it creep there without crossing `BOX_SPEED_FRAC`. The square test should use a centre the driver can still reach at crawl speed; the entry line and the garage mouth are 3.75 m apart here.
- **Test:** arm a stop, place the player at `boxM - BOX_TOL - 1` at speed 0 on the pit road, step brake and step coast, and assert the stop latches or that a crawl can enter the window without exceeding `vTop() * 0.06` and without reversing. Keep the on-centre case (x = lane centre, at inside the tolerance, speed under the gate) latching in one step.
- **Risk:** a wider latch must not make the racing line count as the box (the guard under `inLaneLat`, `js/race/pit-lane.js:693`). Do not give the human the AI's `approachV`.
- **Collides:** PR #8282 (open, `pit-lane.js` among its files). Issue #7883 also lists `pit-lane.js`. No open PR is only this latch.

## Not ranked

Prior-art rows left as known (not re-measured): shut-lane boost (`pit-lane.js` `onClosedLane` / `held`), STRATEGY `pitState` count (`hud-strategy.js`), stale AI `pitArmed` after the last lap, Monaco wall-scrape red flag, SC withdrawn after `MIN_HOLD` 6 s, practiceMode leak (the clear is still at `js/game.js:2540` and `js/game.js:4439`). Qualifying classification and TO THE GRID worked. Flag force 0–3 worked after `step`.

Tools used: lsp 19 · grep 18 · read 26 · subagents 8
