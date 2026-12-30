const DataSchedule = (function () {
  "use strict";

  /* ONE INSTANT, ONE ZONE. A row shows a date and a start time; with the time
     on the viewer's local clock and the date formatted in UTC, a Las Vegas GP
     (2026-11-22 04:00Z) reads "22 Nov · 20:00 PST", a day adrift. When the
     entry has a time, both come from the same instant in the viewer's zone. A
     DATE-ONLY entry is a calendar day, not an instant: it stays in UTC, or
     UTC+13/+14 (NZ summer, Kiribati) shows every race a day late. */
  function raceInstant(r) {
    if (!r || !r.date || !r.time) return NaN;
    return Date.parse(`${r.date}T${r.time}`);
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    const dateOnly = iso.length === 10;
    const d = new Date(dateOnly ? iso + "T12:00:00Z" : iso);
    if (isNaN(d.getTime())) return iso;
    return I18n.date(d, dateOnly ? { day: "numeric", month: "short", timeZone: "UTC" }
                                  : { day: "numeric", month: "short" });
  }

  function dateLabel(r) {
    const at = raceInstant(r);
    return fmtDate(Number.isFinite(at) ? new Date(at).toISOString() : r && r.date);
  }

  // NEXT is the first race that has not finished. With a start instant that is
  // decided against the clock (a race stays NEXT for RACE_MS after lights out,
  // i.e. while it is running, red-flag stoppages included); a date-only entry falls back to the UTC day.
  // DataTabUtils.RACE_MS is read at call time: LAZY_DATA has no tab-utils -> schedule.js edge (#7932).
  const raceMs = () => DataTabUtils.RACE_MS;
  function isUpcoming(r, now) {
    if (!r || !r.date) return false;
    const at = raceInstant(r);
    if (Number.isFinite(at)) return at + raceMs() > now;
    return r.date >= new Date(now).toISOString().slice(0, 10);
  }

  // The rows came from OpenF1 (F1API.schedule: Jolpica had none for the year).
  const fromOpenF1 = (items) => !!(items && items[0] && items[0].source === "openf1");

  function nextRace(items, now) {
    for (const r of items || []) if (isUpcoming(r, now)) return r;
    return null;
  }

  const SESSION_META = Object.freeze({
    fp1: ["FP1", 60], fp2: ["FP2", 60], fp3: ["FP3", 60],
    sq: ["SQ", 45], s: ["S", 30], q: ["Q", 60], r: ["R", 120]
  });

  function weekendSessions(race) {
    if (!race) return [];
    const source = race.sessions || {};
    const out = [];
    for (const key of ["fp1", "fp2", "fp3", "sq", "s", "q", "r"]) {
      const session = source[key] || (key === "r" ? race : null);
      const startMs = raceInstant(session);
      if (!Number.isFinite(startMs)) continue;
      out.push({
        key,
        label: SESSION_META[key][0],
        startMs,
        endMs: startMs + SESSION_META[key][1] * 60 * 1000,
        est: true
      });
    }
    return out.sort(function (a, b) { return a.startMs - b.startMs; });
  }

  function countdown(ms) {
    if (!(ms > 0)) return "STARTED";
    const seconds = Math.floor(ms / 1000);
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor(seconds % 86400 / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    const secs = seconds % 60;
    if (days) return days + "d " + String(hours).padStart(2, "0") + "h " + String(minutes).padStart(2, "0") + "m";
    if (hours) return hours + "h " + String(minutes).padStart(2, "0") + "m " + String(secs).padStart(2, "0") + "s";
    return minutes + "m " + String(secs).padStart(2, "0") + "s";
  }

  // When the current NEXT stops being upcoming: a reused Schedule node must be
  // rebuilt then, or the chip sits on a finished race for the node's MAX_AGE.
  const FALLBACK_RECHECK_MS = 30 * 60 * 1000;   // a last-season fallback node is rebuilt after this
  function nextFlipAt(items, now) {
    const r = nextRace(items, now);
    if (r) {
      const at = raceInstant(r);
      return Number.isFinite(at) ? at + raceMs() : Date.parse(r.date + "T00:00:00Z") + 24 * 3600 * 1000;
    }
    // No race left: re-check hourly, never later than the next local 1 Jan 00:00 (the year flips the season).
    const d = new Date(now);
    return Math.min(now + 3600e3, new Date(d.getFullYear() + 1, 0, 1).getTime());
  }

  function bindOverflowTitle(node, text) {
    if (!node || !node.addEventListener) return;
    node.addEventListener("pointerenter", function (ev) {
      if (ev.pointerType === "touch") return;
      if (typeof matchMedia === "function" && !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
      if (node.scrollWidth > node.clientWidth + 1) node.title = text;
      else if (node.removeAttribute) node.removeAttribute("title");
    });
    node.addEventListener("pointerleave", function () {
      if (node.removeAttribute) node.removeAttribute("title");
    });
  }

  function create({ el, emptyMsg, close }) {
    function sessionTime(startMs) {
      return I18n.date(new Date(startMs), {
        weekday: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short"
      });
    }

    function motionReduced() {
      return typeof TitleFx !== "undefined" && typeof TitleFx.mode === "function" ? TitleFx.mode() === "reduce" : !!(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches)
        || (typeof document !== "undefined" && !!document.documentElement && !!document.documentElement.dataset && document.documentElement.dataset.motion === "reduce");
    }

    function keepCountdownAlive(wrap, clock, targetMs) {
      let timer = null, observer = null, disposed = false, shownMinute = null, labelledMinute = null;

      function tick() {
        const left = targetMs - Date.now();
        const minute = left > 0 ? Math.floor(left / 60000) : -1;
        if (!motionReduced() || minute !== shownMinute) {
          clock.textContent = countdown(left);
          shownMinute = minute;
        }
        if (minute !== labelledMinute) {
          clock.setAttribute("aria-label", left > 0 ? I18n.t("hub.raceStarts", {in: countdown(left)}, "Race starts in {in}") : I18n.t("hub.raceStarted", null, "Race started"));
          labelledMinute = minute;
        }
      }
      function visible() {
        if (!wrap.isConnected) return false;
        for (let n = wrap; n; n = n.parentElement) if (n.hidden) return false;
        return true;
      }
      function dispose() {
        disposed = true;
        if (timer !== null) { clearInterval(timer); timer = null; }
        if (observer) observer.disconnect();
      }
      function sync() {
        if (disposed) return;
        if (visible()) {
          if (timer === null) {
            tick();
            timer = setInterval(tick, 1000);
          }
        } else if (timer !== null) {
          clearInterval(timer);
          timer = null;
        }
      }

      clock.setAttribute("aria-live", "off");
      clock.setAttribute("role", "timer");
      tick();
      if (typeof MutationObserver === "undefined" || typeof document === "undefined") return dispose;
      observer = new MutationObserver(sync);
      // visible() reads only this node's ancestor chain, which runs through the hub: watch `hidden` and child
      // lists inside the hub, and `hidden` on the hub's own ancestors (body, html) — nothing else. Watching
      // every child list of the document ran sync() after each HUD text write for the rest of the session once
      // the hub had been opened (it keeps this node cached); watching `hidden` on the whole document did the
      // same for every HUD show/hide after the hub CLOSED, the observer living on with the cached node.
      const hub = typeof document.getElementById === "function" ? document.getElementById("datahub") : null;
      if (hub && hub !== document.documentElement) {
        observer.observe(hub, { attributes: true, attributeFilter: ["hidden"], childList: true, subtree: true });
        for (let n = hub.parentElement; n; n = n.parentElement) observer.observe(n, { attributes: true, attributeFilter: ["hidden"] });
      } else {
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["hidden"], childList: true, subtree: true });
      }
      queueMicrotask(sync);
      return dispose;
    }

    function nextTile(race, wrap) {
      const tile = el("section");
      tile.setAttribute("data-nextgp", "tile");
      const kicker = el("div", null, "NEXT GP");
      kicker.setAttribute("data-nextgp", "kicker");
      tile.appendChild(kicker);
      const name = el("h3", null, race.name || "Grand Prix");
      name.setAttribute("data-nextgp", "name");
      tile.appendChild(name);
      const place = [race.circuit, [race.locality, race.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
      if (place) {
        const venue = el("div", null, place);
        venue.setAttribute("data-nextgp", "place");
        tile.appendChild(venue);
      }

      const at = raceInstant(race);
      const clock = el("div", null, Number.isFinite(at) ? countdown(at - Date.now()) : "TIME TBC");
      clock.setAttribute("data-nextgp", "countdown");
      tile.appendChild(clock);
      // The hub owns the cached node and retires it on replacement or a stale load.
      if (Number.isFinite(at)) wrap.dispose = keepCountdownAlive(wrap, clock, at);

      const sessions = weekendSessions(race);
      if (sessions.length) {
        const list = el("div");
        list.setAttribute("data-nextgp", "sessions");
        for (const session of sessions) {
          const row = el("div");
          row.setAttribute("data-nextgp", "session");
          const label = el("span", null, session.label);
          label.setAttribute("data-nextgp", "session-label");
          row.appendChild(label);
          const time = el("time", null, sessionTime(session.startMs));
          time.setAttribute("data-nextgp", "session-time");
          row.appendChild(time);
          list.appendChild(row);
        }
        tile.appendChild(list);
      }
      return tile;
    }

    const weekendModule = () => (typeof RealWeekend === "undefined" ? null : RealWeekend);
    // THIS WEEKEND (#13594, js/race/real-weekend.js): the day's event at the real circuit, only while a real
    // race weekend is on. RealWeekend and RealRace's body load with this hub (ensureDataHub).
    function weekendCard(items, now) {
      const weekend = weekendModule(), ch = weekend && weekend.challenge(items, now, { tracks: Tracks.LIST });
      if (!ch) return null;
      const card = el("section");
      card.setAttribute("data-weekend", "card");
      const text = el("div");
      text.setAttribute("data-weekend", "text");
      const kicker = el("div", null, "THIS WEEKEND · " + ch.gpName);
      kicker.setAttribute("data-weekend", "kicker");
      text.appendChild(kicker);
      const name = el("h3", null, ch.title);
      name.setAttribute("data-weekend", "name");
      text.appendChild(name);
      const about = weekend.about(ch, Tracks.LIST.find((t) => t.id === ch.trackId).name);
      const line = el("p", "dh-live-sub", about + (ch.kind === "sprint" ? "" : " Your saved records do not change."));
      text.appendChild(line);
      card.appendChild(text);
      const go = el("button", "dh-pill active", "START");
      go.type = "button";
      go.setAttribute("aria-label", I18n.t("hub.weekendStart", { event: ch.title }, "Start {event}"));
      go.addEventListener("click", function () {
        let ok = false;
        try { ok = !!RealRace.launch(null, { weekend: ch, intro: true }); }
        catch (e) { Log.warn("data", "weekend event launch failed", e); }
        if (ok) { if (close) close(); }
        else line.textContent = I18n.t("hub.weekendFailed", null, "Could not start. Please try again.");
      });
      card.appendChild(go);
      return card;
    }

    function raceRow(r, isNext) {
      const row = el("div", "dh-race");
      if (isNext) row.classList.add("dh-race-next");
      row.appendChild(el("div", "dh-race-round", r.round != null ? `R${r.round}` : "—"));

      const main = el("div", "dh-race-main");
      const nameLine = el("div", "dh-race-name");
      nameLine.appendChild(el("span", null, r.name || "Grand Prix"));
      if (r.hasSprint) {
        const sprint = el("span", "dh-chip-sprint", "S");
        sprint.title = I18n.t("hub.sprintWeekend", null, "Sprint weekend");
        nameLine.appendChild(sprint);
      }
      if (isNext) nameLine.appendChild(el("span", "dh-chip-next", "NEXT"));
      main.appendChild(nameLine);

      const subParts = [];
      if (r.circuit) subParts.push(r.circuit);
      const place = [r.locality, r.country].filter(Boolean).join(", ");
      if (place) subParts.push(place);
      const subText = subParts.join(" · ") || "—";
      const subEl = el("div", "dh-race-sub", subText);
      // Native `title` stays painted after the row scrolls away (R1 tip over
      // R2). Attach only while the line is actually ellipsized.
      bindOverflowTitle(subEl, subText);
      main.appendChild(subEl);
      if (r.time) {
        const t = new Date(Number.isFinite(raceInstant(r)) ? raceInstant(r) : `1970-01-01T${r.time}`);
        if (!isNaN(t.getTime())) {
          main.appendChild(el("div", "dh-race-time", I18n.date(t, { hour: "2-digit", minute: "2-digit", timeZoneName: "short" })));
        }
      }
      row.appendChild(main);

      row.appendChild(el("div", "dh-race-date", dateLabel(r)));
      return row;
    }

    // ADD TO CALENDAR: one .ics for the NEXT weekend or the whole season, built from the list already
    // on screen (no fetch). The reminder lives for the tab only; VALARM is best-effort per client.
    function saveIcs(races, whole, alarmMin, season) {
      const text = DataIcs.build(races, { alarmMin, season, name: DataIcs.calName(races, whole) });
      const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
      const name = DataIcs.fileName(races, whole);
      return DataTabUtils.saveBlob(blob, name);
    }

    function icsBar(items, next) {
      const bar = el("div");
      bar.setAttribute("data-ics", "bar");
      const pick = el("select", "dh-pick-select");
      pick.setAttribute("data-ics", "alarm");
      pick.setAttribute("aria-label", I18n.t("hub.icsReminder", null, "Reminder before each session"));
      for (const [min, label] of [[0, "No reminder"], [15, "15 min before"], [30, "30 min before"], [60, "1 h before"], [1440, "1 day before"]]) {
        const opt = el("option", null, label);
        opt.value = String(min);
        if (min === 30) opt.selected = true;
        pick.appendChild(opt);
      }
      function button(label, kind, races, whole) {
        const b = el("button", null, label);
        b.type = "button";
        b.setAttribute("data-ics", kind);
        if (!races.length) b.disabled = true;
        b.addEventListener("click", function () {
          Promise.resolve(saveIcs(races, whole, Number(pick.value), items)).catch(function (e) { Log.warn("data", "apex26: ics export failed", e); });
        });
        return b;
      }
      bar.appendChild(button("ADD RACE WEEKEND", "weekend", next ? [next] : [], false));
      bar.appendChild(button("ADD WHOLE SEASON", "season", items, true));
      bar.appendChild(pick);
      const feed = fromOpenF1(items) ? "OpenF1" : "Jolpica F1";   // D-032: credit the feed that gave the times
      const note = el("div", null, `Times: ${feed} (CC BY-NC-SA 4.0), unofficial. Reminders depend on your calendar app.`);
      note.setAttribute("data-ics", "note");
      bar.appendChild(note);
      return bar;
    }

    // F1API.schedule() asks Jolpica, then OpenF1. When neither has this year's
    // calendar: show LAST season, labelled as such, rather than an empty tab. A finished season has no next race and nothing worth
    // adding to a calendar, so it gets no NEXT tile and no ADD buttons.
    function seasonItems() {
      const year = new Date().getFullYear();
      return F1API.schedule().then((items) => {
        if (items && items.length) return { items, year, lastSeason: false };
        // A failed fallback leaves the empty current calendar as it was (standings.js does the
        // same): the tab shows its empty message, not SERVICE UNAVAILABLE (#11694 S1).
        return Promise.resolve(F1API.schedule(year - 1)).then((prev) => ({
          items: prev || [], year: year - 1, lastSeason: !!(prev && prev.length), wanted: year
        }), (err) => { if (err && err.cancelled) throw err; return { items: [], year, lastSeason: false }; });
      });
    }

    function loadSchedule() {
      return seasonItems().then(({ items, year, lastSeason, wanted }) => {
        const wrap = el("div", "dh-tabbody");
        if (fromOpenF1(items)) wrap.feed = "openf1";   // hub.js names this feed under the tab
        if (!items || !items.length) {
          wrap.appendChild(emptyMsg("No calendar data available yet."));
          return wrap;
        }
        const now = Date.now();
        if (lastSeason) {
          wrap.setAttribute("data-season", "last");
          const note = el("p", null, `The ${wanted} calendar isn't available yet. Showing the ${year} season.`);
          note.setAttribute("data-role", "last-season");
          wrap.appendChild(note);
          wrap.appendChild(el("h3", "dh-section", `LAST SEASON · ${year} CALENDAR`));
          const grid = el("div", "dh-race-grid");
          for (const r of items) grid.appendChild(raceRow(r, false));
          wrap.appendChild(grid);
          // Re-ask soon: the new calendar can publish any day (hunt #5694 B5).
          wrap.nextFlipAt = now + FALLBACK_RECHECK_MS;
          return wrap;
        }
        const next = nextRace(items, now);
        let nextMarked = false;
        const weekend = weekendCard(items, now);
        if (weekend) wrap.appendChild(weekend);
        if (next) wrap.appendChild(nextTile(next, wrap));
        // After the finale nothing is left to add to a calendar (see seasonItems).
        if (next) wrap.appendChild(icsBar(items, next));
        wrap.appendChild(el("h3", "dh-section", `${year} CALENDAR`));
        const grid = el("div", "dh-race-grid");
        for (const r of items) {
          const isNext = !nextMarked && isUpcoming(r, now);
          if (isNext) nextMarked = true;
          grid.appendChild(raceRow(r, isNext));
        }
        wrap.appendChild(grid);
        // hub.js rebuilds a reused node after this: NEXT moves on, or THIS WEEKEND opens, turns a day or closes.
        wrap.nextFlipAt = Math.min(nextFlipAt(items, now), weekendModule()?.nextChange(items, now) ?? Infinity);
        return wrap;
      });
    }
    return { loadSchedule };
  }

  return { create, raceInstant, dateLabel, isUpcoming, nextRace, weekendSessions, countdown, nextFlipAt, FALLBACK_RECHECK_MS };
})();
Object.freeze(DataSchedule);
