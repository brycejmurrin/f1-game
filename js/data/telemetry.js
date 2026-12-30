/* Apex 26 — telemetry tab controller: selection, async lap loading and popup lifecycle. */
const DataTelemetry = (function () {
  "use strict";

  // A weekend counts toward the season once its qualifying has been run: the gather finds no lap before that.
  const RUN_AFTER_MS = 2 * 24 * 3600 * 1000;

  /** DOWNLOAD ALL CIRCUITS (#13447): one gather at a time, owned by the hub and not by the popup that shows it, so
   *  closing a lap leaves it running. attach(year, paint) hands a view every state change:
   *  { phase, year, done, total, toCome, note } with phase loading | unsupported | idle | running | stopping. */
  function createDownload(gather, isOpen) {
    let run = null, note = "", seen = 0;
    let paint = /** @type {((s: object) => void) | null} */ (null);
    let year = null, want = null, held = new Map(), toCome = false;   // want: circuit key -> a Grand Prix runs there; held: key -> testing lap

    function supported() {
      try { return typeof indexedDB !== "undefined" && !!indexedDB; } catch (_) { return false; }   // a blocked-storage getter throws
    }
    function done() {
      let n = 0;
      want?.forEach(function (gp, key) { if (held.has(key) && !(gp && held.get(key))) n++; });
      return n;
    }
    function emit() {
      if (!paint) return;
      const phase = !supported() ? "unsupported" : run ? (run.stop.on && run.reason !== "complete" ? "stopping" : "running")
        : want || note ? "idle" : "loading";
      paint({ phase: phase, year: year, done: done(), total: want ? want.size : null, toCome: toCome, note: note });
    }
    // What the season has and what this device holds. Keys as gatherStartLines makes them.
    function read(y) {
      return Promise.all([F1API.meetings(y), DataTraceStore.list(y)]).then(function (res) {
        const keys = new Map();
        let later = false;
        res[0].forEach(function (m) {
          if (Date.parse(m.dateStart) + RUN_AFTER_MS > Date.now()) { later = true; return; }   // an unknown date counts
          const key = m.circuit || m.name;
          keys.set(key, keys.get(key) || !/test/i.test(m.name || ""));
        });
        return { want: keys, toCome: later, rows: res[1], held: new Map(res[1].map(function (r) { return [r.key, !!r.testing]; })) };
      });
    }
    function halt(reason) {
      if (!run || run.stop.on) return;
      run.reason = reason;
      run.stop.on = true;
      Array.from(run.stop.wake).forEach(function (wake) { wake(); });
    }
    function attempt(job) {
      return read(job.year).then(function (now) {
        ({ want, held, toCome } = now);
        emit();
        if (job.stop.on || done() === want.size) return null;
        return gather(job.year, function (line) { Log.info("data", "circuit download " + line); }, job.stop, {
          rows: now.rows,
          onTrace: function (key, row, meta) {
            const saved = DataTraceStore.put(job.year, key, row, meta).then(function (ok) {
              // With no room for one trace the next would be fetched for nothing.
              if (!ok) { halt("save"); return false; }
              held.set(key, !!meta.testing);
              emit();
              if (done() === want.size) halt("complete");   // the rest of the calendar has not been run
              return true;
            });
            job.saves.push(saved);
            return saved;
          }
        });
      }).catch(function (e) {
        // F1API.cancelAll() is global and a gather outlasts only three per circuit. The hub is open and nobody
        // pressed Cancel, so carry on from the stored rows; only another cancelAll() can bring us back here.
        if (!(e && e.cancelled) || job.stop.on || !isOpen()) throw e;
        return Promise.all(job.saves).then(function () { return attempt(job); });
      });
    }
    function start() {
      if (run || !supported() || year == null) return;
      const job = run = { year: year, stop: { on: false, wake: new Set() }, saves: [], reason: "" };
      note = "";
      Log.info("data", "circuit download " + year);
      emit();
      attempt(job).then(null, function (e) {
        if (e && e.cancelled) return;
        job.reason = job.reason || (DataTabUtils.liveLockout(e) ? "lockout" : "failed");
        Log.warn("data", "circuit download fail " + (e && e.message || e));
      }).then(function () { return Promise.all(job.saves); }).then(function () {
        run = null;
        note = job.reason === "complete" ? "" : job.reason || (want && done() < want.size ? "missing" : "");
        emit();
      });
    }
    return {
      start: start,
      cancel: function () { halt("cancel"); emit(); },
      // The hub closed: end the run now, not at its next checkpoint. The stored circuits stay.
      stop: function () { halt("closed"); },
      detach: function () { paint = null; },
      attach: function (y, fn) {
        paint = fn;
        const mine = ++seen;
        if (run || !supported()) { emit(); return; }   // a running season keeps the panel
        if (y !== year || note === "closed") note = "";
        year = y; want = null; held = new Map();
        emit();
        read(y).then(function (now) {
          if (mine !== seen || run) return;
          ({ want, held, toCome } = now);
          emit();
        }, function () {
          if (mine !== seen || run) return;
          note = note || "unread";   // Download asks again
          emit();
        });
      }
    };
  }

  function create(ctx) {
    const { el, clear, emptyMsg, spinner, sel, ensureSession, buildPicker,
            invalidateOther, cssColor, textColorOn, NO_TELEM_MSG, loadCircuit, onOutcome } = ctx;

    const { driverColor, laneColors } = DataTelemetryModel.create(ctx);
    const { dcode, sessionShort, laneRole } = DataTelemetryModel;
    const download = ctx.gatherStartLines ? createDownload(ctx.gatherStartLines, ctx.isOpen) : null;
    const { buildTelemetryView, pauseAnim, contextPending } = DataTelemetryView.create(ctx, {
      stop: stopTelAnim,
      download: download && Object.assign({}, download, { attach: function (paint) { download.attach(sel.year, paint); } }),
      setView: function (view) { telView = view; }
    });

    function loadTelemetry() {
      return ensureSession().then(function () {
        const wrap = el("div", "dh-tabbody dh-split");
        const leftPane = el("div", "dh-split-L");
        const rightPane = el("div", "dh-split-R");
        // What the panes show, for the hub's footnote (#14590). dataAt: the date of an offline copy.
        const report = (status, dataAt = null) => {
          wrap.tabOutcome = { status, error: null, at: Date.now(), dataAt, offlineCopy: dataAt != null, hasData: status === "ready" };
          if (onOutcome) onOutcome(wrap);
        };
        // The session list is loading or failed: neither says the session has no telemetry (#14533).
        let waiting = null;
        const showPickerState = (status, node) => {
          tray = [];
          clearTelemetryBody(leftPane, rightPane);
          rightPane.appendChild(node);
          report(status);
        };
        leftPane.appendChild(buildPicker(function (meta) {
          renderTelemetryBody(meta, leftPane, rightPane, report);
          invalidateOther("telemetry");
        }, abortStaleLanes,
          () => showPickerState("unavailable", emptyMsg(PICK_FAIL_MSG)),
          (changed) => {
            if (changed) invalidateOther("telemetry");
            if (sel.sessionKey === null) showPickerState("loading", waiting = spinner());
          }));
        wrap.appendChild(leftPane);
        wrap.appendChild(rightPane);
        // No session yet: the picker is still loading its first lists, and answers through onPick or onFail.
        // The lists can answer after the player left this tab, and the picker paints only an attached
        // box: a node still on its first spinner then is stale, so the hub rebuilds it on return.
        Object.defineProperty(wrap, "nextFlipAt", { get: () => listCancelled === rightPane || waiting && rightPane.firstChild === waiting
          && (sel.sessionKey !== null || leftPane.textContent.includes("no data")) ? 0 : undefined });
        if (sel.sessionKey === null) showPickerState("loading", waiting = spinner()); else renderTelemetryBody(sel.meta, leftPane, rightPane, report);
        return wrap;
      });
    }

    let driverGen = 0;
    let listCancelled = null;           // the right pane whose driver list was cancelled off screen
    const MAX_LANES = 6;
    const PICK_FAIL_MSG = "Couldn't load telemetry. Check your connection and retry.";
    let tray = [];
    function trayHas(num, sk) { return tray.some(function (e) { return e.d.num === num && e.sessionKey === sk; }); }
    function trayToggle(d, meta) {
      const sk = meta.sessionKey;
      const i = tray.findIndex(function (e) { return e.d.num === d.num && e.sessionKey === sk; });
      if (i !== -1) { tray.splice(i, 1); return true; }
      if (tray.length >= MAX_LANES) return false;
      tray.push({ d: d, sessionKey: sk, meetingKey: meta.meetingKey, sessionLabel: sessionShort(meta),
                  sessionName: meta.name || meta.type || "Session", circuit: meta.circuit });
      return true;
    }
    // The lanes overlay on ONE track map, so they must be the same circuit. A
    // session switch WITHIN a meeting is the cross-session flow (race vs quali);
    // switching to a different Grand Prix drops the now-mismatched lanes.
    function pruneTrayToMeeting(meta) {
      if (!meta || meta.meetingKey == null) return;
      tray = tray.filter(function (e) { return e.meetingKey == null || e.meetingKey === meta.meetingKey; });
    }
    function clearTelemetryBody(leftPane, rightPane) {
      ++driverGen;
      ++telGen;
      abortStaleLanes();   // a pick mid-COMPARE: the next request must not queue behind the old lanes
      // Keep the picker (first child of leftPane); remove everything appended after it
      while (leftPane.children.length > 1) leftPane.removeChild(leftPane.lastChild);
      clear(rightPane);
    }
    function renderTelemetryBody(meta, leftPane, rightPane, report) {
      clearTelemetryBody(leftPane, rightPane);
      const myDriverGen = driverGen;
      if (meta) pruneTrayToMeeting(meta);   // drop lanes from a different circuit
      if (!meta || meta.sessionKey == null) { tray = []; rightPane.appendChild(emptyMsg(NO_TELEM_MSG)); report("empty"); return; }
      const stale = DataTabUtils.staleTracker();
      rightPane.appendChild(spinner());
      report("loading");

      F1API.sessionDrivers(meta.sessionKey).then(function (drivers) {
        if (myDriverGen !== driverGen) return;
        // Session info → left pane
        const info = el("div", "dh-livecard");
        const title = el("div", "dh-live-title");
        title.appendChild(el("span", null, meta.name || meta.type || "Session"));
        if (meta.type && meta.type !== meta.name) title.appendChild(el("span", "dh-live-type", meta.type));
        info.appendChild(title);
        const place = F1API.placeLabel(meta.circuit, meta.country, " · ");
        if (place) info.appendChild(el("div", "dh-live-sub", place));
        // Two short lines — a single long ·-joined string was clipped mid-word
        // in the narrow split pane ("drag chart to .").
        info.appendChild(el("div", "dh-live-sub",
          "Compare up to " + MAX_LANES + " fastest laps. The first driver is the reference."));
        info.appendChild(el("div", "dh-live-sub",
          "Speed, Pedals and Gears show every driver. Switch SESSION to compare race and qualifying."));
        leftPane.appendChild(info);

        clear(rightPane);

        drivers = (drivers || []).filter(function (d) { return d && d.num != null; });
        if (!drivers.length) { rightPane.appendChild(emptyMsg(NO_TELEM_MSG)); report("empty", stale.since()); return; }

        const chipByNum = {};
        const pick = el("div", "dh-driverpick");
        const detail = el("div", "dh-telem-detail");

        const notice = el("div", "dh-live-sub");
        const removeButtons = [], laneChips = [];
        notice.setAttribute("role", "status");
        function selectionChanged() {
          notice.textContent = "";
          // A changed tray supersedes both outcomes of the pending lap load.
          ++telGen;
          abortStaleLanes();
          syncChips();
        }
        function syncChips() {
          removeButtons.length = laneChips.length = 0;
          drivers.forEach(function (d) {
            const selected = trayHas(d.num, meta.sessionKey);
            chipByNum[d.num].classList.toggle("active", selected);
            Dom.paintPressed(chipByNum[d.num], selected);
          });
          clear(detail);
          if (tray.length === 0) {
            detail.appendChild(emptyMsg("Select one driver to view a fastest lap. Select a second to compare; the first driver is the reference."));
            return;
          }
          const badges = tray.some(e => e.sessionKey !== tray[0].sessionKey);
          const summary = el("div", "dh-livecard");
          summary.dataset.hubPart = "lanes";
          summary.appendChild(el("h3", "dh-section", tray.length === 1 ? "SELECTED DRIVER" : "COMPARE DRIVERS (" + tray.length + ")"));
          const laneCols = laneColors(tray);
          tray.forEach(function (e, i) {
            const row = el("div", "dh-row");
            const chip = el("span", "dh-codechip", dcode(e.d));
            const col = laneCols[i];
            chip.style.background = cssColor(col);
            chip.style.color = textColorOn(col);
            chip.tabIndex = -1; laneChips.push(chip);
            row.appendChild(chip);
            row.appendChild(el("span", "dh-name", e.d.name || "—"));
            row.appendChild(el("span", "dh-tsect", laneRole(i)));
            if (badges) {
              row.appendChild(el("span", "dh-lane-ses", e.sessionLabel || e.sessionName));
            }
            const name = (e.d.name || dcode(e.d)) + " " + (e.sessionLabel || e.sessionName);
            // Move the whole session-specific lap. Inserting at 1 keeps the reference fixed.
            for (let target = 0; target < Math.min(i, 2); target++) {
              const role = target === 0 ? "reference" : "comparison";
              const promote = el("button", "dh-tbtn", target === 0 ? "Make ref" : "Make 2nd");
              promote.type = "button";
              promote.title = "Make " + name + " the " + role;
              promote.setAttribute("aria-label", promote.title);
              promote.addEventListener("click", function () {
                tray.splice(target, 0, ...tray.splice(i, 1));
                selectionChanged();
                notice.textContent = name + " is now the " + role + ".";
                laneChips[target].focus();
              });
              row.appendChild(promote);
            }
            const rm = el("button", "dh-lane-x", "×");
            removeButtons.push(rm);
            rm.type = "button"; rm.title = "Remove " + name;
            rm.setAttribute("aria-label", rm.title);
            rm.addEventListener("click", function () {
              tray.splice(i, 1);
              selectionChanged();
              const next = removeButtons[Math.min(i, tray.length - 1)];
              (next || chipByNum[e.d.num] || pick.firstChild).focus();
            });
            row.appendChild(rm);
            summary.appendChild(row);
          });
          if (tray.length > 1) {
            summary.appendChild(el("div", "dh-live-sub",
              "“Make ref” sets the reference lap. In Charts, open Drivers to filter the graph and map." +
              (tray.length > 2 ? " “Make 2nd” sets the default rival. VS switches rivals for the chart and Braking Zone Duel." : "")));
          }
          const loadBtn = el("button", "dh-livebtn");
          loadBtn.dataset.hubPart = "traces";
          loadBtn.textContent = tray.length === 1 ? "LOAD FASTEST LAP" : "COMPARE " + tray.length + " LAPS";
          loadBtn.dataset.block = "full";   // css/data.css .dh-livebtn[data-block]
          loadBtn.type = "button";
          loadBtn.addEventListener("click", function () {
            const focus = chipByNum[tray[0].d.num] || loadBtn;
            loadTelemetrySet(tray.slice(), detail, syncChips, focus);
          });
          summary.insertBefore(loadBtn, summary.firstChild);
          if (tray.length > 1) {
            const clr = el("button", "dh-livebtn dh-lane-clear", "CLEAR SELECTION");
            clr.type = "button"; clr.dataset.block = "tight";
            clr.addEventListener("click", function () { tray = []; selectionChanged(); pick.firstChild.focus(); });
            summary.appendChild(clr);
          }
          detail.appendChild(summary);
        }

        const pickHead = el("h3", "dh-section", "SELECT DRIVERS");
        drivers.forEach(function (d) {
          const fullName = d.name || dcode(d);
          const parts = fullName.trim().split(/\s+/);
          const shortName = parts.length > 1 ? parts[parts.length - 1] : fullName;
          // The surname in its own span: a phone shows the code alone (css/data.css), and aria-label keeps the full name.
          // .dh-dchip is inline-flex, which strips each part's edge spaces ("NOR· NORRIS", #14168): the chip's gap
          // spaces the parts on screen; the code's trailing space only keeps textContent "NOR · Norris".
          const b = el("button", "dh-dchip", dcode(d) + " ");
          b.appendChild(el("span", null, "· " + shortName));
          b.type = "button";
          b.style.borderColor = cssColor(driverColor(d));
          b.setAttribute("aria-label", "Select " + fullName);
          b.addEventListener("click", function () {
            if (trayToggle(d, meta)) selectionChanged();
            else notice.textContent = "Limit of " + MAX_LANES + " laps reached. Remove a lap before adding " + fullName + ".";
          });
          chipByNum[d.num] = b;
          pick.appendChild(b);
        });

        syncChips();
        // Driver chips → left pane; chart detail → right pane
        leftPane.appendChild(pickHead);
        leftPane.appendChild(notice);
        leftPane.appendChild(pick);
        rightPane.appendChild(detail);
        report("ready", stale.since());
      }, function (err) {
        if (myDriverGen !== driverGen) return;
        if (err && err.cancelled) {   // another tab's F1API.cancelAll(): nothing failed (#15377)
          if (!ctx.isOpen()) return;
          if (rightPane.isConnected) renderTelemetryBody(meta, leftPane, rightPane, report);
          else listCancelled = rightPane;   // off screen: rebuilt on return
          return;
        }
        clear(rightPane);
        const failure = el("div", "dh-error");
        failure.setAttribute("role", "status");
        failure.setAttribute("data-state", "failed");
        failure.appendChild(el("div", "dh-error-msg", "Couldn't load telemetry drivers. Try again."));
        const retry = el("button", "dh-retry", "RETRY");
        retry.type = "button";
        retry.addEventListener("click", function () { renderTelemetryBody(meta, leftPane, rightPane, report); });
        failure.appendChild(retry);
        rightPane.appendChild(failure);
        report("unavailable");
      });
    }

    // Stints + pits for the primary lane. Optional: a failure is an empty panel, never a failed load.
    function fetchExtras(sessionKey, num) {
      return Promise.all([
        F1API.stints(sessionKey, num).catch(function () { return []; }),
        F1API.pits(sessionKey, num).catch(function () { return []; })
      ]);
    }

    // fetch one driver's fastest-lap bundle (extras = stints + pits for primary)
    function fetchDriverTel(sessionKey, d, withExtras) {
      return F1API.fastestLap(sessionKey, d.num).then(function (lap) {
        if (!lap || !lap.dateStart) return { d: d, lap: null };
        const start = lap.dateStart;
        const dur = lap.lapDuration || 90;
        const ms = Date.parse(start);
        const paddedStart = isFinite(ms) ? new Date(ms - 1500).toISOString() : start;
        const end = isFinite(ms) ? new Date(ms + dur * 1000 + 1500).toISOString() : start;
        const jobs = [
          // These two ARE the telemetry view. A rejected request is a failed
          // load, while a fulfilled [] is a valid "not published" answer.
          F1API.carData(sessionKey, d.num, paddedStart, end, start),
          F1API.locationData(sessionKey, d.num, paddedStart, end)
        ];
        if (withExtras) jobs.push(fetchExtras(sessionKey, d.num));
        return Promise.all(jobs).then(function (res) {
          const extras = res[2] || [[], []];
          // CLIP BACK TO THE LAP. The window above overshoots by 1.5s so the last
          // samples of the lap are certainly returned, but that tail must not be
          // drawn: it is ~100m of extra track past the line, and how much of it
          // there is depends on what the driver did NEXT. In a race they stay flat
          // out down the straight; in qualifying they lift for an in-lap and can
          // reach the pit entry, which spurs off the circuit, stretches the map's
          // x/y bounds and rescales everything — the same track, drawn as a
          // different shape in one session than the other.
          const loc = DataTelemetryModel.clipLocations(DataTelemetryModel.dropStrays(res[1] || []), ms, ms + dur * 1000);
          return { d: d, lap: lap, car: DataTelemetryModel.clipCar(res[0], dur), loc: loc,
                   nativeCar: res[0], nativeLoc: res[1], stints: extras[0], pits: extras[1], extras: !!withExtras };
        });
      });
    }

    let releaseFilterEscape;
    let telGen = 0;
    let telLanes = 0;                   // lane fetches in flight (loadTelemetrySet): what closeTelemPopup(true) aborts
    // Changing GP / YEAR / SESSION inside TELEMETRY (M24 only covered LEAVING the tab):
    // the lanes of a COMPARE still fetching sit ahead of the picker's next request
    // in F1API's serialized OpenF1 lane, so the new driver list waited out tens of
    // seconds of work nobody will render. telGen goes first so the lanes' rejections
    // are ignored, not painted as a failed lap.
    function abortStaleLanes() {
      if (!telLanes) return false;
      ++telGen;
      F1API.cancelAll();
      return true;
    }
    let telView = null;                 // the live telemetry view (for animation cleanup)
    let telemPopup = null;              // the full-screen player popup <dialog>
    let telemReturnFocus = null;

    function stopTelAnim() {
      if (telView) {
        pauseAnim(telView);
        if (telView.replay) telView.replay.dispose();
        if (telView._ro) { telView._ro.disconnect(); telView._ro = null; }
        // Drop the reference too: the view holds canvases, offscreen bases and
        // every lane's sample arrays, and a stopped view is never resumed — a
        // new one is assigned on the next lap load.
        telView = null;
      }
    }

    // `leavingTab === true` (hub showTab; a click handler passes an Event, never
    // true): a COMPARE still fetching is aborted too, so the next tab does not
    // queue behind it in F1API's serialized OpenF1 lane (M24). Returns true when
    // it aborted anything, so the hub drops this tab's now half-failed node.
    // `false`: the hub repaints this same tab (TELEMETRY tapped again), so a lap load
    // in flight is still wanted and must land, or its spinner never ends (#15377).
    function closeTelemPopup(leavingTab) {
      if (leavingTab !== false) ++telGen;   // a lap load in flight must not resurrect the popup after close
      download?.detach();   // the run itself goes on while the hub is open
      releaseFilterEscape?.();
      releaseFilterEscape = null;
      const restore = telemPopup ? telemReturnFocus : null;
      stopTelAnim();
      if (telemPopup) {
        // Null the tracker FIRST: close() fires the dialog's close event, whose
        // listener re-enters here — with telemPopup already null that pass is a
        // no-op, which is what makes cancel/close/backdrop all safe to overlap.
        const node = telemPopup;
        telemPopup = null;
        if (node.open) { try { node.close(); } catch (_) {} }
        if (node.parentNode) node.parentNode.removeChild(node);
      }
      telemReturnFocus = null;
      if (restore && restore.isConnected && restore.focus) restore.focus();
      if (leavingTab !== true || !(telLanes || contextPending())) return false;   // + lap context (#9471)
      F1API.cancelAll();
      return true;
    }

    function openTelemPopup(tels, returnFocus) {
      closeTelemPopup();
      telemReturnFocus = (returnFocus && returnFocus.isConnected)
        ? returnFocus : document.activeElement;
      // A REAL <dialog>, not a div claiming role=dialog: showModal() gives the
      // top layer, focus containment, inert background and Escape for free —
      // the platform asserts the role and aria-modal, so neither is written.
      const overlay = el("dialog", "dh-tpopup");
      overlay.setAttribute("aria-labelledby", "dh-tpopup-title");

      // fit-managed: SheetShape scans this class alongside .sheet, so a short
      // window at high UI SIZE shrinks the popup instead of starving the trace.
      const card = el("div", "dh-tpopup-card fit-managed");

      // Header: driver name(s) + session context + close button
      const hdr = el("div", "dh-tpopup-hdr");
      const titleEl = el("div", "dh-tpopup-title");
      titleEl.id = "dh-tpopup-title";
      const dupName = DataTabUtils.countsByDriver(tels);
      const oneSession = tels.every(t => t.sessionKey === tels[0].sessionKey);
      const label = tels.length > 2 ? "Compare " + tels.length + " laps" : tels.map(function (t) {
        return (t.d.name || dcode(t.d)) + DataTabUtils.sessionSuffix(dupName, t.d.num, t.sessionLabel);
      }).join(" vs ");
      titleEl.appendChild(el("span", null, label));
      // The LANES' session, not the one picked now: the tray keeps a
      // meeting's lanes across a session switch.
      const laneSes = tels[0] && tels[0].sessionName;
      if (sel.meta && oneSession) {
        const same = !laneSes || laneSes === (sel.meta.name || sel.meta.type);
        const sub = [laneSes || sel.meta.name || sel.meta.type, same ? sel.meta.circuit || sel.meta.country : null].filter(Boolean).join(" · ");
        if (sub) titleEl.appendChild(el("span", "dh-tpopup-sub", sub));
      } else if (sel.meta) {
        const sub = [sel.meta.circuit || sel.meta.country].filter(Boolean).join(" · ");
        if (sub) titleEl.appendChild(el("span", "dh-tpopup-sub", sub + " · cross-session"));
      }
      hdr.appendChild(titleEl);
      const closeBtn = el("button", "dh-close", "✕");
      closeBtn.type = "button";
      closeBtn.id = "dh-tpopup-close";
      overlay.setAttribute("data-esc-close", closeBtn.id);
      // autofocus: showModal's focusing steps then GUARANTEE initial focus here,
      // instead of racing whatever the async body build makes focusable first.
      closeBtn.autofocus = true;
      closeBtn.setAttribute("aria-label", "Close telemetry");
      closeBtn.addEventListener("click", closeTelemPopup);
      hdr.appendChild(closeBtn);
      card.appendChild(hdr);

      const body = el("div", "dh-tpopup-body");
      body.appendChild(spinner());
      card.appendChild(body);
      overlay.appendChild(card);

      // Close on backdrop click — the dialog element is styled full-viewport
      // (the scrim IS the element, css/data.css), so a press outside the card
      // targets the dialog itself.
      overlay.addEventListener("pointerdown", function (e) {
        if (e.target === overlay) closeTelemPopup();
      });
      // Escape arrives as `cancel`; route it through the real teardown (a bare
      // native close would leak the animation, the ResizeObserver and an
      // in-flight lap load — see closeTelemPopup). `close` is the backstop for
      // any other native close path; re-entry is a no-op by construction.
      function dismissFilter() {
        const filter = overlay.querySelector('[aria-controls="dh-driver-panel"]');
        if (filter?.getAttribute("aria-expanded") !== "true") return false;
        filter.click();
        filter.focus();
        return true;
      }
      overlay.addEventListener("cancel", function (e) {
        e.preventDefault();
        if (!dismissFilter()) closeTelemPopup();
      });
      overlay.addEventListener("close", function () {
        if (telemPopup === overlay) closeTelemPopup();
      });

      const host = document.getElementById("datahub") || document.body;
      host.appendChild(overlay);
      telemPopup = overlay;
      overlay.showModal();
      if (typeof window !== "undefined") releaseFilterEscape = window.TopModal?.claimEscape?.(dismissFilter);
      closeBtn.focus();

      // Build after layout so clientWidth measurements are real
      setTimeout(function () {
        if (telemPopup !== overlay) return;
        const tracks = typeof Tracks !== "undefined" ? Tracks.LIST : [];
        const id = sel.meta && typeof DataRealRaceScript !== "undefined"
          ? DataRealRaceScript.trackIdFor(sel.meta, tracks, { exact: true }) : null;
        const index = id ? tracks.findIndex((track) => track.id === id) : -1;
        const track = tracks[index];
        const build = () => {
          if (telemPopup !== overlay) return;
          clear(body);
          buildTelemetryView(body, tels, hdr, track);
        };
        if (track?._metaOnly && loadCircuit) loadCircuit(index).then(build, build);
        else build();
      }, 0);
    }

    function loadTelemetrySet(lanes, detail, syncChips, returnFocus) {
      const myGen = ++telGen;
      stopTelAnim();
      if (!lanes.length) {
        if (syncChips) syncChips();
        return;
      }
      clear(detail);
      detail.appendChild(spinner());
      Promise.all(lanes.map(function (e, i) {
        telLanes++;
        // The lane count drops inside this ONE then-stage (both arms), not a
        // trailing .finally(): that is an extra microtask hop per lane, and the
        // popup then opens one tick later than the harness drains for.
        return fetchDriverTel(e.sessionKey, e.d, i === 0).then(function (tel) {
          telLanes--;
          tel.sessionKey = e.sessionKey; tel.sessionLabel = e.sessionLabel; tel.sessionName = e.sessionName; tel.circuit = e.circuit;
          return tel;
        }, function (err) { telLanes--; throw err; });
      }))
        .then(function (tels) {
          if (myGen !== telGen) return;
          // The view's primary is the first lane WITH car data (telemetry-view
          // buildTelemetryView), not tray[0]: when tray[0] has no lap, fetch the
          // extras for the lane that takes its place, else its stint panel is blank.
          // The common case opens synchronously, as before (the harness's tick count).
          const primary = tels.find(function (t) { return t.car && t.car.length; });
          const open = function () {
            if (myGen !== telGen) return;
            if (syncChips) syncChips();
            openTelemPopup(tels, returnFocus);
          };
          if (!primary || primary.extras) return open();
          telLanes++;
          return fetchExtras(primary.sessionKey, primary.d.num).then(function (extras) {
            telLanes--;
            primary.stints = extras[0]; primary.pits = extras[1]; primary.extras = true;
            open();
          });
        }, function (err) {
          if (myGen !== telGen) return;
          clear(detail);
          let msg = "Couldn't load telemetry.";
          if (DataTabUtils.liveLockout(err)) msg = DataTabUtils.LOCKOUT_TITLE + " — " + DataTabUtils.LOCKOUT_MSG;
          const failure = el("div", "dh-error");
          failure.setAttribute("role", "status");
          failure.setAttribute("data-state", "failed");
          failure.appendChild(el("div", "dh-error-msg", msg));
          const retry = el("button", "dh-retry", "RETRY");
          retry.type = "button";
          retry.addEventListener("click", function () {
            loadTelemetrySet(lanes, detail, syncChips, returnFocus);
          });
          failure.appendChild(retry);
          detail.appendChild(failure);
          const backBtn = el("button", "dh-livebtn", "BACK");
          backBtn.dataset.block = "full";
          backBtn.addEventListener("click", function() { if (syncChips) syncChips(); });
          detail.appendChild(backBtn);
        });
    }

    return { loadTelemetry, closeTelemPopup, stopDownload: function () { download?.stop(); } };
  }

  return { create };
})();
Object.freeze(DataTelemetry);
