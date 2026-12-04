// #8142 narrowed the #8101 quarantine row to the lost pm-pit-choice-sel row; #8101 then retired it after 14 clean
// attempt-1 CI passes of the spec on distinct heads since the #8122 fix (e.g. runs 47375633328, 47341762872,
// 47332207292). With no row left, every lost-setting row of the persistence matrix blocks, pm-pit-choice-sel included.
import test from "node:test";
import assert from "node:assert/strict";
import { loadQuarantine, flakyVerdict } from "../helpers/flaky-policy.mjs";

const spec = "tests/specs/settings-reload.spec.js";
const title = "every live Settings row left off its value comes back after a reload (persistence matrix)";
const q = loadQuarantine(undefined, new Date("2026-12-03T00:00:00Z"));
const run = (error) => flakyVerdict([{ spec, title, error }], q);

test("the #8101 row is retired: a lost pm-pit-choice-sel blocks", () => {
  assert.equal(run("rows that did not come back after the reload [pm-pit-choice-sel]\n\nExpected: []").fail, true);
});

test("a lost row for another control, or alongside it, still blocks", () => {
  assert.equal(run("rows that did not come back after the reload [rs-laps]").fail, true);
  assert.equal(run("rows that did not come back after the reload [pm-pit-choice-sel,rs-laps]").fail, true);
  assert.equal(run("rows that did not come back after the reload").fail, true);
});
