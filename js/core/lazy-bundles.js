/* Apex 26 — LazyBundles: extracted runtime orchestration.
   Contract: docs/ARCHITECTURE.md. */
const LazyBundles = (function () {
"use strict";
function create(deps) {
const { els, loadBackendScripts: loadScriptsRaw } = deps;
// idle() is read-only: no bundle load in flight, and no idle prefetch still queued.
// hold() covers a promise that yields between files, so that gap is not "idle".
let loadsInFlight = 0, idleQueued = 0;
function hold(p) {
  if (!p || typeof p.then !== "function") return p;
  loadsInFlight++;
  const end = () => { loadsInFlight--; };
  p.then(end, end);
  return p;
}
function idle() { return loadsInFlight === 0 && idleQueued === 0; }
const loadScripts = (...a) => hold(Promise.resolve(loadScriptsRaw(...a)));
const ctxOrNull = () => {
  try { return typeof deps.getContext === "function" ? deps.getContext() : null; }
  catch (_) { return null; }
};
// LAZY_AGENT. Not SW-optional (V8 full-compiles install puts). Players on
// github.io skip this; tests and localhost inject.
// LAZY_RACE — lighting presets, fetched at idle and again at a race start if that failed,
// and the garage's Blender tables (js/garage/garage-data.js), each loaded by its own ensure.
const isGarageData = (f) => /^js\/garage\/|^js\/data\/garage-/.test(f);   // incl. the optional authored entrance motion
const RACE_FILES = ApexRoster.LAZY_RACE.filter((f) => !isGarageData(f));
const GARAGE_FILES = ApexRoster.LAZY_RACE.filter(isGarageData);
// LAZY_RACE_SESSION — pit / radio / coach / reliability (~380 KB). Title boots
// the stub; startRace awaits ensureRaceSession(); idle also prefetches so RACE!
// does not pay the whole fetch on the critical path.
let raceSessionLoad = null;
// Every module of the group has its own stub (session-stub.js, all `_stub:true`),
// so "this file landed" is "its global is no longer the stub". Probing ONE global
// (PitLane) called a group whose later file failed complete: the retry saw the
// real PitLane, loaded nothing, and the race ran on stub engineer / radio.
// Files that evaluated for real, kept across a failed attempt (the BUNDLES `loaded`
// idiom): a retry loads only the rest. The hook runs once, on the transition to complete.
let raceSessionHooked = false;
function raceSessionReady() {
  return rs.files.every((f) => rs.loaded.has(f));
}
// #4274 item 15: one preload for the wave, then one eval per task in edge order (it was one burst of evals).
// One preload for a serial wave (#7415: audio too): a hint, the injects still fetch.
function preloadWave(pending) {
  if (pending.length > 1) try { ScriptLoader.preload(pending); } catch (_) { /* no loader in a VM rig */ }
}
async function loadRaceSessionSerial(opts) {
  opts = { ...opts, generationScope: {} };   // #7415: one worker check per RUN, not per file
  const files = rs.files;
  const preds = new Map(files.map((f) => [f, []]));
  for (const [a, b] of rs.edges) if (preds.has(a) && preds.has(b)) preds.get(b).push(a);
  const pending = files.filter((f) => !rs.loaded.has(f));
  preloadWave(pending);
  let first = true;
  while (pending.length) {
    const i = pending.findIndex((f) => preds.get(f).every((p) => rs.loaded.has(p) || !pending.includes(p)));
    if (i < 0) return loadBackendScripts(pending, rs.edges, opts);   // a cycle: the bulk loader decides
    const src = pending.splice(i, 1)[0];
    if (!first) await audioYieldToMain("task");
    first = false;
    if (typeof Log !== "undefined" && Log.info) Log.info("race", "race-session loads " + src);   // #13643: a wedged load names its file
    if (!(await loadBackendScripts([src], rs.edges, opts))) return false;
  }
  return true;
}
function bindRaceOptics() {
  const ctx = ctxOrNull();
  if (ctx && typeof VisorOptics !== "undefined") VisorOptics.bind(ctx);
}
// SLOW CONNECTION (#2625, #10319)
const SLOW = { onSlow: () => typeof LoadingScreen != "undefined" && LoadingScreen.slowNotice() };   // opts the loader only reads
function ensureRaceSession() {
  if (raceSessionLoad) return raceSessionLoad;
  if (!rs.files.length) return Promise.resolve(false);
  // Real before THIS loader ran anything (an eager shell / a spec that evaluated
  // the group itself): nothing to fetch and nobody to notify.
  if (!rs.loaded.size && rs.files.every((f) => !rs.ready[f] || rs.ready[f]())) {
    bindRaceOptics();
    raceSessionLoad = Promise.resolve(true);
    return raceSessionLoad;
  }
  raceSessionLoad = hold(loadRaceSessionSerial({
    strict: true, loaded: rs.loaded, ...SLOW,
    ready: (src) => !rs.ready[src] || rs.ready[src](),
  }).then((ok) => {
    if (!ok || !raceSessionReady()) {
      Log.warn("race", "the race-session bundle did not load");
      raceSessionLoad = null;
      return false;
    }
    if (!raceSessionHooked) {
      // The hook is app code (it rebuilds the session modules' instances): a throw
      // here would latch a REJECTED memo and RACE! would fail until reload. Count
      // it as fired only once it returns, so the next call retries it.
      try {
        bindRaceOptics();
        if (typeof deps.onRaceSessionReady === "function") deps.onRaceSessionReady();
        raceSessionHooked = true;
      } catch (e) {
        Log.error("race", "the race-session ready hook threw: " + (e && e.message));
        raceSessionLoad = null;
        return false;
      }
    }
    return true;
  }).catch((e) => {   // a rejected loader (prepareLazyLoad threw) must not latch or escape unhandled (#7599)
    Log.warn("race", "the race-session load rejected: " + (e && e.message));
    raceSessionLoad = null;
    return false;
  }));
  return raceSessionLoad;
}
// BUNDLES (#7492 P7): one descriptor per roster group. `key` is the roster list (`_EDGES` beside it), `ready` maps
// every file to its global, `after` runs once on landing. A failed load warns, clears the memo; the next call retries.
// `loaded` keeps evaluated consts across a failed attempt: reinjecting one throws "already declared".
const bundle = (key, log, what, ready, after) => ({ key, log, what, ready, after, files: ApexRoster[key] || [], loaded: new Set(), load: null });
const row = (key, edges, ready) => ({ key, files: ApexRoster[key] || [], edges: ApexRoster[edges] || [], loaded: new Set(), ready: ready || {} });
const BUNDLES = {
  // LAZY_CAREER — no boot stub: every consumer is typeof-guarded or reached through Career.era(). Kicked at idle and
  // at the career door, awaited at a career race entry; on landing Career.applyRegs() runs again (engage() may be first).
  career: bundle("LAZY_CAREER", "game", "the career bundle", {
    "js/career/regulations.js": () => typeof Regulations !== "undefined",
    "js/career/ai-dev.js": () => typeof CareerAiDev !== "undefined",
    "js/career/experience.js": () => typeof CareerExperience !== "undefined",
    "js/career/career-objectives.js": () => typeof CareerObjectives !== "undefined",
    "js/career/licence.js": () => typeof DriverLicence !== "undefined",
  }, () => {   // mirrors career.js engage()
    if (typeof Career === "undefined" || !Career.inCareer || !Career.inCareer() || !Career.applyRegs) return;
    if (Career.applyRegs() && Career.save) Career.save({ migration: true });
  }),
  // REAL RACE (#4978 row 6): the Data Hub's JUMP IN / WATCH / HIGHLIGHTS engine. game.js holds the FULL RealRace stub;
  // the first call after this lands creates RealRaceBody once. The hub awaits it; the agent surface loads it for specs.
  realRace: bundle("LAZY_REAL_RACE", "data", "real-race bundle", {
    "js/race/tv-graphics.js": () => typeof TvGraphics !== "undefined",
    "js/race/replay-broadcast.js": () => typeof ReplayBroadcast !== "undefined",
    "js/ui/watch-transport.js": () => typeof WatchTransport !== "undefined",
    "js/race/real-replay.js": () => typeof RealReplay !== "undefined",
    "js/race/real-race-pace.js": () => typeof RealRacePace !== "undefined",
    "js/race/real-race.js": () => typeof RealRaceBody !== "undefined",
    "js/race/real-weekend.js": () => typeof RealWeekend !== "undefined",
  }),
  // DEBRIS (LAZY_DEBRIS, #8255): DebrisWorld's pools. DebrisWorld._load ensures it beside the Rapier import; a miss
  // fails that load, so debris stays off (retryable like a Rapier failure).
  // GARAGE SETUP (LAZY_GARAGE_SETUP, #13680): SetupUI + the livery design editor, ~95 KB off the title's parse wall.
  // game.js creates SetupUI on first need; ensureGarageData (idle, garage door, SETTINGS, RACE!) and the agent
  // surface warm it, and openGarage awaits it on a cold first tap.
  garageSetup: bundle("LAZY_GARAGE_SETUP", "game", "the garage setup sheet", {
    "js/garage/setup-trials.js": () => !!SetupTrials,
    "js/garage/setup-experiments.js": () => !!SetupExperiments,
    "js/garage/livery-design-editor.js": () => !!GarageLiveryDesignEditor,   // bare refs: fileReady reads an unbound one as false
    "js/garage/setup-sheet.js": () => !!SetupUI,
  }),
  debrisPools: bundle("LAZY_DEBRIS", "game", "debris pools", {
    "js/physics/debris-pools.js": () => typeof DebrisPools !== "undefined",
  }),
  // DATA (LAZY_DATA): the Jolpica/OpenF1 hub, 154 KB behind ONE menu button; nothing outside reads a Data* global. hub.js
  // calls Data*.create() at EVAL time, so the roster's edges land every tab first. Its door is ensureDataHub.
  data: bundle("LAZY_DATA", "data", "data hub", {
    "js/data/api-transport.js": () => typeof F1Transport !== "undefined",
    "js/data/tab-utils.js": () => typeof DataTabUtils !== "undefined",
    "js/data/telemetry-context.js": () => typeof DataTelemetryContext !== "undefined",
    "js/data/telemetry-replay.js": () => typeof DataTelemetryReplay !== "undefined",
    "js/data/telemetry-model.js": () => typeof DataTelemetryModel !== "undefined",
    "js/data/telemetry-render.js": () => typeof DataTelemetryRender !== "undefined",
    "js/data/telemetry-player.js": () => typeof DataTelemetryPlayer !== "undefined",
    "js/data/telemetry-view.js": () => typeof DataTelemetryView !== "undefined",
    "js/data/api.js": () => typeof F1API !== "undefined",
    "js/data/telemetry.js": () => typeof DataTelemetry !== "undefined",
    "js/data/trace-store.js": () => !!DataTraceStore,
    "js/data/export.js": () => typeof DataExport !== "undefined",
    "js/data/schedule.js": () => typeof DataSchedule !== "undefined",
    "js/data/ics.js": () => typeof DataIcs !== "undefined",
    "js/data/standings.js": () => typeof DataStandings !== "undefined",
    "js/data/results.js": () => typeof DataResults !== "undefined",
    "js/data/live.js": () => typeof DataLive !== "undefined",
    "js/data/real-race-script.js": () => typeof DataRealRaceScript !== "undefined",
    "js/data/real-race-fetch.js": () => typeof DataRealRaceFetch !== "undefined",
    "js/data/real-race-tab.js": () => typeof DataRealRace !== "undefined",
    "js/data/session-select.js": () => typeof DataSessionSelect !== "undefined",
    "js/data/hub.js": () => typeof DataHub !== "undefined",
  }),
  // PACK DECODE (LAZY_PACK_DECODE, #8014 m2): the material strips' PNG inflate / unfilter. Assets._decodeStrip awaits
  // this door (through LazyBundles.live()) before a strip; a miss decodes that strip with ImageBitmaps and retries next.
  packDecode: bundle("LAZY_PACK_DECODE", "assets", "pack", {
    "js/render/shared/strip.js": () => self.PngStripCore,
    "js/render/shared/pack-decode.js": () => typeof PackDecode !== "undefined",
  }),
  // DEFERRED 2048 LIVERY ATLAS (LAZY_DECAL_CACHE, #8015 m1): car-draw's stub schedulePlayerHiRes opens this door on the
  // first desktop ask and draws the preview until it lands; a miss asks again after a pause.
  decalCache: bundle("LAZY_DECAL_CACHE", "gfx", "livery atlases", {
    "js/car/decal-cache.js": () => typeof DecalCache !== "undefined",
  }),
  // Hand doors: the loaded set and ready map live on the row. The ensure* below keeps its own order.
  raceSession: row("LAZY_RACE_SESSION", "LAZY_RACE_SESSION_EDGES", {
    "js/fx/visor-optics.js": () => typeof VisorOptics !== "undefined" && typeof VisorOptics.bind === "function",
    "js/input/touch-button-actions.js": () => typeof TouchButtonActions !== "undefined",
    "js/input/adaptive-assists.js": () => typeof AdaptiveAssists !== "undefined",
    "js/data/garage-departure-motion.js": () => typeof GarageDepartureMotion !== "undefined",
    "js/garage/departure-wheels.js": () => typeof GarageDepartureWheels !== "undefined",
    "js/race/reliability.js": () => typeof Reliability !== "undefined" && !!Reliability && !Reliability._stub,
    "js/core/sim-state.js": () => typeof SimState !== "undefined" && !!SimState,
    "js/race/damage.js": () => typeof Damage !== "undefined" && !!Damage && !Damage._stub,
    "js/race/damage-handling.js": () => typeof DamageHandling !== "undefined" && !!DamageHandling && !DamageHandling._stub,
    "js/race/duel.js": () => typeof Duel !== "undefined" && !!Duel && !Duel._stub,
    "js/race/session-records.js": () => typeof SessionRecords !== "undefined" && !!SessionRecords && !SessionRecords._stub,
    "js/race/pit-geom.js": () => typeof PitGeom !== "undefined" && !!PitGeom,
    "js/race/pit-lane.js": () => typeof PitLane !== "undefined" && !!PitLane && !PitLane._stub,
    "js/race/engineer.js": () => typeof RaceEngineer !== "undefined" && !!RaceEngineer && !RaceEngineer._stub,
    "js/race/radio-lines.js": () => typeof RadioLines !== "undefined" && !!RadioLines && !RadioLines._stub,
    "js/race/race-facts.js": () => typeof RaceFacts !== "undefined" && !!RaceFacts && !RaceFacts._stub,
    "js/race/spotter.js": () => typeof Spotter !== "undefined" && !!Spotter && !Spotter._stub,
    "js/race/race-radio.js": () => typeof RaceRadio !== "undefined" && !!RaceRadio && !RaceRadio._stub,
    "js/race/start-lights.js": () => typeof StartLights !== "undefined" && !!StartLights && !StartLights._stub,
    "js/race/marshal-panels.js": () => typeof MarshalPanels !== "undefined" && !!MarshalPanels && !MarshalPanels._stub,
    "js/race/flying-start.js": () => typeof FlyingStart !== "undefined" && !!FlyingStart && !FlyingStart._stub,
    "js/race/jump-start-penalty.js": () => typeof JumpStartPenalty !== "undefined" && !!JumpStartPenalty && !JumpStartPenalty._stub,
    "js/camera/extra-rigs.js": () => typeof ExtraRigs !== "undefined",
    "js/camera/trackside.js": () => typeof TracksideCams !== "undefined",
    "js/camera/cam-avoid.js": () => typeof CamAvoid !== "undefined",
    "js/race/driving-coach.js": () => typeof DrivingCoachBody !== "undefined",   // the DrivingCoach façade creates it on its next call
  }),
  trackBuild: row("LAZY_TRACK_BUILD", "LAZY_TRACK_BUILD_EDGES", {
    "js/track/scenery/build-props.js": () => TrackBuildProps,
    "js/track/scenery/models.js": () => TrackModels,
    "js/track/core/hidden-faces.js": () => TrackHiddenFaces,
    "js/track/scenery/graph.js": () => TrackGraph,
    "js/camera/flyby-seq.js": () => FlybySeq,
    "js/track/core/terrain-query.js": () => TrackTerrainQuery,
    "js/track/core/build-run.js": () => TrackBuildRun,
    "js/track/core/start-line.js": () => TrackStartLine,
  }),
  net: row("LAZY_NET", "LAZY_NET_EDGES", {
    "js/net/bytes.js": () => typeof NetBytes !== "undefined",
    "js/net/nostr.js": () => typeof NetNostr !== "undefined",
    "js/net/rendezvous.js": () => typeof NetRendezvous !== "undefined",
    "js/net/sdp.js": () => typeof NetSdp !== "undefined",
    "js/net/qr.js": () => typeof NetQr !== "undefined",
    "js/net/scan.js": () => typeof NetScan !== "undefined",
    "js/net/ice.js": () => typeof NetIce !== "undefined",
    "js/net/interp.js": () => typeof NetInterp !== "undefined",
    "js/net/transport.js": () => typeof NetTransport !== "undefined",
    "js/net/transport-rtc.js": () => typeof NetRtc !== "undefined",
    "js/net/handshake.js": () => typeof NetHandshake !== "undefined",
    "js/net/lobby-codes.js": () => typeof LobbyCodes !== "undefined",
    "js/net/snapshot.js": () => typeof NetSnapshot !== "undefined",
    "js/net/session.js": () => typeof NetSession !== "undefined",
    "js/net/quali-wire.js": () => typeof QualiWire !== "undefined",
    "js/net/strategy-wire.js": () => typeof StrategyWire !== "undefined",
    "js/net/netplay.js": () => typeof NetPlay !== "undefined",
    "js/net/lobby.js": () => typeof NetLobby !== "undefined",
    "js/input/phone-pad-codec.js": () => typeof PhonePadCodec !== "undefined",
    "js/input/phone-pad-page.js": () => typeof PhonePadPage !== "undefined",
    "js/input/phone-pad.js": () => typeof PhonePad !== "undefined",
    "js/net/phone-pairing-ui.js": () => typeof PhonePairingUI !== "undefined",
  }),
  audio: row("LAZY_AUDIO", "LAZY_AUDIO_EDGES"),
  agent: row("LAZY_AGENT", "LAZY_EDGES"),
  perf: row("LAZY_PERF", "LAZY_PERF_EDGES"),
};
const rs = BUNDLES.raceSession, tb = BUNDLES.trackBuild, nt = BUNDLES.net, au = BUNDLES.audio, ag = BUNDLES.agent, pf = BUNDLES.perf;
const AUDIO_FILES = au.files, AGENT_FILES = ag.files, agentScriptsLoaded = ag.loaded;
// A bare-ref check (`() => SetupUI`) throws ReferenceError until its script evaluates: that is "not ready".
const fileReady = (b, src) => {
  try { return !!b.ready[src]?.(); } catch (e) {
    if (!(e instanceof ReferenceError)) Log.warn(b.log || "game", src + ": its ready check threw: " + (e && e.message));
    return false;
  }
};
const bundleResident = (b) => b.files.every((f) => fileReady(b, f));
/** One load attempt of a table bundle (no memo); `opts` adds onSlow / cacheBust, or narrows `files`. */
function loadBundle(b, opts, files) {
  return loadBackendScripts(files || b.files, files ? [] : ApexRoster[b.key + "_EDGES"] || [],
    Object.assign({ strict: true, loaded: b.loaded, ready: (src) => fileReady(b, src) }, opts));
}
/** The memoised door of one BUNDLES entry: true once every file's global is real, false (and retryable) on a miss. */
function ensureBundle(id) {
  const b = BUNDLES[id];
  if (!b || !b.log) return Promise.resolve(false);
  if (b.load) return b.load;
  if (!b.files.length) return Promise.resolve(true);   // nothing to load in this build: never holds a door
  // Real before THIS loader ran anything (eager shell, game-vm): nothing to fetch, nothing to re-run.
  if (!b.loaded.size && bundleResident(b)) return (b.load = Promise.resolve(true));
  const fail = (why) => { Log.warn(b.log, b.what + " did not load" + why); b.load = null; return false; };
  b.load = loadBundle(b).then((ok) => {
    if (!ok || !bundleResident(b)) return fail("");
    try { if (b.after) b.after(); } catch (e) { Log.error(b.log, b.what + ": its after-load step threw: " + (e && e.message)); }
    return true;
  }).catch((e) => fail(": " + (e && e.message || e)));
  return b.load;
}
const ensureCareerBody = () => ensureBundle("career");
const ensureRealRace = () => ensureBundle("realRace");
const ensureGarageSetup = () => ensureBundle("garageSetup");
const garageSetupReady = () => bundleResident(BUNDLES.garageSetup);
// The cold GARAGE tap (#13680): the first call starts ONE wait and returns true (the caller primes its tap once); a
// tap while it waits only retargets it and returns false. On landing open(from) runs once with the latest `from`;
// a miss runs fail(), and the next tap retries the load (ensureBundle cleared its memo).
let garageWait = null;
function awaitGarageSetup(from, open, fail) {
  if (garageWait) { garageWait.from = from; return false; }
  const w = garageWait = { from };
  ensureGarageSetup().then((ok) => { garageWait = null; if (ok) open(w.from); else fail(); });
  return true;
}
// Optional garage exterior; its absence never blocks race-session preparation.
let garageExteriorLoad = null;
const gxReal = () => typeof GarageExterior !== "undefined" && typeof GarageExteriorGeometry !== "undefined";
function ensureGarageExterior() {
  if (gxReal()) return Promise.resolve(true);
  if (!garageExteriorLoad) garageExteriorLoad = loadBackendScripts(ApexRoster.LAZY_GARAGE_EXTERIOR || [], [], { strict: true,
    ready: (src) => src.endsWith("exterior-geometry.js") ? typeof GarageExteriorGeometry !== "undefined" : typeof GarageExterior !== "undefined" })
    .then((ok) => { ok = !!ok && gxReal(); if (!ok) garageExteriorLoad = null; return ok; }).catch(() => { garageExteriorLoad = null; return false; });
  return garageExteriorLoad;
}
// LAZY_CIRCUIT (tools/manifest.cjs): full js/circuits/<id>.js payload. Title
// boots with GENERATED meta.js (~picker fields only); path/pal/sectors/kit
// hydrate here before buildCenterline / Tracks.build / TrackMaps.compute.
const CIRCUITS_DIR = ApexRoster.CIRCUITS_DIR || "js/circuits";
const _circuitLoads = new Map();
function ensureCircuit(idx) {
  const def = Tracks.LIST[idx];
  if (!def || Tracks.circuitPayloadResident(def) || def.custom) return Promise.resolve();
  if (lightFailed) ensureLightPresets();   // a circuit load after a failed presets fetch: try again (#7889: not on a resident pick)
  let p = _circuitLoads.get(def.id);
  if (!p) {
    p = loadBackendScripts([CIRCUITS_DIR + "/" + def.id + ".js"], [], SLOW).then((ok) => {
      if (!ok) {
        Log.warn("track", "circuit payload failed to load: " + def.id);
        return false;
      }
      // The authored file pushes onto TrackDefs; find the full raw and hydrate
      // the existing LIST entry in place (SEASON / indexes stay valid).
      const raw = Tracks.fullRaw(def.id, window.TrackDefs);
      if (!raw) {
        Log.warn("track", "circuit payload missing path after load: " + def.id);
        return false;
      }
      return Tracks.hydrate(raw);
    }).finally(() => _circuitLoads.delete(def.id));
    _circuitLoads.set(def.id, p);
  }
  // Reject when hydrate/load fails so ensureScenery / startRace never build a
  // meta stub (a swallowed false left Tracks.build throwing "has no path").
  return p.then((ok) => {
    if (ok === false || !Tracks.circuitPayloadResident(Tracks.LIST[idx])) {
      throw new Error("circuit payload not resident: " + def.id);   // def: the early return above
    }
  });
}
// LAZY_SCENERY (tools/manifest.cjs): one file per circuit, ~27 KB each, holding
// that circuit's bespoke scenery() closure — all 40 were 1,083 KB of boot
// script for a session that builds ONE of them.
//
// This one needs a real gate, unlike the presets: Tracks.build() is
// synchronous and every loadTrack() caller uses `track` on the next line, so
// the closure must be resident BEFORE loadTrack runs. Hence a promise at each
// of the three entries that can reach a circuit not yet loaded: the menu
// flyby, startRace(), and openQuali(). Everything else only ever re-loads the
// circuit already on screen.
const SCENERY_DIR = ApexRoster.SCENERY_DIR;
function sceneryResident(id) {
  return !!(window.TrackScenery && window.TrackScenery[id]);
}
// Memoised on the in-flight PROMISE: callers asking before sceneryResident() goes true
// would each inject a copy (28-58 KB, up to 4x). Cleared on settle so a drop retries.
const _sceneryLoads = new Map();
// Also wait for THIS circuit's baked models (Assets.modelsReady, capped at
// 4 s): prop placement is synchronous, so a build that ran before the models
// landed kept the box fallback for the whole session. The set is the model
// ids the scenery closure's source names, so it is known only once the
// closure is resident; a circuit that names none (35 of 40) waits on nothing.
// Boot used to prefetch all 77 models (~2 MB) for the 29 five circuits use.
function sceneryModels(def) {
  if (typeof Assets === "undefined" || !Assets.modelsReady) return Promise.resolve();
  let treesHi = false;
  try { treesHi = GfxQuality.feature("treesHi"); } catch (_) { /* no quality settings in the preview harness */ }
  return hold(Assets.modelsReady(0, typeof TrackDef === "undefined" ? "" : TrackDef.scenerySource(def, window.TrackScenery, treesHi)));
}
// One fetch of the closure, shared by every caller in flight. The loader RESOLVES
// false on an error (offline, a CDN 404, a refused stale-build request), so the
// answer is read back from the registry, never from the loader's result.
function fetchScenery(id) {
  let p = _sceneryLoads.get(id);
  if (!p) {
    p = loadBackendScripts([SCENERY_DIR + "/" + id + ".js"], [], SLOW)
      .catch((e) => { Log.warn("track", "scenery fetch threw: " + id + ": " + (e && e.message)); })
      .then(() => { _sceneryLoads.delete(id); });
    _sceneryLoads.set(id, p);
  }
  return p;
}
// LAZY_TRACK_BUILD (tools/manifest.cjs): the ~535 KB build toolkit (models,
// themes, graph, kits, nature/city/structures/identity/pits/venue,
// hidden-faces, build-props). Title boots without them; every path that reaches Tracks.build
// awaits ensureScenery first (UI Start Race, __apex.race, quick race,
// multiplayer, track switch, garage/home world, replay, idle prefetch).
let trackBuildLoad = null;
// A miss fails this load. FlybySeq is on the bundle (#7965): the frame loop
// calls it the moment a track is up, so a half-loaded toolkit must not report ready.
// TrackTerrainQuery / TrackBuildRun / TrackStartLine: Tracks.terrainY / Tracks.build / Tracks.buildSteps forward to them at call time (#7927, #8656); __apex's
// sync loadTrack mid-load threw "TrackTerrainQuery is not defined" (train #8601 career.spec).
// Each probe names its global bare: an unevaluated script's const is a ReferenceError, which isUp() reads as false.
const isUp = (s) => { try { return !tb.ready[s] || tb.ready[s](); } catch { return false; } };
// Not resident while this bundle's own load still has files outstanding: scripts evaluate in arrival order,
// so the probed globals can all be up while an unprobed sibling (pit-mesh) is pending or failed.
function trackBuildResident() {
  if ((trackBuildLoad || tb.loaded.size) && tb.files.some((f) => !tb.loaded.has(f))) return false;
  return Object.keys(tb.ready).every(isUp);
}
function ensureTrackBuild() {
  if (tb.loaded.size && trackBuildResident()) return Promise.resolve(true);
  if (trackBuildLoad) return trackBuildLoad;
  if (!tb.files.length) return Promise.resolve(trackBuildResident());
  // Eager shell / TRACK_VM / a game-vm that already evaluated the group: nothing
  // to fetch. Mark every file loaded so a later reinject skip stays honest.
  if (trackBuildResident() && !tb.loaded.size) {
    for (const f of tb.files) tb.loaded.add(f);
    return Promise.resolve(true);
  }
  trackBuildLoad = loadBackendScripts(tb.files, tb.edges, {
    strict: true, loaded: tb.loaded, ...SLOW,
    ready: isUp,
  }).then((ok) => {
    if (!ok || !trackBuildResident()) {
      Log.warn("track", "the track-build bundle did not load");
      trackBuildLoad = null;
      return false;
    }
    return true;
  }).catch((err) => {
    // A rejected load must not stay memoised: every later ensureTrackBuild() would return it and never retry (#11118).
    Log.warn("track", "the track-build bundle failed: " + ((err && err.message) || err));
    trackBuildLoad = null;
    return false;
  });
  return trackBuildLoad;
}
// Resolves true once the closure is resident, false when it is not: the caller
// can tell, because Tracks.build() of a circuit whose closure never landed is a
// bare world; game.js marks it (builtTrackBare) and the next load rebuilds it
// once a later ask lands the closure (#3570). A missing closure is not a
// throw (a bare world is playable), but a circuit payload that cannot load
// rejects through ensureCircuit, so callers catch it (raceAssets' title
// prefetch does: an uncaught rejection there is the red overlay). The closure is one non-strict fetchScenery per ask, which
// runs the loader's transient RETRY_MS retries; a script that still fails is a
// completed request (the track has fallback scenery, and session-entry-vm holds
// the request to prove a start survives it); the next ask fetches again, so
// nothing is negatively cached.
async function ensureScenery(idx) {
  // Track-build toolkit BESIDE the path/scenery fetches: one critical-path
  // round trip on a cold first build (perf hunt 2 T5).
  const buildP = ensureTrackBuild();
  // The closure's fetch needs only def.id, so it goes out BESIDE the path
  // payload, not after it: one round trip, not two, on a circuit's first visit
  // (perf hunt 2 T8). Still ONE fetch per ask — the second read below awaits
  // this one, never a new request. A custom circuit keeps the serial path.
  const def0 = Tracks.LIST[idx];
  const early = def0 && !def0.custom && !def0.scenery && !sceneryResident(def0.id) ? fetchScenery(def0.id) : null;
  // Path payload before the BUILD: Tracks.build / buildCenterline need def.path.
  await ensureCircuit(idx);
  const def = Tracks.LIST[idx];
  if (def && !def.scenery && !sceneryResident(def.id)) {   // def.scenery: an inline closure (a custom circuit) — nothing to fetch
    await (early && def === def0 ? early : fetchScenery(def.id));
    if (!sceneryResident(def.id)) {
      Log.warn("track", "scenery closure did not load: " + def.id + " — the world builds bare");
      // Still await the build toolkit so a later retry is not half-loaded.
      await buildP;
      return false;
    }
  }
  // Model bytes need the closure's source and nothing from the toolkit. Ask
  // now so their fetch overlaps the rest of the toolkit's download and eval
  // instead of starting after both have finished.
  const modelsP = sceneryModels(def);
  if (!(await buildP)) {
    await modelsP;
    Log.warn("track", "track-build toolkit missing — Tracks.build cannot dress the world");
    return false;
  }
  await modelsP;
  return true;
}
// LAZY_DATA / LAZY_REAL_RACE doors (files: BUNDLES). Post-finish TV shares the presentation, not the whole hub.
function ensureReplayBroadcast() {
  return loadBundle(BUNDLES.realRace, null, ["js/race/replay-broadcast.js"]).catch((e) => {
    Log.warn("game", "the spectator display did not load: " + (e && e.message));
    return false;
  });
}

// Memoised on the PROMISE: a second DATA tap awaits the first load, never a 2nd inject or an early open().
let dataHubLoad = null;
function dataHubRetryDelay(attempt) {
  const ms = ScriptLoader.retryMs[attempt - 1];
  if (!ms) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}
// #5764: STILL LOADING… at ScriptLoader's slow mark, to every tap; a stall is not retried.
let dataHubSlow = [];   // the load's onSlow taps; true once it stalled; null once loaded (#11566: retain no tap)
function ensureDataHub(opts) {
  const cb = opts && opts.onSlow;
  if (dataHubLoad) { if (cb) { if (dataHubSlow === true) cb(); else if (dataHubSlow) dataHubSlow.push(cb); } return dataHubLoad; }
  dataHubSlow = cb ? [cb] : [];
  const markSlow = () => { const cbs = dataHubSlow; if (Array.isArray(cbs)) { dataHubSlow = true; cbs.forEach((f) => f()); } };
  dataHubLoad = hold((async () => {
    const maxAttempts = ScriptLoader.retryMs.length + 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) await dataHubRetryDelay(attempt);
      // WATCH & DRIVE launches RealRace: its engine lands with the hub, never after a tap.
      const [complete, realOk] = await Promise.all([loadBundle(BUNDLES.data, { onSlow: markSlow, cacheBust: attempt > 0 ? attempt : 0 }), ensureRealRace()]);
      if (!complete || !realOk) {
        if (attempt < maxAttempts - 1 && dataHubSlow !== true) continue;
        Log.warn("data", "the data hub bundle did not load — DATA stays closed");
        dataHubLoad = null;
        return false;
      }
      try { DataHub.init(els.datahub, ensureCircuit); }
      catch (e) {
        Log.error("data", "the data hub failed to start: " + (e && e.message));
        dataHubLoad = null;
        return false;
      }
      dataHubSlow = null;   // #7889: loaded — a later tap must not hear STILL LOADING, nor be kept (#11566)
      return true;
    }
    return false;
  })().catch((e) => {
    // A rejected loader must not latch the memo, or DATA never retries (#11301).
    Log.warn("data", "data hub threw: " + (e && e.message));
    dataHubLoad = null;
    return false;
  }));
  return dataHubLoad;
}

// LAZY_NET (tools/manifest.cjs) — the 241 KB WebRTC stack: loaded by VS FRIEND and, at
// boot, with the agent surface (js/agent/apex.js reads the net globals and drives the specs).
let netLoad = null;
// Every net file declares a script-level `const`, so re-injecting one that already
// evaluated throws "Identifier has already been declared" (13 SyntaxErrors and the
// red overlay on a VS FRIEND retry). Same cure as the data hub: remember what
// landed, and only START a dependent once its predecessors really evaluated.
// The network pair is built ONCE: a retry after wire() threw re-wires the same lobby
// instead of running NetPlay.create / NetLobby.create again over the globals (#7599).
let netLobbyMade = null;
function ensureNet() {
  if (netLoad) return netLoad;
  netLoad = loadBackendScripts(nt.files, nt.edges, {
    strict: true, loaded: nt.loaded,
    ready: (src) => !nt.ready[src] || nt.ready[src](),
  }).then((complete) => {
    // A failed group may leave a binding in its temporal dead zone, where even
    // typeof throws: only probe the globals after a complete load.
    if (!complete || typeof NetPlay === "undefined" || typeof NetLobby === "undefined") {
      // The only place a miss shows: keep the stubs (solo stays playable), null the memo to retry.
      Log.warn("net", "the multiplayer bundle did not load — VS FRIEND unavailable");
      netLoad = null;
      return false;
    }
    try {
      const netLobby = netLobbyMade || (netLobbyMade = deps.createNetwork());
      // The real lobby binds #vsfriend here — the boot position the stub's inert
      // wire() stood in for. Once, because ensureNet() memoises on the promise.
      netLobby.wire();
    } catch (e) {
      Log.error("net", "the multiplayer lobby failed to start: " + (e && e.message));
      netLoad = null;
      return false;
    }
    return true;
  }).catch((e) => {
    Log.warn("net", "the multiplayer load rejected: " + (e && e.message));
    netLoad = null;
    return false;
  });
  return netLoad;
}

// LAZY_AUDIO (tools/manifest.cjs) — ~449 KB WebAudio engine + panel/voice.
// Title boots the stub; real modules reinject via top-level `var` and
// onAudioReady recreates panel/voice/announcer instances.
let audioLoad = null;
// GameAudio turns real the moment engine.js evaluates — files ahead of panel.js
// and onAudioReady, where AudioPanel.create restores the saved mixer. Anything
// reading it in that gap saw engine defaults (music 0.5 / sfx 1, master on), and
// the title's LAZY_CIRCUIT + scenery fetches widen it. Restore the persisted
// master and levels (the setters clamp to 0..1) as soon as the engine lands.
let audioRestored = false;
let audioStub = null;   // the title stub, captured before reinjection replaces it
// Which files landed (the rs.loaded idiom): GameAudio turns real the moment
// engine.js evaluates, so testing that one global called a group whose panel.js /
// announcer.js failed complete, and the retry never loaded them. A file counts as
// landed when its global is defined and no longer the title stub's value.
let audioHooked = false;
let audioStubVals = null;
const AUDIO_GLOBAL = {
  "js/audio/signal.js": () => globalThis.GameAudioSignal,
  "js/audio/soundtrack.js": () => globalThis.GameAudioSoundtrack,
  "js/audio/radio-fx.js": () => globalThis.GameAudioRadioFx,
  "js/audio/tone-model.js": () => globalThis.GameAudioToneModel,
  "js/audio/engine.js": () => globalThis.GameAudio,
  "js/audio/music-lib.js": () => window.MusicLib,
  "js/audio/spotify.js": () => window.SpotifyMusic,
  "js/audio/rivals.js": () => globalThis.RivalAudio,
  "js/audio/crowd.js": () => globalThis.CrowdAudio,
  "js/audio/car-sfx.js": () => globalThis.CarSfx,
  "js/audio/voice-pack.js": () => globalThis.VoicePack,
  "js/audio/radio-squelch.js": () => globalThis.RadioSquelch,
  "js/audio/radio-voice.js": () => globalThis.RadioVoice,
  "js/audio/announcer-recorded.js": () => globalThis.RecordedAnnouncer,
  "js/audio/announcer-script.js": () => globalThis.AnnouncerScript,
  "js/audio/announcer.js": () => globalThis.Announcer,
  "js/audio/panel.js": () => globalThis.AudioPanel,
  "js/audio/driving-cues.js": () => globalThis.DrivingCues,
};
function audioFileLanded(src) {
  const read = AUDIO_GLOBAL[src];
  if (!read) return true;   // a file the table does not know: onload is all there is
  const v = read();
  return v !== undefined && v !== null && !v._stub && v !== (audioStubVals && audioStubVals[src]);
}
// game-vm stubs requestIdleCallback as a no-op (tools/lib/game-vm.cjs) and has
// no frame pump. Deferrals that must complete for VM tests skip under that UA
// (same mark startRaceBody uses) so ensureAudio still resolves deterministically.
function audioIsGameVm() {
  return typeof navigator !== "undefined" && /apex-game-vm/.test(navigator.userAgent || "");
}
// Yield so a title-tap menu transition can paint before ~449 KB of LAZY_AUDIO
// eval / onAudioReady DOM work. Skip entirely under the apex-game-vm UA.
function audioYieldToMain(kind) {
  if (audioIsGameVm()) return Promise.resolve();
  // Do NOT wait on rAF here: a GARAGE tap starts WebGL, and software GL
  // ReadPixels stall animation frames for seconds (the hitch we are moving
  // audio *off*). scheduler.yield lets the browser paint + handle input;
  // a trailing setTimeout(0) is the Safari / no-scheduler fallback and a
  // second hop after yield so presentation can commit. Never rIC — game-vm
  // stubs it as a no-op and would hang awaiters.
  const macrotask = () => new Promise((r) => setTimeout(r, 0));
  // #13643: NEVER a bare scheduler.yield() here. Its continuation INHERITS the priority of the task
  // that began the chain, and the idle prefetch (scheduleIdle) begins it in a requestIdleCallback:
  // every yield of that load then waits for an idle period at BACKGROUND priority, through every
  // await. A menu rendering on software GL (back-to-back ~400 ms frames) gives none, so the
  // race-session load starved for minutes and RACE!, which awaits the same memo, never built.
  // postTask with an explicit priority does not inherit.
  const S = typeof scheduler !== "undefined" ? scheduler : null;
  const yieldOnce = S && typeof S.postTask === "function" ? () => S.postTask(() => {}, { priority: "user-visible" })
    : S && typeof S.yield === "function" ? () => S.yield() : macrotask;
  if (kind === "paint") {
    // One frame of wall time (not rAF): lets the tap's next paint commit
    // before script eval. rAF would wait on garage WebGL; a 0-delay task
    // often resumes at ~2 ms, still inside the same vsync as the click.
    const afterFrame = () => new Promise((r) => setTimeout(r, 16));
    return S ? yieldOnce().then(afterFrame) : afterFrame();
  }
  return yieldOnce();
}
/** Settings hub visible (or the Settings door still focused): keep the sheet
 *  interactive by yielding between LAZY_AUDIO chunks instead of one multi-second
 *  eval (D·IP2 iPhone 15: 3.7 s freeze after Settings painted in 299 ms).
 *  MenuSheetGate owns the detector when the shell has loaded it. */
function settingsUiHot() {
  if (typeof MenuSheetGate !== "undefined" && MenuSheetGate.open) return MenuSheetGate.open();
  try {
    if (typeof document === "undefined") return false;
    const pm = document.getElementById("pmsettings");
    if (pm && !pm.hidden) return true;
    const a = document.activeElement;
    if (a && (a.id === "mb-settings" || a.id === "pm-settings")) return true;
  } catch (_) { /* detached */ }
  return false;
}
function audioMark(name) {
  try {
    if (typeof performance !== "undefined" && performance.mark) performance.mark(name);
  } catch (_) { /* User Timing optional */ }
}
/** Load LAZY_AUDIO one file at a time with a main-thread yield between each
 *  eval. Parallel inject left 19 scripts competing in one LOAF on phones. */
async function loadAudioSerial(skipLeadingYield) {
  const preds = new Map(au.files.map((f) => [f, []]));
  for (const [a, b] of (au.edges || [])) {
    if (preds.has(a) && preds.has(b)) preds.get(b).push(a);
  }
  const pending = new Set(au.files.filter((f) => !au.loaded.has(f)));
  const readyFn = (src) => { restoreOnEngine(); return audioFileLanded(src); };
  const hot = () => settingsUiHot();
  preloadWave([...pending]);   // #7415: fetch the wave at once; one worker check per RUN
  const o = { strict: true, loaded: au.loaded, ready: readyFn, generationScope: {} };
  while (pending.size) {
    const ready = [...pending].filter((f) => preds.get(f).every((p) => au.loaded.has(p)));
    if (!ready.length) {
      // Cycle or missing edge: fall back to the bulk loader for what remains.
      return loadScripts([...pending], au.edges, o);
    }
    // ensureAudio already paint-yielded; only yield between later chunks (Settings hub).
    if (!skipLeadingYield) await audioYieldToMain(hot() ? "paint" : "task");
    skipLeadingYield = false;
    audioMark("apex:audio:chunk");
    const src = ready[0];
    pending.delete(src);
    const ok = await loadScripts([src], [], o);
    if (!ok) return false;
  }
  return true;
}
/** Routes LAZY_AUDIO through serial chunk loads while Settings is open.
 *  Cold title/boot keeps the bulk loader (audio-smoke: panel create must sync
 *  sliders from store before the MUSIC page is read). Always-serial for every
 *  multi-file ensureAudio raced AudioPanel.create and left HTML defaults 5/10. */
async function loadBackendScripts(files, edges, opts) {
  if (files === au.files && settingsUiHot()) {
    audioMark("apex:settings:audio-deferred");
    await audioYieldToMain("paint");
    await audioYieldToMain("task");
    return loadAudioSerial(true);
  }
  return loadScripts(files, edges, opts);
}
// One warm per file per session (a second raceAssets() must not re-download).
const audioPrefetched = new Set();
function prefetchAudio() {
  // HTTP-cache only — do not evaluate. Evaluating at idle would create no
  // AudioContext (restoreOnEngine still gates on userActivation) but would
  // still compete with title paint; #1135 forbids putting these 449 KB on
  // the title networkidle wall, so this runs on a late idle timeout.
  // A low-priority fetch(), not <link rel=prefetch>: iOS Safari ships prefetch
  // disabled (https://caniuse.com/link-rel-prefetch), so the hint was a no-op on
  // iPhone. mode cors + credentials same-origin is the request a
  // <script crossorigin=anonymous> makes, so inject() hits this HTTP-cache (or SW)
  // entry; its SRI check runs on the bytes, not the cache key. The body is read:
  // an unobserved, unread fetch may be terminated (https://fetch.spec.whatwg.org/#garbage-collection).
  if (audioIsGameVm() || audioLoad || typeof fetch !== "function") return;
  for (let i = 0; i < au.files.length; i++) {
    const src = au.files[i];
    if (audioPrefetched.has(src)) continue;
    audioPrefetched.add(src);   // in flight: a second idle does not double it; a miss clears it below (#9138 M2)
    // The key inject() will ask for (content hash when deployed), so the prefetch is the hit.
    const href = typeof ScriptLoader !== "undefined" && ScriptLoader.url ? ScriptLoader.url(src) : src + "?v=" + (window.__APEX_BUILD || 0);
    const miss = () => { audioPrefetched.delete(src); };
    try {
      hold(fetch(href, { priority: "low", credentials: "same-origin", mode: "cors" })
        .then((r) => (r && r.ok ? r.arrayBuffer() : miss())).catch(miss));
    } catch (_) { miss(); /* a throwing fetch shim: the gesture load still works */ }
  }
}
function restoreOnEngine() {
  if (audioRestored || typeof GameAudio === "undefined" || !GameAudio || GameAudio._stub) return true;
  const G = ctxOrNull(), store = G && G.store;
  if (!store) return true;
  audioRestored = true;
  try {
    GameAudio.setEnabled(!!G.soundOn);
    GameAudio.setMusicVolume(store.get("volMusic"));
    GameAudio.setSfxVolume(store.get("volSfx"));
    if (GameAudio.setRadioFocusDb) GameAudio.setRadioFocusDb(store.get("radioFocusDb", 0));
    const radio = G.radio;
    radio?.setVolume?.(store.get("volRadio"));
  } catch (e) { Log.warn("audio", "early level restore failed: " + (e && e.message)); }
  if (typeof AudioSessionPolicy !== "undefined" && AudioSessionPolicy.setMixWithOtherApps) {
    try { AudioSessionPolicy.setMixWithOtherApps(store.get("mixOtherApps", false) === true); } catch (_) { /* policy optional until chunk lands */ }
  }
  // EVERYTHING ELSE BOOT SAID TO THE STUB. PlatformSession.firstGesture ran
  // GameAudio.init() + startMusic(-1) on the noop (the gesture is what pulls
  // this bundle), so no AudioContext existed and the title AND the first race
  // were silent: startEngine/startMusic return without one. The saved camera's
  // mix (mode-switch.js boot call) and the iOS interruption pause hook
  // (platform-session.js) went to the stub as well.
  try {
    const hook = audioStub && audioStub._interruptHook ? audioStub._interruptHook() : null;
    if (hook && GameAudio.onInterrupted) GameAudio.onInterrupted(hook);
    if (typeof CamModes !== "undefined" && CamModes.CAM_MODES && CamModes.CAM_MODES[G.camMode]) GameAudio.setCameraMix(CamModes.CAM_MODES[G.camMode].id);
    const ua = typeof navigator !== "undefined" ? navigator.userActivation : null;
    const desktopShell = typeof Native !== "undefined" && Native.platform() === "desktop";
    if (G.soundOn && (desktopShell || !ua || ua.hasBeenActive)) GameAudio.init();   // AudioPanel.init's setSound then starts the title loop on it
  } catch (e) { Log.warn("audio", "first-gesture replay failed: " + (e && e.message)); }
  return true;
}
// ACTIVATION-TRIGGERING GESTURE UNLOCK (audit4 UB1). The title's kick is a pointerdown,
// which for touch is NOT an activation-triggering event (HTML: keydown, mousedown,
// pointerdown for a mouse, pointerup for non-mouse, touchend —
// https://html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event),
// and WebKit starts/resumes an AudioContext only inside such a gesture
// (https://bugs.webkit.org/show_bug.cgi?id=190410). restoreOnEngine's init runs after
// the bundle lands, outside any gesture, so on iPhone the context stayed suspended
// until a later tap. This capture listener runs on every activation event until the
// context is running: before the bundle lands it kicks the load; after, it calls the
// real GameAudio.init() INSIDE the gesture (creates the context, or resumes it).
const AUDIO_GESTURES = ["pointerup", "touchend", "click", "keydown"];
let audioGestureArmed = false;
// After a failed load a gesture retries at most once per AUDIO_RETRY_MS, and never
// on a key auto-repeat: every tap and repeat re-requested the bundle and logged (#7599).
const AUDIO_RETRY_MS = 5000;
let audioFailedAt = -Infinity;
const audioNow = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
function audioLoadFailed() { audioLoad = null; audioFailedAt = audioNow(); }
function audioGestureUnlock(e) {
  if (e && (e.isTrusted === false || (e.type === "keydown" && e.key === "Escape"))) return;
  // memoised; after a failed load or ready hook this is the (cooled-down) retry
  if (!audioHooked && !(e && e.repeat) && audioNow() - audioFailedAt >= AUDIO_RETRY_MS) ensureAudio();
  // WebKit resumes only an in-gesture context: prime on the stub (#6448), never with SOUND OFF (#8567)
  if (typeof GameAudio === "undefined" || !GameAudio || GameAudio._stub) {
    if (ctxOrNull()?.soundOn !== false) try { GameAudio.init(); } catch (e) { /* no AudioContext */ }
    return;
  }
  const G = ctxOrNull();
  if (!G || !G.soundOn) return;
  const ctx = GameAudio.context ? GameAudio.context() : null;
  try { if (!ctx || ctx.state !== "running") GameAudio.init(); } catch (err) { Log.warn("audio", "gesture unlock failed: " + (err && err.message)); }
  const now = GameAudio.context ? GameAudio.context() : null;
  if (now && now.state === "running") disarmAudioGesture();
}
function armAudioGesture() {
  if (audioGestureArmed || typeof window === "undefined" || !window.addEventListener) return;
  audioGestureArmed = true;
  for (const t of AUDIO_GESTURES) window.addEventListener(t, audioGestureUnlock, true);
}
function disarmAudioGesture() {
  for (const t of AUDIO_GESTURES) window.removeEventListener(t, audioGestureUnlock, true);
}
armAudioGesture();   // at create: game.js's pointerdown/keydown kicks are the other two load triggers
// onAudioReady's per-part latch: a part counts as done once it returns, so a retry
// after a throw re-runs only the part that threw. Re-running RadioVoice.create /
// Announcer.create stacked their page-lifetime observers (audit4 F1 / UB3).
const audioReadyDone = new Set();
// The five stub-then-recreate instances (radio, announcer, rivals, carSfx, panel)
// are HANDLES (#6952): one object for the page's life. adoptAudio copies the real
// instance's property descriptors onto it in place (no Proxy, no forwarders, so a
// data member such as RadioVoice `pack` reads as the real one) and drops stub-only
// keys. audioHandle makes a writable handle of a frozen source (a real inert()).
function adoptAudio(handle, real) {
  if (!real || real === handle) return handle;
  const d = Object.getOwnPropertyDescriptors(real);
  for (const k of Object.keys(handle)) if (!(k in d)) delete handle[k];
  for (const k in d) { d[k].configurable = true; if ("value" in d[k]) d[k].writable = true; }
  return Object.defineProperties(handle, d);
}
const audioHandle = (obj) => (obj && Object.isExtensible(obj) ? obj : adoptAudio({}, obj));
function audioReadyOnce(key, fn) {
  if (audioReadyDone.has(key)) return;
  fn();
  audioReadyDone.add(key);
}
function ensureAudio() {
  if (audioLoad) return audioLoad;
  if (!au.files.length) return Promise.resolve(false);
  // Real before THIS loader ran anything (a spec / eager shell evaluated it):
  // nothing to fetch and no hook to run, as before.
  if (!au.loaded.size && typeof GameAudio !== "undefined" && GameAudio && !GameAudio._stub) {
    audioLoad = Promise.resolve(true);
    return audioLoad;
  }
  if (!audioStubVals) {   // once: a retry must not mistake a half-loaded real module for the stub
    audioStub = typeof GameAudio !== "undefined" ? GameAudio : null;
    audioStubVals = {};
    for (const f of au.files) if (AUDIO_GLOBAL[f]) audioStubVals[f] = AUDIO_GLOBAL[f]();
  }
  // Approach (b): yield AFTER the title tap so the menu transition paints
  // before LAZY_AUDIO script eval lands on the main thread, then yield again
  // before onAudioReady (panel DOM). restoreOnEngine still runs from each
  // script's onload (ready:) under sticky userActivation — AudioContext is
  // created/resumed the same way as before; awaiting callers still get a
  // fully ready engine when this promise resolves.
  // D·IP2: openSettings / mb-settings kick ensureAudio; serial chunks + extra
  // paint yields keep the Settings hub interactive instead of one 3–4 s LOAF.
  audioLoad = hold((async () => {
    await audioYieldToMain("paint");
    const ok = await loadBackendScripts(AUDIO_FILES, au.edges, {
      strict: true, loaded: au.loaded,
      ready: (src) => { restoreOnEngine(); return audioFileLanded(src); },
    });
    if (!ok || au.files.some((f) => !au.loaded.has(f)) || typeof GameAudio === "undefined" || !GameAudio || GameAudio._stub) {
      Log.warn("audio", "the audio bundle did not load — sound stays silent");
      audioLoadFailed();
      return false;
    }
    if (audioHooked) return true;
    // onAudioReady is counted as fired only once it returns: a throw clears the
    // memo so the next call retries it, and audioReadyOnce latches each part that
    // already returned so the retry re-runs only the part that threw.
    // Each part runs in its own task (a yield between parts): one task for all of
    // them was the 787 ms LoAF on the macOS census (#4219). The hook only QUEUES
    // parts here; the latch and order are unchanged.
    await audioYieldToMain("task");
    if (typeof deps.onAudioReady === "function") try {
      const parts = [];
      deps.onAudioReady((key, fn) => { parts.push([key, fn]); });
      let ran = false;
      for (const [key, fn] of parts) {
        if (audioReadyDone.has(key)) continue;
        if (ran) await audioYieldToMain("task");
        ran = true;
        audioReadyOnce(key, fn);
      }
    } catch (e) {
      Log.error("audio", "the audio ready hook threw: " + (e && e.message));
      // Scripts landed, so a retry refetches nothing, but it re-runs and re-logs the part that threw:
      // the gesture cooldown holds it to one retry per AUDIO_RETRY_MS (audit4 F1, #9138 M1).
      audioLoadFailed();
      return false;
    }
    // Crowd ambience (Radio r9): bind the live G façade without touching game.js.
    try {
      if (typeof CrowdAudio !== "undefined" && CrowdAudio && CrowdAudio.bind) {
        CrowdAudio.bind(ctxOrNull(), deps.photoState);
      }
      globalThis.GameAudioTunnel?.bind(ctxOrNull());   // Monaco tunnel send (#13572)
    } catch (e) { Log.warn("audio", "CrowdAudio.bind failed: " + (e && e.message)); }
    audioHooked = true;
    audioMark("apex:audio:ready");
    return true;
  })().catch((e) => {
    Log.warn("audio", "the audio load rejected: " + (e && e.message));
    audioLoadFailed();
    return false;
  }));
  return audioLoad;
}
// SettingsNav's MUSIC & SOUND gate: GameAudio turns real before onAudioReady wires the rows.
// Real before this loader ran (ensureAudio's early return): no hook to wait for.
ensureAudio.ready = () => audioHooked || (!au.loaded.size && globalThis.GameAudio?._stub === false);

function wantAgentSurface() {
  if (typeof window !== "undefined" && window.__TEST_MODE) return true;
  try { if (localStorage.getItem("apex26.devApi") === "1") return true; } catch (_) { /* blocked */ }
  const q = typeof location !== "undefined" ? location.search : "";
  if (/[?&](apex|debug|report)(=|&|$)/.test(q)) return true;
  if (typeof navigator !== "undefined" && navigator.webdriver) return true;
  const h = typeof location !== "undefined" ? location.hostname : "";
  return h === "127.0.0.1" || h === "localhost" || h === "[::1]";
}
// The INJECT, split from the boot GATE below so a player-facing consumer can
// ask for it later. Memoised on the in-flight promise (the ensureScenery /
// ensureDataHub idiom): boot and a METRICS toggle must never fetch it twice.
let _agentLoad = null;
// Files that evaluated, kept across a failed attempt so a retry never re-injects a
// script-level const (the BUNDLES `loaded` idiom).
// bindAgent latches once __apex exists (it no-ops while ApexApi is absent): a retry after a failed pass must not rebuild ApexApi and overwrite window.__apex.
let agentBound = false;
function loadAgentSurface() {
  if (!_agentLoad) _agentLoad = (async () => {
    // js/net comes WITH the agent surface. apex.js reads NetTransport /
    // NetSession / NetSnapshot at eval-adjacent call sites and drives 22
    // netLobby methods the stub does not carry, so a dev session or a spec that
    // got __apex without the real net would fail on the multiplayer hooks
    // instead of on anything this change is about. Awaited BEFORE apex.js so
    // ApexApi.create(G) sees the real objects through the G getters. Started together: boot waits for the longest.
    const [netOk, realOk, savesOk] = await Promise.all([ensureNet(),
      // Pages and specs launch real races through RealRace directly (no hub tap).
      ensureRealRace(),
      // __apex.settingsFile / garageFile and the specs' SettingsExport.applySettings answer synchronously.
      ensureSavesData(), ensureGarageSetup()]);
    const agentOk = await loadBackendScripts(ag.files, ag.edges, { strict: true, loaded: ag.loaded });
    // FAIL SOFT. A refused file (SRI: a stale shell's ?v= key answered with a newer
    // deploy's bytes, 2026-11-02) still lets later files evaluate, so ApexApi.create
    // throws "AgentRaster is not defined". Unguarded, that rejected this memo for the
    // session, aborted game.js's boot tail after `await bootAgentSurface()` and
    // painted the red overlay. __apex stays null; the next ask retries.
    try { if (!agentBound) { deps.bindAgent(); agentBound = !!window.__apex; } }
    catch (e) { Log.warn("game", "agent surface bind failed: " + (e && e.message)); }
    // Memoised on the promise, but a FAILED load must not latch for the session:
    // METRICS / the flyby panel ask again on their next open.
    if ([netOk, realOk, savesOk].includes(false) || !agentOk || !agentBound) {
      Log.warn("game", "the agent surface did not fully load");
      _agentLoad = null;
    }
  })().catch((e) => {
    Log.warn("game", "the agent surface load rejected: " + (e && e.message));
    _agentLoad = null;
  });
  return _agentLoad;
}
// SETTINGS > CLAUDE LINK (#5259): the door loads js/agent/bridge-link.js ALONE (a LAZY_AGENT file; the shared
// `loaded` set keeps loadAgentSurface from injecting it twice) and opens its panel. The rest of the agent surface
// is fetched only when the player taps LINK there. Resolves false when the file could not load.
let _bridgeLinkLoad = null;
function openBridgeLink() {
  if (!_bridgeLinkLoad) {
    _bridgeLinkLoad = Promise.resolve(loadBackendScripts(AGENT_FILES.filter((f) => /\/bridge-link\.js$/.test(f)), [], { strict: true, loaded: agentScriptsLoaded }))
      .then(() => typeof BridgeLink !== "undefined", () => false)
      .then((ok) => { if (!ok) _bridgeLinkLoad = null; return ok; });
  }
  return _bridgeLinkLoad.then((ok) => ok && BridgeLink.open({ loadAgentSurface }));
}
// The door is built here, not in index.html: the shell's node count is a shrink-only ratchet (BENCHMARK's door,
// js/perf/bench-run.js mount, does the same). css/settings-controls.css makes it fixed-size chrome.
function mountBridgeLinkDoor() {
  const hub = typeof document !== "undefined" && document.getElementById ? document.getElementById("pm-settings-index") : null;
  if (!hub || !document.createElement || document.getElementById("pm-claude-link")) return;
  const door = document.createElement("button"), small = document.createElement("small");
  door.id = "pm-claude-link"; door.type = "button"; door.textContent = "CLAUDE LINK\u2026";
  small.textContent = "Let a Claude session read this app through a GitHub issue";
  door.appendChild(small);
  door.addEventListener("click", () => {
    openBridgeLink()
      .then((ok) => { if (!ok) small.textContent = "Could not load. Check the connection, then tap again."; })
      .catch((e) => {
        Log.warn("game", "BridgeLink.open threw: " + (e && e.message));
        small.textContent = "Could not load. Check the connection, then tap again.";
      });
  });
  hub.appendChild(door);
}
async function bootAgentSurface() {
  if (!wantAgentSurface()) return;
  try { await loadAgentSurface(); }
  catch (e) { Log.warn("game", "bootAgentSurface failed: " + (e && e.message)); }
}

// LAZY_DEV (#4978): flag-gated diagnostics (GfxDebug) out of the boot wall.
// Injected only when a flag asks; the module self-installs once it evaluates.
let _devLoad = null;
function wantDevPanels() {
  try { return typeof DevFlags !== "undefined" && !!DevFlags.get("gfxdebug"); }
  catch (_) { return false; }
}
function bootDevPanels() {
  const files = ApexRoster.LAZY_DEV || [];
  if (_devLoad || !files.length || !wantDevPanels()) return _devLoad;
  _devLoad = loadBackendScripts(files, [], { strict: true }).catch((e) => {
    Log.warn("game", "dev panels failed to load: " + (e && e.message));
  }).then((ok) => ok || (_devLoad = null));
  return _devLoad;
}

// PERF RIG (LAZY_PERF, #4978 row 2): BENCHMARK and PHONE TEST off the boot
// wall. game.js hands bootPerfRig the SoakRun/BenchRun create(G) calls it used to make;
// the bundle lands at idle (its settings doors mount on their own timers), or
// at once when BenchRun's multi-reload plan is waiting to resume.
let _perfLoad = null, _perfBind = null;
function perfResumePending() {
  try {
    const s = typeof GameStore !== "undefined" && GameStore.store;
    return !!(s ? s.raw("apex26.benchRun") : localStorage.getItem("apex26.benchRun"));
  } catch (_) { return false; }
}
function ensurePerfRig() {
  if (_perfLoad) return _perfLoad;
  if (!pf.files.length) return Promise.resolve(false);
  _perfLoad = loadBackendScripts(pf.files, pf.edges, { strict: true, loaded: pf.loaded }).then((ok) => {
    bindPerfRig();
    try { if (typeof PerfGov !== "undefined" && PerfGov.resyncDrift) PerfGov.resyncDrift(); } catch (_) { /* governor absent */ }
    if (ok === false) _perfLoad = null;   // #5555: a dropped fetch is retried by the next ask, not latched
    return ok !== false;
  }).catch((e) => {
    Log.warn("game", "perf rig failed to load: " + (e && e.message));
    _perfLoad = null;
    return false;
  });
  return _perfLoad;
}
let _perfBound = false;
function bindPerfRig() {
  if (_perfBound || !_perfBind || typeof SoakRun === "undefined" || typeof BenchRun === "undefined") return;
  _perfBound = true;
  try { _perfBind(); } catch (e) { Log.warn("game", "perf rig bind failed: " + (e && e.message)); }
}
function bootPerfRig(bind) {
  _perfBind = bind;
  bindPerfRig();
  if (perfResumePending()) ensurePerfRig();
  else scheduleIdle(() => { ensurePerfRig(); }, 3000);
}

// THE RACE PAYLOAD (LAZY_RACE in tools/manifest.cjs). NOT awaited at boot, on
// purpose: awaiting it here would put the 338 KB straight back on the
// critical path. Nothing in a menu resolves lighting — applyRaceSettings()
// first runs inside startRace() — so the fetch has the entire time a player
// spends picking a circuit to land, and startRace() awaits it (like the race
// session and audio bundles) before that first apply.
//
// An ABSENT file is still a legal state (a failed fetch): light-store reads
// window.LightPresets at call time (`|| null`), so every knob resolves to its
// TUNE_DEFS default, and a later landing makes applyLightTune() re-walk
// TUNE_DEFS and fire liveEffects for knobs that moved. That late landing is why
// startRace waits: a race started inside the idle window lit itself from the
// defaults and then jumped (sun, lamps, grade) seconds in — photo-studio-
// conditions saw Bahrain's day sun move 12 degrees between two reads (#3441).
//
// Split (2026-10-06): scenery/circuit leave the boot turn via queueMicrotask
// (not requestIdleCallback — game-vm stubs rIC as a no-op, and a bare first
// build is a different physics world; tools/lib/game-vm.cjs §raceAssets).
// LAZY_RACE lighting (~361 KB) stays on real idle so it does not fight title
// paint for the wire. ensureScenery already awaits ensureCircuit.
// ONE fetch of the presets in flight; a failed one is forgotten and ensureCircuit re-asks at the next
// race start (the loader RESOLVES false, so the answer is read back from window.LightPresets).
// Strict (#11626 R4): a re-ask waits for a copy stranded at the deadline, never a 2nd <script>.
let lightLoad = null, lightFailed = false;
function ensureLightPresets() {
  if (window.LightPresets) return Promise.resolve(true);
  if (lightLoad) return lightLoad;
  lightLoad = loadBackendScripts(RACE_FILES, [], { strict: true, transientRetry: false })
    .catch((e) => {
      Log.warn("game", "the lighting presets load rejected: " + (e && e.message));
      return false;
    })
    .then(() => {
      lightLoad = null;
      lightFailed = !window.LightPresets;
      if (lightFailed) { Log.warn("game", "the lighting presets did not load — the next race start asks again"); return false; }
      try { deps.applyLightTuneIfReady(); }
      catch (e) { Log.warn("game", "applyLightTuneIfReady threw: " + (e && e.message)); }
      return true;
    });
  return lightLoad;
}
// THE GARAGE'S BLENDER TABLES (GarageData): asked for at idle, on garage entry,
// SETTINGS and RACE!; strict, so a second ask never re-evaluates the const. A
// failed load is forgotten and the next ask fetches again; until it lands the
// rigs play the "cut" cameras and the crews the shipped crew.
// GarageData can land before a sibling (e.g. scene-moods.js) fails. Keep the
// core tables usable, but let the strict loader retry missing files next visit.
let garageLoad = null, garageRetry = false;
const garageReady = () => typeof GarageData !== "undefined" && !!GarageData;
function ensureGarageData() {
  ensureSavesData();   // the GARAGE FILE row rides the same doors (setup-sheet reads garageRow synchronously)
  ensureGarageSetup();   // and so does the sheet itself (#13680)
  if (garageLoad) return garageLoad;
  if (!GARAGE_FILES.length || (garageReady() && !garageRetry)) return Promise.resolve(garageReady());
  return (garageLoad = loadBackendScripts(GARAGE_FILES, [], { strict: true }).catch((e) => {
    Log.warn("game", "the garage tables load rejected: " + (e && e.message));
    return false;
  }).then((ok) => {
    garageRetry = !ok;
    garageLoad = null;
    if (!garageReady()) Log.warn("game", "retry garage tables");
    return garageReady();
  }));
}
// SAVES & DATA body (LAZY_SAVES_DATA, #4748): SettingsExportBody behind the FULL SettingsExport
// façade. Asked for with the garage tables (idle, garage door, SETTINGS, RACE!), the agent surface
// and the career screen; a failed load is forgotten and the next ask fetches again.
let savesLoad = null;
const savesReady = () => typeof SettingsExport !== "undefined" && !!SettingsExport.loaded && SettingsExport.loaded();
function ensureSavesData() {
  const files = ApexRoster.LAZY_SAVES_DATA || [];
  if (savesReady() || !files.length) return Promise.resolve(savesReady());
  if (savesLoad) return savesLoad;
  savesLoad = loadBackendScripts(files, ApexRoster.LAZY_SAVES_DATA_EDGES || [], { strict: true }).catch((e) => {
    Log.warn("game", "the saves-and-data load rejected: " + (e && e.message));
    return false;
  }).then(() => {
    savesLoad = null;
    if (!savesReady()) Log.warn("game", "the saves-and-data bundle did not load — the next ask retries");
    return savesReady();
  });
  return savesLoad;
}
// LAZY_RESULTS_SHEET (~54 KB): results / TT / standings / champion DOM. The
// boot stub (results-boot.js) owns ScriptLoader memoisation; this gate is what
// startRace awaits so buildResults at the flag stays synchronous.
function ensureResultsSheet() {
  if (typeof GameResultsSheet !== "undefined") return Promise.resolve(true);
  if (typeof GameResults !== "undefined" && GameResults.ensureLoaded) return hold(GameResults.ensureLoaded().then((ok) => !!ok && typeof GameResultsSheet !== "undefined"));
  return Promise.resolve(false);
}
// Qualifying needs QualiSheet AND GameResultsSheet.row. ensureResultsSheet stays
// true once the race sheet exists, so a 404'd quali-sheet.js would look loaded.
function ensureQualiSheet() {
  if (typeof GameResults === "undefined" || !GameResults.ensureQuali) return Promise.resolve(false);
  return hold(Promise.resolve().then(() => GameResults.ensureQuali()).then((v) => v !== false, () => false));
}
/** Save-Data on, or a 2G link: the title skips its idle lighting, race-session,
 *  results-sheet, audio and garage prefetches (#3110); RACE! still loads them on demand. No Network Information API (Safari,
 *  Firefox) reads as a normal link. */
function lowDataLink() {
  const c = typeof navigator !== "undefined" ? navigator.connection : null;
  return !!(c && (c.saveData || /2g$/.test(c.effectiveType || "")));
}
function scheduleIdle(fn, timeoutMs) {
  const ms = timeoutMs != null ? timeoutMs : 2000;
  idleQueued++;   // idle() stays false until this prefetch callback has run
  const call = fn;
  fn = () => { try { call(); } finally { idleQueued--; } };
  if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: ms });
  else setTimeout(fn, ms);   // Safari: each slot at its own time, never all in one burst
}

