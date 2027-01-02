/* Apex 26 — main game: state machine, physics, AI, race logic.
   Contract: docs/ARCHITECTURE.md. Depends on globals M4,V3,GLX,Teams,Tracks,
   Car3D,Input,GameAudio,F1API,DataHub; Gfx selects TLX (three.js) by default
   or the explicit WGX (WebGPU) pick, injected at boot — GLX on fallback. */
(async function () {
"use strict";

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $("game");
const els = {
  hud: $("hud"), pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"),
  best: $("hud-best"), speed: $("hud-speed-n"), energy: $("hud-energy-fill"),
  ot: $("hud-ot"), aero: $("hud-aero"),
  tyre: $("hud-tyre"), tyreCode: $("hud-tyre-code"), tyreFill: $("hud-tyre-fill"), plan: $("hud-plan"),
  pitCue: $("hud-pit"), pitCueArrow: $("hud-pit-arrow"), pitCueText: $("hud-pit-text"), workBtn: $("hud-work"), endSessionBtn: $("hud-end-session"),
  gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"),
  hudSectors: $("hud-sectors"),
  hudLimits: $("hud-limits"),
  flag: $("hud-flag"), minimap: $("minimap"),
  lights: $("lights"), announce: $("announce"), announceNum: $("announce-num"),
  announceWho: $("announce-who"), announceText: $("announce-text"), announceLive: $("announce-live"),
  overlay: $("overlay"), audiostate: $("audiostate"),
  lighting: $("lighting"), camtune: $("camtune"), flyby: $("flyby"),
  select: $("select"), selTitle: $("select-title"), selTeams: $("sel-teams"),
  selTracks: $("sel-tracks"),
  selPreviewMap: $("sel-preview-map"), selPreviewName: $("sel-preview-name"),
  selPreviewGp: $("sel-preview-gp"), selPreviewMeta: $("sel-preview-meta"),
  selPreviewRec: $("sel-preview-rec"),
  selTrackSection: $("sel-track-section"), selCircuitLabel: $("sel-circuit-label"),
  selBack: $("sel-back"), selGo: $("sel-go"),
  customize: $("customize"),
  results: $("results"), resultsTitle: $("results-title"),
  resultsTable: $("results-table"), resMenu: $("res-menu"), resNext: $("res-next"),
  pmStandings: $("pm-standings"),
  pausebtn: $("pausebtn"), pausemenu: $("pausemenu"), pmsettings: $("pmsettings"), btnCam: $("btn-cam"),
  howtoplay: $("howtoplay"), datahub: $("datahub"), soundbtn: $("soundbtn"),
  btnBoost: $("btn-boost"), btnOT: $("btn-ot"), btnAero: $("btn-aero"), btnBrake: $("btn-brake"),
  btnThrottle: $("btn-throttle"),
  btnSteerLeft: $("btn-steer-left"), btnSteerRight: $("btn-steer-right"),
  shiftUp: $("shift-up"), shiftDown: $("shift-down"),
  gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
};

// Renderer selection: unset apex26.gfxBackend → TLX if requestAdapter() ok,
// else GLX (skip three.webgpu); ="three" forces TLX; ="webgpu" uses WGX when
// an adapter exists; ="webgl2" uses GLX. Deferred-backend init failure also
// falls back to GLX. This async IIFE awaits while loading the selected
// renderer, or when the lazy __apex surface loads (localhost / tests /
// ?apex=1). `gfx` is the handle every later renderer call goes through.
let gfx = null;
// Boot marks (#6609 step 2): performance marks `title:shown`, `backend:bound`, `menuWarm:done`, read by __apex.bootMarks().
const _bootMarked = new Set();
function bootMark(name) { if (_bootMarked.has(name)) return; _bootMarked.add(name); try { performance.mark(name); } catch (_) { /* marks are optional */ } }
let _backendProved = false;   // boot-canary latch — see PROVE_FRAMES below
// One presented frame is not proof a backend works: disarming on the first
// world present missed a backend that bound, drew one frame, then died (the
// jetsam-mid-race case). Hold the probe across a run of frames instead — 300
// is ~5 s at 60 fps and longer on the slow devices this exists for. The
// counter runs per frame; storage is touched only on arm and on clear, so a
// per-frame write never lands in the render loop.
const PROVE_FRAMES = 300;
let _provedFrames = 0;
let _probeArmed = false;      // mirrors the stored probe, so the loop never reads storage
// Did a DEFERRED backend actually take the canvas this load? Re-arming from
// the saved PICK instead of this flag is wrong on paths that keep a pick while
// running GLX (a claimed-and-died tab, or a refused create()) — gfx === GLX
// on both, so identity alone cannot tell them apart; only the bind site knows.
let _backendBound = false;
// The rosters below are ApexRoster (js/roster.js), GENERATED from
// tools/manifest.cjs by tools/gen/gen-shell.mjs — one truth, no hand mirror.
// The three DEFERRED renderer groups, in documented toposort order:
// loadBackendScripts starts a file once its edges' predecessors have evaluated.
// Renderer/optional groups keep their graceful fallback; data's eval-time
// dependencies request strict loading so a failed predecessor never executes
// hub.js and poisons its top-level lexical binding for the entire page.
const { load: loadBackendScripts } = ScriptLoader.create();
const photoState = Photomode.createState();   // photo mode + pose: one owner, a create dep, not G (#9281)
const lazyBundles = LazyBundles.create({ photoState,
  els, loadBackendScripts, getContext: () => G,
  applyLightTuneIfReady: () => { if (ltStore) applyLightTune(); },
  createNetwork: () => { netPlay = NetPlay.create(netPlayDeps()); netLobby = NetLobby.create(G, { raceSettings, qualiNet, driveTune }); return netLobby; },
  bindAgent: () => { if (typeof ApexApi !== "undefined") { window.__apex = ApexApi.create(G, restoreFreePlaySelection); } },
  // Adopt the real audio instances onto the boot handles once LAZY_AUDIO reinjects the `var` globals (#6952); `once` latches each part (a retry re-runs only the one that threw).
  onAudioReady: (once = (k, f) => f()) => {
    once("radio", () => { adoptAudio(radioVoice, RadioVoice.create(G)); });
    once("announcer", () => { adoptAudio(announcer, Announcer.create(G)); });
    once("rivals", () => { adoptAudio(rivalAudio, RivalAudio.create(G)); });
    once("carSfx", () => { adoptAudio(carSfx, CarSfx.create(G)); });
    once("panel", () => { adoptAudio(audioPanel, AudioPanel.create(G)); });
    once("panelInit", () => { audioPanel.init(); });
    once("cues", () => { if (typeof DrivingCues !== "undefined" && DrivingCues.create) DrivingCues.create(G); });
  },
  // Recreate race-session instances after LAZY_RACE_SESSION reinjects real `var`s.
  onRaceSessionReady: () => {
    pits = PitLane.create(G);
    engineer = RaceEngineer.create(G);
    startLights = StartLights.create(G);
    marshalPanels = MarshalPanels.create(G);
    records = SessionRecords.create(G);
    if (G.daily.isActive() && G.daily.current().class === "standard") records.prepareDaily();   // a STANDARD daily picked before this bundle landed was prepared by the stub (a no-op): every lap would be refused
    raceRadio = RaceRadio.create(G); RaceCeremony.create(G, { duelOn, isWatch: () => realRace.isWatch(), resultsCam: () => resultsCam, cooldownControls: show => showTouchControls(show, true), snapCooldown: () => { camSnapNext = true; } });
    flyingStart = FlyingStart.create(G, flyingStartDeps());
    jumpStartPenalty = JumpStartPenalty.create(G, {
      autoThrottle, inputOf, launchT0: () => launchT0, soundOn: () => soundOn, isQuali, isTimeTrial,
    });
    if (typeof AdaptiveAssists !== "undefined") AdaptiveAssists.create(G);
  },
});
const { ensureGarageExterior, SCENERY_DIR, sceneryResident, ensureCircuit, ensureScenery, ensureTrackBuild, ensureDataHub, ensureNet, ensureAudio, adoptAudio, audioHandle, ensureRaceSession, ensureCareerBody, ensureLightPresets, ensureGarageData, wantAgentSurface, loadAgentSurface, bootAgentSurface } = lazyBundles;
// Stub AudioPanel (js/audio/stub.js) pulls the real LAZY_AUDIO bundle via this hook.
if (typeof AudioPanel !== "undefined") AudioPanel._ensure = ensureAudio;
const rendererBoot = RendererBoot.create({ $, els, canvas, ensureDataHub, loadBackendScripts });
const { backendPreference } = rendererBoot;
TitleMenu.wireEarly(document, els.howtoplay, $("htp-close"));   // HELP and USE AS CONTROLLER act while the backend loads (D2 A); engine doors queue
const backendBoot = await rendererBoot.start();
if (!backendBoot) return;
gfx = backendBoot.gfx;
_backendBound = backendBoot.bound;
bootMark("backend:bound");
// Baked asset pack (js/render/shared/assets.js). Bind the resolved backend, then kick
// the material-array load WITHOUT awaiting it: a pack is optional, the load is
// feature-detected per backend, and every failure path inside leaves the game
// on its procedural materials. Boot must never wait on, or fail for, assets.
if (typeof Assets !== "undefined") {
  Assets.init(gfx);
  // Loaded unconditionally (a lazy "only when matTexMix > 0" path was removed:
  // the knob ships ON, so nobody could opt out before their first load), but
  // at the first IDLE slice after boot, not in it: the arrays are ~1.6 MB of
  // PNG that competed with the boot scripts for the wire and the decoder, and
  // boot never awaited them. Skipped when something already loaded, unloaded
  // (__apex.assetLoad(false)) or adopted a pack before the slice came round; a
  // FAILED load is retried once at race entry (startRace: Assets.retry()).
  // Baked MODELS: ensureScenery() loads each circuit's set (modelsReady, 4 s cap).
  const kickPack = () => { const s = Assets.state(); if (s.tier === null && !s.uploaded) Assets.load(); };
  if (typeof requestIdleCallback === "function") requestIdleCallback(kickPack, { timeout: 3000 }); else setTimeout(kickPack, 1500);
}

// ---------- rain ----------
// The falling-streak field lives in js/fx/particles.js (Particles.rain*): drops
// in a box around the camera, drawn through the alpha particle batch, depth-
// tested in the frame. game.js decides the weather tier and hands booleans in.
let _lastFloodEmit = 0;   // prop-emissive ramp actually used this frame (debug: lightState)
function initRainDrops() { wxArc.seedDrizzle(); }

// ---------- settings ----------
// Persistence lives in js/core/store.js (GameStore): the cached localStorage
// wrapper, the TT leaderboard, season identity/migration, hex<->rgb.
const { store, ttBoard, hexToRgb, rgbToHex, seasonDriverId } = GameStore;

const { DEFAULT_CUSTOM, TIER_V } = Teams;   // the custom-team seed + the tier pace ladder (js/data/teams.js)
const FLAG = RaceControl.LEVEL;   // flag levels by name (#7930 m5); RaceControl is a HARD_EDGES pair ahead of game.js
let teamIdx = store.get("team", 2), careerSeat = false;   // default McLaren; careerSeat: the seat is the career contract (selectCareer), not the stored pick
let driverIdx = store.get("driver", 0);
function storedTrackIndex() {
  const id = store.get("trackId", null);
  const stable = typeof id === "string" ? Tracks.LIST.findIndex((t) => t.id === id) : -1;
  return stable >= 0 ? stable : store.get("track", 0); // legacy positional save
}
let trackIdx = storedTrackIndex();
function driverSeatCount(ti) {
  const team = Teams.LIST[ti];
  if (!team) return 1;
  // MY TEAM career can seat two drivers while team.drivers is still length 1.
  const seats = (typeof Career !== "undefined" && Career.gridDrivers)
    ? Career.gridDrivers(team) : team.drivers;
  return (seats && seats.length) || 1;
}
// THE one place driverIdx moves. On the LEGENDS team the driver picker is
// choosing a different legend, which changes that team's colours, stats, tier
// and livery, so the entry is rebuilt here. There are two ways in — the G
// accessor and the RaceSettings/CustomTeam hook — and when the rebuild lived in
// only one of them the picker silently kept painting the first legend.
function setDriverIdxAt(v) {
  driverIdx = v;
  const t = Teams.LIST[teamIdx];
  if (t && t.legends && customTeam && customTeam.syncLegendsTeam) customTeam.syncLegendsTeam(v);
}
// A STORED INDEX IS PLAYER INPUT, AND `x >= 0 && x < len` IS NOT AN INDEX CHECK.
// This file had it in both spellings and each leaks the opposite way: "abc"
// fails `< 0 || >= len`, "" passes `>= 0 && < len`. Either way the value reached
// Teams.LIST[…] as undefined and the first `team.id` threw — and `team`,
// `driver` and `track` all ride in a GARAGE FILE (js/ui/settings-export.js).
function idxOr(v, len, dflt) {
  return (Number.isInteger(v) && v >= 0 && v < len) ? v : dflt;
}
function clampDriverIdx() {
  driverIdx = idxOr(driverIdx, driverSeatCount(teamIdx), 0);
}
function restoreFreePlaySelection() {
  trackIdx = idxOr(storedTrackIndex(), Tracks.LIST.length, 0);
  teamIdx = idxOr(store.get("team", 2), Teams.LIST.length, 2);
  driverIdx = store.get("driver", 0); careerSeat = false;
  clampDriverIdx();
}
// The fallback below decides nothing: store.get's _def() answers a key listed
// in js/data/settings-defaults.js from that file, so the literal only mirrors
// it (tests/unit/settings-defaults.test.mjs fails the build if they disagree).
let difficulty = store.get("difficulty", "hard");
AiBand.setMode(store.get("aiPace", "scripted"));
// RELIABILITY — "off" | "low" | "real" (js/race/reliability.js), a standing
// preference like difficulty. Ships OFF: this key is new for every existing
// save, so OFF is the only default that does not silently start retiring cars
// in a game somebody was already halfway through.
let raceReliability = store.get("reliability", "off");
// TYRE WEAR — "off" | "light" | "real" (js/physics/tyre-model.js). SHIPS REAL,
// from js/data/settings-defaults.js like difficulty above — the literal here
// only mirrors it.
//
// It shipped OFF, and off is not a quiet default here the way RELIABILITY's is:
// it gates the ENTIRE pit feature — no lane, no box, no stop, no prompt, and the
// AI never pits either — so a player who never opened SETTINGS had a pit lane
// built into every circuit and no way to discover any of it existed.
//
// REAL is the full rate (a soft is spent near 37% of a race distance), so a stop
// is part of the plan. LIGHT scales wear by 0.55 — sets last ~1.8x as long, and
// a stop becomes a choice — and OFF is still there; a stored preference beats
// this default, so nobody who already chose is overridden.
//
// OFF's other job was being a true no-op through the grip seam, which kept
// tests/specs/physics-characterization.spec.js bit-identical. That is pinned
// where it belongs now: tests/helpers/fixtures.js sets this key "off" for every
// spec, so the baselines measure the DRIVING MODEL, not the current default.
let raceTyreWear = store.get("tyreWear", "real");
// Rival energy intel on the RELATIVE HUD (#13574): off | coarse (default) | exact.
let rivalEnergyIntel = store.get("rivalEnergyIntel", "coarse");
if (["off", "coarse", "exact"].indexOf(rivalEnergyIntel) < 0) rivalEnergyIntel = "coarse";
// DIRTY AIR — wake downforce loss on the car behind. CLASSIC is the linear
// fade + 0.35 loss that every characterization / AI-field measurement was
// taken on; CFD is the exponential SAE-shaped model (PhysicsConsts.DirtyAir).
// OFF zeroes the grip penalty while still recording c.wake for the tow HUD.
let raceDirtyAir = store.get("dirtyAir", PhysicsConsts.DirtyAir.defaultLevel);
// ACTIVE AERO usage — "manual" (the driver's own switch, the default) or
// "auto". Inside an activation zone X-mode has no cost or downside, so the
// optimal play is unconditionally on — which is what the AI does in one line.
// Manual asks the player to keep pace with cars that pay no attention tax, at
// the cost of X_VMAX_GAIN top speed if they forget; AUTO hands the player the
// AI's deal. Stays opt-in because pressing the button is the mechanic.
let raceAeroMode = store.get("aeroMode", "manual");
if (!Reliability.isLevel(raceReliability)) raceReliability = "off";
if (!TyreModel.isLevel(raceTyreWear)) raceTyreWear = "real";
Wind.setLevel(store.get("wind", "real"));   // WIND (js/race/wind.js): "off" is the fixtures' pin, a true no-op
if (!PhysicsConsts.DirtyAir.isLevel(raceDirtyAir)) raceDirtyAir = PhysicsConsts.DirtyAir.defaultLevel;
let soundOn = store.get("sound", false);
let musicEnabled = store.get("music", false);    // music on/off, independent of sound
let manualMode = store.get("manual", false);   // manual gearbox preference (player shifts)
let unlimitedBudget = store.get("unlimitedBudget", true); // removes credit cap in car setup (free play ships with the cap off)
// How the player steers: "tilt" | "buttons" | "touch". Defaults to buttons —
// not what a first-time phone player should be handed a tilt control for.
const STEER_MODES = ["tilt", "buttons", "touch"];
let steerMode = store.get("steerMode", "buttons"); if (!STEER_MODES.includes(steerMode)) steerMode = "buttons";   // a foreign stored value would leave Input in tilt with no motion permission
// The four HUD choices (profile, LAYOUT, MAP, GAPS) are owned by js/ui/hud.js (GameHud.createPrefs, #9198 row 4): one
// coercion for boot, G.hudPrefs, chip and settings import. A write repaints the fold and the HUD, whoever wrote it.
const hudPrefs = GameHud.createPrefs(store, () => { paintHudDetailsSummary(); syncMetricsOverlayCompact(); updateHud(true); });
// AUTO is always the full set: fitHud scales / stacks / drops gaps instead of
// hiding a cluster. A FORCED name strips the half of the metrics the other
// half is named for (css/hud.css) — TIMING keeps sectors+gaps, DRIVER keeps
// the car-state chips, COMPACT neither. MAP and GAPS have their own controls.
// The help line under the LAYOUT chips names what AUTO resolved to.
function hudLayoutNote() {
  const base = "AUTO is the full set, scaled to fit. TIMING keeps sectors and gaps, DRIVER the car-state chips, COMPACT neither.";
  if (hudPrefs.hudMetricsLayout !== "auto") return base;
  const m = document.body.className.match(/hud-met-([a-z]+)/);
  return base + (m ? " Here AUTO is " + m[1].toUpperCase() + "." : "");
}
function paintHudDetailsSummary() {
  const { hudProfile, hudMetricsLayout, hudMapVis, hudGapsVis } = hudPrefs, gone = (v) => v === "off" || (v === "auto" && hudProfile === "minimal");   // MINIMAL hides AUTO
  // One refresh for the whole HUD fold: the closed summary (a READOUT, so it
  // keeps its gold/red words) and the setting rows inside it (js/ui/setting-row.js).
  const on = !document.body.classList.contains("hud-hidden");
  SettingRow.paint($("pm-hidehud"), on ? "on" : "off");
  SettingRow.paint($("pm-hudprofile"), hudProfile);
  SettingRow.paint($("pm-hudmetrics"), hudMetricsLayout);
  SettingRow.paint($("pm-hudmap"), hudMapVis);
  SettingRow.paint($("pm-hudgaps"), hudGapsVis);
  if ($("pm-rivalenergy")) SettingRow.paint($("pm-rivalenergy"), rivalEnergyIntel);
  // HUD > MIRROR is owned by js/render/shared/mirror-pass.js; the fold reads it back from the store.
  const hudMirror = MirrorPass.MODES.indexOf(store.get("hudMirror", "auto")) < 0 ? "auto" : store.get("hudMirror", "auto");
  SettingRow.paint($("pm-hudmirror"), hudMirror);
  const note = $("pm-hudmetrics-note");
  if (note) note.textContent = hudLayoutNote();
  const sum = $("pm-hud-details-sum");
  if (!sum) return;
  const bits = [["k", "HUD"], [on ? "on" : "off", on ? "ON" : "OFF"],
    ["val", hudProfile.toUpperCase()], ["val", hudMetricsLayout.toUpperCase()],
    [gone(hudMapVis) ? "off" : "on", gone(hudMapVis) ? "NO MAP" : "MAP"],
    [gone(hudGapsVis) ? "off" : "on", gone(hudGapsVis) ? "NO GAPS" : "GAPS"],
    [hudMirror === "off" ? "off" : "on", hudMirror === "off" ? "NO MIRROR" : "MIRROR " + hudMirror.toUpperCase()]];
  sum.innerHTML = bits.map((p, i) => (i ? '<span data-fold="sep"> · </span>' : "") +
    '<span data-fold="' + p[0] + '">' + p[1] + "</span>").join("");
}
function syncMetricsOverlayCompact() {
  const metrics = document.getElementById("game-metrics");
  if (!metrics) return;
  const compact = hudPrefs.hudProfile === "minimal" || hudPrefs.hudMetricsLayout === "compact";
  if (compact) metrics.dataset.compact = "1";
  else delete metrics.dataset.compact;
}
// Manual gears: tilt (thumbs free) or desktop keyboard. BUTTONS already owns
// both thumbs (arrows + pedals); TOUCH auto-throttles — neither has a free
// hand for a shifter.
function gearsManual(forceTouch = false) {
  return manualMode && (steerMode === "tilt" || !Input.touchDrivingControls() && !forceTouch);
}
/* AUTO-THROTTLE IS AN OPTION NOW, not only a consequence of TOUCH mode.
   XAG 107's worked example of an input barrier is literally a racing game's
   held accelerator — "holding down RT to keep the car accelerating throughout
   a 3-minute race" — and its point is that REMAPPING does not fix fatigue,
   only a toggle does. Forza ships throttle assist for the same reason.
   The TOUCH clause stays exactly as it was: there the drag already owns the
   thumb, so it is not a preference but a fact about the control scheme. */
let autoThrottleOpt = store.get("autoThrottle", false);
let throttleLatchOpt = store.get("throttleLatch", false);
function autoThrottle(forceTouch = false) { return autoThrottleOpt || ((forceTouch || Input.touchDrivingControls()) && steerMode === "touch"); }
// Left/right-handed docks. F1 Mobile enumerates both as first-class control
// schemes rather than hiding a toggle; the whole feature here is which dock
// each thumb group lands in, so CSS does it (body.mirror-controls).
let mirrorControls = store.get("mirrorControls", false);
function applyMirrorControls() { document.body.classList.toggle("mirror-controls", mirrorControls); }
let season = SeasonCal.load();      // standalone owner adds score maps, config snapshot and revision guard

// ---------- physics constants ----------
// The immutable numbers live in js/physics/consts.js (global PhysicsConsts)
// together with the rationale that tuned them; game.js destructures them once
// here. Everything slider- or harness-tunable stays a `let` below.
const { VMAX, ACCEL, BRAKE, REVERSE_MAX, REVERSE_ACCEL, COAST_DRAG,
        GRAVITY_SLOPE, LAT_MAX, LAT_REF, STEER_VMAX, FRONT_WEIGHT,
        WT_LONG, DOWNFORCE, X_OPEN_RATE, X_CLOSE_RATE,
        X_MIN_SPEED, OT_MIN_SPEED, OFF_GRIP, ASSIST_KUS, LINE_PURSUIT,
        LONG_GRIP, GRASS_V, KERB_SHAKE, KERB_CUE_HOLD,
        DEPLOY_A,
        OT_GAP, GEARS, GEAR_TOP, IDLE_RPM, MAX_RPM, diffRow, BAND_CEIL,
        TOW_RANGE, TOW_FADE, TOW_HALF_W, REGEN_BRAKE_MUL, REGEN_PEDAL_K } = PhysicsConsts;
// X_VMAX_GAIN_*/X_DF_LOSS_*/X_COAST_CUT_*/DRAIN_*/REGEN_LO|HI/OT_TIME_* now
// live behind PaceMath (js/race/pace-math.js) — it reads PhysicsConsts itself.
// Global pace multiplier on top speed AND acceleration, applied to EVERY car
// (player + AI) so the whole field speeds up/slows down together and the racing
// stays competitive. Driven by the OVERALL SPEED slider, with 1.0 as the internal physics scale.
// driveTune.PACE scales the car's real GROUND speed and nothing else. Every threshold and
// normaliser here is written against the bare VMAX, so comparing raw speeds would
// shrink the envelope with it: at pace 2 the top speed (~45 m/s) sits inside 6th
// gear's band and the tach and dial stall mid-sweep; above pace ~1.02 the MANUAL
// top-gear limiter (gearHi(8) + 1.5 = 73.5 m/s) would swallow the slider.
//
// So: vTop() is where the envelope actually tops out in m/s, and vStd() re-expresses
// a real speed on the STANDARD (pace-5) scale. Normalisers divide by vTop();
// hard-coded speed thresholds compare against vStd(speed). Every constant below —
// VMAX, GEAR_TOP, TAPER_LO/HI, GRASS_V, driveTune.STEER_SPEED_REF, the bare 20/18 literals —
// keeps its value and meaning, and the gearbox, tach,
// dial and speed-driven effects span their full range at any setting. The slider
// changes what each of those speeds MEANS on the ground, not the range.
// driveTune.PACE / ERS math lives in js/race/pace-math.js (PaceMath.create) — pure move,
// byte-identical. deps are getters so live `let`s (driveTune.PACE, cars, track, raceCtl)
// stay owned here; VMAX is the destructured PhysicsConsts binding.
const driveTune = DriveTune.create(SteerTuning.defaultPace);
const {
  vTop, vStd, aStd, pace, xVmaxGain, paceRef, xCoastCut, xDfLoss,
  isErsDeploying, drainFor, regenFor, otTimeFor, deployTaper, regenSpeedK, aeroDfMult, gearHi, rpmFor,
} = PaceMath.create({
  getPACE: () => driveTune.PACE,
  getVMAX: () => VMAX,
  getCars: () => cars,
  getTrack: () => track,
  getRaceCtl: () => raceCtl,
});
// BEACHED: off the road and crawling at the grass-drag floor — the rescue gate
// for the player AND the AI (the AI's own `offT > 0.5` read the track-limits
// counter, which resets to -2 every 1.2 s, so its rescue could never fire).
const _ersHeld = new WeakSet();   // cars inside a BOOST hold (lane limiter, box, caution) as of their last step (#6546 P4)
const _beachGain = new WeakMap();   // car -> { v: last vStd, a: ~1 s EMA of its gain rate }: the player rescue's "not gaining" test (#6546 P3)
function beachedAt(c) { return c.offroad && c.speed < GRASS_V * 0.6 * pace.k + 1.5 * pace.k; }
function dashKph(v) { return vStd(v) * 3.6; }
// And the other direction: what the car ACTUALLY pulls on the ground right now,
// as vTop() is what it actually tops out at. Anything modelling the car from
// outside the driving loop needs this, not the bare constant — js/race/quali-model.js
// took `G.ACCEL` and so simulated a field that accelerated at pace-5 rates into
// a pace-scaled vTop() ceiling, which is exactly the mismatch the G façade's own
// comment promises does not exist ("off the SAME numbers the driving model
// uses"). Floored like vTop().
function aTop()  { return ACCEL * pace.k; }
// Player steering inputs into the dynamic model below. driveTune.WHEELBASE is the game's
// yaw-response axle spacing (3.2 m default, 3.6 m STANDARD), not the real car's — a SHORTER wheelbase has a smaller yaw inertia so it turns in
// harder/faster (the RESPONSE slider). driveTune.STEER_EXPO shapes the input: >1 = gentle
// near centre (fine, non-twitchy corrections) while keeping full lock at the
// stops. driveTune.STEER_MAX_SLIP is the max road-wheel steer ANGLE (radians) the driver
// can command; driveTune.STEER_SPEED_REF tapers that lock a little at speed for stability.
// All four are tuned live by the pause-menu sliders, so they're `let`.
                            // higher = keeps more steering at speed (SPEED STEER slider)
// Dynamic single-track ("bicycle") tyre model for the player. Each axle makes a
// lateral force from its SLIP ANGLE (how far its travel differs from where it
// points), soft-saturating at a friction limit (the grip circle). Cornering
// force — not a kinematic "rotate the car and it follows" rule — curves the
// path, so the car can never rotate faster than the tyres can grip: overcook a
// corner and the FRONT washes wide (understeer); loosen the rear and it steps
// out (oversteer). Both emerge from the same equations instead of being faked.
//   c.yawRateCur  yaw rate r (rad/s, + = nose swinging right)
//   c.vLat        body lateral velocity (m/s, + = sliding right)
// driveTune.DRIFT/driveTune.ROAD_FOLLOW etc. stay `let` so the pause sliders can tune them live.
                          // removed as a player control; left settable for the debug bridge.
// A car's driveTune.PACE as the AI judges it: vmax less its X-mode gain, and for a HUMAN x its paceF (AiDrive.paceSample). A net-owned human never reaches updateCar's stamp, so it reads vTop().
// xVmaxGain / paceRef / xDfLoss / xCoastCut: js/race/pace-math.js
function paceVmax(o) { return (o._vmaxNow || (o.human ? vTop() : 0)) / (1 + xVmaxGain(o) * (o.aeroX || 0)) * (o.human ? (o.paceF || 1) : 1); }
// Scripted field pace (tierV×skill) for AiDrive.pairEdgeN (pass-completion): the one body is AiDrive's (trailStep reads it too).
const scriptPace = AiDrive.scriptPaceOf;
// These four are `let` so the tuning harness (setPhysics) can sweep them: the core feel levers, not pause-menu sliders.
// driveTune.FRONT_GRIP: front friction bias (<1, understeer-safe). YAW_DAMP: arcade yaw stability. YAW_INERTIA: rotational
// inertia scale (<1 = snappier turn-in, quicker chicanes). PLAYER_GRIP: forgiveness headroom over the AI.
// Steering assist ("DRIVING HELP"): road-wheel steer toward the upcoming curvature, routed THROUGH the tyres (grip-limited)
// like the driver's own steering. DEFAULT 0, OPT-IN: at 0.7 the game applied ~20-40 % of lock, an invisible hand against
// your inputs. RELAX still turns it on; nothing else steers the car by default.
// FRENET SCALE FACTOR h = 1 + k·x (+x right of the centreline; k > 0 curves screen-left): a line x metres off the centreline
// is an arc of length h × centreline, so arc-length progress divides by h and the steered curvature is k/h.
// MEASURED, not modelled: h is the chord ratio of the offset line over a ±H_D window of the SAME sampler that rebuilds the
// car's world position, so they cannot disagree. The closed form with Tracks.curvature() is wrong where it matters (k is
// smoothed over ±12 m; Bahrain hairpins ~34 % modelled error vs ~2 % here). The window also smooths curvature spikes.
// Clamped (chart valid only inside the centre of curvature, h → 0 at x = -1/k); the real worst case is h ≈ 0.5, so 0.45
// leaves honest geometry untouched.
const H_D = 2;   // m — half-window of the central difference
const _hA = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
const _hB = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
const _trk = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
// READ (s, x) OFF the car's world position — a MEASUREMENT, not a constraint.
// The player is a rigid body in metres of world space (px, pz, head); the track
// is something it happens to be driving over. This is the timing loop, not the
// steering: nothing here may ever push the car around.
//
// Predictor + LOCAL refinement, deliberately never a global search:
//   - the predictor advances s by the distance travelled along the road, divided
//     by the Frenet stretch h, so it is already correct to first order;
//   - two Newton steps then pin s to the exact foot of the perpendicular
//     ((P - C(s))·t = 0), so the reading cannot drift away from the truth.
// Because s never moves more than a few metres from last frame's value, it
// cannot snap onto the wrong leg of a hairpin — which is exactly what a global
// Tracks.project() search does. Keeping the search local buys the robustness of the road
// frame without surrendering the car's independence to it.
// Writes into the module-scope _tf (no per-frame allocation, like the rest of
// the loop). Returns it for convenience.
const _tf = { s: 0, x: 0 };
const _tfSamp = { track: null, s: NaN, x: NaN, px: NaN, pz: NaN, sp: NaN };   // the (track, s) of _trk's last sample: sampleAt below
// Two plain steps, then secant steps along/h (no curvature read); bit-identical on-road (track-from-projection-vm).
function trackFrom(px, pz, sPredicted) {
  const m = _tfSamp; if (px === m.px && pz === m.pz && sPredicted === m.sp && track === m.track) { _tf.s = m.s; _tf.x = m.x; return _tf; } let s = wrapS(sPredicted), aPrev = 0, dPrev = 0, fresh = false;
  for (let i = 0; i < 6; i++) {
    Tracks.sample(track, s, _trk);
    let tx = _trk.t[0], tz = _trk.t[2];
    const tl = Math.sqrt(tx * tx + tz * tz) || 1; tx /= tl; tz /= tl;
    const along = (px - _trk.p[0]) * tx + (pz - _trk.p[2]) * tz;
    if (Math.abs(along) < (i < 2 ? 1e-3 : 0.05)) { fresh = true; break; }
    // Cap the step so one bad sample can't fling the reading down the track.
    const h = i < 2 ? 1 : (aPrev - along) / dPrev, d = clamp(along / clamp(Number.isFinite(h) ? h : 1, 0.1, 2.5), -12, 12); s = wrapS(s + d); aPrev = along; dPrev = d;
  }
  if (!fresh) Tracks.sample(track, s, _trk);
  let rx = _trk.r[0], rz = _trk.r[2];
  const rl = Math.sqrt(rx * rx + rz * rz) || 1; rx /= rl; rz /= rl;
  _tf.s = s;
  _tf.x = (px - _trk.p[0]) * rx + (pz - _trk.p[2]) * rz;
  m.track = track; m.s = s; m.x = _tf.x; m.px = px; m.pz = pz; m.sp = sPredicted;
  return _tf;
}
// Tracks.sample(track, s, out), served from trackFrom's LAST sample when it is
// the same (track, s): every render caller of playerAnchor re-sampled exactly
// that point (hunt 2 F6). Tracks.sample is pure and writes p/t/r/hw only, so
// the copy is bit-identical; any other s samples as before. _trk is private to
// trackFrom, and the key is a private copy (__apex.trackFrom hands out _tf).
function sampleAt(s, out) {
  if (s !== _tfSamp.s || track !== _tfSamp.track) return Tracks.sample(track, s, out);
  const a = _trk, p = out.p, t = out.t, r = out.r;
  p[0] = a.p[0]; p[1] = a.p[1]; p[2] = a.p[2]; t[0] = a.t[0]; t[1] = a.t[1]; t[2] = a.t[2];
  r[0] = a.r[0]; r[1] = a.r[1]; r[2] = a.r[2]; out.hw = a.hw;
  return out;
}
// The EXACT INVERSE of trackFrom's lateral step — same normalisation, so a
// world → (s, x) → world round-trip is the identity.
//
// This has to be exact, because the two are used in a loop: the car's world
// position produces (s, x), and the hard constraints (barrier, car-to-car
// contact) push (s, x) back into the world position. Reconstructing with the RAW
// sample.r instead makes that loop lossy. sample() lerps between adjacent unit
// node vectors, so |r| = cos(θ/2) < 1, and on a banked corner the horizontal
// part shrinks further to cos(bank) — about 0.95 through Zandvoort's banking.
// A loop with per-frame gain 0.95 drags x to 5 % of itself in one second: the
// car gets sucked onto the centreline and fights you the whole way there. That
// is precisely the "pulled and oscillating around the centre line" bug.
const _wf = { x: 0, z: 0 };   // world X/Z out-param (no per-frame allocation)
function worldFromTrack(s, x, out) {
  Tracks.sample(track, s, out);
  let rx = out.r[0], rz = out.r[2];
  const rl = Math.sqrt(rx * rx + rz * rz) || 1; rx /= rl; rz /= rl;
  _wf.x = out.p[0] + rx * x;
  _wf.z = out.p[2] + rz * x;
  return _wf;
}
function frenetH(s, x) {
  TrackSpline.sampleXZ(track, wrapS(s - H_D), _hA);
  TrackSpline.sampleXZ(track, wrapS(s + H_D), _hB);
  const cx = _hB.p[0] - _hA.p[0], cz = _hB.p[2] - _hA.p[2];
  const ox = cx + (_hB.r[0] - _hA.r[0]) * x, oz = cz + (_hB.r[2] - _hA.r[2]) * x;
  const cLen = Math.sqrt(cx * cx + cz * cz);   // sqrt, not Math.hypot, in the substep: hypot allocates on V8 (#15214)
  if (!(cLen > 1e-4)) return 1;
  return clamp(Math.sqrt(ox * ox + oz * oz) / cLen, 0.45, 1.8);
}
// isErsDeploying / drainFor / regenFor / otTimeFor / deployTaper / regenSpeedK: js/race/pace-math.js

let /** @type {ReturnType<typeof AeroZones.create> | null} */ aeroZ = null;   // AeroZones.create(G), assigned once G exists (below)
// -- ACTIVE AERO: ACTIVATION ZONES -------------------------------------------
// The zone GEOMETRY lives in js/physics/aero-zones.js (AeroZones.create(G), wired
// after the G façade as `aeroZ`). It is pure circuit geometry — curvature in,
// arc-metre spans out — and knows nothing about a car. What stays here is the
// half that reads car state: whether THIS car is in a zone, and what opening
// the wing costs it.
//
// X_STRAIGHT_T / X_ZONE_K / X_ZONE_VREF / X_ZONE_MIN / X_ZONE_STEP live with the
// geometry. (The first two were COPIED rather than moved when this was
// extracted, so dead duplicates sat up at ~line 395 for a while with this
// comment asserting they had gone. An extraction is not done until the
// originals are deleted.)
function inAeroZone(c) { return !!aeroZ.at(wrapS(c.s)); }   // inside an activation zone (js/physics/aero-zones.js)
// aeroDfMult: js/race/pace-math.js — live downforce multiplier on the DOWNFORCE
// (aero-load) term. 1 in Z-mode, 1 - X_DF_LOSS with the flaps fully open.

// ── seeded simulation randomness ────────────────────────────────────────────
// Everything that FEEDS THE SIMULATION draws from here, never Math.random(), so
// a run can be reproduced: same seed + same inputs => same result. Without this
// two runs of one scenario diverge immediately (the AI overtake roll below is
// per-tick, per-car), which makes any A/B — physics tuning, an agent policy
// comparison, tests/agent-drive-bench — a comparison of runs that were never
// comparable.
//
// Cosmetic randomness (camera shake, lightning, particles, audio noise) stays on
// Math.random() DELIBERATELY. It must not consume this stream: drawing from it
// would shift every subsequent sim value, so whether a spark spawned would
// change where a car ends up. Visual-only code must not perturb the sim.
//
// LCG, same constants as glibc; matches the ten-line generator in the Luden.io
// agent template. Cheap, seedable, and long-period enough for a race.
let _simSeed = 1;
let _simRngState = 1 >>> 0;
function simSeed(v, stream) {   // stream: a number resumes the draw stream there instead of at the seed; `true` reads its position (DailyChallenge hands both back on stop)
  if (v !== undefined) {
    _simSeed = (v >>> 0) || 1;
    _simRngState = typeof stream === "number" ? stream >>> 0 : _simSeed;
  }
  return stream === true ? _simRngState : _simSeed;
}
// A PLAYER'S SESSION starts from a fresh seed: at a fixed 1 the first race after
// every page load was the same race (retirements, weather arc, mistakes,
// strategies). Kept at 1 under automation (navigator.webdriver: Playwright, the
// Chrome MCP), pinned by ?seed=N (the game-vm harness passes ?seed=1); daily,
// career and net play set their own. It resets the stream and draws nothing.
(function bootSeed() {
  try {
    const q = typeof location !== "undefined" ? new URLSearchParams(location.search || "").get("seed") : null;
    if (q) { simSeed(+q); return; }
    if (typeof navigator !== "undefined" && navigator.webdriver) return;
    const a = new Uint32Array(1);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(a); else a[0] = Math.random() * 4294967296;
    simSeed(a[0]);
  } catch (_) { /* keep 1 */ }
})();
// uniform [0,1) — the drop-in for Math.random() on sim paths
function simRnd() {
  _simRngState = (Math.imul(_simRngState, 1103515245) + 12345) >>> 0;
  return _simRngState / 0x100000000;
}
// 8-speed gearbox with realistic PROGRESSIVE ratios (research: real/F1 gearboxes
// space the ratios so the steps shrink in the higher gears). So an upshift drops
// the revs a lot in the low gears and less up top, and every shift lands back in
// the ~8.7-11.3k power band (F1's optimal ~8-12k) before climbing to the limit —
// rather than dropping to idle or barely dropping at all. Top speed fraction of VMAX.
// F1-authentic 8 gears (GEARS / GEAR_TOP / IDLE_RPM / MAX_RPM: js/physics/consts.js).
// GEAR_TOP is a fraction of the speed ENVELOPE, so these track vTop() rather than
// the bare VMAX: all eight gears stay reachable at any OVERALL SPEED setting, the
// tach sweeps its whole band, and the manual top-gear limiter (which caps accelCeil
// at gearHi(8) + 1.5) stops swallowing the slider above pace ~1.02. driveTune.PACE only —
// NOT playerMods.speed, so an engine upgrade still nudges you past 8th's top into
// the rev clamp exactly as before.
function gearLo(g) { return g > 1 ? vTop() * GEAR_TOP[g - 2] : 0; }
// gearHi / rpmFor: js/race/pace-math.js
function naturalGear(speed) {
  for (let g = 1; g <= GEARS; g++) if (speed <= gearHi(g) + 0.01) return g;
  return GEARS;
}
const GAME_LAPS = 3;
const TT_LAPS = 4;          // time trial: four flying laps (a rolling start: js/race/flying-start.js)
// Weather predicates from continuous trackWetness (TyreModel's WET_ROAD / RAIN
// ladder, the one treadFor reads). Atmosphere profiles keep reading raceWeather enum.
function isWetRoad() { return wxArc.isWetRoad(); }
function isRaining() { return trackWetness() >= TyreModel.RAIN; }
// The view's own sky / surface (a local storm cell, js/race/rain-cells.js), not the lap mean: lightning, thunder and wet-car SFX follow what the player is under.
function isRainingView() { return wxArc ? wxArc.viewRainfall() >= TyreModel.RAIN : isRaining(); }
function carWet(c) { return c && wxArc ? wxArc.wetnessAt(c.s, c.x) : trackWetness(); } function isWetAt(c = player) { return wxArc.isWetAt(c); }   // the surface under car c (lap mean without an arc); no argument = the player: the engine-audio wet feeds (setEngine, setSkid, grid idle, and feedReplayScrub, which calls it bare; #7252)
// Road grip by weather AND fitted tyre (table WET_GRIP) — see docs/PHYSICS.md
// "Weather and tyres". No car => the slick column.
function trackWetness() { return wxArc ? wxArc.wetness() : TyreModel.wetness(raceWeather, null); }   // the arc's lagged road state (js/race/weather-arc.js)
function gripMult(c) { return TyreModel.carGrip(c, raceWeather, trackWetness(), carWet(c)); }   // grip: the SURFACE under the car (a local shower, js/race/rain-cells.js; docs/PHYSICS.md); tread: the lap mean

// Pose Ghost + InputGhost start together on every TT lap arm so an incident /
// reverse-crossing / spoiled class cannot leave the input stream attached to a
// dead pose recorder (or the reverse).
function restartTTRecorders() {
  Ghost.startLap();
  // One meta builder (#10404): session-records' inputMeta reads G.seed, i.e. simSeed(). The stub has none:
  // a TT lap only arms after ensureRaceSession landed the real module.
  if (typeof InputGhost !== "undefined" && records.inputMeta) InputGhost.startLap(records.inputMeta());
}

// FINAL LAP is the leader's, once per race (#10303 L1), again if a red flag re-runs it (#14778): no recall on a recross; never a 1-lap session's start.
function finalLap(c) {
  if (lapRec.finalLap || c.lap !== lapsTarget || lapsTarget < 2) return;
  lapRec.finalLap = 1; raceRadio.callsLastLap() || announce("FINAL LAP", 1.6, "race");   // the radio's call counts
}

// Finish-dependent effects wait for all motion owners' crossing timestamps.
// Lap clocks, bests and recorders still update immediately inside updateCar.
function onCarLineFinish(c, cross) {
  if (RaceControl.deferLine(c, cross, c.s, onCarLineFinish)) return;
  // The host times the AI for its guests: no `code` (matched before driverId), no `fin` (the pose finishes it) (#16343).
  if (cross.lapValid && !c.local && !c.human && netPlay.active() && netPlay.ownsRaceControl()) netPlay.reportLap({ lap: c.lap, time: cross.lapDone, best: c.best, driverId: c.driverId, ...netPlay.penWire(c) });
  if ((cross.lapValid || cross.flagged) && c.local && netPlay.active()) netPlay.reportLap({ lap: c.lap, time: cross.lapValid ? cross.lapDone : null, best: c.best,   // no best yet: Infinity is null in JSON
    code: c.code, fin: cross.flagged ? c.finishT : undefined, invalid: !cross.lapValid, ...netPlay.penWire(c) });
  if (cross.flagged && c.isPlayer && !raceRadio.callsResult()) announce("FINISH!", 2, "race");
}

// IncidentSim owns motion during a takeover, but the ordinary line-crossing
// presentation still belongs here. Core lap/clock/finish state is advanced by
// RaceControl.lineTransition for both callers; this hook handles only the local
// side effects that cannot live in a physics module.
function onIncidentLineCross(c, cross, newS) {
  if (!c || !cross || RaceControl.deferLine(c, cross, newS, onIncidentLineCross)) return;
  if (cross.direction < 0) {
    if (cross.changed) c._secValid = false;
    if (cross.changed && c.isPlayer) {
      lapRec.sectorIdx = sectorAt(newS); lapRec.sectorStartT = c.lapTime; lapRec.sectorValid = false;
      if (isTimeTrial()) restartTTRecorders();
    }
    return;
  }
  c._secT0 = 0;
  if (c.isPlayer) { lapRec.sectorIdx = 0; lapRec.sectorStartT = 0; }
  finalLap(c);
  if (cross.flagged) {
    // The lap is incident-invalid, so do not publish it as a timed lap. A
    // finish stamp is still authoritative and must reach the other peer; null
    // time/best keep the invalid lap out of timing comparisons.
    penLap(c, { fin: raceT });
    if (c.isPlayer && !raceRadio.callsResult()) announce("FINISH!", 2, "race");
  }
}

// DIRTY AIR lives on PhysicsConsts.DirtyAir. SYMMETRIC: c.wake is
// positions-only for EVERY car; only the tow BENEFIT (c.towing) is gated.
const CAUTION_BRAKE = 0.5;       // fraction of BRAKE a car above the caution delta pace sheds at
const _towWin = { range: TOW_RANGE, fade: TOW_FADE, halfW: TOW_HALF_W };
function wakeOf(gap, dx) { return PhysicsConsts.DirtyAir.wakeOf(gap, dx, raceDirtyAir, _towWin); }
function dirtyAirMul(wake, speed) {
  return PhysicsConsts.DirtyAir.mul(wake, speed, raceDirtyAir, DOWNFORCE, vTop());
}

// ---------- state ----------
let state = "menu", titleVisit = 0, homeDataHubActivation = 0;
function setState(next, why) { if (next !== state) { Log.info("game", "State " + state + "->" + next + " why=" + why + " raceT=" + (+raceT || 0).toFixed(1)); titleVisit++; if (next === "menu") HudElements.setSession(null); } state = next; }   // THE one writer: every transition is logged
let track = null, builtTrackId = null, builtTrackNight = null;
const photoRaceLens = { visit: -1, aspect: 0, viewport: 0, mode: -1, fovY: 0 };
let gridPreOrdered = false;   // set by gridUp(); read by js/net/netplay.js — see there
// The field size the painted grid was built for. In the rebuild guard with
// id and night because the box paint is baked into the start-line decal:
// racing the same circuit again with MY TEAM selected changes the field
// without changing either of the other two, and the paint would be stale.
// builtTrackBare: built without its lazy scenery closure (a failed fetch builds
// bare). Not in the guard's identity, so bareStale() makes the next load rebuild
// once the closure is resident — every ensureScenery asks again (#3570).
let builtGridSlots = null, builtTrackBare = false;
const bareStale = () => builtTrackBare && !!builtTrackId && sceneryResident(builtTrackId);
let cars = [], player = null;
let raceT = 0, countT = 0, lightsLit = 0, resultT = 0, netGreen = null, cmpAtFlag = null;   // two-compound gate at the first flag (#8139)
let pendingFinishQuit = false, qThen;   // G.quitToMenu(then): `then` opens a screen after MenuQuitTail (deferred on a software raster, where its setFlow("gp") reset a career hub opened straight after, F1); kept across a settling finish
const postFinish = { solo: false, since: -1 };   // RaceControl.finishDelay's post-finish wait (+ net, first)
// Countdown setGridIdle opts — reused every frame (was a fresh {} on the
// countdown return path, ~60 allocs/s until lights-out).
const _gridIdleOpts = { soundOn: false, wet: false, step: true }, _carVoice = { drive: (c) => c.tyreBaseMods?.drive || garageBuild.grid?.get(c), manual: gearsManual };
// THE LIGHTS-OUT INSTANT ON THE RACE CLOCK. AiStart.launchMul/launchDone read
// their time as seconds since green, and raceT is that only for a first
// start — a red-flag restart resumes the clock the flag stopped, so without
// an origin launchDone() would go instantly true at raceT 600 and every AI
// would launch at a flat multiplier while the player reacts to the lights.
// 0 for a first start, where raceT is zeroed at green anyway.
let launchT0 = 0;
// B1 — RACE CONTROL (local yellow / VSC / safety car) lives in
// js/race/race-control.js. A READ-ONLY race-logic layer: it consumes
// DebrisWorld.hazards() and drives the HUD flag, and NEVER writes speed, px,
// pz, head or (s, x). The five below are thin passes through to it, kept as
// hoisted function declarations so the G façade below can name them directly.
let /** @type {ReturnType<typeof RaceControl.create> | null} */ raceCtl = null;   // RaceControl.create(G), assigned once G exists (below)
let /** @type {ReturnType<typeof WeatherArc.create> | null} */ wxArc = null; function dropDerivedPlan() { wxArc && wxArc.plan === wxArc._derived && (wxArc.plan = null); }   // WeatherArc.create(G, deps), same deferral — live weather
let /** @type {ReturnType<typeof TyreModel.create> | null} */ tyres = null;     // TyreModel.create(env), same deferral
let /** @type {ReturnType<typeof PitLane.create> | null} */ pits = null;      // PitLane.create(G), same deferral
let _pitCrewDrawn = () => 0;   // filled after CarDraw.create — __apex.pit() drains it
// NO PASSING UNDER THE SC / VSC, for the player (the AI holds station by
// construction): a place gained must go back inside the window, or it is priced
// at the flag (js/race/sporting-regs.js; FIA 2026 SR B5.12.2(c), B5.13.2(c)).
// A car slowed by an obvious problem may be passed under a caution
// mid-incident, being rescued as stuck, or beached in the run-off.
const postLim = { r: 0, l: 0, minOut: 0, side: 0 };   // Tracks.postLimits' reused out-param
// …or all but stopped on the track (a first-lap jam: passing a car at walking
// pace is passing a car with an obvious problem).
const stricken = (o) => incidentSim.owns(o) || (o.rescueT || 0) > 0.25 || (!!o.offroad && (o.offT || 0) > 0.5)
  || (raceCtl?.level !== FLAG.RED && !(o.pitState && o.pitState !== "none") && (o.speed || 0) < vTop() * 0.05);
const cautionFair = (o) => SportingRegs.exempt(o) || stricken(o);   // a car it is legal to pass under a caution
// LOCAL YELLOW (#10300 A5; with o null it also tells the player's yellowWatch it is in the sector): no AI pass, attack or Overtake in the yellow sector but on a cautionFair car;
// a sector < 0 holds everywhere.
function aiYellowHold(c, o) {
  if (raceCtl.level !== FLAG.YELLOW || (o && cautionFair(o))) return false;
  const sec = raceCtl.sector;
  return sec < 0 || sectorAt(c.s) === sec;
}
// Local yellow (#10588 C2): warn, then +10 s if the place is not given back.
const yellowWatch = SportingRegs.createYellowWatch(0, stricken);
// An invalid LAP with the penalty ledger: a flagged finish, or a pass charged at the flag (#10267).
function penLap(c, x) { if (c.local && netPlay.active()) netPlay.reportLap({ lap: c.lap, time: null, best: null, code: c.code, invalid: true, ...x, ...netPlay.penWire(c) }); }
function yellowPassCall(ev) {
  if (!ev || !player) return;
  Log.info("game", "Yellow pass " + ev.type + " n=" + (ev.n || 0) + (ev.sec ? " pen=+" + ev.sec + "s" : "") + " lap=" + player.lap);
  if (ev.type === "cleared") { announce("POSITION RETURNED — NO PENALTY", 1.5, "penalty-warn"); return; }
  if (ev.type === "warn") { announce("YELLOW FLAG — GIVE THE POSITION BACK", 2.5, "penalty-warn", () => yellowWatch.info().owed > 0); return; }
  SportingRegs.addPenalty(player, "caution-pass", ev.sec, "overtaking under yellow");
  resultT = 0; if (player.finished) penLap(player);
  announce("+" + ev.sec + "s PENALTY — OVERTAKING UNDER YELLOW", 3, "penalty-hit");
  if (soundOn) GameAudio.penalty();
}
const scWatch = SportingRegs.createPassWatch(0, stricken);
// BLUE FLAGS, player only (AI: AiDrive.letPassCase): held up while lapped → warn, then +5 s
// (sporting-regs.js; ISC App. H 2.5.5(e) / App. L Ch. IV 2(a); 2026 Penalty Guidelines).
const blueWatch = SportingRegs.createBlueFlagWatch(stricken);
function scPassCall(ev) {
  if (!ev || !player) return; Log.info("game", "Caution pass " + ev.type + " n=" + (ev.n || 0) + (ev.sec ? " pen=+" + ev.sec + "s" : "") + " lap=" + player.lap + " level=" + raceCtl.level); if (ev.type === "cleared") { announce("POSITION RETURNED — NO PENALTY", 1.5, "penalty-warn"); return; }
  if (ev.type === "warn") { announce("GIVE THE POSITION BACK" + (ev.n > 1 ? " — " + ev.n + " PLACES" : ""), 2.5, "penalty-warn", () => scWatch.info().owed > 0); return; }
  SportingRegs.addPenalty(player, "caution-pass", ev.sec, "overtaking under caution");
  // Restart a running results countdown: the penalty may reorder the finish. A give-back charged at the flag missed the finishing LAP: resend the ledger (#10267).
  resultT = 0; if (player.finished) penLap(player);
  announce("+" + ev.sec + "s PENALTY — OVERTAKING UNDER CAUTION", 3, "penalty-hit");
  if (soundOn) GameAudio.penalty();
}
function blueFlagCall(ev) {
  if (!ev || !player) return;
  Log.info("game", "Blue flag " + ev.type + (ev.code ? " code=" + ev.code : "") + (ev.sec ? " pen=+" + ev.sec + "s" : "") + " lap=" + player.lap);
  if (ev.type === "warn") { announce("BLUE FLAG WARNING", 2, "penalty-warn"); return; }
  SportingRegs.addPenalty(player, "blue-flags", ev.sec, "ignoring blue flags"); resultT = 0;
  announce("+" + ev.sec + "s IGNORING BLUE FLAGS", 3, "penalty-hit");
  if (soundOn) GameAudio.penalty();
}
// The cue phases that turn the pit ENTRANCE lamps green (SceneryPits): you are
// called in and still on your way to the box. Not `out`/`served`/`merge` — by
// then you are leaving, and not `missed`.
const PIT_LAMP_GREEN = ["near", "enter", "armed", "lane", "keep", "near-box", "square", "stop", "box"];
let /** @type {ReturnType<typeof RaceEngineer.create> | null} */ engineer = null;  // RaceEngineer.create(G), same deferral
function setCautionEnabled(on) { return raceCtl.setEnabled(on); }   // syncRedOrder clears redOrder once no red/restart needs it (#8345 F4)
const redOrder = new Map(), anyFinished = () => { for (let i = 0; i < cars.length; i++) if (cars[i].finished) return true; return false; };
function syncRedOrder() {
  // Auto-clear drops the flag one step before the restart consumes this snapshot.
  if (raceCtl.level < FLAG.RED) { if (!raceCtl.restartQueued) redOrder.clear(); return; }
  if (!redOrder.size) cars.filter((c) => !c.retired).sort((a, b) => b.prog - a.prog)
    .forEach((c, rank) => redOrder.set(c, { rank, lap: c.lap, prog: c.prog }));
}
function updateCaution(dt) {
  raceCtl.update(dt); syncRedOrder();
  if (state !== "race" || !player || isPractice() || isQuali() || realRace.owns(player)) return;
  yellowPassCall(yellowWatch.tick(player, ranked, player.retired || RaceControl.lineHeld(player) ? false : aiYellowHold(player, null), dt, raceCtl.level));
}
function applyCaution(d) { const applied = raceCtl.apply(d); if (applied) syncRedOrder(); return applied; }
function cautionInfo() { const i = raceCtl.info(), w = scWatch.info(), y = yellowWatch.info(), u = w.owed > 0 ? w : y; i.owed = u.owed; i.owedT = u.t; i.owedCode = u.code; return i; }   // + the give-back window (hud.js flag chip; a local yellow uses the same chip)
function cautionLevel() { return raceCtl.level; }   // allocation-free, for per-tick readers
function otEnabled() { return raceCtl.otEnabled(); }
let camEye = [0, 6, -10], camTgt = [0, 0, 0], camFov = 62, camFovBoost = 0;   // dynamic share of camFov, kept over the HFOV cap (#5015)
let camAncX = null, camAncZ = 0;      // last frame's car anchor — camera damps in the CAR's frame (see render())
let camAncNX = null, camAncNZ = 0;    // this frame's, published where renderPosOf() is in scope
let hideMeshes = {};   // debug: per-mesh visibility toggle (set via __apex.meshToggle)
let dbgCam = null;   // debug free camera override (set via __apex.view); null = chase
// ---- Photo mode: a free-fly camera launched from the LIGHTING TUNER so the
// scene can be inspected/photographed from anywhere, not just where the menu was
// opened. Feeds dbgCam every paused frame (see updatePhotoCam / tick()). ----
// The held fly-cam input (keys, sticks, drag, render scale to restore) lives in
// that module's closure (#9198).
// Studio light rig (__apex.studio): a ring of test lamps that follows the player
// car — inspect paint/reflection response on any track at any time of day,
// independent of the session's real lamps. null = off.
let _studioRig = null;
const _studioBuf = [];
function buildStudioRig() {
  const R = _studioRig;
  if (!player || player.px == null || !track) return null;
  const cx = player.px, cz = player.pz;
  Tracks.sample(track, ((player.s % track.total) + track.total) % track.total, smp);
  const cy = smp.p[1];
  _studioBuf.length = 0;
  for (let i = 0; i < R.n; i++) {
    const a = (i / R.n) * Math.PI * 2 + (R.spin || 0);
    const lx = cx + Math.cos(a) * R.dist, lz = cz + Math.sin(a) * R.dist, ly = cy + R.h;
    let ax = cx - lx, ay = (cy + 0.5) - ly, az = cz - lz;
    const al = Math.hypot(ax, ay, az) || 1;
    ax /= al; ay /= al; az /= al;
    const e = R.intensity * 0.55;   // same physical energy factor as track lamps
    _studioBuf.push(lx, ly, lz,
      R.color[0] * e, R.color[1] * e, R.color[2] * e,
      R.radius, ax, ay, az, 0.88, 0.60, 0.12, 0, 1);
  }
  // Overhead key: straight-down softbox above the car.
  const ek = R.intensity * 0.55 * 1.4;
  _studioBuf.push(cx, cy + R.h + 3, cz,
    R.color[0] * ek, R.color[1] * ek, R.color[2] * ek,
    R.radius, 0, -1, 0, 0.80, 0.45, 0.15, 0, 1);
  return _studioBuf;
}
let headlessMode = false;  // skip render() when true (headless control loop)
const { CAM_MODES } = CamModes;  // player camera modes (js/camera/mode-switch.js; eval-time — a HARD_EDGES pair)
let camMode = CamModes.fromSaved(store.get("camMode", 19));
// The game mode, on TWO axes. `flow` is what the run is FOR and survives a
// whole championship; `session` is what this one visit to the track IS. They
// are genuinely independent — a career weekend qualifies then races, so a
// single flat enum cannot say "career" and "qualifying" at once. `seasonMode`
// and `timeTrial` are DERIVED views handed out through the G façade, not
// state. CAREER is a championship too — same calendar, points and standings —
// it just carries a save across seasons.
let flow = "gp";            // "gp" | "season" | "career"
let session = "race";       // "race" | "tt" (solo against the clock) | "quali"
const isChampionship = () => flow === "season" || flow === "career";
// Does the grid come from a qualifying classification? A championship does
// unless its FORMAT switched qualifying off (quali() is true for a career and a
// friend race, so only a standalone season can); a one-off does when the player
// asked for it. Both startRace() (which reads quali.order) and the race-settings
// GO button ask this, and they must agree — a race that qualified and then
// gridded up P12 would throw the session away, and one that gridded from a
// classification it never ran would read a stale one.
const gridFromQuali = () => (isChampionship() ? SeasonCal.quali() : (qualiGrid() && !isTimeTrial() && !realRace.status().active));   // a one-off's rule never reaches a championship; a real race (Data Hub JUMP IN) has its own grid and never opens #quali (realRace: a later const, read at call time)
// The ONE way `flow` is written. Career's save is loaded at boot and stays loaded,
// so js/career/career.js has to be told whether its rules apply to the session that
// is running — otherwise a Grand Prix would quietly inherit the career's team
// development and its garage. Funnelling every write through here means that flag
// can never drift out of step with the mode.
function setFlow(v) { flow = v; Career.engage(v === "career"); SeasonCal.engage(v); }
const isTimeTrial = () => session === "tt";
const isQuali = () => session === "quali";
// PRACTICE is not a fourth `session` value, it is a flag ACROSS them: the point
// is to practise the session you are actually driving — a race start, a quali
// lap — not a separate mode that drives differently. It means exactly one
// thing: THIS SESSION IS UNSCORED. Everything that can rewind the player
// (checkpoints, rewind) is gated on it, because every one of them is a scoring
// exploit in a session that counts — `retry()` restores the car's own fields,
// and `penalty`/`cuts` are ordinary fields on that car.
// A Time Trial is always practisable, which is what the feature shipped as.
// Cleared by startRace() so it can never leak from one session into the next.
let practiceMode = false, drills = null;   // drills: LEARN's DrillRegistry host (js/learn-drills/registry.js), made on the first drill launch
const isPractice = () => practiceMode || isTimeTrial();
// A DUEL is a practice race against ONE bumped rival. Same trim that Time Trial
// and Quali already do to `cars` after makeCars(); the rival's stats come from
// the deltas argument DriverRatings.get() already takes for career development.
let duelMode = false;
// The SETTING sticks (like difficulty), but a duel is a one-off practice race:
// never a championship round, a time trial (Daily included) or a quali lap.
const duelOn = () => duelMode && !isChampionship() && !isTimeTrial() && !isQuali();
const duelSetting = () => duelMode;   // sticky race SETTING for session keys; gated use goes through duelOn()
// WHICH legend the duel rival is, or "" for the ordinary fastest-car duel. A
// race SETTING like duelMode itself, so it survives a restart the same way.
let duelLegend = "";
let lastOutMode = false;   // LAST OUT (#9563, D-048): js/race/last-out.js decides when it applies (LastOut.on)
// The full field as it was before startRace() narrowed `cars` to the lone
// qualifying car — Quali.simulate() needs every car to build a classification.
let qualiField = null;
// What the last career round paid, straight off Career.settleRound(). Null
// outside career and cleared at the top of every classification, so a Grand Prix
// can never inherit a career weekend's earnings panel.
let careerSettlement = null;
const isCareer = () => flow === "career";
let lapsTarget = GAME_LAPS; // laps before the session ends (GAME_LAPS or TT_LAPS)
let raceLaps = GAME_LAPS;      // user-selected lap count
// GRID RULE, for a one-off race (a championship has its own: champGrid below). A standing
// preference like DIFFICULTY and RELIABILITY, not a per-race reset. "tier" is
// the pace-order grid gridUp() has always built (player P12); "quali" grids
// off the qualifying session; "rev10" reverses the qualifying top ten
// (Formula 2's sprint-race rule); "revchamp" inverts the championship
// standings; "random" sorts on gridUp's own jitter draw. (The pre-rule boolean
// `raceQuali` key is no longer read: store.get returns SettingsDefaults first.)
// DEFAULT "quali" (Bryce, 2026-11-25, PR #6564): a random grid put fast cars behind slow ones,
// so 3-lap races ran as trains. No session falls back to the tier order; a saved choice is kept.
const GRID_RULES = ["tier", "quali", "rev10", "revchamp", "random"];
let raceGrid = store.get("raceGrid", "quali");
if (GRID_RULES.indexOf(raceGrid) < 0) raceGrid = "tier";
const qualiGrid = () => raceGrid === "quali" || raceGrid === "rev10";
// A CHAMPIONSHIP with qualifying off grids in championship order (FIA 2026 SR
// B2.5.4(a), B2.3.4(a)) — its own rule, apart from the one-off's. A saved
// REVERSED (championship-only) carries over; the rest was the one-off's.
const CHAMP_GRID_RULES = ["champ", "tier", "revchamp", "random"];
let champGrid = store.get("champGrid", raceGrid === "revchamp" ? "revchamp" : "champ");
if (CHAMP_GRID_RULES.indexOf(champGrid) < 0) champGrid = "champ";
if (raceGrid === "revchamp") raceGrid = "tier";   // championship-only, seeded above (#14175)
// A friend race has TWO humans on the grid, and both of their qualifying laps
// are real. The rival's arrives over the wire (NetPlay EV.QUALI) as
// driverId -> seconds; quali.simulate() takes the map and stops caring which of
// them is "the player". Cleared with the classification.
// Friend-race qualifying sync (peer laps, q-go gate) lives in js/race/quali-net.js.
let /** @type {ReturnType<typeof QualiNet.create> | null} */ qualiNet = null;
let raceWeather = "dry";       // a WeatherArc.IDS id; its one owner is setRaceWeather (#7883 R9): an unknown id reads "dry"
function setRaceWeather(v) { raceWeather = WeatherArc.IDS.includes(v) ? v : "dry"; dropDerivedPlan(); }
let raceTimeOfDay = "default"; // "default" | "dawn" | "day" | "dusk" | "night"
const lapRec = LapRecord.create();
let frameSky = {}, frame = {};
// ---------- sky / weather animation state ----------
// Continuously increasing render clock (seconds) fed to the sky shader each
// frame so clouds drift and stars twinkle even when the physics are frozen.
let _skyT = 0, _skyHold = false;   // hold: __apex.renderClock(t, true) freezes the sky for a reproducible capture
// Lightning state: base ambient colours saved from applyRaceSettings(), current
// flash intensity, remaining flash bright time, and next-flash countdown.
// …and the delay it was DRAWN with, which is what says how far away the strike
// was. stormFx._thunderT itself is ~0 at the tick thunder fires — that is what firing
// means — so deriving loudness from it gave every strike the same near-crack.
// Cloud cover target for the current session: set once in applyRaceSettings()
// and held constant so the sky doesn't shift mid-race (only the shader animates).
const stormFx = StormFlash.create();
const feel = { shake: 0, camRoll: 0, hitStop: 0, startHold: 0, countHold: false, restartPending: false };
let _cloudBase = 0.4;
// OS REDUCE MOTION for GAME-WORLD motion, which no stylesheet can reach (the
// CSS already honours it for menus; the shake that causes trouble is the 3D
// camera at 300 km/h — XAG 117). Live: the OS toggle can flip mid-session.
const _mq = (typeof window !== "undefined" && window.matchMedia)
  ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
// TitleFx resolves the live accessibility choice, including OFF overriding the OS.
function motionReduced() {
  return typeof TitleFx !== "undefined" && typeof TitleFx.mode === "function" ? TitleFx.mode() === "reduce" : !!(_mq && _mq.matches)
    || (typeof document !== "undefined" && document.documentElement && document.documentElement.dataset.motion === "reduce");
}
function camComfort() { return XrBoot.camComfort(motionReduced()) || (typeof CamComfort !== "undefined" && CamComfort.active()); }   // XR / OS reduce-motion / touch auto-comfort
let camSlipSm = 0;      // smoothed slip input for camRoll (raw vLat/speed is 60 Hz-stepped)
let camCutT = 0;        // s; >0 just after a camera-mode cut → eased glide to the new vantage
// The five red lamps, one per second. A CONSTANT rather than a literal because
// the networked start has to name an instant a whole countdown away — a lead
// shorter than the sequence means every peer joins it part-way through by
// construction — so js/net/netplay.js needs this number too, via netPlayDeps.
// Three private copies of it is exactly how that drifts back apart.
const COUNTDOWN_S = 5;
let paused = false, rotatePauseOnly = false;   // rotatePauseOnly: the portrait blocker alone paused this race (#8337)
// Player racing-line assist, set by the pause-menu slider. -1..1: 0 = pure
// manual (default), >0 gently pulls toward the racing line through corners,
// <0 pushes the car wide. Always an added bias the driver can steer against.
let raceLineAssist = 0;
// No fixed tilt scale here: one landing BEFORE the expo curve compounds (0.7 at
// default driveTune.STEER_EXPO is 0.7^2.389 = 0.43 real authority, so a tilt driver never
// reaches half of driveTune.STEER_MAX_SLIP at any lean). Tilt gets the same lock range as
// every other input; sensitivity is MAX_TILT and jitter is the
// One-Euro SMOOTHING slider.
// Debug/screenshot freeze: skip the simulation (physics + AI) but keep rendering,
// so the camera still settles to a parked view yet nothing moves — giving the
// visual-regression harness a deterministic frame. Only set by __apex.park().
// raceRestarting: a pause-menu RESTART in flight (#3283). State is still "race" while the new field builds, so render()
// must not drop the build plate and PerfGov must not score the rebuild's hitches; cleared by the count reset and when
// startRace settles.
let frozen = false, raceRestarting = false;
// When set by __apex.sky(), overrides the normal chase-cam with a horizon-facing
// view so clouds and the sky gradient are visible in screenshots.
let skyViewOverride = null;
// Test-only steer/throttle/brake overrides (null = use real Input). Set via
// __apex.setInput() so Playwright tests can pump physics at deterministic dt.
let _testInput = null;
// A human car with no controls yet (a networked rival before its first input
// packet lands): coast, don't inherit whatever the local keyboard is doing.
const NEUTRAL_INPUT = Object.freeze({ steer: 0, throttle: false, brake: false });
// Where a human car's controls come from. The LOCAL car reads the real Input
// (null here is that signal); a non-local human car reads the inputs its
// owner sent us, same shape as _testInput so __apex.setInput()/act() can
// drive either. Edge-triggered controls (shift, overtake) stay explicit at
// their call sites because Input.consume*() may only be read once per frame.
// A FRIEND RACE KEEPS RUNNING UNDER THE PAUSE MENU (the rival cannot be
// frozen), and the local car kept reading live input: on TOUCH auto-throttle it
// drove itself into the next wall behind the pause card. Paused, it brakes to rest.
const PAUSED_NET_INPUT = Object.freeze({ steer: 0, throttle: false, throttleLevel: 0, brake: true });
function inputOf(c) {
  // A present _tapeIn (null included) is one re-sim step. Absent: _testInput, where null is live Input.
  return (c.local ? (paused && netPlay.active() ? PAUSED_NET_INPUT : ("_tapeIn" in (c) ? c._tapeIn : _testInput))
    : c.netInput || NEUTRAL_INPUT);
}
// The human AiBand catch-up (aiPace=catchup) bands toward — once per update().
// Scripted mode ignores it. Recomputed once per update() rather than once per AI car. Scripted mode ignores it.
// than per AI car. Null when the field has no human at all.
let _leadHuman = null;
// Set by NetPlay while a session's countdown is pending: {at, hold, now()}.
// `at` is lights-out on OUR clock; now() reads the same clock the session
// converted it into. Null solo, and cleared the moment the race starts.
let netStart = null;
// The SESSION's clock, not the page's — netplay nulls it between sessions so a
// deadline computed against a previous session's clock cannot fire instantly in
// the next one. Backing store for the G.netNow accessor below; it was written
// straight onto the facade as an undeclared property until this line existed.
let netNow = null;
let playerMods = { speed: 1, accel: 1, cornering: 1, braking: 1 };
let playerAeroLoad = 0.5;   // 0..1 wing size — how far active aero trades (see xVmaxGain)
let playerErs = { deploy: 0.5, regen: 0.5 };   // 0..1 ERS axes (see drainFor/otTimeFor)
// Shared neutral fallback for a human car with no resolved setup. Frozen and
// module-scope so updateCar's per-car binding never allocates.
const NEUTRAL_MODS = Object.freeze({ speed: 1, accel: 1, cornering: 1, braking: 1 });
let lastFrame = 0, raceMessageHistory = null, /** @type {ReturnType<typeof ControllerProfileControls.create> | null} */ controllerProfileUi = null, /** @type {ReturnType<typeof RaceMixControls.create> | null} */ raceMixUi = null, /** @type {ReturnType<typeof SetupTrialSession.create> | null} */ setupTrialSession = null;
const banner = AnnounceBanner.create({
  els: () => els, player: () => player, state: () => state, hudProfile: () => hudPrefs.hudProfile,
  camMode: () => camMode, camModes: () => CAM_MODES, radioVoice: () => radioVoice,
  history: () => raceMessageHistory,
});
const radioVoice = audioHandle(RadioVoice.inert());   // a handle (#6952): the real instance is adopted onto it; inert() means no call site needs a guard
function announce(msg, dur, kind, still, quiet) { return banner.announce(msg, dur, kind, still, quiet); }
const announcer = audioHandle(Announcer.inert());   // js/audio/announcer.js — the pre-race welcome; same handle deal
let /** @type {ReturnType<typeof SkidMarks.create> | null} */ skids = null;   // SkidMarks.create(), assigned once G exists (below)
// Tyre marks (the 120-entry ring buffer, its batched vertex build and the
// per-mark fallback draw) live in js/fx/skidmarks.js — SkidMarks.create(),
// wired after the G façade as `skids`. Nothing outside that module reads its
// state, which is what made it liftable.
const { PAINT_WET_NIGHT, PAINT_WET_DAY, PAINT_DRY_NIGHT, PAINT_DRY_DAY } = GradeTint;
function carPaintMat(base) { return GradeTint.carPaint(base, LT); }
function hueRotateTint(rgb, deg) { return GradeTint.hue(rgb, deg); }
function satAdjust(rgb, amt) { return GradeTint.sat(rgb, amt); }
const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };  // reusable sample
const smp2 = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };

// ---------- helpers ----------
const clamp = M4.clamp, lerp = M4.lerp;   // shared scalar helpers (js/core/mat4.js) — ALIASED, not called through M4, so every hot-path site keeps its old call shape
const damp = (c, t, l, dt) => lerp(c, t, 1 - Math.exp(-l * dt));
const _dampK = new Map();   // damp() at a LITERAL per-step rate: 1 - exp(-l * PHYS_DT) memoised per rate, the same expression (bit-identical, #9052)
const dampS = (c, t, l, dt) => lerp(c, t, dt !== PHYS_DT ? 1 - Math.exp(-l * dt) : (_dampK.get(l) ?? _dampK.set(l, 1 - Math.exp(-l * dt)).get(l)));
// HUD clock: two decimals and "-" when empty. Dom.fmtLap (three decimals,
// timing-sheet style) is the other formatter on purpose; do not merge them.
function fmtTime(t) {
  if (!isFinite(t) || t <= 0) return "-";
  // ROUND FIRST, then split: 119.9996 split first read "1:60.00" (and 69.9996
  // "1:010.00") — toFixed rounded the seconds up without carrying the minute.
  const cs = Math.round(t * 100), m = Math.floor(cs / 6000), s = (cs - m * 6000) / 100;
  return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2);
}
function wrapS(s) { return TrackSpace.wrapS(track, s); }
// Curated def.sectors splits when present; equal thirds only as fallback.
function sectorAt(s) {
  const frac = wrapS(s) / track.total;
  const sec = track.def && track.def.sectors;
  if (sec && sec.length === 2) {
    return frac < sec[0] ? 0 : frac < sec[1] ? 1 : 2;
  }
  return frac < 1 / 3 ? 0 : frac < 2 / 3 ? 1 : 2;
}
// Render interpolation: blend a car's arc position between its previous and
// current fixed-physics-step values by the leftover-accumulator fraction, so
// motion stays smooth between steps (no judder on 120/144 Hz or uneven frames).
// Wrap-safe: takes the short way around the start/finish line.
function lerpS(prev, cur, a) {
  if (prev === undefined || a >= 1) return cur;
  const L = track.total;
  const d = M4.wrapDelta(cur - prev, L);   // shortest way round (js/core/mat4.js)
  return wrapS(prev + d * a);
}
// Every car is drawn from interpolated world px/pz when that mirror exists.
// The player integrates px/pz; AI and remotes derive it from (s, x) at the
// end of the step. Render interpolates the last two physics poses only
// (renderAlpha) — no xVis low-pass, which lagged the field toward the road frame.
// Writes world X/Z into _rp; the caller still samples the road for HEIGHT.
const _rp = { x: 0, z: 0, world: false };
// (c) only: `cS` and `renderX` were declared and never read — a signature
// that invites a caller to compute two values for nothing.
function renderPosOf(c) {
  if (c.px != null && c.rPrevPx !== undefined) {
    _rp.x = c.rPrevPx + (c.px - c.rPrevPx) * renderAlpha;
    _rp.z = c.rPrevPz + (c.pz - c.rPrevPz) * renderAlpha;
    _rp.world = true;
  } else if (c.px != null) {
    _rp.x = c.px; _rp.z = c.pz; _rp.world = true;
  } else {
    _rp.world = false;
  }
  return _rp;
}
// Opposite legs of Suzuka's crossover are kilometres apart along the lap.
// Skip the distant field only when the rival is also far from the camera.
function outsideFieldRange(c, dx, dz) {
  if (!player || dbgCam || dx * dx + dz * dz <= 550 * 550) return false;
  const ds = Math.abs(c.s - player.s);
  return Math.min(ds, track.total - ds) > 550;
}
// Unified render anchor: the (s, x) the camera, the car body's
// height/orientation, and banking should all sample — derived from the SAME
// interpolated WORLD position renderPosOf draws the body at, projected ONCE
// via trackFrom, so all three consumers get an identical smooth s. Deriving
// each independently from the arc read-back lerpS(rPrevS, s) diverged (that
// read-back is non-monotonic) as a backwards camera jolt, a fore/aft car-vs-
// camera slide, and height/orientation jitter at speed. Cars with no world
// pose yet fall back to the arc interpolation.
const _pa = { world: false, cS: 0, cX: 0 };
// Per-render player (s,x) + body sample/bank — trackFrom/sample/banking once for cam/shadow/body.
let _plCS = 0, _plCX = 0, _plOk = false, _plBodyOk = false;
const _smpPlayer = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
const _bankPlayer = { dy: 0, roll: 0 };
function playerAnchor(c) {
  if (c.px != null) {
    const wx = (c.rPrevPx === undefined) ? c.px : c.rPrevPx + (c.px - c.rPrevPx) * renderAlpha;
    const wz = (c.rPrevPz === undefined) ? c.pz : c.rPrevPz + (c.pz - c.rPrevPz) * renderAlpha;
    const tf = trackFrom(wx, wz, c.s);   // read-only; never writes c.s
    _pa.world = true; _pa.cS = tf.s; _pa.cX = tf.x;
  } else {
    _pa.world = false;
    _pa.cS = lerpS(c.rPrevS, c.s, renderAlpha);
    _pa.cX = (c.rPrevX === undefined) ? c.x : c.rPrevX + (c.x - c.rPrevX) * renderAlpha;
  }
  return _pa;
}
// An angle delta in [-π, π], O(1); non-finite → 0, in range untouched (#11946 B2: a while-loop wrap hung on ±Infinity).
function wrapPi(d) { return !Number.isFinite(d) ? 0 : Math.abs(d) > Math.PI ? d - 2 * Math.PI * Math.round(d / (2 * Math.PI)) : d; }
// yawVis is produced in the physics step; render it interpolated like position
// or the mesh orientation leads by one full physics step (16.7 ms) — judder
// during yaw transients. A plain lerp is not safe here: the player branch
// assigns the raw psi (normalised to (-π, π]) so a spin renders as a spin, so
// yawVis crosses the ±π branch cut once per revolution and a plain lerp across
// it would snap the drawn basis through zero mid-spin. Same wrap-safe delta
// headInterp uses below, for the same reason.
function yawVisInterp(c) {
  const y1 = c.yawVis || 0;
  if (c.rPrevYawVis === undefined) return y1;
  return c.rPrevYawVis + wrapPi(y1 - c.rPrevYawVis) * renderAlpha;
}
// c.head is the player's real WORLD heading (full wrapping angle, unlike the
// small clamped yawVis residual) — read raw by the free-world chase/onboard
// camera rig (extra.carHead) to look "down the car's nose". Read raw at
// render time it snaps a full physics step (16.7 ms) every frame instead of
// gliding with renderAlpha like the position does: at speed that is a
// held-then-jump stutter whose size scales with speed × dt — "vibrates more
// as I speed up". Interpolate it exactly like position, with a wrap-safe
// shortest-path delta since head crosses ±π every lap.
// The TV director's subject (js/camera/director.js): the interpolated pose the body is drawn at. Pooled.
const _dirPos = [0, 0], _dirPose = { s: 0, x: 0, carPos: null, carHead: 0 };
const _dirSmp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
const _dirBank = { dy: 0, roll: 0 };
const _dirUp = [0, 1, 0];
function camPoseOf(c) {
  const pa = playerAnchor(c), rp = renderPosOf(c);
  _dirPose.s = pa.cS; _dirPose.x = pa.cX; _dirPose.carHead = headInterp(c);
  // Ordinary AI never advances c.head. Match its drawn, interpolated basis;
  // human/network/incident owners retain their authoritative world heading.
  if (!c.human && !netPlay.owns(c) && !incidentSim.owns(c)) {
    Tracks.sample(track, pa.cS, _dirSmp);
    const bank = Tracks.banking(track, pa.cS, pa.cX, _dirBank);
    const t = _dirSmp.t, r = _dirSmp.r;
    M4.roadFrameAxes(r, t, yawVisInterp(c), bank ? bank.roll : 0, r, _dirUp, t);
    _dirPose.carHead = Math.atan2(t[0], t[2]);
  }
  _dirPose.carPos = rp.world ? (_dirPos[0] = rp.x, _dirPos[1] = rp.z, _dirPos) : null; return _dirPose;
}
function headInterp(c) {
  const h1 = c.head || 0;
  if (c.rPrevHead === undefined) return h1;
  return c.rPrevHead + wrapPi(h1 - c.rPrevHead) * renderAlpha;
}
function basisMat(r, u, f, p, out) {
  out[0] = r[0]; out[1] = r[1]; out[2] = r[2]; out[3] = 0;
  out[4] = u[0]; out[5] = u[1]; out[6] = u[2]; out[7] = 0;
  out[8] = f[0]; out[9] = f[1]; out[10] = f[2]; out[11] = 0;
  out[12] = p[0]; out[13] = p[1]; out[14] = p[2]; out[15] = 1;
  return out;
}
const tmpMat = new Float32Array(16);
const _groundMat = new Float32Array(16);
const _cockMat = new Float32Array(16), _cockU = [0, 1, 0];   // stabilized cockpit-interior basis
const _cockP = [0, 0, 0];   // camera-anchored rig origin (see the cockpit branch)
const tmpR = [0, 0, 0], tmpF = [0, 0, 0], tmpU = [0, 1, 0], tmpP = [0, 0, 0];
const _groundR = [0, 0, 0], _groundF = [0, 0, 0], _groundU = [0, 1, 0];
// Body pitch/roll/heave onto tmpMat. Draw-only. The haze anchor is posed before
// the side-frustum continue (#4751); every other car is posed after it (#7885 m7).
function poseBody(_baPitch, roll, heave, car) {
  // Pitch: POSITIVE = NOSE DOWN (c.baPitch; vantage.js reads it). Nose-UP until 2026-10-02.
    if (_baPitch) {
      const cp = Math.cos(_baPitch), sp = Math.sin(_baPitch);
      for (let i = 0; i < 3; i++) {
        const f = tmpF[i], u = tmpU[i];
        tmpF[i] = f * cp - u * sp;
        tmpU[i] = u * cp + f * sp;
      }
    }
    if (roll) {
      const cr = Math.cos(roll), sr = Math.sin(roll);
      for (let i = 0; i < 3; i++) {
        const r = tmpR[i], u = tmpU[i];
        tmpR[i] = r * cr + u * sr;
        tmpU[i] = u * cr - r * sr;
      }
    }
    basisMat(tmpR, tmpU, tmpF, tmpP, tmpMat);
    if (heave) tmpMat[13] += heave;   // body only; _groundMat keeps the tyres planted
    if (car.pitState === "box") { const a = pits.stopAnim(car); if (a.lift) tmpMat[13] += a.lift; }
}
// Pre-allocated scratch matrices — zero-GC hot-path matrix math.
const MAT_IDENT = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
// The in-race car model matrix is a REFLECTION (det −1, see basisMat/tmpU). The
// setup-preview car is otherwise drawn at identity (det +1), which would render
// the U-pre-flipped decal text mirrored. Draw the preview through this X-reflection
// so its handedness matches in-race and the flipped-U decals read correctly (the
// symmetric body is visually unchanged).
const MAT_REFLECT_X = new Float32Array([-1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const _mProj = new Float32Array(16), _mView = new Float32Array(16), _mVP = new Float32Array(16);
const _mInvVP = new Float32Array(16);
const _mInvProj = new Float32Array(16);
const _sunVS = new Float32Array(3);
const _upVS = new Float32Array(3);   // the ROAD PLANE's normal in view space (wet-road SSR)
const _smpRoad = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };   // its own scratch: smp/smp2 are live elsewhere in the frame
const _camUp = [0, 0, 0];   // scratch camera up-vector (rebuilt each render frame)

// ---------- parts / player mods ----------
// The single funnel every parts consumer goes through (setup-ui, recomputePlayerMods,
// makeCars, partsVisualKey, renderStatBars). Branching HERE is what keeps a career
// build fully isolated from the free-play garage: your career car and your Grand
// Prix car for the same team are separate objects that can never leak into one
// another, and career's own build is the only one subject to the R&D gate.
// Gates on inCareer(), NOT Career.data() — data() is only "a save exists on
// disk" (loaded at boot for the title's CONTINUE), so gating on it would let a
// GP or TT garage's FREE BUILD write straight into career.fitted, maxing the
// career car for no credits or research (Parts.resolveSetup trusts this funnel
// and never re-validates). Merely opening the GP garage would mutate the save,
// since buildSetup() deletes unusable categories out of the object it is handed.
function careerFitted(teamId) {
  const c = Career.inCareer() ? Career.data() : null;
  return c && teamId === c.team ? c : null;
}
// Career fits stay with the owned car. Free-play models have independent
// builds in the existing parts namespace, including garage export and reset.
// classOn() (below) keeps Time Trial, championships, daily and netplay on the F1 set. friend: startRace({friend}) to the next start or quit (netPlay is active only after the build, #14495).
const garageBuild = { model: "", grid: null, friend: false, live: /** @type {any} */ (null), starting: () => garageBuild.friend && state === "count" && garageBuild.live?.() !== false, online: () => garageBuild.starting() || netPlay.active(), prepare() {
  const d = drills?.active(); this.grid?.release();
  this.grid = player?.tyreBaseMods?.drive && !duelOn() && (!d || /aero|wake/.test(d.id)) ?
    raceModel()?.series?.start(cars, player, isChampionship() || !!d, isTimeTrial()) : null;
} };
function partsOwner(teamId) {
  return (garageBuild.model && Teams.LIST[teamIdx]?.id === teamId && classOn() ? garageBuild.model + "_" : "") + teamId;
}
function getTeamParts(teamId) {
  const pre = setupTrialSession?.partsFor(teamId) || (RealRace.isWatch() && { ...Parts.getFactorySetup(Teams.byId(teamId)) });   // a career PRE-SEASON TEST's new-era build, only while it runs (#13578); a WATCH races the works parts (CarDraw.watchPaint)
  if (pre) return pre;
  const c = careerFitted(teamId);
  if (c) return { ...c.fitted };   // a COPY: the garage edits it, and a conflicted save must not mutate the live build (#5044)
  return { ...Parts.getFactorySetup(Teams.LIST.find((t) => t.id === teamId)), ...store.get("parts." + partsOwner(teamId), {}) };   // unset = the works part
}
// What the local car RACES with: in a friend race or its qualifying the room's budget rule holds, as on every phone (#16672). The garage edits getTeamParts.
function raceParts(id) { return garageBuild.friend || qualiNet?.hasArmed() ? LobbyRoster.budgetParts(getTeamParts(id), Teams.byId(id)) : getTeamParts(id); }
function saveTeamParts(teamId, parts) {
  const c = careerFitted(teamId);
  if (c) { if (Career.conflicted && Career.conflicted()) return false; c.fitted = parts; Career.save(); return true; }
  store.set("parts." + partsOwner(teamId), parts); return true;
}

// ---------- liveries (custom paint jobs) ----------
// Persist / resolve / live-draft — js/car/custom-liveries.js (CustomLiveries.create).
// Catalog entries stay in Liveries; drawAeroFlaps / partsVisualKey stay here and
// call through the destructured helpers.
const customLiv = CustomLiveries.create({ store });
const {
  getLiveryId, saveLiveryId, getCustomLiveries,
  getLiveries, resolveLivery, factoryLivery, wingColorOfLivery,
} = CarDraw.watchPaint(customLiv, () => RealRace.isWatch());

// Draw a car's MOVEABLE wing elements (active aero) at flap blend `blend`
// (0 = Z-mode, 1 = X-mode), given that car's world model matrix. Shared by the
// in-race draw loop, the mirror / PiP (CarDraw.drawMirrorCar) and the GARAGE
// turntable, so the wings a player inspects are the ones that open on track.
// At rest (blend 0 or 1), or `still` (the nearer rest pose: a rival past
// FieldLod.flapsM(), the mirror / PiP), ONE baked set (CarMesh.getAeroFlapSet).
const _flapWorld = new Float32Array(16);
// `only` limits the draw to one wing ("front"/"rear") — the COCKPIT body build
// skips the rear assembly entirely, so drawing the rear plane there would hang
// it in mid-air behind a car that has no rear wing.
function drawAeroFlaps(team, aLvl, blend, modelMat, mat, style, only, still, viewLivery) {
  // One resolveLivery per car per frame (wingColorOf resolved it a second time): the wing colour always
  // follows the team's own livery, the finish and surface the viewed one.
  const own = team.peerLivery || resolveLivery(team), col = wingColorOfLivery(own, team), b = clamp(blend, 0, 1);   // a car's own paint (CarDraw.paintTeam, #5037)
  // The moveable flaps are drawn OUTSIDE the baked mesh, so Car3D.build()'s
  // finish remap never reached them — a chrome/satin car kept glossy top flaps.
  // Thread the livery finish through so getAeroFlap remaps the flap material too.
  const livery = viewLivery || own, finish = CarMaterials.finishOf(livery, "wingFinish");
  const surface = livery.wingCarbon === "carbon" ? "carbon" : "paint";
  // The flown drs plane (paint "rearWing") keeps the livery's REAR WING colour, as Car3D.build painted it baked.
  const rearCol = surface === "carbon" ? col : (livery.rearWing || livery.c2 || team.color2);
  const co = typeof CarDraw !== "undefined" ? CarDraw.coOpt(mat) : mat;   // A-H3 (hunt 4): opaque flaps join R1's coalesced runs on TLX; GLX/WGX and alpha < 1 get `mat` itself
  if (still || b === 0 || b === 1) {
    const set = CarMesh.getAeroFlapSet(aLvl, col, style, finish, b >= 0.5, only, surface, rearCol);
    if (set) gfx.draw(set, modelMat, co);
    if (b >= 0.5 && CarMesh.drawAeroEdge) CarMesh.drawAeroEdge(modelMat, aLvl, style, 1);
    return;
  }
  const flaps = Car3D.aeroFlaps(aLvl, style);   // NOT `els` — that name is the
  for (let i = 0; i < flaps.length; i++) {      // file-wide DOM registry
    const fg = flaps[i];
    if (only && fg.wing !== only) continue;
    const ang = fg.zAngle + (fg.xAngle - fg.zAngle) * b;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const W = _flapWorld;
    W.set(modelMat);
    // Rotate the element about the car's local X (the `r` column) by `ang`, then
    // hang it at ITS OWN pivot. Columns are [r, u, f]: local +Y maps to
    // u*cos+f*sin and local +Z to -u*sin+f*cos, which lifts the trailing edge
    // (at local -z) as the angle grows. Handedness of [r,u,f] doesn't matter —
    // `u` is the real up vector either way, and the garage preview's x-REFLECTED
    // matrix works for the same reason.
    for (let k = 0; k < 3; k++) {
      const uu = modelMat[4 + k], ff = modelMat[8 + k];
      W[4 + k] = uu * ca + ff * sa;
      W[8 + k] = -uu * sa + ff * ca;
      W[12 + k] += uu * fg.y + ff * fg.z;
    }
    const mesh = CarMesh.getAeroFlap(aLvl, fg.paint ? rearCol : col, i, style, fg, finish, surface);
    if (mesh) gfx.draw(mesh, W, co);
  }
  if (CarMesh.drawAeroEdge) CarMesh.drawAeroEdge(modelMat, aLvl, style, b);
}

// partsVisualKey(teamId) -> cheap cache key for the resolved cosmetic tiers
// (e.g. "111111111111" = every category at its default/neutral tier). Used by the
// setup-screen live preview (getSetupPreviewMesh in js/garage/setup-camera.js),
// which re-keys its mesh every frame so the turntable updates as parts are
// picked (parts change live there, with no recomputePlayerMods() call). The
// in-race player/cockpit meshes instead read the cached playerVisualKey
// (refreshed in recomputePlayerMods) below.
function partsVisualKey(teamId) {
  const team = Teams.byId(teamId);
  const vt = Parts.getVisualTiers(getTeamParts(teamId), team);
  // Key on the resolved OPTION id per category — the option fully determines the
  // visual (engine airbox, aero package, brake ducts/caliper, tyre compound all
  // vary per option now, not just per tier), so the mesh cache rebuilds whenever
  // any choice changes.
  const parts = vt._ids ? Parts.CATALOG.map((c) => vt._ids[c.id]).join("|")
                        : Parts.CATALOG.map((c) => vt[c.id]).join("");
  return parts + "|L:" + getLiveryId(teamId);   // livery repaints the mesh too
}

// Performance multipliers for ONE car, from its team's base stats and its own
// parts setup. Factored out of recomputePlayerMods because these numbers are a
// property of a CAR, not of "the player": while exactly one car was ever human
// a module-level `playerMods` was indistinguishable from a per-car field, but
// the moment a second human exists the singleton is silently wrong — a remote
// driver would accelerate, brake and (via muBase) CORNER on the local player's
// upgrades. Human cars carry the result as c.mods; AI cars have none and keep
// running on c.tierV * c.skill.
function modsFor(team, setup, tune) {
  // teamStats() folds in career development; outside career it hands back the
  // team's own literal untouched, so this is the same object it always was.
  const stats = Career.teamStats(team) || { speed: 85, accel: 85, cornering: 85, braking: 85 };
  // `tune` is the SETUP SHEET's contribution and defaults to NONE. It is the
  // local player's sheet and nobody else's: js/net/lobby.js calls modsFor()
  // with a RIVAL's declared parts to show their stats, and folding in
  // SetupTune.mods(team.id) there scored a peer's car with this player's
  // anti-roll bars whenever the two happened to share a team.
  const mods = Parts.playerMods(setup, team, tune || null);   // over the works build: factory = ×1.0
  return {
    speed:     Parts.statMult(stats.speed)     * mods.speed,
    accel:     Parts.statMult(stats.accel)     * mods.accel,
    cornering: Parts.statMult(stats.cornering) * mods.cornering,
    braking:   Parts.statMult(stats.braking)   * mods.braking,
  };
}

// The garage resolves the tyre along with every other part. At runtime the
// fitted set can change, so retain the build with that one row divided out and
// let TyreModel.applyCompound put exactly one fitted row back in.
function tyreBaseModsFor(team, setup, tune) {
  const full = modsFor(team, setup, tune);
  const drive = raceModel()?.drive;
  const tyre = Parts.resolveSetup(setup, team).options.tyres;
  const base = {
    speed: full.speed / (tyre.speed == null ? 1 : tyre.speed),
    accel: full.accel / (tyre.accel == null ? 1 : tyre.accel),
    cornering: full.cornering / (tyre.cornering == null ? 1 : tyre.cornering),
    braking: full.braking / (tyre.braking == null ? 1 : tyre.braking),
  };
  return drive ? drive.fit(base) : base;
}

// Assign a car's ROLE. Three flags, deliberately not one:
//   human — driven by a person (local OR remote). Selects the full bicycle
//           model, a world-space pose, the heavier collision mass, and an input
//           source instead of the AI driver.
//   local — the car on THIS screen. Selects Input, the camera, the HUD, audio,
//           haptics, announcements and the particle FX.
//   isPlayer — RETAINED as an alias of `local`, because that is exactly what
//           every consumer outside this file already means by it (results.js's
//           "you" row, agentview's "self", apex.js's player lookup, the specs,
//           DEBUG-HOOKS.md). Keeping the name honest there is what lets this
//           split stay contained to game.js.
// A plain property, not a getter: these are read for every car on every tick.
function setCarRole(c, human, local) {
  c.human = !!human;
  c.local = !!local;
  c.isPlayer = !!local;
}

// ---- naming a car ACROSS peers ----------------------------------------------
// cars[] index is not an identity: makeCars() drops the custom team unless the
// player selected it and walks Career.gridDrivers(), so the grid's length and
// order differ between two screens in the same race — the id on the wire used
// to be ignored (take cars[0]) because a sender's own index meant nothing to
// the receiver.
//
// driverId ("redbull:1") is content-derived and stable, but the snapshot's
// per-car id is one byte, so the string can't go on the wire. A team's INDEX
// works as that number instead: Teams.LIST is eleven fixed teams plus exactly
// two appended entries (MY TEAM and LEGENDS), at the same index on every peer
// even when their contents differ. Two seats each puts the grid inside 0..25.
// Only meaningful once no two humans share a seat (js/net/lobby.js's seat
// exclusivity), which is why that had to land first.
function wireId(c) {
  if (!c || !c.team) return -1;
  // Per-car cache — team/seat are fixed for a car's life; makeCars rebuilds the objects each race.
  if (c._wireId !== undefined) return c._wireId;
  const ti = Teams.LIST.findIndex((t) => t.id === c.team.id);
  return (c._wireId = ti < 0 ? -1 : ti * 2 + (c.seat || 0));
}

// Swap where two cars START. Multiplayer needs this and nothing else does:
// gridUp() places THE local player at P12, and it runs on both peers, so two
// humans would otherwise line up in the SAME grid box — each player would find
// the rival posed inside their own car. NetPlay separates them after the grid
// is formed rather than teaching gridUp about a session that does not exist
// yet when it runs.
//
// Swapping (rather than assigning a position) is what keeps every other car on
// a distinct slot: the displaced car takes the one being vacated.
function swapGridSlots(a, b) {
  if (!a || !b || a === b) return false;
  for (const k of ["s", "x", "xVis", "gridPos", "prog", "lap"]) {
    const t = a[k]; a[k] = b[k]; b[k] = t;
  }
  // The world pose is the authority for a human car (see the physics notes in
  // AGENTS.md), so it has to be rebuilt from the new (s, x) — and the render
  // anchors pinned with it, or the car visibly slides from its old box to its
  // new one over the first frame.
  for (const c of [a, b]) {
    const w = worldFromTrack(c.s, c.x, smp);
    c.px = w.x; c.pz = w.z;
    c.rPrevPx = c.px; c.rPrevPz = c.pz;
    c.rPrevS = c.s; c.rPrevX = c.x;
    c._prevS = c.s;
  }
  return true;
}

// NetPlay's whole read set, its deps bag instead of G (#9281 m2). Never a snapshot of a let: the members G
// already declares are copied as G's own live accessors and functions (netNow/netStart stay one get/set pair,
// shared with js/agent/apex-net.js); the five that only NetPlay reads live here and nowhere on G.
function netPlayDeps() {
  const d = {
    get qualiNet() { return qualiNet; }, get gridPreOrdered() { return gridPreOrdered; }, COUNTDOWN_S, swapGridSlots,
    // The session's race clock: the shared green's elapsed time once racing, never behind the local raceT.
    get netRaceT() { const t = state === "race" && netGreen ? (netGreen.now() - netGreen.base) / 1000 : raceT; return Number.isFinite(t) ? Math.max(raceT, t) : raceT; },
  };
  for (const k of "track cars player lapsTarget raceT netNow netStart wireId setCarRole retireCar announce applyCaution cautionLevel worldFromTrack".split(" ")) Object.defineProperty(d, k, Object.getOwnPropertyDescriptor(G, k));
  return d;
}

function recomputePlayerMods() {
  const team = player ? player.team : Teams.LIST[teamIdx];
  const standard = daily.isActive() && daily.current().class === "standard";
  const setup = standard ? Parts.getFactorySetup(team) : raceParts(team.id);
  const tune = standard ? undefined : SetupTune.mods(team.id);
  playerMods = modsFor(team, setup, tune);   // the local sheet, here and in makeCars only
  if (player) {
    player.tyreBaseMods = tyreBaseModsFor(team, setup, tune);
    els.hud.dataset.powertrain = player.tyreBaseMods.drive?.fixedWing ? "fixed" : player.tyreBaseMods.drive ? "formula" : "hybrid";
    player.mods = playerMods;
    tyres.applyCompound(player, player.tyre || tyres.optionRecord(Parts.resolveSetup(setup, team).options.tyres));
    playerMods = player.mods;
    player.brakeBias = standard ? SetupTune.BB_REF : SetupTune.brakeBias(team.id);
    player.rollBalance = standard ? 0 : SetupTune.balance(team.id);
  }
  // How much wing this car is carrying (0..1), which sets how much active aero
  // trades — see X_VMAX_GAIN_LO/HI. Cached here rather than resolved per physics
  // step: it only changes when the parts do.
  playerAeroLoad = Parts.aeroLoad(setup, team, standard ? undefined : SetupTune.aero(team.id));   // wing + the sheet's rake
  if (player) player.aeroLoad = playerAeroLoad;
  // The ERS part's two axes — deployment and recovery — which run the battery
  // and the overtake window (see drainFor/regenFor/otTimeFor).
  playerErs = Parts.ersProfile(setup, team);
  if (player) { player.ersDeploy = playerErs.deploy; player.ersRegen = playerErs.regen; }
  const vt = Parts.getVisualTiers(setup, team);
  // The resolved wheel spec + the full cosmetic key go to the car-draw module
  // (js/car/car-draw.js), which keys its player body / cockpit / wheel caches
  // on them. Key on the resolved option ids + the chosen livery (see partsVisualKey).
  carDraw.setPlayerParts(vt, (vt._ids ? Parts.CATALOG.map((c) => vt._ids[c.id]).join("|")
                                      : Parts.CATALOG.map((c) => vt[c.id]).join(""))
                             + "|L:" + getLiveryId(team.id));
}

// ---------- car setup ----------
// The AI speed multiplier for one driver. Ratings apply in EVERY mode — the
// grid has personality in a one-off Grand Prix too — and career layers its
// own development deltas on top.
//
// The simRnd() draw is UNCONDITIONAL and comes FIRST: the stream position
// after makeCars() must be identical whatever the ratings say, or a career's
// mere existence would shift every subsequent seeded result and silently
// break tests/specs/agent-determinism.spec.js and the seeded visual
// baselines. DriverRatings.skill() takes the sample rather than drawing its
// own for exactly this reason.
function driverSkill(team, d, di) {
  const roll = simRnd();
  const r = (team.legends && Legends.ratings(d.code)) || DriverRatings.get(d.code, team.tier, Career.devFor(team.id, di));   // by TEAM: a player-made driver may carry a legend's code
  // The pace-skill scalar PLUS the racecraft axes (0..1) the driving loop reads
  // for attack/defence/OT/ERS/lane (see updateCar + js/physics/ai-drive.js). Still
  // exactly ONE simRnd() draw — the stream-position contract reliability.js and
  // career.spec.js depend on.
  // Style −1..+1 (excluded from skill / overall / vmax product).
  return {
    skill: DriverRatings.skill(r, roll),
    craft: (r.craft || 75) / 100, awareness: (r.awareness || 75) / 100,
    experience: (r.experience || 75) / 100, consistency: (r.consistency || 75) / 100,
    aggression: DriverRatings.style01(r.aggression), optimism: DriverRatings.style01(r.optimism), composure: DriverRatings.style01(r.composure),
    tyreCare: DriverRatings.style01(r.tyreCare), ersBias: DriverRatings.style01(r.ersBias),   // #1566
  };
}
const buildPace = DriverRatings.buildPace;

// The teams that will actually grid, and how many cars they field. Shared by
// makeCars() and the track build so the PAINT cannot disagree with the CARS —
// two independent constants let the grid outgrow the boxes.
function gridTeams() {
  // MY TEAM and LEGENDS are both "yours" — each enters the grid only when it is
  // the one you picked, so the field grows by one car, never by two teams.
  return Teams.LIST.filter((t, ti) => Teams.isReal(t) || ti === teamIdx);
}
// The seats a team actually GRIDS. Everything except LEGENDS is gridDrivers().
//
// The Legends team carries all twelve in `drivers` so the ordinary DRIVER picker
// doubles as the legend picker (js/data/legends.js team()), but it fields ONE —
// the one selected. Twelve legends on a single grid is a different game, and it
// would need eleven more boxes besides.
function seatsFor(team) {
  if (!team || !team.legends) return Career.gridDrivers(team);
  const d = team.drivers || [];
  if (!d.length) return [];
  return [d[Math.min(Math.max(driverIdx | 0, 0), d.length - 1)]];
}
function fieldSize() {
  return gridTeams().reduce((s, t) => s + seatsFor(t).length, 0);
}

function makeCars() {
  cars = []; clampDriverIdx();   // an out-of-range seat would start with player === null
  // the custom team only enters the grid when the player has selected it
  const grid = gridTeams();
  // Counted through the same accessor the loop below iterates, or MY TEAM's second
  // car would be missing from the lane spread it feeds.
  const total = grid.reduce((s, t) => s + seatsFor(t).length, 0);
  let idx = 0;
  grid.forEach((team) => {
    const ti = Teams.LIST.indexOf(team);
    const worksParts = Parts.resolveSetup(Parts.getFactorySetup(team), team);
    const aiSetup = Career.inCareer() && Career.aiSetup && Career.aiSetup(team);
    const factoryParts = aiSetup ? Parts.resolveSetup(aiSetup, team) : worksParts;
    // Aero and ERS feed dedicated channels below. Credit the other catalog gains against the legal
    // works build, without tdev or RNG, clamped to the tier ladder like the hire (#5760: was +7–16 %).
    const catalogPace = aiSetup ? DriverRatings.ladderPace(buildPace(Parts.resolveSetup({ ...factoryParts.setup,
      aero: worksParts.setup.aero, ers: worksParts.setup.ers }, team), worksParts), team.tier, TIER_V) : 1;
    const savedParts = ti === teamIdx && !(daily.isActive() && daily.current().class === "standard") ? Parts.resolveSetup(raceParts(team.id), team) : factoryParts;
    // The hire, like catalogPace: aero/ERS reset (aeroLoad/ersDeploy below carry them), against the team's own
    // factory build (all-stock for the custom team, which has no works build), clamped to the tier ladder (#5035).
    const matePace = ti === teamIdx ? DriverRatings.ladderPace(buildPace(Parts.resolveSetup({ ...savedParts.setup, aero: factoryParts.setup.aero, ers: factoryParts.setup.ers }, team), factoryParts), team.tier, TIER_V) : 1;
    // MY TEAM enters TWO cars — you and the driver you hired — where the custom
    // team ships with one. gridDrivers() returns team.drivers unchanged in every
    // other case, so free play and driver careers are untouched.
    seatsFor(team).forEach((dSeat, di) => {
      // The Legends team's single seat IS yours: driverIdx picked WHICH legend,
      // so it is not also a seat index here and `di === driverIdx` would put you
      // in nobody's car for any pick past the first.
      const isP = ti === teamIdx && (team.legends ? true : di === driverIdx);
      // MY TEAM's second car is YOUR car. `team.custom` plus a seat that is not
      // yours is the hire by construction: the custom team fields one entry
      // everywhere except a MY TEAM career (see gridDrivers), so free play and
      // driver careers cannot reach this. It fixes a guide that was lying —
      // js/career/career-ui.js says "Both cars run your build" — and a
      // constructors' championship your R&D only ever contested with one car.
      const mate = !isP && ti === teamIdx && !!team.custom;
      const resolvedParts = isP || mate ? savedParts : factoryParts;
      // In a driver career YOU take one of the team's two real seats; the driver
      // you replaced steps aside and your team-mate stays put as the benchmark
      // every objective is measured against. Null outside career.
      const d = Career.driverOverride(team.id, di) || dSeat;
      // Spread the field's preferred lanes evenly across the track width (with a
      // little jitter) so the AI fan out instead of all stacking on the racing
      // line. Used as a fraction of half-width in updateCar.
      // INTERLEAVED, not swept. A sweep in grid order gave the two cars that
      // will actually race each other — adjacent on the grid, adjacent on the
      // road — lines 0.48 m apart, and then the shared racing-line term pulled
      // both toward the same apex. Alternating sides with the magnitude
      // stepping every second slot puts grid neighbours ≥ 1.5 m apart at Monza,
      // the way a real grid staggers, while keeping the same overall spread.
      // ONE simRnd() per car as before, so the seeded stream is unchanged.
      const half = Math.max(1, (total - 1) >> 1);
      const lane = clamp((idx % 2 ? 1 : -1) * ((idx >> 1) / half) * 0.78
        + (simRnd() - 0.5) * 0.12, -0.85, 0.85);
      idx++;
      cars.push({
        team, name: d.name, code: d.code, driverId: seasonDriverId(team.id, di), num: d.num,
        // Role flags — see setCarRole. Today the only human IS the local player,
        // so all three agree; a networked rival is human without being local.
        human: isP, local: isP, isPlayer: isP, newEngine: false,
        // Per-car performance multipliers (human cars only — see modsFor).
        // startRace()'s recomputePlayerMods() refreshes the local player's.
        mods: isP ? modsFor(team, raceParts(team.id), SetupTune.mods(team.id)) : null,
        tyreBaseMods: isP ? tyreBaseModsFor(team, raceParts(team.id), SetupTune.mods(team.id)) : null,
        // AI runs the works wing/ERS (SIGNATURE equivalents already differ).
        // MY TEAM + hire share the saved build; everyone else uses factory.
        rollBalance: isP ? SetupTune.balance(team.id) : 0,
        aeroLoad: (isP || mate) ? Parts.aeroLoad(raceParts(team.id), team, isP ? SetupTune.aero(team.id) : undefined) : Parts.aeroLoad(factoryParts.setup, team),   // the BUILD is shared, the SHEET is not: rollBalance/mods above are already isP-only, and an AI reads aeroLoad continuously (AiDrive.lateralScale), so the mate was the only car the player's rake moved
        ersDeploy: (isP || mate) ? Parts.ersProfile(raceParts(team.id), team).deploy : AiDrive.aiErs(Parts.ersProfile(factoryParts.setup, team).deploy),
        ersRegen: (isP || mate) ? Parts.ersProfile(raceParts(team.id), team).regen : AiDrive.aiErs(Parts.ersProfile(factoryParts.setup, team).regen),
        color: team.color, tier: team.tier, seat: di, houseStats: Career.teamStats(team),
        // Baked once here rather than looked up per physics step. Career team
        // development rides along in the same number the tier always contributed,
        // so the per-car update below is unchanged in shape. paceMult() is exactly
        // 1 outside career, making GP/TT bit-identical.
        tierV: TIER_V[team.tier] * Career.paceMult(team.id) * (mate ? matePace : isP ? 1 : catalogPace),
        // Tread class for gripMult(c); null on an AI car means "fits the right tyre" (wear off; a pit plan gets its set's tread in applyCompound).
        tread: (isP || mate) ? (resolvedParts.options.tyres.wetTread || 0) : null,
        // The fitted catalog row IS the compound (docs/research/TYRE-STRATEGY-DESIGN.md
        // §6) — one axis, not a compound axis multiplied by an upgrade tier.
        // gridUp fits a fresh set from it; an AI car gets one from its class draw.
        tyreOpt: (isP || mate) ? resolvedParts.options.tyres : null,
        tyre: null, tyreWear: 0, tyreLap0: 0, tyreLapAdj: 0, tyrePhysicalOffset: null, tyreStints: 0,
        fuelId: resolvedParts.ids.fuel,
        fuelVisual: resolvedParts.visual.fuel,
        ...CarDraw.carVisual(team, d.num, isP || mate || RealRace.isWatch(), raceParts),   // visualSetup/visStamp/visPaint/visSh: the menu prep's cache keys too
        s: 0, x: 0, speed: 0, prog: 0, lap: 0,
        gear: 1, rpm: IDLE_RPM, shiftT: 0, boostOn: false,
        energy: 1, otT: 0, otE: 0, deploying: false,
        // active aero: commanded mode, the 0..1 flap blend, and whether the
        // road ahead currently allows X-mode at all (see inAeroZone).
        xOn: false, aeroX: 0, xArmed: false,
        lapTime: 0, best: Infinity, totalT: 0,
        finished: false, finishT: 0, finPos: 0, compoundShortAtFinish: null, stintsAtFlag: null,
        // Retirement (js/race/reliability.js). `retired`/`dnf` are the record;
        // dnfAt/dnfWhy are the plan Reliability.arm() draws at the green light.
        // Declared here so every car has the shape whether or not a race arms it.
        retired: false, dnf: null, dnfAt: null, dnfWhy: null,
        offroad: false, offT: 0, offCut: false, cuts: 0, penalty: 0,
        yawVis: 0, steerVis: 0, collideT: 0,
        ...driverSkill(team, d, di),   // skill + craft + awareness + experience
        // lanePref is the grid HOME LINE and never moves; adaptLane biases c.lane
        // around it (never accumulating into ±0.85), and every re-grid restores it.
        lane, lanePref: lane, laneClr: 0,
      });
      if (typeof CarFields !== "undefined") CarFields.predeclare(cars[cars.length - 1]);   // the late-added fields as `undefined`: ONE hidden class from frame 0 (js/race/car-fields.js)
    });
  });
  player = cars.find((c) => c.isPlayer) || null;   // find() yields undefined; G.player's contract is CarState | null
  if (player && flow === "season" && season && !netPlay.active()) SeasonCal.seatPlayer(season, player.driverId);   // #5877
}

// `preOrder` is an explicit grid, fastest first — a qualifying classification.
// Without one, GP sorts by tier and drops the player at P12 on purpose. The
// GRID RULE applies to the order the session produced (null = gridUp's own
// pace-order build): rev10 reverses the qualifying top ten and leaves 11+ as
// they qualified (F2's sprint rule); revchamp inverts SeasonCal.rank; random
// sorts on ONE simRnd() per car — the same draw gridUp() would have spent, so
// the stream position after the grid is identical whichever rule ran
// (makeCars' stream contract).
function gridRule() {
  const rule0 = isTimeTrial() ? "tier" : isChampionship() ? (SeasonCal.quali() ? "quali" : champGrid) : raceGrid;
  return (rule0 === "random" && netPlay.active()) ? "tier" : rule0;
}
// RUN IT BACK (#16378), memory only: `offer` is the order the last solo one-off finished in, `back` the one this race grids from.
const oneOff = { offer: null, want: null, back: null, engine: "" }, soloOneOff = () => classOn() && !netPlay.status().active && !realRace.status().active;
function offerRunBack(order) {   // the results sheet's hook: the player's next grid place, 0 = no button; no order = the button was pressed
  if (!order) { oneOff.want = oneOff.offer; els.resNext.onclick(); return 0; }
  const ids = soloOneOff() && !isPractice() && player ? [...order.filter((c) => !c.retired), ...order.filter((c) => c.retired)].map((c) => c.driverId) : null;
  oneOff.offer = ids && { track: track.def.id, ids };
  return ids ? ids.indexOf(player.driverId) + 1 : 0;
}
function runBackOrder() {
  const b = soloOneOff() && oneOff.back, out = b && b.track === track.def.id ? b.ids.map((id) => cars.find((c) => c.driverId === id)).filter(Boolean) : null;
  return out && out.length === b.ids.length ? out : null;
}
// A FAST CAR STARTS LAST (#16378): the AI qualifier with the new engine, drawn as the sheet opens. A hash: no simRnd() draw, nothing the player did.
function drawEngine(field) {
  if (!field || raceLaps < 5 || gridRule() !== "quali" || !soloOneOff() || duelSetting() || lastOutRace()) return "";
  const h = DriverRatings.hash32(simSeed() + ":engine:" + track.def.id + ":" + raceIndex); return h % 4 ? "" : field.filter((c) => !c.isPlayer)[(h >>> 8) % 4].driverId;
}
function gridOrderFor(base) {
  const back = runBackOrder();
  if (back && back.length === cars.length) { if (!base) cars.forEach(() => simRnd()); return back; }   // the draws gridUp would have spent
  // RANDOM CANNOT BE DECIDED LOCALLY IN A ROOM. netplay's grid is
  // negotiation-free precisely because gridUp() runs identically on every peer
  // (js/net/netplay.js separateGrid) — but no seed crosses the wire, so each
  // peer would roll its own order and lay the humans into different boxes.
  // Fall back to the pace order every peer already agrees on.
  const rule = gridRule();
  if (rule === "rev10" && base && base.length === cars.length) {
    return base.slice(0, 10).reverse().concat(base.slice(10));
  }
  // Round 1 (nobody scored) falls through to gridUp's pace order, as STANDINGS does: the all-zero table sorted by driver id.
  if (rule === "revchamp" && isChampionship() && season && !base && Object.values(season.pts || {}).some((p) => p > 0)) {
    // SPEND THE JITTER ANYWAY. gridUp() draws one simRnd() per car when it
    // builds its own order, so a rule that returns a full order without
    // drawing leaves every later consumer (the AI overtake fire, the start
    // hold) reading a different point in the stream than the same seed would
    // have reached under driveTune.PACE ORDER. Draw and discard: same count, same
    // position, order decided by the standings.
    for (let i = 0; i < cars.length; i++) simRnd();
    return cars.slice().sort((a, b) => SeasonCal.rank(season, a.driverId, b.driverId)).reverse();
  }
  const champ = rule === "champ" && isChampionship() && season && !base
    ? SportingRegs.champOrder(cars, (a, b) => SeasonCal.rank(season, a, b), (id) => season.pts[id] || 0) : null;
  if (champ) { for (let i = 0; i < cars.length; i++) simRnd(); return champ; }   // round 1 (nobody scored): gridUp's default
  if (rule === "random" && !base) {
    const jit = new Map(cars.map((c) => [c, simRnd()]));
    return cars.slice().sort((a, b) => jit.get(a) - jit.get(b));
  }
  const last = rule === "quali" && base && soloOneOff() && base.find((c) => c.driverId === oneOff.engine);
  return last ? base.filter((c) => c !== last).concat(Object.assign(last, { newEngine: true })) : base;   // the flag: the sheet's note
}
// RED FLAG → STANDING RESTART (js/race/race-control.js level 4). The surface
// is cleared and the field re-gridded in RACE ORDER on the boxes — the 2026
// procedure once the track is clear — keeping laps, the race clock, best laps,
// grid positions and penalties. Lapped cars keep their lap count and grid
// behind (prog is cumulative). A race already at its flag stands as it is.
// Every car is repaired, on a free set (B5.14.4). Not modelled: the wet-race rolling restart, the pit-lane wait; a networked
// race never goes red (RaceControl holds a safety car instead).
// STREAM: the restart re-runs the countdown, so it draws one extra simRnd()
// for the new startHold. Deliberate — the lights are a real second start.
function redFlagRestart() {
  if (state !== "race" || !track || cars.some((c) => c.finished)) return false;
  Scopes.enter("race", { why: "restart-red" });   // IncidentSim, DebrisWorld (+ prime); never raceCtl
  const L = track.total;
  const rk = (c) => redOrder.get(c)?.rank ?? Infinity, order = cars.filter((c) => !c.retired).sort((a, b) => (rk(a) - rk(b)) || (b.prog - a.prog));   // passes made braking for the red do not stand (#5783 H1)
  // THE REWIND IS THE LEADER'S. Stepping each car back its OWN lap would put a
  // car 150 m behind a leader that had just crossed (one lap number lower, not
  // lapped) a full lap down after the restart. The leader re-runs its lap; every
  // other car keeps the laps it was actually down at the flag, by distance.
  const lead = redOrder.get(order[0]) || order[0];
  const leadProg = lead?.prog || 0, leadLap = Math.max(0, (lead?.lap || 0) - 1);
  order.forEach((c, i) => {
    const slot = TrackMesh.gridSlot(track, i);
    c.s = wrapS(slot.s); c.x = slot.x; c.xVis = c.x;
    c._recross = false;   // a reverse just before the flag must not leave the first real crossing untimed
    const w = worldFromTrack(c.s, c.x, smp);
    c.px = w.x; c.pz = w.z; c.rPrevPx = c.px; c.rPrevPz = c.pz; c.rPrevS = c.s; c.rPrevX = c.x; c._prevS = c.s;
    // The box sits BEHIND the line on the lap the car is on — the same prog
    // the opening grid uses (lap 0 → negative) — so the next crossing counts.
    // Bank what the teleport gave (or took): prog must follow the car to the
    // grid box, but no car DROVE that distance, and checkRetirements measures
    // the reliability draw against prog / (laps × length).
    // The lap the car was ON is re-run from the line: `lap` counts crossings,
    // so keeping it made the restart crossing lap n+1 — a leader on its last
    // lap was classified finished 14 m after the lights. Same lap/prog
    // relation as gridUp (lap 0 ↔ prog just under 0).
    const progWas = c.prog, lapWas = c.lap;
    const atFlag = redOrder.get(c) || c, down = Math.max(0, Math.floor((leadProg - atFlag.prog) / L));
    const lapNew = Math.min(atFlag.lap, Math.max(0, leadLap - down));   // the leader is 0 down: leadLap
    if (lapNew < lapWas) {
      // Fuel follows laps actually driven, not the scoring lap we replay from
      // the grid. A restart cannot put burned fuel back in the tank.
      c.fuelLap = Math.max(c.fuelLap || 0, lapWas + (c.fuelRestartLaps || 0));
      c.fuelRestartLaps = (c.fuelRestartLaps || 0) + (lapWas - lapNew);
    }
    c.lap = lapNew;
    c.prog = c.lap * L - (L - c.s);
    c._progGift = (c._progGift || 0) + (c.prog - progWas);
    c.head = 0;
    // A CAR ON A GRID BOX IS STATIONARY, ALONE AND ON CLEAN TARMAC. This path
    // reuses the SAME car objects (gridUp builds a race, makeCars is not
    // re-run), so anything the racing wrote survived onto the box: contactT
    // decays rather than being recomputed, so the AI ran its contact branch
    // from a standing start; wrongWay/rescue/off/wall said the car was in a
    // gravel trap; otT/otE held a move that ended when the flag flew. Energy,
    // tyreClass, phaseRoll and errCount are NOT cleared — same race (the tyres are changed below).
    // Each plain-value reset, with its value and why: js/race/car-fields.js RESETS (op redFlag).
    if (typeof CarFields !== "undefined") CarFields.resetFor(c, "redFlag");
    c.lane = c.lanePref;   // the table's CALLER row: the car's own lane
    OvertakeMode.reset(c); WheelState.resetThermal(c);   // #6877 P6
    // A STOP IN FLIGHT IS SCRATCH, not strategy: the grid boxes sit INSIDE the
    // pit window on most circuits, so a car holding the lane when the flag flew
    // would restart still reading inLane() — pinned at the pit limiter for ~12 s
    // on Monza. pitStops is untouched: same race, and the free set is no stop. Ledger 2026-09-22.
    pits.clearArm(c); Damage.reset(c); pits.redFlagFit(c);
    // AND IT IS A STANDING START: re-plan the launch. gridUp arms this once,
    // launchDone disarms it when the first getaway ends, and nothing re-armed
    // it — so the restart the countdown calls "a real second start" was the
    // one start no AI ever launched for. hash32, never simRnd: the stream's
    // draw count is a contract, and ":restart:" makes the plan its own.
    const rh = DriverRatings.hash32(simSeed() + ":restart:" + i + ":" + c.skill);
    c.launch = c.human ? null : AiStart.launchPlan(AiDrive.traits(c), (rh & 0xffff) / 65536);
    c.launchOn = !c.human;
    c.jumpStartFined = false;   // another launch can earn a fine; existing same-race penalties and reasons survive
    c.incidentInvalidLap = true;   // a lap with a red flag in it is not a timed lap
  });
  redOrder.clear();
  seedPlayerPose();
  if (leadLap < lapsTarget) lapRec.finalLap = 0;   // the last lap is called again (#14778)
  raceCtl.rewound(leadLap);   // the leader re-runs its lap: a pending Overtake hold follows it (#2166)
  yellowPassCall(yellowWatch.settle());   // a yellow place still owed is charged, not wiped by the pass-watch exit (#10840)
  feel.restartPending = true; replayBuf.breakTimeline();   // same clock, every car teleported: a scrub must not blend track position into the grid box
  // takeRestart() returns before the results clock, and state "count" never ticks it, so a countdown already in hand
  // (the 2.2 s all-done arm, or the 0.1 s cap) would classify the restart a second after the lights. postFinish.since
  // is the moment the human was done: raceT keeps running under the flag, and the 75 s cap would already be expired.
  resultT = 0; postFinish.since = -1;
  scPassCall(scWatch.settle());   // a place owed under the caution is charged, not wiped by the reset (#10711 R4)
  Scopes.exit("race", { why: "restart-red", phase: "grid" });   // pass watches: teleported grid — a give-back or blue-flag clock from before the flag must not run on
  feel.camRoll = 0; camSlipSm = 0; feel.shake = 0; feel.hitStop = 0; stormFx._thunderT = -1;
  setState("count", "red-flag-restart"); countT = 0; feel.countHold = false; lightsLit = 0; feel.startHold = 0; StartLights.tape.arm();
  els.lights.hidden = false;
  for (const l of els.lights.children) l.classList.remove("on");
  lapRec.sectorIdx = player ? sectorAt(player.s) : 0; lapRec.sectorStartT = player ? player.lapTime : 0; lapRec.sectorValid = false;
  snapGameCam();
  announce("RED FLAG — STANDING RESTART", 3, "warning");
  Log.info("game", "red flag: standing restart, " + order.length + " cars re-gridded at raceT " + raceT.toFixed(1));
  return true;
}
function gridUp(preOrder) {
  // WHERE THIS GRID CAME FROM, and the reason it is worth a variable: the
  // else-branch below SPLICES THE LOCAL PLAYER TO P12, which is a per-peer
  // adjustment — car X ends up at a different gridPos on each machine. A
  // pre-ordered grid (qualifying) takes no such step, so every car holds the
  // same slot everywhere. js/net/netplay.js's separateGrid() has to know which
  // it is: the collision it exists to fix can only happen on the P12 branch.
  gridPreOrdered = !!(preOrder && preOrder.length === cars.length);
  Scopes.exit("race", { why: "start", phase: "grid" });   // the pass-watch registrant (one home with the red-flag re-grid)
  const order = preOrder && preOrder.length === cars.length ? preOrder.slice() : (() => {
    // grid jitter: ONE simRnd() draw per car, BEFORE the sort — a random
    // comparator is inconsistent and its draw count engine-defined.
    const jit = new Map(cars.map((c) => [c, simRnd()]));
    const o = cars.slice().sort((a, b) => (a.tier - b.tier) || (jit.get(a) - jit.get(b)));
    const pi = o.indexOf(player);
    const room = garageBuild.friend && pi >= 0 ? NetPlay.roomGrid(o, player, netLobby.peerSeats(), wireId) : null;
    if (room) { gridPreOrdered = true; return room; }   // every phone builds the same order (#16372 n1); separateGrid() has nothing to do
    if (pi >= 0) {   // an AI-only field (player null) has nobody to seat at P12
      o.splice(pi, 1);
      o.splice(Math.min(11, o.length), 0, player);
    }
    return o;
  })();
  // TYRE WEAR is a property of the session, so it is set at the one funnel every
  // armed race goes through rather than at each caller. A time trial is a lap
  // against the clock on a set nobody is asked to manage, so it is always off.
  tyres.setLevel(isTimeTrial() ? "off" : raceTyreWear);
  if (Career.mediaResetSession) Career.mediaResetSession();
  order.forEach((c, i) => {
    // Where this car STARTED — the only record: `order` is discarded here and the
    // flag classification is built from finishing times. Career's "out-qualify
    // your team-mate" objective reads it; correct for both branches above.
    c.gridPos = i + 1;
    // TrackMesh owns the slot geometry, so the painted boxes cannot drift off it.
    const slot = TrackMesh.gridSlot(track, i);
    c.s = wrapS(slot.s); c.x = slot.x;
    c.xVis = c.x;   // dump/net field; render no longer damps this
    {
      const w = worldFromTrack(c.s, c.x, smp);
      c.px = w.x; c.pz = w.z;
      c.rPrevPx = c.px; c.rPrevPz = c.pz;
      c.rPrevS = c.s; c.rPrevX = c.x;
    }
    c.head = 0;   // straight ahead on the grid (heading model); yawVis is a RESETS row
    // A NEW RACE's plain-value resets, each with its value and why: js/race/car-fields.js RESETS (op newRace).
    if (typeof CarFields !== "undefined") CarFields.resetFor(c, "newRace");
    c.prog = -(14 + i * 8); c.lane = c.lanePref;   // the table's CALLER rows: the grid slot's head start, the car's own lane
    OvertakeMode.reset(c); Damage.reset(c);
    // The launch plan and the pace phase (AiDrive): one hash per car per race,
    // never a simRnd() draw — the stream's draw count is a contract. Season /
    // career round + seasonSeed match armReliability (docs/BUGS.md B6).
    const hSeed = luckSeed();
    const hRound = isChampionship() ? SeasonCal.drawRound(season) : raceIndex;
    const h = DriverRatings.hash32(hSeed + ":" + hRound + ":" + i + ":" + c.skill);
    c.launch = c.human ? null : AiStart.launchPlan(AiDrive.traits(c), (h & 0xffff) / 65536);
    c.launchOn = !c.human; c.phaseRoll = (h >>> 16) / 65536; c.raceHash = h;
    c.tyreClass = c.human ? null : AiStrategy.tyreClass(((h >>> 8) & 0xffff) / 65536, lapsTarget);   // the compound IS the strategy
    // A fresh set for the start. The player's comes from the fitted catalog row
    // (the row IS the compound); an AI car's from the class it just drew. No RNG
    // here — `h` is already the per-car race hash, so arming costs the sim
    // stream nothing, exactly as Reliability's retirement draw does.
    c.tyreStints = 0; c.tyreLog = null; c.compoundShortAtFinish = null; c.stintsAtFlag = null;   // a new race is a new strip, not an appended one
    pits.reset(c); engineer.reset(c);
    // STRATEGY (js/physics/ai-drive.js stintPlan). Drawn ONCE here from its own
    // hash of seed, round and DRIVER (not grid slot + skill: tier-adjacent cars
    // drew alike), so it consumes nothing from the sim RNG stream — the contract
    // js/race/reliability.js holds for retirements, held for strategy too.
    // An AI car's STARTING compound is the plan's, not the class draw's, when
    // wear is on; the class draw still stands in for the legacy fudge when it
    // is off. The player plans their own race.
    // The PLAYER gets a plan too — a REFERENCE, the one the pit wall would run
    // (PitLane.think never executes a human's; the HUD and the engineer read it).
    c.pitPlan = tyres.on() ? pits.planFor(c.human ? 0.5 : DriverRatings.hash32(hSeed + ":" + hRound + ":" + (c.driverId || c.code || i) + ":strategy") / 4294967296, !!c.human, 0, c) : null;
    if (c.pitPlan && !c.human) c.tyreClass = c.pitPlan.start;
    tyres.fit(c, tyres.startRecord(c, TyreModel.treadFor(raceWeather, trackWetness())));
  });
  // Seed the PLAYER's world pose HERE rather than leaving it to the first
  // physics tick (the `c.px == null` init in update()). The chase rig has two
  // branches — car-anchored when px/pz exist, road-frame when they don't — and
  // startRace() calls snapGameCam() right after this. With a null world pose the
  // grid was framed by the ROAD-frame fallback (no 3/4 side offset, half the
  // car's lateral offset), then the very first tick initialised px and the live
  // rig switched to the car-anchored framing: the eye damped ~1.2 m sideways
  // over the opening frames — the camera "snapping to the side" at the start.
  // These are exactly the values update() would have written a tick later, so
  // nothing downstream changes; it just happens before the first frame is shot.
  seedPlayerPose();
  // Widen the field representations the race would widen mid-lap, here, before anything is optimized: values
  // unchanged, no deopt storm at the first lap line or pit window (js/race/car-fields.js WARM, PERF-HUNT-4 B-F1).
  if (typeof CarFields !== "undefined") for (const c of cars) CarFields.warmShape(c);
}
// The player's world pose from its grid (s, x) — shared by gridUp and the red
// flag re-grid. Heading follows the road tangent, not world +Z: `head = 0` is
// the AI/heading-model placeholder and is only right where the start straight
// happens to point down +Z.
function seedPlayerPose() {
  if (!player || player.retired) return;
  const w0 = worldFromTrack(player.s, player.x, smp);
  player.px = w0.x; player.pz = w0.z;
  // Match the render-interpolation snapshot too, or the first frame blends
  // from whatever world point the PREVIOUS session left in rPrevPx.
  player.rPrevPx = player.px; player.rPrevPz = player.pz;
  player.head = Math.atan2(smp.t[0], smp.t[2]);
  player.rPrevHead = player.head;
  player.vLat = 0; player.yawRateCur = 0;
}

// Car decal / effect-quad / cockpit-instrument geometry lives in
// js/car/car-mesh.js (CarMesh; renderer handle injected below at boot).
CarMesh.init(gfx);
// The garage/setup-preview environment — js/garage/scene.js, same pattern.
GarageScene.init(gfx);
// Transient FX particle pool (tyre smoke / sparks / kickup / rain spray) —
// js/fx/particles.js; same injected-renderer pattern as CarMesh above.
Particles.init(gfx);
const { getCarDecalMesh, queueRearLights, queueMirrorLights } = CarMesh;
// Reusable { dy, roll } scratches for Tracks.banking — one for the physics step,
// one for the render loop (both called once per car per frame) so banking() no
// longer allocates a fresh object ~23×/frame.
const _bankScratch = { dy: 0, roll: 0 };
const _bankScratchP = { dy: 0, roll: 0 };
// Argument scratch for DebrisWorld.tyreMarble — written only by the AI path in
// updateCar, per AI car per physics step (the player's marbles use their own
// scratch in js/physics/player-forces.js). Read-only at the callee (and
// spawnMarble retains nothing), so one shared object is safe.
const _marbleArg = { lock: 0, slip: 0, speed: 0 };
// ...and a third for the camera, which asks once per frame from render() and
// was the one call site still letting banking() allocate.
const _bankScratchCam = { dy: 0, roll: 0 };
// Pooled camVantage extras + damp anchors — vantage() reads synchronously, keeps no reference.
const _vantCarPos = [0, 0];
const _vantExtra = { bankDy: 0, deploy: false, slipLat: 0, att: null, carPos: null, carHead: 0, reduceMotion: false,
  rival: null, playerProg: 0, replayL: 0, snap: false, frameSubject: false };
const _camAP = [0, 0, 0], _camAN = [0, 0, 0];
// TV with the director's dbgCam: applyFreeCam overwrites the rig, so hold the drawn pose, no discarded solve (#7678).
const _tvHold = { eye: [0, 0, 0], tgt: [0, 0, 0], fov: 0, fovBoost: 0, cut: false }, _povExtra = { att: null, noLook: true, reduceMotion: true, dt: 0, bankDy: 0, carPos: null, carHead: 0 }, _povCarPos = [0, 0];
function tvHold() { for (let i = 0; i < 3; i++) { _tvHold.eye[i] = camEye[i]; _tvHold.tgt[i] = camTgt[i]; } _tvHold.fov = camFov; _tvHold.fovBoost = camFovBoost; return _tvHold; }
// The ghost draws at the time the car body is drawn (renderAlpha), not the raw per-tick lapTime that stepped it (#7678).
function ghostDrawTime(c) { return Math.max(0, c.lapTime - (1 - renderAlpha) * PHYS_DT); }

function cameraBankScale(mode) {
  if (mode === "rear" || mode === "reverse") return -1;   // screen right reverses when the rig looks back
  if (mode === "pitwall" || mode === "trackside") return 0;
  return mode === "heli" || mode === "side" || mode === "cinematic" || mode === "overhead" ? 0.35 : 1;
}

// Build the grounded transform needed by the pre-scene car-shadow pass. The main
// car loop runs later, after shadow maps are already consumed by the lit shader,
// so the player matrix must be resolved here instead of reusing last frame's
// pooled transform (which trails by speed × frame time on slower devices).
// No `dt`: it was declared and never read.
function currentCarGroundMat(c, out) {
  // Player (s,x) already resolved once this frame for the camera — reuse it.
  let cS, cX;
  if (_plOk && c.isPlayer) { cS = _plCS; cX = _plCX; }
  else { const pa = playerAnchor(c); cS = pa.cS; cX = pa.cX; }
  // Same interpolated lateral as the body pass — no extra xVis damp.
  const renderX = cX;
  sampleAt(cS, smp2);
  // Normalize the lerped tangent/right — same fix as the body loop: raw they
  // scale the shadow-caster basis at the 4 m node rate (see the note there).
  { const t = smp2.t, r = smp2.r;
    let l = Math.sqrt(t[0] * t[0] + t[1] * t[1] + t[2] * t[2]) || 1; t[0] /= l; t[1] /= l; t[2] /= l;
    l = Math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2]) || 1; r[0] /= l; r[1] /= l; r[2] /= l; }
  const bankC = Tracks.banking(track, cS, renderX, _bankScratch);
  if (c.isPlayer) {   // stash for body draw (env probe may clobber smp2)
    const S = _smpPlayer, p = smp2.p, t = smp2.t, r = smp2.r;
    S.p[0] = p[0]; S.p[1] = p[1]; S.p[2] = p[2]; S.t[0] = t[0]; S.t[1] = t[1]; S.t[2] = t[2];
    S.r[0] = r[0]; S.r[1] = r[1]; S.r[2] = r[2]; S.hw = smp2.hw;
    _bankPlayer.dy = bankC ? bankC.dy : 0; _bankPlayer.roll = bankC ? bankC.roll : 0; _plBodyOk = true;
  }
  const rp = renderPosOf(c);   // player: exact world position
  tmpP[0] = rp.world ? rp.x : smp2.p[0] + smp2.r[0] * renderX;
  tmpP[1] = smp2.p[1] + (bankC ? bankC.dy : 0);   // road SURFACE height: legit
  tmpP[2] = rp.world ? rp.z : smp2.p[2] + smp2.r[2] * renderX;
  M4.roadFrameAxes(smp2.r, smp2.t, yawVisInterp(c), bankC ? bankC.roll : 0, _groundR, _groundU, _groundF);
  return basisMat(_groundR, _groundU, _groundF, tmpP, out);
}

// ---------- track loading ----------
const sessionDarkFor = (def) => raceTimeOfDay === "night" || raceTimeOfDay === "dusk" ||
  raceTimeOfDay === "dawn" || (raceTimeOfDay === "default" && !!def.night);
const builtWorldFits = (def) => builtTrackId === def.id && builtTrackNight === sessionDarkFor(def) &&
  builtGridSlots === fieldSize() && !customTeam.rowStale(track) && !bareStale() && !track.festiveStale;
// chunkTerrain (#14443): TLX chunks the terrain at every tier; at tier >= 3 it still draws as the one fused mesh did.
const trackBuildOpts = (night, gridSlots) => ({ night, gfx, chunkRibbons: PerfGov.tier() < 3, chunkTerrain: gfx?.chunkedTrackCoords === false, gridSlots, retainGraph: wantAgentSurface() });
// The world freed: the old one before a stepped rebuild, or one the player picked away from (scheduleFlybyTrack).
function dropTrackWorld() {
  _menuGate.track = null; _menuGate.ready = _menuGate.done = ""; _menuGate.warm = 0; _menuFly = null;
  shadowPass.reset(); freeTrackMeshes(track);
  photoRaceLens.visit = -1;
  track = null; builtTrackId = null; gfx?.flushTexPool?.();   // retired atlases go with the world (TLX)
  if (typeof LampBake !== "undefined") LampBake.reset();
}
// THE BUILD IN STEPS (Tracks.buildPaced): loadTrack at ~8 ms per frame, so the garage
// drive-out keeps animating. Frees the old world first, adopts the new one whole; a
// newer build or live() going false abandons it and frees its partial uploads.
// Sentinel is race-start only (startRaceBody). Menu/flyby must not arm SENT_ACTIVE.
function raceArmedSentinel() { return state === "race" || state === "count"; }
// Under a loading cover (startRaceBody's building card, introBuild's introCover, the title boot): 16 ms slices and
// a frame every third one (~20 fps cover animation) instead of 8 ms then a frame — Tracks.buildPaced's pace note.
// The menu picker's build (no cover: a tap is answered mid-build) keeps the default.
const RACE_BUILD_PACE = { budgetMs: 16, rafEvery: 3 };
async function loadTrackStepped(idx, live, beforeReplace) {
  // LAZY_CIRCUIT + LAZY_TRACK_BUILD: path/pal/sectors and the build toolkit land
  // via ensureScenery before any build. Callers (flyby / startRace / intro)
  // already await ensureScenery; these gates cover a direct stepped load and
  // race the in-flight memos so a meta stub / missing TrackBuildProps never
  // reaches Tracks.buildPaced. aw: one Log line per await (#13643), so a stall names it.
  const aw = (w) => typeof Log !== "undefined" && Log.info && Log.info("track", "stepped build " + idx + " awaits " + w);
  aw("ensureCircuit+ensureTrackBuild"); await Promise.all([ensureCircuit(idx), ensureTrackBuild()]);
  if (!live()) return false;
  const def = Tracks.LIST[idx], sessionDark = sessionDarkFor(def), wantSlots = fieldSize();
  if (builtWorldFits(def)) {
    const ready = beforeReplace?.();
    if (ready && (!(await ready) || !live())) return false;
    loadTrack(idx); return true;
  }
  const prevId = builtTrackId;
  try { if (raceArmedSentinel()) PerfGov.sentinelArm(true); } catch (_) { /* governor absent in a stub */ }
  let built = null;
  try {
    if (typeof gfx !== "undefined" && gfx && gfx.warmSettled) { aw("gfx.warmSettled"); await gfx.warmSettled(); if (gfx.cancelWarmRetry) gfx.cancelWarmRetry(); if (!live()) return false; }
    const ready = beforeReplace?.();
    if (ready && (aw("beforeReplace"), !(await ready) || !live())) return false;
    dropTrackWorld(); // a mid-warm free only queues the road depth caster; render paints nothing until that warm settles
    // apex26.buildWorker (default ON when multi-core): off the main thread for
    // IN-SESSION track switches only (state race/count). Cold race entry from
    // the menu stays on the paced build — quiet A/B showed worker+replay
    // regressing race-entry maxBlock/loadTrack wall while cutting track-switch
    // longtasks (see PR #1175 table). null (off/failed) → stepped build.
    const opts = trackBuildOpts(sessionDark, wantSlots);
    const switchInSession = raceArmedSentinel();
    const msg = switchInSession && typeof TrackBuildClient !== "undefined"
      && await TrackBuildClient.build(idx, def, opts, gfx, sceneryResident(def.id) ? SCENERY_DIR + "/" + def.id + ".js" : null, live);
    if (track !== null || !live()) return false;   // a sync loadTrack, or the player backed out, meanwhile
    // A replay that throws (an upload fails) already freed its handles: build in steps instead of failing the preparation.
    if (msg) try { built = await TrackBuildClient.replay(msg, def, gfx, undefined, live); } catch (e) { Log.warn("track", "build worker replay failed (" + (e && e.message) + "); building in steps"); }
    if (msg && built && (track !== null || !live())) { freeTrackMeshes(built); return false; }   // superseded during the replay
    // Read before every slice (a function): a menu build RACE! joins takes the cover's pace at its next slice.
    const pace = () => (loadingScreen.phase() || _introSheet ? RACE_BUILD_PACE : null);   // a cover is up (or RACE SETTINGS reads PREPARING…): nobody taps the picker mid-build
    if (!built) { if (track !== null || !live()) return false; aw("Tracks.buildPaced"); built = await Tracks.buildPaced(def, opts, live, freeTrackMeshes, undefined, pace); }
  } finally {
    try { if (!raceArmedSentinel()) PerfGov.sentinelArm(false); } catch (_) { /* as above */ }
  }
  if (!built) return false;
  const ready = beforeReplace?.();
  if ((ready && !(await ready)) || track !== null || !live()) { freeTrackMeshes(built); return false; }
  _loadTrackBody(idx, def, built, prevId, { sessionDark, wantSlots });
  return true;
}
// startRaceBody's build. A false is a context loss only when gfxContextLost() says so: a newer paced build
// supersedes this one with the context intact (an intro's live() still reads "menu" until clearMenuScreens,
// #3571), so it builds once more; a second such false fails the start (runSession's onFail), not "graphics reset".
async function raceTrackStepped(idx, stale) {
  while (_wr.p) await _wr.p.catch(() => 0);   // a TIME rebuild in flight (RESTART keeps the session): let it land, the two loops superseded each other in turn (#14963)
  for (let pass = 0; pass < 2; pass++) {
    if (await loadTrackStepped(idx, () => !stale() && !gfxContextLost())) return true;
    if (stale()) return false; if (gfxContextLost()) return quitToMenuAfterCtxLost(), false;
  }
  throw new Error("track build superseded twice");
}
// The tuner's TIME chips (#6896): a day<->dark crossing mid-race was a sync Tracks.build per tap and on close. Now one
// stepped build on the next task, coalesced (a tap back first builds nothing); physics skips the null world (K1).
const _wr = { p: null }, inSession = raceArmedSentinel;
function rebuildWorldDeferred() {
  if (!inSession()) { loadTrack(trackIdx); return null; }
  return _wr.p || (_wr.p = (async () => {
    try {
      await new Promise((res) => setTimeout(res, 0));
      for (let i = 0; i < 4 && inSession() && !builtWorldFits(Tracks.LIST[trackIdx]); i++) {
        const dark = sessionDarkFor(Tracks.LIST[trackIdx]);
        if (await loadTrackStepped(trackIdx, () => inSession() && sessionDarkFor(Tracks.LIST[trackIdx]) === dark && !gfxContextLost())) applyRaceSettings();
      }
    } catch (e) { Log.warn("track", "deferred rebuild failed (" + (e && e.message) + "); building sync"); }
    try {   // abandoned, failed or the race ended under it: never leave a session on no world
      if (!track && (inSession() || state === "results") && !gfxContextLost()) { loadTrack(trackIdx); applyRaceSettings(); }
      else if (track && inSession()) applyRaceSettings();   // the build's own palette reset wins otherwise: always leave the frame lit for the CURRENT time of day (#7059)
    } finally { _wr.p = null; }
  })());
}
function loadTrack(idx) {
  globalThis.TLXShaders?.memScope?.set("circuit");   // tlxMem scope (#6958)
  // Every loader releases selector ownership before replacing the world.
  _menuGate.track = null; _menuGate.ready = _menuGate.done = ""; _menuGate.warm = 0;
  const def = Tracks.LIST[idx];
  // Sync build: caller must have awaited ensureCircuit (or game-vm hydrated).
  // A title meta stub has no path — refuse rather than throw deep in realPoints.
  if (def && !def.custom && !Tracks.circuitPayloadResident(def)) {
    throw new Error("loadTrack: circuit \"" + (def && def.id) + "\" still meta-only — await ensureCircuit(idx) first");
  }
  // Menu/flyby reaches here too; only a live race/count session arms the sentinel.
  try { if (raceArmedSentinel()) PerfGov.sentinelArm(true); } catch (_) { /* governor absent in a stub */ }
  try {
    return _loadTrackBody(idx, def);
  } finally {
    // Only disarm if a RACE is not the thing that armed it — a build during a
    // live race must not clear the race's own flag.
    try { if (!raceArmedSentinel()) PerfGov.sentinelArm(false); } catch (_) { /* as above */ }
  }
}
// Every GPU resource a built track owns (the old world before a rebuild, or a
// stepped build abandoned part-way: loadTrackStepped). Null-safe per handle.
function freeTrackMeshes(t) {
  if (t === _dlApi.track) _dlApi.track = _dlApi.sample = _dlApi.curvature = _dlApi.lineAt = null;   // drivingLineApi's closures pin the world being freed (~10 MB) through the next build
  if (!t || !t.meshes) return;
  Tracks.free(t, gfx);
  if (typeof PitSigns !== "undefined") PitSigns.free(gfx, t);
}
function _loadTrackBody(idx, def, built, builtPrevId, captured) {
  // Invalidate the sun-shadow snap cache: it's only ever written inside the
  // re-render gate, so a new track whose first snapped cell + sunDir happen to
  // match the old track's last values would keep the PREVIOUS track's shadow
  // silhouette until the camera moved a cell (~16 m).
  shadowPass.reset(); FrameLights.release();   // a day track never re-enters setFrameLights: drop the old lamp set here
  // Buildings light up for the chosen SESSION time, not the track's default:
  // night/dusk/dawn (or a night-default track in "default") → lit windows. Props
  // are rebuilt when this flips so a day-default circuit raced at night gets a
  // glowing skyline, and a night-default circuit raced by day looks like daytime.
  const sessionDark = captured?.sessionDark ?? sessionDarkFor(def);
  const wantSlots = captured?.wantSlots ?? fieldSize();
  // `built`: a track loadTrackStepped already built (it freed the old world first).
  if (built || !builtWorldFits(def)) {
    freeTrackMeshes(track);
    // Drop the old track object BEFORE building the new one: the build's
    // transient peak (plain-JS geometry arrays for up to ~5 M verts) is the
    // moment a near-limit phone gets jetsam-killed, and holding the previous
    // track's terrainGeo/_lights/mesh handles through it stacks old + new
    // resident at once. loadTrack is synchronous, so nothing can observe the
    // null between here and the assignment below.
    const prevTrackId = built ? builtPrevId : builtTrackId;   // read before the reset below: sameCircuit compares against it
    photoRaceLens.visit = -1;
    track = null; builtTrackId = null; gfx?.flushTexPool?.();   // no old id on a freed world; pool flushed pre-peak
    if (typeof LampBake !== "undefined") LampBake.reset();   // its cache holds the old track + atlas too
    // Pass the active backend so tracks.js builds its meshes through the façade
    // (opts.gfx) instead of reaching the GLX global directly. On the explicit
    // or fallback WebGL2 path gfx===GLX; on TLX/WGX it is that backend
    // (descriptor-copied onto GLX, so object identity is preserved either way).
    track = built || Tracks.build(def, trackBuildOpts(sessionDark, wantSlots));
    // Rapier debris side-world: register the circuit's near-apex clippable cones
    // (A3). Cheap pure derivation from track.def.turns; stores the list even when
    // the side-world is disabled/loading so it's ready once rapier is live.
    DebrisWorld.registerFurniture(track);
    const sameCircuit = prevTrackId === def.id;   // a day<->dark rebuild of the SAME circuit
    builtTrackId = def.id;
    builtTrackNight = sessionDark;
    builtGridSlots = wantSlots;
    builtTrackBare = !def.scenery && !sceneryResident(def.id);
    aeroZ.build();              // fixed ACTIVATION ZONES for this circuit
    // Env probe still holds the previous circuit — fall back to the analytic
    // sky until a fresh 6-face cycle has captured the new one.
    if (gfx.envProbeReset) gfx.envProbeReset();
    _envHold = false; _envFace = -1; _envLatchTod = null;
    _envLatch.fill(NaN); _envLatch[7] = -1;
    // Only a NEW circuit re-keys the ghost. A tuner TIME preview flipping
    // day<->dark rebuilds the same one, and re-keying there dropped the lap
    // being recorded and filed later PBs under the context-less slot instead
    // of the Time Trial session's own (bug hunt 2026-09-22).
    if (!sameCircuit) Ghost.setTrack(def.id);
    hud.invalidateMap();        // force minimap redraw for new track
  }
  const pal = def.palette;
  frame = {
    trackId: def.id, viewProj: M4.ident(), eye: camEye,
    sunDir: V3.norm(pal.sunDir), sunColor: pal.sunColor,
    // COPIES: the lightning block writes these in place, and in the menu's
    // flyby warm frames (before applyRaceSettings swaps them) that wrote the
    // last race's ambient into def.palette — Tracks.LIST's, for the session.
    ambientGround: pal.ambientGround.slice(), ambientSky: pal.ambientSky.slice(),
    fogColor: pal.fog, fogDensity: pal.fogDensity,
    skyZenith:  pal.zenith,
    skyHorizon: pal.horizon,
    // exposure: applyRaceSettings() is its ONLY writer and runs at startRace(), so the
    // MENU FLYBY had none — po.exposure went NaN, blacking it out (meanLum 1.06/255).
    fogHeight:  pal.fogHeight != null ? pal.fogHeight : 0.018, exposure: 1,
  };
  const skyNight = raceTimeOfDay === "night" ||
    (raceTimeOfDay === "default" && def.night);
  frameSky = {
    invViewProj: M4.ident(), zenith: pal.zenith, horizon: pal.horizon,
    // The SESSION's night, not the circuit's authored default. applyRaceSettings
    // computes the same isNightSession and overwrites both, but a frame drawn
    // before it runs shows this seed (a dark menu world waits for its lamp bake).
    // Seeding a night-def circuit's night with TIME OF DAY set to day
    // gave the flyby a full night sky: uStars is also the sky shader's NIGHT
    // GATE (nightSky in shaders/glsl-sky.js), which zeroes the day/twilight enrichments wholesale.
    sunDir: frame.sunDir, sunColor: pal.sun, stars: skyNight ? 1 : 0,
    // procedural cloud coverage 0..1 (night skies stay clearer to show stars)
    cloud: pal.cloud !== undefined ? pal.cloud : (skyNight ? 0.22 : 0.4),
  };
}

// Set by the flyby sequencer on a shot boundary; consumed by the camera damping
// one block later, which would otherwise smear the cut (see there).
let camSnapNext = false;
/** The loading screen's flyby progress, 0..1, or 0 when it is not running.
 *  Hidden picker warm-up frames (scheduleFlybyTrack, `_menuGate.warm`) used to
 *  sit on shot 0 so they were not arbitrary. Shot 0 is now the horizon-levelled
 *  `wide` establishing look (FlybySeq.level): those two presents no longer
 *  walk the road/prop batches the warm exists to compile. Use turn-first. */
function flybyProgress() {
  const p = (loadingScreen && loadingScreen.progress) ? loadingScreen.progress() : 0;
  if (loadingScreen && loadingScreen.active && loadingScreen.active()) return p;
  if (state === "menu" && _menuGate.warm > 0 && typeof FlybySeq !== "undefined" && FlybySeq.warmProgress)
    return FlybySeq.warmProgress(flybyShots);
  return p;
}

// The shot list the FLYBY SHOT EDITOR saved, or null for the shipped sequence.
// Read when a run STARTS, not per frame: solve() runs every frame and a store
// miss parses JSON. flybyPanel owns the reading and the validation (it owns the
// writing); this is the copy the render path is allowed to touch.
let flybyShots = null;
function reloadFlybyShots() {
  try { flybyShots = flybyPanel.loadSaved(); }
  catch (e) { flybyShots = null; Log.warn("game", "flyby shots did not load", e); }
}

// Keep one prepared track, never a cache of whole circuits. A generation
// prevents late scenery downloads (including A -> B -> A) from committing.
// garageWarm/garageReady/garageKey: the setup garage pre-built on race settings
// and the idle title (garagePrewarm, js/garage/prebuild.js), keyed per team/livery.
const _menuGate = { warm: 0, generation: 0, ready: "", track: null, garageWarm: 0, garageReady: false, garageKey: "", garageCold: false, done: "", prep: null };   // done: the menuKey menuFinish ran to its end for; prep: scheduleFlybyTrack's live preparation
// The menu finished building THIS selection (circuit, time, weather): only then is
// `track` the world the loading screen may fly, light and grid. A fast tap to RACE!
// before the idle build ran left the OLD circuit in `track`.
// The menu build's identity: circuit, time, weather AND grid size (a team change
// to or from MY TEAM moves the grid slots, which loadTrack rebuilds for).
const menuKey = (idx) => [idx, raceTimeOfDay, raceWeather, fieldSize(), customTeam.rowRev()].join("|");
// What the BUILD reads (loadTrackStepped/trackBuildOpts): weather is not an input, time of day
// only through sessionDarkFor. A menu build in flight for an equal key is kept (hunt 3 K5/X6).
const buildKey = (idx) => { const d = Tracks.LIST[idx]; return d ? [idx, sessionDarkFor(d), fieldSize(), PerfGov.tier() < 3, customTeam.rowRev(), LT.festive | 0].join("|") : ""; };
const menuWorld = () => !!track && _menuGate.track === track && _menuGate.ready === menuKey(trackIdx) && !bareStale();
let flybyBuildTimer = 0;
const MENU_IDLE_MS = 1200;
let _menuInputAt = 0;
for (const ev of ["pointerdown", "keydown"])
  addEventListener(ev, () => { _menuInputAt = performance.now(); }, { capture: true, passive: true });
// Resolves true once the menu has had MENU_IDLE_MS without a tap or key (false
// if the selection moved on meanwhile): the build and the warm frames each hold
// the main thread for seconds, so they wait for the player's hands to stop.
// MenuSheetGate: yield while Settings is open so warmPrograms / garage prep
// do not overlap the sheet (D·IP2). slice/idle live there — keeps game.js flat.
const menuSlice = (ms) => MenuSheetGate.slice(ms);   // no arg: the 32 ms menu yield; the intro passes 4 (#13701)
async function menuIdle(current) {
  return MenuSheetGate.idle(current, MENU_IDLE_MS, () => _menuInputAt, menuSlice);
}
// Dark sessions: bake the lamp pools in 8 ms slices now, so RACE!'s sync bake hits the cache (lamp-bake.js prebake).
async function menuLampBake(current) {
  const step = current() && _atmo.prebakeLamps();
  while (step && current() && !step(8)) await new Promise((r) => setTimeout(r, 8));
  // #10908/#11087: every dark session lights here, on the bake's cache.
  if (current() && sessionDarkFor(Tracks.LIST[trackIdx])) applyRaceSettings();
  return !!step;
}
// AFTER THE BUILD, in this order: car assets; the warm frames (shader compile —
// before anything slow, or a RACE! tap mid-bake met cold shaders and the flyby
// froze on its first frames); the lamp pre-bake and this load's flyby, PLANNED
// here in slices so the loading screen plans nothing; then warm again for the lit
// world. `_menuFly` is the planned list, keyed like the build.
let _menuFly = null;
// THE PROGRAM WARM RUNS HERE, HIDDEN — not first at the lights. TLX compiles
// the race's programs when warm() has been requested and the next present()
// starts (tlx.js startProgramWarm), and it paints nothing until that is done.
// Requested only in startRaceBody, that was the held card AFTER the flyby:
// 17 s under SwiftShader with the world built and the flyby played
// (tools/shot/loading-probe.mjs, 2026-09-28), ~7 s on Metal cold (census
// 243). Requested before the hidden warm frames, the first of them starts it
// while the player is still reading the sheet, and the warm at the lights
// finds its programs built. GLX and WGX have no warm(): nothing to request.
// `_warmKey` is the world (menuKey) the request was for: startRaceBody skips
// its own request when it matches, because with every program already built
// the warm at the lights still walked the race scene's node graphs for 7.5 s
// (SwiftShader) and linked NOTHING — a held card for nothing
// (23 links, all in the menu and the flyby).
let _warmKey = "";
const _carWarm = { busy: false, gen: 0 };   // the stepped race car warm (startRaceBody): render() draws nothing, as under gfx.warming()
async function carWarmed(run) { const w = _carWarm, g = ++w.gen; w.busy = true; try { return await run(); } finally { if (w.gen === g) w.busy = false; } }   // a superseded body's finally never clears a newer warm's flag
// ONE WARM PER BUILT WORLD PER SESSION (`_warmed` on buildKey: weather is no build input, #13704; "|lit" is a dark world's second one).
// Its programs stay built, and a repeat links nothing yet holds TLX's presents for
// seconds: on a phone, RACE! on a circuit already raced met it pending, so the
// garage drive-out waited behind the card and the flyby played instead.
const _warmed = new Set();
const warmPrograms = (tag = "") => { try { if (gfx.warm) { _warmKey = menuKey(trackIdx); const k = buildKey(trackIdx) + tag, fresh = !_warmed.has(k); if (fresh) { _warmed.add(k); gfx.warm(); } carDraw.warmCockpitTelemetry(); return fresh; } } catch (_) { /* optimisation only */ } return false; };   // telemetry every call (_rigDone dedupes; A·W56 / #3766 DAILY)
async function menuFinish(current, key) {
  globalThis.TLXShaders?.memScope?.set("home");
  await prepareMenuCarAssets(current);
  if (!current()) return;
  if (await menuIdle(current)) { warmPrograms(); FlybySeq.reset(); _menuGate.warm = 2; }   // reset: a new world's shot 0 snaps, never glides in from the last one
  const lit = await menuLampBake(current);
  if (!current()) return;   // a RACE! tap or a new selection owns the sequencer now
  FlybySeq.setDuration(loadingScreen.nextFlyMs());
  const fly = { key, track, shots: FlybySeq.vary(FlybySeq.DEFAULT, (Date.now() ^ (trackIdx * 2654435761)) >>> 0, false) }, step = FlybySeq.planSteps(track, fly.shots);
  let yielded = false;
  for (let slice = 0; current();) {
    const at = performance.now(), done = step();
    slice += performance.now() - at;
    if (done) break;
    if (slice >= 3) { await menuSlice(); slice = 0; yielded = true; }
  }
  // Even cheap plans give the world's queued warm a render opportunity before garage prewarm.
  if (!yielded && current() && _menuGate.warm > 0) await menuSlice();
  if (current()) _menuFly = fly;
  if (lit && await menuIdle(current)) { warmPrograms("|lit"); FlybySeq.reset(); _menuGate.warm = 2; }   // only a baked (dark) world changed the shaders
  if (current()) { _menuGate.done = key; if (typeof bootMark === "function") bootMark("menuWarm:done"); }
}
// THE MENU'S RACE PREP, read-only (__apex.menuPrep; the GPU census's menu entry waits on it before RACE!):
// the selection's world built, menuFinish run to its end (car assets, program warm, lamp bake), the
// warm's hidden frames drawn and no compile in flight, and the car prep's own record (null until one ends).
function menuPrep() {
  const key = trackIdx >= 0 ? menuKey(trackIdx) : "", p = _menuGate.prep, def = Tracks.LIST[trackIdx];
  return { state, trackId: def ? def.id : null, key, world: menuWorld(), building: !!(p && p.building), done: !!key && _menuGate.done === key,
    warmable: !!gfx.warm, warmKey: _warmKey, warmed: !!key && _warmKey === key, warmFrames: _menuGate.warm, warming: !!(gfx.warming && gfx.warming()),
    garageReady: !!_menuGate.garageReady, garageCold: !!_menuGate.garageCold, cars: carDraw.menuCarAssets || null, door: doorWorld() };
}
// THE WORLD BEHIND THE GARAGE DOOR (#6383, the bridge's #5835 check): the circuit actually built, its dark flag, the
// session (tod|weather) its menu readiness was for, against the session now asked for (a mismatch = the wrong world); driveOut = the garage-out is on screen.
function doorWorld() {
  const [i, tod, weather] = (_menuGate.ready || "").split("|"), d = i ? Tracks.LIST[+i] : null;
  return { built: builtTrackId, dark: builtTrackNight, readyFor: d ? { trackId: d.id, tod, weather } : null, want: { tod: raceTimeOfDay, weather: raceWeather }, driveOut: !!_studio };
}
// THE GARAGE, PRE-BUILT ON RACE SETTINGS AND THE IDLE TITLE. RACE! opens on the
// garage drive-out and GARAGE on the garage, and an undrawn garage's first frame
// built the room and the car and compiled their programs, synchronously —
// measured 1.3-1.8 s of frozen screen under SwiftShader at the tap. Once the
// circuit is done and the menu is idle: car, room, then two hidden garage frames
// after one program-warm request (GaragePrebuild.create below; its title poll
// covers a title with no circuit build).
async function garagePrewarm(current) { await garagePre.run(current, $("race-settings").hidden ? "title" : "settings"); }
function scheduleFlybyTrack(settle) {
  // RACE SETTINGS, a weather chip, day<->default on a day circuit, MID-BUILD: the world in steps
  // is still the one wanted, so RETARGET the live preparation instead of restarting it.
  const p = _menuGate.prep;
  if (p && p.building && trackIdx === p.want && p.bkey === buildKey(trackIdx)) {
    const was = [p.tod, p.weather, p.key];
    p.tod = raceTimeOfDay; p.weather = raceWeather; p.key = menuKey(p.want);
    if (p.current()) return;
    [p.tod, p.weather, p.key] = was;
  }
  clearTimeout(flybyBuildTimer);
  const generation = ++_menuGate.generation, owed = _menuGate.warm;   // owed: hidden warm frames this reschedule interrupted
  _menuGate.warm = 0;
  if (!(trackIdx >= 0)) return;
  // Free a previous circuit immediately unless compilation still owns its scene.
  // The stepped loader releases it after that warm settles.
  if (!(gfx.warming && gfx.warming()) && state === "menu" && track && Tracks.LIST[trackIdx] && builtTrackId !== Tracks.LIST[trackIdx].id) dropTrackWorld();
  const want = trackIdx;
  const prep = _menuGate.prep = {
    want, tod: raceTimeOfDay, weather: raceWeather, key: menuKey(want), bkey: buildKey(want), building: false, step: null,
    owner: /** @type {(() => boolean) | null} */ (null),
    beforeReplace: /** @type {Promise<boolean> | null} */ (null),
  };
  const current = prep.current = () => generation === _menuGate.generation && state === "menu" &&
    !setupPreviewOn && trackIdx === want && raceTimeOfDay === prep.tod && raceWeather === prep.weather &&
    (!els.select.hidden || !$("race-settings").hidden || (uiExperience && uiExperience.wantsTrack()) || (typeof titleWarm !== "undefined" && titleWarm.wants()));
  const prepare = async () => {
    if (!current()) return;
    try {
      if (!els.select.hidden || !$("race-settings").hidden) kickRaceBundles(false);   // start optional garage assets alongside circuit/scenery downloads
      // Download independently of the old world's compilation; only replacing
      // its scene/targets must wait. ensureScenery shares in-flight requests.
      await ensureScenery(want);
      if (!current()) return;
      if (gfx.warming && gfx.warming()) { flybyBuildTimer = setTimeout(prepare, 100); return; }
      // Car assets BEFORE the warm frames: prepareMenuCarAssets slices the
      // mesh/livery work; a warm frame drawn first
      // minted and uploaded all ~22 atlases in one 3-4 s task.
      if (_menuGate.ready === prep.key && _menuGate.track === track && !bareStale()) {
        // done: its warm, bake and flyby plan stand; a re-run owed 2 fresh hidden presents (#11416). Resume only the interrupted ones.
        if (_menuGate.done !== prep.key) await menuFinish(current, prep.key); else _menuGate.warm = owed;
        await garagePrewarm(current); return;
      }
      // AT ONCE, NOT AFTER MENU_IDLE_MS: the build is stepped (~8 ms a frame), so a
      // tap on the picker or RACE SETTINGS is answered mid-build, and RACE! finds the
      // world built sooner. The warms (menuFinish) still wait for idle: they block.
      // `owner`: RACE! (introBuild) joined this build, and its liveness rules from then on.
      prep.building = true;
      prep.step = loadTrackStepped(want, () => (prep.owner ? prep.owner() : current()), () => prep.beforeReplace).finally(() => { prep.building = false; });
      if (!(await prep.step) || !current()) return;
      // The build reset `frame` to def.palette (loadTrack); applyRaceSettings lights the session the race will show
      // (#10908/#11087, DEFAULT too: #16156). A bright session now; a dark one after menuLampBake.
      if (!sessionDarkFor(Tracks.LIST[want])) applyRaceSettings();
      const key = prep.key;
      _menuGate.ready = key; _menuGate.track = track; if (!$("race-settings").hidden) raceSettings.repaintPlan();   // the stint bar waited for THIS circuit's pit complex
      // Its own slice, like each car below: the pit-sign atlas is a 1024^2 canvas.
      await menuSlice();
      if (current() && track.meshes && track.meshes.pitSignTex && typeof gfx.uploadTexture === "function")
        gfx.uploadTexture(track.meshes.pitSignTex);
      await menuFinish(current, key);
      await garagePrewarm(current);
    } catch (e) { if (current()) Log.warn("gfx", "track preparation failed", e); }
  };
  // THE SETTLE IS FOR THE SCENERY FETCH, NOT THE BUILD. The build is stepped,
  // so it starts at once; the blocking warms wait for MENU_IDLE_MS of quiet
  // (menuFinish -> menuIdle), off a player still tapping. A longer settle
  // (1.5 s) only delays the download and everything queued behind it, so a
  // RACE! tap soon after the picker meets the build card. 400 ms: a tile
  // browsed past in under half a second still fetches nothing.
  flybyBuildTimer = setTimeout(prepare, settle ? 400 : 120);
}

// Night ambient band: floor/cap the (up-facing-dominant) hemisphere ambient into
// a moody-night range, then hue it toward the city glow. Applied for BOTH the
// default-night path AND explicit setTimeOfDay("night"); applied only on the
// default branch, explicit-night renders ~5× darker with no neon cast than the
// same track at default-night (they even share a tuner profile).
// Mutates frame.ambientSky/Ground (already fresh arrays by call time).
function _nightAmbientBand() {
  if (!frame.ambientSky || !frame.ambientGround) return;
  const _neonAmb = track && track.def &&
    (track.def.theme === "street_night" || track.def.theme === "modern");
  // NIGHT AMBIENT knob scales the floor AND cap band directly — the "how dark is
  // night" master. 0 crushes the band to black (only lamps/neon read), 1 = as
  // shipped, >1 lifts the whole night. Applied to floor+cap together so the clamp
  // window slides as one.
  const _naL = LT.nightAmbLift != null ? LT.nightAmbLift : 1;
  const floorSky = (_neonAmb ? [0.017, 0.017, 0.026] : [0.006, 0.0075, 0.016]).map((v) => v * _naL);
  const floorGnd = (_neonAmb ? [0.009, 0.008, 0.013] : [0.0026, 0.0032, 0.0085]).map((v) => v * _naL);
  const capSky   = (_neonAmb ? [0.048, 0.048, 0.068] : [0.020, 0.023, 0.042]).map((v) => v * _naL);
  const capGnd   = (_neonAmb ? [0.022, 0.020, 0.030] : [0.0085, 0.0098, 0.019]).map((v) => v * _naL);
  frame.ambientSky    = frame.ambientSky.map((v, i)    => Math.min(capSky[i], Math.max(v, floorSky[i])));
  frame.ambientGround = frame.ambientGround.map((v, i) => Math.min(capGnd[i], Math.max(v, floorGnd[i])));
  const _cgA = frameSky.cityGlow;
  if (_cgA) {
    const _cgm = Math.max(_cgA[0], _cgA[1], _cgA[2]) || 1;
    // SKYGLOW ON AMBIENT knob scales the shipped tint deviation (def 0.28): the
    // dominant glow channel is boosted, the others cut, so the night ambient picks
    // up the city's neon/sodium hue. _cgMix 1 = as-shipped, 0 = neutral ambient.
    const _cgMix = (LT.cityGlowTint != null ? LT.cityGlowTint : 0.28) / 0.28;
    frame.ambientSky    = frame.ambientSky.map((v, i) => v * (1 + _cgMix * (0.82 + 0.28 * _cgA[i] / _cgm - 1)));
    frame.ambientGround = frame.ambientGround.map((v, i) => v * (1 + _cgMix * (0.82 + 0.28 * _cgA[i] / _cgm - 1)));
  }
}

// Lamps (street posts + flood banks, one list) fire at night/dusk/dawn, plus a
// night-default track in default mode. Shared by applyRaceSettings (pre-build)
// and the render loop (per-frame) so the two can't drift out of sync.
function isFloodActiveSession() { return sessionDarkFor(track && track.def || {}); }   // a boolean, one predicate with the build's (#11416)

// ---------- race flow ----------
// applyRaceSettings() (session lighting/weather/time-of-day) and the
// per-track atmosphere bias live in js/lighting/atmosphere.js
// (Atmosphere.create(G) — wired after the G façade below).

// Snap the live camera straight to the current mode's vantage (no damping), so
// the first rendered frame is already framed correctly. Without this the camera
// damps out of whatever stale eye/target/fov the previous screen (menu flyby)
// left behind — and for the onboard cams the slow target/fov damping (λ7/λ4)
// takes a second-plus to converge, during which a broken projection renders the
// cockpit bodywork as a black box across the frame at the start ("clips until I
// throttle past the start"). Shared by startRace() and __apex.snapCam().
// `paint` truthy renders one frame AND clears headless mode (UA-9: snapCam(true) re-enables rendering).
function snapGameCam(paint) {
  if (!player || !track) return;
  const cp = camPoseOf(player), bankCam = Tracks.banking(track, cp.s, cp.x, _bankScratch, true);  // the DRAWN pose render() frames, not the raw step (a paused tuner snap sat 0.7 m off the car, #7680); smooth lift: match render()
  const mode = CAM_MODES[camMode].id;
  if (typeof Scopes !== "undefined") Scopes.exit("camera-mode", { why: "cut", mode, snap: true, track });   // a snap is a CUT: no hang, speed-FOV kick, glance or latched look-back carries over
  const watch = realRace.isWatch();
  const cameraSpeed = (watch ? realRace.replay?.cameraSpeed(player) : undefined) ?? (player.speed || 0);
  const replayL = replayBuf.isScrubbing() ? track.total : 0;
  const v = camVantage(mode, cp.s, cp.x, cameraSpeed, 0, {
    bankDy: bankCam ? bankCam.dy : 0, deploy: player.deploying, slipLat: player.vLat || 0, att: player,
    // Same car pose the live rig uses. Without it snapCam() silently fell back to
    // the road-frame framing, so the snapped view disagreed with the live one —
    // which the comment above says they must not do.
    carPos: cp.carPos && cp.carPos.slice(), carHead: cp.carHead,
    rival: (typeof ExtraRigs !== "undefined") ? ExtraRigs.pickRival(cars, player, replayL) : null, replayL,
    playerProg: player.prog || 0,
    snap: true, reduceMotion: camComfort(), frameSubject: watch,
  });
  camEye[0] = v.eye[0]; camEye[1] = v.eye[1]; camEye[2] = v.eye[2];
  camTgt[0] = v.tgt[0]; camTgt[1] = v.tgt[1]; camTgt[2] = v.tgt[2];
  camFov = v.fov; camFovBoost = v.fovBoost || 0;
  feel.camRoll = bankCam ? -bankCam.roll * cameraBankScale(mode) : 0;
  // Re-anchor too: render() damps the eye and target in the CAR's frame, from last frame's
  // anchor to this one. A car that was just moved (a mid-race JUMP IN drops it half a lap
  // from the grid) would otherwise carry the grid's look OFFSET across, so the cockpit
  // opened facing the way the grid faced and swung round over the next half second.
  camAncX = null;
  try { if (gfx && gfx.invalidateSoftPresent) gfx.invalidateSoftPresent(); if (paint) { headlessMode = false; render(paint === true ? 1 / 60 : Math.min(+paint || 1 / 60, 1 / 20)); } } catch (_) { /* GLX */ }
}

// Races started this session. It is the round number a one-off Grand Prix hashes
// its retirements on: without it every GP drawn off the same sim seed would lose
// the same two cars forever, because the reliability draw deliberately consumes
// nothing from the stream that would otherwise have moved on. Starting from zero
// on every load is what keeps a seeded run reproducible across reloads.
// raceDrawRound: frozen at arm time for one-off GPs (M35) so mistake hashes still
// match gridUp/arm after raceIndex++.
let raceIndex = 0, raceDrawRound = 0;
// Draw the field's retirements for the race about to start (or the round about to
// be simulated). The seed is the CAREER's inside a career and the SIM seed
// outside one — the two places a run's reproducibility is already anchored.
// Nothing here draws from simRnd: see js/race/reliability.js.
// (seed, round, driver) luck: the career's per-season seed, a standalone Season's own (SeasonCal.luckSeed: a reload cannot re-roll it), else the session's.
const luckSeed = () => (Career.inCareer() ? Career.seasonSeed() : flow === "season" && season ? SeasonCal.luckSeed(season, simSeed()) : simSeed());
function armReliability(field) {
  const team = player ? player.team : Teams.LIST[teamIdx];
  // Freeze the one-off draw round for mistake hashes (M35). Championship weekends
  // keep using drawRound() at each call site instead.
  if (!isChampionship()) raceDrawRound = raceIndex;
  Reliability.arm(field, {
    level: raceReliability,
    seed: luckSeed(),   // per season, not per career
    // drawRound(), not season.round: arm() hashes (seed, round, driver) and the
    // two legs of a sprint weekend share a round, so both would retire the same
    // cars. Career and no-sprint seasons get season.round back unchanged.
    round: isChampionship() ? SeasonCal.drawRound(season) : raceIndex,
    // The player's own build is the R&D economy's grip on this: an AI runs its
    // team's works car, which `tier` already says everything about.
    build: Reliability.buildQuality(raceParts(team.id), team),
    // In a friend race each peer arms the whole field but knows only its OWN
    // build, so build relief must be OFF or the two peers draw split thresholds
    // off the same shared hash and disagree on who retires.
    networked: garageBuild.friend || netPlay.active(),   // armed during the build, before netPlay is active (#14495)
  });
  return field;
}

// Put the player on the LINE, AT REST. The FALLBACK only: qualifying is a
// rolling start (js/race/flying-start.js), and js/race/quali-model.js models a
// flying lap to match. This runs when that start was declined. Written in TRACK
// coordinates and pushed back out through worldFromTrack, as rescuePlayer() does.
function launchFlyingLap() {
  if (!player || !track) return;
  // Just BEHIND the line, not on the P1 box (~14 m back): the timed lap begins
  // at the crossing, so any run-up is an untimed launch the model's
  // STANDING_LOSS never charged. _prevS seeded so the crossing fires from rest.
  player.s = wrapS(-0.3); player._prevS = player.s; player.prog = -0.3;
  player.x = 0;                       // on the line, not on the grid slot
  player.xVis = 0;
  const w = worldFromTrack(player.s, player.x, smp);   // also fills smp for head, below
  player.px = w.x; player.pz = w.z;
  player.head = Math.atan2(smp.t[0], smp.t[2]);
  player.speed = 0;               // standing start, like the real thing
  player.vLat = 0; player.yawRateCur = 0; player.yawVis = 0; player.steerVis = 0;
  // Seed the render-interpolation anchors, or the first frame smears the car
  // across the track from wherever the grid slot was.
  player.rPrevPx = player.px; player.rPrevPz = player.pz;
  player.rPrevS = player.s; player.rPrevX = player.x;
  player.rPrevHead = player.head; player.rPrevYawVis = 0;
  announce("QUALIFYING LAP", 1.6, "info");
}

const raceWakeLock = RaceWakeLock.create();
const { hold: holdRaceWake, drop: dropRaceWake } = raceWakeLock;

// ASYNC only to await ensureScenery() — see the LAZY_SCENERY note above. Every
// caller is a click handler that ignores the result and makes startRace() its
// last statement, and the specs already poll `__apex.info().track != null`
// rather than assuming race() returns built, so nothing downstream changes.
// Race-entry stopwatch + longtask ring: js/perf/race-entry-profile.js
// (PERF-OPTIONS-2026-09-16.md — build is ~23 % of the freeze; attribute the rest).
function raceProfile() { return RaceEntryProfile.legs(); }
// DEFECT-LEDGER's un-awaited-startRace family: six fire-and-forget callers
// (closeQualiToGrid, q-drive, pm-restart, the season/quali continue button,
// RaceSettings' RACE! route, DailyChallenge.open) never awaited this, so a double-click or a second
// trigger while a start was still in flight could re-enter it mid-build. The
// startRace() wrapper below latches concurrent calls onto the one in-flight
// promise instead of starting a second race build on top of the first.
async function startRaceBody() {
  // arguments[0] is SessionEntry's `current` (not a parameter: tests slice this declaration by its exact text). It drops on
  // quitToMenu() or a newer start; a stale body must neither commit a race nor quit over the newer one.
  const rlap = (n) => RaceEntryProfile.lap(n), stale = () => !!arguments[0] && !arguments[0]();
  // Plate already raised in startRace() / raceIntroFromSheet. Yield BEFORE
  // ensureAudio / resets so #loading can paint (TopModal's MutationObserver
  // close and the first frame) instead of sitting under a frozen dialog for
  // the whole LAZY_AUDIO + scenery task. game-vm has no frame pump.
  // https://developer.chrome.com/blog/use-scheduler-yield
  const vmNoFramePump = typeof navigator !== "undefined" && /apex-game-vm/.test(navigator.userAgent || "");
  const yieldMain = () => (typeof scheduler !== "undefined" && scheduler.yield)
    ? scheduler.yield() : new Promise((r) => setTimeout(r, 0));
  if (!vmNoFramePump) {
    if (typeof RaceEntryProfile !== "undefined" && RaceEntryProfile.mark) RaceEntryProfile.mark("body:yield");
    await yieldMain();
  }
  if (stale()) return false;
  rlap("scenery");
  // #13643: one Log line per await, so awaitTrackBuild's STALLED message names the one that never settled.
  const aw = (w) => typeof Log !== "undefined" && Log.info && Log.info("race", "race start awaits " + w);
  aw("ensureRaceSession"); let sessionOk = await ensureRaceSession(); aw("ensureResultsSheet"); const a = LoadingScreen.failed; while (!sessionOk && !stale() && await a() === "retry") sessionOk = await ensureRaceSession(); if (sessionOk) { let rs; do rs = await lazyBundles.ensureResultsSheet(); while (!rs && !stale() && await a() === "retry"); sessionOk = rs } if (stale()) return false;   // #2625 RETRY re-runs the load, BACK falls through; the results sheet uses the same card
  if (!sessionOk) { loadingScreen.stop(); quitToMenu(); announce("RACE MODULES FAILED TO LOAD — RETRY", 3, "info"); return false; }   // the stubs have no retirements or pit stops, and TT data would be lost silently
  aw("ensureAudio"); await ensureAudio(); if (stale()) return false; aw("ensureCareerBody");   // LAZY_AUDIO before startEngine; a failed results sheet already quit above
  if (Career.inCareer() && (!(await ensureCareerBody()) || stale()) && (stale() || (loadingScreen.stop(), quitToMenu(), announce("CAREER MODULES FAILED TO LOAD — RETRY", 3, "info"), 1))) return false;   // LAZY_CAREER: era legality, AI setups and winter development; a silent skip would race the wrong rules
  aw("ensureLightPresets"); if (!window.LightPresets) { await ensureLightPresets(); if (stale()) return false; }   // LAZY_RACE presets before the first applyRaceSettings: a late landing re-lit the race mid-session (false = default lighting; logged)
  radioVoice.prepare();   // the recorded voices download over the loading screen, not under the first line
  // Completed seasons are readable, never raceable (also guarded by award()).
  const careerSaveConflict = isCareer() && Career.conflicted();
  const seasonSaveConflict = flow === "season" && SeasonCal.conflicted();
  if ((flow === "season" && !SeasonCal.canRace(season)) || careerSaveConflict || seasonSaveConflict) {
    // THE LOADING SCREEN IS STILL UP: only clearMenuScreens() (past this
    // return) and quitToMenu() lower it, so this arm left the menu behind a
    // z-36 pointer-events:auto scrim with an inert skip handler — reload only.
    loadingScreen.stop();
    // A conflict can surface on RESTART or the next round, with the race HUD,
    // in-race class and engine still up: tear all of it down to the title.
    if (careerSaveConflict || seasonSaveConflict) {
      quitToMenu();
      announce("SAVE CONFLICT — reload " + (careerSaveConflict ? "career" : "season"), 3, "info");
      return false;
    }
    quitToMenu();   // a bare setState("menu") left the HUD, in-race class, lights and engine up (RESTART from the pause card)
    return false;
  }
  _roadReflectionTransition.value = NaN;   // a new race starts from its current reflection policy
  // Drop ownership of the previous race's car indexes before makeCars replaces them.
  // …and the caution machine (no stale flag/capHoldT into this race) and the debris side-world: prime()
  // below only REBUILDS when the track or car count changed, so a same-circuit restart kept last race's
  // shards, marbles and knocked-over cones, and RaceControl could fly a caution for debris nobody produced.
  Scopes.enter("race", { why: "start" });   // IncidentSim, raceCtl, DebrisWorld
  // Restore the CHIP's pick before re-arming — pm-restart re-enters startRace
  // from inside a running race, so a half-walked arc would otherwise become
  // the new race's starting weather AND get written back as the player's
  // standing choice. NOT endChangeable(): that also drops wxArcPlan, and a
  // host's plan for THIS race is set before startRace runs.
  wxArc.restoreBase();   // a leaked arc must not become this race's weather (startChangeable re-arms below)
  // …and the broadcast layer: queued cards ("RETIREMENT", "BOX BOX") and the
  // results commentary were cleared only by quitToMenu, so RESTART and NEXT
  // RACE played the last race's over this one's countdown.
  banner.clear();
  if (raceMessageHistory) raceMessageHistory.clear();
  if (announcer.stop) announcer.stop();
  if (hud.resetRace) hud.resetRace();
  rlap("resets");
  // Pace the rebuild: sync loadTrack + warmCarAssets was one ≤3 s long task
  // (RaceEntryProfile 2026-10-05: loadTrack 1273 ms, warmCarAssets 1187 ms).
  // Already-built worlds short-circuit inside loadTrackStepped → loadTrack.
  // live() stays true: this session owns the build (menu prep uses a generation gate).
  // live() also drops on ctxLost so a CONTEXT_LOST mid-step does not wait forever.
  if (_menuGate.join) { const step = _menuGate.join; _menuGate.join = null; aw("the menu build (_menuGate.join)"); await step.catch(() => false); if (stale()) return false; }   // startRace joined the menu's build
  if (typeof GfxEscalation !== "undefined" && GfxEscalation.softenRaceEntry) GfxEscalation.softenRaceEntry(gfx);
  if (vmNoFramePump) loadTrack(trackIdx);
  else if ((aw("raceTrackStepped"), !(await raceTrackStepped(trackIdx, stale)))) return false;
  if (stale()) return false; rlap("loadTrack");
  // Break the remaining sync legs (settings → car meshes) into separate tasks.
  // Skip in game-vm: its setTimeout queue is only flushed by hand, not by settle().
  if (!vmNoFramePump) await yieldMain(); if (stale()) return false;
  if (gfxContextLost()) { quitToMenuAfterCtxLost(); return false; }
  // PRACTICE IS PER-SESSION. Armed from the pause menu inside one session, it
  // must never survive into the next — a race that silently did not count
  // because the last one was practice is the worst possible failure here. The
  // Learn drill starts unscored, and isPractice() handles Time Trial itself.
  // duelMode is NOT cleared: it is a race SETTING like difficulty or tyre wear,
  // chosen on the settings sheet and meant to stick until the player changes it.
  const drill = drills?.active(); practiceMode = !!drill;
  releaseFieldScratch(); makeCars(); qualiField = null; garageBuild.prepare(); rlap("makeCars");   // a fresh field: QUIT must not hand back an older qualifying one (#16220)
  coach.reset(); PerfGov.resetFrameStats();
  if (drill) {
    cars = drills.field(cars, player);
    lapsTarget = drills.laps();
  } else if (isQuali()) {
    // Keep the full field for the qualifying simulation. The player drives one lap.
    qualiField = cars;
    cars = [player];
    lapsTarget = 1;
  } else if (duelOn()) {
    // ONE RIVAL, BUMPED — the same trim Quali and Time Trial do on either side
    // of this branch. js/race/duel.js owns what the format means.
    const rival = Duel.pick(cars);
    if (rival) {
      const lg = (duelLegend && typeof Legends !== "undefined") ? Legends.byId(duelLegend) : null;
      if (lg) Duel.asLegend(rival, { id: lg.id, name: lg.name, code: lg.code, ratings: Legends.ratings(lg.id), team: Legends.raceTeam(lg.id) }, DriverRatings);
      else Duel.bump(rival, DriverRatings);
      cars = [player, rival];
    }
    lapsTarget = raceLaps;
  } else if (isTimeTrial()) {
    cars = [player];          // solo against the clock — no AI on track
    lapsTarget = raceLaps;
    lapRec.ttNewRecord = false;
    lapRec.ttLaps = [];
    lapRec.ttSessionTs = Date.now();
  } else {
    // raceLaps stays the one source of truth for distance; lapsFor() only ever
    // DIVIDES it, and only on the sprint leg of a sprint weekend.
    lapsTarget = SeasonCal.lapsFor(raceLaps, season);
  }
  frame.snowNew = 1; applyRaceSettings(); lapRec.finalLap = 0;   // finalLap(): once per race; snowNew: js/fx/snow.js starts the snow visuals over
  rlap("settings");
  // "rain" = storm; "wet" = the DRIZZLE tier — initRainDrops seeds sparse/short/slow
  // streaks per the drizzle* TUNE_DEFS. Gating this on isRaining() made the whole
  // shipped tier (three sliders + rainSeed(drizzle)) unreachable.
  const wr = isWetRoad();
  if (wr) initRainDrops();
  Particles.rainShow(wr);
  // Same early-return hazard as the completed-season arm above: this one only
  // self-heals because #quali is a <dialog> in the top layer, which draws over
  // the scrim. Lower it anyway rather than rely on that.
  // Awaited so startRace's latch spans the sheet's build; openQuali lands its own failure on the menu.
  const room = arguments[1], sent = room?.grid?.map((id) => cars.find((c) => c.driverId === id));
  const friendGrid = sent?.length === cars.length && gridFromQuali() && new Set(sent.filter(Boolean)).size === cars.length;
  if (sent && !friendGrid && !room.held) throw new Error("Friend race grid does not match the field");   // held: a custom team is only in its owner's field, so this guest's own sheet rules
  const order = friendGrid ? sent : runBackOrder() || (gridFromQuali() ? quali.order(cars) : null);
  if (!isQuali() && gridFromQuali() && !order) { loadingScreen.stop(); await openQuali(); return false; } if (isCareer()) Career.markWeekendStarted();   // loaded, no conflict, built, no quali redirect: the brief locks
  if (typeof LastOut !== "undefined") cars = LastOut.start(G, friendGrid ? cars : order || cars, player, !!room);
  RaceEntryProfile.mark("gridCountdown:start");
  gridUp(drill ? cars : friendGrid ? order : gridOrderFor(gridFromQuali() ? quali.order(cars) : null));
  rlap("gridUp");
  wxArc.startChangeable(0); frame.rain = Math.min(1, wxArc.viewRainfall());   // else the last race's rain eases over this start (#11164 m2)
  recomputePlayerMods();
  rlap("finish");
  if (isTimeTrial()) { records.begin(true); Ghost.startLap(); /* InputGhost armed in records.begin */ }
  // THE ENVELOPE THIS RACE WILL BE DRIVEN IN, logged once at the green light: the ring is attached to every
  // failing spec, so a pace/parts/weather failure explains itself. Below recomputePlayerMods() so the mods/aeroLoad
  // it reports are this session's (race()/tt() reach here with no garage pass).
  Log.info("game", `race ${track.def.id} ${session} laps=${lapsTarget} ` +
    `pace=${driveTune.PACE.toFixed(3)} vTop=${vTop().toFixed(1)}m/s ` +
    `grip=${gripMult().toFixed(2)} weather=${raceWeather} tod=${raceTimeOfDay} ` +
    `mods=${playerMods ? `s${playerMods.speed.toFixed(2)}/a${playerMods.accel.toFixed(2)}/` +
      `c${playerMods.cornering.toFixed(2)}/b${playerMods.braking.toFixed(2)}` : "none"} ` +
    `aeroLoad=${(playerAeroLoad ?? 0.5).toFixed(2)} assists=` +
    `help${driveTune.ROAD_FOLLOW.toFixed(2)}/line${raceLineAssist.toFixed(2)}`);
  // M35/B6: arm on the SAME raceIndex gridUp just hashed (launch/tyre/phase), THEN
  // bump. Bumping first changed AI draws and broke quali-pace-parity at PACE 1.34.
  // armReliability freezes raceDrawRound for the in-race mistake hash after the bump.
  const bumpRaceIndex = session === "race" && !drill; if (bumpRaceIndex) armReliability(cars);   // the bump waits for the start to COMMIT (below the last stale() await, #4484)
  resultT = 0; postFinish.since = -1;
  feel.camRoll = 0; camSlipSm = 0;
  feel.shake = 0; feel.hitStop = 0; stormFx._thunderT = -1; announce._waitAt = NaN;   // a crash's shake, a queued thunder or the WAITING card's quiet window from the last session must not reach this grid
  // player can be null (roster/team resolution miss) — don't let startRace throw.
  lapRec.sectorIdx = player ? sectorAt(player.s) : 0; lapRec.sectorStartT = 0; lapRec.sectorValid = true;
  // The SPLITS reset here, with the rest of the session — not in loadTrack,
  // whose rebuild gate skips a same-circuit, same-time-of-day rerun and would
  // open session two with session one's bests in the HUD. Session state
  // belongs to the session.
  lapRec.sectorBests = [Infinity, Infinity, Infinity]; lapRec.fieldSectorBests = [Infinity, Infinity, Infinity];
  lapRec.sectorLast = [null, null, null];
  // Arm the crash sentinel (mobile only) and, after a strike, start the
  // session pre-scaled-down — the governor may restore upward, but only under
  // the clear sustained headroom that proves the device can afford it.
  PerfGov.sentinelArm(true);
  if (PerfGov.strikes() > 0 && PerfGov.autoRes() && gfx.setRenderScale && gfx.getRenderScale)
    gfx.setRenderScale(Math.min(gfx.getRenderScale(), PerfGov.strikes() >= 2 ? 0.7 : 0.85));
  // Car meshes + debris BEFORE countdown warm presents (#1477 shape: first present
  // must not collide with heavy sync work). Cover → warm → arm count immediately.
  // Do NOT await pack settle here: a 30 s wait after setState("count") burned the
  // FlyingStart run-up (#1493 quali), and awaiting BEFORE count inflated every
  // race entry enough to kill 18 m selected shards (hud-layout / packed-1).
  // Gate requestWarm synchronously — warm menu already has packSettled; cold
  // Start Race skips program warm until the pack lands (first draws compile).
  const handoff = (loadingScreen.active() || loadingScreen.phase() === "build" || loadingScreen.phase() === "busy") && !!player;
  clearMenuScreens(); garagePre.release();
  if (handoff) RaceEntryProfile.raiseHandoff(loadingScreen);
  // Meshes HERE, not on the first countdown frame — stepped (≤ 1 heavy piece per task, apex26.carWarmSlice; 0 = one sync task).
  // game-vm pumps no timers: an endless slice there never yields (like yieldMain above).
  // A frame drawn between steps built the not-yet-warmed cars itself (census 502/503: GLX ~1 s tasks, steps <= 199 ms).
  // deferRear: the cars behind the player hand their atlas upload and caster to the lights (car-draw.js
  // drainDeferredCarWarm, one piece a countdown frame below); headless has no frames to drain them in. noLights: a flying lap or a driven JUMP IN goes green on the first countdown frame (goRolling).
  await carWarmed(() => RaceEntryProfile.spanAsync("warmCarAssets", () => warmCarAssetsAsync(() => !stale(), vmNoFramePump ? Infinity : 8, { deferRear: !headlessMode, noLights: isTimeTrial() || isQuali() || ((r) => !r.watch && r.startLap > 1)(realRace.status()) })));
  if (stale()) return false;
  RaceEntryProfile.span("debrisPrime", () => DebrisWorld.prime());
  if (drill) drill.staging = true;
  setState("count", "race-start"); StartLights.tape.arm(); countT = 0; feel.countHold = true; lightsLit = 0; raceT = launchT0 = 0; cmpAtFlag = null; feel.startHold = 0; feel.restartPending = false; paused = false; frozen = false; raceRestarting = false; skyViewOverride = null;
  RaceEntryProfile.mark("gridCountdown:end");
  if (bumpRaceIndex) quali.clearDeletedLap(player, netLobby.qualifying());
  if (typeof Assets !== "undefined" && Assets.retry && PerfGov.softwareRaster()) {
    const run = () => { try { Assets.retry(); } catch (_) { /* optional pack */ } };
    if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 120000 });
    else setTimeout(run, 0);
  }
  // TLX links programs on first draw — warm during LIGHTS only when the pack is
  // already settled (or unsupported/off), else createTextureArray owns the thread.
  // EXCEPT TLX itself (apex26.tlxWarmBeforePack, default on; "0" = the pack gate): its programs never read the pack
  // (setMaterialMaps swaps uniform values), and a skipped warm made the first present link every program at once —
  // census 491/492/502/503/505/507: one 11-13 s task, then 6-7 s for the mirror (PERF-HUNT-4 follow-up, hunt 5 A; PR #1821).
  {
    const settled = loadingScreen.packSettled || LoadingScreen.packSettled;
    const packState = (typeof Assets !== "undefined" && Assets.state) ? Assets.state() : null;
    const tlxEarly = gfx.backend === "three" && (() => { try { return localStorage.getItem("apex26.tlxWarmBeforePack") !== "0"; } catch (_) { return true; } })();
    if (!settled || settled(packState) || tlxEarly) {
      try { RaceEntryProfile.requestWarm(gfx, _warmKey === menuKey(trackIdx)); } catch (_) { /* as above */ }
    }
  }
  skids.reset();
  Particles.clear();   // no stale smoke/spray teleporting into the new session
  els.hud.hidden = false; els.lights.hidden = false; els.pausebtn.hidden = false;
  if (els.btnCam) els.btnCam.hidden = false;
  setHudUserHidden(false);   // start every race with the HUD shown (+ resets the toggle label)
  // Hidden during a session: the HUD stays clean and the two switches that
  // matter (MUSIC, SOUND EFFECTS) live in SETTINGS > MUSIC & SOUND. Turning
  // both off is silence, so the master needs no mid-race button of its own —
  // and setMusic/setSfx lift it if it is off, so it can never strand you.
  // (#soundbtn rides #overlay now — see css/overlays.css for why.)
  document.body.classList.add("in-race");
  for (const l of els.lights.children) l.classList.remove("on");
  els.lights.classList.remove("count");   // a jump-in's hand-over count (handoverCount) never outlives its race
  showTouchControls(true); updateHud(true);   // fit AFTER the dock exists: before it, no --hud-z-dock and raw-BUTTON-SIZE pedals until the next tick (tests/unit/start-race-dock-fit)
  dbgCam = null; director.reset(); replayBuf.onRaceStart(cars); // fresh race — drop free-cam and the TV director (free-look and the look-back latch: snapGameCam below); arm solo replay ring
  snapGameCam();              // frame the grid correctly on the very first render
  Input.calibrate();
  // RESUME's latch bug (see Input.clearEdges) at the menu→race seam: edges
  // mashed on the title (navOpen() false) would fire at lights-out.
  Input.clearEdges();
  if (Input.dropLatch) Input.dropLatch();
  if (soundOn) { GameAudio.setVoice(player?.team?.engine); GameAudio.setVenue(track.def); GameAudio.startEngine(); GameAudio.startMusic(trackIdx); }
  // Rain patter follows precipitation; a cleared cloud leaves a wet road.
  if (soundOn) GameAudio[wxArc.viewRainfall() > 0.01 ? "startRain" : "stopRain"]();
  holdRaceWake(); syncRotateBlocker(true);   // AFTER the audio: on a portrait phone this pauses (stops engine/rain, drops the wake), and setPaused(false) on rotate restarts them
  if (!vmNoFramePump) await yieldMain(); if (stale()) return false;
  if (gfxContextLost()) { quitToMenuAfterCtxLost(); return false; }

  // TLX: the cockpit rig's programs under the cover, whatever camera the race starts on (car-draw.js warmCockpitRig).
  if (!headlessMode && !document.hidden && player) { const nite = raceTimeOfDay === "night" || (raceTimeOfDay === "default" && track.def.night), wet = isWetRoad();
    await RaceEntryProfile.spanAsync("rigWarm", () => carDraw.warmCockpitRig(player, carPaintMat(wet ? (nite ? PAINT_WET_NIGHT : PAINT_WET_DAY) : (nite ? PAINT_DRY_NIGHT : PAINT_DRY_DAY)), _warmKey === menuKey(trackIdx) ? _warmKey : null)); }
  if (stale()) return false;
  // Warm the actual rear view at its HUD size while the grid is covered.
  // startRace's promise includes this so multiplayer cannot arm green early.
  const entryPlayer = player;
  if (!headlessMode && !document.hidden)
    await RaceEntryProfile.spanAsync("mirrorPrepare", () => mirrorPass.prepareRace());
  if (stale()) return false; warmCarStep(); feel.countHold = false; if (gfxContextLost()) { quitToMenuAfterCtxLost(); return false; }   // lights count from here
  if (player !== entryPlayer || (state !== "count" && state !== "race")) return false;
  clearRaceEntrySoften(); if (bumpRaceIndex) raceIndex++;   // committed: raceDrawRound froze this race's mistake-hash round in armReliability

  if (drill) { const go = await drill.brief(); if (stale() || player !== entryPlayer || (state !== "count" && state !== "race")) return false; if (!go) { quitToMenu(); return false; } }   // LEARN brief card: lights hold until START
  if (drill && !drill.begin()) {
    quitToMenu(); announce("COULD NOT START THE AERO DRILL", 3, "info"); return false;
  }

  if (paused && !garageBuild.online()) dropRaceWake();   // the room emptied under the rotate pause: a paused solo race may sleep (#16304)
  // A flyby timer can land this in a BACKGROUND tab, after the hide handler ran in "menu" state. Not a friend race (NetPlay starts after this returns, so arm its hidden pump), unless its room emptied during the build (#14834).
  if (document.hidden) garageBuild.starting() || netPlay.active() ? platformSession.syncNetPump() : setPaused(true, "hidden-tab");
}
const sessionEntry = SessionEntry.create();
const _seasonEntryIds = new WeakMap();
let _nextSeasonEntryId = 0, _esJson = ""; const _esA = [], _esB = [], _esDiff = (v, i) => v !== _esB[i] || (typeof v === "object" && v !== null);
function entrySettings() {
  if (season && !_seasonEntryIds.has(season)) _seasonEntryIds.set(season, ++_nextSeasonEntryId);
  const standard = daily.current()?.class === "standard" ? SessionPhys.DAILY_STANDARD : null;
  const a = _esA, pl = wxArc.plan; a.length = 0; a.push(trackIdx, flow, session, raceWeather, raceTimeOfDay, raceLaps,
    standard ? SessionPhys.standardTeamIndex() : teamIdx, standard?.driverIdx ?? driverIdx, standard?.difficulty ?? difficulty,
    raceGrid, champGrid, duelSetting(), duelLegend, raceTyreWear,
    raceReliability, raceDirtyAir, DamageHandling.isEnabled(), raceAeroMode, simSeed(),   // not raceIndex: the body bumps it, and a repeat start would read as a new request
    wxArc.changeable, pl && true, pl && pl.to, pl && pl.dur, netPlay.active(), raceSettings && raceSettings.netRoom,
    season ? _seasonEntryIds.get(season) : null, season && season.round, season && season.stage, SeasonCal.quali(), lastOutMode);
  if (!_esB.length || a.some(_esDiff)) { _esJson = JSON.stringify([...a.slice(0, 20), a[20] === true ? [a[21], a[22]] : a[20], ...a.slice(23)]); _esB.length = 0; _esB.push(...a); } return _esJson;
}
const _customTrackStarts = new WeakSet();
// Perf hunt 7: startRaceBody awaited the race-session, lighting and audio bundles one after another, and only once
// startRace's scenery prep resolved (TLX census 40838027433: `resets` 4.4 s). All three are memoised; start them together.
// LAZY_AUDIO only from the RACE tap: #1135 keeps its eval off the title, which the menu prep also serves.
function kickRaceBundles(audio) { setupCam?.prewarmExterior(); for (const p of [ensureRaceSession(), ensureLightPresets(), ensureGarageData(), lazyBundles.ensureResultsSheet(), audio && ensureAudio(),
  lazyBundles.ensureGarageSetup().then((ok) => ok && SetupTrials.mountPause(G))]) p?.catch?.(() => 0); }   // the pause comparison box mounted at boot before #13894
function endTrial(why, restarting) { setupTrialSession?.cancel(restarting); if (typeof SetupTrials !== "undefined") SetupTrials.endSession(why); }   // the trial setup leaves the car with its session (#14808)
function startRace() {
  const room = arguments[0]?.friend === true ? { grid: arguments[0].grid?.slice(), held: arguments[0].held } : null;
  pendingFinishQuit = false; titleVisit++; ttGarageDoor(false);
  if (setupTrialSession && !setupTrialSession.pending()) endTrial("Session restarted", true);   // cold RACE! tap: no sheet, no trial (#13894)
  // TopModal mirrors hidden→close via MutationObserver (next task). Sync-close
  // so #loading is not trapped under :modal for the rest of this long task.
  const rs = $("race-settings");
  if (rs) {
    rs.hidden = true;
    try { if (rs.open && typeof rs.close === "function") rs.close(); } catch (_) { /* already closed */ }
  }
  netPlay.friendRace(garageBuild.friend = !!room); garageBuild.live = arguments[0]?.live; practiceMode = !!drills?.active();   // before loadingInfo() reads it
  if (!loadingScreen.phase()) { loadingScreen.building(loadingInfo()) || loadingScreen.busy("Starting race"); }
  photoStudio?.close(false); uiExperience?.stopHome();
  // Software GL defers pack retry until after grid (#3584); hardware keeps idle prefetch here.
  if (typeof Assets !== "undefined" && Assets.retry && !PerfGov.softwareRaster()) Assets.retry();
  // Launches that bypass RACE! (Data Hub, Daily) never ran its gesture work: the gyro was never attached, and
  // quitToMenu dropped the landscape lock while the page stayed fullscreen (no fullscreenchange to re-apply it).
  if (steerMode === "tilt" && !enableTilt.asked && !Input.gyroSeen) enableTilt();
  if (document.fullscreenElement) Input.lockLandscape();
  if (daily.current()?.class === "standard") records.prepareDaily();
  const key = entrySettings(), idx = trackIdx;
  kickRaceBundles(true);
  const mp = _menuGate.prep, join = !!(mp && mp.building && mp.want === idx && mp.bkey === buildKey(idx));
  const prior = mp && mp.step ? mp.step : null;
  if (join) mp.owner = () => key === entrySettings();
  clearTimeout(flybyBuildTimer); _menuGate.generation++;
  _menuGate.join = join ? mp.step : (prior ? prior.catch(() => false) : null);
  const request = RaceEntryProfile.runSession(sessionEntry, key, () => Promise.all([ensureScenery(idx), DebrisWorld.ready()]),
    (current) => startRaceBody(current, room), () => key === entrySettings(),
    (e) => { if (e) Log.error("game", "startRace failed", e); quitToMenu(); if (e) announce(UpdateCheck.blocksLazyLoad({ quiet: true }) ? "UPDATE READY — RELOAD TO CONTINUE" : "COULD NOT LOAD CIRCUIT — CHECK CONNECTION", 3, "info"); });
  // Menu buttons fire and forget. Observe rejection on a separate branch so
  // those callers do not raise an unhandledrejection overlay; an awaiting agent
  // still receives the original rejecting promise and its original error.
  if (!_customTrackStarts.has(request)) {
    _customTrackStarts.add(request);
    request.outcome.then((r) => { if (r.kind === "committed" && sessionEntry.owns(r)) CustomTracks.afterStart(); });
  }
  request.catch((e) => Log.debug("game", "startRace rejected (handled by onFail): " + (e && e.message || e)));   // afterStart: a designer test drive's restarts go back to its point
  return request;
}

function showTouchControls(show, cooldown = false, preview = false) {
  const t = show && (preview || Input.touchDrivingControls());
  const manual = !cooldown && gearsManual(preview);
  // GAS pedal whenever throttle is manual (tilt/button); touch auto-throttle hides it
  els.btnThrottle.hidden = !(t && (cooldown || !autoThrottle(preview)));
  els.btnBrake.hidden = !t;
  const drive = !preview && player?.tyreBaseMods?.drive;
  els.btnBoost.hidden = els.btnOT.hidden = !t || cooldown || !!drive;
  // ON AUTO THE AERO BUTTON IS REMOVED, not greyed. The wing drives itself, so
  // the control has no job at all — and a dock of GROUPS can afford to drop it,
  // because the survivors just close ranks. That was not true of the old
  // absolutely-positioned stack, where hiding one button left a hole and every
  // "fix" moved a different control under the player's thumb; it is the reason
  // #pm-calib is disabled rather than hidden. Flex layout is what makes
  // removing the right answer here.
  // NO ZONES (Monaco) is deliberately NOT the same case: there the control still
  // exists, it is this CIRCUIT that cannot use it, and the struck-through
  // NO AERO ZONE chip beside a faded button says so. Removing it would silently
  // suggest the game has no such feature.
  if (els.btnAero) els.btnAero.hidden = !t || cooldown || !!drive?.fixedWing || raceAeroMode === "auto";
  els.shiftUp.hidden = !(t && manual);
  els.shiftDown.hidden = !(t && manual);
  const steerBtns = t && steerMode === "buttons";
  els.btnSteerLeft.hidden = !steerBtns;
  els.btnSteerRight.hidden = !steerBtns;
  document.body.classList.toggle("manual", manual);
  document.body.classList.toggle("steer-buttons", steerBtns);
  document.body.classList.toggle("steer-touch", t && steerMode === "touch");
  layoutDocks(steerBtns, manual);
}

// Fill the two thumb docks. This is the one thing the flex bar cannot express
// on its own: a control genuinely changes SIDE between modes (pedals are
// left-thumb in tilt AUTO, right-thumb in tilt MANUAL and in buttons) and CSS
// cannot move an element to a different parent — everything else (spacing,
// wrapping, centring) is the flex row's job.
//
// It moves GROUPS, never single buttons: a dock holding loose buttons breaks
// them apart wherever the width runs out (how a DN button once ended up above
// its own UP). A group is indivisible and carries its own shape (pedals and
// shifts are vertical pairs, steer and taps are rows), so wrapping can only
// reorder whole groups.
//
// Lists are in VISUAL left-to-right order (DOM order for a normal flex row).
// Each thumb's home is the screen edge it sits at, so what is held
// continuously goes OUTERMOST and the discretionary taps sit inboard of it.
function layoutDocks(steerBtns, manual) {
  const left = $("dock-left"), right = $("dock-right");
  if (!left || !right) return;
  const pedals = $("grp-pedals"), shifts = $("grp-shifts"),
        steer = $("grp-steer"), taps = $("grp-taps");
  const L = [], R = [];
  if (steerBtns) {
    L.push(steer);                                // arrows own the left thumb
    R.push(taps, pedals);                         // pedals stay right
  } else if (manual) {
    L.push(shifts, taps); R.push(pedals);         // tilt+manual: gears L, pedals R
  } else {
    L.push(pedals); R.push(taps);                 // auto tilt/touch: pedals left
  }
  // An empty group must not hold a gap in the dock. Hiding it is the whole
  // reason `hidden` on every child is not enough: a flex parent of hidden
  // children is still a flex item with the dock's own gap around it.
  for (const g of [pedals, shifts, steer, taps]) {
    if (!g) continue;
    g.hidden = !(L.includes(g) || R.includes(g)) ||
               ![...g.children].some((b) => !b.hidden);
  }
  for (const [dock, list] of [[left, L], [right, R]]) {
    // Append unconditionally: it both moves a group that changed side and
    // rewrites the order, so a mode switch can never leave yesterday's sequence
    // half-applied.
    for (const el of list) if (el) dock.appendChild(el);
  }
}

// GameModes.resultsSheet's builders (js/race/session-entry.js): sessions that end outside the race classification.
const endSheets = {
  // Qualifying: the player's flying lap is measured against the simulated field and becomes the grid.
  quali() {
    cars = qualiField || cars; qualiField = null;   // handed back: left set, quitToMenu's mid-quali swap later replaced the RACE's field with this one
    const myLap = player.lastLap > 0 ? player.lastLap : (player.best < Infinity ? player.best : 0);
    // Tell the other player what we set BEFORE building the sheet: their side
    // needs it to draw the same classification ours will.
    if (myLap > 0) {
      quali.clearDeletedLap(player, qualiNet.hasArmed());
      qualiNet.reportQuali(player.driverId, myLap);
    }
    // A driven session without a valid lap records NO TIME. The SIMULATE
    // button has its own path for a player who chooses a modelled time.
    const settled = myLap > 0 ? myLap : Infinity;
    qualiNet.markDone(settled);
    quali.simulate(qualiNet.driven(settled));
    if (!(myLap > 0)) reportModelQuali();   // no valid lap: the rival still needs OUR time, or their sheet waits forever
    $("quali").classList.add("q-done");   // the session is run: only TO THE GRID now
    $("q-back").textContent = "MENU";
    qualiSheet.open(quali.rows(), qualifyingStartPosition(), qualiNet.provisional());
    qualiNet.refreshQualiGate();
  },
  tt() { buildTTResults(); garageBuild.grid?.report(); ttGarageDoor(false); Screens.go("results"); },
};

function endRace(forcedOrder, quitting) { if (state !== "race" && state !== "count") return;   // one settlement per session; quitting (#7891): settled silently, no jingle, sheet or wrap-up
  Ghost.flush(); if (typeof InputGhost !== "undefined") InputGhost.flush();
  if (replayBuf.isScrubbing()) return; // scrub: no career settle / results
  GfxEscalation.resetReloadBudget();   // off-race: write a pending lap-record ghost now (js/car/ghost.js)
  PerfGov.cleanRace(); if (paused) { photoStudio?.close(false); closeLightTuner(false); closeCamTuner(false); flybyPanel.closeFlyby(false); exitPhotoMode(); platformSession.closeTool() && platformSession.closeTool(); closeSettings(); }   // twice: the garage tuner's first DONE only stops a running preview (#14834). Clean finish: disarm + pay a crash strike down; a (net) flag under the pause gets RESUME's tool teardown, before the weather is judged
  // raceCtl.update's own not-in-race reset is unreachable (update() only calls
  // it in state "race"), so without this a flying flag survives into results
  // for anything reading raceCtl.info()/level between races.
  const suspended = raceCtl.level === FLAG.RED && !cars.some((c) => c.finished && (redOrder.get(c) || c).lap > lapsTarget), back = suspended ? RaceControl.countback(cars, redOrder) : null;   // B5.14.2's result, read before the reset below; a red out before the flag, never resumed: B6.3.6's 30 s, not a DSQ
  // Judged on the weather AT THE FLAG: holdWeather() / endSession() below puts the starting weather back, and a MIXED race that
  // turned wet then disqualified every car on one slick for "one dry compound" (B6.3.6 is off in a wet race).
  const cmpApplies = cmpAtFlag !== null ? cmpAtFlag : pits.twoCompoundApplies();
  // A ceremony follows: the race's sky and rain stay for it, back at showWeather() below.
  const wxHeld = !quitting && RaceCeremony.holdWeather?.(G, { duel: duelOn(), watch: realRace.isWatch() });
  Scopes.exit("race", { why: "finish" }); if (!wxHeld) wxArc.endSession();   // raceCtl + takeovers (#7077 K7); debris stands at the flag; an arc that outlives the race would override the next race's weather
  // Close every car's open stint so the results strip has an end lap. Done here
  // rather than in the sheet: a retired car stopped laps ago and its last stint
  // must end where the CAR did, not where the leader is when the flag falls. Owner penalties first (#10267): a silent friend's crossing is filed there.
  netPlay.adoptOwnerPenalties(cars); cars.forEach((c) => { if (c.finished && c.tyreLog && c.stintsAtFlag > 0) c.tyreLog = c.tyreLog.slice(0, c.stintsAtFlag); tyres.closeStints(c); });   // a cooldown fit is no stint (#8147)
  // The flag can fall while the player is PAUSED — a networked guest is ended
  // by the host's RESULT, not by their own input. Leaving `paused` set stranded
  // the pause dialog on top of the results with a RESUME that resolves to
  // nothing, because resuming is only reachable from state "race".
  paused = false; Screens.go("pausemenu", true);
  if (typeof RetiredCard !== "undefined") RetiredCard.hide();
  Droplets.clear(); if (typeof VisualShiftCues !== "undefined") VisualShiftCues.clear();   // visor glints never linger over the results/menu (audit4 I1 R1); a latched shift cue hangs off document.body (#14962)
  setState("results", isQuali() ? "quali-end" : forcedOrder ? "forced-order" : "flag");
  document.body.classList.remove("in-race");
  dropRaceWake();
  els.pausebtn.hidden = true;
  if (els.btnCam) els.btnCam.hidden = true;
  showTouchControls(false);
  GameAudio.stopEngine(); GameAudio.setSkid(0);
  GameAudio.stopMusic();   // the race loop must not play under the results sheet
  // quitToMenu hides the rain field; endRace must too — otherwise it keeps
  // drawing into every frame behind the results sheet (audio alone stopped).
  // Particles.rainActive() is the seed gate, not the audio flag. Held for a ceremony, RaceCeremony's endWeather() does both.
  if (!wxHeld) { GameAudio.stopRain(); Particles.rainShow(false); }
  if (soundOn && !quitting) GameAudio.finish();
  if (GameModes.resultsSheet(G, endSheets)) return;   // qualifying / time trial end in their own sheet (GameModes results hooks, #9562 m3)
  careerSettlement = null;   // whatever the last career round paid is not this race's news
  // The only human RETIRED and the race ended early (RaceControl.finishDelay
  // counts a retired human as done). An AI whose drawn failure it had already
  // PASSED (checkRetirements' own test) retires now; one that never reached its
  // dnfAt stays a runner. Solo only: a networked field is the host's classification.
  if (!netPlay.active() && !cars.some((c) => c.human && c.finished)) {
    for (const c of cars) {
      if (c.human || RaceControl.isOut(c) || c.dnfAt == null || !dnfDue(c)) continue;
      CarFields.retire(c, c.dnfWhy || "mechanical");
    }
  }
  // classification: finished by time(+penalty), still running by progress, and
  // RETIREMENTS below both — ordered among themselves by how far they got, which
  // is the only thing that separates two cars that never saw the flag.
  // TWO DRY COMPOUNDS (FIA 2026 SR B6.3.6), every car: a finished Grand Prix the
  // rule covers (PitLane.twoCompoundApplies — the AI planner's own test; its session
  // half is SessionKind.compoundRule). Not in a room, even one the friends have left (netPlay.friendRace).
  const cmpOn = (suspended || cars.some((c) => c.finished && !c.retired)) && cmpApplies;
  // A real race classifies its own field (RealRace classify: the published markers, the rule on a driven human car).
  const dsq = (realRace.status().classify || SportingRegs.applyCompoundRule)(cars, { applies: cmpOn, suspended });
  for (const c of dsq) Log.info("game", "DSQ car=" + c.code + " why=" + c.dsq);   // B6.3.6: a suspended race pays +30 s instead, carried in c.penalty
  const fin = cars.filter((c) => c.finished && !c.retired && !c.dsq).sort(RaceControl.finishOrder);   // laps, then the clock
  // A running car's time penalty is served on the road: its seconds, at the
  // race's average speed, come off its progress (RaceControl.runOrder).
  const run = cars.filter((c) => !c.finished && !c.retired && !c.dsq);
  const leadProg = Math.max(0, ...fin.concat(run).map((c) => c.prog || 0));
  run.sort(RaceControl.runOrder(Math.max(0.25 * vTop(), leadProg / Math.max(1, raceT))));
  const out = cars.filter((c) => c.retired).sort((a, b) => b.prog - a.prog);
  // LAPS FIRST, then the 90 % line for every car, running or retired (RaceControl.classify).
  // THE CLASSIFICATION IS THE HOST'S — NetPlay's netOrder (js/net/netplay.js).
  const order = netPlay.netOrder(forcedOrder || RaceControl.classify(cars, fin, run, out, back).concat(dsq));   // DSQ: last, no points
  order.forEach((c, i) => { c.finPos = i + 1; });
  Log.info("game", "Race finished track=" + (track && track.def.id) + " session=" + session + " laps=" + lapsTarget + " pos=" + (player ? player.finPos : "-") + " time=" + (player && player.finished ? (+player.finishT).toFixed(3) : "-") + " pen=" + ((player && player.penalty) || 0) + "s" + (player && player.dsq ? " dsq=" + player.dsq : "") + " retired=" + out.length + " dsqs=" + dsq.length + (suspended ? " suspended" : ""));
  // Read BEFORE award() advances the stage, or the sprint is wrapped up as the Grand Prix. Counts a real (Data Hub) Sprint too.
  const wasSprint = SessionKind.read(G).sprint; let unsaved = null;   // a standalone season's refused save: the sheet says NOT SAVED
  if (isChampionship()) {
    // A standalone season may sprint before the Grand Prix. A career scores
    // through its save owner, which checks the active slot revision before the
    // aliased championship is changed and settles its economy in the same call.
    // The fastest lap among the cars still in the race — finished OR running
    // at the flag (a retired car's quick lap is not the race's, as the
    // announcer and badges read it). award() pays the 2019–2024 point only
    // inside the top ten, and only when the season format asks for it.
    let fastest = null, fastestT = Infinity;
    for (const c of cars) if (!c.retired && !c.dsq && c.best < fastestT) { fastestT = c.best; fastest = c.driverId; }
    const careerScoring = isCareer();
    const scored = careerScoring
      ? Career.scoreRound(order, player, fastest, RaceControl.shortRun(cars, lapsTarget))
      : SeasonCal.award(season, order, fastest, RaceControl.shortRun(cars, lapsTarget));   // no flag: the shortened-race scale
    const settles = careerScoring ? !!scored : scored === "race";
    // award() deletes season.qualiOrder when the round scores; the IN-MEMORY
    // classification is that same weekend and goes with it. Left behind, it keeps
    // qualiResults() truthy for the rest of the championship, so every later
    // grid would come off round 1's times.
    if (settles) quali.clear();
    else if (scored === "sprint") quali.clear();   // SPRINT QUALIFYING is spent too: the GP qualifies again (B2.2.1)
    // The career owner persists points and settlement together; the standalone
    // season saves its sprint stage or completed round here.
    if (careerScoring) careerSettlement = scored;
    else { const s = SeasonCal.save(season); if (!s.ok && s.reason !== "unknown circuit") unsaved = { reason: s.reason, scored }; }   // the sprint's points AND its stage, one guarded write. unknown circuit: SESSION ONLY below; scored is null when award() refused too
  }
  // A one-off GP's driven quali order stays persisted (quali-persist contract);
  // quali's qualiTrack + qualiMode stamps refuse it on another circuit or mode.
  dbgCam = null;
  buildResults(order, { sprint: wasSprint, duel: duelOn(), runBack: offerRunBack, unsaved });   // endRace's own read: lastLeg() is stale after a season save conflict
  // Lossy standalone seasons refuse SeasonCal.save before store.write, so the
  // NOT SAVING banner never fires. Name the session-only result on the sheet.
  if (isChampionship() && !isCareer() && SeasonCal.saveStatus().reason === "unknown circuit") {
    announce("SESSION ONLY — THIS RESULT HAS NOT BEEN SAVED", 4, "info");
    if (els.resultsTable) {
      const unsaved = document.createElement("div");
      unsaved.id = "res-settle-unsaved";
      unsaved.textContent = "SESSION ONLY — this result has not been saved to this device.";
      els.resultsTable.appendChild(unsaved);
    }
  }
  if (!quitting && !isPractice()) garageBuild.grid?.finish(order, track.def);
  if (!quitting && !RaceCeremony.afterClassify(G, order, { sprint: wasSprint, duel: duelOn(), watch: realRace.isWatch() })) resultsCam.onFlag();
  setupCam.noteResult(order, { sprint: wasSprint, duel: duelOn(), watch: realRace.isWatch() });   // AFTER THE RACE: the next garage visit brings the car home
  if (!quitting) announcer.wrapUp(order, Object.assign(loadingInfo(), { sprint: wasSprint }));   // js/audio/announcer.js — the broadcaster's read over the results
  if (wxHeld) RaceCeremony.showWeather(G);
}

let /** @type {ReturnType<typeof LightStore.create> | null} */ ltStore = null;   // LightStore.create(G), assigned once G exists (below)

// ── The shared ctx façade over game.js closure state ─────────────────────────
// Modules can't reach the closure `let`s, so game.js hands them ONE object of
// live getters/setters + helpers; add a getter here, never pass state ad hoc.
// CLOSED (#5982): a typo'd new name throws. Not seal: select-screen.js
// re-defines startRace/state in place.
let /** @type {ReturnType<typeof RaceSettings.create> | null} */ raceSettings = null, /** @type {ReturnType<typeof CustomTeam.create> | null} */ customTeam = null, /** @type {ReturnType<typeof TitleMenu.create> | null} */ titleMenu = null, /** @type {ReturnType<typeof UiExperience.create> | null} */ uiExperience = null, /** @type {ReturnType<typeof PhotoStudio.create> | null} */ photoStudio = null;

const G = {
  $, els,
  fmtTime: (t) => fmtTime(t),
  // The DASH number for a real ground speed — km/h on the pace-5 scale, so the
  // HUD/LCD span the same range at every OVERALL SPEED setting. Debug hooks
  // deliberately keep reporting raw m/s; see vTop/vStd.
  dashKph: (v) => dashKph(v),
  ttBoard, teamById: Teams.byId, cssCol: (c) => cssCol(c),
  get state() { return state; },
  get track() { return track; },
  get cars() { return cars; },
  get player() { return player; },
  get flyingStart() { return flyingStart; },   // js/race/flying-start.js — __apex.go() hands the wheel back at once
  get season() { return season; }, set season(v) { season = v; },
  // flow/session are the authority; seasonMode/timeTrial are DERIVED views kept so
  // the __apex.info() contract and every module that reads them are unchanged.
  // __apex.race()/tt() write the legacy names to mean "leave whatever mode this is",
  // which is exactly what the setters below do.
  get flow() { return flow; }, set flow(v) { setFlow(v); },
  get session() { return session; }, set session(v) { session = v; },
  // The career SAVE lives in js/career/career.js, which owns it outright — this is a
  // read-through so there is exactly one copy, never a stale mirror in a closure.
  get career() { return Career.data(); },
  get careerSettlement() { return careerSettlement; },
  openCareer: (...a) => openCareer(...a),
  openCareerSlots: (...a) => openCareerSlots(...a),
  // "session": the caller starts at once (js/ui/first-lap.js, CONTINUE), so the sheet it skips stages laps and weather here.
  openTimeTrialPicker: (request) => { openTimeTrial(request.kind === "daily", request); if (request.kind === "session") raceSettings.stageDraft(); },
  closeSettings: () => closeSettings(),
  get seasonMode() { return isChampionship(); },
  set seasonMode(v) { setFlow(v ? "season" : "gp"); },
  get ttNewRecord() { return lapRec.ttNewRecord; }, set ttNewRecord(v) { lapRec.ttNewRecord = v; },
  get ttSessionTs() { return lapRec.ttSessionTs; },
  get records() { return records; },
  get coach() { return coach; },
  get realRace() { return realRace; },
  get setupTrialSession() { return setupTrialSession; },
  setupTrialContext: () => setupTrialSession.context(),
  setupTrialCancel: () => { if (setupTrialSession && (setupTrialSession.pending() || setupTrialSession.active())) quitToMenu(); },
  openCoachDetails: () => { openSettings(); settingsNav.show("driving", true); },
  get radio() { return radioVoice; },   // js/audio/radio-voice.js — AudioPanel drives its toggle and volume
  get announcer() { return announcer; },   // js/audio/announcer.js — AudioPanel drives its switch and voice
  get raceRadio() { return raceRadio; },   // js/race/race-radio.js — AudioPanel drives chatter + commentary
  recordControls: () => SessionPhys.controls({ autoThrottle: autoThrottle(), gearsManual: gearsManual(), steerMode, aero: raceAeroMode }),
  get ttRecord() { return lapRec.ttRecord; }, set ttRecord(v) { lapRec.ttRecord = v; },
  get timeTrial() { return isTimeTrial(); },
  set timeTrial(v) { session = v ? "tt" : "race"; },
  // DERIVED, like timeTrial: a Time Trial is always practice, and any other
  // session becomes practice once the player arms it. The setter never turns
  // a Time Trial OFF — there is no scored state for it to return to.
  get practice() { return isPractice(); },
  set practice(v) { practiceMode = !!v; },
  get duel() { return duelMode; }, set duel(v) { duelMode = !!v; },
  get lastOut() { return lastOutMode; }, set lastOut(v) { lastOutMode = !!v; },   // the LAST OUT race SETTING, sticky like duel
  get duelLegend() { return duelLegend; }, set duelLegend(v) { duelLegend = v || ""; },
  get lapsTarget() { return lapsTarget; },
  // RELIABILITY: the race setting, the shared arming path (so a simulated career
  // round draws its retirements exactly as a driven race does), and the manual
  // retire the debug hook exposes.
  get raceReliability() { return raceReliability; },
  set raceReliability(v) {
    if (!Reliability.isLevel(v)) return;
    raceReliability = v; store.set("reliability", v);
  },
  armReliability: (field) => armReliability(field || cars),
  // DAMAGE: HANDLING (#1578): the opt-in; a VS FRIEND room rule (#3971, LobbySettings RULES).
  get raceDamage() { return DamageHandling.isEnabled(); },
  set raceDamage(v) { DamageHandling.setEnabled(v === true); store.set("damageHandling", v === true); },
  // TYRE WEAR: the race setting and the live model (js/physics/tyre-model.js).
  get raceTyreWear() { return raceTyreWear; },
  set raceTyreWear(v) {
    if (!TyreModel.isLevel(v)) return;
    raceTyreWear = v; store.set("tyreWear", v);
    // Keep the live model in step, exactly as gridUp() sets it. Without this the
    // model kept the PREVIOUS race's level until the next grid, and the STRATEGY
    // stint bar on the race-settings sheet — which reads planLaps() — planned
    // against it: on a fresh boot (model "off") a full-length GP at REAL wear
    // previewed "NO STOP".
    tyres.setLevel(isTimeTrial() ? "off" : v);
  },
  // DIRTY AIR: wake downforce loss (PhysicsConsts.DirtyAir). Classic is
  // the safe default for characterization traces; CFD is the SAE-shaped model.
  get raceDirtyAir() { return raceDirtyAir; },
  set raceDirtyAir(v) {
    if (!PhysicsConsts.DirtyAir.isLevel(v)) return;
    raceDirtyAir = v; store.set("dirtyAir", v);
  },
  get tyres() { return tyres; },
  get pits() { return pits; },
  get feel() { return feel; },
  pitCrewDrawn: () => _pitCrewDrawn(),
  retireCar: (c, reason) => retireCar(c, reason),
  get ranked() { return ranked; },
  get sectorLast() { return lapRec.sectorLast; },
  // Setting the seed also rewinds the stream, so seeding then rebuilding the
  // grid reproduces a scenario exactly. See simSeed. (simRnd itself is NOT
  // exported: the physics stream stays private to this file — every module
  // that could draw from it documents that it deliberately must not.)
  get seed() { return simSeed(); }, set seed(v) { simSeed(v); dropDerivedPlan(); },
  simSeed,
  // The race counter the reliability and weather draws hash on. A BARE
  // passthrough on purpose (unlike `seed`, whose setter rewinds the stream):
  // in VS FRIEND the host publishes it pre-increment and both peers then
  // increment in startRace, so the draws agree — js/net/lobby.js publishSettings.
  get raceRound() { return raceIndex; }, set raceRound(v) { raceIndex = Math.max(0, v | 0); dropDerivedPlan(); },
  get DRIFT() { return driveTune.DRIFT; }, set DRIFT(v) { driveTune.DRIFT = v; },
  get FRONT_GRIP() { return driveTune.FRONT_GRIP; }, set FRONT_GRIP(v) { driveTune.FRONT_GRIP = v; },
  // Cameras normalise speed against an injected vmax, so re-inject on every pace
  // change — otherwise the FOV/shake speed feel would stay pinned to pace 5.
  get PACE() { return driveTune.PACE; }, set PACE(v) { driveTune.ownPace = v; driveTune.PACE = driveTune.roomPace || v; GameCams.init({ vmax: vTop() }); },
  get PLAYER_GRIP() { return driveTune.PLAYER_GRIP; }, set PLAYER_GRIP(v) { driveTune.PLAYER_GRIP = v; },
  get ROAD_FOLLOW() { return driveTune.ROAD_FOLLOW; }, set ROAD_FOLLOW(v) { if (Number.isFinite(v) && v >= 0) driveTune.ROAD_FOLLOW = v; },
  get STEER_EXPO() { return driveTune.STEER_EXPO; }, set STEER_EXPO(v) { driveTune.STEER_EXPO = v; },
  get STEER_MAX_SLIP() { return driveTune.STEER_MAX_SLIP; }, set STEER_MAX_SLIP(v) { driveTune.STEER_MAX_SLIP = v; },
  get STEER_SPEED_REF() { return driveTune.STEER_SPEED_REF; }, set STEER_SPEED_REF(v) { driveTune.STEER_SPEED_REF = v; },
  get WHEELBASE() { return driveTune.WHEELBASE; }, set WHEELBASE(v) { driveTune.WHEELBASE = v; },
  get YAW_DAMP() { return driveTune.YAW_DAMP; }, set YAW_DAMP(v) { driveTune.YAW_DAMP = v; },
  get YAW_INERTIA() { return driveTune.YAW_INERTIA; }, set YAW_INERTIA(v) { driveTune.YAW_INERTIA = v; },
  get raceLineAssist() { return raceLineAssist; }, set raceLineAssist(v) { if (Number.isFinite(v)) raceLineAssist = v; },   // negative is PUSH; NaN would switch the assist on (#10444)
  get _lastFloodEmit() { return _lastFloodEmit; }, set _lastFloodEmit(v) { _lastFloodEmit = v; },
  get _studioRig() { return _studioRig; }, set _studioRig(v) { _studioRig = v; },
  get _s8Stamp() { return _s8Stamp; },
  set _s8Stamp(v) { _s8Stamp = v == null ? null : (v | 0); },   // PERF-HUNT-2 S8 once-per-frame
  get _testInput() { return _testInput; }, set _testInput(v) { _testInput = v; },
  get builtTrackNight() { return builtTrackNight; }, set builtTrackNight(v) { builtTrackNight = v; },
  get camEye() { return camEye; }, set camEye(v) { camEye = v; },
  get camFov() { return camFov; }, set camFov(v) { camFov = v; },
  get camMode() { return camMode; }, set camMode(v) { camMode = v; },
  get camCutT() { return camCutT; }, set camCutT(v) { camCutT = v; },   // for js/camera/mode-switch.js
  hudPrefs,   // the four HUD choices (js/ui/hud.js createPrefs); a write coerces, stores and repaints
  get camRoll() { return feel.camRoll; }, set camRoll(v) { feel.camRoll = v; },
  get camTgt() { return camTgt; }, set camTgt(v) { camTgt = v; },
  get dbgCam() { return dbgCam; }, set dbgCam(v) { dbgCam = v; },
  get frame() { return frame; }, set frame(v) { frame = v; },
  get frameSky() { return frameSky; }, set frameSky(v) { frameSky = v; },
  get frozen() { return frozen; },
  get headlessMode() { return headlessMode; }, set headlessMode(v) { headlessMode = v; },
  get hideMeshes() { return hideMeshes; }, set hideMeshes(v) { hideMeshes = v; },
  get paused() { return paused; },
  get raceLaps() { return raceLaps; }, set raceLaps(v) { raceLaps = v; dropDerivedPlan(); },
  get raceT() { return raceT; }, set raceT(v) { raceT = v; if (launchT0 > v) launchT0 = v; },   // a clock put back takes the green with it: launch time is never negative (#16220)
  get resultT() { return resultT; }, set resultT(v) { resultT = v; },
  // The RENDER clock (sky/cloud drift, FLAG cloth wave). It accumulates real
  // frame dt, so its value depends on how many frames happened to render — which
  // makes any pixel comparison across runs non-deterministic. Exposed so a
  // visual-regression capture can pin it; see __apex.renderClock().
  get skyT() { return _skyT; }, set skyT(v) { _skyT = v; },
  get skyHold() { return _skyHold; }, set skyHold(v) { _skyHold = !!v; },
  get raceTimeOfDay() { return raceTimeOfDay; }, set raceTimeOfDay(v) { raceTimeOfDay = v; },
  // The FLYBY SHOT EDITOR's saved list, or null for the shipped sequence.
  // Read-only here: flybyPanel writes it, reloadFlybyShots() reads it back.
  get flybyShots() { return flybyShots; },
  get lens() { return _lens; },
  get raceWeather() { return raceWeather; }, set raceWeather(v) { setRaceWeather(v); },
  get sectorBests() { return lapRec.sectorBests; }, set sectorBests(v) { lapRec.sectorBests = v; },
  get fieldSectorBests() { return lapRec.fieldSectorBests; },
  get sectorIdx() { return lapRec.sectorIdx; }, set sectorIdx(v) { lapRec.sectorIdx = v; },
  get sectorStartT() { return lapRec.sectorStartT; }, set sectorStartT(v) { lapRec.sectorStartT = v; },
  get skyViewOverride() { return skyViewOverride; },
  get trackIdx() { return trackIdx; }, set trackIdx(v) { trackIdx = v; dropDerivedPlan(); },
  get ttLaps() { return lapRec.ttLaps; }, set ttLaps(v) { lapRec.ttLaps = v; },
  get weatherArc() { return wxArc.arc; }, set weatherArc(v) { wxArc.arc = v; },
  // Mutable state consumed by js/lighting/atmosphere.js.
  get _cloudBase() { return _cloudBase; }, set _cloudBase(v) { _cloudBase = v; },
  get _ltBase() { return stormFx._ltBase; }, set _ltBase(v) { stormFx._ltBase = v; },
  get _ltFlash() { return stormFx._ltFlash; }, set _ltFlash(v) { stormFx._ltFlash = v; },
  get _ltNextT() { return stormFx._ltNextT; }, set _ltNextT(v) { stormFx._ltNextT = v; },
  // Mutable state consumed by js/garage/setup-sheet.js.
  get livDraftOverride() { return customLiv.livDraftOverride; }, set livDraftOverride(v) { customLiv.livDraftOverride = v; },
  // The setup-garage camera (js/garage/setup-camera.js) as ONE member: its orbit state
  // (az/el/dist/spin/pan/aeroX/xOn/effDist/effFit/effPanel), meshKey and controls.
  get setupCam() { return setupCam; },
  get setupPreviewOn() { return setupPreviewOn; }, set setupPreviewOn(v) { setupPreviewOn = v; },
  get raceAeroMode() { return raceAeroMode; },
  // Repaint the pause-menu button too: __apex.aeroMode() and the button are two
  // doors onto one value, and a stale label is a lie about the car's behaviour.
  set raceAeroMode(v) { raceAeroMode = v; store.set("aeroMode", v); refreshAeroBtn(); },
  get aeroZones() { return aeroZ ? aeroZ.zones : []; },
  aeroZoneAt: (s) => aeroZ.at(s),
  aeroZoneAhead: (s) => aeroZ.ahead(s),
  get soundOn() { return soundOn; }, set soundOn(v) { soundOn = v; },
  // A preset that bundles assists (ROOKIE) may set keys game.js owns —
  // autoThrottle among them — so it calls this to re-read them and repaint.
  onAssistBundle() {
    autoThrottleOpt = store.get("autoThrottle", autoThrottleOpt);
    throttleLatchOpt = store.get("throttleLatch", throttleLatchOpt);
    Input.setThrottleLatch(throttleLatchOpt);
    paintThrottleMode();
    refreshGearsBtn();
    if (inSession()) showTouchControls(true);
    if (autoThrottleOpt) announce("ROOKIE — the car brakes, steers and accelerates with you. Turn it down in SETTINGS as you get quicker.", 4, "coach");
  },
  get musicEnabled() { return musicEnabled; }, set musicEnabled(v) { musicEnabled = v; },
  get unlimitedBudget() { return unlimitedBudget; }, set unlimitedBudget(v) { unlimitedBudget = v; },
  get teamIdx() { return teamIdx; }, set teamIdx(v) { teamIdx = v; clampDriverIdx(); },
  // Stable helpers consumed by js/garage/setup-sheet.js.
  getTeamParts, saveTeamParts, recomputePlayerMods, getLiveryId, getLiveries,
  invalidateDecalTextures: (id) => carDraw.invalidateDecalTextures(id),   // const from CarDraw.create(G) below — defer
  // Drop every procedural body/wheel GPU cache (CarDraw). Specs that hook
  // Car3D.build call this via __apex.clearCarMeshCaches so a warm sharedTest
  // worker rebuilds through the probe.
  invalidateFactoryMeshCaches: () => carDraw.invalidateFactoryMeshCaches(),
  armConfirm,
  // Mutable state + helpers consumed by js/ui/select-screen.js.
  get driverIdx() { return driverIdx; }, set driverIdx(v) { setDriverIdxAt(v); },
  get difficulty() { return difficulty; }, set difficulty(v) { difficulty = v; },
  get rivalEnergyIntel() { return rivalEnergyIntel; },
  set rivalEnergyIntel(v) {
    const m = typeof HudRelEnergy !== "undefined" ? HudRelEnergy.cleanMode(v) : (v === "off" || v === "exact" ? v : "coarse");
    rivalEnergyIntel = m; store.set("rivalEnergyIntel", m);
  },
  get aiPace() { return AiBand.mode(); },
  set aiPace(v) { store.set("aiPace", AiBand.setMode(v)); },
  store, tickUi, scheduleFlybyTrack,
  ensureCircuit: (idx) => ensureCircuit(idx),
  // Same deferred-arrow trick for the garage <-> select plumbing: js/garage/setup-sheet.js is
  // created before js/ui/select-screen.js, and openGarage is declared further down this file,
  // so none of these can be referenced directly at create time.
  buildSetup: (...a) => buildSetup(...a),
  openGarage: (...a) => openGarage(...a),
  // Career plumbing — same deferred-arrow reason as the block above.
  openRaceSettings: (...a) => raceSettings.openRaceSettings(...a),
  // SEASON SETUP: js/ui/select-screen.js draws the button, season-ui.js owns the screen, and
  // both need the OTHER one's entry point — hence the pair.
  openSeasonSetup: () => seasonUi.open(),
  buildSelect: (...a) => buildSelect(...a),
  updateTrackPreview: (...a) => updateTrackPreview(...a),
  // Read-only qualifying model for the CURRENT track (__apex.qualiSim).
  qualiSim: (playerTime) => quali.preview(playerTime || 0),
  // Memory only, exactly as quitToMenu's — for a screen that hand-rolls its own
  // return to the title (CareerUI's cr-back) and must not leak a weekend on.
  qualiClear: () => quali.clear(),
  refreshCareerButton: (...a) => refreshCareerButton(...a),
  // The R&D gate for the garage LISTING: the option ids the team on screen may fit,
  // or null. Career.owned() answers "career rules apply AND this is the career
  // team" by itself, so outside a career this is a no-op the garage can ignore.
  // Read per rebuild rather than held, so a part researched mid-session shows up.
  careerOwned: () => Career.owned(Teams.LIST[teamIdx] && Teams.LIST[teamIdx].id),
  // The live profile object owned by js/lighting/profiles.js — js/lighting/tuner-panel.js
  // deletes a key out of it for the tuner's RESET and merges it for COPY VALUES.
  get _ltStore() { return ltStore.profiles; }, set _ltStore(v) { ltStore.profiles = v; },
  get envProbeOff() { return _envProbeOff; },
  get perChunkOff() { return _perChunkOff; },
  applyResMode: (...a) => applyResMode(...a),   // const from UiScale.create(G) below — defer
  ltKey: (...a) => ltKey(...a),
  // (setLightTune is a hoisted function, exposed as a plain shorthand below.)
  exitPhotoMode: (...a) => exitPhotoMode(...a),
  openWatchPhoto: (trigger) => openExperiencePhoto("watch", trigger),   // const initialised below — defer
  // Stable helpers consumed by js/lighting/atmosphere.js.
  clamp: (v, a, b) => clamp(v, a, b),
  satAdjust: (rgb, amt) => satAdjust(rgb, amt),
  viewRainfall: () => wxArc ? wxArc.viewRainfall() : 0,
  get wxArc() { return wxArc; },
  isFloodActiveSession: () => isFloodActiveSession(),
  _nightAmbientBand: () => _nightAmbientBand(),
  applyLightTune: (fromApplyRace, opts) => applyLightTune(fromApplyRace, opts),
  // Stable bindings consumed by js/agent/apex.js (functions hoist; consts are
  // initialised before ApexApi.create(G) runs at the end of boot).
  smp, smp2, canvas,
  get gfx() { return gfx; },
  // world←(s,x) for the incident sim's guarded handover writeback (js/physics/incident-sim.js);
  // its inverse trackFrom reaches the sim through IncidentSim.create deps.
  worldFromTrack: (s, x, out) => worldFromTrack(s, x, out || smp2),   // `out` (a Tracks.sample record) keeps the sample at s
  GAME_LAPS, TT_LAPS, LONG_GRIP,
  raceProfile,   // the race-entry stopwatch (startRace), read by __apex.raceProfile()
  // The friction-circle constants, for js/race/quali-model.js: it runs a quasi-steady
  // lap simulation off the SAME numbers the driving model uses, so a simulated
  // qualifying time and a driven one are on one scale by construction.
  // LAT_MAX and BRAKE are absolute in the driving model (cornering grip and
  // braking do not scale with pace — only acceleration and top speed do), so
  // they pass through as constants; acceleration goes through aTop().
  LAT_MAX, BRAKE,   // ACCEL is deliberately NOT here — reading it was the bug aTop() fixed
  vTop: () => vTop(),
  aTop: () => aTop(), pace,   // pace: PaceMath's vStd/aStd/vScale/k (#7129): read these, never re-derive vTop()/VMAX
  applyRaceSettings: (blendS) => applyRaceSettings(blendS),   // const initialised below — defer; blendS: see Atmosphere
  announce, applyCaution, camVantage, camPoseOf, endRace, gridUp, gripMult, trackWetness, isErsDeploying, cautionInfo, cautionLevel,
  aeroDfMult, xVmaxGain, xDfLoss, drainFor, regenFor, otTimeFor,
  setCautionEnabled, otEnabled,
  get netPlay() { return netPlay; },
  get netStart() { return netStart; }, set netStart(v) { netStart = v; },
  // DECLARED, not an expando. js/net/netplay.js and js/agent/apex.js write
  // G.netNow at four sites and read it at three, and it appeared NOWHERE in
  // this file — it existed only because JS lets you add a property to an
  // object. That is the countT shape all over again, and the whole premise of
  // this facade is that its members are declared in one place. It is also what
  // would make an Object.seal(G) throw rather than no-op, since every writer is
  // a strict-mode IIFE. A session's clock, not the page's: netplay nulls it
  // between sessions so a stale value cannot date a fresh session's deadlines.
  // A backwards tick-clock step (NetPlay's rebaseTickClock, the write right after it) moves the shared-green
  // anchor with netStart.at and every other stamp: a fixed base lost the gap from the wall-clock catch-up (#10206 m7).
  get netNow() { return netNow; }, set netNow(v) { if (netGreen && v != null && netNow != null && v < netNow) netGreen.base += v - netNow; netNow = v; },
  // The countdown clock and how many lamps are lit. netStartArm has always
  // written G.countT and, with no accessor here, it has always gone nowhere —
  // an expando on the façade that nothing reads. Invisible until now only
  // because the netStart branch overwrites countT every frame; a test asking
  // for the UNARMED hold gets no such rescue. lightsLit is worse: go()/reset()
  // clear the lamp DOM and leave the counter at 5, which silently disarms any
  // "did every lamp light?" assertion made after them.
  get countT() { return countT; }, set countT(v) { countT = v; },
  get lightsLit() { return lightsLit; }, set lightsLit(v) { lightsLit = v; },
  get netLobby() { return netLobby; },
  loadCarModel: (url) => carDraw.loadCarModel(url),   // const from CarDraw.create(G) below — defer
  loadTrack: (idx, defer) => (defer ? rebuildWorldDeferred() : loadTrack(idx)),   // defer: weather-arc's setTimeOfDay(tod, { defer }) (#6896)
  persistLightTune, copyLightTune, restoreLightTune,
  refreshLightTunePanel: (...a) => refreshLightTunePanel(...a),   // const initialised below — defer
  setCamMode: (...a) => setCamMode(...a),   // const from CamModes.create(G) below — defer
  rescuePlayer, setLightTune, snapGameCam,
  // Live weather + time of day (js/race/weather-arc.js) — deferred, wxArc is created below.
  setWeatherLive: (w) => wxArc.setWeatherLive(w),
  setTimeOfDay: (tod, opt) => wxArc.setTimeOfDay(tod, opt),
  weather: (w) => wxArc.weather(w),
  loadingInfo,                          // what the loading card describes — the flyby editor previews it
  menuPrep,                             // the menu's race prep, read-only (__apex.menuPrep)
  get loadingScreen() { return loadingScreen; },   // js/ui/loading-screen.js — the editor drives the card's geometry
  setCarRole, modsFor,                  // multiplayer seam — see setCarRole
  wireId,                               // stable cross-peer car identity
  followCar: (c) => { cars.forEach((o) => setCarRole(o, false, o === c)); player = c; if (RealRace.isWatch()) carDraw.setPlayerParts(Parts.getVisualTiers(getTeamParts(c.team.id), c.team), partsVisualKey(c.team.id)); },   // a replay: the camera, HUD and audio move to this car; nobody drives (js/race/real-replay.js)
  setPip: (c, m) => mirrorPass.setSubject(c, m),   // the broadcast PiP's car and shot (js/race/broadcast.js → js/render/shared/mirror-pass.js)
  goRolling: () => { if (state !== "count") return false; GfxEscalation.resetReloadBudget(); setState("race", "rolling-start"); launchT0 = raceT; els.lights.hidden = true; for (const l of els.lights.children) l.classList.remove("on"); lightsLit = COUNTDOWN_S; cars.forEach((c) => { c.launchOn = false; }); return true; },   // a mid-race jump-in: green at once, no gantry, no launch model — the field is already at speed (js/race/real-race.js)
  // …and its hand-over counts on the gantry's plate (4, 3, 2, 1, GO; null clears): a big number where the lights are, not a queued radio card.
  handoverCount: (v) => { const on = v != null; els.lights.classList.toggle("count", on); if (on) els.lights.dataset.count = String(v); else delete els.lights.dataset.count; els.lights.hidden = !on; },
  setScale: (...a) => setScale(...a),   // const from UiScale.create(G) below — defer
  // Debug teleports can run while a headless/SwiftShader frame is starved.
  // Let apex.js synchronise its observable HUD state without waiting for rAF.
  refreshHud: (...a) => updateHud(...a),   // const initialised below — defer
  resetRaceDraft: (stage) => raceSettings.resetDraft(stage && restoreFreePlaySelection),
  // The lobby's buttons ask for TILT permission inside their own click: a
  // friend race starts from the network, with no gesture to ask in.
  enableTilt: () => enableTilt(),
  getSteerMode: () => steerMode,
  get netRoom() { return raceSettings.netRoom; },
  // Seats held by the OTHER players, so the garage can refuse to hand out one
  // that is taken. An array today of at most one entry; up to three when the
  // room grows past two. Empty off-line, which is what keeps every solo mode
  // exactly as it was.
  peerSeats: () => netLobby.peerSeats(),
  // raceQuali is a VIEW of the grid rule (quali | rev10). The setter keeps an
  // older peer's boolean meaningful: it only moves the rule across the
  // qualifying line, never off a finer rule that already agrees with it.
  get raceQuali() { return qualiGrid(); }, set raceQuali(v) { if (!!v !== qualiGrid()) raceGrid = v ? "quali" : "tier"; },
  get raceGrid() { return raceGrid; }, set raceGrid(v) { if (GRID_RULES.indexOf(v) >= 0) raceGrid = v; },
  get champGrid() { return champGrid; }, set champGrid(v) { if (CHAMP_GRID_RULES.indexOf(v) >= 0) champGrid = v; },
  referencePole: (kind) => quali.referencePole(kind),
  redFlagRestart,
  get daily() { return daily; },
  get paddock() { return typeof Paddock !== "undefined" ? Paddock.create(store) : null; },   // LAZY_RESULTS_SHEET; a stateless view over the store (#13585)
  holdCaution: (level, cause) => raceCtl.hold(level, cause),   // a scripted flag (js/race/real-race.js); 0 releases it
  resetEpisodeOwners() { Scopes.exit("race", { why: "episode" }); },   // the sim-state registrant: SimState.clear (#7931 m2)
  paceRef: () => paceRef(),   // SimState "pace" (#6860)
  cameraDampingState() {
    return { eye: camEye.slice(), target: camTgt.slice(), fov: camFov,
      previousAnchor: [camAncX, camAncZ], nextAnchor: [camAncNX, camAncNZ],
      renderFrame: _frameNo, simulationTime: raceT, renderTime: _skyT,
      warming: !!((gfx.warming && (gfx.warming() || (gfx.warmQueued && gfx.warmQueued()))) || mirrorPass.preparing()), liveTicks: PerfGov.ticks() };   // tickBody's holds; PerfGov.tick runs only on the live race frames (__apex.info())
  },
  // CHANGEABLE conditions: the weather walks from the chip's start to a
  // target the host decides (wxArcPlan) — see startRace / WeatherArc.planFor.
  get raceChangeable() { return wxArc.changeable; }, set raceChangeable(v) { wxArc.changeable = !!v; dropDerivedPlan(); },   // a DERIVED plan (cached below) is dropped by every setting it reads; an assigned (host) one stays
  get announceBusy() { return banner.t > 0; },   // a coach mark must never stomp a race message
  get wxArcPlan() { return wxArc.plan || (wxArc.changeable ? (wxArc.plan = wxArc._derived = wxArc.planFor()) : null); },   // cached: the plan lobby publishes IS the one startChangeable arms (planFor reads the previous session's laps/track)
  set wxArcPlan(v) { wxArc.plan = v && typeof v === "object" ? { to: v.to, dur: v.dur } : null; },
  openGarageFrom: (from) => openGarage(from),
  startWeatherArc: (from, to, dur) => wxArc.startArc(from, to, dur),
  endWeatherSession: () => wxArc.endSession(true),   // the agent's race()/tt(): a start follows, so a plan set for it stays (race-settings-vm)
  startRace, update, wrapS, quitToMenu: (t) => (qThen = t, quitToMenu()),
  drills: () => (drills ??= DrillRegistry.create(G, { retry: coach.retry, setDirtyAir: v => { raceDirtyAir = v; }, insights: () => coach.insights })),   // LEARN's drill host (js/learn-drills/registry.js), made on first use (LAZY_LEARN loaded); the LEARN door and __apex.drill* (js/agent/apex-drill.js)
  raceIntro,   // the pre-race screen, for a launch that is not RACE! (js/race/real-race.js: the Data Hub's JUMP IN)
  // OWNER COMMANDS (#6920 U2.4): game.js owns the writes to state / frozen / paused / skyViewOverride; every other module goes through these.
  cmd: { setState: (next, why) => setState(next, why || "cmd"), pause: (v, why) => setPaused(v, why), clearRaceControl: () => clearRaceControl() },   // clearRaceControl: SimState "raceControl" clear (#7931 m2)
  agentCtl: {
    freeze: (v) => { frozen = !!v; return frozen; },
    setSkyOverride: (o) => { skyViewOverride = o || null; },
    snapCam: (paint) => snapGameCam(paint),
    park: (minRaceT) => { skyViewOverride = null; G.cmd.setState("race", "agent-park"); raceT = Math.max(raceT, minRaceT); },   // sky override off, race on, raceT floored
  },
}; Object.preventExtensions(G);

// Lighting profile resolution + persistence (js/lighting/profiles.js). FIRST of
// the module wires: it reads the saved profiles at construction, and
// Atmosphere's applyRaceSettings — created a few lines down — calls into it.
ltStore = LightStore.create(G);
// Race control: the caution flag state machine (js/race/race-control.js).
raceCtl = RaceControl.create(G);
// Live weather + the dynamic weather arc (js/race/weather-arc.js). The two
// session-format predicates come as deps rather than as new G members.
wxArc = WeatherArc.create(G, { isTimeTrial, isQuali });
// Tyre wear, the grip it costs and the fuel that argues with it
// (js/physics/tyre-model.js). Created before the first gridUp fits a compound.
// Its env is the narrow list it reads, live as getters — not the G façade (#7896).
tyres = TyreModel.create({
  get raceTyreWear() { return raceTyreWear; }, get track() { return track; }, get session() { return session; },
  get lapsTarget() { return lapsTarget; }, get raceWeather() { return raceWeather; }, get weatherArc() { return wxArc.arc; },
  get night() { return M4.isNight(raceTimeOfDay, track?.def); }, carWet: (c) => carWet(c), trackWetness, aTop: () => aTop(), vTop: () => vTop(), LAT_REF,
});
// AUTO SOAK + BENCHMARK + PHONE TEST are LAZY_PERF: idle-loaded, or at once to resume a BENCHMARK run; bound on landing.
lazyBundles.bootPerfRig(() => { SoakRun.create(G); BenchRun.create(G); });
const playerForces = PlayerForces.create(G);
// The pit lane (js/race/pit-lane.js) — the thing that lets a driver DO something
// about a worn set. Reads the tyre model, so it is created after it.
pits = PitLane.create(G);   // stub until ensureRaceSession; recreated in onRaceSessionReady
let startLights = StartLights.create(G);   // LAZY_RACE_SESSION — recreated when the real bundle lands
let marshalPanels = MarshalPanels.create(G);
// The race engineer (js/race/engineer.js): the voice that makes all of the
// above legible to a driver who never opens a menu. Reads both, so it is last.
engineer = RaceEngineer.create(G);
// The radio's VOICE (js/audio/radio-voice.js) — speechSynthesis over the banner
// the engineer, the coach and race control already write. Off by default, and
// inert wherever the API, a voice or the setting is missing.
adoptAudio(radioVoice, RadioVoice.create(G));   // the stub's create() is inert(); a resident real module lands here
// The PRE-RACE ANNOUNCER (js/audio/announcer.js) — "Welcome to Apex 26…" over
// the loading screen's flyby. After the radio: it borrows that module's
// speakable() and per-channel tune, and nothing else.
adoptAudio(announcer, Announcer.create(G));
let records = SessionRecords.create(G);   // LAZY_RACE_SESSION
const coach = DrivingCoach.create(G);     // FULL — UiExperience captures this instance
setupTrialSession = SetupTrialSession.create(G);
let raceRadio = RaceRadio.create(G);   // LAZY_RACE_SESSION — radio
const daily = DailyChallenge.create(G, { ttDistance: TT_LAPS });   // the day's time-trial plan (js/race/daily-challenge.js)
const realRace = RealRace.create(G, { photoState });      // a real Grand Prix replayed from its timing script: the FULL stub (js/race/real-race-boot.js) until LAZY_REAL_RACE lands
function flyingStartDeps() { return { realRace: () => realRace.isActive() || setupTrialSession?.pending() || setupTrialSession?.active() || !!drills?.active(), setPaused, recompute: recomputePlayerMods }; }   // setPaused + recompute: its RETRY LAP (js/race/lap-retry.js, #6965, #8159)
let flyingStart = FlyingStart.create(G, flyingStartDeps());   // LAZY_RACE_SESSION; re-created in onRaceSessionReady
var jumpStartPenalty = JumpStartPenalty.create(G, {
  autoThrottle, inputOf, launchT0: () => launchT0, soundOn: () => soundOn, isQuali, isTimeTrial,
});   // LAZY_RACE_SESSION — recreated in onRaceSessionReady
titleMenu = TitleMenu.create(G, openDataHub, null,   // returning-player, Daily and Learn (js/ui/title-menu.js); its LEARN drill launches through G.drills()
  show => showTouchControls(show, false, show));   // the race dock previewed under LEARN's thumb trainer
const onboard = Onboard.create(G, () => drivingLineApi(track)),
  director = Director.create(G, () => !realRace.isWatch() && !replayBuf.isScrubbing(), lazyBundles.ensureReplayBroadcast, photoState),
  replayBuf = ReplayBuf.create(G, () => !realRace.isWatch(), photoState), // coach + live TV (solo only) + replay ring
  resultsCam = ResultsCam.create(G, () => !realRace.isWatch()); resultsCam.attachReplay(replayBuf);
// Results / TT-leaderboard / standings DOM builders (js/ui/results-sheet.js).
const { buildResults, buildTTResults, buildStandings, buildChampion, quali: qualiSheet } = GameResults.create(G);
// In-race HUD + minimap (js/ui/hud.js).
const hud = GameHud.create(G, garageBuild);
const updateHud = hud.updateHud;
// Session atmosphere: applyRaceSettings + per-track bias (js/lighting/atmosphere.js).
const _atmo = Atmosphere.create(G, garageBuild), applyRaceSettings = _atmo.applyRaceSettings;
// CAR SETUP panel UI (js/garage/setup-sheet.js, LAZY_GARAGE_SETUP #13680): created on first need, so these
// five stubs forward. Before the bundle lands no sheet is on screen: a refresh is a no-op, lookRowSpecs is [],
// and setModelPaint reads false (refused): only the open sheet's own model panes call it, so nothing is dropped.
// Deferred arrows: Menus and CustomTeam are created below (#9199 moved these off G).
const setupSheet = ((ui = null) => () => ui || (!lazyBundles.garageSetupReady() ? null : (ui = SetupUI.create(G, customLiv, {
  classOn, modelChanged(id) { garageBuild.model = id; setupCam.spMeshBust(); },
  teamSwatch: (t) => teamSwatch(t), setTeamPicker: (open, dirty) => setTeamPicker(open, dirty),
  openCustomize: () => customTeam.openCustomize() }))))();
const buildSetup = (...a) => setupSheet()?.buildSetup(...a), openSetup = (...a) => setupSheet()?.openSetup(...a);
const lookRowSpecs = () => setupSheet()?.lookRowSpecs() || [], openPaint = () => setupSheet()?.openPaint();
const setModelPaint = (...a) => setupSheet()?.setModelPaint(...a) ?? false;
raceMessageHistory = typeof RaceMessageHistory !== "undefined" ? RaceMessageHistory.create(G) : null;
// Select-screen UI (js/ui/select-screen.js).
const { buildSelect, updateTrackPreview, openTrackDetail, closeTrackDetail, setTeamPicker, teamSwatch, vt, showCtxLostNotice, restoreMenuAfterGraphicsReset } = Menus.create(G, () => raceSettings.preparePickerTrack(), (t) => raceSettings.hourFor(t));
// The car-drawing seam (js/car/car-draw.js): mesh / atlas caches, the player's
// wheel spec, decal queue, cockpit rig, planted wheels, warm-ups, GLB body.
// resolveLivery lives in CustomLiveries; partsVisualKey / drawAeroFlaps / damp
// stay here (the garage and the setup preview share them via deps).
// F2/F3/GT race only in solo free play: Time Trial (records, ghosts), championships, daily and netplay (room, qualifying, race) stay F1 (#12672 pick A, #14495).
const classOn = () => !(realRace.isWatch() || garageBuild.friend || netPlay.active() || qualiNet?.hasArmed() || raceSettings?.netRoom || daily.isActive() || isTimeTrial() || isChampionship());
function raceModel() { return classOn() ? setupCam.raceModel?.() : null; }
const carDraw = CarDraw.create(G, { raceModel, classGrid: () => garageBuild.grid, isWatch: () => RealRace.isWatch(), photoState, resolveLivery, factoryLivery, partsVisualKey, drawAeroFlaps, damp, isTimeTrial, isQuali });
const { teamMesh, classModel, teamBodyMesh, playerBodyMesh, teamDecalState, carDecalNum,
        drawCarDecals, queueCarDecals, drawPlayerWheels, drawPitCrew, pitCrewDrawn, drawCockpitRig,
        warmCarAssetsAsync, prepareMenuCarAssets } = carDraw;
_pitCrewDrawn = pitCrewDrawn;   // __apex.pit() reads G.pitCrewDrawn to prove the crew mesh submitted

// The garage setup-preview camera and its #cs-view controls
// (js/garage/setup-camera.js). Constructed HERE rather than with the other
// panels further down: CustomTeam.create() takes spMeshBust as a value, so
// the module has to exist by then.
const setupCam = SetupCamera.create(G, { classOn, factoryLivery, resolveLivery, partsVisualKey, drawAeroFlaps, setModelPaint, openPaint,
  prepareExterior: async (id) => {
    const idx = Tracks.LIST.findIndex((t) => t.id === id); if (idx < 0) return null;
    const ok = await Promise.all([ensureGarageExterior(), ensureScenery(idx), ensureLightPresets()]);
    return ok[0] && ok[1] && Tracks.LIST[idx].id === id ? Tracks.LIST[idx] : null;
  },
  teamDecalState, carDecalNum, drawCarDecals, carPaintMat, PAINT_DRY_DAY, MAT_REFLECT_X, render,
  previewDecalMesh: (team) => { const decal = teamDecalState(team, true), liv = resolveLivery(team);
    return getCarDecalMesh(decal.val, decal.parts, !!carDraw.modelBuf, team.id, liv.finShape, liv.spineHeight, liv.bodyStyle); } });
const { resetSetupCam, setSetupCamPanel, spMeshBust } = setupCam;
// The garage pre-built while the menu idles (js/garage/prebuild.js); `timed` measures tap -> first garage frame.
const garagePre = GaragePrebuild.create(G, { gate: _menuGate, setupCam, menuIdle, menuSlice,
  ui: () => uiExperience, studio: () => _studio, worldReady: () => menuWorld() });
const renderSetupPreview = garagePre.timed(setupCam.renderSetupPreview);
garagePre.start();
// INTENT PREFETCH (#7706 Phase 4): a press on a door into the garage starts its car and room before the click lands.
for (const el of [$("mb-garage"), $("sel-car"), $("rs-go")]) el?.addEventListener?.("pointerdown", () => garagePre.intent(el.id), { passive: true });
// The same prep and program warm on an idle TITLE, once per update on a phone (js/perf/title-warm.js, A·W50).
const titleWarm = TitleWarm.create(G, { $, ui: () => uiExperience, schedule: () => raceSettings.preparePickerTrack(true), idleMs: MENU_IDLE_MS,
  warmable: () => !!gfx.warm, prepReady: () => { const p = menuPrep(); return p.world && p.done && p.warmed && p.warmFrames === 0 && !p.warming; } });
titleWarm.start();
// The three shadow-map passes (js/render/shared/shadow-pass.js): sun snap cache,
// per-frame car map, night lamp map, the caster pools and the blob flush.
const shadowPass = ShadowPass.create(G, { teamMesh, vStd, cockpitCaster: carDraw.cockpitCaster, sharedRivalBody: carDraw.sharedRivalBodyMesh });
// The HUD rear-view mirror (js/render/shared/mirror-pass.js): a second camera, rendered in the env probe's slot below.
const mirrorPass = MirrorPass.create(G, { drawWorldMeshes, drawCar: carDraw.drawMirrorCar, renderPosOf, playerAnchor, yawVisInterp, basisMat,
  carPaint: (wet, night) => carPaintMat(wet ? (night ? PAINT_WET_NIGHT : PAINT_WET_DAY) : (night ? PAINT_DRY_NIGHT : PAINT_DRY_DAY)),
  onModeChange: () => paintHudDetailsSummary() });

// MY TEAM load/sync + customize dialog (js/career/custom-team.js).
customTeam = CustomTeam.create({
  $, store, Teams, DEFAULT_CUSTOM, hexToRgb, rgbToHex, clamp,
  invalidateDecalTextures: (id) => carDraw.invalidateDecalTextures(id),
  invalidateCustomMeshCaches: () => carDraw.invalidateCustomMeshCaches(),
  spMeshBust,
  getLivDraftOverride: () => customLiv.livDraftOverride,
  setLivDraftOverride: (v) => { customLiv.livDraftOverride = v; },
  getSoundOn: () => soundOn,
  GameAudio, announce,
  getEls: () => els,
  getTeamIdx: () => teamIdx,
  setTeamIdx: (v) => { teamIdx = v; },
  getDriverIdx: () => driverIdx,
  setDriverIdx: setDriverIdxAt,
  buildSelect,
  buildSetup,
  isCarsetupVisible: () => !$("carsetup").hidden,
});
// UI SIZE / HUD SIZE + RESOLUTION (js/ui/scale.js). After Menus so the
// first applyUiScale can refresh an already-built select preview.
const uiScale = UiScale.create(G), { setScale, applyResMode } = uiScale; if (typeof DockLayout !== "undefined" && DockLayout.create) DockLayout.create(G, uiScale, show => showTouchControls(show, false, show));
// CAREER screen — new-career setup + season hub (js/career/career-ui.js). The rules
// and the save live in js/career/career.js, which is a plain global and needs no ctx.
const careerUi = CareerUI.create(G);
// SEASON SETUP screen (js/career/season-ui.js) — the calendar and weekend format.
// Same split: the rules and the save live in js/career/season-cal.js.
const seasonUi = SeasonUI.create(G);
// QUALIFYING — the model (js/race/quali-model.js: the flying lap plus the simulated field,
// holding the classification between session and grid) and its sheet (quali-sheet.js).
// seasonRound: the bare championship round in a season/career, else the per-session race counter.
// NOT armReliability()'s draw round — that is SeasonCal.drawRound(), which splits a sprint weekend
// in two; quali-model calls drawRound itself and reads this only as the fallback when SeasonCal is absent.
const quali = Quali.create(G, {
  classDrive: c => garageBuild.grid?.get(c),
  classKey: () => raceModel()?.series?.key() || "",
  seasonRound: () => (isChampionship() && season ? season.round : raceIndex), aeroZoneAllowed: (zone) => aeroZ.allowed(zone) });
qualiNet = QualiNet.create({
  $, fmtTime, isQuali,
  getPlayer: () => player,
  getCars: () => cars,
  getNetPlay: () => netPlay,
  getNetLobby: () => netLobby,
  openQuali,
  applyPeerQuali(mine) {
    quali.simulate(qualiNet.driven(mine));
    if (!$("quali").hidden) qualiSheet.build(quali.rows(), $("quali").classList.contains("q-done") ? qualifyingStartPosition() : null, qualiNet.provisional());
  },
});
// RACE SETTINGS sheet (js/race/race-settings.js).
raceSettings = RaceSettings.create(G, {
  GameAudio, Tracks, SettingRow, DrivingLine, SeasonCal,
  qualiResults: () => quali.results(), openQuali, enableTilt, gridFromQuali, raceModel,   // the grid rule (#6545) and the class (#16460) startRace() reads
  getSteerMode: () => steerMode, buildStandings, raceIntro: raceIntroFromSheet,
  previewWxPlan: (o) => wxArc.previewArc(o),   // the MIXED plan WITHOUT caching it (FORECAST line)
});
// PRE-RACE LOADING SCREEN (js/ui/loading-screen.js). It plays the cinematic
// over the world scheduleFlybyTrack() already warmed, and startRaceBody keeps
// its card up until the backend presents the grid — see that file for why.
const loadingScreen = LoadingScreen.create({ $, Tracks, TrackMaps, Flags, store, ensureCircuit, announcer: () => announcer, radio: () => radioVoice });
/** The RACE! button's route into a race. Not folded into startRace(): netplay
 *  and __apex.race() both AWAIT that function, and neither should gain two
 *  seconds of flourish. The button is the only place a human is watching. */
/** THE GRID, FOR THE FLYBY'S LAST SHOT. The menu builds a world but no field —
 *  prepareMenuCarAssets only warms the car MESHES — so the closing shot up the
 *  middle of the grid was an aisle of empty tarmac. This seats the cars for it.
 *
 *  IT MUST NOT COST THE SIM STREAM A SINGLE DRAW. makeCars() spends one simRnd()
 *  per car, and the seeded stream's draw count is a contract the whole race
 *  reproduces from (see gridUp, armReliability). So the state is snapshotted and
 *  restored around the call, and the cars are seated on TrackMesh's own slots
 *  directly rather than through gridUp(), which spends a draw per car of its own
 *  for the grid jitter. startRace() then builds the real field from an untouched
 *  stream moments later and throws this one away.
 *
 *  Only the fields the DRAW path reads are set: this is scenery, not a race. */
function menuGridCars() {
  if (!track || headlessMode || typeof TrackMesh === "undefined") return;
  const rng = _simRngState;
  try {
    makeCars();
    const order = flybyGridOrder();
    cars = order || cars;
    FlybySeq.setPlayerSlot(order ? order.indexOf(player) : null, cars.length);   // null: not knowable yet, so no grid-mine shot
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i], slot = TrackMesh.gridSlot(track, i);
      c.s = wrapS(slot.s); c.x = slot.x; c.xVis = c.x;
      const w = worldFromTrack(c.s, c.x, smp);
      c.px = w.x; c.pz = w.z;
      c.rPrevPx = c.px; c.rPrevPz = c.pz; c.rPrevS = c.s; c.rPrevX = c.x;
      c.head = 0; c.yawVis = 0; c.rPrevHead = 0; c.steerVis = 0;
      c.speed = 0; c.lap = 0; c.prog = -(14 + i * 8);
    }
  } catch (e) {
    cars = [];                       // half a grid is worse than none
    Log.warn("gfx", "menu grid failed", e);
  }
  _simRngState = rng;
}

/** THE GRID THE RACE WILL FORM, seated before it exists so the flyby's
 *  grid-mine shot frames YOUR car: startRace's trims (quali/time trial: you
 *  alone; duel: you and the rival the race grids ahead of you) and the race grid's
 *  pre-orders (qualifying, sprint, rev10, revchamp) — else the pace order with
 *  you at P12. Null for a RANDOM grid: its draw belongs to the race. Any simRnd()
 *  spent here is rolled back by menuGridCars. */
function flybyGridOrder() {
  if (!player) return null;
  if (isQuali() || isTimeTrial()) return [player];
  if (duelOn()) {   // startRace's trim (and its legend swap); the pair is then gridded like any field
    const r = Duel.pick(cars);
    const lg = r && duelLegend && typeof Legends !== "undefined" ? Legends.byId(duelLegend) : null;
    if (lg) Duel.asLegend(r, { id: lg.id, name: lg.name, code: lg.code, ratings: Legends.ratings(lg.id), team: Legends.raceTeam(lg.id) }, DriverRatings);
    cars = r ? [player, r] : [player];
  }
  let base = gridFromQuali() ? quali.order(cars) : null;
  if (!duelOn() && lastOutRace()) {   // order, then trim, as startRaceBody (#14175)
    cars = LastOut.trim(base || cars, player);
    if (base) base = quali.order(cars);
  }
  if (gridRule() === "random" && !base) return null;
  const pre = gridOrderFor(base);
  if (pre && pre.length === cars.length) return pre.slice();
  const o = cars.filter((c) => c !== player).sort((a, b) => a.tier - b.tier);   // gridUp's tier order (its jitter is the race's draw)
  o.splice(Math.min(11, o.length), 0, player);
  return o;
}

// RACE! before the menu's idle build: prepare under the card, then drive out
// and fly. The race reuses this build; its outgoing shot never waits for shaders.
let _introKey = "", _introRun = 0;
function cancelIntro() { if (_studio) studioClose(_studio.n); _introRun++; _introKey = ""; RaceEntryProfile.abandonUi?.(); sheetRelease(false); }
// HIDDEN TIME DOES NOT COUNT against the intro's safety caps. The shader warm is spent in present()
// and the drive-out advances only on rendered frames, both stopped with requestAnimationFrame in a
// hidden tab, while the caps ran on the wall clock: tap START, switch apps for 30 s during the cold
// build and the intro threw "Shader preparation timed out" on return (quitToMenu + PREPARATION
// FAILED), or cut the drive-out short (bug-hunt 3, 2026-10-10). introNow() freezes while hidden.
// The ledger is kept by the callers' own polling (every cap loop awaits a slice or a timer, which a hidden
// tab still fires at ≥ 1 Hz), not by a visibilitychange listener: the intro is sliced into node sandboxes.
const _hidden = { ms: 0, at: 0 };   // ms: hidden time spent so far; at: when the current hide began (0 = visible)
function introNow() {
  const now = performance.now(), hid = typeof document !== "undefined" && !!document.hidden;
  if (hid && !_hidden.at) _hidden.at = now;
  else if (!hid && _hidden.at) { _hidden.ms += now - _hidden.at; _hidden.at = 0; }
  return now - _hidden.ms - (_hidden.at ? now - _hidden.at : 0);
}
async function awaitIntroWarm(current) {
  return RaceEntryProfile.spanAsync("awaitIntroWarm", async () => {
    const at = introNow(), p = { f: null, at };
    while (current() && gfx.warming && (gfx.warming() || (gfx.warmQueued && gfx.warmQueued()))) {
      if (prepStall(p) >= PREP_STALL_MS || introNow() - at >= PREP_CEIL_MS) throw new Error("Shader preparation timed out");
      await menuSlice(4);
    }
    return current();
  });
}
// PROGRESS-AWARE PREP CAPS (#7706 F3): a cold iPhone WebGPU warm measured 33.9-42.9 s, so a fixed 30 s cap ended
// a first race on PREPARATION FAILED. The caps now count time with NO progress (a warm stage, a profile mark, a
// pack change); PREP_CEIL_MS (the hardware intro budget) still ends a run that keeps ticking but never settles.
const PREP_STALL_MS = 30000, PREP_CEIL_MS = 120000;
/** Ms since `p`'s fingerprint last changed; `p` ({ f, at }) is the caller's own ledger. */
function prepStall(p) {
  const A = globalThis.Assets, s = (A && A.state && A.state()) || {}, t = introNow();
  const f = [gfx.warming && gfx.warming(), gfx.warmStage && gfx.warmStage(), RaceEntryProfile.progressN && RaceEntryProfile.progressN(), s.uploaded, s.error] + "";
  if (f !== p.f) { p.f = f; p.at = t; }
  return t - p.at;
}
// THE STUDIO DRIVE-OUT: a prepared world plays the outgoing animation then cuts
// straight to the flyby. Cold builds/warmups stay behind the build card first:
// compilation owns the renderer, so it must finish before the car starts moving.
// A tap skips the cinematic once preparation settles. Only its intro run closes it.
let _studio = null;
// RACE SETTINGS COVERS ITS OWN START (raceIntroFromSheet): the sheet stays up, START
// reading PREPARING… and BACK (Escape's door) off, not the build card over a black canvas
// before the garage. studioShown or raceIntro lowers it; titleIfBare/cancelIntro give the buttons back.
let _introSheet = null;
function sheetRelease(hide) {
  const h = _introSheet; if (!h) return;
  _introSheet = null;
  if (typeof RaceEntryProfile !== "undefined" && RaceEntryProfile.setProgressSink) RaceEntryProfile.setProgressSink(null);
  h.btn.disabled = false; if (h.back) h.back.disabled = false;
  if (String(h.btn.textContent).startsWith("PREPARING…")) h.btn.textContent = h.label;   // unless the sheet relabelled it meanwhile
  if (hide) h.sheet.hidden = true;
}
/** Cold preparation's cover: prep scrim (card hidden), unless race settings already covers it. */
function introCover(info, n) {
  const sheetPrep = _introSheet && PerfGov.softwareRaster();
  if (!_introSheet || sheetPrep) loadingScreen.prep(info);   // no skip before ready (studioReady): a press is ignored, not latched
}
/** Garage-out finished → race/session card. Every intro path ends here (strict sequence). */
function afterGarageOut(n, key, go, prepared, live, stage) {
  studioClose(n);
  if (n !== _introRun) return;
  if (!prepared || !live()) {
    Log.warn("game", "intro released without a garage-out", { stage, prepared, state, keyMoved: key !== menuKey(trackIdx), track: !!track }); loadingScreen.stop();   // START comes back silently otherwise (#3591)
    if (!prepared && live()) announce("PREPARATION FAILED — please retry", 5, "info");
    titleIfBare(); return;
  }
  try { _introKey = key; raceIntro(go); } catch (e) { Log.warn("gfx", "loading screen failed", e); loadingScreen.stop(); go(); }
}
function studioOpen(n, info) {
  if (_studio) studioClose(_studio.n);
  const real = info && info.real;
  // None for: a race joined mid-way or watched (not your car leaving the garage), a
  // hidden tab or a headless run (no frames, so its clock would not run). EVERY
  // other RACE! plays it — a habitual skipper included: the skip streak shortens
  // the FLYBY, and a tap skips this too (it was dropped at 3 skips, which hid it
  // from exactly the players testing it).
  const off = (real && (real.watch || real.startLap > 1)) || headlessMode || document.hidden;
  const ms = off ? 0 : setupCam.startDriveOut();
  if (ms > 0) {
    const at = introNow();
    // openAt is never reset: absolute hang ceiling = prep + 3× drive from studioOpen.
    _studio = { at, openAt: at, ms: Math.max(1, ms), n, info, cardUp: true };
    setupPreviewOn = true;
    if (typeof PerfGov !== "undefined") PerfGov.softwareGaragePreviewBegin?.(gfx);
  }
  if (_studio && gfx.softPresent && gfx.softPresent() && gfx.awaitSoftPresent) {
    const studio = _studio; studio.softReady = false;
    if (gfx.invalidateSoftPresent) gfx.invalidateSoftPresent();   // discard readbacks from the previous camera
    gfx.awaitSoftPresent(30000).then(() => { if (_studio === studio) studio.softReady = true; }, (e) => { if (_studio === studio) studio.error = e; });
  }
  introCover(info, n);   // present() may start a queued warm: keep preparation covered
}
/** The garage's first drawn frame after a pending warm: the card gives way to it (render()). */
function studioShown() {
  if (!_studio || !_studio.cardUp) return;
  const soft = gfx.softPresentState && gfx.softPresentState();
  if (soft && soft.shownGen < soft.sceneGen) return;   // WGX's first readback may belong to the previous scene
  const n = _studio.n;
  _studio.cardUp = false; _studio.at = introNow(); _studio.prepMs = _studio.at - (_studio.openAt || _studio.at);
  RaceEntryProfile.mark("studioShown");   // splits studioDone into studioWait (first garage frame) and driveOut (playback)
  sheetRelease(true);
  loadingScreen.garage(_studio.info, () => studioSkip(n), !!_studio.ready);
}
/** The race is ready (build, warm and introPrepare done): the garage's skip, and SKIP, from now. */
function studioReady(n) {
  if (!_studio || _studio.n !== n) return;
  _studio.ready = true;
  if (!_studio.cardUp && loadingScreen.ready) loadingScreen.ready();
}
// A skip after ready ends the drive-out ONLY: studioDone ends, afterGarageOut hands to raceIntro and the flyby
// plays, itself skippable (#7696: garage → SKIP → flyby → SKIP → race; never straight past the flyby).
function studioSkip(n) {
  if (n === _introRun && _studio && _studio.n === n) _studio.skip = true;
}
function studioClose(n) {
  if (!_studio || _studio.n !== n) return;
  const info = _studio.info;
  setupCam.stopDriveOut(); setupPreviewOn = false; _studio = null;
  if (typeof PerfGov !== "undefined" && PerfGov.softwareGaragePreviewEnd) PerfGov.softwareGaragePreviewEnd(gfx);
  if (loadingScreen.phase() === "garage") loadingScreen.building(info);   // the car is out and the build is not: the card covers the rest
}
async function studioDone(live, n) {
  // The car's own clock, not the wall's: a build stall must not cut it off in the doorway.
  // Safety fallback is bounded at 3× the animation's own duration (never shorter than ms),
  // from the garage's first frame — prep cover time is not the car's time (prepStall: 30 s without progress).
  // Absolute ceiling from openAt still resolves if soft-present / prepare stalls the clock reset.
  const prog = { f: null, at: 0 };
  while (_studio && _studio.n === n && !_studio.skip && live() && (_studio.cardUp || setupCam.driveOutLeft() > 0)) {
    if (_studio.error) throw _studio.error;
    const driveCap = _studio.ms * 3;
    const elapsed = introNow() - _studio.at;
    const sinceOpen = introNow() - (_studio.openAt || _studio.at);
    if (_studio.cardUp) {
      if (prepStall(prog) >= PREP_STALL_MS || sinceOpen >= PREP_CEIL_MS) throw new Error("Garage preparation timed out");
    } else if (elapsed >= driveCap || sinceOpen >= Math.max(PREP_STALL_MS, _studio.prepMs || 0) + driveCap) {
      break;   // only after ≥ animation duration (or intro budget above)
    }
    await menuSlice(4);
  }
  // Keep the last pose until this run cuts to the flyby in the same async turn.
  // Preparation is already settled: no shader work follows the outgoing animation.
  if (_studio && _studio.n === n && gfx.warm && !_studio.skip && live()) _studio.held = true;
  else studioClose(n);
}
// Plan while the garage animates, rather than holding its last pose to plan the
// opening flyby. This only reads the circuit; shader work retains renderer ownership.
async function introPlan(live, key, info, n) {
  if (!live()) return null;   // a garage skip ends the drive-out only: the flyby still flies this plan
  reloadFlybyShots();
  if (!flybyShots && _menuFly && _menuFly.key === key && _menuFly.track === track) return _menuFly;
  FlybySeq.setDuration(loadingScreen.nextFlyMs(info.readMs));
  const fly = { key, track, shots: flybyShots || FlybySeq.vary(FlybySeq.DEFAULT, (Date.now() ^ (trackIdx * 2654435761)) >>> 0, false) }, step = FlybySeq.planSteps(track, fly.shots);
  // Compilation can delay a yielded timer for seconds; budget only planner CPU.
  for (let spent = 0, slice = 0; live() && spent < 800;) {
    const at = performance.now(), done = step(), elapsed = performance.now() - at;
    spent += elapsed; slice += elapsed;
    if (done || spent >= 800) break;
    // Cheap/cache-hit shots share a slice; one expensive shot still yields alone.
    if (slice >= 3) { await menuSlice(4); slice = 0; }
  }
  return live() ? fly : null;
}
// Prepare lamp inputs before compilation owns the scene; their CPU-only
// slices and shot planning can then run alongside the hidden shader warm.
async function introPrepare(live, key, info, n, cold) {
  return RaceEntryProfile.spanAsync("introPrepare", async () => {
    let failed = false;
    const current = () => !failed && live();
    // #7918 m5b: the flyby plan only reads the circuit, so it runs under a warm already in flight (RACE! mid menu
    // warm); lamp inputs still wait for that warm to release the scene.
    const prior = gfx.warming && (gfx.warming() || (gfx.warmQueued && gfx.warmQueued()));
    const plan = RaceEntryProfile.spanAsync("introPlan", () => introPlan(current, key, info, n))
      .catch((e) => { failed = true; throw e; });
    plan.catch(() => {});   // handled: awaited below; an early return must not leave it unhandled
    try {
      if (prior && !(await awaitIntroWarm(current))) { await plan; return null; }
      if (!current()) { await plan; return null; }
      const lamps = _atmo.prebakeLamps();
      const [fly] = await Promise.all([plan, (async () => {
        await RaceEntryProfile.spanAsync("introWarmPrograms", async () => {
          await Promise.resolve();
          if (!current()) return;
          if (cold) {
            FlybySeq.reset(); warmPrograms(); _menuGate.warm = 2;
            for (let f = 0; f < 3 && current() && _menuGate.warm > 0; f++) await new Promise((r) => requestAnimationFrame(r));
          }
          if (await awaitIntroWarm(current) && cold && current()) _menuGate.warm = 0;
        });
      })(), (async () => {
        await RaceEntryProfile.spanAsync("lampBake", async () => {
          await Promise.resolve();
          const lampAt = introNow();
          // #13701: 3 ms / 8 ms only while a warm needs rAF frames; else 12 ms steps, 0 ms yields (≥ 70% duty past the ~4 ms timer clamp).
          const warm = () => !!(gfx.warming && (gfx.warming() || (gfx.warmQueued && gfx.warmQueued())));
          while (lamps && current() && !lamps(warm() ? 3 : 12)) {
            if (introNow() - lampAt >= 30000) break;   // never hang the Start Race sequence on a stuck bake (hidden time excluded)
            await new Promise((r) => setTimeout(r, warm() ? 8 : 0));
          }
        });
      })()]);
      return current() ? { fly } : null;
    } catch (e) { failed = true; throw e; }
  });
}
// A ready, warm world opens on the garage immediately; planning overlaps its motion.
// Reduce-motion plays the same drive-out at its tuned pace (setup-camera startDriveOut), never skips it.
// Await garage-out (studioDone) in parallel with prepare — never block the card on a
// stuck prepare while the car has already left the bay.
function introGarage(go) {
  const key = menuKey(trackIdx), n = ++_introRun, settings = entrySettings(), info = loadingInfo();
  const live = () => n === _introRun && state === "menu" && settings === entrySettings() && key === menuKey(trackIdx);
  studioOpen(n, info);
  if (!_studio) { loadingScreen.stop(); return false; }   // no drive-out (tuner off, a watched race): fly at once, as before
  let prepared = false;
  (async () => {
    try {
      await RaceEntryProfile.spanAsync("introGarage", async () => {
        const prepP = introPrepare(live, key, info, n, false); prepP.then((r) => { if (r && live()) studioReady(n); }, () => {});   // handled: awaited below, after the drive-out — a rejection meanwhile is not the global error overlay
        await RaceEntryProfile.spanAsync("studioDone", () => studioDone(live, n));   // garage-out first (or its 3× / openAt safety cap)
        const ready = await prepP;
        if (!ready) return;
        if (live() && ready.fly) _menuFly = ready.fly;
        prepared = true;
      });
    }
    catch (e) { if (live()) { Log.warn("gfx", "intro garage failed", e); quitToMenu(); announce("PREPARATION FAILED — please retry", 5, "info"); } }
    finally { afterGarageOut(n, key, go, prepared, live, "garage"); }
  })();
  return true;
}
function introBuild(go) {
  const idx = trackIdx, key = menuKey(idx), n = ++_introRun;
  const settings = entrySettings(), live = () => n === _introRun && state === "menu" && settings === entrySettings();
  if (!(idx >= 0)) return false;   // reduce-motion still builds then plays the garage-out before the card and the flyby
  const mp = _menuGate.prep, join = !!(mp && mp.building && mp.want === idx && mp.bkey === buildKey(idx));
  const prior = mp && mp.step ? mp.step : null;
  if (join) mp.owner = live;
  clearTimeout(flybyBuildTimer); _menuGate.generation++;
  RaceEntryProfile.noteFallback("unbuilt");   // RACE! builds and warms the world: P3's fallback (compileVerdict)
  const info0 = loadingInfo();   // its readMs: a real race's flyby is planned for the length it will run (a 24 s plan is re-planned mid-flyby)
  introCover(info0, n);
  let prepared = false, stage = "build:scenery";   // where a release stopped (afterGarageOut logs it)
  (async () => {
    try {
      if (typeof RaceEntryProfile !== "undefined" && RaceEntryProfile.afterPaint) await RaceEntryProfile.afterPaint();
      let built = false;
      await RaceEntryProfile.spanAsync("introBuild", async () => {
        await RaceEntryProfile.spanAsync("ensureScenery", () => ensureScenery(idx));
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));   // the preparation card paints first
        stage = "build:warm"; if (!(await awaitIntroWarm(live)) || !live()) return;   // compilation retains ownership of its scene
        // In steps, a few ms per frame: the preparation card and skip remain responsive.
        stage = join ? "build:join" : "build:prior"; if (join) await mp.step.catch(() => false);   // a failed menu build: the stepped load below rebuilds
        else if (prior) await prior.catch(() => false);
        stage = "build:load"; if (!(await RaceEntryProfile.spanAsync("loadTrackStepped", () => loadTrackStepped(idx, live))) || !live()) return;
        stage = "build:prepare"; _menuGate.ready = key; _menuGate.track = track;
        // Assets, plans and shader warm all settle before the outgoing animation.
        const t1 = performance.now();
        await RaceEntryProfile.spanAsync("prepareMenuCarAssets", () => prepareMenuCarAssets(() => live() && performance.now() - t1 < 1500));
        const ready = await introPrepare(live, key, info0, n, true);
        if (!ready) return;
        const fly = ready.fly;
        // Publish only after compilation: cancellation cannot leave a stale plan.
        if (live() && fly) _menuFly = fly;
        _menuGate.warm = 0;
        built = true;
      });
      // The drive-out is playback, not build: a sibling of introBuild in raceEntryStages (hunt row #4).
      if (built) { RaceEntryProfile.mark("studioOpen:start"); studioOpen(n, info0); studioReady(n); await RaceEntryProfile.spanAsync("studioDone", () => studioDone(live, n)); RaceEntryProfile.mark("studioOpen:end"); }
      prepared = built;
    } catch (e) {
      if (live()) { Log.warn("gfx", "intro build failed", e); quitToMenu(); announce("PREPARATION FAILED — please retry", 5, "info"); }
    }
    finally { afterGarageOut(n, key, go, prepared, live, stage); }
  })();
  return true;
}
// RACE! WHILE THE MENU'S WARM IS STILL COMPILING: render() draws nothing until it
// ends, so a flyby begun now spent its opening shots, its clock and the voice on a
// black canvas (1-4 s on a real GPU; the whole flyby under SwiftShader). Hold the
// card over the warm, bounded as introBuild's is, then fly.
// The world is often BUILT but not yet warmed (menuFinish warms only once the menu
// goes idle), and then the flyby's first frame compiled everything itself: the
// same black, measured 1.4 s -> 19 s under SwiftShader with warming() false at
// RACE!. So an unwarmed world gets the warm introBuild runs, under the card.
function introWarm(go) {
  const key = menuKey(trackIdx);
  if (!gfx.warm || (_warmKey === key && !(gfx.warming && gfx.warming()))) return false;
  const n = ++_introRun, settings = entrySettings();
  const live = () => n === _introRun && state === "menu" && settings === entrySettings() && key === menuKey(trackIdx);
  const info = loadingInfo(), cold = _warmKey !== key;
  if (cold) { RaceEntryProfile.noteFallback("unwarmed"); introCover(info, n); } else studioOpen(n, info);   // RACE! starting a warm is P3's fallback (compileVerdict)
  let prepared = false;
  (async () => { try {
      await RaceEntryProfile.spanAsync("introWarm", async () => {
        if (cold) {
          // Cold: compilation owns the renderer — prepare under the cover, then garage-out.
          const ready = await introPrepare(live, key, info, n, true);
          if (!ready) return;
          if (ready.fly) _menuFly = ready.fly;
          _menuGate.warm = 0;
          RaceEntryProfile.mark("studioOpen:start"); studioOpen(n, info); studioReady(n); await RaceEntryProfile.spanAsync("studioDone", () => studioDone(live, n)); RaceEntryProfile.mark("studioOpen:end");
        } else {
          // Warm world: garage-out and prepare overlap; never wait on prepare before studioDone.
          const prepP = introPrepare(live, key, info, n, false); prepP.then((r) => { if (r && live()) studioReady(n); }, () => {});   // handled: awaited below, after the drive-out (as introGarage)
          await RaceEntryProfile.spanAsync("studioDone", () => studioDone(live, n));
          const ready = await prepP;
          if (!ready) return;
          if (ready.fly) _menuFly = ready.fly;
          _menuGate.warm = 0;
        }
        if (!live()) return;
        prepared = true;   // afterGarageOut closes the held garage, then the race/session card
      });
    } catch (e) { if (live()) { Log.warn("gfx", "intro warm failed", e); quitToMenu(); announce("PREPARATION FAILED — please retry", 5, "info"); } else if (n === _introRun) loadingScreen.stop(); }
    finally { afterGarageOut(n, key, go, prepared, live, "warm"); }
  })();
  return true;
}
/** A start from a sheet that is not RACE SETTINGS (qualifying's GRID and DRIVE, a
 *  season's NEXT RACE): no flyby, but the card covers the build and hands off to
 *  the first presented frame, as it does after one — not a black canvas, then the
 *  HUD and the gantry over a frame the backend has not drawn yet. */
function startRaceCovered() {
  if (!loadingScreen.phase()) loadingScreen.building(loadingInfo());
  return startRace();
}
/** The same start for the sheets that sit over a FINISHED session (qualifying's TO THE GRID and DRIVE, a
 *  championship NEXT RACE): the garage drive-out, then the flyby, as every other route plays. raceIntro's
 *  paths gate on state "menu" and menuWorld(), so the sheet's state ("results" after a driven lap or a race)
 *  becomes "menu" with qualifying's classification, the flow and the built circuit kept (quitToMenu would
 *  clear them). Kept on startRaceCovered: agent / dev callers, a hidden or headless page, VS FRIEND. */
function startRaceFromSheet() {
  if (headlessMode || document.hidden || netPlay.active() || qualiNet.hasArmed()) return startRaceCovered();
  try {
    resultsCam.reset(); RaceCeremony.resetLive(); Screens.go("results", true); clearTimeout(flybyBuildTimer); _menuGate.generation++;
    setState("menu", "sheet-start"); if (soundOn) GameAudio.startMusic(-1);
    const def = Tracks.LIST[trackIdx];
    if (track && def && builtWorldFits(def)) { _menuGate.track = track; _menuGate.ready = menuKey(trackIdx); }
    raceIntro(startRace);
  } catch (e) { Log.warn("game", "pre-race screen failed — starting straight away", e); cancelIntro(); loadingScreen.stop(); return startRaceCovered(); }
}
// An intro abandoned in the menu (its request went stale) must not leave a bare page: raceIntro hid the title.
function titleIfBare() { sheetRelease(false); if (state === "menu" && els.overlay.hidden && document.querySelectorAll(".screen:not([hidden])").length < 1) realRace.stop(), Screens.go("overlay"); }   // stop: no quit follows, so a staged real race or THIS WEEKEND event gives the settings back here
// START RACE / PRACTICE START FROM RACE SETTINGS (_introSheet). The sheet stays up
// with PREPARING… while a warm compiles or the first garage frame presents — then
// studioShown hides it for the drive-out. The race card arrives with the flyby,
// not before the garage leave. A warm compiling at the tap owns the renderer
// (TLX presents nothing, 1-4 s on a real GPU): waited out under the sheet, bounded
// as awaitIntroWarm is. The menu's own build and warms stand down, as when the
// sheet closed.
function raceIntroFromSheet(go, sheet, btn) {
  if (_introSheet) return;   // already preparing (START is disabled: a synthetic second press)
  if (!sheet || !btn) { if (sheet) sheet.hidden = true; raceIntro(go); return; }
  const back = $("rs-cancel"), owner = _introSheet = { sheet, btn, back, label: btn.textContent };
  const practice = typeof UiExperience !== "undefined" && UiExperience.isPracticePick && UiExperience.isPracticePick();
  const entryTag = practice ? "practice" : (isTimeTrial() ? "tt" : "race");
  RaceEntryProfile.beginUi(entryTag);
  RaceEntryProfile.setProgressSink((label) => {
    if (_introSheet === owner && owner.btn) owner.btn.textContent = "PREPARING… " + label;
  });
  btn.disabled = true; btn.textContent = "PREPARING…"; if (back) back.disabled = true;
  clearTimeout(flybyBuildTimer); _menuGate.generation++;
  const failed = (e) => {
    if (_introSheet !== owner) return;
    Log.warn("game", "pre-race preparation failed", e); cancelIntro(); loadingScreen.stop();
    announce("PREPARATION FAILED — please retry", 5, "info");
  };
  const intro = () => { try { raceIntro(go); } catch (e) { failed(e); } };
  // A DAILY picked before LAZY_RACE_SESSION's hook ran the stub's no-op prepareDaily; the hook then moves
  // teamIdx/driverIdx/difficulty (entrySettings): the intro went stale, no garage-out (#3591). `records`, not the
  // global: the bundle reinjects SessionRecords before its hook swaps the instance (#5813).
  const sessionLate = typeof GarageDepartureMotion === "undefined" || typeof GarageDepartureWheels === "undefined"
    || (typeof daily !== "undefined" && daily.isActive() && daily.current().class === "standard" && !!(records && records._stub));
  try { if (!sessionLate && !(gfx.warming && (gfx.warming() || (gfx.warmQueued && gfx.warmQueued())))) { intro(); return; } } catch (e) { failed(e); return; }
  const n = ++_introRun;
  let settings = entrySettings();
  const live = () => n === _introRun && state === "menu" && settings === entrySettings();
  (async () => { try {
    if (sessionLate) { if (!(await ensureRaceSession())) throw new Error("Race session preparation failed"); if (_introSheet !== owner || n !== _introRun) return; settings = entrySettings(); }
    if (typeof RaceEntryProfile !== "undefined" && RaceEntryProfile.afterPaint) await RaceEntryProfile.afterPaint();
    if (await awaitIntroWarm(live)) intro(); else if (_introSheet === owner) { Log.warn("game", "intro released without a garage-out", { stage: "sheet:warm", state }); sheetRelease(false); }
  } catch (e) { failed(e); } })();
}
function raceIntro(go) {
  // The card is the whole screen: the Data Hub's JUMP IN closes a dialog that sat OVER the title, which then showed round the card.
  Screens.go("overlay", true);
  const built = _introKey; _introKey = "";
  if (!built && !menuWorld() && introBuild(go)) return;
  if (!built && menuWorld() && introWarm(go)) return;
  if (!built && introGarage(go)) return;   // reduce-motion too: the garage-out at its tuned pace, then card + flyby (never skip)
  // Strict: never raise the race/session card while a garage-out is still live.
  if (_studio) {
    const n = _studio.n, key = menuKey(trackIdx);
    const live = () => n === _introRun && state === "menu";
    studioReady(n);   // handed over prepared (afterGarageOut below)
    (async () => {
      try { await RaceEntryProfile.spanAsync("studioDone", () => studioDone(live, n)); afterGarageOut(n, key, go, true, live); }
      catch (e) { if (live()) { Log.warn("gfx", "garage-out wait failed", e); quitToMenu(); announce("PREPARATION FAILED — please retry", 5, "info"); } }
    })();
    return;
  }
  sheetRelease(true);   // no drive-out to give way to (or it ended, skipped or not): the flyby does
  const world = menuWorld();
  if (world) menuGridCars();
  // A REAL RACE grids from its script at the lights (RealRace.arm), not in the
  // order menuGridCars seats: no slot to frame, and a mid-race join or a replay
  // has no standing grid at all, so its grid shots go (withoutGrid below).
  const real = realRace.intro();
  if (real) FlybySeq.setPlayerSlot(null, (cars || []).length);
  // LIGHT THE FLYBY WITH WHAT THE MENU CHOSE, BEFORE IT STARTS. run() fires `go`
  // (startRace) "once the card is up", and startRace only reaches
  // applyRaceSettings() after loadTrack() and makeCars() — so the whole cinematic
  // played over a world nothing had lit for THIS session yet: pick dawn, watch a
  // day loading screen. The TIME chip only calls scheduleFlybyTrack(), whose
  // prep lights the chosen time only once its build lands (#10908). applyRaceSettings() is
  // idempotent by construction (every lighting-slider tick re-runs it), so this
  // costs one pass and startRace still re-applies after its rebuild.
  if (world) applyRaceSettings();
  // And fly the shots the EDITOR saved, for the same reason: a list edited in
  // the pause menu is only read here, so every run picks up the latest one.
  reloadFlybyShots();
  const planned = world && _menuFly && _menuFly.track === track && _menuFly.key === _menuGate.ready ? _menuFly.shots : null;   // planned in the menu (menuFinish)
  if (planned && flybyShots && JSON.stringify(planned) === JSON.stringify(flybyShots)) flybyShots = planned;   // loadSaved parses again: reuse identical authored shots and their plans
  _menuFly = null;   // one load's flyby: the next one varies again
  if (!flybyShots) flybyShots = planned || FlybySeq.vary(FlybySeq.DEFAULT, (Date.now() ^ (trackIdx * 2654435761)) >>> 0);   // a different flyby each load (never the sim RNG); an editor-saved list plays as authored
  if (flybyShots) flybyShots = FlybySeq.withoutSlot(flybyShots);   // nobody knows your slot on a random grid; a small grid has empty boxes
  if (flybyShots && real && (real.watch || real.startLap > 1)) flybyShots = FlybySeq.withoutGrid(flybyShots);
  const info = loadingInfo();   // before the duration: a real race's read (info.readMs) may stretch the flyby
  // Habitual short flyby only after the backend's warm is done — shortening into
  // a still-compiling first frame was a freeze under a shorter card.
  const flyMs = loadingScreen.nextFlyMs(info.readMs, info.warmReady = !(gfx && gfx.warming && gfx.warming()));
  FlybySeq.setDuration(flyMs);   // plan every pan for the seconds this run has
  if (world) FlybySeq.warm(track, flybyShots);   // plan the opening shots now, the rest in slices before their cuts
  FlybySeq.reset();   // this run's shot 0 is a cut, not a glide from wherever the camera was
  // SwiftShader / llvmpipe: the loading flyby compiles and draws the whole circuit again
  // behind the race-settings sheet (18-30 s of frozen UI with no visible progress).
  // Hardware keeps the cinematic; software GL takes the screen's no-world path: the
  // short race card (it names the event), no flyby, no read — then startRace().
  // Players and harnesses alike: a harness-only card would test a path no player sees.
  let forceSoftwareFlyby = false;
  try { forceSoftwareFlyby = typeof DevFlags !== "undefined" && !!DevFlags.get("swFlyby"); } catch (_) { /* bench A/B */ }
  if (PerfGov.softwareRaster() && !forceSoftwareFlyby) info.hasWorld = false;
  (async () => {
    try {
      await RaceEntryProfile.spanAsync("flyby", async () => {
        await new Promise((resolve) => { loadingScreen.run(info, () => { resolve(); go(); }); });
      });
    } catch (e) { Log.warn("gfx", "flyby handoff failed", e); go(); }
  })();
}
/** WHAT THE LOADING SCREEN DESCRIBES: the circuit about to be raced, this
 *  session's settings, and whether there is a built world to fly over. Named
 *  rather than inlined at the one call above because the FLYBY EDITOR asks for
 *  the same object to preview the card against — and a second literal there
 *  would be a second description of the same race, free to drift from this one
 *  the next time a row is added to the card. */
function loadingInfo(q) {
  const t = Tracks.LIST[trackIdx], qual = q || isQuali() || gridFromQuali() && !quali.results(), real = realRace.intro();
  const out = {
    track: t, laps: drills?.laps() || (qual ? raceLaps : SeasonCal.lapsFor(raceLaps, season)),   // makeCars' lapsTarget (a sprint leg is shorter); a qualifying card keeps raceLaps; openQuali() passes `q`: it builds the card before it sets `session`, a spent classification still held
    gp: real ? real.title : SeasonCal.gpName(t),   // the 2026 REAL calendar renames two rounds (season-cal.js); a real race is its own event
    real,   // the Data Hub's real race (RealRace.intro): the event, whose car, from which lap — the announcer reads it
    weather: raceWeather, tod: raceTimeOfDay, sunset: raceTimeOfDay === "dusk" && !realRace.isActive() && !garageBuild.friend && !netPlay.active() && !qual && raceSettings?.rsTime() === "sunset",   // as SunsetProgress.applies(); tod lights the card
    // WHAT SESSION THIS IS, for the announcer (js/audio/announcer.js). It read
    // the same paragraph before a qualifying hour, a duel with a legend and a
    // Grand Prix, because none of this reached it.
    session, practice: isPractice(), duel: duelOn(), duelLegend, flow,
    // Only fly over a world that is actually built. A missed pre-build (a
    // circuit switched a moment ago, scenery still downloading) would put a
    // black hold where the cinematic should be, which reads as a hang.
    hasWorld: menuWorld(), shots: flybyShots, grid: (cars || []).map((c) => ({ code: c.code, colour: Teams.ink(c.team), isPlayer: c === player && FlybySeq.slotKnown() })),   // the card's grid graphic + radio check: menuGridCars() seated `cars` in grid order
    readMs: 0,
  };
  if (real && announcer.readMs) out.readMs = announcer.readMs(out);   // the race-so-far read: the flyby stretches to it (LoadingScreen.flyMsFor)
  return out;
}
// ACTIVE AERO activation zones (js/physics/aero-zones.js) — pure circuit geometry.
aeroZ = AeroZones.create(G, () => raceCtl.lowGrip());
// Tyre marks (js/fx/skidmarks.js) — self-contained ring buffer + batched draw.
skids = SkidMarks.create();
const carFx = CarFx.create(G, { skids });   // plank sparks + AI lock-up marks (js/fx/car-fx.js)
DrivingLine.setMode(store.get("drivingLine", "full"));
// What the ribbon builder needs from the engine: the centreline sampler and
// the STATIC curvature LUT (a render-only read — docs/PHYSICS.md §curvature
// reads), plus the same physics numbers the AI's brake targets use, so the
// braking zones it shows are the ones the field actually brakes in. Rebuilt on
// a circuit change, a driveTune.PACE change AND a car class change — DrivingLine caches by circuit id
// alone, so a new vTop needs the explicit reset() (the brake cue reads that
// same LUT). A new grip alone keeps the strip: regrip() moves its speeds and zones (#16369).
const _dlApi = { id: null, total: 0, track: null, sample: null, curvature: null, latMax: 0, downforce: 0, brake: 0, accel: 0, vTop: 0, grip: 1, drive: null };
function drivingLineApi(trk) {
  const drive = player?.tyreBaseMods?.drive || null;   // F2 / F3 / GT: their own grip, wing and brakes, as in the force model
  const wet = Math.round(trackWetness() * 20) / 20;   // 0.05 steps: new line speeds on a step or tread, never every frame
  const grip = TyreModel.weatherGrip(TyreModel.treadOf(player, raceWeather, wet), wet, raceWeather);
  const fresh = _dlApi.track !== trk || _dlApi.vTop !== vTop() || _dlApi.drive !== drive;
  if (fresh || _dlApi.grip !== grip) {
    _dlApi.id = trk.def.id; _dlApi.total = trk.total; _dlApi.track = trk;
    _dlApi.sample = (s, out) => Tracks.sample(trk, s, out);
    _dlApi.curvature = (s) => Tracks.curvature(trk, s);   // wraps s itself
    _dlApi.lineAt = trk.line ? (s) => TrackLine.at(trk, s) : null;   // the baked racing line the AI drives
    _dlApi.drive = drive; _dlApi.latMax = LAT_MAX * (drive?.cornering ?? 1); _dlApi.downforce = DOWNFORCE * (drive?.aero ?? 1); _dlApi.brake = BRAKE * (drive?.braking ?? 1) * grip;
    _dlApi.vTop = vTop(); _dlApi.accel = aTop(); _dlApi.grip = grip; if (fresh) DrivingLine.reset(); else DrivingLine.regrip(_dlApi);   // vTop and aTop both move with driveTune.PACE
  }
  return _dlApi;
}
const rivalAudio = audioHandle(RivalAudio.create(G));   // the field around you, for GameAudio.setRivals (a handle: adopted after ensureAudio)
const carSfx = audioHandle(CarSfx.create(G));           // tyre scrub, lock-up, surface, pit limiter (a handle: adopted after ensureAudio)
// Photo mode (js/camera/photo-cam.js) and lighting tuner (js/lighting/tuner-panel.js).
const photomode = Photomode.create(G, { photoState }), { updatePhotoCam, exitPhotoMode } = photomode, { refreshLightTunePanel, closeLightTuner } = LightingTunerDoor.create(G, { photoState });
// CAMERA TUNER panel UI (js/camera/tuner-panel.js) — per-camera-mode framing offsets.
// One pooled { track, car }: CamTune.contextShared copies the fields at once, so a fresh literal per read was garbage (#15031).
const _camCtx = { track: null, car: null };
CamTune.bindContext(() => {
  _camCtx.track = G.track?.def?.id;
  _camCtx.car = ((G.state === "race" || G.state === "count") && G.player?.team?.id) || Teams.LIST[G.teamIdx]?.id;
  return _camCtx;
});
const { closeCamTuner } = CamTunerPanel.create(G);
// FLYBY SHOT EDITOR panel UI (js/camera/flyby-panel.js) — authors the pre-race
// shot list; previews through __apex.flybyCam, touches no render-path state.
const flybyPanel = FlybyPanel.create(G);
reloadFlybyShots();          // the menu's warm-up frames fly the saved list too
// Steering-tuning sliders + presets (js/input/steer-tuning.js).
SteerTuning.create(G);
// Rapier debris side-world (js/physics/debris-world.js) — render-only, opt-in,
// inert (a single boolean check) unless enabled via apex26.debris/__apex.debris.
DebrisWorld.create(G);
// R2/R3/C1 bounded-takeover incident sim (js/physics/incident-sim.js) — the ONLY
// additive-Rapier layer allowed to move a car, and only inside a bounded,
// flagged, fallback-guarded window (extends the sacred xPinned + (prog,x)
// exceptions). Inert (owns() is a Set read) unless a flag is on AND the debris
// side-world is live. DEFAULT ON per feature (apex26.r2Airborne/r3Contact/c1Pileup).
const incidentSim = IncidentSim.create(G, c => { if (c.human && c.isPlayer && isQuali() && c.lap >= 1) quali.markDeletedLap(c, qualiNet.hasArmed()); if (c.human && c.isPlayer) flyingStart.retry?.spoiled("crash"); },
  { onLineCross: onIncidentLineCross, trackFrom });
// THE RACE SCOPE (js/core/scopes.js, #6949): which transition clears what. The subsets differ ON PURPOSE —
// a restart never resets raceCtl (redFlagRestart continues the flag machine through raceCtl.rewound()),
// endRace clears raceCtl and hands takeovers back (#7077 K7), and quitToMenu's mid-quali IncidentSim hand-back stays a direct call before
// the field swap. Look modules up at call time: tests stub DebrisWorld.reset on the sandbox. The pass
// watches clear at the "grid" phase of a start (gridUp) and of a red-flag restart: one home. The debris prime of a start stays after makeCars.
// 'episode' is ONE registrant calling SimState.clear(G) (#6860 phase 2, decision B; #7931 m2) — WHAT is SimState's.
// results-cam stays FIRST (a montage / ceremony is restored before the field is replaced). Left explicit: director.reset (its setCamMode needs startRaceBody's state), resultsCam.reset in startRaceFromSheet / quitToMenu / garageBack (not whys, or ordered among menu teardown).
Scopes.register("race", { id: "tlx-mem-scope", on: ["start", "finish", "quit"], exit: (c) => globalThis.TLXShaders?.memScope?.set(c.why === "start" ? "race" : "home") });   // tlxMem scope rides the bus (#6958)
Scopes.register("race", { id: "results-cam", on: ["start"], exit: () => { resultsCam.reset(); RaceCeremony.resetLive(); } });
Scopes.register("race", { id: "incident-sim", on: ["start", "restart-red", "restart-declined", "finish"], touches: ["takeovers"],
  exit: () => IncidentSim.reset(), snapshot: () => { const s = IncidentSim.status(); return { owned: s.owned, count: s.count }; } });
Scopes.register("race", { id: "raceCtl", on: ["start", "finish", "quit"], touches: ["caution"],
  exit: () => clearRaceControl(), snapshot: () => { const i = raceCtl.info(); return { level: i.level, phase: i.phase, cause: i.cause }; } });
function clearRaceControl() { raceCtl.reset(); redOrder.clear(); }   // the raceCtl registrant and SimState's raceControl part
Scopes.register("race", { id: "debris", after: ["incident-sim"], on: ["start", "restart-red", "restart-declined"],
  enterOn: ["restart-red", "restart-declined"], touches: ["takeovers"],
  exit: () => DebrisWorld.reset(), enter: () => DebrisWorld.prime(),
  snapshot: () => { const s = DebrisWorld.status(); return { live: s.live, queued: s.queued, marbles: s.marbles }; } });
Scopes.register("race", { id: "race-cams", on: ["start", "quit"], exit: (c) => {
  if (typeof ExtraRigs !== "undefined" && ExtraRigs.resetAuto) ExtraRigs.resetAuto(G);
  if (c.why === "quit") realRace.stop();
} });
Scopes.register("race", { id: "pass-watch", on: ["start", "restart-red"], phase: "grid", touches: ["passes"],
  exit: (c) => { scWatch.reset(); blueWatch.reset(); yellowWatch.reset(); if (c.why === "start") Droplets.clear(); }, snapshot: () => ({ sc: scWatch.info(), blue: blueWatch.info() }) });   // a start also wipes the last race's drops, here where frame.rain is seeded (#14808)
Scopes.register("race", { id: "sim-state", on: ["episode"], exit: () => { if (typeof SimState !== "undefined") SimState.clear(G); } });   // LAZY_RACE_SESSION: unloaded = no race ran
// Car-to-car contact (js/physics/collide.js). collideFx stays here (shake /
// hit-stop are camera state) and rides in as the second argument, not a G member.
const collide = Collide.create(G, collideFx, (c) => realRace.owns(c));
// Two-player racing (js/net/netplay.js) and the VS FRIEND lobby
// (js/net/lobby.js) — LAZY_NET, so neither exists until ensureNet() runs.
// These are `let`, and every reader goes through the G.netPlay / G.netLobby
// GETTERS, so the swap below is invisible to all 25 call sites.
//
// THE STUBS ARE NOT PLACEHOLDERS, THEY ARE THE SOLO BEHAVIOUR. netPlay is
// called at 20 sites here and only three are `netPlay && …` guarded (tick() is
// in the frame loop), so an absent object is a crash mid-race — which is why
// this is a null object rather than 17 new guards. The values are the real
// module's answers with `active` false, and two of them are TRUE:
// ownsRaceControl/ownsClassification are `!active || role === "host"`, i.e. a
// game with no session owns everything. Returning false there would silently
// stop a solo race classifying its own result — the one mistake in this file
// that no crash would announce, and what net-stub-surface.test.mjs pins.
let netPlay = {
  active: () => false, owns: () => false, role: () => null,
  ownsRaceControl: () => true, ownsClassification: () => true,
  awaitingStart: () => false, awaitingResult: () => false, hostLeaves: () => false,
  friendRace: (_set) => false, rivalDriverIds: () => [], peerLaps: () => [], peerResult: () => null, lastResult: () => null,
  predict: () => null, status: () => ({ active: false, role: null }),
  tick: () => {}, stop: () => {}, hostStart: () => {},
  start: () => ({ ok: false, error: "no_net", message: "Multiplayer is not loaded." }),
  reportLap: () => {}, adoptOwnerPenalties: (_cars) => {}, penWire: (_c) => ({}), netOrder: (order) => order, reportCaution: () => {},
  reportQuali: () => {}, reportQualiLive: () => {},
  sendEvent: () => false, onEvent: () => false,
};
let netLobby = {
  // wire() is called at boot and open() from VS FRIEND. Inert wire() is
  // correct: there is no #vsfriend handler to bind until the real lobby lands,
  // and ensureNet() calls the real wire() before it hands over.
  wire: () => {}, open: () => {}, close: () => {}, cancel: () => {},
  abortQuali: () => {}, qualifying: () => false, roomChanged: () => {}, setReady: () => {},
  peerSeats: () => [], roomState: () => ({ open: false, role: null, peers: [] }),
  status: () => ({ role: null, connected: false }),
  reportQuali: () => {}, reportQualiLive: () => {}, openFromUrl: () => false,
};
// C2 visual suspension (js/physics/body-attitude.js) — render-only cosmetic chassis
// pitch/roll/heave springs; DEFAULT ON, disable via apex26.bodyAttitude/__apex.bodyAttitude.
const bodyAttitude = BodyAttitude.create(G);
RaceEntryProfile.bindGame({ state: () => G.state, loadPhase: () => loadingScreen.phase() });   // LazyBundles binds visor optics after the race-session payload loads.
// MUSIC & SOUND panel (js/audio/panel.js) — the mixer screen, the ♪
// master button and the audio-settings persistence. create() wires the DOM;
// init() runs at the boot-restore position near the end of this file.
const audioPanel = audioHandle(AudioPanel.create(G));   // stub at boot; the real panel is adopted onto it after ensureAudio

function cssCol(c) { return "rgb(" + (c[0] * 255 | 0) + "," + (c[1] * 255 | 0) + "," + (c[2] * 255 | 0) + ")"; }
// Arm-then-confirm for destructive buttons (career DELETE?, livery ✕, mid-season
// APPLY): the one home is Dom.armConfirm (js/ui/dom.js, #9576 m1).
function armConfirm(btn, armedText, action) { return Dom.armConfirm(btn, armedText, action); }

// Every menu layer, gone. Until multiplayer, startRace() could name the three
// screens a race is reachable FROM, because the player pressing GO was
// standing on one of them — but in a VS FRIEND race the HOST owns lights-out,
// so the guest can be anywhere when it lands, and any fixed list silently
// falls off the next screen. So this asks the DOM which layers exist: `.screen`
// is what every full-screen menu and modal is marked with; #overlay (the
// title screen) and the two tuner panels predate the class and are named
// individually. closeRaceSheets() is that sweep for EVERY race→menu edge (quit,
// RESUME, the quali sheet): their hand lists each missed one — SETTINGS with a
// key capture armed, STANDINGS, HOW TO PLAY, the pit garage — over the title.
// #loading is its owner's (loadingScreen.stop() clears its timer as well).
function closeRaceSheets() {
  SettingsNav.invalidate();
  if (typeof Captions !== "undefined") Captions.clear();   // the spotter strip sits outside #hud
  if (keyBinds) keyBinds.disarmAll();   // closeSettings()' non-DOM half: an armed key/pad capture or the wheel wizard
  for (const el of document.querySelectorAll(".screen")) if (el.id !== "loading") el.hidden = true;
  for (const id of ["pm-settings-index", "advanced", "audioset", "lighting", "camtune", "flyby"]) { const el = $(id); if (el) el.hidden = true; }
  setupCam.cancelArrival(); setupPreviewOn = false; _menuGate.garageCold = false; pitWorkSpec = null; garageReturn = "select";   // the garage turntable draws over what comes next, and a "pit" DONE runs closePitWork()
}
function clearMenuScreens() {
  cancelIntro();
  // Disarm the loading screen BEFORE the sweep hides it: it holds a pending
  // timer that would otherwise fire its build callback into a running race.
  loadingScreen.stop();
  FlybySeq.cancelWarm();   // and the flyby's unplanned shots: they would only stall the countdown
  closeRaceSheets(); Screens.go("overlay", true);
  raceSettings.setNetRoom(false);   // nothing to go back TO any more: the room this came from is now a race
}

// The mql is only the CHANGE TRIGGER; ACTIVE is read off computed display so
// css/overlays.css owns the condition; this query must equal that rule's or a crossing is missed (#15544).
const rotateBlockMql = window.matchMedia ? matchMedia("(orientation: portrait) and (pointer: coarse) and (max-width: 743px) and (max-height: 956px)") : { matches: false };
function syncRotateBlocker(moveFocus) {
  const box = $("rotate-device"); if (!box) return false;
  // Measured WITHOUT css/responsive.css's pause-card rule (body.rotate-measure):
  // that rule hides the gate while the card is up, and the card is what this
  // function decides to hide — read through it, the gate could never return.
  // Guard when there is no document (node VM harnesses / photomode-hold).
  const body = typeof document !== "undefined" ? document.body : null;
  if (body) body.classList.add("rotate-measure");
  const active = getComputedStyle(box).display !== "none";
  if (body) body.classList.remove("rotate-measure");
  box.setAttribute("aria-hidden", String(!active));
  // The HUD, touch docks and race buttons sit UNDER the blocker: inert drops them from tab order and AT (#13926).
  // Lift only the inert this set (_rotInert): compat recovery and survey-hud own #hud.inert too.
  for (const el of [...["hud", "pausebtn", "btn-cam", "hud-restore"].map($), ...(body?.ownerDocument?.querySelectorAll?.(".dock-grp") ?? [])]) {
    if (!el) continue; if (active && !el.inert) { el.inert = true; el._rotInert = true; } else if (!active && el._rotInert) { el.inert = false; el._rotInert = false; }
  }
  if (active && typeof DockLayout !== "undefined") DockLayout.cancelArrange?.();
  // The pause CARD and an active blocker never share the screen. #pausemenu is
  // a modal <dialog> (TopModal), so left open it sits in the top layer ABOVE
  // the z-9000 blocker — visually over it, and refusing focus to anything
  // outside itself: the OPEN CONTROLS roundtrip landed on RESUME instead of
  // back on the blocker's button. `paused` survives; the card returns the
  // moment the blocker leaves (rotate to landscape mid-pause and it is there).
  // Pause a live race behind the blocker so the field and touch auto-throttle stop.
  // rotateBlockMql as well as the box: a DOM with no stylesheet (the node
  // game-vm harness) reads every display as shown, and would pause every race.
  if (active && rotateBlockMql.matches && !paused && (state === "race" || state === "count") && !netPlay.active()) setPaused(true, "rotate-block");
  // A friend race runs on without the player: turning the phone releases the blocker's own pause. CONTROLS hides the
  // blocker too, so it waits for that sheet to close, and never while the phone is still upright (#16304).
  const helpOpen = body?.classList.contains("rotate-help-open");
  if (!rotateBlockMql.matches && paused && rotatePauseOnly && !active && !helpOpen && garageBuild.online()) setPaused(false, "rotate-ok");
  if (paused && !(garageReturn === "pit" && !$("carsetup").hidden)) {
    // ARRANGE temporarily hides Settings. Reopening Pause would cancel the editor on rotation. lt-open: a docked tool is up (#14772).
    // #16432: a sheet opened from the card (any other modal .screen, asked of the DOM as closeRaceSheets does) or INSTANT REPLAY keeps the screen too.
    const sheet = [...(body?.ownerDocument?.querySelectorAll?.("dialog.screen") ?? [])].find((el) => !el.hidden && el !== els.pausemenu);
    const hide = active || photoState.mode || body?.classList.contains("lt-open") || !!body?.hasAttribute("data-hud-arrange") || !!body?.hasAttribute("data-dock-edit") || els.pmsettings?.hidden === false || replayBuf.isScrubbing() || !!sheet, was = els.pausemenu.hidden, ae = body && document.activeElement;
    // Focus survives the round trip: remember the control the card loses (kept on the card), restore it when the card returns
    if (hide && !was && ae && els.pausemenu.contains(ae)) els.pausemenu._back = ae;
    // Whatever closes that sheet (its button, Escape, the pause key) brings the card back.
    if (sheet && !sheet._cardMo) (sheet._cardMo = new MutationObserver(() => { if (sheet.hidden && paused && els.pausemenu.hidden) syncRotateBlocker(true); })).observe(sheet, { attributeFilter: ["hidden"] });
    Screens.go("pausemenu", hide); if (!hide && !(helpOpen && garageBuild.online())) rotatePauseOnly = false;   // the card was seen: it is the player's pause now (under CONTROLS it was not)
    const el = !hide && was && els.pausemenu._back; if (el) { els.pausemenu._back = null; requestAnimationFrame(() => { if (!els.pausemenu.hidden && el.isConnected && !el.disabled && !el.closest("[hidden]")) el.focus(); }); }
  }   // Settings keeps the foreground after rotation; the pit garage owns its pause (setPaused)
  if (active && moveFocus) requestAnimationFrame(() => {
    const first = $("rotate-controls"); if (first && getComputedStyle(box).display !== "none") first.focus();
  }); return active;
}
rotateBlockMql.addEventListener?.("change", () => syncRotateBlocker(true));
const CTX_LOST_NOTICE_KEY = "apex26.ctxLostNotice";
const CTX_LOST_NOTICE_MSG = "Graphics reset — retrying with lighter settings";
function stashCtxLostNotice() {
  try { sessionStorage.setItem(CTX_LOST_NOTICE_KEY, "1"); } catch (_) { /* blocked storage: quit still lands on the menu */ }
}
function quitToMenuAfterCtxLost() {
  clearRaceEntrySoften();
  stashCtxLostNotice();
  if (gfxContextLost() && typeof GfxEscalation !== "undefined" && GfxEscalation.stashInPageRecoverFlags) GfxEscalation.stashInPageRecoverFlags();
  loadingScreen.stop();
  quitToMenu();
  try {
    resetSetupCam();
    spMeshBust();
    garagePre.release();
    _menuGate.warm = 0;
    _menuGate.garageWarm = 0;
    _menuGate.garageReady = false;
    _carWarm.busy = false;
    if (gfx && gfx.invalidateSoftPresent) gfx.invalidateSoftPresent();
    curtain.shown("menu", "ctx-lost");
  } catch (_) { /* harness: recovery must not throw over teardown */ }
  if (typeof restoreMenuAfterGraphicsReset === "function") restoreMenuAfterGraphicsReset();
  if (typeof showCtxLostNotice === "function") showCtxLostNotice();
  else if (typeof announce === "function") announce(CTX_LOST_NOTICE_MSG, 5, "info");
}
if (typeof GfxEscalation !== "undefined" && GfxEscalation.registerMenuRecover) {
  GfxEscalation.registerMenuRecover(quitToMenuAfterCtxLost);
  installRaceEntrySoften();
}
// A quit from under the pit garage (WORK ON CAR, then any path to quitToMenu) takes the garage down
// with the race: left open, the title showed RETURN TO RACE, whose closePitWork charged a dead race.
function quitToMenu() {
  const settleNow = arguments[0] === true && soloPlayerDone();   // explicit portrait EXIT settles this frame
  if (!settleNow && !frozen && !gfxContextLost() && soloPlayerDone() && !postFinishWait(1)) {
    if (!pendingFinishQuit) announce("SETTLING FINISH — RETURNING TO MENU", 4, "info");
    pendingFinishQuit = true;
    setPaused(false, "restart");   // normal physics gives runners their corrected-time opportunity ("restart": no 3-2-1)
    if (!paused && !document.hidden) return;   // the rotate blocker re-paused (portrait) or the tab is hidden: physics never steps, so quit now (#5027)
  }
  pendingFinishQuit = false;
  clearRaceEntrySoften();
  Ghost.flush(); ttGarageDoor(false);
  cancelIntro(); const then = qThen; qThen = null;
  if (typeof MenuTeardown !== "undefined") MenuTeardown.beginQuit();
  Screens.go("pausemenu", true);
  Input.unlockLandscape();
  _menuGate.warm = 0; _menuGate.garageWarm = 0; _menuGate.track = null; _menuGate.ready = _menuGate.done = ""; _menuFly = null;
  resultsCam.reset(); RaceCeremony.resetLive(); replayBuf.release();
  if (raceMessageHistory) raceMessageHistory.clear();
  if (typeof InputGhost !== "undefined") InputGhost.flush();
  photoStudio?.close(false); uiExperience?.stopHome();
  sessionEntry.cancel();
  qualiSheet.close();
  announcer.stop();   // results commentary must not outlive the race
  feel.shake = 0; feel.hitStop = 0;
  const out = state === "race" && session === "race" && netPlay.hostLeaves() && skipToResults(1, 1);   // the result goes out before the link closes (#16372)
  PerfGov.sentinelArm(false); netPlay.stop("local"); hideCamPicker();   // inactive: forgets a stale disconnect reason
  endTrial("Session ended before attempt completed");
    // Pit quit uses DONE's close while garageReturn is still "pit" (no menu plate). Price and return stay here: a leftover "pit" DONE would start the engine.
    if (garageReturn === "pit") { leaveGarage(); pitWorkSpec = null; garageReturn = "select"; }
  // A mid-quali quit: the 1-car trim is not the menu's field. A takeover is keyed by the TRIM's index, so it is
  // handed back before the swap; after it, index 0 named the full field's first car (perf-debug-e5b2).
  if (qualiField) { try { IncidentSim.reset(); } catch (_) { /* module absent */ } cars = qualiField; qualiField = null; }
  const forgetGp = !isChampionship() && !!season && season.qualiMode === "gp";   // read before setFlow: a one-off weekend ends here (RACE AGAIN never passes)
  closeLightTuner(false); closeCamTuner(false); flybyPanel.closeFlyby(false); exitPhotoMode();
  quali.clear(forgetGp); oneOff.back = null; oneOff.engine = "";   // memory only
  quali.endGpWeekend();   // a one-off GP's cut-lap stamp ends with its weekend (#10269 m3)
  qualiNet.clearPeers();
  qualiNet.hasArmed() ? qualiNet.resetOnQuitWithCancel(isQuali() && state === "race") : qualiNet.resetSoft();
  stormFx._ltBase = null; stormFx._ltFlash = 0;   // the lightning's saved race base is not the menu's
  // THE PRE-RACE SCREEN OUTLIVES A FAILED START without this: its only other
  // stop is clearMenuScreens(), which startRaceBody() reaches near the END of
  // its work, so a throw before that lands in startRace()'s `.catch` here and
  // left the flyby active() for the session — capture listeners attached, and
  // menuBlank and the per-car draw break both gate on !active(). Idempotent.
  loadingScreen.stop();
  if (out || skipToResults(true, settleNow)) { resultsCam.reset(); RaceCeremony.resetLive(); replayBuf.release(); announcer.stop(); }   // a finished player's result is settled before the session is dropped
  setState("menu", "quit"); netPlay.friendRace(garageBuild.friend = paused = false); releaseFieldScratch(true); try { Scopes.exit("race", { why: "quit" }); } catch (e) { Log.error("game", "quit scope", e); } wxArc.endSession(); daily.stop(); flyingStart.stop();   // no SC/VSC (or a half-run weather arc) left flying for the next race; a throwing scope registrant is logged, the teardown still finishes (#10315)
  drills?.end("quit");
  // A netplay lights-out instant is consumed by the countdown (the
  // `netStart = null` at its end). Quitting BEFORE that consumption stranded
  // it, and the next SOLO race read an `at` already in the past: countT
  // jumped past the lamps and the race began with no countdown at all.
  netStart = null;
  $("quali").classList.remove("q-done"); document.body.classList.remove("in-race", "rotate-help-open");
  syncRotateBlocker(false);
  dropRaceWake();
  setHudUserHidden(false);   // clear clean-screen mode on exit
  els.hud.hidden = true; els.lights.hidden = true; els.pausebtn.hidden = true;
  if (els.btnCam) els.btnCam.hidden = true;
  closeRaceSheets(); banner.clear();   // the announce drain has no state gate: a queued race message re-showed itself over the title screen
  // ...and the RADIO around that card. Its bed was stopped only by RadioVoice's
  // #announce observer, which is the VOICE's teardown and does not exist at all
  // on a browser with no speechSynthesis — so quitting mid-transmission left the
  // hiss running over the title screen. The sting is GameAudio's, so it ends here
  // with everything else rather than borrowing another module's lifetime.
  // Spotter pack is not RadioVoice.current — hiding #announce never pack.stop()s
  // it; update() never reaches raceRadio after state=menu. halt() cuts every channel.
  radioVoice.halt(); radioVoice.flushDecoded();   // decoded PCM goes with the race (#4676)
  GameAudio.radioStingStop();
  $("advanced").hidden = true; $("lighting").hidden = true; $("audioset").hidden = true;
  Screens.go("overlay");
  showTouchControls(false);
  GameAudio.stopEngine(); GameAudio.setSkid(0); GameAudio.stopRain();
  practiceMode = false; coach.releasePracticeWorlds();
  Particles.rainShow(false); Particles.clear(); Droplets.clear();
  if (soundOn) GameAudio.startMusic(-1);
  consumeGhostHash();
  if (typeof MenuTeardown !== "undefined" && MenuTeardown.deferQuitTail(() => MenuQuitTail.afterOverlay(forgetGp), then)) return;
  MenuQuitTail.afterOverlay(forgetGp);
  if (typeof MenuTeardown !== "undefined") MenuTeardown.endQuit();
  if (then) then();
}


// ---------- per-frame update ----------
// Reusable rank buffer — refilled and sorted each physics step (up to 5x per
// rendered frame) so we don't allocate a fresh array via cars.slice() each time.
const ranked = [], parked = [], _stopped = [], stillCars = [], _colField = [];   // _colField: ranked + parked for resolveCollisions, refilled (was ranked.concat(parked) per step, PP-8)
// Progress order, descending, by STABLE insertion: the order ranked.sort((a, b) => b.prog - a.prog) gave from the same
// input, without the work array both V8's and JSC's Array.prototype.sort allocate per call (CPU-HUNT-2026-10-24 C1).
function rankByProg(a) {
  for (let i = 1; i < a.length; i++) { const c = a[i], p = c.prog; let j = i - 1; while (j >= 0 && a[j].prog < p) { a[j + 1] = a[j]; j--; } a[j + 1] = c; }
}
// The same STABLE in-place insertion for a comparator (equal keys keep input order, as Array.prototype.sort does), so
// the post-flag finisher sort allocates no work array either (#12688 R3).
function sortStable(a, cmp) {
  for (let i = 1; i < a.length; i++) { const c = a[i]; let j = i - 1; while (j >= 0 && cmp(a[j], c) > 0) { a[j + 1] = a[j]; j--; } a[j + 1] = c; }
}
// AFTER THE FLAG a finished car keeps accruing prog in coast(), so a later but faster finisher out-progressed an
// earlier one and took its c.rank (the HUD position, the relative board). The finishers' rank SLOTS are handed
// back out in classification order (RaceControl.finishOrder: laps, then the clock); running cars keep theirs and
// `ranked` stays in progress order (collisions and traffic scans read it). PERF-HUNT-4 B-F2.
const _finRanked = [];
function rankFinishers() {
  sortStable(_finRanked, RaceControl.finishOrder);
  for (let i = 0, k = 0; i < ranked.length; i++) if (ranked[i].finished) _finRanked[k++].rank = i + 1;
}
// A finished race's cars hold their track (car._lk.track): step scratch that outlives the race kept it in the heap (LIVE-MEMORY-H12-2026-10-20).
// Cutting _lk.track (a cache: lk.track !== track rebuilds it) leaves any other stale scratch holding a car, not a circuit.
function releaseFieldScratch(quit) {
  if (quit && typeof HudReadouts !== "undefined") HudReadouts.gaps.reset();
  ranked.length = parked.length = _stopped.length = stillCars.length = _colField.length = _finRanked.length = 0; Collide.releaseArcBuckets(); collide.releaseTrack(); mirrorPass.releaseTrack(quit); pits.releaseTrack();
  _wallCtx.track = null; _tfSamp.track = null; _tfSamp.s = _tfSamp.px = NaN;
  for (let i = 0; i < cars.length; i++) if (cars[i] && cars[i]._lk) cars[i]._lk.track = null;
}
// Live weather (setWeatherLive/setTimeOfDay) and the dynamic weather arc live in
// js/race/weather-arc.js — WeatherArc.create(G, deps), wired as `wxArc` above.

const _engArg = {};  // setEngine reads synchronously; update() writes every field before each call
let _audioParamStep = true, _stepOwed = 0;   // tickBody clears it on all but a frame's last physics step; _stepOwed: seconds of this frame still unsimulated after this step
const _engAcc = { dt: 0 };   // the local car's sim time since the engineer last listened (S8: once per frame)
// S8 presentation dt; stamp null until first flush (0 would latch harness coach.update loops).
const _s8Pres = { dt: 0 }; let _s8Stamp = null;
function update(dt) {
  // No world: a stepped/worker race switch dropped it (dropTrackWorld) and is still building.
  // tickBody gates on it too; this covers __apex.step() (bug hunt 3 K1/X2).
  if (!track) return;
  // Camera cycling works during the countdown and the race (set your view before
  // lights-out). Edge-triggered via the C key or the CAM button.
  if (state === "race" || state === "count") { if (Input.consumeCameraCycle()) cycleCam(); if (Input.consumeCameraMenu()) showCamPicker(); }   // held pad / phone CAM: the picker (#6271)
  realRace.update(dt);   // every state: it arms in the countdown, places a mid-race jump-in on the first green frame, steps the script in the race, and stands down at the results
  flyingStart.update(dt);   // qualifying and time trial: a rolling start in place of the gantry (js/race/flying-start.js)
  /* MANUAL RECOVER. The auto-rescue only fires on its own terms (held throttle
     and no movement, wrong way, off-track for long enough), so a car wedged
     somewhere it considers fine — nose-in against a barrier, facing the right
     way, technically moving — had no way out but RESTART. R is the near
     universal bind for this across Forza, PolyTrack and Slow Roads.
     Race only: there is nothing to recover from during the countdown, and the
     same call mid-count would hand the player a free re-place on the grid. */
  if (state === "race" && Input.consumeRecover() && player && !player.retired && !realRace.owns(player)) {
    // A saved practice checkpoint makes RECOVER the driver's TRY AGAIN; coach.retry() is false everywhere else. In a LEARN drill with a pinned start it is that start (#14513).
    // No banner for a recovery: rescuePlayer() is the one place it is reported, so one keypress never gets
    // the same word from two speakers (COACH and RADIO). A pit refusal shows nothing else, so it says so (#16332).
    // Pit lane / box: x = 0 would strand the car on the racing surface, still pitState lane/box (as the auto-rescue refuses).
    // Log only a recovery that happened: a refused press logs why, so "recover did nothing" triage reads true (#12688 R4).
    const no = coach.retry({ drill: !!drills?.active() }) ? "coach retry" : playerForces.recoverBlocked(player, pits.inLane(player)) && (player.pitState === "box" ? "box" : "pit");
    if (!no) rescuePlayer(player); else if (no !== "coach retry") announce("NO RECOVERY IN PIT " + (no === "box" ? "BOX" : "LANE"), 1.6, "race");
    Log.info("game", "manual recover" + (no ? " refused: " + no : ""));
  }
  if (state === "count") {
    if (feel.countHold || drills?.active()?.staging) return; // entry warms / rolling start
    // In a session the countdown is driven by the SHARED clock rather than by
    // accumulated dt, and the random hold is dictated by the host. Both matter
    // for fairness: accumulating dt independently lets the two grids drift
    // apart by however long the handshake took, and an independently rolled
    // hold would give one driver lights-out before the other. netStart pins
    // the exact moment both cars are released. Solo, this branch never runs.
    if (netStart) {
      feel.startHold = netStart.hold;
      countT = (COUNTDOWN_S + feel.startHold) - (netStart.at - netStart.now()) / 1000 - _stepOwed;   // THIS step's moment: green on a multi-step frame's first step put raceT ahead
    } else if (netPlay.awaitingStart()) {
      // NOBODY COUNTS DOWN UNTIL THE MOMENT IS NAMED.
      //
      // Falling through to `countT += dt` here meant a peer ran an entirely
      // independent countdown, with its own random hold, from whenever its own
      // lights appeared — which is precisely what netStart exists to prevent.
      //
      // Both roles hold, not just the guest. The host names the moment itself,
      // but not until every guest reports its circuit built, and a host that
      // free-ran until then would be SEVERAL LAMPS INTO the sequence when the
      // shared instant finally arrived. countT would drop backwards, lightsLit
      // is monotonic, and the gantry would sit frozen mid-count before
      // resuming. Deriving both sides from the one instant is the whole point.
      //
      // The wait is real on the host — it lasts as long as the slowest guest's
      // circuit build — so say so rather than showing a dead gantry. It decays
      // and hides itself once netStart lands.
      // The card refreshes every ANN_MIN_S; its squelch and speech only on the first show and then every 30 s.
      if (banner.t <= 0) { const t = performance.now(), loud = !(t - announce._waitAt < 30000); if (loud) announce._waitAt = t; announce("WAITING FOR PLAYERS…", 1, "info", null, !loud); }
    } else {
      countT = StartLights.tape.count(countT, dt);   // += dt; a replayed start's lamps from its tape (#6860 phase 3)
    }
    const lit = Math.min(COUNTDOWN_S, Math.floor(countT)), due = netStart ? null : StartLights.tape.due();
    jumpStartPenalty.tickGrid(player);   // LIFT — WAIT FOR LIGHTS while a fined throttle is held (#5775 R7)
    if (lit > lightsLit) {
      // Light EVERY lamp up to `lit`, not just the newest. countT can advance
      // by more than one second in a frame — a networked countdown is pinned to
      // a shared instant rather than accumulated from dt, so a peer that was
      // busy building its circuit rejoins the sequence part-way through — and
      // lighting only children[lit-1] left the earlier lamps dark until green.
      for (let i = lightsLit; i < lit; i++) { StartLights.tape.lamp(i); if (els.lights.children[i]) els.lights.children[i].classList.add("on"); }   // a harness gantry may be short
      lightsLit = lit;
      if (soundOn) GameAudio.lightOn(lit - 1);
      if (lit === 1) Input.calibrate();
      // all five lit — a randomised hold, as in real F1: lights-out is a genuine reaction moment.
      // Credit past lamp 5 is time before it showed, never part of the hold (#14965 R3); without credit the min is a no-op.
      if (lit === COUNTDOWN_S && !netStart) { feel.startHold = 0.2 + simRnd() * 1.8; countT = Math.min(countT, COUNTDOWN_S + dt); }
    }
    if (lightsLit === COUNTDOWN_S && (due ?? countT > COUNTDOWN_S + feel.startHold)) {
      StartLights.tape.green();
      setState("race", feel.restartPending ? "restart-green" : "lights-out");
      GfxEscalation.resetReloadBudget();
      if (!feel.restartPending) { raceT = 0; netPlay.friendRace(netPlay.active()); }   // a red-flag restart resumes the clock the flag stopped
      launchT0 = raceT;   // …so the launch model measures from THIS green, not the first one
      // A NETWORKED RACE KEEPS WALL TIME from the shared green (netStart.at is
      // that instant on OUR clock), offset by the clock a red-flag restart resumes
      // from. raceT only summed simulated dt, which loses time to a backgrounded
      // tab (no frames — developer.chrome.com/blog/timer-throttling-in-chrome-88),
      // the 0.25 s dt clamp and the 5-step cap: a guest who switched apps for 5 s
      // crossed the line 5 s behind on the road and was classified 5 s AHEAD,
      // because finish times from two drifting clocks were compared as one.
      netGreen = netStart ? { base: netStart.at - raceT * 1000, now: netStart.now } : null;
      els.lights.hidden = true;
      for (const l of els.lights.children) l.classList.remove("on");
      netStart = null;              // consumed; never carry it into the next race
      // LOWERED BEFORE THE THROWABLE WORK BELOW, read from a local afterwards:
      // lightsOut() builds WebAudio nodes behind a guard that checks `ctx`
      // exists but not `ctx.state`, so a context the browser closed under us
      // threw and latched the flag — and stuck true it skips `raceT = 0` on
      // every later race and suppresses quali flying laps. Ledger 2026-09-22.
      const wasRestart = feel.restartPending;
      feel.restartPending = false;
      if (jumpStartPenalty.cueUp()) banner.clear();   // the grid cue is moot now: LIGHTS OUT! (or the fine) goes up at once
      for (const c of cars) jumpStartPenalty.tickAtGreen(c);
      // Nothing consumes RECOVER/shift/boost edges before green, so a tap on the grid fired at lights-out (a free ~58 km/h re-place, or 2nd gear with no drive).
      Input.clearDriveEdges();
      announce("LIGHTS OUT!", 1.4, "race");
      if (soundOn) GameAudio.lightsOut();
      // Qualifying normally never gets here: js/race/flying-start.js rolls the
      // car in at speed on the first countdown frame. Only a start it declined
      // reaches the gantry, and then the lap is driven from the line.
      if (isQuali() && !wasRestart) launchFlyingLap();
    }
    _gridIdleOpts.soundOn = soundOn; _gridIdleOpts.wet = isWetAt(); _gridIdleOpts.step = _audioParamStep;
    GameAudio.setGridIdle(player, _gridIdleOpts); return;
  }
  if (state === "results") return RaceCeremony.get()?.stepResultsField(cars, dt, updateCar, driveAudio);
  if (state !== "race") return;
  if (!realRace.owns(player)) raceT += dt;   // WATCH's transport owns its clock, including paused seeks
  if (netGreen && !netPlay.active()) netGreen = null;   // the rival left: a solo pause must not add its wall time on resume
  if (netGreen) {   // never BEHIND the shared clock at THIS step's moment, nor ahead: the stamp is the whole frame's (#14965 R1)
    const lost = (netGreen.now() - netGreen.base) / 1000 - _stepOwed - raceT;
    if (lost > 0 && lost < Infinity) { raceT += lost; for (let i = 0; i < cars.length; i++) if (!cars[i].finished && !cars[i].retired) cars[i].lapTime += lost; }   // dropped time is lap time too (R2)
  }
  // THE RED PROCEDURE ENDS EXACTLY ONCE, so its clean-up cannot ride on the
  // re-grid alone: takeRestart() consumes the request either way, and
  // redFlagRestart() declines once any car has finished — ordinary, not exotic.
  // That combination froze the field for RED_STOP+RED_HOLD, dropped to green
  // with the debris still there, and (finished never clears) raised the same
  // dead red every CAP_REARM_HOLD for the rest of the race. Ledger 2026-09-22.
  if (raceCtl.takeRestart()) {
    raceCtl.clearHold();            // both branches below clear the surface this tick
    if (redFlagRestart()) return;   // re-gridded, lights re-armed
    redOrder.clear();
    Scopes.enter("race", { why: "restart-declined" });   // IncidentSim, DebrisWorld (+ prime); raceCtl runs on
  }
  wxArc.tick(dt);   // dynamic weather progression (no-op unless an arc is armed)
  _atmo.tick(dt);   // the lighting cross-fade a weather-arc step started (no-op otherwise)
  checkRetirements(dt);
  if (typeof LastOut !== "undefined" && LastOut.tick(dt)) { RaceCeremony.want(true); G.endRace(); if (player && !player.retired && LastOut.run?.survivor() === player) player.finished = true; return; }   // LAST OUT (#9563): one car left ends the race, ceremony armed as at the flag; the winner is `finished` only AFTER settlement (it crossed no line), so the cooldown lap drives it
  // RETIREMENTS ARE NOT IN THE FIELD. Dropping them here is one exclusion that
  // does four jobs: the HUD position stops counting a parked car, the AI stops
  // treating it as a blocker, resolveCollisions leaves it where it was put, and
  // the overtake target walks past it — all of which would otherwise need their
  // own `c.retired` check and one of them would eventually be forgotten.
  // Refill by index before trimming. Clearing then pushing discards the backing store on V8.
  let nRun = 0, nFin = 0;
  for (let i = 0; i < cars.length; i++) if (!cars[i].retired) ranked[nRun++] = cars[i];
  ranked.length = nRun; rankByProg(ranked);
  for (let i = 0; i < ranked.length; i++) {
    ranked[i].rank = i + 1;
    if (ranked[i].finished) _finRanked[nFin++] = ranked[i];
  }
  if (nFin > 1) { _finRanked.length = nFin; rankFinishers(); }
  if (!isPractice() && !isQuali() && !realRace.owns(player)) {
    scPassCall(scWatch.tick(player, ranked, RaceControl.passLevel(player, raceCtl.level), 0));
    // Race only (TT/quali already gated): blue-flag compliance for the player.
    if (session === "race" && track) {
      _blueCtx.total = track.total; _blueCtx.vRef = vTop(); _blueCtx.caution = raceCtl.level; _blueCtx.owed = scWatch.owedN() + yellowWatch.owedN();   // the HUD's blue gate reads all three (#6630, #14808)
      blueFlagCall(blueWatch.tick(player, ranked, _blueCtx, dt));
    }
  }

  // Catch-up needs the leading active human. Scripted pace only needs the poses.
  const catchup = AiBand.mode() === "catchup";
  _leadHuman = null;
  // Traffic scans read last step's poses and passing-lane acceleration.
  // Reading neighbours as updateCar writes them made decisions depend on array order.
  for (let i = 0; i < cars.length; i++) {
    const s = cars[i];
    if (catchup && s.human && !s.retired && !s.finished && (!_leadHuman || s.prog > _leadHuman.prog)) _leadHuman = s;
    AiCorridor.snapshotTraffic(s);
  }
  // One wrap-aware fill for the whole field; each updateCar walks adjacent
  // buckets (plus extra for mirrorReach / OT window). Not a rank-neighbour
  // walk: a lapped car is a lap away in ranked[] and beside you on the road.
  if (track && ranked.length) Collide.fillArcBuckets(ranked, track.total, TRAFFIC_BUCKET_M, _snapProgOf);
  RaceControl.beginLineStep(cars, raceCtl.level !== RaceControl.RED); pits.stepBegin();
  let nParked = 0, nSlow = 0, nStill = 0;   // _stopped: crawling (AiDrive.slowHazard, #5330); stillCars: stopped or reversing (AiDrive.hazardStep, #14341), a hazard wherever the line goes (clean-room 39); both lists refill each step.
  for (let i = 0; i < cars.length; i++) {
    const o = cars[i];
    if (o.retired) { if (o.parkedOnRoad) parked[nParked++] = o; continue; }
    if (AiDrive.slowHazard(o, vTop())) _stopped[nSlow++] = o;
    if ((o.stillT = AiDrive.hazardStep(o.stillT, o, vTop(), dt, state === "race" && !o.finished)) > 0 && AiDrive.hazardFor(o, o.launchOn && !o.human)) stillCars[nStill++] = o;
  }
  parked.length = nParked; _stopped.length = nSlow; stillCars.length = nStill;
  _windStep.st = null;   // updateCar's Wind.sync, once per step (#3109 row 9)
  if (aiLod) aiLod.step(cars, state === "race" && session === "race" && !isPractice() && !netPlay.active(), raceCtl.level, raceT, player, track ? track.total : 0);
  PerfSpans.begin("ai"); raceCtl.stepGrip(true); try { for (let i = 0; i < cars.length; i++) updateCar(cars[i], dt, ranked); } finally { raceCtl.stepGrip(false); } PerfSpans.end("ai");   // per-car step: AI + player
  if (typeof AdaptiveAssists !== "undefined") AdaptiveAssists.tick();
  pits.stepEnd();
  if (!drills?.active() && jumpStartPenalty.reactWindowOpen()) { // this drill starts with both cars at speed
    for (let i = 0; i < cars.length; i++) jumpStartPenalty.tickReaction(cars[i]);
  }
  RaceControl.settleLineStep();   // finishers cannot be promoted to a new incident

  PerfSpans.begin("collide"); if (nParked) {
    for (let i = 0; i < nRun + nParked; i++) _colField[i] = i < nRun ? ranked[i] : parked[i - nRun];
    _colField.length = nRun + nParked; }
  collide.resolveCollisions(nParked ? _colField : ranked, dt); PerfSpans.end("collide");

  // Rapier debris side-world: reads car poses (kinematic mirrors), owns only
  // its own shards, writes NOTHING back to gameplay. Inert unless enabled.
  //
  // Incident sim (R2/R3/C1): preStep promotes any triggered takeover to a Rapier
  // dynamic body BEFORE the world steps (DebrisWorld then skips posing it);
  // postStep reads the 6-DoF pose back into the owned car(s) and hands each back
  // once it settles. postStep runs unconditionally so an in-flight takeover is
  // always progressed / degraded to bespoke, even if the side-world was just
  // disabled mid-incident.
  if (DebrisWorld.active()) {
    incidentSim.preStep(dt);
    DebrisWorld.step(dt);
  }
  incidentSim.postStep(dt);
  RaceControl.endLineStep(); if (RaceControl.takeFlagFell() && cmpAtFlag === null) cmpAtFlag = pits.twoCompoundApplies();
  // Judge the motion against the flag that governed it, before caution updates.
  // The pre-motion zero-dt sample primes new races; this sample also charges
  // final-step offences before any result/exit action becomes available.
  if (!isPractice() && !isQuali() && !realRace.owns(player)) scPassCall(scWatch.tick(player, ranked, RaceControl.passLevel(player, raceCtl.level), dt));
  if (pendingFinishQuit && postFinishWait(1)) { quitToMenu(); return; }

  // B1 — debris caution + driving coach + race radio: presentation only
  // (announce / audio). Once per FRAME on the last physics step with the
  // frame's summed sim dt — same pattern as engineer / _audioParamStep
  // (PERF-HUNT-2 S8). Modules also guard on G._s8Stamp so a second call in the
  // same frame is a no-op. carSfx stays per-step (edge detectors).
  _s8Pres.dt += dt;
  if (_audioParamStep) {
    _s8Stamp = (_s8Stamp == null ? 0 : _s8Stamp) + 1;
    updateCaution(_s8Pres.dt); coach.update(_s8Pres.dt); raceRadio.update(_s8Pres.dt);
    _s8Pres.dt = 0; drills?.tick();
  }

  // Race-control owns the finish policy as well as neutralisation rules. In a
  // human race an AI/other player crossing first must NOT start a 3.5 s result
  // countdown while somebody is still driving. The hard time cap remains the
  // bounded escape hatch for an unfinished or stale participant.
  // A red flag that can still restart (nobody has finished; redFlagRestart
  // declines otherwise) stays state "race" for RED_STOP+RED_HOLD, 14 s. The
  // countdown below would hit zero in that window and endRace() would run
  // before takeRestart() ever asked. Once anyone has finished the restart is
  // off the table and the countdown stands.
  if (raceCtl.level === FLAG.RED && !anyFinished() || drills?.active()?.result) resultT = 0;   // a LEARN medal card up: its buttons decide what follows, not the sheet (#14490)
  else if (resultT === 0) {
    postFinish.net = session === "race" && netPlay.active(); postFinish.solo = session === "race" && !postFinish.net && !realRace.isWatch();
    resultT = RaceControl.finishDelay(cars, raceT, lapsTarget, realRace.raceT0(), postFinish);
    // A GUEST holding the host's classification is done once ITS car is: its
    // view of the host's car can lag or disagree (a finish still in flight, a
    // pose lost to extrapolation), and waiting on that view meant the host's
    // race ended while the guest drove on to the 360 s/lap hard cap. lastResult(): the host filed it and left.
    if (resultT === 0 && player && RaceControl.isOut(player) && (netPlay.active() ? netPlay.peerResult() : netPlay.lastResult())) resultT = 0.5;
  }
  if (resultT > 0) {
    resultT -= dt;
    if (resultT <= 0) {
      // In a session the guest waits (briefly, and boundedly) for the host's
      // classification rather than publishing its own — see awaitingResult.
      if (netPlay.awaitingResult()) resultT = 0.05;
      else { resultT = 0; RaceCeremony.want(true); G.endRace(); return; }   // a natural flag arms the ceremony (default on; afterClassify gates eligibility, SKIP stays); G.endRace: RealRace's wrap
    }
  }

  // `&& player`, and it is not defensive noise: startRace already documents that
  // player can be null ("roster/team resolution miss") and guards ITSELF, but
  // this block dereferenced it unguarded — and startRace is now async (it awaits
  // ensureScenery), so there is a real window where update() ticks before
  // makeCars has run. A throw here is not a dropped frame: it escapes tick()
  // before the requestAnimationFrame re-schedule, so the render loop dies for
  // the rest of the session. Measured: __apex.race() + go() left the canvas at
  // ZERO draws a frame, permanently. docs/PERF-FINDINGS.md 2i.
  driveAudio();
}
function driveAudio() {   // the player's car and the field around it: the race step, and the driven cooldown lap's (#14756)
  // Continuous audio parameters (engine, skid, brake cue, rivals) are set on the
  // LAST physics step of a frame only: each call is a setTargetAtTime insertion
  // on the audio thread, and a 2-5 step frame on a slow device paid them 2-5x
  // for values only the last step's survive. carSfx keeps every step (edges).
  PerfSpans.begin("audio"); if (sfxOn() && player && _audioParamStep) {
    const revFrac = clamp((player.rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM), 0, 1);
    _engArg.slip = player.slipFactor ?? 1; _engArg.ax = player.axEstSm ?? 0; _engArg.axStd = aStd(_engArg.ax);   // braking stays absolute; the pull rides driveTune.PACE
    _engArg.onKerb = !!player.onKerb; _engArg.wet = isWetAt(player); _engArg.tow = player.towing || 0;
    // ERS state for the deploy whine: continuous, charge-scaled, part-flavoured.
    _engArg.deploy = player.deploying ? 1 : 0; _engArg.energy = player.energy ?? 1; _engArg.otOn = player.otT > 0; _engArg.ersDeploy = player.ersDeploy ?? 0.5;
    _engArg.throttle = player.throttleDemand ?? 0; _engArg.brake = player.brakeDemand ?? 0;
    _engArg.powertrain = player.tyreBaseMods?.drive; _engArg.spool = player.turboSpool || 0;
    _engArg.regen = player.ersRegen ?? 0.5; _engArg.manual = gearsManual(); _engArg.vTop = vTop();
    GameAudio.setEngine(revFrac, _engArg.deploy, player.offroad, clamp(player.speed / _engArg.vTop, 0, 1), player.gear, _engArg);
    // Squeal from the CAR's slip, via the same skidIntensity the marks and smoke
    // use, never the road's curvature (|k| * speed): that squeals every corner
    // whether or not the car is sliding and leaves a genuine slide down a
    // straight silent — the most audible arc-coupling in the game.
    GameAudio.setSkid(player.skidIntensity || 0, isWetAt());
    // THE BRAKING CUE. Driven from the sim tick and not the draw, because it is
    // the one part of the driving line that has to work with the line OFF — a
    // player who cannot read the ribbon is exactly who it is for. DrivingLine
    // supplies the urgency from the same over = speed/lineSpeed the shaders
    // colour with, so the beep and the red arrive together.
    // ONE producer: the slider cue (BrakeCue.tick) owns the pulse while it is on.
    if (state === "race" && DrivingLineOpts.brakeCue() && !BrakeCue.on()) GameAudio.brakeCue(DrivingLine.cue(Math.abs(player.speed), player.s) || 0);
    // The field around you: panned, distance-rolled and Doppler-shifted. Before
    // this there was no opponent audio at all, so a car alongside was silent.
    GameAudio.setRivals(rivalAudio.collect(player));
    rivalAudio.emitFieldSfx?.(player);   // Radio r9: AI lock-up / slide squeal
  } PerfSpans.end("audio");
  if (sfxOn() && player) carSfx.update(player);
}

// CarFields.warmDoubles: the named fields are born Double (a 0 default is a Smi; the first fraction re-mapped the object mid-race and deopted every optimized reader, PERF-HUNT-5).
const _aiBoost = CarFields.warmDoubles({ traits: null, energy: 0, otActive: false, kAhead60: 0, towCar: false, towGap: 0, towSpeed: 0, speed: 0, chaser: false, chaserGap: 0, chaserSpeed: 0, team: null, seat: 0, stats: null, ersDeploy: 0, ersRegen: 0, vTop: 0, trailT: 0, street: false, towVmax: 0, ourVmax: 0, ourPace: 0, towPace: 0 }, ["chaserSpeed", "trailT", "towVmax", "ourVmax", "ourPace", "towPace"]);
const _aiOtFire = CarFields.warmDoubles({ traits: null, blockerGap: 0, gapAhead: 0, roomL: 0, roomR: 0, speed: 0, aheadSpeed: 0, kAhead: 0, street: false, team: null, seat: 0, stats: null, other: null, vTop: 0, queueT: 0, blockerVmax: 0, ourVmax: 0, ourPace: 0, blockerPace: 0 }, ["blockerGap", "gapAhead", "roomL", "roomR", "speed", "aheadSpeed", "kAhead", "vTop", "queueT", "blockerVmax", "ourVmax", "ourPace", "blockerPace"]);
// AI lateral controller (updateCar, "--- lateral ---"): heading state, not a
// position P-loop. Tunables, not model numbers — see the block for the why.
const AI_PASS_LATCH_M = 16;    // m: the pass latch's window, read by BOTH ends. The release always
                               // dropped the latch past it; the engage had no gap term, so half of all
                               // engagements began already outside it (docs/notes/AI-FIELD-RESEARCH.md).
const AI_HEAD_VMIN = 6;        // vStd m/s: below this the position controller drives (dig-out, pit crawl)
const AI_XTRACK_GAIN = 2.5;    // 1/s: Stanley cross-track gain, ~0.4 s to close an error
const AI_HEAD_MAX = 0.45;      // rad: the heading a car may hold off the road tangent
const AI_HEAD_JUMP = 4;        // vStd m/s: a speed jump between two heading writes no step drives — the speed was SET (rescue,
                               // crash hand-back, drop-in): face the road as every placer's c.head does (#5338: a crawl's 0.45 rad was full lock at 80 m/s)
const AI_YAW_LAT = 0.6;        // share of LAT_REF·grip the heading change may spend (a_lat = v·yawRate)
const AI_YAW_MAX = 1.2;        // rad/s: yaw-rate cap at crawl speeds
const AI_BIAS_SLEW = 3.0;      // m/s: how fast a pass / defend / yield / separation bias may move the target
const AI_LOOK_CAP = 64;        // samples the per-car look-ahead cache keeps (160 m / ~4 m nodes ≈ 41; a longer window just recomputes the tail)
// WallClamp.apply's ctx, pooled like _aiBr: a fresh literal + addShake closure per car per tick was ~1,300 objects/s at 22 cars.
const _wallCtx = { track: null, dt: 0, steer: 0, postLim, smp, wrapS, worldFromTrack, soundOn: false, incidentSim, vStd, addShake(d) { feel.shake = Math.min(1, feel.shake + d); } };
const _blueCtx = { total: 0, vRef: 0, caution: 0, owed: 0, race: true };   // blueWatch.tick reads it, never keeps it
const _aiBr = CarFields.warmDoubles({ traits: null, samples: null, gravity: GRAVITY_SLOPE, latMax: 0, aeroLoad: 0, brake: 0, grip: 0, speed: 0, blocker: false, blockerGap: 0, blockerSpeed: 0, roomL: 0, roomR: 0, team: null, seat: 0, stats: null, errMul: 1, diffCorner: 0, pace: 0, vmax: 0 }, ["errMul", "diffCorner", "pace", "vmax"]);
const _aiLane = CarFields.warmDoubles({ traits: null, nearby: 0, roomL: 0, roomR: 0, street: false, baseLane: 0, queueT: 0 }, ["queueT"]);
const _aiWantX = { armed: true, team: null, seat: 0, stats: null, energy: 0, catching: false, otActive: false };
// PlayerForces.step's ctx, pooled like _wallCtx (updateCar's player bicycle model fills it every step).
const _pfCtx = { drive: null, dt: 0, driverDelta: 0, assistDelta: 0, lineDelta: 0, onThrottle: false, throttleLvl: 0, gearMult: 0, deploy: 0, braking: false, axTarget: 0,
  surfaceMu: 0, kerbGrip: 0, bankMu: 0, modsCornering: 0, modsBraking: 1, classBraking: 1, loadF: 0, loadR: 0, vertLoad: 0, af: 0, ar: 0, sp: 0, steer: 0,
  weatherGrip: 0, pedalWet: 1, thrustWet: 1, aeroDf: 0, dirtyMul: 0, coastCut: 0, vTopNow: 0, tyres: null, damage: null, tune: driveTune };   // tune: the live DriveTune bag (#7894)
const _aiOtPull = CarFields.warmDoubles({ street: false, traits: null, speed: 0, team: null, seat: 0, stats: null, blockerSpeed: 0, blockerGap: 0, roomL: 0, roomR: 0, other: null, kAhead: 0, lane: 0, freeSpeed: 0, blockerVmax: 0, vTop: 0, blockerAccel: 0, attackQ: 0, toTurnIn: 0, kTurn: 0, calm: 0, roll: 0.5, queueT: 0, trailT: 0, roadL: 0, roadR: 0, ourVmax: 0, ourPace: 0, blockerPace: 0 }, ["freeSpeed", "queueT", "kTurn", "trailT", "roadL", "roadR", "ourVmax", "ourPace", "blockerPace"]);
const _aiDefend = CarFields.warmDoubles({ street: false, traits: null, speed: 0, team: null, seat: 0, stats: null, chaser: false, chaserGap: 0, chaserSpeed: 0, kA: 0, roomL: 0, roomR: 0, other: null, lapped: false, blocker: null, blockerGap: 0, kTurn: 0, toTurnIn: 0, roadL: 0, roadR: 0, x: 0, vTop: 0, chaserVmax: 0, ourVmax: 0, chaserPace: 0, ourPace: 0 }, ["speed", "chaserGap", "chaserSpeed", "kA", "roomL", "roomR", "x", "vTop", "blockerGap", "kTurn", "toTurnIn", "roadL", "roadR", "chaserVmax", "ourVmax", "chaserPace", "ourPace"]);
const _aiBoxed = { contactT: 0, roomL: 0, roomR: 0, blocker: null, blockerGap: 0, street: false };
const _aiDefOnce = { defend: 0, side: 0 };
const LCAR = Collide.LCAR, WCAR = Collide.WCAR;   // car box (js/physics/collide.js)
const TRAFFIC_BUCKET_M = TOW_RANGE;
function _snapProgOf(c) { return c._snapProg; }
function _otSkipLane(o) { return pits.inLane(o); }
const _floodRGB = [0, 0, 0];   // reused floodScale vector (was a fresh [r,g,b] each frame)
const _alRGB = [0, 0, 0];   // always-on lights: the per-frame colour triple
const sfxOn = () => soundOn && !paused;   // the car's own sounds: a VS FRIEND race steps on under the pause card (#14757)
// Collision feedback when the player is involved, scaled by impact (0..1).
function collideFx(a, b, impact) {
  Damage.contact(a, b, impact, track.total);   // every pair, before the player-only gate: DISPLAY ONLY (js/race/damage.js)
  if (!a.isPlayer && !b.isPlayer) {
    // Radio r9: rival–rival positional contact SFX. Player path below is untouched.
    if (sfxOn() && state === "race" && GameAudio.fieldContact) {
      const wx = (a.px != null && b.px != null) ? (a.px + b.px) * 0.5 : (a.px != null ? a.px : b.px);
      const wz = (a.pz != null && b.pz != null) ? (a.pz + b.pz) * 0.5 : (a.pz != null ? a.pz : b.pz);
      const ia = cars.indexOf(a), ib = cars.indexOf(b), key = ia >= 0 && ib >= 0 ? (ia < ib ? ia * 64 + ib : ib * 64 + ia) : (ia >= 0 ? ia : ib);
      GameAudio.fieldContact("bump", impact, wx, wz, key);
    }
    return;
  }
  const pc = a.isPlayer ? a : b, other = a.isPlayer ? b : a;
  if (pc.collideT > 0) return;
  impact = clamp(impact, 0.12, 1);
  if (sfxOn()) {
    const lat = (other.x != null ? other.x : 0) - (pc.x != null ? pc.x : 0);
    const side = Math.abs(lat) > 0.08 ? Math.max(-1, Math.min(1, lat / 3.5)) : 0;
    GameAudio.collision(impact, false, side);
  }
  feel.shake = Math.min(1, feel.shake + impact * 0.45);
  feel.hitStop = Math.max(feel.hitStop, impact * 0.015);   // barely any freeze, so contact doesn't feel like a stop
  pc.collideT = 0.35; if (typeof CamFx !== "undefined") CamFx.impact(impact);   // CamFx: render-only hold + flash (#7095)
  // Career reads these at settlement. Counted HERE because this hook is already
  // player-only and already debounced at 0.35 s, so one shunt is one count
  // rather than one per relaxation pass. Nothing in physics reads them back.
  pc.hits = (pc.hits | 0) + 1;
  pc.hitSev = Math.max(pc.hitSev || 0, impact);
  if (Career.mediaNoteContact) {
    if (other && other.driverId) Career.mediaNoteContact(other.driverId);
  }
  // Visual-only spark cue: render() consumes this flag and fires a Particles
  // burst at the car's world position (collideFx has no world coords here).
  // Never read by physics — headless runs are unaffected.
  pc.fxSparkI = Math.max(pc.fxSparkI || 0, impact);
  if (paused) return;   // no buzz under the VS FRIEND pause card (#14910); not sfxOn(): sound off still feels the hit
  Input.vibrate(18 + impact * 50);
  Input.rumble(0.4 + impact * 0.6, 120, "handles");
}

// updateCar's per-step scratch: the locals its parts (below it) read and hand back; rewritten before every read.
const _ucS = CarFields.warmDoubles({ classDrive: null, recordInput: null, tyreGrip: 0.5, vT: 0, inp: 0, roomL: 0, roomR: 0, unstuckActive: 0, queued: 0, aiT: 0, braking: 0, hw: 0, slopeSin: 0, k: 0, mods: 0, gmC: 0, perfMul: 0, vmax: 0, alongO: 0, alongDx: 0, deploy: 0, throttleLvl: 0, gearMult: 0, surfaceMu: 0, brakeDecel: 0, onThrottle: 0, steer: 0, gripScale: 0, latFac: 0, kerbGrip: 0, bankMu: 0, dd: 0, blocker: 0, blockerGap: 0, letPass: 0, aiFreeSpeed: 0, trafCap: 0, squeezed: 0, roadL: 0, roadR: 0, alongDprog: 0, chaser: 0, chaserGap: 0, lapO: 0, nearbyN: 0, sep: 0, slopeNose: 0, lateralGrade: 0, trMul: 0, surfaceWet: 0, wetBr: 0, pitV: 0, cautionV: 0, otFree: 0, brakeLvl: 0, accelCeil: 0, revLimited: false, towCar: 0, towGap: 0, pvA: 0, pvB: 0, bicycleStartS: 0, axThr: 0 }, ["bicycleStartS", "alongDx", "alongDprog", "sep", "surfaceMu", "pitV", "aiFreeSpeed", "trafCap", "brakeLvl", "pvA", "pvB", "axThr"]);
// The step's Wind.sync() answer: every car of a step synced with the same (seed, weather, track, raceT), so the
// first car to reach it pays and the rest share its object — the same one sync's own cache returned (#3109 row 9).
const _windStep = { st: null };
const _paceP = { safeV: 0.5, vT: 0.5, vmaxK: VMAX, lead: null, total: 0.5, raceT: 0.5, launchT0: 0.5, dd: null, ceil: BAND_CEIL };   // AiPace.pre's bag, reused
// C10 far-car AI LOD, an OPT-IN lab read once here (`?lab=aiLod`, a comma list): off, aiLod is null and the sim is untouched (AiDrive.lodLab).
const aiLod = (() => { try { return new URLSearchParams(location.search).get("lab").split(",").includes("aiLod") ? AiDrive.lodLab() : null; } catch (_) { return null; } })();
const _ttRec = { native: false, initialState: undefined, boost: undefined, overtake: undefined, aeroToggle: undefined, shiftUp: undefined, shiftDown: undefined, steer: undefined, throttle: undefined, brake: undefined, throttleLevel: undefined, brakeLevel: undefined, aero: undefined };
const _poseMemos = new WeakMap(), poseMemo = (c) => _poseMemos.get(c) || _poseMemos.set(c, {}).get(c);   // CarWheels.poseArc's anchor per puppet
// THE FIRST DRIVEN STEP COMPILES THE CAR MODEL (#15620 S1): nothing calls updateCar's phases under the lights, so the step
// after green took ~25 ms in the Node VM against ~0.8 warm. Throwaway copies of the AI field run them once a page, under the
// entry cover. State "count" keeps pace, sectors and pit plans out; a non-human copy has no input, sound or HUD.
function warmCarStep() {
  if (warmCarStep.done || state !== "count" || !track) return;
  const rng = _simRngState, field = [];
  try {
    for (const ai of cars) if (!ai.human && !ai.isPlayer && !ai.retired) {
      const own = SimState.captureCar(ai, cars), c = { ...ai };   // the spread keeps the cars' hidden class: a second shape cost every later step ~20 %
      for (const part of [own.objects, own.state]) for (const k of Object.keys(part)) if (ai[k] != null) c[k] = part[k];
      AiCorridor.snapshotTraffic(c); field.push(c);
    }
    if (!field.length) return;
    warmCarStep.done = true;
    Collide.fillArcBuckets(field, track.total, TRAFFIC_BUCKET_M, _snapProgOf);
    raceCtl.stepGrip(true); for (const c of field) updateCar(c, PHYS_DT, field);
    collide.resolveCollisions(field, PHYS_DT);
  } catch (e) { Log.warn("game", "car step warm", e); }
  finally { raceCtl.stepGrip(false); _simRngState = rng; _windStep.st = null; }
}
function updateCar(c, dt, ranked) {
  const S = _ucS, drive = (c.local ? c.tyreBaseMods?.drive : garageBuild.grid?.get(c)) || null; S.classDrive = drive;
  // This scratch snapshot never supplies controls to physics. Native Input is
  // read once at its existing sites; only the TT recorder receives this copy.
  if (c.isPlayer && isTimeTrial() && !c.retired && !c.finished) {   // one reused record: InputGhost.record copies the primitives, keeps only initialState (fresh below)
    const r = _ttRec; r.native = !inputOf(c); r.initialState = r.boost = r.overtake = r.aeroToggle = r.shiftUp = r.shiftDown = r.steer = r.throttle = r.brake = r.throttleLevel = r.brakeLevel = r.aero = undefined;
    S.recordInput = r;
  } else S.recordInput = null;
  if (S.recordInput && InputGhost.needsState()) {
    const state = {};
    for (const key of Object.keys(c)) if ((typeof c[key] === "number" && Number.isFinite(c[key])) || ["boolean", "string"].includes(typeof c[key]) || c[key] === null) state[key] = c[key];
    S.recordInput.initialState = { car: state, seed: simSeed(), rngState: simSeed(undefined, true), raceT: raceT - dt };
  }
  // A retirement is out of the race: no driving model, no coast, no lap timing.
  // It stays exactly where retireCar() parked it until the flag.
  if (c.retired || (c.finished && !netPlay.owns(c))) { c.skidIntensity = c.wheelLock = c.brakeDemand = c.throttleDemand = c.towing = c.wake = 0; c.deploying = false; c.collideT = Math.max(0, c.collideT - dt); }   // cues about driving: zero them, or squeal / smoke / marks / the ERS whine freeze at the last value until the flag
  if (c.retired) { c._prevS = c.s; return; }
  // A net-owned rival takes no local motion, finished or not: coasting it here
  // fought poseRemote every tick (jitter, prog drift). See js/net/netplay.js.
  // The revs follow the coast DOWN in the gear it crossed in (a lift, not a downshift ladder):
  // returning before `c.rpm = rpmFor(...)` below held the crossing's revs — flat out on the
  // limiter — while coast() bled the car to a crawl (setEngine / RivalAudio read c.rpm). yawVis eases to the road, or a mid-crash finisher coasts sideways (#16251).
  if (c.finished && !netPlay.owns(c)) { pits.update(c, dt); if (c === player && RaceCeremony.get()?.playerDrives()) cooldownDrive(c, dt); else coast(c, dt); c.yawVis = dampS(c.yawVis, 0, 6, dt); c.rpm = drive ? drive.rpm(c, vTop(), IDLE_RPM, MAX_RPM) : rpmFor(c.gear || 1, Math.max(0, c.speed || 0)); c._prevS = c.s; return; }
  // Incident-sim takeover (R2/R3/C1): while Rapier owns this car's 6-DoF body,
  // the bespoke integration + wall clamp + collision writeback are SKIPPED —
  // postStep drives px/pz/head/(s,x) from the dynamic body instead. Bounded and
  // fallback-guarded; outside the window this early-out is never taken.
  if (incidentSim.owns(c)) { c.rpm = drive ? drive.rpm(c, vTop(), IDLE_RPM, MAX_RPM) : rpmFor(c.gear || 1, Math.max(0, c.speed || 0)); if (c.local) { Input.clearShifts(); while (Input.consumeBoostToggle()); Input.consumeOvertake(); Input.consumeAeroToggle(); } c._prevS = c.s; return; }   // no press fires at the hand-back (#16212); MIRROR still works here
  // Same contract for a networked rival: its owner is integrating it on their
  // machine and we replicate the result, so running the driving model here
  // would only fight the pose NetPlay writes. See js/net/netplay.js.
  // ...but its ENGINE is heard here: rpm is never on the wire, and RivalAudio / setEngine read c.rpm, so a skipped car droned at makeCars'
  // IDLE_RPM all race. rpmFor is pure — the owner's own gear at the posed speed. Its arc turns the drawn wheels (no steer
  // is on the wire), and its stop's clock, sent once a second, counts down between messages (#16477).
  if (netPlay.owns(c)) { c.rpm = rpmFor(c.gear || 1, Math.max(0, c.speed || 0)); c.steerVis = 0; c.kCur = CarWheels.poseArc(poseMemo(c), c.s, c.head || 0, c.kCur); if (c.pitState === "box") c.pitT = Math.max(0, (c.pitT || 0) - dt); c._prevS = c.s; return; }
  // A REAL REPLAY puppet: posed from the real positions (js/race/real-replay.js). Its gear is
  // the tacho's coarse 2/4/6/8 band, so the note follows the speed's natural gear instead — at the transport's rate (2×–8×).
  // Its arc (CarWheels.poseArc, from the posed heading) turns the drawn wheels and the cockpit wheel (#12751).
  if (realRace.owns(c)) { const v = Math.max(0, c.speed || 0) * (c.replayRate || 1); c.rpm = rpmFor(naturalGear(v), v); c.kCur = CarWheels.poseArc(poseMemo(c), c.s, c.head || 0, c.kCur); c._prevS = c.s; return; }
  Tracks.sample(track, c.s, smp);
  const hw = smp.hw;
  const slopeSin = smp.t[1] || 0;
  const bankPhys = Tracks.banking(track, c.s, c.x, _bankScratchP);
  const bankRoll = bankPhys ? bankPhys.roll : 0;
  const bankMu = Math.cos(bankRoll);   // normal-load component; signed gravity acts separately
  const crossGrade = Math.sin(bankRoll);
  // At a fixed lane offset, a changing bank adds longitudinal grade. Copy dy
  // before the next call overwrites the shared scratch. +/-1 m measures the local gradient along the lane.
  let laneGrade = slopeSin;
  if (bankPhys && c.x) {
    const ahead = Tracks.banking(track, c.s + 1, c.x, _bankScratchP)?.dy || 0;
    const behind = Tracks.banking(track, c.s - 1, c.x, _bankScratchP)?.dy || 0;
    laneGrade += (ahead - behind) * 0.5;
  }
  const psi = c.human && c.px != null ? Math.atan2(smp.t[0], smp.t[2]) - (c.head || 0) : 0;
  const cosPsi = Math.cos(psi), sinPsi = Math.sin(psi);
  const slopeNose = laneGrade * cosPsi + crossGrade * sinPsi;
  S.lateralGrade = crossGrade * cosPsi - laneGrade * sinPsi;
  S.bankMu = bankMu;
  const k = Tracks.curvature(track, c.s);
  c.kCur = k;   // cache for the render loop's body-lean (avoids a 2nd curvature calc/car/frame)
  const dd = diffRow(difficulty);
  // This car's own performance multipliers. Every site below reads this, never
  // the module-level `playerMods` — see modsFor. AI cars
  // never reach the branches that use it; the neutral fallback only guards a
  // human car whose setup failed to resolve.
  const mods = c.mods || NEUTRAL_MODS;
  // TYRE WEAR (js/physics/tyre-model.js) is integrated ONCE per car per tick,
  // here, so every consumer below reads one consistent value for this frame.
  // `perfMul` is the longitudinal half — worn rubber and a full tank both cost
  // acceleration — and it is exactly 1 while the setting is off, which is what
  // keeps the characterization baseline bit-identical.
  tyres.update(c, dt); const lapWasVoid = c.incidentInvalidLap;
  pits.update(c, dt); if (c.isPlayer && !lapWasVoid && c.incidentInvalidLap) flyingStart.retry?.spoiled("pit");   // the pit lane voids a time-trial lap (js/race/pit-lane.js); its words are LapRetry's
  // The race engineer is advice, read once per FRAME on its last step with the frame's summed sim time
  // (like the audio params): its clocks integrate dt and its latches compare against the last call, so a
  // 2-5 step phone frame paid it 2-5x for one answer (PERF-HUNT-2 S8). The module gates on c.local.
  if (c.local) { _engAcc.dt += dt; if (_audioParamStep) { engineer.update(c, _engAcc.dt); _engAcc.dt = 0; } }
  // Per-car-step invariants, read ONCE (PERF-HUNT-2 S4): the tyre state was integrated just above and only
  // pits.update refits a set, the tread and the weather cannot change inside a car's step, and driveTune.PACE cannot
  // either — so these were the same numbers at every one of their 4-17 call sites. Same operands, same order.
  // AQUAPLANING (TyreModel.aquaplane): standing water above the tread's onset speed; exactly 1 below rain-depth water.
  const meanWet = trackWetness(), surfaceWet = carWet(c);
  const speedStd = vStd(Math.abs(c.speed));
  const aq = TyreModel.aquaInto(c, speedStd, raceWeather, surfaceWet, meanWet);
  const vT = vTop(), tyreGrip = tyres.gripMul(c), trMul = 1 - (1 - tyreGrip) * TyreModel.LONG_SHARE;
  const gmC = aq.grip, wetBr = TyreModel.tractionMul(gmC, surfaceWet, 0);   // wetBr: what a wet road leaves of the pedal, exactly 1 in the dry
  const perfMul = trMul * tyres.fuelAccelMul(c) * (c.human ? 1 : drive?.accel ?? 1);
  // This car's control source (human cars only — see inputOf). Live: Input.sample once, it calls steer(dt).
  const inp = inputOf(c); S.drive = inp; if (c.human && !inp) S.drive = Input.sample(dt);


  // --- speed targets ---
  // The AI-only stages are AiPace's (js/physics/ai-pace.js: base, pre, stint, post); the shared ones stay here.
  let vmax = VMAX * driveTune.PACE * (c.human ? mods.speed : (drive?.speed ?? 1) * Math.min(BAND_CEIL, AiPace.base(c.tierV, c.skill, dd.ai, TIER_V[c.tier], BAND_CEIL) * AiDrive.wingDrag(c.aeroLoad)));   // #5330 scripted trim #15215
  // WIND (js/race/wind.js) off the car's OWN heading (an AI's: tangent less its aiHead): head/tail wind moves top speed.
  vmax *= Wind.carInto(_windStep.st || (_windStep.st = Wind.sync(simSeed(), raceWeather, track.def && track.def.id, raceT)), c.human ? (c.head || 0) : Math.atan2(smp.t[0], smp.t[2]) - (c.aiHead || 0), speedStd).vmaxMul;
  // Standing water, then the catch-up band (AiBand; scripted pace by default): AiPace.pre.
  if (c.human) c._bandNow = 0;
  else { const P = _paceP; P.safeV = aq.safeV; P.vT = vT; P.lead = _leadHuman; P.total = track.total; P.raceT = raceT; P.launchT0 = launchT0; P.dd = dd; vmax = AiPace.pre(c, vmax, P); }
  // Caution: under VSC / safety car the whole field runs to a delta pace, not
  // racing speed — humans included, not only the AI.
  // Cautions default OFF (store.get("caution", false)); a race with them
  // disabled never hits lvl≥2. Fraction of pace-scaled top speed, so it rides
  // OVERALL SPEED like the rest.
  // PIT LANE SPEED LIMIT. Modelled exactly like the caution cap below — a
  // ceiling the car is bled toward — because they are the same kind of rule and
  // a second mechanism would be a second set of bugs. Expressed as a fraction of
  // vTop() inside PitLane, so it rides OVERALL SPEED and a player's measured pit
  // loss does not move when they change the pace slider.
  let pitV = -1;
  if (pits.inLane(c) || pits.onClosedLane(c)) {   // a SHUT lane's tarmac too (#5775 R12)
    pitV = pits.limit();
    // The AI brakes for its own box; a human does that themselves, and a game
    // that did it for them would be driving the one part of a stop the driver
    // actually does.
    if (!c.human) pitV = Math.min(pitV, pits.approachV(c));
    vmax = Math.min(vmax, pitV);
  } else if (!c.human && c.pitArmed) {
    // THE APPROACH: at the limit BY the entry line, not braking for it past
    // the line (AI-only by contract — PitLane.entryV; a driver brakes for
    // the line themselves).
    pitV = pits.entryV(c);
    vmax = Math.min(vmax, pitV);
  } else if (!c.human && c.pitState === "out") {
    // THE EXIT ROAD: the limit until the blend has the car inside the road
    // edge (PitLane.exitV) — a 30 m blend into a corner is not crossed at
    // racing speed.
    pitV = pits.exitV(c);
    vmax = Math.min(vmax, pitV);
  }
  let cautionV = -1;   // the delta pace a caution demands; -1 = green
  if (raceCtl) {
    const rule = RaceControl.carRule(raceCtl.level);   // the level's caution rule (RaceControl.CAR_RULE), no allocation
    // SC: the field QUEUES — RaceControl.scQueueFrac lets a car > 1 s off
    // the one ahead close up at a higher cap; the leader runs the SC pace.
    if (rule.queue || rule.cap > 0) cautionV = vmax = Math.min(vmax, vTop() * (rule.queue
      ? RaceControl.scQueueFrac(c, cars, track.total, ranked[0], vTop(), pits.outsideQueue) : rule.cap));
    // …and an AI car holds its place behind the car ahead (RaceControl.holdCap):
    // the cap alone let cars on different lines drive past each other.
    const road = (c.pitState || "none") === "none";   // a LOCAL YELLOW holds too, in its own sector and with no cap of its own (#14645)
    if (rule.hold && !c.human && road || !c.human && road && (aiYellowHold(c, null) || RaceControl.lineHeld(c))) {
      const h = RaceControl.holdCap(c, ranked, cautionFair, rule.hold ? 0 : BRAKE * wetBr);
      if (h < (cautionV < 0 ? c.speed : cautionV)) vmax = Math.min(vmax, cautionV = h);
    }
  }

  // --- AI traffic awareness: clearance on each side, the nearest blocker ahead
  // in our lane, and a "stuck" timer. Shared by the braking and steering logic
  // so the AI can pick the open side, commit to a pass, and dig itself out when
  // wedged — instead of grinding to a halt against a car or wall. Rating axes
  // (js/physics/ai-drive.js) scale how quickly they dig out and how much space they
  // leave when following.
  let roomL = Infinity, roomR = Infinity, blocker = null, blockerGap = Infinity, unstuckActive = false, letPass = false, aiFreeSpeed = 0, squeezed = false, roadL = Infinity, roadR = Infinity, queued = false;
  let alongO = null, alongDx = 0, alongDprog = 0, alongAdx = Infinity;   // the LATERALLY nearest car overlapping us longitudinally (see the side-rub constraint)
  let towCar = null, towGap = Infinity;   // nearest car ahead in the slipstream (wider than the blocker box)
  let chaser = null, chaserGap = Infinity, lapO = null; // nearest car close BEHIND in our lane (for defending); lapO: the lapper behind (letPass)
  let nearbyN = 0, sep = 0;                // sep-window density + lateral-separation pull (traffic scan)
  const aiT = c.human ? null : AiDrive.traits(c);
  if (!c.human) vmax = AiPace.stint(c, vmax, aiT, raceT, c.rank > 1 ? ranked[c.rank - 2] : null, state === "race" && session === "race" && !isPractice() && pitV < 0 && raceCtl.level < FLAG.VSC && !aiYellowHold(c, null), !!track.street, dt);   // a stint drifts; lockstep never passes — and a car held behind a slower one pushes (AiDrive.trailStep)
  if (!c.human && tyres.on() && state === "race") pits.think(c);   // strategy: does this car box?
  // A mistake's gather-up, then TYRES (AiPace.post): the AI runs the SAME wear model as the player when it is on, so a
  // strategy fight is fought on one curve; the compound's own pace offset stays apart (the player's is mods.cornering).
  if (c.human) vmax *= trMul;   // perfMul only slows the climb to vmax, never the cap (exactly 1 with wear off)
  else vmax = AiPace.post(c, vmax, tyres.on(), trMul);
  // FUEL BURN, the counterweight that gives a stint its shape: the car gets
  // lighter and faster while the tyre goes off and gets slower, and where those
  // two cross is the pit window. Exactly 1 when the setting is off.
  vmax *= tyres.fuelVmaxMul(c);
  if (!c.human) {
    // AI keeps a tuned racing margin to the edge (not the hard barrier, so it
    // flows through barrier-lined corners instead of treating them as boxed-in).
    const edge = track.street ? hw - 0.8 : hw + 5;
    // Room to the ROAD edge, each side. roomL/R below measure to `edge`, which
    // on a permanent circuit is 5 m into the run-off so the AI flows past
    // barrier-lined corners; the pass latch and the squeeze test read THESE, or
    // an AI "passes" on the grass at x = hw + 0.5 for as long as the car ahead
    // holds its line (contact diagnostics, Lesmo: 1.5 s of rear-corner rub).
    roadL = c.x + hw - 0.5; roadR = hw - 0.5 - c.x;
    roomL = edge + c.x;            // clearance to the left edge from our position
    roomR = edge - c.x;            // clearance to the right edge
    // Adjacent arc buckets, wrap-aware: ranked[] is CUMULATIVE prog, the window
    // is the WRAPPED delta — a lapped car is a lap away in rank and beside us
    // on the road (the same miss resolveCollisions calls out). Cheap reject kept.
    const L = track.total;
    // sep (consumer below) is fused into this scan — its window is a subset of [-13,+34].
    // BACK: the mirrors reach (AiDrive.mirrorReach — a time behind, not a flat 13 m).
    const BACK = AiDrive.mirrorReach(aiT, c.speed, vTop()), REJ = Math.max(34.1, BACK + 0.1);
    const MIN_GAP = AiDrive.minLatGap(hw, !!track.street);
    const ts = Collide.scanTraffic(c, L, BACK, REJ, MIN_GAP, !!track.street, roomL, roomR);
    roomL = ts.roomL; roomR = ts.roomR; nearbyN = ts.nearbyN; sep = ts.sep;
    blocker = ts.blocker; blockerGap = ts.blockerGap; towCar = ts.towCar; towGap = ts.towGap;
    chaser = ts.chaser; chaserGap = ts.chaserGap;
    alongO = ts.alongO; alongDx = ts.alongDx; alongDprog = ts.alongDprog; alongAdx = ts.alongAdx;
    _aiBoxed.contactT = c.contactT; _aiBoxed.roomL = roomL; _aiBoxed.roomR = roomR;
    _aiBoxed.blocker = blocker; _aiBoxed.blockerGap = blockerGap; _aiBoxed.street = !!track.street;
    const boxed = AiDrive.isBoxed(_aiBoxed);
    if (state === "race" && vStd(c.speed) < 7 && boxed && raceCtl.level < FLAG.RED) c.stuckT = (c.stuckT || 0) + dt;
    else c.stuckT = Math.max(0, (c.stuckT || 0) - dt * 1.5);
    unstuckActive = c.stuckT > AiDrive.stuckThreshold(aiT);
    // LET PASS (AiDrive.letPass*): a quicker car on our gearbox with nothing
    // ahead of US holding it up is getting through whatever we do, and
    // defendPull was the only answer the AI had. Speeds compare to each other,
    // never to a literal, so the window holds at every OVERALL SPEED.
    // BLUE FLAGS ONLY (AiDrive.letPassCase): the car behind must be LAPPING us. AiDrive.lapperBehind, not the mirrors' chaser: the 1.2 s window (#10300).
    const lap = AiDrive.lapperBehind(c, ranked, L, vTop(), !!track.street); lapO = lap.o;
    const blueOn = state === "race" && raceCtl.level < FLAG.VSC, letPassCase = AiDrive.letPassCase(blueOn, blocker, lapO, lap.gap, lapO ? lapO._snapSpeed : 0, !!lapO);   // no blue flags under a VSC / SC (#10914)
    if (letPassCase) c.letPassT = (c.letPassT || 0) + dt;
    else c.letPassT = blueOn ? Math.max(0, (c.letPassT || 0) - dt * 1.5) : 0;
    if (AiDrive.trailYieldStep(c, ranked[c.rank], !!track.street)) { letPass = true; vmax *= AiDrive.trailYieldEase(c._trYT, aiT); } else letPass = (c.letPassT || 0) > AiDrive.letPassDelay(aiT);   // ...or a quicker car has trailed us past its patience: the lift goes in BEFORE _vmaxNow, so paceVmax shows the trailer the slower car (AiDrive.trailYieldStep)
    // PASSED: the car alongside went from behind to ahead — by a player or an AI, latched or not. The re-pass lockout (AiDrive.repassLock), shorter with a pace edge.
    if (alongO && alongO === c._alPrev && c._alPrevDp < 0 && alongDprog >= 0) { c.passFailOf = alongO; c.passFailT = Math.max(c.passFailT || 0, AiDrive.repassLock(aiT, (vmax - paceVmax(alongO)) / vT)); }
    c._alPrev = alongO; c._alPrevDp = alongDprog;
  }

  // --- electric deploy ---
  let deploy = 0;
  const boostToggle = c.isPlayer && !!(EnergyPlan.toggleFor(c, isTimeTrial()) | Input.consumeBoostToggle());   // #1580: the sector plan asks for the same toggle a press makes
  if (S.recordInput) S.recordInput.boost = !!boostToggle;
  if (drive) c.boostOn = false; else if (boostToggle) c.boostOn = !c.boostOn && c.energy > 0;   // BOOST is a toggle; never ON with a flat battery
  // Short-circuit empty battery before the LUT sample AiDrive would ignore anyway.
  // pitHeld: lane limiter only (OT earn / flaps also gate on it). ersHeld adds box + caution for BOOST.
  const pitHeld = pits.held(c);
  const ersHeld = pitHeld || cautionV >= 0 || c.pitState === "box"; let aiWantsBoost = false;   // no BOOST at the limiter, in the box or under a caution cap: it only hit the cap and drained ~0.23/s
  if (ersHeld !== _ersHeld.has(c)) { if (ersHeld) { _ersHeld.add(c); c.boostOn = false; } else _ersHeld.delete(c); }   // the hold's START drops the toggle (#6546 P4: it resumed, and drained, after the stop or caution with no new press); a press made DURING the hold stays ON (the HUD's data-held, #5783 K3)
  // paceVmax(c) in two slots (#3109): its inputs (aeroX, _vmaxNow) move only at the flap/vmax stamp below, so
  // S.pvA serves every read before it (this step sees last step's flap) and S.pvB, taken in updateCarLateral, every read after.
  S.pvA = c.human ? 0 : paceVmax(c);   // every reader is AI-only (#7732 m2)
  if (!c.human && c.energy > 0.02 && !ersHeld) {
    _aiBoost.traits = aiT; _aiBoost.energy = c.energy; _aiBoost.otActive = c.otT > 0;
    _aiBoost.kAhead60 = Tracks.curvature(track, wrapS(c.s + 60));
    _aiBoost.towCar = !!towCar; _aiBoost.towGap = towGap; _aiBoost.towSpeed = towCar ? towCar._snapSpeed : 0; _aiBoost.speed = c.speed;
    _aiBoost.chaser = !!chaser; _aiBoost.chaserGap = chaserGap; _aiBoost.chaserSpeed = chaser ? chaser._snapSpeed : 0;
    _aiBoost.team = c.team; _aiBoost.seat = c.seat; _aiBoost.stats = c.houseStats;
    _aiBoost.ersDeploy = c.ersDeploy; _aiBoost.ersRegen = c.ersRegen; _aiBoost.vTop = vT; _aiBoost.trailT = c.trailT || 0;   // closing rates ride the pace scale
    // Pace-scaled catch (#1401): edge over the tow car arms ERS when queue-levelled.
    _aiBoost.street = !!track.street; _aiBoost.towVmax = towCar ? paceVmax(towCar) : 0;
    _aiBoost.ourVmax = S.pvA; _aiBoost.ourPace = scriptPace(c); _aiBoost.towPace = towCar ? scriptPace(towCar) : 0;
    aiWantsBoost = AiDrive.wantBoost(_aiBoost);
  }
  const wantBoost = ((c.human ? c.boostOn : aiWantsBoost) && !ersHeld);   // OVERTAKE eligibility is resolved below from this tick's toggle.
  // OVERTAKE IS FREE. Its push does not come out of the battery, so an OT burst
  // costs nothing, fires on a flat ERS, and never competes with BOOST for charge.
  // It is already rationed by its own 0.5 MJ allowance per earned lap, which is what
  // makes it a tactical move rather than a second BOOST — the energy bar was a
  // second, redundant limiter, and at a ~0.2/s drain over a ~4 s push a single
  // press emptied 80% of the battery, so using the overtake button left you
  // slower for the rest of the lap than if you had never pressed it.
  let otFree = false;


  // --- overtake mode --- (FIA 2026 B7.2.3(c), js/race/overtake-mode.js)
  // Under 1 s behind the car ahead AT THE DETECTION LINE earns a 0.5 MJ
  // allowance, granted at the timing line and spent at will over that lap.
  // The car ahead ON THE ROAD (docs/PHYSICS.md), not ranked[rank-2]: that is the
  // classification neighbour — a leader has none, it can sit a lap away, and a
  // finished car coasting right ahead would count.
  // Only a car inside OT_GAP·speed can earn (`ahead` is read only then): the traffic scan's cheap reject, +1 m margin.
  //
  // The O(n) ahead walk is only needed when a detection-line crossing can earn
  // OT (otDetectOpen + crossed since last tick), or the car already holds
  // allowance (AI fire / spend). Both consumers use the same crossing.
  // Profiled Monza 22-car: the walk was ~17 % of
  // updateCar positionTicks and dragged inLane to ~2.6 % of all JS self-time.
  // Keep the ahead-search radius meaningful while reversing. A held allowance
  // can outlive a forward pass, so c.speed may be negative even though this
  // scan is still requested; a negative arc reach makes the bucket walker skip
  // the adjacent bucket and can hide the car ahead. Reverse has no closing
  // speed for OT timing, but it still needs a finite, non-negative search.
  const otSpeed = Math.max(0, c.speed);
  let ahead = null, gapAhead = Infinity; const otL = track.total, otW = OT_GAP * otSpeed + 1;
  const otOpen = raceCtl.otDetectOpen(), detected = OvertakeMode.detectionCrossed(c, track), otCue = c.isPlayer ? HudReadouts.otCue : null;   // the player's button shows this gap just before the line (display only)
  const cueing = !!otCue && otCue.watch(c, track, otOpen && !pitHeld && !drive && !c.finished && !isQuali() && raceCtl.level < FLAG.VSC && otEnabled(), detected), otNeedAhead = c.otE > 0 || c.otOn || cueing || (otOpen && detected);
  if (otNeedAhead) {
    const ot = Collide.scanOtAhead(c, otL, cueing ? otCue.reach * otSpeed + 1 : otW, _otSkipLane);   // a wider reach finds the same nearest car
    ahead = ot.ahead; gapAhead = ot.gapAhead;
  }
  gapAhead = ahead && c.speed > 1 ? gapAhead / c.speed : Infinity;
  // vStd, not a bare c.speed: a THRESHOLD in real m/s means something different
  // at every OVERALL SPEED setting (vstd-invariant A13). Never while the pit
  // limiter holds the car (pits.held: entry line to exit) — a queue in the lane
  // is inside OT_GAP (docs/research/PIT-NEXT-STEPS-2026-09.md §4e).
  const otRace = !drive && otEnabled() && !c.finished;
  // A VSC holds the USE of it (Bryce, 2026-12-29: as BOOST is held): capped, a push only burns the allowance. The race-wide gate stays
  // open (B7.2.2), so arm() is not told: earning and a held grant's release go on, and what is left arms again the tick the VSC ends.
  const otCar = otRace && !pitHeld, otGate = otCar && raceCtl.level < FLAG.VSC, otFast = vStd(c.speed) > OT_MIN_SPEED;
  OvertakeMode.lines(c, track, gapAhead, otOpen && !pitHeld, detected, isQuali() && otEnabled(), otRace);   // no detection-line EARN in the lane either; qualifying is an LTCS (B7.2.3(b))
  OvertakeMode.arm(c, otCar, otFast); if (!otGate) c.otArmed = false; if (otCue) otCue.settle(dt, gapAhead, detected ? c.otEarned : gapAhead < OT_GAP, detected);
  const fire = c.human ? (c.local ? Input.consumeOvertake() : !!inp.overtake)
                      : (c.otArmed && raceCtl.level < FLAG.VSC && !aiYellowHold(c, blocker || ahead) && (isQuali() ? c.lap > 0 && c.accSm > 0 && c.speed < Quali.OT_FIRE_V * vT : gapAhead < OT_GAP) && (isQuali() || (_aiOtFire.traits = aiT,   // on a car it can attack; never under a VSC (#5715: held to the delta, it buys nothing; otGate holds the human too)
                          _aiOtFire.blockerGap = blocker ? blockerGap : gapAhead * (c.speed || 1),
                          _aiOtFire.gapAhead = gapAhead * (c.speed || 1),
                          _aiOtFire.roomL = roomL, _aiOtFire.roomR = roomR, _aiOtFire.speed = c.speed, _aiOtFire.vTop = vT,
                          _aiOtFire.aheadSpeed = blocker ? blocker._snapSpeed : (ahead ? ahead._snapSpeed : c.speed),
                          _aiOtFire.kAhead = Tracks.curvature(track, wrapS(c.s + 40)),
                          _aiOtFire.street = !!track.street, _aiOtFire.team = c.team, _aiOtFire.seat = c.seat,
                          _aiOtFire.stats = c.houseStats, _aiOtFire.other = blocker,
                          // Pass hunger (permanent): queue time + pace edge over the car ahead.
                          _aiOtFire.queueT = c.queueT || 0,
                          _aiOtFire.blockerVmax = blocker ? paceVmax(blocker) : (ahead ? paceVmax(ahead) : 0),
                          _aiOtFire.ourVmax = S.pvA, _aiOtFire.ourPace = scriptPace(c),
                          _aiOtFire.blockerPace = blocker ? scriptPace(blocker) : (ahead ? scriptPace(ahead) : 0),
                          AiDrive.otShouldFire(simRnd(), dt, _aiOtFire))));   // a qualifying lap (an LTCS, nobody ahead) latches its pot once under OT_FIRE_V·vTop; only a pull is billed, so the push starts on the corner exit, as Quali's rollingLap spends its own (#14967)
  if (S.recordInput) S.recordInput.overtake = !!fire;
  if (OvertakeMode.prepare(c, fire, otGate, otFast, otTimeFor(c)) && c.isPlayer && sfxOn()) GameAudio.deployBoost();
  otFree = c.otT > 0;
  // Give the electric motor the same lights-out reaction as the AI engine.
  const reactingToLights = !c.human && c.launchOn && AiStart.launchMul(raceT - launchT0, c.launch) === 0;
  // driveTune.PACE-scaled like every other accel term (docs/PHYSICS.md): unscaled it was 2.56x a pace-0.44 car's build-up but 1.54x a 1.34 one's.
  if (!drive && !reactingToLights && (otFree || (wantBoost && c.energy > 0))) deploy = DEPLOY_A * pace.k * deployTaper(c);
  if (c.isPlayer && c.otArmed && !c.wasArmed && sfxOn()) GameAudio.overtakeReady();
  c.wasArmed = c.otArmed;

  // --- braking / target speed ---
  let braking; let brakeLvl; let throttleLvl; S.tyreGrip = tyreGrip; S.hw = hw; S.dd = dd; S.vT = vT; S.trMul = trMul; S.gmC = gmC; S.surfaceWet = surfaceWet; S.wetBr = wetBr; S.inp = inp; S.vmax = vmax; S.pitV = pitV; S.roomL = roomL; S.roomR = roomR; S.blocker = blocker; S.blockerGap = blockerGap; S.unstuckActive = unstuckActive; S.letPass = letPass; S.aiFreeSpeed = aiFreeSpeed; S.squeezed = squeezed; S.roadL = roadL; S.roadR = roadR; S.queued = queued; S.alongO = alongO; S.alongDx = alongDx; S.alongDprog = alongDprog; S.towCar = towCar; S.towGap = towGap; S.aiT = aiT;
  PerfSpans.begin("car.brake"); updateCarBrakePlan(c, dt, ranked, S); PerfSpans.end("car.brake"); vmax = S.vmax, aiFreeSpeed = S.aiFreeSpeed, squeezed = S.squeezed, queued = S.queued, braking = S.braking, brakeLvl = S.brakeLvl, throttleLvl = S.throttleLvl;

  // --- active aero (X-mode / Z-mode) ---
  // Runs AFTER `braking` is known (touching the brake shuts the flaps) and
  // BEFORE vmax is consumed by the gearbox and the speed integration, so the
  // low-drag top speed applies on the same frame the flap opens.
  //
  // Note the AI needs no separate "close before the corner" rule: braking shuts
  // the flaps (`xArmed` requires `!braking`), and arming is in-zone plus speed
  // only — no look-ahead scan — so X-mode has already un-armed by the time the
  // AI decides to brake for a corner.
  // `!pitHeld`: no flaps in the lane. X_MIN_SPEED (25 vStd) already blocked
  // most of this by accident, the limit being 22.2 vStd at every pace; what
  // this closes is the bleed past the entry line, where a driver who merely
  // lifts is not `braking`. Small but not zero — §4e has the count.
  c.xArmed = !drive?.fixedWing && !c.offroad && !braking && vStd(c.speed) > X_MIN_SPEED
    && !c.finished && !pitHeld && state === "race" && inAeroZone(c);
  if (c.human && raceAeroMode === "auto") {
    // Same rule the AI runs: take every zone the circuit offers.
    c.xOn = c.xArmed;
  } else if (c.human) {
    // Nothing may sit BETWEEN these two: a statement here once stole the `else`,
    // so any local car that had not pressed the (since removed) PIT key had
    // `c.xOn` overwritten from the raw input and the active-aero toggle stopped
    // working entirely (tests/unit/active-aero-vm.test.mjs, 7 red).
    if (c.local) { const toggle = Input.consumeAeroToggle(); if (S.recordInput) S.recordInput.aeroToggle = !!toggle; if (toggle) c.xOn = !c.xOn; }
    else c.xOn = !!(inp && inp.aero);
  } else {
    // AI takes X when armed unless wantX banks Z (hold/empty battery). Catch
    // and OT still force the open wing so a pass does not sit in high drag.
    _aiWantX.armed = true; _aiWantX.team = c.team; _aiWantX.seat = c.seat; _aiWantX.stats = c.houseStats;
    _aiWantX.energy = c.energy; _aiWantX.catching = !!(towCar && towGap < 28); _aiWantX.otActive = c.otT > 0;
    c.xOn = c.xArmed && AiDrive.wantX(_aiWantX);
  }
  {
    // The flap POSITION, not the switch, is what the physics reads: the mode
    // has to travel, and the travel is asymmetric (see X_CLOSE_RATE). Holding
    // the button through a corner therefore buys nothing — the flap is shut.
    const want = (c.xOn && c.xArmed) ? 1 : 0;
    // Audible latch for the LOCAL car only: the moment the flap command flips,
    // not the (slower) travel — the click is the switch, the drag is the flap.
    if (c.human && c.local && want !== (c._xSndWant ?? 0)) {
      if (sfxOn()) GameAudio.xMode(want === 1);
      c._xSndWant = want;   // latched while silent too, or RESUME plays a late click (#14816)
    }
    const rate = want > (c.aeroX || 0) ? X_OPEN_RATE : X_CLOSE_RATE;
    c.aeroX = clamp((c.aeroX || 0) + Math.sign(want - (c.aeroX || 0)) * rate * dt,
                    Math.min(c.aeroX || 0, want), Math.max(c.aeroX || 0, want));
    // Losing the arming window drops the SWITCH too, so the flap doesn't spring
    // back open at the exit of a corner the driver never re-armed for. Same as
    // the real system: it re-arms, it does not re-open.
    if (!c.xArmed) c.xOn = false;
  }
  // Low drag is worth top speed. This is the ONLY thrust-side effect — no
  // engine power is added, so X-mode out of a slow corner does nothing at all.
  vmax = Math.min(vmax * (1 + xVmaxGain(c) * c.aeroX), S.trafCap);   // a traffic cap (AI only: Infinity for a human) is a limit, not pace: low drag must not lift it (#14966)
  // Stashed for physState(): the two halves of the active-aero trade are
  // computed deep inside the per-car update and were otherwise unobservable, so
  // "does the wing actually do anything?" could only be answered by reading this
  // function. Driving the car to measure it does not work — full lock at 78 m/s
  // puts it 30 m into a field, which closes the flaps and measures nothing.
  c._vmaxNow = vmax;
  if (state === "race" && cautionV < 0 && !pits.inLane(c)) AiDrive.paceSample(paceRef(), Math.floor(c.s / track.total * track.n) % track.n, c, vmax, !blocker || blockerGap > 30, dt);

  // --- gearbox (player) ---
  // accelCeil: the speed a car ABOVE it is bled toward (never a teleport) and
  // the one below it accelerates up to — vmax plus the ERS overspeed margin, a
  // speed, so it rides the pace scale.
  let gearMult = 1, accelCeil = Math.min(vmax + 14 * pace.k, unstuckActive ? Infinity : S.trafCap);   // ERS and overtake stop at an AI car's traffic cap too (#15105; Infinity for a human); one digging out beside a stopped car still creeps
  S.revLimited = false;
  if (!c.human && aq.safeV < Infinity) accelCeil = Math.min(accelCeil, aq.safeV * vT / VMAX);   // …past tow and ERS too: it lifts
  if (drive && c.gear > 6) c.gear = 6;
  if (c.human || drive) c.shiftT = Math.max(0, c.shiftT - dt);
  if (c.human) {
    const gears = drive ? 6 : GEARS;
    const ok = c.shiftT <= 0 || !gearsManual(), up = c.local ? ok && Input.consumeShiftUp() : !!inp.shiftUp,   // a tap in the shift lock waits it out (#14965 R4)
          down = c.local ? ok && !up && Input.consumeShiftDown() : !!inp.shiftDown;
    if (S.recordInput) { S.recordInput.shiftUp = !!up; S.recordInput.shiftDown = !!down; }
    if (gearsManual()) {
      if (up && c.gear < gears && c.shiftT <= 0) {
        c.gear++; c.shiftT = drive?.shift ?? 0.1;
        if (sfxOn() && c.local) GameAudio.shift(true);
        if (c.local && typeof VisualShiftCues !== "undefined" && VisualShiftCues.upshift) VisualShiftCues.upshift();
      }
      if (down && c.gear > 1 && c.shiftT <= 0) { c.gear--; c.shiftT = drive?.shift ?? 0.1; if (sfxOn() && c.local) GameAudio.shift(false); }
      const hi = drive ? drive.high(c.gear, vT) : gearHi(c.gear), lo = drive ? drive.high(c.gear - 1, vT) : gearLo(c.gear);
      const frac = (c.speed - lo) / Math.max(hi - lo, 1);
      if (c.speed >= hi && c.gear < gears) {   // upshift to go faster; 8th allows X-mode / ERS overspeed
        gearMult = 0.08;
        const gearCeil = hi + 1.5;
        S.revLimited = gearCeil <= accelCeil;
        accelCeil = Math.min(accelCeil, gearCeil);
      } else if (frac < 0.25) gearMult = clamp(0.7 + frac * 1.2, 0, 1);   // mild bog at low revs: downshift for best punch
      // Brake-to-reverse sits below every forward gear band, so the bog above
      // reads negative speed as "infinitely low revs" and clamps gearMult to 0.
      // Throttle then cannot leave REVERSE_MAX until rescue (3 s) jerks the
      // car — measured: 60 frames stuck at -5 m/s with a=0 in manual 1st, while
      // auto (gearMult=1) recovers in 0.5 s. Hold at least standstill 1st-gear
      // bog while reversing so "throttle drives forward again" is true.
      if (c.speed < 0) gearMult = Math.max(gearMult, 0.7);
    }
  }

  // Classify the visible surface BEFORE applying longitudinal forces. Kerbs
  // and the separate pit ribbon remain road, even outside the main half-width.
  let onThrottle; S.hw = hw; S.slopeSin = slopeSin; S.slopeNose = slopeNose; S.mods = mods; S.trMul = trMul; S.gmC = gmC; S.surfaceWet = surfaceWet; S.perfMul = perfMul; S.inp = inp; S.vmax = vmax; S.pitV = pitV; S.cautionV = cautionV; S.deploy = deploy; S.otFree = otFree; S.braking = braking; S.brakeLvl = brakeLvl; S.throttleLvl = throttleLvl; S.gearMult = gearMult; S.accelCeil = accelCeil;
  PerfSpans.begin("car.long"); updateCarLongitudinal(c, dt, S); PerfSpans.end("car.long"); onThrottle = S.onThrottle;
  const ri = S.recordInput; if (ri) { ri.throttle = onThrottle; ri.brake = !!braking; ri.throttleLevel = throttleLvl; ri.brakeLevel = brakeLvl; ri.aero = !!c.xOn; }

  // --- lateral (updateCarLateral) ---
  let steer; S.hw = hw; S.k = k; S.dd = dd; S.vT = vT; S.inp = inp; S.vmax = vmax; S.roomL = roomL; S.roomR = roomR; S.blocker = blocker; S.blockerGap = blockerGap; S.unstuckActive = unstuckActive; S.letPass = letPass; S.aiFreeSpeed = aiFreeSpeed; S.squeezed = squeezed; S.roadL = roadL; S.roadR = roadR; S.alongO = alongO; S.alongDx = alongDx; S.alongDprog = alongDprog; S.chaser = chaser; S.chaserGap = chaserGap; S.lapO = lapO; S.nearbyN = nearbyN; S.sep = sep; S.aiT = aiT; S.braking = braking;
  PerfSpans.begin("car.lat"); updateCarLateral(c, dt, S); PerfSpans.end("car.lat");
  // World-space dynamic bicycle model for the player. c.head = real world
  // heading (rad); c.yawRateCur/c.vLat = yaw rate and body lateral velocity.
  // Per-axle tyre forces (from slip angles, grip-capped) drive yaw and lateral
  // accel — the nose keeps a true world heading so it can point off the tangent
  // (understeer, a slide, leaning into a wall). The car's POSITION integrates in
  // WORLD metres: c.px/c.pz/c.head are the truth, and (c.s, c.x) is read back off
  // them with a local trackFrom() refinement seeded from the previous s (no global
  // Tracks.project(), so progress can't snap onto the wrong leg at a hairpin).
  // Only a hard clamp (WallClamp, a collision push) writes (s, x) back into px/pz.
  // See updateCarBicycle's "MOVE THE CAR" block.
  // Inputs persist in S; the preceding helpers already wrote their output fields.
  PerfSpans.begin("car.bike"); updateCarBicycle(c, dt, S); PerfSpans.end("car.bike"); steer = S.steer;
  // WallClamp (js/physics/wall-clamp.js): barrier / pit / gantry hard clamp +
  // human slide-along scrub + conditional road→world writeback when xPinned.
  // Collide keeps the post-contact soft clamp; peers editing walls own this file.
  _wallCtx.track = track; _wallCtx.dt = dt; _wallCtx.steer = steer; _wallCtx.soundOn = sfxOn(); _wallCtx.paused = paused;
  WallClamp.apply(c, _wallCtx);
  Damage.observe(c, dt, vT);   // damage record (js/race/damage.js); read by the HUD and opt-in DamageHandling
  c.brakeDemand = braking ? brakeLvl : 0; c.throttleDemand = onThrottle && !braking ? throttleLvl : 0; c.steerCommand = steer;
  c.steerVis = dampS(c.steerVis, steer, 10, dt);
  // Visual nose yaw. The player uses its REAL heading relative to the track
  // tangent, so the body visibly points where the car is actually aimed (turn-in,
  // understeer, a slide) instead of just echoing the stick. AI cars have no world
  // heading, so they lean from steer input + corner curvature (k>0 curves toward
  // screen-left, nose yaws toward -x — hence the negative sign).
  let yawTarget;
  if (c.human && c.head != null) {
    const psi = wrapPi(Math.atan2(smp.t[0], smp.t[2]) - c.head);   // + = nose turned right (+x)
    // No clamp, no lag: the player's psi IS the real world heading relative to
    // the road, and it is already smooth (world-space integration). Clamping it
    // to +-0.7 rad meant the DRAWN car could never point more than 40 deg off the
    // track direction — a spin rendered as a 40 deg crab — and the damp below
    // added ~0.17 s of lag TOWARD the road. Both are the presentation quietly
    // re-orienting the driver to the arc, the same family as the render-position
    // and camera couplings. AI cars still damp (they have no real heading).
    c.yawVis = psi;
    yawTarget = psi;
  } else {
    yawTarget = c.steerVis * 0.35 + clamp(-k * c.speed * 0.14, -0.28, 0.28);
  }
  // Keep the deploy-side player-heading guard: for the player with a real
  // world heading, c.yawVis was already set to psi above — don't re-damp it
  // toward the road (that re-orients the driver to the arc). AI/no-head damp.
  if (!(c.human && c.head != null)) c.yawVis = dampS(c.yawVis, yawTarget, 6, dt);
  // Chassis pitch/roll/heave (brake dive, throttle squat, cornering lean, kerb
  // bob) now live in the C2 visual-suspension springs (js/physics/body-attitude.js),
  // advanced per car in the render loop from axEstSm/speed/yawRateCur/kCur +
  // road height. Render-only — see BodyAttitude.
  // Brake-disc heat (render-only): glows up while braking at speed, cools after.
  // Drives the emissive brake-glow rings on the player's wheels.
  {
    // ALL cars (the AI brake into corners too — a field of glowing discs).
    const heating = braking && vStd(c.speed) > 12;   // vStd: a threshold, not a force — see OT_MIN_SPEED
    c.brakeHeat = clamp((c.brakeHeat || 0) + (heating ? dt * 1.6 : -dt * 0.9), 0, 1);
  }
  {
    // Combustion after-fire is a short throttle-lift transient, not a continuous
    // arcade torch. ERS deployment is electric and never feeds this state.
    // Every car: an AI's onThrottle is always true, so its lift is the moment
    // it starts braking — the car ahead spits on the way into the zone.
    const thr = c.human ? onThrottle : !braking;
    const lifted = !!c.wasOnThrottle && !thr && c.speed > 8;
    c.exhaustPop = lifted ? 1 : Math.max(0, (c.exhaustPop || 0) - dt * 5);
    c.wasOnThrottle = !!thr;
  }
  if (c.retired || c.finished) { c.towing = 0; c.wake = 0; }   // the cue is about driving; both exits skip the block that clears it
  c.collideT = Math.max(0, c.collideT - dt);
  c.contactT = Math.max(0, (c.contactT || 0) - dt);

  // --- advance along track ---
  // Player s was advanced by velocity·tangent above; AI advances by speed*dt in Frenet.
  if (S.recordInput) records.sampleInput(c, S.recordInput);
  PerfSpans.begin("car.adv"); updateCarAdvance(c, dt, ranked, S); PerfSpans.end("car.adv");
}
// updateCar's parts, in the order it calls them: its statements moved VERBATIM (same float ops, same order),
// each a TurboFan unit of its own instead of one 43 KB function that deopted and recompiled whole (PERF-HUNT-2 S1).
function updateCarBrakePlan(c, dt, ranked, S) {
  const { hw, dd, vT, trMul, gmC, inp, pitV, roomL, roomR, blocker, blockerGap, unstuckActive, letPass, roadL, roadR, alongO, alongDx, alongDprog, towCar, towGap, aiT } = S;
  let { vmax, aiFreeSpeed, squeezed, queued } = S, trafCap = Infinity;   // trafCap: the tightest traffic cap, re-applied after X-mode (#14966)
  let braking = false;
  // Pedal travel 0..1 (analog on a pad trigger, 1 on any digital source). The
  // brake force and the longitudinal-accel estimate that feeds the friction
  // ellipse both scale by it, so easing off the brake actually hands grip back
  // to the front tyres — trail-braking you can modulate, not just stamp/lift.
  let brakeLvl = 1;
  // THROTTLE travel, the other half of the same idea. Input.throttleLevel()
  // existed but was dead: the pad's analog trigger was thresholded to a boolean,
  // so a controller could only floor it or lift. Scaling engine accel by it is
  // what makes a part-open throttle a measured exit. DEPLOY IS DELIBERATELY
  // OUTSIDE THIS: ERS is its own button; the throttle must not meter the battery.
  let throttleLvl = 1;
  if (c.human) {
    const drive = S.drive; braking = !!drive.brake;
    brakeLvl = drive.brakeLevel ?? 1;   // continuous from 0; a missing level is full travel (scripted boolean)
    throttleLvl = !inp && autoThrottle() ? 1 : (drive.throttleLevel ?? 1);
    // PLAYER SLIPSTREAM. The AI have towed since day one (the block after
    // brakeDecision below); the human never did — a whole racing mechanic was
    // AI-only. Same window (0.5–TOW_RANGE m ahead, |dx| < TOW_HALF_W), same gain
    // (AiDrive.towGain), same lateral fade. The AI gate it on their curvature
    // lookahead (kMax); the player's gate is DRIVER state — not braking, wheel
    // near straight — because nothing derived from the arc may reach the
    // driver (docs/PHYSICS.md). It reads car positions and nothing else, so it
    // has no curvature site to classify and belongs OUTSIDE that table — not in
    // its "surface" column, which means road geometry. One asymmetry worth
    // knowing: with DRIVING HELP non-zero the assist supplies lock the driver
    // does not, so an assisted car can hold the wheel near centre through a
    // corner and stay inside this gate where an unassisted one could not.
    // The WAKE (c.wake) is positions-only and always recorded — aeroGrip
    // charges it in the corners exactly as the AI is charged; only the tow
    // BENEFIT below sits behind the driver gate.
    c.towing = 0; c.wake = 0;
    if (track) {
      const tw = Collide.scanTow(c, track.total);
      const tc = tw.tc, tg = tw.tg;
      if (tc) c.wake = wakeOf(tg, tc._snapX - c.x);
      if (tc && !braking && Math.abs(c.steerVis || 0) < 0.12) {
        c.towing = c.wake;
        vmax *= 1 + AiDrive.towGain(!!track.street) * c.towing;
      }
    }
  } else {
    // AI: multi-sample brake target (compound corners), soft pedal, craft late-brake on a pass (js/physics/ai-drive.js).
    // Wet (#15851): `look` grows to the planner's own stopping distance; dry it is `near`, which kMax (the tow's straight test) always keeps.
    const near = clamp(c.speed * 1.7, 30, 160), look = near + Math.max(0, c.speed * c.speed / (1.7 * BRAKE * (S.classDrive?.braking ?? 1) * trMul * gmC) - near) * Math.min(1, S.surfaceWet * 4);
    let kMax = 0;
    // The ?lab=aiLod far car reuses last step's corner plan on alternate steps (AiDrive.lodLab); traffic below still runs.
    if (aiLod && aiLod.skip(c, player, pits.inLane(c), blockerGap, unstuckActive)) { braking = aiLod.braking(c); brakeLvl = aiLod.level(c); kMax = aiLod.kMax(c); } else {
    // ON THE LINE the brake target reads the PATH's curvature (TrackLine.pathK:
    // the larger radius the line buys), off it the road's — so a car fighting
    // off-line is slower through the corner, as a real one is. Or on the line 0.4 s back: through fast esses
    // the yaw budget trails the line by 2-6 m at 245 km/h, and read as off-line it braked for the road (#8470).
    // The line PASSING OVER the car within that 0.4 s counts too: at the Ascari exit it swept from 3.2 m one side to 1.7 m the other and HARD braked for the road (#14132).
    const e0 = TrackLine.at(track, c.s).x - c.x, e1 = TrackLine.at(track, c.s - c.speed * 0.4).x - c.x, onLine = e0 * e1 < 0 || Math.abs(e0) < 1.5 || Math.abs(e1) < 1.5;
    // EVERY NODE, NODE-ALIGNED — not every 14 m from the car. A 14 m stride
    // anchored on c.s slid across the 4 m curvature nodes as the car moved, so
    // the sample set (and the min over it) changed every frame and the brake
    // target stepped: throttle/brake chatter at every corner entry. Anchored
    // on the nodes, the window gains one node ahead and drops one behind per
    // node travelled, and the target moves as smoothly as the LUT.
    const dsN = track.total / track.n, directLook = look / dsN + 2 <= AI_LOOK_CAP;   // conservative capacity bound; unusual dense tracks retain the pooled path
    if (!directLook) AiDrive.beginLook();
    // FROM THE CAR, not 12 m ahead of it. The old floor meant the nearest
    // sample sat 12 m away, and brakeTarget's entry speed for a sample is
    // sqrt(vC² + 2·brake·0.85·d) — so the AI only ever had to be at
    // sqrt(vC² + 449) by the time the corner arrived, and never at vC. It was
    // free speed in every corner, worth more than the whole easy→hard range,
    // and it flattened skill and difficulty most in the slow corners where the
    // constraint should bite hardest (docs/notes/AI-FIELD-RESEARCH.md).
    const node0 = Math.ceil(c.s / dsN), ss0 = node0 * dsN;
    // CACHED PER CAR (PERF-HUNT-2 S6; c._lk, never split by the coach's rewind): a sample is a pure function of its
    // absolute node, ss = (node0+i)*dsN, so a forward step of k < n nodes shifts the window and computes only the
    // tail, bit-identical to a refill (#13900, brake-lookahead-shift.test.mjs); a line or track change refills.
    const lk = c._lk || (c._lk = { node: -1, on: false, track: null, n: 0, v: new Float64Array(AI_LOOK_CAP), a: new Float64Array(AI_LOOK_CAP), b: new Float64Array(AI_LOOK_CAP), m: new Float64Array(AI_LOOK_CAP) });   // m: AiDrive.bankGrip(b), cached (PERF-HUNT-4 B-F4)
    if (lk.on !== onLine || lk.track !== track) { lk.node = node0; lk.on = onLine; lk.track = track; lk.n = 0; }
    else if (lk.node !== node0) {
      const k = node0 - lk.node, n = lk.n;
      if (k > 0 && k < n) { lk.v.copyWithin(0, k, n); lk.a.copyWithin(0, k, n); lk.b.copyWithin(0, k, n); lk.m.copyWithin(0, k, n); lk.n = n - k; } else lk.n = 0;
      lk.node = node0;
    }
    let lkI = 0;
    for (let d = ss0 - c.s; d < look; d += dsN, lkI++) {
      if (lkI < lk.n) {
        if (lk.a[lkI] > kMax && d < near) kMax = lk.a[lkI];
        if (!directLook) AiDrive.pushLook(d, lk.v[lkI], lk.b[lkI], lk.m[lkI]);
        continue;
      }
      // Tracks.curvature / pathK / bankAngle all wrap s themselves.
      const ss = (node0 + lkI) * dsN;
      const kk = Tracks.curvature(track, ss);
      const ak = Math.abs(kk);
      if (ak > kMax && d < near) kMax = ak;
      const lkV = onLine ? TrackLine.pathK(track, ss) : kk, line = onLine && TrackLine.at(track, ss);
      // Positive relative bank supports this turn (+k is left, +roll raises the right edge).
      const lkB = Math.sign(lkV) * Tracks.bankAngle(track, ss, line ? line.x * line.w : 0);
      const lkM = AiDrive.bankGrip(lkB);
      if (!directLook) AiDrive.pushLook(d, lkV, lkB, lkM);
      if (lkI < AI_LOOK_CAP) { lk.v[lkI] = lkV; lk.a[lkI] = ak; lk.b[lkI] = lkB; lk.m[lkI] = lkM; lk.n = lkI + 1; }
    }
    _aiBr.traits = aiT; _aiBr.samples = directLook ? AiDrive.lookWindow(lk.v, lk.m, lkI, ss0 - c.s, dsN, lk.b) : AiDrive.endLook(); _aiBr.latMax = LAT_MAX * (S.classDrive?.cornering ?? 1); _aiBr.diffCorner = AiDrive.diffCorner(dd.corner, c.skill, c._bandNow || 0, AiDrive.paceTrim(TIER_V[c.tier] * c.skill)) * (c._trYT ? AiDrive.trailYieldCorner(c._trYT) : 1);   // the level's corner ceiling (AiDrive.diffCorner): the band lifts authority up to it, never past
    _aiBr.aeroLoad = c.aeroLoad; _aiBr.brake = BRAKE * (S.classDrive?.braking ?? 1) * trMul * gmC; _aiBr.pace = driveTune.PACE; _aiBr.vmax = VMAX;   // the wet road's own loss (docs/PHYSICS.md §Braking): the planner must stop as the executor below does
    _aiBr.grip = gmC * S.tyreGrip * dirtyAirMul(c.wake || 0, c.speed);   // the wake costs the AI its corner too: the planner solves Z-mode corners, where whole-grip IS wakeAeroGrip (#12433)
    _aiBr.speed = c.speed; _aiBr.blocker = !!blocker; _aiBr.blockerGap = blockerGap;
    _aiBr.blockerSpeed = blocker ? blocker._snapSpeed : 0;
    _aiBr.roomL = roomL; _aiBr.roomR = roomR; _aiBr.team = c.team; _aiBr.seat = c.seat; _aiBr.stats = c.houseStats;
    _aiBr.errMul = AiDrive.mistakePhase(c.errT) === 1 ? AiDrive.mistakeBrakeMul() : 1;   // a missed braking point
    const br = AiDrive.brakeDecision(_aiBr);
    braking = br.braking;
    brakeLvl = br.brakeLvl;
    if (aiLod) aiLod.put(c, braking, brakeLvl, kMax);
    }
    // Slipstream: in the wake ahead on a straight, shed drag and gain top speed —
    // what lets a following car CLOSE and pull out to pass instead of queueing.
    // Applied BEFORE the queue cap, so it never rams the car directly ahead (the
    // cap bounds it) but surges the instant we draw out of that car's box. Fades
    // with gap + lateral offset; straight only (the wake is behind the car).
    // The WAKE is recorded whatever the corner does — dirty air is a property
    // of sitting behind a car, and it is in the CORNERS that it decides
    // anything. The tow keeps its own straight-only gate below: a slipstream
    // needs a straight, a wake does not.
    c.wake = towCar ? wakeOf(towGap, towCar._snapX - c.x) : 0;   // cleared in clear air, or dirtyAirMul sticks
    c.towing = (towCar && !braking && kMax < 0.006) ? c.wake : 0;
    if (c.towing > 0) {
      // Pass hunger lifts the tow on permanents when we have a pace edge on the
      // car ahead (AiDrive.towGain); streets and the player path stay base gain.
      const towH = AiDrive.hungerOf(!!track.street, aiT, vT, c.queueT || 0, paceVmax(towCar), S.pvA, scriptPace(towCar), scriptPace(c));   // pooled bag
      vmax *= 1 + AiDrive.towGain(!!track.street, towH) * c.towing;
    }
    // THE LANE'S CAP, LAST: the phase, tyre, fuel and tow multipliers above
    // are pace, and a limit is not pace — the tow alone ran a queue down the
    // Bahrain lane at 91 km/h under an 80 limit (measured).
    if (pitV >= 0) vmax = Math.min(vmax, pitV);
    // queue behind the car blocking our lane (prog-based, immune to rank swaps):
    // cap our pace to it, braking if closing fast, so we tuck behind not ram.
    // The follow distance is a TIME HEADWAY (AiDrive.followGap: s0 + v·T),
    // tightened while a pass is latched or armed, or in a tow on a straight.
    // NOT against the car we are committed to passing once we are laterally
    // clear of it: the cap re-binding at |dx| < 2.2 is exactly what turned every
    // pull-out into a re-queue (the pass latch below owns that decision). 1.8 is
    // inside the 2.2 blocker box on purpose — hysteresis, so the two edges
    // cannot chatter against each other.
    // THE QUEUE WINDOW REACHES PAST THE FOLLOW GAP: a 16 m window under a 20-28 m
    // headway never held the car (it hovered at the edge, uncapped), so queue
    // pressure never built and a stuck car never got impatient.
    const followR = blocker ? AiDrive.followGap(aiT, !!track.street, c.speed, c.passOf || c.atkOn || c.towing > 0 ? 1 : c.atkWant ? 0.6 : 0, c.team, c.seat, blocker, c.houseStats, (c.runT || 0) + AiStart.startGapT(c.calm = AiStart.startCalm(c.launchOn, c.calmUntil, raceT)), carWet(c), raceWeather === "fog") : 0;
    const qBr = BRAKE * S.wetBr;
    const qWin = AiDrive.queueReach(Math.max(16, followR + 6), c.speed, blocker ? blocker._snapSpeed : 0, qBr, vT / VMAX);
    const capBlocks = blocker && blockerGap < qWin &&
      !(blocker === c.passOf && Math.abs(c.x - blocker._snapX) >= 1.8);
    if (blocker && blockerGap < qWin) aiFreeSpeed = vmax;   // our pace with this car gone (AiDrive.otWant)
    c.queueT = AiDrive.queueTime(c.queueT, capBlocks && blocker === c._qOf && cautionLevel() < FLAG.VSC, dt); c._qOf = capBlocks ? blocker : null;   // held behind the SAME car (AiDrive.queuePress)
    if (capBlocks) {
      // Held behind a car SERVING A STOP (or queued for one), not by the ground
      // — the pit-lane rescue reads this. Only a lane car: a car welded to
      // anything else in there still gets its rescue.
      queued = pits.inLane(blocker);
      // ON THE LANE THE CARS QUEUE (AiDrive.laneFollow): a wider held gap, and
      // the crawl floor dropped so a car behind one on the jacks comes to REST
      // instead of being commanded into its gearbox. BOTH ends must be pit-held,
      // so nothing about racing traffic changes.
      const onLane = queued && pits.held(c);
      const follow = onLane ? AiDrive.laneFollow() : followR;
      // Floored (AiDrive.queueFloor): the cap may match the blocker's pace but
      // must never command a STANDSTILL — which it did behind a stopped car,
      // and a stopped AI can never steer out. The crawl is itself capped at the
      // vmax race control already granted, so VSC and red flag still win.
      const q = blocker._snapSpeed + clamp(blockerGap - follow, -6, 8);
      const crawl = onLane ? 0 : Math.min(AiDrive.queueFloor(!!track.street) * pace.k, vmax);
      vmax = Math.min(vmax, trafCap = Math.max(q, crawl));
      const qb = AiDrive.queueBrake(c.speed, blocker._snapSpeed, !!track.street, blockerGap, follow, qBr, vT / VMAX);
      if (qb) { braking = true; brakeLvl = qb; }
    }
    // The other half of LET PASS: stop accelerating away. A multiplier, not a
    // threshold, so it eases at every OVERALL SPEED by construction.
    if (letPass && !c._trYT) vmax *= AiDrive.letPassEase(aiT);   // a trail yield already lifted (trailYieldEase, above _vmaxNow)
    // SQUEEZED (AiDrive.squeezeEase / squeezeBrake): touching a car we must
    // yield to, with no lane to yield into — back out under its speed, brake
    // dabbed, until we are clear. The pass latch below reads it too.
    const ao = alongO?._qOf !== c ? alongO : null; if (ao && c.sbsT > AiDrive.SBS_COMMIT_MIN) {   // ao: alongside unless it queues on US (then IT yields; both yielding capped each to the other, 54→18 m/s at Monza #8151). sbsLimits' commitT floor: below it no bag is filled
      const sb = AiDrive.sbsArgs(!!track.street, aiT, vT, ao, S.pvA, scriptPace(c), paceVmax(ao), scriptPace(ao)), sbl = AiDrive.sbsLimits(sb);   // pooled; one concede feeds commitT and ease
      if (c.sbsT > sbl.commitT && c.passOf !== ao && ao._snapSpeed >= c.speed - 0.5 * vT / VMAX) vmax = Math.min(vmax, trafCap = Math.min(trafCap, ao._snapSpeed * sbl.ease));   // COMMIT OR YIELD: tuck in behind
    }
    squeezed = c.contactT > 0 && !!ao && AiDrive.sideYieldsA(-alongDprog, c.x, ao._snapX, c.kTurn) &&
        (alongDx <= 0 ? Math.min(roomR, roadR) : Math.min(roomL, roadL)) < AiDrive.minLatGap(hw, !!track.street);
    if (squeezed) {
      vmax = Math.min(vmax, trafCap = Math.min(trafCap, ao._snapSpeed * AiDrive.squeezeEase(!!track.street)));
      if (!unstuckActive) { braking = true; brakeLvl = Math.max(brakeLvl, AiDrive.squeezeBrake()); }
    }
    // when wedged in/stopped, power out instead of braking
    if (unstuckActive) { braking = false; brakeLvl = 0; }
  }
  S.vmax = vmax; S.trafCap = trafCap; S.aiFreeSpeed = aiFreeSpeed; S.squeezed = squeezed; S.queued = queued; S.braking = braking; S.brakeLvl = brakeLvl; S.throttleLvl = throttleLvl;
}
function updateCarLongitudinal(c, dt, S) {
  const { hw, slopeSin, slopeNose, mods, surfaceWet, perfMul, throttleLvl, trMul, gmC, wetBr, inp, vmax, pitV, cautionV, otFree, braking, brakeLvl, accelCeil } = S;
  let { deploy } = S;
  // A NaN speed is sticky through the max/min below and would poison PlayerForces for good (#11218 H2).
  if (!Number.isFinite(c.speed)) c.speed = 0; c.onKerb = Tracks.onKerb(track, c.s, c.x) > 0;
  c.inPitLane = Math.abs(c.x) > hw && Tracks.inPitLane(track, c.s, c.x);
  c.offroad = Math.abs(c.x) > hw && !c.onKerb && !c.inPitLane;
  const surfaceMu = c.offroad ? lerp(1, OFF_GRIP, clamp(Tracks.kerbGrassDepth(track, c.s, c.x, hw) / 1.5, 0, 1)) : 1;
  const brakeLoad = S.classDrive ? S.classDrive.brakeLoad(c.speed, vTop(), aeroDfMult(c)) : 1;
  const roadBrake = BRAKE * trMul * (c.human ? mods.braking : S.classDrive?.braking ?? 1) * gmC * brakeLoad;
  // Rolling resistance and pedal braking share a budget below tarmac braking.
  // Reserve drag first so a throttle-on excursion still slows; the remaining
  // pedal force grows continuously with demand, even with weak or worn brakes.
  const grassDrag = Math.min((1 - surfaceMu) * 24, roadBrake * .75);
  let surfaceBrake = c.offroad
    ? Math.min(roadBrake * surfaceMu, Math.max(0, roadBrake * .95 - grassDrag)) : roadBrake;
  if (S.classDrive?.abs) surfaceBrake *= S.classDrive.abs(c, S.vT, dt, braking);
  // `braking` skips the coast drag, so a LIVE pedal never slows less than lifting (the old max(0.15, level) step's job); scripted input is exact.
  // ONE value: the speed integration and the weight-transfer estimate (axEstTarget) both read it.
  const brakeDecel = c.human && !inp ? Math.max(surfaceBrake * brakeLvl, COAST_DRAG * (S.classDrive?.coast ?? 1)) : surfaceBrake * brakeLvl;
  const longitudinalSpeed = c.speed;

  // --- integrate speed ---
  // AI always drives; the player holds GAS unless auto-throttle is on (then the
  // car accelerates on its own and braking still takes over below).
  // Suppress auto-throttle while wallT > 0 (just bounced off a wall) so the car
  // doesn't immediately re-pin itself: the player has to steer clear first.
  const wallPinned = c.human && (c.wallT || 0) > 0;
  const onThrottle = !c.human || !!S.drive.throttle || (!inp && autoThrottle() && !wallPinned);
  if (S.classDrive) S.gearMult *= S.classDrive.pull(c, S.vT, dt, onThrottle && !braking ? throttleLvl : 0);
  const gearMult = S.gearMult;
  if (!onThrottle || braking) {
    deploy = 0;   // a lift or brake suspends both requests without charging them
    if (otFree) OvertakeMode.consume(c, dt, false, otTimeFor(c));
    c.deploying = false;
  }
  if (braking) {
    if (c.speed > 0) {
      // The wet road takes braking as it takes cornering: brakeDecel carries gmC, 1 on dry slicks (docs/PHYSICS.md §Braking). The AI pays
      // it too: its `tread: null` resolves to the right compound for both.
      c.speed = Math.max(0, c.speed - brakeDecel * dt);
    } else if (inp === PAUSED_NET_INPUT) {
      // The pause brake also stops a car already in reverse.
      c.speed = Math.min(0, c.speed + brakeDecel * dt);
    } else if (c.human && state === "race" && (pitV < 0 || !c.pitArmed)) {   // a called stop braked short of its box reversed away from it (#8345 F1)
      // Stopped and still braking: crawl backwards so the player can ease off a
      // wall or re-aim after a spin. Capped slow; throttle drives forward again.
      c.speed = Math.max(REVERSE_MAX, c.speed - REVERSE_ACCEL * surfaceMu * dt);
    }
    c.energy = Math.min(1, c.energy + regenFor(c) * REGEN_BRAKE_MUL * (c.human ? Math.min(1, REGEN_PEDAL_K * brakeLvl) : 1) * regenSpeedK(c) * dt);   // the player's pedal scales it (#7922 m3)
  } else if (!onThrottle) {
    // coasting: gentle engine-braking/drag both ways (don't snap reverse to 0).
    // X-mode sheds part of that drag — a lift-and-coast in the low-drag wing
    // carries further, which is the whole point of opening it.
    const cd = COAST_DRAG * (S.classDrive?.coast ?? 1) * (1 - xCoastCut(c) * (c.aeroX || 0));
    if (c.speed > 0) c.speed = Math.max(0, c.speed - cd * dt);
    else if (c.speed < 0) c.speed = Math.min(0, c.speed + cd * dt);
    c.energy = Math.min(1, c.energy + regenFor(c) * regenSpeedK(c) * dt);
  } else {
    // The AI's launch (AiDrive.launchPlan): no throttle before its reaction, then
    // its own getaway for three seconds. A grid that accelerated as one held its
    // 8 m pitch to T1 — see the start test in ai-racecraft-vm.
    const launch = c.launchOn ? AiStart.launchMul(raceT - launchT0, c.launch) : 1;
    if (c.launchOn && AiStart.launchDone(raceT - launchT0, c.launch)) { c.launchOn = false; c.calmUntil = launchT0 + AiStart.startCalmS(); }
    const engine = ACCEL * driveTune.PACE * perfMul * (c.human ? mods.accel * throttleLvl : launch) * clamp(1 - c.speed / Math.max(vmax, 1), 0, 1) * gearMult;
    let deployDt = dt;
    const thrustMu = surfaceMu * TyreModel.tractionMul(gmC, surfaceWet, vStd(Math.abs(c.speed)));   // a wet launch spins; exactly surfaceMu in the dry
    if (S.revLimited && deploy > 0) {
      // The gearbox clips powered speed before grade and surface drag. Fill the headroom
      // with the engine first, then bill and deliver only the electric thrust that fits.
      const thrustStep = deploy * thrustMu * dt;
      const share = state === "race" && thrustStep > 0 ? clamp((accelCeil - (c.speed + engine * thrustMu * dt)) / thrustStep, 0, 1) : 0;
      deploy *= share;
      deployDt *= share;
    }
    if (otFree) deploy *= OvertakeMode.consume(c, deployDt, deploy > 0, otTimeFor(c));
    if (deploy > 0 && !otFree) { c.energy = Math.max(0, c.energy - drainFor(c) * deployDt); if (c.energy <= 0) c.boostOn = false; }   // auto-release the toggle when drained
    c.deploying = deploy > 0;
    const a = (engine + deploy) * thrustMu * (state === "race" ? 1 : 0);
    if (!c.human) c.accSm = dampS(c.accSm ?? 0, a, 6, dt);   // what this car is pulling — AiDrive.otWant reads it on the blocker
    // A ceiling that drops under the car (VSC vmax cut, limiter downshift) bleeds
    // at coast drag rather than scrubbing up to 25 m/s in one step.
    // S.axThr: the most pull the race gate and the accelCeil clip let through, which caps axEstTarget's throttle term (#11218 H1).
    const v0 = c.speed; S.axThr = state !== "race" || v0 > accelCeil ? 0 : (accelCeil - v0) / dt || 0;
    c.speed = v0 > accelCeil ? Math.max(accelCeil, v0 - COAST_DRAG * dt) : Math.min(accelCeil, v0 + a * dt);
    // Part-load harvest, never while the same motor is deploying, or BOOST out
    // of a slow corner would recharge the battery it is spending.
    if (c.speed < vmax * 0.5 && !(deploy > 0)) c.energy = Math.min(1, c.energy + regenFor(c) * regenSpeedK(c) * dt);
  }
  // --- slope gravity: climbs gently bleed speed, descents gently feed it back.
  // slopeSin is the road tangent's vertical component (+uphill / -downhill).
  // Two guards so elevation never feels wrong: a descent can NEVER push you past
  // your own top speed (uncapped overspeed flings the car off at the bottom
  // of a hill), and the pull is magnitude-capped so a steep ramp can't act like an
  // invisible wall. Race-only so the grid doesn't creep during the countdown.
  if (state === "race" && slopeNose) {
    const a = clamp(-GRAVITY_SLOPE * slopeNose, -ACCEL * 0.5, ACCEL * 0.5);   // m/s^2
    if (a < 0) {                                   // uphill: gentle bleed
      if (c.speed > 0) c.speed = Math.max(0, c.speed + a * dt);
    } else {                                        // downhill: feed, with a small
      // overspeed margin so a long descent actually gives you something (a hard
      // clamp to vmax made steep downhills feel inert once at pace).
      // Gravity may ADD up to the 6 % margin; it must not confiscate ERS/X
      // leftover already above it (that snap is what made hills clip).
      const cap = c.human ? vmax * 1.06 : Math.min(vmax * 1.06, accelCeil);
      // ...but not into a car the BRAKES are holding: at a standstill gravity's a·dt re-took the
      // `speed > 0` braking branch every step, so brake-to-reverse never engaged on any descent.
      if (c.speed < cap && !(braking && c.speed <= a * dt)) c.speed = Math.min(cap, c.speed + a * dt);
    }
  }
  // CAUTION: a cut vmax is only an acceleration ceiling above, so a car above the delta pace bled at coast drag (and
  // never on a descent, which skips the bleed below) and was still rolling at the restart. Brake it down for real, by
  // no more than a wet tyre holds (#15851: only a slick on snow holds under half a pedal).
  if (pitV >= 0 && c.speed > pitV) c.speed = Math.max(pitV, c.speed - BRAKE * Math.min(CAUTION_BRAKE, wetBr) * dt);
  // HELD IN THE BOX. The one moment the pit lane takes the car off the driver:
  // everything else about a stop is driven. Braking to a stop is the driver's
  // job (PitLane only latches `box` once the car is genuinely slow there), so
  // this holds rather than decelerates.
  if (c.pitState === "box") c.speed = 0;
  if (cautionV >= 0 && c.speed > cautionV) c.speed = Math.max(cautionV, c.speed - BRAKE * Math.min(raceCtl.level > FLAG.YELLOW ? CAUTION_BRAKE : 1, wetBr) * dt);
  // Flat / climb: bleed leftover overspeed toward the 6 % margin. Skip on a
  // real descent so gravity-kept ERS/X speed survives the hill.
  if (state === "race" && c.speed > vmax * 1.06 && slopeSin >= -0.03) {
    c.speed = Math.max(vmax * 1.06, c.speed - COAST_DRAG * 0.35 * dt);
  }
  // AI needs revs for the wheel and rival audio. Class rivals also use
  // the six-speed power curve and upshift cut. Only local shifts play cues.
  const gearSpeed = Math.max(0, c.speed);   // gearbox readout ignores reverse crawl
  if (!c.human || !gearsManual()) {
    const ng = S.classDrive ? S.classDrive.autoGear(c, vTop()) : naturalGear(gearSpeed);
    if (S.classDrive && ng > c.gear) c.shiftT = S.classDrive.shift;
    if (c.local && c.human && ng !== c.gear && state === "race" && sfxOn()) GameAudio.shift(ng > c.gear);   // your gearbox, not a VS FRIEND rival's
    if (c.local && c.human && ng > c.gear && typeof VisualShiftCues !== "undefined" && VisualShiftCues.upshift) VisualShiftCues.upshift();
    c.gear = ng;
  }
  c.rpm = S.classDrive ? S.classDrive.rpm(c, vTop(), IDLE_RPM, MAX_RPM) : rpmFor(c.gear, gearSpeed);

  // Passive resistance never raises speed to the crawl floor or prevents a stop.
  if (c.offroad) {
    const grassFloor = GRASS_V * 0.6 * pace.k;
    if (c.speed > grassFloor) c.speed = Math.max(grassFloor, c.speed - grassDrag * dt);
    c.offT += dt;
    // ONE STRIKE PER TRIP OFF (#5945 1A): `offCut` latches the count until the car rejoins.
    if (c.offT > 1.2 && !c.offCut) {
      c.offT = -2; c.offCut = true;   // grace before next count
      c.cuts++;
      // A LAP WITH A COUNTED CUT IS NOT A TIMED LAP — in ANY session. A time
      // trial is a leaderboard (a lap run off-track replaced a 42 s record with
      // 5 s, 2026-09-22), qualifying grids on it, and in the race the FIA
      // deletes it too ("Lap Deleted / Strike", 2026 Penalty Guidelines): every
      // car, so a cut lap cannot be anyone's best or the fastest lap. Only the
      // TIME goes — the lap still counts for distance (lineTransition bumps
      // c.lap regardless). Reuses the cut the engine already counted (1.2 s off,
      // past the grace) and the latch the crossing already clears.
      c.incidentInvalidLap = true;
      // A cut quali lap is DELETED, not replaced: with no valid lap the sheet
      // gave the player the model's time, which could be pole (endRace).
      if (c.isPlayer && isQuali() && c.lap >= 1) quali.markDeletedLap(c, qualiNet.hasArmed());   // lap 0 is the untimed run-up
      // THE RACE LADDER (FIA 2026 Penalty Guidelines): strikes 1-2 are
      // warnings, the 3rd is the black-and-white flag, the 4th AND EACH
      // ADDITIONAL one is +5 s — no reset, no +10 s step (that was a pre-2026
      // reading). EVERY car pays (it feeds classification) so the AI cannot cut
      // for free; only the player gets the cues. `cutWarn` is the race's strike
      // count (HUD dots, coach, agentview); `cuts` stays the LIFETIME total the
      // career `clean` objective and the archive read (js/career/career.js).
      // Time trial, practice and qualifying have no classification to price, so their
      // count simply cycles (docs/BUGS.md B2 / defect ledger; practice #10303).
      const priced = !isPractice() && !isQuali();   // isPractice() covers time trial
      c.cutWarn = (c.cutWarn | 0) + 1;
      const strikes = SportingRegs.TRACK_LIMITS_STRIKES;
      if (!priced) {
        if (c.cutWarn >= strikes) c.cutWarn = 0;
        if (c.isPlayer) { if (!flyingStart.retry?.spoiled("off")) announce(c.lap >= 1 ? "OFF TRACK: LAP WON'T COUNT" : "OFF TRACK", 1.2, "penalty-warn"); if (soundOn) GameAudio.offtrack(); }
      } else if (c.cutWarn >= strikes) {
        const sec = SportingRegs.TRACK_LIMITS_PEN_S;
        SportingRegs.addPenalty(c, "track-limits", sec, "track limits"); Log[c.isPlayer ? "info" : "debug"]("game", "Penalty track-limits car=" + c.code + " +" + sec + "s total=" + c.penalty + "s lap=" + c.lap);
        if (c.isPlayer) { announce("+" + sec + "s TRACK LIMITS PENALTY", 2, "penalty-hit"); if (soundOn) GameAudio.penalty(); }
      } else if (c.isPlayer) {
        announce("TRACK LIMITS " + c.cutWarn + "/" + strikes + (c.cutWarn === strikes - 1 ? " — BLACK & WHITE FLAG" : ""), 1.2, "penalty-warn");
        if (soundOn) GameAudio.offtrack();
      }
    }
  } else if (c.offCut || c.offT !== 0) {
    // Rejoined after a counted trip: the -2 grace starts here. Else relax from BOTH sides (a frozen -2 made the next trip need 3.2 s, not 1.2).
    c.offT = c.offCut ? -2 : c.offT > 0 ? Math.max(0, c.offT - dt) : Math.min(0, c.offT + dt); c.offCut = false;
  }

  // --- kerbs (drivable, unlike walls): riding one rumbles and costs a little
  // grip + speed, but you can stay on it. Distinct from going off into grass.
  // Speed cut follows kerbGripSm (λ=12), not raw onKerb — that flag flickers ~20 Hz.
  // It fades in below vStd 10: flat, it beat drive from rest (#6481).
  c.kerbGripSm = dampS(c.kerbGripSm ?? 1, c.onKerb ? 0.7 : 1, 12, dt);
  if (c.kerbGripSm < 0.999) { const v = Math.abs(c.speed); c.speed = Math.sign(c.speed) * Math.max(0, v - 6 * (1 - c.kerbGripSm) / 0.3 * Math.min(1, vStd(v) / 10) * dt); }
  if (c.onKerb && c.isPlayer) c.kerbCueT = KERB_CUE_HOLD;
  // The raw onKerb flag is a floor-indexed per-node lookup (TrackMesh.onKerb)
  // and flickers at the ~4 m node rate at speed (≈20 Hz at 300 km/h) when the
  // car straddles the kerb line. Run the CUES on a short sticky hold so
  // rumble/shake/haptics read as one continuous kerb strike instead of a
  // machine-gun re-arm of the trauma shake every node.
  if (c.isPlayer && (c.kerbCueT = Math.max(0, (c.kerbCueT || 0) - dt)) > 0) {
    feel.shake = Math.max(feel.shake, KERB_SHAKE);     // continuous light rumble via shake
    c.kerbSndT = (c.kerbSndT || 0) - dt;
    if (sfxOn() && c.kerbSndT <= 0) { GameAudio.rumble(); c.kerbSndT = 0.07; }
    if ((c.kerbHapT = (c.kerbHapT || 0) - dt) <= 0 && !paused) { Input.vibrate(15); Input.rumble(0.25, 90, "kerb"); c.kerbHapT = 0.12; }
  }

  // Signed observed acceleration, including braking/grass, for AI lane
  // prediction. Keep the existing engine-pull accSm contract separate.
  c.corridorAccel = dampS(c.corridorAccel || 0, (c.speed - longitudinalSpeed) / Math.max(dt, 1e-6), 6, dt);
  S.deploy = deploy; S.surfaceMu = surfaceMu; S.brakeDecel = brakeDecel; S.onThrottle = onThrottle;
}
function updateCarLateral(c, dt, S) {
  const { hw, k, dd, vT, inp, vmax, roomL, roomR, blocker, blockerGap, unstuckActive, letPass, aiFreeSpeed, squeezed, roadL, roadR, alongO, alongDx, alongDprog, chaser, chaserGap, nearbyN, aiT, braking } = S;
  let { sep } = S;
  // --- lateral ---
  let steer, gripScale;
  S.pvB = c.human ? 0 : paceVmax(c);
  if (c.human) {
    steer = S.drive.steer; if (inp) steer = clamp(+inp.steer || 0, -1, 1);   // a scripted/network steer is clamped at the read (W26 row 8)
    if (S.recordInput) S.recordInput.steer = steer;   // dt: ramps advance per physics step
  }
  else {
    // Adaptive preferred lane: under traffic density, slowly bias toward the
    // freer side so midfield trains fan out instead of locking one line forever.
    _aiLane.traits = aiT; _aiLane.nearby = nearbyN; _aiLane.roomL = roomL; _aiLane.roomR = roomR;
    _aiLane.street = !!track.street; _aiLane.baseLane = c.lanePref != null ? c.lanePref : c.lane;
    _aiLane.queueT = c.queueT || 0;
    c.lane = AiDrive.adaptLane(c.lane, _aiLane, dt); c.laneClr = AiDrive.laneClear(c.laneClr, !c.launchOn && raceT >= (c.calmUntil || 0) && !blocker && chaserGap >= c.speed / 4 && !S.towCar && !(_stopped.length && Collide.parkedAhead(c, _stopped, track.total, AiDrive.hazardReach(c.speed))), dt);   // #5330 (not in launch/calm: lanes to T1); chaser: 0.25 s (#6575)
    const kA = Tracks.curvature(track, wrapS(c.s + clamp(c.speed * 0.7, 18, 70)));
    // THE LINE (TrackLine, baked at build): outside-inside-outside through every
    // corner, read a short way ahead so the lateral step's lag does not turn in
    // late. Its weight is 1 in a corner window and 0 on a straight, where the
    // car's own lane preference spreads the field instead. The old target was
    // `-kA * 130 * hw` mixed 55 % with the lane: an inside-hugging line that
    // entered corners already inside (measured on monza: entry +1..+3.6 m
    // inside, apex only +1.2 m inside), and a lane-biased car apexed on the
    // OUTSIDE all lap. AiDrive.lineFollow says how much of the line a driver
    // takes; the remainder is their lane, which is what makes the field two
    // lines wide into a corner instead of one.
    // LINE FAMILY (TrackLine.at's third argument): defending, or
    // passing on the inside of the next corner, reads the INNER line (inside
    // on entry); passing around the outside reads the OUTER one (wide through
    // the long corners). Damped, so a pass or a defence is one coherent line
    // change from entry to exit rather than a sideways push on the racing line.
    const famWant = c.passOf ? (c.passSide * -(kA >= 0 ? 1 : -1) > 0 ? 1 : -1) : (c.defendSide ? 1 : 0);
    c.aiFam = dampS(c.aiFam || 0, famWant, 1.5, dt);
    const lead = clamp(c.speed * 0.3, 8, 25);
    const follow = AiDrive.lineFollow(!!track.street, AiDrive.houseStyle(c.team, c.seat, c.houseStats).hold);
    const laneX = c.lane * (hw - 1.2);
    const ln = TrackLine.at(track, wrapS(c.s + lead), c.aiFam);
    let targetX = clamp(lerp(laneX, ln.x, lerp(ln.w * follow, 1, c.laneClr || 0)), -(hw - 1.0), hw - 1.0);
    // The target path's TANGENT (m/m) 4 m further on: the feed-forward heading
    // the controller below steers to, so the line is followed, not chased.
    // (`ln` is TrackLine.at's shared object — targetX is read before this call.)
    const ln2 = TrackLine.at(track, wrapS(c.s + lead + 4), c.aiFam);
    let tanT = (clamp(lerp(laneX, ln2.x, lerp(ln2.w * follow, 1, c.laneClr || 0)), -(hw - 1.0), hw - 1.0) - targetX) / 4;
    // A missed braking point runs WIDE: the target goes most of the way to the outside edge.
    if (AiDrive.mistakePhase(c.errT) === 1 && Math.abs(kA) > 0.004) targetX = lerp(targetX, Math.sign(kA) * (hw - 0.9), 0.7);
    // Overtake: if a slower car is blocking our lane ahead, ease toward the side
    // with more room to pass. Collision-aware — the move is scaled down if that
    // side is also tight (a car alongside or a wall), so we don't dive into a
    // gap that isn't there. Uses the prog-based blocker, immune to rank swaps.
    let overtake = 0;
    const CLEAR = AiDrive.minLatGap(hw, !!track.street);
    c.passCool = Math.max(0, (c.passCool || 0) - dt);
    c.passFailT = Math.max(0, (c.passFailT || 0) - dt);
    const _atk = TrackLine.attackAt(track, c.s);   // where the move is on (baked attack zones)
    // THE NEXT CORNER (AI-only reads): its curvature just past the turn-in owns the pass side and the level side-by-side; its zone's quality says whether to get a run.
    c.kTurn = _atk.toTurnIn < 400 ? AiDrive.cornerK(Tracks.curvature(track, wrapS(c.s + _atk.toTurnIn + 10)), Tracks.curvature(track, wrapS(c.s + _atk.toTurnIn + 30)), Tracks.curvature(track, wrapS(c.s + _atk.toTurnIn + 55))) : 0;
    const blockerVmax = blocker ? paceVmax(blocker) : 0;
    const _passH = blocker ? AiDrive.hungerOf(!!track.street, aiT, vT, c.queueT || 0, blockerVmax, S.pvB, scriptPace(blocker), scriptPace(c)) : 1;   // pooled bag (audit4 I4 F2)
    c.runT = blocker && blockerGap < 40 ? AiDrive.runExtra(k, track.attackQ ? track.attackQ[Math.floor(wrapS(c.s + _atk.toTurnIn - 2) / track.total * track.n) % track.n] : 0, c.atkWant, !!track.street, _passH) : 0;
    // MISTAKES (AiDrive.mistakeChance): pressure is the share of the last six
    // Slice 4: easy/normal visibility lift lives in AiDrive.mistakeChance (DIFF.err frozen).
    // seconds with a car within 0.6 s behind; the roll is once per braking
    // point, from a hash (never simRnd), and never while alongside a car.
    _aiDefend.lapped = Math.abs(chaser?._snapProg - c.prog) > track.total / 2;   // a lap apart, either way: no pressure (#14775), no cover; no chaser: NaN, false
    c.pressT = clamp((c.pressT || 0) + (!_aiDefend.lapped && chaserGap < 0.6 * Math.max(c.speed, 10) ? dt : -dt * 0.5), 0, 6);
    c.errT = Math.max(0, (c.errT || 0) - dt);
    if (_atk.toTurnIn < Math.max(c.speed, 10) * 1.2) {
      const zk = Math.round(wrapS(c.s + _atk.toTurnIn));
      if (zk !== c.zoneKey) {
        c.zoneKey = zk;
        if (!c.errT && !alongO && DriverRatings.hash32(luckSeed() + ":" + (isChampionship() ? SeasonCal.drawRound(season) : raceDrawRound) + ":" + c.gridPos + ":" + c.lap + ":" + zk) / 4294967296 < AiDrive.mistakeChance(aiT, c.pressT / 6, dd.err)) { c.errT = AiDrive.mistakeTotal(); c.errCount = (c.errCount || 0) + 1; }
      }
    } else c.zoneKey = -1;
    c.wheelLock = AiDrive.mistakePhase(c.errT) === 1 && braking ? 1 : 0;   // the render freezes the fronts
    // THE PASS LATCH. Once a pass is chosen it is held as a POSITION beside the
    // car being passed (AiDrive.passTarget) with the side FROZEN, and it is
    // released only on a real outcome: we are past, we lost the car, the side
    // closed, or patience ran out. The old bias recomputed from zero every frame
    // from a blocker classification the pass itself flips — see passTarget in
    // ai-drive.js for the measured chatter that produced.
    if (c.passOf) {
      const po = c.passOf;
      let dp = po._snapProg - c.prog;
      dp = ((dp + track.total / 2) % track.total + track.total) % track.total - track.total / 2;
      const sideRoom = c.passSide > 0 ? Math.min(roomR, roadR) : Math.min(roomL, roadL);   // the ROAD's room, not the run-off's
      if (po.finished || po.retired || cautionLevel() >= FLAG.VSC || dp > AI_PASS_LATCH_M || !Number.isFinite(dp)) { c.passOf = null; }   // lost it, or a VSC / safety car came out: no penalty
      // PAST: done. The pass is complete, and the car we just cleared does not
      // get to counter-attack us on the same stretch — it takes the SAME
      // "threshold endured" lockout an abandoned pass gives its own attacker,
      // against us specifically (rFactor 2's term; Game AI Pro ch.38 calls it
      // hysteresis on the overtake state machine). Without it nothing at all
      // separated a completed pass from a re-pass, and 74 % of the field's
      // order changes at monza were the same PAIRS trading places over and
      // over rather than the field racing (tools/check/ai-field.mjs splits
      // settled passes from oscillation; docs/notes/AI-FIELD-RESEARCH.md).
      // Scaled by the PASSED car's own experience, not ours, and never written
      // onto a human — a player may re-pass whenever they like.
      else if (dp < -(LCAR + 1.5)) {
        c.passOf = null;
        if (!po.human && !po.retired) {
          po.passFailOf = c;
          /* traits() HANDS BACK A SHARED SCRATCH (ai-drive.js _traits), and the
             `aiT` bound at the top of this car's update still aliases it — so
             reading the PASSED car's ratings here overwrote this car's for the
             rest of the tick, and every AiDrive.passCooldown(aiT) below then
             cooled the overtaker on the overtaken driver's craft. The module's
             own comment states the contract ("callers must read fields before
             the next traits() call"); this was the one site that broke it.
             Take po's number, then put c's ratings back. */
          const poCool = AiDrive.repassLock(AiDrive.traits(po), (paceVmax(po) - S.pvB) / vT);
          if (!c.human) AiDrive.traits(c);
          po.passFailT = Math.max(po.passFailT || 0, poCool);
          if (po.passOf === c) { po.passOf = null; po.passCool = po.passFailT; }
        }
      }
      else if (AiDrive.passSideClosed(sideRoom, c.passSide * (AiDrive.passTarget(po._snapX, c.passSide, CLEAR, hw) - c.x), WCAR)) { c.passOf = null; c.passCool = AiDrive.passCooldown(aiT); }       // side closed: no room left to REACH the pass lane
      else if (squeezed) { c.passOf = null; c.passCool = AiDrive.passCooldown(aiT); }             // walked to the edge: abandon it
      // NOT ON: at the turn-in and still not half alongside — that is a lunge
      // (the FIA's inside-pass entitlement is the front axle past the mirror
      // at the apex). Abandon it, and remember the car: the same car is not
      // re-attacked for twice the cooldown (rFactor 2's "threshold endured").
      // A car with 12 % of pace in hand keeps the move: it will be alongside under braking.
      else if (_atk.toTurnIn < 6 && dp > AiDrive.sideLevel() && Math.max(aiFreeSpeed, blocker === po ? 0 : vmax) < paceVmax(po) + 0.12 * vT) { c.passOf = null; c.passCool = AiDrive.passCooldown(aiT); c.passFailOf = po; c.passFailT = 2 * AiDrive.passCooldown(aiT); }
      else {
        // Patience refreshes while we GAIN on the car; it runs down while we do not.
        if (dp < c.passBest - 0.3) { c.passBest = dp; c.passT = AiDrive.passHold(aiT); }
        else c.passT -= dt;
        if (c.passT <= 0) { c.passOf = null; c.passCool = AiDrive.passCooldown(aiT); }
      }
    }
    if (blocker) {
      _aiOtPull.street = !!track.street; _aiOtPull.traits = aiT; _aiOtPull.speed = c.speed;
      _aiOtPull.team = c.team; _aiOtPull.seat = c.seat; _aiOtPull.stats = c.houseStats;
      _aiOtPull.blockerSpeed = blocker._snapSpeed; _aiOtPull.blockerGap = blockerGap;
      _aiOtPull.roomL = roomL; _aiOtPull.roomR = roomR; _aiOtPull.other = blocker; _aiOtPull.roadL = roadL; _aiOtPull.roadR = roadR;
      // Side-pick + incentive inputs. kA is the same AI-only curvature read the
      // racing line above already makes — the arc reaches the AI's choice of
      // side, never the driver. blockerVmax is the car's driveTune.PACE, not its speed
      // this instant (AiDrive.otWant says why that matters). A HUMAN's vmax is
      // only its CAR's, and its live speed is low in every corner — so it is
      // judged by its paceF against the field (paceVmax, AiDrive.paceSample).
      _aiOtPull.kAhead = kA; _aiOtPull.lane = c.lane; _aiOtPull.freeSpeed = aiFreeSpeed;
      // ...and with the blocker's X-mode gain taken back out: freeSpeed is read before our own flap opens, so a raw _vmaxNow hid up to 15 % of pace
      _aiOtPull.blockerVmax = blockerVmax; _aiOtPull.vTop = vT; _aiOtPull.queueT = c.queueT || 0; _aiOtPull.trailT = c._trOf === blocker ? c.trailT : 0;
      _aiOtPull.ourVmax = S.pvB; _aiOtPull.ourPace = scriptPace(c); _aiOtPull.blockerPace = scriptPace(blocker);
      _aiOtPull.blockerAccel = blocker.human ? (blocker.axEstSm || 0) : (blocker.accSm || 0);
      // Engage only with a reachable lane and no cooldown on this stretch.
      // ...and only where the move is ON (AiDrive.attackOK: a straight, or an
      // attack zone at its baked quality), and not on a car we just gave up on.
      _aiOtPull.attackQ = _atk.q; _aiOtPull.toTurnIn = _atk.toTurnIn; _aiOtPull.kTurn = c.kTurn; _aiOtPull.calm = c.calm || 0;
      _aiOtPull.roll = AiDrive.attemptRoll(c.raceHash, c.lap, Math.round(wrapS(c.s + _atk.toTurnIn)));   // a fresh roll per braking zone
      c.atkWant = AiDrive.otWant(_aiOtPull);
      const sameCar = blocker === c.passFailOf && (c.passFailT || 0) > 0;
      // No passing under the safety car or VSC (FIA Sporting Regs): the
      // caution capped speed but the pass logic ran on, 27 moves in 60 s.
      const moveOn = c.atkOn = raceCtl.level < FLAG.VSC && !RaceControl.lineHeld(c) && !aiYellowHold(c, blocker) && !sameCar && c.atkWant && AiDrive.attackOK(_aiOtPull);
      if (!c.passOf && c.passCool <= 0 && moveOn && blockerGap <= AI_PASS_LATCH_M && AiDrive.latchLate(_aiOtPull)) {
        const side = AiCorridor.choose(_aiOtPull, c, blocker, cars, track.total, CLEAR, c.passPlan || (c.passPlan = {})).side;
        if (side && (side > 0 ? Math.min(roomR, roadR) : Math.min(roomL, roadL)) >= CLEAR) {
          c.passOf = blocker; c.passSide = side; c.passBest = blockerGap; c.passT = AiDrive.passHold(aiT);
        }
      }
      // Not on: FOLLOW, do not hang half alongside — the bias without the
      // commitment is what parked pairs side by side at monaco (standoffs
      // 0 -> 6 in the bench with the zone gate alone). Impatient equal-pace
      // passes go through otWant + the latch above once corridor finds a side.
      if (!c.passOf) overtake = moveOn && AiCorridor.planFor(_aiOtPull, c, blocker, cars, track.total, CLEAR) ? AiDrive.otPull(_aiOtPull) : 0;   // this blocker, scored (AiCorridor.planFor)
    }
    else c.atkOn = c.atkWant = false;
    if (c.passOf && (raceCtl.level >= FLAG.VSC || aiYellowHold(c, c.passOf))) c.passOf = null;   // a move under way when the SC/VSC or a local yellow comes out is abandoned
    if (c.passOf) overtake = AiDrive.passTarget(c.passOf._snapX, c.passSide, CLEAR, hw) - targetX;
    // LET PASS moves aside instead of defending; the `!letPass` below is what
    // stops the AI covering a line it has already decided to concede.
    let yieldPull = 0;
    if (letPass) {
      const freeSide = c._trYT ? c._trYS : AiDrive.letPassSide(roomL, roomR, S.lapO ? c.x - S.lapO._snapX : 0);
      const freeRoom = freeSide > 0 ? roomR : roomL;
      if (freeRoom > 1.6) yieldPull = freeSide * AiDrive.letPassPull(aiT, !!track.street) * clamp(freeRoom / 2.4, 0, 1);
    }
    let defend = 0;
    const caution = raceCtl.level >= FLAG.VSC;   // SC/VSC/red: no cover move either (the attack is gated above), #2175
    if (chaser && !caution && (!blocker || chaserGap < blockerGap) && !letPass && !c.passOf) {   // mid-train too, when the attack behind is nearer than the car ahead
      _aiDefend.street = !!track.street; _aiDefend.traits = aiT; _aiDefend.speed = c.speed;
      _aiDefend.team = c.team; _aiDefend.seat = c.seat; _aiDefend.stats = c.houseStats;
      _aiDefend.chaser = true; _aiDefend.chaserGap = chaserGap; _aiDefend.chaserSpeed = chaser._snapSpeed;
      _aiDefend.kA = kA; _aiDefend.roomL = roomL; _aiDefend.roomR = roomR; _aiDefend.other = chaser; _aiDefend.x = c.x; _aiDefend.vTop = vT;
      _aiDefend.blocker = blocker; _aiDefend.blockerGap = blockerGap; _aiDefend.kTurn = c.kTurn; _aiDefend.toTurnIn = _atk.toTurnIn; _aiDefend.roadL = roadL; _aiDefend.roadR = roadR;
      // Cover concede (permanent, AI-AI): chaser pace edge → defender yields cover.
      _aiDefend.chaserVmax = paceVmax(chaser); _aiDefend.ourVmax = S.pvB;
      _aiDefend.chaserPace = scriptPace(chaser); _aiDefend.ourPace = scriptPace(c); defend = AiDrive.defendPull(_aiDefend);
    }
    // One defensive move per straight (AiDrive.defendOnce); the side resets in
    // the braking zone, where defending is over anyway (holdLine below).
    if (braking || caution) { c.defendSide = 0; defend = 0; }   // NO MOVE UNDER BRAKING (FIA), the cover included
    else { AiDrive.defendOnce(defend, c.defendSide || 0, _aiDefOnce); defend = _aiDefOnce.defend; c.defendSide = _aiDefOnce.side; }
    // Stuck recovery: if we've been wedged/slow, commit hard to dig out. Pick the
    // clearly-freer side; when both sides are gone (a wall pile), pull TOWARD the
    // centre of the road so a stacked group fans off the barrier instead of all
    // diving the same lane-sign way into each other; only when centred fall back
    // to the car's own lane so a mid-road pile still splits both ways.
    const freer = roomR - roomL;
    const unstuckSide = Math.abs(freer) > 1 ? (freer > 0 ? 1 : -1)
      : (Math.abs(c.x) > 1.5 ? (c.x > 0 ? -1 : 1) : (c.lane >= 0 ? 1 : -1));
    const unstuck = unstuckActive ? unstuckSide * AiDrive.unstuckPull(aiT, !!track.street) : 0;
    // Proactive lateral separation, accumulated in the traffic scan above: push
    // toward a minimum side-by-side gap, proportional to the deficit, fading to
    // zero once spaced — the fused loop excludes self by IDENTITY, since a
    // rank-index check could skip the leader on a stale c.rank.
    const sepMax = AiDrive.sepClamp(!!track.street);
    sep = clamp(sep, -sepMax, sepMax);
    // clamp the combined target to the drivable surface so overtake/unstuck/
    // separation biases can never steer the AI off the track or into a wall.
    // The biases are SLEWED (AI_BIAS_SLEW): a pass decision, a defence, a
    // yield or a separation becomes a lane change at a car's lateral pace, not
    // a step in the target for the controller to chase. The dig-out is not.
    const biasWant = overtake + defend + yieldPull + sep;
    c.aiBias = c.aiBias == null ? biasWant : c.aiBias + clamp(biasWant - c.aiBias, -AI_BIAS_SLEW * dt, AI_BIAS_SLEW * dt);
    let desiredX = clamp(targetX + c.aiBias + unstuck, -(hw - 0.5), hw - 0.5);
    // NO MOVING UNDER BRAKING (AiDrive.holdLineGap): braking with a car within a
    // second behind, and not ourselves attacking, the offset from the racing
    // line is frozen at what it was when the brakes went on — the line itself
    // still sweeps into the corner. Measured before: 128 line changes over
    // 1.5 m in half a second under braking with a chaser, per four minutes at
    // monza. The rub constraint below still overrides it (safety first).
    const holdLine = braking && chaser && !c.passOf && !unstuckActive && chaserGap < AiDrive.holdLineGap(c.speed);
    if (holdLine) {
      if (c.holdOff == null) c.holdOff = desiredX - targetX;
      desiredX = clamp(targetX + c.holdOff, -(hw - 0.5), hw - 0.5);
    } else c.holdOff = null;
    const hr = AiDrive.hazardReach(c.speed), st = AiDrive.hazardFor(Collide.parkedAhead(c, stillCars, track.total, hr), c.launchOn);
    const pk = Collide.parkedAhead(c, parked, track.total, Math.min(30 + 1.5 * c.speed, st ? wrapS(st.s - c.s + 10) - 10 : hr)) || st;   // a car parked on the road (#2162), only if nearer than a stopped one (#14775): pass it a lane clear
    const hz = pk || (blockerGap < hr && AiDrive.stoppedHazard(blocker, vT) ? blocker : null);   // a STOPPED car ahead is a hazard too (AiDrive.stoppedHazard)
    const hzClear = AiDrive.hazardClear(CLEAR);   // wider than a moving neighbour's gap: a static body does not give (#5539)
    if (hz !== c._hzOf) { c._hzOf = hz; c._hzSide = hz ? AiDrive.hazardSide(c.x, hz.x, hzClear, Math.min(hw, track.hw[Math.floor(wrapS(hz.s) / track.total * track.n) % track.n]), wrapS(hz.s - c.s + 10) - 10, c.speed) : 0; }
    if (hz && (c._hzSide < 0 ? desiredX > hz.x - hzClear : desiredX < hz.x + hzClear)) desiredX = clamp(hz.x + c._hzSide * hzClear, -(hw - 0.5), hw - 0.5);
    // SIDE RUB AS A CONSTRAINT: a proportional `sep` under the 0.3 m deadzone let pairs settle at
    // |dx| 1.5-1.8 and rub every frame; the yielder (AiDrive.sideYieldsA) is held a full lane off.
    let rubClamp = false;
    const alongClose = !!alongO && Math.abs(alongDx) < CLEAR;
    // THE AIM, NOT THE CONTACT (AiDrive.aimIntrudes), asked of a HUMAN neighbour only: asked of AI
    // pairs too it cost settled passes 40 -> 30 per 240 s (both concede at aim distance).
    const aimClose = !!alongO && !alongClose && !!alongO.human && AiDrive.aimIntrudes(desiredX, c.x, alongO._snapX, CLEAR);
    let yieldMine = alongClose && AiDrive.sideYieldsA(-alongDprog, c.x, alongO._snapX, AiDrive.cornerK(c.kTurn, alongO.kTurn));   // one k for the pair (audit4 I4 F10)
    // ELECTING THE HUMAN IS ELECTING NOBODY (AiDrive.humanYieldGrace / humanYieldT); this end keeps the timer.
    const inBand = alongClose && Math.abs(alongDx) < CLEAR - AiDrive.humanYieldBand();
    const intruding = inBand && (alongDx <= 0 ? desiredX < c.x : desiredX > c.x);
    c.hYieldT = AiDrive.humanYieldT(c.hYieldT, !!alongO && Math.abs(alongDx) < CLEAR + 1, yieldMine, !!(alongO && alongO.human), intruding, dt, inBand);
    if (!yieldMine && AiDrive.humanYieldTakes(c.hYieldT)) yieldMine = true;
    // A HUMAN neighbour's gap is conceded at once at the aim point; the grace stays for contact.
    if (!yieldMine && aimClose && alongO.human) yieldMine = true;
    c.sbsT = yieldMine ? (c.sbsT || 0) + dt : 0;   // read by COMMIT OR YIELD above, next frame
    if (yieldMine) {
      const preYield = desiredX;
      desiredX = alongDx <= 0 ? Math.max(desiredX, alongO._snapX + CLEAR) : Math.min(desiredX, alongO._snapX - CLEAR);
      desiredX = clamp(desiredX, -(hw - 0.5), hw - 0.5);
      if (hz && !alongO.human && (c._hzSide < 0 ? desiredX > hz.x - hzClear : desiredX < hz.x + hzClear)) desiredX = preYield;   // not into the hazard (clean-room 41)
      // Only a car ALREADY inside the gap is an emergency for the controller
      // below; at aim distance the heading state bends the line in time.
      rubClamp = alongClose;
    }
    // PIT LANE, last so nothing can undo it: a car serving a stop drives the
    // LANE, not the racing line. pits.laneX returns its argument untouched for
    // every car that is not in there (PitLane, laneX — and the gap it closes).
    if (pits) {
      const lx = pits.laneX(c, hw, desiredX);
      // Guided: the heading follows the LANE's line, not the racing line's
      // slope (tanT) — which leaned a car in the fast lane on the platform
      // barrier the whole way down the Bahrain lane (traced, aiHead +0.15).
      if (lx !== desiredX) { desiredX = lx; tanT = 0; } else if ((desiredX = ContactGeometry.pitWallAim(track, c.s, wrapS(c.s + lead), lx)) !== lx) tanT = 0;   // else clear of the pit walls (#5997)
    }
    const err = desiredX - c.x;
    const vAbs = Math.abs(c.speed);
    // A contact, a rub clamp or a dig-out is an EMERGENCY: the position loop
    // keeps its full, immediate authority there (the collision bench pins that
    // a yielding AI is clear of the car it touched within a few frames —
    // collisions-deep-vm, collision-contact-vm); the heading state is re-synced
    // from the steer it produced so the hand-back is seamless.
    const emergency = unstuckActive || rubClamp || (c.contactT || 0) > 0;
    if (emergency || vStd(vAbs) < AI_HEAD_VMIN) {
      // Crawling or digging out: a heading means nothing without speed to carry
      // it, so the position controller drives — soft deadzone (no micro-twitch
      // around the target) and the experience-rated low-pass, as before.
      let e = err;
      if (Math.abs(e) < 0.3) e *= Math.abs(e) / 0.3;
      steer = clamp(e * 0.9, -1, 1);
      if (c.steerSm === undefined) c.steerSm = steer;
      c.steerSm = damp(c.steerSm, steer, AiDrive.steerDamp(aiT), dt);
      steer = c.steerSm;
      // The heading the lateral speed this steer produces would need at this speed.
      const vl = steer * STEER_VMAX * clamp(vStd(vAbs) / 18, 0, 1);
      c.aiHead = vAbs > 1 ? clamp(Math.asin(clamp(vl / vAbs, -1, 1)), -AI_HEAD_MAX, AI_HEAD_MAX) : 0; c.aiHeadV = vAbs;
    } else {
      // HEADING STATE. The old loop was proportional on POSITION:
      // steer = 0.9·err — 13.5 m/s of lateral speed per metre of error, the
      // same frame — so every target change was a lateral-velocity step and
      // the nose twitched (measured on a solo Monza lap: 5.4 steering
      // reversals/km, lateral jerk RMS 10 m/s²; tests/unit/ai-racecraft-vm).
      // Now the car carries a heading off the road tangent, steered toward the
      // target path's tangent plus a cross-track term atan(k·e/v) (Stanley),
      // and the heading may only change at the yaw rate the lateral grip
      // budget allows: a_lat = v·yawRate ≤ AI_YAW_LAT·LAT_REF·grip. The
      // lateral speed is v·sin(heading); `steer` is that as a fraction of the
      // full-lock authority, so every existing multiplier on the step below
      // (grip taper, kerb, contact give, off-track fade) still applies.
      // These inputs stay fixed through the heading and lateral-authority calculations.
      const ls = AiDrive.lateralScales(c.speed, c.aeroLoad, (S.classDrive?.cornering ?? 1) * S.gmC * S.tyreGrip, driveTune.PACE, VMAX, aeroDfMult(c), undefined, dirtyAirMul(c.wake || 0, c.speed));   // yaw and lateral from one q/prefix (X-mode costs the AI its wings only in .lat; the wake comes off the wings as the player's, #12433)
      const yawMax = Math.min(AI_YAW_MAX, AI_YAW_LAT * LAT_REF * ls.yaw / vAbs);   // no wings in the yaw budget (AiDrive.yawScale)
      const headWant = AiDrive.hazardHead(AiDrive.edgeHead(clamp(Math.atan(tanT) + Math.atan(AI_XTRACK_GAIN * err / Math.max(vAbs, 1)), -AI_HEAD_MAX, AI_HEAD_MAX), c.x, hw, desiredX, vAbs, yawMax), c.x, hz, hzClear, desiredX, vAbs, yawMax, c._hzSide);   // stop before the edge (AiDrive.edgeHead) and before a hazard's gap (hazardHead)
      const head0 = c.aiHeadV != null && vStd(Math.abs(vAbs - c.aiHeadV)) > AI_HEAD_JUMP ? 0 : c.aiHead || 0;
      c.aiHead = head0 + clamp(headWant - head0, -yawMax * dt, yawMax * dt); c.aiHeadV = vAbs;
      gripScale = ls.lat;   // X-mode costs the AI its wings too
      steer = clamp(vAbs * Math.sin(c.aiHead) / Math.max(STEER_VMAX * clamp(vStd(vAbs) / 18, 0, 1) * gripScale, 1), -1, 1);
      c.steerSm = steer;
    }
  }
  // Lateral authority scales with speed and is ZERO at a standstill: a car
  // that isn't moving can't be steered sideways, so tilting while stopped no
  // longer slides you around. Full authority by ~65 km/h.
  // At high speed, grip tapers off slightly to model understeer.
  const latFac = clamp(vStd(Math.abs(c.speed)) / 18, 0, 1);
  if (gripScale === undefined) gripScale = c.human ? 1 : AiDrive.lateralScale(c.speed, c.aeroLoad, (S.classDrive?.cornering ?? 1) * S.gmC * S.tyreGrip, driveTune.PACE, VMAX, aeroDfMult(c), dirtyAirMul(c.wake || 0, c.speed));
  // Riding a kerb loses a little grip — kerbGripSm already damped with the speed cut.
  const kerbGrip = c.kerbGripSm ?? 1;
  S.steer = steer; S.gripScale = gripScale; S.latFac = latFac; S.kerbGrip = kerbGrip;
}
function updateCarBicycle(c, dt, S) {
  const { hw, slopeSin, k, mods, vT, gmC, perfMul, vmax, unstuckActive, alongO, alongDx, aiT, deploy, braking, throttleLvl, gearMult, surfaceMu, brakeDecel, onThrottle, gripScale, latFac, kerbGrip, bankMu } = S;
  let { steer } = S;
  if (c.human) {
    if (c.px == null) {   // init world pos from current Frenet state (first frame)
      const w0 = worldFromTrack(c.s, c.x, smp);   // exact inverse of trackFrom
      c.px = w0.x;
      c.pz = w0.z;
      c.head = Math.atan2(smp.t[0], smp.t[2]);
      c.vLat = 0;
      c.yawRateCur = 0;
    }
    // Fade the lateral model out toward a standstill so a parked car can't be
    // spun by steering (slip angle is undefined at zero speed).
    const sp = clamp(Math.abs(c.speed) / 3, 0, 1);
    const shaped = Math.sign(steer) * Math.pow(Math.abs(steer), driveTune.STEER_EXPO);
    // --- road-wheel steer angle: driver lock (eased a little at speed) + the
    // DRIVING-HELP assist that steers toward the road curvature for you. Both
    // act through the front tyre below, so neither can exceed available grip.
    // vStd: the SPEED STEER slider's reference is a point on the dial, so the lock
    // taper reaches the same place at every pace. The slider's own mapping
    // (speedRefFromSlider in js/input/steer-tuning.js) moved with this formula —
    // see its comment.
    // HYPERBOLIC raw = 1/(1+vs/ref) (PHASE-C §2; never negative, no floor). Hold
    // 1.06× lock for vs≤15 (hairpin ≈0.371 rad at notch-7 0.35), blend 15→30,
    // raw for vs≥30 so ≥60 m/s stays bit-identical (vStd pace-cancels; SPEED STEER OK).
    const vs = vStd(Math.abs(c.speed)), raw = 1 / (1 + vs / driveTune.STEER_SPEED_REF), lockTaper = vs <= 15 ? 1.06 : (vs >= 30 ? raw : 1.06 + (raw - 1.06) * (vs - 15) / 15);
    const driverDelta = shaped * driveTune.STEER_MAX_SLIP * lockTaper * (S.classDrive?.lock ?? 1);
    // DRIVING-HELP assist: the steer needed to track curvature k is the kinematic
    // term (L·k) PLUS a speed-squared understeer term — a car needs progressively
    // more lock to hold the same radius as speed rises. Supplying both is what
    // lets the assist actually keep the car on the road at racing speed (at low
    // speed the v² term vanishes and it's just gentle centring).
    // The speed² term compensates for understeer that grows with speed. But
    // braking hard into a corner loads the front axle (weight transfer below)
    // while you're still fast, so the v² assist spikes and over-rotates the car
    // onto the apex — the "snap to the inside" when braking for a corner. Fade
    // that compensation with braking effort, using the SMOOTHED longitudinal
    // accel so it eases in rather than toggling: trail-braking still rotates the
    // car, but the hard-braking turn-in spike is gone.
    const classBraking = S.classDrive?.braking ?? 1, brakeFade = 1 - 0.8 * clamp(-(c.axEstSm ?? 0) / (BRAKE * classBraking) / S.wetBr, 0, 1);
    // Curb entry over-rotation generally (not just under braking): the assist
    // tracks curvature k, but if the car is ALREADY yawing into the corner
    // faster than k needs, adding more lock just cuts it to the apex. Ease the
    // assist by how far the current yaw rate exceeds the rate that follows the
    // road (rNeed = v·k; +r is nose RIGHT, +k LEFT, so into-corner is -r/rNeed). Nothing at steady state
    // (|r| ≈ |rNeed|), on straights (k ≈ 0), or while countersteering a slide —
    // it only bites on the transient overshoot. This is the right answer to
    // "taper the assist at speed": tie it to actual over-rotation, not raw speed
    // (a blanket speed taper would just make the car understeer wide).
    // Off-track, fade out the road-following assist so the driver keeps full
    // manual authority to recover. On grass the car isn't on the racing line, so
    // steering toward the track's curvature just shoves it one way ("pushed
    // right / toward the turn"). Full assist on tarmac, tapering to zero ~3 m
    // past the road edge. CONTINUOUS in |x|, not gated on c.offroad (which
    // excludes the kerb and would drop ~kerbWidth/3 of the help in one tick at
    // the kerb's outer edge — a snap). The ramp begins at the road edge and
    // crosses the kerb smoothly (slightly less assist ON the kerb — more
    // manual authority there, which kerb-riding wants anyway).
    const offAssistFade = Math.max(0, 1 - Math.max(0, Math.abs(c.x) - hw) / 3);
    // --- the car drives ITS OWN line, not the centreline (see frenetH).
    // Everything below reads kPath, not the centreline's curvature k: the
    // curvature of the arc the car is ACTUALLY on, `x` metres to the side of it.
    // Outside of a corner = bigger radius = less curvature; inside = tighter.
    // The centreline's k makes the middle of the road feel "sticky": the assist
    // would over-steer you whenever you ran wide and under-steer you at every
    // apex, herding the car back to the middle and fighting any line of your own.
    const hFrenet = frenetH(c.s, c.x);
    const kPath = k / hFrenet;
    const yawEase = playerForces.assistYawEase(c.yawRateCur, c.speed * kPath);
    const assistDelta = -driveTune.ROAD_FOLLOW * (driveTune.WHEELBASE + ASSIST_KUS * c.speed * c.speed * brakeFade) * kPath * yawEase * offAssistFade;
    // Racing-line slider. TrackLine.at is the AI's line; lineW (0 on a straight) scales the PULL, never the target:
    // a target of x·w steered every straight toward the centre at full strength. Front tyre, not c.x.
    let lineDelta = 0;
    if (raceLineAssist !== 0 && track.line) {
      const look = clamp(Math.abs(c.speed) * 0.9, 25, 90);
      const ln = TrackLine.at(track, wrapS(c.s + look));
      const edge = Math.max(0, hw - 0.6);
      const lineX = clamp(ln.x, -edge, edge);
      const Ld = clamp(Math.abs(c.speed) * 1.2, 22, 70);
      lineDelta = raceLineAssist * LINE_PURSUIT * driveTune.WHEELBASE * 2 * ln.w * (lineX - c.x) / (Ld * Ld) * offAssistFade;
    }
    // delta filled inside PlayerForces after muF (GripSteer caps driverDelta).
    // --- axle geometry and per-axle vertical load. Longitudinal weight transfer
    // shifts load to the front under braking (sharper turn-in) and the rear on
    // power (a touch of throttle-on looseness) — emergent, not a special case.
    const L = Math.max(2, driveTune.WHEELBASE);
    const ar = FRONT_WEIGHT * L, af = L - ar;            // CG → rear / front axle
    // Smooth longitudinal accel estimate over ~0.25 s so weight transfer doesn't
    // snap instantly when throttle/brake state toggles — removes the twitchy
    // left-right twitch you'd otherwise see the moment you press the throttle.
    // The throttle target is capped by S.axThr, the pull updateCarLongitudinal LETS THROUGH (race gate,
    // vmax fade and accelCeil limiter clip applied): pinned at a gear limiter or the BOOST ceiling the
    // pedal is held but real accel ≈ 0, and weight transfer must not move load for it (#11218 H1).
    // The SURFACE brakes you too — surfMu below scaled LATERAL grip alone, so a tyre on grass retarded the car as hard as one on tarmac. Same lerp, same depth.
    // Brake held at a standstill IS reverse (REVERSE_ACCEL above), not a 30+ m/s^2 stop: charging the pedal locked the fronts and grew a flat spot backing off a wall.
    const axEstTarget = braking && S.inp === PAUSED_NET_INPUT ? -Math.sign(c.speed) * brakeDecel
      : braking ? (c.speed > 0 ? -brakeDecel : (c.speed > REVERSE_MAX ? -REVERSE_ACCEL * surfaceMu : 0))
      : (onThrottle ? Math.min((ACCEL * driveTune.PACE * perfMul * (c.human ? mods.accel * throttleLvl : 1) * clamp(1 - c.speed / Math.max(vmax, 1), 0, 1) * gearMult + deploy) * surfaceMu * TyreModel.tractionMul(gmC, S.surfaceWet, vStd(Math.abs(c.speed))), S.axThr)
          : -COAST_DRAG * (S.classDrive?.coast ?? 1) * (1 - xCoastCut(c) * (c.aeroX || 0)));
    c.axEstSm = dampS(c.axEstSm ?? axEstTarget, axEstTarget, S.classDrive?.springRate ?? 10, dt);
    const wt = clamp(-c.axEstSm / LAT_REF * WT_LONG * (S.classDrive?.transfer ?? 1), -0.16, 0.18);
    const loadF = FRONT_WEIGHT + wt, loadR = (1 - FRONT_WEIGHT) - wt;
    // --- road-surface grip modifiers ---
    // bankMu computed above, shared with AI.
    // Vertical load: crests reduce normal force (car goes light, less grip);
    // valleys increase it (car feels planted). Estimated from slope change over
    // 12 m. Low-pass filtered so the v²·kv term doesn't oscillate as speed
    // builds on the throttle — the road curvature changes over hundreds of metres,
    // not per-frame.
    Tracks.sample(track, wrapS(c.s + 12), smp2);
    const kv = ((smp2.t[1] || 0) - slopeSin) / 12;
    const vtRaw = clamp(kv * c.speed * c.speed / 9.8, -0.20, 0.20);
    c.vertLoad = dampS(c.vertLoad ?? vtRaw, vtRaw, 4, dt);
    const vertLoad = c.vertLoad;
    // PlayerForces (js/physics/player-forces.js): combined slip → axle µ →
    // soft tyre Fy → yaw/vLat/head. Explicit ctx bag — no new G members.
    // Frenet world writeback (px/pz → s,x) stays below. The bag is POOLED like _wallCtx
    // (step() reads every field once at entry and keeps none): a fresh ~26-field literal per step was ~20 boxed doubles.
    const pf = _pfCtx;
    pf.dt = dt; pf.driverDelta = driverDelta; pf.assistDelta = assistDelta; pf.lineDelta = lineDelta; pf.onThrottle = onThrottle;
    pf.throttleLvl = throttleLvl; pf.gearMult = gearMult; pf.deploy = deploy; pf.braking = braking; pf.axTarget = axEstTarget;
    pf.surfaceMu = surfaceMu; pf.kerbGrip = kerbGrip; pf.bankMu = bankMu; pf.modsCornering = mods.cornering; pf.modsBraking = mods.braking; pf.classBraking = classBraking;
    pf.loadF = loadF; pf.loadR = loadR; pf.vertLoad = vertLoad; pf.af = af; pf.ar = ar; pf.sp = sp; pf.steer = steer;
    pf.weatherGrip = gmC; pf.pedalWet = S.wetBr; pf.thrustWet = TyreModel.tractionMul(gmC, S.surfaceWet, vStd(Math.abs(c.speed))); pf.aeroDf = aeroDfMult(c) * (S.classDrive?.aero ?? 1); pf.drive = S.classDrive; pf.dirtyMul = dirtyAirMul(c.wake || 0, c.speed);
    pf.coastCut = xCoastCut(c); pf.vTopNow = vT; pf.tyres = tyres; pf.damage = typeof DamageHandling !== "undefined" ? DamageHandling.forCar(c) : null;   // #1578: null unless the opt-in is ON
    playerForces.step(c, pf);
    // Static tyre friction holds a parked car. Fade into dynamic side force with the tyre model.
    c.vLat -= GRAVITY_SLOPE * S.lateralGrade * sp * dt;
    if (Wind.latA()) c.vLat += Wind.latA() * vT / VMAX * dt;   // crosswind side force (js/race/wind.js; capped)
    const fx = Math.sin(c.head), fz = Math.cos(c.head);
    // world velocity = forward + lateral slip along the car's RIGHT vector (-fz, fx),
    // the track's own right (tracks.js r = t×up). PlayerForces integrates +vLat as
    // RIGHT (axle slip vLat ± a·r, transport −u·r, +r = nose right); writing it back
    // along the LEFT vector (fz, −fx), as this did until 2026-10-04, mirrored the
    // body-slip angle in the world (β_world = −β_dyn, VM-measured) — docs/PHYSICS.md §Frame.
    const vWx = c.speed * fx - c.vLat * fz;
    const vWz = c.speed * fz + c.vLat * fx;
    // …and MOVE THE CAR, in world metres. This is the whole model: a rigid body
    // going where its own tyres point. The road is not in this equation.
    //
    // px/pz/head are the truth, and (s, x) is READ BACK off them below purely so
    // the rest of the game (lap timing, walls, kerbs, race position, the HUD) can
    // ask "where on the track is that?". Rebuilding the world position from
    // (s, x) instead would make the car inherit every kink in the road's chart.
    c.px += vWx * dt;
    c.pz += vWz * dt;
    // Predict s from the distance covered along the road (÷ h, the Frenet stretch
    // — see frenetH), then let trackFrom() pin it to the true perpendicular foot.
    // The predictor only has to be close; it exists so the refinement stays local.
    let tX = smp.t[0], tZ = smp.t[2]; const tL = Math.sqrt(tX * tX + tZ * tZ) || 1; tX /= tL; tZ /= tL;
    S.bicycleStartS = c.s;
    const tf = trackFrom(c.px, c.pz, c.s + (vWx * tX + vWz * tZ) * dt / hFrenet);
    c.s = tf.s;
    c.x = tf.x;
    steer = clamp(shaped, -1, 1);   // steer vis = driver input only, not assist
  } else {
    // While rubbing another car (contactT>0) the AI goes compliant: it stops
    // driving hard back to its racing line, so a player leaning on it can
    // actually move it sideways instead of bouncing off a rigid, on-rails line.
    // Awareness scales how much they yield (AiDrive.contactGive). TOWARD the
    // contact only: a yielder steering AWAY keeps its full authority, or the
    // compliance that lets a player move an AI also held the AI against the
    // player it was trying to leave (collision bench S5: a whole second of rub).
    const toward = !alongO || Math.sign(steer) === Math.sign(alongDx);
    const give = AiDrive.contactGive((c.contactT || 0) > 0 && toward, aiT, !!track.street);
    // Same off-track lateral fade the player gets via surfMu, so the AI does not
    // keep full STEER_VMAX authority on grass while the human is grip-thinned. Continuous in |x| past the edge (player idiom).
    const aiSurfMu = surfaceMu;
    // latFac is zero at a standstill — the exact state the dig-out exists for,
    // so the pull it computes could never be applied. Floored while
    // unstuckActive ONLY (AiDrive.unstuckLatFloor); slow running is untouched.
    const aiLat = unstuckActive ? Math.max(latFac, AiDrive.unstuckLatFloor(!!track.street)) : latFac;
    const vlOwn = steer * STEER_VMAX * aiLat * gripScale * kerbGrip * bankMu * give * aiSurfMu;   // this car's own lateral velocity (m/s)
    // Kinematic AI represents side acceleration as a brief drift, as it does for wind.
    c.x += (vlOwn - GRAVITY_SLOPE * S.lateralGrade * Wind.AI_TAU * aiLat) * dt;
    if (Wind.latA()) c.x += Wind.latA() * vT / VMAX * Wind.AI_TAU * dt;   // the same crosswind, as a brief drift
    // Debris side-world (A2): AI marbles from the car's OWN state — the body slip of the lateral step it just made (the squeal
    // signal) and a lock under hard braking. Never |k|·v² (DECISIONS #4): settled marbles reach the player's grip (marbleGrip).
    if (DebrisWorld.active()) {
      _marbleArg.lock = (braking && vStd(c.speed) > 30) ? 0.95 : (c.wheelLock || 0);   // vStd: a threshold, not a force
      _marbleArg.slip = Math.abs(Math.atan2(vlOwn, Math.max(4, Math.abs(c.speed))));   // rad, the player hook's units
      _marbleArg.speed = c.speed;
      DebrisWorld.tyreMarble(c, _marbleArg);
    }
  }
  // set skid intensity once per frame (used by audio and by visual marks)
  if (c.human) {
    // Squeal from the CAR's own slip, not from the road's curvature. This used to
    // be |k| * speed — so the tyres screamed because the ROAD bent, even if you
    // were driving dead straight through the corner with the tyres perfectly
    // stuck, and stayed silent while you were genuinely sliding down a straight.
    // With the assists off the arc must not reach the driver at all, and that
    // includes what they hear. Body slip angle: ~6 deg starts to talk, ~17 deg is
    // a full slide.
    const slipAng = Math.abs(Math.atan2(c.vLat || 0, Math.max(4, Math.abs(c.speed))));
    // A locked front (c.wheelLock, player-forces / the AI mistake phase) is a
    // skid too: it squeals, marks and smokes like a slide, scaled by how locked.
    // Until 2026-10-01 a lock-up only froze the wheel's spin (car-draw).
    c.skidIntensity = c.offroad ? 0.5
      : Math.max(clamp((slipAng - 0.10) / 0.20, 0, 1), (c.wheelLock || 0) * 0.9);
  }
  S.steer = steer;
}
// Indexed scan: cars.some's arrow captured `c`, so V8 allocated updateCarAdvance's Context on every substep (#15031).
function rescueCarNear(c, cars, total) {
  for (let i = 0; i < cars.length; i++) {
    const o = cars[i];
    if (o !== c && !o.finished && Math.hypot(wrapS(o._snapProg - c.prog + total / 2) - total / 2, o._snapX - c.x) < 8) return true;
  }
  return false;
}
function updateCarAdvance(c, dt, ranked, S) {
  const { vT, inp, roomL, roomR, unstuckActive, queued, aiT, braking } = S;
  let oldS = c._prevS ?? c.s;
  // AI arc = ground distance ÷ the Frenet stretch h, as trackFrom charges the player (AI-only
  // column). At speed·dt the AI got ~7 % free arc on the outside of a bend and nothing inside.
  const hAi = c.human ? 1 : frenetH(c.s, c.x);
  if (!c.human) c.s = wrapS(c.s + c.speed * dt / hAi);
  // Progress is the cumulative arc-length. For the PLAYER, derive it from the
  // actual (signed, wrap-aware) change in s — NOT speed*dt — so prog stays exactly
  // coupled to s, and going backwards (a spin/reverse) correctly DECREASES prog
  // instead of cheating progress forward.
  const L = track.total;
  let ds = c.s - oldS;
  if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;   // signed wrap == M4.wrapDelta(ds, L), kept INLINE: physics inner loop, and the characterization golden is a browser spec

  // A driven projection can jump between two perpendicular feet inside a
  // tight corner. Keep that signed arc change when the input pose still
  // matches the last step plus any contact shove already credited to progress.
  const teleportM = 20;
  if (Math.abs(ds) > teleportM) {
    const trackedMove = c.human && Math.abs(M4.wrapDelta(S.bicycleStartS - oldS - (c._pushD || 0), L)) < 1e-6;
    if (!trackedMove) {   // speed·dt never held the shove: nothing to take back out of prog (#7676)
      ds = c.speed * dt; c._pushD = 0;
      oldS = wrapS(c.s - ds);
    }
  }

  const dLine = ds;   // signed change in s, contact shove INCLUDED — the lap-line test needs it
  if (c.human) c.prog += ds - (c._pushD || 0);   // the shove was already banked by shiftLong
  else c.prog += (ds = c.speed * dt / hAi);
  c._pushD = 0; c.totalT += dt;
  c.lapTime += dt;
  // OUR QUALIFYING LAP, AS IT HAPPENS. Everyone else in a friend race is
  // sitting on a disabled button while this runs, and a clock is the whole
  // difference between watching somebody and waiting for them. Rate-limited
  // inside netReportQualiLive, gated to the one car it can be about, and
  // purely cosmetic — nothing downstream reads it, so a dropped packet costs a
  // flicker rather than a grid slot.
  if (c.isPlayer && isQuali() && state === "race" && c.lapTime > 0) {
    qualiNet.reportLive(c.driverId, c.lapTime, track && track.total ? (c.s || 0) / track.total : 0);
  }

  // The FIELD's sector bests — the timing screen's purple is the session best
  // of ANY car, so every car's forward crossing is timed (a per-car index and
  // start stamp; the player's curated split logic below stays as it is).
  // S3 closes AT THE LINE, inside this step: take off the time past it, as
  // RaceControl.lineTransition does for the lap (or S1+S2+S3 ran a step long).
  const s3Past = dLine > 0 && oldS > L * 0.5 && c.s < L * 0.5 && dt > 0 ? dt * (1 - Math.min(1, Math.max(0, (L - oldS) / dLine))) : 0;
  if (state === "race" && track) {
    const ns = sectorAt(c.s);
    if (ns !== c._secIdx) {
      const fwd = ds > 0 && c._secIdx != null && (c._secIdx < ns || (c._secIdx === 2 && ns === 0));
      // _secValid is the player's lapRec.sectorValid, per car: after a BACKWARD entry the next forward exit times a fragment.
      if (fwd && c._secValid !== false && c.lap >= 1 && !c.incidentInvalidLap && c._secT0 != null) {
        const e = c.lapTime - (ns === 0 ? s3Past : 0) - c._secT0;
        if (e >= 2 && e < lapRec.fieldSectorBests[c._secIdx]) lapRec.fieldSectorBests[c._secIdx] = e;
      }
      if (c.isPlayer) EnergyPlan.sectorExit(c, fwd, isTimeTrial()); c._secValid = fwd || c._secIdx == null; c._secIdx = ns; c._secT0 = c.lapTime;
    }
  }
  // Sector detection (curated splits via sectorAt). Must run before finish-line
  // timing resets so a forward S3→S1 crossing records the completed S3 split.
  if (c.isPlayer && state === "race" && track) {
    const newSector = sectorAt(c.s);
    if (newSector !== lapRec.sectorIdx) {
      const fwd = ds > 0 && (lapRec.sectorIdx < newSector || (lapRec.sectorIdx === 2 && newSector === 0));
      if (fwd) {
        // Grid sits just before the line (in S3): the first start/finish crossing
        // only starts the flying lap (lap 0→1), so don't stamp that formation
        // segment as an S3 split/best. Skip an incident-invalidated lap too — a
        // takeover freezes c.lapTime while Rapier walks c.s forward, making
        // `elapsed` impossibly short (the lap-best and ghost recorders guard the
        // same corruption with this flag). And lapRec.sectorValid guards a REVERSED
        // entry: a backward crossing skips the record but resets lapRec.sectorStartT,
        // so the next forward crossing times a fraction (measured: 0.217 s "S1").
        if (c.lap >= 1 && !c.incidentInvalidLap && lapRec.sectorValid) {
          const elapsed = c.lapTime - (newSector === 0 ? s3Past : 0) - lapRec.sectorStartT;
          const prevSector = lapRec.sectorIdx;
          const prevBest = lapRec.sectorBests[prevSector];
          lapRec.sectorLast[prevSector] = elapsed;
          // A `delta` against the previous best was computed here and never
          // read by anything — the split it was meant to show was never wired
          // up. Removed rather than left looking like live plumbing; the
          // ordering note it carried still matters, so it stays: this compares
          // against the PREVIOUS best, before the line below updates it, which
          // is what would let a new personal best show a real improvement
          // rather than 0.000 if that readout is ever built.
          if (elapsed < prevBest) lapRec.sectorBests[prevSector] = elapsed;
          if (elapsed >= 2 && c.isPlayer) hud.flashSector(prevSector);
        }
      }
      lapRec.sectorValid = fwd;   // the NEXT split is trustworthy only after a forward entry
      lapRec.sectorIdx = newSector;
      lapRec.sectorStartT = c.lapTime;
    }
  }

  // Line crossing. `ds > 0` stops a backward crossing INCREMENTING the lap, and
  // the backward branch below UNDOES one, matching the symmetric `c.prog`:
  // otherwise crossing, being shoved back over the line by shiftLong (contact
  // moves a car up to ~4-5 m along the road) and crossing again adds a SECOND
  // lap, and `c.finished` can fire a full lap early.
  const lineCross = RaceControl.lineTransition(c, oldS, c.s, dLine, track.total,
    lapsTarget, cars, raceT, dt);   // dt: lapTime/raceT already hold this whole step — timed to the crossing inside it
  if (lineCross && lineCross.direction > 0) {
    // A takeover (R2/R3/C1) during this lap invalidates it EXPLICITLY: the car
    // was moved by Rapier, so it is not a timed lap — no personal best, no
    // stored ghost. The flag is set by IncidentSim and cleared here at the line.
    let lapValid = !c.incidentInvalidLap && !(c.isPlayer && coach.practiceActive());
    // The flag: the distance, or the leader already home (RaceControl.flagOut —
    // a lapped car is flagged at its next crossing, not after the full count).
    lineCross.lapValid = lapValid && c.lap > 1 && !lineCross.recross;
    if (c.lap > 1 && !lineCross.recross) {   // a re-crossing after a reverse was timed the first time
      const lapDone = lineCross.lapDone;
      if (c.isPlayer && isTimeTrial()) {
        if (lapValid) lapValid = onTTLap(lapDone);
        else restartTTRecorders();
        lineCross.lapValid = lapValid;
      }
      if (lapValid) c.lastLap = lapDone;
      else if (c.isPlayer && isQuali()) quali.markDeletedLap(c, qualiNet.hasArmed());   // a takeover or practice rewind also deletes the lap
      if (lapValid && lapDone < c.best) c.best = lapDone;
      if (c.isPlayer && sfxOn()) GameAudio.lap();
    } else if (c.isPlayer && isTimeTrial()) {
      restartTTRecorders();
    }
    if (c.isPlayer && typeof AdaptiveAssists !== "undefined") AdaptiveAssists.onLap(c);
    c.incidentInvalidLap = false;   // the new lap starts clean
    // An out-lap that OPENS under the pit limiter stays ineligible for the whole
    // lap (#8162). pitState "out" never re-sets this flag, and Bahrain's line sits
    // in the window, so the clear above handed the lap back the tick the limiter lifted.
    if (c.isPlayer && isTimeTrial() && pits.held(c)) { c.incidentInvalidLap = true; flyingStart.retry?.spoiled("pit"); }
    c._secT0 = 0;   // …and the FIELD's S1 reference, or it measures across the reset
    if (c.isPlayer) { lapRec.sectorIdx = 0; lapRec.sectorStartT = 0; }
    finalLap(c);
    onCarLineFinish(c, lineCross);
  } else if (lineCross && lineCross.direction < 0) {
    // Backward over the line: give the lap back and put the clock where it was,
    // so the next forward crossing re-times the SAME lap rather than a sliver.
    // (An AI car gets here only via a contact shove — dLine is the real move.)
    if (lineCross.changed) {
      // (A finished car cannot get here — updateCar early-outs it long before
      // the crossing logic — so no `c.finished` undo is needed.)
      if (c.isPlayer) { lapRec.sectorIdx = sectorAt(c.s); lapRec.sectorStartT = c.lapTime; lapRec.sectorValid = false; }   // the next split is timed from a reversed entry — invalid, as at a sector line
      // Crossing back over the line wraps c.s from ~0 to ~track.total, breaking the
      // monotonic-distance domain the ghost recorder assumes. Ghost.record only
      // rejects DECREASING s, so the next forward-jump sample would be appended and
      // at() would interpolate the replay ghost crawling across the whole lap.
      // Restart the recording so the re-timed lap records cleanly from here.
      if (c.isPlayer && isTimeTrial()) restartTTRecorders();
    }
  }
  // Skip ghost recording while the current lap is incident-invalidated (a
  // takeover jumps s/x — recording it would corrupt the ghost trace).
  if (isTimeTrial() && c.isPlayer) records.sample(c, inp, true);

  // --- wrong-way + auto-rescue (player only) ---
  if (c.human && state === "race" && !c.finished) {
    // Moving backwards along the track at speed = going the wrong way. (A slow
    // reverse crawl to recover off a wall is fine and does NOT trip this.)
    if (ds < -0.03 && vStd(c.speed) > 15) c.wrongT = Math.min(2, (c.wrongT || 0) + dt);
    else c.wrongT = Math.max(0, (c.wrongT || 0) - dt * 2);
    c.wrongWay = c.wrongWay ? c.wrongT > 0.15 : c.wrongT > 0.4;
    if (c.wrongWay && (c.wrongCueT = (c.wrongCueT || 0) - dt) <= 0) {
      if (c.local) announce("WRONG WAY", 1.0, "warning");
      c.wrongCueT = 1.0;
    }
    // Auto-rescue: stuck off-track, wrong-way, pinned to a wall, or simply
    // crawling/stopped on-track for too long. The last clause is the catch-all
    // for being WEDGED against a corner barrier (e.g. an inside tyre wall on an
    // incline): on open circuits wall contact doesn't set wallT and a car pinned
    // at |x| < hw isn't "offroad", so without it the car could sit at 0 forever.
    // Only rescue if throttle is actively pressed but the car isn't moving —
    // that's the wedged-against-a-wall case. A player who deliberately parks
    // (lets off gas) is never rescued, regardless of how long they sit still.
    // The DRIVER's pedal, not onThrottle: on tilt that is autoThrottle() (always
    // true), which teleported a phone player who parked or was boxed in a pile-up
    // to x = 0 after 3 s — auto gas is not a driver asking.
    //
    // EXCEPT IN TOUCH STEERING, where the player has no pedal to release. The GAS
    // button is hidden exactly when auto-throttle is on (see els.btnThrottle.hidden
    // above), so on a phone in touch mode there is no key, no button and no pad for
    // Input.throttle() to read: gasPressed was permanently false and this rescue —
    // the ONLY one that covers being wedged against a barrier with |x| < hw, where
    // beached/wrongWay/wallT all stay false — became unreachable on exactly the
    // devices most likely to need it. There, auto gas IS the driver asking.
    // Two narrowings keep the original fix intact. contactT excludes a pile-up
    // shuffle: a car rubbing another car is not wedged against a barrier and must
    // not be teleported out of the pack. And the auto-gas branch tests the
    // driveTune.PACE-NORMALISED speed, like the stopped gate below (#6546 P3: a raw 3 m/s
    // gate read a car pulling away at a low OVERALL SPEED as parked). vStd divides by
    // driveTune.PACE, so both read "stopped for its own pace", the question actually asked.
    const autoGas = autoThrottle() && (c.contactT || 0) === 0 && vStd(c.speed) < 3;
    const gasPressed = !!S.drive.throttle || (!inp && autoGas);
    const stoppedOnTrack = gasPressed && vStd(c.speed) < 3 && raceT > 2 && !(braking && ds < -0.01);
    // Under a RED flag the whole field is HELD below that gate on purpose (the
    // red cap is ~2 % of vTop): stopped is the instruction, not being stuck.
    const redHeld = raceCtl.level >= FLAG.RED;
    // Being OFF-TRACK is not the same as being stuck. The driving boundary sits
    // ~9 m beyond the road edge, so a driver can be metres into a wide run-off,
    // fully in control and steering back to the track; a bare c.offroad clause
    // would teleport them after 3 s (x = 0, heading force-aligned, speed RAISED
    // to 16 m/s). Rescue is for being beached, so it needs the car to actually
    // be going nowhere — the principle stoppedOnTrack applies to a parked car.
    // Threshold sits just ABOVE the off-track speed floor, not below it. Grass drag
    // bottoms the car out at GRASS_V * 0.6 = 10.8 m/s, so a `< 8` gate could never
    // be reached by a car stuck in the run-off — it idles along at the floor
    // forever, above the gate, and never counts as beached. Measured: a wrong-way
    // car sat at 10.8 m/s and x = -10.9 while its rescue timer decayed back to 0.
    //
    // driveTune.PACE-SCALED, exactly like the floor it sits above. The floor itself is
    // `GRASS_V * 0.6 * max(driveTune.PACE, 0.05)` (see the grass-drag clause), so a bare
    // `GRASS_V * 0.6 + 1.5` only clears it at driveTune.PACE = 1 — the one setting the
    // invariant above was measured at. Above ~1.14 the floor climbs past the
    // gate and a beached car is never rescued; below ~0.57 the gate climbs past
    // ordinary run-off speeds and a driver in full control is teleported to
    // x = 0 after 3 s — both bugs above, through the OVERALL SPEED slider.
    // ...and NOT GAINING (#6546 P3): a car pulling away across the grass from rest is under
    // the gate for seconds while it climbs, and was teleported to x = 0. ~1 s EMA of the vStd gain
    // rate, each tick's rate clamped so a teleport (rescue, reset) is not read as a surge.
    const vs = vStd(c.speed); let gs = _beachGain.get(c); if (!gs) _beachGain.set(c, gs = { v: vs, a: 0 });   // set once, not every step (#9052)
    if (dt > 0) gs.a = dampS(gs.a, clamp((vs - gs.v) / dt, -20, 20), 1, dt); gs.v = vs;
    // ...and NOT REVERSING (#16383): holding reverse to back out of the run-off is a driver working, and a negative
    // speed is always under the gate, so 3 s of it was teleported to x = 0. Parked with no input is still rescued.
    const beached = beachedAt(c) && gs.a < 1 && !(braking && vStd(c.speed) < 0);
    // A car serving a stop is not stuck: it is held in its box at 0 with the
    // throttle down (touch auto-gas holds it for you), and creep-in plus the
    // 2.4 s hold crossed the 3 s gate — the rescue teleported it to x = 0
    // mid-stop, and the box then held it stationary on the racing line.
    const stuck = !playerForces.recoverBlocked(c, pits.inLane(c)) &&
      (beached || c.wrongWay || (c.speed < 4 && (c.wallT || 0) > 0) || stoppedOnTrack);
    // 4-second grace period AFTER a rescue prevents rapid re-rescue on marginal
    // stuck conditions. Only applies once a rescue has actually happened —
    // (c.rescueLastT || 0) defaulted to 0 and blocked rescue for the first 4 s of
    // every race, so a car stuck from the start was never recovered.
    const rescueGrace = c.rescueLastT != null && raceT < c.rescueLastT + 4;
    // Held by the red and stuck for no OTHER reason: not stuck.
    const redOnly = redHeld && stoppedOnTrack && !beached && !c.wrongWay && !((c.wallT || 0) > 0);
    if (stuck && !redOnly && !rescueGrace) c.rescueT = (c.rescueT || 0) + dt;
    else c.rescueT = Math.max(0, (c.rescueT || 0) - dt * 1.5);
    if (c.rescueT > 3) { rescuePlayer(c); c.rescueT = 0; }
  } else if (!c.human && state === "race" && !c.finished) {
    // Lightweight AI rescue: an AI beached in the grass or pinned against a
    // barrier or another car gets put back on the drivable surface after a few
    // seconds, so it can't crawl in a run-off — or stay welded to the player —
    // for the rest of the race. AI is kinematic, so the reset just clamps
    // lateral position onto the track and restores some speed.
    //
    // contactT is a PATIENCE knob (AiDrive.aiRescueDelay), not a veto: a veto
    // leaves a car wedged against another — the commonest real stuck — never
    // rescued, while a pack shuffle clears in well under a second and never
    // reaches the longer contact timer.
    // Dig-out is the first recovery; when it fails (wall both sides, sandwich),
    // unstuckActive used to permanently veto rescue — cars crawled at 0 m/s
    // with stuckT climbing forever (monaco field: 7.6 s, rescueT = 0). Past
    // AiDrive.digOutBudget, rescue may arm even while dig-out is still on.
    // A car HELD in its box is parked on purpose, not stuck (every AI stop was
    // being rescued onto the racing line 1.5-2 s after the tyres went on).
    // A car QUEUED in the lane behind a stop (capBlocks, the crawl floor) is
    // held by a car, not stuck: rescuing it fired it at 8 m/s into the parked
    // car it was waiting for — unless dig-out has already failed (laneX
    // overwrite makes lateral dig-out useless in the pit), in which case the
    // escalate path still fires onto laneX below.
    // Escalation is HELD while dig-out stays on (AiDrive.digOutHeld): a partial
    // yank that dips stuckT under the line must not re-veto the rescue.
    c.digEscHeld = AiDrive.digOutHeld(c.digEscHeld, AiDrive.digOutEscalated(c.stuckT, aiT, !!track.street), unstuckActive);
    const digEsc = c.digEscHeld;
    const laneQueueOk = !(queued && pits.inLane(c)) || digEsc;
    const aiStuck = c.pitState !== "box" && (beachedAt(c) ||
      (vStd(c.speed) < 5 && raceT > 2 && (!unstuckActive || digEsc) && laneQueueOk));
    // RED FLAG: the field is held under that low-speed gate on purpose — only a
    // car genuinely beached in the run-off still counts as stuck (as the player's).
    const aiRedHeld = raceCtl.level >= FLAG.RED && !beachedAt(c);
    // Parked on purpose: a timer that crossed the line in the queue must not
    // fire the moment the stop begins (it did, 0.2 s into a Monaco stop).
    if (c.pitState === "box") c.rescueT = 0;
    else if (aiStuck && !aiRedHeld) c.rescueT = (c.rescueT || 0) + dt;
    else c.rescueT = Math.max(0, (c.rescueT || 0) - dt * 1.5);
    // Once dig-out has failed, contact patience already ran during the dig-out
    // window — do not stack another 7 s on top (that left monaco crawls at 10 s).
    if (c.rescueT > AiDrive.aiRescueDelay((c.contactT || 0) > 0, digEsc)) {
      Tracks.sample(track, c.s, smp);
      // A car welded to another: shove toward the roomier side. On the road rescueX
      // overwrites c.x, so this only picks the side it tries first; in the lane it feeds laneX.
      if ((c.contactT || 0) > 0) c.x += (roomR >= roomL ? 1 : -1) * 1.2;
      if (pits.inLane(c)) {
        // Stuck IN THE LANE (a queue behind a parked car): back onto the lane's
        // own line at the limit, the stop still on — never onto the road.
        c.x = pits.laneX(c, smp.hw, c.x);
        c.speed = Math.min(pits.limit(), Math.max(c.speed, 8 * pace.k));
      } else {
        c.x = Collide.rescueX(c, cars, track.total, smp.hw);   // back onto the track, clear of every car (#6763 K2; the player's rescue does the same)
        // Pace-scaled restore floor (same shape as coast()); never above vTop(); not with a car within 8 m (fired into it).
        const near = rescueCarNear(c, cars, track.total);
        if (!near) c.speed = Math.min(vT, Math.max(c.speed, 14 * pace.k));
      }
      collide.forgetMotion(c);   // a teleport, not motion: the sweep must not roll it back (#7635)
      c.rescueT = 0; c.offT = 0; c.stuckT = 0; c.contactT = 0; c.digEscHeld = false;
    }
  }
  // AI authority is (s, x). Mirror world metres AFTER this step's s/x writes
  // (advance, walls, rescue) so render interpolates the pose the step produced.
  if (!c.human) {
    const w = worldFromTrack(c.s, c.x, smp);
    c.px = w.x;
    c.pz = w.z;
  }
  c._prevS = c.s;
}

// Put the player back to the track centre (Collide.rescueX, clear of other cars) at its CURRENT progress, facing
// forward at a modest speed — for a spin, a beach or a wall. Progress is kept; lateral position, heading and slip reset. In TT/QUALI the lap is DELETED (no free re-centre).
function rescuePlayer(c) {
  if (c.human && (isTimeTrial() || isQuali())) { c.incidentInvalidLap = true; if (c.isPlayer && isQuali() && c.lap >= 1) quali.markDeletedLap(c, qualiNet.hasArmed()); if (c.isPlayer) flyingStart.retry?.spoiled("rescue"); }   // lap 0 is untimed
  // A live incident takeover would re-impose the Rapier pose over this rescue
  // (same authority rule as __apex.jump) — hand the car back first.
  incidentSim.release(c);
  Tracks.sample(track, c.s, smp);
  c.x = Collide.rescueX(c, cars, track.total, smp.hw); c.xVis = c.x;   // centre, unless a car is there (#5775 R5)
  collide.forgetMotion(c);   // a teleport, not motion: the sweep must not roll it back (#7635)
  c.head = Math.atan2(smp.t[0], smp.t[2]);   // aligned with the track ahead
  if (typeof CarFields !== "undefined") CarFields.resetFor(c, "rescue");   // slip, aero mode, boost, incident timers: js/race/car-fields.js RESETS (op rescue)
  c.speed = Math.min(vTop(), 16 * pace.k);   // CALLER row: pace-scaled, never the car's own (#5876)
  if (gearsManual()) c.gear = c.tyreBaseMods?.drive?.gear(c.speed, vTop()) ?? naturalGear(c.speed);   // CALLER row: gear 6 at 16 m/s gave no thrust till a downshift (#7732 m1)
  const rw = worldFromTrack(c.s, c.x, smp); c.px = rw.x; c.pz = rw.z;   // x = 0: the centre line exactly
  c.rPrevPx = c.px; c.rPrevPz = c.pz; c.rPrevS = c.s; c.rPrevX = c.x; c.rPrevHead = c.head;   // re-seed the render anchors (as retireCar does) or the car smears from the wall for a frame
  c.rescueLastT = raceT;
  // Cues are for the driver at THIS screen (not a rival recovered elsewhere). NO BANNER here (a time trial's spoiled-lap line is LapRetry's): the player
  // watched it happen, and the banner QUEUE (ANN_PRI) would let it delay one that matters. The sound marks it.
  if (c.local && soundOn) GameAudio.offtrack(); if (c === player) snapGameCam();   // a teleport is a CUT (#5020)
}

// Retire a car. The counterpart of rescuePlayer above — same job, opposite
// intent: instead of putting the car back on the racing line it puts it as far
// off the racing line as the circuit allows, and leaves it there.
//
// WHERE IT GOES. A retirement that vanished would read as a bug and one left on
// the line would be a rolling roadblock, so it pulls over to the side it was
// already on, hard against the barrier. The lateral limit is the same
// Tracks.wallAt() the collision pass clamps every car to, and the world pose is
// written back through worldFromTrack exactly as rescuePlayer and coast do — a
// stopped car is not a new kind of physics, it is the existing placement with the
// speed taken out.
function retireCar(c, reason) {
  incidentSim.release(c);   // same as rescuePlayer — drop a live Rapier takeover
  CarFields.retire(c, reason || "mechanical");
  // The owner's word, on the reliable channel: nothing else carries it and a
  // rival left "running" holds the other screen's result to the hard cap. The
  // HOST owns its AI too: a guest posed it running, raced into it, scored it.
  if ((c.local || (!c.human && netPlay.ownsRaceControl())) && netPlay.active()) netPlay.reportLap({ lap: c.lap, time: null, best: null, code: c.code, driverId: c.driverId, retired: c.dnf, invalid: true });
  Tracks.sample(track, c.s, smp);
  const side = c.x >= 0 ? 1 : -1;
  const wall = Tracks.wallAt(track, c.s, side);
  // Out past the verge if there is room, but never through the barrier — on a
  // street circuit "the far side of the runoff" is barely a car's width, so
  // the car stays ON the road there and is a static body (#2162): collide
  // treats it as immovable, the AI steers round it (Collide.parkedAhead).
  const halfW = Collide.WCAR / 2;
  c.x = side * clamp(Math.max(smp.hw + halfW + 0.1, wall - 1.6), 0, Math.max(0, wall - 0.6)); if (c.dnf === "eliminated") LastOut.lift(c, smp.hw, wall);   // no verge: over the barrier (#14786)
  c.parkedOnRoad = Math.abs(c.x) - halfW < smp.hw - 0.3;
  c.xVis = c.x; collide.forgetMotion(c);   // the park pose is a teleport: no sweep rollback (#7635)
  const w = worldFromTrack(c.s, c.x, smp);
  c.px = w.x; c.pz = w.z;
  c.inPitLane = Tracks.inPitLane(track, c.s, c.x);   // the park pose moved it: a stale lane flag hid a car parked on the road from stopped-cars (#6763 K8)
  c.head = Math.atan2(smp.t[0], smp.t[2]);
  // Seed the render-interpolation anchors too, or the first frame after this
  // smears the car across the track from wherever it was a step ago.
  c.rPrevPx = c.px; c.rPrevPz = c.pz; c.rPrevS = c.s; c.rPrevX = c.x;
  c.rPrevHead = c.head; c.rPrevYawVis = 0;
  c.speed = 0; c.vLat = 0; c.yawRateCur = 0; c.yawVis = 0; c.steerVis = 0; c.skidIntensity = 0;   // a stale slip keeps the screech loop on
  c.gear = 1; c.rpm = IDLE_RPM;
  c.boostOn = false; c.deploying = false; OvertakeMode.reset(c); pits.clearArm(c);   // PitLane.update skips a retirement, so a car dead in the lane / box kept its crew, jacks and lifted body until the flag
  // The broadcast call. Every retirement is announced, not only the player's:
  // losing a rival is race information, and it is the only way a DNF that
  // happened half a lap away is visible at all. A did-not-start has no driver to lose (#16394).
  if (reason !== "dns") announce(...RetiredCard.notice(c, reason));
  if (c.local && soundOn) GameAudio.offtrack();
}

// Retirements arrive by race DISTANCE, not by clock: the moment was drawn as a
// fraction of the full race at the green light (see armReliability), so a 3-lap
// blast and a 25-lap race lose their cars at the same points of the story.
// A drawn failure is a fraction of the RACE, so it is tested against the leader's distance: a backmarker (0.93 pace) never covers the full distance itself (#6634 F8).
const leadFrac = () => { let m = 0; for (let i = 0; i < cars.length; i++) m = Math.max(m, cars[i].prog - (cars[i]._progGift || 0)); return m / (lapsTarget * track.total); }, dnfDue = (c, lead = leadFrac()) => lead >= c.dnfAt;   // checkRetirements reads the lead once per step (#7402)
const stallRetire = (c) => retireCar(c, "stationary");   // ONE function, not a fresh arrow per step (#7070, #6506 row 6)
function checkRetirements(dt) {
  AiDrive.stallSweep(cars, dt, state === "race" && !paused && raceCtl.level < FLAG.RED && raceT > 0 && !isPractice() && !isQuali(), stallRetire);   // a parked player is retired after 60 s, under its own caution too (#5892); a red or a pause stops the clock; practice (a drill, TT) never retires (#6631)
  for (let i = 0, lead = -1; i < cars.length; i++) { const c = cars[i];
    if (c.dnfAt == null || c.retired || c.finished) continue;
    // The remote human's slot was still an AI when armReliability drew its
    // dnfAt (netPlay.start() re-roles it afterwards) — never park a car
    // another person is driving.
    if (netPlay.owns(c) || realRace.owns(c)) continue;
    if (dnfDue(c, lead < 0 ? (lead = leadFrac()) : lead)) retireCar(c, c.dnfWhy);
  }
}

// Results, ghosts and matching-class records share one settlement path.
function onTTLap(lapTime) {
  const ok = records.finish(lapTime, lapRec.ttLaps, quali.referencePole("medal"));
  if (ok) garageBuild.grid?.lap(lapTime);
  return ok;
}

// CEREMONY COOLDOWN: the flag is down and RaceCeremony's cooldown beat lets the human drive the finished car
// (kinematic in s/x like coast; classification, finishT and lap untouched). Throttle/brake slew the speed, steer moves x.
function cooldownDrive(c, dt) {
  const inp = inputOf(c), drive = inp || Input.sample(dt), vMax = vTop() * 0.55, pk = vTop() / VMAX;   // pk = PACE: std-scale accels and the 20 m/s steer ref ride it
  let thr = !!drive.throttle, brk = !!drive.brake, steer = drive.steer; if (inp) steer = clamp(+inp.steer || 0, -1, 1); else brk = drive.brakeLevel > 0;
  c.speed = clamp(c.speed + (brk ? -40 : thr ? 18 : -6) * pk * dt, 0, vMax); c._coastHeld = false; c.brakeDemand = +brk; c.throttleDemand = +(thr && !brk); c.gear = naturalGear(c.speed);   // heard by driveAudio
  c.s = wrapS(c.s + c.speed * dt); c.prog += c.speed * dt;
  Tracks.sample(track, c.s, smp);
  c.x = clamp(c.x + steer * Math.min(vStd(c.speed), 20) * pk * 0.25 * dt, -smp.hw * 0.9, smp.hw * 0.9);
  const w = worldFromTrack(c.s, c.x, smp); c.px = w.x; c.pz = w.z; c.head = Math.atan2(smp.t[0], smp.t[2]);
}
function coast(c, dt) {
  // Same shape as the grass-drag floor (see updateCar): a bare Math.max(24, …)
  // RAISES a car that finished slower than 24 m/s, and 24 sits above vTop() below
  // pace ~0.55. Pace-scale the floor, and never speed the car up. A car that
  // FINISHED below the floor (crawling) keeps scrubbing toward 0 rather than
  // sticking at its finish speed. A car
  // that reached the floor HOLDS it (_coastHeld): scrubbing it on to 0 the next
  // step parked every finisher ~v²/40 m past the line on one shared line, where
  // the next car home rear-ended it at 14-29 m/s (bug hunt 2026-09-22).
  const floor = GRASS_V * 0.6 * pace.k;
  const next = c.speed - 20 * dt;
  if (c.speed > floor) { c.speed = Math.max(floor, next); if (c.speed === floor) c._coastHeld = true; }
  else c.speed = c._coastHeld ? floor : Math.max(0, next);
  // Service holds the finisher at zero. On release, use the coast floor
  // until it clears the exit road, subject to the pit limiter.
  const onLane = pits.held(c);
  if (c.pitState === "box") c.speed = 0;
  else if (onLane) c.speed = Math.min(pits.limit(), Math.max(c.speed, c.pitState === "out" ? floor : 0));
  c.s = wrapS(c.s + c.speed * dt);
  c.prog += c.speed * dt;
  Tracks.sample(track, c.s, smp);
  const kA = Tracks.curvature(track, wrapS(c.s + 30));
  // Finished cars cruise the inside line (-sign(k)), same convention as the AI.
  c.x = onLane ? dampS(c.x, pits.laneX(c, smp.hw, c.x), 3, dt)
               : dampS(c.x, clamp(-kA * 130, -0.5, 0.5) * smp.hw, 2, dt);
  // Finished cars are kinematic in (s, x). Mirror world metres or renderPosOf
  // keeps the last racing px/pz and the mesh freezes on the line while s walks
  // away (~2 s until results). Heading follows the road — nothing steers.
  {
    const w = worldFromTrack(c.s, c.x, smp);
    c.px = w.x; c.pz = w.z;
    c.head = Math.atan2(smp.t[0], smp.t[2]);
  }
}

// Lighting tuner registry + live LT values (js/lighting/knobs.js) and the
// track light builder (js/lighting/track-lights.js), via LightTune. LT is a plain object
// mutated in place, so the profile-resolution code below and the sliders/
// __apex.lightTune keep every LT.x call site unchanged.
const { TUNE_DEFS, LT, buildTrackLights } = LightTune;
// The PROFILE STORE — which layer of (default / shipped preset / player edit)
// wins for the conditions on screen — lives in js/lighting/profiles.js
// (LightStore.create(G), assigned with the other modules below). These six are
// thin passes through to it, kept so every call site here reads unchanged.
function ltKey() { return ltStore.key(); }
function applyLightTune(fromApplyRace, opts) { ltStore.apply(fromApplyRace, opts); }
function setLightTune(id, v) {
  return LightTuneEdit.set(id, v, {
    LT, ltStore, gfx,
    get perChunkOff() { return _perChunkOff; }, set perChunkOff(v) { _perChunkOff = v; },
    get envProbeOff() { return _envProbeOff; }, set envProbeOff(v) { _envProbeOff = v; },
  });
}
function persistLightTune() { ltStore.persist(); }
// Spread the on-screen condition to every other track at the same time+weather
// ("edits" = this profile's overrides only, "look" = every live value), and the
// one-step revert for it. The tuner panel and __apex.lightCopy are the callers.
function copyLightTune(mode) { return ltStore.copyToTracks(mode); }
function restoreLightTune(undo) { return ltStore.restore(undo); }
// LAMP_KINDS + buildTrackLights(track) live in js/lighting/track-lights.js (via LightTune).

// Per-frame light assembly (nearest-N flood cull + car tail lights) lives in
// js/lighting/frame-lights.js (LightTune.setFrameLights / appendCarTailLights).
const _wheelOpts = { roughness: 0.55, metalness: 0.30, specular: 0.45, emissive: 0, doubleSided: true };
const _lightFwd = [0, 0, 0];   // camera-forward scratch for the ahead-biased cull
function setFrameLights(eye, scale, fwd, srcSet) {
  LightTune.setFrameLights(frame, track, cars, eye, scale, fwd, gfx.mobileTier, srcSet);
}
function appendCarTailLights() {
  LightTune.appendCarTailLights(frame, track, cars, player, gfx.mobileTier, currentCarGroundMat, carDraw.WHEELS);
}

// ---------- cameras ----------
// (render() itself is further down, after the garage preview — see the
// `render` banner below it.)
// Reusable camera-vantage solver — lives in js/camera/vantage.js (GameCams).
// For a player camera `mode` at arc position `s`, lateral `x`, speed `spd`
// (m/s) and wall-clock `now` (ms), returns { eye, tgt, fov }. Centralised so
// the live camera in render(), snapCam() and the previewCam() debug hook frame
// EVERY mode identically. `extra` carries player-only spice — { bankDy,
// deploy, slipLat } — all optional. The cockpit eye offsets live in
// js/camera/vantage.js (COCKPIT_EYE_FWD/UP, or CockpitOpts.layout()).
GameCams.init({ vmax: vTop() });   // re-injected by the driveTune.PACE setter on a slider move
function camVantage(mode, s, x, spd, now, extra) {
  return GameCams.vantage(track, mode, s, x, spd, now, extra, raceModel()?.seat);
}

// ---------- car-setup live preview ----------
// The garage turntable — the orbit camera and its presets, pan/zoom, the
// active-aero demo, the preview mesh cache and the whole non-track render
// path the #carsetup screen draws through — is js/garage/setup-camera.js
// (SetupCamera.create above). The flag below stays here because render()'s
// gate is game.js's own; the module reads it back through G.
let setupPreviewOn = false;

// Static world draws (floor → terrain → road → startline → [lamp glow] → props
// → glass → water → gate), shared verbatim by the MAIN camera pass and the
// live env-probe faces (which re-render the world around the player car so the
// paint mirrors the real surroundings). Cars/skids/rain are main-pass only.
// _envFace cursor; after face 5, _envHold until move/sun/wet/tod/lights (audit 2026-10-05 #2).
let _envFace = -1, _frameNo = 0, _envHold = false, _envLatchTod = null;
const _envLatch = [NaN, NaN, NaN, NaN, NaN, NaN, NaN, -1], ENV_HOLD_MOVE_M = 4, _envEye = [0, 0, 0], _envUp = [0, 1, 0];   // pooled: the probe eye, the no-sun fallback
// Set by GLX's webglcontextlost handler (persisted) — once a device has lost the
// context we skip the extra per-frame env-probe pass on every subsequent load so
// the reflection feature can't keep exhausting a memory-constrained GPU.
let _envProbeOff = false;
try { _envProbeOff = LoopHealth.gfxLatch.held("envProbeOff"); } catch (_) {}
let _raceEntryEnvProbeSession = false;
function clearRaceEntrySoften() {
  _raceEntryEnvProbeSession = false;
  // Scale stays where PerfGov.chooseSoftwareRaceScale put it. A restore here
  // is a second canvas setSize (tens of seconds on SwiftShader).
  PerfGov.softwareGaragePreviewEnd?.(gfx);
}
function installRaceEntrySoften() {
  if (typeof GfxEscalation === "undefined" || !GfxEscalation.registerRaceEntrySoften) return;
  GfxEscalation.registerRaceEntrySoften(() => {
    if (!PerfGov.softwareRaster()) return;
    _raceEntryEnvProbeSession = true;
  });
}
// Same latch for PER-CHUNK LAMPS, set by the same webglcontextlost handler. It
// is the loop-breaker the crash sentinel cannot be: that ledger is mobile-only
// (js/perf/governor.js gates it on gfx.isMobile so the desktop suite never enters
// safe mode), so on desktop a GPU reset leaves nothing behind and the knob —
// which IS persisted, in the tuner store — comes straight back on at the next
// boot into the same configuration that just killed the context.
let _perChunkOff = false;
try { _perChunkOff = LoopHealth.gfxLatch.held("perChunkOff"); } catch (_) { /* No storage (Safari private mode): the latch is unreadable, so the feature stays governed by the tier gate alone — the same fallback _envProbeOff takes two lines up. */ }
// Hoisted material-option objects for drawWorldMeshes — the function runs up to
// 2×/frame (main pass + env probe) and would otherwise allocate ~9 literals each call.
// Pure night/wet variants are constants; the few with live-tunable fields (detail
// from LT.surfDetail, roughness from LT.roadRough, emissive from floodEmit) are
// per-variant reused objects mutated in place each call (never a stale key).
// The ROAD carries NO depth bias; the terrain is pushed AWAY instead (WGX has done both
// since its port, wgx.js _litOpts). A slope-scaled bias on the road ([-8,-16]) pulled the
// asphalt BEHIND every car forward by 8 px of its own depth gradient: cars under ~8 px tall
// vanished (the whole grid, seen from past the line) and nearer ones sank. Push-away bias on
// terrain can never cover a car.
// Terrain [2, 10]: props that cross the terrain (faces both above and below it, so no
// geometric lift helps) otherwise fight it wherever they meet — 2.8k pairs on 48 circuits.
// [2, 10] cuts the fighting metres within 300 m by ~84 % (modelled) while a buried face
// shows through only ~2 cm at 100 m. The floor stays behind the terrain on BOTH terms: [4, 16].
const _terrainBias = [2, 10];
const _wmFloorN = { emissive: 0.14, roughness: 0.98, specular: 0.05, depthBias: [4, 16], buryRibbon: true };
const _wmFloorD = { roughness: 0.98, specular: 0.05, depthBias: [4, 16], buryRibbon: true };
const _wmTerrainN = { emissive: 0.18, roughness: 0.97, specular: 0.06, detail: 0, buryRibbon: true, depthBias: _terrainBias };
const _wmTerrainD = { roughness: 0.97, specular: 0.06, detail: 0, buryRibbon: true, depthBias: _terrainBias };
const _wmRoadWetN = { emissive: 0.06, roughness: 0.14, specular: 0.85, detail: 0, surfaceId: 16, doubleSided: true };
const _wmRoadWetD = { roughness: 0.14, specular: 0.85, detail: 0, surfaceId: 16, doubleSided: true };
const _wmRoadDryN = { emissive: 0.09, roughness: 0, specular: 0.20, detail: 0, surfaceId: 16, doubleSided: true };
const _wmRoadDryD = { roughness: 0, specular: 0.20, detail: 0, surfaceId: 16, doubleSided: true };
// depthBias [factor, units]: the start line is a DECAL laid on the asphalt, so
// bias its depth toward the camera rather than relying on the small geometric
// lift alone — that lift is fixed in metres and loses to depth quantisation at
// range, which is what makes a decal shimmer and drop out as you approach.
// KEEP IT SMALL: this mesh is opaque and the grid boxes lie under the cars, so a
// factor of -f hides the bottom f px of any car standing in front of the paint
// (at -12 it hid whole cars at range). The road is unbiased, so -2 beats it.
const _startBias = [-2, -4];
const _wmStartWet = { roughness: 0.16, specular: 0.80, detail: 0, depthBias: _startBias };
const _wmStartN = { emissive: 0.10, roughness: 0.80, specular: 0.22, detail: 0, depthBias: _startBias };
const _wmStartD = { roughness: 0.80, specular: 0.22, detail: 0, depthBias: _startBias };
const _wmPropsWetN = { emissive: 0, roughness: 0.55, specular: 0.38 };
const _wmPropsWetD = { roughness: 0.55, specular: 0.38 };
const _wmPropsDryN = { emissive: 0, roughness: 0.85, specular: 0.20 };
const _wmPropsDryD = { roughness: 0.85, specular: 0.20 };
// Pooled frustum planes + draw-opt bags (makeFrustumPlanes(vp, out) / GC).
const _pbPlanes = [0,0,0,0,0,0].map(() => new Float32Array(4));
const _ghostOpts = { emissive: 0.80, roughness: 0.20, metalness: 0.08, specular: 0.35, alpha: 0.35, noAlphaWrite: true };
const _wmGlass = { roughness: 0.13, specular: 0.82, metalness: 0.12, clearcoat: 1.0 };
const _wmWaterWet = { roughness: 0.16, specular: 0.85, metalness: 0.05 };
const _wmWaterDry = { roughness: 0.10, specular: 0.92, metalness: 0.05 };
const _wmGateWet = { roughness: 0.32, metalness: 0.35, specular: 0.65 };
const _wmGateDry = { roughness: 0.45, metalness: 0.30, specular: 0.50 };
function drawWorldMeshes(frame, night, wet, floodEmit, envProbe, viewPlanes) {
  // Base floor first (under everything) — fills the void on street circuits (no
  // terrain ribbon) and the far infield/horizon on open circuits. No detail noise
  // so the huge plane stays flat and recedes into fog.
  if (!hideMeshes.terrain && track.meshes.floor) gfx.draw(track.meshes.floor, MAT_IDENT,
    night ? _wmFloorN : _wmFloorD);
  // TARMAC ROUGHNESS / SURFACE DETAIL knobs: rr scales dry-tarmac roughness
  // (glossier asphalt); sd scales the procedural grain/relief (0 = flat).
  const _rr = LT.roadRough, _sd = LT.surfDetail;
  if (!hideMeshes.terrain) {
    const m = night ? _wmTerrainN : _wmTerrainD; m.detail = 0.42 * _sd;
    // Camera-pass terrain chunking (TLX: built so at every tier); the env probe skips it (!envProbe below). A non-empty
    // chunked copy owns the draw: the fused sibling is freed then, not at Tracks.free (#13902 m1; road likewise).
    let _tMesh = track.meshes.terrain || track.meshes.terrainChunked, _tChunked = !!(_tMesh && _tMesh.chunks && _tMesh.chunks.length);
    if (PerfGov.tier() < 3) {
      track._terrainCells = true;   // latched: from here on the chunked look (lamp cells, cullDist) stays, through a later shed too
      if (track.meshes.terrainChunked === undefined) {
        track.meshes.terrainChunked = null;
        if (track.terrainGeo && gfx.createChunkedMesh) {
          track.terrainGeo._keepPositions = true;
          track.meshes.terrainChunked = gfx.createChunkedMesh(track.terrainGeo, 72);
          if (typeof Tracks !== "undefined" && Tracks.dropRibbonCpuIfReady) Tracks.dropRibbonCpuIfReady(track);
        }
      }
      const _tc = track.meshes.terrainChunked;
      if (_tc && _tc.chunks && _tc.chunks.length) { _tMesh = _tc; _tChunked = true; if (track.meshes.terrain) { gfx.freeMesh(track.meshes.terrain); track.meshes.terrain = null; } }
    }
    if (_tChunked) { if (!envProbe) gfx.drawChunked(_tMesh, MAT_IDENT, m, !track._terrainCells); }   // 4th: asFused (TLX)
    else gfx.draw(_tMesh, MAT_IDENT, m);
  }
  if (!hideMeshes.road) {
    let m;
    if (wet) { m = night ? _wmRoadWetN : _wmRoadWetD; m.detail = 0.06 * _sd; }
    else { m = night ? _wmRoadDryN : _wmRoadDryD; m.detail = 0.22 * _sd; m.roughness = clamp(0.85 * _rr, 0.04, 1); }
    // PER-CHUNK ROAD: the road is one mesh, so it can only ever carry the single
    // global lamp set (LightBudget) — which the cull picks nearest the CAMERA, covering
    // the tarmac around the car and starving the road AHEAD (the original
    // "lamps switch on right in front of me"). Drawing it chunked gives each
    // stretch its own lamps via the same GLXChunked path as the props, and
    // frustum-culls the ribbon as a bonus. Built lazily on first use so the
    // second copy of the geometry costs nothing while the knob is off.
    // _keepPositions is REQUIRED: createChunkedMesh nulls its source arrays, and
    // js/physics/debris-world.js + __apex.geo() both still read track.roadGeo.
    let _roadMesh = track.meshes.road || track.meshes.roadChunked, _roadChunked = !!(_roadMesh && _roadMesh.chunks && _roadMesh.chunks.length);
    // RESOLVED per-chunk state, not the raw knob (frame.perChunkLights holds the
    // same expression but is only assigned under _floodActive, so it is unset by
    // day). Without the tier/latch terms this built a second GPU copy of the road
    // wherever per-chunk lamps are held off, while chunked.js bound the global set.
    // Prefer per-chunk road when lamp knobs ask for it, OR at tier < 3 for the
    // camera/mirror/shadow cull (frustum + 150 m reach — counted ~84% index
    // drop), so SSR/shadow sheds do not re-fuse the road. The env probe draws
    // no chunked road (!envProbe below; tests/unit/env-probe-world-draw).
    //
    // THE LAMP CLAUSE USES autoShed(), AND IT MUST. With tier() it was DEAD
    // CODE — `(A && tier()<1) || (tier()<3)` is identically `tier()<3` — so
    // PER-CHUNK ROAD did nothing on LOW however the slider was set. autoTier()
    // fixed that and carried the same bug: it reads _perfTier, which ABSORBS
    // the preset floor on the first step and is never restored below it, so one
    // shed on MEDIUM held these lamps off for the session. autoShed() is the
    // measured shed alone (js/perf/governor.js `_autoShed`).
    const _wantRoadChunk = gfx.chunkedTrackCoords !== false && ((LT.roadChunkLamps && LT.perChunkLights && gfx.hasPerChunkLights && !_perChunkOff && PerfGov.autoShed() < 2)
      || (PerfGov.tier() < 3));
    if (_wantRoadChunk) {
      if (track.meshes.roadChunked === undefined) {
        track.meshes.roadChunked = null;
        if (track.roadGeo && gfx.createChunkedMesh) {
          track.roadGeo._keepPositions = true;
          track.meshes.roadChunked = gfx.createChunkedMesh(track.roadDrawGeo || track.roadGeo, 72);   // roadDrawGeo: kerbProfile
          if (typeof Tracks !== "undefined" && Tracks.dropRibbonCpuIfReady) Tracks.dropRibbonCpuIfReady(track);
        }
      }
      const _rc = track.meshes.roadChunked;
      if (_rc && _rc.chunks && _rc.chunks.length) { _roadMesh = _rc; _roadChunked = true; if (track.meshes.road) { gfx.freeMesh(track.meshes.road); track.meshes.road = null; } }
    }
    if (_roadChunked) { if (!envProbe) gfx.drawChunked(_roadMesh, MAT_IDENT, m); }
    else gfx.draw(_roadMesh, MAT_IDENT, m);
  }
  if (!hideMeshes.startline && track.meshes.startline) gfx.draw(track.meshes.startline, MAT_IDENT,
    wet ? _wmStartWet : (night ? _wmStartN : _wmStartD));
  if (!hideMeshes.props) {
    let m;
    // Lit windows / signage / neon glow whenever the session is dark enough to
    // emit (night AND dusk/dawn — floodEmit>0), not only at full night. Gating on
    // `night` alone left the emissive (which the mesh WAS built with, via
    // sessionDark) discarded at dusk/dawn, so the LIT GEOMETRY slider did nothing
    // there. The *N props materials differ from *D only by this emissive field.
    const _lit = floodEmit > 0;
    if (wet) { if (_lit) { m = _wmPropsWetN; m.emissive = Math.min(0.80, floodEmit); } else m = _wmPropsWetD; }
    else { if (_lit) { m = _wmPropsDryN; m.emissive = floodEmit; } else m = _wmPropsDryD; }
    const _pb = track.meshes.propBatches;
    // mirrorLite skips batches; mirrorFreezeInstanced reuses last mirror mats+colours (main pass would overwrite at ~30 Hz) — not under gfx.instPerPass (TLX: the mirror has its own instance buffers).
    if (_pb && _pb.length && gfx.drawInstanced && !frame.mirrorLite && !envProbe) {
      const planes = viewPlanes || (gfx.makeFrustumPlanes ? gfx.makeFrustumPlanes(frame.viewProj, _pbPlanes) : null);
      const pp = !!gfx.instPerPass, freeze = !pp && !!frame.mirrorFreezeInstanced, rec = !pp && frame.mirrorLite === false;
      for (let i = 0; i < _pb.length; i++) {
        const b = _pb[i];
        if (freeze && b._mirN > 0 && b._mirMats && gfx.updateInstances) {
          gfx.updateInstances(b, b._mirMats, b._mirN, b._mirCols || null);
        } else {
          if (planes && gfx.cullInstances) gfx.cullInstances(b, planes);
          const n = b.visible | 0;
          if (rec && n > 0 && b.packMatrices) {
            if (!b._mirMats || b._mirMats.length < n * 16) b._mirMats = new Float32Array(n * 16);
            b._mirMats.set(b.packMatrices.subarray(0, n * 16));
            const nc = n * 3;
            if (!b._mirCols || b._mirCols.length < nc) b._mirCols = new Float32Array(nc);
            if (b.packColors) b._mirCols.set(b.packColors.subarray(0, nc));
            else if (b._instPacked) for (let j = 0; j < n; j++) { const s = j * 20 + 16, d = j * 3; b._mirCols[d] = b._instPacked[s]; b._mirCols[d + 1] = b._instPacked[s + 1]; b._mirCols[d + 2] = b._instPacked[s + 2]; }
            b._mirN = n;
          } else if (rec) b._mirN = 0;
        }
        gfx.drawInstanced(b, m);
      }
    }
    if (!envProbe) gfx.drawChunked(track.meshes.props, MAT_IDENT, m);
    // The pit garages' rooms (#14456): only when this view's eye can see into one. The shadow passes always cast them.
    if (!envProbe && track.meshes.bays && SceneryPitBays.shown(track, frame.eye)) gfx.drawChunked(track.meshes.bays, MAT_IDENT, m);
  }
  // Building glass: a low-roughness reflective pass so the lit shader mirrors the
  // sky in the windows (real, view-dependent reflection). Only populated for day
  // builds; empty at night (lit windows live in the emissive props mesh). No mirror rung draws it (mirrorLite is set only there).
  if (!hideMeshes.props && track.meshes.glass && frame.mirrorLite === undefined && !envProbe) gfx.drawChunked(track.meshes.glass, MAT_IDENT, _wmGlass);
  // Water (lakes/marina/sea): low roughness so the lit shader's env term mirrors
  // the live sky + sun glint — reflective by day, warm at dusk, dark by night.
  // A touch glossier (calmer) when not raining; a little rougher in the wet.
  if (!hideMeshes.props && track.meshes.water && frame.mirrorLite === undefined) gfx.draw(track.meshes.water, MAT_IDENT,
    wet ? _wmWaterWet : _wmWaterDry);
  if (!hideMeshes.gate) gfx.draw(track.meshes.gate, MAT_IDENT,
    wet ? _wmGateWet : _wmGateDry);
}

// Colour-grade split-tone bases per time-of-day (constant); the per-frame tuner
// mutation (gradeStr / hue rotation) writes into the reused _gradeOut so the base
// str never compounds across frames. Reused present-options object too — both
// avoid a fresh object literal every render frame.
const _gradeNight = { shadow: [0.86, 0.94, 1.14], hi: [1.07, 1.00, 0.92], str: 0.30 };
const _gradeDusk  = { shadow: [0.88, 0.97, 1.12], hi: [1.13, 1.02, 0.84], str: 0.36 };
const _gradeDawn  = { shadow: [0.90, 0.96, 1.10], hi: [1.12, 1.00, 0.90], str: 0.30 };
const _gradeDay   = { shadow: [0.90, 0.98, 1.13], hi: [1.13, 1.04, 0.87], str: 0.34 };
const _gradeOut = { shadow: null, hi: null, str: 0 };
const _presentOpts = {}, _look = {}, _stormEnv = { clamp };   // the last two: arguments of applyLookShed and stormFx.step, refilled every frame, never kept
const _roadReflectionTransition = { value: NaN, target: 1, time: 0, gfx: null };
// ---------- render ----------
// THE CURTAIN (js/ui/loading-screen.js) is the one writer of #game/#game-soft visibility (#7908).
const curtain = LoadingScreen.curtain;
// The lens the last frame was built with — see where it is filled, below.
const _lens = { near: 0, far: 0, fovY: 0, fog: null, cull: 0, cine: false };
// Extracted: tick()'s fatal catch also arms it when render() throws before
// reaching its own present() call below.
function armBackendProbe() {
  if (!_backendProved && _backendBound && !_probeArmed) {
    try { const p = backendPreference();
      if (p === "three" || p === "webgpu") { localStorage.setItem("apex26.gfxBackendProbe", p); _probeArmed = true; } }
    catch (_) { /* no probe: a jetsam in the arming window will not auto-revert */ }
  }
}
// Lighting-prep phase of render() — sky knobs, wetness/rain, lightning, lamps,
// lamp spot-shadow, lamp fog + frame.tune. PURE MOVE (zero behavior change);
// Lighting owns this domain. Returns `wet` for the draw path below.
function renderLightingPrep(dt, hasLivePlayerShadow, skyDt) {
  // ── Sky animation & weather FX ──────────────────────────────────────────
  // Advance the render clock regardless of physics freeze so the sky always
  // animates (cloud drift, star twinkle) — unless a capture holds it.
  if (!_skyHold) _skyT += skyDt;
  frameSky.time = _skyT;
  // STAR BRIGHTNESS / CLOUD SPEED tuner knobs ride on the sky object.
  frameSky.starBright = LT.starBright;
  frameSky.cloudSpeed = LT.cloudSpeed;
  // SKY GRADIENT / STAR DENSITY / DAY SKY BLUE knobs also ride the sky object.
  frameSky.skyGrad     = LT.skyGrad;
  frameSky.starDensity = LT.starDensity;
  frameSky.daySkyBlue  = LT.daySkyBlue;
  // MIE SCATTER / CLOUD SILVER / CORONA AUREOLE / SUN DISC SIZE knobs (sky pass).
  frameSky.mieScatter    = LT.mieScatter;
  frameSky.cloudSilver   = LT.cloudSilver;
  frameSky.coronaAureole = LT.coronaAureole;
  frameSky.sunDiscSize   = LT.sunDiscSize;
  // STAR SIZE / TWINKLE, MOON DISC SIZE / HALO, SUN CORONA / SQUASH, CITY GLOW
  // REACH and CLOUD DEFINITION knobs also ride the sky object (sky pass).
  frameSky.starSize      = LT.starSize;
  frameSky.starTwinkle   = LT.starTwinkle;
  frameSky.moonDiscSize  = LT.moonDiscSize;
  frameSky.moonHalo      = LT.moonHalo;
  frameSky.sunCorona     = LT.sunCorona;
  frameSky.sunSquash     = LT.sunSquash;
  frameSky.cityGlowReach = LT.cityGlowReach;
  frameSky.cloudDef      = LT.cloudDef;
  // Feed the same clock + cloud cover to the lit shader for drifting cloud shadows.
  frame.time = _skyT;
  frame.cloud = frameSky.cloud !== undefined ? frameSky.cloud : _cloudBase;
  // Same cloud-speed knob the SKY uses, so the ground cloud-shadow dapple + the
  // godray shafts freeze/slow in lockstep with the visible sky (0 = frozen sky).
  frame.cloudSpeed = LT.cloudSpeed;
  if (typeof RubberLevel !== "undefined") frame.rubberLevel = RubberLevel.forCars(cars, lapsTarget);   // lazy with the race session; unset = the bake
  frame.crowdExcite = globalThis.CrowdAudio?.excite(dt, motionReduced()) || 0;   // LAZY_AUDIO; the stands rise with the cheer, sound on or off
  // frame.wetness: WeatherArc.syncWetness (wxArc.tick stands in only when
  // headless, so it ramps once). LT.wetness ≥ 0 is the live tuner pin only — never a preset.
  if (wxArc) wxArc.syncWetness(dt);
  // Falling rain, for the puddle RIPPLES in the lit shaders (uRain / U.rain /
  // params4.z): continuous atmospheric intensity, separate from surface water.
  // Ease the rings in and out rather than popping at a tyre threshold.
  {
    const rainfall = wxArc ? wxArc.viewRainfall() : 0;
    const rainTarget = Math.min(1, rainfall);   // cloud intensity, independent of surface water
    const cur = frame.rain || 0;
    frame.rain = cur + (rainTarget - cur) * Math.min(1, dt * 0.8);
    if (typeof Snow < "u") Snow.frame(dt, raceWeather, isWetRoad(), frame);   // SNOW visuals (js/fx/snow.js, lazy; #15114): writes frame.snow and frame.snowCover, and no falling water (frame.rain 0) while it snows
  }
  // ── Lightning (active rain only) ─────────────────────────────────────────
  const wet = isWetRoad();      // wet-road material applies to "wet" AND "rain"
  const raining = isRainingView();  // falling rain AT THE VIEW: lightning + thunder only in "rain"
  const se = _stormEnv; se.raining = raining; se.state = state; se.raceT = raceT; se.skyT = _skyT; se.seed = simSeed(); se.weather = raceWeather;
  se.reduced = motionReduced(); se.frame = frame; se.LT = LT; se.audio = typeof GameAudio !== "undefined" ? GameAudio : null;
  stormFx.step(dt, se);
  // Lamps: EVERY track has them (see buildTrackLights); they're fed to the
  // shader whenever the scene is dark enough to read them — night, dusk, or dawn
  // on any circuit, or a night-default track in default mode. In bright day the
  // sun dominates so they're normally left off (no washed-out daylight pools) —
  // UNLESS the DAYTIME LAMPS knob (LT.floodDay) is turned up, which lights the
  // pools under a blue sky for a lit-stadium look (handled in the else-branch).
  const _floodActive = isFloodActiveSession();
  // Daytime lamps: only when the session isn't already a dark one AND the knob is
  // up. Brightness = floodDay × LAMP LEVEL (neutral white, no twilight warmth ramp).
  const _floodDayLvl = (!_floodActive && LT.floodDay > 0) ? LT.floodDay : 0;
  // Cleared every frame, set only by the flood branch: `frame` outlives a
  // night->day time-of-day flip (rebuilt only in loadTrack), and a stale
  // allLights kept chunked geometry binding per-chunk night lamps in daylight.
  frame.allLights = null; frame.lampBake = null; frame.glowLights = null; frame.perChunkLights = 0; frame.roadChunkLamps = 0; frame.tailStart = 0; frame.tailCount = 0; frame.brakeSpillCount = 0;
  frame.brakeSpillEnabled = _floodActive && !_studioRig && player && !gfx.isMobile && !gfx.mobileTier &&
    GfxQuality.feature("brakeLightSpill") && PerfGov.autoTier() === 0
    ? clamp((0.8 - Math.max(frame.sunColor[0], frame.sunColor[1], frame.sunColor[2])) / 0.65, 0, 1) : 0;
  if (_floodActive || _floodDayLvl > 0) {
    // Rebuild if empty (not just undefined): a light set built before the track
    // centreline finished is empty; retry until it yields lights. Tracks always
    // produce a full set once complete, so this self-heals in a frame.
    if (!track._lights || track._lights.length === 0) track._lights = buildTrackLights(track);
    // Time-dependent lamps: brightness + COLOUR ramp with sun elevation.
    // At twilight (sun near/just below horizon) the lamps are dim and WARM, as if
    // freshly switched on / still warming up; by deep night they reach full
    // brightness and cool to their neutral tint. Smooth, no hard dusk/night step.
    // The dusk sky sits at a near-constant ~10-20 degree sun elevation for the
    // WHOLE session (see the dusk sunDir above) — a (0.07-sy)/0.22 ramp pins
    // at nightF=0 the entire time, stuck at a fixed 0.34 floor no matter how
    // bright that golden-hour sky still is. Lamps that bright, fed
    // through the wet-road SSR mirror, blew out the whole reflected scene.
    // Full "night" sessions deliberately keep sunY slightly positive for the sky
    // glow (see _floodEmit below) — ramp by elevation ONLY for dusk/dawn, and
    // stay at full brightness for a real night session, same branching as
    // _floodEmit uses.
    // LAMP TEMPERATURE: a signed white-balance layered over each lamp's own
    // colour + the automatic twilight warmth ramp. −1 warm (sodium ~2700K),
    // +1 cool (LED/broadcast ~6500K). Green held near-constant; red↑/blue↓ warm.
    // Shared by the night and daytime-flood paths.
    const _lt = LT.lampTemp || 0;
    const _ltr = 1 + Math.max(0, -_lt) * 0.18 - Math.max(0, _lt) * 0.12;
    const _ltg = 1 - Math.abs(_lt) * 0.02;
    const _ltb = 1 - Math.max(0, -_lt) * 0.30 + Math.max(0, _lt) * 0.20;
    // glowLights: cleared in the per-frame reset above; appendCarTailLights sets it.
    frame.lampBake = null;     // BAKED LAMP POOLS: set below whenever the flood set is lit (night or day floods)
    if (_floodActive) {
      const _sy = frame.sunDir ? frame.sunDir[1] : -1;
      // Floor the twilight ramp at 0.30: the dusk sunDir sits slightly higher than
      // dawn's, so a bare `clamp(1 - _sy*6, 0)` pinned dusk floods at the 5% floor
      // for the whole session (the LAMPS sliders had no authority at dusk).
      // The floor lands dusk at dawn's ~0.30 level so both twilights are usable.
      // TWILIGHT FLOOR + TWILIGHT RAMP knobs: the dawn/dusk floor level and how
      // steeply floods climb to full as the sun sets (def 0.30 / 6 = as-shipped).
      const nightF = (raceTimeOfDay === "dusk" || raceTimeOfDay === "dawn")
        ? Math.max(LT.twilightFloor != null ? LT.twilightFloor : 0.30,
                   clamp(1 - _sy * (LT.twilightRamp != null ? LT.twilightRamp : 6), 0, 1))
        : 1;                                              // night / default-night: full ramp
      // Overall dimmer: the per-lamp base intensities (floodColor) are tuned as
      // raw physical HDR values (16-20) — at full ceiling they overpowered the
      // scene (blown-out wet-road SSR mirror, washed neon night city, blown-white
      // barrier walls beside close-mounted masts). Cap the ceiling well below 1.0,
      // on top of the twilight ramp above.
      const lvl  = (0.05 + 0.95 * nightF) * LT.lampLevel;
      const warmth = (1 - nightF) * (LT.twilightWarm != null ? LT.twilightWarm : 1);
      _floodRGB[0] = lvl * (1 + warmth * 0.14) * _ltr;
      _floodRGB[1] = lvl * _ltg;
      _floodRGB[2] = lvl * (1 - warmth * 0.22) * _ltb;
    } else {
      const lvl = _floodDayLvl * LT.lampLevel;
      _floodRGB[0] = lvl * _ltr; _floodRGB[1] = lvl * _ltg; _floodRGB[2] = lvl * _ltb;
    }
    _lightFwd[0] = camTgt[0] - camEye[0]; _lightFwd[2] = camTgt[2] - camEye[2];
    // Resolved BEFORE setFrameLights: it builds the scaled full set for the
    // per-chunk path and needs these already on the frame (they are cleared
    // above, so reading them earlier always saw 0).
    // ADAPTIVE: autoShed() is the crash floor + the governor's MEASURED shed
    // WITHOUT the GRAPHICS user floor (js/perf/governor.js `_autoShed`), so LOW does
    // not disable this while a device missing frames still sheds it. A tier()>=1
    // gate locks out MEDIUM although the shipped 0.3 measured 18.6%/23.5% FASTER
    // (docs/PERF-FINDINGS.md §R5); autoTier() leaks the preset back in.
    // SHED TO THE CHEAP SETTING, NOT OFF. At autoShed 1 the knob is capped at
    // 0.3 (8 lamps a chunk) — the setting §R5 measured FASTER than off — and
    // only autoShed 2 turns it off. Switching it off at the first shed handed a
    // struggling phone the camera-culled set: slower, and the lamps ahead
    // popping on as they entered it.
    const _pcShed = PerfGov.autoShed();
    // Wet phone floor: on a wet road ~half a lamp's light is its live reflection,
    // and at a 16-24 slot cap 35-39 % of it comes from lamps outside the set
    // (docs/notes/LAMP-POPPING-PLAN-2026-09-24.md, b) — so they pop. Per-chunk
    // lamps, road included, cover them; the governor shed still wins.
    const _pcWet = gfx.mobileTier && (frame.wetness || 0) > 0.75 ? 0.6 : 0;   // 0.75: rain/wet only — dry sheen is ssrDryNight, not wetness
    frame.perChunkLights = (!gfx.hasPerChunkLights || _perChunkOff || _pcShed >= 2) ? 0
      : (_pcShed >= 1 ? Math.min(0.3, Math.max(_pcWet, +LT.perChunkLights || 0)) : Math.max(_pcWet, +LT.perChunkLights || 0));
    frame.roadChunkLamps = (frame.perChunkLights > 0 && (LT.roadChunkLamps || _pcWet > 0)) ? 1 : 0;
    setFrameLights(camEye, _floodRGB, _lightFwd);
    // BAKED LAMP POOLS (js/lighting/lamp-bake.js): the whole track set's ground
    // pools at base colour, scaled per frame by the same _floodRGB the live set gets.
    // Paint-mode tails only: emitting tails ride the live loop, whose diffuse
    // (lampSh - bakeW) would erase their unbaked pool on the road (nor held always-on lamps: that pool is scaled to 0, #14647).
    if (LT.lampBake > 0 && gfx.hasLampBake && !(LT.tailLightEmit > 0 || frame.floodHold && frame.lights)) {
      frame.lampBake = LampBake.forTrack(track, track._lights, LT.lampNearClamp, undefined, false, LampBake.budget(gfx));
      frame.lampBakeScale = _floodRGB;
    }
    // PER-CHUNK LAMPS (experimental): hand the renderer the FULL baked lamp list
    // alongside the globally-culled frame.lights, so GLXChunked can bind each
    // chunk its own nearest-24 instead of every chunk sharing this one set.
    // frame.lights stays authoritative for the car and everything non-chunked.
    // setFrameLights fills allLights with the SCALED full set when per-chunk is
    // on; off, nothing consumes it, so leave it null rather than the raw list.
    if (!(frame.perChunkLights > 0)) { frame.allLights = null; frame.allLightsGen = 0; }
    // Pass the knob's VALUE, not a flag. PER-CHUNK LAMPS is a 0..1 amount: > 0
    // turns per-chunk lamp sets on and doubles as the track-lamp intensity
    // scale, because the feature genuinely delivers more light per fragment
    // (each chunk gets up to 24 lamps that actually reach it instead of sharing
    // one global cull) and needs a dimmer to be usable at the shipped LAMP LEVEL.
    // CAPPED AT TIER 1 (strength 0.3), OFF AT TIER 2 — the ladder every other expensive feature is already on
    // (SSR at 2, car shadows at 3, SSAO/god-rays/bloom/lampVol at 4). PER-CHUNK
    // LAMPS was the one discretionary renderer feature with NO tier gate at
    // all, so a device that could not afford it had no way out except the
    // player noticing.
    //
    // It needs the EARLIEST rung, not the latest, because its cost is
    // per-fragment and unbounded rather than a fixed pass. The lit shader loops
    // the bound lamp slots per fragment; without per-chunk most slots hold lamps
    // nowhere near it, so the range reject fires at once and they cost almost
    // nothing. Per-chunk deliberately fills those slots with lamps that DO
    // reach — the whole point of the feature — so far more iterations run the
    // full lighting path. Cockpit view compounds it: the camera sits against
    // near geometry and now carries reflective mirror surfaces.
    //
    // MEASURED, by accident: every camera mode rendered 20 frames
    // in seconds, then cockpit + night + perChunkLights=1 held 380% CPU for 22
    // MINUTES on 40 frames in the same harness. On real hardware a frame that
    // cannot finish inside the driver's watchdog is a GPU reset — context lost,
    // page dead, which a player reports as a crash rather than as slowness.
    // (Distinct from the merged-draw watchdog theory considered and dismissed
    // earlier: that was ONE large draw, single-digit ms. This is sustained
    // per-fragment cost across the whole frame.)
    //
    // Composes with the crash sentinel in js/perf/governor.js: a player who has
    // already hit a hard failure comes back at a floored tier, which now has
    // the feature off, so the sentinel can actually rescue this case instead of
    // watching it repeat.
    // (both resolved above, before setFrameLights.)
    // Car tail-lights are an after-dark cue only — skip them under daytime floods.
    // They are appended to frame.lights AFTER the static cull, so they sit
    // outside track._lights and a per-chunk set built from allLights would drop
    // them. Record the appended range so GLXChunked can add them to every chunk.
    if (_floodActive) appendCarTailLights();   // sets the real tailStart/tailCount range
  } else if (track.hasAlwaysLamps) {
    // ALWAYS-ON FIXTURES in a bright session. A circuit can register lamps that
    // burn regardless of the hour (lampPost({always:true}) — Monaco's tunnel
    // luminaires). Those live in a SEPARATE baked set, so a day race lights the
    // one place the sun cannot reach without switching the whole circuit's
    // street lighting on. Same cull, same knobs; no twilight ramp and no car
    // tail-lights, both of which are after-dark cues.
    if (!track._alwaysLights || track._alwaysLights.length === 0)
      track._alwaysLights = buildTrackLights(track, true);
    if (track._alwaysLights.length) {
      const _al = LT.lampLevel;
      _lightFwd[0] = camTgt[0] - camEye[0]; _lightFwd[2] = camTgt[2] - camEye[2];
      _alRGB[0] = _alRGB[1] = _alRGB[2] = _al;   // pooled — this ran once per frame
      setFrameLights(camEye, _alRGB, _lightFwd, track._alwaysLights);
    } else frame.lights = null;
  } else {
    frame.lights = null;
  }
  // Studio rig override: replaces the session lamps with the inspection ring.
  if (_studioRig) {
    const rig = buildStudioRig();
    if (rig) { frame.lights = rig; frame.lampBake = null; }   // the rig is not in the bake
  }
  // ── Nearest-floodlight SPOT shadow pass ─────────────────────────────────
  // Nearest-floodlight spot shadow map (night): js/render/shared/shadow-pass.js.
  if (!XrBoot.comfort()) shadowPass.lampPass(frame, _frameNo, hasLivePlayerShadow);
  // GLOWING FOG driver: on whenever lamps are lit, swelling with haze so a
  // fog-weather night is the money shot while a clear night keeps only a hint.
  // Day / lights-off => 0, so daytime fog stays a pure sun tint. Faded by SUN
  // BRIGHTNESS (not elevation - the night key stays above the horizon for sky
  // glow): at dawn/dusk the sun in-scatter already lights the mist, and lamp
  // glow on top blew the dawn mist band out.
  const _lfSun = frame.sunColor ? Math.max(frame.sunColor[0], frame.sunColor[1], frame.sunColor[2]) : 1;
  const _lfGate = clamp((0.55 - _lfSun) / 0.30, 0, 1);
  // The GROUND MIST knob scales here too — the shader-side mist band already
  // rides uGroundMist * LT.mistDensity, so the lamp-fog swell must follow the
  // same tuned amount (reading the raw value left lamps glowing "in mist" with
  // the mist slider at 0, and refusing to swell with it turned up).
  frame.lampFog = frame.lights ? Math.min(0.9, LT.lampFogBase + LT.lampFogHaze * (frame.groundMist || 0) * LT.mistDensity) * _lfGate : 0;
  // Shader-side tunables ride along on the frame (glx begin() uploads them).
  frame.tune = LT;
  return wet;
}

/** True when the bound backend reports a lost context/device (its cheap ctxLost(); backendState() is the diagnostic fallback). */
function gfxContextLost() {
  try { if (gfx && gfx.ctxLost) return !!gfx.ctxLost(); const s = gfx && gfx.backendState && gfx.backendState(); return !!(s && s.ctxLost); }
  catch (_) { return false; }
}
const _fovO = { cine: false, boost: 0 };   // render()'s per-frame fitFovY option bag (CamFovFit keeps none)
function render(dt) {
  // Headless presents nothing, so the handoff card (below, after present) would wait forever: down at once, as before it existed.
  if (headlessMode) { mirrorPass.cancelPreparation(); loadingScreen.lowerWaitPlate(); return; }
  if (state === "race" && !raceRestarting) loadingScreen.lowerWaitPlate();   // busy/handoff must not hide HUD docks after lights-out (hud-layout / hud-audit)
  // Context / device loss: shadow+begin already no-op, but render used to return
  // before afterPresent (begin===false / stuck warm) and leave handoff up forever.
  // Inline the stop (not RaceEntryProfile) so tests/unit/garage-arrival's render
  // prefix extract stays self-contained; afterPresent still marks lower-lost when
  // a later present path reaches it.
  if (gfxContextLost()) {
    try { mirrorPass.cancelPreparation(); } catch (_) { /* harness */ }
    if (loadingScreen.phase() === "handoff") loadingScreen.stop();
    if (typeof GfxEscalation !== "undefined" && GfxEscalation.maybeRecoverRaceEntry) GfxEscalation.maybeRecoverRaceEntry(gfxContextLost, quitToMenuAfterCtxLost);
    return;
  }
  // Warming returns before the visibility pass. A latched program warm keeps
  // #game hidden until present() completes — an early unhide showed a half-written
  // default-FB frame for tens of seconds on software GL while _warmPending held
  // present(). Re-veil each garage-preview frame; intro _studio.cardUp unchanged.
  if ((gfx.warming && gfx.warming()) || _carWarm.busy) {
    if (setupPreviewOn && !(_studio && _studio.cardUp)) { curtain.hold("garage", "warming"); garagePre.holdCover(); }
    return;
  }
  try { if (!setupPreviewOn && state !== "results" && typeof MenuTeardown !== "undefined" && MenuTeardown.quitRenderHold && MenuTeardown.quitRenderHold() && PerfGov.softwareRaster && PerfGov.softwareRaster()) return; } catch (_) { /* harness */ }
  if (uiExperience && uiExperience.renderHome(dt)) { if (loadingScreen.phase() === "busy" && els.overlay && els.overlay.dataset.homeReady) loadingScreen.stop(); return; }
  if (loadingScreen.phase() === "busy" && !setupPreviewOn && els.overlay && !els.overlay.hidden) loadingScreen.stop();
  // The live Home garage returned above. Other menus hide undrawn canvases
  // so a previous garage/race frame cannot leak behind a new screen. Loading
  // cinematics and garage previews retain their existing covered warm-up.
  const homeTrack = !!(uiExperience && uiExperience.trackActive());
  const menuBlank = (state === "menu" && !setupPreviewOn && !homeTrack && (!track || !loadingScreen.active() || !menuWorld() || (typeof MenuTeardown !== "undefined" && MenuTeardown.cover && MenuTeardown.cover())))
    || ((loadingScreen.phase() === "build" || loadingScreen.phase() === "busy") && !setupPreviewOn);   // the no-world card must not show the LAST circuit; nor may a build card over the results (startRaceCovered)
  const garageWarmVeil = setupPreviewOn && !(_studio && _studio.cardUp) &&
    (_menuGate.garageCold || (gfx.warming && gfx.warming()) || (gfx.warmQueued && gfx.warmQueued()));
  const vis = menuBlank || (_studio && _studio.cardUp) || garageWarmVeil ? "hidden" : "";
  // The curtain keeps #game-soft (the soft-present sibling overlay) in lockstep with #game.
  curtain.set(!vis, vis ? (menuBlank ? "menu" : garageWarmVeil ? "garage" : "intro") : "render", vis ? "veil" : "frame");
  // A freshly pre-built world draws its first frames HIDDEN (scheduleFlybyTrack
  // owes them): shaders, textures and shadow maps warm up under the picker, not
  // in front of the player the instant race settings opens.
  // ...and the garage pre-warm (garagePrewarm): its frames drawn hidden too. A present that only starts a program warm paints nothing — refund that frame (prebuild.js).
  if (menuBlank && _menuGate.garageWarm > 0 && state === "menu") { const owed = _menuGate.garageWarm; _menuGate.garageWarm--; if (renderSetupPreview(dt)) _menuGate.garageReady = true; else if (gfx.warming && gfx.warming()) _menuGate.garageWarm = owed; return; }
  // A queued rig job of the CURRENT menu world still needs a present to start (awaitIntroWarm waits on it), even with no warm frame owed.
  const warmQueuedHere = !!(track && menuWorld() && gfx.warmQueued && gfx.warmQueued());
  if (menuBlank && !(track && _menuGate.warm > 0) && !warmQueuedHere) return;
  // The last hidden warm frame is the one observable "this world has drawn":
  // tools/lib/mem-census.mjs waits on this record (a census taken before it read
  // 10 render objects on llvmpipe, CI run 37330132243), and __apex is off-limits
  // while a picker build is in flight (lazyTrackEnsure).
  // A queued rig job (the menu's telemetry warm, A·W56) starts on this present and paints nothing: keep the frame owed.
  if (menuBlank && !(gfx.warmQueued && gfx.warmQueued()) && --_menuGate.warm === 0) Log.info("gfx", "menu warm drawn " + (track.def && track.def.id));
  // RESULTS: physics and PerfGov already stop; the sheet is translucent over
  // #game by design (tokens.css). Re-drawing an identical frozen world every
  // frame (env probe, shadows, rain, debris upload) was unpaid work — keep the
  // last race present and return. Race-settings flyby and live race still draw.
  const ceremony = state === "results" ? RaceCeremony.get() : null, ceremonyView = ceremony?.cameraPhase();
  // The TT garage over results draws (#6390). A resize owes one repaint (#15544), with dt 0 so the camera damping does not creep.
  if (state === "results" && !resultsCam.live() && !ceremony?.needsWorldFrame() && !setupPreviewOn) { if (!scheduleGfxResize.owed) return; dt = 0; }
  // HELD GARAGE (studioDone): a world frame that kicks TLX's program warm paints nothing, so the
  // garage's last frame stays up — no hidden canvas, no black card before the flyby.
  const heldWarm = !!(_studio && _studio.held && track && _menuGate.warm > 0); if (heldWarm) _menuGate.warm--;
  if (setupPreviewOn && !heldWarm) {
    if (renderSetupPreview(dt, !!(_studio && _studio.cardUp))) {
      _menuGate.garageReady = true; _menuGate.garageCold = false;
      if (!_studio || _studio.softReady !== false) studioShown();
      if (!_studio || !_studio.cardUp) curtain.shown("garage", "preview");
    } else if (setupPreviewOn && !(_studio && _studio.cardUp) &&
      (_menuGate.garageCold || (gfx.warming && gfx.warming()) || (gfx.warmQueued && gfx.warmQueued()))) {
      curtain.hold("garage", setupCam.refusal?.() || "warming"); garagePre.holdCover();   // pack / bay-cap / present / drive-out: why this garage frame drew nothing
    }
    return;
  }
  setupCam.endGarageRes(); // first world frame: restore the garage's reduced res
  gfx.resize();
  // No track yet (the menus build none — the flyby belongs to RACE SETTINGS, see
  // scheduleFlybyTrack): DRAW NOTHING. alpha:false composites an undrawn canvas
  // as opaque BLACK, which the blessed menu baselines encode (corners 4-9/255).
  if (!track) return;
  const skyDt = dt;
  if (!setupPreviewOn) dt = Math.min(dt, 1 / 20);
  _frameNo++;
  // camera
  let eyeT, tgtT, fovT, fovBoostT = 0, roadCamRoll = 0;
  // Is THIS frame the pre-race cinematic? It is rendered like photo mode rather
  // than like gameplay — far plane out, fog thinned, scenery not culled to the
  // fog wall — because its shots are whole-circuit vistas from a few hundred
  // metres up. See FlybySeq.FAR / FlybySeq.FOG for why both numbers live there.
  let cine = false;
  const comfort = camComfort();   // once per frame: it reads localStorage (CamComfort.active) and matchMedia, and nothing in render() writes either
  if (state === "menu") {
    _plOk = false; _plBodyOk = false;
    // THE LOADING SCREEN'S FLYBY IS A SHOT SEQUENCE (js/camera/flyby-seq.js), not
    // a crawl down the centreline. The old path solved camVantage("cinematic")
    // around an `s` that advanced with the wall clock; that rig clamps its
    // lateral offset only on STREET circuits, so on an open circuit it sat 22 m
    // off the racing line with nothing checking what was standing there, and
    // flew through buildings. The sequencer places every eye against the props
    // registry instead. It is driven by PROGRESS through the flyby phase, so the
    // sequence keeps its shape whatever the phase is retuned to.
    const fb = (homeTrack && uiExperience.trackCamera(dt)) || FlybySeq.solve(track, flybyProgress(), flybyShots);
    eyeT = fb.eye; tgtT = fb.tgt; fovT = fb.fov; camAncNX = null;
    // A shot boundary is a CUT. Without this the λ1.6 menu damping below smears
    // the change of angle into a long swim between two vantages, which reads as
    // one broken move rather than two shots.
    if (fb.cut) camSnapNext = true;
    cine = true;
  } else {
    if (!player) return;
    // Anchor the camera to the SAME (s, x) the car body samples — playerAnchor
    // derives it from the drawn WORLD position, shared with currentCarGroundMat
    // and the body loop, so camera and car move as one (no fore/aft slide, no
    // backwards jolt, no height/orientation jitter). Pre-jump/menu → arc interp.
    // Resolve once per frame; shadow + body reuse _plCS/_plCX (no second trackFrom).
    { const pa = playerAnchor(player); _plCS = pa.cS; _plCX = pa.cX; _plOk = true; _plBodyOk = false; }
    const pS = _plCS, px = _plCX;
    // NOTE: the camera rig is still built from (pS, px) inside camVantage(). That
    // is a much smaller coupling than the body had — (s, x) is now an exact
    // reading of the world position, so the rebuilt anchor lands within a
    // centimetre of the car, versus the 0.1 s lateral LAG the mesh carried. Left
    // alone deliberately rather than reworked blind.
    // ride the bank with the car so the camera doesn't sink into the banked road
    const bankCam = Tracks.banking(track, pS, px, _bankScratchCam, true);  // true = SMOOTH lift, camera only (mesh.js banking)
    const bankDy = bankCam ? bankCam.dy : 0;
    // Optional pit-entry/exit auto-cut onto PIT WALL (ExtraRigs) — before we
    // read camMode so this frame's vantage matches the cut.
    if (!ceremonyView && typeof ExtraRigs !== "undefined") ExtraRigs.tickPitAuto(G);
    const mode = ceremonyView === "cooldown" ? "chase" : CAM_MODES[camMode].id;
    roadCamRoll = bankCam ? -bankCam.roll * cameraBankScale(mode) : 0;
    // All per-mode framing lives in camVantage() so the live cam, snapCam() and the
    // previewCam() debug hook stay identical. bankDy keeps the eye riding the bank.
    // The free-world chase/onboard rig needs the car's world pose too — but
    // INTERPOLATED like everything else here, not raw. Raw px/pz/head only
    // update once per 60 Hz physics tick, so reading them straight in a
    // per-frame render loop snaps a full tick every frame instead of gliding
    // by renderAlpha: on a display whose refresh doesn't line up 1:1 with the
    // physics rate (common — 90/120 Hz, or ordinary vsync jitter at 60), that
    // reads as a held-then-jump stutter whose size scales with speed × dt —
    // "vibrates, worse the faster I go". renderPosOf/headInterp are the same
    // interpolation the car body and playerAnchor already use.
    const rpCam = renderPosOf(player);
    camAncNX = rpCam.world ? rpCam.x : null; camAncNZ = rpCam.world ? rpCam.z : 0;   // anchor for the car-frame camera damping below
    _vantExtra.bankDy = bankDy; _vantExtra.deploy = player.deploying; _vantExtra.reduceMotion = comfort;   // kerb shiver off (js/camera/vantage.js)
    _vantExtra.slipLat = player.vLat || 0; _vantExtra.att = player;
    // the car's real world pose, so the chase rig can follow the CAR
    _vantExtra.carPos = rpCam.world ? (_vantCarPos[0] = rpCam.x, _vantCarPos[1] = rpCam.z, _vantCarPos) : null;
    _vantExtra.carHead = headInterp(player); _vantExtra.dt = dt; _vantExtra.frameSubject = realRace.isWatch();
    const cameraSpeed = (_vantExtra.frameSubject ? realRace.replay?.cameraSpeed(player) : undefined) ?? player.speed;
    // CamFeel (free-look / look-back latch / speed vignette) ticks BEFORE the
    // vantage solve so this frame's offsets land in the same eye/tgt.
    if (typeof CamFeel !== "undefined") {
      CamFeel.tickRace(mode, dt, comfort, state === "race" || state === "count",
        clamp(cameraSpeed / vTop(), 0, 1));
    }
    if (typeof ExtraRigs !== "undefined") {
      _vantExtra.replayL = replayBuf.isScrubbing() ? track.total : 0; _vantExtra.rival = (mode === "rival") ? ExtraRigs.pickRival(cars, player, _vantExtra.replayL) : null;
      _vantExtra.playerProg = player.prog || 0;
      _vantExtra.snap = false;
    }
    const vant = mode === "tv" && dbgCam ? tvHold() : camVantage(mode, pS, px, cameraSpeed, performance.now(), _vantExtra);
    eyeT = vant.eye; tgtT = vant.tgt; fovT = vant.fov; fovBoostT = vant.fovBoost || 0; if (vant.cut) camSnapNext = true;
    if (feel.shake > 0) {
      feel.shake = Math.max(0, feel.shake - dt * 1.6);
      // squared: grazes barely move, crashes slam. REDUCE MOTION zeroes the OFFSET, not the trauma
      // (cues keyed to it stay timed); CamTune.shakeOffset also applies COMFORT › HEAD BOB. SCOPE: every
      // race camera (docs/notes/CAMERA-FEEL.md). Real-time noise, fps-independent; onboard it stays in the tub.
      if (typeof CamFeel !== "undefined") CamFeel.shake(eyeT, tgtT, CamTune.shakeOffset(feel.shake, comfort) * CockpitOpts.shakeScale(mode, "helmetImpact"), performance.now() * 0.001, CamFeel.isBuzzMode(mode));
    }
    // Onboard speed buzz — CamFeel.BUZZ_MODES (cockpit/hood/tcam/helmet). Amp via
    // CamTune.buzzAmp (REDUCE MOTION / COMFORT › HEAD BOB). Off when wet (SSR flicker).
    const _buzzWet = 1.0 - clamp((frame.wetness || 0) * 2.0, 0.0, 1.0);
    if (state === "race" && _buzzWet > 0.01
        && (typeof CamFeel !== "undefined" ? CamFeel.isBuzzMode(mode)
          : (mode === "cockpit" || mode === "hood" || mode === "tcam"))) {
      const spV = clamp(player.speed / vTop(), 0, 1);
      const vAmp = CamTune.buzzAmp(spV, player.deploying, comfort, _buzzWet) * CockpitOpts.shakeScale(mode, "helmetBuzz");
      if (vAmp > 0.001) {
        const tv = performance.now() * 0.001;
        const j1 = Math.sin(tv * 61.0) * 0.6 + Math.sin(tv * 97.0 + 1.7) * 0.4;
        const j2 = Math.sin(tv * 73.0 + 0.9) * 0.6 + Math.sin(tv * 111.0 + 2.3) * 0.4;
        eyeT[0] += j1 * vAmp; eyeT[1] += j2 * vAmp * 0.7;
        tgtT[0] += j1 * vAmp * 0.35; tgtT[1] += j2 * vAmp * 0.25;
      }
    }
  }
  // Sky-view override: __apex.sky() positions the camera to show the horizon
  // and clouds instead of the normal low chase angle.
  if (frozen && skyViewOverride) {
    eyeT = skyViewOverride.eye;
    tgtT = skyViewOverride.tgt;
    fovT = skyViewOverride.fov;
  }
  // High lambda in-race: the anchor already follows the car along the track,
  // so we only smooth bumps — no speed lag. Low lambda for the menu flyby.
  // Onboard cams ride ON the car (cockpit/hood/tcam), so they need very high
  // lambda or the eye lags behind/into the bodywork at speed.
  const racing = state === "race" || state === "count" || ceremonyView === "cooldown";
  const camId = ceremonyView === "cooldown" ? "chase" : CAM_MODES[camMode].id;
  const onboard = racing && (camId === "cockpit" || camId === "hood" || camId === "helmet" || camId === "tcam");
  // Just after a cut, ease the external cams in with a gentler lambda so the angle
  // sweeps to its new vantage instead of snapping. Onboard cams ignore it (must lock).
  const cutEase = camCutT > 0 ? (camCutT = Math.max(0, camCutT - dt), 0.4) : 1;
  // Onboard cams LOCK to the car (λ400 ≈ instant): at λ40 the exponential
  // smoothing left a steady-state lag of ~0.7-1 m at top speed, which slid the
  // cockpit eye backwards INSIDE the engine cover / shark fin — the "black
  // rectangle fills the screen at sustained speed" bug. The EYE must stay
  // locked, but the look-AHEAD target (camVantage curves it toward upcoming
  // corners) locking too made the head "snap" toward every apex instead of
  // panning — cockpit/hood ease the target gently, like a driver's eyes
  // leading into a corner rather than their whole head whipping around.
  // DRONE carries its own tether smooth inside ExtraRigs; comfort softens the
  // outer damp further. Chase λ18, broadcast pans at 9, rival/pit wall calmer.
  const softCam = camId === "drone" || camId === "rival" || camId === "pitwall";
  const raceLam = softCam ? (comfort ? 6 : (camId === "drone" ? 12 : 14)) : ((camId === "heli" || camId === "side" || camId === "cinematic" || camId === "overhead" || camId === "low" || camId === "trackside") ? 9 : 18);
  const lE = onboard ? 400 : (racing ? raceLam : 1.6) * cutEase;
  const gentleHead = !comfort && onboard && (camId === "cockpit" || camId === "hood" || camId === "helmet") && (typeof CockpitOpts === "undefined" || CockpitOpts.turnChase());   // gentle easing is ONLY for a curved aim; a nose-locked aim must not lag; XR: HMD owns look
  const lT = gentleHead ? 7 : onboard ? 400 : (racing ? raceLam + (softCam ? 1 : 2) : 10) * cutEase;
  // Damp HORIZONTALLY in the CAR's frame, not the world's. Damping toward a
  // MOVING target lags ~v/lambda - v*dt/2, so the car-to-camera distance
  // breathes with frame time: MEASURED, a 16-38 ms vsync wobble swings it
  // 28.7 cm at 320 km/h, 4.7 cm at 150 — it scales with SPEED, hence "the car
  // vibrates, worse the faster I go", and a heavier resolution (longer,
  // jitterier frames) makes it worse. Damping the OFFSET cancels the velocity
  // term exactly: 0.0000 cm at every speed, and the chase distance stops
  // inflating (13.2 m back to the intended 8.0 m at 320). y stays world-frame.
  const ancX = camAncNX, ancZ = camAncNZ;
  if (ancX === null || camAncX === null) { camAncX = ancX; camAncZ = ancZ; }   // first frame / no world pose: no jump
  const aP = _camAP, aN = _camAN;   // pooled, filled in place
  aP[0] = camAncX === null ? 0 : camAncX; aP[2] = camAncZ;
  aN[0] = ancX === null ? 0 : ancX; aN[2] = ancZ;
  const fixedEye = camId === "trackside" || camId === "pitwall";   // CAM-1: a world-fixed eye damped in the car's frame is dragged v/lambda (8 m at 80 m/s) down-track
  for (let i = 0; i < 3; i++) {
    camEye[i] = fixedEye ? damp(camEye[i], eyeT[i], lE, dt) : aN[i] + damp(camEye[i] - aP[i], eyeT[i] - aN[i], lE, dt);
    camTgt[i] = aN[i] + damp(camTgt[i] - aP[i], tgtT[i] - aN[i], lT, dt);
  }
  camAncX = ancX; camAncZ = ancZ;
  camFov = damp(camFov, fovT, onboard ? 4 : 4 * cutEase, dt); camFovBoost = damp(camFovBoost, fovBoostT, onboard ? 4 : 4 * cutEase, dt);
  if (typeof CamFeel !== "undefined" && CamFeel.consumeAimSnap()) { for (let i = 0; i < 3; i++) camTgt[i] = tgtT[i]; feel.camRoll = -feel.camRoll; }   // LOOK BACK flipped: a cut for the AIM, roll mirrored (feel.js)
  // A CUT LANDS WHOLE. Damping exists to smooth a moving vantage; across a shot
  // boundary there is nothing to smooth — the two vantages are unrelated, and
  // easing between them turns a cut into a long swim through whatever lies
  // between. Set by the flyby sequencer at a shot boundary only.
  const rainCameraCut = camSnapNext;
  if (camSnapNext) {
    for (let i = 0; i < 3; i++) { camEye[i] = eyeT[i]; camTgt[i] = tgtT[i]; }
    camFov = fovT; camFovBoost = fovBoostT;
    camSnapNext = false;
  }
  // The EDITOR's preview is the same cinematic, parked (js/agent/apex.js stamps
  // `cine` on its dbgCam). From here down, everything gated on `cine` is a thing
  // the live screen and the preview have to do IDENTICALLY — that is the whole
  // point of the flag, and the reason it is widened here rather than read as two
  // separate conditions at four sites that can drift apart one at a time.
  if (dbgCam && dbgCam.cine) cine = true;
  // Car-follow cameras counter-rotate by the road bank so the car and asphalt
  // read level while the horizon carries the banking cue. Slip adds a small
  // dynamic lean on top; broadcast/debug and cinematic cameras stay world-level
  // (the flyby's own roll would otherwise be whatever the last race left behind,
  // decaying over the first half-second of a shot the editor showed level).
  if (dbgCam || cine || comfort || fixedEye) {
    feel.camRoll = (dbgCam && dbgCam.roll) || 0;   // level unless the FREE CAMERA's ROLL dial set one; XR: HMD owns roll
  } else {
    // Slip source smoothed at λ10 (τ≈0.1 s): vLat/speed are RAW 60 Hz-stepped
    // physics values, and feeding them straight into screen roll printed every
    // physics step onto the horizon — the most visible jitter class. λ7 on the
    // roll itself matches the old linear dt/0.15 blend at 60 fps
    // (1−e^(−7/60) ≈ 0.110 ≈ (1/60)/0.15) but is frame-rate independent, so
    // 30 and 120 Hz devices converge at the same real-time rate. COMFORT › ROLL
    // LEAN scales via CamTune.rollTarget (camComfort still forces level above).
    const slipRaw = player && player.speed > 1 ? (player.vLat || 0) / player.speed : 0;
    camSlipSm = damp(camSlipSm, clamp(slipRaw, -1, 1), 10, dt);
    const viewSign = camId === "rear" || camId === "reverse" ? -1 : 1;
    const bodyLean = onboard && player ? (player.baRoll || 0) * 0.85 : 0;
    const roll = CamTune.rollTarget(roadCamRoll, camSlipSm * viewSign, bodyLean, false) + (onboard ? GameCams.gazeRoll() : 0);   // + LOOK TO APEX head tilt (#13570)
    const lookingBack = typeof CamFeel !== "undefined" && CamFeel.lookingBackNow();
    feel.camRoll = damp(feel.camRoll, lookingBack ? -roll : roll, 7, dt);
  }
  // Debug free camera (set via __apex.view) overrides the chase cam — instant
  // (no damping), uncapped FOV, far plane and fog pushed out — for inspecting
  // whole-track layouts and trackside scenery from any angle.
  // RENDER DISTANCE knob: scales the far clip plane (and, below, the chunked-
  // scenery draw-distance cull that derives from it). dbgCam overwrites
  // farPlane with its own value right below, so debug/photo-mode is untouched.
  let fovY, farPlane = 900 * (LT.renderDistMul ?? 1); if (cine) farPlane = FlybySeq.FAR;   // flat, not scaled by RENDER DISTANCE: the editor previews ONE number
  if (dbgCam?.onboard && player) {   // Photo Studio POV seat (FreeCam {pov}): the race rig's own eye, att-seated like the rig below; the photo lens stays
    const pa = playerAnchor(player), rp = renderPosOf(player), bk = Tracks.banking(track, pa.cS, pa.cX, _bankScratchCam, true);
    _povExtra.att = player; _povExtra.bankDy = bk ? bk.dy : 0; _povExtra.carPos = rp.world ? (_povCarPos[0] = rp.x, _povCarPos[1] = rp.z, _povCarPos) : null; _povExtra.carHead = headInterp(player);
    const v = camVantage(dbgCam.onboard, pa.cS, pa.cX, 0, performance.now(), _povExtra);
    for (let i = 0; i < 3; i++) { dbgCam.eye[i] = v.eye[i]; dbgCam.target[i] = v.tgt[i]; }   // in place: the photo cam is pooled
  }
  if (dbgCam) {
    GameCams.applyFreeCam(dbgCam, camEye, camTgt);
    if (dbgCam.fitFov) { _fovO.cine = cine; _fovO.boost = 0; fovY = CamFovFit.fitFovY(dbgCam.fov * Math.PI / 180, gfx.aspect, _fovO); } else fovY = dbgCam.fov * Math.PI / 180;   // fitFov: Director's TV lens (G329)
    if (!cine) farPlane = dbgCam.far;
  } else {
    // camFov is vertical; CamFovFit caps HFOV on wide screens and floors it on
    // portrait (js/camera/fov-fit.js). cine stays authored / uncapped.
    _fovO.cine = cine; _fovO.boost = camFovBoost * Math.PI / 180; fovY = CamFovFit.fitFovY(camFov * Math.PI / 180, gfx.aspect, _fovO);
  }
  const photoLens = typeof PhotoStudio !== "undefined" ? PhotoStudio.lens?.() : null;
  if (photoLens?.mm) fovY = PhotoStudio.focalFov(photoLens.mm, gfx.aspect);
  // Per-camera near plane. Depth precision follows the near:far RATIO, so a low
  // near spends it in the first metres and distant coplanar geometry z-fights.
  // Chase views take 0.9. Seat views (cockpit/helmet) sit 0.46 m from the
  // wheel/fascia (_rigT) and take 0.09 (#11237: probed z-fight-neutral on
  // TLX/GLX/WGX, no clip); hood keeps 0.3.
  const _projMode = camId;
  const _nearM = (_projMode === "cockpit" || _projMode === "helmet") ? 0.09 : _projMode === "hood" ? 0.3 : 0.9;
  const _near = cine ? FlybySeq.NEAR : (dbgCam ? 0.3 : _nearM), _nz = dbgCam?.near > 0 ? dbgCam.near : _near;   // dbgCam.near: a camera's own explicit plane (onboard flyby seat G328, TV director G329)
  M4.perspectiveTo(_mProj, fovY, gfx.aspect, _nz, farPlane);
  if (homeTrack && !dbgCam) { const view = uiExperience.trackCamera(); _mProj[8] = view.shiftX; _mProj[9] = view.shiftY; }
  V3.rolledUpTo(_camUp, camEye, camTgt, feel.camRoll);
  M4.lookAtTo(_mView, camEye, camTgt, _camUp);
  { const _ps = typeof PhotoStudio !== "undefined" && PhotoStudio.sampling ? PhotoStudio.sampling() : null; if (_ps) _ps.project(_mProj, _mView, gfx.width, gfx.height); }
  M4.mulTo(_mVP, _mProj, _mView);
  // inv VP: sky rays always; god-rays when live. inv Proj: post AND TLX's
  // main-view reconstruction, even after tier 4 sheds all view-space post.
  M4.invertTo(_mInvVP, _mVP);
  M4.invertTo(_mInvProj, _mProj);
  // Sun direction in VIEW space (for screen-space contact shadows): mat3(view)·sunDir.
  {
    const sd = frame.sunDir || [0, 1, 0];
    let x = _mView[0]*sd[0] + _mView[4]*sd[1] + _mView[8]*sd[2];
    let y = _mView[1]*sd[0] + _mView[5]*sd[1] + _mView[9]*sd[2];
    let z = _mView[2]*sd[0] + _mView[6]*sd[1] + _mView[10]*sd[2];
    const l = Math.sqrt(x * x + y * y + z * z) || 1;   // no Math.hypot in render(): it allocates on V8 (#16431)
    _sunVS[0] = x/l; _sunVS[1] = y/l; _sunVS[2] = z/l;
  }
  // The ROAD PLANE's normal in VIEW space. Used by the wet-road SSR to pick out
  // road pixels AND — the part that matters — as the plane its reflection ray is
  // flattened onto (post.js: Nr = mix(Nv, upVSn, 0.85)).
  //
  // This was world-up (0,1,0), i.e. mat3(view)'s second column, which is only the
  // road's normal ON THE FLAT. On a gradient θ the two differ by θ, the flatten
  // carries 0.85 of that error into the reflection normal, and a reflection
  // DOUBLES angular error — so a 10° climb threw the reflected ray ~17° off. At
  // grazing incidence that ray only leaves the surface at 2-5°, so being 17° out
  // either dives it into the tarmac (mirroring asphalt) or throws it clear over
  // the scene (a miss). That is why the wet road went patchy specifically on
  // elevation. Sampling the real road normal costs one track sample per frame.
  //
  // r is bank-rotated at build time (tracks.js), so n = r × t carries CAMBER too,
  // not just gradient — the same basis the cockpit rig builds.
  {
    let nx = 0, ny = 1, nz = 0;
    // Menu: `player` is the stale race car (quitToMenu keeps it) → world-up (#11415).
    if (track && player && player.s != null && state !== "menu") {
      Tracks.sample(track, player.s, _smpRoad);
      const t = _smpRoad.t, r = _smpRoad.r;
      const ux = r[1]*t[2] - r[2]*t[1],
            uy = r[2]*t[0] - r[0]*t[2],
            uz = r[0]*t[1] - r[1]*t[0];
      const ul = Math.sqrt(ux * ux + uy * uy + uz * uz);
      if (ul > 1e-6) { nx = ux/ul; ny = uy/ul; nz = uz/ul; }   // else keep world-up
    }
    // mat3(view) * n  (column-major: column j is elements 4j..4j+2)
    const x = _mView[0]*nx + _mView[4]*ny + _mView[8]*nz,
          y = _mView[1]*nx + _mView[5]*ny + _mView[9]*nz,
          z = _mView[2]*nx + _mView[6]*ny + _mView[10]*nz;
    const l = Math.sqrt(x * x + y * y + z * z) || 1;
    _upVS[0] = x/l; _upVS[1] = y/l; _upVS[2] = z/l;
  }
  frame.viewProj = _mVP;
  frame.proj = _mProj;
  frame.invProj = _mInvProj;
  frame.invViewProj = _mInvVP;
  frame.sunViewDir = _sunVS;
  frame.upViewDir = _upVS;
  frame.eye = camEye;
  frame.weatherStyle = frameSky.weatherStyle = gfx.backend === "three"
    ? _atmo.weatherStyle(wxArc.arc?.cell && GfxQuality.feature("rainCurtains")) : null;
  const _xrEyes = XrBoot.applyEyes(frame, camEye, camTgt, _camUp);   // null when flat
  // Radial draw-distance cull for chunked scenery, in two halves every backend's
  // chunk loop applies together (Frustum.radialCulled, js/render/shared/frustum.js).
  // frame.cullDist, the HARD radius. Free/debug camera and cinematic: mobile caps
  // at 700 m (a pushed-out photo-mode far plane frames a whole ~5 M-vert city and
  // jetsam-kills the tab; the cinematic runs seconds after the build's transient
  // peak), desktop keeps the full vista. Feature-shedding tier 3+ caps at the far
  // plane (scenery vertex/draw load is the one big cost class the resolution
  // scale and shed passes don't touch). Otherwise the sphere that contains the
  // frustum (far-plane corners sit farther than farPlane) — look-identical.
  // frame.cullFog, the FOG WALL: [density, height falloff] as the SHADER renders
  // them (frame.fogDensity * FOG DENSITY — off the raw base, FOG DENSITY 0 still
  // culled scenery at 250 m with no fog drawn). A chunk goes once even its
  // nearest point raised to its top is 99.99 % fogged: HEIGHT-AWARE, because one
  // eye-level radius (3/density, 750 m at night) culled floodlights, hotels and
  // hills while only 65-70 % fogged. Off (density 0) under dbgCam/cine: they
  // render a THINNED fog (_fogMul, read by gfx.begin() far below), and culling
  // at frame.fogDensity's unthinned wall is a hard edge of missing world.
  const _fogMul = cine ? FlybySeq.FOG
    : (dbgCam ? (dbgCam.fog ?? 0.15) : null);
  const _cullFog = frame.cullFog || (frame.cullFog = [0, 0]);
  _cullFog[0] = (frame.fogDensity || 0) * (LT.fogDensityMul ?? 1) * (_fogMul ?? 1);   // dbgCam/cine too, at the thinned density they draw (#14453; no longer off)
  _cullFog[1] = LT.fogHeight != null ? LT.fogHeight : (frame.fogHeight || 0);   // uFogHeight's own fallback
  const _tanY = Math.tan(fovY * 0.5), _tanX = _tanY * (gfx.aspect || 1), _farCull = farPlane * Math.sqrt(1 + _tanY * _tanY + _tanX * _tanX);
  frame.cullDist = (dbgCam || cine) ? (gfx.isMobile ? 700 : 0) : (PerfGov.tier() >= 3 ? farPlane : _farCull);
  // WHAT THIS FRAME WAS ACTUALLY BUILT WITH, for __apex.camState().lens. Not a
  // debug nicety: the live flyby and the EDITOR'S preview of the same shot ran
  // different lenses for months with nothing able to see it, because every hook
  // reported where the camera POINTED. Written after all five are resolved.
  _lens.near = _nz; _lens.far = farPlane; _lens.fovY = fovY;
  _lens.fog = _fogMul; _lens.cull = frame.cullDist; _lens.cine = cine;
  // Clear-night moon factor for cast shadows (0..1): 1 under a bright clear
  // moon, fading out as cloud rolls in or the road gets wet, forced 0 in fog.
  // glx.js floors its key-dim shadow fade with LT.moonShadow * frame.moonGate, so
  // moonlight casts soft shadows on clear nights only — fog/overcast/rain
  // nights stay shadowless, UNLESS the MOON SHADOWS knob is pushed past 0.5 (see
  // moonGate below), a player-facing escape hatch. Computed BEFORE the shadow
  // pass because the prop and car caster gates below feed the snap-cached map
  // from it. Mirrors the frameSky.moon / frame.cloud plumbing further down
  // (values persist across frames, so first-frame staleness only delays the
  // gate by one recentre).
  {
    const _mAmt = frameSky.moon || 0;
    const _mCl = frameSky.cloud !== undefined ? frameSky.cloud : _cloudBase;
    let _cf = (_mCl - 0.35) / 0.25;                    // smoothstep(0.35, 0.6, cloud)
    _cf = _cf < 0 ? 0 : _cf > 1 ? 1 : _cf;
    _cf = _cf * _cf * (3 - 2 * _cf);
    frame.moonK = raceWeather === "fog" ? 0
      : clamp(_mAmt / 0.85, 0, 1) * (1 - _cf) * (1 - clamp((frame.wetness || 0) * 2, 0, 1));
    // MOON SHADOWS knob above 0.5 overrides the weather gate above (clear/dry/
    // no-fog) so a player who wants shadows at night through cloud/fog/wet can
    // have them — ramps from moonK (at 0.5, no change) to fully open (at 1.0).
    const _msh = LT.moonShadow != null ? LT.moonShadow : 0.25;
    frame.moonGate = Math.max(frame.moonK, clamp((_msh - 0.5) * 2, 0, 1));
  }
  // Resolve the moving player before any shadow-map pass (first-person views cast
  // the cockpit body where the car loop draws it). AI keeps the pooled matrices
  // from the preceding frame; only the player's shadow makes that latency visible.
  const _hasLivePlayerShadow = !!(player && state !== "menu");
  if (_hasLivePlayerShadow) { currentCarGroundMat(player, shadowPass.livePlayerMat); shadowPass.resolvePlayer(_smpPlayer, yawVisInterp(player), _bankPlayer.roll); }
  // Sun / car shadow maps: js/render/shared/shadow-pass.js (snap-cached static map,
  // per-frame car map). The live player matrix was resolved above.
  if (!XrBoot.comfort()) shadowPass.sunPass(frame, _frameNo, _hasLivePlayerShadow);   // XR: skip maps
  const wet = renderLightingPrep(dt, _hasLivePlayerShadow, skyDt);


  const night = raceTimeOfDay === "night" || (raceTimeOfDay === "default" && track.def.night);
  // Pre-race grid: rear lights strobe on the countdown clock. countT, NOT raceT
  // — update() returns before `raceT += dt` while state is "count", so every
  // raceT-keyed flash in this file is frozen at 0 until lights-out.
  const preGrid = state === "count";
  const gridFlash = preGrid && CarMesh.gridStrobe(countT);
  // Prop emissive (lit windows / signage / neon) — the ramp lives in
  // Atmosphere.floodEmit, which applyRaceSettings also resolves at once.
  // (Hoisted above the env probe so both world passes share it.)
  const _floodEmit = _atmo.floodEmit(frame.sunDir ? frame.sunDir[1] : null);
  _lastFloodEmit = _floodEmit;   // exposed via __apex.lightState()
  frameSky.lightning = stormFx.sky(LT);
  // ── Live env probe: one 64px cubemap face / 4th race frame (full cube / 24);
  // clearcoat samples real surroundings SSR can't see. carEnvCube=0 skips; dbgCam
  // skips (OOM). Stage-1 renderScale<0.98 → every 8th frame (_envMask). park() →
  // 1 face/frame. After face 5: HOLD until move/sun/wet/tod/lights (audit 2026-10-05 #2).
  // Stage-1 scale drop OR any evidence-based shed → every 8th frame (was scale-only).
  const _envMask = (!frozen && (
    (gfx.getRenderScale && gfx.getRenderScale() < 0.98) ||
    (PerfGov.autoShed && PerfGov.autoShed() > 0)
  )) ? 7 : 3;
  if (player && (state === "race" || state === "count") && !_envProbeOff && !_raceEntryEnvProbeSession && !PerfGov.softwareGaragePreviewActive && PerfGov.tier() < 1 && !paused && !dbgCam && (frozen || (_frameNo & _envMask) === 0) && gfx.envFaceBegin && gfx.envProbeOptOut !== true && LT.carEnvCube > 0.001 && !hideMeshes.cars) {
    Tracks.sample(track, player.s, smp2);
    const _pex = smp2.p[0] + smp2.r[0] * player.x, _pey = smp2.p[1] + 0.9, _pez = smp2.p[2] + smp2.r[2] * player.x;
    const _es = frame.sunDir || _envUp, _ew = frame.wetness || 0, _elg = frame.lampSetGen || 0;   // the lamp SET and scale, not the flicker (hunt 2 F9)
    if (_envHold) {
      const dx = _pex - _envLatch[0], dy = _pey - _envLatch[1], dz = _pez - _envLatch[2];
      if ((gfx.garageProbeEnabled === true && !gfx.envProbeReady()) || dx * dx + dy * dy + dz * dz > ENV_HOLD_MOVE_M * ENV_HOLD_MOVE_M
        || Math.abs(_es[0] - _envLatch[3]) > 1e-4 || Math.abs(_es[1] - _envLatch[4]) > 1e-4 || Math.abs(_es[2] - _envLatch[5]) > 1e-4
        || Math.abs(_ew - _envLatch[6]) > 1e-3 || raceTimeOfDay !== _envLatchTod || _elg !== _envLatch[7])
        { _envHold = false; _envFace = -1; }
    }
    if (!_envHold) {
      const nextFace = (_envFace + 1) % 6;
      _envEye[0] = _pex; _envEye[1] = _pey; _envEye[2] = _pez;
      const _envInv = gfx.envFaceBegin(nextFace, _envEye, frame);
      if (_envInv) {
        frameSky.invViewProj = _envInv;
        // THE `finally` IS LOAD-BEARING: envFaceBegin raises `_envActive`; envFaceEnd
        // is its ONLY lowering — a throw here froze the tab into a 64px cube (2026-09-22).
        let accepted;
        try { drawWorldMeshes(frame, night, wet, _floodEmit, true); gfx.drawSky(frameSky); }
        finally { accepted = gfx.envFaceEnd(nextFace); }
        // A refused begin leaves this face pending. A rejected capture starts
        // a fresh cycle, even when a previous cube is still available.
        _envFace = accepted === false ? -1 : nextFace;
      }
      if (_envFace === 5) {
        _envHold = true; _envLatchTod = raceTimeOfDay;
        _envLatch[0] = _pex; _envLatch[1] = _pey; _envLatch[2] = _pez; _envLatch[3] = _es[0];
        _envLatch[4] = _es[1]; _envLatch[5] = _es[2]; _envLatch[6] = _ew; _envLatch[7] = _elg;
      }
    }
  } else if (PerfGov.tier() >= 1 && gfx.envProbeReady && gfx.envProbeReady()) {
    gfx.envProbeReset(); _envHold = false; _envFace = -1;   // tier 1 sheds PRODUCER; envReady latches
  }
  // World dt: 0 on a solo photo/tuner/SETTINGS redraw; drives wheel phases and all fx below (#7716).
  const fxDt = paused && !setupPreviewOn && !netPlay.active() && !replayBuf.isScrubbing() ? 0 : dt;
  carDraw.advanceWheelPhases(fxDt);
  // REAR-VIEW MIRROR: its own camera and target, BEFORE the main begin() like the probe above.
  mirrorPass.render(frame, frameSky, night, wet, _floodEmit);
  let _b;
  if (_fogMul != null) {
    // Restored immediately: frame.fogDensity is the SESSION's value, which
    // applyRaceSettings owns and every other reader expects unscaled.
    const bf = frame.fogDensity;
    frame.fogDensity = bf * _fogMul;
    _b = gfx.begin(frame);
    frame.fogDensity = bf;
  } else _b = gfx.begin(frame);
  if (_b === false) return;
  // _mInvVP still holds this frame's inverse (computed once, right after _mVP,
  // for the god-rays); only frameSky's POINTER needs restoring — the env-probe
  // pass above may have swapped it to the probe face's inverse.
  frameSky.invViewProj = _mInvVP;
  // Late sky: draw AFTER the opaque world so early-Z rejects the SKY_FS
  // fragments the world overwrites (SKY_VS at depth 1.0, depth writes off
  // under LEQUAL — result-invariant for the opaque half). Glow is additive
  // with depthMask off, so it must follow the sky: opaque → sky → glow.
  // (`wet` is already declared above in the sky/lightning block)
  // Per-surface materials drive the GGX specular term.
  // Wet weather: rain films lower effective roughness dramatically — road becomes
  // mirror-like, cars and barriers pick up sharper reflections.
  // (Floor → gate draws live in drawWorldMeshes, shared with the env probe.
  //  Corona strength note: the lens-glare halos are drawn from frame.lights
  //  COLOURS (already time-of-day scaled); the LENS GLARE tuner slider is
  //  LT.glareStr, default 0.12.)
  // Main-view props and rival cars share these planes. The mirror has already drawn with its own view.
  const _carCullPlanes = (gfx.makeFrustumPlanes && frame.viewProj)
    ? gfx.makeFrustumPlanes(frame.viewProj, _pbPlanes) : null;
  drawWorldMeshes(frame, night, wet, _floodEmit, false, _carCullPlanes);
  gfx.drawSky(frameSky);
  // The pit bay signs: one decal after the sky (opaque → sky → decal; it depth-tests, never writes).
  // …and the entrance lamps go GREEN over their steady red once you are called
  // in and still on your way to the box (PitLane's own cue, so the lamps and
  // the radio never disagree).
  if (typeof PitSigns !== "undefined") {
    const cue = pits && pits.lastCue ? pits.lastCue() : null;
    PitSigns.draw(gfx, track, MAT_IDENT, frame.eye, night, hideMeshes.pitSigns,
                  !!cue && PIT_LAMP_GREEN.indexOf(cue.phase) >= 0);
  }
  // skid marks — one batched draw for the whole live trail (rebuilt only when a
  // mark is added/evicted). Was up to 120 per-mark draws every frame once the
  // ring buffer filled. Falls back to per-mark draws if the batch path is
  // unavailable (older GPU where the batch program failed to link).
  // Menu-gated for the same reason as the car loop below: skids.reset() runs
  // only from startRace, so the previous race's rubber was still being laid
  // under the title-screen flyby.
  if (state !== "menu") skids.draw(gfx, camEye);
  // The DRIVING LINE ribbon rides the same state as the skids (on the road, no
  // depth write). Drawn against the PLAYER's speed for the dynamic colour.
  // Never in a flyby frame (`cine`: the editor preview, flybyCam, free-cam's flyby lens).
  const driverGuide = racing && !ceremonyView && player && !player.finished && !player.retired && !realRace.isWatch();
  const drillMarkings = drills?.guide()?.draw(gfx, track && drivingLineApi(track), renderAlpha,
    driverGuide && state === "race" && !photoState.mode && !cine && !paused && !replayBuf.isScrubbing());
  if (!drillMarkings && state !== "menu" && !cine && track && player && (photoState.mode || driverGuide)) DrivingLine.draw(gfx, drivingLineApi(track), Math.abs(player.speed));
  // Cockpit view doesn't draw the car you're sitting in: a first-person RIG
  // (wheel/halo/mirrors) + the car's shadow instead, body mesh skipped. Was two
  // always-equal booleans, so the `hide && !rig` skip they guarded never fired.
  const cockpitRigOnly = !!GameCams.rigMode(dbgCam, state, CAM_MODES[camMode].id);
  // A steep or wide lens can see behind its horizontal heading. Bound the
  // entire frustum (including roll and lens shift) by its widest corner ray.
  let _camFwdX = camTgt[0] - camEye[0], _camFwdZ = camTgt[2] - camEye[2];
  const _headingLength = Math.sqrt(_camFwdX * _camFwdX + _camFwdZ * _camFwdZ);
  const _slopeX = (1 + Math.abs(_mProj[8])) / _mProj[0], _slopeY = (1 + Math.abs(_mProj[9])) / _mProj[5];
  const _cornerSlope = Math.sqrt(_slopeX * _slopeX + _slopeY * _slopeY);
  const _useHorizontalCull = _headingLength > Math.abs(camTgt[1] - camEye[1]) * _cornerSlope;
  if (_useHorizontalCull) { _camFwdX /= _headingLength; _camFwdZ /= _headingLength; }
  // Glossy automotive paint is identical for every car this frame (depends only
  // on wet/night), and carPaintMat returns a shared scratch — so compute it ONCE
  // instead of 22× per frame. Wet adds a water film (sharper highlights).
  const paint = carPaintMat(wet
    ? (night ? PAINT_WET_NIGHT : PAINT_WET_DAY)
    : (night ? PAINT_DRY_NIGHT : PAINT_DRY_DAY));
  const haze = gfx.mobileTier ? null : carFx.haze;
  const hazeAnchor = haze && haze.pick(cars, player, onboard, track ? track.total : 0, dt);
  shadowPass.beginFrame();   // per-frame: the haze anchor is re-marked in the loop below (the menu flyby breaks before any car: nothing stale warps), car shadows flush in one batch after the loop
  carDraw.beginDecals(); carDraw.primeRace(paint, night);   // accumulate car decals, flush in one batch after the loop; primeRace: warm-built car meshes (#5387)
  // Particle emit ball: 110 m at full quality; shrinks with PerfGov.autoShed so
  // a struggling device stops spawning sub-pixel puffs that only starve the pool.
  // Squared once per frame — same divisor spray/rain already use for density.
  const _fxCullR = 110 / (1 + (PerfGov.autoShed ? (PerfGov.autoShed() | 0) : 0));
  const _fxCullR2 = _fxCullR * _fxCullR;
  for (const c of cars) {
    const spk = c.fxSparkI; c.fxSparkI = 0;   // fired below this frame or dropped by a cull (#7716)
    // The title-screen flyby draws the WORLD, not the last race's grid.
    // quitToMenu() resets state to "menu" but never clears `cars`/`player` —
    // both are rebuilt only by makeCars() at the next race start — and the
    // only guard below is a 550 m cull against `player`, which every car
    // parked on the grid beside it passes. So after one race the menu was
    // paying the whole per-car path (body + wheels + rings + decal + flaps +
    // blob shadow, x22) for cars nobody can see. The tell that this was an
    // oversight rather than a choice: the car/lamp SHADOW producers a few
    // hundred lines up all gate on `state !== "menu"` already, and a FIRST
    // boot renders the same screen with cars === [] — the asymmetry.
    // The setup/garage preview is not affected: renderSetupPreview() returns
    // out of render() well before this loop.
    // …EXCEPT for the pre-race flyby, whose closing shot is the grid itself.
    // menuGridCars() seats the field deliberately for that shot, so here the
    // field is the SUBJECT rather than the leftovers the guard above describes.
    // Still nothing after quitToMenu: that leaves the loading screen inactive,
    // which is the same break as before.
    if (state === "menu" && !loadingScreen.active() && !(photoStudio && photoStudio.hasCar())) break;
    const rp = renderPosOf(c);
    if (!c.isPlayer && rp.world) {
      const dx = rp.x - camEye[0], dz = rp.z - camEye[2];
      if (_useHorizontalCull && dx * _camFwdX + dz * _camFwdZ < -6) continue;
      if (outsideFieldRange(c, dx, dz)) continue;
    }
    // Player: reuse frame-cached (s,x). Field: playerAnchor (world px).
    let cS, cX;
    if (c.isPlayer && _plOk) { cS = _plCS; cX = _plCX; }
    else { const pa = playerAnchor(c); cS = pa.cS; cX = pa.cX; }
    c.xVis = cX;   // dump/net field only — pose comes from interpolated px/pz
    const renderX = cX;
    let bankC;
    if (c.isPlayer && _plBodyOk) {
      // Shadow already sampled/banked the player — restore (env probe may clobber smp2).
      const S = _smpPlayer, p = smp2.p, t = smp2.t, r = smp2.r;
      p[0] = S.p[0]; p[1] = S.p[1]; p[2] = S.p[2]; t[0] = S.t[0]; t[1] = S.t[1]; t[2] = S.t[2];
      r[0] = S.r[0]; r[1] = S.r[1]; r[2] = S.r[2]; smp2.hw = S.hw; bankC = _bankPlayer;
      tmpP[0] = rp.world ? rp.x : p[0] + r[0] * renderX;
      tmpP[1] = p[1] + bankC.dy;
      tmpP[2] = rp.world ? rp.z : p[2] + r[2] * renderX;
    } else {
      sampleAt(cS, smp2);
      // sample() lerps unit node vectors, so mid-segment |t|,|r| dip to cos(θ/2)
      // (up to ~4.7% on Spa's tightest) — used un-normalized they SCALE the drawn
      // car at the 4 m node rate (~21 Hz at speed): a visible width/length pulse
      // against a road mesh built at exact nodes (see worldFromTrack's comment on
      // this exact hazard). Normalize in place: smp2 is a scratch every consumer
      // re-samples before reading, so nothing downstream sees raw values.
      { const t = smp2.t, r = smp2.r;
        let l = Math.sqrt(t[0] * t[0] + t[1] * t[1] + t[2] * t[2]) || 1; t[0] /= l; t[1] /= l; t[2] /= l;
        l = Math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2]) || 1; r[0] /= l; r[1] /= l; r[2] /= l; }
      // XZ before banking — hoist behind-camera / near-eye cull past sample+bank.
      tmpP[0] = rp.world ? rp.x : smp2.p[0] + smp2.r[0] * renderX;
      tmpP[2] = rp.world ? rp.z : smp2.p[2] + smp2.r[2] * renderX;
      tmpP[1] = smp2.p[1];
      // Main-view behind-camera cull (mirrors have their own car pass).
      // Near-eye: only an eye INSIDE the body box (GameCams.eyeInsideCar,
      // grown by the near plane) — a 3.4 m radius hid a rival ALONGSIDE in the onboard
      // views as the player drew level. Local player is never culled. Y without bank is
      // fine for the near-eye test.
      // Side frustum: AFTER the shadow enqueue with apex26.fieldLod=0 (an off-FOV
      // rival casting onto the visible road); FieldLod moves it after the test.
      if (!c.isPlayer) {
        const dx = tmpP[0] - camEye[0], dz = tmpP[2] - camEye[2];
        if (!rp.world) {
          if (_useHorizontalCull && dx * _camFwdX + dz * _camFwdZ < -6) continue;
          if (outsideFieldRange(c, dx, dz)) continue;
        }
        const dy = tmpP[1] - camEye[1];
        if (GameCams.eyeInsideCar(-(dx * smp2.t[0] + dz * smp2.t[2]), -(dx * smp2.r[0] + dz * smp2.r[2]), -dy, Math.max(_nearM, 0.3) + 0.3)) continue;   // cull radius stays 0.6 in seat views
      }
      bankC = Tracks.banking(track, cS, renderX, _bankScratch);
      tmpP[1] = smp2.p[1] + (bankC ? bankC.dy : 0);   // road SURFACE height: legit
    }
    // Wheels and shadows ride the track plane. A culled rival skips poseBody on
    // this copy; the haze anchor is posed before the side-frustum continue.
    const yv = yawVisInterp(c);
    M4.roadFrameAxes(smp2.r, smp2.t, yv, bankC ? bankC.roll : 0, _groundR, _groundU, _groundF);
    for (let i = 0; i < 3; i++) {
      tmpR[i] = _groundR[i]; tmpU[i] = _groundU[i]; tmpF[i] = _groundF[i];
    }
    basisMat(_groundR, _groundU, _groundF, tmpP, _groundMat);
    dbgCam?.drawPark?.(c, _groundMat, smp2);
    // C2 visual suspension: advance the cosmetic chassis springs from existing
    // physics state + the road-surface height (tmpP[1]) and read back the small
    // clamped pitch/roll/heave offsets. Render-only — applied to the BODY basis
    // (tmpMat) below; _groundMat (wheels/contact/shadow) is already built and is
    // never touched. When disabled these all come back 0 (rigid chassis).
    // ygV = speed × road slope (smp2.t normalized above): the ground's vertical velocity
    // under the car, analytic (never a height difference). _vF = |v|/vTop(): kerb strikes.
    const _vF = Math.min(1, Math.abs(c.speed || 0) / vTop());
    const _ba = bodyAttitude.update(c, tmpP[1], dt, (c.speed || 0) * smp2.t[1], aeroDfMult(c) * _vF * _vF, _vF);
    const _baPitch = _ba.pitch, _baRoll = _ba.roll, _baHeave = _ba.heave;
    if (!FieldLod.on) shadowPass.pushCaster(_groundMat, c.team, c);   // blob now; sun / lamp caster next frame
    if (!replayBuf.isScrubbing()) carFx.marks(c, _groundMat, fxDt, state);   // AI lock-up marks persist: laid BEFORE the frustum cull (#4669)
    const _lodD2 = FieldLod.d2(tmpP, camEye, c.isPlayer), _lod = FieldLod.tier(_lodD2, fovY, c);   // rival LOD by projected size: camera distance x lens, with hysteresis (js/car/field-lod.js)
    if (c === hazeAnchor) poseBody(_baPitch, _baRoll, _baHeave, c);
    if (c === hazeAnchor) haze.mark(c, tmpMat);   // world state: an off-screen anchor still refreshes the plume (#4751)
    // Side frustum: 8 m sphere, same planes as propBatches. Player never culled.
    if (!c.isPlayer && _carCullPlanes) {
      const x = tmpP[0], y = tmpP[1], z = tmpP[2], r = 8;
      let _out = false;
      for (let i = 0; i < 6; i++) {
        const p = _carCullPlanes[i];
        if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) { _out = true; break; }
      }
      if (_out) continue;
    }
    if (FieldLod.on) shadowPass.pushCaster(_groundMat, c.team, c, FieldLod.castsShadow(_lodD2, fovY));   // visible cars only; rivals cast into the maps within 50 m (lens-adjusted, like the detail tier)
    if (c !== hazeAnchor) poseBody(_baPitch, _baRoll, _baHeave, c);   // a rival rejected above never reaches this
    // Cockpit view: the interior is a VIEWMODEL — anchored to the CAMERA, not to
    // the car's rendered position. Orientation is the same yawVis as the body
    // (heading vs road tangent) so the nose rotates when the car does. The seat
    // origin is rebuilt after bank and yaw so the eye stays inside the cockpit.
    // The ORIGIN is still camEye minus the cockpit eye offsets along the
    // YAWed axes, so the eye sits at vantage.js's cockpit eye offsets in
    // rig space every frame. A road-locked basis made turn-chasing glance
    // the view while the halo and wheel sat still on the tangent.
    // WORLD STATE BEFORE THE COCKPIT `continue` — the skid stamp, the heat-haze
    // anchor and the particle emitters below. After the body draw, in cockpit view
    // (CAM_MODES[3], the shipped default) the player laid no mark and emitted no
    // smoke/sparks/kickup/spray. Camera-independent: none of these is a draw.
    if (c.isPlayer && state === "race" && !replayBuf.isScrubbing()) {   // a replay lays no rubber (#14770)
      const skid = c.skidIntensity || 0;
      skids.stamp(_groundMat, (skid > 0.25 || c.offroad) && c.speed > 10, fxDt);
    }
    // ── Transient particle FX emitters (visual-only: they READ car state and
    // write none of it, so headless physics is untouched). They live HERE
    // because the car's world basis (tmpMat / tmpP / tmpF / tmpR) is already
    // computed. Emission is rate-gated with Math.random() < rate·dt so it is
    // framerate-independent; far cars are skipped (sub-pixel puffs would only
    // starve the shared pool).
    if (state !== "menu") {
      const fdx = tmpP[0] - camEye[0], fdz = tmpP[2] - camEye[2], dt = fxDt;   // held frames emit nothing
      if (dt > 0 && fdx * fdx + fdz * fdz < _fxCullR2) {
        // Collision sparks — flag set by collideFx during the physics step
        // (it has no world coords there); consumed once, at the car.
        if (spk) Particles.sparks(tmpMat[12], tmpMat[13] + 0.18, tmpMat[14],
          -tmpF[0], -tmpF[2], 4 + spk * 10, 6 + Math.round(spk * 14));
        // Player wall-scrape sparks: read-only proximity check against the
        // same solid-barrier boundary physics clamps to (Tracks.wallAt).
        if (c.isPlayer && c.speed > 14 && Math.random() < dt * 22) {
          const side = c.x > Tracks.wallAt(track, c.s, 1) - 0.12 ? 1
                     : c.x < -Tracks.wallAt(track, c.s, -1) + 0.12 ? -1 : 0;
          if (side) {
            Particles.sparks(tmpMat[12] + tmpR[0] * side * 0.95, tmpMat[13] + 0.12,
              tmpMat[14] + tmpR[2] * side * 0.95, -tmpF[0], -tmpF[2], 4 + c.speed * 0.22, 5);
          }
        }
        // Tyre smoke (player): cornering scrub via skidIntensity, real lateral
        // slip (vLat — drifts and trail-braking slides, since the friction
        // ellipse converts overdriven braking into lateral slip), and launch
        // wheelspin (hard accel at crawling speed; peak engine ax is ~7 m/s² on
        // the STANDARD scale, so the 4.5 floor only fires on genuine
        // full-throttle getaways). aStd, not a bare c.axEstSm: driveTune.PACE multiplies
        // the accel curve, so at pace 0.5 the peak is 3.5 m/s² and a raw 4.5
        // floor is unreachable — the effect simply did not exist at the bottom
        // of the OVERALL SPEED slider (A16).
        let smokeI = (c.isPlayer && !c.offroad) ? (c.skidIntensity || 0) : 0;
        // A lock-up smokes from the LOCKED axle — the fronts — and for every
        // car: an AI's braking mistake (AiDrive.mistakePhase) is read as a
        // puff of white from its front wheel, which is how a lock-up is seen.
        const locked = !c.offroad && vStd(c.speed) > 8 && (c.wheelLock || 0) > 0.3;   // vStd: driveTune.PACE scales speeds (vstd-invariant)
        if (locked) smokeI = Math.max(smokeI, c.wheelLock);
        if (c.isPlayer && !c.offroad) {
          const _pax = c.axEstSm || 0, _pvl = Math.abs(c.vLat || 0);
          if (c.speed > 10) smokeI = Math.max(smokeI, clamp((_pvl - 3) / 5, 0, 1));
          if (c.speed > 0.5 && c.speed < 12)
            smokeI = Math.max(smokeI, clamp((aStd(_pax) - 4.5) / 2.5, 0, 1) * clamp((12 - c.speed) / 9, 0, 1));
        }
        if (smokeI > 0.25) {
          const wd = carDraw.WHEELS[(locked ? 0 : 2) + ((Math.random() * 2) | 0)];   // one wheel per event: a front when locked, else a rear
          Particles.tyreSmoke(
            tmpMat[12] + tmpMat[0] * wd.x + tmpMat[8] * wd.z,
            tmpMat[13] + tmpMat[1] * wd.x + tmpMat[9] * wd.z + 0.10,
            tmpMat[14] + tmpMat[2] * wd.x + tmpMat[10] * wd.z,
            -tmpF[0] * (1.5 + c.speed * 0.12), -tmpF[2] * (1.5 + c.speed * 0.12),
            Math.min(smokeI, 1),
            dt * (16 + 44 * Math.min(smokeI, 1)));            // fractional rate·dt count
        }
        // Gravel/grass kickup: any off-track car at speed throws surface bits.
        if (c.offroad && c.speed > 10) {
          const wd = carDraw.WHEELS[2 + ((Math.random() * 2) | 0)];
          if (GfxQuality.feature("gravelDebris") && !motionReduced()) {
            const k = Math.floor(wrapS(cS) / track.total * track.n);
            const wheelLat = cX + (_groundMat[0] * wd.x + _groundMat[8] * wd.z) * smp2.r[0]
              + (_groundMat[2] * wd.x + _groundMat[10] * wd.z) * smp2.r[2];
            if (track.surface.gravelAt(k, wheelLat)) {
              Particles.gravel(
                _groundMat[12] + _groundMat[0] * wd.x + _groundMat[8] * wd.z,
                _groundMat[13] + _groundMat[1] * wd.x + _groundMat[9] * wd.z,
                _groundMat[14] + _groundMat[2] * wd.x + _groundMat[10] * wd.z,
                -tmpF[0] * c.speed, -tmpF[2] * c.speed, track.def.palette.runoff, dt * Math.min(28, vStd(c.speed) * 0.5));
            }
          }
          const dirt = Math.random() < 0.5;   // mix dusty-earth and grass tints
          Particles.kickup(
            tmpMat[12] + tmpMat[0] * wd.x + tmpMat[8] * wd.z,
            tmpMat[13] + tmpMat[1] * wd.x + tmpMat[9] * wd.z,
            tmpMat[14] + tmpMat[2] * wd.x + tmpMat[10] * wd.z,
            -tmpF[0] * c.speed * 0.35, -tmpF[2] * c.speed * 0.35,
            dirt ? 0.46 : 0.30, dirt ? 0.40 : 0.36, dirt ? 0.26 : 0.15,
            dt * 30);
        }
        // Rain spray: every car at speed on a wet road drags a plume, a rooster
        // tail and hanging mist (Particles.spray) — lighter on "wet" (drying
        // line) than under "rain". Strength/rate: Particles.sprayStr (vStd, so
        // the OVERALL SPEED slider cannot pin or cap it) × road wetness; only
        // the nearest sprayCars() cars to the camera on a wet sector (isWetAt) emit. The
        // particle VELOCITY stays real m/s (A16).
        const _sdx = tmpMat[12] - camEye[0], _sdz = tmpMat[14] - camEye[2];
        if (isWetAt(c) && vStd(c.speed) > 15 && Particles.sprayAdmit(_sdx * _sdx + _sdz * _sdz)) {
          const str = Particles.sprayStr(vStd(c.speed), Storm.sprayK(raceWeather), carWet(c));   // storm 1.35 / rain 1 / wet 0.6
          const sxo = (((Math.random() * 3) | 0) - 1) * 0.6;   // either rear tyre or the diffuser (centre)
          Particles.spray(
            tmpMat[12] + tmpMat[0] * sxo - tmpF[0] * 2.1,
            tmpMat[13] + 0.28,
            tmpMat[14] + tmpMat[2] * sxo - tmpF[2] * 2.1,
            -tmpF[0] * c.speed * 0.28, -tmpF[2] * c.speed * 0.28, str,
            dt * Particles.sprayRate(str));
        }
        carFx.emit(c, _groundMat, dt);   // plank sparks (js/fx/car-fx.js); the AI lock-up marks are laid above the frustum cull
      }
    }
    if (c.isPlayer && cockpitRigOnly) {
      // The rig stays on the car: its origin is the eye minus THIS mode's eye offsets.
      GameCams.cockpitViewmodelAxes(smp2.r, smp2.t, yv, camEye, tmpR, _cockU, tmpF, _cockP,
        GameCams.seatFwd(), GameCams.seatUp(), bankC ? bankC.roll : 0);
      basisMat(tmpR, _cockU, tmpF, _cockP, _cockMat);
      drawCockpitRig(c, _cockMat, fxDt, paint);
      // THE STOP'S CREW still: cockpit and helmet continue before the exterior path,
      // so without this the player's own stop drew no crew at all. Kit stands
      // on the grounded basis (not the camera-anchored viewmodel). The
      // viewmodel fronts already take stopAnim's axle slide inside drawCockpitRig.
      if (c.pitState === "box") {
        _wheelOpts.emissive = night ? 0.12 : 0;
        drawPitCrew(c, _groundMat, _wheelOpts);
      }
      continue;
    }
    const model = classModel(c);
    if (model) {
      model.draw(gfx, c, tmpMat, _groundMat, fxDt, paint, false, c.isPlayer ? resolveLivery(c.team) : factoryLivery(c.team));
      if (model.decals) queueCarDecals(c.team, model.transform(tmpMat), carDecalNum(c.team, c), false, true, model.decals);
      if (c.pitState === "box") drawPitCrew(c, _groundMat, _wheelOpts);
      continue;
    }
    // Body-only mesh + planted wheels for every procedural car. Attitude
    // (tmpMat) is chassis-only; wheels stay on _groundMat. A glb is one piece.
    const pt = carDraw.paintTeam(c);   // the team as this car is painted: a friend's sent paint, an AI's factory one (#5037)
    const sharedBody = FieldLod.on && !c.isPlayer && _lod >= 2;
    const body = carDraw.modelBuf ? null : (c.isPlayer ? playerBodyMesh(c.team, c)
      : (sharedBody ? carDraw.sharedRivalBodyMesh(FieldLod.farBody(_lodD2, fovY, c), c) : teamBodyMesh(c.team, c)));
    if (body) {
      // Distant rivals with the same silhouette and paint can share a batch; keep chassis attitude.
      gfx.draw(body, tmpMat, sharedBody ? carDraw.coOpt(paint) : carDraw.bodyOpt(body, paint));
      if (_lod < 2) queueCarDecals(pt, tmpMat, carDecalNum(c.team, c), false, c.isPlayer, c.isPlayer ? null : c.visualSetup, c.isPlayer ? null : c.visStamp);   // FieldLod: no decal past 120 m
      _wheelOpts.emissive = night ? 0.12 : 0;
      drawPlayerWheels(c, _groundMat, fxDt, _wheelOpts);
      if (c.pitState === "box") drawPitCrew(c, _groundMat, _wheelOpts);   // crew + kit, on the ground beside it
    } else {
      const wholeCarMat = c.isPlayer ? _groundMat : tmpMat;
      gfx.draw(teamMesh(c.team, c), wholeCarMat, paint);
      queueCarDecals(pt, wholeCarMat, carDecalNum(c.team, c), false, c.isPlayer, c.isPlayer ? null : c.visualSetup, c.isPlayer ? null : c.visStamp);
      // A loaded glb is one piece (no separate wheels), but the crew still
      // stands in the box — and without this a glb stop was an empty bay.
      if (c.pitState === "box") drawPitCrew(c, _groundMat, _wheelOpts);
    }
    // ACTIVE AERO: the moveable upper wing elements, FRONT and REAR, swung
    // between their Z-mode and X-mode angles by this car's live `aeroX`. The
    // 2026 car moves both wings together, so both move here — the front is the
    // one a chase camera actually sees working, the rear is the one a car behind
    // sees. Drawn for EVERY car, not just the player: a rival's wings opening
    // down the straight is the single most readable "he is going for it" cue the
    // sport has, and they are the only parts of the car that move, so faking it
    // on the HUD alone would be a lie about what the physics is doing.
    // Skipped in cockpit view (that branch `continue`s well above this) and for
    // a loaded GLB body, whose wings are somebody else's geometry.
    // MOVING only for RIVALS within FieldLod.flapsM() (80 m; 150 m with
    // apex26.fieldLod=0) — the cue is the car AHEAD opening its wings. Past it
    // the whole set is ONE static mesh at the nearer rest pose, never dropped:
    // dropping it stripped every far rival's rear wing to its main plane. The
    // player is never gated — it is the car you are looking at.
    if (!carDraw.modelBuf) {
      const fdx = tmpP[0] - camEye[0], fdy = tmpP[1] - camEye[1], fdz = tmpP[2] - camEye[2];
      const aSt = teamDecalState(pt, c.isPlayer, c.isPlayer ? null : c.visualSetup, c.isPlayer ? null : c.visStamp);
      drawAeroFlaps(pt, aSt.val, c.aeroX || 0, tmpMat, paint, aSt.aero, null,
        !c.isPlayer && fdx * fdx + fdy * fdy + fdz * fdz >= FieldLod.flapsM() ** 2);
    }
    // Rear lights (CarMesh.queueRearLights: the centre RIS light plus the 2026
    // mirrored light on each rear wing endplate). FIA strobe in the wet (~4 Hz,
    // 55% duty) and STEADY at night — a car's rear faces receive none of the
    // downward-aimed floodlight beams, so a car directly ahead at night was a
    // pitch-black void filling the windscreen; the steady red gives every rear
    // an anchor light. Brightness still tracks live ERS charge; only the
    // BRIGHTNESS does, never the on/off — see the strobe note below.
    // ON THE GRID they strobe whatever the weather: a stationary 2026 car on
    // full charge shows the "MGU-K recharging" fast flash, which is the blinking
    // in every real pre-race grid shot.
    const _ledStrobe = ((raceT * 4.4) % 1) < 0.55;
    // Once racing, the ONLY thing that flashes is the wet rain light. The
    // MGU-K pattern is a STATIONARY-car signal — the note above says so — so
    // strobing it whenever the driver deploys ERS ran it through most of a
    // racing lap, and the pre-race blinking never appeared to stop. Night dry is
    // now steady whenever it draws, which is what the comment already claimed.
    // The 2026 ERS code (CarMesh.ersLightCode) takes the light over whenever
    // it applies — a short repeating flash at full deploy, a rapid one when a
    // full battery clips the harvest — and hands back to the weather / night
    // gate the moment it does not. Not on the grid: that is the recharging
    // strobe above, and the two must not fight over one lamp.
    const ersCode = preGrid ? -1 : CarMesh.ersLightCode(c, raceT);
    if (preGrid ? gridFlash
                : ersCode >= 0 ? ersCode === 1
                : ((wet && _ledStrobe) || (!wet && night))) {
      // Rivals: 40 m like the brake rings; 150 m WET (in spray the rain light IS the car
      // ahead); 200 m on the 22 x 8 m grid or the field ahead sits dark. Player always.
      const ldx = tmpP[0] - camEye[0], ldy = tmpP[1] - camEye[1], ldz = tmpP[2] - camEye[2], lGate = preGrid ? 200 : wet ? 150 : 40;
      if (c.isPlayer || ldx * ldx + ldy * ldy + ldz * ldz < lGate * lGate) {
        // Wet, grid and ERS-code lights stay full-bright — a status light must
        // not dim with battery. Otherwise 0.45 (flat) -> 1.0 (full).
        queueRearLights(tmpMat, (wet || preGrid || ersCode === 1) ? 1.0 : (0.45 + 0.55 * clamp(c.energy || 0, 0, 1)));
      }
    }
    // TAIL-LIGHT EMIT 0: the road spill is a painted decal standing in for the
    // tail light's glow on the road. Steady (the emitted light never strobed with
    // the rain light or the ERS codes) and faded out over the last 40% of TAIL-
    // LIGHT RANGE, not cut at the 40 m lens gate above.
    if (frame.glowLights && frame.glowLights !== frame.lights) {
      const tgR = LT.tailRange != null ? LT.tailRange : 160;
      const tgx = tmpP[0] - camEye[0], tgz = tmpP[2] - camEye[2], tgd = Math.sqrt(tgx * tgx + tgz * tgz);
      const tgF = c.isPlayer ? 1 : clamp((tgR - tgd) / (tgR * 0.4), 0, 1);
      if (tgF > 0) CarMesh.drawTailGlow(_groundMat, tgF * LT.tailLightMul * (1 + clamp(c.brakeHeat || 0, 0, 1) * LT.brakeGlowMul * 1.6), track, c.s);
    }
    // 2026 amber mirror lamps: under 20 km/h or stopped — the pit lane, the grid,
    // a spin. Same 40 m rival gate as the rear lights; the player always draws.
    // Anchors come cached per team from Car3D, so this allocates nothing.
    // vStd: "crawling" is relative to the car's envelope, so the lamp threshold
    // scales with the driveTune.PACE slider like every other speed threshold here.
    if (!carDraw.modelBuf && vStd(c.speed) < 5.56) {
      const mdx = tmpP[0] - camEye[0], mdy = tmpP[1] - camEye[1], mdz = tmpP[2] - camEye[2];
      if (c.isPlayer || mdx * mdx + mdy * mdy + mdz * mdz < 40 * 40) {
        const mSt = teamDecalState(pt, c.isPlayer, c.isPlayer ? null : c.visualSetup, c.isPlayer ? null : c.visStamp);
        const cm = mSt.parts && mSt.parts._visual && mSt.parts._visual.cockpit;
        queueMirrorLights(tmpMat, Car3D.mirrorLightAnchors(Car3D.bodyStyleKey(c.team.id, carDraw.livOf(pt).bodyStyle), cm && cm.mirror));
      }
    }
    // The player's ERS strip and every car's throttle-lift after-fire (rivals
    // within 60 m, FieldLod): js/car/car-draw.js drawExhaustFx.
    carDraw.drawExhaustFx(c, tmpMat, c.isPlayer && isErsDeploying(c), FieldLod.flame(_lodD2, fovY));
  }
  carDraw.flushRings(); CarMesh.flushMirrorLights(); CarMesh.flushRearLights(); CarMesh.flushTailGlows();   // the rear lights and night tail glows queued above, one run each (TLX instances them; #14441, hunt 2 F3)
  // Flush all accumulated car decals in one decal-program block — not
  // interleaved with the lit body draws (~2 program+state flips per car).
  carDraw.flushDecals(night);
  // Flush all accumulated car shadows in one pass — shadowProg+shadowVAO+blend+
  // depthMask are set once for the whole field instead of ping-ponging with the
  // lit body program every car.
  shadowPass.flushBlobs();
  // The lesson guide uses the existing transparent ghost draw and never joins the field.
  if ((isTimeTrial() || drillMarkings) && player && (state === "race" || state === "count")) {
    const replayGhost = GhostShare.hasGuest() ? GhostShare : Ghost;
    const g = drillMarkings ? drills.guide().car() : (player.lap | 0) >= 1 ? replayGhost.at(ghostDrawTime(player)) : null;
    // Skip the ghost while it overlaps the player — at the lap start it sits on
    // your exact grid position, and in the cockpit/onboard cams its bodywork
    // fills the camera as a black box until you pull away ("starts dark, clears
    // after throttle"). Once there's real separation it draws normally.
    let gDs = Infinity;
    if (g) { const d = Math.abs(g.s - player.s); gDs = Math.min(d, track.total - d); }
    if (g && gDs > 3.0) {
      Tracks.sample(track, g.s, smp2);
      // Normalize the lerped basis — same node-rate scale-pulse fix as the cars.
      { const t = smp2.t, r = smp2.r;
        let l = Math.sqrt(t[0] * t[0] + t[1] * t[1] + t[2] * t[2]) || 1; t[0] /= l; t[1] /= l; t[2] /= l;
        l = Math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2]) || 1; r[0] /= l; r[1] /= l; r[2] /= l; }
      tmpP[0] = smp2.p[0] + smp2.r[0] * g.x;
      tmpP[1] = smp2.p[1];
      tmpP[2] = smp2.p[2] + smp2.r[2] * g.x;
      // Near-eye cull, same as AI cars: a ghost trailing a few metres behind
      // the player sits right AT the chase eye — its geometry crosses the near
      // plane and fills the frame with clipped fragments.
      const gdx = tmpP[0] - camEye[0], gdy = tmpP[1] - camEye[1], gdz = tmpP[2] - camEye[2];
      if (gdx * gdx + gdy * gdy + gdz * gdz < 3.4 * 3.4) { /* skip */ } else {
      for (let i = 0; i < 3; i++) { tmpF[i] = smp2.t[i]; tmpR[i] = smp2.r[i]; }
      tmpU[0] = tmpR[1] * tmpF[2] - tmpR[2] * tmpF[1];
      tmpU[1] = tmpR[2] * tmpF[0] - tmpR[0] * tmpF[2];
      tmpU[2] = tmpR[0] * tmpF[1] - tmpR[1] * tmpF[0];
      basisMat(tmpR, tmpU, tmpF, tmpP, tmpMat);
      // TRANSLUCENT, like every racing game's ghost. Opaque, it was a solid
      // car-sized wall: the ghost replays your best lap's position at the same
      // elapsed time, so it slides through/past you whenever your braking or
      // acceleration differs from the recorded lap — and side-on at 3-6 m its
      // carbon floor/tyres/wing filled most of the cockpit view as a black
      // slab ("black on screen when accelerating or braking" in TT). At 35%
      // alpha the track stays readable straight through it at any distance,
      // and the raised emissive keeps it reading as a bright spectre.
      gfx.draw(teamMesh(player.team, player), tmpMat, _ghostOpts);
      if (drillMarkings) {
        const guideTeam = carDraw.paintTeam(player), setup = teamDecalState(guideTeam, true);
        if (!carDraw.modelBuf) drawAeroFlaps(guideTeam, setup.val, g.aeroX, tmpMat, _ghostOpts, setup.aero);
        Particles.flare(tmpP[0], tmpP[1] + 1.5, tmpP[2], 0.30, 1, g.braking ? 0.20 : 0.76, 0.12, 0.85);
      }
      }
    }
  }

  // Rapier debris shards (render-only side-world; poses stepped in update()).
  const _glowF = FrameLights.glowFade();   // held-tier fade, not a tier-3 cut (frame-lights.js)
  if (frame.lights && !_studioRig && _glowF > 0) gfx.drawGlow(frame.glowLights || frame.lights, PostCommon.softwareGlowScale(LT.glareStr * _glowF));   // AFTER the cars: depth-tested, no depth write — before them a halo in front of a body was overwritten
  if (DebrisWorld.active()) DebrisWorld.draw();

  // Transient FX particles (tyre smoke / sparks / kickup / spray): advanced
  // with the RENDER dt and drawn into the HDR scene before present, so smoke
  // and spray tone-map with the world and the HDR spark tints feed bloom.
  // Render-path only — headless physics never touches the pool.
  // Only falling water is blocked by the tunnel. Wet tyres still throw spray
  // and the droplets already on this lens continue to run off under cover.
  const rainField = Particles.rainActive();
  const rainfall = rainField ? frame.snow || wxArc.viewRainfall() : 0;   // snow: the flake field's density
  const underCover = (rainfall > 0 || frame.rain > 0 || (frame.weatherStyle && onboard)) && wxArc.sheltered(camEye);
  if (wxArc.arc && wxArc.arc.cell && GfxQuality.feature("rainCurtains")) Particles.rainCurtain(track, wxArc, camEye, frame.fogColor);
  // fxDt like Particles.update: a held pause (tuner, photo, settings) freezes the streaks and skips the re-upload;
  // setup preview, net play and a replay scrub keep a live dt, so their rain still falls. The marshal panels + lens drops too (#11414).
  if (rainField) Particles.rainUpdate(fxDt, camEye, underCover ? 0 : rainfall, camId, rainCameraCut, frame.weatherStyle);
  startLights.update();   // the gantry's lit lamps: one-frame flares each count frame
  marshalPanels.update(fxDt);   // the posts' light panels: a held pause must not spend the 4 s green (#11414)
  Particles.update(fxDt);
  Particles.draw(!_xrEyes && _carCullPlanes ? _carCullPlanes[4] : null, frame);   // XR replays one packet for both eyes
  if (typeof VisorOptics !== "undefined") VisorOptics.tick(fxDt, onboard && !photoState.mode && !dbgCam, motionReduced());   // a parked camera (flyby editor, #16015 R3) is outside the helmet; shield optics, ungated (its own off-board exit); before Droplets reads its lightField
  Droplets.tick(fxDt, onboard && !photoState.mode && !dbgCam, underCover ? 0 : frame.rain || 0, Storm.is(raceWeather), player ? vStd(player.speed) : 0, motionReduced(), camId);   // lens/visor rain (js/fx/droplets.js)

  // Per-time cinematic grade + bloom. DRAMATIC = high contrast, deep shadows,
  // bloom ONLY on genuinely bright sources (floodlights, sun disc, neon) against
  // a darker frame — not a low-threshold wash that milks the whole image. Strong
  // teal-orange split-tone gives cinematic colour separation without brightening.
  let _grade, _bloom = 0.55, _thresh = 0.78;
  if (night) {   // render()'s one night predicate (above), so the grade cannot drift from lamp/material night
    _grade = _gradeNight;
    // Moderate bloom, HIGH threshold: only the genuinely bright HDR sources
    // (lamps, neon, lit windows >1.0) bloom into halos — the dark scene between
    // them stays dark. Dialled back from the previous heavy bloom. Neon-heavy
    // city circuits (street/modern) get LESS bloom + a higher threshold so the
    // dense neon doesn't over-glow; open circuits keep more bloom for the lamps.
    const _neonCity = track.def.theme === "street_night" || track.def.theme === "modern";
    _bloom = _neonCity ? 0.48 : 0.55;
    _thresh = 0.97;
  } else if (raceTimeOfDay === "dusk") {
    _grade = _gradeDusk;
    // Higher threshold so the low sun + lifted exposure + stronger god-rays don't
    // bloom the whole hazy horizon into a wash — only the sun/glints glow.
    _bloom = 0.52; _thresh = 0.82;
  } else if (raceTimeOfDay === "dawn") {
    _grade = _gradeDawn;
    _bloom = 0.52; _thresh = 0.82;
  } else {
    // Bright day: a punchier teal-shadow / warm-highlight split with real bloom
    // on highlights so chrome, kerbs, glass and bright sky sparkle instead of
    // reading flat. (Old str 0.15 / bloom 0.50 was the washed-out look.)
    _grade = _gradeDay;
    _bloom = 0.60; _thresh = 0.82;
  }
  // (Lamp volumetric beam/halo cones removed — they read as hazy light shafts;
  // the lamps now carry the scene through brighter point-light pools instead,
  // and dropping the per-lamp glow draw saves frame time on dense night grids.)
  // Volumetric sun shafts: dramatic at dawn/dusk (low sun), moderate by day,
  // off at night (sun below horizon). Low-sun factor drives the big boost.
  const _grSunY = frame.sunDir ? frame.sunDir[1] : -1;
  const _grLow = clamp(1 - _grSunY * 1.4, 0, 1);     // ~1 at dawn/dusk, ~0.2 at noon
  // Stronger base so the low-sun god-ray shafts at dawn/dusk are a signature
  // dramatic cue (was 0.28); still tapers to a moderate amount by noon.
  // Atmospheric haze gate for volumetric in-scatter (ground mist dominates;
  // wet + cloud add). Sun shafts catch more in haze; lamp beams only show in it.
  // GROUND MIST knob applied here as well as at the uGroundMist upload, so the
  // god-ray / lamp-beam haze response tracks the mist the player actually sees.
  // WET / CLOUD HAZE SHARE knobs (def 0.22 / 0.12) set how much wet-road spray
  // and cloud cover feed the volumetric haze the god-rays / lamp-beams scatter
  // through, alongside the ground-mist term (GROUND MIST knob scales that).
  const _hazeWet   = LT.hazeWetShare   != null ? LT.hazeWetShare   : 0.22;
  const _hazeCloud = LT.hazeCloudShare != null ? LT.hazeCloudShare : 0.12;
  const _mist = clamp((frame.groundMist || 0) * LT.mistDensity * 0.9 + (frame.wetness || 0) * _hazeWet
                      + (frame.cloud || 0) * _hazeCloud, 0, 1);
  // Gate by the sun's actual BRIGHTNESS too: at night the key is dim moonlight
  // held above the horizon for sky glow, and ungated it marched faint stripey
  // "moon rays" through the cloud gaps.
  const _sunLumGR = frame.sunColor ? Math.max(frame.sunColor[0], frame.sunColor[1], frame.sunColor[2]) : 1;
  const _sunGateGR = clamp((_sunLumGR - 0.35) / 0.45, 0, 1);
  // GOD-RAY LOW-SUN DRAMA knob (def 0.55) scales only the low-sun boost added on
  // top of the flat GOD-RAY BASE (def 0.38); SUN GOD-RAYS (LT.grMul) scales the whole thing.
  const _grLowBoost = LT.godrayLowBoost != null ? LT.godrayLowBoost : 0.55;
  const _grBase     = LT.godrayBase != null ? LT.godrayBase : 0.38;
  // FADE the horizon cutoff, don't step it: a `_grSunY > 0.02 ? … : 0` step
  // switches the pass off from 2.26x its own midday strength, so one 0.1-deg
  // notch of SUN ELEVATION deletes full shafts in a frame. Still 0 below.
  let _gr = (_grBase + _grLowBoost * _grLow) * clamp(_grSunY / 0.02, 0, 1) * (1 + 0.25 * _mist) * _sunGateGR * LT.grMul;
  // NOTE: a sun-off-screen gate (project sunDir through the view-proj, zero _gr
  // when the sun is behind the camera or outside a 1.7-NDC margin) was reverted.
  // It saved the volumetric march when facing away from the sun, but it also
  // cut the world-space light shafts that legitimately streak ACROSS the scene
  // from a sun off to the side — so god-rays "only showed when the sun was in
  // frame". The march now runs by orientation-independent strength again.
  // Night lamp volumetrics: visible light beams in the air from the lamps when
  // floodlights are on (frame.lights) and there's haze to catch them. Scales with
  // haze — subtle on a near-dry night, dramatic in fog/rain. Additive + mist-gated
  // in the shader, so it never greys out the dark night.
  // Always a subtle beam glow whenever lamps are on (clear night air still
  // scatters a little), swelling with haze/rain into full volumetric shafts —
  // and coloured per lamp, so neon-spill lights throw coloured beams.
  // Gated to dark sessions (key below ~0.45): visible lamp beams in daylight (the
  // DAYTIME LAMPS knob also sets frame.lights) would read as odd haze shafts.
  // Mobile tier sheds the beams entirely: any non-zero value keeps the whole
  // god-ray block alive every night frame (volumetric march with a per-step
  // lamp loop + 4 blur passes + a nearest-lamp re-sort) — a top GPU cost on
  // the phones that overheat/jetsam at night. Shedding it up-front beats
  // waiting for the perf governor to watch the device struggle to tier 4.
  // Same hard gate as the exhaust haze (gfx.mobileTier, at present).
  const _lampVol = (frame.lights && _sunLumGR < 0.45 && !gfx.mobileTier)
    ? clamp(LT.lampVolBase + LT.lampVolHaze * _mist, 0, LT.lampVolCap) : 0;
  // Resolve the HDR scene (bloom + tonemap + grade + vignette) to the screen.
  // SSAO grounds the scene (creases/contacts) at every time of day.
  // Contact shadows only when the KEY is bright enough to cast them (day/dusk/dawn).
  // Gate on key brightness, not sunDir.y — the night moon-key sits high (y≈0.97)
  // so an elevation test runs contact shadows all night for a black-ambient
  // scene where they're invisible (wasted work). Matches _sunGateGR above.
  const _cs = _sunLumGR > 0.35 ? clamp(0.5 * LT.contactStr, 0, 1.5) : 0;
  // Wet-road screen-space reflection of the scene: runs at ALL times of day so a
  // wet road mirrors the world — buildings/barriers/cars by day, neon + glowing
  // lamp heads at night — on top of the in-shader sky env reflection. Driven purely
  // by wetness (road-mask + Fresnel + distance-fade in the shader guard it).
  // Wet: full mirror. Dry night: a subtle sheen — clean racing tarmac still
  // reflects the lamps/neon a little at grazing angles.
  // Wet: full mirror. Dry night: lamp/neon sheen. Dry DAY: a faint floor so
  // clean tarmac still mirrors towers and sky (real asphalt is never fully
  // matte at grazing angles).
  // Dry-night floor lowered 0.16 -> 0.08: at 0.16 the mirror substitution ran at
  // ~80% of full wet strength, so a DRY night road flanked by lit towers (Baku /
  // Vegas start straight) rendered as a bright silver mirror of the buildings —
  // the single biggest "night is too bright" driver on city circuits. 0.08 keeps
  // a subtle lamp/neon sheen (fade is quadratic below 0.20) without the mirror.
  // Now the DRY NIGHT SHEEN tuner slider (LT.ssrDryNight, default 0.08).
  const _ssr = ((frame.wetness || 0) > 0.01) ? frame.wetness * LT.ssrWetMul
             : (frame.lights ? LT.ssrDryNight : LT.ssrDryDay);
  // D4 (hunt 1) / R7 (hunt 3): a dry DAY whose largest road-SSR blend weight (hunt 1: 0.204 x the knob,
  // 0.0143 at 0.07) cannot reach 1/64 skips the 24+4-step march on EVERY backend — po.reflect is the
  // one input GLX, TLX and WGX read. Keyed on the weight, so a tuner above ~0.077 brings it back;
  // dry night (neon sheen), a wet road and car-paint SSR (po.carReflect) are untouched. Every tier (#16428).
  const _ssrPo = (_ssr * 0.204 < 1 / 64 && (PerfGov.tier() >= 2 || (!frame.lights && (frame.wetness || 0) <= 0.01))) ? 0 : _ssr;
  // Perf: skip the SSAO pass (+ its two blur passes) at NIGHT. Night ambient is
  // near-black, so the AO darkening is invisible anyway — and night street grids
  // are where the frame budget is tightest. Gate on key BRIGHTNESS, not sunDir.y:
  // the night moon-key is held high (y≈0.97), so an elevation test keeps SSAO
  // (and its two blurs) running every night frame for no visible gain. Matches the
  // contact-shadow + god-ray brightness gates.
  const _ao = _sunLumGR > 0.35 ? 0.95 * LT.aoStr : 0;
  if (_grade) {
    // Read from the constant base, write to the reused output — the base str never
    // compounds frame-to-frame.
    _gradeOut.str = (_grade.str || 0) * LT.gradeStr;   // GRADE STRENGTH tuner slider
    // SHADOW / HIGHLIGHT TINT HUE knobs: rotate the split-tone colours (hueRotateTint
    // allocates only when a hue is set; otherwise share the base array, read-only).
    _gradeOut.shadow = LT.shadowHue ? hueRotateTint(_grade.shadow, LT.shadowHue) : _grade.shadow;
    _gradeOut.hi     = LT.hiHue     ? hueRotateTint(_grade.hi, LT.hiHue)         : _grade.hi;
    _grade = _gradeOut;
  }
  // SPEED BLUR (the tuner knob, or the camera tuner's MOTION BLUR if larger) ramps in above ~40% of vTop().
  const _spd = Math.max(LT.speedBlur, typeof CamComfort !== "undefined" ? CamComfort.blurAmount() : 0) * clamp((((player && player.speed) || 0) / vTop() - 0.4) / 0.5, 0, 1);
  const po = _presentOpts;
  po.photoFocus = photoLens && gfx.photoFocusAvailable?.() ? photoLens.focus : undefined;
  po.photoDof = dbgCam?.dof || null;   // Free Camera DoF sliders -> TLX photo DoF (free-cam applyKitDof, #6908)
  // Bloom joins the last MEASURED shed (lookPostShed / autoTier fallback): bloomAmt
  // 0 skips the ~9-pass bright+mip chain — the biggest post-chain saving left
  // after env/SSR/shadows. GRAPHICS: LOW sheds look post via lookPostShed (not autoTier alone).
  po.exposure = frame.exposure * LT.exposureMul;
  const weatherLens = frame.weatherStyle && !photoState.mode && !photoLens && !dbgCam && !_xrEyes && !motionReduced();
  po.weatherShoulder = weatherLens ? frame.weatherStyle.shoulder : 0;
  const autoEye = weatherLens && onboard && els.lighting.hidden && !replayBuf.isScrubbing() && state === "race" && !_skyHold && !rainCameraCut;
  po.exposure *= _atmo.eyeGain(dt, autoEye, _sunGateGR, underCover);
  po.threshold = clamp(_thresh + LT.threshOff, 0.4, 1.2) * frame.exposure; po.grade = _grade;   // exposed units (BRIGHT_FS): x the TOD exposure keeps the shipped bloom; EXPOSURE now moves it
  _look.bloom = _bloom * LT.bloomMul; _look.ssao = _ao; _look.godray = _gr; _look.contact = _cs; _look.lampVol = _lampVol; _look.flareMul = LT.flareMul;
  PostFxOpts.applyLookShed(po, _look);
  // Feature-shedding tiers (see perfGovernor): resolution scaling can't rescue
  // passes whose cost doesn't shrink with the render target, so a device still
  // slow at the scale floor sheds those instead. Tier 2 drops dry + car-paint SSR; wet roads use a reduced budget.
  // lookPostShed drops SSAO (+2 blurs) and god-ray (measured tier 4 or GRAPHICS: LOW).
  // lampVol sheds at tier 4 with its god-ray siblings: haveGR is `sunGR || lampVol > 0`, so leaving it set keeps the whole march alive past po.godray = 0.
  // contact is the SSAO half of the same trap: haveAO is `aoStr > 0 || contactStr > 0`,
  // so a tier-4 DAYTIME frame (_cs is non-zero whenever the key is bright) would
  // still run the SSAO pass and both of its blurs after po.ssao went to 0. Shedding contact shadows is what
  // tier 4 is FOR — it has already dropped bloom, god-rays and SSR by then.
  // Wet-road SSR keeps a reduced budget even at user LOW (tier 4); wet budget uses autoTier, not lookPostShed.
  // Measured overload/crash tier 4 still falls back to material sky/lamp reflections. Dry sheen still sheds at 2.
  if (_roadReflectionTransition.gfx !== gfx) {
    _roadReflectionTransition.value = NaN;
    _roadReflectionTransition.gfx = gfx;
  }
  PostCommon.roadReflection(po, frame.wetness || 0, _ssrPo, PerfGov.tier(), PerfGov.autoTier(),
    _roadReflectionTransition, performance.now(), PerfGov.tierFloor() >= 4);
  po.carReflect = PerfGov.tier() >= 2 ? 0 : undefined; po.mist = _mist;
  PostFxOpts.gate(po);   // GRAPHICS › AMBIENT OCCLUSION / GOD-RAYS: the tier-4 exit, taken by choice
  // Camera-aware wet-road SSR extent. The shader confines SSR to a screen band
  // (top cutoff + a near-field view-Z fade) tuned for the chase eye: high and
  // ~6 m back, so the whole wet road sits inside the band and the near dead-zone
  // hides behind the car. A low ONBOARD eye (cockpit/hood/tcam) sits on the car
  // and looks along the road, so that near dead-zone IS the driver's main view
  // and the road climbs above the top cutoff — half the wet surface got no
  // reflection, and the onboard speed-buzz kept nudging that band edge, reading
  // as reflective patches flickering on and off. Raise the top cutoff and pull
  // the near fade in for those cams so the reflective region covers the visible
  // road with no live edge in frame; external cams keep the shipped values.
  const _ssrLow = onboard;
  po.ssrTopUV = _ssrLow ? 0.82 : 0.62;
  po.ssrNear  = _ssrLow ? -1.0 : -2.5;
  po.speedBlur = _spd; po.tune = LT;   // the flare strength: applyLookShed above
  // Avoidable post passes at lower GRAPHICS tiers / mid autoShed (perf frame r2):
  //   bloomLevels — drop the widest bloom octaves (2 FS passes each) on MEDIUM/LOW
  //   grLite — one godray blur pair even with sun shafts (MEDIUM+); ULTRA/HIGH keep two
  {
    const _ut = PerfGov.userTier(), _as = PerfGov.autoShed();
    po.bloomLevels = (_as >= 3 || _ut >= 4) ? 2 : ((_as >= 1 || _ut >= 2) ? 3 : 0);
    po.grLite = _ut >= 2 || _as >= 1;
  }
  // EXHAUST HEAT HAZE: the marked anchor through this frame's view-proj -> {u, v, str} for the composite warp (COMPOSITE_FS uHaze*). Off on memory-limited phones.
  po.haze = haze ? haze.at(_mVP) : null;
  po.readVisorLens = !photoState.mode && !_xrEyes && typeof VisorOptics !== "undefined" ? VisorOptics.frameLens : null;
  po.visorFolded = false;
  PerfSpans.begin("present"); armBackendProbe();
  if (!XrBoot.present(gfx, _xrEyes, po)) gfx.present(po);
  PerfSpans.end("present"); if (typeof VisorOptics !== "undefined") VisorOptics.folded(po.visorFolded);
  RaceEntryProfile.afterPresent(loadingScreen, gfx, mirrorPass.preparing());
  const painted = !gfx.warming?.(); if (painted) scheduleGfxResize.owed = 0;   // a warming present paints nothing
  if (homeTrack && painted) uiExperience.didRenderTrack();
  if (painted) ceremony?.worldPresented();
  // Boot canary disarmed once the backend has presented a RUN of world frames,
  // not one. Until then the probe stays armed in storage and a load that dies
  // reverts on the next boot, which is the whole point of it.
  if (!_backendProved && ++_provedFrames >= PROVE_FRAMES) {
    _backendProved = true;
    if (_probeArmed) { _probeArmed = false; try { localStorage.removeItem("apex26.gfxBackendProbe"); } catch (_) { /* nothing was armed if storage is blocked */ } }
    rendererBoot.proved();   // clears an older crash strike — only when the PICK ran, not its GLX fallback
  }
  // Photo Studio borrows this race projection once. Track rebuilds, view changes and
  // aspect changes cannot supply the starting lens for a different view.
  photoRaceLens.visit = !vis && (state === "race" || state === "count") && !photoState.mode && !replayBuf.isScrubbing() &&
    !_xrEyes && !(gfx.warming && gfx.warming()) ? titleVisit : -1;
  if (photoRaceLens.visit !== -1) {
    photoRaceLens.aspect = gfx.aspect;
    photoRaceLens.viewport = innerWidth / innerHeight;
    photoRaceLens.mode = camMode;
    photoRaceLens.fovY = fovY;
  }
}

// ---------- HUD ----------
// HUD + minimap live in js/ui/hud.js (GameHud.create(G) below).

// ---------- main loop ----------
let physAcc = 0;                 // leftover sim time the render alpha reads
const _physBank = { cap: 5, get acc() { return physAcc; }, set acc(v) { physAcc = v; } };   // fixedStep's view of physAcc (one object, not one a frame)
// tickBody's fixed step. Render interpolates the last two poses and every rPrev* reader is render-time: only the LAST step snapshots (#9052).
function physStep(_i, last) {
  if (last) for (let i = 0; i < cars.length; i++) { const c = cars[i]; c.rPrevS = c.s; c.rPrevX = c.x; c.rPrevPx = c.px; c.rPrevPz = c.pz; c.rPrevYawVis = c.yawVis; c.rPrevHead = c.head; }
  // physAcc holds the frame's whole bank until fixedStep returns
  const due = Math.floor(physAcc / PHYS_DT + 1e-9); _audioParamStep = last; _stepOwed = (Math.min(due, _physBank.cap) - 1 - _i) * PHYS_DT + Math.max(0, physAcc - due * PHYS_DT);
  PerfSpans.begin("update"); update(PHYS_DT); PerfSpans.end("update");
}
// When the local car's pose IS, on the frame clock: the end of the last physics
// step. netPlay.tick runs BEFORE this frame's steps, so the pose it publishes is
// last frame's — stamping it `now` made every rival draw us 16–33 ms (a metre or
// more at speed) behind where we were. null = no race stepping: stamp `now`.
let _poseAt = null;
let renderAlpha = 1;             // leftover-step fraction (0..1) for render interpolation
// Adaptive-resolution governor + feature-shedding tiers + mobile crash
// sentinel live in js/perf/governor.js (PerfGov, initialised at boot with gfx).
// render() gates features on PerfGov.tier(); tickBody feeds PerfGov.tick(ms).
PerfGov.init(gfx);
RenderRate.init({ isMobile: !!GLX.isMobile });   // phones only: halve the draw rate on a 100 Hz+ rAF (js/perf/render-rate.js)
const PHYS_DT = PhysicsConsts.FIXED_DT;   // fixed physics step — js/physics/consts.js
function tick(now) {
  PerfSpans.begin("frame");
  try {
    tickBody(now); LoopHealth.clean();
    XrBoot.afterTick(tick);   // no-op while immersive-vr owns session.rAF; deduped on EXIT
  }
  catch (e) {
    // BOUNDED tolerance, policy in js/perf/loop-health.js: a transient fault
    // costs one frame and any clean frame pays the run back, because startRace
    // is async and update() can tick on a null player in the window before
    // makeCars runs — a condition that heals on the next frame. At the cap this
    // falls through to the fatal path, so a DETERMINISTIC fault still stops
    // instead of repainting the error overlay 60x/s.
    if (LoopHealth.fault(e)) { XrBoot.afterTick(tick); return; }
    // Report the REAL error once per recovery (cross-origin window.onerror shows only a bare
    // "Script error.").
    if (typeof window.__apexReportError === "function" && LoopHealth.reportFatal()) window.__apexReportError("tick", e);
    // Arm here too: a fatal render() may throw before its own present() call
    // ever reaches armBackendProbe().
    if (_backendBound && !_backendProved) armBackendProbe();
    throw e;
  }
  finally { PerfSpans.end("frame"); }
}
function tickBody(now) {
  let dt = Math.max(0, Math.min((now - lastFrame) / 1000, 1 / 4));   // clamp big gaps (tab resume) and a non-monotonic rAF stamp
  const _dtMs = now - lastFrame, owed = scheduleGfxResize.owed;
  lastFrame = now;
  const photoSample = typeof PhotoStudio !== "undefined" && PhotoStudio.sampling ? PhotoStudio.sampling() : null;
  if (photoSample && !netPlay.active()) {
    // Keep gamepad Back available while the sampled scene is frozen.
    Input.poll();
    if ((typeof PhotoStudio !== "undefined" && PhotoStudio.sampling ? PhotoStudio.sampling() : null) === photoSample && photoSample.pump) render(0); if (typeof VisualShiftCues !== "undefined") VisualShiftCues.clear();   // no hud tick (#13993)
    return;
  }
  // Adaptive resolution: only govern while actively rendering a race. RenderRate.drew(): an interval after a skipped rAF carries no draw, so it is not evidence.
  if (!paused && !raceRestarting && !mirrorPass.preparing() && !(gfx.warming && gfx.warming()) && (state === "race" || state === "count")) {
    const drew = RenderRate.drew();
    PerfGov.tick(_dtMs, drew);
    if (drew) FieldLod.updateModelBudget(_dtMs, gfx.height, PerfGov);
  }
  if (typeof GfxQuality !== "undefined") GfxQuality.setCinema(setupPreviewOn || photoState.mode || replayBuf.isScrubbing());   // CINEMA: garage / photo / replay (EXTREME only)
  PerfSpans.begin("input"); Input.poll(); BrakeCue.tick(); if (typeof DrivingCues !== "undefined") DrivingCues.tick(); PerfSpans.end("input");
  onboard.tick(dt);   // coach marks; the TV director ticks after the physics step (below)
  // Multiplayer runs BEFORE the paused gate, and the gate below lets it through,
  // because a shared world cannot be stopped by one player opening a menu: the
  // rival keeps driving whatever this screen is doing. Inert solo.
  netPlay.tick(now, _poseAt); if (gfx.warming && gfx.warming()) { Input.clearEdges(); return; }
  // Preparation renders but charges neither the countdown nor physics/governor.
  if (mirrorPass.preparing()) {
    Input.clearEdges(); render(0);
    lastFrame = Math.max(now, performance.now());
    return;
  }
  if ((paused || UiExperience.resumeHolding(dt)) && !netPlay.active()) {   // …or the solo RESUME countdown (js/ui/experience.js) still runs
    director.tick(0); if (typeof VisualShiftCues !== "undefined") VisualShiftCues.clear();   // holds its shot (a pause-menu camera still releases it); no hud tick (#13993)
    // Nothing downstream reads the pad's edge latches while we are parked here,
    // so drop them rather than let a pause-menu button-mash queue up and fire
    // in one burst on the first frame after RESUME (see Input.clearEdges). Kept through the countdown: RECOVER CAR's request waits it out.
    if (paused) {
      Input.clearEdges();
      // A guest can become solo while this pause card is already open.
      if (els.pausemenu?.hidden === false) {
        const restart = $("pm-restart");
        if (restart.disabled && !qualiNet.hasArmed()) restart.disabled = false;
      }
    }
    // LIGHTING / CAMERA / FLYBY tuner live preview: keep RENDERING (physics
    // stays paused) while any of the three panels is open so every slider
    // change shows on the held frame — a camera angle is unjudgeable on a
    // frozen picture. The flyby editor is the sharpest case: its whole job is
    // to place shots in the world, and without this gate it parked dbgCam on a
    // frame nothing was redrawing, so the screen kept showing the race the
    // player paused out of.
    // Solo photo-camera integration; online sessions update it before rendering
    // below while the shared simulation keeps running. The free camera
    // (the lighting tuner's, or the FREE CAMERA panel's) is only reachable from
    // the pause menu, and its placements publish one zero-dt frame. Resuming tears
    // it down (setPaused -> exitPhotoMode -> FreeCam.onPhotoExit), so no unpaused
    // state in which it should still be flying.
    // SETTINGS still needs selected live frames: the sky animates and SAVE SCREENSHOT
    // waits for a fresh present (headed GLX has no preserved buffer).
    if (XrBoot.comfort() || setupPreviewOn || replayBuf.isScrubbing() || ((state === "race" || state === "count") &&
        (!paused || !els.lighting.hidden || !els.camtune.hidden || !els.flyby.hidden || photoState.mode || !els.pmsettings.hidden || owed))) {
      // NO governor here: it only ever stepped the scale UP on these paused frames (each step a full
      // render-target reallocation), so the scale stays where the race left it (photo mode pins its own).
      if (photoState.mode) updatePhotoCam(Math.min(dt, 1 / 20)); replayBuf.tickScrub(dt); // dt already clamped to 1/4 s (#5030)
      const held = paused && !setupPreviewOn && !replayBuf.isScrubbing() && !photoState.mode &&
        els.lighting.hidden && els.camtune.hidden && els.flyby.hidden, settingsOnly = held && !els.pmsettings.hidden;
      // SETTINGS alone draws at 20 Hz, a full race frame each, not vsync-cheap on a phone (#5049); skipped dt is
      // carried for the sky. Tuners/photo/scrub/garage stay live.
      if (settingsOnly) RenderRate.observe(_dtMs);
      if (settingsOnly && !owed ? RenderRate.settle(dt, _dtMs, XrBoot.comfort()) : RenderRate.force(dt, _dtMs))
        render(settingsOnly ? RenderRate.dt() : held && !XrBoot.comfort() ? 0 : Math.min(RenderRate.dt(), setupPreviewOn ? 0.1 : 1 / 20));
    }
    GameAudio.feedReplayScrub(soundOn && player, replayBuf.isScrubbing(), cars, naturalGear, rpmFor, rivalAudio, isWetAt, vTop, _carVoice); return;   // instant-replay engine/rivals while scrubbing; silence on scrub exit
  }
  replayBuf.onTick(raceT, cars, state); // 30 Hz solo ring — never under netplay / scrub
  if (!frozen || raceRestarting || !inSession() || drills?.active() || els.announce.dataset.kind !== "warning") banner.tick(dt);   // a capture hold (__apex.freeze) keeps a race-control warning up, no other card (#14400)
  // Hit-stop runs at 0.15x only for the hold's remaining wall time; the rest
  // of the frame advances normally. Camera/render dt stays on the wall clock.
  let simTime = dt;
  if (feel.hitStop > 0) {
    const held = Math.min(dt, feel.hitStop);
    feel.hitStop = Math.max(0, feel.hitStop - dt);
    if (!netPlay.active()) simTime = dt - held * 0.85;
  }
  // The steering ramps are part of the control loop, so they run on the SIM's
  // clock, not the wall's — otherwise hit-stop lets the wheel travel ~6.7x
  // further per simulated second and the car leaves a crash already turned. The
  // tilt SENSOR filter is deliberately left on the wall clock (see input.js).
  Input.setTimeScale(dt > 0 ? simTime / dt : 1);
  // Fixed-step physics: advance the sim in constant 1/60 s chunks regardless of
  // the display framerate, so handling is identical on a 30 fps phone, a 120 fps
  // desktop, and a janky frame — a long frame can never enlarge the integration
  // step (which would change the slip/grip behaviour). Leftover time carries to
  // the next frame; cap the substeps so a stall can't trigger a spiral of death.
  // Only where update() advances anyone — elsewhere it returns immediately.
  if (!frozen && track && (state === "race" || state === "count" || (state === "results" && RaceCeremony.get()?.playerDrives()))) {   // track: null mid stepped switch (K1)
    PerfSpans.begin("physics");
    // fixedStep owns the bank (cap 5, keep the sub-step remainder); _physBank and physStep are module scope (#9052).
    const lit0 = lightsLit, stepped = PhysicsConsts.fixedStep(_physBank, simTime, _physBank.cap, physStep, "keep");
    PerfSpans.end("physics");
    _audioParamStep = true; _stepOwed = 0;   // any other update() caller (the __apex step hooks) sets them
    const dropped = stepped.dropped;   // whole steps past the cap; the sub-step remainder stays in physAcc
    PerfGov.recordSimulation(stepped.steps, dropped);
    if ((state === "count" || state === "race") && typeof carDraw !== "undefined") carDraw.drainDeferredCarWarm(4, state === "count");   // rear grid atlases + casters, a budget a frame under the lights or after a green that skips them (go, goRolling; #5830); no CarDraw: results-cam.test
    if (state === "count" && !feel.countHold && !netStart && !(netPlay && netPlay.awaitingStart && netPlay.awaitingStart()) && (lightsLit === lit0 || lightsLit < COUNTDOWN_S)) countT += startLights.countCredit(_dtMs / 1000, dt, dropped);   // solo lights on the wall clock, not the step cap (#1882); not in the frame lamp 5 lit
    _poseAt = now - physAcc * 1000;   // the stepped pose lags this frame by the unspent remainder
  } else _poseAt = null;
  renderAlpha = clamp(physAcc / PHYS_DT, 0, 1);   // 0..1 leftover fraction for render interp
  PerfSpans.begin("camera"); director.tick(dt); PerfSpans.end("camera");   // TV director (dbgCam only): after the step, on the pose render draws (camPoseOf)
  if (photoState.mode && paused && netPlay.active()) updatePhotoCam(Math.min(dt, 1 / 20));
  if (state === "results") { resultsCam.tick(dt); const rc = RaceCeremony.get(); if (rc) rc.tick(Math.max(0, _dtMs / 1000)); }   // wall-clock, not the clamped dt; tick caps a resumed tab at 1 s
  if (state !== "race" && state !== "count") GameAudio.feedReplayScrub(soundOn && player, state === "results" && replayBuf.isScrubbing(), cars, naturalGear, rpmFor, rivalAudio, isWetAt, vTop, _carVoice);   // results HIGHLIGHTS: engines + field per clip; orbit, NEXT, RACE AGAIN or MENU (each ends the scrub) silences once
  RenderRate.observe(_dtMs);
  if (owed && state !== "menu" && !setupPreviewOn ? RenderRate.force(dt, _dtMs) : RenderRate.gate(dt, _dtMs, XrBoot.comfort(), state === "race" && !paused)) {   // a skipped rAF hands its dt/ms to the next drawn frame
    dt = RenderRate.dt();
    PerfSpans.begin("render"); render(Math.min(dt, setupPreviewOn ? 0.1 : 1 / 20)); PerfSpans.end("render");   // garage motion keeps wall pace down to 10 fps; race camera damping stays capped
    if (state === "race" || state === "count") { PerfSpans.begin("hud"); updateHud(false, RenderRate.ms()); PerfSpans.end("hud"); }
  }
}

// ---------- car setup panel ----------
// The CAR SETUP panel UI (stat bars, tabs, options, livery creator) lives in
// js/garage/setup-sheet.js (SetupUI.create — wired after the G façade).

// ---------- UI wiring ----------
// Select-screen UI (team/track grids, preview, circuit detail modal) lives in
// js/ui/select-screen.js (Menus.create(G) — wired after the G façade).

function tickUi() { if (soundOn) GameAudio.uiTick(); }

function paintThrottleMode() {
  const mode = autoThrottleOpt ? "auto" : (throttleLatchOpt ? "latch" : "hold");
  SettingRow.paint($("pm-throttlemode"), mode);
  const note = $("pm-throttle-note");
  if (note) note.textContent = {
    hold: "HOLD: keep GAS pressed.",
    latch: "LATCH: tap GAS to accelerate; tap again to lift.",
    auto: "AUTO: steer and brake; throttle is automatic.",
  }[mode];
}

// STEERING INPUT row (js/ui/setting-row.js): note always present (never hidden) so a mode
// change cannot reflow under a finger — same rule as disabled RECALIBRATE / GEARS.
function paintSteer() {
  SettingRow.paint($("pm-steer"), steerMode);
  const note = $("pm-steer-note");
  if (!note) return;
  // Warn only for genuine deny/unavailable — not the brief pre-first-reading window.
  const device = Input.controlDevice();
  note.textContent = device === "controller" ? "Controller active. Your touch steering preference is saved."
    : device === "keyboard" ? "Keyboard active. Your touch steering preference is saved."
    : Input.gyroDenied ? "Motion access is denied on this device, so TILT cannot steer here — pick BUTTONS or TOUCH."
    : "TILT leans the phone. BUTTONS adds on-screen arrows. TOUCH drags a finger on the track.";
}

function enableTilt() {   // enableTilt.asked: it ran (startRace asks once more only when nothing did)
  // Must run inside a user gesture for the iOS permission prompt.
  enableTilt.asked = true;
  const request = Input.requestGyro(), attempt = Input.gyroRequestId();
  request.then((ok) => {
    if (steerMode !== "tilt" || attempt !== Input.gyroRequestId()) return;
    if (!ok && !Input.gyroHardDenied) enableTilt.asked = false;   // a transient rejection: the next launch may ask again
    if (ok) {
      Input.calibrate();
      // GRANTED IS NOT READING. A device with no motion sensor (a touch laptop, a
      // gyro-less tablet) fires deviceorientation with null angles, or never
      // (https://w3c.github.io/deviceorientation/): tilt stayed selected with the
      // steer at 0 and nothing said why. No reading in 1.5 s -> buttons, said.
      setTimeout(() => {
        if (steerMode !== "tilt" || attempt !== Input.gyroRequestId() || Input.gyroSeen || headlessMode) return;
        setSteerMode("buttons"); paintSteer();
        tiltSay("no motion sensor — switched to buttons");
      }, 1500);
    } else if (Input.gyroHardDenied && !headlessMode) {   // a RESOLVED refusal, never a transient rejection (no user gesture)
      // Permission denied — fall back to buttons so the player can still steer.
      // (Staying in tilt mode with no sensor data leaves steer locked at 0 and
      // the car just follows driveTune.ROAD_FOLLOW, appearing to "auto-drive" the racing line.)
      // headlessMode: specs assert pause-menu TILT chrome (#pm-calib enabled)
      // without a motion sensor — same gate as the 1.5 s no-reading fallback.
      setSteerMode("buttons");
    }
    paintSteer();
    if (ok && Input.tiltActive()) els.audiostate.textContent = "tilt steering ready";   // the title line only: not worth a card every race
    else tiltSay(Input.gyroHardDenied ? "motion access denied — switched to buttons" : Input.gyroDenied ? "tap again to allow motion access" : "");   // transient: nothing switched
  });
}
// #audiostate is a TITLE-screen line, invisible from RACE!/lobby/pause — a steering
// fallback the player did not choose must also reach the banner.
function tiltSay(msg) { els.audiostate.textContent = msg; if (msg) announce(msg.toUpperCase(), 3, "info"); }

// Install at the original UI-wiring point; callbacks read live preferences through G.
const platformSession = PlatformSession.create(G, {
  canvas, raceWakeLock, disarmProbeOnLeave: () => _disarmProbeOnLeave(),
  cancelMirrorPrep: () => mirrorPass.cancelPreparation(),
  setPaused, netStarting: garageBuild.starting, postFinishWait, skipToResults, ensureNet, settingsBack: () => settingsNav.back(), closeSettings, showTouchControls, refreshGearsBtn, paintSteer, openSettingsPage: (id) => { openSettings(); settingsNav.showDirect(id, true); },
});
platformSession.wireFirstGesture();

// UI SIZE / HUD SIZE + RESOLUTION live in js/ui/scale.js (UiScale.create(G)
// — wired after Menus). Bug-explaining comments moved with the block.

// RENDERER cycle lives in js/perf/quality-preset.js with GRAPHICS — wired at
// DOMContentLoaded so SETTINGS shows it during (and after) a deferred backend load.

// GRAPHICS presets + RENDERER cycle live in js/perf/quality-preset.js — it owns
// #pm-gfx and #pm-renderer for EVERY device, and wires the preset's tier floor
// into PerfGov.
// It self-inits at DOMContentLoaded, so there is nothing to call from here.


const { openTimeTrial, consumeGhostHash, openCareer, openCareerSlots, refreshCareerButton } = TitleFlow.create(G, {
  vt, restoreFreePlaySelection, careerUi, ensureNet,
  refreshTitle: () => {
    // Every way out of a career (#cr-back, the quit tail) repaints here: the stored seat returns before GARAGE or the DAILY reads it (#14960). Not mid-session: a pre-season test runs in "gp".
    if (careerSeat && flow !== "career" && state === "menu") { const at = trackIdx; restoreFreePlaySelection(); trackIdx = at; }
    seasonUi.refreshTitle(); titleMenu.refresh();
  },
  selectCareer: () => {
    const c = Career.data() || Career.load(); if (!c) return;
    if (Career.newerSave()) announce("UPDATE REQUIRED", 4, "info");
    season = c.season; trackIdx = Career.trackIndex();   // season: the SAME object — see endRace()
    const ti = Teams.LIST.findIndex((t) => t.id === c.team); if (ti >= 0) teamIdx = ti;   // the shared car UI shows the contract; GP preferences stay stored
    driverIdx = c.seat; careerSeat = true; clampDriverIdx();   // a hand-edited or imported save can carry any seat
    recomputePlayerMods();
  },
});
if (typeof MenuQuitTail !== "undefined" && MenuQuitTail.wire) {
  MenuQuitTail.wire({ mirrorPass, stormFx, netLobby, SeasonCal, CustomTracks, IncidentSim, DebrisWorld, ensureNet, refreshCareerButton, setFlow, tyres, set session(v) { session = v; }, get raceTyreWear() { return raceTyreWear; }, set season(v) { season = v; } });
}
$("mb-standings").onclick = () => { buildStandings(); $("standings").hidden = false; if (soundOn) GameAudio.uiSelect(); };
$("standings-close").onclick = () => { $("standings").hidden = true; };
// A refused or offline bundle says so: the tap sound already played, a silent door reads as broken.
function openDataHub(tab, options) {
  const visit = titleVisit;
  // WATCH and DATA HUB share the load. Only the latest Home door should open it.
  const activation = options ? null : ++homeDataHubActivation;
  const current = () => state === "menu" && visit === titleVisit && (activation === null || activation === homeDataHubActivation);
  return ensureDataHub({ onSlow: () => { if (current()) announce("STILL LOADING…", 4, "info"); } }).then((ok) => {
    if (!current() || (options?.isCurrent && !options.isCurrent())) return false;
    if (ok) return DataHub.open(tab, options);
    if (!options) announce(LoadingScreen.failText("COULD NOT LOAD — CHECK YOUR CONNECTION OR RELOAD"), 4, "warning");
    return false;
  });
}
$("mb-data").onclick = () => {
  // The click sound fires immediately — the bundle is one network round trip
  // on a cold tap and the button must not feel dead while it lands.
  if (soundOn) GameAudio.uiSelect();
  // A one-shot tab from the NEXT GP shortcut (js/ui/deep-link.js): the hub opens ON it, however slow the bundle.
  const door = $("mb-data"), tab = door.dataset.openTab; delete door.dataset.openTab;
  openDataHub(tab);
};
CustomTracks.create(G, { load: loadBackendScripts, door: $("mb-designer") });   // TRACK DESIGNER door (LAZY_EDITOR) + the saved-circuit registry
$("mb-help").onclick = () => { Screens.go("howtoplay"); if (soundOn) GameAudio.uiSelect(); };
// USE AS CONTROLLER (this phone): a plain navigation to the wheel page beside
// index.html — no net stack, no room; the code is typed there (or arrives by
// QR as controller.html#pad=CODE). Same door from Settings › CONTROLS.
const goPhonePad = () => { if (soundOn) GameAudio.uiSelect(); location.assign(new URL("controller.html", location.href).href); };
$("mb-phonepad").onclick = goPhonePad;
$("pm-phonepad-go").onclick = goPhonePad;
// Same sheet from the pause stack — the controls reference is most wanted
// mid-session. #howtoplay outranks #pausemenu in z-index, so CLOSE returns
// to the pause menu with nothing else to restore.
$("pm-howto").onclick = () => { Screens.go("howtoplay"); if (soundOn) GameAudio.uiSelect(); };
$("htp-close").onclick = () => {
  els.howtoplay.hidden = true; const fromRotate = document.body.classList.contains("rotate-help-open");
  document.body.classList.remove("rotate-help-open"); if (fromRotate) syncRotateBlocker(true);
};
$("rotate-controls").onclick = () => {
  setPaused(true, "rotate-help"); document.body.classList.add("rotate-help-open");
  syncRotateBlocker(false); Screens.go("howtoplay");
  const close = $("htp-close"); if (close) close.focus();
};
$("rotate-exit").onclick = () => quitToMenu(true);
PauseOpts.guardExit($("rotate-device"), $("rotate-exit"));   // asks twice, as QUIT does (#16432)
// RACE IN PORTRAIT — opt in from the blocker. The blocker stays the default: it is
// the rotation-locked recovery path (docs/PERF-FINDINGS.md 5a). SETTINGS › DISPLAY ›
// RACE IN PORTRAIT is the undo (#2157); the body class is the truth in private mode.
const portraitUi = { row: null };   // the SETTINGS row, built below
function setPortraitOk(on) {
  document.body.classList.toggle("rotate-ok", on);
  try { localStorage.setItem("apex26.portraitOk", on ? "1" : "0"); } catch (_) { /* private: this session only */ }
  if (portraitUi.row) SettingRow.paint(portraitUi.row, on ? "on" : "off");
  syncRotateBlocker(true);
}
// A race the blocker alone paused resumes; a pause the player took before rotating keeps its card (#8337).
function racePortrait() { document.body.classList.add("rotate-ok"); if (paused && rotatePauseOnly) setPaused(false, "rotate-ok"); setPortraitOk(true); }
$("rotate-race").onclick = racePortrait;
try {
  if (localStorage.getItem("apex26.portraitOk") === "1") document.body.classList.add("rotate-ok");
} catch (_) { /* no storage: it asks again */ }
{ // Built here, under FULLSCREEN (the other orientation lever), so the shell's node count stays put.
  const note = $("pm-fullscreen-note"), r = note && note.after && SettingRow.build("pm-portrait", "RACE IN PORTRAIT");   // note.after: the node VM harness's stub DOM has none
  if (r) {
    const help = document.createElement("p");
    help.className = "adv-help";
    help.textContent = "ON races with the phone upright. OFF asks you to rotate to landscape when a race starts.";
    note.after(r.row, help); portraitUi.row = r.row;
    SettingRow.wire(r.row, { values: SettingRow.labels(["off", "on"]),
      read: () => (document.body.classList.contains("rotate-ok") ? "on" : "off"), write: (v) => setPortraitOk(v === "on") });
  }
}
// Team picker: opened by the garage's TEAM & DRIVER tab (js/garage/setup-sheet.js).
// Closing without choosing leaves the current team as-is. Nothing to rebuild —
// the garage is still underneath, unchanged.
$("tp-close").onclick = () => { $("teampicker").hidden = true; };
// BACK + the tappable circuit preview. Both lookups existed in `els` but no
// handler was ever attached on this branch — the select screen's BACK button
// was simply dead (surfaced by the button-walk audit; the wiring lived on an
// unmerged branch).
els.selBack.onclick = () => {
  if (daily.isActive()) daily.stop();
  vt(() => {
    if (raceSettings.netRoom) Screens.go("vsfriend", { hide: ["select"] });
    else { Screens.go("overlay", { hide: ["select"] }); consumeGhostHash(); refreshCareerButton(); }   // a #ghost= link deferred while the picker was up lands now (bug-hunt 2 H13); the doors repaint (STANDINGS)
  });
  if (soundOn) GameAudio.uiSelect();
};
// The button wrapper carries the semantics now (focusable, labelled); the
// chip is the same door on tiny sheets where the canvas is display:none.
$("sel-map-btn").onclick = openTrackDetail;
$("sel-detail-chip").onclick = openTrackDetail;
$("track-detail-close").onclick = closeTrackDetail;
SettingsNav.onEnter((page) => {
  if (page === "display") HudElements.refreshVisibility();
  if (page === "controls" && !controllerProfileUi && typeof ControllerProfileControls !== "undefined" && Input.controllerProfile) {
    controllerProfileUi = ControllerProfileControls.create({ host: $("pm-panel-controls"), input: Input, afterReset: () => { if (keyBinds) keyBinds.render(); } });
  }
  if (page === "audio" && !raceMixUi && typeof RaceMixControls !== "undefined") raceMixUi = RaceMixControls.create(G, $("audioset"));
});
if (typeof ConditionCueControls !== "undefined") ConditionCueControls.create(store, $("pm-panel-driving"));
SettingsNav.onLeave((page) => { if (page === "audio" && raceMixUi) raceMixUi.stop(); });
// ── SETTINGS sub-menu ── separates preferences from pause actions;
// every tuning + toggle control lives on this page. Opening it hides the pause
// menu (one panel at a time); BACK (or resume) returns to it.
// Some settings only mean anything with a race on screen: HIDE HUD toggles a
// HUD that does not exist yet (and the state would carry into the next race,
// which starts with no HUD and no clue why), and all three visual tuners
// preview a scene that is not being rendered. Disabled rather than hidden —
// the same rule the mode-dependent driving controls follow, so the grid never
// reflows under a thumb mid-tap.
const settingsNav = SettingsNav.create(store, () => { if (soundOn) GameAudio.uiSelect(); });
EditorWorkspace.init();
SettingsSearch.registerRaceSettings(settingsNav, raceSettings);
const revealHudRequirement = (target) => SettingsSearch.reveal(target === "rs-tyres-sel" ? $("rs-tyres-sel") : target === "pm-hudprofile-sel" ? $("pm-hudprofile-sel") : null);
HudElements.configure({ context: () => ({ state, hasPlayer: !!player, profile: hudPrefs.hudProfile,
  timeTrial: isTimeTrial(), practice: isPractice(), session, tyreWear: !!(tyres && tyres.on()), carCount: cars.length }),
  navigate: (page, target) => { if (page === "race-settings") { const row = SettingsSearch.find("tyre wear").find(r => r.id === "tyre-wear"), opener = document.activeElement;
      if (row && raceSettings.openSettingSearch(() => { settingsNav.show("display", false); SettingsSearch.reveal(opener); }, () => { settingsNav.invalidate(); revealHudRequirement(target); }) === false) {
        const host = $("pm-panel-display"); let note = host.querySelector("[data-hud-nav-status]");
        if (!note) { note = document.createElement("p"); note.dataset.hudNavStatus = ""; note.className = "adv-help"; note.setAttribute("role", "status"); host.prepend(note); }
        note.textContent = row.unavailableReason; LiveRegion.say(row.unavailableReason, "hud"); } }
    else { settingsNav.show(page, true); revealHudRequirement(target); } },
});
photoStudio = PhotoStudio.create(G, { photoState, freeCam: photomode.freeCam, ltStore, renderFrame: () => render(0),
  raceFov: () => {
    const projected = photoRaceLens.visit === titleVisit && photoRaceLens.mode === camMode &&
      photoRaceLens.aspect === gfx.aspect && photoRaceLens.viewport === innerWidth / innerHeight;
    return projected ? photoRaceLens.fovY * 180 / Math.PI : undefined;
  },
  borrowCar: () => {
    // A fresh photo subject, never the last race's live car or seeded stream.
    const before = { cars, player }, rng = _simRngState;
    try { makeCars(); cars = player ? [player] : []; }
    catch (e) { cars = before.cars; player = before.player; throw e; }
    finally { _simRngState = rng; }
    return () => { cars = before.cars; player = before.player; };
  }, garage: {
  prepareCapture: () => setupCam.endGarageRes(), snapshot: () => setupCam.captureCamera(), restore: (v) => setupCam.restoreCamera(v), shot: (id) => setupCam.setSetupView(id),
  currentFov: () => setupCam.currentFov(),
  looks: lookRowSpecs, looked: () => { if (!$("carsetup").hidden) buildSetup(); } } });
function openExperiencePhoto(source, trigger) { return UiExperience.openPhoto(G, { source, trigger, photoStudio, setPaused,
  trackHome: state === "menu" && uiExperience && ["track", "pitlane"].includes(uiExperience.state().scene.mode), trackReady: menuWorld(),
  photoView: () => uiExperience.photoView(), onWaiting: () => AppearanceStudio.notify("Return Home to finish loading this scene, then open Photo Studio."),
  photoSubject: (m) => uiExperience.photoSubject(m), reopen: (opener) => openExperiencePhoto("home", opener), onDone: () => uiExperience.photoSubject(null) }); }
uiExperience = UiExperience.create(G, { photoState, setupCam, curtain, coach, openPhoto: openExperiencePhoto, openPractice: () => openTimeTrial(false),
  prepareTrack: scheduleFlybyTrack, trackReady: menuWorld, trackKey: () => menuKey(trackIdx), updateTrackPhoto: updatePhotoCam,
  captureTrackCamera: () => ({ eye: camEye.slice(), tgt: camTgt.slice(), fov: camFov }),
  restoreTrackCamera: (v) => { if (v) { camEye.splice(0, 3, ...v.eye); camTgt.splice(0, 3, ...v.tgt); camFov = v.fov; } },
  openWatch: () => openDataHub("race"),
  openSettingsPage: (page, fold) => { openSettings(); settingsNav.showDirect(page, true); const f = fold && $(fold); if (f) { if (f.tagName === "DETAILS") f.open = true; else if (f.parentElement.tagName === "DETAILS") f.parentElement.open = true; f.scrollIntoView({ block: "start" }); (f.tagName === "DETAILS" && f.querySelector(":scope > summary") || f).focus({ preventScroll: true }); } },
});
AppearanceStudio.attach({ previewScene: (s) => uiExperience.previewScene(s), openPhoto: (trigger) => openExperiencePhoto(state === "menu" ? "home" : "race", trigger), openDisplay: () => settingsNav.show("display", true),
  applyVisuals: (v) => { uiScale.applyUiScale(); uiScale.applyHudScale(); uiScale.applyBtnScale(); uiScale.applyBtnOpacity(); uiScale.applyPanelOpacity(); for (const k of ["hudProfile", "hudMetricsLayout", "hudMapVis", "hudGapsVis"]) hudPrefs[k] = v[k]; if (v.hudMirror) mirrorPass.setMode(v.hudMirror); paintHudDetailsSummary(); syncMetricsOverlayCompact(); },
});
function syncSettingsAvailability() {
  const inRace = state === "race"; try { if (inRace) document.body.dataset.race = "1"; else delete document.body.dataset.race; } catch (_) { /* RendererPicker's reload buttons arm a two-tap confirm while this is set */ }
  SettingRow.disable($("pm-hidehud"), !inRace);
  $("pm-lighting").disabled = !inRace;
  $("pm-camtune").disabled = !inRace;
  $("pm-flyby").disabled = !inRace;
}
function focusSettingsHub() {
  const hub = $("pm-settings-index");
  if (!hub || hub.hidden) return;
  for (const el of hub.querySelectorAll("button:not([disabled])")) {
    try { el.focus({ preventScroll: true }); return; } catch (_) { /* detached */ }
  }
}
function openSettings() {
  // AUTO is always the full set; re-read the LAYOUT note on open so "Here
  // AUTO is FULL" is written after the first HUD tick, not only at boot.
  // LAZY_AUDIO: kick ensureAudio but reveal Settings sync — awaiting the
  // ~449 KB bundle before #pmsettings unhides broke ui-scale (probe ~400ms
  // after mb-settings click). MUSIC & SOUND waits in settings-tabs.js.
  ensureAudio(); ensureGarageData(); paintHudDetailsSummary(); // pm-settings click is not a pointerdown; GARAGE ENTER & LEAVE previews the Blender rigs
  if (paused && !netPlay.active()) RenderRate.resetSettle();
  syncSettingsAvailability(); settingsNav.showCurrent();
  Screens.go("pmsettings", { hide: ["pausemenu"], hideAfter: true });
  // showModal() runs after the hidden flip; defer so hub focus beats the dialog's
  // default focus fixup (survey #3249 — not BACK).
  requestAnimationFrame(() => requestAnimationFrame(() => focusSettingsHub()));
}
let /** @type {ReturnType<typeof KeyBinds.create> | null} */ keyBinds = null;   // KeyBinds.create(G), below
function closeSettings() { settingsNav.invalidate(); if (keyBinds) keyBinds.disarmAll(); Screens.go("pmsettings", true); $("pm-settings-index").hidden = true; if (paused) Screens.go("pausemenu"); syncRotateBlocker(false); }   // index: openSettings()'s showCurrent() re-shows it unconditionally, so hiding it here is free
$("pm-settings").onclick = openSettings;
$("pm-settings-close").onclick = () => { if (settingsNav.back()) closeSettings(); };
// The same settings screen from the TITLE menu, so steering, audio and the
// tuners are reachable without starting a race first. Always opens on the
// door index. closeSettings() already only returns to the pause menu when
// actually paused, so from here it just closes back to the title.
$("mb-settings").onclick = () => { ensureAudio().then(() => { if (soundOn) GameAudio.init(); }); openSettings(); };
// STEERING and MUSIC are SettingsNav pages (js/ui/settings-tabs.js). Lighting
// and camera tuners open as their own docks from DISPLAY > ADVANCED VISUALS.
// ── LIGHTING TUNER ── opened from the settings sub-menu; that menu hides while
// it's open so the live preview is unobstructed (tick() keeps render() running
// with physics paused), and DONE returns to it. Rows are generated
// once from TUNE_DEFS; values persist via localStorage (apex26.lightTune).
// The LIGHTING TUNER panel UI lives in js/lighting/tuner-panel.js
// (TunerPanel.create(G) — wired after the G façade).

// ---------- pre-race screens ----------
// RACE SETTINGS, QUALIFYING, CUSTOM TEAM and the GARAGE wiring. Everything from
// here to the button wiring below is screen flow, not simulation. A section
// banner is the only navigation this file has; one that lies is worse than none.

// RACE SETTINGS — js/race/race-settings.js (RaceSettings.create above).

// ── qualifying ───────────────────────────────────────────────────────────────
// The sheet opens BEFORE the session with the field already simulated, so the
// player can see what they have to beat and choose whether to drive it or take
// the simulated time. `q-done` flips the foot from DRIVE/SIMULATE to TO THE GRID.
// Latched and caught like startRace, but never re-thrown: none of its callers
// await it, so a rejection reached the global error overlay with the settings
// screen already hidden and NO menu under it. The menu is where it lands.
const qualiPacedBuild = (() => { try { return new URLSearchParams(location.search).get("lab")?.split(",").includes("qualiPacedBuild"); } catch (_) { return false; } })();
function openQuali(fresh, netDone) {
  netPlay.friendRace(garageBuild.friend = false); const key = entrySettings() + "|" + !!fresh, idx = trackIdx;   // friend qualifying stays F1 through qualiNet.hasArmed()
  const valid = () => key === entrySettings() + "|" + !!fresh, paced = qualiPacedBuild && state === "menu";
  // The scenery may download first: cover it as startRaceCovered does, or the
  // screen sits blank between RACE settings and the sheet.
  if (!loadingScreen.phase()) loadingScreen.building(loadingInfo(!0));
  // Peer times clear in prepare (a NEW request only): a rival's one-shot QUALI
  // that lands during the scenery load must survive to the sheet.
  return sessionEntry.begin("quali", key, () => { qualiNet.clearPeers(); return paced ? null : ensureScenery(idx); },
    (current) => openQualiBody(fresh, netDone, () => !current() || !valid(), paced), valid,
    (e) => { if (e) Log.error("game", "openQuali failed", e); qualiSheet.close(); if (netDone) qualiNet.arm(netDone); quitToMenu(); })   // armed so the quit cancels the lobby (friendQualifying would gate every later quali save)
    .catch((e) => Log.debug("game", "openQuali rejected (handled by onFail): " + (e && e.message || e))); // menu callers fire and forget; recovery above already landed the failure
}
async function openQualiBody(fresh, netDone, stale, paced) {
  const idx = trackIdx, bundle = () => lazyBundles.need(["qualiSheet"]);
  const first = bundle(), live = () => !stale() && state === "menu" && !gfxContextLost();
  let joined;
  if (paced) {
    const p = _menuGate.prep;
    if (p?.step && p.building && !p.owner && p.want === idx && p.bkey === buildKey(idx)) {
      // Keep the selector's in-flight slices, but hold world publication behind the sheet gate (#8216).
      p.owner = live;
      p.beforeReplace = first.catch(() => false);
      joined = p.step;
    }
    clearTimeout(flybyBuildTimer); _menuGate.generation++;
  }
  let sheets = await first;
  while (!sheets && !stale() && await LoadingScreen.failed() === "retry" && !stale()) sheets = await bundle();
  if (stale()) return false;
  if (!sheets) { loadingScreen.stop(); qualiSheet.close(); if (netDone) qualiNet.arm(netDone); quitToMenu(); announce("QUALIFYING FAILED TO LOAD — RETRY", 3, "info"); return false; }
  if (paced) {
    await ensureScenery(idx);
    if (joined) await joined.catch(() => false);
    if (live() && !builtWorldFits(Tracks.LIST[idx])) await loadTrackStepped(idx, live);
    if (stale()) return false;
    if (!live() || !builtWorldFits(Tracks.LIST[idx])) throw new Error("qualifying track preparation interrupted");
  }
  session = "quali";
  // Reached from race settings this is already "menu"; reached from the results
  // screen it would still say "results". No race is running while the sheet is
  // up, so both paths say the same thing.
  setState("menu", "quali-sheet"); if (soundOn) GameAudio.startMusic(-1);
  closeRaceSheets(); els.hud.hidden = true; els.lights.hidden = true;   // from results / finished race: sheets+HUD+lights down so q-back can walk to the title
  quali.clear(); oneOff.back = null;
  qualiNet.arm(netDone);   // armed from the ARG: a caller's write lands before this line
  loadTrack(trackIdx);
  makeCars(); garageBuild.prepare();
  if (fresh) quali.simulate(0); else quali.begin(); oneOff.engine = drawEngine(quali.order(cars));
  const box = $("quali"), back = $("q-back"), rows = quali.rows(), place = qualifyingStartPosition(), start = !netDone && rows?.some((r) => r.isPlayer && r.human) ? place : null;   // not null: the player's driven lap was restored (a reload), the session is run (#14610)
  box.classList.remove("q-done"); if (start !== null) box.classList.add("q-done"); box.toggleAttribute("data-net", !!netDone);
  back.textContent = start === null ? "BACK" : "MENU"; delete back.dataset.armed;   // friend quali: BACK stays on the foot after the session, as MENU
  loadingScreen.stop(); qualiSheet.open(rows, start);
  qualiNet.refreshQualiGate();   // the gate's state is only knowable once netDone is armed
}
function closeQualiToGrid() {
  qualiSheet.close();
  session = "race";
  startRaceFromSheet();           // gridUp() reads quali.order()
}
function qualifyingStartPosition() {
  // The qualifying screen precedes the race, which can still use the saved duel setting.
  if (!gridFromQuali() || (duelSetting() && !isChampionship())) return 0;
  const full = cars, order = quali.order(cars);
  if (!order) return 0;
  if (lastOutRace()) cars = LastOut.trim(order, player);   // startRaceBody's LastOut.start field (#14175)
  try { return gridOrderFor(quali.order(cars)).indexOf(player) + 1; } finally { cars = full; }
}
/** LastOut.on as the race reads it (the quali sheet runs in session "quali"). */
function lastOutRace() { const s = session; session = "race"; try { return typeof LastOut !== "undefined" && LastOut.on(G); } finally { session = s; } }
$("q-drive").onclick = () => {
  if (soundOn) GameAudio.uiSelect();
  qualiSheet.close();
  session = "quali";
  startRaceFromSheet();           // one out-lap + one flying lap, alone
};
// FRIEND QUALIFYING WAITS FOR EVERY PLAYER'S TIME (qualiNet.waiting), and a
// SIMULATE or a lap with no valid time sent none: the other sheet read "WAITING
// FOR THEIR LAP…" forever with BACK blocked. The model's time is our time then.
function reportModelQuali() {
  const r = (quali.rows() || []).find((x) => x.driverId === player.driverId);
  if (r && r.t > 0) qualiNet.reportQuali(player.driverId, r.noTime ? Infinity : r.t);   // NO TIME crosses as a marker
}
$("q-sim").onclick = () => {
  if (soundOn) GameAudio.uiSelect();
  if (isCareer()) Career.markWeekendStarted();   // the briefs lock: the grid is known now
  // Keep the model's time for us — but a rival who has already driven theirs
  // does not lose it because we could not be bothered to drive ours.
  quali.simulate(qualiNet.driven(quali.hasDeletedLap(player, qualiNet.hasArmed()) ? Infinity : 0));   // a deleted lap is not traded for the model's
  reportModelQuali();
  $("quali").classList.add("q-done");
  qualiNet.markDone(); $("q-back").textContent = "MENU";
  qualiSheet.build(quali.rows(), qualifyingStartPosition());
  qualiNet.refreshQualiGate();
  // .q-done hides SIMULATE itself, which held focus; the next step is the grid.
  ($("q-go").disabled ? $("q-back") : $("q-go")).focus?.();
};
$("q-go").onclick = () => {
  // Guarded as well as disabled: the button is the only way out of this sheet,
  // and a stale enabled state would grid up without the rival's lap.
  if (qualiNet.waiting()) { qualiNet.refreshQualiGate(); return; }
  if (soundOn) GameAudio.uiSelect();
  // In a friend race the lobby, not this handler, builds the race: it still
  // holds the connection and has to hand it to NetPlay once the grid exists.
  const go = qualiNet.takeGoCallback();
  if (go) {
    qualiSheet.close(true);
    go();
    return;
  }
  closeQualiToGrid();
};
// BACK goes ONE step, to the race settings the weekend was staged from — which
// has its own BACK to the hub or the select screen, so the two together are a
// real back-stack rather than a shortcut that skips a screen.
//
// `session` has to come back with it. openQuali() set it to "quali", and leaving
// the sheet without undoing that would leave the flow claiming a qualifying
// session is running while the player sits in a menu.
function qGoShakeEnd(e) { e.currentTarget.classList.remove("budget-reject"); }
$("q-back").onclick = () => {
  // After the session ran (.q-done) this button is CSS-hidden and only TO THE
  // GRID shows — but Escape still routes here via data-esc-close="q-back", and
  // clear() would silently throw the classification away. With a result on
  // the sheet, leaving is TO THE GRID's job — but a SILENT dead key read as
  // broken, so point the player at the door instead of ignoring them.
  if ($("quali").classList.contains("q-done")) {
    // MENU is the second door off a finished sheet (the first is TO THE GRID). SOLO one
    // press leaves — the classification stays persisted for CONTINUE. FRIEND quali is the
    // way out of a rival who never posts: one press arms it (a stray Escape must not drop
    // a result the friend is waiting on), the second, or any press once the wait timed
    // out, leaves; quitToMenu() cancels the lobby while the gate is armed.
    if (!qualiNet.hasArmed() || qualiNet.canLeave() || $("q-back").dataset.armed) { if (soundOn) GameAudio.uiSelect(); delete $("q-back").dataset.armed; quitToMenu(); return; }
    if (qualiNet.hasArmed()) { $("q-back").dataset.armed = "1"; $("q-back").textContent = "PRESS AGAIN TO LEAVE"; }
    if (soundOn) GameAudio.uiTick();
    const go = $("q-go");
    if (go) {
      go.classList.add("budget-reject");
      go.addEventListener("animationend", qGoShakeEnd, { once: true });   // ONE reference: a re-add is a no-op (dom.spec.whatwg.org), never one listener per press
    }
    return;
  }
  if (soundOn) GameAudio.uiSelect();
  qualiSheet.close();
  quali.clear();          // nothing was run; the next visit draws its own sheet
  session = "race";
  // Rebuilt on the way back (laps/weather kept): after NEXT ROUND it still
  // held the previous circuit's lap chips and FULL value.
  qualiNet.hasArmed() ? qualiNet.resetOnBackWithAbort() : (raceSettings.buildRaceSettings(), $("race-settings").hidden = false);
};

// MY TEAM customize dialog — js/career/custom-team.js (CustomTeam.create above).

// The garage preview CAMERA — the #cs-view chips, the #cs-cam-panel disclosure,
// the held orbit/pan controls and orbit-by-drag on the canvas — is
// js/garage/setup-camera.js (SetupCamera.create above).

// The GARAGE is reachable from the title AND from the select screen's car card,
// so DONE has to go back where it came from, not unconditionally to #select.
let garageReturn = "select";
// The one way in. Everything that opens the garage goes through here so the
// return path can never be left stale — including js/career/career-ui.js, via G.openGarage.
function openGarage(from) {
  // A cold first tap (before idle warmed LAZY_GARAGE_SETUP, #13680) primes once and opens when the sheet lands; a tap
  // meanwhile only retargets that one open, and a failed load says so (the next tap retries it).
  // In a race the pit doors refuse while cold (garageWarm), so a deferred open is a menu one: it lands only if the
  // screen state still holds (never after a race started); its first tap's markOpen times the whole wait.
  const cold = !setupSheet(), at = state;
  if (cold && !lazyBundles.awaitGarageSetup(from, (f) => { if (state === at) showGarage(f); },
    () => announce("GARAGE FAILED TO LOAD — TAP TO RETRY", 3, "info"))) return;
  loadingScreen.stop(); garagePre.markOpen(from); ensureGarageData(); if (Career.inCareer()) ensureCareerBody();   // stale busy/prep plate (and the arrival's Blender tables) (z 36) must not cover #carsetup
  if (!cold) showGarage(from);
}
// The in-race garage doors (pit work, the TT box) open synchronously: cold, they warm the sheet and refuse this press.
const garageWarm = () => !!setupSheet() || (lazyBundles.ensureGarageSetup(), announce("GARAGE LOADING — TRY AGAIN", 2, "info"), false);
function showGarage(from) {
  _menuGate.garageCold = from !== "pit";   // the curtain holds the canvas under #cs-cold until this visit DRAWS (#7908); a pit stop keeps its race frame
  if (from === "menu" && soundOn) ensureAudio().then(() => GameAudio.init());
  else if (soundOn) GameAudio.uiSelect();
  garageReturn = from; $("cs-done").dataset.door = from; globalThis.TLXShaders?.memScope?.push("garage");
  $("cs-done").textContent = from === "select" ? (isTimeTrial() ? "SESSION SETUP" : "RACE SETUP") :
    from === "pit" ? (isTimeTrial() ? "RETURN TO TIME TRIAL" : "RETURN TO RACE") + ` · +${pits.workS}s FOR CHANGES` : from === "career" ? "RETURN TO CAREER" :
    from === "vsfriend" ? "RETURN TO LOBBY" : "CLOSE GARAGE";
  // Fresh camera every visit: a garage that reopened on the last angle someone
  // dragged to — nose-down, zoomed into a wheel — reads as broken rather than
  // as remembered. The turntable is the front door; the controls are there for
  // anyone who wants off it.
  // ONE reset, shared with #cs-view-reset, so the two doors to "fresh camera"
  // agree on all five fields.
  resetSetupCam();
  setSetupCamPanel(false);   // same reasoning: the front door is the turntable
  // ENTRY FRAME: endHome() hides #game for the Home→garage gap; draw in the vt
  // callback but reveal only after renderSetupPreview succeeds (not while warming).
  // Snapshot pseudos are click-through (css/tokens.css), but Chrome hit-tests <html>
  // until the new frame is captured (seconds on software GL): that path skips vt.
  const enterGarage = () => {
    openSetup(); setupCam.startHome(from);   // AFTER THE RACE (never from a pit stop): its first frame is this one
    try { gfx.invalidateSoftPresent?.(); } catch (_) { /* pre-boot */ }
    try { if (renderSetupPreview(0)) { _menuGate.garageCold = false; curtain.shown("garage", "entry"); } else if (_menuGate.garageCold) curtain.hold("garage", setupCam.refusal?.() || "entry"); } catch (_) { /* mesh/warm may still be settling */ }
  };
  const presentIsSlow = () => { try { const s = gfx.backendState && gfx.backendState(); return !!(s && (s.softwareGL || s.softAdapter)); } catch (_) { return false; } };
  if (from === "pit") { enterGarage(); setupCam.startArrival(); }
  else if (presentIsSlow()) enterGarage();
  else vt(enterGarage);
}
$("mb-garage").onclick = () => { if (isChampionship()) setFlow("gp"); session = "race"; openGarage("menu"); };   // free play: a mode backed out of left classOn() on F1 (#14592); a flow write frees the prebuilt car (Career.engage), so only a championship pays it
// ── WORK ON CAR, from inside a pit stop ────────────────────────────────────
// The GARAGE is the same screen the menu opens; what differs is the way back
// and the price. `paused` freezes physics and the clock (the loop's own gate)
// WITHOUT the pause card, because the garage is the screen here — two stacked
// menus would each own the Escape key. `setupPreviewOn`, which openSetup sets,
// already makes the renderer draw the car instead of the race, so the frozen
// world costs nothing while you are in there.
let pitWorkSpec = null;
/** What the car IS, as one comparable string: the parts sheet and the set-up.
 *  A visit that changes neither is free: only work that happened is charged. The tyres
 *  row is left out, as the crew fits the PIT STRATEGY call, never the garage's (#15387). */
function carSpecKey() {
  const team = player ? player.team : Teams.LIST[teamIdx];
  try { return JSON.stringify([{ ...getTeamParts(team.id), tyres: 0 }, SetupTune.get(team.id)]); } catch (e) { return null; }
}
function openPitWork() {
  if (state !== "race" || paused || netPlay.active() || !pits.canWork(player) || !garageWarm()) return;
  pitWorkSpec = carSpecKey();
  paused = true;
  GameAudio.stopEngine(); GameAudio.setSkid(0); GameAudio.stopRain(); radioVoice.halt();   // no pause card here, so RadioVoice's #pausemenu halt never fires (radio-voice.js halt)
  openGarage("pit");
}
/** Back to the race. Called by BOTH garage exits — there is no "cancel" here
 *  either (the garage keeps what you picked), so DONE and BACK do the same
 *  thing and only the price is conditional. */
function closePitWork() {
  leaveGarage();                       // …which is what recomputes the car's mods
  const changed = pitWorkSpec != null && carSpecKey() !== pitWorkSpec;
  pitWorkSpec = null;
  const added = changed ? pits.addWork(player) : 0;
  if (added > 0) announce("WORK DONE — +" + added + "s", 1.8, "race");
  paused = false;
  if (!netPlay.active()) holdRaceWake();   // a hidden tab under the garage may have released the screen lock; RETURN TO RACE holds it again
  lastFrame = performance.now();       // or the frozen minutes arrive as one dt
  if (soundOn) { GameAudio.setVoice(player?.team?.engine); GameAudio.startEngine(); if (wxArc.viewRainfall() > 0.01) GameAudio.startRain(); }
  // #4964: THE RACE DOES NOT CARRY THE GARAGE. Free the bay once the visit is down (next tick: release refuses while it shows).
  setTimeout(() => { if ($("carsetup").hidden && !setupPreviewOn) garagePre.release(); }, 0);
}
// Leaving the GARAGE, shared by DONE and BACK: the screen's own teardown plus
// the part maths, which both exits owe the rest of the game.
function leaveGarage() {
  globalThis.TLXShaders?.memScope?.pop("garage");
  setupCam.cancelArrival();
  // Software GL drops the plate it just raised (garageBusyPlate is GPU-only); a second !phase() test was always false (#11564 J6).
  if (garageReturn !== "pit" && !loadingScreen.phase()) loadingScreen.busy("Returning") && typeof MenuTeardown !== "undefined" && !MenuTeardown.garageBusyPlate() && loadingScreen.lowerWaitPlate();
  $("carsetup").hidden = true;
  setupPreviewOn = false; _menuGate.garageCold = false;   // a garage closed before it drew leaves no veil for the next preview (#7908)
  recomputePlayerMods();
}
/* BACK — the door DONE cannot be, because DONE goes FORWARD. From the circuit
   picker, DONE means "I have chosen a car, now set the race up" and lands on
   race settings; there was no way at all to change your mind and return to the
   picker, and no control on the screen that meant "back". So Escape could not
   be pointed at DONE either (see data-esc-close on #carsetup in index.html) —
   a back key that walks you further into a flow is worse than none.
   Selections are kept exactly as DONE keeps them: nothing here is a cancel. */
function garageBack() {
  if (soundOn) GameAudio.uiTick();
  if (garageReturn === "pit") { if (!setupCam.skipPitOut()) setupCam.startPitOut(closePitWork); return; }
  leaveGarage();
  if (garageReturn === "tt-results") {
    Screens.go("results"); ttGarageDoor(true);
    setTimeout(() => { if (!setupPreviewOn) garagePre.release(); }, 0);
  }
  else if (garageReturn === "vsfriend") { $("vsfriend").hidden = false; netLobby.roomChanged("car"); }
  else if (garageReturn === "career") careerUi.openHub();
  else if (garageReturn === "select") { buildSelect(); Screens.go("select"); }
  else {
    const finish = () => { buildSelect(); Screens.go("overlay"); loadingScreen.stop(); }   // no vt: snapshot after hiding #carsetup is a black hold
    if (typeof MenuTeardown !== "undefined" && MenuTeardown.deferUi) MenuTeardown.deferUi(finish);
    else finish();
  }
  if (garageReturn !== "menu") loadingScreen.stop();
}
$("cs-back").onclick = garageBack;
$("cs-done").onclick = () => {
  if (garageReturn === "tt-results") { garageBack(); return; }
  if (garageReturn === "pit") { if (!setupCam.skipPitOut()) setupCam.startPitOut(closePitWork); return; }
  leaveGarage();
  // Back to the waiting room, and tell the other player what you are driving —
  // a room that only synced on START would have two people spend a minute each
  // choosing a car neither can see.
  if (garageReturn === "vsfriend") { $("vsfriend").hidden = false; netLobby.roomChanged("car"); }
  else if (garageReturn === "career") careerUi.openHub();
  // Reached from the circuit picker's START, so DONE goes FORWARD to the race
  // settings, not back to a screen whose question is already answered. Race
  // settings' own BACK still returns to #select, so the circuit stays two taps
  // away if you change your mind.
  else if (garageReturn === "select") raceSettings.openRaceSettings("select");
  else {
    const finish = () => { buildSelect(); Screens.go("overlay"); loadingScreen.stop(); }   // no vt: snapshot after hiding #carsetup is a black hold
    if (typeof MenuTeardown !== "undefined" && MenuTeardown.deferUi) MenuTeardown.deferUi(finish);
    else finish();
  }
  if (garageReturn !== "menu") loadingScreen.stop();
};
$("cs-unlimited").onclick = () => {
  unlimitedBudget = !unlimitedBudget;
  store.set("unlimitedBudget", unlimitedBudget);
  buildSetup();
};
els.resMenu.onclick = () => {
  const room = els.resMenu.dataset.friend === "1";   // the label buildResults painted (NEW FRIEND ROOM), not the live peer: a guest BYE after results must not turn it into MENU
  quitToMenu();
  if (room && $("mb-vs")) $("mb-vs").click();   // the title's own VS FRIEND door: a fresh room, since the race ended this one
};
els.resNext.onclick = () => {
  resultsCam.reset(); RaceCeremony.resetLive();
  if (announcer.stop) announcer.stop();   // a read-out still waiting on the radio must not start over the hub / quali sheet
  GameModes.resultsNext(G, resultsNav);   // where NEXT goes is the mode's results hook (#9562 m3)
};
// GameModes.resultsNext's steps (js/race/session-entry.js): the career hub, the championship, a quick restart.
const resultsNav = {
  // Career never jumps straight into the next round: the weekend is one step of a
  // longer loop, and the hub is where you spend what you just earned.
  career() {
    if (Career.seasonDone() && els.results.dataset.resultsView !== "champion" && SeasonCal.leader(season) === player.driverId) return buildChampion();   // a title won: its button comes back here
    // The full return-to-menu teardown first, then the hub on top of it (the
    // title's own CAREER path). Hiding the sheet alone left state "results":
    // the hub's GARAGE drew the frozen race frame, and a race started later
    // from MAIN MENU sat on PREPARING… forever (every intro gates on "menu").
    qThen = () => { trackIdx = Career.trackIndex(); openCareer(); };   // after the quit tail's setFlow("gp")
    quitToMenu();
  },
  season() {
    if (season.round >= SeasonCal.rounds(season)) {
      // Older builders lack the marker, so keep their literal-only contract.
      if (!(els.results.dataset.resultsView === "champion" || (els.results.dataset.resultsView === undefined && els.resNext.textContent === "MAIN MENU"))) { buildChampion(); return; }
      // Second click: go to menu, reset season
      const cleared = SeasonCal.clear();
      season = cleared.ok ? null : SeasonCal.load();
      els.resultsTitle.style.color = "";
      quitToMenu();
      return;
    }
    // After a SPRINT the round has not advanced, so this re-selects the circuit
    // the weekend is already at — the Grand Prix is its second half.
    trackIdx = SeasonCal.trackIndex(season.round);
    // The round's own default weather, time of day and MIXED, through RACE SETTINGS' reset (#15212, was 14949-R10); the weather
    // session ends FIRST, or again()'s endSession puts the last round's starting weather back over it.
    const laps = raceLaps;
    wxArc.endSession(); raceSettings.stageDraft();
    raceLaps = SeasonCal.roundLaps(laps, season, Tracks.LIST[trackIdx] && Tracks.LIST[trackIdx].gpLaps);
    resultsNav.again();
  },
  again() {
    Screens.go("results", true); oneOff.back = oneOff.want; oneOff.want = null;   // RACE AGAIN wants none
    // Every championship SESSION that races qualifies first — every round, and on
    // a sprint weekend twice: SPRINT QUALIFYING, then qualifying again for the
    // Grand Prix (FIA 2026 SR B2.2.1, B2.4.1(b)); endRace dropped the sprint's
    // classification. openQuali() also clears the previous round's, which is what
    // stops this grid being last week's. Only a season with qualifying off skips
    // it — and a qualified weekend whose classification has since been dropped
    // (quitToMenu() clears it) re-qualifies instead of gridding the player P12
    // out of gridUp()'s tier fallback.
    // RACE AGAIN after a FRIEND race is a solo race: end the session first (BYE to
    // the rival, remotes handed back), or the new race runs with the old one's
    // NetPlay live — the guest adopts the PREVIOUS race's RESULT rows onto the
    // new cars (NetPlay netOrder), LAP/STRATEGY keep going to the peer for cars no longer
    // in the grid, and pause no longer stops the world (the netPlay.active() gates).
    netPlay.stop("local");   // inactive after a mid-race drop: forgets the stale reason
    // endRace ran with NetPlay still live, so endChangeable() KEPT the host's
    // weather plan — this solo race would have replayed the host's {to, dur}.
    wxArc.endSession();
    if (isChampionship() && (SeasonCal.quali(season) || (SeasonCal.quali() && !quali.results()))) openQuali();
    else if (isChampionship()) startRaceFromSheet();   // RACE AGAIN / TRY AGAIN (one-offs, trials) stay quick restarts
    else startRaceCovered();
  },
};
// VIEW CHAMPION becomes MAIN MENU under the finger, and MAIN MENU clears the season: a double tap is one press, as END SESSION (#16381).
{ let t = -1e3; const b = els.resNext; b.addEventListener("click", (e) => { if (e.isTrusted && performance.now() - t < 350 && els.results.dataset.resultsView === "champion") e.stopImmediatePropagation(); }, true); b.addEventListener("click", () => { t = performance.now(); }); }   // ahead of onclick; then after it, so a slow build of the sheet does not use the time up

function setPaused(p, why) {
  if (state !== "race" && state !== "count") return; hideCamPicker();
  if (p) { Ghost.flush(); if (typeof InputGhost !== "undefined") InputGhost.flush(); clearTimeout($("pm-calib")._t); }   // paused: the frame budget is free for the ghost write; a newer pause cancels RECALIBRATE's resume
  // THE PIT GARAGE HOLDS THE PAUSE. openPitWork freezes the race behind
  // #carsetup; a Start/P press or RESUME on a pause card stacked over it
  // (hidden tab) must not run the race UNDER the garage, where the box timer
  // expires and DONE then charges nothing. Its own DONE/BACK are the only way out.
  if (!p && garageReturn === "pit" && !$("carsetup").hidden) { Screens.go("pausemenu", true); return; }
  // …AND ON THE WAY IN. A hidden tab, an iOS call, a desktop blur or a rotate while in WORK ON CAR
  // ran the full pause: the card stacked over the garage, QUIT then left #carsetup open on the title
  // (RETURN TO RACE charged a dead race and droned the engine), RESUME + RETURN TO RACE ran the race
  // with the wake lock released (bug-hunt 3, 2026-10-10). The garage is the screen; it stays paused.
  if (p && garageReturn === "pit" && !$("carsetup").hidden) { paused = true; return; }
  if (paused && !p) Input.invalidateRemoteDrive();
  if (!paused || !p) rotatePauseOnly = !!p && why === "rotate-block";   // set on entry, so a direct `paused = false` (quit, race start) never leaves it stale
  if (paused !== !!p) Log.info("game", "Race " + (p ? "paused" : "resumed") + " why=" + (why || "button") + " state=" + state + " raceT=" + raceT.toFixed(1));
  if (paused !== !!p && typeof TouchButtonActions !== "undefined") TouchButtonActions.cancelAll();
  paused = p; GameAudio.resetReplayScrub(); replayBuf.onPause(!!p); // REPLAY overlay while paused
  if (p) drills?.guide()?.hide();
  if (!netPlay.active()) { if (p && !garageBuild.starting()) dropRaceWake(); else holdRaceWake(); UiExperience.resumeArm(G, !p && why !== "restart" && state === "race" && !realRace.isWatch()); }   // a paused screen may sleep; a networked race runs on under the card, and never holds for a resume countdown
  if (!p) {
    closeLightTuner(false); closeCamTuner(false); flybyPanel.closeFlyby(false); exitPhotoMode();
    // closeSettings disarms key/pad slots AND the wheel wizard (beginAxisCapture
    // zeroes the pad every frame while armed); hiding #pmsettings alone would
    // leave capture live after HUD OFF / RECALIBRATE / RESUME. The Escape path
    // closes the same way.
    closeSettings();
  }
  Screens.go("pausemenu", !p); $("pm-skip-results").hidden = !(p && postFinishWait()); $("pm-restart").hidden = !!p && roundDone();
  if (els.pmStandings) els.pmStandings.hidden = !(isChampionship() && SeasonCal.hasProgress(season) && season.round < SeasonCal.rounds(season));
  if (!p) closeRaceSheets();   // never leave an overlay up after resume
  if (p) { GameAudio.stopEngine(); GameAudio.setSkid(0); GameAudio.stopRain(); radioVoice.halt(); $("pm-restart").disabled = !!(netPlay.active() || qualiNet.hasArmed()); }   // rotate-block / photo hide the card in this task, so the #pausemenu observer never sees it (#988's garage was the same miss)
  // Music + rain too, as startRaceBody does: SOUND turned ON under the pause card defers
  // all of it here (js/audio/panel.js). Rain is SFX (same bus as the engine) and
  // must not hiss over a frozen race; both starts are no-ops when already playing. A fresh CarSfx: a pit stop under the card fires no late guns (#14757).
  else if (soundOn && !raceRestarting) { adoptAudio(carSfx, CarSfx.create(G)); GameAudio.setVoice(player?.team?.engine); GameAudio.startEngine(); GameAudio.startMusic(trackIdx); if (wxArc.viewRainfall() > 0.01) GameAudio.startRain(); }   // #11166: RESTART's startRaceBody owns audio
  lastFrame = performance.now(); syncRotateBlocker(false);   // the pause card yields to an active rotate blocker on EVERY entry
}
els.pausebtn.onclick = () => setPaused(true);
// SKIP TO RESULTS: the player is home and the solo field is still finishing (RaceControl.finishDelay waits for it).
function soloPlayerDone() { return state === "race" && session === "race" && !netPlay.active() && !realRace.isWatch() && player && RaceControl.isOut(player); } const roundDone = () => isChampionship() && soloPlayerDone();   // a championship round the player has finished or retired from is recorded, never run again: no RESTART (#16381)
function postFinishWait(quit) { return soloPlayerDone() && (quit || !drills?.active()?.result) && !RaceControl.finishPending(cars, raceT, lapsTarget, realRace.raceT0()); }   // a LEARN medal card up: only a quit settles (#14490)
function skipToResults(quitting, now) { if (!now && !postFinishWait(quitting)) return false; resultT = 0; replayBuf.endScrub(); G.endRace(undefined, quitting); return true; }   // RealRace's wrap; a scrub skips it
$("pm-skip-results").onclick = () => skipToResults();
addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.repeat && !paused && postFinishWait() && !/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target?.tagName)) skipToResults(); });
// Finish the run after the pit drive-in and keep the garage open until the driver asks for the lap sheet.
function endTimeTrialFromBox() {
  if (state !== "race" || !isTimeTrial() || !pits.canWork(player) || paused || netPlay.active() || !garageWarm()) return;
  paused = true; GameAudio.stopEngine(); GameAudio.setSkid(0); GameAudio.stopRain(); radioVoice.halt();
  openGarage("pit"); $("cs-done").textContent = "SKIP TO GARAGE";   // DONE/BACK/Escape skip the drive-in here, not return to the run (#6390)
  setupCam.startPitIn((to) => {
    setupCam.cancelArrival();
    G.endRace();
    Screens.go("results", true);
    garageReturn = "tt-results";
    $("cs-done").textContent = "VIEW RESULTS";
    buildSetup();
    if (to && to.results) garageBack();   // SKIP TO RESULTS (#6390): the sheet now; its GARAGE door comes back here
  });
}
// The TT sheet reached from the garage offers the way back (GARAGE, and Escape); a new TT sheet starts without it (endRace).
function ttGarageDoor(on) { $("res-garage").hidden = !on; els.results.setAttribute("data-esc-close", on ? "res-garage" : "res-menu"); }
{ const b = document.createElement("button"); b.id = "res-garage"; Object.assign(b, { type: "button", className: "bigbtn alt", hidden: true, textContent: "GARAGE" }); els.resMenu.parentNode?.insertBefore(b, els.resMenu); }   // built here: shellNodes
$("res-garage").onclick = () => { ttGarageDoor(false); Screens.go("results", true); openGarage("tt-results"); $("cs-done").textContent = "VIEW RESULTS"; };
els.workBtn.onclick = openPitWork;
{ const b = els.endSessionBtn, arm = Dom.armSlot({ ms: 4000, cls: "armed" }), now = () => performance.now();   // it cannot be undone and sits beside WORK ON CAR: two presses, and a double tap is one (#16039)
  b.onclick = (e) => { const a = arm.armed(); if (!a) arm.arm(b, "CONFIRM END", { aria: "Confirm: end session. Press again", data: { at: now() } }); else if (!e?.isTrusted || !e.detail || now() - a.at >= 350) { arm.disarm(); endTimeTrialFromBox(); } }; }

// ---- Hide-HUD (clean-screen) mode ----
// HUD: OFF (DISPLAY ▸ HUD fold) strips every overlay via a body class
// (css/overlays.css) for a cinematic view; the small #hud-restore eye is
// the only thing left and brings it all back. Session-only — reset on race start.
function setHudUserHidden(v) {
  document.body.classList.toggle("hud-hidden", !!v);
  paintHudDetailsSummary(); if (v) hideCamPicker();   // repaints the HUD row too; an OPEN picker must not survive the hide (css only display:none's it) and pop back on #hud-restore
}
// LINE COLOUR / LINE OPACITY / BRAKE CUE are js/ui/driving-line-opts.js: player
// PREFERENCES, self-contained, and three ratchet raises on this file in one day
// (docs/notes/CEILING-HISTORY.md) said they did not belong in the entry file.
// The MODE stays here — it is a property of the race, not of the player.

SettingRow.wire("pm-hidehud", {
  values: SettingRow.labels(["on", "off"]),
  read: () => (document.body.classList.contains("hud-hidden") ? "off" : "on"),
  write: (v) => {
    const willHide = v === "off";
    setHudUserHidden(willHide);
    if (willHide) setPaused(false, "hud-off");   // clean screen — drop the menu so you can actually see it
  },
});
$("hud-restore").onclick = () => setHudUserHidden(false);

// ---- player camera modes (CAM button / C key) ----
// The CAM button + picker grid + mode-cycle wiring live in js/camera/mode-switch.js
// (broadcast-only — no physics). game.js keeps `camMode`/`camCutT` as closure
// state (the render loop reads them); the module mutates them through G. The
// façade exposes setCamMode as a deferred arrow (const initialised here), and
// the update loop's `cycleCam()` closes over this const.
const { setCamMode, cycleCam, hideCamPicker, showCamPicker } = CamModes.create(G);

$("pm-resume").onclick = () => setPaused(false); $("pm-quick-doors").insertBefore(Object.assign(document.createElement("button"), { id: "pm-recover", type: "button", textContent: "RECOVER CAR", onclick: () => { setPaused(false); Input.requestRecover(); } }), $("pm-checkpoint"));   // RECOVER CAR = the R key; touch had none. Built here like REPLAY: shellNodes holds
// With a finger on GAS iOS sends these no click (#16432). END SESSION reads the press, to tell a double tap from its second press.
for (const el of [$("pm-resume"), els.workBtn]) PauseOpts.touchTap(el); PauseOpts.touchTap(els.endSessionBtn, (e) => els.endSessionBtn.onclick({ isTrusted: e.isTrusted, detail: 1 }));
$("pm-restart").onclick = () => { if (netPlay.active() || qualiNet.hasArmed()) return; if (roundDone()) return; if (netPlay.status().active) netPlay.stop("local"); Screens.go("pausemenu"); frozen = true; raceRestarting = true; setPaused(false, "restart"); const done = () => { raceRestarting = frozen = false; }; try { drills?.restart(); let p = setupTrialSession?.rerun(); if (!p) p = startRace(); p.then(done, done); } catch (e) { Log.error("game", "restart failed", e); done(); } };   // frozen: the old race must not run (or be scored at its flag) through the async start; startRaceBody lifts it on a committed start, and a start cancelled for changed settings (or failed) ends on the title via quitToMenu — the old race is not handed back, nor the title left frozen; a SYNC throw (#6544 item 2) returns no promise, so both flags drop here and the old race runs on
$("pm-quit").onclick = () => quitToMenu();
els.pmStandings && (els.pmStandings.onclick = () => { buildStandings(); $("standings").hidden = false; });

platformSession.paintBuild();

// STEERING INPUT: one row, ‹ TILT | BUTTONS | TOUCH › (was a button cycling the three).
function setSteerMode(mode) {
  if (STEER_MODES.indexOf(mode) < 0) mode = "buttons";
  steerMode = mode;
  store.set("steerMode", mode);
  Input.setSteerMode(mode);
  if (mode === "tilt") enableTilt();   // (re)request motion permission within this gesture
  paintSteer();
  // DISABLE (don't hide): hiding reflowed the settings grid mid-tap, so the
  // next tap landed on whatever button slid under the finger (worst case
  // HIDE HUD, which closes the whole menu). Same for the GEARS toggle below.
  platformSession.paintTiltCalibration();
  refreshGearsBtn();   // manual is tilt-only, so the GEARS toggle disables off-tilt
  // Only refresh touch buttons when in an active race — don't bleed controls onto
  // the title/select screen (e.g. when gyro denial auto-switches to buttons mode).
  if (state === "race" || state === "count") showTouchControls(true);
}
SettingRow.wire("pm-steer", { values: SettingRow.labels(STEER_MODES), read: () => steerMode,
  write: (v) => { if (STEER_MODES.indexOf(v) >= 0) setSteerMode(v); } });
// HOLD / LATCH / AUTO — the middle rung XAG 107 names; js/input/input.js owns it.
SettingRow.wire("pm-throttlemode", { values: SettingRow.labels(["hold", "latch", "auto"]),
  read: () => (autoThrottleOpt ? "auto" : (throttleLatchOpt ? "latch" : "hold")),
  write: (v) => {
    autoThrottleOpt = v === "auto";
    throttleLatchOpt = v === "latch";
    store.set("autoThrottle", autoThrottleOpt);
    store.set("throttleLatch", throttleLatchOpt);
    Input.setThrottleLatch(throttleLatchOpt);
    paintThrottleMode();
    refreshGearsBtn();
    if (state === "race" || state === "count") showTouchControls(true);
  } });
paintThrottleMode();
SettingRow.wire("pm-mirror", { values: SettingRow.labels(["off", "on"]),
  read: () => (mirrorControls ? "on" : "off"),
  write: (v) => { mirrorControls = v === "on"; store.set("mirrorControls", mirrorControls); applyMirrorControls(); } });
platformSession.wireInstall();
applyMirrorControls();
platformSession.wirePhone();
keyBinds = KeyBinds.create(G);   // the KEYBOARD rows: rebindable driving keys (js/ui/key-binds.js)
window.addEventListener("apexcontrollerprofilechange", () => { if (keyBinds) keyBinds.render(); });
SettingsExport.create(G);   // SETTINGS FILE: download preferences as JSON (js/ui/settings-export.js)

// Steering-tuning sliders, presets + macro levels live in
// js/input/steer-tuning.js (SteerTuning.create(G) — wired after the G façade).

// GEARS toggle: usable when thumbs are free (tilt or desktop keyboard).
// Disabled — not hidden — on BUTTONS/TOUCH (see the pm-calib note in setSteerMode).
function refreshGearsBtn() {
  SettingRow.disable($("pm-gears"), Input.touchDrivingControls() && steerMode !== "tilt");
  SettingRow.paint($("pm-gears"), manualMode ? "manual" : "auto");
}
SettingRow.wire("pm-gears", { values: SettingRow.labels(["auto", "manual"]), read: () => (manualMode ? "manual" : "auto"), write: (v) => {
  manualMode = v === "manual";
  store.set("manual", manualMode);
  refreshGearsBtn();
  if (player && !gearsManual()) player.gear = player.tyreBaseMods?.drive?.gear(player.speed, vTop()) ?? naturalGear(player.speed);
  showTouchControls(true);
} });
// HUD fold setting rows. Each write repaints the whole fold through
// paintHudDetailsSummary, so the summary and the chips can never disagree.
// The chips write through the hudPrefs owner: one path for chip, agent (G.hudPrefs) and settings import.
for (const [id, key] of [["pm-hudprofile", "hudProfile"], ["pm-hudmetrics", "hudMetricsLayout"], ["pm-hudmap", "hudMapVis"], ["pm-hudgaps", "hudGapsVis"]]) {
  SettingRow.wire(id, { values: SettingRow.labels(hudPrefs.choices(key)), read: () => hudPrefs[key], write: (v) => { hudPrefs.pick(key, v); } });
}
SettingRow.wire("pm-rivalenergy", { values: SettingRow.labels(["off", "coarse", "exact"]), read: () => rivalEnergyIntel, write: (v) => {
  rivalEnergyIntel = typeof HudRelEnergy !== "undefined" ? HudRelEnergy.cleanMode(v) : (v === "off" || v === "exact" ? v : "coarse");
  store.set("rivalEnergyIntel", rivalEnergyIntel);
  paintHudDetailsSummary();
  updateHud(true);
} });
SettingRow.wire("pm-hudmirror", { values: SettingRow.labels(MirrorPass.MODES), read: () => mirrorPass.mode(), write: (v) => {
  if (MirrorPass.MODES.indexOf(v) < 0) return;
  mirrorPass.setMode(v);
  paintHudDetailsSummary();
  updateHud(true);
} });

// ACTIVE AERO: MANUAL / AUTO. Same shape as GEARS and for the same reason —
// both answer "how much of the car do you operate yourself?". Takes effect
// immediately, so a player who flips it mid-race sees it on the next zone; the
// HUD's AERO button greys out under AUTO (see hud.js hToggle "dead").
// Also re-lays the dock, because AUTO REMOVES the AERO button rather than
// greying it and the survivors have to close ranks. Without this the change
// only appeared at the next steering-mode switch — i.e. it looked broken
// exactly when a player flipped the setting to see what it did.
function refreshAeroBtn() {
  SettingRow.paint($("pm-aero"), raceAeroMode === "auto" ? "auto" : "manual");
  if (state === "race" || state === "count") showTouchControls(true);
}
SettingRow.wire("pm-aero", { values: SettingRow.labels(["manual", "auto"]), read: () => (raceAeroMode === "auto" ? "auto" : "manual"), write: (v) => {
  raceAeroMode = v === "auto" ? "auto" : "manual";
  store.set("aeroMode", raceAeroMode);
  refreshAeroBtn();
  // Dropping out of AUTO must not leave the wing latched open — the switch is
  // the player's again from this instant.
  if (raceAeroMode !== "auto" && player) player.xOn = false;
  if (soundOn) GameAudio.uiTick();
} });
refreshAeroBtn();
// A HIDDEN OR CLOSING TAB IS NOT A CRASH, and the boot canary must not read
// one as a backend failure — the same rule PerfGov's sentinel encodes below.
// Holding the arm across PROVE_FRAMES widened the window from one frame to
// ~5 s, so a player who quits or navigates away inside that window would
// leave an armed probe and be silently reverted to WebGL2 on their next
// boot — a false positive the one-frame version never had. Disarming here
// leaves armed exactly the case the canary is for: a foreground, visible,
// actively-presenting tab that died. pagehide covers the clean exit that
// visibilitychange does not always precede.
function _disarmProbeOnLeave() {
  if (!_probeArmed) return;
  _probeArmed = false;
  try { localStorage.removeItem("apex26.gfxBackendProbe"); } catch (_) { /* blocked storage: nothing was armed */ }
}
platformSession.wireLifecycle();

// ---------- boot ----------
// (A `window.__APEX` bridge lived here, gated on a `window.__APEX_DEBUG` flag
// that nothing in js/, tests/, tools/ or index.html has ever set. The harness
// it was written for is window.__apex, in js/agent/apex.js.)

customTeam.init();
raceSettings.wireButtons();
customTeam.syncCustomTeam();   // inject "MY TEAM" so saved selections and chips resolve
// LEGACY CODE-KEYED POINTS -> STABLE DRIVER IDS, here and not in SeasonCal.load
// (which runs at eval, before MY TEAM is in Teams.LIST, so "YOU" matched no
// roster entry). 6091fb859 dropped this call with the move to SeasonCal.load,
// whose comment still promised it; from then on an old save's points stayed
// under the display code and a custom-code edit split the player in two.
// Not over a season load() refused to write back (lossy: a circuit this build
// does not know) — saving it here erased that circuit, or blanked a finished season.
if (season && store.get("season", null)) { season = GameStore.migrateSeasonPoints(season); if (!SeasonCal.lastLoadLossy()) SeasonCal.save(season, { migration: true }); }
teamIdx = idxOr(teamIdx, Teams.LIST.length, 2);
clampDriverIdx();
// Clamp a legacy positional selection before migrating it to stable identity.
trackIdx = idxOr(trackIdx, Tracks.LIST.length, 0);
// Stable ID is authoritative; keep the legacy index for an older cached build.
if (Tracks.LIST[trackIdx]) {
  store.set("trackId", Tracks.LIST[trackIdx].id); store.set("track", trackIdx);
}
const loadBootCareer = () => { Career.persistMigrations(); clampDriverIdx(); refreshCareerButton(); };
if (store.careerWriter && store.careerWriter.ready) store.careerWriter.ready.then(loadBootCareer);
else loadBootCareer();
platformSession.initInput({ steerMode, throttleLatchOpt });
// No DataHub.init here: js/data is LAZY_DATA, so ensureDataHub() (awaited by
// the DATA button) initialises it.
paintSteer();
paintHudDetailsSummary();
syncMetricsOverlayCompact();
platformSession.paintTiltCalibration();
refreshGearsBtn();
audioPanel.init();
// THE BOOT BUILDS NO WORLD. This was a synchronous Tracks.build() inside
// DOMContentLoaded (938–3284 ms), then a deferred title flyby. Nothing on the menu
// needs one: the picker draws from Tracks.LIST + the committed stills, startRace()/
// openQuali() build the real track, RACE SETTINGS schedules the one menu flyby
// (openRaceSettings), and __apex forces a build on first use (lazyTrackEnsure).
// One rAF per resize burst. A real size change clears the canvas: `owed` repaints a paused or settled frame once (#15544).
function scheduleGfxResize() { scheduleGfxResize._raf ||= requestAnimationFrame(() => { scheduleGfxResize._raf = 0; gfx.resize(); scheduleGfxResize.owed = 1; }); } window.addEventListener("resize", scheduleGfxResize);
lastFrame = performance.now();
XrBoot.bind({ gfx, tickBody, windowTick: tick, getCamMode: () => camMode,
  setCamMode: (i, opts) => { if (typeof setCamMode === "function") setCamMode(i, opts); },
  pause: (why) => { if (!garageBuild.online()) setPaused(true, why); } });   // headset menu / session end: the document stays visible, so no visibilitychange pause
XrBoot.mountUi();
XrBoot.afterTick(tick);

// --- debug / test hook (no effect unless explicitly called) ---
// Lets a test harness stage the camera anywhere on the track without having to
// drive there in real time (the software renderer used for screenshots is far
// too slow to reach distant corners). Examples, from page.evaluate:
//   __apex.park(0.25)              -> jump to 25% of the lap, field cleared, still
//   __apex.jump(0.5, 60, 2)        -> 50% of lap, 60 m/s, 2 m right of centre
// The __apex dev/test API lives in js/agent/apex.js (ApexApi.create(G)).
// Injected only when wantAgentSurface() — Pages players never download it.
// game.js eval-assigns window.__apex (the one-global the registry pins on this
// file) and bootAgentSurface fills it after the lazy inject. ApexApi itself is
// a call-time read: an eval-time ApexApi.create is a ReferenceError on the
// player path and a FULL toposort miss in scan-globals.
window.__apex = null;
await bootAgentSurface();
// SETTINGS > DISPLAY > METRICS reads CAR and PHYS entirely through __apex, so
// on a Pages build — where wantAgentSurface() is false by design — those two
// pages painted "—" in every row for the only audience the panel exists for.
// Hand the overlay the loader rather than widening the gate: nothing is
// fetched until a player actually switches METRICS on.
if (typeof GameMetrics !== "undefined" && GameMetrics.setTelemetryLoader)
  GameMetrics.setTelemetryLoader(loadAgentSurface);
// The FLYBY SHOT EDITOR has exactly the same problem for exactly the same
// reason: it previews every edit through __apex.flybyCam, which is null on a
// Pages build until something asks. Same remedy — hand it the loader, and it
// fetches only when a player actually opens the panel.
if (flybyPanel && flybyPanel.setApiLoader) flybyPanel.setApiLoader(loadAgentSurface);

lazyBundles.raceAssets();
// First pointerdown also kicks LAZY_AUDIO so a later SOUND click still has a
// chance to unlock AudioContext on the same gesture chain (iOS).
// ...and the first KEY: platform-session's firstGesture (init + startMusic) takes a
// keydown too, but on the stub — with nothing pulling the bundle, restoreOnEngine's
// replay never ran and a keyboard-first title stayed silent. Escape is no activation.
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => { ensureAudio(); }, { once: true, capture: true });   // pointerup/touchend/click (activation-triggering for touch): lazy-bundles armAudioGesture
  const keyKick = (e) => { if (e && e.key === "Escape") return; window.removeEventListener("keydown", keyKick, true); ensureAudio(); };
  window.addEventListener("keydown", keyKick, true);
}

// Lobby buttons + the #vs= invite-link handler. Last, so every element it
// binds to exists and the G facade is fully built. This is the STUB's no-op
// now — there is nothing to bind until js/net lands, and ensureNet() calls the
// real wire() the moment it does. Kept as a call so the boot sequence still
// reads the same and re-eagering the lobby needs no edit here.
netLobby.wire();
requestAnimationFrame(() => requestAnimationFrame(() => { if (!els.overlay.hidden) bootMark("title:shown"); }));   // the boot's last statement: the first title frame has painted
// A #vs= invite link is the one way into multiplayer that is NOT a button
// press, so it has to pull the bundle itself — the stub's wire() cannot see it.
if (typeof location !== "undefined" && /[#&]vs=/.test(location.hash)) ensureNet();
// ...and a link pasted into a tab that is ALREADY running only fires
// hashchange. The lobby's own listener exists once the bundle is up; until
// then this is the only thing awake to pull it (wire() re-reads the fragment).
if (typeof window !== "undefined") window.addEventListener("hashchange", () => { if (/[#&]vs=/.test(location.hash)) ensureNet(); }); if (typeof SurveyHud !== "undefined") SurveyHud.boot({ $, els, document, loadingScreen, canvas });

})();
