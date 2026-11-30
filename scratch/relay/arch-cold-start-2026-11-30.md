Read at tip `3f87fef6` (contains `fdabaa92`). Architect session, read-only. Every timing marked **headless/software** comes from this container: Chromium on SwiftShader/llvmpipe, TLX with the WebGL2 pin. It ranks mechanisms and is not a phone number. iPhone numbers come from earlier device-farm notes (cited) or from the phone-bridge request at the end.

## TL;DR
- **#7700 is explained, from the code and one A/B measurement.** On a phone the title's garage prebuild is switched off (`phone-hold`), and his title scene is `photo` (a CSS image, no 3D). So the first GARAGE tap pays for the car build, the room build, the material-pack wait and the TLX program compile. Meanwhile `openGarage` lowers the loading screen and keeps `#game` hidden until the first successful garage draw. The transparent `#carsetup` then shows `body { background: --bg #0c0c14 }`, which reads as black.
- **Tap → first garage frame**, `tools/shot/garage-tap.mjs`, TLX, title `static`, headless/software:
  - prebuild **OFF** (what a phone gets): **2,581 ms** and **2,329 ms** (two runs);
  - prebuild **ON**: **37 ms** and **56 ms** (two runs).
  On an iPhone the cold WebGPU compile alone has measured tens of seconds (below).
