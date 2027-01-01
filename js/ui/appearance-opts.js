/* Apex 26 — AppearanceOpts: THEME + MENU ACCENT + HUD ACCENT preferences,
   and READABILITY (TEXT SIZE / HIGH CONTRAST / SPEED UNITS / HELP TEXT).
   Self-contained like DrivingLineOpts: GameStore + SettingRow, no G façade.
   Applies on :root via data-ui-theme / data-menu-accent / data-hud-accent and
   (for CUSTOM only) inline --red / --accent / --accent-ink. Named presets live
   in css/tokens.css so fills/grads that derive from --red follow automatically.

   Stored values are read at EVAL so the first paint matches the player's pick.
   UI wiring waits for the DOM. Preset swatches + hex text fields sit beside
   the SettingRow selects; a live preview strip mirrors --red / --accent. */
const AppearanceOpts = (function () {
  "use strict";

  const K_THEME = "uiTheme";
  const K_MENU = "menuAccent";
  const K_HUD = "hudAccent";
  const K_MENU_HEX = "menuAccentHex";
  const K_HUD_HEX = "hudAccentHex";
  const K_TEXT = "textSize";
  const K_CONTRAST = "uiContrast";
  const K_CVD = "cvdMode";
  const K_ICON = "appIcon";
  const K_UNITS = "speedUnits";
  const K_HELP = "menuHelp";

  const THEMES = [["dark", "DARK"], ["light", "LIGHT"], ["system", "SYSTEM"], ["endurance", "ENDURANCE"], ["drafting", "DRAFTING"]];
  // READABILITY. Text size scales the --fs-* type ladder (tokens.css) and a
  // modest --hud-text-boost so race digits grow with the menus. High contrast
  // swaps see-through plates for solid ones and brightens secondary text.
  // COLOUR VISION remaps semantic HUD/menu ink (faster/slower/you) for the
  // three common deficiencies — not a full-scene filter (that washes the road).
  // Units are display-only: physics and every stored number stay in km/h.
  const TEXT_SIZES = [["normal", "NORMAL"], ["large", "LARGE"], ["larger", "LARGER"]];
  const CONTRASTS = [["off", "OFF"], ["high", "HIGH"]];
  // PWA ICON SET (#1612): swaps the in-page favicon + apple-touch-icon. The home-screen
  // icon is fixed when the app is installed, so the row says to re-add it. Assets: icons/shortcuts/<A-F>/.
  const ICON_SETS = [["default", "CLASSIC"], ["A", "A · DARK"], ["B", "B · RED"], ["C", "C · LIGHT"], ["D", "D · RED DISC"], ["E", "E · CYAN"], ["F", "F · YELLOW"]];
  const CVD_MODES = [["off", "OFF"], ["deutan", "DEUTERANOPIA"], ["protan", "PROTANOPIA"], ["tritan", "TRITANOPIA"]];
  const UNITS = [["kmh", "KM/H"], ["mph", "MPH"]];
  // HELP TEXT: HIDE drops the grey .adv-help explanations inside the settings
  // sheet and the race setup (css/components.css keys off <html
  // data-menu-help="off">, written only when hidden). Status lines, live
  // regions and anything marked data-help="keep" (warnings, readouts) stay.
  const HELPS = [["on", "SHOW"], ["off", "HIDE"]];
  // The one km/h-per-mph in js/: HudReadouts.spdDigits reads it from here (#11466).
  const KPH_PER_MPH = 1.609344;
  const ACCENTS = [
    ["brand", "BRAND"],
    ["team", "TEAM"],
    ["ember", "EMBER"],
    ["amber", "AMBER"],
    ["cyan", "CYAN"],
    ["violet", "VIOLET"],
    ["lime", "LIME"],
    ["custom", "CUSTOM"],
  ];
  const PRESET_HEX = {
    brand: "#e10600",
    ember: "#ff4d1a",
    amber: "#ffb000",
    cyan: "#00a3e0",
    violet: "#7a5cff",
    lime: "#b7e11b",
  };
  // Named presets that tokens.css must define as :root[data-menu-accent=…].
  const CSS_MENU_PRESETS = ["ember", "amber", "cyan", "violet", "lime"];

  const store = GameStore.store;
  const root = () => (typeof document !== "undefined" ? document.documentElement : null);
  const byId = (id) => (typeof document !== "undefined" ? document.getElementById(id) : null);

  function normHex(v, fallback) {
    const m = String(v || "").trim().match(/^#?([0-9a-fA-F]{6})$/);
    return m ? ("#" + m[1].toLowerCase()) : fallback;
  }

  let theme = Dom.oneOf(store.get(K_THEME, "dark"), THEMES, "dark");
  let menuAccent = Dom.oneOf(store.get(K_MENU, "ember"), ACCENTS, "ember");
  let hudAccent = Dom.oneOf(store.get(K_HUD, "team"), ACCENTS, "team");
  let menuHex = normHex(store.get(K_MENU_HEX, PRESET_HEX.brand), PRESET_HEX.brand);
  let hudHex = normHex(store.get(K_HUD_HEX, PRESET_HEX.brand), PRESET_HEX.brand);
  let textSize = Dom.oneOf(store.get(K_TEXT, "normal"), TEXT_SIZES, "normal");
  let contrast = Dom.oneOf(store.get(K_CONTRAST, "off"), CONTRASTS, "off");
  let cvdMode = Dom.oneOf(store.get(K_CVD, "off"), CVD_MODES, "off");
  let appIcon = Dom.oneOf(store.get(K_ICON, "default"), ICON_SETS, "default");
  let units = Dom.oneOf(store.get(K_UNITS, "kmh"), UNITS, "kmh");
  let help = Dom.oneOf(store.get(K_HELP, "on"), HELPS, "on");

  /** A km/h reading in the player's unit, rounded for display. */
  function speed(kph) {
    const v = Number(kph) || 0;
    return Math.round(units === "mph" ? v / KPH_PER_MPH : v);
  }
  function unitLabel() { return units === "mph" ? "MPH" : "KM/H"; }

  function hexRgb(hex) {
    const n = parseInt(String(hex).slice(1), 16);
    if (!Number.isFinite(n)) return null;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function relLum(c) {
    const f = CvdPalette.srgbToLinear;   // the IEC knee, not WCAG 2.0's older one: no 8-bit input moves (Bryce, #7444)
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function wcag(a, b) {
    const L1 = relLum(a), L2 = relLum(b);
    const hi = Math.max(L1, L2), lo = Math.min(L1, L2);
    return (hi + 0.05) / (lo + 0.05);
  }
  // ONE getComputedStyle flush for both token reads, cached across pickInk calls
  // until theme/contrast attrs change (ForcedReflow 2026-10-05: the old per-token
  // reader topped at 34 ms; apply() calls pickInk for menu + HUD + every preset chip).
  function readCssRgbFrom(cs, prop) {
    if (!cs) return null;
    const raw = cs.getPropertyValue(prop).trim();
    const hex = raw.match(/^#([0-9a-fA-F]{6})$/);
    if (hex) return hexRgb("#" + hex[1]);
    const rgb = raw.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (rgb) return [+rgb[1] / 255, +rgb[2] / 255, +rgb[3] / 255];
    return null;
  }
  let _inkKey = "", _inkText = null, _inkBg = null;
  function themeInkPair() {
    const el = root();
    // SYSTEM stamps the same data-ui-theme either way: the OS scheme is part of the key.
    let osLight = "";
    try { osLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "L" : "D"; } catch (_) { /* harness */ }
    const k = osLight + "|" + (el && el.getAttribute("data-ui-theme") || "") + "|" +
      (el && el.getAttribute("data-ui-contrast") || "") + "|" +
      (typeof document !== "undefined" && document.documentElement
        ? document.documentElement.className : "");
    if (k === _inkKey && _inkText && _inkBg) return [_inkText, _inkBg];
    const cs = el && typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
    _inkKey = k;
    _inkText = readCssRgbFrom(cs, "--text") || [0.965, 0.965, 0.976];
    _inkBg = readCssRgbFrom(cs, "--bg") || [0.047, 0.047, 0.078];
    return [_inkText, _inkBg];
  }
  // The one WCAG ink picker (#14004): pickInk (flat fills) and menuInk (the gradient) share it.
  function inkOn(rgb) {
    const [text, bg] = themeInkPair();
    if (!rgb) return "var(--text)";
    return wcag(rgb, text) >= wcag(rgb, bg) ? "var(--text)" : "var(--bg)";
  }
  function pickInk(accentHex) { return inkOn(hexRgb(accentHex)); }

  // color-mix(in oklab, a p, b) in JS (Ottosson matrices, 4 dp is plenty for an ink pick).
  const OK = [[.4122, .5363, .0514, .2119, .6807, .1074, .0883, .2817, .63],
    [.2105, .7936, -.0041, 1.978, -2.4286, .4506, .0259, .7828, -.8087],
    [1, .3963, .2158, 1, -.1056, -.0639, 1, -.0895, -1.2915],
    [4.0767, -3.3077, .231, -1.2684, 2.6098, -.3413, -.0042, -.7034, 1.7076]];
  const mul = (m, v) => [0, 3, 6].map((i) => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2]);
  const lab = (c) => mul(OK[1], mul(OK[0], c.map(CvdPalette.srgbToLinear)).map(Math.cbrt));
  const rgb = (l) => mul(OK[3], mul(OK[2], l).map((v) => v * v * v))
    .map((c) => Math.max(0, Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)));
  const mixOklab = (a, b, p) => { const B = lab(b); return rgb(lab(a).map((v, i) => v * p + B[i] * (1 - p))); };
  // The light (0%) stop of tokens.css --grad-primary: --red-fill (--red 90% + #1a0008), then 76% with #fff (#14004).
  function gradLightStop(accentHex) {
    const a = hexRgb(accentHex);
    return a && mixOklab(mixOklab(a, [26 / 255, 0, 8 / 255], 0.9), [1, 1, 1], 0.76);
  }
  function menuInk(accentHex) { return inkOn(gradLightStop(accentHex)); }

  function teamHex() {
    const el = root();
    const id = el && el.dataset ? el.dataset.team : "";
    if (id && typeof Teams !== "undefined" && Teams && Array.isArray(Teams.LIST)) {
      const t = Teams.LIST.find((x) => x && x.id === id);
      const c = t && Teams.ink(t);   // the team's one on-screen colour (#16624): a near-black body made the accent vanish
      if (c) return "#" + c.map((v) => ("0" + Math.round(v * 255).toString(16)).slice(-2)).join("");
    }
    // No team yet (title screen) — brand red is the cascade default for --accent.
    return PRESET_HEX.brand;
  }

  function resolveAccent(mode, customHex) {
    if (mode === "custom") return normHex(customHex, PRESET_HEX.brand);
    if (mode === "team") return teamHex();
    if (mode === "brand") return PRESET_HEX.brand;
    return PRESET_HEX[mode] || PRESET_HEX.brand;
  }

  function applyTheme() {
    const el = root();
    if (!el) return;
    el.dataset.uiTheme = theme;
  }

  function applyMenuAccent() {
    const el = root();
    if (!el) return;
    el.dataset.menuAccent = menuAccent;
    if (menuAccent === "custom") {
      el.style.setProperty("--red", menuHex);
    } else if (menuAccent === "team") {
      // Concrete hex — avoids a --red ↔ --accent cycle when HUD is also brand.
      el.style.setProperty("--red", teamHex());
    } else if (menuAccent === "brand") {
      el.style.removeProperty("--red");
    } else {
      // Named presets: CSS :root[data-menu-accent=…] owns --red.
      el.style.removeProperty("--red");
    }
    el.style.setProperty("--menu-accent-ink", menuInk(resolveAccent(menuAccent, menuHex)));
  }

  function applyHudAccent() {
    const el = root();
    if (!el) return;
    el.dataset.hudAccent = hudAccent;
    if (hudAccent === "team") {
      // Team skin (data-team rows + hud.js skinAccent) owns --accent.
      el.style.removeProperty("--accent");
      el.style.removeProperty("--accent-ink");
      return;
    }
    const hex = resolveAccent(hudAccent, hudHex);
    if (hudAccent === "brand") {
      el.style.setProperty("--accent", "var(--red)");
      el.style.setProperty("--accent-ink", pickInk(resolveAccent(menuAccent, menuHex)));
      return;
    }
    el.style.setProperty("--accent", hex);
    el.style.setProperty("--accent-ink", pickInk(hex));
  }

  function syncCustomRows() {
    const menuRow = byId("pm-menuaccent-custom");
    const hudRow = byId("pm-hudaccent-custom");
    if (menuRow) menuRow.hidden = menuAccent !== "custom";
    if (hudRow) hudRow.hidden = hudAccent !== "custom";
    const menuIn = byId("pm-menuaccent-hex");
    const hudIn = byId("pm-hudaccent-hex");
    const menuTx = byId("pm-menuaccent-hextext");
    const hudTx = byId("pm-hudaccent-hextext");
    if (menuIn) menuIn.value = menuHex;
    if (hudIn) hudIn.value = hudHex;
    if (menuTx && document.activeElement !== menuTx) menuTx.value = menuHex;
    if (hudTx && document.activeElement !== hudTx) hudTx.value = hudHex;
    syncSwatches("pm-menuaccent-swatches", menuAccent, "menu");
    syncSwatches("pm-hudaccent-swatches", hudAccent, "hud");
  }

  function chipHex(id, which) {
    if (id === "custom") return which === "menu" ? menuHex : hudHex;
    return resolveAccent(id, which === "menu" ? menuHex : hudHex);
  }

  function buildSwatches(containerId, which) {
    const el = byId(containerId);
    if (!el || el.dataset.built === "1") return;
    el.dataset.built = "1";
    const chips = [];
    for (const [id, label] of ACCENTS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pm-accent-chip" + (id === "custom" ? " pm-accent-chip-custom" : "");
      btn.dataset.accent = id;
      btn.dataset.arrows = "listbox";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-label", label);
      btn.title = label;
      // A NAMED pill, not a bare square: BRAND, TEAM and CUSTOM can all be red,
      // and three identical red squares read as one choice.
      btn.textContent = label;
      paintChip(btn, id, which, false);
      const choose = () => {
        if (which === "menu") { if (menuAccent !== id) setMenuAccent(id); }
        else if (hudAccent !== id) setHudAccent(id);
        btn.focus();
      };
      btn.addEventListener("click", choose);
      btn.addEventListener("keydown", (e) => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
        // MenuNav uses the pad's synthetic vertical arrows to leave the row.
        if (e.isTrusted === false && (e.key === "ArrowUp" || e.key === "ArrowDown")) return;
        // Up/Down act as Left/Right; the shared helper wraps at both ends.
        const key = e.key === "ArrowUp" ? "ArrowLeft" : e.key === "ArrowDown" ? "ArrowRight" : e.key;
        const next = Dom.rovingStep(key, chips.indexOf(btn), chips.length);
        if (next === null) return;
        e.preventDefault(); e.stopPropagation();
        chips[next].click();
      });
      chips.push(btn);
      el.appendChild(btn);
    }
  }

  function syncSwatches(containerId, selected, which) {
    const el = byId(containerId);
    if (!el) return;
    const chips = el.querySelectorAll ? el.querySelectorAll(".pm-accent-chip") : [];
    let focused = false, selectedButton = null;
    for (const btn of chips) {
      const id = btn.dataset.accent;
      const on = id === selected;
      btn.setAttribute("aria-selected", on ? "true" : "false");
      btn.tabIndex = on ? 0 : -1;
      if (document.activeElement === btn) focused = true;
      if (on) selectedButton = btn;
      if (id === "team" || id === "custom") paintChip(btn, id, which, on);
    }
    // A profile/native select may change the chosen option while this list owns
    // focus. Keep its focus and sole tab stop together; hex editors stay put.
    if (focused && selectedButton && document.activeElement !== selectedButton) selectedButton.focus();
  }

  // CUSTOM shows the player's colour only once it is the pick; until then it is
  // a plain plate, so an untouched custom (brand red by default) is not a 3rd red.
  function paintChip(btn, id, which, on) {
    if (id === "custom" && !on) {
      btn.style.removeProperty("--chip");
      btn.style.removeProperty("--chip-ink");
      return;
    }
    const hex = chipHex(id, which);
    btn.style.setProperty("--chip", hex);
    btn.style.setProperty("--chip-ink", pickInk(hex));
  }

  function applyReadability() {
    const el = root();
    if (!el) return;
    if (textSize === "normal") delete el.dataset.textSize; else el.dataset.textSize = textSize;
    if (contrast === "high") el.dataset.uiContrast = "high"; else delete el.dataset.uiContrast;
    if (cvdMode === "off") delete el.dataset.cvd; else el.dataset.cvd = cvdMode;
    // CvdPalette owns the hex; data-cvd stays the stylesheet fallback.
    if (typeof CvdPalette !== "undefined" && CvdPalette.set) CvdPalette.set(cvdMode);
    if (help === "off") el.dataset.menuHelp = "off"; else delete el.dataset.menuHelp;
    // Race HUD digit boost rides TEXT SIZE (menus already scale via --fs-*).
    // HUD SIZE remains the player's primary zoom; this is a readability nudge.
    const boost = textSize === "larger" ? "1.18" : textSize === "large" ? "1.10" : "";
    if (boost) el.style.setProperty("--hud-text-boost", boost);
    else el.style.removeProperty("--hud-text-boost");
    // The speedo's unit label; the number follows on the next HUD tick.
    if (typeof document !== "undefined" && document.querySelectorAll) {
      for (const u of document.querySelectorAll("#hud-speed .hud-unit")) u.textContent = unitLabel();
    }
  }

  function applyAll() {
    applyTheme();
    applyReadability();
    applyMenuAccent();
    applyHudAccent();
    applyIcon();
    syncCustomRows();
  }

  const FOREIGN_KEYS = new Set([K_THEME, K_MENU, K_HUD, K_MENU_HEX, K_HUD_HEX, K_TEXT, K_CONTRAST, K_CVD, K_ICON, K_UNITS, K_HELP]);
  function reloadFromStore() {
    theme = Dom.oneOf(store.get(K_THEME, "dark"), THEMES, "dark");
    menuAccent = Dom.oneOf(store.get(K_MENU, "ember"), ACCENTS, "ember");
    hudAccent = Dom.oneOf(store.get(K_HUD, "team"), ACCENTS, "team");
    menuHex = normHex(store.get(K_MENU_HEX, PRESET_HEX.brand), PRESET_HEX.brand);
    hudHex = normHex(store.get(K_HUD_HEX, PRESET_HEX.brand), PRESET_HEX.brand);
    textSize = Dom.oneOf(store.get(K_TEXT, "normal"), TEXT_SIZES, "normal");
    contrast = Dom.oneOf(store.get(K_CONTRAST, "off"), CONTRASTS, "off");
    cvdMode = Dom.oneOf(store.get(K_CVD, "off"), CVD_MODES, "off");
    appIcon = Dom.oneOf(store.get(K_ICON, "default"), ICON_SETS, "default");
    units = Dom.oneOf(store.get(K_UNITS, "kmh"), UNITS, "kmh");
    help = Dom.oneOf(store.get(K_HELP, "on"), HELPS, "on");
    applyAll();
  }
  if (store.subscribe) {
    store.subscribe((change) => {
      if (!change || !change.foreign) return;
      if (change.clear || (change.key && FOREIGN_KEYS.has(change.key))) reloadFromStore();
    });
  }

  function paintRow(id, value) {
    if (typeof SettingRow !== "undefined" && SettingRow && typeof SettingRow.paint === "function") {
      SettingRow.paint(id, value);
    }
  }
  function setTheme(v) {
    theme = Dom.oneOf(v, THEMES, "dark");
    store.set(K_THEME, theme);
    applyAll();
    paintRow("pm-uitheme", theme);
    return theme;
  }
  function setMenuAccent(v) {
    menuAccent = Dom.oneOf(v, ACCENTS, "ember");
    store.set(K_MENU, menuAccent);
    applyAll();
    paintRow("pm-menuaccent", menuAccent);
    return menuAccent;
  }
  function setHudAccent(v) {
    hudAccent = Dom.oneOf(v, ACCENTS, "team");
    store.set(K_HUD, hudAccent);
    applyAll();
    paintRow("pm-hudaccent", hudAccent);
    return hudAccent;
  }
  function setMenuHex(v) {
    const next = normHex(v, null);
    if (!next) return menuHex;
    menuHex = next;
    store.set(K_MENU_HEX, menuHex);
    if (menuAccent !== "custom") menuAccent = "custom";
    store.set(K_MENU, menuAccent);
    applyAll();
    paintRow("pm-menuaccent", menuAccent);
    return menuHex;
  }
  function setHudHex(v) {
    const next = normHex(v, null);
    if (!next) return hudHex;
    hudHex = next;
    store.set(K_HUD_HEX, hudHex);
    if (hudAccent !== "custom") hudAccent = "custom";
    store.set(K_HUD, hudAccent);
    applyAll();
    paintRow("pm-hudaccent", hudAccent);
    return hudHex;
  }

  function setTextSize(v) {
    textSize = Dom.oneOf(v, TEXT_SIZES, "normal");
    store.set(K_TEXT, textSize);
    applyAll();
    paintRow("pm-textsize", textSize);
    return textSize;
  }
  function setContrast(v) {
    contrast = Dom.oneOf(v, CONTRASTS, "off");
    store.set(K_CONTRAST, contrast);
    applyAll();
    paintRow("pm-contrast", contrast);
    return contrast;
  }
  function applyIcon() {
    const d = typeof document !== "undefined" ? document : null;
    if (!d || !d.querySelector) return;
    const set = (sel, href) => { const l = d.querySelector(sel); if (l) l.setAttribute("href", href); };
    const base = appIcon === "default" ? null : "icons/shortcuts/" + appIcon + "/";
    set('link[rel="icon"]', base ? base + "favicon-32.png" : "icons/icon-180.png");
    set('link[rel="apple-touch-icon"]', base ? base + "apple-touch-180.png" : "icons/icon-180.png");
  }
  function setAppIcon(v) {
    appIcon = Dom.oneOf(v, ICON_SETS, "default");
    store.set(K_ICON, appIcon);
    applyIcon();
    paintRow("pm-appicon", appIcon);
    return appIcon;
  }
  function setCvdMode(v) {
    cvdMode = Dom.oneOf(v, CVD_MODES, "off");
    store.set(K_CVD, cvdMode);
    if (typeof A11yOpts != "undefined") A11yOpts.applyCb();
    applyAll();
    paintRow("pm-cvd", cvdMode);
    return cvdMode;
  }
  function setUnits(v) {
    units = Dom.oneOf(v, UNITS, "kmh");
    store.set(K_UNITS, units);
    applyAll();
    paintRow("pm-units", units);
    return units;
  }

  function setHelp(v) {
    help = Dom.oneOf(v, HELPS, "on");
    store.set(K_HELP, help);
    applyAll();
    paintRow("pm-helptext", help);
    return help;
  }

  /* #11305 H4: a colour-picker drag tick (`input`) previews the one accent in
     memory; the store writes and the full applyAll() wait for `change`. A
     commit with nothing moved since the last one writes nothing. The text
     field commits a typed full #rrggbb at once (rare: one per valid hex). */
  function wireHexPair(colorId, textId, menu) {
    const color = byId(colorId);
    const text = byId(textId);
    const write = menu ? setMenuHex : setHudHex;
    const cur = () => (menu ? menuHex : hudHex);
    let dirty = false;
    function preview(v) {
      const next = normHex(v, null);
      if (!next || (next === cur() && (menu ? menuAccent : hudAccent) === "custom")) return;
      dirty = true;
      if (menu) { menuHex = next; menuAccent = "custom"; applyMenuAccent(); paintRow("pm-menuaccent", menuAccent); }
      else { hudHex = next; hudAccent = "custom"; applyHudAccent(); paintRow("pm-hudaccent", hudAccent); }
      syncSwatches(menu ? "pm-menuaccent-swatches" : "pm-hudaccent-swatches", "custom", menu ? "menu" : "hud");
      if (text && document.activeElement !== text) text.value = next;
      const row = byId(menu ? "pm-menuaccent-custom" : "pm-hudaccent-custom");
      if (row && row.hidden) row.hidden = false;
    }
    function commit(v) {
      const next = normHex(v, null);
      if (!next || (!dirty && next === cur() && (menu ? menuAccent : hudAccent) === "custom")) return;
      dirty = false;
      write(next);
    }
    if (color) {
      color.addEventListener("input", () => preview(color.value));
      color.addEventListener("change", () => commit(color.value));
      // A picker dismissed without `change` still lands its preview.
      color.addEventListener("blur", () => { if (dirty) commit(color.value); });
    }
    if (text) {
      text.addEventListener("input", () => commit(text.value));
      text.addEventListener("change", () => {
        commit(text.value);
        text.value = cur();
      });
      text.addEventListener("blur", () => {
        text.value = cur();
      });
    }
  }

  // Studio/profile restoration also updates this module's in-memory values.
  // Persistence is owned by the caller; repainting must not write a second batch.
  function restore(values) {
    const v = values || {};
    theme = Dom.oneOf(v.uiTheme, THEMES, "dark");
    menuAccent = Dom.oneOf(v.menuAccent, ACCENTS, "ember");
    hudAccent = Dom.oneOf(v.hudAccent, ACCENTS, "team");
    menuHex = normHex(v.menuAccentHex, PRESET_HEX.brand);
    hudHex = normHex(v.hudAccentHex, PRESET_HEX.brand);
    textSize = Dom.oneOf(v.textSize, TEXT_SIZES, "normal");
    contrast = Dom.oneOf(v.uiContrast, CONTRASTS, "off");
    cvdMode = Dom.oneOf(v.cvdMode, CVD_MODES, "off");
    // Studio snapshots do not carry appIcon: keep the chosen icon (#5059).
    if ("appIcon" in v) appIcon = Dom.oneOf(v.appIcon, ICON_SETS, "default");
    units = Dom.oneOf(v.speedUnits, UNITS, "kmh");
    help = Dom.oneOf(v.menuHelp, HELPS, "on");
    if (typeof A11yOpts != "undefined") A11yOpts.applyCb();
    applyAll();
    for (const [id, value] of [["pm-uitheme", theme], ["pm-menuaccent", menuAccent], ["pm-hudaccent", hudAccent],
      ["pm-textsize", textSize], ["pm-contrast", contrast], ["pm-cvd", cvdMode], ["pm-appicon", appIcon], ["pm-units", units], ["pm-helptext", help]]) paintRow(id, value);
  }

  function initUI() {
    if (typeof SettingRow === "undefined") return;
    function hudLink(help, text, target, setting) {
      help.textContent = text + " ";
      const button = document.createElement("button");
      button.type = "button"; button.className = "adv-more-btn";
      button.dataset.settingsJump = "display"; button.dataset.jumpTarget = target;
      const page = typeof SettingsNav !== "undefined" ? SettingsNav.routes.display.title : "HUD & CAMERA";
      button.textContent = page + " › " + setting;
      help.appendChild(button);
    }
    // COLOUR VISION row is runtime-built (shellNodes at ceiling) — insert after
    // HIGH CONTRAST so READABILITY stays one fold.
    if (!byId("pm-cvd")) {
      const contrastRow = byId("pm-contrast");
      if (contrastRow && contrastRow.parentNode && SettingRow.build) {
        const built = SettingRow.build("pm-cvd", "COLOUR VISION", CVD_MODES);
        const help = document.createElement("p");
        help.className = "adv-help";
        help.id = "pm-cvd-help";
        hudLink(help, "Remaps green/red ink; COLOURBLIND CUES follows it on AUTO. Line palette is separate.", "pm-linecolor-sel", "Driving line colour");
        const after = contrastRow.nextElementSibling;
        // Skip the contrast help <p> so CVD sits under it.
        const insertBefore = after && after.tagName === "P" && after.id === "pm-contrast-help"
          ? after.nextSibling
          : after;
        contrastRow.parentNode.insertBefore(built.row, insertBefore || null);
        contrastRow.parentNode.insertBefore(help, built.row.nextSibling);
      }
    }
    if (!byId("pm-appicon")) {
      const anchor = byId("pm-cvd-help") || byId("pm-contrast");
      if (anchor && anchor.parentNode && SettingRow.build) {
        const built = SettingRow.build("pm-appicon", "APP ICON", ICON_SETS);
        const note = document.createElement("p");
        note.className = "adv-help";
        note.id = "pm-appicon-help";
        note.textContent = "Changes the tab and share icon now. An installed home-screen icon is fixed when added: remove it and re-add to home screen to apply.";
        anchor.parentNode.insertBefore(built.row, anchor.nextSibling);
        anchor.parentNode.insertBefore(note, built.row.nextSibling);
      }
    }
    if (byId("pm-appicon")) SettingRow.wire("pm-appicon", { values: ICON_SETS, read: () => appIcon, write: (v) => setAppIcon(v) });
    SettingRow.wire("pm-uitheme", {
      values: THEMES,
      read: () => theme,
      write: (v) => setTheme(v),
    });
    SettingRow.wire("pm-menuaccent", {
      values: ACCENTS,
      read: () => menuAccent,
      write: (v) => setMenuAccent(v),
    });
    SettingRow.wire("pm-hudaccent", {
      values: ACCENTS,
      read: () => hudAccent,
      write: (v) => setHudAccent(v),
    });
    SettingRow.wire("pm-textsize", { values: TEXT_SIZES, read: () => textSize, write: (v) => setTextSize(v) });
    SettingRow.wire("pm-contrast", { values: CONTRASTS, read: () => contrast, write: (v) => setContrast(v) });
    if (byId("pm-cvd")) {
      SettingRow.wire("pm-cvd", { values: CVD_MODES, read: () => cvdMode, write: (v) => setCvdMode(v) });
    }
    if (typeof Captions !== "undefined" && Captions.initAppearanceRows) Captions.initAppearanceRows();
    SettingRow.wire("pm-units", { values: UNITS, read: () => units, write: (v) => setUnits(v) });
    SettingRow.wire("pm-helptext", { values: HELPS, read: () => help, write: (v) => setHelp(v) });
    buildSwatches("pm-menuaccent-swatches", "menu");
    buildSwatches("pm-hudaccent-swatches", "hud");
    wireHexPair("pm-menuaccent-hex", "pm-menuaccent-hextext", true);
    wireHexPair("pm-hudaccent-hex", "pm-hudaccent-hextext", false);
    syncCustomRows();
    applyReadability();   // the eval-time apply ran before #hud-speed's unit label existed
    const uiHelp = byId("pm-uiscale-help");
    if (uiHelp) hudLink(uiHelp, "100% uses the default menu size for this window. Resize the race HUD separately.", "pm-hudscale", "HUD size");
    // TEXT SIZE help: menus AND a HUD digit nudge.
    const tsHelp = byId("pm-textsize-help");
    if (tsHelp) {
      hudLink(tsHelp, "Sizes menu text and race HUD digits. Resize the entire race HUD separately.", "pm-hudscale", "HUD size");
    }
  }

  // Apply before first paint when possible.
  applyAll();

  if (typeof document !== "undefined") {
    // #4798 gate
    if (document.readyState !== "complete") document.addEventListener("DOMContentLoaded", () => (typeof SettingsNav !== "undefined" && SettingsNav.lazy ? SettingsNav.lazy(initUI) : initUI()), { once: true });
    else initUI();
    // SYSTEM follows OS changes live.
    try {
      const mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)");
      if (mq && mq.addEventListener) mq.addEventListener("change", () => { if (theme === "system") applyAll(); });
      else if (mq && mq.addListener) mq.addListener(() => { if (theme === "system") applyAll(); });
    } catch (_) { /* harness */ }
  }

  // Only members read outside this file (js/ or a test; #11306): the K_* keys and the
  // other option tables stay module-local.
  return {
    PRESET_HEX, CSS_MENU_PRESETS, CVD_MODES, ICON_SETS, KPH_PER_MPH,
    textSize: () => textSize,
    contrast: () => contrast,
    cvdMode: () => cvdMode,
    appIcon: () => appIcon,
    setAppIcon,
    units: () => units,
    help: () => help,
    speed, unitLabel, setTextSize, setContrast, setCvdMode, setUnits, setHelp,
    theme: () => theme,
    menuAccent: () => menuAccent,
    hudAccent: () => hudAccent,
    menuHex: () => menuHex,
    hudHex: () => hudHex,
    hudUsesTeam: () => hudAccent === "team",
    // The high-contrast HUD plate is 92% black, including over a white scene.
    needsLightHudPlate: hex => wcag(hexRgb(hex), [0.08, 0.08, 0.08]) < 4.5,
    // Contrast helpers for the ink tests and the other ink pickers (#14004).
    inkOn, gradLightStop, wcag,
    setTheme, setMenuAccent, setHudAccent, setMenuHex, setHudHex,
    applyAll, applyMenuAccent, applyHudAccent, restore, initUI,
  };
})();
Object.freeze(AppearanceOpts);
