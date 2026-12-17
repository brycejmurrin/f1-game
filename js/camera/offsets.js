/* Apex 26 — PER-CAMERA-MODE framing offsets (the CAMERA TUNER's data layer): the knob registry (CAM_TUNE_DEFS), the per-mode override store (localStorage apex26.camTune), a GLOBAL baseline layered under every mode, COMFORT multipliers independent of reduce-motion, built-in presets, and JSON / APXC1 share-code import. */
const CamTune = (function () {
  "use strict";

const { store } = GameStore;
const KEY = "camTune";
const KEY_GLOBAL = "camTuneGlobal";
const KEY_COMFORT = "camComfort";
const KEY_TRACK = "camTuneTrack";
const KEY_CAR = "camTuneCar";
const DEG = Math.PI / 180;
const clamp = M4.clamp;                       // shared scalar helper (js/core/mat4.js)
const GLOBAL_MODE = "_global";               // reserved id — never a real CAM_MODES entry

// The knobs, in panel order. `def` is what the mode ships with, and set() stores
// explicit per-mode values, including defaults, until RESET; an untouched
// install carries nothing. For the six GEOMETRIC offsets below that def is 0,
// because each is a DELTA on the rig js/camera/vantage.js solved: zero means
// "shipped framing". CORNER LEAD is the exception and its def is the shipped
// amount itself (0.54), because it is an ABSOLUTE blend, not a delta — see the
// note above it for what defaulting it to 0 cost.
const CAM_TUNE_DEFS = [
  { id: "height", label: "HEIGHT",   min: -6,  max: 10, step: 0.025, def: 0, unit: "m",
    help: "Raise or lower the camera eye. The aim stays on the car, so raising it looks further down over the nose." },
  { id: "dist",   label: "DISTANCE", min: -12, max: 24, step: 0.025, def: 0, unit: "m",
    help: "Pull the eye back (+) or push it in (−) along the view direction. On the onboard cams this slides the seat fore/aft." },
  { id: "side",   label: "SIDE",     min: -12, max: 12, step: 0.025, def: 0, unit: "m",
    help: "Offset the eye right (+) or left (−) of the view axis for a three-quarter angle on the car." },
  { id: "pitch",  label: "PITCH",    min: -45, max: 45, step: 0.25, def: 0, unit: "°",
    help: "Tilt the aim up (+) or down (−). Positive shows more sky and horizon, negative more road." },
  { id: "yaw",    label: "YAW",      min: -90, max: 90, step: 0.25, def: 0, unit: "°",
    help: "Pan the aim right (+) or left (−) without moving the eye." },
  { id: "fov",    label: "FOV",      min: -35, max: 35, step: 0.25, def: 0, unit: "°",
    help: "Widen (+) or tighten (−) the field of view on top of the mode's own speed-scaled FOV. Solved FOV is clamped 20–110°: a tight onboard (~36°) clips the last −16° of this slider, and a wide chase (~81°) clips the last few + degrees." },
  // CORNER LEAD is not a geometric offset like the six above — CamTune.apply()
  // never touches it. js/camera/vantage.js reads it directly in the chase/far
  // branch and blends the rig toward the classic road-frame chase (eye back
  // along the road, aim at the curved centreline ahead), so the camera leads
  // and swings INTO turns. 0 = locked to the car (the shipped free-world rig);
  // 1 = the full corner-following chase. Only chase/far read it — `modes` gates
  // which cameras show the slider.
  // def MUST equal CHASE_CORNER_LEAD_DEFAULT in js/camera/vantage.js (0.54), and
  // tests/unit/camera-defaults.test.mjs holds the two together. This is not cosmetic:
  // an unstored cornerLead
  // means "use the shipped default". With def 0 the two readings of zero
  // collided — dragging the slider to 0 deleted the key, so the rig fell back to
  // 0.54 and the ONE END OF THE RANGE THE HELP TEXT PROMISES ("0 locks flat
  // behind the car") was the one value unreachable. Defaulting to the shipped
  // amount also stops the panel opening on a lying 0 while 0.54 is live.
  { id: "cornerLead", label: "CORNER LEAD", min: 0, max: 1, step: 0.02, def: 0.54, unit: "", modes: ["chase", "far", "drone"],
    help: "Let the chase/drone camera lead and swing INTO corners. Chase/far ship at 0.54; drone ships its own look-ahead (~0.55) when unset. 0 locks flat behind the car; 1 is the full corner-following aim. Purely visual — never affects the car." },
  // CORNER HANG is the live outside-of-the-bend move (chase, drift, reverse,
  // overhead, and the broadcast cams). Like CORNER LEAD it is a scale on the
  // shipped amount, not a metre offset, so def is 1 and 0 has to stay stored.
  // CamTune.apply() does not read it. vantage.js multiplies that camera's hang.
  { id: "cornerHang", label: "CORNER HANG", min: 0, max: 2, step: 0.05, def: 1, unit: "",
    modes: ["chase", "drift", "reverse", "overhead", "heli", "side", "cinematic", "drone"],
    help: "How far this camera steps to the outside of a bend. 1 is the shipped hang. 0 holds the line with no extra swing. 2 is twice the shipped move. The pit wall does not have it. Purely visual — never affects the car." },
];
const DEF_BY_ID = {};
for (const d of CAM_TUNE_DEFS) DEF_BY_ID[d.id] = d;

const FOV_MIN = 20, FOV_MAX = 110;

// COMFORT — independent of OS prefers-reduced-motion / MOTION: REDUCED.
// camComfort() in game.js still hard-gates shake / buzz / roll when motion is
// reduced; these knobs scale the same effects when motion is allowed, and the
// FOV bias always applies (FOV was never part of the reduce-motion gate).
const COMFORT_DEFS = [
  { id: "fovBias",   label: "FOV BIAS",      min: -15, max: 15, step: 0.5, def: 0, unit: "°",
    help: "Widen (+) or tighten (−) every camera's field of view. Independent of MOTION: REDUCED — a comfort FOV without muting camera motion." },
  { id: "speedFov",  label: "SPEED FOV",     min: 0, max: 1, step: 0.05, def: 1, unit: "",
    help: "How strongly FOV widens with speed. 0 keeps the standing FOV at any pace; 1 is the shipped speed-FOV. Does not touch reduce-motion." },
  { id: "bob",       label: "HEAD BOB",      min: 0, max: 1, step: 0.05, def: 1, unit: "",
    help: "Strength of onboard speed buzz and collision shake. 0 is still; 1 is shipped. MOTION: REDUCED still zeroes these entirely." },
  { id: "rollLean",  label: "ROLL LEAN",     min: 0, max: 1, step: 0.05, def: 1, unit: "",
    help: "How far the horizon leans with bank and slip. 0 stays level; 1 is shipped. MOTION: REDUCED still forces a level horizon." },
];
const COMFORT_BY_ID = {};
for (const d of COMFORT_DEFS) COMFORT_BY_ID[d.id] = d;

// Built-in framing packs. Modes keyed like camTune; `global` is the baseline
// layered under every mode; `comfort` is optional. STOCK restores the unscoped baseline.
// A key that is OMITTED leaves that layer as the player has it; only `null` clears it.
const PRESETS = Object.freeze({
  stock: Object.freeze({
    label: "STOCK",
    help: "Restore the base framing and comfort for all cameras. Saved track and car overrides still apply.",
    modes: null, global: null, comfort: null,
  }),
  close: Object.freeze({
    label: "CLOSE UP",
    help: "Pull chase/far/hood in and drop the eye slightly for a tighter race.",
    modes: {
      chase: { dist: -2.5, height: -0.35, fov: -4 },
      far: { dist: -3, height: -0.25, fov: -3 },
      hood: { dist: 0.35, height: -0.08, fov: -2 },
      cockpit: { dist: 0.12, height: -0.04 },
    },
    global: null, comfort: null,
  }),
  wide: Object.freeze({
    label: "WIDE FOV",
    help: "A global FOV bias so every camera opens up without rewriting each mode.",
    global: { fov: 8 },
    comfort: { fovBias: 2, speedFov: 0.85 },
  }),
  flat: Object.freeze({
    label: "FLAT CHASE",
    help: "Lock chase/far flat behind the car (corner lead 0) — no swing into bends.",
    modes: { chase: { cornerLead: 0, cornerHang: 0 }, far: { cornerLead: 0 } },
    global: null, comfort: null,
  }),
  calm: Object.freeze({
    label: "CALM",
    help: "Dial back speed-FOV, head bob and roll lean without enabling MOTION: REDUCED.",
    comfort: { speedFov: 0.35, bob: 0.2, rollLean: 0.25, fovBias: 0 },
  }),
});

let _store = {};
let _rev = 0;                          // mergedProf memo revision: touch() on every store write (see mergedProf)
const _merged = Object.create(null);   // mode -> { rev, track, car, prof }
function touch() { _rev++; }
let _global = {};
let _comfort = {};
let _tracks = {};
let _cars = {};
let _context = { track: null, car: null };
let _readContext = null;
let _ctxRev = -1, _ctxList = null;   // refreshStoredContext's memo (store.rev, Teams.LIST)
let _storedContext = { track: null, car: null };

function sanitizeProf(src, keepDefaults = false) {
  const prof = {};
  if (!src || typeof src !== "object") return prof;
  for (const d of CAM_TUNE_DEFS) {
    const v = src[d.id];
    if (typeof v === "number" && isFinite(v) && (keepDefaults || v !== d.def)) prof[d.id] = clamp(v, d.min, d.max);
  }
  return prof;
}
const nKeys = (o) => Object.keys(o).length;
function sanitize(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const mode of Object.keys(raw)) {
    if (mode === GLOBAL_MODE) continue;   // global lives in its own store key
    const prof = sanitizeProf(raw[mode], true);
    if (nKeys(prof)) out[mode] = prof;
  }
  return out;
}
function sanitizeComfort(raw, keepDefaults = false) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const d of COMFORT_DEFS) {
    const v = raw[d.id];
    if (typeof v === "number" && isFinite(v) && (keepDefaults || v !== d.def)) out[d.id] = clamp(v, d.min, d.max);
  }
  return out;
}
function sanitizeScopes(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const key of Object.keys(raw)) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key)) continue;
    const src = raw[key];
    if (!src || typeof src !== "object" || Array.isArray(src)) continue;
    const modes = sanitize(src.modes);
    const comfort = sanitizeComfort(src.comfort, true);
    if (nKeys(modes) || nKeys(comfort)) out[key] = { modes, comfort };
  }
  return out;
}
function load(raw) { touch(); _store = sanitize(raw); return _store; }
function loadGlobal(raw) { touch(); _global = sanitizeProf(raw); return _global; }
function loadComfort(raw) { touch(); _comfort = sanitizeComfort(raw); return _comfort; }
function loadTrack(raw) { touch(); _tracks = sanitizeScopes(raw); return _tracks; }
function loadCar(raw) { touch(); _cars = sanitizeScopes(raw); return _cars; }
load(store.get(KEY, null));
loadGlobal(store.get(KEY_GLOBAL, null));
loadComfort(store.get(KEY_COMFORT, null));
loadTrack(store.get(KEY_TRACK, null));
loadCar(store.get(KEY_CAR, null));

