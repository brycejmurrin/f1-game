/* Apex 26 — in-race HUD + minimap for js/game.js. Write-cached DOM setters (the panel ticks ~10 Hz but most fields hold steady), cached sector-row nodes, and the … */
const GameHud = (function () {
  "use strict";

const { IDLE_RPM, MAX_RPM } = PhysicsConsts;   // eval-time read: HARD_EDGES pins js/physics/consts.js first
const clamp = M4.clamp;                       // shared scalar helper (js/core/mat4.js)
const dep=Object.freeze({get AppearanceOpts(){return typeof AppearanceOpts!="undefined"?AppearanceOpts:null},get CamModes(){return typeof CamModes!="undefined"?CamModes:null},get HudElements(){return typeof HudElements!="undefined"?HudElements:null},get HudInputs(){return typeof HudInputs!="undefined"?HudInputs:null},get HudLayout(){return typeof HudLayout!="undefined"?HudLayout:null},get HudRelative(){return typeof HudRelative!="undefined"?HudRelative:null},get HudStrategy(){return typeof HudStrategy!="undefined"?HudStrategy:null},get I18n(){return typeof I18n!="undefined"?I18n:null}});/*7923 m8*/
// REDUCED MOTION for the one HUD motion no stylesheet reaches — the canvas
// minimap's armed pit-marker pulse. Share TitleFx's resolved accessibility
// choice with game-world motion, including OFF overriding the OS.
const _rmq = (typeof window !== "undefined" && window.matchMedia)
  ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
// SHIFT LIGHTS (#7096): lit LEDs (of LED_N) from 80 % of MAX_RPM to the shift point, which IS the redline latch.
const LED_N = 10, LED_FROM = 0.80, LED_SHIFT = 0.92;
function shiftLeds(rpm, latched) { const f = ((+rpm || 0) / MAX_RPM - LED_FROM) / (LED_SHIFT - LED_FROM);
  return { lit: latched ? LED_N : f > 0 ? Math.min(LED_N, Math.ceil(f * LED_N - 1e-9)) : 0, flash: !!latched }; }
function motionReduced() { return typeof TitleFx !== "undefined" && typeof TitleFx.mode === "function" ? TitleFx.mode() === "reduce" : !!(_rmq && _rmq.matches)
  || (typeof document !== "undefined" && !!document.documentElement && document.documentElement.dataset.motion === "reduce"); }
// F-01: browsers without Element.currentCSSZoom (iOS Safari < 26.4, Firefox < 126)
// still paint CSS zoom into getBoundingClientRect — divide by the published zoom.
// DOM-less mini-dom harnesses (no Element) keep the layout-px fallback of 1.
const _noCssZoom = typeof Element === "function" && !("currentCSSZoom" in Element.prototype);
// THE VIEWPORT, CACHED. innerWidth/innerHeight are not free on a phone: Blink's
// LocalDOMWindow::GetViewportSize() runs UpdateStyleAndLayout first whenever the
// mobile viewport is enabled (Android Chrome), so each read after a DOM write is
// a forced layout, and the 10 Hz tick read them after this frame's writes in
// the fit key, gapForm and the minimap key. Re-read once after resize,
// orientationchange or a visualViewport resize (pinch zoom changes innerWidth
// with no window resize). iOS fires resize/orientationchange while the sizes
// still hold the portrait numbers and may fire nothing once they land
// (js/ui/sheet-shape.js SETTLE_MS, webkit 170595), so reads stay live for
// VP_SETTLE_MS after each event — a rotation is re-laying the page anyway. With
// no event source (the node VM harnesses set `innerWidth` directly) every read
// stays live, as before.
const VP_SETTLE_MS = 2000;   // > sheet-shape's last 1500 ms re-ask
const _vpNow = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
const _vp = { w: 0, h: 0, stale: true, live: true, until: 0 };
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  _vp.live = false;
  const stale = () => { _vp.stale = true; _vp.until = _vpNow() + VP_SETTLE_MS; };
  window.addEventListener("resize", stale, { passive: true });
  window.addEventListener("orientationchange", stale, { passive: true });
  const vv = window.visualViewport;
  if (vv && typeof vv.addEventListener === "function") vv.addEventListener("resize", stale, { passive: true });
}
// THE SOURCE IS THE ICB (documentElement.clientWidth/Height: what CSS lays out in and every rect here is measured in).
// inner* is the visual viewport on iOS and can hold the portrait pair at a landscape launch (#5201). No layout: inner*.
function vpSync() {
  if (!_vp.stale) return;
  const r = typeof document !== "undefined" && document.documentElement, w = r ? r.clientWidth : 0, h = r ? r.clientHeight : 0, icb = w > 0 && h > 0;
  if (icb) { _vp.w = w; _vp.h = h; } else { _vp.w = window.innerWidth; _vp.h = window.innerHeight; }
  _vp.stale = _vp.live || _vpNow() < _vp.until;
}
const vpW = () => { vpSync(); return _vp.w; };
const vpH = () => { vpSync(); return _vp.h; };

// GameHud.invalidateFit(): the live instance's re-fit trigger (null until create).
let _invalidateFit = null, _syncPhoneFit = null, _secFlashRead = null;
function create(G) {
Log.info("ui", "GameHud.create");

const els = G.els;
let hudT = 0;                 // ms until the next throttled HUD tick
const HUD_TICK_MS = 100;      // ~10 Hz in WALL time, whatever the display refresh
let _flagShown = false;       // B1 caution-flag visibility cache (avoid layout thrash)
let _flagSaid = "";   // the caution text last sent to #announce-live
let _teamSkin = null;         // last team id pushed to <html data-team> (skins the HUD accent)
let _teamSkinRev = -1;        // …and the store rev it was written at (a CUSTOM team's colour is editable)
let _redline = false;         // tach redline latch: on above 92% of MAX_RPM, off again below 89%
let _leds = null, _tachOn, _gearShown = "", _popOdd = false;   // shift-light <i>s; gear chip painted?; gear last painted; pop a|b
// Where the tyre bar turns amber. 70% of the set's life is the point a stop
// stops being hypothetical — F1 games teach "pit before 65-75% wear" and it is
// far enough out that a player still has a lap or two to act on it.
const TYRE_WARN = 0.70;

// Write-cached setters (Dom.writer, js/ui/dom.js, #7923): one set per GameHud, shared with sectors and the radio lane.
const _w = Dom.writer(), { hText, hStyle, hUnstyle, hClass, hToggle, hAttr, hHidden, hData } = _w;
/** Aria/prose through I18n when present; without it, fill {name} holes in the English default. */
function hT(key, vars, def) { if (dep.I18n) return dep.I18n.t(key, vars, def);
  return String(def).replace(/\{(\w+)\}/g, (m, n) => (vars && vars[n] != null ? String(vars[n]) : m)); }
function replayGhost() { return GhostShare.hasGuest() ? GhostShare : Ghost; }
let _lastRank = 0, _posFlashT = 0;   // POS box flash state, ms left (see the tick)
// Team colours are static — compute once per team, the minimap's idiom.
// Keyed on the store revision, exactly as _livResolveCache is (js/game.js):
// a CUSTOM team's colours are editable in the garage, and an unkeyed memo on
// the shared Teams.LIST entry would paint a stale rail for the page's life.
const teamCss = (c) => {
  const t = c.team;
  if (!t) return "";
  const rev = G.store ? G.store.rev : 0;
  if (t._cssColor == null || t._cssRev !== rev) { t._cssColor = G.cssCol(t.color); t._cssRev = rev; }
  return t._cssColor;
};
// The minimap (#minimap) lives in js/ui/hud-minimap.js; fitKey is a getter because _fitKey moves.
const _minimap = HudMinimap.create(G, { vpW, vpH, teamCss, replayGhost, motionReduced, fitKey: () => _fitKey });
// The lap clock's hold on the lap just driven (see the tick): the lap count and
// lastLap as the last tick saw them, and whether this lap's hold is armed.
let _holdLap = 0, _holdPrev = 0, _holdOn = false;
let _limitsDots = null;
let _hudCamMode = null, _hudCamProf = null;   // compared field by field: no key string per frame
// The readouts js/ui/hud-readouts.js derives (gap laps, ERS, BB, blue flag, the
// race DELTA's best-lap trace, the spoken HUD). Optional: the node HUD harness
// boots hud.js without it, and every use below is guarded on _ro.
const _ro = typeof HudReadouts !== "undefined" ? HudReadouts : null;
// The runtime team accent (js/ui/hud-skin.js); absent in a bare node harness, where the accent is left to the cascade.
const _skin = typeof HudSkin !== "undefined" ? HudSkin : null;
const _trace = _ro ? _ro.lapTrace() : null;
const _speak = _ro ? _ro.speaker(els.announceLive) : null;
const _doc = typeof document !== "undefined" ? document : null;
const _rx = _doc ? { delta: _doc.getElementById("hud-delta"), deltaN: _doc.getElementById("hud-delta-n"),
  energyBox: _doc.getElementById("hud-energy"), energyN: _doc.getElementById("hud-energy-n"),
  bb: _doc.getElementById("hud-bb") } : {};
// The S1-S3 rows and the DELTA chip (HudReadouts.sectors, #6500); null in a harness without hud-readouts.js.
const _sec = _ro ? _ro.sectors(G, els, { write: _w, rx: _rx, trace: _trace,
  invalidateFit: () => invalidateFit() }) : null;   // hoisted; the tick runs only after create returns
const signedFixed = _ro ? _ro.signedFixed : (v) => v.toFixed(3);   // the bare fallback is the harness's only
let _ePrev = NaN, _blue = false, _blueSaid = null, _blueLaps = 0;
const BCAM_IDS = { heli: 1, side: 1, cinematic: 1, low: 1, overhead: 1, rival: 1, pitwall: 1, drone: 1 };
const ONBOARD_IDS = typeof CamGroups !== "undefined" ? CamGroups.ONBOARD : {};   // js/camera/cam-groups.js
const MET_LAYOUTS = ["full", "timing", "driver", "compact"];
// Body classes toggled: hud-met-full, hud-met-timing, hud-met-driver, hud-met-compact.
// AUTO is always the full set: fitHud() scales / stacks / drops the gap strip
// when a band is tight, so nothing has to be hidden to make room. The old
// resolver hid a cluster from the PROFILE or from those caps too, which made
// MAP+GAPS+timing+driver mutually exclusive and let a layout overrule the
// player's own MAP toggle.
// A FORCED NAME STILL STRIPS CHROME, because that is the only thing the LAYOUT
// control means — and with the hide rules gone from AUTO it can no longer fire
// behind the player's back. css/hud.css keys those rules on hud-met-timing /
// -driver / -compact, which this resolver emits ONLY for a forced name.
function resolveMetricsLayout() {
  const want = G.hudMetricsLayout || "auto";
  if (want !== "auto") return want;
  return "full";
}
let _hudLayoutKey = "";
function resolveHudVis(want, autoHide) {
  want = want || "auto";
  if (want === "on") return false;
  if (want === "off") return true;
  return !!autoHide;
}
// The last inputs and outcomes, compared field by field — the same test the
// 7-part key string made, without building that string every frame.
const _hudVis = { map: null, gaps: null, mode: null, prof: null, hideMap: null, hideGaps: null, mapLow: null };
function syncHudVisClasses(modeId) {
  const onboard = !!ONBOARD_IDS[modeId];
  const prof = G.hudProfile || "standard";
  // MAP AUTO: hide onboard (cockpit/hood/tcam/helmet) or MINIMAL so the view stays clear.
  const hideMap = resolveHudVis(G.hudMapVis, onboard || prof === "minimal");
  // GAPS do not AUTO-hide onboard — from a cockpit you cannot see the car
  // behind you. GAPS: OFF still hides it. MINIMAL still auto-hides chrome.
  const hideGaps = resolveHudVis(G.hudGapsVis, prof === "minimal");
  const mapLow = !hideMap && prof === "broadcast";
  const gapsLow = !hideGaps && prof === "broadcast";
  const v = _hudVis, mapVis = G.hudMapVis || "auto", gapsVis = G.hudGapsVis || "auto";
  if (v.map === mapVis && v.gaps === gapsVis && v.mode === modeId && v.prof === prof
    && v.hideMap === hideMap && v.hideGaps === hideGaps && v.mapLow === mapLow) return;
  v.map = mapVis; v.gaps = gapsVis; v.mode = modeId; v.prof = prof; v.hideMap = hideMap; v.hideGaps = hideGaps; v.mapLow = mapLow;
  _fitKey = ""; _cssRootKey = "";
  const body = document.body;
  body.classList.toggle("hud-hide-map", hideMap);
  body.classList.toggle("hud-hide-gaps", hideGaps);
  body.classList.toggle("hud-map-low", mapLow);
  body.classList.toggle("hud-gaps-low", gapsLow);
}
function syncHudLayoutClasses() {
  const resolved = resolveMetricsLayout();
  const want = G.hudMetricsLayout || "auto";
  const key = resolved + "|" + want;
  if (key === _hudLayoutKey) return;
  _hudLayoutKey = key;
  _fitKey = ""; _cssRootKey = "";
  const body = document.body;
  for (let i = 0; i < MET_LAYOUTS.length; i++) {
    body.classList.toggle("hud-met-" + MET_LAYOUTS[i], resolved === MET_LAYOUTS[i]);
  }
}
function syncHudCamClasses() {
  const modes = dep.CamModes?.CAM_MODES || null;
  const modeId = (modes && modes[G.camMode]) ? modes[G.camMode].id : "chase";
  const prof = G.hudProfile || "standard";
  if (modeId !== _hudCamMode || prof !== _hudCamProf) {
    _hudCamMode = modeId; _hudCamProf = prof;
    const body = document.body;
    // No hud-onboard class here: the per-widget MAP/GAPS settings own that.
    // ONBOARD_IDS is still live — syncHudVisClasses() reads it for MAP-AUTO.
    body.classList.toggle("hud-bcam", !!BCAM_IDS[modeId]);
    body.classList.toggle("hud-prof-minimal", prof === "minimal");
    body.classList.toggle("hud-prof-broadcast", prof === "broadcast");
    // MOVE & SIZE keeps one layout for the cockpit cameras, one for the rest.
    dep.HudLayout?.setCam?.(modeId);
  }
  // MAP/GAPS (and broadcast park) must re-run when only the setting
  // changes — camera+profile stay put, so the key above does not.
  syncHudVisClasses(modeId);
}
// "tt" | "quali" | "practice" | "race". PRACTICE is G.practice (armed on a race
// session from the pause menu), never a G.session value.
function sessionOf(timeTrial) {
  return timeTrial ? "tt" : G.session === "quali" ? "quali" : G.practice ? "practice" : "race";
}

// THE AHEAD/BEHIND GAP READOUT SPELLS ITSELF TO FIT ITS SLOT. `.hud-gaps` sits
// between the minimap and the centred POS/LAP row, a slot that closes as HUD SIZE
// grows (1000px wide: 266px at 100%, 151 at 150%, 33 at 200%; full spelling ~111px,
// short ~70px). `innerWidth / scale` is its proxy. Responses: SHORTEN (drop the
// code and "s"), then DROP below `.hud-top`. Thresholds are per breakpoint: the
// >=1200px ladder's 140px minimap and fatter padding squeeze both walls, so wide
// has no useful shorten band (measured slack: 1000@150% +27, @175% short +13,
// @200% short -50; 1280@150% +25, @175% -64). Every read is cheap: inline custom
// properties this file writes (--hud-scale, --hud-z-top, the painted cap when
// present) and the cached vpW(), never layout, so it runs every tick.
const GAP_SHORT_AT = { narrow: 640, wide: 800 };
const GAP_DROP_AT  = { narrow: 550, wide: 800 };
// Set by fitHud() from the real measured fit; null until it has run against a
// laid-out page (the VM harness never lays out, so the ratio table below stays
// the fallback there and off-screen). A ratio of viewport to zoom cannot see
// the notch, the live gap string or the chip's own padding — all three of
// which decide whether the strip actually fits — so the measurement wins
// wherever there is one.
let _gapTight = null, _gapDrop = null;
// [short, long] intrinsic width of `.hud-gaps`, each learned the tick it is on
// screen. fitHud needs BOTH to answer its two questions without feeding its own
// output back in — see the rung comment there.
const _gapW = [0, 0];
// A time gap at a timing line (HudReadouts.gapClock; distance ÷ own speed until both cross one), EMA-smoothed per slot.
const _gapSm = [NaN, NaN], _gapWho = [null, null];
function gapDecimals(sec) {
  // Shared with REL / tower via HudReadouts: two decimals under ~10 s on every
  // profile (Overtake unlock ~1.0 s); see HudReadouts.gapDecimals.
  if (_ro && typeof _ro.gapDecimals === "function") return _ro.gapDecimals(G.hudProfile, sec);
  return (G.hudProfile || "standard") === "broadcast" ? 2 : (Number.isFinite(sec) && Math.abs(sec) < 9.995 ? 2 : 1);
}
function gapSec(slot, who, raw) {
  if (who !== _gapWho[slot] || !isFinite(_gapSm[slot])) { _gapWho[slot] = who; _gapSm[slot] = raw; }
  else _gapSm[slot] += (raw - _gapSm[slot]) * 0.3;
  const v = _gapSm[slot];
  if (_ro && typeof _ro.fmtGapSec === "function") return _ro.fmtGapSec(v, G.hudProfile);
  return v.toFixed(gapDecimals(v));
}
function gapForm() {
  const root = document.documentElement;
  const s = +root.style.getPropertyValue("--hud-z-top") || UiScale.env().hud || 1;
  const ratio = vpW() / s;
  const k = vpW() >= 1200 ? "wide" : "narrow";
  // SHORTEN FIRST, DROP SECOND — they were wired to different signals, so the
  // widget fell to its own line while still painting the WIDEST spelling
  // ("▲ STR +6.3s" below the map, reported from a phone). `drop` read the
  // measured fit; `short` still read the ratio table below, which on a roomy
  // ratio says "no need", and the two never agreed.
  //
  // Both are measured now, and the rungs are ordered by what they cost:
  // shorten (loses the driver code) before drop (loses the alignment with the
  // top of the minimap). fitHud settles it in at most two passes without any
  // width model — `gapLen` is part of its re-run key, so changing the spelling
  // re-measures on the next tick, and `_gapDrop` only latches once the strip
  // is ALREADY short and still does not fit.
  const short = _gapTight != null ? _gapTight : ratio <= GAP_SHORT_AT[k];
  const drop = _gapDrop != null ? _gapDrop : ratio <= GAP_DROP_AT[k];
  if (short !== ("gapShort" in root.dataset)) {
    if (short) root.dataset.gapShort = "1";
    else delete root.dataset.gapShort;
  }
  // Compared against the DOM rather than a remembered value: a module-level cache
  // desyncs the moment anything else touches the attribute (a dev tool, a probe,
  // a future panel) and then never repairs itself. Reading an attribute is as
  // cheap as reading a field and cannot go stale.
  if (drop !== ("gapDrop" in root.dataset)) {
    if (drop) root.dataset.gapDrop = "1";
    else delete root.dataset.gapDrop;
  }
  // The radio card's caution step follows the chip through `:root[data-gap-drop] #announce { --flag-slot-top }`
  // (css/hud.css, #1345): no body mirror needed.
  return short ? _gapFormShort : _gapFormLong;
}
// A LAP OR MORE IS LAPS, NOT SECONDS. distance ÷ the player's speed is a fair
// stand-in for a few hundred metres; for a car a lap up it read "+76.2s" — a
// number no timing screen would show, and one that moved with the player's
// throttle. A whole lap apart spells "+1L" / "-1L" (HudReadouts.lapsApart), and the
// slot's EMA restarts so the seconds do not glide in from a lap's worth.
function gapText(slot, gap, arrow, o, dist, vFloor) {
  const n = _ro && G.track ? _ro.lapsApart(dist, G.track.total) : 0;
  if (n) { _gapWho[slot] = null; return _ro.lapGapText(arrow, o.code, slot ? -n : n, gap === _gapFormShort); }
  return gap(arrow, o.code, gapSec(slot, o, _gapClk ? _gapClk.gapOr(slot ? G.player : o, slot ? o : G.player, dist / vFloor) : dist / vFloor));   // time at a line (#5678)
} const _gapClk = _ro && _ro.gaps;   // the shared clock: REL and STRATEGY read it too
// Hoisted: gapForm runs every HUD tick — returning fresh arrows was 2 closures
// per call for two constant formats.
const _gapFormShort = (arrow, code, t) => arrow + " " + t;
// NO SIGN: the arrow IS the direction. A "+" on the AHEAD chip contradicted
// RELATIVE (js/ui/hud-relative.js), where ahead is "-" — the same car read
// "+1.2s" in one box and "-1.2" in the other. Whole laps keep RELATIVE's own
// spelling (slot 0 "+nL" = a lap up, slot 1 "-nL" = a lap down), so the two
// never disagree.
// BOTH LINES EMPTY collapses the plate (css/hud.css `.hud-gaps[data-empty]`). An
// attribute written only when emptiness flips: the `:has(> div:not(:empty))` rule it
// replaces re-ran root :has() invalidation on every gap text write (B·H11).
function gapsEmptySync() {
  const plate = els.gapA && els.gapA.parentNode;
  if (!plate || !plate.dataset) return;
  hData(plate, "empty", (els.gapA.textContent || (els.gapB && els.gapB.textContent)) ? null : "");
}
const _gapFormLong = (arrow, code, t) => arrow + " " + code + " " + t + (/\d/.test(t) ? "s" : "");   // "--" is not a number of seconds

// THE HUD FITS ITSELF TO THE VIEWPORT.
//
// Every cluster is anchored in its own corner and multiplied by HUD SIZE, and
// nothing in the CSS relates a cluster's size to the SCREEN's — so past ~150% on
// a small screen the clusters simply exceed it. Surveyed across 5 shapes x 5
// sizes: `#minimap` runs into `.hud-top` on 667x375 from 150% and on 1280x800 at
// 200%; `#hud-gearbox`/`#hud-aero` run OFF-SCREEN on 1280x800 from 175%. 1920x1080
// is clean at every size — which is the tell. The defect is a RATIO, not a size.
//
// So each band renders at min(player's HUD SIZE, what fits). Two bands, because
// they run out of room at different points; the top band caps as ONE unit so the
// map, the gap readout and the centred POS row keep their relationship.
//
//   top band   the map and the sector box grow from the edges while the centred
//              POS row grows from the middle, so the binding constraint is
//              half the screen against (corner cluster + half the POS row).
//   bottom     one centred row; it just has to fit the width.
//
// INTRINSIC WIDTHS ARE MEASURED, NOT GUESSED: `rect.width / currentCSSZoom` is
// the cluster's width at zoom 1, which is invariant under the cap. That is what
// makes this stable rather than a feedback loop — capping changes the rect and
// the zoom by the same factor, so the next measurement returns the same number.
const FIT_AIR = 10;              // px of daylight required between two clusters
const ROW_AIR = 2;               // px between the tower's bottom and the sector plate's top (touch)
let _fitTrace = "", _fitKey = "", _fitWait = 0, _fitRetry = 0, _fitClearSeq = 0, _hlEls = [];
// A ROTATION RESTARTS THE FIT'S RETRIES (#5237): a portrait race spends all 30 (no dock box). Refit at the flip and the
// settle; a paused race runs NO HUD tick (game.js parks the loop before updateHud), so then it fits here, bounded.
const _rotMq = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(orientation: portrait)") : null, refitRot = () => { _fitRetry = 0; _fitKey = ""; _fitWait = 0; _fitPending = true;
  if (G.paused && (G.state === "race" || G.state === "count")) for (let i = 0; i < 4 && _fitPending; i++) updateHud(true); };
if (_rotMq && typeof _rotMq.addEventListener === "function") _rotMq.addEventListener("change", () => { refitRot(); setTimeout(refitRot, VP_SETTLE_MS); });
// THE 3 s BACKSTOP RE-FITS ONLY WHAT RESIZED, seen by a ResizeObserver (no layout read); why and the settle window: docs/notes/LIVE-INPUT-H11-2026-10-20.md.
const FIT_SETTLE_MS = 400, FIT_SKIP_MAX = 9, _fitSeen = new WeakSet(), _fitSize = new WeakMap();
let _fitObs = null, _fitObsDirty = true, _fitAt = 0, _fitSkips = 0;
const _fitNow = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
function fitWatch() {
  if (typeof ResizeObserver !== "function" || !document.querySelectorAll) return;
  if (!_fitObs) _fitObs = new ResizeObserver((entries) => {
    const settling = _fitNow() - _fitAt < FIT_SETTLE_MS;
    for (const e of entries) {
      const b = e.borderBoxSize && e.borderBoxSize[0], s = b ? b.inlineSize + "x" + b.blockSize : e.contentRect.width + "x" + e.contentRect.height;
      if (_fitSize.has(e.target) && _fitSize.get(e.target) !== s) settling ? setTimeout(() => _fitObsDirty = !0, FIT_SETTLE_MS) : _fitObsDirty = true;   // a change inside the settle window is re-checked one window later
      _fitSize.set(e.target, s);
    }
  });
  for (const el of document.querySelectorAll("#hud > *, #hud-dock > *, .dock > *, [data-hl]")) if (!_fitSeen.has(el)) { _fitSeen.add(el); _fitObs.observe(el); }
}
function fitBoxesSettled() { return !!_fitObs && !_fitObsDirty && ++_fitSkips <= FIT_SKIP_MAX; }
let _fitPending = false;   // invalidateFit mid-tick: do not publish --hud-fit-stamp until the next fitHud
// _fitStamped: a stamp is published and no clash has voided it since.
// _fitClashRun: consecutive same-key ticks that re-opened the fit for a clash.
let _fitStamped = false, _fitClashRun = 0;
// The post-write clash probe's skip key (#2240): what decides a clash, read without layout.
let _stampKey = "", _stampWait = 0;
// The same bound for the stamp probe (#7239): a clash it cannot clear on key `_stampClashKey` re-ran up to 8 passes
// of rect reads every 10 Hz tick. After FIT_CLASH_TRIES probes on one key it waits out the 3 s backstop like fitHud.
let _stampClashKey = "", _stampClashRun = 0;
const FIT_CLASH_TRIES = 5;
// Track visibility and width changes of moved pieces. AERO counts down and changes mode all lap:
// keyed on `hidden` alone it widened past the screen edge after the fit and
// stayed there until the 3 s same-key re-measure (hud-survey 1280x720 cockpit:
// aero right edge 1297 of 1280). textContent costs no layout; a length that
// changes re-fits once, and the countdown only does so when a digit rolls over.
// A chip css/track-detail.css hides (touch cockpit strip: body[data-hl-set=cockpit]:not(.desktop),
// not player-placed) counts as hidden too: its ERS glyph / AERO countdown re-ran the full fit
// ~0.5/s for a box nobody sees (perf hunt 8). Mirrors that selector without a layout read.
const _HL_CSS_HID = new Set(["hud-energy", "hud-tyre", "hud-ot", "hud-aero", "hud-bb"]);
let _blueHeld = null;
function hlKey() {
  const strip = typeof document !== "undefined" && document.body?.dataset?.hlSet === "cockpit" && !Dom.isDesktop();
  let k = "";
  for (let i = 0; i < _hlEls.length; i++) {
    const el = _hlEls[i];
    if (el.hidden || (strip && _HL_CSS_HID.has(el.id) && !el.hasAttribute?.("data-hl-user"))) k += "h";
    // #hud-speed-n reserves three tabular digits for the whole 0–999 range. Only the unit can resize the plate.
    else if (el.id === "hud-speed" && el.lastElementChild) k += "s" + el.lastElementChild.textContent + ",";
    else k += "v" + (el.textContent || "").length + ",";
  }
  return k;
}
// THE TWO READS THE FIT MEMO NEVER COVERED. Both getComputedStyle(root) calls
// in fitHud sat ABOVE its `_fitWait` early return, so the 3 s same-key backoff
// paced the getBoundingClientRect pass and nothing else: these ran at the full
// ~10 Hz HUD tick, in every race, for every player. And the computed read is
// the DEFAULT path rather than the exceptional one — root.style is empty until
// the player touches HUD SIZE, so an untouched slider means both reads every
// tick forever.
//
// getComputedStyle itself is cheap; getPropertyValue against a dirty tree is
// not, and the tree is dirty by construction — syncHudLayoutClasses() runs
// immediately before fitHud(), and the end-of-tick call follows the tick's writes.
//
// What they read are STYLESHEET defaults, from `@media (pointer: coarse)` and
// the viewport, so they can only change when the viewport or the body classes
// change. That is the same layout-free pair already in the fit key, so cache on
// it: one flush per real change instead of twenty a second. Measured on this
// project's own instrument before and after at 0.1 ms/s of accessor time in a
// container whose tree stays clean — so this is a structural fix, not a
// measured win, and the honest claim is that it removes a per-tick flush whose
// cost depends on a tree this box does not reproduce.
let _cssRootKey = "", _cssScale = 1, _cssMult = 1, _cssDrop = 15;
function syncComputedRootVars() {
  // The computed value includes an INLINE --hud-scale / --hud-btn-scale: a camera switch at HUD 150 %
  // cached 1.5 as the "stylesheet default", so reverting HUD SIZE kept the 150 % caps (UI-HUNT-2-HUD 10c).
  const e = UiScale.env();   // the inline wishes (HudEnv, js/ui/scale.js)
  const k = vpW() + "x" + vpH() + "|" + document.body.className + "|" + e.hud + "|" + e.btn;
  if (k === _cssRootKey) return;
  _cssRootKey = k;
  // typeof-guarded: this module is exercised in a VM on tests/helpers/mini-dom,
  // which has no getComputedStyle — the same guard the reads below carried.
  if (typeof getComputedStyle !== "function") { _cssScale = 1; _cssMult = 1; _cssDrop = 15; return; }
  // ONE CSSStyleDeclaration for both: the flush happens on first access, so two
  // getComputedStyle calls were two chances to pay for it.
  const cs = getComputedStyle(document.documentElement);
  _cssScale = UiScale.env(true).hud || 1;
  // calc() in a custom property is not reduced at computed-value time — the
  // token reads back as a literal string and coerces to NaN — so --hud-btn-mult
  // is resolved from its own factor rather than parsed out of the calc.
  _cssMult = +cs.getPropertyValue("--hud-btn-mult") || 1;
  _cssDrop = parseFloat(cs.getPropertyValue("--limits-drop")) || 15;   // css/hud.css F-17: the LIMITS chip's drop
}
let _hudTop = null, _hudBottom = null, _dockL = null, _dockR = null;   // the four fit handles never change identity
// LEFT-HANDED (body.mirror-controls) flips #hud-dock (row-reverse), so #dock-right paints on the LEFT. The fit
// reasons in screen sides, so pick each handle by the side it is painted on (re-picked at every fit).
let _dockMir = null;
function pickDocks() { const m = document.body.classList.contains("mirror-controls"); if (_dockL && m === _dockMir) return; _dockMir = m; const a = document.getElementById("dock-left"), b = document.getElementById("dock-right"); _dockL = m ? b : a; _dockR = m ? a : b; }
// fitHud's dock buttons, queried once per dock layout, not per 10 Hz tick: layoutDocks (game.js) re-parents GROUPS and
// pickDocks swaps the handles, so the cache keys on [dockL, its children…, dockR, …]; invalidateFit drops it too.
let _dockBtns = null, _dockKids = [];
function dockKidsSame() {
  let i = 0;
  for (const d of [_dockL, _dockR]) {
    if (_dockKids[i++] !== d) return false;
    if (d) for (let j = 0; j < d.children.length; j++) if (_dockKids[i++] !== d.children[j]) return false;
  }
  return i === _dockKids.length;
}
function dockButtons() {
  if (_dockBtns && dockKidsSame()) return _dockBtns;
  _dockBtns = []; _dockKids = [];
  for (const d of [_dockL, _dockR]) if (_dockKids.push(d) && d) { _dockKids.push(...d.children); _dockBtns.push(...d.querySelectorAll(".touchbtn, .shiftbtn, .steerbtn")); }
  return _dockBtns;
}
// PORTRAIT CUSTOM DOCKS SHARE THE BOTTOM ROW (#8623 N2): Bryce's 120 % steer pair beside his two-column pedal dock
// is 402 px on a 393 px phone, so OT / AERO sat on STEER RIGHT. Scale both by the overlap's share of their widths
// (css/overlays.css --hud-z-dock-p). DockLayout re-clamps offset buttons non-linearly as the zoom moves (~125 px of
// slack from a 6 % shrink), so slack never grows k back within one layout: k only steps down until the layout key
// (viewport, DockLayout's requested scheme, BUTTON SIZE / shape, mirror, edit mode, drive layout, per-control sizes;
// never the painted, zoom-clamped offsets) changes.
let _dockPKey = "";
function fitPortraitDocks() {
  const de = document.documentElement, s = de.style, P = "--hud-z-dock-p", k0 = +s.getPropertyValue(P) || 1, bd = document.body;
  const box = (d) => [...d.querySelectorAll(".touchbtn:not([hidden])")].reduce((b, e) => { const r = e.getBoundingClientRect(); return r.width ? [Math.min(b[0], r.left), Math.max(b[1], r.right), Math.min(b[2], r.top), Math.max(b[3], r.bottom)] : b; }, [1e9, -1e9, 1e9, -1e9]);
  const a = !Dom.isDesktop() && _dockL?.hasAttribute("data-dock-custom") && matchMedia("(orientation: portrait)").matches && box(_dockL), b = a && box(_dockR);
  const meet = b && a[2] < b[3] && b[2] < a[3], key = meet && [vpW(), vpH(), typeof DockLayout !== "undefined" && DockLayout.requested?.(), s.getPropertyValue("--hud-btn-scale"), de.getAttribute("data-btn-shape"), bd.classList.contains("mirror-controls"),
    bd.getAttribute("data-dock-edit"), _dockL.getAttribute("data-drive-layout"), ...dockButtons().map((e) => e.hidden + e.style.cssText.replace(/translate[^;]*/, ""))].join("|"), same = key === _dockPKey;
  if (meet) _dockPKey = key;
  let k = meet ? Math.max(0.6, Math.min(1, Math.floor(k0 * (1 - (a[1] + FIT_AIR - b[0]) / (a[1] - a[0] + b[1] - b[0])) * 100) / 100)) : 1;
  if (meet && same && k > k0) k = k0;
  if (k !== k0) k < 1 ? s.setProperty(P, String(k)) : s.removeProperty(P);
}
// THE BUDGET IS THE UN-MOVED LAYOUT. MOVE & SIZE (js/ui/hud-layout.js) paints a
// player offset on top of each element with `translate` / `scale` (data-hl,
// --hl-x/-y in screen %, --hl-s, origin --hl-o), and getBoundingClientRect
// includes both. Budgeting fitHud's bands from those rects made a moved map or
// a SIZE-200 gearbox shrink the WHOLE band, the pedals and the safe-area
// insets, so fitHud asks every rect it budgets of the layout the offset sits on.
// Undone in arithmetic rather than by stripping data-hl for a measuring pass:
// no style churn, no MutationObserver traffic, nothing a transition could catch
// mid-way. The screen translate is exactly --hl-x% of innerWidth (the CSS divides
// by the band zoom for that; HudLayout.fit corrects in the same units). A scale
// about origin O maps the un-moved box U to O + t + s*(U - O); O sits in the box
// BEFORE the element's own `transform` (the centred pieces' translateX(-50%)),
// whose shift d is read as a share of the layout box, so
// U.left = moved.left - t + (fx*w - d)*(s - 1).
const _HL_O = { left: 0, right: 1, top: 0, bottom: 1 };
function layoutRect(el) {
  const r = el.getBoundingClientRect();
  const clearX = parseFloat(el.style.getPropertyValue("--hud-clear-x")) || 0;
  const clearY = parseFloat(el.style.getPropertyValue("--hud-clear-y")) || 0;
  if (!r.width || !el.hasAttribute || !el.hasAttribute("data-hl")) return clearX || clearY
    ? { ...r, left: r.left - clearX, right: r.right - clearX, top: r.top - clearY, bottom: r.bottom - clearY, width: r.width, height: r.height } : r;
  const st = el.style, s = +st.getPropertyValue("--hl-s") || 1;
  const w = r.width / s, h = r.height / s;
  let left = r.left - clearX - (+st.getPropertyValue("--hl-x") || 0) * vpW() / 100;
  let top = r.top - clearY - (+st.getPropertyValue("--hl-y") || 0) * vpH() / 100;
  if (s !== 1) {
    let fx = 0.5, fy = 0.5, dx = 0, dy = 0;
    for (const k of String(st.getPropertyValue("--hl-o") || "").trim().split(/\s+/)) {
      if (k === "left" || k === "right") fx = _HL_O[k]; else if (k === "top" || k === "bottom") fy = _HL_O[k];
    }
    const m = typeof getComputedStyle === "function" ? /matrix\(([^)]*)\)/.exec(getComputedStyle(el).transform || "") : null;
    if (m) {
      const v = m[1].split(",").map(Number);
      if (el.offsetWidth) dx = v[4] / el.offsetWidth * w;
      if (el.offsetHeight) dy = v[5] / el.offsetHeight * h;
    }
    left += (fx * w - dx) * (s - 1); top += (fy * h - dy) * (s - 1);
  }
  return { left, top, right: left + w, bottom: top + h, width: w, height: h };
}
// THE RADIO CARD'S SLOTS AND THE DOCK LANE live in js/ui/hud-radio-lane.js (#3261).
// top / docks / fitKey are getters: pickDocks and the fit move what they return.
const { invalidateLaneRects, dropLaneRects, announceLane, announceLaneTick, radioTopSlot, radioPaintedCollapse, radioPaintedKey,
  radioPaintedCollapseTick, laneRectMisses, resetLaneRectMisses } = HudRadioLane.create(G, {
  vpW, vpH, write: _w, fitKey: () => _fitKey, top: () => _hudTop, docks: () => [_dockL, _dockR],
});
// THE MIRROR AS PAINTED, for the centre column under it. The flag and the
// radio card clear the mirror through --mir-bot (css/hud.css), which is built
// from the mirror's SHIPPED box — so a mirror MOVE & SIZE grew (s150) or moved
// down (y+10) sat over the caution flag (survey 2026-10-04, 1280x720: #hud-flag
// under #hud-mirror by 185x25 / 185x36). Published in SCREEN px, and only while
// the painted frame actually crosses the centre column the two hang in (a
// mirror moved aside frees it); css/hud.css folds it into --mir-bot with a
// max(), so it can only ever push them further down. Nothing the mirror's own
// box depends on reads it, so it cannot feed back. Run inside the fit: a move
// re-fits through HudLayout.apply, and hud-mirror-on is in the fit key.
const MIR_COL = 230;   // half-width of the centre column, px: the widest card at 440 plus its air
/** F-04: the one writer of --dock-r-w (screen-independent px, clamped at 0). */
function setDockRW(root, v) { hStyle(root, "--dock-r-w", (v > 0 ? v : 0).toFixed(1) + "px"); }
let _mirEl;
function mirrorClear(root) {
  if (_mirEl === undefined) _mirEl = document.getElementById("hud-mirror");
  const on = _mirEl && !_mirEl.hidden && document.body.classList.contains("hud-mirror-on");
  const r = on ? _mirEl.getBoundingClientRect() : null, cx = vpW() / 2;
  const b = r && r.width && r.left < cx + MIR_COL && r.right > cx - MIR_COL ? r.bottom : 0;
  hStyle(root, "--mir-paint-b", b.toFixed(1) + "px");
}
/** Conservative rect overlap — same 0.5 px slack as hud-layout.spec.js probes. */
const manualHud = (el) => !!(el && el.hasAttribute && el.hasAttribute("data-hl-user"));
// The cap passes measure the factory phone seed (data-hl-seed, js/ui/hud-layout.js) like an automatic piece.
const capManual = (el) => manualHud(el) && !el.hasAttribute("data-hl-seed");
function _hudRectsHit(a, b) {
  return !!(a && b && a.width > 0 && b.width > 0
    && a.left < b.right - 0.5 && b.left < a.right - 0.5
    && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5);
}
function _boostOnRightHalf() {
  const boost = typeof document !== "undefined" ? document.getElementById("btn-boost") : null;
  if (!boost || boost.hidden) return null;
  const br = boost.getBoundingClientRect();
  if (!(br.width && br.height)) return null;
  if ((br.left + br.right) / 2 < vpW() / 2) return null;
  return boost;
}
let _hudGaps = null;
/** True when the gap plate is painted beside the map and still rects onto the tower. */
function towerGapsPaintedClash() {
  if (Dom.isDesktop()) return false;
  if (document.documentElement.dataset.gapDrop) return false;
  const tower = _hudTop || (typeof document !== "undefined" ? document.querySelector(".hud-top") : null);
  if (!_hudGaps || !_hudGaps.isConnected) _hudGaps = document.querySelector(".hud-gaps");
  const gaps = _hudGaps, bc = document.body.classList;
  // css/hud.css hides the strip outright under these: no computed-style read needed.
  if (!tower || !gaps || manualHud(tower) || manualHud(gaps) || gaps.hidden || bc.contains("hud-hide-gaps") || bc.contains("bc-on")) return false;
  try {
    const gs = getComputedStyle(gaps);
    if (gs.display === "none" || gs.visibility === "hidden") return false;
  } catch (_) { return false; }
  const gr = gaps.getBoundingClientRect();
  if (!(gr.width && gr.height)) return false;
  const tr = tower.getBoundingClientRect();
  if (!(tr.width && tr.height)) return false;
  return _hudRectsHit(tr, gr);
}
/** Drop the gap strip under the tower when the painted boxes still overlap (hud-layout: .hud-top+.hud-gaps). */
function gapPaintedDrop() {
  if (!towerGapsPaintedClash()) return false;
  _gapDrop = true;
  document.documentElement.dataset.gapDrop = "1";
  const gaps = document.querySelector(".hud-gaps");
  if (gaps) void gaps.offsetHeight;
  return true;
}
/** Gap strip painted over the rear-view mirror frame (#3271: portrait cockpit, the dropped strip sits in the mirror's row). */
function gapsMirrorPaintedClash() {
  if (Dom.isDesktop() || !_mirEl || _mirEl.hidden || !document.body.classList.contains("hud-mirror-on")) return false;
  const gaps = document.querySelector(".hud-gaps");
  if (!gaps || gaps.hidden || manualHud(gaps) || manualHud(_mirEl) || document.body.classList.contains("hud-hide-gaps")) return false;
  return _hudRectsHit(gaps.getBoundingClientRect(), _mirEl.getBoundingClientRect());
}
/** Park the strip under the mirror frame; css/hud.css reads --mir-paint-b through [data-gap-mir]. */
function gapMirrorDrop() {
  if (document.documentElement.dataset.gapMir || !gapsMirrorPaintedClash()) return false;
  document.documentElement.dataset.gapMir = "1";
  void document.documentElement.offsetHeight;
  return true;
}
const _PEDAL_STEER = () => [els.btnBrake, els.btnThrottle, els.btnSteerLeft, els.btnSteerRight];
const _hitPedalSteer = (rr) => _PEDAL_STEER().some((el) => el && !el.hidden && _hudRectsHit(rr, el.getBoundingClientRect()));
/** Slide #hud-aero right past a steer/pedal button it paints over (#3272), never into the right dock. */
function nudgeAero(z) {
  const aero = els.aero, ar = aero && !manualHud(aero) && !aero.hidden ? aero.getBoundingClientRect() : null;
  if (!ar || !ar.width) return;
  let need = 0, limit = Infinity;
  for (const el of _PEDAL_STEER()) {
    const b = el && !el.hidden ? el.getBoundingClientRect() : null;
    if (!b || !_hudRectsHit(ar, b)) continue;
    if (b.left + b.right < ar.left + ar.right) need = Math.max(need, b.right + 8 - ar.left);
    else limit = Math.min(limit, b.left - 8 - ar.right);
  }
  if (need <= 0.5 || need > limit) return;
  aero.style.position = "relative";
  aero.style.left = ((parseFloat(aero.style.left) || 0) + need / z).toFixed(1) + "px";
}
/** Painted phone readout-on-control clashes the spec measures (not budget math). */
function phonePaintedClash(boostIn) {
  if (Dom.isDesktop()) return false;
  if (towerGapsPaintedClash() || gapsMirrorPaintedClash()) return true;
  const sectors = els.hudSectors;
  const boost = boostIn !== undefined ? boostIn : _boostOnRightHalf();   // a caller that already measured it this tick passes it
  if (sectors && !manualHud(sectors) && !sectors.hidden && boost && _hudRectsHit(sectors.getBoundingClientRect(), boost.getBoundingClientRect())) return true;
  const rel = typeof document !== "undefined" ? document.getElementById("hud-rel") : null;
  if (rel && !manualHud(rel) && !rel.hidden) {
    const rr = rel.getBoundingClientRect();
    // Pedals are #btn-* siblings, not #dock-left children (index.html).
    if (_dockL) {
      for (const g of _dockL.children) {
        if (g.hidden) continue;
        const box = g.getBoundingClientRect();
        if (box.width && box.height && _hudRectsHit(rr, box)) return true;
      }
    }
    if (_hitPedalSteer(rr)) return true;
  }
  if (els.aero && !manualHud(els.aero) && !els.aero.hidden && _hitPedalSteer(els.aero.getBoundingClientRect())) return true;
  return false;
}
/** Phone-only: after REL/sectors/announce land, re-fit rows and publish stamp. */
function phoneFitStampSync(scale, force) {
  if (Dom.isDesktop()) return;
  const root = document.documentElement;
  const DOCK_AIR = 12;
  if (!_hudTop) {
    _hudTop = document.querySelector(".hud-top");
    _hudBottom = document.querySelector(".hud-bottom");
  }
  pickDocks();
  let sarPx = null;   // --sar is constant for one call: read once, not per clash pass
  const bumpDock = () => {
    const boost = _boostOnRightHalf();
    if (!boost) return false;
    const br = boost.getBoundingClientRect();
    if (!(br.width && br.height)) return false;
    const probe = els.hudSectors || _hudTop || els.minimap;
    const zTop = (+root.style.getPropertyValue("--hud-z-top") || scale || 1);
    const live = probe && probe.currentCSSZoom > 0 ? probe.currentCSSZoom : zTop;
    const z = Math.min(zTop, live) || 1;
    if (sarPx === null) sarPx = Dom.safeInsets(root).r;
    const midCap = Math.max(0, (vpW() / 2) / z - 10 - sarPx / z);
    const need = Math.min(
      Math.max(0, (vpW() - br.left) / z - 10 - sarPx / z + DOCK_AIR / z),
      midCap
    );
    setDockRW(root, need);
    if (els.hudSectors) void els.hudSectors.offsetHeight;
    if (_dockR) void _dockR.offsetHeight;
    return true;
  };
  const shrinkSectors = () => {
    const secEl = els.hudSectors;
    const boost = _boostOnRightHalf();
    if (!secEl || manualHud(secEl) || secEl.hidden || !boost) return false;
    const br = boost.getBoundingClientRect();
    const secR = secEl.getBoundingClientRect();
    if (!secR.width || !_hudRectsHit(secR, br)) return false;
    const zTop = (+root.style.getPropertyValue("--hud-z-top") || scale || 1);
    const live = secEl.currentCSSZoom > 0 ? secEl.currentCSSZoom : zTop;
    const z = Math.min(zTop, live) || 1;
    const worst = secR.right - (br.left - DOCK_AIR);
    if (!(worst > 0.5)) return false;
    const curW = secR.width / z;
    secEl.style.maxWidth = Math.max(48, curW - worst / z).toFixed(1) + "px";
    void secEl.offsetHeight;
    return true;
  };
  // REL's own tick already re-fit it if its key moved; fitRows writes then reads,
  // so an unconditional call here forced a layout every phone tick (#2151).
  dep.HudRelative?.refit?.(force) || dep.HudRelative?.fitRows?.();
  // A steady tick (nothing that places a readout moved since the last clear verdict) skips the
  // probe: its rect reads were one forced layout per tick after this tick's writes (#2240). Any key
  // change, a forced sync, a voided stamp or the 3 s backstop probes as before.
  const sk = radioPaintedKey(root) + "|" + _fitKey + "|" + (dep.HudRelative?.fitKey?.() || "")
    + "|" + (els.hudSectors ? (els.hudSectors.hidden ? "h" : "v") : "-");
  if (!force && _fitStamped && !_fitPending && sk === _stampKey && --_stampWait > 0) return;
  // A clash that outlived FIT_CLASH_TRIES probes on this key: the stamp stays voided, the verdict and gapMir stand.
  if (!force && !_fitPending && sk === _stampClashKey && _stampClashRun > FIT_CLASH_TRIES && --_stampWait > 0) return;
  if (els.aero && els.aero.style.left) { els.aero.style.left = ""; els.aero.style.position = ""; }   // a stale #3272 nudge: the probe re-applies it
  // One probe per pass: the verdict after the last pass feeds the stamp below.
  if (root.dataset && "gapMir" in root.dataset) delete root.dataset.gapMir;   // re-derived by the probe below
  let clash = phonePaintedClash();
  for (let pass = 0; pass < 8 && clash; pass++, clash = phonePaintedClash()) {
    if (gapPaintedDrop() || gapMirrorDrop()) continue;
    dep.HudRelative?.fitRows?.();
    bumpDock();
    shrinkSectors();
    nudgeAero((els.aero && els.aero.currentCSSZoom) || scale || 1);
  }
  // A custom property written on <html> invalidates style for the whole tree and
  // wakes sheet-shape's watchScale observer, so the 10 Hz tick must not rewrite
  // it while nothing changed. A new stamp means "a clash cleared" (or a probe
  // asked via syncPhoneFit, whose waiters need a fresh value each call).
  if (!clash && !_fitPending) {
    if (force || !_fitStamped) {
      _fitClearSeq = (_fitClearSeq + 1) | 0;
      hStyle(root, "--hud-fit-stamp", String(_fitClearSeq));
      _fitStamped = true;
    }
  } else { hStyle(root, "--hud-fit-stamp", ""); _fitStamped = false; }
  _stampKey = clash ? "" : sk;
  if (!clash) { _stampClashKey = ""; _stampClashRun = 0; }
  else if (sk === _stampClashKey) _stampClashRun++;
  else { _stampClashKey = sk; _stampClashRun = 1; }
  _stampWait = 30;
}
function fitHud() {
  // Cinematic HUD: OFF and "any open .screen" hide #hud via display:none.
  // Measuring then is a forced reflow on a 0×0 box (~10 Hz) that cannot
  // change a cap — skip until the HUD is visible again (className is in
  // the fit key, so the next tick re-fits).
  if (document.body.classList.contains("hud-hidden")) return;
  const root = document.documentElement;
  // INLINE first (the player moved HUD SIZE), else the COMPUTED value — not a
  // bare `|| 1`. The coarse-pointer default lives in the stylesheet, not in
  // root.style, so the inline read is empty until the slider is touched: a bare
  // fallback reports 1 while the HUD renders at whatever `@media (pointer:
  // coarse)` says, and every `cap < scale` comparison below is then judged
  // against the wrong number. Harmless while that default IS 1 (which
  // tests/unit/scale-defaults.test.mjs pins), and exactly the defect that sized
  // the dock cap 25% small when --hud-btn-scale grew a ratio — same shape, same
  // fix. typeof-guarded for the mini-dom VM, as the btnScale read is.
  // Both computed-root reads, once, behind a layout-free key — see
  // _cssRootKey above for why they could not stay where they were.
  syncComputedRootVars();
  const scale = UiScale.env().hud || _cssScale;
  // body.className is part of the key: cycling STEERING MODE re-parents the
  // dock groups (layoutDocks), so the tallest column's height changes while
  // viewport and scale do not — without it the key holds the stale dock cap for
  // the whole 3 s backoff (measured: the steer-cycling audit cells clipped at
  // 150% while the plain hud cell, same everything, was clean). Every mode
  // flip toggles a body class (manual / steer-buttons / steer-touch), so the
  // class string is exactly the re-fit trigger needed, read without layout.
  // The gap chip's TEXT is part of the key: its width follows the live gap
  // string ("+2.1s" -> "+14.6s" is ~15px at 150%), and with only the 3 s
  // same-key re-measure a mid-window growth overlapped the POS tile until
  // the next forced read (seen on a phone at HUD 152%). textContent.length
  // is layout-free; a length change re-fits on the next tick.
  const gapLen = (els.gapA ? els.gapA.textContent.length : 0) * 100 +
    (els.gapB ? els.gapB.textContent.length : 0);
  // The sector box grows from bare padding to three rows the first time
  // HudReadouts.sectors builds its rows, and --hud-sec-h (the offset the track-limits chip hangs
  // off) is measured from it. Nothing else in this key moves at that moment, so
  // without the row count the published height stayed at the empty box's for
  // the whole 3 s same-key backoff. childElementCount costs no layout.
  const secRows = els.hudSectors ? els.hudSectors.childElementCount : 0;
  const placedSectors = manualHud(els.hudSectors);
  // BUTTON SIZE is independent, including its unset CSS default.
  const mult = _cssMult;
  const btnScale = +root.style.getPropertyValue("--hud-btn-scale") || mult;
  // DELTA unhides inside the centred tower mid-race (first valid best lap, or a
  // ghost in TT): it widens the tower, so it is part of the key, not left to the
  // 3 s same-key re-measure with the tower painted over the gap strip.
  // A MOVED piece that unhides is the same case for HudLayout.fit's on-screen
  // clamp, which skips whatever has no box: with CORNERS (energy/tyre x-34) at
  // 1280x720 TYRES unhid after the fit and ended at x -92 for good (survey
  // 2026-10-04). So each data-hl element's `hidden` is in the key — a list
  // re-read only on a full fit (HudLayout.apply invalidates it), a flag read
  // per tick, no layout.
  // Which dock buttons are showing is part of the key: showTouchControls hides/unhides BOOST, OT, AERO
  // and the shifts after the first fit, and a taller column under a stale cap overflowed the top.
  let dockSig = "";
  for (const b of dockButtons()) dockSig += b.hidden ? "0" : "1";   // the list is cached; per tick only `.hidden`
  const head = vpW() + "x" + vpH() + "@" + scale + "+" + btnScale + "|" + gapLen + "." + secRows + "." + dockSig + (_rx.delta && !_rx.delta.hidden ? "d" : "") + "|";
  const tail = "|" + document.body.className;
  const sameKey = head + hlKey() + tail === _fitKey;
  if (sameKey && _fitWait === 1 && fitBoxesSettled()) _fitWait = 31;   // backstop due, nothing resized: wait another 3 s
  if (sameKey && --_fitWait > 0) { if (_fitObs && !_fitObsDirty) { _fitClashRun = 0; return; } // settled: no gBCR / getComputedStyle this backoff
    // Same-key backoff must not lock a short --dock-r-w while wrap-reverse
    // still crawls BOOST left under load (CI oversize APEX_WORKERS=2:
    // #hud-sectors+btn-boost after the wait already saw clearance).
    let clash = false, boost;
    if (!placedSectors && !Dom.isDesktop() && els.hudSectors && !els.hudSectors.hidden) {
      const s = els.hudSectors.getBoundingClientRect();
      boost = _boostOnRightHalf();
      const b = boost ? boost.getBoundingClientRect() : null;
      // Only a RIGHT-half BOOST can clash with the sectors plate's dock inset.
      if (b && b.width && s.width && s.right > b.left - 8 && s.left < b.right + 8
          && s.top < b.bottom && b.top < s.bottom) clash = true;
      else {
        const ann = typeof document !== "undefined" ? document.getElementById("announce") : null;
        if (ann && !manualHud(ann) && !ann.hidden && !ann.hasAttribute("data-lane-collapsed")) {
          const a = ann.getBoundingClientRect();
          if (a.width > 0 && s.width && s.left < a.right - 0.5 && a.left < s.right - 0.5
              && s.top < a.bottom - 0.5 && a.top < s.bottom - 0.5) clash = true;
        }
      }
    }
    if (!clash && phonePaintedClash(boost)) clash = true;
    if (!clash) { _fitClashRun = 0; return; }
    // A clash the fit cannot resolve (REL x BRAKE when hud-relative's cap guard
    // refuses, S3 x BOOST at high HUD SIZE) re-opened the full fit, up to 8
    // passes of layout reads, on every 10 Hz tick. A few tries per key, then the
    // 3 s cadence; a changed key (below) starts over.
    if (++_fitClashRun > FIT_CLASH_TRIES) return;
    _fitWait = 0;
  }
  _hlEls = document.querySelectorAll ? document.querySelectorAll("[data-hl]") : [];
  const key = head + hlKey() + tail;
  // A CHANGED key (resize / hud-scale) re-fits at the next tick; the counter
  // only paces the same-key safety re-measure: 30 ticks at the ~10 Hz HUD
  // tick ≈ 3 s between forced layout reads while nothing changed.
  if (key !== _fitKey) _fitClashRun = 0;
  _fitKey = key; _fitWait = 30; _stampKey = ""; _stampWait = 0;   // a full fit ran: the next stamp tick probes (once, for a held clash)
  _fitPending = false;
  fitWatch(); _fitObsDirty = false; _fitAt = _fitNow(); _fitSkips = 0;
  // CAPS AT A CANONICAL ZOOM, LENGTHS AT THE PAINTED ONE (#2882, #2941). Font metrics
  // quantize with zoom, so caps read at the zoom on screen were path-dependent (844x390:
  // 0.95 from HUD 100, 0.94 from 200). The cap pass reads both bands at zoom 1: one cap
  // per viewport, min(scale, cap) monotonic. The paint pass re-measures under it, so
  // --hud-top-h is the painted tower (667x375: 48 px painted vs 46.4 published).
  const zWas = [root.style.getPropertyValue("--hud-z-top"), root.style.getPropertyValue("--hud-z-bot")];
  _fitCanon = null;
  if (fitPass(true, scale, btnScale, placedSectors)) fitPass(false, scale, btnScale, placedSectors);
  else ["--hud-z-top", "--hud-z-bot"].forEach((p, i) => (zWas[i] ? root.style.setProperty(p, zWas[i]) : root.style.removeProperty(p)));   // nothing laid out
}
let _fitCanon = null;   // the cap pass's { top, bot, topMax }, consumed by the paint pass
// Shared lets the wide fit writes and the rest of this HUD reads. Getters so
// HudFit's fitPass and the radio-lane closures see one binding (PR #7923 m2a).
const live = {
  get _cssDrop() { return _cssDrop; },
  get _dockL() { return _dockL; },
  get _dockMir() { return _dockMir; },
  get _dockR() { return _dockR; },
  get _fitCanon() { return _fitCanon; }, set _fitCanon(v) { _fitCanon = v; },
  get _fitKey() { return _fitKey; }, set _fitKey(v) { _fitKey = v; },
  get _fitPending() { return _fitPending; }, set _fitPending(v) { _fitPending = v; },
  get _fitRetry() { return _fitRetry; }, set _fitRetry(v) { _fitRetry = v; },
  get _fitTrace() { return _fitTrace; }, set _fitTrace(v) { _fitTrace = v; },
  get _fitWait() { return _fitWait; }, set _fitWait(v) { _fitWait = v; },
  get _gapDrop() { return _gapDrop; }, set _gapDrop(v) { _gapDrop = v; },
  get _gapTight() { return _gapTight; }, set _gapTight(v) { _gapTight = v; },
  get _hudBottom() { return _hudBottom; }, set _hudBottom(v) { _hudBottom = v; },
  get _hudTop() { return _hudTop; }, set _hudTop(v) { _hudTop = v; },
};
const { fitPass } = HudFit.create(G, {
  els, dep, live, FIT_AIR, ROW_AIR, _gapW, _noCssZoom, vpW, vpH,
  layoutRect, capManual, hStyle, hUnstyle, pickDocks, dockButtons, fitPortraitDocks,
  setDockRW, mirrorClear, announceLane, radioTopSlot, radioPaintedCollapse, dropLaneRects,
});


