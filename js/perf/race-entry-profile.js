/* Apex 26 — RaceEntryProfile: the race-entry stopwatch OUTSIDE the track build.
 *
 * PERF-OPTIONS-2026-09-16.md measured ~2193 ms contiguous / ~4856 ms total
 * main-thread block at race entry on GLX, of which the track build is only
 * ~23 %. `__apex.raceProfile()` used to cover only startRaceBody's sequential
 * legs (almost all loadTrack). This module keeps those legs AND adds:
 *   - named marks around handoff / warm / first present / car assets / debris
 *   - an optional PerformanceObserver longtask ring for the same window
 * so a real-device probe can attribute the other three quarters instead of
 * guessing. Soft-blit CI numbers are not this freeze — label them separately.
 *
 * Global: RaceEntryProfile. No game.js façade required for the full snapshot;
 * G.raceProfile stays the legs-only compatibility view. */
const RaceEntryProfile = (() => {
  "use strict";

  const MAX_TASKS = 64;
  const MAX_MARKS = 128;

  let legs = [];
  let marks = [];
  let longTasks = [];
  let blockMs = 0, maxBlockMs = 0;
  let lapT0 = 0;
  let winT0 = 0, winT1 = 0;
  let observer = null;
  let supported = false;
  let armed = false;
  let sawWarming = false;
  let sawReady = false;
  let endAfterReady = 0;
  let generation = 0, presentationEnabled = true;
  // True after beginUi until continueWindow/begin consumes it — keeps cover marks
  // for one tap→startRace handoff without suppressing a superseding startRace begin().
  let uiPending = false;
  let entryKind = "";
  let introBudgetT0 = 0;
  let introBudgetMs = 0;
  let introBudgetArmed = false;
  let progressSink = null;
  /** Every mark and warm record, armed or not: game.js prepStall reads it as preparation progress (#7706 F3). */
  let progressN = 0;
  /** True from beginUi until startRace commits — keeps the window armed through flyby/handoff. */
  let menuEntrySession = false;
  /** RACE!'s own warm (compileVerdict): noted unarmed by an intro that runs before its window opens, adopted by the next begin(). */
  let pendingFallback = null, winFallback = null;
  /** #13708: post jobs the newest warm dropped at its deadline, sticky like the fallback. */
  let pendingPostDrop = 0, winPostDrop = 0;
  /** Where each gfx.warm ran (menu / loading / race) — filled by TLX (#3279). */
  const warmHistory = [];
  const MAX_WARMS = 8;
  const INTRO_BUDGET_SOFT_MS = 45000;
  const INTRO_BUDGET_HW_MS = 120000;
  const STAGE_LABELS = {
    awaitIntroWarm: "Shaders",
    ensureScenery: "Scenery",
    loadTrackStepped: "Track",
    prepareMenuCarAssets: "Cars",
    introPlan: "Flyby plan",
    introWarmPrograms: "Programs",
    lampBake: "Lighting",
    introPrepare: "Prepare",
    introBuild: "Build",
    introWarm: "Warm intro",
    introGarage: "Garage intro",
    flyby: "Flyby",
    studioDone: "Garage",
    studioOpen: "Garage open",
    warmCarAssets: "Car warm",
    debrisPrime: "Debris",
    mirrorPrepare: "Mirror",
    programWarm: "Shader warm",   // nested in mirrorPrepare: its wait on the entry's gfx.warm() (mirror-pass.js)
    gridCountdown: "Grid",
  };

  function now() {
    try { return performance.now(); } catch (_) { return Date.now(); }
  }

  function pushMark(n) {
    if (marks.length >= MAX_MARKS) return;
    marks.push({ n, t: +(now() - winT0).toFixed(2) });
  }

  // `ms` is the whole task, `overlapMs` its part in the window, which blockMs sums (hunt 2026-11-24 #6: the clip
  // to winT0 read maxBlockMs 147-237 ms vs 246-306 ms observed).
  function recordLongTasks(entries) {
    if (!armed) return;
    for (const e of entries) {
      const overlap = e.startTime + e.duration - Math.max(winT0, e.startTime);
      if (overlap <= 0) continue;   // ended before the window (a buffered entry)
      appendTask(e.startTime, e.duration, e.name || "unknown", overlap);
    }
  }

  function armObserver() {
    supported = false;
    if (typeof PerformanceObserver !== "function") return;
    try {
      const types = PerformanceObserver.supportedEntryTypes;
      if (types && types.indexOf && types.indexOf("longtask") < 0) return;
      const mine = generation;
      observer = new PerformanceObserver((list) => { if (mine === generation) recordLongTasks(list.getEntries()); });
      observer.observe({ type: "longtask", buffered: true });
      supported = true;
    } catch (_) {
      observer = null;
      supported = false;
    }
  }

  function disarmObserver() {
    if (!observer) return;
    try { observer.disconnect(); } catch (_) { /* already gone */ }
    observer = null;
  }

  function softwareRaster() {
    try { return typeof PerfGov !== "undefined" && PerfGov.softwareRaster(); }
    catch (_) { return false; }
  }

  function armIntroBudget(tag) {
    if (tag) entryKind = String(tag);
    introBudgetArmed = true;
    introBudgetT0 = now();
    introBudgetMs = softwareRaster() ? INTRO_BUDGET_SOFT_MS : INTRO_BUDGET_HW_MS;
  }

  function introBudgetLeft() {
    if (!introBudgetArmed) return INTRO_BUDGET_HW_MS;
    return Math.max(0, introBudgetMs - (now() - introBudgetT0));
  }

  function setProgressSink(fn) {
    progressSink = typeof fn === "function" ? fn : null;
  }

  function stagesFromSnapshot(snap) {
    const rows = [];
    for (const leg of snap.legs || []) {
      if (!leg || !(leg.ms >= 0)) continue;
      rows.push({ n: leg.n, ms: +leg.ms, kind: "leg" });
    }
    const marks = snap.marks || [];
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i];
      if (!m || !/:start$/.test(m.n)) continue;
      const base = m.n.slice(0, -6);
      const e = marks.slice(i + 1).find((x) => x && x.n === base + ":end");
      rows.push({
        n: base,
        ms: e ? +((e.t - m.t)).toFixed(2) : null,
        kind: "span",
        open: !e,
        t0: m.t, t1: e ? e.t : null,
      });
    }
    // THE GARAGE SPLIT (hunt rows #4/#5, 2026-11-25): studioDone holds the wait for the garage's first frame (cover,
    // soft present, first-frame compile) AND the drive-out's playback. The studioShown mark divides it into
    // studioWait (loading) and driveOut (the cinematic), both nested in studioDone.
    for (const r of rows.slice()) {
      if (r.n !== "studioDone" || r.t1 == null) continue;
      const shown = marks.find((x) => x && x.n === "studioShown" && x.t >= r.t0 && x.t <= r.t1);
      if (!shown) continue;
      rows.push({ n: "studioWait", ms: +(shown.t - r.t0).toFixed(2), kind: "span", open: false, t0: r.t0, t1: shown.t });
      rows.push({ n: "driveOut", ms: +(r.t1 - shown.t).toFixed(2), kind: "span", open: false, t0: shown.t, t1: r.t1 });
    }
    // A span's selfMs excludes wall time covered by closed spans inside it (#3674).
    // Sorted starts let one sweep subtract their union, including overlapping siblings.
    // Siblings' own selfMs can still overlap and should not be summed as elapsed time.
    const spans = rows.filter((r) => r.kind === "span" && r.t1 != null).sort((a, b) => a.t0 - b.t0 || b.t1 - a.t1);
    for (const [i, p] of spans.entries()) {
      let self = p.ms, end = p.t0;
      for (let j = i + 1; j < spans.length && spans[j].t0 < p.t1; j++) {
        const c = spans[j];
        if (c.t1 > p.t1 || c.t1 <= end) continue;
        self -= c.t1 - Math.max(c.t0, end);
        end = c.t1;
      }
      p.selfMs = +Math.max(0, self).toFixed(2);
    }
    for (const r of rows) { delete r.t0; delete r.t1; }
    return rows;
  }

  // COMPILE BELONGS TO P2, NEVER P3 (#6609 step 9, #7918 m5). RACE! may WAIT on the menu's warm; starting one
  // is the fallback (noteFallback): "unbuilt" (introBuild: no menu world), "unwarmed" (introWarm: built, never
  // warmed) or "race" (startRaceBody's warm:request). Most routes run their intro BEFORE the window opens
  // (runSession's begin), so the note is sticky, not a mark. raceWarms counts the warms TLX ran inside the
  // window (noteWarm's where loading|race); waitMs sums the Shaders spans. held: P2 owned every compile.
  function noteFallback(reason) {
    if (armed) { winFallback = winFallback || reason; pushMark("warm:fallback:" + reason); }
    else pendingFallback = pendingFallback || reason;
  }
  function compileVerdict(snap) {
    const marks = (snap && snap.marks) || [], names = marks.map((m) => m && m.n);
    const fallback = (snap && snap.fallback) || null;
    const raceWarms = names.filter((n) => n === "warm:where:loading" || n === "warm:where:race").length;
    const waitMs = stagesFromSnapshot({ marks }).filter((r) => r.n === "awaitIntroWarm" && r.ms != null).reduce((a, r) => a + r.ms, 0);
    return { fallback, raceWarms, waitMs: +waitMs.toFixed(2), postDropped: (snap && snap.postDropped) | 0, held: !fallback && raceWarms === 0 };
  }

  function stageTable(snap) {
    const s = snap || snapshot();
    const stages = stagesFromSnapshot(s);
    const totalMs = s.windowMs || 0;
    return {
      entry: entryKind,
      software: softwareRaster(),
      budgetMs: introBudgetMs,
      budgetLeftMs: introBudgetT0 ? +introBudgetLeft().toFixed(2) : null,
      windowMs: totalMs,
      stages,
      blockMs: s.blockMs,
      maxBlockMs: s.maxBlockMs,
      compile: compileVerdict(s),
    };
  }

  function diffStages(raceSnap, practiceSnap) {
    const a = stagesFromSnapshot(raceSnap || snapshot());
    const b = stagesFromSnapshot(practiceSnap || { legs: [], marks: [] });
    const names = new Set([...a.map((r) => r.n), ...b.map((r) => r.n)]);
    const rows = [];
    for (const n of names) {
      const ra = a.find((r) => r.n === n);
      const pb = b.find((r) => r.n === n);
      const raceMs = ra && ra.ms != null ? ra.ms : null;
      const practiceMs = pb && pb.ms != null ? pb.ms : null;
      rows.push({
        n,
        raceMs,
        practiceMs,
        deltaMs: raceMs != null && practiceMs != null ? +(raceMs - practiceMs).toFixed(2) : null,
      });
    }
    rows.sort((x, y) => Math.abs(y.deltaMs || 0) - Math.abs(x.deltaMs || 0));
    return { entryRace: raceSnap && raceSnap.entry, entryPractice: practiceSnap && practiceSnap.entry, rows };
  }

  function begin(tag) {
    disarmObserver();
    generation++; presentationEnabled = true;
    uiPending = false;
    legs = [];
    marks = [];
    longTasks = [];
    blockMs = maxBlockMs = 0;
    sawWarming = false;
    sawReady = false;
    endAfterReady = 0;
    winT0 = now(); winT1 = winT0;
    lapT0 = winT0;
    winFallback = pendingFallback; pendingFallback = null;
    winPostDrop = pendingPostDrop; pendingPostDrop = 0;
    armed = true;
    armIntroBudget(tag);
    armObserver();
    if (tag) pushMark("begin:" + tag);
  }

  /** Arm on the UI Start Race tap so cover→paint marks survive until startRace.
   *  startRace's runSession uses continueWindow once while this handoff is live
   *  (armed && menuEntrySession). A later startRace after end() must call
   *  begin() — an old entry: mark alone must not re-arm without resetting
   *  sawReady / endAfterReady (that left armed() true forever). */
  function beginUi(tag) {
    if (armed) { mark("ui:tap"); return; }
    pendingFallback = null;   // this tap's intro runs armed: a note an abandoned intro left is not its
    menuEntrySession = true;
    begin(tag || "uiStart");
    uiPending = true;
    mark("entry:" + (entryKind || tag || "ui"));
  }

  function continueWindow(tag) {
    // Resume only while this UI handoff is still live. Marks survive end(), so
    // testing for an entry: mark after a finished window would re-arm without
    // begin() and leave sawReady stuck (notePresent never arms endAfterReady).
    if (armed && (uiPending || menuEntrySession)) {
      uiPending = false;
      // The body's legs start HERE: without this, its first lap ("scenery")
      // absorbed the garage-out, flyby and intro build since beginUi.
      lapT0 = now();
      if (tag) pushMark("begin:" + tag);
      presentationEnabled = false;
      return;
    }
    begin(tag);
  }

  function clearMenuEntrySession() {
    menuEntrySession = false;
  }

  /** An intro cancelled or failed before startRace took the window: close it (fresh winT0 on retry, #10519). */
  function abandonUi() {
    if (!armed || !uiPending) return;
    uiPending = false;
    clearMenuEntrySession();
    end();
  }

  // game.js hands in live getters (bindGame): its G and loadingScreen are function-scoped consts inside its IIFE,
  // which a `typeof G` / `typeof loadingScreen` read from this script never sees (#5965).
  let _game = { state: () => null, loadPhase: () => null };
  function bindGame(hooks) {
    _game = { state: hooks && hooks.state || (() => null), loadPhase: hooks && hooks.loadPhase || (() => null) };
  }
  function gameState() {
    try { return _game.state(); } catch (_) { return null; }   // mid-boot
  }

  /** The entry window, the countdown and the loading phases: the software-GL readback defer's cover
   *  (PerfGov.softwareGlUiReadbackDefer). Not the live-race intro leg below: a capture in the first 45 s of a
   *  software-GL race must read real pixels (camera / hud-mirror specs read #game-soft there). */
  function readbackCover() {
    if (armed) return true;
    if (gameState() === "count") return true;
    let ph = null;
    try { ph = _game.loadPhase(); } catch (_) { /* loading screen mid-build */ }
    if (ph === "handoff" || ph === "busy" || ph === "build" || ph === "garage" || ph === "prep") return true;
    return false;
  }

  /** True while race-entry handoff should use the stall watchdog's relaxed cover (#3510). */
  function stallHandoffCover() {
    return readbackCover() || (softwareRaster() && gameState() === "race" && introBudgetLeft() > 0);
  }

  /** Yield so #loading can paint before ensure* / intro sync work.
   *  https://developer.chrome.com/blog/use-scheduler-yield — Safari: rAF+timeout. */
  function afterPaint() {
    mark("ui:cover");
    const done = () => { mark("ui:painted"); };
    if (typeof scheduler !== "undefined" && scheduler.yield) {
      return scheduler.yield().then(done, done);
    }
    if (typeof requestAnimationFrame === "function") {
      return new Promise((r) => {
        requestAnimationFrame(() => { setTimeout(r, 0); });
      }).then(done, done);
    }
    return Promise.resolve().then(done);
  }

  function end() {
    if (!armed) return;
    winT1 = now();
    pushMark("end");
    if (observer && observer.takeRecords) recordLongTasks(observer.takeRecords());
    armed = false;
    disarmObserver();
  }

  function lap(n) {
    const t = now();
    legs.push({ n, ms: +(t - lapT0).toFixed(2) });
    lapT0 = t;
  }

  function mark(n) {
    progressN++;
    if (!armed) return;
    pushMark(n);
    if (!progressSink) return;
    if (/:end$/.test(n)) {
      const base = n.slice(0, -4);
      try { progressSink(STAGE_LABELS[base] || base); } catch (_) { /* UI only */ }
      return;
    }
    if (softwareRaster() && /:start$/.test(n)) {
      const base = n.slice(0, -6);
      try { progressSink(STAGE_LABELS[base] || base); } catch (_) { /* UI only */ }
    }
  }

  /** First warming present and first ready present only — not every frame. */
  function notePresent(warming) {
    if (!armed) return;
    if (warming) {
      if (!sawWarming) { sawWarming = true; pushMark("present:warming"); }
      return;
    }
    if (!sawReady) {
      sawReady = true;
      pushMark("present:ready");
      endAfterReady = 2;   // keep the observer for a couple of frames past ready
    }
  }

  /** Call once per rendered frame while a race-entry window is armed. */
  function tickFrame() {
    if (menuEntrySession || !armed || !sawReady) return;
    if (endAfterReady > 0 && --endAfterReady === 0) end();
  }

  /** TLX warm request (or skipped/noop) — one call site in startRaceBody. */
  function requestWarm(gfx, alreadyWarmed) {
    // Bare gfx.warm() — flyby-intro pins this call shape. TLX _resolveWarmWhere
    // tags loading (menuEntrySession) vs race (armed) vs menu (idle) itself.
    if (gfx && gfx.warm && !alreadyWarmed) { mark("warm:request"); noteFallback("race"); gfx.warm(); }
    else mark(alreadyWarmed ? "warm:skipped-menu" : "warm:noop");
  }

  /** TLX records each warm's where + stage ms (menu / loading / race). */
  function noteWarm(rec) {
    if (!rec || typeof rec !== "object") return;
    progressN++;
    if (warmHistory.length >= MAX_WARMS) warmHistory.shift();
    warmHistory.push(rec);
    if (armed && rec.where) pushMark("warm:where:" + rec.where);
    const pj = rec.postJobs, d = pj && pj.deadlineJob != null ? Math.max(0, pj.total - pj.completed) : 0;
    if (!pj) return;   // the newest warm that ran its post stage decides (finishWarm counts the late builds)
    if (!armed) pendingPostDrop = d;
    else if ((winPostDrop = d)) pushMark("warm:post-deadline");
  }

  function raiseHandoff(screen) {
    presentationEnabled = true;
    mark("handoff:raise");
    screen.handoff();
  }

  function span(name, fn) {
    mark(name + ":start");
    try { return fn(); }
    finally { mark(name + ":end"); }
  }

  async function spanAsync(name, fn) {
    const mine = generation;
    mark(name + ":start");
    try { return await fn(); }
    finally { if (mine === generation) mark(name + ":end"); }
  }

  /** Lower the handoff card on the first painted present; tick the window.
   *  Context-loss fail-fast: a lost device never presents, so treat ctxLost as
   *  !warming and drop the handoff — otherwise HUD surveys wait forever. */
  function afterPresent(screen, gfx, preparing = false) {
    const handoff = screen.phase() === "handoff", watching = armed && presentationEnabled;
    if (handoff || watching) {
      let lost = false;
      try { const s = gfx && gfx.backendState && gfx.backendState(); lost = !!(s && s.ctxLost); } catch (_) { lost = false; }
      const warming = !lost && (preparing || !!(gfx.warming && gfx.warming()));
      if (watching) notePresent(warming);
      if (handoff && !warming) { mark(lost ? "handoff:lower-lost" : "handoff:lower"); screen.stop(); }
    }
    tickFrame();
  }

  /** Latch identity and profiler ownership survive duplicate/superseded starts. */
  function runSession(sessionEntry, key, scenery, body, stillWanted, onFail) {
    let owner = 0;
    const owns = () => owner !== 0 && owner === generation;
    const request = sessionEntry.begin("race", key, async () => {
      // Keep ui:cover / ui:painted from the Start Race tap when present.
      continueWindow("startRace"); owner = generation; presentationEnabled = false;
      mark("ensureScenery:start");
      try { return await scenery(); }
      finally { if (owns()) mark("ensureScenery:end"); }
    }, body, stillWanted, (e) => {
      if (owns()) end();
      onFail(e);
    });
    request.outcome.then((result) => {
      if (!owns()) return;
      if (result.kind !== "committed" || !sessionEntry.owns(result)) { clearMenuEntrySession(); end(); }
      else { mark("session:committed"); clearMenuEntrySession(); presentationEnabled = true; }
    }, () => { if (owns()) { clearMenuEntrySession(); end(); } });
    return request;
  }

  function appendTask(start, ms, name, inside = ms) {
    blockMs += inside;
    maxBlockMs = Math.max(maxBlockMs, ms);
    if (longTasks.length < MAX_TASKS) {
      longTasks.push({ start: +start.toFixed(2), ms: +ms.toFixed(2), overlapMs: +inside.toFixed(2), name });
    }
  }

  function snapshot() {
    return {
      entry: entryKind,
      winT0,
      legs: legs.slice(),
      marks: marks.slice(),
      longTasks: longTasks.slice(),
      blockMs: +blockMs.toFixed(2),
      maxBlockMs: +maxBlockMs.toFixed(2),
      supported,
      armed,
      windowMs: armed || marks.length ? +((armed ? now() : winT1) - winT0).toFixed(2) : 0,
      budgetMs: introBudgetMs,
      budgetLeftMs: introBudgetT0 ? +introBudgetLeft().toFixed(2) : null,
      warmHistory: warmHistory.slice(),
      fallback: winFallback,
      postDropped: winPostDrop,
    };
  }

  return {
    begin, beginUi, continueWindow, afterPaint, end, lap, mark, notePresent, tickFrame,
    requestWarm, noteWarm, raiseHandoff, span, spanAsync, afterPresent, runSession, clearMenuEntrySession, abandonUi,
    snapshot, stageTable, diffStages, stagesFromSnapshot, compileVerdict, noteFallback,
    introBudgetLeft, setProgressSink, stallHandoffCover, readbackCover, bindGame,
    legs: () => legs.slice(),
    warmHistory: () => warmHistory.slice(),
    menuEntrySession: () => menuEntrySession,
    progressN: () => progressN,
    armed: () => armed,
    supported: () => supported,
    // Test / probe seam: inject synthetic longtasks without a real observer.
    _injectTask(ms, start, name) {
      appendTask(start != null ? start : now(), +ms, name || "synthetic");
    },
  };
})();
Object.freeze(RaceEntryProfile);