function raceAssets() {
  // Do NOT evaluate LAZY_AUDIO here — that put ~449 KB back on the title
  // networkidle wall (#1135). First pointerdown / SOUND click / Settings /
  // MUSIC & SOUND / startRace still pulls it (startRace awaits ensureAudio
  // before startEngine; openSettings and the audio door also call it).
  // A late idle prefetch fills the HTTP cache only (no eval / no AudioContext).
  const kickScenery = () => {
    // Selected circuit (persisted trackIdx / default): most likely RACE! and
    // the __apex no-track fallback — fetch scenery (and its path payload) here.
    // Best-effort: ensureCircuit REJECTS when the payload cannot load (offline,
    // a CDN 404, a stale tab), and an unguarded rejection here paints the red
    // overlay on the title. startRace / openQuali re-ask and handle their own.
    const bootCtx = ctxOrNull();
    if (bootCtx) ensureScenery(bootCtx.trackIdx).catch((e) => {
      Log.warn("track", "scenery prefetch failed: " + (e && e.message));
    });
    // Build worker: warmed at the title for the AGENT SURFACE only (its
    // __apex.race() track switches are what post builds); a player's worker is
    // spawned by the first build actually posted (R3-ASYNC-2, build-client.js).
    // A player title never pays the TRACK_VM heap (3-F4).
    if (typeof TrackBuildClient !== "undefined" && TrackBuildClient.idleWarm) {
      try { TrackBuildClient.idleWarm(wantAgentSurface()); } catch (_) { /* warm is best-effort */ }
    }
  };
  // A MICROTASK, NOT IDLE: the default track builds at boot, and __apex.mapPts() / trackBounds() (map-hooks.spec)
  // read it the moment __apex exists. Deferring it to idle (B·H8 row 5) moved no measured boot number.
  if (typeof queueMicrotask === "function") queueMicrotask(kickScenery);
  else Promise.resolve().then(kickScenery);
  // Title prefetches on idle with LONG deadlines: a short one forced the eval as an ordinary task in the first
  // seconds of title input. RACE! awaits presets, session and audio, so a late prefetch costs nothing but the prefetch.
  // Prefetch the presets and the session stub's real modules on idle so
  // startRace's awaits are usually no-ops. Do not put them on the title paint
  // path (microtask). Save-Data / 2G skips all five below (#3110 F2): startRace
  // awaits ensureLightPresets, ensureRaceSession and ensureAudio.
  if (!lowDataLink()) {
    scheduleIdle(() => { ensureLightPresets(); }, 8000);
    scheduleIdle(() => { ensureRaceSession(); ensureCareerBody(); }, 9000);   // LAZY_CAREER rides the race-session slot
    scheduleIdle(() => { ensureResultsSheet(); }, 9500);
    scheduleIdle(() => { prefetchAudio(); }, 12000);
    if (GARAGE_FILES.length) scheduleIdle(() => { ensureGarageData(); }, 6000);   // WORK ON CAR can be the first tap
  }
  bootDesktopAudio();
}

