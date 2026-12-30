/* career-settle.test.mjs — settleRound()'s sponsor "double" fact, in a VM.
 *
 * career.js is pure rules with no DOM, so like race-control.test.mjs it loads
 * whole into a VM with stub GameStore / Teams / Parts and the round is settled
 * directly. The rule under test: a "double" is BOTH cars home in the points,
 * and a car that RETIRED scores nothing even when enough of the field DNFs for
 * its classified position to land inside the top ten. The base code read the
 * mate's position alone (`Teams.POINTS[order.indexOf(mate)]`), so a retired
 * mate classified P5 banked half of a "double" it never drove — the same
 * retirement rule `pts` applies to the player six lines above.
 *
 * Run: node --test tests/unit/career-settle.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

// `const Career` lands in the context's global LEXICAL scope, not on the global
// object — read it back by evaluating its name (same shape as race-control).
function load(seasonLen, raceRules = false, onWrite = () => {}, durable = true, extra = {}) {
  const stored = new Map();
  const { storeWrite, ...globals } = extra;   // storeWrite(stored, k, v, options): a store.write() result
  const ctx = vm.createContext({
    ...globals,
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        // durable=false plays a quota-refused store: the write is session-only.
        set: (k, v) => { onWrite(k); stored.set(k, v); return durable; },
        ...(storeWrite ? { write: (k, v, o) => { onWrite(k); return storeWrite(stored, k, v, o); } } : {}),
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      // Mirrors js/data/teams.js: the predicate every field walk uses to keep
      // MY TEAM and LEGENDS out of the championship (career-legends.test.mjs).
      isReal: (t) => !!t && !t.custom && !t.legends,
      LIST: [
        { id: "custom", tier: 2, custom: true, color: 0xff2222,
          drivers: [{ name: "You", code: "YOU", num: 99 }] },
        { id: "haas", tier: 4, color: 0xffffff,
          drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] },
      ],
    },
    Parts: { getFactorySetup: () => ({}), setLegality() {} },
    Tracks: seasonLen ? { LIST: [], SEASON: new Array(seasonLen).fill({}) } : { LIST: [] },
  });
  // js/core/mat4.js first — the shared scalar helpers (M4.clamp) career.js binds at eval.
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  // The REAL ratings table, because the goal draw now reaches it: beatRival ranks
  // the grid by DriverRatings.overall(). The driver loader below keeps its own
  // stub instead — its market tests pin overall() per code on purpose.
  vm.runInContext(readFileSync(join(ROOT, "js/data/driver-ratings.js"), "utf8"), ctx,
    { filename: absSrc("js/data/driver-ratings.js") });
  if (raceRules) {
    for (const file of ["js/race/sporting-regs.js", "js/race/race-control.js", "js/career/season-cal.js"]) {
      vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
    }
  }
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-market.js"), "utf8"), ctx, { filename: absSrc("js/career/career-market.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career.js"), "utf8"), ctx,
    { filename: absSrc("js/career/career.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-objectives.js"), "utf8"), ctx, { filename: absSrc("js/career/career-objectives.js") });
  return vm.runInContext(raceRules
    ? "({ Career, SeasonCal, SportingRegs, RaceControl })" : "Career", ctx);
}

/** Start a MY TEAM career, advance the calendar past round 0, settle `order`:
 *  P1,P2 rivals; the player P3 (15 pts); a P4 rival; the mate P5 — classified
 *  in the points either way, `mateRetired` decides whether it got there. */
function settle(mateRetired) {
  const Career = load();
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;                       // endRace() advances BEFORE settleRound()

  const mk = (id, retired) => ({ team: { id }, retired, cuts: 0, penalty: 0, gridPos: 5 });
  const player = mk("custom", false);
  const mate = mk("custom", mateRetired);
  const order = [mk("haas", false), mk("haas", false), player, mk("haas", false), mate];
  for (let i = 0; i < 15; i++) order.push(mk("haas", i < 5)); // pad the field

  const res = Career.settleRound(order, player);
  const row = career.results[career.results.length - 1];
  return { res, row };
}

// Exercise the same compound-rule -> classification -> scoring chain as endRace.
// Seed 3 genuinely offers a clean objective and a four-race clean sponsor.
function settleCleanRace({ dsq = false, flavour = "myteam", playerFields = {} } = {}) {
  const { Career, SeasonCal, SportingRegs, RaceControl } = load(4, true);
  const teamId = flavour === "myteam" ? "custom" : "haas";
  Career.start({ flavour, teamId, seed: 3 });
  Career.engage(true);
  SeasonCal.engage("career");
  const cleanIndex = Career.objectiveChoices(0).findIndex((o) => o.type === "clean");
  assert.ok(cleanIndex >= 0);
  assert.equal(Career.chooseObjective(cleanIndex), true);
  const makeCar = (id, driverId, finishT) => ({
    team: { id }, driverId, finished: true, retired: false, lap: 9,
    finishT, prog: 8000, penalty: 0, cuts: 0, gridPos: 10,
    tyreLog: [{ code: "S" }, { code: "M" }],
  });
  const player = Object.assign(makeCar(teamId, teamId + ":0", 130), playerFields);
  if (dsq) player.tyreLog = [{ code: "S" }];
  const cars = [makeCar("haas", "haas:1", 110), makeCar("custom", "custom:1", 120), player];
  const disqualified = SportingRegs.applyCompoundRule(cars, { applies: true, suspended: false });
  const fin = cars.filter((c) => c.finished && !c.retired && !c.dsq).sort(RaceControl.finishOrder);
  const out = cars.filter((c) => c.retired);
  const order = RaceControl.classify(cars, fin, [], out).concat(disqualified);
  const res = Career.scoreRound(order, player, null, null);
  assert.ok(res);
  return { Career, res, player, row: Career.data().results[0], sponsor: Career.sponsorAt(0) };
}

for (const flavour of ["myteam", "driver"]) {
  test(`${flavour}: a compound-rule DSQ fails the clean objective and stored clean fact`, () => {
    const { res, player, row, sponsor } = settleCleanRace({ dsq: true, flavour });
    assert.equal(player.dsq, "one dry compound", "the real sporting rule disqualifies the car");
    assert.equal(player.classified, false);
    assert.equal(res.pts, 0);
    assert.equal(res.obj.done, false, "a DSQ cannot complete a clean-race objective");
    assert.equal(row.clean, false, "the sponsor ledger must not count this as clean");
    if (flavour === "myteam") {
      assert.equal(sponsor.type, "clean");
      assert.equal(sponsor.done, 0);
      assert.equal(sponsor.met, false);
    } else {
      assert.equal(sponsor, null, "driver careers do not own sponsor contracts");
    }
  });
}

// #7485: since #7366 objective() is a pure read, so the opening brief must be
// stored by start() itself, durable or session-only (persistence-dom.spec's
// bootBroken waits on career().obj before it captures the recovery export).
for (const durable of [true, false]) {
  test(`start() stores the round's brief, and a later objective() read writes nothing (durable=${durable})`, () => {
    let writes = 0;
    const Career = load(4, false, () => { writes++; }, durable);
    assert.ok(Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 2026 }));
    assert.equal(Career.saveStatus().durable, durable);
    const c = Career.data();
    assert.ok(c.obj, "career.obj is set after start");
    assert.deepEqual(c.obj, Career.objectiveFor(c.season.round));
    const before = writes;
    assert.equal(Career.objective(), c.obj);
    assert.equal(writes, before, "objective() still never writes (#7366)");
  });
}

test("a legal clean race keeps its objective bonus, reputation, and sponsor progress", () => {
  const clean = settleCleanRace();
  const dsq = settleCleanRace({ dsq: true });
  assert.equal(clean.res.obj.done, true);
  assert.equal(clean.row.clean, true);
  assert.equal(clean.sponsor.done, 1);
  assert.equal(clean.res.pos, dsq.res.pos, "same tail position isolates the objective reward");
  // A DSQ is unclassified, so (#4576) it earns no position prize either: the gap
  // is exactly the clean car's prize plus the objective bonus.
  assert.equal(dsq.res.prize, 0, "a disqualified car earns no position prize");
  assert.equal(clean.res.prize, clean.Career.prizeFor(clean.res.pos));
  assert.equal(clean.res.money - dsq.res.money, clean.res.prize + clean.Career.OBJ_BONUS);
  assert.ok(clean.res.rep > dsq.res.rep, "a DSQ cannot earn the clean-objective reputation reward");
});

for (const [reason, playerFields] of [
  ["retirement", { retired: true, finished: false }],
  ["track cut", { cuts: 1 }],
  ["time penalty", { penalty: 5 }],
]) {
  test(`${reason} still fails the clean objective and sponsor fact`, () => {
    const { res, row, sponsor } = settleCleanRace({ playerFields });
    assert.equal(res.obj.done, false);
    assert.equal(row.clean, false);
    assert.equal(sponsor.done, 0);
  });
}

test("mate FINISHED P5: both cars in the points, so the double is recorded", () => {
  const { res, row } = settle(false);
  assert.equal(res.pos, 3);
  assert.equal(res.pts, 15, "player P3 scores 15");
  assert.equal(row.double, true, "mate finished P5: double must be recorded");
});

test("mate classified P5 but RETIRED: a retired car scores nothing — no double", () => {
  // Classification inside the top ten is possible for a retiree when enough of
  // the field DNFs; the points rule still pays only cars that finished.
  const { res, row } = settle(true);
  assert.equal(res.pts, 15, "player's own points unaffected by the mate");
  assert.equal(row.double, false,
    "mate retired: a retired car scores nothing, so this is NOT a double");
});

test("MY TEAM: the owner draws no salary or points bonus, and both cars earn prize money", () => {
  // The guide: "a driver is paid a salary; an owner is paid by sponsors", and
  // "prize money for both cars … two cars in the points is two payments".
  const { res } = settle(false);
  assert.equal(res.salary, 0, "an owner is not on the payroll");
  assert.equal(res.bonus, 0, "and earns no driver points bonus");
  assert.equal(res.matePos, 5);
  assert.ok(res.prize > 0 && res.matePrize > 0, "both cars are paid");
  assert.ok(res.matePrize < res.prize, "the mate's P5 pays less than the player's P3");
});

test("DRIVER career: the salary and points bonus still pay, and there is no team-mate prize", () => {
  const Career = load();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;
  const mk = (id) => ({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = mk("haas");
  const order = [mk("custom"), player, mk("haas")];
  for (let i = 0; i < 17; i++) order.push(mk("custom"));
  const { salary, bonusPt } = career.deal;
  assert.ok(salary > 1 && bonusPt > 0, "the contract pays both");
  const res = Career.settleRound(order, player);
  assert.ok(res.pts > 1, "P2 scores more than one point");
  assert.equal(res.salary, salary, "a driver is paid the contract salary");
  assert.equal(res.bonus, bonusPt * res.pts, "and the bonus for every one of P2's points");
  assert.equal(res.matePrize, 0, "a driver is not paid for the team-mate's car");
});

test("a DNF earns no position prize, but a DRIVER's salary still pays (#4576)", () => {
  const Career = load();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;
  const mk = (id, retired) => ({ team: { id }, retired, cuts: 0, penalty: 0, gridPos: 5 });
  const player = { ...mk("haas", true), dnf: "engine" };
  const order = [];
  for (let i = 0; i < 19; i++) order.push(mk("custom", false));
  order.push(player);                            // a retirement sits at the foot of the order
  const { salary } = career.deal;
  assert.ok(salary > 1, "the contract pays a salary");
  const res = Career.settleRound(order, player);
  assert.equal(res.pts, 0, "a retirement scores nothing");
  assert.equal(res.prize, 0, "and earns no position prize either");
  assert.equal(res.salary, salary, "the contract salary is still paid");
  assert.equal(res.bonus, 0, "no points, no points bonus");
});

test("a DNF classified past 90 % distance still scores and is still paid its prize", () => {
  const Career = load();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  Career.data().season.round = 1;
  const mk = (id) => ({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = { ...mk("haas"), retired: true, classified: true, dnf: "gearbox" };
  const order = [mk("custom"), mk("custom"), player];
  for (let i = 0; i < 17; i++) order.push(mk("custom"));
  const res = Career.settleRound(order, player);
  assert.equal(res.pts, 15);
  assert.ok(res.prize > 0, "a classified DNF is paid like a finisher");
});

// #9051: the "finish P<=N" brief read only the order slot, so a retirement that
// sat inside the bar (a small field, or most of it out) collected OBJ_BONUS.
for (const [label, fields, met] of [
  ["a finisher", {}, true],
  ["a classified DNF", { retired: true, classified: true, dnf: "gearbox" }, true],
  ["an unclassified DNF", { retired: true, dnf: "engine" }, false],
  ["a DSQ", { dsq: "one dry compound", classified: false }, false],
]) {
  test(`the finish brief at P1 vs ${label}: met=${met}`, () => {
    let Career, idx = -1;
    for (let seed = 0; seed < 200 && idx < 0; seed++) {
      Career = load(4);
      Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed });
      Career.engage(true);
      idx = Career.objectiveChoices(0).findIndex((o) => o.type === "finish");
    }
    assert.ok(idx >= 0, "some seed offers the finish brief at round 0");
    assert.equal(Career.chooseObjective(idx), true);
    const obj = Career.objective();
    assert.equal(obj.type, "finish");
    Career.data().season.round = 1;
    const player = { team: { id: "haas" }, retired: false, cuts: 0, penalty: 0, gridPos: 5, ...fields };
    const res = Career.settleRound([player], player);   // P1 of 1: inside any bar
    assert.equal(res.pos, 1);
    assert.ok(res.pos <= obj.value);
    assert.equal(res.obj.done, met);
  });
}

// #9098: "beat your team-mate" read only the two order slots, so a player out of
// the race "beat" a mate who was also out (both retired, or a DSQ mate appended
// after the retirements) and collected OBJ_BONUS.
for (const [label, fields, mateFields, met] of [
  ["a classified finisher ahead of a finishing mate", {}, {}, true],
  ["an unclassified DNF ahead of a retired mate", { retired: true, dnf: "engine" }, { retired: true, dnf: "gearbox" }, false],
  ["a retired player ahead of a DSQ mate", { retired: true, dnf: "engine" }, { dsq: "one dry compound", classified: false }, false],
]) {
  test(`the beatMate brief: ${label}: met=${met}`, () => {
    let Career, idx = -1;
    for (let seed = 0; seed < 200 && idx < 0; seed++) {
      Career = load(4);
      Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed });
      Career.engage(true);
      idx = Career.objectiveChoices(0).findIndex((o) => o.type === "beatMate");
    }
    assert.ok(idx >= 0, "some seed offers the beatMate brief at round 0");
    assert.equal(Career.chooseObjective(idx), true);
    assert.equal(Career.objective().type, "beatMate");
    Career.data().season.round = 1;
    const mk = (id, extra) => ({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5, ...extra });
    const player = mk("haas", fields);
    const mate = mk("haas", mateFields);
    const order = [mk("custom"), mk("custom"), player, mate];
    const res = Career.settleRound(order, player);
    assert.ok(res.pos < res.matePos, "the player's order slot is ahead of the mate's");
    assert.equal(res.obj.done, met);
  });
}

