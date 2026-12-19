/* Apex 26 — THIS WEEKEND (#13594): a real Grand Prix weekend turned into three challenges.
   Pure: reads a Jolpica schedule (F1API.schedule rows) and the clock, never the network or G.
   Friday hotlap on that circuit, Saturday "beat the pole", Sunday a 3-5 lap sprint. The pole
   target is LOCKED to a labelled fallback (last year's pole, else the game's reference pole)
   until the real qualifying session has finished and a real pole time is passed in. */
const RealWeekend = (function () {
  "use strict";

  const H = 3600 * 1000, DAY = 24 * H;
  const PRE_MS = 18 * H;        // the card shows from the evening before the first session
  const POST_MS = 4 * H;        // and stays for the race itself (DataTabUtils.RACE_MS)
  const DAY_LEAD = 12 * H;      // Saturday / Sunday begin this long before qualifying / the race
  const SESSION_MIN = { fp1: 60, fp2: 60, fp3: 60, sq: 45, s: 30, q: 60, r: 120 };
  const SPRINT_LAPS = [3, 4, 5];

  // Jolpica circuitIds that are not game ids (checked against api.jolpi.ca 2026 + classic rounds).
  const ALIAS = Object.freeze({
    yas_marina: "abudhabi", americas: "cota", rodriguez: "mexico", red_bull_ring: "redbull",
    marina_bay: "singapore", losail: "qatar", villeneuve: "montreal", madring: "madrid",
    ricard: "paul_ricard", galvez: "buenos_aires", yeongam: "korea", hockenheimring: "hockenheim",
    tremblant: "mont_tremblant",
  });

  const LABEL = Object.freeze({
    real: "REAL POLE", "last-year": "LAST YEAR'S POLE", reference: "GAME REFERENCE POLE",
  });

  function instant(s) {
    if (!s || !s.date) return NaN;
    return Date.parse(s.date + "T" + (s.time || "12:00:00Z"));
  }
  function timed(s) { return !!(s && s.date && s.time); }

  /** Sessions of one row as [{key, startMs, endMs}], sorted; the race itself stands in for `r`. */
  function sessionsOf(race) {
    const src = (race && race.sessions) || {}, out = [];
    for (const key of Object.keys(SESSION_MIN)) {
      const s = src[key] || (key === "r" ? race : null);
      if (!timed(s)) continue;
      const startMs = instant(s);
      if (Number.isFinite(startMs)) out.push({ key, startMs, endMs: startMs + SESSION_MIN[key] * 60000 });
    }
    return out.sort((a, b) => a.startMs - b.startMs);
  }

  /** [fromMs, toMs) of a weekend. A date-only row is the UTC Friday..Sunday of its race date. */
  function windowOf(race) {
    const list = sessionsOf(race), r = list.find((s) => s.key === "r");
    if (list.length && r) return { from: list[0].startMs - PRE_MS, to: r.startMs + POST_MS };
    const day = Date.parse(((race && race.date) || "") + "T00:00:00Z");
    if (!Number.isFinite(day)) return null;
    return { from: day - 2 * DAY, to: day + DAY };
  }

  /** The schedule row whose weekend contains `now`, or null. */
  function current(items, now) {
    const t = Number.isFinite(now) ? now : Date.now();
    for (const race of items || []) {
      const w = windowOf(race);
      if (w && t >= w.from && t < w.to) return race;
    }
    return null;
  }

  /** "fri" | "sat" | "sun" by the weekend's own sessions (Las Vegas runs Thu-Sat), else by UTC day. */
  function dayOf(race, now) {
    const list = sessionsOf(race);
    const q = list.find((s) => s.key === "q"), r = list.find((s) => s.key === "r");
    // A day starts DAY_LEAD before its headline session, so Saturday morning (FP3) is already pole day.
    if (q && r) return now < q.startMs - DAY_LEAD ? "fri" : now < r.startMs - DAY_LEAD ? "sat" : "sun";
    // Race timed, qualifying not yet published: Saturday is the day before the race's own lead.
    if (r) return now < r.startMs - DAY_LEAD - DAY ? "fri" : now < r.startMs - DAY_LEAD ? "sat" : "sun";
    const raceDay = Date.parse(((race && race.date) || "") + "T00:00:00Z");
    const left = Math.ceil((raceDay - now) / DAY);   // whole UTC days to the race day's midnight
    return left >= 1 ? (left >= 2 ? "fri" : "sat") : "sun";
  }

  /** Game circuit id for a schedule row: its circuitId, else the alias table; null when unplayable. */
  function trackIdFor(race, tracks) {
    const ids = new Set((tracks || []).map((t) => t && t.id));
    const cid = String((race && race.circuitId) || "");
    if (ids.has(cid)) return cid;
    const alias = ALIAS[cid];
    return alias && ids.has(alias) ? alias : null;
  }

  /** True once the real qualifying session has finished (sprint weekends: the GP's Q, not SQ). */
  function qualiDone(race, now) {
    const q = sessionsOf(race).find((s) => s.key === "q");
    return !!q && now >= q.endMs;
  }

  /** The pole target and its label. A real pole counts only after real qualifying; until then the target
   *  is locked to last year's pole, else the game's reference pole. No usable time: null. */
  function poleTarget(race, now, { realPoleMs, lastYearPoleMs, referencePoleMs } = {}) {
    const ok = (ms) => Number.isFinite(ms) && ms > 0;
    let source = null, ms = NaN;
    if (ok(realPoleMs) && qualiDone(race, now)) { source = "real"; ms = realPoleMs; }
    else if (ok(lastYearPoleMs)) { source = "last-year"; ms = lastYearPoleMs; }
    else if (ok(referencePoleMs)) { source = "reference"; ms = referencePoleMs; }
    if (!source) return null;
    return { ms, source, label: LABEL[source], locked: source !== "real" };
  }

  function hash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }

  /** The challenge for `now`, or null outside a playable real weekend.
   *  opts: { tracks, realPoleMs, lastYearPoleMs, referencePoleMs, raceWeather }. */
  function challenge(items, now, opts = {}) {
    const t = Number.isFinite(now) ? now : Date.now();
    const race = current(items, t);
    if (!race) return null;
    const trackId = trackIdFor(race, opts.tracks);
    if (!trackId) return null;
    const day = dayOf(race, t);
    const key = (race.season || "") + ":" + (race.round || race.circuitId || "");
    const base = { day, trackId, gpName: race.name || "Grand Prix", season: race.season, round: race.round,
      seed: hash("weekend:" + key) || 1 };
    if (day === "fri") return { ...base, kind: "hotlap", title: "FRIDAY HOTLAP", laps: 1, target: null };
    if (day === "sat") {
      return { ...base, kind: "pole", title: "BEAT THE POLE", laps: 1, target: poleTarget(race, t, opts) };
    }
    const real = typeof opts.raceWeather === "string" && opts.raceWeather;
    return { ...base, kind: "sprint", title: "SUNDAY SPRINT", laps: SPRINT_LAPS[hash("laps:" + key) % SPRINT_LAPS.length],
      weather: real || "dry", weatherSource: real ? "real" : "default", target: null };
  }

  return Object.freeze({ current, dayOf, windowOf, sessionsOf, trackIdFor, qualiDone, poleTarget, challenge, LABEL, ALIAS });
})();