function bootDesktopAudio() {
  if (typeof Native === "undefined" || Native.platform() !== "desktop") return;
  const bind = () => {
    ensureAudio().then((ok) => {
      if (!ok) return;
      const G = ctxOrNull();
      if (!G || !G.soundOn) return;
      try {
        GameAudio.init();
        if (G.musicEnabled !== false) GameAudio.startMusic(-1);
      } catch (e) { Log.warn("audio", "desktop boot audio bind failed: " + (e && e.message)); }
    });
  };
  // game-vm stubs requestIdleCallback as a no-op — use a microtask so unit tests
  // see the bind without a title gesture. Real Electron still prefers idle paint.
  if (audioIsGameVm()) queueMicrotask(bind);
  else scheduleIdle(bind, 400);
}

// ROUTE SHEETS (#5394 row 2). A <link data-route="id id…" media="print"> (MANIFEST.CSS_ROUTE) is skipped by the
// shell's boot flipper, so its rules stay out of the cascade through the title intro. It turns on the first time one
// of its elements is shown: a MutationObserver record on hidden/open is a microtask, so a loaded sheet applies before
// the frame that paints the screen, the same guarantee the boot flip gives. A root built later (#ceremony-podium) is
// caught by the subtree watch. The backstop flips whatever is left once, idle after ROUTE_BACKSTOP_MS, so a missed
// coupling can never leave a screen unstyled for long; then the observer goes.
const ROUTE_BACKSTOP_MS = 15000;
const routeLinks = () => {
  try { return Array.from(document.querySelectorAll('link[rel="stylesheet"][data-route][media="print"]')); } catch (_) { return []; }
};
function ensureRouteCss(id) {
  let n = 0;
  for (const l of routeLinks()) if (id == null || l.dataset.route.split(" ").includes(id)) { l.media = "all"; n++; }
  return n;
}
function watchRouteCss() {
  if (typeof document === "undefined" || !document.documentElement || typeof MutationObserver !== "function") return null;
  const links = routeLinks();
  if (!links.length) return null;
  const ids = new Set(links.flatMap((l) => l.dataset.route.split(" ")));
  const shown = (el) => !!el && ids.has(el.id) && (!el.hidden || el.open === true);
  const flip = (id) => { ids.delete(id); ensureRouteCss(id); if (!routeLinks().length) mo.disconnect(); };
  const mo = new MutationObserver((recs) => { for (const r of recs) if (shown(r.target)) flip(r.target.id); });
  mo.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["hidden", "open"] });
  // A deep link opened one already. One selector over the roots, not a lookup per id (shell-ids counts those).
  for (const el of Array.from(document.querySelectorAll([...ids].map((id) => "#" + id).join(",")))) if (shown(el)) flip(el.id);
  setTimeout(() => scheduleIdle(() => { ensureRouteCss(); mo.disconnect(); }, 4000), ROUTE_BACKSTOP_MS);
  return mo;
}
watchRouteCss();
// After every const above (loadBackendScripts reads au.files): a flag-gated inject, never awaited.
bootDevPanels();
mountBridgeLinkDoor();
// need(names) (#6609 step 6): a mode's `needs` ("door:net", "P2:circuit", or a bare name) → the existing door, all
// at once. Resolves true when every one landed; an unknown name or a rejected door is false. `opts.circuit` = idx.
const at = (f) => (o) => o.circuit != null && f(o.circuit);
const NEEDS = { career: ensureCareerBody, realRace: ensureRealRace, data: ensureDataHub, net: ensureNet, audio: ensureAudio,
  raceSession: ensureRaceSession, trackBuild: ensureTrackBuild, garageData: ensureGarageData, savesData: ensureSavesData, garageSetup: ensureGarageSetup,
  resultsSheet: ensureResultsSheet, qualiSheet: ensureQualiSheet, lightPresets: ensureLightPresets, garageExterior: ensureGarageExterior, perf: ensurePerfRig, packDecode: () => ensureBundle("packDecode"), decalCache: () => ensureBundle("decalCache"),
  circuit: at(ensureCircuit), scenery: at(ensureScenery) };
