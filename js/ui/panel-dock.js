"use strict";
/* PanelDock — move a bottom overlay panel out of the way, or fold it to a compact bar (#10923).
 * Bryce (iPhone landscape): the instant-replay dock and ADJUST BACKGROUND covered the car / photo they control.
 * attach(panel, { id, label }) prepends a tools group: a GRIP (drag it up or down; a tap, Enter or Space flips
 * top / bottom; ArrowUp / ArrowDown snap) and a FOLD button (aria-expanded). The panel gets data-pd-edge
 * ("top" | "bottom") and data-pd-fold ("1" folded); its own CSS lays both out. The grip owns its pointers
 * (capture + stopPropagation + preventDefault), so a drag never pans the photo or scrubs the replay underneath.
 * State persists per panel id in ONE key, apex26.panelDock (JSON text {id: "edge[:f]"}). LAZY: loaded with
 * LAZY_UI_PRESETS or on demand by its two callers (replay-buf.js, photo-frame-editor.js). Pure maths below are
 * unit-tested (tests/unit/panel-dock.test.mjs). */
const PanelDock = (function () {
  const KEY = "apex26.panelDock";
  const DEFAULT = Object.freeze({ edge: "bottom", fold: false });
  const SLOP = 8;   // px of travel before a press is a drag, not a tap
  const FOLD_MAX = 0.2;   // a folded bar covers at most this share of the viewport height (#10923 Done-when)

  // ── Pure. ──
  function parse(raw) {
    const m = /^(top|bottom)(:f)?$/.exec(typeof raw === "string" ? raw : "");
    return m ? { edge: m[1], fold: !!m[2] } : { ...DEFAULT };
  }
  const serialize = (s) => (s.edge === "top" ? "top" : "bottom") + (s.fold ? ":f" : "");
  function readAll(text) {
    try { const o = JSON.parse(text || "{}"); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch (_) { return {}; }
  }
  // The live drag offset: the panel follows the finger but never leaves the viewport.
  function clampDrag(edge, dy, h, vh) {
    const room = Math.max(0, vh - h);
    return edge === "top" ? Math.min(room, Math.max(0, dy)) : Math.max(-room, Math.min(0, dy));
  }
  // On release: the edge nearer the panel's centre wins.
  function snap(edge, dy, h, vh) {
    const centre = (edge === "top" ? h / 2 : vh - h / 2) + clampDrag(edge, dy, h, vh);
    return centre < vh / 2 ? "top" : "bottom";
  }
  const flip = (edge) => (edge === "top" ? "bottom" : "top");
  const foldFits = (h, vh) => h <= vh * FOLD_MAX;

  // ── Store (raw localStorage, one registered key). ──
  function load(id) {
    let text = null;
    try { text = localStorage.getItem(KEY); } catch (_) { /* private mode: defaults */ }
    return parse(readAll(text)[id]);
  }
  function save(id, s) {
    try {
      const all = readAll(localStorage.getItem(KEY));
      all[id] = serialize(s);
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch (_) { /* private mode or full: this visit only */ }
  }

  // ── Controller. ──
  function attach(panel, opts) {
    if (!panel || panel.querySelector(":scope > [data-pd=tools]")) return null;
    const id = opts.id, label = opts.label || "panel";
    const st = load(id);
    const mk = (tag, attrs, text) => {
      const n = document.createElement(tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      if (text) n.textContent = text;
      return n;
    };
    const tools = mk("div", { "data-pd": "tools", role: "group", "aria-label": label + " position" });
    const grip = mk("button", { type: "button", "data-pd": "grip" });
    const fold = mk("button", { type: "button", "data-pd": "fold" });
    if (panel.id) fold.setAttribute("aria-controls", panel.id);
    tools.append(grip, fold);
    panel.insertBefore(tools, panel.firstChild);

    function paint() {
      panel.dataset.pdEdge = st.edge;
      if (st.fold) panel.dataset.pdFold = "1"; else delete panel.dataset.pdFold;
      grip.textContent = st.edge === "top" ? "▼" : "▲";
      grip.setAttribute("aria-label", "Move " + label + " to the " + flip(st.edge) + " (drag, or arrow keys)");
      fold.textContent = st.fold ? "+" : "−";
      fold.setAttribute("aria-expanded", st.fold ? "false" : "true");
      fold.setAttribute("aria-label", (st.fold ? "Expand " : "Shrink ") + label);
    }
    function set(next) {
      Object.assign(st, next);
      save(id, st); paint();
      // Folding hides most of the panel: a focused control that is now hidden hands focus to the fold button.
      const a = document.activeElement;
      if (st.fold && a && a !== fold && panel.contains?.(a) && !tools.contains?.(a)) fold.focus?.();
      if (opts.onChange) opts.onChange({ ...st });
    }

    // Drag: the grip captures the pointer and swallows the whole gesture.
    let drag = null, dragged = false;
    const vh = () => window.innerHeight || 1;
    const stop = (e) => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); };
    grip.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      stop(e);
      try { grip.setPointerCapture(e.pointerId); } catch (_) { /* synthetic */ }
      const r = panel.getBoundingClientRect();
      drag = { id: e.pointerId, y0: e.clientY, h: r.height || 0 };
      dragged = false;
      grip.focus?.();
    });
    grip.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      stop(e);
      const dy = e.clientY - drag.y0;
      if (!dragged && Math.abs(dy) < SLOP) return;
      dragged = true;
      panel.dataset.pdDrag = "1";
      panel.style.setProperty("--pd-dy", clampDrag(st.edge, dy, drag.h, vh()) + "px");
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (e.type === "lostpointercapture" && grip.hasPointerCapture?.(e.pointerId)) return;
      stop(e);
      const d = drag; drag = null;
      delete panel.dataset.pdDrag;
      panel.style.removeProperty("--pd-dy");
      if (e.type !== "pointerup") dragged = false;
      else if (dragged) set({ edge: snap(st.edge, e.clientY - d.y0, d.h, vh()) });
    };
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
    grip.addEventListener("lostpointercapture", end);   // a capture lost with no up/cancel still ends the drag (#11465)
    // A tap (or Enter / Space, or the pad's A) flips the edge; the click that ends a drag does not.
    grip.addEventListener("click", (e) => {
      e.stopPropagation();
      if (dragged) { dragged = false; return; }
      set({ edge: flip(st.edge) });
    });
    grip.addEventListener("keydown", (e) => {
      const edge = { ArrowUp: "top", ArrowDown: "bottom" }[e.key];
      // Already there: the arrow is not ours, so spatial focus (MenuNav, the pad) can leave the grip.
      if (!edge || edge === st.edge || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault(); e.stopPropagation();
      set({ edge });
    });
    fold.addEventListener("click", (e) => { e.stopPropagation(); set({ fold: !st.fold }); });
    // Swallow the rest of the tools' pointers too: the gap between the buttons is not the stage.
    for (const t of ["pointerdown", "pointermove", "pointerup"]) tools.addEventListener(t, (e) => e.stopPropagation());
    paint();
    return { state: () => ({ ...st }), set, grip, fold, tools };
  }

  return Object.freeze({ KEY, DEFAULT, SLOP, FOLD_MAX, parse, serialize, readAll, clampDrag, snap, flip, foldFits, load, save, attach });
})();
