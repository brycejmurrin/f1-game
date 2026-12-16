/* career-used-count.test.mjs — #12468 P1: Career.usedCount counts occupied slots
 * without the read, clone and migrate that Career.slots() runs per slot, and agrees
 * with slots()' used count on every kind of slot (live, saved, empty, damaged, newer).
 *
 * Run: node --test tests/unit/career-used-count.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function save(flavour) {
  return {
    v: 1, flavour, year: 2026, money: 500, rep: 30, seat: 0,
    driver: { name: "A", code: "YOU", num: 99 }, seed: 1, team: "haas",
    season: { round: 1, pts: {}, teamPts: {}, driverCodes: {} },
    owned: [], fitted: {}, results: [], history: [], dev: {}, tdev: {},
    seats: {}, offers: [], obj: null, budgetLvl: 0, facility: 0,
    moves: [], paidSponsors: [], deal: { salary: 0, bonusPt: 0 },
  };
}

function load(disk) {
  const team = { id: "haas", tier: 4, stats: {},
    drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, Set, Map, Promise,
    isNaN, isFinite, parseInt, console, setTimeout, clearTimeout, queueMicrotask,
    localStorage: {
      getItem: (k) => (disk.has(k) ? disk.get(k) : null),
      setItem: (k, v) => disk.set(k, String(v)),
      removeItem: (k) => { disk.delete(k); },
    },
    window: { addEventListener() {} },
    Log: { warn() {}, info() {} },
    Teams: { POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], LIST: [team], isReal: () => true },
    Tracks: { LIST: [{ id: "a" }], SEASON: [{ id: "a" }], seasonIndex: () => 0 },
    Parts: { CATALOG: [], getFactorySetup: () => ({}), getCost: () => 0 },
  });
  for (const f of ["js/core/hash32.js", "js/core/mat4.js", "js/data/driver-ratings.js", "js/career/save-migrate.js",
    "js/core/store.js", "js/career/career-planning.js", "js/career/career-market.js", "js/career/career.js",
    "js/career/season-cal.js"])
    // `var` so the test can swap the frozen SaveMigrate for a spying copy.
    vm.runInContext(readFileSync(join(ROOT, f), "utf8").replace(/^const SaveMigrate =/m, "var SaveMigrate ="), ctx,
      { filename: absSrc(f) });
  return { Career: vm.runInContext("Career", ctx), ctx };
}

test("#12468 P1: usedCount equals slots()' used count and never clones a save", () => {
  const disk = new Map([
    ["apex26.careerSlot", JSON.stringify("driver:0")],
    ["apex26.career.driver.0", JSON.stringify(save("driver"))],   // live
    ["apex26.career.driver.2", JSON.stringify(save("driver"))],   // saved
    ["apex26.career.myteam.1", JSON.stringify("junk")],           // damaged: occupied
    ["apex26.career.myteam.2", JSON.stringify({ ...save("myteam"), v: 999 })],   // newer: occupied
  ]);
  const { Career, ctx } = load(disk);
  Career.load();
  assert.ok(Career.active(), "precondition: driver slot 0 is live");
  const used = (fl) => Career.slots(fl).filter((s) => s.used).length;
  const expected = { all: used(), driver: used("driver"), myteam: used("myteam") };
  assert.deepEqual(expected, { all: 4, driver: 2, myteam: 2 }, "precondition: slots() sees every kind of occupied slot");

  const real = ctx.SaveMigrate;
  let clones = 0;
  ctx.SaveMigrate = { ...real, cloneJson: (v) => { clones++; return real.cloneJson(v); } };
  try {
    assert.equal(Career.usedCount(), expected.all);
    assert.equal(Career.usedCount("driver"), expected.driver);
    assert.equal(Career.usedCount("myteam"), expected.myteam);
    assert.equal(clones, 0, "usedCount reads occupancy only: no clone, no migrate");
    used();
    assert.ok(clones > 0, "the spy sees slots()' per-slot clone");
  } finally { ctx.SaveMigrate = real; }
});

test("#12468 P1: with no careers usedCount is 0, as slots() says", () => {
  const { Career } = load(new Map());
  assert.equal(Career.slots().filter((s) => s.used).length, 0);
  assert.equal(Career.usedCount(), 0);
});
