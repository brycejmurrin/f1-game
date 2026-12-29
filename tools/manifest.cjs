// manifest.cjs — the single source of truth for script load order.
// @doc Load-order truth: `FULL`, `DEFERRED`, `LAZY_AGENT`, `HARD_EDGES`, `TRACK_VM`, `TIERS`; index.html must match.
// @skill check-changes
//
// index.html's tag blocks, tools/carview.html's tags, sw.js's optional
// precache seed and js/roster.js (the lazy rosters js/game.js injects) are all
// GENERATED from this file by tools/gen/gen-shell.mjs; tests/unit/load-order.test.mjs
// asserts the generated blocks are byte-identical to a fresh run. Node VM
// loaders (verify-track.cjs, the track-foundation tests) iterate the subsets
// below instead of keeping their own copies, so adding/moving a file is a
// one-line edit here plus `node tools/gen/gen-shell.mjs`.
//
// Directory map (post-reorg):
//   js/render/    renderer: gfx façade, GLX (WebGL2), shaders, WebGPU backend
//   js/track/     track ENGINE + infra (geometry, surface, scenery kits)
//   js/circuits/  the 52 circuit DEFINITIONS (24 season + 28 classic; one file each)
//   js/car/       car model, liveries, parts, ghost, teams
//   js/data/      data hub (api client + tab modules + shell)
//   js/lighting/, js/race/, js/garage/, js/career/, js/physics/, js/fx/,
//   js/perf/, js/ui/, js/audio/, js/camera/, js/input/, js/net/, js/agent/
//                 the modules extracted from / loaded before game.js
//
// Rules encoded here:
//  - FULL is every TAGGED js/ file, in the exact index.html <script> order.
//  - DEFERRED is renderer backends with no tag, injected at runtime by
//    game.js when selected (GLX also serves as fallback). LAZY_AGENT is the __apex / agentview surface
//    (same "no tag" rule, but NOT SW-optional — V8 full-compiles install
//    puts). FULL ∪ DEFERRED ∪ LAZY_AGENT must cover js/**/*.js.
//  - The circuit tags ("@circuits") stay in their curated order — that
//    order IS Tracks.LIST, which is the track-picker order (NOT the real F1
//    calendar). Tracks.SEASON is `LIST.filter((t) => !t.classic)` — a filter, not
//    a prefix (zandvoort and imola are `classic: true` inside the first 24;
//    istanbul and portimao are season circuits listed among the classics); a
//    stored apex26.track is a positional index, so do not sort or reorder them.
//  - The generated js/track/circuit-elevations.js (tools/gen/bake-elevation.mjs)
//    slots immediately BEFORE js/track/tracks.js, in FULL and in TRACK_VM.
//    It shipped 2026-09-14; it was a forward reference until then.
//  - HARD_EDGES are eval-time dependencies (destructure/call at IIFE
//    evaluation). Violating one is a ReferenceError at load, not a subtle bug.

"use strict";

// Curated circuit order (== Tracks.LIST == picker order; NOT the real
// calendar). Tracks.SEASON = the 24 non-classic ids in this order (a filter of
// the list, not a prefix: a few `classic: true` ids sit among the first 24 and
// two season ids sit below) — a stored apex26.track is a positional index into
// this list, so new ids are appended, never interleaved.
// ONE id per line (section order is load-bearing — never alpha-sort). Two PRs
// appending different classics used to collide on the same multi-id line.
const CIRCUITS = [
  "bahrain",
  "monaco",
  "silverstone",
  "spa",
  "monza",
  "suzuka",
  "singapore",
  "cota",
  "interlagos",
  "vegas",
  "madrid",
  "zandvoort",
  "jeddah",
  "albert_park",
  "shanghai",
  "miami",
  "imola",
  "montreal",
  "redbull",
  "hungaroring",
  "baku",
  "mexico",
  "qatar",
  "abudhabi",
  // ── appended circuits (mostly retired / off-calendar, classic: true) ──
  "hockenheim",
  "nurburgring",
  "catalunya",
  "sepang",
  "istanbul",
  "paul_ricard",
  "portimao",
  "sochi",
  "mugello",
  "magny_cours",
  "estoril",
  "kyalami",
  "watkins_glen",
  "indianapolis",
  "buenos_aires",
  "jacarepagua",
  // ── recovered from OpenStreetMap (tools/track/osm-circuits.json) — the
  //    bacinger/f1-circuits file the 40 above come from has no more features ──
  "fuji",
  "okayama",
  "korea",
  "jerez",
  "donington",
  "anderstorp",
  "brands_hatch",
  "zolder",
  "dijon",
  "buddh",
  "mont_tremblant",
  "mosport",
];

const CIRCUITS_DIR = "js/circuits";
const circuitFiles = CIRCUITS.map((id) => `${CIRCUITS_DIR}/${id}.js`);
// Title/menu wall: one GENERATED meta roster (tools/gen/gen-circuit-meta.mjs)
// instead of all 52 full defs (~146 KiB gz). Full path/physics/dressing payload
// hydrates per pick via LAZY_CIRCUIT (ensureCircuit in js/core/lazy-bundles.js).
const CIRCUIT_META = "js/track/circuit-meta.js";
const LAZY_CIRCUIT = circuitFiles;
// The bespoke scenery closure for each circuit, split out of its def file.
// ~27 KB each; all 40 (52 today) were 1,083 KB of the boot script wall for a session that
// builds ONE circuit. No <script> tag — game.js fetches the one it is about to
// build (RACE_SCENERY / sceneryUrl), and js/track/tracks.js resolves through
// window.TrackScenery[def.id]. The Node build harnesses load the whole dir.
const SCENERY_DIR = "js/circuits/scenery";
const LAZY_SCENERY = CIRCUITS.map((id) => `${SCENERY_DIR}/${id}.js`);

// Every js file, in exact index.html <script> tag order.
const FULL = [
  // Log must be first: every module below may log at evaluation time.
  "js/core/log.js",
  "js/core/dev-flags.js",
  "js/core/scopes.js",      // Scopes: lifecycle scope bus — WHEN a transition clears what (#6949); game.js registers at eval
  "js/core/mat4.js",
  "js/core/hash32.js",
  "js/core/clipboard.js",   // ApexClipboard: write/read + textarea fallback (call-time; early so panels/lobby can use it)
  "js/core/native.js",      // Native: Electron / Capacitor detect (call-time; SW gate in index.html is a 3-line duplicate)
  "js/core/native-download.js", // NativeDownload: blob:<a download> via Capacitor.Plugins (Android/iOS only)
  // GENERATED by tools/gen/gen-shell.mjs: the tagless rosters below (DEFERRED,
  // LAZY_*) as one frozen global, ApexRoster, read by js/game.js at eval.
  "js/roster.js",
  "js/core/script-loader.js", // ScriptLoader: dependency-aware runtime script injection
  "js/core/menu-sheet-gate.js", // MenuSheetGate: defer menu prep / warm frames while Settings is open (D·IP2)
  "js/core/lazy-bundles.js", // LazyBundles: data, scenery, network and agent payload lifecycles
  "js/core/wake-lock.js", // RaceWakeLock: race wake-lock acquisition and release
  "js/render/shared/glx-facade.js", // stable GLX identity and eval-time mobile tier; no WebGL/GLSL parsed yet
  "js/render/shared/light-budget.js",   // LightBudget: the one light-slot budget (glx MAX_LIGHTS, lamp-chunks CAP read it at eval)
  "js/render/shared/post-common.js",    // PostCommon: lens-dirt canvas, keepNearest, HDR-grade test, sun-screen, knob defaults — shared by the three post chains
  "js/render/shared/canvas-css-size.js", // CanvasCssSize: cached canvas box + resize/orientation/observer invalidation for all backends
  "js/render/shared/lamp-chunks.js",
  "js/render/shared/frustum.js",
  "js/render/shared/inst-cells.js",  // InstCells: shared cell-set cull cache (GLX+WGX+TLX)
  "js/render/shared/vertex-pack.js",   // VertexPack: the ONE definition of how a world vertex channel is quantised — GLX's interleaved layout plus the snorm/half primitives WGX and TLX pack with
  "js/render/shared/chunk-bins.js",    // ChunkBins: the ONE centroid->cell binning of chunked meshes; its key is the cross-backend chunk identity (call-time read by the chunked builders)
  // GLX's shaders, pass modules and renderer are DEFERRED along with TLX/WGX.
  "js/perf/gfx-escalation.js",
  "js/render/gfx.js",
  "js/render/renderer-boot.js", // RendererBoot: backend selection, canary and fallback boot
  "js/render/shared/gltf.js",
  "js/render/shared/assets.js",
  "js/render/shared/driving-line.js",
  "js/data/teams.js",
  "js/data/driver-ratings.js",
  // Legends sits with the other driver data and AHEAD of js/car/liveries.js,
  // whose forTeam() appends Legends.liveries() to the picker.
  "js/data/legends.js",
  "js/career/team-identity.js",
  "js/career/save-migrate.js",
  // Persistence sits ahead of every js/game module: the settings panels, the
  // perf sentinel and the Spotify client go through GameStore.store's raw lane,
  // and spotify.js's init() runs at EVAL when the document is already complete
  // (the game-vm harness; a late-injected script), so the store must precede it.
  // Shipped preference defaults, as data. Ahead of the store because
  // GameStore.get/raw consult it on every miss (js/data/settings-defaults.js
  // header), and ahead of everything that reads a preference for the same
  // reason. Pure data with no dependencies of its own.
  "js/data/settings-defaults.js",
  // Shipped GARAGE defaults (parts / liveries / setups / team / driver). Same
  // miss-path as settings-defaults: GameStore.get consults GarageDefaults
  // after SettingsDefaults, so a stored player garage still wins. Generated
  // from an apex26-garage-v1 export via tools/gen/garage-defaults.mjs.
  "js/data/garage-defaults.js",
  "js/core/save-schema-registry.js",
  "js/core/store.js",
  "js/core/i18n-pseudo.js",
  "js/core/i18n.js",
  "js/core/dom-apply.js",
  "js/career/restore-points.js",
  "js/ui/dom.js",            // Dom.el / paintFold / fmtLap — the one DOM-helper home (hub, career-ui, season-ui destructure it at eval)
  "js/ui/title-fx.js",       // <html data-motion> at eval, as early as the store allows: the first menu frame must not animate for a player who said REDUCED
  "js/track/core/geom.js",
  "js/track/core/pit.js",
  "js/track/scenery/data.js",
  "js/track/core/space.js",
  "js/track/core/surface.js",
  // models / themes / graph / kits / nature / structures / city / identity /
  // pits / venue / hidden-faces / build-props → LAZY_TRACK_BUILD (ensureScenery
  // before the first Tracks.build). TRACK_VM still loads them for verify-track.
  "js/track/core/spline.js",
  "js/track/core/line.js",
  "js/track/core/mesh.js",
  "js/track/core/def.js",   // TrackDef: raw def → LIST entry (palettes, realPoints, fromRaw) and circuitRegistry; tracks.js reads it at eval
  CIRCUIT_META, // GENERATED meta — full defs are LAZY_CIRCUIT
  // RACE SESSION STUB — pit / radio / coach / reliability (~320 KB) is
  // LAZY_RACE_SESSION (loaded before startRace / idle prefetch). The stub keeps
  // title/menus from throwing; real modules reinject via top-level `var`.
  "js/race/session-stub.js",
  "js/race/session-entry.js", // invalidates pending scenery-backed starts on quit or changed selection
  "js/race/session-phys.js",  // SessionPhys.PHYS: the comparable-session key list (records + setup trials)
  // Generated by tools/gen/bake-elevation.mjs — surveyed SRTM profiles. Only
  // def.js reads CircuitElevations, typeof-guarded, at fromRaw/hydrate time (not at
  // eval). Still eager: a lazy move needs ensureCircuit to load it before hydrate.
  "js/track/circuit-elevations.js",
  "js/track/tracks.js",
  "js/track/build-client.js", // TrackBuildClient: the build Worker's page side (apex26.buildWorker, default ON when multi-core)
  "js/workers/bitmap-decode-client.js", // BitmapDecode: pack-strip inflate lane in a Worker (js/workers/bitmap-decode-worker.js), apex26.packDecodeWorker, OFF unless "1"
  "js/ui/track-maps.js",
  // THE TRACK DESIGNER'S BOOT HALF (js/editor/): the theme presets and the
  // registry that appends the player's saved circuits to Tracks.LIST at eval,
  // before game.js resolves the stored trackId. The editor itself is LAZY.
  "js/editor/track-themes.js",   // TrackThemes: preset def fields + generated scenery closure (reads TrackSceneryData at eval)
  "js/editor/props.js",          // TrackDesignerProps: capped scenery props (sanitize + dress); FULL so sync()/share see them
  "js/editor/custom-tracks.js",  // CustomTracks: apex26.customTracks → TrackDef.fromRaw → Tracks.LIST tail (`custom: true`); sync() at eval
  "js/car/helmets.js",
  "js/car/car-geometry.js",
  "js/car/car-wheels.js",
  "js/car/car-material-shade.js", // CarMaterialShade: carbon/gloss/matte/metal response contract (finish pass)
  "js/car/car-materials.js", // CarMaterials: SURFACES / FINISH / palette + paint helpers (split from car3d)
  "js/car/car-shade.js",   // CarShade: rounded body sections + smooth shading for Car3D (apex26.carSmooth / ?carsmooth=0 opts out, default ON)
  "js/car/car-body-geom.js", // CarBodyGeom: wings / fins / chassis / pods / cover builders (split from car3d)
  "js/car/car3d.js",
  "js/input/tilt-roll.js",  // TiltRoll: the one roll-from-orientation function; input.js and controller.html both call it
  "js/input/bindings.js",
  "js/input/pad-menu.js",
  "js/input/haptics.js",
  "js/ui/visual-shift-cues.js",
  "js/input/pedal-travel.js", // PedalTravel: stamp-then-ease numbers; hold-buttons.js and the phone wheel
  "js/input/hold-buttons.js",
  "js/input/controller-profiles.js",
  "js/input/input.js",
  // AUDIO STUB — the ~449 KB engine/panel/voice stack is LAZY_AUDIO (loaded on
  // first gesture or race start). The stub keeps menus from throwing and is
  // reassigned via top-level `var` when the real bundle lands.
  "js/audio/stub.js",
  // circuit-lore.js (the announcer's authored half) is LAZY_AUDIO, before announcer.js.
  "js/car/parts.js",
  "js/car/liveries.js",
  "js/car/custom-liveries.js",   // persist/resolve/live-draft (CustomLiveries.create({ store })), peeled from game.js
  "js/car/crest-paths.js",
  "js/car/livery-design.js",
  "js/car/livery-graphics.js",
  "js/car/livery-stations.js",
  "js/car/crest-draw.js",
  "js/car/liverytex.js",
  "js/car/ghost.js",
  "js/car/ghost-share.js",
  "js/car/input-ghost.js",
  // session-records / duel → LAZY_RACE_SESSION. The coach body too (#4748): this FULL façade keeps
  // DrivingCoach.create(G) (UiExperience captures the instance) and the Settings rows it wires.
  // MasteryStore (#7883 R7): the drill catalogue + circuitMastery save the menus and ProgressBackup read; the drill
  // engine (race-insights.js) rides LAZY_RACE_SESSION beside its only creator, the coach body.
  "js/race/mastery-store.js",
  "js/race/driving-coach-boot.js",
  "js/physics/consts.js",
  "js/lighting/knobs.js",
  "js/lighting/track-lights.js",
  "js/lighting/frame-lights.js",
  "js/lighting/lamp-bake.js",           // LampBake: every lamp's diffuse pool baked into a ground light map (TLX/GLX read it)
  "js/lighting/lighting.js",
  "js/lighting/profiles.js",
  "js/car/cockpit-rig.js", // CockpitRig: wheel, dash, cabin, glass, shift lights (CarMesh re-exports the keys)
  "js/car/car-mesh.js",
  "js/garage/experience.js",
  "js/garage/scene-prims.js",
  "js/garage/scene-equipment.js",
  "js/garage/scene-live.js",
  "js/garage/scene-dress.js",
  "js/garage/crew-draw.js",             // GarageCrewDraw: shared crew batch, ease, yaw placement, parent multiply, the Blender-authored body (tools/gen/blender/crew-body.py)
  "js/garage/crew-motion.js",
  "js/garage/crew-service.js",
  "js/garage/crew-choreo.js",           // GarageCrewChoreo: Blender-authored crew clips (tools/gen/blender/crew-choreo.py)
  "js/garage/scene-crew.js",
  "js/garage/pit-crew.js",              // PitCrewAnim: the crew at the player's in-race pit stop
  "js/garage/scene.js",
  "js/garage/arrival.js",
  "js/garage/surface-inspection.js",
  "js/car/surface-outline.js",
  "js/garage/setup-camera.js",
  "js/garage/prebuild.js",              // GaragePrebuild: the garage built while the title/race settings idle
  "js/garage/pit-signs.js",
  "js/physics/body-attitude.js",
  "js/fx/particles.js",
  // VisorOptics loads with LAZY_RACE_SESSION; title/garage consumers are guarded.
  "js/fx/droplets.js",         // Droplets: onboard lens/visor rain overlay (game.js ticks it at render)
  "js/lighting/atmosphere.js",
  "js/career/career-planning.js", // bounded projections and save protection
  "js/career/career-market.js", // CareerMarket: the driver market Career creates at call time (#7879 m2); eager so a cold Career.rollover() works (Bryce, decision A on #8453)
  "js/career/career.js",
  "js/career/season-cal.js",
  "js/career/badges.js",       // after season-cal: reads SeasonCal.REAL_2026 (call time)
  // reliability / damage / engineer / radio stack → LAZY_RACE_SESSION
  "js/physics/tyre-model.js",
  "js/physics/grip-steer.js",
  "js/physics/wheel-state.js", // opt-in torque-balanced κ / lockup / wheelspin (#1628); default OFF
  "js/physics/vehicle.js", // tick scratch bags; loads before player-forces.js
  "js/physics/player-forces.js", // human combined-slip / Fy / yaw integrate (carve-headroom A); uses GripSteer after muF
  "js/physics/ai-strategy.js", // tyre-wear pace + stint planner; called directly (AiStrategy.*)
  "js/physics/ai-start.js",   // AiStart: launch plan + lap-1 calm policy (game.js calls it directly)
  "js/physics/ai-band.js",   // gap catch-up vs scripted fixed pace (carve-headroom D) + the AI trail push/yield (#9279); before ai-drive
  "js/physics/ai-drive.js",
  "js/physics/ai-pace.js",   // AiPace: the AI-only vmax stages of updateCar (#7258)
  "js/physics/ai-corridor.js",
  "js/camera/offsets.js",
  "js/camera/flyby-sight.js",   // FlybySight: the flyby planner's (and frame-report's) sightline/occluder model
  "js/camera/flyby-clear.js",   // FlybyClear: solid props, roof lift, ground floor (before flyby-seq)
  "js/camera/flyby-panel.js",
  "js/garage/setup-tune.js",
  "js/race/setup-trial-session.js", // fresh solo trial sessions through normal race entry
  "js/garage/setup-presets.js",
  // setup-trials.js, setup-experiments.js, livery-design-editor.js and setup-sheet.js: LAZY_GARAGE_SETUP (#13680)
  "js/career/career-ui-boot.js", // CareerUI stub; #career body is LAZY_CAREER_UI
  "js/career/season-ui.js",
  "js/ui/flags.js",
  "js/ui/select-screen.js",
  "js/ui/loading-card.js",   // LoadingCard: pure fly budget, card geometry, grid graphic
  "js/ui/loading-screen.js",
  "js/ui/scroll-fade.js",
  "js/ui/css-zoom.js",
  "js/ui/ui-shape.js",       // UiShape: the one phone / screen-shape answer (scale, hud-layout, screen-placement, sheet-shape read it)
  "js/ui/scale.js",          // UiScale.env (HudEnv, #7924): sheet-shape's init reads it, so it loads first
  "js/ui/sheet-shape.js",
  "js/ui/layers.js",
  "js/ui/modal.js",
  "js/ui/menu-nav.js",
  "js/ui/aria-state.js",
  "js/ui/setting-row.js",
  "js/ui/editor-workspace.js",
  "js/ui/settings-search.js",
  "js/ui/settings-tabs.js",
  "js/ui/setting-deps.js",     // SettingDeps: declarative grey-out of settings another setting makes inert
  "js/ui/key-binds.js",
  "js/ui/settings-export.js",
  "js/physics/aero-zones.js",
  "js/fx/grade-tint.js",       // GradeTint: car-paint bases + hue/sat (game.js destructures it at eval)
  "js/fx/skidmarks.js",
  "js/fx/car-fx.js",           // CarFx.create(G, { skids }): plank sparks + AI lock-up marks (after skidmarks + particles)
  "js/race/storm.js",          // Storm: the weather above rain — lightning schedule, SC timings, rain/spray scale (pure; before race-control)
  "js/race/wind.js",           // Wind: per-race seeded wind + gusts on the race clock; head/tail drag, crosswind (game.js calls Wind.setLevel at eval)
  "js/race/race-control.js",
  "js/race/overtake-mode.js",
  "js/race/energy-plan.js",    // EnergyPlan: manual per-sector ERS policy (#1580); neutral = no effect
  "js/physics/drive-tune.js",  // DriveTune.create(): live PACE / steer / grip lets (game.js wires at eval)
  "js/race/lap-record.js",     // LapRecord.create(): time-trial record + sector bests (game.js wires at eval)
  "js/race/storm-flash.js",    // StormFlash.create(): in-frame lightning flash (after Storm; game.js wires at eval)
  "js/ui/captions.js",         // Captions: spotter/announcer strip + speaker table (announce-banner calls radioWho)
  "js/race/announce-banner.js", // AnnounceBanner.create(): radio card queue (game.js wires at eval)
  "js/race/light-tune-edit.js", // LightTuneEdit.set(): one lighting-slider write
  "js/race/pace-math.js",      // PaceMath.create(deps): vTop/vStd/aStd + X-mode/ERS/gearHi/rpmFor (game.js wires)
  "js/race/sporting-regs.js",  // pure 2026 SR rules (two compounds, SC passes, champ grid); game.js creates its pass watch at eval
  "js/overlay/feed.js",        // OverlayFeed: shared v1 frame schema + 2 s full-frame diff
  "js/race/broadcast.js",      // Broadcast: shared battle and shot policy for the live director, Rival Lock, overlay and replay
  "js/overlay/bridge.js",      // OverlayBridge: BroadcastChannel game ⇄ overlay.html (overlay.html loads it too)
  "js/overlay/publisher.js",   // OverlayPublisher: 4 Hz __apex sampler + #announce caption tap, only while an overlay listens
  "js/camera/director.js",     // Director.create(G): live TV director (CAM_MODES "tv"); reuses Broadcast pure cut policy
  "js/race/real-race-boot.js", // RealRace.create(G): the real-race boot stub (answers "no real race" until LAZY_REAL_RACE lands)
  // flying-start / start-lights / marshal-panels → LAZY_RACE_SESSION
  "js/race/rain-cells.js",     // RainCells: pure localized-rain maths (a drifting shower over a window of the lap; WeatherArc reads it)
  "js/race/weather-arc.js",
  "js/race/forecast.js",       // Forecast: pure timed + uncertain forecast off a weather arc (engineer speaks it; Forecast.current())
  "js/camera/photo-looks.js",  // PhotoLooks: transient photo grades (before photo-kit re-exports them)
  "js/camera/photo-kit.js",    // free-cam grids / DoF / bookmarks (before free-cam)
  "js/camera/free-cam.js",
  "js/camera/photo-cam.js",
  "js/camera/replay-buf.js",    // ReplayBuf.create(G): solo 20 s / 30 Hz instant-replay ring + pause scrub
  "js/camera/results-cam.js",   // ResultsCam.create(G): chequered cut, results orbit, highlights reel
  "js/lighting/tuner-boot.js", // LightingTunerDoor loads the panel on first use.
  "js/camera/cam-tuner-boot.js", // CamTunerPanel stub; panel body is LAZY_CAM_EDITOR
  "js/physics/brake-cue.js",
  // driving-cues.js is LAZY_AUDIO (SteerTuning and game.js already typeof-guard it).
  "js/input/steer-tuning.js",
  // thermal-drift.js (ThermalDrift, #2652) is LAZY_PERF; PerfGov.resyncDrift() arms it when the rig lands.
  "js/perf/governor.js",
  "js/perf/menu-teardown.js",
  "js/perf/menu-quit-tail.js",
  "js/perf/loop-health.js",
  "js/perf/render-rate.js",   // RenderRate: phones draw every 2nd rAF on a 100 Hz+ display (physics unchanged)
  "js/perf/spans.js",
  "js/perf/race-entry-profile.js",
  "js/perf/title-warm.js",       // TitleWarm: the race world's prep + program warm on an idle title, once per update on a phone (A·W50)
  "js/perf/quality-preset.js",
  "js/perf/renderer-picker.js",
  "js/render/shared/compatibility-recovery.js",
  "js/ui/dock-layout.js",
  "js/camera/cockpit-opts.js",
  "js/camera/cockpit-finishes.js",
  "js/camera/cockpit-preview.js",
  "js/camera/fov-mode.js",         // CamFov: shared speed-FOV curve (before feel.js forwards it)
  "js/camera/feel.js",
  "js/ui/driving-line-opts.js",
  "js/ui/cvd-palette.js",   // CvdPalette: semantic colours; AppearanceOpts.setCvdMode calls set()
  "js/ui/appearance-opts.js",
  "js/ui/a11y-opts.js",      // SETTINGS › ACCESSIBILITY (reduce motion row + focus + colourblind cues)
  "js/ui/hud-tyres.js",      // cold/ok/hot tyre temperature state for GameHud
  "js/ui/hud-damage.js",     // the DAMAGE chip on #hud-damage (paints Damage; display only)
  "js/ui/live-region.js",    // LiveRegion: the one writer of #announce-live (flag > penalty > save > radio > spotter > HUD queue)
  "js/ui/hud-skin.js",   // HudSkin: runtime team accent (skinAccent) — for GameHud
  "js/ui/hud-readouts.js",   // gap laps, ERS MJ/state, BB, blue flag, race DELTA trace, spoken HUD — for GameHud
  "js/ui/hud-relative.js",   // opt-in RELATIVE box: road neighbours ±2, gaps, laps up/down — for GameHud
  "js/ui/hud-rel-energy.js", // rival FULL/OK/LOW energy pip on RELATIVE rows (#13574)
  "js/ui/hud-strategy.js",   // opt-in STRATEGY panel: tyre laps, pit loss, next stop, undercut cue — for GameHud
  "js/camera/cam-groups.js", // CamGroups: ONBOARD / COCKPIT_LAYOUT camera tables (hud-layout + hud.js read at eval)
  "js/ui/hud-layout-pack.js", // HudLayoutPack: phone 150% dock packer (HudLayout destructures it at eval)
  "js/ui/hud-layout.js",     // per-element HUD move/size (profile x cockpit/other layouts); builds DISPLAY › HUD › MOVE & SIZE
  "js/ui/hud-elements.js",   // per-element HUD toggles (runtime checklist; body[data-hud-hide]); its rows derive from HudLayout.WIDGETS at eval
  "js/ui/title-layout.js",   // --tl-* tokens at eval (index.html painted the first answer); builds APPEARANCE › TITLE LAYOUT
  "js/ui/pause-opts.js",     // <html data-pause-*> at eval (index.html painted the first answer); APPEARANCE › PAUSE MENU + the QUIT/RESTART confirm
  "js/ui/screen-looks.js",   // <html data-look-*> + --look-* at eval; the per-screen APPEARANCE folds and the see-through PEEK
  "js/ui/post-fx-opts.js",   // PostFxOpts: GRAPHICS › AMBIENT OCCLUSION / GOD-RAYS (game.js reads them per frame)
  "js/perf/metrics-overlay.js", // GameMetrics: METRICS rows, keys, picks; the panel painter is LAZY_PERF (metrics-panel.js)
  "js/camera/cam-comfort.js", // touch/XR auto comfort preset (before mode-switch boots it)
  "js/camera/fov-fit.js",     // CamFovFit.fitFovY: HFOV cap (wide) + floor (portrait); pure
  "js/camera/vantage-ride.js", // VantageRide: smoothed ride height / grade / soft floor (before vantage)
  "js/camera/vantage.js",
  "js/camera/cam-picker.js",  // CamPicker: CAM button grid (before mode-switch create())
  "js/camera/mode-switch.js",
  // WebXR boot half: SETTINGS › VR rows (call-time; hidden unless caps.vr) and
  // the game.js façade (applyEyes / present no-op until LAZY_XR lands). The
  // session, rig, ENTER VR button and bootPick live in LAZY_XR — title never
  // names them, and a session without navigator.xr never fetches them.
  "js/xr/xr-opts.js",   // SETTINGS › VR rows; call-time GameStore / SettingRow
  "js/xr/xr-boot.js",
  "js/ui/hud-minimap.js",    // HudMinimap: the #minimap track map GameHud draws each HUD tick (#1656)
  "js/ui/hud-radio-lane.js", // HudRadioLane: the radio card's top slot, corner and dock lane GameHud places (#3261)
  "js/ui/hud-fit.js",     // HudFit: wide fit pass (GameHud.create calls HudFit.create)
  "js/ui/hud.js",
  "js/ui/results-story.js",
  "js/ui/results-boot.js", // GameResults stub; sheet body is LAZY_RESULTS_SHEET
  "js/race/quali-model.js",
  // share-card-data / -layout / -card are LAZY_RESULTS_SHEET (#5821 paid for its re-land with them)
  "js/race/daily-challenge.js",
  "js/ui/appearance-studio.js", // AppearanceStudio stub; body is LAZY_UI_PRESETS (#4978 row 5)
  "js/ui/home-world.js",
  "js/ui/photo-studio.js",      // PhotoStudio stub; body is LAZY_UI_PRESETS (#4978 row 5)
  "js/ui/experience.js",
  "js/ui/share-code.js", // ShareCode: APXS/APXL/APXD envelopes + #share= (player-a11y slice 4)
  "js/ui/title-menu.js",
  "js/ui/deep-link.js",  // DeepLink: manifest shortcut ?go= doors, clicked once the title is live
  "js/ui/title-flow.js", // TitleFlow: main-menu race, season, career and ghost entry
  "js/race/quali-net.js",
  "js/race/race-settings.js",
  "js/career/custom-team.js",
  // quali-sheet.js (QualiSheet, the #quali painter) is LAZY_RESULTS_SHEET; GameResults.create hands out its stub
  "js/ui/onboard.js",
  "js/physics/debris-draw.js",
  "js/physics/debris-world.js",
  "js/physics/incident-sim.js",
  "js/physics/contact-geometry.js", // oriented overlap, linear sweep, contact impulse (restitution + Coulomb friction)
  "js/physics/collide.js",   // car-car contact resolver (Collide.create(G, collideFx)), extracted from game.js
  "js/physics/wall-end-face.js", // pit-edge / run-off end face: hold s, scrub, keep x (WallEndFace.apply), #1623
  "js/physics/wall-clamp.js", // barrier / pit / gantry hard clamp + human writeback (WallClamp.apply), carve-headroom B
  // agentview* + apex.js are LAZY_AGENT — injected when tests / localhost /
  // ?apex=1 ask for __apex. Not on the player boot wall (PWA memory).
  // Multiplayer wire. Pure logic with no game dependency, so position only
  // has to satisfy "before whatever consumes it" — game.js, last as always.
  "js/race/car-fields.js", // CarFields.predeclare(car): the late-added car fields as `undefined` at spawn, so all cars share one hidden class (game.js makeCars)
  "js/car/field-lod.js",  // FieldLod: rival-car distance LOD table + selectors (wheels / flaps / flame / whole-car / shadow casters / mirror cap)
  "js/car/bounded-cache.js", // BoundedCache: LRU-bounded key→mesh cache with a disposer (put / clear), car-draw's mesh caches
  "js/car/car-draw.js",   // car mesh/atlas caches, decal queue, cockpit rig, planted wheels (CarDraw.create(G, deps)), extracted from game.js
  "js/render/shared/shadow-pass.js",   // sun / car / lamp shadow maps, snap caches, caster pools (ShadowPass.create(G, deps)), extracted from game.js
  "js/render/shared/mirror-pass.js",   // HUD rear-view mirror: second camera + rival poses, gfx.mirrorBegin/End (MirrorPass.create(G, deps))
  "js/ui/platform-session.js", // PlatformSession: platform, phone pairing and tab lifecycle wiring
  "js/ui/update-check.js",  // UpdateCheck: in-session version.json re-check + UPDATE READY chip (call-time; script-loader asks it)
  "js/ui/race-message-history.js",
  "js/ui/controller-profile-controls.js",
  "js/ui/condition-cue-controls.js",
  "js/ui/race-mix-controls.js",
  "js/game.js",
];

