/* career-planning.test.mjs — pure hub projections: next-round cash ceiling and
 * factory savings that exclude the next era's ban list (open-era legality is
 * null, so Parts.isOptionAvailable alone cannot drop future inventory).
 *
 * Run: node --test tests/unit/career-planning.test.mjs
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
import { ROOT, read } from "../helpers/root.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { loadCareerUi, rowValue, hubCareer, hubState } from "../helpers/career-ui-vm.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";

function bootPlanning({ flavour = "myteam", money = 1000, facility = 0, owned = [], seasonsElapsed = 0, seasonsLeft = 5, teamId = "haas" } = {}) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, Map, Set, String, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of [
    "js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
    "js/car/parts.js", "js/career/regulations.js",
  ]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  seedSaveMigrate(ctx);
  for (const f of ["js/career/career-planning.js"]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  const career = {
    flavour, money, facility, owned, fitted: {}, year: 2026, team: teamId,
    season: { round: 0 }, roster: [],
  };
  const PRIZE = [900, 700, 560, 460, 380, 320, 270, 230, 200, 170];
  const api = {
    facility: () => career.facility,
    facilityCost: () => 3000,
    researchCost: (opt) => opt.cost,   // the real price is pinned by #14393 below
    freeMoney: () => false,
    prizeFor: (pos) => (pos < 1 ? 0 : pos <= PRIZE.length ? PRIZE[pos - 1] : 80),
    seasonsElapsed: () => seasonsElapsed,
    seasonsLeft: () => seasonsLeft,
    blocked: () => false,
    objectiveLocked: () => false,
    seasonDone: () => false,
    saveStatus: () => ({ ok: true }),
    sponsor: () => null,
    sponsorAt: () => null,
    SPONSOR_KINDS: [],
    rnd: () => 0,
    sponsorLabel: () => "",
  };
  const CareerPlanning = vm.runInContext("CareerPlanning", ctx);
  const planning = CareerPlanning.create({
    data: () => career,
    api: () => api,
    raw: () => JSON.stringify(career),
    blocked: () => false,
    protection: () => null,
    revision: () => 1,
    armed: () => 1,
    save: () => {},
    adopt: () => false,
  });
  return {
    ctx,
    planning,
    career,
    Parts: vm.runInContext("Parts", ctx),
    Regulations: vm.runInContext("Regulations", ctx),
    Teams: vm.runInContext("Teams", ctx),
    CareerPlanning: vm.runInContext("CareerPlanning", ctx),
    prizeFor: api.prizeFor,
  };
}

function factoryNote(env) {
  env.Parts.setLegality(null, "open");
  env.ctx.Career = { planning: () => env.planning, conflicted: () => false, sponsor: () => null, facilityCost: () => 3000 };
  env.ctx.I18n = { n: String };
  env.ctx.Dom = { paintPressed() {} };
  vm.runInContext(read("js/career/career-planning-ui.js"), env.ctx, { filename: absSrc("js/career/career-planning-ui.js") });
  const el = (tag, cls, text) => ({ tag, text, children: [], appendChild(x) { this.children.push(x); return x; } });
  const factory = el("div");
  vm.runInContext("CareerPlanningUI", env.ctx).append({ left: el("div"), factory, el, row: () => el("div"), rebuild() {} });
  const quote = env.planning.factory();
  return { text: factory.children[0].text, quote, exclude: env.planning.excludesFutureInventory() };
}

test("MY TEAM cash().high is P1+P2, not prizeFor(1)*2", () => {
  const { planning, prizeFor } = bootPlanning({ flavour: "myteam", money: 1000 });
  const cash = planning.cash(0);
  assert.equal(cash.high, 1000 + prizeFor(1) + prizeFor(2),
    "two cars cannot both finish P1; ceiling is 900+700");
  assert.notEqual(cash.high, 1000 + prizeFor(1) * 2);
});

test("driver cash().high stays a single prizeFor(1)", () => {
  const { planning, prizeFor } = bootPlanning({ flavour: "driver", money: 500 });
  assert.equal(planning.cash(0).high, 500 + prizeFor(1));
});

test("factory() skips the next era's banned ids while the open era is live", () => {
  const { planning, Parts, Regulations, Teams, career, CareerPlanning } = bootPlanning({
    flavour: "driver", seasonsElapsed: 0, teamId: "haas",
  });
  Parts.setLegality(null, "open");
  const team = Teams.LIST.find((t) => t.id === career.team);
  const next = Regulations.eraFor(0 + Regulations.seasonsLeft(0));
  assert.equal(next.id, "powertrain");
  const banned = Regulations.bannedIds(next.id);
  assert.ok(banned.size > 0);

  let naive = 0, expected = 0;
  for (const cat of Parts.CATALOG) for (const opt of cat.options) {
    if (!opt.cost || (career.owned || []).includes(opt.id)) continue;
    if (Parts.isOptionAvailable && !Parts.isOptionAvailable(opt, team)) continue;
    naive++;
    if (!banned.has(Regulations.banKey(cat.id, opt.id))) expected++;
  }
  assert.ok(naive > expected, "open-era naive count still includes next-era bans");

  const quote = planning.factory();
  assert.equal(quote.count, expected, "factory count excludes next-era bans");
  assert.equal(CareerPlanning.STAKE, 50);
  assert.ok(quote.count < naive);
});

test("#14948: a capped last season hides the unreachable era and counts every legal unowned part", () => {
  const live = bootPlanning({ flavour: "driver", seasonsElapsed: 0, seasonsLeft: 5, teamId: "haas" });
  live.Parts.setLegality(null, "open");
  assert.ok(live.planning.transition(), "an open capped career still previews the next era");

  const last = bootPlanning({ flavour: "driver", seasonsElapsed: 4, seasonsLeft: 1, teamId: "haas" });
  last.Parts.setLegality(null, "open");
  assert.equal(last.planning.transition(), null, "seasonsLeft 1 on a capped career has no next era");
  const team = last.Teams.LIST.find((t) => t.id === last.career.team);
  let naive = 0;
  for (const cat of last.Parts.CATALOG) for (const opt of cat.options) {
    if (!opt.cost || (last.career.owned || []).includes(opt.id)) continue;
    if (last.Parts.isOptionAvailable && !last.Parts.isOptionAvailable(opt, team)) continue;
    naive++;
  }
  assert.equal(last.planning.factory().count, naive, "factory counts every legal unowned part");

  const spared = bootPlanning({ flavour: "driver", seasonsElapsed: 4, seasonsLeft: 5, teamId: "haas" });
  spared.Parts.setLegality(null, "open");
  assert.ok(spared.planning.transition(), "capExempt seasonsLeft stays at the career length");
  const sparedTeam = spared.Teams.LIST.find((t) => t.id === spared.career.team);
  const sparedNext = spared.Regulations.eraFor(4 + spared.Regulations.seasonsLeft(4));
  const sparedBanned = spared.Regulations.bannedIds(sparedNext.id);
  let sparedNaive = 0, sparedExpected = 0;
  for (const cat of spared.Parts.CATALOG) for (const opt of cat.options) {
    if (!opt.cost || (spared.career.owned || []).includes(opt.id)) continue;
    if (spared.Parts.isOptionAvailable && !spared.Parts.isOptionAvailable(opt, sparedTeam)) continue;
    sparedNaive++;
    if (!sparedBanned.has(spared.Regulations.banKey(cat.id, opt.id))) sparedExpected++;
  }
  assert.ok(sparedNaive > sparedExpected, "capExempt naive count still includes next-era bans");
  assert.equal(spared.planning.factory().count, sparedExpected, "capExempt factory still excludes next-era bans");
});

test("#14948: a capped last season drops the future-inventory factory note", () => {
  const last = factoryNote(bootPlanning({ flavour: "driver", seasonsElapsed: 4, seasonsLeft: 1, teamId: "haas" }));
  assert.equal(last.exclude, false);
  assert.ok(last.quote.count > 0, "the last season still quotes unowned parts");
  assert.equal(last.text, `${last.quote.savings} cr estimated savings across ${last.quote.count} legal unowned catalog parts.`);
});

test("#14948: every other factory note, including capExempt, keeps the future-inventory sentence", () => {
  const open = factoryNote(bootPlanning({ flavour: "driver", seasonsElapsed: 0, seasonsLeft: 5, teamId: "haas" }));
  assert.equal(open.exclude, true);
  assert.ok(open.quote.count > 0);
  assert.equal(open.text, `${open.quote.savings} cr estimated savings across ${open.quote.count} legal unowned catalog parts. Future regulation inventory excluded.`);

  const spared = factoryNote(bootPlanning({ flavour: "driver", seasonsElapsed: 4, seasonsLeft: 5, teamId: "haas" }));
  assert.equal(spared.exclude, true);
  assert.ok(spared.quote.count > 0);
  assert.equal(spared.text, `${spared.quote.savings} cr estimated savings across ${spared.quote.count} legal unowned catalog parts. Future regulation inventory excluded.`);
});

test("#10290 C7: a string or junk proposedWages gives a finite cash projection", () => {
  const { planning } = bootPlanning({ flavour: "myteam", money: 1000 });
  for (const w of ["abc", "250", {}, NaN]) {
    const cash = planning.cash(0, w);
    for (const [k, v] of Object.entries(cash)) if (typeof v === "number") assert.ok(Number.isFinite(v), `${k} for ${String(w)}`);
  }
  assert.deepEqual(planning.cash(0, "250"), planning.cash(0, 250), "a numeric string is its number");
  assert.deepEqual(planning.cash(0, "abc"), planning.cash(0, 0), "junk is no wages");
});

// The REAL Career + planning pair (the hub stub above has no sponsor model).
function loadCareerCtx(seasonLen) {
  const stored = new Map();
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: { get: (k, d) => (stored.has(k) ? stored.get(k) : d), set: (k, v) => { stored.set(k, v); return true; } },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      isReal: (t) => !!t && !t.custom && !t.legends,
      LIST: [
        { id: "custom", tier: 2, custom: true, color: 0xff2222, drivers: [{ name: "You", code: "YOU", num: 99 }] },
        { id: "haas", tier: 4, color: 0xffffff,
          drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] },
      ],
    },
    Parts: { getFactorySetup: () => ({}), setLegality() {} },
    Tracks: { LIST: [], SEASON: new Array(seasonLen).fill({}) },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  for (const f of ["js/core/mat4.js", "js/data/driver-ratings.js", "js/career/career-planning.js",
    "js/career/career-market.js", "js/career/career.js", "js/career/career-objectives.js"]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  return ctx;
}
function loadCareer(seasonLen) {
  return vm.runInContext("Career", loadCareerCtx(seasonLen));
}
// The same pair with the hub's planning cards on top.
function loadCareerUI(seasonLen, seed) {
  const ctx = loadCareerCtx(seasonLen);
  Object.assign(ctx, { Dom: { paintPressed() {} }, I18n: { n: String } });
  loadJs(ctx, "js/career/career-planning-ui.js");
  const Career = vm.runInContext("Career", ctx);
  Career.start({ flavour: "myteam", teamId: "custom", seed }); Career.engage(true);
  return { ctx, Career };
}

test("#11603 H4: every sponsor card quotes the window, pay and ask that choosing it gives, under pick 0 and pick 1", () => {
  const pick = (o) => ({ type: o.type, window: o.window, pay: o.pay, value: o.value, label: o.label });
  const kinds = new Set();
  let differ = 0, cut = 0;
  // 24 rounds: whole slots; 3 and 9: the finale cuts a slot below a kind's window.
  for (const seasonLen of [24, 9, 3]) {
    for (let seed = 1; seed <= 30; seed++) {
      const Career = loadCareer(seasonLen);
      Career.start({ flavour: "myteam", teamId: "custom", seed }); Career.engage(true);
      const p = Career.planning();
      for (let r = 0; r < seasonLen; r++) {
        if (Career.sponsorSlot(r).start !== r) continue;
        Career.data().season.round = r;
        for (const current of [0, 1]) {
          assert.equal(p.chooseSponsor(current), true, `len ${seasonLen} seed ${seed} r${r}: pick ${current}`);
          const offers = p.sponsorOffers();
          assert.equal(offers.length, 2);
          if (offers[0].window !== offers[1].window) differ++;
          for (const o of offers) {
            kinds.add(o.type);
            assert.equal(p.chooseSponsor(o.i), true);
            const sp = Career.sponsorAt(r);
            assert.deepEqual(pick(o), pick(sp), `len ${seasonLen} seed ${seed} r${r} pick ${current}: card ${o.i} quotes what it gives`);
            const cat = Career.SPONSOR_KINDS.find((k) => k.type === o.type);
            if (o.window < cat.window) cut++;
          }
          assert.equal(p.chooseSponsor(current), true);
          assert.deepEqual(p.sponsorOffers(), offers, "quoting never moves with the probe picks");
        }
      }
    }
  }
  assert.equal(kinds.size, 4, "every sponsor kind was quoted");
  assert.ok(differ > 0, "a pair whose windows differ (e.g. points 5 -> finishes 4) was exercised");
  assert.ok(cut > 0, "a finale-cut card was exercised");
});

// #14393: the hub's savings figure is what the garage would charge less, one facility level up.
test("#14393: factory() savings are pinned at facility 0, 3 and the maximum, and are researchCost's own", () => {
  const ctx = loadCareerCtx(24);
  const parts = [{ id: "a", cost: 10 }, { id: "b", cost: 333 }, { id: "c", cost: 1250 }];
  ctx.Parts.CATALOG = [{ id: "wing", options: [{ id: "stock", cost: 0 }, ...parts, { id: "mine", cost: 500 }] }];
  const Career = vm.runInContext("Career", ctx);
  Career.start({ flavour: "myteam", teamId: "custom", seed: 1 }); Career.engage(true);
  Career.data().owned = ["mine"];
  for (const [level, savings] of [[0, 238], [3, 240], [Career.FACILITY_MAX, 0]]) {
    Career.data().facility = level;
    const quote = Career.planning().factory();
    assert.equal(quote.count, parts.length, `level ${level}: free and owned parts are not quoted`);
    assert.equal(quote.savings, savings, `level ${level}`);
    assert.equal(parts.reduce((n, o) => n + Career.researchCost(o, level) - Career.researchCost(o, level + 1), 0), savings);
    for (const o of parts) assert.equal(Career.researchCost(o), Career.researchCost(o, level), "the default is the live level");
  }
});

// #14110: the open helper names the rounds a shorter pick leaves without a sponsor.
function sponsorHelper(ctx) {
  const el = (tag, cls, text) => ({ tag, text, children: [], appendChild(x) { this.children.push(x); return x; } });
  const left = el("div");
  vm.runInContext("CareerPlanningUI", ctx).append({ left, el, row: () => el("div"), rebuild() {} });
  const card = left.children.find((n) => n.children[0].text === "SPONSOR OPTIONS");
  return card.children.at(-1).text;
}

test("#14110: the sponsor helper names uncovered rounds only when the offers differ in length", () => {
  const SAME = "Choose before the first weekend; both offers use the same window.";
  const seen = new Set();
  // 24 rounds: whole slots; 3, 5 and 9: the finale cuts a slot, to equal or still unequal offers.
  for (const seasonLen of [24, 9, 5, 3]) {
    for (let seed = 1; seed <= 20; seed++) {
      const { ctx, Career } = loadCareerUI(seasonLen, seed);
      const p = Career.planning();
      for (let r = 0; r < seasonLen; r++) {
        if (Career.sponsorSlot(r).start !== r) continue;
        Career.data().season.round = r;
        // Truth from the contracts themselves: 1-based rounds the shorter pick has no sponsor for.
        const covered = [0, 1].map((i) => { assert.equal(p.chooseSponsor(i), true); return Career.sponsorAt(r).end; });
        const gap = [];
        for (let q = Math.min(...covered) + 1; q <= Math.max(...covered); q++) gap.push(q + 1);
        const slotLen = Career.sponsorSlot(r).kind.window, cut = r + slotLen > seasonLen;
        for (const i of [0, 1]) {
          p.chooseSponsor(i);
          const text = sponsorHelper(ctx), at = `len ${seasonLen} seed ${seed} r${r} pick ${i}`;
          if (!gap.length) assert.equal(text, SAME, at);
          else {
            const rounds = gap.length === 1 ? `round ${gap[0]}` : `rounds ${gap[0]}–${gap.at(-1)}`;
            assert.equal(text, `Choose before the first weekend. The ${Math.min(...covered) - r + 1}-round offer leaves ${rounds} without a sponsor.`, at);
            assert.ok(gap.at(-1) <= seasonLen, `${at}: no round past the finale`);
          }
        }
        seen.add(`${gap.length}${cut ? " cut" : ""}`);
      }
    }
  }
  for (const k of ["0", "1", "2", "0 cut", "1 cut"]) assert.ok(seen.has(k), `exercised: gap ${k} (saw ${[...seen]})`);
});

test("#14110: seed 1 names rounds 5–6, and the locked copy is unchanged", () => {
  const { ctx, Career } = loadCareerUI(24, 1);
  assert.equal(sponsorHelper(ctx), "Choose before the first weekend. The 4-round offer leaves rounds 5–6 without a sponsor.");
  Career.data().season.round = 1;
  assert.equal(sponsorHelper(ctx), "Sponsor choice is locked for this window.");
});

test("#14943: winter cash uses the pending renewal ask, and a departed seat adds no wage", () => {
  const renew = bootPlanning({ flavour: "myteam", money: 1000 });
  renew.career.roster = [{ name: "Sam Okonkwo", salary: 33, left: 0, pending: { kind: "renew", ask: 21 } }];
  assert.equal(renew.planning.cash(0).wages, 21, "renewal ask replaces the expired salary");

  const gone = bootPlanning({ flavour: "myteam", money: 1000 });
  gone.career.roster = [{ name: "Sam Okonkwo", salary: 33, left: 0, pending: { kind: "left", ask: 0 } }];
  assert.equal(gone.planning.cash(0).wages, 0, "a departed driver is an empty seat");

  const live = bootPlanning({ flavour: "myteam", money: 1000 });
  live.career.roster = [{ name: "Sam Okonkwo", salary: 33, left: 2, pending: null }];
  assert.equal(live.planning.cash(0).wages, 33, "an in-contract salary is unchanged");
});

function loadRegs() {
  const ctx = vm.createContext({ console, Math, JSON, Object, Array, String, Number, Boolean,
    isFinite, isNaN, Map, Set, WeakMap, Date });
  ctx.globalThis = ctx;
  ensureM4(ctx);
  for (const f of ["js/core/log.js", "js/data/teams.js", "js/car/parts.js", "js/career/regulations.js"]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  return { Regulations: vm.runInContext("Regulations", ctx), Parts: vm.runInContext("Parts", ctx),
    Teams: vm.runInContext("Teams", ctx) };
}

const WINTER_TRACKS = {
  LIST: [{ id: "bahrain", name: "Bahrain" }, { id: "monza", name: "Monza" }],
  SEASON: [{ id: "bahrain", name: "Bahrain" }, { id: "monza", name: "Monza" }],
};

function winterMyTeam(pending) {
  return Object.assign(hubCareer(), {
    year: 2031, flavour: "myteam", team: "custom", seat: 0,
    deal: { team: "custom", left: 3, salary: 0, bonusPt: 0, goal: { value: 8 } },
    winterReport: { eraChanged: true },
    history: [{ year: 2030, pos: 5, cPos: 6 }],
    results: [], offers: [],
    season: { round: 0, pts: {}, driverCodes: {} },
    roster: [{ name: "Sam Okonkwo", code: "OKO", salary: 33, left: 0, pending }],
  });
}

function mountWinterHub(pending, hire) {
  const { Regulations, Parts, Teams } = loadRegs();
  const era = Regulations.eraFor(4);
  const career = winterMyTeam(pending);
  const env = loadCareerUi(
    { career, state: hubState({ round: 0, hire, era, offers: 0 }) },
    { Regulations, Parts, Teams, Tracks: WINTER_TRACKS },
  );
  env.Career.seasonsElapsed = () => 4;
  env.Career.calendar = () => WINTER_TRACKS.SEASON;
  env.Career.trackIndex = () => 0;
  return { ...env, Regulations, era, career };
}

test("#14943: while Regulations.briefing is non-null the hub reopens the winter sheet", () => {
  const hire = { kind: "renew", ask: 21, salary: 33, name: "Sam Okonkwo", code: "OKO" };
  const { ui, $, Regulations, era, career } = mountWinterHub({ kind: "renew", ask: 21 }, hire);
  const brief = Regulations.briefing({
    career, era, seasonsElapsed: 4,
    teams: [{ id: "custom", name: "My Team" }],
  });
  assert.ok(brief, "the winter into a restricted era still has a briefing");
  ui.openHub();
  const door = $("cr-left").querySelector("#cr-winter-sheet");
  assert.equal(typeof door?.onclick, "function", "the hub has a control that reopens the winter sheet");
  door.onclick();
  const heads = [...$("co-body").querySelectorAll(".sel-label")].map((n) => n.textContent);
  assert.equal(heads.some((t) => t.startsWith("REGULATION CHANGE")), true);
});

test("#14943: THE TEAM card uses the pending renewal ask, and a departed driver is an empty seat", () => {
  const renewHire = { kind: "renew", ask: 21, salary: 33, name: "Sam Okonkwo", code: "OKO" };
  const renew = mountWinterHub({ kind: "renew", ask: 21 }, renewHire);
  renew.ui.openHub();
  assert.equal(rowValue(renew.$("cr-left"), "Car 2"), "Sam Okonkwo");
  assert.equal(rowValue(renew.$("cr-left"), "Salary"), "21 cr / round");

  const goneHire = { kind: "left", ask: 0, salary: 33, name: "Sam Okonkwo", code: "OKO" };
  const gone = mountWinterHub({ kind: "left", ask: 0 }, goneHire);
  gone.ui.openHub();
  assert.equal(rowValue(gone.$("cr-left"), "Car 2"), "Empty");
  assert.equal(rowValue(gone.$("cr-left"), "Salary"), null);
});

// #14944: the hub's money cards on the real Career, so the texts are the shipped ones.
function stakeHub() {
  const { ctx, Career } = loadCareerUI(24, 1);
  Career.data().roster = []; Career.data().money = 2000;
  const cards = () => {
    const el = (tag, cls, text) => ({ tag, text, children: [], appendChild(x) { this.children.push(x); return x; } });
    const left = el("div"), objective = el("div"), factory = el("div");
    vm.runInContext("CareerPlanningUI", ctx).append({ left, objective, factory, el, row: () => el("div"), rebuild() {} });
    const hire = el("div");
    ctx.Dom.el = el;
    vm.runInContext("CareerPlanningUI", ctx).cashNote(hire, 0, 0);
    const text = (n) => [n.text, ...n.children.map(text)].join("\n");
    return { left: text(left), objective: text(objective), factory: text(factory), hire: text(hire) };
  };
  return { Career, p: Career.planning(), cards };
}

const pays = (cards) => +/success pays (\d+) cr/.exec(cards().objective)[1];
const staked = (text) => +(/(\d+) cr brief stake/.exec(text) || [0, 0])[1];

test("#14944: a committed brief quotes what escrow took, whatever UNLIMITED says afterwards", () => {
  for (const free of [false, true]) {
    const { Career, p, cards } = stakeHub();
    const paid = Career.OBJ_BONUS + (free ? 50 : 100), other = Career.OBJ_BONUS + (free ? 100 : 50);
    Career.freeMoney(free);
    assert.equal(p.chooseStake(true), true);
    Career.freeMoney(!free);
    assert.equal(pays(cards), other, "before escrow the live switch decides");
    Career.freeMoney(free); Career.markWeekendStarted(); Career.freeMoney(!free);
    assert.equal(pays(cards), paid, `taken with freeMoney=${free}`);
    assert.equal(paid, Career.OBJ_BONUS + 50 + p.refund(Career.round()), "the settlement figure");
  }
});

test("#14944: cash().low drops by a committed stake before the weekend, and only once", () => {
  const { Career, p, cards } = stakeHub();
  const { low, high } = p.cash(0);
  assert.equal(p.chooseStake(true), true);
  assert.equal(p.cash(0).low, low - 50);
  assert.equal(p.cash(0).high, high, "a met brief returns the stake");
  assert.deepEqual([cards().left, cards().hire].map(staked), [50, 50], "the card and the hire quote both name it");
  assert.equal(p.cash(1960).low, 40, "escrow drops a stake the balance no longer covers");
  Career.freeMoney(true); assert.equal(p.cash(0).low, low, "UNLIMITED takes no stake"); Career.freeMoney(false);
  Career.markWeekendStarted();
  assert.equal(Career.data().money, 1950);
  assert.equal(p.cash(0).low, low - 50, "escrowed: already off the balance");
  assert.equal(staked(cards().left), 0);
});

test("#14944: an unaffordable facility prints SHORT, never a negative balance", () => {
  const { Career, cards } = stakeHub();
  const cost = Career.facilityCost();
  Career.data().money = cost - 470;
  const cash = () => cards().factory.trim().split("\n").at(-1);
  assert.equal(cash(), "SHORT 470 cr · 0 cr upcoming wages. Sponsor income is not guaranteed.");
  Career.data().money = cost;
  assert.equal(cash().split(" · ")[0], "0 cr after purchase");
});
