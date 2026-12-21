/* Apex 26 — GfxQuality: the GRAPHICS quality PRESETS (LOW / MEDIUM / HIGH / ULTRA / EXTREME / APEX) — their tier floor on the PerfGov shedding ladder, the mobile boot tier they persist (apex26.gfxHigh), the apex26.gfxPreset store key and the #pm-gfx button. The RENDERER picker (WEBGL2 / THREE.JS / WEBGPU, RESET RENDERER, THREE PATH, SCREENSHOTS) is js/perf/renderer-picker.js. */
const GfxQuality = (function () {
  "use strict";

// userTier is a FLOOR on the COST shedding ladder in js/perf/governor.js:
//   0 nothing pinned off · 1 env probe · 2 +lamp shadow/dry SSR · 3 +car shadow; wet SSR uses a smaller budget
// Look-defining post (bloom / SSAO / god rays / contact / lamp volumetrics)
// reads PerfGov.lookPostShed() — true at measured/crash tier 4 OR on GRAPHICS:
// LOW (userTier 4). autoTier() stays free of the user floor so wet-road SSR
// can keep a reduced budget on LOW and the lighting-tuner "why off" note can
// still name a measured shed; pinning look post via autoTier alone left LOW
// slower than MEDIUM on iPhone WebGPU (BrowserStack 2026-10-21).
// ULTRA and HIGH share tier 0 deliberately: both mean "let the governor
// decide". They differ in BOOT-TIME detail: MSAA, and on a desktop TLX bigger
// shadow maps, 16× anisotropy, the env probe and a 2× rival LOD reach. A separate AUTO stop would be
// indistinguishable from ULTRA and is omitted rather than shipped as a lie.
//
// PHONE CAP (D·IP1, BrowserStack 2026-10-21): ULTRA on a real iPhone 15 averaged
// 24.5 fps / 14.1 1% low with no recovery at renderScale 1.0. Phones therefore
// never offer ULTRA — the row shows it disabled with a note, set()/init clamp
// it to HIGH (same tier floor, memory-safe boot), and a weak phone (no WebGPU /
// low deviceMemory; iPhone 13 idle ~25 fps on MEDIUM) defaults to LOW.
// DPR is a different cap. A phone still boots at 1.5 (tlx.js dprCapFor, glx.js
// resize). Since #5222, GRAPHICS HIGH lifts that to 2 and RESOLUTION MAX may
// raise it to the device DPR, at most 3. Not "1.5 with no exception".
// TV (#10770): LOW plus the TV levers, listed and defaulted on a TV only (InputBindings.tv.on). Every reader of
// current() sees "low" (the 128 px pack, no lens droplets); tvTier() adds MSAA, shadow / env map sizes and the rival
// reach off (option), the shorter car LOD cuts (LodLadder.car) and DPR 1 (js/ui/scale.js). Off a TV it is LOW.
const PRESETS = [
  { id: "tv",     label: "TV",     tier: 4, mobileHigh: !1 },
  { id: "low",    label: "LOW",    tier: 4, mobileHigh: !1 },
  { id: "medium", label: "MEDIUM", tier: 2, mobileHigh: !1 },
  { id: "high",   label: "HIGH",   tier: 0, mobileHigh: !1 },   // !1 is false; pays the eager wall for fogVol
  { id: "ultra",  label: "ULTRA",  tier: 0, mobileHigh: !0 },
  { id: "extreme", label: "EXTREME", tier: 0, mobileHigh: !0 },
  { id: "apex", label: "APEX", tier: 0, mobileHigh: !0 },
];
// DESKTOP DETAIL (docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md): 0 = HIGH and below, and every phone; 1 = ULTRA;
// 2 = EXTREME. A BOOT-TIME value (the flip reloads). FEATURES maps each extra to the level that turns it on;
// apex26.gfxx.<name> = 0 / 1 forces one off / on (A/B), and the governor sheds extras from the END of SHED_ORDER
// before it touches tier 1. Every consumer asks feature(name) and keeps today's path when it answers false.
// LOD LADDER (#6547 step 2, #7919 m10): THE table of what each tier builds. Tier rows (preset → boot DETAIL level,
// rival reach × as FieldLod.init reads it), the band names LodSelect will pick (#6547 §2.2), and the build-time
// scenery flags a track build reads (FEATURES level; phone: a phone may opt in, one Graphics details row each).
// DETAIL, FEATURES's scenery rows, phoneEffects's scenery rows and TrackDetail.NAMES are DERIVED from it.
// `car` is the FieldLod metre table (#6547 step 4): the same reference-lens cuts, plus the two car-draw
// distances that were never on T (brake ring 40, flare 240). quality-preset-phone pins each to its old literal.
const F = Object.freeze;
const LodLadder = F({
  bands: F(["hero", "near", "mid", "far", "sil", "cull"]),
  tiers: F([["low", 0, 1], ["medium", 0, 1], ["high", 0, 1], ["ultra", 1, 2], ["extreme", 2, 2]].map(([id, detail, reach]) => F({ id, detail, reach }))),
  scenery: F(["crowd3d", "treesHi", "kerbProfile", "farTerrain", "density", "propsHi"].map(name => F({ name, level: 2, phone: !0 }))),
  nearM: F([40, 45, 45]),
  // A getter: the TV tier's cuts sit closer (fewer wheel, flap, decal and shadow-caster draws). FieldLod reads it at
  // race-bundle eval, after the store exists; off the TV tier it is the same frozen table.
  get car() { return tvTier() ? CAR_TV : CAR; },
});
const CAR = F({ wheel: 50, flaps: 80, flame: 60, decal: 120, far: 250, shadow: 50, mirror: 6, ring: 40, flare: 240 });
const CAR_TV = F({ wheel: 25, flaps: 40, flame: 30, decal: 60, far: 120, shadow: 20, mirror: 3, ring: 20, flare: 120 });
// The Graphics details rows the TV tier pins off (no user override can lift them there: a TV row would need a reload).
const TV_OFF = new Set(["msaa", "sunMap", "carMap", "envMap", "envProbe", "anisotropy", "rivalLod"]);
function tvDevice() { return typeof InputBindings !== "undefined" && !!InputBindings.tv?.on; }
// The stored preset, or this device's default before one is stored; read per call (boot-time readers run before init).
function tvTier() {
  if (!tvDevice()) return false;
  try { const st = gstore(); return ((st && st.get("gfxPreset", null)) || "tv") === "tv"; } catch (_) { return false; }
}
const DETAIL = Object.fromEntries(LodLadder.tiers.filter(t => t.detail).map(t => [t.id, t.detail]));
const FEATURES = F({
  mirrorHi: 1, ssaoHi: 1, raysHi: 1, superSample: 1, liveryHi: 1, meshHi: 1,
  csm: 2, lampShadows: 2, traa: 2, gtao: 2, ssgi: 2, ssrHi: 2, hdrOut: 2, lightsHi: 2, skyAtmo: 2,
  matDetail: 2, packHd: 2, envAll: 2, heroCar: 2, ...Object.fromEntries(LodLadder.scenery.map((s) => [s.name, s.level])),
  carSurf: 2, garageHi: 2, crewHi: 2, closeLayers: 2, wearMask: 2,   // #6509: TLX only (tsl-surface.js)
  dof: 3, motionBlur: 3, ss2x: 3,   // level 3 is CINEMA: EXTREME while setCinema(true) (replay / photo / garage)
});
// APEX (#7411, D-050): the opt-in desktop tier above EXTREME. It is STORED as gfxPreset "extreme" plus gfxApex
// true, so every reader of the preset or of detail() (GLX, WGX, the track build, MSAA) sees exactly EXTREME and no
// level is renumbered. The extras named here are on only while that flag is set or their Graphics details row says
// On, never on a phone, and consumed only by TLX on a desktop-class adapter (tlx.js _apexTier). A boot snapshot.
// rainHi (#7919 A5a): heavier rain streaks in js/fx/particles.js, same drop count and pool (all backends draw them).
// lampGlareHi (#7919 m2): a 4-point starburst on lamp halos, TLX glow pass (tsl-fx.js).
// cloudShadowHi (#7919 m3): TLX ground shade samples the sky's cloud field (tsl-lit.js).
// shadowUhd (#7919 m6): smoother sun and car shadows — 16 blocker taps, 16 far / 24 near sun taps, 8 car taps (tsl-lit.js). TLX only, and only with float32-filterable (tlx-shadow.js).
// cloudsVol (#7919 m8a): TLX sky marches that same deck (tsl-sky.js). The flat grade stays (m8b).
// lensWaterHi (#7919 m5b): rain on the lens refracts from every onboard camera (droplets.js, visor-optics.js).
// fogVol (#7919 m7): the god-ray march adds the scene fog and, past the near sun map, the far cascades (tlx-post.js).
// wetHi (#7919 m4, D6 A): TLX wet road: film ripples, sharp puddle mirror vs a blurred film (tsl-lit.js, tsl-post.js).
// F, not Object.freeze: this eager file's wall has no slack.
const APEX = F({ contactSS: 1, aerialPersp: 1, rainHi: 1, lampGlareHi: 1, cloudShadowHi: 1, shadowUhd: 1, cloudsVol: 1, lensWaterHi: 1, fogVol: 1, wetHi: 1 });
let _apex;
function apexStored(st = gstore()) { return !!st && st.get("gfxPreset", null) === "extreme" && st.get("gfxApex", false) === true; }
function apexPreset() { return _apex === undefined ? (_apex = apexStored()) : _apex; }
// Blocked on a phone and once a renderer is installed that does not say apexTier (GLX, WGX, TLX off a desktop-class
// adapter); unknown (pre-boot, a harness) is not a no. refresh() repaints the row when the Graphics page opens.
function apexBlocked() { const g = globalThis.GLX; return phoneDetail() || (!!g && g.apexTier !== true && (g.apexTier === false || !!g.backend)); }
// HD DELIVERY (#7919 C0): THE ONE GATE to assets/hd/. Every HD loader asks hdUrl(rel) and loads today's asset on null.
// Open only on APEX (stored, read at boot) with the installed renderer saying apexTier (TLX on a desktop-class adapter)
// and no phone signal (GLX.isMobile or an iPhone UA). tests/specs/hd-delivery.spec.js proves
// a phone never fetches the directory; sw.js never precaches or caches it.
const HD_DIR = "assets/hd/";
function hdDelivery() {
  const g = globalThis.GLX;
  return !phoneDetail() && !isIPhone() && !!g && g.apexTier === true && apexPreset();
}
function hdUrl(rel) {
  return typeof rel === "string" && rel && !/^\/|\.\.|:/.test(rel) && hdDelivery() ? HD_DIR + rel : null;
}
const SHED_ORDER = F(["lightsHi", "raysHi", "ssaoHi", "gtao", "ssrHi", "superSample", "ssgi"]);
let _detail = -1, _shed = 0, _cinema = false;
function detail() {
  if (_detail >= 0) return _detail;
  let d = 0;
  try {
    const st = gstore();
    if (st && !phoneDetail()) {
      d = DETAIL[st.get("gfxPreset", null)] || 0;
      // A/B and the GPU census (its `ls` input takes no quoted value): apex26.gfxDetail = 0 / 1 / 2 forces the level.
      const o = st.raw("apex26.gfxDetail");
      if (o === "0" || o === "1" || o === "2") d = +o;
    }
  } catch (_) { d = 0; }
  return (_detail = d);
}
// Player overrides are a boot snapshot: changing several controls never rebuilds half a scene.
// Desktop scene experiments stay opt-in until their frame cost has been measured on hardware.
const optInEffects = new Set(["garageProbeParallax", "rainCurtains", "rivalLiveryLod", "circuitSurfaces", "tyreWearVisual"]);
const automaticEffects = new Set(["adaptiveModels", "brakeLightSpill", "gravelDebris"]);
let tierIsAutomatic;
const phoneEffects = new Set(["garageProbeParallax", "anisotropy", "skyAtmo", "meshHi", "heroCar", "rivalLod", "garageHi", "crewHi",
  ...LodLadder.scenery.filter((s) => s.phone).map((s) => s.name)]);
function phoneDetail() { return typeof GLX !== "undefined" && GLX.isMobile; }
function supportsOption(name) { return !phoneDetail() || phoneEffects.has(name); }
function choicesKey() { return phoneDetail() ? "gfxPhoneFeatureOverrides" : "gfxFeatureOverrides"; }
let choices;
function overrides() {
  if (!choices) choices = gstore()?.get(choicesKey(), {}) || {};
  return choices;
}
function option(name, fallback) {
  if (TV_OFF.has(name) && tvTier()) return false;
  if (!supportsOption(name)) return fallback;
  const value = overrides()[name];
  return typeof value === "boolean" ? value : fallback;
}
function needsBundle() {
  if (phoneDetail()) return option("heroCar", false);
  return detail() >= 2 || option("rivalLiveryLod", false) || Object.keys(overrides()).some(n => FEATURES[n] >= 2 && overrides()[n] === true);
}
function feature(name, building = false, ignoreShed = false) {
  if (automaticEffects.has(name)) {
    if (phoneDetail()) return !1;
    if (tierIsAutomatic == null) {
      const id = gstore()?.get("gfxPreset") || defaultId(phoneDetail());
      tierIsAutomatic = (presetById(id) || current()).tier === 0;
    }
    return option(name, tierIsAutomatic);
  }
  if (optInEffects.has(name)) return option(name, false);
  if (APEX[name]) {
    if (phoneDetail()) return !1;
    try {
      const o = gstore()?.raw("apex26.gfxx." + name);
      return o === "0" ? false : o === "1" || option(name, apexPreset());
    } catch (_) { return false; }
  }
  // Before the row test: a lab name with no row (cloudsVolSkip, #14257) answers only to its override.
  try { const o = gstore() && gstore().raw("apex26.gfxx." + name); if (o === "0") return false; if (o === "1") return true; } catch (_) { /* no override */ }
  const need = FEATURES[name];
  if (!need) return !1;
  const have = detail() + (_cinema && detail() >= 2 ? 1 : 0);
  if (!option(name, have >= need) || (need === 3 && !_cinema && !building)) return false;
  const i = SHED_ORDER.indexOf(name);
  return ignoreShed || i < 0 || i < SHED_ORDER.length - _shed || _holdExtras();
}
// The preset rule of one Graphics details row (the "Use preset · On" text and its help line): the lowest preset
// that turns it on with no override and nothing shed — "high" | "ultra" | "extreme" | "cinema" (EXTREME in
// garage, photo and replay) | null (off at every preset, and every row on a phone). Options outside FEATURES are
// read at their consumer: detail() > 0 (msaa post.js/tlx.js, the _detailOpt maps tlx.js, rivalLod field-lod.js)
// or matDetail (the four material sub-rows, tlx.js); agx is null (its EXTREME switch is apex26.tlxAgx).
const PRESET_FROM = F({ msaa: 1, sunMap: 1, carMap: 1, envMap: 1, envProbe: 1, anisotropy: 1, rivalLod: 1,
  hexTiling: 2, wallBlend: 2, detailNormal: 2, gravelRelief: 2 });
const RULE_NAMES = [null, "ultra", "extreme", "cinema"];
function presetRule(name, mobile = phoneDetail()) {
  if (mobile || optInEffects.has(name)) return null;
  if (APEX[name]) return "apex";
  if (automaticEffects.has(name)) return "high";
  return RULE_NAMES[FEATURES[name] || PRESET_FROM[name] || 0] || null;
}
function presetDefault(name, presetId, mobile = phoneDetail()) {
  const from = presetRule(name, mobile), p = presetById(presetId);
  if (!from || !p) return false;
  if (from === "apex") return p.id === "apex";
  return from === "high" ? p.tier === 0 : (DETAIL[p.id === "apex" ? "extreme" : p.id] || 0) >= RULE_NAMES.indexOf(from === "cinema" ? "extreme" : from);
}
// The governor's upper ladder: n extras shed (0..SHED_ORDER.length), last in SHED_ORDER first.
function setShed(n) { _shed = Math.max(0, Math.min(SHED_ORDER.length, n | 0)); return _shed; }
function setCinema(on) { _cinema = !!on; return _cinema; }
// apex26.gfxHoldExtras = 1 keeps every extra on whatever the governor sheds (the GPU census, so a slow runner
// still proves gtao / ssgi / ssrHi / superSample ran). GfxQuality.holdExtras(true) writes it; read per call.
function _holdExtras() { try { const st = gstore(); return !!st && st.raw("apex26.gfxHoldExtras") === "1"; } catch (_) { return false; } }
function holdExtras(on) { const st = gstore(); if (st) st.rawSet("apex26.gfxHoldExtras", on ? "1" : ""); return !!on; }
// A/B from the console: GfxQuality.forceDetail(2) then reload; forceDetail(null) clears it.
function forceDetail(n) { const st = gstore(); if (st) st.rawSet("apex26.gfxDetail", n == null ? "" : String(n | 0)); return n; }
const PHONE_MAX_ID = "high";
const PHONE_ULTRA_NOTE = " — NOT ON PHONES";
const PHONE_CAP_TITLE = "ULTRA is capped on phones. HIGH is the ceiling.";
// EXTREME's extras are built for three.js on WebGPU (TLX); on WEBGL2 (GLX) or WGX nothing consumes them and the
// picture equals ULTRA. Desktop only: phones cap at HIGH (above). Same note style as PHONE_ULTRA_NOTE.
const EXTREME_NOTE = " — DESKTOP, THREE.JS WEBGPU";
const EXTREME_TITLE = "On WEBGL2 or WEBGPU (WGX) it looks like ULTRA.";
const APEX_NOTE = " — DESKTOP WEBGPU", APEX_BLOCKED_NOTE = " — NEEDS DESKTOP WEBGPU";
const APEX_TITLE = "APEX adds lighting and weather above EXTREME.";

let curId = "high";
let isMobile = false;
// The mounted GRAPHICS setting row (js/ui/setting-row.js); a harness without
// SettingRow keeps the one-button cycle, so the canary's stubs still drive it
let row = null;

// Every global here (GameStore, PerfGov, GLX, SettingRow, LightStore) is
// resolved at CALL time, never at eval: an eval-time read would make this
// file's shell position load-bearing and cost a HARD_EDGES pair, and every
// read happens from init() or a click, long after the shell has evaluated
function gstore() {
  return (typeof GameStore !== "undefined" && GameStore.store) || null;
}

function gfxButton() {
  return typeof document !== "undefined" ? document.getElementById("pm-gfx") : null;
}

function presetById(id) { return PRESETS.find(p => p.id === id) || null; }

function current() { return presetById(curId) || presetById("high"); }

// Phone-class devices (GLX.isMobile / touch UA) never boot the ULTRA memory
// tier. HIGH shares the tier-0 floor without flipping apex26.gfxHigh.
function maxId(mobile) { return mobile ? PHONE_MAX_ID : "extreme"; }

function capId(id, mobile) {
  const p = presetById(id);
  if (!p) return mobile ? "medium" : "high";
  if (p.id === "tv" && !tvDevice()) return "low";   // an imported TV preset off a TV
  if (!mobile) return p.id === "apex" && apexBlocked() ? "extreme" : p.id;   // set() only; a stored APEX keeps its flag
  const max = presetById(PHONE_MAX_ID);
  const maxIdx = PRESETS.indexOf(max);
  const idx = PRESETS.indexOf(p);
  return idx > maxIdx ? PHONE_MAX_ID : p.id;
}

// Older / weaker phones: iPhone 13 (iOS 18, WebGL) idled ~25 fps on MEDIUM in
// the 2026-10-21 BrowserStack suite. Every iPhone defaults to LOW before this
// check runs (defaultId's isIPhone() line), so only capable non-iPhone phones
// get MEDIUM. deviceMemory < 4 catches low-RAM Androids. A Node harness with no Navigator.prototype.gpu stays "capable" so
// the existing MEDIUM default tests keep their meaning; pass hint.weak to force.
function isWeakPhone(nav) {
  // `null` is an explicit "no navigator" (tests); only fall back to the
  // global when the argument is omitted.
  if (arguments.length === 0) {
    nav = typeof navigator !== "undefined" ? navigator : null;
  }
  if (!nav) return false;
  if (typeof nav.deviceMemory === "number" && nav.deviceMemory > 0 && nav.deviceMemory < 4) return true;
  // Own `gpu` key (test stubs, older Safari) wins. Otherwise only treat a
  // navigator with a userAgent as a real browser — a bare Node stub stays
  // "capable" so defaultId(true) keeps MEDIUM in harnesses.
  if (Object.prototype.hasOwnProperty.call(nav, "gpu")) return !nav.gpu;
  let ua = "";
  try { ua = String(nav.userAgent || ""); } catch (_) { return false; }
  if (!ua) return false;
  try { return !nav.gpu; } catch (_) { return true; }
}

// The owner iPhone setup pairs HIGH resolution with the LOW effects budget.
function isIPhone() {
  return typeof navigator !== "undefined" && /\biPhone\b/i.test(navigator.userAgent || "");
}
function defaultId(mobile, hint) {
  // Fire TV (#10261, #10770): a phone-class GPU (PowerVR GE9215) on WebGL2 at 1080p starts on TV, mobile or not.
  const tv = hint && typeof hint.tv === "boolean" ? hint.tv : tvDevice();
  if (tv) return "tv";
  if (!mobile) return "high";
  const s = gstore();
  const legacy = !!s && s.raw("apex26.gfxHigh") === "1";
  if (legacy) return PHONE_MAX_ID;
  if (isIPhone()) return "low";
  const weak = hint && typeof hint.weak === "boolean" ? hint.weak : isWeakPhone();
  return weak ? "low" : "medium";
}

// The preset's live half: the tier floor is the only part that can change
// without a reload — context AA, target formats and atlas sizes are decided at
// renderer init (see syncBootTier)
function applyLive() {
  const p = current();
  if (typeof PerfGov !== "undefined" && PerfGov.setUserTier) PerfGov.setUserTier(p.tier);
}

// The boot-time half: the mobile memory tier. Returns true only when the bit
// actually CHANGED — a switch that leaves it alone (LOW <-> MEDIUM, HIGH on
// desktop) must not cost the player a page load
function syncBootTier() {
  if (!isMobile) return false;
  const s = gstore();
  if (!s) return false;
  const want = current().mobileHigh;
  const have = s.raw("apex26.gfxHigh") === "1";
  if (want === have) return false;
  s.rawSet("apex26.gfxHigh", want ? "1" : "0");
  return true;
}

function label() { return `GRAPHICS: ${current().label}`; }

// `note` is appended to the CURRENT preset's label (" — RELOADING…" while a
// tier change reloads; " — FULLY APPLIES AFTER A RELOAD" mid-race). On phones
// ULTRA stays in the list but disabled, with PHONE_ULTRA_NOTE so the cap is
// visible in the row (SettingRow's third tuple slot).
function gfxValues(note) {
  return PRESETS.filter(p => p.id !== "tv" || tvDevice()).map(p => {
    let text = p.label;
    const phoneBlocked = isMobile && p.mobileHigh;
    if (phoneBlocked) text += PHONE_ULTRA_NOTE;
    else if (p.id === "extreme") text += EXTREME_NOTE;
    else if (p.id === "apex") text += apexBlocked() ? APEX_BLOCKED_NOTE : APEX_NOTE;
    if (note && p.id === shownId()) text += note;
    return phoneBlocked || (p.id === "apex" && apexBlocked()) ? [p.id, text, true] : [p.id, text];
  });
}

// An APEX this adapter cannot run shows (and behaves) as EXTREME; the flag stays stored and returns with the GPU.
function shownId() { return curId === "apex" && apexBlocked() ? "extreme" : curId; }
function gfxTitle(btn) {
  return isMobile ? PHONE_CAP_TITLE : ((btn.title ? btn.title + " " : "") + EXTREME_TITLE + " " + APEX_TITLE);
}
function paintGfx(note) {
  if (row) { SettingRow.paint(row, shownId(), gfxValues(note || "")); return; }
  const btn = gfxButton();
  if (btn) btn.textContent = label() + (note || "");
}

// The tap sound and the sentinel-disarming reload are RendererPicker's (js/perf/renderer-picker.js loads after
// this file but before any tap), one copy for both controls (#12623). A harness without the picker stays silent.
function picker(name) { return typeof RendererPicker !== "undefined" && RendererPicker[name] ? RendererPicker[name] : null; }
function uiSelect() { const f = picker("uiSelect"); if (f) f(); }

function inRace() {
  try {
    return typeof document !== "undefined" && !!document.body && document.body.dataset.race === "1";
  } catch (_) { return false; }
}

// Pack tier follows the preset off track only; while driving it waits for a pause or race end (#5561).
let packObs = null;
function driving() {
  if (!inRace()) return false;
  try { const pm = document.getElementById("pausemenu"); return !(pm && !pm.hidden); } catch (_) { return true; }
}
function syncPack() {
  if (typeof Assets === "undefined" || !Assets.followQuality) return false;
  if (!driving()) {
    if (packObs) { packObs.disconnect(); packObs = null; }
    return Assets.followQuality();
  }
  if (!packObs && typeof MutationObserver === "function") {
    packObs = new MutationObserver(() => { syncPack(); });
    const pm = document.getElementById("pausemenu");
    if (pm) packObs.observe(pm, { attributes: true, attributeFilter: ["hidden"] });
    packObs.observe(document.body, { attributes: true, attributeFilter: ["data-race"] });
  }
  return false;
}

function reloadSoon() { const f = picker("reloadSoon"); if (f) f(); }

function set(id, opts = {}) {
  const raw = presetById(id);
  if (!raw) return false;
  const p = presetById(capId(raw.id, isMobile));
  if (!p) return false;
  const prev = presetById(curId);
  curId = p.id;
  tierIsAutomatic = p.tier === 0;
  Log.info("game", `GfxQuality.set ${curId}` + (raw.id !== curId ? ` (capped from ${raw.id})` : ""));
  const st = gstore();
  if (st) {
    st.set("gfxPreset", curId === "apex" ? "extreme" : curId);
    if (curId === "apex" || st.get("gfxApex", false) === true) st.set("gfxApex", curId === "apex");
  }
  applyLive();
  try { if (typeof LightStore !== "undefined" && LightStore.reapply) LightStore.reapply(); } catch (_) { /* pre-boot: the first apply() resolves it */ }
  // ULTRA's boot-time detail: crossing it on a DESKTOP needs a reload too
  try { syncPack(); } catch (_) { /* optional pack */ }
  // TV's levers (MSAA, map sizes, DPR, car cuts) are boot-time too: crossing it reloads on any device class.
  const crossTv = !!prev && prev.id !== p.id && (prev.id === "tv" || p.id === "tv");
  const needsReload = syncBootTier() || crossTv || (!isMobile && !!prev && prev.id !== p.id && (prev.mobileHigh || p.mobileHigh));
  paintGfx(needsReload ? " — RELOADING…" : "");
  if (needsReload && !opts.noReload) {
    // In a race the preset is already live; the boot-tier half waits for the
    // next natural reload instead of ending the race here
    if (inRace()) { paintGfx(" — FULLY APPLIES AFTER A RELOAD"); return true; }
    reloadSoon();
  }
  return true;
}

function cycle() {
  // Skip phone-blocked ULTRA so the one-button fallback matches SettingRow.
  const live = PRESETS.filter(p => !(isMobile && p.mobileHigh) && !(p.id === "apex" && apexBlocked()) && (p.id !== "tv" || tvDevice()));
  const i = live.findIndex(p => p.id === shownId());
  return set(live[(i + 1) % live.length].id);
}

function mountControl() {
  const btn = gfxButton();
  if (!btn) return;   // shell without the button: the tier floor still applied
  const host = btn.parentNode;
  if (typeof SettingRow !== "undefined" && host && typeof host.replaceChild === "function" && !row) {
    const built = SettingRow.build("pm-gfx", "GRAPHICS", gfxValues(""));
    built.row.title = gfxTitle(btn);
    host.replaceChild(built.row, btn);
    row = built.row;
    SettingRow.wire(row, { values: gfxValues(""), read: () => shownId(), write: (v) => { set(v); uiSelect(); } });
    paintGfx("");
    return;
  }
  btn.hidden = false;
  btn.textContent = label();
  btn.title = gfxTitle(btn);
  btn.onclick = () => { cycle(); uiSelect(); };
}

function init() {
  Log.info("game", "GfxQuality.init");
  // GLX.isMobile is the device class, NOT GLX.mobileTier — the tier is already
  // downstream of apex26.gfxHigh (glx.js: mobileTier === isMobile),
  // so reading it would make the control's default depend on its own last
  // setting. The typeof guard is the standalone-harness fallback
  isMobile = typeof GLX !== "undefined" && !!GLX.isMobile;
  const st = gstore();
  const rawId = (st && st.get("gfxPreset", null)) || defaultId(isMobile);
  curId = capId(presetById(rawId) ? rawId : defaultId(isMobile), isMobile);
  tierIsAutomatic = current().tier === 0;
  // Persist the cap so a stored "ultra" on a phone does not keep reappearing
  // as the unresolved preference on the next boot
  if (st && rawId !== curId) st.set("gfxPreset", curId);
  if (st && curId === "apex") { st.set("gfxPreset", "extreme"); st.set("gfxApex", true); }   // an imported "apex"
  else if (!isMobile && apexStored(st)) curId = "apex";
  // RECONCILE THE BOOT TIER WITH THE PRESET. `apex26.gfxHigh` is read at BOOT
  // by glx.js, post.js and the audio engine, and was written ONLY by set() —
  // so any path that lands a gfxPreset without set() (a settings-file import)
  // left the two disagreeing, and a phone whose UI said MEDIUM booted on the
  // DESKTOP tier with nothing ever re-syncing it. Stable, not circular:
  // defaultId no longer returns ULTRA on phones (capped to HIGH), and HIGH
  // has mobileHigh false, so a leftover gfxHigh=1 is cleared here.
  // Takes effect on the next load, when those boot reads happen
  syncBootTier();
  applyLive();
  mountControl();
}

if (typeof document !== "undefined") {
  // docs/PERF-FINDINGS.md defer trap: !== "complete" preserves today's wait and stays correct under defer
  if (document.readyState !== "complete") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
}

// PRESETS / label stay module-local (UI + current() use them).
// cycle / PHONE_MAX_ID stay exported — unit seams (quality-preset-phone).
return {
  init, set, cycle, current: () => (curId === "tv" ? "low" : shownId()), tvTier, defaultId, refresh: () => paintGfx(""),
  maxId, capId, isIPhone, isWeakPhone, PHONE_MAX_ID, PHONE_ULTRA_NOTE, EXTREME_NOTE, APEX, apexBlocked, HD_DIR, hdDelivery, hdUrl,
  hasShedExtras: () => detail() > 0 || (!phoneDetail() && SHED_ORDER.some(name => overrides()[name] === true)),
  shedFeature: name => SHED_ORDER.includes(name) && feature(name, false, true) && !feature(name),
  detail, feature, option, presetRule, presetDefault, supportsOption, choicesKey, needsBundle, setShed, setCinema, forceDetail, holdExtras, shed: () => _shed, cinema: () => _cinema, FEATURES, SHED_ORDER, LodLadder,
};
})();
Object.freeze(GfxQuality);
