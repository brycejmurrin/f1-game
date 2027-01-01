/* save-migrate.test.mjs — js/career/save-migrate.js, the versioned career
 * ladder, as the contract the NEXT rung has to keep.
 *
 * career-cross-tab.test.mjs already covers the sanitising half (deal, results,
 * per-round maps). This file holds the LADDER's own properties, which nothing
 * pinned while there was only one rung:
 *
 *   - CAREER_V and the rung count agree — a rung added without the bump (or
 *     the bump without a rung) is the migration that never runs, or the one
 *     that runs on every load.
 *   - Migration is IDEMPOTENT: running it twice equals running it once, so a
 *     save that loads in two tabs, or is re-saved without change, never drifts.
 *   - A v0 save (predates `v`) climbs to CAREER_V and gains a season.
 *   - A save from a NEWER build keeps its version and unknown keys.
 *
 * When rung v1 → v2 lands: add its shape to `RUNG_INPUTS` below and the
 * idempotence and climb cases cover it without a new test.
 *
 * Run: node --test tests/unit/save-migrate.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { populatedCareerBody } from "../helpers/populated-career-fixture.mjs";
import { careerStartVersion, CAREER_MIGRATION_STEPS, playerLadderSnapshot, POPULATED_AFTER_FULL } from "../helpers/save-migrate-ladder-helpers.mjs";
import { ROOT } from "../helpers/root.mjs";
const SRC = fs.readFileSync(path.join(ROOT, "js/career/save-migrate.js"), "utf8");

function load() {
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, String, isFinite, console,
    Teams: { LIST: [{ id: "haas", drivers: [{ code: "AAA" }, { code: "BBB" }] }] },
  });
  seedSaveMigrate(ctx);
  return vm.runInContext("SaveMigrate", ctx);
}

/** One representative save per rung the ladder has seen (populated player data). */
const RUNG_INPUTS = {
  v0: () => populatedCareerBody(),
  v1: () => populatedCareerBody({ v: 1, briefStake: { year: 2026, round: 1, committed: true, escrow: 50 }, sponsorPicks: { "2026:1": 0 } }),
  v3: () => populatedCareerBody({ v: 3, splitGrant: true }),
};

test("CAREER_V equals the number of rungs in CAREER_MIGRATIONS (source-slice)", () => {
  const v = Number(/const CAREER_V = (\d+);/.exec(SRC)?.[1]);
  const body = /const CAREER_MIGRATIONS = \[([\s\S]*?)\n  \];/.exec(SRC)?.[1];
  assert.ok(Number.isInteger(v) && body, "save-migrate.js must declare CAREER_V and the CAREER_MIGRATIONS array");
  const rungs = (body.match(/^\s*\(c\) =>/gm) || []).length;
  assert.equal(rungs, v, `CAREER_V is ${v} but the ladder has ${rungs} rung(s) — bump both together`);
  assert.equal(load().CAREER_V, v, "the exported constant is the declared one");
});

test("a v0 save climbs every rung and lands on CAREER_V with populated player data intact", () => {
  const SM = load();
  const c = SM.migrateCareer(RUNG_INPUTS.v0());
  assert.equal(c.v, SM.CAREER_V);
  assert.equal(c.flavour, "driver");
  assert.equal(c.year, 2026);
  assert.deepEqual(playerLadderSnapshot(c), {
    history: POPULATED_AFTER_FULL.history,
    tally: POPULATED_AFTER_FULL.tally,
    results: POPULATED_AFTER_FULL.results,
    owned: POPULATED_AFTER_FULL.ownedSorted,
    dev: populatedCareerBody().dev,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(c.season.pts)), POPULATED_AFTER_FULL.seasonPts);
  assert.equal(c.season.round, 3);
});

test("each ladder rung keeps populated history, tally, results, parts and dev", () => {
  const migBody = /const CAREER_MIGRATIONS = \[([\s\S]*?)\n  \];/.exec(SRC)?.[1] || "";
  assert.equal(CAREER_MIGRATION_STEPS.length, (migBody.match(/^\s*\(c\) =>/gm) || []).length,
    "CAREER_MIGRATION_STEPS must stay in lockstep with save-migrate.js — edit both");
  const rungs = CAREER_MIGRATION_STEPS;
  const SM = load();
  for (const [name, mk] of Object.entries(RUNG_INPUTS)) {
    const start = mk();
    const expected = playerLadderSnapshot(start);
    const c = structuredClone(start);
    let v = careerStartVersion(c);
    assert.notEqual(v, null, `${name}: invalid start version`);
    while (v < SM.CAREER_V && rungs[v]) {
      rungs[v](c);
      v++;
      assert.deepEqual(playerLadderSnapshot(c), expected, `${name} after v${v - 1}->v${v} player fields`);
      if (name === "v1" && v === 2) {
        assert.equal(c.briefStake, null, `${name}: v1->v2 clears briefStake by design`);
        assert.deepEqual(c.sponsorPicks, {}, `${name}: v1->v2 clears sponsorPicks by design`);
      }
      if (v === 3) assert.equal(c.splitGrant, true, `${name}: v2->v3 sets splitGrant`);
      if (v === 4) assert.equal(c.talks, null, `${name}: v3->v4 seeds talks`);
      if (v === 5) assert.equal(c.mediaRound, null, `${name}: v4->v5 sets mediaRound`);
    }
  }
});

// The test above walks CAREER_MIGRATION_STEPS, a hand copy tied to the real ladder only by its rung count, and the v0
// climb is the only real-code run with player data. A rung that wipes data only for a save that STARTS higher (verify-
// tests: `if (c.splitGrant && c.v === 3) c.history = []`) passed them all. Run the REAL migrateCareer from every start.
test("the real ladder keeps populated player data from every start version", () => {
  const SM = load();
  const starts = {
    ...RUNG_INPUTS,
    v2: () => populatedCareerBody({ v: 2, briefStake: null, sponsorPicks: {} }),
    v4: () => populatedCareerBody({ v: 4, splitGrant: true, talks: null }),
  };
  assert.ok(Object.keys(starts).length >= SM.CAREER_V, "one populated save per start version below CAREER_V");
  for (const [name, mk] of Object.entries(starts)) {
    const start = mk();
    const c = SM.migrateCareer(structuredClone(start));
    assert.equal(c.v, SM.CAREER_V, `${name}: lands on CAREER_V`);
    assert.deepEqual(playerLadderSnapshot(c), playerLadderSnapshot(start), `${name}: player history, tally, results, parts and dev survive`);
    assert.ok(c.history.length > 0, `${name}: the fixture has history to lose`);
  }
});

test("migration is idempotent at every rung", () => {
  const SM = load();
  for (const [name, mk] of Object.entries(RUNG_INPUTS)) {
    const once = JSON.parse(JSON.stringify(SM.migrateCareer(mk())));
    const twice = JSON.parse(JSON.stringify(SM.migrateCareer(SM.migrateCareer(mk()))));
    assert.deepEqual(twice, once, `${name}: a second pass changed the save`);
    // And the SAME object, migrated in place a second time, is unchanged too —
    // that is the two-tabs case, where both tabs hold one parsed save.
    const obj = SM.migrateCareer(mk());
    const snap = JSON.stringify(obj);
    SM.migrateCareer(obj);
    assert.equal(JSON.stringify(obj), snap, `${name}: in-place re-migration drifted`);
  }
});

test("legacy code-keyed points remap onto stable ids exactly once", () => {
  const SM = load();
  const c = SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", money: 100, year: 2026,
    season: { round: 2, pts: { AAA: 25 }, teamPts: { haas: 25 }, driverCodes: {} } });
  assert.deepEqual(JSON.parse(JSON.stringify(c.season.pts)), { "haas:0": 25 });
  assert.equal(c.season.driverCodes["haas:0"], "AAA");
  const again = SM.migrateCareer(c);
  assert.deepEqual(JSON.parse(JSON.stringify(again.season.pts)), { "haas:0": 25 }, "an id key must not be re-mapped or doubled");
});

