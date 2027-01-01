"use strict";
// ScrollFade — the "there is more below" affordance for every menu scroll region.
//
// WHY THIS IS JS. Touch platforms hide scrollbars, so a list that is exactly
// full and a list that is cut off look identical — which is most of what "the
// menus feel crammed" means. The cure is to fade the edge that still has
// content behind it. CSS alone can do this with a scroll-driven animation
// (animation-timeline: scroll(self)), and that was the first implementation,
// but it does not survive this app: a scroll timeline resolves once, when the
// animation is CREATED, and these regions are created inside a [hidden] overlay
// and filled by JS afterwards — the timeline comes up inactive (currentTime
// null) and Chrome never revives it when the rows arrive, so the fade silently
// never ran. Measuring on scroll/resize/mutation is a few lines, needs no
// Safari 26, and cannot get stuck.
//
// The module owns no game state and self-initialises. CSS does all the
// painting: `.sf-t` / `.sf-b` / `.sf-l` / `.sf-r` in css/components.css.
window.ScrollFade = (function () {
  // Every menu scroll region. `.pane` FIRST and by class, because that is the
  // design system's own name for "a scroll region that says so" (see the header
  // of css/components.css) — enumerating them by id instead meant the list
  // silently drifted from the markup: #rs-body (RACE SETTINGS), #cz-body
  // (CUSTOMIZE), the STEERING & ASSISTS body and the pause menu are all panes
  // that were never selected, so they scrolled with no fade and no indicator at
  // all. Matching the class covers those and anything added later for free.
  // The rest are the scroll regions that are NOT panes — including sideways
  // strips (garage tabs are already `.pane`; the others are not).
  // Hidden-scrollbar tab strips that clipped tabs with no cue (#11111): career
  // hub nav, Track Designer mode bar, livery car-area tabs. watch() tags them
  // [data-sf-strip] (css/components.css: wider sideways fade, no vertical axis).
  // #13409: + the HTP/guide/history jump strips; a strip also reveals its current tab.
  const STRIPS = ['[data-career-part="nav"]', '#trackdesigner [data-role="mode-bar"] > .td-chips',
    '.cs-liv-editor [role="tablist"]', "#htp-contents", "#cg-contents", "#ch-contents",
    '[data-as="preview-toolbar"] > :first-child'].join();
  const SEL = [
    ".pane", ".panel-scroll", ".scroll-y",
    ".dh-content",
    // track-detail: the BODY is overflow:hidden in every shape — the real
    // scrollers are the PANEL (landscape/desktop) and the dialog itself
    // (portrait). The old entry pointed at the one element that never scrolls,
    // so this screen had no fade, no thumb, and no keyboard scrolling at all.
    "#track-detail-panel", "#track-detail",
    // The TITLE screen. Zoom sits on `#overlay > *`, so #overlay's own
    // overflow-y is a dead letter; #menu-buttons is the node that actually
    // scrolls when the door column outgrows a short / high-scale window.
    "#overlay", "#menu-buttons",
    // The circuit picker's flag strip and its toolbar: sideways scrollers.
    "#sel-tracks", "#sel-track-filter", "#sel-preview-info",
    ".dh-tabs", ".dh-pick-years", ".dh-split-L", ".dh-split-R", "#pm-settings-index", ".lt-tabs", ".cs-tab-row",
    // Compact stacked garage flattens .cs-tab-row (display: contents); the
    // sideways scroller is #cs-tabs itself. Without this id the strip had no
    // sf-l / sf-r edge fade on play-shape phones (852×344, 2026-10-05).
    "#cs-tabs",
    // Career hub body and Track Designer tool rail: overflow scrollers with
    // native bars hidden — need fade + thumb like other menu panes.
    "#cr-body", ".td-rail",
    // Tuner tools drawer (#14227); `>` skips the help nested in the rows.
    ".editor-workspace > .ew-tools",
    // FLY in compact landscape scrolls its whole sheet (#14347); css/tuner.css paints its cue clear of DONE.
    "#flyby-inner",
    // The garage camera drawer: its cut fell between two chip rows, so it looked complete (#16029 R3).
    "#cs-cam-panel", STRIPS,
  ].join();
  // Overlays whose [hidden] flip is what first gives their regions a box. The
  // data hub (#datahub) and track detail (#track-detail) are toggled by the
  // hidden attribute like the rest.
  const SCREENS = "#select,#season-setup,#career,#career-offers,#career-history,#career-guide,#teampicker,#carsetup,#trophy-cabinet,#howtoplay,#pmsettings,#bench," +
    "#lighting,#camtune,#flyby,#freecam,#garrival,#tl-editor,#results,#quali,#standings,#race-settings,#duel-picker,#customize,#pausemenu," +
    "#datahub,#track-detail,#vsfriend,#spotifypanel,#trackdesigner,#learn," +
    // The title screen hides for a race and returns with it; its #menu-buttons
    // column is a region (SEL above), so its own flip must trigger a settle
    // rather than riding on whichever other screen happened to close in the
    // same tick. tests/unit/menu-a11y-audit.test.mjs holds this list in step
    // with UiLayers.LAYER_IDS.
    "#overlay,#photo-studio";
  // Drawers inside a screen, not UiLayers layers: their own [hidden] flip gives them a box (#16029 R3).
  const DRAWERS = "#cs-cam-panel";

  const EDGE = 2;              // px of slack: sub-pixel layout must not flicker
  // Strong Set, pruned in settle(): observers hold strong refs to observed
  // nodes, so a WeakSet here couldn't stop a destroyed-and-rebuilt pane
  // (garage/select/career lists) from being retained by ro/contentMo forever.
  const watched = new Set();
  let timer = 0;

  const MIN_THUMB = 24;        // px: a 2px sliver would be unreadable as a position
  const styleCache = new WeakMap(); // el -> {gen, yOk, xOk, pr}, see measure()
  let styleGen = 0;
  const last = new WeakMap();  // last thumb written per element — see write()
  const revealed = new WeakMap(); // each of STRIPS -> current tab already revealed

  // READ ONLY. Never touch the DOM from here: measure() runs over every region
  // in one batch so the reads share a single layout, and write() applies the
  // results afterwards. Interleaved, each write invalidates layout and the next
  // scrollHeight read forces a fresh reflow — one per region rather than one for
  // the batch, and this now runs over every .pane on every menu mutation.
  function axisOk(v) { return v === "auto" || v === "scroll" || v === "overlay"; }

  function measure(el) {
    // overflow:hidden still reports scrollHeight > clientHeight. Painting a
    // thumb there made Circuit Select look like two vertical catalogues:
    // the clipped sheet body plus the real list. The same
    // trap is why a sideways strip (#cs-tabs stacked, #sel-track-filter) used
    // to skip the fade entirely: overflow-y is hidden there on purpose.
    // Zero-box early out: display:none / not-yet-laid-out nodes still match
    // SEL and used to pay getComputedStyle + scrollHeight (ForcedReflow ~49 ms
    // on a live boot trace, build 13830) for a thumb that cannot paint.
    const track = el.clientHeight, trackW = el.clientWidth;
    if (!track && !trackW) {
      return {
        el, max: 0, scrollable: false, top: 0, thumb: 0, track: 0, pr: 0,
        maxX: 0, xScrollable: false, left: 0,
      };
    }
    // The overflow axes and padding come from CSS, not from content: cache them
    // from the first getComputedStyle and re-resolve only after a resize, an
    // orientation change, an explicit refresh() or a screen flip (styleGen).
    let st = styleCache.get(el);
    if (!st || st.gen !== styleGen) {
      const cs = getComputedStyle(el);
      st = {
        gen: styleGen, yOk: axisOk(cs.overflowY), xOk: axisOk(cs.overflowX),
        pr: Math.max(0, Math.floor(parseFloat(cs.paddingRight) || 0)),
      };
      styleCache.set(el, st);
    }
    const { yOk, xOk } = st;
    const scrollH = el.scrollHeight;
    const scrollW = el.scrollWidth;
    const max = yOk ? scrollH - track : 0;
    const maxX = xOk ? scrollW - trackW : 0;
    const scrollable = max > EDGE;
    const xScrollable = maxX > EDGE;
    return {
      reveal: xScrollable ? reveal(el, trackW, maxX) : null,
      el, max, scrollable, top: el.scrollTop,
      // proportional height, floored so a very long list still has a visible grip
      thumb: scrollable ? Math.max(MIN_THUMB, Math.round(track * track / scrollH)) : 0,
      track,
      // The right padding the thumb may live in (css/components.css .sf-scroll):
      // whole px, and only what fits the 6px thumb + 2px inset, so it never
      // lands past the scrollport.
      pr: st.pr,
      maxX, xScrollable, left: el.scrollLeft,
    };
  }

  // READ ONLY: the scrollLeft that centres a strip's current tab when it is
  // off-view or under a fade, once per tab node (a player's pan is not fought).
  function reveal(el, trackW, maxX) {
    // STRIPS only: the data hub tags its own strip and pans it itself (hub.js revealTab).
    if (!revealed.has(el)) return null;
    // A strip marks its one current tab as a page link, a tab or a pressed choice (#16458).
    const cur = el.querySelector('[aria-current],[aria-selected=true],[aria-pressed=true]'), er = el.getBoundingClientRect();
    if (!cur || !er.width || revealed.get(el) === cur) return null;
    revealed.set(el, cur);
    const cr = cur.getBoundingClientRect(), pad = er.width * 0.12;
    if (cr.left >= er.left + pad && cr.right <= er.right - pad) return null;
    const to = el.scrollLeft + (cr.left + cr.width / 2 - er.left - er.width / 2) * trackW / er.width;
    return Math.max(0, Math.min(maxX, Math.round(to)));
  }

  // WRITE ONLY, from values measure() already read.
  function write(m) {
    const el = m.el;
    if (m.reveal != null && m.reveal !== m.left) { el.scrollLeft = m.reveal; m.left = m.reveal; }
    el.classList.toggle("sf-t", m.scrollable && m.top > EDGE);
    el.classList.toggle("sf-b", m.scrollable && m.top < m.max - EDGE);
    el.classList.toggle("sf-l", m.xScrollable && m.left > EDGE);
    el.classList.toggle("sf-r", m.xScrollable && m.left < m.maxX - EDGE);
    // THE SCROLL POSITION INDICATOR. Touch platforms only show their own
    // scrollbar mid-gesture, so a panel gives no standing answer to "how much
    // is there, and where am I?" — the fade says there IS more, never how much.
    // These two custom properties are the whole geometry of a scrollbar thumb;
    // CSS draws it (see .sf-scroll in css/components.css).
    el.classList.toggle("sf-scroll", m.scrollable);
    if (!m.scrollable) {
      if (last.has(el)) {
        el.style.removeProperty("--sf-h");
        el.style.removeProperty("--sf-y");
        el.style.removeProperty("--sf-pr");
        last.delete(el);
      }
      return;
    }
    const y = Math.round((m.top / m.max) * (m.track - m.thumb));
    // Only write when the thumb actually moved: a redundant custom-property set
    // still invalidates style for the whole subtree, and paintAll runs on every
    // mutation of every menu.
    const prev = last.get(el);
    if (prev && prev.h === m.thumb && prev.y === y && prev.pr === m.pr) return;
    el.style.setProperty("--sf-h", `${m.thumb}px`);
    el.style.setProperty("--sf-y", `${y}px`);
    el.style.setProperty("--sf-pr", `${m.pr}px`);
    last.set(el, { h: m.thumb, y, pr: m.pr });
  }

  function paint(el) { write(measure(el)); }

  /** Settings / pause sheets sit over the title: measuring #overlay and
   *  #menu-buttons while #pmsettings is open forces layout on the title column
   *  nobody can scroll (D·IP2 Settings open + title-return hitches). */
  function skipUnderOpenSettings(el) {
    if (!document.getElementById) return false;
    const pm = document.getElementById("pmsettings");
    if (!pm || pm.hidden) return false;
    if (el.closest && el.closest("#pmsettings")) return false;
    const id = el.id;
    return id === "overlay" || id === "menu-buttons" || !!(el.closest && el.closest("#overlay"));
  }

  // paintAll(root): measure only the regions under `root` (the screen layer that
  // changed). No root = the whole document (resize, init, refresh()).
  function paintAll(root) {
    // A full paint covers the pending 48 ms flush: cancel it, or it runs a second flush (#7497 row 4).
    if (!root) { clearTimeout(timer); timer = 0; pendingRoots = null; pendingFull = false; }
    else if (pendingRoots) pendingRoots.delete(root);
    // A tab or picker rebuild detaches its old subtree with no resize or
    // screen flip, so settle() never runs; without this the observers keep
    // every replaced pane alive for as long as the screen stays open (#2325).
    pruneWatched();
    // Measure everything, THEN write everything: one layout for the whole batch
    // instead of one per region. Skip regions whose screen layer is [hidden] —
    // a mid-race resize would force layout over every menu pane still in the DOM.
    let els;
    if (root && root.querySelectorAll) {
      els = Array.from(root.querySelectorAll(SEL));
      if (root.matches && root.matches(SEL)) els.unshift(root);
    } else {
      els = document.querySelectorAll(SEL);
    }
    const measured = [];
    els.forEach((el) => {
      if (el.closest && el.closest("[hidden]")) return;
      if (skipUnderOpenSettings(el)) return;
      watch(el);
      measured.push(measure(el));
    });
    for (const m of measured) write(m);
  }

  // Coalesce with a TIMER, not requestAnimationFrame: js/ui/select-screen.js swaps screens
  // inside document.startViewTransition, during which a queued frame callback
  // can be deferred past the next mutation — the "already queued" flag stays
  // set and the repaint never lands (that bug is why the first version of this
  // module appeared to do nothing). A timer is unaffected by rendering
  // suspension.
  // 48 ms (was 0): Settings open flips [hidden] and then mutates dozens of
  // disabled attrs / audio panel nodes; a 0-delay paintAll per storm stacked
  // ForcedReflow with LAZY_AUDIO eval on phones (D·IP2).
  const SCHEDULE_MS = 48;
  // Roots queued by scoped schedules; a schedule with no root (or one whose root
  // is unknown) widens the next paint to the whole document.
  let pendingRoots = null;
  let pendingFull = false;
  function queue(root) {
    if (!root) { pendingFull = true; return; }
    if (!pendingRoots) pendingRoots = new Set();
    pendingRoots.add(root);
  }
  function flush() {
    // A content mutation may flip a pane's overflow or padding through a class: re-resolve the cached style.
    styleGen++;
    const roots = pendingRoots, full = pendingFull;
    // A set that scoped paints drained is no request to paint the document: it paints nothing (#11843 R1).
    if (full || !roots) return paintAll();
    timer = 0; pendingRoots = null;
    for (const r of roots) if (r.isConnected !== false) paintAll(r);
  }
  function schedule(root) {
    queue(root);
    if (timer) return;
    timer = setTimeout(flush, SCHEDULE_MS);
  }
  // Every record of a batch counts: each distinct layer is queued, and one record with no layer widens the batch.
  function scheduleRecs(recs = []) {
    // Only strips hear attributes. Reveal a tapped tab in the tap's own task: the later paint would undo a swipe.
    const strip = recs.find((r) => r.type === "attributes")?.target.closest(STRIPS);
    if (strip) paint(strip);
    if (!recs.length) schedule(null);
    for (const r of recs) schedule(layerOf(r));
  }
  // The screen layer a mutation/flip record belongs to, or null (= paint all).
  function layerOf(rec) {
    const t = rec && rec.target;
    return t && t.closest ? t.closest(SCREENS) : null;
  }
  // Resize-driven repaints share the viewport budget (ui-scale zoom + sf mask).
  // rAF coalesces RO storms; a timer is still used for mutation coalescing (D·IP2).
  const scheduleFrame = typeof requestAnimationFrame === "function"
    ? (fn) => requestAnimationFrame(fn)
    : (fn) => setTimeout(fn, 0);
  let viewportRaf = 0;
  function scheduleViewport() {
    if (viewportRaf) return;
    viewportRaf = scheduleFrame(() => {
      viewportRaf = 0;
      if (timer) { clearTimeout(timer); timer = 0; }
      styleGen++;
      paintAll();
    });
  }
  // Layout after a screen opens settles over several frames (web fonts, the
  // view transition, canvas sizing), so re-measure once things stop moving.
  // Drop watchers whose element left the DOM. ResizeObserver can unobserve one
  // node; MutationObserver can only disconnect wholesale, so re-observe the
  // survivors — a few dozen panes at most, and only on screen transitions.
  function pruneWatched() {
    let dropped = false;
    for (const el of watched) {
      if (el.isConnected) continue;
      watched.delete(el); last.delete(el);
      if (ro) ro.unobserve(el);
      dropped = true;
    }
    if (dropped && contentMo) {
      contentMo.disconnect();
      for (const el of watched) observe(el);
    }
  }
  // The 120/400 ms repaints, one pair per settled root (null = the whole
  // document). One shared pair let a second screen's settle cancel the first
  // screen's late repaints (#7497 row 3). A full settle covers every root.
  const settleTimers = new Map();
  // Viewport / scale / explicit refresh paint in the same frame as layout, so
  // the fade never describes the pre-scale column (ui-scale.spec counts zoom
  // within six frames; the sf-* mask transitions are paint-only, #3606). Screen
  // [hidden] flips and mutation storms keep SCHEDULE_MS coalescing (D·IP2).
  function settle(immediate, root) {
    pruneWatched();
    styleGen++;
    if (immediate) {
      if (timer && !root) { clearTimeout(timer); timer = 0; }
      paintAll(root);
    } else {
      schedule(root);
    }
    const key = root || null;
    for (const [k, t] of settleTimers) if (!key || k === key) { t.forEach(clearTimeout); settleTimers.delete(k); }
    settleTimers.set(key, [setTimeout(() => paintAll(key), 120), setTimeout(() => { settleTimers.delete(key); paintAll(key); }, 400)]);
  }

  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(scheduleViewport) : null;
  // Deliberately NOT one observer over document.body: the HUD rewrites classes
  // every frame during a race, and every callback would force a layout read.
  const contentMo = typeof MutationObserver === "function" ? new MutationObserver(scheduleRecs) : null;
  const screenMo = typeof MutationObserver === "function" ? new MutationObserver((recs) => settle(false, recs && recs.length === 1 ? layerOf(recs[0]) : null)) : null;

  function watch(el) {
    if (watched.has(el)) return;
    watched.add(el);
    if (el.setAttribute && el.matches(STRIPS)) { el.setAttribute("data-sf-strip", ""); revealed.set(el, null); }
    // Observe the scroller only — child RO storms on garage/select rebuilds;
    // contentMo already sees childList on the pane.
    if (ro) ro.observe(el);
    if (contentMo) observe(el);
  }
  // A strip also hears its current tab move (a tab change re-runs reveal()); panes do not.
  function observe(el) {
    contentMo.observe(el, { childList: true, subtree: true,
      attributeFilter: revealed.has(el) ? ["aria-current", "aria-selected", "aria-pressed"] : undefined });
  }

  function init() {
    Log.info("ui", "ScrollFade.init");
    // scroll does not bubble — capture catches every region with one listener
    document.addEventListener("scroll", (e) => {
      const t = e.target;
      if (t && t.nodeType === 1 && t.matches && t.matches(SEL)) paint(t);
    }, { capture: true, passive: true });
    // Opening or folding a <details> changes a pane's scrollHeight with no
    // resize of the scroller and no childList change, so neither observer saw
    // it: the fade/thumb kept describing the old length. `toggle` does not
    // bubble — capture catches every fold with one listener.
    document.addEventListener("toggle", (e) => {
      const t = e.target;
      if (t && t.tagName === "DETAILS") schedule(layerOf({ target: t }));
    }, true);
    window.addEventListener("resize", () => settle(true), { passive: true });
    window.addEventListener("orientationchange", () => settle(true), { passive: true });
    if (screenMo) {
      document.querySelectorAll(SCREENS + "," + DRAWERS).forEach((s) =>
        screenMo.observe(s, { attributes: true, attributeFilter: ["hidden"] }));
    }
    settle();
  }

  // docs/PERF-FINDINGS.md defer trap: !== "complete" preserves today's wait and stays correct under defer.
  if (document.readyState !== "complete") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();

  return { refresh: () => settle(true), paint, paintAll };
})();
