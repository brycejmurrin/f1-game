# State & telemetry debug hooks

Verified live (`tools/shot/apex-eval.mjs`). Debug-hooks-first: assert relative
behaviour, not brittle magnitudes.

> **Init order:** `obs()`/`physState()`/`probe()` return null until `player.px`
> exists. After `race()` + `go()`, call `jump(frac, speed)` (or `step(1/60,1)`)
> first. `reset(frac,speed,x)` does this for you in the headless loop.

Hook catalog (`probe` / `physState` / `obs` / field / timing / `lightState`) is
below. Handling tune / understeer feel → **tune-physics**; scene lighting knobs
→ **lighting-tuner**.

## Deterministic headless control loop

```js
__apex.race("monza");
__apex.headless(true);
let o = __apex.reset(0.1, 30, 0);
o = __apex.act({steer:-0.3, throttle:true, brake:false}, 1/60, 5);
```

```sh
node tools/shot/apex-eval.mjs monza "(a.go(), a.jump(0.2,55), a.physState())" --raw
node tools/shot/apex-eval.mjs vegas "a.lightState()"
```

**No browser (Node VM, verified 2026-09-30):** the same loop runs in `tools/lib/game-vm.cjs`
(seconds of wall time per minute of sim in the VM — measured 6 s per 120 s on 2026-11-18; write the script under `scratch/`).
Use `createGame({track:"suzuka",search:"?seed=1"})`, then
`const a=g.apex; a.headless(true); let o=a.reset(0.97,30,0);`
then `a.world({detail:"brief"})` → `a.act(input,1/60,6)` → `a.terminal()`. `createGame` already calls `race()`.
Close `g` in `finally` and catch outer rejections with a nonzero exit code;
use the lifecycle template in [track-geometry.md](track-geometry.md). The whole loop with the starter policy is one command:
`node tools/shot/policy-run.mjs <track> [--seed 1] [--cap 33] [--laps 1] [--seconds N] [--json]`; its JSON carries
`best`, `lapsDone` and `sectors` (= `sectorState()`). `--seconds` caps SIM time; unset with `--laps` > 0 it fits
(laps + ¼) laps at 15 m/s (Monza: 482 s cap for a ~193 s cap-33 lap; a flat 180 s once cut that lap short). Do not
force process exit as a substitute for releasing VM resources.
Gotchas: **`sectorState().last`/`lapHistory().best` fill only once `lap>=1`** (the sector gate in `js/game.js`, `lapRec.sectorValid`), so
`reset(0.0…)` (lap 0) records no splits — reset at ~0.97, cross the line, then drive S1→S3.
`obs()` carries `s` (metres), not `frac`; log `o.s` for where the car left the track (`|lateralM| > halfWidthM`).
The starter policy in surface.md (`CAP` 33 m/s = 119 kph, so "top speed" just reads the cap) was tuned on Monza:
on Suzuka it is `rescued` at ~120 s / s≈1250 m after ~17 off-track entries and never finishes a lap — tune per circuit
before quoting sector times; record seed, start frac, policy and `terminal()` with any number.

Physics tune → **tune-physics**. Parallel harness → **playwright-probe**.
`finishRace()` jumps to the flag without driving every lap.

## Telemetry hook catalog

Increasing detail on the player:

- `probe()` → `{x, angle, k, hw, speed, s}` — lateral offset, curvature,
  half-width, speed, arc pos.
- `physState()` → adds `{prog, head, vLat, slipDeg, slope, wrongWay, rescueT,
  lap, axEstSm, axFrac, slipFactor}` — `slipFactor<1` = grip consumed by
  braking/accel; `wrongWay` / `rescueT` = off-track recovery.
- `obs()` → full headless observation: everything above plus `{raceT,
  speedKph, gripMult, weather, wallR, wallL, clearR, clearL, gear, offT,
  posInField, scan, reward, done}`. `clearR/clearL` = metres to each barrier.

### Field & timing

| Hook | Returns |
|---|---|
| `cars()` | one telemetry row per car, sorted by progress |
| `fieldState()` | one row per car `{pos,id,name,code,team,isPlayer,lap,frac,speed,gap,finished}` — **`gap` = metres behind leader** |
| `timing()` | `{raceT,lapTime,best,lastLap,lap,pos,total,gapAhead,gapBehind,energy,gear,sector,sectorElapsed}` — interval gaps use `gapAhead` / `gapBehind` |
| `sectorState()` | `{idx, elapsed, bests:[3], last:[3], fieldBest:[3]}` (S1/S2/S3; `fieldBest` = the purple-sector reference) |
| `lapHistory()` | `{mode, laps:[], best, lastLap}` — race mode lists `{lap,time,valid}` (`valid:false` = a deleted lap; the first row is the partial run-in from `reset(0.97…)`); Time Trial rows are `{lap,time}` |

### Scene / lighting

`lightState()` → `{ambientSky, ambientGround, sunColor, exposure, numLights,
bakedLights, sunY, builtNight, trackNight, floodEmit, …}`. The night tell is `trackNight`/`builtNight` (or
`atmosphere().timeOfDay`); `numLights` is the lamps active THIS rendered frame after the cull, so it reads 0 in
the Node VM even on a floodlit night (`bakedLights` is the pre-cull set). The VM boots `tod` "day" unless
`createGame({tod:"night"})`. Field meanings: `docs/DEBUG-HOOKS.md` → `lightState()`.

Verified single-call from cold:
`(a.headless(true), a.reset(0.1,30,0), a.act({steer:-0.3,throttle:true,brake:false},1/60,5))`
returns a full obs.
