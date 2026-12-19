#!/usr/bin/env node
// issue-labels.mjs — which open issues miss the label scheme: exactly ONE type label and at least one `area:*`;
// with --add/--remove it also writes labels on named issues (#9588 m2).
// Audit mode is READ-ONLY: GETs only, no label, comment or close.
// @doc Issue label audit (no type, two types, no area:*); --add/--remove --issues writes labels per steward labels.md.
// @section runner
// @skill dispatcher
//
// Why (Bryce, 2026-11-25 ~02:44Z, relayed by the orchestrator): every issue carries one type, one or more areas and,
// where it applies, a `source:*`. The backfill that day left 69 of 69 open issues on the scheme; this is the check
// an orchestrator cycle runs so it stays that way. `source:*`, `phone` and `needs-device` apply only where
// they fit, so nothing here can require them; the tool reports type and area only.
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { api as githubApi } from "./github-api.mjs";
import { getAll, labelsOf } from "./lib/gh-rows.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { OWNER_ONLY_LABELS, labelRefusal, parseArgs } from "./lib/write-guard.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** The type labels (steward references/labels.md §Issue scheme); each must exist in .github/labels.json. */
export const TYPES = ["bug", "enhancement", "perf", "refactor", "flaky", "tracking", "epic", "documentation"];

/** One issue's gaps: [] when it is on the scheme. */
export function gapsOf(labels) {
  const types = labels.filter((l) => TYPES.includes(l));
  const gaps = [];
  if (types.length === 0) gaps.push("no type");
  if (types.length > 1) gaps.push(`${types.length} types: ${types.join(", ")}`);
  if (!labels.some((l) => l.startsWith("area:"))) gaps.push("no area");
  return gaps;
}

export function audit(issues) {
  const open = issues.filter((i) => !i.pull_request);
  const rows = open.map((i) => ({ number: i.number, title: i.title, labels: i.labels, gaps: gapsOf(i.labels) })).filter((r) => r.gaps.length);
  return { rows, counts: { open: open.length, off: rows.length } };
}

export function render(result) {
  const out = result.rows.map((r) => `OFF #${r.number} ${r.gaps.join("; ")} [${r.labels.join(", ") || "no labels"}]  — ${String(r.title).slice(0, 70)}`);
  out.push(`= issue-labels: ${result.counts.open} open, ${result.counts.off} off the scheme`);
  return out;
}

/** The labels .github/labels.json names: the tool's TYPES must all be there (tests pin it). */
export function labelsJsonNames(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, ".github/labels.json"), "utf8")).map((l) => l.name);
}

/** Labels only the orchestrator (or Bryce) ADDS; mirrors .claude/hooks/github_rules.py ORCH_ADD_LABELS (a unit test
 *  pins them equal). This tool never runs as the orchestrator's exception, so it refuses the add for everyone. */
export const ORCH_ADD_LABELS = new Set(["priority", "ratchet-raise"]);

/** ORCH_ADD_LABELS as github_rules.py spells it, else null. Pure. */
export function guardOrchAdd(pyText) {
  const m = /^ORCH_ADD_LABELS\s*=\s*\{([^}]*)\}/m.exec(String(pyText || ""));
  return m ? new Set([...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1])) : null;
}

const list = (v) => String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/** The write plan: per issue ONE POST carrying every add (#9594, Bryce's N5: POST adds, never replaces), then one
 *  DELETE per removal. { calls, error }: error names the first refusal (the hooks' names, github_rules.py). Pure. */
