/* Apex 26 — Dom: the DOM/format helpers every DOM-built screen shares
   (el / h / writer / paintFold / fmtLap / fmtRaceClock / fmtGap / isDesktop / safeInsets / FOCUSABLE). Pure functions over `document` — no game state,
   no G. armConfirm / armSlot are the one arm-to-confirm home (#9576 m1); skipButton the one SKIP builder (m2). oneOf is the shared [[id, label]] guard (#7923 m15). Loads before its first consumer (js/audio/panel.js in tools/manifest.cjs);
   career-ui and season-ui destructure it at eval. LazyEditorDoor shares this script
   slot (#7927 m4b): eagerScripts is exact, and this file already loads before the
   camera, lighting and flyby doors. It is a separate global, not a Dom method,
   because the door reads G. */
// eagerScripts is exact, so the door shares this file. The bare `var` (no `=`)
// keeps `const Dom` the file's first `name =` binding: moduleGlobals keys
// typeofGuards off that one name, and seed-dom rewrites that first const.
// `var` rather than a second `const` IIFE keeps the frozen Dom tail.
var LazyEditorDoor;
LazyEditorDoor = Object.freeze((function () {
  "use strict";
  // Both editor doors share one lazy bundle and one Settings route. Loading may
  // finish after BACK, resume or a newer door; only that visit may reveal a dock.
  let _pendingUiOpen = null;
  /**
   * @param {{ G: any, button: string, ensure: () => any, method: string, settings: string }} opts
   */
  function create({ G, button: buttonId, ensure, method, settings: settingsId }) {
    let pending = null, doorLabel = null;
    function cancel() {
      const request = pending;
      pending = null;
      if (request && request.observer) request.observer.disconnect();
      if (_pendingUiOpen === request) _pendingUiOpen = null;
    }
    function bind() {
      const button = G.$(buttonId);
      if (button) button.onclick = () => open(true);
    }
    function open(fromUi) {
      cancel();
      // Follow the button's owning Settings page when destinations are reorganized.
      const settings = G.$(settingsId), button = G.$(buttonId), host = button && button.closest('[id^="pm-panel-"]');
      const visible = () => !!(settings && !settings.hidden && host && !host.hidden);
      if (fromUi && !visible()) return Promise.resolve();
      if (fromUi && _pendingUiOpen) _pendingUiOpen.cancel();
      const request = { cancel, state: G.state, paused: G.paused, observer: null };
      pending = request;
      if (fromUi) {
        _pendingUiOpen = request;
        if (typeof MutationObserver !== "undefined") {
          request.observer = new MutationObserver(() => { if (pending === request) cancel(); });
          // Even hide-then-reopen ends the old visit. Observe only while waiting.
          request.observer.observe(settings, { attributes: true, attributeFilter: ["hidden"] });
          request.observer.observe(host, { attributes: true, attributeFilter: ["hidden"] });
        }
      }
      return Promise.resolve().then(ensure).then((real) => {
        if (pending !== request) return;
        const changed = request.observer && request.observer.takeRecords().length > 0;
        const allowed = !fromUi || (!changed && visible() && G.state === request.state && G.paused === request.paused);
        cancel(); // real.open hides Settings itself; release its observer first.
        if (!allowed) return;
        if (real && typeof real[method] === "function") {
          if (doorLabel && button) { button.textContent = doorLabel; doorLabel = null; }
          real[method]();
        } else if (fromUi && button) {
          doorLabel ||= button.textContent;
          button.textContent = doorLabel + " · RETRY";
        }
      }, (error) => {
        if (pending === request) cancel();
        Log.warn("game", "camera editor did not open", error);
      });
    }
    bind();
    return { open: () => open(false), cancel, bind };
  }
  return { create };
})());
const Dom = (function () {
  "use strict";

  // createElement with an optional class and text node. `text` goes through
  // textContent (never innerHTML), so any value is safe; null/undefined leave
  // the element empty.
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }

  // A props-and-children builder: `props` are element properties, except `attrs`,
  // whose entries go through setAttribute; `kids` are appended in order. The one
  // home of the fold builders screen-looks.js and title-layout.js each copied (#7923).
  function h(tag, props, kids) {
    const e = document.createElement(tag);
    for (const k in props || {}) {
      if (k === "attrs") { for (const a in props.attrs) e.setAttribute(a, props.attrs[a]); } else e[k] = props[k];
    }
    for (const c of kids || []) e.appendChild(c);
    return e;
  }

  // THE RACE HUD'S WRITE-CACHED SETTERS (#7923 member 1, carved out of js/ui/hud.js): the panel ticks ~10 Hz
  // but most fields hold steady, so each setter remembers what it last wrote per element and skips an equal
  // rewrite. writer() is one set with its own caches; GameHud builds one per instance and hands it to
  // HudReadouts.sectors and HudRadioLane as `write`. Housed here, not in its own file: the boot script budget
  // (boot-load-budget, eagerScripts) has no room for one more eager script.
  function writer() {
    const txt = new WeakMap();   // el -> last textContent
    const sty = new WeakMap();   // el -> { prop: lastVal }; remove through hUnstyle, or an equal rewrite is skipped
    const cls = new WeakMap();   // el -> last className
    const tog = new WeakMap();   // el -> { cls: lastBool }
    // .data, not a node swap: no :empty / root :has() re-run (docs/notes/PERF-P2-HTEXT-2026-10-18.md)
    function hText(el, v) { if (!el) return; if (txt.get(el) !== v) { txt.set(el, v); const t = el.firstChild; if (t && t.nodeType === 3 && !t.nextSibling && typeof v === "string" && v !== "") t.data = v; else el.textContent = v; } }
    function hStyle(el, prop, v) { if (!el) return; let m = sty.get(el); if (!m) { m = {}; sty.set(el, m); }
      if (m[prop] !== v) { m[prop] = v; if (prop.charCodeAt(0) === 45) el.style.setProperty(prop, v); else el.style[prop] = v; } }
    function hUnstyle(el, prop) { if (!el) return; const m = sty.get(el); if (m) delete m[prop]; if (el.style && el.style.removeProperty) el.style.removeProperty(prop); }
    function hClass(el, v) { if (!el) return; if (cls.get(el) !== v) { cls.set(el, v); el.className = v; } }
    function hToggle(el, c, on) { if (!el) return; let m = tog.get(el); if (!m) { m = {}; tog.set(el, m); } if (m[c] !== on) { m[c] = on; el.classList.toggle(c, on); } }
    function hAttr(el, name, value) { if (!el) return; const v = String(value); if (el.getAttribute(name) !== v) el.setAttribute(name, v); }
    // Compare the actual DOM so an external edit is repaired on the next tick.
    // Avoid repeated attribute mutations; hidden writes feed the visibility observer.
    function hHidden(el, on) { if (el && el.hidden !== !!on) el.hidden = !!on; }
    function hData(el, name, value) {
      if (!el || !el.dataset) return;
      if (value === null) { if (name in el.dataset) delete el.dataset[name]; }
      else { const v = String(value); if (el.dataset[name] !== v) el.dataset[name] = v; }
    }
    return { hText, hStyle, hUnstyle, hClass, hToggle, hAttr, hHidden, hData };
  }

  // A closed fold's summary line: `bits` is [[key, label], …]; each pair becomes
  // <span data-fold="key">label</span>, separated by " · ". The labels are the
  // callers' constants; & < > " escaped too: TILT carries a stored value (#5900, #9480).
  const foldHtml = new WeakMap();
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
  function paintFold(target, bits) {
    if (!target) return;
    const html = bits.map((p, i) =>
      `${i ? '<span data-fold="sep"> · </span>' : ""}<span data-fold="${esc(p[0])}">${esc(p[1])}</span>`).join("");
    const last = foldHtml.get(target);
    // innerHTML serializes entities, so remember the rendered spelling too.
    // Read it back before skipping: another owner may have changed the fold.
    if (last && last.html === html && target.innerHTML === last.rendered) return;
    target.innerHTML = html;
    foldHtml.set(target, { html, rendered: target.innerHTML });
  }

  // A lap time in seconds as 1:21.163 (58.402 under the minute). Anything that
  // is not a positive finite number — null, a DNF, a string, 0 — returns
  // `empty`, which the caller chooses (results.js wants null so a missing cell
  // stays blank; telemetry.js wants "—").
  function fmtLap(t, e = null, d = 3, m0 = false) {
    if (typeof t !== "number" || !isFinite(t) || t <= 0) return e;
    const k = 10 ** d, u = Math.round(t * k), m = Math.floor(u / 60 / k), r = (u - m * 60 * k) / k;
    const s = (r < 10 ? "0" : "") + r.toFixed(d);
    return m0 || m ? m + ":" + s : r.toFixed(d);
  }

  // A RACE-LENGTH clock: 1:32:14.530 past the hour, 59:59.999 under it (no
  // hours field), 0:59.999 under the minute. `digits` decimals (3: timing
  // sheet; 0: a whole-second playhead, which FLOORS — the seek bar must not
  // read the next second early). ROUND FIRST, then split: 3599.9996 split
  // first read "59:60.000". Not a finite number >= 0 → null.
  function fmtRaceClock(t, digits = 3) {
    if (typeof t !== "number" || !isFinite(t) || t < 0) return null;
    const k = Math.pow(10, digits);
    const u = digits ? Math.round(t * k) : Math.floor(t);
    const h = Math.floor(u / (3600 * k)), m = Math.floor((u - h * 3600 * k) / (60 * k));
    const r = (u - h * 3600 * k - m * 60 * k) / k;
    return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (r < 10 ? "0" : "") + r.toFixed(digits);
  }

  // A timing-sheet gap: +1.234; a string ("+1 LAP") passes through, <= 0 is the
  // leader ("—"), a non-number null. HUD form: HudReadouts.fmtGap.
  const fmtGap = (v) => typeof v === "string" ? v : typeof v !== "number" || !isFinite(v) ? null : v > 0 ? "+" + v.toFixed(3) : "—";

  // Signed overlap on one axis: zero for touching edges, negative for a gap.
  const overlapLength = (aStart, aEnd, bStart, bEnd) => Math.min(aEnd, bEnd) - Math.max(aStart, bStart);

  // The desktop tier: body.desktop, the one class every HUD and settings branch keys on.
  // `d` defaults to the page document (a module that was handed its own document passes it).
  // Null-guarded: no document, no body or no classList reads as not desktop.
  function isDesktop(d) {
    const doc = d || (typeof document !== "undefined" ? document : null);
    const b = doc && doc.body;
    return !!(b && b.classList && b.classList.contains("desktop"));
  }

  // THE SAFE-AREA INSETS, read one way (#7900). css/tokens.css publishes the notch and home-bar
  // insets as --sal/--sar/--sat/--sab on :root; every HUD, dock and overlay fit reads them here.
  // Returns { l, r, t, b } in CSS px from `root`'s computed style (default the page root). A value
  // that does not parse ("env(...)" in a bare engine, no getComputedStyle, a detached root that
  // throws) reads `fallback` (default 0); a caller that must tell "unreadable" from 0 passes NaN.
  // No clamp: a caller that wants >= 0 applies it (hud-layout's screenBounds does).
  function readInsets(el) {
    let cs = null;
    try { cs = el && typeof getComputedStyle === "function" ? getComputedStyle(el) : null; } catch (_) { cs = null; /* mini-dom / detached root */ }
    const read = (name) => {
      try { return cs && cs.getPropertyValue ? parseFloat(cs.getPropertyValue(name)) : NaN; } catch (_) { return NaN; }
    };
    return { l: read("--sal"), r: read("--sar"), t: read("--sat"), b: read("--sab") };
  }
  // Inside holdInsets(fn) one computed-style read serves every safeInsets call for the same root, until dropInsets()
  // (a fit pass calls it at its root writes) or the end of fn. The hold never outlives fn, so a notch swap at the
  // same window size is read afresh by the next fit (#15641). Unparsed values are held as NaN: each caller's own
  // fallback applies.
  let insetHold = null;
  function holdInsets(fn) {
    if (insetHold) return fn();
    insetHold = { el: null, raw: null };
    try { return fn(); } finally { insetHold = null; }
  }
  function dropInsets() { if (insetHold) insetHold.raw = null; }
  function safeInsets(root, fallback = 0) {
    const el = root || (typeof document !== "undefined" ? document.documentElement : null);
    let raw = insetHold && insetHold.el === el ? insetHold.raw : null;
    if (!raw) {
      raw = readInsets(el);
      if (insetHold) { insetHold.el = el; insetHold.raw = raw; }
    }
    const or = (v) => (Number.isFinite(v) ? v : fallback);
    return { l: or(raw.l), r: or(raw.r), t: or(raw.t), b: or(raw.b) };
  }

  // WHAT KEYBOARD AND PAD FOCUS MAY LAND ON — the one selector (#7899). MenuNav walks it,
  // Modal contains focus with it, the pad's lesson-frame walk and A-button seam read it;
  // each caller then drops what is disabled, aria-hidden or has no box. `summary` is a real
  // control: the fold headers on DISPLAY / STEERING / MUSIC open with Enter or the pad's A.
  // Pinned by tests/unit/focusable-selector-pin.test.mjs.
  const FOCUSABLE = "button:not([disabled]),a[href],input:not([disabled])," +
    "select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex='-1'])";
  // Shared quiet focus (#11855; older raw .focus({ preventScroll }) sites still remain): no scroll jump, and a detached or exotic node's
  // throw is swallowed. null/undefined and nodes without focus() are a no-op.
  function focusQuiet(el) { try { el?.focus?.({ preventScroll: true }); } catch (_) { /* detached */ } }
  // Usable = enabled, not aria-hidden, and shown (UiLayers.shown when loaded, else !hidden).
  function focusUsable(el) {
    return !!el && !el.disabled && el.getAttribute?.("aria-hidden") !== "true" &&
      (window.UiLayers?.shown ? window.UiLayers.shown(el) : !el.hidden);
  }
  // Every usable FOCUSABLE under root, in document order.
  function usableFocusables(root) { return root ? [...root.querySelectorAll(FOCUSABLE)].filter(focusUsable) : []; }

  // One id from a [[id, label], …] list, else `fallback`. null and undefined
  // become "" and miss unless that id is listed; anything else is matched with
  // String() on the id, never the label. The one home of the guard a11y-opts,
  // appearance-opts and captions each copied (#7923 m15).
  function oneOf(v, allowed, fallback) {
    const s = String(v == null ? "" : v);
    for (const [id] of allowed) if (id === s) return s;
    return fallback;
  }

  // aria-pressed from a truthy state: "true" / "false", one spelling (#6455 row 5).
  // A plain write every call, like the copies it replaces; a null element throws.
  function paintPressed(node, on) {
    node.setAttribute("aria-pressed", on ? "true" : "false");
  }

  // A tab or chip row's arrow keys (#6455 row 1): ArrowRight / ArrowLeft wrap,
  // Home / End jump; any other key returns null and the caller lets it pass.
  // An event lets Alt/Ctrl/Meta+Arrow (browser Back) pass (#11317).
  function rovingStep(key, at, count) {
    if (key?.key) key = key.altKey || key.ctrlKey || key.metaKey ? "" : key.key;
    if (key === "ArrowRight") return (at + 1) % count;
    if (key === "ArrowLeft") return (at - 1 + count) % count;
    if (key === "Home") return 0;
    if (key === "End") return count - 1;
    return null;
  }

  // Scan the caller's option collection from its current index. A full lap
  // can return the current enabled index; -1 means the scan found none.
  function nextEnabledIndex(options, at, step, wrap) {
    const n = options.length;
    for (let seen = 0; seen < n; seen++) {
      const next = at + step;
      if (!wrap && (next < 0 || next >= n)) break;
      at = wrap ? ((next % n) + n) % n : next;
      if (!options[at].disabled) return at;
    }
    return -1;
  }

  // ARM-TO-CONFIRM, one home (#9576 m1, #6454 row 8). armConfirm is G.armConfirm's
  // stateless idiom: the first press arms in place (label swap, .armed, the armed
  // state in an aria-label name), the second runs `action` and returns true. No
  // timer and no label restore: the caller's rebuild disarms.
  function armConfirm(btn, armedText, action) {
    const name = btn.getAttribute("aria-label");
    if (!btn.dataset.armed) {
      btn.dataset.armed = "1";
      btn.textContent = armedText;
      btn.classList.add("armed");
      if (name) { btn.dataset.name = name; btn.setAttribute("aria-label", "Confirm: " + name + ". Press again"); }
      return false;
    }
    delete btn.dataset.armed;
    btn.classList.remove("armed");
    if (btn.dataset.name) { btn.setAttribute("aria-label", btn.dataset.name); delete btn.dataset.name; }
    action();
    return true;
  }
  // armSlot: ONE armed button per group, for the timed sites. Each site keeps its
  // own numbers (`ms`, `cls`); they differ on purpose. arm(btn, text, o) disarms
  // the previous button, swaps the label (o.label is what comes back, default the
  // text now), sets o.aria as the armed aria-label, and copies o.data onto the
  // entry. disarm() puts label, class and aria back; take() ends the arm without
  // touching the label (the caller paints the result). At `ms` the slot disarms,
  // then calls onExpire(entry).
  /** @param {{ ms?: number, cls?: string, onExpire?: ((entry: any) => void) | null }} [opts] */
  function armSlot({ ms = 0, cls = "", onExpire = null } = {}) {
    let cur = null, timer = 0;
    const take = () => {
      clearTimeout(timer);
      const a = cur;
      cur = null;
      if (a && cls) a.btn.classList.remove(cls);
      return a;
    };
    const disarm = () => {
      const a = take();
      if (a) {
        a.btn.textContent = a.label;
        if (a.aria === null) a.btn.removeAttribute("aria-label");
        else if (a.aria !== undefined) a.btn.setAttribute("aria-label", a.aria);
      }
      return a;
    };
    const arm = (btn, text, o = {}) => {
      disarm();
      cur = Object.assign({ btn, label: o.label ?? btn.textContent }, o.data);
      if (o.aria) { cur.aria = btn.getAttribute("aria-label") ?? null; btn.setAttribute("aria-label", o.aria); }
      btn.textContent = text;
      if (cls) btn.classList.add(cls);
      if (ms) timer = setTimeout(() => { const a = disarm(); if (onExpire) onExpire(a); }, ms);
      return cur;
    };
    return { arm, disarm, take, armed: () => cur, is: (btn) => cur?.btn === btn };
  }

  // SKIP, one builder (#9576 m2, #6454 row 9): a type=button with its id, optional
  // class, label, hidden flag and click listener. Callers keep their own ids and
  // labels (specs read them) and append the button where they need it.
  /** @param {{ id: string, label?: string, cls?: string, hidden?: boolean, onClick?: ((e: any) => void) | null }} o */
  function skipButton({ id, label = "", cls = "", hidden = false, onClick = null }) {
    const b = document.createElement("button");
    b.id = id; b.type = "button";
    if (cls) b.className = cls;
    if (label) b.textContent = label;
    if (hidden) b.hidden = true;
    if (onClick) b.addEventListener("click", onClick);
    return b;
  }

  return { el, h, writer, paintFold, fmtLap, fmtRaceClock, fmtGap, overlapLength, isDesktop, safeInsets, holdInsets, dropInsets, FOCUSABLE, focusQuiet, focusUsable, usableFocusables, oneOf, paintPressed, rovingStep, nextEnabledIndex, armConfirm, armSlot, skipButton };
})();
Object.freeze(Dom);
