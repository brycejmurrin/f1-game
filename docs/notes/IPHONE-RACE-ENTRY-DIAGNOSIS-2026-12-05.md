# iPhone 14 WebGPU race-entry diagnosis (2026-12-05, issue #8840)

Kind: measurement · Re-measure-by: 2027-03-01 (after an iPhone rerun with `RaceEntryProfile` capture)

Finding 5 from the Device Farm run on the live site (`?apex=1`, `raceGrid` pinned to `tier`, fresh profile). Deploy tip at investigation time: `f43a145280b613e3059474d8c78a3a0327a52072`.

## Device Farm symptom

| Leg | Sheet shown (s) | Grid + HUD (s) | Notes |
|-----|-----------------|----------------|-------|
| iPhone 14 WebGPU (cold, first race) | 38.3 | not seen in window | At **117.3 s** (75 s after sheet): `{ state: "menu", hud: false, track: null }`; lights-out **139.7 s** (~22 s later) |
| iPhone 14 WebGL2 (same session, warm) | 575.3 | 632.5 (~57 s) | After WebGPU leg + drive; not a cold compare |
| Pixel 10 WebGPU (cold) | 31.6 | 52.7 (~21 s) | |
| Pixel 10 WebGL2 (warm) | 562.6 | 569.7 (~7 s) | |

Steady state after grid: **59.8 fps** (181 s drive) — the stall is race-entry only.

## What `menu` + `track: null` + no HUD means in code

These probes are **consistent with a long intro + `startRaceBody` before countdown**, not a dead game loop:

1. **`state: "menu"`** — Until `setState("count", "race-start")` in `startRaceBody` (~`js/game.js` 2689), the session stays `menu`. The full player path (`?fullIntro=1` / Device Farm player pace) runs `raceIntroFromSheet` → garage drive-out → flyby → `startRace()` → async `startRaceBody` **before** that transition.

2. **`hud: false`** — HUD elements are shown only after the same `setState("count")` block (`els.hud.hidden = false`, ~2712).

3. **`track: null` in `__apex.info()`** — The race circuit is not committed until `loadTrack` inside `startRaceBody`. During intro and early `startRaceBody`, `track` can remain null even while work is in flight.

The harness stopped polling after **75 s** but the session **did** reach lights-out ~**100 s** after START — progress was slow, not permanently stuck.

## Race-entry pipeline (START RACE on race settings)

Order of waits and spans (see `RaceEntryProfile` labels in `js/perf/race-entry-profile.js`):

| Phase | Location | What holds time |
|-------|----------|-----------------|
| Sheet prep | `raceIntroFromSheet` | `awaitIntroWarm` if `gfx.warming()` or `gfx.warmQueued()` (~4085–4092) |
| Intro route | `raceIntro` | `introBuild` (cold world), `introWarm`, or `introGarage` + `introPrepare` |
| Shader bound | `awaitIntroWarm` | Spins on `gfx.warming()` / `warmQueued()` until done (~3728–3735) |
| Prepare parallel | `introPrepare` | `introPlan`, `introWarmPrograms` (another `awaitIntroWarm`), `lampBake` (30 s slice cap, ~3906–3908) |
| Garage | `studioDone` / `studioOpen` | Drive-out cinematic; `studioShown` mark splits wait vs playback |
| Flyby | `flyby` span | `loadingScreen.run` — **hardware keeps** world cinematic (`hasWorld`); software GL skips flyby (~4153) |
| Race build | `startRaceBody` | `ensureRaceSession`, stepped `loadTrack`, `warmCarAssets`, then **count** |
| Lights compile | `requestWarm` + `mirrorPrepare` | TLX `runProgramWarmStages`; `mirror-pass.js` `prepareRace` waits on `gfx.warm()` then mirror pass |

### Progress vs timeout verdict (each wait)

| Mechanism | Cap | Ends on | Applies during 75 s `menu` wait? |
|-----------|-----|---------|----------------------------------|
| `prepStall` / `PREP_STALL_MS` (30 s no progress) | 30 s | **Throw** → `PREPARATION FAILED` (~3741, 3732) | Only inside `awaitIntroWarm` loops | No failure announced on Device Farm → either progress moved (`warmStage`, `progressN`, pack state) or those loops were not the whole 75 s |
| `PREP_CEIL_MS` | 120 s | **Throw** | Same | Total tap→lights ~100 s **under** 120 s ceiling |
| `lampBake` loop | 30 s | **Break** loop only (~3907) | During intro prepare | Completion with partial bake, not full abort |
| `mirrorPrepare` timer | 30 s | **`finishPreparation(..., false, "timeout")`** (`mirror-pass.js` 534) | During **`state: "count"`** only | **Not** the 75 s menu window; runs at grid / lights |
| `programWarm` inside mirror | — | **`gfx.warming()` clears** | Countdown phase | October ledger: long `mirrorPrepare` often **included** program warm wait |