test("MY TEAM: a retired team-mate earns no matePrize (#4576)", () => {
  const { res } = settle(true);
  assert.equal(res.matePos, 5, "classified P5 in the order");
  assert.equal(res.matePrize, 0, "but retired: no prize for that car");
  assert.ok(res.prize > 0, "the finishing player's car is still paid");
});

test("MY TEAM standings include the hired second driver", () => {
  const Career = load();
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.pts["custom:0"] = 25;
  career.season.pts["custom:1"] = 18;

  const custom = Career.driverStandings().filter((row) => row.team.id === "custom");
  assert.deepEqual(Array.from(custom, (row) => row.id).sort(), ["custom:0", "custom:1"]);
  assert.equal(custom.find((row) => row.id === "custom:1").pts, 18);
});

test("MY TEAM completing a sponsor window through settleRound cannot pay twice", () => {
  const Career = load(24);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data(), sp = Career.sponsorAt(0);
  for (let r = sp.start; r < sp.end; r++) career.results.push({ r, pts: 1000, double: true, clean: true, dnf: false });
  career.season.round = sp.end + 1;
  const player = { team: { id: "custom" }, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  const mate = { ...player };
  const order = [player, mate, { team: { id: "haas" }, retired: false }];
  const before = career.money;
  const first = Career.settleRound(order, player);
  assert.equal(first.sponsorPay, sp.pay, "settleRound reaches the real sponsor ledger");
  assert.ok(sp.pay > 0, "the window pays something");
  // The payout lands in money, not just in the return value (#10302 S2): the
  // round's delta is its other lines plus exactly sponsorPay.
  const others = first.prize + first.matePrize + first.salary + first.bonus + (first.obj.done ? Career.OBJ_BONUS + first.stake * 2 : 0) - first.wages;
  assert.equal(career.money, Math.max(0, before + others) + sp.pay, "the sponsor payout is credited to money");
  const cash = career.money, ledger = JSON.stringify(career.paidSponsors), results = career.results.length;
  assert.equal(Career.settleRound(order, player), null);
  assert.equal(career.money, cash, "round retry preserves the entire MY TEAM balance");
  assert.equal(JSON.stringify(career.paidSponsors), ledger);
  assert.equal(career.results.length, results);
  assert.deepEqual(Array.from(career.paidSponsors), [sp.idx], "one window, one ledger entry");
  // Results and the paid ledger are separate owners (settleSponsor is internal
  // to settleRound, #7750): rebuilding results as copies, minus the window's
  // last row, must not make the paid window payable again.
  career.results = career.results.map((row) => ({ ...row })).filter((row) => row.r !== sp.end);
  const rebuilt = Career.settleRound(order, player);
  assert.equal(rebuilt.sponsorPay, 0, "paidSponsors independently guards a rebuilt results row");
  assert.equal(rebuilt.stake, 0, "this fixture commits no brief stake (career-planning stake() is 0 until chooseStake)");
  assert.equal(career.money, cash + rebuilt.prize + rebuilt.matePrize + rebuilt.salary + rebuilt.bonus + (rebuilt.obj.done ? Career.OBJ_BONUS + rebuilt.stake * 2 : 0) - rebuilt.wages);
  assert.equal(JSON.stringify(career.paidSponsors), ledger);
});

test("the retired flag is the ONLY discriminator between the two rounds", () => {
  // The base code failed exactly this: both rounds classify the mate P5, and a
  // position-only read (`Teams.POINTS[order.indexOf(mate)]`) returns 10 points
  // in both, recording a double either way. Current code must discriminate.
  const finished = settle(false);
  const retired = settle(true);
  assert.equal(finished.res.pts, retired.res.pts, "identical player result in both rounds");
  assert.notEqual(finished.row.double, retired.row.double,
    "same classified order, different retired flag — the double facts must differ");
});

test("a DSQ mate is not a double even when still classified in the points", () => {
  // paid() gates prize and the player's pts; the sponsor "double" must use the
  // same gate. scored() alone would still count a DSQ that kept classified.
  const Career = load();
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;
  const mk = (id, fields) => Object.assign({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5 }, fields);
  const player = mk("custom", {});
  const mate = mk("custom", { dsq: "one dry compound", classified: true });
  const order = [mk("haas", {}), mk("haas", {}), player, mk("haas", {}), mate];
  for (let i = 0; i < 15; i++) order.push(mk("haas", { retired: i < 5 }));
  const res = Career.settleRound(order, player);
  assert.ok(res);
  assert.equal(res.matePrize, 0, "a DSQ mate earns no prize");
  assert.equal(career.results[0].double, false, "DSQ mate is not both cars in the points");
});

// ── the contract binds, and the budget ladder moves (F1 25 research fixes) ───
// A DRIVER career this time, because the two contract rules under test are
// excluded for MY TEAM by design. Its own context: rollover() reaches
// DriverRatings (driver/team development, the market), which settleRound() does
// not, so this loader stubs it flat — every driver rates the same, which parks
// the market (a swap needs a midfielder to out-rate a top-team seat) and leaves
// the contract and budget rules the only things moving.
function loadDriver(ratings, opts = {}) {
  const stored = new Map();
  const flatRating = { pace: 80, craft: 75, awareness: 75, consistency: 75, experience: 50 };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        set: (k, v) => stored.set(k, v),
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      isReal: (t) => !!t && !t.custom && !t.legends,   // mirrors js/data/teams.js
      // A real spread of tiers so makeOffers() has a ladder to draw from, each
      // with two seats and a `name` (rolloverMarket reads it when it records a
      // swap — parked here, but present so a future change does not NPE).
      LIST: [
        { id: "custom", name: "My Team", tier: 2, custom: true,
          drivers: [{ name: "You", code: "YOU", num: 99 }] },
        { id: "apex", name: "Apex", tier: 0,
          drivers: [{ name: "P1", code: "AP1", num: 3 }, { name: "P2", code: "AP2", num: 4 }] },
        { id: "vega", name: "Vega", tier: 2,
          drivers: [{ name: "V1", code: "VG1", num: 5 }, { name: "V2", code: "VG2", num: 6 }] },
        { id: "haas", name: "Haas", tier: 4,
          drivers: [{ name: "H1", code: "HH1", num: 1 }, { name: "H2", code: "HH2", num: 2 }] },
      ],
    },
    // getCost feeds worksCost() -> budget(): a non-custom team's fitted cap is a
    // multiple of what its works car costs. 600 is a plausible mid-grid figure;
    // the ladder is a RATIO over it, so the exact number is not the subject.
    // CATALOG feeds budgetCap(): the ceiling is the dearest build MINUS the
    // dearest single part, so this stub prices a top shelf of 3000 with a
    // dearest part of 500 -> cap 2500, comfortably above 600 * 1.6 so the
    // RUNGS, not the cap, are what this test measures.
    Parts: {
      getFactorySetup: () => ({}), getCost: () => opts.worksCost || 600,
      setLegality: (...a) => { if (opts.legalityCalls) opts.legalityCalls.push(a); },
      DEFAULTS: Object.fromEntries(Array.from({ length: 6 }, (_, i) => ["c" + i, "base" + i])),
      CATALOG: Array.from({ length: 6 }, (_, i) => ({
        id: "c" + i, options: [{ id: "base" + i, cost: 0 }, { id: "top" + i, cost: 500 }],
      })),
    },
    // An EMPTY calendar by default, which makes seasonDone() true at round 0 —
    // every rollover test here settles nothing and wants it that way. `rounds`
    // gives the few that need a live season one.
    Tracks: { LIST: [],
      SEASON: Array.from({ length: opts.rounds || 0 }, (_, i) => ({ id: "t" + i })) },
    DriverRatings: {
      // ratings, when supplied, keys per-driver overall() by code — the market
      // pin below uses it; every other test keeps the flat 80 that parks swaps.
      get: (code) => Object.assign({ code }, flatRating),
      overall: (r) => (ratings && r && ratings[r.code] != null ? ratings[r.code] : 80),
      AXES: ["pace", "craft", "awareness", "consistency", "experience"],
    },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  // REGULATIONS TOO, so era() is exercised rather than short-circuiting on
  // `typeof Regulations === "undefined"` — without it every era assertion
  // below passes VACUOUSLY, which is exactly how a wrong guard survives a
  // suite. It reads Parts.CATALOG at call time and the stub supplies one.
  vm.runInContext(readFileSync(join(ROOT, "js/career/regulations.js"), "utf8"), ctx,
    { filename: absSrc("js/career/regulations.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-market.js"), "utf8"), ctx, { filename: absSrc("js/career/career-market.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career.js"), "utf8"), ctx,
    { filename: absSrc("js/career/career.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-objectives.js"), "utf8"), ctx, { filename: absSrc("js/career/career-objectives.js") });
  return vm.runInContext("Career", ctx);
}

// Start a driver career signed to Haas, force a known season goal, and roll the
// year over — returning what the winter decided about the contract.
function rollWith(goalValue, dealYears, amb) {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.rep = 50;                                    // mid-scale, clear of the 0/100 clamp
  career.deal.goal = { type: "champPos", value: goalValue };
  if (dealYears != null) { career.deal.years = dealYears; career.deal.left = dealYears; }
  // undefined leaves whatever start() signed (index 1); null strips the key to
  // stand in for a save written before ambition existed; a number pins the rung.
  if (amb === null) delete career.deal.ambition;
  else if (amb !== undefined) career.deal.ambition = amb;
  const out = Career.rollover();
  return { Career, career, out, goalResult: career.goalResult, offers: career.offers, deal: career.deal };
}

test("the season goal is RESOLVED at the winter: met lifts reputation", () => {
  // value 99 is met at any finishing position, so this pins the met branch
  // without depending on where the empty-standings sort places the player.
  const { career, goalResult } = rollWith(99);
  assert.ok(goalResult, "a driver career must record how the contract's goal was settled");
  assert.equal(goalResult.met, true, "P99-or-better is met at every position");
  assert.equal(goalResult.met, goalResult.pos <= goalResult.value, "met is pos <= value, nothing else");
  assert.equal(career.rep, 55, "meeting the goal is worth +5 reputation");
});

test("the season goal is RESOLVED at the winter: missed costs reputation", () => {
  // value 1 is P1-or-better; with a flat, empty season the player is not champion,
  // so this is the missed branch.
  const { career, goalResult } = rollWith(1);
  assert.equal(goalResult.met, false, "P1-or-better is missed short of the title");
  assert.equal(career.rep, 45, "missing the goal costs 5 reputation");
});

test("rollover clears the weekend-started stamp: next season's same round is not pre-locked", () => {
  // markWeekendStarted stamps season.startedRound; it survived the winter, and
  // objectiveLocked() (startedRound === round) locked that round's brief a year on.
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.startedRound = 0;
  Career.rollover();
  assert.equal("startedRound" in career.season, false, "the stamp is last season's");
  assert.equal(Career.objectiveLocked(), false);
});