// Gear, tachometer and speed — every frame (updateHud, above its 10 Hz gate).
// The gearbox chip (gear + tach) is display:none under body.cockpit-cam
// (css/track-detail.css — no breakpoint brings it back): its writes wait,
// and the cockpit-cam toggle's own refreshHud(true) repaints it on the way out.
// The bar width is compared as a whole percent: Math.round IS toFixed(0) for
// 0..100 (both round half up), so the string is built only when it moves.
let _rpmPct = -1;
// #hud-speed's .hud-unit sibling — resolved once. AppearanceOpts.applyReadability
// still writes "KM/H" for settings copy; paintInstruments re-asserts the short
// plate (KPH/MPH) every frame so phone-cockpit float matches the wheel LCD.
let _speedUnitEl = null;
function speedUnitEl() {
  if (_speedUnitEl) return _speedUnitEl;
  if (els.speed && els.speed.parentElement) _speedUnitEl = els.speed.parentElement.querySelector(".hud-unit");
  return _speedUnitEl;
}
function ledEls() {   // the shift-light strip, built into #hud-tach on first paint (aria-hidden)
  if (_leds || !els.tach) return _leds;
  const b = els.tach.appendChild(document.createElement("b")); b.setAttribute("aria-hidden", "true");
  return (_leds = Object.assign(Array.from({ length: LED_N }, () => b.appendChild(document.createElement("i"))), { strip: b }));
}
function paintDash(p) { paintInstruments(p); const l = _tachOn && ledEls(), s = l && shiftLeds(p.rpm, _redline);   // LEDs outside paintInstruments: its VM test
  if (s) { for (let i = 0; i < LED_N; i++) hToggle(l[i], "on", i < s.lit); hData(l.strip, "flash", s.flash ? "" : null); } }