// `which` = "modes" | "global" | "comfort" | "track" | "car" writes only that
// store (the sliders fire on every input event). No argument retains the
// original three-store contract; scoped callers persist track/car explicitly.
function persist(which) {
  if (!which || which === "modes") store.set(KEY, _store);
  if (!which || which === "global") store.set(KEY_GLOBAL, _global);
  if (!which || which === "comfort") store.set(KEY_COMFORT, _comfort);
  if (which === "track") store.set(KEY_TRACK, _tracks);
  if (which === "car") store.set(KEY_CAR, _cars);
}

function setContext(trackId, carId) {
  _ctxRev = -1;   // the next scopeKey re-reads storage over this, as before
  touch();
  _context = {
    track: typeof trackId === "string" && trackId ? trackId : null,
    car: typeof carId === "string" && carId ? carId : null,
  };
  return { ..._context };
}
// The live world can advance without changing the saved menu selections (career,
// championship and WATCH). Resolve it at use time so a closed tuner follows cuts.
function bindContext(read) { _readContext = typeof read === "function" ? read : null; }
// Stored trackId/team only move on a Store write, and store.rev bumps on every one (set, clear, import, another
// tab): re-read them per revision, not per call. Each scopeKey (a dozen a rendered frame from the rig's knob reads)
// was two Store.get, each building an "apex26." key string (CPU-HUNT-2026-10-24 C6).
function refreshStoredContext() {
  const rev = store.rev, list = typeof Teams !== "undefined" ? Teams.LIST : null;   // a roster swap re-reads too
  if (typeof rev === "number") { if (rev === _ctxRev && list === _ctxList) return; _ctxRev = rev; _ctxList = list; }
  const trackId = store.get("trackId", null);
  _storedContext.track = typeof trackId === "string" && trackId ? trackId : null;
  const team = store.get("team", 2);
  _storedContext.car = Number.isInteger(team) && list && list[team] ? list[team].id : null;
}
const _classCar = {};   // class -> team -> "<team>.<class>", built once (no string per frame)
const _ctxOut = { track: null, car: null };   // shared: scopeKey reads it a dozen times a chase frame; the public context() copies
function contextShared() {
  const live = (_readContext ? _readContext() : _context) || {};
  let track = typeof live.track === "string" && live.track ? live.track : null;
  let car = typeof live.car === "string" && live.car ? live.car : null;
  if (!_readContext || !track || !car) {
    refreshStoredContext();
    if (!_readContext || !track) track = _storedContext.track || track;
    if (!_readContext || !car) car = _storedContext.car || car;
  }
  // A class car (F2/F3/GT, #12898) keeps its own CAR overrides under "<team>.<class>"; F1 keeps the bare team id.
  const cls = car && typeof CockpitOpts !== "undefined" && CockpitOpts.carClass ? CockpitOpts.carClass() : "";
  if (cls) { const m = _classCar[cls] || (_classCar[cls] = {}); car = m[car] || (m[car] = car + "." + cls); }
  _ctxOut.track = track; _ctxOut.car = car;
  return _ctxOut;
}
function context() { return { ...contextShared() }; }
function scopeMap(scope) { return scope === "track" ? _tracks : scope === "car" ? _cars : null; }
function scopeKey(scope) {
  const current = contextShared();
  return scope === "track" ? current.track : scope === "car" ? current.car : null;
}
function scopeEntry(scope, create) {
  const map = scopeMap(scope), key = scopeKey(scope);
  if (!map || !key) return null;
  if (!map[key] && create) map[key] = { modes: {}, comfort: {} };
  return map[key] || null;
}
function scopedMode(scope, mode) {
  const entry = scopeEntry(scope, false);
  return entry && entry.modes && entry.modes[mode] || null;
}
function pruneScope(scope) {
  const map = scopeMap(scope), key = scopeKey(scope), entry = map && key && map[key];
  if (!entry) return;
  if (!Object.keys(entry.modes || {}).length && !Object.keys(entry.comfort || {}).length) delete map[key];
}

