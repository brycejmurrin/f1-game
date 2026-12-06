/* AppearanceStudioBody — LAZY_UI_PRESETS (#4978 row 5). The FULL stub js/ui/appearance-studio.js
   answers scene/homeCamera/attach from the store until this lands; initUI and the DOM live here. */
const AppearanceStudioBody = (function () {
  "use strict";
  const store = GameStore.store;
  const batch = (fn) => (store.batch ? store.batch(fn) : fn());   // #7924 m4: GameStore has it; injected test stores may not
  const PROFILE_KEY = "appearanceProfiles";
  const ENUMS = {
    uiTheme: ["dark", "light", "system", "endurance", "drafting"], menuAccent: ["brand", "team", "ember", "amber", "cyan", "violet", "lime", "custom"],
    hudAccent: ["brand", "team", "ember", "amber", "cyan", "violet", "lime", "custom"], textSize: ["normal", "large", "larger"],
    uiContrast: ["off", "high"], cvdMode: ["off", "deutan", "protan", "tritan"], speedUnits: ["kmh", "mph"], menuHelp: ["on", "off"], motion: ["auto", "reduce", "off"],
    titleIntro: ["full", "quick", "off"], menuWash: ["full", "medium", "soft", "off"], titleArt: ["on", "medium", "soft", "off"], titleButtonStyle: ["auto", "racing", "flat"],
    pauseLayout: ["grid", "list", "compact", "wide", "sidebar"], pauseSide: ["centre", "left", "right"], pauseDim: ["full", "soft", "off"],
    hudBtnShape: ["round", "squircle", "square", "arch", "shield", "paddle-left", "paddle-right", "leaf"], hudProfile: ["minimal", "standard", "broadcast"], hudMetricsLayout: ["auto", "full", "timing", "driver", "compact"],
    hudMapVis: ["auto", "on", "off"], hudGapsVis: ["auto", "on", "off"], hudMirror: ["auto", "on", "off"],
    homeScene: ["auto", "garage", "night", "studio", "track", "pitlane", "static", "photo"], backgroundMotion: ["still", "ambient"],
    homeCamera: ["auto", "hero", "front", "side", "rear"],
  };
  // Visual RESET SCOPE writes this snapshot. Prefer SettingsDefaults when a key
  // is listed there so RESET restores the same shipped prefs a fresh install gets.
  const shipped = (k, d) => (typeof SettingsDefaults !== "undefined" && SettingsDefaults.has(k))
    ? SettingsDefaults.get(k) : d;
  const DEFAULTS = Object.freeze({ uiTheme: "dark", menuAccent: shipped("menuAccent", "ember"), hudAccent: "team", menuAccentHex: "#e10600", hudAccentHex: "#e10600",
    textSize: shipped("textSize", "normal"), uiContrast: shipped("uiContrast", "off"), cvdMode: "off", speedUnits: "kmh", menuHelp: "on", motion: null, uiScale: null,
    hudScale: null, hudBtnScale: null, hudBtnShape: null, hudBtnOpacity: null, hudPanelOpacity: null,
    titleIntro: "full", menuWash: "full", titleArt: "on", titleButtonStyle: "auto", titleLayout: null, hudLayout: null, dockLayout: null, screenPlacement: null,
    pauseLayout: "grid", pauseSide: "centre", pauseDim: "full",
    hudProfile: "standard", hudMetricsLayout: "full", hudMapVis: "on", hudGapsVis: "on", hudMirror: shipped("hudMirror", "auto"),
    lookPause: null, lookDatahub: null, lookSelect: null, lookRace: null, lookCareer: null, lookGarage: null, lookPopups: null, lookDesigner: null,
    homeScene: shipped("homeScene", "static"), backgroundMotion: shipped("backgroundMotion", "ambient"), homeCamera: shipped("homeCamera", "side") });
  // motion is NULLABLE: unset = follow the OS / touch auto comfort (CamComfort,
  // TitleFx); an explicit "on" would override both, so the Studio never pins it.
  const VISUAL_KEYS = Object.freeze(Object.keys(DEFAULTS));
  // Cosmetic presets must not replace readability, comfort, unit, size or layout
  // preferences (#5058): a preset value never names one of these keys, and a
  // screen look the preset names is merged into the current one, not replaced.
  const PRESET_PRESERVE = Object.freeze(["motion", "textSize", "uiScale", "uiContrast", "cvdMode", "speedUnits", "hudScale", "hudBtnScale", "hudBtnShape", "hudBtnOpacity", "hudPanelOpacity", "titleButtonStyle", "titleLayout", "hudLayout", "dockLayout", "screenPlacement", "pauseLayout", "pauseSide", "pauseDim"]);
  const LOOKS = { lookPause: "pause", lookDatahub: "datahub", lookSelect: "select", lookRace: "race", lookCareer: "career", lookGarage: "garage", lookPopups: "popups", lookDesigner: "designer" };
  const SCREEN_KEYS = Object.freeze({ home: ["titleIntro", "menuWash", "titleArt", "titleButtonStyle", "titleLayout", "homeScene", "backgroundMotion", "homeCamera"],
    pause: ["lookPause", "pauseLayout", "pauseSide", "pauseDim"], datahub: ["lookDatahub"], select: ["lookSelect"],
    career: ["lookCareer"], race: ["lookRace"], garage: ["lookGarage"],
    hud: ["hudLayout", "hudProfile", "hudMetricsLayout", "hudMapVis", "hudGapsVis", "hudMirror", "hudScale", "hudPanelOpacity", "hudAccent", "hudAccentHex"],
    "touch-controls": ["dockLayout", "hudBtnScale", "hudBtnShape", "hudBtnOpacity"],
    popups: ["lookPopups"] });
  const regionalLooks = { carsetup: "garage", "race-settings": "race", pausemenu: "pause" };
  let profileTarget = "home";
  const PRESETS = Object.freeze([
    { id: "classic", name: "CLASSIC", note: "Original motorsport style", values: { homeScene: "static" } },
    { id: "paddock", name: "TEAM PADDOCK", note: "Your team, your garage", values: { menuAccent: "team", hudAccent: "team", homeScene: "garage", backgroundMotion: "ambient", lookCareer: { density: "roomy" } } },
    { id: "broadcast", name: "BROADCAST", note: "Timing and race context", values: { menuAccent: "cyan", hudAccent: "cyan", hudProfile: "broadcast", homeScene: "night", backgroundMotion: "still", lookDatahub: { tabs: "underline", stripes: "on" } } },
    { id: "focus", name: "FOCUS", note: "Quiet menus, clear track", values: { homeScene: "static", hudProfile: "minimal", hudMetricsLayout: "compact", hudMapVis: "auto", hudGapsVis: "auto", titleIntro: "off", menuWash: "soft", titleArt: "soft" } },
    { id: "sunlight", name: "SUNLIGHT", note: "Bright, solid and readable", values: { homeScene: "static", uiTheme: "light", lookPopups: { dim: "solid" }, lookRace: { dim: "solid" }, lookCareer: { dim: "solid" } } },
    { id: "endurance", name: "ENDURANCE", note: "Forest-green surfaces, cream headings and amber controls", paletteOnly: true, values: { uiTheme: "endurance", menuAccent: "amber" } },
    { id: "drafting", name: "DRAFTING", note: "Blueprint-blue surfaces, ruled borders and cyan controls", paletteOnly: true, values: { uiTheme: "drafting", menuAccent: "cyan" } },
  ]);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const isObject = M4.isObj;
  function normalizeSnapshot(input) {
    const src = isObject(input) ? input : {}, out = {};
    for (const k of VISUAL_KEYS) {
      const v = src[k];
      if (ENUMS[k]) out[k] = ENUMS[k].includes(v) ? v : DEFAULTS[k];
      else if (k.endsWith("Hex")) out[k] = /^#[0-9a-f]{6}$/i.test(v || "") ? v.toLowerCase() : DEFAULTS[k];
      else if (k.endsWith("Scale") || k.endsWith("Opacity")) {
        // HUD_SCALE_MIN 70: css/hud.css .hud-label floors painted size at this zoom
        // (14×0.7 would be 9.8px without max(--fs-micro, --fs-micro/1.4/--hud-z)).
        const lo = k.endsWith("Opacity") ? 20 : k === "hudScale" ? 70 : 40, hi = k.endsWith("Opacity") ? 100 : k === "hudBtnScale" ? 300 : 200;
        out[k] = typeof v === "number" && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v)) * 4) / 4 : null;
      } else if (LOOKS[k]) out[k] = isObject(v) && typeof ScreenLooks !== "undefined" ? ScreenLooks.normalize(LOOKS[k], v) : null;
      else if (k === "hudLayout") out[k] = isObject(v) && v.v === 4 && typeof HudLayout !== "undefined" ? { v: 4, ...HudLayout.migrate(v) } : null;
      else if (k === "dockLayout") out[k] = isObject(v) && typeof DockLayout !== "undefined" ? DockLayout.normalize(v) : null;
      else if (k === "screenPlacement") out[k] = isObject(v) && typeof SettingsExport !== "undefined"
        ? SettingsExport.normalizePlacement(v, typeof ScreenRegions === "undefined" ? null : ScreenRegions) || null : null;
      else if (k === "titleLayout") {
        out[k] = null;
        if (isObject(v) && typeof TitleLayout !== "undefined") {
          // v1 shared one shape. In v2 an absent orientation must keep following the device.
          for (const shape of ["wide", "tall"]) {
            const layout = v.v === 2 ? v[shape] : v;
            if (isObject(layout)) (out[k] ||= { v: 2 })[shape] = TitleLayout.normalize(layout);
          }
        }
      }
    }
    return out;
  }
  function snapshot() { const out = {}; for (const k of VISUAL_KEYS) out[k] = store.get(k, DEFAULTS[k]); return normalizeSnapshot(out); }
  let hooks = {}, ui = null, previewPage = "home", previewShape = "desktop", scope = "global", selectedProfile = "", activePreset = "";
  let muted = false, pending = 0, last = snapshot(), previewSceneKey = "";
  const undoStack = [], sceneListeners = [];
  let photoRows = [], photoGeneration = 0, photoPanelVisible = false;
  function say(message) { if (ui) ui.status.textContent = message; }
  function invoke(name, ...args) { try { if (typeof hooks[name] === "function") return hooks[name](...args); } catch (e) { Log.warn("ui", "Appearance " + name + ": " + e.message); say("Your appearance is saved; the scene preview could not refresh. Try another scene."); } }
  function scene() { const mode = store.get("homeScene", "static"), motion = store.get("backgroundMotion", "ambient"); return { mode: ENUMS.homeScene.includes(mode) ? mode : DEFAULTS.homeScene, motion: motion === "ambient" ? "ambient" : "still" }; }
  function homeCamera() { const value = store.get("homeCamera", "side"); return ENUMS.homeCamera.includes(value) ? value : "side"; }
  function setHomeCamera(value) { const next = snapshot(); next.homeCamera = value; return applySnapshot(next); }
  function effectiveSceneMotion() {
    const s = scene();
    const os = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return s.motion === "ambient" && !os && (typeof TitleFx === "undefined" || TitleFx.mode() !== "reduce") ? "ambient" : "still";
  }
  function sceneChanged(force = false) {
    const value = scene(), key = value.mode + ":" + value.motion + ":" + effectiveSceneMotion() + ":" + homeCamera();
    if (!force && key === previewSceneKey) return;
    previewSceneKey = key;
    for (const fn of sceneListeners) { try { fn(value); } catch (e) { Log.warn("ui", "Appearance scene listener: " + e.message); } }
    if (ui) { if (["static", "photo"].includes(value.mode)) ui.preview.style.removeProperty("--studio-scene-image"); invoke("previewScene", value, ui.preview); }
  }
  function onSceneChange(fn) { if (typeof fn !== "function") return () => {}; sceneListeners.push(fn); return () => { const i = sceneListeners.indexOf(fn); if (i >= 0) sceneListeners.splice(i, 1); }; }
  function remember(before) { if (JSON.stringify(before) === JSON.stringify(snapshot())) return false; undoStack.push(clone(before)); if (undoStack.length > 30) undoStack.shift(); activePreset = ""; last = snapshot(); return true; }
  function refreshOwners(values) {
    if (typeof AppearanceOpts !== "undefined" && AppearanceOpts.restore) AppearanceOpts.restore(values);
    if (typeof TitleFx !== "undefined") { TitleFx.apply(); TitleFx.wireRows(); }
    if (typeof TitleLayout !== "undefined") { TitleLayout.apply(); TitleLayout.build(); }
    if (typeof PauseOpts !== "undefined") { PauseOpts.apply(); PauseOpts.wireRows(); }
    if (typeof ScreenLooks !== "undefined") { ScreenLooks.apply(); ScreenLooks.refresh(); }
    if (typeof HudLayout !== "undefined") HudLayout.apply();
    invoke("applyVisuals", values);
    sceneChanged();
  }
  function keysFor(chosenScope) {
    if (chosenScope !== "screen") return VISUAL_KEYS;
    const id = profileTarget;
    if (id === "trackdesigner") return ["lookDesigner"];
    return SCREEN_KEYS[regionalLooks[id] || id] || [];
  }
  function layoutOnly(chosenScope) {
    return chosenScope === "screen" && keysFor(chosenScope).every(key => PRESET_PRESERVE.includes(key));
  }
  function placementTarget() {
    return profileTarget === "home" ? "home-style" : profileTarget;
  }
  function applySnapshot(value, options = {}) {
    const next = normalizeSnapshot(value), before = snapshot(), keys = keysFor(options.scope || "global");
    if (options.scope === "screen" && (next.screenPlacement || before.screenPlacement)) {
      const screens = { ...(before.screenPlacement && before.screenPlacement.screens) };
      const id = placementTarget();
      const selected = next.screenPlacement && next.screenPlacement.screens[id];
      if (selected) screens[id] = selected;
      else delete screens[id];
      next.screenPlacement = Object.keys(screens).length ? { v: 1, screens } : null;
    }
    let durable = true;
    clearTimeout(pending); muted = true;
    // Only keys whose value actually changes are written: an untouched key stays
    // unset (it keeps following SettingsDefaults), and a null motion REMOVES the
    // key instead of pinning "on". One store.batch (#7924 m4): subscribers see each key once, after every key landed,
    // then one summary; `options.prelude` (syncShape's shapes write) joins it, all inside the muted window.
    try {
      batch(() => {
        if (options.prelude) options.prelude();
        for (const k of options.scope === "screen" ? [...keys, "screenPlacement"] : keys) {
          if (JSON.stringify(before[k]) === JSON.stringify(next[k])) continue;
          if (store.set(k, k === "motion" && next[k] === null ? undefined : clone(next[k])) === false) durable = false;
        }
      });
      refreshOwners(snapshot());
    }
    finally { muted = false; }
    if (options.history !== false) remember(before);
    last = snapshot(); if (options.render !== false) render();
    return { ok: true, durable };
  }
  function applyPreset(id, chosenScope = scope) {
    const p = PRESETS.find((v) => v.id === id); if (!p || layoutOnly(chosenScope) || (p.paletteOnly && chosenScope === "screen")) return false;
    const current = snapshot(), next = Object.assign({}, p.paletteOnly ? current : DEFAULTS, p.values);
    for (const key of PRESET_PRESERVE) next[key] = current[key];
    for (const key in LOOKS) next[key] = p.values[key] ? Object.assign({}, current[key], p.values[key]) : current[key];
    const result = applySnapshot(next, { scope: chosenScope, render: false });
    activePreset = id; render(); say(p.name + " applied to " + (chosenScope === "screen" ? pageLabel() : "all visual settings") + (result.durable ? "." : " for this session; browser storage is unavailable.")); return true;
  }
  function setScene(mode, motion) {
    const next = snapshot(); if (mode !== undefined) next.homeScene = mode; if (motion !== undefined) next.backgroundMotion = motion;
    return applySnapshot(next);
  }
  function durabilityNote(result) { return result.durable ? "." : " for this session; browser storage is unavailable."; }
  function undo() { const previous = undoStack.pop(); if (!previous) return false; activePreset = ""; const result = applySnapshot(previous, { history: false }); say("Previous visual settings restored" + durabilityNote(result)); return true; }
  function reset(chosenScope = scope) { const result = applySnapshot(DEFAULTS, { scope: chosenScope, render: false }); activePreset = ""; render(); say((chosenScope === "screen" ? pageLabel() : "All visual settings") + " reset" + durabilityNote(result) + " Undo restores your previous choices."); }
  function normalizeProfiles(raw) {
    if (!Array.isArray(raw)) return [];
    const ids = new Set();
    return raw.slice(0, 12).filter((p) => isObject(p) && typeof p.id === "string" && /^[a-z0-9-]{1,64}$/i.test(p.id) && typeof p.name === "string" && p.name.trim() && !ids.has(p.id) && ids.add(p.id))
      .map((p) => {
        const values = normalizeSnapshot(p.values);
        // Profiles saved before layout capture leave these devices and screens as configured.
        for (const k of ["hudLayout", "dockLayout", "hudBtnShape", "screenPlacement"]) if (!Object.hasOwn(p.values || {}, k)) delete values[k];
        return { id: p.id, name: p.name.trim().slice(0, 40), values };
      });
  }
  function profiles() { return normalizeProfiles(store.get(PROFILE_KEY, [])); }
  function writeProfiles(rows) {
    const result = store.write ? store.write(PROFILE_KEY, rows) : { ok: true, durable: store.set(PROFILE_KEY, rows) !== false };
    say(result.durable ? "Appearance profile saved." : "Profile saved for this session. Browser storage could not save it for your next visit."); render(); return result;
  }
  function saveProfile(name, id) {
    const label = String(name || "").trim().slice(0, 40); if (!label) { say("Give your profile a name first."); return { ok: false, reason: "name" }; }
    const rows = profiles(), at = rows.findIndex((p) => p.id === id);
    if (at < 0 && rows.length >= 12) { say("You have 12 profiles. Select one to update, or delete one first."); return { ok: false, reason: "limit" }; }
    let newId = id; if (at < 0) { let n = 1; while (rows.some((p) => p.id === "profile-" + n)) n++; newId = "profile-" + n; }
    const row = { id: newId, name: label, values: snapshot() }; if (at < 0) rows.push(row); else rows[at] = row;
    selectedProfile = newId; return writeProfiles(rows);
  }
  function loadProfile(id, chosenScope = scope) { const p = profiles().find((r) => r.id === id); if (!p) return false; selectedProfile = id; const result = applySnapshot({ ...snapshot(), ...p.values }, { scope: chosenScope }); say(p.name + " applied to " + (chosenScope === "screen" ? pageLabel() : "all visual settings") + durabilityNote(result)); return true; }
  function deleteProfile(id) { const rows = profiles(); if (!rows.some((p) => p.id === id)) return false; selectedProfile = ""; const result = writeProfiles(rows.filter((p) => p.id !== id)); say(result.durable ? "Profile deleted. Your current appearance stays in place." : "Profile deleted for this session. Browser storage could not save that change for your next visit."); return true; }
  function attach(value) { hooks = value || {}; invoke("applyVisuals", snapshot()); sceneChanged(); }
  function setPreviewFrame(url) {
    if (!ui || typeof url !== "string" || !/^(data:image\/(png|jpeg|webp);base64,|blob:)/.test(url)) return false;
    ui.preview.style.setProperty("--studio-scene-image", 'url("' + url.replace(/["\\\n\r]/g, "") + '")'); return true;
  }
  const pageLabel = () => ui && Array.from(ui.scopeTarget.children).find(option => option.value === profileTarget)?.textContent || "Home";
  function node(tag, cls, text) { const e = document.createElement(tag); if (cls) e.dataset.as = cls.replace(/^as-/, ""); if (text != null) e.textContent = text; return e; }
  function button(text, fn, cls) { const e = node("button", cls, text); e.type = "button"; e.addEventListener("click", fn); return e; }
  function group(host, title) { const box = node("section", "as-box"); box.appendChild(node("h3", "as-heading", title)); host.appendChild(box); return box; }
  function choice(host, label, key, values) {
    const row = node("div", "as-row"), text = node("span", "as-label", label), controls = node("div", "as-segment");
    // Stable search target for Settings › FIND A SETTING.  The studio is
    // built lazily, so the search descriptor is registered after this DOM
    // exists rather than pointing at an absent static shell node.
    controls.id = "as-" + key;
    const list = []; controls.setAttribute("role", "group"); controls.setAttribute("aria-label", label);
    for (const [id, name] of values) { const b = button(name, () => { const v = snapshot(); v[key] = id; applySnapshot(v); }); controls.appendChild(b); list.push({ id, b }); }
    row.append(text, controls); host.appendChild(row); ui.choices.push({ key, list }); return row;
  }
  function previewContent(s) {
    const body = ui.preview; body.replaceChildren();
    body.appendChild(node("div", "as-preview-brand", "APEX 26"));
    const plate = node("div", "as-preview-content");
    if (previewPage === "home") { for (const name of ["RACE", "WATCH", "GARAGE", "SETTINGS"]) plate.appendChild(node("div", "as-preview-door", name)); }
    else if (previewPage === "career") { plate.append(node("h3", "", "DRIVER CAREER"), node("p", "", "NEXT RACE · MONZA"), node("div", "as-preview-door", "CONTINUE WEEKEND"), node("p", "", "DEVELOPMENT     TEAM     SEASON")); }
    else if (previewPage === "race") { plate.append(node("h3", "", "RACE SETTINGS"), node("p", "", "MONZA · GRAND PRIX")); for (const name of ["WEEKEND     RACE", "WEATHER     DRY", "LAPS     12", "START RACE"]) plate.appendChild(node("div", "as-preview-door", name)); }
    else if (previewPage === "pause") { plate.append(node("h3", "", "PAUSED")); for (const name of ["RESUME", "RESTART", "SETTINGS", "QUIT"]) plate.appendChild(node("div", "as-preview-door", name)); }
    else if (previewPage === "datahub") { plate.append(node("h3", "", "F1 DATA HUB"), node("p", "", "LAP ANALYSIS     TYRES     TELEMETRY")); for (const name of ["SECTOR TIMES", "SPEED TRACE", "RACE PACE"]) plate.appendChild(node("div", "as-preview-door", name)); }
    else if (previewPage === "select") { plate.append(node("h3", "", "TRACK SELECTOR"), node("p", "", "CLASSICS     SEASON")); for (const name of ["MONZA", "SUZUKA", "MONACO"]) plate.appendChild(node("div", "as-preview-door", name)); }
    else if (previewPage === "garage") { plate.append(node("h3", "", "GARAGE"), node("p", "", "CAR SETUP")); for (const name of ["ENGINE", "AERO", "CHASSIS", "LIVERY"]) plate.appendChild(node("div", "as-preview-door", name)); }
    else if (previewPage === "hud") {
      plate.append(node("h3", "", s.hudProfile.toUpperCase() + " HUD"), node("div", "as-preview-door", "P3     LAP 4 / 12"), node("div", "as-preview-speed", s.speedUnits === "mph" ? "178 MPH" : "287 KM/H"));
      if (s.hudGapsVis !== "off" && s.hudProfile !== "minimal") plate.appendChild(node("p", "", "P2 NOR +1.2     P4 LEC −0.8"));
      if (s.hudMetricsLayout !== "compact") plate.appendChild(node("p", "", s.hudMetricsLayout === "timing" ? "S1 28.412     S2 31.090" : "TYRES 82%     ENERGY 64%"));
    } else { plate.append(node("h3", "", "RACE RESULTS")); for (const name of ["1   NORRIS", "2   VERSTAPPEN", "3   YOU · +8 POSITIONS"]) plate.appendChild(node("div", "as-preview-door", name)); plate.appendChild(node("p", "", "CONTINUE")); }
    body.appendChild(plate); body.dataset.screen = previewPage;
    const lookKey = ({ pause: "lookPause", datahub: "lookDatahub", select: "lookSelect", career: "lookCareer", race: "lookRace", garage: "lookGarage", popups: "lookPopups" })[previewPage], look = lookKey && s[lookKey];
    plate.style.borderRadius = look && look.corners === "sharp" ? "0" : look && look.corners === "pill" ? "var(--r-lg)" : "var(--r-md)";
    plate.style.textAlign = look && look.head === "centre" ? "center" : "left";
    plate.style.setProperty("--preview-density", look && look.density === "tight" ? ".7" : look && look.density === "roomy" ? "1.3" : "1");
    body.dataset.scene = s.homeScene; body.dataset.motion = effectiveSceneMotion();
    body.style.setProperty("--preview-panel-opacity", s.uiContrast === "high" ? 1 : (s.hudPanelOpacity || 100) / 100);
    body.style.setProperty("--preview-hud-accent", typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "var(--accent)" : "var(--accent)");
  }
  function renderScope() {
    const regional = scope === "screen";
    const wheel = regional && profileTarget === "wheel";
    const placementOnly = layoutOnly(scope);
    ui.scopeGlobal.setAttribute("aria-pressed", String(!regional));
    ui.scopeScreen.setAttribute("aria-pressed", String(regional));
    ui.scopeTarget.disabled = !regional;
    ui.scopeTargetRow.hidden = !regional;
    ui.reset.textContent = regional ? "Reset " + pageLabel() : "Reset all appearance";
    ui.reset.disabled = wheel;
    ui.load.disabled = !selectedProfile || wheel;
    ui.scopeNote.textContent = !regional
      ? "Applies to all screens. Profiles can include menu layouts, race HUD, touch controls and readability."
      : wheel ? "The phone wheel saves on the controller. Open Arrange Phone wheel to manage its layout."
      : (placementOnly ? "Only the saved arrangement for " : "Only appearance and layout for ") + pageLabel() + " will change.";
  }
  function render() {
    if (!ui) return; const s = snapshot();
    for (const c of ui.choices) for (const { id, b } of c.list) b.setAttribute("aria-pressed", String(s[c.key] === id));
    for (const { id, b } of ui.presets) b.setAttribute("aria-pressed", String(activePreset === id));
    for (const { id, b } of ui.pages) b.setAttribute("aria-pressed", String(previewPage === id));
    for (const { id, b } of ui.shapes) b.setAttribute("aria-pressed", String(previewShape === id));
    ui.previewWrap.dataset.shape = previewShape;
    ui.undo.disabled = !undoStack.length; ui.delete.disabled = !selectedProfile; ui.load.disabled = !selectedProfile;
    renderScope();
    const rows = profiles(); ui.profileSelect.replaceChildren(); const empty = node("option", "", "New profile"); empty.value = ""; ui.profileSelect.appendChild(empty);
    for (const row of rows) { const opt = node("option", "", row.name); opt.value = row.id; ui.profileSelect.appendChild(opt); }
    ui.profileSelect.value = selectedProfile;
    ui.sceneNote.textContent = s.backgroundMotion === "ambient" && effectiveSceneMotion() === "still" ? "Background motion is paused by reduced motion. Your ambient preference is saved." : "Background motion is separate from menu transitions. Auto camera and mixed environments vary between Home visits. Static and photo backgrounds remain still.";
    previewContent(s);
    ui.photoBox.hidden = s.homeScene !== "photo";
    const visible = photoPickerOpen();
    if (visible && !photoPanelVisible) refreshPhotos();
    else if (!visible && photoPanelVisible) { photoGeneration++; ui.photoBox.removeAttribute("aria-busy"); }
    photoPanelVisible = visible;
  }
  function photoPickerOpen() {
    const panel = document.getElementById("pm-panel-appearance"), settings = document.getElementById("pmsettings");
    return !!ui && !panel.hidden && (!settings || !settings.hidden) && scene().mode === "photo";
  }
  function photoSelection() {
    const row = photoRows.find((p) => p.id === ui.photoSelect.value);
    ui.photoChoose.disabled = !row; ui.photoPreview.hidden = !row;
    if (row) { ui.photoPreview.src = row.thumb; ui.photoPreview.alt = "Preview: " + row.title; }
    else { ui.photoPreview.removeAttribute("src"); ui.photoPreview.alt = "Saved photo preview"; }
  }
  async function refreshPhotos() {
    if (!photoPickerOpen()) return;
    const generation = ++photoGeneration, selected = ui.photoSelect.value;
    ui.photoChoose.disabled = true; ui.photoSelect.disabled = true;
    ui.photoNote.textContent = "Loading saved photos…"; ui.photoBox.setAttribute("aria-busy", "true");
    try {
      if (typeof PhotoStudio === "undefined" || typeof PhotoStudio.album !== "function") throw new Error("Photo library unavailable");
      const rows = await PhotoStudio.album();
      if (generation !== photoGeneration || !photoPickerOpen()) return;
      const seen = new Set();
      photoRows = (Array.isArray(rows) ? rows : []).filter((p) => p && typeof p.id === "string" && !seen.has(p.id)
        && typeof p.thumb === "string" && /^data:image\/(jpeg|png);base64,/.test(p.thumb) && p.thumb.length < 240000 && seen.add(p.id))
        .slice(0, 6).map((p) => ({ id: p.id, title: String(p.title || "Saved photo").slice(0, 80), thumb: p.thumb, background: p.background, aspect: +p.aspect || 0 }));
      ui.photoSelect.replaceChildren();
      const placeholder = node("option", "", "Select a saved photo"); placeholder.value = ""; ui.photoSelect.appendChild(placeholder);
      for (const row of photoRows) { const option = node("option", "", row.title); option.value = row.id; ui.photoSelect.appendChild(option); }
      ui.photoSelect.value = photoRows.some((p) => p.id === selected) ? selected : "";
      ui.photoSelect.disabled = !photoRows.length; photoSelection();
      ui.photoNote.textContent = photoRows.length ? "Preview a saved photo, then choose it as your menu background." : "No saved photos yet. Open Photo Studio to import or capture a photo, then save it.";
    } catch (_) {
      if (generation !== photoGeneration || !photoPickerOpen()) return;
      photoRows = []; ui.photoSelect.replaceChildren(); ui.photoSelect.value = ""; photoSelection();
      ui.photoNote.textContent = "Saved photos could not load. Try Refresh, or open Photo Studio to import a photo.";
    } finally { if (generation === photoGeneration) ui.photoBox.removeAttribute("aria-busy"); }
  }
  function choosePhoto() {
    const row = photoRows.find((p) => p.id === ui.photoSelect.value);
    if (!row || !photoPickerOpen() || ui.photoChoose.disabled) return;
    let saved = false;
    try { saved = typeof PhotoStudio !== "undefined" && PhotoStudio.setBackground(row.background || row.thumb, PhotoStudio.slotFor && PhotoStudio.slotFor(row.aspect)); } catch (_) { /* Preserve the current scene on storage failure. */ }
    if (!saved) { ui.photoNote.textContent = "Background could not be saved. Your current background stays in place; try again or import through Photo Studio."; return; }
    setScene("photo"); sceneChanged(true);
    ui.photoNote.textContent = row.title + " chosen as your menu background.";
  }
  function initUI() {
    if (ui || typeof document === "undefined") return;
    const panel = document.getElementById("pm-panel-appearance"); if (!panel) return;
    Log.info("ui", "AppearanceStudio.initUI");
    ui = { choices: [], presets: [], pages: [], shapes: [] };
    const studio = node("div", "as-studio"), controls = node("div", "as-controls"), previewSide = node("section", "as-preview-side");
    const nav = node("nav", "as-segment"), themes = node("section", "as-themes"), layouts = node("section", "as-layouts"), profilePanel = node("section", "as-profiles");
    studio.id = "appearance-studio";
    layouts.id = "appearance-screen-layouts";
    nav.setAttribute("aria-label", "Appearance sections");
    const sections = [{view:themes, id:"themes", label:"Themes"}, {view:layouts, id:"screen-layouts", label:"Screen layouts"},
      {view:profilePanel, id:"profiles", label:"Profiles"}];
    const sectionsByButton = sections.map(({view, id, label}) => {
      const tab = button(label, () => selectSection(view));
      tab.id = "appearance-show-" + id;
      view.id ||= "appearance-" + id;
      view.setAttribute("aria-labelledby", tab.id);
      view.setAttribute("data-settings-section", "");
      view.addEventListener("apex:settings-reveal", () => selectSection(view));
      tab.setAttribute("aria-controls", view.id);
      nav.appendChild(tab);
      return {view, tab};
    });
    function selectSection(active) {
      for (const {view, tab} of sectionsByButton) {
        view.hidden = view !== active;
        tab.setAttribute("aria-pressed", String(!view.hidden));
      }
    }
    selectSection(themes);
    themes.append(controls, previewSide);
    studio.append(nav, themes, layouts, profilePanel);
    panel.prepend(studio); panel.dataset.appearanceStudio = "on";
    const gallery = group(controls, "THEME PRESET · ALL SCREENS"), presets = node("div", "as-preset-list"); gallery.appendChild(presets);
    for (const p of PRESETS) { const b = button("", () => applyPreset(p.id, "global")); b.dataset.preset = p.id; b.append(node("span", "as-preset-art"), node("strong", "", p.name)); b.title = p.note; presets.appendChild(b); ui.presets.push({ id: p.id, b }); }
    const profile = group(profilePanel, "APPEARANCE PROFILE"), names = node("div", "as-profile-row"); ui.profileSelect = node("select"); ui.profileSelect.setAttribute("aria-label", "Saved appearance profiles"); ui.name = node("input"); ui.name.type = "text"; ui.name.maxLength = 40; ui.name.placeholder = "Name your appearance"; ui.name.setAttribute("aria-label", "Appearance profile name");
    ui.profileSelect.addEventListener("change", () => { selectedProfile = ui.profileSelect.value; const p = profiles().find((r) => r.id === selectedProfile); ui.name.value = p ? p.name : ""; render(); });
    ui.load = button("APPLY PROFILE", () => loadProfile(selectedProfile)); ui.load.id = "ap-profile-apply";
    const save = button("SAVE PROFILE", () => saveProfile(ui.name.value, selectedProfile));
    const newProfile = button("SAVE AS NEW", () => saveProfile(ui.name.value));
    ui.delete = button("DELETE", () => deleteProfile(selectedProfile)); ui.delete.id = "ap-profile-delete";
    const profileRow = node("div", "as-profile-row");
    profileRow.appendChild(ui.profileSelect);
    profile.appendChild(profileRow);
    const manage = node("details", "");
    const manageSummary = node("summary", "", "Manage saved profiles");
    manageSummary.className = "adv-more-btn";
    names.append(ui.name, save, newProfile, ui.delete);
    manage.append(manageSummary, names);
    const scopeRow = node("div", "as-profile-row"), targetRow = node("label", "as-profile-row", "Profile target ");
    ui.scopeGlobal = button("All screens", () => { scope = "global"; render(); });
    ui.scopeScreen = button("This screen", () => { scope = "screen"; render(); });
    ui.scopeTarget = node("select", "");
    ui.scopeTarget.id = "appearance-profile-target";
    const homeTarget = node("option", "", "Home");
    homeTarget.value = "home";
    ui.scopeTarget.appendChild(homeTarget);
    ui.scopeTarget.addEventListener("change", () => { profileTarget = ui.scopeTarget.value; render(); });
    targetRow.appendChild(ui.scopeTarget);
    ui.scopeTargetRow = targetRow;
    ui.undo = button("Undo", undo); ui.reset = button("Reset all appearance", () => reset());
    ui.reset.id = "appearance-profile-reset";
    scopeRow.setAttribute("role", "group");
    scopeRow.setAttribute("aria-label", "Profile scope");
    scopeRow.append(ui.scopeGlobal, ui.scopeScreen);
    const actions = node("div", "as-profile-row");
    actions.append(ui.load, ui.undo, ui.reset);
    ui.scopeNote = node("p", "as-note");
    ui.scopeNote.id = "appearance-profile-scope-detail";
    ui.load.setAttribute("aria-describedby", ui.scopeNote.id);
    ui.reset.setAttribute("aria-describedby", ui.scopeNote.id);
    profile.append(scopeRow, targetRow, actions, ui.scopeNote, manage);
    // ONE HOME (#2846): the shell's own rows (index.html #pm-appearance-menu /
    // #pm-appearance-hud, wired by appearance-opts.js and scale.js) are the only
    // copy of theme, accents, sizes and contrast; the studio adopts them rather
    // than building second rows. HUD style / size / layout and reduce motion
    // live on HUD & CAMERA and ACCESSIBILITY: the studio jumps there.
    const adopt = (box, id) => { const home = document.querySelector("#" + id); if (home) box.appendChild(home); return home; };
    const jump = (box, text, page, target) => { const b = node("button", "as-jump", text + " \u203a"); b.className = "adv-more-btn"; b.type = "button"; b.dataset.settingsJump = page; b.dataset.jumpTarget = target; box.appendChild(b); };
    const menu = group(controls, "MENU CUSTOMIZATION"); menu.id = "ap-menu-customization";
    // Reuse the real editor door: its owner keeps Home-only gating, Escape
    // and focus restoration, including after the door moves out of its fold.
    if (typeof TitleLayout !== "undefined" && TitleLayout.build) TitleLayout.build();
    const editMenu = adopt(layouts, "pm-tl-edit"); if (editMenu) editMenu.textContent = "Edit Home layout";
    adopt(layouts, "pm-layoutpreset-box");
    if (typeof TitleFx !== "undefined" && TitleFx.wireRows) TitleFx.wireRows();
    const styleRow = adopt(menu, "pm-titlebuttonstyle"); if (styleRow) styleRow.dataset.studioHome = "title";
    adopt(menu, "pm-titlebuttonstyle-help");
    const titleScreen = adopt(menu, "pm-titlescreen"); if (titleScreen) titleScreen.dataset.studioHome = "title";
    adopt(menu, "pm-appearance-menu");
    jump(menu, "REDUCE MOTION is in ACCESSIBILITY", "a11y", "pm-motion-sel");
    const hud = group(controls, "RACE HUD"); adopt(hud, "pm-appearance-hud"); jump(hud, "HUD STYLE is in HUD & CAMERA", "display", "pm-hudprofile-sel"); jump(hud, "HUD SIZE is in HUD & CAMERA", "display", "pm-hudscale"); jump(hud, "HUD LAYOUT is in HUD & CAMERA", "display", "pm-hudmetrics-sel");
    const sceneBox = group(controls, "SCENE · HOME"); choice(sceneBox, "Scene", "homeScene", [["auto", "Mix environments"], ["garage", "Garage"], ["night", "Night garage"], ["studio", "Studio"], ["track", "Circuit"], ["pitlane", "Pit lane"], ["static", "Static"], ["photo", "My photo"]]); choice(sceneBox, "Home camera", "homeCamera", [["auto", "Auto"], ["hero", "Hero"], ["front", "Front"], ["side", "Side"], ["rear", "Rear"]]); choice(sceneBox, "Background motion", "backgroundMotion", [["still", "Off"], ["ambient", "On"]]); ui.sceneNote = node("p", "as-note");
    const photoDoor = button("PHOTO STUDIO & MY BACKGROUND", () => {
      if (hooks.openPhoto) hooks.openPhoto(photoDoor);
      else say("Photo Studio becomes available after the game finishes loading.");
    });
    sceneBox.append(ui.sceneNote, photoDoor);
    ui.photoBox = node("section", "as-photo-picker"); ui.photoBox.setAttribute("aria-label", "Saved menu background photos");
    ui.photoSelect = node("select"); ui.photoSelect.id = "ap-photo-select"; ui.photoSelect.setAttribute("aria-label", "Saved photo"); ui.photoSelect.addEventListener("change", photoSelection);
    ui.photoPreview = node("img", "as-photo-preview"); ui.photoPreview.alt = "Saved photo preview"; ui.photoPreview.hidden = true;
    ui.photoChoose = button("CHOOSE PHOTO", choosePhoto); ui.photoChoose.id = "ap-photo-choose"; ui.photoChoose.disabled = true;
    const photoActions = node("div", "as-profile-row"); photoActions.append(ui.photoSelect, ui.photoChoose, button("REFRESH PHOTOS", refreshPhotos));
    ui.photoNote = node("p", "as-note"); ui.photoNote.setAttribute("role", "status"); ui.photoNote.setAttribute("aria-live", "polite");
    ui.photoBox.append(node("h3", "as-heading", "SAVED PHOTOS"), photoActions, ui.photoPreview, ui.photoNote); sceneBox.appendChild(ui.photoBox);
    const tools = node("div", "as-preview-toolbar"), pages = node("div", "as-segment"); pages.setAttribute("role", "group"); pages.setAttribute("aria-label", "Preview screen");
    for (const [id, name] of [["home", "HOME"], ["pause", "PAUSE"], ["datahub", "DATA HUB"], ["select", "TRACK SELECTOR"], ["career", "CAREER"], ["race", "RACE SETUP"], ["garage", "GARAGE"], ["hud", "HUD"], ["popups", "POPUP"]]) { const b = button(name, () => { previewPage = id; render(); }); pages.appendChild(b); ui.pages.push({ id, b }); }
    const shapes = node("div", "as-segment"); shapes.setAttribute("role", "group"); shapes.setAttribute("aria-label", "Preview device"); for (const [id, name] of [["desktop", "Desktop"], ["phone", "Phone"]]) { const b = button(name, () => { previewShape = id; render(); }); shapes.appendChild(b); ui.shapes.push({ id, b }); }
    tools.append(pages, shapes); ui.previewWrap = node("div", "as-preview-wrap"); ui.preview = node("div", "as-preview"); ui.preview.setAttribute("aria-label", "Illustrative appearance preview"); ui.previewWrap.appendChild(ui.preview); previewSide.append(tools, ui.previewWrap, node("p", "as-note", "Choose a screen to preview the theme."));
    window.AppearanceArrangementPicker?.attach(layouts);
    ui.status = node("p", "as-status"); ui.status.setAttribute("role", "status"); ui.status.setAttribute("aria-live", "polite"); studio.appendChild(ui.status);
    const advanced = node("details", "as-advanced"), sum = node("summary", "", "ADVANCED · GLOBAL & PER-SCREEN CUSTOMISATION"), body = node("div"); advanced.append(sum, body); panel.appendChild(advanced);
    for (const child of [...panel.children]) if (child !== studio && child !== advanced) body.appendChild(child);
    // The adopted shell rows (data-studio-home) record undo like any other fold.
    const own = (t) => studio.contains(t) && !(t.closest && t.closest("[data-studio-home]"));
    panel.addEventListener("input", (e) => { if (own(e.target)) return; clearTimeout(pending); pending = setTimeout(() => { const changed = remember(last); last = snapshot(); if (changed) render(); }, 350); });
    panel.addEventListener("click", (e) => { if (own(e.target)) return; queueMicrotask(() => { const changed = remember(last); last = snapshot(); if (changed) render(); }); });
    if (store.subscribe) store.subscribe((change) => { if (!muted && VISUAL_KEYS.includes(change.key)) { clearTimeout(pending); pending = setTimeout(() => { const changed = remember(last); last = snapshot(); if (changed) render(); if (["homeScene", "homeCamera", "backgroundMotion", "motion"].includes(change.key)) sceneChanged(); }, 80); } });
    if (typeof MutationObserver !== "undefined") {
      const settings = document.getElementById("pmsettings");
      let openGen = 0;
      // Defer render + garage preview off the click stack: sceneChanged →
      // previewScene used to call stopHome/beginHome synchronously and freeze
      // the tab before the Appearance sheet could paint.
      const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame
        : (fn) => setTimeout(fn, 0);
      const visible = () => {
        if (panel.hidden || (settings && settings.hidden)) {
          photoGeneration++; photoPanelVisible = false; ui.photoBox.removeAttribute("aria-busy");
          openGen++;
          panel.removeAttribute("aria-busy");
          // Drop a pending input/store debounce so render()/sceneChanged() cannot
          // run after Appearance (or Settings) has closed.
          clearTimeout(pending); pending = 0;
          if (typeof ScreenLooks !== "undefined") ScreenLooks.endPeek();
          return;
        }
        if (!settings || settings.hidden) return;
        const gen = ++openGen;
        panel.setAttribute("aria-busy", "true");
        raf(() => raf(() => {
          if (gen !== openGen || panel.hidden || settings.hidden) return;
          try { render(); sceneChanged(true); }
          finally { if (gen === openGen) panel.removeAttribute("aria-busy"); }
        }));
      };
      const observer = new MutationObserver(visible); observer.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
      if (settings) observer.observe(settings, { attributes: true, attributeFilter: ["hidden"] });
      // A cold Appearance visit mounts after navigation has already revealed
      // its panel, so the observer cannot see that first hidden transition.
      if (settings && !settings.hidden && !panel.hidden) visible();
    }
    render();
  }
  // #4529 PORTRAIT & LANDSCAPE watch lives on the FULL stub (appearance-studio.js):
  // SEPARATE must swap without opening APPEARANCE. afterShapeSwap clears undo + repaints.
  function afterShapeSwap() { undoStack.length = 0; render(); }
  const shapeNow = () => { const s = typeof document !== "undefined" && document.body ? document.body.getAttribute("data-shape") : null; return s === "tall" || s === "wide" ? s : null; };
  return Object.freeze({ PROFILE_KEY, DEFAULTS, VISUAL_KEYS, SCREEN_KEYS, PRESETS, PRESET_PRESERVE, normalizeSnapshot, snapshot, scene, homeCamera, setHomeCamera, effectiveSceneMotion, setScene, onSceneChange,
    applySnapshot, applyPreset, undo, reset, profiles, normalizeProfiles, saveProfile, loadProfile, deleteProfile, shapeNow, attach, setPreviewFrame, notify: say, initUI, afterShapeSwap });
})();
Object.freeze(AppearanceStudioBody);
