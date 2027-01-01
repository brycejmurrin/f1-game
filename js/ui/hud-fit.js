/* Wide HUD fit pass: canonical caps and the painted measure for the in-race HUD. */
const HudFit = (function () {
  "use strict";

  // Chase leaves GEAR in the centred cluster and lifts SPEED to a fixed screen
  // share. BUTTON SIZE grows the steer dock past the pedal cap, so the cluster
  // slides into that tile (852×393 @160: 414px²). `shift` is the translate
  // already painted (screen px, negative = left). Returns 0 while the
  // uncorrected gap is already >= air, so button 100 and 130 (gaps ~19px and
  // ~12px) are not moved. `limitLeft` is the screen x the gear's left edge
  // must not cross (the steer dock).
  const GEAR_SPEED_AIR = 6;
  function gearSpeedShift(gear, speed, shift, air, limitLeft) {
    if (!gear || !speed || !(gear.r > gear.l) || !(speed.r > speed.l)) return 0;
    if (!(Math.min(gear.b, speed.b) - Math.max(gear.t, speed.t) > 0)) return 0;
    const shiftPx = shift || 0;
    // A gear already wholly right of SPEED (portrait chase parks speed at x −20,
    // left of the cluster) must not be pulled further left.
    if (gear.l - shiftPx >= speed.r) return 0;
    // Portrait on a custom dock (bryce-portrait, 393×852) puts SPEED mostly LEFT
    // of the gear column: only a gear whose raw centre is left of SPEED's slides.
    if ((gear.l + gear.r) / 2 - shiftPx >= (speed.l + speed.r) / 2) return 0;
    const rawGap = speed.l - (gear.r - shiftPx);
    let next = rawGap >= air ? 0 : rawGap - air;
    if (limitLeft != null && Number.isFinite(limitLeft)) {
      const newLeft = gear.l + (next - shiftPx);
      if (newLeft < limitLeft) next = shiftPx + (limitLeft - gear.l);
      if (next > 0) next = 0;
    }
    return next;
  }
  // The SPEED slide (screen px, >= 0) left after the gear stops at the dock.
  // `gearR` is the gear's right edge after its slide; `speed` and `gearC` are raw
  // (no nudge). SPEED only ever moves right, so a SPEED left of the gear's centre
  // gets nothing (it used to be pushed into the gear: bryce-portrait, #10887).
  function speedGapNext(gearR, gearC, speed, air, dockLeft) {
    if (!(speed.r > speed.l) || !(gearC < (speed.l + speed.r) / 2)) return 0;
    let next = speed.l - gearR >= air ? 0 : air - (speed.l - gearR);
    if (next > 0 && dockLeft != null && Number.isFinite(dockLeft)) next = Math.min(next, Math.max(0, dockLeft - air - speed.r));
    return next;
  }
  // WHERE THE DEVELOPER PANEL GOES (#15782). `hard` (map, camera, pause, touch controls) is never covered; `soft` (tower,
  // mirror) only costs. The home spot (left, top) wins while it holds most of `want`; else the cheapest free spot beside or
  // under a box, narrower step last. W and H end at the safe area. Reads no panel box, so the answer cannot follow itself. Null: nothing is free.
  const PANEL_GAP = 8, PANEL_MIN = 90, PANEL_CH = { s: [28], m: [42, 28], l: [56, 42, 28] };
  function panelSpot({ W, H, left, top, minY = PANEL_GAP, widths, want, hard, soft }) {
    const at = (x, y, w) => {
      if (x + w > W - PANEL_GAP) return null;
      const col = hard.filter((r) => r.left < x + w && r.right > x && r.bottom > y);
      const h = Math.min(H, ...col.map((r) => r.top)) - PANEL_GAP - y;   // a box already at y leaves h below the floor
      return h >= Math.min(want, PANEL_MIN) ? { x, y, w, h } : null;
    };
    const home = at(left, top, widths[0]);
    if (home && home.h >= want * .8) return home;
    let best = null, low = Infinity;
    const xs = [left, ...hard.map((r) => r.right + PANEL_GAP)], ys = [minY, top, ...hard.concat(soft).map((r) => r.bottom + PANEL_GAP)];
    widths.forEach((w, step) => { for (const x of xs) for (const y of ys) {
      const p = x >= left && y >= minY ? at(x, y, w) : null;
      if (!p) continue;
      const tall = Math.min(p.h, want), over = soft.reduce((a, r) => a + Math.max(0, Math.min(r.right, x + w) - Math.max(r.left, x)) *
        Math.max(0, Math.min(r.bottom, y + tall) - Math.max(r.top, y)), 0);
      const cost = step * 2 + (1 - tall / want) * 2 + over / (w * tall) * 2 + (x - left + Math.abs(y - top)) / (W + H);
      if (cost < low - 1e-6) { low = cost; best = p; }
    } });
    return best;
  }
  function clearGearSpeed() {
    if (!globalThis.document || typeof Dom === "undefined") return;
    const gear = document.getElementById("hud-gearbox"), speed = document.getElementById("hud-speed");
    if (!gear || !speed || !gear.style || !speed.style || !gear.style.getPropertyValue || !speed.style.getPropertyValue) return;
    // Both variables, every bail. A desktop return or a hidden gear used to
    // leave --hud-speed-gap on the tile, and the translate kept painting it.
    const dropGear = () => { if (gear.style.getPropertyValue("--hud-gear-clear")) gear.style.removeProperty("--hud-gear-clear"); };
    const dropSpeed = () => { if (speed.style.getPropertyValue("--hud-speed-gap")) speed.style.removeProperty("--hud-speed-gap"); };
    const drop = () => { dropGear(); dropSpeed(); };
    if (Dom.isDesktop()) { drop(); return; }
    // The factory chase seed is stored, so SPEED carries data-hl-user AND data-hl-seed.
    // Only a placement the player actually moved (user, not the seed) is left alone.
    const playerOwned = (el) => el.hasAttribute?.("data-hl-user") && !el.hasAttribute?.("data-hl-seed");
    if (gear.hidden || speed.hidden || gear.hasAttribute?.("data-hl") || playerOwned(gear) || playerOwned(speed)) { drop(); return; }
    const gcs = getComputedStyle(gear), scs = getComputedStyle(speed);
    if (gcs.display === "none" || gcs.visibility === "hidden" || scs.display === "none" || scs.visibility === "hidden") { drop(); return; }
    if (!gear.getBoundingClientRect) { drop(); return; }
    // Parent zoom is the published bottom band. currentCSSZoom lags that value
    // a frame and is absent before iOS Safari 26.4 (fitPass, hud-pins F-01).
    const zPub = +document.documentElement.style.getPropertyValue("--hud-z-bot");
    const z = zPub > 0 ? zPub : 1;
    const shift = (parseFloat(gear.style.getPropertyValue("--hud-gear-clear")) || 0) * z;
    const g = gear.getBoundingClientRect(), b = speed.getBoundingClientRect();
    // SPEED's raw box: both slides read it without the nudge they painted.
    const prev = parseFloat(speed.style.getPropertyValue("--hud-speed-gap")) || 0;
    const s = { left: b.left - prev, right: b.right - prev, top: b.top, bottom: b.bottom };
    const dock = document.getElementById("dock-left");
    let limit = null;
    if (dock && !dock.hidden && dock.getBoundingClientRect) {
      const d = dock.getBoundingClientRect();
      if (d.width && d.right < (g.left + g.right) / 2) limit = d.right + GEAR_SPEED_AIR;
    }
    const next = gearSpeedShift(
      { l: g.left, r: g.right, t: g.top, b: g.bottom },
      { l: s.left, r: s.right, t: s.top, b: s.bottom },
      shift, GEAR_SPEED_AIR, limit);
    if (!next) dropGear();
    else {
      // Toward zero: next < 0, and floor painted the gear up to 0.1px past limitLeft (#11675 F4).
      const css = (Math.ceil(next / z * 10) / 10) + "px";
      if (gear.style.getPropertyValue("--hud-gear-clear") !== css) gear.style.setProperty("--hud-gear-clear", css);
    }
    // The steer dock can stop the gear before the gap is back (852×393 @300:
    // 59px gear, ~42px between the dock and the fixed speed). --hud-speed-gap
    // slides SPEED right by that remainder only. clearReadouts owns
    // --hud-clear-x and strips it, so this is a separate variable. The
    // translate divides by --hud-z and the tile's zoom multiplies it back,
    // so the written px are screen px.
    const dockR = document.getElementById("dock-right");
    let dockLeft = null;
    if (dockR && !dockR.hidden && dockR.getBoundingClientRect) {
      const dr = dockR.getBoundingClientRect();
      if (dr.width && dr.left > (s.left + s.right) / 2) dockLeft = dr.left;
    }
    const speedNext = speedGapNext(g.right - shift + next, (g.left + g.right) / 2 - shift,
      { l: s.left, r: s.right }, GEAR_SPEED_AIR, dockLeft);
    if (speedNext > .5) {
      const css = (Math.ceil(speedNext * 10) / 10) + "px";
      if (speed.style.getPropertyValue("--hud-speed-gap") !== css) speed.style.setProperty("--hud-speed-gap", css);
    } else if (speed.style.getPropertyValue("--hud-speed-gap")) speed.style.removeProperty("--hud-speed-gap");
  }

  function create(G, deps) {
    const els = deps.els, dep = deps.dep, fitLets = deps.live;
    _settledRead = null;   // #14066 F4: no stale read
    const FIT_AIR = deps.FIT_AIR, ROW_AIR = deps.ROW_AIR;
    const _gapW = deps._gapW, _noCssZoom = deps._noCssZoom;
    const vpW = deps.vpW, vpH = deps.vpH;
    const layoutRect = deps.layoutRect, capManual = deps.capManual;
    const hStyle = deps.hStyle, hUnstyle = deps.hUnstyle;
    const pickDocks = deps.pickDocks, dockButtons = deps.dockButtons, fitPortraitDocks = deps.fitPortraitDocks;
    const setDockRW = deps.setDockRW, mirrorClear = deps.mirrorClear;
    const announceLane = deps.announceLane, radioTopSlot = deps.radioTopSlot;
    const radioPaintedCollapse = deps.radioPaintedCollapse, dropLaneRects = deps.dropLaneRects;
    const _rx = deps._rx, syncComputedRootVars = deps.syncComputedRootVars, manualHud = deps.manualHud;
    const _boostOnRightHalf = deps._boostOnRightHalf, _hudRectsHit = deps._hudRectsHit, radioPaintedKey = deps.radioPaintedKey;
    const phonePaintedClash = deps.phonePaintedClash, gapPaintedDrop = deps.gapPaintedDrop, gapMirrorDrop = deps.gapMirrorDrop;
    const nudgeAero = deps.nudgeAero;
    const retiredWait = () => document.body.hasAttribute?.("data-retired-wait");
    // The limits-left restack belongs to this pass.
    let _tyreRestack = null;   // the paint pass's stored limits-left TYRES restack { key, leftBot, metricsB } (#2797)
    function fitPass(canon, scale, btnScale, placedSectors) {
  const root = document.documentElement;
  // A band already at zoom 1 (HUD 100, uncapped) is measured as it stands: no "1" write and undo (#2797).
  if (canon) for (const p of ["--hud-z-top", "--hud-z-bot"]) if ((+root.style.getPropertyValue(p) || scale) !== 1) root.style.setProperty(p, "1");
  Dom.dropInsets();   // one safe-area read up to the paint pass's root writes, one after them (#15641)
  // Measure the natural plate, never the previous dock pass's wrapped output.
  // A saved MOVE & SIZE plate belongs to HudLayout's placement pass below.
  if (els.hudSectors && els.hudSectors.style) els.hudSectors.style.removeProperty("max-width");
  // The dock paints at max(--hud-btn-floor, BUTTON SIZE) (css/touch-controls.css:
  // 0.82, 0.92 on the narrow tier), so the base the cap is judged against and
  // the divisor for its measured widths are that floor, not 1 — a flat 1 here
  // would read a 0.82 dock as 18 % wider than it paints. Read AFTER the
  // same-key return above: a steady tick must not pay a computed-style pass.
  let btnFloor = 1;
  // SINGLE SOURCE: the published band zooms, not el.currentCSSZoom, which lags --hud-z-top a frame under load
  // (Pages 37714419183): dividing rects by it flipped the next pass between uncapped and the 0.4 floor.
  // No currentCSSZoom on a real DOM (iOS Safari < 26.4) still paints zoom into rects:
  // divide by pub (hud-pins F-01). Only DOM-less mini-dom harnesses fall back to 1.
  const zTopPub = +root.style.getPropertyValue("--hud-z-top") || scale;
  const zBotPub = +root.style.getPropertyValue("--hud-z-bot") || scale;
  // The CSS paints min(cap, max(floor, slider)) (css/touch-controls.css): a cap a fit wrote at a larger
  // BUTTON SIZE never paints a smaller one bigger, so measure with the same min (UI-HUNT-2-HUD).
  let zDockPub = Math.min(+root.style.getPropertyValue("--hud-z-dock") || Infinity, Math.max(btnFloor, btnScale));
  let zDockPubS = Math.min(+root.style.getPropertyValue("--hud-z-dock-l") || zDockPub, Math.max(btnFloor, btnScale));   // #dock-left (steer) paints at its own cap
  const zoomDiv = (el, pub) => (el && (el.currentCSSZoom > 0 || _noCssZoom) ? (pub || 1) : 1);
  // Width, inset and height use one rect per element before the first paint write (no style write sits
  // between these reads), so each box forces layout once per zoom, not once per question (#8348, #7923 m14).
  // Each zoom gets its own snapshot. The painted clearance reads after writes stay live.
  const fitRects = new Map();
  const fitRect = (el) => {
    let rect = fitRects.get(el);
    if (!rect) { rect = layoutRect(el); fitRects.set(el, rect); }
    return rect;
  };
  const wide = (el, pub) => {
    if (!el || capManual(el)) return 0;
    const r = fitRect(el);
    if (!r.width) return 0;
    return r.width / zoomDiv(el, pub);
  };
  // A child positioned OUT of the flow is not part of the cluster: landscape
  // touch anchors #hud-tyre on the LEFT DOCK (css/hud.css @supports anchor), so
  // counting it made the "cluster" span from the steer arrows to AERO, the bar's
  // width budget read ~480px for a 244px cluster, and the dock cap fell to 0.70
  // at the SHIPPED settings on 844x390 chase: 50px pedals, 38px taps in tilt
  // (hud-mock 2026-10-14). The tyre keeps its own clearance pass below.
  const outOfFlow = (c) => { try { const p = getComputedStyle(c).position; return p === "absolute" || p === "fixed"; } catch (_) { return false; } };
  // The cluster's screen extent { lo, hi } over its automatic children; `skip` drops more, `rect` reads one box.
  // `seeds`: a seed piece HudLayout lifted out of the bottom cluster still counts toward its width.
  const spanBox = (el, skip, rect, seeds) => {
    let lo = Infinity, hi = -Infinity;
    const kids = seeds && el === fitLets._hudBottom && document.querySelectorAll ? [...el.children, ...document.querySelectorAll("[data-hl-bottom][data-hl-seed]")] : el.children;
    for (const c of kids) {
      if (!c || capManual(c) || skip(c)) continue;
      const r = rect(c);
      if (!r.width) continue;
      if (r.left < lo) lo = r.left;
      if (r.right > hi) hi = r.right;
    }
    return { lo, hi };
  };
  const span = (el, pub) => {
    if (!el) return 0;
    const { lo, hi } = spanBox(el, (c) => c.id === "hud-tyre" && outOfFlow(c), fitRect, true);
    return hi > lo ? (hi - lo) / zoomDiv(el, pub) : 0;
  };
  if (!fitLets._hudTop) { fitLets._hudTop = document.querySelector(".hud-top"); fitLets._hudBottom = document.querySelector(".hud-bottom"); }
  pickDocks();
  const top = wide(fitLets._hudTop, zTopPub);
  // menu layer: nothing laid out, measure again next tick — but BOUNDED: an
  // unlatched key re-ran this whole rect pass (and the minimap's layout reads)
  // 10×/s for as long as the layout stayed empty, i.e. the entire countdown.
  // AN EMPTY TOWER IS NOT AN EMPTY HUD: with POS/LAP/TIME/BEST all switched off
  // (HUD ELEMENTS) `.hud-top` has no width for the whole race, and returning
  // here latched with no cap written at all — the dock's included. Only a HUD
  // with NOTHING laid out returns; an empty tower budgets as zero and falls
  // through, still retrying (bounded) in case it is merely not populated yet.
  let retry = !top;
  if (!top && !wide(els.minimap, zTopPub) && !wide(els.hudSectors, zTopPub) && !span(fitLets._hudBottom, zBotPub) && !wide(fitLets._dockL, zDockPub) && !wide(fitLets._dockR, zDockPub)) {
    if (++fitLets._fitRetry <= 30) { fitLets._fitKey = ""; fitLets._fitPending = true; }   // nothing fitted: no --hud-fit-stamp yet
    return false;
  }
  // The dock's painted floor (declared above): read past the nothing-laid-out retry, which a
  // harness without rects takes every tick, so the bail stays free of computed-style passes.
  try { const v = parseFloat(getComputedStyle(root).getPropertyValue("--hud-btn-floor")); if (Number.isFinite(v) && v > 0 && v <= 1) btnFloor = v; } catch (_) { /* mini-dom */ }
  zDockPub = Math.min(+root.style.getPropertyValue("--hud-z-dock") || Infinity, Math.max(btnFloor, btnScale));   // the CSS min()
  zDockPubS = Math.min(+root.style.getPropertyValue("--hud-z-dock-l") || zDockPub, Math.max(btnFloor, btnScale));
  const half = vpW() / 2;
  const map = wide(els.minimap, zTopPub), gaps = wide(els.gapA && els.gapA.parentNode, zTopPub);
  // THE SAFE-AREA INSET IS PART OF THE BUDGET. `.hud-gaps` and `#minimap` are
  // pushed right by `--sal` (and `#hud-sectors` left by `--sar`) in UNSCALED
  // screen px — `calc(10px + var(--sal) / var(--hud-z))` — while `.hud-top` is
  // centred on the raw viewport and compensates for neither. Budgeting the
  // left cluster from a literal 10 therefore under-counted its real span by
  // the whole inset: 59 px on a notched landscape iPhone, against FIT_AIR's
  // 10 px of designed daylight. The cap came out ≈ 1.0, never fired, and the
  // chips painted over the POS tile — reported from a phone, and invisible to
  // hud-layout.spec.js, which only ever compared HUD boxes against CONTROLS.
  // Measured off the elements themselves rather than read from env(), which is
  // not resolvable from script: the map's own left edge is `sal + z·10`.
  //
  // AND A HIDDEN ANCHOR HAS NO INSET TO READ. `display:none` gives an all-zero
  // rect, so `innerWidth - 0 - 10*sz` made `sar` the WHOLE VIEWPORT — and then
  // `(half - sar)` is negative, `capFor` returns a negative cap, and set()'s
  // 0.4 floor painted the entire HUD at 40 % zoom. Both profiles that hide the
  // sector box do it: `hud-prof-minimal` and every broadcast CAMERA outside the
  // broadcast profile (css/hud.css). That is the "the simple HUD just makes
  // everything tiny" report — the profile removed one box and the fit maths
  // read the removal as a viewport-wide inset. hud-layout.spec.js pins the
  // invariant it broke: in MINIMAL, the band's zoom with the sector box hidden
  // must not be SMALLER than with it forced back — removing a widget can only
  // ever need less room. Guarded on the rect having a WIDTH (laid out)
  // rather than on the class, so any future hide rule is covered too; the
  // fallback is the other side's measurement, which is right on every phone
  // whose notch is symmetric in landscape and never worse than 0.
  const mmR = els.minimap && !capManual(els.minimap) ? fitRect(els.minimap) : null;
  const scR = els.hudSectors && !capManual(els.hudSectors) ? fitRect(els.hudSectors) : null;
  const mz = zoomDiv(els.minimap, zTopPub), sz = zoomDiv(els.hudSectors, zTopPub);
  const salM = mmR && mmR.width ? Math.max(0, mmR.left - 10 * mz) : null;
  // THE RIGHT INSET IS THE TOKEN WHEN IT IS READABLE. On touch #hud-sectors is pushed inboard by
  // --dock-r-w (css/hud.css), so its right edge is the notch inset PLUS the dock stand-off: reading
  // that as the inset charged the right half ~210 px it does not owe and fit the tower to 0.575 on a
  // 844x390 phone (8 px POS/LAP/TIME text), and hiding the plate (SECTORS off) jumped the band back to
  // ~1.0. --sar is a registered length on a device (announceLane reads it the same way); where it is
  // not readable (a bare engine, the unit fixtures: "env(...)") the plate's own edge is still measured.
  let sarTok = null;
  { const v = Dom.safeInsets(root, NaN).r; if (Number.isFinite(v) && v >= 0) sarTok = v; }
  const sarM = sarTok != null ? sarTok : (scR && scR.width ? Math.max(0, vpW() - scR.right - 10 * sz) : null);
  const sal = salM != null ? salM : (sarM != null ? sarM : 0);
  const sar = sarM != null ? sarM : (salM != null ? salM : 0);
  // WITH the gap strip and WITHOUT it. When the band fits at the player's own
  // HUD SIZE once the strip steps out of the row, that is the cheaper trade:
  // move one chip rather than shrink the map and all four timing tiles on
  // every notched phone. Only when it does not fit even without the strip
  // does the cap actually bite.
  const leftN = (map ? 10 + map : 0) + FIT_AIR;
  const right = wide(els.hudSectors, zTopPub) + 10 + FIT_AIR;
  // WHERE IS THE TOWER? The model below splits the viewport at the centre and
  // charges each half its own cluster plus HALF the band — which is only true
  // while `.hud-top` is `left: 50%; translateX(-50%)`. The BROADCAST profile
  // re-anchors it to `left: calc(10px + var(--sal) ...)` (css/hud.css), i.e.
  // into the very slot `#minimap` already occupies, and then this maths cannot
  // even see the collision: it keeps budgeting a centred band, returns a cap
  // near 1, never fires, and the tower paints straight over the map. Reported
  // from a phone in broadcast + COCKPIT, and invisible to hud-layout.spec.js,
  // which only ever exercised the DEFAULT profile on a chase camera.
  //
  // In broadcast the left cluster is STACKED under the tower rather than beside
  // it, so the horizontal budget is the WIDER of the two, once, against the
  // whole viewport less both insets — not a sum across a centre line.
  const bcast = document.body.classList.contains("hud-prof-broadcast");
  // PORTRAIT PHONE (max-width 500): css/hud.css stacks #minimap / .hud-gaps
  // UNDER .hud-top, so charging the map beside the tower against half of 390 px
  // wrote --hud-z-top ~0.65 and painted 14 px sector/tower type at 9.1 CSS px
  // (HUD Desk 2026-10-14). Landscape / tablet portrait keep the side-by-side
  // model. Broadcast already stacks; this is the same idea for the default
  // centred tower.
  const portraitPhone = !Dom.isDesktop()
    && window.matchMedia?.("(orientation: portrait) and (max-width: 500px)").matches;
  const capFor = (l) => (bcast
    ? (vpW() - sal - sar) / Math.max(Math.max(top, l) + right, 1)
    : portraitPhone
      ? Math.min((vpW() - sal - sar - 2 * FIT_AIR) / Math.max(top, 1),
                 (vpW() - sar - FIT_AIR) / Math.max(right, 1))
      : Math.min((half - sal) / Math.max(l + top / 2, 1),
                 (half - sar) / Math.max(right + top / 2, 1)));
  // EACH RUNG IS JUDGED AGAINST THE SPELLING IT DECIDES, NOT THE ONE ON SCREEN.
  //
  // Reading the RENDERED width is a feedback loop with no fixed point wherever
  // the true fit lands between the two spellings: long does not fit -> shorten
  // -> the short strip DOES fit -> lengthen -> ... every 10 Hz tick, with
  // `drop` flickering along. Measured stable: 40 consecutive ticks at 640x360,
  // both rungs held (2026-09-04).
  //
  // So each question is asked about a FIXED width: shorten iff the LONG
  // spelling does not fit, drop iff the SHORT one does not fit inline either.
  // Neither answer depends on the current state, so there is nothing to
  // oscillate. Only the rendered spelling can be measured, so each is
  // remembered as it is seen; until both have been, they share one number —
  // one tick, then it converges.
  // Canonical widths only: the paint pass's quantized ones would seed the next cap pass.
  if (gaps && canon) _gapW["gapShort" in root.dataset ? 0 : 1] = gaps;
  const wShort = _gapW[0] || gaps, wLong = _gapW[1] || gaps;
  const leftFor = (w) => (map ? 10 + map + 8 + w : 0) + FIT_AIR;
  const capLong = capFor(leftFor(wLong)), capShort = capFor(leftFor(wShort));
  const capNo = capFor(leftN);
  if (canon) { fitLets._gapTight = capLong < scale; fitLets._gapDrop = fitLets._gapTight && capShort < scale; }
  const satPx = Dom.safeInsets(root).t;
  // HUD chrome fits around independently sized camera/pause controls: the larger of the
  // zoom clearing one sideways and the zoom clearing it from above (not the measured zoom's row).
  let capChrome = Infinity;
  if (!bcast && top) {
    const tR = fitRect(fitLets._hudTop), botInt = (tR.bottom - satPx) / zoomDiv(fitLets._hudTop, zTopPub);
    // #5179 shrank the pair to a fixed 44 px; the band keeps the footprint the old --tap-hud pair (44 x BUTTON
    // SIZE <= 150 %) reserved, so freeing it never grows the rest of the HUD into the lifted sector plate.
    // Landscape touch: the real 44 px pair; the plate is pinned (css/hud.css, #5256), capRow clears it.
    const bz = vpW() > vpH() && !Dom.isDesktop() ? 1 : Math.min(1.5, Math.max(1, Math.min(+root.style.getPropertyValue("--hud-z-dock") || 99, btnScale)));
    const pR = els.pausebtn && !els.pausebtn.hidden ? els.pausebtn.getBoundingClientRect() : null, pauseL = pR && pR.width ? pR.right - 44 * bz : Infinity;
    for (const el of [els.btnCam, els.pausebtn]) {
      const r = el && !el.hidden ? layoutRect(el) : null;
      if (!(r && r.width && r.left > half)) continue;
      const left = Math.min(r.left, el === els.pausebtn ? pauseL : pauseL - 4 - Math.max(76, r.width) * bz);
      const zSide = (left - FIT_AIR - half) / (top / 2);
      const zAbove = botInt > 0 ? (r.top - FIT_AIR - satPx) / botInt : -Infinity;
      capChrome = Math.min(capChrome, Math.max(zSide, zAbove));
    }
  }
  // THE TOWER MUST CLEAR THE SECTOR PLATE'S ROW ON TOUCH. There #hud-sectors sits at a fixed SCREEN
  // y (8 + tap-hud + 4 + sat, below the pause button — its zoom cancels), while the tower's bottom
  // scales with the band zoom: sat + z * (top offset + height). The right-half budget above only
  // models the two side by side at the screen edge; once it stopped over-shrinking the band (the
  // plate's dock stand-off is no longer read as a safe-area inset) the full-size tower hung 2.2 px
  // below the plate's top and clipped its BEST tile (844x390 cockpit). Solved from the invariants
  // (the tower's unzoomed top offset and height, the plate's screen top).
  // A placed plate has left this row; budgeting its old anchor made the whole band hunt.
  let capRow = Infinity;
  if (!placedSectors && !bcast && top && scR && scR.width && !Dom.isDesktop()) {
    const tR = fitRect(fitLets._hudTop), zd = zoomDiv(fitLets._hudTop, zTopPub);
    const y0 = (tR.top - satPx) / zd, hInt = tR.height / zd;
    // Only a plate that STARTS BELOW the tower's top is a row to clear; one level with it shares the
    // tower's row and is the right-half budget's business (a vertical limit there only drives the band to the floor).
    if (hInt > 0 && y0 + hInt > 0 && scR.top > tR.top + ROW_AIR) capRow = (scR.top - ROW_AIR - satPx) / (y0 + hInt);
  }
  // capTop's rung follows HUD SIZE; topMax, its slider's range, is the ceiling over all rungs (#5478).
  let capTop = Math.min(capChrome, capRow, Math.max(fitLets._gapDrop ? 0 : (fitLets._gapTight ? capShort : capLong), Math.min(scale, capNo))), topMax = Math.min(capChrome, capRow, Math.max(capLong, capShort, capNo));
  // THE BOTTOM BAND IS MEASURED BY ITS CHILDREN, not by its own box. `.hud-bottom`
  // is a flex ITEM inside #hud-dock carrying `min-width: 0` ("may shrink before it
  // pushes a dock", css/overlays.css), so its rect is the COMPRESSED width and its
  // children overflow it. Measuring the container read ~200px narrower than the
  // content and the cap came out permissive enough to leave #hud-gearbox and
  // #hud-aero off-screen at 1280x800 @175% — with the cap in place and no overlap
  // reported anywhere, which is how a wrong measurement hides.
  const bottom = span(fitLets._hudBottom, zBotPub);
  let capBot = bottom ? (vpW() - 2 * FIT_AIR) / bottom : Infinity;
  // THE DOCKS GET THE SAME TREATMENT — they were the one cluster outside the
  // fit budget (this comment block's own "bottom: one centred row" never
  // counted them), and the dock zooms by the RAW slider, so at HUD SIZE 150%
  // on a 390px-tall landscape phone the 2-high pedal column outgrew the
  // viewport and BRAKE sat entirely off the top edge (measured 2026-08, the
  // first sweep after the in-race audit cells were un-blinded: #btn-brake at
  // y=-216, GAS 96px into the notch). Height, not width, is the binding
  // axis: cap = the viewport height less top air over the tallest column's
  // intrinsic (zoom-invariant) height.
  const tall = (el, pub) => (el ? fitRect(el).height / zoomDiv(el, pub) : 0);
  // THE TOWER'S HEIGHT, for the broadcast stack. `.hud-top` and `#minimap`
  // share --hud-z-top, so dividing the rect by that same zoom gives a length
  // the map's own `top: calc(...)` can add without double-counting the zoom.
  // Written unconditionally: the CSS only consumes it under .hud-prof-broadcast,
  // and a var that is only sometimes present is a var that is sometimes 0.
  // Same published divisor as wide() — do not re-read currentCSSZoom here.
  const topHPub = tall(fitLets._hudTop, zTopPub);
  const phone = !Dom.isDesktop();
  const gapsEl = els.gapA ? els.gapA.parentNode : null;
  // THE CAP PASS PUBLISHES ONLY ITS CAPS (#2797): the paint pass rewrites all of this at the painted zoom,
  // so a zoom-1 copy was an A->B swap of root vars (a whole-document restyle) on every full fit.
  if (!canon) {
    // THE RIGHT DOCK'S WIDTH, so right-anchored chrome stands off it: #hud-limits sits BELOW #hud-sectors, where
    // the BOOST pedal is on a touch phone. Published in the chrome's zoom space (--hud-z-top), not the dock's.
    // THE SECTOR BOX'S HEIGHT, for the chip hanging off its bottom: a hand-computed `4.8em` held only while the
    // box EXISTS, so MINIMAL and a broadcast camera left LIMITS floating mid-screen. Measured, it is 0 when gone.
    const topHeight = topHPub.toFixed(1) + "px";
    // Read the plate's height before the write: --hud-top-h moves boxes' tops, never this height.
    const secH = tall(els.hudSectors, zTopPub);
    hStyle(root, "--hud-top-h", topHeight);
    hStyle(root, "--hud-sec-h", secH.toFixed(1) + "px");
    const chromeZ = zoomDiv(fitLets._hudTop || els.minimap, zTopPub) || scale || 1;
    // …BUT ONLY WHEN THE CHIP REACHES THE DOCK: standing off unconditionally dragged it halfway across a tall
    // screen. The chip is `hidden` until a strike, so its box is rebuilt from its column: #pausebtn's bottom
    // + 4 px, the sector box, --limits-drop (F-17), and CHIP_H (one line plus padding at --fs-micro).
    const CHIP_H = 26, CHIP_DROP = fitLets._cssDrop;
    const pauseR = els.pausebtn ? els.pausebtn.getBoundingClientRect() : null;
    const colTop = scR && scR.height ? scR.top : (pauseR && pauseR.height ? pauseR.bottom + 4 : 0);
    const limBot = colTop + (secH + CHIP_DROP + CHIP_H) * chromeZ;
    const dockR = fitLets._dockR?.getBoundingClientRect();
    const hitsRight = !!(dockR && dockR.width && limBot > dockR.top);
    // WHEN THE RIGHT COLUMN IS FULL, GO LEFT — DO NOT WALK INTO THE MIDDLE.
    // Standing off the dock's width is the only way to stay right-anchored, and
    // on a phone that dock is ~150px: the chip landed a third of the way across
    // the screen, over the track, which is the second half of the same report.
    // The LEFT column has room the right one does not — the map ends well above
    // the steering arrows — so the chip moves there instead, and only falls back
    // to the horizontal stand-off when the left is full too.
    //
    // --hud-left-h is that column's occupied BOTTOM EDGE, measured off whatever
    // is actually in it: the map, the gap strip, either, or neither (both have
    // their own OFF switches, and the strip drops into that column on its own).
    // It is a screen y over the shared --hud-z-top, which is the chip's own
    // coordinate space, so the CSS adds its air and nothing else. The BROADCAST
    // tower lives in this column too, so it is a floor on the same measurement.
    const gapsR = gapsEl ? layoutRect(gapsEl) : null;
    let leftBot = bcast && fitLets._hudTop ? layoutRect(fitLets._hudTop).bottom : 0;
    if (mmR && mmR.width) leftBot = Math.max(leftBot, mmR.bottom);
    if (gapsR && gapsR.width) leftBot = Math.max(leftBot, gapsR.bottom);
    const dockL = fitLets._dockL?.getBoundingClientRect();
    // Gaps strip alone (centre flag clears it; TYRES must not lift the flag).
    hStyle(root, "--hud-gaps-b", ((gapsR && gapsR.width ? gapsR.bottom : 0) / chromeZ).toFixed(1) + "px");
    // Phone landscape: when the dock-top TYRES anchor would cover the map (HUD
    // 150% broadcast survey), stack TYRES under the left column and extend
    // --hud-left-h so REL / STRATEGY follow. MOVE & SIZE (data-hl-user) wins.
    const tyreEl = els.tyre;
    // colBot: map/gaps edge only (leftBot+tyre latched into the safe area).
    const colBot = leftBot;
    const tyreZ = zBotPub || scale || 1;
    let tyreStack = false, limLeft = false, metricsB = "", restacked = false;
    // THE LIMITS-LEFT RESTACK IS DECIDED ONCE PER INPUT (#2797). Each full fit un-stacked TYRES (A), read
    // the panel and re-stacked it (B): root writes that restyled the whole document every ~3 s for a still
    // layout. The outcome is a function of what is read here in the stacked state, so the same read replays it.
    // A plate css/ hides (touch cockpit, TIMING / COMPACT, its switch) has no box and takes no room (#16426 m2).
    const tyreR = phone && tyreEl && !tyreEl.hidden && !tyreEl.hasAttribute?.("data-hl-user") ? tyreEl.getBoundingClientRect() : null;
    const tyreFree = !!(tyreR && tyreR.width && tyreR.height);
    const gmEl = document.getElementById("game-metrics");
    // THE PANEL ALSO CLEARS A HAND-PLACED MAP (#15782): mmR is null for that map, so leftBot, which places TYRES and
    // LIMITS, never sees it; its painted bottom joins --hud-left-px alone. Only a map in the panel's upper-left column counts,
    // and never so far down that the panel (its CSS max-height; 28svh at S) reaches a control in its width: it takes taps, so it
    // would block steering. A map with no room under it then stays partly covered, and a full-height one changes nothing.
    const manR = els.minimap && !mmR && !els.minimap.hidden ? els.minimap.getBoundingClientRect() : null;
    const gmRight = gmEl && !gmEl.hidden && manR ? Math.max(vpW() / 2, gmEl.getBoundingClientRect().right) : vpW() / 2;   // L reaches the right dock
    const ctlTop = () => dockButtons().reduce((y, b) => {   // portrait's ladder buttons stand outside the dock's own box
      const r = b.hidden ? null : b.getBoundingClientRect();
      return r && r.width && r.left < gmRight && r.bottom > leftBot ? Math.min(y, r.top) : y;
    }, dockL && dockL.width ? dockL.top : vpH());
    const manUnder = manR && manR.width && manR.left < vpW() / 2 && manR.top < vpH() / 2 && manR.bottom + 8 <= vpH() * .72 ? manR.bottom : 0;
    const manBot = manUnder ? Math.max(0, Math.min(manUnder, ctlTop() - 10 - (parseFloat(gmEl && getComputedStyle(gmEl).maxHeight) || vpH() * .28))) : 0;
    // BESIDE THE MAP WHEN THERE IS NO ROOM UNDER IT (#15782): an open left panel takes panelSpot's place, and its width and
    // height stop at the next control (the body scrolls; its text never shrinks). The boxes are read once, with manR.
    const boxes = (list) => list.map((el) => (el && !el.hidden ? el.getBoundingClientRect() : null)).filter((r) => r && r.width && r.height);
    const gmOpen = gmEl && !gmEl.hidden && gmEl.dataset.pos === "left", hard = gmOpen ? boxes([els.minimap, els.btnCam, els.pausebtn, ...document.querySelectorAll("#tear-off-btn, #hud-pit, #hud-pit-actions > button"), ...dockButtons()]).concat(dockL && dockL.width ? [dockL] : []) : [];
    const soft = gmOpen ? boxes([fitLets._hudTop, document.getElementById("hud-mirror"), ...[gapsEl, tyreEl, els.hudSectors].filter((el) => el?.hasAttribute?.("data-hl-user") && !el.hasAttribute("data-hl-seed"))]) : [];
    const gmCh = gmOpen ? (parseFloat(getComputedStyle(gmEl).fontSize) || 14) * .603 : 0, safe = gmOpen ? Dom.safeInsets(root) : { l: 0, r: 0, t: 0, b: 0 }, gmLeft = PANEL_GAP + safe.l, minY = PANEL_GAP + safe.t;
    const gmWide = (PANEL_CH[gmOpen && gmEl.dataset.size] || PANEL_CH.s).map((n) => Math.min(n * gmCh, vpW() * .92));
    if (gmOpen && parseFloat(gmEl.style?.width) > 0) gmWide.unshift(parseFloat(gmEl.style.width));   // dragged by its corner
    const leftPx = () => {
      const p = gmOpen ? panelSpot({ W: vpW() - safe.r, H: vpH() - safe.b, left: gmLeft, minY, top: Math.max(leftBot + PANEL_GAP, manUnder + PANEL_GAP, minY), widths: gmWide, want: vpH() * .28, hard, soft }) : null;
      hStyle(root, "--hud-left-px", (p ? p.y - PANEL_GAP : Math.max(leftBot, manBot)).toFixed(1) + "px");
      if (!p) { for (const k of ["x", "w", "h"]) hUnstyle(root, "--hud-metrics-" + k); return; }
      if (p.x > gmLeft) hStyle(root, "--hud-metrics-x", p.x.toFixed(1) + "px"); else hUnstyle(root, "--hud-metrics-x");
      if (p.w < gmWide[0]) hStyle(root, "--hud-metrics-w", p.w.toFixed(1) + "px"); else hUnstyle(root, "--hud-metrics-w");
      hStyle(root, "--hud-metrics-h", p.h.toFixed(1) + "px");
    };
    // Can the LIMITS chip paint: its switch, its SHOW IN and the TV cameras (css/hud.css). In the key: a stored re-stack must not outlive the chip (#16214 m2).
    const limOn = !document.body.classList?.contains("hud-bcam") && (!dep.HudElements || dep.HudElements.isOn("limits") && dep.HudElements.sessionShows?.("limits") !== false);
    const readRestackKey = (tR = tyreEl.getBoundingClientRect(), gR = gmEl && !gmEl.hidden ? gmEl.getBoundingClientRect() : null) => [colBot, manBot, tR.left, tR.top, tR.height,
      dockL ? dockL.top + "," + dockL.width : "-", hitsRight, gR && gR.width ? gR.top + "," + gR.bottom + gmEl.dataset.pos : "-", chromeZ, tyreZ, limOn, gmWide, ...hard.concat(soft).map((r) => [r.left, r.top, r.right, r.bottom])].join("|");
    const restackKey = tyreFree && _tyreRestack ? readRestackKey() : "";
    if (restackKey && restackKey === _tyreRestack.key) {
      ({ leftBot, metricsB } = _tyreRestack); tyreStack = limLeft = true;   // every write below is already in place
      document.body.classList.toggle("hud-tyre-stack", true); hStyle(root, "--hud-metrics-b", metricsB);
      hStyle(root, "--hud-left-h", (leftBot / chromeZ).toFixed(1) + "px"); leftPx();
    } else {
      // Stack TYRES under the map/gaps edge: always when its dock-top anchor would reach that edge, and
      // (force) when LIMITS takes the slot below. Divide by .hud-bottom zoom so painted y == minTopPx.
      const stackTyre = (force) => {
        const tHpx = Math.max(tyreEl.getBoundingClientRect().height, 36), minTopPx = colBot + 2;
        const dockTopPx = dockL && dockL.height ? dockL.top : vpH(), roomPx = Math.max(0, dockTopPx - minTopPx - 2);
        if (!(roomPx >= 12 && (force || dockTopPx - tHpx - 8 < minTopPx - .5))) return false;
        hStyle(root, "--hud-tyre-top", (minTopPx / tyreZ).toFixed(1) + "px");
        if (roomPx < tHpx - .5) hStyle(root, "--hud-tyre-max-h", (roomPx / tyreZ).toFixed(1) + "px");
        else hUnstyle(root, "--hud-tyre-max-h");
        if (tyreEl.dataset) {
          if (roomPx < 48) tyreEl.dataset.tyreCompact = "1";
          else delete tyreEl.dataset.tyreCompact;
        }
        leftBot = Math.max(leftBot, minTopPx + Math.min(tHpx, roomPx));
        return true;
      };
      if (!(tyreFree && (tyreStack = stackTyre(false)))) {
        hUnstyle(root, "--hud-tyre-top"); hUnstyle(root, "--hud-tyre-max-h");
        if (tyreEl && tyreEl.dataset) delete tyreEl.dataset.tyreCompact;
      }
      if (document.body.classList) document.body.classList.toggle("hud-tyre-stack", tyreStack);
      hStyle(root, "--hud-left-h", (leftBot / chromeZ).toFixed(1) + "px");
      // THE SAME EDGE IN SCREEN PIXELS. #hud-limits reads --hud-left-h from INSIDE
      // the chrome zoom, so it wants the divided value. #game-metrics is OUTSIDE it
      // — nothing zooms that subtree (see its own note in css/hud.css) — so handing
      // it the zoomed number would misplace the panel at every HUD SIZE but 100%.
      // Two vars for one edge is cheaper than one var and a unit bug.
      leftPx();
      // …and the panel's OWN bottom, so the track-limits chip can stack BELOW it in
      // left mode instead of under it. One direction only: the map decides where the
      // panel goes, the panel decides where the chip goes. Feeding the panel's own
      // bottom back into --hud-left-px would be a latch — a decision reading its own
      // output — which is the defect shape this file has been bitten by before.
      const gmR = gmEl && !gmEl.hidden ? gmEl.getBoundingClientRect() : null;
      const gmBot = gmR && gmR.width && gmR.left < gmLeft + 150 * chromeZ ? gmR.bottom : 0;   // beside the map it is out of LIMITS' column
      hStyle(root, "--hud-metrics-b", metricsB = (gmBot / chromeZ).toFixed(1) + "px");
      // The metrics panel is part of what fills this column now, so the room test
      // measures from whichever is lower — the map/strip edge or the panel's bottom.
      const leftFilled = Math.max(leftBot, gmBot);
      const leftRoom = !(dockL && dockL.width && leftFilled + (8 + CHIP_H) * chromeZ > dockL.top);
      limLeft = hitsRight && leftRoom && limOn;   // F-09: no re-stack for a chip the LIMITS toggle hides
      // LIMITS on the left lands under --hud-left-h; a dock-top TYRES still sits
      // in that slot at HUD ≤125% (phoneL survey: limits×tyre): stack it and re-publish so the chip hangs below.
      if (limLeft && tyreFree && !tyreStack && stackTyre(true)) {
        tyreStack = restacked = true;
        document.body.classList.toggle("hud-tyre-stack", true);
        hStyle(root, "--hud-left-h", (leftBot / chromeZ).toFixed(1) + "px");
        leftPx();
      }
      // Stored only when it ENDED re-stacked, keyed on that state (the next fit starts there): one read, on a miss.
      _tyreRestack = restacked ? { key: readRestackKey(), leftBot, metricsB } : null;
    }
    if (limLeft !== ("limitsLeft" in root.dataset)) {
      if (limLeft) root.dataset.limitsLeft = "1";
      else delete root.dataset.limitsLeft;
    }
  }
  // --dock-r-w is published AFTER the zoom caps below: publishing it here
  // with the pre-cap chromeZ left the inset in z=1 space while #hud-sectors
  // painted at the capped --hud-z-top (notched-landscape buttons: S3 on
  // BOOST). #1191's max(anchor(left)) papered over that and then overshot
  // into #announce.
  // Fixed control groups are measured independently of readout content.
  const hudDockEl = fitLets._dockL ? fitLets._dockL.parentNode : null;
  const steerDock = fitLets._dockMir ? fitLets._dockR : fitLets._dockL;   // #dock-left wherever MIRROR paints it
  const groups = (d) => {
    if (!d) return { h: 0, w: 0, stack: 0 };
    let h = 0, w = 0, stack = 0, n = 0;
    for (const g of d.children) {
      // Painted bounds depend on the previous fit and can oscillate at fractional zoom.
      const width = g.offsetWidth, height = g.offsetHeight;
      if (!width) continue;
      h = Math.max(h, height); w += width; stack += height; n++;
    }
    const cs = getComputedStyle(d);
    const gx = parseFloat(cs.columnGap) || 0, gy = parseFloat(cs.rowGap) || 0;
    return { h, w: w + Math.max(0, n - 1) * gx, stack: stack + Math.max(0, n - 1) * gy };
  };
  const gL = groups(fitLets._dockL), gR = groups(fitLets._dockR);
  const dockH = Math.max(gL.h, gR.h);
  let capDock = Infinity, capDockS = Infinity, capKeepS = Infinity;
  const DOCK_MIN_Z = 24 / 48;   // emergency fit floor: narrow-tier taps must still paint 24 CSS px
  const READABLE_Z = 10 / 14;   // 10 CSS px over --fs-micro 14: the gap-chip clamp's and PR #1734's label floor
  if (dockH) {
    // Controls own their space: race text, panels and HUD zoom never change this budget.
    const barR = hudDockEl ? hudDockEl.getBoundingClientRect() : null;
    const { t: sat, b: sab } = Dom.safeInsets(root);
    const controlsRoom = vpH() - sat - sab - 4 * FIT_AIR;
    // Dock and CAM/PAUSE share one effective size. Solve their joint height
    // budget so increasing BUTTON SIZE can plateau, never shrink the pedals.
    // CAM tops out at 150%; PAUSE above the right dock can reach 200%.
    const heightCap = (height, topMax = 1.5) => {
      if (!height) return Infinity;
      if (controlsRoom <= height + 44) return (controlsRoom - 44) / height;
      if (controlsRoom <= topMax * (height + 44)) return controlsRoom / (height + 44);
      return (controlsRoom - 44 * topMax) / height;
    };
    // PLAN vs THE CLUSTER at HUD 200%. #hud-tyre is anchored on the left dock,
    // outside the centred cluster, so the viewport budget above never sees them
    // meet (852×393 @200%: the gearbox plate sat on PLAN). The tyre's left edge
    // is the dock anchor (it grows right); the cluster grows about its centre.
    // Widths are divided back out of the zoom painted now, so the answer does
    // not chase itself. Hidden TYRES (TIMING, COMPACT, cockpit) leave the cap.
    // A helmet seed (data-hl-bottom) left the dock for the top of the view, so the cluster cannot meet it: judged
    // at its un-moved home, the pit cue shrank the whole band to 0.41 just as the pit call lit (#15752).
    // The unit harness has no visible #hud-tyre, so this stays a no-op there.
    if (!Dom.isDesktop() && fitLets._hudBottom && fitLets._hudBottom.children) {
      const zNow = zoomDiv(fitLets._hudBottom, zBotPub);
      // The centred cluster only: TYRES is the other side of the test, and a lifted seed does not
      // grow about the cluster's centre. Live rects (layoutRect): writes may sit between here and span().
      const { lo, hi } = spanBox(fitLets._hudBottom, (c) => c.id === "hud-tyre", layoutRect, false);
      const tyreEl = els.tyre;
      const tyreR = tyreEl && !capManual(tyreEl) && !tyreEl.hasAttribute?.("data-hl-bottom") && !tyreEl.hidden ? layoutRect(tyreEl) : null;
      if (hi > lo && tyreR && tyreR.width && zNow) {
        const cW = (hi - lo) / zNow, tW = tyreR.width / zNow, cMid = (lo + hi) / 2;
        const denom = cW / 2 + tW;
        if (denom > 0 && cMid > tyreR.left) {
          const zClear = (cMid - tyreR.left - FIT_AIR) / denom;
          if (zClear > 0) capBot = Math.min(capBot, zClear);
        }
      }
    }
    const barW = barR && barR.width ? barR.width : vpW();
    const barGap = hudDockEl ? parseFloat(getComputedStyle(hudDockEl).columnGap) || 0 : 0;
    const controlsW = gL.w + gR.w;
    capDock = Math.min(heightCap(gL.h), heightCap(gR.h, 2),
      controlsW ? (barW - 2 * barGap - 2 * FIT_AIR) / controlsW : Infinity);
    const want = Math.max(btnFloor, btnScale), dockZ = Math.min(want, Math.max(DOCK_MIN_Z, capDock));
    // THE STEER DOCK (#dock-left) FOLLOWS BUTTON SIZE PAST THE PEDAL COLUMN'S CAP: budgeted against the other
    // dock and its top button at their CAPS (never the slider: monotonic), >= capDock, and the gear/speed
    // cluster keeps its SHIPPED size (or a smaller HUD SIZE): budgeting it at the 10 px floor let BUTTON 245
    // paint SPEED at 10.1 px whatever HUD SIZE said (UI hunt #3, owner's export). Portrait: the shared cap.
    if (vpW() > vpH()) {
      const left = steerDock === fitLets._dockL, gS = left ? gL : gR, gO = left ? gR : gL;
      const zO = Math.min(3, Math.max(DOCK_MIN_Z, capDock)), topZ = Math.min(left ? 1.5 : 2, Math.max(1, capDock));
      // The cluster is budgeted at its SHIPPED size: a smaller HUD SIZE used to GROW the steer pad (#5206).
      // capKeepS also leaves a HUD SIZE above 100 % its cluster (at the gear row's kept size, #5256 D: else BUTTON SIZE's
      // first move budgeted the pinned HUD SIZE and cut its own range, 194 -> 174.25 % at cell A): the slider stops there.
      const roomS = barW - gO.w * zO - 2 * barGap - 2 * FIT_AIR - bottom, hS = gS.h ? (controlsRoom - 44 * topZ) / gS.h : Infinity;
      capDockS = Math.max(capDock, Math.min(hS, gS.w ? roomS / gS.w : Infinity));
      capKeepS = Math.max(capDock, Math.min(hS, gS.w ? (roomS - FIT_AIR - bottom * (Math.max(1, Math.min(scale, capBot, +root.style.getPropertyValue("--hud-bot-keep") || 9)) - 1)) / gS.w : Infinity));
    } else capDockS = capKeepS = capDock;
    const zS = Math.min(want, Math.max(DOCK_MIN_Z, capDockS)), zDL = steerDock === fitLets._dockL ? zS : dockZ, zDR = zS + dockZ - zDL;
    const roomL = controlsRoom - 44 * Math.min(1.5, Math.max(1, dockZ));
    // Readouts adapt to the stable controls, never the reverse.
    const roomW = barW - gL.w * zDL - gR.w * zDR - 2 * barGap - 2 * FIT_AIR;
    if (bottom && roomW > 0) capBot = Math.min(capBot, roomW / bottom);
    // Broadcast stacks its tower/map/messages above the left controls. Fit
    // that readout column to the remaining height without resizing controls.
    if (bcast && phone && vpW() > vpH()) {
      const stack = [fitLets._hudTop, els.minimap, gapsEl, els.flag, els.announce, els.tyre];
      const height = stack.reduce((sum, el) => {
        if (!el || capManual(el) || el.hidden) return sum;
        const r = layoutRect(el);
        return sum + r.height / zoomDiv(el, el === els.tyre ? zBotPub : zTopPub);
      }, 6 * FIT_AIR);
      // Floor at 11 painted px over --fs-micro 14 (Apple HIG's 11 pt minimum; the
      // 10 px READABLE_Z floor painted POS / LAP / TIME at 10.1 px, UI-HUNT-2-HUD).
      const cap = Math.max(11 / 14, (roomL - gL.h * zDL) / Math.max(1, height));
      capTop = Math.min(capTop, cap); topMax = Math.min(topMax, cap); capBot = Math.min(capBot, cap);
    }

  }
  // An empty dock on a TOUCH body is "not populated yet", not "no dock" —
  // showTouchControls lands a tick or two after the race starts, and latching
  // the key here left the cap unwritten for the whole 3 s same-key backoff
  // (measured: the un-blinded audit probes at ~0.6 s and saw the uncapped
  // dock every time). Same retry-next-tick treatment as the !top guard
  // above, but only while a dock with a height is still to come (#14457): not on
  // a desktop body, not with every button hidden (gamepad, keyboard), not in the
  // retired wait, not in portrait, whose shipped ladder is position:fixed (only
  // a custom dock is a box there). Those keep the backoff: re-measuring every
  // tick is the cost it exists to avoid.
  if (!dockH && !Dom.isDesktop() && !retiredWait() && dockButtons().some((b) => !b.hidden)
    && (vpW() > vpH() || fitLets._dockL?.hasAttribute("data-dock-custom"))) retry = true;
  // PORTRAIT height cap, OUTSIDE the dock block: the ladder buttons are
  // position:fixed, so dockH is 0 and the block above never runs. The tyre
  // rides one box above the column and the column's bottom:112px is zoomed,
  // so HUD 200% put the tyre through CAM and ERS through AERO (393×852).
  // It reads the TOP band's painted bottoms, so the paint pass re-applies it at the painted zoom.
  fitPortraitDocks();
  let capPortrait = Infinity;
  if (!Dom.isDesktop() && fitLets._hudBottom
      && window.matchMedia?.("(orientation: portrait)").matches) {
    const zNowP = zoomDiv(fitLets._hudBottom, zBotPub) || 1;
    const stackR = fitLets._hudBottom.getBoundingClientRect();
    if (stackR.height) {
      let ceilY = FIT_AIR;
      for (const el of [els.btnCam, els.pausebtn, els.hudSectors, els.hudLimits, els.flag]) {
        if (!el || el.hidden) continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.height) ceilY = Math.max(ceilY, r.bottom + FIT_AIR);
      }
      const sabPx = Dom.safeInsets(root).b;
      // #5061 BUTTON SIZE: the stack and TYRES stand on the steer row, between the side buttons (1 px air).
      const mid = vpW() / 2, phoneBtns = document.body.classList.contains("steer-buttons") && vpW() < 744;
      let lo = mid, hi = mid, row = 0, capSide = Infinity;
      for (const c of fitLets._hudBottom.children) {
        const r = c && !c.hidden && !capManual(c) ? layoutRect(c) : null;
        if (r && r.width) { lo = Math.min(lo, r.left); hi = Math.max(hi, r.right); }
      }
      for (const el of dockButtons()) {
        const r = el && !el.hidden ? el.getBoundingClientRect() : null;
        if (!r || !r.width) continue;
        if (phoneBtns && el.classList.contains("steerbtn")) row = Math.max(row, vpH() - sabPx - r.top + 12);
        if (r.top >= stackR.bottom - 1) continue;   // under the stack, not beside it
        if (r.left > mid) { if (hi > mid) capSide = Math.min(capSide, (r.left - mid - 1) * zNowP / (hi - mid)); }
        else if (lo < mid) capSide = Math.min(capSide, (mid - r.right - 1) * zNowP / (mid - lo));
      }
      const avail = vpH() - sabPx - ceilY, stackH = stackR.height / zNowP;
      if (avail > 0) capPortrait = Math.min(avail / (112 + stackH + 48), row ? (avail - row) / (stackH + 48) : Infinity);
      if (capSide > 0) capPortrait = Math.min(capPortrait, capSide);
    }
  }
  capBot = Math.min(capBot, capPortrait, +root.style.getPropertyValue("--hud-bot-keep") || 9);   // the gear row's kept size (UiScale, #5256)
  // EACH CAP IS COMPARED AGAINST THE SLIDER THAT DRIVES IT. The readout bands
  // ride --hud-scale; the touch dock rides --hud-btn-scale (BUTTON SIZE, its
  // own slider — css/overlays.css), which defaults to 1 (--hud-btn-mult on touch) and is only
  // inline once the player has moved it. Comparing the dock's cap against the
  // wrong slider would either pin a cap that fits or drop one that does not.
  // READABLE_Z (above) floors --hud-z-top in portrait only — landscape keeps the 0.4
  // band floor (short phones still drop the gap strip instead).
  const set = (prop, cap, base) => {
    if (cap >= base) root.style.removeProperty(prop);   // fits: the player's number, untouched
    else {
      const floor = prop === "--hud-z-dock" ? DOCK_MIN_Z : (portraitPhone && prop === "--hud-z-top") ? READABLE_Z : .4;
      // Readout bands: ceil onto a 0.01 grid (the cap pass's zoom-1 widths
      // already make the cap independent of HUD SIZE, #2882). The dock keeps
      // milli steps, rounded down (hud-control-clearance).
      let q = Math.floor(cap * 1e3 + 1e-9) / 1e3;
      if (prop === "--hud-z-top" || prop === "--hud-z-bot") {
        q = Math.ceil(cap * 100 - 1e-9) / 100;
        if (q >= base) { root.style.removeProperty(prop); return; }
      }
      root.style.setProperty(prop, "" + Math.max(floor, q));
    }
  };
  if (canon) { set("--hud-z-top", capTop, scale); set("--hud-z-bot", capBot, scale); _fitCanon = { top: capTop, bot: capBot, topMax }; return true; }
  capTop = _fitCanon.top; topMax = _fitCanon.topMax; capBot = Math.min(_fitCanon.bot, capPortrait);
  if (retry) { if (++fitLets._fitRetry <= 30) { fitLets._fitKey = ""; fitLets._fitPending = true; } } else fitLets._fitRetry = 0;   // pending: the dock cap is not in yet
  set("--hud-z-top", capTop, scale);
  set("--hud-z-bot", capBot, scale);
  // What this window can paint: "top bot pedals steer steerKeep btnFloor" zooms, 9 = no limit (UiScale, #5206).
  hStyle(root, "--hud-cap", [topMax, capBot, capDock, capDockS, capKeepS, btnFloor].map((n) => (n < 9 ? Math.round(n * 1e3) / 1e3 : 9)).join(" "));
  // --hud-top-h is consumed in the tower's own zoom space. Re-publish AFTER
  // the cap write so CSS sees --hud-z-top and --hud-top-h in the same pass.
  // The paint pass measured it under the zoom the cap pass published, so it is
  // the painted tower's length — never re-divide by a lagging currentCSSZoom
  // (ui-redesign: mmCss 142 = 110×staleZoom/zTop).
  // Flush here only when no dock or plate exists: otherwise the flush of those two below, after the caps land,
  // lays the page out once instead of twice (#8348).
  if (!(fitLets._dockR || els.hudSectors)) {
    if (fitLets._hudTop) void fitLets._hudTop.offsetHeight;
    if (els.minimap) void els.minimap.offsetHeight;
  }
  hStyle(root, "--hud-top-h", topHPub.toFixed(1) + "px");
  // The steer cap rides WITH the shared one (set()'s test): absent together, else explicit (never a fall-back
  // to --hud-z-dock). New PAINTED zoom (min()-ed) refits TYRES/LIMITS once.
  // A binding cap rounds DOWN, as set().
  const wantDock = Math.max(btnFloor, btnScale), zSteer = Math.min(Math.round(wantDock * 1e3), Math.floor(Math.max(DOCK_MIN_Z, capDockS) * 1e3 + 1e-9)) / 1e3;
  if (capDock < wantDock) root.style.setProperty("--hud-z-dock-l", "" + zSteer);
  else root.style.removeProperty("--hud-z-dock-l");
  if (Math.abs(Math.min(zSteer, wantDock) - zDockPubS) > 1e-6 && capDock < wantDock) { fitLets._fitKey = ""; fitLets._fitWait = 0; fitLets._fitPending = true; }
  // The dock paints at max(--hud-btn-floor, BUTTON SIZE) (css/touch-controls.css),
  // so a cap between BUTTON SIZE and that floor still has to be written.
  set("--hud-z-dock", capDock, Math.max(btnFloor, btnScale));
  // Earlier tower/sector budgets saw the old CAM/PAUSE footprint. Refit on
  // the next HUD tick only when their clamped, published zoom changed.
  const dockAfter = Math.min(+root.style.getPropertyValue("--hud-z-dock") || Infinity, Math.max(btnFloor, btnScale));
  if (Math.abs(Math.min(2, Math.max(1, zDockPub)) - Math.min(2, Math.max(1, dockAfter))) > 1e-6) {
    fitLets._fitKey = ""; fitLets._fitWait = 0; fitLets._fitPending = true;
  }
  // Publish --dock-r-w in the FINAL chrome zoom, after dock/top caps land.
  // CSS: right = 10px + sar/--hud-z + --dock-r-w (dock-r-w is NOT re-divided).
  // Use the LEFTMOST painted right-dock control / BOOST — wrap-reverse
  // #dock-right width can under-measure content left (Pages
  // #hud-sectors+#announce when #1191's anchor max compensated). Flush dock +
  // sectors so dockLeft matches the post-cap paint.
  if (fitLets._dockR) void fitLets._dockR.offsetHeight;
  if (els.hudSectors) void els.hudSectors.offsetHeight;
  // Painted dock / max-width clearance only. Caps still measure with zTopPub
  // (published). When live currentCSSZoom lags BELOW the just-written
  // --hud-z-top, published-only inset under-clears BOOST (tilt @150%:
  // sectors r 724 vs BOOST l 704). Prefer min(pub, live) so a low live
  // widens --dock-r-w / shrink; never prefer live ABOVE pub (that half of
  // the compact-minimap flip).
  const zPaint = () => {
    const pub = +root.style.getPropertyValue("--hud-z-top") || scale || 1;
    const probe = fitLets._hudTop || els.minimap || els.hudSectors;
    const live = probe && probe.currentCSSZoom > 0 ? probe.currentCSSZoom : pub;
    return Math.min(pub, live);
  };
  // BOOST only anchors --dock-r-w when it sits in the RIGHT half. Tilt parks
  // BOOST on the left column; using that left as the inset target blew midCap
  // (CI: dockRW 907, #hud-sectors unsafe under --sal).
  // One predicate (hud.js _boostOnRightHalf), not a copy that could drift from it (#11675 F1).
  const boostRightLeft = () => {
    const boost = _boostOnRightHalf();
    return boost ? boost.getBoundingClientRect().left : NaN;
  };
  const dockLeftOf = () => {
    let left = Infinity;
    if (fitLets._dockR) {
      for (const g of fitLets._dockR.children) {
        if (g.hidden) continue;
        const r = g.getBoundingClientRect();
        if (r.width && r.height) left = Math.min(left, r.left);
      }
    }
    // Prefer the RIGHT-dock BOOST disc — grp-taps can still be mid-wrap while
    // the button's box has already landed (CI: dockLeft 597 vs BOOST 587).
    const brLeft = boostRightLeft();
    if (Number.isFinite(brLeft)) left = Math.min(left, brLeft);
    if (!Number.isFinite(left) && fitLets._dockR) {
      const dr = fitLets._dockR.getBoundingClientRect();
      if (dr.width) left = dr.left;
    }
    return left;
  };
  Dom.dropInsets();   // the caps and dock zooms above were root writes
  const sarPx = Dom.safeInsets(root).r;
  // Air is SCREEN px converted into the plate's zoom space (+AIR/z). Subtracting
  // AIR before dividing shrank the inset (tilt @150% S3×BOOST). Zoomed +8 was
  // only ~4px at z≈0.5 and failed CI workers=2. Keep 8px — more shoved S3 into
  // #announce before announceLane could clip the card.
  // 8px under-cleared BOOST by ~2px at HUD 140% on CI (sectors r 590.7 vs
  // BOOST l 588.8). 12px screen air is still well below the midCap.
  const DOCK_AIR = 12;
  const insetFor = (left, z) => {
    if (!Number.isFinite(left) || !(z > 0)) return 0;
    const midCap = Math.max(0, (vpW() / 2) / z - 10 - sarPx / z);
    const need = Math.max(0, (vpW() - left) / z - 10 - sarPx / z + DOCK_AIR / z);
    // Cap so S3 cannot walk past mid into #minimap / #announce.
    return Math.min(need, midCap);
  };
  // Publish from the current leftmost right-dock / BOOST edge, then at most
  // one painted correction against a RIGHT-side BOOST only.
  let zTop = zPaint();
  let dockRW = insetFor(dockLeftOf(), zTop);
  setDockRW(root, dockRW);
  if (els.hudSectors) void els.hudSectors.offsetHeight;
  if (fitLets._dockR) void fitLets._dockR.offsetHeight;
  if (!placedSectors && !Dom.isDesktop() && els.hudSectors && !els.hudSectors.hidden) {
    const secR = els.hudSectors.getBoundingClientRect();
    const brLeft = boostRightLeft();
    const left = Number.isFinite(brLeft) ? brLeft : dockLeftOf();
    if (secR.width && Number.isFinite(left) && secR.right > left - DOCK_AIR + .5) {
      zTop = zPaint();
      if (zTop > 0) {
        // Absolute clear from the right-dock edge — never stack += grow on a
        // stale plate, and never aim at a left-column BOOST (tilt).
        dockRW = insetFor(left, zTop);
        setDockRW(root, dockRW);
        void els.hudSectors.offsetHeight;
        if (fitLets._dockR) void fitLets._dockR.offsetHeight;
      }
    }
  }
  // Refresh automatic pieces; manually owned geometry remains untouched. (mirrorClear runs once, at the end of the fit — F-15.)
  dep.HudLayout?.fit?.();
  // fit() can undo the dock inset; shrink the sector plate before any extra
  // inset widen (widening slides the plate left into #minimap).
  if (!Dom.isDesktop() && els.hudSectors && fitLets._dockR && !placedSectors) {
    const margin = DOCK_AIR;
    const mapR = els.minimap && !els.minimap.hidden ? els.minimap.getBoundingClientRect() : null;
    const mapClear = mapR && mapR.width ? mapR.right + margin : 0;
    const secEl = els.hudSectors;
    // Only automatic plates intruding from the left on shared rows can be
    // squeezed clear. Saved plates belong to HudLayout; squeezing their split
    // times into tall wrapped rows made the two solvers fight on later ticks.
    const rowHit = (a, b) => a.top < b.bottom && b.top < a.bottom;
    const intrudes = (a, b) => rowHit(a, b) && a.left < b.left && a.right > b.left - margin;
    for (let pass = 0; pass < 4; pass++) {
      const secR = secEl.getBoundingClientRect();
      if (!secR.width) break;
      let worst = 0;
      for (const g of fitLets._dockR.children) {
        const r = g.getBoundingClientRect();
        if (!(r.width && r.height)) continue;
        if (intrudes(secR, r)) worst = Math.max(worst, secR.right - (r.left - margin));
      }
      if (!(worst > .5)) break;
      const zSec = zPaint() || 1;
      secEl.style.maxWidth = Math.max(48, (secR.width - worst) / zSec).toFixed(1) + "px";
    }
    let secR = secEl.getBoundingClientRect();
    let worst = 0;
    for (const g of fitLets._dockR.children) {
      const r = g.getBoundingClientRect();
      if (!(r.width && r.height)) continue;
      if (intrudes(secR, r)) worst = Math.max(worst, secR.right - (r.left - margin));
    }
    if (worst > .5) {
      const brLeft = boostRightLeft();
      const left = Number.isFinite(brLeft) ? brLeft : dockLeftOf();
      if (Number.isFinite(left) && !(mapClear && secR.left - worst < mapClear)) {
        zTop = zPaint();
        if (zTop > 0) {
          dockRW = insetFor(left, zTop);
          setDockRW(root, dockRW);
        }
      }
    }
    secR = secEl.getBoundingClientRect();
    let onDock = false;
    for (const g of fitLets._dockR.children) {
      const r = g.getBoundingClientRect();
      if (r.width && r.height && rowHit(secR, r) && secR.right > r.left - margin && secR.left < r.right - margin) { onDock = true; break; }
    }
    if (!onDock && secEl.style && secEl.style.removeProperty) secEl.style.removeProperty("max-width");
  }
  // Radio top slot AFTER HudLayout.fit — a pre-fit slot used the shipped tower
  // edge, then MOVE & SIZE grew/shifted .hud-top into the card (CI oversize:
  // .hud-top+#announce with hud-radio-top on notched-landscape buttons).
  if (els.hudSectors) void els.hudSectors.offsetHeight;
  // THE CAUTION FLAG STEPS UNDER THE SECTOR PLATE ONLY WHEN THE PLATE REACHES ITS
  // COLUMNS. The flag is centred and the plate right-anchored; a wide dock
  // (BUTTON SIZE 200% on a 667px phone) pushes the plate past the flag's right
  // edge. :root[data-flag-low] (css/hud.css) then takes the plate's bottom;
  // otherwise the flag sits 44px under the tower, where a dropped gap strip
  // ends — the old 74px literal paid for the plate on every phone (2026-10-14).
  hStyle(root, "--hud-sec-bottom", flagLow(root, portraitPhone).toFixed(1) + "px");
  // Fit just rewrote bands/docks — clipper boxes may have moved. Drop the lane
  // rect cache so radioTopSlot / announceLane re-measure once, then warm it.
  dropLaneRects();
  radioTopSlot(root, bcast);
  announceLane(root);
  // Bottom cluster top (SPEED / GEAR / ERS). CSS caps #announce with
  // cluster/z − flag-slot − 40px so a caution step cannot cover the gearbox
  // (JS-measured room went stale when the flag was forced on after fitHud).
  {
    const bot = document.querySelector(".hud-bottom");
    const br = bot && !bot.hidden ? bot.getBoundingClientRect() : null;
    hStyle(root, "--hud-cluster-y", (br && br.height ? br.top : vpH()).toFixed(1) + "px");
  }
  radioPaintedCollapse(root, false);   // the remaining clearance reads flush the terminal collapse
  mirrorClear(root);
  dep.HudLayout?.clearReadouts?.();
  if (!canon) clearGearSpeed();
  if (els.minimap) void els.minimap.offsetHeight;
  // FIT TRACER, off unless `?log=ui:debug`: one line per CHANGE of the published fit, so a phone's
  // flicker reads off the metrics overlay as a timeline instead of a guess.
  if (Log.enabled("ui", Log.DEBUG)) {
    const rc = (el) => { const r = el && !el.hidden ? el.getBoundingClientRect() : null; return r && r.width ? [r.left, r.top, r.width, r.height].map(Math.round).join(",") : "-"; };
    const pv = (n) => root.style.getPropertyValue(n) || "-";
    const line = `hudfit top=${pv("--hud-z-top")} dock=${pv("--hud-z-dock")} drw=${pv("--dock-r-w")} sec=${rc(els.hudSectors)} pause=${rc(els.pausebtn)} cam=${rc(els.btnCam)}`;
    if (line !== fitLets._fitTrace) { fitLets._fitTrace = line; Log.debug("ui", line); }
  }
}
/** Writes :root[data-flag-low]; returns the portrait plate's bottom for --hud-sec-bottom (0 elsewhere). */
function flagLow(root, portraitPhone) {
  const sc = els.hudSectors && !els.hudSectors.hidden ? els.hudSectors.getBoundingClientRect() : null;
  const fl = els.flag ? els.flag.getBoundingClientRect() : null;
  const flagRight = fl && fl.width ? fl.right : vpW() / 2 + 80;
  const low = !!(sc && sc.width && (sc.left < flagRight + 8 || portraitPhone));
  if (low !== ("flagLow" in root.dataset)) { if (low) root.dataset.flagLow = "1"; else delete root.dataset.flagLow; }
  return portraitPhone && sc && sc.height ? sc.bottom : 0;
}
// A FLAG CHIP SHOWING OR GOING MOVES NO CLUSTER IN LANDSCAPE (#15027 m1): re-derive what hangs off the chip
// (data-flag-low, the radio slot, the readout clearances) and re-probe the stamp, with no fitPass. False = the
// caller owes the full invalidate: portrait and the BROADCAST phone stack size their caps from the chip's box,
// a chip the PLAYER placed is in the fit key, and an unfitted or already-pending HUD has nothing to keep.
// The mirror coming or going (LOOK BACK) is the same case and takes the same path from fitHud (m3).
// fitFree: the two pieces this covers. The factory phone seed moves both (HudLayout.apply marks a seeded piece
// data-hl-user AND data-hl-seed: not placed, as hud.js's cap passes read it), so hlKey and the ResizeObserver leave their
// show / hide out as well; one the PLAYER placed keeps the key and the full fit.
const fitFree = (el) => !!el && (el === els.flag || el.id === "hud-mirror") && !(manualHud(el) && !el.hasAttribute("data-hl-seed"));
let _freeResized = false;   // a shown free piece changed size (the chip's words): fitHud re-derives at the next tick
function fitFreeNow() {
  const body = document.body;
  if (!fitLets._hudTop || !fitLets._fitKey || fitLets._fitPending || body.classList.contains("hud-hidden")) return false;
  return !body.classList.contains("hud-prof-broadcast") && !(!Dom.isDesktop() && window.matchMedia?.("(orientation: portrait)").matches);
}
function rederive() {
  const root = document.documentElement;
  flagLow(root, false);
  dropLaneRects();
  radioTopSlot(root, false);
  radioPaintedCollapse(root);
  mirrorClear(root);
  dep.HudLayout?.clearReadouts?.();
  // this tick's phoneFitStampSync probes with the piece in place, as after a full fit
  _fitStamped = false; _stampKey = ""; _stampWait = 0; _stampClashKey = ""; _stampClashRun = 0;
}
function flagFlip() {
  if (!fitFree(els.flag) || !fitFreeNow()) return false;
  rederive();
  dropLaneRects();   // this runs at the end of a tick: the next one measures for itself
  return true;
}
// THE 3 s BACKSTOP RE-FITS ONLY WHAT RESIZED, seen by a ResizeObserver (no layout read); why and the settle window: docs/notes/LIVE-INPUT-H11-2026-10-20.md.
const FIT_SETTLE_MS = 400, FIT_SKIP_MAX = 9, _fitSeen = new WeakSet(), _fitSize = new WeakMap();
let _fitObs = null, _fitObsDirty = true, _fitAt = 0, _fitSkips = 0, _fitSettleT = 0, _fitSettleAt = 0;
// fitSettled (#14066 F3): churn under FIT_CHURN_PX of a box's size at the last full fit is not owed (_fitDrift).
const FIT_CHURN_PX = 24, _fitBase = new WeakMap();
let _fitEls = [], _fitDrift = false;
function fitDrifted(el, s) {
  const b = _fitBase.get(el);
  if (!b) return false;
  const [w, h] = s.split("x").map(Number), [bw, bh] = b.split("x").map(Number);
  return !(Math.abs(w - bw) <= FIT_CHURN_PX && Math.abs(h - bh) <= FIT_CHURN_PX);
}
const _fitNow = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
// One settle timer for the whole observer callback. A later full fit moves _fitAt, so the
// callback stays quiet instead of re-dirtying a fit that already measured the change (#11844).
function armFitSettle() {
  if (_fitSettleT && _fitSettleAt === _fitAt) return;
  if (_fitSettleT && typeof clearTimeout === "function") clearTimeout(_fitSettleT);
  const armedAt = _fitAt;
  _fitSettleAt = armedAt;
  _fitSettleT = setTimeout(() => {
    if (_fitSettleAt === armedAt) _fitSettleT = 0;
    if (_fitAt !== armedAt) return;
    _fitObsDirty = true;
    if (_fitEls.some((el) => _fitSize.has(el) && fitDrifted(el, _fitSize.get(el)))) _fitDrift = true;
  }, FIT_SETTLE_MS);
}
function fitWatch() {
  // #14003 m3: re-fit on rotation, and again once the tower has reflowed.
  if (!fitWatch.o && typeof matchMedia == "function") (fitWatch.o = matchMedia("(orientation: portrait)")).addEventListener?.("change", function fitFlip() { const d = () => fitLets._fitKey = ""; d(); setTimeout(d, FIT_SETTLE_MS); });
  if (typeof ResizeObserver !== "function" || !document.querySelectorAll) return;
  if (!_fitObs) _fitObs = new ResizeObserver((entries) => {
    const settling = _fitNow() - _fitAt < FIT_SETTLE_MS;
    for (const e of entries) {
      const b = e.borderBoxSize && e.borderBoxSize[0], s = b ? b.inlineSize + "x" + b.blockSize : e.contentRect.width + "x" + e.contentRect.height;
      if (fitFree(e.target)) {   // its show / hide is re-derived at the flip, not owed a fit (#15027)
        const was = _fitSize.get(e.target), zero = (z) => !z || /^0x|x0$/.test(z);
        if (was !== s && !zero(was) && !zero(s)) _freeResized = true;
        _fitBase.set(e.target, s);
      }
      else if (_fitSize.has(e.target) && _fitSize.get(e.target) !== s) {
        if (settling) armFitSettle(); else { _fitObsDirty = true; if (fitDrifted(e.target, s)) _fitDrift = true; }   // a change inside the settle window is re-checked one window later
      }
      _fitSize.set(e.target, s);
      if (!_fitBase.has(e.target)) { _fitBase.set(e.target, s); if (!_fitEls.includes(e.target)) _fitEls.push(e.target); }
    }
  });
  for (const el of document.querySelectorAll("#hud > *, #hud-dock > *, .dock > *, [data-hl]")) if (!_fitSeen.has(el)) { _fitSeen.add(el); _fitEls.push(el); _fitObs.observe(el); } else if (!_fitEls.includes(el)) _fitEls.push(el);
}
// A full fit is the drift baseline.
function fitRebase() {
  _fitDrift = false;
  _fitEls = _fitEls.filter((el) => el.isConnected !== false);
  for (const el of _fitEls) if (_fitSize.has(el)) _fitBase.set(el, _fitSize.get(el));
}
function fitBoxesSettled() { return !!_fitObs && !_fitObsDirty && ++_fitSkips <= FIT_SKIP_MAX; }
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
// _HL_LIST: containers keyed by row count; REL's ~200-node subtree was walked by textContent every 10 Hz tick (#10620 C1).
const _HL_CSS_HID = new Set(["hud-energy", "hud-tyre", "hud-ot", "hud-aero", "hud-bb"]), _HL_LIST = new Set(["hud-rel"]);
function hlKey() {
  const strip = typeof document !== "undefined" && document.body?.dataset?.hlSet === "cockpit" && !Dom.isDesktop();
  let k = "";
  for (let i = 0; i < _hlEls.length; i++) {
    const el = _hlEls[i];
    if (fitFree(el)) k += "f,";
    else if (el.hidden || (strip && _HL_CSS_HID.has(el.id) && !el.hasAttribute?.("data-hl-user"))) k += "h";
    // #hud-speed-n reserves three tabular digits for the whole 0–999 range. Only the unit can resize the plate.
    else if (el.id === "hud-speed" && el.lastElementChild) k += "s" + el.lastElementChild.textContent + ",";
    // REL's rows sit in fixed columns: its row count re-keys, the ResizeObserver catches a box that still grows.
    else if (_HL_LIST.has(el.id)) k += "c" + el.childElementCount + ",";
    // The zone countdown and AERO ZONE hold one width (css/hud.css #hud-aero[data-zone]): digits rolling over move nothing.
    else if (el.id === "hud-aero" && (el.dataset?.zone === "near" || el.dataset?.zone === "in")) k += "z,";
    else {
      let n = (el.textContent || "").length;
      const held = _hlHeld[i];
      if (held) for (let j = 0; j < held.length; j++) n -= (held[j].textContent || "").length;
      k += "v" + n + ",";
    }
  }
  return k;
}
// THE TOWER'S VALUES HOLD THEIR WIDEST SPELLING IN CSS ("A STABLE TOWER", css/hud.css), so their words are not in
// the key (#15027 m2): the phone seed moves the whole tower, and POS 9/22 <-> 10/22, LAP 9 -> 10 and BEST "-" ->
// a time each re-fitted the HUD for a box that did not change. A spelling past the reserve (LAP 100/100) still
// grows its box, which the ResizeObserver backstop sees. Per moved piece: the held values inside it, per full fit.
const _HL_HELD = ["hud-pos", "hud-lap", "hud-time", "hud-best", "hud-delta-n"];
let _hlHeld = [];
function hlHeldRead() {
  const held = [];
  for (const id of _HL_HELD) { const n = document.getElementById?.(id); if (n) held.push(n); }
  _hlHeld = [];
  for (let i = 0; i < _hlEls.length; i++) {
    const inside = held.filter((h) => { for (let n = h; n; n = n.parentNode) if (n === _hlEls[i]) return true; return false; });
    _hlHeld.push(inside.length ? inside : null);
  }
}
// THE BODY CLASSES IN THE KEY, less the ones that move no cluster (#15027 m3). The fit itself lights hud-tyre-stack
// and hud-radio-top, so with them in the key a fit that flipped one stored a stale key and ran again next tick.
// The mirror's pair only moves the radio card and the flag (css/hud.css body.hud-mirror-on): a LOOK BACK hold
// drops and relights them, which cost two full fits. fitHud re-reads the mirror's painted bottom on that change
// instead (mirrorClear). Cached on the raw string: the regex runs once per class change, not per 10 Hz tick.
const _CN_FREE = /(?:^|\s)hud-(?:tyre-stack|radio-top|mirror-on|mirror-side)(?=\s|$)/g;
let _cnRaw = null, _cnKey = "", _cnMir = 0, _mirWas = 0;   // _cnMir: 1 hud-mirror-on, 2 hud-mirror-side
function bodyKey() {
  const cn = document.body.className || "";
  if (cn !== _cnRaw) { _cnRaw = cn; _cnKey = cn.replace(_CN_FREE, "").trim(); _cnMir = (/(?:^|\s)hud-mirror-on(?=\s|$)/.test(cn) ? 1 : 0) + (/(?:^|\s)hud-mirror-side(?=\s|$)/.test(cn) ? 2 : 0); }
  return _cnKey;
}
let _fitClearSeq = 0, _hlEls = [];   // the stamp's sequence; the data-hl list hlKey keys on (re-read per full fit)
/** Phone-only: after REL/sectors/announce land, re-fit rows and publish stamp. */
function phoneFitStampSync(scale, force) {
  if (Dom.isDesktop()) return;
  const root = document.documentElement;
  const DOCK_AIR = 12;
  if (!fitLets._hudTop) {
    fitLets._hudTop = document.querySelector(".hud-top");
    fitLets._hudBottom = document.querySelector(".hud-bottom");
  }
  pickDocks();
  let sarPx = null;   // --sar is constant for one call: read once, not per clash pass
  const bumpDock = () => {
    const boost = _boostOnRightHalf();
    if (!boost) return false;
    const br = boost.getBoundingClientRect();
    if (!(br.width && br.height)) return false;
    const probe = els.hudSectors || fitLets._hudTop || els.minimap;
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
    if (fitLets._dockR) void fitLets._dockR.offsetHeight;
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
    if (!(worst > .5)) return false;
    const curW = secR.width / z;
    secEl.style.maxWidth = Math.max(48, curW - worst / z).toFixed(1) + "px";
    void secEl.offsetHeight;
    return true;
  };
  // REL's own tick already re-fit it if its key moved; fitRows writes then reads,
  // so an unconditional call here forced a layout every phone tick (#2151).
  // fitRows never follows refit(): `refit(force) || fitRows()` ran fitRows every tick (#11844).
  // It hands back the key it checked: the stamp key below is built from the same one (#15005 R3-43).
  const rel = dep.HudRelative;
  let relKey;
  if (rel?.refit) relKey = rel.refit(force);
  else rel?.fitRows?.();
  // A steady tick (nothing that places a readout moved since the last clear verdict) skips the
  // probe: its rect reads were one forced layout per tick after this tick's writes (#2240). Any key
  // change, a forced sync, a voided stamp or the 3 s backstop probes as before.
  const sk = radioPaintedKey(root) + "|" + fitLets._fitKey + "|" + (relKey ?? rel?.fitKey?.() ?? "")
    + "|" + (els.hudSectors ? (els.hudSectors.hidden ? "h" : "v") : "-");
  if (!force && _fitStamped && !fitLets._fitPending && sk === _stampKey) {
    if (--_stampWait > 0) return;
    // The backstop is due on a tick whose fitHud already probed the same boxes and found them clear: that was the
    // probe (#15005 R2-35). A parked gap strip or a nudged AERO still probes: only the pass below can release them.
    if (_fitProbed && !(root.dataset && "gapMir" in root.dataset) && !els.aero?.style.left) { _stampWait = 30; return; }
  }
  // A clash that outlived FIT_CLASH_TRIES probes on this key: the stamp stays voided, the verdict and gapMir stand.
  if (!force && !fitLets._fitPending && sk === _stampClashKey && _stampClashRun > FIT_CLASH_TRIES && --_stampWait > 0) return;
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
  if (!clash && !fitLets._fitPending) {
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
let _fitProbed = false;   // this tick's fitHud ran the same-key clash probe and it was clear
function fitHud() {
  _fitProbed = false;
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
  const scale = UiScale.env().hud || fitLets._cssScale;
  // body.className (bodyKey: less the classes that move no cluster) is part of the key: cycling STEERING MODE re-parents the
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
  const mult = fitLets._cssMult;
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
  // The retired wait takes the whole dock away by CSS, so it is in the key too: the dock's return re-fits.
  let dockSig = "" + retiredWait();
  for (const b of dockButtons()) dockSig += +b.hidden;   // the list is cached; per tick only `.hidden`
  // The developer panel's state too: its max-height caps --hud-left-px (#15782), and it mounts and resizes on its own.
  const gm = document.getElementById("game-metrics");
  if (gm && !gm.hidden) dockSig += "." + gm.dataset.size + gm.dataset.pos + (gm.style?.width || "");
  // TIMING / COMPACT paint the tyre plate for a pit cue alone (css/hud.css): its return re-fits at once.
  if (els.tyre?.dataset?.pit && /(?:^|\s)hud-met-(?:timing|compact)(?=\s|$)/.test(bodyKey())) dockSig += ".pit";
  const head = vpW() + "x" + vpH() + "@" + scale + "+" + btnScale + "|" + gapLen + "." + secRows + "." + dockSig + (_rx.delta && !_rx.delta.hidden ? "d" : "") + "|";
  const tail = "|" + bodyKey();
  const sameKey = head + hlKey() + tail === fitLets._fitKey;
  // The mirror came or went and nothing else moved: what hangs off it and the stamp's clash probe, no fitPass.
  // A shown flag that changed width (its words) is the same re-derive; where the caps read it, the backstop's.
  if (_cnMir !== _mirWas) { _mirWas = _cnMir; _freeResized = false; if (sameKey && fitFreeNow()) rederive(); else if (sameKey) { fitLets._fitKey = ""; return fitHud(); } }
  else if (_freeResized) { _freeResized = false; if (sameKey && fitFreeNow()) rederive(); else _fitObsDirty = true; }
  // Backstop due, nothing resized: wait another 3 s, but probe once. A move with no resize (a wrap-reverse
  // BOOST crawl, a dock reflow) marks no box dirty, and the settled return alone held it ~30 s (#11675 F3).
  let probeDue = false;
  if (sameKey && fitLets._fitWait === 1 && fitBoxesSettled()) { fitLets._fitWait = 31; probeDue = true; }
  if (sameKey && --fitLets._fitWait > 0) { if (_fitObs && !_fitObsDirty && !probeDue) { _fitClashRun = 0; return; } // settled: no gBCR / getComputedStyle this backoff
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
        const ann = els.announce;
        if (ann && !manualHud(ann) && !ann.hidden && !ann.hasAttribute("data-lane-collapsed")) {
          const a = ann.getBoundingClientRect();
          if (_hudRectsHit(s, a)) clash = true;
        }
      }
    }
    if (!clash && phonePaintedClash(boost)) clash = true;
    if (!clash) { _fitClashRun = 0; _fitProbed = true; return; }
    // A clash the fit cannot resolve (REL x BRAKE when hud-relative's cap guard
    // refuses, S3 x BOOST at high HUD SIZE) re-opened the full fit, up to 8
    // passes of layout reads, on every 10 Hz tick. A few tries per key, then the
    // 3 s cadence; a changed key (below) starts over.
    if (++_fitClashRun > FIT_CLASH_TRIES) return;
    fitLets._fitWait = 0;
  }
  _hlEls = document.querySelectorAll ? document.querySelectorAll("[data-hl]") : [];
  hlHeldRead();
  const key = head + hlKey() + tail;
  // A CHANGED key (resize / hud-scale) re-fits at the next tick; the counter
  // only paces the same-key safety re-measure: 30 ticks at the ~10 Hz HUD
  // tick ≈ 3 s between forced layout reads while nothing changed.
  if (key !== fitLets._fitKey) _fitClashRun = 0;
  fitLets._fitKey = key; fitLets._fitWait = 30; _stampKey = ""; _stampWait = 0;   // a full fit ran: the next stamp tick probes (once, for a held clash)
  fitLets._fitPending = false;
  const moved = _fitObsDirty;   // a watched box resized since the last full fit: the cap pass runs
  fitWatch(); fitRebase(); _fitObsDirty = false; _fitAt = _fitNow(); _fitSkips = 0;
  // CAPS AT A CANONICAL ZOOM, LENGTHS AT THE PAINTED ONE (#2882, #2941). Font metrics
  // quantize with zoom, so caps read at the zoom on screen were path-dependent (844x390:
  // 0.95 from HUD 100, 0.94 from 200). The cap pass reads both bands at zoom 1: one cap
  // per viewport, min(scale, cap) monotonic. The paint pass re-measures under it, so
  // --hud-top-h is the painted tower (667x375: 48 px painted vs 46.4 published).
  const zWas = [root.style.getPropertyValue("--hud-z-top"), root.style.getPropertyValue("--hud-z-bot")];
  _fitCanon = null;
  const laidOut = Dom.holdInsets(() => {
    if (!canonHeld(root, key, moved)) {
      _canonMemo = null;
      if (!fitPass(true, scale, btnScale, placedSectors)) return false;
      const base = _fitObs ? canonBase(root, key) : null;
      if (base) _canonMemo = { base, boxes: canonBoxes(root), canon: _fitCanon, tight: fitLets._gapTight, drop: fitLets._gapDrop };
    }
    fitPass(false, scale, btnScale, placedSectors);
    return true;
  });
  if (!laidOut) ["--hud-z-top", "--hud-z-bot"].forEach((p, i) => (zWas[i] ? root.style.setProperty(p, zWas[i]) : root.style.removeProperty(p)));   // nothing laid out
}
let _fitCanon = null;   // the cap pass's { top, bot, topMax }, consumed by the paint pass
// THE CAP PASS RUNS ONLY WHEN SOMETHING IT READS CHANGED (#15620 H2): its zoom 1 and back is two root restyles and a
// layout of their own. The memo is the page as the last cap pass LEFT it, published band zooms included, so a hit
// starts the paint pass from the state a fresh cap pass would hand it. A new read in fitPass's cap half belongs in
// canonBase (no layout) or canonBoxes. Never held: with no ResizeObserver, after it saw a box resize, after late fonts.
let _canonMemo = null;
/** Text whose digits rolled over is the same width (tabular figures), at zoom 1 as at the painted one. */
const textShape = (el) => (el.textContent || "").replace(/\d/g, "0");
function canonBase(root, key) {
  const css = root.style.cssText;
  if (typeof css !== "string") return null;   // no inline style to compare (a bare harness): never held
  return [key, document.body.className, root.className, JSON.stringify({ ...document.body.dataset }), JSON.stringify({ ...root.dataset }),
    _gapW[0], _gapW[1], css.split(";").map((d) => d.trim()).filter((d) => d && !d.startsWith("--hud-fit-stamp")).sort().join(";")].join("|");
}
const CANON_ATTRS = ["data-hl", "data-hl-user", "data-hl-seed", "data-hl-bottom", "data-dock-custom"];
const CANON_VARS = ["--hl-x", "--hl-y", "--hl-s", "--hl-o", "--hud-clear-x", "--hud-clear-y", "--hud-clear-s"];   // layoutRect undoes these
function canonBoxes(root) {
  pickDocks();
  const { _hudTop: top, _hudBottom: bottom, _dockL: dL, _dockR: dR } = fitLets, bar = dL && dL.parentNode, gaps = els.gapA && els.gapA.parentNode;
  const kids = (d) => (d ? [...d.children] : []), out = [JSON.stringify(Dom.safeInsets(root, null))];
  const seeds = document.querySelectorAll ? document.querySelectorAll("[data-hl-bottom][data-hl-seed]") : [];
  for (const el of new Set([top, els.minimap, els.hudSectors, gaps, bottom, ...kids(bottom), ...seeds, bar, dL, dR, ...kids(dL), ...kids(dR),
    ...dockButtons(), els.btnCam, els.pausebtn, els.hudLimits, els.flag, els.announce, els.tyre])) {
    if (!el) { out.push("-"); continue; }
    const r = el.getBoundingClientRect();
    out.push([el.id, +!!el.hidden, r.left, r.top, r.width, r.height, el.offsetWidth, el.offsetHeight,
      CANON_ATTRS.map((a) => (el.hasAttribute?.(a) ? 1 : 0)).join(""), CANON_VARS.map((v) => el.style.getPropertyValue(v)).join(",")].join(","));
  }
  for (const el of [top, gaps, els.hudSectors, bottom, els.flag, els.announce, els.tyre]) if (el) out.push(textShape(el));
  for (const el of [bar, dL, dR, els.tyre]) if (el) { const cs = getComputedStyle(el); out.push(cs.columnGap + "," + cs.rowGap + "," + cs.position); }
  return out.join("|");
}
function canonHeld(root, key, moved) {
  const m = _canonMemo;
  if (!m || moved || !_fitObs || m.base !== canonBase(root, key)) return false;
  if (els.hudSectors && els.hudSectors.style) els.hudSectors.style.removeProperty("max-width");   // as both passes do first
  if (m.boxes !== canonBoxes(root)) return false;
  _fitCanon = m.canon; fitLets._gapTight = m.tight; fitLets._gapDrop = m.drop;
  return true;
}
// hud.js re-fits on these too, but the fit's own inputs can read the same before and after a face swap.
if (typeof document !== "undefined" && document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") {
  const drop = () => { _canonMemo = null; };
  document.fonts.ready.then(drop, () => {});
  if (document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", drop);
}
    // invalidateFit voids a published stamp; the next phoneFitStampSync re-publishes it.
    _settledRead = () => {   // #14061: no re-fit owed
      const pending = !!fitLets._fitPending || !fitLets._fitKey;
      return { ok: true, settled: _fitAt > 0 && !_fitDrift && !_fitSettleT && !pending, dirty: _fitObsDirty, drift: _fitDrift, settleTimer: !!_fitSettleT, pending, sinceFitMs: _fitAt ? Math.round(_fitNow() - _fitAt) : null };
    };
    return { fitHud, phoneFitStampSync, flagFlip, voidStamp: () => { _fitStamped = false; } };
  }
  /** @type {null | (() => object)} */
  let _settledRead = null;
  const fitSettled = () => (_settledRead ? _settledRead() : { ok: false, error: "no_hud", settled: false });

  return { create, gearSpeedShift, speedGapNext, panelSpot, clearGearSpeed, fitSettled };
})();
Object.freeze(HudFit);
