/* Apex 26 — the REGULATION CHANGE briefing and the PRE-SEASON TEST comparison (#13578).
 *
 * READ-ONLY OVER THE ERA. js/career/regulations.js decides what is legal and
 * Parts._resolve() enforces it; this module only DESCRIBES a rule change to the
 * player: which classes went, which of their researched parts are shelved, and
 * how the change moves each team's build. It never edits career.owned, a fitted
 * build or an AI bag. The one thing it writes is the player's best lap per
 * circuit per year (career.bests), so the pre-season test has a reference.
 *
 * PACE IS AN ESTIMATE FROM PARTS ALONE: the mean of the four resolved stat
 * multipliers (Parts.getMods) under last era's ruleset vs this era's. Team base
 * stats and development (Career.paceMult) do not change with the rules, so they
 * cancel out of a before/after comparison and are left out on purpose.
 */
const RegulationBriefing = (function () {
  "use strict";

  const STATS = ["speed", "accel", "cornering", "braking"];
  // Best laps kept per circuit: this year and last year is all the test reads.
  const BEST_YEARS = 2;

  const catOf = (catId) => Parts.CATALOG.find((c) => c.id === catId) || null;
  const optOf = (cat, id) => (cat ? cat.options.find((o) => o.id === id) || null : null);
  const optName = (cat, o) => (Parts.optLabel ? Parts.optLabel(cat.id, o) : o.name || o.id);
  const catName = (cat) => (Parts.catLabel ? Parts.catLabel(cat) : cat.name || cat.id);

  /** The classes an era bans, grouped by category, in catalog order. */
  function bannedClasses(eraId) {
    const banned = Regulations.bannedIds(eraId), out = [];
    if (!banned.size) return out;
    for (const cat of Parts.CATALOG) {
      const options = cat.options.filter((o) => banned.has(Regulations.banKey(cat.id, o.id)))
        .map((o) => ({ id: o.id, label: optName(cat, o), cost: o.cost || 0 }));
      if (options.length) out.push({ cat: cat.id, label: catName(cat), options });
    }
    return out;
  }

  /** The player's OWNED parts the era makes illegal. `owned` holds ownership
   *  keys (Parts.ownId); `fitted` maps category → plain option id. Shelved, not
   *  lost: career.owned keeps them and they come back when the era lapses. */
  function shelvedParts(owned, fitted, eraId) {
    const banned = Regulations.bannedIds(eraId), have = new Set(owned || []), out = [];
    if (!banned.size) return out;
    for (const cat of Parts.CATALOG) {
      for (const o of cat.options) {
        if (!o.cost || !banned.has(Regulations.banKey(cat.id, o.id)) || !have.has(Parts.ownId(o))) continue;
        out.push({ cat: cat.id, catLabel: catName(cat), id: o.id, label: optName(cat, o),
          fitted: !!(fitted && fitted[cat.id] === o.id) });
      }
    }
    return out;
  }

  // Run `fn` with one era's predicate installed, then put the live ruleset back
  // exactly (the CareerAiDev.worksSetup pattern): an estimate must never leave
  // the grid resolving under a different era.
  function underEra(eraId, fn) {
    const liveFn = Parts.legality ? Parts.legality() : null, liveKey = Parts.legalityKey ? Parts.legalityKey() : "";
    const pred = eraId ? Regulations.legalityFor(eraId) : null;
    Parts.setLegality(pred, pred ? eraId : "");
    try { return fn(); } finally { Parts.setLegality(liveFn, liveKey); }
  }
  function partsPace(setup, team) {
    const m = Parts.getMods(setup, team);
    return STATS.reduce((s, k) => s + (Number.isFinite(m[k]) ? m[k] : 1), 0) / STATS.length;
  }

  /** Each team's estimated pace change. rows: [{id, name, team, setup, player?}].
   *  pct is the parts-pace change in percent; rank is the order on parts pace. */
  function paceChanges(rows, prevEraId, eraId) {
    const list = (rows || []).filter((r) => r && r.team);
    const before = underEra(prevEraId, () => list.map((r) => partsPace(r.setup, r.team)));
    const after = underEra(eraId, () => list.map((r) => partsPace(r.setup, r.team)));
    const rank = (vals) => {
      const order = list.map((r, i) => i).sort((a, b) => vals[b] - vals[a] || (list[a].id < list[b].id ? -1 : 1));
      const out = new Array(list.length);
      order.forEach((i, pos) => { out[i] = pos + 1; });
      return out;
    };
    const rb = rank(before), ra = rank(after);
    return list.map((r, i) => ({ id: r.id, name: r.name || r.id, player: !!r.player,
      before: before[i], after: after[i],
      pct: before[i] > 0 ? Math.round((after[i] / before[i] - 1) * 1000) / 10 : 0,
      rankBefore: rb[i], rankAfter: ra[i] }))
      .sort((a, b) => b.pct - a.pct || a.rankAfter - b.rankAfter);
  }

  /** The grid's builds as they stood LAST era: an AI bag's shelved steps go
   *  back in (scrubFitted parked them there), no bag means the works build, and
   *  the player's fitted set already keeps its banned ids. */
  function teamRows(career, teams) {
    const rows = [];
    for (const team of teams || []) {
      if (!team) continue;
      const player = team.id === career.team;
      let setup;
      if (player) setup = Object.assign({}, career.fitted || {});
      else {
        const bag = career.aiParts && career.aiParts[team.id];
        setup = bag && bag.fitted ? Object.assign({}, bag.fitted, bag.shelved || {})
          : (team.factory || (Parts.FACTORY_PRESETS && Parts.FACTORY_PRESETS[team.id]) || Parts.DEFAULTS);
      }
      rows.push({ id: team.id, name: team.name || team.id, team, setup, player });
    }
    return rows;
  }

  /** The era a career left behind at this rollover, or null in era 0. */
  function previousEra(seasonsElapsed) {
    const n = Math.floor(seasonsElapsed) || 0;
    return n >= 1 ? Regulations.eraFor(n - 1) : null;
  }

  /** The whole sheet. ctx: {career, era, seasonsElapsed, teams}. Null unless the
   *  winter just crossed into a restricted era. */
  function briefing(ctx) {
    const c = ctx && ctx.career, era = ctx && ctx.era;
    if (!c || !era || !era.cats || !era.cats.length) return null;
    // winterReport outlives the winter (it stays until the next rollover), so
    // the sheet is gated on the season not having started: round 0, no result.
    if (!(c.winterReport && c.winterReport.eraChanged)) return null;
    if ((c.season && c.season.round | 0) > 0 || (Array.isArray(c.results) && c.results.length)) return null;
    const prev = previousEra(ctx.seasonsElapsed);
    return { era: { id: era.id, name: era.name, blurb: era.blurb },
      prev: prev ? { id: prev.id, name: prev.name } : null,
      banned: bannedClasses(era.id),
      shelved: shelvedParts(c.owned, c.fitted, era.id),
      teams: paceChanges(teamRows(c, ctx.teams), prev ? prev.id : null, era.id) };
  }

  // ── PRE-SEASON TEST ────────────────────────────────────────────────────────
  /** Record a classified lap: keeps the quickest per circuit per year, and only
   *  the last BEST_YEARS years. Returns true when it stored a new best. */
  function noteBest(career, trackId, year, time) {
    if (!career || !trackId || !Number.isFinite(time) || time <= 0 || !Number.isInteger(year)) return false;
    if (!career.bests || typeof career.bests !== "object") career.bests = {};
    const row = career.bests[trackId] && typeof career.bests[trackId] === "object" ? career.bests[trackId] : {};
    const prev = Number(row[year]);
    if (Number.isFinite(prev) && prev > 0 && prev <= time) return false;
    row[year] = Math.round(time * 1000) / 1000;
    for (const y of Object.keys(row)) if (Number(y) <= year - BEST_YEARS) delete row[y];
    career.bests[trackId] = row;
    return true;
  }
  function lastYearBest(career, trackId) {
    const row = career && career.bests && career.bests[trackId];
    const t = row ? Number(row[(career.year | 0) - 1]) : NaN;
    return Number.isFinite(t) && t > 0 ? t : null;
  }
  /** The test circuit: the first calendar round raced last year, else the opener. */
  function testTrack(career, calendar) {
    const cal = (calendar || []).filter((t) => t && t.id);
    if (!cal.length) return null;
    const pick = cal.find((t) => lastYearBest(career, t.id) != null) || cal[0];
    return { id: pick.id, name: pick.name || pick.id, last: lastYearBest(career, pick.id) };
  }
  /** New-era lap vs last year's best at the same circuit. */
  function compare(last, now) {
    const ok = (v) => Number.isFinite(v) && v > 0;
    if (!ok(now)) return { last: ok(last) ? last : null, now: null, delta: null, verdict: "no-lap" };
    if (!ok(last)) return { last: null, now, delta: null, verdict: "no-reference" };
    const delta = Math.round((now - last) * 1000) / 1000;
    return { last, now, delta, verdict: delta < 0 ? "faster" : delta > 0 ? "slower" : "level" };
  }

  return Object.freeze({ BEST_YEARS, bannedClasses, shelvedParts, paceChanges, teamRows, previousEra,
    briefing, noteBest, lastYearBest, testTrack, compare });
})();