// Cached per mode on _rev + track/car keys (perf P6, #4622); shared object: read, never mutate.
function mergedProf(mode) {
  const ctx = contextShared(), track = ctx.track, car = ctx.car;
  let c = _merged[mode];
  if (c && c.rev === _rev && c.track === track && c.car === car) return c.prof;
  // Global baseline < per-mode < car < track.
  const layers = [_global, _store[mode], scopedMode("car", mode), scopedMode("track", mode)];
  const out = {};
  for (const layer of layers) if (layer) for (const d of CAM_TUNE_DEFS) {
    if (typeof layer[d.id] === "number") out[d.id] = layer[d.id];
  }
  const prof = nKeys(out) ? out : null;
  if (!c) c = _merged[mode] = { rev: 0, track: null, car: null, prof: null };
  c.rev = _rev; c.track = track; c.car = car; c.prof = prof;
  return prof;
}

// Resolved knob values for one mode — every id present, defaults filled in.
// Includes the global baseline (mode overrides win).
function values(mode) {
  const prof = mergedProf(mode);
  const out = {};
  for (const d of CAM_TUNE_DEFS) out[d.id] = prof && typeof prof[d.id] === "number" ? prof[d.id] : d.def;
  return out;
}
function get(mode, id) {
  const d = DEF_BY_ID[id];
  if (!d) return 0;
  const layers = [scopedMode("track", mode), scopedMode("car", mode), _store[mode], _global];
  for (const layer of layers) if (layer && typeof layer[id] === "number") return layer[id];
  return d.def;
}
function getModeOnly(mode, id) {
  const d = DEF_BY_ID[id];
  if (!d) return 0;
  const m = _store[mode];
  return m && typeof m[id] === "number" ? m[id] : d.def;
}
function getGlobal(id) {
  const d = DEF_BY_ID[id];
  if (!d) return 0;
  return typeof _global[id] === "number" ? _global[id] : d.def;
}
function stored(mode, id) {
  const prof = _store[mode];
  return !!(prof && typeof prof[id] === "number");
}
function storedGlobal(id) { return typeof _global[id] === "number"; }
function getScoped(scope, mode, id) {
  const d = DEF_BY_ID[id], prof = scopedMode(scope, mode);
  if (!d) return 0;
  return prof && typeof prof[id] === "number" ? prof[id] : d.def;
}
function storedScoped(scope, mode, id) {
  const prof = scopedMode(scope, mode);
  return !!(prof && typeof prof[id] === "number");
}

