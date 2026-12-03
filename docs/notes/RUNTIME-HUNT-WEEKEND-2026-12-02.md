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

### F2 — Arming practice does not unscore the lap that sets the grid

- **Code, re-read after the practice hunt:** `armPractice` sets `G.practice` and invalidates records (`js/race/driving-coach.js:712`). It does not set the coach-local `practice` flag. `practiceActive()` returns that local flag (`js/race/driving-coach.js:72`, `js/race/driving-coach.js:727`), and only `mark()` (SAVE STARTING POINT) sets it (`js/race/driving-coach.js:456`). Lap timing ignores `G.practice` and keys off `practiceActive()` (`js/game.js:6376`), so an arm with no checkpoint still writes `c.lastLap` and `c.best` (`js/game.js:6387`). Qualifying settlement then takes that lap with no `G.practice` check (`js/game.js:2940`).
- **Player impact:** ARM PRACTICE says the session is not scored. In a one-off qualifying session the flying lap can still become the grid time. A scored race armed the same way still records `lastLap` / `best`.
- **Fix sketch:** set the local `practice` flag inside `armPractice`, or treat `G.practice` as invalidating the lap the way `practiceActive()` does, and skip persisting a quali order when `G.practice` is set.
- **Test:** one-off quali, `armPractice()` with no `mark()`, cross the line, assert `quali` does not take `player.lastLap`. Same for a race: `player.best` unchanged.
- **Risk:** low. Championship and daily already refuse the arm (`driving-coach.js:713`).
- **Collides:** none found on `driving-coach.js`. `js/game.js` is shared with many open PRs; this is the lap-cross and the quali `endRace` branch.

### F3 — The player's pit plan can be re-cut while the stop is being served

- **Code:** `update` calls `replan` on every lap change for the local human with no pit-state guard (`js/race/pit-lane.js:933`). The AI bails while `pitArmed` or `pitState !== "none"` (`js/race/pit-lane.js:1421`). The human does not.
- **Player impact:** a lap tick in the lane or the box, before the tyre is fitted, can change the set the crew was going to fit.
- **Fix sketch:** give the human the same guard: skip `replan` until `pitState` is `none`.
- **Test:** lap increment while `pitState === "box"` and `!pitFitted`; `pitPlan` / the fitted compound stay as they were at latch.
- **Risk:** low. Weather-driven tread changes already return early for the human (`js/race/pit-lane.js:1420`).
- **Collides:** PR #8282 and issue #7883 name `pit-lane.js`, same as F1.

### F4 — Switching cautions off during a red flag drops the restart

- **Code:** `setEnabled(false)` calls `reset()` (`js/race/race-control.js:374`). The red procedure that sets `restartWanted` runs only while the level stays 4 (`js/race/race-control.js:475`), and a guest returns before that block (`js/race/race-control.js:452`). Reset clears the level without asking for the restart.
- **Player impact:** CAUTIONS off during a red flag goes green with no standing restart. A guest never runs the red procedure itself; if the host stops publishing, the guest stays on red.
- **Fix sketch:** if the level is 4, finish the procedure (or emit `takeRestart()`) before `reset()`.
- **Test:** raise red, call `setEnabled(false)` during `stopping`, assert one restart request rather than a silent green.
- **Risk:** low. The comment at `js/race/race-control.js:372` wants a dropped flag, not a skipped restart.
- **Collides:** issue #8282 is the flag vocabulary. No other open PR was matched to this reset.

### F5 — A local shower with no lap-mean onset is forecast as rain now

- **Code:** the engineer comment says a shower that never lifts the lap mean has no onset (`js/race/engineer.js:325`). The next line sets `rainT` to 0 when `arc.cell` is set and `wetIn` is not finite (`js/race/engineer.js:326`), so time-to-rain is 0.
- **Player impact:** the forecast says the rain is here while the road the lap is judged on is still dry.
- **Fix sketch:** treat a null `wetIn` on a local cell as no onset, not `rainT = 0`.
- **Test:** local narrow cell, `wetIn` null, assert the engineer clock is not 0.
- **Risk:** low.
- **Collides:** none found on `engineer.js`.

The sky-vs-grip split on a local shower (`js/race/weather-arc.js:569`, wettest segment for the announce, lap mean for grip) matches its comment. Not a row.

## Not ranked

Tyre model and qualifying/start hunts returned no new defect. Incident takeover skips `pits.update` (`js/game.js:4892`) and an all-retired race skips the two-compound gate (`js/game.js:2976`); both match the code and stay off the ranked list (crash-during-stop, and a race with no finisher). Prior-art rows left as known: shut-lane boost, STRATEGY `pitState` count, stale AI `pitArmed`, Monaco wall-scrape red flag, SC withdrawn after `MIN_HOLD` 6 s. The practiceMode leak into the next load is cleared at `js/game.js:2540` and `js/game.js:4439`. Qualifying classification and TO THE GRID worked. Flag force 0–3 worked after `step`.

Tools used: lsp 19 · grep 19 · read 35 · subagents 8
