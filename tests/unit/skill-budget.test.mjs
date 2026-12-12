import { test } from "node:test";
import assert from "node:assert/strict";
import { skillMeta, budgetReport, render } from "../../tools/check/skill-budget.mjs";

const BUDGET = { skillDescriptionWords: 10, skillDescriptionChars: 60, skillDescriptionCharsEach: 50 };

test("skillMeta reads the description and the user-only flag", () => {
  assert.deepEqual(skillMeta('---\nname: a\ndescription: "Use when x. Not for: y → b."\n---\nbody'), { description: "Use when x. Not for: y → b.", manual: false });
  assert.equal(skillMeta("---\nname: a\ndisable-model-invocation: true\ndescription: d\n---\n").manual, true);
  assert.equal(skillMeta("no frontmatter"), null);
});

test("budgetReport counts like agent-config.test: user-only skills cost 0", () => {
  const r = budgetReport([{ name: "a", description: "one two three" }, { name: "b", description: "four five six seven eight nine ten eleven", manual: true }], BUDGET);
  assert.deepEqual(r.totals, { words: 3, chars: 13, skills: 1 });
  assert.deepEqual(r.headroom, { words: 7, chars: 47 });
  assert.equal(r.ok, true);
  assert.equal(r.skills[0].name, "b");
  assert.equal(render(r).at(-1), "= skill-budget ok: 3/10 words (headroom 7), 13/60 chars (headroom 47), 1 always-on skills");
});

test("budgetReport flags a description over the per-skill spec max", () => {
  const r = budgetReport([{ name: "big", description: "x".repeat(51) }], BUDGET);
  assert.deepEqual(r.overEach, ["big"]);
  assert.equal(r.ok, false);
});