- **The class behind it.** No single owner decides "may the canvas be shown, and if not, what covers it?". Each entry path re-implements it: `openGarage`, the three race-intro variants, the pit, TT results (#6390) and the title Home. Each one that forgets has a black window.
- **Recommendation: Option B.**
  - One presentation gate (the *curtain*) owns canvas visibility and the cover for every screen. A screen is revealed only by its own first real frame. This makes "never black or half-built" true by construction.
  - A budgeted readiness prewarm, phones included, removes the wasted seconds.

## Current-state map

```mermaid
flowchart TD
  A[first byte: index.html] --> B[295 eager scripts, 7.96 MB raw / 4.05 MB code]
  B --> C[renderer-boot: requestAdapter, TLX bind]
  C --> D{title Home scene}
  D -- garage/studio --> E[renderHome draws the bay every frame: garage programs warm]
  D -- track --> F[menu world build + hidden warm frames]
  D -- static/photo --> G[no 3D on the title]
  C --> H[idle: kickPack 3 s, LAZY_* prefetch 6-12 s]
  G --> I[GaragePrebuild.run title]
  I -- desktop, 3 s quiet --> J[car 318 ms, room 67 ms, 2 hidden frames + gfx.warm 5194 ms]
  I -- phone: phone-hold --> K[nothing]
  K --> L[GARAGE tap: openGarage]
  J --> L
  L --> M[loadingScreen.stop; #game hidden]
  M --> N{renderSetupPreview true?}
  N -- pack uploading / bay cap / gfx.warming --> O[canvas hidden over --bg: BLACK]
  O --> N
  N -- yes --> P[reveal: first garage frame]
  D --> Q[RACE!]
  Q --> R{introBuild / introWarm / introGarage}
  R --> S[introCover card + _studio.cardUp until studioShown]
  S --> T[drive-out 10.56 s] --> U[flyby 20 s FLY_MS] --> V[race]
```

| stage | where | measured cost | notes |
|---|---|---|---|
| eager shell | `tools/manifest.cjs`; `boot-load-budget.test.mjs` | 295 scripts, 7,960,049 B raw, 4,047,292 B code | `eagerScripts ≤ 295` with zero slack, so a new eager file is impossible. Any gate lives in an existing eager file |
| lazy groups | `js/core/lazy-bundles.js` | LAZY_SCENERY 2.2 MB, TRACK_BUILD 732 KB, RACE_SESSION 607 KB, RACE 277 KB (incl. garage data), RESULTS 102 KB, … | idle prefetch: garage data 6 s, light presets 8 s, race session 9 s, results 9.5 s, audio 12 s (`lazy-bundles.js:1159-1185`) |
| service worker | `sw.js:553-576, 1464-1476, 1516` | first visit: no benefit (no `clients.claim`; inferred from absence) | repeat visit: every script is local by ~0.6 s (docs/notes/LOAD-HUNT-2026-10-24.md). The asset pack is **not** precached (network-first, `sw.js:2013-2027`) |
| renderer bind | `js/render/renderer-boot.js` | repeat visit, 150 ms RTT, software: `requestAdapter` + `requestDevice` 0.8-1.7 s serial (LOAD-HUNT L2) | — |
| asset pack | `js/game.js:128-129` (kickPack on idle), `js/render/shared/assets.js:594-617, 762` | 6.03 MB on disk; phone LOW tier 128 px ≈ 0.57 MB | the garage waits on `packSettled` (`setup-camera.js:1119-1122`) and returns false. The race waits via `awaitPackSettled` (30 s) |
| GLB | — | none at boot, garage or race | the car is procedural. Pack `.bin` files are trackside props |
| TLX program warm | `tlx.js:3961` startProgramWarm, `:4294` pinPipelines; `game.js:2182` warmPrograms (key = track + tag) | garage hidden warm frames **5,194 ms** (headless/software). iPhone 14 WebGPU cold race warm **33.9-42.9 s** (scene 16.6, mirror 16.9), later **20.2 s** (docs/notes/DEVICE-FARM-ANALYSIS-2026-10-24.md rows 4, 6, 12) | pipelines are pinned for the session. A cold page load pays it all again (Safari keeps no pipeline cache across loads; inferred) |
| garage first frame | `openGarage` `game.js:9133-9161`, `render()` `:7300-7360`, `setup-camera.js:1109-1405` | 2,329-2,581 ms cold vs 37-56 ms prebuilt (headless/software) | GARAGE REFLECTIONS adds `garageProbe` (`setup-camera.js:1338`, gate `tlx.js:1714`, WebGPU only). Its programs compile on that first present (inferred) |
| race entry | `introBuild/introWarm/introGarage` `game.js:3866-3945`; `raceIntro` `:4018` | Mac: 32.6 s RACE!→race, 30.6 s of it fixed cinematics, real work under 1 s (docs/notes/RUNTIME-HUNT-RACE-ENTRY-2026-11-25.md). Phone: 38-40 s (#5835) | covered by `introCover` + `_studio.cardUp` until `studioShown` (`game.js:3753`) |

## Failure modes (each with its evidence)

| # | mode | evidence | status |
|---|---|---|---|
| F1 | **Cold GARAGE on a phone is black** (#7700) | `prebuild.js:83-89, 119, 310` (`phone-hold`). `prebuild.js:172-175`: only `#race-settings` counts as the settings surface, so title → GARAGE and select → GARAGE both go cold. `game.js:9134` `loadingScreen.stop()`. `:9147-9160` reveal only after a successful draw. `:7318-7320, 7354` re-hide while `warming()/warmQueued()`. `css/carsetup.css:35` transparent sheet; `tokens.css:218, 1026` `--bg #0c0c14`. Bryce's export: `homeScene: photo` (`experience.js:378`, a CSS image). A/B 2,329-2,581 vs 37-56 ms | CONFIRMED in code + headless A/B; phone length unmeasured |
| F2 | **Covers are per entry path, not structural.** 12 writes to `#game`/`#game-soft` visibility (`game.js` ×10, `experience.js:561, 682`). 23 `loadingScreen.stop()` call sites. Three intro variants, each with its own cover rules (`introCover`, `_studio.cardUp`, `heldWarm`, `menuBlank`, `garageWarmVeil`) | #6390 was the same class: the `results` early return came before the garage branch (fix #6396 added `!setupPreviewOn`). #7700 is the garage-from-menu path, which never got the race intro's card protocol | CONFIRMED (code) |
| F3 | **30 s cap with the card up.** `studioDone` throws "Garage preparation timed out" when `cardUp` lasts 30 s (`game.js:3773-3775`). A cold iPhone WebGPU warm has measured 33.9-42.9 s | can end a first race on PREPARATION FAILED, or count toward the extra ~8 s the phone spends on race entry | INFERRED: bridge request B |
| F4 | **The garage draw refuses without veiling.** `renderSetupPreview` returns false before drawing while the pack uploads (`setup-camera.js:1119-1122`) and on the phone bay cap (`:1127-1133`). render() then leaves visibility as it was. On phones `pinGarageRes` (0.72) resizes the backing store, which clears it | whatever the canvas last held, or a cleared (opaque black, `alpha:false`) buffer, shows. Not separately measured | INFERRED (code) |
| F5 | **Garage skip skips the flyby** (#7696). `studioSkip` `game.js:3762-3767` and `skipFly` `:4036`. introBuild / introWarm(cold) call `studioOpen` only when `_introSkip !== n` (`:3901, :3934`) | contradicts Bryce's #7696 contract. Already sent to the #7696 owner | CONFIRMED (code) |
| F6 | **First visit gets nothing from the SW**, and the 6 MB pack is network-first | `sw.js` (no `clients.claim`), `:2013-2027` | CONFIRMED (code); cost on cellular unmeasured |

## Options

**A. Curtain only (presentation gate).**
- One owner, inside `js/ui/loading-screen.js` (an eager file; the eager-script count has zero slack), with one API: `curtain.hold(owner, {cover})` and `curtain.shown(owner, frameKey)`.
- The gate alone writes `#game`/`#game-soft` visibility and decides the cover.
- A held screen shows its cover: the existing prep card, a garage plate, or the last good frame frozen. It never shows `--bg`.
- `render()` calls `curtain.shown()` only when a present actually drew for the owner's scene key (`renderSetupPreview` true, `studioShown`, menu warm drawn).
- Boot size: ~2-4 KB in an existing file. Complexity: medium (it migrates 12 writes and 6 entry paths). iPhone risk: low (DOM only, no GPU work added).
- Gives "never black" by construction. Does not remove any seconds.

**B. Curtain + readiness prewarm (recommended).**
- A, plus three changes.
  1. **Phone prebuild under a budget**, instead of the blanket `phone-hold`. Run the CPU steps (car 318 ms, room 67 ms, headless/software) while the title intro plays (`titleIntro: full`). Compile the garage programs at the first idle after the pack settles. Release under memory pressure / `pagehide`, or when a race starts, because the race garage rebuilds anyway.
  2. **Intent prefetch.** A `pointerdown` on GARAGE, the select car card or RACE! starts the same steps a few hundred ms before the click lands.
  3. **The 30 s card cap becomes progress-aware.** It times out only when no warm job, build or pack progress has happened for N s, instead of at a fixed 30 s (F3).
- Boot size: same as A plus ~1-2 KB. Complexity: medium-high.
- iPhone risk: medium.
  - ~11 MB held on the title (the reason for item 13 of PERF-KNOWN-WINS);
  - a compile on the title can hitch the intro animation.
  - Mitigations: compile only after the intro ends, and give a phone-specific kill switch (`apex26.garagePrewarm`, which already exists).
- Removes the 2.3-2.6 s (software) / multi-second (phone) wait for the common path and keeps the curtain as the floor.

**C. B + session-agnostic programs and a poster frame.**
- B, plus two changes.
  - Key the program warm by backend + quality + material set instead of by track (`warmPrograms` key at `game.js:2182`). Then one warm at boot covers title, garage and race for the session.
  - Persist a **poster**: the last garage frame as a JPEG in Cache Storage. The curtain shows it on a cold start until the first live frame.
- Boot size: +5-10 KB, plus storage of ~100-200 KB per poster.
- Complexity: high (material-set inventory across TLX/GLX/WGX; poster staleness when team or livery changes).
- iPhone risk: medium-high. A boot-time union compile is exactly what produced the 33.9-42.9 s iPhone 14 numbers. Moving it earlier helps only if it stays off the critical path.

## Recommendation

**B, in phases. A is phase 1 and is the structural fix; B's prewarm follows once the bridge numbers are in.** C's poster stays an option to measure after B. Its program-key change needs the bridge's per-stage compile split first.

Why not A alone: the curtain turns black into a cover, but Bryce also asked for "no extra seconds". With prebuild on, the garage tap measured 37-56 ms against 2,329-2,581 ms with it off. That lever already exists and is only switched off on phones.

## Phased plan (batch-sized rows)

### Phase 1: the curtain (structural)
## Members
- one worker
## Files
- `js/ui/loading-screen.js` (the curtain: `hold` / `shown` / `state()`, `#game`/`#game-soft` visibility, cover choice)
- `js/game.js` (`render()` reads the curtain; the 10 visibility writes become curtain calls)
- `js/ui/experience.js:561, 682`
- `types/game-ctx.d.ts`
- `js/agent/apex.js` (`__apex.curtain()` read hook)
- `tests/unit/curtain-vm.test.mjs` (new)
## Done when
- No file other than the curtain writes `#game`/`#game-soft` `style.visibility`. A source guard counts the writes and expects exactly the curtain's own.
- A VM test pumps frames for each entry while presents refuse (pack uploading, `warming()` true, bay cap):
  - title → garage
  - select → garage
  - pit → garage
  - TT results → garage
  - introBuild, introWarm and introGarage
- In every frame, the canvas is visible only if the owner's scene drew, and otherwise a cover is up. It fails on base for title → garage (F1).
- `__apex.curtain()` reports the owner, whether a cover is up and ms since hold.

### Phase 2: garage entries adopt the curtain (closes #7700 if its owner has not already)
## Members
- the #7700 worker (session_017Yzwxw8YeJq5ARjbjWPNUN), or a phase-1 follow-up
## Files
- `js/game.js` (`openGarage`)
- `js/garage/setup-camera.js` (`renderSetupPreview` refusals report their reason to the curtain)
- `js/garage/prebuild.js` (`firstFrame` also records `coveredMs`)
## Done when
- Garage opened cold, prebuild off: zero presented frames where the curtain reports neither a cover nor a drawn garage frame.
- `firstFrame.coveredMs` is logged.
- The routed garage specs pass on CI.

### Phase 3: progress-aware intro cap (F3)
## Members
- one worker, after bridge request B
## Files
- `js/game.js` (`studioDone` cap, `awaitIntroWarm`)
- `js/perf/race-entry-profile.js` (a `studioWait` stage, i.e. hunt row #5 of RUNTIME-HUNT-RACE-ENTRY)
## Done when
- The cap fires only after N s with no warm, build or pack progress.
- A VM test with a 45 s simulated warm that keeps reporting progress reaches the garage and does not throw "Garage preparation timed out". It fails on base.

### Phase 4: phone prebuild under a budget + intent prefetch
## Members
- one worker, after bridge request A
## Files
- `js/garage/prebuild.js` (the phone plan replaces the blanket `phone-hold`: CPU steps after the title intro, programs at idle after `packSettled`, release on `pagehide`/race start)
- `js/game.js` (`pointerdown` intent on `#mb-garage`, the select car card and RACE!)
- `tests/unit/garage-prebuild*.test.mjs`
## Done when
- Headless/software with phone emulation (`isMobile`), cold title → GARAGE `firstFrame.tapMs` is at most 10× the prebuilt figure. Base: 2,329-2,581 ms vs 37-56 ms.
- The title holds no more than the PERF item-13 budget after release.
- A bridge re-measure on Bryce's iPhone shows the black window gone and reports tapMs.

### Phase 5 (option, decide after phase 4): poster frame and session-keyed programs (Option C)
## Members
- architect + one worker
## Files
- `js/garage/setup-camera.js`, `sw.js` (poster cache), `js/game.js` (`warmPrograms` key), `js/render/three/tlx.js`
## Done when
- Bryce chooses, with the phase-4 bridge numbers in hand (`needs-decision`).

## Phone-bridge request (not run; for the device-check queue #7149)

Bryce's iPhone 15, live build, his own settings: THREE PATH WEBGPU, GRAPHICS HIGH, GARAGE REFLECTIONS on, title `photo`. Swipe the app closed and relaunch it for a true cold start, then link (CLAUDE LINK). Each step goes after a fresh hello.

**A. Cold GARAGE from the title.** Relaunch → link → hello, then:
```apex-cmd
{"cmd":"batch","args":{"steps":[{"cmd":"facts"},{"cmd":"call","args":{"method":"garagePrebuild"}},{"cmd":"tap","args":{"id":"mb-garage"}},{"cmd":"wait","args":{"ms":500}},{"cmd":"snap","args":{"w":320}},{"cmd":"wait","args":{"ms":1500}},{"cmd":"snap","args":{"w":320}},{"cmd":"wait","args":{"ms":3000}},{"cmd":"snap","args":{"w":320}},{"cmd":"wait","args":{"ms":10000}},{"cmd":"call","args":{"method":"garagePrebuild"}},{"cmd":"call","args":{"method":"tlxMem"}}]}}
```
Read back:
- `garagePrebuild().blockers`: expect `phone-hold`;
- `firstFrame.tapMs` / `workMs`;
- `tlxMem()` warm record (compile ms);
- whether the three snaps are black.

Repeat once after a relaunch with GARAGE REFLECTIONS off. The difference is the cost of `garageProbe`.

**A2. Cold select → GARAGE.** Relaunch → link, then `{"cmd":"nav","args":{"flow":"race","entry":"select"}}`, then the car card's GARAGE (`tap` by its visible text), then the same snaps and `garagePrebuild` read.

**B. Cold RACE! entry.** Relaunch → link, then `{"cmd":"plan","args":{"name":"raceSample","args":{"track":"monza","seconds":5}}}`, then `{"cmd":"call","args":{"method":"raceEntryStages"}}`. Read:
- `introPrepare`, `awaitIntroWarm` and `studioDone` (does it come near the 30 s card cap, F3?);
- whether "PREPARATION FAILED" appeared.

Record everything in `docs/notes/` with the hello's `facts.sha`.

## Coordination
- #7700 owner (session_017Yzwxw8YeJq5ARjbjWPNUN): sent F1 with file:line evidence. Phase 2 is the structural form of that fix.
- #7696 owner (session_017YzwxxPeWp5ytjWdPtULPk): sent F5.

## Evidence files
- `artifacts/garage-tap/2026-11-30T11-08-04-556Z.json`, `artifacts/logs/arch-garage-tap.log` (container; tap A/B, TLX, `--scene static`: 2 runs per arm)
- Not run: any Playwright spec (rule 5); any iPhone measurement (bridge request above); GLX comparison of the tap.


---
_Generated by [Claude Code](https://claude.ai/code)_
