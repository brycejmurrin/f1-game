/* transition-direct-calls.test.mjs — a shrink-only baseline of direct reset calls in the six race transitions.
 *
 * #7397 phase 1 / #7398 member 2. What a transition resets is spread over three partial
 * registries (CarFields.RESETS, the Scopes race bus, SimState) and inline lists in
 * game.js. Each inline `.reset(` / `.clear(` / `.release(` / `.stop(` member call in
 * the transition functions is a reset the bus does not own yet. This test scans the source
 * (comments and strings stripped) of
 *
 *   startRaceBody  redFlagRestart  endRace  quitToMenu  resetEpisodeOwners   (game.js)
 *   retry                                                                      (js/race/lap-retry.js, RETRY LAP)
 *
 * counts the calls by receiver.method, and compares with
 * tests/unit/fixtures/transition-direct-calls.json:
 *   - a call ADDED (a new key, or a higher count) fails: register the reset with Scopes
 *     (js/core/scopes.js) or SimState instead, or defend the new call in the PR and raise the baseline;
 *   - a call REMOVED (a lower count) fails until the fixture is lowered, so the baseline can only shrink.
 * Regenerate after a deliberate shrink: UPDATE_TRANSITION_BASELINE=1 node --test tests/unit/transition-direct-calls.test.mjs
 *
 * The order those calls run in is pinned by tests/unit/transition-order-vm.test.mjs.
 *
 * Run: node --test tests/unit/transition-direct-calls.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertNoStale } from "../../tools/lib/stale-rows.mjs";
import fs from "node:fs";
import path from "node:path";
import { GAME_REL } from "../helpers/game-source.mjs";
import { RESET_CALL, baselineText, stripSource, transitionDirectCalls, TRANSITIONS as TRANSITION_DEFS } from "../../tools/ci/merge-train.mjs";
import { ROOT } from "../helpers/root.mjs";



const BASELINE = new URL("./fixtures/transition-direct-calls.json", import.meta.url);
const UPDATE = !!process.env.UPDATE_TRANSITION_BASELINE;

// One implementation (#7906 m2): the merge-train fold re-derives this fixture with the same scan (SHRINK_DERIVE),
// registered in tests/data/must-shrink-baselines.json.
const TRANSITIONS = TRANSITION_DEFS;
const CALL = RESET_CALL;
const strip = stripSource;
const scan = () => transitionDirectCalls((file) => fs.readFileSync(path.join(ROOT, file), "utf8"));

const actual = scan();
if (UPDATE) fs.writeFileSync(BASELINE, baselineText(actual));
const baseline = JSON.parse(fs.readFileSync(BASELINE, "utf8"));

test("the scan finds the 12 calls #7398 names in startRaceBody", () => {
  const want = { "loadingScreen.stop": 4, "announcer.stop": 1, "banner.clear": 1, "raceMessageHistory.clear": 1, "Particles.clear": 1, "coach.reset": 1, "skids.reset": 1, "director.reset": 1, "garagePre.release": 1 };
  assert.deepEqual(actual.startRaceBody, Object.fromEntries(Object.entries(want).sort(([x], [y]) => (x < y ? -1 : 1))));
});

test("the scan reads the game.js the helpers name, and the registry lists this fixture for the fold", () => {
  assert.equal(TRANSITIONS.filter(([, file]) => file !== "js/race/lap-retry.js").every(([, file]) => file === GAME_REL), true);
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/must-shrink-baselines.json"), "utf8"));
  assert.deepEqual(reg.baselines.find((e) => e.id === "transition-direct-calls")?.fixture, "tests/unit/fixtures/transition-direct-calls.json");
});

test("the stripper hides comments, strings and templates", () => {
  const t = strip('a.reset(); // b.reset()\n/* c.clear() */ const s = "d.stop()"; const t = `e.release()`;');
  assert.deepEqual([...t.matchAll(CALL)].map((m) => m[1]), ["a"]);
});

for (const [name] of TRANSITIONS) {
  test(`${name}: direct reset calls never grow, and the baseline shrinks with them`, () => {
    const now = actual[name], was = baseline[name];
    const added = [], removed = [];
    for (const k of new Set([...Object.keys(now), ...Object.keys(was)])) {
      const n = now[k] || 0, w = was[k] || 0;
      if (n > w) added.push(`${k} ${w}→${n}`);
      else if (n < w) removed.push(`${k} ${w}→${n}`);
    }
    assert.deepEqual(added, [], `${name}: direct reset calls ADDED. Register the reset with Scopes/SimState, or defend the call and raise tests/unit/fixtures/transition-direct-calls.json in this PR`);
    assertNoStale(removed, `${name}: direct reset calls REMOVED, so lower the baseline (UPDATE_TRANSITION_BASELINE=1 node --test tests/unit/transition-direct-calls.test.mjs) — it only shrinks`);
  });
}