function paintInstruments(player) {
  // HYSTERESIS: a single 0.92 threshold flickered the class (and restarted its
  // pulse animation) every tick the needle hovered on the line, which is
  // exactly where a driver holding a gear sits. Enter at 92%, leave at 89%.
  _redline = player.rpm > MAX_RPM * (_redline ? 0.89 : 0.92);
  if ((_tachOn = (!dep.HudElements || dep.HudElements.isOn("gear")) && !document.body.classList.contains("cockpit-cam"))) {
    const rpmFrac = clamp((player.rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM), 0, 1);
    const g = "" + player.gear;   // GEAR POP on a shift (not the first paint); none under Reduce Motion
    if (g !== _gearShown && _gearShown && !motionReduced()) hData(els.gear, "pop", (_popOdd = !_popOdd) ? "a" : "b");
    hText(els.gear, g);
    const pct = Math.round(rpmFrac * 100);
    // --rpm (0..1, 1 % steps), not width: the fill spans the whole tach and is
    // clipped, so its colour stops sit on fixed RPM (css/hud.css #hud-rpm-fill).
    if (pct !== _rpmPct || !(pct >= 0)) { _rpmPct = pct; hStyle(els.rpmFill, "--rpm", (pct / 100).toFixed(2)); }
    hToggle(els.tach, "redline", _redline);
  }
  _gearShown = "" + player.gear;   // tracked while hidden too: a gear change under cockpit-cam is no pop on the way out
  if (dep.HudElements && !dep.HudElements.isOn("speed")) return;
  const kph = Math.max(0, G.dashKph(player.speed));   // SPEED UNITS is display-only (js/ui/appearance-opts.js); >= 0 like the wheel LCD (reverse read "-26")
  // One SPD plate (HudReadouts.spdPlate): same n + MPH|KPH as the wheel LCD.
  if (_ro && typeof _ro.spdPlate === "function") {
    const plate = _ro.spdPlate(kph);
    hText(els.speed, "" + plate.n);
    hText(speedUnitEl(), plate.unit);
  } else {
    hText(els.speed, "" + (dep.AppearanceOpts ? dep.AppearanceOpts.speed(kph) : Math.round(kph)));
  }
}