for (const [refusal, expectConflict] of [["QuotaExceededError", false], ["conflict", true]]) {
test(`rollover restores the season when durable storage refuses the winter write (${refusal})`, () => {
  // requireDurable: a quota-refused session-only year++ would vanish on reload
  // while the hub already showed the new season. Mirror adoption's gate.
  const stored = new Map();
  const flatRating = { pace: 80, craft: 75, awareness: 75, consistency: 75, experience: 50 };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        set: (k, v) => stored.set(k, v),
        write(k, v, options) {
          if (options && options.requireDurable) return { ok: false, durable: false, reason: refusal };
          stored.set(k, v);
          return { ok: true, durable: true, reason: null };
        },
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      isReal: (t) => !!t && !t.custom && !t.legends,
      LIST: [
        { id: "haas", tier: 4, color: 0xffffff, name: "Haas",
          drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] },
        { id: "mclaren", tier: 1, color: 0xff6600, name: "McLaren",
          drivers: [{ name: "C", code: "CCC", num: 3 }, { name: "D", code: "DDD", num: 4 }] },
      ],
    },
    Parts: { getFactorySetup: () => ({}), getCost: () => 1000, CATALOG: [], setLegality() {} },
    Tracks: { LIST: [], SEASON: new Array(3).fill({}) },
    DriverRatings: {
      get: (code) => Object.assign({ code }, flatRating),
      overall: () => 80,
      AXES: ["pace", "craft", "awareness", "consistency", "experience"],
    },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/season-cal.js"), "utf8"), ctx, { filename: absSrc("js/career/season-cal.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/regulations.js"), "utf8"), ctx, { filename: absSrc("js/career/regulations.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-market.js"), "utf8"), ctx, { filename: absSrc("js/career/career-market.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career.js"), "utf8"), ctx, { filename: absSrc("js/career/career.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-objectives.js"), "utf8"), ctx, { filename: absSrc("js/career/career-objectives.js") });
  const Career = vm.runInContext("Career", ctx);
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = Career.roundsTotal();   // rollover() archives only a finished season (#9049 B1)
  const year = career.year;
  const money = career.money;
  assert.equal(Career.rollover(), null, "refused winter must not report success");
  assert.equal(career.year, year, "year must not advance when the write was not durable");
  assert.equal(career.money, money);
  // #6478 row 5: only a revision conflict poisons the career; a full store retries.
  assert.equal(Career.conflicted(), expectConflict);
});
}

// #7750: a throw inside rolloverApply (after year++) restores the snapshot like a
// refused save; base advanced the year with results and offers untouched.
test("a throw mid-winter restores the pre-rollover career instead of leaving it half-rolled", () => {
  const CareerAiDev = { scrubFitted() {}, developWinter() { throw new Error("winter dev blew up"); } };
  const Career = load(3, false, () => {}, true, { CareerAiDev });
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.results.push({ r: 0, p: 3, pts: 15, obj: false, dnf: null });
  career.season.round = Career.roundsTotal();
  const before = JSON.stringify({ year: career.year, results: career.results, offers: career.offers, round: career.season.round });
  const seasonRef = career.season;
  assert.equal(Career.rollover(), null, "a thrown winter must not report success");
  assert.equal(JSON.stringify({ year: career.year, results: career.results, offers: career.offers, round: career.season.round }), before);
  assert.equal(career.season, seasonRef, "game.js's season alias survives the restore");
  assert.equal(Career.conflicted(), false, "a throw is not a revision conflict");
  assert.equal(Career.saveStatus().reason, "error");
});

test("a multi-year contract suppresses the winter market until it expires", () => {
  // deal.left 3 -> 2 after the decrement: still under contract, so no seats are
  // drawn and the hub goes straight to next season. This is the fix for a
  // three-year deal that re-signed itself every winter.
  const { deal, offers } = rollWith(99, 3);
  assert.equal(deal.left, 2, "a 3-year deal ticks down to 2, it does not reset");
  // .length, not deepStrictEqual([]): career.offers is built inside the VM realm,
  // so its Array.prototype is not this file's and a strict deep-equal on an empty
  // array fails on the prototype alone. Emptiness is the fact under test.
  assert.equal(offers.length, 0, "offers are withheld while the contract still runs");
});

test("offers ARE drawn the winter the contract runs out", () => {
  // deal.left 1 -> 0: the term is up, so the market opens. Your own team always
  // talks first, so the list is never empty in the expiring winter.
  const { deal, offers } = rollWith(99, 1);
  assert.equal(deal.left, 0, "the final year ticks down to 0");
  assert.ok(offers.length >= 1, "a seat is on the table the winter the deal expires");
});

test("the budget ladder raises the fitted cap, three rungs then stops", () => {
  // BUDGET_MULT is [1.0, 1.15, 1.35, 1.6]; the hub's RAISE THE CAP control
  // (#cr-budget, career-ui.js) is the live caller of upgradeBudget().
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.money = 1_000_000;                           // affordable, not the subject
  const cap0 = Career.state().budget;
  assert.equal(career.budgetLvl, 0, "a fresh career starts at cap level 0");
  // Every rung is CHARGED: money falls by exactly the quoted rung price (#10302 S1).
  const buy = (rung) => {
    const before = career.money, cost = Career.state().budgetCost;
    assert.ok(cost > 0, `rung ${rung} has a price`);
    assert.equal(Career.upgradeBudget(), true, `rung ${rung} is affordable and taken`);
    assert.equal(career.money, before - cost, `rung ${rung} charges its price`);
  };
  buy(1);
  assert.equal(career.budgetLvl, 1, "budgetLvl advances");
  assert.ok(Career.state().budget > cap0, "the fitted cap actually rises");
  buy(2);
  buy(3);
  assert.equal(career.budgetLvl, 3, "three rungs reach the top of BUDGET_MULT");
  assert.equal(Career.state().budgetCost, null, "at the ceiling there is nothing left to buy");
  const atTop = career.money;
  assert.equal(Career.upgradeBudget(), false, "and the fourth rung is refused");
  assert.equal(career.money, atTop, "a refused rung charges nothing");
});

test("RAISE THE CAP short of money is refused and charges nothing", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  const cost = Career.state().budgetCost;
  assert.ok(cost > 0, "rung 1 has a price");
  career.money = cost - 1;
  assert.equal(Career.upgradeBudget(), false, "one credit short is refused");
  assert.equal(career.money, cost - 1, "the balance is untouched");
  assert.equal(career.budgetLvl, 0, "no rung is granted");
  career.money = cost;
  assert.equal(Career.upgradeBudget(), true, "the exact price is enough");
  assert.equal(career.money, 0, "and spends it all");
});

test("RAISE THE CAP is not for sale at a rung the derived ceiling already binds", () => {
  // budget() is min(works × BUDGET_MULT[lvl], budgetCap()). With the real
  // catalog a front-running works car (McLaren 2000 vs a 2105 cap) reaches the
  // ceiling at rung 1, and the hub used to sell rungs 2 and 3 (5000 + 9000 cr)
  // for a cap that did not move. This stub prices the works car at 2000
  // against the same 2500 cap: rung 1 lifts it to 2300, rung 2 clips at 2500,
  // rung 3 would buy nothing and must not be offered.
  const Career = loadDriver(null, { worksCost: 2000 });
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.money = 1_000_000;
  assert.equal(Career.upgradeBudget(), true, "rung 1: 2000 -> 2300, real");
  assert.equal(Career.upgradeBudget(), true, "rung 2: 2300 -> 2500 (clipped), still real");
  assert.equal(Career.state().budget, 2500, "the derived cap binds");
  assert.equal(Career.state().budgetCost, null, "rung 3 would raise nothing, so it is not offered");
  assert.equal(Career.upgradeBudget(), false, "and cannot be bought");
  assert.equal(career.budgetLvl, 2, "budgetLvl stops where the cap bound");
});

// ── settleRound idempotency, money floor, exhausted-calendar clamps ───────────
// SEASON + seasonIndex stubs: trackIndex/seasonDone need a real calendar length.
function loadWithSeason(n, trackPlanningCalls = false) {
  const stored = new Map();
  const SEASON = [];
  for (let i = 0; i < n; i++) SEASON.push({ id: "t" + i, name: "T" + i });
  const LIST = SEASON.slice();
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        set: (k, v) => stored.set(k, v),
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      isReal: (t) => !!t && !t.custom && !t.legends,   // mirrors js/data/teams.js
      LIST: [
        { id: "custom", tier: 2, custom: true, color: 0xff2222,
          drivers: [{ name: "You", code: "YOU", num: 99 }] },
        { id: "haas", tier: 4, color: 0xffffff,
          drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] },
      ],
    },
    Parts: { getFactorySetup: () => ({}) },
    Tracks: {
      LIST, SEASON,
      seasonIndex: (round) => {
        const t = SEASON[round];
        return t ? LIST.indexOf(t) : -1;
      },
    },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  // The REAL ratings table, because the goal draw now reaches it: beatRival ranks
  // the grid by DriverRatings.overall(). The driver loader below keeps its own
  // stub instead — its market tests pin overall() per code on purpose.
  vm.runInContext(readFileSync(join(ROOT, "js/data/driver-ratings.js"), "utf8"), ctx,
    { filename: absSrc("js/data/driver-ratings.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning.js") });
  let careerSrc = readFileSync(join(ROOT, "js/career/career.js"), "utf8");
  if (trackPlanningCalls) {
    vm.runInContext("var __planCalls = 0;", ctx);
    careerSrc = careerSrc.replace("function planning() {", "function planning() { __planCalls++;");
  }
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-market.js"), "utf8"), ctx, { filename: absSrc("js/career/career-market.js") });
  vm.runInContext(careerSrc, ctx, { filename: absSrc("js/career/career.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-objectives.js"), "utf8"), ctx, { filename: absSrc("js/career/career-objectives.js") });
  const Career = vm.runInContext("Career", ctx);
  if (!trackPlanningCalls) return Career;
  return { Career, planCalls: () => vm.runInContext("__planCalls", ctx) };
}

