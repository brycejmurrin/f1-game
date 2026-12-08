#!/usr/bin/env node
/**
 * @doc A selected browser leg's early exit: stop before the spec when a guard, node-suite or sweep job of this run is red.
 * @section runner
 * @skill steward
 *
 *   node tools/ci/leg-early-exit.mjs            # in a `selected` leg: exit 1 with a ::error:: when the run is already red
 *   node tools/ci/leg-early-exit.mjs --dry-run  # print the verdict, always exit 0
 *   node tools/ci/leg-early-exit.mjs --watch <train pr>   # train-red-watch.yml: kick the train build on the first red of the
 *                                                         # train's ci.yml run (HEAD_SHA finds it; watchVerdict)
 *
 * WHY (CI review 2026-12-03 row 8, PR #8353). Failed PR runs spent about 520 runner-hours a week, 44% of it after the
 * first red, and in 16 of 21 sampled failed runs every browser leg was green: the legs ran to the end of a run whose
 * verdict a guard or node job had already decided. `selected` deliberately has no `needs: guards` (ci.yml, the comment
 * on the job: the queue hop cost more than the 4-in-100 red runs), so the edge is not added here either. Each leg
 * reads this run's jobs instead, once before its setup and once just before its spec, and stops when one of them has
 * already FAILED.
 *
 * THE LEG FAILS, IT NEVER PASSES. A leg that skipped its spec and reported success would be a green with no
 * execution behind it: a re-run of the failed jobs would then re-run the guard alone and could turn the run green
 * with these legs never run. A failed leg is re-run with the rest, and the run was red anyway (selected-verdict and
 * ci-verdict both need `guards`). The ::error:: names the job that stopped it, so triage reads the cause, not the leg.
 *
 * Only this run's attempt is read (`attempts/<n>/jobs`), so a re-run attempt is never stopped by the attempt before
 * it. Only failure / timed_out stop a leg (lib/conclusions.mjs FAILED_JOB): a cancelled or still-running job never
 * does. Every lookup problem is "carry on" (the cost of a wrong carry-on is today's behaviour: the leg runs).
 * Needs `gh` with GH_TOKEN (actions:read), GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT; --watch needs
 * GITHUB_REPOSITORY and HEAD_SHA (the train PR's head) instead of the run ids.
 */
import { ghSpawn } from "../lib/gh-cli.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { FAILED_JOB } from "./lib/conclusions.mjs";

/** The non-browser jobs whose red decides the run before any browser leg can (ci.yml job names; a Pages call's
 *  `ci / ` prefix is stripped). Prefixes, so the shards and matrix rows match too. */
export const STOP_ON = Object.freeze(["Structural guards", "Pure-node unit suites", "Per-circuit geometry sweeps", "Parts option-resolution census", "Workflow and shader lints"]);
const PER_PAGE = 100;
const MAX_PAGES = 5;

const strip = (name) => String(name || "").replace(/^ci \/ /, "");

/** The first job of `jobs` that is one of STOP_ON and has failed, or null. Pure. */
export function upstreamRed(jobs) {
  for (const j of jobs || []) {
    const name = strip(j && j.name);
    if (!STOP_ON.some((p) => name === p || name.startsWith(`${p} (`))) continue;
    if (j.status === "completed" && FAILED_JOB.has(String(j.conclusion || ""))) return { name, conclusion: j.conclusion, url: j.html_url || "" };
  }
  return null;
}

/** WATCH (row G, #9340): train-red-watch.yml on a merge train's PR polls that PR's ci.yml run (found by HEAD_SHA:
 *  the watch is its own workflow since 2026-12-08, out of ci.yml, whose actions: write made pages.yml's call fail to
 *  start) with `--watch <train pr>` and, on the first failed STOP_ON job, dispatches land.yml's red-train kick, so the build
 *  fails the train fast (it waited for the cron or the 30-min sweep: #9295's guard failed at 05:49:24, its train
 *  closed at 06:05:02). The verdict on one read of the run's jobs. Pure. `kick`: a STOP_ON job failed; `done`: the
 *  `Structural guards` aggregate and every STOP_ON job completed with none failed; else `wait`. Quarantine stays the
 *  build's (failFastJob): this only starts a build. */
