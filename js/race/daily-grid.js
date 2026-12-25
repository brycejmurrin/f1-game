/* Apex 26 — DAILY RESULT GRID (#13568): a spoiler-light, Wordle-style text result for the Daily. Three sector squares coloured against the circuit's reference sector splits (the medal pole cut by the circuit's sector fractions), the day number from a fixed epoch, weather glyph, medal and streak. The exact lap time is hidden unless the player turns SHOW TIME on. Pure text builders plus one DOM mount; no physics, no state of its own beyond the session's SHOW TIME toggle. */
const DailyGrid = (function () {
  "use strict";

  const EPOCH = "2026-01-01";          // DAILY #1
  // SHOW TIME is per page session, never stored: every launch starts spoiler-light (and adds no save key).
  let showTimeOn = false;
  // The time-trial medal ladder as pole multiples (Quali.MEDALS); purple at the gold rung = pole pace.
  const LADDER = [["purple", "gold"], ["green", "silver"], ["yellow", "bronze"]];
  const FALLBACK_K = { gold: 1.0, silver: 1.03, bronze: 1.07 };
  const SQUARE = { purple: "🟪", green: "🟩", yellow: "🟨", white: "⬜", none: "⬛" };
  const WX = { dry: "☀️", overcast: "☁️", wet: "🌦️", rain: "🌧️", storm: "⛈️", fog: "🌫️" };

  // The timing screen's grain: milliseconds. Binary division (90 / 3) must not leave 30.000000000000004.
  const ms = (x) => Math.round(x * 1000) / 1000;
  const valid = (t) => Number.isFinite(t) && t > 0;

  // DAILY #N: whole calendar days since EPOCH, 1-based. Date-only keys parse at UTC midnight, so DST never shifts it.
  function dayNumber(day) {
    const t = Date.parse(day + "T00:00:00Z"), e = Date.parse(EPOCH + "T00:00:00Z");
    if (!Number.isFinite(t)) return null;
    return Math.round((t - e) / 86400000) + 1;
  }

  // The pole lap cut into three reference sectors by the circuit's two split fractions (def.sectors);
  // missing or malformed splits fall back to thirds. null when the pole is unusable.
  function referenceSectorTimes(pole, splits) {
    if (!valid(pole)) return null;
    let a = 1 / 3, b = 2 / 3;
    if (Array.isArray(splits) && splits.length === 2 && splits.every(Number.isFinite) && splits[0] > 0 && splits[0] < splits[1] && splits[1] < 1) [a, b] = splits;
    return [ms(pole * a), ms(pole * (b - a)), ms(pole * (1 - b))];
  }

  // medals: the game's Quali.MEDALS, handed in by the caller (results-sheet); the built-in ladder otherwise.
  let medals = null;
  function useMedals(m) { medals = Array.isArray(m) ? m : null; }
  function medalK() {
    const k = { ...FALLBACK_K };
    if (medals) for (const [m, v] of medals) if (m in k && Number.isFinite(v)) k[m] = v;
    return k;
  }

  // purple at or under pole pace, green within silver, yellow within bronze, white beyond; "none" without data.
  function sectorColour(t, ref, k = medalK()) {
    if (!valid(t) || !valid(ref)) return "none";
    const s = ms(t);
    for (const [colour, medal] of LADDER) if (s <= ms(ref * k[medal])) return colour;
    return "white";
  }

  function squares(sectors, refs) {
    const k = medalK(), out = [];
    for (let i = 0; i < 3; i++) out.push(SQUARE[sectorColour(sectors && sectors[i], refs && refs[i], k)]);
    return out;
  }

  // r: { day, trackName, weather, sectors[3], pole, splits, medal, streak, best, showTime, fmtTime, weekly, evening }
  //   APEX DAILY #NN · MONZA 🌧️
  //   🟪 🟩 🟨
  //   GOLD · 🔥4
  //   Play today's Daily: <link>   (r.link)
  function text(r) {
    const n = dayNumber(r.day);
    const head = (r.weekly ? "APEX WEEKLY CUP " + r.day : r.evening ? "APEX EVENING RUN" + (n ? " #" + n : "") : "APEX DAILY" + (n ? " #" + n : ""))
      + " · " + String(r.trackName || "").toUpperCase() + (WX[r.weather] ? " " + WX[r.weather] : "");
    const fmt = typeof r.fmtTime === "function" ? r.fmtTime : (t) => ms(t).toFixed(3);
    const timeLine = r.showTime ? (valid(r.best) ? fmt(r.best) : "NO LAP") : null;
    const grid = squares(r.sectors, referenceSectorTimes(r.pole, r.splits)).join(" ");
    const tail = [r.medal ? String(r.medal).toUpperCase() : "NO MEDAL"];
    if (Number.isInteger(r.streak) && r.streak > 0) tail.push("🔥" + r.streak);
    return [head, grid + (timeLine ? " · " + timeLine : ""), tail.join(" · ")].join("\n") + (r.link || "");
  }

  // The last line of a copied result. ?go=daily (deep-link.js) opens the READER's day, so it says today's; the Evening
  // Run and Weekly Cup have no door of their own.
  const playLine = (p) => p && (p.weekly || p.evening) ? "\nPlay Apex 26: " + Native.shareBase()
    : "\nPlay today's Daily: " + Native.shareBase() + "?go=daily";

  // Today's result from the live session: the Daily's share result (best, medal, streak) and sector splits only when
  // this session's fastest lap is that stored PB (daily-challenge bestLapSectors); else missing-sector squares.
  function resultOf(G, showTime) {
    const d = G.daily, p = d && d.current ? d.current() : null, res = d && d.shareResult ? d.shareResult() : {};
    const def = G.track && G.track.def;
    const medal = res.medal === "platinum" ? "gold" : res.medal;   // a Daily cannot earn platinum (#10754)
    return { day: res.day || (p && p.day), trackName: res.trackName || (p && p.trackName) || (def && def.name),
      weather: res.weather || (p && p.weather), sectors: d && d.bestLapSectors ? d.bestLapSectors() : null,
      pole: G.referencePole ? G.referencePole("medal") : null, splits: def && def.sectors, medal, streak: res.streak,
      best: res.best, showTime: !!showTime, fmtTime: G.fmtTime, weekly: !!(p && p.weekly), evening: !!(p && p.evening),
      link: playLine(p) };
  }

  function showTime(on) { if (on !== undefined) showTimeOn = !!on; return showTimeOn; }
  function gridText(G, opts) {
    const time = opts && "showTime" in opts ? !!opts.showTime : showTimeOn;
    return text(resultOf(G, time));
  }

  // iPhone: the share sheet with the text; desktop: the clipboard. Resolves "shared" | "copied" | "failed".
  async function deliver(t, clipboard) {
    const nav = globalThis.navigator, coarse = !!globalThis.matchMedia?.("(pointer: coarse)").matches;
    if (coarse && nav && typeof nav.share === "function") {
      try { await nav.share({ text: t }); return "shared"; } catch (e) { if (e && e.name === "AbortError") return "cancelled"; }
    }
    if (clipboard && clipboard.write) return (await clipboard.write(t).catch(() => false)) ? "copied" : "failed";
    return "failed";
  }

  // COPY RESULT GRID + SHOW TIME chips, appended to the results table beside COPY DAILY RESULT.
  // deps: { medals: Quali.MEDALS, clipboard: ApexClipboard } from the caller's scope.
  function mount(container, G, tr, deps = {}) {
    if (!container) return null;
    useMedals(deps.medals);
    const t = typeof tr === "function" ? tr : (k, v, def) => def;
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "sel-chip"; btn.id = "res-daily-grid";
    const label = () => t("results.copyResultGrid", null, "COPY RESULT GRID");
    btn.textContent = label();
    btn.onclick = () => {
      const s = gridText(G);
      deliver(s, deps.clipboard).then((how) => {
        // A refused copy keeps the label and shows the grid in a selectable line after the chip (#14418).
        GhostChallengeCard.copyResult(btn, how !== "failed", s, label(), how === "copied" ? t("results.copied", null, "COPIED")
          : how === "shared" ? t("results.shared", null, "SHARED") : label());
      });
    };
    const tog = document.createElement("button");
    tog.type = "button"; tog.className = "sel-chip"; tog.id = "res-daily-grid-time";
    const paint = () => {
      const on = showTimeOn;
      tog.setAttribute("aria-pressed", on ? "true" : "false");
      tog.textContent = on ? t("results.gridTimeOn", null, "SHOW TIME: ON") : t("results.gridTimeOff", null, "SHOW TIME: OFF");
    };
    tog.onclick = () => { showTimeOn = !showTimeOn; paint(); GhostChallengeCard.copyResult(btn, true, "", label(), label()); };   // a shown grid is stale now
    paint();
    container.appendChild(btn); container.appendChild(tog);
    return { button: btn, toggle: tog };
  }

  return Object.freeze({ EPOCH, showTime, useMedals, SQUARE, WX, dayNumber, referenceSectorTimes, sectorColour, squares, text, resultOf, gridText, playLine, deliver, mount });
})();
