/* Apex 26 — adaptive-performance governor + mobile crash sentinel for
   js/game.js. Two-stage: (1) scale the 3D render resolution to hold 60 fps;
   (2) when the scale floor is hit, shed features one tier at a time (render()
   gates on PerfGov.tier()). The crash sentinel detects a jetsam/OOM kill (the
   in-race flag persisted at race start still set at the NEXT boot) and
   pre-degrades the governor with "strikes" that cleanly finished races pay
   back down. Renderer handle injected once via PerfGov.init(gfx).
   Must load BEFORE js/game.js (see index.html). */
const PerfGov = (function () {
  "use strict";

let _gfx = null;

// Why: docs/GOVERNOR-RATIONALE.md §gov-1.
let _frameEMA = 16.7;
// Why: docs/GOVERNOR-RATIONALE.md §gov-2.
let _govT = 0;            // frames since the last evaluation
let _govCool = 0;         // frames left in a post-step verify window
let _govCoolMs = 0;       // ms left before the governor may act again (wall clock)
let _autoRes = true;
let _downHold = 0;        // ms left on the recovery hold after a cut / refused climb
// Consecutive frames over SPIKE_MS. Reset by any in-budget frame and by
// sentinelArm(), so a fresh race never inherits a previous session's run.
let _slowRun = 0;
// Why: docs/GOVERNOR-RATIONALE.md §gov-3.
let _live = false;
// ms: 10 s … 2 min
const UP_BACKOFF_MIN = 10000;
const UP_BACKOFF_MAX = 120000;
// The most one frame may pay into a wall-clock counter: a 400 ms stall or a
// 60 s tab resume is one slow FRAME, not a spent cooldown.
const COOL_STEP_MAX_MS = 100;
let _upBackoff = UP_BACKOFF_MIN;   // wait before the next restore attempt after a refused climb
// Why: docs/GOVERNOR-RATIONALE.md §gov-4.
const CLIMB_SURVIVE_MS = 30000;
// Why: docs/GOVERNOR-RATIONALE.md §gov-5.
let _scaleCap = Infinity;
// The CONFIGURED ceiling, separate from the measured one above: the highest scale the resolution
// stage may climb to. 1 everywhere except a phone on RESOLUTION AUTO, where js/ui/scale.js sets
// 0.75 (#5227): AUTO there means "MED's sharpness, and the governor may drop pixels when the
// frame rate needs it". It is a setting, not a measurement, so nothing here expires or resets it.
let _resCeil = 1;
// Why: docs/GOVERNOR-RATIONALE.md §gov-6.
let _capProbeMs = CLIMB_SURVIVE_MS;
// Re-measuring the same ceiling is itself a hitch, so the probe is never more
// frequent than the backoff those refusals have already bought.
function _armCapProbe() { _capProbeMs = Math.max(CLIMB_SURVIVE_MS, _upBackoff); }
// A heavy section every lap, phone on RESOLUTION AUTO (#15624 G5). Why: docs/GOVERNOR-RATIONALE.md §gov-49.
const FUTILE_LOCK = 2;     // refused cuts before calm frames stop re-opening the scale lever
let _futileCuts = 0, _loadMs = 0;
function _resetTierWait() { _tierWaitMs = 0; _tierRetryMs = TIER_RETRY_MS; }
function _scaleLocked() { return _futileCuts >= FUTILE_LOCK && _phoneAuto(); }
// Infinity (setAutoRes, #16044 V5): a RESOLUTION change or photo mode ended the lock. Calm frames re-open the lever, and
// tick()'s 30 s retry stays until the next cut is judged. With the count at 0 there was no retry, and _scaleFutile stood.
function _calmShut() { return _scaleLocked() && _futileCuts < Infinity; }
let _sinceUp = -1;   // ms since the last accepted up-step; -1 when none is on probation
// The hold a cut earns. 10 s normally — enough for the EMA to settle before the
// restore gate can reopen. When the cut UNDOES a climb still on probation the
// two are one oscillation, not two independent readings, so it costs the same
// doubling patience a refused climb does (10 s, 20 s, 40 s … 2 min).
function _chargeCut() {
  if (_sinceUp < 0) return 10000;
  _sinceUp = -1;
  _upBackoff = Math.min(_upBackoff * 2, UP_BACKOFF_MAX);
  return _upBackoff;
}
// Why: docs/GOVERNOR-RATIONALE.md §gov-7.
const DEGRADE_CONFIRM = 2;
let _degradeArm = 0;
// Evaluations in a row over the degrade line (#7885: a shed after fewer is unconfirmed).
let _overRun = 0;
// Scale changes the governor has spent since race start — the first is prompt.
let _scaleMoves = 0;
// Why: docs/GOVERNOR-RATIONALE.md §gov-8.
let _scaleFutile = false;
// A phone on RESOLUTION AUTO (#15620 G1, G2). Why: docs/GOVERNOR-RATIONALE.md §gov-47.
function _phoneAuto() { return _autoRes && !!_gfx?.isMobile; }
const LOOK_FRAMES = 20;       // from the first miss to the second look
const LOAD_OVER = 1.2;        // ms over the 60 fps (or slower chosen) budget that make a frame slow; whole-ms stamps read 17, or 34 at 30 fps
const LOAD_SHARE = 0.5;       // share of recent drawn frames that are slow: at or above is load, below is a hitch
let _slowShare = 0;
// Same idea for the FEATURE ladder, after ALL remaining rungs were tested.
// A failed rung alone says nothing about later, independent features. Without
// a latch after exhaustion, the same ineffective ladder is retried forever and
// features strobe every ~8 s (on LOW post is already off; what is left to shed
// is mainly the wet-road reflection). Latched on a reverted DOWN step; released when headroom returns or the
// player changes preset (either changes what a step means).
let _tierFutile = false;

// PHONE SLOW LATCH (BrowserStack iPhone 15 deep profile 2026-10-22): JS was
// only 3.8–6.4 ms of 17–28 ms frames (GPU/fill-bound), yet the governor still
// restored to autoTier 0 once EMA looked calm at the shed quality — and the
// full look-post stack came back. A confirmed feature shed on a phone therefore
// latches for the rest of the RACE: the restore branch must not promote
// effects back. Cleared by clearStrikes / safeMode(false), when the player
// RAISES GRAPHICS (setUserTier to a lower rung) to opt back in, and at race
// start (sentinelArm): a slowdown measured on one circuit (heat, weather, a
// heavy scene) is not evidence about the next, so each race gets ONE climb
// back at once. A refused tier climb sets the latch again, so a still-hot phone is
// probed after 2, 4, 8 minutes, not every cooldown (clean-room fix 38, §gov-48).
let _phoneSlowLatch = false;
// A latched phone tries one climb again after this wait (#15624 G4). Why: docs/GOVERNOR-RATIONALE.md §gov-48.
const TIER_RETRY_MS = 120000;
let _tierWaitMs = 0, _tierRetryMs = TIER_RETRY_MS;
function _latchPhone() {
  _phoneSlowLatch = true;
  if ((_tierClimbTried || _perfTier <= _floorTier()) && _tierWaitMs <= 0) { _tierWaitMs = _tierRetryMs; _tierRetryMs *= 2; }
}
// #7501: the latch blocks restore only once this race tried a tier climb (§gov-22).
// #7500 row 7: the player's RESOLUTION MAX boost, given back at race start (§gov-39).
let _tierClimbTried = false, _dprBoostWant = 0;
// Why: docs/GOVERNOR-RATIONALE.md §gov-9.
let _computeBound = false;
let _floorMinMs = 16.7;
let _floorShadowMs = 16.7;
// Set by any frame below `_floorMinMs` (see tick): this episode has shown a
// cheap moment, so its steps' verify evidence is scene variance as much as
// device cost and the latch must not engage. Cleared when the episode ends —
// the restore branch, or race start. A §2au episode never sets it.
let _cheapSeen = false;

// Why: docs/GOVERNOR-RATIONALE.md §gov-10.
let _floorMs = 16.7;
const FLOOR_DOWN_A = 0.3;
const FLOOR_UP_A = 0.02;
const FLOOR_UP_A_BOUND = 0.002;   // §2au: the creep rate while _computeBound holds (see below)
// THE 30 HZ VERDICT, kept for the session (#15211). Why: docs/GOVERNOR-RATIONALE.md §gov-44.
const CAP_MS = 1000 / 30, CAP_NEAR = 1.5, CAP_OFF_RUN = 30, CAP_AHEAD_MS = 80;
let _capKey = null, _capDev = 20, _capOff = 0, _capAhead = 0, _capMenuMs = 0;   // _capKey: the settings a futile probe was measured under, or null
function _settingsKey() {
  let x = "";
  try { x = GfxQuality.detail() + Object.keys(GfxQuality.FEATURES).map(n => GfxQuality.option(n, "")).join(); } catch (_) { /* no upper ladder */ }
  return [_userTier, _autoRes ? "auto" + _resCeil : _gfx?.getRenderScale?.(), _dprBoostWant, x].join("|");
}
// True when the menus ran faster than 30 Hz since the last look: displayMs() only creeps UP at 30 (it holds still with no menu frame).
function _menusFaster() {
  const was = _capMenuMs;
  _capMenuMs = typeof RenderRate !== "undefined" && RenderRate.displayMs ? +RenderRate.displayMs() || 0 : 0;
  return _capMenuMs !== was && _capMenuMs <= Math.max(was, 17);
}
// Open the evaluation window at a budget (60 fps, or 30 while the verdict stands) with no step pending and no lever spent.
function _openWindow(ms) {
  _frameEMA = _evEMA = _floorMs = _floorMinMs = _floorShadowMs = ms;
  _capDev = 20; _capOff = _capAhead = 0;
  // An effects trial cut short (a restart mid-ladder) proved nothing: it goes back.
  if (_pendingVerify?.kind === "tier" && !_pendingVerify.up) { _perfTier = Math.min(_perfTier, _pendingVerify.prev); _autoShed = Math.min(_autoShed, _pendingVerify.shed); }
  _govT = 0; _govCool = 0; _govCoolMs = 0; _pendingVerify = null; _stallsTrimmed = 0;
  _sinceUp = -1; _scaleCap = Infinity; _capProbeMs = CLIMB_SURVIVE_MS;
  _scaleMoves = 0; _degradeArm = 0; _overRun = 0;
  // A futile ladder measured in a DRY race must not block the next (wet) race's shed.
  _tierFutile = false; _scaleFutile = false; _xFutile = false; _chaseFutile = false; _lodFutile = false; _chaseMiss = 0;
  _computeBound = false; _cheapSeen = false;
  _downHold = 0; _upBackoff = UP_BACKOFF_MIN;
  _slowShare = 0;
  _futileCuts = _loadMs = 0;
}
// Why: docs/GOVERNOR-RATIONALE.md §gov-11.
const SPIKE_MS = 100;
const SPIKE_RUN = 3;
const SLOW_CAP = 1000;
const DEGRADE_OVER = 2.3;      // degrade at floor+2.3
const RESTORE_WITHIN = 0.6;    // restore once the EMA is back within 0.6 of the floor

// Why: docs/GOVERNOR-RATIONALE.md §gov-12.
let _pendingVerify = null;   // last unverified scale, tier or extras step
const VERIFY_MARGIN = 0.5;
const VERIFY_COOL = 5000;   // ms: the wait after a step that made things worse
// Why: docs/GOVERNOR-RATIONALE.md §gov-13.
const STALL_TRIM = 2;
let _evEMA = 16.7;
let _stallsTrimmed = 0;   // this evaluation window

// Feature-shedding tiers: the governor's SECOND stage.
// Resolution scaling can't rescue costs that don't shrink with the render
// target: the per-frame car/lamp shadow depth passes, the env-probe world
// re-render, SSAO's three passes, the god-ray march, the SSR march. When the
// scale has already bottomed out and frames are STILL slow, shed features one
// tier at a time — cheapest visual loss first — and restore them only under
// clear sustained headroom at FULL resolution, so the ladder can't oscillate:
//   1  env probe off        (car paint falls back to the analytic sky mirror)
//   2  lamp spot shadow + SSR march off (dry sheens + car-paint; wet-road SSR survives)
//   3  car sun-shadow map off (the blob contact shadow remains) + reduced wet-road SSR
//   4  SSAO + god rays + bloom off; a measured 4 (autoTier) drops wet-road SSR

// UPPER LADDER (desktop ULTRA / EXTREME on TLX; inert at detail 0). Why: docs/GOVERNOR-RATIONALE.md §gov-42.
let _lodEnabled = false, _lodShort = false, _lodFutile = false;
let _xShed = 0, _xFutile = false;
function _xq() {
  try {
    return _gfx && _gfx.__tlx && typeof GfxQuality !== "undefined" && GfxQuality.hasShedExtras() ? GfxQuality : null;
  } catch (_) { return null; }
}
// The shed count one rung DOWN (d 1: the next count that drops an enabled extra) or UP (d -1: the previous
// count that restores one, or 0), or -1. Each extra is read at the count that still keeps it.
function _xStep(q, d) {
  try {
    const O = q.SHED_ORDER, m = O.length;
    for (let n = _xShed - (d < 0); n >= 0 && n < m; n += d) { q.setShed(n); if (q.feature(O[m - 1 - n]) || (d < 0 && !n)) return n + (d > 0); }
  } catch (_) { /* fall through: no rung */ } finally { try { q.setShed(_xShed); } catch (_) { /* restored */ } }
  return -1;
}
function _xSet(n) {
  const q = _xq(), before = _xShed;
  try { _xShed = q ? q.setShed(n) : 0; } catch (_) { _xShed = 0; }
  if (before !== _xShed && typeof document !== "undefined" && document.dispatchEvent)
    document.dispatchEvent(new Event("apex-graphics-shed"));
}
// A fresh (<= 2 s) TLX GPU timer reading in ms, or -1 (no gfx / no timer throws into the catch).
function _gpuMs() {
  try {
    const st = _gfx.gpuTimer(), v = st && st.on && st.sampleAgeMs >= 0 && st.sampleAgeMs <= 2000 ? +_gfx.gpuMs() : -1;
    return v > 0 && Number.isFinite(v) ? v : -1;
  } catch (_) { return -1; }
}
// Timestamp queries cost only while the upper ladder will read them (#7948 m2).
let _gpuTimerArmed = false;
function _gpuTimerConsumer() { return _live && !_tierHold && !!_xq(); }
function _syncGpuTimer() {
  const want = _gpuTimerConsumer();
  if (want === _gpuTimerArmed) return;
  _gpuTimerArmed = want;
  try { _gfx?.gpuTimer?.(want); } catch (_) { /* timing is optional */ }
}
// A 60 FPS target on a 144 Hz display permits 16.7 ms of draw work.
function _targetMs() { return typeof RenderRate !== "undefined" && RenderRate.targetBudgetMs ? +RenderRate.targetBudgetMs() || 0 : 0; }
function _drawBudgetMs() { return Math.max(_floorMs, _targetMs()); }
// One upper-ladder move: a shed (GPU-bound: timer >= 0.75 x EMA, or no timer) or a restore (GPU room: <= 0.7 x floor).
function _xMove(ev, up) {
  const q = !_tierHold && _xq();
  if (!q || (up ? _xShed <= 0 : _xFutile)) return false;
  const g = _gpuMs();
  if (g > 0 && (up ? g > _drawBudgetMs() * 0.7 : g < ev * 0.75)) return false;
  const n = _xStep(q, up ? -1 : 1);
  if (n < 0) return false;
  _pendingVerify = { kind: "xshed", prev: _xShed, ema: ev, up };
  _xSet(n);
  if (up) { _govCoolMs = 4000; _sinceUp = 0; } else { _govCool = 90; _downHold = _chargeCut(); }
  return true;
}

// DESKTOP REFRESH CHASE (#6417). Why: docs/GOVERNOR-RATIONALE.md §gov-43.
let _chaseFutile = false, _chaseMiss = 0;
const LADDER_60 = 1000 / 60;
function _chaseTarget() {
  if (_chaseFutile || !_autoRes || !_gfx || _gfx.isMobile || typeof RenderRate === "undefined" || !RenderRate.displayMs) return 0;
  const want = RenderRate.desktopTarget ? RenderRate.desktopTarget() : "display";
  if (want === "60") return 0;
  const ms = want === "120" ? Math.max(+RenderRate.displayMs() || 0, 1000 / 120) : +RenderRate.displayMs() || 0;
  return ms > 0 && ms < LADDER_60 - 2 ? ms : 0;
}
function _chaseFloor() {
  try {
    const p = _gfx.getPresentSize(), w = +window.innerWidth;
    if (p && p.width > 0 && w > 0) return Math.min(1, Math.max(0.5, w / p.width));
  } catch (_) { /* no size yet */ }
  return 1;
}
// The ladder's budget goes back to 60: a floor the chase dragged to the display's cadence would shed features for it.
function _chaseGiveUp() {
  _chaseFutile = true; _chaseMiss = 0; _scaleCap = Infinity; _armCapProbe();
  _floorMs = Math.max(_floorMs, LADDER_60); _floorShadowMs = Math.max(_floorShadowMs, LADDER_60);
}

// #7500 row 2 (decision b): on a phone with RESOLUTION pinned, a floor well above the refresh is the device at its
// limit (heat), not headroom; restoring features there buys the full stack back at half frame rate. Refresh: the
// 60 fps budget or a slower gated cadence (RenderRate.targetBudgetMs).
function _floorHold() {
  return !_keptUnproven && !_autoRes && !!_gfx && !!_gfx.isMobile && _floorMs > Math.max(LADDER_60, _targetMs()) + DEGRADE_OVER;
}

// The restore climb's top: _resCeil, or the backend's supersampling ceiling above 1 (§gov-42).
function _climbTop() {
  let m = 1;
  if (typeof _gfx?.maxRenderScale === "function") {
    try { m = +_gfx.maxRenderScale() || 1; } catch (_) { m = 1; }
  }
  return m > 1 ? Math.max(_resCeil, Math.min(2, m)) : _resCeil;
}

// Why: docs/GOVERNOR-RATIONALE.md §gov-14.
const SENT_ACTIVE = "apex26.raceActive";
// Set from tick(), which game.js only calls in race/count. loadTrackStepped
// arms SENT_ACTIVE for menu Home/flyby builds too (a reload during SCENE
// LOADING after Quali left the flag set). Without this, that reload counted
// as a jetsam kill and two of them pin tier 4 — shader warm then sits on the
// 30 s ceiling. A flag with no tick never entered a session.
const SENT_TICKED = "apex26.raceTicked";
const SENT_STRIKES = "apex26.crashStrikes";
// Why: docs/GOVERNOR-RATIONALE.md §gov-15.
const SENT_BUILD = "apex26.crashStrikesBuild";
// DIAGNOSTIC ONLY, and deliberately NOT build-keyed: a lifetime count of races
// that ended without a clean finish, plus the build the last one died on. The
// strike ledger above expires with the code because it drives the quality
// floor; this one has to outlive a deploy or it cannot answer "is this thing
// being killed at all", which is the first question any field report asks.
const SENT_SEEN = "apex26.crashSeen";
const SENT_SEEN_BUILD = "apex26.crashSeenBuild";
let _crashStrikes = 0;
let _dprCapped = false;   // init's capDpr(1) is live; _setCrashFloor lifts it once the strikes reach 0 (#7508)
let _raceTicked = false;   // this document already stamped SENT_TICKED
// Race time survived since the last arm. A quit, restart or circuit switch never
// reaches cleanRace(), so a minute of it pays one strike at the next race start
// (#7598, #7500 row 4): sampling maps and quitting no longer keeps the floor.
// Only arm(true) pays: a tab-hide disarms mid-race and the race resumes.
const STRIKE_PAY_MS = 60000;
let _cleanMs = 0;
function _payCleanTime() {
  if (_cleanMs >= STRIKE_PAY_MS && _crashStrikes > 0) {
    _crashStrikes--;
    GameStore.store.rawSet(SENT_STRIKES, String(_crashStrikes));
    _setCrashFloor();
  }
  _cleanMs = 0;
}
// Safe-mode floor the governor's restore path can't climb below. A clean race, or
// 60 s survived, pays a strike and lowers it in the same session. One strike
// starts with lamp-shadow/SSR-class features shed (tier 2), two or more shed the
// whole heavy post stack too (tier 4).
let _perfTierFloor = 0;
let _perfTier = 0;
// Why: docs/GOVERNOR-RATIONALE.md §gov-16.
let _autoShed = 0;
// Why: docs/GOVERNOR-RATIONALE.md §gov-17.
let _tierHold = false;
let _swGarageScaleSaved = null, _swGaragePreviewActive = false;
let _swRaceScale = null;
// Why: docs/GOVERNOR-RATIONALE.md §gov-18.
const OPEN_FRAMES = 600;   // ~10 s at 60 fps, ~20 s at 30
let _openN = 0;
let _openMax = 0;
let _openSlow = 0;
// Why: docs/GOVERNOR-RATIONALE.md §gov-19.
let _userTier = 0;
// The player's tier before the stall watchdog's forceLow(); handed back at the
// next race start (#7598, #7500 row 5). null = nothing forced.
let _forcedFrom = null;
// The combined floor nothing may restore below. Both terms are "shed AT LEAST
// this much": one because the device has been crashing, one because the player
// asked for it.
function _floorTier() { return Math.max(_perfTierFloor, _userTier); }

// One derived-floor adaptation, shared by the fast path and the slow-run path
// in tick(): pulled toward a faster sample at FLOOR_DOWN_A, crept toward a
// slower one at FLOOR_UP_A — or at FLOOR_UP_A_BOUND while §2au evidence holds,
// so a compute-bound device's budget cannot converge on its own slowness and
// close the ladder. `_floorMinMs` tracks the race's lowest observed floor.
function _floorStep(x) {
  _floorShadowMs += (x - _floorShadowMs) * (x < _floorShadowMs ? FLOOR_DOWN_A : FLOOR_UP_A);
  _floorMs += (x - _floorMs) * (x < _floorMs ? FLOOR_DOWN_A : (_computeBound ? FLOOR_UP_A_BOUND : FLOOR_UP_A));
  // §gov-45: the budget never rises past its value at the cut while that cut is being verified, nor past 30 fps on a phone.
  if (_dprWait || (_pendingVerify && !_pendingVerify.up)) _floorMs = Math.min(_floorMs, _floorAtCut);
  else {
    if (_floorMs > CAP_MS && _gfx?.isMobile) _floorMs = Math.min(_floorMs, _slowestCapMs());
    _floorAtCut = _floorMs;
  }
  if (_capKey !== null && _floorMs < CAP_MS) _floorMs = CAP_MS;   // §gov-44: a catch-up frame is not a faster display
  if (_floorMs < _floorMinMs) _floorMinMs = _floorMs;
}
// The slowest interval a phone's clock is held at from outside: 30 Hz, or the player's own render rate.
// Anything slower is overload. Why: docs/GOVERNOR-RATIONALE.md §gov-45.
function _slowestCapMs() { return Math.max(CAP_MS, _targetMs()); }
// Sheds kept through an overload without proof that they help; _floorHold() must not keep those.
let _keptUnproven = false;
let _floorAtCut = 16.7;   // the budget when the pending cut was taken
// Every cut was refused at `ema`. An overloaded phone goes to the smallest scale anyway; true = overloaded.
function _keepOverload(ema) {
  if (!_gfx.isMobile || !(ema > _slowestCapMs() + DEGRADE_OVER)) return false;
  const now = _gfx.getRenderScale ? _gfx.getRenderScale() : 1;
  if (_autoRes && now > 0.5 && _gfx.setRenderScale(0.5)) { _scaleCap = Math.min(_scaleCap, now); _armCapProbe(); _scaleMoves++; }
  return true;
}
// Take one effects rung on probation, judged against `ema`. False when the ladder has nothing left to try.
function _tierStep(ema, confirmed) {
  if (_tierHold || _tierFutile || _perfTier >= 4 || _perfTierFloor >= 4) return false;   // a crash floor of 4 has already shed everything this ladder can
  _pendingVerify = { kind: "tier", prev: _perfTier, shed: _autoShed, ema, confirmed };
  _perfTier = Math.min(4, Math.max(_perfTier, _floorTier()) + 1); _autoShed++; _govCool = 90; _downHold = _chargeCut();
  return true;
}
// Both ladders answered "no help": the scale is refused, at its floor or pinned, and no effects rung is left.
function _leversSpent() {
  const scaleSpent = !_autoRes || (_scaleFutile && !(_scaleLocked() && _loadMs >= 0)) || !(_gfx?.getRenderScale?.() > 0.52);
  return scaleSpent && !_tierHold && (_tierFutile || _perfTier >= 4 || _perfTierFloor >= 4);
}
// §2au evidence arrived: judge the rest of this episode against the budget the
// device had when it began, not the one its slowness has since negotiated.
function _latchBound() {
  if (_computeBound || _cheapSeen) return;
  _computeBound = true;
  if (_floorMinMs < _floorMs) _floorMs = _floorMinMs;
}

// GRAPHICS HIGH (tier 0, no crash floor) lifts a phone's DPR cap 1.5 -> 2 (#5222). Confirmed misses take it back,
// one step, once a race (#15770). Why: docs/GOVERNOR-RATIONALE.md §gov-46.
let _dprKey = null, _dprSpent = false, _dprWait = false;   // settings the drop was made under or null; used this race; first miss seen (DPR or first scale cut)
function _syncPresetDpr() {
  return !!_gfx && typeof _gfx.setDprPreset === "function" && _gfx.setDprPreset(_floorTier() === 0 && _dprKey === null ? 2 : 0);
}
function _presetDprBack() {
  if (_dprKey === null) return;
  if (_pendingVerify?.kind === "dpr") _pendingVerify = null;
  _dprKey = null; _syncPresetDpr();
}
function _canDropDpr() {
  return !_dprSpent && !_tierHold && !_autoRes && !!_gfx?.isMobile && !!_gfx.setDprPreset && _floorTier() === 0
    && !(_gfx.getRenderScale?.() < 0.98) && !(_gfx.getDprBoost?.() > 0);
}
function _dropDpr() {
  if (!_canDropDpr()) return false;
  _dprSpent = true; _dprKey = _settingsKey();
  if (!_syncPresetDpr()) return false;   // TLX: the cap did not move, so there is nothing to verify
  _govCool = 30; _downHold = _chargeCut();
  Log.warn("gfx", "GRAPHICS HIGH: frame budget missed, sharpness 2x to 1.5x for this race");
  return true;
}
function init(gfx) {
  Log.info("game", "PerfGov.init");
  _gfx = gfx;
  _lodShort = _lodFutile = false;
  _lodEnabled = false;
  try { _lodEnabled = !!gfx && !gfx.isMobile && gfx.backend !== "webgpu" && GameStore.store.raw("apex26.gfxx.lodReach") === "1"; } catch (_) { /* storage unavailable: default reach */ }
  try { setThermalDrift(GameStore.store.raw("apex26.thermalDrift") === "1"); } catch (_) { /* storage blocked: off */ }
  // Any phone, whatever its GRAPHICS preset (mobileTier === isMobile): it needs
  // the crash sentinel + conservative restart.
  // Desktop stays isMobile=false, so the test suite never enters safe mode.
  if (gfx && gfx.isMobile) {
    const st = GameStore.store;   // raw lane: bare strings, read live, never throws
    const build = String((typeof window !== "undefined" && window.__APEX_BUILD) || 0);
    if (st.raw(SENT_ACTIVE) === "1" && st.raw(SENT_TICKED) === "1") {
      st.rawSet(SENT_SEEN, String((parseInt(st.raw(SENT_SEEN), 10) || 0) + 1));
      st.rawSet(SENT_SEEN_BUILD, st.raw(SENT_BUILD) || "?");
    }
    if (st.raw(SENT_BUILD) !== build) {
      // Why: docs/GOVERNOR-RATIONALE.md §gov-20.
      st.rawSet(SENT_BUILD, build);
      st.rawSet(SENT_STRIKES, "0");
      st.rawDel(SENT_ACTIVE);
      st.rawDel(SENT_TICKED);
    }
    _crashStrikes = Math.min(4, parseInt(st.raw(SENT_STRIKES), 10) || 0);
    if (st.raw(SENT_ACTIVE) === "1") {
      // Only a session that presented a race/count frame is a crash. A menu
      // world build (Home circuit after Quali, race-settings flyby) arms the
      // same flag and a reload mid-build must not spend a strike.
      if (st.raw(SENT_TICKED) === "1") {
        _crashStrikes = Math.min(4, _crashStrikes + 1);
        st.rawSet(SENT_STRIKES, String(_crashStrikes));
      }
      st.rawDel(SENT_ACTIVE);
    }
    st.rawDel(SENT_TICKED);
  }
  _perfTierFloor = _floorFromStrikes(_crashStrikes);
  _perfTier = _perfTierFloor;
  _autoShed = 0;
  _dprKey = null; _dprSpent = _dprWait = false;
  _syncPresetDpr();
  _phoneSlowLatch = false;
  _xShed = 0; _xFutile = false;
  _gpuTimerArmed = false;
  _syncGpuTimer();
  // Two strikes: the phone was killed twice, so boot with the smallest backing store too (TLX reads this after create; GLX has no capDpr).
  _dprCapped = _crashStrikes >= 2 && !!gfx && !!gfx.isMobile && typeof gfx.capDpr === "function";
  if (_dprCapped) gfx.capDpr(1);
}

// ONE owner for the strikes -> floor mapping, shared by init and cleanRace(), so
// paying a strike down moves the floor with the counter (see cleanRace()).
function _floorFromStrikes(n) { return n >= 2 ? 4 : (n >= 1 ? 2 : 0); }

// Why: docs/GOVERNOR-RATIONALE.md §gov-21.
function sentinelResume() {
  // Why: docs/GOVERNOR-RATIONALE.md §gov-40.
  _sinceUp = -1;
  if (!_gfx || !_gfx.isMobile) return;
  GameStore.store.rawSet(SENT_ACTIVE, "1");
}
function sentinelArm(on) {
  if (on) _payCleanTime();
  if (on && _forcedFrom !== null) setUserTier(_forcedFrom);   // before the cooldown reset below
  // Why: docs/GOVERNOR-RATIONALE.md §gov-22.
  if (on) { if (_menusFaster() || _capKey !== _settingsKey()) _capKey = null;
            _slowRun = 0; _openN = 0; _openMax = 0; _openSlow = 0;
            // Evaluation and verification state is race-local too. A quality
            // change late in the previous race can leave a five-second
            // cooldown behind; carrying it across the menu spends the next
            // race's only opening window while the derived floor catches the
            // slow frame cost. A provisional verdict from the previous circuit is
            // equally invalid against the new race's reset averages.
            _openWindow(_capKey === null ? 16.7 : CAP_MS);
            // A short LOD reach and a refused drift step's retry wait are last race's verdicts too (#12609 G1).
            _lodShort = false; _driftRetryMs = 0;
            _phoneSlowLatch = false; _tierClimbTried = false; _resetTierWait();
            _dprSpent = _dprWait = false; _presetDprBack();
            if (_dprBoostWant && _gfx && _gfx.setDprBoost) _gfx.setDprBoost(_dprBoostWant);
  } else { _live = false; _syncGpuTimer(); }   // §2au verdicts are race-local too
  if (!_gfx || !_gfx.isMobile) return;
  if (on) {
    _raceTicked = false;
    GameStore.store.rawDel(SENT_TICKED);
    GameStore.store.rawSet(SENT_ACTIVE, "1");
  } else {
    _raceTicked = false;
    GameStore.store.rawDel(SENT_ACTIVE);
    GameStore.store.rawDel(SENT_TICKED);
  }
}
function cleanRace() {
  _cleanMs = 0;   // the finish pays below; the same race must not pay twice
  sentinelArm(false);
  if (_crashStrikes > 0) {
    _crashStrikes--;
    GameStore.store.rawSet(SENT_STRIKES, String(_crashStrikes));
    // Why: docs/GOVERNOR-RATIONALE.md §gov-23.
    _setCrashFloor();
  }
}

// Why: docs/GOVERNOR-RATIONALE.md §gov-41.
function _setCrashFloor() {
  const prev = _perfTierFloor;
  _perfTierFloor = _floorFromStrikes(_crashStrikes);
  if (_perfTierFloor < prev && _perfTier > _perfTierFloor) { _perfTier = _perfTierFloor; _autoShed = 0; }
  if (_perfTierFloor !== prev) _syncPresetDpr();
  if (_dprCapped && _crashStrikes === 0) { _dprCapped = false; _gfx.capDpr(0); }
}

// Bounded raw-frame history supplements the EMA: occasional hitches must not
// disappear from diagnostics just because the next second was smooth.
const frameHistory = new Float64Array(2048);
let frameCursor = 0, frameCount = 0, droppedSimS = 0, physicsSteps = 0;
const _frameSort = new Float64Array(frameHistory.length);
// Bench window: history only, ThermalDrift survives. Race start: both.
function resetFrameHistory() { frameCursor = 0; frameCount = 0; droppedSimS = 0; physicsSteps = 0; }
function resetFrameStats() { _drift?.reset(); resetFrameHistory(); }
function recordSimulation(steps, dropped) {
  physicsSteps += Math.max(0, steps || 0); droppedSimS += Math.max(0, dropped || 0);
}
function frameStats() {
  _frameSort.set(frameHistory.subarray(0, frameCount));
  const a = _frameSort.subarray(0, frameCount).sort();
  const q = p => a.length ? a[Math.ceil((a.length - 1) * p)] : 0;
  return { frames: a.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), maxMs: q(1),
    droppedSimS, physicsSteps, windowFrames: frameHistory.length };
}

// Why: docs/GOVERNOR-RATIONALE.md §gov-24.
function _ageClocks(stepMs) {
  // Clamped at 0: the restore gate below tests `_downHold === 0`, and a ms
  // decrement overshoots where a frame count landed exactly.
  if (_downHold > 0) _downHold = Math.max(0, _downHold - stepMs);   // recovery hold runs down in wall time
  if (_tierWaitMs > 0) _tierWaitMs = _slowShare < LOAD_SHARE ? _tierWaitMs - stepMs : _tierRetryMs / 2;   // load restarts the whole wait
  // The survival clock runs on the same wall time as the holds, and for the
  // same reason: a promise made in seconds must not run twice as fast on a
  // 120 Hz display. Before the cooldown returns below, so a climb keeps ageing
  // while the governor is not evaluating. Reaching the window means the climb
  // was real — release the patience the refusals bought and stop watching it.
  if (_sinceUp >= 0 && (_sinceUp += stepMs) >= CLIMB_SURVIVE_MS) { _sinceUp = -1; _upBackoff = UP_BACKOFF_MIN; }
  // Headroom has to be UNBROKEN to age the ceiling: any frame back over the
  // restore threshold restarts the two minutes, so a device that is merely
  // between heavy sections never probes its way back up.
  if (Number.isFinite(_scaleCap)) {   // §gov-42: a measured cap may exceed 1
    // §2au: headroom is judged against the SUSTAINED floor (the shadow, which
    // never rewinds) — against the held floor a plateaued EMA would read as
    // "still missing" forever and the ceiling could never age out.
    if (_frameEMA < Math.max(_drawBudgetMs(), _floorShadowMs) + RESTORE_WITHIN) {
      if ((_capProbeMs -= stepMs) <= 0) { _scaleCap = Infinity; _armCapProbe(); }
    } else if (!_phoneAuto() || _slowShare >= LOAD_SHARE) _armCapProbe();   // a hitch only pauses it (§gov-47)
  }
  if (_govCoolMs <= 0) return false;
  _govCoolMs = Math.max(0, _govCoolMs - stepMs);
  return true;   // was cooling: no evaluation this frame
}

let _ticks = 0;
function tick(dtMs, drawn) {
  _ticks++;   // ticks(): game.js calls tick() only on race/count frames past every hold (paused, restart, mirror prep, program warm)
  // First race/count sample: the session existed. Menu loadTrackStepped arms
  // SENT_ACTIVE but never reaches here (game.js gates tick on race/count).
  if (!_raceTicked && _gfx && _gfx.isMobile) {
    _raceTicked = true;
    try { GameStore.store.rawSet(SENT_TICKED, "1"); } catch (_) { /* storage blocked: next boot will not count this session */ }
  }
  // Skipped rAF = vsync interval, not a frame cost.
  if (drawn !== false && Number.isFinite(dtMs) && dtMs > 0) {
    frameHistory[frameCursor] = dtMs; frameCursor = (frameCursor + 1) % frameHistory.length;
    frameCount = Math.min(frameHistory.length, frameCount + 1);
  }
  // Why: docs/GOVERNOR-RATIONALE.md §gov-25.
  _live = true;
  _syncGpuTimer();
  // A zero / negative / NaN interval is a stamp artefact (pause -> resume: lastFrame is set in a handler, so the next rAF stamp can be earlier), not a frame: fed to the EMA and the derived floor it drags the floor under every healthy frame and trips a spurious step-down (then a revert). The history above already skips it.
  if (!(dtMs > 0)) return;
  const stepMs = Number.isFinite(dtMs) ? Math.min(dtMs, COOL_STEP_MAX_MS) : 16.7;
  _cleanMs += stepMs;
  // Thermal windows age on every active interval, but skipped rAFs are not cost evidence.
  const driftDue = _drift?.feed(drawn !== false && dtMs < SPIKE_MS ? dtMs : 0, dtMs);
  if (drawn === false) { _ageClocks(stepMs); return; }   // see _ageClocks
  // A refused drift step is latched for one drift window: RenderRate.state() allocates, and `due` holds until stepped().
  if (driftDue && dtMs < SPIKE_MS) {
    if (_driftRetryMs > 0) _driftRetryMs -= stepMs;
    else if (_drift.cap() || driftStep()) { _driftRetryMs = 0; _drift.stepped(); }
    else _driftRetryMs = ThermalDrift.WINDOW_MS;
  }
  // Before any smoothing: the opening window wants the raw frame, spikes and
  // all, because a spike in the first seconds IS the thing being reported.
  if (_openN < OPEN_FRAMES) {
    _openN++;
    if (dtMs > _openMax) _openMax = dtMs;
    if (dtMs > _floorMs * 2) _openSlow++;
  }
  // §2au release: a frame below the race's best cadence (`_floorMinMs`) is a
  // cheap moment — the device just demonstrated its budget is intact, so any
  // compute-bound verdict from earlier steps is spent. A §2au device never
  // shows one; a device whose slowness comes with scene-variance cheap
  // frames clears the latch with them and is governed exactly as before.
  if (dtMs < _floorMinMs) { _computeBound = false; _cheapSeen = true; }
  let fed = -1;
  if (dtMs < SPIKE_MS) {
    _slowRun = 0;
    fed = dtMs;
  } else if (++_slowRun >= SPIKE_RUN) {
    fed = Math.min(dtMs, SLOW_CAP);
  }
  if (fed >= 0) {
    _frameEMA += (fed - _frameEMA) * 0.1;
    // Against the floor BEFORE this sample moves it. See STALL_TRIM.
    const ev = fed > _floorMs * 2.5 && _stallsTrimmed < STALL_TRIM ? (_stallsTrimmed++, _floorMs * 2) : fed;
    _evEMA += (ev - _evEMA) * 0.1;
    _floorStep(fed);
    _slowShare += ((fed > Math.max(LADDER_60, _targetMs()) + LOAD_OVER ? 1 : 0) - _slowShare) * 0.05;   // 14 in a row reach LOAD_SHARE
    _loadMs = _frameEMA < Math.max(LADDER_60, _targetMs()) + RESTORE_WITHIN ? 0 : _loadMs + stepMs;
    // A frame faster than the cap restarts the evidence: a capped display shows none.
    if (fed < CAP_MS * 0.85) _capDev = 20;
    else _capDev += (Math.min(20, Math.abs(fed - CAP_MS)) - _capDev) * 0.05;
    // Sustained slower, or ahead of a 30 Hz schedule: the verdict is spent, so this race opens again against 60.
    _capOff = _frameEMA > CAP_MS + DEGRADE_OVER ? _capOff + 1 : 0;
    _capAhead = Math.max(-100, _capAhead * 0.99 + CAP_MS - fed);   // a stall pays for its catch-up frames
    if (_capKey !== null && (_capOff >= CAP_OFF_RUN || _capAhead > CAP_AHEAD_MS)) { _capKey = null; _openWindow(16.7); }
  }
  if (_ageClocks(stepMs)) return;
  if (_govCool > 0) { _govCool--; return; }   // a verify window: frames, so the EMA has its samples
  if (++_govT < 45) return;   // evaluate ~every 45 frames (an EMA settling span, not a clock)
  _govT = 0;
  const ev = _evEMA; _stallsTrimmed = 0;   // see STALL_TRIM
  _dprWait = false;
  if (_autoShed === 0) _keptUnproven = false;   // the sheds it spoke for are back
  if (_dprKey !== null && _dprKey !== _settingsKey()) _presetDprBack();

  // §gov-49: slow for longer than a heavy section is a new load, so a locked scale lever gets one more try, against the refresh.
  if (_loadMs >= CLIMB_SURVIVE_MS && _scaleLocked() && !_pendingVerify && _capKey === null && _gfx?.getRenderScale?.() > 0.52) {
    _loadMs = -Infinity; _futileCuts = FUTILE_LOCK - 1; _scaleFutile = false; _degradeArm = DEGRADE_CONFIRM;
    _floorMs = Math.min(_floorMs, Math.max(LADDER_60, _targetMs()));
  }

  // Verify the last step before taking a new one.
  let latchV = null;   // a passed phone shed: latched once this evaluation's _overRun is known (#7885)
  if (_pendingVerify) {
    const v = _pendingVerify; _pendingVerify = null;
    // Why: docs/GOVERNOR-RATIONALE.md §gov-26.
    const failed = v.up ? (ev > v.ema + VERIFY_MARGIN)
                        : (ev > v.ema - (v.big ? Math.max(VERIFY_MARGIN, (v.ema - (v.chase || (_computeBound ? _floorMs : _floorShadowMs))) / 2) : VERIFY_MARGIN));
    if (failed) {
      // Env may already be off while bloom is still expensive. Test the next
      // rung before declaring the whole ladder futile. Keep the original
      // baseline and rollback state: small cumulative gains must count, and
      // a capped clock must get ALL its quality back if no rung helps.
      // Continue this bounded probe even if the floor adapted during verify;
      // otherwise a slow steady frame closes the gate before later rungs run.
      if (v.kind === "tier" && !v.up && _perfTier < 4) {
        _perfTier++; _autoShed++; _pendingVerify = v; _govCool = 90;
        return;
      }
      if (v.kind === "xshed" && !v.up) {
        const q = _xq(), n = q ? _xStep(q, 1) : -1;
        if (n > 0) { _xSet(n); _pendingVerify = v; _govCool = 90; return; }
      }
      if (v.kind === "scale") {
        // Why: docs/GOVERNOR-RATIONALE.md §gov-27.
        const now = _gfx.getRenderScale ? _gfx.getRenderScale() : 1, big = v.chase ? _chaseFloor() : 0.5;
        if (!v.up && !v.big && _autoRes && big < now - 0.05 && _gfx.setRenderScale(big)) {
          _scaleCap = Math.min(_scaleCap, now); _armCapProbe();   // the small cut's scale missed too
          _pendingVerify = { kind: "scale", prev: v.prev, ema: v.ema, big: true, chase: v.chase };
          _govCool = 30; _scaleMoves++;
          return;
        }
        _gfx.setRenderScale(v.prev);
        // The rung it just refused is a measured ceiling, not only a reason to wait.
        if (v.up && v.next) { _scaleCap = Math.min(_scaleCap, v.next); _armCapProbe(); }
        // A DOWN step that bought nothing means this frame is not fill-bound,
        // so stepping the scale again would revert again. Go on to the feature
        // ladder at once, against the reading from before the cut (§gov-45). (An UP step failing says the
        // opposite — there was no headroom — and implies nothing about fill.)
        if (!v.up) { _scaleFutile = true; _futileCuts = _futileCuts < Infinity ? _futileCuts + 1 : 1; }
        if (v.chase && !v.up) _chaseGiveUp();
        else if (!v.up) { if (_tierStep(v.ema, true)) { _computeBound = false; return; } _keepOverload(v.ema); }
      } else if (v.kind === "dpr") {   // §gov-46: never taken back in the race; on to the next cut, against the same reading
        if (_dropDpr()) { _pendingVerify = v; return; }
        if (_tierStep(v.ema, true)) { _computeBound = false; return; }
      } else if (v.kind === "lod") { _lodShort = v.prev; if (!v.up) _lodFutile = true; }
      else if (v.kind === "xshed") { _xSet(v.prev); if (!v.up) _xFutile = true; }
      else {
        // §gov-45: slower than any 30 Hz clock is overload, so a phone keeps every shed.
        if (!v.up && _keepOverload(v.ema)) _keptUnproven = true;
        else { _perfTier = v.prev; _autoShed = v.shed; }
        if (!v.up) _tierFutile = true;
      }
      _govCoolMs = VERIFY_COOL;
      if (!v.up && (v.kind === "xshed" || v.kind === "lod" || _leversSpent()) && _capDev < CAP_NEAR && Math.abs(v.ema - CAP_MS) < CAP_NEAR) { _capKey = _settingsKey(); _capAhead = 0; }   // §gov-44
      // A failed UP step is the device saying "no headroom". Without a hold
      // the restore gate (EMA under the floor, _downHold 0) was true again
      // one cooldown later, so restore → verify-fail → revert cycled every
      // ~10 s for the whole race — with the scale lever that is a full
      // render-target reallocation each time. Back off: each refused climb
      // doubles the wait before the next try (10 s, 20 s, 40 s, … 2 min).
      if (v.up) { _sinceUp = -1; _downHold = _upBackoff; _upBackoff = Math.min(_upBackoff * 2, UP_BACKOFF_MAX); }
      // §2au, the failure half: a refused CLIMB is scale-response evidence too
      // (cost rose when resolution did), so it latches; a refused DOWN step
      // that reaches here is final — the continuations above returned — and
      // final indifference clears the latch. See _computeBound.
      if (v.kind === "scale" || v.kind === "tier") { if (v.up) _latchBound(); else _computeBound = false; }
      // A refused TIER climb on a phone is the same evidence a verified shed is.
      if (v.up && v.kind === "tier" && _gfx && _gfx.isMobile) _latchPhone();
      return;
    }
    // Confirmed shed on a phone: latch so headroom cannot restore full effects
    // (tile-GPU fill comes back with autoTier 0). A one-evaluation shed passes
    // its verify when a short spell ends (#7885): unless its verify is still
    // over the line, its proof is a refused climb.
    if (v.kind === "tier" && !v.up && _gfx && _gfx.isMobile) latchV = v;
    if (v.kind === "tier" && v.up) _phoneSlowLatch = false;
    if (v.kind === "scale" && !v.up) _futileCuts = 0;   // this one helped
    if (v.kind === "tier" && !v.up) {
      _keptUnproven = false;
      // A shed rung that helped changes what the frame is bound BY, so let the
      // scale lever prove itself again from the new baseline rather than
      // staying latched off on one old measurement. The measured ceiling was
      // taken against the OLD feature set and stops meaning anything here too.
      _scaleFutile = _calmShut(); _scaleCap = Infinity; _armCapProbe();
    }
    // §2au, the success half: a DOWN step the EMA felt is the compute-bound
    // proof; an UP step it accepted means the headroom was real and the
    // episode, if any, is over.
    if (v.kind === "scale" || v.kind === "tier" || v.kind === "dpr") { if (v.up) _computeBound = false; else _latchBound(); }
    // A climb that passed its verify is still ON PROBATION: the survival clock
    // above, not this one evaluation, is what restores the backoff.
  }

  const cur = _gfx.getRenderScale ? _gfx.getRenderScale() : 1;
  let chase = _chaseTarget(), chaseFloor = chase ? _chaseFloor() : 1;
  if (chaseFloor >= 1 - 1e-9) chase = 0;
  if (chase && cur <= chaseFloor + 0.02 && ev > chase + DEGRADE_OVER) { if (++_chaseMiss >= 3) { _chaseGiveUp(); chase = 0; } }
  else _chaseMiss = 0;
  // While the chase is armed the feature ladder keeps a 60 fps budget: only resolution is spent on the refresh.
  const budgetMs = chase ? Math.max(_drawBudgetMs(), LADDER_60) : _drawBudgetMs();
  const degradeAt = budgetMs + DEGRADE_OVER, restoreAt = budgetMs + RESTORE_WITHIN;
  // §2au guard (see _computeBound): a latched degrade step must clear the held
  // threshold by the margin twice.
  const boundOver = _computeBound ? DEGRADE_OVER : 0;
  const chaseAt = chase && cur > chaseFloor + 1e-9 ? chase + DEGRADE_OVER : Infinity;
  // Why: docs/GOVERNOR-RATIONALE.md §gov-28.
  _overRun = ev > degradeAt + boundOver ? _overRun + 1 : 0;
  if (latchV && (latchV.confirmed || _overRun > 0 || _tierRetryMs > TIER_RETRY_MS)) _latchPhone();   // §gov-48: a cut after a waited climb needs no second look
  if (ev <= Math.min(degradeAt, chaseAt)) _degradeArm = 0;
  else if (_scaleMoves > 0 && ++_degradeArm < DEGRADE_CONFIRM) return;
  if (ev > degradeAt + boundOver) {                 // meaningfully slower than THIS device's own floor: degrade PROMPTLY
    if (_capKey !== null && _overRun < DEGRADE_CONFIRM) return;   // §gov-44: a race slower than the cap ends the verdict first (_capOff), then sheds against 60
    if (_xMove(ev, false)) { _degradeArm = 0; return; }   // §gov-42
    if (_lodEnabled && !_tierHold && !_lodShort && !_lodFutile && typeof GfxQuality !== "undefined" && GfxQuality.detail() >= 1) {
      _pendingVerify = { kind: "lod", prev: false, ema: ev };
      _lodShort = true; _govCool = 90; _downHold = _chargeCut(); _degradeArm = 0; return;
    }
    if (_shedDprBoost()) { _pendingVerify = { kind: "dpr", ema: ev }; _degradeArm = 0; return; }
    if (_canDropDpr()) {
      if (_overRun < DEGRADE_CONFIRM) { _dprWait = true; return; }   // one miss is not confirmed; the budget holds still until the next look
      if (_dropDpr()) { _pendingVerify = { kind: "dpr", ema: ev }; _degradeArm = 0; return; }
    }
    // §gov-47: past the opening, the first cut waits for a second look, with the budget held still like the DPR drop's.
    if (_phoneAuto() && _scaleMoves === 0 && _openN >= OPEN_FRAMES && _overRun < DEGRADE_CONFIRM && cur > 0.5 && !_scaleFutile) {
      _dprWait = true; _govT = 45 - LOOK_FRAMES; return;
    }
    // Why: docs/GOVERNOR-RATIONALE.md §gov-29.
    let stepped = false;
    if (_autoRes && cur > 0.5 && !_scaleFutile) stepped = !!_gfx.setRenderScale(cur - 0.1);
    if (stepped) {
      _pendingVerify = { kind: "scale", prev: cur, ema: ev };
      _scaleCap = cur; _armCapProbe();   // this resolution missed the budget
      // _chargeCut() returns the plain 10 s hold unless this cut is undoing a
      // climb still on probation, so it subsumes the constant it replaces.
      _govCool = 30; _downHold = _chargeCut(); _scaleMoves++; _degradeArm = 0;
    } else _tierStep(ev, _overRun >= DEGRADE_CONFIRM);   // scale lever exhausted: shed a feature. Why: docs/GOVERNOR-RATIONALE.md §gov-30.
  } else if (ev > chaseAt + boundOver) {   // §gov-43
    if (!_scaleFutile && _gfx.setRenderScale(Math.max(chaseFloor, cur - 0.1))) {
      _pendingVerify = { kind: "scale", prev: cur, ema: ev, chase };
      _scaleCap = cur; _armCapProbe();
      _govCool = 30; _downHold = _chargeCut(); _scaleMoves++; _degradeArm = 0;
    } else _chaseGiveUp();
  } else if (_frameEMA < restoreAt && _downHold === 0) {   // clear, SETTLED headroom (~10 s since the last cut): restore slowly
    _scaleFutile = _calmShut();   // headroom is back — nothing about the old verdict still applies, unless it keeps repeating (§gov-49)
    _xFutile = _lodFutile = false;
    // Futility may clear (a later wet race can use a rung that was useless dry),
    // but a phone that already measured a helpful shed stays latched — calm EMA
    // at the shed quality is not evidence the full stack fits again.
    if (!_phoneSlowLatch) _tierFutile = false;
    _computeBound = false;   // §2au: the EMA is back within RESTORE_WITHIN of the (rewound) floor — the episode is over
    _cheapSeen = false;
    // Why: docs/GOVERNOR-RATIONALE.md §gov-31.
    let stepped = false;
    // One down-step below the lowest scale MEASURED as missing: climbing into
    // that gap only hands the next heavy section something to take back. The
    // margin belongs to a measurement, never to the default — subtracting it
    // from an untouched ceiling would pin every healthy device at 0.9.
    const top = _climbTop();
    const ceil = !Number.isFinite(_scaleCap) ? top : Math.max(0.5, Math.min(top, _scaleCap - 0.1));
    if (_autoRes && cur < ceil - 1e-9 && (!chase || _frameEMA < chase + RESTORE_WITHIN)) {   // §gov-43: never climb out of the refresh
      // Why: docs/GOVERNOR-RATIONALE.md §gov-32.
      const gap = ceil - cur;
      const next = gap < 0.12 ? ceil : Math.min(ceil, cur + Math.max(0.06, gap / 2));
      stepped = !!_gfx.setRenderScale(next);
      if (stepped) {
        _pendingVerify = { kind: "scale", prev: cur, next, ema: ev, up: true };
        _govCoolMs = 4000; _sinceUp = 0;
      }
    }
    // Features come back only at full res under the same sustained headroom,
    // one per ~4 s. tier() retains both floors even when a measured post cut
    // taken AT the user's floor is released; the crash floor is never lifted.
    if (!stepped && (!chase || cur >= ceil - 0.03) && !_tierHold && !_floorHold() && (!_phoneSlowLatch || _tierWaitMs <= 0) && (_perfTier > _floorTier() || (_autoShed > 0 && _perfTier > _perfTierFloor))) {
      stepped = true; _tierClimbTried = true;
      _pendingVerify = { kind: "tier", prev: _perfTier, shed: _autoShed, ema: ev, up: true };
      // LOW starts at its preset floor: its measured cut still
      // needs recovery. tier() keeps the preset and crash floors intact.
      if (_perfTier > _floorTier()) {
        _perfTier--; if (_autoShed > 0) _autoShed--;
      } else _autoShed = 0;
      // A shed starts from _floorTier(), so with none left the preset's part must go too (#16185).
      if (_autoShed === 0) _perfTier = _perfTierFloor;
      _govCoolMs = 4000; _sinceUp = 0;
    }
    if (!stepped && !_tierHold && _lodShort) {
      _pendingVerify = { kind: "lod", prev: true, ema: ev, up: true };
      _lodShort = false; _govCoolMs = 4000; _sinceUp = 0; return;
    }
    if (!stepped) _xMove(ev, true);   // §gov-42
  }
}

// Why: docs/GOVERNOR-RATIONALE.md §gov-33.
let _drift = null, _driftWant = false, _driftRetryMs = 0;
function setThermalDrift(on) {
  _driftWant = !!on; _driftRetryMs = 0;
  // reset() lifts a drift-owned 45 cap (#13025 m2).
  _drift?.reset();
  _drift = on && typeof ThermalDrift !== "undefined" ? ThermalDrift.drift(typeof RenderRate === "undefined" ? null : RenderRate) : null;
}
/** LAZY_PERF landed: arm a drift gate asked for before ThermalDrift existed. */
function resyncDrift() { if (_driftWant && !_drift) setThermalDrift(true); }
// Why: docs/GOVERNOR-RATIONALE.md §gov-39.
function _shedDprBoost() {
  if (_tierHold || !(_gfx?.getDprBoost?.() > 0)) return false;
  if (!_gfx.setDprBoost(0)) return false;
  _govCool = 30; _downHold = _chargeCut();
  Log.warn("gfx", "RESOLUTION MAX: frame budget missed, DPR boost off (back to the tier's cap)");
  return true;
}
function driftStep() {
  if (_pendingVerify || _govCoolMs > 0 || _govCool > 0) return false;   // mid-verify or cooling: ask again next window
  if (_shedDprBoost() || _dropDpr()) return true;
  const cur = _gfx.getRenderScale ? _gfx.getRenderScale() : 1;
  if (_autoRes && cur > 0.5 && !_scaleFutile && _gfx.setRenderScale(cur - 0.1)) {
    _scaleCap = cur; _armCapProbe(); _govCool = 30; _downHold = _chargeCut(); _scaleMoves++;
    return true;
  }
  if (!_tierHold && _perfTier < 4 && _perfTierFloor < 4 && !_tierFutile) {
    _perfTier = Math.min(4, Math.max(_perfTier, _floorTier()) + 1); _autoShed++; _govCool = 90; _downHold = _chargeCut();
    _scaleCap = Infinity; _armCapProbe();
    return true;
  }
  return false;
}

function setUserTier(n) {
  _forcedFrom = null;   // a player or preset choice ends a forced LOW
  const t = Math.max(0, Math.min(4, n | 0));
  if (t === _userTier) return;
  const prev = _userTier;
  _userTier = t;
  _dprKey = null; _syncPresetDpr();
  _lodShort = _lodFutile = false;
  // A new preset changes what a step means, so every futile latch it measured expires (#12609 G2).
  _tierFutile = false; _chaseFutile = false; _xFutile = false; _scaleFutile = false;
  _futileCuts = 0;
  _scaleCap = Infinity; _armCapProbe();   // ...and what the frame costs, so the measured ceiling expires with it
  // Why: docs/GOVERNOR-RATIONALE.md §gov-36.
  if (t < prev) {
    _phoneSlowLatch = false; _resetTierWait();
    if (_perfTier > _floorTier()) { _perfTier = _floorTier(); _autoShed = 0; }
  }
  if (_phoneSlowLatch && _tierRetryMs === TIER_RETRY_MS) _latchPhone();   // a cut now inside the new floor waits like a refused climb (§gov-48)
  // Why: docs/GOVERNOR-RATIONALE.md §gov-37.
  _pendingVerify = null; _overRun = 0;
  if (_live) _govCoolMs = Math.max(_govCoolMs, VERIFY_COOL);   // see _live: never before the first race tick
}

function clearStrikes() {
  _crashStrikes = 0;
  // Same latch release as cleanRace(): lifting the floor alone leaves
  // `_perfTier` on evidence earned under the old floor, so tier() stays high
  // after __apex.safeMode(false) until a reload. Drop to the new floor so the device
  // can prove itself again (governor may re-shed if frames still miss).
  _setCrashFloor();
  _phoneSlowLatch = false; _resetTierWait(); _overRun = 0;   // safeMode(false) / clearStrikes: prove the device again
  GameStore.store.rawSet(SENT_STRIKES, "0"); GameStore.store.rawDel(SENT_ACTIVE);
  GameStore.store.rawDel(SENT_TICKED);
}

return {
  init, tick, ticks: () => _ticks, setThermalDrift, resyncDrift, thermalDrift: () => _drift && _drift.state(), frameStats, recordSimulation, resetFrameStats, resetFrameHistory, sentinelArm, sentinelResume, cleanRace, clearStrikes,
  tier: () => Math.max(_perfTierFloor, _userTier, _perfTier),
  // Why: docs/GOVERNOR-RATIONALE.md §gov-35.
  autoTier: () => Math.max(_perfTierFloor, _perfTier),
  // Look-defining post (bloom / SSAO / god-rays / contact / lamp volumetrics).
  // True when the crash/measured ladder is at 4 OR the player chose GRAPHICS:
  // LOW (userTier 4). Keeps autoTier() free for wet-SSR / tuner notes while
  // making LOW actually cheaper than MEDIUM on tile GPUs.
  lookPostShed: () => Math.max(_perfTierFloor, _perfTier) >= 4 || _userTier >= 4,
  // True after a verified feature shed on a phone — restore must not promote
  // effects back (see _phoneSlowLatch). Exposed for __apex.renderScale() / tests.
  phoneSlowLatch: () => _phoneSlowLatch,
  // What the GOVERNOR shed on its own measurements, plus the crash floor, and
  // nothing the player asked for. The gate for anything held off "because this
  // device is actually missing frames" — see _autoShed for why this is a second
  // accessor rather than a redefinition of autoTier().
  autoShed: () => Math.max(_perfTierFloor, _autoShed),
  tierFloor: () => _perfTierFloor,
  // §gov-42
  lodReach: () => _lodShort ? 0.75 : 1,
  extrasShed: () => _xShed,
  gpuMs: () => _gpuMs(),
  userTier: () => _userTier,
  // Clamped to the ladder's own range so a bad preset id can't invent a tier 7
  // that every `tier() >= N` gate would satisfy. Drops any pending verify for
  // the same reason setAutoRes drops a pending SCALE one: _pendingVerify
  // attributes the next EMA delta to the governor's own last provisional step,
  // so a user changing quality one evaluation later would make the governor
  // revert a step that was actually working.
  setUserTier,
  // The stall watchdog's shed (loop-health.js): LOW until the next race start.
  forceLow: () => { const from = _forcedFrom !== null ? _forcedFrom : _userTier; setUserTier(4); _forcedFrom = from; },
  strikes: () => _crashStrikes,
  // The lifetime, NOT build-keyed, kill count — see SENT_SEEN. `strikes` can be
  // 0 on a device that has been killed repeatedly, because a deploy resets it;
  // this cannot.
  crashSeen: () => {
    try {
      const st = GameStore.store;
      return { seen: parseInt(st.raw(SENT_SEEN), 10) || 0, lastBuild: st.raw(SENT_SEEN_BUILD) || null };
    } catch (_) { return { seen: 0, lastBuild: null }; }
  },
  scaleMoves: () => _scaleMoves,   // resolution moves since the race began (the bridge's `gov`, #15640)
  // {frames, maxMs, slow} for the first OPEN_FRAMES of the current race — the
  // instrument for a "laggy at first, fine afterwards" report. See _openN.
  openWindow: () => ({ frames: _openN, maxMs: +_openMax.toFixed(1), slow: _openSlow }),
  fpsEMA: () => _frameEMA,
  floorMs: () => _floorMs,
  // Why: docs/GOVERNOR-RATIONALE.md §gov-38.
  scaleFutile: () => _scaleFutile,
  tierFutile: () => _tierFutile,
  // §2au's latch, inspectable (`__apex.perf().computeBound`) like the two above: true means
  // a step's verify proved this device compute-bound and the floor is being
  // held at the race's observed minimum while the ladder finishes its work.
  computeBound: () => _computeBound,
  autoRes: () => _autoRes,
  // §gov-43
  chaseMs: () => _chaseTarget(),
  chaseFutile: () => _chaseFutile,
  setDprBoostWant: (n) => { _dprBoostWant = +n || 0; },
  // The configured ceiling of the resolution stage (see _resCeil), returned. Clamped to the stage's own
  // range; it never moves the scale by itself: the caller that lowers it also lowers the scale.
  setResCeil: (v) => { v = +v; _resCeil = v >= 0.5 && v <= 1 ? v : 1; return _resCeil; },
  // Drop any unverified SCALE step on the way in or out of manual resolution.
  // _pendingVerify holds {kind:"scale", prev} and the next evaluation would
  // "revert" it by calling setRenderScale(prev) — writing over the scale the
  // user just pinned, one evaluation after they pinned it. The tier half of a
  // pending verify is still valid (the ladder keeps running either way), so
  // only the scale kind is dropped. The cooldown gives the EMA time to settle
  // at the new scale before stage 2 judges anything against it.
  setAutoRes: (on) => {
    _autoRes = !!on; _chaseFutile = false; _futileCuts = _futileCuts < FUTILE_LOCK ? 0 : Infinity;
    if (_pendingVerify && (_pendingVerify.kind === "scale" || _pendingVerify.kind === "dpr")) _pendingVerify = null;
    if (_live) _govCoolMs = Math.max(_govCoolMs, VERIFY_COOL);   // see _live: never before the first race tick
  },
  // Hold both feature ladders at their current rung. Discard their pending
  // trials so verification cannot continue a shed or revert a rung during or
  // after the hold. A pending resolution trial still belongs to setAutoRes.
  tierHold: () => _tierHold,
  setTierHold: (on) => {
    _tierHold = !!on;
    _syncGpuTimer();
    if (_pendingVerify?.kind !== "scale") _pendingVerify = null;
    if (_live) _govCoolMs = Math.max(_govCoolMs, VERIFY_COOL);
  },
  // SwiftShader / llvmpipe / soft-blit paths: intro shortcuts and one shared
  // race-entry budget (RaceEntryProfile) read this instead of guessing from tier.
  // Boolean, never throws, false when the renderer handle is absent (#7112 item 2; the one home since #9200).
  softwareRaster() {
    try {
      if (typeof _gfx?.isSoftwareRaster === "function") return !!_gfx.isSoftwareRaster();
      const s = _gfx && _gfx.backendState && _gfx.backendState();
      return !!(s && (s.softwareGL || s.softAdapter));
    } catch (_) { return false; }
  },
  // Full-frame GLX soft readback + pack scratch readPixels stall SwiftShader for
  // seconds while these menu/race-entry sheets are up (#3589 garage; live
  // race-settings flyby + #loading entry on tip 775097e). Matches loop-health
  // slowPathCover plus the race-settings sheet (flyby stays live behind it).
  // Garage drive-out preview on SwiftShader: shed fill rate for the intro bay only.
  get softwareGaragePreviewActive() { return _swGaragePreviewActive; },
  softwareGaragePreviewBegin(gfx) {
    if (!PerfGov.softwareRaster() || !gfx || !gfx.setRenderScale || !gfx.getRenderScale) return;
    // The race scale was chosen once, before the canvas was first sized.
    _swGaragePreviewActive = true;
    if (_swRaceScale != null) return;
    if (_swGarageScaleSaved != null) return;
    const cur = gfx.getRenderScale();
    if (cur > 0.55) { _swGarageScaleSaved = cur; gfx.setRenderScale(0.55); }
  },
  softwareGaragePreviewEnd(gfx) {
    _swGaragePreviewActive = false;
    if (_swRaceScale != null) _swGarageScaleSaved = null;
    if (_swGarageScaleSaved == null) return;
    if (gfx && gfx.setRenderScale) gfx.setRenderScale(_swGarageScaleSaved);
    _swGarageScaleSaved = null;
  },
  // Live software GL presents the race at 0.5 (PostCommon.softwareRaceShed /
  // pinSoftwareRaceShed). Choose that before the first setSize so entry does
  // not resize. Webdriver and the game VM keep the current scale (full-res
  // specs). Idempotent: a second call does not setRenderScale.
  chooseSoftwareRaceScale(gfx) {
    const g = gfx || _gfx;
    if (_swRaceScale != null) return _swRaceScale;
    let st = null;
    try { st = g && g.backendState && g.backendState(); } catch (_) { st = null; }
    if (!(st && (st.softwareGL || st.softAdapter))) return null;
    let cur = 1;
    try { cur = +g.getRenderScale(); } catch (_) { /* 1 */ }
    if (!(cur > 0)) cur = 1;
    let shed = false;
    try {
      const knob = localStorage.getItem("apex26.swRaceShed");
      const nav = typeof navigator !== "undefined" ? navigator : null;
      shed = typeof PostCommon !== "undefined" && PostCommon.softwareRaceShed
        ? !!PostCommon.softwareRaceShed(!!st.softwareGL, nav, knob) : false;
    } catch (_) { shed = false; }
    const want = shed && cur > 0.52 ? 0.5 : cur;
    _swRaceScale = want;
    try { if (cur - want >= 0.02 && g.setRenderScale) g.setRenderScale(want); } catch (_) { /* harness */ }
    return want;
  },
  softwareGlSoftPresentDefer() {
    if (!PerfGov.softwareRaster()) return false;
    try {
      if (typeof MenuTeardown !== "undefined" && MenuTeardown.quitReadbackDefer && MenuTeardown.quitReadbackDefer()) return true;
    } catch (_) { /* harness */ }
    return false;
  },
  softwareGlUiReadbackDefer() {
    if (!PerfGov.softwareRaster()) return false;
    try {
      // readbackCover, not stallHandoffCover: the watchdog's software-GL race intro leg (45 s) left #game-soft unread.
      if (typeof RaceEntryProfile !== "undefined" && RaceEntryProfile.readbackCover && RaceEntryProfile.readbackCover()) return true;
    } catch (_) { /* harness */ }
    try {
      if (typeof MenuTeardown !== "undefined" && MenuTeardown.quitReadbackDefer && MenuTeardown.quitReadbackDefer()) return true;
    } catch (_) { /* harness */ }
    try {
      const g = typeof document !== "undefined" && document.getElementById;
      if (!g) return false;
      const ld = g.call(document, "loading");
      if (ld && !ld.hidden) return true;
      const cs = g.call(document, "carsetup");
      if (cs && !cs.hidden) return true;
      const rs = g.call(document, "race-settings");
      if (rs && !rs.hidden) return true;
    } catch (_) { /* harness */ }
    return false;
  },
};
})();
Object.freeze(PerfGov);
