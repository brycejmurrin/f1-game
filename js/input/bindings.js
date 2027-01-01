/* InputBindings: keyboard and controller maps, conflict resolution and device-aware labels. Factory instances own their state. */
"use strict";

const InputBindings = (function () {
  // Per-action HOLD vs TOGGLE for driving controls that are normally held (GAS,
  // LOOK BACK). Persisted as apex26.holdMode; validated here so Input and SETTINGS
  // share one parser. Touch GAS latch is still the separate throttleLatch assist.
  const HOLD_MODE_ACTIONS = Object.freeze(["throttle", "lookBack"]);

  /* FIRE TV (#10261): the TV profile lives here, not in a module of its own, because it must be known before
     input.js, scale.js and quality-preset.js boot and the eager script count has no slack (boot-load-budget).
     TV = UA AFT* (every Fire TV model), Silk on Android minus Fire tablets (KF*), or ?tv=1. ?tv=0 beats the UA and
     persists in apex26.tv; ?tv=1 persists on a TV UA only: elsewhere it lasts that visit, and a saved "1" is
     ignored and removed (#16380). Remote keys as Amazon
     documents them (developer.amazon.com/docs/fire-tv/supporting-controllers-in-web-apps.html): D-pad 37-40,
     Select 13, Back 4, Play/Pause 179, Rewind 227, Fast Forward 228; Home, Menu and Voice are never delivered.
     Chromium names Back GoBack/BrowserBack; a remote press with no e.code is resolved from key / keyCode. */
  // persist: "1" / "0" = save it, "" = remove the saved value, null = leave storage alone.
  function detectTv({ ua = "", search = "", stored }) {
    const uaTv = /\bAFT[A-Z0-9]{1,10}\b/.test(ua) || (/\bSilk\//.test(ua) && /\bAndroid\b/.test(ua) && !/\bKF[A-Z]{2,8}\b/.test(ua));
    const ok = (v) => v === "0" || (uaTv && v === "1");   // a value that may live in storage on this device
    let q = null;
    try { q = new URLSearchParams(search).get("tv"); } catch (_) { /* no URL API */ }
    const param = q === "1" || q === "0", v = param ? q : ok(stored) ? stored : null;
    return { tv: v ? v === "1" : uaTv, source: param ? "param" : v ? "stored" : uaTv ? "ua" : null,
      persist: ok(q) ? q : !uaTv && stored === "1" ? "" : null };
  }
  const TV_ON = (function () {
    let ua = "", search = "", ls = null, stored = null;
    try { ua = navigator.userAgent || ""; } catch (_) { /* no navigator */ }
    try { search = location.search || ""; } catch (_) { /* no location */ }
    try { ls = localStorage; stored = ls.getItem("apex26.tv"); } catch (_) { ls = null; }
    const d = detectTv({ ua, search, stored });
    try { if (d.persist) ls.setItem("apex26.tv", d.persist); else if (d.persist === "") ls.removeItem("apex26.tv"); } catch (_) { /* quota / private mode */ }
    try { if (d.tv) document.documentElement.setAttribute("data-tv", ""); } catch (_) { /* no DOM (node harness) */ }
    return d.tv;
  })();
  const isBackKey = (e) => !!e && (e.key === "GoBack" || e.key === "BrowserBack" || e.code === "BrowserBack" || e.keyCode === 4);
  const REMOTE_KEYS = { 179: "MediaPlayPause", 227: "MediaRewind", 228: "MediaFastForward", 37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown", 13: "Enter", 23: "Enter" };
  // The code a TV remote press drives. Menu (if a platform ever delivers it as ContextMenu) is Play/Pause's alias.
  function remoteCode(e) {
    if (!e) return "";
    if (isBackKey(e)) return "BrowserBack";
    if (e.key === "ContextMenu" || e.code === "ContextMenu") return "MediaPlayPause";
    if (e.code && e.code !== "Unidentified") return e.code;
    if (/^Media(PlayPause|Rewind|FastForward)$/.test(e.key || "")) return e.key;
    return REMOTE_KEYS[e.keyCode] || "";
  }
  // Remote Back: the top layer's door (as Escape), else pause a race; null on the title = the platform's back runs.
  function remoteBack(d) {
    if ((d.escapeFirst && d.escapeFirst()) || (d.escapeTop && d.escapeTop())) return "layer";
    if (d.inRace && d.inRace() && d.pause && d.pause()) return "pause";
    return null;
  }
  // UI SIZE on a TV: the menus are drawn for a ~960x540 CSS box at 100 %, so a 1920x1080 web view gets 200 %.
  const tvUiScale = (h) => Math.max(100, Math.min(200, Math.round((+h || 540) / 540 * 4) * 25));
  // GRAPHICS TV's render size (#10770): DPR 1 and an AUTO ceiling that keeps the 3D buffer near 720x405 (291,600 px),
  // within the renderers' 0.5..1 scale clamp: a 960x540 web view draws 720x405, a 1920x1080 one 960x540.
  const TV_PX = 720 * 405;
  const tvRender = (w, h) => {
    const px = Math.max(1, +w || 960) * Math.max(1, +h || 540);
    return { dpr: 1, ceil: Math.max(0.5, Math.min(1, Math.round(Math.sqrt(TV_PX / px) * 100) / 100)) };
  };
  // The remote's slot-2 defaults: Play/Pause pauses, Rewind looks back, Fast Forward cycles the camera.
  const TV_KEYS = Object.freeze({ pause: "MediaPlayPause", lookBack: "MediaRewind", camera: "MediaFastForward" });

  // On a TV GAS is a TOGGLE: a D-pad sends one direction at a time, so held GAS could never steer.
  function holdModeDefaults(tv = TV_ON) { return { throttle: tv ? "toggle" : "hold", lookBack: "hold" }; }
  function parseHoldMode(saved, tv = TV_ON) {
    const out = holdModeDefaults(tv);
    if (!saved || typeof saved !== "object") return out;
    for (const id of HOLD_MODE_ACTIONS) {
      const v = saved[id];
      if (v === "hold" || v === "toggle") out[id] = v;
    }
    return out;
  }

  function snapshot(actions, map) {
    const result = {};
    for (const a of actions) result[a.id] = map[a.id].slice();
    return result;
  }
  function rows(actions, map) {
    return actions.map((a) => ({ id: a.id, label: a.label, codes: map[a.id].slice(), def: a.def.slice() }));
  }
  function isDefault(actions, map) {
    return actions.every((a) => a.def[0] === map[a.id][0] && a.def[1] === map[a.id][1]);
  }
  function claim(actions, map, id, slot, value) {
    let conflict = null;
    for (const a of actions) for (let i = 0; i < 2; i++) {
      if (map[a.id][i] === value && !(a.id === id && i === slot)) {
        map[a.id][i] = null;
        if (a.id !== id) conflict = a.id;
      }
    }
    map[id][slot] = value;
    return conflict;
  }

  function create({ onKeysChanged, onPadBindingChanged, activePad, tv = TV_ON }) {
    // Every driving key is a BINDING, not a literal: KEY_ACTIONS is the list the
    // CONTROLS page (js/ui/key-binds.js) renders and HOW TO PLAY reads, keyMap is
    // the live table (two physical-key slots per action, e.code values so WASD
    // sits under the same fingers on an AZERTY board), and codeToAction is the
    // reverse index onKey() consults. Defaults are what the game always had.
    const KEY_ACTIONS = [
      { id: "left",      label: "STEER LEFT",  def: ["ArrowLeft", "KeyA"] },
      { id: "right",     label: "STEER RIGHT", def: ["ArrowRight", "KeyD"] },
      { id: "throttle",  label: "GAS",         def: ["ArrowUp", "KeyW"] },
      { id: "brake",     label: "BRAKE",       def: ["ArrowDown", "KeyS"] },
      { id: "boost",     label: "BOOST",       def: ["Space", null] },
      { id: "overtake",  label: "OVERTAKE",    def: ["KeyX", null] },
      { id: "aero",      label: "ACTIVE AERO", def: ["KeyZ", null] },
      { id: "shiftUp",   label: "SHIFT UP",    def: ["KeyE", null] },
      { id: "shiftDown", label: "SHIFT DOWN",  def: ["KeyQ", "ShiftLeft"] },
      { id: "camera",    label: "CAMERA",      def: ["KeyC", null] },
      // LOOK BACK is a HELD control (the mirror is only useful while you hold
      // it); RECOVER is an edge. Both are standard racing binds we simply did
      // not have: Forza Horizon puts look-back on the arrow cluster, F1 on End,
      // iRacing on Z/X, and R is the near-universal recover/reset key across
      // Forza, PolyTrack and Slow Roads alike. In a game about defending a
      // position, not being able to look back is functional, not cosmetic.
      { id: "lookBack",  label: "LOOK BACK",   def: ["KeyB", null] },
      { id: "recover",   label: "RECOVER",     def: ["KeyR", null] },
      // RADIO CHECK: the driver keys the mic and the engineer answers with the
      // position and both gaps — Crew Chief's "how's my gap", on one key. T for
      // TALK; free in every default layout above.
      { id: "radio",     label: "RADIO CHECK", def: ["KeyT", null] },
      // REAR-VIEW MIRROR: the HUD mirror on and off mid-race, the same switch as
      // HUD > MIRROR in the settings. M is free in every default layout above.
      { id: "mirror",    label: "MIRROR",      def: ["KeyM", null] },
      { id: "tearOff",   label: "TEAR-OFF",    def: ["KeyV", null] },
      /* PAUSE IS A BINDING NOW, not a literal. XAG 107 asks that a player be
         able to remap ALL of a game's controls "including the Esc key on PC
         games", and P being permanently off-limits meant a player who wanted
         pause under a different finger had no path at all — which bites hardest
         in fullscreen on Firefox and Safari, where Escape is spent exiting
         fullscreen before it can ever reach us (see lockEscape). Escape itself
         stays hardwired as BACK: it is the platform's gesture, not ours to
         hand out. */
      { id: "pause",     label: "PAUSE",       def: ["KeyP", null] },
    ];
    if (tv) for (const a of KEY_ACTIONS) if (TV_KEYS[a.id]) a.def = [a.def[0], TV_KEYS[a.id]];
    // Keys the game already answers to elsewhere: back, the menu walker's
    // confirm, the perf overlay, the OS. Refused by setKeyBinding.
    // Ctrl and Alt too: Alt is the key-release-all chord (Alt+Tab), and with Ctrl
    // bound a Ctrl+W on the default GAS closes the tab — browsers never hand those
    // chords to a page (https://developer.chrome.com/docs/capabilities/web-apis/keyboard-lock).
    // And the browser's (reload, fullscreen, devtools, history: #6288).
    const KEY_BROWSER = { F5: 1, F11: 1, F12: 1, BrowserBack: 1, BrowserForward: 1, BrowserRefresh: 1 };
    const KEY_RESERVED = { Escape: 1, Enter: 1, NumpadEnter: 1, Tab: 1, Backquote: 1, F9: 1, MetaLeft: 1, MetaRight: 1, ContextMenu: 1,
      AltLeft: 1, AltRight: 1, ControlLeft: 1, ControlRight: 1, ...KEY_BROWSER };
    const keyMap = {};
    let codeToAction = {};
    // Either Shift / Ctrl / Alt counts as the one key: the default SHIFT DOWN was
    // "Q or either Shift" and a rebind should not have to choose a side.
    const normCode = (c) => c === "ShiftRight" ? "ShiftLeft" : c === "ControlRight" ? "ControlLeft" : c === "AltRight" ? "AltLeft" : c;
    // Live rebind and saved slot share it: a code bound now survives reload.
    const validCode = (c) => c !== "Unidentified" && /^[A-Za-z0-9]{1,24}$/.test(c);
    function rebuildKeyIndex() {
      codeToAction = {};
      for (const a of KEY_ACTIONS) for (const c of keyMap[a.id]) if (c && !codeToAction[c]) codeToAction[c] = a.id;
      onKeysChanged();   // never latch a key that just changed meaning
    }
    function resetKeys() { for (const a of KEY_ACTIONS) keyMap[a.id] = a.def.slice(); rebuildKeyIndex(); }
    resetKeys();
    // Adopt a saved map ({action: [code, code]}). A malformed, reserved or
    // duplicated saved slot is cleared (null), not defaulted; only an action
    // absent from the save keeps its defaults.
    function setKeyMap(saved) {
      resetKeys();
      if (saved && typeof saved === "object") {
        const seen = {};
        for (const a of KEY_ACTIONS) {
          const v = Array.isArray(saved[a.id]) ? saved[a.id] : null;
          if (!v) continue;
          const slots = [0, 1].map((i) => {
            // JSON objects can shadow toString/valueOf with non-callable values.
            // Saved keyboard codes are strings; never coerce an imported object.
            const c = typeof v[i] === "string" ? normCode(v[i]) : null;
            if (!validCode(c) || KEY_RESERVED[c] || seen[c]) return null;
            seen[c] = 1;
            return c;
          });
          keyMap[a.id] = slots;
        }
        // An action the save predates (new since it was written) keeps its
        // default — unless the player already put that key on something else.
        for (const a of KEY_ACTIONS) if (!Array.isArray(saved[a.id])) keyMap[a.id] = keyMap[a.id].map((c) => (c && seen[c] ? null : c));
        rebuildKeyIndex();
      }
      return getKeyMap();
    }
    function getKeyMap() { return snapshot(KEY_ACTIONS, keyMap); }
    function keyBindings() { return rows(KEY_ACTIONS, keyMap); }
    function keysAreDefault() { return isDefault(KEY_ACTIONS, keyMap); }
    // Bind `code` into slot 0/1 of an action. A key another action held is taken
    // from it (the caller shows the move); a reserved key is refused.
    function setKeyBinding(id, slot, code) {
      code = normCode(String(code || ""));
      if (!keyMap[id] || !(slot === 0 || slot === 1) || !validCode(code)) return { ok: false, reason: "invalid" };
      if (KEY_RESERVED[code]) return { ok: false, reason: "reserved", ...KEY_BROWSER[code] && { by: "browser" } };
      const conflict = claim(KEY_ACTIONS, keyMap, id, slot, code);
      rebuildKeyIndex();
      return { ok: true, conflict };
    }
    function clearKeyBinding(id, slot) {
      if (!keyMap[id] || !(slot === 0 || slot === 1)) return false;
      keyMap[id][slot] = null; rebuildKeyIndex(); return true;
    }
    const KEY_NAMES = { ArrowUp: "\u2191", ArrowDown: "\u2193", ArrowLeft: "\u2190", ArrowRight: "\u2192", Space: "SPACE",
      ShiftLeft: "SHIFT", ControlLeft: "CTRL", AltLeft: "ALT", Comma: ",", Period: ".", Slash: "/", Semicolon: ";",
      Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Minus: "-", Equal: "=", Backspace: "BKSP",
      CapsLock: "CAPS", Insert: "INS", Delete: "DEL", Home: "HOME", End: "END", PageUp: "PGUP", PageDown: "PGDN", IntlBackslash: "\\",
      MediaPlayPause: "PLAY/PAUSE", MediaRewind: "REW", MediaFastForward: "FF" };
    /* WHAT IS PRINTED ON THE PLAYER'S KEY, not what the code is called.
       Binding on e.code is right and stays — it is what keeps WASD under the
       same three fingers on AZERTY, and MDN recommends exactly that for games.
       But it made the LABEL a lie: "KeyW" is the physical slot a French keyboard
       prints Z on, and the rebinding screen confidently showed "W". A player
       rebinding was reading a key that is not on their keyboard.
       navigator.keyboard.getLayoutMap() is the API for the other direction.
       Chromium-only and experimental, so it is a progressive enhancement:
       resolved once at init, consulted only for the alphanumeric codes whose
       label actually moves between layouts; everywhere else the label is the
       e.code name. */
    let kbLayout = null;
    function loadLayoutMap() {
      const kb = typeof navigator !== "undefined" && navigator.keyboard;
      if (!kb || typeof kb.getLayoutMap !== "function") return;
      try {
        Promise.resolve(kb.getLayoutMap()).then((m) => {
          kbLayout = m || null;
          if (kbLayout) { try { Log.info("input", "keyboard layout map available"); } catch (_) { /* Log absent */ } }
        }).catch(() => { /* SecurityError under Permissions Policy, or unsupported */ });
      } catch (_) { /* older Chromium shapes */ }
    }
    function layoutLabel(code) {
      if (!kbLayout || typeof kbLayout.get !== "function") return null;
      let v;
      try { v = kbLayout.get(code); } catch (_) { return null; }
      if (typeof v !== "string" || !v) return null;
      return v.toUpperCase();
    }
    // The name on a key chip: "X", "3", "SHIFT", an arrow — in the player's own
    // layout where the platform will tell us what that is.
    function keyLabel(code) {
      if (!code) return "";
      code = normCode(String(code));
      let m;
      if (/^(Key[A-Z]|Digit\d|Bracket|Semicolon|Quote|Comma|Period|Slash|Backslash|Minus|Equal|IntlBackslash)/.test(code)) {
        const l = layoutLabel(code);
        if (l) return l;
      }
      if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
      if ((m = /^Digit(\d)$/.exec(code))) return m[1];
      if ((m = /^Numpad(.+)$/.exec(code))) return "NUM " + ({ Add: "+", Subtract: "-", Multiply: "*", Divide: "/", Decimal: "." }[m[1]] || m[1].toUpperCase());
      return KEY_NAMES[code] || code.toUpperCase();
    }

    // The same shape for the pad: PAD_ACTIONS is the list the CONTROLS page
    // renders, padMap the live table (two button-index slots per action, W3C
    // "standard" mapping), the defaults the layout the game always had. Steering
    // (left stick, d-pad left/right) and pause (Menu/Start) are not bindings:
    // the stick is an axis and the d-pad/Start pair is what the menus answer to.
    const PAD_ACTIONS = [
      { id: "throttle",  label: "GAS",         def: [7, 0] },
      { id: "brake",     label: "BRAKE",       def: [6, 1] },
      { id: "boost",     label: "BOOST",       def: [2, null] },
      { id: "overtake",  label: "OVERTAKE",    def: [3, null] },
      { id: "aero",      label: "ACTIVE AERO", def: [12, null] },
      { id: "shiftUp",   label: "SHIFT UP",    def: [5, null] },
      { id: "shiftDown", label: "SHIFT DOWN",  def: [4, null] },
      { id: "camera",    label: "CAMERA",      def: [8, null] },
      { id: "lookBack",  label: "LOOK BACK",   def: [11, null] },
      { id: "recover",   label: "RECOVER",     def: [10, null] },
      { id: "radio",     label: "RADIO CHECK", def: [13, null] },   // d-pad down (13); ACTIVE AERO is its own row (12)
      { id: "mirror",    label: "MIRROR",      def: [null, null] },   // every standard button is taken; bind one on CONTROLS
      { id: "tearOff",   label: "TEAR-OFF",    def: [null, null] },   // the same
      { id: "pause",     label: "PAUSE",       def: [9, null] },
    ];
    // The d-pad's left/right are the digital STEER axis, not bindings — the same
    // reason the stick is not one. Pause left this set when it became a binding.
    // Only on a "standard" pad (or none yet) are they the d-pad (#11562).
    function padReserved(i, pad = activePad()) {
      return (i === 14 || i === 15) && (!pad || pad.mapping == null || pad.mapping === "standard");
    }
    const padMap = {};
    // Same contract as rebuildKeyIndex → onKeysChanged: any change to the live
    // pad table must drop held pedals whose button may have changed meaning.
    // setPadBinding already did; clear / reset / setPadMap used to skip it, so
    // Backspace on a CONTROLS chip or RESET left RT latched as gas.
    function notifyPad() { onPadBindingChanged(); }
    function resetPad() { for (const a of PAD_ACTIONS) padMap[a.id] = a.def.slice(); }
    resetPad();   // init only — no notify (nothing held yet)
    function resetPadPublic() { resetPad(); notifyPad(); }
    // Same contract as setKeyMap: an invalid, reserved or duplicated saved slot
    // is cleared (null); only an action absent from the save keeps its defaults.
    function setPadMap(saved, pad) {
      resetPad();
      if (saved && typeof saved === "object") {
        const { padIndex } = ControllerProfiles;
        const seen = {};
        for (const a of PAD_ACTIONS) {
          const v = Array.isArray(saved[a.id]) ? saved[a.id] : null;
          if (!v) continue;
          padMap[a.id] = [0, 1].map((i) => {
            const b = padIndex(v[i]);
            if (b == null || padReserved(b, pad) || seen[b]) return null;
            seen[b] = 1;
            return b;
          });
        }
        for (const a of PAD_ACTIONS) if (!Array.isArray(saved[a.id])) padMap[a.id] = padMap[a.id].map((b) => (b != null && seen[b] ? null : b));
      }
      notifyPad();
      return getPadMap();
    }
    function getPadMap() { return snapshot(PAD_ACTIONS, padMap); }
    function padBindings() { return rows(PAD_ACTIONS, padMap); }
    function padsAreDefault() { return isDefault(PAD_ACTIONS, padMap); }
    function setPadBinding(id, slot, index) {
      const { padIndex } = ControllerProfiles;
      index = padIndex(index);
      if (!padMap[id] || !(slot === 0 || slot === 1) || index == null) return { ok: false, reason: "invalid" };
      if (padReserved(index)) return { ok: false, reason: "reserved" };
      const conflict = claim(PAD_ACTIONS, padMap, id, slot, index);
      notifyPad();
      return { ok: true, conflict };
    }
    function clearPadBinding(id, slot) {
      if (!padMap[id] || !(slot === 0 || slot === 1)) return false;
      padMap[id][slot] = null; notifyPad(); return true;
    }
    const PAD_NAMES_XBOX = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "VIEW", "MENU", "LS", "RS", "D‑PAD ↑", "D‑PAD ↓", "D‑PAD ←", "D‑PAD →", "HOME"];
    const PAD_NAMES_PS = ["CROSS", "CIRCLE", "SQUARE", "TRIANGLE", "L1", "R1", "L2", "R2", "SHARE", "OPTIONS", "L3", "R3", "D‑PAD ↑", "D‑PAD ↓", "D‑PAD ←", "D‑PAD →", "PS"];
    // DualSense (not the DS4): index 8 is CREATE, and Chrome exposes the touchpad click as button 17.
    const PAD_NAMES_DS = PAD_NAMES_PS.slice(); PAD_NAMES_DS[8] = "CREATE"; PAD_NAMES_DS[17] = "TOUCHPAD";
    // Nintendo's physical A/B and X/Y sit OPPOSITE the Xbox positions, so index 0
    // — the button the standard mapping calls "bottom of the right cluster" — is
    // physically labelled B on a Switch Pro. Sniffing cannot always tell, which
    // is why the override below exists.
    const PAD_NAMES_NIN = ["B", "A", "Y", "X", "L", "R", "ZL", "ZR", "MINUS", "PLUS", "LS", "RS", "D‑PAD ↑", "D‑PAD ↓", "D‑PAD ←", "D‑PAD →", "HOME"];
    const PAD_NAME_SETS = { xbox: PAD_NAMES_XBOX, ps: PAD_NAMES_PS, nintendo: PAD_NAMES_NIN };
    /* SNIFFING THE id STRING IS THE STATE OF THE ART, AND IT IS NOT GOOD ENOUGH
       ALONE. The Gamepad spec says outright that the id format is "left
       unspecified"; Chrome writes "Name (STANDARD GAMEPAD Vendor: 054c Product:
       05c4)" but an XInput pad becomes "Xbox 360 Controller (XInput STANDARD
       GAMEPAD)" with no vendor at all, Firefox writes "054c-05c4-Name", and
       Safari rewrites the name at the OS layer. Standardising vendorId/productId
       is still an open W3C issue. So: sniff by default, and let the player say
       when we get it wrong. */
    let padLabelMode = "auto";     // "auto" | "xbox" | "ps" | "nintendo"
    function setPadLabelMode(m) {
      padLabelMode = PAD_NAME_SETS[m] ? m : "auto";
    }
    function padLabelModeOf() { return padLabelMode; }
    function padBrandAuto(known) {
      const pad = known || activePad();
      const id = String((pad && pad.id) || "");
      if (/playstation|dualshock|dualsense|\b054c\b|sony/i.test(id)) return "ps";
      if (/nintendo|switch\s*pro|joy-?con|\b057e\b/i.test(id)) return "nintendo";
      return "xbox";
    }
    // The resolved brand: the player's override, else what the pad id suggests.
    // `pad` spares the activePad() scan to a caller that already holds it.
    const padBrand = (pad) => (padLabelMode === "auto" ? padBrandAuto(pad) : padLabelMode);
    // DualSense id: "DualSense Wireless Controller (... Product: 0ce6)"; the DS4 (05c4/09cc) keeps SHARE.
    const isDualSense = (pad) => /dualsense|\b0ce6\b|\b0df2\b/i.test(String((pad && pad.id) || ""));
    // The name on a chip: the player's override, else what the pad id suggests.
    function padLabel(index) {
      if (index == null) return "";
      const brand = padBrand();
      const names = brand === "ps" && isDualSense(activePad()) ? PAD_NAMES_DS : PAD_NAME_SETS[brand] || PAD_NAMES_XBOX;
      return names[index] || `BTN ${index}`;
    }

    return {
      keyBindings, setKeyBinding, clearKeyBinding, setKeyMap, getKeyMap, resetKeys, keysAreDefault, keyLabel, loadLayoutMap,
      keyAction: (code) => codeToAction[normCode(code)] || null,
      padBindings, setPadBinding, clearPadBinding, setPadMap, getPadMap, resetPad: resetPadPublic, padsAreDefault, padLabel, padReserved,
      setPadLabelMode, padLabelMode: padLabelModeOf, padBrand,
      padButtons: (id) => padMap[id],
    };
  }

  // HOLD_MODE_ACTIONS stays module-local: parseHoldMode / holdModeDefaults own the list.
  const tv = Object.freeze({ on: TV_ON, detect: detectTv, isBackKey, remoteCode, remoteBack, uiScale: tvUiScale, render: tvRender, keys: TV_KEYS });
  return Object.defineProperty({ create, holdModeDefaults, parseHoldMode, tv }, "padIndex", { enumerable: true, get() { return ControllerProfiles.padIndex; } });
})();
Object.freeze(InputBindings);
