/* Apex 26 — DataHub: F1 data overlay (#datahub). Tabs: SCHEDULE | STANDINGS | RESULTS | LIVE | TELEMETRY | WATCH & DRIVE | EXPORT (dev-only). API DOM via createElement… */
const DataHub = (function () {
  "use strict";

  const NO_LIVE_MSG = "No live data — sessions appear here during race weekends " +
    "(free data is delayed until ~30 min after each session).";
  const NO_TELEM_MSG = "No telemetry available yet. The latest completed F1 session " +
    "(2023+) appears here once its data is published (~30–60 min after the session).";
  const NO_RESULT_MSG = "No classification for this session yet — results are published " +
    "shortly after the chequered flag. Pick another session above.";

  // THE OS flag OR SETTINGS › ACCESSIBILITY › REDUCE MOTION (html[data-motion],
  // js/ui/title-fx.js), both read live — the same pair js/ui/hud.js reads.
  function motionReduced() {
    const mq = typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    return !!(mq && mq.matches) || (typeof document !== "undefined" && !!document.documentElement &&
      !!document.documentElement.dataset && document.documentElement.dataset.motion === "reduce");
  }

  /** Tyre compound chip text — S/M/H/I/W when COLOURBLIND CUES is on. */
  function compoundChipLabel(compound) {
    if (typeof A11yOpts !== "undefined" && A11yOpts.cuesOn && A11yOpts.cuesOn()) {
      const L = A11yOpts.compoundLetter(compound);
      if (L) return L;
    }
    return (compound || "—").slice(0, 4);
  }

  const MINUTE = 60 * 1000;
  // re-fetch a tab if its rendered content is older than this when shown again
  const MAX_AGE = { schedule: 6 * 60 * MINUTE, standings: 60 * MINUTE, results: 60 * MINUTE, live: 5 * MINUTE, telemetry: 15 * MINUTE, race: 60 * MINUTE, export: 24 * 60 * MINUTE };

  // tyre compound colors
  const COMPOUND = {
    SOFT: "#e8002d", MEDIUM: "#f6d200", HARD: "#f0f0f0",
    INTERMEDIATE: "#3fb950", WET: "#1e90ff"
  };

  const TABS = [
    { id: "schedule", label: "SCHEDULE", load: function () { return loadSchedule(); } },
    { id: "standings", label: "STANDINGS", load: function () { return loadStandings(); } },
    { id: "results", label: "RESULTS", load: function () { return loadResults(); } },
    { id: "live", label: "LIVE", load: function () { return loadLive(); } },
    { id: "telemetry", label: "TELEMETRY", load: function () { return loadTelemetry(); } },
    { id: "race", label: "WATCH & DRIVE", load: function () { return loadRealRace(); } },
    { id: "export", label: "GPS TRACE EXPORT", developer: true, load: function () { return loadExport(); } }
  ];

  let root = null;
  let loadCircuit;
  let contentEl = null;
  let tabButtons = {};            // id -> button element
  let openFlag = false;
  let active = "schedule";
  // The tab a plain DATA HUB open lands on: the player's own last tab pick.
  // A door that asks for a tab (WATCH → "race") does not overwrite it.
  let doorTab = "schedule";
  let returnFocus = null;
  let returnToSource = null;
  let developerTools = null;
  // Title sheets that own the top layer. Late ensureDataHub().then(open)
  // must not unhide the hub over them (How to Play was the measured case:
  // both are dialog.screen, last showModal wins). #overlay is the title
  // we open FROM; pause stacks stay out so in-race How-to / Watch still
  // work. Not UiLayers.LAYER_IDS — that list includes overlay + datahub.
  // Literal selector (not getElementById(variable)): dynamicIdReads is shrink-only.
  const BLOCKING_SEL = (
    "#howtoplay,#pmsettings,#career,#career-offers,#career-history,#career-guide,#select," +
    "#teampicker,#vsfriend,#carsetup,#photo-studio,#season-setup,#track-detail," +
    "#race-settings,#customize,#trackdesigner,#learn,#standings,#quali,#spotifypanel," +
    "#lighting,#camtune,#flyby,#freecam,#garrival,#duel-picker"
  );

  function blockingLayer(exempt) {
    if (typeof document.querySelectorAll !== "function") return null;
    const nodes = document.querySelectorAll(BLOCKING_SEL);
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i] && nodes[i] !== exempt && !nodes[i].hidden) return nodes[i];
    }
    return null;
  }

  function fromHelpDoor(t) {
    while (t && t !== document) {
      if (t.id === "mb-help" || t.id === "pm-howto") return true;
      t = t.parentNode || t.parentElement;
    }
    return false;
  }
  const state = {};               // id -> {node, at}
  const gen = {};                 // id -> load generation (ignores stale resolutions)
  const inflight = {};            // id -> {gen, at} of an unsettled load (#13102: reused on return)
  const INFLIGHT_REUSE_MS = 90 * 1000;   // past 15 s timeouts + 60 s 429 backoff: a hung load is replaced

  const el = Dom.el;   // js/ui/dom.js — the one createElement helper
  // Shared DOM helpers (#7932 member 1): one definition each, in js/data/tab-utils.js.
  const { findTeam, cssColor, textColorOn, clear, fmtDateTime, teamChip, spinner, lockoutBlock } = DataTabUtils;

  function init(rootEl, hydrateCircuit = () => Promise.resolve()) {
    if (root || !rootEl) return;
    root = rootEl;
    loadCircuit = hydrateCircuit;
    root.classList.add("dh-overlay");
    // A real <dialog> (index.html): the platform asserts role and modality,
    // so only the label is written here.
    root.setAttribute("aria-labelledby", "dh-title");

    // fit-managed: SheetShape scans this class alongside .sheet, so a short
    // window at high UI SIZE shrinks the card via --fit-at (css/data.css)
    // instead of leaving header+tabs most of the local box.
    const card = el("div", "dh-card fit-managed");

    // header
    // .sheet-head — the app's one header recipe (css/components.css); the h2
    // gets the canonical brand-red title for free. The card is not a .sheet,
    // so data.css carries the two flex/compact deltas the grid would provide.
    const header = el("div", "sheet-head");
    header.setAttribute("data-nav", "own");   // MenuNav leaves its arrows to the keydown below
    const title = el("h2", "", "F1 DATA HUB");
    title.id = "dh-title";
    header.appendChild(title);
    // The dialog's data-esc-close target. index.html ships it in the shell so
    // it exists before this lazy build runs (UiLayers' escape wiring is checked
    // on the title screen); adopt it into the header, or build one in a bare
    // harness that has no shell.
    let closeBtn = document.getElementById("dh-close-btn");
    if (!closeBtn) {
      closeBtn = el("button", "dh-close", "✕");
      closeBtn.type = "button";
      closeBtn.id = "dh-close-btn";
      closeBtn.setAttribute("aria-label", I18n.t("hub.close", null, "Close data hub"));
    }
    closeBtn.hidden = false;
    closeBtn.addEventListener("click", close);
    card.appendChild(header);
    // ONE BAR (design pass #2d): the tab strip and a ⋯ developer menu ride in the head
    // row, so at 844x390 the data panel holds 86 % of the card, not 56 % (#4241).

    // tabs
    const tabs = el("div", "dh-tabs");
    tabs.setAttribute("role", "tablist");
    // #13930: a sideways strip (row 2 of the head, css/data.css): ScrollFade's
    // strip fade and snap read this flag; revealTab below pans to the active tab.
    tabs.setAttribute("data-sf-strip", "");
    tabs.setAttribute("aria-label", I18n.t("hub.sections", null, "Data hub sections"));
    developerTools = el("details", "dh-developer-tools");
    const developerLabel = el("summary", "", "⋯");
    developerLabel.setAttribute("aria-label", I18n.t("hub.developerTools", null, "Developer tools"));
    developerTools.appendChild(developerLabel);
    TABS.forEach(function (t) {
      const b = el("button", "dh-tab", t.label);
      b.type = "button";
      b.id = "dh-tab-" + t.id;
      if (!t.developer) b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", "dh-panel");
      if (!t.developer) b.setAttribute("aria-selected", "false");
      b.tabIndex = t.developer ? 0 : -1;
      b.addEventListener("click", function () { doorTab = t.id; showTab(t.id); });
      tabButtons[t.id] = b;
      (t.developer ? developerTools : tabs).appendChild(b);
    });
    // #13930: the strip is row 2 of the head, so it follows ✕ in the DOM too:
    // focus order matches the screen (title, ⋯, ✕, then the destinations).
    header.appendChild(developerTools);
    header.appendChild(closeBtn);
    header.appendChild(tabs);

    // content
    contentEl = el("div", "dh-content");
    contentEl.id = "dh-panel";
    contentEl.setAttribute("role", "tabpanel");
    // Native title tooltips do not dismiss on scroll — a hovered schedule
    // row leaves its tip painted over the next one. Drop titles on the
    // panel scroller; overflow tips re-attach on the next mouseenter.
    contentEl.addEventListener("scroll", function () {
      const titled = contentEl.querySelectorAll("[title]");
      for (let i = 0; i < titled.length; i++) titled[i].removeAttribute("title");
    }, { passive: true });
    card.appendChild(contentEl);

    root.appendChild(card);

    // Capture, not bubble: #mb-help / #pm-howto unhide How to Play in their
    // own click handlers. Close the hub first so the help sheet is not a
    // second :modal under/over an already-open Data Hub.
    document.addEventListener("click", function (ev) {
      if (openFlag && fromHelpDoor(ev.target)) close();
    }, true);

    // THE HEAD ROW, BY ARROWS (UI matrix 2026-11-25 row 6). The head owns its
    // arrows (data-nav="own": MenuNav's walker leaves them here), keyboard and
    // pad alike. Left/Right walk ONE ring — the tabs, ⋯, ✕, wrapping — from the
    // FOCUSED control: counting from the selected tab skipped the tab a pad had
    // walked to, and the walker never reached ✕ or ⋯ (the scrolled strip's
    // clipped last tab overlaps ⋯, so "right of ⋯" was that tab). Landing on a
    // tab selects it (automatic activation); Home/End are the tab ends. Down
    // goes into the panel at the control nearest below (from ⋯ it opens the
    // menu onto EXPORT); Up has nothing above the head and stays (the walker
    // wrapped it to the panel's last link). Escape and Tab
    // containment left with the dialog migration: Escape is the dialog's
    // cancel (TopModal presses data-esc-close), Tab is platform focus
    // containment; under the telemetry popup (a nested modal) these are inert.
    document.addEventListener("keydown", function (ev) {
      if (!openFlag) return;
      const target = ev.target;
      let n = target;
      while (n && n !== header) n = n.parentNode;
      if (!n) return;
      const ids = TABS.filter(function (t) { return !t.developer; }).map(function (t) { return t.id; });
      const ring = ids.map(function (k) { return tabButtons[k]; }).concat([developerLabel, closeBtn]);
      const exportBtn = tabButtons.export;
      const at = target === exportBtn ? ring.indexOf(developerLabel) : ring.indexOf(target);
      if (at < 0) return;
      const isTab = at < ids.length;
      let to;
      if (ev.key === "ArrowRight") to = ring[(at + 1) % ring.length];
      else if (ev.key === "ArrowLeft") to = ring[(at + ring.length - 1) % ring.length];
      else if (isTab && ev.key === "Home") to = ring[0];
      else if (isTab && ev.key === "End") to = ring[ids.length - 1];
      else if (ev.key === "ArrowDown") to = target === developerLabel && exportBtn ? exportBtn : (panelEntry(target) || target);
      else if (ev.key === "ArrowUp") to = target === exportBtn ? developerLabel : target;
      else return;
      ev.preventDefault();
      // ⋯ is a menu button: Down opens it onto EXPORT; leaving EXPORT shuts it
      // (showTab shuts it too once EXPORT is the page, #14167).
      if (to === exportBtn) developerTools.open = true;
      else if (target === exportBtn) developerTools.open = false;
      const id = ev.key === "ArrowUp" || ev.key === "ArrowDown" ? null : ids.find(function (k) { return tabButtons[k] === to; });
      if (id && id !== active) { doorTab = id; showTab(id); }
      if (to !== document.activeElement && to.focus) to.focus();
    });
    // Up out of the panel: the rail is one stop, the SELECTED tab. The walker
    // picks the nearest head control, and focus on an unselected tab reads as
    // selected (uihunt4 #1). Not a tap: a button takes focus on pointerdown,
    // before its click selects it.
    let tapAt = 0;
    header.addEventListener("pointerdown", function () { tapAt = Date.now(); }, true);
    header.addEventListener("focusin", function (ev) {
      const t = ev.target, from = ev.relatedTarget, sel = tabButtons[active];
      if (!sel || t === sel || !t || !t.getAttribute || t.getAttribute("role") !== "tab" || Date.now() - tapAt < 1000) return;
      if (from && contentEl && contentEl.contains(from)) sel.focus();
    });
  }

  // The panel control nearest below a tab, by MenuNav's own spatial walk.
  function panelEntry(from) {
    if (!contentEl || typeof MenuNav === "undefined" || !MenuNav.items || !MenuNav.step) return null;
    const list = MenuNav.items(root).filter(function (el) { return contentEl.contains(el); });
    if (!list.length) return null;
    return MenuNav.step(from, 0, 1, list) || list[0];
  }

  function open(want, options) {
    if (!root) return false;
    // Learn deliberately remains mounted beneath the hub so the lesson can resume.
    const from = options?.from;
    const block = blockingLayer(from && from.id === "learn" ? from : null);
    if (block) {
      Log.info("data", "hub open skipped — #" + (block.id || "?") + " is up");
      return false;
    }
    const asked = !!want && TABS.some(function (t) { return t.id === want; });
    if (asked) active = want;
    // Already open: switch tab only. A second open would overwrite returnFocus with an element INSIDE the
    // dialog, and close() would then focus something hidden instead of where the player came from.
    if (openFlag) { showTab(active); return true; }
    if (!asked) active = doorTab;
    returnFocus = document.activeElement;
    returnToSource = options?.onClose || null;
    Log.info("data", "hub open");
    root.hidden = false;
    openFlag = true;
    showTab(active);
    // AFTER the showModal seam, not synchronously: the dialog has no boxes
    // until TopModal's observer (a microtask queued by the hidden flip above)
    // opens it, and focus() on a display:none element dies silently. This
    // microtask is queued later in the same checkpoint, so it runs once the
    // dialog is open and steals focus back from showModal's default pick.
    // The strip's overflow read inside showTab() above saw no boxes either
    // (scrollWidth 0), so the active tab is revealed here, once the dialog
    // lays out — else a 6th or later tab opens clipped on a phone (G560).
    queueMicrotask(function () {
      const btn = openFlag && tabButtons[active];
      if (!btn) return;
      // preventScroll: focus must not jump the strip; revealTab glides (or not, MOTION: REDUCED).
      btn.focus({ preventScroll: true });
      revealTab(btn, btn.parentElement || btn.parentNode, null);
    });
    return true;
  }

  function close() {
    if (!root) return;
    cancelRealRace();
    Log.info("data", "hub close");
    disarmLiveAuto();
    closeTelemPopup();
    stopDownload?.();
    // Nothing still loading is wanted: bump every tab's generation so the
    // cancelled rejections are ignored, then drop the requests themselves —
    // in-flight OpenF1 fetches (15 s timeouts, 10–60 s 429 backoffs) used to
    // keep F1API's serialized queue busy, so reopening a tab waited behind
    // work nobody would ever render.
    for (const k in gen) gen[k] = (gen[k] || 0) + 1;
    setBusy(false);   // the bumped loads above never reach their own clear
    F1API.cancelAll();
    // Every picker-driven tab, for the reason above: cancelAll() rejects
    // whatever loadGPs/loadSessions had in flight, which leaves "error" in
    // the selects of a node that would otherwise be REUSED for the next
    // hour. Dropping the node makes reopening rebuild the picker.
    state.live = null;
    state.telemetry = null;
    state.results = null;
    state.race = null;
    // A reopen is a fresh intent: a tab that FAILED earlier (opened offline) must
    // try again, not repaint its old error card — which would also be re-rendered
    // against today's navigator.onLine and blame the service for a lost link. The
    // stale node a failed refresh kept still carries data: it goes back to a
    // normal entry (age-checked by showTab); an empty failure is dropped.
    for (const id in state) forgetFailure(id);
    root.hidden = true;
    openFlag = false;
    if (returnToSource) queueMicrotask(returnToSource);
    else if (returnFocus && returnFocus.isConnected && returnFocus.focus) returnFocus.focus();
    returnToSource = null;
    returnFocus = null;
  }

  // A failed tab back to what it had before: its stale node, else nothing (the next visit loads).
  function forgetFailure(id) {
    const st = state[id];
    if (!st || st.status !== "failed") return;
    state[id] = st.node ? { node: st.node, at: st.at, dataAt: st.dataAt, offlineCopy: st.offlineCopy, hasData: st.hasData, status: "ready", error: null } : null;
  }

  function isOpen() { return openFlag; }

  function tabDef(id) {
    for (let i = 0; i < TABS.length; i++) if (TABS[i].id === id) return TABS[i];
    return TABS[0];
  }

  // Pan the strip to a clipped tab. `overflow` is the caller's pre-read
  // verdict (showTab reads it before its class writes); null reads it here.
  function revealTab(btn, strip, overflow) {
    if (!btn || !strip || !btn.scrollIntoView) return;
    if (overflow == null) overflow = strip.scrollWidth - strip.clientWidth > 1;
    if (!overflow) return;
    const left = btn.offsetLeft || 0;
    const right = left + (btn.offsetWidth || 0);
    const viewL = strip.scrollLeft || 0;
    const viewR = viewL + strip.clientWidth;
    if (left < viewL || right > viewR) {
      btn.scrollIntoView({ inline: "nearest", behavior: motionReduced() ? "auto" : "smooth", block: "nearest" });
    }
  }

  function showTab(id) {
    if (id !== "race") {
      cancelRealRace();
      // Cancellation invalidates the WATCH controller behind this DOM. Rebuild
      // on return, and prevent a pending tab load from recaching the old node.
      state.race = null; gen.race = (gen.race || 0) + 1;
    }
    // Close the popup, pause any lap replay and, leaving TELEMETRY mid-COMPARE, abort its
    // OpenF1 fetches (they hold the serialized lane); the aborted tab is rebuilt on return.
    if (closeTelemPopup(id !== active)) {
      for (const k in gen) gen[k] = (gen[k] || 0) + 1;
      state.telemetry = null;
    }
    if (id !== "live") stopLiveAuto();  // stop auto-refresh when leaving live tab
    active = id;
    // Read the strip's overflow BEFORE the class / aria writes below: read after
    // them it forced a synchronous layout on every tab switch (#6507 row 2, 7 ms
    // each at 852x393). Moving .dh-tab.active (weight 800) shifts the strip by a
    // few px at most; an overflowing strip still runs the clip check below.
    const activeBtn = tabButtons[id];
    const strip = activeBtn && (activeBtn.parentElement || activeBtn.parentNode);
    const overflow = !!(strip && (strip.scrollWidth - strip.clientWidth > 1));
    for (const k in tabButtons) {
      tabButtons[k].classList.toggle("active", k === id);
      if (k !== "export") {
        tabButtons[k].setAttribute("aria-selected", k === id ? "true" : "false");
        tabButtons[k].tabIndex = k === id || (id === "export" && k === "schedule") ? 0 : -1;
      }

    }
    // #14167 f14: the ⋯ menu shuts once EXPORT is the page — left open it padded the
    // head and dropped ✕ below ⋯. Focus that was on EXPORT moves to ⋯, its door.
    if (developerTools && id === "export" && developerTools.open) {
      const inMenu = developerTools.contains && developerTools.contains(document.activeElement);
      developerTools.open = false;
      if (inMenu && developerTools.firstChild && developerTools.firstChild.focus) developerTools.firstChild.focus();
    }
    if (contentEl) contentEl.setAttribute("role", id === "export" ? "region" : "tabpanel");
    // Scroll the active tab into view only when the strip actually overflows
    // and the button is clipped — a wrap row (desktop) or a fully-visible
    // chip must not pan SCHEDULE off the left edge.
    if (contentEl && activeBtn) contentEl.setAttribute("aria-labelledby", activeBtn.id);
    // An explicit `behavior` beats CSS scroll-behavior, so neither reduced-
    // motion backstop (the OS query, MOTION: REDUCED's html[data-motion])
    // reaches this scroll: ask both here, as js/ui/hud.js motionReduced does.
    if (overflow) revealTab(activeBtn, strip, true);
    // Mark content area so CSS can zero-out padding for split-layout tabs
    if (contentEl) contentEl.classList.toggle("dh-has-split", id === "live" || id === "telemetry");
    const st = state[id];
    const maxAge = MAX_AGE[id] || 60 * MINUTE;
    // #13102: back on a tab whose load is still in flight — repaint its loading
    // view and let that load land; a second loadTab would bump gen and drop it.
    const fl = inflight[id];
    if (fl && fl.gen === gen[id] && Date.now() - fl.at < INFLIGHT_REUSE_MS) {
      paintLoading(id, st);
      setBusy(true);
      return;
    }
    setBusy(painting(st && st.node));   // every branch below paints a settled tab or starts loadTab (busy again)
    if (st && st.status === "failed") {
      clear(contentEl);
      contentEl.appendChild(errorBlock(id, st.error, !!st.node && st.hasData !== false));
      if (st.node) {
        contentEl.appendChild(st.node);
        if (st.hasData !== false) footer(id, st);
      }
      contentEl.scrollTop = 0;
      return;
    }
    // A node may say when it goes stale on its own (Schedule: the NEXT race ends).
    const reuseFor = st && st.lockout ? Math.min(maxAge, LOCKOUT_REUSE_MS) : maxAge;
    if (st && st.node && (Date.now() - st.at) < reuseFor && !(Date.now() >= st.node.nextFlipAt)) {
      // loadTab calls showTab to paint the fresh node; only log reuse on a later visit.
      if (Date.now() - st.at > 1000) Log.info("data", "tab " + id + " cached");
      clear(contentEl);
      if (st.lockout) contentEl.appendChild(lockoutBlock());
      contentEl.appendChild(st.node);
      footer(id, st);
      contentEl.scrollTop = 0;
      return;
    }
    loadTab(id);
  }

  function paintLoading(id, cached) {
    clear(contentEl);
    contentEl.appendChild(spinner());
    if (cached?.node && cached.hasData !== false) {
      contentEl.appendChild(cached.node);
      footer(id, cached);
    }
  }

  // #13930: the panel's done signal for tests and screen readers. Set while the
  // ACTIVE tab's load is in flight; only that load's own generation clears it.
  function setBusy(on) {
    if (contentEl) contentEl.setAttribute("aria-busy", on ? "true" : "false");
  }
  const painting = (node) => !!(node && node.firstPaint && !node.firstPaintDone);

  function loadTab(id, retry) {
    const myGen = (gen[id] = (gen[id] || 0) + 1);
    inflight[id] = { gen: myGen, at: Date.now() };
    if (active === id) setBusy(true);
    lastEmpty = "";
    Log.info("data", "tab " + id + " load");
    const cached = state[id];
    const keepRetry = !!retry && !!cached?.node && cached.hasData !== false;
    if (keepRetry) {
      retry.textContent = I18n.t("hub.refreshing", null, "REFRESHING…");
      retry.setAttribute("aria-disabled", "true");
    } else paintLoading(id, cached);
    const stale = DataTabUtils.staleTracker();   // tracks nothing without F1API (hand-made test stubs)

    function onOk(node) {
      if (inflight[id]?.gen === myGen) delete inflight[id];
      if (gen[id] !== myGen) {
        if (node && typeof node.dispose === "function") node.dispose();
        return;
      }
      // #13999: a node still painting its first batch (LIVE) keeps the panel busy.
      if (active === id) setBusy(painting(node));
      if (painting(node)) node.firstPaint.then(() => { if (active === id && state[id]?.node === node && !inflight[id]) setBusy(false); });
      const previous = state[id] && state[id].node;
      if (previous && previous !== node && typeof previous.dispose === "function") previous.dispose();
      Log.info("data", "tab " + id + " done");
      // A failed refetch that fell back to the API's stored copy: the footnote
      // dates the copy, not this render (`at` still governs node reuse).
      const staleAt = stale.since();
      state[id] = {
        node: node,
        at: Date.now(),
        dataAt: staleAt,
        offlineCopy: staleAt != null,
        // Empty is a successful API answer and gets the normal freshness
        // window. Failed is recorded only in the rejection arm below.
        status: node && node.querySelector && node.querySelector(".dh-empty") ? "empty" : "ready",
        error: null,
        lockout: !!(SESSION_TABS[id] && session.lockedOutWithin(5 * MINUTE)),
        ...(node && node.tabOutcome || {})
      };
      if (openFlag && active === id) {
        const restoreFocus = keepRetry && document.activeElement === retry;
        showTab(id);
        if (restoreFocus) tabButtons[id]?.focus?.({ preventScroll: true });
      }
    }
    function onErr(err) {
      if (inflight[id]?.gen === myGen) delete inflight[id];
      if (gen[id] !== myGen) return;
      if (err && err.cancelled) {
        // F1API.cancelAll() is global: leaving WATCH or a COMPARE drops this tab's
        // request too. Nothing failed, so no error card: load again if the player is
        // here (the tab already shows a spinner), else on the next visit (#15377).
        forgetFailure(id);
        if (openFlag && active === id) loadTab(id);
        return;
      }
      if (active === id) setBusy(false);
      Log.warn("data", "tab " + id + " fail");
      // KEEP the stale node. Dropping it (state[id] = null) leaves a tab that
      // loaded a minute ago and then lost the network with nothing but an
      // error — throwing away the only copy of the data it has. A schedule
      // from an hour ago is still the schedule; the footnote already says how
      // old a view is, and errorBlock says the
      // refresh failed rather than pretending there is nothing to show.
      // A node still LOADING holds only a spinner: no copy to keep (#15377).
      const st = state[id] && state[id].status === "loading" ? null : state[id];
      state[id] = st && st.node
        ? { node: st.node, at: st.at, dataAt: st.dataAt, offlineCopy: st.offlineCopy, hasData: st.hasData, status: "failed", error: err }
        : { node: null, at: 0, status: "failed", error: err };
      if (openFlag && active === id) {
        const restoreFocus = keepRetry && document.activeElement === retry;
        const failure = errorBlock(id, err, !!st?.node && st.hasData !== false);
        clear(contentEl);
        contentEl.appendChild(failure);
        if (st?.node) {
          contentEl.appendChild(st.node);
          if (st.hasData !== false) footer(id, st);
        }
        if (restoreFocus) failure.querySelector(".dh-retry")?.focus?.({ preventScroll: true });
      }
      // Keep the failed state even without a stale node. Switching away and
      // back must not relabel a failed request as an empty successful tab;
      // RETRY is the explicit next attempt.
    }
    // A throw while painting the loaded node routes to the failure arm too:
    // the second `then` argument never sees its own sibling's throw.
    tabDef(id).load().then(function (node) {
      try { onOk(node); } catch (err) { onErr(err); }
    }, onErr);
  }

  function errorBlock(id, err, hasStale) {
    const w = el("div", "dh-error");
    w.setAttribute("role", "status");
    // Three different situations used to share one dead-end sentence. Split them
    // so the player can tell OFFLINE (no network) from UPSTREAM (service busy /
    // HTTP failure while the device thinks it is online). Cached content from
    // this session still paints under the banner when hasStale is true.
    const offline = navigator.onLine === false;
    let reason = offline ? "offline" : "upstream";
    let title = offline ? "OFFLINE" : "SERVICE UNAVAILABLE";
    let msg = offline
      ? "No network on this device. Open Data Hub once while online to keep a copy of schedule and standings for later."
      : "Couldn't reach the F1 data service. It may be busy or blocked — try again in a moment.";
    if (hasStale) {
      title = offline ? "OFFLINE · CACHED" : "REFRESH FAILED · CACHED";
      msg = offline
        ? "You're offline. Showing the last data loaded on this device."
        : "Couldn't refresh from the F1 data service. Showing the last data you loaded.";
      reason = offline ? "offline-cached" : "upstream-cached";
    }
    if (DataTabUtils.liveLockout(err)) {
      title = DataTabUtils.LOCKOUT_TITLE;
      msg = DataTabUtils.LOCKOUT_MSG;
      reason = "live-auth";
    }
    w.dataset.reason = reason;
    const titleEl = el("div", "dh-error-msg", title);
    titleEl.dataset.role = "title";
    w.appendChild(titleEl);
    w.appendChild(el("div", "dh-error-msg", msg));
    if (!hasStale && offline) {
      const hint = el("div", "dh-error-msg",
        "Tip: schedule, standings and results keep an API cache after a successful fetch — retry after you reconnect.");
      hint.dataset.role = "hint";
      w.appendChild(hint);
    }
    const retry = el("button", "dh-retry", "RETRY");
    retry.type = "button";
    retry.addEventListener("click", function () {
      if (retry.getAttribute("aria-disabled") !== "true") loadTab(id, retry);
    });
    w.appendChild(retry);
    if (id === "race") {
      const schedule = el("button", "dh-retry", "BACK TO SCHEDULE");
      schedule.type = "button";
      schedule.addEventListener("click", backToSchedule);
      w.appendChild(schedule);
    }
    return w;
  }

  function footnote(at, offlineCopy) {
    const mins = Math.floor((Date.now() - at) / MINUTE);
    let txt;
    if (mins < 1) txt = "updated just now";
    else if (mins < 60) txt = "updated " + mins + "m ago";
    else txt = "updated " + Math.floor(mins / 60) + "h " + (mins % 60) + "m ago";
    if (offlineCopy || navigator.onLine === false) txt += " · offline copy";
    return el("div", "dh-footnote", txt);
  }

  // THE DATA SOURCE LINE under every tab's data (docs/DECISIONS.md D-032): both
  // feeds are CC BY-NC-SA 4.0, which asks for the credit and the licence wherever
  // their data is shown, and for non-commercial use only.
  const FEEDS = {
    jolpica: { name: "Jolpica F1", href: "https://github.com/jolpica/jolpica-f1" },
    openf1: { name: "OpenF1", href: "https://openf1.org" },
  };
  const TAB_FEED = { schedule: "jolpica", standings: "jolpica", results: "openf1", live: "openf1", telemetry: "openf1", race: "openf1", export: "openf1" };
  function sourceLine(id, used) {   // `used`: the feed a node says it was built from (Schedule before Jolpica has the year)
    const key = used || TAB_FEED[id], feed = FEEDS[key];
    const line = el("div", null);   // styled as `.dh-footnote + [data-feed]` (css/data.css)
    if (!feed) return line;
    line.dataset.feed = key;
    const link = (text, href) => { const a = el("a", null, text); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
    line.appendChild(el("span", null, "Data: "));
    line.appendChild(link(feed.name, feed.href));
    line.appendChild(el("span", null, ", "));
    line.appendChild(link("CC BY-NC-SA 4.0", "https://creativecommons.org/licenses/by-nc-sa/4.0/"));
    line.appendChild(el("span", null, " · unofficial, non-commercial"));
    return line;
  }
  /** The freshness footnote, then the source line: the footer of a tab showing data; none while its pick loads or failed.
   *  #14167 f3: a split tab (Live, Telemetry) keeps them INSIDE its .dh-split, the
   *  node itself, so compact landscape's grid sets them under the right pane rather
   *  than below the whole split, where they cost the rail 78 px. The panes repaint
   *  their own children; the split's direct children are only L, R and this footer. */
  function footer(id, st) {
    const split = st.node?.classList?.contains?.("dh-split") ? st.node : null;
    const host = split || contentEl;
    const shown = st.status !== "loading" && st.status !== "unavailable";
    // Still dated: change the words alone, so a focused source link keeps its focus.
    const old = split && shown && Array.from(split.children).find((n) => n.classList?.contains?.("dh-footnote"));
    if (old) { old.textContent = footnote(st.dataAt || st.at, st.offlineCopy).textContent; return; }
    if (split) Array.from(split.children).forEach(function (n) {   // a revisit's old footer
      if (n.classList?.contains?.("dh-footnote") || n.dataset?.feed) split.removeChild(n);
    });
    if (!shown) return;
    const dated = footnote(st.dataAt || st.at, st.offlineCopy);
    // #15793: EXPORT loads nothing until Gather, so hide its date. Hidden, not dropped: the credit line's styles hang off it.
    if (id === "export") dated.hidden = true;
    host.appendChild(dated);
    host.appendChild(sourceLine(id, st.node && st.node.feed));
  }

  let lastEmpty = "";
  function emptyMsg(text) {
    if (lastEmpty !== active) {
      lastEmpty = active;
      Log.info("data", "tab " + active + " empty");
    }
    return el("div", "dh-empty", text);
  }

  // Implementation: js/data/schedule.js.
  const { loadSchedule } = DataSchedule.create({ el, emptyMsg, close });

  const { loadStandings } = DataStandings.create({ el, emptyMsg, teamChip, findTeam, cssColor });

  // The session picker and its shared `sel` state: js/data/session-select.js.
  const session = DataSessionSelect.create({
    state, gen, isOpen, activeTab: () => active,
    cancelRealRace: () => cancelRealRace()
  });
  const { sel, ensureSession, buildPicker, invalidateOther } = session;

  // A lockout card is a claim about NOW: a tab node built under one is not
  // reused past this, so the next visit asks OpenF1 again.
  const LOCKOUT_REUSE_MS = 2 * MINUTE;
  const SESSION_TABS = { results: 1, live: 1, telemetry: 1, race: 1 };

  // A session tab's own state changed after its load (a pick, a failure, data): repaint it.
  function repaintOutcome(id, node) {
    const st = state[id];
    if (!st || st.node !== node) return;   // detached/closed/replaced picker
    const failed = st.status === "failed";   // the hub's own error block is up: only a full repaint clears it
    if (failed && node.tabOutcome.at === st.at) return;   // the same outcome again: nothing recovered, so the error stays
    Object.assign(st, node.tabOutcome);
    if (!openFlag || active !== id) return;
    // A split tab holds its own footer: swap that alone. Detaching the node on every LIVE
    // refresh would reset its panes' scroll, and showTab retires a lap load (#14590).
    if (!failed && !node.cancelledLoad && node.parentNode === contentEl && node.classList?.contains?.("dh-split")) { footer(id, st); return; }
    // Every pick publishes loading, then ready: the repaint detaches the node, which
    // blurs the picker control and resets the panel scroll. Keep both (#11834 B3).
    const focused = document.activeElement, keep = node.contains && node.contains(focused) ? focused : null;
    const top = contentEl.scrollTop;
    showTab(id);
    if (node.parentNode !== contentEl) return;
    contentEl.scrollTop = top;
    if (keep && keep.isConnected && document.activeElement !== keep) keep.focus({ preventScroll: true });
  }

  // Implementation: js/data/results.js. Built after buildPicker — the RESULTS
  // tab drives the same `sel` selection as LIVE and TELEMETRY, so picking FP2
  // in one leaves all three describing the same session.
  const { loadResults } = DataResults.create({
    el, clear, emptyMsg, spinner, sel, ensureSession, buildPicker,
    invalidateOther, teamChip, fmtDateTime, NO_RESULT_MSG,
    onOutcome: (node) => repaintOutcome("results", node)
  });

  const { loadLive, stopLiveAuto, disarmLiveAuto } = DataLive.create({
    el, clear, emptyMsg, spinner, ensureSession, sel, buildPicker,
    invalidateOther, fmtDateTime, findTeam, cssColor, textColorOn, NO_LIVE_MSG,
    onOutcome: (node) => repaintOutcome("live", node)
  });

  // Implementation: js/data/telemetry.js.
  const { loadTelemetry, closeTelemPopup, stopDownload } = DataTelemetry.create({
    el, clear, emptyMsg, spinner, sel, ensureSession, buildPicker,
    invalidateOther, COMPOUND, findTeam, cssColor, textColorOn, NO_TELEM_MSG,
    loadCircuit: (index) => loadCircuit(index), isOpen,
    onOutcome: (node) => repaintOutcome("telemetry", node),
    gatherStartLines: (...args) => gatherStartLines(...args)   // DataExport is created below
  });
  // Implementation: js/data/real-race-tab.js — the WATCH & DRIVE tab: one real Grand
  // Prix's timing as a script, and every real driver's seat as a JUMP IN.
  function backToSchedule() {
    doorTab = "schedule";
    showTab("schedule");
    tabButtons.schedule?.focus?.({ preventScroll: true });
  }

  const { loadRealRace, cancel: cancelRealRace } = DataRealRace.create({
    el, clear, emptyMsg, spinner, sel, ensureSession, buildPicker,
    invalidateOther, teamChip, fmtDateTime, findTeam, close, isOpen, backToSchedule,
    onOutcome: (node) => repaintOutcome("race", node)
  });
  // Implementation: js/data/export.js.
  const { loadExport, gatherStartLines } = DataExport.create({ el, clear, isOpen });
  return { init, open, close, isOpen, compoundChipLabel };
})();
Object.freeze(DataHub);