test("future schemas are rejected before any normalization, including large versions", () => {
  const SM = load();
  for (const v of [SM.CAREER_V + 1, 2 ** 31, 2 ** 32, Number.MAX_SAFE_INTEGER]) {
    const c = { v, flavour: "future", tdev: { haas: 15 }, season: { config: { future: true } } };
    const before = JSON.stringify(c);
    assert.equal(SM.migrateCareer(c), null);
    assert.equal(JSON.stringify(c), before);
    assert.equal(SM.validateCareerSave(c), false);
  }
});

// #7366: a freeMoney escrow stamps `taken: 0` so the met-brief refund pays back
// nothing; the cleaner keeps that stamp and drops any other value.
test("briefStake keeps a taken:0 stamp only on a paid-in escrow", () => {
  const SM = load();
  const clean = (stake) => JSON.parse(JSON.stringify(SM.migrateCareer({
    v: SM.CAREER_V, flavour: "driver", team: "haas", money: 100, briefStake: stake }).briefStake));
  const base = { year: 2026, round: 3, committed: true, escrow: 50 };
  assert.deepEqual(clean({ ...base, taken: 0 }), { ...base, taken: 0 });
  assert.deepEqual(clean({ ...base, taken: 50 }), base, "the paid default is not stamped");
  assert.deepEqual(clean({ ...base, taken: "0" }), base);
  assert.deepEqual(clean({ ...base, escrow: 0, taken: 0 }), { ...base, escrow: 0 }, "no escrow, no stamp");
});

test("digit-only string versions use their actual rung and malformed explicit versions are refused", () => {
  const SM = load();
  const current = {
    v: String(SM.CAREER_V), flavour: "driver", team: "haas", money: 100,
    briefStake: { year: 2026, round: 3, committed: true, escrow: 50 },
    sponsorPicks: { "2026:3": 1 },
  };
  const migrated = SM.migrateCareer(current);
  assert.equal(migrated.v, SM.CAREER_V);
  assert.deepEqual(JSON.parse(JSON.stringify(migrated.briefStake)),
    { year: 2026, round: 3, committed: true, escrow: 50 });
  assert.deepEqual(JSON.parse(JSON.stringify(migrated.sponsorPicks)), { "2026:3": 1 });

  assert.equal(SM.migrateCareer({ v: "01", flavour: "driver" }).v, SM.CAREER_V,
    "digit-only legacy strings remain compatible");
  for (const v of ["", " 2", "2 ", "+2", "2.0", "2e0", "-1", -1, 1.5,
    Number.MAX_SAFE_INTEGER + 1, String(Number.MAX_SAFE_INTEGER + 1), null, true,
    [], { toString: 1 }]) {
    const save = { v, flavour: "driver", briefStake: { year: 2026, round: 3 } };
    const before = JSON.stringify(save);
    assert.equal(SM.migrateCareer(save), null, `${JSON.stringify(v)} should be refused`);
    assert.equal(JSON.stringify(save), before, `${JSON.stringify(v)} mutated before rejection`);
  }
});

test("junk in, null out: a non-object save is refused rather than repaired", () => {
  const SM = load();
  for (const bad of [null, undefined, 7, "save", []]) {
    const r = SM.migrateCareer(bad);
    assert.equal(r, null, `${JSON.stringify(bad)} should be refused`);
  }
});

test("a malformed season (number, string, array) is replaced, never thrown on — Career.load runs at boot", () => {
  const SM = load();
  for (const bad of [5, "x", true, []]) {
    const c = SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", money: 1, season: bad });
    assert.equal(typeof c.season, "object");
    assert.ok(!Array.isArray(c.season));
    assert.equal(c.season.round, 0);
  }
});

test("a malformed driver identity is repaired so an existing slot remains recoverable", () => {
  const SM = load();
  const c = SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", money: 1,
    driver: { name: {}, code: { toString: null }, num: "99" } });
  assert.deepEqual(JSON.parse(JSON.stringify(c.driver)), { name: "Your Name", code: "YOU", num: 99 });
  const partial = SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", money: 1,
    driver: { name: "Ada", code: "ADA", num: 7 } });
  assert.deepEqual(JSON.parse(JSON.stringify(partial.driver)), { name: "Ada", code: "ADA", num: 7 });
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(JSON.stringify(c)))), JSON.stringify(c),
    "driver repair is idempotent");
});


test("JSON exponent overflow cannot poison career money or contract arithmetic", () => {
  const SM = load();
  const c = SM.migrateCareer(JSON.parse(`{"money":1e309,"deal":{
    "salary":-1e309,"bonusPt":"Infinity","left":1e309,"years":"-Infinity"}}`));
  assert.equal(c.money, 0);
  for (const key of ["salary", "bonusPt", "left", "years"]) assert.equal(c.deal[key], 0, key);
  assert.equal(c.money + c.deal.salary + c.deal.bonusPt * 25, 0,
    "settling a race must not receive Infinity or NaN from the loaded contract");
  const reread = SM.migrateCareer(JSON.parse(JSON.stringify(c)));
  assert.equal(reread.money, c.money);
  assert.deepEqual(reread.deal, c.deal, "a save/reload must not turn corrupt numbers into null");
});

test("finite numeric strings retain career money and contract values", () => {
  const c = load().migrateCareer({ money: "500", deal: { salary: "25", bonusPt: "12", left: "1", years: "2" } });
  assert.equal(c.money, 500);
  assert.deepEqual(c.deal, { salary: 25, bonusPt: 12, left: 1, years: 2 });
});

test("MY TEAM roster numbers are sanitised like the contract's: wageBill cannot turn money into NaN", () => {
  const c = load().migrateCareer({ flavour: "myteam", money: 100, roster: [
    { name: "A", code: "AAA", salary: "x", left: "1e400", pending: { kind: "renew", ask: "nope" } },
    { name: "B", code: "BBB", salary: "7", left: 2, pending: "junk" },
  ] });
  assert.equal(c.roster[0].salary, 0);
  assert.equal(c.roster[0].left, 0);
  assert.equal(c.roster[0].pending.ask, 0);
  assert.equal(c.roster[1].salary, 7);
  assert.equal(c.roster[1].left, 2);
  assert.equal(c.roster[1].pending, null);
  const bill = c.roster.reduce((n, d) => n + (d.salary || 0), 0);   // career.js wageBill()
  assert.equal(c.money - bill, 93);
});

test("invalid driver points and overflowing legacy aliases stay finite and idempotent", () => {
  const SM = load();
  const s = SM.remapPoints(JSON.parse(`{"pts":{"AAA":1e309,"BBB":"Infinity","haas:0":25},"teamPts":{"haas":1e309}}`));
  assert.equal(s.pts["haas:0"], 25, "invalid legacy points cannot erase valid stable-id points");
  assert.equal(s.pts["haas:1"], 0);
  assert.equal(Object.hasOwn(s.teamPts, "haas"), false);
  const overflow = SM.remapPoints({ pts: { AAA: 1e308, "haas:0": 1e308 } });
  assert.ok(Number.isFinite(overflow.pts["haas:0"]), "two individually finite aliases must not sum to Infinity");
  const snap = JSON.stringify(overflow);
  SM.remapPoints(overflow);
  assert.equal(JSON.stringify(overflow), snap);
});

test("remapPoints: a pts key naming an Object.prototype member stays a finite number", () => {
  const SM = load();
  const s = SM.remapPoints(JSON.parse(`{"pts":{"toString":3,"constructor":4,"valueOf":"x","haas:0":25}}`));
  for (const k of ["toString", "constructor", "valueOf"]) assert.ok(Number.isFinite(s.pts[k]), k + " -> " + s.pts[k]);
  assert.equal(s.pts.toString, 3);
  assert.equal(s.pts.constructor, 4);
  assert.equal(s.pts.valueOf, 0);
});

