/* Apex 26 — CAREER driver market: the winter seat swaps (career.moves), market value and the offer ladder. Carved from career.js (#7879 m2); pure rules over the save Career hands in. */
const CareerMarket = (function () {
  "use strict";

const clamp = M4.clamp;

const TOP_TIER = 1;      // tier 0-1: the seats worth taking
const MID_TIER = 3;      // tier 2-3: where the climbers are

// The market-value rung a team of `tier` asks for; the hub shows the ladder all season.
function offerBar(tier) { return 92 - tier * 18; }

/**
 * ctx: { data() → the live save, rnd, gridSeats, isPlayerSeat, ratingOf, driverRec,
 * seasonDriverId, salaryFor, goalFor, ambition, teamOf } — Career's own helpers, read at call time.
 */
function create(ctx) {
  const C = () => ctx.data();

  function rolloverMarket() {
    const career = C();
    // The moves are RECORDED, not just made. The market has always swapped seats
    // and the player never learned about it — the grid simply looked different
    // next year, which reads as the game being inconsistent rather than as a
    // story. `career.moves` is what the season summary prints.
    career.moves = [];
    const swaps = Math.floor(ctx.rnd(career.year, "mkt", "n") * 3);   // 0, 1 or 2
    for (let i = 0; i < swaps; i++) {
      const seats = ctx.gridSeats().filter((s) => Teams.isReal(s.team) && !ctx.isPlayerSeat(s));
      const rate = (s) => DriverRatings.overall(ctx.ratingOf(s));
      const top = seats.filter((s) => s.team.tier <= TOP_TIER)
        .sort((a, b) => rate(a) - rate(b))[0];
      const mid = seats.filter((s) => s.team.tier > TOP_TIER && s.team.tier <= MID_TIER)
        .sort((a, b) => rate(b) - rate(a))[0];
      // Nobody has earned the move — a swap that downgrades the top team is a bug,
      // not a story, and this is also the natural stop after the first trade.
      if (!top || !mid || rate(mid) <= rate(top)) break;
      career.moves.push({
        code: mid.driver.code, name: mid.driver.name,
        from: mid.team.id, fromName: mid.team.name,
        to: top.team.id, toName: top.team.name,
        out: top.driver.code, outName: top.driver.name,
      });
      swapSeats(top, mid);
    }
  }
  function swapSeats(a, b) {
    const career = C();
    career.seats[a.id] = ctx.driverRec(b.driver);
    career.seats[b.id] = ctx.driverRec(a.driver);
    const da = career.dev[a.id];
    const db = career.dev[b.id];
    if (db) career.dev[a.id] = db; else delete career.dev[a.id];
    if (da) career.dev[b.id] = da; else delete career.dev[b.id];
  }

  function marketValue(dStand) {
    const career = C();
    const me = ctx.seasonDriverId(career.team, career.seat);
    const i = dStand.findIndex((r) => r.id === me);
    const n = dStand.length;
    // Missing ranks last (G252).
    const pct = i < 0 ? 0 : n > 1 ? (n - 1 - i) / (n - 1) : 1;
    return clamp(0.5 * career.rep + 0.5 * pct * 100, 0, 100);
  }

  function offerFrom(team, years) {
    const career = C();
    return {
      teamId: team.id, years,
      salary: ctx.salaryFor(team, career.rep),
      goal: ctx.goalFor(team, ctx.ambition(), career.year),
    };
  }
  function makeOffers(mv) {
    const career = C();
    if (career.flavour === "myteam") return [];
    const years = clamp(1 + Math.floor(mv / 40), 1, 3);
    const mine = ctx.teamOf(career.team);
    const out = [];
    if (mine) out.push(offerFrom(mine, years));
    const willing = Teams.LIST
      .filter((t) => Teams.isReal(t) && t.id !== career.team && mv >= offerBar(t.tier))
      .sort((a, b) => a.tier - b.tier
        || ctx.rnd(career.year, "offer", a.id) - ctx.rnd(career.year, "offer", b.id));
    const extra = Math.floor(ctx.rnd(career.year, "offer", "n") * 3);   // 0-2 beyond the renewal
    for (const t of willing.slice(0, extra)) out.push(offerFrom(t, years));
    return out;
  }

  return { rolloverMarket, marketValue, makeOffers };
}

return { create, offerBar };
})();
Object.freeze(CareerMarket);