// Stylesheet <link> order in index.html.
const CSS = [
  "css/tokens.css", "css/components.css", "css/dialogs.css", "css/settings.css",
  "css/settings-controls.css", "css/dialog-platform.css", "css/save-health.css", "css/tuner.css",
  "css/title.css", "css/menus.css", "css/select.css", "css/race-setup.css",
  "css/carsetup.css", "css/hud.css", "css/hud-formats.css", "css/fonts-hud.css", "css/touch-button-colors.css", "css/touch-controls.css", "css/overlays.css",
  "css/loading.css", "css/responsive.css", "css/menu-destinations.css",
  "css/track-detail.css",   // link order == original style.css source order (cascade-preserving)
  "css/career.css",
  "css/data.css",
  "css/appearance-studio.css", "css/screen-arranger.css", "css/watch-transport.css", "css/career-experience.css",
  "css/garage-experience.css", "css/photo-studio.css", "css/experience.css", "css/paddock.css",
  "css/editor.css",         // the TRACK DESIGNER screen (td-*); deferred like data.css
  "css/cockpit-preview.css", "css/player-tools.css", "css/helmet-visor.css",
  "css/ghost-challenge.css",   // #13569 BEAT THIS GHOST card + results strip
];
// Title-critical sheets are also <link rel="preload">ed above the stylesheet
// block. Dialogs/settings load print→all without a competing high-priority
// preload (title LCP vs a fast SETTINGS tap: accept no FOUC on a warm cache /
// already-in-flight print sheet, not a second 79 KB of preload contention).
const CSS_PRELOAD = [
  "css/tokens.css", "css/components.css", "css/title.css", "css/menus.css",
  "css/responsive.css", "css/menu-destinations.css",
];
// Sheets that are NOT title-critical load print→all (media="print"
// onload="this.media='all'") so they do not hold LCP; the rest render-block.
// Title paints #overlay / #title / #menu-buttons (tokens, components, title,
// menus, responsive). Everything below is a [hidden] screen or dialog at
// first paint — defer it. Keep every deferred file as rel=stylesheet (sw.js
// essential-set). fonts-hud.css declares deferred Barlow and upright Titillium faces.
const CSS_DEFERRED = [
  "css/tuner.css", "css/carsetup.css", "css/hud.css", "css/hud-formats.css", "css/fonts-hud.css", "css/touch-button-colors.css", "css/touch-controls.css",
  "css/overlays.css", "css/loading.css",
  "css/track-detail.css", "css/career.css", "css/data.css", "css/editor.css",
  "css/appearance-studio.css", "css/screen-arranger.css", "css/watch-transport.css",
  "css/career-experience.css", "css/garage-experience.css",
  "css/photo-studio.css", "css/experience.css", "css/paddock.css", "css/cockpit-preview.css", "css/player-tools.css", "css/helmet-visor.css", "css/ghost-challenge.css",
  "css/dialogs.css", "css/settings.css", "css/settings-controls.css",
  "css/dialog-platform.css", "css/save-health.css", "css/select.css", "css/race-setup.css",
];
// ROUTE SHEETS (#5394 row 2): a CSS_DEFERRED sheet whose rules style only the screens named here. gen-shell writes the
// ids into the tag's data-route; the boot flipper skips such a tag, so it stays on print (out of the cascade) through
// the title intro, and LazyBundles flips it the first time one of these elements is shown (hidden removed or open set),
// or at the idle backstop. The ids come from a selector-to-element census of each sheet, plus every #id its selectors
// name mapped to its screen (PR #5714 body). Not here, on
// purpose: hud, touch-controls and overlays style title chips, pause settings, toasts and html vars; watch-transport's
// replay bar is a body-level node with body-class rules.
const CSS_ROUTE = {
  "css/career.css": ["career", "career-offers", "career-guide", "career-history", "quali", "results", "standings"],   // compact .res-row rules for every results/standings sheet
  "css/career-experience.css": ["career", "results", "ceremony-podium"],
  "css/garage-experience.css": ["carsetup", "customize"],
  "css/photo-studio.css": ["photo-studio"],
  "css/editor.css": ["trackdesigner"],
  "css/data.css": ["datahub", "track-detail", "trackdesigner", "results", "spotifypanel"],
};
// Hand comments gen-shell emits inside the index.html script block, keyed by
// the tag they sit before/after. Prose only — the tags themselves are FULL.
const SHELL_NOTES = {
  before: {
    "js/track/circuit-meta.js": "<!-- circuit meta (picker fields) — full defs hydrate via LAZY_CIRCUIT -->",
  },
  after: {
    "js/render/shared/glx-facade.js":
      "<!-- GLX, TLX and WGX implementations have no script tags. game.js injects\n" +
      "     only the selected backend, with GLX available as the lazy fallback. -->\n",
  },
};

// tools/carview.html <script> subset, in order (paths repo-relative; the file
// itself uses ../js/... since it is served from /tools/).
const CARVIEW = [
  "js/core/log.js",
  "js/core/dev-flags.js",
  "js/core/mat4.js",
  "js/render/shared/glx-facade.js",
  "js/render/glx/shaders/glsl-chunks.js",
  "js/render/glx/shaders/glsl-lit.js",
  "js/render/glx/shaders/glsl-sky.js",
  "js/render/glx/shaders/glsl-fx.js",
  "js/render/glx/shaders/glsl-post.js",
  "js/render/shared/light-budget.js",   // LightBudget: the one light-slot budget (glx MAX_LIGHTS, lamp-chunks CAP read it at eval)
  // LightKnobs is the TUNE_DEFS registry PostCommon.knob() reads its defaults
  // from. Without it EVERY post knob resolves to undefined — contrast, vignette,
  // the ACES curve, the lift/gamma/gain triples — and the studio rendered one
  // enormous white radial bloom instead of a car, at every rig and every
  // exposure. Pure data, no dependencies; loads before the post chain reading it.
  "js/lighting/knobs.js",
  "js/render/shared/post-common.js",    // PostCommon: lens-dirt canvas, keepNearest, HDR-grade test, sun-screen, knob defaults — shared by the three post chains
  "js/render/shared/canvas-css-size.js", // CanvasCssSize: cached canvas box + resize/orientation/observer invalidation for all backends
  "js/render/glx/post.js",
  "js/render/glx/shadow.js",
  "js/render/shared/lamp-chunks.js",
  "js/render/shared/frustum.js",
  "js/render/shared/inst-cells.js",  // InstCells: shared cell-set cull cache (GLX+WGX+TLX)
  "js/render/shared/vertex-pack.js",   // VertexPack: the ONE definition of how a world vertex channel is quantised — GLX's interleaved layout plus the snorm/half primitives WGX and TLX pack with
  "js/render/shared/chunk-bins.js",    // ChunkBins: the ONE centroid->cell binning of chunked meshes; its key is the cross-backend chunk identity (call-time read by the chunked builders)
  "js/render/glx/chunked.js",
  "js/render/glx/soft.js",   // GLXSoft: headless soft-present overlay (before glx.js)
  "js/perf/gfx-escalation.js",
  "js/render/glx/materials.js",   // GLXMaterials: baked material arrays (before glx.js)
  "js/render/glx/gpu-timer.js",   // GLXGpuTimer: disjoint timer query (before glx.js)
  "js/render/glx/texledger.js",   // GLXTexLedger: resident texture bytes behind texCensus (before glx.js)
  "js/render/shared/lod-select.js",   // LodSelect: the cell + px-band pick cullInstances calls (call time, #6547 step 6)
  "js/render/glx/glx.js",
  "js/data/teams.js",
  "js/car/parts.js",
  "js/car/helmets.js",
  "js/car/car-geometry.js",
  "js/car/car-wheels.js",
  "js/car/car-material-shade.js",
  "js/car/car-materials.js",
  "js/car/car-shade.js",
  "js/car/car-body-geom.js",
  "js/car/car3d.js",
  "js/car/liveries.js",
  "js/car/crest-paths.js",
  "js/car/livery-design.js",
  "js/car/livery-graphics.js",
  "js/car/livery-stations.js",
  "js/car/crest-draw.js",
  "js/car/liverytex.js",
  "js/physics/consts.js",
  "js/car/cockpit-rig.js",
  "js/car/car-mesh.js",
  "js/camera/cockpit-preview.js",
];

// verify-track.cjs / track-foundation Node-VM subset, in order.
// "@circuits" expands to CIRCUITS in page order (gen-shell.mjs), NOT readdir
// order: build-worker.js matches Tracks.LIST[idx] and throws "worker track list
// differs" on a mismatch, so the order is load-bearing (pinned by a unit test).
const TRACK_VM = [
  "js/core/log.js",
  "js/core/dev-flags.js",
  // mat4.js is not matrix math for the VM's sake — it is the home of the shared
  // scalar helpers (M4.clamp/lerp/wrapDelta), which js/track/ binds at eval.
  // Leaving it out is how the track engine ended up with four private lerps.
  "js/core/mat4.js",
  "js/render/shared/mesh-detail-subdivide.js", // MeshDetailSubdivide: eval-time input of mesh-detail.js
  "js/render/shared/mesh-detail.js", // MeshDetail for the build worker and Node VM builds
  "js/track/core/geom.js",
  "js/track/core/pit.js",
  "js/track/scenery/data.js",
  "js/track/core/space.js",
  "js/track/core/surface.js",
  "js/track/scenery/geo-buffers.js", // TrackGeoBuffers: buffers + typedRibbon, immediately before models.js (#7927 m3a)
  "js/track/scenery/models.js",
  "js/track/scenery/graph.js",
  "js/track/scenery/themes.js",
  "js/track/scenery/landmark-kit.js",
  "js/track/scenery/circuit-kit.js",
  "js/track/core/spline.js",
  "js/track/core/line.js",
  "js/track/core/mesh.js",
  "js/track/core/hidden-faces.js",
  "js/track/core/terrain-query.js", // TrackTerrainQuery: terrainY + propTop/instTop, called by Tracks.build (#7927)
  "js/track/core/build-run.js", // TrackBuildRun: build / buildPaced / building, created by Tracks on the first build (#7927)
  "js/track/core/start-line.js", // TrackStartLine: the gate + start-line decal, called by Tracks.buildSteps (#7927)
  "js/track/core/pit-mesh.js", // TrackPitMesh: grid + pit paint, called through TrackMesh's forwarders (#9574)
  "js/track/core/def.js",   // TrackDef: raw def → LIST entry (palettes, realPoints, fromRaw) and circuitRegistry; tracks.js reads it at eval
  "js/track/scenery/landforms.js",
  "js/track/scenery/nature.js",
  "js/track/scenery/stands.js",
  "js/track/scenery/structures.js",
  "js/track/scenery/facade.js",
  "js/track/scenery/city.js",
  "js/track/scenery/identity.js",
  "js/track/scenery/pit-bays.js", // SceneryPitBays: garage-bay mesh cache; SceneryPits reads it at eval (#7927 m3c)
  "js/track/scenery/pits.js",
  "js/track/scenery/venue.js",
  "js/track/scenery/guards.js",
  "js/track/scenery/api-wrap.js",
  "js/track/scenery/region.js",
  "js/track/scenery/detail.js",
  "js/track/scenery/cell-grid.js", // SceneryCellGrid: the mass/barrier XZ hash build-props reads at call time (#9285 m1)
  "js/track/scenery/lamps.js", // SceneryLamps: the lamp registries and mast fill build-props reads at call time (#9285 m3)
  "js/track/scenery/festive-lights.js", // SceneryFestive: the festive bulb strings build-props hangs after the pit complex (#15115)
  "js/track/scenery/water.js", // SceneryWater: the water block build-props reads at call time (#9285 m2)
  "js/track/scenery/baked-models.js", // SceneryBakedModels: bakedModel / flushModels build-props creates per build (#9573 m1)
  "js/track/scenery/ad-graphics.js", // SceneryAds: sponsor wordmarks on walls and boards, created by build-props per build (#15313)
  "js/track/scenery/build-props.js",
  // The garages ARE the setup screen's bay (GarageScene.buildStatic), placed by
  // js/track/scenery/pits.js at build time; the row is Teams.LIST's. Both load
  // here so a VM build ships the same complex the browser does.
  "js/data/teams.js",
  "js/garage/experience.js",
  "js/garage/scene-prims.js",
  "js/garage/scene-equipment.js",
  "js/garage/scene-live.js",
  "js/garage/scene-dress.js",
  "js/garage/crew-draw.js",
  "js/garage/crew-motion.js",
  "js/garage/crew-service.js",
  "js/garage/crew-choreo.js",
  "js/garage/scene-crew.js",
  "js/garage/scene.js",
  "@circuits",
  "js/track/circuit-elevations.js",
  "js/track/tracks.js",
];