// VISUAL SPOTTER: #hud[data-along] ("l" / "r" / "l r") lights the matching
// screen edge (css/hud.css) while a car is alongside. The occupancy is the
// spotter's (js/race/spotter.js side(), via RaceRadio.trafficSide), measured
// before its setting/sound gates, so the glow works with the voice off.
const ALONG = [null, "l", "r", "l r"];
function syncAlong() {
  const rr = G.raceRadio, side = rr && rr.trafficSide ? rr.trafficSide() : 0;
  hData(els.hud, "along", ALONG[side] || null);
}

// Visibility uses explicit state only: checking it must never flush layout.
let _paintSuspended = false;
function hudLayerHidden() {
  return document.hidden === true || document.visibilityState === "hidden" || !!els.hud?.hidden;
}
function hudPaintHidden() {
  return hudLayerHidden() || document.body.classList.contains("hud-hidden");
}
// Spoken race information is independent of the visual HUD toggle.
function speakHud(player, cars, timeTrial) {
  if (_speak && G.state === "race" && sessionOf(timeTrial) === "race") {
    _speak.tick(typeof performance !== "undefined" ? performance.now() : Date.now(),
      { rank: player.retired ? 0 : player.rank, of: cars.length, best: player.best }, G.fmtTime);
  }
  if (!els.flag) return;
  const cn = G.cautionInfo ? G.cautionInfo() : null;
  const { LEVEL, LABEL } = RaceControl;
  const caution = !!(cn && (cn.level > LEVEL.GREEN || cn.owed > 0));
  const txt = !caution ? "" : cn.level === LEVEL.YELLOW ? "YELLOW" + (cn.sector >= 0 ? " S" + (cn.sector + 1) : "")
    : cn.level > LEVEL.YELLOW ? LABEL[cn.level] || "" : "";
  if (caution) {
    if (txt !== _flagSaid) { _flagSaid = txt; if (txt) sayFlag(cn); }
  } else _flagSaid = "";
  const blueCar = _blueHeld = !caution && !timeTrial && _ro && G.track && G.state === "race"
    ? _ro.blueFlag(player, cars, G.track.total, G.vTop() * 0.26, _blueHeld) : null;
  if (blueCar) {
    const lapsUp = Math.round(((blueCar.prog || 0) - (player.prog || 0)) / G.track.total);
    if (blueCar !== _blueSaid || lapsUp !== _blueLaps) {
      _blueSaid = blueCar; _blueLaps = lapsUp;
      sayFlag(null, "BLUE FLAG, LET " + (blueCar.code || "THE LEADER") + " THROUGH");
    }
  }
  return { cn, caution, blueCar, txt };
}

