/* Apex 26 — broadcast-profile lower thirds, battle bar and fastest-lap banner.
   Reads G.ranked; shares OverlayFeed's v1 battle/gap frame; the fastest-lap
   holder comes from opts.fastest() (Broadcast). */
const TvGraphics = (function () {
  "use strict";

  const TICK_S = .25;
  const LOWER_S = 5;

  function codeOf(c) { return String(c && (c.code || c.id || c.num) || "—"); }
  // Live cars carry only c.best (#5941): the lowest holds FASTEST LAP. `holder` (Broadcast's script code) overrides.
  function snapshot(ranked, holder) {
    const scripted = holder !== undefined;
    const rows = (ranked || []).map((c, i) => ({ code: codeOf(c), pos: Number.isFinite(c.pos) ? c.pos : i + 1,
      fastest: scripted ? codeOf(c) === holder : !!(c.fastest || c.fastestLap), best: c.best > 0 ? c.best : Infinity }));
    if (scripted) return rows;
    const top = rows.reduce((a, r) => (r.best < (a ? a.best : Infinity) ? r : a), null);
    if (top) top.fastest = true;
    return rows;
  }
  function diff(previous, ranked, holder) {
    const next = snapshot(ranked, holder), old = new Map(), now = new Map();
    for (const row of previous || []) old.set(row.code, row.pos);
    for (const row of next) now.set(row.code, row.pos);
    let lower = null, fastest = null, held = Infinity;
    // A holder who retires leaves the mark to no one.
    for (const r of previous || []) if (r.fastest && r.best < held) held = r.best;
    for (const row of next) {
      const from = old.get(row.code);
      if (from != null && row.pos < from && (!lower || row.pos < lower.to)) {
        // The car PASSED was ahead and is still racing behind: a retirement is no overtake (#5885).
        const over = (previous || []).find((r) => r.pos < from && now.get(r.code) > row.pos);
        if (over) lower = { code: row.code, from, to: row.pos, over: over.code };
      }
      if (!row.fastest) continue;
      const was = (previous || []).find((r) => r.code === row.code);
      if ((!was || !was.fastest) && (holder || row.best === Infinity || row.best < held)) fastest = { code: row.code };
    }
    return { snapshot: next, lower, fastest };
  }

  const FLAGS = ["green", "yellow", "vsc", "sc", "red"];   // G.cautionLevel() 0..4
  const flagOf = (G) => FLAGS[G.cautionLevel ? G.cautionLevel() : 0] || "green";
  function addStyle(doc) {
    if (doc.querySelector && doc.querySelector("#tvg-style")) return;
    const style = doc.createElement("style");
    style.id = "tvg-style";
    style.textContent = [
      "@layer hud{", // Keep defaults below the spectator overrides in watch-transport.css.
      "#tvg{position:fixed;inset:0;z-index:24;pointer-events:none;color:#fff;font:800 13px/1.15 system-ui,sans-serif;letter-spacing:.08em}",
      "#tvg [hidden]{display:none!important}.tvg-battle{position:absolute;top:8%;left:50%;translate:-50% 0;padding:9px 14px;border-top:4px solid #e10600;background:rgba(7,8,13,.9);font-variant-numeric:tabular-nums}",
      "#tvg-lower{position:absolute;left:7%;bottom:18%;min-width:260px;padding:13px 18px;border-left:5px solid #e10600;background:rgba(7,8,13,.93);font-size:16px}",
      "#tvg-lower::before{content:'OVERTAKE';display:block;margin-bottom:4px;color:#b7bac5;font-size:10px;letter-spacing:.18em}",
      "#tvg-fastest{position:absolute;right:6%;bottom:18%;padding:12px 16px;border-left:5px solid #b94cff;background:rgba(7,8,13,.93);color:#e29cff}",
      "}",
    ].join("");
    doc.head.appendChild(style);
  }

  /** opts.fastest(): holder code or null. */
  function create(G, parent, opts) {
    const holderOf = typeof opts?.fastest === "function" ? opts.fastest : null;
    const doc = typeof document !== "undefined" ? document : null;
    if (!doc) return { tick() {}, stop() {}, reset() {}, status: () => null, element: () => null };
    addStyle(doc);
    const host = doc.createElement("section");
    host.id = "tvg";
    host.setAttribute("role", "region");
    host.setAttribute("aria-label", "Broadcast race graphics");
    const lower = doc.createElement("div"); lower.id = "tvg-lower"; lower.hidden = true;
    const battle = doc.createElement("div"); battle.className = "tvg-battle"; battle.setAttribute("data-bc-battle", ""); battle.hidden = true;
    const fastest = doc.createElement("div"); fastest.id = "tvg-fastest"; fastest.hidden = true;
    host.append(lower, battle, fastest);
    (parent || doc.body).appendChild(host);

    let previous = null, wait = 0, seq = 0, lowerFor = 0, fastestCode = "", idle = false;
    // Change-guarded writes: a 0.25 s tick with nothing new touches no DOM (#11263 D1).
    function write(el, v) { if (el.textContent !== v) el.textContent = v; }
    function show(el, on) { if (el.hidden === on) el.hidden = !on; }
    function reset() {
      previous = null; wait = 0; lowerFor = 0; fastestCode = "";
      show(lower, false); show(battle, false); show(fastest, false);
    }
    function tick(dt, force, field = G?.ranked) {
      const on = G && (opts?.spectator || G.hudPrefs?.hudProfile === "broadcast") && (G.state === "race" || G.state === "count");
      show(host, !!on);
      if (!on) { if (!idle) { reset(); idle = true; } return null; }
      idle = false;
      wait -= Number.isFinite(dt) ? dt : 0;
      lowerFor = Math.max(0, lowerFor - (Number.isFinite(dt) ? dt : 0));
      if (lowerFor <= 0) show(lower, false);
      if (!force && wait > 0) return null;
      wait = TICK_S;
      const ranked = typeof field === "function" ? field() : Array.isArray(field) ? field : [];
      const frame = OverlayFeed.frame({
        seq: ++seq, t: Number(G.raceT) || 0, state: G.state, track: G.track && G.track.def && G.track.def.id,
        lap: G.player && G.player.lap, laps: G.lapsTarget,
        flag: flagOf(G), ranked, sectorLast: G.sectorLast, sectorBests: G.sectorBests,
        fieldSectorBests: G.fieldSectorBests,
        vScale: !opts?.spectator && G.pace ? G.pace.vScale : 1,
      });
      let holder;
      try { if (holderOf) holder = holderOf() || null; } catch (_) { /* replay mid-seek: per-car flags */ }
      const change = diff(previous, ranked, holder);
      previous = change.snapshot;
      if (change.lower) {
        write(lower, change.lower.code + "  P" + change.lower.from + " → P" + change.lower.to
          + (change.lower.over ? "  ·  PASSED " + change.lower.over : ""));
        show(lower, true); lowerFor = LOWER_S;
      }
      show(battle, !!frame.battle);
      write(battle, frame.battle
        ? "BATTLE  " + frame.battle.ahead + "  ·  " + frame.battle.behind + "   " + frame.battle.gapS.toFixed(2) + "s"
        : "");
      if (holder !== undefined) fastestCode = holder || "";
      else if (change.fastest) fastestCode = change.fastest.code;
      show(fastest, !!fastestCode);
      write(fastest, fastestCode ? "FASTEST LAP  ·  " + fastestCode : "");
      return { frame, lower: change.lower, fastest: change.fastest };
    }
    function stop() { reset(); idle = false; host.remove(); }
    function status() { return { on: !host.hidden, lower: !lower.hidden, battle: !battle.hidden, fastest: !fastest.hidden }; }
    return { tick, stop, reset, status, element: () => host };
  }

  return { diff, flagOf, create };
})();
Object.freeze(TvGraphics);
