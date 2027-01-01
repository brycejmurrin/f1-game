# Apex 26 — Architecture & Module Contract

The game runs on plain JS, CSS and HTML. `node tools/serve.mjs` generates
the required site files before serving them. The runtime has zero npm
dependencies. Every `devDependency` is test- or tooling-only (Playwright the
harness, jsQR to verify the QR encoder in tests, espree/eslint-scope for the
source audits, sharp and typescript for tooling — never shipped). Vendored
libraries DO ship, under `vendor/` (each directory name carries its version),
each loaded only by the feature that needs it: three.js (TLX backend), Rapier
(`js/physics/debris-world.js`), Trystero (the Nostr room-code rendezvous), jsQR
(the answer-code camera scan) and the dev-only GPU capture tools
(`vendor/gpu-capture/`, `js/agent/apex-gpu-capture.js`). Served as
static files (GitHub Pages). Most runtime scripts under `js/` use an IIFE
that exposes one global. The math utilities in `js/core/mat4.js` expose
both `M4` and `V3`. Vendored addons may use their upstream module format.

> **New here?** Start with [ARCHITECTURE-MAP.md](ARCHITECTURE-MAP.md) (boot path,
> layer map, where to edit). This file is the module **contract** — what each
> module is and what it may assume. Verified defects: [BUGS.md](BUGS.md). For an
> assessment of how the project is built, what the no-build-step bet costs, and
> the register of known defects (fixed and deferred), see
> [notes/ARCHITECTURE-REVIEW.md](notes/ARCHITECTURE-REVIEW.md).

Modules are grouped by domain directories (there is **no** `js/game/` folder —
that path was dissolved in the 2026-09 tree restructure; see
[ARCHITECTURE-MAP.md](ARCHITECTURE-MAP.md)): `js/render/` (renderers),
`js/track/` (the track **engine** — shared spline/mesh/scenery code),
`js/circuits/` (one circuit **data** file per `CIRCUITS` entry in `tools/manifest.cjs`), `js/car/` (car geometry,
liveries, parts), `js/physics/`, `js/race/`, `js/ui/`, `js/audio/`,
`js/camera/`, `js/career/`, `js/input/`, `js/lighting/`, `js/net/`,
`js/data/` (API clients + data hub), `js/agent/`, plus `js/core/` and the
`js/game.js` entry at the root.

**`tools/manifest.cjs` is the single source of truth for load order.** The
`<script>` tag block in `index.html`, the `tools/carview.html` tags, sw.js's
optional precache seed and `js/roster.js` (the lazy rosters `js/game.js`
injects at runtime, one frozen `ApexRoster` global) are all GENERATED from it
by `tools/gen/gen-shell.mjs`; `tests/unit/load-order.test.mjs` (run via
`npm run test:tooling-fast`) asserts every generated block is byte-identical
to a fresh run. `js/roster.js` is a build product, not committed (`BUILT_PATHS`,
gitignored): `tools/gen/ensure-built.mjs` builds it in every checkout and the deploy stage. Adding a file means an entry in `FULL` (the eager shell) or in one of the
tagless rosters the manifest exports — `DEFERRED` (the renderer backends), `LAZY_AGENT`
(`apex.js` / `agentview*` — injected when `wantAgentSurface()` in `js/core/lazy-bundles.js` says so),
`LAZY_RACE`, `LAZY_SCENERY` (`js/circuits/scenery/<id>.js`, fetched per build) and the other
`LAZY_*` lists (see `module.exports` in `tools/manifest.cjs`), each with its `*_EDGES` list for
eval-time dependencies. The abbreviated sketch below is a subset;
consult the manifest for the full, current order:

```
js/core/log.js                -> Log        (levelled logging; loads FIRST)
js/core/mat4.js               -> M4, V3
js/render/shared/glx-facade.js -> GLX   (the stable GLX identity + eval-time mobile tier)
js/render/gfx.js         -> Gfx        (renderer selection seam; the GLX, WGX
                                        and TLX backends are DEFERRED — no script
                                        tag, injected at boot for the resolved pick)
js/render/renderer-boot.js -> RendererBoot (backend selection, boot canary, fallback)
  DEFERRED.webgl2: js/render/glx/shaders/* -> GLXChunks, GLXShaders (pure data, before glx.js)
                   js/render/glx/glx.js + glx/* (explicit WebGL2 renderer + fallback passes)
js/data/teams.js          -> Teams      (2026 grid data + TIER_V pace ladder + the MY TEAM seed)
js/track/*               -> the track engine (spline, mesh, scenery, markings…)
js/circuits/*.js         -> TrackDefs  (one def per circuit; its scenery(api) closure is
                                        split to js/circuits/scenery/<id>.js, fetched per build)
js/track/tracks.js       -> Tracks     (engine shell: LIST + build/buildPaced; def factory js/track/core/def.js TrackDef.fromRaw)
js/car/*                 -> Car3D, Liveries, LiveryTex, Parts, Ghost
js/physics/* / js/race/* / js/ui/* / js/audio/* / js/camera/* / …
                         -> extracted create(G) subsystems (Input, GameAudio,
                            GameHud, RaceControl, …) — domain dirs, not js/game/
js/data/*                -> F1API, DataHub + tab modules
js/game.js               -> (main, self-executing)
```

Conventions: `const` + `camelCase`, constants `UPPER_CASE`, colors are
`[r,g,b]` floats 0–1, angles in radians, distances in meters, world space is
**+Y up**, car/track local forward is the spline tangent. No ES modules, no
`import`/`export`, no `async` top-level. Each file starts with
`"use strict";` inside its IIFE. localStorage keys prefixed `apex26.`.

## Module index (generated)

Every file `tools/manifest.cjs` loads, grouped by directory, with the global
it assigns, the roster that loads it and the first sentence of its header
comment. GENERATED by `node tools/gen/gen-arch-table.mjs` (`--check` is the drift
gate, `tests/unit/gen-arch-table.test.mjs`; `npm run gen:docs` regenerates it
with the other generated docs): edit the file's header, then regenerate. The
per-module **contract** prose in the sections below is hand-written and stays
the contract — this index is the map, and it is what a directory move
regenerates rather than a table anyone re-types.

<!-- @gen-arch:modules -->
_Module index over 35 directories, in load order. `tag` = a `<script>` in index.html (FULL); every other roster is injected by js/game.js when needed._

**`js/core/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `log.js` | `Log` | tag | levelled namespaced logging (global Log). |
| `dev-flags.js` | `DevFlags` | tag | DevFlags: one registry for boot-time URL / localStorage toggles. |
| `scopes.js` | `Scopes` | tag | Scopes: WHEN a lifecycle transition clears what (#6920 U2.1, #6949). |
| `mat4.js` | `M4` | tag | column-major 4x4 matrix + vec3 helpers, plus the SCALAR helpers modules share (M4.clamp / lerp / wrapDelta / wrapIndex / clamp01 / smoothstep / smoothEdge,… |
| `hash32.js` | `Hash32` | tag | stateless FNV-1a + murmur-style mix for career, daily challenge, and driver ratings. |
| `clipboard.js` | `ApexClipboard` | tag | one clipboard write/read home. navigator.clipboard + textarea execCommand fallback for plain http / older WebKit. |
| `native.js` | `Native` | tag | native-shell detect (Electron preload + Capacitor). |
| `native-download.js` | `NativeDownload` | tag | blob:<a download> → Capacitor Filesystem + Share (no bundler). |
| `script-loader.js` | `ScriptLoader` | tag | ScriptLoader: extracted runtime orchestration. |
| `menu-sheet-gate.js` | `MenuSheetGate` | tag | defer menu prep while an interactive menu sheet is open. |
| `lazy-bundles.js` | `LazyBundles` | tag | LazyBundles: extracted runtime orchestration. |
| `wake-lock.js` | `RaceWakeLock` | tag | RaceWakeLock: asynchronous screen wake-lock ownership. |
| `save-schema-registry.js` | `SaveSchemaRegistry` | tag | SaveSchemaRegistry: manifest of every apex26.* persistence key. |
| `store.js` | `GameStore` | tag | persistence for js/game.js: the cached localStorage wrapper (`store`, all keys prefixed "apex26.", plus the uncached raw-string lane the settings panels… |
| `i18n-pseudo.js` | `I18nPseudo` | tag | pseudo-locale expansion for layout stress (en-XA). |
| `i18n.js` | `I18n` | tag | gettext-style I18n: English defaults at the call site, optional locale JSON. |
| `dom-apply.js` | `I18nDom` | tag | apply data-i18n / data-i18n-attr when the active language is not plain English. |
| `sim-state.js` | `SimState` | LAZY_RACE_SESSION | SimState: ONE definition of "the simulation state" (#6860 phase 1, decision B). |

**`js/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `roster.js` | `ApexRoster` | tag | GENERATED by tools/gen/gen-shell.mjs from tools/manifest.cjs. |
| `game.js` | `—` | tag | main game: state machine, physics, AI, race logic. |