/** A piece HUD ELEMENTS turned off is display:none (body[data-hud-hide]): skip its per-tick JS (#7239).
 *  ARRANGE HUD lifts that hide and shows it as a ghost, so it paints while the editor is open. */
function hudShown(id) {
  return !dep.HudElements || dep.HudElements.isOn(id) || !!document.body.hasAttribute?.("data-hud-arrange");
}
function syncDriveControls(player, canService, timeTrial, showReadouts, spokenFlag) {
  // The touch dock and the pit actions remain operable when HIDE HUD is on.
  const pit = G.pits;
  const canWork = canService && pit?.canWork?.(player) && !G.netPlay?.active?.();
  hHidden(els.workBtn, !canWork);
  hHidden(els.endSessionBtn, !canWork || !timeTrial);
  const gasFeedback = els.btnThrottle?.dataset?.touchFeedback, brakeFeedback = els.btnBrake?.dataset?.touchFeedback;
  if (_ro && (gasFeedback || brakeFeedback)) {
    const cue = _ro.pedalGrip(player, typeof WheelState !== "undefined" && WheelState.enabled());
    hData(els.btnThrottle, "gripCue", gasFeedback && (cue === "spin" || cue === "slip") ? cue : null);
    hData(els.btnBrake, "gripCue", brakeFeedback && cue === "lock" ? cue : null);
  }
  hToggle(els.btnBoost, "on", player.boostOn);
  hData(els.btnBoost, "held", G.state === "race" && player.boostOn && (player.pitState === "box" || pit?.held?.(player) || G.cautionLevel?.() >= 2) ? "1" : null);   // ON but game.js ersHeld blocks deploy (#5783 K3)
  hStyle(els.btnBoost, "--e", (Math.round((player.energy || 0) * 20) / 20).toFixed(2));
  // OVERTAKE (FIA 2026 B7.2.3(c), js/race/overtake-mode.js): EARNED under 1 s at
  // the detection line, granted at the timing line as a 0.5 MJ allowance for
  // that lap. The chip reads the allowance in MJ, the rule's own unit.
  const otMJ = typeof OvertakeMode !== "undefined" ? OvertakeMode.mj(player) : 0;
  const otHeld = otMJ > 0 && !player.otArmed && !(player.otT > 0);   // granted, paused (below OT_MIN_SPEED)
  const pitHeld = G.state === "race" && !(player.otT > 0) && pit?.held?.(player);
  const otOff = G.state === "race" && !(player.otT > 0) && (pitHeld || (typeof G.otEnabled === "function" && !G.otEnabled()));
  let otReason = "";
  if (otOff) {
    const caution = spokenFlag ? spokenFlag.cn : G.cautionInfo?.();
    const leader = G.ranked && G.ranked[0];
    // RaceControl has independent gates. Keep the reason in the HUD so a
    // player knows whether to wait for green, a dry track or the opening lap
    // to pass; the input path still checks c.otArmed in game.js. Only the
    // Safety Car / red flag (B7.2.2c) and LOW GRIP (B7.2.2d) close it; a
    // yellow or VSC flying on lap 1 must not be named as the reason.
    otReason = pitHeld ? "pit-lane"
      : caution && caution.level >= RaceControl.LEVEL.SC ? "caution"
      : caution && caution.lowGrip ? "low-grip"
      : leader && leader.lap > 1 ? "race-control"   // the post-Safety-Car / red-flag hold (otHoldLap)
      : leader ? "opening-lap" : "waiting-for-leader";
  }
  const otReady = !!player.otArmed;
  const otPaused = otHeld && !!player.otOn;
  const otUnavailable = (!(player.otT > 0) && !otReady && !otPaused) || otOff;
  hToggle(els.btnOT, "on", player.otT > 0 || otPaused);
  hToggle(els.btnOT, "armed", otReady && !otOff);
  hAttr(els.btnOT, "aria-disabled", otUnavailable ? "true" : "false");
  hAttr(els.btnOT, "data-state", otOff ? otReason : player.otT > 0 ? "active"
    : otReady ? "ready" : otPaused ? "paused" : otHeld ? "held" : player.otEarned ? "earned" : "pending");
  hToggle(els.btnOT, "dead", otOff);
  const xOpen = (player.aeroX || 0) > 0.05;
  const noZones = !(G.aeroZones && G.aeroZones.length);
  const autoAero = G.raceAeroMode === "auto";
  hToggle(els.btnAero, "on", xOpen);
  hToggle(els.btnAero, "armed", !!player.xArmed && !xOpen);
  hToggle(els.btnAero, "dead", noZones);
  hAttr(els.btnAero, "aria-disabled", autoAero || noZones || !player.xArmed ? "true" : "false");
  hAttr(els.btnAero, "data-state", autoAero ? "automatic" : noZones || !player.xArmed ? "unavailable" : xOpen ? "active" : "armed");
  if (!showReadouts) return;
  if (hudShown("ot")) {
    const ot = player.otT > 0 ? "ot-active" : otOff ? "ot-off" : otReady ? "ot-armed" : player.otEarned ? "ot-cool" : "ot-off";
    hClass(els.ot, ot);
    hData(els.ot, "gate", otReason || null);
    const mjTxt = otMJ.toFixed(2) + " MJ";
    const otText = player.otT > 0 ? "OVERTAKE " + mjTxt
                  : otOff ? (otReason === "pit-lane" ? "OT · PIT LANE"
                    : otReason === "caution" ? "OT · CAUTION"
                    : otReason === "low-grip" ? "OT · LOW GRIP"
                    : otReason === "opening-lap" ? "OT · LAP 1"
                    : otReason === "waiting-for-leader" ? "OT · GRID"
                    : otReason === "race-control" ? "OT · RESTART"
                    : "NO OVERTAKE")
                  : otReady ? "OT READY " + mjTxt
                  : otPaused ? "OT PAUSED " + mjTxt : otHeld ? "OT HELD " + mjTxt
                  : player.otEarned ? "OT · NEXT LAP" : "OT · CLOSE IN";
    hText(els.ot, otText);
    hAttr(els.ot, "aria-label", player.otT > 0 ? hT("hud.overtake.active", { time: mjTxt }, "Overtake active, {time} left")
      : otOff ? (otReason === "pit-lane" ? hT("hud.overtake.pitLane", null, "Overtake unavailable in the pit lane")
        : otReason === "caution" ? hT("hud.overtake.caution", null, "Overtake unavailable under caution")
        : otReason === "low-grip" ? hT("hud.overtake.lowGrip", null, "Overtake off in low grip conditions")
        : otReason === "opening-lap" ? hT("hud.overtake.openingLap", null, "Overtake unavailable on lap 1")
        : otReason === "waiting-for-leader" ? hT("hud.overtake.waitingLeader", null, "Overtake waiting for the leader")
        : otReason === "race-control" ? hT("hud.overtake.restart", null, "Overtake held after the restart — available from the next lap")
        : hT("hud.overtake.unavailable", null, "Overtake unavailable"))
      : otReady ? hT("hud.overtake.ready", { time: mjTxt }, "Overtake ready, {time} — press to deploy")
      : otPaused ? hT("hud.overtake.paused", { time: mjTxt }, "Overtake paused, {time} — press to switch off")
      : otHeld ? hT("hud.overtake.held", { time: mjTxt }, "Overtake allowance held, {time} — unavailable at this speed")
      : player.otEarned ? hT("hud.overtake.earned", null, "Overtake earned — available from the start line")
      : hT("hud.overtake.pending", null, "Overtake unavailable — be within one second at the detection line"));
  }
  if (!hudShown("aero")) return;
  const aeroClass = noZones ? "ax-none" : xOpen ? "ax-open"
    : player.xArmed ? "ax-armed" : "ax-off";
  hClass(els.aero, aeroClass);
  // The TEXT answers "where is the zone", so it keys off position, not arming.
  // Keying it off xArmed showed "AERO 0m" to a car standing INSIDE a zone but
  // too slow to arm — a distance readout of zero, which reads as "the zone is
  // right here" rather than "you are in it". Whether the mode is available is
  // the CLASS's job (ax-armed lights the chip), so the two never contradict.
  const dz = !autoAero && !noZones && !xOpen && G.aeroZoneAhead ? G.aeroZoneAhead(player.s || 0) : Infinity;
  const aeroText = autoAero ? (xOpen ? "AUTO STRAIGHT" : "AERO AUTO")
    : noZones ? "NO AERO ZONE"
    : xOpen ? "STRAIGHT MODE"
    : dz === 0 ? "AERO ZONE"
    : dz < 900 ? "AERO " + Math.round(dz) + "m"
    : "CORNER MODE";
  hData(els.aero, "zone", autoAero ? (xOpen ? "straight" : "auto") : (xOpen || noZones) ? null : dz === 0 ? "in" : dz < 900 ? "near" : null);
  hText(els.aero, aeroText);
  hAttr(els.aero, "aria-label", autoAero ? (xOpen ? hT("hud.aero.autoStraight", null, "Automatic Straight Mode active") : hT("hud.aero.auto", null, "Active aero automatic"))
    : noZones ? hT("hud.aero.none", null, "No aero zone") : xOpen ? hT("hud.aero.straight", null, "Straight Mode active")
    // The name carries what the chip shows (#8334 row 3); metres in 10s so a 10 Hz paint does not chatter.
    : dz === 0 ? hT("hud.aero.inZone", null, "Active aero manual, in the aero zone")
    : dz < 900 ? hT("hud.aero.zoneAhead", { m: Math.min(890, Math.max(10, Math.round(dz / 10) * 10)) }, "Active aero manual, aero zone in {m} m")
    : hT("hud.aero.corner", null, "Active aero manual, Corner Mode"));
}

