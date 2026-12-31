/* Apex 26 — A11yOpts: SETTINGS › ACCESSIBILITY.

   Three player preferences that are not "look" (Appearance) and not HUD:
     * REDUCE MOTION — Auto / On / Off (TitleFx owns storage + html[data-motion];
       this module builds the row and wires it).
     * KEYBOARD FOCUS — Standard / High (html[data-focus]); High thickens the
       :focus-visible ring on menus and settings.
     * COLOURBLIND CUES — Auto / Off / On (AUTO follows COLOUR VISION; html[data-cb-cues]); adds S/M/H/I/W letters
       on Data Hub compound chips, ISO country codes beside circuit flags in
       menus, and matching letter/shape cues on the race HUD (tyres, flags,
       sector splits).
     * GAS / LOOK BACK — Hold / Toggle per action on keyboard and controller
       (apex26.holdMode; on-screen GAS latch stays under CONTROLS › THROTTLE).

   Self-contained like AppearanceOpts: GameStore + SettingRow, no G façade.
   Panel body is runtime-built so shellNodes stays under its absorb. */
const A11yOpts = (function () {
  "use strict";

  const K_FOCUS = "focusRing";     // apex26.focusRing — "standard" | "high"
  const K_CB = "cbCues";           // apex26.cbCues — "auto" | "off" | "on"
  const K_HOLD = "holdMode";       // apex26.holdMode — { throttle, lookBack } each "hold" | "toggle"

  const FOCUS = [["standard", "STANDARD"], ["high", "HIGH"]];
  const CB = [["auto", "AUTO"], ["off", "OFF"], ["on", "ON"]];
  const K_CVD = "cvdMode";
  const HOLD = [["hold", "HOLD"], ["toggle", "TOGGLE"]];
  // REDUCE MOTION labels (values are TitleFx's stored tokens).
  const MOTION = [["auto", "AUTO"], ["reduce", "ON"], ["off", "OFF"]];

  const store = GameStore.store;
  const root = () => (typeof document !== "undefined" ? document.documentElement : null);

  let focusRing = Dom.oneOf(store.get(K_FOCUS, "high"), FOCUS, "high");
  let cbCues = Dom.oneOf(store.get(K_CB, "auto"), CB, "auto");
  let holdMode = (typeof InputBindings !== "undefined" && InputBindings.parseHoldMode)
    ? InputBindings.parseHoldMode(store.get(K_HOLD, null))
    : { throttle: "hold", lookBack: "hold" };

  function applyHoldMode() {
    if (typeof Input !== "undefined" && Input.setHoldMode) Input.setHoldMode(holdMode);
  }

  function applyFocus() {
    const el = root();
    if (!el || !el.dataset) return;
    if (focusRing === "high") el.dataset.focus = "high";
    else delete el.dataset.focus;
  }
  function applyCb() {
    const el = root();
    if (!el || !el.dataset) return;
    if (cuesOn()) el.dataset.cbCues = "on";
    else delete el.dataset.cbCues;
  }
  function apply() { applyFocus(); applyCb(); applyHoldMode(); }

  const FOREIGN_KEYS = new Set([K_FOCUS, K_CB, K_HOLD, K_CVD, "motion"]);
  function reloadFromStore() {
    focusRing = Dom.oneOf(store.get(K_FOCUS, "high"), FOCUS, "high");
    cbCues = Dom.oneOf(store.get(K_CB, "auto"), CB, "auto");
    holdMode = (typeof InputBindings !== "undefined" && InputBindings.parseHoldMode)
      ? InputBindings.parseHoldMode(store.get(K_HOLD, null))
      : { throttle: "hold", lookBack: "hold" };
    apply();
  }
  if (store.subscribe) {
    store.subscribe((change) => {
      if (!change || !change.foreign) return;
      if (change.clear || (change.key && FOREIGN_KEYS.has(change.key))) reloadFromStore();
    });
  }

  function setHoldAction(id, v) {
    const mode = Dom.oneOf(v, HOLD, "hold");
    if (id !== "throttle" && id !== "lookBack") return holdMode;
    holdMode = Object.assign({}, holdMode, { [id]: mode });
    store.set(K_HOLD, holdMode);
    applyHoldMode();
    const row = id === "throttle" ? "pm-hold-throttle" : "pm-hold-lookback";
    if (typeof SettingRow !== "undefined" && SettingRow.paint) SettingRow.paint(row, mode);
    return holdMode;
  }

  function setFocus(v) {
    focusRing = Dom.oneOf(v, FOCUS, "high");
    store.set(K_FOCUS, focusRing);
    applyFocus();
    if (typeof SettingRow !== "undefined" && SettingRow.paint) SettingRow.paint("pm-focus", focusRing);
    return focusRing;
  }
  function setCb(v) {
    cbCues = Dom.oneOf(v, CB, "auto");
    store.set(K_CB, cbCues);
    applyCb();
    if (typeof SettingRow !== "undefined" && SettingRow.paint) SettingRow.paint("pm-cbcues", cbCues);
    return cbCues;
  }

  /** Compound letter for Data Hub / menu chips (S/M/H/I/W). */
  function compoundLetter(name) {
    const n = String(name || "").toUpperCase();
    if (n.indexOf("SOFT") === 0 || n === "S") return "S";
    if (n.indexOf("MED") === 0 || n === "M") return "M";
    if (n.indexOf("HARD") === 0 || n === "H") return "H";
    if (n.indexOf("INTER") === 0 || n === "I" || n === "INT") return "I";
    if (n.indexOf("WET") === 0 || n === "W") return "W";
    return n ? n.charAt(0) : "";
  }

  /** Effective cues: explicit ON/OFF wins; AUTO is on while COLOUR VISION is not off. */
  function cuesOn() {
    if (cbCues === "auto") return store.get(K_CVD, "off") !== "off";
    return cbCues === "on";
  }

  function help(id, text) {
    const p = document.createElement("p");
    p.className = "adv-help";
    p.id = id;
    p.textContent = text;
    return p;
  }

  // Catalog strings with their English default (#8334 row 8: the panel was invisible to en.json).
  function tr(key, def) { return typeof I18n !== "undefined" ? I18n.t(key, null, def) : def; }

  function mountPanel() {
    const panel = typeof document !== "undefined" ? document.getElementById("pm-panel-a11y") : null;
    if (!panel || typeof SettingRow === "undefined" || !SettingRow.build) return;
    if (document.getElementById("pm-motion")) return;   // already mounted (or shell still has a row)

    const h = document.createElement("h3");
    h.className = "adv-sec";
    h.id = "pm-a11y-h";
    h.textContent = tr("settings.a11y.title", "ACCESSIBILITY");
    panel.setAttribute("aria-labelledby", h.id);   // the region names itself, not SETTINGS
    panel.appendChild(h);

    const motion = SettingRow.build("pm-motion", tr("settings.a11y.motion", "REDUCE MOTION"), MOTION, { cycleButton: true });
    motion.control.setAttribute("aria-describedby", "pm-motion-help");
    panel.appendChild(motion.row);
    panel.appendChild(help("pm-motion-help",
      tr("settings.a11y.motionHelp", "AUTO follows your system; touch screens also start with CAMERA COMFORT on (COCKPIT settings). ON always reduces menu motion, camera shake and the flyby. OFF always keeps motion.")));

    const focus = SettingRow.build("pm-focus", tr("settings.a11y.focus", "KEYBOARD FOCUS"), FOCUS);
    const focusSel = focus.row.querySelector("select");
    if (focusSel) focusSel.setAttribute("aria-describedby", "pm-focus-help");
    panel.appendChild(focus.row);
    panel.appendChild(help("pm-focus-help",
      tr("settings.a11y.focusHelp", "HIGH draws a thicker focus ring on menu and settings controls.")));

    const cb = SettingRow.build("pm-cbcues", tr("settings.a11y.cbCues", "COLOURBLIND CUES"), CB);
    const cbSel = cb.row.querySelector("select");
    if (cbSel) cbSel.setAttribute("aria-describedby", "pm-cbcues-help");
    panel.appendChild(cb.row);
    panel.appendChild(help("pm-cbcues-help",
      tr("settings.a11y.cbCuesHelp", "AUTO follows COLOUR VISION; ON or OFF overrides. Adds S/M/H/I/W tyre letters, country codes by circuit flags and race HUD shapes.")));

    const gas = SettingRow.build("pm-hold-throttle", tr("settings.a11y.holdThrottle", "GAS (KEYBOARD / PAD)"), HOLD);
    const gasSel = gas.row.querySelector("select");
    if (gasSel) gasSel.setAttribute("aria-describedby", "pm-hold-throttle-help");
    panel.appendChild(gas.row);
    panel.appendChild(help("pm-hold-throttle-help",
      tr("settings.a11y.holdThrottleHelp", "HOLD keeps gas while held. TOGGLE flips gas on each press (clears on pause, race end, rebinding). On-screen pedals: CONTROLS › THROTTLE.")));

    const lb = SettingRow.build("pm-hold-lookback", tr("settings.a11y.holdLookback", "LOOK BACK (KEYBOARD / PAD)"), HOLD);
    const lbSel = lb.row.querySelector("select");
    if (lbSel) lbSel.setAttribute("aria-describedby", "pm-hold-lookback-help");
    panel.appendChild(lb.row);
    panel.appendChild(help("pm-hold-lookback-help",
      tr("settings.a11y.holdLookbackHelp", "HOLD shows the mirror while held. TOGGLE flips look-back on each press (clears on pause, race end, rebinding).")));
  }

  function wireRows() {
    if (typeof SettingRow === "undefined") return;
    mountPanel();
    if (document.getElementById("pm-motion") && typeof TitleFx !== "undefined") {
      SettingRow.wire("pm-motion", {
        values: MOTION,
        read: () => (TitleFx.choice ? TitleFx.choice() : "auto"),
        write: (v) => {
          if (TitleFx.setChoice) TitleFx.setChoice(v);
          else if (TitleFx.set) TitleFx.set(v);
        },
      });
    }
    if (document.getElementById("pm-focus")) {
      SettingRow.wire("pm-focus", { values: FOCUS, read: () => focusRing, write: (v) => setFocus(v) });
    }
    if (document.getElementById("pm-cbcues")) {
      SettingRow.wire("pm-cbcues", { values: CB, read: () => cbCues, write: (v) => setCb(v) });
    }
    if (document.getElementById("pm-hold-throttle")) {
      SettingRow.wire("pm-hold-throttle", { values: HOLD, read: () => holdMode.throttle, write: (v) => setHoldAction("throttle", v) });
    }
    if (document.getElementById("pm-hold-lookback")) {
      SettingRow.wire("pm-hold-lookback", { values: HOLD, read: () => holdMode.lookBack, write: (v) => setHoldAction("lookBack", v) });
    }
  }

  function initUI() {
    wireRows();
  }

  apply();

  if (typeof document !== "undefined") {
    if (document.readyState === "complete") initUI();
    else document.addEventListener("DOMContentLoaded", () => {
      // #4798: wired at the first Settings enter / tap / idle, not in the DCL task.
      if (typeof SettingsNav !== "undefined" && SettingsNav.lazy) SettingsNav.lazy(initUI); else initUI();
    }, { once: true });
  }

  // Only what is read outside this file (js/, hud-audit.spec.js; #11306). a11y-opts.test.mjs
  // reaches the settings-panel internals through _test (#12511).
  return Object.freeze({
    cuesOn, compoundLetter,
    setCb, applyCb,
    _test: Object.freeze({
      focusRing: () => focusRing,
      cbCues: () => cbCues,
      holdMode: () => Object.assign({}, holdMode),
      setFocus, wireRows, mountPanel,
    }),
  });
})();
Object.freeze(A11yOpts);
