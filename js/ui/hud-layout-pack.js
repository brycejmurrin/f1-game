/* Phone 150% packer: dock boxes become screen-pixel corrections while the map, tower, radio, flag and touch controls stay fixed. */
const HudLayoutPack = (function () {
  "use strict";

  function create(deps) {
    const doc = deps.doc, store = deps.store, vp = deps.vp, screenBounds = deps.screenBounds;
    const ELEMENTS = deps.ELEMENTS, manuallyPlaced = deps.manuallyPlaced;
    const resetClearance = deps.resetClearance, clearReadouts = deps.clearReadouts, clampAxis = deps.clampAxis;
  /* PHONE 150% PACKER. Pure: dock boxes → screen-pixel corrections.
     The map, tower, radio, flag and touch controls stay fixed. Optional
     readouts are placed separately by clearReadouts, never by this packer. */
  const PACK_AIR = 4;
  const PACK_SCALE_MIN = 140;
  const PACK_FIXED = Object.freeze({ announce: 1, flag: 1, map: 1, tower: 1 });
  const PACK_DOCK = Object.freeze({ tyre: 1, gearbox: 1, speed: 1, energy: 1 });
  const PACK_MOVE = Object.freeze(Object.keys(PACK_DOCK));
  function packPhoneRects(boxes, W, H, bounds = { left: PACK_AIR, top: PACK_AIR, right: W - PACK_AIR, bottom: H - PACK_AIR }) {
    const by = Object.create(null);
    const fixed = Object.create(null);
    if (!boxes || !(W > 0) || !(H > 0)) return {};
    // Portrait: keep the dock (tyre/gear/speed/ERS) planted — moving them
    // with margin at --hud-z-bot ≈ 0.6 yeeted TYRES off the top (390×844
    // @150%). Keep the portrait dock planted.
    const dockFixed = H > W;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (!b || !b.id || !(b.w > 0 && b.h > 0)) continue;
      by[b.id] = { id: b.id, x: +b.x, y: +b.y, w: +b.w, h: +b.h, dx: 0, dy: 0 };
      if (PACK_FIXED[b.id] || b.fixed || String(b.id).indexOf("ctrl:") === 0) fixed[b.id] = 1;
      if (dockFixed && PACK_DOCK[b.id]) fixed[b.id] = 1;
    }
    // Survey overlaps judge the radio card with its widest forced text, which
    // sits lower/taller than the idle plate. Pad announce so packing clears
    // that lane without moving announce itself (queue-1 owns its stack).
    if (by.announce) {
      const a = by.announce;
      const padBottom = Math.max(a.h, Math.min(H * 0.22, a.h + 70));
      a.h = padBottom;
      // A high-idle card still claims the mid band the forced probe uses.
      if (a.y + a.h < H * 0.45) a.h = Math.max(a.h, H * 0.45 - a.y);
    }
    const isFixed = (id) => !!fixed[id];
    const rect = (m) => ({
      L: m.x + m.dx, T: m.y + m.dy, R: m.x + m.dx + m.w, B: m.y + m.dy + m.h,
    });
    const hit = (a, b) => a.L < b.R - 0.5 && b.L < a.R - 0.5 && a.T < b.B - 0.5 && b.T < a.B - 0.5;
    const clampOn = (m) => {
      const r = rect(m);
      m.dx += clampAxis(r.L, r.R, bounds.left, bounds.right);
      m.dy += clampAxis(r.T, r.B, bounds.top, bounds.bottom);
    };
    for (const id of PACK_MOVE) if (by[id] && !isFixed(id)) clampOn(by[id]);
    const separate = (moverId, obstacleId) => {
      const m = by[moverId], o = by[obstacleId];
      if (!m || !o || isFixed(moverId)) return false;
      let changed = false;
      for (let n = 0; n < 10; n++) {
        const mr = rect(m), or = rect(o);
        if (!hit(mr, or)) break;
        const down = or.B - mr.T + PACK_AIR;
        const left = mr.R - or.L + PACK_AIR;
        const right = or.R - mr.L + PACK_AIR;
        const up = mr.B - or.T + PACK_AIR;
        let dx = 0, dy = 0;
        if (isFixed(obstacleId)) {
          // Map/tower stay above the dock; a control below can be cleared UP.
          if (obstacleId === "map" || obstacleId === "tower") dy = down;
          else if (String(obstacleId).indexOf("ctrl:") === 0 && up > 0 && up <= Math.min(down, left, right)) dy = -up;
          else if (left <= down) dx = -left;
          else dy = down;
        } else if (down <= left) dy = down;
        else dx = -left;
        m.dx += dx;
        m.dy += dy;
        clampOn(m);
        changed = true;
      }
      return changed;
    };
    for (let pass = 0; pass < 12; pass++) {
      let any = false;
      const ids = Object.keys(by);
      for (let mi = 0; mi < PACK_MOVE.length; mi++) {
        const id = PACK_MOVE[mi];
        if (!by[id]) continue;
        for (let oi = 0; oi < ids.length; oi++) {
          const o = ids[oi];
          if (o === id) continue;
          const oj = PACK_MOVE.indexOf(o);
          // Yield to FIXED and to earlier MOVE entries only.
          if (!isFixed(o) && oj >= 0 && oj > mi) continue;
          if (separate(id, o)) any = true;
        }
      }
      if (!any) break;
    }
    const out = Object.create(null);
    for (const id of Object.keys(by)) {
      const m = by[id];
      if (isFixed(id) || String(id).indexOf("ctrl:") === 0) continue;
      if (Math.abs(m.dx) > 0.25 || Math.abs(m.dy) > 0.25) {
        out[id] = { dx: +m.dx.toFixed(2), dy: +m.dy.toFixed(2) };
      }
    }
    return out;
  }
  function clearPackMarks() {
    if (!doc || !doc.querySelectorAll) return;
    let nodes;
    try { nodes = doc.querySelectorAll("[data-hl-pack]"); } catch (_) { return; }
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!el || typeof el.removeAttribute !== "function") continue;
      el.removeAttribute("data-hl-pack");
      // Pack paints an inline translate/margin (important): drop them so the
      // next measure sees the shipped box. Player MOVE & SIZE --hl-* untouched.
      if (el.style && typeof el.style.removeProperty === "function") {
        el.style.removeProperty("translate");
        el.style.removeProperty("margin-left");
        el.style.removeProperty("margin-top");

      }
    }
  }
  /** `fresh`: the caller (fit) already reset clearance and pack marks this pass (#11674 L4). */
  function packPhone(W, H, fresh) {
    if (!fresh) { resetClearance(); clearPackMarks(); }
    packPhonePrimary(W, H);
    clearReadouts(W, H, true);
  }
  function packPhonePrimary(W, H) { /* PACK_MARK_Q2_4159 */
    if (!doc || !doc.body || !doc.body.classList || Dom.isDesktop(doc)) return;
    let pct = 100;
    if (store && typeof store.get === "function") pct = +store.get("hudScale", 100) || 100;
    try {
      const cssScale = UiScale.env(true).hud;
      if (cssScale > 1) pct = Math.max(pct, Math.round(cssScale * 100));
    } catch (_) { /* harness */ }
    if (typeof window !== "undefined" && window.__apex && typeof window.__apex.hudScale === "function") {
      try { const s = window.__apex.hudScale(); if (s && s.pct != null) pct = Math.max(pct, +s.pct || 0); } catch (_) { /* */ }
    }
    if (!(pct >= PACK_SCALE_MIN)) return;
    const boxes = [];
    const want = Object.create(null);
    for (const id of Object.keys(PACK_DOCK)) want[id] = 1;
    want.announce = 1; want.flag = 1; want.map = 1; want.tower = 1;
    for (let i = 0; i < ELEMENTS.length; i++) {
      const [id, , sel] = ELEMENTS[i];
      const el = doc.querySelector(sel);
      if (!el || el.hidden) continue;
      if (!want[id] && !manuallyPlaced(el)) continue;
      const cs = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      if (cs && (cs.display === "none" || cs.visibility === "hidden")) continue;
      const r = el.getBoundingClientRect();
      if (!(r.width && r.height)) continue;
      boxes.push({ id, x: r.left, y: r.top, w: r.width, h: r.height, fixed: manuallyPlaced(el) });
    }
    // Touch discs are FIXED obstacles so a packed tyre cannot cover steer/BRAKE.
    try {
      const btns = doc.querySelectorAll(".touchbtn, .steerbtn, .shiftbtn");
      for (let i = 0; i < btns.length; i++) {
        const el = btns[i];
        if (!el || el.hidden) continue;
        const r = el.getBoundingClientRect();
        if (!(r.width && r.height)) continue;
        boxes.push({ id: "ctrl:" + i, x: r.left, y: r.top, w: r.width, h: r.height, fixed: 1 });
      }
    } catch (_) { /* harness querySelectorAll stubs */ }
    const corr = packPhoneRects(boxes, W, H, screenBounds(W, H));
    if (!corr || !Object.keys(corr).length) return;
    for (const id of Object.keys(corr)) {
      const row = ELEMENTS.find((e) => e[0] === id);
      if (!row) continue;
      const el = doc.querySelector(row[2]);
      if (!el || !el.style) continue;
      if (manuallyPlaced(el)) continue;
      const c = corr[id];
      // Dock corrections are margins in local CSS pixels, preserving saved --hl-*.
      let z = 1;
      if (typeof el.currentCSSZoom === "number" && el.currentCSSZoom > 0) z = el.currentCSSZoom;
      else if (typeof getComputedStyle === "function") {
        const zz = parseFloat(getComputedStyle(el).zoom);
        if (zz > 0) z = zz;
      }
      const lx = c.dx / z, ly = c.dy / z;
      el.style.setProperty("margin-left", lx.toFixed(1) + "px", "important");
      el.style.setProperty("margin-top", ly.toFixed(1) + "px", "important");
      el.setAttribute("data-hl-pack", "");
    }
  }
  function packNow() {
    if (!doc || typeof window === "undefined" || !vp()[0]) return;
    packPhone(...vp());
  }
  let _packFollow = 0, _packT = 0;
  function schedulePackFollowUp() {
    if (_packFollow) return;
    _packFollow = 1;
    const run = () => {
      _packFollow = 0;
      packNow();
      // One more pack a beat later: the 10 Hz tick may unhide a readout the observer missed.
      // Bursts more than a frame apart share that beat, so only one trailing pack stays queued (#11844).
      if (typeof setTimeout === "function") {
        if (_packT && typeof clearTimeout === "function") clearTimeout(_packT);
        _packT = setTimeout(() => { _packT = 0; packNow(); }, 120);
      }
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(run));
    } else if (typeof setTimeout === "function") {
      setTimeout(run, 32);
    } else {
      _packFollow = 0;
    }
  }
  let _packMo = null, _packMoQ = 0;
  function watchPackUnhide() {
    if (_packMo || !doc || typeof MutationObserver !== "function") return;
    try {
      // #10710 C4: one pack per frame, before its paint, not one per mutation batch.
      _packMo = new MutationObserver(() => {
        if (_packMoQ) return;
        _packMoQ = 1;
        const run = () => { _packMoQ = 0; packNow(); };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(run); else run();
      });
      deps.visitPackReadouts((el) => {
        _packMo.observe(el, { attributes: true, attributeFilter: ["hidden"] });
      });
    } catch (_) { _packMo = null; }
  }
    return { PACK_AIR, packPhoneRects, packPhone, clearPackMarks, schedulePackFollowUp, watchPackUnhide };
  }

  return { create };
})();
Object.freeze(HudLayoutPack);
