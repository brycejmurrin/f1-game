/* Apex 26 — SaveSchemaRegistry: manifest of every apex26.* persistence key.
   Owner module, schema version, lane (json | raw), and a validator id. Settings
   rows are ingested from SettingsExport.SPEC at eval; everything else is listed
   here as EXACT keys or PREFIX patterns. GameStore.write/rawSet consults
   resolve() when present; write() asks validateKey() log-only (warn, no reject).
   tests/unit/save-schema-registry.test.mjs fails on any uncovered write site. */
const SaveSchemaRegistry = (function () {
  "use strict";

  function shortKey(k) {
    return typeof k === "string" && k.indexOf("apex26.") === 0 ? k.slice("apex26.".length) : k;
  }

  const validators = {
    json() { return true; },
    rawScalar(v) { return v == null || typeof v === "string" || typeof v === "number" || typeof v === "boolean"; },
    bool(v) { return v === true || v === false; },
    onOff(v) { return v == null || v === "on" || v === "off"; },
    string(v) { return v == null || typeof v === "string"; },
    careerSlot(v) { return typeof v === "string" && /^(driver|myteam):[0-2]$/.test(v); },
    season(v) { return v == null || (typeof v === "object" && !Array.isArray(v)); },
    ttlb(v) {
      if (v == null) return true;
      if (Array.isArray(v)) return true;
      return typeof v === "object" && (v.v === 2 || Array.isArray(v.laps));
    },
    // Shape only (#14128): Career.save writes on every commit and this check only feeds a
    // log line, so it must not clone + migrate the whole save each time (~240 µs on a
    // 5-season career). The full ladder runs where a save is read: SaveMigrate.migrateCareer.
    career(v) { return v == null || (typeof v === "object" && !Array.isArray(v)); },
    disposable() { return true; },
  };

  // The hand-set dev flags share one owner string. The registry still reports
  // that text; spelling it once is what the boot wall measures.
  const DEV_FLAG = "docs/DEBUG-HOOKS.md (hand-set dev / perf flag)";

  function entry(owner, lane, v, validate, deviceOnly) {
    const e = { owner, lane, v: v | 0 || 1, validate: validators[validate] || validators.json };
    if (deviceOnly) e.deviceOnly = true;
    return e;
  }

  // Save sections (#6602 §3 P1): the family a key belongs to, as data. Every row has a
  // `section`; its descriptor gives the defaults that SaveHealth's category (health), the
  // IndexedDB mirror class (mirror) and the one-writer career lock (writerLock) read through
  // family(). A row overrides a default only where today's behaviour differs (`fam` below);
  // tests/unit/save-sections-6602.test.mjs pins every outcome to the pre-#6602 regexes.
  const OTHER = "Other settings and data";
  const SECTIONS = Object.freeze({
    settings: Object.freeze({ v: 1, health: OTHER }),   // SettingsExport.SPEC rows
    garage: Object.freeze({ v: 1, health: "Garage work", mirror: "authored" }),
    career: Object.freeze({ v: 5, health: "Career saves", mirror: "career", writerLock: true }),   // v = SaveMigrate.CAREER_V
    progress: Object.freeze({ v: 1, health: "Laps and ghosts" }),
    cache: Object.freeze({ v: 1, health: "Downloaded response caches", disposable: true }),
    device: Object.freeze({ v: 1, health: OTHER, exported: false }),   // dev flags, renderer latches, device-local prefs, tokens
  });
  const NO_MIRROR = { mirror: null }, CAREER_META = { health: OTHER, mirror: null, writerLock: false };
  const AUTHORED_ID = "[A-Za-z0-9_-]{1,64}$";   // an authored garage row the mirror keeps: a bounded id

  const PREFIX = [
    // Class designs (#12672) recover and mirror like parts (store.js LEGACY_AUTHORED).
    { re: /^carDesign\.(F2|F3|GT)\.[A-Za-z0-9_-]{1,64}$/, section: "garage", mirrorRe: /^carDesign\./, owner: "car-studio/profiles.mjs", lane: "json", v: 1, validate: validators.json },
    { re: /^trackPhoto\./, section: "device", owner: "js/ui/photo-library.js", lane: "raw", v: 1,
      validate: v => typeof v === "string" && v.length <= 84000 && v.startsWith("data:image/jpeg;base64,") },
    // 3-race class cup standings, one per class and seat (classCup1/<class>/<driverId>).
    { re: /^classCup1\/(F2|F3|GT)\/[A-Za-z0-9_-]{1,64}$/, section: "progress", owner: "car-studio/series.mjs", lane: "json", v: 1, validate: validators.json },
    { re: /^parts\./, section: "garage", mirrorRe: new RegExp("^parts\\." + AUTHORED_ID), owner: "js/garage/setup-sheet.js", lane: "json", v: 1, validate: validators.json },
    { re: /^livery\./, section: "garage", mirrorRe: new RegExp("^livery\\.(?:custom\\.)?" + AUTHORED_ID), owner: "js/car/custom-liveries.js", lane: "json", v: 1, validate: validators.json },
    { re: /^setup\./, section: "garage", mirrorRe: new RegExp("^setup\\." + AUTHORED_ID), owner: "js/garage/setup-tune.js", lane: "json", v: 1, validate: validators.json },
    // A career's own sheet (#5036): careerSetup.<flavour>.<slot>.<team>, the tune plus the career seed.
    // It belongs to its slot, so it is a career row (#7338 D): the section defaults are its family.
    { re: /^careerSetup\.(driver|myteam)\.[0-2]\.[A-Za-z0-9_-]{1,64}$/, section: "career", owner: "js/garage/setup-tune.js", lane: "json", v: 1, validate: validators.json },
    // Named garage sheets (js/garage/setup-presets.js). Must precede any looser
    // setup.* consumer; the write-site scan used to skip *presets.js entirely.
    { re: /^setupPresets\./, section: "garage", mirrorRe: new RegExp("^setupPresets\\." + AUTHORED_ID), owner: "js/garage/setup-presets.js", lane: "json", v: 1, validate: validators.json },
    { re: /^ttlb\./, section: "progress", owner: "js/core/store.js", lane: "json", v: 2, validate: validators.ttlb },
    { re: /^career\.(driver|myteam)\.[0-2]$/, section: "career", owner: "js/career/career.js", lane: "json", v: 5, validate: validators.career },
    { re: /^api\./, section: "cache", owner: "js/data/api-transport.js", lane: "json", v: 1, validate: validators.disposable },
    { re: /^realrace\./, section: "cache", owner: "js/data/real-race-fetch.js", lane: "json", v: 1, validate: validators.disposable },
    { re: /^ghost\./, section: "progress", owner: "js/car/ghost.js", lane: "json", v: 1, validate: validators.json },
    { re: /^pitPlan\./, section: "device", owner: "js/core/store.js", lane: "json", v: 1, validate: validators.json },
    { re: /^spotify\./, section: "device", owner: "js/audio/spotify.js", lane: "raw", v: 1, validate: validators.rawScalar },
    { re: /^cockpit(?:(?:Wheel|Body|Halo)Finish|GripColour)$/, section: "device", owner: "js/camera/cockpit-finishes.js", lane: "raw", v: 1, validate: validators.rawScalar },
  ];

  const photoSlot = () => entry("js/ui/photo-studio.js", "raw", 1, "string");
  const EXACT = {
    "badges": entry("js/career/badges.js", "json", 1, "json"),
    "bcPip": entry("js/render/shared/mirror-pass.js", "json", 1, "json"),
    "camComfortPref": entry("js/camera/cam-comfort.js (device-derived touch default; not in SettingsExport.SPEC, so no backup)", "raw", 1, "onOff"),
    "breakBarriers": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "c1Pileup": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "carWarmSlice": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "crewLook": entry("js/garage/scene-crew.js", "raw", 1, "rawScalar"),
    "crewVisit": entry("js/garage/arrival.js", "raw", 1, "rawScalar"),
    "career": entry("js/career/career.js (legacy pre-slot save: migrateSlots() moves it into a slot, then clears it)", "json", 5, "career"),
    "career.freeMoney": entry("js/career/career.js", "json", 1, "bool"),
    "careerSlot": entry("js/career/career.js", "json", 1, "careerSlot"),
    "circuitMastery": entry("js/race/mastery-store.js", "json", 1, "json"),
    // SUNSET → NIGHT opt-in (#13589): the RACE SETTINGS TIME row's solo arc; Atmosphere reads it.
    "sunsetArc": entry("js/race/race-settings.js (SUNSET → NIGHT arc opt-in)", "json", 1, "bool"),
    // LEARN drill medals (#6559 §1b): {"<drill>|<variant>": {best, medal, n}}; never career currency.
    "learnMedals.v1": entry("js/learn-drills/drill-card.js", "json", 1, "json"),
    "ttMedals.v1": entry("js/race/session-records.js", "json", 1, "json"),
    "customTeam": entry("js/career/custom-team.js", "json", 1, "json"),
    "daily.v1": entry("js/race/daily-challenge.js", "json", 1, "json"),
    "evening.v1": entry("js/race/daily-challenge.js", "json", 1, "json"),
    "weekly.v1": entry("js/race/daily-challenge.js", "json", 1, "json"),
    "paddock.v1": entry("js/social/paddock.js", "json", 1, "json"),
    "steward.v1": entry("js/race/steward-daily.js", "json", 1, "json"),   // BEAT THE STEWARD (#13581): today's runs, reset per date
    "debrisCap": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "designerCoached": entry("js/editor/designer.js (first-open card seen; device-local tutorial flag, not in SettingsExport.SPEC, so no backup)", "json", 1, "bool"),
    "devApi": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "driver": entry("js/garage/setup-sheet.js", "json", 1, "json"),
    "envProbeOff": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "stallLatch": entry("js/perf/loop-health.js", "raw", 1, "rawScalar"),
    "renderRate": entry("docs/DEBUG-HOOKS.md (hand-set dev / perf flag, #2652)", "raw", 1, "rawScalar"),
    "gfxx.lodReach": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "thermalDrift": entry("docs/DEBUG-HOOKS.md (hand-set dev / perf flag, #2652)", "raw", 1, "rawScalar"),
    "incidentLog": entry("js/race/race-insights.js", "json", 1, "json"),
    "fieldLod": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "flySkips": entry("js/ui/loading-screen.js", "json", 1, "json"),
    "forceMobileTier": entry(DEV_FLAG, "json", 1, "json"),
    "freeTurn": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "garageTab": entry("js/garage/setup-sheet.js", "json", 1, "json"),
    "garageLook": entry("js/garage/scene-prims.js", "raw", 1, "rawScalar"),
    "garageMood": entry("js/garage/scene.js", "raw", 1, "rawScalar"),
    "gfxBackendProbe": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "gfxDebug": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "inspector": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "bridgeToken": entry("js/agent/apex-bridge.js (device-only GitHub token for the phone bridge; never exported)", "raw", 1, "rawScalar", true),
    "bridgeStatus": entry("js/agent/apex-bridge.js (apex-status comment id)", "raw", 1, "rawScalar"),
    "gpuCapture": entry("docs/DEBUG-HOOKS.md (hand-set dev / perf flag, #2964 Spector/webgl-lint)", "raw", 1, "rawScalar"),
    "gfxTlxFail": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "gfxWgxFail": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "gfxWgxLevel": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "gfxWgxLite": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "gfxWgxOk": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "glErrDrain": entry(DEV_FLAG, "json", 1, "json"),
    "glxChunkAlign": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "glxInstPerPass": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "grLite": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "homeVisit": entry("js/ui/experience.js", "json", 1, "json"),
    "lang": entry("js/core/i18n.js (active locale; picker/export deferred until shipped languages land)", "json", 1, "string"),
    "licence.v1": entry("js/career/licence.js", "json", 1, "json"),
    "iceRelayOnly": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "inputDebug": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "instCellCache": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "installChipSeen": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "iosInstallSeen": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "iosWakeNoteSeen": entry("js/ui/platform-session.js (iOS 16.4-18.3 Home Screen wake-lock note, once)", "raw", 1, "rawScalar"),
    "liveryAsync": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "marbleGrip": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "mirrorInstEvery": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "modelInst": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "moonShadowCadence": entry(DEV_FLAG, "json", 1, "json"),
    "multiDraw": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "musicStream": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "nostrRelays": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "packDecodeWorker": entry("js/workers/bitmap-decode-client.js (apex26.packDecodeWorker \"1\": pack strip decode in the worker; default OFF)", "raw", 1, "rawScalar"),
    "perChunkOff": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "pitTaught": entry("js/race/pit-lane.js", "json", 1, "json"),
    "propsUnchunked": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "r2Airborne": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "r3Contact": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "records": entry("js/career/career-backup.js", "json", 1, "json"),
    "saveProbe": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "season": entry("js/career/season-cal.js", "json", 1, "season"),
    "spatialUpscaleGather": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "ssrDayGate": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "stallWatch": entry("js/perf/loop-health.js (?stallwatch=1 forces the stall watchdog under automation)", "raw", 1, "rawScalar"),
    "swRaceShed": entry("js/render/three/tlx.js (hand-set: \"1\" forces the software-GL race scale/tier cut, \"0\" keeps full res)", "raw", 1, "rawScalar"),
    "team": entry("js/garage/setup-sheet.js", "json", 1, "json"),
    "tearOffAuto": entry("js/fx/visor-grime.js", "raw", 1, "rawScalar"),
    "titleWarm": entry("js/perf/title-warm.js (the build whose title warm completed; a phone skips it on that build)", "raw", 1, "rawScalar"),
    "tlxAgx": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxAoFold": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxArrayNearest": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxAttrInst": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxBloom11": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxCasterAttr": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxChunkMerge": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxChunkRelease": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxCoalesce": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxCsmCars": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxCsmDither": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxDepthDiscard": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxDrawWarm": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxDynUsage": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxForceBatches": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxForceHw": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxInstPad": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxLampStatic": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxMirFold": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxMirLampCap": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxMirMips": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxMirWarmLazy": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxMirrorSweep": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxMobile": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxPack": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxPad4": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxPartWrap": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxPoolRoot": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxPostFixedMats": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxRoadNormalV2": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxScene11": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxShadowOff": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxSharedTex": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxSharedUniforms": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxRoadSplit": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxSkipBatches": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxSkyCache": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxSkyCache512": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxTagDiscard": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxViz": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxWarmFx": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "tlxWarmPlus": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    // tlx.js: WebKit's per-device kill switch (the failure reason); RESET RENDERER clears it.
    "tlxWebKitGL": entry("js/render/three/tlx.js", "raw", 1, "rawScalar"),
    "track": entry("js/game.js", "json", 1, "json"),
    "trackFilter": entry("js/ui/select-screen.js", "json", 1, "json"),
    "trackId": entry("js/game.js", "json", 1, "string"),
    "turn": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "turnApi": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "wheelAssist": entry("js/physics/wheel-state.js (ABS/TC level; default off)", "raw", 1, "rawScalar"),
    "wheelState": entry("js/physics/wheel-state.js (opt-in #1628; default OFF)", "raw", 1, "rawScalar"),
    "brakeThermal": entry("js/physics/wheel-state.js (opt-in #1577 brake temperature and fade; default OFF)", "raw", 1, "rawScalar"),
    "wgxCapture": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "wgxInsetInPass": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "wgxPackAsync": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    "wgxTransient": entry(DEV_FLAG, "raw", 1, "rawScalar"),
    onboarded: entry("js/ui/onboard.js", "json", 1, "json"),
    onboardRaces: entry("js/ui/onboard.js", "json", 1, "json"),
    onboardRaceBase: entry("js/ui/onboard.js", "json", 1, "json"),
    customTracks: entry("js/editor/custom-tracks.js", "json", 1, "json"),
    customTrackDraft: entry("js/editor/custom-tracks.js", "json", 1, "json"),
    customTrackDraftPrev: entry("js/editor/custom-tracks.js", "json", 1, "json"),
    raceActive: entry("js/perf/governor.js", "raw", 1, "rawScalar"),
    raceTicked: entry("js/perf/governor.js", "raw", 1, "rawScalar"),
    crashStrikes: entry("js/perf/governor.js", "raw", 1, "rawScalar"),
    crashStrikesBuild: entry("js/perf/governor.js", "raw", 1, "rawScalar"),
    crashSeen: entry("js/perf/governor.js", "raw", 1, "rawScalar"),
    crashSeenBuild: entry("js/perf/governor.js", "raw", 1, "rawScalar"),
    benchRun: entry("js/perf/bench-run.js", "raw", 1, "string"),   // BENCHMARK plan + last results (JSON text), across its reloads
    benchCapture: entry("js/perf/bench-capture.js", "raw", 1, "string"),   // BENCHMARK leg breadcrumb (JSON text) before a reload that killed the leg
    customLogo: entry("js/career/custom-team.js", "json", 1, "json"),
    carSmooth: entry("js/car/car-shade.js", "raw", 1, "rawScalar"),
    freecamMarks: entry("js/camera/photo-kit.js", "json", 1, "json"),
    gfxBootBound: entry("js/render/renderer-boot.js", "raw", 1, "rawScalar"),
    // Last pack's model files: a return visit fetches them before the manifest; RESET RENDERER drops the hint.
    packIndex: entry("js/render/shared/assets.js", "raw", 1, "string"),
    gfxProbeStrikes: entry("js/render/renderer-boot.js", "raw", 1, "rawScalar"),
    // "<backend>:<build>" left when the boot canary's second strike picks webgl2 (#4995); SETTINGS reads it.
    gfxRetired: entry("js/render/renderer-boot.js", "raw", 1, "rawScalar"),
    "inputGhost.v1": entry("js/car/input-ghost.js", "json", 1, "json"),
    lastSession: entry("js/ui/share-code.js", "json", 1, "json"),
    logLevel: entry("js/core/log.js", "raw", 1, "rawScalar"),
    panelDock: entry("js/ui/panel-dock.js", "raw", 1, "string"),   // #10923 JSON text {replay|frame: "top|bottom[:f]"}
    photoBackground: photoSlot(),   // landscape slot (the original key)
    photoBackgroundPortrait: photoSlot(),
    // #10272 ADJUST BACKGROUND: "x,y,zoom" per slot; PhotoStudio.parseFrame reads it strictly, a new image deletes it.
    photoBackgroundFrame: photoSlot(),
    photoBackgroundPortraitFrame: photoSlot(),
    photoDepthFocus: entry("js/ui/photo-studio-ui.js", "raw", 1, "rawScalar"),   // Photo Studio opt-in depth focus ("1" on)
    photoDock: entry("js/ui/photo-studio-ui.js", "raw", 1, "rawScalar"),   // #7017 "top" | "bottom"
    rendezvous: entry("js/net/rendezvous.js", "raw", 1, "rawScalar"),
    seasonCfg: entry("js/career/season-cal.js", "json", 1, "season"),
    setupTrialRecover: entry("js/garage/setup-trials.js", "json", 1, "json"),
    shareUndo: entry("js/ui/share-code.js", "json", 1, "json"),
    "thumbTrainer.best": entry("js/ui/thumb-trainer.js", "raw", 1, "string"),   // LEARN thumb trainer: best match per corner (JSON text)
    xrCaps: entry("js/xr/xr-boot.js", "raw", 1, "rawScalar"),
    xrEnterPending: entry("js/xr/xr-boot.js", "raw", 1, "rawScalar"),
    xrPrevBackend: entry("js/xr/xr-boot.js", "raw", 1, "rawScalar"),
  };

  // EXACT rows by section; every row not named here is `device`. `fam` lists where a row's
  // today-behaviour differs from its section default (pinned, see SECTIONS).
  const EXACT_SECTIONS = {
    garage: ["customTeam", "customLogo", "team", "driver"],
    career: ["career", "career.freeMoney", "careerSlot", "season", "badges", "daily.v1", "records", "licence.v1"],
    // inputGhost.v1 is the one progress row the settings file does NOT carry: ProgressBackup.EXCLUDED says why
    // (#13123); every other row here is in ProgressBackup.CARRIED (tests/unit/progress-backup.test.mjs pins both).
    progress: ["inputGhost.v1", "circuitMastery", "learnMedals.v1", "ttMedals.v1", "onboarded", "onboardRaces", "pitTaught", "seasonCfg", "customTracks"],
  };
  const EXACT_FAM = {
    team: { health: OTHER, mirror: null }, driver: { health: OTHER, mirror: null },
    season: { health: "Season saves", writerLock: false },
    badges: CAREER_META, "daily.v1": CAREER_META, records: CAREER_META, "licence.v1": CAREER_META,
    circuitMastery: { health: OTHER }, "learnMedals.v1": { health: OTHER }, "ttMedals.v1": { health: OTHER }, onboarded: { health: OTHER }, onboardRaces: { health: OTHER }, pitTaught: { health: OTHER },
    seasonCfg: { health: "Season saves", mirror: "career" },
    customTracks: { health: "Authored circuits" },
    customTrackDraft: { health: "Authored circuits" }, customTrackDraftPrev: { health: "Authored circuits" },
  };
  for (const k of Object.keys(EXACT)) EXACT[k].section = "device";
  for (const sec of Object.keys(EXACT_SECTIONS)) for (const k of EXACT_SECTIONS[sec]) EXACT[k].section = sec;
  for (const k of Object.keys(EXACT_FAM)) EXACT[k].fam = EXACT_FAM[k];

  function makeFamily(section, fam) {
    const d = SECTIONS[section], o = fam || {};
    const pick = (f) => (Object.prototype.hasOwnProperty.call(o, f) ? o[f] : d[f]);
    return Object.freeze({ section, health: pick("health"), mirror: pick("mirror") || null, writerLock: !!pick("writerLock") });
  }
  // One frozen family per row, built once; an authored row whose key fails its bounded-id
  // shape (mirrorRe) answers the same family without a mirror class.
  function familyOf(e) {
    if (!e._family) {
      Object.defineProperty(e, "_family", { value: makeFamily(e.section, e.fam) });
      if (e.mirrorRe) Object.defineProperty(e, "_familyUnmirrored", { value: makeFamily(e.section, Object.assign({}, e.fam, NO_MIRROR)) });
    }
    return e._family;
  }

  let _settings = null;
  let _settingsMap = null;

  function ingestSettingsSpec(spec) {
    _settings = spec;
    _familyMemo.clear();
    _writeMemo.clear();
    _settingsMap = new Map();
    if (!spec) return;
    for (const row of spec) {
      if (!row || !row.k) continue;
      const owner = String(row.src || "js/ui/settings-export.js").split(" ")[0];
      const validate = row.lane === "raw" ? validators.rawScalar : validators.json;
      _settingsMap.set(row.k, { owner, lane: row.lane || "json", v: 1, validate, group: row.group, section: "settings" });
    }
  }

  function resolve(k) {
    k = shortKey(k);
    if (_settingsMap && _settingsMap.has(k)) return _settingsMap.get(k);
    if (Object.hasOwn(EXACT, k)) return EXACT[k];
    for (const p of PREFIX) if (p.re.test(k)) return p;
    return null;
  }

  // GameStore.write asks this and warns on false; it never rejects the write.
  function validateKey(k, value) {
    const e = resolve(k);
    if (!e) return false;
    try { return e.validate(value); } catch (_) { return false; }
  }

  // The key's save family ({ section, health, mirror, writerLock }), or null for a key no row
  // knows (another build's key): callers keep their own answer for those.
  // Memoised per key: the store asks on every write. ingestSettingsSpec clears it.
  const _familyMemo = new Map();
  function family(k) {
    k = shortKey(k);
    if (_familyMemo.has(k)) return _familyMemo.get(k);
    const e = resolve(k);
    const f = !e ? null : (familyOf(e), e.mirrorRe && !e.mirrorRe.test(k) ? e._familyUnmirrored : e._family);
    if (_familyMemo.size < 4096) _familyMemo.set(k, f);
    return f;
  }

  // A credential: never copied or restored by a key snapshot (#6638).
  function deviceOnly(k) { const e = resolve(k); return !!(e && e.deviceOnly); }

  // noteWrite runs on every store write (#7606): resolve once per key and warn once
  // per unregistered key. ingestSettingsSpec clears the memo; strict still throws each time.
  let strict = false;
  const _writeMemo = new Map();
  const _warned = new Set();
  function noteWrite(k, lane) {
    k = shortKey(k);
    let e = _writeMemo.get(k);
    if (e === undefined) {
      e = resolve(k);
      if (_writeMemo.size < 4096) _writeMemo.set(k, e);
    }
    if (e) return e;
    const msg = "unregistered save key apex26." + k;
    if (strict) throw new Error(msg);
    if (!_warned.has(k)) {
      if (_warned.size < 256) _warned.add(k);
      if (typeof Log !== "undefined") Log.warn("game", msg);
    }
    return null;
  }

  // PREFIX / EXACT / validators stay module-private: resolve/family/noteWrite/
  // ingestSettingsSpec/validateKey are the runtime seams; exactKeys/prefixSources list the rows
  // for the section pin (save-sections-6602.test.mjs).
  return {
    resolve, validateKey, noteWrite, ingestSettingsSpec, deviceOnly, family, SECTIONS,
    exactKeys: () => Object.keys(EXACT),
    prefixSources: () => PREFIX.map((p) => p.re.source),
    get strict() { return strict; },
    set strict(v) { strict = !!v; },
    get settingsSpec() { return _settings; },
  };
})();
Object.freeze(SaveSchemaRegistry);
