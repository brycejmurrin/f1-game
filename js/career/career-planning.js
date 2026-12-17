/* Career planning: pure projections and bounded choices; never changes Parts legality. */
const CareerPlanning = (function () {
  "use strict";
  const STAKE = 50;
  const clone = (v) => (v == null ? null : SaveMigrate.cloneJson(v));
  function missing(c, list) {
    const ids = c && c.season && c.season.calIds;
    const known = new Set(list.map((t) => t.id));
    return Array.isArray(ids) ? ids.filter((id) => !known.has(id)) : [];
  }
  function protect(c, list) {
    if (!c) return false;
    if (typeof SaveMigrate !== "undefined" && c.v > SaveMigrate.CAREER_V) return true;
    const ids = c.season && c.season.calIds;
    if (!Object.prototype.hasOwnProperty.call(c.season || {}, "calIds")) return false; // Genuine older unstamped saves keep the legacy migration.
    return !Array.isArray(ids) || !ids.length || ids.length > 64 ||
      ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length || missing(c, list).length > 0;
  }
  function remapWeekend(c, oldRound, newRound) {
    const s = c.season;
    if (c.briefStake && c.briefStake.year === c.year && c.briefStake.round === oldRound) c.briefStake.round = newRound;
    if (c.objPick && c.objPick.round === oldRound) c.objPick.round = newRound; else c.objPick = null;
    c.obj = null;
    if (s.startedRound === oldRound || (c.briefStake && c.briefStake.round === newRound && c.briefStake.escrow === STAKE)) s.startedRound = newRound;
    else delete s.startedRound;
  }
  function create(ctx) {
    const c = () => ctx.data();
    const api = () => ctx.api();
    const key = (r) => c().year + ":" + r;
    function stake(r) {
      const p = c() && c().briefStake;
      return p && p.year === c().year && p.round === r && p.committed ? STAKE : 0;
    }
    const stakeShort = () => !api().freeMoney() && c().money < STAKE;
    function chooseStake(committed) {
      if (!c() || ctx.blocked() || api().objectiveLocked() || api().seasonDone()) return false;
      if (committed && stakeShort()) return false;
      return ctx.commit(() => { c().briefStake = { year: c().year, round: c().season.round, committed: !!committed, escrow: 0 }; });
    }
    function escrow(r) {
      if (!stake(r) || ctx.blocked()) return 0;
      const p = c().briefStake;
      if (p.escrow === STAKE) return STAKE;
      if (!api().freeMoney() && c().money < STAKE) { p.committed = false; return 0; }
      const taken = api().freeMoney() ? 0 : STAKE;
      c().money -= taken;
      p.escrow = STAKE;
      if (!taken) p.taken = 0; // stamped only when it differs from the paid default
      return STAKE;
    }
    // What escrow actually took off the balance, paid back on a met brief beside
    // the stake win. Under freeMoney nothing was taken, so nothing is refunded:
    // paying stake * 2 there netted +100 instead of +50 (#7366). A save from
    // before `taken` was stamped paid the stake.
    function refund(r) {
      const p = c() && c().briefStake;
      if (!stake(r) || p.escrow !== STAKE) return 0;
      return p.taken === 0 ? 0 : STAKE;
    }
    function comparison() {
      const raw = ctx.raw();
      let stored = null;
      try { stored = JSON.parse(raw); } catch (_) { /* unreadable disk remains exportable */ }
      const num = (x) => (Number.isFinite(x) ? x : 0);
      const summary = (v) => v ? { year: v.year, team: v.team, round: num(v.season && v.season.round),
        money: num(v.money), rep: num(v.rep), results: (v.results || []).length } : null;
      return { local: clone(c()), stored, rawStored: raw, rawLocal: ctx.protection() ? ctx.protection().raw : JSON.stringify(c()),
        localSummary: summary(c()), storedSummary: summary(stored), revision: ctx.revision(), armedRevision: ctx.armed() };
    }
    function factory() {
      if (!c()) return null;
      const level = api().facility();
      const team = Teams.LIST.find((t) => t.id === c().team);
      // Match Career.researchCost: RESEARCH_MULT × (1 − facilityDiscount). Prefer
      // the live Career constants so a cost tweak cannot leave the hub quote stale.
      const mult = (typeof Career !== "undefined" && Career.RESEARCH_MULT) || 3;
      const dMax = (typeof Career !== "undefined" && Career.FACILITY_DISCOUNT_MAX) || 0.4;
      const dStep = dMax / ((typeof Career !== "undefined" && Career.FACILITY_MAX) || 8);
      // Open-era Parts.isOptionAvailable is null, so the next era's banned ids
      // would still count unless we exclude them here — the hub copy says
      // "Future regulation inventory excluded."
      const nextBan = (() => {
        if (typeof Regulations === "undefined") return null;
        const elapsed = api().seasonsElapsed();
        const next = Regulations.eraFor(elapsed + Regulations.seasonsLeft(elapsed));
        return Regulations.bannedIds(next.id);
      })();
      let savings = 0, count = 0;
      for (const cat of (Parts.CATALOG || [])) for (const opt of cat.options) {
        if (!opt.cost || (c().owned || []).includes(Parts.ownId ? Parts.ownId(opt) : opt.id)) continue;
        if (Parts.isOptionAvailable && !Parts.isOptionAvailable(opt, team)) continue;
        if (nextBan && nextBan.has(Regulations.banKey(cat.id, opt.id))) continue;
        const current = Math.round(opt.cost * mult * (1 - Math.min(dMax, level * dStep)));
        const next = Math.round(opt.cost * mult * (1 - Math.min(dMax, (level + 1) * dStep)));
        savings += current - next; count++;
      }
      return { savings, count, cost: api().facilityCost(), unlimited: api().freeMoney() };
    }
    function cash(price = 0, proposedWages) {
      if (!c()) return null;
      const unlimited = api().freeMoney();
      const wages = c().flavour === "myteam" ? (proposedWages == null
        ? (c().roster || []).reduce((n, d) => n + (Number(d.salary) || 0), 0) : Math.max(0, Number(proposedWages) || 0)) : 0;   // a non-number is 0, never NaN (#10290 C7)
      const afterPurchase = c().money - (unlimited ? 0 : Math.max(0, Number(price) || 0));
      // MY TEAM runs two cars, but both cannot finish P1. Ceiling is P1+P2
      // (driver careers stay prizeFor(1) alone).
      const bestPrize = c().flavour === "myteam"
        ? api().prizeFor(1) + api().prizeFor(2)
        : api().prizeFor(1);
      return { afterPurchase, wages, low: Math.max(0, afterPurchase - wages),
        high: Math.max(0, afterPurchase + bestPrize - wages), unlimited };
    }
    function transition() {
      if (!c() || typeof Regulations === "undefined") return null;
      const elapsed = api().seasonsElapsed();
      const next = Regulations.eraFor(elapsed + Regulations.seasonsLeft(elapsed));
      const banned = Regulations.bannedIds(next.id);
      const team = Teams.LIST.find((t) => t.id === c().team);
      const changes = [];
      for (const cat of (Parts.CATALOG || [])) {
        const opt = cat.options.find((o) => o.id === c().fitted[cat.id]);
        if (!opt || !banned.has(Regulations.banKey(cat.id, opt.id))) continue;
        // Same equivalent/default fallback order as Parts._resolve; explicit future filter.
        const available = (o) => o && !banned.has(Regulations.banKey(cat.id, o.id)) && (!(o.teams || (o.team ? [o.team] : null)) || (o.teams || [o.team]).includes(team && team.id)) &&
          (!(o.suppliers || (o.supplier ? [o.supplier] : null)) || (o.suppliers || [o.supplier]).includes(team && team.engine));
        const equivalent = cat.options.find((o) => o.id === opt.equivalent);
        const replacement = available(equivalent) ? equivalent
          : cat.options.find((o) => o.id === Parts.DEFAULTS[cat.id]) || cat.options[0];
        changes.push({ category: cat.label || cat.id, from: opt.label || opt.id,
          to: replacement.label || replacement.id, replacement: replacement.id, cost: 0 });
      }
      return { name: next.name, seasons: Regulations.seasonsLeft(elapsed), changes };
    }
    function sponsorOffers() {
      const sp = api().sponsor();
      if (!sp || !c()) return [];
      // Derive both from original seed selection. Never temporarily mutate a live pick.
      const picks = c().sponsorPicks || {};
      const chosen = picks[key(sp.idx)] === 1 ? 1 : 0;
      const kind = api().sponsorSlot(c().season.round).kind, kinds = api().SPONSOR_KINDS;
      const team = Teams.LIST.find((t) => t.id === c().team) || { tier: 2 };
      // Same cut as Career.sponsorCut: the slot is the PRIMARY kind's window cut at the
      // finale, then each card runs min(slot, its own window). sp.window is the picked
      // kind's cut, so it misquotes the other card (#11603 H4).
      const rounds = api().roundsTotal ? api().roundsTotal() : 0;
      const slot = rounds > 0 ? Math.max(1, Math.min(kind.window, rounds - sp.start)) : kind.window;
      return [kind, kinds[(kinds.indexOf(kind) + 1) % kinds.length]].map((k, i) => {
        const window = Math.min(slot, k.window), part = window / k.window, full = k.value(team);
        const need = k.type === "clean" ? window : part < 1 ? Math.max(1, Math.ceil(full * part)) : full;
        const value = k.type === "clean" && i === 0 ? full : need;
        return { i, chosen: i === chosen, type: k.type, value, window,
          pay: part < 1 ? Math.round(k.pay * part) : k.pay, label: api().sponsorLabel({ type: k.type, value, window: k.type === "clean" ? need : window }) };
      });
    }
    function chooseSponsor(i) {
      const sp = api().sponsor();
      if (!c() || ctx.blocked() || !sp || c().season.round !== sp.start || api().objectiveLocked() || (i !== 0 && i !== 1)) return false;
      return ctx.commit(() => { c().sponsorPicks = c().sponsorPicks || {}; c().sponsorPicks[key(sp.idx)] = i; });
    }
    function lastSponsor() {
      if (!c() || !c().season.round) return null;
      const sp = api().sponsorAt(c().season.round - 1);
      return sp && sp.end === c().season.round - 1 && (c().paidSponsors || []).includes(sp.idx) ? sp : null;
    }
    return { protection: ctx.protection, adopt: ctx.adopt, comparison, factory, cash, transition,
      stake, stakeShort, chooseStake, escrow, refund, sponsorOffers, chooseSponsor, lastSponsor };
  }
  // STAKE stays module-local (remapWeekend / create stake helpers).
  return { create, protect, missing, remapWeekend, STAKE };
})();
Object.freeze(CareerPlanning);
