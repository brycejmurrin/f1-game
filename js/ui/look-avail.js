/* Apex 26 — LookAvail: the APPEARANCE folds' settings-only half of
   js/ui/screen-looks.js — the peek stand-ins and the availability lines.

   WHY A SEPARATE FILE. Both only run while SETTINGS › APPEARANCE is open
   (a fold's rows, a peek from a fold), yet screen-looks.js is eager: it stamps
   data-look-* at eval. Carrying them in it put the boot shell over its byte
   budget (tests/unit/boot-load-budget.test.mjs) once #4260 landed, so they
   load in LAZY_UI_PRESETS with the LAYOUT PRESET row, on the first APPEARANCE
   enter (js/ui/settings-tabs.js), which then repaints every availability line
   (ScreenLooks.refreshAvail(true)). Until it loads, a peek shows the real
   screen (empty or not) and the lines stay hidden; nothing else changes.
*/
const LookAvail = (function () {
  "use strict";
  const doc = typeof document !== "undefined" ? document : null;
  const root = doc ? doc.documentElement : null;
  const byId = (id) => (doc ? doc.getElementById(id) : null);

  // ── stand-ins: what an EMPTY screen shows while it is peeked ───────────
  function mk(tag, cls, text) {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function standInto(host, nodes) {
    const made = [];
    for (const n of nodes) {
      n.setAttribute("aria-hidden", "true");
      n.setAttribute("data-look-standin", "");
      host.appendChild(n);
      made.push(n);
    }
    return () => { for (const n of made) if (n.parentNode) n.parentNode.removeChild(n); };
  }
  const isEmpty = (el) => !el || !el.children || el.children.length === 0;
  const SAMPLE_ROWS = ["VERSTAPPEN", "NORRIS", "LECLERC", "PIASTRI", "HAMILTON", "RUSSELL", "SAINZ", "ALONSO", "GASLY", "ALBON"];
  function sampleRows(n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(mk("div", "res-row", `P${i + 1}  ${SAMPLE_ROWS[i % SAMPLE_ROWS.length]}`));
    return out;
  }

  function datahubStandIn(el) {
    if (!el || el.querySelector(".dh-card")) return null;
    const added = !el.classList.contains("dh-overlay");
    if (added) el.classList.add("dh-overlay");
    const card = mk("div", "dh-card");
    const head = mk("div", "sheet-head");
    head.appendChild(mk("h2", "", "F1 DATA HUB"));
    const tabs = mk("div", "dh-tabs");
    ["SCHEDULE", "STANDINGS", "LAST RACE", "LIVE"].forEach((t, i) => tabs.appendChild(mk("span", "dh-tab" + (i === 1 ? " active" : ""), t)));
    const body = mk("div", "dh-content");
    SAMPLE_ROWS.slice(0, 8).forEach((n, i) => body.appendChild(mk("div", "dh-row", `${i + 1}  ${n}`)));
    card.append(head, tabs, body);
    const undo = standInto(el, [card]);
    return () => { undo(); if (added) el.classList.remove("dh-overlay"); };
  }
  function selectStandIn() {
    const strip = byId("sel-tracks");
    if (!strip || !isEmpty(strip)) return null;
    const list = (typeof Tracks !== "undefined" && Tracks.LIST) || [];
    const tiles = [];
    for (let i = 0; i < Math.max(6, Math.min(list.length, 12)); i++) {
      const t = list[i] || {};
      const tile = mk("span", "track-row");
      tile.appendChild(mk("span", "track-row-meta", String(i + 1)));
      tile.appendChild(mk("span", "track-row-name", String(t.name || t.id || "CIRCUIT").toUpperCase()));
      tiles.push(tile);
    }
    return standInto(strip, tiles);
  }
  function careerStandIn() {
    const l = byId("cr-left"), r = byId("cr-right");
    const undo = [];
    if (l && isEmpty(l)) undo.push(standInto(l, [1, 2, 3].map((n) => mk("div", "cr-slot", `SLOT ${n}`))));
    if (r && isEmpty(r)) undo.push(standInto(r, sampleRows(8)));
    return undo.length ? () => undo.forEach((f) => f()) : null;
  }
  function garageStandIn() {
    const tabs = byId("cs-tabs"), opts = byId("cs-options");
    const undo = [];
    if (tabs && isEmpty(tabs))
      undo.push(standInto(tabs, ["ENGINE", "AERO", "CHASSIS", "BRAKES", "TYRES", "LIVERY"].map((t, i) => mk("span", "cs-tab" + (i ? "" : " active"), t))));
    if (opts && isEmpty(opts))
      undo.push(standInto(opts, ["STANDARD", "UPGRADED", "WORKS"].map((t) => mk("span", "cs-opt", t))));
    return undo.length ? () => undo.forEach((f) => f()) : null;
  }
  function designerStandIn() {
    const dlg = byId("trackdesigner");
    if (!dlg || dlg.querySelector(".td-body")) return null;   // a built designer is its own preview
    const head = mk("div", "sheet-head"); head.appendChild(mk("h2", "", "TRACK DESIGNER"));
    const stage = mk("div", "td-stage"); stage.appendChild(mk("div", "td-hint", "MAP"));
    const rail = mk("div", "td-rail");
    for (const t of ["1 DRAW", "2 EDIT", "3 ELEVATION", "4 SCENERY", "5 TEST"]) rail.appendChild(mk("span", "sel-chip", t));
    const body = mk("div", "td-body"); body.append(stage, rail);
    return standInto(dlg, [head, body]);
  }
  function popupsStandIn() {
    const body = byId("standings-body");
    return body && isEmpty(body) ? standInto(body, sampleRows(10)) : null;
  }

  // ── availability: values that change nothing on THIS screen size ─────────
  /* MEASURED (the look-diff CLI, G4 of the UI layout program, 844x390 touch, 2026-10-30): 41 of 127
     values painted nothing there. Some are no-ops on that device class (a sheet
     already as wide as the screen cannot widen; a short sheet is already
     tight), some depend on another knob (CAREER's LEFT COLUMN only exists in
     the split layout). Those values stay selectable in the store — a saved
     look must keep loading — but the fold marks them unavailable with a
     reason. EVERY CHECK LIVES HERE, pure over (look, env), so one unit test
     pins them. FIT mirrors the shipped CSS numbers each check reads:
       cap        the sheet's --sheet-w (card width at WIDTH 100 %) on a phone;
                  capOf(id, env) answers for the window's own tier
       compactAt  the sheet's --compact-at (js/ui/sheet-shape.js density)
       pairAt     CAREER's --pair-at (two columns once the sheet is that wide)
       twoColAt   RACE SETTINGS' @container sheet (min-width: 500px) */
  const FIT = Object.freeze({
    datahub: Object.freeze({ cap: 760 }),                                   // css/data.css .dh-card
    select: Object.freeze({ cap: 1020, compactAt: 480 }),                   // css/select.css #sel-inner
    race: Object.freeze({ cap: 760, compactAt: 480, twoColAt: 500 }),       // css/race-setup.css
    career: Object.freeze({ cap: 1020, compactAt: 480, pairAt: 620 }),      // css/career.css #cr-inner
    garage: Object.freeze({ compactAt: 480 }),                              // css/carsetup.css #cs-inner
    popups: Object.freeze({ cap: 760, compactAt: 380 }),                    // css/dialogs.css #standings; @property default
  });
  /* The desktop tiers of `cap` (#14954): [min raw viewport width, cap, the rule's own gutter].
     select: css/select.css #sel-inner; popups: css/dialogs.css #results/#standings;
     the caps are --menu-fit-sheet / --menu-fit-sheet-wide (css/tokens.css). */
  const TIERS = Object.freeze({
    select: Object.freeze([[2400, 1360, 80], [1680, 1180, 64]]),
    popups: Object.freeze([[2400, 1360, 96], [1680, 1180, 80]]),
  });
  /** The card width at WIDTH 100 % in THIS window: the phone `cap`, or the tier the CSS picks. */
  function capOf(id, e) {
    const f = FIT[id];
    if (!f || !f.cap) return 0;
    if (!e || !(e.vw > 0)) return f.cap;
    if (id === "datahub") {
      // css/data.css --dh-card-w: body wide (--wide-at 620) + normal density (--compact-at 600), own px.
      if (e.vw / e.z < 620 || e.vh / e.z < 600) return f.cap;
      if (e.vw >= 1600) return 1080;
      return e.fine || e.vh >= 600 ? 920 : f.cap;
    }
    for (const [at, cap, gut] of TIERS[id] || []) if (e.vw >= at) return Math.min(cap, e.vw - gut);
    return f.cap;
  }
  const GUT = 24;   // the screen's own gutters, both edges together (CSS px)
  /** The viewport in sheet units: w / h divided by UI SIZE, less the gutters;
      shortLandscape is css/dialogs.css's raw `(orientation: landscape) and (max-height: 500px)`;
      phone is the UI contract's rule-4 gate (#5153): a coarse pointer AND a short side under
      600 CSS px — the window where ROOMY and the career SPLIT are requests the box clamps
      (`@media (pointer: fine), ((min-width: 600px) and (min-height: 600px))` in
      css/overlays.css and css/career.css). */
  function env(vw, vh, scale, finePointer = false) {
    const z = scale > 0 ? scale : 1;
    return { vw, vh, z, fine: !!finePointer, w: (vw - GUT) / z, h: (vh - GUT) / z, shortLandscape: vw > vh && vh <= 500, phone: !finePointer && Math.min(vw, vh) < 600 };
  }
  const PHONE_KEEPS = "A phone-sized window keeps the compact layout.";
  /* #5580 / #5632 / #5358: a short touch landscape window holds the CAREER hub (css/overlays.css), RACE SETTINGS
     (css/race-setup.css) and the circuit picker (css/select.css) compact at every UI SIZE. */
  const heldCompact = (id, e) => (id === "career" || id === "race" || id === "select") && e.phone && e.shortLandscape;
  function compactNow(id, look, e) {
    const f = FIT[id];
    if (!f || !f.compactAt) return false;
    if (heldCompact(id, e)) return true;
    if (look.density === "roomy" && !e.phone) return false;
    if (look.density === "tight") return true;
    return e.h < f.compactAt;
  }
  const cardW = (id, look, e) => Math.min(e.w, capOf(id, e) * ((look.w || 100) / 100));
  function careerAutoPairs(look, e) {
    return !compactNow("career", look, e) && cardW("career", look, e) >= FIT.career.pairAt;
  }
  function careerPairs(look, e) {
    if (e.phone) return false;   // the pair is gated off a phone-sized window (css/career.css --pair-at)
    return look.layout === "split" || (look.layout !== "stacked" && careerAutoPairs(look, e));
  }
  /** Why value `v` of knob `k` changes nothing here ("" = it does something). */
  function why(id, k, v, look, e) {
    const f = FIT[id];
    if (k === "density" && f && f.compactAt) {
      const auto = e.h < f.compactAt || heldCompact(id, e);
      if (v === "tight" && auto) return "Already tight on this screen size.";
      if (v === "roomy" && !auto) return "Already roomy on this screen size.";
      if (v === "roomy" && e.phone) return PHONE_KEEPS;
    }
    if (id === "pause" && (k === "music" || k === "build") && v === "hide" && e.shortLandscape)
      return "Short landscape already hides this line.";
    if (id === "race" && k === "cols") {
      const two = cardW("race", look, e) >= f.twoColAt;
      if (v === "two" && two) return "AUTO already shows two columns here.";
      if (v === "one" && !two) return "AUTO already shows one column here.";
    }
    if (id === "career" && k === "layout") {
      const auto = careerAutoPairs(look, e);
      if (v === "stacked" && !auto) return "AUTO already stacks the columns here.";
      if (v === "split" && e.phone) return "A phone-sized window keeps the stacked columns.";
      if (v === "split" && auto) return "AUTO already splits the columns here.";
    }
    if (id === "garage" && k === "glass" && v === "solid") return "SHIPPED is already the solid panel.";
    return "";
  }
  /** A note for the whole knob, or null: `off` = the knob does nothing at
      all here (a dependent knob — the row disables), else only part of its
      range is moot (WIDTH above 100 %; the slider stays live). */
  function whyKnob(id, k, look, e) {
    if (id === "career" && (k === "split" || k === "side") && !careerPairs(look, e))
      return { off: true, text: "Applies to the SPLIT layout only (COLUMNS)." };
    if (k === "w" && capOf(id, e) > 0 && capOf(id, e) >= e.w)
      return { off: false, text: id === "popups"
        // POPUPS spans caps from 620 (duel picker) to 1100 (circuit details): only most of them fill.
        ? "Above 100% changes little here: most pop-ups already fill the screen width."
        : "Above 100% changes nothing here: the card already fills the screen width." };
    return null;
  }
  /** The live env, from the window and the declared UI SIZE. */
  function liveEnv() {
    if (typeof window === "undefined") return null;
    // The layout viewport (UI contract 2026-11-06 rule 1): a stale innerWidth at a
    // Home Screen landscape launch marked the wrong knobs DEAD; inner* only when
    // there is no layout (the unit harness).
    const r = typeof document !== "undefined" ? document.documentElement : null;
    const vw = r && r.clientWidth > 0 ? r.clientWidth : window.innerWidth;
    const vh = r && r.clientHeight > 0 ? r.clientHeight : window.innerHeight;
    if (!(vw > 0)) return null;
    const z = UiScale.current();   // HudEnv (js/ui/scale.js)
    let fine = false;
    try { fine = !!(window.matchMedia && window.matchMedia("(pointer: fine)").matches); } catch (_) { /* no matchMedia */ }
    return env(vw, vh, z, fine);
  }

  const STAND_INS = Object.freeze({
    datahub: datahubStandIn, select: selectStandIn, career: careerStandIn,
    garage: garageStandIn, designer: designerStandIn, popups: popupsStandIn,
  });

  /* Paint knob `n`'s availability: disable the moot options (or the whole
     row) and write the reason line into `note`. */
  function paintWhy(id, n, row, note, disableRow, look) {
    const e = liveEnv(), lines = [];
    if (n.kind === "cycle") for (const [v, label] of n.values) {
      const w = e ? why(id, n.k, v, look, e) : "";
      SettingRow.optionDisabled(row, v, !!w);
      if (w) lines.push(label + ": " + w);
    }
    const kn = e ? whyKnob(id, n.k, look, e) : null;
    if (kn) lines.unshift(kn.text);
    disableRow(!!(kn && kn.off));
    const text = lines.join(" ");
    if (note.textContent !== text) note.textContent = text;
    note.hidden = !text;
  }

  /* The screen size moved (resize, rotation, UI SIZE): ScreenLooks re-reads
     every availability line. SheetShape.reclassify() lands its body answer on
     <body data-density / data-shape / data-width>, so that observer is the
     "SheetShape reclassified" hook; resize covers a change it rounds away.
     wire() runs once, after `LookAvail` exists (the repaint reads it), and
     repaints the folds already built. */
  let wired = false;
  function wire() {
    if (wired || typeof window === "undefined" || typeof window.addEventListener !== "function" || typeof ScreenLooks === "undefined") return;
    wired = true;
    let dirty = false;
    const refresh = () => { if (pageQuiet()) { dirty = true; return; } dirty = false; ScreenLooks.refreshAvail(); };
    const pageQuiet = () => {
      if (doc && doc.hidden) return true;
      const body = doc && doc.body;
      if (body && body.classList && body.classList.contains("in-race")) return true;
      const settings = byId("pmsettings");
      return !!(settings && settings.hidden);
    };
    const scaleOf = () => UiScale.env().ui;   // the inline UI SIZE wish (HudEnv); 0 = unset
    window.addEventListener("resize", refresh);
    window.addEventListener("orientationchange", refresh);
    if (doc && doc.body && typeof MutationObserver !== "undefined") {
      new MutationObserver(refresh).observe(doc.body, { attributes: true, attributeFilter: ["data-density", "data-shape", "data-width"] });
      let racing = !!(doc.body.classList && doc.body.classList.contains("in-race"));
      new MutationObserver(() => {
        const on = !!(doc.body.classList && doc.body.classList.contains("in-race"));
        if (on === racing) return;
        racing = on;
        if (!on) refresh();
      }).observe(doc.body, { attributes: true, attributeFilter: ["class"] });
    }
    const settings = byId("pmsettings");
    if (settings && typeof MutationObserver !== "undefined")
      new MutationObserver(() => { if (!settings.hidden) refresh(); }).observe(settings, { attributes: true, attributeFilter: ["hidden"] });
    if (root && typeof MutationObserver !== "undefined") {   // UI SIZE writes --ui-scale; HUD fit writes the rest
      let scaleSeen = scaleOf();
      new MutationObserver(() => {
        if (pageQuiet()) { dirty = true; return; }
        const scale = scaleOf();
        if (scale === scaleSeen && !dirty) return;
        scaleSeen = scale;
        refresh();
      }).observe(root, { attributes: true, attributeFilter: ["style"] });
    }
    ScreenLooks.refreshAvail(true);
  }

  return Object.freeze({ FIT, capOf, env, why, whyKnob, liveEnv, paintWhy, STAND_INS, wire });
})();
LookAvail.wire();
