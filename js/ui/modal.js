"use strict";
/* TOP MODAL — mirrors each dialog.screen's `hidden` onto showModal()/close().
 * Seam migration: `hidden` stays source of truth; screens migrate one at a time
 * so existing `.hidden =` call sites keep working unchanged. */
window.TopModal = (function () {
  const wired = new WeakSet();

  // A top sheet is a sibling of the title page, not its child. Native
  // showModal() traps Tab, but browse-mode screen readers may still traverse
  // the visible title controls behind it; non-dialog sheets such as CAREER and
  // the pointer-through GARAGE receive no native isolation at all.
  function syncMenuIsolation() {
    const menu = document.getElementById("overlay");
    if (!menu) return false;
    const ids = window.UiLayers?.LAYER_IDS || [];
    const covered = ids.some((id) => {
      // #tl-editor edits the title page itself: it must stay live under it.
      if (id === "overlay" || id === "rotate-device" || id === "photo-controls" || id === "tl-editor") return false;
      const el = document.getElementById(id);
      return !!el && !el.hidden;
    });
    menu.inert = covered;
    if (covered) menu.setAttribute("aria-hidden", "true");
    else menu.removeAttribute("aria-hidden");
    return covered;
  }

  // A repeat showModal(), a disconnected node, or a showing popover throws.
  // Log it: the old empty catch dropped the failure and the sheet stayed put.
  function logShowThrow(el, err) {
    const why = (err && (err.name || err.message)) || err;
    try { Log.warn("ui", `TopModal showModal #${el.id || "?"} threw ${why}`); } catch (_) { /* Log absent */ }
  }

  // :modal throws on engines that lack the selector (and when matches is
  // missing). That is "leave the open sheet as it is", the same as before.
  function openButNotModal(el) {
    try { return el.matches(":modal") === false; }
    catch (_) { return false; /* :modal unsupported */ }
  }

  // showModal() throws InvalidStateError while a dialog is open but not modal,
  // so close() first. The close event is a queued task: showModal() has
  // reopened the sheet before that listener runs, and it returns on el.open.
  // Keep the control the player was on, and the sheet's scroll, across the swap
  // — showModal() moves focus to [autofocus] and can zero the scroller.
  function repairNonModal(el) {
    const focus = document.activeElement;
    let body = null, scroll = 0;
    try {
      body = el.querySelector(".sheet-body");
      if (body) scroll = body.scrollTop || 0;
    } catch (_) { /* no sheet body */ }
    try { el.close(); } catch (_) { /* already closed */ }
    try { el.showModal(); } catch (err) { logShowThrow(el, err); }
    try {
      if (focus && focus !== document.body && typeof focus.focus === "function"
          && (!el.contains || el.contains(focus))) focus.focus();
    } catch (_) { /* focus refused */ }
    if (body) body.scrollTop = scroll;
  }

  function sync(el) {
    const wantOpen = !el.hidden;
    if (wantOpen && !el.open) {
      shieldLayer(el);
      try { el.showModal(); } catch (err) { logShowThrow(el, err); }
      try { Log.info("ui", `TopModal open #${el.id || "?"}`); } catch (_) { /* Log absent */ }
    } else if (wantOpen && el.open && openButNotModal(el)) {
      repairNonModal(el);
    } else if (!wantOpen && el.open) {
      // LIFT ISOLATION FIRST: close() hands focus straight back to the opener —
      // usually a title-screen control under #overlay — and an opener that is
      // still `inert` refuses it, so focus fell to <body> (a pad's cursor gone).
      syncMenuIsolation();
      try { el.close(); } catch (_) {}
      try { Log.info("ui", `TopModal close #${el.id || "?"}`); } catch (_) { /* Log absent */ }
    }
    syncMenuIsolation();
  }

  function wire(el) {
    if (!el || wired.has(el) || typeof el.showModal !== "function") return;
    wired.add(el);
    // Native browsers are tracked at their prototype; isolated hosts may only
    // provide dialog instances. Do not wrap an inherited native wrapper twice.
    if (typeof HTMLDialogElement === "undefined") window.UiLayers?.trackDialog?.(el);
    // Let the dialog itself take focus when Tab wraps past the last control
    // (otherwise Chromium lands on <body> for a blank step).
    if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
    tabWrap(el);

    new MutationObserver(() => sync(el))
      .observe(el, { attributes: true, attributeFilter: ["hidden"] });

    /* ESCAPE MUST GO THROUGH THE SCREEN'S OWN DOOR.
       A native dialog closes itself on Escape, which sounds like a free feature
       and is a trap: closing the ELEMENT is not the same as closing the SCREEN.
       The VS FRIEND lobby's own close path stops the camera and tears down a
       half-built RTCPeerConnection before hiding anything, and AGENTS.md is
       explicit that a camera outliving its screen is a privacy bug nothing on
       screen would reveal. A bare Escape would have left both running.
       So: `data-esc-close="<id>"` names the control Escape should press, and
       Escape then does exactly what that button does — no second code path to
       keep in step. `data-esc="none"` refuses Escape outright, for a screen that
       is a gate rather than a dismissible overlay. */
    el.addEventListener("cancel", (e) => {
      const via = el.getAttribute("data-esc-close");
      if (via) {
        e.preventDefault();
        const btn = document.getElementById(via);
        if (btn) btn.click(); else el.hidden = true;
      } else if (el.getAttribute("data-esc") === "none") {
        e.preventDefault();
      }
    });

    /* Whatever does close it — the app, Escape, a light-dismiss — the attribute
       has to be put back in step, or the next `hidden = false` is a silent no-op
       because the element is already `open`. That is the same desync class this
       seam exists to avoid, arriving from the other direction. */
    el.addEventListener("close", () => {
      if (el.hidden) return;                       // our own mirror closed it
      // A STALE close: `close` is a queued task, so on a busy page the event for
      // a close we made can arrive AFTER the screen was reopened (showModal ran
      // again in the mirror's microtask). An open dialog is not closed — pressing
      // its door here shut SETTINGS the instant it reopened (menu-traversal,
      // CONTROLS: the close event landed ~500 ms after the Escape that caused it).
      if (el.open) return;
      // A platform close nothing on screen asked for: the SECOND Escape in a
      // row fires a non-cancelable `cancel` (the first consumed the
      // history-action activation), and the dialog closes behind our
      // preventDefault. For a screen with a door, press the door; for a gate
      // (data-esc="none") or a door that chose to stay, put it back — or a
      // refused RESULTS sheet vanishes onto a frozen HUD.
      const via = el.getAttribute("data-esc-close");
      if (via) { const btn = document.getElementById(via); if (btn) btn.click(); }
      if (el.hidden) return;
      if (via || el.getAttribute("data-esc") === "none") {
        queueMicrotask(() => { if (!el.hidden && !el.open) { try { el.showModal(); } catch (_) { /* not connected */ } } });
      } else el.hidden = true;
    });

    sync(el);
  }

  function scan(root) {
    (root || document).querySelectorAll("dialog.screen").forEach(wire);
  }

  /* THE SAME DOOR FOR THE SCREENS THAT ARE NOT DIALOGS.
     Several screens never became <dialog>s and so never got Escape: the
     `data-esc-close` divs #photo-studio #career #select #carsetup #lighting
     #camtune #flyby #freecam #garrival #tl-editor and #photo-controls, plus
     #loading with `data-esc="none"`. (#track-detail migrated to a real
     <dialog> — docs/research/PLATFORM-INPUT-NOTES.md §9a; menu-keyboard pins
     ":modal".) Two of the remainder must NOT become modal dialogs — #carsetup is
     `pointer-events: none` so a drag reaches the live turntable rendering
     behind it, and showModal() would make that canvas inert — so instead of
     migrating them, the ATTRIBUTE migrates: they carry
     the same `data-esc-close="<id>"` and this handler presses it, which is
     exactly what the `cancel` path above does for a real dialog.

     ON `document` AND NOT `window`, DELIBERATELY. An inner disclosure has to be
     able to claim Escape before its screen does — the GARAGE's camera panel is
     the case: Escape there shuts the panel, not the GARAGE. That handler is on
     `window`/capture (js/garage/setup-camera.js), so it runs first and marks
     the event handled; one here on `window` would race it.

     Stopping propagation is the point, not a side effect: it is what keeps the
     key from also reaching the pause switch in js/input/input.js, which is on
     `window` in the BUBBLE phase and therefore downstream of this. When no
     screen claims the key we return WITHOUT stopping anything, so the data
     hub's and the telemetry popup's own document-bubble handlers still work. */
  function topModalInside(layer) {
    let modals = null;
    try { modals = document.querySelectorAll(":modal"); } catch (_) { return false; }
    return !!modals && Array.from(modals).some((m) => m !== layer && layer.contains?.(m));
  }

  function onEscape(e) {
    if (e.isComposing || e.keyCode === 229 || e.key !== "Escape" || e.defaultPrevented) return;
    // A HELD Escape is one press. Its auto-repeat reached the door of the layer
    // the first press opened: in a race that paused, then pressed RESUME; from a
    // Settings sub-page it walked BACK → close → RESUME. input.js already
    // ignores repeats for the pause switch; swallow them here so nothing
    // downstream (a door, the pause switch) sees the key again.
    if (e.repeat) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target?.dataset?.editEscape === "cancel") return;
    const layer = window.UiLayers?.top();
    if (!layer) return;
    // A NESTED DIALOG OWNS ITS OWN ESCAPE. The Data Hub's telemetry popup is a
    // showModal() <dialog> built inside #datahub and not a UiLayers entry, so
    // top() still names #datahub while the popup sits above it; pressing the
    // hub's door here closed the whole hub. When the topmost :modal is inside
    // the layer but is not the layer, stand aside and let its cancel run.
    if (topModalInside(layer)) return;
    // Route keyboard Escape before native cancel. Repeated Escapes can make
    // cancel non-cancelable; its later close event would otherwise press BACK
    // a second time and skip a page in the Settings stack. Native close
    // requests still use wire()'s cancel/close handlers above.
    if (!ownsEscape(layer)) return;
    e.preventDefault();
    e.stopPropagation();
    pressDoor(layer);
  }

  // A data-esc="none" gate, and a named door that is missing or disabled, still
  // OWN Escape (otherwise the key falls through to pause/resume while the sheet
  // stays up); only a layer with no door at all lets it pass.
  const ownsEscape = (layer) => layer.getAttribute("data-esc") === "none" || !!layer.getAttribute("data-esc-close");
  // A named door wins over data-esc="none" (as in wire()'s cancel handler): #results names
  // res-menu (#14018), res-garage while the TT Garage route is offered (#8169). No door
  // => getElementById(null) is null => nothing is pressed, the gate still swallows Escape.
  // A missing named door hides the layer, as cancel does (#9045 R2).
  function pressDoor(layer) {
    const via = layer.getAttribute("data-esc-close"), btn = via && document.getElementById(via);
    if (btn) { if (!btn.disabled) btn.click(); } else if (via) layer.hidden = true;
  }

  // Dock edit (dock-layout.js) is no layer but ends on Escape. synthEsc marks the
  // synthetic key so deep-link.js does not re-arm its sentinel on our own dispatch.
  function escapeFirst() {
    const docking = typeof document !== "undefined" && !!(document.body && document.body.hasAttribute && document.body.hasAttribute("data-dock-edit"));
    if (typeof KeyboardEvent === "undefined" || !(docking || (UiLayers.top && UiLayers.top()))) return false;
    const ev = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
    ev.synthEsc = 1;
    (document.activeElement || document.body || document).dispatchEvent(ev);
    return ev.defaultPrevented;
  }
  /* LOCAL ESCAPE CLAIMS (#7924 m8): a screen's own "Escape clears/ends this
     first" (a typed search, a look peek) registers here instead of listening
     itself. One window-CAPTURE listener, installed when this file loads, asks
     the claims in registration order ahead of every door (onEscape is
     document capture). A claim returns true when it took the key; that
     preventDefaults it at once and every later claim is still asked (as the
     separate window listeners they replace all ran), then a taken key is
     stopped short of the door. Keyboard only: the back gesture (escapeTop)
     still presses the door. Claim from code that runs after this file
     loads (Menus.create runs from game.js). */
  const escClaims = [];
  function claimEscape(fn) {
    escClaims.push(fn);
    return () => { const i = escClaims.indexOf(fn); if (i >= 0) escClaims.splice(i, 1); };
  }
  function onEscapeClaim(e) {
    // Window claims precede the document guard. At a composition boundary
    // only the IME key code may still be set.
    if (e.isComposing || e.keyCode === 229 || e.key !== "Escape") return;
    let took = 0;
    for (const fn of [...escClaims]) if (fn(e)) took = 1, e.preventDefault();
    if (took) e.stopPropagation();
  }
  if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("keydown", onEscapeClaim, true);

  /* BACK WITHOUT A KEY (the browser's back gesture, js/ui/deep-link.js): the
     answer Escape gives the top layer — a nested dialog closes itself, else
     the layer's own door. True when a layer took the press. */
  function escapeTop() {
    const layer = window.UiLayers?.top();
    if (!layer) return false;
    if (topModalInside(layer)) {
      const inner = Array.from(document.querySelectorAll(":modal")).filter((m) => m !== layer && layer.contains(m)).pop();
      try { if (inner.requestClose) inner.requestClose(); else inner.close(); } catch (_) { /* closed meanwhile */ }
      return true;
    }
    if (!ownsEscape(layer)) return false;
    pressDoor(layer);
    return true;
  }

  /* WHAT FOCUS MAY LAND ON. One selector — Dom.FOCUSABLE (js/ui/dom.js, #7899;
     it loads before this file) — and one visibility rule: a control that is
     `hidden`, disabled, aria-hidden or has no box is not a landing spot:
     `focus()` on a hidden element (a search-filtered circuit row, a CSS-hidden
     button) is a silent no-op, so the containment below would read as done
     while focus stayed outside the layer. Both live in dom.js (#11855):
     Dom.focusUsable is the rule, Dom.usableFocusables(root) the filtered list. */
  const usable = (el) => Dom.focusUsable(el);
  // A text field is never chosen as a landing spot: focusing one on open raises
  // the on-screen keyboard on touch and hands the caret keys a pad's D-pad.
  const TEXTY = /^(text|search|url|email|password|tel|number)$/;
  const isTexty = (el) => el.tagName === "TEXTAREA" ||
    (el.tagName === "INPUT" && TEXTY.test((el.type || "text").toLowerCase()));
  // Layers that place their own focus: the `selfFocus` flag on UiLayers DEFS
  // (js/ui/layers.js says why each one carries it). Read live: layers.js loads first.
  const selfFocus = (id) => (window.UiLayers?.SELF_FOCUS_IDS || []).includes(id);
  function firstFocusable(layer, skipTexty) {
    return Dom.usableFocusables(layer).find((el) => !(skipTexty && isTexty(el))) || null;
  }

  function onFocusIn(e) {
    noteFocus(e);
    // Non-dialog layers never got platform focus containment. Keep Tab inside
    // the top UiLayers pane (#select, #career, #lighting, …). Dialogs trap via
    // showModal(), but Chromium still parks on <body> for one step when Tab
    // wraps the last control — pull that back. #carsetup stays
    // pointer-events:none for the turntable — still contain keyboard focus to
    // its chrome.
    const layer = window.UiLayers?.top();
    if (!layer) return;
    const t = e.target;
    if (layer.id === "photo-controls" || layer.id === "photo-studio") {
      const nav = window.MenuNav;
      if (nav?.ownsFocus) {
        if (!nav.ownsFocus(layer, t)) focusShown(nav.currentItem(layer, nav.items(layer)));
        return;
      }
    }
    // #6261: contain the CSS-shown rotate blocker (Tab reached the covered Pause).
    if (layer.id === "rotate-device") {
      if (t && layer.contains(t)) return;
      const first = firstFocusable(layer, false); if (first) focusShown(first);
      return;
    }
    if (selfFocus(layer.id)) return;
    if (layer.tagName === "DIALOG") {
      if (t && t !== document.body && layer.contains(t)) return;
      const focusable = firstFocusable(layer, true) || firstFocusable(layer, false) || layer;
      focusShown(focusable);
      return;
    }
    if (t && layer.contains(t)) return;
    // Skip a text field like landing() does: on My Team #cz-name is first, and a
    // pull-back there opened the keyboard and took the D-pad (#8334 row 9).
    const focusable = firstFocusable(layer, true) || firstFocusable(layer, false);
    if (focusable) {
      // No preventDefault: `focusin` is NOT cancelable, so the call was a
      // no-op that read as if it were suppressing the stray focus. The
      // focus() below is what actually pulls focus back into the layer.
      focusShown(focusable);
    }
  }

  /* FOCUS MEMORY FOR THE SCREENS THAT ARE NOT DIALOGS.
     A <dialog> gets two things from the platform for free: showModal() parks
     focus inside it, and close() hands focus back to whatever opened it. The
     `hidden`-toggled pages (#select, #career, #carsetup, the tuners, the title
     screen itself) got neither: the button you pressed on the title screen
     went `hidden` under you, the browser's focus fixup dropped focus on <body>,
     and BACK left it there — Tab restarted at the top of the document and a
     pad's only cursor was gone, the "unfocused screen is a lost user" case
     docs/research/PLATFORM-INPUT-NOTES.md §8 quotes. Two WeakMaps, keyed by
     layer:
       lastFocus  the control focused INSIDE the layer when it last hid — where
                  focus returns on the next open (#select reopens on NEXT: YOUR
                  CAR after the garage's BACK, the title on the button that
                  left it), else the same landing rule as the first arrow press
                  (MenuNav.currentItem: autofocus / data-menu-default / the
                  selected control / the first usable one, never a text field);
       opener     the control focused OUTSIDE the layer when it opened — focus
                  goes back to it on close when it is on screen again and
                  nothing else has taken focus meanwhile.
     Mutation callbacks run before the browser's focus fixup, so activeElement
     still names the control inside a layer that has just gone hidden — that
     ordering is what makes the memory readable at all. Both maps are per
     layer and weak; nothing here outlives the DOM it points at. */
  const lastFocus = new WeakMap();
  const opener = new WeakMap();
  const inside = (layer, el) => !!el && el !== document.body && layer.contains(el);
  const connected = (el) => !!el && !!document.body && document.body.contains(el);
  // A wrap or pull-back focus can land far off screen: scroll it in (nearest edge).
  const focusShown = (el) => {
    Dom.focusQuiet(el);
    try { if (document.activeElement === el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (_) { /* detached */ }
  };

  function landing(layer) {
    const auto = layer.querySelector("[autofocus]");
    if (usable(auto)) return auto;
    const nav = window.MenuNav;
    if (nav && nav.currentItem && nav.items) {
      const list = nav.items(layer).filter((el) => !isTexty(el));
      const cur = nav.currentItem(layer, list);
      if (cur) return cur;
    }
    return firstFocusable(layer, true);
  }

  /* A REBUILD MUST NOT DROP FOCUS. Season Setup and the career hub repaint a
     whole pane on every choice (`pane.textContent = ""`), which destroys the
     button that was just pressed: focus fell to <body>, a keyboard or pad
     player's next arrow started from nowhere, and the new aria-pressed was
     never announced. This remembers the SLOT — the focused control's id, else
     its index among the controls of its nearest ancestor with an id — runs the
     rebuild, and puts focus back on the same slot in the new DOM. It stands
     aside when the rebuild (or its caller) already placed focus somewhere. */
  function keepFocus(scope, rebuild) {
    const a = document.activeElement;
    let key = null;
    if (scope && inside(scope, a)) {
      let g = a.parentElement;
      while (g && g !== scope && !g.id) g = g.parentElement;
      const pool = Dom.usableFocusables(g);   // the same pool the restore indexes
      key = { id: a.id || null, group: g && g.id ? g.id : null, i: pool.indexOf(a) };
    }
    rebuild();
    if (!key) return;
    const now = document.activeElement;
    if (connected(now) && now !== document.body) return;
    let t = key.id ? document.getElementById(key.id) : null;
    if (!usable(t)) {
      const g = key.group ? document.getElementById(key.group) : null;
      const pool = Dom.usableFocusables(g);
      t = pool.length ? pool[Math.min(Math.max(key.i, 0), pool.length - 1)] : null;
    }
    if (!t) t = landing(scope);
    if (t) Dom.focusQuiet(t);
  }

  function onLayerShow(layer) {
    shieldLayer(layer);
    const a = document.activeElement;
    // The app may have placed focus itself (GARAGE, PRACTICE) before this
    // callback: still remember the control it came from, or close dropped
    // focus on <body> (UI hunt 2026-10-29 #4).
    if (inside(layer, a)) {
      const from = recentOutside(layer);
      opener.set(layer, from);
      // ...and tell the screen it left where to come back to. The GARAGE
      // focuses inside before the title hides, so the title never saw its
      // door focused; when a RETURNING plate sits between close and title,
      // the title's own show restores focus from this, not from <body>.
      const home = from && homeLayer(from);
      if (home && home !== layer) lastFocus.set(home, from);
      return;
    }
    opener.set(layer, connected(a) && a !== document.body ? a : null);
    const back = lastFocus.get(layer);
    const target = (connected(back) && layer.contains(back) && usable(back)) ? back : landing(layer);
    if (target) Dom.focusQuiet(target);
  }

  // The last few focus targets (and what each took focus from), newest last.
  const trail = [];
  function noteFocus(e) {
    for (const el of [e.relatedTarget, e.target]) {
      if (!el || el === document.body || trail[trail.length - 1] === el) continue;
      trail.push(el);
      if (trail.length > 6) trail.shift();
    }
  }
  function homeLayer(el) {
    const ids = window.UiLayers?.LAYER_IDS || [];
    for (let p = el.parentElement; p; p = p.parentElement) if (p.id && ids.indexOf(p.id) >= 0) return p;
    return null;
  }
  function recentOutside(layer) {
    for (let i = trail.length - 1; i >= 0; i--) {
      if (connected(trail[i]) && !layer.contains(trail[i])) return trail[i];
    }
    return null;
  }

  function onLayerHide(layer) {
    const a = document.activeElement;
    if (inside(layer, a)) lastFocus.set(layer, a);
    const back = opener.get(layer);
    opener.delete(layer);
    const top = window.UiLayers?.top?.() || null;
    if (!connected(back) || !usable(back)) {
      // Its opener's screen is gone (a race started, or a RETURNING plate
      // opened from inside the GARAGE). If focus fell to <body>, hand it to
      // what the layer now on top remembers: the title's own show could not,
      // because the plate was still modal when the title came back.
      // Focus still on the closing layer counts as lost: it is about to be blurred to <body>.
      const lost = !a || a === document.body || layer.contains(a);
      const mem = top && lastFocus.get(top);
      if (lost && connected(mem) && top.contains(mem) && usable(mem)) Dom.focusQuiet(mem);
      return;
    }
    if (a && a !== document.body && !layer.contains(a)) return;   // something else took focus
    if (top && !top.contains(back)) return;             // another layer owns the keys now
    Dom.focusQuiet(back);
  }

  // Tabbing past a layer's last control can focus browser chrome, or park a
  // dialog on <body> for one step (no focus event, so onFocusIn cannot pull it
  // back: UI hunt 2026-10-29 #9). Wrap at the boundary before that happens.
  function tabWrap(el) {
    el.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== "Tab" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (!window.UiLayers || window.UiLayers.top() !== el || topModalInside(el)) return;
      const all = el.querySelectorAll(Dom.FOCUSABLE);   // measure from the edge in, not every control (#13101)
      const edge = stop(all, e.shiftKey ? 0 : 1);
      if (!edge || document.activeElement !== edge) return;
      e.preventDefault();
      // A forward wrap lands on the first non-text stop (#8334 row 9); Shift+Tab still reaches the field.
      focusShown(stop(all, e.shiftKey ? 1 : 0, !e.shiftKey));
    });
  }
  function stop(list, last, nonText) {
    for (let k = 0, n; k < list.length; k++) {
      n = list[last ? list.length - 1 - k : k];
      if (n.tabIndex >= 0 && Dom.focusUsable(n) && !(nonText && isTexty(n))) return n;
    }
    return nonText ? stop(list, last) : null;
  }

  function wireLayer(el) {
    if (!el || wired.has(el) || typeof el.showModal === "function") return;
    wired.add(el);
    tabWrap(el);
    new MutationObserver(() => {
      // Hide: un-inert the title BEFORE onLayerHide refocuses the opener there
      // (focus() on an inert node is a no-op). Show: record the opener first —
      // inerting #overlay while it holds focus would blur it to <body>.
      if (el.hidden) { syncMenuIsolation(); onLayerHide(el); } else { onLayerShow(el); syncMenuIsolation(); }
    })
      .observe(el, { attributes: true, attributeFilter: ["hidden"] });
  }

  function scanLayers() {
    const ids = window.UiLayers?.LAYER_IDS || [];
    for (const id of ids) {
      if (selfFocus(id)) continue;
      const el = document.getElementById(id);
      if (el && el.tagName !== "DIALOG") wireLayer(el);
    }
  }

  /* GHOST-TAP SHIELD. The second tap of a fast double tap landed on whatever
     the NEW screen put under the thumb: RACE changed circuit, TRACK DESIGNER
     fired its RACE button, results MENU opened CAREER (UI hunt 2026-10-29 #3).
     A layer shown right after a pointer click swallows a pointer click inside
     it near that same spot until SHIELD_MS after the OPENING tap — the
     double-tap interval. Timed from the show instead, a slow screen swap
     (a second on a software renderer) swallowed a deliberate tap on the next
     screen's primary, which sits where the last one was (multiplayer-room
     EDIT RACE: #sel-go then #rs-go). Keyboard activation (detail 0), a
     script's el.click() (untrusted) and automation (navigator.webdriver,
     whose bot-speed clicks are deliberate, as loading-card.js treats it)
     always pass; tests/unit/menu-a11y-audit.test.mjs covers the guard.
     Pointer down/up too (W34); only a click opens a window. An aria-busy
     layer (#carsetup builds off the click stack) holds it to the frame after
     its build: a ghost stamped before that frame picked GARAGE driver chip #6
     (UI matrix 2026-11-25 row 5). */
  const SHIELD_MS = 350, SHIELD_PX = 32, SHOW_LATE_MS = 5000;
  let lastTap = null, shield = null;
  // Time an event by its input stamp: a slow build queues the ghost (W34).
  const evtAt = (e) => (e && e.timeStamp > 0 && typeof performance !== "undefined" && performance.timeOrigin > 0
    ? performance.timeOrigin + e.timeStamp : Date.now());
  function shieldLayer(layer) {
    shield = null;
    if (!lastTap || Date.now() - lastTap.at >= SHOW_LATE_MS) return;
    const s = shield = { layer, until: lastTap.at + SHIELD_MS, x: lastTap.x, y: lastTap.y, cap: Date.now() + SHOW_LATE_MS };
    // A rAF runs just before its frame paints: the first one past the build stamps the frame.
    const tick = () => {
      if (shield !== s || Date.now() > s.cap) return;
      if (layer.getAttribute("aria-busy") === "true") requestAnimationFrame(tick);
      else { s.building = false; s.until = Math.max(s.until, Date.now()); }
    };
    if (layer.getAttribute && layer.getAttribute("aria-busy") === "true" && typeof requestAnimationFrame === "function") { s.building = true; requestAnimationFrame(tick); }
  }
  function onClickShield(e) {
    const isClick = e.type === "click";
    if (!e.isTrusted || (isClick && e.detail === 0)) return;
    if (typeof navigator !== "undefined" && navigator && navigator.webdriver === true) return;
    const s = shield, now = evtAt(e);
    if (s && (s.building ? now < s.cap : now < s.until) && s.layer.contains(e.target) &&
        Math.hypot(e.clientX - s.x, e.clientY - s.y) <= SHIELD_PX) {
      e.preventDefault();
      // A pointer event stops short of its target only: other window-capture
      // listeners (input.js's hold-release net) must still see the lift.
      if (isClick) e.stopImmediatePropagation(); else e.stopPropagation();
      return;
    }
    if (isClick) lastTap = { at: now, x: e.clientX, y: e.clientY };
  }

  function init() {
    Log.info("ui", "TopModal.init");
    scan();
    scanLayers();
    const rotate = document.getElementById("rotate-device"); if (rotate) tabWrap(rotate);
    syncMenuIsolation();
    document.addEventListener("keydown", onEscape, true);
    document.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("click", onClickShield, true);
    window.addEventListener("pointerdown", onClickShield, true);
    window.addEventListener("pointerup", onClickShield, true);
  }

  // docs/PERF-FINDINGS.md defer trap: !== "complete" preserves today's wait and stays correct under defer.
  if (document.readyState !== "complete")
    document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();

  return { wire, onEscape, onFocusIn, wireLayer, scanLayers, landing, keepFocus, syncMenuIsolation, escapeFirst, escapeTop, claimEscape, onEscapeClaim, onClickShield };
})();
