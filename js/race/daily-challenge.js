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
  // One builder for the Daily and the Weekly Cup: hash keys "<prefix>:<key>[:<field>]", unchanged since daily.v1.
  function planOf(prefix, key) {
    const h = (field, n) => Hash32.mix(Hash32.fnv1a(prefix + ":" + key + ":" + field)) % n;
    const pool = Tracks.SEASON, track = pool[h("track", pool.length)];
    return {
      day: key, trackId: track.id, trackName: track.name || track.id,
      weather: WEATHER[h("wx", WEATHER.length)],
      tod: TOD[h("tod", TOD.length)],
      seed: Hash32.mix(Hash32.fnv1a(prefix + ":" + key)) || 1,
    };
  }
  function plan(day = dayKey()) { return planOf("daily", day); }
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
  function weeklyPlan(week = weekKey()) {
    week = asWeek(week);
    return { ...planOf("weekly", week), week, weekly: true };
  }

  function validLap(t) { return Number.isFinite(t) && t > 0; }
  const lapMs = (t) => Math.round(t * 1000) / 1000;

  // Persistence and badges belong to record(); the period's streak and
  // retention rules belong to recordDay and recordWeek.
  function recordLap(days, key, lapTime, context) {
    // Set best before laps to preserve the serialized record order.
    function update(row) {
      if (!isObj(row)) row = {};
      if (!validLap(row.best) || lapTime < row.best) row.best = +lapTime.toFixed(3);
      row.laps = Number.isFinite(row.laps) ? row.laps + 1 : 1;
      return row;
    }
    const e = days[key] = update(days[key]);
    if (context != null) {
      if (!isObj(e.classes)) e.classes = {};
      e.classes[context] = update(e.classes[context]);
    }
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
    let lapSectors = null;   // the fastest lap's own splits (#13568)
    let savedSeed, savedStream, savedLaps;   // G.seed, the sim stream's position and G.raceLaps from before the Daily (restored by stop)

    function data(key = KEY) {
      const raw = store.get(key, null);
      const d = isObj(raw) ? raw : {};
      const days = isObj(d.days) ? d.days : {};
      const st = isObj(d.streak) ? d.streak : {};
      return { days, streak: { count: Number.isInteger(st.count) ? st.count : 0, last: typeof st.last === "string" ? st.last : null } };
    }
    function today() { const e = data().days[dayKey()]; return isObj(e) ? e : null; }
    const keyOf = (p) => (p && p.weekly ? WEEKLY_KEY : p && p.evening ? EVENING_KEY : KEY);

    // Stage the plan as a TIME TRIAL without starting it (picker: select → NEXT → RACE!); open() starts it.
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
      // The day's seed is for this run only: G.simSeed() feeds later GP grids too.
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
    function record(lapTime, context = null, p = active) {
      if (!p || !validLap(lapTime)) return null;
      const key = keyOf(p);
      // G.sectorLast is written at the line, before onTTLap.
      if (lapSectors?.p !== p || lapTime < lapSectors.t) lapSectors = { p, t: lapTime, s: G.sectorLast?.slice(0, 3) };
      store.refreshLaps?.(key);
      const d = data(key), day = p.day;
      if (key === WEEKLY_KEY) {
        const e = recordWeek(d, p.week || day, lapTime, context);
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
      const best = validLap(e?.best) ? e.best : undefined;
      const medal = best != null && G.referencePole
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
      // No medal passed: TODAY's class best, never Ghost.medal() (no day in its context).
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
      // GameResults (results-boot.js) loads eagerly before this file: no guard.
      if (typeof ShareCard === "undefined" && GameResults.ensureLoaded) await GameResults.ensureLoaded();
      if (typeof ShareCard === "undefined") throw new Error("Share cards are unavailable");
      const c = card(medal), blob = await ShareCard.render(c.model, "portrait");
      const title = active && active.weekly ? "APEX 26 WEEKLY CUP" : active && active.evening ? "APEX 26 EVENING RUN" : "APEX 26 DAILY";
      // Preview sheet (share-card-chips.js) passes retry so a blocked Web Share is
      // "Tap SHARE again", not a download; deliver's "blocked" is returned as-is for the same second tap.
      // An oversized card comes back as JPEG (ShareCard.render's byte budget): name it by its type (#12544).
      return ShareCard.deliver(blob, "apex26-" + c.name + ShareCard.extension(blob),
        { title, text: c.text, url: c.model.link, retry: true });
    }

    function stop() {
      if (G.records) G.records.restoreDaily();
      // The seed setter rewinds the draw stream: resume it where the Daily found it.
      if (active && savedSeed !== undefined) { if (savedStream !== undefined) G.simSeed(savedSeed, savedStream); else G.seed = savedSeed; }
      if (active && savedLaps !== undefined) G.raceLaps = savedLaps;
      savedSeed = savedStream = savedLaps = undefined; active = null; lapSectors = null;
    }
    // The season recap's lap rows (#13596): every kept day or week of the three stores, on its plan's circuit.
    function recapLaps() {
      const out = [];
      for (const [kind, key] of [["daily", KEY], ["evening", EVENING_KEY], ["weekly", WEEKLY_KEY]]) {
        for (const [k, e] of Object.entries(data(key).days)) {
          const p = !isObj(e) ? null : key === WEEKLY_KEY ? weeklyPlan(k) : plan(k);
          if (p) out.push({ kind, key: k, trackId: p.trackId, trackName: p.trackName, laps: e.laps });
        }
      }
      return out;
    }
    const isActive = () => !!active, current = () => active;
    // The streak as it STANDS today: a lap today or yesterday keeps it alive (raw data().streak outlives a break).
    function liveStreak() { return shareStreak({ day: dayKey() }); }

    // Result-grid squares follow this session's fastest lap only when that lap is the stored class PB (#14884).
    function bestLapSectors() {
      if (!active || lapSectors?.p !== active || !lapSectors.s) return null;
      const p = active, context = G.records && G.records.key();
      const day = data(keyOf(p)).days[p.day];
      const e = context ? day && day.classes && day.classes[context] : day;
      const stored = validLap(e?.best) ? e.best : null;
      if (stored != null && lapMs(lapSectors.t) !== lapMs(stored)) return null;
      return lapSectors.s.slice();
    }
    return { plan, eveningPlan, weeklyPlan, dayKey, weekKey, select, open, record, shareResult, shareText, card, shareCard, stop, isActive, bestLapSectors, current, data, today, liveStreak, recapLaps, game: () => G };
  }

  return { create, plan, eveningPlan, weeklyPlan, dayKey, weekKey, prevDay, EVENING_KEY, WEEKLY_KEY };
})();
Object.freeze(DailyChallenge);
