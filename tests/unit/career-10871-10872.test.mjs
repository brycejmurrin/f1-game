/* career-10871-10872.test.mjs — #10871 G060/G061/G063 and #10872 G058.
 *
 * G060: a double-header offer swapped to clean must be judged over the clean
 *       contract's 4 rounds, not the primary slot's 6.
 * G061: a DNF or DSQ (place 0) is not a podium on the career record.
 * G063: Career.grant refuses a non-finite amount instead of storing Infinity.
 * G058: a mid-season seat change keeps each team's finishing record with the
 *       team that scored it. Points, per-round points and driver codes still
 *       follow the player.
 *
 * #10998 G244/G245/G247/G252: see the block at the end of this file.
 *
 * Run: node --test tests/unit/career-10871-10872.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { careerRecord } from "../helpers/real-career.mjs";

function loadCareer(seasonLen) {
  const stored = new Map();
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        set: (k, v) => { stored.set(k, v); return true; },
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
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
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/data/driver-ratings.js"), "utf8"), ctx, { filename: absSrc("js/data/driver-ratings.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-market.js"), "utf8"), ctx, { filename: absSrc("js/career/career-market.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career.js"), "utf8"), ctx, { filename: absSrc("js/career/career.js") });
  return vm.runInContext("Career", ctx);
}

function loadSeason() {
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Set, Map, isNaN, isFinite, parseInt, console,
    GameStore: { store: { get: (k, d) => d, set: () => true, write: () => ({ ok: true, durable: true }) } },
    Tracks: { LIST: [{ id: "monza" }], SEASON: [{ id: "monza" }] },
    Teams: { POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], LIST: [] },
    Career: { scored: (c) => !c.retired },
  });
  seedLog(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/career/season-cal.js"), "utf8"), ctx, { filename: absSrc("js/career/season-cal.js") });
  return vm.runInContext("SeasonCal", ctx);
}

test("#10871 G060: a clean swap is judged over 4 rounds, not the double slot's 6", () => {
  let Career = null;
  let offers = null;
  for (let seed = 1; seed <= 80 && !Career; seed++) {
    const candidate = loadCareer(24);
    candidate.start({ flavour: "myteam", teamId: "custom", seed });
    candidate.engage(true);
    const found = candidate.planning().sponsorOffers();
    if (found[0] && found[0].type === "double" && found[1] && found[1].type === "clean") {
      assert.equal(candidate.planning().chooseSponsor(1), true, "seed " + seed);
      Career = candidate;
      offers = found;
    }
  }
  assert.ok(Career, "a double then clean sponsor pair exists");
  // Four clean races would meet a 4-round contract. A fifth clean race sits in
  // the primary slot's extra rounds; counting it lets two DNFs still pay out.
  Career.data().results = [
    { r: 0, clean: true, dnf: false },
    { r: 1, clean: true, dnf: false },
    { r: 2, clean: true, dnf: false },
    { r: 3, clean: false, dnf: true },
    { r: 4, clean: false, dnf: true },
    { r: 5, clean: true, dnf: false },
  ];
  const sp = Career.sponsorAt(0);
  assert.equal(sp.type, "clean");
  assert.equal(sp.need, 4);
  assert.equal(sp.pay, offers[1].pay);
  assert.equal(sp.label, offers[1].label);
  assert.equal(sp.window, 4, "the window is the clean contract");
  assert.equal(sp.end, sp.start + 3, "settlement waits for the 4th round, not the 6th");
  assert.equal(sp.done, 3, "the clean race in the primary slot's 5th extra round does not count");
  assert.equal(sp.met, false, "two DNFs inside a 4-round clean contract miss it");
  // The round after the clean contract is still inside the double slot. A clean
  // result there must not count, and the hub must not call it "this one".
  const past = sp.start + sp.window;
  Career.data().results[past] = { r: past, clean: true, dnf: false };
  assert.equal(Career.sponsorAt(past).done, sp.done, "a clean result after the contract does not raise done");
  Career.data().season.round = past;
  assert.equal(Career.sponsor(), null, "a round after the contract is not the live one");
  Career.data().season.round = sp.end;
  assert.equal(Career.sponsor().roundsLeft, 0, "only the contract's last round is this one");
});

test("#10871 G063: grant refuses Infinity and leaves the balance finite", () => {
  const Career = loadCareer(4);
  assert.equal(Career.grant(Infinity), null, "no career loaded");
  Career.start({ flavour: "driver", teamId: "haas", seat: 0, seed: 1 });
  Career.engage(true);
  const before = Career.data().money;
  assert.equal(Career.grant(Infinity), null);
  assert.equal(Career.grant(Number.POSITIVE_INFINITY), null);
  assert.equal(Career.data().money, before, "Infinity is not credited");
  assert.equal(Number.isFinite(Career.data().money), true);
  assert.equal(Career.grant(50), before + 50, "a finite grant still credits");
});

test("#10871 G061: a place of 0 is not a podium on the career record", () => {
  const dom = makeDom();
  const career = {
    year: 2026, flavour: "driver", team: "haas", seat: 0,
    history: [],
    tally: { seasons: 0, wins: 0, podiums: 0, titles: 0, cTitles: 0, pts: 0 },
    season: { pts: {} },
    // P1 and P3 are podiums. P4 is not. Place 0 is a DNF or DSQ.
    results: [{ p: 1 }, { p: 0 }, { p: 3 }, { p: 4 }, { p: 0 }],
  };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    document: dom.document,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    Dom: { el: (tag, cls, text) => {
      const e = dom.document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = String(text);
      return e;
    } },
    Teams: { byId: (id) => ({ id, name: "Haas", color: [1, 1, 1] }), LIST: [], isReal: () => false },
    GameStore: { seasonDriverId: (team, seat) => team + ":" + seat },
    Career: {
      data: () => career,
      state: () => ({}),
      roundsTotal: () => 24,
      HISTORY_MAX: 10, ...careerRecord,
    },
    Screens: { go() {} },
    ScrollFade: { refresh() {} },
  });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-ui.js"), "utf8"), ctx, { filename: absSrc("js/career/career-ui.js") });
  const ui = vm.runInContext("CareerScreen", ctx).create({
    $: (id) => dom.byId(id),
    els: {},
    cssCol: () => "#fff",
    announce() {},
    soundOn: false,
  });
  ui.openHistory();
  const rows = dom.byId("ch-body").querySelectorAll(".cr-row");
  let podiums = null;
  for (const row of rows) {
    const k = row.querySelector(".cr-row-k");
    if (k && k.textContent === "Podiums") podiums = row.querySelector(".cr-row-v").textContent;
  }
  assert.equal(podiums, "2", "P1 and P3 count; place 0 and P4 do not");
});

test("#10872 G058: a seat change keeps finishes with the team that scored them", () => {
  const S = loadSeason();
  const season = {
    you: "ferrari:0",
    pts: { "ferrari:0": 25, "mclaren:0": 18 },
    roundPts: { "ferrari:0": [25], "mclaren:0": [18] },
    driverCodes: { "ferrari:0": "YOU", "mclaren:0": "NOR" },
    finishes: { "ferrari:0": [1], "mclaren:0": [0, 1], "aston:0": [0, 1] },
    teamPts: { ferrari: 30, mclaren: 30, aston: 30 },
  };
  assert.equal(S.seatPlayer(season, "mclaren:0"), true);
  assert.equal(season.pts["mclaren:0"], 25, "points follow the player");
  assert.equal(season.pts["mclaren:0:parked"], 18, "the displaced driver's points stay parked");
  assert.deepEqual(season.roundPts["mclaren:0"], [25], "per-round points follow the player");
  assert.equal(season.roundPts["mclaren:0:parked"][0], 18);
  assert.equal(season.driverCodes["mclaren:0"], "YOU");
  assert.equal(season.driverCodes["mclaren:0:parked"], "NOR");
  assert.equal(season.finishes["mclaren:0"][0], 1, "the driver's own countback follows the player");
  assert.equal(season.finishes["aston:0"][1], 1, "a team the player did not join is untouched");
  // Equal points, so the constructors' order is the countback. Ferrari scored
  // the win; Aston only a second. McLaren scored a second and must not inherit
  // Ferrari's win (that would put McLaren ahead of Aston).
  assert.ok(S.rankTeams(season, "ferrari", "aston") < 0, "Ferrari keeps the win");
  assert.ok(S.rankTeams(season, "mclaren", "aston") > 0, "McLaren does not receive Ferrari's win");
});

// #10998 (Gemini R11 Track 2): G244 newSlotOnly from an ended slot, G245 a disengaged
// scoreRound, G247 adoptCalendar's paid sponsor marks, G252 a missing player's market
// value. G246 lives in career-ai-dev.test.mjs, G253 in career-experience.test.mjs.
function loadR11(rounds = 24, storeExtra = {}) {
  const stored = new Map();
  const SEASON = [];
  for (let i = 0; i < rounds; i++) SEASON.push({ id: "t" + i, name: "T" + i });
  const Tracks = { LIST: SEASON.slice(), SEASON, seasonIndex: (r) => (SEASON[r] ? Tracks.LIST.indexOf(SEASON[r]) : -1) };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, Set, Map, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? JSON.parse(JSON.stringify(stored.get(k))) : d),
        set: (k, v) => { stored.set(k, v == null ? v : JSON.parse(JSON.stringify(v))); return true; },
        ...storeExtra,
      },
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
    Parts: { getFactorySetup: () => ({}), getCost: () => 1000, CATALOG: [], setLegality() {} },
    Tracks,
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  for (const f of ["js/core/mat4.js", "js/data/driver-ratings.js", "js/career/career-market.js",
    "js/career/career.js", "js/career/career-objectives.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return { Career: vm.runInContext("Career", ctx), Tracks, SaveMigrate: vm.runInContext("SaveMigrate", ctx) };
}

test("G244: a newSlotOnly start from an ended slot opens the new career", () => {
  const { Career } = loadR11();
  Career.start({ flavour: "driver", teamId: "haas", seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  assert.equal(Career.retire(), true);
  assert.ok(Career.ended(), "the departing career is ended");
  const next = Career.start({ flavour: "driver", teamId: "haas", seed: 6, seat: 0, slot: 1, newSlotOnly: true });
  assert.ok(next, "start() is not refused by the ended slot's sealed save");
  assert.equal(Career.ended(), null, "the live career is the new one");
  assert.equal(Career.slots("driver")[0].ended, "retired", "the ended slot stays sealed");
});

test("G245: a disengaged or null-player scoreRound does not poison careerConflict", () => {
  const { Career } = loadR11();
  Career.start({ flavour: "driver", teamId: "haas", seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  const player = { team: { id: "haas" }, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  assert.equal(Career.scoreRound([player], null), null);
  assert.equal(Career.conflicted(), false, "a null player is no conflict");
  Career.engage(false);
  assert.equal(Career.scoreRound([player], player), null);
  assert.equal(Career.conflicted(), false, "a disengaged call is no conflict");
  Career.engage(true);
  Career.save();
  assert.equal(Career.saveStatus().ok, true, "the slot still saves");
});

test("G247: adoptCalendar reopens a paid sponsor window, and its settlement pays the verdict", () => {
  const { Career, Tracks } = loadR11();
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7, slot: 0 });
  Career.engage(true);
  let career = Career.data();
  const sp = Career.sponsorAt(0);
  assert.ok(sp && sp.pay > 0);
  // Slot 0 raced and paid on the original calendar.
  for (let r = 0; r <= sp.end; r++) career.results.push({ r, p: 1, pts: 1000, double: true, clean: true, dnf: false });
  career.season.round = sp.end + 1;
  career.paidSponsors = [sp.idx];
  Career.save();
  assert.equal(Career.saveStatus().ok, true);
  // The first circuit leaves the game: adoption drops round 0, so slot 0's last round is not raced yet.
  Tracks.LIST.shift();
  Career.load();
  Career.engage(true);
  career = Career.data();
  assert.equal(career.season.round, sp.end, "one raced round left the calendar");
  assert.deepEqual(Array.from(career.paidSponsors), [], "the reopened window is not marked paid");
  // Race slot 0's last round again on the adopted calendar.
  career.results = career.results.filter((row) => row.r !== sp.end);
  career.season.round = sp.end + 1;
  const now = Career.sponsorAt(sp.end);
  assert.equal(now.idx, sp.idx);
  const player = { team: { id: "custom" }, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  const res = Career.settleRound([player, { ...player }, { team: { id: "haas" }, retired: false }], player);
  assert.ok(res && res.sponsorVerdict, "the window closes this round");
  assert.equal(res.sponsorPay, res.sponsorVerdict.pay, "the payout matches the verdict");
  assert.ok(res.sponsorPay > 0);
});

test("G247: a window still closed on the adopted calendar keeps its paid mark", () => {
  const { Career, Tracks } = loadR11();
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7, slot: 0 });
  Career.engage(true);
  const career = Career.data();
  const sp = Career.sponsorAt(0);
  const last = sp.end + 3;
  for (let r = 0; r <= last; r++) career.results.push({ r, p: 1, pts: 10, dnf: false });
  career.season.round = last + 1;
  career.paidSponsors = [sp.idx];
  Career.save();
  Tracks.LIST.pop();   // a future round leaves: nothing raced moves
  Career.load();
  assert.equal(Career.data().season.round, last + 1);
  assert.deepEqual(Array.from(Career.data().paidSponsors), [sp.idx]);
});

test("G252: a player missing from the standings gets last-place market value", () => {
  const { Career } = loadR11();
  Career.start({ flavour: "driver", teamId: "haas", seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  const rep = Career.data().rep;
  const others = [{ id: "x:0" }, { id: "x:1" }, { id: "x:2" }];
  assert.equal(Career.marketValue(others), Math.max(0, Math.min(100, 0.5 * rep)), "missing ranks last: pct 0");
  const me = Career.driverStandings().find((row) => row.id === "haas:0");
  assert.ok(me, "the player's standings id");
  assert.equal(Career.marketValue([me, ...others]), Math.min(100, 0.5 * rep + 50), "P1 still reads pct 1");
});

test("G247: a paid window a pick shortened stays paid after adoption, so it never pays twice", () => {
  // Find a seed whose slot 0 is a double (6 rounds) that the clean swap cuts to 4.
  let h = null, sp = null;
  for (let seed = 1; seed <= 80 && !h; seed++) {
    const cand = loadR11();
    cand.Career.start({ flavour: "myteam", teamId: "custom", seed, slot: 0 });
    cand.Career.engage(true);
    const c = cand.Career.data();
    if (cand.Career.sponsorAt(0).type !== "double") continue;
    c.sponsorPicks = { [c.year + ":0"]: 1 };
    sp = cand.Career.sponsorAt(0);
    h = cand;
  }
  assert.ok(h, "some seed draws a double first window");
  assert.equal(sp.type, "clean");
  assert.equal(sp.end, 3, "the clean swap closes after 4 rounds");
  const career = h.Career.data();
  // Paid at round 3; rounds 4 and 5 (still inside the double's 6-round tile) raced too.
  for (let r = 0; r <= 5; r++) career.results.push({ r, p: 1, pts: 10, clean: true, dnf: false });
  career.season.round = 6;
  career.paidSponsors = [sp.idx];
  h.Career.save();
  h.Tracks.LIST.shift();   // round 0 leaves: round 5 of 6 raced, still inside the tile
  h.Career.load();
  h.Career.engage(true);
  assert.equal(h.Career.data().season.round, 5);
  assert.deepEqual(Array.from(h.Career.data().paidSponsors), [sp.idx], "the cut window already closed and paid");
});

// #11205 s1: a hand-edited or merged save with two rows for one round paid a
// points sponsor twice: sponsorAt sums every row in the window.
test("#11205: migrateCareer keeps one result row per round, so sponsor progress counts it once", () => {
  for (let seed = 1; seed < 200; seed++) {
    const { Career, SaveMigrate } = loadR11();
    Career.start({ flavour: "myteam", teamId: "custom", seed, slot: 0 });
    if (Career.sponsorAt(0).type !== "points") continue;
    const career = Career.data();
    const row = { r: 0, p: 5, pts: 10, double: false, clean: true, dnf: false };
    career.results = [{ ...row }, { ...row }];
    career.season.round = 1;
    assert.equal(Career.sponsorAt(0).done, 20, "the duplicate is what double-counted");
    career.results = SaveMigrate.migrateCareer(JSON.parse(JSON.stringify(career))).results;
    assert.equal(career.results.length, 1);
    assert.equal(Career.sponsorAt(0).done, 10);
    return;
  }
  assert.fail("no seed dealt a points sponsor for round 0");
});

test("#11945 A1: a refused writer lock is not latched as a conflict by scoreRound", () => {
  let writer = { ok: true };
  const { Career } = loadR11(24, { careerWriteStatus: () => writer });
  Career.start({ flavour: "driver", teamId: "haas", seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  const player = { team: { id: "haas" }, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  writer = { ok: false, durable: false, reason: "writer-busy" };
  assert.equal(Career.scoreRound([player], player), null, "a blocked round is not scored");
  assert.notEqual(Career.saveStatus().reason, "conflict", "a writer lock is no conflict");
  assert.equal(Career.saveStatus().reason, "writer-busy", "the real reason is reported");
  writer = { ok: true };
  assert.equal(Career.conflicted(), false, "the lifted block left no latched careerConflict");
  Career.data().money = 4321;
  Career.save();
  assert.equal(Career.saveStatus().ok, true, "a write after the block lifts succeeds");
});

test("#11945 A1: a foreign write still latches the conflict in scoreRound", () => {
  const revs = new Map();
  const { Career } = loadR11(24, { keyRevision: (k) => revs.get(k) || 0 });
  Career.start({ flavour: "driver", teamId: "haas", seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  const player = { team: { id: "haas" }, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  revs.set("career.driver.0", 7);   // another tab wrote the live slot
  assert.equal(Career.scoreRound([player], player), null);
  assert.equal(Career.saveStatus().reason, "conflict");
  assert.equal(Career.conflicted(), true, "a stale slot stays latched");
});