test("settleRound builds the planning bundle once per settlement", () => {
  const { Career, planCalls } = loadWithSeason(3, true);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;
  career.briefStake = { year: career.year, round: 0, committed: true, escrow: 0 };
  const mk = (id) => ({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = mk("custom");
  const order = [player, mk("haas"), mk("haas")];
  const res = Career.settleRound(order, player);
  assert.ok(res, "settleRound should pay the round");
  assert.equal(planCalls(), 1, "settleRound must not call planning() more than once per settlement");
});

test("settleRound is idempotent: a second call for the same raced round pays nothing", () => {
  const Career = loadWithSeason(3);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;
  career.money = 10_000;
  const mk = (id) => ({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = mk("custom");
  const order = [player, mk("haas"), mk("haas")];
  const first = Career.settleRound(order, player);
  assert.ok(first, "first settle pays");
  const moneyAfter = career.money;
  const rows = career.results.length;
  const second = Career.settleRound(order, player);
  assert.equal(second, null, "second settle is a no-op");
  assert.equal(career.money, moneyAfter, "money not re-paid");
  assert.equal(career.results.length, rows, "no second results row");
});

test("settleRound floors money at zero after wage settlement", () => {
  const Career = loadWithSeason(3);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;
  career.money = 0;
  // Inflate the roster wage so the round's income cannot cover it.
  career.roster = [{ code: "X", salary: 1_000_000 }];
  const mk = (id) => ({ team: { id }, retired: true, cuts: 0, penalty: 0, gridPos: 20, dnf: "engine" });
  const player = mk("custom");
  const order = [mk("haas"), mk("haas"), player];
  Career.settleRound(order, player);
  assert.equal(career.money, 0, "balance never goes permanently negative");
});

test("objective is null and trackIndex clamps once the season is done", () => {
  const Career = loadWithSeason(2);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 2;                          // === SEASON.length → done
  assert.equal(Career.seasonDone(), true);
  assert.equal(Career.objective(), null, "no phantom brief after the last race");
  assert.equal(Career.trackIndex(), 1, "clamps to last valid LIST index, never -1");
  assert.notEqual(Career.trackIndex(), -1);
});

// ── overall() is a SIM INPUT, not a readout ──────────────────────────────────
// driver-ratings.js used to claim "Display only; nothing in the sim reads it";
// this pins the real consumer: rolloverMarket() ranks the grid with overall()
// and swaps the out-rating midfielder into the top team's weaker seat. If the
// weighting (or this wiring) changes, a saved career's silly season changes.
test("silly season moves the driver overall() rates highest, not a coin flip", () => {
  // Vega's VG1 out-rates both Apex seats and is not Vega's best driver (VG2 is,
  // so VG2 stays). The market must record VG1 moving vega -> apex. Flat-80
  // loaders park this by design.
  const Career = loadDriver({ VG2: 95, VG1: 90, AP1: 60, AP2: 62 });
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.rep = 50;
  Career.rollover();
  const move = (career.moves || []).find((m) => m.code === "VG1");
  assert.ok(move, "the best available midfielder must be the one who moves");
  assert.equal(move.from, "vega");
  assert.equal(move.to, "apex");
  assert.equal(move.out, "AP1", "the weaker Apex seat is the one given up");
});

// ── RACE CRAFT pays reputation and NEVER money ───────────────────────────────
// The whole point of the channel: a scruffy race already cost positions and
// therefore prize money, so billing the balance again would charge it twice.
// These tests settle the SAME classified order twice, changing only the marks
// the player left on the way there.

/** Settle a fixed P3 with the given craft-input fields on the player car. */
function settleCraft(marks) {
  const Career = load();
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 1;
  const repBefore = career.rep;

  const mk = (id) => ({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = Object.assign(mk("custom"), marks);
  const order = [mk("haas"), mk("haas"), player, mk("haas"), mk("custom")];
  for (let i = 0; i < 15; i++) order.push(mk("haas"));

  const res = Career.settleRound(order, player);
  return { Career, res, repBefore, row: career.results[career.results.length - 1] };
}

test("craftScore is 1.00 for a faultless race and falls with each kind of mark", () => {
  const Career = load();
  assert.equal(Career.craftScore({}), 1, "no marks at all is a perfect score");
  assert.equal(Career.craftScore(null), 1, "a missing car cannot be scored down");
  // 2 cuts (0.20) + a single +5s penalty (0.35) = 0.55 off.
  assert.ok(Math.abs(Career.craftScore({ cuts: 2, penalty: 5 }) - 0.45) < 1e-9);
  // Contact is scaled by the WORST impact: the same hit at half severity costs half.
  assert.ok(Career.craftScore({ hits: 1, hitSev: 1 }) < Career.craftScore({ hits: 1, hitSev: 0.5 }));
  assert.equal(Career.craftScore({ wallHits: 99 }), 0, "the score floors at zero");
});

test("a RETIREMENT does not touch craft — every DNF here is a reliability draw", () => {
  // js/race/reliability.js draws "accident" from the same table as "gearbox";
  // nothing retires a car for how it was driven, so charging a DNF would price
  // a dice roll rather than the driving.
  const Career = load();
  assert.equal(Career.craftScore({ retired: true, dnf: "accident" }), 1);
});

test("the same P3, scruffy by CONTACT: reputation differs, the money is identical", () => {
  // Contact and wall strikes are the craft-only inputs — no objective reads them
  // (objectiveMet's "clean" brief looks at retired/dsq/cuts/penalty), so this pair
  // isolates the new channel completely.
  const clean = settleCraft({});
  const scruffy = settleCraft({ hits: 2, hitSev: 0.8, wallHits: 3 });

  assert.equal(clean.res.pos, scruffy.res.pos, "same classified position");
  assert.equal(clean.res.pts, scruffy.res.pts, "same points");
  assert.equal(clean.res.prize, scruffy.res.prize, "same prize money");
  assert.equal(clean.res.money, scruffy.res.money,
    "RACE CRAFT MUST NOT REACH THE BALANCE — it is a reputation channel only");
  assert.ok(clean.res.rep > scruffy.res.rep,
    "the clean round must be worth more reputation than the scruffy one");
});

test("cuts and penalties cost money only through the brief that already priced them", () => {
  // Round 0 at seed 7 draws the "clean" objective, so cuts DO move the balance —
  // by exactly OBJ_BONUS, and by nothing else. Craft adds no second money term.
  const clean = settleCraft({});
  const cut = settleCraft({ cuts: 4, penalty: 5 });
  assert.equal(clean.res.obj.done, true);
  assert.equal(cut.res.obj.done, false, "four cuts must fail the clean brief");
  assert.equal(clean.res.money - cut.res.money, clean.Career.OBJ_BONUS,
    "the whole money gap is the missed brief — craft contributes nothing");
});

test("the craft reputation term is bounded, and asymmetric in the clean run's favour", () => {
  const clean = settleCraft({});
  const floored = settleCraft({ wallHits: 99 });   // craftScore 0, well past the clamp
  const gain = clean.res.rep - clean.repBefore;
  const loss = floored.res.rep - floored.repBefore;
  // Both rounds share every other reputation term and both meet the clean brief
  // (wall contact is not a track-limits cut), so the gap is the craft term alone:
  // +1.5 at the top, -0.75 at the bottom (CRAFT_REP_MAX / CRAFT_REP_MIN).
  assert.ok(Math.abs((gain - loss) - 2.25) < 1e-9,
    `craft term spans 2.25 rep end to end, got ${gain - loss}`);
});

test("cleanRacingTally counts stored clean flags on season results (#13575)", () => {
  const { Career, row } = settleCraft({});
  assert.equal(row.clean, true);
  const tally = Career.cleanRacingTally(Career.data().results);
  assert.equal(tally.total, 1);
  assert.equal(tally.clean, 1);
  Career.data().results.push({ r: 1, p: 5, pts: 0, obj: false, dnf: null, clean: false });
  const mix = Career.cleanRacingTally(Career.data().results);
  assert.equal(mix.clean, 1);
  assert.equal(mix.total, 2);
});

test("craft is recorded on the results row and averaged across the season", () => {
  // state() is not reachable from this loader (it reads Tracks.SEASON, which the
  // stub above does not carry); seasonCraft() is the value state() exposes.
  const { Career, row } = settleCraft({ cuts: 1 });
  assert.equal(row.craft, 0.9, "one cut costs 0.10, rounded to two places on the row");
  assert.ok(Math.abs(Career.seasonCraft() - 0.9) < 1e-9, "one race: the average is that race");
});

test("rounds saved before craft existed are skipped, not counted as zero", () => {
  const { Career } = settleCraft({});
  const career = Career.data();
  career.results.unshift({ r: 0, p: 8, pts: 4, obj: false, dnf: null });   // no craft key
  assert.equal(Career.seasonCraft(), 1,
    "a legacy row must not drag a faultless season down to 0.50");
});

// ── THE LOOP: driving -> rating -> the market ────────────────────────────────
// rolloverDrivers infers every axis of every driver from the RESULT, because for
// an AI seat there is nothing else to go on. For the player there is: a season of
// settled rounds that recorded how each was driven. These pin that the player's
// craft axis takes that evidence and that nobody else's does.

/** Race a full season of identical P3s with the given marks, then roll over. */
function seasonOf(marks) {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  const me = "haas:1";
  const SEASON_ROUNDS = 6;
  const FINISH_ORDER = 8;

  const mk = (id, seat) => ({ team: { id }, seat, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  for (let r = 0; r < SEASON_ROUNDS; r++) {
    career.season.round = r + 1;
    const player = Object.assign(mk("haas", 1), marks);
    const order = [mk("apex", 0), mk("apex", 1), player, mk("vega", 0), mk("vega", 1),
                   mk("haas", 0), mk("vega", 0), mk("apex", 0)];
    assert.equal(order.length, FINISH_ORDER, "settleRound expects a classified grid of eight");
    Career.settleRound(order, player);
  }
  assert.equal(career.results.length, SEASON_ROUNDS, "each round appends one results row");
  const before = JSON.stringify(career.dev);
  const summary = Career.rollover().summary;
  return { Career, career, me, before, summary, dev: career.dev };
}

test("a clean season develops the player's craft; a scruffy one costs it", () => {
  const clean = seasonOf({});
  const scruffy = seasonOf({ hits: 2, hitSev: 0.9, wallHits: 3 });

  assert.equal(clean.summary.craft, 1, "six faultless rounds average 1.00");
  assert.ok(scruffy.summary.craft < 0.6, `scruffy season averaged ${scruffy.summary.craft}`);
  assert.ok(clean.dev[clean.me].craft > scruffy.dev[scruffy.me].craft,
    "the craft axis must move with the driving, not with the finishing position");
  // Same classified P3 every round in both seasons, so pace — which is inferred
  // from the result — must be untouched by how the car was driven.
  assert.equal(clean.dev[clean.me].pace, scruffy.dev[scruffy.me].pace,
    "craft must not leak into the pace axis");
});

test("only the PLAYER'S seat reads race craft — every AI seat keeps the inferred drift", () => {
  const clean = seasonOf({});
  const scruffy = seasonOf({ hits: 2, hitSev: 0.9, wallHits: 3 });
  for (const id of Object.keys(clean.dev)) {
    if (id === clean.me) continue;
    assert.equal(JSON.stringify(clean.dev[id]), JSON.stringify(scruffy.dev[id]),
      `${id} is an AI seat: the player's driving must not develop it`);
  }
});

test("a season with no craft rows falls back to the inferred drift, not a bad year", () => {
  // The path a save raced entirely before craft existed takes. Strip the key from
  // every settled round and roll over: the player's craft must develop exactly as
  // an AI seat's does (half the pace drift), never as a season scored zero.
  const clean = seasonOf({});
  const legacy = loadDriver();
  legacy.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  legacy.engage(true);
  const career = legacy.data();
  const mk = (id, seat) => ({ team: { id }, seat, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  for (let r = 0; r < 6; r++) {
    career.season.round = r + 1;
    const player = mk("haas", 1);
    legacy.settleRound(player ? [mk("apex", 0), mk("apex", 1), player, mk("vega", 0),
                                 mk("vega", 1), mk("haas", 0), mk("vega", 0), mk("apex", 0)] : [], player);
    delete career.results[career.results.length - 1].craft;
  }
  assert.equal(legacy.seasonCraft(), null, "no craft rows at all");
  legacy.rollover();
  const craft = career.dev["haas:1"].craft, pace = career.dev["haas:1"].pace;
  // Half the pace drift, within the rounding bumpAxis applies to each axis.
  assert.ok(Math.abs(craft - pace / 2) <= 0.5,
    `legacy craft ${craft} must be half the pace drift ${pace}, as an AI seat's is`);
  assert.notEqual(craft, -3,
    "a season with no craft rows must not be scored as a season of zeroes");
});

// ── THE BRIEF IS A CHOICE ────────────────────────────────────────────────────
// Three briefs per round, drawn purely from the seed; only the PICK is stored.
// The load-bearing property is that settleRound still recomputes the brief
// rather than reading career.obj, so the settlement cannot disagree with what
// the hub showed — and a save written before the choice existed keeps its brief.

function hub() {
  const Career = loadDriver(null, { rounds: 8 });
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  return Career;
}

test("index 0 is the brief that used to be dealt, so an old save keeps it", () => {
  const Career = hub();
  const career = Career.data();
  assert.equal(career.objPick, null, "a fresh save has no pick");
  const choices = Career.objectiveChoices(0);
  assert.equal(choices.length, Career.OBJ_CHOICES);
  assert.equal(JSON.stringify(Career.objective()), JSON.stringify(choices[0]),
    "unchosen must resolve to index 0");
  assert.equal(new Set(choices.map((o) => o.type)).size, choices.length,
    "the three briefs must be distinct kinds, or the choice is not one");
});

test("choosing a brief changes what the hub shows and what settleRound pays", () => {
  const Career = hub();
  const career = Career.data();
  const choices = Career.objectiveChoices(0);
  assert.equal(Career.chooseObjective(2), true);
  assert.equal(JSON.stringify(Career.objective()), JSON.stringify(choices[2]));

  // Settle round 0 and check the brief that was PAID is the one that was picked.
  career.season.round = 1;
  const mk = (id, seat) => ({ team: { id }, seat, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = mk("haas", 1);
  const res = Career.settleRound([mk("apex", 0), player, mk("vega", 0)], player);
  assert.equal(res.obj.type, choices[2].type,
    "settleRound recomputes the brief; it must recompute the CHOSEN one");
});

test("a pick is keyed on its round — a stale one never applies to another", () => {
  const Career = hub();
  const career = Career.data();
  Career.chooseObjective(2);
  assert.equal(Career.objectivePick(0), 2);
  career.season.round = 1;
  assert.equal(Career.objectivePick(1), 0, "the next round is unchosen, not still on 2");
  assert.equal(JSON.stringify(Career.objective()),
    JSON.stringify(Career.objectiveChoices(1)[0]));
});

test("the pick locks once the weekend is under way", () => {
  const Career = hub();
  const career = Career.data();
  Career.chooseObjective(1);
  career.season.stage = "race";          // the sprint has run
  assert.equal(Career.objectiveLocked(), true);
  assert.equal(Career.chooseObjective(2), false, "no choosing with the answer in hand");
  assert.equal(Career.objectivePick(0), 1, "and the earlier pick stands");
  delete career.season.stage;
  career.season.qualiOrder = ["haas:1"];  // or quali has
  assert.equal(Career.chooseObjective(2), false);
});

test("a SIMULATED quali or a started race locks the pick too, for that round only", () => {
  // Neither leaves a stage, a qualiOrder or a sprintOrder in a career save (a
  // simulated quali is never persisted), so the briefs used to unlock again with
  // the grid already known. markWeekendStarted() stamps the round instead.
  const Career = hub();
  const career = Career.data();
  Career.chooseObjective(1);
  Career.markWeekendStarted();             // q-sim, or startRaceBody
  assert.equal(Career.objectiveLocked(), true);
  assert.equal(Career.chooseObjective(2), false, "no re-pick after seeing the grid");
  assert.equal(Career.objectivePick(0), 1);
  career.season.round = 1;                  // the next round
  assert.equal(Career.objectiveLocked(), false, "keyed on the round: the next weekend starts unlocked");
  assert.equal(Career.chooseObjective(2), true);
});

// #13904: the lock was saved with a plain save(), so a quota-refused store kept it
// session-only: locked in memory, unlocked after a reload (a save-scum hole). The
// store here is durable only for requireDurable writes, or for none (`refuse`).
function lockFixture() {
  const disk = new Map(), gate = { refuse: false };
  const storeWrite = (stored, k, v, o) => {
    stored.set(k, v);
    if (gate.refuse || !(o && o.requireDurable)) return { ok: true, durable: false, reason: "QuotaExceededError" };
    disk.set(k, JSON.stringify(v));
    return { ok: true, durable: true, reason: null };
  };
  const Career = load(4, false, () => {}, true, { storeWrite });
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const onDisk = () => {
    const raw = [...disk.entries()].find(([k]) => k.indexOf("career.") === 0);
    return raw && JSON.parse(raw[1]);
  };
  return { Career, gate, onDisk };
}
const lockOf = (c) => c.season.startedRound === c.season.round;

test("the weekend lock in memory matches what a disk reload reads (#13904)", () => {
  const { Career, onDisk } = lockFixture();
  assert.equal(Career.markWeekendStarted(), true);
  assert.equal(Career.objectiveLocked(), true);
  assert.equal(lockOf(onDisk()), true, "the stamp reached durable storage");
});

test("a committed stake escrowed at weekend start is kept on disk with the lock (#13904)", () => {
  const { Career, onDisk } = lockFixture();
  const p = Career.planning();
  assert.equal(p.chooseStake(true), true);
  const before = Career.data().money;
  assert.equal(Career.markWeekendStarted(), true);
  const disk = onDisk();
  assert.equal(lockOf(disk), true);
  assert.equal(disk.money, before - 50);
  assert.equal(disk.money, Career.data().money);
  assert.equal(disk.briefStake.escrow, 50);
  assert.equal(p.chooseStake(false), false, "locked: the stake cannot be withdrawn");
});

test("a refused lock write rolls back the stamp and the escrow in memory too (#13904)", () => {
  const { Career, gate, onDisk } = lockFixture();
  const p = Career.planning();
  assert.equal(p.chooseStake(true), true);
  const before = Career.data().money;
  gate.refuse = true;
  assert.equal(Career.markWeekendStarted(), false);
  const disk = onDisk();
  assert.equal(Career.objectiveLocked(), false, "no locked-in-memory/unlocked-on-disk split");
  assert.equal(lockOf(Career.data()), lockOf(disk));
  assert.equal(Career.data().money, before, "the escrow went back with the stamp");
  assert.equal(disk.money, before);
  assert.equal(Career.data().briefStake.escrow, 0);
  gate.refuse = false;
  assert.equal(Career.markWeekendStarted(), true, "a later kept write locks the round");
  assert.equal(lockOf(onDisk()), true);
  assert.equal(onDisk().money, before - 50);
});

test("the choices are drawn from the seed, so reloading cannot reroll them", () => {
  const a = hub(), b = hub();
  assert.equal(JSON.stringify(a.objectiveChoices(3)), JSON.stringify(b.objectiveChoices(3)));
  // ...and a different round draws a different set, or the "choice" is one brief
  // three times over the whole season.
  const seen = new Set();
  for (let r = 0; r < 6; r++) seen.add(a.objectiveChoices(r)[0].type);
  assert.ok(seen.size > 1, "the dealt brief must still vary between rounds");
});

// ── THE PROMISE (deal.ambition) ─────────────────────────────────────────────
// The season goal used to be one number the game chose. It is now a rung the
// player picks when signing, and the middle rung has to be the old behaviour
// EXACTLY or every career in existence silently re-prices itself.

test("a deal with NO ambition resolves on the old numbers — +5 / -5 REP", () => {
  // The back-compat proof, and the reason the table is indexed with 1 in the
  // middle: a save written before the picker existed carries no `ambition`.
  const met = rollWith(99, null, null);
  assert.equal(met.career.rep, 55, "an ambition-less deal met is worth the old +5");
  const missed = rollWith(1, null, null);
  assert.equal(missed.career.rep, 45, "an ambition-less deal missed costs the old -5");
});

test("promising more pays more, and costs more when missed", () => {
  const Career = loadDriver();
  const A = Career.AMBITION;
  assert.equal(A.length, 3, "three rungs");
  assert.ok(A[2].rep > A[1].rep && A[1].rep > A[0].rep, "reward climbs with ambition");
  assert.ok(A[2].mv > A[1].mv && A[1].mv > A[0].mv, "so does what missing costs");

  assert.equal(rollWith(99, null, 2).career.rep, 50 + A[2].rep, "ambitious, met");
  assert.equal(rollWith(1, null, 2).career.rep, 50 - A[2].rep, "ambitious, missed");
  assert.equal(rollWith(99, null, 0).career.rep, 50 + A[0].rep, "modest, met");
  assert.equal(rollWith(1, null, 0).career.rep, 50 - A[0].rep, "modest, missed");
});

test("the TARGET itself moves with the promise", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const haas = Career.data().team;
  const team = { id: haas, tier: 4 };
  const bold = Career.goalValueFor(team, 2);
  const asked = Career.goalValueFor(team, 1);
  const safe = Career.goalValueFor(team, 0);
  assert.ok(bold < asked, "promising more asks for a better finish");
  assert.ok(safe > asked, "promising less asks for a worse one");
  assert.equal(asked, Career.expectedFinish(team), "the middle rung IS expectedFinish");
});

test("a season is priced by the promise SIGNED, not by the picker's current rung", () => {
  // The picker sets what the NEXT deal signs at. A player who changes it in
  // March must not retroactively re-price the contract they are running.
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.rep = 50;
  career.deal.goal = { type: "champPos", value: 99 };
  career.deal.ambition = 2;                 // signed ambitious
  Career.setAmbition(0);                    // then thought better of it
  Career.rollover();
  assert.equal(career.rep, 50 + Career.AMBITION[2].rep,
    "the signed rung prices the season, not the pending pick");
  assert.equal(career.goalResult.ambition, 2, "and the sheet reads back what was promised");
});

test("changing the promise re-stamps the offers already on the table", () => {
  // The sheet prints o.goal.value and the offers are drawn at rollover, before
  // the pick exists. A stale target would put one number on the button and sign
  // the contract at another.
  const { Career, offers } = rollWith(99, 1);
  assert.ok(offers.length > 0, "a expired 1-year deal draws seats");
  const before = offers.map((o) => ({ type: o.goal.type, value: o.goal.value }));
  Career.setAmbition(2);
  const after = Career.data().offers.map((o) => ({ type: o.goal.type, value: o.goal.value }));
  // KIND-AWARE, because a contract no longer always promises a championship
  // position: the re-stamp re-derives through the goal's OWN kind, and the kind
  // itself is seeded on the year so it must not move when the rung does.
  assert.deepEqual(after.map((g) => g.type), before.map((g) => g.type),
    "the rung changes the target, never the kind");
  for (const g of after) {
    const team = { id: Career.data().offers[after.indexOf(g)].teamId, tier: 4 };
    assert.equal(g.value, Career.GOAL_KINDS[g.type].value(team, 2),
      `${g.type}'s target is re-derived at the new rung`);
  }
  assert.ok(after.every((g, i) => g.value <= before[i].value),
    "an ambitious rung never softens a target");
});

test("ambIdx refuses a rung that is not one", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const def = Career.AMBITION[Career.ambitionOf({})];
  for (const bad of [undefined, null, -1, 3, 99, 1.5, "2", NaN, {}])
    assert.equal(Career.AMBITION[Career.ambitionOf({ ambition: bad })], def,
      `a deal carrying ${JSON.stringify(bad)} reads as the default rung`);
  assert.equal(Career.setAmbition(99), Career.AMBITION.length - 1, "setAmbition clamps high");
  assert.equal(Career.setAmbition(-5), 0, "and low");
});

// ── GOAL KINDS ──────────────────────────────────────────────────────────────
// A contract used to promise exactly one thing. Each kind derives its target
// from an expectation that already existed, so none of this invents a balance
// number — and champPos stays the fallback so no signed deal changes meaning.

test("champPos is the fallback, so an unknown or missing kind cannot silently pass", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const c = Career.data();
  c.rep = 50;
  // P1-or-better, which a flat empty season misses. An unknown type must
  // resolve through champPos and MISS — not fall through to "met".
  c.deal.goal = { type: "no-such-kind", value: 1 };
  Career.rollover();
  assert.equal(c.goalResult.met, false,
    "an unrecognised goal kind resolves as champPos, not as satisfied");
  assert.equal(c.rep, 45, "and it is priced exactly as champPos would be");
});

test("every declared kind derives a target and labels it", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const team = { id: "haas", tier: 4 };
  for (const type of Career.GOAL_ORDER) {
    const kind = Career.GOAL_KINDS[type];
    const v = kind.value(team, 1);
    // A TARGET IS NOT ALWAYS A NUMBER. champPos/teamPos derive a position and
    // beatMate derives 0, but beatRival's target is WHO — a seasonDriverId, kept
    // in `value` precisely because every site that rebuilds a goal writes
    // `{ type, value }` and would drop a field beside it.
    assert.ok(Number.isFinite(v) || (typeof v === "string" && v.length > 0),
      `${type} must derive a target: a finite position, or an id naming one`);
    const label = Career.goalLabel({ type, value: v });
    assert.ok(label && label.length > 4, `${type} must label itself`);
  }
});

test("a persisted goal/objective type of constructor or __proto__ resolves as champPos / blank, never throws", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const champ = Career.goalLabel({ type: "champPos", value: 3 });
  for (const type of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.equal(Career.goalLabel({ type, value: 3 }), champ, `${type} labels as champPos`);
    assert.doesNotThrow(() => { Career.goalNow({ type, value: 3 }); Career.goalOnTrack({ type, value: 3 }); }, `${type} goalNow/goalOnTrack`);
    assert.equal(Career.objectiveLabel({ type, value: 1 }), "", `${type} is not an objective label`);
  }
  assert.ok(Career.objectiveLabel({ type: "finish", value: 4 }).includes("P4"), "a real objective still labels");
});

test("ambition shifts every kind that HAS a target, in the same direction", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const team = { id: "haas", tier: 4 };
  for (const type of ["champPos", "teamPos"]) {
    const kind = Career.GOAL_KINDS[type];
    const bold = kind.value(team, 2), asked = kind.value(team, 1), safe = kind.value(team, 0);
    assert.ok(bold <= asked, `${type}: promising more never asks for less`);
    assert.ok(safe >= asked, `${type}: promising less never asks for more`);
  }
  // beatMate is binary — there is nothing to scale, and that is deliberate.
  assert.equal(Career.GOAL_KINDS.beatMate.value(team, 2), 0);
});

test("each kind resolves against the season it was written for", () => {
  const Career = loadDriver();
  const K = Career.GOAL_KINDS;
  const season = { pos: 4, cPos: 6, wins: 1, podiums: 3, matePos: 9 };
  assert.equal(K.champPos.met(4, season), true, "P4 meets a P4 target");
  assert.equal(K.champPos.met(3, season), false, "and misses a P3 one");
  assert.equal(K.teamPos.met(6, season), true, "the team's own position, not the driver's");
  assert.equal(K.teamPos.met(5, season), false);
  assert.equal(K.beatMate.met(0, season), true, "P4 is ahead of a team-mate's P9");
  assert.equal(K.beatMate.met(0, { ...season, matePos: 2 }), false);
  assert.equal(K.beatMate.met(0, { ...season, matePos: null }), true,
    "no team-mate on the board is not a failure to beat one");
});

test("goalNow / goalOnTrack resolve champPos against live standings (team id, not object)", () => {
  // driverStandings() rows carry team as the Teams.LIST object; career.team is
  // the string id. Comparing object === string always missed, so the hub's
  // "Where you stand" row never appeared for champPos / beatMate / beatRival.
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 0, seed: 1 });
  Career.engage(true);
  const c = Career.data();
  c.deal.goal = { type: "champPos", value: 5 };
  c.season.pts["haas:0"] = 40;
  const row = Career.driverStandings().find((r) => r.id === "haas:0");
  assert.ok(row, "player seat is on the board");
  assert.equal(typeof row.team, "object", "standings row team is the team object");
  assert.equal(Career.goalNow(c.deal.goal), "P" + row.pos);
  assert.equal(Career.goalOnTrack(c.deal.goal), row.pos <= 5);
});

test("season goal progress waits for a result, not a starting grid or qualifying", () => {
  const Career = loadDriver(null, { rounds: 24 });
  Career.start({ flavour: "driver", teamId: "haas", seat: 0, seed: 1 });
  const c = Career.data();
  const goals = ["champPos", "teamPos", "beatMate", "beatRival"]
    .map((type) => ({ type, value: type === "beatRival" ? "apex:0" : 5 }));
  const pending = () => {
    for (const goal of goals) {
      assert.equal(Career.goalNow(goal), null, `${goal.type}: no preseason position`);
      assert.equal(Career.goalOnTrack(goal), null, `${goal.type}: no preseason verdict`);
    }
  };
  assert.ok(Career.driverStandings().length, "the standings table remains available");
  pending();
  c.season.startedRound = 0;
  c.season.qualiOrder = ["haas:0", "apex:0", "haas:1"];
  c.season.qualiTrack = "t0";
  pending();

  // The sprint's scored state precedes the Grand Prix and therefore round++.
  c.season.stage = "race";
  c.season.pts = { "apex:0": 8, "haas:0": 0, "haas:1": 0 };
  c.season.teamPts = { apex: 8, haas: 0 };
  assert.equal(c.season.round, 0);
  for (const goal of goals) {
    assert.ok(Career.goalNow(goal), `${goal.type}: scored sprint has progress`);
    assert.equal(typeof Career.goalOnTrack(goal), "boolean");
  }
});

test("a completed zero-point race counts, and the next season starts pending again", () => {
  const Career = loadDriver(null, { rounds: 1 });
  Career.start({ flavour: "driver", teamId: "haas", seat: 0, seed: 1 });
  Career.engage(true);
  const c = Career.data();
  c.season.round = 1;
  c.season.pts = { "haas:0": 0, "haas:1": 0 };
  c.season.teamPts = { haas: 0 };
  c.season.finishes = { "haas:0": [0, 0, 1] };
  c.results.push({ r: 0, p: 3, pts: 0 });
  const goal = { type: "champPos", value: 5 };
  assert.ok(Career.goalNow(goal), "zero points does not mean no race");
  assert.equal(typeof Career.goalOnTrack(goal), "boolean");
  assert.ok(Career.rollover());
  assert.equal(c.season.round, 0);
  assert.equal(Career.goalNow(goal), null);
  assert.equal(Career.goalOnTrack(goal), null);
});

test("the kind is drawn from the seed and the year, so it cannot be rerolled", () => {
  const a = loadDriver(); a.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  a.engage(true);
  const b = loadDriver(); b.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  b.engage(true);
  assert.equal(a.data().deal.goal.type, b.data().deal.goal.type,
    "the same seed and year draw the same kind");
  const years = new Set([2026, 2027, 2028, 2029, 2030, 2031].map((y) => a.goalTypeFor(y)));
  assert.ok(years.size > 1, "and six seasons do not all promise the same thing");
});

// ── acceptOffer ─────────────────────────────────────────────────────────────
// THIS FUNCTION HAD NO TESTS AT ALL, which is how it shipped signing a
// different contract from the one on the button. Everything below exists
// because a verification pass found that by reading, not by playing.

test("SIGNING AN OFFER SIGNS WHAT THE BUTTON SHOWED — the kind never redraws", () => {
  // rollover() draws the winter's offers BEFORE career.year++, and the goal
  // kind is seeded on the year. acceptOffer() used to re-derive the kind at
  // accept time, reading the incremented year: measured at 67% of seasons, the
  // contract signed a different promise from the one displayed.
  let checked = 0;
  for (const seed of [1, 7, 13, 21, 34, 55, 89]) {
    const Career = loadDriver();
    Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed });
    Career.engage(true);
    const c = Career.data();
    c.rep = 50;
    c.deal.years = 1; c.deal.left = 1;          // expire it so the winter draws seats
    Career.rollover();
    const offers = c.offers || [];
    if (!offers.length) continue;
    checked++;
    const shown = { type: offers[0].goal.type, value: offers[0].goal.value };
    const deal = Career.acceptOffer(0);
    assert.equal(deal.goal.type, shown.type,
      `seed ${seed}: signed a ${deal.goal.type} contract off a ${shown.type} button`);
  }
  assert.ok(checked >= 5, `only ${checked} seeds drew offers; the loop proved nothing`);
});

test("accepting recomputes the TARGET, because a move re-seats you", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const c = Career.data();
  c.rep = 50; c.deal.years = 1; c.deal.left = 1;
  Career.rollover();
  // The fixed seed DOES draw offers; an empty list would skip every assertion.
  assert.ok((c.offers || []).length > 0, "seed 7 at rep 50 draws winter offers, so the checks below run");
  const o = c.offers[0];
  const deal = Career.acceptOffer(0);
  // The value is derived through the offer's OWN kind, never through champPos.
  const team = { id: deal.team, tier: 4 };
  assert.equal(deal.goal.value, Career.GOAL_KINDS[deal.goal.type].value(team, Career.ambition()),
    "the target is re-derived through the signed kind");
  assert.equal(deal.ambition, Career.ambition(), "and the rung is the pending pick");
});

test("an offer carrying no goal at all still signs something resolvable", () => {
  // Defensive: an offer from an older save shape must not produce a deal whose
  // goal cannot be resolved, or rollover() would silently skip the season.
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const c = Career.data();
  c.rep = 50; c.deal.years = 1; c.deal.left = 1;
  Career.rollover();
  assert.ok((c.offers || []).length > 0, "seed 7 at rep 50 draws winter offers, so the checks below run");
  delete c.offers[0].goal;
  const deal = Career.acceptOffer(0);
  assert.ok(deal.goal && deal.goal.type, "a goal-less offer still yields a typed goal");
  assert.equal(deal.goal.type, "champPos", "and it falls back to the kind every deal used to carry");
});

// ── THE ERA GUARD ───────────────────────────────────────────────────────────

test("a LOADED but unplayed career reports NO era, because nothing is regulated", () => {
  // The guard is inCareer(), not `career != null`, and the gap between them was
  // a real desync: load() runs at boot whatever the flow, so a save parked in a
  // restricted era reported that era from the main menu while the Grand Prix
  // actually being played resolved unrestricted. Readout said "banned",
  // resolution said "legal". An earlier pass fixed the null-vs-open-era half of
  // this and left the guard one condition short.
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const c = Career.data();
  c.year = (c.year0 || 2026) + 5;                  // well past the opening era
  assert.ok(Career.era(), "engaged and five seasons in: there IS an era");
  assert.ok(Career.eraSeasonsLeft() > 0);

  Career.engage(false);                             // leave career, save still loaded
  assert.ok(Career.data(), "the save is still loaded");
  assert.equal(Career.era(), null, "but nothing is regulated, so no era is reported");
  assert.equal(Career.eraSeasonsLeft(), 0);
});

test("the era advances on seasons ELAPSED, which survives the archive cap", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const c = Career.data();
  const first = Career.era().id;
  assert.equal(Career.seasonsElapsed(), 0, "a new career starts at season zero");
  c.year = (c.year0 || 2026) + 4;
  assert.equal(Career.seasonsElapsed(), 4);
  assert.notEqual(Career.era().id, first, "four seasons on is a different ruleset");
  // year0, not history.length: HISTORY_MAX caps the archive at 10, so a long
  // career would otherwise stop advancing its era entirely.
  c.year = (c.year0 || 2026) + 30;
  assert.equal(Career.seasonsElapsed(), 30, "and thirty seasons still counts thirty");
});

