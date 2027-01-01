/* Apex 26 — F1API: Jolpica + OpenF1 endpoint mapping and session cache policy. Network lifecycle is owned by F1Transport. */
const F1API = (function () {
  "use strict";

  const JOLPICA = "https://api.jolpi.ca/ergast/f1";
  const OPENF1 = "https://api.openf1.org/v1";

  // THE SEASON IS READ FROM THE CLOCK, NOT BAKED INTO THE URL. Four Jolpica
  // URLs hardcoded /2026/ would have kept serving that season forever without
  // ever erroring — the worst kind of bug, because it looks like it works.
  // Computed per call, not once at load, so a tab left open across New Year
  // rolls over instead of pinning the year it booted in. Jolpica is reachable
  // and also answers Ergast's `/current` alias (checked 2026-11-10); the clock
  // year stays because the caller needs the year it asked for to label a
  // fallback, and `current` would hide which season answered.
  //
  // Between Jan 1 and the opener, the standings endpoints return an empty
  // list (js/data/standings.js falls back to last season), and next year's
  // calendar may not be published yet: /2027.json answered `total: "0"` on
  // 2026-11-10 (schedule() then asks OpenF1; js/data/schedule.js falls back to last season).
  const season = () => String(new Date().getFullYear());
  // A caller's `year` as the URL segment. NaN/undefined/"" used to become "0"
  // through `year | 0` and /0.json was cached as a historic season (#10223 D3):
  // anything that is not a finite championship year (>= 1950) asks the clock.
  const seasonOf = (year) => {
    const n = year == null || year === "" ? NaN : Number(year);
    return Number.isFinite(n) && n >= 1950 ? String(Math.trunc(n)) : season();
  };
  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;
  const TTL_SCHEDULE = 24 * HOUR;
  const TTL_STANDINGS = HOUR;
  const TTL_LATEST = 10 * MINUTE;
  const TTL_HISTORIC = 7 * 24 * HOUR;
  const SESSION_FROZEN_MS = 6 * HOUR;
  // Jolpica pages every list: no `limit` means 30 rows (MRData.limit "30"),
  // and its documented maximum is 100. Ask for 100 and page by MRData.total so
  // a 31st race or driver is never cut off silently.
  const JOLPICA_LIMIT = 100;
  const JOLPICA_MAX_PAGES = 10;
  const sessionDates = {};              // sessionKey -> date_start ISO (seen sessions)
  const meetingDates = {};              // meetingKey -> date_start ISO (seen meetings)
  const { request, cancelAll, staleMark, staleSince, forget } = F1Transport.create(OPENF1, TTL_HISTORIC);

  function num(v) {
    const n = typeof v === "number" ? v : parseFloat(v);
    return isFinite(n) ? n : null;
  }
  function str(v) { return (typeof v === "string" && v.length) ? v : null; }
  function arr(v) { return Array.isArray(v) ? v : []; }

  // Every row of a paged Jolpica list. `rowsOf(json)` picks the list out of one
  // page; pages are fetched while the rows held are fewer than MRData.total
  // (offset = rows held, so a server that caps a page below `limit` still
  // pages right). Cached pages are never mutated: the merge is a new array.
  function jolpicaRows(path, ttl, rowsOf) {
    const base = JOLPICA + path + "?limit=" + JOLPICA_LIMIT;
    const urls = [];
    const page = function (offset) {
      const url = offset ? base + "&offset=" + offset : base;
      urls.push(url);
      return request(url, ttl);
    };
    // `drop()` evicts every page this read fetched: an answer the caller refuses must not be served again.
    const drop = function () { urls.forEach(forget); };
    return page(0).then(function (first) {
      const rows = arr(rowsOf(first)).slice();
      const total = num(first && first.MRData && first.MRData.total);
      let pages = 1;
      function more() {
        if (total == null || rows.length >= total || pages >= JOLPICA_MAX_PAGES) return { first, rows, drop };
        pages++;
        return page(rows.length).then(function (json) {
          const next = arr(rowsOf(json));
          if (!next.length) return { first, rows, drop };
          for (let i = 0; i < next.length; i++) rows.push(next[i]);
          return more();
        });
      }
      return more();
    });
  }

  function jRaces(json) {
    return arr(json && json.MRData && json.MRData.RaceTable && json.MRData.RaceTable.Races);
  }
  function jStandingsList(json) {
    const lists = json && json.MRData && json.MRData.StandingsTable && json.MRData.StandingsTable.StandingsLists;
    return (Array.isArray(lists) && lists[0]) || null;
  }

  function scheduleSessions(r) {
    const out = {};
    const fields = [
      ["fp1", "FirstPractice"], ["fp2", "SecondPractice"], ["fp3", "ThirdPractice"],
      ["sq", r && r.SprintQualifying ? "SprintQualifying" : "SprintShootout"],
      ["s", "Sprint"], ["q", "Qualifying"]
    ];
    for (const pair of fields) {
      const raw = r && r[pair[1]];
      const date = str(raw && raw.date), time = str(raw && raw.time);
      if (date && time) out[pair[0]] = { date, time };
    }
    const raceDate = str(r && r.date), raceTime = str(r && r.time);
    if (raceDate && raceTime) out.r = { date: raceDate, time: raceTime };
    return out;
  }

  // `year` (optional) asks for another season — the Schedule tab shows last season
  // when neither Jolpica nor OpenF1 has this year's calendar. An EMPTY answer is not
  // kept for TTL_SCHEDULE (24 h): it is the one answer that changes the day
  // the calendar is published, so it is dropped from the cache and asked again.
  function schedule(year) {
    const y = seasonOf(year);
    const path = "/" + y + ".json";
    return jolpicaRows(path, y < season() ? TTL_HISTORIC : TTL_SCHEDULE, jRaces).then(function (page) {
      // An explicit different season cannot supply this year's calendar or its export.
      const wrongYear = (row) => row && row.season != null && String(row.season) !== y;
      const mismatch = wrongYear(page.first?.MRData?.RaceTable) || page.rows.some(wrongYear);
      if (mismatch) Log.warn("data", "calendar season mismatch: asked " + y);
      if (mismatch || !page.rows.length) {
        page.drop();
        return openf1Schedule(y).catch(function (err) {
          if (err && err.cancelled) throw err;   // not "no calendar": the hub loads the tab again
          Log.warn("data", "OpenF1 calendar " + y + " unavailable", err);
          return [];
        });
      }
      return page.rows.map(function (r) {
        const c = (r && r.Circuit) || {};
        const loc = c.Location || {};
        return {
          season: num(r && r.season) || num(y),
          round: num(r && r.round),
          circuitId: str(c.circuitId),
          name: str(r && r.raceName),
          circuit: str(c.circuitName),
          locality: str(loc.locality),
          country: str(loc.country),
          date: str(r && r.date),
          time: str(r && r.time),
          hasSprint: !!(r && (r.Sprint || r.SprintQualifying || r.SprintShootout)),
          sessions: scheduleSessions(r)
        };
      });
    }, function (err) {
      // An empty Jolpica page is evicted, but OpenF1 can still have both lists on disk.
      if (err && err.cancelled) throw err;
      return openf1Schedule(y).then(function (rows) {
        if (!rows.length) throw err;
        return rows;
      }, function (e) {
        if (e && e.cancelled) throw e;
        Log.warn("data", "OpenF1 calendar " + y + " unavailable", e);
        throw err;
      });
    });
  }

  // OpenF1 lists a season months before Jolpica does (2027: 25 meetings and every session on
  // 2026-12-25, Jolpica total "0"). circuit_key -> Jolpica circuitId, so a calendar export keeps
  // the same event UIDs (js/data/ics.js) once Jolpica takes over.
  const OPENF1_CIRCUIT_ID = Object.freeze({
    2: "silverstone", 4: "hungaroring", 7: "spa", 9: "americas", 10: "albert_park", 12: "sepang", 14: "interlagos",
    15: "catalunya", 19: "red_bull_ring", 22: "monaco", 23: "villeneuve", 39: "monza", 46: "suzuka", 49: "shanghai",
    55: "zandvoort", 59: "istanbul", 61: "marina_bay", 63: "bahrain", 65: "rodriguez", 70: "yas_marina", 144: "baku",
    147: "portimao", 149: "jeddah", 150: "losail", 151: "miami", 152: "vegas", 153: "madring"
  });
  const OPENF1_SESSION = Object.freeze({
    "practice 1": "fp1", "practice 2": "fp2", "practice 3": "fp3", "sprint qualifying": "sq",
    "sprint shootout": "sq", "sprint": "s", "qualifying": "q", "race": "r"
  });

  // schedule()'s rows from OpenF1, for a year Jolpica has not published. A round is a meeting
  // whose Race still stands: testing has no Race, a cancelled round's is flagged.
  function openf1Schedule(y) {
    const url = OPENF1 + "/sessions?year=" + encodeURIComponent(y);
    return Promise.all([meetings(y), request(url, y < season() ? TTL_HISTORIC : TTL_SCHEDULE)]).then(function (got) {
      const names = {}, rounds = {};
      got[0].forEach(function (m) { names[m.meetingKey] = m.name; });
      arr(got[1]).forEach(function (s) {
        const key = s && OPENF1_SESSION[String(s.session_name).toLowerCase()];
        const ms = Date.parse(s && s.date_start);
        // meetings() has already dropped the cancelled ones.
        if (!key || !isFinite(ms) || s.is_cancelled === true || !(s.meeting_key in names)) return;
        if (s.year != null && String(s.year) !== y) return;   // another season's session, as schedule()'s wrongYear
        const iso = new Date(ms).toISOString();
        const r = rounds[s.meeting_key] || (rounds[s.meeting_key] = { row: s, sessions: {} });
        r.sessions[key] = { date: iso.slice(0, 10), time: iso.slice(11, 19) + "Z" };
      });
      const rows = Object.keys(rounds).filter(function (k) { return rounds[k].sessions.r; }).map(function (k) {
        const s = rounds[k].row, sessions = rounds[k].sessions;
        const circuit = str(s.circuit_short_name), country = str(s.country_name), town = str(s.location);
        return {
          season: num(y), round: null,
          circuitId: OPENF1_CIRCUIT_ID[s.circuit_key] || null,
          name: names[k], circuit,
          // "Montreal · Montréal, Canada": a town that repeats the venue or the country adds nothing.
          locality: town && [circuit, country].some(function (n) { return n && !town.localeCompare(n, "en", { sensitivity: "base" }); }) ? null : town,
          country, date: sessions.r.date, time: sessions.r.time,
          hasSprint: !!(sessions.s || sessions.sq), sessions, source: "openf1"
        };
      }).sort(function (a, b) { return Date.parse(a.date + "T" + a.time) - Date.parse(b.date + "T" + b.time); });
      rows.forEach(function (r, i) { r.round = i + 1; });
      // As schedule(): an empty calendar changes the day it is published, so neither list is kept.
      if (!rows.length) { forget(url); forget(OPENF1 + "/meetings?year=" + encodeURIComponent(y)); }
      return rows;
    });
  }

  // `year` (optional) asks for another season's table — the Data Hub reads the
  // FINAL table of last season while the current one has no results yet
  // (js/data/standings.js). A finished season never changes: TTL_HISTORIC.
  function standingsUrl(year, what) {
    const y = seasonOf(year);
    return { path: "/" + y + "/" + what + ".json", ttl: y < season() ? TTL_HISTORIC : TTL_STANDINGS };
  }

  // Jolpica embeds the season on StandingsLists[0]. A proxy or stale CDN that
  // answers another year's body under this year's URL used to paint that table
  // silently (no LAST SEASON tag). Refuse the mismatch so loadStandings can
  // fall back / show empty instead of the wrong championship.
  function standingsSeasonOk(sl, year) {
    const want = seasonOf(year);
    const got = sl && str(sl.season);
    if (got && got !== want) {
      Log.warn("data", "standings season mismatch: asked " + want + " got " + got);
      return false;
    }
    return true;
  }

  function driverStandings(year) {
    const q = standingsUrl(year, "driverstandings");
    return jolpicaRows(q.path, q.ttl, function (json) {
      const sl = jStandingsList(json);
      return sl && sl.DriverStandings;
    }).then(function (page) {
      if (!standingsSeasonOk(jStandingsList(page.first), year)) { page.drop(); return []; }
      // An empty table changes the day the opener is scored: never keep it (as schedule(), #13109 m1).
      if (!page.rows.length) page.drop();
      return page.rows.map(function (s) {
        const d = (s && s.Driver) || {};
        // The feed lists a season's constructors in the order the driver drove for
        // them (2025: Lawson ["Red Bull", "RB F1 Team"]), so the current team is the LAST.
        const list = s && Array.isArray(s.Constructors) ? s.Constructors : [];
        const cons = list[list.length - 1] || {};
        const name = ((d.givenName || "") + " " + (d.familyName || "")).trim();
        return {
          pos: num(s && s.position),
          points: num(s && s.points) || 0,
          wins: num(s && s.wins) || 0,
          name: name || null,
          code: str(d.code),
          number: num(d.permanentNumber),
          team: str(cons.name)
        };
      });
    });
  }

  function constructorStandings(year) {
    const q = standingsUrl(year, "constructorstandings");
    return jolpicaRows(q.path, q.ttl, function (json) {
      const sl = jStandingsList(json);
      return sl && sl.ConstructorStandings;
    }).then(function (page) {
      if (!standingsSeasonOk(jStandingsList(page.first), year)) { page.drop(); return []; }
      // An empty table changes the day the opener is scored: never keep it (as schedule(), #13109 m1).
      if (!page.rows.length) page.drop();
      return page.rows.map(function (s) {
        const cons = (s && s.Constructor) || {};
        return {
          pos: num(s && s.position),
          points: num(s && s.points) || 0,
          wins: num(s && s.wins) || 0,
          name: str(cons.name)
        };
      });
    });
  }

  function sessionTtl(sessionKey) {
    // A session we've seen that started comfortably in the past is frozen — its
    // data never changes, so cache it for a week, even when it is still the
    // latest session: that holds all off-season, and its multi-MB seeds must
    // not refetch every 10 min for months (#9044 C6).
    // The TTL is capped at the time since the freeze instant: freshness is
    // judged against it (age < ttl), so an entry written BEFORE the freeze
    // (an empty mid-race classification) reads stale and is refetched once,
    // instead of being served for a week.
    const ds = sessionDates[sessionKey];
    if (ds) {
      const sinceFrozen = Date.now() - (Date.parse(ds) + SESSION_FROZEN_MS);
      if (isFinite(sinceFrozen) && sinceFrozen > 0) return Math.max(TTL_LATEST, Math.min(TTL_HISTORIC, sinceFrozen));
    }
    // Unknown or recent start (the live session included): stay conservative so live data still refreshes.
    return TTL_LATEST;
  }

  function meetingTtl(meetingKey) {
    const ds = meetingDates[meetingKey];
    if (!ds) return TTL_LATEST;
    const age = Date.now() - Date.parse(ds);
    if (!isFinite(age) || age < 0) return TTL_LATEST;
    return age <= 7 * 24 * HOUR ? TTL_LATEST : TTL_HISTORIC;
  }

  function mapSession(s) {
    s = s || {};
    const out = {
      sessionKey: s.session_key != null ? s.session_key : null,
      meetingKey: s.meeting_key != null ? s.meeting_key : null,
      year: num(s.year),
      name: str(s.session_name),
      type: str(s.session_type),
      circuit: str(s.circuit_short_name),
      country: str(s.country_name),
      dateStart: str(s.date_start),
      // OpenF1 sends the scheduled end (/sessions date_end); the LIVE badge's
      // window is start − 30 min … end + 30 min, OpenF1's own live window.
      dateEnd: str(s.date_end)
    };
    if (out.sessionKey !== null && out.dateStart) sessionDates[out.sessionKey] = out.dateStart;
    return out;
  }

  function latestSession(ttl) {
    return request(OPENF1 + "/sessions?session_key=latest", ttl == null ? TTL_LATEST : ttl).then(function (list) {
      const a = arr(list);
      if (!a.length) return null;
      const s = mapSession(a[a.length - 1]);
      return s;
    });
  }

  // Grand Prix weekends for a season (for the session picker).
  function meetings(year) {
    // seasonOf, as its siblings: null, "", "abc" and NaN ask the clock season,
    // never ?year=null or ?year=NaN (whose empty answer was cached as a path).
    const y = seasonOf(year);
    const url = OPENF1 + "/meetings?year=" + encodeURIComponent(y);
    // A finished year's list never changes: TTL_HISTORIC, as schedule() and standingsUrl() (#13109 m2).
    return request(url, y < season() ? TTL_HISTORIC : TTL_SCHEDULE).then(function (list) {
      // An empty year changes the day OpenF1 publishes it: never keep it (as schedule(), #9044 C5).
      if (!arr(list).length) forget(url);
      return arr(list).map(function (m) {
        m = m || {};
        const out = {
          meetingKey: m.meeting_key != null ? m.meeting_key : null,
          name: str(m.meeting_name),
          country: str(m.country_name),
          circuit: str(m.circuit_short_name),
          dateStart: str(m.date_start)
        };
        if (out.meetingKey !== null && out.dateStart) meetingDates[out.meetingKey] = out.dateStart;
        // OpenF1 keeps CANCELLED rounds in the list (2026's Bahrain and Saudi
        // Arabia: is_cancelled true, https://api.openf1.org/v1/meetings?year=2026);
        // they have no sessions to show, so the picker never offers them.
        out.cancelled = m.is_cancelled === true;
        return out;
      }).filter(function (m) { return m.meetingKey !== null && !m.cancelled; });
    });
  }

  // All sessions (FP/Qualifying/Sprint/Race) within one meeting.
  function sessionsForMeeting(meetingKey) {
    return request(OPENF1 + "/sessions?meeting_key=" + encodeURIComponent(meetingKey), meetingTtl(meetingKey)).then(function (list) {
      return arr(list).map(mapSession).filter(function (s) { return s.sessionKey !== null; });
    });
  }

  // The session's last weather row, mapped (null when the list is empty).
  function lastWeather(a) {
    if (!a.length) return null;
    const w = a[a.length - 1] || {};
    return {
      airT: num(w.air_temperature),
      trackT: num(w.track_temperature),
      humidity: num(w.humidity),
      rainfall: num(w.rainfall),
      windSpeed: num(w.wind_speed)
    };
  }
  function weather(sessionKey, ttl) {
    const url = OPENF1 + "/weather?session_key=" + encodeURIComponent(sessionKey);
    return request(url, ttl != null ? ttl : sessionTtl(sessionKey)).then(function (list) {
      return lastWeather(arr(list));
    });
  }
  // LIVE's weather: a `date>=` delta like positions and intervals, never cached, so a
  // 30 s AUTO loop neither re-downloads the whole session nor stringifies it into
  // localStorage (#12554 A2). `value` is null when no new row arrived.
  function liveWeather(sessionKey, sinceISO) {
    return request(deltaUrl("/weather", sessionKey, sinceISO), 0, { cache: false }).then(function (list) {
      const a = arr(list);
      return { value: lastWeather(a), cursor: cursorOf(a) };
    });
  }

  // Both /position and /intervals stream one row per sample, not per driver:
  // this folds a list down to each driver_number's most recent row. Shared by
  // the plain and delta (live*) variants of both endpoints.
  // ISO stamp → microseconds since the epoch (NaN when undated). OpenF1 sends
  // microseconds ("…:35.292417+00:00"); Date.parse keeps only milliseconds, and two
  // rows inside one ms must still order (G276). 1.8e15 µs is well inside 2^53.
  function isoMicros(s) {
    const ms = Date.parse(s);
    if (!Number.isFinite(ms)) return NaN;
    const frac = /T[^.]*\.(\d+)/.exec(String(s));
    return ms * 1000 + (frac ? +(frac[1] + "000000").slice(3, 6) : 0);
  }
  // One pass, one parse per row (#12554 A1): each driver's parsed stamp sits beside
  // its latest row, and the delta cursor (cursorOf's rule) comes out of the same loop.
  function latestByDriver(list) {
    const latest = {}, at = Object.create(null);
    let cursor = null, top = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      const t = row ? isoMicros(row.date) : NaN;
      if (typeof row?.date === "string" && Number.isFinite(t) && t > top) { cursor = row.date; top = t; }
      if (!row || row.driver_number == null) continue;
      const k = row.driver_number;
      // Parsed times: string order put "" first and misread mixed precision/offsets (G276).
      if (!(k in at) || (!(at[k] > t) && (Number.isFinite(t) || !Number.isFinite(at[k])))) { latest[k] = row; at[k] = t; }
    }
    return { latest, cursor };
  }
  function byPos(x, y) {
    return (x.pos === null ? 99 : x.pos) - (y.pos === null ? 99 : y.pos);
  }

  function positionBatch(list) {
    const { latest, cursor } = latestByDriver(list);
    const out = [];
    for (const k in latest) {
      if (Object.prototype.hasOwnProperty.call(latest, k)) {
        out.push({ num: num(latest[k].driver_number), pos: num(latest[k].position) });
      }
    }
    return { values: out.sort(byPos), cursor };
  }

  function deltaUrl(path, sessionKey, sinceISO) {
    let url = OPENF1 + path + "?session_key=" + encodeURIComponent(sessionKey);
    if (sinceISO) url += "&date%3E=" + encodeURIComponent(sinceISO);
    return url;
  }
  function cursorOf(list) {
    let cursor = null, latest = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const d = list[i] && list[i].date;
      if (typeof d !== "string") continue;
      const t = isoMicros(d);
      if (Number.isFinite(t) && t > latest) { cursor = d; latest = t; }
    }
    return cursor;
  }
  function livePositions(sessionKey, sinceISO) {
    return request(deltaUrl("/position", sessionKey, sinceISO), 0, { cache: false }).then(function (list) {
      return positionBatch(arr(list));
    });
  }

  // gap_to_leader IS NOT ALWAYS A NUMBER. OpenF1 sends the string "+1 LAP"
  // (and "+2 LAPS", …) for a lapped driver, and parseFloat reads that as the
  // number 1 — so every lapped car in a race was shown on the LIVE tab as a
  // one-SECOND gap, with a near-zero gap bar to match. A lap down is not a
  // time gap and must not be rendered as one: pass the label through as a
  // STRING (null would be indistinguishable from missing data) and let the
  // renderer show it without a bar.
  function gapValue(raw) {
    return (typeof raw === "string" && /lap/i.test(raw)) ? raw.trim() : num(raw);
  }

  function intervalBatch(list) {
    const { latest, cursor } = latestByDriver(list);
    const out = {};
    for (const k in latest) {
      if (Object.prototype.hasOwnProperty.call(latest, k)) out[k] = gapValue(latest[k].gap_to_leader);
    }
    return { values: out, cursor };
  }

  // Whole-session snapshots in the delta shape ({values, cursor}), read through
  // the cache (sessionTtl): a FINISHED session's LIVE tab paints from these
  // instead of re-downloading several MB per build, and the cursor they carry
  // seeds the delta requests that follow. Memory-only (#9468): a whole-session
  // body is past the disk budget anyway, so stringifying it first only to
  // discard the string is a multi-MB stall on every LIVE build.
  function sessionPositions(sessionKey) {
    const url = OPENF1 + "/position?session_key=" + encodeURIComponent(sessionKey);
    return request(url, sessionTtl(sessionKey), { cache: "memory" }).then(function (list) {
      return positionBatch(arr(list));
    });
  }
  function sessionIntervals(sessionKey) {
    const url = OPENF1 + "/intervals?session_key=" + encodeURIComponent(sessionKey);
    return request(url, sessionTtl(sessionKey), { cache: "memory" }).then(function (list) {
      return intervalBatch(arr(list));
    });
  }

  function liveIntervals(sessionKey, sinceISO) {
    return request(deltaUrl("/intervals", sessionKey, sinceISO), 0, { cache: false }).then(function (list) {
      return intervalBatch(arr(list));
    });
  }

  function sessionDrivers(sessionKey, ttl) {
    const url = OPENF1 + "/drivers?session_key=" + encodeURIComponent(sessionKey);
    return request(url, ttl != null ? ttl : sessionTtl(sessionKey)).then(function (list) {
      const a = arr(list);
      if (!a.length) return null;
      return a.map(function (d) {
        d = d || {};
        return {
          num: num(d.driver_number),
          code: str(d.name_acronym),
          name: str(d.full_name) || str(d.broadcast_name),
          team: str(d.team_name),
          color: str(d.team_colour)
        };
      });
    });
  }

  // `duration` and `gap_to_leader` change SHAPE with the session type: a number
  // for practice, sprint and race, a 3-element [Q1,Q2,Q3] array for qualifying,
  // and occasionally a string ("+1 LAP") for a lapped finisher. Passed through
  // in whichever shape arrived — results.js picks columns from the same signal.
  function durVal(v) {
    if (Array.isArray(v)) {
      return v.map(function (x) { return (typeof x === "number" && isFinite(x)) ? x : null; });
    }
    if (typeof v === "number" && isFinite(v)) return v;
    return str(v);
  }

  // Classification for ANY session — practice, qualifying, sprint or race.
  // Jolpica's /last/results only ever describes the most recent GRAND PRIX, so
  // this is the only path to "how did FP2 go".
  function sessionResult(sessionKey, ttl) {
    const url = OPENF1 + "/session_result?session_key=" + encodeURIComponent(sessionKey);
    return request(url, ttl != null ? ttl : sessionTtl(sessionKey)).then(function (list) {
      // A session with nothing published answers HTTP 404 {detail:"No results
      // found."}; the transport resolves that as [], which the tab renders as
      // "not published yet" rather than as a failed fetch.
      return arr(list).map(function (r) {
        r = r || {};
        return {
          pos: num(r.position),
          num: num(r.driver_number),
          laps: num(r.number_of_laps),
          points: num(r.points),
          dnf: !!r.dnf,
          dns: !!r.dns,
          dsq: !!r.dsq,
          duration: durVal(r.duration),
          gap: durVal(r.gap_to_leader)
        };
      });
    });
  }

  // One session-wide /laps body shared by every driver (#13720): a URL per driver never joined the
  // transport's in-flight dedupe, so a 4-lane COMPARE paid 4 paced requests. Rows are filtered
  // client-side; a race body (~480 KB) is past the localStorage cap and stays in memory only.
  function sessionLaps(sessionKey, driverNumber) {
    const url = OPENF1 + "/laps?session_key=" + encodeURIComponent(sessionKey);
    const want = String(driverNumber);
    return request(url, sessionTtl(sessionKey)).then(function (list) {
      return arr(list).filter(function (l) {
        return l && String(l.driver_number) === want;
      }).map(function (l) {
        return {
          lapNumber: num(l.lap_number),
          lapDuration: num(l.lap_duration),
          s1: num(l.duration_sector_1), s2: num(l.duration_sector_2), s3: num(l.duration_sector_3),
          i1Speed: num(l.i1_speed), i2Speed: num(l.i2_speed), stSpeed: num(l.st_speed),
          isPitOut: !!l.is_pit_out_lap,
          dateStart: str(l.date_start)
        };
      });
    });
  }

  // fastest valid (non pit-out, has a start time) lap for a driver, or null
  function fastestLap(sessionKey, driverNumber) {
    return sessionLaps(sessionKey, driverNumber).then(function (laps) {
      let best = null;
      for (let i = 0; i < laps.length; i++) {
        const l = laps[i];
        if (!(l.lapDuration > 0) || !l.dateStart || l.isPitOut) continue;   // 0 or negative is a bad row, not a record (G277)
        if (!best || l.lapDuration < best.lapDuration) best = l;
      }
      return best;
    });
  }

  function windowed(path, sessionKey, driverNumber, startISO, endISO, options) {
    let url = OPENF1 + path + "?session_key=" + encodeURIComponent(sessionKey) +
      "&driver_number=" + encodeURIComponent(driverNumber);
    // Same encoding as deltaUrl: bare `>` / `<` are not URL-safe (RFC 3986) and
    // some fetch / proxy stacks truncate or rewrite the filter. OpenF1 accepts
    // the percent-encoded form; keeping both paths identical also keeps the
    // localStorage cache key stable across live vs windowed callers.
    if (startISO) url += "&date%3E=" + encodeURIComponent(startISO);
    if (endISO) url += "&date%3C=" + encodeURIComponent(endISO);
    return request(url, sessionTtl(sessionKey), options);
  }

  // car telemetry samples within a time window: speed/throttle/brake/gear/rpm/drs
  function carData(sessionKey, driverNumber, startISO, endISO, originISO) {
    return windowed("/car_data", sessionKey, driverNumber, startISO, endISO).then(function (list) {
      // Same dropout rule as locationData: an unparseable date must not become
      // t:0 / date:0. That row sorted to the lap start (or broke monotonic t for
      // sampleAt / cumDist) and painted a bogus brake/speed spike on the trace.
      const a = arr(list);
      const out = [];
      for (let i = 0; i < a.length; i++) {
        const c = a[i] || {};
        const cMs = Date.parse(c.date);
        if (!isFinite(cMs)) continue;
        out.push({
          speed: num(c.speed), throttle: num(c.throttle), brake: num(c.brake),
          gear: num(c.n_gear), rpm: num(c.rpm), drs: num(c.drs),
          date: cMs
        });
      }
      const ordered = orderedSamples(out);
      const origin = Date.parse(originISO);
      const start = isFinite(origin) ? origin : Date.parse(startISO);
      const t0 = isFinite(start) ? start : ordered.length ? ordered[0].date : 0;
      return ordered.map(function (row) { row.t = (row.date - t0) / 1000; return row; });
    });
  }

  // x/y track positions within a window (arbitrary track-local units)
  function locationData(sessionKey, driverNumber, startISO, endISO, options) {
    return windowed("/location", sessionKey, driverNumber, startISO, endISO, options).then(function (list) {
      return orderedSamples(arr(list).map(function (p) {
        p = p || {};
        return { x: num(p.x), y: num(p.y), date: Date.parse(p.date) };
      }).filter(function (p) {
        // DROPOUT ROWS. The feed emits x:0, y:0, z:0 when positioning is lost
        // (and while a car sits in the garage). num(0) is 0, not null, so the
        // old `!== null` test passed them straight through — and every consumer
        // fits its bounds to the samples, so ONE origin row rescales and
        // re-centres a whole track map: the same circuit drawn at a different
        // size in one session than another. A real sample sitting exactly on
        // the track-local origin is not a thing worth preserving over that.
        // A row whose timestamp doesn't parse goes too: it can't be ordered
        // against the car-data clock, and as a 0 it sorted before the lap and
        // never got clipped with it.
        return p.x !== null && p.y !== null && !(p.x === 0 && p.y === 0) && isFinite(p.date);
      }));
    });
  }

  // Stable sort: the first valid row at a timestamp wins. Duplicate feed rows
  // must not create zero/negative clock steps in interpolation or integration.
  function orderedSamples(rows) {
    return rows.sort(function (a, b) { return a.date - b.date; }).filter(function (row, i, all) {
      return i === 0 || row.date !== all[i - 1].date;
    });
  }

  function stints(sessionKey, driverNumber) {
    let url = OPENF1 + "/stints?session_key=" + encodeURIComponent(sessionKey);
    if (driverNumber != null) url += "&driver_number=" + encodeURIComponent(driverNumber);
    return request(url, sessionTtl(sessionKey)).then(function (list) {
      return arr(list).map(function (s) {
        s = s || {};
        return {
          num: num(s.driver_number), compound: str(s.compound),
          lapStart: num(s.lap_start), lapEnd: num(s.lap_end),
          age: num(s.tyre_age_at_start), stint: num(s.stint_number)
        };
      });
    });
  }

  function pits(sessionKey, driverNumber) {
    let url = OPENF1 + "/pit?session_key=" + encodeURIComponent(sessionKey);
    if (driverNumber != null) url += "&driver_number=" + encodeURIComponent(driverNumber);
    return request(url, sessionTtl(sessionKey)).then(function (list) {
      return arr(list).map(function (p) {
        p = p || {};
        return { num: num(p.driver_number), lap: num(p.lap_number), duration: num(p.lane_duration ?? p.pit_duration) };
      });
    });
  }

  // OpenF1 meeting.country_name follows the GP title, not always the venue
  // (2026 Bahrain Grand Prix: circuit_short_name "Kuala Lumpur"). Display
  // mapping only — trackIdFor resolves the circuit by the calendar date window.
  const VENUE_COUNTRY = Object.freeze({
    "kuala lumpur": "Malaysia",
    "sepang": "Malaysia"
  });
  function placeLabel(circuit, country, sep) {
    const venue = str(circuit) || "";
    const nation = str(country) || "";
    const mapped = VENUE_COUNTRY[venue.toLowerCase()];
    const shown = mapped && nation && mapped.toLowerCase() !== nation.toLowerCase() ? mapped : nation;
    return [venue, shown].filter(Boolean).join(sep || ", ");
  }

  // Drop the cached bodies of `paths` ("/laps?" …) for one OpenF1 session (memory and storage).
  function forgetSession(sessionKey, paths) {
    for (const path of paths) forget(OPENF1 + path + "session_key=" + encodeURIComponent(sessionKey));
  }

  return {
    OPENF1,
    forgetSession,
    cancelAll,
    // The raw queued/timed/retried GET, JSON-parsed: `request(url, 0, { cache: false })`
    // is what __apex.openf1/jolpica use so an ad-hoc probe cannot bypass the
    // rate-limit queue or hang without the FETCH_TIMEOUT_MS abort.
    request,
    schedule,
    season,
    driverStandings,
    constructorStandings,
    latestSession,
    meetings,
    sessionsForMeeting,
    weather,
    liveWeather,
    livePositions,
    sessionPositions,
    liveIntervals,
    sessionIntervals,
    sessionDrivers,
    sessionResult,
    fastestLap,
    carData,
    locationData,
    stints,
    pits,
    placeLabel,
    isoMicros,
    staleMark,
    staleSince
  };
})();
