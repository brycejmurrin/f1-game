/* career-retire.test.mjs — the end of a career (#10581).
 *
 * A career ends after Career.CAREER_SEASONS closed seasons, or earlier on
 * Career.retire(). The ending write is the slot's last: save() refuses every
 * later write, so the slot is read-only on disk. A refused ending write puts
 * the career back as it was.
 *
 * career.js is pure rules with no DOM, so it loads whole into a VM with stub
 * GameStore / Teams / Parts, as career-seat-rollover.test.mjs does.
 *
 * Run: node --test tests/unit/career-retire.test.mjs   (test:tooling-fast)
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

function load() {
  const stored = new Map();
  const io = { refuse: false, writes: 0 };
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        set: (k, v) => {
          if (io.refuse) return false;
          io.writes++;
          stored.set(k, v == null ? v : JSON.parse(JSON.stringify(v)));
          return true;
        },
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
    Parts: { getFactorySetup: () => ({}), getCost: () => 1000, CATALOG: [] },
    Tracks: { LIST: [], SEASON: [] },
    DriverRatings: {
      get: (code) => ({ code, pace: 80, craft: 75, awareness: 75, consistency: 75, experience: 50 }),
      overall: () => 80,
      AXES: ["pace", "craft", "awareness", "consistency", "experience"],
    },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  for (const f of ["js/core/mat4.js", "js/career/career-market.js", "js/career/career.js", "js/career/season-cal.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const Career = vm.runInContext("Career", ctx);
  const disk = () => stored.get(Career.slotKey("driver", 0));
  return { Career, io, disk, SaveMigrate: vm.runInContext("SaveMigrate", ctx) };
}

function startDriver(Career) {
  Career.start({ flavour: "driver", teamId: "haas", seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  return Career.data();
}

function closeSeason(Career, c) {
  c.season.round = 24;
  c.results = [{ r: 0, p: 1, pts: 25 }];
  if (c.deal) c.deal.left = 3;   // no winter offers to answer
  return Career.rollover();
}

test("the career ends at the cap: season 5 closes, season 6 never starts", () => {
  const { Career, disk } = load();
  const c = startDriver(Career);
  assert.equal(Career.CAREER_SEASONS, 5);
  for (let y = 1; y < Career.CAREER_SEASONS; y++) {
    assert.ok(closeSeason(Career, c), `season ${y} rolls over`);
    assert.equal(Career.ended(), null, `still running after ${y} seasons`);
    assert.equal(Career.seasonsLeft(), Career.CAREER_SEASONS - y);
  }
  assert.ok(closeSeason(Career, c), "the fifth season still closes and is archived");
  assert.deepEqual({ ...Career.ended() }, { reason: "cap", year: 2030 });
  assert.equal(c.tally.seasons, 5);
  assert.equal(c.history.length, 5);
  assert.deepEqual([...c.offers], [], "no contract offers for a season that will not happen");
  assert.equal(disk().ended.reason, "cap", "the ending write reached the slot");
  assert.equal(Career.seasonsLeft(), 0);

  c.season.round = 24;
  assert.equal(Career.rollover(), null, "a sixth rollover is refused");
  assert.equal(c.tally.seasons, 5);

  const slot = Career.slots("driver")[0];
  assert.equal(slot.ended, "cap");
  assert.equal(slot.seasons, 5, "no season in progress after the cap");
});

test("an early RETIRE ends the career mid-season and seals the slot", () => {
  const { Career, disk } = load();
  const c = startDriver(Career);
  c.results = [{ r: 0, p: 2, pts: 18 }];
  c.season.round = 1;
  assert.equal(Career.retire(), true);
  assert.deepEqual({ ...Career.ended() }, { reason: "retired", year: 2026 });
  assert.equal(disk().ended.reason, "retired");
  assert.equal(Career.retire(), false, "a retired career cannot retire again");
  const slot = Career.slots("driver")[0];
  assert.equal(slot.ended, "retired");
  assert.equal(slot.seasons, 1, "the season it retired in counts: races were run");
});

test("a finished slot is read-only: later writes are refused and disk is unchanged", () => {
  const { Career, io, disk } = load();
  const c = startDriver(Career);
  assert.equal(Career.retire(), true);
  const sealed = JSON.stringify(disk());
  const writes = io.writes;

  c.money += 1e6;
  Career.save();
  assert.equal(Career.saveStatus().ok, false);
  assert.equal(Career.saveStatus().reason, "ended");
  assert.equal(Career.upgradeBudget(), false, "a spend on a finished career is put back");
  Career.save({ migration: true });
  assert.equal(io.writes, writes, "nothing was written after the ending write");
  assert.equal(JSON.stringify(disk()), sealed);

  // Leaving the slot is allowed (it holds nothing newer than disk) and the
  // reloaded slot is still the finished career.
  assert.equal(Career.selectSlot("driver", 1).ok, true);
  assert.equal(Career.selectSlot("driver", 0).ok, true);
  assert.equal(Career.ended().reason, "retired");
  assert.equal(Career.retire(), false);
});

test("a refused ending write puts the career back, still running", () => {
  const { Career, io, disk } = load();
  const c = startDriver(Career);
  io.refuse = true;
  assert.equal(Career.retire(), false);
  assert.equal(Career.ended(), null);
  assert.equal("ended" in c, false, "the in-memory career is restored");
  io.refuse = false;
  assert.equal(disk().ended, undefined);
  assert.equal(Career.retire(), true, "once the store takes writes, RETIRE works");
});

test("migrateCareer keeps a valid ending and drops junk", () => {
  const { Career, SaveMigrate } = load();
  const c = startDriver(Career);
  const copy = (ended) => SaveMigrate.migrateCareer(Object.assign(JSON.parse(JSON.stringify(c)), { ended }));
  assert.deepEqual({ ...copy({ reason: "cap", year: 2030, extra: 1 }).ended }, { reason: "cap", year: 2030 });
  assert.equal("ended" in copy({ reason: "quit", year: 2030 }), false);
  assert.equal("ended" in copy({ reason: "retired", year: "2030" }), false);
  assert.equal("ended" in copy("yes"), false);
  assert.equal("ended" in copy(undefined), false, "an older save stays a running career");
});

test("a refused write at the cap puts the fifth winter back: no ending, four seasons", () => {
  const { Career, io, disk } = load();
  const c = startDriver(Career);
  for (let y = 1; y < Career.CAREER_SEASONS; y++) assert.ok(closeSeason(Career, c));
  io.refuse = true;
  assert.equal(closeSeason(Career, c), null, "the sealing write was refused");
  assert.equal(Career.ended(), null);
  assert.equal(c.tally.seasons, Career.CAREER_SEASONS - 1);
  assert.equal(disk().ended, undefined);
  io.refuse = false;
  assert.ok(closeSeason(Career, c), "the retry closes the fifth season");
  assert.equal(Career.ended().reason, "cap");
});