function updateHud(force, dtMs) {
  if (!(Number.isFinite(dtMs) && dtMs > 0)) dtMs = 16.7;   // forced refreshes and the first frame: one nominal frame
  const player = G.player, cars = G.cars, timeTrial = G.timeTrial;
  if (!player) return;
  // Headless layout probes freeze after a painted-clear frame; rAF still runs
  // updateHud(false) and was moving REL/S3 before Playwright's probe (CI:
  // stamp/wait green, identical S3×BOOST + REL×BRAKE on probe). jump/camera
  // use refreshHud(true) to re-fit while frozen.
  if (G.frozen && !force) return;
  const paint = !hudPaintHidden();
  if (_trace && G.track) _trace.sample(player, G.track.total);
  if (paint && _paintSuspended) {
    invalidateFit(); _minimap.invalidate();
    _gapWho.fill(null);   // the smoother last saw the old visible gap
    force = true;
  }
  _paintSuspended = !paint;
  hudT -= dtMs;
  const tick = force || hudT <= 0;
  if (tick) {
    hudT = HUD_TICK_MS;
    if (!timeTrial && _gapClk && G.track) for (const c of cars) _gapClk.sample(c, c.prog, G.raceT, G.track.total);
  }
  if (!paint) {
    // Camera/profile classes are intentionally not painted while hidden. Use
    // their source state so an invisible mode change still clears input history.
    const modes = dep.CamModes?.CAM_MODES || null;
    const modeId = modes && modes[G.camMode] ? modes[G.camMode].id : "chase";
    dep.HudInputs?.frame?.(G, player, dtMs, false,
      G.hudProfile === "minimal" || !!BCAM_IDS[modeId] || document.body.classList.contains("bc-on"));
    if (_sec) _sec.decay(dtMs);
    if (tick) {
      const spoken = speakHud(player, cars, timeTrial);
      if (!hudLayerHidden() && !Dom.isDesktop()) {
        syncDriveControls(player, timeTrial || G.tyres?.on(), timeTrial, false, spoken);
      }
      if (_sec) _sec.holdBests();
    }
    return;
  }
  syncHudCamClasses();
  const skinRev = G.store ? G.store.rev : 0;
  if (player.team && (player.team.id !== _teamSkin || skinRev !== _teamSkinRev)) {
    _teamSkin = player.team.id; _teamSkinRev = skinRev;
    document.documentElement.dataset.team = _teamSkin;
    if (_skin) _skin.skinAccent(player.team, G);
  }
  // WALL-CLOCK throttle. This was a 6-FRAME countdown, which is 10 Hz only at
  // 60 fps: a 120/144 Hz display ticked it 2x as often, so the gap EMA below
  // (tuned "0.3 s at 10 Hz") chattered again and the flashes ran short, while
  // a throttled 30 fps device dropped to 5 Hz. The forced refreshes pass no dt
  // and are charged one nominal frame.
  // THE INSTRUMENTS RUN AT FRAME RATE. Gear, revs and speed are what a driver
  // reads to shift and to brake, and at 10 Hz the tach visibly stepped and a
  // shift showed up to 100 ms late. All three go through the write cache, so a
  // frame that changes nothing writes nothing; everything else stays at 10 Hz.
  // ON A TICK FRAME THEY PAINT AFTER fitHud's READS, not before: written first,
  // they dirtied the tree and the fit's first rect / viewport read forced a
  // synchronous layout on every tick on a phone. Same writes, same frame.
  if (!tick) paintDash(player);
  dep.HudInputs?.frame?.(G, player, dtMs);
  if (!tick) return;
  els.pos?.parentElement?.toggleAttribute?.("data-timing-trial", !!timeTrial);
  syncHudLayoutClasses();      // before fitHud: show/hide/park changes what gets measured
  fitHud();                    // below the throttle: this reads layout, per TICK not per frame
  syncAlong();
  // A retirement has no race position left to hold — `rank` is whatever it was
  // when the car stopped, and the field it was measured against no longer
  // contains it (game.js ranked build).
  // POS IS A RACE READOUT. In qualifying `cars` is the player alone (game.js
  // trims the field to one flying lap, and the model grids the rest only when
  // it ends), so it read "1/1"; in PRACTICE the rank is road order with
  // nothing at stake. Both say what the session is instead, like TT.
  const sess = sessionOf(timeTrial);
  hText(els.pos, sess === "tt" ? "TT" : player.retired ? "DNF" : sess === "quali" ? "Q"
    : sess === "practice" ? "PRAC" : (player.rank || player.gridPos || "-") + "/" + cars.length);
  // Countdown: the grid slot. Overtake flash ~0.6 s.
  const rank = sess !== "race" || player.retired ? 0 : (player.rank || 0);
  if (rank && _lastRank && rank !== _lastRank) { els.pos.dataset.delta = rank < _lastRank ? "up" : "down"; _posFlashT = 600; }
  else if (_posFlashT > 0 && (_posFlashT -= HUD_TICK_MS) <= 0) { _posFlashT = 0; delete els.pos.dataset.delta; }
  if (rank) _lastRank = rank;
  paintDash(player);   // this tick frame's instruments, after fitHud's reads (see the top)
  hText(els.lap, Math.min(player.lap || 1, G.lapsTarget) + "/" + G.lapsTarget);
  if (typeof HudDamage !== "undefined" && hudShown("damage")) HudDamage.sync(player);   // DAMAGE chip (js/ui/hud-damage.js) — display only
  // THE LAP JUST DRIVEN. A race showed only the running clock, which snaps to
  // zero at the line, so unless the lap was a best the driver never saw it.
  // Hold it for the first 3 s of the next lap, green when it is a personal best
  // (game.js writes best in the same crossing). Armed only when lastLap CHANGED
  // with the lap count: game.js writes it for a valid lap alone, so an invalid
  // lap keeps the running clock rather than re-showing the lap before it.
  const lapN = player.lap | 0;
  if (lapN !== _holdLap) {
    _holdOn = sess === "race" && lapN > _holdLap && lapN > 1 && player.lastLap > 0 && player.lastLap !== _holdPrev;
    _holdLap = lapN;
  }
  _holdPrev = player.lastLap;
  if (_holdOn && !(player.lapTime < 3)) _holdOn = false;
  // LAP 0 (grid to line) is off the lap clock, as for DELTA and every recorded lap: TIME reads 0, not a run-up that rewinds (#5678).
  hText(els.time, G.fmtTime(_holdOn ? player.lastLap : sess === "race" && lapN < 1 ? 0 : player.lapTime));
  hData(els.time, "hold", _holdOn ? (player.lastLap <= player.best ? "pb" : "lap") : null);
  hText(els.best, isFinite(player.best) ? G.fmtTime(player.best) : "-");
  // ENERGY as a number and a state, not only a bar length: MJ (the 2026 rule's
  // unit, the OVERTAKE chip's too) and deploy/harvest (js/ui/hud-readouts.js).
  // Hidden by HUD ELEMENTS: no per-tick strings (#7406); _ePrev still follows the pack.
  const eOn = hudShown("energy");
  if (eOn) hStyle(els.energy, "width", (player.energy * 100).toFixed(0) + "%");
  if (_ro) {
    if (eOn) {
      const st = _ro.ersState(!!player.deploying, player.energy, _ePrev);
      const en = _ro.energy(player.energy, st);
      hText(_rx.energyN, en.text);
      hData(_rx.energyBox, "ers", st === "idle" ? null : st);
      hAttr(_rx.energyBox, "aria-label", en.label);
    }
    _ePrev = player.energy;
    // BRAKE BIAS — the set-up sheet's split, fixed for the race (game.js applySetup).
    if (_rx.bb && hudShown("bb")) {
      const bb = _ro.bbText(player.brakeBias, typeof SetupTune !== "undefined" ? SetupTune.BB_REF : 0.56);
      hText(_rx.bb, bb);
      hAttr(_rx.bb, "aria-label", hT("hud.brakeBias", { pct: bb.slice(3) }, "Brake bias {pct} front"));
    }
  }
  const spokenFlag = speakHud(player, cars, timeTrial);
  // TYRES (js/physics/tyre-model.js). The widget is hidden entirely while the
  // setting is off — the shipped default — so a player who never turns it on
  // pays nothing for it, not even a greyed-out bar. `spent` is wear as a
  // fraction of the compound's life, so the bar reads LIFE REMAINING and the
  // three colour states are the three things the engineer would say on the
  // radio: fine, think about a stop, you are past it.
  const tyres = G.tyres, pit = G.pits;
  const tyreOn = !!(tyres && tyres.on());
  syncDriveControls(player, tyreOn || timeTrial, timeTrial, true, spokenFlag);
  hHidden(els.tyre, !tyreOn);
  let pitReadouts;   // synchronous HUD tick only; never retained on a car
  if (tyreOn) {
    const spent = tyres.spent(player);
    hText(els.tyreCode, (player.tyre && player.tyre.code) || "-");
    hStyle(els.tyreFill, "width", (clamp(1 - spent, 0, 1) * 100).toFixed(0) + "%");
    hData(els.tyre, "wear", spent >= 1 ? "gone" : spent >= TYRE_WARN ? "warn" : "ok");
    // …and how many LAPS that is, at the rate this driver has been using it:
    // a percentage says how worn, only laps say whether it reaches the flag.
    // An attribute read by the bar's ::after (css/hud.css), not a new node.
    const left = tyres.lapsLeft ? tyres.lapsLeft(player) : null;
    if (dep.HudStrategy && (!dep.HudElements || dep.HudElements.isOn("strat"))) pitReadouts = { player, spent, left };
    const bar = els.tyreFill && els.tyreFill.parentNode;
    if (bar && bar.dataset) {
      const txt = left == null || spent >= 1 ? "" : left < 0.5 ? "<1L" : Math.min(99, Math.round(left)) + "L";
      if (bar.dataset.laps !== txt) bar.dataset.laps = txt;
    }
    // THE PLAN LINE: the reference plan the pit wall would run (PitLane.planInfo),
    // under the tyre bar \u2014 the stops, the next box lap, the compound; amber the
    // lap before, --you on the lap, and CHEAPER STOP under a caution that fits it.
    // Practice / TT / quali: hide the race strategy line.
    const practice = sessionOf(timeTrial) !== "race";
    // The plan feeds the tyre chip and STRATEGY (pitReadouts): with both hidden nobody reads it.
    const tyreShown = hudShown("tyre");
    const pl = (!practice && pit && pit.planInfo && (tyreShown || pitReadouts)) ? pit.planInfo(player, pitReadouts) : null;
    if (pitReadouts) pitReadouts.plan = pl;
    const ty = typeof HudTyres !== "undefined" && HudTyres;
    if (els.plan) hText(els.plan, pl && ty && vpW() < 960 && els.tyre?.matches?.('body[data-hl-set="helmet"]:not(.desktop) #hud-tyre[data-hl-edge]')
      ? ty.compactPlan(pl) : pl?.text || "");
    hData(els.tyre, "plan", pl && pl.state || null);
    // TYRE TEMPERATURE (js/ui/hud-tyres.js): the compound letter turns blue
    // when the set is below its window and red above it, with ❄/▲ after it for
    // anyone the hue does not reach — and the chip's aria-label (role="img")
    // says compound, heat, laps left and the plan in words.
    if (ty && tyreShown) {
      ty.paint(els.tyre, tyres.temperatureInfo?.(player),
        { code: player.tyre && player.tyre.code, lapsLeft: spent >= 1 ? null : left, spent, plan: pl && pl.text });
    }
  }
  if (tyreOn || timeTrial) {
    // THE PIT CUE, and it replaces a button rather than decorating one. A stop
    // is called by holding the car on the pit side at the entry, so the dwell
    // has to be visible: without it a driver cannot tell the gesture is
    // registering and will give up on it half a second in. The compound chip
    // fills as the commitment runs, then stays lit through the lane and the box.
    const state = pit ? (player.pitState === "lane" || player.pitState === "box" ? player.pitState
                         : pit.commitFrac(player) > 0 ? "commit" : "") : "";
    hData(els.tyre, "pit", state || null);
    if (state === "commit") hStyle(els.tyre, "--pit-commit", pit.commitFrac(player).toFixed(2));
    // THE PIT CUE. The chip above says the gesture is REGISTERING; this says
    // where and which way — without it the steer-in control is undiscoverable,
    // because the lane it asks you to aim at is 450 m of arc with nothing drawn
    // on it. PitLane.cue owns the rules (including when to stay quiet); this
    // only paints what it returns.
    const c = pit && pit.cue(player);
    if (els.pitCue) {
      hHidden(els.pitCue, !c);
      if (c) {
        hText(els.pitCueText, c.text);
        hData(els.pitCue, "phase", c.phase);
        // The distance BAR under the words: a driver at 300 km/h reads a bar
        // faster than a number. `frac` is the cue's own fill, 0 → 1.
        hStyle(els.pitCue, "--pit-dist", clamp(c.frac || 0, 0, 1).toFixed(2));
        // The arrow points where the car must GO: to the pit side on the way in,
        // AWAY from the wall on the exit phases (merge / out / served pointed at
        // the pit wall), nowhere for a missed box. The side is a property of the
        // circuit, read once per track: pit.info() builds the whole cue object.
        if (_pitSideTrack !== G.track) { _pitSideTrack = G.track; _pitSide = (pit.info(player) || {}).side === -1 ? -1 : 1; }
        const exitPh = c.phase === "merge" || c.phase === "out" || c.phase === "served";
        hText(els.pitCueArrow, c.phase === "missed" ? "" : (exitPh ? -_pitSide : _pitSide) === -1 ? "\u25C0" : "\u25B6");
      }
    }
  } else hHidden(els.pitCue, true);
  let ghostSign = null;
  if (timeTrial) {
    // The DROP rule (gapForm) runs here too. The attribute it maintains lives
    // on <html> and outlives the session, so a race on a narrow phone left the
    // widget dropped for the time trial that followed, and a time trial on its
    // own never dropped it — although GHOST +0.123s is the LONGEST spelling the
    // slot ever holds. The format it returns is a race concern (no gaps here).
    gapForm();
    // no field rivals — show the shared rival (or personal best) delta
    const ghost = replayGhost();
    if (GhostShare.hasGuest() || Ghost.hasGhost()) {
      const ghostT = (player.lap | 0) >= 1 ? ghost.timeAt(player.s) : null;   // S4: not off the run-up clock
      if (ghostT !== null) {
        const delta = player.lapTime - ghostT;
        ghostSign = delta <= 0 ? "fast" : "slow";
        hText(els.gapA, (GhostShare.hasGuest() ? "RIVAL GHOST " : "GHOST ") + signedFixed(delta) + "s");
        hStyle(els.gapA, "color", delta <= 0 ? "var(--faster)" : "var(--slower-ink)");
      } else {
        hText(els.gapA, player.lastLap ? "LAST " + G.fmtTime(player.lastLap) : "");
        hStyle(els.gapA, "color", "");
      }
    } else {
      hText(els.gapA, player.lastLap ? "LAST " + G.fmtTime(player.lastLap) : "");
      hStyle(els.gapA, "color", "");
    }
    hText(els.gapB, isFinite(G.ttRecord) ? "REC " + G.fmtTime(G.ttRecord) : "REC —");
  } else {
    // gaps — reuse the module-scope prog-sorted field from the update loop.
    // rank is that array's 1-based position, refreshed every step; the identity
    // check catches the stale case (e.g. player retired) and falls back.
    const ranked = G.ranked;
    let i = (player.rank || 0) - 1;
    if (ranked[i] !== player) i = ranked.indexOf(player);
    const a = i > 0 ? ranked[i - 1] : null, b = i >= 0 ? ranked[i + 1] : null;
    const gap = gapForm();
    // Divisor floor as a fraction of the speed envelope, not a raw m/s
    // literal: PACE scales real speeds, so an absolute floor swallowed most
    // of the envelope at low OVERALL SPEED and understated slow-corner gaps.
    // 0.26 × vTop ≈ 25 m/s at default pace.
    const vFloor = Math.max(player.speed, G.vTop() * 0.26);
    hText(els.gapA, a ? gapText(0, gap, "▲", a, a.prog - player.prog, vFloor) : "");
    hText(els.gapB, b ? gapText(1, gap, "▼", b, player.prog - b.prog, vFloor) : "");
    // WHO: the neighbour's team colour as the chip's left bar (css/hud.css).
    hStyle(els.gapA, "--gap-team", a ? teamCss(a) : "");
    hData(els.gapA, "tow", a && (player.towing || 0) > 0.5 ? "1" : null);   // in the tow
    hStyle(els.gapB, "--gap-team", b ? teamCss(b) : "");
    // THE RIVALS' WINDOWS: "P12" when the neighbour's planned stop is within
    // three laps, "IN" while it is stopping (PitLane.windowOf) — a suffix the
    // sheet paints as ::after, so gapForm's learned spellings stay whole.
    const win = (el, o) => {
      const w = o && G.pits && G.pits.windowOf ? G.pits.windowOf(o) : "";
      if (w) { if (el.dataset.pit !== w) el.dataset.pit = w; } else if (el.dataset.pit != null) delete el.dataset.pit;
    };
    win(els.gapA, a); win(els.gapB, b);
  }
  hData(els.gapA, "ghost", ghostSign);
  gapsEmptySync();
  // THE LANE IS STALE UNTIL THE STRINGS LAND. fitHud (above) clips #announce
  // from the gaps box as it was at the start of this tick — empty, or the
  // previous spelling. gapForm then drops the strip into the hanging band and
  // hText writes the live gap, so the card that hud-layout.spec.js measures
  // on the SAME tick (jump → wait --hud-top-h → probe, no 10 Hz wait) sat on
  // .hud-gaps on notched-landscape tilt/touch. Re-clip from the box as painted.
  announceLaneTick(document.documentElement, force);
  // Lane re-pick can clear data-lane-collapsed; re-assert painted clearance
  // over SPEED/GEAR (phoneL broadcast @150%).
  radioPaintedCollapseTick(document.documentElement, force);
  if (_sec) _sec.paintDelta(player, timeTrial);
  dep.HudRelative?.tick?.(G, player);
  dep.HudStrategy?.tick?.(G, player, pitReadouts);
  // Sector split display (top-right): HudReadouts.sectors paints the cached rows (#6500).
  if (els.hudSectors && _sec && _sec.paint(HUD_TICK_MS) && els.hudLimits) _limitsDots = els.hudLimits.querySelector("span");
  if (els.hudLimits) {
    const player = G.player;
    const cw = player ? (player.cutWarn | 0) : 0;
    // ANY time penalty the player carries (track limits, a caution pass): live
    // position already prices it, so the chip shows it rather than a 3 s banner.
    const pen = player ? Math.round(player.penalty || 0) : 0;
    if (_limitsDots == null) _limitsDots = els.hudLimits.querySelector("span");
    if (cw > 0 || pen > 0) {
      if (els.hudLimits.hidden) els.hudLimits.hidden = false;
      // Strikes no longer reset (4th and each additional = +5 s), so four dots
      // are a cap: repeat() of a negative count throws.
      const shown = Math.min(cw, 4);
      hText(_limitsDots, "\u25cf".repeat(shown) + "\u25cb".repeat(4 - shown) + (pen > 0 ? " +" + pen + "s" : ""));
      hToggle(els.hudLimits, "limits-warn", (cw >= 2 || pen > 0) && cw < 3);
      hToggle(els.hudLimits, "limits-hot", cw >= 3);
    } else if (!els.hudLimits.hidden && !document.body.hasAttribute("data-hud-arrange")) {   // ARRANGE's sample box stays (#5256)
      els.hudLimits.hidden = true;
      hToggle(els.hudLimits, "limits-warn", false);
      hToggle(els.hudLimits, "limits-hot", false);
    }
  }
  // B1 caution flag (local yellow / VSC / safety car) — driven by the caution
  // state machine in js/race/race-control.js, read via G.cautionInfo (READ-ONLY
  // w.r.t. the cars; the debris side-world never moves one). Hidden when green.
  if (els.flag) {
    const { cn, caution, blueCar, txt } = spokenFlag;
    // A give-back window can outlast the caution that created it.
    const owed = !!(cn && cn.owed > 0);
    const show = caution || !!blueCar;
    if (caution) {
      // The window counts down on the chip at this 10 Hz tick ("SC · LET VER BY
      // 4s"): the banner can be queued behind the caution's own radio card.
      // "SC" keeps the chip short on a phone; the spoken flag keys on the
      // level text only, so the countdown never re-reads the flag.
      const owe = owed ? "LET " + (cn.owedCode || "THE CAR") + (cn.owed > 1 ? " +" + (cn.owed - 1) : "") + " BY " + Math.ceil(cn.owedT) + "s" : "";
      hText(els.flag, owe ? (txt === "SAFETY CAR" ? "SC" : txt) + (txt ? " \u00b7 " : "") + owe : txt);
      hClass(els.flag, RaceControl.isRed(cn.level) ? "flag-red" : RaceControl.isSC(cn.level) ? "flag-sc" : cn.level === RaceControl.LEVEL.VSC ? "flag-vsc" : "flag-yellow");
    }
    if (blueCar) {
      hText(els.flag, "BLUE FLAG " + (blueCar.code || ""));
      hClass(els.flag, "");
    }
    if (_blue !== !!blueCar) { _blue = !!blueCar; hData(els.flag, "flag", _blue ? "blue" : null); }
    if (_ro && _ro.paintFlag) _ro.paintFlag(els.flag, show ? (caution ? { caution: cn } : blueCar ? { blue: true } : null) : null);
    // A flag chip appearing or going re-picks the radio slot (radioUnderRight steps right of it).
    if (_flagShown !== show) { _flagShown = show; els.flag.hidden = !show; if (_invalidateFit) _invalidateFit(); }
  }
  // Stamp only after REL, sector rows and announce lane for this tick — fitHud
  // runs at tick start and must not publish early (CI: stamp green, S3×BOOST).
  syncComputedRootVars();
  phoneFitStampSync(UiScale.env().hud || _cssScale);
  _minimap.draw();
}

