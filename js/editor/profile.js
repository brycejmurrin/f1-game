/* Apex 26 — DesignerProfile: the track designer's elevation strip under the
   main canvas. Draws the ENGINE-built height profile and one grip per control
   point (per-node heights[]). Drag a grip up/down to set that node's height
   (0.25 m lattice, ±CustomTracks.LIMITS.rise); a selected SPAN offsets every
   grip in the group by the same delta. Touch hits ≥44 css px. Keyboard:
   [ ] pick, Up/Down height (Shift ×5), Delete / Enter flatten the node (or
   span), Escape clears selection. Touches no store and no engine. LAZY_EDITOR,
   after elev-presets.js / canvas.js. */
const DesignerProfile = (function () {
  "use strict";
  const S = TrackShape;
  const PAD = 3;
  const MIN_SPAN = 8;
  // Select-without-move: below DesignerCanvas's DRAG_* thresholds a press only
  // selects (height unchanged). Pick and drag thresholds are the map's own
  // (one home, read at create(): canvas.js loads first in LAZY_EDITOR).
  const TOUCH_ARM_MS = 140;   // canvas.js keeps its copy private (#12611 follow-up)
  const KEY = Object.freeze({ rise: 1, riseBig: 5 });
  const GRIP_R = 7, GRIP_R_TOUCH = 12;
  const LABEL_FONT = "11px system-ui, sans-serif";
  const lim = () => (typeof CustomTracks !== "undefined" && CustomTracks.LIMITS) || { rise: 60 };
  const clampH = (h) => {
    if (typeof ElevPresets !== "undefined" && ElevPresets.clampH) return ElevPresets.clampH(h);
    const cap = lim().rise, v = Number.isFinite(+h) ? +h : 0;
    return CustomTracks.q(Math.min(cap, Math.max(-cap, v))) || 0;
  };
  const fmtRise = (r) => (r < 0 ? "−" : "+") + String(Math.abs(r));
  const fmtKm = (m) => (m / 1000).toFixed(2) + " km";

  /** Mount on a <canvas>. hooks: onChange(i, height, live, heights?), onSelect(sel, span). */
  function create(canvas, hooks) {
    hooks = hooks || {};
    const COL = (typeof DesignerCanvas !== "undefined" && DesignerCanvas.COL) || {};
    const { HIT_PX, HIT_TOUCH, DRAG_MOUSE, DRAG_TOUCH } = DesignerCanvas;   // ≥44 px under a finger (WCAG)
    const g = canvas.getContext("2d");
    canvas.tabIndex = 0;
    let W = Math.max(1, canvas.width || 300), H = Math.max(1, canvas.height || 72), ratio = 1;
    let tr = null, ticks = [];                  // built lap, control arcs (m)
    let nodeH = [];                             // per-node heights (metres)
    let issues = [], cursor = null;
    let sel = -1, span = -1, ptype = "mouse", viewStart = 0, viewSpan = 1;
    // Drag arms only after a deliberate vertical threshold (and on touch, a
    // prior selection or short hold). Horizontal motion is ignored.
    let drag = null;                            // { id, i, y0, h0, cur, moved, mpp, frame, wasSel, t0, touch, group, origins }
    let liveH = null;                           // heights overlay while dragging
    let idleWaiters = [];
    // The control loop's length. Not the built lap's: ticks lag an edit until the
    // preview rebuilds, and an unbuildable loop (setBuilt(null)) empties them.
    const count = () => nodeH.length || ticks.length;
    const groupOf = (a, b) => S.spanIndices(a, b, count());
    const inGroup = (i) => S.inSpan(i, sel, span, count());
    function tellSelect() { if (hooks.onSelect) hooks.onSelect(sel, span); }
    function busy() { return !!drag; }
    function notifyIdle() {
      if (busy() || !idleWaiters.length) return;
      const waiters = idleWaiters; idleWaiters = [];
      for (const resolve of waiters) resolve();
    }
    function whenIdle() {
      if (!busy()) return Promise.resolve();
      return new Promise((resolve) => { idleWaiters.push(resolve); });
    }

    /** The heights to draw: tr.py itself while idle (read-only, no per-render copy — #11665);
     *  a copy lifted near the dragged tick by (cur - h0) during a live drag. */
    function heightsShown() {
      if (!tr) return null;
      if (drag && drag.moved && ticks[drag.i] != null) {
        const h = Float64Array.from(tr.py), cs = ticks[drag.i], half = Math.max(40, (tr.total || 1) / Math.max(8, ticks.length));
        const dy = drag.cur - drag.h0, ds = tr.total / tr.n;
        for (let k = 0; k < tr.n; k++) {
          let d = Math.abs(k * ds - cs); d = Math.min(d, tr.total - d);
          if (d < half) h[k] += dy * 0.5 * (1 + Math.cos(Math.PI * d / half));
        }
        return h;
      }
      return tr.py;
    }
    function frameOf(h) {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < h.length; k++) { if (h[k] < lo) lo = h[k]; if (h[k] > hi) hi = h[k]; }
      const span = Math.max(MIN_SPAN, hi - lo);
      return { lo: (lo + hi) / 2 - span / 2, span, min: lo, max: hi };
    }
    let hs = null, fr = null;
    const X = (sM) => (tr ? (sM / tr.total - viewStart) / viewSpan * W : 0);
    const Y = (h) => H - PAD - (h - fr.lo) / fr.span * (H - 2 * PAD);
    const hAt = (sM) => { const n = tr.n; return hs[((Math.round(sM / tr.total * n) % n) + n) % n]; };
    function grip(i) {
      const sM = ticks[i] != null ? ticks[i] : 0;
      // heightsShown already includes the live drag displacement.
      return { x: X(sM), y: Y(hAt(sM)) };
    }

    let destroyed = false;
    function resize() {
      if (destroyed) return;
      const bw = canvas.clientWidth, bh = canvas.clientHeight;
      if (bw > 0 && bh > 0) { W = bw; H = bh; }
      const dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
      ratio = Math.min(3, Math.max(1, (canvas.currentCSSZoom || 1) * dpr));
      const pw = Math.max(1, Math.round(W * ratio)), ph = Math.max(1, Math.round(H * ratio));
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      render();
    }
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(canvas);

    function local(ev) { const r = (window.CssZoom && CssZoom.viewportRect(canvas)) || canvas.getBoundingClientRect(); return { x: (ev.clientX - r.left) * W / (r.width || W), y: (ev.clientY - r.top) * H / (r.height || H) }; }
    function hit(x, y) {
      if (!tr || !hs || !ticks.length) return -1;
      let best = -1, bd = Infinity;
      for (let i = 0; i < ticks.length; i++) {
        const p = grip(i), d = Math.abs(p.x - x);
        if (p.x < 0 || p.x > W) continue;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    }
    /** Take a selection, dropping an index the loop does not have; true when it changed. */
    function adopt(i, j) {
      const n = count();
      i = Number.isInteger(i) && i >= 0 && i < n ? i : -1;
      j = (i >= 0 && Number.isInteger(j) && j >= 0 && j < n && j !== i) ? j : -1;
      if (i === sel && j === span) return false;
      sel = i; span = j;
      return true;
    }
    function choose(i, j) { if (adopt(i, j)) tellSelect(); }
    // Bound the common offset before applying it so a span keeps its hills.
    function boundedDelta(origins, dh) {
      const cap = lim().rise;
      let lo = -Infinity, hi = Infinity;
      for (const h of origins) { lo = Math.max(lo, -cap - h); hi = Math.min(hi, cap - h); }
      return Math.min(hi, Math.max(lo, dh));
    }
    /** Offset one node (or the whole selected span) by (nu − h0) at the anchor. */
    function hand(i, h0, nu) {
      const group = (span >= 0 && span !== sel && inGroup(i)) ? groupOf(sel, span) : [i];
      const origins = group.map((j) => clampH(nodeH[j] || 0));
      const dh = boundedDelta(origins, clampH(nu) - clampH(h0));
      liveH = null;
      if (!dh) return false;
      nodeH = nodeH.slice();
      for (let k = 0; k < group.length; k++) nodeH[group[k]] = clampH(origins[k] + dh);
      if (hooks.onChange) hooks.onChange(i, nodeH[i], false, nodeH.slice());
      return true;
    }
    function paintLive(anchor, cur) {
      const group = drag.group || [anchor];
      const dh = boundedDelta(drag.origins, clampH(cur) - clampH(drag.h0));
      const next = clampH(drag.h0 + dh);
      if (next === drag.cur) return;
      drag.cur = next;
      liveH = nodeH.slice();
      for (let k = 0; k < group.length; k++) liveH[group[k]] = clampH((drag.origins[k] || 0) + dh);
      if (hooks.onChange) hooks.onChange(anchor, liveH[anchor], true, liveH.slice());
    }

    function onDown(ev) {
      if (ev.button != null && ev.button > 0) return;
      if (ev.pointerType) ptype = ev.pointerType;
      if (ev.preventDefault) ev.preventDefault();
      try { canvas.focus({ preventScroll: true }); } catch (_) { canvas.focus(); }
      if (drag) return;
      try { canvas.setPointerCapture(ev.pointerId); } catch (_) { /* synthetic */ }
      const p = local(ev), i = hit(p.x, p.y);
      if (i < 0) return;
      if (hooks.rangeSelect && hooks.rangeSelect()) {
        const anchor = sel >= 0 && span < 0 ? sel : i;
        choose(anchor, i);
        drag = { id: ev.pointerId, range: true, anchor };
        render(); return;
      }
      // Select on press — height stays until a deliberate vertical drag arms.
      // A grip inside the selected span keeps the group (group elev).
      const wasSel = sel === i || inGroup(i);
      const shift = !!(ev.shiftKey || (hooks.extendSelection && hooks.extendSelection()));
      if (shift && sel >= 0 && sel !== i) choose(sel, i);
      else if (!wasSel) choose(i, -1);
      const f = fr || { lo: 0, span: MIN_SPAN };
      const group = (span >= 0 && span !== sel && inGroup(i)) ? groupOf(sel, span) : [i];
      drag = {
        id: ev.pointerId, i, y0: p.y, h0: nodeH[i] || 0, cur: nodeH[i] || 0,
        moved: false, mpp: f.span / Math.max(1, H - 2 * PAD), frame: f,
        wasSel, t0: Date.now(), touch: ptype === "touch",
        group, origins: group.map((j) => clampH(nodeH[j] || 0)),
      };
      render();
    }
    function onMove(ev) {
      if (ev.pointerType) ptype = ev.pointerType;
      if (!drag || drag.id !== ev.pointerId || !tr) return;
      const p = local(ev);
      if (drag.range) { choose(drag.anchor, hit(p.x, p.y)); schedule(); return; }
      const dy = p.y - drag.y0;   // vertical only — ignore dx
      if (!drag.moved) {
        const thresh = (drag.touch || ptype === "touch") ? DRAG_TOUCH : DRAG_MOUSE;
        if (Math.abs(dy) <= thresh) return;
        const held = (Date.now() - drag.t0) >= TOUCH_ARM_MS;
        // Mouse: threshold alone. Touch: already selected, or short hold, then threshold.
        if (!(drag.wasSel || ptype === "mouse" || held)) return;
        drag.moved = true;
      }
      const next = clampH(drag.h0 - dy * drag.mpp);
      paintLive(drag.i, next);
      schedule();
    }
    function onUp(ev) {
      if (drag && drag.id === ev.pointerId) {
        try {
          try { canvas.releasePointerCapture(ev.pointerId); } catch (_) { /* */ }
          const d = drag; drag = null;
          if (d.range) { render(); return; }
          // Tap / below-threshold jitter: selection only — height unchanged.
          if (d.moved) hand(d.i, d.h0, d.cur);
          else liveH = null;
          render();
        } finally {
          notifyIdle();
        }
      }
    }
    function onCancel(ev) {
      if (drag && drag.id === ev.pointerId) { drag = null; liveH = null; render(); notifyIdle(); }
    }
    function onKey(ev) {
      const k = ev.key, n = count();
      // [ ] walk the points; Tab is left to the browser so focus can leave the
      // strip (a captured Tab cycled points forever: a keyboard trap).
      if (k === "[" || k === "]") {
        if (!n) return;
        ev.preventDefault();
        const dir = k === "[" ? -1 : 1;
        const at = sel < 0 ? (dir > 0 ? -1 : 0) : sel;
        choose(((at + dir) % n + n) % n, -1);
        render();
        return;
      }
      if (sel < 0 || sel >= n) return;
      if (k === "Escape") { ev.preventDefault(); choose(-1, -1); render(); return; }
      if (k === "Delete" || k === "Backspace" || k === "Enter") {
        ev.preventDefault();
        // Flatten the anchor (or every grip in the selected span) to 0.
        if (span >= 0 && span !== sel) {
          const group = groupOf(sel, span);
          nodeH = nodeH.slice();
          for (const j of group) nodeH[j] = 0;
          liveH = null;
          if (hooks.onChange) hooks.onChange(sel, 0, false, nodeH.slice());
        } else {
          hand(sel, nodeH[sel] || 0, 0);
        }
        render();
        return;
      }
      if (k === "ArrowUp" || k === "ArrowDown") {
        const step = (k === "ArrowUp" ? 1 : -1) * (ev.shiftKey ? KEY.riseBig : KEY.rise);
        ev.preventDefault();
        hand(sel, nodeH[sel] || 0, (nodeH[sel] || 0) + step);
        render();
      }
    }
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("lostpointercapture", onCancel);
    canvas.addEventListener("keydown", onKey);

    const KEYS = "[ ] pick a point · Up/Down set height (Shift ×5) · Delete or Enter flattens · Escape clears";
    function label() {
      const n = count();
      if (sel >= 0 && sel < n) {
        const h = (liveH && liveH[sel] != null) ? liveH[sel] : (nodeH[sel] || 0);
        const g = (span >= 0 && span !== sel) ? (" Span " + (sel + 1) + "–" + (span + 1) + " (" + groupOf(sel, span).length + " points).") : "";
        return "Elevation profile. Point " + (sel + 1) + " of " + n + ": " + fmtRise(h) + " m" + (tr && ticks[sel] != null ? " at " + fmtKm(ticks[sel]) : "") + "." + g + " " + KEYS;
      }
      return "Elevation profile. " + n + " control points. Tap anywhere in a point column to select, then drag vertically to set height. RANGE or shift-tap selects a section. " + KEYS;
    }
    function trace() {
      const n = tr.n;
      g.beginPath();
      for (let k = 0; k <= n; k++) { const x = X(k / n * tr.total), y = Y(hs[k % n]); k ? g.lineTo(x, y) : g.moveTo(x, y); }
    }
    // A pointermove burst paints once per frame, like DesignerCanvas.schedule (#10174, #12608);
    // every other repaint is immediate and drops a pending frame.
    let rafId = 0;
    function schedule() {
      if (destroyed || rafId) return;
      if (typeof requestAnimationFrame !== "function") { render(); return; }
      rafId = requestAnimationFrame(() => { rafId = 0; render(); });
    }
    function dropFrame() {
      if (rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      rafId = 0;
    }
    function render() {
      if (destroyed) return;
      dropFrame();
      const arrows = sel >= 0 ? "own" : "pass";
      if (canvas.dataset && canvas.dataset.arrows !== arrows) canvas.dataset.arrows = arrows;
      const name = label();
      if (canvas.getAttribute("aria-label") !== name) canvas.setAttribute("aria-label", name);
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, W, H);
      if (!tr || !tr.py || !(tr.n > 2)) { hs = null; fr = null; return; }
      hs = heightsShown();
      fr = drag && drag.moved ? drag.frame : frameOf(hs);
      trace(); g.lineTo(W, H); g.lineTo(0, H); g.closePath();
      g.fillStyle = COL.road || "rgba(40,44,52,0.9)"; g.fill();
      trace(); g.strokeStyle = COL.info || "#7eb8ff"; g.lineWidth = 1.5; g.stroke();
      g.strokeStyle = COL.ctrl || "rgba(154,154,168,0.75)"; g.lineWidth = 1;
      for (const t of ticks) { const x = X(t); g.beginPath(); g.moveTo(x, H - 5); g.lineTo(x, H); g.stroke(); }
      g.strokeStyle = COL.start || "#e10600"; g.lineWidth = 2;
      if (viewStart === 0) { g.beginPath(); g.moveTo(1, 0); g.lineTo(1, H); g.stroke(); }
      if (cursor != null && Number.isFinite(cursor)) {
        const x = X(cursor); g.strokeStyle = COL.sel || "#ffd166"; g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
      }
      for (const it of issues) {
        const x = X(it.s), y = Y(hAt(it.s));
        g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2);
        g.fillStyle = it.level === "red" ? (COL.red || "#ff4d4d") : (COL.amber || "#ffb020"); g.fill();
      }
      const touch = ptype === "touch";
      // A dense polygon (a built-in circuit has hundreds of points) would paint a
      // solid band of full-size grips over the profile: shrink idle dots to the
      // point spacing; hit targets stay full size (hit() is by x alone).
      const gap = W / viewSpan / Math.max(1, ticks.length), dense = gap < 2 * GRIP_R * (touch ? 1.7 : 1);
      for (let i = 0; i < ticks.length; i++) {
        const p = grip(i), on = i === sel || inGroup(i);
        if (p.x < 0 || p.x > W) continue;
        const full = (on ? GRIP_R + 2 : GRIP_R) * (touch ? GRIP_R_TOUCH / GRIP_R : 1);
        const r = on ? full : Math.max(1.5, Math.min(full, gap * 0.4));
        // Soft hit halo so touch targets read as ≥44 px (selected only when dense).
        if ((touch && !dense) || on) {
          g.beginPath(); g.arc(p.x, p.y, (touch ? HIT_TOUCH : HIT_PX) / 2, 0, Math.PI * 2);
          g.fillStyle = on ? "rgba(225,6,0,0.14)" : "rgba(246,246,249,0.06)"; g.fill();
        }
        if (on) {
          g.beginPath(); g.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
          g.strokeStyle = COL.sel || "#e10600"; g.lineWidth = 2.5; g.stroke();
        }
        g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2);
        g.fillStyle = on ? (COL.sel || "#e10600") : (COL.handle || "#f6f6f9"); g.fill();
        g.strokeStyle = "#000"; g.lineWidth = 1; g.stroke();
      }
      // heights: the lap's top and bottom (one label when they round equal —
      // a flat circuit used to paint dual colliding "0 m"s). Selected point next.
      g.font = LABEL_FONT; g.fillStyle = COL.text || "#c8c8d0"; g.textAlign = "right";
      const hiM = Math.round(fr.max) + " m", loM = Math.round(fr.min) + " m";
      // Right-aligned at the end, but never past the left edge on a narrow canvas.
      const endX = (s) => { const m = g.measureText && g.measureText(s); return Math.min(W, Math.max(W - 4, (m && m.width) || 0)); };
      // A flat lap draws its line at mid-height, so the lone label takes the top
      // band above it, never the line itself (G565 "0 m", #11132).
      g.textBaseline = "top"; g.fillText(hiM, endX(hiM), 2);
      if (hiM !== loM) { g.textBaseline = "bottom"; g.fillText(loM, endX(loM), H - 2); }
      g.textAlign = "left"; g.textBaseline = "top";
      if (sel >= 0 && sel < ticks.length) {
        const h = (liveH && liveH[sel] != null) ? liveH[sel] : (nodeH[sel] || 0);
        g.fillStyle = COL.chipText || "#f6f6f9";
        const spanTxt = (span >= 0 && span !== sel) ? (" · SPAN " + (sel + 1) + "–" + (span + 1)) : "";
        g.fillText("PT " + (sel + 1) + " · " + fmtRise(h) + " m" + spanTxt, 6, 2);
      }
      g.textAlign = "start";
    }

    function reset() { drag = null; liveH = null; render(); notifyIdle(); }
    const api = {
      setBuilt(t, pts) {
        tr = t && t.n > 2 && t.py ? t : null;
        ticks = [];
        if (tr && Array.isArray(pts) && pts.length >= 2) {
          const L = S.polyLen(pts);
          let c = 0;
          for (let i = 0; i < pts.length && L > 0; i++) {
            ticks.push(c / L * tr.total);
            const a = pts[i], b = pts[(i + 1) % pts.length];
            c += Math.hypot(b[0] - a[0], b[1] - a[1]);
          }
          if (nodeH.length !== pts.length) {
            const next = new Array(pts.length);
            for (let i = 0; i < pts.length; i++) next[i] = i < nodeH.length ? clampH(nodeH[i]) : 0;
            nodeH = next;
            if (sel >= nodeH.length) sel = -1;
            if (span >= nodeH.length) span = -1;
          }
        }
        render();
      },
      /** Per-node heights (metres). Length should match the control loop. */
      setHeights(list) {
        nodeH = Array.isArray(list) ? list.map(clampH) : [];
        if (sel >= nodeH.length) sel = -1;
        if (span >= nodeH.length) span = -1;
        if (drag && drag.i >= nodeH.length) drag = null;
        liveH = null;
        render();
      },
      setCursor(sM) { cursor = Number.isFinite(sM) ? sM : null; render(); },
      setIssues(list) {
        issues = (Array.isArray(list) ? list : []).filter((it) => it && Number.isFinite(it.s) && /^(grade|fia-grade|fia-crest|fia-sag)$/.test(it.code));
        render();
      },
      selected() { return sel; },
      selection() { return { sel, span }; },
      // Same path as a grip tap: update sel/span and tell the screen (POINT m stepper).
      select(i, j) { choose(i, j); render(); },
      // The screen's own selection, mirrored here. While a new end point is still being dragged in, this strip
      // does not have it yet: it shows none, and must not tell the screen to drop it (#15374 A9).
      setSelection(i, j) { if (adopt(i, j) && sel === i) tellSelect(); render(); },
      zoom(factor) {
        if (!(factor > 0)) return;
        const center = tr && sel >= 0 && ticks[sel] != null ? ticks[sel] / tr.total : viewStart + viewSpan / 2;
        viewSpan = Math.min(1, Math.max(1 / 16, viewSpan / factor));
        viewStart = Math.max(0, Math.min(1 - viewSpan, center - viewSpan / 2)); render();
      },
      pan(delta) { viewStart = Math.max(0, Math.min(1 - viewSpan, viewStart + delta * viewSpan)); render(); },
      fit() { viewStart = 0; viewSpan = 1; render(); },
      view() { return { start: viewStart, span: viewSpan }; },
      busy, whenIdle,
      resize, render, reset,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        dropFrame();
        for (const [type, fn] of [["pointerdown", onDown], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onCancel], ["lostpointercapture", onCancel], ["keydown", onKey]]) canvas.removeEventListener(type, fn);
        if (ro) ro.disconnect();
        reset();
      },
    };
    resize();
    return api;
  }

  // The thresholds re-export DesignerCanvas's (read live, so profile.js still loads alone for fmtKm).
  return {
    create, fmtKm,
    get HIT_PX() { return DesignerCanvas.HIT_PX; }, get HIT_TOUCH() { return DesignerCanvas.HIT_TOUCH; },
    get DRAG_MOUSE() { return DesignerCanvas.DRAG_MOUSE; }, get DRAG_TOUCH() { return DesignerCanvas.DRAG_TOUCH; },
  };
})();
Object.freeze(DesignerProfile);
