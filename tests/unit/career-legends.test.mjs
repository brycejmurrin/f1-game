/* career-legends.test.mjs — the LEGENDS team is not a championship entrant.
 *
 * Teams.LIST is appended to at boot: custom-team.js splices in MY TEAM
 * (`custom: true`) and then pushes the twelve-driver LEGENDS entry
 * (`legends: true`). Both are grid furniture for one screen. Every career rule
 * that walks the field filtered on `custom` ALONE, so Legends was admitted
 * everywhere — measured before the fix, a DRIVER career started at Haas opened
 * with sixteen standings rows of which twelve were legends, its constructors
 * table read ferrari/legends/haas, and one winter wrote twelve
 * career.dev["legends:N"] keys.
 *
 * Same VM shape as career-settle.test.mjs: career.js is pure rules, so it
 * loads whole with stub GameStore / Teams / Parts. The stub roster is the real
 * one in miniature — a custom slot, two real teams, and Legends with its full
 * twelve — because the bug only appears once something is appended past the
 * real teams.
 *
 * Run: node --test tests/unit/career-legends.test.mjs   (npm run test:tooling-fast)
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
import { ensureM4 } from "../helpers/mat4-vm.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// The REAL predicate from js/data/teams.js (not a hand copy that can drift from it).
const realIsReal = (() => {
  const c = vm.createContext({ console, Math, Object, Array, Number, String, JSON });
  ensureM4(c);
  vm.runInContext(readFileSync(join(ROOT, "js/data/teams.js"), "utf8"), c, { filename: absSrc("js/data/teams.js") });
  return vm.runInContext("Teams.isReal", c);
})();

const LEGEND_CODES = ["MSC", "SEN", "VET", "MAN", "FAN", "CLK", "LAU", "PRO", "STE", "MOS", "GHL", "HAK"];

function load() {
  const stored = new Map();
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
      isReal: realIsReal,   // the predicate under test, loaded from js/data/teams.js
      LIST: [
        { id: "ferrari", tier: 1, drivers: [{ name: "L", code: "LEC", num: 16 }, { name: "H", code: "HAM", num: 44 }] },
        { id: "haas", tier: 4, drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] },
        // …appended at boot, in this order, by custom-team.js:
        { id: "custom", tier: 2, custom: true, drivers: [{ name: "You", code: "YOU", num: 99 }] },
        { id: "legends", tier: 0, legends: true,
          drivers: LEGEND_CODES.map((code, i) => ({ name: "Legend " + i, code, num: 100 + i })) },
      ],
    },
    Parts: { getFactorySetup: () => ({}) },
    Tracks: { LIST: [] },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/data/driver-ratings.js"), "utf8"), ctx, { filename: absSrc("js/data/driver-ratings.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career-market.js"), "utf8"), ctx, { filename: absSrc("js/career/career-market.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/career.js"), "utf8"), ctx, { filename: absSrc("js/career/career.js") });
  return vm.runInContext("Career", ctx);
}

/** A DRIVER career at a real team — the case the leak was measured in. */
function driverCareer() {
  const Career = load();
  Career.start({ flavour: "driver", teamId: "haas", seed: 7 });
  Career.engage(true);
  return Career;
}

const isLegendCode = (code) => LEGEND_CODES.includes(code);
// career.js builds its arrays inside the VM realm, so they carry the CONTEXT's
// Array.prototype — deepStrictEqual rejects that against a host [] even when
// both are empty. Copy into a host array before comparing.
const here = (xs) => Array.from(xs);

test("no legend takes a seat on the career grid", () => {
  // gridSeats() is internal; driverStandings() is one row per grid seat, which
  // is the same walk seen through the public surface.
  const rows = driverCareer().driverStandings();
  assert.ok(rows.length > 0, "the stub roster must produce a grid at all");
  assert.equal(rows.length, 4, "two real teams, two seats each — not 16 with the legends riding along");
  assert.deepEqual(here(rows.filter((r) => r.team.id === "legends")), [],
    "twelve legend seats used to ride along on every career grid");
});

test("standings count the constructors, not the guests", () => {
  const Career = driverCareer();
  const drivers = Career.driverStandings();
  const strays = drivers.filter((r) => isLegendCode(r.code) || (r.team && r.team.id === "legends")).map((r) => r.code);
  assert.deepEqual(here(strays), [], "a driver career at Haas opened with twelve legends in its own standings");

  const teams = Career.teamStandings().map((r) => r.id);
  assert.ok(!teams.includes("legends"), "the constructors table read ferrari/legends/haas");
  // MY TEAM is the same class of guest, and is admitted only when it is yours.
  assert.ok(!teams.includes("custom"), "a DRIVER career at Haas does not field MY TEAM either");
});

test("the driver market and contract offers stay inside the real grid", () => {
  // Offers are only drawn in the winter a deal EXPIRES, and past the renewal
  // only when the seeded dice say so, so a loop over career.offers can walk an
  // empty list. Force the case: the deal ends this winter, the player leads the
  // table on max reputation (market value 100 clears every offerBar rung,
  // Legends' tier 0 included), and seeds are walked until a winter draws at
  // least one offer beyond the renewal.
  let career = null;
  for (let seed = 1; seed <= 64 && !career; seed++) {
    const Career = load();
    Career.start({ flavour: "driver", teamId: "haas", seed });
    Career.engage(true);
    const c = Career.data();
    c.season.round = 1;
    c.rep = 100;
    c.deal.left = 1;
    c.season.pts["haas:" + c.seat] = 999;
    Career.rollover();
    if ((c.offers || []).length > 1) career = c;
  }
  assert.ok(career, "no seed in 1..64 drew an offer beyond the renewal: the forced case never happened");
  const dev = Object.keys(career.dev || {});
  assert.deepEqual(here(dev.filter((k) => k.startsWith("legends"))), [],
    "one winter used to write career.dev['legends:0..11']");
  const offerTeams = here(career.offers.map((o) => o.teamId));
  assert.equal(offerTeams[0], "haas", "the first offer is the renewal at your own team");
  for (const id of offerTeams) {
    assert.notEqual(id, "legends", "a legend team cannot offer a drive — it has no car on the grid");
    assert.notEqual(id, "custom", "MY TEAM cannot offer a seat in a DRIVER career");
  }
  assert.deepEqual(here(offerTeams.slice(1)), ["ferrari"], "the only other real team is Ferrari, and it clears its bar");
  for (const m of career.moves || []) {
    assert.ok(typeof m.from === "string" && typeof m.to === "string", "moves carry from/to team ids");
    for (const id of [m.from, m.to])
      assert.ok(id !== "legends" && id !== "custom", "the market cannot move a driver through a guest team: " + id);
  }
});

test("an unknown team id falls back to MY TEAM, not to whatever booted last", () => {
  // Teams.LIST's TAIL is the last thing appended — Legends today, something
  // else tomorrow. The fallback used to be LIST[LIST.length - 1], so a
  // mis-keyed career silently inherited Legends' factory setup.
  const Career = load();
  Career.start({ flavour: "myteam", teamId: "nope", seed: 7 });
  Career.engage(true);
  const live = Career.data();
  assert.equal(live.team, "custom");
  assert.equal(live.deal.team, live.team);
  assert.equal(Career.driverOverride("custom", 0).code, live.driver.code);
  const owners = Career.driverStandings().filter((row) => row.team.id === "custom");
  assert.deepEqual(here(owners.map((row) => row.id).sort()), ["custom:0", "custom:1"]);
  assert.notEqual(live.teamName, "legends");
  assert.ok(!JSON.stringify(live).includes('"legends"'),
    "nothing about a fresh career should mention the legends team");
});