// Describe the slider at its editing layer and the live rig after higher layers apply.
function editorValue(scope, mode, id) {
  const framing = mode != null;
  const layer = !framing && scope === "mode" ? "global" : scope;
  const fields = [["global", framing ? _global : _comfort]];
  if (framing) fields.push(["mode", _store[mode]]);
  for (const key of ["car", "track"]) {
    const entry = scopeEntry(key, false);
    fields.push([key, entry && (framing ? entry.modes[mode] : entry.comfort)]);
  }
  let source = "factory", value = (framing ? DEF_BY_ID : COMFORT_BY_ID)[id].def;
  let editSource, editValue;
  for (const [name, profile] of fields) {
    if (profile && typeof profile[id] === "number") { source = name; value = profile[id]; }
    if (name === layer) { editSource = source; editValue = value; }
  }
  return { layer, editSource, editValue, source, value };
}

function clearField(scope, mode, id) {
  const entry = scopeEntry(scope, false);
  const modes = scope === "mode" ? _store : entry && entry.modes;
  const profile = mode ? modes && modes[mode] : entry && entry.comfort;
  if (!profile || !Object.hasOwn(profile, id)) return;
  delete profile[id];
  if (mode && !nKeys(profile)) delete modes[mode];
  pruneScope(scope);
  touch();
}

// Resolved chase/far/drone corner lead: null = use the rig's shipped default.
function cornerLead(mode) {
  if (mode !== "chase" && mode !== "far" && mode !== "drone") return null;
  if (storedScoped("track", mode, "cornerLead") || storedScoped("car", mode, "cornerLead")
      || stored(mode, "cornerLead") || storedGlobal("cornerLead")) return clamp(get(mode, "cornerLead"), 0, 1);
  return null;
}