// ── BEATRIVAL ───────────────────────────────────────────────────────────────
// A named cross-grid benchmark. The contract ladder terminates at the top
// otherwise: docs/notes/CAREER-CEILING-FIX-2026-09-22.md measures five of eleven
// teams converging on the same capped build, so "which seat you hold" stops
// changing your car. Who you are measured against still can.

test("the rival is never your own garage — that is what beatMate already promises", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const c = Career.data();
  for (let amb = 0; amb < Career.AMBITION.length; amb++) {
    const id = Career.GOAL_KINDS.beatRival.value({ id: "haas", tier: 4 }, amb);
    assert.ok(id && typeof id === "string", `ambition ${amb} names a rival`);
    assert.notEqual(id.split(":")[0], c.team,
      `ambition ${amb} picked ${id}, which is your own team`);
  }
});

test("a beatRival offer signs the rival it printed: acceptOffer keeps goal.value, not just the type", () => {
  // The defect this guards shipped once already: acceptOffer rebuilt the goal as
  // `{ type, value }` from the kind alone and dropped the named rival, so the
  // contract silently became a different promise than the offer showed.
  let checked = 0;
  for (const seed of [1, 7, 13, 21, 34, 55, 89, 144, 233, 377]) {
    const Career = loadDriver();
    Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed });
    Career.engage(true);
    const c = Career.data();
    c.rep = 50; c.deal.years = 1; c.deal.left = 1;
    Career.rollover();
    const i = (c.offers || []).findIndex((o) => o.goal && o.goal.type === "beatRival");
    if (i < 0) continue;
    const printed = "vega:1";                            // a distinctive rival the move could not re-derive by chance
    c.offers[i].goal.value = printed;
    const deal = Career.acceptOffer(i);
    assert.equal(deal.goal.type, "beatRival");
    assert.equal(deal.goal.value, printed, `seed ${seed}: signed rival ${deal.goal.value}, the button said ${printed}`);
    assert.ok(Career.goalLabel(deal.goal).length > 4, "and the signed goal labels");
    checked++;
  }
  assert.ok(checked > 0, "at least one seed draws a beatRival offer, so the assertions above ran");
});