test("#11382 K1: an own __proto__ key in driverCodes cannot re-prototype the copy", () => {
  const SM = load();
  const season = JSON.parse('{"round":0,"driverCodes":{"__proto__":{"X":"Y"},"haas:0":"AAA","haas:1":7}}');
  const c = SM.migrateCareer(Object.assign(RUNG_INPUTS.v1(), { season }));
  const codes = c.season.driverCodes;
  // The VM realm has its own Object.prototype: a plain object's prototype is one whose own prototype is null.
  const proto = Object.getPrototypeOf(codes);
  assert.equal(Object.getPrototypeOf(proto), null, "driverCodes keeps the realm's Object.prototype");
  assert.ok(Object.hasOwn(proto, "hasOwnProperty"), "the prototype is Object.prototype, not the injected row");
  assert.equal(codes.X, undefined, "no inherited code leaks in");
  assert.equal(codes["haas:0"], "AAA", "a string code is kept");
  assert.notEqual(codes["haas:1"], 7, "a non-string code is dropped");
});

test("a stored display code is never overwritten from the shipped roster on load", () => {
  // award() files the player's seat as "YOU" (and market moves / MY TEAM hires
  // re-label seats); remapPoints reset it to the shipped seat code on every
  // load, so the hub named the player's row after the AI and a boot re-save
  // diverged from disk (a spurious cross-tab conflict).
  const SM = load();
  const save = { v: 1, flavour: "driver", team: "haas", money: 100, year: 2026,
    season: { round: 2, pts: { "haas:0": 25 }, teamPts: { haas: 25 }, driverCodes: { "haas:0": "YOU" } } };
  const c = SM.migrateCareer(save);
  assert.equal(c.season.driverCodes["haas:0"], "YOU");
  assert.equal(SM.migrateCareer(c).season.driverCodes["haas:0"], "YOU", "and on every later load");
  const fresh = SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", money: 1, year: 2026,
    season: { round: 1, pts: { AAA: 25 }, teamPts: {}, driverCodes: {} } });
  assert.equal(fresh.season.driverCodes["haas:0"], "AAA", "a missing code is still filled from the roster");
});

test("each rung climbed is logged once; a newer-build or junk save warns; a missing one is silent", () => {
  const lines = [];
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, String, isFinite, console,
    Teams: { LIST: [{ id: "haas", drivers: [{ code: "AAA" }, { code: "BBB" }] }] },
    Log: { info: (ns, m) => lines.push(["info", ns, m]), warn: (ns, m) => lines.push(["warn", ns, m]) },
  });
  seedSaveMigrate(ctx);
  const SM = vm.runInContext("SaveMigrate", ctx);
  SM.migrateCareer(RUNG_INPUTS.v0());
  assert.deepEqual(lines.map((l) => l[2]),
    Array.from({ length: SM.CAREER_V }, (_, v) => `Career save migrated v${v}->v${v + 1}`));
  lines.length = 0;
  SM.migrateCareer({ v: SM.CAREER_V, flavour: "driver" });
  assert.deepEqual(lines, [], "an up-to-date save climbs nothing and says nothing");
  SM.migrateCareer({ v: SM.CAREER_V + 5 });
  SM.migrateCareer([1]);
  SM.migrateCareer(null);
  assert.deepEqual(lines.map((l) => l[0]), ["warn", "warn"], "newer build + array warn; a missing save (null) is silent");
  assert.ok(lines.every((l) => l[1] === "game"));
});

// review-race-career-data #5: `career.seat | 0` let `seat: 5` / `-1` through,
// game.js copies it into driverIdx, and makeCars then marks no car as the
// player. The seat is clamped to the team's grid row; MY TEAM's is always 0.
test("the career seat is clamped to the team's grid row (MY TEAM: seat 0)", () => {
  const SM = load();
  const seatOf = (o) => SM.migrateCareer(Object.assign(RUNG_INPUTS.v1(), o)).seat;
  assert.equal(seatOf({ seat: 1 }), 1, "a valid seat is kept");
  assert.equal(seatOf({ seat: 5 }), 1, "past the row: the last seat");
  assert.equal(seatOf({ seat: -1 }), 0);
  assert.equal(seatOf({ seat: "x" }), 0);
  assert.equal(seatOf({ seat: 1e309 }), 1, "overflow clamps, never wraps");
  assert.equal(seatOf({ team: "nobody", seat: 3 }), 1, "an unknown team still has two seats");
  assert.equal(seatOf({ flavour: "myteam", team: "custom", seat: 1 }), 0);
  const once = JSON.stringify(SM.migrateCareer(Object.assign(RUNG_INPUTS.v1(), { seat: 9 })));
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(once))), once, "idempotent");
});

// review-race-career-data (WP-B #1): tdev/dev/seats/offers/results passed
// through on a bare typeof-object check, so a hand-edited or imported save put
// NaN / 1e308 into every AI car's pace and a string salary into the balance.
test("hostile tdev / dev / offers / results / seats are coerced to finite, bounded values", () => {
  const SM = load();
  const c = SM.migrateCareer(Object.assign(RUNG_INPUTS.v1(), {
    tdev: { x: "abc", y: 1e308, z: -1e308, w: "3", ["__proto__"]: 5 },
    dev: { "a:0": { pace: "x", craft: 1e308, awareness: -99, consistency: "4", experience: 1e9 }, "b:1": 7 },
    offers: [{ teamId: "haas", salary: "9", years: "x" }, { teamId: "haas", salary: 1e308, years: 99 }],
    results: [{ r: "2", p: "1", pts: "x" }, { r: -3, p: 1e309, pts: -5 }],
    seats: { "haas:1": { name: 5, code: 7, num: "z" }, "haas:0": { name: "N", code: "NNN", num: 1e9 } },
  }));
  const L = SM.LIMITS;
  for (const [k, v] of Object.entries(c.tdev)) {
    assert.ok(Number.isFinite(v) && Math.abs(v) <= L.TDEV_MAX, `tdev.${k}=${v}`);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(c.tdev)), { y: L.TDEV_MAX, z: -L.TDEV_MAX, w: 3 }, "non-numeric entries are dropped, the rest clamped");
  assert.deepEqual(JSON.parse(JSON.stringify(c.dev["a:0"])), { craft: L.DEV_MAX, awareness: -L.DEV_MAX, consistency: 4, experience: L.EXP_MAX });
  assert.equal(c.dev["b:1"], undefined, "a non-object dev row is dropped");
  for (const o of c.offers) {
    assert.ok(Number.isFinite(o.salary) && o.salary >= 0, `offer salary ${o.salary}`);
    assert.ok(Number.isInteger(o.years) && o.years >= 1 && o.years <= 3, `offer years ${o.years}`);
  }
  assert.equal(c.offers[0].salary, 9, "a numeric string is kept as the number it spells");
  assert.deepEqual(c.results.map((r) => [r.r, r.p, r.pts]).flat(), [2, 1, 0, 0, 0, 0],
    "strings become numbers; negatives and Infinity become 0");
  assert.deepEqual(JSON.parse(JSON.stringify(c.seats)), { "haas:0": { name: "N", code: "NNN", num: 999 } }, "an entry without a named, coded driver is dropped");
  const once = JSON.stringify(c);
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(once))), once, "idempotent");
});

test("SaveMigrate's clamp limits equal career.js's TDEV_MAX / DEV_MAX / EXP_MAX", () => {
  const careerSrc = fs.readFileSync(path.join(ROOT, "js/career/career.js"), "utf8");
  const L = load().LIMITS;
  for (const name of ["TDEV_MAX", "DEV_MAX", "EXP_MAX"]) {
    assert.equal(Number(new RegExp(`const ${name} = (\\d+);`).exec(careerSrc)?.[1]), L[name], name);
  }
});

test("#12869 R9: migrate does not invent tally.starts when an older save never stored it", () => {
  const SM = load();
  const c = SM.migrateCareer(Object.assign(RUNG_INPUTS.v1(), {
    tally: { seasons: 3, wins: 0, podiums: 0, titles: 0, cTitles: 0, pts: 0 },
  }));
  assert.equal(c.tally.starts, undefined, "starts stay absent so the UI can label an estimate");
});

