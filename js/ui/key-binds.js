/* Apex 26 — the KEYBOARD and CONTROLLER sections of the CONTROLS settings
   page: one row per driving action with two slots, tap a slot then press a
   key (or a controller button) to rebind it, RESET to go back to the defaults.
   Both edit a binding table in js/input/input.js (Input.keyBindings /
   setKeyBinding and the pad twins), persist it under `apex26.keys` /
   `apex26.pad`, and rewrite the HOW TO PLAY binding slots for that device so the help
   never contradicts the bindings. A desktop shows both; a touch device shows
   each table once its device has been seen (a trusted key press, a pad
   button) or when its map is already customised, with one hint line saying
   so until then. KeyBinds.create(G) is wired from js/game.js; consumes the
   globals Input, GameAudio. */
const KeyBinds = (function () {
  "use strict";

function create(G) {
  const { $, store } = G;
  const tick = () => { if (G.soundOn && (typeof GameAudio !== "undefined")) GameAudio.uiTick(); };
  const sections = [];
  let stopPreview = () => {};
  let stickTimer = 0;
  let stickGeneration = 0;
  let calibration = null;
  function cancelStick() {
    clearTimeout(stickTimer);
    stickTimer = 0;
    stickGeneration++;
  }
  const controlsPageActive = () => {
    const panel = $("pm-panel-controls");
    if (panel && panel.hidden) return false;
    const calib = $("pm-pad-calib");
    if (calib && calib.closest && calib.closest("[hidden]")) return false;
    const host = $("pm-pad");
    if (host && host.closest && host.closest("[hidden]")) return false;
    return true;
  };
  function cancelCalibration() {
    if (calibration) {
      clearTimeout(calibration.timer);
      calibration = null;
      const note = $("pm-pad-calib-note");
      const msg = "Calibration cancelled — press CALIBRATE STICK to try again.";
      if (note && note.textContent !== msg) note.textContent = msg;
    }
    cancelStick();
  }

  // The same activity report drives Help and first-run coaching prompts.
  const activeInputKind = () => Input.activeInputSource ? Input.activeInputSource()
    : Input.touchControlsNeeded() ? "touch" : "keyboard";

  function markHelpInput() {
    const root = document.getElementById("htp-inputs");
    if (root && root.dataset) root.dataset.activeInput = activeInputKind();
  }

  // On opening, put the active device article first and open it. Do this only
  // for the initial disclosure state: once the player has opened an alternate
  // article, preserve that choice across rebinding and later Help openings.
  function prioritizeHelpInput() {
    const root = document.getElementById("htp-inputs");
    const sheet = document.getElementById("howtoplay");
    if (!root || !root.querySelectorAll || (sheet && sheet.hidden)) return;
    const details = Array.from(root.querySelectorAll("details[data-input]"));
    if (!details.length) return;
    // Already primed: leave the player's open article and order alone. A later
    // rebind used to force the active-device <details> open and insertBefore it
    // to the front, undoing a manual Keyboard/Controller/Touch choice.
    if (root.dataset.helpInputReady) return;
    const source = activeInputKind();
    const kind = source === "phone" ? "touch" : source;
    const current = details.find((el) => el.getAttribute("data-input") === kind) || details[0];
    for (const el of details) el.open = el === current;
    root.dataset.helpInputReady = "1";
    if (root.firstElementChild !== current && root.insertBefore) root.insertBefore(current, root.firstElementChild);
  }

  // One rebinding section. `dev` carries the DOM (section, host, note, reset,
  // help — looked up by literal id at the call sites) and the Input half it
  // edits (list/set/get/load/resetAll/isDefault/label); `dev.keys` is true for
  // the keyboard, whose capture is a keydown, and false for the pad, whose
  // capture is Input.padCapture.
  const controllerChanged = "Controller changed or disconnected. Try again with the controller connected.";
  function section(dev) {
    const { host, note, reset: resetBtn, help, section: wrap } = dev;
    if (!host) return null;
    if (dev.key !== "pad" || !Input.controllerProfile || !Input.controllerProfile()) dev.load(store.get(dev.key, null));
    let armed = null;   // { id, slot, btn } while a slot waits for input
    const parts = new Map();   // slot chip -> { clear, other }: the armed row's CLEAR and the chip it replaces
    const setNote = (t) => { if (note) note.textContent = t; };
    // Input already persists the active device profile. Keep the shared pad
    // map intact so a wheel that has yet to migrate can still claim it.
    const save = () => { if (dev.keys || !Input.controllerProfile?.()) store.set(dev.key, dev.get()); };
    // Stop capture without rebuilding. Successful capture needs one render,
    // followed by focus on the replacement for the slot the player changed.
    function clearArmed() {
      if (!armed) return null;
      const out = { id: armed.id, slot: armed.slot };
      const { btn } = armed;
      armed = null;
      delete btn.dataset.armed;
      const p = parts.get(btn);
      if (p) { p.clear.hidden = true; p.other.hidden = false; }
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", disarmOnBlur);
      window.removeEventListener("focusin", disarmOnFocus, true);
      window.removeEventListener("cancel", onCancel, true);
      if (!dev.keys) Input.padCapture(null);
      return out;
    }
    // An armed slot is only armed while the player can SEE it. Leaving by
    // BACK, CLOSE or RESUME never disarmed it, so the first key pressed in the
    // race was swallowed and rebound (W could steal throttle's own binding)
    // and an armed pad slot zeroed the pad until a press (bug hunt 2026-09-22).
    const onScreen = () => !(host.closest && host.closest("[hidden]"));
    // A captured key code or button index lands here.
    function accept(v) {
      if (!armed) return;
      if (!onScreen()) { disarm(true, false); return; }
      // A pad cannot walk the menu while it is capturing, so a D-pad press hands
      // the pad back to the walker with focus on CLEAR (#7150): A clears, B cancels.
      const p = parts.get(armed.btn);
      if (!dev.keys && p && (v === 14 || v === 15) && Input.padReserved(v)) {
        Input.padCapture(null);
        p.clear.focus();
        setNote(dev.clearNote);
        return;
      }
      const { id, slot } = armed;
      const focus = { id, slot };   // profile saves can synchronously re-render/disarm
      const r = dev.set(id, slot, v);
      if (!r.ok) {
        const prefix = r.reason === "reserved" ? `${dev.label(v)} is reserved by the ${r.by === "browser" ? "browser" : "menus"} — ` : "";
        setNote(`${prefix}press another, or Esc.`);
        return;
      }
      clearArmed();
      save();
      tick();
      render(focus);
      const from = r.conflict && dev.list().find((a) => a.id === r.conflict);
      setNote(from ? `${dev.label(v)} moved here from ${from.label}.` : dev.idle);
    }
    // The keyboard capture is on WINDOW in the CAPTURE phase, ahead of every
    // document listener (the menu walker, the Escape handler, Input itself),
    // and swallows the key: a captured key must not also steer, page or close.
    // Synthetic keydowns (the gamepad walker dispatches ArrowUp/Down at the
    // document to move focus) are not keys the player pressed — ignored, but a
    // synthetic Escape (browser Back, pad B) still cancels (#6262). The
    // controller section takes only Escape from the keyboard (cancel).
    function onKey(e) {
      const esc = e.code === "Escape" || e.key === "Escape";
      if (!armed || (!e.isTrusted && !esc)) return;
      if (!onScreen()) { disarm(true, false); return; }   // not consumed: the key is the race's
      /* AN IME IS TYPING, NOT BINDING. While a composition is active the
         browser reports keyCode 229 and a `key` of "Process" instead of the
         real key, so a player with a CJK input method active captured garbage
         into their control map — and `isComposing` alone is not enough,
         because compositionstart can fire AFTER the first keydown, leaving it
         false mid-composition. The 229 check is what covers that gap, and is
         the pairing MDN recommends. */
      if (e.isComposing || e.keyCode === 229) return;
      // Enter / Space on a focused CLEAR is its click, not a capture (Esc still cancels).
      // Any other key is still the capture (#11464 U1).
      { const p = parts.get(armed.btn); if (p && e.target === p.clear && (e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space")) return; }
      const erase = e.code === "Backspace" || e.code === "Delete";
      if (dev.keys || erase || esc) { e.preventDefault(); e.stopPropagation(); }
      if (e.repeat) return;
      if (esc) { disarm(); return; }
      // BACKSPACE / DELETE UNBINDS the armed slot — on the pad table too, since a
      // controller button cannot mean "none". Input.clear*Binding had no caller,
      // so a slot could be moved but never emptied. The price: neither key can be
      // CAPTURED as a binding any more (a saved map holding one still loads).
      if (erase) { unbind(); return; }
      if (dev.keys) accept(InputBindings.tv.on ? InputBindings.tv.remoteCode(e) : e.code);   // as play maps remote keys
    }
    function unbind() {
      // A polling-only loss leaves the chip armed. As with RESET, wait for
      // the physical pad to match the saved profile before changing it.
      const profile = !dev.keys && Input.controllerProfile?.();
      if (profile && profile.id !== calibrationDevice()?.id?.slice(0, 120)) {
        disarm(true);
        setNote(controllerChanged);
        return;
      }
      const { id, slot } = armed;
      const focus = { id, slot };
      const row = dev.list().find((a) => a.id === id);
      dev.clear(id, slot);
      clearArmed();
      save();
      tick();
      render(focus);
      setNote(`${row ? row.label : id}${slot ? " second" : ""} ${dev.noun} cleared — it is unset now.`);
    }
    function arm(id, slot, btn) {
      cancelCalibration();
      if (armed && armed.btn === btn) { disarm(); return; }
      for (const s of sections) s.disarm(true, false);
      armed = { id, slot, btn };
      btn.dataset.armed = "1";
      btn.textContent = dev.keys ? "PRESS A KEY" : "PRESS A BUTTON";
      // The aria-label overrides the text, so it must say the slot is waiting; render() restores it.
      const armedRow = dev.list().find((x) => x.id === id);
      btn.setAttribute("aria-label", `${armedRow ? armedRow.label : id}${slot ? " second" : ""} ${dev.noun}: waiting for ${dev.keys ? "a key" : "a button"}, Esc cancels`);
      Dom.paintPressed(btn, true);
      const p = parts.get(btn);
      if (p) { p.other.hidden = true; p.clear.hidden = false; }   // CLEAR takes the idle slot's place: one line
      setNote(dev.armedNote);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("blur", disarmOnBlur);
      window.addEventListener("focusin", disarmOnFocus, true);
      window.addEventListener("cancel", onCancel, true);
      if (!dev.keys) Input.padCapture(accept);
    }
    function disarm(quiet, restoreFocus = true) {
      const focus = clearArmed();
      if (!focus) return;
      render(restoreFocus ? focus : null);
      if (!quiet) setNote(dev.idle);
    }
    function disarmOnBlur() { disarm(false, false); }
    // Focus leaving the armed chip hands the next key to that control (#6281).
    function disarmOnFocus(e) {
      const p = armed && parts.get(armed.btn);
      if (armed && e.target !== armed.btn && !(p && e.target === p.clear)) disarm(false, false);
    }
    // A dialog `cancel` (pad B, Android Back) cancels the recording, not the page.
    function onCancel(e) {
      if (!armed || !e.target || !e.target.contains || !e.target.contains(host)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      disarm();
    }

    function slotButton(a, i) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sel-chip";
      b.dataset.action = a.id;
      b.dataset.slot = String(i);
      const code = a.codes[i];
      b.textContent = code != null ? dev.label(code) : "—";
      const slotWord = i ? " second " : " ";
      const valueText = code != null ? `: ${dev.label(code)}` : ": unset";
      b.setAttribute("aria-label", `${a.label}${slotWord}${dev.noun}${valueText} — press to change`);
      b.onclick = () => arm(a.id, i, b);
      return b;
    }
    // The rows follow the CONTROLS page's setting-row grammar (label left, the
    // control cluster right, one line at every UI SIZE): label, then two chips.
    function render(focus) {
      // A rebuild drops the armed chip from the DOM; disarm first so padCapture
      // cannot steal the next button press (gamepad connect, brand switch, …).
      if (clearArmed()) setNote(dev.idle);
      parts.clear();
      host.textContent = "";
      let focusBtn = null;
      for (const a of dev.list()) {
        const row = document.createElement("div");
        row.className = "set-row";
        row.setAttribute("role", "group");
        row.setAttribute("aria-label", a.label);
        const lbl = document.createElement("span");
        lbl.className = "tune-label";
        lbl.textContent = a.label;
        const cluster = document.createElement("div");
        const first = slotButton(a, 0), second = slotButton(a, 1);
        const clear = document.createElement("button");
        clear.type = "button";
        clear.className = "sel-chip";
        clear.hidden = true;
        clear.dataset.clear = a.id;
        clear.textContent = "CLEAR";
        clear.setAttribute("aria-label", `Clear ${a.label} ${dev.noun}`);
        clear.onclick = () => { if (armed && armed.id === a.id) unbind(); };
        parts.set(first, { clear, other: second });
        parts.set(second, { clear, other: first });
        cluster.append(first, second, clear);
        if (focus && focus.id === a.id) focusBtn = focus.slot === 1 ? second : first;
        row.append(lbl, cluster);
        host.appendChild(row);
      }
      if (resetBtn) resetBtn.disabled = dev.isDefault();
      if (wrap && dev.show) wrap.hidden = !dev.show();
      renderHint();
      renderHelp();
      markHelpInput();
      prioritizeHelpInput();
      if (focusBtn && typeof focusBtn.focus === "function") {
        try { focusBtn.focus({ preventScroll: true }); } catch (_) { focusBtn.focus(); }
      }
    }
    // Both the complete input guide and in-prose binding references use the
    // live table. A group whose ids is a string is fixed text (the
    // stick, pause). Written with DOM nodes (the .key chips), never markup.
    function renderHelp() {
      const attr = dev.keys ? "data-help-keys" : "data-help-pad";
      // Inline references also live outside the input disclosures.
      const slots = document.querySelectorAll ? document.querySelectorAll(`[${attr}]`) : [];
      if (slots.length) {
        const byId = {};
        for (const a of dev.list()) byId[a.id] = a;
        const aliases = { ot: "overtake", activeaero: "aero", "active-aero": "aero" };
        for (const slot of slots) {
          const raw = (slot.getAttribute(attr) || "").trim().toLowerCase();
          const action = aliases[raw] || raw;
          const row = byId[action];
          slot.textContent = "";
          if (!row) { slot.textContent = "unset"; continue; }
          const codes = row.codes.filter((c) => c != null);
          if (!codes.length) { slot.textContent = "unset"; continue; }
          codes.forEach((code, i) => {
            if (i) slot.append(" / ");
            const chip = document.createElement("span");
            chip.className = "key";
            chip.textContent = dev.label(code);
            slot.append(chip);
          });
        }
      }
      if (!help) return;
      help.textContent = "";
      const chip = (code) => { const k = document.createElement("span"); k.className = "key"; k.textContent = dev.label(code); return k; };
      const byId = {};
      for (const a of dev.list()) byId[a.id] = a;
      dev.groups.forEach(([name, ids, tail], gi) => {
        if (gi) help.append("  ·  ");
        help.append(`${name} `);
        if (typeof ids === "string") {
          help.append(ids);
        } else {
          const primary = [], secondary = [];
          for (const id of ids) { const c = byId[id].codes; if (c[0] != null) primary.push(c[0]); if (c[1] != null) secondary.push(c[1]); }
          if (!primary.length && !secondary.length) help.append("unset");
          primary.forEach((c) => help.append(chip(c)));
          if (primary.length && secondary.length) help.append(" / ");
          secondary.forEach((c) => help.append(chip(c)));
        }
        const text = typeof tail === "function" ? tail() : tail;
        if (text) help.append(` ${text}`);
      });
    }
    if (resetBtn) resetBtn.onclick = () => {
      const held = document.activeElement === resetBtn;
      disarm(true);
      if (dev.resetAll() === false) {
        render();
        setNote(controllerChanged);
        return;
      }
      save(); tick();
      // render() disables RESET, which drops its focus to the page: hand it to
      // the table's last row, the one beside the button.
      const last = held && dev.isDefault() ? dev.list().at(-1) : null;
      render(last ? { id: last.id, slot: 0 } : null);
      if (last) document.activeElement?.scrollIntoView?.({ block: "nearest" });
      setNote(dev.resetNote);
    };
    const api = { render, renderHelp, arm, disarm, hidden: () => !!(wrap && wrap.hidden) };
    sections.push(api);
    render();
    return api;
  }

  // Help follows Accessibility's HOLD / TOGGLE rows (#6289).
  const toggled = (id) => !!(Input.getHoldMode && Input.getHoldMode()[id] === "toggle");
  const gasTail = () => (toggled("throttle") ? "tap to toggle" : "");
  const lookTail = () => (toggled("lookBack") ? "tap to toggle" : "hold");
  // The one line a phone sees while both tables are hidden: what to press to
  // make them appear. Gone the moment either table shows, and on a desktop.
  const hint = $("pm-ctl-hint");
  // Assigned below; section() renders (and hints) before both exist.
  let keys = null;
  let pad = null;
  function renderHint() {
    if (!hint) return;
    const keysOff = keys ? keys.hidden() : true;
    const padOff = pad ? pad.hidden() : true;
    hint.hidden = Dom.isDesktop() || !(keysOff && padOff);
  }
  function helpGroups(keyboard) {
    return [
      ["Steer", keyboard ? ["left", "right"] : "left stick / D‑pad"],
      ["Gas", ["throttle"], gasTail], ["Brake", ["brake"], keyboard ? "" : "(triggers are analog)"],
      ["Boost", ["boost"], keyboard ? "tap to toggle" : "toggle"], ["Overtake", ["overtake"]], ["Active aero", ["aero"]],
      ["Camera", ["camera"], "cycles"], ["Shift up", ["shiftUp"]], ["Shift down", ["shiftDown"], keyboard ? "when GEARS: MANUAL" : ""],
      ["Look back", ["lookBack"], lookTail], ["Recover", ["recover"]], ["Radio check", ["radio"], "gaps from the engineer"], ["Mirror", ["mirror"], "on / off"],
      ...keyboard ? [["Tear-off", ["tearOff"], "helmet view"]] : [], ["Pause", ["pause"]],
    ];
  }
  keys = section({
    keys: true, noun: "key", key: "keys",
    section: $("pm-keys-section"), host: $("pm-keys"), note: $("pm-keys-note"), reset: $("pm-keys-reset"), help: $("htp-keys"),
    load: Input.setKeyMap, get: Input.getKeyMap, list: Input.keyBindings, set: Input.setKeyBinding, clear: Input.clearKeyBinding,
    resetAll: Input.resetKeys, isDefault: Input.keysAreDefault, label: Input.keyLabel,
    // A desktop always shows it; a touch device once a physical key has been
    // pressed (a tablet with a Bluetooth keyboard), or when the map is already
    // customised — pointer: coarse says nothing about whether a keyboard exists.
    show: () => Dom.isDesktop() || Input.keyboardSeen() || !Input.keysAreDefault(),
    idle: "Tap a key slot, then press the key you want. Esc cancels, CLEAR or Backspace empties the slot. A key already used by another action moves here.",
    armedNote: "Press a key… (Esc cancels, CLEAR or Backspace clears)", resetNote: "Keys reset to the defaults.",
    groups: helpGroups(true),
  });
  // RESET clears the selected device's buttons, axes and saved stick centre.
  const controllerIsDefault = () => Input.padsAreDefault()
    && (!Input.padAxesAreDefault || Input.padAxesAreDefault())
    && (!Input.padRest || Input.padRest() === 0);
  const resetController = () => {
    cancelCalibration();
    stopPreview();
    if (abortWheel) abortWheel();
    const reset = Input.resetControllerProfile?.(true);
    if (reset != null) return reset;
    Input.resetPad();
    if (Input.setPadAxisMap) {
      Input.setPadAxisMap(null);
      if (store.rawDel) store.rawDel("padAxes");
      else store.set("padAxes", Input.getPadAxisMap());
    }
    if (Input.setPadRest) {
      Input.setPadRest(0);
      if (store.rawDel) store.rawDel("padRest");
      else store.set("padRest", 0);
    }
  };
  pad = section({
    keys: false, noun: "button", key: "pad",
    section: $("pm-pad-section"), host: $("pm-pad"), note: $("pm-pad-note"), reset: $("pm-pad-reset"), help: $("htp-pad"),
    load: Input.setPadMap, get: Input.getPadMap, list: Input.padBindings, set: Input.setPadBinding, clear: Input.clearPadBinding,
    resetAll: resetController, isDefault: controllerIsDefault, label: Input.padLabel,
    // A desktop always shows it (a pad may be plugged in later); a phone only
    // once a pad has been seen, or when the map is already customised (buttons,
    // wheel axes, or a stick rest offset — any of those is a live controller).
    show: () => Input.padPresent() || Dom.isDesktop() || !controllerIsDefault(),
    idle: "Tap a slot, then press a button on the controller. Esc cancels, CLEAR empties the slot. The stick and D‑pad steer.",
    clearNote: "CLEAR is selected — A empties the slot, B cancels.", armedNote: "Press a controller button… (D‑pad ◀ ▶ selects CLEAR, B cancels)", resetNote: "Controller reset to the defaults.",
    groups: helpGroups(false),
  });
  // A pad that appears mid-session (gamepadconnected fires on its first press)
  // reveals the section and may rename the chips (a PlayStation pad).
  if (pad) for (const ev of ["gamepadconnected", "gamepaddisconnected"]) window.addEventListener(ev, () => { cancelCalibration(); pad.render(); });
  // The first physical key on a touch device reveals the KEYBOARD table.
  // Input.init (which sets the latch) is wired AFTER this create, so its
  // listener runs after this one for the same keydown: the check is deferred
  // past the dispatch. Once the table is showing there is nothing left to
  // reveal and the listener unhooks — including when a desktop/pointer-kind
  // flip shows it via rerender without a keydown (hunt2 ui-menus).
  let reveal = null;
  if (keys) {
    reveal = () => setTimeout(() => { if (keys.hidden() && Input.keyboardSeen()) keys.render(); if (!keys.hidden()) window.removeEventListener("keydown", reveal); }, 0);
    window.addEventListener("keydown", reveal);
  }
  // body.desktop is written by syncPointerKind() AFTER this create and on every
  // pointer-kind flip (its callback runs after ours: defer), so re-render then.
  const rerender = () => {
    for (const s of sections) s.render();
    if (reveal && keys && !keys.hidden()) window.removeEventListener("keydown", reveal);
  };
  if (Input.onPointerKindChange) Input.onPointerKindChange(() => setTimeout(rerender, 0));
  // `hidden` is the shell's source of truth for dialog visibility. The
  // observer keeps Help's first disclosure aligned with the source the player
  // actually used when the dialog is opened, without a per-frame DOM walk.
  if (typeof MutationObserver === "function") {
    const helpSheet = document.getElementById("howtoplay");
    if (helpSheet) new MutationObserver(prioritizeHelpInput)
      .observe(helpSheet, { attributes: true, attributeFilter: ["hidden"] });
  }
  // #4798 gate (CONTROLS / HELP)
  if (document.readyState !== "complete") document.addEventListener("DOMContentLoaded", () => (typeof SettingsNav !== "undefined" && SettingsNav.lazy ? SettingsNav.lazy(rerender) : rerender()), { once: true });
  else rerender();
  /* BUTTON NAMES — the manual override for a guess that cannot always be
     right. Sniffing gamepad.id is genuinely the state of the art (the spec
     leaves the id format "unspecified" and standardising vendorId/productId is
     still an open W3C issue), but it mislabels a Switch-style pad, an 8BitDo
     in Nintendo mode, and anything Safari renames at the OS layer. */
  const BRANDS = [["auto", "AUTO"], ["xbox", "XBOX"], ["ps", "PLAYSTATION"], ["nintendo", "NINTENDO"]];
  // SettingRow is optional here on purpose: this module is booted in a bare VM
  // by tests/unit/key-binds.test.mjs, which supplies Input and a DOM and
  // nothing else. Every other global it touches is already guarded the same
  // way; an unguarded reference took the whole CONTROLS page down with it.
  if ($("pm-padbrand") && Input.setPadLabelMode && window.SettingRow) {
    Input.setPadLabelMode(store.get("padLabels", "auto"));
    SettingRow.wire("pm-padbrand", {
      values: BRANDS,
      read: () => Input.padLabelMode(),
      write: (v) => {
        Input.setPadLabelMode(v);
        store.set("padLabels", v);
        tick();
        if (pad) pad.render();       // every chip is renamed by this
      },
    });
    SettingRow.paint($("pm-padbrand"), Input.padLabelMode(), BRANDS);
  }

  const calibNote = $("pm-pad-calib-note");
  if (calibNote) {
    calibNote.setAttribute("role", "status");
    calibNote.setAttribute("aria-live", "polite");
    calibNote.setAttribute("aria-atomic", "true");
  }
  const say = (t) => { if (calibNote && calibNote.textContent !== t) calibNote.textContent = t; };
  const calibBtn = $("pm-pad-calib");
  // With wheel capture stopped, this uses Input's live usage ranking and
  // configured-wheel preference, exactly as its calibration sampler does.
  function calibrationDevice() {
    try { return Input.pickPad(navigator.getGamepads(), null, !Input.padAxesAreDefault()); }
    catch (_) { return null; }
  }
  if (calibBtn && Input.calibratePad) calibBtn.onclick = () => {
    stopPreview();
    for (const s of sections) s.disarm(true, false);
    if (abortWheel) abortWheel();
    cancelStick();
    if (!Input.padPresent()) { say("No controller detected. Press a button on it first — a browser hides a pad until you do."); return; }
    // The press that ran this button is not the stick, so sample on the next
    // turn of the loop rather than the instant of the click.
    say("Let go of the stick…");
    const generation = stickGeneration;
    const owner = Input.padCalibrationOwner ? Input.padCalibrationOwner() : undefined;
    if (Input.armPadCalibration) Input.armPadCalibration();
    const device = calibrationDevice();
    const request = calibration = { id: device && device.id, index: device && device.index, timer: 0, generation, owner };
    request.timer = stickTimer = setTimeout(() => {
      if (calibration !== request || generation !== stickGeneration) return;
      stickTimer = 0;
      const current = calibrationDevice();
      if (!current || current.id !== request.id || current.index !== request.index
          || !controlsPageActive()) { cancelCalibration(); return; }
      if (Input.padCalibrationOwner && owner !== Input.padCalibrationOwner()) {
        cancelCalibration();
        say("Controller changed — calibration cancelled. Press CALIBRATE STICK again for this controller.");
        return;
      }
      calibration = null;
      if (Input.calibratePad(owner)) {
        // Stored: the hint promises the offset applies "from then on", and it
        // used to be lost on the next reload (loaded back below).
        store.set("padRest", Input.padRestStore ? Input.padRestStore() : Input.padRest());
        say(`Centre captured (offset ${(Input.padRest() * 100).toFixed(1)}%). If the car still pulls, raise DEAD ZONE a point or two.`);
        tick();
        // Rest offset is part of controllerIsDefault — enable RESET without a
        // second rebind.
        if (pad) pad.render();
      } else {
        say("The stick was not resting — let go of it completely, then press CALIBRATE STICK again.");
      }
    }, 450);
  };

  /* THE WHEEL WIZARD. A wheel enumerates as a Gamepad with mapping "" — the
     only standard layout the spec defines is the Xbox-style pad — so its
     steering axis is a guess and its pedals are certainly not buttons 6/7.
     Nothing in the API says which axis is which, so the honest design is to
     ask: move the control, and whichever axis travels furthest from where it
     was resting is the answer. Sequential, one prompt at a time, and
     abandonable — a half-finished wizard leaves the previous map alone. */
  /* Abort the wheel wizard without changing the saved map. closeSettings /
     disarmAll must call this: beginAxisCapture alone zeroes the pad every
     frame until cancelled. */
  let /** @type {(() => void) | null} */ abortWheel = null;
  let wheelOwner = null;
  const wheelBtn = $("pm-pad-wheel");
  if (wheelBtn && Input.beginAxisCapture) {
    const STEPS = [
      { key: "steer", ask: "Turn the wheel LEFT and hold it…", done: "Steering found." },
      { key: "throttle", ask: "Now press the THROTTLE pedal all the way, then release it completely…", done: "Throttle found." },
      { key: "brake", ask: "Now press the BRAKE pedal all the way, then release it completely…", done: "Brake found." },
    ];
    let running = false;
    let stepTimer = 0;   // the 600 ms gap; a cancel+restart inside it ran two wizards
    abortWheel = () => {
      clearTimeout(stepTimer);
      if (!running) return;
      running = false;
      wheelOwner = null;
      Input.beginAxisCapture(null);
      wheelBtn.textContent = "SET UP A WHEEL";
      say("Wheel setup cancelled — nothing changed.");
    };
    /* BACK from the CONTROLS page must stop the wizard too: only closeSettings
       disarmed it, so it kept re-mapping axes and zeroing the pedals from the
       home page. SettingsNav.onLeave(fn) is called with the page id as it hides. */
    const finish = (map, msg) => {
      running = false;
      clearTimeout(stepTimer);
      // Commit only to the device that supplied steering; the Input boundary
      // rechecks presence and invalidates only that device's old-axis rest.
      if (!Input.setPadAxisMap(map, wheelOwner)) {
        wheelOwner = null;
        Input.beginAxisCapture(null);
        wheelBtn.textContent = "SET UP A WHEEL";
        say("Wheel disconnected — setup cancelled, nothing changed.");
        return;
      }
      wheelOwner = null;
      Input.beginAxisCapture(null);
      store.set("padRest", Input.padRestStore());
      store.set("padAxes", Input.getPadAxisMap());
      wheelBtn.textContent = "SET UP A WHEEL";
      say(msg);
      tick();
      // Axes left the shipped defaults — re-paint so CONTROLLER RESET enables.
      if (pad) pad.render();
    };
    wheelBtn.onclick = () => {
      cancelCalibration();
      stopPreview();
      if (running) {   // a second press abandons it and puts everything back
        abortWheel();
        say("Wheel setup cancelled — nothing changed.");
        return;
      }
      if (!Input.padPresent()) { say("No wheel or controller detected. Turn the wheel or press a button on it first."); return; }
      running = true;
      wheelOwner = null;
      wheelBtn.textContent = "CANCEL";
      const map = Object.assign(Input.getPadAxisMap(), { throttle: null, brake: null,
        throttleRest: null, throttleFar: null, brakeRest: null, brakeFar: null });
      let i = 0;
      const step = (note) => {
        if (!running) return;
        if (i >= STEPS.length) {
          finish(map, "Wheel set up. Steering, throttle and brake are mapped to the axes you moved.");
          return;
        }
        const st = STEPS[i];
        say(typeof note === "string" ? note : st.ask);
        // Axes already chosen are off the table: the wheel is still springing back
        // from the steering step when the pedal steps snapshot their rest.
        // The brake step leaves the throttle's axis listening on purpose: a combined
        // pedal axis is rejected with a message below instead of going silent.
        const taken = STEPS.slice(0, i).filter((s) => s.key !== "throttle" || st.key !== "brake")
          .map((s) => map[s.key]).filter((a) => a != null);
        Input.beginAxisCapture((axis, dir, info) => {
          if (!running) return;
          if (!wheelOwner && info) wheelOwner = info.key;
          if (wheelOwner && (!info || info.key !== wheelOwner)) return;
          // A combined pedal axis moves with BOTH pedals: it cannot be two controls.
          if (st.key === "brake" && axis === map.throttle) {
            clearTimeout(stepTimer);
            stepTimer = setTimeout(() => step("That moved the THROTTLE's axis. Letting go of the throttle? Press the BRAKE pedal now. If brake and throttle share one axis, switch the wheel to separate pedals."), 600);
            return;
          }
          map[st.key] = axis;
          if (info && st.key !== "steer") {
            map[st.key + "Rest"] = Math.round(info.rest * 1000) / 1000;
            map[st.key + "Far"] = Math.round(info.far * 1000) / 1000;
          }
          // The steering sign is whatever the wheel reports for LEFT; we asked
          // for left, so a POSITIVE reading means this wheel is inverted.
          if (st.key === "steer") map.steerInvert = dir > 0 ? -1 : 1;
          else if (st.key === "throttle") map.pedalInvert = dir > 0 ? 1 : -1;
          say(st.done);
          i++;
          tick();
          clearTimeout(stepTimer);
          stepTimer = setTimeout(step, 600);   // let the pedal come back up before listening again
        }, { exclude: taken, ownerKey: wheelOwner, pedalStatus: st.key === "steer" ? null : status => {
          if (status === "release") say("Press all the way, then release the pedal completely.");
          else {
            abortWheel();
            say("Could not confirm the pedal's resting position. Release both pedals, then run wheel setup again.");
          }
        } });
      };
      step();
    };
  }
  window.addEventListener("gamepaddisconnected", (e) => {
    const p = e.gamepad, abort = abortWheel;
    if (!p || !abort) return;
    if (wheelOwner) { if (wheelOwner === p.index + ":" + p.id) abort(); return; }
    // Step 1 has no owner yet: the sheet sat on "Turn the wheel LEFT" after the
    // only pad left. A spare pad still connected keeps the wizard (#7322 A4).
    const pads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() || [] : [];
    const other = Array.prototype.some.call(pads, (g) => g && g.connected && g !== p && !(g.index === p.index && g.id === p.id));
    if (!other) abort();
  });
  // Opt-in diagnostic under the Controls menu: it reads the same processed
  // controller travel while the menu keeps the driving latches neutral.
  const previewHost = $("pm-pad-section");
  if (previewHost && Input.parkedPadPreview) {
    const button = document.createElement("button");
    button.id = "pm-pad-preview"; button.type = "button";
    button.textContent = "CHECK CONTROLS";
    button.setAttribute("aria-expanded", "false");
    const panel = document.createElement("div");
    panel.id = "pm-pad-preview-panel"; panel.hidden = true;
    button.setAttribute("aria-controls", panel.id);
    const note = document.createElement("p"); note.className = "adv-help";
    note.textContent = "Release the controls to check centre, then press each pedal and turn fully each way. This check changes no settings.";
    panel.appendChild(note);
    const meters = {};
    for (const [key, name, min] of [["steer", "Steering", -1], ["throttle", "Throttle", 0], ["brake", "Brake", 0]]) {
      const row = document.createElement("label"); row.className = "set-row";
      const text = document.createElement("span"); text.textContent = name;
      const meter = document.createElement("meter");
      meter.min = min; meter.max = 1; meter.value = 0;
      meter.setAttribute("aria-label", name);
      const reading = document.createElement("span");
      row.append(text, meter, reading); panel.appendChild(row);
      meters[key] = { meter, reading };
    }
    const calibrate = document.createElement("button");
    calibrate.type = "button"; calibrate.textContent = "CALIBRATE STICK";
    calibrate.onclick = () => { stopPreview(); if (calibBtn) { calibBtn.focus(); calibBtn.click(); } };
    const tuning = document.createElement("button");
    tuning.type = "button"; tuning.textContent = "DEAD ZONE & SATURATION…";
    tuning.onclick = () => { stopPreview(); const advanced = $("pm-advanced"); if (advanced && advanced.click) advanced.click(); };
    panel.append(calibrate, tuning);
    previewHost.append(button, panel);
    let previewTimer = 0, running = false, generation = 0;
    stopPreview = () => {
      running = false; generation++;
      clearTimeout(previewTimer); previewTimer = 0;
      panel.hidden = true; button.textContent = "CHECK CONTROLS";
      button.setAttribute("aria-expanded", "false");
    };
    const sample = (owner) => {
      if (!running || owner !== generation) return;
      if (previewHost.closest && previewHost.closest("[hidden]")) { stopPreview(); return; }
      const values = Input.parkedPadPreview();
      note.textContent = values ? "Release to check centre; press pedals fully and turn both ways. No settings are changed." : "No controller detected. Press a button on it first.";
      for (const key of Object.keys(meters)) {
        const value = values ? values[key] : 0;
        const text = key === "steer" ? (Math.abs(value) < 0.01 ? "centred" : `${Math.round(Math.abs(value) * 100)}% ${value < 0 ? "left" : "right"}${Math.abs(value) >= 0.99 ? " — full steering" : ""}`)
          : value < 0.01 ? "released" : value >= 0.99 ? "fully pressed" : `${Math.round(value * 100)}%`;
        meters[key].meter.value = value;
        meters[key].meter.setAttribute("aria-valuetext", text);
        meters[key].reading.textContent = text;
      }
      previewTimer = setTimeout(() => sample(owner), 100);
    };
    button.onclick = () => {
      if (running) { stopPreview(); return; }
      for (const section of sections) section.disarm(false, false);
      cancelStick(); if (abortWheel) abortWheel();
      running = true; panel.hidden = false;
      button.textContent = "STOP CONTROL CHECK";
      button.setAttribute("aria-expanded", "true");
      sample(++generation);
    };
  }
  // Re-arm only the three device-aware marks, preserving coach statistics,
  // mappings and saves. Onboard owns its live instance; no game façade needed.
  const helpSheet = $("htp-controls");
  if (helpSheet && typeof Onboard !== "undefined" && Onboard.resetControlsRefresher) {
    const refresher = document.createElement("button");
    refresher.id = "htp-controls-refresher"; refresher.type = "button";
    refresher.textContent = "REPEAT CONTROL REMINDERS";
    const note = document.createElement("p"); note.className = "adv-help";
    note.setAttribute("role", "status"); note.setAttribute("aria-atomic", "true");
    refresher.onclick = () => {
      if (Onboard.resetControlsRefresher()) {
        note.textContent = "Brake, overtake and aero reminders re-enabled for your next races, using your current controls.";
        tick();
      }
    };
    helpSheet.append(refresher, note);
  }
  if (Input.setPadAxisMap && (!Input.controllerProfile || !Input.controllerProfile())) Input.setPadAxisMap(store.get("padAxes", null));
  if (Input.setPadRest) Input.setPadRest(store.get("padRest", 0));   // CALIBRATE STICK, persisted

  function disarmAll() {
    cancelCalibration();
    stopPreview();
    for (const s of sections) s.disarm(true, false);   // closeSettings: nothing stays armed into a race
    if (abortWheel) abortWheel();
  }
  // BACK hides only this settings page; CLOSE / RESUME call disarmAll too.
  if (typeof SettingsNav !== "undefined" && SettingsNav && SettingsNav.onLeave) {
    SettingsNav.onLeave((id) => { if (id === "controls") disarmAll(); });
  }
  window.addEventListener("apexbuttonprofileapply", () => { disarmAll(); rerender(); });
  window.addEventListener("blur", cancelCalibration);
  window.addEventListener("apexholdmodechange", () => { for (const s of sections) s.renderHelp(); });
  if (keys || pad) Log.info("ui", "KeyBinds.create");
  return {
    render() { for (const s of sections) s.render(); },
    disarmAll,
  };
}

  return { create };
})();
Object.freeze(KeyBinds);