// Eval-time dependencies: [before, after]. Each pair must be ordered in FULL.
const HARD_EDGES = [
  ["js/perf/gfx-escalation.js", "js/render/gfx.js"],
  ["js/data/teams.js", "js/career/team-identity.js"],
  ["js/career/team-identity.js", "js/career/save-migrate.js"],
  ["js/garage/setup-tune.js", "js/garage/setup-presets.js"],
  ["js/garage/surface-inspection.js", "js/garage/setup-camera.js"],
  ["js/ui/settings-search.js", "js/ui/settings-tabs.js"],
  ["js/input/controller-profiles.js", "js/input/input.js"],
  ["js/core/store.js", "js/career/restore-points.js"],
  ["js/career/save-migrate.js", "js/career/restore-points.js"],
  ["js/ui/loading-card.js", "js/ui/loading-screen.js"], // LoadingScreen destructures LoadingCard at eval
  ["js/core/scopes.js", "js/game.js"],   // game.js calls Scopes.register at eval time
  ["js/core/script-loader.js", "js/game.js"],
  ["js/core/menu-sheet-gate.js", "js/game.js"],
  ["js/core/menu-sheet-gate.js", "js/garage/prebuild.js"],
  ["js/core/menu-sheet-gate.js", "js/core/lazy-bundles.js"],
  ["js/core/lazy-bundles.js", "js/game.js"],
  ["js/core/wake-lock.js", "js/game.js"],
  ["js/race/session-stub.js", "js/game.js"], // stub globals before game.js create() wires
  ["js/render/renderer-boot.js", "js/game.js"],
  ["js/ui/platform-session.js", "js/game.js"],
  ["js/car/car-geometry.js", "js/car/car3d.js"],
  ["js/car/car-wheels.js", "js/car/car3d.js"],
  ["js/car/car-material-shade.js", "js/car/car-materials.js"],
  ["js/car/car-materials.js", "js/car/car-body-geom.js"],
  ["js/car/car-materials.js", "js/car/car3d.js"],
  ["js/car/car-geometry.js", "js/car/car-body-geom.js"],
  ["js/car/car-body-geom.js", "js/car/car3d.js"],
  ["js/car/livery-design.js", "js/car/liverytex.js"],
  ["js/car/livery-graphics.js", "js/car/liverytex.js"],
  ["js/input/bindings.js", "js/input/input.js"],
  ["js/input/pad-menu.js", "js/input/input.js"],
  ["js/input/haptics.js", "js/input/input.js"],
  ["js/ui/visual-shift-cues.js", "js/input/input.js"],
  ["js/core/store.js", "js/ui/visual-shift-cues.js"],
  ["js/input/pedal-travel.js", "js/input/hold-buttons.js"],
  ["js/input/hold-buttons.js", "js/input/input.js"],
  // js/audio's intra-directory pairs moved to LAZY_AUDIO_EDGES when the
  // engine/panel stack left FULL (HARD_EDGES needs both ends in FULL).
  ["js/audio/stub.js", "js/game.js"],   // game.js calls AudioPanel/RadioVoice/Announcer/RivalAudio/CarSfx at eval
  ["js/audio/stub.js", "js/input/steer-tuning.js"], // SteerTuning.create calls DrivingCues.create when present
  ["js/car/car-shade.js", "js/car/car-body-geom.js"],
  ["js/car/car-shade.js", "js/car/car3d.js"],
  ["js/core/store.js", "js/ui/appearance-studio.js"],
  ["js/ui/appearance-studio.js", "js/game.js"],
  ["js/ui/photo-studio.js", "js/game.js"],
  ["js/ui/experience.js", "js/game.js"],
  // js/net's six intra-directory pairs moved to LAZY_NET_EDGES when the
  // multiplayer stack left FULL: a HARD_EDGES pair must have BOTH ends in FULL
  // to be orderable by tag position.
  ["js/core/mat4.js", "js/render/shared/driving-line.js"],           // binds M4.clamp at eval
  // Reads the stored palette / opacity into DrivingLine AT EVAL, so the first
  // frame cannot draw a default the player did not choose.
  ["js/render/shared/driving-line.js", "js/ui/driving-line-opts.js"],
  ["js/core/store.js", "js/ui/driving-line-opts.js"],
  ["js/core/store.js", "js/ui/cvd-palette.js"],       // reads apex26.cvdMode at eval
  ["js/ui/cvd-palette.js", "js/ui/appearance-opts.js"], // setCvdMode / applyReadability call CvdPalette.set
  ["js/core/store.js", "js/ui/appearance-opts.js"],
  ["js/ui/setting-row.js", "js/ui/appearance-opts.js"],
  ["js/core/store.js", "js/ui/a11y-opts.js"],
  ["js/ui/setting-row.js", "js/ui/a11y-opts.js"],
  ["js/ui/title-fx.js", "js/ui/a11y-opts.js"],   // wires REDUCE MOTION through TitleFx.choice/setChoice
  ["js/core/store.js", "js/ui/hud-elements.js"],
  ["js/ui/hud-layout-pack.js", "js/ui/hud-layout.js"], // HudLayout re-exports PACK_AIR / packPhoneRects at eval
  ["js/ui/hud-layout.js", "js/ui/hud-elements.js"], // ELEMENTS derives from HudLayout.WIDGETS at eval (#7924 m6)
  ["js/core/script-loader.js", "js/ui/hud-layout.js"], // saved HUD colors request their policy at eval
  ["js/core/store.js", "js/ui/hud-layout.js"],    // binds GameStore.store and applies the layout at eval
  ["js/ui/setting-row.js", "js/ui/hud-layout.js"], // builds the HUD editor when the document is already ready
  ["js/camera/cam-groups.js", "js/ui/hud-layout.js"], // camSet reads CamGroups.COCKPIT_LAYOUT at eval
  ["js/ui/hud-fit.js", "js/ui/hud.js"],        // GameHud.create calls HudFit.create
  ["js/camera/cam-groups.js", "js/ui/hud.js"],      // ONBOARD_IDS = CamGroups.ONBOARD at eval
  ["js/ui/hud-tyres.js", "js/ui/hud.js"],
  ["js/ui/hud-skin.js", "js/ui/hud.js"],            // updateHud calls HudSkin.skinAccent (call time; ordered with its peers)
  ["js/ui/hud-minimap.js", "js/ui/hud.js"],      // GameHud.create (game.js eval) builds its HudMinimap
  ["js/ui/hud-radio-lane.js", "js/ui/hud.js"],   // GameHud.create (game.js eval) builds its HudRadioLane
  ["js/ui/hud-readouts.js", "js/ui/hud.js"],      // GameHud.create (game.js eval) builds its lapTrace / speaker
  // js/data/hub.js (LAZY_DATA) binds Dom.el at eval too; dom.js is FULL, so the order holds without an edge.
  ["js/ui/dom.js", "js/career/season-ui.js"],    // season-ui binds Dom.el at eval
  ["js/perf/quality-preset.js", "js/ui/post-fx-opts.js"],   // iPhone AO default is read at eval
  ["js/core/store.js", "js/ui/post-fx-opts.js"],   // binds GameStore.store at eval
  ["js/core/i18n-pseudo.js", "js/core/i18n.js"],
  ["js/core/store.js", "js/core/i18n.js"],
  ["js/core/i18n.js", "js/core/dom-apply.js"],
  ["js/core/store.js", "js/ui/title-fx.js"],      // binds GameStore.store and applies data-motion at eval
  ["js/core/store.js", "js/ui/title-layout.js"],  // binds GameStore.store and applies the title layout at eval
  ["js/core/store.js", "js/ui/pause-opts.js"],    // binds GameStore.store and applies data-pause-* at eval
  ["js/core/store.js", "js/ui/screen-looks.js"],  // binds GameStore.store and applies data-look-* at eval
  ["js/core/store.js", "js/career/badges.js"],    // binds GameStore.store at eval
  // M4 is also the home of the shared scalar helpers (clamp/lerp/wrapDelta) and
  // every consumer ALIASES them at eval (`const clamp = M4.clamp;`). mat4.js is
  // the 2nd tag so the order is never in doubt, but these are real eval-time
  // edges and the list is what records them; the toposort check derives the rest.
  ["js/core/mat4.js", "js/game.js"],
  ["js/core/mat4.js", "js/car/input-ghost.js"],                 // aliases M4.clamp at eval
  ["js/core/mat4.js", "js/data/teams.js"],           // binds M4.isObj at eval (#7878)
  ["js/core/mat4.js", "js/ui/settings-export.js"],   // binds M4.isObj at eval (#7878)
  ["js/core/mat4.js", "js/ui/appearance-studio.js"], // binds M4.isObj at eval (#7878)
  ["js/core/mat4.js", "js/race/daily-challenge.js"], // binds M4.isObj at eval (#7878)
  ["js/core/mat4.js", "js/camera/photo-kit.js"],  // PhotoKit aliases M4.clamp at eval
  ["js/core/mat4.js", "js/camera/fov-mode.js"],   // CamFov aliases M4.clamp at eval
  ["js/core/mat4.js", "js/camera/free-cam.js"],   // FreeCam aliases M4.clamp at eval
  ["js/race/car-fields.js", "js/game.js"],                 // game.js wraps its pooled AI/scratch literals in CarFields.warmDoubles at eval
  ["js/core/mat4.js", "js/track/core/spline.js"],
  ["js/core/mat4.js", "js/track/core/line.js"],                    // TrackLine aliases M4.clamp/lerp at eval
  // ["js/core/mat4.js", "js/track/scenery/structures.js"] was here. structures.js
  // is LAZY_TRACK_BUILD now (ensureScenery); mat4.js is already FULL before any
  // inject, same construction-time guarantee as the LAZY_DATA telemetry note.
  // ["js/core/mat4.js", "js/data/telemetry.js"] was here. telemetry.js is LAZY_DATA
  // now, so the pair crosses rosters and HARD_EDGES cannot order it. The
  // dependency is real and satisfied by CONSTRUCTION rather than by position:
  // mat4.js is the 2nd tag in FULL and the data bundle is injected from a menu
  // click, long after every tag has evaluated.
  // LiveryTex and LightKnobs read the stable GLX mobile tier at evaluation.
  ["js/render/shared/glx-facade.js", "js/car/liverytex.js"],
  ["js/render/shared/glx-facade.js", "js/lighting/knobs.js"],
  // session.js decodes off the same channel as snapshot.js and shares its ONE
  // toView(); the two hand-rolled copies had already diverged over how a
  // DataView argument is handled, which is exactly the bug a shared helper
  // prevents. Call-time, not eval-time, but a session with no NetSnapshot
  // silently drops every state packet rather than throwing — so pin the order.
  // handshake.js calls NetSdp.packChecked/unpack whenever it builds or reads
  // an invite code. Call-time, but a handshake with no NetSdp throws inside
  // the click handler that generates the invite — the one place an error is
  // least visible.
  // lobby.js draws the invite QR through NetQr the moment an invite exists.
  // lobby.js calls NetRendezvous the moment a room-code button is wired.
  // rendezvous.js calls NetNostr whenever no private relay is configured,
  // which is the DEFAULT path — room codes work with nothing deployed.
  // lobby.js creates a NetScan the moment a SCAN button is wired.
  ["js/render/shared/light-budget.js", "js/render/shared/lamp-chunks.js"], // lamp-chunks binds LightBudget.CHUNK at eval
  // GLX subsystem / InstCells edges live in DEFERRED_EDGES — glx.js left FULL.
  ["js/track/core/geom.js", "js/garage/scene-prims.js"],    // the bay's primitives read TrackGeom.MAT at eval for their per-vertex material ids
  ["js/track/core/pit.js", "js/garage/scene-prims.js"],     // the bay's dimensions ARE TrackPit.BAY, read at eval
  ["js/garage/scene-prims.js", "js/garage/scene-equipment.js"],   // the pit equipment destructures GaragePrims at eval
  ["js/garage/scene-prims.js", "js/garage/scene-live.js"],        // the live atlas destructures GaragePrims at eval
  ["js/garage/scene-equipment.js", "js/garage/scene-live.js"],    // ...and GarageEquipment (the timing-screen housing's anchor)
  ["js/garage/scene-prims.js", "js/garage/scene-dress.js"],       // the team dress destructures GaragePrims at eval
  ["js/garage/scene-dress.js", "js/garage/scene.js"],             // the bay destructures GarageDress at eval
  ["js/garage/scene-prims.js", "js/garage/scene.js"],             // the bay destructures GaragePrims at eval
  ["js/garage/scene-equipment.js", "js/garage/scene.js"],         // ...GarageEquipment (the fan and screen anchors)
  ["js/garage/scene-live.js", "js/garage/scene.js"],              // ...and GarageLive (the atlas size and painters)
  ["js/garage/crew-draw.js", "js/garage/crew-motion.js"],   // binds GarageCrewDraw.acc at eval
  ["js/garage/crew-draw.js", "js/garage/crew-service.js"],  // binds GarageCrewDraw.acc/ease/place at eval
  ["js/garage/crew-draw.js", "js/garage/crew-choreo.js"],   // binds GarageCrewDraw.acc/place/mul at eval
  ["js/garage/crew-draw.js", "js/garage/arrival.js"],       // binds GarageCrewDraw.ease at eval
  ["js/garage/scene-prims.js", "js/garage/crew-motion.js"],
  ["js/garage/crew-motion.js", "js/garage/scene-crew.js"],
  ["js/garage/scene-prims.js", "js/garage/crew-service.js"],
  ["js/garage/crew-service.js", "js/garage/scene-crew.js"],
  ["js/garage/scene-prims.js", "js/garage/crew-choreo.js"],      // the choreography's props destructure GaragePrims at eval
  ["js/garage/scene-prims.js", "js/garage/scene-crew.js"],        // the crew destructures GaragePrims at eval
  // The garage preview camera eases its flaps at the car's own X_OPEN_RATE /
  // X_CLOSE_RATE, destructured off PhysicsConsts at EVAL time exactly as
  // js/game.js destructures the rest of them.
  ["js/physics/consts.js", "js/garage/setup-camera.js"],
  ["js/physics/consts.js", "js/physics/ai-drive.js"],   // AiDrive reads PhysicsConsts.AI_WING_GRIP at eval
  ["js/track/core/geom.js", "js/track/tracks.js"],               // tracks destructures TrackGeom at eval
  ["js/track/core/spline.js", "js/track/tracks.js"],             // tracks destructures TrackSpline at eval
  ["js/track/core/geom.js", "js/track/core/mesh.js"],                 // mesh destructures TrackGeom at eval
  ["js/track/core/surface.js", "js/track/tracks.js"],                 // tracks destructures TrackSurface's banking trio at eval (#9330)
  ["js/track/core/mesh.js", "js/track/tracks.js"],               // tracks destructures TrackMesh at eval
  ["js/track/core/geom.js", "js/track/core/def.js"],             // def destructures TrackGeom.norm at eval (palettes)
  ["js/track/core/def.js", "js/track/tracks.js"],                // tracks calls TrackDef.circuitRegistry at eval (LIST = DEFS.map(fromRaw))
  // build-props / kits / nature band → LAZY_TRACK_BUILD_EDGES (left FULL).
  // Tracks.build reads TrackBuildProps / TrackHiddenFaces / TrackModels at
  // CALL time after ensureScenery; no eval-time HARD_EDGE to tracks.js.
  ["js/track/core/space.js", "js/track/core/surface.js"],
  ["js/track/tracks.js", "js/ui/track-maps.js"],               // maps calls Tracks.buildCenterline
  // js/data's own eval-time edges moved to LAZY_DATA_EDGES when the hub left
  // FULL — HARD_EDGES pairs must both be IN FULL to be orderable.
  ["js/physics/consts.js", "js/ui/hud.js"], // hud destructures IDLE_RPM/MAX_RPM at eval
  ["js/camera/mode-switch.js", "js/game.js"],       // game.js destructures CamModes.CAM_MODES at eval
  ["js/race/broadcast.js", "js/camera/director.js"], // live director reads Broadcast's shot policy at eval
  ["js/camera/director.js", "js/game.js"],          // game.js calls Director.create(G) at eval time
  ["js/camera/replay-buf.js", "js/game.js"],         // game.js calls ReplayBuf.create(G) at eval time
  ["js/camera/results-cam.js", "js/game.js"],        // game.js calls ResultsCam.create(G) at eval time
  ["js/garage/prebuild.js", "js/game.js"],           // game.js calls GaragePrebuild.create(G) at eval time
  ["js/data/teams.js", "js/game.js"],            // game.js destructures Teams (DEFAULT_CUSTOM, TIER_V) at eval
  ["js/physics/consts.js", "js/game.js"],  // game.js destructures PhysicsConsts at eval
  ["js/physics/consts.js", "js/race/pace-math.js"], // PaceMath reads X_*/DRAIN_*/REGEN_*/OT_TIME_*/GEAR_* at create
  ["js/core/mat4.js", "js/race/pace-math.js"],      // PaceMath aliases M4.clamp / M4.lerp at eval
  ["js/fx/grade-tint.js", "js/game.js"],         // game.js destructures GradeTint at eval
  ["js/physics/drive-tune.js", "js/game.js"],    // game.js calls DriveTune.create() at eval
  ["js/race/lap-record.js", "js/game.js"],       // game.js calls LapRecord.create() at eval
  ["js/race/storm.js", "js/race/storm-flash.js"], // StormFlash.step calls Storm.strikeIn
  ["js/race/storm-flash.js", "js/game.js"],      // game.js calls StormFlash.create() at eval
  ["js/race/announce-banner.js", "js/game.js"],  // game.js calls AnnounceBanner.create() at eval
  ["js/race/pace-math.js", "js/game.js"],           // game.js calls PaceMath.create(deps) at eval
  ["js/physics/consts.js", "js/physics/body-attitude.js"], // LAT_MAX read at eval
  ["js/data/teams.js", "js/career/save-migrate.js"], // remapPoints reads Teams (call time; keep ordered)
  // regulations / ai-dev / experience are LAZY_CAREER (after FULL): parts, teams and mat4 precede them by construction;
  // career.js reads them only at call time, behind typeof guards (rollover runs after ensureCareerBody).
  ["js/career/save-migrate.js", "js/core/save-schema-registry.js"],
  ["js/core/save-schema-registry.js", "js/core/store.js"],
  ["js/career/save-migrate.js", "js/core/store.js"],
  ["js/data/teams.js", "js/core/store.js"],      // seasonDriverId callers (call time, but keep ordered)
  // liverytex kicks off loadLogos(Teams.LIST ids) at EVAL time — it used to
  // carry its own copy of the roster (a SHORT table that had drifted), and
  // reading the real one makes the order load-bearing rather than tidy.
  ["js/data/teams.js", "js/car/liverytex.js"],
  // crestTraced reads CrestPaths at DRAW time, not eval time, so this is not
  // strictly a hard edge — but a mark that silently falls back to the generic
  // monogram because a tag moved is exactly the kind of quiet regression the
  // load-order guard exists to prevent.
  ["js/car/crest-paths.js", "js/car/liverytex.js"],
  ["js/car/crest-draw.js", "js/car/liverytex.js"],   // liverytex destructures LiveryCrests.create(...) at eval
  ["js/car/cockpit-rig.js", "js/car/car-mesh.js"], // CarMesh return reads CockpitRig at eval
  ["js/core/store.js", "js/camera/offsets.js"],  // cam-tune destructures GameStore at eval
  ["js/core/store.js", "js/career/career.js"],    // career destructures GameStore at eval
  ["js/core/store.js", "js/career/season-cal.js"], // season-cal destructures GameStore at eval
  ["js/core/store.js", "js/garage/setup-tune.js"],  // the setup sheet destructures GameStore at eval
  ["js/physics/consts.js", "js/garage/setup-tune.js"],  // …and reads PhysicsConsts.BB_REF at eval
  ["js/career/season-cal.js", "js/career/season-ui.js"], // the screen reads the season rules
  ["js/career/season-ui.js", "js/game.js"],      // game.js calls SeasonUI.create(G) at eval
  ["js/career/career-planning.js", "js/career/career.js"], // save protection runs during Career evaluation
  ["js/career/career-market.js", "js/career/career.js"], // Career builds its market (CareerMarket.create) at eval
  ["js/car/parts.js", "js/career/career.js"],     // Career.start seeds owned/fitted from Parts (call time, keep ordered)
  ["js/data/driver-ratings.js", "js/game.js"],   // makeCars reads DriverRatings for every car's skill
  ["js/career/career.js", "js/race/quali-model.js"],    // quali reads Career.rnd/devFor for its spread
  ["js/physics/aero-zones.js", "js/game.js"],      // game.js calls AeroZones.create(G) at eval time
  ["js/fx/skidmarks.js", "js/game.js"],      // game.js calls SkidMarks.create() at eval time
  ["js/fx/car-fx.js", "js/game.js"],         // game.js calls CarFx.create(G, { skids }) at eval time
  ["js/render/shared/mirror-pass.js", "js/game.js"],   // game.js calls MirrorPass.create(G, deps) at eval time
  ["js/race/race-control.js", "js/game.js"],   // game.js calls RaceControl.create(G) at eval time
  ["js/race/sporting-regs.js", "js/game.js"],  // game.js calls SportingRegs.createPassWatch() at eval time
  ["js/core/mat4.js", "js/race/real-race-boot.js"],   // the RealRace stub binds M4.clamp at eval
  ["js/core/hash32.js", "js/race/storm.js"],    // Storm.h01 finalises with Hash32.mix
  ["js/core/hash32.js", "js/race/wind.js"],     // Wind.h01 finalises with Hash32.mix
  ["js/race/rain-cells.js", "js/race/forecast.js"], // Forecast.h01 is RainCells.h01 (the former WxHash.fnv01)
  ["js/race/session-phys.js", "js/race/setup-trial-session.js"], // the trial binds the physics keys and snapshot comparison at eval
  ["js/race/real-race-boot.js", "js/game.js"],      // game.js calls RealRace.create(G) at eval time (the stub)
  ["js/race/session-entry.js", "js/game.js"], // game.js creates the shared start/quali entry coordinator
  ["js/race/race-control.js", "js/physics/incident-sim.js"], // takeover line crossings share RaceControl semantics
  ["js/race/weather-arc.js", "js/game.js"],    // game.js calls WeatherArc.create(G, deps) at eval time
  // start-lights / marshal-panels → LAZY_RACE_SESSION (ensureRaceSession before startRace)
  ["js/race/daily-challenge.js", "js/game.js"],   // game.js calls DailyChallenge.create(G) at eval time
  ["js/ui/title-menu.js", "js/game.js"],          // game.js calls TitleMenu.create(G) at eval time
  ["js/ui/title-flow.js", "js/game.js"],          // game.js calls TitleFlow.create(G) at eval time
  ["js/race/quali-net.js", "js/game.js"],         // game.js calls QualiNet.create(hooks) after quali wiring
  ["js/race/race-settings.js", "js/game.js"],      // game.js calls RaceSettings.create(G, deps) after quali wiring
  ["js/car/custom-liveries.js", "js/game.js"],    // game.js calls CustomLiveries.create({ store }) at eval time
  ["js/car/liveries.js", "js/car/custom-liveries.js"], // resolve/getLiveries read Liveries at call time; keep ordered
  ["js/data/teams.js", "js/career/custom-team.js"], // DEFAULT_CUSTOM + Teams.LIST
  ["js/career/custom-team.js", "js/game.js"],      // game.js calls CustomTeam.create(hooks) after Menus
  // The track designer's boot half: presets read the ATM/COL packs at eval; the
  // registry binds the store, the engine and the factory at eval and appends the
  // stored customs to Tracks.LIST before game.js reads the saved trackId.
  ["js/track/scenery/data.js", "js/editor/track-themes.js"],
  ["js/core/store.js", "js/editor/custom-tracks.js"],
  ["js/core/hash32.js", "js/editor/custom-tracks.js"],
  ["js/track/tracks.js", "js/editor/custom-tracks.js"],
  ["js/track/core/def.js", "js/editor/custom-tracks.js"],
  ["js/editor/track-themes.js", "js/editor/custom-tracks.js"],
  ["js/editor/props.js", "js/editor/custom-tracks.js"],           // sanitize/canonical props at eval
  ["js/editor/custom-tracks.js", "js/game.js"],    // game.js calls CustomTracks.create(G, { load }) after the DATA door
  ["js/lighting/knobs.js", "js/lighting/track-lights.js"],  // track-lights destructures LightKnobs.LT at eval
  ["js/lighting/knobs.js", "js/lighting/frame-lights.js"],  // frame-lights destructures LightKnobs.LT at eval
  ["js/lighting/knobs.js", "js/lighting/lighting.js"],      // the LightTune façade re-exports TUNE_DEFS/LT at eval
  ["js/lighting/track-lights.js", "js/lighting/lighting.js"],        // …and buildTrackLights/lampStrideNodes
  ["js/lighting/frame-lights.js", "js/lighting/lighting.js"],        // …and setFrameLights/appendCarTailLights
  ["js/lighting/lighting.js", "js/lighting/profiles.js"],  // light-store destructures LightTune's TUNE_DEFS/LT inside create()
  ["js/lighting/profiles.js", "js/game.js"],    // game.js calls LightStore.create(G) at eval time
  ["js/ui/scale.js", "js/game.js"],      // game.js calls UiScale.create(G) at eval time
  ["js/ui/dock-layout.js", "js/game.js"], // game.js calls DockLayout.create(G) at eval time
  ["js/ui/setting-row.js", "js/game.js"],  // game.js wires the Settings rows (SettingRow.wire) at eval time, UiScale.create's RESOLUTION row included (scale.js loads before setting-row since HudEnv, #7924: it reads SettingRow only inside create)
  ["js/ui/onboard.js", "js/game.js"],    // game.js calls Onboard.create(G) at eval time
  // reliability → LAZY_RACE_SESSION (Career/Parts are FULL; call-time reads OK after ensure)
  ["js/core/mat4.js", "js/physics/ai-strategy.js"],     // AiStrategy binds M4.clamp at eval
  ["js/physics/tyre-model.js", "js/physics/ai-strategy.js"], // AiStrategy reads FUEL_LOAD/DROP_LIN/DROP_CLIFF/MIN_LIFE_LAPS at eval (#7896)
  ["js/physics/ai-strategy.js", "js/physics/ai-drive.js"], // AiDrive binds AiStrategy.bindTraits(traits) at eval; callers use AiStrategy.* directly
  ["js/core/mat4.js", "js/physics/ai-drive.js"],         // AiDrive binds M4.clamp/lerp at eval
  ["js/core/mat4.js", "js/physics/ai-start.js"],         // AiStart binds M4.clamp/lerp at eval
  ["js/physics/ai-start.js", "js/physics/ai-drive.js"],  // AiDrive destructures AiStart at eval
  ["js/core/mat4.js", "js/physics/ai-band.js"],          // AiBand binds M4.clamp/lerp at eval (#9279)
  ["js/physics/ai-band.js", "js/physics/ai-drive.js"],   // AiDrive destructures the AiBand trail push/yield at eval (#9279)
  ["js/core/mat4.js", "js/physics/tyre-model.js"],       // TyreModel binds M4.clamp at eval
  ["js/physics/consts.js", "js/physics/tyre-model.js"],  // …and reads PhysicsConsts.BB_REF at eval
  ["js/physics/tyre-model.js", "js/game.js"],            // game.js validates the stored TYRE WEAR level at eval
  ["js/race/wind.js", "js/game.js"],                     // game.js calls Wind.setLevel at eval
  ["js/core/mat4.js", "js/physics/grip-steer.js"],       // GripSteer binds M4.clamp/lerp/smoothEdge at eval
  ["js/physics/consts.js", "js/physics/grip-steer.js"],  // …and PhysicsConsts.SLIP_VX_FLOOR (#7894)
  ["js/physics/consts.js", "js/physics/brake-cue.js"],   // FIXED_DT's one home, read at eval (#7894)
  ["js/physics/consts.js", "js/physics/debris-world.js"],
  ["js/physics/consts.js", "js/physics/incident-sim.js"],
  ["js/physics/consts.js", "js/physics/collide.js"],
  ["js/physics/consts.js", "js/physics/wall-end-face.js"],
  ["js/physics/grip-steer.js", "js/physics/player-forces.js"], // PlayerForces.step caps via GripSteer.forPlayer
  ["js/physics/vehicle.js", "js/physics/player-forces.js"], // PlayerForces.step writes Vehicle.grip / Vehicle.wheel
  ["js/core/mat4.js", "js/physics/wheel-state.js"],      // WheelState binds M4.clamp at eval
  ["js/physics/tyre-model.js", "js/physics/wheel-state.js"], // lateralCurve for combined-slip force shape
  ["js/physics/wheel-state.js", "js/physics/player-forces.js"], // opt-in κ path after slip angles
  ["js/core/mat4.js", "js/physics/player-forces.js"],    // PlayerForces binds M4.clamp at eval
  ["js/physics/consts.js", "js/physics/player-forces.js"], // …and reads PhysicsConsts at eval
  ["js/physics/tyre-model.js", "js/physics/player-forces.js"], // lateralCurve / brakeBeta
  ["js/physics/player-forces.js", "js/game.js"],         // updateCar calls PlayerForces.create(G)

  // pit-lane / engineer / radio → LAZY_RACE_SESSION_EDGES (M4 is FULL; call-time after ensure)
  ["js/core/mat4.js", "js/physics/brake-cue.js"],        // BrakeCue aliases M4.clamp at eval
  ["js/physics/contact-geometry.js", "js/physics/collide.js"],  // collide reads ContactGeometry.rubDecel/bumpRestitution/humanPuntCap (call time, keep ordered)
  ["js/core/mat4.js", "js/physics/collide.js"],          // Collide binds M4.clamp at eval
  ["js/physics/collide.js", "js/game.js"],                // game.js calls Collide.create(G, …) at eval
  ["js/core/mat4.js", "js/physics/wall-clamp.js"],       // WallClamp binds M4.clamp at eval
  ["js/physics/wall-end-face.js", "js/physics/wall-clamp.js"],   // WallClamp calls WallEndFace.apply(…)
  ["js/physics/wall-clamp.js", "js/game.js"],            // updateCar calls WallClamp.apply(…)
  ["js/physics/ai-start.js", "js/game.js"],         // updateCar calls AiStart for the launch and lap-1 calm (#7897)
  ["js/physics/ai-drive.js", "js/game.js"],         // updateCar calls AiDrive for AI racecraft
  ["js/physics/ai-band.js", "js/game.js"],          // updateCar calls AiBand for pace catch-up
  ["js/physics/ai-pace.js", "js/game.js"],          // updateCar calls AiPace for the AI-only vmax stages
];

