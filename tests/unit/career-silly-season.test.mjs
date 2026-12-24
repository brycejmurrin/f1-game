/* career-silly-season.test.mjs — #13586 live silly season: rumour timing and
 * seeding, the talks field and winter settlement, MY TEAM poach rumours, and
 * SaveMigrate of `talks` from older saves.
 *
 * Run: node --test tests/unit/career-silly-season.test.mjs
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

const TEAMS = [
  { id: "custom", name: "My Team", tier: 2, custom: true,
    drivers: [{ name: "You", code: "YOU", num: 99 }, { name: "Hire", code: "HIR", num: 98 }] },
  { id: "apex", name: "Apex", tier: 0,
    drivers: [{ name: "P1", code: "AP1", num: 3 }, { name: "P2", code: "AP2", num: 4 }] },
  { id: "vega", name: "Vega", tier: 2,
    drivers: [{ name: "V1", code: "VG1", num: 5 }, { name: "V2", code: "VG2", num: 6 }] },
  { id: "haas", name: "Haas", tier: 4,
    drivers: [{ name: "H1", code: "HH1", num: 1 }, { name: "H2", code: "HH2", num: 2 }] },
];

function loadCareer(opts = {}) {
  const stored = new Map();
  const flatRating = { pace: 80, craft: 75, awareness: 75, consistency: 75, experience: 50 };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 5,
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        set: (k, v) => stored.set(k, v),
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      isReal: (t) => !!t && !t.custom && !t.legends,
      LIST: TEAMS,
      byId: (id) => TEAMS.find((t) => t.id === id),
    },
    Parts: {
      getFactorySetup: () => ({}), getCost: () => 600, setLegality() {},
      DEFAULTS: { c0: "base0" },
      CATALOG: [{ id: "c0", options: [{ id: "base0", cost: 0 }, { id: "top0", cost: 500 }] }],
    },
    Tracks: { LIST: [], SEASON: Array.from({ length: opts.rounds || 24 }, (_, i) => ({ id: "t" + i })) },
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
  vm.runInContext(readFileSync(join(ROOT, "js/career/regulations.js"), "utf8"), ctx, { filename: absSrc("js/career/regulations.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-planning.js"), "utf8"), ctx, { filename: absSrc("js/career/career-planning.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-market.js"), "utf8"), ctx, { filename: absSrc("js/career/career-market.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career.js"), "utf8"), ctx, { filename: absSrc("js/career/career.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-objectives.js"), "utf8"), ctx, { filename: absSrc("js/career/career-objectives.js") });
  return vm.runInContext("({ Career, SaveMigrate, CareerMarket })", ctx);
}

function loadMigrate() {
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, String, isFinite, console,
    Teams: { LIST: TEAMS },
  });
  seedSaveMigrate(ctx);
  return vm.runInContext("SaveMigrate", ctx);
}

function startDriver(Career, seed = 11) {
  Career.start({ flavour: "driver", teamId: "haas", seat: 1, seed });
  Career.engage(true);
  const career = Career.data();
  career.rep = 80;
  career.season.pts["haas:1"] = 200;
  return career;
}

test("sillyFrom is two-thirds of the calendar, rounded up", () => {
  const { CareerMarket } = loadCareer();
  assert.equal(CareerMarket.sillyFrom(24), 16);
  assert.equal(CareerMarket.sillyFrom(3), 2);
});

test("rumours stay closed before two-thirds of the season and open after", () => {
  const { Career } = loadCareer({ rounds: 24 });
  startDriver(Career);
  Career.data().season.round = 15;
  assert.equal(Career.sillyOpen(), false);
  assert.equal(Career.paddock(), null);
  Career.data().season.round = 16;
  assert.equal(Career.sillyOpen(), true);
  const news = Career.paddock();
  assert.ok(news);
  assert.ok(news.rumours.length >= 1 && news.rumours.length <= 3);
});

test("rumour draw is seeded: the same career year yields the same lines", () => {
  const a = loadCareer({ rounds: 24 });
  const b = loadCareer({ rounds: 24 });
  startDriver(a.Career, 42);
  startDriver(b.Career, 42);
  a.Career.data().season.round = 16;
  b.Career.data().season.round = 16;
  assert.deepEqual(JSON.parse(JSON.stringify(a.Career.drawRumours())),
    JSON.parse(JSON.stringify(b.Career.drawRumours())));
  startDriver(b.Career, 99);
  b.Career.data().season.round = 16;
  b.Career.data().rep = 80;
  b.Career.data().season.pts["haas:1"] = 200;
  const other = b.Career.drawRumours();
  assert.ok(Array.isArray(other));
});

test("DRIVER rumours name teams the offerBar ladder would already talk to", () => {
  const { Career } = loadCareer({ rounds: 24 });
  startDriver(Career);
  Career.data().season.round = 16;
  const rumours = Career.drawRumours();
  const mv = Career.marketValue(Career.driverStandings());
  for (const r of rumours) {
    if (!r.teamId) continue;
    const team = TEAMS.find((t) => t.id === r.teamId);
    assert.ok(team);
    assert.ok(mv >= Career.offerBar(team.tier), r.teamId + " is below the offer bar");
    assert.equal(r.text, r.teamName + " is monitoring you.");
  }
});

test("stay loyal is stored on career.talks and pays +2 reputation at rollover", () => {
  const { Career } = loadCareer({ rounds: 24 });
  const career = startDriver(Career);
  career.deal.goal = { type: "champPos", value: 99 };
  career.season.round = 16;
  assert.equal(Career.chooseTalks("loyal"), true);
  assert.equal(career.talks.choice, "loyal");
  career.season.round = 24;
  const before = career.rep;
  assert.ok(Career.rollover());
  assert.equal(career.talks, null);
  assert.equal(career.rep, before + 5 + 2, "goal met (+5) and loyal (+2)");
});

test("rollover clears mediaRound, so the new season owes every PRESS card (#14745)", () => {
  const { Career } = loadCareer({ rounds: 24 });
  const career = startDriver(Career);
  career.season.round = 24;
  career.mediaRound = 23;
  assert.ok(Career.rollover());
  assert.equal(career.mediaRound, null);
});

test("open talks locks that team onto the winter offer list", () => {
  const { Career } = loadCareer({ rounds: 24 });
  const career = startDriver(Career);
  career.deal.left = 1;
  career.season.round = 16;
  const news = Career.paddock();
  assert.ok(news.interested.length, "need an interested team to open talks");
  const teamId = news.interested[0].teamId;
  assert.equal(Career.chooseTalks("open", teamId), true);
  career.season.round = 24;
  assert.ok(Career.rollover());
  assert.ok(career.offers.some((o) => o.teamId === teamId), "talks lock the winter offer");
  assert.equal(career.talks.choice, "open");
});

test("declining a locked talks offer costs 2 reputation", () => {
  const { Career } = loadCareer({ rounds: 24 });
  const career = startDriver(Career);
  career.deal.left = 1;
  career.season.round = 16;
  const teamId = Career.paddock().interested[0].teamId;
  Career.chooseTalks("open", teamId);
  career.season.round = 24;
  Career.rollover();
  const renew = career.offers.findIndex((o) => o.teamId === career.team);
  assert.ok(renew >= 0);
  const before = career.rep;
  assert.ok(Career.acceptOffer(renew));
  assert.equal(career.rep, before - 2);
  assert.equal(career.talks, null);
});

// Open talks are a WINTER call: with seasons still to run there is no offer list this
// winter, so the choice could not be honoured and used to outlive its season — the next
// PADDOCK offered nothing and the stale team surfaced (−2 rep) when the deal expired.
test("open talks are offered only in the winter the contract expires, and a stale one clears", () => {
  const { Career } = loadCareer({ rounds: 24 });
  const career = startDriver(Career);
  career.deal.left = 2;
  career.season.round = 16;
  const news = Career.paddock();
  assert.equal(news.canChoose, true, "STAY LOYAL is still a call mid-contract");
  assert.equal(news.interested.length, 0, "no OPEN TALKS while the contract runs past this winter");
  const rumoured = news.rumours.find((r) => r.teamId);
  assert.ok(rumoured, "need a rumoured team to try");
  assert.equal(Career.chooseTalks("open", rumoured.teamId), false);
  // A save already holding such a talk: the winter without offers lets it go.
  career.talks = { year: career.year, choice: "open", teamId: rumoured.teamId };
  career.season.round = 24;
  assert.ok(Career.rollover());
  assert.equal(career.deal.left, 1);
  assert.equal(career.offers.length, 0);
  assert.equal(career.talks, null, "the talk does not outlive its season");
  career.season.round = 16;
  assert.equal(Career.paddock().canChoose, true, "the next PADDOCK offers a call again");
});

test("MY TEAM poach rumours follow rolloverHire's outperform gate", () => {
  const { Career } = loadCareer({ rounds: 24 });
  Career.start({ flavour: "myteam", teamId: "custom", seed: 7, hire: "OKO" });
  Career.engage(true);
  const career = Career.data();
  career.season.round = 16;
  for (const id of ["apex:0", "apex:1", "vega:0", "vega:1", "haas:0", "haas:1", "custom:0"])
    career.season.pts[id] = 50;
  career.season.pts["custom:1"] = 0;
  const quiet = Career.drawRumours();
  assert.equal(quiet[0].kind, "quiet");
  career.season.pts["custom:1"] = 400;
  const hot = Career.drawRumours();
  assert.ok(hot[0].kind === "poach" || hot[0].kind === "watch");
  assert.ok(hot[0].text.length > 0);
});

test("SaveMigrate climbs a v3 save to CAREER_V 5 with talks and mediaRound null, and sanitises junk", () => {
  const SM = loadMigrate();
  assert.equal(SM.CAREER_V, 5);
  const climbed = SM.migrateCareer({ v: 3, flavour: "driver", team: "haas", money: 1 });
  assert.equal(climbed.v, 5);
  assert.equal(climbed.talks, null);
  assert.equal(climbed.mediaRound, null);
  const kept = SM.migrateCareer({
    v: 5, flavour: "driver", team: "haas", money: 1,
    talks: { year: 2026, choice: "open", teamId: "apex" },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(kept.talks)), { year: 2026, choice: "open", teamId: "apex" });
  const junk = SM.migrateCareer({
    v: 5, flavour: "driver", team: "haas", money: 1,
    talks: { choice: "maybe", teamId: 9 },
  });
  assert.equal(junk.talks, null);
});