test("a rival who finished ahead MISSES the goal, and one behind MEETS it", () => {
  for (const [rivalPos, want] of [[1, false], [20, true]]) {
    const Career = loadDriver(undefined, { rounds: 0 });
    Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
    Career.engage(true);
    const c = Career.data();
    c.rep = 50;
    const kind = Career.GOAL_KINDS.beatRival;
    // met() is pure over the assembled result, so drive it directly rather than
    // staging a whole season: pos is the player's, rivalPos the rival's.
    assert.equal(kind.met("x:0", { pos: 5, rivalPos }), want,
      `player P5 vs rival P${rivalPos}`);
  }
});

test("an unresolvable rival cannot fail the player", () => {
  // Same leniency beatMate has: if the seat is not in the standings at all
  // (a grid that changed under the contract), the promise is not held against
  // you. Silently missing a goal you had no way to measure is worse than a
  // goal that quietly passes.
  const Career = loadDriver();
  assert.equal(Career.GOAL_KINDS.beatRival.met("nobody:9", { pos: 18, rivalPos: null }), true,
    "no rival row means the goal cannot be failed");
});

test("ambition moves WHO the rival is, in the direction it moves every other kind", () => {
  // champPos shifts its target position by AMBITION.delta; beatRival walks the
  // same delta along the rating-ranked grid. Ambitious must never name someone
  // slower than modest does.
  //
  // Distinct ratings so the ranked pool has an order to walk: the player (YOU,
  // in Haas seat 1) rates 87, between VG1 (85) and AP2 (90), so two of the four
  // rival seats are quicker. modest (+3) clamps to the slowest, expected (0)
  // lands on the next one below the player, ambitious (-3) clamps to the top.
  const ratings = { AP1: 95, AP2: 90, VG1: 85, VG2: 80, HH1: 70, YOU: 87 };
  const Career = loadDriver(ratings);
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 11 });
  Career.engage(true);
  const team = { id: "haas", tier: 4 };
  const ids = Career.AMBITION.map((_, i) => Career.GOAL_KINDS.beatRival.value(team, i));
  const own = Career.data().team;
  const codeOf = new Map(Career.driverStandings().map((r) => [r.id, r.code]));
  for (const id of ids) {
    assert.equal(typeof id, "string", "every rung names someone");
    assert.notEqual(id.split(":")[0], own, `${id} must not be the player's own garage`);
    assert.ok(codeOf.has(id), `${id} is a seat on the grid`);
  }
  // The rungs are ordered modest -> ambitious, and delta runs +3 -> -3, so the
  // ambitious pick is QUICKER than the modest one by the grid's own rating.
  assert.ok(Career.AMBITION[0].delta > Career.AMBITION[Career.AMBITION.length - 1].delta,
    "the ambition table still runs modest-high to ambitious-low");
  const rated = Array.from(ids, (id) => ratings[codeOf.get(id)]);   // host array, not the VM realm's
  assert.deepEqual(rated, [80, 85, 95],
    "modest names the slowest rival, expected the next one below you, ambitious the quickest");
  for (let i = 1; i < rated.length; i++)
    assert.ok(rated[i] > rated[i - 1], `rung ${i} must name a quicker rival than rung ${i - 1}`);
});

test("ADDING A KIND MUST NOT RE-PROMISE THE OTHER THREE", () => {
  // The regression this pins, measured on 2026-09-22: goalTypeFor was
  // `floor(roll * GOAL_ORDER.length)`, so appending beatRival took the divisor
  // 3 -> 4 and every seed and year drew a different kind. Two career specs that
  // read deal.goal.value as a position bar were handed beatMate's 0 and went
  // red, and an in-flight career would have been promised something other than
  // what it was on course for. Appending preserves an array's INDICES, not its
  // DRAWS.
  //
  // The property: whatever goalTypeFor returns for a year, it is one of the
  // declared kinds, and the three originals are still drawn by dividing by
  // THREE — so a roll that used to land on champPos still does.
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const seen = new Set();
  for (let year = 2026; year < 2126; year++) {
    const t = Career.goalTypeFor(year);
    assert.ok(Career.GOAL_ORDER.includes(t), `${t} is not a declared kind`);
    seen.add(t);
  }
  assert.ok(seen.has("beatRival"), "beatRival must actually be drawn sometimes");
  for (const base of ["champPos", "teamPos", "beatMate"])
    assert.ok(seen.has(base), `${base} must still be drawn`);
  // beatRival rides its own roll, so it cannot crowd the originals out: over a
  // century of seasons the three originals must still be the clear majority.
  let rivals = 0;
  for (let year = 2026; year < 2126; year++)
    if (Career.goalTypeFor(year) === "beatRival") rivals++;
  // RIVAL_SHARE is 0.25: 100 draws land within ~4 sd (sd ≈ 4.3) of 25, and far below the three originals' combined 75.
  assert.ok(rivals >= 8 && rivals <= 42,
    `beatRival drawn ${rivals}/100 seasons — its own roll (RIVAL_SHARE 0.25) should be a minority share`);
});

test("the LAST sponsor window of a season ends at the finale, and asks pro rata", () => {
  // Bug hunt 2026-09-22: windows of 4-6 rounds tiled from round 0 with no clamp,
  // settleSponsor() pays only once raced >= end, and rollover() clears the books
  // — so in ~78 % of seasons the final brief could never pay.
  for (const len of [22, 23, 24, 25]) {
    for (let seed = 1; seed <= 40; seed++) {
      const Career = load(len);
      Career.start({ flavour: "myteam", teamId: "custom", seed });
      Career.engage(true);
      const sp = Career.sponsorAt(len - 1);
      assert.ok(sp, "the finale has a sponsor window");
      assert.ok(sp.end <= len - 1, `len ${len} seed ${seed}: window ends at ${sp.end}, past the finale ${len - 1}`);
      assert.ok(sp.need <= sp.window * 25, "a cut window never asks more than it can score");
    }
  }
});

test("a move takes the player's DEVELOPMENT along (it is keyed by seat); the old seat's AI starts clean", () => {
  for (const seed of [1, 7, 13, 21, 34, 55, 89, 144, 233]) {
    const Career = loadDriver();
    Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed });
    Career.engage(true);
    const c = Career.data();
    c.rep = 95; c.deal.years = 1; c.deal.left = 1;   // a strong year: other teams call
    Career.rollover();
    const i = (c.offers || []).findIndex((o) => o.teamId !== "haas");
    if (i < 0) continue;
    const oldId = `haas:${c.seat}`;
    c.dev[oldId] = { pace: 6, experience: 20 };
    // The displaced driver's growth in the seat the player is about to take.
    const target = c.offers[i].teamId;
    for (const s of [0, 1]) c.dev[`${target}:${s}`] = { pace: 3, experience: 9 };
    const seatsBefore = JSON.stringify(c.seats);
    Career.acceptOffer(i);
    const newId = `${c.team}:${c.seat}`;
    assert.deepEqual(c.dev[newId], { pace: 6, experience: 20 }, `seed ${seed}: the player's growth moved to ${newId}`);
    // The seats do not trade, so whoever now drives the old seat is not the
    // displaced driver: neither the player's growth nor theirs lands there.
    assert.equal(c.dev[oldId], undefined, "the AI in the old seat inherits nobody's development");
    assert.equal(JSON.stringify(c.seats), seatsBefore, "a move re-keys development only; seats are untouched");
    return;
  }
  assert.fail("no seed drew an offer from another team");
});

