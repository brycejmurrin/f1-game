// rebless-baseline.test.mjs — which -actual PNG replaces which golden (tools/ci/rebless-baseline.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { goldenFor, planRebless } from "../../tools/ci/rebless-baseline.mjs";

const GOLDENS = ["title-desktop-render-linux.png", "garage-phone-landscape-render-linux.png", "garage-phone-render-linux.png"];

test("an actual maps to exactly <stem>-<project>-<platform>.png", () => {
  assert.equal(goldenFor("title-desktop", GOLDENS), "title-desktop-render-linux.png");
  assert.equal(goldenFor("garage-phone", GOLDENS), "garage-phone-render-linux.png");
  assert.equal(goldenFor("garage-phone-landscape", GOLDENS), "garage-phone-landscape-render-linux.png");
  assert.equal(goldenFor("select-desktop", GOLDENS), null);
});

test("the plan copies moved actuals only and pairs each with its diff", () => {
  const files = ["a/title-desktop-actual.png", "a/title-desktop-diff.png", "a/title-desktop-expected.png",
    "b/garage-phone-actual.png", "c/select-desktop-actual.png", "d/report.json"];
  const rows = planRebless(files, GOLDENS, { same: (f) => f.startsWith("b/") });
  assert.deepEqual(rows.map((r) => [r.name, r.action]), [["title-desktop", "copy"], ["garage-phone", "same"], ["select-desktop", "no-golden"]]);
  assert.equal(rows[0].diff, "a/title-desktop-diff.png");
  assert.equal(planRebless(files, GOLDENS, { only: ["garage-phone"] })[0].action, "filtered");
});

test("two actuals for one golden are ambiguous, never copied", () => {
  const rows = planRebless(["s1/title-desktop-actual.png", "s2/title-desktop-actual.png"], GOLDENS);
  assert.deepEqual(rows.map((r) => r.action), ["ambiguous", "ambiguous"]);
});
