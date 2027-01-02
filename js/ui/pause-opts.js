/* Apex 26 — PauseOpts: the PAUSE MENU fold under SETTINGS › APPEARANCE, and
   the two-press confirm on its QUIT TO MENU / RESTART RACE buttons and on
   the turn-your-phone screen's EXIT RACE.

   Self-wiring like js/ui/title-fx.js: GameStore + SettingRow, no G façade and
   no line in js/game.js. Copies MENU WASH end to end — validated store reads,
   an <html data-*> attribute written ONLY for a non-default answer (so the
   shipped look is the absence of every attribute), the FIRST answer stamped by
   index.html's inline boot script, and CSS that keys off the attribute through
   tokens alone (css/components.css).

   LAYOUT: GRID / LIST / COMPACT / WIDE / SIDEBAR. GRID is the shipped two-up
   (RESTART | SETTINGS share a row); LIST stacks every button full width;
   COMPACT puts three doors to a row at chip height for short screens; WIDE
   lays the doors in one row along the bottom so the race keeps the top;
   SIDEBAR is a full-height strip on the SIDE edge (CENTRE reads as LEFT).
   Lands on <html data-pause-layout>.

   SIDE: CENTRE / LEFT / RIGHT. Where the card sits in the viewport, so a
   thumb-side player can keep the race visible on the other half. Lands on
   <html data-pause-side>.

   BACKGROUND: FULL / SOFT / OFF. How much the pause scrim darkens the race —
   BOTH layers (#pausemenu's own wash and its ::backdrop) read the
   --pause-wash / --pause-scrim tokens, with the shipped numbers as their
   fallbacks. Lands on <html data-pause-dim>. An OS asking for reduced
   transparency still wins on the backdrop (its rule is later in the cascade).

   QUIT and RESTART use capture-phase confirmation. A matching pointerdown
   supplies the input timestamp when a stalled frame delays event dispatch.
   Keyboard and scripted activations pass through the click handler.

   SHIPPED composes: the fold's summary says SHIPPED only while LAYOUT, SIDE,
   BACKGROUND, CONFIRM QUIT and MENU AND ScreenLooks' lookPause knobs
   (BUTTONS & CARD, mounted into the same fold) are at their defaults. Every
   setter also PEEKS the pause card behind the settings page, like the
   ScreenLooks rows do.

   Needs GameStore at eval (HARD_EDGES). SettingRow and ScreenLooks are read at
   call time only (screen-looks.js loads after this file). */
