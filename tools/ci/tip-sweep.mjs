#!/usr/bin/env node
// @doc Tip sweep planner: every 2 h, the browser groups no merge since that group's last sweep routed (#7907, D4 A on #7517).
//
//   node tools/ci/tip-sweep.mjs               # print the plan for the deploy tip (reads past sweeps over REST)
//   node tools/ci/tip-sweep.mjs --json        # the plan as JSON
//   node tools/ci/tip-sweep.mjs --github      # and write `matrix` / `count` to GITHUB_OUTPUT (tip-sweep.yml)
//
// WHY (#7517 §3 row 6, decision D4 A). A merge runs only the browser groups pick-tests routes its files to, so a
// regression in a group no rule names stays invisible until a red train or the nightly finds it (B1b: perf-frametime
// sat 33 h unrouted). The sweep runs, on the deploy branch and outside the PR lanes, each group that some merge since
// the group's own last sweep left uncovered; tip-sweep.yml carries the plan and tip-alarm.yml posts the verdict.
//
// THE RULE, per group g (planGroup, pure). The merges since g's base (its newest sweep's sha; never swept: the
// first-parent commit BOOTSTRAP_HOURS before the tip) are walked oldest first. A merge that routes g covers g up to
// itself (its own run tested g); a merge with a runtime file (not docs or agent prose, IGNORABLE) that does not route
// g leaves g uncovered unless a LATER merge routes it. g is planned when the walk ends uncovered. A group whose last
// sweep was red is planned while the tip is unmoved too, so its bulletin closes only on a real green.
// Red carry-overs go first, then the stalest base; past MAX_GROUPS the rest are `deferred` and keep their base.
//
// Exit 0 always with --github: a lookup failure plans nothing and says why (the sweep is never a second red).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pick, DEPLOY_BRANCH } from "./pick-tests.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";

const USAGE = `usage: node tools/ci/tip-sweep.mjs [--json] [--github] [--max=<n>]
  (no flag)  print the plan for the deploy tip (reads past tip-sweep.yml runs over REST)
  --json     the plan as JSON
  --github   also write matrix / count to GITHUB_OUTPUT (tip-sweep.yml); ADMIT=0 plans nothing
  --max=<n>  groups per sweep (default 8, env SWEEP_MAX)`;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const WORKFLOW = "tip-sweep.yml";
/** A sweep job's name is `sweep <group>`; tip-alarm.mjs reads the verdict from those jobs. */
export const JOB_PREFIX = "sweep ";
export const MAX_GROUPS = 8;
/** The fleet-wide browser lanes (browser-group.yml GROUP LANES): sweep jobs share them, never a ninth runner. */
export const LANES = 8;
export const BOOTSTRAP_HOURS = 2;
/** Groups the sweep never runs: `webkit` has its own weekly schedule and engine install (browser-group.yml). A group
 *  with no file list (`test`, the whole suite) is never a sweep unit. */
export const EXCLUDED = new Set(["webkit"]);
/** Paths no browser spec can observe: docs and agent prose. Everything else is runtime for the sweep (coarse on
 *  purpose, like pick-tests: a tools/ or tests/ file may feed a spec). */
export const IGNORABLE = /^(docs\/|\.claude\/|\.cursor\/|\.codex\/|\.agents\/)|\.md$/;
const RED = new Set(["failure", "timed_out", "startup_failure"]);
const VERDICT = new Set(["success", ...RED]);

/** The sweepable browser groups (names without `test:`) of tests/groups.json `groups`, sorted. */
export function sweepGroups(groups) {
  return Object.entries(groups || {})
    .filter(([k, v]) => k.startsWith("test:") && v?.kind === "browser" && (v.files || []).length)
    .map(([k]) => k.slice("test:".length)).filter((g) => !EXCLUDED.has(g)).sort();
}

/** The groups pick-tests routes `files` to. */
export const routeGroups = (files) => new Set(pick(files).keys());

/**
 * One group's decision, pure. `merges` are the first-parent commits after the group's base up to the tip, oldest
 * first, each `{ sha, files }`; `route(files)` → Set of group names.
 * @returns {{ plan: boolean, reason: string }}
 */
export function planGroup({ group, merges = [], red = false, route = routeGroups }) {
  if (red) return { plan: true, reason: "its last sweep was red" };
  if (!merges.length) return { plan: false, reason: "the tip has not moved since its last sweep" };
  let uncovered = null;
  for (const m of merges) {
    const files = (m.files || []).filter((f) => !IGNORABLE.test(f));
    if (!files.length) continue;
    if (route(files).has(group)) uncovered = null;
    else uncovered ||= m.sha;
  }
  return uncovered
    ? { plan: true, reason: `no merge since ${String(uncovered).slice(0, 8)} routed it` }
    : { plan: false, reason: merges.some((m) => (m.files || []).some((f) => !IGNORABLE.test(f))) ? "every runtime merge since its last sweep routed it" : "only docs moved since its last sweep" };
}

/**
 * The whole plan, pure. `entries`: `{ group, merges, red, base, at }` per group (`at` the base sweep's time, "" when
 * never swept). @returns {{ include: {group, lane}[], deferred: string[], skipped: {group, reason}[], reasons: object }}
 */