// ---------------------------------------------------------------------------
// DEFERRED — js/ files with NO <script> tag, injected at runtime instead.
//
// The stable GLX facade is tagged because eval-time consumers need its device
// tier. All shader/program backends are tagless; game.js injects the selected
// backend, and also GLX if an opt-in renderer refuses or fails to initialise.
//
// The machinery to defer them already existed: game.js resolves `optIn`
// synchronously from localStorage BEFORE it awaits Gfx.create(), and gfx.js
// already treats a missing TLX/WGX global as "not available" (`typeof TLX ===
// "undefined"` / `typeof WGX === "undefined"`). A failed opt-in injection
// then enters the same lazy GLX fallback as an explicit WebGL2 preference.
//
// KEYED BY the apex26.gfxBackend value that selects the group, and ordered —
// the array IS the load order, and DEFERRED_EDGES below pins the eval-time
// dependencies inside each group the way HARD_EDGES does for FULL.
//
// Adding a file here instead of FULL means: no <script> tag in index.html, and
// it MUST also be seeded into sw.js's OPTIONAL precache set (the service worker
// discovers everything else by parsing the shell's own tags, so a deferred file
// is invisible to it). tests/unit/load-order.test.mjs asserts all three.
const DEFERRED = {
  webgl2: [
    "js/render/glx/shaders/glsl-chunks.js",
    "js/render/glx/shaders/glsl-lit.js",
    "js/render/glx/shaders/glsl-sky.js",
    "js/render/glx/shaders/glsl-fx.js",
    "js/render/glx/shaders/glsl-post.js",
    "js/render/glx/post.js",
    "js/render/glx/shadow.js",
    "js/render/glx/chunked.js",
    "js/render/glx/soft.js",   // GLXSoft: headless soft-present overlay (before glx.js)
    "js/render/glx/materials.js",   // GLXMaterials: baked material arrays (before glx.js)
    "js/render/glx/gpu-timer.js",   // GLXGpuTimer: disjoint timer query (before glx.js)
    "js/render/glx/texledger.js",   // GLXTexLedger: resident texture bytes behind texCensus (before glx.js)
    "js/render/shared/lod-select.js",   // LodSelect: the cell + px-band pick cullInstances calls (call time, #6547 step 6)
    "js/render/glx/glx.js",
  ],
  webgpu: [
    "js/render/webgpu/wgsl-chunks.js",
    "js/render/webgpu/wgsl-post.js",
    "js/render/webgpu/wgsl-fx.js",
    "js/render/webgpu/wgx-shadow.js",
    "js/render/webgpu/wgx-chunked.js",
    "js/render/webgpu/wgx-post.js",
    "js/render/webgpu/wgx-roadlut.js",
    "js/render/webgpu/wgx-debug-labels.js",
    "js/render/webgpu/wgx.js",
  ],
  three: [
    "js/render/shared/soft-waiters.js", // SoftWaiters: blit-generation waiters (notify / await / awaitFrame / drainFrame), call time only
    "js/render/three/tsl-chunks.js",
    "js/render/three/tsl-viewport.js",
    "js/render/three/tsl-carsurf.js",   // TLX car surface detail (EXTREME carSurf): read by tsl-lit at factory time
    "js/render/three/tsl-lamp-grid.js",   // TLXShaders.lampGrid: the per-chunk lamp uploads, read by tsl-lit at factory time
    "js/render/three/tsl-road-marks.js",   // TLXShaders.roadMarkings: the painted road lines + pit lane Fn, read by tsl-lit at factory time
    "js/render/three/tsl-pbr.js",          // TLXShaders.pbr: BRDF and cloud nodes built by the lit factory
    "js/render/shared/lamp-streak.js",     // LampStreak: wet-night lamp streaks (#13587), read by tsl-lit at factory time (guarded)
    "js/render/three/tsl-lit.js",
    "js/render/three/tsl-sky.js",
    "js/render/three/tsl-fx.js",
    "js/render/three/tsl-gi.js",   // TLXShaders.gi: desktop-tier post passes + plan (read inside post(), not at eval)
    "js/render/three/tsl-post.js",
    "js/render/three/tsl-aa.js",   // TLXAA: TRAA / supersample / HDR-out maths (desktop tiers)
    "js/render/three/tlx-util.js",   // TLXUtil: eval-time latch reads in chunked (tlxPack / tlxPad4) and call-time reads in shadow, post-discard, matpack, mirror
    "js/render/three/tlx-shadow-math.js",   // TLXShaders.csmMath: read inside shadowSys(), not at eval
    "js/render/three/tlx-shadow.js",
    "js/render/three/tlx-chunked.js",
    "js/render/three/tlx-post-discard.js",   // TLXShaders.postDiscard: read when postChain() builds a chain, not at eval
    "js/render/three/tlx-post.js",
    "js/render/three/tlx-mem.js",
    "js/render/three/tlx-mirror-release.js",   // TLXMirrorRelease: releaseGeoMirrors, the static CPU-mirror release (before tlx.js, #9718 m2)
    "js/render/three/tlx-texpool.js",
    "js/render/three/tlx-texhandle.js",   // TLXTexHandle: createTexture / uploadTexture / refillTexture (before tlx.js, #9718 m1)
    "js/render/three/tlx-mirror.js",
    "js/render/three/tlx-matpack.js",
    "js/render/three/tlx-xr.js",
    "js/render/three/tlx-debug.js",
    "js/render/three/tlx-warmprobe.js",   // TLXWarmProbe: compileWarmProbe / lineIndex / _layoutKey (before tlx.js, #9718 m3)
    "js/render/three/tlx-softblit.js",   // TLXSoftBlit: soft-present readback and the #game-soft overlay (before tlx.js)
    "js/render/shared/lod-select.js",   // LodSelect: TLX's cullInstances cell pick (call time, #6547 step 7); also in webgl2, so a `var`
    "js/render/three/tlx.js",
  ],
};

// Eval-time dependencies WITHIN a deferred group — same meaning as HARD_EDGES,
// asserted against that group's own array order. The old edges from wgx.js and
// tlx.js to gfx.js are gone on purpose: gfx.js reads those globals inside
// Gfx.create(), which the loader only reaches after the group has evaluated, so
// the ordering is now enforced by the await rather than by tag position.
// Dev/test surface. No <script> tag, no SW install put (full code cache).
// game.js injects these when wantAgentSurface() — __TEST_MODE, localhost,
// ?apex=1 / ?debug= / ?report=, or apex26.devApi=1. Players on Pages skip
// ~350 KB of parse + PWA memory. Fetch-miss still caches on first use.
const LAZY_AGENT = [
  // Puddles: the ONE reference for the standing-water mask the three lit shaders hand-mirror
  // (tests/unit/puddles.test.mjs). No runtime reader, so off the boot wall (#5900); M4 is FULL.
  "js/render/shared/puddles.js",
  // SnowCover: the ONE reference for the snow ground-cover mask GLX and TLX hand-mirror (tests/unit/snow-fx.test.mjs). No runtime reader.
  "js/render/shared/snow-cover.js",
  // TLXShaders.matDetailMath: the JS twin of tsl-lit's matDetail weights; only tlx-mat-detail.test.mjs reads it (#10311 m1).
  "js/render/three/tsl-mat-detail-math.js",
  "js/agent/agent-race.js", // AgentRace.raceOrCount(G): race or countdown state (#7932 m10)
  "js/agent/agentview-raster.js",
  "js/agent/agentview-corners.js",
  "js/agent/agentview.js",
  "js/net/transport-loopback.js", // NetLoopback: the in-memory wire behind NetTransport.loopback(); only apex-net and tests build one (#7609)
  "js/agent/apex-net.js",
  "js/agent/apex-cam.js",
  "js/agent/apex-track.js",
  "js/agent/apex-lobby.js",
  "js/agent/apex-play.js",
  "js/agent/apex-drill.js", // ApexDrill: __apex.drill* flat hooks, def()'d at eval (#7067)
  "js/agent/apex-gpu-capture.js",
  "js/agent/apex-lifecycle.js",
  "js/perf/three-inspector.js", // ThreeInspector: opt-in (?inspector=1) dev panel; apex.js boots it at eval (#4978 row 4)
  "js/agent/apex.js",
  "js/agent/bridge-link.js", // BridgeLink: SETTINGS > CLAUDE LINK panel; links the bridge in place from an installed Home Screen app (#5259); before apex-bridge (issueInSearch)
  "js/agent/apex-bridge.js", // ApexBridge: apex-cmd comments on one GitHub issue (?bridge=<n> + device token), reads __apex at call time
  "js/ui/survey-hud.js", // SurveyHud: APEX_SURVEY_HUD=1 cockpit HUD fixture; game.js boots it after bootAgentSurface, so a non-dev origin never parses it (#8346)
];
const LAZY_EDGES = [
  ["js/agent/agent-race.js", "js/agent/agentview.js"],
  ["js/agent/agent-race.js", "js/agent/apex.js"],
  ["js/agent/agent-race.js", "js/agent/apex-cam.js"],
  ["js/agent/bridge-link.js", "js/agent/apex-bridge.js"],
  ["js/agent/agentview-raster.js", "js/agent/agentview.js"],
  ["js/agent/apex-net.js", "js/agent/apex.js"],   // ApexApi spreads ApexNet.hooks(...) when game.js calls ApexApi.create
  ["js/agent/apex-cam.js", "js/agent/apex.js"],
  ["js/agent/apex-track.js", "js/agent/apex.js"],
  ["js/agent/apex-lobby.js", "js/agent/apex.js"],
  ["js/agent/apex-play.js", "js/agent/apex.js"],   // def() registry: ApexApi spreads ApexPlay.hooks(G)
  ["js/agent/apex-play.js", "js/agent/apex-drill.js"],   // ApexDrill calls ApexPlay.def at eval
  ["js/agent/apex-drill.js", "js/agent/apex.js"],   // its defs exist before ApexApi.create spreads them
  ["js/agent/apex-gpu-capture.js", "js/agent/apex.js"], // __apex.gpuCapture one-line registration
  ["js/perf/three-inspector.js", "js/agent/apex.js"],   // apex.js calls ThreeInspector.boot(gfx) at eval
  ["js/agent/agentview-corners.js", "js/agent/agentview.js"],
];

// DEV PANELS (#4978 row 4): player-reachable diagnostics behind a dev flag, out of
// the boot wall. LazyBundles.bootDevPanels injects them when their flag is set
// (?gfxdebug=1 / apex26.gfxDebug="1"); GfxDebug self-installs on load and reads
// GLX / __apex at paint time, so a late inject loses nothing. Like LAZY_AGENT,
// not SW-seeded: a player who never sets the flag never pays for the install put.
const LAZY_DEV = [
  "js/perf/gfx-debug-overlay.js", // GfxDebug: ?gfxdebug=1 on-screen renderer verdict
];

// PERF RIG (#4978 row 2, ~116 KB): BENCHMARK, PHONE TEST (RECORD / GPU TEST /
// AUTO SOAK) and their capture helpers. Nothing reads them at eval: their
// settings doors mount on a timer after load and every cross-file read is at
// call time (typeof-guarded in apex-bridge). LazyBundles.bootPerfRig loads
// them at idle after boot, or at once when BenchRun's multi-reload plan
// (apex26.benchRun) is waiting to resume, and binds SoakRun / BenchRun to G.
// Order is the old FULL order (soak before the runners that drive it).
const LAZY_PERF = [
  "js/perf/thermal-drift.js",  // ThermalDrift: slow-drift detector + opt-in 45/30 render gate (#2652); PerfGov.resyncDrift() on landing
  "js/perf/soak-run.js",       // SoakRun: AUTO SOAK, the hands-free soak (drives the player INPUT only; soak-gated)
  "js/perf/gpu-test-run.js",   // GpuTestRun: PHONE TEST > GPU TEST, one-tap phase run over SoakRun
  "js/perf/phone-recorder.js", // PhoneRecorder: SETTINGS > METRICS > PHONE TEST (RECORD / SHARE soak JSON, #1633)
  "js/perf/bench-capture.js",  // BenchCapture: BENCHMARK's per-leg profiling record; bench-run.js hooks it
  "js/perf/bench-summary.js",  // BenchSummary: BENCHMARK's pure results arithmetic (overs, medians, scene rows, advice)
  "js/perf/bench-run.js",      // BenchRun: SETTINGS > GRAPHICS > BENCHMARK (#bench), resumes across reloads
  "js/perf/metrics-panel.js",  // GameMetricsPanel: the METRICS overlay painter; GameMetrics (FULL) asks for it when ON (#4978 row 3)
];
const LAZY_PERF_EDGES = [];

// REAL RACE (#4978 row 6, ~116 KB): the Data Hub's JUMP IN / WATCH / HIGHLIGHTS
// engine. game.js makes RealRace.create(G) at eval and reads it every frame, so
// the FULL stub js/race/real-race-boot.js answers "no real race" until this
// lands; its first call after that creates RealRaceBody once. Only the Data Hub
// starts a real race, and ensureDataHub awaits ensureRealRace before the hub
// opens; the agent surface loads it too (pages and specs call RealRace.launch).
// The live director, Rival Lock and overlay use Broadcast's eager policy.
// ReplayBroadcast owns the WATCH tower, AUTO camera and picture-in-picture.
const LAZY_REAL_RACE = [
  "js/race/tv-graphics.js",    // TvGraphics: broadcast-profile pass/battle/fastest-lap cards
  "js/race/replay-broadcast.js", // ReplayBroadcast.create(G, replay): WATCH/HIGHLIGHTS tower and AUTO director
  "js/ui/watch-transport.js",  // WatchTransport.create(G, replay): the WATCH transport bar (RealReplay makes one)
  "js/race/real-replay.js",    // RealReplay.create(G): the field posed from OpenF1 positions — WATCH / HIGHLIGHTS (the director starts it)
  "js/race/real-race-pace.js", // RealRacePace: pure timing-script helpers RealRace drives (lap maps, tables, pace multiplier)
  "js/race/real-race.js",      // RealRaceBody.create(G): a real Grand Prix replayed from its timing script (the stub creates it)
  "js/race/real-weekend.js",   // RealWeekend: pure THIS WEEKEND detection + per-day challenge from the real calendar (#13594)
];
const LAZY_REAL_RACE_EDGES = [
  ["js/race/tv-graphics.js", "js/race/replay-broadcast.js"],
  ["js/race/replay-broadcast.js", "js/race/real-replay.js"],
  ["js/ui/watch-transport.js", "js/race/real-replay.js"],
  ["js/race/real-replay.js", "js/race/real-race.js"],   // RealRaceBody.create(G) calls RealReplay.create(G)
  ["js/race/real-race-pace.js", "js/race/real-race.js"], // RealRaceBody destructures RealRacePace at eval
];

// overlay.html (the stream OVERLAY page) loads these by its own tags; the game
// shell never reads them (#4978 row 1). Listed so FULL ∪ DEFERRED ∪ LAZY_* ∪
// page rosters still covers js/** (load-order.test.mjs).
const OVERLAY_PAGE = [
  "js/ui/companion-return.js",
  "js/overlay/render.js",  // OverlayRender: transform-only overlay.html painter
];

// The persistent-screen-arrangement tail both phone-side pages load, in order:
// controller.html (CONTROLLER) and overlay.html (OVERLAY_ROSTER) splice this one
// constant, so the two pages cannot drift apart.
const COMPANION_TAIL = [
  "js/career/save-migrate.js",
  "js/core/store.js",
  "js/ui/ui-shape.js",   // UiShape: screen-placement reads it at eval (the phone / screen-shape answer)
  "js/ui/screen-regions.js",
  "js/ui/screen-placement.js",
  "js/ui/dom.js",        // Dom.FOCUSABLE: screen-arranger's restoreFocus fallback reads it (#9337)
  "js/ui/screen-arranger.js",
];

// overlay.html's <script> tags, in document order, each with its kind. The four
// plain scripts parse-block and boot the painter (render.js reads <main> above
// the tags, so they must stay plain); the rest are `defer`, and screen-regions.js
// self-installs by reading document.currentScript.defer. gen-shell writes the
// @gen-shell:overlay block from this list; the tail is the shared COMPANION_TAIL
// with companion-return.js after store.js, exactly where the page loaded it.
const OVERLAY_ROSTER = [
  { file: "js/race/broadcast.js", defer: false },
  { file: "js/overlay/feed.js", defer: false },
  { file: "js/overlay/bridge.js", defer: false },
  { file: "js/overlay/render.js", defer: false },
  { file: "js/core/log.js", defer: true },
  ...COMPANION_TAIL.flatMap((file) => file === "js/core/store.js"
    ? [file, "js/ui/companion-return.js"] : [file]).map((file) => ({ file, defer: true })),
];

// RACE PAYLOAD. Data a session needs only once a race resolves, never to paint
// a menu — so it must not sit in the boot script wall, which is the one perf
// number this box can measure honestly (docs/notes/PERF-FINDINGS.md §0).
// light-presets.js is 338 KB of baked per-condition lighting whose ONLY reader
// is js/lighting/profiles.js, and that reads window.LightPresets at CALL time
// (base()/layers()), not at eval — so an absent file resolves to TUNE_DEFS
// defaults rather than throwing, and game.js re-applies once it lands.
// js/garage/garage-data.js (~48 KB) is the garage's Blender tables: the camera
// rigs' samples and the crew clips' keys. Their ids and labels stay eager
// (arrival.js / crew-choreo.js index blocks); LazyBundles.ensureGarageData loads
// it alone (idle, garage entry, SETTINGS, RACE!) and until then a rig angle
// plays the "cut" cameras and a Blender crew the shipped one.
const LAZY_RACE = [
  "js/data/garage-entrance-motion.js", // optional authored bay motion, warmed with presets
  "js/garage/entrance-motion.js",
  "js/lighting/presets.js",
  "js/garage/garage-data.js",
  "js/garage/scene-moods.js",    // GarageSceneMoods: the Blender LIGHT CUE tables + sampler (#8015 m2); ids/labels eager in scene.js
  "js/garage/arrival-rows.js",   // the GARAGE ENTER & LEAVE tuner's extra rows (#5660: off the boot wall)
  "js/garage/hi-prims.js",       // GarageHiPrims: EXTREME garage/crew dense primitives (garageHi / crewHi); absent = today's room
];

