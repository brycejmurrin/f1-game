/* Apex 26 — the data hub's LIVE tab: polls OpenF1 for the running session's
   positions/gaps/weather. mergePositionBatch/mergeIntervalBatch fold a delta
   batch onto per-driver state so a live/liveIntervals cursor never replays. */
const DataLive = (function () {
  "use strict";

  // Cursors are ISO stamps: compare parsed times, not strings, or ".5Z" sorts
  // before "Z" and "+00:00" against "Z" misorders (G276). Undated never advances.
  // F1API.isoMicros keeps the microseconds, so two rows inside one ms still order.
  function laterCursor(next, cur) {
    if (!next) return false;
    const t = F1API.isoMicros(next);
    return Number.isFinite(t) && (!cur || !(F1API.isoMicros(cur) >= t));
  }

  function mergePositionBatch(state, batch) {
    const values = batch && (Array.isArray(batch.values) ? batch.values : (Array.isArray(batch) ? batch : []));
    (values || []).forEach((p) => { if (p && p.num != null) state.positions.set(p.num, p); });
    if (batch && laterCursor(batch.cursor, state.positionCursor)) {
      state.positionCursor = batch.cursor;
    }
    return Array.from(state.positions.values()).sort((a, b) => (a.pos ?? 99) - (b.pos ?? 99));
  }

  // A weather delta carries only the rows since the cursor: none new keeps the last
  // accepted reading on screen (#12554 A2).
  function mergeWeatherBatch(state, batch) {
    if (batch && batch.value) state.weather = batch.value;
    if (batch && laterCursor(batch.cursor, state.weatherCursor)) state.weatherCursor = batch.cursor;
    return state.weather || null;
  }

  function mergeIntervalBatch(state, batch) {
    if (batch) {
      // `values: null` is typeof "object" is false, so the old ternary fell
      // through to the whole batch and wrote keys "values"/"cursor" into gaps.
      let values;
      if (batch.values != null && typeof batch.values === "object" && !Array.isArray(batch.values)) {
        values = batch.values;
      } else if (!Object.prototype.hasOwnProperty.call(batch, "values") && typeof batch === "object") {
        values = batch;
      } else {
        values = {};
      }
      Object.keys(values).forEach((k) => {
        if (k === "cursor" || k === "values") return;
        state.intervals[k] = values[k];
      });
      if (laterCursor(batch.cursor, state.intervalCursor)) {
        state.intervalCursor = batch.cursor;
      }
    }
    return state.intervals;
  }

  // OpenF1's own live window: 30 min before date_start until 30 min after
  // date_end (https://openf1.org/ FAQ). Without a date_end (an old cached
  // session row) the length is guessed: a race RACE_MS (4 h), anything else 2 h.
  const { LIVE_PAD_MS, RACE_MS } = DataTabUtils;
  function sessionStatus(meta, now) {
    const start = Date.parse(meta && meta.dateStart);
    if (!isFinite(start)) return "LIVE";
    const at = now == null ? Date.now() : now;
    let end = Date.parse(meta && meta.dateEnd);
    if (isFinite(end) && end >= start) {
      if (at < start - LIVE_PAD_MS) return "UPCOMING";
      return at <= end + LIVE_PAD_MS ? "LIVE" : "COMPLETED";
    }
    if (start - LIVE_PAD_MS > at) return "UPCOMING";
    const type = String((meta && meta.type) || "").toLowerCase();
    end = start + (type === "race" ? RACE_MS : 2 * 60 * 60 * 1000);
    return at <= end ? "LIVE" : "COMPLETED";
  }

  function sessionTimeLabel(meta, phase, fmtDateTime, now) {
    if (!meta || !meta.dateStart) return "";
    // The LIVE badge opens 30 min before the start: the verb follows the clock.
    const at = now == null ? Date.now() : now;
    const t = Date.parse(meta.dateStart);
    const verb = phase === "UPCOMING" || t > at ? "Starts " : "Started ";
    // A session pinned from another year (RESULTS ▸ 2023) must say so: the
    // date format carries no year (hunt #5694 I2).
    const year = Number.isFinite(t) ? new Date(t).getUTCFullYear() : NaN;
    return verb + fmtDateTime(meta.dateStart) + (Number.isFinite(year) && year !== new Date(at).getUTCFullYear() ? ", " + year : "");
  }

  // Which requests one LIVE refresh makes. A FINISHED session's first build
  // reads the cached whole-session snapshots (several MB on a phone, so never
  // re-downloaded per build); their cursor then seeds liveState through
  // mergePositionBatch / mergeIntervalBatch, and every later refresh is a delta.
  // A running session with no interval cursor asks only for the last
  // LIVE_SEED_MS (#13719): OpenF1 posts every driver's gap every few seconds,
  // so the window fills the table without the whole session's MB. Positions
  // post only on a CHANGE (a driver holding P5 for 10 laps sends nothing), so
  // their first read stays whole; liveState outliving a hub re-entry keeps
  // that read to once per session.
  const LIVE_SEED_MS = 90 * 1000;
  function liveFeedRequests(api, sessionKey, state, phase, now) {
    const seed = phase === "COMPLETED";
    const at = now == null ? Date.now() : now;
    // A cursor older than the window (a re-entry long after the last batch)
    // would replay every row since: re-seed the window instead.
    const stale = !seed && state.okAt && at - state.okAt > LIVE_SEED_MS;
    const intervalCursor = stale ? null : state.intervalCursor;
    return {
      position: seed && !state.positionCursor && api.sessionPositions
        ? api.sessionPositions(sessionKey)
        : api.livePositions(sessionKey, state.positionCursor),
      interval: seed && !state.intervalCursor && api.sessionIntervals
        ? api.sessionIntervals(sessionKey)
        : api.liveIntervals(sessionKey, intervalCursor
          || (seed ? null : new Date(at - LIVE_SEED_MS).toISOString())),
      // A delta too (#12554 A2): never the whole session's weather, never cached.
      weather: api.liveWeather(sessionKey, state.weatherCursor),
      // The feeds stop at the last on-track order: penalties, DSQ and DNF live only in the published result (#16042).
      result: seed && api.sessionResult ? api.sessionResult(sessionKey) : null
    };
  }

  /** The published result as LIVE rows, in RESULTS' order and with its status words; null when nothing is published. */
  function officialOrder(rows) {
    if (!Array.isArray(rows) || !rows.length) return null;
    const at = (p) => p.pos == null ? Infinity : p.pos;
    return rows.map((r) => {
      const status = r.dsq ? "DSQ" : r.dns ? "DNS" : r.dnf ? "DNF" : null;
      // Qualifying sends its gaps as a [Q1,Q2,Q3] triple: no one gap to draw.
      return { num: r.num, pos: r.pos, timeDiff: status || (r.gap == null || Array.isArray(r.gap) ? undefined : r.gap) };
    }).sort((a, b) => at(a) === at(b) ? 0 : at(a) - at(b));
  }

  function create({
    el, clear, emptyMsg, spinner, ensureSession, sel, buildPicker,
    invalidateOther, fmtDateTime, findTeam, cssColor, textColorOn, NO_LIVE_MSG, onOutcome
  }) {
    const LIVE_REFRESH = 30 * 1000;
    const PICK_FAIL_MSG = "Couldn't load live timing. Check your connection and retry.";
    let liveTimer = null;
    let liveRefreshGen = 0;
    const liveOpts = { auto: false, sort: "pos" };
    let armAuto = null;
    // The last session's merged state outlives a re-render (hub re-entry), so
    // a re-entry resumes from its cursors (#13719); another session resets it.
    let liveMemo = null;

    function stopLiveAuto() {
      if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
    }

    // Hub close: an in-flight refresh's settlement arm re-schedules through
    // armAuto, and on CLOSE (unlike a tab switch) the live DOM stays attached
    // under the hidden root — so every guard passed and the 30 s OpenF1 loop
    // ran forever. Nulling armAuto fails the identity check in both the
    // settlement arm and the timer; reopening re-arms via renderLiveBody.
    function disarmLiveAuto() {
      stopLiveAuto();
      armAuto = null;
    }

    function resumeLiveAuto() {
      if (!liveOpts.auto || liveTimer || !armAuto) return;
      armAuto();
    }

    const SENTINEL = "dh-live-sentinel";
    function makeSentinel() {
      if (typeof customElements === "undefined") return null;
      if (!customElements.get(SENTINEL)) {
        customElements.define(SENTINEL, class extends HTMLElement {
          connectedCallback() {
            // Fires mid-appendChild — a resume failure must not break the
            // hub's tab switch, and there is nothing to tell the player.
            try { resumeLiveAuto(); } catch (e) { /* see above */ }
          }
        });
      }
      const s = document.createElement(SENTINEL);
      s.hidden = true;
      return s;
    }

    function loadLive() {
      return ensureSession(true).then(function () {
        const wrap = el("div", "dh-tabbody dh-split");
        const leftPane = el("div", "dh-split-L");
        const rightPane = el("div", "dh-split-R");
        // What the panes show, for the hub's footnote (#14590). dataAt: the date of data older than this answer.
        const report = (status, dataAt = null, offlineCopy = false) => {
          wrap.tabOutcome = { status, error: null, at: Date.now(), dataAt, offlineCopy, hasData: status === "ready" };
          if (onOutcome) onOutcome(wrap);
        };
        // #13999: the hub holds #dh-panel aria-busy until a batch paints; a pick
        // before then supersedes the first batch, so wait on the latest one.
        // Session lists still loading have no batch yet: wait for the one they lead to.
        let latest = null, listsDone = () => {};
        const settleOn = (work) => { latest = Promise.resolve(work); listsDone(); listsDone = () => {}; };
        const render = (meta) => { settleOn(renderLiveBody(meta, leftPane, rightPane, report, wrap)); };
        // The session list is loading or failed: neither says the session has no live timing (#14533).
        let waiting = null;
        const showLoading = () => {
          waiting = clearLiveBody(leftPane, rightPane).appendChild(spinner());
          let done;
          settleOn(new Promise((resolve) => { done = resolve; }));
          listsDone = done;
          report("loading");
        };
        const waitLatest = () => { const p = latest, next = () => (p === latest ? undefined : waitLatest()); return p.then(next, next); };
        leftPane.appendChild(buildPicker(function (meta) {
          render(meta);
          invalidateOther("live");
        }, null,
          () => {
            clearLiveBody(leftPane, rightPane).appendChild(emptyMsg(PICK_FAIL_MSG));
            settleOn();
            report("unavailable");
          },
          (changed) => {
            if (changed) invalidateOther("live");
            if (sel.sessionKey === null) showLoading();
          }));
        wrap.appendChild(leftPane);
        wrap.appendChild(rightPane);
        // No session yet: the picker is still loading its first lists, and answers through onPick or onFail.
        if (sel.sessionKey === null) showLoading(); else render(sel.meta);
        // The lists can answer after the player left this tab, and the picker paints only an attached
        // box: a node still on its first spinner then is stale, so the hub rebuilds it on return.
        Object.defineProperty(wrap, "nextFlipAt", { get: () => wrap.cancelledLoad || waiting && rightPane.firstChild === waiting
          && (sel.sessionKey !== null || leftPane.textContent.includes("no data")) ? 0 : undefined });
        wrap.firstPaint = waitLatest().then(() => { wrap.firstPaintDone = true; });
        return wrap;
      });
    }

    // Retire the painted session: its timer, its batch in flight and both panes (the picker stays).
    function clearLiveBody(leftPane, rightPane) {
      disarmLiveAuto();
      ++liveRefreshGen;
      while (leftPane.children.length > 1) leftPane.removeChild(leftPane.lastChild);
      clear(rightPane);
      return rightPane;
    }

    function renderLiveBody(meta, leftPane, rightPane, report, wrap) {
      clearLiveBody(leftPane, rightPane);
      if (!meta || meta.sessionKey == null) { rightPane.appendChild(emptyMsg(NO_LIVE_MSG)); report("empty"); return; }

      const info = el("div", "dh-livecard");
      const infoTitle = el("div", "dh-live-title");
      infoTitle.appendChild(el("span", null, meta.name || meta.type || "Session"));
      if (meta.type && meta.type !== meta.name) infoTitle.appendChild(el("span", "dh-live-type", meta.type));
      const stateBadge = el("span", "dh-live-state");
      infoTitle.appendChild(stateBadge);
      info.appendChild(infoTitle);
      const place = F1API.placeLabel(meta.circuit, meta.country, " · ");
      if (place) info.appendChild(el("div", "dh-live-sub", place));
      const timeLabel = el("div", "dh-live-sub");
      if (meta.dateStart) info.appendChild(timeLabel);
      leftPane.appendChild(info);
      function paintPhase() {
        const phase = sessionStatus(meta);
        stateBadge.textContent = phase;
        stateBadge.setAttribute("data-state", phase.toLowerCase());
        timeLabel.textContent = sessionTimeLabel(meta, phase, fmtDateTime);
        return phase;
      }

      const bar = el("div", "dh-livecontrols");
      const refreshBtn = el("button", "dh-livebtn", "↻ REFRESH");
      refreshBtn.type = "button";
      const autoBtn = el("button", "dh-livebtn" + (liveOpts.auto ? " active" : ""), "AUTO");
      autoBtn.type = "button";
      autoBtn.title = "Auto-refresh every 30s";
      autoBtn.setAttribute("data-aria-toggle", "");
      Dom.paintPressed(autoBtn, liveOpts.auto);
      const stamp = el("span", "dh-live-updated", "");
      bar.appendChild(refreshBtn);
      bar.appendChild(autoBtn);
      bar.appendChild(stamp);
      leftPane.appendChild(bar);

      const dataEl = el("div", "dh-tabbody");
      rightPane.appendChild(dataEl);

      let refreshPromise = null;
      let scheduleAuto = null;
      let sortControls = {};
      if (!liveMemo || liveMemo.key !== meta.sessionKey) {
        liveMemo = { key: meta.sessionKey, state: {
          positionCursor: null, intervalCursor: null, weatherCursor: null,
          positions: new Map(), intervals: Object.create(null), weather: null,
          okAt: 0,          // last accepted position or interval update
          offlineAt: null,  // date of the stored copy the timing came from
        } };
      }
      const liveState = liveMemo.state;

      function refresh() {
        if (refreshPromise) return refreshPromise;
        const phase = paintPhase();
        if (liveOpts.auto) stopLiveAuto();
        const myGen = ++liveRefreshGen;
        const priorState = dataEl.getAttribute("data-state");
        const hadData = priorState === "ready" || priorState === "empty" || priorState === "partial" || priorState === "stale";
        if (!hadData) { clear(dataEl); dataEl.appendChild(spinner()); report("loading"); }
        dataEl.setAttribute("aria-busy", "true");
        const settle = (promise) => promise.then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, error })
        );
        // A batch any request of which fell back to a stale cache copy is not
        // an update: it must not stamp "updated <now>" (hunt #5694 B2).
        const stale = DataTabUtils.staleTracker();
        const feed = liveFeedRequests(F1API, meta.sessionKey, liveState, phase);
        const positionReq = feed.position;
        const intervalReq = feed.interval;
        refreshPromise = Promise.all([
          settle(feed.weather),
          settle(positionReq),
          settle(F1API.sessionDrivers(meta.sessionKey)),
          settle(intervalReq),
          settle(feed.result || Promise.resolve(null))
        ]).then(answers => {
          if (myGen !== liveRefreshGen) return;
          paintPhase();
          dataEl.setAttribute("aria-busy", "false");
          // Leaving WATCH cancels other tabs' pending requests too. Rebuild this
          // picker and batch together on return, or immediately if already visible.
          if (answers.some((x) => !x.ok && x.error?.cancelled)) {
            if (hadData) return;   // a cancelled manual refresh must not discard good timing
            wrap.cancelledLoad = true;
            report("loading");
            return;
          }
          // The result is extra: without it the track order still paints, under its own heading.
          const batch = answers.slice(0, 4), official = answers[4].ok ? officialOrder(answers[4].value) : null;
          const failed = batch.filter((x) => !x.ok);
          const staleAt = stale.since();
          const gate = failed.find((x) => DataTabUtils.liveLockout(x.error));
          if ((failed.length === batch.length && (hadData || !official)) || gate) {
            if (!hadData) clear(dataEl);
            else {
              const oldFailure = dataEl.querySelector && dataEl.querySelector(".dh-error[data-refresh-error]");
              if (oldFailure && oldFailure.parentNode) oldFailure.parentNode.removeChild(oldFailure);
            }
            const failure = el("div", "dh-error");
            failure.setAttribute("role", "status");
            failure.setAttribute("data-refresh-error", "");
            failure.setAttribute("data-state", hadData ? "stale" : "failed");
            if (gate) {
              const title = el("div", "dh-error-msg", DataTabUtils.LOCKOUT_TITLE);
              title.dataset.role = "title";
              failure.dataset.reason = "live-auth";
              failure.appendChild(title);
            }
            failure.appendChild(el("div", "dh-error-msg", gate
              ? DataTabUtils.LOCKOUT_MSG
              : (hadData ? "Couldn't refresh live data. Showing the last update."
                : "Couldn't load live data. Try again.")));
            if (hadData && dataEl.firstChild) dataEl.insertBefore(failure, dataEl.firstChild);
            else dataEl.appendChild(failure);
            dataEl.setAttribute("data-state", hadData ? "stale" : "failed");
            if (hadData) { if (onOutcome) onOutcome(wrap); }   // the last update stays up: only its age moves on
            else report("unavailable");
            if (gate) {
              liveOpts.auto = false;
              autoBtn.classList.remove("active");
              autoBtn.setAttribute("aria-pressed", "false");
              stopLiveAuto();
            }
            return;
          }
          // Ownership is checked at settlement: the player may have moved
          // focus while this batch was loading, or closed/left the LIVE tab.
          const focusedSort = dataEl.isConnected && armAuto === scheduleAuto
            ? Object.keys(sortControls).find(key => sortControls[key] === document.activeElement) : null;
          clear(dataEl);
          if (failed.length || staleAt != null) {
            const partial = el("div", "dh-error");
            partial.setAttribute("role", "status");
            // Tagged so a later failed batch replaces it, never stacks above it (#11834 B2).
            partial.setAttribute("data-refresh-error", "");
            partial.setAttribute("data-state", failed.length ? "partial" : "stale");
            partial.appendChild(el("div", "dh-error-msg", failed.length ? "Some live data couldn't refresh."
              : "Couldn't refresh live data. Showing an offline copy."));
            dataEl.appendChild(partial);
          }
          const res = batch.map((x) => x.ok ? x.value : null);
          const track = mergePositionBatch(liveState, res[1]);
          const gaps = mergeIntervalBatch(liveState, res[3]);
          if (track && gaps) {
            track.forEach(p => {
              if (p.num != null && Object.prototype.hasOwnProperty.call(gaps, p.num)) {
                p.timeDiff = gaps[p.num];
              }
            });
          }
          const positions = official || track;
          sortControls = fillLive(dataEl, mergeWeatherBatch(liveState, res[0]), positions, res[2],
            !official && phase === "COMPLETED" ? "LAST TRACK ORDER" : "CLASSIFICATION") || {};
          if (focusedSort && sortControls[focusedSort]) sortControls[focusedSort].focus({ preventScroll: true });
          dataEl.setAttribute("data-state", failed.length ? "partial" : staleAt != null ? "stale"
            : (positions && positions.length ? "ready" : "empty"));
          // A lockout discards the whole batch, even its successful requests.
          // Weather or drivers alone must keep the last accepted timing stamp.
          const timed = batch[1].ok || batch[3].ok || !!official;
          // Weather and names alone cannot refresh the retained timing or erase its source date.
          // Fresh gaps alone do not either: the order on screen is still the stored copy.
          if (batch[1].ok || official) liveState.offlineAt = staleAt;
          else if (timed) liveState.offlineAt ??= staleAt;
          if (timed && liveState.offlineAt == null) liveState.okAt = Date.now();
          if (liveState.okAt) {
            stamp.textContent = "updated " + new Date(liveState.okAt)
              .toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
          }
          const shown = positions.length || liveState.weather;
          report(shown ? "ready" : failed.length ? "unavailable" : "empty",
            liveState.offlineAt ?? staleAt ?? (timed ? null : liveState.okAt || null),
            liveState.offlineAt != null || staleAt != null);
        }).catch((err) => {
          // A throw while painting (a malformed row after clear(dataEl)) left a blank panel and an unhandled rejection (#9045 C4).
          Log.warn("data", "live refresh failed: " + (err && err.message || err));
          if (myGen !== liveRefreshGen) return;
          const old = dataEl.querySelector && dataEl.querySelector(".dh-error[data-refresh-error]");
          if (old && old.parentNode) old.parentNode.removeChild(old);
          const failure = el("div", "dh-error");
          failure.setAttribute("role", "status");
          failure.setAttribute("data-refresh-error", "");
          failure.setAttribute("data-state", "failed");
          failure.appendChild(el("div", "dh-error-msg", "Couldn't refresh live data. Try again."));
          if (dataEl.firstChild) dataEl.insertBefore(failure, dataEl.firstChild);
          else dataEl.appendChild(failure);
          dataEl.setAttribute("data-state", "failed");
          report("unavailable");
        }).finally(() => {
          dataEl.setAttribute("aria-busy", "false");
          refreshPromise = null;
          // Settlement-driven scheduling: the 30 seconds starts after this
          // batch finishes, never while it is still occupying F1API's queue.
          if (liveOpts.auto && armAuto === scheduleAuto && dataEl.isConnected) scheduleAuto();
        });
        return refreshPromise;
      }

      refreshBtn.addEventListener("click", refresh);
      autoBtn.addEventListener("click", () => {
        liveOpts.auto = !liveOpts.auto;
        autoBtn.classList.toggle("active", liveOpts.auto);
        Dom.paintPressed(autoBtn, liveOpts.auto);
        stopLiveAuto();
        resumeLiveAuto();
      });
      scheduleAuto = () => {
        stopLiveAuto();
        if (!liveOpts.auto || armAuto !== scheduleAuto) return;
        // An in-flight batch owns scheduling through its finally arm above.
        if (refreshPromise) return;
        // A finished session's feed no longer moves: no 30 s re-arm spending
        // the shared OpenF1 budget (#13719). REFRESH still works by hand.
        if (sessionStatus(meta) === "COMPLETED") return;
        liveTimer = setTimeout(() => {
          liveTimer = null;
          if (!liveOpts.auto || armAuto !== scheduleAuto || !dataEl.isConnected) return;
          if (document.hidden) { scheduleAuto(); return; }
          refresh();
        }, LIVE_REFRESH);
      };
      armAuto = scheduleAuto;
      const sentinel = makeSentinel();
      if (sentinel) bar.appendChild(sentinel);
      resumeLiveAuto();
      return refresh();
    }

    function fillLive(body, weather, positions, drivers, heading) {
      if (weather) {
        const wx = el("div", "dh-livecard dh-weather");
        wx.appendChild(el("h3", "dh-section", "WEATHER"));
        const grid = el("div", "dh-wx-grid");
        const items = [
          ["AIR", weather.airT !== null ? weather.airT + "°C" : null],
          ["TRACK", weather.trackT !== null ? weather.trackT + "°C" : null],
          ["HUMIDITY", weather.humidity !== null ? weather.humidity + "%" : null],
          ["RAIN", weather.rainfall !== null ? (weather.rainfall > 0 ? "YES" : "NO") : null],
          ["WIND", weather.windSpeed !== null ? weather.windSpeed + " m/s" : null]
        ];
        items.forEach(it => {
          if (it[1] === null) return;
          const cell = el("div", "dh-wx-cell");
          cell.appendChild(el("div", "dh-wx-label", it[0]));
          cell.appendChild(el("div", "dh-wx-value", it[1]));
          grid.appendChild(cell);
        });
        wx.appendChild(grid);
        body.appendChild(wx);
      }

      if (!positions || !positions.length) {
        body.appendChild(emptyMsg(NO_LIVE_MSG));
        return;
      }
      const byNum = DataTabUtils.driverIndex(drivers);

      const sec = el("div", "dh-livecard");
      const head = el("div", "dh-class-head");
      head.appendChild(el("h3", "dh-section", heading));
      const sorts = el("div", "dh-sorts");
      const sortBtns = {};
      [["pos", "POS"], ["team", "TEAM"]].forEach(s => {
        const b = el("button", "dh-sortbtn", s[1]);
        b.type = "button";
        b.addEventListener("click", () => { liveOpts.sort = s[0]; renderRows(); });
        sortBtns[s[0]] = b;
        sorts.appendChild(b);
      });
      head.appendChild(sorts);
      sec.appendChild(head);

      const rows = el("div", "dh-class-rows");
      sec.appendChild(rows);
      body.appendChild(sec);

      function teamOf(p) { return (byNum[p.num] || {}).team || ""; }
      function posOf(p) { return (p.pos === null || p.pos === undefined) ? 999 : p.pos; }

      function renderRows() {
        for (const k in sortBtns) {
          const on = k === liveOpts.sort;
          sortBtns[k].classList.toggle("active", on);
          Dom.paintPressed(sortBtns[k], on);
        }
        clear(rows);
        const list = positions.slice();
        if (liveOpts.sort === "team") {
          list.sort((a, b) => teamOf(a).localeCompare(teamOf(b)) || (posOf(a) - posOf(b)));
        } else {
          list.sort((a, b) => posOf(a) - posOf(b));
        }

        let maxGap = 0;
        if (liveOpts.sort === "pos" && list.length > 0) {
          list.forEach(p => {
            if (typeof p.timeDiff === "number" && p.timeDiff > maxGap) maxGap = p.timeDiff;
          });
        }

        list.forEach(p => {
          const d = byNum[p.num] || {};
          const row = el("div", "dh-row");

          const mainInfo = el("div", "dh-cons-main");
          mainInfo.appendChild(el("span", "dh-pos", p.pos != null ? p.pos : "—"));
          const chip = el("span", "dh-codechip", DataTabUtils.driverLabel(d, p.num));
          const col = DataTabUtils.teamShade(DataTabUtils.driverColor(d, findTeam, null), findTeam(d.team));
          chip.style.background = cssColor(col);
          chip.style.color = textColorOn(col);
          mainInfo.appendChild(chip);
          mainInfo.appendChild(el("span", "dh-name", d.name || "—"));
          mainInfo.appendChild(el("span", "dh-td-team dh-live-team", d.team || ""));
          row.appendChild(mainInfo);

          if (liveOpts.sort === "pos" && p.pos !== 1 && typeof p.timeDiff === "number" && maxGap > 0) {
            const gapWrap = el("div", "dh-live-gapwrap");
            const gapBar = el("div", "dh-live-gapbar");
            gapBar.style.width = Math.min(100, (p.timeDiff / maxGap) * 100) + "%";
            gapBar.style.backgroundColor = cssColor(col);
            gapWrap.appendChild(gapBar);
            const gapLbl = el("span", "dh-live-gaplbl", "+" + p.timeDiff.toFixed(3));
            gapWrap.appendChild(gapLbl);
            row.appendChild(gapWrap);
          } else if (liveOpts.sort === "pos" && typeof p.timeDiff === "string") {
            const gapWrap = el("div", "dh-live-gapwrap");
            gapWrap.appendChild(el("span", "dh-live-gaplbl", p.timeDiff));
            row.appendChild(gapWrap);
          }

          rows.appendChild(row);
        });
      }
      renderRows();
      return sortBtns;
    }

    return { loadLive, stopLiveAuto, disarmLiveAuto };
  }
  return {
    create,
    _mergePositionBatch: mergePositionBatch,
    _mergeIntervalBatch: mergeIntervalBatch,
    _mergeWeatherBatch: mergeWeatherBatch,
    _sessionStatus: sessionStatus,
    _sessionTimeLabel: sessionTimeLabel,
    _liveFeedRequests: liveFeedRequests,
    _officialOrder: officialOrder
  };
})();
Object.freeze(DataLive);