// null = shipped hang (1). 0 is a real "don't swing" and must not collapse
// back to 1 the way an unstored key does.
function cornerHang(mode) {
  const d = DEF_BY_ID.cornerHang;
  if (!d || !d.modes || d.modes.indexOf(mode) < 0) return null;
  if (storedScoped("track", mode, "cornerHang") || storedScoped("car", mode, "cornerHang")
      || stored(mode, "cornerHang") || storedGlobal("cornerHang")) return clamp(get(mode, "cornerHang"), d.min, d.max);
  return null;
}

function exportEdits() {
  const out = {};
  for (const mode of Object.keys(_store)) {
    const prof = _store[mode];
    if (prof && nKeys(prof)) out[mode] = { ...prof };
  }
  return out;
}
function exportGlobal() {
  return nKeys(_global) ? { ..._global } : {};
}
function exportScopes(src) {
  const out = {};
  for (const key of Object.keys(src)) {
    const entry = src[key], modes = {};
    for (const mode of Object.keys(entry.modes || {})) modes[mode] = { ...entry.modes[mode] };
    const comfort = { ...(entry.comfort || {}) };
    if (nKeys(modes) || nKeys(comfort)) out[key] = { modes, comfort };
  }
  return out;
}
function exportPack() {
  const modes = exportEdits();
  const global = exportGlobal();
  const comfort = sanitizeComfort(_comfort);   // only non-defaults
  const tracks = exportScopes(_tracks);
  const cars = exportScopes(_cars);
  const pack = { v: 1 };
  if (nKeys(modes)) pack.modes = modes;
  if (nKeys(global)) pack.global = global;
  if (nKeys(comfort)) pack.comfort = comfort;
  if (nKeys(tracks)) pack.tracks = tracks;
  if (nKeys(cars)) pack.cars = cars;
  return pack;
}

// How many knobs this mode has moved off default (drives the panel's "(3 tuned)").
function count(mode) { return _store[mode] ? nKeys(_store[mode]) : 0; }
function countGlobal() { return nKeys(_global); }
function countScoped(scope, mode) {
  const entry = scopeEntry(scope, false);
  if (!entry) return 0;
  return mode ? Object.keys(entry.modes[mode] || {}).length : Object.keys(entry.comfort || {}).length;
}
function tunedModes() { return Object.keys(_store).filter((m) => count(m) > 0); }

function set(mode, id, v) {
  const d = DEF_BY_ID[id];
  if (!d || !mode || mode === GLOBAL_MODE || typeof v !== "number" || !isFinite(v)) return false;
  v = clamp(v, d.min, d.max);
  touch();
  const prof = _store[mode] || (_store[mode] = {});
  prof[id] = v;
  return true;
}
function setGlobal(id, v) {
  const d = DEF_BY_ID[id];
  if (!d || typeof v !== "number" || !isFinite(v)) return false;
  v = clamp(v, d.min, d.max);
  touch();
  if (v === d.def) delete _global[id]; else _global[id] = v;
  return true;
}
function setScoped(scope, mode, id, v) {
  const d = DEF_BY_ID[id];
  if (!d || !mode || typeof v !== "number" || !isFinite(v) || !scopeMap(scope) || !scopeKey(scope)) return false;
  touch();
  const entry = scopeEntry(scope, true);
  const prof = entry.modes[mode] || (entry.modes[mode] = {});
  prof[id] = clamp(v, d.min, d.max);   // explicit defaults override a lower layer
  return true;
}
function reset(mode) { Log.info("game", "CamTune.reset " + mode); touch(); delete _store[mode]; }
function resetGlobal() { Log.info("game", "CamTune.resetGlobal"); touch(); _global = {}; }
function resetScoped(scope, mode) {
  const entry = scopeEntry(scope, false);
  if (!entry) return;
  touch();
  if (mode) delete entry.modes[mode];
  else { entry.modes = {}; entry.comfort = {}; }
  pruneScope(scope);
}
function resetAll() {
  Log.info("game", "CamTune.resetAll");
  touch();
  _store = {}; _global = {}; _comfort = {}; _tracks = {}; _cars = {};
}

function comfortGet(id) {
  const d = COMFORT_BY_ID[id];
  if (!d) return 0;
  const track = scopeEntry("track", false), car = scopeEntry("car", false);
  if (track && typeof track.comfort[id] === "number") return track.comfort[id];
  if (car && typeof car.comfort[id] === "number") return car.comfort[id];
  return typeof _comfort[id] === "number" ? _comfort[id] : d.def;
}
function comfortSet(id, v) {
  const d = COMFORT_BY_ID[id];
  if (!d || typeof v !== "number" || !isFinite(v)) return false;
  v = clamp(v, d.min, d.max);
  touch();
  if (v === d.def) delete _comfort[id]; else _comfort[id] = v;
  return true;
}
function comfortGetScoped(scope, id) {
  const d = COMFORT_BY_ID[id], entry = scopeEntry(scope, false);
  if (!d) return 0;
  return entry && typeof entry.comfort[id] === "number" ? entry.comfort[id] : d.def;
}
function comfortSetScoped(scope, id, v) {
  const d = COMFORT_BY_ID[id];
  if (!d || typeof v !== "number" || !isFinite(v) || !scopeMap(scope) || !scopeKey(scope)) return false;
  touch();
  const entry = scopeEntry(scope, true);
  entry.comfort[id] = clamp(v, d.min, d.max);   // explicit defaults override a lower layer
  return true;
}
function fovBias() { return comfortGet("fovBias"); }
function speedFov() { return comfortGet("speedFov"); }
function bob() { return comfortGet("bob"); }
function rollLean() { return comfortGet("rollLean"); }

