/* career-settle-wiring.test.mjs — what a settled round hands to other modules (#14749).
 *
 * The other career tests call Regulations.noteBest and RivalHeat.settle themselves,
 * so they stay green if career.js stops calling them. Here the round is settled
 * through Career, and the year is turned through Career, with those modules loaded:
 *   1. a kept save takes one restore point; a refused or session-only one takes none;
 *   2. the round's best lap is next year's "last year's best" at that circuit;
 *   3. the contract rival's heat rises after the race and cools over the winter.
 *
 * Run: node --test tests/unit/career-settle-wiring.test.mjs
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

const RIVAL = "haas:1";

/** A driver career at Haas seat 0, round 0 raced and ready to settle. `write` is
 *  the store's answer to every save made after boot. */
function boot() {
  const stored = new Map();
  const captures = [];
  const state = { write: { ok: true, durable: true } };
  const circuits = ["monza", "spa"].map((id) => ({ id, name: id }));
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Boolean, Date, Map, Set, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? stored.get(k) : d),
        set: (k, v) => { stored.set(k, v); return true; },
        write: (k, v) => { if (state.write.ok) stored.set(k, v); return { ...state.write }; },
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Tracks: { LIST: circuits, SEASON: circuits },
    CareerRestorePoints: { capture: (...args) => { captures.push(args); } },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  for (const f of ["js/core/mat4.js", "js/data/teams.js", "js/data/driver-ratings.js", "js/car/parts.js",
    "js/career/regulations.js", "js/career/rival-heat.js", "js/career/career-planning.js",
    "js/career/career-market.js", "js/career/career.js", "js/career/career-objectives.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  const { Career, Regulations, RivalHeat, Teams } = vm.runInContext("({ Career, Regulations, RivalHeat, Teams })", ctx);
  Career.start({ flavour: "driver", teamId: "haas", seat: 0, seed: 7 });
  Career.engage(true);
  const career = Career.data();
  career.deal.goal = { type: "beatRival", value: RIVAL };
  career.season.round = 1;                       // endRace() advances BEFORE settleRound()

  const haas = Teams.LIST.find((t) => t.id === "haas");
  const mk = (seat) => ({ team: haas, seat, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = { ...mk(0), best: 82.5 };
  const rival = mk(1);
  captures.length = 0;
  // The rounds after the one under test are not raced; rollover() needs the season done.
  const turnYear = () => { career.season.round = circuits.length; return Career.rollover(); };
  return { Career, Regulations, RivalHeat, career, player, rival, captures, state, turnYear };
}

test("a settled round takes one restore point, reason \"round\"", () => {
  const { Career, career, player, rival, captures } = boot();
  const res = Career.settleRound([rival, player], player);
  assert.equal(res.save.ok, true);
  assert.equal(res.save.durable, true);
  assert.equal(captures.length, 1, "one round, one restore point");
  const [flavour, slot, data, opts] = captures[0];
  assert.equal(flavour, "driver");
  assert.equal(slot, Career.slot().i);
  assert.equal(data, career, "the capture holds the settled career");
  assert.equal(data.results.length, 1, "and it runs after the result is recorded");
  assert.equal(opts.reason, "round");
});

for (const [name, write] of [
  ["refused", { ok: false, durable: false, reason: "quota" }],
  ["session-only", { ok: true, durable: false, reason: "quota" }],
]) {
  test(`a ${name} save takes no restore point`, () => {
    const { Career, player, rival, captures, state } = boot();
    state.write = write;
    const res = Career.settleRound([rival, player], player);
    assert.equal(res.save.ok, write.ok);
    assert.equal(res.save.durable, false);
    assert.equal(captures.length, 0);
  });
}

test("a settled round's best lap is last year's best once the year turns", () => {
  const { Career, Regulations, career, player, rival, turnYear } = boot();
  assert.ok(Career.settleRound([rival, player], player));
  assert.equal(Regulations.lastYearBest(career, "monza"), null, "this year's lap is not last year's");
  assert.ok(turnYear());
  assert.equal(Regulations.lastYearBest(career, "monza"), 82.5);
  assert.equal(Regulations.lastYearBest(career, "spa"), null, "only the circuit that was raced");
});

test("contact and a rival ahead raise the stored heat, and the winter cools it", () => {
  const { Career, RivalHeat, career, player, rival, turnYear } = boot();
  Career.mediaResetSession();
  Career.mediaNoteContact(RIVAL);
  assert.ok(Career.settleRound([rival, player], player));
  const raced = RivalHeat.BRIEF + RivalHeat.AHEAD + RivalHeat.CONTACT;
  assert.equal(career.rivalHeat, raced, "a new rival's start, plus finishing ahead, plus the contact");
  assert.equal(career.rivalHeatId, RIVAL);
  assert.ok(turnYear());
  assert.equal(career.rivalHeat, Math.trunc(raced * RivalHeat.WINTER), "the rollover keeps the winter share");
});
