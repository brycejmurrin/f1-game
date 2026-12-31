/* Phone 150% packer: dock boxes become screen-pixel corrections while the map, tower, radio, flag and touch controls stay fixed. */
const HudLayoutPack = (function () {
  "use strict";

  /** THE HUD overlap rule (#14379): two {left, top, right, bottom} rects hit when they share more than 0.5 px on both
   *  axes. Every HUD caller asks this one and keeps its own null / width > 0 / hidden guard. */
  const rectsHit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

  /** What decides an element's painted box, read with no layout and no style flush (#15005 R2-31, R2-32): its own
   *  attributes (class, style, hidden, data-*), its children's (less style, a bar's fill, and aria-*), every deeper
   *  descendant's class and hidden, and its words with every digit as 0 (tabular figures). null = cannot tell (a bare harness). */
  function nodeShape(el) {
    if (!el) return "-";
    if (!el.attributes || !el.children || !el.getElementsByTagName) return null;
    let s = el.isConnected ? "" : "x";
    for (const a of el.attributes) s += a.name + "=" + a.value + ";";
    for (const c of el.children) {
      s += "/";
      for (const a of c.attributes) if (a.name !== "style" && !a.name.startsWith("aria-")) s += a.name + "=" + a.value + ";";
    }
    for (const d of el.getElementsByTagName("*")) s += (d.hasAttribute("hidden") ? "!" : ",") + (d.getAttribute("class") || "");
    return s + "#" + (el.textContent || "").replace(/\d/g, "0");
  }
  /** nodeShape of <html>, <body> and every node of `els`, joined; `skip` strips what the caller knows moves none of them. */
  function pageShape(doc, els, skip) {
    let s = "";
    for (const el of [doc.documentElement, doc.body]) {
      if (!el || !el.attributes) return null;
      for (const a of el.attributes) s += a.name + "=" + a.value + ";\n";
    }
    s = s.replace(skip, "");
    for (const el of els) { const n = nodeShape(el); if (n === null) return null; s += "|" + n; }
    return s;
  }

  /** Lookups of the fixed HUD nodes, kept between clearance passes (#15641). Kept answers are dropped when the live
   *  element count changes, a node leaves the document, or a list is no longer in document order (a re-parent). Only for
   *  selectors on ids and classes nothing toggles: never the data-hl* lists. A miss is asked again every time, and a
   *  document with no live element list (harness) is asked every time. */
  function nodeTable(doc) {
    const one = new Map(), many = new Map();
    let all = null, count = -1;
    const live = (el) => el.isConnected;
    const inPlace = (el, i, els) => live(el) && (!i || !!(els[i - 1].compareDocumentPosition?.(el) & 4));   // 4: FOLLOWING
    function fresh() {
      if (!all) all = doc.getElementsByTagName ? doc.getElementsByTagName("*") : null;
      if (!all) return false;
      if (all.length !== count) { count = all.length; one.clear(); many.clear(); }
      return true;
    }
    return {
      get(sel) {
        const keep = fresh(), was = keep && one.get(sel);
        if (was && live(was)) return was;
        const el = doc.querySelector(sel);
        if (keep && el) one.set(sel, el);
        return el;
      },
      /** The shared array: read it, never write to it. */
      list(sel) {
        const keep = fresh(), was = keep && many.get(sel);
        if (was && was.every(inPlace)) return was;
        const els = Array.from(doc.querySelectorAll(sel));
        if (keep && els.length) many.set(sel, els);
        return els;
      },
    };
  }

  function create(deps) {
    const doc = deps.doc, store = deps.store, vp = deps.vp, screenBounds = deps.screenBounds;
    const nodes = deps.nodes || nodeTable(doc);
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
      left: m.x + m.dx, top: m.y + m.dy, right: m.x + m.dx + m.w, bottom: m.y + m.dy + m.h,
    });
    const clampOn = (m) => {
      const r = rect(m);
      m.dx += clampAxis(r.left, r.right, bounds.left, bounds.right);
      m.dy += clampAxis(r.top, r.bottom, bounds.top, bounds.bottom);
    };
    for (const id of PACK_MOVE) if (by[id] && !isFixed(id)) clampOn(by[id]);
    const separate = (moverId, obstacleId) => {
      const m = by[moverId], o = by[obstacleId];
      if (!m || !o || isFixed(moverId)) return false;
      let changed = false;
      for (let n = 0; n < 10; n++) {
        const mr = rect(m), or = rect(o);
        if (!rectsHit(mr, or)) break;
        const down = or.bottom - mr.top + PACK_AIR;
        const left = mr.right - or.left + PACK_AIR;
        const right = or.right - mr.left + PACK_AIR;
        const up = mr.bottom - or.top + PACK_AIR;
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
      const el = nodes.get(sel);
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
      const btns = nodes.list(".touchbtn, .steerbtn, .shiftbtn");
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
      const el = nodes.get(row[2]);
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
  /* #13822: one full fit fanned out into ~5 clearance passes (two follow-up packs, fitPass, the size
     observer, REL fitRows), each a reset → measure → write cycle forcing layout. A pass is a function of
     the painted boxes it reads, the viewport and a few placement flags, so when all of them match what
     the last pass left (an echo of its own writes, or a beat where nothing moved) re-running changes
     nothing. Every reset outside a pass drops the memo; a fresh pass (fit's own) never skips. */
  const SIG_ATTRS = ["data-hl-user", "data-hl-seed", "data-hl-edge", "data-hl-v4", "data-lane-collapsed", "data-col-compact", "data-col-drop", "data-hl-pack", "data-hl-portrait-fit"];
  // The nodes are asked of `nodes` once per real pass, which keeps them while the HUD is unchanged (a document-wide querySelectorAll cost more than the pass it
  // saved, probe 2026-12-19); a live element count catches a node added or removed between passes.
  let _sig = null, _sigSel = "", _sigEls = null, _all = null;
  function placementSig(W, H) {
    try {
      const b = doc.body, de = doc.documentElement;
      if (!_sigSel) _sigSel = deps.clearObst() + ", " + ELEMENTS.map((e) => e[2]).join(", ");
      if (!_all) _all = doc.getElementsByTagName("*");
      if (!_sigEls) _sigEls = nodes.list(_sigSel);
      let s = W + "x" + H + "|" + _all.length + "|" + b.className + "|" + de.getAttribute("data-hud-island");
      const sb = screenBounds(W, H);   // safe-area insets and the visual viewport (a notch swap keeps W and H)
      s += "|" + sb.left + "," + sb.top + "," + sb.right + "," + sb.bottom;
      s += "|" + (deps.shownKey ? deps.shownKey() : "");   // camera / preview layout: a pass branches on it with no DOM change
      for (const a of ["data-radio-placed", "data-hl-set", "data-hud-arrange"]) s += "|" + b.getAttribute(a);
      for (let i = 0; i < _sigEls.length; i++) {
        const el = _sigEls[i];
        if (el.hidden || !el.isConnected) { s += "|h"; continue; }
        const r = el.getBoundingClientRect();
        s += "|" + r.left.toFixed(1) + "," + r.top.toFixed(1) + "," + r.width.toFixed(1) + "," + r.height.toFixed(1);
        if (r.width && getComputedStyle(el).visibility === "hidden") s += "v";
        for (let k = 0; k < SIG_ATTRS.length; k++) if (el.hasAttribute(SIG_ATTRS[k])) s += k;
      }
      return s;
    } catch (_) { return null; }   // harness stubs: never skip
  }
  const clearMemo = {
    same(W, H) { if (_sig === null) return false; const s = placementSig(W, H); return s !== null && s === _sig; },
    mark(W, H) { _sigEls = null; _sig = placementSig(W, H); _quiet = quietKey(W, H); },
    drop() { _sig = null; _quiet = null; },
  };
  // The follow-up packs (two frames and 120 ms after a fit) mostly find nothing changed, and paid a rect per node on
  // a layout the HUD's text writes had dirtied to learn it (#15005 R2-32). The same nodes by nodeShape: equal = no
  // readout or obstacle changed since the last mark, so there is nothing to measure. Any difference measures as before.
  let _quiet = null;
  function quietKey(W, H) {
    if (_sig === null || !_sigEls) return null;
    const s = pageShape(doc, _sigEls, /--hud-fit-stamp[^;]*;/);
    return s && W + "x" + H + "|" + _all.length + "|" + (deps.shownKey ? deps.shownKey() : "") + "|" + s;
  }
  function packNow() {
    if (!doc || typeof window === "undefined" || !vp()[0]) return;
    const [W, H] = vp();
    if (_quiet !== null && _quiet === quietKey(W, H)) return;
    if (clearMemo.same(W, H)) { _quiet = quietKey(W, H); return; }
    packPhone(W, H);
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
    // quietKey cannot see these two: a notch swap at the same W and H, and the visual viewport.
    const stale = () => { _quiet = null; }, vv = window.visualViewport;
    window.addEventListener?.("orientationchange", stale, { passive: true });
    for (const e of ["resize", "scroll"]) vv?.addEventListener?.(e, stale, { passive: true });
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
    return { PACK_AIR, packPhoneRects, packPhone, clearPackMarks, schedulePackFollowUp, watchPackUnhide, clearMemo };
  }

  return { create, rectsHit, nodeTable, pageShape };
})();
Object.freeze(HudLayoutPack);