function need(names, opts) {
  const o = opts || {};
  return Promise.all([].concat(names || []).map((n) => {
    const id = String(n).replace(/^\w+:/, ""), door = Object.hasOwn(NEEDS, id) && NEEDS[id];
    if (!door) { Log.warn("game", "need: no bundle named " + n); return false; }
    return Promise.resolve().then(() => door(o)).then((v) => v !== false, () => false);
  })).then((all) => all.every(Boolean));
}
return { BUNDLES, ensureBundle, need, bootPerfRig, ensurePerfRig, openBridgeLink, ensureGarageExterior, SCENERY_DIR, CIRCUITS_DIR, sceneryResident, raceAssets, ensureCircuit, ensureScenery, ensureTrackBuild, trackBuildResident, ensureDataHub, ensureRealRace, ensureReplayBroadcast, ensureNet, ensureAudio, adoptAudio, audioHandle, ensureRaceSession, ensureCareerBody, ensureLightPresets, ensureGarageData, ensureResultsSheet, ensureRouteCss, ensureSavesData, ensureGarageSetup, garageSetupReady, awaitGarageSetup, wantAgentSurface, loadAgentSurface, bootAgentSurface, bootDevPanels, idle };
}
  // The instance game.js made, for modules that load outside it (#5555): the global is only this factory.
  let live = null;
  return { create: (deps) => (live = create(deps)), live: () => live };
})();
Object.freeze(LazyBundles);