test("a save from before the tally derives it once from its history; a present tally is kept", () => {
  const SM = load();
  const hist = [{ pos: 1, cPos: 2, wins: 5, podiums: 8, pts: 300 }, { pos: 3, cPos: 1, wins: 1, podiums: 4, pts: 150 }, null];
  const c = SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", money: 100, year: 2026,
    season: { round: 2, pts: { AAA: 25 }, teamPts: { haas: 25 }, driverCodes: {} }, history: hist });
  assert.deepEqual(JSON.parse(JSON.stringify(c.tally)), { seasons: 2, wins: 6, podiums: 12, titles: 1, cTitles: 1, pts: 450 });
  c.history.length = 0;                       // the archive trimmed: the tally must not shrink with it
  assert.equal(SM.migrateCareer(c).tally.seasons, 2);
  const bad = SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", money: 100, year: 2026,
    season: { round: 2, pts: { AAA: 25 }, teamPts: { haas: 25 }, driverCodes: {} },
    tally: { seasons: "x", wins: -4, titles: 1e309 } });
  assert.ok(Object.values(bad.tally).every((n) => Number.isFinite(n) && n >= 0), "a poisoned tally is made finite");
});

test("a missing or junk team defaults as Career.start does, so the title's team.toUpperCase() cannot throw at boot", () => {
  const SM = load();
  for (const bad of [undefined, null, 7, "", {}]) {
    assert.equal(SM.migrateCareer({ money: 100, team: bad }).team, "haas", `driver team ${JSON.stringify(bad)}`);
    assert.equal(SM.migrateCareer({ flavour: "myteam", money: 100, team: bad }).team, "custom", `myteam team ${JSON.stringify(bad)}`);
  }
  assert.equal(SM.migrateCareer({ money: 100 }).team, "haas", "the bare {money:100} backup row");
  assert.equal(SM.migrateCareer({ flavour: "driver", team: "haas", money: 1 }).team, "haas", "a real team is kept");
});

test("an imported season.config is dropped: a huge round must not make SeasonCal.netPts loop round times", () => {
  const SM = load();
  const c = SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", money: 1,
    season: { round: 2e9, pts: { AAA: 5 }, teamPts: {}, driverCodes: {}, roundPts: { AAA: [1, 2] }, config: { drop: 1, trackIds: [] } } });
  assert.ok(!("config" in c.season), "config is not carried into a career season");
  assert.equal(c.season.round, 2e9, "the rest of the season is untouched");
  assert.ok(!("config" in SM.migrateCareer(JSON.parse(JSON.stringify(c))).season), "idempotent");
});

test("a deal goal whose type names an Object.prototype member is normalised to champPos; a plain unknown type is kept", () => {
  const SM = load();
  const goalOf = (goal) => SM.migrateCareer({ v: 1, flavour: "driver", team: "haas", deal: { salary: 1, bonusPt: 1, left: 1, years: 1, goal } }).deal.goal;
  for (const type of ["constructor", "__proto__", "toString", 7, null]) assert.equal(goalOf({ type, value: 2 }).type, "champPos", String(type));
  assert.equal(goalOf({ type: "beatRival", value: "haas:0" }).type, "beatRival");
  assert.equal(goalOf({ type: "no-such-kind", value: 1 }).type, "no-such-kind", "unknown plain types already resolve as champPos downstream");
  assert.equal(goalOf(undefined), undefined, "no goal stays no goal");
});

test("remapPoints leaves season.config alone: the standalone season keeps its frozen rules (only migrateCareer strips it)", () => {
  const SM = load();
  const cfg = { drop: 1, trackIds: ["monza"] };
  const s = SM.remapPoints({ round: 1, pts: { AAA: 5 }, teamPts: {}, driverCodes: {}, config: cfg });
  assert.equal(s.config, cfg, "remapPoints does not touch config");
  const viaStandalone = { round: 1, pts: {}, config: { drop: 2 } };
  SM.migrateSeasonPoints(viaStandalone);
  assert.deepEqual(JSON.parse(JSON.stringify(viaStandalone.config)), { drop: 2 }, "migrateSeasonPoints keeps it too");
});

test("JSON objects in numeric leaves cannot throw while opening a career", () => {
  const SM = load();
  const bad = JSON.parse('{"toString":"not callable","valueOf":null}');
  const c = SM.migrateCareer({ v: 2, flavour: "driver", team: "haas",
    money: bad, rep: bad, year: bad, seed: bad, seat: bad, facility: bad, budgetLvl: bad,
    deal: { salary: bad, bonusPt: bad, left: bad, years: bad },
    season: { round: 0, pts: { "haas:0": bad }, teamPts: { haas: bad } },
    roster: [{ name: "A", code: "AAA", num: bad, salary: bad, left: bad, pending: { ask: bad } }],
    results: [{ r: bad, p: bad, pts: bad }], history: [{ wins: bad, podiums: bad, pts: bad }],
    winterReport: { year: 2026, teams: [{ rankBefore: bad, rankAfter: bad }] },
  });
  for (const key of ["money", "rep", "seed", "seat", "facility", "budgetLvl"]) assert.equal(c[key], 0, key);
  assert.equal(c.year, 2026);
  for (const key of ["salary", "bonusPt", "left", "years"]) assert.equal(c.deal[key], 0, key);
  assert.equal(c.season.pts["haas:0"], 0);
  assert.equal(Object.hasOwn(c.season.teamPts, "haas"), false);
  assert.equal(c.roster[0].salary + c.roster[0].left + c.roster[0].pending.ask, 0);
  assert.equal(c.results[0].r + c.results[0].p + c.results[0].pts, 0);
  assert.equal(c.tally.wins + c.tally.podiums + c.tally.pts, 0);
  assert.equal(c.winterReport.teams[0].rankBefore, 1);
  assert.equal(c.winterReport.teams[0].rankAfter, 1);
  const normalized = JSON.stringify(c);
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(normalized))), normalized);
});

test("roundMap and finishMap skip a __proto__ key like the sibling maps", () => {
  const SM = load();
  const raw = JSON.parse('{"__proto__":[5,6],"AAA":[1,2]}');
  for (const fn of [SM.roundMap, SM.finishMap]) {
    const out = fn(raw);
    assert.equal(Array.isArray(Object.getPrototypeOf(out)), false, "prototype untouched");
    assert.deepEqual(Object.keys(out), ["AAA"]);
  }
});

test("migrateCareer coerces hostile numeric leaves when the version marker is valid (live fuzz 2026-10-16)", () => {
  const SM = load();
  const hostile = () => JSON.parse('{"toString":1}');
  // Version-marker rejection is pinned separately above; this fixture reaches
  // the independent numeric-leaf recovery path with an explicit current v.
  const out = SM.migrateCareer({ v: SM.CAREER_V, flavour: "driver", team: "haas", money: hostile(), rep: hostile(),
    tally: { pts: hostile(), wins: hostile() }, seat: hostile(), year: hostile(), seed: hostile(), budgetLvl: hostile(), facility: hostile(), deal: { salary: hostile(), years: hostile() } });
  assert.equal(out.money, 0);
  assert.equal(out.rep, 0);
  assert.equal(out.tally.pts, 0);
  assert.equal(out.year, 2026);
  assert.equal(out.budgetLvl, 0);
  assert.equal(out.facility, 0);
});

test("deal bonus / term and budgetLvl are clamped to what career.js can award", () => {
  const SM = load();
  const mk = (deal, budgetLvl) => SM.migrateCareer({ v: SM.CAREER_V, flavour: "driver", team: "haas", money: 1, deal, budgetLvl });
  const hi = mk({ team: "haas", bonusPt: 1e308, left: 1e9, years: 99 }, 7);
  assert.deepEqual([hi.deal.bonusPt, hi.deal.left, hi.deal.years, hi.budgetLvl], [24, 3, 3, 3]);
  const lo = mk({ team: "haas", bonusPt: -5, left: -2, years: -1 }, -4);
  assert.deepEqual([lo.deal.bonusPt, lo.deal.left, lo.deal.years, lo.budgetLvl], [0, 0, 0, 0]);
  const once = JSON.stringify(hi);
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(once))), once, "idempotent");
});

test("budgetLvl / facility at or past 2^31 clamp to the max, not wrap to 0 (#10656 C1)", () => {
  const SM = load();
  const out = SM.migrateCareer({ v: SM.CAREER_V, flavour: "driver", team: "haas", money: 1, budgetLvl: 3e9, facility: 3e9 });
  assert.equal(out.budgetLvl, 3);
  assert.equal(out.facility, 8);
});

