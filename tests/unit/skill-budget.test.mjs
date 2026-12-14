import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { skillMeta, budgetReport, render } from "../../tools/check/skill-budget.mjs";
import { auditMarkdown, auditSkills, formatIssue } from "../../tools/check/skill-cmd-audit.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const SKILL_CMD_CLI = fileURLToPath(new URL("../../tools/check/skill-cmd-audit.mjs", import.meta.url));
const SKILL_CMD_ALLOW = path.join(ROOT, "tests/data/skill-cmd-allowlist.json");
const skillCmdAllowKey = (i) => `${i.file}:${i.line}:${i.kind}:${i.detail}`;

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

test("skill-cmd-audit flags bare backticks for track or shot scripts", () => {
  const issues = auditMarkdown(".claude/skills/x/SKILL.md", "Fleet: `verify-track.cjs --all`\n");
  assert.ok(issues.some((i) => i.kind === "bare-script" && i.detail === "verify-track.cjs"));
});

test("skill-cmd-audit CLI exits 1 under --root when a bare script is cited", () => {
  const dir = mkTmpDir("skill-cmd-audit-");
  fs.mkdirSync(path.join(dir, ".claude/skills/demo"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".claude/skills/demo/SKILL.md"), "`shot.mjs monza`\n");
  fs.mkdirSync(path.join(dir, "tools/shot"), { recursive: true });
  fs.writeFileSync(path.join(dir, "tools/shot/shot.mjs"), "export {}\n");
  const r = spawnSync(process.execPath, [SKILL_CMD_CLI, "--root", dir], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stdout || r.stderr);
});

test("skill-cmd-audit tree matches the allowlist ratchet", () => {
  const allow = JSON.parse(fs.readFileSync(SKILL_CMD_ALLOW, "utf8"));
  const allowed = new Set(allow.entries.map(skillCmdAllowKey));
  const issues = auditSkills();
  const live = issues.filter((i) => !allowed.has(skillCmdAllowKey(i)));
  const stale = [...allowed].filter((k) => !issues.some((i) => skillCmdAllowKey(i) === k));
  assert.deepEqual(live.map(formatIssue), []);
  assert.deepEqual(stale, []);
});