test("a move consumes the reviewed works snapshot, and browsing offers never changes the live era", () => {
  const legalityCalls = [];
  for (const seed of [1, 7, 13, 21, 34, 55, 89]) {
    const Career = loadDriver(undefined, { legalityCalls });
    Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed });
    Career.engage(true);
    const c = Career.data();
    c.rep = 95; c.deal.years = 1; c.deal.left = 1;
    Career.rollover();
    const i = (c.offers || []).findIndex((o) => o.teamId !== "haas");
    if (i < 0) continue;
    const before = legalityCalls.length;
    const preview = Career.offerPreview(i);
    Career.offerPreview(i);
    assert.equal(legalityCalls.length, before, "previewing an offer must not touch Parts.setLegality (the installed era)");
    assert.ok(preview.moving);
    Career.acceptOffer(i);
    assert.deepEqual(JSON.parse(JSON.stringify(c.fitted)), JSON.parse(JSON.stringify(preview.fitted)), "signing consumes the same reviewed works snapshot");
    assert.deepEqual(JSON.parse(JSON.stringify(c.owned)), JSON.parse(JSON.stringify(preview.owned)));
    return;
  }
  assert.fail("no seed drew an offer from another team");
});

// ── a hostile offer / tdev that slipped past the importer ───────────────────
// migrateCareer is the identity in this harness, so these exercise the
// CONSUMPTION-SITE defence (the importer's own is in save-migrate.test.mjs).

test("a string offer salary leaves money a finite number after settleRound", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const c = Career.data();
  c.rep = 50; c.deal.years = 1; c.deal.left = 1;
  Career.rollover();
  assert.ok((c.offers || []).length > 0, "seed 7 at rep 50 draws winter offers, so the checks below run");
  c.offers[0].salary = "500"; c.offers[0].years = "2";
  const deal = Career.acceptOffer(0);
  assert.equal(typeof deal.salary, "number", "the signed salary is a number, not the offer's string");
  c.money = 100; c.season.round = 1;
  const mk = (id) => ({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = mk(c.team);
  Career.settleRound([mk("apex"), player, mk("apex")], player);
  assert.ok(Number.isFinite(c.money) && c.money < 100000,
    `money stayed a sum (${c.money}), not a concatenation like "100500"`);
  c.deal.salary = "x";
  c.season.round = 2;
  Career.settleRound([mk("apex"), player, mk("apex")], player);
  assert.ok(Number.isFinite(c.money), "an unparseable stored salary pays nothing instead of NaN");
});

test("paceMult is clamped to [0.9, 1.1] whatever the stored tdev says", () => {
  const Career = loadDriver();
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const c = Career.data();
  c.tdev = { a: 1e308, b: -1e308, c: NaN, d: "abc", e: Infinity };
  assert.equal(Career.paceMult("a"), 1.1);
  assert.equal(Career.paceMult("b"), 0.9);
  assert.equal(Career.paceMult("c"), 1);
  assert.equal(Career.paceMult("d"), 1);
  assert.equal(Career.paceMult("e"), 1, "a non-finite entry is no entry");
  assert.equal(Career.paceMult("missing"), 1);
});

// #7366 (#7310 R2): the hub reads objective() (directly and through state()) on
// every render; a stale brief used to be regenerated AND saved, so a read wrote.
test("objective() derives a stale brief without writing the save", () => {
  let writes = 0;
  const Career = load(8, false, (key) => { if (key.startsWith("career.")) writes++; });
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 }); Career.engage(true);
  const c = Career.data();
  c.season.round = 2; c.obj = { round: 0, type: "finish", value: 10 };
  writes = 0;
  const o = Career.objective();
  assert.equal(o.round, 2, "the brief is the current round's");
  assert.deepEqual(Career.objective(), o, "the draw is pure, so a re-read agrees");
  assert.equal(writes, 0, "a read never persists");
  assert.equal(c.obj.round, 0, "and leaves the stored brief alone");
});

test("settlement persists once and saveStatus only reads the last result", () => {
  let writes = 0;
  const Career = load(undefined, false, (key) => { if (key.startsWith("career.")) writes++; });
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 }); Career.engage(true);
  Career.data().season.round = 1;
  writes = 0;
  const player = { team: { id: "custom" }, cuts: 0, penalty: 0, gridPos: 1 };
  const mate = { team: { id: "custom" }, cuts: 0, penalty: 0, gridPos: 2 };
  const result = Career.settleRound([player, mate], player);
  assert.equal(writes, 1);
  assert.deepEqual(Career.saveStatus(), result.save);
  Career.saveStatus(); Career.saveStatus();
  assert.equal(writes, 1);
});

test("stakeShort() is the funds gate chooseStake(true) applies (#5073)", () => {
  const Career = hub(); const p = Career.planning();
  assert.equal(p.stakeShort(), false);
  Career.data().money = 49;
  assert.equal(p.stakeShort(), true);
  assert.equal(p.chooseStake(true), false); assert.equal(p.stake(Career.round()), 0);
  assert.equal(p.chooseStake(false), true);
  Career.data().money = 50;
  assert.equal(p.stakeShort(), false); assert.equal(p.chooseStake(true), true);
});

test("Committed brief escrows only 50 credits once, locks at weekend start, settles once", () => {
  const Career = hub(); const p = Career.planning();
  assert.equal(p.chooseStake(true), true);
  const before = Career.data().money;
  Career.markWeekendStarted(); Career.markWeekendStarted();
  assert.equal(Career.data().money, before - 50);
  assert.equal(p.chooseStake(false), false);
  const player = { team: { id: "haas" }, seat: 1, retired: true, cuts: 1, penalty: 5, gridPos: 20 };
  Career.data().season.round = 1;
  const settled = Career.settleRound([player], player);
  assert.equal(settled.stake, 50);
  assert.equal(Career.data().briefStake.escrow, 50);
  const after = Career.data().money;
  assert.equal(Career.settleRound([player], player), null);
  assert.equal(Career.data().money, after);
});

// #7366 (#7310 R3): under freeMoney escrow takes nothing, so a met brief paid
// stake * 2 and netted +100. The stake win must be +50 over the no-stake payout
// in both modes: the paid stake comes back, an untaken one does not.
test("a met committed brief wins the same +50 stake whether or not freeMoney paid it", () => {
  const run = (free, committed) => {
    const Career = hub(); const p = Career.planning();
    Career.freeMoney(free);
    assert.equal(p.chooseStake(committed), true);
    const before = Career.data().money;
    Career.markWeekendStarted();
    assert.equal(Career.data().money, before - (committed && !free ? 50 : 0), "escrow takes the stake only when paying");
    const player = { team: { id: "haas" }, seat: 1, cuts: 0, penalty: 0, gridPos: 1 };
    Career.data().season.round = 1;
    const settled = Career.settleRound([player], player);
    assert.equal(settled.obj.done, true, "a lone clean P1 from pole meets every brief type");
    assert.equal(settled.stake, committed ? 50 : 0);
    return Career.data().money - before;
  };
  for (const free of [false, true]) {
    assert.equal(run(free, true) - run(free, false), 50, `freeMoney=${free}: the stake nets +50`);
  }
});

test("sponsor offers stay deterministic, quote their own window and lock after first weekend", () => {
  const Career = load(8); Career.start({ flavour: "myteam", seed: 7 }); Career.engage(true);
  const p = Career.planning(); const before = JSON.stringify(p.sponsorOffers());
  assert.equal(JSON.stringify(p.sponsorOffers()), before);
  // Each card runs min(slot, its own window) (#11603 H4), so the pair need not share one.
  const offers = p.sponsorOffers();
  for (const o of offers) assert.ok(o.window <= Career.SPONSOR_KINDS.find((k) => k.type === o.type).window);
  assert.equal(p.chooseSponsor(1), true);
  assert.equal(Career.sponsor().type, offers[1].type);
  assert.equal(Career.sponsor().pay, offers[1].pay);
  assert.equal(Career.sponsor().need, offers[1].value);
  Career.markWeekendStarted(); assert.equal(p.chooseSponsor(0), false);
});

test("clean sponsor reports mathematically lost without inventing a points maximum", () => {
  let Career;
  for (let seed = 1; seed < 100; seed++) {
    const candidate = load(8); candidate.start({ flavour: "myteam", seed }); candidate.engage(true);
    if (candidate.sponsor().type === "clean") { Career = candidate; break; }
  }
  assert.ok(Career);
  Career.data().results.push({ r: 0, pts: 0, clean: false }); Career.data().season.round = 1;
  assert.equal(Career.sponsor().possible, false);
  assert.equal(Career.sponsor().roundsLeft + 1, 3);
});

test("factory savings uses rounded quotes, owned-all zero and cash forecast owner wages", () => {
  const source = readFileSync(join(ROOT, "js/career/career-planning.js"), "utf8");
  const ctx = vm.createContext({ Parts: { CATALOG: [{ options: [{ id: "one", cost: 7 }, { id: "two", cost: 11 }] }] }, Teams: { LIST: [] } });
  vm.runInContext(source, ctx);
  const Planning = vm.runInContext("CareerPlanning", ctx);
  const data = { year: 2026, team: "custom", flavour: "myteam", money: 100, owned: [], roster: [{ salary: 95 }] };
  const api = { facility: () => 1, facilityCost: () => 4800, researchCost: (o, l) => Math.round(o.cost * 3 * (1 - l * .05)), isOwned: (id) => data.owned.includes(id), freeMoney: () => false, prizeFor: () => 900 };
  const p = Planning.create({ data: () => data, api: () => api });
  assert.equal(p.factory().savings, (Math.round(21 * .95) - Math.round(21 * .9)) + (Math.round(33 * .95) - Math.round(33 * .9)));
  assert.equal(p.cash(50).afterPurchase, 50); assert.equal(p.cash(50).wages, 95); assert.equal(p.cash(50).low, 0);
  data.owned = ["one", "two"]; assert.equal(p.factory().savings, 0);
  data.flavour = "driver"; assert.equal(p.cash(50).wages, 0);
});

test("an alternate sponsor never pays above its catalog figure (points 5 rounds -> finishes 4 rounds); a cut final window stays pro rata", () => {
  // #6605 row 12 ("Cap at catalog"): the slot window came from the ORIGINAL kind (5), the alternate's
  // catalog window is 4, so 450 * 5/4 paid 563. The ratio is capped at 1 in model and UI alike.
  let seen = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const Career = load(24);
    Career.start({ flavour: "myteam", teamId: "custom", seed }); Career.engage(true);
    const kinds = Career.SPONSOR_KINDS, p = Career.planning();
    const offers = p.sponsorOffers();
    for (const o of offers) {
      const cat = kinds.find((k) => k.type === o.type);
      assert.ok(o.pay <= cat.pay, `seed ${seed}: offer ${o.type} pays ${o.pay} > catalog ${cat.pay}`);
    }
    assert.equal(p.chooseSponsor(1), true);
    const sp = Career.sponsor();
    assert.equal(sp.pay, offers[1].pay, "model and UI agree");
    if (offers[0].type === "points" && offers[1].type === "finishes") { seen++; assert.ok(sp.pay <= 450); }
  }
  assert.ok(seen > 0, "the points -> finishes case was exercised");
  // A cut final window still pays below catalog, pro rata.
  const Career = load(22);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 1 }); Career.engage(true);
  for (let r = 0; r < 22; r++) {
    const sp = Career.sponsorAt(r), cat = Career.SPONSOR_KINDS.find((k) => k.type === sp.type);
    assert.ok(sp.pay <= cat.pay);
    if (sp.window < cat.window) assert.equal(sp.pay, Math.round(cat.pay * sp.window / cat.window));
  }
});

test("an alternate sponsor's ASK scales to its own catalog window (double 6 rounds -> clean asks at most 4)", () => {
  // #6605 row 12 follow-up: the clean alternate asked the slot's 6 rounds against a catalog of 4.
  let seen = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const Career = load(24);
    Career.start({ flavour: "myteam", teamId: "custom", seed }); Career.engage(true);
    const p = Career.planning(), offers = p.sponsorOffers();
    for (const o of offers) {
      const cat = Career.SPONSOR_KINDS.find((k) => k.type === o.type);
      if (o.type === "clean") assert.ok(o.value <= cat.window, `seed ${seed}: clean offer asks ${o.value} > catalog ${cat.window}`);
    }
    assert.equal(p.chooseSponsor(1), true);
    const sp = Career.sponsor();
    if (offers[0].type === "double" && offers[1].type === "clean") {
      seen++;
      assert.ok(sp.need <= 4, `model asks ${sp.need}`);
      assert.equal(sp.need, offers[1].value, "model and UI agree");
      assert.equal(sp.label, offers[1].label);
    }
  }
  assert.ok(seen > 0, "the double -> clean case was exercised");
});