// RACE SESSION (~320 KB). Pit lane, radio/coach/engineer, reliability/damage,
// start lights / marshal panels / flying start, session records and duel —
// title never runs a byte of these; the FULL stub (session-stub.js) keeps
// menus from throwing until ensureRaceSession() reinjects via `var`.
// Order IS the eval order. The real-race engine has its own Data Hub bundle.
// Optional selected-circuit pit slice for every garage view. Never gates a race.
const LAZY_GARAGE_EXTERIOR = ["js/garage/exterior-geometry.js", "js/garage/exterior.js"];
const LAZY_RACE_SESSION = [
  "js/fx/visor-optics-light.js", // VisorLight: the visor's light model (lightMap, lightField, occluder rays; #9278 m2). Eval-time input of visor-optics
  "js/fx/visor-optics-port.js",  // VisorPort: the eye-port geometry (portBox/portPath/portImage; #9278 m2). Eval-time input of visor-optics
  "js/fx/visor-optics.js",     // Helmet optics bind to the live context before race entry; no title parse/compile cost.
  "js/fx/visor-grime.js",      // VisorGrime (#13573): visor dirt + tear-offs; Droplets.tick typeof-guards it
  "js/fx/snow.js",             // Snow (#15114): snow visuals amounts (fall, cover) + the snow sky; game.js and Atmosphere typeof-guard it
  "js/input/touch-button-actions.js",
  "js/input/adaptive-assists.js", // AdaptiveAssists: steps drivingHelp after clean laps / incidents (#13580)
  "js/data/garage-departure-motion.js",
  "js/garage/departure-wheels.js",
  "js/race/reliability.js",
  "js/core/sim-state.js",     // SimState: the one capture/restore registry (#6860); damage.js registers at eval, the coach captures through it
  "js/race/damage.js",
  "js/race/damage-handling.js",   // DamageHandling: the opt-in DAMAGE → HANDLING read (#1578; OFF = no effect)
  "js/race/duel.js",
  "js/race/last-out.js",       // LastOut: the LAST OUT elimination format (#9563, D-048); registers its GameModes results hook at eval
  "js/race/session-records.js",
  "js/race/pit-geom.js",
  "js/race/session-kind.js",   // SessionKind: pure session record (#7930); pit-lane and cooldown-lap read it at call time
  "js/physics/ai-pitwall.js",  // AiPitWall (#7930 m6): replan, think, alignPlan. Pure, no G. Lazy: the eager shell is at its budget; neighbour of ai-strategy.js
  "js/race/pit-strategy.js",   // PitStrategy (#7883 R10): the plan/re-cut/box-call half; PitLane.create(G) creates it
  "js/race/pit-lane.js",
  "js/race/engineer.js",
  "js/race/rubber-level.js",   // RubberLevel (#13588): pure racing-line rubber level from lap counters; frame.rubberLevel feeds TLX
  "js/race/pit-delta.js",      // PitDelta (#13582): STRATEGY panel undercut/overcut seconds + BOX/STAY OUT/COVER; HudStrategy reads it at call time
  "js/career/rival-heat.js",  // RivalHeat (#13592): contract-rival heat; AiDrive and Career.settleRound read it at call time (typeof-guarded)
  "js/race/radio-lines.js",
  "js/race/race-facts.js",
  "js/race/spotter.js",
  "js/race/race-radio.js",
  "js/race/start-lights.js",
  "js/race/marshal-panels.js",
  "js/race/flying-start.js",
  "js/race/lap-retry.js",      // LapRetry: RETRY LAP back to the flying-start drop-in through SimState (#6965)
  "js/race/jump-start-penalty.js",
  "js/lighting/sunset-progress.js", // SunsetProgress: SUNSET→NIGHT arc (#13589); maths + drive(G) writes G.frame
  "js/camera/extra-rigs.js",    // ExtraRigs: RIVAL LOCK / PIT WALL / DRONE solvers; vantage.js typeof-guards it (chase fallback), binds M4 at eval
  "js/camera/trackside.js",    // TracksideCams: fixed corner cams; vantage.js typeof-guards it
  "js/camera/cam-avoid.js",    // CamAvoid: open-circuit wall/building step-in; vantage.js typeof-guards it
  "js/camera/look-apex.js",    // LookApex: cockpit/helmet gaze (#13570)
  "js/camera/feel-fx.js",      // CamFx: chase surge + render-only impact hold/flash (#7095); vantage.js, game.js, wall-clamp.js typeof-guard it
  "js/ui/podium-beat.js",   // PodiumBeat: ceremony podium overlay (#4070 slice 4); ResultsStory is FULL
  "js/race/podium-beat.js", // RacePodium: podium beat + results handoff (#4070)
  "js/race/parc-ferme.js", // ParcFerme.create(G): ceremony parc fermé beat (#4069); reads ResultsCam at call time
  "js/race/cooldown-lap.js", // CooldownLap: post-flag drive beat (#4068); RaceCeremony (#4067) wires it
  "js/race/ceremony.js", // RaceCeremony: post-flag cooldown → parc fermé → podium → results (#4067); session-stub.js holds the title-time stub
  "js/race/stopped-cars.js", // StoppedCars: cars stopped on the road, RaceControl's second hazard source (W34)
  "js/race/retired-card.js", // RetiredCard: a retired solo player's RETIRED card + SKIP TO RESULTS (W34); RaceControl typeof-guards it
  "js/race/race-insights.js", // RaceInsights.create(G): the drill engine (#7883 R7); its one caller is the coach body below
  "js/race/coach-tips.js", // CoachTips: the coach body's read-only tip classifier (#9577 m3); the body calls it at call time
  "js/race/coach-lap-tracker.js", // CoachLapTracker: the coach body's lap-loss tracker (#9661 m2); the body creates one in create()
  "js/race/driving-coach.js", // DrivingCoachBody: the coach (#4748); the FULL façade js/race/driving-coach-boot.js creates it once it lands
  "js/ui/hud-inputs.js",     // HudInputs: opt-in INPUTS trace + pause REVIEW INPUTS (mounts itself); GameHud typeof-guards it (#5682)
];
const LAZY_RACE_SESSION_EDGES = [
  ["js/fx/visor-optics-light.js", "js/fx/visor-optics.js"],   // VisorOptics destructures VisorLight at eval (#9278 m2)
  ["js/fx/visor-optics-port.js", "js/fx/visor-optics.js"],    // ... and VisorPort
  ["js/ui/podium-beat.js", "js/race/podium-beat.js"], // RacePodium.create mounts PodiumBeat
  ["js/race/pit-geom.js", "js/race/pit-lane.js"],
  ["js/race/pit-geom.js", "js/race/pit-strategy.js"], // PitStrategy destructures PitGeom.STRAIGHT_V at eval
  ["js/physics/ai-pitwall.js", "js/race/pit-strategy.js"], // PitStrategy.think/replan call AiPitWall at call time (#7930 m6)
  ["js/race/radio-lines.js", "js/race/race-radio.js"],
  ["js/race/race-facts.js", "js/race/race-radio.js"],
  ["js/race/spotter.js", "js/race/race-radio.js"],
  ["js/core/sim-state.js", "js/race/damage.js"], // Damage registers its part with SimState at eval (#6860)
];

// AUDIO ENGINE + PANEL (~449 KB). Title/menus only need the stub in FULL;
// the real WebAudio graph, radio voice, announcer and mixer load on first
// sound gesture or race start (ensureAudio). Order IS the eval order. Exports
// are top-level `var` so reinjection reassigns the stub bindings.
const LAZY_AUDIO = [
  "js/audio/signal.js",
  "js/audio/soundtrack.js",
  "js/audio/race-mix-audition.js",
  "js/audio/radio-fx.js",
  "js/audio/tone-model.js",
  "js/audio/ers-layer.js",
  "js/audio/kerb-rumble.js",
  "js/audio/mix-duck.js",
  "js/audio/audio-session-policy.js",
  "js/audio/cues.js",
  "js/audio/tunnel-send.js",  // GameAudioTunnel: the tunnel send venue.js feeds (#13572); queues its layer before engine eval
  "js/audio/venue.js",
  "js/audio/engine-ctx.js",   // GameAudioCtx: the AudioContext lifecycle engine.js builds at eval (#9575 m1)
  "js/audio/engine.js",
  "js/audio/music-db.js",     // MusicDb: MY TRACKS' IndexedDB connection (#9274 m3)
  "js/audio/music-lib.js",
  "js/audio/spotify-auth.js", // SpotifyAuth: token store, PKCE, token endpoint (#9274 m1)
  "js/audio/spotify.js",
  "js/audio/rivals.js",
  "js/audio/crowd.js",
  "js/audio/car-sfx.js",
  "js/audio/voice-pack.js",
  "js/audio/battle-earcon.js", // finite opt-in motifs; panel and voice cancellation share the helper
  "js/audio/radio-squelch.js", // RadioSquelch: the engineer squelch's noise buffer + band-pass pool; radio-voice reads it at call time
  "js/audio/radio-voice.js",
  "js/data/circuit-lore.js",   // CircuitLore: the announcer's authored half (and flyby-seq's corner lines); typeof-guarded readers
  "js/audio/announcer-recorded.js",
  "js/audio/announcer-script.js", // AnnouncerScript: the announcer's lines as pure text; announcer.js destructures it at eval
  "js/audio/announcer.js",
  "js/audio/panel-tone.js",    // AudioPanelTone: the ENGINE TONE section the panel builds at construction (#9274 m2)
  "js/audio/panel.js",
  "js/audio/driving-cues.js",
];
const LAZY_AUDIO_EDGES = [
  ["js/audio/spotify-auth.js", "js/audio/spotify.js"], // eval-time destructure of SpotifyAuth
  ["js/audio/signal.js", "js/audio/engine.js"],
  ["js/audio/soundtrack.js", "js/audio/engine.js"],
  ["js/audio/radio-fx.js", "js/audio/engine.js"],
  ["js/audio/tone-model.js", "js/audio/engine.js"],
  ["js/audio/ers-layer.js", "js/audio/engine.js"],
  ["js/audio/kerb-rumble.js", "js/audio/engine.js"],
  ["js/audio/mix-duck.js", "js/audio/engine.js"],
  ["js/audio/audio-session-policy.js", "js/audio/spotify.js"],
  ["js/audio/audio-session-policy.js", "js/audio/panel.js"],
  ["js/audio/cues.js", "js/audio/engine.js"],
  ["js/audio/venue.js", "js/audio/engine.js"],
  ["js/audio/tunnel-send.js", "js/audio/engine.js"], // its layer row must be queued before engine.js adopts the queue
  ["js/audio/engine-ctx.js", "js/audio/engine.js"],
  ["js/audio/engine.js", "js/audio/music-lib.js"],
  ["js/audio/music-db.js", "js/audio/music-lib.js"], // eval-time destructure of MusicDb
  ["js/audio/engine.js", "js/audio/crowd.js"],
  ["js/audio/voice-pack.js", "js/audio/radio-voice.js"],
  ["js/audio/battle-earcon.js", "js/audio/radio-voice.js"], // stop/halt cancels all owned motifs
  ["js/audio/battle-earcon.js", "js/audio/panel.js"], // creates the preview service at panel construction
  ["js/audio/radio-squelch.js", "js/audio/radio-voice.js"],
  ["js/audio/radio-voice.js", "js/audio/announcer.js"],
  ["js/audio/announcer-recorded.js", "js/audio/announcer.js"],
  ["js/audio/announcer-script.js", "js/audio/announcer.js"],
  ["js/audio/engine.js", "js/audio/panel.js"],
  ["js/audio/panel-tone.js", "js/audio/panel.js"], // the panel's create() builds the tone section
  ["js/audio/radio-voice.js", "js/audio/panel.js"],
  ["js/audio/announcer.js", "js/audio/panel.js"],
];

// THE DATA HUB (js/data/*), 154 KB behind ONE menu button. Jolpica/OpenF1
// schedule, standings, session results, live timing, telemetry and export — none of
// which a session that never opens DATA will run a byte of. Nothing outside
// js/data/ names any of its eight globals except DataHub.init/.open in
// game.js and a `typeof F1API` read in js/agent/apex.js, so the whole directory
// lifts off the boot wall as one bundle loaded from the #mb-data click.
const LAZY_DATA = [
  "js/data/tab-utils.js",
  "js/data/api-transport.js",
  "js/data/api.js",
  "js/data/telemetry-context.js",
  "js/data/telemetry-replay.js",
  "js/data/telemetry-model.js",
  "js/data/telemetry-render.js",
  "js/data/telemetry-player.js",
  "js/data/telemetry-view.js",
  "js/data/telemetry.js",
  "js/data/trace-store.js",
  "js/data/export.js",
  "js/data/schedule.js",
  "js/data/ics.js",
  "js/data/standings.js",
  "js/data/results.js",
  "js/data/live.js",
  "js/data/real-race-script.js",
  "js/data/real-race-fetch.js",
  "js/data/real-race-tab.js",
  "js/data/session-select.js",
  "js/data/hub.js",
];
// hub.js calls Data*.create() at EVAL time, so every tab module must have
// evaluated before it — the same meaning HARD_EDGES carries for FULL. These
// pairs moved here from HARD_EDGES when the directory left FULL, and are
// DERIVED from the roster rather than listed: the shape is "everything, then
// the hub", so a hand-written copy can only ever drift out of step with it.
const LAZY_DATA_EDGES = LAZY_DATA.filter((f) => f !== "js/data/hub.js")
  .map((f) => [f, "js/data/hub.js"])
  .concat([
    ["js/data/api-transport.js", "js/data/api.js"],
    ["js/data/tab-utils.js", "js/data/telemetry-model.js"],
    ["js/data/tab-utils.js", "js/data/telemetry-view.js"],
    ["js/data/tab-utils.js", "js/data/live.js"],
    ["js/data/telemetry-model.js", "js/data/telemetry-render.js"],
    ["js/data/telemetry-model.js", "js/data/telemetry-player.js"],
    ["js/data/telemetry-render.js", "js/data/telemetry-player.js"],
    ["js/data/telemetry-model.js", "js/data/telemetry-view.js"],
    ["js/data/telemetry-render.js", "js/data/telemetry-view.js"],
    ["js/data/telemetry-player.js", "js/data/telemetry-view.js"],
    ["js/data/telemetry-model.js", "js/data/telemetry.js"],
    ["js/data/telemetry-render.js", "js/data/telemetry.js"],
    ["js/data/telemetry-player.js", "js/data/telemetry.js"],
    ["js/data/telemetry-view.js", "js/data/telemetry.js"],
    ["js/data/real-race-script.js", "js/data/real-race-fetch.js"],
    ["js/data/real-race-script.js", "js/data/real-race-tab.js"],
    ["js/data/real-race-fetch.js", "js/data/real-race-tab.js"],
  ]);

// THE TRACK DESIGNER (js/editor/*, the part behind the TRACK DESIGNER door).
// The boot half — TrackThemes and the CustomTracks registry — is FULL (the
// picker needs the saved circuits at eval); everything that only matters once
// the designer opens lifts off the boot wall as one bundle: the geometry kit,
// the stamp tools, the randomiser, the validator, the share codec, and (PR4)
// the canvas and the screen. js/editor/custom-tracks.js ensureEditor() loads
// it through game.js's loadBackendScripts, exactly as the DATA door loads
// LAZY_DATA. Order IS the eval order: shape.js first (the others destructure
// TrackShape at eval), the screen last.
const LAZY_EDITOR = [
  "js/editor/shape.js",       // TrackShape: arcs, Dubins, RDP, resample, Menger, crossing + clearance scans
  "js/editor/stamps.js",      // TrackStamps: STRAIGHT / CORNER / HAIRPIN / CHICANE / S-BEND + the Dubins rejoin
  "js/editor/randomise.js",   // TrackRandom: hull + displacement + fixAngles (Maciel), seeded
  "js/editor/validate.js",    // TrackValidate: WYSIWYG rules over Tracks.buildCenterline
  "js/editor/insight.js",     // TrackInsight: TURNS bands, speed profile, passing zones, FIA Grade 1 ambers, TRACK OF THE DAY, START FROM
  "js/editor/fixes.js",       // TrackFixes: one-click remedies for the validator's issues (start, length, spacing, smoothing, bridge, clearance)
  "js/editor/codec.js",       // TrackCodec: APXT1 share code, #track= fragment, file envelope
  "js/editor/scenery-preview.js", // DesignerSceneryPreview: live overhead footprints from theme recipes
  "js/editor/canvas.js",      // DesignerCanvas: the 2D drawing surface (pointer / wheel / keys → callbacks)
  "js/editor/elev-presets.js", // ElevPresets: Flat / Rolling / Hilly → per-node heights[] (no DOM)
  "js/editor/zones.js",       // TrackZones: zone lists follow the control polygon (no DOM)
  "js/editor/profile.js",     // DesignerProfile: the elevation strip under the canvas (per-node height grips → callbacks)
  "js/editor/selection-panel.js", // DesignerSelection: shared point/range controls
  "js/editor/followup-tools.js", // review proposals, scenery recipes and learning cards
  "js/editor/scenery-panel.js", // DesignerScenery: theme discovery, atmosphere and prop inspector
  "js/editor/bridge-panel.js", // DesignerBridges: authored road-overpass controls
  "js/editor/workspace.js",  // DesignerWorkspace: inspector disclosures and navigation state
  "js/editor/designer-share-card.js", // DesignerShareCard: the 640×360 share-card raster, loaded before the screen that calls it
  "js/editor/designer.js",    // TrackDesigner: the #trackdesigner screen — rail, library, SAVE / RACE; last, it reads every module above at init
];
// stamps / randomise / validate / insight / fixes / canvas / profile destructure TrackShape at eval — the
// same meaning HARD_EDGES carries for FULL, derived so it cannot drift from the
// roster; designer.js (the screen) must follow every other editor module.
// elev-presets is pure (optional CustomTracks.LIMITS at call time) — no shape edge.
const LAZY_EDITOR_EDGES = LAZY_EDITOR.filter((f) => f !== "js/editor/followup-tools.js" && f !== "js/editor/shape.js" && f !== "js/editor/scenery-preview.js" && f !== "js/editor/codec.js" && f !== "js/editor/elev-presets.js" && f !== "js/editor/scenery-panel.js" && f !== "js/editor/selection-panel.js" && f !== "js/editor/bridge-panel.js" && f !== "js/editor/workspace.js" && f !== "js/editor/designer-share-card.js" && f !== "js/editor/designer.js")
  .map((f) => ["js/editor/shape.js", f])
  .concat([["js/editor/followup-tools.js", "js/editor/scenery-panel.js"]])
  .concat(LAZY_EDITOR.filter((f) => f !== "js/editor/designer.js").map((f) => [f, "js/editor/designer.js"]));

// WEBXR SESSION (js/xr/* minus the boot façade). ~42 KB behind navigator.xr /
// ENTER VR / an armed apex26.xr — a flat title session runs none of it.
// xr-boot.js / xr-opts.js stay FULL: game.js calls XrBoot every frame (no-op
// until XrSession exists) and SETTINGS paints VR rows at eval.
const LAZY_XR = [
  "js/xr/xr-plan.js",    // XRPlan: pure path selection
  "js/xr/xr-rig.js",     // XrRig: seated eye math
  "js/xr/xr-input.js",   // XrInput: controller → Input.remoteSample
  "js/xr/xr-session.js", // XrSession: immersive-vr owner
  "js/xr/apex-xr.js",    // ApexXR: bootPick / detect (renderer-boot typeof-guards)
  "js/xr/xr-ui.js",      // XrUi: ENTER VR button
  "js/xr/xr-hud.js",     // XrHud: cockpit HUD texture + comfort vignette
];
// Call-time only (mapFrame / start / bootPick); order is the inject order.
const LAZY_XR_EDGES = [
  ["js/xr/xr-plan.js", "js/xr/apex-xr.js"],
  ["js/xr/xr-rig.js", "js/xr/xr-input.js"],
  ["js/xr/xr-rig.js", "js/xr/xr-session.js"],
  ["js/xr/xr-input.js", "js/xr/xr-session.js"],
  ["js/xr/xr-session.js", "js/xr/xr-ui.js"],
  ["js/xr/apex-xr.js", "js/xr/xr-ui.js"],
  ["js/xr/xr-ui.js", "js/xr/xr-hud.js"],
];

// CAMERA TUNER + FLYBY SHOT EDITOR panels (~48 KB). Pause-menu authoring
// only; title flyby reads FlybyPanel.loadSaved() which stays FULL with the
// shot algebra. Opened from #pm-camtune / #pm-flyby.
const LAZY_CAM_EDITOR = [
  "js/lighting/tuner-panel.js", // Lighting editor loads independently on its own door.
  "js/camera/tuner-panel.js",   // CamTunerEditor
  "js/camera/flyby-editor.js",  // FlybyEditor
  "js/camera/cockpit-class.js", // CockpitClass (#12898): setup-camera.js also loads it alone beside the class picker
];
const LAZY_CAM_EDITOR_EDGES = [];

// CAREER screen body (~63 KB) and the six-slot backup (~55 KB, #4748). Title
// buttons call CareerUI.openHub/openSlots (FULL stub in career-ui-boot.js); the
// sheet itself is unreachable until CAREER opens. CareerUI.create kicks this
// bundle at boot, and SETTINGS > FILES awaits CareerUI.ensureBackup before its
// CAREER FILE save/load reads CareerBackup. Dom / Career stay FULL; planning
// cards load before the screen that calls them.
const LAZY_CAREER_UI = [
  "js/career/career-backup-merge.js", // CareerBackupMerge: the backup's season/badges/daily/records merges (#7879; read at call time)
  "js/career/career-backup.js", // CareerBackup: versioned six-slot export/import (reads store / SaveMigrate at call time)
  "js/career/career-guide.js", // CareerGuide: the guide copy and its two cards, data only (#9277 m1; read at call time)
  "js/career/career-planning-ui.js", // read-only planning cards and explicit recovery
  "js/career/career-setup-ui.js", // CareerSetupUI: the NEW CAREER setup panes and the promise picker (#7879 m3; read at call time)
  "js/career/career-ui.js",   // CareerScreen
];
const LAZY_CAREER_UI_EDGES = [["js/career/career-planning-ui.js", "js/career/career-ui.js"]];

// Career-only bodies: AI winter development, era regulations, the experience ledger, the round brief. No boot
// stub (a stub would defeat the consumers' typeof guards): ensureCareerBody() loads them at idle, at the career
// door, at career race entry and the career garage door, then re-runs Career.applyRegs().
const LAZY_CAREER = [
  "js/career/regulations.js",
  "js/career/ai-dev.js",
  "js/career/experience.js",
  "js/career/career-objectives.js", // CareerObjectives: the round brief (#9277 m2); Career.create()s it at call time
  "js/career/licence.js", // DriverLicence: rating, Super Licence tiers, trophy cabinet (#13595)
];
const LAZY_CAREER_EDGES = [];

// LAYOUT PRESET row + APPEARANCE / PHOTO studio bodies (#4978 row 5). The FULL
// stubs (appearance-studio.js, photo-studio.js) answer scene/homeCamera/background
// and PhotoStudio.create at eval; the DOM studios land with this group on the
// first APPEARANCE enter (SettingsNav.presets) or the stub's own ensureBody.
// look-avail / layout-presets stay first so an APPEARANCE-only visit still gets
// them without waiting on the studio painters.
const LAZY_UI_PRESETS = [
  "js/ui/desktop-graphics.js",   // Graphics loads individual effect controls on entry.
  "js/ui/screen-regions.js", "js/ui/screen-placement.js", "js/ui/screen-arranger.js",
  "js/ui/circuit-details-panel.js", // Circuit Details also loads independently from either picker door.
  "js/ui/select-daily.js",          // The Time Trial picker loads the Daily chip independently on first use.
  "js/ui/so-close.js",              // SoClose (#15054): title-menu.js loads it on the first Time Trial picker visit.
  "js/race/steward-daily.js",       // StewardDaily (#13581): select-daily.js loads it beside its chip.
  "js/ui/first-lap.js",             // FirstLap (#13579): title-flow.js loads it alone on a first visit only.
  "js/ui/hud-layout-editor.js",  // HUD settings controls and saved color policy
  "js/ui/arrange-number.js",       // ArrangeNumber: typed % / px sizes; both arrange doors load it beside their toolbar
  "js/ui/dock-toolbar.js",         // Reposition Touch Controls loads its toolbar on first use.
  "js/ui/hud-arrange.js",          // ARRANGE HUD editor: DockLayout.arrangeDoor (eager) loads it on the first pause-card tap
  "js/ui/look-avail.js",           // LookAvail: APPEARANCE fold stand-ins + availability lines, out of eager screen-looks.js
  "js/ui/layout-presets.js",       // LayoutPresets
  "js/ui/appearance-arrangement-picker.js",
  "js/ui/appearance-studio-ui.js", // AppearanceStudioBody: presets / profiles / preview DOM (#4978 row 5)
  "js/ui/photo-library.js",        // PhotoLibrary: the IndexedDB album + download hand-off (#7923 m6)
  "js/ui/photo-studio-ui.js",      // PhotoStudioBody: capture UI (#4978 row 5)
  "js/ui/panel-dock.js",           // PanelDock: move / fold an overlay panel (#10923); ReplayBuf and PhotoFrameEditor also load it alone
  "js/ui/photo-frame-editor.js",   // PhotoFrameEditor: ADJUST BACKGROUND (#10272); PhotoStudio.adjust also loads it alone
];
const LAZY_UI_PRESETS_EDGES = [
  ["js/ui/screen-regions.js", "js/ui/screen-placement.js"],
  ["js/ui/screen-regions.js", "js/ui/appearance-arrangement-picker.js"],
  ["js/ui/appearance-arrangement-picker.js", "js/ui/appearance-studio-ui.js"],
  ["js/ui/appearance-studio-ui.js", "js/ui/photo-studio-ui.js"], // AppearanceStudioBody.refreshPhotos reads PhotoStudio.album
  // photo-library.js needs no edge: PhotoStudioBody reads PhotoLibrary at call time (#8294)
];