// THE FLAG IS SPOKEN through #announce-live, the radio card's always-present
// polite region (js/game.js showAnnounce), and ONLY there: #hud-flag carries no
// live role. It used to be a role="alert" filled and unhidden in the same step
// — the pattern NVDA, JAWS and macOS VoiceOver miss (index.html, above
// #announce-live) — so a safety car reached a screen-reader user as nothing.
// Through LiveRegion (js/ui/live-region.js), the region's one writer, at FLAG
// priority: a radio call or a HUD line in the same tick waits behind it instead
// of overwriting it. Once per change of the chip's text, never per HUD tick;
// spelled out in full words because "VSC" and "S2" are glyphs to the eye and
// noise to a voice.
const SAID = ["", "YELLOW FLAG", "VIRTUAL SAFETY CAR", "SAFETY CAR", "RED FLAG"];   // by level; unknown says nothing (#7930 m5)
function sayFlag(cn, words) {
  const named = words || SAID[cn.level] && SAID[cn.level] + (cn.level === RaceControl.LEVEL.YELLOW && cn.sector >= 0 ? ", SECTOR " + (cn.sector + 1) : "");
  if (!named) return;
  const said = "RACE CONTROL: " + named;
  if (typeof LiveRegion !== "undefined") LiveRegion.say(said, "flag");
  else if (els.announceLive) els.announceLive.textContent = said;
}

