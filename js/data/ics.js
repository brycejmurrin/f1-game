/* Apex 26 — the Schedule tab's calendar export: an RFC 5545 VCALENDAR string built from the cached Jolpica schedule. Pure, no DOM. */
const DataIcs = (function () {
  "use strict";

  /* RFC 5545 (https://datatracker.ietf.org/doc/html/rfc5545), the parts a phone calendar reads:
     CRLF line ends (§3.1), lines folded at 75 OCTETS with a one-space continuation and never inside a
     UTF-8 sequence (§3.1), TEXT escaping of \ ; , and newline (§3.3.11), UTC DATE-TIME with a Z and no
     TZID (§3.3.5 form 2, so no VTIMEZONE block and no DST arithmetic), DATE values for an all-day event
     (§3.3.4). The UID is the session, never its title or time, so a corrected time re-imports as an
     update; SEQUENCE counts minutes since 2026-01-01 so the newer export wins, even a re-export the same day
     (#13141; a day count tied two same-day exports and a client could ignore the corrected one). The UID names the race
     by year + Jolpica circuitId, NOT the round: 2026 was renumbered in-season (Bahrain and Saudi
     Arabia cancelled), and a round-keyed UID re-imported as an update to a DIFFERENT race while the
     dropped rounds stayed behind as orphans; a second race at one circuit in a season gets "-2" (#10221). UID is TEXT (§3.8.4.7), escaped like any TEXT. Plan:
     docs/archive/plans/2026-10-04-pwa-shortcuts-calendar.md §D. */
  const CRLF = "\r\n";
  const FOLD = 75;
  const SEQ_EPOCH = Date.UTC(2026, 0, 1);
  const DAY_MS = 86400000;
  const SEQ_MS = 60000;   // one SEQUENCE step per minute (#13141)
  const NAMES = Object.freeze({
    fp1: "Practice 1", fp2: "Practice 2", fp3: "Practice 3",
    sq: "Sprint Qualifying", s: "Sprint", q: "Qualifying", r: "Race"
  });
  // The credit names the feed the row came from (D-032): Jolpica, or OpenF1 before Jolpica has the year.
  const credit = (r) => "Times from " + (r.source === "openf1" ? "OpenF1" : "Jolpica F1") +
    " schedule data (CC BY-NC-SA 4.0); unofficial, verify with F1.com. End times are estimates.";
  const ALARMS = Object.freeze([0, 15, 30, 60, 1440]);

  function octets(cp) { return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4; }

  // One content line → folded physical lines. Iterating code points keeps a
  // multibyte character (São Paulo, Monza's "Autodromo", an emoji) whole.
  function fold(line) {
    let out = "", used = 0, limit = FOLD;
    for (const ch of line) {
      const n = octets(ch.codePointAt(0));
      if (used + n > limit) { out += CRLF + " "; used = 0; limit = FOLD - 1; }
      out += ch;
      used += n;
    }
    return out + CRLF;
  }

  function text(s) {
    return String(s == null ? "" : s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
      .replace(/\r\n|\r|\n/g, "\\n");
  }

  // #11947 C1: a bad date (2026-13-01, NaN ms) yields null, never a RangeError; the caller skips the event.
  function utc(ms) {
    if (!Number.isFinite(ms) || !Number.isFinite(new Date(ms).getTime())) return null;
    return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  }
  function dateValue(ymd) { return ymd.replace(/-/g, ""); }
  // A rolled-over day (2026-02-30 parses as Mar 2) is as bad as 2026-13-01: both give null.
  function nextDay(ymd) {
    const day = Date.parse(ymd + "T00:00:00Z");
    if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== ymd) return null;
    const ms = day + DAY_MS;
    return Number.isFinite(ms) && Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString().slice(0, 10) : null;
  }

  function trigger(min) {
    if (min % 1440 === 0) return "-P" + min / 1440 + "D";
    if (min % 60 === 0) return "-PT" + min / 60 + "H";
    return "-PT" + min + "M";
  }

  function raceYear(r) { return r && /^\d{4}/.test(r.date || "") ? r.date.slice(0, 4) : "0000"; }
  function raceKey(r) { return r.round != null ? "r" + r.round : "d" + dateValue(r.date || ""); }
  // Stable across a renumbered calendar: the circuit (one race per circuit per
  // season), falling back to the round only for a row with no circuitId.
  function uidKey(r) { return r.circuitId ? "c-" + r.circuitId : raceKey(r); }
  // #10221 D6: two rounds at one circuit in a season (2020's double-headers) would share that UID and
  // a calendar app merges them. The earliest race at a circuit keeps the plain UID (already-imported
  // calendars still update); each later one adds "-2", "-3" by date order. The order is counted over
  // `season` (the whole list on screen), so a one-weekend export keys the race as the season export does.
  function repeatSuffix(r, season) {
    if (!r.circuitId) return "";
    const y = raceYear(r);
    const same = (season || []).filter((x) => x && x.circuitId === r.circuitId && raceYear(x) === y)
      .map((x) => x.date || "").filter((d, i, a) => a.indexOf(d) === i).sort();
    const n = same.indexOf(r.date || "");
    return n > 0 ? "-" + (n + 1) : "";
  }
  function place(r) { return [r.circuit, r.locality, r.country].filter(Boolean).join(", "); }

  // One race → its VEVENTs. Timed sessions come from DataSchedule.weekendSessions (the NEXT tile's own
  // list, so sprint weekends carry SQ/S and conventional ones FP2/FP3). A date-only race with no timed
  // session is one all-day event and gets NO alarm: a reminder before midnight UTC would be a lie.
  function raceEvents(r, opt) {
    const base = raceYear(r) + "-" + uidKey(r) + repeatSuffix(r, opt.season);
    const loc = place(r);
    const ev = [];
    const sessions = DataSchedule.weekendSessions(r);
    for (const s of sessions) {
      const start = utc(s.startMs), end = utc(s.endMs);
      if (!start || !end) continue;
      const lines = [
        "BEGIN:VEVENT",
        "UID:" + text(base + "-" + s.key + "@apex26"),
        "DTSTAMP:" + opt.stamp,
        "SEQUENCE:" + opt.seq,
        "DTSTART:" + start,
        "DTEND:" + end,
        "SUMMARY:" + text((r.name || "Grand Prix") + " · " + NAMES[s.key])
      ];
      if (loc) lines.push("LOCATION:" + text(loc));
      lines.push("DESCRIPTION:" + text(credit(r)), "TRANSP:TRANSPARENT");
      if (opt.alarmMin > 0) {
        lines.push("BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:" + trigger(opt.alarmMin),
          "DESCRIPTION:" + text((r.name || "Grand Prix") + " " + NAMES[s.key]), "END:VALARM");
      }
      lines.push("END:VEVENT");
      ev.push(lines);
    }
    // Timed practice with a TBC race time: test for the race session, not any session.
    const after = /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") ? nextDay(r.date) : null;
    if (!sessions.some((s) => s.key === "r") && after) {
      const lines = [
        "BEGIN:VEVENT",
        "UID:" + text(base + "-r@apex26"),
        "DTSTAMP:" + opt.stamp,
        "SEQUENCE:" + opt.seq,
        "DTSTART;VALUE=DATE:" + dateValue(r.date),
        "DTEND;VALUE=DATE:" + dateValue(after),
        "SUMMARY:" + text((r.name || "Grand Prix") + " · Race (time TBC)")
      ];
      if (loc) lines.push("LOCATION:" + text(loc));
      lines.push("DESCRIPTION:" + text(credit(r)), "TRANSP:TRANSPARENT", "END:VEVENT");
      ev.push(lines);
    }
    return ev;
  }

  // build(races, { alarmMin, now, name, season }) → the .ics text. `now` pins DTSTAMP and SEQUENCE
  // (tests); `alarmMin` is one of ALARMS (0 = no VALARM); `season` (default `races`) is the full list
  // the repeat-circuit UID suffix counts over.
  function build(races, options) {
    const o = options || {};
    const now = utc(o.now) ? o.now : Date.now();
    const alarmMin = ALARMS.indexOf(o.alarmMin) >= 0 ? o.alarmMin : 0;
    const season = Array.isArray(o.season) ? o.season.concat(races || []) : races;
    const opt = { stamp: utc(now), seq: Math.max(0, Math.floor((now - SEQ_EPOCH) / SEQ_MS)), alarmMin, season };
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Apex 26//Race Weekend//EN", "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH", "X-WR-CALNAME:" + text(o.name || "F1 calendar · Apex 26")
    ];
    for (const r of races || []) if (r) for (const ev of raceEvents(r, opt)) lines.push.apply(lines, ev);
    lines.push("END:VCALENDAR");
    return lines.map(fold).join("");
  }

  function fileName(races, whole) {
    const first = (races || [])[0];
    const year = first ? raceYear(first) : "season";
    return whole || !first ? "apex26-f1-" + year + ".ics" : "apex26-f1-" + year + "-" + raceKey(first) + ".ics";
  }

  // #10221 D5: the calendar's name carries the exported races' season, never today's year (the tab
  // shows last season through 1 January until the new calendar is published).
  function calName(races, whole) {
    const first = (races || [])[0];
    if (!whole) return (first && first.name) || "Grand Prix";
    return "F1 " + (first ? raceYear(first) : "") + " · Apex 26";
  }

  return { build, calName, fileName, fold, text, trigger };
})();
Object.freeze(DataIcs);