// SAVES & DATA body (#4748, ~50 KB): SettingsExportBody — collect / apply for the SETTINGS, GARAGE
// and CAREER files, ttlb, and the SETTINGS › FILES / GARAGE FILE / CAREER FILE UI. The FULL
// js/ui/settings-export.js keeps FORMAT, SPEC (SaveSchemaRegistry ingests it at eval) and the
// garage gates, and fronts the body with the same public API; LazyBundles.ensureSavesData loads
// it at idle, at the garage door, with the agent surface and with the career screen.
const LAZY_SAVES_DATA = [
  "js/ui/save-health.js",         // Files and the storage failure banner share the same disclosure.
  "js/ui/progress-backup.js",      // ProgressBackup (#5992): the settings file's `progress` section; read at call time
  "js/career/save-file.js",        // SaveFile (#7933 m1-m2): the one migration ladder + the any-format reader; read at call time
  "js/ui/save-file-ui.js",       // SaveFileUI (#7933 m4): the ONE LOAD FILE button; the body reads it at mount
  "js/ui/settings-export-body.js", // SettingsExportBody: destructures SettingsExport._core (FULL) at eval
];
const LAZY_SAVES_DATA_EDGES = [["js/ui/save-health.js", "js/ui/settings-export-body.js"]];

// GARAGE SETUP sheet (#13680, ~95 KB): SetupUI (#carsetup) and the livery design editor. game.js creates
// SetupUI on first need behind forwarding stubs; LazyBundles.ensureGarageSetup loads it with the garage
// tables (idle, garage door, SETTINGS, RACE!) and the agent surface, and openGarage awaits it when cold.
// Their FULL eval-time deps (livery-design.js, session-phys.js) are evaluated before any lazy file, so the
// HARD_EDGES pairs that named these files are dropped; the in-bundle order is the _EDGES pairs below.
// setup-trials.js and setup-experiments.js ride along (p0-census: definition-only at the title once SetupUI is
// lazy): SetupExperiments' only reader is the sheet, and every SetupTrials read outside the bundle is typeof-
// guarded (driving-coach.js) or needs a trial the sheet started (game.js setupTrialSession).
const LAZY_GARAGE_SETUP = [
  "js/garage/setup-trials.js",         // SetupTrials: binds the session-phys snapshot comparison at eval
  "js/garage/setup-experiments.js",    // SetupExperiments: the sheet creates the tune experiment controller
  "js/garage/livery-design-editor.js", // GarageLiveryDesignEditor: reads LiveryDesign at eval
  "js/garage/setup-sheet.js",          // SetupUI: the sheet reads the editor's attrIf/propIf at create
];
const LAZY_GARAGE_SETUP_EDGES = [["js/garage/setup-trials.js", "js/garage/setup-experiments.js"],
  ["js/garage/setup-experiments.js", "js/garage/setup-sheet.js"], ["js/garage/livery-design-editor.js", "js/garage/setup-sheet.js"]];

// RESULTS / TT / STANDINGS / CHAMPION DOM builders + the share-card stack (~92 KB). endRace and the
// pause STANDINGS door call GameResults on game.js; startRace awaits
// ensureResultsSheet so buildResults stays synchronous at the flag. The SHARE
// CARD chip (ShareCardChips) rides here: results-sheet and career-ui's THE YEAR
// card are its only callers, both behind a typeof check (deploy red, boot wall).
const LAZY_RESULTS_SHEET = [
  "js/share/share-card-data.js",   // ShareCardData: Daily / results / career-year card models, read at call time
  "js/share/share-card-layout.js", // ShareCardLayout: ShareCard.render lays out before painting
  "js/share/share-card.js",        // ShareCard: Daily shareCard() loads this group first
  "js/share/share-card-chips.js",
  "js/race/stewards-report.js",    // StewardsReport: journal → steward rows, season clean tally (#13575)
  "js/social/paddock.js",          // Paddock (+ Paddock.Ui): no-login mini-league (#13585); the title door and #paddock= load this group
  "js/ui/results-coach.js",        // ResultsCoach: STEWARDS / COACH INSIGHT cards results-sheet destructures at eval
  "js/career/career-media.js",   // CareerMedia: post-race press rules (#13577)
  "js/career/career-media-ui.js", // CareerMediaUi: post-race press card (#13577)
  "js/race/daily-grid.js",        // DailyGrid: COPY RESULT GRID text + chips, read at tap time (#13568)
  "js/ui/results-sheet.js",
  "js/ui/ghost-challenge-card.js", // GhostChallengeCard: #ghost= BEAT THIS GHOST card + results strip (#13569); DeepLink loads this group first
  "js/ui/quali-sheet.js", // QualiSheet: paints only after a session ran (C1 #5807 moved it off the boot wall)
];
const LAZY_RESULTS_SHEET_EDGES = [
  ["js/share/share-card-layout.js", "js/share/share-card.js"],
  ["js/ui/results-coach.js", "js/ui/results-sheet.js"],
  ["js/career/career-media.js", "js/career/career-media-ui.js"],
  ["js/career/career-media-ui.js", "js/ui/results-sheet.js"],
  ["js/career/career.js", "js/career/career-media.js"],
];

// DESKTOP DETAIL ABOVE ULTRA (EXTREME / CINEMA, docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md; Bryce's B for
// #6003, 2026-11-20: the tier code rides a lazy bundle, not a boot-wall raise). RendererBoot.start fetches it beside
// the backend, so it is resident before Gfx.create and the first car build, and only when GfxQuality.detail() >= 2:
// a phone (detail 0 always) and ULTRA and below never fetch a byte. Absent, every seam keeps the ULTRA path.
const LAZY_GFX_HI = [
  "js/render/shared/gfx-hi.js", // GfxHi: the EXTREME render / perf extras (governor upper ladder, cascades, lamp maps, light slots)
  "js/car/car-hero.js",         // CarHero: the EXTREME car detail (hero refine, modelled parts, bevels, loft UVs)
  "js/render/three/tsl-surface.js", // TLXSurface: EXTREME close-up kerbs / tarmac / paint + wear strip (#6509), read by tsl-lit at factory time
];
const LAZY_GFX_HI_EDGES = [];

// MATERIAL PACK DECODE (#8014 m2, #7489 P9b; the 2026-12-02 15:54Z lazy decision on #8036: no eager raise). The
// stateless PNG inflate / unfilter the pack strips decode through. Assets._decodeStrip awaits the `packDecode` door
// (LazyBundles BUNDLES) before its first strip; absent or failed, that strip decodes ImageBitmaps as before.
const LAZY_PACK_DECODE = [
  "js/render/shared/strip.js", // PngStripCore: the one pack-strip reader (#7926 m11); before pack-decode.js
  "js/render/shared/pack-decode.js", // PackDecode: stripBytes (the per-layer pack-strip decode over PngStripCore), call time only (no eval-time reads)
];
const LAZY_PACK_DECODE_EDGES = [];
// DEFERRED 2048 LIVERY ATLAS (#8015 m1, #7489 P6; the same 2026-12-02 15:54Z lazy decision on #8036). The idle-slot
// hi-res upgrade out of car-draw.js; its stub schedulePlayerHiRes opens the `decalCache` door (LazyBundles BUNDLES)
// on the first desktop ask and draws the preview meanwhile. A phone never asks (LiveryTex.IS_PHONE).
const LAZY_DECAL_CACHE = [
  "js/car/decal-cache.js", // DecalCache: the hi-res scheduler, its books, the bitmap upload and the preview grave (call time only)
];
const LAZY_DECAL_CACHE_EDGES = [];

// TRACK BUILD toolkit (~535 KB raw / ~170 KB gzip). Title never runs a byte of
// these — only Tracks.build / buildPaced (after ensureScenery) does. Order IS
// the eval order. TRACK_VM keeps the same files for verify-track / the build
// worker (unaffected). No boot stub: nothing outside js/track/ reads these at
// eval (hunt-2 T5). flyby-seq rides this bundle (#7965): the boot wall cannot
// take the planner, and ensureScenery awaits it before any frame that calls
// FlybySeq. race-insights rides LAZY_RACE_SESSION (#7883 R7). real-replay and the coach body went lazy
// in their own groups (#4978, #4748).
const LAZY_TRACK_BUILD = [
  "js/render/shared/mesh-detail-subdivide.js", // MeshDetailSubdivide: Loop / Butterfly body; mesh-detail.js reads it at eval
  "js/render/shared/mesh-detail.js", // MeshDetail: subdivide / bevel / normals / simplify. Reads MeshDetailSubdivide.create at eval; the rest of the kit is call-time
  "js/track/scenery/graph.js", // TrackGraph: read at call time by build-props / nature / city; evals against Math and Number only, so no EDGES pair
  "js/track/scenery/geo-buffers.js", // TrackGeoBuffers: call time only (TrackModels forwards; typedRibbon). Immediately before models.js (#7927 m3a)
  "js/track/scenery/models.js",
  "js/track/scenery/themes.js",
  "js/track/scenery/landmark-kit.js",
  "js/track/scenery/circuit-kit.js",
  "js/track/core/hidden-faces.js",
  "js/track/core/terrain-query.js", // TrackTerrainQuery: call time only (Tracks.terrainY forwards; a built track needs this bundle)
  "js/track/core/build-run.js", // TrackBuildRun: call time only (Tracks.build/buildPaced create it; building() is false until then)
  "js/track/core/start-line.js", // TrackStartLine: call time only (Tracks.buildSteps' trim lap)
  "js/track/core/pit-mesh.js", // TrackPitMesh: call time only (TrackMesh forwards; destructures eager TrackMesh/TrackGeom at eval). the garage exterior's entry awaits ensureScenery for it (#9574)
  "js/track/scenery/landforms.js",
  "js/track/scenery/nature.js",
  "js/track/scenery/stands.js",
  "js/track/scenery/structures.js",
  "js/track/scenery/facade.js",
  "js/track/scenery/city.js",
  "js/track/scenery/identity.js",
  "js/track/scenery/pit-bays.js", // SceneryPitBays: SceneryPits reads the cache while it evaluates (#7927 m3c)
  "js/track/scenery/pits.js",
  "js/track/scenery/venue.js",
  "js/track/scenery/guards.js",
  "js/track/scenery/api-wrap.js",
  "js/track/scenery/region.js",
  "js/track/scenery/detail.js", // TrackDetail: crowd figures, dense trees, kerb profile, far terrain for the detail tiers above ULTRA
  "js/track/scenery/cell-grid.js", // SceneryCellGrid: the mass/barrier XZ hash build-props reads at call time (#9285 m1)
  "js/track/scenery/lamps.js", // SceneryLamps: the lamp registries and mast fill build-props reads at call time (#9285 m3)
  "js/track/scenery/festive-lights.js", // SceneryFestive: the festive bulb strings build-props hangs after the pit complex (#15115)
  "js/track/scenery/water.js", // SceneryWater: the water block build-props reads at call time (#9285 m2)
  "js/track/scenery/baked-models.js", // SceneryBakedModels: bakedModel / flushModels build-props creates per build (#9573 m1)
  "js/track/scenery/ad-graphics.js", // SceneryAds: sponsor wordmarks on walls and boards, created by build-props per build (#15313)
  "js/track/scenery/build-props.js",
  "js/camera/flyby-shots-data.js", // FlybyShotsData: the shipped DEFAULT shot table. Eval-time input of flyby-seq, so it stays before it
  "js/camera/flyby-marks.js", // FlybyMarks: landmarks, bounds, corners (#9278 m1). Eval-time input of flyby-seq, so it stays immediately before it
  "js/camera/flyby-seq.js", // FlybySeq: menu flyby. FULL until #7965; ensureScenery loads it before the first frame that calls it
];
const LAZY_TRACK_BUILD_EDGES = [
  ["js/render/shared/mesh-detail-subdivide.js", "js/render/shared/mesh-detail.js"],
  ["js/track/scenery/region.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/models.js", "js/track/scenery/circuit-kit.js"],
  ["js/track/scenery/landforms.js", "js/track/scenery/nature.js"],
  ["js/track/scenery/stands.js", "js/track/scenery/structures.js"],
  ["js/track/scenery/facade.js", "js/track/scenery/city.js"],
  ["js/track/scenery/api-wrap.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/nature.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/structures.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/city.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/identity.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/pit-bays.js", "js/track/scenery/pits.js"],
  ["js/track/scenery/pits.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/venue.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/guards.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/themes.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/landmark-kit.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/circuit-kit.js", "js/track/scenery/build-props.js"],
  ["js/track/core/hidden-faces.js", "js/track/scenery/build-props.js"],
  ["js/track/scenery/models.js", "js/track/scenery/build-props.js"],
  ["js/camera/flyby-shots-data.js", "js/camera/flyby-seq.js"],
  ["js/camera/flyby-marks.js", "js/camera/flyby-seq.js"],
];

// MULTIPLAYER (js/net/*). 241 KB of WebRTC — nostr/rendezvous signalling, SDP,
// QR, the transport, handshake, snapshot codec, session, netplay and the VS
// FRIEND lobby — that a solo session never runs a byte of. The biggest single
// block left on the boot wall, and the one that most players never touch.
//
// Unlike js/data this CANNOT simply be absent: netPlay is called at 20 sites in
// js/game.js and only three of them are `netPlay && …` guarded — netPlay.tick
// is in the frame loop. So game.js holds an INERT STUB from boot and swaps in
// the real objects when VS FRIEND opens; see NET_INERT there, and the guard in
// load-order.test.mjs that derives the stub's required surface from the call
// sites rather than from a hand-written roster.
const LAZY_NET = [
  "js/net/bytes.js",        // NetBytes: the one base64url/hex/ascii home (call-time binding, no edge)
  "js/net/nostr.js",
  "js/net/rendezvous.js",
  "js/net/sdp.js",
  "js/net/qr.js",
  "js/net/scan.js",
  "js/net/ice.js",        // NetIce: STUN/TURN list; create() per transport evaluation
  "js/net/transport.js",
  "js/net/transport-rtc.js", // NetRtc: the WebRTC wire; NetTransport.rtc binds it at call time (#7928 m9)
  "js/net/handshake.js",
  "js/net/lobby-codes.js",  // LobbyCodes: paste/copy/share/scan/QR for invite+answer (before lobby)
  "js/net/lobby-roster.js", // LobbyRoster: the room roster's stateless DOM leaves (before lobby)
  "js/net/lobby-settings.js", // LobbySettings: SETTINGS normalise + custom-circuit wire (#1587/#1655)
  "js/net/interp.js",       // NetInterp: rival smoothing; NetSnapshot.createInterp forwards
  "js/net/snapshot.js",
  "js/net/wire-schema.js",  // NetWire: every reliable event's size/decode/role/rate row (#6859); before its readers
  "js/net/session.js",
  "js/net/quali-wire.js",   // QualiWire: QUALI/QLIVE validation; NetPlay calls create(EV) at eval
  "js/net/strategy-wire.js", // StrategyWire: tyre/pit codec; NetPlay calls create() at eval
  "js/net/spectate.js",
  "js/net/netplay.js",
  "js/net/lobby.js",
  // PHONE AS CONTROLLER rides the same wire (rtc + handshake + rendezvous), so
  // it loads with the stack and ships in the same precache group. The codec
  // and the phone page evaluate before the session (eval-time destructure).
  // controller.html's CONTROLLER subset below carries the same three.
  "js/input/phone-pad-codec.js",
  "js/ui/touch-button-settings.js", // Phone wheel editor, also loaded directly by Controls.
  "js/input/phone-pad-page.js",
  "js/input/phone-pad.js",
  "js/net/phone-pairing-ui.js", // Desktop pairing surface; controller.html only loads the wheel.
];

// WORKER SCRIPTS: no <script> tag and never injected into the page — each is
// a `new Worker(url)` entry that importScripts its own list. build-worker.js
// runs the unchanged Tracks.build off the main thread (PROTOTYPE, behind
// apex26.buildWorker; js/track/build-client.js is its page side) and imports
// TRACK_VM, which js/roster.js carries expanded for it.
const LAZY_WORKER = [
  "js/track/build-worker.js",
  "js/workers/bitmap-decode-worker.js",
];

// THE BUILD WORKER'S OWN EXTRAS, imported after TRACK_VM. NOT TRACK_VM itself:
// every Node VM build (verify-track, the audits, the VM tests) reads TRACK_VM
// and runs `assets: false` by design, so adding assets.js there would change
// what every one of them builds. The worker is a browser build and must match
// the page's: without assets.js, bakedModel() returned false in the worker and
// a background build shipped none of the baked pack models (procedural boxes
// where the main-thread build stamps the real ones).
const TRACK_WORKER_EXTRA = [
  "js/render/shared/assets.js",
  "js/render/shared/frustum.js",
  "js/render/shared/chunk-bins.js",
  "js/render/three/tlx-util.js", // chunked reads tlxPack / tlxPad4 through TLXUtil at eval
  "js/render/three/tlx-chunked.js",
];

// controller.html (the PHONE AS CONTROLLER page, a root page like bench.html)
// <script> subset, in order: the signalling + transport half of js/net, the
// shared roll math, the pad module, and persistent screen arrangement.
const CONTROLLER = [
  "js/ui/companion-return.js",
  "js/core/log.js",
  "js/core/dev-flags.js",
  "js/core/hash32.js",      // NetHandshake.offerId: the answer names the offer it answers
  "js/net/bytes.js",
  "js/net/nostr.js",
  "js/net/rendezvous.js",
  "js/net/sdp.js",
  "js/net/ice.js",          // before transport: it calls NetIce.create() at eval
  "js/net/transport.js",
  "js/net/transport-rtc.js", // NetRtc: the pad's wire is rtc()
  "js/net/handshake.js",
  "js/net/scan.js",         // the pairing screen's SCAN QR CODE (jsQR is injected on demand)
  "js/input/tilt-roll.js",
  "js/input/pedal-travel.js", // the phone wheel's pedals share hold-buttons' travel numbers
  "js/input/controller-profiles.js", // named button profiles shared with Controls
  "js/input/touch-button-actions.js",
  "js/ui/touch-button-settings.js",
  "js/input/phone-pad-codec.js",
  "js/input/haptics.js", // navCanVibrate + buzz, shared with the game page
  "js/input/phone-pad-page.js",
  "js/input/phone-pad.js",
  ...COMPANION_TAIL,
];
// Eval-time pairs, moved verbatim from HARD_EDGES. Listed, not derived: unlike
// the data hub these are a real graph (rendezvous needs nostr, handshake needs
// sdp, session needs snapshot, the lobby needs qr/scan/rendezvous/lobby-codes),
// not one module gathering the rest.
const LAZY_NET_EDGES = [
  ["js/net/ice.js", "js/net/transport.js"], // transport calls NetIce.create() while evaluating
  ["js/net/interp.js", "js/net/snapshot.js"], // createInterp forwards at call time; keep the codec's dependency ordered
  ["js/net/snapshot.js", "js/net/session.js"],
  ["js/net/quali-wire.js", "js/net/netplay.js"], // NetPlay calls QualiWire.create(EV) while evaluating
  ["js/net/wire-schema.js", "js/net/quali-wire.js"], // QualiWire.create reads NetWire as NetPlay evaluates (so netplay and lobby follow it too)
  ["js/net/strategy-wire.js", "js/net/netplay.js"], // NetPlay calls StrategyWire.create() while evaluating
  ["js/net/spectate.js", "js/net/netplay.js"],
  ["js/net/sdp.js", "js/net/handshake.js"],
  ["js/net/qr.js", "js/net/lobby-codes.js"],
  ["js/net/qr.js", "js/net/lobby.js"],
  ["js/net/rendezvous.js", "js/net/lobby.js"],
  ["js/net/nostr.js", "js/net/rendezvous.js"],
  ["js/net/scan.js", "js/net/lobby-codes.js"],
  ["js/net/scan.js", "js/net/lobby.js"],
  ["js/net/handshake.js", "js/net/lobby-codes.js"],
  ["js/net/lobby-codes.js", "js/net/lobby.js"],
  ["js/net/lobby-roster.js", "js/net/lobby.js"],   // lobby destructures LobbyRoster inside create(), which game.js evals
  ["js/net/lobby-settings.js", "js/net/lobby.js"], // lobby destructures LobbySettings inside create()
  ["js/input/phone-pad-codec.js", "js/input/phone-pad.js"], // session destructures PhonePadCodec at eval
  ["js/input/phone-pad-page.js", "js/input/phone-pad.js"],  // session destructures PhonePadPage at eval
  ["js/input/phone-pad-codec.js", "js/input/phone-pad-page.js"], // the page destructures HELD/DASH from PhonePadCodec at eval
];

const DEFERRED_EDGES = [
  // GLSL files interpolate GLXChunks at evaluation, then core destructures
  // their exports. The pass modules/chunked subsystem precede core init.
  ...["glsl-lit", "glsl-sky", "glsl-fx", "glsl-post"].map((name) =>
    ["js/render/glx/shaders/glsl-chunks.js", `js/render/glx/shaders/${name}.js`]),
  ...["glsl-lit", "glsl-sky", "glsl-fx", "glsl-post"].map((name) =>
    [`js/render/glx/shaders/${name}.js`, "js/render/glx/glx.js"]),
  ...["post", "shadow", "chunked", "soft", "materials", "gpu-timer", "texledger"].map((name) =>
    [`js/render/glx/${name}.js`, "js/render/glx/glx.js"]),
  ["js/render/webgpu/wgsl-chunks.js", "js/render/webgpu/wgsl-post.js"], // string concat at eval
  ["js/render/webgpu/wgsl-chunks.js", "js/render/webgpu/wgsl-fx.js"],
  ["js/render/webgpu/wgsl-post.js", "js/render/webgpu/wgx-post.js"],
  ["js/render/webgpu/wgsl-fx.js", "js/render/webgpu/wgx.js"],
  ["js/render/webgpu/wgx-shadow.js", "js/render/webgpu/wgx.js"],
  ["js/render/webgpu/wgx-chunked.js", "js/render/webgpu/wgx.js"],
  ["js/render/webgpu/wgx-post.js", "js/render/webgpu/wgx.js"],
  ["js/render/webgpu/wgx-roadlut.js", "js/render/webgpu/wgx.js"],   // wgx.js destructures WGXRoadLut at eval
  ["js/render/webgpu/wgx-debug-labels.js", "js/render/webgpu/wgx.js"], // WGXDebugLabels.install(device) after requestDevice
  ["js/render/three/tsl-chunks.js", "js/render/three/tsl-lit.js"],
  ["js/render/three/tsl-lit.js", "js/render/three/tlx.js"],
  ["js/render/three/tsl-sky.js", "js/render/three/tlx.js"],      // TLX.create invokes TLXShaders.sky
  ["js/render/three/tsl-fx.js", "js/render/three/tlx.js"],       // TLX.create invokes TLXShaders.fx
  ["js/render/three/tlx-shadow.js", "js/render/three/tlx.js"],   // TLX.create invokes TLXShaders.shadowSys
  ["js/render/three/tlx-chunked.js", "js/render/three/tlx.js"],  // TLX.create invokes TLXShaders.chunked
  ["js/render/three/tsl-post.js", "js/render/three/tlx-post.js"], // postChain invokes TLXShaders.post
  ["js/render/three/tlx-post.js", "js/render/three/tlx.js"],     // TLX.create invokes TLXShaders.postChain
  ["js/render/three/tlx-util.js", "js/render/three/tlx-chunked.js"], // chunked reads tlxPack / tlxPad4 at eval
  ["js/render/three/tlx-util.js", "js/render/three/tlx-shadow.js"],   // shadowSys reads latches through TLXUtil
  ["js/render/three/tlx-util.js", "js/render/three/tlx-post-discard.js"], // postDiscard reads its latch through TLXUtil
  ["js/render/three/tlx-util.js", "js/render/three/tlx-matpack.js"],  // matpack reads tlxPackAsync through TLXUtil
  ["js/render/three/tlx-util.js", "js/render/three/tlx-mirror.js"],   // mirror reads its latches through TLXUtil
  ["js/render/three/tlx-util.js", "js/render/three/tlx.js"],     // tlx.js destructures TLXUtil at eval
  ["js/render/three/tlx-texpool.js", "js/render/three/tlx.js"],  // tlx.js calls TLXTexPool.create at TLX.create
  ["js/render/three/tlx-texhandle.js", "js/render/three/tlx.js"],  // tlx.js calls TLXTexHandle.create at TLX.create
  ["js/render/three/tlx-debug.js", "js/render/three/tlx.js"],     // TLX.create calls TLXDebug.create for __tlx
  ["js/render/three/tlx-warmprobe.js", "js/render/three/tlx.js"], // TLX.create calls TLXWarmProbe.create
  ["js/render/three/tlx-mirror-release.js", "js/render/three/tlx.js"], // TLX.create calls TLXMirrorRelease.create
  ["js/render/shared/soft-waiters.js", "js/render/three/tlx-softblit.js"], // notify / await at call time
  ["js/render/three/tlx-softblit.js", "js/render/three/tlx.js"], // TLX.create calls TLXSoftBlit.create
];