**Conclusion:** The Device Farm window is **not** explained by `mirrorPrepare`'s 30 s safety timer alone (wrong lifecycle phase). It **is** consistent with **long but progressing** WebGPU `compileAsync` work in TLX (`warmStage` advances per stage in `runProgramWarmStages`, `js/render/three/tlx.js` ~3756+) stacked across sheet wait + intro prepare + flyby + early race build. That matches October iPhone 14 WebGPU cold entry **18–43 s** on older builds, here **~2–4×** longer on a colder / fuller pipeline scope—not proven as a single 30 s timeout stall.

## Software GL reproduction (mechanism ranking, not phone timings)

Backend `three` on SwiftShader forces WebGL2; labels are **software GL**.

1. **`tests/specs/perf-race-entry.spec.js`** (`?fullIntro=1`, menu START RACE): race handoff to grid completed with **~130 s** wall wait on this VM (first `Wait for function` ~129.9 s in the 2026-12-06 run). Practice leg on the same run produced a full mark list (race leg completed before the practice assertion failed on an unrelated handoff expectation).

2. Representative **stage / mark order** on that path (practice leg; race uses the same intro stack with `entry:race`):

   - `begin:*` → `ui:cover` / `ui:painted`
   - `introBuild` **or** warm world path: `ensureScenery`, `awaitIntroWarm`, `loadTrackStepped`, `prepareMenuCarAssets`, `introPrepare` (`introPlan`, `introWarmPrograms`, `lampBake`)
   - `studioOpen` / `studioDone` / `studioShown`
   - `flyby:start` … `begin:startRace` … `flyby:end`
   - `startRaceBody` legs: `warmCarAssets`, `debrisPrime`, `gridCountdown`
   - `mirrorPrepare` / `rigWarm` at countdown

3. **Largest wall-clock buckets on software GL** (from mark ordering + known nesting in `race-entry-profile.js`): **`introBuild` + `introPrepare` + `studioDone` + `flyby`** before `gridCountdown`; **`awaitIntroWarm`** appears multiple times (sheet + `introWarmPrograms`); countdown **`programWarm`** nested in **`mirrorPrepare`**.

4. `node tools/shot/loading-probe.mjs` against `127.0.0.1:3456` **did not** reach grid in 300 s and returned an **empty** `raceEntryProfile` — use the Playwright CI harness (`run-playwright.mjs` / `perf-race-entry.spec.js`) with the fixture web server, not bare `http.server`, for profile capture.

## Comparison to prior art

- **#7706** — `PREP_STALL_MS` / `PREP_CEIL_MS` are progress-aware; do **not** raise caps to hide waits.
- **#3674** — Nested spans: sum `selfMs` for top-level time, not raw `ms`.
- **DEVICE-FARM-LEDGER** — iPhone 14 first WebGPU `programWarm` dominated; pre-#3604 `mirrorPrepare` sometimes ended at **30 s safety timer** when total warm exceeded 30 s (row 4).
- **#8841** (separate unit) — title idle menu warm; out of scope for this PR.

## Fixability from this repo (worker verdict)

| Hypothesis | Evidence | Fix in OWNED paths? |
|------------|----------|---------------------|
| Single 30 s timeout stall during menu wait | No `PREPARATION FAILED`; PREP_CEIL not hit | **No** — caps behaved as designed |
| `mirrorPrepare` safety timer eats 75 s | Timer only in `count` | **No** |
| Slow cold WebGPU compile (A15) | Pixel 21 s vs iPhone 75 s+; October 18–43 s vs now | **Perf**, not logic bug — needs on-device profile to pick span |
| Missing menu/title warm (#8841) | ~13 s on menu before sheet in DF | **Deferred** to #8841 |

**No code change** recommended without an iPhone `RaceEntryProfile` / `stageTable()` dump tying wall time to a specific span.

## What an iPhone rerun must capture

On a fresh unit, `?apex=1`, same `raceGrid` pin, first race, START RACE:

1. **Every 10 s until HUD visible:** `__apex.info()` (`state`, `warming`, `track`, `liveTicks`) and `__apex.menuPrep()` if available.

2. **Once at grid / on failure:**  
   - `__apex.raceEntryProfile()` (full marks + legs + `warmHistory`)  
   - `__apex.raceEntryStages()` (use **`selfMs`** for top offenders)  
   - `__apex.raceEntryStages().compile` (`fallback`, `waitMs`, `raceWarms`, `held`)

3. **If `state === "count"`:** `__apex.mirror().prep` (or successor) for post–program-warm mirror breakdown.

4. **Safari Web Inspector:** preserve console from START tap through grid; note any `PREPARATION FAILED` or `Shader preparation timed out`.

5. **TLX backend row:** `__apex.info()` gfx backend / `memState` warm history if exposed in probe build.

Label software-GL replays separately; they rank **mechanisms**, not iPhone seconds.

## Suggested decision for orchestrator (#8840)

- **Findings-only** on this branch (`Refs #8840`, not `Closes`).
- Next: either Device Farm rerun with the capture list above, or a scoped perf unit if a single span is implicated (e.g. duplicate full `introBuild` on cold tier grid).