test("BONUS_MAX / BUDGET_LVL_MAX mirror career.js bonusPtFor(tier 0) / BUDGET_UPGRADE.length", () => {
  const careerSrc = fs.readFileSync(path.join(ROOT, "js/career/career.js"), "utf8");
  const L = load().LIMITS;
  const m = /function bonusPtFor\(team\) \{ return (\d+) \+ \((\d+) - team\.tier\) \* (\d+); \}/.exec(careerSrc);
  assert.ok(m, "bonusPtFor keeps its shape");
  assert.equal(Number(m[1]) + Number(m[2]) * Number(m[3]), L.BONUS_MAX);
  const b = /const BUDGET_UPGRADE = \[([^\]]*)\]/.exec(careerSrc);
  assert.equal(b[1].split(",").length, L.BUDGET_LVL_MAX);
});

test("season.round is moved past every stamped result row", () => {
  const SM = load();
  const mk = (round, results) => SM.migrateCareer({ v: SM.CAREER_V, flavour: "driver", team: "haas", money: 1,
    season: { round, pts: {}, teamPts: {}, driverCodes: {} }, results });
  for (const round of ["1", 1.5, -2, 0]) assert.equal(mk(round, [{ r: 0, p: 5, pts: 10 }]).season.round, 1, JSON.stringify(round));
  assert.equal(mk(3, [{ r: 0 }, { r: 1 }]).season.round, 3, "a legit round is kept");
  const once = JSON.stringify(mk(0, [{ r: 2 }]));
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(once))), once, "idempotent");
});

// #11205 s1: sponsorAt and the win tallies sum every row, so a duplicated `r`
// double-paid. The first row per integer round wins; a row without one stays.
test("duplicate result rows for one round migrate to the first row", () => {
  const SM = load();
  const c = SM.migrateCareer({ v: SM.CAREER_V, flavour: "driver", team: "haas", money: 1,
    season: { round: 4, pts: {}, teamPts: {}, driverCodes: {} },
    results: [{ r: 3, p: 5, pts: 10 }, { r: 3, p: 1, pts: 10 }] });
  assert.equal(c.results.length, 1);
  assert.equal(c.results[0].p, 5, "the first row wins");
  // What sponsorAt's points kind sums over the window.
  assert.equal(c.results.filter((r) => r.r === 3).reduce((s, r) => s + r.pts, 0), 10);
  const once = JSON.stringify(c);
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(once))), once, "idempotent");
});

test("large imported ledgers deduplicate normalized rounds without rescanning earlier rows", () => {
  const SM = load();
  // Count stamp reads instead of timing the VM on a shared runner.
  let reads = 0;
  const results = Array.from({ length: 256 }, (_, i) => {
    let stamp = String(i);
    return { get r() { reads++; return stamp; }, set r(value) { stamp = value; }, p: 1 };
  });
  results.push({ p: 3 }, { r: 0, p: 2 }, { p: 4 }, { r: "255", p: 5 });
  const c = SM.migrateCareer({ v: SM.CAREER_V, results });
  assert.ok(reads < results.length * 16, `expected linear stamp reads, got ${reads}`);
  assert.equal(c.results.length, 258);
  assert.equal(c.season.round, 256);
  assert.deepEqual(c.results.slice(-3), [{ r: 255, p: 1 }, { p: 3 }, { p: 4 }]);
  assert.equal(c.results[0].p, 1);
});

test("offers and team off Teams.LIST are dropped / defaulted", () => {
  const SM = load();
  const base = { v: SM.CAREER_V, flavour: "driver", team: "haas", money: 1 };
  const c = SM.migrateCareer({ ...base, offers: [{ teamId: "sauber" }, { teamId: "haas" }, { team: "haas" }] });
  assert.deepEqual(c.offers.map((o) => o.teamId), ["haas"]);
  assert.equal(SM.migrateCareer({ ...base, team: "sauber" }).team, "haas", "driver");
  assert.equal(SM.migrateCareer({ ...base, flavour: "myteam", team: "sauber" }).team, "custom", "myteam");
  const once = JSON.stringify(c);
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(once))), once, "idempotent");
});

// Hostile paidSponsors: settleSponsor treats any matching idx as already paid
// (career.js), so junk like {idx:0} permanently blocks MY TEAM sponsor pay.
// Bound = career.js CAL_MAX / min SPONSOR_KINDS.window (≤16 windows/season).
// Bryce: poisoned ledgers load with junk DROPPED, not refused.
test("paidSponsors keeps only small non-negative integer window ids", () => {
  const SM = load();
  const careerSrc = fs.readFileSync(path.join(ROOT, "js/career/career.js"), "utf8");
  const calMax = Number(/const CAL_MAX = (\d+);/.exec(careerSrc)?.[1]);
  const kinds = /const SPONSOR_KINDS = \[([\s\S]*?)\n\];/.exec(careerSrc)?.[1] || "";
  const minW = Math.min(...[...kinds.matchAll(/window:\s*(\d+)/g)].map((m) => Number(m[1])));
  const max = Math.ceil(calMax / minW);
  const base = { v: SM.CAREER_V, flavour: "myteam", team: "custom", money: 100 };
  const junk = ["x", null, { idx: 0 }, 1.5, -1, 1e9];
  const poisoned = SM.migrateCareer(Object.assign({}, base, {
    paidSponsors: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, ...junk, 0, 3],
  }));
  // Behavior first: old migrate kept the array wrapper and left junk in place.
  const ledger = JSON.parse(JSON.stringify(poisoned.paidSponsors));
  const junkLeft = junk.filter((bad) => ledger.some((id) => Object.is(id, bad)
    || JSON.stringify(id) === JSON.stringify(bad)));
  assert.deepEqual(junkLeft, [], 'junk must not survive migrate (poisoned ledger drops, not refused)');
  assert.deepEqual(ledger, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    "duplicates collapsed; honest ids kept; settleSponsor can pay unpaid windows");
  assert.equal(SM.migrateCareer(Object.assign({}, base, { paidSponsors: "nope" })).paidSponsors.length, 0);
  const honest = [0, 2, 5];
  const kept = SM.migrateCareer(Object.assign({}, base, { paidSponsors: honest.slice() }));
  assert.deepEqual(JSON.parse(JSON.stringify(kept.paidSponsors)), honest,
    "honest ledger round-trips unchanged");
  const once = JSON.stringify(kept);
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(once))), once, "idempotent");
  const flooded = SM.migrateCareer(Object.assign({}, base, {
    paidSponsors: Array.from({ length: max + 8 }, (_, i) => i),
  }));
  assert.equal(flooded.paidSponsors.length, max, "length capped at max windows/season");
  assert.equal(SM.LIMITS.PAID_SPONSORS_MAX, max, "LIMITS.PAID_SPONSORS_MAX = CAL_MAX/min window");
});

// #6327: `finiteNumber(year) | 0` wrapped 3e9 to -1294967296.
test("year and year0 clamp to the supported range instead of wrapping", () => {
  const SM = load();
  const { YEAR_MIN, YEAR_MAX } = SM.LIMITS;
  const big = SM.migrateCareer({ v: 2, year: 3e9, year0: 3e9, sponsorPicks: { "2027:3": 1 } });
  assert.equal(big.year, YEAR_MAX);
  assert.equal(big.year0, YEAR_MAX);
  assert.deepEqual(JSON.parse(JSON.stringify(big.sponsorPicks)), { "2027:3": 1 }, "sponsor history kept");
  const low = SM.migrateCareer({ v: 2, year: -3e9, year0: -5 });
  assert.equal(low.year, YEAR_MIN);
  assert.equal(low.year0, YEAR_MIN);
  const ok = SM.migrateCareer({ v: 2, year: 2031, year0: 2026 });
  assert.equal(ok.year, 2031, "a valid year is untouched");
  assert.equal(ok.year0, 2026, "a valid year0 is untouched");
  const none = SM.migrateCareer({ v: 2, year: "x" });
  assert.equal(none.year, 2026, "junk reads as the first season");
  assert.equal("year0" in none, false, "an absent year0 stays absent (reads as 2026)");
  assert.equal("year0" in SM.migrateCareer({ v: 2, year0: "x" }), false, "a junk year0 is dropped");
});