// Thin helpers game.js calls — keep camComfort() as the hard reduce-motion gate.
function shakeOffset(shake, reduceMotion) {
  if (reduceMotion) return 0;
  return shake * shake * 0.9 * bob();
}
function buzzAmp(spV, deploying, reduceMotion, wet) {
  if (reduceMotion) return 0;
  return (spV * spV * 0.022 + (deploying ? 0.008 : 0)) * wet * bob();
}
function rollTarget(roadCamRoll, slipSm, baRoll, reduceMotion) {
  if (reduceMotion) return 0;
  return (roadCamRoll + slipSm * 0.16 - baRoll) * rollLean();
}

function copyFrom(srcMode, dstMode) {
  if (!srcMode || !dstMode || srcMode === dstMode) return false;
  touch();
  const src = _store[srcMode];
  if (!src || !nKeys(src)) {
    delete _store[dstMode];
    return true;
  }
  _store[dstMode] = { ...src };
  return true;
}
function applyToAllModes(srcMode) {
  if (!srcMode) return 0;
  touch();
  const src = _store[srcMode] ? { ..._store[srcMode] } : null;
  let n = 0;
  const modes = (typeof CamModes !== "undefined" && CamModes.CAM_MODES)
    ? CamModes.CAM_MODES.map((c) => c.id)
    : Object.keys(_store);
  for (const m of modes) {
    if (m === srcMode || m === GLOBAL_MODE) continue;
    if (!src) delete _store[m];
    else _store[m] = { ...src };
    n++;
  }
  return n;
}

function applyPreset(id) {
  const p = PRESETS[id];
  if (!p) return false;
  Log.info("game", "CamTune.applyPreset " + id);
  touch();
  if (p.modes === null) _store = {};
  else if (p.modes) {
    // Per mode: a named mode takes the preset's profile, an unnamed one keeps the player's (#11208 c3).
    _store = { ..._store };
    for (const m of Object.keys(p.modes)) {
      const prof = sanitizeProf(p.modes[m], true);
      if (nKeys(prof)) _store[m] = prof;
      else delete _store[m];
    }
  }
  if (p.global === null) _global = {};
  else if (p.global) _global = sanitizeProf(p.global);
  if (p.comfort === null) _comfort = {};
  else if (p.comfort) _comfort = sanitizeComfort(p.comfort);
  return true;
}

function importModes(raw) {
  const next = sanitize(raw);
  touch();
  _store = next;
  return nKeys(next);
}
function importGlobal(raw) {
  touch();
  _global = sanitizeProf(raw);
  return nKeys(_global);
}
function importComfort(raw) {
  touch();
  _comfort = sanitizeComfort(raw);
  return nKeys(_comfort);
}
function importTracks(raw) {
  touch();
  _tracks = sanitizeScopes(raw);
  return nKeys(_tracks);
}
function importCars(raw) {
  touch();
  _cars = sanitizeScopes(raw);
  return nKeys(_cars);
}

// Accept a pack, a legacy CameraEdits object, or a bare modes map.
function importPack(raw) {
  const record = M4.isObj;
  const modes = (v) => record(v) && Object.values(v).every(record);
  const scopes = (v) => record(v) && Object.values(v).every((scope) => record(scope) &&
    (scope.modes === undefined || modes(scope.modes)) &&
    (scope.comfort === undefined || record(scope.comfort)));
  if (!record(raw)) return { ok: false, reason: "not an object" };
  const sections = { modes, global: record, comfort: record, tracks: scopes, cars: scopes };
  if (raw.v === 1 || raw.v === 2 || Object.keys(sections).some((key) => Object.hasOwn(raw, key))) {
    // Validate every supplied section before replacing any store. Sanitizing
    // a scalar/array to {} must not turn a bad paste into a successful reset.
    for (const key of Object.keys(sections)) {
      if (Object.hasOwn(raw, key) && !sections[key](raw[key])) return { ok: false, reason: "invalid " + key };
    }
    // A pack is authoritative for every camera-tuner store.
    return { ok: true, modes: importModes(raw.modes || {}), global: importGlobal(raw.global || {}),
      comfort: importComfort(raw.comfort || {}), tracks: importTracks(raw.tracks || {}), cars: importCars(raw.cars || {}) };
  }
  // Legacy window.CameraEdits = { chase: {...}, ... } or a modes-only map: it says
  // nothing about the GLOBAL baseline or the COMFORT (accessibility) knobs, so it
  // must not wipe them.
  if (!modes(raw)) return { ok: false, reason: "invalid modes" };
  // No tuned known mode ('{}', '{"foo":{}}') is junk, not a reset (#11646).
  if (!nKeys(sanitize(raw))) return { ok: false, reason: "no known modes" };
  return { ok: true, modes: importModes(raw), global: countGlobal(), comfort: nKeys(_comfort),
    tracks: nKeys(_tracks), cars: nKeys(_cars) };
}

