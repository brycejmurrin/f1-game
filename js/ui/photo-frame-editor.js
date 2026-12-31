"use strict";
/* PhotoFrameEditor — ADJUST BACKGROUND (#10272): frame the Home photo per orientation slot.
 * LAZY (LAZY_UI_PRESETS): PhotoStudio.adjust() loads it from Appearance (My photo) and Photo Studio.
 * A full-screen showModal() <dialog> painted with the shown slot's image through the same
 * PhotoStudio.frameCss the Home overlay uses. UiLayers.top() ranks it as the live :modal, so
 * TopModal's Escape and the Back gesture press its data-esc-close door (CANCEL) and the pad's B
 * sends its `cancel` event. The stage owns arrows (data-nav="own"): arrows pan, + / - / PageUp /
 * PageDown (pad triggers) zoom, Enter or the pad's A hands focus to DONE. Pure maths below are
 * unit-tested (tests/unit/photo-frame-editor.test.mjs). */
const PhotoFrameEditor = (function () {
  const SLOTS = ["landscape", "portrait"];
  const fix = (f) => PhotoStudio.clampFrame(f);

  // ── Pure maths. A frame f on a cw x ch box, image aspect ar (w / h). ──
  // The drawn image: cover size times zoom, its left/top edge where background-position puts it.
  function box(f, cw, ch, ar) {
    const W = Math.max(cw, ch * ar) * f.zoom, H = W / ar;
    return { W, H, left: (cw - W) * f.x, top: (ch - H) * f.y };
  }
  // Offset back to a position fraction; an axis with no overflow keeps its value (any value covers).
  const frac = (offset, room, keep) => (room < -1e-6 ? M4.clamp(offset / room, 0, 1) : keep);
  // Move the image by dx, dy screen px (a drag moves it with the finger).
  function pan(f, dx, dy, cw, ch, ar) {
    const b = box(f, cw, ch, ar);
    return fix({ x: frac(b.left + dx, cw - b.W, f.x), y: frac(b.top + dy, ch - b.H, f.y), zoom: f.zoom });
  }
  // Zoom to `zoom`, keeping the image point under (px, py) under it.
  function zoomAt(f, zoom, px, py, cw, ch, ar) {
    zoom = M4.clamp(zoom, 1, PhotoStudio.ZOOM_MAX);
    const b = box(f, cw, ch, ar), u = (px - b.left) / b.W, v = (py - b.top) / b.H, n = box({ ...f, zoom }, cw, ch, ar);
    return fix({ x: frac(px - u * n.W, cw - n.W, f.x), y: frac(py - v * n.H, ch - n.H, f.y), zoom });
  }
  // Two fingers from `a` to `b` ({x, y} midpoint, d spread): scale about a's midpoint, then follow the midpoint.
  function pinch(f, a, b, cw, ch, ar) {
    if (!(a.d > 0 && b.d > 0)) return pan(f, b.x - a.x, b.y - a.y, cw, ch, ar);
    return pan(zoomAt(f, f.zoom * b.d / a.d, a.x, a.y, cw, ch, ar), b.x - a.x, b.y - a.y, cw, ch, ar);
  }
  // A wheel notch (deltaY 100 px) zooms about 18%; a trackpad pinch (ctrlKey) is finer-grained and steeper.
  function wheel(f, e, px, py, cw, ch, ar) {
    const dy = (+e.deltaY || 0) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? ch : 1);
    return zoomAt(f, f.zoom * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.002)), px, py, cw, ch, ar);
  }
  const ZOOM_STEP = 1.15;
  // A key: arrows move the image a step (6% of the short side), + / - zoom about the centre; null = not ours.
  function key(f, k, cw, ch, ar) {
    const step = Math.round(Math.min(cw, ch) * 0.06);
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k];
    if (move) return pan(f, move[0], move[1], cw, ch, ar);
    const z = { "+": ZOOM_STEP, "=": ZOOM_STEP, PageUp: ZOOM_STEP, "-": 1 / ZOOM_STEP, _: 1 / ZOOM_STEP, PageDown: 1 / ZOOM_STEP }[k];
    return z ? zoomAt(f, f.zoom * z, cw / 2, ch / 2, cw, ch, ar) : null;
  }
  const spread = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, d: Math.hypot(p.x - q.x, p.y - q.y) });

  // ── Session: working frames per slot. CANCEL drops them; DONE writes the slots that changed. ──
  function session(api) {
    const saved = {}, work = {};
    for (const s of SLOTS) { saved[s] = api.frame(s); work[s] = { ...saved[s] }; }
    let slot = api.shownSlot() || api.orient();
    const same = (a, b) => Math.abs(a.x - b.x) < 5e-5 && Math.abs(a.y - b.y) < 5e-5 && Math.abs(a.zoom - b.zoom) < 5e-5;
    return {
      slot: () => slot,
      frame: () => work[slot],
      set: (f) => { work[slot] = fix(f); return work[slot]; },
      reset: () => { work[slot] = { ...PhotoStudio.DEFAULT_FRAME }; return work[slot]; },
      // Rotation: follow the slot whose image the new orientation shows.
      follow: () => { slot = api.shownSlot() || slot; return slot; },
      changed: () => SLOTS.some((s) => !same(work[s], saved[s])),
      // All or nothing (#10999 G257): a failed slot rolls back the slots already written, so CANCEL restores both.
      done: () => {
        const wrote = [];
        for (const s of SLOTS) {
          if (same(work[s], saved[s])) continue;
          if (!api.setFrame(work[s], s)) {
            // A rollback that cannot write leaves the new frame stored: CANCEL must not claim to undo it.
            for (const w of wrote) if (!api.setFrame(saved[w], w)) saved[w] = { ...work[w] };
            return false;
          }
          wrote.push(s);
        }
        for (const s of wrote) saved[s] = { ...work[s] };
        return true;
      },
      cancel: () => { for (const s of SLOTS) work[s] = { ...saved[s] }; },
    };
  }

  // ── The dialog. ──
  let live = null;
  function el(tag, attrs, text) {   // (tag, attrs, text): no string second argument, which class-usage reads as a class
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
    return n;
  }
  function open(opts) {
    opts = opts || {};
    if (live) return true;
    const P = PhotoStudio;
    if (!P.background()) return false;
    const s = session(P), opener = opts.opener || null;
    const dlg = el("dialog", { id: "photo-frame-editor", "aria-labelledby": "pfe-title", "aria-describedby": "pfe-help", "data-esc-close": "pfe-cancel" });
    const stage = el("div", { id: "pfe-stage", tabindex: "0", role: "group", "data-nav": "own",
      "aria-roledescription": "framing area", "aria-label": "Background photo. Arrow keys move it; plus and minus zoom; Enter goes to Done." });
    const bar = el("div", { id: "pfe-bar" }), head = el("div", { id: "pfe-head" });
    const title = el("h2", { id: "pfe-title" }, "ADJUST BACKGROUND"), slotTag = el("span", { id: "pfe-slot", "aria-live": "polite" });
    let touch = false;
    try { touch = matchMedia("(hover: none) and (pointer: coarse)").matches; } catch (_) { /* no media queries: keep the full help */ }
    const help = el("p", { id: "pfe-help" }, touch ? "Drag to move · pinch or use the ZOOM slider"
      : "Drag to move · pinch or scroll to zoom · arrows move, + and − zoom.");
    const zoomLabel = el("label", { for: "pfe-zoom" }, "ZOOM");
    const slider = el("input", { id: "pfe-zoom", type: "range", min: "100", max: String(P.ZOOM_MAX * 100), step: "5" });
    zoomLabel.appendChild(slider);
    const btn = (id, label, fn) => { const b = el("button", { id, type: "button" }, label); b.addEventListener("click", fn); return b; };
    const reset = btn("pfe-reset", "RESET", () => paint(s.reset()));
    const cancel = btn("pfe-cancel", "CANCEL", () => close("cancel"));
    const done = btn("pfe-done", "DONE", () => { if (s.done()) close("done"); else help.textContent = "The framing could not be saved. Device storage may be full; CANCEL keeps the last saved framing."; });
    const actions = el("div", { id: "pfe-actions" }); actions.append(reset, cancel, done);
    head.append(title, slotTag); bar.append(head, help, zoomLabel, actions); dlg.append(stage, bar);

    const dims = () => [window.innerWidth || 1, window.innerHeight || 1];
    let src = "";
    const repaint = () => { if (live && live.dialog === dlg) paint(s.frame()); };
    // Until the image decodes, gestures assume the screen's own aspect; the paint waits for the real one.
    const aspect = () => P.imageAspect(src, repaint) || dims()[0] / dims()[1];
    function paint(f) {
      const resetHeld = document.activeElement === reset;
      const [cw, ch] = dims(), css = P.frameCss(f, cw, ch, P.imageAspect(src, repaint));
      dlg.style.setProperty("--pfe-size", css.size); dlg.style.setProperty("--pfe-pos", css.pos);
      slider.value = String(Math.round(f.zoom * 100));
      slider.setAttribute("aria-valuetext", f.zoom.toFixed(2) + " times");
      reset.disabled = Math.abs(f.zoom - 1) < 5e-5 && Math.abs(f.x - 0.5) < 5e-5 && Math.abs(f.y - 0.5) < 5e-5;
      // Native disabled blurs the control (#14821). Only redirect when RESET held focus going in.
      if (resetHeld && reset.disabled) {
        const stageTab = stage.tabIndex >= 0 ? stage.tabIndex
          : (stage.getAttribute?.("tabindex") != null ? +stage.getAttribute("tabindex") : -1);
        if (stageTab >= 0 && typeof stage.focus === "function") stage.focus();
        else if (typeof done.focus === "function") done.focus();
      }
    }
    function follow() {
      const slot = s.follow();
      src = P.background(slot) || P.background();
      dlg.style.setProperty("--pfe-image", 'url("' + src + '")');
      slotTag.textContent = slot === "portrait" ? "PORTRAIT" : "LANDSCAPE";
      stage.setAttribute("aria-label", (slot === "portrait" ? "Portrait" : "Landscape") + " background photo. Arrow keys move it; plus and minus zoom; Enter goes to Done.");
      paint(s.frame());
    }
    const apply = (f) => paint(s.set(f));

    // Pointers: one drags, two pinch (incremental, so a pan held against an edge moves again at once on reversal).
    const pts = new Map();
    const pair = () => { const [p, q] = [...pts.values()]; return spread(p, q); };
    stage.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      try { stage.setPointerCapture(e.pointerId); } catch (_) { /* synthetic */ }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); stage.focus(); e.preventDefault();
    });
    stage.addEventListener("pointermove", (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      const [cw, ch] = dims(), before = pts.size >= 2 ? pair() : null;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      apply(before ? pinch(s.frame(), before, pair(), cw, ch, aspect()) : pan(s.frame(), dx, dy, cw, ch, aspect()));
    });
    const lift = (e) => pts.delete(e.pointerId);
    stage.addEventListener("pointerup", lift); stage.addEventListener("pointercancel", lift);
    // Capture can transfer without an up or cancel. Drop only the finger no longer owned by this stage.
    stage.addEventListener("lostpointercapture", (e) => { if (!stage.hasPointerCapture?.(e.pointerId)) lift(e); });
    stage.addEventListener("wheel", (e) => { e.preventDefault(); const [cw, ch] = dims(); apply(wheel(s.frame(), e, e.clientX, e.clientY, cw, ch, aspect())); }, { passive: false });
    // iOS Safari's own page pinch; touch-action: none covers the rest.
    stage.addEventListener("gesturestart", (e) => e.preventDefault());
    stage.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); done.focus(); return; }
      const [cw, ch] = dims(), next = key(s.frame(), e.key, cw, ch, aspect());
      if (!next) return;
      e.preventDefault(); e.stopPropagation(); apply(next);
      // MenuNav's capture listener pages PageUp / PageDown (the pad's triggers) before this: keep the stage focused.
      if (document.activeElement !== stage) stage.focus();
    });
    // The pad's A is a synthetic click (detail 0); a finger's tap-and-release is not a request to leave.
    stage.addEventListener("click", (e) => { if (!e.detail) done.focus(); });
    slider.addEventListener("input", () => { const [cw, ch] = dims(); apply(zoomAt(s.frame(), +slider.value / 100, cw / 2, ch / 2, cw, ch, aspect())); });
    // The native close request (Escape on a dialog, the pad's B): CANCEL, never a bare close.
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); close("cancel"); });
    let tall = window.innerHeight > window.innerWidth;
    const onResize = () => {
      const t = window.innerHeight > window.innerWidth;
      if (t === tall) return paint(s.frame());
      pts.clear(); // Old coordinates belong to the previous orientation, possibly a different photo.
      tall = t;
      follow();
    };
    window.addEventListener("resize", onResize);
    // The photo changed under the editor (a new image or a clear): its frame no longer applies.
    const onPhoto = (e) => { if (!(e.detail && e.detail.frame)) close("cancel"); };
    window.addEventListener("apex26:photo-background", onPhoto);

    function close(result) {
      if (!live) return;
      if (result !== "done") s.cancel();
      live = null;
      window.removeEventListener("resize", onResize);
      window.removeEventListener("apex26:photo-background", onPhoto);
      try { dlg.close(); } catch (_) { /* already closed */ }
      dlg.remove();
      if (opener && opener.isConnected !== false) opener.focus?.();
      opts.onClose?.(result);
    }
    live = { close, session: s, dialog: dlg };
    document.body.appendChild(dlg);
    // MOVE / FOLD the bar off the photo (#10923): PanelDock is lazy; attach once it is here.
    const mover = () => { if (live && live.dialog === dlg) PanelDock.attach(bar, { id: "frame", label: "background controls" }); };
    if (typeof PanelDock !== "undefined") mover();
    else if (typeof ScriptLoader !== "undefined") ScriptLoader.create().load(["js/ui/panel-dock.js"], [], { strict: true })
      .then(() => typeof PanelDock !== "undefined" && mover(), (e) => Log.warn("ui", "background editor mover did not load: " + (e && e.message || e)));
    follow();
    try { dlg.showModal(); } catch (_) { dlg.setAttribute("open", ""); }
    stage.focus();
    return true;
  }

  return Object.freeze({
    open, box, pan, zoomAt, pinch, wheel, key, session, ZOOM_STEP,
    isOpen: () => !!live, close: (result) => live && live.close(result || "cancel"),
  });
})();