test("cloneJson preserves null, clones nested plain JSON, and stringifies Dates", () => {
  const SM = load();
  assert.equal(SM.cloneJson(null), null);
  const nested = { a: 1, b: { c: [2, 3] } };
  const copy = SM.cloneJson(nested);
  assert.notEqual(copy, nested);
  assert.deepEqual(copy, nested);
  copy.b.c.push(4);
  assert.deepEqual(nested.b.c, [2, 3]);
  const when = new Date("2020-06-15T12:00:00.000Z");
  assert.deepEqual(SM.cloneJson({ when }), { when: when.toJSON() });
});

test("cloneJson rejects undefined like a JSON round-trip", () => {
  assert.throws(() => load().cloneJson(undefined));
});

// Recorded 2026-12-06 on tip c3f7fa75. The season-id filter keeps 48, drops 49 and a space.
test("SEASON_ID_RE keeps a 48-character id and drops length 49 and a space", () => {
  const SM = load();
  const id48 = "A".repeat(48);
  const id49 = "B".repeat(49);
  const spaced = "has space";
  assert.deepEqual([id48, id49, spaced].map((id) => SM.SEASON_ID_RE.test(id)), [true, false, false]);
  assert.deepEqual([id48, id49, spaced].map((id) => SM.SEASON_FIELDS.you.clean(id)), [id48, undefined, undefined]);
  assert.deepEqual([id48, id49, spaced].map((id) => SM.SEASON_FIELDS.lastFl.clean(id)), [id48, undefined, undefined]);
});

// #9049 A1: summed tallies cap like remapPoints, so a JSON round-trip cannot turn
// Infinity into null and then 0; roster contract years clamp like cleanDeal's.
test("#9049 A1 migrating twice across a JSON round-trip gives an equal save", () => {
  const SM = load();
  const m = SM.migrateCareer({ v: 2, history: [{ pts: 1e308, wins: 1e308 }, { pts: 1e308, wins: 1e308 }],
    results: [{ r: 0, p: 1, pts: 1e308 }], roster: [{ name: "A", code: "AAA", salary: 1, left: 1e308 }] });
  assert.equal(m.tally.pts, Number.MAX_VALUE);
  assert.equal(m.tally.wins, Number.MAX_VALUE);
  assert.equal(m.roster[0].left, SM.LIMITS.YEARS_MAX);
  const json = JSON.stringify(m);
  assert.equal(JSON.stringify(SM.migrateCareer(JSON.parse(json))), json);
});

// #11820 S2/S3: digit-string legacy numbers keep their value (as roundMap/numMap
// do), and a non-string ended.reason never survives as an array.
test("#11820: digit-string round and driver.num coerce; array ended.reason is dropped", () => {
  const SM = load();
  assert.equal(SM.remapPoints({ round: "7", pts: { a: 1 } }).round, 7);
  assert.equal(SM.remapPoints({ round: true, pts: {} }).round, 0, "a boolean is not a round");
  assert.equal(SM.remapPoints({ round: "x", pts: {} }).round, 0);
  const num = (v) => SM.migrateCareer(Object.assign(RUNG_INPUTS.v1(), { driver: { num: v } })).driver.num;
  assert.equal(num("7"), 7);
  assert.equal(num(7.9), 7);
  assert.equal(num(null), 99);
  assert.equal(num(""), 99);
  assert.equal(num(false), 99);
  assert.equal(num("abc"), 99);
  const ended = SM.migrateCareer(Object.assign(RUNG_INPUTS.v1(), { ended: { reason: ["cap"], year: 2030 } })).ended;
  assert.ok(ended === undefined || typeof ended.reason === "string", "ended.reason is a string or ended is absent");
  assert.equal(ended, undefined);
  assert.equal(JSON.stringify(SM.migrateCareer(Object.assign(RUNG_INPUTS.v1(), { ended: { reason: "cap", year: 2030 } })).ended),
    '{"reason":"cap","year":2030}');
});

// #11948 D1: an AI parts bag is save input like the player's own parts.
test("aiParts: unknown ids, a non-array owned and junk bags migrate to clean bags", () => {
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, String, isFinite, console,
    Teams: { LIST: [{ id: "haas", drivers: [{ code: "AAA" }, { code: "BBB" }] }] },
    Parts: { CATALOG: [{ id: "engine", options: [{ id: "std" }, { id: "turbo" }] }] },
  });
  seedSaveMigrate(ctx);
  const SM = vm.runInContext("SaveMigrate", ctx);
  const c = SM.migrateCareer({ v: SM.CAREER_V, flavour: "driver", team: "haas", aiParts: {
    ferrari: { owned: ["turbo", "future-part", "turbo", 7], fitted: { engine: "future-part", wings: "turbo" }, shelved: { engine: "nope" } },
    mclaren: { owned: "turbo", fitted: { engine: "turbo" } },
    williams: { owned: { 0: "turbo" }, fitted: [1] },
    sauber: "junk", alpine: null, rb: [],
  } });
  assert.deepEqual(JSON.parse(JSON.stringify(c.aiParts)), {
    ferrari: { owned: ["turbo"], fitted: null },
    mclaren: { owned: [], fitted: { engine: "turbo" } },
    williams: { owned: [], fitted: null },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(SM.migrateCareer(JSON.parse(JSON.stringify(c))).aiParts)),
    JSON.parse(JSON.stringify(c.aiParts)), "idempotent");
});

test("#13592 rivalHeat/mateRel/rivalHeatId: absent stays absent, junk clamps, no CAREER_V rung, idempotent", () => {
  const SM = load();
  const old = SM.migrateCareer(populatedCareerBody({ v: 5 }));
  assert.equal(old.v, SM.CAREER_V, "no rung: an older build still opens the save");
  assert.ok(!("rivalHeat" in old) && !("mateRel" in old) && !("rivalHeatId" in old),
    "absent stays absent (legacy bytes round-trip); readers take absent as 0");
  const junk = SM.migrateCareer(populatedCareerBody({ v: 5, rivalHeat: 900, mateRel: "-7", rivalHeatId: 4 }));
  assert.equal(junk.rivalHeat, 50, "clamped to CareerMedia's +50");
  assert.equal(junk.mateRel, -7, "a digit string coerces");
  assert.equal(junk.rivalHeatId, null);
  const kept = SM.migrateCareer(populatedCareerBody({ v: 5, rivalHeat: -12, rivalHeatId: "ferrari:0" }));
  assert.equal(kept.rivalHeat, -12);
  assert.equal(kept.rivalHeatId, "ferrari:0");
  const again = SM.migrateCareer(JSON.parse(JSON.stringify(kept)));
  assert.deepEqual([again.rivalHeat, again.mateRel, again.rivalHeatId], [-12, undefined, "ferrari:0"], "idempotent");
});

