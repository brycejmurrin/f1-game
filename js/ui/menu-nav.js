"use strict";
// MenuNav — desktop input for the menus: a mouse wheel / trackpad that scrolls
// the panel you are looking at, and arrow keys that move through it.
//
// WHY THIS EXISTS. Every menu is a `.sheet` whose head and foot are pinned and
// whose ONE scroll region is a `.pane` inside it (see css/components.css). That
// is exactly right for touch — you drag the list itself — and it is why the
// select screen's circuit list, the only scrollable box on that screen, is a
// 489x441 strip in the right-hand column. A trackpad user does not aim before
// scrolling: they rest the pointer wherever the content they are reading is (the
// circuit preview map, the car stats, the sheet title) and swipe. Every one of
// those places is OUTSIDE the pane, and the whole chain above it —
// #sel-track-section, .sheet, html/body — is `overflow: hidden`, so the wheel
// event has nowhere to go and the menu appears frozen. Nothing was broken; the
// only scrollable target was simply too small to hit by accident.
//
// So: a wheel that lands on no scrollable ancestor is REDIRECTED to the nearest
// pane of the open menu, and the arrow keys move focus through that menu and
// pull the focused row into view. Both are desktop affordances only; neither
// changes a single touch gesture.
//
// The module owns no game state and self-initialises, like js/ui/scroll-fade.js
// (which it tells to repaint after a redirected scroll, so the edge fade and the
// position indicator stay honest).
window.MenuNav = (function () {

  // The menu LAYERS and "which one is on top" both live in js/ui/layers.js —
  // js/input/input.js and js/ui/modal.js ask the same module the same
  // question, so no private copy of the list can drift.
  const UL = window.UiLayers;

  // The VERTICAL scroll regions of ScrollFade's list (its sideways strips stay out) — `.pane` first
  // and by class, because that is the design system's own name for "a scroll region".
  const SCROLLERS = ".pane,.panel-scroll,.scroll-y,.dh-content,.dh-tpopup-body,.dh-telem-main,.dh-telem-side,#track-detail-panel,#track-detail,#menu-buttons,.td-rail,.dh-split-L,.dh-split-R,.ew-tools[open]";

  // The one focusable selector lives in Dom (js/ui/dom.js, #7899); `summary` is in it so a
  // pad's A opens the DISPLAY / STEERING / MUSIC fold headers (padActivate clicks a match).
  const FOCUSABLE = Dom.FOCUSABLE;

  // What the browser would have scrolled for one notch of a line/page-mode wheel.
  // Firefox and some Windows mice report lines, not pixels.
  const LINE_PX = 16;
  const PAGE_FRAC = 0.9;       // PageUp/PageDown move just under a screenful

  const shown = UL.shown;          // a zero box, not the hidden attribute

  function activeLayer() {
    return UL.top();
  }

  // The fly-camera toolbar and its dock sit in sibling layers for pointer
  // hit testing. They form one focus scope for keyboard and controller use.
  function photoCompanion(layer) {
    if (layer.id === "photo-controls") {
      const free = document.getElementById("freecam");
      const dock = free && !free.hidden ? free : document.getElementById("lighting");
      return dock && !dock.hidden ? dock : null;
    }
    if (layer.id === "photo-studio") {
      const controls = document.getElementById("photo-controls");
      return controls && !controls.hidden ? controls : null;
    }
    return null;
  }

  function ownsFocus(layer, el) {
    return !!el && (layer.contains(el) || !!photoCompanion(layer)?.contains(el));
  }

  // `oyIn` lets onWheel's ancestor walk share ONE getComputedStyle between
  // canScroll and isRegion rather than each reading it per ancestor per wheel
  // event, in the scroll-latency path, at 60-120 Hz.
  function canScroll(el, dy, oyIn) {
    if (!el || el.nodeType !== 1) return false;
    const oy = oyIn != null ? oyIn : getComputedStyle(el).overflowY;
    if (oy !== "auto" && oy !== "scroll" && oy !== "overlay") return false;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 1) return false;
    // A pane already pinned at the end must not swallow the gesture.
    return dy < 0 ? el.scrollTop > 1 : el.scrollTop < max - 1;
  }

  // A scroll REGION with content to scroll — regardless of where it is parked.
  // `canScroll` answers "can this move right now"; this answers "is this a pane
  // that owns the gesture", which is the question containment turns on.
  function isRegion(el, oyIn) {
    if (!el || el.nodeType !== 1 || !el.matches || !el.matches(SCROLLERS)) return false;
    const oy = oyIn != null ? oyIn : getComputedStyle(el).overflowY;
    if (oy !== "auto" && oy !== "scroll" && oy !== "overlay") return false;
    return el.scrollHeight - el.clientHeight > 1;
  }

  function panes(layer, dy) {
    const out = [];
    if (canScroll(layer, dy)) out.push(layer);
    for (const el of layer.querySelectorAll(SCROLLERS)) {
      if (shown(el) && canScroll(el, dy)) out.push(el);
    }
    return out;
  }

  // Which pane a gesture at (x, y) meant. Pair-on garage still has a rail and
  // an options list, so "nearest" weighs the horizontal axis hardest: a swipe
  // over the left column is about the left column even when the right one is
  // the taller, more obvious target. Circuit Select's hero section is its one
  // vertical pane; its flag strip is sideways (see hStrip in onWheel).
  function nearestPane(layer, x, y, dy) {
    const list = panes(layer, dy);
    if (list.length < 2) return list[0] || null;
    let best = null, bestCost = Infinity;
    for (const el of list) {
      // Viewport space: clientX/Y vs a zoomed .pane's visual box (A13).
      const r = (window.CssZoom && CssZoom.viewportRect(el)) || el.getBoundingClientRect();
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dv = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const cost = dx * 3 + dv;
      if (cost < bestCost) { bestCost = cost; best = el; }
    }
    return best;
  }

  function wheelPx(e) {
    let d = e.deltaY;
    if (e.deltaMode === 1) d *= LINE_PX;
    else if (e.deltaMode === 2) d *= (document.documentElement.clientHeight || window.innerHeight) * PAGE_FRAC;
    return d;
  }

  function scrollPane(pane, px, axis = "scrollTop") {
    // Wheel deltas are viewport px; both scroll offsets are local.
    const local = window.CssZoom?.toLocalDelta(pane, px) || px;
    const before = pane[axis];
    pane[axis] = before + local;
    if (pane[axis] === before) return false;
    window.ScrollFade?.paint(pane);
    return true;
  }

  function onWheel(e) {
    // A ctrl-wheel is the browser's zoom gesture (and a trackpad pinch); never
    // take that over.
    if (e.ctrlKey || e.defaultPrevented) return;
    const top = activeLayer();
    if (!top) return;
    const companion = photoCompanion(top);
    const isCamera = top.id === "photo-controls" || top.id === "photo-studio";
    if (isCamera && !ownsFocus(top, e.target)) return; // the scene wheel adjusts camera speed
    // #carsetup is pointer-events:none over the car (#game is the wheel target); do not
    // redirect that gesture onto #cs-tabs / #cs-options — setup-camera owns zoom there.
    if (top.id === "carsetup" && !ownsFocus(top, e.target)) return;
    const layer = companion?.contains(e.target) ? companion : top;
    const dy = wheelPx(e);
    if (!dy) return;
    // A SIDEWAYS STRIP TAKES THE WHEEL FIRST. The circuit picker's flag strip
    // (#sel-tracks, data-orientation="horizontal") cannot move on a vertical
    // wheel natively — Chrome only pans it from the scrollbar thumb. The
    // ancestor walk below would otherwise return on #sel-tracks itself (or a
    // parent pane) and leave the gesture as a no-op. Over the strip, convert
    // deltaY to scrollLeft and stop.
    const strip = hStrip(layer);
    const overStrip = !!(strip && e.target && strip.contains(e.target));
    if (overStrip) {
      // A sideways trackpad swipe can carry a little vertical drift. Let
      // the browser pan on deltaX instead of cancelling it for that drift.
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (scrollStrip(strip, dy)) e.preventDefault();
      return;
    }
    // If anything from the cursor up to the layer can already take the scroll,
    // this is a normal wheel over a normal list — leave the browser alone. The
    // native path scrolls smoothly and latches; a redirect would be worse.
    //
    // A REGION YOU ARE POINTING AT KEEPS THE GESTURE EVEN WHEN IT CANNOT MOVE.
    // `canScroll` alone goes false the moment a pane is pinned at either end, so
    // a wheel over the garage's category rail, once bottomed out, would pass to
    // the option list beside it. `overscroll-behavior: contain` promises the
    // same for the native path (css/components.css sets it on every .pane). The redirect exists for
    // gestures that land on NO scroll region — the sheet head, the stats block,
    // the circuit map — and that is all it should do.
    const stop = layer.parentNode;
    for (let el = e.target; el && el !== stop; el = el.parentElement) {
      if (el.nodeType !== 1) continue;
      const oy = getComputedStyle(el).overflowY;
      if (canScroll(el, dy, oy)) return;
      if (isRegion(el, oy)) return;
    }
    // The Track Designer's map zooms on the wheel (js/editor/canvas.js): never page the rail beside it.
    if (e.target?.closest?.(".td-stage")) return;
    const pane = nearestPane(layer, e.clientX, e.clientY, dy);
    if (pane && scrollPane(pane, dy)) { e.preventDefault(); return; }
    if (strip && scrollStrip(strip, dy)) e.preventDefault();
  }

  function hStrip(layer) {
    for (const el of layer.querySelectorAll('[data-orientation="horizontal"]')) {
      if (!shown(el)) continue;
      const ox = getComputedStyle(el).overflowX;
      if (ox !== "auto" && ox !== "scroll" && ox !== "overlay") continue;
      if (el.scrollWidth - el.clientWidth > 1) return el;
    }
    return null;
  }

  function scrollStrip(strip, px) {
    return scrollPane(strip, px, "scrollLeft");
  }

  // Arrow-key navigation.
  //
  // A control the browser would refuse to focus must not be offered as a
  // target: step() picks the NEAREST candidate, focusItem() fails silently on
  // it, and focus never moves. The contents of a closed <details> are the
  // case that shipped — Chromium keeps their layout boxes (content-visibility
  // on the closed slot), so shown()'s box test passes while focus() is a no-op;
  // from BACK on the DISPLAY page every arrow chose a folded row and the pad
  // could reach nothing. checkVisibility sees the skipped subtree (and
  // display:none / visibility:hidden ancestors); the closest() walk is the
  // same answer where the API is missing.
  function items(layer) {
    const companion = photoCompanion(layer);
    const own = layer.querySelectorAll(FOCUSABLE);
    const paired = companion?.querySelectorAll(FOCUSABLE);
    const candidates = !paired ? own : layer.id === "photo-controls" ? [...paired, ...own] : [...own, ...paired];
    return focusTargets(candidates, false);
  }

  function focusTargets(candidates, allowOffscreen) {
    const out = [];
    for (const el of candidates) {
      if (el.disabled || el.getAttribute("aria-hidden") === "true") continue;
      if (el.id === "pc-up" || el.id === "pc-down") continue; // pointer holds; keyboard and pads have altitude controls
      if (el.closest?.("[inert]")) continue;
      // A roving listbox is one spatial stop, at its selected option.
      if (ownedListboxOption(el) && el.tabIndex < 0) continue;
      if (!(allowOffscreen && el.checkVisibility) && !shown(el)) continue;
      if (el.checkVisibility) {
        if (!el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) continue;
      } else {
        const fold = el.closest("details:not([open])");
        if (fold && !(el.tagName === "SUMMARY" && el.parentElement === fold)) continue;
      }
      out.push(el);
    }
    return out;
  }

  // Boxes measured at most once per keydown: move()'s band pass and its
  // sideways second pass both walk the full list, and a held arrow repeats
  // ~30×/s — without the cache that was two gBCRs per item per repeat.
  // Reset at each onKeyDown entry; never read across frames.
  let _boxes = null;
  function centre(el) {
    let b = _boxes && _boxes.get(el);
    if (b) return b;
    const r = el.getBoundingClientRect();
    b = { l: r.left, r: r.right, t: r.top, b: r.bottom, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    if (_boxes) _boxes.set(el, b);
    return b;
  }

  function overlaps(a1, a2, b1, b2) { return Math.min(a2, b2) - Math.max(a1, b1) > 1; }
  // distance from a point to an interval (0 inside it)
  function gap(p, lo, hi) { return p < lo ? lo - p : p > hi ? p - hi : 0; }

  // Out-of-band horizontal: land in the adjacent column at similar height.
  // In-band scoring weights `across * 2` so a slightly-offset item in the same
  // row loses to a true neighbour; here Y is a light tie-break (`* 0.25`) so a
  // header sitting above the current row still wins over a far DOM neighbour,
  // while the closest-Y item to that side still beats a header at the top of
  // the column (the player then arrows up). Vertical moves never call this.
  function pickSideways(fromBox, boxes, dx) {
    const a = fromBox;
    let best = null, bestCost = Infinity;
    for (const b of boxes) {
      const along = (b.x - a.x) * dx;
      if (along <= 1) continue;
      const across = Math.abs(b.y - a.y);
      const cost = along + across * 0.25;
      if (cost < bestCost) { bestCost = cost; best = b; }
    }
    return best;
  }

  // Spatial move, not DOM order: the menus mix vertical lists (circuits), grids
  // (the twelve team tiles) and horizontal chip rows (drivers) inside the same
  // layer, and only geometry gives the right answer in all three — down a column
  // of tiles, along a row of chips, across from one column of the select screen
  // to the other.
  //
  // But geometry ONLY within the BAND: a candidate that does not overlap the
  // perpendicular extent of where you are is not "further down this column", it is
  // somewhere else on the screen. Scoring those alongside the rest is how ArrowDown
  // from the BACK button landed on Zandvoort, the fourteenth circuit, purely
  // because it scored lowest.
  //
  //   `sign` > 0 for Down / Right. `best` is the nearest thing ahead in the band;
  //   `edge` is the FURTHEST thing behind in it, i.e. where a wrap lands.
  function step(from, dx, dy, list) {
    // A `.chip-row` is a BOUNDED SELECTOR — the two DRIVER chips in the garage,
    // and every race-settings option group (`role="group"`). Left/Right move
    // between that group's OWN chips in reading order and leave only from an end.
    // Pure geometry gets this wrong the moment a chip row WRAPS: in the garage's
    // narrow TEAM panel the two driver chips stack into a column, so `#1` sits
    // ABOVE `#2` rather than left of it, and ArrowLeft from `#2` finds the
    // SUSPENSION button — which really is the nearest thing in `#2`'s leftward
    // band — instead of `#1`. Keying off the group, not the pixels, keeps
    // Left/Right on the chips whether the row is laid out flat or wrapped. This
    // is identical to the spatial result for a row that does NOT wrap (DOM order
    // is reading order there), and falling through at the ends preserves the
    // "no sideways wrap" rule below — Right off the last chip still leaves.
    // Vertical moves stay geometric, which is how you step off a STACKED row.
    if (dx) {
      const row = from.closest && from.closest(".chip-row");
      if (row) {
        const chips = list.filter((el) => row.contains(el));
        const j = chips.indexOf(from) + (dx > 0 ? 1 : -1);
        if (chips[j]) return chips[j];
      }
    }
    const a = centre(from);
    const sign = dx + dy;
    let best = null, bestAlong = Infinity, bestAcross = Infinity;
    let edge = null, edgeDist = 0;
    // The NEAREST ROW wins (candidates within `tol` of the nearest along), then
    // the straightest in it: across is the gap from your centre to the box's
    // cross-axis span, 0 inside it, so a wide control is "directly below" (a
    // 568px hero lost to a narrow NEXT by centre distance). across only breaks
    // ties inside a row: as along + across * 2 a slider two rows down beat the
    // next row's chevrons (DISPLAY METRICS, 2026-09-08).
    const tol = Math.max(8, (dx ? a.r - a.l : a.b - a.t) * 0.6);
    // Down INSIDE a scrolling pane: the pane's own controls come first, however far down they are scrolled. The
    // foot's BACK is fixed under the pane, so by distance it beat a control one screen down whenever the focused row
    // sat low in the pane, and TEST RACE MIX (480 px under the last Spotify button) was reachable only by wrapping
    // Up from the page's first control (#5584). `ownPane` drops out-of-pane targets ahead only while one is in it.
    const paneDown = dy > 0 && from.closest ? from.closest(SCROLLERS) : null;
    let ownPane = false;
    if (paneDown) for (const el of list) {
      if (el === from || !paneDown.contains(el)) continue;
      const b = centre(el);
      if (b.y - a.y > 1 && overlaps(a.l, a.r, b.l, b.r)) { ownPane = true; break; }
    }
    for (const el of list) {
      if (el === from) continue;
      const b = centre(el);
      const along = dx ? (b.x - a.x) * dx : (b.y - a.y) * dy;
      const inBand = dx ? overlaps(a.t, a.b, b.t, b.b) : overlaps(a.l, a.r, b.l, b.r);
      if (!inBand) continue;
      if (ownPane && along > 1 && !paneDown.contains(el)) continue;
      if (along > 1) {
        const across = dx ? gap(a.y, b.t, b.b) : gap(a.x, b.l, b.r);
        const nearerRow = along < bestAlong - tol;
        const sameRow = !nearerRow && along <= bestAlong + tol;
        if (nearerRow || (sameRow && (across < bestAcross || (across === bestAcross && along < bestAlong)))) {
          best = el; bestAlong = along; bestAcross = across;
        }
      } else if (-along > edgeDist) {
        edgeDist = -along; edge = el;
      }
    }
    if (best) return best;
    // Nothing ahead in the band. Horizontally the band is too strict once you
    // sit mid-list in a tall column: ArrowLeft from a circuit row cannot reach
    // the preview / filters / BACK because they sit higher than the current
    // row. A second pass, Y weighted lightly, lands in the adjacent column at
    // similar height. Vertical moves must NOT get this pass — that is the
    // Zandvoort trap. Then vertical wrap (end of a column), then DOM wrap so a
    // pad press is never a no-op. Sideways must NOT wrap inside the band (a
    // chip row would teleport back to its first chip); chip rows already leave
    // at their ends above.
    if (dx) {
      const boxes = [];
      for (const el of list) {
        if (el === from) continue;
        const b = centre(el);
        boxes.push({ el, x: b.x, y: b.y });
      }
      const hit = pickSideways(a, boxes, dx);
      if (hit) return hit.el;
    }
    // Down off the LAST control of a scrolling pane, with nothing under it in its
    // band: the controls below the pane (the foot's BACK) come before the wrap to
    // the top, however far across they sit. Without this the pad reached BACK
    // only when the band happened to be empty, which moved with every row added
    // to the page (the DISPLAY walk).
    if (dy > 0) {
      const pane = from.closest && from.closest(SCROLLERS);
      if (pane) {
        // The pane's own controls below, off the band, first (UI matrix 2026-11-25 row 6).
        let low = null, foot = null, lowCost = Infinity, footAlong = Infinity;
        for (const el of list) {
          const b = centre(el), along = b.y - a.y, own = pane.contains(el), cost = along + (own ? gap(a.x, b.l, b.r) / 4 : 0);
          if (el === from || along <= 1) continue;
          if (own && cost < lowCost) { low = el; lowCost = cost; } else if (!own && along < footAlong) { foot = el; footAlong = along; }
        }
        if (low || foot) return low || foot;
      }
    }
    // Up off a TAB RAIL with nothing above in its band: the sheet head's
    // controls come before the wrap. A roving rail is ONE stop (the selected
    // tab), so the Data Hub ✕ at the head's far end sat in no tab's band and
    // no arrow reached it (UI hunt 2026-10-29 #10). Nearest row above wins.
    if (dy < 0 && from.getAttribute && from.getAttribute("role") === "tab") {
      let head = null, headCost = Infinity;
      for (const el of list) {
        const b = centre(el), along = a.y - b.y;
        if (el === from || along <= 1) continue;
        const cost = along + gap(a.x, b.l, b.r) * 0.25;
        if (cost < headCost) { head = el; headCost = cost; }
      }
      if (head) return head;
    }
    if (dy && edge) return edge;
    // No band, or a sideways end: DOM order, wrapping, so a pad press always lands.
    // Up/Down off a tab over an empty panel skips the rail's own tabs: focus on an
    // unselected tab reads as selected (uihunt4 #1).
    const rail = dy && from.getAttribute && from.getAttribute("role") === "tab" && from.closest && from.closest("[role='tablist']");
    const ring = rail ? list.filter((el) => el === from || !rail.contains(el)) : list;
    const i = ring.indexOf(from);
    const n = ring.length;
    const j = i + (sign > 0 ? 1 : -1);
    return n ? ring[((j % n) + n) % n] : null;
  }

  // Where focus lands on the first arrow press: whatever the screen is already
  // showing as chosen, so the first press moves off the current team / circuit
  // rather than jumping to the top of the sheet.
  function currentItem(layer, list) {
    // A screen may name a primary starting action independently of its stateful
    // controls. Keep this as a separate lookup: querySelector returns document
    // order across a combined selector, so title-screen Sound (aria-pressed)
    // would otherwise beat the later Career action even if Career were included
    // in the same selector.
    const preferred = layer.querySelector("[data-menu-default]");
    if (preferred && list.indexOf(preferred) >= 0) return preferred;
    const sel = layer.querySelector("[aria-selected='true'],[aria-pressed='true'],.active");
    if (sel && list.indexOf(sel) >= 0) return sel;
    return list[0] || null;
  }

  // A sideways strip (data-orientation="horizontal") is a region too: Home/End
  // address its first and last tile, PageDown/PageUp pan it a strip-width.
  const isStrip = (n) => n.getAttribute && n.getAttribute("data-orientation") === "horizontal"
    && n.scrollWidth - n.clientWidth > 1;
  function scrollerOf(el, layer) {
    const companion = photoCompanion(layer);
    const scope = companion?.contains(el) ? companion : layer;
    for (let n = el; n && n !== scope.parentNode; n = n.parentElement) {
      if (n.nodeType !== 1 || !n.matches) continue;
      // isRegion, not a bare overflow test: a stacked Career .pane is overflow:visible inside #cr-body (#16316).
      if (isRegion(n)) return n;
      if (isStrip(n)) return n;
    }
    return null;
  }

  function focusItem(el, layer) {
    el.focus({ preventScroll: true });
    // block:"nearest" keeps a row that is already visible exactly where it is —
    // centring every step would make the list crawl under the cursor.
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const sc = scrollerOf(el, layer);
    if (sc && window.ScrollFade) window.ScrollFade.paint(sc);
  }

  // The sticky controls in a region, and the edge the rows show from: the bottom of a header stuck across its
  // top (.td-tabs), or about to be: at scroll 0 padding holds it a few px down. A narrower sticky column (the theme preview) sits BESIDE the rows and covers none of them.
  function stuckHead(pane, own) {
    const p = pane.getBoundingClientRect(), stuck = new Set();
    let edge = p.top;
    for (const el of own) for (let n = el; n && n !== pane; n = n.parentElement) {
      if (getComputedStyle(n).position !== "sticky") continue;
      const h = n.getBoundingClientRect();
      stuck.add(el);
      if (h.top < p.top + p.height / 4 && h.width > p.width * 0.6) edge = Math.max(edge, h.bottom);
    }
    return { stuck, edge };
  }

  // After a page: if the focused item is no longer inside its pane, move focus to
  // the item nearest the pane's leading edge that IS. Focus only — no scrollIntoView,
  // which would undo the page we just performed.
  function keepFocusInView(pane, active, list) {
    if (!active || !pane.contains(active)) return;
    const horizontal = isStrip(pane);
    const start = horizontal ? "left" : "top", end = horizontal ? "right" : "bottom";
    const p = pane.getBoundingClientRect();
    const a = active.getBoundingClientRect();
    // A control in a stuck header is always "in view": it is no target for a page, and neither is what it covers.
    const own = list.filter((el) => pane.contains(el));
    const { stuck, edge } = horizontal ? { stuck: new Set(), edge: p.left } : stuckHead(pane, own);
    const lead = stuck.has(active) ? p[start] : edge;
    if (a[start] >= lead - 1 && a[end] <= p[end] + 1) return;
    let best = null, bestD = Infinity;
    for (const el of own) {
      if (stuck.has(el)) continue;
      const b = el.getBoundingClientRect();
      if (b[start] < edge - 1 || b[end] > p[end] + 1) continue;
      const d = b[start] - p[start];
      if (d < bestD) { bestD = d; best = el; }
    }
    if (best) best.focus({ preventScroll: true });
  }

  // Controls that own the arrow keys themselves. A range slider is the one that
  // matters here (the settings and lighting panels are full of them): stealing
  // Left/Right from a focused slider would make it unadjustable by keyboard.
  // CARET_KEYS are the keys that move a caret or a slider thumb along ITS OWN
  // axis, and they are all any <input> owns — Up/Down must leave the row. A text
  // field owning EVERY key would trap a pad in the circuit search box (D-pad
  // Down dead, and B closes the whole screen). Up/Down and the page keys leave
  // a text field like they leave a slider; Home/End stay with it (they jump the
  // caret, and a range to min/max — the ARIA slider pattern).
  const CARET_KEYS = { ArrowLeft: 1, ArrowRight: 1, Home: 1, End: 1 };
  function ownedListboxOption(el) {
    return el && el.dataset && el.dataset.arrows === "listbox" && el.getAttribute && el.getAttribute("role") === "option"
      && el.closest && el.closest('[role="listbox"]');
  }
  function ownsArrows(el, key, event) {
    if (!el) return false;
    // A region routing every arrow itself (Data Hub head).
    if (DIRS[key] && el.closest && el.closest("[data-nav='own']")) return true;
    // Physical editor keys belong to the widget; synthetic D-pad keys still navigate.
    if (el.dataset && el.dataset.arrows === "own" && DIRS[key] && (!event || event.isTrusted !== false)) return true;
    const t = el.tagName;
    // A focused <canvas> is a drawing surface that owns every key it is handed
    // (the TRACK DESIGNER nudges the selected control point with the arrows,
    // 1 m a press); MenuNav walking focus off it mid-edit would be the bug.
    // Unless it says `data-arrows="pass"` — the designer's canvas with nothing
    // selected, where owning the D-pad would trap a pad (it has no Tab).
    if (t === "CANVAS") return !(el.dataset && el.dataset.arrows === "pass");
    // A real keyboard edits a multiline field with every caret/page key. The
    // pad, however, reaches us as an untrusted synthetic KeyboardEvent and has
    // no native textarea default action, so letting the textarea "own" it
    // strands controller focus there. Hand synthetic directions to MenuNav.
    if (t === "TEXTAREA") return !(event && event.isTrusted === false);
    // A <select> is a ‹ value › row: Left/Right (and Home/End) change it, the
    // way the range slider below already works; Up/Down are the way to the
    // next row. Owning every arrow made each select row an island — from
    // ACTIVE AERO or any HUD row the keyboard could reach nothing above or
    // below it without Tab (measured on the DISPLAY page 2026-09-08), and a
    // pad has no Tab. navKey's preventDefault keeps the native value change
    // off the vertical keys.
    if (t === "SELECT") return key === "ArrowLeft" || key === "ArrowRight" || key === "Home" || key === "End";
    if (t === "INPUT") {
      if (el.hasAttribute?.("data-setting-cycle")) return key === "ArrowLeft" || key === "ArrowRight";
      const ty = (el.type || "text").toLowerCase();
      if (ty === "checkbox" || ty === "radio" || ty === "button" ||
          ty === "submit" || ty === "reset") return false;
      // Physical page keys step a range's value; synthetic pad keys page its pane.
      if (ty === "range" && (key === "PageUp" || key === "PageDown")) return !(event && event.isTrusted === false);
      // Same reason as TEXTAREA: the pad's synthetic Left/Right moves no caret,
      // so owning it left the field with a dead direction (#2161).
      if ((key === "ArrowLeft" || key === "ArrowRight") && event && event.isTrusted === false) return false;
      return !!CARET_KEYS[key];
    }
    if (el.getAttribute && el.getAttribute("role") === "tab") return tabOwns(el, key);
    // Owned single-select listboxes handle these keys on their options. Leave
    // other option grids with the spatial walker until they opt into ownership.
    if (ownedListboxOption(el)) {
      // The pad has no Tab. Its synthetic vertical keys leave the row;
      // physical keyboard arrows retain the full listbox interaction.
      const vertical = key === "ArrowUp" || key === "ArrowDown";
      return !!CARET_KEYS[key] || (vertical && !(event && event.isTrusted === false));
    }
    return !!el.isContentEditable;
  }

  // A TAB RAIL OWNS ITS OWN AXIS AND NOTHING ELSE. Along the rail the widget
  // cycles and selects (settings-nav, setup-ui, tuner and cam-tuner all
  // implement automatic activation) and Home/End are its ends. The
  // PERPENDICULAR axis is the way OUT of the rail: with role=tab owning every
  // arrow, the garage's category rail mapped all four directions to "next
  // category" and the settings rail re-focused its tab, so a pad — which has
  // no Tab key — could reach neither the parts list beside the rail nor the
  // settings panel under it. The axis is MEASURED, not assumed: the garage rail
  // is a column when the sheet pairs, a row when it stacks and a 2x7 grid on a
  // short wide phone; `aria-orientation` (settings-nav writes it) overrides
  // the measure when a rail declares itself.
  function tabOwns(tab, key) {
    if (key === "Home" || key === "End") return true;
    const dir = DIRS[key];
    if (!dir) return false;                         // Page keys page the pane
    const list = (tab.closest && tab.closest("[role='tablist']")) || tab.parentElement;
    const o = list && list.getAttribute && list.getAttribute("aria-orientation");
    let railX = true;
    if (o === "vertical") railX = false;
    else if (o !== "horizontal" && list && list.querySelectorAll) {
      // A sibling tab sharing this tab's row band means the rail runs across.
      const a = centre(tab);
      let siblings = 0;
      railX = false;
      for (const s of list.querySelectorAll("[role='tab']")) {
        if (s === tab || !shown(s)) continue;
        siblings++;
        const b = centre(s);
        if (overlaps(a.t, a.b, b.t, b.b)) { railX = true; break; }
      }
      if (!siblings) railX = true;                  // a lone tab: nothing to cycle
    }
    return (dir[0] !== 0) === railX;
  }

  const DIRS = {
    ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  };

  // The box cache is per press (centre()); the finally drops it after every
  // press, so no Map keeps rows of a torn-down layer alive between presses.
  function onKeyDown(e) {
    try { navKey(e); } finally { _boxes = null; }
  }

  function navKey(e) {
    if (e.isComposing || e.keyCode === 229 || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const key = e.key;
    const dir = DIRS[key];
    const paging = key === "PageDown" || key === "PageUp" || key === "Home" || key === "End";
    // Enter/Space with nothing focused (the title at first boot) seeds focus like an arrow (uihunt4 #3).
    const seed = (key === "Enter" || key === " ") && document.activeElement === document.body;
    if (!dir && !paging && !seed) return;
    const layer = activeLayer();
    // Trusted arrows nudge the selected title region. The pad synthesizes arrows to navigate the toolbar.
    if (!layer || (dir && layer.id === "tl-editor" && e.isTrusted)) return;
    if (dir && e.isTrusted && typeof Photomode !== "undefined" && Photomode.sceneOwnsFocus()) return;
    const active = document.activeElement;
    // The touch editor's keyboard nudges originate on the dock outside its toolbar.
    if (dir && layer.id === "dock-edit-bar" && e.isTrusted && active?.matches?.("#hud-dock .touchbtn")) return;
    // The thumb trainer steers and works the pedals with trusted arrows outside its selects;
    // the cooldown lap hands the car back, so its trusted arrows drive, not focus.
    if (dir && e.isTrusted && (layer.id === "ceremony-cooldown" || layer.id === "thumb-trainer" && active?.tagName !== "SELECT")) return;
    // key-binds is waiting for this key: let it bind PageDown/Home/arrows without paging the pane.
    if (active && active.dataset && active.dataset.armed === "1") return;
    if (ownsArrows(active, key, e)) return;

    const list = items(layer);
    if (!list.length) return;
    _boxes = new Map();   // fresh per press — see centre()
    const inLayer = active && list.indexOf(active) >= 0;
    if (seed) { e.preventDefault(); focusItem(currentItem(layer, list), layer); return; }

    if (paging) {
      // THE REGION HOLDING FOCUS OWNS THESE KEYS. Addressing the whole layer,
      // End from inside the garage's option list would jump to DONE in the
      // sheet foot and Home out of the sheet — neither could reach that list's
      // own ends. Scope them to the pane focus is in; fall back to
      // the layer when it is in none (the head, a foot button).
      const region = inLayer ? scrollerOf(active, layer) : null;
      if (key === "Home" || key === "End") {
        // Not list.filter: `list` came through shown()'s zero-rect gate, and a
        // content-visibility:auto row outside the render margin has NO box —
        // so End in the livery grid would stop at the render boundary, ~1.5
        // viewports down, instead of the last row (the exact bug class the
        // comment above records for the layer-wide version). checkVisibility
        // still rejects display:none/visibility:hidden but sees through
        // skipping, and focusItem renders the target: focus makes an element
        // relevant per css-contain-2.
        const scope = region ? focusTargets(region.querySelectorAll(FOCUSABLE), true) : list;
        if (!scope.length) return;
        focusItem(key === "Home" ? scope[0] : scope[scope.length - 1], layer);
        e.preventDefault();
        return;
      }
      const sign = key === "PageDown" ? 1 : -1;
      const pane = region ||
        nearestPane(layer, (document.documentElement.clientWidth || window.innerWidth) / 2, (document.documentElement.clientHeight || window.innerHeight) / 2, sign);
      // scrollPane takes VIEWPORT px (it divides by the pane's zoom), but
      // clientHeight is local — feed it local×zoom or a page step travels
      // local/zoom² of the pane: 225% at UI SIZE 40% (1.35 pane-heights
      // skipped unseen), 45% at 200%. Gamepad LT/RT land here too.
      const strip = pane && isStrip(pane);
      // A stuck header hides what slides under it, so a page is the band below it.
      const full = pane && (strip ? pane.clientWidth : pane.clientHeight) * ((window.CssZoom && CssZoom.of(pane)) || 1);
      const head = pane && !strip ? stuckHead(pane, list.filter((el) => pane.contains(el))).edge - pane.getBoundingClientRect().top : 0;
      const page = pane && sign * (full - Math.min(head, full / 2)) * PAGE_FRAC;
      if (!pane || !(strip ? scrollStrip(pane, page) : scrollPane(pane, page))) {
        // NOTHING TO SCROLL: THE PANE IS ONE PAGE, SO A PAGE KEY REACHES ITS END.
        // The landscape title cluster never scrolls (#5150, js/ui/title-layout.js
        // fit()), and a pane that fits whole has the same shape. Returning here
        // let the key fall through to the document and left focus where it was;
        // now PageDown lands on the last destination of the region focus is in
        // (the layer when it is in none) and PageUp on the first, like End/Home,
        // and the key is consumed so the document never scrolls under a menu.
        // Focus outside the menu: still consume the key, or the document scrolls
        // under the open sheet (#8334 row 10).
        if (!inLayer) { e.preventDefault(); return; }
        // The region is the nearest pane focus is in whether or not it scrolls
        // (the title cluster is one), else the layer.
        const home = region || (active.closest && active.closest(SCROLLERS));
        const scope = home && ownsFocus(layer, home) ? list.filter((el) => home.contains(el)) : list;
        if (!scope.length) return;
        focusItem(sign > 0 ? scope[scope.length - 1] : scope[0], layer);
        e.preventDefault();
        return;
      }
      e.preventDefault();
      // FOCUS TRAVELS WITH THE PAGE. Paging moved the pane and left focus behind,
      // stranded off the top or bottom of it — so the row the keyboard was on was
      // one the player could no longer see, and the next arrow press moved from
      // there and snapped the pane back. Hand focus to the nearest row the page
      // just brought on screen.
      if (region) keepFocusInView(region, active, list);
      return;
    }

    // Always consume the arrow keys while a menu is open, even when the move
    // finds nothing: the alternative is the browser scrolling the document (or,
    // over the pause menu, the key reaching the car).
    e.preventDefault();
    if (!inLayer) { focusItem(currentItem(layer, list), layer); return; }
    const next = step(active, dir[0], dir[1], list);
    if (!next) return;
    focusItem(next, layer);
    // LEAVING A TAB RAIL SIDEWAYS SPENDS THE KEY. The rail's own keydown
    // handler runs after this capture listener — settings-nav re-focuses its
    // tab on a perpendicular arrow, setup-ui cycles to the next category — and
    // either would undo the move just made. (Only a tab: the circuit filter
    // chips rely on still receiving the arrow that moved focus onto them.)
    if (active.getAttribute && active.getAttribute("role") === "tab") e.stopPropagation();
  }

  function init() {
    Log.info("ui", "MenuNav.init");
    // passive:false — a redirected wheel must be able to preventDefault, or the
    // page keeps its own (no-op) scroll and the gesture double-counts on the
    // platforms that do rubber-band.
    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    // Capture, so this runs before the driving handler in js/input/input.js.
    window.addEventListener("keydown", onKeyDown, true);
  }

  // docs/PERF-FINDINGS.md defer trap: !== "complete" preserves today's wait and stays correct under defer.
  if (document.readyState !== "complete") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();

  // FOCUSABLE is exported so a second caller (the gamepad A-button seam in
  // js/input/input.js) can ask "is this a real actionable control" without a
  // second copy of the selector to drift out of step with this one.
  // items / currentItem: js/ui/modal.js lands focus on a freshly shown
  // non-dialog screen with the same rule the first arrow press uses.
  return { activeLayer, ownsFocus, onWheel, onKeyDown, FOCUSABLE, step, pickSideways, items, currentItem, ownsArrows };
})();
