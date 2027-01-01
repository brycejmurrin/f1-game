/* Apex 26 — Data Hub session picker and the shared YEAR / GP / SESSION selection. RESULTS, LIVE,
   TELEMETRY and WATCH & DRIVE read one `sel`; inside OpenF1's live window the latest session falls
   back to the stored copy. Split out of js/data/hub.js (#7932 member 1); hub.js creates it once. */
const DataSessionSelect = (function () {
  "use strict";

  // deps: state/gen are the hub's per-tab node and generation tables (invalidateOther drops
  // siblings); isOpen/activeTab read the hub's live state; cancelRealRace retires WATCH work.
  function create(deps) {
    const { state, gen, isOpen, activeTab, cancelRealRace } = deps;
    const el = Dom.el;
    const { clear } = DataTabUtils;
    // Per call, not at boot: the one list EXPORT also reads (DataTabUtils.openf1Years, #11694 S3).
    const apiYears = DataTabUtils.openf1Years;
    const sel = { year: null, meetingKey: null, sessionKey: null, meta: null, selAt: 0, pinned: false };
    let selectionPending = null;
    let selectionGen = 0;           // explicit picker intent, shared across tab instances
    const SESSION_STALE_MS = 120 * 1000;
    const SESSION_TABS = ["live", "telemetry", "results", "race"];
    let lockoutAt = 0;              // when latestSession() last met OpenF1's live window

    // latestSession(0) bypasses the cache, and the transport never serves a
    // stale copy on 401/403. Inside OpenF1's live window that rejected every
    // session tab: fall back to the stored latest session (any age) so the
    // picker and cached sessions still work, and flag the lockout for the card.
    function latestOrCached() {
      return F1API.latestSession(0).then(function (ses) {
        lockoutAt = 0;
        return ses;
      }, function (err) {
        if (!DataTabUtils.liveLockout(err)) throw err;
        lockoutAt = Date.now();
        Log.info("data", "latest session locked out (HTTP " + err.status + "); cached picker");
        return F1API.latestSession(Infinity).then(null, function () { return null; });
      });
    }

    // Drop the tabs still painted for the session `sel` just left. No generation bump (unlike
    // invalidateOther): a load in flight reads `sel` when it builds, so it must be let land.
    function dropMoved(except) {
      SESSION_TABS.forEach(function (id) { if (id !== except) state[id] = null; });
    }

    // `tab` is the tab this load belongs to: the hub shows a tab before it loads it.
    function ensureSession(force, tab = activeTab()) {
      if (selectionPending) return selectionPending.then(() => selectionPending ? ensureSession(force, tab) : sel.meta);
      const have = sel.sessionKey !== null;
      const fresh = have && sel.selAt && (Date.now() - sel.selAt) < SESSION_STALE_MS;
      // A pin is an explicit user pick (buildPicker) — it outranks force, which
      // only means "my cached view went stale": LIVE re-entry must not trample a
      // pinned historic session (and the telemetry tab with it) with whatever
      // latestSession() returns. Pending/failed year and meeting picks also keep
      // their explicit intent until the picker resolves a replacement session.
      if (sel.pinned) return Promise.resolve(sel.meta);
      if (have && !force && fresh) return Promise.resolve(sel.meta);
      const mySelection = selectionGen;
      return latestOrCached().then(function (ses) {
        // A YEAR/GP change is explicit intent even while its own request has not
        // pinned a session yet. An older latest response cannot replace it.
        if (mySelection !== selectionGen || sel.pinned) return sel.meta;
        if (ses && ses.sessionKey != null) {
          const moved = ses.sessionKey !== sel.sessionKey;
          // The player left `tab` for another session tab, already painted for `sel`. Moving `sel`
          // now would leave its picker and body on the old session, so discard this load instead:
          // `tab` asks again on return.
          const shown = activeTab();
          if (moved && have && shown !== tab && SESSION_TABS.includes(shown) && state[shown] && state[shown].node) {
            gen[tab] = (gen[tab] || 0) + 1;
            if (state[tab] && state[tab].status === "failed") state[tab] = null;   // a discarded RETRY: no old error card on return
            return sel.meta;
          }
          if (moved) dropMoved(tab);
          sel.meta = ses;
          sel.sessionKey = ses.sessionKey;
          sel.meetingKey = ses.meetingKey;
          sel.year = ses.year || apiYears()[0];
          sel.selAt = Date.now();
        } else if (!sel.pinned) {
          sel.meta = null;
          sel.sessionKey = null;
          sel.meetingKey = null;
          sel.selAt = 0;
          // Off-season / empty latest: keep RESULTS' year pills usable. Leaving
          // year null made buildPicker call meetings(null) → ?year=null.
          if (sel.year == null) sel.year = apiYears()[0];
        }
        return sel.meta;
      });
    }

    // Force the sibling session-tab to re-render for a newly picked session.
    function invalidateOther(except) {
      ["live", "telemetry", "results"].forEach(function (id) {
        if (id !== except) { state[id] = null; gen[id] = (gen[id] || 0) + 1; }
      });
    }

    function setSelectOptions(selectEl, opts, selectedVal) {
      clear(selectEl);
      let title = "";
      opts.forEach(function (o) {
        const op = el("option", null, o.label);
        op.value = String(o.value);
        if (String(o.value) === String(selectedVal)) { op.selected = true; title = o.label; }
        selectEl.appendChild(op);
      });
      if (title) selectEl.title = title; else selectEl.removeAttribute("title");
    }

    // Clearing an explicit pick synchronously retires the previous body (including
    // TELEMETRY's COMPARE requests) before asking for replacement metadata.
    // onChange is the cancellation fallback if that body is already detached.
    function buildPicker(onPick, onChange, onFail, onPending) {
      let pickerGen = 0;
      const initialSessionKey = sel.sessionKey;
      const box = el("div", "dh-picker");
      const yearRow = el("div", "dh-pick-years");
      apiYears().forEach(function (y) {
        const b = el("button", "dh-pill" + (y === sel.year ? " active" : ""), String(y));
        b.type = "button";
        b.addEventListener("click", function () {
          if (y === sel.year) return;
          ++selectionGen;
          cancelRealRace();
          sel.year = y; sel.meetingKey = null;
          if (!emptySelection(true, true) && onChange) onChange();
          for (let i = 0; i < yearRow.children.length; i++) {
            yearRow.children[i].classList.toggle("active", yearRow.children[i] === b);
          }
          awaitSelection(loadGPs(true));
        });
        yearRow.appendChild(b);
      });
      box.appendChild(yearRow);

      const fieldsRow = el("div", "dh-pick-fields");

      const gpField = el("label", "dh-pick-field");
      gpField.appendChild(el("span", "dh-pick-label", "GRAND PRIX"));
      const gpSel = el("select", "dh-pick-select");
      gpField.appendChild(gpSel);
      fieldsRow.appendChild(gpField);

      const sesField = el("label", "dh-pick-field");
      sesField.appendChild(el("span", "dh-pick-label", "SESSION"));
      const sesSel = el("select", "dh-pick-select");
      sesField.appendChild(sesSel);
      fieldsRow.appendChild(sesField);

      box.appendChild(fieldsRow);
      const pickerError = el("div");
      pickerError.setAttribute("data-role", "picker-error");
      pickerError.setAttribute("role", "status");
      pickerError.hidden = true;
      box.appendChild(pickerError);

      let sesIndex = {};
      function ph(s, t) { setSelectOptions(s, [{ value: "", label: t }], ""); }
      // An explicit empty year/meeting is still the player's selection. Clear
      // the old session body and keep sibling tabs from reverting to latest.
      function emptySelection(userChanged, pending) {
        if (!userChanged) return false;
        sel.meta = null; sel.sessionKey = null; sel.selAt = 0;
        sel.pinned = true;
        if (isOpen() && box.isConnected !== false) {
          if (pending && onPending) onPending(true);
          else onPick(null);
          return true;
        }
        return false;
      }
      // A pick made here and answered after the player left this tab must not
      // call onPick: its invalidateOther would bump the generation of the tab now
      // loading and leave it spinning forever. But `sel` already moved, so drop
      // the OTHER session tabs' cached nodes (this one included) — otherwise a
      // return within MAX_AGE shows this picker stuck on "loading…" over the old
      // session's body. The first fill (userChanged false) still runs on a box
      // its tab has not attached yet.
      function detached(userChanged) {
        if (!userChanged || box.isConnected !== false) return false;
        invalidateOther(activeTab());
        return true;
      }

      gpSel.addEventListener("change", function () {
        ++selectionGen;
        cancelRealRace();
        sel.meetingKey = gpSel.value ? Number(gpSel.value) : null;
        if (!emptySelection(true, true) && onChange) onChange();
        awaitSelection(loadSessions(true));
      });
      sesSel.addEventListener("change", function () {
        if (!sesSel.value) return;
        const m = sesIndex[sesSel.value];
        if (!m) return;
        ++selectionGen;
        cancelRealRace();
        sel.sessionKey = m.sessionKey; sel.meta = m; sel.pinned = true;
        onPick(m);
      });

      // OpenF1 reuses meeting_name for testing + calendar weekends (two
      // "Pre-Season Testing", two "Bahrain Grand Prix"). Append circuit when it
      // is not already in the name; when that still collides, append YYYY-MM-DD.
      function meetingPickerOptions(ms) {
        const base = ms.map(function (m) {
          let label = m.name || m.circuit || "Round";
          if (m.circuit && label.indexOf(m.circuit) < 0) label += " · " + m.circuit;
          return label;
        });
        const counts = Object.create(null);
        for (let i = 0; i < base.length; i++) counts[base[i]] = (counts[base[i]] || 0) + 1;
        return ms.map(function (m, i) {
          let label = base[i];
          if (counts[label] > 1 && m.dateStart) {
            label += " · " + String(m.dateStart).slice(0, 10);
          }
          return { value: m.meetingKey, label: label };
        });
      }

      function awaitSelection(work) {
        // Settle on a throw too: a rejected pick left ensureSession() rejecting until reload (#9045 C2).
        const done = function () { if (selectionPending === pending) selectionPending = null; };
        const pending = Promise.resolve(work).then(done, function (err) {
          Log.warn("data", "session pick failed: " + (err && err.message || err));
          done();
        });
        selectionPending = pending;
      }

      function loadGPs(userChanged) {
        const myGen = ++pickerGen, mySelection = selectionGen;
        clear(pickerError);
        pickerError.hidden = true;
        ph(gpSel, "loading…"); ph(sesSel, "—");
        return F1API.meetings(sel.year).then(function (ms) {
          if (myGen !== pickerGen || mySelection !== selectionGen) return;
          if (!ms.length) {
            if (emptySelection(userChanged)) { detached(userChanged); ph(gpSel, "no data"); return; }
            if (initialSessionKey === null && isOpen() && box.isConnected !== false) onPick(sel.meta);
            detached(userChanged); ph(gpSel, "no data"); return;
          }
          // The LATEST MEETING THAT HAS STARTED, not the year's last entry: the
          // current season lists every future round, and defaulting to December's
          // Abu Dhabi showed "not published" in every tab.
          if (sel.meetingKey === null) {
            const now = Date.now(), started = ms.filter(function (m) { const t = Date.parse(m.dateStart); return !(t > now); });
            sel.meetingKey = (started.length ? started[started.length - 1] : ms[0]).meetingKey;
          }
          setSelectOptions(gpSel, meetingPickerOptions(ms), sel.meetingKey);
          return loadSessions(userChanged);
        }, function () {
          if (myGen !== pickerGen || mySelection !== selectionGen) return;
          if (detached(userChanged)) return;
          ph(gpSel, "error");
          if (onFail && sel.sessionKey === null) onFail();   // no session body to keep: say the load failed, not "no classification"
          retryPicker("Grand Prix", function () { return loadGPs(userChanged); });
        });
      }

      function loadSessions(userChanged) {
        const myGen = ++pickerGen, mySelection = selectionGen;
        clear(pickerError);
        pickerError.hidden = true;
        ph(sesSel, "loading…");
        return F1API.sessionsForMeeting(sel.meetingKey).then(function (ss) {
          if (myGen !== pickerGen || mySelection !== selectionGen) return;
          if (!ss.length) {
            if (emptySelection(userChanged)) { detached(userChanged); ph(sesSel, "no data"); return; }
            if (initialSessionKey === null && isOpen() && box.isConnected !== false) onPick(sel.meta);
            detached(userChanged); ph(sesSel, "no data"); return;
          }
          sesIndex = {};
          ss.forEach(function (s) { sesIndex[s.sessionKey] = s; });
          if (sel.sessionKey === null) {
            // The race once it has started; before that (a Friday of the current
            // weekend) the latest session that has, so RESULTS and WATCH open on
            // data rather than "no classification yet" (hunt #5694 B4).
            const now = Date.now(), begun = function (s) { const t = Date.parse(s.dateStart); return !(t > now); };
            // By name first: OpenF1 types the Sprint "Race" too (#15377).
            const race = ss.filter(function (s) { return (s.name || s.type || "").toLowerCase() === "race"; });
            const startedRace = race.filter(begun), started = ss.filter(begun);
            const def = startedRace.length ? startedRace[startedRace.length - 1]
              : started.length ? started[started.length - 1]
              : race.length ? race[race.length - 1] : ss[ss.length - 1];
            sel.sessionKey = def.sessionKey; sel.meta = def;
          }
          setSelectOptions(sesSel, ss.map(function (s) {
            return { value: s.sessionKey, label: s.name || s.type || "Session" };
          }), sel.sessionKey);
          if (userChanged) sel.pinned = true;
          sel.selAt = Date.now();
          if (detached(userChanged)) return;
          // Another tab's detached picker may have filled shared metadata first;
          // this view still started empty and needs its own initial body paint.
          if (userChanged || (initialSessionKey === null && isOpen() && box.isConnected !== false)) onPick(sel.meta);
        }, function () {
          if (myGen !== pickerGen || mySelection !== selectionGen) return;
          if (detached(userChanged)) return;
          ph(sesSel, "error");
          if (onFail && sel.sessionKey === null) onFail();
          retryPicker("session", function () { return loadSessions(userChanged); });
        });
      }

      function retryPicker(label, retry) {
        clear(pickerError);
        pickerError.hidden = false;
        pickerError.appendChild(el("span", "dh-error-msg", "Couldn't load the " + label + " list. Try again."));
        const button = el("button", "dh-retry dh-picker-retry", "RETRY");
        button.type = "button";
        button.setAttribute("aria-label", I18n.t("hub.retry", {list: label}, "Retry {list} list"));
        button.addEventListener("click", function () {
          if (onPending && box.isConnected !== false) onPending();
          awaitSelection(retry());
        });
        pickerError.appendChild(button);
      }

      loadGPs(false);   // reflect current selection without firing onPick
      return box;
    }

    // True while the last latestSession() call met OpenF1's live window less than `ms` ago.
    function lockedOutWithin(ms) { return !!lockoutAt && Date.now() - lockoutAt < ms; }

    return { sel, ensureSession, buildPicker, invalidateOther, lockedOutWithin };
  }

  return { create };
})();
Object.freeze(DataSessionSelect);