export function watchVerdict(jobs) {
  const red = upstreamRed(jobs);
  if (red) return { act: "kick", red };
  const rows = (jobs || []).map((j) => ({ name: strip(j && j.name), status: j && j.status }));
  const guardsDone = rows.some((j) => j.name === "Structural guards" && j.status === "completed");
  const open = rows.filter((j) => STOP_ON.some((p) => j.name === p || j.name.startsWith(`${p} (`)) && j.status !== "completed");
  return guardsDone && !open.length ? { act: "done" } : { act: "wait" };
}

/** The land.yml red-train kick's dispatch arguments for train PR `pr` (land.yml `red` input: never defers). Pure. */
export function kickArgs(repo, pr) {
  return ["api", "--method", "POST", `repos/${repo}/actions/workflows/land.yml/dispatches`,
    "-f", `ref=${DEPLOY_BRANCH}`, "-f", "inputs[stale]=true", "-f", `inputs[red]=${pr}`];
}

/** Poll until watchVerdict says kick or done, or `maxMs` passes. `read(env)` answers `{ id, jobs }` for the train's
 *  CI run (ciRunJobs), or null. Every read failure, and a run not created yet, waits (a missed kick costs the old
 *  behaviour: the cron or sweep closes the train). Returns the last verdict; `kicked` is the dispatch's success. */
export function watchRun({ env = process.env, pr, read = ciRunJobs, run = spawnSync, sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  everyMs = 20_000, maxMs = 25 * 60_000, closeMs = 10 * 60_000, now = Date.now, log = (s) => console.log(s) }) {
  const end = now() + maxMs;
  for (;;) {
    const got = read(env);
    const v = got ? watchVerdict(got.jobs) : { act: "wait" };
    if (v.act === "kick") {
      const r = run("gh", kickArgs(env.GITHUB_REPOSITORY, pr), { encoding: "utf8" });
      const kicked = r.status === 0;
      log(kicked ? `train-red-watch: ${v.red.name} concluded ${v.red.conclusion}; the train build is kicked (red=${pr}) and closes train #${pr}`
        : `::warning::train-red-watch: ${v.red.name} failed but the kick dispatch failed (${String(r.stderr || r.status).trim().split("\n")[0]}); the next cron or sweep build closes this train`);
      return { ...v, kicked, cancelled: kicked && cancelWhenClosed({ env, pr, runId: got.id, run, sleep, everyMs, end: now() + closeMs, now, log }) };
    }
    if (v.act === "done") { log("train-red-watch: every guard, node-suite, sweep and lint job passed; nothing to kick"); return v; }
    if (now() + everyMs > end) { log("train-red-watch: out of time with jobs still running; the cron or sweep build reads this train"); return v; }
    sleep(everyMs);
  }
}

/** STOP A CLOSED TRAIN'S LEGS (#9345 row E): after the kick, wait for the build to CLOSE train `pr`, then cancel its
 *  CI run `runId`, so its queued browser legs never start (they did on #9295 after its guard red). Only on the close: a failure
 *  the build excuses as a quarantined flake leaves the train open, and then nothing is cancelled. Returns whether the
 *  cancel was sent. Every read failure waits; out of time cancels nothing. */
