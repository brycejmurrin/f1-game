#!/usr/bin/env node
// skill-budget.mjs — per-skill description words and chars, with the headroom left against the shared budget.
// @doc Skill description budget report: words/chars per skill, the always-on totals and headroom vs agent-config-budgets.json.
// @skill agent-config
//
//   node tools/check/skill-budget.mjs                # one row per skill (largest first) + the two totals with headroom
//   node tools/check/skill-budget.mjs --top 10       # only the 10 largest rows
//   node tools/check/skill-budget.mjs --json         # { skills: [{ name, words, chars, manual }], totals, budget, headroom }
//
// Why (skill-creator review 2026-12-12, agent-config): the budget test (tests/unit/agent-config.test.mjs) prints only
// the total when it fails, so "which description do I trim" was re-derived by hand. This counts the same way the test
// does: a description's whitespace-split words and its length in chars, and a `disable-model-invocation: true`
// (user-only) skill costs 0 of the always-on totals. Read-only. Exit 0 inside budget, 1 over, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYAML } from "yaml";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = "usage: node tools/check/skill-budget.mjs [--top <n>] [--json]\n" +
  "  per-skill description words/chars (user-only skills cost 0) and headroom vs tests/data/agent-config-budgets.json\n" +
  "exit: 0 inside budget, 1 over, 2 usage";

/** One SKILL.md text → { description, manual } | null (no frontmatter or no string description). Pure. */
export function skillMeta(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(String(text || ""));
  if (!m) return null;
  let fm;
  try { fm = parseYAML(m[1]); } catch { return null; }
  if (!fm || typeof fm.description !== "string") return null;
  return { description: fm.description, manual: fm["disable-model-invocation"] === true };
}

/** [{name, description, manual}] + budget → the report. Counting matches agent-config.test.mjs. Pure. */
export function budgetReport(skills, budget) {
  const rows = skills.map((s) => ({ name: s.name, words: s.description.split(/\s+/).filter(Boolean).length,
    chars: s.description.length, manual: !!s.manual }))
    .sort((a, b) => b.words - a.words || b.chars - a.chars || a.name.localeCompare(b.name));
  const live = rows.filter((r) => !r.manual);
  const totals = { words: live.reduce((n, r) => n + r.words, 0), chars: live.reduce((n, r) => n + r.chars, 0), skills: live.length };
  const headroom = { words: budget.skillDescriptionWords - totals.words, chars: budget.skillDescriptionChars - totals.chars };
  const overEach = rows.filter((r) => r.chars > budget.skillDescriptionCharsEach).map((r) => r.name);
  return { skills: rows, totals, budget: { words: budget.skillDescriptionWords, chars: budget.skillDescriptionChars,
    charsEach: budget.skillDescriptionCharsEach }, headroom, overEach, ok: headroom.words >= 0 && headroom.chars >= 0 && !overEach.length };
}

/** The compact text form. Pure. */
export function render(r, { top = Infinity } = {}) {
  const out = r.skills.slice(0, top).map((s) => `${String(s.words).padStart(3)}w ${String(s.chars).padStart(4)}c  ${s.name}${s.manual ? " (user-only, 0)" : ""}${r.overEach.includes(s.name) ? " OVER spec max" : ""}`);
  out.push(`= skill-budget ${r.ok ? "ok" : "OVER"}: ${r.totals.words}/${r.budget.words} words (headroom ${r.headroom.words}), ` +
    `${r.totals.chars}/${r.budget.chars} chars (headroom ${r.headroom.chars}), ${r.totals.skills} always-on skills`);
  return out;
}

export function readSkills(root = ROOT) {
  const dir = path.join(root, ".claude/skills");
  return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, "SKILL.md")))
    .flatMap((d) => { const m = skillMeta(fs.readFileSync(path.join(dir, d.name, "SKILL.md"), "utf8")); return m ? [{ name: d.name, ...m }] : []; });
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  const ti = argv.indexOf("--top"), top = ti >= 0 ? Number(argv[ti + 1]) : Infinity;
  const bad = argv.filter((a, i) => a.startsWith("--") && !["--json", "--top"].includes(a) || (!a.startsWith("--") && (ti < 0 || i !== ti + 1)));
  if (bad.length || (ti >= 0 && !(top > 0))) { console.error(USAGE); process.exit(2); }
  const budget = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/agent-config-budgets.json"), "utf8"));
  const r = budgetReport(readSkills(), budget);
  console.log(argv.includes("--json") ? JSON.stringify(r, null, 1) : render(r, { top }).join("\n"));
  process.exit(r.ok ? 0 : 1);
}
