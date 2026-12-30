"use strict";
/* Apex 26 — UI SIZE / HUD SIZE / BUTTON SIZE sliders + RESOLUTION pin.
   UiScale.create(G). Extracted from game.js: the zoom knobs and the
   render-scale cycle. G already owned setScale / applyResMode; this file
   is the implementation. Menus.updateTrackPreview is reached through G
   (one deferred arrow added beside buildSelect).

   Must load BEFORE js/game.js (see index.html / tools/manifest.cjs). */
const UiScale = (() => {
  // The viewport reads (phone test, short side) live in js/ui/ui-shape.js (#7259).
  const shortSide = () => UiShape.shortSide();
  /** The one phone test: UiShape.phone(). */
  const phone = () => UiShape.phone();
  // Foldable hinge stamp: html[data-fold="horizontal"|"vertical"] from the viewport-segments
  // queries. The width tier html[data-layout] that sat beside it until 2026-11-07 is gone (UI
  // contract 2026-11-06 gap 20): it called an 852/844 landscape phone "tablet" and nothing in
  // css/ read it. CSS media queries own the width tiers (--layout-active in css/tokens.css).
  function syncLayout() {
    try {
      const root = document.documentElement;
      if (!root || !root.dataset || !window.matchMedia) return;
      let fold = "";
      if (window.matchMedia("(horizontal-viewport-segments: 2)").matches) fold = "horizontal";
      else if (window.matchMedia("(vertical-viewport-segments: 2)").matches) fold = "vertical";
      if (fold) root.dataset.fold = fold;
      else delete root.dataset.fold;
    } catch (_) { /* progressive; a missing API leaves the CSS media queries in charge */ }
  }
  // iPhone pairs a full-resolution pin with LOW graphics. AUTO remains adaptive
  // and caps phone rendering at MED's scale whenever the player chooses it.
  const PHONE_AUTO_CEIL = 0.75;
  const defaultResMode = () => typeof GfxQuality !== "undefined" && GfxQuality.isIPhone() ? "high" : "auto";
  // A stored LOW on a phone from before #5166 is not proof of a choice: LOW WAS the phone default
  // (2026-09-08..11-09) and a settings file saved then carried it as a value (perDevice null only from
  // 2026-10-04), so importing one pinned it; nothing ever recorded "picked". Bryce's export holds
  // resMode:"low" outside `changed`, and the 3D view stayed at LOW after #5193 (#5198). Run ONCE per
  // device (resSchema): a phone's stored LOW goes back to the default; a desktop's never was a default,
  // so it stays. A LOW picked after this runs is kept. Decision record: PR for #5198 part 3.
  const RES_SCHEMA = 2;
  function migrateResMode(store, coarse) {
    if (store.get("resSchema", 1) >= RES_SCHEMA) return false;
    const reset = !!coarse && store.get("resMode", defaultResMode()) === "low";
    if (reset) store.set("resMode", undefined);   // undefined REMOVES the key; null would store "null" and read as AUTO
    store.set("resSchema", RES_SCHEMA);
    if (reset) Log.info("ui", "resMode: implicit phone LOW -> default " + defaultResMode());
    return reset;
  }
  // HudEnv (#7924 m3; #7401 P4, P5; #7344 item 4): the ONE reader of the three size variables on <html>.
  // env() is what <html>'s INLINE style holds (the wishes applyScale writes; 0 = unset); env(true) is what the
  // cascade resolves (the css/tokens.css media default when unset; 0 without a CSSOM). Never writes. The snapshot is
  // frozen and `rev` moves only when a value changes, so a no-op read hands back the same object.
  // The pairs come from the settings schema's `hud` tag (#7924 m5; SettingsDefaults, boot), read at the first env():
  // {ui, hud, btn} -> css var.
  let ENV_VARS = null;
  const envVars = () => ENV_VARS || (ENV_VARS = Object.freeze(Object.fromEntries(SettingsDefaults.tagged("hud").map((k) => {
    const t = SettingsDefaults.tag(k, "hud"); return [t.env, t.css]; }))));
  const envLast = { inline: null, css: null };
  let envRev = 0;
  function env(computed) {
    const kind = computed ? "css" : "inline", prev = envLast[kind];
    let src = null;
    try { const root = document.documentElement; src = computed ? getComputedStyle(root) : root.style; } catch (_) { /* no DOM / CSSOM */ }
    const vars = envVars(), o = {};
    for (const k in vars) { const v = src && src.getPropertyValue ? parseFloat(src.getPropertyValue(vars[k])) : NaN; o[k] = v > 0 ? v : 0; }
    if (prev && Object.keys(vars).every((k) => prev[k] === o[k])) return prev;
    return (envLast[kind] = Object.freeze({ ...o, css: !!computed, rev: ++envRev }));
  }
  /** The menus' resolved zoom (#7344 item 4): --ui-scale as the cascade paints it, 1 when unknown. */
  const current = () => env(true).ui || 1;
  function create(G) {
    Log.info("ui", "UiScale.create");
    const { $, els, store } = G;
    let arrangeDraft = null;
    const readScale = key => arrangeDraft?.has(key) ? arrangeDraft.get(key) : store.get(key, null);
    const writeScale = (key, value) => arrangeDraft ? arrangeDraft.set(key, value) : store.set(key, value);
    const arrangeScale = {
      get: readScale, set: writeScale,
      begin() { arrangeDraft = new Map(); if (sheetScreen) refreshFit(); },   // the dock editor reads BUTTON SIZE's row with SETTINGS closed
      finish(accept) {
        const values = arrangeDraft;
        arrangeDraft = null;
        if (accept && values) for (const [key, value] of values) {
          if (!Object.is(value, store.get(key, null))) store.set(key, value);
        }
        refreshFit();
      },
    };

    // The menus, readouts and touch controls each own a CSS zoom variable.
    // Write overrides to documentElement, where tokens.css computes dependent
    // properties. An unset preference follows the media queries at first paint.
    const SCALE_MIN = 40;
    const SCALE_MAX = 200;
    // BUTTON SIZE alone goes on to 300 %: at 200 % the dock was still small in the hand on a
    // tall landscape phone, and fitHud's --hud-z-dock cap already stops
    // the columns at whatever the screen has room for — the slider is a wish, the cap the fit.
    const BTN_MAX = 300;
    const maxFor = (k) => (k === "hudBtnScale" ? BTN_MAX : SCALE_MAX);
    // HUD SIZE has a TEXT floor: at 40 % the readouts painted ~5-6 px glyphs.
    // 70 keeps the smallest HUD ink legible; a stored value under it (an older
    // build's range) clamps up on boot through scalePct like any other.
    const HUD_MIN = 70;
    const minFor = (k) => (k === "hudScale" ? HUD_MIN : SCALE_MIN);
    const SCALE_STEP = 0.25;
    // Physical defaults mirror css/tokens.css. The controls display each default as 100%.
    const BTN_DEFAULT = 1.25;
    const PHONE_BTN_DEFAULT = 143.25;
    const PHONE_UI_DEFAULT = 70;
    const coarseUi = UiShape.coarsePointer;
    const phoneUi = UiShape.phone;
    const roomyDesktop = UiShape.media("(pointer: fine) and (min-width: 1600px) and (min-height: 900px)");
    const scaleSnap = (v, k) => {
      const n = Math.max(minFor(k), Math.min(maxFor(k), +v));
      return Math.round(n / SCALE_STEP) * SCALE_STEP;
    };
    // Fire TV (#10261): the ten-foot UI SIZE has no CSS first-paint twin, so scale.js paints it even while unset.
    const tvUi = () => typeof InputBindings !== "undefined" && !!InputBindings.tv?.on;
    // Button size is an independent preference, including when unset.
    function scaleDefaultFor(k) {
      if (k === "hudBtnScale") {
        if (phoneUi()) return PHONE_BTN_DEFAULT;
        return coarseUi() ? 100 * BTN_DEFAULT : 100;
      }
      if (k === "uiScale") {
        if (tvUi()) return InputBindings.tv.uiScale(window.innerHeight);   // Fire TV ten-foot size (#10261)
        if (coarseUi()) return phoneUi() ? PHONE_UI_DEFAULT : 109;
        return roomyDesktop?.matches ? 115 : 100;
      }
      return 100;
    }
    const scalePct = (k) => {
      const v = readScale(k);
      return typeof v === "number" ? scaleSnap(v, k) : scaleDefaultFor(k);
    };
    // UI SIZE: full top (the row names this sheet's zoom); a phone stops at 50 % (#5452; 70 under #5235).
    const uiSheet = () => $("pm-uiscale")?.closest?.(".sheet") || null;
    const sheetCap = () => { const sh = uiSheet(); return (sh?.getClientRects?.().length && parseFloat(getComputedStyle(sh).zoom)) || 0; };
    // A HUD fit writes <html>'s style, and every such write comes back through refreshFit. With SETTINGS closed (and no
    // ARRANGE draft reading the rows) it repaints only the root variables; the rows wait for the sheet to open (#15641).
    const sheetScreen = typeof MutationObserver === "function" ? uiSheet()?.closest?.("dialog, .screen") : null;
    const rowsHidden = () => !!sheetScreen?.hidden && !arrangeDraft;
    let rowsStale = false;
    const fitCaps = () => (document.body?.classList?.contains("in-race") ? parseCaps(document.documentElement.style.getPropertyValue("--hud-cap")) : null);
    const cssWas = {};   // prop -> last value written here
    // A moved HUD SIZE range only narrows until the window, BUTTON SIZE or race changes (#5256 D: a mid-reflow read).
    let held = null;
    const hudKey = () => [window.innerWidth, window.innerHeight, scalePct("hudBtnScale"), !!fitCaps()] + "";
    const sz = (key, hi) => sizeRow(key, scalePct(key), { min: minFor(key), max: hi, step: SCALE_STEP }, fitCaps(), key === "uiScale" ? sheetCap() : 0, phoneUi(), scaleDefaultFor(key));
    const rowFor = (key) => {
      const r = sz(key, maxFor(key));
      if (key !== "hudScale" || !held || held.key !== hudKey()) return key === "hudScale" ? (held = null, r) : r;
      return r.max > held.max ? sz(key, held.max) : (held.max = r.max, r);
    };
    // Moving one slider pins the OTHER's wish to what it paints: freed room never grows it.
    const isSet = (key) => typeof readScale(key) === "number";
    const pinPainted = (key) => { const r = rowFor(key); if (isSet(key) && r.value < scalePct(key)) writeScale(key, r.value); };
    const fromSlider = (key, v) => { const r = rowFor(key); return Math.max(r.min, Math.min(r.max, scaleSnap(+v || scaleDefaultFor(key), key))); };
    let uiRowAgain = 0;
    const applyUiRow = () => applyScale("uiScale", "--ui-scale", "pm-uiscale");
    function applyScale(key, prop, inputId, rootOnly = false) {
      const set = isSet(key);
      // The property is always CLAMPED and step-snapped: an out-of-range value can reach storage from an older build
      // or a direct edit, and this runs on every boot. THE SLIDER IS WHAT PAINTS (#5206): its range is what this
      // window can paint, and the stored wish stays until the player moves it.
      let r = rowFor(key);
      // --hud-scale keeps the stored wish: a widget placed in ARRANGE paints it raw and must not follow the cap.
      const root = document.documentElement, want = set || (key === "uiScale" && tvUi()) ? String((key === "hudScale" ? scalePct(key) : r.value) / 100) : "";
      const wrote = cssWas[prop] !== want;
      if (wrote) { cssWas[prop] = want; if (want) root.style.setProperty(prop, want); else root.style.removeProperty(prop); }
      if (key === "uiScale") r = rowFor(key);
      // The sheet's computed zoom can lag the --ui-scale write by more than a frame (sheet-shape.js roomOwn; CI runs
      // 42753025608 / 42790487904 kept "100% · this menu 70%"): read the row again on the next three frames and at
      // 250 ms, 1 s and 3 s after the LAST write. An unchanged row writes nothing.
      if (key === "uiScale" && wrote && typeof requestAnimationFrame === "function" && typeof setTimeout === "function") {
        const g = ++uiRowAgain, again = () => { if (g === uiRowAgain) applyUiRow(); };
        requestAnimationFrame(() => { again(); requestAnimationFrame(() => { again(); requestAnimationFrame(again); }); });
        for (const ms of [250, 1000, 3000]) setTimeout(again, ms);
      }
      if (rootOnly) return;
      const input = $(inputId);
      if (input) {
        input.min = String(r.min); input.max = String(r.max); input.value = String(r.value);
        if (input.ariaValueText !== r.label) input.ariaValueText = r.label;
      }
      const out = $(`${inputId}-v`); if (out && out.textContent !== r.label) out.textContent = r.label;
      // MINE OR INHERITED? A set value shows an override bar, a bolder label and an in-context revert on THAT control
      // (no global Reset beside it: it discards work), as Unity, VS Code and Google Workspace settings do.
      const row = input && input.closest && input.closest(".tune-row, .pm-group");
      if (row) row.classList.toggle("tune-over", set);
      const rev = $(`${inputId}-r`); if (rev) rev.hidden = !set;
    }
    let uiScalePreviewRaf = 0;
    function applyUiScale()  {
      applyScale("uiScale",  "--ui-scale",  "pm-uiscale");
      if (uiScalePreviewRaf) return; // coalesce slider input; hidden select refreshes on open
      uiScalePreviewRaf = requestAnimationFrame(() => {
        uiScalePreviewRaf = 0;
        try { if (els.select && !els.select.hidden) G.updateTrackPreview(); } catch { /* menus not ready */ }
      });
    }
    // The gear row's remembered size (#5256 D): a BUTTON SIZE move takes it while HUD SIZE holds that row under its
    // number, so freed room never grows it; it lapses once HUD SIZE changes by any route. fitHud reads --hud-bot-keep.
    function applyHudScale(rootOnly) {
      applyScale("hudScale", "--hud-scale", "pm-hudscale", rootOnly);
      const k = readScale("hudBotKeep"), h = scalePct("hudScale"), z = k && k.hud === h && k.bot > 0 && isSet("hudScale") ? String(Math.min(h, k.bot) / 100) : "";   // #11304
      if (cssWas.keep !== z) { cssWas.keep = z; const r = document.documentElement; if (z) r.style.setProperty("--hud-bot-keep", z); else r.style.removeProperty("--hud-bot-keep"); }
    }
    // The touch dock keeps its own fixed default and explicit override.
    function applyBtnScale(rootOnly) { applyScale("hudBtnScale", "--hud-btn-scale", "pm-btnscale", rootOnly); }
    // fitHud publishes --hud-cap on its own schedule: both race rows follow <html>'s inline style.
    function refreshFit() { rowsStale = rowsHidden(); applyHudScale(rowsStale); applyBtnScale(rowsStale); }
    // BUTTON OPACITY has its OWN clamp, not applyScale's size bounds (wrong for a 0-100 % control).
    const OPACITY_MIN = 20, OPACITY_MAX = 100;   // floor: a dock you cannot see is a dock you cannot aim at
    const opacityIn = (n) => Math.max(OPACITY_MIN, Math.min(OPACITY_MAX, Math.round(isFinite(n) ? n : 100)));
    const opacityPct = (key) => { const v = store.get(key, null); return opacityIn(typeof v === "number" ? v : 100); };
    // Both 20-100 % sliders share this body; the ids stay string literals at
    // each call site so tools/check/shell-ids.mjs can still see every read.
    function paintOpacity(key, prop, input, out, rev) {
      const over = typeof store.get(key, null) === "number", pct = opacityPct(key);
      if (over) document.documentElement.style.setProperty(prop, pct / 100);
      else document.documentElement.style.removeProperty(prop);
      if (input) input.value = String(pct);
      if (out) out.textContent = pct + "%";
      const row = input && input.closest && input.closest(".tune-row, .pm-group");
      if (row) row.classList.toggle("tune-over", over);
      if (rev) rev.hidden = !over;
    }
    function applyBtnOpacity() {
      paintOpacity("hudBtnOpacity", "--hud-btn-opacity", $("pm-btnopacity"), $("pm-btnopacity-v"), $("pm-btnopacity-r"));
    }
    // PANEL OPACITY: the dark plates behind the race readouts (.hud-box, the
    // gaps chip, gearbox, tach, minimap, sectors, limits, #announce). Written as
    // --hud-panel-a; css/tokens.css folds it into --hud-panel-a-eff, which HIGH
    // CONTRAST pins at 1 so its solid plates win whatever this slider says.
    function applyPanelOpacity() {
      paintOpacity("hudPanelOpacity", "--hud-panel-a", $("pm-panelopacity"), $("pm-panelopacity-v"), $("pm-panelopacity-r"));
    }
    for (const [el, rev, key, apply] of [[$("pm-btnopacity"), $("pm-btnopacity-r"), "hudBtnOpacity", applyBtnOpacity],
      [$("pm-panelopacity"), $("pm-panelopacity-r"), "hudPanelOpacity", applyPanelOpacity]]) {
      // 100 % is the default: stored as null, so it is no override and the export skips it (#14143 H12).
      if (typeof store.get(key, null) === "number" && opacityPct(key) === OPACITY_MAX) store.set(key, null);
      if (el) el.oninput = (e) => { store.set(key, opacityIn(+e.target.value) % OPACITY_MAX || null); apply(); };
      if (rev) rev.onclick = () => { store.set(key, null); apply(); };
    }
    const uiEl = $("pm-uiscale");
    // UI SIZE zooms the sheet that holds its own slider: applying on every `input` re-zoomed it under the thumb (#5256).
    // The number follows the drag; the zoom lands on release (`change`, which a key step also fires).
    if (uiEl) {
      uiEl.oninput = (e) => {
        const label = relativePercent(fromSlider("uiScale", e.target.value), scaleDefaultFor("uiScale"));
        uiEl.ariaValueText = label;
        const out = $("pm-uiscale-v"); if (out) out.textContent = label;
      };
      uiEl.onchange = (e) => { store.set("uiScale", fromSlider("uiScale", e.target.value)); applyUiScale(); };
    }
    const hudEl = $("pm-hudscale");
    // A size drag writes up to three keys: one store.batch per input, applied after its notifies (#7924 m4).
    if (hudEl) hudEl.oninput = (e) => {
      store.batch(() => {
        pinPainted("hudBtnScale");
        if (!held || held.key !== hudKey()) held = { key: hudKey(), max: Infinity };
        store.set("hudBotKeep", null);
        store.set("hudScale", fromSlider("hudScale", e.target.value));
      });
      refreshFit();
    };
    applyBtnOpacity();
    applyPanelOpacity();
    const btnEl = $("pm-btnscale");
    if (btnEl) btnEl.oninput = (e) => {
      const resize = () => {
        const h = rowFor("hudScale"), c = fitCaps(), k = readScale("hudBotKeep"), b = c ? Math.min(h.value, Math.ceil(c.bot * 100 - 1e-6)) : h.value;
        if (!(k && k.hud === h.value) && isSet("hudScale")) SettingRow.saveDelta(arrangeScale, "hudBotKeep", { hud: h.value, bot: b }, !(b < h.value - 0.5));
        pinPainted("hudScale");
        writeScale("hudBtnScale", fromSlider("hudBtnScale", e.target.value));
      };
      if (arrangeDraft) resize(); else store.batch(resize);
      refreshFit();
    };
    // Revert restores this axis's independent default.
    const revert = (key, apply, slider) => (e) => {
      e.preventDefault(); e.stopPropagation();   // the button sits inside a <label>
      const restoreFocus = slider && e.currentTarget && e.currentTarget === document.activeElement;
      store.set(key, null);
      apply();
      if (restoreFocus) slider.focus({ preventScroll: true });
    };
    const uiRev = $("pm-uiscale-r"); if (uiRev) uiRev.onclick = revert("uiScale", applyUiScale, $("pm-uiscale"));
    const hudRev = $("pm-hudscale-r"); if (hudRev) hudRev.onclick = revert("hudScale", applyHudScale);
    const btnRev = $("pm-btnscale-r"); if (btnRev) btnRev.onclick = revert("hudBtnScale", applyBtnScale);

    if (phoneUi() && typeof store.get("uiScale", null) === "number" && store.get("uiScale", null) < UI_PHONE_MIN) store.set("uiScale", UI_PHONE_MIN);
    applyUiScale();
    applyHudScale();
    applyBtnScale();
    roomyDesktop?.addEventListener?.("change", applyUiRow);
    const refreshTouchScale = () => { applyUiRow(); applyBtnScale(); };
    UiShape.media("(pointer: coarse)")?.addEventListener?.("change", refreshTouchScale);
    UiShape.media("(pointer: coarse) and (max-height: 500px), (pointer: coarse) and (max-width: 500px)")?.addEventListener?.("change", refreshTouchScale);
    syncLayout();
    // Resize events fire per frame during a drag/rotation: coalesce syncLayout to one run per animation frame.
    let layoutRaf = 0;
    const syncLayoutSoon = () => {
      if (layoutRaf) return;
      if (typeof requestAnimationFrame !== "function") { syncLayout(); return; }
      layoutRaf = requestAnimationFrame(() => { layoutRaf = 0; syncLayout(); });
    };
    if (typeof window !== "undefined" && window.addEventListener) {
      window.addEventListener("resize", syncLayoutSoon, { passive: true });
      if (window.visualViewport && window.visualViewport.addEventListener)
        window.visualViewport.addEventListener("resize", syncLayoutSoon, { passive: true });
    }
    if (typeof MutationObserver === "function" && document.documentElement) {
      let fitRaf = 0;
      new MutationObserver(() => {
        if (fitRaf || typeof requestAnimationFrame !== "function") return;
        fitRaf = requestAnimationFrame(() => { fitRaf = 0; refreshFit(); });
      }).observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    }
    if (sheetScreen) new MutationObserver(() => { if (rowsStale && !rowsHidden()) refreshFit(); })
      .observe(sheetScreen, { attributes: true, attributeFilter: ["hidden"] });
    if (typeof MutationObserver === "function" && uiSheet()) {
      const mo = new MutationObserver(applyUiRow);
      mo.observe(uiSheet(), { attributes: true });
      if (document.body) mo.observe(document.body, { attributes: true, attributeFilter: ["data-density"] });   // the compact zoom rule keys on it
    }
    function setScale(key, prop, v) {
      if (v !== undefined) {
        if (v === null) store.set(key, null);
        else store.set(key, scaleSnap(+v || scaleDefaultFor(key), key));
        if (key === "uiScale") applyUiScale();
        else if (key === "hudBtnScale") applyBtnScale();
        else applyHudScale();
      }
      return { pct: scalePct(key), stored: store.get(key, null), min: minFor(key), max: maxFor(key), step: SCALE_STEP };
    }

    const RES_MODES = [
      { id: "auto", label: "AUTO" },
      { id: "low",  label: "LOW",  v: 0.5  },
      { id: "med",  label: "MED",  v: 0.75 },
      { id: "high", label: "HIGH", v: 1.0  },
      // MAX (#5222): HIGH + device DPR (≤3); opt-in. PerfGov sheds it first (GOVERNOR-RATIONALE §gov-39).
      { id: "max",  label: "MAX",  v: 1.0, dpr: 3 },
    ];
    // Devices ship at AUTO, iPhone at HIGH (defaultResMode); a phone's AUTO is capped at MED's 0.75 buffer
    // (PHONE_AUTO_CEIL, above). "Phone" is the question Input.touchControlsNeeded()
    // asks, asked directly (coarseUi, above) so this module keeps no dependency
    // on the input stack.
    // GRAPHICS TV (#10770): DPR 1 where the renderer can cap it (TLX capDpr), and AUTO's ceiling from the TV pixel
    // budget. GLX has no capDpr, so its budget counts the DPR it keeps. null off the TV tier: nothing changes.
    function tvRes(gfx) {
      try { if (!tvUi() || !GfxQuality.tvTier()) return null; } catch (_) { return null; }   // a harness with no GfxQuality
      const capped = typeof gfx.capDpr === "function";
      if (capped) gfx.capDpr(1);
      const dpr = capped ? 1 : Math.min(+window.devicePixelRatio || 1, gfx.isMobile ? 1.5 : 2);
      return InputBindings.tv.render(window.innerWidth * dpr, window.innerHeight * dpr);
    }
    migrateResMode(store, coarseUi());
    let resMode = store.get("resMode", defaultResMode());
    function applyResMode() {
      const m = RES_MODES.find((r) => r.id === resMode) || RES_MODES[0];
      SettingRow.paint($("pm-res"), m.id);
      const gfx = G.gfx;
      // A phone hands TLX the scale with the boost, so both land in one resize (#15259; GLX ignores it). Desktop and
      // TV keep two steps: supersampling's ceiling reads the new present size, and the TV caps its DPR in between.
      const cap = coarseUi() ? PHONE_AUTO_CEIL : 1;
      gfx.setDprBoost?.(m.dpr || 0, gfx.isMobile && !tvUi() ? m.v ?? Math.min(gfx.getRenderScale(), cap) : null);
      PerfGov.setDprBoostWant?.(m.dpr || 0);
      const tv = tvRes(gfx);
      if (m.v != null) { PerfGov.setAutoRes(false); gfx.setRenderScale?.(m.v); return; }
      // AUTO: the governor takes over from wherever the scale sits now, under the device's ceiling.
      // A scale above a phone's ceiling (the boot's 1.0, or a HIGH pin just left) comes down to it.
      const ceil = tv ? tv.ceil : cap;
      PerfGov.setResCeil?.(ceil);
      if (ceil < 1 && gfx.setRenderScale && (!gfx.getRenderScale || gfx.getRenderScale() > ceil)) gfx.setRenderScale(ceil);
      PerfGov.setAutoRes(true);
    }
    SettingRow.wire("pm-res", { values: RES_MODES.map((r) => [r.id, r.label]), read: () => resMode, write: (v) => {
      resMode = (RES_MODES.find((r) => r.id === v) || RES_MODES[0]).id;
      store.set("resMode", resMode);
      applyResMode();
      if (G.soundOn) GameAudio.uiSelect();
    } });
    applyResMode();

    // UPSCALE — SGSR1 spatial reconstruct when RESOLUTION is below full
    // (docs/research/UPSCALING-2026-09.md §6–7). Same raw key GLX already
    // reads (apex26.spatialUpscale "1"/"0"); OFF by default. No effect at
    // scale≈1; HUD stays DOM-crisp either way.
    function upscaleOn() {
      const gfx = G.gfx;
      if (gfx && typeof gfx.getSpatialUpscale === "function") return !!gfx.getSpatialUpscale();
      try { return store.raw("spatialUpscale") === "1"; } catch (_) { return false; }
    }
    function applyUpscale(on) {
      const gfx = G.gfx;
      store.rawSet("spatialUpscale", on ? "1" : "0");
      if (gfx && typeof gfx.setSpatialUpscale === "function") gfx.setSpatialUpscale(!!on);
    }
    // OCCLUSION CULLING — hardware depth queries skip scenery chunks that
    // contribute no pixel (js/render/glx/chunked.js). Same raw key GLX reads at
    // boot (apex26.occlusionCull "1"/"0"); OFF by default, because the saving
    // is measured but the pass is young and a wrong answer is a hole in the
    // world rather than a slow frame.
    //
    // GLX ONLY, and the row HIDES rather than greys where it cannot work: WGX
    // and TLX answer supported:false by design (they declare the member so a
    // descriptor-copied backend cannot fall through to GLX's own function), and
    // a settings row that a player can move while nothing happens is a worse
    // bug than an absent one. `supported` is null before the program has been
    // built, which is not "no" — that case shows the row.
    function occlusionSupported() {
      const gfx = G.gfx;
      if (!gfx || typeof gfx.occlusionStats !== "function") return false;
      try { return gfx.occlusionStats().supported !== false; } catch (_) { return false; }
    }
    function occlusionOn() {
      const gfx = G.gfx;
      if (gfx && typeof gfx.occlusionStats === "function") {
        try { return !!gfx.occlusionStats().on; } catch (_) { /* fall through to the key */ }
      }
      try { return store.raw("occlusionCull") === "1"; } catch (_) { return false; }
    }
    function applyOcclusion(on) {
      const gfx = G.gfx;
      try { store.rawSet("occlusionCull", on ? "1" : "0"); } catch (_) { /* blocked storage */ }
      if (gfx && typeof gfx.occlusionCull === "function") gfx.occlusionCull(!!on);
      const row = $("pm-occlusion"), note = $("pm-occlusion-note");
      const show = occlusionSupported();
      if (row) row.hidden = !show;
      if (note) note.hidden = !show;
    }
    SettingRow.wire("pm-occlusion", {
      values: SettingRow.labels(["off", "on"]),
      read: () => (occlusionOn() ? "on" : "off"),
      write: (v) => {
        applyOcclusion(v === "on");
        if (G.soundOn) GameAudio.uiSelect();
      },
    });
    applyOcclusion(occlusionOn());

    SettingRow.wire("pm-upscale", {
      values: SettingRow.labels(["off", "on"]),
      read: () => (upscaleOn() ? "on" : "off"),
      write: (v) => {
        applyUpscale(v === "on");
        if (G.soundOn) GameAudio.uiSelect();
      },
    });

    return { setScale, applyResMode, applyUiScale, applyHudScale, applyBtnScale, applyBtnOpacity, applyPanelOpacity, applyUpscale, upscaleOn, arrangeScale,
             applyOcclusion, occlusionOn, occlusionSupported };
  }
  /** fitHud's --hud-cap ("top bot pedals steer steerKeep btnFloor" zooms; 9 = no limit) -> object or null. */
  function parseCaps(str) {
    const a = String(str || "").trim().split(/\s+/).map(Number);
    if (a.length < 6 || a.some((n) => !(n > 0))) return null;
    return { top: a[0], bot: a[1], dock: a[2], steer: a[3], keep: a[4], floor: a[5] };
  }
  // Keep the range on the storage grid so keyboard steps and legacy endpoints stay exact.
  const relativePercent = (physical, base) => Math.round(physical * 100 / base) + "%";
  /** One size slider's row on THIS window: { min, max, value, label }; the range and value are what paints.
   *  `caps` = parseCaps() in a race, `sheetCap` = the settings sheet's zoom (0 = hidden), `phone` = UI SIZE min 50 (`UI_PHONE_MIN`). */
  function sizeRow(key, wish, lim, caps, sheetCap, phone, base = 100) {
    const st = lim.step || 0.25, down = (p) => Math.floor(p / st + 1e-6) * st, up = (p) => Math.ceil(p / st - 1e-6) * st;
    let min = lim.min, max = lim.max, part = "";
    if (key === "uiScale" && phone) min = Math.max(min, UI_PHONE_MIN);
    const txt = (p) => relativePercent(p, base);
    // Bands paint min(slider, cap), the cap ceiled to 1 % (hud.js set()).
    const band = (z) => (z < 9 ? Math.ceil(z * 100 - 1e-6) : Infinity);
    if (key === "hudScale" && caps) max = Math.max(min, Math.min(max, Math.max(band(caps.top), band(caps.bot))));
    if (key === "hudBtnScale" && caps && caps.dock < 9) {
      min = Math.max(min, up(caps.floor * 100));
      max = Math.max(min, Math.min(max, down(Math.max(caps.dock, caps.keep, Math.min(wish / 100, caps.steer)) * 100)));
    }
    const value = Math.max(min, Math.min(max, wish));
    if (key === "hudScale" && caps) {
      const t = Math.min(value, band(caps.top)), b = Math.min(value, band(caps.bot));
      if (t < value - 0.5) part = ` · top row ${txt(t)}`; else if (b < value - 0.5) part = ` · bottom row ${txt(b)}`;
    }
    if (key === "hudBtnScale" && caps && caps.dock < 9) {
      const ped = Math.round(Math.max(caps.floor, Math.min(value / 100, caps.dock)) * 100);
      if (ped < value - 0.5) part = ` · pedals ${txt(ped)}`;
    }
    if (key === "uiScale" && sheetCap > 0 && sheetCap * 100 < value - 0.5) part = ` · this menu ${txt(sheetCap * 100)}`;
    return { min, max, value, label: txt(value) + part + (max < lim.max && value >= max ? " · max" : "") };
  }
  // A phone's UI SIZE FLOOR (#5452, Bryce 2026-11-11: "Down to 50 %"; it was 70 under #5235, which left the slider
  // stuck at its left end). A stored value under it is raised to it on load; one above it (his 61) is kept.
  const UI_PHONE_MIN = 50;
  return { create, phone, shortSide, defaultResMode, sizeRow, parseCaps, env, current, envVars };
})();
