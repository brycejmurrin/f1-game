/* Apex 26 — DAILY CHALLENGE: one time-trial plan per local calendar day, derived from the date alone (circuit, weather, time of day, sim seed), with a per-day best, a streak and a shareable result line. No server: every player who opens the game on the same calendar date gets the same plan. */
const DailyChallenge = (function () {
  "use strict";

  const KEY = "daily.v1";   // store adds the apex26. prefix
  // EVENING RUN (#8619): the day's plan after dark, shorter, with its own store so daily.v1 never moves.
  const EVENING_KEY = "evening.v1", EVENING_TOD = ["dusk", "night"], EVENING_LAPS = 3;
  // WEEKLY CUP (#8619): one plan per ISO week. The hash key is weekly:<yyyy>-W<ww>; weekly.v1 never shares a record with daily.v1.
  const WEEKLY_KEY = "weekly.v1";
  const HISTORY_DAYS = 60;
  const HISTORY_WEEKS = 60;
  // Weighted to dry; the rest are game.js WEATHER chips. loadTrack lights night per circuit.
  const WEATHER = ["dry", "dry", "overcast", "wet", "rain", "fog"];
  const TOD = ["default", "dawn", "day", "dusk", "night"];

  const isObj = M4.isObj;

  // Hash32 primitives only — never Career.hash: a career seed must not move the daily plan.
  function pick(day, field, n) { return Hash32.mix(Hash32.fnv1a("daily:" + day + ":" + field)) % n; }

  // The player's LOCAL day, YYYY-MM-DD (#5010): a UTC key rolled at 4 pm in Los Angeles and split
  // consecutive local days. The plan is a pure function of the string; prevDay is date-only arithmetic.
  function dayKey(d) {
    const t = d || new Date(), p2 = (n) => String(n).padStart(2, "0");
    return t.getFullYear() + "-" + p2(t.getMonth() + 1) + "-" + p2(t.getDate());
  }
  function prevDay(day) {
    const d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  // The plan is a pure function of the day. Circuits are drawn from the
  // championship calendar BY ID (Tracks.SEASON), never by list index.
  function plan(day = dayKey()) {
    const pool = Tracks.SEASON;
    const track = pool[pick(day, "track", pool.length)];
    return {
      day, trackId: track.id, trackName: track.name || track.id,
      weather: WEATHER[pick(day, "wx", WEATHER.length)],
      tod: TOD[pick(day, "tod", TOD.length)],
      seed: Hash32.mix(Hash32.fnv1a("daily:" + day)) || 1,
    };
  }
  // The same day's circuit and weather at dusk or night over EVENING_LAPS, its own seed.
  function eveningPlan(day = dayKey()) {
    return { ...plan(day), tod: EVENING_TOD[pick(day, "evening", EVENING_TOD.length)],
      seed: Hash32.mix(Hash32.fnv1a("daily:" + day + ":evening")) || 1, evening: true, laps: EVENING_LAPS };
  }

  // The player's LOCAL calendar date, as the ISO week that contains it (Monday start, week 1 holds Jan 4).
  function weekKey(d) {
    const t = d || new Date();
    const utc = new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()));
    const dow = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - dow);
    const year = utc.getUTCFullYear();
    const week = Math.ceil((((utc.getTime() - Date.UTC(year, 0, 1)) / 86400000) + 1) / 7);
    return year + "-W" + String(week).padStart(2, "0");
  }
  function asWeek(week) {
    if (week == null || week instanceof Date) return weekKey(week || undefined);
    if (/^\d{4}-\d{2}-\d{2}$/.test(week)) {
      const [y, m, dd] = week.split("-").map(Number);
      return weekKey(new Date(y, m - 1, dd));
    }
    return week;
  }
  // Thursday of that ISO week, shifted, then read back as a local calendar date (same basis as weekKey).
  function shiftWeek(week, delta) {
    const m = /^(\d{4})-W(\d{2})$/.exec(week);
    if (!m) return null;
    const jan4 = new Date(Date.UTC(+m[1], 0, 4));
    const dow = jan4.getUTCDay() || 7;
    const th = new Date(jan4);
    th.setUTCDate(jan4.getUTCDate() + (4 - dow) + (+m[2] - 1) * 7 + delta * 7);
    return weekKey(new Date(th.getUTCFullYear(), th.getUTCMonth(), th.getUTCDate()));
  }
  function pickWeek(week, field, n) { return Hash32.mix(Hash32.fnv1a("weekly:" + week + ":" + field)) % n; }
  function weeklyPlan(week = weekKey()) {
    week = asWeek(week);
    const pool = Tracks.SEASON;
    const track = pool[pickWeek(week, "track", pool.length)];
    return {
      day: week, week, trackId: track.id, trackName: track.name || track.id,
      weather: WEATHER[pickWeek(week, "wx", WEATHER.length)],
      tod: TOD[pickWeek(week, "tod", TOD.length)],
      seed: Hash32.mix(Hash32.fnv1a("weekly:" + week)) || 1,
      weekly: true,
    };
  }

  // Persistence and badges belong to record(); the period's streak and
  // retention rules belong to recordDay and recordWeek.
  function recordLap(days, key, lapTime, context) {
    // A restored backup is only checked to be an object: any entry may be a number, a string or an array.
    const e = isObj(days[key]) ? days[key] : (days[key] = { best: null, laps: 0 });
    const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    e.laps = (num(e.laps) || 0) + 1;
    if (context != null) {
      if (!isObj(e.classes)) e.classes = {};
      const cls = isObj(e.classes[context]) ? e.classes[context] : { best: null, laps: 0 };
      cls.laps = (num(cls.laps) || 0) + 1;
      if (num(cls.best) == null || lapTime < cls.best) cls.best = +lapTime.toFixed(3);
      e.classes[context] = cls;
    }
    if (num(e.best) == null || lapTime < e.best) e.best = +lapTime.toFixed(3);
    return e;
  }

  function recordDay(d, day, lapTime, context) {
    let newest = "";   // newest stored day before this lap (#5943)
    for (const k of Object.keys(d.days)) if (k !== day && k > newest) newest = k;
    const e = recordLap(d.days, day, lapTime, context);
    // Streak: consecutive local days with a lap. Only a NEWER day moves it (a tab left on yesterday
    // past midnight reset it to 1), or a last 2+ days past the clock: a clock once ahead froze it (#5887).
    const t = new Date(), soon = (t.setDate(t.getDate() + 1), dayKey(t));
    if (!d.streak.last || day > d.streak.last || d.streak.last > soon) {
      d.streak.count = d.streak.last === prevDay(day) ? d.streak.count + 1 : 1;
      d.streak.last = day;
    } else if (day < d.streak.last && Date.parse(d.streak.last) - Date.parse(day) === d.streak.count * 86400000) {
      // Another tab filled the gap just before the current run. Date-only keys
      // parse at UTC midnight, so a local daylight-saving change costs one day.
      let prior = day;
      do {
        d.streak.count++;
        prior = prevDay(prior);
      } while (Number.isInteger(d.days[prior]?.laps) && d.days[prior].laps > 0);
    }
    // Write-only history: a window, counted from the earlier of day and newest so a clock set back or ahead
    // deletes no real day (#5943).
    const floor = new Date((newest && newest < day ? newest : day) + "T00:00:00Z");
    if (Number.isFinite(floor.getTime())) {
      floor.setUTCDate(floor.getUTCDate() - HISTORY_DAYS);
      const cut = floor.toISOString().slice(0, 10);
      for (const k of Object.keys(d.days)) if (k < cut) delete d.days[k];
    }
    return e;
  }

  // The week's best and a window of week keys. Not recordDay: a week key is not a calendar date, and
  // prevDay on it would throw. daily.v1 and evening.v1 stay on recordDay.
  function recordWeek(d, week, lapTime, context) {
    let newest = "";
    for (const k of Object.keys(d.days)) if (k !== week && k > newest) newest = k;
    const e = recordLap(d.days, week, lapTime, context);
    const anchor = newest && newest < week ? newest : week;
    const cut = shiftWeek(anchor, -HISTORY_WEEKS);
    if (cut) for (const k of Object.keys(d.days)) if (k < cut) delete d.days[k];
    return e;
  }

  // deps.ttDistance: the time-trial distance a staged session runs when its plan names no laps (#9281 m1, off G).
  function create(G, deps = {}) {
    Log.info("game", "DailyChallenge.create");
    const { store } = G, { ttDistance } = deps;
    let active = null;   // the plan of the session being driven, else null
    let savedSeed, savedStream, savedLaps;   // G.seed, the sim stream's position and G.raceLaps from before the Daily (restored by stop)

    function data(key = KEY) {
      const raw = store.get(key, null);
      const d = raw && typeof raw === "object" ? raw : {};
      const days = isObj(d.days) ? d.days : {};
      const st = d.streak && typeof d.streak === "object" ? d.streak : {};
      return { days, streak: { count: Number.isInteger(st.count) ? st.count : 0, last: typeof st.last === "string" ? st.last : null } };
    }
    function today() { const e = data().days[dayKey()]; return isObj(e) ? e : null; }
    const keyOf = (p) => (p && p.weekly ? WEEKLY_KEY : p && p.evening ? EVENING_KEY : KEY);

    // Stage the plan as a TIME TRIAL without starting it: the picker's DAILY follows the select →
    // NEXT → RACE SETTINGS → RACE! contract; open() is the direct start (title door, hooks).
    function select(day, mode = "standard", variant) {
      const p = variant === "weekly" ? weeklyPlan(day) : variant === "evening" ? eveningPlan(day) : plan(day);
      const idx = Tracks.LIST.findIndex((t) => t.id === p.trackId);
      if (idx < 0) return null;
      if (G.records) G.records.restoreDaily();
      GameModes.setFlow(G, "gp"); G.timeTrial = true;
      G.trackIdx = idx;
      G.raceWeather = p.weather; G.raceTimeOfDay = p.tod;
      if (!active) savedLaps = G.raceLaps;
      G.raceLaps = p.laps || ttDistance;
      // The day's seed replaces the session's for this run only: quali-model,
      // reliability and the launch hash draw from G.simSeed(), so leaving it
      // set made every later one-off GP grid depend on having played the Daily.
      if (!active) { savedSeed = G.seed; savedStream = G.simSeed ? G.simSeed(undefined, true) : undefined; }
      if (G.resetRaceDraft) G.resetRaceDraft();   // not a draft RACE SETTINGS should keep for this track
      G.seed = p.seed;
      active = p;
      p.class = mode === "standard" && G.records ? "standard" : "open";
      if (p.class === "standard") G.records.prepareDaily();
      Log.info("game", "DailyChallenge.select " + p.day + " " + p.trackId + " " + p.weather + " " + p.tod);
      return p;
    }

    // Explicit direct start (main-menu DAILY and developer hooks). The seed is
    // staged before startRace so the one grid draw and start hold are the day's.
    function open(day, mode = "standard", variant) {
      const p = select(day, mode, variant);
      if (!p) return null;
      G.startRace();
      return p;
    }

    // Called from onTTLap for every valid lap of an active daily session.
    function record(lapTime, context = null) {
      if (!active || !(lapTime > 0) || !Number.isFinite(lapTime)) return null;
      const key = keyOf(active), d = data(key);
      const day = active.day;
      if (key === WEEKLY_KEY) {
        const e = recordWeek(d, active.week || day, lapTime, context);
        store.set(WEEKLY_KEY, d);
        return e;
      }
      const e = recordDay(d, day, lapTime, context);
      if (key === KEY) store.set(KEY, d); else store.set(EVENING_KEY, d);
      if (key === KEY && typeof Badges !== "undefined") Badges.onStreak(d.streak.count);   // js/career/badges.js: the Daily streak only
      return e;
    }

    // One streak number for share card, share text and encode — live chain before today's lap included.
    function shareStreak(p) {
      if (p.evening || p.weekly) return 0;
      const st = data(keyOf(p)).streak;
      if (st.count <= 0) return 0;
      if (st.last === p.day || st.last === prevDay(p.day)) return st.count;
      return 0;
    }

    // Every share surface describes the same day's class PB, not a slower replay.
    function shareResult() {
      const p = active || plan();
      const day = data(keyOf(p)).days[p.day];
      const context = G.records && G.records.key();
      const e = context ? day && day.classes && day.classes[context] : day;
      const best = e && e.best != null ? e.best : undefined;
      const medal = best != null && typeof Quali !== "undefined" && G.referencePole
        ? Quali.medalFor(best, G.referencePole("medal")) : null;
      const r = { day: p.day, track: p.trackId, trackName: p.trackName, weather: p.weather,
        best, medal, streak: shareStreak(p), class: p.class || "standard" };
      if (p.evening) r.evening = true;   // ShareCode refuses it: a daily code would restage the plain Daily (#8619)
      if (p.weekly) r.weekly = true;   // same refusal: a weekly result is not that day's Daily
      return r;
    }

    // "APEX 26 DAILY 2026-09-03 · MONZA · 1:21.345 · GOLD · STREAK 4"
    function shareText(medal) {
      const p = active || plan(), result = shareResult();
      const context = G.records && G.records.key();
      const parts = [(p.weekly ? "APEX 26 WEEKLY CUP " : p.evening ? "APEX 26 EVENING RUN " : "APEX 26 DAILY ") + p.day, p.trackName.toUpperCase(),
        result.best != null ? G.fmtTime(result.best) : "NO LAP"];
      if (context) parts.push((p.class === "standard" ? "STANDARD CLASS " : "OPEN CLASS ") + Hash32.fnv1a(context).toString(16));
      // No medal passed: TODAY's, from today's class best. The stored ghost's medal
      // (Ghost.medal()) belongs to the records context, which has no day in it, so
      // a later Daily on the same circuit and conditions read another day's GOLD.
      if (medal === undefined) medal = result.medal;
      if (medal) parts.push(medal.toUpperCase());
      if (result.streak > 0) parts.push("STREAK " + result.streak);
      return parts.join(" · ");
    }

    // The card model for today's result, its file name and share text (the preview
    // sheet draws it at tap time); shareCard() renders and delivers it directly.
    function card(medal) {
      if (typeof ShareCardData === "undefined") throw new Error("Share cards are unavailable");
      const p = active || plan(), day = data(keyOf(p)).days[p.day];
      const context = G.records && G.records.key();
      const entry = context ? day && day.classes && day.classes[context] : day;
      const result = shareResult();
      if (medal === undefined) medal = result.medal;
      let link = null;
      // A daily share code restages the DAILY plan, not the evening one: the Evening Run card has no link.
      if (!p.evening && !p.weekly && typeof ShareCode !== "undefined" && ShareCode.encode) {
        const encoded = ShareCode.encode("daily", { ...result, medal });
        if (encoded.ok) link = encoded.url;
      }
      const stem = p.weekly ? "weekly-" : p.evening ? "evening-" : "daily-";
      return { model: ShareCardData.fromDaily(p, entry, medal, result.streak, { link }), name: stem + p.day, text: shareText(medal) };
    }
    async function shareCard(medal) {
      // ShareCard rides LAZY_RESULTS_SHEET (off the boot wall): load it before the first card.
      if (typeof ShareCard === "undefined" && typeof GameResults !== "undefined" && GameResults.ensureLoaded) await GameResults.ensureLoaded();
      if (typeof ShareCard === "undefined") throw new Error("Share cards are unavailable");
      const c = card(medal), blob = await ShareCard.render(c.model, "portrait");
      const title = active && active.weekly ? "APEX 26 WEEKLY CUP" : active && active.evening ? "APEX 26 EVENING RUN" : "APEX 26 DAILY";
      // Preview sheet (share-card-chips.js) passes retry so a blocked Web Share is
      // "Tap SHARE again", not a download. Report "blocked" for the same second tap.
      const result = await ShareCard.deliver(blob, "apex26-" + c.name + ".png",
        { title, text: c.text, url: c.model.link, retry: true });
      if (result === "blocked") return "blocked";
      return result;
    }

    function stop() {
      if (G.records) G.records.restoreDaily();
      // The seed setter ALSO rewinds the draw stream to its start, so "race, Daily, race" repeated the
      // first race's grid jitter and lights-out hold: resume the stream where the Daily found it.
      if (active && savedSeed !== undefined) { if (savedStream !== undefined) G.simSeed(savedSeed, savedStream); else G.seed = savedSeed; }
      if (active && savedLaps !== undefined) G.raceLaps = savedLaps;
      savedSeed = savedStream = savedLaps = undefined; active = null;
    }
    function isActive() { return !!active; }
    function current() { return active; }
    // The streak as it STANDS today: a lap today or yesterday keeps it alive, an
    // older one has already broken it. data().streak keeps its count until the
    // next lap resets it, so reading it raw shows "STREAK 12" after the chain broke.
    function liveStreak() {
      const st = data().streak, day = dayKey();
      return st.count > 0 && (st.last === day || st.last === prevDay(day)) ? st.count : 0;
    }

    return { plan, eveningPlan, weeklyPlan, dayKey, weekKey, select, open, record, shareResult, shareText, card, shareCard, stop, isActive, current, data, today, liveStreak };
  }

  return { create, plan, eveningPlan, weeklyPlan, dayKey, weekKey, prevDay, EVENING_KEY, WEEKLY_KEY };
})();
Object.freeze(DailyChallenge);
