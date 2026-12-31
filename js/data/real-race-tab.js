/* Apex 26 — DATA HUB WATCH & DRIVE tab. DataRealRace.create paints the lap board, the seat pick and JUMP IN / WATCH. Script and cache APIs live on DataRealRaceScript and DataRealRaceFetch. */
const DataRealRace = (function () {
  "use strict";

  const {
    build, trackIdFor, todFor, weatherFor, rainByLap, cautionsFor,
    gridFor, lapBoard, raceBook,
    fmtLap, fmtGap, pitDuel, weatherLabel, traceDetails, SCRIPT_V
  } = DataRealRaceScript;
  const {
    fetchRaw, forgetRaw, cached, provisional, remember, fetchTraces, packTrace, traceGet, tracePut,
    traceFits, TRACE_V, TRACE_MAX, CACHE_KEY, CACHE_MAX
  } = DataRealRaceFetch;

  const DATA_CREDIT = "Timing data: OpenF1 (CC BY-NC-SA 4.0) · pace, stops, flags and the grid are the real ones; the racing is yours.";
  const NO_TRACK_MSG = "This circuit is not in Apex 26 yet — pick another Grand Prix.";
  const NO_RACE_MSG = "No race timing published for this weekend yet.";
  const FETCH_FAIL_MSG = "Race timing could not load. Retry this session or choose another completed Grand Prix.";
  const PICK_FAIL_MSG = "Couldn't load race timing. Check your connection and retry.";
  const INCOMPLETE_MSG = "Timing is still coming in for this race — it plays as far as the data goes.";
  const NO_SEAT_MSG = "no seat in this roster";
  const DISTANCES = [1, 0.5, 0.2, 0.1];   // FULL, half, a fifth, a tenth of the real distance

  function create(deps) {
    const { el, clear, emptyMsg, spinner, sel, ensureSession, buildPicker, invalidateOther, teamChip, fmtDateTime, findTeam, close, isOpen, backToSchedule, onOutcome } = deps;
    let bodyGen = 0, treeGen = 0;
    let report = (_status, _dataAt = null, _offlineCopy = false) => {};   // the painted tree's state, told to the hub
    let choicesFrom = [null, false];   // the RACE / SPRINT choices' [date, offline copy]: Back redraws them later
    let distance = 1;   // the fraction of the real distance the player races (DISTANCES)
    let startLap = 1;   // the REAL lap the player drops into (1 = the grid)
    let lapSession = null;   // the race startLap belongs to
    let watchCamera = "auto";   // WATCH has its own shots (AUTO: the TV director, js/race/broadcast.js); driving preferences stay intact
    let seatCode = null;   // the DRIVE AS pick, a driver code (null: the first seated driver)
    let traces = null;     // the real positions for the painted script, once loaded
    let loading = null;    // {done, total} while the positions load
    let refreshing = null;
    let bodyFetch = 0;
    let requestGen = 0, replayUi = null, traceError = "", partialTraces = null, traceWork = Promise.resolve();
    let driveAction = null;
    let optionsOpen = false, shapeWatch = null;   // MORE OPTIONS: its state outlives a repaint; one observer per painted card
    let queuedGo = null;   // latest playback request for this session, kept through a failed download
    // A download OR the script-body fetch leaves queued OpenF1 requests in the
    // transport's FIFO that every other tab would wait behind (15 s timeouts and
    // 10–60 s 429 backoffs); drop them (showTab cancels this tab BEFORE it starts
    // the next tab's load). Idle cancel must not abort another tab's work.
    function cancel() { abandon({ keepTraces: true }); }
    // The one abandon-download reset (cancel, a picker change, a refreshed
    // script): drop queued requests, bump both generations, clear the download
    // state. A complete recording survives unless the caller replaces the script.
    function abandon({ keepTraces }) {
      if (loading || bodyFetch) F1API.cancelAll();
      bodyFetch = 0;
      refreshing = null;
      ++bodyGen; ++requestGen;
      if (shapeWatch) { shapeWatch.disconnect(); shapeWatch = null; }
      loading = queuedGo = replayUi = driveAction = null;
      traceError = "";
      if (!keepTraces) traces = null;
      releaseIncomplete();
    }
    function releaseIncomplete() { partialTraces = null; if (traces && !traces.complete) traces = null; }
    function beginBodyFetch(generation) {
      bodyFetch++;
      return () => { if (generation === bodyGen) bodyFetch--; };
    }

    function tracks() { return typeof Tracks !== "undefined" && Tracks.LIST ? Tracks.LIST : []; }

    /** The script for a session: the cache, else nine OpenF1 requests. */
    function scriptFor(sessionKey, fresh, current) {
      const hit = !fresh && cached(sessionKey);
      if (hit) return Promise.resolve(Object.assign({}, hit, { provenance: "cached" }));
      const stale = !fresh && provisional(sessionKey);   // past its 30 min: refetch the stewards' bodies (#6603)
      return fetchRaw(sessionKey, !!fresh, {
        revalidate: !!stale, trackRequests: (drained) => drained.then(beginBodyFetch(bodyGen)),
      }).then((raw) => {
        if (current && !current()) throw new Error("cancelled");
        const script = build(raw, findTeam, tracks());
        // Forget an incomplete race BEFORE the no-drivers throw: an empty pre-race
        // /drivers body cached for seven days kept the weekend's race unplayable (#5063).
        if (script.complete) remember(script); else if (!fresh) forgetRaw(sessionKey);
        if (!script.drivers.length) throw new Error(NO_RACE_MSG);
        return Object.assign({}, script, { provenance: "fetched" });
      }, (error) => {
        if (stale && !(current && !current())) return Object.assign({}, stale, { provenance: "cached" });   // offline: the provisional script beats no race
        throw error;
      });
    }

    function isRace(meta) {
      return meta && meta.sessionKey != null && /^(race|sprint)$/i.test(String(meta.name || "")) && /race/i.test(String(meta.type || ""));
    }
    function raceName(name) { return /^sprint$/i.test(name) ? "Sprint" : "Race"; }

    function loadRealRace() {
      cancel();
      const tree = ++treeGen, generation = bodyGen;
      return ensureSession(false).then(() => {
        const wrap = el("div");
        if (generation !== bodyGen) return wrap;
        // The hub reads tabOutcome (footnote, aria-busy); later changes reach it through onOutcome (#14533).
        let painted;
        wrap.firstPaint = new Promise((resolve) => { painted = resolve; });
        report = (status, dataAt = null, offlineCopy = dataAt != null) => {
          wrap.tabOutcome = { status, error: null, at: Date.now(), dataAt, offlineCopy, hasData: status === "ready" };
          if (status !== "loading") { wrap.firstPaintDone = true; painted(); }
          if (onOutcome) onOutcome(wrap);
        };
        // The picker's session list is loading or failed: neither says the weekend has no race (#14473).
        const showPickerState = (status, node) => {
          if (tree !== treeGen) return;   // a tab already left: its late failure must not abandon the new one
          abandon({ keepTraces: true });
          clear(body);
          body.appendChild(node);
          report(status);
        };
        wrap.appendChild(buildPicker((meta) => { renderBody(meta, body); if (invalidateOther) invalidateOther("race"); }, null,
          () => showPickerState("unavailable", emptyMsg(PICK_FAIL_MSG)),
          (changed) => {
            if (changed && invalidateOther) invalidateOther("race");
            if (sel.sessionKey === null) showPickerState("loading", spinner());
          }));
        const body = el("div");
        wrap.appendChild(body);
        // No session yet: the picker is still loading its first lists, and answers through onPick or onFail.
        if (sel.sessionKey === null) showPickerState("loading", spinner()); else renderBody(sel.meta, body);
        return wrap;
      });
    }

    function renderBody(meta, body, preview = null, choices = null, returnToKey = null) {
      // A picker change abandons the old session's download: drop its queued
      // OpenF1 requests, or the new session's bodies wait behind them (#7315).
      abandon({ keepTraces: true });
      let myGen = bodyGen;
      const current = () => myGen === bodyGen;
      // A finished REFRESH retires the old downloads, not this view: Back stays live (#14590).
      const keepView = () => { myGen = bodyGen; };
      const stale = DataTabUtils.staleTracker();
      clear(body);
      if (!meta || meta.sessionKey == null) { body.appendChild(emptyMsg(NO_RACE_MSG)); report("empty"); return; }
      const race = preview || (isRace(meta) ? meta : null);
      const pickedName = meta.name || meta.type || "selected session";
      if (preview) {
        // Keep this outside the script slot so distance changes, a timing refresh,
        // or a failed download cannot remove the way back to the original pick.
        const context = el("div", "dh-lr-meta", "Viewing " + raceName(preview.name) + " · selected session: " + pickedName);
        const back = el("button", "dh-pill", "Back to " + pickedName); back.type = "button";
        back.addEventListener("click", () => { if (current()) renderBody(meta, body, null, choices, preview.sessionKey); });
        body.appendChild(context);
        body.appendChild(back);
        back.focus?.({ preventScroll: true });
      }
      const slot = el("div");
      body.appendChild(slot);
      const noTiming = race && raceName(race.name) === "Sprint" ? "No Sprint timing published for this weekend yet." : NO_RACE_MSG;
      const showChoices = (sessions) => {
        clear(slot);
        if (!sessions.length) { slot.appendChild(emptyMsg(NO_RACE_MSG)); report("empty", stale.since()); return; }
        slot.appendChild(el("p", "dh-lr-meta", "Selected session: " + pickedName + ". Watch & Drive is available for Race and Sprint sessions."));
        const row = el("div", "dh-rounds");
        slot.appendChild(row);
        sessions.forEach((session) => {
          const open = el("button", "dh-pill", "Open " + raceName(session.name));
          open.type = "button";
          open.addEventListener("click", () => { if (current()) renderBody(meta, body, session, sessions); });
          row.appendChild(open);
          if (session.sessionKey === returnToKey) open.focus?.({ preventScroll: true });
        });
        report("ready", ...choicesFrom);
      };
      if (!race && choices) { showChoices(choices); return; }
      slot.appendChild(spinner());
      report("loading");
      const doneFetch = beginBodyFetch(myGen);
      const mk = meta.meetingKey != null ? meta.meetingKey : sel.meetingKey;
      const work = race ? scriptFor(race.sessionKey, false, current) : mk != null ? F1API.sessionsForMeeting(mk) : Promise.resolve([]);
      work.then((data) => {
        if (!current()) return;
        if (!race) { const at = stale.since(); choicesFrom = [at || Date.now(), at != null]; showChoices(data.filter(isRace)); return; }
        clear(slot);
        if (!data.laps || !data.drivers.length) { slot.appendChild(emptyMsg(noTiming)); report("empty", stale.since()); return; }
        paint(data, slot, keepView);
        report("ready", stale.since());
      }).then(null, (e) => {
        if (!current()) return;
        clear(slot);
        // No timing yet is an answer, not a failure: no RETRY to spend ~11 requests on (#5063).
        if (e && e.message === NO_RACE_MSG) { slot.appendChild(emptyMsg(noTiming)); report("empty", stale.since()); return; }
        Log.warn("data", "real race script failed: " + (e && e.message ? e.message : e));
        const failure = emptyMsg(FETCH_FAIL_MSG);
        failure.setAttribute("role", "status");
        const retry = el("button", "dh-retry", "RETRY"); retry.type = "button";
        retry.addEventListener("click", () => { if (current()) renderBody(meta, body, preview, choices); });
        slot.append(failure, retry);
        if (backToSchedule) {
          const schedule = el("button", "dh-retry", "BACK TO SCHEDULE"); schedule.type = "button";
          schedule.addEventListener("click", backToSchedule);
          slot.appendChild(schedule);
        }
        report("unavailable");
      }).then(doneFetch, doneFetch);
    }

    function simLaps(script) { return Math.max(1, Math.round(script.laps * distance)); }

    /** DRIVE AS: the seat every JUMP IN uses — the drivers with a roster seat, in grid order. */
    function seatPicker(script, seats, selectSeat) {
      const field = el("label", "dh-pick-field");
      field.appendChild(el("span", "dh-pick-label", "DRIVER"));
      const pick = el("select", "dh-pick-select");
      pick.setAttribute("aria-label", "DRIVER");
      const seated = script.drivers.filter((d) => !seats || seats.has(d.num));
      if (!seated.some((d) => d.code === seatCode)) seatCode = seated.length ? seated[0].code : null;
      seated.forEach((d) => {
        const op = el("option", null, (d.grid != null ? "GRID P" + d.grid + " · " : "") + d.code + " · " + d.name);
        op.value = d.code;
        if (d.code === seatCode) op.selected = true;
        pick.appendChild(op);
      });
      pick.addEventListener("change", () => selectSeat(pick.value));
      field.appendChild(pick);
      return field;
    }

    function watchCameraPicker() {
      const field = el("label", "dh-pick-field");
      field.appendChild(el("span", "dh-pick-label", "WATCH CAMERA"));
      const pick = el("select", "dh-pick-select");
      pick.setAttribute("aria-label", "WATCH CAMERA");
      for (const [value, label] of [["auto", "AUTO · TV DIRECTOR"], ["side", "TV TRACKSIDE"], ["heli", "AERIAL"], ["tcam", "T-CAM"], ["chase", "CHASE"]]) {
        const op = el("option", null, label); op.value = value; op.selected = value === watchCamera; pick.appendChild(op);
      }
      pick.addEventListener("change", () => { watchCamera = pick.value; });
      field.appendChild(pick); return field;
    }

    /** REAL POSITIONS: load the field's real x/y (OpenF1 /location) once, then WATCH the
     *  whole race or its HIGHLIGHTS with the camera on the DRIVE AS pick — every car
     *  where it really was. Until they load, the WATCH buttons load them first. */
    function replayRow(script, slot) {
      const row = el("div", "dh-rounds");
      row.dataset.hubPart = "replay";
      const have = traceFits(traces, script);
      const canReplay = !!script.t0 && typeof RealRace !== "undefined" && !!RealRace.replay;
      if (!canReplay) { row.appendChild(el("span", "dh-lr-meta", "Real positions need a script with timestamps — reopen the tab to refetch it.")); return row; }
      const state = el("span", "dh-lr-meta"); state.setAttribute("role", "status");
      row.appendChild(state);
      const coverage = el("details", "dh-lr-meta");
      coverage.appendChild(el("summary", null, "Downloaded feed coverage"));
      const coverageBody = el("div"); coverage.appendChild(coverageBody); row.appendChild(coverage);
      // A race loaded on an earlier visit is in IndexedDB: say so once it answers (a repaint, not a fetch).
      const progress = el("progress"); progress.max = script.drivers.length;
      progress.setAttribute("aria-label", "Download real car positions"); progress.hidden = true; row.appendChild(progress);
      const mk = (label, aria, fn) => { const b = el("button", "dh-pill", label); b.type = "button"; b.setAttribute("aria-label", aria); b.addEventListener("click", fn); row.appendChild(b); return b; };
      const load = mk("LOAD POSITIONS", "LOAD POSITIONS — real positions of every car", () => loadTraces(script, slot, queuedGo, !!(traceFits(traces, script) && !(traces.failed || []).length && traceDetails(script, traces).some((d) => d.gaps.length))));
      const session = raceName(script.session);
      const highlights = mk("HIGHLIGHTS", "Watch the " + session + " highlights, recreated", () => watch(script, slot, 1, true));
      const full = mk("WATCH FROM L" + startLap, "Watch the " + session + " recreated from lap " + startLap, () => watch(script, slot, startLap, false));
      const partialWatch = mk("WATCH WITH PARTIAL POSITIONS", "Play the selected replay with partial positions", () => {
        const go = queuedGo; queuedGo = null;
        updateReplayRow();
        if (go) go(traces);
      });
      const cancelBtn = mk("CANCEL DOWNLOAD", "Cancel the real positions download", () => {
        requestGen++; loading = null; queuedGo = null; traceError = "Download cancelled. RETRY keeps the cars already loaded.";
        F1API.cancelAll(); updateReplayRow();
      });
      replayUi = { script, slot, state, coverage, coverageBody, progress, load, highlights, full, partialWatch, cancelBtn };
      updateReplayRow();
      const generation = requestGen;
      if (!have && !loading) traceGet(script.sessionKey, script).then((hit) => {
        if (generation === requestGen && (!isOpen || isOpen()) && hit && replayUi && replayUi.slot === slot && replayUi.script.sessionKey === script.sessionKey && slot.isConnected !== false && !loading) { traces = hit; traceError = ""; updateReplayRow(); }
      });
      return row;
    }
    function updateReplayRow() {
      if (!replayUi) return;
      const u = replayUi, sk = u.script.sessionKey, tr = traceFits(traces, u.script) ? traces : null;
      const busy = loading && loading.sessionKey === sk, failed = tr && tr.failed ? tr.failed : [];
      u.coverage.hidden = !tr;
      clear(u.coverageBody);
      if (tr) {
        u.coverageBody.appendChild(el("p", null, "Times are seconds from lights out. Feed gaps or endings do not indicate a sporting retirement. Gaps over 3 seconds are listed."));
        traceDetails(u.script, tr).forEach((d) => {
          const seconds = (t) => t.toFixed(1) + "s";
          const gaps = d.gaps.slice(0, 12).map((g) => seconds(g[0]) + "–" + seconds(g[1])).join(", ") + (d.gaps.length > 12 ? " (" + d.gaps.length + " gaps total)" : "");
          u.coverageBody.appendChild(el("div", null, d.code + ": " + (d.dns ? "DNS" : !d.count ? "missing feed" : d.count + " samples · " + seconds(d.start) + "–" + seconds(d.end)) +
            (d.retired ? " · classified retirement" : "") + (d.retry ? " · retry available" : "") + (gaps ? " · gaps " + gaps : "")));
        });
      }
      u.state.textContent = busy ? "LOADING REAL POSITIONS · " + loading.done + " / " + loading.total + " CARS"
        : traceError || (tr ? failed.length ? "PARTIAL POSITIONS · RETRY " + failed.map((n) => (u.script.drivers.find((d) => d.num === n) || {}).code || n).join(", ") : "REAL POSITIONS READY · " + (tr.unsaved ? "NOT SAVED ON THIS DEVICE · " : "") + Object.keys(tr.cars).length + " CARS"
          : "REAL POSITIONS · ABOUT 60 MB ON FIRST LOAD · SAVED ON THIS DEVICE");
      u.progress.hidden = !busy; if (busy) u.progress.value = loading.done;
      const gaps = tr && traceDetails(u.script, tr).some((d) => d.gaps.length);
      u.load.hidden = !!tr && !failed.length && !gaps; u.load.disabled = !!loading;
      u.partialWatch.hidden = !!busy || !queuedGo || !failed.length;
      u.load.textContent = queuedGo && !busy ? "RETRY AND WATCH" : tr && !failed.length && gaps ? "REFRESH POSITIONS · ABOUT 60 MB" : traceError || failed.length ? "RETRY POSITIONS" : "LOAD POSITIONS";
      u.load.setAttribute("aria-label", tr && !failed.length && gaps ? "Refresh all real positions, about 60 megabytes; the previous recording remains available if refresh fails" : u.load.textContent + " — real positions of every car");
      u.highlights.disabled = u.full.disabled = !!loading; u.cancelBtn.hidden = !busy;
    }
    function loadTraces(script, slot, then, refresh = false) {
      if (loading) {
        if (!then || loading.sessionKey !== script.sessionKey) return false;
        queuedGo = then; return true;
      }
      queuedGo = then || null;
      const mine = ++requestGen;
      const current = () => mine === requestGen && (!isOpen || isOpen()) && (!slot || slot.isConnected !== false);
      loading = { done: 0, total: script.drivers.length, sessionKey: script.sessionKey }; traceError = ""; updateReplayRow();
      traceWork = fetchTraces(script, (done, total, tr) => {
        if (!current()) return;
        partialTraces = tr; loading = { done, total, sessionKey: script.sessionKey }; updateReplayRow();
      }, traceFits(traces, script) ? traces : partialTraces, { refresh, current })
        .then((tr) => {
          if (!current()) return;
          traces = tr; partialTraces = tr; loading = null;
          const next = tr.failed?.length ? null : queuedGo;
          if (next) queuedGo = null;
          updateReplayRow();
          if (next) next(tr);
        }, (e) => {
          if (!current()) return;
          loading = null; traceError = "Could not load real positions. Check your connection and retry.";
          Log.warn("data", "real positions: " + (e && e.message || e)); updateReplayRow();
        });
      return true;
    }
    // launch() synchronously accepts a staged race or refuses it. Keep the Hub
    // and its downloaded positions until that handoff has actually succeeded.
    function launchRace(script, options) {
      const generation = bodyGen, request = requestGen;
      const current = () => generation === bodyGen && request === requestGen && (!isOpen || isOpen());
      if (!current()) return false;
      let accepted = false;
      try { accepted = typeof RealRace !== "undefined" && !!RealRace.launch && !!RealRace.launch(script, options); }
      catch (e) { Log.warn("data", "real race launch: " + (e && e.message || e)); }
      if (!current()) return false;
      if (!accepted) {
        traceError = "Could not start the race. Please try again."; updateReplayRow();
        return false;
      }
      traceError = "";
      if (close) close();
      return true;
    }

    /** WATCH / HIGHLIGHTS: the positions first (if not yet), then the replay in the DRIVE AS seat. */
    function watch(script, slot, fromLap, reel, followSeat) {
      const myGen = bodyGen;
      const seat = followSeat != null ? followSeat : seatCode;
      const camera = watchCamera;
      const go = (tr) => {
        if (myGen !== bodyGen || (slot && slot.isConnected === false)) return false;
        if (isOpen && !isOpen()) return false;   // the positions landed after the hub closed (or a JUMP IN left it): nothing to watch from
        Log.info("data", "real replay " + script.sessionKey + (reel ? " highlights" : " from " + fromLap) + " follow=" + seat);
        const ok = launchRace(script, { seat, laps: script.laps, startLap: fromLap, watch: true, camera, reel: !!reel, traces: tr, intro: true });   // intro: the pre-race card and announcer (js/race/real-race.js launch)
        // Only a launch that happened moves JUMP IN's lap and seat: a refused one leaves them alone (hunt #5694 B6).
        if (ok) {
          startLap = fromLap;
          if (followSeat != null) seatCode = followSeat;
        }
        return ok;
      };
      if (traceFits(traces, script)) {
        queuedGo = null; updateReplayRow();
        return go(traces);
      }
      return loadTraces(script, slot, go);
    }

    function pitDuelCard(script, slot, seats) {
      const card = el("section", "dh-livecard");
      card.dataset.hubPart = "pit-duel";
      card.appendChild(el("h3", "dh-section", "PIT-STOP DUEL"));
      card.appendChild(el("p", "dh-live-sub", "Observed net gap change across two stops. A negative change means the first driver gained time; this does not isolate the cause."));
      const fields = el("div", "dh-pick-fields"), picks = [];
      ["First driver and stop", "Second driver and stop"].forEach((label, i) => {
        const field = el("label", "dh-pick-field"); field.appendChild(el("span", "dh-pick-label", label));
        const pick = el("select", "dh-pick-select"); pick.setAttribute("aria-label", label);
        const blank = el("option", null, "Choose a stop"); blank.value = ""; pick.appendChild(blank);
        script.drivers.forEach((d) => (d.pits || []).forEach((lap) => {
          const option = el("option", null, d.code + " · L" + lap); option.value = d.num + ":" + lap; pick.appendChild(option);
        }));
        field.appendChild(pick); fields.appendChild(field); picks[i] = pick;
      });
      card.appendChild(fields);
      const result = el("p", "dh-lr-meta"); result.setAttribute("role", "status"); card.appendChild(result);
      const action = el("button", "dh-pill", "WATCH STOP DUEL"); action.type = "button"; card.appendChild(action);
      let comparison = null;
      const refresh = () => {
        const a = picks[0].value.split(":"), b = picks[1].value.split(":");
        comparison = pitDuel(script, a[0], a[1], b[0], b[1]); action.disabled = !comparison.available;
        const signed = (v) => (v >= 0 ? "+" : "") + v.toFixed(3) + "s";
        result.textContent = comparison.available ? "Observed net gap change: " + signed(comparison.change) + " · L" + comparison.before + " " + signed(comparison.gapBefore) + " → L" + comparison.after + " " + signed(comparison.gapAfter) +
          " · compounds " + comparison.compounds.join(" / ") + " · " + (comparison.caution ? "caution overlap" : "no recorded caution overlap") + " · " + (comparison.rain === null ? "rain data unavailable" : comparison.rain ? "rain overlap" : "no recorded rain overlap") : comparison.reason;
      };
      picks.forEach((pick) => pick.addEventListener("change", refresh));
      // Follow the first duellist with a roster seat; neither seated keeps the
      // DRIVE AS pick — RealRace.stage() refuses an unseated code (H3-10).
      action.addEventListener("click", () => {
        if (!comparison || !comparison.available) return;
        const seated = picks.map((p) => script.drivers.find((d) => d.num === +p.value.split(":")[0])).find((d) => d && (!seats || seats.has(d.num)));
        watch(script, slot, comparison.startLap, false, seated ? seated.code : null);
      });
      refresh(); return card;
    }

    /** The race lap by lap: one row per lap with what it held and a JUMP IN; a
     *  click on the lap opens its classification (gaps, intervals, lap times, sets). */
    function lapList(script, slot, bindDrive) {
      const book = raceBook(script);
      const session = raceName(script.session);
      const wrap = el("div");
      wrap.dataset.hubPart = "lap-list";
      wrap.appendChild(el("div", "dh-lr-name", "LAP BY LAP"));
      wrap.appendChild(el("div", "dh-lr-meta", "Every pass, stop, flag and retirement as it happened. Open a lap for the order and the gaps; JUMP IN drops you into the race as it stood at the start of that lap. JUMP IN and WATCH run at dawn, unless the race ran at night."));
      const table = el("table", "dh-table");
      const thead = el("thead"), hr = el("tr");
      ["LAP", "LEADER", "WHAT HAPPENED", "FASTEST", ""].forEach((h) => hr.appendChild(el("th", null, h)));
      thead.appendChild(hr); table.appendChild(thead);
      const tbody = el("tbody");
      const expanded = new Set();
      book.forEach((b) => {
        const tr = el("tr");
        tr.appendChild(el("td", null, "L" + b.lap));
        tr.appendChild(el("td", null, b.leader || "—"));
        const bits = [];
        if (b.flag) bits.push(b.flag);
        if (b.rain) bits.push("RAIN");
        b.passes.forEach((p) => bits.push(p.by + " passed " + p.over + (p.pos ? " for P" + p.pos : "")));
        if (b.pits.length) bits.push("pit: " + b.pits.join(", "));
        b.out.forEach((c) => bits.push(c + " OUT"));
        tr.appendChild(el("td", null, bits.length ? bits.join(" · ") : (b.lap === 1 ? "lights out" : "")));
        tr.appendChild(el("td", null, b.fastest ? b.fastest.code + " " + fmtLap(b.fastest.t) : "—"));
        const cell = el("td");
        cell.appendChild(bindDrive((b.lap === 1 ? "START" : "JUMP IN") + " at lap " + b.lap, null, b.lap));
        if (script.t0 && typeof RealRace !== "undefined" && RealRace.replay) {
          const w = el("button", "dh-pill", "WATCH");
          w.type = "button";
          w.setAttribute("aria-label", "Watch the " + session + " recreated from lap " + b.lap);
          w.addEventListener("click", (e) => { if (e && e.stopPropagation) e.stopPropagation(); watch(script, slot, b.lap, false); });
          cell.appendChild(w);
        }
        tr.appendChild(cell);
        tr.setAttribute("role", "button");
        tr.tabIndex = 0;
        tr.setAttribute("aria-expanded", "false");
        let open = null;
        const toggle = () => {
          const previous = Array.from(expanded).at(-1);
          if (previous) delete previous.dataset.hubPart;
          if (open) {
            open.hidden = !open.hidden;
          } else {
            open = boardRow(script, b.lap);
            if (tr.nextSibling) tbody.insertBefore(open, tr.nextSibling); else tbody.appendChild(open);
          }
          tr.setAttribute("aria-expanded", String(!open.hidden));
          if (open.hidden) expanded.delete(open); else expanded.add(open);
          const selected = Array.from(expanded).at(-1);
          if (selected) selected.dataset.hubPart = "selected-lap";
        };
        tr.addEventListener("click", toggle);
        tr.addEventListener("keydown", (e) => { if (e.target === tr && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggle(); } });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      return wrap;
    }

    /** The classification at the end of a lap, as one full-width row of the lap list. */
    function boardRow(script, lap) {
      const tr = el("tr", "dh-lap-board");
      const td = el("td");
      td.colSpan = 5;
      const table = el("table", "dh-table");
      const thead = el("thead"), hr = el("tr");
      ["POS", "DRIVER", "GAP", "INT", "LAP", "TYRE", ""].forEach((h) => hr.appendChild(el("th", null, h)));
      thead.appendChild(hr); table.appendChild(thead);
      const tbody = el("tbody");
      lapBoard(script, lap).forEach((r) => {
        const row = el("tr");
        if (r.pos <= 3 && !r.out) row.className = r.pos === 1 ? "dh-lr-p1" : r.pos === 2 ? "dh-lr-p2" : "dh-lr-p3";
        row.appendChild(el("td", null, r.out ? "OUT" : "P" + r.pos));
        row.appendChild(el("td", null, r.code));
        row.appendChild(el("td", null, r.out ? "L" + r.done : r.down ? "+" + r.down + (r.down > 1 ? " LAPS" : " LAP") : (r.gapApproximate ? "≈" : "") + fmtGap(r.gap)));
        row.appendChild(el("td", null, r.out ? "" : (r.intervalApproximate ? "≈" : "") + fmtGap(r.interval)));
        row.appendChild(el("td", null, fmtLap(r.t)));
        row.appendChild(el("td", null, r.tyre || "—"));
        row.appendChild(el("td", null, r.pitIn ? "IN" : r.pitOut ? "OUT LAP" : ""));
        tbody.appendChild(row);
      });
      table.appendChild(tbody);
      td.appendChild(table);
      tr.appendChild(td);
      return tr;
    }

    /** The roster seats this script's drivers take (RealRace.mapField), or null before the game is up. */
    function seatsFor(script) {
      if (typeof RealRace === "undefined" || !RealRace.mapField || typeof Teams === "undefined") return null;
      const nums = new Set(RealRace.mapField(script, Teams.LIST).map((s) => s.num));
      return nums;
    }

    // Gate only the tab's Drive controls. WATCH can follow a retired driver,
    // and the debug launch API retains its own lap normalization.
    function driveBlocker(script, seats, code, lap) {
      const matches = script.drivers.filter(d => d.code === code);
      if (!code || matches.length !== 1) return "Seat unavailable";
      const d = matches[0];
      if (seats && !seats.has(d.num)) return NO_SEAT_MSG;
      if (d.dns) return "Did not start";
      if (d.dnf && d.lapsDone > 0 && lap > d.lapsDone) return "Last completed lap " + d.lapsDone;
      if (lap === 1) return "";   // grid starts require no crossing time
      const start = d.lapStart && d.lapStart[lap - 1];
      if (!Number.isInteger(lap) || lap < 1 || lap > script.laps || !Number.isInteger(d.lapsDone) || lap > d.lapsDone ||
          !Number.isFinite(start) || start <= 0) return "Lap timing unavailable";
      return "";
    }

    function paint(script, slot, keepView) {
      const head = el("div");
      const session = raceName(script.session);
      head.appendChild(el("div", "dh-lr-name", (script.year ? script.year + " " : "") + script.name + " · " + session));
      const meta = F1API.placeLabel(script.circuit, script.country);
      const winner = script.drivers.find((d) => d.pos === 1);
      head.appendChild(el("div", "dh-lr-meta", [meta, script.dateStart ? fmtDateTime(script.dateStart) : "", script.laps + " laps",
        winner ? "won by " + winner.name : "", script.cautions.filter((c) => c.level < 4).length + " safety car / VSC", (weatherLabel(script) || "weather unavailable").toUpperCase()].filter(Boolean).join(" · ")));
      slot.appendChild(head);
      const playable = !!script.trackId && tracks().some((t) => t.id === script.trackId);
      if (!playable) { slot.appendChild(emptyMsg(NO_TRACK_MSG)); return; }
      if (!script.complete) slot.appendChild(el("div", "dh-lr-meta", INCOMPLETE_MSG));
      if (startLap > script.laps || lapSession !== script.sessionKey) startLap = 1;   // a new race starts from its grid, not the last race's lap
      lapSession = script.sessionKey;
      const seats = seatsFor(script);

      const generation = bodyGen, controls = [];
      const current = () => generation === bodyGen && slot.isConnected !== false;
      const driverField = seatPicker(script, seats, code => {
        if (!current()) return;
        seatCode = code;
        controls.forEach(update => update());
      });
      // Main button follows both picks. Story rows fix the lap, entry rows the seat.
      function bindDrive(label, driver = null, lap = null) {
        let button;
        const update = () => {
          const code = driver ?? seatCode, from = lap ?? startLap;
          const reason = driveBlocker(script, seats, code, from);
          const action = label || "JUMP IN AS " + (code || "—") + " · L" + from;
          const text = reason || (label ? (lap === 1 ? "START" : "JUMP IN") : action);
          if (!button) button = el("button", label ? "dh-pill" : "dh-livebtn", text);
          else button.textContent = text;
          button.disabled = !!reason;
          button.setAttribute("aria-label", reason ? action + ": " + reason : action);
        };
        if (driver === null) controls.push(update);
        update();
        button.type = "button";
        button.addEventListener("click", e => {
          if (e && e.stopPropagation) e.stopPropagation();
          if (!current()) return;
          update();
          if (!button.disabled) jumpIn(script, driver ?? seatCode, lap ?? startLap);
        });
        return button;
      }

      const driveCard = el("section", "dh-livecard");
      driveCard.dataset.hubPart = "drive-race";
      driveCard.appendChild(el("h3", "dh-section", "DRIVE THIS " + session.toUpperCase()));
      driveCard.appendChild(el("p", "dh-live-sub", "Race in the selected driver's seat in a new simulated session. Choose your distance; real stops and flags stay in proportion. Open RACE STORY below to start from a particular lap."));
      driveAction = bindDrive("");
      driveCard.appendChild(driveAction);
      // Distance controls belong to driving; WATCH always uses the real race clock.
      const pills = el("div", "dh-rounds");
      pills.setAttribute("role", "group"); pills.setAttribute("aria-label", "Race distance");
      DISTANCES.forEach((f) => {
        const n = Math.max(1, Math.round(script.laps * f));
        const b = el("button", "dh-pill" + (f === distance ? " active" : ""), f === 1 ? n + " LAPS (FULL)" : n + " LAPS");
        b.type = "button";
        b.setAttribute("aria-pressed", f === distance ? "true" : "false");
        b.addEventListener("click", () => { if (f !== distance) { distance = f; clear(slot); paint(script, slot, keepView); } });
        pills.appendChild(b);
      });
      slot.appendChild(driveCard);

      const watchCard = el("section", "dh-livecard");
      watchCard.dataset.hubPart = "watch-race";
      watchCard.appendChild(el("h3", "dh-section", "WATCH THE " + session.toUpperCase() + " RECREATION"));
      watchCard.appendChild(el("p", "dh-live-sub", "Watch a recreation from recorded positions, not a broadcast. Follow the selected driver with the TV director or choose your own camera."));
      watchCard.appendChild(replayRow(script, slot));
      const pickRow = el("div", "dh-pick-fields");
      pickRow.appendChild(driverField); pickRow.appendChild(watchCameraPicker());
      slot.appendChild(watchCard);
      const duelHome = el("div"), duel = pitDuelCard(script, slot, seats);
      slot.appendChild(duelHome);
      placeOptions({ pills, pickRow, duel }, { driveCard, watchCard, duelHome });
      const story = el("details"); story.appendChild(el("summary", "adv-more-btn", "RACE STORY · EVERY LAP, PASS & PIT STOP"));
      story.appendChild(lapList(script, slot, bindDrive)); slot.appendChild(story);

      const entry = el("details"); entry.appendChild(el("summary", "adv-more-btn", "ENTRY LIST · GRID, TYRES & RESULTS"));
      const table = el("table", "dh-table");
      const thead = el("thead"), hr = el("tr");
      ["GRID", "DRIVER", "TEAM", "TYRES", "RESULT", ""].forEach((h) => hr.appendChild(el("th", null, h)));
      thead.appendChild(hr); table.appendChild(thead);
      const tbody = el("tbody");
      script.drivers.forEach((d) => {
        const tr = el("tr");
        tr.appendChild(el("td", null, d.grid != null ? "P" + d.grid : "—"));
        const who = el("td");
        who.appendChild(teamChip(d.code, d.team));
        who.appendChild(el("span", null, " " + d.name));
        tr.appendChild(who);
        tr.appendChild(el("td", null, d.team));
        tr.appendChild(el("td", null, d.stints.map((s) => (s.c[0] || "?") + (s.to - s.from + 1)).join(" ") || "—"));
        tr.appendChild(el("td", null, d.dsq ? "DSQ" : d.dns ? "DNS" : d.dnf ? "DNF L" + d.lapsDone : d.pos != null ? "P" + d.pos : "—"));
        const cell = el("td");
        cell.appendChild(bindDrive("JUMP IN — race as " + d.name, d.code || ""));
        tr.appendChild(cell);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      entry.appendChild(table); slot.appendChild(entry);
      const source = el("details", "dh-footnote");
      source.appendChild(el("summary", null, "Data source and freshness"));
      source.appendChild(el("p", null, DATA_CREDIT));
      source.appendChild(el("p", null, "Session " + script.sessionKey + " · " + (script.provenance === "cached" ? "Cached timing" : "Loaded OpenF1 timing") + " · assembled " + (script.fetchedAt && Number.isFinite(Date.parse(script.fetchedAt)) ? new Date(script.fetchedAt).toLocaleString() : "time unavailable for older cache") + ". ≈ gaps include reconstructed untimed laps; these are estimates, not official timing. Normal loads may reuse cached API responses; Refresh requests uncached responses."));
      const link = el("a", null, "OpenF1 session source");
      link.href = DataRealRaceFetch.OPENF1 + "/sessions?session_key=" + encodeURIComponent(script.sessionKey); link.target = "_blank"; link.rel = "noopener noreferrer"; source.appendChild(link);
      const licence = el("a", null, "CC BY-NC-SA 4.0 licence"); licence.href = "https://creativecommons.org/licenses/by-nc-sa/4.0/"; licence.target = "_blank"; licence.rel = "noopener noreferrer"; source.appendChild(licence);
      const refresh = el("button", "dh-pill", "REFRESH THIS SESSION"); refresh.type = "button";
      const status = el("p", null, ""); status.setAttribute("role", "status");
      const showRefresh = busy => {
        refresh.disabled = busy;
        status.textContent = busy ? "Refreshing timing…" : "Refresh failed. The previous replay is still available.";
      };
      if (refreshing) { refreshing.show = showRefresh; showRefresh(true); }
      refresh.onclick = () => {
        if (refreshing) return;
        // A positions download in flight belongs to the script being replaced:
        // drop its ~20 queued /location requests as CANCEL DOWNLOAD does (hunt #5694 B7).
        queuedGo = null;
        if (loading) { requestGen++; loading = null; F1API.cancelAll(); }
        updateReplayRow();
        const token = refreshing = { show: showRefresh };
        const current = () => refreshing === token && slot.isConnected !== false && (!isOpen || isOpen());
        token.show(true);
        const stale = DataTabUtils.staleTracker();
        scriptFor(script.sessionKey, true, current).then((next) => {
          if (!current()) return;
          const dataAt = stale.since();
          abandon({ keepTraces: false });   // the new script replaces the old recording too
          if (keepView) keepView();
          slot.textContent = ""; paint(next, slot, keepView);
          report("ready", dataAt);
        }, () => {
          if (!current()) return;
          refreshing = null;
          token.show(false);
        });
      };
      source.appendChild(refresh); source.appendChild(status); slot.appendChild(source);
    }

    /** An upright phone keeps only the main buttons on the first screen: distance, driver, camera and
     *  the pit duel go in one MORE OPTIONS fold. Every other layout keeps each in its own card.
     *  Follows a rotation; body[data-shape] / [data-width] are the flags css/data.css reads. */
    function placeOptions(parts, home) {
      const fold = el("details");
      fold.dataset.hubPart = "race-options";
      fold.appendChild(el("summary", "adv-more-btn", "MORE OPTIONS · LAPS, DRIVER, CAMERA"));
      fold.open = optionsOpen;
      fold.addEventListener("toggle", () => { optionsOpen = fold.open; });
      home.duelHome.appendChild(fold);
      const page = typeof document !== "undefined" ? document.body : null;
      let folded = null;
      const place = () => {
        const next = !!page && page.dataset.shape === "tall" && page.dataset.width === "narrow";
        if (next === folded) return;
        folded = next; fold.hidden = !next;
        (next ? fold : home.driveCard).appendChild(parts.pills);
        (next ? fold : home.watchCard).appendChild(parts.pickRow);
        (next ? fold : home.duelHome).appendChild(parts.duel);
      };
      place();
      if (shapeWatch) shapeWatch.disconnect();
      shapeWatch = null;
      if (page && typeof MutationObserver === "function") {
        shapeWatch = new MutationObserver(place);
        shapeWatch.observe(page, { attributes: true, attributeFilter: ["data-shape", "data-width"] });
      }
    }

    function jumpIn(script, code, lap) {
      const fromLap = lap != null ? lap : startLap;
      Log.info("data", "real race jump in " + script.sessionKey + " as " + code + " laps=" + simLaps(script) + " from=" + fromLap);
      const tr = traceFits(traces, script) ? traces : null;
      const ok = launchRace(script, { seat: code, laps: simLaps(script), startLap: fromLap, traces: tr, intro: true });   // intro: the pre-race card and announcer, as RACE! has
      if (ok) { startLap = fromLap; seatCode = code; if (driveAction) driveAction.textContent = "JUMP IN AS " + seatCode + " · L" + startLap; }
      return ok;
    }

    return { loadRealRace, scriptFor, jumpIn, watch, loadTraces, cancel,
             _resetState: () => ({ loading, bodyFetch, refreshing, queuedGo, replayUi, driveAction, traceError, partialTraces, traces, bodyGen, requestGen }),
             traces: () => traces, positionsSettled: () => traceWork, setTraces: (tr) => { traces = tr || null; return traces; },
             setDistance: (f) => { distance = DISTANCES.includes(f) ? f : 1; return distance; },
             setStartLap: (n) => { startLap = Math.max(1, n | 0); return startLap; },
             setSeat: (code) => { seatCode = code || null; return seatCode; },
             setWatchCamera: (camera) => { watchCamera = camera; return watchCamera; } };
  }

  return { create };
})();
Object.freeze(DataRealRace);