// Named paths for direct single-file consumers (tests/tools that load one
// source file by path). When a file moves, update it here and every consumer
// follows automatically.
const PATHS = {
  GAME: "js/game.js",                   // the entry: last FULL tag, owner of `const G`
  GLX: "js/render/glx/glx.js",              // the shipped renderer (game-vm.cjs stubs it)
  APEX_API: "js/agent/apex.js",          // the __apex dev API (LAZY_AGENT; game-vm.cjs hooks ApexApi.create)
  TRACKS_ENGINE: "js/track/tracks.js",
  GLX_CHUNKS: "js/render/glx/shaders/glsl-chunks.js",
  LAMP_CHUNKS: "js/render/shared/lamp-chunks.js",
  FRUSTUM: "js/render/shared/frustum.js",
  GLX_SHADERS_LIT: "js/render/glx/shaders/glsl-lit.js",
  GLX_SHADERS_POST: "js/render/glx/shaders/glsl-post.js", // grade/composite GLSL (image-grade-shaders.test.mjs)
  LIGHT_BUDGET: "js/render/shared/light-budget.js",
  POST_COMMON: "js/render/shared/post-common.js",
  WGSL_CHUNKS: "js/render/webgpu/wgsl-chunks.js",
  WGSL_POST: "js/render/webgpu/wgsl-post.js",
  WGX_SHADOW: "js/render/webgpu/wgx-shadow.js",
  WGX_CHUNKED: "js/render/webgpu/wgx-chunked.js",
  WGX_POST: "js/render/webgpu/wgx-post.js",
  WGX_ROADLUT: "js/render/webgpu/wgx-roadlut.js",
  WGX_DEBUG_LABELS: "js/render/webgpu/wgx-debug-labels.js",
  WGX: "js/render/webgpu/wgx.js",
  APEX_GPU_CAPTURE: "js/agent/apex-gpu-capture.js",
  INST_CELLS: "js/render/shared/inst-cells.js",
  GLTF: "js/render/shared/gltf.js",
  ASSETS: "js/render/shared/assets.js",
  TRACK_SPACE: "js/track/core/space.js",
  TRACK_SURFACE: "js/track/core/surface.js",
  TRACK_MODELS: "js/track/scenery/models.js",
  SCENERY_THEMES: "js/track/scenery/themes.js",
  LANDMARK_KIT: "js/track/scenery/landmark-kit.js",
  CIRCUIT_KIT: "js/track/scenery/circuit-kit.js",
};

const circuitPath = (id) => `${CIRCUITS_DIR}/${id}.js`;
const sceneryPath = (id) => `${SCENERY_DIR}/${id}.js`;
// Authored def filenames in CIRCUITS_DIR (excludes GENERATED meta.js and docs).
const isCircuitDefFile = (name) => typeof name === "string" && name.endsWith(".js") && name !== "meta.js";


// Files moved by tools/gen/move-tree.mjs, old -> new, kept for ONE release so
// tools/ci/deploy.mjs can name the new path when another session's edit to the
// old one conflicts. Prune entries once every in-flight branch has rebased.
const MOVED = {
  "js/race/wx-hash.js": "js/race/rain-cells.js",     // folded: WxHash.fnv01 is RainCells.h01 (2026-11-10, boot headroom)
  "js/camera/drive-lens.js": "js/camera/feel.js",     // folded: DriveLens is CamFeel.lens
  "js/ui/debris-opts.js": "js/ui/post-fx-opts.js",    // folded: DebrisOpts is PostFxOpts.debris
  "tools/capture/probe-page.mjs": "tools/shot/probe-page.mjs",         // tools/capture/ folded into tools/shot/ 2026-09-10
  "tools/capture/garage-interior.mjs": "tools/shot/garage-interior.mjs",
  "tools/capture/apex-capture.mjs": "tools/shot/apex-capture.mjs",
  "tools/capture/backend-compare.mjs": "tools/shot/backend-compare.mjs",
  "tools/capture/baked-scenery.mjs": "tools/shot/baked-scenery.mjs",
  "tools/capture/motion-capture.mjs": "tools/shot/motion-capture.mjs",
  "tools/capture/shot.mjs": "tools/shot/shot.mjs",
  "tools/apex-eval.mjs": "tools/shot/apex-eval.mjs",
  "tools/agent.mjs": "tools/shot/agent.mjs",
  "tools/profile-gameloop.mjs": "tools/shot/profile-gameloop.mjs",
  "tools/repro-shot.mjs": "tools/shot/repro-shot.mjs",
  "tools/gfx-probe.mjs": "tools/gfx/gfx-probe.mjs",
  "tools/gpu-census.mjs": "tools/gfx/gpu-census.mjs",
  "tools/gpu-game-check.mjs": "tools/gfx/gpu-game-check.mjs",
  "tools/wgpu-flag-test.mjs": "docs/archive/tools/gfx/wgpu-flag-test.mjs",
  "tools/wgx-capture.mjs": "tools/gfx/wgx-capture.mjs",
  "tools/wgx-shot.mjs": "tools/gfx/wgx-shot.mjs",
  "tools/wgx-validate.mjs": "tools/gfx/wgx-validate.mjs",
  "tools/wgx-vid-repro.mjs": "docs/archive/tools/gfx/wgx-vid-repro.mjs",
  "tools/tlx-pack-check.cjs": "tools/gfx/tlx-pack-check.cjs",
  "tools/road-lut-census.mjs": "tools/gfx/road-lut-census.mjs",
  "tools/glx-call-census.mjs": "tools/gfx/glx-call-census.mjs",
  "tools/ssr-probe.mjs": "tools/gfx/ssr-probe.mjs",
  "tools/gltf-selftest.mjs": "tools/gfx/gltf-selftest.mjs",
  "tools/chunk-reach.cjs": "tools/gfx/chunk-reach.cjs",
  "tools/chunk-share-census.mjs": "tools/gfx/chunk-share-census.mjs",
  "tools/mcp-cli.mjs": "tools/mcp/mcp-cli.mjs",
  "tools/mcp-smoke.mjs": "tools/mcp/mcp-smoke.mjs",
  "tools/probe-mcp.py": "tools/mcp/probe-mcp.py",
  "tools/chrome-devtools-mcp.sh": "tools/mcp/chrome-devtools-mcp.sh",
  "tools/playwright-mcp.sh": "tools/mcp/playwright-mcp.sh",
  "tools/apex-tools-mcp.mjs": "tools/mcp/apex-tools-mcp.mjs",
  "tools/apex-tools-mcp.sh": "tools/mcp/apex-tools-mcp.sh",
  "tools/apex-tools-mcp.json": "tools/mcp/apex-tools-mcp.json",
  "tools/cdmcp-bg.mjs": "tools/mcp/cdmcp-bg.mjs",
  "tools/cdmcp-cli.py": "tools/mcp/cdmcp-cli.py",
  "tools/cdmcp-lamps.py": "tools/mcp/cdmcp-lamps.py",
  "tools/cdmcp-lamps-tune.py": "tools/mcp/cdmcp-lamps-tune.py",
  "tools/cdmcp-measure.py": "tools/mcp/cdmcp-measure.py",
  "tools/apex-report.js": "tools/mcp/apex-report.js",
  "tools/report-server.mjs": "tools/mcp/report-server.mjs",
  "tools/ui-readable-survey-mcp.py": "docs/archive/tools/ui-readable-survey-mcp.py",
  "tools/verify-track.cjs": "tools/track/verify-track.cjs",
  "tools/track-verts.cjs": "tools/track/track-verts.cjs",
  "tools/graph-parity.cjs": "tools/track/graph-parity.cjs",
  "tools/float-audit.cjs": "tools/track/float-audit.cjs",
  "tools/float-baseline.json": "tools/track/float-baseline.json",
  "tools/clip-audit.cjs": "tools/track/clip-audit.cjs",
  "tools/clip-baseline.json": "tools/track/clip-baseline.json",
  "tools/coplanar-audit.cjs": "tools/track/coplanar-audit.cjs",
  "tools/coplanar-baseline.json": "tools/track/coplanar-baseline.json",
  "tools/survey-track.mjs": "tools/track/survey-track.mjs",
  "tools/measure-props-over-road.mjs": "tools/track/measure-props-over-road.mjs",
  "tools/startline-probe.cjs": "tools/track/startline-probe.cjs",
  "tools/startline-snap.cjs": "tools/track/startline-snap.cjs",
  "tools/aero-zone-turns.cjs": "tools/track/aero-zone-turns.cjs",
  "tools/rotate-markings.cjs": "tools/track/rotate-markings.cjs",
  "tools/import-circuit-path.mjs": "tools/track/import-circuit-path.mjs",
  "tools/refresh-f1-circuit-reference.mjs": "tools/track/refresh-f1-circuit-reference.mjs",
  "tools/track-accuracy-validator.mjs": "tools/track/track-accuracy-validator.mjs",
  "tools/audit-parts.mjs": "tools/car/audit-parts.mjs",
  "tools/parts-sweep.mjs": "tools/car/parts-sweep.mjs",
  "tools/parts-ladder.mjs": "tools/car/parts-ladder.mjs",
  "tools/crest-sweep.mjs": "tools/car/crest-sweep.mjs",
  "tools/logo-authored-sweep.mjs": "tools/car/logo-authored-sweep.mjs",
  "tools/trace-logo.mjs": "tools/car/trace-logo.mjs",
  "tools/cockpit-pale-sweep.mjs": "tools/car/cockpit-pale-sweep.mjs",
  "tools/career-economy.mjs": "tools/car/career-economy.mjs",
  "tools/layout-audit.mjs": "tools/ui/layout-audit.mjs",
  "tools/menu-capture.mjs": "tools/ui/menu-capture.mjs",
  "tools/menu-screens.mjs": "tools/ui/menu-screens.mjs",
  "tools/ui-scale-axis.mjs": "tools/ui/ui-scale-axis.mjs",
  "tools/circuit-axis.mjs": "tools/ui/circuit-axis.mjs",
  "tools/fit-audit.mjs": "tools/ui/fit-audit.mjs",
  "tools/css-play.mjs": "tools/ui/css-play.mjs",
  "tools/lighting-tuner-sweep.mjs": "tools/lighting/lighting-tuner-sweep.mjs",
  "tools/slider-effect.mjs": "tools/lighting/slider-effect.mjs",
  "tools/slider-effect-live.mjs": "tools/lighting/slider-effect-live.mjs",
  "tools/slider-effect-view.py": "tools/lighting/slider-effect-view.py",
  "tools/look-survey-sheet.py": "tools/lighting/look-survey-sheet.py",
  "tools/harness.mjs": "tools/lib/harness.mjs",
  "tools/output-paths.mjs": "tools/lib/output-paths.mjs",
  "tools/game-vm.cjs": "tools/lib/game-vm.cjs",
  "tools/track-build-vm.cjs": "tools/lib/track-build-vm.cjs",
  "tools/webgpu-chrome-args.cjs": "tools/lib/webgpu-chrome-args.cjs",
  "tools/gen-lib.mjs": "tools/gen/gen-lib.mjs",
  "tools/gen-shell.mjs": "tools/gen/gen-shell.mjs",
  "tools/gen-arch-table.mjs": "tools/gen/gen-arch-table.mjs",
  "tools/gen-hooks-table.mjs": "tools/gen/gen-hooks-table.mjs",
  "tools/gen-slider-doc.mjs": "tools/gen/gen-slider-doc.mjs",
  "tools/gen-tools-readme.mjs": "tools/gen/gen-tools-readme.mjs",
  "tools/move-tree.mjs": "tools/gen/move-tree.mjs",
  "tools/assets.mjs": "tools/gen/assets.mjs",
  "tools/import-models.mjs": "tools/gen/import-models.mjs",
  "tools/synth-models.mjs": "tools/gen/synth-models.mjs",
  "tools/bake-elevation.mjs": "tools/gen/bake-elevation.mjs",
  "tools/run-playwright.mjs": "tools/ci/run-playwright.mjs",
  "tools/test-bg.mjs": "tools/ci/test-bg.mjs",
  "tools/tooling-fast.mjs": "tools/ci/tooling-fast.mjs",
  "tools/verify-change.mjs": "tools/ci/verify-change.mjs",
  "tools/pick-tests.mjs": "tools/ci/pick-tests.mjs",
  "tools/pick-unit-slices.mjs": "tools/ci/pick-unit-slices.mjs",
  "tools/select-specs.mjs": "tools/ci/select-specs.mjs",
  "tools/select-budget.mjs": "tools/ci/select-budget.mjs",
  "tools/select-recall.mjs": "tools/ci/select-recall.mjs",
  "tools/junit-failed.mjs": "tools/ci/junit-failed.mjs",
  "tools/ci-coverage.mjs": "tools/ci/ci-coverage.mjs",
  "tools/ci-verdict.mjs": "tools/ci/ci-verdict.mjs",
  "tools/behind-ship.mjs": "tools/ci/behind-ship.mjs",
  "tools/ci-resolve-before.sh": "tools/ci/ci-resolve-before.sh",
  "tools/ci-select-specs-step.sh": "tools/ci/ci-select-specs-step.sh",
  "tools/test-coverage-audit.mjs": "tools/ci/test-coverage-audit.mjs",
  "tools/test-observed.mjs": "tools/ci/test-observed.mjs",
  "tools/test-honesty.mjs": "tools/ci/test-honesty.mjs",
  "tools/assert-audit.mjs": "tools/ci/assert-audit.mjs",
  "tools/fixture-consumer-audit.mjs": "tools/ci/fixture-consumer-audit.mjs",
  "tools/playwright-occupancy.mjs": "tools/ci/playwright-occupancy.mjs",
  "tools/deploy.mjs": "tools/ci/deploy.mjs",
  "tools/bump-cache.mjs": "tools/ci/bump-cache.mjs",
  "tools/check-gctx.mjs": "tools/check/check-gctx.mjs",
  "tools/scan-globals.mjs": "tools/check/scan-globals.mjs",
  "tools/cross-file-paths.mjs": "tools/check/cross-file-paths.mjs",
  "tools/evaluate-scope-lint.mjs": "tools/check/evaluate-scope-lint.mjs",
  "tools/wait-polling-lint.mjs": "tools/check/wait-polling-lint.mjs",
  "tools/vstd-lint.mjs": "tools/check/vstd-lint.mjs",
  "tools/ratchets.mjs": "tools/check/ratchets.mjs",
  "tools/bloat-scan.mjs": "tools/check/bloat-scan.mjs",
  "tools/trim-comments.mjs": "tools/check/trim-comments.mjs",
  "tools/extract-module.mjs": "tools/check/extract-module.mjs",
  "tools/quick-validate.mjs": "tools/check/quick-validate.mjs",
  "tools/offline-precache-check.cjs": "tools/check/offline-precache-check.cjs",
  "tools/check-physics.mjs": "tools/check/check-physics.mjs",
  "tools/physics-tune-sweep.mjs": "tools/check/physics-tune-sweep.mjs",
  "tools/audio-test.cjs": "tools/check/audio-test.cjs",
  "tools/install-browsers.sh": "tools/env/install-browsers.sh",
  "tools/cloud-agent-install.sh": "tools/env/cloud-agent-install.sh",
  "js/render/lamp-chunks.js": "js/render/shared/lamp-chunks.js",
  "js/render/assets.js": "js/render/shared/assets.js",
  "js/render/gltf.js": "js/render/shared/gltf.js",
  "js/render/glx.js": "js/render/glx/glx.js",
  "js/render/shaders/chunks.js": "js/render/glx/shaders/glsl-chunks.js",
  "js/render/shaders/fx.js": "js/render/glx/shaders/glsl-fx.js",
  "js/render/shaders/lit.js": "js/render/glx/shaders/glsl-lit.js",
  "js/render/shaders/post.js": "js/render/glx/shaders/glsl-post.js",
  "js/render/shaders/sky.js": "js/render/glx/shaders/glsl-sky.js",
  "js/track/spline.js": "js/track/core/spline.js",
  "js/track/mesh.js": "js/track/core/mesh.js",
  "js/track/surface.js": "js/track/core/surface.js",
  "js/track/space.js": "js/track/core/space.js",
  "js/track/geom.js": "js/track/core/geom.js",
  "js/track/scenery-city.js": "js/track/scenery/city.js",
  "js/track/scenery-nature.js": "js/track/scenery/nature.js",
  "js/track/scenery-structures.js": "js/track/scenery/structures.js",
  "js/track/scenery-identity.js": "js/track/scenery/identity.js",
  "js/track/graph.js": "js/track/scenery/graph.js",
  "js/track/models.js": "js/track/scenery/models.js",
  "js/track/themes.js": "js/track/scenery/themes.js",
  "js/track/circuit-kit.js": "js/track/scenery/circuit-kit.js",
  "js/track/landmark-kit.js": "js/track/scenery/landmark-kit.js",
  "js/track/scenery-data.js": "js/track/scenery/data.js",
  "js/game/uilayers.js": "js/ui/layers.js",
  "js/game/topmodal.js": "js/ui/modal.js",
  "js/game/menunav.js": "js/ui/menu-nav.js",
  "js/game/scrollfade.js": "js/ui/scroll-fade.js",
  "js/game/sheetshape.js": "js/ui/sheet-shape.js",
  "js/game/ariastate.js": "js/ui/aria-state.js",
  "js/game/css-zoom.js": "js/ui/css-zoom.js",
  "js/game/hud.js": "js/ui/hud.js",
  "js/game/menus.js": "js/ui/select-screen.js",
  "js/game/results.js": "js/ui/results-sheet.js",
  "js/game/settings-nav.js": "js/ui/settings-tabs.js",
  "js/game/ui-scale.js": "js/ui/scale.js",
  "js/game/dock-layout.js": "js/ui/dock-layout.js",
  "js/track/maps.js": "js/ui/track-maps.js",
  "js/game/garage-scene.js": "js/garage/scene.js",
  "js/game/setup-ui.js": "js/garage/setup-sheet.js",
  "js/game/carmesh.js": "js/car/car-mesh.js",
  "js/car/teams.js": "js/data/teams.js",
  "js/car/driver-ratings.js": "js/data/driver-ratings.js",
  "js/game/apex.js": "js/agent/apex.js",
  "js/game/agentview.js": "js/agent/agentview.js",
  "js/game/agentview-raster.js": "js/agent/agentview-raster.js",
  "js/game/particles.js": "js/fx/particles.js",
  "js/game/skidmarks.js": "js/fx/skidmarks.js",
  "js/game/quali-sheet.js": "js/ui/quali-sheet.js",
  "js/game/light-store.js": "js/lighting/profiles.js",
  "js/game/light-presets.js": "js/lighting/presets.js",
  "js/game/atmosphere.js": "js/lighting/atmosphere.js",
  "js/game/tuner.js": "js/lighting/tuner-panel.js",
  "js/game/cameras.js": "js/camera/vantage.js",
  "js/game/cam-tune.js": "js/camera/offsets.js",
  "js/game/cam-modes.js": "js/camera/mode-switch.js",
  "js/game/cam-tuner.js": "js/camera/tuner-panel.js",
  "js/game/photomode.js": "js/camera/photo-cam.js",
  "js/game/cockpit-opts.js": "js/camera/cockpit-opts.js",
  "js/game/audio.js": "js/audio/engine.js",
  "js/game/audio-panel.js": "js/audio/panel.js",
  "js/game/music-lib.js": "js/audio/music-lib.js",
  "js/game/spotify.js": "js/audio/spotify.js",
  "js/game/perf.js": "js/perf/governor.js",
  "js/game/loop-health.js": "js/perf/loop-health.js",
  "js/game/gfx-quality.js": "js/perf/quality-preset.js",
  "js/game/metrics.js": "js/perf/metrics-overlay.js",
  "js/game/gfx-debug.js": "js/perf/gfx-debug-overlay.js",
  "js/game/input.js": "js/input/input.js",
  "js/game/steer-tuning.js": "js/input/steer-tuning.js",
  "js/game/lighting-knobs.js": "js/lighting/knobs.js",
  "js/game/track-lights.js": "js/lighting/track-lights.js",
  "js/game/frame-lights.js": "js/lighting/frame-lights.js",
  "js/game/lighting.js": "js/lighting/lighting.js",
  "js/game/renderer-picker.js": "js/perf/renderer-picker.js",
  "js/log.js": "js/core/log.js",
  "js/mat4.js": "js/core/mat4.js",
  "js/game/store.js": "js/core/store.js",
  "js/game/physics-consts.js": "js/physics/consts.js",
  "js/game/ai-drive.js": "js/physics/ai-drive.js",
  "js/game/ai-band.js": "js/physics/ai-band.js",
  "js/game/aerozones.js": "js/physics/aero-zones.js",
  "js/game/bodyattitude.js": "js/physics/body-attitude.js",
  "js/game/brake-cue.js": "js/physics/brake-cue.js",
  "js/game/grip-steer.js": "js/physics/grip-steer.js",
  "js/game/driving-cues.js": "js/audio/driving-cues.js",
  "js/game/debrisworld.js": "js/physics/debris-world.js",
  "js/game/incidentsim.js": "js/physics/incident-sim.js",
  "js/game/racecontrol.js": "js/race/race-control.js",
  "js/game/reliability.js": "js/race/reliability.js",
  "js/game/career.js": "js/career/career.js",
  "js/game/career-ui.js": "js/career/career-ui.js",
  "js/game/season-cal.js": "js/career/season-cal.js",
  "js/game/season-ui.js": "js/career/season-ui.js",
  "js/game/quali.js": "js/race/quali-model.js",
};

// Learn's modal loads only after the title door is used. The iframe requests
// its standalone page and lesson assets without a ScriptLoader version query.
const LAZY_LEARN = ["js/learn-drills/registry.js", "js/learn-drills/drill-card.js", "js/learn-drills/aero.js", "js/ui/learn-door.js", "js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js", "js/learn-drills/lines.js", "js/learn-drills/tyre-heat.js", "js/learn-drills/taper.js", "js/learn-drills/grip.js", "js/learn-drills/torque.js", "js/learn-drills/wake.js", "js/learn-drills/telemetry.js", "js/learn-drills/harvest.js", "js/learn-drills/charge.js", "js/learn-drills/rain-groove.js", "js/learn-drills/dive.js", "js/learn-drills/sim-drill.js", "js/learn-drills/vsc.js", "js/learn-drills/stint.js", "js/learn-drills/undercut.js"];
// DrillFork (#6559 B2): the strategy drills' what-if service, its own bundle, loaded only by a kind:"sim" drill.
// The drill host (LAZY_LEARN, itself lazy) loads it with ScriptLoader as title-menu.js loads LAZY_LEARN, after
// LazyBundles.ensureRaceSession(): no loader in the eager shell, whose bytes are at budget. It reads the coach and
// SimState (LAZY_RACE_SESSION) at call time, never at eval.
const LAZY_DRILL_FORK = ["js/race/drill-fork.js"];
// DebrisPools (#8255): the Rapier debris side-world's pools, spawn / cull, hazard and marble-grip queries and draw.
// DebrisWorld._load (FULL) ensures it through LazyBundles beside the Rapier import, so only a player with DEBRIS on
// fetches it; a failed load leaves debris off, as a Rapier failure does. Nothing reads DebrisPools at eval.
const LAZY_DEBRIS = ["js/physics/debris-pools.js"];
const SW_LEARN = [
  "learn/appearance.js", "learn/replay.js", "learn/replay.css", "learn/sandbox.js", "learn/sandbox.css", "learn/lab-shell.css", "learn/lab-shell.js",
  ...["chassis", "suspension", "deployment", "hybrid", "brake-blend", "tyre-heat",
    "racing-line", "rain", "pit-duel", "stint", "buttons"].flatMap(id => ["learn/" + id + "/index.html", "learn/" + id + "/lab.js"]),
  "learn/braking/index.html", "learn/braking/style.css", "learn/braking/lab.js",
  "learn/aero/index.html", "learn/aero/style.css", "learn/aero/lab.js",
  "learn/vsc/index.html", "learn/vsc/style.css", "learn/vsc/model.js", "learn/vsc/lab.js",
  "learn/telemetry/index.html", "learn/telemetry/style.css", "learn/telemetry/model.js", "learn/telemetry/lab.js",
  "icons/icon-180.png",   // every lesson's rel="icon" (#10996); the shell precaches it too
];