// #7932 m8: pin today's outputs before the predicates share one definition.
// classified: null+retired falls through to !retired; an explicit false does
// not score; a classified retirement does. The race brief and the season goal
// do not share a null rule (matePos null vs 0) — both columns are recorded.
test("classified pin: null+retired / false / true+retired agree on Career.scored and SeasonCal.award", () => {
  const { Career, SeasonCal } = load(4, true);
  SeasonCal.engage("career");
  const rows = [
    ["null+retired", { classified: null, retired: true }, false, 0],
    ["false", { classified: false, retired: false }, false, 0],
    ["true+retired", { classified: true, retired: true }, true, 25],
  ];
  for (const [name, fields, scored, pts] of rows) {
    const car = { driverId: "d0", code: "D0", team: { id: "t0" }, ...fields };
    assert.equal(Career.scored(car), scored, name);
    const season = { round: 0, pts: {}, teamPts: {}, driverCodes: {}, finishes: {}, roundPts: {} };
    assert.equal(SeasonCal.award(season, [car]), "race", name);
    assert.equal(season.pts.d0 || 0, pts, name + " points");
    assert.equal(season.finishes.d0 ? season.finishes.d0[0] : 0, scored ? 1 : 0, name + " countback");
  }
});

test("clean pin: one case per flag, on the brief and on the stored clean fact", () => {
  const Career = load();
  Career.start({ flavour: "driver", teamId: "haas", seat: 0, seed: 1 });
  Career.engage(true);
  const career = Career.data();
  const rows = [
    ["retired", { retired: true }, false],
    ["dsq", { dsq: true }, false],
    ["cuts", { cuts: 1 }, false],
    ["penalty", { penalty: 5 }, false],
    ["clear", {}, true],
  ];
  rows.forEach(([name, extra, want], i) => {
    const player = { team: { id: "haas" }, retired: false, dsq: false, cuts: 0, penalty: 0, gridPos: 1, ...extra };
    assert.equal(Career.objectiveMet({ type: "clean", value: 0 }, { player }), want, "brief " + name);
    career.season.round = i + 1;
    const res = Career.settleRound([player], player);
    assert.ok(res, "settled " + name);
    assert.equal(career.results.at(-1).clean, want, "stored " + name);
  });
});

test("mate pin: goal met and the race brief, absent / matePos null / ahead / behind / tie", () => {
  const Career = load();
  const goal = Career.GOAL_KINDS.beatMate.met;
  const brief = (mate, matePos) => Career.objectiveMet(
    { type: "beatMate", value: 0 },
    { pos: 5, pts: 0, player: {}, mate, matePos },
  );
  // goal column is GOAL_KINDS.beatMate.met; brief column is objectiveMet "beatMate".
  // matePos null is met for the season goal and missed for a present race mate.
  // matePos 0 is missed for both (it is not == null, and 5 < 0 is false).
  const rows = [
    ["absent", { pos: 5 }, null, 0, true, true],
    ["matePos null", { pos: 5, matePos: null }, { id: "m" }, null, true, false],
    ["ahead", { pos: 5, matePos: 8 }, { id: "m" }, 8, true, true],
    ["behind", { pos: 5, matePos: 3 }, { id: "m" }, 3, false, false],
    ["tie", { pos: 5, matePos: 5 }, { id: "m" }, 5, false, false],
    ["matePos 0", { pos: 5, matePos: 0 }, { id: "m" }, 0, false, false],
  ];
  for (const [name, season, mate, matePos, wantGoal, wantBrief] of rows) {
    assert.equal(goal(0, season), wantGoal, "goal " + name);
    assert.equal(brief(mate, matePos), wantBrief, "brief " + name);
  }
});

// #9049 B1: __apex.careerRollover reaches rollover() unguarded; a season still
// in progress is never archived (no history row, no year bump).
test("#9049 B1 rollover refuses a season still in progress", () => {
  const Career = load(24);
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 3;
  const year = career.year, archived = career.history.length;
  assert.equal(Career.rollover(), null);
  assert.equal(career.year, year);
  assert.equal(career.history.length, archived);
  assert.equal(Career.conflicted(), false, "a refused partial season is not a conflict");
});

// #11564 S4.4-1: rollover drew the offers before career.year++, so a contract for next season was keyed (its
// goal type and the offer dice) to the season just finished.
test("a season rolled with an expired deal draws its offers for the NEW year", () => {
  let checked = 0, apart = 0;
  for (const seed of [1, 7, 13, 21, 34, 55, 89]) {
    const Career = loadDriver();
    Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed });
    Career.engage(true);
    const c = Career.data();
    const old = c.year;
    c.rep = 50; c.deal.years = 1; c.deal.left = 1;   // the deal expires this winter
    Career.rollover();
    assert.equal(c.year, old + 1);
    const offers = c.offers || [];
    if (!offers.length) continue;
    checked++;
    if (Career.goalTypeFor(old) !== Career.goalTypeFor(c.year)) apart++;
    for (const o of offers) assert.equal(o.goal.type, Career.goalTypeFor(c.year), `seed ${seed}: ${o.teamId}'s goal is ${c.year}'s`);
  }
  assert.ok(checked >= 5, `only ${checked} seeds drew offers`);
  assert.ok(apart >= 1, "no seed had a goal type that differs between the two years: the check proved nothing");
});

// #12245 (#7148 decision A): in a SHORTENED race prize money follows points. settleRound takes the table
// SeasonCal.payTable paid; the player's and the MY TEAM mate's prize scale by that table's share of the full
// Teams.POINTS total. Before, a classified car in a race capped under 2 laps scored 0 points yet banked the full prize.
function settleTable(table, flavour = "myteam") {
  const Career = load();
  const teamId = flavour === "myteam" ? "custom" : "haas";
  Career.start(flavour === "myteam" ? { flavour, teamId, seed: 7 } : { flavour, teamId, seat: 1, seed: 7 });
  Career.engage(true);
  Career.data().season.round = 1;
  const mk = (id) => ({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = mk(teamId);
  const order = [mk("haas"), mk("haas"), player, mk("haas"), mk("custom")];
  for (let i = 0; i < 15; i++) order.push(mk("haas"));
  return { Career, res: table === undefined ? Career.settleRound(order, player) : Career.settleRound(order, player, table) };
}
const FULL_PTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

test("#12245: the full points table pays prizeFor(pos) unchanged, player and MY TEAM mate", () => {
  for (const table of [undefined, FULL_PTS.slice()]) {
    const { Career, res } = settleTable(table);
    assert.equal(res.pts, 15);
    assert.equal(res.prize, Career.prizeFor(3));
    assert.equal(res.matePos, 5);
    assert.equal(res.matePrize, Career.prizeFor(5));
  }
});

test("#12245: an empty table (a race under 2 laps) pays no prize, player and MY TEAM mate", () => {
  const { res } = settleTable([]);
  assert.equal(res.pts, 0);
  assert.equal(res.prize, 0, "no points, no prize");
  assert.equal(res.matePrize, 0, "nor for the second car");
});

test("#12245: a half-points table pays half the prize, player and MY TEAM mate", () => {
  const { Career, res } = settleTable(FULL_PTS.map((p) => p / 2));
  assert.equal(res.pts, 7.5);
  assert.equal(res.prize, Math.round(Career.prizeFor(3) / 2));
  assert.equal(res.matePrize, Math.round(Career.prizeFor(5) / 2));
});

test("#12245: a DRIVER career's prize scales the same way", () => {
  assert.equal(settleTable([], "driver").res.prize, 0);
  const { Career, res } = settleTable(FULL_PTS.map((p) => p / 2), "driver");
  assert.equal(res.prize, Math.round(Career.prizeFor(3) / 2));
});

test("#12245: the real SeasonCal.payTable columns pay a prize that grows with the laps run", () => {
  const { SeasonCal } = load(4, true);
  let last = -1;
  for (const laps of [1, 2, 4, 7, 10, 12]) {
    const { Career, res } = settleTable(SeasonCal.payTable(FULL_PTS, "race", { laps, of: 12 }));
    if (laps < 2) assert.equal(res.prize, 0, "under 2 laps: nothing");
    else if (laps >= 9) assert.equal(res.prize, Career.prizeFor(3), `${laps}/12 laps: full`);
    else {   // the FIA short-race columns sum 16 / 52 / 79 of the full 101 points
      const sum = { 2: 16, 4: 52, 7: 79 }[laps];
      assert.equal(res.prize, Math.round(Career.prizeFor(3) * sum / 101), `${laps}/12 laps: the column's share`);
    }
    assert.ok(res.prize >= last, "the prize never falls as more of the race is run");
    last = res.prize;
  }
});

test("#12439: sponsorAt/sponsorSlot return promptly off the calendar (Infinity, NaN, -1, 1e9, 1.5)", () => {
  const Career = load(22);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
  Career.engage(true);
  const t0 = Date.now();
  for (const r of [Infinity, -Infinity, NaN, -1, 1e9, 1.5, 22]) {
    assert.equal(Career.sponsorAt(r), null, `sponsorAt(${r}) has no slot`);
    assert.equal(Career.sponsorSlot(r).kind, null, `sponsorSlot(${r}) has no kind`);
  }
  assert.ok(Date.now() - t0 < 1000, "no loop runs to the bad round");
  for (const r of [0, 21]) assert.ok(Career.sponsorAt(r), `round ${r} still has its slot`);
});

// #14174 m3: rollover deleted qualiOrder/qualiTrack/qualiMode but left qualiSeat behind.
test("#14174 rollover leaves no quali* key on the new season", () => {
  for (const withSeasonCal of [true, false]) {
    const loaded = load(4, withSeasonCal);
    const Career = withSeasonCal ? loaded.Career : loaded;
    Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed: 7 });
    Career.engage(true);
    const career = Career.data();
    Object.assign(career.season, { qualiOrder: [{ id: "haas:1", t: 80, human: true }], qualiTrack: "monza",
      qualiMode: "career:driver:0", qualiSeat: "haas:1@haas" });
    career.season.round = Career.roundsTotal();
    const year = career.year;
    assert.ok(Career.rollover(), "the winter rolls");
    assert.equal(career.year, year + 1);
    assert.deepEqual(Object.keys(career.season).filter((k) => k.startsWith("quali")), [],
      `withSeasonCal=${withSeasonCal}`);
  }
});

// #14940: the results sheet prints these fields, so they must sum to the balance change.
const settleRows = (s) => s.prize + s.matePrize + s.salary + s.bonus + (s.obj.done ? s._objBonus : 0) + s.stakeNet + s.sponsorPay - s.wagesPaid;
test("a committed brief's stake is a settlement row: the rows sum to the weekend's balance change (#14940)", () => {
  const run = (met) => {
    const Career = hub(); const p = Career.planning();
    assert.equal(p.chooseStake(true), true);
    const before = Career.data().money;
    Career.markWeekendStarted();
    const player = met ? { team: { id: "haas" }, seat: 1, cuts: 0, penalty: 0, gridPos: 1 }
      : { team: { id: "haas" }, seat: 1, retired: true, cuts: 1, penalty: 5, gridPos: 20 };
    Career.data().season.round = 1;
    const s = Career.settleRound([player], player);
    s._objBonus = Career.OBJ_BONUS;
    assert.equal(s.obj.done, met);
    assert.equal(s.stakeNet, met ? 50 : -50, "won: +stake; lost: what escrow took");
    assert.equal(Career.data().money - before, settleRows(s), `met=${met}: the rows are the whole balance change`);
  };
  run(true); run(false);
});

test("a missed stake that freeMoney never took is not a loss row (#14940)", () => {
  const Career = hub(); const p = Career.planning();
  Career.freeMoney(true);
  assert.equal(p.chooseStake(true), true);
  Career.markWeekendStarted();
  const player = { team: { id: "haas" }, seat: 1, retired: true, cuts: 1, penalty: 5, gridPos: 20 };
  Career.data().season.round = 1;
  const s = Career.settleRound([player], player);
  assert.equal(s.obj.done, false);
  assert.equal(s.stakeNet, 0);
});

test("sponsor pay lands before the zero floor and wagesPaid is what the floor let wages take (#14940)", () => {
  const setup = (salary, money) => {
    const Career = load(24);
    Career.start({ flavour: "myteam", teamId: "custom", seed: 7 });
    Career.engage(true);
    const career = Career.data(), sp = Career.sponsorAt(0);
    for (let r = sp.start; r < sp.end; r++) career.results.push({ r, pts: 1000, double: true, clean: true, dnf: false });
    career.season.round = sp.end + 1;
    if (salary != null) career.roster = [{ code: "X", salary }];
    if (money != null) career.money = money;
    const player = { team: { id: "custom" }, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
    const order = [player, { ...player }, { team: { id: "haas" }, retired: false }];
    const before = career.money;
    const s = Career.settleRound(order, player);
    s._objBonus = Career.OBJ_BONUS;
    return { s, sp, before, after: career.money };
  };
  const probe = setup(0, 10);
  assert.ok(probe.sp.pay > 23, "the window pays more than the shortfall below");
  const other = probe.after - probe.before - probe.s.sponsorPay;   // prize, brief: everything but sponsor and wages
  // Wages 23 over everything but the sponsor: the old floor zeroed the balance first, then paid the sponsor on top.
  const wages = 10 + other + 23;
  const t = setup(wages, 10);
  assert.equal(t.s.sponsorPay, t.sp.pay);
  assert.equal(t.after, t.sp.pay - 23, "the sponsor's pay covers the wage shortfall");
  assert.equal(t.s.wagesPaid, wages, "wages were paid in full");
  assert.equal(t.after - t.before, settleRows(t.s));
  // Wages nothing can cover: the floor holds, and the row is what was actually taken.
  const broke = setup(1_000_000, 10);
  assert.equal(broke.after, 0);
  assert.equal(broke.s.wages, 1_000_000, "the bill itself is unchanged");
  assert.equal(broke.s.wagesPaid, 10 + other + broke.s.sponsorPay, "taken: the opening balance and the round's income");
  assert.equal(broke.after - broke.before, settleRows(broke.s));
});