**`js/render/shared/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `glx-facade.js` | `—` | tag | stable renderer handle and the device tier required at script evaluation. |
| `light-budget.js` | `LightBudget` | tag | LightBudget: the ONE source for point-light slot counts. |
| `post-common.js` | `PostCommon` | tag | PostCommon: backend-neutral post-chain helpers that were cloned verbatim into glx/post.js, wgx.js and tlx-post.js. |
| `canvas-css-size.js` | `CanvasCssSize` | tag | one cached CSS-box reader for every renderer. |
| `lamp-chunks.js` | `LampChunks` | tag | shared per-chunk lamp table bake (LampChunks). |
| `frustum.js` | `Frustum` | tag | shared frustum cull math (Frustum). |
| `inst-cells.js` | `InstCells` | tag | InstCells: shared cell-set key cache for GLX + WGX + TLX cullInstances. |
| `vertex-pack.js` | `VertexPack` | tag | packed world vertex channels. |
| `chunk-bins.js` | `ChunkBins` | tag | ChunkBins: the ONE spatial binning of chunked world meshes. |
| `gltf.js` | `GLTF` | tag | Binary glTF (.glb) loader. |
| `assets.js` | `Assets` | tag | Assets: the baked asset pack loader. |
| `driving-line.js` | `DrivingLine` | tag | DrivingLine: the suggested-line ribbon every racing game draws on the road, as DATA. |
| `compatibility-recovery.js` | `GfxRecovery` | tag | a player-controlled escape from a known failed WebGPU renderer. |
| `shadow-pass.js` | `ShadowPass` | tag | ShadowPass: the three shadow-map passes out of js/game.js — the snap-cached SUN map (terrain + road ribbons + props, rebuilt when the camera crosses a… |
| `mirror-pass.js` | `MirrorPass` | tag | HUD rear-view mirror and broadcast picture-in-picture. |
| `lod-select.js` | `LodSelect` | DEFERRED:webgl2 | LodSelect (#6547 step 6): THE per-frame cell pick for instanced batches. |
| `soft-waiters.js` | `SoftWaiters` | DEFERRED:three | SoftWaiters: the one blit-generation waiter core. |
| `lamp-streak.js` | `LampStreak` | DEFERRED:three | LampStreak: wet-night lamp streaks (#13587) — the analytic stretched reflection TLX's road shader draws where SSR is shed. |
| `puddles.js` | `Puddles` | LAZY_AGENT | Puddles: the ONE reference for the standing-water mask the three lit shaders hand-mirror (GLX glsl-lit.js, TLX tsl-lit.js, WGX wgsl-chunks.js). |
| `snow-cover.js` | `SnowCover` | LAZY_AGENT | SnowCover: the ONE reference for the snow ground-cover mask the lit shaders hand-mirror (GLX glsl-lit.js, TLX tsl-lit.js). |
| `mesh-detail-subdivide.js` | `MeshDetailSubdivide` | LAZY_TRACK_BUILD | MeshDetailSubdivide: the Loop and modified-Butterfly body of MeshDetail.subdivide (creases, corners, limit, keepBounds). |
| `mesh-detail.js` | `MeshDetail` | LAZY_TRACK_BUILD | MeshDetail: the shared geometry-refinement kit for procedural meshes (subdivide, bevel, normals, simplify). |
| `gfx-hi.js` | `GfxHi` | LAZY_GFX_HI | GfxHi: the desktop EXTREME / CINEMA render and perf extras (GfxQuality.detail() >= 2). |
| `strip.js` | `PngStripCore` | LAZY_PACK_DECODE | PngStripCore: the one pack-strip PNG reader (#7926 m11, #8341 row 6). |
| `pack-decode.js` | `PackDecode` | LAZY_PACK_DECODE | PackDecode: the page side of the one pack-strip reader (#7926 m11). |

**`js/perf/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `gfx-escalation.js` | `GfxEscalation` | tag | GfxEscalation: when a backend exhausts its ctx-lost reload budget, decide between the terminal Graphics unavailable panel and an in-tab title-menu recovery… |
| `governor.js` | `PerfGov` | tag | adaptive-performance governor + mobile crash sentinel for js/game.js. |
| `menu-teardown.js` | `MenuTeardown` | tag | MenuTeardown: software-GL readback cover, sync-task probes, and UI-yield helpers for quit-to-menu and garage-close teardown. |
| `menu-quit-tail.js` | `MenuQuitTail` | tag | deferred quit-to-menu tail (js/game.js quitToMenu after #overlay is up). |
| `loop-health.js` | `LoopHealth` | tag | LoopHealth: the frame-loop fault policy and the one heartbeat that outlives the loop. |
| `render-rate.js` | `RenderRate` | tag | RenderRate: draw every second requestAnimationFrame when a PHONE's display delivers rAF at 100 Hz or more. |
| `spans.js` | `PerfSpans` | tag | PerfSpans: the per-subsystem frame budget. begin(name)/end(name) bracket a phase of the frame loop (game.js tickBody: frame, input, physics, ai, collide,… |
| `race-entry-profile.js` | `RaceEntryProfile` | tag | RaceEntryProfile: the race-entry stopwatch OUTSIDE the track build. |
| `title-warm.js` | `TitleWarm` | tag | TitleWarm: the race world's prep and program warm on an idle TITLE (A·W50, 2026-10-25). |
| `quality-preset.js` | `GfxQuality` | tag | GfxQuality: the GRAPHICS quality PRESETS (LOW / MEDIUM / HIGH / ULTRA / EXTREME / APEX) — their tier floor on the PerfGov shedding ladder, the… |
| `renderer-picker.js` | `RendererPicker` | tag | RendererPicker: the RENDERER control in SETTINGS > DISPLAY. |
| `metrics-overlay.js` | `GameMetrics` | tag | GameMetrics: toggleable in-game FPS / car / log overlay. |
| `three-inspector.js` | `ThreeInspector` | LAZY_AGENT | ThreeInspector: OPT-IN dev panel, the official three.js Inspector (Performance / Memory / Timeline / Viewer / Parameters / Console) on the TLX renderer. |
| `gfx-debug-overlay.js` | `GfxDebug` | LAZY_DEV | GfxDebug: ON-SCREEN GFX DIAGNOSTIC (?gfxdebug=1 / apex26.gfxDebug="1"). |
| `thermal-drift.js` | `ThermalDrift` | LAZY_PERF | ThermalDrift: a pure, clock-free helper for a phone that throttles over a long session (#2652). |
| `soak-run.js` | `SoakRun` | LAZY_PERF | SoakRun: the hands-free half of PhoneRecorder (AUTO SOAK). |
| `gpu-test-run.js` | `GpuTestRun` | LAZY_PERF | GpuTestRun: the one-tap GPU TEST on a real phone (SETTINGS > METRICS > PHONE TEST > GPU TEST). |
| `phone-recorder.js` | `PhoneRecorder` | LAZY_PERF | PhoneRecorder: a phone-only soak recorder (issue #1633). |
| `bench-capture.js` | `BenchCapture` | LAZY_PERF | BenchCapture: the profiling record BENCHMARK (js/perf/bench-run.js) writes beside its frame stats. |
| `bench-summary.js` | `BenchSummary` | LAZY_PERF | BenchSummary: the pure arithmetic BENCHMARK (js/perf/bench-run.js) reads its results file by. |
| `bench-run.js` | `BenchRun` | LAZY_PERF | BenchRun: SETTINGS > GRAPHICS > BENCHMARK, a hands-free device benchmark with a results file. |
| `metrics-panel.js` | `GameMetricsPanel` | LAZY_PERF | GameMetricsPanel: the METRICS overlay panel (snapshot + painter). |

**`js/render/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `gfx.js` | `Gfx` | tag | Gfx: the renderer backend seam. |
| `renderer-boot.js` | `RendererBoot` | tag | RendererBoot: extracted runtime orchestration. |

**`js/data/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `teams.js` | `Teams` | tag | Teams: hardcoded, verified 2026 grid (11 teams, 22 drivers). |
| `driver-ratings.js` | `DriverRatings` | tag | DRIVER RATINGS: the five-axis skill table for the 2026 grid. |
| `legends.js` | `Legends` | tag | LEGENDS: twelve historic drivers, their record, a tribute livery and the period car each of them raced. |
| `settings-defaults.js` | `SettingsDefaults` | tag | Global factory preferences. |
| `garage-defaults.js` | `GarageDefaults` | tag | GarageDefaults: the SHIPPED DEFAULT garage (parts, liveries, setups, team/driver) in one file, as data. |
| `garage-entrance-motion.js` | `GarageEntranceMotionData` | LAZY_RACE | Blender evaluated entrance curves. |
| `garage-departure-motion.js` | `GarageDepartureMotion` | LAZY_RACE_SESSION | Blender-authored departure transforms. |
| `tab-utils.js` | `DataTabUtils` | LAZY_DATA | shared Data Hub driver colors, lane identity counts, the OpenF1 live-window test and the hub's DOM helpers. |
| `api-transport.js` | `F1Transport` | LAZY_DATA | paced API transport: bounded bodies, cache, timeouts, retries and cancellation. |
| `api.js` | `F1API` | LAZY_DATA | F1API: Jolpica + OpenF1 endpoint mapping and session cache policy. |
| `telemetry-context.js` | `DataTelemetryContext` | LAZY_DATA | optional lap context, retained separately from interpolated display samples. |
| `telemetry-replay.js` | `DataTelemetryReplay` | LAZY_DATA | width-aware telemetry replay sharing the chart's clock and lifecycle. |
| `telemetry-model.js` | `DataTelemetryModel` | LAZY_DATA | telemetry channels, lane identities and GPS/distance interpolation. |
| `telemetry-render.js` | `DataTelemetryRender` | LAZY_DATA | telemetry canvas layers, frame compositing, delta chart and track map. |
| `telemetry-player.js` | `DataTelemetryPlayer` | LAZY_DATA | telemetry transport, scrub interaction, playback, gauges and accessible summary. |
| `telemetry-view.js` | `DataTelemetryView` | LAZY_DATA | telemetry DOM layout, lane legends, stint tables and responsive canvas sizing. |
| `telemetry.js` | `DataTelemetry` | LAZY_DATA | telemetry tab controller: selection, async lap loading and popup lifecycle. |
| `trace-store.js` | `DataTraceStore` | LAZY_DATA | on-device store for gathered circuit traces. |
| `export.js` | `DataExport` | LAZY_DATA | the data hub's EXPORT tab (dev tool): gathers one fast-lap GPS trace per circuit from OpenF1 and downloads a ZIP of the traces JSON plus a labelled map PNG… |
| `schedule.js` | `DataSchedule` | LAZY_DATA | — (no header comment) |
| `ics.js` | `DataIcs` | LAZY_DATA | the Schedule tab's calendar export: an RFC 5545 VCALENDAR string built from the cached Jolpica schedule. |
| `standings.js` | `DataStandings` | LAZY_DATA | — (no header comment) |
| `results.js` | `DataResults` | LAZY_DATA | the data hub's RESULTS tab: classification for ANY session of any 2023+ weekend (practice, qualifying, sprint, race), not just the latest Grand Prix. |
| `live.js` | `DataLive` | LAZY_DATA | the data hub's LIVE tab: polls OpenF1 for the running session's positions/gaps/weather. mergePositionBatch/mergeIntervalBatch fold a delta batch onto… |
| `real-race-script.js` | `DataRealRaceScript` | LAZY_DATA | pure OpenF1 race-script builder. |
| `real-race-fetch.js` | `DataRealRaceFetch` | LAZY_DATA | real-race session cache and position traces. |
| `real-race-tab.js` | `DataRealRace` | LAZY_DATA | DATA HUB WATCH & DRIVE tab. |
| `session-select.js` | `DataSessionSelect` | LAZY_DATA | Data Hub session picker and the shared YEAR / GP / SESSION selection. |
| `hub.js` | `DataHub` | LAZY_DATA | DataHub: F1 data overlay (#datahub). |
| `circuit-lore.js` | `CircuitLore` | LAZY_AUDIO | CIRCUIT LORE: the thing about each circuit a broadcast would say. |

**`js/career/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `team-identity.js` | `CareerTeamIdentity` | tag | Per-career MY TEAM appearance. |
| `save-migrate.js` | `SaveMigrate` | tag | versioned save migration (SaveMigrate). |
| `restore-points.js` | `CareerRestorePoints` | tag | CareerRestorePoints — bounded local history at explicit round/import boundaries. |
| `career-planning.js` | `CareerPlanning` | tag | Career planning: pure projections and bounded choices; never changes Parts legality. |
| `career-market.js` | `CareerMarket` | tag | CAREER driver market: the winter seat swaps (career.moves), market value, the offer ladder, and the live silly-season rumours. |
| `career.js` | `Career` | tag | CAREER core: the `apex26.career.<flavour>.0..2` saves (three DRIVER slots and three MY TEAM slots, one live at a time), the credits economy, driver an… |
| `season-cal.js` | `SeasonCal` | tag | the SEASON CALENDAR and the WEEKEND FORMAT: which circuits a standalone championship visits and in what order, whether the weekend qualifies, whether … |
| `badges.js` | `Badges` | tag | LICENCE BADGES: local achievements unlocked from facts the game already computes (a classified result, a pole, a daily streak), persisted at `apex26.badges`. |
| `career-ui-boot.js` | `CareerUI` | tag | CAREER screen boot stub (FULL). |
| `season-ui.js` | `SeasonUI` | tag | the SEASON SETUP screen (#season-setup): the calendar the player races and the format they race it under. |
| `custom-team.js` | `CustomTeam` | tag | MY TEAM: load/sync, customize dialog, emblem upload. |
| `rival-heat.js` | `RivalHeat` | LAZY_RACE_SESSION | RivalHeat: the contract rival's grudge against the player (#13592). |
| `career-backup-merge.js` | `CareerBackupMerge` | LAZY_CAREER_UI | CAREER BACKUP MERGE: how an imported backup's standalone extras meet this device's (#7879 / #7351 C5, carved from career-backup.js). |
| `career-backup.js` | `CareerBackup` | LAZY_CAREER_UI | CAREER BACKUP: versioned export/import of all six career slots (plus optional standalone season / badges / daily and the MY TEAM identity). |
| `career-guide.js` | `CareerGuide` | LAZY_CAREER_UI | the career guide's COPY (LAZY_CAREER_UI, #9277 m1): HOW CAREER WORKS and HOW MY TEAM WORKS, and the two modes-screen cards that open them. |
| `career-planning-ui.js` | `CareerPlanningUI` | LAZY_CAREER_UI | Read-only Career planning cards and explicit local save recovery actions. |
| `career-setup-ui.js` | `CareerSetupUI` | LAZY_CAREER_UI | the NEW CAREER setup panes (LAZY_CAREER_UI, #7879 m3): CAREER TYPE, the team or hire grid, the driver form, THE SEAT, YOUR PROMISE, CALENDAR and BEFORE YOU… |
| `career-ui.js` | `CareerScreen` | LAZY_CAREER_UI | the CAREER screen (#career), LAZY_CAREER_UI. |
| `regulations.js` | `Regulations` | LAZY_CAREER | career regulation eras. |
| `ai-dev.js` | `CareerAiDev` | LAZY_CAREER | AI constructor part development over career winters. |
| `experience.js` | `CareerExperience` | LAZY_CAREER | CareerExperience: race brief, real season story and management navigation. |
| `career-objectives.js` | `CareerObjectives` | LAZY_CAREER | CareerObjectives: the round brief (#9277 m2, out of career.js). |
| `licence.js` | `DriverLicence` | LAZY_CAREER | DRIVER RATING and SUPER LICENCE (#13595). |
| `save-file.js` | `SaveFile` | LAZY_SAVES_DATA | SAVE FILE (#6602 P2/P3, phases 4-5; #7933 m1-m2). |
| `career-media.js` | `CareerMedia` | LAZY_RESULTS_SHEET | CareerMedia: post-race press — one question, three answers (#13577). |
| `career-media-ui.js` | `CareerMediaUi` | LAZY_RESULTS_SHEET | CareerMediaUi: post-race press card on the results sheet (#13577). |

**`js/ui/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `dom.js` | `Dom` | tag | Dom: the DOM/format helpers every DOM-built screen shares (el / h / writer / paintFold / fmtLap / fmtRaceClock / fmtGap / isDesktop / safeInsets / FOCUSABLE). |
| `title-fx.js` | `TitleFx` | tag | TitleFx: title-screen motion, wash and the background drawing. |
| `track-maps.js` | `TrackMaps` | tag | TrackMaps: offline 2D circuit outlines for the track picker. |
| `visual-shift-cues.js` | `VisualShiftCues` | tag | VisualShiftCues — screen-edge pulses when device haptics are absent (iPhone) or opted in. |
| `flags.js` | `Flags` | tag | national flags as inline SVG, for the circuit picker's flag strip and the hero caption beside a circuit's name. |
| `select-screen.js` | `Menus` | tag | the select-screen UI for js/game.js: the circuit picker as a flag strip over a hero (the in-game still of the chosen circuit with its lap outline drawn on top… |
| `loading-card.js` | `LoadingCard` | tag | LOADING CARD MODEL. |
| `loading-screen.js` | `LoadingScreen` | tag | PRE-RACE LOADING SCREEN. |
| `scroll-fade.js` | `ScrollFade` | tag | ScrollFade — the "there is more below" affordance for every menu scroll region. |
| `css-zoom.js` | `CssZoom` | tag | CssZoom — one place for zoom ↔ viewport ↔ local conversions. |
| `ui-shape.js` | `UiShape` | tag | UI SHAPE — the one home of the phone / screen-shape answers (#7259, decision 7234-P3 B). |
| `scale.js` | `UiScale` | tag | UI SIZE / HUD SIZE / BUTTON SIZE sliders + RESOLUTION pin. |
| `sheet-shape.js` | `SheetShape` | tag | SHEET SHAPE — one place decides whether a panel is TALL or WIDE. |
| `layers.js` | `UiLayers` | tag | UI LAYERS — which screen is on top, and are we racing? |
| `modal.js` | `TopModal` | tag | TOP MODAL — mirrors each dialog.screen's `hidden` onto showModal()/close(). |
| `menu-nav.js` | `MenuNav` | tag | MenuNav — desktop input for the menus: a mouse wheel / trackpad that scrolls the panel you are looking at, and arrow keys that move through it. |
| `aria-state.js` | `AriaState` | tag | AriaState — mirror the visual "selected" class of every option group onto the aria-pressed state a screen reader can actually hear. |
| `setting-row.js` | `SettingRow` | tag | SettingRow — the ONE control for an enumerated preference on a settings sheet: LABEL ‹ VALUE › One line at every UI SIZE and orientation. |
| `editor-workspace.js` | `EditorWorkspace` | tag | Shared tuner furniture only. |
| `settings-search.js` | `SettingsSearch` | tag | Find settings by player terms. |
| `settings-tabs.js` | `SettingsNav` | tag | SettingsNav — page stack for the pause/title Settings sheet. |
| `setting-deps.js` | `SettingDeps` | tag | SettingDeps — the ONE place a setting greys out because another setting makes it do nothing (tilt sliders under TOUCH steering, engine-layer levels with the… |
| `key-binds.js` | `KeyBinds` | tag | the KEYBOARD and CONTROLLER sections of the CONTROLS settings page: one row per driving action with two slots, tap a slot then press a key (or a controller… |
| `settings-export.js` | `SettingsExport` | tag | SettingsExport: SETTINGS › SAVES & DATA, which carries a player's state OUT of the browser and back IN. |
| `captions.js` | `Captions` | tag | Captions: on-screen text for radio, spotter, and pre-race announcer. |
| `dock-layout.js` | `DockLayout` | tag | Per-scheme touch-dock offsets. |
| `driving-line-opts.js` | `DrivingLineOpts` | tag | DrivingLineOpts: the DRIVING LINE's player PREFERENCES — LINE COLOUR, LINE OPACITY and BRAKE CUE, the three that persist per player rather than per race. |
| `cvd-palette.js` | `CvdPalette` | tag | CvdPalette: the one JS table of semantic colours. |
| `appearance-opts.js` | `AppearanceOpts` | tag | AppearanceOpts: THEME + MENU ACCENT + HUD ACCENT preferences, and READABILITY (TEXT SIZE / HIGH CONTRAST / SPEED UNITS / HELP TEXT). |
| `a11y-opts.js` | `A11yOpts` | tag | A11yOpts: SETTINGS › ACCESSIBILITY. |
| `hud-tyres.js` | `HudTyres` | tag | HUD tyre temperature state. |
| `hud-damage.js` | `HudDamage` | tag | HUD DAMAGE CHIP: paints Damage (js/race/damage.js) on #hud-damage, a small car-outline glyph whose parts are tinted by level, with a short text fallback ("FW… |
| `live-region.js` | `LiveRegion` | tag | LiveRegion: the ONE writer of #announce-live, the always-present polite region screen readers hear the race through. |
| `hud-skin.js` | `HudSkin` | tag | HudSkin: the runtime team accent of the HUD (skinAccent + its WCAG ink pick). |
| `hud-readouts.js` | `HudReadouts` | tag | the race HUD's derived readouts, kept out of js/ui/hud.js. |
| `hud-relative.js` | `HudRelative` | tag | Opt-in RELATIVE HUD. |
| `hud-rel-energy.js` | `HudRelEnergy` | tag | RELATIVE HUD rival energy read (#13574). |
| `hud-strategy.js` | `HudStrategy` | tag | the opt-in STRATEGY panel for GameHud. |
| `hud-layout-pack.js` | `HudLayoutPack` | tag | Phone 150% packer: dock boxes become screen-pixel corrections while the map, tower, radio, flag and touch controls stay fixed. |
| `hud-layout.js` | `HudLayout` | tag | Race HUD storage contract: docs/notes/SCREEN-LOOKS-STORAGE.md. |
| `hud-elements.js` | `HudElements` | tag | per-element HUD visibility toggles (SETTINGS › DISPLAY › HUD). |
| `title-layout.js` | `TitleLayout` | tag | Title layout owns viewport offsets, fit, and separate wide/tall v2 snapshots. |
| `pause-opts.js` | `PauseOpts` | tag | PauseOpts: the PAUSE MENU fold under SETTINGS › APPEARANCE, and the two-press confirm on its QUIT TO MENU / RESTART RACE buttons and on the turn-your-phone… |
| `screen-looks.js` | `ScreenLooks` | tag | Per-screen appearance settings and preview. |
| `post-fx-opts.js` | `PostFxOpts` | tag | Post-processing settings. iPhone starts with ambient occlusion off. |
| `hud-minimap.js` | `HudMinimap` | tag | HUD MINIMAP: the in-race track map on #minimap (js/ui/hud.js's GameHud owns the tick and calls draw()). |
| `hud-radio-lane.js` | `HudRadioLane` | tag | HUD RADIO LANE: where the radio card (#announce) sits during a race — the top-row slot right of the tower, the top-right corner by CAM, or the dock lane… |
| `hud-fit.js` | `HudFit` | tag | Wide HUD fit pass: canonical caps and the painted measure for the in-race HUD. |
| `hud.js` | `GameHud` | tag | in-race HUD + minimap for js/game.js. |
| `results-story.js` | `ResultsStory` | tag | ResultsStory: a short classification reveal from the SAME canonical verdict and points rules as GameResults. |
| `results-boot.js` | `GameResults` | tag | results sheet boot stub (FULL). |
| `appearance-studio.js` | `AppearanceStudio` | tag | AppearanceStudio — FULL boot stub (#4978 row 5). |
| `home-world.js` | `HomeWorld` | tag | Home's prepared circuit: camera ownership and a bounded render budget only. |
| `photo-studio.js` | `PhotoStudio` | tag | PhotoStudio — FULL boot stub (#4978 row 5). |
| `experience.js` | `UiExperience` | tag | connected menu doors, race context and bounded live garage home. |
| `share-code.js` | `ShareCode` | tag | ShareCode: pasteable APX envelopes for setup / livery / daily / card lap (+ #share=). |
| `title-menu.js` | `TitleMenu` | tag | TITLE MENU retention doors: career summary, direct Continue, and today's Daily Challenge. |
| `deep-link.js` | `DeepLink` | tag | DeepLink: the installed-icon shortcuts (manifest.json `shortcuts`) land on `./?go=<door>`. |
| `title-flow.js` | `TitleFlow` | tag | TitleFlow: title-menu session entry and shared ghost links. |
| `onboard.js` | `Onboard` | tag | first-run COACH MARKS: four one-shot prompts (brake, overtake, active aero, energy harvest clip) shown through the existing #announce channel the first time… |
| `platform-session.js` | `PlatformSession` | tag | PlatformSession: platform UI, phone controller and session interruptions. create(G, deps) exposes staged wiring so entry boot order stays explicit. |
| `update-check.js` | `UpdateCheck` | tag | UpdateCheck: an in-session "a newer build is live" check and its UPDATE READY chip. index.html's shell version guard runs ONCE, at boot; an installed PWA or a… |
| `race-message-history.js` | `RaceMessageHistory` | tag | Delivered cards only: showAnnounce calls delivered after painting its card. |
| `controller-profile-controls.js` | `ControllerProfileControls` | tag | Explicit current-device reset; Input owns automatic per-device selection. |
| `condition-cue-controls.js` | `ConditionCueControls` | tag | Cue targets that account for current driving conditions: ON by default since the #2177 calibration (docs/notes/BRAKE-CUE-CALIBRATION-2026-10-27.md); the… |
| `race-mix-controls.js` | `RaceMixControls` | tag | A short explicit audition, with the same live sound settings as the race. |
| `survey-hud.js` | `SurveyHud` | LAZY_AGENT | APEX_SURVEY_HUD survey fixture. |
| `companion-return.js` | `—` | OVERLAY_PAGE | Companion previews open separately so a running session stays in the game tab. |
| `podium-beat.js` | `PodiumBeat` | LAZY_RACE_SESSION | PodiumBeat: ceremony podium overlay (#4070 / plan slice 4). |
| `hud-inputs.js` | `HudInputs` | LAZY_RACE_SESSION | the opt-in INPUTS trace for GameHud (learning braking points). |
| `touch-button-settings.js` | `TouchButtonSettings` | LAZY_NET | Shared response editor for in-game touch buttons and the phone controller. |
| `desktop-graphics.js` | `DesktopGraphics` | LAZY_UI_PRESETS | Per-effect graphics preferences. |
| `screen-regions.js` | `ScreenRegions` | LAZY_UI_PRESETS | IDs are part of exported profiles. |
| `screen-placement.js` | `ScreenPlacement` | LAZY_UI_PRESETS | Region geometry is sparse. |
| `screen-arranger.js` | `ScreenArranger` | LAZY_UI_PRESETS | A transparent native modal owns input while the actual screen renders each draft. |
| `circuit-details-panel.js` | `CircuitDetailsPanel` | LAZY_UI_PRESETS | Circuit Details dialog, loaded from the circuit picker or Appearance. |
| `select-daily.js` | `SelectDaily` | LAZY_UI_PRESETS | the Daily Challenge chip in the Time Trial circuit picker. |
| `so-close.js` | `SoClose` | LAZY_UI_PRESETS | SO CLOSE (#15054): up to three medals the player only just missed, on the plain Time Trial picker, nearest first; one tap starts that time trial. |
| `first-lap.js` | `FirstLap` | LAZY_UI_PRESETS | FIRST LAP (#13579): the cold-start path. |
| `hud-layout-editor.js` | `HudLayoutEditor` | LAZY_UI_PRESETS | HUD customization controls and color stylesheet, loaded on demand. |
| `arrange-number.js` | `ArrangeNumber` | LAZY_UI_PRESETS | ArrangeNumber: the typed value both arrange toolbars share (touch controls, HUD). |
| `dock-toolbar.js` | `DockToolbar` | LAZY_UI_PRESETS | Live touch layout toolbar, loaded on the first edit. |
| `hud-arrange.js` | `HudArrange` | LAZY_UI_PRESETS | Live race HUD arrangement. |
| `look-avail.js` | `LookAvail` | LAZY_UI_PRESETS | LookAvail: the APPEARANCE folds' settings-only half of js/ui/screen-looks.js — the peek stand-ins and the availability lines. |
| `layout-presets.js` | `LayoutPresets` | LAZY_UI_PRESETS | LayoutPresets: one tap, the whole UI's layout, LIVE (gap G9 of the 2026-10-30 UI layout program). |
| `appearance-arrangement-picker.js` | `AppearanceArrangementPicker` | LAZY_UI_PRESETS | Appearance-only screen picker. |
| `appearance-studio-ui.js` | `AppearanceStudioBody` | LAZY_UI_PRESETS | AppearanceStudioBody — LAZY_UI_PRESETS (#4978 row 5). |
| `photo-library.js` | `PhotoLibrary` | LAZY_UI_PRESETS | PhotoLibrary — the device photo album and file hand-off behind Photo Studio (#7923 m6, carved out of js/ui/photo-studio-ui.js). |
| `photo-studio-ui.js` | `PhotoStudioBody` | LAZY_UI_PRESETS | PhotoStudioBody — LAZY_UI_PRESETS (#4978 row 5). |
| `panel-dock.js` | `PanelDock` | LAZY_UI_PRESETS | PanelDock — move a bottom overlay panel out of the way, or fold it to a compact bar (#10923). |
| `photo-frame-editor.js` | `PhotoFrameEditor` | LAZY_UI_PRESETS | PhotoFrameEditor — ADJUST BACKGROUND (#10272): frame the Home photo per orientation slot. |
| `save-health.js` | `SaveHealth` | LAZY_SAVES_DATA | SaveHealth — on-demand measurements and cache-only cleanup. |
| `progress-backup.js` | `ProgressBackup` | LAZY_SAVES_DATA | ProgressBackup: the `progress` section of the SAVES & DATA settings file (#5992). |
| `save-file-ui.js` | `SaveFileUI` | LAZY_SAVES_DATA | SaveFileUI: the SAVES & DATA buttons over SaveFile. |
| `settings-export-body.js` | `SettingsExportBody` | LAZY_SAVES_DATA | SAVES & DATA body (SettingsExportBody, LAZY_SAVES_DATA, #4748): collect / apply for the SETTINGS, GARAGE and CAREER files, the optional time-trial ttlb… |
| `results-coach.js` | `ResultsCoach` | LAZY_RESULTS_SHEET | ResultsCoach: stewards report, incidents timeline and coach insight on the results sheet (#7923 m9b, #13575). |
| `results-late.js` | `ResultsLate` | LAZY_RESULTS_SHEET | ResultsLate: a guest's results sheet that opened before the host's classification arrived (#16372 n2). |
| `results-sheet.js` | `GameResultsSheet` | LAZY_RESULTS_SHEET | results / time-trial / championship-standings DOM builders for js/game.js. |
| `ghost-challenge-card.js` | `GhostChallengeCard` | LAZY_RESULTS_SHEET | GhostChallengeCard (#13569): the BEAT THIS GHOST start card a #ghost= link opens over the staged time trial, and the result strip + CHALLENGE BACK after the… |
| `quali-sheet.js` | `QualiSheet` | LAZY_RESULTS_SHEET | the QUALIFYING sheet (`#quali`): pure DOM assembly of a classification the model in js/race/quali-model.js has already produced. |
| `watch-transport.js` | `WatchTransport` | LAZY_REAL_RACE | Visible controls for the real-race replay. |
| `learn-door.js` | `LearnDoor` | LAZY_LEARN | Learn title door and the lesson modal. |
| `thumb-trainer.js` | `ThumbTrainer` | LAZY_LEARN | THUMB TRAINER, a LEARN lesson: time both thumbs through every Las Vegas corner on the player's own race buttons. |

**`js/track/core/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `geom.js` | `TrackGeom` | tag | pure 3D geometry emitters shared by the track/scenery builders (js/track/tracks.js). |
| `pit.js` | `TrackPit` | tag | TrackPit: the PIT COMPLEX as one model every consumer reads. |
| `space.js` | `TrackSpace` | tag | explicit source-trace ↔ racing-lap coordinate transforms. |
| `surface.js` | `TrackSurface` | tag | shared terrain ribbon and prop-grounding profile. |
| `spline.js` | `TrackSpline` | tag | TrackSpline: pure centreline / spline math for the tracks engine. cr() is the uniform Catmull-Rom form; sample, curvature, project, wallAt and postLimits read… |
| `line.js` | `TrackLine` | tag | TrackLine: the baked RACING LINE, a lateral offset per centreline node, computed once at track build beside track.curv. |
| `mesh.js` | `TrackMesh` | tag | TrackMesh: the kerb/banking band + the road/terrain/floor mesh builders for the tracks engine. upOf() is the shared per-node up-basis, hash() the dete… |
| `def.js` | `TrackDef` | tag | TrackDef: the def FACTORY. |
| `hidden-faces.js` | `TrackHiddenFaces` | LAZY_TRACK_BUILD | build-time strip of prop triangles no camera can see (enclosed in an opaque box, buried under terrain, down-facing on the ground), then compaction of the… |
| `terrain-query.js` | `TrackTerrainQuery` | LAZY_TRACK_BUILD | terrain height queries over a built track: terrainY, the 8 m cell grid behind it, and the tallest-prop measures (propTop / instTop) the shadow anchor reads. |
| `build-run.js` | `TrackBuildRun` | LAZY_TRACK_BUILD | the paced-build lifecycle: run Tracks.buildSteps straight through (build) or a few ms per frame (buildPaced), the generation counter by which a newer build… |
| `start-line.js` | `TrackStartLine` | LAZY_TRACK_BUILD | the start gantry (gate) and the start-line decal: the chequered line, then the pit lane, the pit boxes and the grid boxes painted onto the same buffer (the… |
| `pit-mesh.js` | `TrackPitMesh` | LAZY_TRACK_BUILD | the grid and pit paint the start-line decal carries after the line itself: the grid boxes (buildGridBoxes), the pit lane ribbon and its marks (buildPitLane /… |

**`js/track/scenery/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `data.js` | `TrackSceneryData` | tag | the GENERIC scenery data tables for js/track/tracks.js buildProps(): named colour packs, theme fallbacks, crowd/window tints, sign segments and stand liveries. |
| `graph.js` | `TrackGraph` | LAZY_TRACK_BUILD | TrackGraph: the scenery MODEL LIBRARY + NODE GRAPH. |
| `geo-buffers.js` | `TrackGeoBuffers` | LAZY_TRACK_BUILD | geometry buffers and the one typed ribbon the build worker and the main thread share. |
| `models.js` | `TrackModels` | LAZY_TRACK_BUILD | atomic and intentional scenery model helpers. |
| `themes.js` | `SceneryThemes` | LAZY_TRACK_BUILD | deterministic scenery theme registry. |
| `landmark-kit.js` | `LandmarkKit` | LAZY_TRACK_BUILD | bounded architectural forms for staged scenery geometry. |
| `circuit-kit.js` | `CircuitKit` | LAZY_TRACK_BUILD | reusable, atomically staged circuit infrastructure. |
| `landforms.js` | `SceneryLandforms` | LAZY_TRACK_BUILD | SceneryLandforms: distant peak, mountain and ridge backdrops for the nature band. |
| `nature.js` | `SceneryNature` | LAZY_TRACK_BUILD | SceneryNature: the nature/landscape band of the buildProps composite-model toolkit — the shared trackside anchor() plus vegetation (pine/tree/palm/con… |
| `stands.js` | `SceneryStands` | LAZY_TRACK_BUILD | SceneryStands: bleacher, scaffold, terrace and tiered-bowl spans plus their shared crowd band; createCrowd: crowdBank, grandstand(Ex), spectatorHill. |
| `structures.js` | `SceneryStructures` | LAZY_TRACK_BUILD | SceneryStructures: the linear track furniture + race-infrastructure band of the buildProps composite-model toolkit — the along() node walker, the barr… |
| `facade.js` | `SceneryFacade` | LAZY_TRACK_BUILD | SceneryFacade: the neon curtain-wall used by city building() and neonTower(). detail() stays in SceneryCity (it also dresses the day grid) and is passed in. |
| `city.js` | `SceneryCity` | LAZY_TRACK_BUILD | SceneryCity: the city/building band of the buildProps composite-model toolkit — the shared neonFacade curtain wall, the building()/neonTower() massing… |
| `identity.js` | `SceneryIdentity` | LAZY_TRACK_BUILD | SceneryIdentity: the shared circuit-identity toolkit of the buildProps composite models — underpass portals, flood masts (+ ring), LED facade bands, c… |
| `pit-bays.js` | `SceneryPitBays` | LAZY_TRACK_BUILD | SceneryPitBays: the cached garage-bay mesh SceneryPits seats. |
| `pits.js` | `SceneryPits` | LAZY_TRACK_BUILD | SceneryPits: the pit complex's 3D furniture, built FROM TrackPit. |
| `venue.js` | `SceneryVenue` | LAZY_TRACK_BUILD | SceneryVenue: grounded, bounded race-day facilities shared by every circuit. |
| `guards.js` | `SceneryGuards` | LAZY_TRACK_BUILD | SceneryGuards: the road / pit-complex guards of TrackBuildProps (onRoadHit, rejBox, rejRad, onTrack). |
| `api-wrap.js` | `SceneryApiWrap` | LAZY_TRACK_BUILD | SceneryApiWrap: the scenery(api) coordinate wrap (origin shift, reverse side, authored-frame along/every). |
| `region.js` | `TrackSceneryRegion` | LAZY_TRACK_BUILD | Optional bounded CPU scenery emission. |
| `detail.js` | `TrackDetail` | LAZY_TRACK_BUILD | TrackDetail: the desktop DETAIL level a track build runs at (0 = today, HIGH and every phone; 1 = ULTRA; 2 = EXTREME) and the build-time geometry its EXTREME… |
| `cell-grid.js` | `SceneryCellGrid` | LAZY_TRACK_BUILD | SceneryCellGrid: the XZ spatial hash of TrackBuildProps' mass and barrier indexes. create(cell) buckets an id in every `cell`-metre cell its rect touches;… |
| `lamps.js` | `SceneryLamps` | LAZY_TRACK_BUILD | SceneryLamps: TrackBuildProps' lamp registries and density mast fill. create(env) holds the three registries (custom / mast / pit, one record shape that… |
| `festive-lights.js` | `SceneryFestive` | LAZY_TRACK_BUILD | SceneryFestive: strings of coloured bulbs hung on what a circuit already built (#15115). |
| `water.js` | `SceneryWater` | LAZY_TRACK_BUILD | SceneryWater: the water block of TrackBuildProps buildSteps — waterSurface (one grounded slab), waterField (a basin round one station) and waterBand (a lap… |
| `baked-models.js` | `SceneryBakedModels` | LAZY_TRACK_BUILD | SceneryBakedModels: the baked-models block of TrackBuildProps buildSteps — bakedModel (one pack model stamped at a trackside anchor, road-guarded) and… |
| `ad-graphics.js` | `SceneryAds` | LAZY_TRACK_BUILD | SceneryAds: sponsor wordmarks on the track walls and ad boards (#15313). |
| `build-props.js` | `TrackBuildProps` | LAZY_TRACK_BUILD | TrackBuildProps: buildProps orchestration (guards + theme dress + scenery API + lamps + pits). |

**`js/track/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `circuit-meta.js` | `TrackDefs` | tag | GENERATED circuit meta (tools/gen/gen-circuit-meta.mjs): picker TrackDefs for the title/menu wall; full defs hydrate via LAZY_CIRCUIT. |
| `circuit-elevations.js` | `—` | tag | surveyed circuit elevation profiles (metres relative to the start/finish line, 64 samples by arc-fraction around the lap). |
| `tracks.js` | `Tracks` | tag | track engine shell: LIST / build() / centerline / pit helpers (terrainY forwards to core/terrain-query.js, the paced-build lifecycle to core/build-run.js, the… |
| `build-client.js` | `TrackBuildClient` | tag | the page side of the track build Worker (js/track/build-worker.js). |
| `build-worker.js` | `window` | LAZY_WORKER | the track build in a Worker. |

**`js/race/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `session-stub.js` | `—` | tag | race-session stub for the title script wall. |
| `session-entry.js` | `SessionEntry` | tag | One owner for the asynchronous gap before a race or qualifying sheet commits. |
| `session-phys.js` | `SessionPhys` | tag | SESSION PHYS (SessionPhys): the physics keys a comparable session records, shared by SessionRecords and setup trials. |
| `mastery-store.js` | `MasteryStore` | tag | MASTERY STORE (#7883 R7): the drill catalogue and the circuitMastery save — its keys, the legacy-key migration, the read and the banked best. |
| `driving-coach-boot.js` | `DrivingCoach` | tag | DRIVING COACH boot façade (FULL, #4748). game.js still makes `DrivingCoach.create(G)` at eval, calls update / retry / practiceActive every frame of a race,… |
| `setup-trial-session.js` | `SetupTrialSession` | tag | Fresh solo setup trials use normal race construction; never restore a world checkpoint. |
| `storm.js` | `Storm` | tag | STORM (⛈): the weather above RAIN. |
| `wind.js` | `Wind` | tag | WIND: a per-race wind (direction, mean speed, gusts) and what it does to a car. |
| `race-control.js` | `RaceControl` | tag | RACE CONTROL (RaceControl.create(G)) The flag state: green / local yellow / VSC / safety car / red flag, and the one rule that reads off it (whether OVERTAKE… |
| `overtake-mode.js` | `OvertakeMode` | tag | OVERTAKE MODE (FIA 2026 Sporting Regs B7.2.3(c)): one Detection Line per circuit, the 1 s check there, and the 0.5 MJ allowance granted at the Activation Line… |
| `energy-plan.js` | `EnergyPlan` | tag | ENERGY PLAN (#1580): a manual, per-sector ERS deployment policy for the local player. |
| `lap-record.js` | `LapRecord` | tag | LapRecord: time-trial record and sector-clock state moved out of game.js. |
| `storm-flash.js` | `StormFlash` | tag | StormFlash: the in-frame lightning flash (strike, thunder, ambient spike). |
| `announce-banner.js` | `AnnounceBanner` | tag | AnnounceBanner: the race-radio card, its floor and its queue. |
| `light-tune-edit.js` | `LightTuneEdit` | tag | LightTuneEdit: the lighting-tuner write path (latch clear + store). |
| `pace-math.js` | `PaceMath` | tag | PACE / ERS math: vTop/vStd/aStd, X-mode aero gains, paceRef buffer, ERS drain/regen/overtake duration, the deploy taper and regen fade (taperAt/regenSpeedAt),… |
| `sporting-regs.js` | `SportingRegs` | tag | SPORTING REGULATIONS the player is held to, as pure rules. |
| `broadcast.js` | `Broadcast` | tag | Broadcast camera policy shared by the live director, Rival Lock, the stream overlay and the Data Hub replay. |
| `real-race-boot.js` | `RealRace` | tag | REAL RACE boot stub (FULL, #4978 row 6). game.js still makes `RealRace.create(G)` at eval and reads update/owns/isWatch/status/raceT0 every frame; until a… |
| `rain-cells.js` | `RainCells` | tag | LOCALIZED RAIN (RainCells): a shower that covers a WINDOW of the lap and drifts along it, instead of F1 24/25's uniform "blanket" rain. |
| `weather-arc.js` | `WeatherArc` | tag | LIVE WEATHER + the DYNAMIC WEATHER ARC (WeatherArc.create(G, deps)): the one path a session's weather changes through, and the optional per-race progression… |
| `forecast.js` | `Forecast` | tag | WEATHER FORECAST (Forecast): what the pit wall KNOWS about a dynamic-weather race, as a timed, located-in-laps statement with honest uncertainty. |
| `quali-model.js` | `Quali` | tag | QUALIFYING: one flying lap, and the simulated times it is measured against. |
| `daily-challenge.js` | `DailyChallenge` | tag | DAILY CHALLENGE: one time-trial plan per local calendar day, derived from the date alone (circuit, weather, time of day, sim seed), with a per-day best, a… |
| `quali-net.js` | `QualiNet` | tag | FRIEND-RACE QUALIFYING: wait for every rival's lap before gridding up. |
| `race-settings.js` | `RaceSettings` | tag | RACE SETTINGS sheet: lap ladder, weather, grid rule, GO/cancel. |
| `car-fields.js` | `CarFields` | tag | CAR FIELDS: pre-declare the fields a car only gains once the frame loop is running. makeCars() (js/game.js) spawns a car with ~176 own fields. |
| `reliability.js` | `Reliability` | LAZY_RACE_SESSION | RELIABILITY: whether a car reaches the flag at all. |
| `damage.js` | `Damage` | LAZY_RACE_SESSION | DAMAGE: a per-car damage READOUT derived from the impacts the game already resolves (car-to-car contact through game.js collideFx, barrier strikes through… |
| `damage-handling.js` | `DamageHandling` | LAZY_RACE_SESSION | DAMAGE → HANDLING (#1578): the ONE setting-gated read of the Damage readout (js/race/damage.js) that reaches the driving model. |
| `duel.js` | `Duel` | LAZY_RACE_SESSION | DUEL: a practice race against ONE rival with his rating lifted. |
| `last-out.js` | `LastOut` | LAZY_RACE_SESSION | LAST OUT: an elimination race (#9563 m1, #6884 LO1, decision D-048). |
| `session-records.js` | `SessionRecords` | LAZY_RACE_SESSION | Comparable time-trial classes and lap configuration continuity. |
| `pit-geom.js` | `PitGeom` | LAZY_RACE_SESSION | PIT GEOMETRY (PitGeom): the lane window, box row and widths the state machine reads, including the surface curvature channel entryRunM. |
| `session-kind.js` | `SessionKind` | LAZY_RACE_SESSION | SESSION KIND (#7930 member 2, #7506 phase 2, decision D1 A): one pure answer to "what kind of session is this, and which session-level rules apply", derived… |
| `pit-strategy.js` | `PitStrategy` | LAZY_RACE_SESSION | PIT STRATEGY (#7883 R10): the race state the stint planner reads and the weather call. rivalsOf, wetLapsToStop, replan and think are AiPitWall (#7930 m6);… |
| `pit-lane.js` | `PitLane` | LAZY_RACE_SESSION | PIT LANE: the other half of the sentence js/physics/tyre-model.js opened. |
| `engineer.js` | `RaceEngineer` | LAZY_RACE_SESSION | RACE ENGINEER: the voice that makes the tyre model legible. |
| `rubber-level.js` | `RubberLevel` | LAZY_RACE_SESSION | RubberLevel (#13588): how rubbered-in the racing line is, 0..1, from the field's lap counters. |
| `pit-delta.js` | `PitDelta` | LAZY_RACE_SESSION | PIT-WALL DELTA (#13582): the signed seconds behind the STRATEGY panel's UNDERCUT and COVER cues, and the three radio replies that answer them. |
| `radio-lines.js` | `RadioLines` | LAZY_RACE_SESSION | RADIO LINES: the phrasebook the race engineer and the TV commentator speak from (js/race/race-radio.js decides WHEN; this decides the WORDS). |
| `race-facts.js` | `RaceFacts` | LAZY_RACE_SESSION | RACE FACTS: what is happening in the race, as numbers and events a radio can talk about (js/race/race-radio.js is the only reader). |
| `spotter.js` | `Spotter` | LAZY_RACE_SESSION | Spotter — "car left", "car right", "clear": the call a driver gets when a car is alongside, which a mirror at 300 km/h does not give you. |
| `race-radio.js` | `RaceRadio` | LAZY_RACE_SESSION | RACE RADIO: the race engineer's situational awareness and the TV commentator, on the one radio card (js/game.js announce()). |
| `start-lights.js` | `StartLights` | LAZY_RACE_SESSION | the start gantry's lights. |
| `marshal-panels.js` | `MarshalPanels` | LAZY_RACE_SESSION | marshal light panels. |
| `flying-start.js` | `FlyingStart` | LAZY_RACE_SESSION | FLYING START: qualifying and time trial begin at speed, the way a Data Hub JUMP IN does (js/race/real-race.js). |
| `lap-retry.js` | `LapRetry` | LAZY_RACE_SESSION | LAP RETRY: a solo Time Trial (the Daily included) goes back to the flying-start drop-in AT ONCE (#6965, #6920 U4.5, #6884 A1). |
| `jump-start-penalty.js` | `JumpStartPenalty` | LAZY_RACE_SESSION | FALSE START (FIA 2026 SR B5.11.1; js/race/sporting-regs.js): throttle at green or a launch faster than the minimum reaction window. |
| `podium-beat.js` | `RacePodium` | LAZY_RACE_SESSION | RacePodium: ceremony podium beat + results handoff (#4070 slice 4). |
| `parc-ferme.js` | `ParcFerme` | LAZY_RACE_SESSION | PARC FERMÉ beat (ceremony plan slice 3 / #4069). |
| `cooldown-lap.js` | `CooldownLap` | LAZY_RACE_SESSION | COOLDOWN LAP (CooldownLap): post-flag drive beat for the ceremony flow (docs/plans/2026-10-27-cooldown-podium.md slice 2 / #4068). |
| `ceremony.js` | `RaceCeremony` | LAZY_RACE_SESSION | RaceCeremony: post-flag ceremony state machine (cooldown → parc fermé → podium → results). |
| `stopped-cars.js` | `StoppedCars` | LAZY_RACE_SESSION | STOPPED CARS (StoppedCars): race control's second hazard source (audit W34, 2026-11-10). |
| `retired-card.js` | `RetiredCard` | LAZY_RACE_SESSION | Solo post-finish shortcut. |
| `race-insights.js` | `RaceInsights` | LAZY_RACE_SESSION | Measured stint/energy advice, unscored drills and ordered race explanations. |
| `coach-tips.js` | `CoachTips` | LAZY_RACE_SESSION | The coach's tip classifier (CoachTips, LAZY_RACE_SESSION, #9577 m3): which tip a car state earns, read-only. |
| `coach-lap-tracker.js` | `CoachLapTracker` | LAZY_RACE_SESSION | The coach's lap-loss tracker (CoachLapTracker, LAZY_RACE_SESSION, #9661 m2): where a lap lost time, corner by corner. |
| `driving-coach.js` | `DrivingCoachBody` | LAZY_RACE_SESSION | Read-only driving feedback and explicitly unscored solo practice: the BODY (DrivingCoachBody, LAZY_RACE_SESSION, #4748). |
| `steward-daily.js` | `StewardDaily` | LAZY_UI_PRESETS | BEAT THE STEWARD (#13581): one LEARN scenario drill per local calendar date, picked from the date alone (the Daily's Hash32 recipe under its own "steward:"… |
| `stewards-report.js` | `StewardsReport` | LAZY_RESULTS_SHEET | stewards rows for the results sheet and the career clean-racing tally (#13575). |
| `daily-grid.js` | `DailyGrid` | LAZY_RESULTS_SHEET | DAILY RESULT GRID (#13568): a spoiler-light, Wordle-style text result for the Daily. |
| `tv-graphics.js` | `TvGraphics` | LAZY_REAL_RACE | broadcast-profile lower thirds, battle bar and fastest-lap banner. |
| `replay-broadcast.js` | `ReplayBroadcast` | LAZY_REAL_RACE | REPLAY BROADCAST (ReplayBroadcast.create(G, replay)) The TV view of a REAL RACE WATCH / HIGHLIGHTS run: a timing tower down the left (position, team colour,… |
| `real-replay.js` | `RealReplay` | LAZY_REAL_RACE | REAL REPLAY (RealReplay.create(G)) Recreates a real Grand Prix from OpenF1's car positions: every car posed each frame where it really was (x/y traces fitted… |
| `real-race-pace.js` | `RealRacePace` | LAZY_REAL_RACE | REAL RACE PACE (RealRacePace): pure timing-script helpers for lap maps, pace tables, the scripted pit plan and the closed-loop multiplier. |
| `real-race.js` | `RealRaceBody` | LAZY_REAL_RACE | REAL RACE body (RealRaceBody.create(G), LAZY_REAL_RACE; game.js holds the RealRace boot stub, js/race/real-race-boot.js, which creates this once it lands)… |
| `real-weekend.js` | `RealWeekend` | LAZY_REAL_RACE | THIS WEEKEND (#13594): a real Grand Prix weekend turned into three challenges. |
| `drill-fork.js` | `DrillFork` | LAZY_DRILL_FORK | DrillFork: the what-if service for the strategy drills (#6559 step B2, §1d; design #6554 §0b). |

**`js/workers/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `bitmap-decode-client.js` | `BitmapDecode` | tag | page side of js/workers/bitmap-decode-worker.js. |
| `bitmap-decode-worker.js` | `PngStrip` | LAZY_WORKER | pack-strip worker (type "strip"): inflate a baked pack strip (assets/pack/mat-*.png, RGBA or RGB) to raw RGBA layer bytes with no GPU and no DOM. |

**`js/editor/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `track-themes.js` | `TrackThemes` | tag | TrackThemes: the custom track designer's THEME PRESETS. |
| `props.js` | `TrackDesignerProps` | tag | TrackDesignerProps: capped place/remove scenery props for custom tracks (slice H). |
| `custom-tracks.js` | `CustomTracks` | tag | CustomTracks: the registry of the player's OWN circuits. |
| `shape.js` | `TrackShape` | LAZY_EDITOR | TrackShape: the track designer's 2D geometry kit. |
| `stamps.js` | `TrackStamps` | LAZY_EDITOR | TrackStamps: the designer's STRAIGHT / CORNER / HAIRPIN / CHICANE / S-BEND tools. |
| `randomise.js` | `TrackRandom` | LAZY_EDITOR | TrackRandom: the RANDOMISE button. |
| `validate.js` | `TrackValidate` | LAZY_EDITOR | TrackValidate: WYSIWYG validation for the track designer. |
| `insight.js` | `TrackInsight` | LAZY_EDITOR | TrackInsight: what the track designer can say ABOUT a circuit rather than against it. |
| `fixes.js` | `TrackFixes` | LAZY_EDITOR | TrackFixes: one-click remedies for the track designer's CHECKS (TrackValidate). |
| `codec.js` | `TrackCodec` | LAZY_EDITOR | TrackCodec: the share code for a custom circuit. |
| `scenery-preview.js` | `DesignerSceneryPreview` | LAZY_EDITOR | Live overhead illustration for the designer. |
| `canvas.js` | `DesignerCanvas` | LAZY_EDITOR | DesignerCanvas: the track designer's 2D drawing surface. |
| `elev-presets.js` | `ElevPresets` | LAZY_EDITOR | ElevPresets: Flat / Rolling / Hilly node-height profiles for the track designer. |
| `zones.js` | `TrackZones` | LAZY_EDITOR | TrackZones: zone lists follow the control polygon when the loop is edited. hwZones are keyed by arc fraction of the control polygon; bankZones, elevations,… |
| `profile.js` | `DesignerProfile` | LAZY_EDITOR | DesignerProfile: the track designer's elevation strip under the main canvas. |
| `selection-panel.js` | `DesignerSelection` | LAZY_EDITOR | shared point/range selection controls for the map and profile. |
| `followup-tools.js` | `DesignerFollowup` | LAZY_EDITOR | small designer review tools. |
| `scenery-panel.js` | `DesignerScenery` | LAZY_EDITOR | DesignerScenery: the track designer's scenery inspector. |
| `bridge-panel.js` | `DesignerBridges` | LAZY_EDITOR | authored road-overpass controls. |
| `workspace.js` | `DesignerWorkspace` | LAZY_EDITOR | Track Designer workspace: navigation, disclosure groups and review actions. |
| `designer-share-card.js` | `DesignerShareCard` | LAZY_EDITOR | DesignerShareCard: the 640×360 track-card raster the designer shares. |
| `designer.js` | `TrackDesigner` | LAZY_EDITOR | TrackDesigner: the TRACK DESIGNER screen (#trackdesigner), where the player composes a circuit — drags and inserts control points, stamps straights, corners,… |

**`js/car/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `helmets.js` | `Helmets` | tag | Helmets: one painted helmet design per driver. |
| `car-geometry.js` | `CarGeometry` | tag | shared car mesh primitives and foil surfaces; create receives the owner’s surface and palette identities. |
| `car-wheels.js` | `CarWheels` | tag | wheel geometry and rotating/fixed layers; create receives shared primitive builders and palette references; createRaceWheels(G, V, k) owns the race wheel… |
| `car-material-shade.js` | `CarMaterialShade` | tag | car surface SHADE CONTRACT: the numbers the three lit backends (GLX / TLX / WGX) must keep in lockstep for carbon, gloss paint, matte paint, and metal/titanium. |
| `car-materials.js` | `CarMaterials` | tag | car surface ids, finish remaps, palette colours, and paint helpers for Car3D. |
| `car-shade.js` | `CarShade` | tag | CAR SHADE: rounded body sections and smooth shading for the procedural car (js/car/car3d.js). |
| `car-body-geom.js` | `CarBodyGeom` | tag | car body geometry builders (wings, fins, chassis, pods, cover, part recipes). create() receives palette + mesh primitives + chassis datums from Car3D. |
| `car3d.js` | `Car3D` | tag | procedural 2026 F1 car. |
| `parts.js` | `Parts` | tag | Parts catalog and stat helpers. |
| `liveries.js` | `Liveries` | tag | custom paint jobs (liveries). |
| `custom-liveries.js` | `CustomLiveries` | tag | CustomLiveries: persist / resolve / live-draft paint jobs out of js/game.js. |
| `crest-paths.js` | `CrestPaths` | tag | team crest path data. |
| `livery-design.js` | `LiveryDesign` | tag | Optional, bounded cover artwork. |
| `livery-graphics.js` | `LiveryGraphics` | tag | cover crown/tail and fin graphic painters; create receives atlas drawing and paint-selection helpers. |
| `livery-stations.js` | `LiveryStations` | tag | extra livery decal stations (nose tip cap, cockpit-side driver code, sidepod top, halo top). |
| `crest-draw.js` | `LiveryCrests` | tag | LiveryCrests: the team-mark painters of LiveryTex (traced, Mercedes, Haas, Audi, generic) and the CRESTS table. |
| `liverytex.js` | `LiveryTex` | tag | — (no header comment) |
| `ghost.js` | `Ghost` | tag | Ghost: records the player's lap and replays the best one as a translucent "ghost" car to race against — the core time-attack loop. |
| `ghost-share.js` | `GhostShare` | tag | GhostShare: portable APXG1 ghost envelopes and one in-memory guest rival. |
| `input-ghost.js` | `InputGhost` | tag | InputGhost: local deterministic ghosts — record player inputs + seed + physics/build version at the fixed physics timestep, so a tape can be replayed… |
| `cockpit-rig.js` | `CockpitRig` | tag | CockpitRig: the steering wheel, dash, cabin, glass and shift-light builders. |
| `car-mesh.js` | `CarMesh` | tag | car mesh/decal/cockpit-instrument geometry builders for js/game.js: the shared decal-quad meshes (logo/sponsor UVs into the LiveryTex atlas), the effe… |
| `surface-outline.js` | `GarageSurfaceOutline` | tag | A transient contour of the cover pixels controlled by one livery tint. |
| `field-lod.js` | `FieldLod` | tag | FieldLod: distance level-of-detail for the RIVAL cars, draw-side only (nothing here reads or writes physics). |
| `bounded-cache.js` | `BoundedCache` | tag | BoundedCache — a key→mesh cache bounded to `max` most-recent entries (#7516; lifted out of CarDraw.create so car3d / car-mesh / car-wheels can share it). |
| `car-draw.js` | `CarDraw` | tag | CarDraw: the car-drawing seam out of js/game.js — the bounded mesh / livery-atlas caches (team, body, player, cockpit, wheel pairs), the player's resolved… |
| `car-hero.js` | `CarHero` | LAZY_GFX_HI | CarHero: the desktop EXTREME car detail (GfxQuality feature "heroCar" and the detail-2 tessellation). |
| `decal-cache.js` | `DecalCache` | LAZY_DECAL_CACHE | DecalCache: the DEFERRED 2048 livery atlas upgrade out of js/car/car-draw.js (#8015 m1, #7489 P6). |

**`js/input/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `tilt-roll.js` | `TiltRoll` | tag | TiltRoll — the one roll-from-orientation function, in degrees, shared by input.js and controller.html. deviceorientation reports beta (front-back) and gamma… |
| `bindings.js` | `InputBindings` | tag | InputBindings: keyboard and controller maps, conflict resolution and device-aware labels. |
| `pad-menu.js` | `InputPadMenu` | tag | InputPadMenu: gamepad/phone menu navigation, focus seeding and held-direction repeats. |
| `haptics.js` | `InputHaptics` | tag | InputHaptics: device/remote vibration, controller rumble and capability checks. |
| `pedal-travel.js` | `PedalTravel` | tag | PedalTravel — stamp-then-ease thumb travel, one home for both pedals. |
| `hold-buttons.js` | `InputHoldButtons` | tag | InputHoldButtons: multi-pointer hold/tap buttons, analog travel and teardown safety nets. |
| `controller-profiles.js` | `ControllerProfiles` | tag | ControllerProfiles — bounded physical-device maps; legacy maps seed only the first device. |
| `input.js` | `Input` | tag | Input: keyboard / gamepad / tilt / touch for Apex 26. |
| `steer-tuning.js` | `SteerTuning` | tag | steering-tuning sliders, presets and macro levels for the ADVANCED pause-menu page. |
| `touch-button-actions.js` | `TouchButtonActions` | LAZY_RACE_SESSION | Touch appearance and action gestures mount with the race HUD or the paired phone. |
| `adaptive-assists.js` | `AdaptiveAssists` | LAZY_RACE_SESSION | AdaptiveAssists: step DRIVING HELP down after clean laps and back up after incidents. |
| `phone-pad-codec.js` | `PhonePadCodec` | LAZY_NET | PhonePadCodec — the PHONE AS CONTROLLER wire format, one home. |
| `phone-pad-page.js` | `PhonePadPage` | LAZY_NET | PhonePadPage — the phone wheel. |
| `phone-pad.js` | `PhonePad` | LAZY_NET | PhonePad — PHONE AS CONTROLLER: a phone on the sofa steers the game on the screen by tilting, over the multiplayer wire, and shows a steering-wheel dash fed… |

**`js/audio/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `stub.js` | `GameAudio` | tag | audio stub for the title script wall. |
| `signal.js` | `GameAudioSignal` | LAZY_AUDIO | GameAudioSignal: sample analysis and SFX primitives. create({ context, bus, sfxOk, oneShotOk?, now }) uses live service functions; resetContext discards only… |
| `soundtrack.js` | `GameAudioSoundtrack` | LAZY_AUDIO | GameAudioSoundtrack: playlist, bounded decoded caches, external backends and music ducking. create(host) receives live… |
| `race-mix-audition.js` | `RaceMixAudition` | LAZY_AUDIO | Explicit settings gesture: a bounded sample using the existing user buses. |
| `radio-fx.js` | `GameAudioRadioFx` | LAZY_AUDIO | GameAudioRadioFx: courtesy cues, hiss beds and decoded speech graphs. create(host, signal) reads live context/master/bus/enabled/sfxOk/now services; FX use… |
| `tone-model.js` | `GameAudioToneModel` | LAZY_AUDIO | GameAudioToneModel: constant manufacturer timbre, player presets and positive pitch ranges. patchTune mutates the supplied tune using recognized finite… |
| `ers-layer.js` | `ErsLayer` | LAZY_AUDIO | ErsLayer — player-car MGU-K electric layer and overtake/boost cue. |
| `kerb-rumble.js` | `KerbRumble` | LAZY_AUDIO | KerbRumble — F1-style red/white kerb thump train (Radio r9, #11138). |
| `mix-duck.js` | `GameAudioMix` | LAZY_AUDIO | GameAudioMix: radio and spotter duck holds, the SFX-bus dip, and the selective focus bus. create(host) reads live context, sfx bus, sfx level and the… |
| `audio-session-policy.js` | `AudioSessionPolicy` | LAZY_AUDIO | AudioSessionPolicy — which iOS navigator.audioSession.type the game uses. |
| `cues.js` | `GameAudioCues` | LAZY_AUDIO | GameAudioCues: the assist-gated one-shot cues (brake click train, drive brake tone, corner call). create(host) reads the live blip, sfxOk and now service… |
| `tunnel-send.js` | `GameAudioTunnel` | LAZY_AUDIO | GameAudioTunnel: the enclosed-tunnel send (#13572). |
| `venue.js` | `GameAudioVenue` | LAZY_AUDIO | GameAudioVenue: circuit reverb — the venue a track definition maps to, its generated impulse response (cached per venue, cleared on a context rebuild) and the… |
| `engine-ctx.js` | `GameAudioCtx` | LAZY_AUDIO | GameAudioCtx: the AudioContext lifecycle carved out of engine.js (#9575 m1) — create (live or offline), the iOS interruption handler, init and its gesture… |
| `engine.js` | `GameAudio` | LAZY_AUDIO | GameAudio: WebAudio for Apex 26 — a synthesized/sample-based engine voice and race SFX, plus a streamed-MP3 soundtrack. init() must be called from a user… |
| `music-db.js` | `MusicDb` | LAZY_AUDIO | MusicDb — the IndexedDB half of MusicLib (js/audio/music-lib.js), carved out whole (#9274 m3): the one connection (open with a deadline, never caching a… |
| `music-lib.js` | `MusicLib` | LAZY_AUDIO | MusicLib — bring your own music. |
| `spotify-auth.js` | `SpotifyAuth` | LAZY_AUDIO | SpotifyAuth — the sign-in half of SpotifyMusic (js/audio/spotify.js), carved out whole (#9274 m1): the stored token, the PKCE pieces, the token endpoint and… |
| `spotify.js` | `SpotifyMusic` | LAZY_AUDIO | SpotifyMusic — OPTIONAL, PERSONAL-USE Spotify Premium soundtrack for Apex 26. |
| `rivals.js` | `RivalAudio` | LAZY_AUDIO | RivalAudio — the field around you, reduced to the player's TRACK frame. |
| `crowd.js` | `CrowdAudio` | LAZY_AUDIO | CrowdAudio — trackside crowd ambience bed. |
| `car-sfx.js` | `CarSfx` | LAZY_AUDIO | CarSfx — the player car's contact sounds, reduced to four 0..1 levels for GameAudio.setCarSfx, plus the pit-stop wheel guns on the stop's edges. scrub fronts… |
| `voice-pack.js` | `VoicePack` | LAZY_AUDIO | VoicePack — recorded radio voice, composed from clips the way Crew Chief does it: fixed phrases, driver surnames, positions, numbers and gaps are separate… |
| `battle-earcon.js` | `BattleEarcon` | LAZY_AUDIO | BattleEarcon — finite request-only gap motifs. |
| `radio-squelch.js` | `RadioSquelch` | LAZY_AUDIO | The engineer squelch's VOICES (#9273 m2, from js/audio/radio-voice.js): the 0.12 s noise buffer, the reused band-pass + gain pool, and one static burst… |
| `radio-voice.js` | `RadioVoice` | LAZY_AUDIO | The radio banner, spoken aloud by the browser's own speech synthesiser. |
| `announcer-recorded.js` | `RecordedAnnouncer` | LAZY_AUDIO | A recorded read owns its pending load as well as its playing clips. |
| `announcer-script.js` | `AnnouncerScript` | LAZY_AUDIO | The announcer's SCRIPT: every line it can say, as pure text (#9273 m1, from js/audio/announcer.js). |
| `announcer.js` | `Announcer` | LAZY_AUDIO | The pre-race announcer: "Welcome to Apex 26…", read over the loading flyby. |
| `panel-tone.js` | `AudioPanelTone` | LAZY_AUDIO | AudioPanelTone — the ENGINE TONE section of the MUSIC & SOUND panel (js/audio/panel.js), carved out whole (#9274 m2): the PROFILE row, the tuner sliders, the… |
| `panel.js` | `AudioPanel` | LAZY_AUDIO | MUSIC & SOUND panel — the mixer plus the master-sound plumbing. |
| `driving-cues.js` | `DrivingCues` | LAZY_AUDIO | assist-gated audio driving cues (braking tone + L/R corner calls). |

**`js/physics/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `consts.js` | `PhysicsConsts` | tag | PhysicsConsts — the driving model's immutable numbers, moved out of js/game.js with the rationale that tunes them. |
| `body-attitude.js` | `BodyAttitude` | tag | C2 visual suspension: cosmetic body attitude (pitch / roll / heave). |
| `tyre-model.js` | `TyreModel` | tag | TYRE MODEL: wear, the grip it costs, and the fuel burn that argues with it. |
| `grip-steer.js` | `GripSteer` | tag | GripSteer: own-state steering cap at the front's peak slip. |
| `wheel-state.js` | `WheelState` | tag | WHEEL STATE: torque-balanced per-axle rim speed and slip ratio. |
| `vehicle.js` | `Vehicle` | tag | VEHICLE tick scratch. |
| `player-forces.js` | `PlayerForces` | tag | PLAYER FORCES: combined-slip budget, axle grip circle, soft tyre forces and the human rigid-body yaw/lateral integrate. |
| `ai-strategy.js` | `AiStrategy` | tag | AI STRATEGY: tyre-wear pace and the stint planner. |
| `ai-start.js` | `AiStart` | tag | AI START: the lights-out getaway plan and the lap-1 calm/headway policy, split from ai-drive.js (#6920 U4.2). |
| `ai-band.js` | `AiBand` | tag | AI PACE BAND: gap-to-player catch-up vs race-scripted fixed pace. |
| `ai-drive.js` | `AiDrive` | tag | AI DRIVE: situation-aware decisions for the kinematic AI field. |
| `ai-pace.js` | `AiPace` | tag | AI PACE: the AI-only vmax stages of updateCar, as named pure stages (#7258; decision 7244-1 B on #7148). updateCar builds a car's top-speed target (vmax) as a… |
| `ai-corridor.js` | `AiCorridor` | tag | AI-only reachable passing lanes. |
| `aero-zones.js` | `AeroZones` | tag | AeroZones: the ACTIVE AERO activation zones for the loaded circuit. |
| `drive-tune.js` | `DriveTune` | tag | DriveTune: the live driving-feel lets (PACE, wheelbase, steer, grip). |
| `brake-cue.js` | `BrakeCue` | tag | braking CUE: pulse RATE that says when to brake, never brakes for you. |
| `debris-draw.js` | `DebrisDraw` | tag | DebrisDraw: instanced drawing of the DebrisWorld pools (shard / marble / cone / panel). |
| `debris-world.js` | `DebrisWorld` | tag | Rapier side-world for render-only debris (adoption phases R0+R1, see spike/ADOPTION-PLAN.md Part 2). |
| `incident-sim.js` | `IncidentSim` | tag | Rapier bounded-takeover incident sim (adoption layer R2 + R3 + C1 + C3, see spike/ADOPTION-PLAN.md Part 2 R2/R3 and Part 3 C1/C3). |
| `contact-geometry.js` | `ContactGeometry` | tag | Physical road boundaries and oriented boxes in the local road plane. |
| `collide.js` | `Collide` | tag | Collide — car-to-car contact in the Frenet (prog, x) plane: the arc-bucket broadphase, the mass-weighted relaxation passes, the hard separation pass, the… |
| `wall-end-face.js` | `WallEndFace` | tag | WALL END FACE: the one case the lateral wall clamp gets wrong. |
| `wall-clamp.js` | `WallClamp` | tag | WALL CLAMP: per-side barrier / pit-wall / gantry limits, human slide-along + scrub, lane-side pit clamp, and the conditional road→world writeback when xPinned. |
| `ai-pitwall.js` | `AiPitWall` | LAZY_RACE_SESSION | AI PIT WALL (#7930 m6): rivalsOf, wetLapsToStop, replan and think, each on one plain world record. persona is "player" or "ai". |
| `debris-pools.js` | `DebrisPools` | LAZY_DEBRIS | DebrisPools: the Rapier debris side-world's pools (impact shards, A2 marbles, A3 cones, B2 barrier panels), their spawn / cull / wake helpers, the… |

**`js/lighting/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `knobs.js` | `LightKnobs` | tag | the LIGHTING TUNER knob registry: TUNE_DEFS (the slider registry — the `def` values ARE the shipped tuning; min/max/step are the clamps… |
| `track-lights.js` | `TrackLights` | tag | per-track lamp baking: floodColor / LAMP_KINDS (per-theme and per-fixture light character), the LAMP DENSITY / DARK-GAP FILL walks and buildTrackLights(track)… |
| `frame-lights.js` | `FrameLights` | tag | per-frame light state: setFrameLights (the nearest-CAP cull with the twilight scale, flicker / warm-up and the per-chunk full-set twin the renderer samples… |
| `lamp-bake.js` | `LampBake` | tag | LampBake: every static track lamp's diffuse pool, baked once per track into a world-space ground light map. |
| `lighting.js` | `LightTune` | tag | LightTune, the lighting façade every consumer addresses. |
| `profiles.js` | `LightStore` | tag | LIGHTING PROFILE STORE (LightStore.create(G)): the resolution and persistence half of the lighting tuner. js/lighting/knobs.js owns the registry (TUNE_DEFS +… |
| `atmosphere.js` | `Atmosphere` | tag | session atmosphere for js/game.js: applyRaceSettings(), the lighting/weather/time-of-day monolith (sun + sky + ambient + fog branches for night/dawn/dusk/day… |
| `tuner-boot.js` | `LightingTunerDoor` | tag | The lighting editor is a Visual Studio destination. |
| `presets.js` | `LightPresets` | LAZY_RACE | — (no header comment) |
| `sunset-progress.js` | `SunsetProgress` | LAZY_RACE_SESSION | SunsetProgress: the SUNSET → NIGHT arc (#13589). |
| `tuner-panel.js` | `TunerPanel` | LAZY_CAM_EDITOR | the LIGHTING TUNER panel UI for js/game.js: slider rows generated from TUNE_DEFS, group tabs, preview time-of-day/weather chips, COPY TO ALL TRACKS, the help… |

**`js/garage/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `experience.js` | `GarageExperience` | tag | reversible garage/home cameras, ambient clock, and honest part comparisons. |
| `scene-prims.js` | `GaragePrims` | tag | GaragePrims: the garage bay's mesh primitives and shared constants. |
| `scene-equipment.js` | `GarageEquipment` | tag | GarageEquipment: the pit equipment in the bay. build(g, liv, ctx) parks the rear jack, the wheel guns on their hose reels, the tyre trolleys, the floor boxes,… |
| `scene-live.js` | `GarageLive` | tag | GarageLive: the garage's LIVE atlas. |
| `scene-dress.js` | `GarageDress` | tag | GarageDress: the team dress of the garage bay. |
| `crew-draw.js` | `GarageCrewDraw` | tag | Shared pit-crew draw helpers and the crew body. |
| `crew-motion.js` | `GarageCrewMotion` | tag | Blender-authored guide motion: the KEYS block is written by tools/garage/author-crew-motion.py --write-runtime; the rest is hand code. |
| `crew-choreo.js` | `GarageCrewChoreo` | tag | GarageCrewChoreo: Blender-authored crew choreography. |
| `scene-crew.js` | `GarageCrew` | tag | GarageCrew: the pit crew in the garage on an arrival and the RACE! drive-out. |
| `pit-crew.js` | `PitCrewAnim` | tag | PitCrewAnim: the garage's crew at the in-race pit stop. |
| `scene.js` | `GarageScene` | tag | GarageScene: the room the setup preview happens in. |
| `arrival.js` | `GarageArrival` | tag | Pit-work arrival: a render-clock sequence, independent of race simulation. |
| `surface-inspection.js` | `GarageSurfaceInspection` | tag | Brief steady surface inspection. |
| `setup-camera.js` | `SetupCamera` | tag | the GARAGE SETUP-PREVIEW CAMERA for js/game.js (#carsetup): the turntable/orbit rig, its presets, pan and zoom, the active-aero demo, the preview mesh cache… |
| `prebuild.js` | `GaragePrebuild` | tag | the GARAGE pre-built while the title or race settings sits idle. |
| `pit-signs.js` | `PitSigns` | tag | PitSigns: each team's identity on the OUTSIDE of its pit garage. |
| `setup-tune.js` | `SetupTune` | tag | the SETUP SHEET: the car's mechanical set-up — anti-roll bars, ride height / rake, brake bias — per team, persisted, folded into the parts contract… |
| `setup-presets.js` | `SetupPresets` | tag | Named, bounded mechanical sheets. |
| `entrance-motion.js` | `GarageEntranceMotion` | LAZY_RACE | Blender-authored entrance motion. |
| `garage-data.js` | `GarageData` | LAZY_RACE | GarageData: the garage's Blender-authored tables, loaded LAZY. |
| `scene-moods.js` | `GarageSceneMoods` | LAZY_RACE | GarageSceneMoods: the garage's Blender LIGHT CUES, loaded LAZY (#8015 m2). |
| `arrival-rows.js` | `GarageArrivalRows` | LAZY_RACE | the GARAGE ENTER & LEAVE tuner's extra rows (VISUAL STUDIO, #garrival), out of the eager shell (#5660: each PR pays its boot bytes). |
| `crew-service.js` | `GarageCrewService` | LAZY_RACE | Timed garage service: blanket handlers, a rolling front jack and garage support. |
| `hi-prims.js` | `GarageHiPrims` | LAZY_RACE | GarageHiPrims: the EXTREME garage's dense primitives (GfxQuality feature "garageHi" / "crewHi", desktop EXTREME only). |
| `departure-wheels.js` | `GarageDepartureWheels` | LAZY_RACE_SESSION | Cached garage-departure wheel layers; spin is path distance / WHEEL_RADIUS. |
| `exterior-geometry.js` | `GarageExteriorGeometry` | LAZY_GARAGE_EXTERIOR | Detached circuit pit exterior: build once on selection, never on the render clock. |
| `exterior.js` | `GarageExterior` | LAZY_GARAGE_EXTERIOR | Selected-world garage exterior. |
| `setup-trials.js` | `SetupTrials` | LAZY_GARAGE_SETUP | Deliberate unscored launch comparisons. |
| `setup-experiments.js` | `SetupExperiments` | LAZY_GARAGE_SETUP | reversible garage setup experiments and the active-aero bench. |
| `livery-design-editor.js` | `GarageLiveryDesignEditor` | LAZY_GARAGE_SETUP | Livery editing tools. |
| `setup-sheet.js` | `SetupUI` | LAZY_GARAGE_SETUP | the GARAGE screen UI for js/game.js (#carsetup): everything about WHO you are and WHAT you drive. |

**`js/fx/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `particles.js` | `Particles` | tag | shared transient-particle pool (tyre smoke, collision and plank sparks, gravel/grass kickup, rain spray) for js/game.js. |
| `droplets.js` | `Droplets` | tag | Droplets: rain on the lens / visor for the ONBOARD cameras (cockpit, hood, helmet, T-cam). |
| `grade-tint.js` | `GradeTint` | tag | GradeTint: car-paint bases, the tuner scratch, and sky grade hue/sat. |
| `skidmarks.js` | `SkidMarks` | tag | SkidMarks: the tyre-mark ring buffer and its batched draw. |
| `car-fx.js` | `CarFx` | tag | CarFx: per-car motion effects js/game.js's render loop asks for once a car's grounded basis is built — the PLANK SPARKS a car throws when its floor bottoms… |
| `visor-optics-light.js` | `VisorLight` | LAZY_RACE_SESSION | VisorLight: the light model on the inside of the HELMET visor (#9278 m2, carved from js/fx/visor-optics.js). |
| `visor-optics-port.js` | `VisorPort` | LAZY_RACE_SESSION | VisorPort: the HELMET visor's eye-port geometry (#9278 m2, carved from js/fx/visor-optics.js). |
| `visor-optics.js` | `VisorOptics` | LAZY_RACE_SESSION | VisorOptics: the HELMET camera's eye-port and the light on the inside of its shield. |
| `visor-grime.js` | `VisorGrime` | LAZY_RACE_SESSION | VisorGrime: helmet-visor dirt, spray hits and tear-offs (#13573). |
| `snow.js` | `Snow` | LAZY_RACE_SESSION | Snow: the snow VISUALS' two amounts (fall, cover), their lag, the debug override and the snow sky (#15114). |

**`js/camera/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `offsets.js` | `CamTune` | tag | PER-CAMERA-MODE framing offsets (the CAMERA TUNER's data layer): the knob registry (CAM_TUNE_DEFS), the per-mode override store (localStorage apex26.camTune),… |
| `flyby-sight.js` | `FlybySight` | tag | FLYBY SIGHTLINES: what a flyby eye can actually SEE. |
| `flyby-clear.js` | `FlybyClear` | tag | flyby eye clearance: which props are solid, the lift over a roof, and the ground floor under a crane shot. |
| `flyby-panel.js` | `FlybyPanel` | tag | the FLYBY SHOT EDITOR pause-menu panel: pick a shot from the pre-race sequence (js/camera/flyby-seq.js), scrub the whole run, edit every pose field live… |
| `director.js` | `Director` | tag | LIVE TV DIRECTOR (Director.create(G)): a broadcast-style camera brain for the race the player is driving. |
| `photo-looks.js` | `PhotoLooks` | tag | photo-mode look presets: a transient grade applied while the free camera is open, restored when the visit ends. |
| `photo-kit.js` | `PhotoKit` | tag | photo-mode kit extras: composition grids, depth-of-field hint, and per-circuit camera bookmarks (apex26.freecamMarks). |
| `free-cam.js` | `FreeCam` | tag | the FREE CAMERA pause-menu panel (#freecam): photo mode's fly-cam (js/camera/photo-cam.js) as a first-class tool, with a speed dial, roll, FOV, snaps to the… |
| `photo-cam.js` | `Photomode` | tag | photo mode for js/game.js: the free-fly camera (WASD/mouse/touch sticks, drag-to-look), enter/exit plumbing (render-scale bump, HUD hide, panel tuck) and its… |
| `replay-buf.js` | `ReplayBuf` | tag | Solo instant replay keeps 20 s of field poses at 30 Hz in a bounded RAM ring. |
| `results-cam.js` | `ResultsCam` | tag | RESULTS CAM (ResultsCam.create(G)): chequered-flag finish cut, slow orbit behind the results sheet, and a short highlights montage from the solo ReplayBuf tags. |
| `cam-tuner-boot.js` | `CamTunerPanel` | tag | CAMERA TUNER boot stub (FULL). |
| `cockpit-opts.js` | `CockpitOpts` | tag | CockpitOpts: player-facing options for the first-person view. |
| `cockpit-finishes.js` | `CockpitFinishes` | tag | first-person finish preferences. |
| `cockpit-preview.js` | `CockpitPreview` | tag | isolated cockpit option preview. |
| `fov-mode.js` | `CamFov` | tag | one speed-FOV curve for every player camera. vantage.js asks CamFeel.modeFov, which forwards here, so the recipe is not buried in look-back and shake. |
| `feel.js` | `CamFeel` | tag | CamFeel: in-race camera feel that must not grow game.js. |
| `cam-groups.js` | `CamGroups` | tag | CamGroups: the ONE table of which player cameras count as "onboard" and which take the cockpit HUD layout, by CamModes id. |
| `cam-comfort.js` | `CamComfort` | tag | AUTO COMFORT camera preset. |
| `fov-fit.js` | `CamFovFit` | tag | aspect-aware vertical FOV fit. camFov / vantage FOVs are VERTICAL. |
| `vantage-ride.js` | `VantageRide` | tag | chase-rig ride height: one smoothed centreline height and grade, plus the C1 ground-floor blend. |
| `vantage.js` | `GameCams` | tag | the camera-vantage solver for js/game.js: all per-mode framing (cockpit/hood/tcam/rear, chase/far/drift, heli/side/cinematic/low/overhead/reverse, plus… |
| `cam-picker.js` | `CamPicker` | tag | CAM button picker: hold or right-click opens the view grid, arrow keys move it, AUTO appears only while a WATCH runs. |
| `mode-switch.js` | `CamModes` | tag | CamModes — the PLAYER camera-mode switch UI: the CAM button (tap to cycle, hold/right-click for the picker grid) and the C-key cycle. |
| `extra-rigs.js` | `ExtraRigs` | LAZY_RACE_SESSION | EXTRA player camera rigs (RIVAL LOCK, PIT WALL, DRONE FOLLOW): append-only CAM_MODES solvers kept out of vantage.js for file-size headroom. |
| `trackside.js` | `TracksideCams` | LAZY_RACE_SESSION | TRACKSIDE fixed cameras: one eye per measured corner, outside the fence, auto-switching as the subject car passes. |
| `cam-avoid.js` | `CamAvoid` | LAZY_RACE_SESSION | broadcast-camera wall / building avoidance for open circuits. |
| `look-apex.js` | `LookApex` | LAZY_RACE_SESSION | LOOK TO APEX (#13570): the driver's head turns a few degrees into the corner before turn-in, the way a real driver looks for the apex. |
| `feel-fx.js` | `CamFx` | LAZY_RACE_SESSION | CamFx: the chase-cam ACCELERATION SURGE and the render-only IMPACT HOLD + FLASH (#7095, #6543 I1 + I3, D-053). |
| `flyby-shots-data.js` | `FlybyShotsData` | LAZY_TRACK_BUILD | FLYBY SHOT TABLE: the shipped pre-race flyby sequence. |
| `flyby-marks.js` | `FlybyMarks` | LAZY_TRACK_BUILD | FLYBY MARKS: what a flyby shot is ABOUT on this circuit — its landmarks (the built scenery it is recognised by), the lap's bounds, and its corners (apex arc,… |
| `flyby-seq.js` | `FlybySeq` | LAZY_TRACK_BUILD | FLYBY SHOT SEQUENCER: the pre-race loading screen's camera. |
| `tuner-panel.js` | `CamTunerEditor` | LAZY_CAM_EDITOR | the CAMERA TUNER pause-menu panel: a chip per player camera mode plus a slider per knob from CamTune.defs(), comfort knobs, a global baseline scope, presets,… |
| `flyby-editor.js` | `FlybyEditor` | LAZY_CAM_EDITOR | FLYBY SHOT EDITOR DOM panel (LAZY_CAM_EDITOR). |
| `cockpit-class.js` | `CockpitClass` | LAZY_CAM_EDITOR | PER-CLASS COCKPIT (#12898; LAZY_CAM_EDITOR, loaded beside the class picker by js/garage/setup-camera.js). |

**`js/overlay/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `feed.js` | `OverlayFeed` | tag | stream/broadcast overlay frame schema. |
| `bridge.js` | `OverlayBridge` | tag | OverlayBridge: the same-browser transport between the game and overlay.html. |
| `publisher.js` | `OverlayPublisher` | tag | OverlayPublisher: the game page's half of the stream overlay. |
| `render.js` | `OverlayRender` | OVERLAY_PAGE | transform-only DOM painter for overlay.html. |

**`js/xr/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `xr-opts.js` | `XROpts` | tag | XROpts: SETTINGS › DISPLAY rows for VR MODE + VR RENDERER. |
| `xr-boot.js` | `XrBoot` | tag | WebXR boot wiring. |
| `xr-plan.js` | `XRPlan` | LAZY_XR | XRPlan: pure boot-time VR renderer path selection. |
| `xr-rig.js` | `XrRig` | LAZY_XR | XR seated-rig math (pure). |
| `xr-input.js` | `XrInput` | LAZY_XR | XR controller → Input.remoteSample / remoteEvent. |
| `xr-session.js` | `XrSession` | LAZY_XR | WebXR immersive-vr session owner. |
| `apex-xr.js` | `ApexXR` | LAZY_XR | ApexXR: thin façade over XRPlan + XrSession for boot / settings. |
| `xr-ui.js` | `XrUi` | LAZY_XR | ENTER VR button. |
| `xr-hud.js` | `XrHud` | LAZY_XR | XR cockpit HUD texture + comfort vignette. |

**`js/render/glx/shaders/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `glsl-chunks.js` | `GLXChunks` | DEFERRED:webgl2 | GLXChunks: shared GLSL leaves for the WebGL2 shader sources. |
| `glsl-lit.js` | `GLXShaders` | DEFERRED:webgl2 | GLSL sources for the WebGL2 renderer (js/render/glx/glx.js): the LIT program (LIT_VS/LIT_FS) — the scene pass: PBR sun + hemisphere ambient + 48 point lights,… |
| `glsl-sky.js` | `GLXShaders` | DEFERRED:webgl2 | GLSL sources for the WebGL2 renderer (js/render/glx/glx.js): the SKY dome program (SKY_VS/SKY_FS) — gradient + sun + clouds + stars, fullscreen triangle at… |
| `glsl-fx.js` | `GLXShaders` | DEFERRED:webgl2 | GLSL sources for the WebGL2 renderer (js/render/glx/glx.js): the small effect programs — blob shadow (SHADOW_*), skid-mark stamps (MARK_*), racing-line de… |
| `glsl-post.js` | `GLXShaders` | DEFERRED:webgl2 | GLSL sources for the WebGL2 renderer (js/render/glx/glx.js): the post chain — POST_VS fullscreen triangle, bloom (BRIGHT/BLUR/DOWN/UP), SSAO, volumetric sun… |

**`js/render/glx/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `post.js` | `GLXPost` | DEFERRED:webgl2 | GLX post-processing subsystem (split out of js/render/glx/glx.js). |
| `shadow.js` | `GLXShadow` | DEFERRED:webgl2 | GLX shadow subsystem (split out of js/render/glx/glx.js). |
| `chunked.js` | `GLXChunked` | DEFERRED:webgl2 | GLX chunked-mesh subsystem (split out of js/render/glx/glx.js). |
| `soft.js` | `GLXSoft` | DEFERRED:webgl2 | GLX soft-present overlay (split out of js/render/glx/glx.js). |
| `materials.js` | `GLXMaterials` | DEFERRED:webgl2 | GLX baked material arrays (split out of js/render/glx/glx.js). setMaterialMaps adopts the pack; bindMaterialMaps binds it on units 10 and 11. |
| `gpu-timer.js` | `GLXGpuTimer` | DEFERRED:webgl2 | GLX GPU frame timer (split out of js/render/glx/glx.js). |
| `texledger.js` | `GLXTexLedger` | DEFERRED:webgl2 | GLX texture ledger (split out of js/render/glx/glx.js, #9726 m2). |
| `glx.js` | `GLXBackend` | DEFERRED:webgl2 | WebGL2 renderer core: the PBR GGX lit pass (sun + 48 spot lamps, shadow maps, procedural materials, wet road, fog), the procedural sky and the FX passes — ~13… |

**`js/render/webgpu/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `wgsl-chunks.js` | `WGSLChunks` | DEFERRED:webgpu | WGSL shader chunks (WGSLChunks). |
| `wgsl-post.js` | `WGSLPost` | DEFERRED:webgpu | WGSL post-processing shaders (WGSLPost). |
| `wgsl-fx.js` | `WGSLFx` | DEFERRED:webgpu | WGSL foreground-FX shaders (WGSLFx). |
| `wgx-shadow.js` | `WGXShadow` | DEFERRED:webgpu | WGX shadow subsystem (split out of js/render/webgpu/wgx.js). |
| `wgx-chunked.js` | `WGXChunked` | DEFERRED:webgpu | WGX chunked-mesh subsystem (split out of js/render/webgpu/wgx.js). |
| `wgx-post.js` | `WGXPost` | DEFERRED:webgpu | WGX post-processing subsystem (split out of js/render/webgpu/wgx.js). |
| `wgx-roadlut.js` | `WGXRoadLut` | DEFERRED:webgpu | WGXRoadLut: the pure, device-free half of WGX's road LUT (the packed (s, lateral x, half-width) table) and the toF32 coercion it shares with the mesh packer. |
| `wgx-debug-labels.js` | `WGXDebugLabels` | DEFERRED:webgpu | WGX debug labels (#2964). install(device) wraps GPUDevice create* so every buffer / texture / sampler / pipeline / bind group / query set carries a `label`,… |
| `wgx.js` | `WGX` | DEFERRED:webgpu | WebGPU renderer backend (WGX). |

**`js/render/three/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `tsl-chunks.js` | `TLXShaders` | DEFERRED:three | TLXShaders.chunks: shared TSL leaves for the three.js backend. |
| `tsl-viewport.js` | `TLXShaders` | DEFERRED:three | TLXShaders.viewport: the ONE place TLX maps a screen position to a texture position when a render target is drawn into a SUB-VIEWPORT of a fixed, larger… |
| `tsl-carsurf.js` | `TLXCarSurf` | DEFERRED:three | TLXCarSurf: EXTREME car-surface shading detail for the TLX lit program (GfxQuality feature `carSurf`). tsl-lit.js reads GfxQuality.feature("carSurf") ONCE at… |
| `tsl-lamp-grid.js` | `TLXShaders` | DEFERRED:three | TLXShaders.lampGrid: the CPU side of TLX's PER-CHUNK LAMPS, carved out of tsl-lit.js (#9282 m1, #7142). tsl-lit.js owns the three fixed textures' NODES and… |
| `tsl-road-marks.js` | `TLXShaders` | DEFERRED:three | TLXShaders.roadMarkings: TLX's painted road markings, carved out of tsl-lit.js (#9724 m1, #7151). roadMarkings({ TSL }) builds the TSL Fn ONCE per lit factory… |
| `tsl-pbr.js` | `TLXShaders` | DEFERRED:three | BRDF and cloud-shadow leaves for the TLX lit factory. |
| `tsl-lit.js` | `TLXShaders` | DEFERRED:three | TLXShaders.lit: the TSL lit-shader core for the TLX backend (M3). |
| `tsl-sky.js` | `TLXShaders` | DEFERRED:three | TLXShaders.sky: the procedural sky for the TLX backend (M5). |
| `tsl-fx.js` | `TLXShaders` | DEFERRED:three | TLXShaders.fx: the FX materials for the TLX backend (M6). |
| `tsl-gi.js` | `TLXShaders` | DEFERRED:three | TLXShaders.gi: the desktop-tier screen-space passes of the TLX backend (GTAO, SSGI, DoF, motion blur) and their tier plan. |
| `tsl-post.js` | `TLXShaders` | DEFERRED:three | TLXShaders.post: the TSL post-chain shaders for the TLX backend (M8). |
| `tsl-aa.js` | `TLXAA` | DEFERRED:three | TLXAA: the desktop-tier anti-aliasing and output maths for TLX (docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md, features traa / superSample / ss2x / hdrOut). |
| `tlx-util.js` | `TLXUtil` | DEFERRED:three | TLXUtil: module-level helpers carved out of tlx.js (#6821, #6607 row 8): pumpAnimation (three's rAF pump), texStandIn (the 1x1 canvas a released texture… |
| `tlx-shadow-math.js` | `TLXShaders` | DEFERRED:three | TLXShaders.csmMath: the pure maths of the GRAPHICS: EXTREME shadow extras (far sun cascades and extra lamp maps), carved out of tlx-shadow.js (#7926 m4). |
| `tlx-shadow.js` | `TLXShaders` | DEFERRED:three | TLXShaders.shadowSys: the three-map shadow subsystem for the TLX backend (M4). |
| `tlx-chunked.js` | `TLXShaders` | DEFERRED:three | TLXShaders.chunked: the chunked-mesh subsystem for the TLX backend (M7). |
| `tlx-post-discard.js` | `TLXShaders` | DEFERRED:three | TLXShaders.postDiscard: the scene target's store DISCARDS, carved verbatim out of tlx-post.js (#7926 m4): the depth (A-P1), the ssrTag (A-P2) and the velocity… |
| `tlx-post.js` | `TLXShaders` | DEFERRED:three | TLXShaders.postChain: the post-processing ORCHESTRATION for the TLX backend (M8). |
| `tlx-mem.js` | `TLXShaders` | DEFERRED:three | TLXShaders.memCensus: the texture / render-target / buffer byte census for the TLX backend, the three-path answer to GLX.texCensus() (glx.js). |
| `tlx-mirror-release.js` | `TLXMirrorRelease` | DEFERRED:three | tlx-mirror-release.js — TLX's static-geometry CPU-mirror release (releaseGeoMirrors), carved out of tlx.js (#9718 m2, #7151). |
| `tlx-texpool.js` | `TLXTexPool` | DEFERRED:three | TLXTexPool: the retired-texture pool carved out of tlx.js (#6821, #6479 row 10). |
| `tlx-texhandle.js` | `TLXTexHandle` | DEFERRED:three | TLXTexHandle: the backend's texture-handle methods (createTexture, uploadTexture, refillTexture), carved verbatim out of tlx.js (#9718 m1, #7151). |
| `tlx-mirror.js` | `TLXMirror` | DEFERRED:three | TLXMirror: the rear-view mirror TARGET carved out of tlx.js (#7875 PR B, #7335 P3): the render target's shape (A·W14: the scene pass's attachment list, so the… |
| `tlx-matpack.js` | `TLXMatPack` | DEFERRED:three | TLXMatPack: the baked PBR material pack carved out of tlx.js (#7875 PR B2, #7335 P3): the 1×1×17 placeholder arrays tsl-lit binds at factory time, the layer… |
| `tlx-xr.js` | `TLXXr` | DEFERRED:three | TLXXr: the WebXR Phase 0 binding carved out of tlx.js (#7875 PR B3, #7335 P3): the XRWebGLLayer attach / detach with its generation guard, the IWER… |
| `tlx-debug.js` | `TLXDebug` | DEFERRED:three | TLXDebug: the __tlx debug surface carved out of tlx.js (#6821, #6479 row 9). create(S) returns the object tlx.js exposes as api.__tlx. |
| `tlx-warmprobe.js` | `TLXWarmProbe` | DEFERRED:three | tlx-warmprobe.js — TLX's warm-probe helpers, carved out of tlx.js (#9718 m3, #7151): compileWarmProbe (a cached probe mesh per geometry, material and winding… |
| `tlx-softblit.js` | `TLXSoftBlit` | DEFERRED:three | TLXSoftBlit: the soft-present readback and #game-soft overlay, carved verbatim out of tlx.js (#7926 m4c). |
| `tlx.js` | `TLX` | DEFERRED:three | TLX: default three.js/TSL renderer behind js/render/gfx.js. |
| `tsl-mat-detail-math.js` | `TLXShaders` | LAZY_AGENT | TLXShaders.matDetailMath: the plain-JS twin of the EXTREME matDetail weight maths in tsl-lit.js (mdHexGrid / mdBiW / mdVarScale / mdRamp), carved out of… |
| `tsl-surface.js` | `TLXSurface` | LAZY_GFX_HI | TLXSurface: close-up road surfaces for the TLX lit program (#6509 items 1 + 2; GfxQuality features `closeLayers` and `wearMask`, FEATURES level 2: desktop… |

**`js/agent/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `agent-race.js` | `AgentRace` | LAZY_AGENT | AgentRace: shared race/count predicates for the agent surface (#7932 m10, #8333 rows 4 and 10). |
| `agentview-raster.js` | `AgentRaster` | LAZY_AGENT | AgentRaster: the text rasterisers behind the agent view's ONE optional composition aid, render({what}). frame() renders the camera view as a depth-sor… |
| `agentview-corners.js` | `AgentCorners` | LAZY_AGENT | AgentCorners: the corner table of the agent view (buildCorners, roadShapeAt, peakFracs, corners, nextCorner, upcomingCorners). |
| `agentview.js` | `AgentView` | LAZY_AGENT | AgentView: the agent-facing JSON view of the running game. __apex is a dev console: ~180 flat hooks, each answering one narrow question, most of them … |
| `apex-net.js` | `ApexNet` | LAZY_AGENT | ApexNet: the netplay and VS FRIEND lobby hooks of the window.__apex API (net, netLoopback, netPeer*, netTick, lobby*). |
| `apex-cam.js` | `ApexCam` | LAZY_AGENT | ApexCam: camera hooks of window.__apex (camera, flyby, free-cam, orbit, garage). |
| `apex-track.js` | `ApexTrack` | LAZY_AGENT | ApexTrack: track-geometry hooks of window.__apex. |
| `apex-lobby.js` | `ApexLobby` | LAZY_AGENT | ApexLobby: session and field hooks of window.__apex. |
| `apex-play.js` | `ApexPlay` | LAZY_AGENT | ApexPlay: the def() registry for NEW __apex hooks (#6962, #6920 U4.4). |
| `apex-drill.js` | `ApexDrill` | LAZY_AGENT | __apex.drill*: drive a LEARN drill without its dialog (#7067, #6559 step 0). |
| `apex-gpu-capture.js` | `ApexGpuCapture` | LAZY_AGENT | ApexGpuCapture (#2964): dev-only __apex.gpuCapture toggle that injects vendored Spector.js (captureCanvas) or webgl-lint into the page for GLX / TLX WebGL… |
| `apex-lifecycle.js` | `ApexLifecycle` | LAZY_AGENT | ApexLifecycle: __apex.lifecycle(), the page/render lifecycle hook (#2572). |
| `apex.js` | `ApexApi` | LAZY_AGENT | the window.__apex dev/test API for js/game.js (~220 methods: staging, cameras, track geometry, telemetry, session control, lighting, input override, h… |
| `bridge-link.js` | `BridgeLink` | LAZY_AGENT | BridgeLink: start the phone bridge (js/agent/apex-bridge.js) from INSIDE the running app (#5259). |
| `apex-bridge.js` | `ApexBridge` | LAZY_AGENT | ApexBridge: drive the live game on a real phone from a Claude session, through one GitHub issue. |

**`js/net/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `transport-loopback.js` | `NetLoopback` | LAZY_AGENT | NetLoopback — the in-memory two-endpoint wire behind NetTransport.loopback(): latency, jitter and seeded loss on the unreliable channel, ordered delivery on… |
| `bytes.js` | `NetBytes` | LAZY_NET | NetBytes — the byte<->text codecs every js/net module needs, in ONE place. |
| `nostr.js` | `NetNostr` | LAZY_NET | NetNostr — the room-code rendezvous, over public Nostr relays. |
| `rendezvous.js` | `NetRendezvous` | LAZY_NET | NetRendezvous — a short room code instead of a pasted invite. |
| `sdp.js` | `NetSdp` | LAZY_NET | NetSdp — the invite code's payload, as bytes instead of prose. |
| `qr.js` | `NetQr` | LAZY_NET | NetQr — an invite you point a camera at. |
| `scan.js` | `NetScan` | LAZY_NET | NetScan — reading a QR code with the device camera, in the page. |
| `ice.js` | `NetIce` | LAZY_NET | NetIce — the STUN/TURN list NetTransport.rtc() gathers with. |
| `transport.js` | `NetTransport` | LAZY_NET | NetTransport — the wire under multiplayer, and the seam that keeps the netcode testable. |
| `transport-rtc.js` | `NetRtc` | LAZY_NET | NetRtc — the WebRTC wire behind NetTransport.rtc(): two DataChannels on one RTCPeerConnection (state unreliable, event reliable with a critical-type… |
| `handshake.js` | `NetHandshake` | LAZY_NET | NetHandshake — getting two browsers connected with NO server of ours. |
| `lobby-codes.js` | `LobbyCodes` | LAZY_NET | lobby invite/answer paste, copy, share, scan, and QR helpers. |
| `lobby-roster.js` | `LobbyRoster` | LAZY_NET | LobbyRoster: the stateless leaves of the VS FRIEND room's roster DOM (team lookup, css colour, span/replace/summaryRow helpers, driver/team labels, the seat… |
| `lobby-settings.js` | `LobbySettings` | LAZY_NET | LobbySettings: VS FRIEND race-settings normalise + custom-circuit wire payload. |
| `interp.js` | `NetInterp` | LAZY_NET | NetInterp — draw a rival smoothly from late, reordered or missing poses. |
| `snapshot.js` | `NetSnapshot` | LAZY_NET | NetSnapshot — what actually goes on the wire, and how a rival is drawn smoothly from packets that arrive late, out of order, or not at all. |
| `wire-schema.js` | `NetWire` | LAZY_NET | NetWire — the ONE declaration of every reliable VS FRIEND event (#6859 phase 1). |
| `session.js` | `NetSession` | LAZY_NET | NetSession — the layer between a transport and the game. |
| `quali-wire.js` | `QualiWire` | LAZY_NET | QualiWire — one validation site for a peer's qualifying time. |
| `strategy-wire.js` | `StrategyWire` | LAZY_NET | StrategyWire — the versioned tyre and pit payload on the reliable channel. |
| `spectate.js` | `NetSpectate` | LAZY_NET | NetSpectate — the role policy shared by NetPlay's seat assignment and send gates. |
| `netplay.js` | `NetPlay` | LAZY_NET | NetPlay — the game side of multiplayer. |
| `lobby.js` | `NetLobby` | LAZY_NET | NetLobby — getting two people into the same race, with no server. |
| `phone-pairing-ui.js` | `PhonePairingUI` | LAZY_NET | PhonePairingUI — desktop side of the paired phone wheel. |

**`js/circuits/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `<id>.js × 52` | `TrackDefs` | LAZY_CIRCUIT | 52 full circuit definitions (LAZY_CIRCUIT); title boots `js/track/circuit-meta.js` and hydrates path/payload on pick — see the "js/circuits/<id>.js" section |

**`js/circuits/scenery/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `<id>.js × 52` | `TrackScenery` | LAZY_SCENERY | 52 bespoke `scenery(api)` closures, one per circuit, fetched when that circuit is built |

**`js/share/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `share-card-data.js` | `ShareCardData` | LAZY_RESULTS_SHEET | pure, JSON-safe data models for exported result cards. |
| `share-card-layout.js` | `ShareCardLayout` | LAZY_RESULTS_SHEET | pure card layout: model + spec + text metric -> paint ops. |
| `share-card.js` | `ShareCard` | LAZY_RESULTS_SHEET | canvas painter, PNG encoder and Web Share/download delivery. |
| `share-card-chips.js` | `ShareCardChips` | LAZY_RESULTS_SHEET | the SHARE CARD chip and its preview sheet: one shape for every result screen. |

**`js/social/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `paddock.js` | `Paddock` | LAZY_RESULTS_SHEET | Paddock: no-login mini-league via #paddock= links and compact APXP1 daily result codes. |

**`js/learn-drills/`**

| File | Global | Loaded | Purpose (header, first sentence) |
|---|---|---|---|
| `registry.js` | `DrillRegistry` | LAZY_LEARN | DrillRegistry: the one host for LEARN's on-track scenario drills (#6920 U4.1, #6559 step 0). |
| `drill-card.js` | `DrillCard` | LAZY_LEARN | DrillCard: a LEARN drill's result card and its one medal store (#6559 §1b, step 2; #7039). medalOf(r, tiers) is pure. tiers = {bronze, silver, gold,… |
| `aero.js` | `AeroDrill` | LAZY_LEARN | AeroDrill: LEARN's Aero Lab Scenario, moved out of js/ui/learn-door.js (#6920 U4.1b, move-only). |
| `thumb-drill.js` | `ThumbDrill` | LAZY_LEARN | THUMB DRILL, LEARN's on-track sequel to the Vegas Thumb Trainer (#6927). |
| `lines.js` | `LinesDrill` | LAZY_LEARN | RACING LINES: the apex-choice drill (#6559 step 10, #6551 §3). |
| `tyre-heat.js` | `TyreHeatDrill` | LAZY_LEARN | TYRE THERMAL LAB: LEARN's tyre-heat lesson on track (#6559 step 8, #6551 §1). |
| `taper.js` | `TaperDrill` | LAZY_LEARN | TAPER HUNT: LEARN's deployment drill on track (#6559 step 6, #6550 D1). |
| `grip.js` | `GripDrill` | LAZY_LEARN | GRIP & BRAKING: the friction-circle drill (#6559 step 4, #6551 §2, #7040). |
| `torque.js` | `TorqueDrill` | LAZY_LEARN | TORQUE FILL EXIT: LEARN's brake-blend drill on track (#6559 step 12, #6550 D3b). |
| `wake.js` | `WakeDrill` | LAZY_LEARN | WAKE FOOTPRINT: the Chassis X-Ray drill (#6559 step 7, #6555 §1). |
| `telemetry.js` | `TelemetryDrill` | LAZY_LEARN | TELEMETRY DETECTIVE: compare two runs at the SAME DISTANCE (#6559 step 14, #6551 §4). |
| `harvest.js` | `HarvestDrill` | LAZY_LEARN | HARVEST STOP: LEARN's brake-blend drill on track (#6559 step 11, #6550 D3a). |
| `charge.js` | `ChargeDrill` | LAZY_LEARN | CHARGE-SUSTAINING LAP: LEARN's hybrid lesson on track (#6559 step 13, #6550 D2). |
| `rain-groove.js` | `RainDrill` | LAZY_LEARN | WET WEATHER LINES: find the groove (#6559 step 15, #6551 §5 variant A). |
| `dive.js` | `DiveDrill` | LAZY_LEARN | DIVE TEST: the Suspension & Anti-Dive lesson on track (#6559 step 9, #6555 §2; Bryce's decision D2, #6559). |
| `sim-drill.js` | `SimDrill` | LAZY_LEARN | SimDrill: the runtime the strategy drills share (#6559 kind "sim", steps 16-17; design #6554 §0). |
| `vsc.js` | `VscDrill` | LAZY_LEARN | VSC: BOX OR STAY, the VSC Pit Strategy drill (#6559 step 17, design #6554 §1). |
| `stint.js` | `StintDrill` | LAZY_LEARN | STINT: TWO CURVES, the Fuel & Tyre Degradation drill (#6559 step 16, design #6554 §3). |
| `undercut.js` | `UndercutDrill` | LAZY_LEARN | the LEARN pit duel (#6559 step 18 / #6554 §2). |
<!-- /@gen-arch:modules -->

---

## Reorg (2026-07)

The July 2026 architecture reorg moved every module into a domain directory
(old→new map in the git history) and split the three giants (`game.js` 8,955 →
~4,700 lines as measured then; the old `glx-shaders.js` → chunked shader files;
`buildProps` → four scenery modules).

**That 4,700 is a historical measurement, not a current one.** `game.js` grew
back to its ceiling (9,759 lines at the 2026-09-29 ratchet) — extraction moved code out once and nothing stopped it
accumulating again until the size ratchet (`tests/data/ratchets.json`, checked by `tools/check/ratchets.mjs`) put a ceiling on
the file (lowered with each extraction). Treat the number as a record of what
the reorg achieved, and `wc -l js/game.js` against the current ceiling as the
truth about today.

The mechanisms that keep a no-build, script-tag codebase coherent after the split:

- **The `G` ctx façade.** Extracted domain modules (`js/physics/*`, `js/ui/*`,
  `js/race/*`, …) never reach into game.js's closure. game.js builds one `G`
  object — live getters/setters over its closure state (player, cars, race
  flags, …) plus stable helpers — and instantiates each module once via
  `Module.create(G)`. A module reads `G.player`, calls `G.helpers`, and stays
  testable/loadable in isolation.
- **`tools/manifest.cjs`** — the load-order single source of truth, asserted by
  `tests/unit/load-order.test.mjs`. Its `HARD_EDGES` list records **eval-time load
  dependencies** among `FULL` files (B destructures A's global at eval time, so A
  must precede B — e.g. `js/physics/consts.js` before `js/game.js`); each tagless
  roster has its own edge list with the same meaning (`DEFERRED_EDGES` orders the
  shaders before glx.js, `LAZY_EDGES`, …). Its `TRACK_VM` list names the files
  `tools/track/verify-track.cjs` and the VM-based tests load into a bare Node VM, so
  headless guards follow the layout automatically.
- **`tools/check/extract-module.mjs`** assists further extractions from game.js:
  it lists a line range's free references and, given the mutable closure `let`s,
  writes the range rewritten against `G.<name>` plus the façade's getter/setter
  lines (`--out` / `--g-out`). It writes only those outputs — the manifest entry
  and `node tools/gen/gen-shell.mjs` are still yours.
- **Cache busting is the DEPLOY's job** — the committed shell reads `?v=dev` on
  every tag; `pages.yml` rewrites them to content hashes and stamps the
  generation while staging (`tools/desktop/stage.mjs --stamp`, which runs
  `tools/ci/bump-cache.mjs --apply` on `_site`). There
  is NO bump after a `js/`/`css/` edit, and `bump-cache --apply` REFUSES on the
  repo (exit 2). The tag blocks themselves are written by
  `tools/gen/gen-shell.mjs`, never by hand.

### Deferred follow-ups

Open reorg debt (game.js pass 2 — promote the remaining closure `let`s to a shared
state object; the `TUNE_DEFS` hand-mirrors in `glx.js`/`gfx.js`) is tracked in
[notes/DEFECT-LEDGER.md](notes/DEFECT-LEDGER.md) §8 Backlog; the done items were removed 2026-09-30.

### Extraction lessons

**The payoff is testability, not tidiness.** Race control is the clearest
case: 118 lines in the middle of `game.js` had exactly one assertion anywhere
in the suite, because the only way to reach the machine was to stage real
settled debris in a browser. As a module taking its hazard picture through a
seam, it gets `tests/unit/race-control.test.mjs` — a unit suite that runs in milliseconds
covering the hysteresis, the time caps and the storage-format migration. None
of that was reachable before, and nobody had chosen for it not to be.

**Check for leftovers after every extraction.** Three for three so far:
aerozones COPIED two constants instead of moving them; race control left the
settings panel reading a deleted `_cautionOn` (a `ReferenceError` on opening
race settings, which no test opens). `grep` the removed symbol names — the
suite will not do it for you.

**Sort candidates by boundary crossings, not by line count.** The two measured
in the 2026-08 pass came out at opposite ends and the difference decided which
was taken:

| candidate | lines | crossings | verdict |
|---|---:|---:|---|
| lighting profile store | ~94 | 0 new | taken — the whole surface was ALREADY on `G` for four other files |
| garage live preview | ~415 (notes/ARCHITECTURE-REVIEW.md's measurement) | ~15 new | taken 2026-09-22 as `js/garage/setup-camera.js` — on the car-drawing seam below, not on fifteen new accessors |

The garage preview is the bigger block and the more obvious target — its
natural partner `js/garage/setup-sheet.js` already exists — and taking it on
`G` alone would have widened the façade by half again for one screen:
`teamDecalState`, `drawAeroFlaps`, `drawCarDecals`, `carDecalNum`,
`carPaintMat`, `partsVisualKey`, `resolveLivery`, `MAT_REFLECT_X` … none of
which `G` carries. That is precisely the review's warning about `G` being a
*migration* device used as an *architecture*: an extraction that adds fifteen
accessors has moved the coupling, not removed it. So it went the way this
section said to take it — on the CAR-DRAWING SEAM `js/car/car-draw.js` and
`js/render/shared/shadow-pass.js` already use, `Module.create(G, deps)`, with
`G` unchanged. `setupPreviewOn` itself stays in game.js:
`render()`'s gate is game.js's own.

**Splitting the two megafunctions is NOT recommended.** `render()` and
`updateCar()` are ~1,370 and ~1,130 lines (2026-08 measurement), and `updateCar`'s tyre model is one
continuous integration over ~40 interdependent locals — extracting it means
inventing a state struct and risking the determinism that
`tests/specs/physics-characterization.spec.js` now pins, for no functional gain.
Take the cohesive blocks around them instead.

`tests/data/ratchets.json` (`tools/check/ratchets.mjs`, `tests/unit/ratchets.test.mjs`) is the guard that makes this stick: a per-file
line ceiling you LOWER when you extract. It exists because this file's own
note above — that extraction happened once and nothing stopped the file
growing back — was demonstrated again in miniature during the 2026-08 cleanup,
when two extractions removed 91 lines from game.js and a concurrent branch
added 130 over the same period. Nobody did anything wrong; nothing was
watching.

---

## js/core/log.js — `Log`

Levelled, namespaced logging with a retained ring buffer. Loads FIRST in
`tools/manifest.cjs`, so any module can log at evaluation time.

```
Log.error/warn/info/debug(ns, ...args)   ns from Log.NAMESPACES (tests/unit/log-namespaces.test.mjs)
Log.enabled(ns, level)                -> bool   (guard hot-path debug calls)
Log.level(spec?)                      -> resolved thresholds; a string applies one
Log.persist(spec|null)                -> remember it across reloads
Log.records({ns, level, since, limit}) -> [{id, t, ns, level, msg}]
Log.clear()
```

Two independent thresholds: the CONSOLE level (default `warn`) decides what a
human sees, the BUFFER level (default `info`) decides what is retained for
`__apex.logs()`. Retention is never lower than the console level — the ring is
what you read after the fact, so it cannot hold less than what printed.

Configured by `Log.level()`, `?log=<spec>`, or `apex26.logLevel`; specs are
`"debug"`, `"scenery:debug"`, `"buffer:trace"`, comma-separated. Records are
flattened to strings at emit time so a diagnostic never keeps a mesh alive.
Every host lookup is feature-detected — the track engine also runs in a Node VM
with no `localStorage` and no `location`.

## js/core/mat4.js — `M4`, `V3`

Column-major `Float32Array(16)`, compatible with `uniformMatrix4fv`. Every
operation is non-allocating (writes into a caller-owned `out`) — the earlier
allocating siblings (`mul`, `perspective`, `lookAt`, `translation`, `rotX`/
`rotY`/`rotZ`, `scale`, `invert`, `transformPoint`, `ortho`, and all of `V3`
except `norm`) were removed as dead code (2026-08): a full second
implementation nobody had switched away from, zero callers anywhere in the
repo including tests and tools.

```
M4.ident()                              -> mat
M4.mulTo(out, a, b)                     -> out (a*b)
M4.perspectiveTo(out, fovY, aspect, near, far) -> out
M4.lookAtTo(out, eye, target, up)       -> out, the VIEW matrix (already inverted, ready to use)
M4.orthoTo(out, l, r, b, t, n, f)       -> out
M4.invertTo(out, m)                     -> out (general 4x4 inverse; identity on singular input)
V3.norm(a)                              -> [x,y,z]
V3.rolledUpTo(out, eye, target, roll)   -> out, world up tilted toward the camera's right
```

`M4` also exports scalar helpers (`clamp`, `lerp`, `clamp01`, `smoothstep`, the `wrap*`
family, `rng32`, the `is*` predicates): the list is the `return` in `js/core/mat4.js`.

## js/render/glx/shaders/ — `GLXChunks`, `GLXShaders`

All GLSL sources for the renderer as template-literal strings with no
interpolation — pure data. `glsl-chunks.js` (`GLXChunks`) holds the shared leaves
(`hash`, `vnoise`, `surfaceNoise`, `ignoise`, the ACES `tonemap`) authored once
(the GGX terms `D_GGX` / `V_SmithGGX` live in `glsl-lit.js`); `glsl-lit.js`,
`glsl-sky.js`, `glsl-fx.js`, and `glsl-post.js` compose them into the program
sources (LIT/SKY/SHADOW/MARK/DECAL/GLOW, the post chain, SSAO/GODRAY/COMPOSITE/
FXAA/DEPTH) on the shared `GLXShaders` global. `glx.js` destructures `GLXShaders` at the top of
its IIFE, so these files must load first (`DEFERRED_EDGES` pairs in `tools/manifest.cjs`:
the shader files live in the `DEFERRED.webgl2` group, not in `FULL`).

## js/render/glx/glx.js (+ js/render/glx/) / js/render/gfx.js — renderers

GLX, WGX and TLX share the `Gfx` interface. Automatic selection prefers TLX when WebGPU is available.

Boot / pipeline / parity map: **this section** (the old `RENDERERS.md` page redirected here; deleted 2026-11-03). This section
is the module contract and GLX API sketch.

### Three backends behind one seam

`js/render/gfx.js` (`Gfx`) is the renderer selection seam. `Gfx.create(canvas, opts)`
builds the backend `opts.backend` names (else the localStorage key `apex26.gfxBackend`)
and returns it (or `null` → the caller, `RendererBoot.start` in
`js/render/renderer-boot.js`, falls back to GLX). Three backends implement the same
contract documented in [GFX-CONTRACT.md](GFX-CONTRACT.md).

| `apex26.gfxBackend` | Backend | Notes |
|---|---|---|
| unset | **TLX** or **GLX** | Probe the WebGPU adapter before loading a backend |
| `"three"` | **TLX** | Vendored three.js and TSL with WebGPU or the three.js WebGL2 backend |
| `"webgl2"` | **GLX** | Explicit WebGL2 pick and fallback backend |
| `"webgpu"` | **WGX** | native WebGPU; requires `navigator.gpu`; opt-in. Parity recipes: [../docs/research/WEBGPU-PARITY.md](research/WEBGPU-PARITY.md) |

With no saved preference, a missing WebGPU API, a rejected adapter request
or a null adapter selects GLX directly. A slow probe alone leaves TLX
eligible. An explicit three.js choice bypasses this automatic selection.
The pause-menu
**RENDERER** control is a 3-state cycle (WEBGL2 → THREE → WEBGPU) that writes
the key and reloads. WEBGPU without `navigator.gpu` flashes UNAVAILABLE and
does not persist.

**Every device may select every backend, phones included.** Boot used to refuse
both alternates whenever `GLX.isMobile` and the RENDERER button hid there, after
TLX on iOS rendered a flat pale ground with the lower half of the frame black.
The replacement is a **boot canary**: `RendererBoot.start` (`js/render/renderer-boot.js`)
writes `apex26.gfxBackendProbe` before handing the canvas to an alternate and clears it once that backend is
*bound* (title SETTINGS never presents a world frame — `render()` returns on
`!track` until the deferred flyby builds — so waiting for `present()` reverted
every menu refresh to WEBGL2). game.js's `armBackendProbe()` re-arms it around the
world `present()` until `PROVE_FRAMES` world frames have presented (and disarms it
when the tab is hidden or closed), so a jetsam in that window still reverts. A boot
that still finds it armed (and is not on this tab's one-shot `sessionStorage`
claim-fail skip) runs a **two-strike ledger**, `apex26.gfxProbeStrikes`
(`"<backend>:<n>"`, per backend): the first strike attaches GLX for THIS boot only and
keeps the pick; a second consecutive strike for the same backend writes
`apex26.gfxBackend = webgl2`. `RendererBoot.proved()` — called once the pick itself
has presented `PROVE_FRAMES` frames — clears the ledger. A *live* `Gfx.create()` refusal
(Safari WebGPU self-test, missing adapter) must not write `webgl2` — keep the
pick, disarm the probe, and retry next boot. A canvas-claim failure sets that
skip, disarms the probe, and reloads so this tab can attach GLX without
erasing THREE/WEBGPU. WGX `device.lost` uses the same skip — it must not
write `webgl2` (Safari often loses the device on the first frame). That covers the failure a visible
button cannot — an iOS jetsam kill, which takes the tab with no JS error and no
`webglcontextlost`, and which the `GLX.init`-failure recovery in `renderer-boot.js`
never sees. Everything else is recoverable by hand: the menus are DOM layered
over the canvas, so they stay legible through a garbage frame and the button
(owned by `js/perf/renderer-picker.js`, visible in the HTML, wired at
DOMContentLoaded) is one tap away. Pressing the button also disarms the probe,
so switching from the menu before any world frame does not revert the choice
just made.

Note that iOS 26+ and Android 12+ (Qualcomm/ARM) expose `navigator.gpu`, so the
**WEBGPU** stop is reachable on phones. The canary is what makes a bad boot
survivable, not a claim that every phone looks right.

**WGX is opt-in and aims at the GLX draw-API surface.** Do not assume a GLX
feature exists there until you have read the backend object — a missing name
must stay an explicit `undefined` so game.js does not inherit a dead GLX
function. The 2026-08 parity pass (recipes in
[../docs/research/WEBGPU-PARITY.md](research/WEBGPU-PARITY.md)) landed:

- `gpuTimer` / `gpuMs` via `"timestamp-query"` (unsupported if the bit is absent)
- baked material arrays (`createTextureArray` / `setMaterialMaps` / `matTexMix`)
- lamp shadows, instancing family, `drawParticles`
- Poisson-8 PCSS + far 4-tap, tunable lamp-fog, world-space god-ray + lamp vol
- MSAA 4× (color `resolveTarget` + manual MS-depth resolve for SSAO; WebGPU forbids 2)
- env-probe / 2d / array mip chains (blit; WebGPU has no `generateMipmap`)
- `applyMaterial*` / `roadMarkings` / heat haze / car-paint SSR scene-alpha tag
- SSAO denoise + god-ray separable 5-tap blur (GLX `BLUR_FS`)

**TLX (`js/render/three/`)** is the default three.js/TSL backend: classic-IIFE scripts
(`tlx.js` core + `tlx-shadow.js` / `tlx-post.js` / `tlx-chunked.js` passes +
`tsl-*.js` shader-node factories on a `TLXShaders` global) that dynamically
`import("three/webgpu")` inside `TLX.create()`. The `import` never touches
`THREE` at script-eval (three doesn't exist until `create()`), so there is no
deferred-ordering problem — the handshake IS the existing `await Gfx.create` in
`RendererBoot.start`. Vendored three lives OUTSIDE `js/` at top-level
`vendor/three-<version>/` (the directory the `index.html` importmap names; the load-order test walks `js/**`; an un-versioned
transitive `three.core` import would break the uniform-`?v=` rule otherwise);
an inline `<script type="importmap">` in `index.html` maps the `three`/`three/*`
specifiers to that dir (invisible to the load-order regex and the sw.js precache
parser). Explicit GLX users fetch zero vendor bytes; a dynamic-import failure resolves
`TLX.create()` to `null` → GLX fallback, never a throw.

**Façade wiring (TLX M10):** game.js talks to whichever backend `Gfx.create`
returned through the local `gfx` handle, and now passes that handle into the
track engine — `Tracks.build(def, { night, gfx })`. `tracks.js` resolves
`const G = (opts && opts.gfx) || (typeof GLX !== "undefined" ? GLX : null)` and
builds every mesh through `G` (`createMesh` / `createChunkedMesh` / `mobileTier`)
instead of reaching the `GLX` global directly. The `GLX` fallback in that line
serves only the Node-VM build guard (`tools/track/verify-track.cjs`) and the VM tests,
which install a stub `GLX` rather than injecting `opts.gfx`. On an opt-in,
`RendererBoot.start` still descriptor-copies the backend's methods onto the `GLX` object — that
monkey-patch is retained purely as the **object-identity compatibility contract**
for the spec files that patch `GLX.*` and read the page-scope `GLX` global
directly (webgl-probes, parts-mesh-cache, custom-team, lighting-ab, …). Because
of the copy, `gfx === GLX` on every path, so injecting `opts.gfx` is
behaviorally identical to the old direct calls while ending the reliance on the
patch for the engine's own code.

### GLX internals

GLX is the explicit WebGL2 renderer and fallback. `js/render/glx/glx.js` is the core; the
heavier passes live beside it in `js/render/glx/` — `post.js` (`GLXPost`, the
HDR post chain), `shadow.js` (`GLXShadow`, sun/car shadow maps), `chunked.js`
(`GLXChunked`, the chunked-mesh path), `materials.js` (`GLXMaterials`, the baked
pack bind) and `gpu-timer.js` (`GLXGpuTimer`, the disjoint-timer query) — each
created from the core so the public `GLX` surface is unchanged. WGX is selected
through the active Gfx seam only when `apex26.gfxBackend=webgpu` opts in and
WebGPU initializes successfully; otherwise `RendererBoot.start` binds GLX. One standard lit
shader handles everything except the sky on the GLX path. Shader source
strings live in `js/render/glx/shaders/` (globals `GLXChunks`/`GLXShaders`).

```
GLX.init(canvasEl) -> boolean         // false if no WebGL2
GLX.resize()                          // canvas.clientWidth*dpr, dpr capped at 2
                                      // (1.5 on the mobile tier) unless RESOLUTION
                                      // MAX (setDprBoost) or GRAPHICS HIGH
                                      // (setDprPreset) raises it to device DPR;
                                      // sets GLX.width, GLX.height, GLX.aspect
GLX.createMesh(data) -> mesh          // data = {pos:Float32Array(3n), nrm:Float32Array(3n),
                                      //         col:Float32Array(3n), idx:Uint16Array|Uint32Array}
                                      // builds VAO; mesh is opaque handle
GLX.begin(frame)                      // clears color+depth, stores frame uniforms:
   frame = { viewProj: mat4, eye:[x,y,z], sunDir:[x,y,z] (normalized, TOWARD sun),
             sunColor:[r,g,b], ambientGround:[r,g,b], ambientSky:[r,g,b],
             fogColor:[r,g,b], fogDensity: number,    // exp2 fog
             lights: [x,y,z, r,g,b, rad, aim…] }      // optional stride-15 point lights (≤ MAX_LIGHTS = LightBudget.MAX)
GLX.draw(mesh, modelMat, opts)        // opts optional {emissive:0..1, alpha:0..1}
                                      // lit: hemisphere ambient (mix ground/sky by N.y)
                                      //      + lambert sun + up to MAX_LIGHTS point lights
                                      //      (diffuse, quadratic falloff to radius);
                                      //      fog by view distance.
                                      // emissive=1 -> full albedo, no lighting (night glow)
GLX.drawSky(sky)                      // fullscreen triangle via gl_VertexID, depth 1.0
   sky = { invViewProj: mat4, zenith:[r,g,b], horizon:[r,g,b],
           sunDir:[x,y,z], sunColor:[r,g,b], stars:0|1 }   // stars: cheap hash sparkle for night
GLX.drawShadow(modelMat, w, l)        // dark radial-alpha blob quad, w x l meters,
                                      // at local y=0 plane of modelMat, blended, no depth write
```

Depth test LEQUAL, backface culling CCW, `alpha:false` context;
`antialias` is always `false` on the context — the post chain renders
offscreen and resolves its own MSAA (`glx/post.js`), so browser MSAA on the
default framebuffer would be pure waste. The lit fragment shader fades to `fogColor` with
`1-exp(-(d*fogDensity)^2)`.

**Output target.** Final colour lands on the canvas backbuffer (`bindFramebuffer(..., null)`,
viewport `(0,0,w,h)`) unless an override is set: `GLX.setOutputTarget(fbo, {x,y,w,h})`
stores `core.outputFBO()` / `core.outputViewport()`. Composite, FXAA, SGSR, the
post-off `bindSceneTarget` path, and the mirror HUD composite all bind that
target. `clearOutputTarget()` restores the 2D default. `setRenderSizeOverride({width,height}|null)`
sizes scene/bloom FBOs independently of the CSS canvas (eye-buffer allocation).
With no override the calls are the same `null` / `(0,0,w,h)` as before. A clipped
output viewport scissors `begin()`'s clear on the direct path so a shared XR
layer framebuffer does not wipe the sibling eye. Soft-present is skipped while
an output FBO is set. Guard: `tests/unit/glx-output-target.test.mjs`.

## js/render/shared/gltf.js — `GLTF`

Self-contained binary glTF 2.0 (`.glb`) parser that bakes a model down to the
plain mesh data `createMesh` expects (`{pos,nrm,col,idx}`) — materials'
baseColorFactor and any COLOR_0 baked into vertex colours, all primitives
merged with node transforms applied. Self-test: `tools/gfx/gltf-selftest.mjs`.

## js/data/teams.js — `Teams`

2026 grid, hardcoded.

```
Teams.LIST -> [ { id:"mercedes", name:"Mercedes-AMG Petronas", short:"MER",
                  color:[r,g,b], color2:[r,g,b], engine:"Mercedes",
                  tier:0,                 // 0 fastest .. 4 slowest
                  drivers:[ {name:"George Russell", code:"RUS", num:63},
                            {name:"Kimi Antonelli", code:"ANT", num:12} ] }, ... ]
// the 2026 grid: Mercedes(t0), Ferrari(t1), McLaren(t1, Norris num:1),
// Red Bull(t2, Verstappen num:3), Alpine(t3), Racing Bulls(t3), Haas(t3),
// Williams(t3), Audi(t4), Aston Martin(t4), Cadillac(t4, Perez 11 / Bottas 77)
Teams.TIER_V -> [0.9695, 0.9674, 0.9648, 0.9622, 0.9594]   // ground-speed scale per tier
Teams.DEFAULT_CUSTOM -> the MY TEAM seed record (id "custom", tier 2)
Teams.POINTS  -> [25,18,15,12,10,8,6,4,2,1]   // top 10, no fastest-lap point
```

## js/track/core/geom.js — `TrackGeom`

The pure geometry emitters shared by the road/terrain builders and the scenery
modules: `addBox, emit, addPrism, addPyramid, addCone, addCyl, addFrustum,
addMountain` plus the vec helpers (`cross`, `norm`, `vadd`) and the `MAT`
material-id map. Each `add*(out, …)` pushes pos/nrm/col/idx into the caller's
accumulator; stateless, renderer-free (loads under verify-track's bare VM).
The engine destructures it and the scenery modules re-wrap the emitters with
the on-track rejection guard (`RAW`).

## js/track/scenery/data.js — `TrackSceneryData`

The GENERIC dressing tables hoisted out of buildProps: the theme fallbacks
`FURN_DEF` (trees + lamps),
`THEME_DEF` (city style) and `STAND_SET_DEF`, plus `STAND_LIVERIES`,
`CROWD_DAY`, `WINTINTS`, `HOUSE_*`, `MOTORHOME_BODY`, `SIGN_SEG`/`SIGN_DIGIT`,
the colour packs `NC`/`DC`/`ATM`/`COL` and `resolveCityStyle()` (turns
a def's `cityStyle` colour NAMES into `NC`/`DC` arrays). Pure constants —
anything that closes over placement state stays in the scenery modules, and
anything PER-CIRCUIT is a key of the def (below), never an id-keyed table here.

## js/track/ — the rest of the engine

One concern per file, under `js/track/core/` (`geom`, `pit`, `space`, `surface`, `spline`, `line`, `mesh`, `hidden-faces`, `def`) and `js/track/scenery/` (the rest; the picker outlines live in `js/ui/track-maps.js`). Which roster loads each one (`FULL`, `LAZY_TRACK_BUILD`, `TRACK_VM`) is in `tools/manifest.cjs` and the generated index above:

| File | Global | Owns |
|---|---|---|
| `pit.js` | `TrackPit` | the PIT COMPLEX as one model, built once in `Tracks.build` before the terrain profile and the scenery: side, mode (`full` / `narrow` for street circuits), limit, the bands in metres (verge → platform + wall → fast lane ≤ 3.5 m → corridor → working lane → garage line), the per-node easing of the entry road and the exit road, the keep-out the scenery guards read, and the row — one box per team in `Teams.LIST` order plus MY TEAM, at the bay's 11 m pitch. `TrackMesh.buildPitLane` / `buildPitBoxes`, `SceneryPits`, `PitLane` and the GARAGE screen all read it; `tests/unit/pit-complex.test.mjs` asserts paint ≡ stop ≡ door. Design and evidence: `docs/research/PIT-LANE-REDESIGN-2026-09.md` |
| `spline.js` | `TrackSpline` | closed Catmull-Rom sampling, curvature |
| `line.js` | `TrackLine` | the baked racing line: a lateral offset per centreline node, computed once at build |
| `def.js` | `TrackDef` | the def factory: a raw `js/circuits/<id>.js` def → a `Tracks.LIST` entry (palettes, elevation readers, real-centreline points) |
| `scenery/graph.js` | `TrackGraph` | the scenery model library + node graph (read by the scenery bands at call time; no eval-time edge) |
| `mesh.js` | `TrackMesh` | the kerb/banking band + road/terrain/floor mesh builders (`buildRoad`/`buildTerrain`) |
| `hidden-faces.js` | `TrackHiddenFaces` | build-time strip of prop triangles no camera can see |
| `space.js` | `TrackSpace` | source-trace ↔ racing-lap fraction transforms (`toRacingFrac` …) |
| `surface.js` | `TrackSurface` | the shared terrain-ribbon and prop-grounding profile (run-off shelf, rails) |
| `models.js` | `TrackModels` | composite prop models shared across circuits |
| `themes.js` | `SceneryThemes` | theme tables for the city generator |
| `landmark-kit.js` / `circuit-kit.js` | `LandmarkKit` / `CircuitKit` | landmark & circuit composite kits for `scenery(api)` |
| `js/ui/track-maps.js` | `TrackMaps` | offline 2D picker outlines from the spline engine |
| `nature.js` / `city.js` / `structures.js` / `identity.js` | `Scenery*` | the buildProps split (below) |
| `scenery/build-props.js` | `TrackBuildProps` | `buildProps` orchestration; `Tracks.build` drives `TrackBuildProps.buildSteps` |
| `scenery/guards.js` | `SceneryGuards` | the road / pit-complex guards (`onRoadHit`, `rejBox`, `rejRad`, `onTrack`), peeled out of build-props.js |
| `scenery/api-wrap.js` | `SceneryApiWrap` | the `scenery(api)` coordinate wrap (origin shift, reverse side, authored-frame `along`/`every`) |
| `scenery/pits.js` | `SceneryPits` | the pit complex's 3D furniture, last in `buildProps` and every position `track.pit`'s: the signalling platform, wall and barrier swept along the lane, the entry boards and exit lights, and the garages — `GarageScene.buildStatic` (the setup screen's own bay) placed once per team with `TrackGeom.addMesh` under a per-bay roof, hospitality storey and race control. Emits with the RAW emitters; every other prop is kept out of the complex by `onRoadHit` / `onTrack`, and a circuit's superseded pit block is recorded as such rather than as a required failure |

**The buildProps split.** Orchestration (theme dress + lamps + pits, calling
`SceneryGuards` and `SceneryApiWrap`) lives in `scenery/build-props.js` (`TrackBuildProps.buildSteps`).
Prop placement is four `Scenery*.create(ctx)` modules — nature (trees/terrain
furniture), city (the `cityStyle` building generator, neon, glass), structures
(grandstands, gantries, barriers, floodmasts), identity (per-circuit landmark
passes) — each instantiated with a ctx of the placement helpers and
accumulators. Together they serve the **`scenery(api)` contract**, frozen by
`tests/unit/scenery-api-contract.test.mjs` (`CONTRACT` / `CONTRACT_SIZE`): a circuit's `scenery(api)`
callback can destructure any of those names, so removing/renaming one is a
breaking change the test catches. See [SCENERY-API.md](SCENERY-API.md).

## js/circuits/<id>.js — `TrackDefs` (circuit data)

One def file per circuit, plus one scenery file under `js/circuits/scenery/`.
The def is a self-contained IIFE that pushes a plain data object onto the
global `TrackDefs` list — no engine logic, no palette helpers, just raw fields.
**The def is the single home of a circuit's data**: its real centreline
(`path`), curated sector splits + turn apexes (`sectors`, `turns`) and its
dressing rows (`barrier`, `furniture`, `kit`, `standSet`, `cityStyle`) all live
here — there are no id-keyed tables in `js/track/` any more, and the engine
reads every one of them off the BUILT def (`tests/unit/circuit-def-fields.test.mjs`
pins that they survive the copy).
The bespoke `scenery(api)` closure lives in `js/circuits/scenery/<id>.js`
(registered on `window.TrackScenery[id]`, no `<script>` tag: `ensureScenery` in
`js/core/lazy-bundles.js` fetches the one about to be built, so a session does not parse them all).
Def files carry **no `<script>` tag**: `index.html` loads only the generated picker roster `js/track/circuit-meta.js`
(`tools/gen/gen-circuit-meta.mjs`), and a circuit's full def hydrates when it is picked (`LAZY_CIRCUIT` in
`tools/manifest.cjs`, `ensureCircuit` in `js/core/lazy-bundles.js`). **Picker/season order == the `CIRCUITS` array order in
`tools/manifest.cjs`** (which the generator copies into `circuit-meta.js`; it is **not** the real-world F1 calendar order).
A new circuit is a def file + a `CIRCUITS` entry + `npm run gen`, never a hand-added tag.

```
def = { id, name, gp, country, night, theme, lengthKm, baseHW,
        street?:true,                              // continuous-barrier street circuit
        pal: { ...palette overrides... },          // engine wraps with day/nightPal
        path: { len, pts: [[x,z], ...] },          // REQUIRED: the real centreline (OSM trace, open loop)
        sectors?: [s1End, s2End], turns: [frac…],  // curated FIA markings, RACING-LAP fractions, never fmap'd
        barrier?: {a,b,c,night,tyre},              // armco livery (street / night circuits)
        furniture: {tree, fol, lamp, lc?, sparse?, treeCrown?},   // roadside planting + lamps
        kit: {marshal, rail, fence, tyre, board, gantry, camera, hoarding},   // kit families (emitters: ctx.kitOf in build-props, not scenery(api))
        standSet: [livery, livery, livery],        // grandstand livery rotation (STAND_LIVERIES names)
        cityStyle?: {neon: [NC names], dayPal: [DC names], bias, fh, bh, kinds, neonKinds, tone},
        bridges?:   [ {s,halfM,rise}, ... ],       // figure-8 overpass deck (terrain stays flat)
        elevations?:[ {s,halfM,rise}, ... ],       // real elevation bumps (terrain follows road)
        hwZones?:   [ {s0,s1,hw,ease?}, ... ] }    // half-width overlays on the path
```

## js/track/tracks.js — `Tracks` (engine shell)

`tracks.js` drives the build and exports the registry that `TrackDef.circuitRegistry` builds; `js/track/core/def.js`
`TrackDef.fromRaw` copies each def field-by-field (palette from the `night` flag, geometry from
the def's `path` — a def without one is a build error naming the circuit, there
is no authored-segment fallback) and exposes the lazy `points` getter. The shell samples the
closed Catmull-Rom spline (via `TrackSpline`), and orchestrates the build —
road/terrain meshes through `TrackMesh`/`TrackSurface`, props through
`TrackBuildProps.buildSteps` (`js/track/scenery/build-props.js`) and the four
`Scenery*.create(ctx)` bands.

```
Tracks.LIST -> [ trackDef, ... ]   // one per CIRCUITS entry. LIST order == the `CIRCUITS` order in
                                   // tools/manifest.cjs, as emitted into the generated
                                   // js/track/circuit-meta.js (full defs hydrate lazily
                                   // per pick; no per-circuit <script> tag) — it is NOT
                                   // the real F1 calendar order.
trackDef = { id, name:"MONZA", gp:"Italian GP", country:"Italy",
             laps:3, night:false, lengthKm:5.79,
             palette: { zenith,horizon,sun:[r,g,b], grass:[r,g,b], runoff:[r,g,b],
                        fog:[r,g,b], fogDensity:number, kerbA:[r,g,b], kerbB:[r,g,b],
                        ambientSky:[r,g,b], ambientGround:[r,g,b], sunColor:[r,g,b],
                        sunDir:[x,y,z] },
             // authored as def.path = { len, pts:[[x,z],...] } (sketch above; e.g. js/circuits/monza.js);
             // `TrackDef.fromRaw` derives the resolved points [x, y, z, halfWidth?, bank?] (halfWidth default 7, bank rad default 0)
             points: [ [x, y, z, halfWidth?, bank?], ... ] }

Tracks.build(trackDef, { night?, gfx? }) -> track   // gfx = active renderer backend
                                                    //   (façade wiring; falls back to
                                                    //   the GLX global for VM callers)
track = { def, total,                       // total = length of loop in meters
          n,                                // sample count (spacing ~4 m)
          // parallel typed arrays, length n (closed loop, sample i at s = i*total/n):
          px,py,pz, tx,ty,tz, rx,ry,rz,     // position, tangent, right (banked)
          hw,                               // half width
          meshes: { floor, road, roadChunked, terrain, terrainChunked, props, propBatches,
                    glass, water, gate, startline, bays, pitSignTex, pitSigns, pitSignal },  // renderer mesh handles (created by build; a *Chunked twin is null unless that ribbon chunked)
          map: [ [x,z], ... ] }             // ~200 pts for the DOM minimap, normalized 0..1

Tracks.sample(track, s, out)   // s wraps; out = {p:[3], t:[3], r:[3], hw:number}
                               // linear interp between samples; REUSE out, no alloc
Tracks.curvature(track, s)     // signed curvature 1/m at s (+ = LEFT turn, measured), smoothed
```

Mesh content baked as vertex colors: asphalt `[0.16,0.16,0.17]` with subtle
per-slice variation; edge lines and the dashed centre are drawn by the lit shader
(`roadMarkings`). Red/white kerb stripes (1.6 m) on the corner inside and the exit,
start/finish checker band at s≈0, grass/runoff
terrain skirt ~40 m each side, simple themed props (boxes/prisms: grandstands,
trees, buildings, floodlight poles for night tracks) and a start gantry. Props
land as chunked meshes plus instanced graph batches. Road slices: 14 verts across the section
(grass shoulder · kerb · bold edge line · asphalt · dashed centre · asphalt ·
edge line · kerb · grass shoulder), banked along `up` on banked corners. The
grass-shoulder verts sit a hair below the asphalt plane and any shoulder vert
that chords over a nearby node's tarmac (tight-corner inside) is buried under it.

**Terrain ribbon (`buildTerrain`)**: adaptive terrain rails (`monotonicRails` in
`js/track/core/surface.js`) whose inner edge
hugs the road and outer edge eases (quadratic) down to the lap low point.
An **over-track clip** lowers any ribbon vert/face that would render above the
racing surface — the inside of corners, fold-backs, and the channel cut where an
elevation mound (e.g. a rise that runs close to a lower part of the lap) bulges
over the road. The raw geometry is kept on `track.terrainGeo`; `build-props`' own `terrainYAt`
(a grid over that mesh) seats roadside props on the
real carved ground rather than the closed-form `groundYAt` estimate — no
floating/sunk props. Two whole-circuit audits assert nothing renders over the
racing line: `tests/specs/terrain-over-road.spec.js` for terrain/road faces (large
road-over-road overs ignored as intentional crossovers, e.g. Suzuka figure-8),
and `tests/specs/props-over-road.spec.js` for scenery props (roofs/canopies/buildings/
crowds). The prop guard itself wraps every primitive emitter in a
full-footprint Minkowski test (`rejBox`/`onRoadHit`) against the road
half-width, so `building()`/`neonTower`/floodlight masts drop any part that
would overhang the tarmac on a curving stretch — not just their inner-face point.

## js/car/car3d.js — `Car3D`

```
Car3D.build(color, color2) -> meshData   // PLAIN data {pos,nrm,col,mat,idx} for renderer.createMesh
                                         // (car-draw.js caches renderer meshes per driver number)
```
Local space: origin at ground under center of gravity, **+Z forward, +Y up**.
~1.9 m wide, ~5.4 m long. Parts: floor, tapered nose, front wing + endplates,
sidepods, cockpit + halo (3 thin boxes), engine cover spine + airbox, rear
wing on endplates, 4 wheel boxes (dark `[0.05,0.05,0.05]`, slightly rounded
via chamfer prisms ok). color = livery body, color2 = wings/accents. Flat
shading (duplicated verts, face normals).

`CarGeometry.create(context)` (`car-geometry.js`) owns mesh emission primitives, foil sections and
tubes; `CarWheels.create(context)` (`car-wheels.js`) owns rotating/fixed wheel layers; body geometry
builders live in `car-body-geom.js`, surfaces/finishes/palette in `car-materials.js`. `Car3D`
retains model assembly, caches and the public build API. Contexts pass shared
palette/geometry values explicitly, preserving reference identity.

## js/car/ — the rest of the car domain

| File | Global | Owns |
|---|---|---|
| `liveries.js` | `Liveries` | custom paint jobs — `{id, name, c1, c2, stripe?, noseStripe?, …}` |
| `liverytex.js` | `LiveryTex` | per-team livery texture atlas (canvas-2D; stylised fan-art crests, invented sponsor wordmarks, car number onto a 1024² atlas mapped by panel UVs) |
| `livery-graphics.js` | `LiveryGraphics` | cover/fin graphic recipes; shared stripe, twin and ridge painters; atlas/cache ownership stays in `LiveryTex` |
| `js/data/driver-ratings.js` (data dir, not `js/car/`) | `DriverRatings` | the five-axis skill table for the grid (pace / racecraft / awareness / consistency / experience), keyed by driver CODE. Feeds every AI car's `skill` in EVERY mode, not just career. Kept out of `teams.js` because that is verified real-world data and is also loaded by `tools/carview.html` |
| `parts.js` | `Parts` | upgrade catalog — the ordered `CATALOG` categories, `getMods`, `playerMods` (over the works build), `getCost`, `statMult`, the `BUDGET` credit cap (see CAREER.md) |
| `ghost.js` | `Ghost` | time-trial ghost: records the player's lap as parallel `(t, s, x)` arrays, replays the best one; pure data layer — game.js feeds samples and draws |
| `ghost-share.js` | `GhostShare` | APXG1 fragment/file codec plus the in-memory guest rival; `#ghost=` is consumed at boot/hashchange and removed from history without writing the guest to `apex26.ghost.v1` |
| `input-ghost.js` | `InputGhost` | deterministic local ghost: per-`FIXED_DT` steer/throttle/brake + `seed` + `PhysicsConsts.REVISION` + `__APEX_BUILD`; `apex26.inputGhost.v1`; refuses replay on version mismatch; pose Ghost remains the translucent draw |

Results export the current local PB as a fragment-only link, bare code, or
`.apexghost.json` file. A guest on the matching circuit takes the existing
translucent replay and delta slots and is labelled `RIVAL GHOST`; otherwise
those paths continue to read `Ghost` (`YOUR PB`).

## js/input/input.js — `Input`

`Input` owns device state, channel priority and the public API. It creates
`InputBindings`, `InputPadMenu`, `InputHaptics` and `InputHoldButtons` with live
callbacks to the state each helper needs. Factories add no event listeners at
evaluation; initialization and control wiring retain their original order.

Steering priority: keyboard > engaged paired phone > deflected pad > idle paired phone > on-screen buttons > tilt (if active) > canvas drag.

```
Input.init(canvasEl, {onPause})
Input.requestGyro() -> Promise<boolean>   // call from user gesture (iOS)
Input.calibrate()                          // capture neutral tilt
Input.steer() -> -1..1                     // deadzone 2.5deg, 25deg shipped full lock (TILT SENSITIVITY 8; 36deg pre-boot only),
                                           // One-Euro low-pass, remap by screen.orientation.angle
Input.braking() -> bool                    // ArrowDown/S or BRAKE touch button
Input.consumeBoostToggle() -> bool         // boost is a TOGGLE (Space / BOOST button taps
                                           // flip it on/off — not held)
Input.consumeOvertake() -> bool            // X key or OT button tap (edge-triggered)
Input.tiltActive() -> bool
Input.setSteerMode("tilt"|"buttons"|"touch")   // tilt opt-in lives in the steer mode
Input.touchControlsNeeded() -> bool        // coarse pointer
```
Touch layout (game.js shows/hides the DOM buttons, input.js wires them):
left/right steer halves on the lower screen when tilt off; `#btn-boost`,
`#btn-ot`, `#btn-brake` buttons always in race. Listeners use
`{passive:false}` + preventDefault on the canvas only.

## js/audio/engine.js — `GameAudio`

`GameAudio` retains unlock/rebuild/visibility orchestration and the continuous
engine graph. `GameAudioToneModel` owns manufacturer/tune/profile definitions;
`GameAudioSignal` owns loop analysis and noise/envelope primitives.
`GameAudioSoundtrack` owns playlist/cache/playback state and
`GameAudioRadioFx` owns radio decode/effect nodes. `GameAudioMix` owns the
radio and spotter duck holds, the SFX-bus dip and the selective focus bus.
Factories receive live context/bus/service callbacks; context-bound state
resets with the engine.

**Audio handles (#6952).** The title boots `js/audio/stub.js`; five instances
game.js holds (RadioVoice, Announcer, RivalAudio, CarSfx, AudioPanel) are
HANDLES, not rebound `let`s. When LAZY_AUDIO lands, `onAudioReady` builds each
real instance once (the `audioReadyOnce` latch) and `adoptAudio`
(`js/core/lazy-bundles.js`) copies its property descriptors onto the same object
and drops stub-only keys: no Proxy, no forwarders, so `G.radio`, `G.announcer`
and every captured reference stay live. Stub keys equal the real keys
(`tests/unit/audio-stub-parity.test.mjs`; AudioPanel `_stub` and the RivalAudio
module's `attach`/`setMix`, which drive the `_pendingAttach` hand-off, are exempt).

Engine = a looping recorded drone pitched by revs (assets/sfx/f1_engine.mp3),
with two detuned saws plus a sub-octave square ~95–795 Hz as the fallback when decode fails.
Continuous layers use two buses: engine, whine, harvest, rivals and reverb use
the selective `focusBus`; road feedback stays on `sfxBus`. Layers include turbo whine (high sine), MGU-K
harvest whirr under deceleration, ERS deploy whine while the battery is
deploying (level tracks charge, pitch sags under 20%), AIRFLOW (broadband
bandpass rising with speed², plus kerb/offroad buffeting and wet spray), BRAKES
(bandpass noise gain-following deceleration × speed), an offroad pitch LFO, and
the tyre screech. Two more ride the engine's own gain on the audio thread: the
rev-limiter chop (13 Hz square above 98.5%; in TOP gear it is a 0.5 s burst that
fades to a steady held note, since there is no gear to shift into — it never
fades below top gear) and GRAVEL (a sine at the crank
rate, `f0/3`, whose depth dies as `(1-rev)²` — a lumpy idle that is smooth by
redline). One-shots: gear-shift crack, overrun crackle on a trailing throttle,
and the turbo wastegate dump on a lift after ≥0.5 s under load. Per-manufacturer
timbre comes from `ENGINE_VOICES` keyed by `team.engine` — `setVoice()` before
`startEngine()`. Must init from a user gesture.

The player's ENGINE TONE tune (`js/audio/panel.js`) is a second trim over the
voice. Every field is a constant multiplier, never a function of rev, so the
pitch invariants (`tools/check/audio-test.cjs`, `tests/unit/audio-tune.test.mjs`)
hold by construction. The pitch curve is four independent knobs,
`rate(rev) = (0.17·idle + 0.5115·revRange·rev^curve) · pitch`: IDLE the idle end,
REV RANGE the span, PITCH a transpose, CURVE the bend (>1 hangs low and climbs
late). Character: GRAVEL, DETUNE, BRIGHTNESS, SUB. LIMITER: DEPTH, RATE (Hz),
PITCH SAG (cents in step with the cut). BOOST: LEVEL (ERS whine + whoosh),
REV LIFT. Layer levels: TURBO (whine + wastegate), HARVEST, WIND, TYRES,
BRAKES, SHIFT, RIVALS, SPACE, OVERRUN. The `LAYER_DEF` switches (`js/audio/tone-model.js`) are hard offs. Reach and the reason the curve was split: `docs/DEBUG-HOOKS.md`
§`audio()`.

```
GameAudio.init()  GameAudio.setEnabled(b)  GameAudio.enabled() -> bool
GameAudio.setVoice(engineName)   // "Mercedes" | "Ferrari" | "Red Bull Ford" | "Honda" | "Audi"
GameAudio.startEngine() / stopEngine()
GameAudio.setEngine(rev01, boost01, offroad, speed01, gear, physics?)
  // physics (optional): { slip, ax, onKerb, wet, tow, deploy, energy, ersDeploy }
GameAudio.setTune(patch) / setProfile(name) / setLayer(name, on)   // the ENGINE TONE tuner
GameAudio.setSkid(x 0..1)
SFX: lightOn(i 0..4), lightsOut(), overtakeReady(), deployBoost(), xMode(on),
     collision(), offtrack(), lap(), finish(), uiTick(), uiSelect(), penalty()
GameAudio.startMusic(trackIdx) / stopMusic()   // menu uses startMusic(-1)
// lookahead scheduler (300 ms, timer + rAF), 2-3 short loops reused across tracks ok
```

## js/data/api.js — `F1API`

`F1Transport.create(openF1Base)` owns the serialized request queue, bounded
cache, retry/timeout/cancellation state. `F1API` retains endpoint-specific
mapping and its public methods. Both are part of the lazy data roster.

Jolpica `https://api.jolpi.ca/ergast/f1/` + OpenF1 `https://api.openf1.org/v1`.
All methods return Promises of SIMPLIFIED plain objects (not raw API shapes).
Separate OpenF1 and Jolpica queues: min 400 ms between requests per provider, localStorage cache
(`apex26.api.<url>` -> `{t, data}`), TTLs: schedule 24 h, standings/results
1 h, openf1 latest-session 10 min, finished session data 7 d (an EMPTY calendar
is not cached). On 429, 5xx or network error: serve stale cache if present, else
reject — never on 401/403, OpenF1's live window (30 min before a session until
30 min after it ends), where `ensureSession` falls back to the stored latest
session and the session tabs show a LIVE SESSION IN PROGRESS card
(`DataTabUtils.liveLockout(err)`, keyed on `err.status`). Every Jolpica list asks
`?limit=100` and pages by `MRData.total` (the default page is 30 rows). Never auto-poll.

```
F1API.schedule(year?)         -> [{season, round, circuitId, name, circuit, locality, country, date, time, hasSprint, sessions}]
F1API.driverStandings(year?)  -> [{pos, points, wins, name, code, number, team}]
F1API.constructorStandings(year?) -> [{pos, points, wins, name}]
F1API.latestSession(ttl?)     -> {sessionKey, name, type, circuit, country, dateStart, dateEnd} | null
F1API.weather(sessionKey)     -> {airT, trackT, humidity, rainfall, windSpeed} | null
F1API.sessionPositions / sessionIntervals(sessionKey) -> {values, cursor}  // cached whole session
F1API.livePositions / liveIntervals(sessionKey, sinceISO) -> {values, cursor}  // uncached delta
F1API.sessionDrivers(sessionKey) -> [{num, code, name, team, color}] | null
F1API.locationData(sessionKey, driverNumber, startISO, endISO, options?) -> [{x, y, date}]
     options.cache=false bypasses raw-response reads/writes and stale fallback.
F1API.sessionResult(sessionKey)  -> [{pos, num, laps, points, dnf, dns, dsq, duration, gap}]
     duration/gap are a NUMBER for practice/sprint/race and a [Q1,Q2,Q3] ARRAY for
     qualifying; a lapped finisher's gap can be a string ("+1 LAP"). Empty [] when the
     session has published nothing yet — OpenF1 answers HTTP 404 {detail:"No results found."},
     which the transport resolves as [].
```

## js/data/ — the hub and its tabs

`js/data/` holds two unrelated things: the Data Hub feature (the hub shell, its tabs, `api*`, `telemetry-*`) and static
game tables and defaults no hub tab reads (`teams`, `legends`, `driver-ratings`, `circuit-lore`, `settings-defaults`,
`garage-defaults`, two `garage-*-motion` files). They stay together on purpose (#7396 D1): a move would edit the
`tools/manifest.cjs` load-order paths, `tools/carview.html` and every test path for a naming gain only.

WATCH position downloads bypass the raw HTTP cache. Their IndexedDB and
in-memory caches match the session, lights-out timestamp, requested time window,
driver roster and timing-completion state. Only completed timing is persisted;
unfinished positions remain usable in the current view and are fetched again
after reopening. Legacy entries without coverage metadata are downloaded once
more rather than potentially truncating a newly completed race.

`hub.js` (`DataHub`, was `data.js`) is the DOM overlay (`#datahub` in
index.html) and the tab shell; each tab is its own module
exposing `create(ctx) -> { load<Tab>, … }`, instantiated once by the shell
with exactly the helpers it needs (`el`/`clear`/`spinner`/`emptyMsg` DOM
builders, `ensureSession`/`buildPicker`/`invalidateOther` session plumbing,
`COMPOUND`, `findTeam`/`cssColor`, message constants). The DOM helpers
(`clear`, `fmtDateTime`, `teamChip`, `spinner`, `lockoutBlock`) live once in
`DataTabUtils` (tab-utils.js); the session picker and the shared `sel`
selection live in `DataSessionSelect` (session-select.js), which hub.js
creates once (#7932). All use the `F1API` global directly and load before hub.js.

| File | Global | Tab |
|---|---|---|
| `schedule.js` | `DataSchedule` | SCHEDULE |
| `standings.js` | `DataStandings` | STANDINGS (drivers + constructors) |
| `results.js` | `DataResults` | RESULTS (any session of any 2023+ weekend, via the shared picker; qualifying adds OVERALL / Q1 / Q2 / Q3 round views) |
| `live.js` | `DataLive` | LIVE (30 s refresh loop; a COMPLETED session's first build reads the cached whole-session snapshots, then deltas) |
| `telemetry.js` | `DataTelemetry` | TELEMETRY (trace viewer/map/playback; also returns `closeTelemPopup` — the shell closes the popup on tab switch / hub close) |
| `export.js` | `DataExport` | EXPORT dev tool (GPS traces → ZIP) |

Tabs build DOM with createElement (no innerHTML for API data), show loading
spinners, stale-data notes ("cached Xm ago"), graceful errors. Team color
chips use `Teams.LIST` colors matched by name substring.

```
DataHub.init(rootEl)   DataHub.open()   DataHub.close()   DataHub.isOpen() -> bool
```
Styles in `css/data.css` only (prefix all classes `dh-`).

`DataTelemetry` is the tab/request controller. `DataTelemetryModel` owns trace
math, channel definitions and lane identity; `DataTelemetryRender` paints the
charts; `DataTelemetryPlayer` owns playback/scrubbing; `DataTelemetryView`
owns cards, popup lifecycle and teardown. `DataTabUtils` shares driver colors
and duplicate-lane counts across telemetry and live timing. The lazy roster's
dependency edges order these helpers before their consumers and the hub;
successful partial loads remain resident when another helper fails and retries.

## Where the old `tables.js` rows live

The grab-bag data file went with Phase 2a of
`docs/research/TREE-RESTRUCTURE-2026-09.md`; each row sits with its owner:
`DEFAULT_CUSTOM` and `TIER_V` in `js/data/teams.js` (the record shape and the
`tier` field they index), `GEARS`/`GEAR_TOP`/`IDLE_RPM`/`MAX_RPM` and `DIFF`
in `js/physics/consts.js` (immutable model numbers, already eval-pinned
before every reader), `CAM_MODES` in `js/camera/mode-switch.js`
(`CamModes.CAM_MODES`), and the `PAINT_*` car-paint presets in
`js/fx/grade-tint.js` beside `GradeTint.carPaint()`, their only reader (game.js's
`carPaintMat()` delegates to it).

## js/lighting/lighting.js — `LightTune` (a façade over three files)

The lighting-tuner core, split by lifecycle (Phase 2a of
`docs/research/TREE-RESTRUCTURE-2026-09.md`):

- `js/lighting/knobs.js` — `LightKnobs`: `TUNE_DEFS` (the slider
  registry — the `def` values ARE the shipped tuning; min/max/step are the
  clamps) and the live `LT` value object (a plain object mutated in place by
  `js/lighting/profiles.js`'s profile resolution and `__apex.lightTune`).
- `js/lighting/track-lights.js` — `TrackLights`: `buildTrackLights(track)` bakes
  the per-track light records ONCE per track (colour and fixture character from
  the internal `floodColor` + `LAMP_KINDS` tables, the LAMP DENSITY and
  DARK-GAP FILL walks), plus `lampStrideNodes`.
- `js/lighting/frame-lights.js` — `FrameLights`: the per-frame light upload —
  `setFrameLights` (distance-sorted cull to the frame CAP, twilight scale,
  flicker / warm-up, the per-chunk full-set twin) and `appendCarTailLights`.
- `js/lighting/lighting.js` — `LightTune`: re-exports the three as the ONE surface
  every consumer reads (`LightTune.TUNE_DEFS` / `LT` / `buildTrackLights` /
  `setFrameLights` / …). The eval-time edges are `HARD_EDGES` pairs in
  `tools/manifest.cjs`; both siblings destructure `LightKnobs.LT` at eval.

Profile persistence and the (track, time-of-day, weather) resolution live in
`js/lighting/profiles.js` — they read live session state.

## js/car/cockpit-rig.js — `CockpitRig`

Steering wheel, dash, cabin, glass and shift-light builders, moved out of
`car-mesh.js` with the same memo caches, and the wheel telemetry (#9284 m2): the
7-seg gear/speed digits, ERS and aero bars, OT lamp, pedal/unit status plate
(`drawWheelExtras`) and the 2000s wheel (`drawRetroTelemetry`). `CarMesh.init` forwards the renderer
handle. Callers stay on `CarMesh.*`: the `CarMesh` return reads these keys at
eval (`HARD_EDGES`).

## js/car/car-mesh.js — `CarMesh`

Car decal-quad geometry (`carDecalData` + the shared decal meshes), the effect
quads (brake-glow ring, rain light, exhaust/boost flames, ERS strip), with
their memo caches. The wheel, dash, cabin, glass, shift lights and wheel
telemetry are `CockpitRig`, re-exported here. Only dependency is the renderer handle, injected once at boot:
`CarMesh.init(gfx)`. State-coupled car drawing (teamMesh, playerBodyMesh,
cockpitBodyMesh, drawCockpitRig, decal textures) lives in `CarDraw` (`js/car/car-draw.js`).

## js/fx/particles.js — `Particles`

Shared transient-particle pool (tyre smoke, collision sparks, gravel/grass
kickup, rain spray): a fixed CPU pool of camera-facing soft billboards drawn
in two batches per frame via `gfx.drawParticles()` — alpha-blended
(smoke/dust/spray) and additive (sparks; HDR tints feed bloom for free). Also
owns the **rain streak field** (`Particles.rain*`, 2026-10-01): drops in a box
that travels with the eye, each a pre-expanded world-space quad appended to the
alpha batch with size 0, so the particle shaders' soft-disc falloff draws a
depth-tested streak along the drop's APPARENT velocity (fall − camera motion)
on all three backends with no new program; it replaced a Canvas2D overlay that
had no depth, no fog, no mirror and a compositor layer of its own. Emitters only READ car state;
update/draw run in the RENDER path only, never inside the physics step, so
headless obs/act runs are identical with FX on or off.

## Extracted game modules (domain directories)

Each is an IIFE global instantiated by game.js with the **`G` ctx façade**
(see Reorg above) — one object of live getters/setters over game.js closure
state plus stable helpers, passed to `Module.create(G)`. Paths below are the
**real** homes after the 2026-09 tree restructure (there is no `js/game/`
directory). The generated module index at the top of this file and
`tools/manifest.cjs` are roster truth; ranked next splits live in
[plans/2026-09-24-refactor-readability.md](plans/2026-09-24-refactor-readability.md).

| File | Global | Owns |
|---|---|---|
| `js/physics/consts.js` | `PhysicsConsts` | the driving model's immutable numbers (`VMAX`, `LAT_MAX`, `BRAKE`, …, the `GEAR_TOP`/`IDLE_RPM`/`MAX_RPM` gearbox and the `DIFF` difficulty presets), destructured once by game.js at eval time (a `HARD_EDGES` entry in `tools/manifest.cjs`; `hud.js` reads the RPM pair the same way). Values only — anything a slider or `setPhysics` can change stays a `let` in game.js. A plain data global, not a `create(G)` module |
| `js/core/store.js` | `GameStore` | localStorage persistence (settings, season, parts, records) + the career save and its migration ladder |
| `js/career/career.js` | `Career` | CAREER rules: the `apex26.career.<flavour>.0..2` saves (three DRIVER slots and three MY TEAM slots in separate sets, one live at a time; both earlier layouts migrate in), the credits economy, contracts, driver/team development, R&D ownership, round settlement. Pure data — no DOM, and a plain global (no ctx), because game.js calls it from `makeCars()`/`recomputePlayerMods()`/`endRace()`. Every GAMEPLAY accessor is gated on `inCareer()`, NOT on "a save exists": the save loads at boot so the title button can offer CONTINUE, but its rules must never reach a Grand Prix |
| `js/career/career-ui.js` | `CareerScreen` | the CAREER screen (`#career`) — three states in one sheet: CAREER MODES (both modes, their six slots and their guides — the title button's one door), new-career setup, and the season hub. States rather than screens, so all three inherit the sheet's MenuNav / ScrollFade / AriaState registration instead of needing their own. Replaces `#select` in career, since the calendar owns where you race |
| `js/race/quali-model.js` | `Quali` | ONE-LAP QUALIFYING, the MODEL. A `session`, not a game state: the player's flying lap reuses the time-trial path, and the rest of the field is MODELLED — a quasi-steady forward/backward lap simulation off the same `LAT_MAX`/`aTop()`/`BRAKE` the driving model uses (`aTop` is the pace-scaled ACCEL), so a simulated time and a driven one land on one scale. Owns the classification between session and grid and its persist (`season.qualiOrder`); feeds `gridUp()`. No DOM — `rows()` is what the sheet paints |
| `js/ui/quali-sheet.js` | `QualiSheet` | the QUALIFYING sheet (`#quali`): `build(rows)` / `open(rows)` / `close()` over `quali.rows()` — pure DOM assembly of the model's classification (podium classes, the DRIVEN tag on a rival's real lap, the P-title). No timing, no ordering, no persist |
| `js/race/reliability.js` | `Reliability` | RELIABILITY / DNFs — whether a car reaches the flag. Risk is DERIVED (team tier, relieved by career team development and by the player's fitted engine + gearbox), never authored per team. The whole field's retirements are drawn ONCE at the green light from a stateless hash of `(seed, round, driver)`, so arming a race consumes nothing from the sim RNG stream. Ships OFF — opt-in per race via the RELIABILITY setting |
| `js/perf/governor.js` | `PerfGov` | adaptive performance governor (render scale / FX tiers) |
| `js/camera/vantage.js` | `GameCams` | the player camera rigs (one per `CAM_MODES` entry) + the `__apex.view` debug free-cam framing |
| `js/camera/mode-switch.js` | `CamModes` | `CAM_MODES` (the player camera list — index IS the persisted `camMode`) plus the CAM button / picker-grid / C-key mode-switch UI (broadcast-only; mutates `camMode` through `G`) — the DOM front-end to vantage |
| `js/ui/hud.js` | `GameHud` | in-race DOM HUD (pos/lap/times, speed, energy, gaps, minimap) |
| `js/ui/results-sheet.js` | `GameResultsSheet` | results + season-end screens, penalties, points |
| `js/agent/apex.js` | `ApexApi` | the **whole `window.__apex` dev API** (see DEBUG-HOOKS.md). `LAZY_AGENT` — no tagged script; `LazyBundles` (`js/core/lazy-bundles.js`) injects it when `wantAgentSurface()` |
| `js/lighting/atmosphere.js` | `Atmosphere` | `applyRaceSettings` — time-of-day/weather scene state, palettes, flood activation |
| `js/garage/setup-sheet.js` | `SetupUI` | GARAGE screen — TEAM & DRIVER, the `Parts.CATALOG` categories + budget, LIVERY |
| `js/ui/select-screen.js` | `Menus` | menu/select/pause DOM flows |
| `js/ui/scroll-fade.js` | `ScrollFade` | edge fade + scroll-position indicator on every menu pane (self-initialising, owns no game state) |
| `js/ui/menu-nav.js` | `MenuNav` | desktop menu input (self-initialising): wheel/trackpad gestures that land outside a pane are redirected into the open menu's nearest one, and arrow keys / Home / End / PageUp / PageDown move focus through it |
| `js/camera/photo-cam.js` | `Photomode` | photo mode ONLY — the free-fly camera, its touch sticks / hold buttons and the enter/exit plumbing; the lighting tuner's `lt-*` buttons live in `tuner-panel.js` |
| `js/lighting/tuner-panel.js` | `TunerPanel` | LIGHTING TUNER pause-menu panel: slider rows from `TUNE_DEFS`, preview chips, COPY TO ALL TRACKS, the help toggle, RESET and the COPY VALUES export (`window.LightEdits`) |
| `js/input/steer-tuning.js` | `SteerTuning` | ADVANCED STEERING panel (presets + sliders) |
| `js/physics/aero-zones.js` | `AeroZones` | ACTIVE AERO activation zones — pure circuit GEOMETRY (curvature in, arc-metre spans out). Knows nothing about a car; `inAeroZone(c)` (game.js) and `aeroDfMult()` (`PaceMath`, `js/race/pace-math.js`) live with the car state they read |
| `js/fx/skidmarks.js` | `SkidMarks` | the tyre-mark ring buffer (`MAX_SKID` entries) plus its batched vertex build — one draw call instead of one per mark — and the per-mark fallback for GPUs where the batch program fails to link. Fully self-contained: game.js calls only `reset()` / `stamp()` / `draw()` |
| `js/ui/sheet-shape.js` | `SheetShape` | self-initialising: measures every `.sheet` with a ResizeObserver and writes `data-shape="tall\|wide"` / `data-pair`. **Its consumer is CSS**, not JS — which is why a JS-only reference scan reports it as orphaned |
| `js/ui/modal.js` | `TopModal` | self-initialising: mirrors each `<dialog class="screen">`'s `hidden` onto `showModal()`/`close()` (the browser top layer, no z-index), reads `data-esc-close` / `data-esc`, and isolates the title page under a covering sheet from `UiLayers.LAYER_IDS` |
| `js/ui/aria-state.js` | `AriaState` | mirrors each option group's visual selection onto `aria-pressed` for screen readers |

The table lists modules whose contracts need prose; every other extracted file
(input, audio, lighting, AI drive, season calendar, UI scale, renderer picker,
metrics, …) is enumerated by `tools/manifest.cjs`, which is the roster truth
AGENTS.md's layout defers to (the docs-integrity guard asserts the deferral,
not a per-file list).

## js/game.js — main

Session flow (the four-state machine, how a start is entered, what the flag shows per mode): [ARCHITECTURE-MAP.md §Session flow](ARCHITECTURE-MAP.md#session-flow-menu--race--results).

The entry point (the largest file in the repo — its line ceiling is ratcheted by
`tests/data/ratchets.json`; loop, physics, AI, race logic — the subsystems
above are extracted). The player plus an AI car for every other `Teams.LIST` seat.

The remaining coordinator composes `ScriptLoader`, `LazyBundles`, `RendererBoot`,
`RaceWakeLock`, `PlatformSession` and `TitleFlow`. Startup helpers use explicit
callbacks because renderer boot precedes construction of `G`; menu/platform
factories use the existing live façade. Physics and frame integration stay in
the coordinator.

**States** are `menu | count | race | results` — those are the only four values
ever assigned to `state`. (This previously listed `select` and `seasonEnd` as
well; neither exists. The select screen is shown by unhiding `#select` while the
state stays `menu`, and the season-end panel is the `results` state with
`#res-next` relabelled.)

**Mode** is two independent axes rather than one enum, because a career weekend
has to be able to say "career" and "qualifying" at the same time:

- `flow` — `gp | season | career`: what the RUN is for; survives a whole championship.
- `session` — `race | tt | quali`: what THIS visit to the track is.

`seasonMode` and `timeTrial` are no longer state: they are derived views handed
out through the `G` façade (`seasonMode` = `flow` is season **or** career, since a
career is a championship), which is why every module that reads them and the
`__apex.info()` contract were unaffected by the split. `setFlow()` is the only
writer — it also tells `Career` whether its rules apply. See docs/CAREER.md.
Position model: the car drives in **world space** (`player.head` = world
heading, `px/pz` world position); `s` (metres along centreline, wraps) and `x`
(lateral metres, +right) are recovered by projection each frame. Physics:
arcade — vmax base `VMAX = 72` m/s scaled by tier (player = tier1 equivalent),
electric deploy (`DEPLOY_A = 3.0` m/s²) tapers to 0 across the `TAPER_LO..TAPER_HI`
= 41–53 m/s band, boost drains energy bar (recharges under braking + slow
corners), OVERTAKE (2026 B7.2.3(c), `js/race/overtake-mode.js`): under 1.0 s
behind at the circuit's detection line earns a 0.5 MJ allowance for the next lap,
spent as a full-taper-free deploy while toggled on — a full allowance lasts
3.2–5.2 s by the fitted ERS part (`OT_TIME_LO/HI`, `OT_MJ`/`ES_MJ` in
`js/physics/consts.js`; a no-parts car sits at the midpoint). OT is FREE — it draws nothing
from the battery and fires on a flat one; the allowance is the only limiter. Grass (|x| > hw) = heavy drag.
Walls sit at the per-node barrier limit from `Tracks.wallAt`: a hard per-tick lateral clamp (`WallClamp`, `js/physics/wall-clamp.js`) with slide-along and a speed scrub; `Collide` keeps a soft post-contact barrier clamp after car-to-car resolution.
Cars collide as ~4.8 × 2.0 m oriented boxes: lateral push + small speed loss.
AI: `AiDrive` (`js/physics/ai-drive.js`) drives the baked `TrackLine`; pace is tier × skill × `DIFF.ai`
(`AiBand`, scripted by default; the catch-up band is opt-in). Start: the full grid (`gridUp()`), five red lights
(1 s apart) then out. A one-off race defaults to `raceGrid = "quali"`. A scripted start without a qualifying
result can use `tier` for that start and restore the saved rule. Network play substitutes `tier` specifically
for the `random` rule so peers agree on the grid. Race =
`GAME_LAPS` (3). HUD (DOM): pos/lap/laptime/best, speed km/h, energy bar, OT
indicator, gaps, minimap canvas 2D. Penalty (race): strikes 1-2 are warnings,
the 3rd is the black-and-white flag, and the 4th AND EACH ADDITIONAL cut is +5 s
(announced in-race) — no reset; only qualifying, time trial and practice (nothing to
price) cycle the count back to 0. `cuts` stays the lifetime total for the career `clean` objective. Points per Teams.POINTS; SEASON mode = Tracks.SEASON (the
non-`classic` circuits; the `classic` ones are playable but never a round)
in load order, standings table between races, saved in
`apex26.season`. Persistence goes through `GameStore` (`js/core/store.js`) over
`apex26.*` keys registered in `SaveSchemaRegistry` (`js/core/save-schema-registry.js`), with an IndexedDB mirror for career, season and authored keys.

Camera: the player modes in `CAM_MODES` (`js/camera/mode-switch.js`, driven by
`GameCams` + `ExtraRigs`) cycled with the CAM button / C key (persisted) — CHASE (close,
behind+above), FAR (pulled back/up), DRIFT (swings outside on a slide),
COCKPIT (onboard eye, player car hidden), HOOD (nose cam), OVERHEAD (top-down
drone), HELI (broadcast heli), REVERSE (mounted ahead looking back), TV SIDE
(trackside panning), CINEMATIC (slow orbit), LOW (surface skimmer), T-CAM
(roll-hoop broadcast), REAR CAM (tail-mounted looking back),
TRACKSIDE (fixed corner cams that auto-switch), RIVAL LOCK (frames the nearest battle rival),
PIT WALL (pit-lane wall cam with optional auto-cut), DRONE (smoothed tether with corner look-ahead),
TV (the live director, `js/camera/director.js`) and HELMET (the cockpit from inside the lid). Chase modes
anchor a fixed arc-length behind the car so they never lag at speed; onboard
modes ride ON the car with very high damping. FOV widens with speed through one
shared curve (`CamFeel.modeFov` in `js/camera/feel.js`); onboard cams also take
free-look (right stick / RMB-drag) and mode-aware look-back. A debug free
camera (`__apex.view`) can override all of it. Feel reference:
[notes/CAMERA-FEEL.md](notes/CAMERA-FEEL.md).

Debug & test API: `window.__apex` (built by `js/agent/apex.js`) drives the game
from the console or a headless harness — loading/positioning
(race/park/jump/aim/sky/go/info), cameras (camera/view/snapCam), telemetry
(probe/physState/tuning/cars/corners/wallStats), deterministic physics
(setInput/clearInput/step/setPhysics), and collision/AI scenarios
(rival/rivals/pair/jam). Full reference in [DEBUG-HOOKS.md](DEBUG-HOOKS.md).
Per-circuit scenery design briefs live in [docs/tracks/](tracks).

## index.html / css

`index.html` owns ALL static DOM: canvas `#game`, HUD, overlay menus, select
screen, pause menu, data hub root, touch buttons, help modal. Script tags must
match `tools/manifest.cjs` (asserted by `tests/unit/load-order.test.mjs`).
`css/*.css` = layout/HUD/menus (F1 style: black `#0a0a0f`, red `#e10600`
accents, bold italic headings); `css/data.css` = data hub only. The committed
shell reads `?v=dev` on every script/style URL; `pages.yml` rewrites them to
content hashes while staging and stamps a monotonic shell generation.
`version.json` `{ "build": N }` carries that `N`; the shell version guard uses it
to force-refresh a stale installed PWA.

## Deploy

`.github/workflows/pages.yml` (the release train): on a non-prose push to
`claude/f1-game-project-26h3ng`, its cron backstop or workflow_dispatch, gate the tip,
stage the runtime subset in `_site` with `tools/desktop/stage.mjs` — the allow-list is
`STAGE_ROOT_FILES` / `STAGE_DIRS` / `STAGE_EXCLUDE` in `tools/desktop/stage-files.mjs`,
asserted by `tests/unit/deploy-staging.test.mjs` — and deploy that Pages artifact. Tests, tools, docs, and other repository-only
files are not shipped. `manifest.json` defines the PWA. NOT affiliated with
FIA/F1 — fan project disclaimer in README and menu footer ("Unofficial fan
project").

## Renderers — GLX / WGX / TLX behind one seam

How GLX, WGX, and TLX share one draw-API seam. Module contracts and API
signatures live in [ARCHITECTURE.md](ARCHITECTURE.md); WGX gap recipes in
[../docs/research/WEBGPU-PARITY.md](research/WEBGPU-PARITY.md). This page is the
boot / pipeline / parity map.

### Mental model

```
apex26.gfxBackend (localStorage)
        │
        ▼
   RendererBoot.start (unset → resolve adapter preference first)
        │
   ┌────┼──────────────────────────────┐
   │    │                              │
 webgl2  three                    webgpu (+ navigator.gpu)
 /fail  │                              │
 /skip  ▼                              ▼
   loadBackendScripts            loadBackendScripts
   DEFERRED.three                DEFERRED.webgpu
        │                              │
        ▼                              ▼
   Gfx.create → TLX.create      Gfx.create → WGX.create
        │                              │
        ├── ok ──► descriptor-copy onto GLX identity ──┐
        └── null ──► GLX.init(canvas) ─────────────────┤
                                                       ▼
                                              Assets.init(gfx)
                                                       │
                                                       ▼
                                   shadowBegin → … → present via gfx
```

**One contract, three implementers.** Game code talks to `gfx` (bound to
`GLX` after a successful deferred-backend descriptor-copy). Backends must match the
seam documented in `js/render/gfx.js`: lifecycle, mesh/texture resources,
shadow/env/begin/draw/present. Feature-detected APIs may be `undefined`
when a backend honestly lacks them — never omit the name (descriptor-copy
would keep GLX’s dead closure).

### Who does what

| Backend | Role | Entry | Shaders |
|---|---|---|---|
| **GLX** | Explicit/fallback WebGL2 (DEFERRED like the others) | `js/render/glx/glx.js` + `glx/{shadow,post,chunked,soft,materials,gpu-timer}.js` | GLSL strings in `js/render/glx/shaders/` |
| **WGX** | Opt-in WebGPU, hand-ported WGSL | `js/render/webgpu/wgx.js` | `js/render/webgpu/wgsl-{chunks,post,fx}.js` |
| **TLX** | Default Three `WebGPURenderer` (`forceWebGL` when `tlxForceGL=1`, or on AUTO when no adapter resolves or a throwaway-canvas `getContext("webgpu")` fails (`navigator.gpu` is only a presence check) / `tlxAutoGL` is set; WebKit (Safari/iOS) took three WebGL2 on AUTO 2026-09-03 → 2026-10-23 and now tries WebGPU, with the per-device kill switch `apex26.tlxWebKitGL`; THREE PATH: WEBGPU pins the lite WebGPU path) | `js/render/three/tlx.js` | TSL factories on `TLXShaders`; vendor `vendor/three-0.187.0/` |

**Shared always-on** (the `js/render/` entries of `FULL`): `js/render/gfx.js` (`create` only),
`js/render/renderer-boot.js`, `js/render/shared/glx-facade.js` (the stable `GLX` identity the
descriptor-copy writes onto), `js/render/shared/gltf.js`, `js/render/shared/assets.js`
(MAT `TEXTURE_2D_ARRAY`) and the other backend-agnostic `shared/` helpers. Deferred lists live in
`tools/manifest.cjs` `DEFERRED`, mirrored into `js/roster.js` by `tools/gen/gen-shell.mjs`; no `<script>` tags for
GLX/WGX/TLX.

### Frame pipeline (all three)

1. `shadowBegin` → cast* → `shadowEnd` (optional car/lamp on desktop)
2. Optional env-probe faces
3. `begin(frame)` → opaque world draws → `drawSky` → cars/decals/FX draws
4. `present(opts)` — SSAO → godrays → bloom → composite (ACES) → FXAA

GLX owns the reference pass order in `GLXPost` / `GLXShadow`. WGX mirrors
formats and mobile cost caps. TLX uses a draw-list of pooled Three meshes +
TSL post chain; stamps `renderOrder` for FX/glass.

The sky follows the opaque world so early-Z can reject covered sky fragments;
additive glow follows the sky (`js/render/gfx.js` frame protocol).

### Boot / safety

| Key | Role |
|---|---|
| `apex26.gfxBackend` | Unset probes for TLX or GLX. Explicit picks are `three`, `webgl2` and `webgpu` in `js/perf/renderer-picker.js`. |
| `apex26.gfxBackendProbe` | Canary armed around claim / the first `PROVE_FRAMES` world `present()`s |
| `apex26.gfxProbeStrikes` | Per-backend strike ledger (`"<backend>:<n>"`): a second consecutive strike retires the pick |
| `apex26.gfxClaimFail` (session) | Skip opt-in after canvas claim-and-die |
| `apex26.gfxBound` (session) | Live fallback label while the pick stays |
| `apex26.gfxWgxLevel` / `gfxWgxLite` / `gfxWgxOk` / `gfxWgxFail` | WGX quality ladder / refuse reason |
| `apex26.gfxTlxFail`, `apex26.tlxForceGL` | TLX fail / THREE PATH (`1`=WebGL2, `0`=WebGPU, unset=AUTO) |
| `apex26.wgxCapture` | SCREENSHOTS: `1`=2D blit, `0`=native swapchain, unset=AUTO (session overrides local) |
| `apex26.tlxForceBatches`, `apex26.tlxForceHw` | DEBUG: run the code a real GPU runs, on a software adapter. `tlxForceHw` is a comma list — `sky\|env\|chunked\|batches\|shadow`, or `1`/`all`. Every software skip in TLX is a BUDGET guard, so an unforced CI run never executes the player's path; `env` is how the black-frame Dawn defect was found. Presentation stays soft. Set them with `gfx-probe --ls key=value` |

### VR renderer selection (task 20)

What switches a player onto the XR-capable renderer is the ENTER VR tap:
`XrBoot.ensureXrBackend()` pins `apex26.gfxBackend=three` +
`apex26.tlxForceGL=1` for one boot, stashes the player's own pick and reloads
(never during a race); `mountUi()` puts the pick back after the next boot.
`XRPlan.resolve` / `ApexXR.plan()` are advisory (`ApexXR.stats()`):
`storedBackendPreference()` (behind `backendPreference()`) in
`js/render/renderer-boot.js` asks `ApexXR.bootPick()`, but ApexXR is LAZY_XR and
is not loaded when that read runs, so a real boot is never steered by it.

| `apex26.xrBackend` | Session | Notes |
|---|---|---|
| unset / `webgl2` | WebGL2 (TLX + forceGL, `XRWebGLLayer`) | The shippable Quest path. |
| `webgpu` | WebGL2 as well | A preference only: the attach builds an `XRWebGLLayer` and nothing creates an `XRGPUBinding`, so `XrSession` does not request the `webgpu` feature (`ATTACH_WEBGPU` in `js/xr/xr-session.js`). A failed request or attach under that preference latches `sessionStorage apex26.xrFallback=webgl2`. |

Nothing here writes the player's `apex26.gfxBackend` for good. SETTINGS ›
DISPLAY › VR rows (`XROpts`) stay hidden unless `caps.vr`. On a phone
(Chromium answers immersive-vr for Cardboard) ENTER VR shows only once VR MODE
is ON, and ENTER hides while a race runs.

Canary + session claim-fail recover from claim-and-die / jetsam by falling
back to WebGL2 without always wiping the user’s pick. WGX climbs
`gfxWgxLevel` (full → lite → minimal → session skip). Phones are not
hard-refused; tiers read `GLX.isMobile` / `mobileTier` for caps.

### WebKit silent draw drops (iOS 26, three-WebGPU / WGX) — what "no errors" meant

The phone that rendered only the sky on three-WebGPU reported `gpuErrors 0`
because iOS 26.0–26.5 never fires `device.onuncapturederror = fn` (WebKit
689ebe5, 2026-04-26, bug 291775); three r185 and both our backends used the
property. Both now register `addEventListener("uncapturederror")` first.
With the ear open, the WebKit-source ranking of what drops draws without a
word (full list and commits: `docs/research/WEBGPU-PARITY.md` §5a rule 4):

| # | mechanism | discriminator | A/B on the phone |
|---|---|---|---|
| 1 | Metal PSO compiled lazily at first draw with `error:nil`; on failure the draw is issued with no pipeline. OOM error "…too complex, please reduce its size" (only since Oct 2025) | sky (small program) survives, every lit draw vanishes; `gpuFirst` now shows the message | THREE PATH: WEBGPU + COPY DIAG after one lap; if it names "too complex", the lit program is the size problem |
| 3 | indexed draw skipped when any declared vertex buffer is one element short; OOB index poisons the index buffer for good | per-mesh, not per-material | `tlxForceBatches` / chunk on-off |
| 4 | one validation failure kills the encoder for the rest of the pass | everything after the first bad draw missing, sky first so it survives | none shipped (a no-MRT switch was proposed, never built) |
| 5 | mat3 packing miscompile (three `normalMatrix` in the object struct) fixed upstream mid-2026 | materials using normals only | a `colorNode`-only material draws, a lit one does not |

**Resolved the same day.** With the listener live the phone reported
`err 1 · setPipeline: invalid RenderPipeline`, and the metrics `log` tab
carried three's own line for every lit variant: `Render pipeline creation
failed (renderPipeline_MeshBasicNodeMaterial_41): The combined byte size of
all variables in the private address space exceeds 8192 bytes`. WebKit caps
module-scope `var<private>` storage at 8 KB; three r185 emits every node
variable that way and the lit fragment had 1,597 (the sky's 174 fit). Fix:
layouted noise helpers in `tsl-chunks.js` (compile once, not inlined ~50×)
plus vendor PATCHES.md §4 (node variables declared inside `main()`). None
of the ranked mechanisms above was it; they stay as the bisect list for the
NEXT silent drop. AUTO on WebKit stayed on three's WebGL2 backend until the
WebGPU path had phone evidence (`docs/research/WEBGPU-PARITY.md` §5a rule 5);
that evidence is the Device Farm A/B on iOS 27.0
(PR #3598, its Device Farm note §6), and since 2026-10-23
AUTO on WebKit tries WebGPU. A detected WebGPU failure on WebKit (init throw,
third device loss, early GPU errors, a refused first render) writes
`localStorage apex26.tlxWebKitGL` (the reason), and AUTO on that device binds
three WebGL2 until RESET RENDERER, 7 days, or a WebKit version change,
whichever comes first (`TLXUtil.webkitGlLatchActive`); `backendState().webkitStayGL` reports it.

### Screenshots — why WebGPU can look black

Play with this in **SETTINGS ▸ DISPLAY**. The controls are injected next to
RENDERER so the body-node ratchet stays put.

| Control | What it does |
|---|---|
| **RENDERER** | `WEBGL2` / `THREE.JS` (default) / `WEBGPU`. Reloads. |
| **THREE PATH** | three.js GPU: `AUTO` / `WEBGL2` / `WEBGPU` (`apex26.tlxForceGL`). Reloads only if RENDERER is THREE.JS. |
| **SCREENSHOTS** | WebGPU present: `AUTO` / `2D BLIT` / `NATIVE` (`apex26.wgxCapture`). Reloads only if RENDERER is WEBGPU. |
| **SAVE SCREENSHOT** | Waits for `awaitSoftPresent`, then downloads `#game` as a PNG. |
| **COPY DIAG** | `__apex.diag({download:false})` as JSON on the clipboard (clipboard API, hidden-textarea fallback) — `env.backendState` carries api, `gpuErrors`, the first GPU/WGSL error, the soft-present counters, pack state and the debug switches. Paste it into a bug report instead of a clipped panel screenshot. |
| Status line | Plain-language: which path is live, and whether screenshots will work. |

**The rule in one sentence.** On a software GPU (SwiftShader / Lavapipe) the
native WebGPU swapchain never composites — a screenshot of that canvas is
black — and calling `getCurrentTexture()` once breaks `mapAsync` for the
whole device.

| Backend | Visible `#game` on software | Screenshot API |
|---|---|---|
| **WEBGL2** | Native canvas. Screenshots just work. | `canvas.toDataURL` |
| **WEBGPU** | Soft-present: final pass → `COPY_SRC` texture → ephemeral readback → `putImageData` on `#game`. Forced by SCREENSHOTS: 2D BLIT or a software adapter. SCREENSHOTS: NATIVE leaves the swapchain black. | `GLX.awaitSoftPresent()` then `#game`; optional `GLX.capturePixels()` |
| **THREE.JS** | AUTO can be **WebGPU or three WebGL2**. SETTINGS shows `AUTO (WEBGPU)` / `AUTO (WEBGL2)` from the live backend. It tries WebGPU wherever `navigator.gpu` exists (phones/Safari: lite stack, same as WGX_LITE; since 2026-09-02 a phone that picks THREE.JS BINDS it despite the §2m memory risk — `apex26.tlxMobile=0` declines back to GLX, and the boot canary reverts a load that never presented). It lands on three WebGL2 when GPU is missing, `apex26.tlxAutoGL=1` after this tab lost WebGPU, `init()` threw before `#game` was claimed, **or the browser is WebKit and `apex26.tlxWebKitGL` is set (that device already failed WebGPU). WebKit was forced to WebGL2 2026-09-03 → 2026-10-23 (two deploys drew three-WebGPU wrongly on an iPhone with zero reported errors); Device Farm on iOS 27.0 cleared it, and `apex26.tlxArrayNearest=1` stays the on-device A/B switch, SETTINGS ▸ COPY DIAG the report** — still TLX, not game WEBGL2 (`gfxClaimFail` is what binds GLX). Software WebGPU 2D-blits the LDR target. `mappedAtCreation` uploads go through `queue.writeBuffer`. THREE PATH: WEBGL2 / WEBGPU pins one path. | Same façade: `GLX.capturePixels()` / `awaitSoftPresent()` — WebGL2 `readPixels`; WebGPU LDR readback |

Probes: `node tools/gfx/gfx-probe.mjs --backend webgpu|three <track>`.

### Parity snapshot

- **GLX:** full reference — MSAA on desktop 4× at GRAPHICS: ULTRA, capped to 2× on
  HIGH and below (TRUE since 2026-09-03 only, and it took two tries: the cap
  read `apex26.gfxHigh`, which is written on phones ONLY, so every desktop
  preset shipped 4×; the first fix read `apex26.gfxPreset` but compared the
  JSON-encoded value against a bare string, so ULTRA never matched — decode
  first. WGX had the same dead branch and the same second bug),
  0 if the HDR format cannot; phones always 0, PCSS, car/lamp shadows, TrackGraph instancing, MAT arrays.
  SAA snapshots N after peel and before wall/MAT bump so brick/concrete
  match WGX (a post-bump `dFdx(N)` dulled every seam).
- **PUDDLES FOLLOW THE ROAD SHAPE (2026-10-01):** on all three. On the road
  ribbon the puddle noise is weighted by where water stands: 0.7 at the crown →
  1.2 at the gutters, and by the lateral downhill of the geometry (the world
  direction of increasing lateral x from the screen derivatives of the track
  coordinate, dotted with the geometric normal's tilt; ±4 per unit, clamped
  0.5–1.5), so a camber pools its inside and dries its outside without
  per-circuit data. GLX `LIT_FS` wet block (`vTrk`, `Ngeo`), TLX the same on
  `trkA` (null only on the chunked city-prop variant, which has no road), WGX
  on `vTrk`. Before, value noise on a flat threshold pooled the crown and the
  high side alike. `tests/unit/surface-id-parity.test.mjs` pins the three.
- **LIT, FOGGED PARTICLES (2026-10-01):** on all three. The alpha particle
  group (tyre smoke, dust, spray, rain) is shaded as a small sphere — the frame
  hemisphere ambient read on the quad's up plus 0.45 of the key, floored at
  0.18 so a night puff still reads under lamps the shader cannot see; the
  additive group (sparks, the start-gantry lamps) stays emissive. Both take the
  lit pass's exp² fog on the eye distance (alpha → fog colour, additive → out).
  GLX `PARTICLE_FS` (five new uniforms), TLX `particleMaterial` (the fx U block
  gains fogColor/fogDensity), WGX `ParticleU` 80 → 144 B. Before, every
  particle was unlit and unfogged. `tests/unit/surface-id-parity.test.mjs` pins the three.
- **SUN BEHIND THE CLOUDS (2026-10-01):** on all three. The sky's sun disc and
  tight corona ring are scaled by the cloud coverage along the ray (GLX
  `sunClear = 1 − cityCov`, TLX `cityCov.oneMinus()`, WGX `1 − covRay`), the
  aureole by 1 − 0.6·coverage — the same hoisted term the stars and the moon
  already fade by. Before, the corona and disc were added after the cloud blend
  with only the global overcast damp, so a cumulus over the sun never hid it.
  `tests/unit/surface-id-parity.test.mjs` pins the three.
- **MOON DIRECTION (2026-10-01):** on all three. The night sky's moon disc and
  halo hang on the sun-direction uniform (GLX `uSunDir`, TLX `U.sunDir`, WGX the
  sky function's `sunDir`), which at night IS the moon key light the lit pass,
  the wet-road glint and the shadow map use. Before, each sky shader drew the
  disc at a literal `(0.42, 0.72, 0.55)` so the moon and its shadows disagreed on
  any night palette with its own `sunDir`. `tests/unit/surface-id-parity.test.mjs`
  pins the uniform read on every backend.
- **PUDDLE RIPPLES (2026-10-01):** on all three. Inside each lit shader's wet
  block, where `puddle > 0` and rain is FALLING (`frame.rain`, ramped like
  wetness: GLX `uRain`, TLX `U.rain`, WGX `params4.z`), two cell grids of
  impact rings tilt the normal (`cos((r − v·t)·k)·r̂`, damped by radius and
  age, keyed to the game clock) before the sun/lamp GGX lobes and the sky
  reflection read it — the diffuse `NoL` above the block is untouched, a
  ripple being a specular event. Constant for constant across the three
  (`light-grid.test.mjs` pins the constants and the plumbing).
- **SCENE MSAA (2026-10-01; preset-driven on TLX 2026-10-04):** GLX desktop 2×/4× (HIGH/ULTRA, `glx/post.js`), TLX
  the same rule on its desktop WebGL2 backend (`tlx.js` `sceneSamplesFor` passes `sceneSamples` into
  `tlx-post.js`'s scene target; the vendored three's WebGL backend resolves the depth texture
  by blit, so SSAO/SSR/godray read a resolved depth). Neither WebGL2 backend asks
  for canvas MSAA: the canvas only receives the FXAA quad. **TLX-WebGPU gap**:
  core WebGPU cannot resolve a depth attachment, so the native path stays
  single-sample with FXAA alone (`docs/research/WEBGPU-PARITY.md`). WGX does not:
  it runs 4× MSAA on desktop, non-WebKit ULTRA and EXTREME (the `msaa` preset
  option), with its own depth resolve. Phones: no
  scene MSAA on any backend (the mobile recipe).
- **Decals, bloom, inset, blocker (2026-10-04), all three backends:** car decal
  atlases upload PREMULTIPLIED and blend ONE / ONE_MINUS_SRC_ALPHA; the decal
  shader takes a 4-tap box PCF on the static sun map and the baked lamp pools
  (GLX units 0/12/13, TLX `lit.decalLight`, WGX group 1 = the lit frame group).
  The bloom bright pass tests EXPOSED luminance (`present` threshold is in
  exposed units; game.js multiplies the per-TOD value by the TOD exposure). The
  rear-view mirror / PiP inset takes the composite's colour grade + dither
  (GLSL `COLOUR_GRADE`/`DITHER_LSB`, TSL `colourGradeT`/`ditherT`, WGSL
  `colourGradeP`/`ditherLSB`). The PCSS blocker is 32-bit float, the min over
  each 4×4 source footprint. No soft particles yet: every backend draws them in
  the scene pass with its depth attachment bound, so the depth is not sampleable
  there without a copy.
  (`light-grid.test.mjs` pins the constants and the plumbing). Wet-road SSR
  itself is also live on all three (GLX/TLX composite, WGX half-res pass →
  composite); analytic `envBlend` is the plain-gloss fallback when SSR sheds
  or a march misses.
- **CROWN ROUNDING (2026-10-01):** data-side, so on all three for free. Every
  primitive carries flat per-face normals; a tree crown (cone stacks) lit as a
  faceted lantern. `TrackGeom.roundNormals` blends a crown's normals toward the
  radial from its axis (`ROUND_K` 0.6) — run by the emitters' `swayOff()` and by
  the graph's replay and canonical bake for a swaying op (`track-graph.test.mjs`
  pins bake == replay). Positions, counts, colours and ids are untouched.
- **SUN GLINT RANGE (2026-10-01):** on all three. The sun specular's soft clip
  is a knee with an asymptote (`specCol / (1 + specCol / K)`, K the
  `specKnee` knob, def 4; GLX `uSpecKnee`, TLX `U.specKnee`, WGX `params4.w`)
  instead of the hard Reinhard cap at 1.0 that held every glint under the day
  bloom threshold. K = 1 is the old look.
- **WORLD ENV-PROBE REFLECTIONS (2026-10-01):** on all three. Inside each lit
  shader's `envBlend` block (wet road, glass, metal — anything glossy that is
  not the car's clearcoat), the live 64 px env probe (GLX `uEnvStr`/`uEnvCube`,
  TLX `U.envStr`/the cube node, WGX `params5.x`/`envCube`) replaces the
  two-colour horizon→zenith gradient, weighted by the probe's strength and
  faded with eye distance over 60–150 m (one cube is parallax-wrong far from
  the car). The gradient stays the fallback wherever the probe is off (perf
  tier ≥ 1, or before its first six faces), so nothing regresses there.
- **FOLIAGE WIND SWAY (2026-10-01):** GLX, TLX and WGX (`wgsl-chunks.js` bends FOLIAGE and
  waves FLAG vertices from the packed `mat` id).
  Tree emitters in `js/track/scenery/nature.js` stamp FOLIAGE vertices with a
  height weight in the id's fraction (`TrackGeom.swayMatAt`, `SWAY_FRAC` 0.45 —
  below the 0.5 the fragment side rounds at; instanced pines through
  `rec.mat(id, [y0, y1])` in `graph.js`). GLX `LIT_VS` and TLX `tsl-lit.js`
  `vertexMotionNode` bend the crown downwind by weight² plus a flutter, constant
  for constant, from `uWind` / `U.wind` (knobs `windSpeed`, `windDir`). Shadow
  casters do not sway (no positionNode; the sun map is snap-cached).
- **DRIVING LINE ribbon (2026-09-08):** on all three. `js/render/shared/driving-line.js`
  builds one stride-6 strip; GLX draws it with `LINE_VS`/`LINE_FS`
  (`glsl-fx.js`), WGX with `WGSLFx.LINE` (a triangle-strip pipeline beside
  SKID, Dawn-validated), TLX with `tsl-fx.js` `lineMat` (the strip indexed into
  triangles, uniforms for speed / mode / strength). Same colour maths in all
  three; the shipped sign-off is `gpu-census.yml` on macOS
  (`docs/research/WEBGPU-PARITY.md` §Driving line).
- **GARAGE FLOOR REFLECTION (2026-09-08; restored after #1025, 2026-10-06):**
  on all three. `js/garage/scene.js` draws the car mesh a second time through
  `MAT_MIRROR` (X as the preview, Y for the floor; det +1, no cull flip) at
  `alpha 0.26` with the `noDepthTest` draw option, straight after the floor and
  before the shell — no stencil, no second floor pass, and its clip is simply
  every opaque draw submitted after it. #1025 tried an opaque+`depthBias`
  resolve plus a bay fade quad so close-ups would self-occlude; polygon offset
  cannot pull a mesh metres below y=0 in front of the slab, so the contact
  sheen vanished on the live bay — the planar ghost is the accepted look again.
  WGX maps `noDepthTest` onto the always-pass pipeline bit (`depthCompare:
  "always"`, depth write already off via the blend); TLX sets
  `material.depthTest = false` AND clears `transparent`, because three renders
  the transparent list after the whole opaque one regardless of renderOrder —
  left transparent, the mirror paints last and ghosts over the props it should
  be hidden behind.
- **LIGHT BUDGET + POST HELPERS (2026-09-10):** one slot-count source,
  `js/render/shared/light-budget.js` (`LightBudget`), consumed by glx.js
  `MAX_LIGHTS`, WGX, tsl-lit.js, LampChunks and `frame-lights.js`; each
  backend exposes `gfx.maxLights()` and publishes its compiled count with
  `LightBudget.setSlots()` so the tail-light cull fits TLX-lite's 16 slots
  (`docs/LIGHTING.md`). `js/render/shared/post-common.js` (`PostCommon`) owns
  the lens-dirt canvas, the god-ray nearest-K select, the neutral-HDR-grade
  test, the sun screen projection / flare gate and the tune-knob default read
  (`knob(T, id)` → `LightKnobs.TUNE_DEFS`, so no backend restates a default
  literal); `Frustum.bucketInstances` is the one instance-cell binner. GLX now
  copies `frame.roadChunkLamps` (PER-CHUNK ROAD works on the default renderer),
  and TLX's car shadow pass sets `castCullVP` like GLX.
- **WGX ENV PROBE ORIENTATION (2026-09-10, UNVERIFIED on a real GPU):** WebGPU
  render-to-texture is y-down, so GLX's GL up-vectors stored every probe face
  mirrored vertically (paint reflected the sky below the horizon). Fixed on the
  SAMPLE side like the shadow lookup: `wgsl-chunks.js` samples `envCube` with
  `-y` and `ENV_FACES` swaps the two Y cameras. A software probe cannot see
  this — read the `gpu-census.yml` macOS verdict before trusting it.
- **WGX:** near-GLX on desktop; lite/WebKit matches GLX phone cost (env probe off on LITE since 2026-09-03 — a cube cycle is six world passes + 36 mip passes on the jetsam rung); honest
  remaining gap = no TAA: WGX carries no jitter scaffold at all (jitter without a
  temporal resolve is sub-pixel shimmer; the "No TAA" note in `wgx.js`'s backend
  surface, #3115). The sky's cloud deck shades like GLX
  SKY_FS since 2026-09-03 (overcast clamp/greys, golden tops, pink bases, day
  contrast, twilight wash, moon silver — before that WGX ignored overcast and
  the deck read flatter and brighter; `gfx-probe --weather overcast` is the
  A/B). The road is NOT lifted — WGX uses
  `depthBias`/`depthBiasSlopeScale` only, the same as GLX's polygonOffset;
  an 8 cm Y bump was tried and buried cars and fence feet. Env cube uses a dedicated 4×-aniso
  sampler (binding 14). Car-paint flake / orange-peel interpolate `objPos`.
  SSAO uses the GLX/TLX `K[0..7]` fan and skips taps at strength 0.
  `applyHdrGrade` is gated on `tone1.w`. SSR is consumed in COMPOSITE the
  same present() (not next-frame LIT). SAA hoists object-space peel in
  uniform CF and mixes that variance with geometric N by `carPaint`
  (`dpdx` after a non-uniform matId branch is illegal WGSL). GLX/TLX
  now snapshot the same pre-material N — wall bump stays out of SAA
  on all three backends. Every baked MAT layer is hoisted with
  `textureSample` (aniso 4) so brick/concrete match GLX `texture()`.
  Per-chunk lamps ship natively: the shared `LampChunks` bake
  (`js/render/shared/lamp-chunks.js`) uploads the full baked track set +
  concatenated index table to storage bindings 15/16, one DrawU slot per
  visible chunk, absolute shadow index in `params10.x` (no slot remap);
  `gfx.hasPerChunkLights` is the capability read — `true` on all three
  backends (TLX consumes the same bake through `LampChunks.buildGrid` → tsl-lit
  `setLampGrid`, with a refused bake falling back to the global set).
  `gfx.updateInstances(batch, matrices, n, colors)` is the second capability of
  that shape, also on ALL THREE (`updateInstances` in `glx.js`, `wgx.js` and
  `tlx.js` — WGX and TLX ported 2026-09-02): it hands an existing instanced batch a
  caller-packed transform set, for a batch whose poses are new every
  frame rather than static geometry narrowed by a frustum. Its one
  consumer is `DebrisWorld.draw`, whose four per-body loops reached 98
  draws at desktop caps and cost 17 every frame of every lap from cones
  alone (PERF-FINDINGS 2h). The per-body loop it replaces looks
  identical on screen, so porting it was a perf task, never a
  correctness one. It MUST clear `_cullPlanes`/`_cellKeyN`:
  those snapshots describe the frustum that wrote the resident bytes and
  `cullInstances` skips its re-upload on a hit.
  Names that used
  to be absent (`gpuTimer`, texture arrays, lamp shadows, instancing,
  particles, …) are real functions on the backend object; they stay listed
  so descriptor-copy overwrites GLX’s dead closures (`backend-surface-parity`
  guard).
- **TLX:** TrackGraph instancing via `THREE.InstancedMesh`; PCSS blocker map
  on WebGPU (`textureLoad` depth) and desktop WebGL2 (R32F `TSL.depth` color);
  phones / software GL keep fixed `R = 3.0`. Software sky fallback is a
  zenith→horizon mix, not a flat lid. FS `mat` stays a smooth attribute
  (`varying()+FLAT` blanked the garage car on three r185). FLAG wave
  stays per-vertex. Probe-less frames (garage) paint the canvas, not
  the HDR scene target. Scene MSAA follows the preset on desktop
  WebGL2 only (§SCENE MSAA above); the WebGPU path stays single-sample + FXAA; 8-bit post
  stays on when half-float is missing (GLX RGBA8 path), env cube 4× aniso.
  THREE PATH: WEBGPU must not call `getContext("webgl2")` on `#game` after
  `renderer.init()` — three lazy-configures the swapchain on first present,
  and a canvas is bound to one context type for life (that sniff was the
  `configure` null throw on SwiftShader). Instanced props use a geometry
  `InstancedBufferAttribute` named `color`, not `imesh.instanceColor`.
  **The texture ACCESS MODE is compiled in from the texture bound at
  program-build time** (2026-09-03): three's WGSL builder emits
  `textureLoad` + a baked wrap for a Nearest/Nearest texture, and the lit
  graph is built against the 1×1 placeholder material arrays — so the
  placeholders carry the pack's Repeat / LinearMipmapLinear / aniso 4 state
  (guard-asserted), or every baked fragment reads an edge texel on WebGPU
  (the phone "unlit / see-through track"). The WebGL backend emits
  `texture()` regardless. A WebGPU device that rejects work in the first 120
  presents on AUTO self-heals to three WebGL2 next boot (`tlxAutoGL`), and
  `backendState()` (now on all three backends, via the GOV panel `gfx` row
  and `__apex.diag().env`) reports `api`, `gpuErrors` and the first GPU or
  WGSL-compile error. Phones are never classified as software adapters.
  Software adapters stay on WebGPU (soft-present + writeBuffer shim); they
  must not silently bind GLX. AUTO may then take three WebGL2 (`tlxAutoGL`)
  without writing `gfxClaimFail`. Phones and Safari AUTO try the same
  WebGPU path with a lite swapchain (`UnsignedByteType`, no MSAA 4,
  low-power).
  **AN INSTANCED OBJECT KEEPS ITS IDENTITY IN THE NODE-PROGRAM CACHE KEY**
  (2026-09-08). tlx.js replaces three's `getForRenderCacheKey` with the program
  family plus the attribute layout, on the premise that everything it drops is
  a uniform at draw time. True of every pooled mesh — and the reason the
  replacement exists (593 programs / ~60 s of compile on Monza). False for
  exactly one thing: three compiles the instance-matrix SOURCE BUFFER into the
  node graph (the vendored three, the `16*count*4 <= getUniformBufferLimit()`
  branch — a BufferNode over that attribute's array below the limit, an
  `InstancedInterleavedBuffer` wrapping it above), so a shared program is a
  shared instance buffer. Every TrackGraph prop batch draws with one
  lit-instanced material over same-named attributes, so all 28 hashed to one
  entry and all but the first rendered through the FIRST batch's transforms:
  barriers, debris fencing, grandstand crowd and tyre stacks gone on BOTH three
  backends while GLX drew them. The key now carries `ro.object.id` for an
  instanced mesh (39 programs instead of 1 on montreal, bounded by the scene;
  pooled meshes stay `"M"`) — the OBJECT and not the geometry, because
  tlx-shadow's caster pool reassigns `m.geometry` per cast while keeping its
  own `instanceMatrix`.
  **An adapter fact must not reach a backend it does not describe** — the same
  mistake in two gates, both fixed 2026-09-08. `_softAdapter` is sniffed off
  `navigator.gpu` BEFORE the bind decision, so it says nothing about three's
  WebGL2 path: `skipBatches()` (a DAWN encoder workaround, and there is no
  encoder on WebGL2) now also asks `isWebGPU()`, and `softContent(part)` asks
  `softwareGL` alone, which is already `forceWebGL ? detectSoftwareGL() :
  _softAdapter`. WebKit took three's WebGL2 backend on AUTO by construction then (2026-09-03 → 2026-10-23),
  so before this desktop Safari lost the whole instanced prop set AND took the
  fallback sky, a cleared env probe and shrunk shadow maps on hardware that
  renders them fine. The sniff's `named` test is `soft(ware|pipe)`, never bare
  `soft` — that substring matches any adapter whose info says "Microsoft"
  (WGX's copy was corrected first; TLX's kept the bug). All three are
  canary-pinned in `gfx-backend-canary`.

### Cross-backend parity — mirroring a knob across GLX / WGX / TLX

(Folded from the `cross-backend-parity` skill, 2026-09.) Use this when a
look / knob / feature already differs between the three backends, or when
auditing drift after a lighting or rendering change. Night-looks-wrong is a
`lighting-tuner` question first; a WGX validation defect is `renderer-debug`.

**The rule (D-049, #6861 option B): TLX ships; GLX is the safe-mode fallback;
WGX is frozen.** A new look or knob ships on TLX first. A GLX port happens only
on a correctness or phone-safety need, or on a recorded decision; otherwise the
gap is recorded in §Parity snapshot above and in the defect inventory
[../docs/research/WEBGPU-PARITY.md](research/WEBGPU-PARITY.md). WGX takes only
crash and validation fixes (D-049): never port a look or knob into it, and a GLX
or TLX fix is not "unfinished" for lacking a WGX twin.

#### Backend gap table

TLX ships; GLX and WGX gaps live here and only here (D-058). Source: the
object-literal scan in `tests/unit/backend-surface-parity.test.mjs` on 2026-12-10,
after it learned to read several keys on one line (#10321): GLX 96 names =
BACKEND_SURFACE, TLX 142, WGX 105; a gap is not a bug.

| feature (names) | TLX | GLX | WGX |
|---|---|---|---|
| WebXR (`presentXR`, `xrCapable`, `xrInfo`, `setFoveation`, `detachXrSession`, …) | yes | gap | gap |
| Shader/pipeline warm-up (`warm`, `warming`, `warmSettled`, `warmQueued`, `warmDraws`, `primeChunkMerge`) | yes | gap | gap |
| Frame capture (`renderCaptureFrame`, `capturePixels`) | yes | gap | `capturePixels`, `cancelCapture` |
| Static/car lamp-shadow split (`lampStaticBegin/End`, `lampCarsBegin`, `lampGridState`) | yes | gap | gap |
| Texture pool and ownership (`flushTexPool`, `freeTexture`, `refillTexture`, `uploadTexture`, `pinMesh`, `flushChunkedOwnership`) | yes | `flushTexPool` (no-op), `freeTexture`, `refillTexture` | `flushTexPool` (no-op), `freeTexture` |
| DPR boost and preset (`setDprBoost`, `getDprBoost`, `setDprPreset`: RESOLUTION MAX, GRAPHICS HIGH's DPR floor) | yes | yes | gap (`undefined`; scale.js and PerfGov feature-test) |
| Track wear, env readback, decal runs (`setTrackWear`, `readEnvCube`, `decalRuns`, `trackPrepareConfig`) | yes | gap | gap |
| HDR output, post retry, inspector (`hdrOutputActive`, `retryPost`, `inspectorHost`, `photoFocusAvailable`) | yes | gap | gap |
| Soft-present hold, road LUT, pipeline stats (`holdSoftPresent`, `roadLutReady`, `litPipelineStats`) | gap | gap | yes (WGX-only) |
| Road drying line (`frame.wetnessGroove`, WeatherArc `grooveX`; #7743, #7611 D3): the road drawn drier on the groove; GLX/WGX road shading reads the one scene-wide `frame.wetness` (D-049, D-058) | yes | gap | gap |
| Facade surface id (#7875 m4, #6515): a day wall mass's `mat` = CONCRETE/BRICK/STONE + `SceneryCity.FACADE_FRAC` (0.25), built at EXTREME `propsHi` on a def with `cityStyle.facadeHd` (Monaco); TLX's desktop detail program (`ctx.detail`, desktop WebGPU) lays a storey x bay window grid on it (`tsl-lit.js` `FACADE_HD`, `lit.facadeHd`). No interior mapping yet | detail program only; TLX WebGL2 and phones round to the wall layer | rounds to the wall layer (D-058) | rounds to the wall layer (D-049) |
| Decal atlas anisotropy (`createTexture(src, {anisotropy: 8})` from `js/car/car-draw.js` and `js/car/decal-cache.js`; #14203 m2): the player's number and sponsors at grazing angles | honours `opts.anisotropy`, clamped 4..16, never lowered on a reused texture (`js/render/three/tlx-texhandle.js`) | `createTexture(src)` takes no opts: fixed `min(4, hw)` for every atlas (`js/render/glx/glx.js`; the 4× is deliberate, D-058) | `createTexture(src)` takes no opts (`js/render/webgpu/wgx.js`; D-049) |
| Mirror target mips and size cap (`mirrorBegin`; drift, record only, #7335 P4) | `_mirLevels`: cap 3 + glass LOD + mirror-rect ratio; size cap `_mirCapW/_mirCapH` (mirrorHi 2048x1024) | literal 1024x512 clamp (`glx.js` `PST.mirror.begin`), no mip plan | `_mirLevels`: inset LOD + 2; literal 1024x512 clamp. Not ported (D-049) |

Adding or closing a row is a docs edit; closing a GLX gap needs a correctness or
phone-safety reason (`.claude/rules/render-glx.md`).


**GLX's job — safe mode.** GLX is the renderer every backend failure lands on
(`Gfx.create()` → null), the no-adapter device path, the explicit `webgl2` pick,
and the name of the seam (`GLX` facade). Its job is to boot and race correctly on
any WebGL2 device, holding the features it ships today as its floor look. It
takes crash, correctness and phone-safety fixes; it does not chase TLX looks.
The floor look is `.claude/rules/render-glx.md`; the interface is the frozen
BACKEND_SURFACE list (`docs/backend-surface.txt`, D-058, `docs/GFX-CONTRACT.md`
§Backend roles). A fallback-correctness spec is the next phase of #6861 (#7045).

1. `node --test tests/unit/backend-surface-parity.test.mjs` first — the
   façade must carry every BACKEND_SURFACE name on all three backends (a missing
   name leaves GLX's dead closure behind after descriptor-copy; see §Mental
   model).
2. Grep the knob across ALL of `js/render/`: GLSL in `shaders/`, WGSL in
   `webgpu/wgsl-*.js`, TSL factories in `three/`, and the CPU plumbing that
   feeds the uniforms — a knob that reaches one shader family and not the
   others is the usual drift.
3. WGX: `node tools/gfx/wgx-validate.mjs --static` — the no-browser gate (parses
   every `DEFERRED.webgpu` file and checks the source invariants a software Dawn
   cannot see). The bare command launches Chromium for real Dawn validation and is
   parent-session only → `renderer-debug`.
4. Same-scene shots per backend: `node tools/shot/backend-compare.mjs
   <track> …` (one deterministic framing, N backends, numeric pixel diff —
   MAD and %px changed — plus per-backend console errors), or
   `tools/gfx/gfx-probe.mjs --backend webgpu|three <track>` (`playwright-probe`
   skill). `__apex.diag({download:false}).env.backend` is what actually
   bound — a fallback to GLX is silent, so never trust the pick alone.

### Boot — the deployed eager shell is bundled (D-075)

The committed `index.html` tags every eager file (`?v=dev`), and dev, unit tests and specs load it that way. The
deploy stage (`tools/desktop/stage.mjs`, after minify) replaces the `@gen-shell:scripts` block with
`js/bundle/shell-<n>.js` tags (`tools/gen/bundle-shell.mjs`, 4 today, ≤ 8 pinned by
`tests/unit/bundle-shell.test.mjs`). Each file keeps its own try/catch, so a throw stops only that file and still
reaches the shell's error catcher through `reportError` (`e.apexFile` names it); script-retry and boot recovery work
per bundle tag. `bump-cache` keys the per-file eager sources in `apex-lazy-v`, so `ScriptLoader.url()` and the track
worker still fetch them by path; `sw.js` precaches the bundles from the shell's tags. A bundle frame maps back to its
file through the bundle's index map (`resolveBundlePosition`). `stage.mjs --no-bundle` stages the old shape.

### Boot evidence — a unit test of a backend is not evidence that it runs

WGX's mock device passed every assertion while FOUR separate defects made the
real backend refuse to boot. Each hid the one after it, so they came out one
boot at a time, and none was findable without a live device:

| defect | why a mock cannot see it |
|---|---|
| MSAA `sampleCount: 2` | WebGPU allows 1 or 4 only; the mock accepted any integer |
| a derivative (`dpdx`) behind a non-uniform branch | a WGSL compile error, invisible without a real shader compiler |
| `mappedAtCreation` for a 35 MB mesh | exhausts the mappable pool on a real device; the mock never ran out |
| `rg11b10ufloat` as a render target | needs the optional feature; the mock did not model features |

Breaking any of these does not throw: WGX refuses and the game falls back to
GLX with one console warning, so a green suite plus a silent fallback looks
like success.

**The recipe.** Serve from a secure context — `navigator.gpu` is absent on
`about:blank`:

```sh
node tools/serve.mjs &                   # 127.0.0.1:3456, no-store, builds BUILT_PATHS
node tools/mcp/mcp-cli.mjs probe --backend webgpu --wait 12000 --console 'WGX|error'
```

`probe` writes the backend pick and RELOADS in one batch (`--backend
webgl2|three|webgpu`; `three` gets the specs' WebGL2 pin), `--eval` runs a
body, `--console RE` greps the dump, `--dry-run` shows the batch. In page code
use BARE globals — `GLX`, not `window.GLX`: script-level `const` is a lexical
binding, not a window property.

**Assert a POSITIVE signal.** A clean WGX boot writes NO console line and
leaves `sessionStorage["apex26.gfxBound"]` absent (that key means it refused)
— both are ABSENCE signals, and an absence test that reports the same value as
a success test is not a test. Drive a race and assert
`canvas.getContext("webgl2") === null`, which only holds once WebGPU has
claimed the canvas. SwiftShader is a validation oracle; for WGX **visible**
pixels use `tools/gfx/gfx-probe.mjs` (`#game` after `awaitSoftPresent`); for the
readback oracle use `tools/gfx/wgx-capture.mjs` → `frame.png`. Full trap list:
`.claude/skills/mcp-probe/references/recipes.md` §Probing a specific renderer.
Real WGSL validation: `node tools/gfx/wgx-validate.mjs` launches Chromium and runs
real Dawn on a raced track (~5 s; parent session only — `--static` is the
no-browser source gate) — never ship "read-verified" WGSL. The live run compiles every module
at WebKit's ERROR-severity uniformity default (Dawn only warns), so a pass
here is evidence about an iPhone too; `--lax-uniformity` opts out to bisect.


### Persisted degradations — and how each one comes back

Every latch a backend writes to survive a reload, with its reset path. A latch
with no player-reachable reset is a product bug (2026-09-03 phone-gate audit):
`apex26.envProbeOff` was one until ENV REFLECTION 0→>0 learned to clear it.

| key | store | written on | cleared by |
|---|---|---|---|
| `apex26.envProbeOff` | local | a VISIBLE context/device loss (GLX, WGX, TLX); the stall watchdog (`loop-health.js`) | ENV REFLECTION knob 0→>0 (tuner note says so); RESET RENDERER; a watchdog hold also lapses after 3^n days |
| `apex26.perChunkOff` | local | the same losses and watchdog | either LAMPS chunk knob 0→>0 (tuner note); RESET RENDERER; the watchdog lapse |
| `apex26.tlxWebKitGL` | local | a detected WebGPU failure on WebKit (§above) | 7 days; a WebKit version change; RESET RENDERER |
| `apex26.gfxWgxLevel` / `gfxWgxLite` | local | `_wgxEscalate` (device lost, black output) | self-heals after 5 clean sessions; re-picking WEBGPU; RESET RENDERER |
| `apex26.crashStrikes` (mobile) | local | a race that never finished | one strike per cleanly finished race, or at the next race start after 60 s of race time without a finish; any build change wipes it; `__apex.safeMode(false)` |
| `apex26.gfxBackendProbe` | local | armed around the claim and the first `PROVE_FRAMES` world presents | consumed at boot — a SURVIVING canary attaches GLX for that boot and adds a strike |
| `apex26.gfxProbeStrikes` | local | a surviving canary (`"<backend>:<n>"`) | `RendererBoot.proved()` after the pick presents `PROVE_FRAMES` frames; the second strike itself (it rewrites the pick to WEBGL2 and records `apex26.gfxRetired` — a re-pick restores, and so does the first boot of a new build, with one strike left); RESET RENDERER |
| `apex26.gfxClaimFail`, `tlxAutoGL`, `ctxLostReloads`, `wgxHoldPresent` | session | claim-and-die, third loss / 2 error frames, reload budget, soft-present hold | the tab closing; RESET RENDERER |

`RENDERER_LS_KEYS` / `RENDERER_SS_KEYS` in `js/perf/renderer-picker.js` are what
RESET RENDERER clears, and `tests/unit/gfx-backend-canary.test.mjs` walks
`js/render/` for every `apex26.*` a backend writes and fails unless it is in one
of those lists or declared a read-only debug pin — the hole `wgxHoldPresent`
shipped through.

Canary + session claim-fail recover from claim-and-die / jetsam by falling
back to WebGL2 without always wiping the user’s pick. WGX climbs
`gfxWgxLevel` (full → lite → minimal → session skip). Phones are not
hard-refused; tiers read `GLX.isMobile` / `mobileTier` for caps.

## Render-side clipping — depth, near planes, decals

Companion to `SCENERY-API.md`, which covers clipping you fix by
moving models. This one covers clipping that is a *rendering* problem: the
geometry is correct and the image is still wrong.

---

### 1. Depth precision is the root of most of it

A perspective depth buffer distributes precision by the **near : far ratio**,
not by the far distance. The main camera ran `near = 0.3`, `far = 900` — a
3000:1 ratio that spends almost all resolution in the first few metres and
leaves distant surfaces separated by only a few depth quanta. That is why
coplanar-ish geometry (decals on tarmac, window bands on facades, kerb ribbons)
looks fine in the pit lane and shimmers at the far end of a straight.

#### The trap: you cannot just raise the near plane

The obvious fix — raise `near` — breaks the cockpit. The cockpit rig sits
**0.46 m from the eye** (`_rigT` in `js/car/car-draw.js`, against an eye at car-local
z −0.20, `COCKPIT_EYE_FWD` in `js/camera/vantage.js`). Any near plane above ~0.35 slices the steering wheel and dash out of
the shot.

An earlier draft of the grounding doc recommended `0.3 → 0.6` globally. That
recommendation was wrong, and this is why.

#### The same trap from the other side: geometry moved INSIDE the near plane

The constraint is symmetric, and the other direction is worse because it is
silent. Measured 2026-08-14: the wheel rig was moved to z 0.10 to resolve a
depth-ordering complaint, putting it at **w 0.276** and every instrument mesh at
**w 0.274** — inside the 0.30 near plane. The LCD, LED strip, gear/speed digits,
ERS bar and aero lamp all vanished, and the wheel rendered as a flat washed-out
slab (its near-clipped interior).

**Nothing in that image reads as "clipped".** It reads as a materials or
lighting bug, and two rounds were spent there. Any change to `_rigT`, to
`COCKPIT_EYE_FWD`/`COCKPIT_EYE_UP`, or to `_nearM` must be checked against the
projected `w` of the rig, not against a screenshot — see
[notes/OCCLUSION-PROBE.md](notes/OCCLUSION-PROBE.md) for the one-call instrument.

#### What actually works: per-camera near planes

Only the onboard eyes (`cockpit`, `hood`, `helmet`) have geometry within a
metre of the eye. Every other view — chase, TV, heli, overhead, drift, reverse — has
nothing closer than several metres, so it can afford a much larger near plane
(`_nearM` in game.js's `render()`):

```js
const _nearM = (_projMode === "cockpit" || _projMode === "helmet") ? 0.09 : _projMode === "hood" ? 0.3 : 0.9;
```

`0.3 → 0.9` is a **3× reduction in depth error** for the outside views. The seat views
now take 0.09 (#11237: probed z-fight-neutral on TLX/GLX/WGX, no clip); the hood keeps 0.3. Implemented in `render()`.
The debug free camera (`__apex.view`) keeps 0.3 so close-up scenery inspection
is unaffected.

### 2. Decals: bias the depth, don't lift the mesh

A decal held above its surface by a small Y lift is fighting a losing battle —
the lift is fixed in metres, the precision it needs is not. Use depth bias:

```js
gfx.draw(mesh, MAT_IDENT, { …material, depthBias: [-1, -2] });   // [factor, units]
```

`GLX.draw()` enables `POLYGON_OFFSET_FILL` around the draw when `depthBias` is
present. Polygon offset scales with the fragment's depth slope, so it holds at
every distance and grazing angle. The start line uses it; any new decal should.

The exception is a *textured* decal on a **vertical** face through `drawDecal`
(no bias option on the three backends): the garage's door sign sits 5 mm in
front of its fascia, and the pit bay signs (`js/garage/pit-signs.js`,
`TrackPit.SIGN.proud`) 1 cm in front of the lintel — at the 0.9 m near plane a
24-bit buffer resolves ~0.2 mm at 30 m, so a fixed centimetre never fights on a
wall the camera looks at square, and never lands inside the box behind it.

### 3. Ways to SEE render clipping

Static screenshots are the weakest instrument here — most of these artifacts are
temporal or view-dependent.

| Symptom | How to look at it |
|---|---|
| Z-fighting / shimmer | Only visible in motion. Use the **playwright-probe** skill (`references/motion-capture.md`, `tools/shot/motion-capture.mjs`) to record a driven lap headless; a still frame will not show it. |
| Decal dropout at range | Park at increasing distances from the start line (`__apex.eyeAt`) and compare — dropout is a function of distance, so one framing proves nothing. |
| Camera inside geometry | Observed repeatedly this session: `orbit`/`trackside` framings landed *inside* tree canopies, producing a full-screen green wash. Worth an `__apex` guard that reports when the eye is inside a prop's bounds. |
| Near-plane slicing | The onboard eyes only (cockpit, hood, helmet). Check the wheel/fascia edges after ANY near-plane change — and after any change that moves near geometry, which is the direction that fails silently. A clipped mesh looks washed-out, not clipped: read the projected `w`, per [notes/OCCLUSION-PROBE.md](notes/OCCLUSION-PROBE.md). |
| One mesh hiding another | Not answerable from a screenshot, and the intuitive suspect is usually innocent (measured: the cockpit tub walls, named twice, contributed 0 of 2722 occluding pixels). Rasterise both into a JS depth buffer off the renderer's own `viewProj` and attribute the loss to a `part()` name — [notes/OCCLUSION-PROBE.md](notes/OCCLUSION-PROBE.md). |
| Overdraw / depth complexity | Not currently instrumented. A debug shader colouring fragments by depth-test-fail count would localise z-fighting to the exact surfaces, rather than hunting frames. |

### 4. Ranked options if artifacts persist

1. **Per-camera near plane** — done, biggest win per unit of risk.
2. **Polygon offset on decals** — done, free, targeted.
3. **Reversed-Z** with `WEBGL_clip_control` where available: near-uniform
   precision across the range. Needs `depthFunc(GREATER)`, clear depth 0, and a
   projection change — a real port, but the correct end state.
4. **Logarithmic depth** in the vertex shader: writes `gl_FragDepth`, which
   **disables early-Z**. A genuine performance cost on a mobile-targeted
   renderer; treat as a last resort.
5. **Tighten `far`** per camera. Less effective than moving `near` (the ratio is
   dominated by the small end) but free where the view is short.

### 5. Verification debt

The per-camera near plane and the decal depth bias are verified by build and by
construction, **not by eye** — screenshot capture was unavailable while writing
them. Before trusting either:

- cockpit and hood views: confirm the wheel and fascia are not clipped,
- start line: view up close and from ~200 m, in dry and wet,
- one driven lap through motion-capture to confirm shimmer is reduced, not moved.

## Screen shape (UiShape)

`js/ui/ui-shape.js` (eager, `window.UiShape`) is where the phone / screen-shape answer lives: `phone()` (touch AND short side <= 500), `portraitNarrow()`, `orientation()` and `sheetShape()` (the `body[data-shape]` latch). `UiScale`, HudLayout, ScreenPlacement and SheetShape read it; a new layout reads `UiShape` rather than writing its own check. `tests/unit/ui-shape.test.mjs` pins each answer on a viewport matrix.
