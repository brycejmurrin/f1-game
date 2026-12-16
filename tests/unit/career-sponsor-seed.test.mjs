/* career-sponsor-seed.test.mjs — #12465 L1: keepClosedSponsors(c) draws each
 * sponsor window's kind from c's OWN seed.
 *
 * adoptCalendar() runs on a slot being loaded while `career` still holds the one
 * being left, so a sponsorKind keyed on the live career's seed tiles the loaded
 * save's windows wrong and keeps (or drops) the wrong paid sponsors. The path is
 * gated by CareerPlanning.protect() today (a frozen module), so the sandbox loads
 * career.js without career-planning.js: adoptCalendar's own `typeof` fallback then
 * carries a career whose seed differs from the live one through the slot switch.
 *
 * Run: node --test tests/unit/career-sponsor-seed.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const IDS = Array.from({ length: 24 }, (_, i) => "t" + i);

function boot() {
  const disk = new Map();
  const ctx = vm.createContext({ I18n: i18nStub(),
    Math, JSON, Object, Array, String, Number, Date, Set, Map, Promise,
    isNaN, isFinite, parseInt, console, queueMicrotask, setTimeout, clearTimeout,
    localStorage: {
      getItem: (k) => (disk.has(k) ? disk.get(k) : null),
      removeItem: (k) => disk.delete(k),
      setItem: (k, v) => disk.set(k, String(v)),
    },
    window: { addEventListener() {} },
    Log: { warn() {}, info() {} },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      isReal: (t) => !!t && !t.custom && !t.legends,
      LIST: [
        { id: "haas", tier: 4, stats: {}, drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] },
        { id: "sauber", tier: 3, stats: {}, drivers: [{ name: "C", code: "CCC", num: 3 }, { name: "D", code: "DDD", num: 4 }] },
      ],
    },
    Tracks: { LIST: IDS.map((id) => ({ id })), SEASON: IDS.map((id) => ({ id })), seasonIndex: () => 0 },
    Parts: { CATALOG: [], getFactorySetup: () => ({}), getCost: () => 0 },
  });
  for (const f of ["js/core/hash32.js", "js/core/mat4.js", "js/data/driver-ratings.js", "js/career/save-migrate.js",
    "js/core/store.js", "js/career/team-identity.js", "js/career/career-market.js", "js/career/career.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return { Career: vm.runInContext("Career", ctx) };
}

// The windows keepClosedSponsors closes, computed from `seed` alone (no picks,
// calendar of `rounds`): the tiling sponsorSlot and sponsorCut define.
function closedBy(Career, seed, year, round, rounds) {
  const K = Career.SPONSOR_KINDS, closed = [];
  for (let start = 0, idx = 0; start < round; idx++) {
    const kind = K[Math.min(Math.floor(Career.hash(seed, year, "spon", idx) * K.length), K.length - 1)];
    const cut = Math.min(kind.window, Math.max(1, Math.min(kind.window, rounds - start)));
    if (start + cut <= round) closed.push(idx);
    start += kind.window;
  }
  return closed;
}

test("adoptCalendar keeps the paid sponsors the loaded save's own seed closes, not the live career's (#12465 L1)", () => {
  const { Career } = boot();
  const ROUND = 13, PAID = [0, 1, 2, 3, 4];
  const year = 2026;
  // Two seeds whose window tilings close different sponsors by ROUND, so the test
  // tells the two keys apart.
  let seedA = 7, seedB = 8;
  while (JSON.stringify(closedBy(Career, seedA, year, ROUND, IDS.length)) ===
         JSON.stringify(closedBy(Career, seedB, year, ROUND, IDS.length))) seedB++;

  // Slot 1: seed B, mid-season, a stamped calendar with one circuit this build lacks.
  assert.ok(Career.start({ flavour: "driver", teamId: "haas", seed: seedB, slot: 1 }));
  const b = Career.data();
  assert.equal(b.year, year);
  b.season.calIds = [...IDS, "gone"];
  b.season.round = ROUND;
  b.paidSponsors = PAID.slice();
  Career.save();
  assert.equal(Career.saveStatus().durable, true);

  // Slot 0: the live career, seed A.
  assert.ok(Career.start({ flavour: "driver", teamId: "haas", seed: seedA, slot: 0 }));
  assert.equal(Career.slot().i, 0);
  assert.equal(Career.data().seed, seedA);

  assert.equal(Career.selectSlot("driver", 1).ok, true);
  const c = Career.data();
  assert.equal(c.seed, seedB);
  assert.deepEqual(c.season.calIds, IDS, "the missing circuit was dropped, so adoption ran");
  assert.equal(c.season.round, ROUND);
  const want = closedBy(Career, seedB, year, ROUND, IDS.length).filter((i) => PAID.includes(i));
  assert.deepEqual([...c.paidSponsors], want, "paid sponsors follow c.seed");
});