// loadTrack() calls this so the outline re-renders for the new circuit.
function invalidateMap() { _minimap.invalidate(); }

// Per-race HUD memory: the POS box compared its first ranked tick of a new race
// against the LAST race's finishing position and flashed "down" at lights-out.
// The race DELTA's best lap and the spoken HUD's baselines are per race too.
let _pitSideTrack = null, _pitSide = 1;
function resetRace() {
  if (_sec) _sec.clearFlash();
  _pitSideTrack = null; _pitSide = 1;   // per race: left set, it pinned the last pit-cue circuit across races
  dep.HudInputs?.reset?.();
  if (typeof Captions !== "undefined") Captions.clear();   // the last spotter call: #captions sits outside #hud
  _lastRank = 0; _posFlashT = 0; if (els.pos) delete els.pos.dataset.delta;
  _gearShown = "";   // the grid's first gear: no pop
  _holdLap = 0; _holdPrev = 0; _holdOn = false; if (_gapClk) _gapClk.reset(); if (_sec) _sec.resetDeltas();
  _ePrev = NaN; _blueSaid = null; _blueLaps = 0;
  // THE GAP CHIPS CARRY STATE ACROSS SESSIONS: a time trial paints the ghost
  // delta's colour inline, a race the neighbour's team bar, the tow halo and
  // the pit-window suffix — and neither branch clears the other's. The write
  // cache then kept the stale tint/bar until something rewrote it.
  for (const el of [els.gapA, els.gapB]) {
    if (!el) continue;
    hStyle(el, "color", ""); hStyle(el, "--gap-team", ""); hData(el, "tow", null);
    if (el.dataset && el.dataset.pit != null) delete el.dataset.pit;
  }
  if (_trace) _trace.reset();
  if (_speak) _speak.reset();
  if (typeof LiveRegion !== "undefined") LiveRegion.reset();   // nothing from the last session is read into this one
}
// RE-FIT ON THE NEXT TICK. The fit key reads body.className, but MOVE & SIZE
// (data-hl on the element) and HUD ELEMENTS (body[data-hud-hide]) change
// attributes it cannot see, so either waited out the 3 s same-key backoff.
// HudLayout.apply and HudElements.apply call GameHud.invalidateFit().
// THE PIECES THAT FOLLOW ANOTHER PIECE'S PAINTED BOX re-derive AT ONCE: the radio
// card's top-row slot hangs off the tower as drawn, --mir-paint-b off the mirror
// as drawn, and the next HUD tick can be a long way off (a frozen headless page
// draws one frame per capture). Saved survey reports had the card at the PREVIOUS
// layout's tower edge + 8 (BIG: x 829 against a tower ending at 866). Two rect
// reads per apply, only once the fit has found the tower; the caps still wait
// for the tick.
function invalidateFit() {
  _fitKey = ""; _fitRetry = 0; _dockBtns = null;
  _fitPending = true;
  invalidateLaneRects();   // MOVE & SIZE / HUD ELEMENTS / scale — clippers moved
  if (!_hudTop || hudPaintHidden()) return;
  const root = document.documentElement;
  hStyle(root, "--hud-fit-stamp", "");
  _fitStamped = false;
  radioTopSlot(root, document.body.classList.contains("hud-prof-broadcast"));
  radioPaintedCollapse(root);   // a collapse the fit just made must survive this re-pick
  mirrorClear(root);
  dep.HudLayout?.clearReadouts?.();
}
_invalidateFit = invalidateFit;
// fonts-hud.css loads late (media="print" swap, index.html), so the first fit measured the gap spellings
// in the fallback face and kept those widths: the fit key carries no font signal, so the wrong rung held
// until the 3 s backoff (F-16). Forget the measured widths and refit once the faces are in, and on each
// later `loadingdone` (a face is fetched when first painted, often after `ready` resolved: #3064).
if (typeof document !== "undefined" && document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") {
  const fontsChanged = () => { _gapW[0] = _gapW[1] = 0; invalidateFit(); };
  document.fonts.ready.then(fontsChanged, () => {});
  if (document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", fontsChanged);
}
function syncPhoneFit() {
  if (hudPaintHidden()) return false;
  syncComputedRootVars();
  phoneFitStampSync(UiScale.env().hud || _cssScale, true);
  const stamp = document.documentElement.style.getPropertyValue("--hud-fit-stamp");
  return !phonePaintedClash() && /^\d+$/.test(stamp);
}
_syncPhoneFit = syncPhoneFit; _secFlashRead = () => (_sec ? _sec.read() : null);
return {
  updateHud, invalidateMap, flashSector: (i) => { if (_sec) _sec.flashSector(i); }, resetRace, invalidateFit, syncPhoneFit,
  laneRectMisses, resetLaneRectMisses, secFlash: _secFlashRead,   // PERF probe (hud-radio-lane.js)
};
}

return {
  create, secFlash: () => (_secFlashRead ? _secFlashRead() : null),   // __apex.hudSecFlash
  shiftLeds,   // the RPM -> LED mapping (pure; tests/unit/hud-shift-leds.test.mjs)
  invalidateFit: () => { if (_invalidateFit) _invalidateFit(); },
  syncPhoneFit: () => (_syncPhoneFit ? _syncPhoneFit() : false),
  vp: () => [vpW(), vpH()],   // the layout viewport (ICB) every HUD rect is measured in; never inner* (#5201)
  vpKey: () => vpW() + "x" + vpH(),   // the cached viewport, for 10 Hz keys that must not force a layout (#2151)
};
})();
Object.freeze(GameHud);
