/* session-kind.test.mjs — js/race/session-kind.js (#7930 member 2, #7506 phase 2, D1 A): the one pure answer to
 * "what kind of session is this, and which session-level rules apply", as a table over every kind. The game-level
 * verdicts it feeds (planner / engineer / endRace) are pinned by session-rules-vm.test.mjs.
 * Run: node --test tests/unit/session-kind.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const REL = "js/race/session-kind.js";

function load(extra = {}) {
  const ctx = vm.createContext(Object.assign({}, extra));
  vm.runInContext(readFileSync(join(ROOT, REL), "utf8"), ctx, { filename: absSrc(REL) });
  return vm.runInContext("SessionKind", ctx);
}
const SK = load();
const plain = (o) => JSON.parse(JSON.stringify(o));

// flags -> kind / scored / compoundRule. Mirrors game.js: isPractice() = practiceMode || tt; duelOn() = the sticky
// setting outside a championship, not tt/quali; a sprint is a championship weekend's sprint stage.
const TABLE = [
  [{ session: "race" },                                        "race",     true,  true],
  [{ session: "race", championship: true },                    "season",   true,  true],
  [{ session: "race", championship: true, stage: "sprint" },   "sprint",   true,  false],
  [{ session: "race", realSprint: true },                      "sprint",   true,  false],
  [{ session: "race", practice: true },                        "practice", false, false],
  [{ session: "race", duel: true },                            "duel",     false, false],
  [{ session: "race", duel: true, championship: true },        "season",   true,  true],
  [{ session: "race", duel: true, practice: true },            "practice", false, false],
  [{ session: "tt" },                                          "tt",       false, false],
  [{ session: "race", timeTrial: true },                       "tt",       false, false],
  [{ session: "quali" },                                       "quali",    false, true],
  [{ session: "quali", duel: true },                           "quali",    false, true],
  [{ session: "quali", championship: true, stage: "sprint" },  "quali",    false, false],
];

for (const [flags, kind, scored, compoundRule] of TABLE) {
  test(`SessionKind.of(${JSON.stringify(flags)}) -> ${kind}`, () => {
    const r = SK.of(flags);
    assert.equal(r.kind, kind);
    assert.equal(r.scored, scored, "scored");
    assert.equal(r.compoundRule, compoundRule, "compoundRule");
  });
}

test("every kind is reachable from the table", () => {
  assert.deepEqual([...new Set(TABLE.map((r) => r[1]))].sort(), [...SK.KINDS].sort());
});

test("of() is pure: same flags, same record; no flags is a plain race-less record", () => {
  const f = { session: "race", championship: true, stage: "sprint" };
  assert.deepEqual(plain(SK.of(f)), plain(SK.of(f)));
  assert.deepEqual(f, { session: "race", championship: true, stage: "sprint" }, "flags not mutated");
  assert.equal(SK.of().scored, false, "an absent session is never a scored race");
});

test("flags(G) reads the façade, and SeasonCal only inside a championship", () => {
  let asked = 0;
  const S = load({ SeasonCal: { stage: (s) => { asked++; return s === "wk-sprint" ? "sprint" : "race"; } } });
  const G = { session: "race", timeTrial: false, practice: false, duel: false, seasonMode: false, season: "wk-sprint" };
  assert.equal(S.read(G).kind, "race");
  assert.equal(asked, 0, "no championship: SeasonCal is not asked");
  assert.equal(S.read(Object.assign({}, G, { seasonMode: true })).kind, "sprint");
  assert.equal(S.read(Object.assign({}, G, { seasonMode: true, season: "wk" })).kind, "season");
  assert.equal(SK.read(Object.assign({}, G, { seasonMode: true })).kind, "season", "no SeasonCal loaded: not a sprint");
});

test("flags(G): a staged real Sprint lifts the compound rule; a staged real Race keeps it (#14471)", () => {
  const G = (session) => ({ session: "race", seasonMode: false, realRace: { current: () => (session ? { session } : null) } });
  assert.equal(SK.read(G("Sprint")).kind, "sprint");
  assert.equal(SK.read(G("Sprint")).compoundRule, false);
  assert.equal(SK.read(G("Sprint")).scored, true, "a Sprint is still a classified finish");
  for (const s of ["Race", "Sprint Qualifying", null]) {
    assert.equal(SK.read(G(s)).kind, "race", String(s));
    assert.equal(SK.read(G(s)).compoundRule, true, String(s));
  }
});