export function cancelWhenClosed({ env, pr, runId: id, run = spawnSync, sleep, everyMs = 20_000, end, now = Date.now, log = (s) => console.log(s) }) {
  const { GITHUB_REPOSITORY: repo } = env;
  if (!repo || !/^\d+$/.test(String(id || ""))) return false;
  for (;;) {
    const r = run("gh", ["api", `repos/${repo}/pulls/${pr}`, "--jq", ".state"], { encoding: "utf8" });
    if (r.status === 0 && String(r.stdout).trim() === "closed") {
      log(`train-red-watch: train #${pr} is closed; cancelling its CI run (${id}) so its remaining legs never start`);
      const c = run("gh", ["api", "--method", "POST", `repos/${repo}/actions/runs/${id}/cancel`], { encoding: "utf8" });
      if (c.status !== 0) log(`::warning::train-red-watch: the cancel failed (${String(c.stderr || c.status).trim().split("\n")[0]}); the legs' own early exit stops them`);
      return c.status === 0;
    }
    if (now() + everyMs > end) { log(`train-red-watch: train #${pr} still open (the build waits, e.g. on a quarantined flake); nothing cancelled`); return false; }
    sleep(everyMs);
  }
}

/** The newest ci.yml pull_request run on `sha` as `{ id, attempt }`, from one listing's JSON text; null when none. Pure. */
export function newestCiRun(listing, sha) {
  let runs;
  try { runs = JSON.parse(listing).workflow_runs || []; } catch { return null; }
  const r = runs.filter((x) => x && x.head_sha === sha && x.event === "pull_request")
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || b.id - a.id)[0];
  return r ? { id: r.id, attempt: r.run_attempt || 1 } : null;
}

/** The train PR's ci.yml run on HEAD_SHA and its latest attempt's jobs as `{ id, jobs }`, or null (no run yet, or a
 *  read failed). */
export function ciRunJobs(env, gh = ghSpawn) {
  const { GITHUB_REPOSITORY: repo, HEAD_SHA: sha } = env;
  if (!repo || !/^[0-9a-f]{40}$/.test(String(sha || ""))) return null;
  const r = gh(["api", `repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=pull_request&per_page=20`]);
  if (r.status !== 0) return null;
  const ci = newestCiRun(r.stdout, sha);
  if (!ci) return null;
  const jobs = jobsOfAttempt({ GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: String(ci.id), GITHUB_RUN_ATTEMPT: String(ci.attempt) }, gh);
  return jobs ? { id: ci.id, jobs } : null;
}

/** One run attempt's jobs, or null when a page could not be read. */
function jobsOfAttempt(env, gh = ghSpawn) {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = env;
  if (!repo || !run) return null;
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = gh(["api", `repos/${repo}/actions/runs/${run}/attempts/${attempt || 1}/jobs?per_page=${PER_PAGE}&page=${page}`],
      { maxBuffer: 32 << 20 });
    if (r.status !== 0) return null;
    let jobs;
    try { jobs = JSON.parse(r.stdout).jobs || []; } catch { return null; }
    out.push(...jobs);
    if (jobs.length < PER_PAGE) break;
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("usage: node tools/ci/leg-early-exit.mjs [--dry-run | --watch <train pr>]\n  exit 1 (::error::) when a guard, node-suite or sweep job of this run attempt has failed; else exit 0.");
    process.exit(0);
  }
  const w = argv.indexOf("--watch");
  if (w >= 0) {
    const pr = argv[w + 1] || "";
    if (!/^\d+$/.test(pr)) { console.log("::warning::train-red-watch: --watch needs the train PR number"); process.exit(0); }
    watchRun({ pr });
    process.exit(0);   // advisory: the watch never reds the run
  }
  const jobs = jobsOfAttempt(process.env);
  if (!jobs) { console.log("leg-early-exit: could not read this run's jobs — the leg runs"); process.exit(0); }
  const red = upstreamRed(jobs);
  if (!red) { console.log(`leg-early-exit: no guard, node-suite or sweep job has failed (${jobs.length} jobs read) — the leg runs`); process.exit(0); }
  console.log(`::error title=Stopped before the spec::${red.name} concluded ${red.conclusion}, so this run is already red; this browser leg stops instead of running its spec (tools/ci/leg-early-exit.mjs). Fix that job first. ${red.url}`);
  process.exit(argv.includes("--dry-run") ? 0 : 1);
}
