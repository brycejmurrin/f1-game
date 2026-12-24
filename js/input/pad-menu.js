/* InputPadMenu: gamepad/phone menu navigation, focus seeding and held-direction repeats. Factory instances own their state. */
"use strict";

const InputPadMenu = (function () {
  function create({ btnDown, btnEdge, nowMs, getPadAxisMap, padRest = () => 0, padButtons = (_id) => [], padBrand = () => "xbox", consumeButton = (_button) => {} }) {
    const PAD_NAV_DEADZONE = 0.22; // menu sticks only — larger so a resting stick does not creep

    let padNavDir = null;           // held direction while a menu is open, or null
    let padNavNextT = 0;            // nowMs() of the next synthesized repeat
    let padNavSeeded = false;       // one ArrowDown seed per open-menu session
    const padAxScratch = [];
    let padNavSeedLayer = null;    // UiLayers.top() (or the drill card) we last seeded for (a change re-arms)
    let padNavHeld = false;        // a direction held as a drill card came up is still steering: ignored until released
    const CARD_ARM_MS = 400;
    let cardArmT = 0;   // a drill card takes the pad from this time on
    const PAD_NAV_DELAY_MS = 450;   // delay before the first repeat
    const PAD_NAV_REPEAT_MS = 130;  // interval between repeats while held
    const PAD_NAV_KEYS = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
    let focusRoot = null;
    let frameDoc = null;            // a lesson frame's document wearing the ring too

    // Synthetic arrows move DOM focus, but Safari can keep touch modality
    // and suppress :focus-visible. Arm the existing pad ring on actual input.
    function showGamepadFocus(scope) {
      if (!document.documentElement || !(window.MenuNav?.activeLayer() || padCard())) return;
      if (!focusRoot) {
        focusRoot = document.documentElement;
        focusRoot.dataset.gamepadNav = "on";
        document.addEventListener("pointerdown", clearGamepadFocus, true);
        window.addEventListener("keydown", clearGamepadFocus, true);
      }
      // A touch or key inside a lesson frame never reaches the parent's listeners.
      const doc = (scope ?? padFrameScope())?.doc || null;
      if (doc === frameDoc) return;
      clearFrameRing();
      if (!doc?.documentElement) return;
      frameDoc = doc;
      doc.documentElement.dataset.gamepadNav = "on";
      doc.addEventListener("pointerdown", clearGamepadFocus, true);
      doc.addEventListener("keydown", clearGamepadFocus, true);
    }

    function clearFrameRing() {
      if (!frameDoc) return;
      try {
        delete frameDoc.documentElement.dataset.gamepadNav;
        frameDoc.removeEventListener("pointerdown", clearGamepadFocus, true);
        frameDoc.removeEventListener("keydown", clearGamepadFocus, true);
      } catch (_) { /* the lesson already unloaded */ }
      frameDoc = null;
    }

    function clearGamepadFocus(event) {
      if (event?.isTrusted === false) return;
      clearFrameRing();
      if (!focusRoot) return;
      delete focusRoot.dataset.gamepadNav;
      focusRoot = null;
      document.removeEventListener("pointerdown", clearGamepadFocus, true);
      window.removeEventListener("keydown", clearGamepadFocus, true);
    }

    /* A LESSON FRAME OWNS THE PAD. Learn's labs are same-origin iframes
       (iframe[data-pad-scope], js/ui/learn-door.js); a synthetic arrow sent to
       the parent only reached its Back button (#6275). While one is showing in
       the active layer, directions and confirm walk the frame's own controls in
       document order; B still goes to the layer, whose Back leaves the lesson. */
    // The frame's controls: the one focusable selector (Dom.FOCUSABLE, #7899), then the same
    // drop of disabled, boxless (a hidden input has no box), inert and aria-hidden controls.
    function padFrame() {
      const layer = window.MenuNav?.activeLayer();
      const frame = layer?.querySelector?.("iframe[data-pad-scope]:not([hidden])");
      if (!frame) return null;
      let doc = null;
      try { doc = frame.contentDocument; } catch (_) { /* cross-origin: not ours to walk */ }
      return doc?.body ? { frame, doc } : null;
    }
    function padFrameScope() {
      const open = padFrame();
      // A frame still loading (or with nothing to walk) leaves the parent in charge.
      const list = open ? frameControls(open.doc) : [];
      return list.length ? { frame: open.frame, doc: open.doc, list } : null;
    }
    // LT/RT PAGE THE OPEN LESSON (#14759): the pane its focused control scrolls in, else its document. Directions only
    // hop between controls, so text past the last one was unreachable. True while a lesson is open: the page behind stays put.
    const PAGE_FRAC = 0.9;          // MenuNav's page step: just under a screenful
    function padPageFrame(sign) {
      const open = padFrame();
      if (!open) return false;
      const { doc } = open, active = doc.activeElement, root = doc.scrollingElement || doc.documentElement;
      const room = (el) => (sign > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop > 1 : el.scrollTop > 1);
      let pane = root;
      for (let el = active?.parentElement; el && el !== root && el !== doc.body; el = el.parentElement) {
        if (/auto|scroll/.test(doc.defaultView.getComputedStyle(el).overflowY) && room(el)) { pane = el; break; }
      }
      if (!pane || !room(pane)) return true;
      pane.scrollTop += sign * pane.clientHeight * PAGE_FRAC;
      // Focus travels with the page: left behind, the next direction would scroll straight back to it.
      const seen = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < root.clientHeight; };
      const list = frameControls(doc);
      if (list.includes(active) && !seen(active)) list.find(seen)?.focus({ preventScroll: true });
      return true;
    }
    function frameControls(doc) {
      return Array.from(doc.querySelectorAll(Dom.FOCUSABLE)).filter((el) => !el.disabled &&
        el.getClientRects().length > 0 && !el.closest?.("[inert], [aria-hidden='true']"));
    }
    function frameFocused(scope) {
      const el = scope.doc.activeElement;
      return el && scope.list.includes(el) ? el : null;
    }
    function frameFocus(scope, el) {
      scope.frame.focus?.({ preventScroll: true });
      el.focus({ preventScroll: true });
      el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    function padFrameNav(scope, dir) {
      const { list } = scope;
      const cur = frameFocused(scope);
      if (cur && padStepValue(cur, dir)) return;
      const step = dir === "up" || dir === "left" ? -1 : 1;
      const i = cur ? Math.max(0, Math.min(list.length - 1, list.indexOf(cur) + step)) : 0;
      frameFocus(scope, list[i]);
    }

    // Dispatch a synthetic keydown at `document` (not `window`) — measured: an
    // event dispatched at `window` only reaches WINDOW's own listeners, never
    // document's, because window has no descendants of its own in the event
    // path. MenuNav listens on `window` (capture); TopModal's Escape handler
    // listens on `document` (capture). Dispatching at `document` reaches both,
    // in the same order a real keypress would (window-capture, document-capture,
    // …, document-bubble, window-bubble).
    function padDispatchKey(key, physical = false) {
      // TARGET THE FOCUSED ELEMENT, the way a real key press does. An element's
      // OWN onkeydown is not in the path of an event dispatched at `document` —
      // the event's target IS document, so it never descends to the control —
      // and both tab rails are written that way (the garage's category rail,
      // js/garage/setup-sheet.js csTabKey, and the circuit filter chips). Those
      // rails own their axis, so MenuNav steps aside for them by design; with
      // the key dispatched at document their handlers never run, and a pad
      // cannot move along either rail (measured 2026-09-08: the D-pad sat on the
      // garage's TEAM tab while a real ArrowDown walked all fifteen). Bubbling from the control still reaches document
      // (TopModal's Escape) and window (MenuNav's capture listener), which is
      // what the dispatch-at-document note below the fallback was protecting.
      if (physical) showGamepadFocus();
      const el = document.activeElement;
      const target = el && el !== document.body && el.dispatchEvent ? el : document;
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }

    // A D-PAD DIRECTION ON A VALUE CONTROL. A synthetic ArrowRight does nothing
    // to a focused <select> or range slider — there is no UA default action for
    // an untrusted key — and MenuNav steps aside for the keys those controls
    // own, so a pad that landed on ACTIVE AERO's select or the UI SIZE slider
    // was stuck: Left/Right changed nothing, A did nothing (measured
    // 2026-09-08). Along the control's axis the pad steps the VALUE itself and
    // fires input/change the way a real key would; Up/Down go to MenuNav as
    // the ordinary row move they are for the keyboard too.
    function padNavKey(dir, physical = false) {
      const scope = padFrameScope();
      if (physical) showGamepadFocus(scope);
      if (scope) { padFrameNav(scope, dir); return; }
      if (padCard()) { DrillCard.pad(dir, padStepValue); return; }
      const el = window.MenuNav ? padFocusableInLayer() : document.activeElement;
      const key = PAD_NAV_KEYS[dir];
      const horizontal = dir === "left" || dir === "right";
      if (el && horizontal && el.tagName === "SELECT" && el._srLive) { padDispatchKey(key); return; }
      if (!padStepValue(el, dir)) padDispatchKey(key);
    }

    // Left/Right on a <select> or a range/number steps its value and fires
    // input/change in the control's own realm; true when it handled the press.
    function padStepValue(el, dir) {
      if (!el || el.disabled || (dir !== "left" && dir !== "right")) return false;
      const Ev = el.ownerDocument?.defaultView?.Event || Event;
      const t = el.tagName;
      const ty = t === "INPUT" ? String(el.type || "text").toLowerCase() : "";
      if (t === "SELECT") {
        const opts = el.options || [];
        const d = dir === "right" ? 1 : -1;
        // Wrap the native option indices, skipping disabled sentinels such as CUSTOM.
        const j = Dom.nextEnabledIndex(opts, el.selectedIndex, d, true);
        if (j >= 0 && j !== el.selectedIndex) {
          el.selectedIndex = j;
          el.dispatchEvent(new Ev("input", { bubbles: true }));
          el.dispatchEvent(new Ev("change", { bubbles: true }));
        }
        return true;
      }
      if (t === "INPUT" && (ty === "range" || ty === "number")) {
        const step = parseFloat(el.step) || 1;
        // A missing or non-numeric limit parses to NaN: unbounded, never NaN into el.value (#9206 I8).
        const min = parseFloat(el.min), max = parseFloat(el.max);
        // ONE PRESS IS A VISIBLE MOVE. UI / HUD / BUTTON SIZE step 0.25 over a
        // 130–260 span: stepping by `step` took 400–1040 D-pad presses. A pad
        // press covers ~1/40 of a bounded range (or the slider's own
        // data-pad-step), snapped to the step grid; never less than `step`.
        const ds = parseFloat(el.dataset && el.dataset.padStep);
        const span = max - min;
        const coarse = ds > 0 ? ds : (isFinite(span) && span > 0 ? span / 40 : step);
        const padStep = Math.max(step, Math.round(coarse / step) * step);
        const dec = Math.min(6, (String(el.step).split(".")[1] || "").length);
        const base = isFinite(min) ? min : 0;
        let v = (parseFloat(el.value) || 0) + (dir === "right" ? padStep : -padStep);
        v = +(base + Math.round((v - base) / step) * step).toFixed(dec);
        v = v < min ? min : v > max ? max : v;
        if (String(v) !== String(el.value)) {
          el.value = String(v);
          el.dispatchEvent(new Ev("input", { bubbles: true }));
          el.dispatchEvent(new Ev("change", { bubbles: true }));
        }
        return true;
      }
      return false;
    }

    // Factory-scope helpers: padNavDirOf runs every frame a pad is in a menu, so it
    // builds no closures or arrow callbacks (#11286 H6, audit4 UB2).
    // A wheel's pedals rest at -1: read as a stick they held a direction and
    // scrolled the menu on their own. The mapped pedal axes are not sticks.
    function isPedalAxis(axisMap, i) { return i === axisMap.throttle || i === axisMap.brake; }
    function stickDir(x, y) {
      const mx = Math.abs(x) >= PAD_NAV_DEADZONE ? Math.abs(x) : 0;
      const my = Math.abs(y) >= PAD_NAV_DEADZONE ? Math.abs(y) : 0;
      if (!mx && !my) return null;
      return my >= mx ? (y < 0 ? "up" : "down") : (x < 0 ? "left" : "right");
    }
    function paddleDown(pad, list) {
      if (!list) return false;
      // OK and Back own buttons 0 and 1 in either order, even while held.
      for (let i = 0; i < list.length; i++) if (list[i] > 1 && btnDown(pad, list[i])) return true;
      return false;
    }

    function padNavDirOf(pad, dpadOnly) {
      const axisMap = getPadAxisMap();
      const std = pad.mapping == null || pad.mapping === "standard";
      // Buttons 12-15 and axes 2/3 are the d-pad and the right stick ONLY on the
      // W3C standard layout. A wheel, flight stick or generic pad (mapping "")
      // numbers them as its maker pleased — a pedal resting at -1 on axis 1-3
      // held "up" forever. Such a device navigates by the steering axis the
      // player set up (left/right) and the paddles they bound (shift down/up).
      if (!std) {
        if (dpadOnly) return null;
        const sx = axisMap.steer;
        const ax = pad.axes || [];
        if (Number.isInteger(sx) && sx >= 0 && sx < ax.length) {
          // Wheel directions share driving's signed space; rest was measured AFTER inversion.
          const x = (ax[sx] || 0) * axisMap.steerInvert - padRest();
          if (Math.abs(x) >= PAD_NAV_DEADZONE) return x < 0 ? "left" : "right";
        }
        if (paddleDown(pad, padButtons("shiftDown"))) return "up";
        if (paddleDown(pad, padButtons("shiftUp"))) return "down";
        return null;
      }
      if (btnDown(pad, 12)) return "up";
      if (btnDown(pad, 13)) return "down";
      if (btnDown(pad, 14)) return "left";
      if (btnDown(pad, 15)) return "right";
      if (dpadOnly) return null;
      // A reused scratch array: this runs every frame a pad is in a menu (audit4 UB2).
      const src = pad.axes || [], ax = padAxScratch;
      ax.length = src.length;
      for (let i = 0; i < src.length; i++) ax[i] = isPedalAxis(axisMap, i) ? 0 : src[i];
      // CALIBRATE STICK lets a worn pad rest anywhere up to ±0.5 on the steer
      // axis; read raw, a rest past the dead zone auto-repeated one direction
      // forever. CalibratePad stores the offset after steerInvert, so keep the
      // corrected axis in the same left/right convention as driving.
      const sx = axisMap.steer;
      if (Number.isInteger(sx) && sx >= 0 && sx < ax.length && !isPedalAxis(axisMap, sx)) {
        ax[sx] = (ax[sx] || 0) * axisMap.steerInvert - padRest();
      }
      return stickDir(ax[0] || 0, ax[1] || 0) || stickDir(ax[2] || 0, ax[3] || 0);
    }

    function padFocusableInLayer() {
      const nav = window.MenuNav;
      const layer = nav && nav.activeLayer();
      if (!layer) return null;
      const active = document.activeElement;
      if (!nav.FOCUSABLE || !active?.matches?.(nav.FOCUSABLE) || active.getAttribute?.("aria-hidden") === "true") return null;
      return (nav.ownsFocus?.(layer, active) ?? layer.contains(active)) ? active : null;
    }

    // A FOCUSED POPUP MENU THAT IS NO SCREEN: the in-race camera picker (#campicker,
    // role=menu, js/camera/cam-picker.js) owns its arrows and Escape on its own
    // keydown, and no UiLayers entry covers it, so with no layer on top the pad and
    // the phone act on its focused item directly (#6271).
    function popupItem() {
      const active = document.activeElement;
      return active?.closest?.('[role="menu"]') && !active.disabled ? active : null;
    }

    // A LEARN DRILL CARD IS NO SCREEN EITHER (#14759): the briefing and the result card own their keys and no UiLayers
    // entry covers them, nor a strategy drill's decision panel (#14838). With no layer on top (the pause menu opens
    // over them) the pad and the phone act on the card through DrillCard.pad (js/learn-drills/drill-card.js).
    function padCard() {
      const card = typeof DrillCard === "undefined" ? null : DrillCard.padCard();   // first: top() can rescan the DOM
      return card && !window.UiLayers?.top() ? card : null;
    }

    // One ArrowDown into MenuNav — the empty path padActivate takes.
    // MenuNav has no seed helper of its own (it exports activeLayer / FOCUSABLE
    // only), so this is the one mover; never .focus() a node from here.
    function padSeedFocus() {
      if (padCard()) { DrillCard.pad("seed"); return; }
      if (!window.MenuNav || !window.MenuNav.activeLayer()) return;
      if (padFocusableInLayer()) return;
      if (padFrameScope()) return;   // a lesson is open: the first press enters it
      padDispatchKey("ArrowDown");
    }

    // A → activate. Synthetic events do NOT get a browser's native "Enter/Space
    // clicks the focused button" behaviour (isTrusted:false skips that default
    // action, same as the Escape case below) — so .click() the focused control
    // ourselves, mirroring MenuNav's own idea of "focusable" (MenuNav.FOCUSABLE).
    // If nothing is focused inside the active layer yet (pad used before any
    // direction press), there is nothing to click — seed focus instead, the same
    // way MenuNav's own first arrow press would, so the NEXT press has a target.
    // "One focus visual should always be visible" (research note §8) applies to
    // A as much as to a direction — and to the menu-open seed in padNavPoll.
    // `guard(el)` true = refuse this control (the phone's SELECT on a destructive one).
    function padActivate(guard) {
      const scope = padFrameScope();
      if (scope) {
        const el = frameFocused(scope);
        if (!el) { frameFocus(scope, scope.list[0]); return; }
        if (typeof guard === "function" && guard(el)) return false;
        const ty = (el.type || "").toLowerCase();
        if (el.tagName === "INPUT" && (ty === "range" || ty === "number")) return;
        el.click();
        return;
      }
      if (padCard()) return DrillCard.pad("press", guard);
      const focused = padFocusableInLayer() || (!window.MenuNav?.activeLayer() ? popupItem() : null);
      if (focused) {
        if (typeof guard === "function" && guard(focused)) return false;
        // A click on a focused range/number jumps the thumb to the click
        // coordinate — not "confirm this control". Left/Right already own it.
        const ty = (focused.type || "").toLowerCase();
        if (focused.tagName === "INPUT" && (ty === "range" || ty === "number")) return;
        focused.click();
        return;
      }
      padSeedFocus();
    }

    // B → Escape/Back. Gated on UiLayers.top() (not MenuNav.activeLayer(), which
    // deliberately excludes the photo-mode free camera) because a real Escape
    // key reaches the free camera too — it steps out of the fly-cam before
    // closing the tuner panel behind it.
    //
    // A real <dialog>'s "Escape closes it" is UA DEFAULT-ACTION behaviour tied to
    // a TRUSTED key event — Chromium's CloseWatcher takes the key's release, and
    // WebKit's older path takes the keydown's default action (see
    // docs/research/PLATFORM-INPUT-NOTES.md §1) — and neither fires for a
    // synthetic, untrusted KeyboardEvent (verified empirically: a dispatched
    // Escape keydown left an open <dialog> open). TopModal already wires a real
    // `cancel` listener on every dialog.screen that does exactly what a real
    // Escape does (presses the screen's own data-esc-close button) — so for a
    // <dialog> layer, meet THAT seam directly. The handful of screens that never
    // became <dialog>s (TopModal's own comment names them) go through
    // TopModal.onEscape, an ordinary document keydown listener with no such
    // trust requirement, so a synthetic keydown reaches it exactly like a real
    // Escape would.
    function padEscape() {
      const layer = window.UiLayers && window.UiLayers.top();
      if (padCard()) { DrillCard.pad("back"); return; }
      if (!layer) { if (popupItem()) padDispatchKey("Escape"); return; }
      // A NESTED modal (the Data Hub's telemetry popup: a showModal() dialog
      // inside #datahub, not a UiLayers entry) owns BACK, as it owns keyboard
      // Escape in js/ui/modal.js — cancelling the layer closed the whole hub.
      let inner = null;
      try { inner = Array.from(document.querySelectorAll(":modal")).filter((m) => m !== layer && layer.contains(m)).pop() || null; } catch (_) { /* no :modal support */ }
      if (inner && inner.tagName === "DIALOG") {
        inner.dispatchEvent(new Event("cancel", { cancelable: true }));
      } else if (layer.tagName === "DIALOG") {
        layer.dispatchEvent(new Event("cancel", { cancelable: true }));
      } else {
        padDispatchKey("Escape");
      }
    }

    // `opts` is a boolean dpadOnly (the per-frame caller, no literal) or the older
    // `{ dpadOnly }` object, still read for the specs and tests that pass one.
    function padNavPoll(pad, opts) {
      const dpadOnly = opts === true || !!opts?.dpadOnly;
      const card = padCard();
      const top = window.UiLayers?.top() || card;
      if (top !== padNavSeedLayer) {
        padNavSeedLayer = top;
        padNavSeeded = false;
        // A held direction belongs to the layer it first navigated. Re-arm it
        // when a child sheet/dialog opens so the new layer gets an immediate
        // arrow instead of inheriting the old layer's repeat deadline.
        padNavDir = null;
        padNavNextT = 0;
        padNavHeld = !!card;
        cardArmT = card ? nowMs() + CARD_ARM_MS : 0;
      }
      // A, B, the paddles and the stick are the car's too: a press meant for it as a card came up must not act on the card.
      const armed = nowMs() >= cardArmT;
      let dir = padNavDirOf(pad, dpadOnly);
      if (!armed) padNavHeld = true;
      if (!dir) padNavHeld = false;
      else if (padNavHeld) dir = null;
      // Nintendo's confirm is the physical A, which the standard mapping numbers 1.
      const nin = padBrand(pad) === "nintendo";
      const okBtn = nin ? 1 : 0, backBtn = nin ? 0 : 1;
      if (!padNavSeeded) {
        padNavSeeded = true;
        if (!dpadOnly && !dir && !btnEdge(pad, okBtn)) padSeedFocus();
      }
      if (dir) {
        const now = nowMs();
        const fresh = dir !== padNavDir;
        if (fresh || now >= padNavNextT) {
          padNavDir = dir;
          padNavKey(dir, true);
          padNavNextT = now + (fresh ? PAD_NAV_DELAY_MS : PAD_NAV_REPEAT_MS);
        }
      } else {
        padNavDir = null;   // released the instant input returns to neutral
      }
      if (pad.mapping == null || pad.mapping === "standard") {
        // Triggers page long panes; LB/RB step left/right. A wheel's mapping ""
        // puts paddles/pedals on vendor indices — those already navigate above.
        // A paging or shoulder press under a menu layer is consumed like OK/BACK
        // (a held trigger, or a rebound LB/RB, is not drive after close);
        // a bare popup (the in-race camera picker) pages nothing, so a held trigger keeps driving there.
        for (let b = 6; b < 8; b++) if (!dpadOnly && btnEdge(pad, b)) {
          if (card || window.MenuNav?.activeLayer()) consumeButton(b);
          if (!card && !padPageFrame(b < 7 ? -1 : 1)) padDispatchKey(b < 7 ? "PageUp" : "PageDown", true);
        }
        if (btnEdge(pad, 4)) { if (card || window.MenuNav?.activeLayer()) consumeButton(4); if (armed) padNavKey("left", true); }
        if (btnEdge(pad, 5)) { if (card || window.MenuNav?.activeLayer()) consumeButton(5); if (armed) padNavKey("right", true); }
      }
      if (btnEdge(pad, okBtn)) { consumeButton(okBtn); showGamepadFocus(); if (armed) padActivate(); }
      if (btnEdge(pad, backBtn)) { consumeButton(backBtn); showGamepadFocus(); if (armed) padEscape(); }
    }

    function remoteNav(dir) {
      if (!(window.MenuNav && window.MenuNav.activeLayer())) { if (padCard() || popupItem()) padNavKey(dir); return; }   // no screen on top: only a drill card or a popup menu moves
      if (!padFocusableInLayer() && !padFrameScope()) { padSeedFocus(); return; }
      padNavKey(dir);
    }
    function reset() {
      padNavDir = null; padNavSeeded = false; padNavSeedLayer = null;
      clearGamepadFocus();
    }
    return { poll: padNavPoll, activate: padActivate, escape: padEscape, remoteNav, card: padCard,
      releaseDirection() { padNavDir = null; }, reset };
  }

  /* DESTRUCTIVE CONTROLS (W26): a paired phone may walk every menu, but reset/delete/import/
     erase/wipe/clear/remove/forget need a tap on this screen. data-destructive opts in ("false"
     out); else id/class/name/aria-label/text are matched, camelCase split first (the regex is /i,
     so resetAll would glue the keyword to a letter, #7368); a file picker always counts. */
  const DESTRUCTIVE_RE = /(?:^|[^a-z])(reset|delete|del|import|erase|wipe|clear|remove|forget)(?![a-z])/i;
  function isDestructive(el) {
    if (!el || typeof el !== "object") return false;
    const attr = (n) => (typeof el.getAttribute === "function" ? el.getAttribute(n) : null);
    const flag = el.dataset && el.dataset.destructive !== undefined ? el.dataset.destructive : attr("data-destructive");
    if (flag != null) return String(flag).toLowerCase() !== "false";
    if (el.tagName === "INPUT" && String(el.type || "").toLowerCase() === "file") return true;
    const cls = typeof el.className === "string" ? el.className : "";
    const words = [el.id, cls, el.name, attr("aria-label"), el.textContent].filter((v) => typeof v === "string").join(" ");
    return DESTRUCTIVE_RE.test(words.replace(/([a-z\d])([A-Z])/g, "$1 $2"));
  }

  return { create, isDestructive };
})();
Object.freeze(InputPadMenu);
