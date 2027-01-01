/* Apex 26 — per-element HUD visibility toggles (SETTINGS › DISPLAY › HUD).
   Extends MAP/GAPS with independent on/off for the other chrome pieces.
   Store key `hudElements` holds visibility, panel layouts and `relDetail: "full"`.
   Missing toggles use the shipped defaults. Applies as space-separated
   body[data-hud-hide~="…"] so CSS can hide without new class tokens (cssClasses ratchet is tight).
   Checklist UI is injected at runtime into #pm-hud-details — zero shellNodes. */
const HudElements = (function () {
  "use strict";

  const K = "hudElements";
  // MAP / GAPS / MIRROR keep their own SettingRows (auto/on/off). These are
  // the binary pieces a player often wants to clear one at a time (EA F1 25
  // per-element HUD toggles). One table (#7924 m6): the rows derive from
  // HudLayout.WIDGETS (js/ui/hud-layout.js, earlier in the roster): the timing
  // tower's `parts` first, then each `toggle` piece by its `check` rank.
  // [id, label, "off" for an `optIn` readout, shipped hidden and stored only
  // when it differs: js/ui/hud-relative.js, hud-strategy.js, hud-inputs.js].
  // REL is the one exception: BROADCAST style ships it ON (shippedOf).
  const W = HudLayout.WIDGETS, ELEMENTS = Object.freeze([...W.flatMap((w) => w.parts || []),
    ...W.filter((w) => w.toggle).sort((a, b) => a.check - b.check).map((w) => [w.toggle, w.checkLabel || w.label, ...(w.optIn ? ["off"] : [])])]);
  const dflt = (e) => e[2] || "on";
  const PROFS = { standard: 1, minimal: 1, broadcast: 1 };

  const PHONE_DEFAULTS = Object.freeze({ speed: "off", gear: "off", energy: "off", ot: "off", aero: "off", rel: "on" });
  // UiShape.phone() (js/ui/ui-shape.js) is the one phone test and holds the viewport read (#6487).
  const phone = () => typeof UiShape !== "undefined" && UiShape.phone();
  const defaults = () => phone() ? PHONE_DEFAULTS : {};

  const store = typeof GameStore !== "undefined" ? GameStore.store : null;
  let fullRelative = false;
  let state;
  // SHOW IN (Bryce 2026-12-17): a per-piece session filter set in ARRANGE HUD, stored as
  // hudElements.modes {widgetId: key}. Outside its sessions a piece adds its tokens to data-hud-hide;
  // its on/off preference (isOn) is untouched. MIRROR and the event-driven pieces are not offered.
  const SHOW_IN = Object.freeze([["all", "ALL MODES", null], ["race", "RACE ONLY", ["race"]],
    ["no-tt", "NOT IN TT", ["race", "quali", "practice"]], ["tt", "TT ONLY", ["tt"]]]);
  const showInIds = (wid) => { const w = W.find((x) => x.id === wid); return !w ? [] : w.parts ? w.parts.map((p) => p[0]) : w.toggle ? [w.toggle] : wid === "map" || wid === "gaps" ? [wid] : []; };
  let modes = {}, session = null;

  /** HUD style that decides REL's shipped default. Prefers HudLayout.profile()
   *  (live body class while racing, else the store); falls back in node
   *  harnesses that stub HudLayout without profile(). */
  function profileOf() {
    try {
      // typeof on a const still in TDZ throws (HudLayout.apply at eval).
      if (typeof HudLayout !== "undefined" && HudLayout && typeof HudLayout.profile === "function") {
        const p = HudLayout.profile();
        if (PROFS[p]) return p;
      }
    } catch (_) { /* mini-dom / eval order / TDZ during hud-layout.js init */ }
    if (typeof document !== "undefined" && document.body && document.body.classList
        && typeof document.body.classList.contains === "function") {
      const c = document.body.classList;
      if (c.contains("hud-prof-broadcast")) return "broadcast";
      if (c.contains("hud-prof-minimal")) return "minimal";
    }
    if (store) {
      const v = store.get("hudProfile", null);
      if (PROFS[v]) return v;
    }
    return "standard";
  }

  /** Shipped on/off for `id` in the current (or given) style. Only `rel` cares. */
  function shippedOf(id, prof) {
    if (id === "rel" && (prof || profileOf()) === "broadcast") return "on";
    for (let i = 0; i < ELEMENTS.length; i++) {
      if (ELEMENTS[i][0] === id) return dflt(ELEMENTS[i]);
    }
    return "on";
  }

  function readState() {
    const raw = (store && store.get(K, null)) ?? defaults();
    fullRelative = raw?.relDetail === "full";
    modes = {};
    for (const [wid, key] of Object.entries(raw?.modes || {})) if (showInIds(wid).length && SHOW_IN.some((m) => m[0] === key && m[2])) modes[wid] = key;
    const out = {};
    for (let i = 0; i < ELEMENTS.length; i++) out[ELEMENTS[i][0]] = shippedOf(ELEMENTS[i][0]);
    if (!raw || typeof raw !== "object") return out;
    for (let i = 0; i < ELEMENTS.length; i++) {
      const id = ELEMENTS[i][0];
      if (raw[id] === "off" || raw[id] === "on") out[id] = raw[id];
    }
    return out;
  }

  function persist(changedIds) {
    if (!store) return;
    // Store only what differs from the shipped default — compact, and a new
    // key keeps its own default (on, or off for the opt-in readouts). REL's
    // default follows the current HUD style.
    const slim = {};
    const p = store.get(K, null) ?? defaults();
    for (let i = 0; i < ELEMENTS.length; i++) {
      const id = ELEMENTS[i][0];
      if (state[id] !== shippedOf(id) || (id === "rel" && (p?.rel === state.rel || (phone() && changedIds.includes(id))))) slim[id] = state[id];
    }
    if (fullRelative) slim.relDetail = "full";
    if (p.panelLayouts) slim.panelLayouts = p.panelLayouts;
    if (p.modes) slim.modes = p.modes;
    store.set(K, slim);
  }

  function compactRelative() {
    if (typeof document === "undefined") return false;
    const mode = document.body?.dataset?.hudRelLayout;
    return mode === "near" || (mode !== "full" && (mode === "auto" || !fullRelative)
      && !!document.body?.hasAttribute?.("data-helmet-cam") && profileOf() === "standard" && phone());
  }

  function setFullRelative(full) {
    if (!store || full === fullRelative) return;
    const next = { ...(store.get(K, null) ?? defaults()) };
    if (next.panelLayouts?.rel) {
      const { rel, ...otherPanels } = next.panelLayouts;
      next.panelLayouts = otherPanels;
    }
    if (full) next.relDetail = "full";
    else delete next.relDetail;
    const before = applies;
    store.set(K, next);
    if (applies === before) apply();
  }

  let applies = 0;
  function apply() {
    applies++;
    state = readState();
    if (typeof document === "undefined" || !document.body) return;
    const list = ELEMENTS.filter((e) => state[e[0]] === "off").map((e) => e[0]);
    for (const wid of Object.keys(modes)) if (!sessionShows(wid)) list.push(...showInIds(wid).filter((t) => t in state && !list.includes(t)));   // map/gaps: GameHud's hud-hide-* classes
    if (list.length) document.body.dataset.hudHide = list.join(" ");
    else delete document.body.dataset.hudHide;
    if (typeof GameHud !== "undefined" && GameHud.invalidateFit) GameHud.invalidateFit();   // an attribute the fit key cannot see
    syncChecks();
  }

  function isOn(id) { return state[id] !== "off"; }
  /** Does piece `wid` show in session `s` (default: the live one; null before a session = yes)? */
  function sessionShows(wid, s = session) {
    const key = modes[wid];   // per painted frame, twice (GameHud): no closure
    if (s && key) for (let i = 0; i < SHOW_IN.length; i++) if (SHOW_IN[i][0] === key) return !SHOW_IN[i][2] || SHOW_IN[i][2].includes(s);
    return true;
  }
  const showIn = (wid) => showInIds(wid).length ? modes[wid] || "all" : null;
  function setShowIn(wid, key) {
    if (!store || !showInIds(wid).length || !SHOW_IN.some((m) => m[0] === key)) return false;
    const next = { ...(store.get(K, null) ?? defaults()) }, m = { ...next.modes };
    if (key === "all") delete m[wid]; else m[wid] = key;
    if (Object.keys(m).length) next.modes = m; else delete next.modes;
    const before = applies;
    store.set(K, next);
    if (applies === before) apply();
    return true;
  }
  /** GameHud reports the live session ("race" | "quali" | "practice" | "tt", null off track); re-applies on a change. */
  function setSession(s) { if (s !== session) { session = s || null; apply(); } }

  function set(id, on) {
    setMany([id], on);
    return isOn(id);
  }

  // A grouped piece (the timing tower) is one preference change, not five
  // intermediate hide lists and storage notifications.
  function setMany(ids, on) {
    const value = on ? "on" : "off";
    let valid = false;
    for (const id of ids) {
      if (id in state) { state[id] = value; valid = true; }
    }
    if (valid) {
      // The store subscriber below applies synchronously on a write; only
      // apply here when it did not (no subscribe, or an unchanged value).
      const before = applies;
      persist(ids);
      if (applies === before) apply();
    }
    return valid;
  }

  let contextOf = () => ({}), navigate = null;
  const MINIMAL_HIDDEN = new Set(["best", "energy", "ot", "aero", "bb", "sectors", "damage", "rel", "strat", "inputs"]);
  const CAMERA_HIDDEN = new Set(["gear", "ot", "aero", "energy", "bb", "limits", "damage", "rel", "strat", "inputs"]);
  const TIMING_HIDDEN = new Set(["energy", "ot", "aero", "bb", "tyre"]);
  const DRIVER_HIDDEN = new Set(["sectors", "best"]);
  const OFF_HELP = { strat: "Show pit estimates and your next stop", inputs: "Show recent throttle, brake and steering inputs" };
  const LAYOUT_NAME = { timing: "Timing", driver: "Driver", compact: "Compact" };
  function layoutOf() {
    const want = store ? store.get("hudMetricsLayout", "full") : "full";
    if (want === "timing" || want === "driver" || want === "compact") return want;
    const body = typeof document !== "undefined" && document.body;
    if (body?.classList?.contains("hud-met-timing")) return "timing";
    if (body?.classList?.contains("hud-met-driver")) return "driver";
    if (body?.classList?.contains("hud-met-compact")) return "compact";
    return "full";
  }
  function portrait() {
    const w = typeof window !== "undefined" ? window : null;
    if (w?.matchMedia) return !!w.matchMedia("(orientation: portrait)").matches;
    if (w && w.innerWidth && w.innerHeight) return w.innerHeight > w.innerWidth;
    return false;
  }
  function placedOut(id) {
    if (typeof document === "undefined" || !document.querySelector) return false;
    // Selectors live on HudLayout.WIDGETS so this file does not name #hud ids (#7924 m9).
    const w = W.find((x) => x.id === id || x.toggle === id);
    const el = w && w.selector ? document.querySelector(w.selector) : null;
    if (!el) return false;
    if (el.hasAttribute?.("data-hl-bottom") || (el.hasAttribute?.("data-hl-user") && el.closest && !el.closest(".hud-bottom"))) return true;
    return !!(el.closest && !el.closest(".hud-bottom") && el.hasAttribute?.("data-hl-user"));
  }
  /** Read-only availability. Enabled is a preference, not a promise that this
   *  session/camera currently has a readout to paint. Never changes a toggle. */
  function effective(id, supplied) {
    const c = supplied || contextOf() || {}, body = typeof document !== "undefined" && document.body;
    const has = (name) => !!body?.classList?.contains(name);
    const profile = c.profile || profileOf();
    const result = (status, text, page, target) => ({ status, text, page: page || null, target: target || null });
    if (!isOn(id)) {
      if ((id === "speed" || id === "gear" || id === "energy") && phone()) return result("off", "Enable a separate readout if the wheel is hard to read");
      return result("off", OFF_HELP[id] || "Off in your HUD preferences");
    }
    if (c.hudHidden || has("hud-hidden")) return result("hidden", "Hidden by Hide HUD");
    if (c.watching || has("bc-on")) return result("hidden", "Hidden by the replay broadcast overlay");
    const wid = W.find((w) => showInIds(w.id).includes(id))?.id;
    if (wid && !sessionShows(wid)) return result("hidden", "Hidden in this session by Show in (" + SHOW_IN.find((m) => m[0] === modes[wid])[1] + ")");
    if (profile === "minimal" && MINIMAL_HIDDEN.has(id)) return result("hidden", "Hidden by Minimal HUD style", "display", "pm-hudprofile-sel");
    if ((c.broadcastCamera || has("hud-bcam")) && (CAMERA_HIDDEN.has(id) || (id === "sectors" && profile !== "broadcast"))) return result("hidden", "Hidden by the current broadcast camera");
    if (profile === "broadcast" && id === "best") return result("hidden", "Hidden by Broadcast HUD style", "display", "pm-hudprofile-sel");
    if (profile === "broadcast" && (c.broadcastCamera || has("hud-bcam")) && (id === "speed" || id === "tyre") && (portrait() || placedOut(id))) {
      return result("hidden", "Hidden by Broadcast HUD style on a TV camera");
    }
    const layout = c.layout || layoutOf();
    if ((layout === "timing" || layout === "compact") && TIMING_HIDDEN.has(id)) {
      return result("hidden", "Hidden by " + LAYOUT_NAME[layout] + " HUD layout" + (id === "tyre" ? ", except during a pit call" : ""));
    }
    if ((layout === "driver" || layout === "compact") && DRIVER_HIDDEN.has(id)) {
      return result("hidden", "Hidden by " + LAYOUT_NAME[layout] + " HUD layout");
    }
    if (id === "strat" && (c.timeTrial || c.practice || c.session === "quali")) return result("unavailable", "Strategy is available in races, not this session");
    if ((id === "tyre" || id === "strat") && (c.tyreWear === false || (c.tyreWear == null && store && store.get("tyreWear", "real") === "off"))) return result("unavailable", "Requires tyre wear in Race Settings", "race-settings", "rs-tyres-sel");
    if (c.hasPlayer === false || (c.state && c.state !== "race" && c.state !== "count")) return result("waiting", "Available during a live session");
    if (id === "rel" && (c.timeTrial || c.carCount === 1)) return result("unavailable", "Relative needs other cars on track");
    if (id === "damage" && c.damageVisible === false) return result("waiting", "Waiting for damage above the display threshold");
    if (id === "limits" && c.limitsVisible === false) return result("waiting", "Waiting for a track-limits warning");
    if (id === "delta" && c.deltaReady === false) return result("waiting", "Waiting for a reference lap");
    return result("enabled", "Enabled when live data is available");
  }
  function configure(options) {
    if (options && typeof options.context === "function") contextOf = options.context;
    if (options && typeof options.navigate === "function") navigate = options.navigate;
    syncChecks();
  }

  function syncChecks() {
    if (typeof document === "undefined") return;
    const root = document.getElementById("pm-hud-elements");
    if (!root) return;
    const detail = root.querySelector("[data-hud-rel-full]");
    if (detail?.parentNode) {
      detail.parentNode.hidden = !phone();
      detail.checked = fullRelative;
      detail.disabled = !isOn("rel");
    }
    const boxes = root.querySelectorAll("input[data-hud-el]");
    for (let i = 0; i < boxes.length; i++) {
      const id = boxes[i].getAttribute("data-hud-el");
      boxes[i].checked = isOn(id);
      const row = boxes[i].closest && boxes[i].closest("[data-hud-el-row]");
      if (!row) continue;
      const reason = effective(id), text = row.querySelector("[data-hud-reason]");
      if (text && text.textContent !== reason.text) text.textContent = reason.text;
      const link = row.querySelector("[data-hud-reason-link]");
      if (link) { link.hidden = !(navigate && reason.page); link.onclick = () => { const live = effective(id); if (navigate && live.page) navigate(live.page, live.target); }; }
    }
  }

  function ensureUI() {
    if (typeof document === "undefined") return;
    const fold = document.getElementById("pm-hud-details");
    if (!fold || document.getElementById("pm-hud-elements")) return;
    const group = fold.querySelector('[role="group"][aria-label="HUD layout"]') || fold;
    const wrap = document.createElement("div");
    wrap.id = "pm-hud-elements";
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", "HUD elements");
    const help = document.createElement("p");
    help.className = "adv-help";
    help.textContent = "Show or hide individual race HUD pieces. MAP, GAPS and MIRROR stay on their own rows above.";
    wrap.appendChild(help);
    const list = document.createElement("div");
    list.id = "pm-hud-elements-list";
    for (let i = 0; i < ELEMENTS.length; i++) {
      const id = ELEMENTS[i][0], label = ELEMENTS[i][1];
      if (ELEMENTS[i][2] && !ELEMENTS[i - 1][2]) {   // before the first opt-in readout (row 0 is never one)
        const heading = document.createElement("p");
        heading.className = "adv-help";
        heading.style.gridColumn = "1 / -1";
        heading.textContent = "Optional readouts";
        list.appendChild(heading);
      }
      const row = document.createElement("div"), labelRow = document.createElement("label");
      row.setAttribute("data-hud-el-row", id);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.setAttribute("data-hud-el", id);
      box.checked = isOn(id);
      box.addEventListener("change", function () {
        set(id, !!box.checked);
      });
      const span = document.createElement("span");
      span.textContent = label;
      const reason = document.createElement("small"); reason.setAttribute("data-hud-reason", ""); reason.id = "hud-reason-" + id;
      box.setAttribute("aria-describedby", reason.id);
      const link = document.createElement("button"); link.type = "button"; link.className = "sel-chip";
      link.setAttribute("data-hud-reason-link", ""); link.textContent = "VIEW REQUIREMENT"; link.hidden = true;
      link.setAttribute("aria-label", "View requirement for " + label);
      labelRow.appendChild(box); labelRow.appendChild(span); row.appendChild(labelRow);
      row.appendChild(reason); row.appendChild(link);
      if (id === "rel") {
        const detailLabel = document.createElement("label");
        const detailBox = document.createElement("input"), detailText = document.createElement("span");
        detailBox.type = "checkbox";
        detailBox.setAttribute("data-hud-rel-full", "");
        detailBox.addEventListener("change", () => setFullRelative(detailBox.checked));
        detailText.textContent = "Full Relative in phone Helmet view";
        detailLabel.appendChild(detailBox); detailLabel.appendChild(detailText);
        row.appendChild(detailLabel);
      }
      list.appendChild(row);
    }
    wrap.appendChild(list);
    // After the MAP/GAPS help paragraph when present.
    const mirror = document.getElementById("pm-hudmirror");
    if (mirror && mirror.parentNode === group) {
      let insertAt = mirror.nextSibling;
      while (insertAt && insertAt.nodeType === 1 && insertAt.tagName === "P") {
        insertAt = insertAt.nextSibling;
      }
      // Prefer after the mirror help <p>.
      const mirrorHelp = mirror.nextElementSibling;
      if (mirrorHelp && mirrorHelp.tagName === "P") {
        group.insertBefore(wrap, mirrorHelp.nextSibling);
      } else {
        group.insertBefore(wrap, insertAt);
      }
    } else {
      group.appendChild(wrap);
    }
  }

  function initUI() {
    ensureUI();
    apply();
  }

  // Eval-time apply so the first race frame respects the store.
  apply();

  // REL's shipped default follows hudProfile: re-hide / re-show when the style
  // changes (SETTINGS › DISPLAY › HUD › STYLE, or a studio preset).
  if (store && store.subscribe) {
    store.subscribe((c) => {
      if (c && (c.clear || ["hudProfile", "hudElements", "tyreWear", "hudMetricsLayout"].includes(c.key) || (Array.isArray(c.keys) && c.keys.some((k) => ["hudProfile", "hudElements", "tyreWear", "hudMetricsLayout"].includes(k))))) apply();
    });
  }

  if (typeof document !== "undefined") {
    // #4798 gate
    if (document.readyState !== "complete") document.addEventListener("DOMContentLoaded", () => { apply(); typeof SettingsNav !== "undefined" && SettingsNav.lazy ? SettingsNav.lazy(initUI) : initUI(); }, { once: true });
    else initUI();
  }

  // Store key `K` stays module-local (settings-export / store use the string).
  // initUI runs here and from the settings gate; tests reach it through _test (#12108 C2).
  return {
    ELEMENTS, SHOW_IN, defaults, phone, isOn, set, setMany, apply, profileOf, compactRelative,
    showIn, setShowIn, sessionShows, setSession, effective, configure, refreshVisibility: syncChecks,
    state: () => Object.assign({}, state),
    _test: Object.freeze({ initUI }),
  };
})();
Object.freeze(HudElements);