// Compact share code: APXC1 + base64url(JSON). No compression — packs stay small.
const SHARE_MAGIC = "APXC1";
// Bound paste/decode BEFORE JSON.parse — siblings (ShareCode, GhostShare, handshake)
// all cap input; an uncapped APXC1 paste was self-inflicted CPU/memory jank (#3560 F1).
const MAX_SHARE_CHARS = 256 * 1024;
const MAX_DECODED_BYTES = 256 * 1024;
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function bytesToB64(bytes) {
  let out = "", i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  if (i < bytes.length) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2)] : "=";
    out += "=";
  }
  return out;
}
function b64ToBytes(b64) {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const len = clean.length;
  const bytes = [];
  for (let i = 0; i < len; i += 4) {
    const n = (B64.indexOf(clean[i]) << 18) | (B64.indexOf(clean[i + 1]) << 12) |
      ((clean[i + 2] === "=" ? 0 : B64.indexOf(clean[i + 2])) << 6) |
      (clean[i + 3] === "=" ? 0 : B64.indexOf(clean[i + 3]));
    bytes.push((n >> 16) & 255);
    if (clean[i + 2] !== "=") bytes.push((n >> 8) & 255);
    if (clean[i + 3] !== "=") bytes.push(n & 255);
  }
  return bytes;
}
function utf8Bytes(str) {
  if (typeof TextEncoder !== "undefined") return Array.from(new TextEncoder().encode(str));
  const a = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 128) a.push(c);
    else if (c < 2048) a.push(192 | (c >> 6), 128 | (c & 63));
    else a.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
  }
  return a;
}
function utf8String(bytes) {
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(Uint8Array.from(bytes));
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 128) out += String.fromCharCode(b);
    else if (b >= 192 && b < 224 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b & 31) << 6) | (bytes[++i] & 63));
    } else if (i + 2 < bytes.length) {
      out += String.fromCharCode(((b & 15) << 12) | ((bytes[++i] & 63) << 6) | (bytes[++i] & 63));
    }
  }
  return out;
}
function b64urlEncode(str) {
  return bytesToB64(utf8Bytes(str)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return utf8String(b64ToBytes(b64));
}
function encodeShare(pack) {
  const body = JSON.stringify(pack && typeof pack === "object" ? pack : exportPack());
  return SHARE_MAGIC + "." + b64urlEncode(body);
}
function decodeShare(text) {
  if (typeof text !== "string") return { ok: false, reason: "not a string" };
  if (text.length > MAX_SHARE_CHARS) return { ok: false, reason: "too-large" };
  const t = text.trim();
  if (!t) return { ok: false, reason: "empty" };
  // Share code: bare, or the last line of the COPY VALUES block (CameraEdits +
  // comments + pack JSON + code), so the token is looked for anywhere in the paste.
  const sc = /(?:^|\s)APXC1\.([A-Za-z0-9_-]+)/.exec(t);
  if (sc) {
    // Cap the token itself before base64→JSON work (a short APXC1. prefix + a
    // giant body still fits under MAX_SHARE_CHARS on `text`).
    if (sc[1].length > MAX_SHARE_CHARS) return { ok: false, reason: "too-large" };
    try {
      const json = b64urlDecode(sc[1]);
      if (json.length > MAX_DECODED_BYTES) return { ok: false, reason: "too-large" };
      const obj = JSON.parse(json);
      return { ok: true, pack: obj, kind: "share" };
    } catch (e) {
      return { ok: false, reason: "bad share code" };
    }
  }
  // window.CameraEdits = {...};  or bare JSON
  let json = t;
  const m = /CameraEdits\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(t);
  if (m) json = m[1];
  if (json.length > MAX_DECODED_BYTES) return { ok: false, reason: "too-large" };
  try {
    const obj = JSON.parse(json);
    return { ok: true, pack: obj, kind: m ? "edits" : "json" };
  } catch (e) {
    return { ok: false, reason: "not JSON or APXC1 share code" };
  }
}
function importText(text) {
  const dec = decodeShare(text);
  if (!dec.ok) return dec;
  const r = importPack(dec.pack);
  if (!r.ok) return r;
  return { ok: true, kind: dec.kind, modes: r.modes, global: r.global, comfort: r.comfort,
    tracks: r.tracks, cars: r.cars };
}

/** Turn the aim about the eye: yaw (deg) about +Y, then pitch (deg) on the elevation, clamped to ±1.45 rad.
 *  One copy for CamTune.apply and CamFeel's free-look (#12561). A straight up/down aim re-seats on the
 *  horizontal view axis (fx, fz); omitted, it is the eye→target heading, +Z when that is straight down. */
function aim(eye, tgt, yawDeg, pitchDeg, fx, fz) {
  if (!yawDeg && !pitchDeg) return;
  let dx = tgt[0] - eye[0], dy = tgt[1] - eye[1], dz = tgt[2] - eye[2];
  if (fx == null) {
    const fl = Math.hypot(dx, dz);
    if (fl < 1e-4) { fx = 0; fz = 1; } else { fx = dx / fl; fz = dz / fl; }
  }
  if (yawDeg) {
    const c = Math.cos(yawDeg * DEG), s = Math.sin(yawDeg * DEG);
    const nx = dx * c - dz * s, nz = dz * c + dx * s;
    dx = nx; dz = nz;
  }
  if (pitchDeg) {
    const L = Math.hypot(dx, dz), len = Math.hypot(L, dy) || 1;
    const el = clamp(Math.atan2(dy, L) + pitchDeg * DEG, -1.45, 1.45);
    const nl = Math.cos(el) * len;
    dy = Math.sin(el) * len;
    if (L > 1e-6) { const k = nl / L; dx *= k; dz *= k; }
    else { dx = fx * nl; dz = fz * nl; }   // was aiming straight up/down — re-seat on the view axis
  }
  tgt[0] = eye[0] + dx; tgt[1] = eye[1] + dy; tgt[2] = eye[2] + dz;
}

const DIST_GAP = 0.5;   // metres the DISTANCE push-in keeps between the eye and the target (horizontal)
function apply(mode, eye, tgt, fov) {
  const prof = mergedProf(mode);
  const bias = fovBias();
  if (!prof && !bias) return fov;
  const h = (prof && prof.height) || 0, sd = (prof && prof.side) || 0;
  let d = (prof && prof.dist) || 0;
  const pi = (prof && prof.pitch) || 0, ya = (prof && prof.yaw) || 0;
  const fo = ((prof && prof.fov) || 0) + bias;
  // Horizontal view direction, and the right vector perpendicular to it.
  // RIGHT of forward (fx, fz) in this Y-up world is (-fz, fx) — measured:
  // (fz, -fx) dotted against the track's own right vector reads -0.99, i.e.
  // it is the LEFT vector. This code shipped with (fz, -fx) copied from a
  // mislabelled physics comment, so the SIDE knob moved the eye LEFT while
  // its help text said right (and YAW panned left, below).
  if (h || d || sd || ya || pi) {
    let fx = tgt[0] - eye[0], fz = tgt[2] - eye[2];
    let fl = Math.hypot(fx, fz);
    if (fl < 1e-4) { fx = 0; fz = 1; fl = 1; }   // straight-down aim (overhead): fall back to +Z
    // A push-in (d < 0) stops DIST_GAP short of the target: the slider reaches −12 m and a chase follow is ~11 m,
    // so an unclamped push crossed the target and flipped the view (G327). The overhead fallback keeps its d.
    else if (d < 0) d = Math.max(d, Math.min(0, DIST_GAP - fl));
    fx /= fl; fz /= fl;
    const rx = -fz, rz = fx;
    if (h || d || sd) {
      eye[0] += -fx * d + rx * sd;
      eye[1] += h;
      eye[2] += -fz * d + rz * sd;
    }
    if (ya || pi) aim(eye, tgt, ya, pi, fx, fz);
  }
  // A lens outside [FOV_MIN, FOV_MAX] (trackside's 18° long lens) keeps its own floor/ceiling,
  // as drive() does, so a "tighten" bias never widens it.
  return fo ? clamp(fov + fo, Math.min(fov, FOV_MIN), Math.max(fov, FOV_MAX)) : fov;
}

return { CAM_TUNE_DEFS, COMFORT_DEFS, PRESETS, FOV_MIN, FOV_MAX, GLOBAL_MODE, SHARE_MAGIC,
         MAX_SHARE_CHARS, MAX_DECODED_BYTES,
         KEY, KEY_GLOBAL, KEY_COMFORT,
         apply, aim, values, get, editorValue, clearField, getModeOnly, getGlobal, getScoped, stored, storedScoped, cornerLead, cornerHang,
         exportEdits, exportPack,
         set, setGlobal, setScoped, reset, resetGlobal, resetScoped, resetAll,
         count, countGlobal, countScoped, tunedModes, load, loadGlobal, loadComfort, loadTrack, loadCar, persist,
         setContext, bindContext, context, comfortGet, comfortSet, comfortGetScoped, comfortSetScoped, fovBias, speedFov, bob, rollLean,
         shakeOffset, buzzAmp, rollTarget,
         copyFrom, applyToAllModes, applyPreset,
         importModes, importGlobal, importComfort, importTracks, importCars, importPack, importText,
         encodeShare, decodeShare,
         defs: () => CAM_TUNE_DEFS, comfortDefs: () => COMFORT_DEFS,
         presets: () => PRESETS };
})();
Object.freeze(CamTune);
