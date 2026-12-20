/* Apex 26 — pure, JSON-safe data models for exported result cards. */
"use strict";

const ShareCardData = (function () {
  const MODEL_KEYS = Object.freeze([
    "v", "kind", "title", "subtitle", "trackId", "trackName", "dayKey",
    "weather", "rows", "hero", "chart", "visual", "display", "link",
  ]);
  const MEDALS = ["gold", "silver", "bronze"];
  const MAX_ROWS = 10;
  const CHART_POINTS = 120;

  function text(value, max) {
    const limit = max || 80;
    const cleaned = String(value == null ? "" : value)
      .replace(/[\x00-\x1f\x7f]/g, " ")
      .replace(/formula\s*1/gi, "GRAND PRIX")
      .trim();
    return Array.from(cleaned).slice(0, limit).join("");
  }
  function lapTime(value) {
    if (!(typeof value === "number" && isFinite(value) && value > 0)) return "NO LAP";
    // ShareCode.clock at call time: this file can load before the menu bundle.
    return ShareCode.clock(value);
  }
  // Every model leaves here in MODEL_KEYS order, an absent key as null (#13596: a
  // builder's literal order never decides the card's key order).
  function freezeModel(input) {
    for (const key of Object.keys(input)) {
      if (!MODEL_KEYS.includes(key)) throw new Error("share-card model has unexpected key: " + key);
    }
    const model = {};
    for (const key of MODEL_KEYS) model[key] = input[key] === undefined ? null : input[key];
    for (const key of ["rows", "hero", "chart", "visual", "display"]) {
      const value = model[key];
      if (Array.isArray(value)) {
        for (const item of value) if (item && typeof item === "object") Object.freeze(item);
        Object.freeze(value);
      } else if (value && typeof value === "object") {
        for (const inner of Object.values(value)) if (Array.isArray(inner)) Object.freeze(inner);
        Object.freeze(value);
      }
    }
    return Object.freeze(model);
  }

  function colour(value) {
    const v = String(value == null ? "" : value).trim();
    return /^#[0-9a-f]{3,8}$/i.test(v) || /^rgba?\([\d.,\s%]+\)$/i.test(v) ? v : null;
  }
  function row(pos, code, name, teamColor, value, you) {
    return { pos: Number.isInteger(pos) && pos > 0 ? pos : null, code: text(code, 4).toUpperCase(),
      name: text(name, 40), teamColor: colour(teamColor), value: text(value, 24).toUpperCase(), you: !!you };
  }
  // Share links are QR payloads: keep the URL intact (no trademark rewrite),
  // accept any http(s) capitalisation, strip only control chars. Over 512 → no link:
  // a cut URL is a broken one (#11947 C2).
  function linkOf(value) {
    const raw = String(value == null ? "" : value).replace(/[\x00-\x1f\x7f]/g, "").trim();
    if (!/^https?:\/\//i.test(raw)) return null;
    return raw.length > 512 ? null : raw;
  }
  function common(opts) {
    return { display: { name: text(opts.displayName, 32) || "DRIVER" }, link: linkOf(opts.link) };
  }
  function obj(value) { return value && typeof value === "object" ? value : {}; }

  // The classified podium, including late retirements, and the player if outside it.
  function fromRace(order, opts) {
    order = Array.isArray(order) ? order.filter((c) => c && typeof c === "object") : [];
    opts = obj(opts);
    const out = typeof opts.dnfOf === "function" ? opts.dnfOf
      : (c) => c.dsq ? "DSQ" : c.retired ? c.dnf || "DNF" : null;
    const status = (c) => {
      const o = out(c);
      return o ? (/^\s*dsq/i.test(o) ? "DSQ" : "DNF") : c.classified === false ? "NC" : null;
    };
    const tint = typeof opts.color === "function" ? opts.color : () => null;
    const points = Array.isArray(opts.points) ? opts.points : null;
    const team = (c) => c.team && typeof c.team === "object" ? c.team.name : "";
    const rows = [];
    order.forEach((c, i) => {
      if (i >= 3 && !c.isPlayer) return;
      const reason = status(c);
      const eligible = !reason || (reason === "DNF" && c.classified === true && !c.dsq);
      if (!eligible && !c.isPlayer) return;
      let value = reason || "";
      if (eligible && points) {
        const bonus = !reason && opts.fastestLap != null && opts.fastestLap === c.driverId ? 1 : 0;
        value = (reason ? reason + " · " : "") + "+" + ((points[i] || 0) + bonus) + " PTS";
      }
      rows.push(row(i + 1, c.code, c.name || team(c), tint(c), value, c.isPlayer));
    });
    const fl = order.find((c) => opts.fastestLap != null && c.driverId === opts.fastestLap);
    const model = {
      v: 1, kind: "race",
      title: text(opts.title, 40).toUpperCase() || "RACE RESULT",
      subtitle: [text(opts.subtitle, 40).toUpperCase(), fl ? "FASTEST LAP " + text(fl.code, 4).toUpperCase() : ""].filter(Boolean).join(" · "),
      trackId: text(opts.trackId, 48), trackName: text(opts.trackName || opts.trackId || "CIRCUIT", 72),
      dayKey: null, weather: text(opts.weather, 24) || null,
      rows, hero: null, chart: null,
    };
    return freezeModel(Object.assign(model, common(opts)));
  }

  // A championship table: standings rows already ranked [{code,name,teamColor,value,you}],
  // clamped to ten — the player's row replaces the tenth when they stand lower.
  function fromSeason(standings, opts) {
    standings = Array.isArray(standings) ? standings.filter((r) => r && typeof r === "object") : [];
    opts = obj(opts);
    const ranked = standings.map((r, i) => row(i + 1, r.code, r.name, r.teamColor, r.value, r.you));
    const rows = ranked.slice(0, MAX_ROWS);
    const self = ranked.findIndex((r) => r.you);
    if (self >= MAX_ROWS) rows[MAX_ROWS - 1] = ranked[self];
    const round = Number.isInteger(opts.round) && opts.round >= 0 ? opts.round : null;
    const rounds = Number.isInteger(opts.rounds) && opts.rounds > 0 ? opts.rounds : null;
    const final = round != null && rounds != null && round >= rounds;
    const model = {
      v: 1, kind: "season",
      title: final ? "FINAL CHAMPIONSHIP" : "CHAMPIONSHIP",
      subtitle: final ? "SEASON COMPLETE" : round != null && rounds != null ? "AFTER ROUND " + round + " / " + rounds : "",
      trackId: "", trackName: text(opts.headline || (rows[0] ? rows[0].code + " LEADS" : "STANDINGS"), 72),
      dayKey: null, weather: null, rows, hero: null, chart: null,
    };
    return freezeModel(Object.assign(model, common(opts)));
  }

  // One career.history entry, as rollover() writes it.
  function fromCareerYear(entry, opts) {
    entry = obj(entry); opts = obj(opts);
    const n = (v) => Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
    const pos = n(entry.pos), cPos = n(entry.cPos);
    const year = Number.isInteger(entry.year) ? entry.year : null;
    const rows = [
      row(null, "", "WORLD CHAMPION", null, text(entry.champion, 4).toUpperCase() || "—"),
      row(null, "", "CONSTRUCTORS", opts.teamColor, cPos ? "P" + cPos + " · " + (n(entry.cPts) || 0) + " PTS" : "—"),
      row(null, "", "WINS / PODIUMS", null, (n(entry.wins) || 0) + " / " + (n(entry.podiums) || 0)),
    ];
    const model = {
      v: 1, kind: "career",
      title: year ? "CAREER · SEASON " + year : "CAREER SEASON",
      subtitle: pos === 1 ? "WORLD CHAMPION" : "",
      trackId: "", trackName: text(opts.teamName || entry.team || "TEAM", 72).toUpperCase(),
      dayKey: null, weather: null, rows,
      hero: { label: "DRIVERS' CHAMPIONSHIP", value: pos ? "P" + pos + " · " + (n(entry.pts) || 0) + " PTS" : "—", medal: null, streak: null },
      chart: null,
    };
    return freezeModel(Object.assign(model, common(opts)));
  }

  // A ghost lap {time, t[], s[]}: valid when its arrays are finite and monotonic.
  function lap(g) {
    if (!g || typeof g !== "object" || !(g.time > 0) || !isFinite(g.time)) return null;
    const t = g.t, s = g.s;
    if (!Array.isArray(t) || !Array.isArray(s) || t.length < 2 || t.length !== s.length) return null;
    for (let i = 0; i < t.length; i++) {
      if (!isFinite(t[i]) || !isFinite(s[i]) || (i && (t[i] < t[i - 1] || s[i] < s[i - 1]))) return null;
    }
    return g;
  }
  // Time at arc distance `at`, linear between samples (Ghost.timeAt's rule).
  // span > 1e-6 is a chart time-axis blend. Ghost.MIN_SAMPLE_SPAN is a sample gate
  // and stays on Ghost.timeAt / GhostShare.timeAt: do not unify the two.
  function timeAt(g, at) {
    const s = g.s, t = g.t, n = s.length;
    if (at <= s[0]) return t[0];
    if (at >= s[n - 1]) return t[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid] <= at) lo = mid; else hi = mid; }
    const span = s[hi] - s[lo];
    return t[lo] + (span > 1e-6 ? (t[hi] - t[lo]) * (at - s[lo]) / span : 0);
  }
  const round = (v, p) => Math.round(v * p) / p;
  function signed(v) {
    const r = round(v, 1000);
    return (r >= 0 ? "+" : "−") + Math.abs(r).toFixed(3);
  }

  // Your lap `a` against ghost `b` (or alone), resampled to <= 120 points over the
  // shared distance: speed is ds/dt between samples (km/h), delta is a - b at
  // each point and its last point is exactly the finish delta a.time - b.time.
  function fromGhost(a, b, opts) {
    opts = obj(opts);
    a = lap(a); b = lap(b);
    if (!a) b = null;   // no own lap: a solo card, never a VS/DELTA card with no value
    let chart = null, delta = null;
    if (a) {
      const s0 = Math.max(a.s[0], b ? b.s[0] : -Infinity);
      const s1 = Math.min(a.s[a.s.length - 1], b ? b.s[b.s.length - 1] : Infinity);
      if (s1 > s0) {
        const n = Math.max(2, Math.min(CHART_POINTS, a.s.length)), step = (s1 - s0) / (n - 1);
        const at = (k) => s0 + step * k;
        const speed = (g, k) => {
          const lo = Math.min(k, n - 2), dt = timeAt(g, at(lo + 1)) - timeAt(g, at(lo));
          return dt > 1e-6 ? round(step / dt * 3.6, 10) : 0;
        };
        chart = { s: [], a: [], b: b ? [] : null, d: b ? [] : null };
        for (let k = 0; k < n; k++) {
          chart.s.push(round((at(k) - s0) / (s1 - s0), 1000));
          chart.a.push(speed(a, k));
          if (b) {
            chart.b.push(speed(b, k));
            chart.d.push(k === n - 1 ? round(a.time - b.time, 1000) : round(timeAt(a, at(k)) - timeAt(b, at(k)), 1000));
          }
        }
      }
      if (b) delta = round(a.time - b.time, 1000);
    }
    const rival = text(opts.rivalName, 24).toUpperCase() || "GHOST";
    const rows = a ? [row(null, "", text(opts.name, 24).toUpperCase() || "YOU", null, lapTime(a.time), true)] : [];
    if (a && b) rows.push(row(null, "", rival, null, lapTime(b.time)));
    const model = {
      v: 1, kind: "ghost",
      title: b ? "LAP VS " + rival : "PERSONAL BEST LAP",
      subtitle: text(opts.subtitle, 48).toUpperCase(),
      trackId: text(opts.trackId, 48), trackName: text(opts.trackName || opts.trackId || "CIRCUIT", 72),
      dayKey: /^\d{4}-\d{2}-\d{2}$/.test(opts.day || "") ? opts.day : null, weather: text(opts.weather, 24) || null,
      rows,
      hero: { label: b ? "DELTA" : "LAP", value: delta != null ? signed(delta) : lapTime(a && a.time), medal: null, streak: null },
      chart,
    };
    return freezeModel(Object.assign(model, common(opts)));
  }

  function fromDaily(plan, entry, medal, streak, opts) {
    plan = plan && typeof plan === "object" ? plan : {};
    entry = entry && typeof entry === "object" ? entry : {};
    opts = opts && typeof opts === "object" ? opts : {};
    const day = /^\d{4}-(\d{2}-\d{2}|W\d{2})$/.test(plan.day || "") ? plan.day : null;
    const weekly = /W/.test(day || "");   // the weekly plan's key is an ISO week
    const medalName = typeof medal === "string" && MEDALS.includes(medal.toLowerCase())
      ? medal.toUpperCase() : null;
    const streakCount = Number.isInteger(streak) && streak > 0 ? streak : null;
    const conditions = [day, text(plan.weather, 24).toUpperCase(), text(plan.tod, 24).toUpperCase()].filter(Boolean);
    const model = {
      v: 1,
      kind: "daily",
      title: weekly ? "WEEKLY CHALLENGE" : plan.evening === true ? "EVENING RUN" : "DAILY CHALLENGE",   // #8664
      subtitle: conditions.join(" · "),
      trackId: text(plan.trackId, 48),
      trackName: text(plan.trackName || plan.trackId || "CIRCUIT", 72),
      dayKey: day,
      weather: text(plan.weather, 24) || null,
      rows: [],
      hero: { label: "BEST LAP", value: lapTime(entry.best), medal: medalName, streak: streakCount },
      chart: null,
    };
    return freezeModel(Object.assign(model, common(opts)));
  }

  function fromCabinet(snap, items, opts) {
    snap = snap && typeof snap === "object" ? snap : {};
    items = Array.isArray(items) ? items : [];
    opts = obj(opts);
    const rows = items.slice(0, MAX_ROWS).map((item, i) => row(i + 1, "", item && item.label, null, item && item.kind, false));
    const model = {
      v: 1,
      kind: "cabinet",
      title: "TROPHY CABINET",
      subtitle: text((snap.tierLabel || "ROOKIE")
        + (snap.frame && snap.frame !== "rookie" ? " · PROFILE FRAME" : "")
        + " · COSMETIC REWARDS", 48).toUpperCase(),
      trackId: "",
      trackName: "DRIVER RATING",
      dayKey: null,
      weather: null,
      rows,
      hero: { label: "RATING", value: String(clampRating(snap.rating)), medal: null, streak: null },
      chart: null,
    };
    return freezeModel(Object.assign(model, common(opts)));
  }
  // A livery design card (#13596): the paint's colours for the car and helmet
  // silhouette, the design name, a short code fingerprint and the remix note.
  // `design` = { name, teamName, colors: { body, accent, design, helmetBase, helmetAccent }, code, finish }.
  function fromDesign(design, opts) {
    design = obj(design); opts = obj(opts);
    const c = obj(design.colors);
    const body = colour(c.body) || "#d0d4dc";
    const visual = {
      body, accent: colour(c.accent) || body, design: colour(c.design) || colour(c.accent) || body,
      helmetBase: colour(c.helmetBase) || body, helmetAccent: colour(c.helmetAccent) || colour(c.accent) || body,
      finish: text(design.finish, 16).toUpperCase() || null,
    };
    const code = /^APXL1\.[A-Za-z0-9_.~-]+$/.test(String(design.code || "")) ? design.code : "";
    const short = code ? "APXL1·" + codeTag(code) : "";
    const rows = [row(null, "", "TEAM", null, text(design.teamName, 24).toUpperCase() || "—")];
    if (visual.finish) rows.push(row(null, "", "FINISH", null, visual.finish));
    if (short) rows.push(row(null, "", "CODE", null, short));
    rows.push(row(null, "", short ? "REMIX: OPEN THE CODE, EDIT IN GARAGE" : "REMIX IN GARAGE › LIVERY", null, ""));
    return freezeModel(Object.assign({
      v: 1, kind: "design",
      title: "LIVERY DESIGN",
      subtitle: text(opts.subtitle || "CAR + HELMET", 48).toUpperCase(),
      trackId: "", trackName: text(design.name, 40).toUpperCase() || "CUSTOM LIVERY",
      dayKey: null, weather: null, rows, hero: null, chart: null, visual,
    }, common(opts)));
  }
  // A garage livery as fromDesign's `design`: colours are rgb triples 0..1 (stored) or
  // #hex (an editor input); the helmet falls back to the body and accent.
  function designOf(team, liv, code) {
    liv = obj(liv);
    const css = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
      ? "#" + v.map((n) => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, "0")).join("")
      : typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null;
    const body = css(liv.cover) || css(liv.c1), accent = css(liv.c2) || body;
    return {
      name: typeof liv.name === "string" ? liv.name : "", teamName: obj(team).name, finish: liv.finish, code,
      colors: { body, accent, design: css(liv.patternTint) || accent,
        helmetBase: css(liv.helmetBase) || body, helmetAccent: css(liv.helmetAccent) || accent },
    };
  }
  // Six hex digits of FNV-1a over the code: a tag a friend can match to the pasted code.
  function codeTag(code) {
    let h = 0x811c9dc5;
    for (let i = 0; i < code.length; i++) { h ^= code.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return (h >>> 8).toString(16).toUpperCase().padStart(6, "0");
  }
  // SEASON RECAP (#13596 part 2): personal stats from what is already stored. PURE over
  // `src` = { laps: [{ kind: "daily"|"evening"|"weekly", key, trackId, trackName, laps }],
  // streak: { count }, medals: apex26.ttMedals.v1 ({ circuit: { class: medal } }),
  // badges: { got: { id: ts } }, climb: { gained, trackId, trackName } | null }.
  // Empty or junk input gives zeros and nulls, never a throw.
  const MEDAL_TIERS = ["platinum", "gold", "silver", "bronze"];
  const DAY_MS = 86400000;
  function recapOf(src) {
    src = obj(src);
    const count = (v) => Number.isInteger(v) && v > 0 ? v : 0;
    const entries = (Array.isArray(src.laps) ? src.laps : []).filter((e) => e && typeof e === "object" && count(e.laps));
    const byTrack = new Map();
    let laps = 0;
    for (const e of entries) {
      laps += e.laps;
      const id = text(e.trackId, 48);
      if (!id) continue;
      const t = byTrack.get(id) || { trackId: id, trackName: text(e.trackName || id, 72), laps: 0 };
      t.laps += e.laps;
      byTrack.set(id, t);
    }
    let favourite = null;   // most laps; a tie goes to the lower id, so the card never flickers
    for (const t of byTrack.values()) {
      if (!favourite || t.laps > favourite.laps || (t.laps === favourite.laps && t.trackId < favourite.trackId)) favourite = t;
    }
    // Longest run of consecutive Daily days with a lap, over the kept window, never
    // below the stored live streak (the window drops days older than 60).
    const days = entries.filter((e) => e.kind === "daily" && /^\d{4}-\d{2}-\d{2}$/.test(e.key))
      .map((e) => Date.parse(e.key + "T00:00:00Z")).filter(Number.isFinite).sort((a, b) => a - b);
    let longest = 0, run = 0;
    days.forEach((t, i) => {
      run = i && Math.round((t - days[i - 1]) / DAY_MS) === 1 ? run + 1 : i && t === days[i - 1] ? run : 1;
      if (run > longest) longest = run;
    });
    longest = Math.max(longest, count(obj(src.streak).count));
    // Each circuit's best medal over its record classes, tallied by tier.
    const medals = { platinum: 0, gold: 0, silver: 0, bronze: 0 };
    for (const row of Object.values(obj(src.medals))) {
      let best = -1;
      for (const m of Object.values(obj(row))) {
        const rank = MEDAL_TIERS.indexOf(typeof m === "string" ? m.toLowerCase() : "");
        if (rank >= 0 && (best < 0 || rank < best)) best = rank;
      }
      if (best >= 0) medals[MEDAL_TIERS[best]]++;
    }
    const badges = Object.values(obj(obj(src.badges).got)).filter((ts) => Number.isFinite(ts) && ts > 0).length;
    const c = obj(src.climb);
    const climb = count(c.gained) ? { gained: c.gained, trackName: text(c.trackName || c.trackId, 72) } : null;
    return { favourite, laps, longest, medals, badges, climb };
  }
  // recapOf's `src` read from the stores at tap time. It lives here, in the lazy share-card
  // bundle, so the boot bundle carries none of it (#14006): the Daily / Evening / Weekly lap
  // rows on each key's plan circuit (DailyChallenge.plan / weeklyPlan, both eager),
  // apex26.ttMedals.v1 (SessionRecords.MEDALS_KEY) and the badges with their best climb.
  function recapSource(store) {
    const get = (key) => { try { return obj(store && store.get(key, null)); } catch (_) { return {}; } };
    const laps = [];
    for (const [kind, key] of [["daily", "daily.v1"], ["evening", DailyChallenge.EVENING_KEY], ["weekly", DailyChallenge.WEEKLY_KEY]]) {
      for (const [k, e] of Object.entries(obj(get(key).days))) {
        if (!e || typeof e !== "object") continue;
        const p = kind === "weekly" ? DailyChallenge.weeklyPlan(k) : DailyChallenge.plan(k);
        laps.push({ kind, key: k, trackId: p.trackId, trackName: p.trackName, laps: e.laps });
      }
    }
    const b = Badges.read();
    return { laps, streak: get("daily.v1").streak, medals: get("ttMedals.v1"), badges: b,
      climb: b.climb ? { gained: b.climb.gained, trackName: Badges.trackName(b.climb.trackId) } : null };
  }
  function medalLine(m) {
    const parts = MEDAL_TIERS.filter((k) => m[k] > 0).map((k) => m[k] + " " + k.toUpperCase());
    return parts.length ? parts.join(" · ") : "—";
  }
  // The recap card from recapOf's `src`: a TOTAL LAPS hero over one row per stat; `opts.year` names the season.
  function fromRecap(src, opts) {
    const s = recapOf(src);
    opts = obj(opts);
    const year = Number.isInteger(opts.year) ? opts.year : null;
    const fav = s.favourite;
    const rows = [
      row(null, "", "FAVOURITE CIRCUIT", null, fav ? text(fav.trackName, 18).toUpperCase() : "—"),
      row(null, "", "MEDALS", null, medalLine(s.medals)),
      row(null, "", "LONGEST STREAK", null, s.longest ? s.longest + (s.longest === 1 ? " DAY" : " DAYS") : "—"),
      row(null, "", "BEST OVERTAKE", null, s.climb ? "+" + s.climb.gained + " PLACES" : "—"),
      row(null, "", "BADGES", null, String(s.badges)),
    ];
    return freezeModel(Object.assign({
      v: 1, kind: "recap",
      title: year ? "SEASON RECAP · " + year : "SEASON RECAP",
      subtitle: s.laps ? (fav ? "MOST LAPS AT " + text(fav.trackName, 32).toUpperCase() : "") : "NO LAPS YET · DRIVE A DAILY TO START",
      trackId: fav ? fav.trackId : "", trackName: text(opts.headline, 40).toUpperCase() || "YOUR YEAR IN APEX 26",
      dayKey: null, weather: null, rows,
      hero: { label: "TOTAL LAPS", value: String(s.laps), medal: null, streak: null },
      chart: null,
    }, common(opts)));
  }
  function clampRating(n) {
    const v = Number(n);
    return Number.isFinite(v) ? Math.max(0, Math.min(99, Math.round(v))) : 0;
  }

  // MAX_ROWS / CHART_POINTS / MODEL_KEYS are internal caps; tests read them through _test (#13507 m1).
  return Object.freeze({
    lapTime, timeAt, fromDaily, fromGhost, fromRace, fromSeason, fromCareerYear, fromCabinet, fromDesign, designOf, codeTag, recapOf, recapSource, fromRecap,
    _test: Object.freeze({ MODEL_KEYS, MAX_ROWS, CHART_POINTS }),
  });
})();
Object.freeze(ShareCardData);