/** Locale manifest only (English players need no locale JSON fetch). */
const SW_LOCALES = ["locales/manifest.json"];

// TIERS — WHEN each file is needed (tier) and WHERE it runs (where). A tier is a loading
// phase, not a feature label: the EARLIEST phase that needs the file (a stub that fronts a
// LAZY group takes that group's tier; a mixed group records its earliest user).
//   tier:  boot (before the first menu paint) | menu | home | garage | race | career | tool
//   where: page (default) | worker | both
// Explicit per path, never by directory: a new FULL file or LAZY_* group with no entry
// fails tests/unit/manifest-tiers.test.mjs, naming it. Deliberately NOT a LAZY_* name:
// bump-cache, load-census, tree-counts, vstd-lint and boot-load-budget sweep /^LAZY_/ keys.
const GROUP_TIERS = {
  "DEFERRED.webgl2": { tier: "boot", where: "page" },
  "DEFERRED.webgpu": { tier: "boot", where: "page" },
  // tlx-chunked.js is also in TRACK_WORKER_EXTRA, so it runs on the page AND in the build worker.
  "DEFERRED.three": { tier: "boot", where: "page", files: { "js/render/three/tlx-util.js": "both", "js/render/three/tlx-chunked.js": "both" } },
  LAZY_LEARN: { tier: "menu", where: "page" },
  LAZY_DRILL_FORK: { tier: "race", where: "page" },
  LAZY_DEBRIS: { tier: "race", where: "page" },
  LAZY_CIRCUIT: { tier: "menu", where: "page" },     // hydrates on pick
  LAZY_SCENERY: { tier: "race", where: "page" },
  LAZY_AGENT: { tier: "tool", where: "page" },
  LAZY_DEV: { tier: "tool", where: "page" },
  LAZY_PERF: { tier: "tool", where: "page" },
  LAZY_REAL_RACE: { tier: "race", where: "page" },
  LAZY_RACE: { tier: "race", where: "page" },
  LAZY_RACE_SESSION: { tier: "race", where: "page" },
  LAZY_GARAGE_EXTERIOR: { tier: "garage", where: "page" },
  LAZY_AUDIO: { tier: "menu", where: "page" },       // first gesture
  LAZY_DATA: { tier: "menu", where: "page" },
  LAZY_NET: { tier: "menu", where: "page" },
  LAZY_WORKER: { tier: "menu", where: "worker" },    // bitmap-decode (menu) and build-worker (race): earliest
  LAZY_EDITOR: { tier: "tool", where: "page" },
  LAZY_XR: { tier: "menu", where: "page" },
  LAZY_CAM_EDITOR: { tier: "tool", where: "page" },
  LAZY_CAREER_UI: { tier: "career", where: "page" },
  LAZY_CAREER: { tier: "career", where: "page" },
  LAZY_UI_PRESETS: { tier: "menu", where: "page" },
  LAZY_SAVES_DATA: { tier: "menu", where: "page" },
  LAZY_GARAGE_SETUP: { tier: "garage", where: "page" },
  LAZY_RESULTS_SHEET: { tier: "race", where: "page" },
  LAZY_GFX_HI: { tier: "home", where: "page" },
  LAZY_PACK_DECODE: { tier: "home", where: "page" },
  LAZY_DECAL_CACHE: { tier: "home", where: "page" },
  LAZY_TRACK_BUILD: { tier: "race", where: "page" },
  OVERLAY_PAGE: { tier: "tool", where: "page" },     // overlay.html's own tags
  TRACK_WORKER_EXTRA: { tier: "race", where: "worker" },
};

// One line per FULL path, in FULL order. Value: a tier, or { tier, where } when where is not page.
const FULL_TIERS = {
    "js/core/log.js": "boot",
    "js/core/dev-flags.js": "boot",
    "js/core/scopes.js": "boot",
    "js/core/mat4.js": "boot",
    "js/core/hash32.js": "boot",
    "js/core/clipboard.js": "boot",
    "js/core/native.js": "boot",
    "js/core/native-download.js": "boot",
    "js/roster.js": "boot",
    "js/core/script-loader.js": "boot",
    "js/core/menu-sheet-gate.js": "boot",
    "js/core/lazy-bundles.js": "boot",
    "js/core/wake-lock.js": "boot",
    "js/render/shared/glx-facade.js": "boot",
    "js/render/shared/light-budget.js": "boot",
    "js/render/shared/post-common.js": "boot",
    "js/render/shared/canvas-css-size.js": "boot",
    "js/render/shared/lamp-chunks.js": "boot",
    "js/render/shared/frustum.js": { tier: "boot", where: "both" },
    "js/render/shared/inst-cells.js": "boot",
    "js/render/shared/vertex-pack.js": "boot",
    "js/render/shared/chunk-bins.js": { tier: "boot", where: "both" },
    "js/perf/gfx-escalation.js": "boot",
    "js/render/gfx.js": "boot",
    "js/render/renderer-boot.js": "boot",
    "js/render/shared/gltf.js": "boot",
    "js/render/shared/assets.js": { tier: "boot", where: "both" },
    "js/render/shared/driving-line.js": "boot",
    "js/data/teams.js": "boot",
    "js/data/driver-ratings.js": "boot",
    "js/data/legends.js": "boot",
    "js/career/team-identity.js": "boot",
    "js/career/save-migrate.js": "boot",
    "js/data/settings-defaults.js": "boot",
    "js/data/garage-defaults.js": "boot",
    "js/core/save-schema-registry.js": "boot",
    "js/core/store.js": "boot",
    "js/core/i18n-pseudo.js": "boot",
    "js/core/i18n.js": "boot",
    "js/core/dom-apply.js": "boot",
    "js/career/restore-points.js": "boot",
    "js/ui/dom.js": "boot",
    "js/ui/title-fx.js": "boot",
    "js/track/core/geom.js": "boot",
    "js/track/core/pit.js": "boot",
    "js/track/scenery/data.js": "boot",
    "js/track/core/space.js": "boot",
    "js/track/core/surface.js": "boot",
    "js/track/core/spline.js": "boot",
    "js/track/core/line.js": "boot",
    "js/track/core/mesh.js": "boot",
    "js/track/core/def.js": "boot",
    "js/track/circuit-meta.js": "boot",
    "js/race/session-stub.js": "race",
    "js/race/session-entry.js": "race",
    "js/race/session-phys.js": "race",
    "js/track/circuit-elevations.js": "boot",
    "js/track/tracks.js": "boot",
    "js/track/build-client.js": "boot",
    "js/workers/bitmap-decode-client.js": "boot",
    "js/ui/track-maps.js": "menu",
    "js/editor/track-themes.js": "boot",
    "js/editor/props.js": "boot",
    "js/editor/custom-tracks.js": "boot",
    "js/car/helmets.js": "garage",
    "js/car/car-geometry.js": "garage",
    "js/car/car-wheels.js": "garage",
    "js/car/car-material-shade.js": "garage",
    "js/car/car-materials.js": "garage",
    "js/car/car-shade.js": "garage",
    "js/car/car-body-geom.js": "garage",
    "js/car/car3d.js": "garage",
    "js/input/tilt-roll.js": "boot",
    "js/input/bindings.js": "boot",
    "js/input/pad-menu.js": "boot",
    "js/input/haptics.js": "boot",
    "js/ui/visual-shift-cues.js": "boot",
    "js/input/pedal-travel.js": "boot",
    "js/input/hold-buttons.js": "boot",
    "js/input/controller-profiles.js": "boot",
    "js/input/input.js": "boot",
    "js/audio/stub.js": "boot",
    "js/car/parts.js": "garage",
    "js/car/liveries.js": "garage",
    "js/car/custom-liveries.js": "garage",
    "js/car/crest-paths.js": "garage",
    "js/car/livery-design.js": "garage",
    "js/car/livery-graphics.js": "garage",
    "js/car/livery-stations.js": "garage",
    "js/car/crest-draw.js": "garage",
    "js/car/liverytex.js": "garage",
    "js/car/ghost.js": "race",
    "js/car/ghost-share.js": "race",
    "js/car/input-ghost.js": "race",
    "js/race/mastery-store.js": "race",
    "js/race/driving-coach-boot.js": "race",
    "js/physics/consts.js": "race",
    "js/lighting/knobs.js": "home",
    "js/lighting/track-lights.js": "home",
    "js/lighting/frame-lights.js": "home",
    "js/lighting/lamp-bake.js": "home",
    "js/lighting/lighting.js": "home",
    "js/lighting/profiles.js": "home",
    "js/car/cockpit-rig.js": "garage",
    "js/car/car-mesh.js": "garage",
    "js/garage/experience.js": "garage",
    "js/garage/scene-prims.js": "garage",
    "js/garage/scene-equipment.js": "garage",
    "js/garage/scene-live.js": "garage",
    "js/garage/scene-dress.js": "garage",
    "js/garage/crew-draw.js": "garage",
    "js/garage/crew-motion.js": "garage",
    "js/garage/crew-service.js": "garage",
    "js/garage/crew-choreo.js": "garage",
    "js/garage/scene-crew.js": "garage",
    "js/garage/pit-crew.js": "race",
    "js/garage/scene.js": "garage",
    "js/garage/arrival.js": "garage",
    "js/garage/surface-inspection.js": "garage",
    "js/car/surface-outline.js": "garage",
    "js/garage/setup-camera.js": "garage",
    "js/garage/prebuild.js": "garage",
    "js/garage/pit-signs.js": "race",
    "js/physics/body-attitude.js": "race",
    "js/fx/particles.js": "race",
    "js/fx/droplets.js": "race",
    "js/lighting/atmosphere.js": "home",
    "js/career/career-planning.js": "career",
    "js/career/career-market.js": "career",
    "js/career/career.js": "career",
    "js/career/season-cal.js": "menu",
    "js/career/badges.js": "menu",
    "js/physics/tyre-model.js": "race",
    "js/physics/grip-steer.js": "race",
    "js/physics/wheel-state.js": "race",
    "js/physics/vehicle.js": "race",
    "js/physics/player-forces.js": "race",
    "js/physics/ai-strategy.js": "race",
    "js/physics/ai-start.js": "race",
    "js/physics/ai-drive.js": "race",
    "js/physics/ai-band.js": "race",
    "js/physics/ai-pace.js": "race",
    "js/physics/ai-corridor.js": "race",
    "js/camera/offsets.js": "race",
    "js/camera/flyby-sight.js": "race",
    "js/camera/flyby-clear.js": "race",
    "js/camera/flyby-panel.js": "race",
    "js/garage/setup-tune.js": "garage",
    "js/race/setup-trial-session.js": "race",
    "js/garage/setup-presets.js": "garage",
    "js/career/career-ui-boot.js": "career",
    "js/career/season-ui.js": "menu",
    "js/ui/flags.js": "menu",
    "js/ui/select-screen.js": "menu",
    "js/ui/loading-card.js": "race",
    "js/ui/loading-screen.js": "race",
    "js/ui/scroll-fade.js": "menu",
    "js/ui/css-zoom.js": "menu",
    "js/ui/ui-shape.js": "menu",
    "js/ui/sheet-shape.js": "menu",
    "js/ui/layers.js": "menu",
    "js/ui/modal.js": "menu",
    "js/ui/menu-nav.js": "menu",
    "js/ui/aria-state.js": "menu",
    "js/ui/setting-row.js": "menu",
    "js/ui/editor-workspace.js": "menu",
    "js/ui/settings-search.js": "menu",
    "js/ui/settings-tabs.js": "menu",
    "js/ui/setting-deps.js": "menu",
    "js/ui/key-binds.js": "menu",
    "js/ui/settings-export.js": "menu",
    "js/physics/aero-zones.js": "race",
    "js/fx/grade-tint.js": "race",
    "js/fx/skidmarks.js": "race",
    "js/fx/car-fx.js": "race",
    "js/race/storm.js": "race",
    "js/race/wind.js": "race",
    "js/race/race-control.js": "race",
    "js/race/overtake-mode.js": "race",
    "js/race/energy-plan.js": "race",
    "js/physics/drive-tune.js": "race",
    "js/race/lap-record.js": "race",
    "js/race/storm-flash.js": "race",
    "js/ui/captions.js": "race",
    "js/race/announce-banner.js": "race",
    "js/race/light-tune-edit.js": "race",
    "js/race/pace-math.js": "race",
    "js/race/sporting-regs.js": "race",
    "js/overlay/feed.js": "race",
    "js/race/broadcast.js": "race",
    "js/overlay/bridge.js": "race",
    "js/overlay/publisher.js": "race",
    "js/camera/director.js": "race",
    "js/race/real-race-boot.js": "race",
    "js/race/rain-cells.js": "race",
    "js/race/weather-arc.js": "race",
    "js/race/forecast.js": "race",
    "js/camera/photo-looks.js": "race",
    "js/camera/photo-kit.js": "race",
    "js/camera/free-cam.js": "race",
    "js/camera/photo-cam.js": "race",
    "js/camera/replay-buf.js": "race",
    "js/camera/results-cam.js": "race",
    "js/lighting/tuner-boot.js": "home",
    "js/camera/cam-tuner-boot.js": "race",
    "js/physics/brake-cue.js": "race",
    "js/input/steer-tuning.js": "boot",
    "js/perf/governor.js": "boot",
    "js/perf/menu-teardown.js": "boot",
    "js/perf/menu-quit-tail.js": "boot",
    "js/perf/loop-health.js": "boot",
    "js/perf/render-rate.js": "boot",
    "js/perf/spans.js": "boot",
    "js/perf/race-entry-profile.js": "race",
    "js/perf/title-warm.js": "boot",
    "js/perf/quality-preset.js": "boot",
    "js/perf/renderer-picker.js": "boot",
    "js/render/shared/compatibility-recovery.js": "boot",
    "js/ui/scale.js": "menu",
    "js/ui/dock-layout.js": "menu",
    "js/camera/cockpit-opts.js": "race",
    "js/camera/cockpit-finishes.js": "race",
    "js/camera/cockpit-preview.js": "race",
    "js/camera/fov-mode.js": "race",
    "js/camera/feel.js": "race",
    "js/ui/driving-line-opts.js": "menu",
    "js/ui/cvd-palette.js": "menu",
    "js/ui/appearance-opts.js": "menu",
    "js/ui/a11y-opts.js": "menu",
    "js/ui/hud-elements.js": "menu",
    "js/ui/hud-tyres.js": "menu",
    "js/ui/hud-damage.js": "menu",
    "js/ui/live-region.js": "menu",
    "js/ui/hud-skin.js": "menu",
    "js/ui/hud-readouts.js": "menu",
    "js/ui/hud-relative.js": "menu",
    "js/ui/hud-rel-energy.js": "menu",
    "js/ui/hud-strategy.js": "menu",
    "js/camera/cam-groups.js": "race",
    "js/ui/hud-layout-pack.js": "menu",
    "js/ui/hud-layout.js": "menu",
    "js/ui/title-layout.js": "menu",
    "js/ui/pause-opts.js": "menu",
    "js/ui/screen-looks.js": "menu",
    "js/ui/post-fx-opts.js": "menu",
    "js/perf/metrics-overlay.js": "menu",
    "js/camera/cam-comfort.js": "race",
    "js/camera/fov-fit.js": "race",
    "js/camera/vantage-ride.js": "race",
    "js/camera/vantage.js": "race",
    "js/camera/cam-picker.js": "race",
    "js/camera/mode-switch.js": "race",
    "js/xr/xr-opts.js": "menu",
    "js/xr/xr-boot.js": "menu",
    "js/ui/hud-minimap.js": "menu",
    "js/ui/hud-radio-lane.js": "menu",
    "js/ui/hud-fit.js": "menu",
    "js/ui/hud.js": "menu",
    "js/ui/results-story.js": "race",
    "js/ui/results-boot.js": "race",
    "js/race/quali-model.js": "menu",
    "js/race/daily-challenge.js": "menu",
    "js/ui/appearance-studio.js": "menu",
    "js/ui/home-world.js": "home",
    "js/ui/photo-studio.js": "menu",
    "js/ui/experience.js": "menu",
    "js/ui/share-code.js": "menu",
    "js/ui/title-menu.js": "menu",
    "js/ui/deep-link.js": "menu",
    "js/ui/title-flow.js": "menu",
    "js/race/quali-net.js": "menu",
    "js/race/race-settings.js": "menu",
    "js/career/custom-team.js": "career",
    "js/ui/onboard.js": "race",
    "js/physics/debris-draw.js": "race",
    "js/physics/debris-world.js": "race",
    "js/physics/incident-sim.js": "race",
    "js/physics/contact-geometry.js": "race",
    "js/physics/collide.js": "race",
    "js/physics/wall-end-face.js": "race",
    "js/physics/wall-clamp.js": "race",
    "js/race/car-fields.js": "race",
    "js/car/field-lod.js": "race",
    "js/car/bounded-cache.js": "race",
    "js/car/car-draw.js": "race",
    "js/render/shared/shadow-pass.js": "boot",
    "js/render/shared/mirror-pass.js": "boot",
    "js/ui/platform-session.js": "menu",
    "js/ui/update-check.js": "menu",
    "js/ui/race-message-history.js": "race",
    "js/ui/controller-profile-controls.js": "menu",
    "js/ui/condition-cue-controls.js": "menu",
    "js/ui/race-mix-controls.js": "menu",
    "js/game.js": "boot",
};

const TIERS = { GROUP_TIERS, FULL_TIERS };

module.exports = {
  MOVED, TIERS,
  SW_LOCALES, SW_LEARN, LAZY_LEARN, LAZY_DRILL_FORK, LAZY_DEBRIS,
  CIRCUITS, CIRCUITS_DIR, CIRCUIT_META, LAZY_CIRCUIT, FULL, CSS, CSS_PRELOAD, CSS_DEFERRED, CSS_ROUTE, SHELL_NOTES, CARVIEW, CONTROLLER, COMPANION_TAIL, OVERLAY_ROSTER, TRACK_VM, HARD_EDGES,
  DEFERRED, DEFERRED_EDGES, LAZY_AGENT, LAZY_EDGES, LAZY_DEV, LAZY_PERF, LAZY_PERF_EDGES, LAZY_REAL_RACE, LAZY_REAL_RACE_EDGES, OVERLAY_PAGE, LAZY_RACE,
  LAZY_RACE_SESSION, LAZY_RACE_SESSION_EDGES, LAZY_GARAGE_EXTERIOR,
  LAZY_AUDIO, LAZY_AUDIO_EDGES,
  LAZY_DATA, LAZY_DATA_EDGES, LAZY_NET, LAZY_NET_EDGES, LAZY_WORKER, TRACK_WORKER_EXTRA, LAZY_EDITOR, LAZY_EDITOR_EDGES,
  LAZY_XR, LAZY_XR_EDGES, LAZY_CAM_EDITOR, LAZY_CAM_EDITOR_EDGES,
  LAZY_CAREER_UI, LAZY_CAREER_UI_EDGES, LAZY_CAREER, LAZY_CAREER_EDGES,
  LAZY_UI_PRESETS, LAZY_UI_PRESETS_EDGES, LAZY_SAVES_DATA, LAZY_SAVES_DATA_EDGES,
  LAZY_GARAGE_SETUP, LAZY_GARAGE_SETUP_EDGES,
  LAZY_RESULTS_SHEET, LAZY_RESULTS_SHEET_EDGES,
  LAZY_GFX_HI, LAZY_GFX_HI_EDGES,
  LAZY_PACK_DECODE, LAZY_PACK_DECODE_EDGES,
  LAZY_DECAL_CACHE, LAZY_DECAL_CACHE_EDGES,
  LAZY_TRACK_BUILD, LAZY_TRACK_BUILD_EDGES,
  SCENERY_DIR, LAZY_SCENERY, sceneryPath,
  PATHS, circuitPath, isCircuitDefFile,
};

// ── CLI (#8055 S4; census #8046 A10): read the manifest without a `node -e` one-liner. Only when run directly, so
// every require() of this file stays silent.
//   node tools/manifest.cjs --keys                       every export: name, kind, size
//   node tools/manifest.cjs --get <KEY>                  the value as JSON (a function prints its source line)
//   node tools/manifest.cjs --get <KEY> --bytes          total bytes of the repo files the value names (keys too)
//   node tools/manifest.cjs --get <KEY> --minus <KEY2> [--bytes]   the files in KEY not in KEY2 (e.g. CSS --minus CSS_DEFERRED)
const KNOWN_FLAGS = ["--keys", "--get", "--bytes", "--minus"];
const CLI_USAGE = "usage: node tools/manifest.cjs --keys | --get <KEY> [--minus <KEY2>] [--bytes]\n" +
  "  --keys            one line per export: name, kind (list/map/function/…), entry count\n" +
  "  --get <KEY>       the value as JSON; --bytes: the summed size of the repo files it names (strings and map keys)\n" +
  "  --minus <KEY2>    with --get: only the file strings of KEY that KEY2 does not name (CSS --minus CSS_DEFERRED = blocking CSS)\n" +
  "exit: 0 ok, 2 usage (unknown flag or KEY)";

/** Every string in a value that names a repo file (array items, map keys and values, deep). Pure but for fs. */
function filesIn(v, root, out = new Set()) {
  if (typeof v === "string") { if (/\.[a-z0-9]+$/i.test(v) && require("fs").existsSync(require("path").join(root, v))) out.add(v); }
  else if (Array.isArray(v)) v.forEach((x) => filesIn(x, root, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { filesIn(k, root, out); filesIn(x, root, out); }
  return out;
}
function kindOf(v) {
  if (typeof v === "function") return ["function", "-"];
  if (Array.isArray(v)) return ["list", v.length];
  if (v && typeof v === "object") return ["map", Object.keys(v).length];
  return [typeof v, "-"];
}
function manifestCli(argv, out = console.log) {
  const fs = require("fs"), path = require("path"), root = path.resolve(__dirname, "..");
  const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { out(CLI_USAGE); return argv.length ? 0 : 2; }
  const bad = argv.filter((a) => a.startsWith("--") && !KNOWN_FLAGS.includes(a));
  if (bad.length) { out(`unknown flag(s) ${bad.join(" ")}\n${CLI_USAGE}`); return 2; }
  const M = module.exports;
  if (argv.includes("--keys")) {
    for (const k of Object.keys(M)) { const [kind, n] = kindOf(M[k]); out(`${k.padEnd(28)} ${kind.padEnd(8)} ${n}`); }
    return 0;
  }
  const key = val("--get"), minus = val("--minus");
  for (const k of [key, ...(argv.includes("--minus") ? [minus] : [])])
    if (!k || !Object.hasOwn(M, k)) { out(`no manifest key ${k ?? "(none)"}; --keys lists them\n${CLI_USAGE}`); return 2; }
  let v = M[key];
  if (minus !== undefined) { const drop = filesIn(M[minus], root); v = [...filesIn(v, root)].filter((f) => !drop.has(f)); }
  if (argv.includes("--bytes")) { let n = 0; for (const f of filesIn(v, root)) n += fs.statSync(path.join(root, f)).size; out(String(n)); return 0; }
  out(typeof v === "function" ? String(v).split("\n")[0] : JSON.stringify(v, null, 1));
  return 0;
}
module.exports.manifestCli = manifestCli;
if (require.main === module) process.exitCode = manifestCli(process.argv.slice(2));
