/* Find settings by player terms. Navigation only: never writes a preference. */
const SettingsSearch = (function () {
  "use strict";
  // Display order (#7923 m17, #6545 P4). A string "id#target" names a SPEC row's `search:` tuple
  // [id, label, page, aliases] (a setting's words live with its schema row, SettingsExport.SPEC) and
  // the #pmsettings control it lands on: the DOM id stays here, with the panel's owner, never on SPEC
  // (tests/unit/dom-ownership.test.mjs). An array is a NAV_ONLY row: a panel, tool or action with no
  // settings key of its own. A SPEC search row this list does not name is not searchable
  // (settings-search-catalog.test.mjs fails). Order is behaviour: find() lists rows in this order and
  // keeps the first row per page#target.
  const ORDER = [
    "steering#pm-steer-sel", "steering-return#pm-steerreturn", "gears#pm-gears-sel", "aero#pm-aero-sel", "keys#pm-keys", "pad#pm-pad", "coach#pm-coach-sel", "brake-cue#pm-linebrakecue-sel",
    ["pit", "Next pit-stop tyres", "strategy", "pm-pit-choice-sel", "compound tires strategy"],
    "hud#pm-hudprofile-sel", "hud-size#pm-hudscale",
    ["arrange-hud", "Arrange HUD", "display", "pm-hud-arrange", "move resize align panels race display"],
    ["arrange-controls", "Arrange touch controls", "controls", "pm-dock-reposition", "dock layout reposition buttons move resize align pedals steering"],
    "hud-phone-layout#pm-hl-island-sel", "map#pm-hudmap-sel", "gaps#pm-hudgaps-sel", "energy chess#pm-rivalenergy-sel",
    ["appearance-arrange-screen", "Arrange a screen", "appearance", "appearance-arrange-screen", "menu arrangement layout screen picker move resize buttons text size"],
    "ui-size#pm-uiscale", "motion#pm-motion-sel", "focus#pm-focus-sel", "colour#pm-cbcues-sel", "colour-vision#pm-cvd-sel", "captions#pm-captions-sel", "caption-size#pm-caption-size-sel", "caption-position#pm-caption-pos-sel",
    "caption-background#pm-caption-bg-sel", "caption-speaker#pm-caption-speaker-sel",
    ["hold-gas", "Gas hold / toggle (keyboard / pad)", "a11y", "pm-hold-throttle-sel", "throttle accelerator hold toggle accessibility"],
    ["hold-lookback", "Look back hold / toggle (keyboard / pad)", "a11y", "pm-hold-lookback-sel", "rear view mirror hold toggle accessibility"],
    "assist#pm-linemode-sel",
    "adaptive-assists#pm-assists-sel",
    ["wheel-lock", "Wheel lock & ABS", "driving", "pm-wheelmodel-sel", "abs anti lock traction control tc brake lock wheelspin wheel state"],
    "line#pm-line",
    ["throttle", "Throttle mode", "controls", "pm-throttlemode-sel", "automatic manual pedals"],
    "handedness#pm-mirror-sel",
    ["tilt-calibration", "Recalibrate tilt", "controls", "pm-calib", "phone sensor center centre"],
    ["phone-controller", "Phone controller pairing", "controls", "pm-phonepad", "qr code remote second screen"],
    ["stick-calibration", "Calibrate controller stick", "controls", "pm-pad-calib", "gamepad drift center centre"],
    ["wheel", "Wheel setup", "controls", "pm-pad-wheel", "steering wheel pedals calibration"],
    "predictive-cue#pm-brakecue",
    ["practice", "Practice goals and checkpoints", "practice", "pm-practice-panel", "rewind retry save starting point unscored"],
    ["strategy", "Pit strategy", "strategy", "pm-pit-panel", "tyres tires stint energy forecast"],
    ["review", "Session review", "review", "pm-session-review", "incidents coaching transcript race data download"],
    ["badges", "Driving badges", "progress", "pm-badges-panel", "licence license achievements progress"],
    ["hud-visible", "Show HUD", "display", "pm-hidehud-sel", "hide interface readouts"],
    "hud-layout#pm-hudmetrics-sel", "mirror#pm-hudmirror-sel", "helmet-visor#pm-helmet-visor-sel", "line-colour#pm-linecolor-sel", "line-opacity#pm-lineopacity-sel",
    ["touch-response", "Touch button response", "controls", "pm-touch-response", "left right arrows steer gas throttle brake pedal slide progressive travel distance input pressure button brightness opacity feedback wheelspin lockup direction start endpoint hold target"],
    "touch-size#pm-btnscale", "touch-opacity#pm-btnopacity", "touch-shape#pm-btnshape-sel", "panel-opacity#pm-panelopacity", "resolution#pm-res-sel",
    ["fullscreen", "Fullscreen", "graphics", "pm-fullscreen-sel", "full screen window"],
    "portrait#pm-portrait-sel", "upscale#pm-upscale-sel", "occlusion#pm-occlusion-sel", "debris#pm-debris-sel", "ssao#pm-ssao-sel", "godrays#pm-godrays-sel", "background-build#pm-buildworker-sel", "renderer#pm-renderer",
    ["lighting-tuner", "Lighting tuner", "visual", "pm-lighting", "sun shadows exposure visual studio"],
    ["camera-tuner", "Camera tuner", "visual", "pm-camtune", "framing field view fov visual studio"],
    ["flyby-editor", "Flyby shot editor", "visual", "pm-flyby", "cinematic cameras visual studio"],
    ["arrival-tuner", "Garage arrival tuner", "visual", "pm-garrival", "pit animation visual studio"],
    "units#pm-units-sel",
    ["button-profiles", "Button profiles", "controls", "pm-button-profiles", "save apply profiles presets keyboard gamepad touch phone controller bindings"],
    "help-text#pm-helptext-sel", "tilt-sensitivity#pm-tiltsimple", "pad-gas-deadzone#pm-padgasdz", "pad-brake-deadzone#pm-padbrakedz", "stick-deadzone#pm-paddz", "haptics#pm-haptics",
    "trigger-haptics#pm-triggerhap-sel", "visual-shift-cues#pm-visualshift-sel", "pace#pm-pace", "spotter#as-spot-sel", "radio-volume#as-rvol",
    ["files-health", "Storage health and restore points", "files", "pm-files-health", "account storage quota durability cache cleanup recovery history"],
    ["files-save", "Save a backup file", "files", "pm-files-show-save", "export settings garage career saves backup download"],
    ["files-restore", "Restore a backup file", "files", "pm-files-show-restore", "import load settings garage career backup"],
    ["files-share", "Import a share code", "files", "pm-files-show-share", "paste shared code"],
    ["engine-pitch", "Engine pitch", "audio", "as-t-pitch", "rev tone sound"],
    "engineer-chatter#as-chat-sel", "battle-tones#as-battle-sel", "music-source#as-src-sel", "music#as-mvol", "effects#as-svol", "mix-other-apps#as-mix-sel",
    ["sound-engine", "Engine core level", "audio", "as-t-engine", "motor car sound level volume"],
    ["sound-kerb", "Kerb level", "audio", "as-t-kerb", "curb kerbs curbs strip rumble thump volume"],
    ["sound-kerb-pitch", "Kerb pitch", "audio", "as-t-kerb-pitch", "curb kerbs curbs drive over rumble pitch tone"],
    ["sound-crowd", "Crowd level", "audio", "as-t-crowd", "spectators grandstand cheers volume"],
    ["sound-weather", "Weather level", "audio", "as-t-weather", "rain spray thunder volume"],
    ["sound-impact", "Impact level", "audio", "as-t-impact", "scrape crash collision contact volume"],
    ["sound-alerts", "Race alerts level", "audio", "as-t-alerts", "lights start finish penalties lap overtake beeps"],
    ["sound-alert-pitch", "Race alerts pitch", "audio", "as-t-alert-pitch", "lights start finish penalties lap beeps"],
    ["sound-menu", "Menu clicks level", "audio", "as-t-menu", "button effects sounds volume"],
    ["sound-menu-pitch", "Menu clicks pitch", "audio", "as-t-menu-pitch", "button sound beep tone"],
    ["rivals-mute", "Rivals sound on/off", "audio", "as-l-rivals", "mute other cars opponents engines"],
    ["rivals-level", "Rivals engine level", "audio", "as-t-rivals", "volume sound other cars opponents"],
    ["boost-level", "Boost sound level", "audio", "as-t-boost", "ers deploy volume electric whine whoosh"],
    ["boost-pitch", "Boost pitch / rev lift", "audio", "as-t-boostlift", "ers deploy engine tone high ringy"],
    ["save-backup", "Save a backup", "files", "pm-files-show-save", "export settings garage career save file preferences"],
    ["restore-backup", "Restore a backup", "files", "pm-files-show-restore", "import load settings garage career save file"],
    ["share-code", "Import a share code", "files", "pm-files-show-share", "share settings paste code"],
    "radio#as-radio-sel",
  ];
  const toRow = (r) => Object.freeze({ id: r[0], label: r[1], page: r[2], target: r[3], aliases: r[4] });
  // SPEC arrives after this file (settings-export.js hands it to SaveSchemaRegistry at eval, which loads
  // first, tools/manifest.cjs): build on first read, cache once SPEC is there.
  let catalog = null;
  function catalogRows() {
    if (catalog) return catalog;
    const spec = typeof SaveSchemaRegistry !== "undefined" ? SaveSchemaRegistry.settingsSpec : null, bySpec = new Map();
    for (const s of spec || []) if (s.search) for (const t of Array.isArray(s.search[0]) ? s.search : [s.search]) bySpec.set(t[0], t);
    const rows = [];
    for (const r of ORDER) {
      if (typeof r !== "string") { rows.push(toRow(r)); continue; }
      const [id, target] = r.split("#"), t = bySpec.get(id);
      if (t) rows.push(toRow([t[0], t[1], t[2], target, t[3]]));
    }
    return spec ? (catalog = Object.freeze(rows)) : Object.freeze(rows);
  }
  // Owners register descriptors only; re-registering replaces that owner's rows.
  const owners = new Map(), subscribers = new Set();

  // Cached: concat and option walks ran per keystroke.
  let rowCache = null;
  const optionText = new Map();
  // A resolved <select> stays cached while connected and its option count is unchanged. A miss
  // (el null) is re-queried by id on the next call and replaced once that id is a <select>.
  function allRows() {
    if (!rowCache || !catalog) rowCache = catalogRows().concat(...owners.values());
    return rowCache;
  }
  function optionSig(el) {
    return (el._srKey || "") + ":" + (el.children ? el.children.length : 0);
  }
  function register(owner, descriptors) {
    if (typeof owner !== "string" || !owner || !Array.isArray(descriptors)) throw new TypeError("Settings search owner and descriptors required");
    const rows = descriptors.map((r) => {
      if (!r || typeof r.id !== "string" || !/^[a-z0-9_-]+$/i.test(r.id) || typeof r.label !== "string" || !r.label.trim()
          || typeof r.target !== "string" || !/^[a-z][a-z0-9_-]*$/i.test(r.target) || (typeof r.navigate !== "function" && (typeof SettingsNav === "undefined" || !Object.hasOwn(SettingsNav.routes, r.page)))) throw new TypeError("Invalid settings search descriptor");
      return Object.freeze({ ...r, aliases: String(r.aliases || ""), owner });
    });
    if (new Set(rows.map((r) => r.id)).size !== rows.length) throw new TypeError("Duplicate settings search id");
    for (const row of rows) if (catalogRows().some((r) => r.id === row.id) || [...owners].some(([id, existing]) => id !== owner && existing.some((r) => r.id === row.id))) throw new TypeError("Settings search id already owned");
    owners.set(owner, rows);
    rowCache = null; optionText.clear();
    for (const fn of subscribers) fn();
    return () => { if (owners.get(owner) === rows) { owners.delete(owner); rowCache = null; for (const fn of subscribers) fn(); } };
  }
  function registerRaceSettings(settingsNav, raceSettings) {
    const navigate = (arrived) => raceSettings.openSettingSearch(() => settingsNav.returnToSearch(), () => {
      settingsNav.invalidate();
      arrived();
    });
    register("race-settings", [
      { id: "tyre-wear", label: "Tyre wear", page: "race-settings", target: "rs-tyres-sel",
        aliases: "tires degradation pit stops", options: "off light real",
        unavailableReason: "Tyre wear is chosen in Race Settings before starting a solo race.", navigate },
      { id: "driving-line-overlay", label: "Driving line overlay", page: "race-settings", target: "rs-line-sel",
        aliases: "racing line visual guide", options: "off corners full",
        unavailableReason: "Choose the driving line overlay in Race Settings before starting a solo race.", navigate },
    ]);
  }
  function optionsOf(row) {
    // Labels only (no select/change/lazy load); cached per row.
    const extra = typeof row.options === "function" ? String(row.options() || "") : String(row.options || "");
    const hit = optionText.get(row.target);
    if (hit && hit.el && hit.el.isConnected !== false && optionSig(hit.el) === hit.sig) return hit.labels + " " + extra;
    const control = typeof document !== "undefined" && document.querySelector ? document.querySelector("#" + row.target) : null;
    const target = control?.hasAttribute?.("data-setting-cycle") ? control.parentElement.querySelector("select") : control;
    if (!target || target.tagName !== "SELECT") {
      optionText.set(row.target, { el: null, labels: "" });
      return extra;
    }
    const labels = [...target.children].map((o) => o.textContent || "").join(" ");
    optionText.set(row.target, { el: target, sig: optionSig(target), labels });
    return labels + " " + extra;
  }
  const wordsOf = (q) => String(q || "").replace(/[-_]/g, " ").toLowerCase().split(/\s+/).filter(Boolean); // "-"/"_" are spaces
  function find(query) {
    const words = wordsOf(query);
    if (!words.length) return optionText.clear(), [];
    // One chip per destination: catalog rows that share a page and target ("backup", "share code") read as duplicates.
    const out = [], seen = new Set();
    for (const r of allRows()) {
      const at = r.page + "#" + r.target;
      if (seen.has(at)) continue;
      const base = (r.label + " " + r.aliases).toLowerCase();
      if (words.every((w) => base.includes(w))) { out.push(r); seen.add(at); continue; }
      const haystack = (base + " " + optionsOf(r)).toLowerCase();
      if (words.every((w) => haystack.includes(w))) { out.push(r); seen.add(at); }
    }
    return out;
  }
  // A chip group (Home scene: Mix environments · Night garage · …) is one row:
  // focus the chip the query names, not the group's first chip (#8339).
  function namedChip(target, query) {
    const words = wordsOf(query);
    if (!words.length) return null;
    let best = null, bestN = 0;
    for (const b of target.querySelectorAll("button")) {
      if (b.disabled) continue;
      const name = (((b.getAttribute && b.getAttribute("aria-label")) || "") + " " + (b.textContent || "")).toLowerCase();
      const flat = name.replace(/\s+/g, "");   // "pitlane" names "Pit lane"
      const n = words.filter((w) => name.includes(w) || flat.includes(w)).length;
      if (n > bestN) { best = b; bestN = n; }
    }
    return best;
  }
  function reveal(target, query) {
    if (!target) return false;
    const section = target.closest?.("[data-settings-section]");
    if (section?.hidden) section.dispatchEvent(new Event("apex:settings-reveal"));
    for (let p = target.parentElement; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
    const control = /^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(target.tagName) ? target
      : namedChip(target, query) ||
        target.querySelector("button:not([disabled]),input:not([disabled]),select:not([disabled]),summary");
    if (!control || control.disabled || control.closest("[hidden]")) return false;
    // Device-only rows may be CSS-hidden: check focus landed.
    if (control.checkVisibility && !control.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) return false;
    if (control.getClientRects && control.getClientRects().length === 0) return false;
    control.focus({ preventScroll: true });
    if (document.activeElement !== control) return false;
    control.scrollIntoView({ block: "nearest" });
    return true;
  }
  function depBlock(t) {
    let r = t && (t.closest("[data-dep-off]") || t.querySelector("[data-dep-off]")), w = r && r.querySelector("[data-dep-reason]");
    // An owner-greyed control (SettingDeps EXPLAIN) has no data-dep-off row: its reason is the shown line it is described by (#5562).
    if (!w && t) {
      const ids = [t, ...t.querySelectorAll("[aria-describedby]")].flatMap((c) => (c.getAttribute("aria-describedby") || "").split(/\s+/)).filter(Boolean);
      w = [...document.querySelectorAll("[data-dep-reason]")].find((e) => !e.hidden && ids.includes(e.id) && e.textContent.trim());
      r = w && (w.getAttribute("aria-hidden") === "true" ? w.parentElement : w);   // never focus an aria-hidden label
    }
    const x = w && w.textContent.trim();
    if (x) { r.tabIndex = -1; r.focus({ preventScroll: true }); r.scrollIntoView({ block: "nearest" }); }
    return x;
  }
  function create(o) {
    const mk = (t) => document.createElement(t);
    const host = o.host;
    if (!host || host.querySelector("[data-settings-search]")) return null;
    const box = mk("section"); box.setAttribute("data-settings-search", ""); box.className = "settings-find";
    const label = mk("label"); label.textContent = "FIND A SETTING";
    const input = mk("input"); input.type = "search"; input.placeholder = "Try gears, braking beep, HUD size…";
    input.setAttribute("aria-label", "Find a setting"); input.autocomplete = "off";
    label.appendChild(input);
    const list = mk("ul"); list.className = "settings-find-results"; list.setAttribute("aria-label", "Matching settings");
    // The note is the visible copy; LiveRegion is the one voice (say/speak), so
    // aria-live="off" keeps the status role from reading it a second time (#7497 row 5a).
    const mkNote = () => {
      const p = mk("p"); p.className = "adv-help"; p.setAttribute("role", "status"); p.setAttribute("aria-live", "off");
      return p;
    };
    const note = mkNote();
    // Focusing the field reads the note: the match count, or a blocked result's reason (#15052).
    note.id = "pm-setting-status"; input.setAttribute("aria-describedby", note.id);
    box.append(label, note, list); host.insertBefore(box, host.firstChild);
    // held: the query whose result feedback the note shows; a re-paint (a lazy
    // owner registering after the click) keeps it until the query changes.
    let last = null, fromSearch = false, destinationNote = null, held = null, caption = "";
    const speak = t => { if (typeof LiveRegion !== "undefined") LiveRegion.say(t, "hud"); };
    const say = t => { held = input.value; note.textContent = t; speak(t); };
    const clearFeedback = () => {
      // A destination can change the dependency that blocked a result.
      if (held !== null) note.textContent = caption;
      held = null;
      destinationNote?.remove();
      destinationNote = null;
    };
    o.onLeave?.(clearFeedback);
    function unavailable(row) {
      clearFeedback();
      const message = row.label + " is unavailable in the current session or on this device. BACK returns to your search.";
      const panel = typeof SettingsNav !== "undefined" && SettingsNav.panel
        ? SettingsNav.panel(row.page)
        : document.querySelector("#" + (row.page === "advanced" ? "advanced" : row.page === "audio" ? "audioset" : "pm-panel-" + row.page));
      if (panel) {
        destinationNote = mkNote(); destinationNote.textContent = message;
        panel.insertBefore(destinationNote, panel.firstChild);
      }
      const why = row.unavailableReason || message;
      if (!panel) say(why); else speak(why);
    }
    const slots = new Map();
    function slotFor(row) {
      let slot = slots.get(row.id);
      if (slot) return slot;
      const li = mk("li"), button = mk("button");
      button.type = "button"; button.className = "sel-chip";
      button.dataset.settingResult = row.id;
      li.appendChild(button);
      slot = { li, button, row: null };
      slots.set(row.id, slot);
      return slot;
    }
    let searchRequest = 0;
    function armResult(slot, row) {
      if (slot.row === row) return;
      slot.row = row;
      const route = typeof SettingsNav !== "undefined" && SettingsNav.routes && SettingsNav.routes[row.page];
      const label = row.label + " · " + (route ? route.title : row.page.replace(/-/g, " ").toUpperCase());
      if (slot.button.textContent !== label) slot.button.textContent = label;
      slot.button.onclick = () => {
        const request = ++searchRequest;
        clearFeedback();
        if (route?.scope === "session" && !window.UiLayers?.inRace()) {
          say("Pause during a session to open " + row.label + ".");
          return;
        }
        const isCurrent = () => request === searchRequest;
        const arrived = () => {
          if (!isCurrent()) return false;
          last = row.id; fromSearch = true;
          if (o.onSelect) o.onSelect(row.page);
          const el = document.querySelector("#" + row.target);
          if (el && el.getAttribute("role") === "tab" && el.getAttribute("aria-selected") === "false") el.click();
          const placed = reveal(el, input.value), why = !placed && depBlock(el);
          if (why) { clearFeedback(); say(row.label + " is off: " + why); return true; }
          if (!placed) unavailable(row);
          return placed;
        };
        if (typeof row.navigate === "function") { if (row.navigate(arrived) === false) unavailable(row); }
        else o.show(row.page, true, arrived, undefined, isCurrent);
      };
    }
    function paint() {
      const matches = find(input.value);
      caption = !input.value.trim() ? "Search names or everyday terms. Your settings stay as they are."
        : matches.length ? matches.length + " matching settings" : "No matches. Try fewer words.";
      if (held !== input.value) { held = null; if (note.textContent !== caption) note.textContent = caption; }
      // Reuse row nodes (no per-keystroke realloc).
      const keep = [];
      for (const row of matches) {
        const slot = slotFor(row);
        armResult(slot, row);
        keep.push(slot.li);
      }
      const kids = list.children;
      for (let i = 0; i < keep.length; i++) {
        if (kids[i] === keep[i]) continue;
        keep[i].remove();
        list.insertBefore(keep[i], kids[i] || null);
      }
      while (kids.length > keep.length) kids[kids.length - 1].remove();
    }
    let loadingGraphics = false;
    input.oninput = () => {
      // A new query supersedes any result still waiting for its settings bundle.
      searchRequest++;
      paint();
      if (!input.value.trim()) return;
      if (typeof DesktopGraphics !== "undefined") { DesktopGraphics.indexSearch(); return; }
      if (loadingGraphics || typeof ScriptLoader === "undefined") return;
      loadingGraphics = true;
      ScriptLoader.create().load(["js/ui/desktop-graphics.js"], [], { strict: true })
        .then(ok => { if (ok && typeof DesktopGraphics !== "undefined") DesktopGraphics.indexSearch(); })
        .catch((error) => Log.warn("ui", "Graphics search options unavailable: " + error))
        .finally(() => { loadingGraphics = false; });
    };
    subscribers.add(paint);
    paint();
    return Object.freeze({
      restore() {
        if (!fromSearch) return false;
        fromSearch = false; clearFeedback();
        const button = [...list.querySelectorAll("button")].find((b) => b.dataset.settingResult === last);
        const target = button || input;
        target.focus({ preventScroll: true });
        target.scrollIntoView?.({ block: "nearest" });
        return document.activeElement === target;
      },
      cancel() { searchRequest++; fromSearch = false; clearFeedback(); },
      // Fresh sessions start unfiltered.
      reset() { searchRequest++; fromSearch = false; clearFeedback(); if (input.value) { input.value = ""; paint(); } },
      dispose() { searchRequest++; subscribers.delete(paint); clearFeedback(); box.remove(); },
      input,
    });
  }
  // Escape / pad B (`cancel`) in a non-empty FIND A SETTING clears it first, like the circuit search.
  function onEscape(e) {
    const cancel = e.type === "cancel";
    if ((!cancel && e.key !== "Escape") || e.isComposing || e.defaultPrevented) return false;
    const t = cancel ? document.activeElement : e.target;
    if (!t || !t.value || !t.closest || !t.closest("[data-settings-search]")) return false;
    t.value = ""; if (t.oninput) t.oninput();
    e.preventDefault(); e.stopPropagation();
    return true;
  }
  // The key: a claim on TopModal's Escape registry (#7924 m8). Pad B's `cancel` has no registry.
  if (typeof window !== "undefined" && window.addEventListener) {
    window.TopModal?.claimEscape(onEscape);
    window.addEventListener("cancel", onEscape, true);
  }
  return Object.freeze({ get CATALOG() { return catalogRows(); }, register, registerRaceSettings, find, reveal, create, onEscape });
})();
