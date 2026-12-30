/* Apex 26 — CAREER driver market: the winter seat swaps (career.moves), market value, the offer ladder, and the live silly-season rumours. Carved from career.js (#7879 m2); pure rules over the save Career hands in. */
const CareerMarket = (function () {
  "use strict";

const clamp = M4.clamp;

const TOP_TIER = 1;      // tier 0-1: the seats worth taking
const MID_TIER = 3;      // tier 2-3: where the climbers are
const SWAP_MARGIN = 2;   // overall() points a climber must be clear by before a top team trades
const TALK_LOYAL_REP = 2;
const TALK_DECLINE_REP = 2;

// The market-value rung a team of `tier` asks for; the hub shows the ladder all season.
function offerBar(tier) { return 92 - tier * 18; }

// Two-thirds of the calendar, rounded up: round 16 of 24, round 2 of 3.
function sillyFrom(rounds) { return Math.max(1, Math.ceil((rounds | 0) * 2 / 3)); }
function quote(n, p, s, k, team, lead) {
  const window = Math.min(n > 0 ? Math.max(1, Math.min(p.window, n - s)) : p.window, k.window);
  const part = window / k.window, full = k.value(team);
  const need = k.type === "clean" ? window : part < 1 ? Math.max(1, Math.ceil(full * part)) : full;
  return { window, need, pay: part < 1 ? Math.round(k.pay * part) : k.pay, value: k.type === "clean" && lead ? full : need };
}
const end = (sp, r) => sp && r === sp.end;

/**
 * ctx: { data() → the live save, rnd, gridSeats, isPlayerSeat, ratingOf, driverRec,
 * seasonDriverId, salaryFor, goalFor, ambition, teamOf, driverStandings, roundsTotal,
 * seasonDone, era, sponsorAt, tierFinish } — Career's own helpers, read at call time.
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
      const all = ctx.gridSeats(), rate = (s) => DriverRatings.overall(ctx.ratingOf(s));
      // A team never trades its best driver, nor buys another team's: only a seat out-rated by its
      // team-mate (the player's included) is in the market. Level team-mates are both the best.
      const seats = all.filter((s) => Teams.isReal(s.team) && !ctx.isPlayerSeat(s)
        && all.some((m) => m.team.id === s.team.id && rate(m) > rate(s))).sort((a, b) => rate(a) - rate(b));
      const top = seats.find((s) => s.team.tier <= TOP_TIER);
      const mid = seats.reverse().find((s) => s.team.tier > TOP_TIER && s.team.tier <= MID_TIER);
      // Nobody has clearly earned the move: near-equal ratings are no reason to trade seats, and
      // this is also the natural stop after the first trade.
      if (!top || !mid || rate(mid) - rate(top) < SWAP_MARGIN) break;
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
    const { seats, dev } = C(), da = dev[a.id], db = dev[b.id];
    seats[a.id] = ctx.driverRec(b.driver);
    seats[b.id] = ctx.driverRec(a.driver);
    if (db) dev[a.id] = db; else delete dev[a.id];
    if (da) dev[b.id] = da; else delete dev[b.id];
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
  // The other teams a market value of `mv` opens.
  const affordable = (mv) => Teams.LIST.filter((t) => Teams.isReal(t) && t.id !== C().team && mv >= offerBar(t.tier));
  function makeOffers(mv) {
    const career = C();
    if (career.flavour === "myteam") return [];
    const years = clamp(1 + Math.floor(mv / 40), 1, 3);
    const mine = ctx.teamOf(career.team);
    const out = [];
    if (mine) out.push(offerFrom(mine, years));
    const willing = affordable(mv)
      .sort((a, b) => a.tier - b.tier
        || ctx.rnd(career.year, "offer", a.id) - ctx.rnd(career.year, "offer", b.id));
    const extra = Math.floor(ctx.rnd(career.year, "offer", "n") * 3);   // 0-2 beyond the renewal
    for (const t of willing.slice(0, extra)) out.push(offerFrom(t, years));
    return out;
  }

  function sillyOpen() {
    const career = C();
    if (!career || ctx.seasonDone()) return false;
    const n = ctx.roundsTotal();
    return n > 0 && (career.season.round | 0) >= sillyFrom(n);
  }

  function willingTeams(mv) {
    const career = C();
    return affordable(mv)
      .sort((a, b) => ctx.rnd(career.year, "silly", a.id) - ctx.rnd(career.year, "silly", b.id));
  }

  function drawRumours() {
    const career = C();
    if (!sillyOpen()) return [];
    const n = 1 + Math.floor(ctx.rnd(career.year, "silly", "n") * 3);
    if (career.flavour === "myteam") return myteamRumours();
    const willing = willingTeams(marketValue(ctx.driverStandings()));
    if (!willing.length) return [{ kind: "quiet", teamId: null, text: "No team is openly chasing you yet." }];
    return willing.slice(0, n).map((t) => ({ kind: "interest", teamId: t.id, teamName: t.name,
      text: t.name + " is monitoring you." }));
  }

  // Same outperform gate and poach draw as rolloverHire().
  function myteamRumours() {
    const career = C();
    const hire = career.roster?.[0];
    if (!hire) return [{ kind: "quiet", teamId: null, text: "Your second seat is empty." }];
    const team = ctx.teamOf(career.team);
    const stand = ctx.driverStandings();
    const row = stand.find((r) => r.id === ctx.seasonDriverId(career.team, 1));
    const pos = row?.pos ?? stand.length;
    const watched = pos < (team ? ctx.tierFinish(team) : 12) - 4;
    const poach = ctx.rnd(career.year, "hire", "poach") < 0.35;
    const name = hire.name;
    return [{ kind: watched && poach ? "poach" : watched ? "watch" : "quiet", teamId: null,
      text: watched && poach ? name + " is being watched by the rest of the grid."
        : watched ? "Paddock talk around " + name + ", nothing firm yet."
        : "No serious poach talk around " + name + "." }];
  }

  function lastSponsor() {
    const career = C();
    if (career.flavour !== "myteam") return null;
    let last = null;
    for (let r = 0; r < (career.season.round | 0); r++) {
      const sp = ctx.sponsorAt(r);
      if (end(sp, r)) last = { label: sp.label, met: !!sp.met };
    }
    return last;
  }

  function paddock() {
    const career = C();
    if (!sillyOpen()) return null;
    const rumours = drawRumours();
    const era = ctx.era();
    const talks = career.talks && typeof career.talks === "object" ? career.talks : null;
    const expiring = !(career.deal?.left > 1);   // OPEN TALKS only in the contract's last winter
    return { rumours, moves: career.moves || [], sponsor: lastSponsor(), talks,
      era: era ? { name: era.name, left: ctx.eraSeasonsLeft(), cats: era.cats || [] } : null,
      canChoose: career.flavour !== "myteam" && !talks,
      interested: rumours.filter((r) => expiring && r.teamId).map((r) => ({ teamId: r.teamId, teamName: r.teamName })) };
  }

  function chooseTalks(choice, teamId) {
    const career = C();
    if (!career || !sillyOpen() || career.flavour === "myteam" || career.talks) return false;
    if (choice === "loyal") {
      career.talks = { year: career.year, choice: "loyal", teamId: null };
      return true;
    }
    if (choice !== "open" || typeof teamId !== "string" || !teamId) return false;
    const news = paddock();
    if (!news?.interested.some((t) => t.teamId === teamId)) return false;
    career.talks = { year: career.year, choice: "open", teamId };
    return true;
  }

  function settleTalks() {
    const career = C();
    const t = career?.talks;
    if (t?.choice !== "loyal") return;
    career.rep = clamp(career.rep + TALK_LOYAL_REP, 0, 100);
    career.talks = null;
  }

  function lockTalksOffer() {
    const career = C();
    const t = career?.talks;
    if (t?.choice !== "open" || !t.teamId) return;
    if (!career.offers?.length) { career.talks = null; return; }   // no market: the talk lapses
    if (career.offers.some((o) => o.teamId === t.teamId)) return;
    const team = ctx.teamOf(t.teamId);
    if (!team || !Teams.isReal(team)) { career.talks = null; return; }
    const years = career.offers[0]?.years || 1;
    career.offers.push(offerFrom(team, years));
  }

  function settleTalksAccept(teamId) {
    const career = C();
    const t = career?.talks;
    if (!t) return;
    if (t.choice === "open" && t.teamId && t.teamId !== teamId)
      career.rep = clamp(career.rep - TALK_DECLINE_REP, 0, 100);
    career.talks = null;
  }

  return { rolloverMarket, marketValue, makeOffers, paddock, chooseTalks,
    settleTalks, lockTalksOffer, settleTalksAccept, sillyOpen, drawRumours };
}

return { create, offerBar, sillyFrom, quote, end };
})();
Object.freeze(CareerMarket);