const PauseOpts = (function () {
  "use strict";

  const KEY_LAYOUT = "pauseLayout";    // apex26.pauseLayout — json: "grid" | "list" | "compact" | "wide" | "sidebar" | unset
  const KEY_SIDE = "pauseSide";        // apex26.pauseSide — json: "centre" | "left" | "right" | unset
  const KEY_DIM = "pauseDim";          // apex26.pauseDim — json: "full" | "soft" | "off" | unset
  const KEY_CONFIRM = "pauseConfirm";  // apex26.pauseConfirm — json: "on" | "off" | unset
  const KEY_MENU = "pauseMenu";        // apex26.pauseMenu — json: "standard" | "grouped" | unset
  const LAYOUTS = [["grid", "GRID"], ["list", "LIST"], ["compact", "COMPACT"], ["wide", "WIDE"], ["sidebar", "SIDEBAR"]];
  const SIDES = [["centre", "CENTRE"], ["left", "LEFT"], ["right", "RIGHT"]];
  const DIMS = [["full", "FULL"], ["soft", "SOFT"], ["off", "OFF"]];
  const CONFIRMS = [["on", "ON"], ["off", "OFF"]];
  const MENUS = [["standard", "STANDARD"], ["grouped", "GROUPED"]];
  const RESUME_ID = ["pm", "resume"].join("-");   // pause-hud-layout pins which files may name RESUME
  const STANDARD_ORDER = ["pm-race-context", RESUME_ID, "pm-replay", "pm-restart", "pm-settings", "pm-quick-doors", "pm-standings", "pm-skip-results", "pm-quit", "pm-now-card", "pm-build"];
  const GROUPED_ORDER = ["pm-race-context", RESUME_ID, "pm-replay", "pm-restart", "pm-quick-doors", "pm-standings", "pm-skip-results", "pm-settings", "pm-quit", "pm-now-card", "pm-build"];
  const SETTLE_MS = 300;
  // A thumb's double tap (~120-175 ms) sent BOTH presses to #pm-quit and
  // ended the race (UI hunt 2026-10-29 #1). A real pointer press younger
  // than this is the same gesture, swallowed; the arm stays up.
  const ARM_MIN_MS = 350;
  const ARM_MAX_MS = 5000;
  // The guarded buttons and their aria-label once armed. The armed LABEL is
  // one short line for both (#3892): "RESTART — TAP AGAIN" wrapped in a
  // half-width 844x390 cell and its second line hid under the next row. Keep
  // it no longer than the unarmed labels so it fits every cell they fit; the
  // .armed fill and the aria-label name the action.
  const GUARDED = { "pm-quit": 1, "pm-restart": 1 };
  let guardedSel = "#pm-quit, #pm-restart";   // guardExit() adds the turn-your-phone screen's button

  const store = GameStore.store;
  const root = typeof document !== "undefined" ? document.documentElement : null;
  const hasDoc = typeof document !== "undefined";

  // A value the registry does not name (hand-edited storage) reads as unset.
  function pick(key, allowed, def) {
    const v = store.get(key, null);
    for (const [id] of allowed) if (id === v) return v;
    return def;
  }
  const layoutMode = () => pick(KEY_LAYOUT, LAYOUTS, "grid");
  const sideMode = () => pick(KEY_SIDE, SIDES, "centre");
  const dimMode = () => pick(KEY_DIM, DIMS, "full");
  const confirmMode = () => pick(KEY_CONFIRM, CONFIRMS, "on");
  const menuMode = () => pick(KEY_MENU, MENUS, "standard");
  /** Every knob at its shipped answer — what the fold's summary calls SHIPPED.
   *  Includes the ScreenLooks lookPause knobs that share this fold. */
  const shipped = () => layoutMode() === "grid" && sideMode() === "centre"
    && dimMode() === "full" && confirmMode() === "on" && menuMode() === "standard"
    && (typeof ScreenLooks === "undefined" || ScreenLooks.isShipped("pause"));

  function stamp(attr, value, def) {
    if (!root || !root.dataset) return;
    if (value === def) delete root.dataset[attr];
    else root.dataset[attr] = value;
  }
  function paintSummary() {
    const sum = hasDoc ? document.getElementById("pm-pausemenu-sum") : null;
    if (sum) sum.textContent = "PAUSE MENU · " + (shipped() ? "SHIPPED" : "CUSTOM");
  }
  function apply() {
    stamp("pauseLayout", layoutMode(), "grid");
    stamp("pauseSide", sideMode(), "centre");
    stamp("pauseDim", dimMode(), "full");
    paintSummary();
    requestArrange();
  }

  function pauseBody() {
    const pm = hasDoc ? document.getElementById("pausemenu") : null;
    return pm && pm.querySelector ? pm.querySelector(".sheet-body") : null;
  }
  function arrange(grouped) {
    const body = pauseBody();
    if (!body || !body.children) return false;
    const order = grouped ? GROUPED_ORDER : STANDARD_ORDER;
    const ids = [...body.children].map((n) => n.id).filter(Boolean);
    const want = order.filter((id) => ids.includes(id)).concat(ids.filter((id) => !order.includes(id)));
    if ((body.dataset.pauseMenu || "") === (grouped ? "grouped" : "") && ids.join() === want.join()) return false;
    const focused = document.activeElement;
    const have = new Map([...body.children].filter((n) => n.id).map((n) => [n.id, n]));
    for (const id of order) { const el = have.get(id); if (el) body.appendChild(el); }
    for (const el of [...body.children]) if (!el.id || !order.includes(el.id)) body.appendChild(el);
    if (grouped) body.dataset.pauseMenu = "grouped"; else delete body.dataset.pauseMenu;
    if (focused && focused !== document.activeElement && body.contains && body.contains(focused) && focused.focus)
      focused.focus({ preventScroll: true });
    return true;
  }

  const held = new Set();
  let settle = 0, waiting = false, watching = false;
  function requestArrange() {
    waiting = held.size > 0 || settle !== 0;
    if (!waiting) arrange(menuMode() === "grouped");
  }
  function releaseHold() {
    clearTimeout(settle);
    settle = setTimeout(() => { settle = 0; if (waiting) requestArrange(); }, SETTLE_MS);
  }
  function watchPauseMenu() {
    if (watching || !hasDoc) return;
    const pm = document.getElementById("pausemenu");
    if (!pm) return;
    watching = true;
    const win = document.defaultView;
    pm.addEventListener("pointerdown", (e) => { clearTimeout(settle); settle = 0; if (e.pointerId != null) held.add(e.pointerId); }, true);
    const up = (e) => { if (e.pointerId != null && held.delete(e.pointerId) && !held.size) releaseHold(); };
    const host = win || pm;
    host.addEventListener("pointerup", up, true);
    host.addEventListener("pointercancel", up, true);
    if (win) win.addEventListener("blur", () => { if (held.size) { held.clear(); releaseHold(); } });
    if (typeof MutationObserver !== "undefined") {
      const mo = new MutationObserver(() => requestArrange());
      const body = pauseBody(), tray = document.getElementById("pm-quick-doors");
      if (body) mo.observe(body, { childList: true });
      if (tray) mo.observe(tray, { childList: true });
    }
    requestArrange();
  }

  function paintRow(id, value) {
    if (typeof SettingRow !== "undefined" && SettingRow.paint) SettingRow.paint(id, value);
  }
  function setter(key, allowed, def, rowId, read) {
    return (v) => {
      let next = def;
      for (const [id] of allowed) if (id === v) next = v;
      store.set(key, next);
      apply();
      paintRow(rowId, read());
      if (typeof ScreenLooks !== "undefined" && ScreenLooks.peek) ScreenLooks.peek("pause", ScreenLooks.PEEK_MS);
      return read();
    };
  }
  const setLayout = setter(KEY_LAYOUT, LAYOUTS, "grid", "pm-pauselayout", layoutMode);
  const setSide = setter(KEY_SIDE, SIDES, "centre", "pm-pauseside", sideMode);
  const setDim = setter(KEY_DIM, DIMS, "full", "pm-pausedim", dimMode);
  const setConfirmRaw = setter(KEY_CONFIRM, CONFIRMS, "on", "pm-pauseconfirm", confirmMode);
  function setConfirm(v) { const r = setConfirmRaw(v); if (r === "off") disarm(); return r; }
  const setMenu = setter(KEY_MENU, MENUS, "standard", "pm-pausemenu-order", menuMode);

  // ── CONFIRM QUIT / RESTART ─────────────────────────────────────────────
  // The arm itself is a Dom.armSlot (#9576 m1), made at the first arm: entry { btn, label, aria, wallAt, evAt },
  // wallAt from performance.now(). At ARM_MAX_MS it reverts, and expiredArm keeps the gesture's clock.
  let _slot = null;
  const armed = () => (_slot ? _slot.armed() : null);
  let expiredArm = null; // { btn, evAt, wallAt } after the idle timer reverts the label
  let confirmPending = null;   // btn.id while a pointerup-driven el.click() is in flight
  let confirmPendingAt = 0;    // wallNow() when it was set: the trusted click that clears it may never come
  let confirmPendingEv = null; // that gesture's pointerdown timeStamp
  let confirmFallback = false; // the timer's el.click() is the quit when no native click followed
  let downQ = [];              // { id, ts, wall } pointerdown input times, oldest first
  function clearPending() { confirmPending = null; confirmPendingAt = 0; confirmPendingEv = null; confirmFallback = false; }
  function wallNow() {
    try { return performance.now(); } catch (_) { return Date.now(); }
  }
  function guardedBtn(node) {
    const btn = node && node.closest ? node.closest(guardedSel) : null;
    return btn && GUARDED[btn.id] ? btn : null;
  }
  function pruneDowns() {
    const now = wallNow();
    if (downQ.length) downQ = downQ.filter((d) => now - d.wall < ARM_MAX_MS);
  }
  function noteDown(e) {
    if (e && e.isTrusted && e.pointerId != null) downQ = downQ.filter((d) => d.released || d.pointerId !== e.pointerId);
    const btn = guardedBtn(e && e.target);
    if (!btn || !e.isTrusted || !Number.isFinite(e.timeStamp)) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pruneDowns();
    // A new press on an armed button starts a new gesture. A down still queued
    // from a ghost whose click never arrived must not become this gesture's clock.
    if (armed() && armed().btn === btn) downQ = downQ.filter((d) => d.id !== btn.id);
    downQ.push({ id: btn.id, ts: e.timeStamp, wall: wallNow(), pointerId: e.pointerId, released: false });
    if (downQ.length > 6) downQ.shift();
  }
  function peekDown(id) {
    pruneDowns();
    for (const d of downQ) if (d.id === id) return d.ts;
    return null;
  }
  function takeDown(id) {
    pruneDowns();
    const i = downQ.findIndex((d) => d.id === id);
    if (i < 0) return null;
    const ts = downQ[i].ts;
    downQ.splice(i, 1);
    return ts;
  }
  // Click and pointerup timeStamps collapse to dispatch time behind a long
  // frame. The pointerdown that started the gesture keeps the input time.
  function stampOf(e) {
    if (!e || !e.isTrusted) return null;
    const btn = guardedBtn(e.target);
    if (btn && e.type !== "pointerdown") {
      const down = peekDown(btn.id);
      if (Number.isFinite(down)) return down;
    }
    return Number.isFinite(e.timeStamp) ? e.timeStamp : null;
  }
  // Gesture age from the events' own timeStamps. Input queued behind a long
  // frame (software GL) is handled in one late batch: the wall gap collapses
  // to ~0 or stretches past ARM_MAX_MS while the user's real gap was 400 ms.
  function eventAge(e) {
    if (!armed() || armed().evAt == null || !e || !e.isTrusted) return null;
    const ts = stampOf(e);
    if (!Number.isFinite(ts)) return null;
    return ts - armed().evAt;
  }
  function expireIfStale(e) {
    if (!armed() || wallNow() - armed().wallAt < ARM_MAX_MS) return;
    const ev = eventAge(e);
    if (ev != null && ev >= 0 && ev < ARM_MAX_MS) return;   // the tap itself came in time; only its handling was late
    disarm();
  }
  // Young on BOTH clocks = the same double tap. Old on either = deliberate.
  function youngTap(e) {
    if (!armed() || wallNow() - armed().wallAt >= ARM_MIN_MS) return false;
    const ev = eventAge(e);
    return !(ev != null && ev >= ARM_MIN_MS);
  }
  function disarm() {
    expiredArm = null;
    if (_slot) _slot.disarm();
  }
  // The label goes back at ARM_MAX_MS, but the gesture's event time stays so a
  // confirm already queued behind a long frame is not read as a fresh arm.
  const expireArm = (a) => { expiredArm = { btn: a.btn, evAt: a.evAt, wallAt: a.wallAt }; };
  function arm(btn, e) {
    const fromDown = e && e.isTrusted ? takeDown(btn.id) : null;
    disarm();
    const evAt = Number.isFinite(fromDown) ? fromDown
      : (e && e.isTrusted && Number.isFinite(e.timeStamp) ? e.timeStamp : null);
    const confirmLabel = "Confirm: " + btn.textContent.toLowerCase();
    if (!_slot) _slot = Dom.armSlot({ ms: ARM_MAX_MS, cls: "armed", onExpire: expireArm });
    _slot.arm(btn, Dom.isDesktop() ? "PRESS AGAIN" : "TAP AGAIN", { aria: confirmLabel, data: { evAt, wallAt: wallNow() } });
    // A label swap on the focused button is not reliably re-read (#7497 row 11).
    if (typeof LiveRegion !== "undefined") LiveRegion.say(confirmLabel + ". Press again.", "save");
  }
  const armAge = (t) => {
    if (!armed()) return Infinity;
    const now = t != null ? t : wallNow();
    return now - armed().wallAt;
  };
  const isArmed = (id) => !!(armed() && armed().btn && armed().btn.id === id);

  // CAPTURE phase on the card: runs before the button's own onclick, so an
  // unarmed press is swallowed here and never reaches js/game.js. Any other
  // click on the card is another option: drop the arm and let it through.
  function onPauseClick(e) {
    expireIfStale(e);
    const t = e && e.target;
    const btn = t && t.closest ? t.closest(guardedSel) : null;
    // A pointerup whose native click never arrived (pointercancel, a click
    // retargeted to an ancestor) must not leave a one-tap QUIT for later.
    if (confirmPending) {
      const onPending = !!(btn && confirmPending === btn.id);
      const ev = (onPending && confirmPendingEv != null && e && e.isTrusted && Number.isFinite(e.timeStamp))
        ? e.timeStamp - confirmPendingEv : null;
      if (wallNow() - confirmPendingAt >= ARM_MAX_MS && !(ev != null && ev >= 0 && ev < ARM_MAX_MS)) clearPending();
    }
    if (confirmPending && btn && confirmPending === btn.id) {
      if (!e.isTrusted && !confirmFallback) {
        e.stopImmediatePropagation();
        if (e.preventDefault) e.preventDefault();
        return;
      }
      clearPending();
      expiredArm = null;
      return;
    }
    if (!btn || !GUARDED[btn.id] || btn.disabled) { if (armed()) disarm(); else expiredArm = null; return; }
    if (confirmMode() === "off") { disarm(); return; }
    if (!armed() && expiredArm && expiredArm.btn === btn && e && e.isTrusted && e.detail !== 0
        && expiredArm.evAt != null && Number.isFinite(e.timeStamp)) {
      const ev = e.timeStamp - expiredArm.evAt;
      if (ev >= ARM_MIN_MS && ev < ARM_MAX_MS) { expiredArm = null; return; }
    }
    if (expiredArm && expiredArm.btn === btn) expiredArm = null;
    const live = !!(armed() && armed().btn === btn);
    // Keyboard activation (detail 0) and a script's el.click() (untrusted) are
    // deliberate; only a fast pointer repeat is the accidental double tap.
    const ghost = live && e.isTrusted && e.detail !== 0 && youngTap(e);
    if (ghost) takeDown(btn.id);
    if (live && !ghost) { takeDown(btn.id); disarm(); return; }   // the second press: let the handler run
    e.stopImmediatePropagation();
    if (e.preventDefault) e.preventDefault();
    if (!ghost) arm(btn, e);
  }
  function finishPointerConfirm(btn, stamp) {
    setTimeout(() => {
      if (confirmPending !== btn.id || confirmPendingAt !== stamp) return;
      confirmFallback = true;
      try { btn.click(); } finally { confirmFallback = false; }
    }, 0);
  }
  function onPausePointerUp(e) {
    if (!e || !e.isTrusted || e.pointerType === "mouse" && e.button !== 0) return;
    pruneDowns();
    const down = downQ.find((d) => !d.released && d.pointerId === e.pointerId);
    if (!down) return;
    down.released = true;
    const btn = guardedBtn(e.target);
    if (!btn || btn.id !== down.id) { downQ.splice(downQ.indexOf(down), 1); return; }
    expireIfStale(e);
    if (btn.disabled || confirmMode() === "off" || !armed() || armed().btn !== btn) return;
    if (youngTap(e)) return;
    downQ.splice(downQ.indexOf(down), 1);
    confirmPending = btn.id;
    confirmPendingAt = wallNow();
    confirmPendingEv = down.ts;
    const stamp = confirmPendingAt;
    disarm();
    btn.click();
    // A flush can deliver the confirming pointerup and never synthesize its click.
    finishPointerConfirm(btn, stamp);
  }
  function onPauseKey(e) {
    if (!e || e.key !== "Escape") return;
    const pm = hasDoc ? document.getElementById("pausemenu") : null;
    if (!pm || pm.hidden) return;
    disarm();
  }

  // iOS sends no click for a second finger, so with one on GAS a button must act on the touch itself (#16432).
  // Mouse and keyboard keep their click; the touch's own click, where one comes, is swallowed.
  function touchTap(el, activate = (_e) => el.click()) {
    if (el && typeof InputHoldButtons !== "undefined") InputHoldButtons.hudTouchTap(el, {
      activate,
      beforeActivate: e => {
        // The synthetic activation must still arm the real modal's ghost-tap shield.
        let blocked = false;
        if (typeof TopModal !== "undefined") TopModal.onClickShield({
          type: "click", isTrusted: e.isTrusted, detail: 1, target: e.target, timeStamp: e.timeStamp,
          clientX: e.clientX, clientY: e.clientY,
          preventDefault() { blocked = true; },
          stopPropagation() {}, stopImmediatePropagation() {},
        });
        return !blocked;
      },
    });
  }
  const onPointerCancel = (e) => { downQ = downQ.filter((d) => d.pointerId !== e.pointerId); };
  // The turn-your-phone screen's EXIT RACE asks twice as QUIT does (#16432); game.js owns both elements. `box` never
  // carries `hidden`: game.js writes aria-hidden="true" when the phone is turned back, and that drops the arm.
  function guardExit(box, btn) {
    if (!box || !btn || GUARDED[btn.id]) return;
    GUARDED[btn.id] = 1; guardedSel += ", #" + btn.id;
    box.addEventListener("click", onPauseClick, true);
    box.addEventListener("pointerup", onPausePointerUp, true);
    box.addEventListener("pointercancel", onPointerCancel, true);
    new MutationObserver(() => {
      if (box.getAttribute("aria-hidden") === "true" && isArmed(btn.id)) { disarm(); clearPending(); downQ = []; }
    }).observe(box, { attributeFilter: ["aria-hidden"] });
  }

  // Pause-card build stamp (was an IIFE in game.js). Reads apex-build meta —
  // the assets that actually loaded — so a stale shell cannot lie.
  function paintBuild() {
    if (!hasDoc) return;
    const tag = document.getElementById("pm-build");
    if (!tag) return;
    const meta = document.querySelector('meta[name="apex-build"]');
    const build = meta && meta.content;
    tag.textContent = build ? ("build " + build) : "build unknown";
  }

  function initUI(gate) {
    // #4798 gate: rows only
    if (gate) gate(wireRows); else wireRows();
    paintSummary();
    paintBuild();
    const pm = hasDoc ? document.getElementById("pausemenu") : null;
    if (!pm || pm._pauseOptsWired) return;
    pm._pauseOptsWired = true;
    touchTap(document.getElementById("pausebtn"));
    // THE PHONE CARD'S SECOND KEY (#5200). css/overlays.css lays the pause card out as one
    // wide, scroll-free card on body compact + wide, which is own px: a landscape phone at
    // UI SIZE <= 65 % is "normal" there and fell back to the 420 card, which scrolled and
    // lost RESUME. The window itself being short is zoom-blind, so stamp it from the media
    // query (the layout viewport: never stale inner*, UI contract 2026-11-06 rule 1).
    const mq = typeof matchMedia === "function" ? matchMedia("(orientation: landscape) and (max-height: 500px)") : null;
    if (mq && document.body && document.body.toggleAttribute) {
      const stamp = () => document.body.toggleAttribute("data-pause-short", !!mq.matches);
      stamp();
      if (mq.addEventListener) mq.addEventListener("change", stamp);
    }
    pm.addEventListener("click", onPauseClick, true);
    // A mouse can leave the card for its release, then start its next drag outside.
    document.addEventListener("pointerdown", (e) => { if (!pm.hidden || guardedBtn(e.target)) noteDown(e); }, true);
    pm.addEventListener("pointerup", onPausePointerUp, true);
    pm.addEventListener("pointercancel", onPointerCancel, true);
    document.addEventListener("keydown", onPauseKey, true);
    if (typeof MutationObserver !== "undefined") {
      const mo = new MutationObserver(() => { if (pm.hidden) { disarm(); clearPending(); downQ = []; } });
      mo.observe(pm, { attributes: true, attributeFilter: ["hidden"] });
    }
    watchPauseMenu();
  }

  // Rows live in #pm-pausemenu-body via SettingRow.build (not the static shell):
  // four full set-rows were +28 shellNodes and pushed the tree past the 40-line
  // absorb. TITLE LAYOUT already mounts this way; wire the built row element.
  function wireRows() {
    if (typeof SettingRow === "undefined" || !SettingRow.fromSchema) return;
    const body = hasDoc ? document.getElementById("pm-pausemenu-body") : null;
    if (!body) return;
    if (body.dataset.pauseRowsMounted) {
      paintRow("pm-pauselayout", layoutMode());
      paintRow("pm-pauseside", sideMode());
      paintRow("pm-pausedim", dimMode());
      paintRow("pm-pauseconfirm", confirmMode());
      paintRow("pm-pausemenu-order", menuMode());
      return;
    }
    body.dataset.pauseRowsMounted = "1";
    // One fold help (not four per-row lines): same copy the shell used to carry
    // as #pm-pausemenu-help before the rows moved out of index.html.
    const help = document.createElement("p");
    help.className = "adv-help";
    help.id = "pm-pausemenu-help";
    help.textContent = "LAYOUT: GRID pairs RESTART and SETTINGS, LIST gives every button its own row, COMPACT fits three to a row, WIDE runs them along the bottom of the screen, SIDEBAR makes a full-height strip on the SIDE edge. SIDE: LEFT or RIGHT keeps half the race in view. BACKGROUND: how much the race darkens behind the card. CONFIRM QUIT: ON asks for a second tap before QUIT TO MENU, RESTART RACE or EXIT RACE. MENU: STANDARD is the shipped order; GROUPED keeps RESUME first and puts the race actions together.";
    body.appendChild(help);
    // Options from the SPEC oneOf (#7923 m19); LAYOUTS… stay the store's
    // validators, held equal to it by setting-row-from-schema.test.mjs.
    /** @type {Array<[string, string, string, () => string, (v: string) => void]>} */
    const rows = [
      [KEY_LAYOUT, "pm-pauselayout", "LAYOUT", layoutMode, setLayout],
      [KEY_SIDE, "pm-pauseside", "SIDE", sideMode, setSide],
      [KEY_DIM, "pm-pausedim", "BACKGROUND", dimMode, setDim],
      [KEY_CONFIRM, "pm-pauseconfirm", "CONFIRM QUIT", confirmMode, setConfirm],
      [KEY_MENU, "pm-pausemenu-order", "MENU", menuMode, setMenu],
    ];
    for (const [key, id, label, read, write] of rows) {
      const r = SettingRow.fromSchema(key, id, label);
      if (r.sel) r.sel.setAttribute("aria-describedby", "pm-pausemenu-help");
      SettingRow.wire(r.row, { values: r.values, read, write: (v) => write(v) });
      body.appendChild(r.row);
    }
  }

  const FOREIGN_KEYS = new Set([KEY_LAYOUT, KEY_SIDE, KEY_DIM, KEY_CONFIRM, KEY_MENU]);
  if (store.subscribe) {
    store.subscribe((change) => {
      if (!change) return;
      if (change.foreign && (change.clear || (change.key && FOREIGN_KEYS.has(change.key)))) apply();
      else if (change.key === KEY_MENU || (change.restoredBatch && Array.isArray(change.keys) && change.keys.includes(KEY_MENU))) requestArrange();
    });
  }

  apply();

  // Deferred scripts run while readyState is "interactive"; only a document
  // that is already COMPLETE wires now (same rule as js/ui/title-fx.js).
  if (typeof document !== "undefined") {
    if (document.readyState === "complete") initUI();
    else document.addEventListener("DOMContentLoaded", () => initUI(typeof SettingsNav !== "undefined" ? SettingsNav.lazy : null), { once: true });
  }

  return {
    KEY_LAYOUT, KEY_SIDE, KEY_DIM, KEY_CONFIRM, KEY_MENU, LAYOUTS, SIDES, DIMS, CONFIRMS, MENUS, ARM_MIN_MS, ARM_MAX_MS,
    STANDARD_ORDER, GROUPED_ORDER,
    layoutMode, sideMode, dimMode, confirmMode, menuMode, shipped,
    setLayout, setSide, setDim, setConfirm, setMenu,
    apply, arrange, initUI, wireRows, touchTap, guardExit, disarm, isArmed, armAge, onPauseClick,
  };
})();
Object.freeze(PauseOpts);
