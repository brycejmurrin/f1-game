/* Career planning: pure projections and bounded choices; never changes Parts legality. */
const CareerPlanning = (function () {
  "use strict";
  const STAKE = 50;
  const clone = v => (v == null ? null : SaveMigrate.cloneJson(v));
  function missing(c, list) {
    const ids = c && c.season && c.season.calIds;
    const known = new Set(list.map(t => t.id));
    return Array.isArray(ids) ? ids.filter(id => !known.has(id)) : [];
  }
  function protect(c, list) {
    if (!c) return false;
    if (typeof SaveMigrate !== "undefined" && c.v > SaveMigrate.CAREER_V) return true;
    const ids = c.season && c.season.calIds;
    if (!Object.hasOwn(c.season || {}, "calIds")) return false; // Genuine older unstamped saves keep the legacy migration.
    return !Array.isArray(ids) || !ids.length || ids.length > 64 ||
      ids.some(id => typeof id !== "string") || new Set(ids).size !== ids.length || missing(c, list).length > 0;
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
    const key = r => c().year + ":" + r;
    const myTeam = () => Teams.LIST.find(t => t.id === c().team);
    function stake(r) {
      const p = c()?.briefStake;
      return p && p.year === c().year && p.round === r && p.committed ? STAKE : 0;
    }
    const stakeShort = () => !api().freeMoney() && c().money < STAKE;
    function chooseStake(committed) {
      if (!c() || ctx.blocked() || api().objectiveLocked() || api().seasonDone() || (committed && stakeShort())) return false;
      return ctx.commit(() => { c().briefStake = { year: c().year, round: c().season.round, committed: !!committed, escrow: 0 }; });
    }
    function escrow(r) {
      if (!stake(r) || ctx.blocked()) return 0;
      const p = c().briefStake;
      if (p.escrow === STAKE) return STAKE;
      if (stakeShort()) { p.committed = false; return 0; }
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
      const p = c()?.briefStake;
      if (!stake(r) || p.escrow !== STAKE) return 0;
      return p.taken === 0 ? 0 : STAKE;
    }
    function comparison() {
      const raw = ctx.raw();
      let stored = null;
      try { stored = JSON.parse(raw); } catch (_) { /* unreadable disk remains exportable */ }
      const num = x => (Number.isFinite(x) ? x : 0);
      const summary = v => v ? { year: v.year, team: v.team, round: num(v.season && v.season.round),
        money: num(v.money), rep: num(v.rep), results: (v.results || []).length } : null;
      return { local: clone(c()), stored, rawStored: raw, rawLocal: ctx.protection() ? ctx.protection().raw : JSON.stringify(c()),
        localSummary: summary(c()), storedSummary: summary(stored), revision: ctx.revision(), armedRevision: ctx.armed() };
    }
    // Same gate factory() uses: a capped last season counts next-era parts, so
    // the hub must not say they are excluded. capExempt still reports 5.
    function excludesFutureInventory() {
      return typeof Regulations !== "undefined" && api().seasonsLeft?.() !== 1;
    }
    function factory() {
      if (!c()) return null;
      const level = api().facility();
      const team = myTeam();
      // Open-era Parts.isOptionAvailable is null, so the next era's banned ids
      // would still count unless we exclude them here — the hub copy says
      // "Future regulation inventory excluded."
      let nextBan = null;
      if (excludesFutureInventory()) {
        const elapsed = api().seasonsElapsed();
        nextBan = Regulations.bannedIds(Regulations.eraFor(elapsed + Regulations.seasonsLeft(elapsed)).id);
      }
      let savings = 0, count = 0;
      for (const cat of Parts.CATALOG || []) for (const opt of cat.options) {
        if (!opt.cost || (c().owned || []).includes(Parts.ownId?.(opt) ?? opt.id)) continue;
        if (Parts.isOptionAvailable && !Parts.isOptionAvailable(opt, team)) continue;
        if (nextBan && nextBan.has(Regulations.banKey(cat.id, opt.id))) continue;
        savings += api().researchCost(opt, level) - api().researchCost(opt, level + 1); count++;
      }
      return { savings, count, cost: api().facilityCost(), unlimited: api().freeMoney() };
    }
    function cash(price = 0, proposedWages) {
      if (!c()) return null;
      const unlimited = api().freeMoney();
      const wages = c().flavour === "myteam" ? (proposedWages == null
        ? (c().roster || []).reduce((n, { pending: p, salary: s }) => n + (p?.kind === "left" ? 0 : p?.kind === "renew" ? Math.max(0, +p.ask || 0) : +s || 0), 0)
        : Math.max(0, Number(proposedWages) || 0)) : 0;   // a non-number is 0, never NaN (#10290 C7)
      const afterPurchase = c().money - (unlimited ? 0 : Math.max(0, Number(price) || 0));
      // A committed stake leaves at the weekend start; escrow() drops one the balance cannot cover.
      const due = unlimited || afterPurchase < STAKE || c().briefStake?.escrow === STAKE ? 0 : stake(c().season?.round);
      // MY TEAM runs two cars, but both cannot finish P1. Ceiling is P1+P2
      // (driver careers stay prizeFor(1) alone).
      const bestPrize = api().prizeFor(1) + (c().flavour === "myteam" ? api().prizeFor(2) : 0);
      return { afterPurchase, wages, stake: due, low: Math.max(0, afterPurchase - due - wages),
        high: Math.max(0, afterPurchase + bestPrize - wages), unlimited };
    }
    function transition() {
      if (!c() || !excludesFutureInventory()) return null;
      const elapsed = api().seasonsElapsed();
      const next = Regulations.eraFor(elapsed + Regulations.seasonsLeft(elapsed));
      const banned = Regulations.bannedIds(next.id);
      const team = myTeam();
      const changes = [];
      for (const cat of Parts.CATALOG || []) {
        const opt = cat.options.find(o => o.id === c().fitted[cat.id]);
        if (!opt || !banned.has(Regulations.banKey(cat.id, opt.id))) continue;
        // Same equivalent/default fallback order as Parts._resolve; explicit future filter.
        const available = o => o && !banned.has(Regulations.banKey(cat.id, o.id)) && (!(o.teams || (o.team ? [o.team] : null)) || (o.teams || [o.team]).includes(team && team.id)) &&
          (!(o.suppliers || (o.supplier ? [o.supplier] : null)) || (o.suppliers || [o.supplier]).includes(team && team.engine));
        const equivalent = cat.options.find(o => o.id === opt.equivalent);
        const replacement = available(equivalent) ? equivalent
          : cat.options.find(o => o.id === Parts.DEFAULTS[cat.id]) || cat.options[0];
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
      const team = myTeam() || { tier: 2 };
      // Same cut as Career.sponsorCut: the slot is the PRIMARY kind's window cut at the
      // finale, then each card runs min(slot, its own window). sp.window is the picked
      // kind's cut, so it misquotes the other card (#11603 H4).
      const rounds = api().roundsTotal ? api().roundsTotal() : 0;
      return [kind, kinds[(kinds.indexOf(kind) + 1) % kinds.length]].map((k, i) => {
        const t = CareerMarket.quote(rounds, kind, sp.start, k, team, i === 0);
        return { i, chosen: i === chosen, type: k.type, value: t.value, window: t.window, pay: t.pay,
          label: api().sponsorLabel({ type: k.type, value: t.value, window: k.type === "clean" ? t.need : t.window }) };
      });
    }
    function chooseSponsor(i) {
      const sp = api().sponsor();
      if (!c() || ctx.blocked() || !sp || c().season.round !== sp.start || api().objectiveLocked() || (i !== 0 && i !== 1)) return false;
      return ctx.commit(() => { c().sponsorPicks = c().sponsorPicks || {}; c().sponsorPicks[key(sp.idx)] = i; });
    }
    function lastSponsor() {
      if (!c() || !c().season.round) return null;
      const r = c().season.round - 1, sp = api().sponsorAt(r);
      return CareerMarket.end(sp, r) && (c().paidSponsors || []).includes(sp.idx) ? sp : null;
    }
    return { protection: ctx.protection, adopt: ctx.adopt, comparison, factory, cash, transition,
      excludesFutureInventory, stake, stakeShort, chooseStake, escrow, refund, sponsorOffers, chooseSponsor, lastSponsor };
  }
  // STAKE stays module-local (remapWeekend / create stake helpers).
  return { create, protect, missing, remapWeekend, STAKE };
})();
Object.freeze(CareerPlanning);
