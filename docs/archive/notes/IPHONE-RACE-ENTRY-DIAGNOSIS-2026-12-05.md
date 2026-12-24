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

3. **`track: null` in `__apex.info()`** — `info().track` is **null for the whole menu phase** even when a flyby world is loaded: it is set only when `AgentRace.raceOrCount(G)` is true (`js/agent/apex.js` ~345–351). So the Device Farm `{ track: null }` reading does **not** prove the circuit failed to build; use `__apex.menuPrep()`, loading phases, or `RaceEntryProfile` marks to see build progress.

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

| Mechanism | Cap | Ends on | Menu-phase (75 s window)? | Verdict on Device Farm sample |
|-----------|-----|---------|---------------------------|------------------------------|
| `prepStall` / `PREP_STALL_MS` (30 s no progress) | 30 s | **Throw** → `PREPARATION FAILED` (~3741, 3732) | Only inside `awaitIntroWarm` loops | No prep failure announced → progress moved or other phases dominated wall time |
| `PREP_CEIL_MS` | 120 s | **Throw** | Same loops | Tap→lights ~100 s **under** ceiling |
| `lampBake` loop | 30 s | **Break** loop only (~3907) | During `introPrepare` | Partial bake allowed; not full abort |
| `mirrorPrepare` timer | 30 s | **`finishPreparation(..., false, "timeout")`** (`mirror-pass.js` 534) | **No** — needs `state: "count"` | Not the menu wait |
| `programWarm` inside mirror | — | **`gfx.warming()` clears** | **No** — countdown | October ledger: cost often **inside** `mirrorPrepare` at lights |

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
- **#8841** — title idle menu warm (Device Farm rerun posted 2026-12-06; see below).

## Rerun result (2026-12-06)

Device Farm run `apex-deep-d2-iphone14-8841-2026-12-05` (Dec 6 ~12:18 AM PT; Apple iPhone 14, iOS 27.0, Safari). ARN: `arn:aws:devicefarm:us-west-2:768807471790:run:e7248d2e-92b9-4ff9-8bdd-067e91251b11/07e01ecd-36f6-466e-8ae0-ec9eac1c8530`. Live site sha `f43a145280b613e3059474d8c78a3a0327a52072`.

**backend three WebGPU — menu windows**

| Window | fps | p50 | p95 | max |
|--------|----:|----:|----:|----:|
| Old: 5 s from `state === "menu"`, no settle | 40.3 | 17 ms | 56 ms | **551 ms** |
| New: `menuPrepReady()` + 3 s settle, then 5 s | 60.0 | 17 ms | 17 ms | 18 ms |

Time from `state === "menu"` to `menuPrepReady()`: **58.174 s**.

The original **3.5 fps** / p95 1628 ms in the first 5 s **did not reproduce** on this rerun. After `menuPrepReady()` plus 3 s, the menu held **60.0 fps** (p95 17 ms). The **551 ms** hitch in the old (no-settle) first 5 s window remains the open performance item on **#8840**.

## Fixability from this repo (worker verdict)

| Hypothesis | Evidence | Fix in OWNED paths? |
|------------|----------|---------------------|
| Single 30 s timeout stall during menu wait | No `PREPARATION FAILED`; PREP_CEIL not hit | **No** — caps behaved as designed |
| `mirrorPrepare` safety timer eats 75 s | Timer only in `count` | **No** |
| Slow cold WebGPU compile (A15) | Pixel 21 s vs iPhone 75 s+; October 18–43 s vs now | **Perf**, not logic bug — needs on-device profile to pick span |
| Missing menu/title warm (#8841) | Rerun: steady 60 fps after ready+3 s; 551 ms hitch in first 5 s pre-ready | **#8840** tracks the hitch; profile capture still needed for race entry |

**No code change** recommended without an iPhone `RaceEntryProfile` / `stageTable()` dump tying wall time to a specific span.

## What an iPhone rerun must capture

On a fresh unit, `?apex=1`, same `raceGrid` pin, first race, START RACE:

1. **Every 10 s until HUD visible:** `__apex.info()` (`state`, `warming`, `liveTicks` — **`track` stays null on menu**), plus `__apex.menuPrep()` / loading `data-phase` when available.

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
- **#8841** rerun (2026-12-06) closed the title steady-menu question; **551 ms** in the first 5 s before settle stays on **#8840**.
- Next: Device Farm rerun with the **race-entry** capture list above, or a scoped perf unit if a single span is implicated (e.g. duplicate full `introBuild` on cold tier grid).