// #14980: a stale cached shell opening a save the current build wrote at the SAME version. The version gate
// passes, migrateCareer filters the unknown team in memory, and the boot's persistMigrations() wrote that
// filtered shape back: the player was moved to Haas on disk and an updated build could not bring the team back.
function bootCareer(raw, extraTeam, extraPart) {
  const disk = new Map([["apex26.career.driver.0", raw], ["apex26.careerSlot", JSON.stringify("driver:0")]]);
  const ctx = vm.createContext({
    Math, JSON, Object, Array, Number, String, Date, Set, Map, Promise, isNaN, isFinite, parseInt, console,
    setTimeout, clearTimeout, queueMicrotask, window: { addEventListener() {} }, Log: { info() {}, warn() {} },
    localStorage: { get length() { return disk.size; }, key: (i) => [...disk.keys()][i] ?? null, getItem: (k) => disk.get(k) ?? null,
      setItem: (k, v) => disk.set(k, String(v)), removeItem: (k) => disk.delete(k) },
    Teams: { POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], isReal: () => true,
      LIST: [{ id: "haas", tier: 4, stats: {}, drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] }] },
    Tracks: { LIST: [{ id: "a" }], SEASON: [{ id: "a" }], seasonIndex: () => 0 },
    Parts: { CATALOG: [{ id: "engine", options: [{ id: "stock" }] }], DEFAULTS: { engine: "stock" }, getFactorySetup: () => ({}), getCost: () => 0 },
  });
  if (extraTeam) ctx.Teams.LIST.push({ ...ctx.Teams.LIST[0], id: extraTeam });
  if (extraPart) ctx.Parts.CATALOG[0].options.push({ id: extraPart });
  seedSaveMigrate(ctx);
  for (const file of ["js/core/save-schema-registry.js", "js/core/store.js", "js/core/hash32.js", "js/core/mat4.js", "js/data/driver-ratings.js",
    "js/career/career-planning.js", "js/career/career-market.js", "js/career/career.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: path.join(ROOT, file) });
  return { Career: vm.runInContext("Career", ctx), disk, V: vm.runInContext("SaveMigrate.CAREER_V", ctx) };
}
test("a stale build keeps a pending offer from a team it does not know for the next build", () => {
  const key = "apex26.career.driver.0", { V } = bootCareer("null");
  const offers = [{ teamId: "haas", years: 1, salary: 250 }, { teamId: "newteam27", years: 2, salary: 400 }];
  const raw = JSON.stringify({ v: V, flavour: "driver", team: "haas", year: 2027, season: { round: 0 }, deal: { left: 0 }, offers });
  const boot = (bytes, team) => {
    const h = bootCareer(bytes, team);
    h.Career.persistMigrations();
    return { bytes: h.disk.get(key), ids: Array.from(h.Career.offers(), (o) => o.teamId) };
  };
  const newer = boot(raw, "newteam27"), stale = boot(newer.bytes);
  assert.notEqual(newer.bytes, raw, "known offers still allow automatic migration");
  assert.deepEqual(newer.ids, ["haas", "newteam27"]);
  assert.deepEqual(stale.ids, ["haas"]);
  assert.deepEqual(boot(stale.bytes, "newteam27").ids, newer.ids);
  assert.deepEqual(JSON.parse(stale.bytes).kept, { offers: [{ teamId: "newteam27", years: 2, salary: 400 }] }, "the stale build carries it");
});
test("a current-version save naming an unknown team is not rewritten at boot (#14980); an unknown part is kept in it (#16165)", () => {
  const { V } = bootCareer("null");
  const body = (extra) => JSON.stringify({ ...populatedCareerBody({ v: V }), team: "haas", owned: [], fitted: {}, ...extra }, null, 1);
  {
    const raw = body({ team: "newteam27" }), h = bootCareer(raw);
    const c = h.Career.persistMigrations();
    assert.equal(c.team, "haas", "the session still plays a team this build knows");
    assert.equal(h.disk.get("apex26.career.driver.0"), raw, "disk bytes unchanged");
  }
  for (const extra of [{ owned: ["stock", "part-from-2027"] }, { fitted: { engine: "part-from-2027" } }]) {
    const h = bootCareer(body(extra));
    h.Career.persistMigrations();
    const saved = h.disk.get("apex26.career.driver.0");
    assert.ok(JSON.stringify(JSON.parse(saved).kept).includes("part-from-2027"), "the id is still on disk: " + saved);
  }
  // Leaving the slot untouched (picking another career) is housekeeping, not the player's change.
  const away = bootCareer(body({ team: "newteam27" })), kept = away.disk.get("apex26.career.driver.0");
  away.disk.set("apex26.career.driver.1", body({}));
  away.Career.persistMigrations();
  away.Career.selectSlot("driver", 1);
  assert.equal(away.Career.slot().i, 1);
  assert.equal(away.disk.get("apex26.career.driver.0"), kept, "a slot switch leaves the foreign save's bytes alone");
  // Control: a save this build fully knows IS normalised on disk by the same boot step.
  const raw = body({ owned: ["stock"] }), h = bootCareer(raw);
  h.Career.persistMigrations();
  assert.notEqual(h.disk.get("apex26.career.driver.0"), raw);
  assert.equal(JSON.parse(h.disk.get("apex26.career.driver.0")).team, "haas");
});

// #16044 V1: only automatic writes were held back, so the first upgrade or race wrote the filtered career for good.
test("#16044 V1: a player's own save never overwrites a career a newer build wrote", () => {
  const { V } = bootCareer("null"), key = "apex26.career.driver.0";
  const body = (extra) => JSON.stringify({ ...populatedCareerBody({ v: V }), team: "haas", owned: [], fitted: {}, aiParts: {}, ...extra }, null, 1);
  for (const extra of [{ team: "newteam27" }]) {
    const raw = body(extra), label = JSON.stringify(extra), h = bootCareer(raw);
    const c = h.Career.persistMigrations();
    h.Career.engage(true);
    c.money += 1;
    h.Career.save();
    assert.equal(h.disk.get(key), raw, "stored bytes unchanged: " + label);
    assert.equal(h.Career.newerSave(), true, label);
    assert.deepEqual({ ...h.Career.saveStatus() }, { ok: false, durable: false, reason: "newer-version" });
    const money = h.Career.data().money;
    assert.equal(h.Career.grant(500), null, "a decision is put back, not half kept");
    assert.equal(h.Career.data().money, money);
    assert.equal(h.Career.start({ flavour: "driver", slot: 0, teamId: "haas" }), null, "a new career may not take the slot");
    assert.equal(h.disk.get(key), raw);
    // A refused save must not lock the player into this slot.
    assert.equal(h.Career.selectSlot("driver", 1).ok, true);
    assert.equal(h.disk.get(key), raw);
  }
  // Control: a career this build knows whole still saves.
  const h = bootCareer(body({ owned: ["stock"] }));
  h.Career.persistMigrations().money = 4321;
  assert.equal(h.Career.newerSave(), false);
  h.Career.save();
  assert.equal(h.Career.saveStatus().ok, true);
  assert.equal(JSON.parse(h.disk.get(key)).money, 4321);
});

// #16165: what this build cannot name is carried in `career.kept` and put back, so nothing is locked and nothing is lost.
const PART = "part-from-2027", TEAM = "newteam27", SLOT0 = "apex26.career.driver.0";
const plain = (v) => JSON.parse(JSON.stringify(v));
const keptBody = (extra) => JSON.stringify({ ...populatedCareerBody({ v: bootCareer("null").V }), team: "haas", owned: [], fitted: {}, aiParts: {}, offers: [], ...extra });
/** One session of a build: boot, change the career, save. Returns the career and the bytes it left. */
function session(bytes, { knows = false, play } = {}) {
  const h = bootCareer(bytes, knows ? TEAM : null, knows ? PART : null);
  const c = h.Career.persistMigrations();
  h.Career.engage(true);
  if (play) play(c, h.Career);
  h.Career.save();
  assert.deepEqual({ ...h.Career.saveStatus() }, { ok: true, durable: true, reason: null });
  assert.equal(h.Career.newerSave(), false);
  return { c: plain(h.Career.data()), bytes: h.disk.get(SLOT0), Career: h.Career };
}
const UNKNOWN = {
  owned: [{ owned: ["stock", PART] }, (c) => c.owned.includes(PART)],
  fitted: [{ fitted: { engine: PART } }, (c) => c.fitted.engine === PART],
  "rival owned": [{ aiParts: { haas: { owned: [PART], fitted: null } } }, (c) => c.aiParts.haas.owned.includes(PART)],
  "rival fitted": [{ aiParts: { haas: { owned: [], fitted: { engine: PART } } } }, (c) => c.aiParts.haas.fitted?.engine === PART],
  "rival shelved": [{ aiParts: { haas: { owned: [], fitted: null, shelved: { engine: PART } } } }, (c) => c.aiParts.haas.shelved?.engine === PART],
  offer: [{ offers: [{ teamId: "haas", years: 1, salary: 5 }, { teamId: TEAM, years: 2, salary: 9 }] },
    (c) => c.offers.some((o) => o.teamId === TEAM && o.years === 2 && o.salary === 9)],
};

test("#16165: an unknown part or offer saves normally, and the build that knows it gets it back with the money", () => {
  for (const [name, [extra, has]] of Object.entries(UNKNOWN)) {
    const old = session(keptBody(extra), { play: (c) => { c.money = 4321; } });
    assert.equal(has(old.c), false, name + ": this build does not play an id it cannot name");
    const back = session(old.bytes, { knows: true });
    assert.equal(has(back.c), true, name + ": restored");
    assert.equal(back.c.money, 4321, name);
    assert.equal("kept" in back.c, false, name + ": nothing left to keep");
  }
});

test("#16165: a part fitted since then wins over the kept one, and stays the winner", () => {
  const old = session(keptBody({ owned: ["stock", PART], fitted: { engine: PART } }), { play: (c) => { c.fitted = { ...c.fitted, engine: "stock" }; } });
  const back = session(old.bytes, { knows: true });
  assert.equal(back.c.fitted.engine, "stock");
  assert.ok(back.c.owned.includes(PART), "the research is still owned");
  // Seen by the old build again first, with the choice then cleared: the kept fit is gone for good.
  const again = session(session(old.bytes).bytes, { play: (c) => { delete c.fitted.engine; } });
  assert.equal(session(again.bytes, { knows: true }).c.fitted.engine, undefined);
  const rival = session(keptBody(UNKNOWN["rival fitted"][0]), { play: (c) => { c.aiParts.haas.fitted = { engine: "stock" }; } });
  assert.equal(session(rival.bytes, { knows: true }).c.aiParts.haas.fitted.engine, "stock");
});

test("#16165: a never-known id survives ten load and save rounds without growing the save", () => {
  const all = { owned: ["stock", PART, PART], fitted: { engine: PART, wing27: "w1" }, offers: UNKNOWN.offer[0].offers,
    aiParts: { haas: { owned: [PART], fitted: { engine: PART }, shelved: { engine: PART } } } };
  const first = session(keptBody(all)).bytes;
  let bytes = first;
  for (let i = 0; i < 10; i++) bytes = session(bytes).bytes;
  assert.equal(bytes, first);
  assert.deepEqual(JSON.parse(bytes).kept, { owned: [PART], fitted: { engine: PART, wing27: "w1" },
    aiParts: { haas: { owned: [PART], fitted: { engine: PART }, shelved: { engine: PART } } }, offers: [{ teamId: TEAM, years: 2, salary: 9 }] });
});

test("#16165: signing a deal ends the kept offers; re-signing with the same team leaves the kept parts", () => {
  const old = session(keptBody({ ...UNKNOWN.offer[0], owned: [PART] }));
  assert.deepEqual(Object.keys(old.c.kept).sort(), ["offers", "owned"]);
  assert.ok(old.Career.acceptOffer(0), "the known offer is signed");
  assert.deepEqual(plain(old.Career.data().kept), { owned: [PART] });
  const stale = plain(old.Career.data());
  load().dropKept(stale, "owned", "fitted");   // what acceptOffer does on a move
  assert.equal("kept" in stale, false, "an emptied record leaves the save");
});

test("#16362 m2: a move through acceptOffer leaves the old team's unknown parts behind for good", () => {
  const opened = (bytes, part) => { const h = bootCareer(bytes, "rival", part); h.Career.persistMigrations(); h.Career.engage(true); return h; };
  const signed = (teamId) => {
    const old = opened(keptBody({ owned: ["stock", PART], fitted: { engine: PART }, offers: [{ teamId, years: 1, salary: 5 }] }));
    assert.deepEqual(plain(old.Career.data().kept), { owned: [PART], fitted: { engine: PART } });
    assert.ok(old.Career.acceptOffer(0), teamId + ": signed");
    assert.equal(old.Career.data().team, teamId);
    return plain(opened(old.disk.get(SLOT0), PART).Career.data());   // the newer build, which knows the part
  };
  const moved = signed("rival"), stayed = signed("haas");
  assert.deepEqual([moved.owned, moved.fitted], [["stock"], { engine: "stock" }], "the old team keeps its research");
  assert.deepEqual([stayed.owned, stayed.fitted], [["stock", PART], { engine: PART }], "control: re-signing keeps it");
});

test("#16165: a damaged kept record is cleaned, never trusted", () => {
  for (const kept of ["x", 7, [], null, { owned: "x", fitted: [], aiParts: 3, offers: {} },
    { owned: [null, 5, "", "x".repeat(65)], fitted: { engine: {} }, aiParts: { haas: null }, offers: [null, {}, { teamId: 4 }] }])
    assert.equal("kept" in session(keptBody({ kept })).c, false, JSON.stringify(kept));
  const many = session(keptBody({ owned: Array.from({ length: 2000 }, (_, i) => "p" + i) }));
  assert.equal(many.c.kept.owned.length, 256);
});

test("#16165: unknown keys at the top level and in deal, offers, obj and results survive a load", () => {
  const n = { n27: { a: [1] } };
  const c = session(keptBody({ ...n, deal: { left: 1, years: 1, salary: 1, bonusPt: 0, ...n }, offers: [{ teamId: "haas", years: 1, salary: 5, ...n }],
    obj: { type: "finish", value: 3, ...n }, results: [{ r: 0, p: 4, pts: 12, ...n }] })).c;
  for (const [name, o] of Object.entries({ top: c, deal: c.deal, offer: c.offers[0], obj: c.obj, result: c.results[0] }))
    assert.deepEqual(o.n27, n.n27, name);
});

test("#14982: a roster row without a string name and code is no hire; a named row keeps its number", () => {
  const roster = (rows) => JSON.parse(JSON.stringify(load().migrateCareer({ flavour: "myteam", roster: rows }).roster));
  assert.deepEqual(roster([{}]), []);
  assert.deepEqual(roster([{ name: "Sam" }, { code: "OKO" }, { name: 7, code: "OKO" }, { name: "", code: "" }]), []);
  const sam = { name: "Sam Okonkwo", code: "OKO", num: 18, tier: 3, salary: 18, left: 1, pending: null };
  assert.deepEqual(roster([{}, sam]), [sam], "a real hire behind a junk row is kept whole");
  assert.equal(roster([{ name: "Sam", code: "OKO", num: "x" }])[0].num, 0);
});

test("#14982: preseason numbers are numbers or null, so the contract sheet's delta.toFixed() cannot throw", () => {
  const clean = (preseason) => JSON.parse(JSON.stringify(load().migrateCareer({ flavour: "driver", preseason }).preseason));
  const ran = { year: 2029, track: "monza", last: 82, now: 81.5, delta: -0.5, verdict: "faster" };
  assert.deepEqual(clean(ran), ran, "the shape notePreseason writes is unchanged");
  const level = { ...ran, now: 82, delta: 0, verdict: "level" };
  assert.deepEqual(clean(level), level, "a real 0 stays 0");
  for (const none of [{ ...ran, last: null, delta: null, verdict: "no-reference" },
    { ...ran, now: null, delta: null, verdict: "no-lap" }]) assert.deepEqual(clean(none), none);
  for (const junk of ["oops", "", null, true, {}, []]) assert.equal(clean({ ...ran, delta: junk }).delta, null, JSON.stringify(junk));
  assert.equal(clean({ ...ran, now: "oops" }).now, null);
  for (const junk of ["oops", 7, [ran]]) assert.equal(clean(junk), null);
  assert.equal("preseason" in load().migrateCareer({ flavour: "driver" }), false, "an untested winter gains no key");
});

test("#16298: newerBuild is a higher version or, at this version, a team this build lacks", () => {
  const ctx = vm.createContext({ Teams: { LIST: [{ id: "haas", drivers: [{}, {}] }] } });
  seedSaveMigrate(ctx);
  const SM = vm.runInContext("SaveMigrate", ctx), V = SM.CAREER_V;
  assert.equal(SM.newerBuild({ v: V + 1, team: "haas" }), true);
  assert.equal(SM.newerBuild({ v: V, team: "newteam" }), true);
  for (const raw of [null, { v: V, team: "haas" }, { v: V - 1, team: "newteam" }, { v: "x", team: "newteam" },
    { v: V, team: "custom" }, { v: V, team: "legends" }]) assert.equal(SM.newerBuild(raw), false, JSON.stringify(raw));
  ctx.Teams.LIST.length = 0;
  assert.equal(SM.newerBuild({ v: V, team: "haas" }), false, "an empty team list proves nothing");
});
