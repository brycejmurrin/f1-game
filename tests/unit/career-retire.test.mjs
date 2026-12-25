/* career-retire.test.mjs — the end of a career (#10581, #10893).
 *
 * A career ends after Career.CAREER_SEASONS closed seasons, or earlier on
 * Career.retire(). The ending write is the slot's last: save() refuses every
 * later write, so the slot is read-only on disk. A refused ending write puts
 * the career back as it was. A running save that already finished that many
 * seasons before the cap shipped is spared (#10893): one capExempt mark, and
 * the tally, history and an existing ending stay as they were.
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

function load(opts) {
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
  // career.js captures migrateCareer at eval. The default stub is the identity,
  // which is what the #10581 cases load. #10893 goes through the real ladder.
  if (opts && opts.migrate) {
    vm.runInContext(
      "GameStore.migrateCareer = (c) => SaveMigrate.migrateCareer(c); GameStore.CAREER_V = SaveMigrate.CAREER_V;",
      ctx);
  }
  for (const f of ["js/core/mat4.js", "js/career/career-market.js", "js/career/career.js", "js/career/season-cal.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const Career = vm.runInContext("Career", ctx);
  const disk = () => stored.get(Career.slotKey("driver", 0));
  const plant = (obj) => stored.set(Career.slotKey("driver", 0), JSON.parse(JSON.stringify(obj)));
  return { Career, io, disk, plant, SaveMigrate: vm.runInContext("SaveMigrate", ctx) };
}

// A career start() just wrote, with `seasons` finished seasons planted on the
// slot and then loaded. extra is applied after the tally, so an ending can be
// planted without going through save() (an ended career refuses writes).
function install(h, seasons, extra) {
  const live = startDriver(h.Career);
  const raw = JSON.parse(JSON.stringify(live));
  raw.tally = { seasons, wins: 2, podiums: 4, titles: 0, cTitles: 0, pts: 80 };
  raw.history = [{ year: 2026, team: "haas", pos: 2, pts: 40, cPos: 3, cPts: 60, champion: "AAA", wins: 1, podiums: 2 }];
  delete raw.ended;
  delete raw.capExempt;
  if (extra) Object.assign(raw, extra);
  h.plant(raw);
  const before = JSON.parse(JSON.stringify(raw));
  h.Career.load();
  return { raw: before, c: h.Career.data() };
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

test("RETIRE after the last round archives and tallies that season first, once (#14939)", () => {
  const { Career, io, disk } = load();
  const c = startDriver(Career);
  c.season.round = 24;
  c.season.pts = { "haas:0": 25, "haas:1": 18 };
  c.season.teamPts = { haas: 43 };
  c.results = [{ r: 0, p: 1, pts: 25 }];
  io.refuse = true;
  assert.equal(Career.retire(), false, "a refused ending write");
  assert.equal(c.history.length, 0, "puts the archive back too");
  assert.equal(c.tally.seasons, 0);
  assert.equal(c.results.length, 1);
  io.refuse = false;
  assert.equal(Career.retire(), true);
  assert.deepEqual({ ...Career.ended() }, { reason: "retired", year: 2026 });
  assert.equal(c.tally.titles, 1, "the title won in the final season counts");
  assert.equal(c.tally.seasons, 1);
  assert.equal(c.tally.wins, 1);
  assert.equal(c.history.length, 1);
  assert.equal(c.history[0].pos, 1);
  assert.equal(c.tally.pts, 25);
  assert.equal(c.results.length, 0, "the summary's live-season terms key on this, as at the cap");
  assert.equal(disk().tally.titles, 1, "the sealed slot carries it");
  assert.equal(disk().history.length, 1);
  assert.equal(Career.slots("driver")[0].seasons, 1, "the archived season is not counted twice");
  assert.equal(Career.rollover(), null);
  assert.equal(c.tally.seasons, 1);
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

test("the spare threshold matches CAREER_SEASONS and sparing is the default (#10893)", () => {
  const { Career, SaveMigrate } = load({ migrate: true });
  assert.equal(SaveMigrate.CAREER_SEASON_CAP, Career.CAREER_SEASONS);
  assert.equal(SaveMigrate.SPARE_PAST_CAP, true);
});

test("a running save with 5 or 7 finished seasons is not ended at the next rollover and keeps saving (#10893)", () => {
  for (const seasons of [5, 7]) {
    const h = load({ migrate: true });
    const { raw, c } = install(h, seasons);
    assert.equal(JSON.stringify(h.disk()), JSON.stringify(raw), "loading does not rewrite the slot");
    assert.equal(c.capExempt, true, `${seasons} finished seasons, still running, marked once`);
    assert.equal("ended" in c, false);
    assert.equal(c.tally.seasons, raw.tally.seasons);
    assert.equal(c.tally.wins, raw.tally.wins);
    assert.equal(c.tally.pts, raw.tally.pts);
    assert.deepEqual(c.history, raw.history);
    assert.equal(c.money, raw.money);
    assert.equal(c.year, raw.year);
    assert.equal(c.team, raw.team);
    assert.equal(h.Career.seasonsLeft(), h.Career.CAREER_SEASONS);
    assert.ok(h.Career.seasonsLeft() > 1, "the retire line must not call this the final season");
    const before = h.Career.slots("driver")[0];
    assert.equal(before.ended, undefined);
    assert.equal(before.seasons, seasons + 1, "the slot summary still counts the season in progress");
    h.Career.save();
    const marked = JSON.parse(JSON.stringify(h.disk()));
    assert.equal(marked.capExempt, true);
    assert.equal(marked.tally.seasons, seasons);
    assert.deepEqual(marked.history, raw.history);
    assert.equal("ended" in marked, false);
    const markedAgain = h.SaveMigrate.migrateCareer(JSON.parse(JSON.stringify(marked)));
    assert.equal(JSON.stringify(markedAgain), JSON.stringify(marked), "the marked save round-trips unchanged");

    assert.ok(closeSeason(h.Career, c), `season after ${seasons} finished seasons still rolls over`);
    assert.equal(h.Career.ended(), null, "the cap does not seal a spared career");
    assert.equal(c.capExempt, true);
    assert.equal(c.tally.seasons, seasons + 1);
    assert.equal(c.tally.wins, raw.tally.wins + 1, "the closing season's win is added, the old tally is not replaced");
    assert.equal(c.history[0].year, 2026, "the history row that was already on the save is still there");
    assert.equal(c.history.length, 2);
    assert.equal(h.disk().capExempt, true, "the rollover save kept the mark");
    assert.equal(h.disk().ended, undefined);
    assert.equal(h.disk().tally.seasons, seasons + 1);
    assert.equal(h.Career.seasonsLeft(), h.Career.CAREER_SEASONS);
    const slot = h.Career.slots("driver")[0];
    assert.equal(slot.ended, undefined);
    assert.equal(slot.seasons, seasons + 2, "no season was dropped from the slot summary");

    const writes = h.io.writes;
    c.money += 1;
    h.Career.save();
    assert.equal(h.Career.saveStatus().ok, true, "a spared career still saves");
    assert.equal(h.io.writes, writes + 1);
    assert.equal(h.disk().money, c.money);
    assert.equal(h.disk().capExempt, true);

    const saved = JSON.parse(JSON.stringify(h.disk()));
    const again = h.SaveMigrate.migrateCareer(JSON.parse(JSON.stringify(saved)));
    assert.equal(again.capExempt, true);
    assert.equal(again.tally.seasons, saved.tally.seasons);
    assert.equal(again.tally.wins, saved.tally.wins);
    assert.deepEqual(again.history, saved.history);
    assert.equal("ended" in again, false);
    assert.equal(again.money, saved.money);
    const stable = h.SaveMigrate.migrateCareer(JSON.parse(JSON.stringify(again)));
    assert.equal(JSON.stringify(stable), JSON.stringify(again), "a second load of the spared save changes nothing");
  }
});

test("a save with 3 finished seasons still ends at the 5th (#10893)", () => {
  const h = load({ migrate: true });
  const { c } = install(h, 3);
  assert.equal("capExempt" in c, false, "under the cap, no mark");
  assert.equal(h.Career.seasonsLeft(), h.Career.CAREER_SEASONS - 3);
  assert.ok(closeSeason(h.Career, c));
  assert.equal(h.Career.ended(), null);
  assert.equal(c.tally.seasons, 4);
  assert.equal("capExempt" in c, false);
  assert.ok(closeSeason(h.Career, c), "the fifth finished season still closes");
  assert.deepEqual({ ...h.Career.ended() }, { reason: "cap", year: 2027 });
  assert.equal(c.tally.seasons, 5);
  assert.equal(h.Career.seasonsLeft(), 0);
  assert.equal(h.disk().ended.reason, "cap");
});

test("an already-ended save stays ended and is not spared (#10893)", () => {
  const h = load({ migrate: true });
  const { raw, c } = install(h, 7, { ended: { reason: "cap", year: 2030, extra: 1 } });
  assert.equal(JSON.stringify(h.disk()), JSON.stringify(raw), "loading an ended slot does not rewrite it");
  assert.deepEqual({ ...h.Career.ended() }, { reason: "cap", year: 2030 });
  assert.equal("capExempt" in c, false, "an ending is not turned into an exemption");
  assert.equal(c.tally.seasons, 7);
  assert.deepEqual(c.history, raw.history);
  assert.equal(h.Career.rollover(), null, "a finished career does not roll over");
  assert.equal(c.tally.seasons, 7, "the refused rollover did not touch the tally");
  assert.equal(h.Career.retire(), false);
  const writes = h.io.writes;
  h.Career.save();
  assert.equal(h.Career.saveStatus().reason, "ended");
  assert.equal(h.io.writes, writes, "the ended slot stays read-only");
  assert.equal(h.disk().ended.reason, "cap");
  assert.equal(h.disk().ended.extra, 1, "load did not rewrite the bytes on disk");
});

test("a cap ending with a non-integer year is not an ending, so a past-cap career is spared (#10893)", () => {
  const h = load({ migrate: true });
  const { raw, c } = install(h, 5, { ended: { reason: "cap", year: "x" } });
  assert.equal(JSON.stringify(h.disk()), JSON.stringify(raw), "load does not rewrite the slot");
  assert.equal("ended" in c, false, "year must be an integer; the existing sanitiser drops the field");
  assert.equal(c.capExempt, true, "a running career already past the cap is spared, not re-sealed");
  assert.equal(c.tally.seasons, 5);
  assert.deepEqual(c.history, raw.history);
  assert.equal(h.Career.ended(), null);
  assert.ok(closeSeason(h.Career, c), "the next rollover still plays");
  assert.equal(h.Career.ended(), null);
  assert.equal(c.tally.seasons, 6);
});

test("a save from this build with fewer than 5 seasons round-trips with no exemption mark (#10893)", () => {
  const h = load({ migrate: true });
  startDriver(h.Career);
  const raw = JSON.parse(JSON.stringify(h.disk()));
  assert.equal("capExempt" in raw, false);
  const once = h.SaveMigrate.migrateCareer(JSON.parse(JSON.stringify(raw)));
  assert.equal("capExempt" in once, false);
  assert.equal(once.tally.seasons, 0);
  assert.deepEqual(once.history, raw.history);
  const twice = h.SaveMigrate.migrateCareer(JSON.parse(JSON.stringify(once)));
  assert.equal(JSON.stringify(twice), JSON.stringify(once));
});

