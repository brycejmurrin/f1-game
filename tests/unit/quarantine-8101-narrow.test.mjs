// #8142: the #8101 quarantine row covers the lost pm-pit-choice-sel row only, not every lost-setting row of the
// persistence matrix (the spec's expect message names the lost controls; the row's signature matches that line).
import test from "node:test";
import assert from "node:assert/strict";
import { loadQuarantine, flakyVerdict } from "../helpers/flaky-policy.mjs";

const spec = "tests/specs/settings-reload.spec.js";
const title = "every live Settings row left off its value comes back after a reload (persistence matrix)";
const q = loadQuarantine(undefined, new Date("2026-12-03T00:00:00Z"));
const run = (error) => flakyVerdict([{ spec, title, error }], q);

test("the #8101 row still covers a lost pm-pit-choice-sel", () => {
  assert.equal(run("rows that did not come back after the reload [pm-pit-choice-sel]\n\nExpected: []").fail, false);
});

test("a lost row for another control, or alongside it, still blocks", () => {
  assert.equal(run("rows that did not come back after the reload [rs-laps]").fail, true);
  assert.equal(run("rows that did not come back after the reload [pm-pit-choice-sel,rs-laps]").fail, true);
  assert.equal(run("rows that did not come back after the reload").fail, true);
});