export function planSweep({ entries = [], max = MAX_GROUPS, route = routeGroups }) {
  const planned = [];
  const skipped = [];
  const reasons = {};
  for (const e of entries) {
    const d = planGroup({ group: e.group, merges: e.merges, red: e.red, route });
    reasons[e.group] = d.reason;
    if (d.plan) planned.push(e); else skipped.push({ group: e.group, reason: d.reason });
  }
  planned.sort((a, b) => (Number(!!b.red) - Number(!!a.red)) || String(a.at || "").localeCompare(String(b.at || "")) || a.group.localeCompare(b.group));
  const take = planned.slice(0, Math.max(0, max));
  return {
    include: take.map((e, i) => ({ group: e.group, lane: (i % LANES) + 1 })),
    deferred: planned.slice(take.length).map((e) => e.group),
    skipped,
    reasons,
  };
}

/**
 * Each group's newest sweep, pure. `runs` are tip-sweep.yml runs (newest first) each with `jobs` (REST name and
 * conclusion). Only a job that reached a verdict counts; a cancelled or skipped job leaves the base where it was.
 * @returns {Map<string, {sha: string, red: boolean, at: string}>}
 */
export function lastSweeps(runs = []) {
  const out = new Map();
  for (const run of runs) {
    for (const j of run.jobs || []) {
      if (!String(j.name || "").startsWith(JOB_PREFIX) || !VERDICT.has(j.conclusion)) continue;
      const g = j.name.slice(JOB_PREFIX.length).trim();
      if (!out.has(g)) out.set(g, { sha: run.head_sha, red: RED.has(j.conclusion), at: run.created_at || "" });
    }
  }
  return out;
}

const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] }).trim();
const gh = (args) => execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });

/** The first-parent commits in (base, tip], oldest first, with their first-parent file lists; null when `base` is
 *  not in the fetched history. */
export function mergesSince(base, tip, cache = new Map()) {
  try { git(["merge-base", "--is-ancestor", base, tip]); } catch { return null; }
  const shas = git(["rev-list", "--first-parent", "--reverse", `${base}..${tip}`]).split("\n").filter(Boolean);
  return shas.map((sha) => {
    if (!cache.has(sha)) cache.set(sha, git(["diff-tree", "--no-commit-id", "--name-only", "-r", "-m", "--first-parent", sha]).split("\n").filter(Boolean));
    return { sha, files: cache.get(sha) };
  });
}

function readRuns(repo, branch) {
  const runs = JSON.parse(gh([`repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=${encodeURIComponent(branch)}&status=completed&per_page=20`])).workflow_runs || [];
  return runs.map((r) => ({ ...r, jobs: JSON.parse(gh([`repos/${repo}/actions/runs/${r.id}/jobs?filter=latest&per_page=100`])).jobs || [] }));
}

export function buildPlan({ repo, branch = DEPLOY_BRANCH, tip = "HEAD", runs, max = MAX_GROUPS, groups } = {}) {
  const tipSha = git(["rev-parse", tip]);
  const all = sweepGroups(groups || JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups);
  const swept = lastSweeps(runs || readRuns(repo, branch));
  const tipTime = Number(git(["log", "-1", "--format=%ct", tipSha]));
  const boot = git(["rev-list", "-1", "--first-parent", `--before=${tipTime - BOOTSTRAP_HOURS * 3600}`, tipSha]) || tipSha;
  const cache = new Map();
  const entries = all.map((group) => {
    const last = swept.get(group);
    const base = last?.sha || boot;
    const merges = mergesSince(base, tipSha, cache);
    // A base outside the fetched history (force-moved or older than the checkout) cannot be walked: sweep the group.
    return { group, base, at: last?.at || "", red: !!last?.red, merges: merges ?? [{ sha: base, files: ["(base not in history)"] }] };
  });
  return { tip: tipSha, ...planSweep({ entries, max }) };
}

function main(argv) {
  exitIfHelp(argv, USAGE);
  const json = argv.includes("--json");
  const github = argv.includes("--github");
  const maxArg = argv.find((a) => a.startsWith("--max="));
  const max = maxArg ? Number(maxArg.slice(6)) : Number(process.env.SWEEP_MAX || MAX_GROUPS);
  const repo = process.env.GITHUB_REPOSITORY || "brycejmurrin/f1-game";
  const branch = process.env.DEPLOY_BRANCH || DEPLOY_BRANCH;
  const summary = (line) => { if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`); };
  let plan;
  if (github && process.env.ADMIT === "0") {
    plan = { tip: "", include: [], deferred: [], skipped: [], reasons: {}, note: "Linux queue busy (queue-depth --admit-optional): every group keeps its base for the next sweep" };
  } else {
    try { plan = buildPlan({ repo, branch, max }); } catch (e) {
      if (!github) throw e;
      plan = { tip: "", include: [], deferred: [], skipped: [], reasons: {}, note: `lookup failed (${String(e.stderr || e.message).trim().split("\n")[0]}); nothing swept` };
      console.log(`::warning::tip-sweep: ${plan.note}`);
    }
  }
  const lines = [`= tip-sweep ${plan.include.length} group(s)${plan.tip ? ` on ${plan.tip.slice(0, 8)}` : ""}${plan.note ? `: ${plan.note}` : ""}`];
  for (const { group } of plan.include) lines.push(`  sweep ${group}: ${plan.reasons[group]}`);
  if (plan.deferred.length) lines.push(`  deferred past the cap of ${max}: ${plan.deferred.join(", ")}`);
  for (const s of plan.skipped) lines.push(`  skip ${s.group}: ${s.reason}`);
  if (json) console.log(JSON.stringify(plan, null, 2)); else console.log(lines.join("\n"));
  if (github) {
    summary(lines.join("\n"));
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${JSON.stringify({ include: plan.include })}\ncount=${plan.include.length}\n`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main(process.argv.slice(2));