export function writePlan({ add = [], remove = [], issues = [] }) {
  const norm = (xs) => [...new Set(xs.map((x) => x.toLowerCase()))];
  const bad = issues.find((n) => !/^\d{1,7}$/.test(n));
  if (!issues.length || bad !== undefined) return { error: `--issues needs issue numbers (got ${bad ?? "none"})` };
  if (!add.length && !remove.length) return { error: "nothing to write: pass --add and/or --remove" };
  const both = norm(add).filter((x) => norm(remove).includes(x));
  if (both.length) return { error: `${both.join(", ")} is both added and removed` };
  const ownerOnly = norm([...add, ...remove]).filter((x) => OWNER_ONLY_LABELS.has(x));
  if (ownerOnly.length) return { error: `refused: ${ownerOnly.join(", ")} is added or removed only by Bryce's own click (github_rules.py OWNER_ONLY_LABELS)` };
  // Bryce's brakes (removal) and the orchestrator-only pauses (adding): these writes go through curl, so no hook sees them.
  const guard = norm(remove).map((x) => labelRefusal(x, { remove: true })).concat(norm(add).map((x) => labelRefusal(x))).find(Boolean);
  if (guard) return { error: guard };
  const orch = norm(add).filter((x) => ORCH_ADD_LABELS.has(x));
  if (orch.length) return { error: `refused: adding ${orch.join(", ")} reads as Bryce's own click; only he or the orchestrator adds it (github_rules.py ORCH_ADD_LABELS)` };
  const calls = [];
  for (const n of issues) {
    if (add.length) calls.push({ method: "POST", path: `issues/${n}/labels`, body: { labels: add } });
    for (const r of remove) calls.push({ method: "DELETE", path: `issues/${n}/labels/${encodeURIComponent(r)}` });
  }
  return { calls };
}

/** Run a write plan in order; stop at the first failure and name the calls not made. */
export function applyPlan(calls, { api, log }) {
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    const r = api(c.path, c.body ? { method: c.method, body: c.body } : { method: c.method });
    const what = `${c.method} ${c.path}${c.body ? ` [${c.body.labels.join(", ")}]` : ""}`;
    if (r.error) {
      log(`issue-labels: ${what} failed: ${r.error}${r.message ? `: ${r.message}` : ""}`);
      log(`issue-labels: stopped; not done: ${calls.slice(i + 1).map((x) => `${x.method} ${x.path}`).join("; ") || "nothing"}`);
      return 3;
    }
    log(`ok ${what}`);
  }
  return 0;
}

const USAGE = `usage: node tools/ci/issue-labels.mjs [--json]
       node tools/ci/issue-labels.mjs --issues n,m [--add a,b] [--remove c] [--dry-run]
  reads the open issues (GETs only) and prints one OFF line per issue with no type label, two or more type labels,
  or no area:* label, then a "= issue-labels:" verdict line. Types: ${TYPES.join(" | ")}.
  Write mode: per issue ONE POST carrying every --add, then one DELETE per --remove (skill steward
  references/labels.md); stops at the first failure. Refuses hold and config-ok (added or removed), removing a
  brake (deploy:red, dispatch:merge-pause), and adding dispatch:merge-pause, dispatch:ci-pause, priority or
  ratchet-raise, as the hooks do. --dry-run prints the calls.
  exit 0 = on the scheme / written; 2 = some are off; 1 = usage or refused; 3 = a GitHub call failed.`;

export function main(argv, { api = githubApi, log = console.log } = {}) {
  exitIfHelp(argv, USAGE);
  if (argv.some((a) => /^--(issues|add|remove|dry-run)(=|$)/.test(a))) {
    const a = parseArgs(argv, { values: ["--issues", "--add", "--remove"], bools: ["--dry-run"] });
    if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
    const plan = writePlan({ add: list(a.values["--add"]), remove: list(a.values["--remove"]), issues: list(a.values["--issues"]) });
    if (plan.error) { log(`issue-labels: ${plan.error}`); return 1; }
    if (a.flags.has("--dry-run")) { for (const c of plan.calls) log(`would ${c.method} ${c.path}${c.body ? ` [${c.body.labels.join(", ")}]` : ""}`); return 0; }
    return applyPlan(plan.calls, { api, log });
  }
  if (argv.some((a) => a !== "--json")) { log(USAGE); return 1; }
  let issues;
  try {
    issues = getAll(api, "issues?state=open").map((x) => ({ number: x.number, title: x.title, labels: labelsOf(x), pull_request: x.pull_request || null }));
  } catch (e) { log(`issue-labels: ${e.message}`); return 3; }
  const result = audit(issues);
  if (argv.includes("--json")) log(JSON.stringify(result, null, 2));
  else for (const line of render(result)) log(line);
  return result.counts.off ? 2 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
