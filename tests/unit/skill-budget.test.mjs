import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { skillMeta, budgetReport, render, nameOnlySkills, readSkills } from "../../tools/check/skill-budget.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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

test("nameOnlySkills reads skillOverrides like agent-config.test (only the \"name-only\" value)", () => {
  assert.deepEqual([...nameOnlySkills('{"skillOverrides":{"dispatcher":"name-only","x":"on"}}')], ["dispatcher"]);
  assert.deepEqual([...nameOnlySkills("{}")], []);
  assert.deepEqual([...nameOnlySkills("not json")], []);
});

test("readSkills on a real tree: a name-only skill costs 0 and is tagged; AGENTS.md bytes get a headroom line", () => {
  const root = fs.mkdtempSync(path.join(ROOT, "scratch", "skill-budget-test-"));
  try {
    for (const [name, desc] of [["live", "one two three"], ["hub", "four five"]]) {
      fs.mkdirSync(path.join(root, ".claude/skills", name), { recursive: true });
      fs.writeFileSync(path.join(root, ".claude/skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: "${desc}"\n---\nbody\n`);
    }
    fs.writeFileSync(path.join(root, ".claude/settings.json"), JSON.stringify({ skillOverrides: { hub: "name-only" } }));
    const skills = readSkills(root).sort((a, b) => a.name.localeCompare(b.name));
    assert.deepEqual(skills.map((s) => [s.name, s.nameOnly]), [["hub", true], ["live", false]]);
    const r = budgetReport(skills, { ...BUDGET, agentsMdBytes: 100 }, { agentsMdBytes: 93 });
    assert.deepEqual(r.totals, { words: 3, chars: 13, skills: 1 });
    assert.deepEqual(r.agentsMd, { bytes: 93, budget: 100, headroom: 7 });
    assert.deepEqual(render(r), [
      "  3w   13c  live",
      "  2w    9c  hub (name-only, 0)",
      "= skill-budget ok: 3/10 words (headroom 7), 13/60 chars (headroom 47), 1 always-on skills",
      "= AGENTS.md 93/100 bytes (headroom 7); rule lines and the nested chain: node --test tests/unit/agent-config.test.mjs",
    ]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
