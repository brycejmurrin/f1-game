#!/usr/bin/env node
/**
 * @doc A selected browser leg's early exit: stop before the spec when a guard, node-suite or sweep job of this run is red.
 * @section runner
 *
 *   node tools/ci/leg-early-exit.mjs            # in a `selected` leg: exit 1 with a ::error:: when the run is already red
 *   node tools/ci/leg-early-exit.mjs --dry-run  # print the verdict, always exit 0
 *   node tools/ci/leg-early-exit.mjs --watch <train pr>   # train-red-watch.yml: kick the train build on the first red of the
 *                                                         # train's ci.yml run for the triggering PR, head and event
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
 * On a merge train's run (head ref `train/`) a leg also stops when a car's live head moved since the fold
 * (TRAIN-STALE, #10763; trainStale below). Needs `gh` with GH_TOKEN (actions:read), GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT; --watch needs
 * GITHUB_REPOSITORY, HEAD_SHA, HEAD_REF, PR_ACTION and PR_EVENT_AT instead of the run ids.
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

/** WATCH (row G, #9340): train-red-watch.yml on a merge train's PR polls that PR's ci.yml run:
 *  the watch is its own workflow since 2026-12-08, out of ci.yml, whose actions: write made pages.yml's call fail to
 *  start. On the first failed STOP_ON job, it dispatches land.yml's red-train kick, so the build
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

/** merge-train.mjs TRAIN_MARK. A copy, not an import: train-red-watch.yml runs this file from a sparse checkout of
 *  tools/ci and tools/lib, and merge-train.mjs imports tools/check. ci-leg-early-exit.test.mjs pins the two equal. */
export const TRAIN_MARK = /<!-- merge-train (\{[^\n]*\}) -->/;

/** A SPECULATIVE stacked train PR: a `train/` head, no `land` label, and a manifest that names the open train it sits
 *  `onto` (merge-train.mjs isStackPr; the parity test pins the two on the same rows). The build skips such a PR, so a
 *  red kick for it is wasted until a promote adds `land` (#10654 row 2). Pure. */
export function speculativeStack(p) {
  if (!String(p?.head?.ref || "").startsWith("train/")) return false;
  if ((p?.labels || []).some((l) => (typeof l === "string" ? l : l?.name) === "land")) return false;
  const m = TRAIN_MARK.exec(String(p?.body || ""));
  if (!m) return false;
  try { const j = JSON.parse(m[1]); return Number.isInteger(j?.onto) && j.onto > 0; } catch { return false; }
}

const WORKFLOW_PATH = ".github/workflows/ci.yml";
const ACTIVE_RUN = new Set(["queued", "pending", "requested", "waiting", "in_progress"]);

function watchIdentity(env, pr) {
  const { GITHUB_REPOSITORY: repo, HEAD_SHA: sha, HEAD_REF: headRef, PR_ACTION: action, PR_EVENT_AT: eventAt } = env;
  const at = Date.parse(eventAt);
  if (!repo || !/^[0-9a-f]{40}$/.test(sha || "") || !headRef?.startsWith("train/") || !/^[1-9]\d*$/.test(String(pr))
      || !["opened", "synchronize", "reopened"].includes(action) || !Number.isFinite(at)) return null;
  return { repo, pr: Number(pr), sha, headRef, action, at };
}

/** The train PR for `--watch <pr>`. A workflow_run webhook can carry an empty `pull_requests` (GitHub fills it late or
 *  not at all), so train-red-watch.yml then passes `--watch ""`: resolve the one open deploy-base PR whose head is
 *  HEAD_REF (a `train/` branch). Returns { pr } or { error } (one log line); never throws. Orchestrator 7802333410. */
export function resolveWatchPr({ pr, env = process.env, gh = ghSpawn }) {
  if (/^[1-9]\d*$/.test(String(pr ?? ""))) return { pr: String(pr) };
  if (String(pr ?? "") !== "") return { error: `::warning::train-red-watch: --watch needs the train PR number (got "${pr}"); nothing watched` };
  const { GITHUB_REPOSITORY: repo, HEAD_REF: ref } = env;
  if (!repo || !String(ref || "").startsWith("train/")) {
    return { error: `::warning::train-red-watch: no PR on the CI run and HEAD_REF "${ref || ""}" is not a train/ branch; nothing watched` };
  }
  const owner = repo.split("/")[0];
  const pulls = getJson(gh, `repos/${repo}/pulls?state=open&base=${encodeURIComponent(DEPLOY_BRANCH)}&head=${encodeURIComponent(`${owner}:${ref}`)}&per_page=2`);
  const open = Array.isArray(pulls) ? pulls.filter((p) => p?.head?.ref === ref && Number.isSafeInteger(p?.number)) : null;
  if (open?.length === 1) return { pr: String(open[0].number) };
  return { error: `::warning::train-red-watch: no PR on the CI run and ${open ? `${open.length} open PRs` : "an unreadable PR list"} for ${ref}; nothing watched` };
}

function getJson(gh, path) {
  const response = gh(["api", path]);
  if (response.status !== 0) return null;
  try { return JSON.parse(response.stdout); } catch { return null; }
}

// GitHub lists issue events oldest first. An unread page or cap hit cannot prove the newest reopen.
function lastReopen({ repo, pr }, gh) {
  let latest = null;
  let ambiguous = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const events = getJson(gh, `repos/${repo}/issues/${pr}/events?per_page=${PER_PAGE}&page=${page}`);
    if (!Array.isArray(events)) return null;
    for (const event of events) {
      if (event?.event !== "reopened") continue;
      ambiguous = latest?.created_at === event.created_at;
      latest = event;
    }
    if (events.length < PER_PAGE) {
      if (!latest) return { at: -Infinity, id: null };
      const at = Date.parse(latest.created_at);
      return !ambiguous && Number.isFinite(at) && Number.isSafeInteger(latest.id) ? { at, id: latest.id } : null;
    }
  }
  return null;
}

function sameTrigger(watch, gh) {
  const reopen = lastReopen(watch, gh);
  if (!reopen) return false;
  return watch.action === "reopened" ? reopen.id === watch.reopenId : reopen.at < watch.at;
}

function currentPull(watch, gh) {
  const pr = getJson(gh, `repos/${watch.repo}/pulls/${watch.pr}`);
  return pr?.number === watch.pr && pr.head?.sha === watch.sha && pr.head.ref === watch.headRef
    && pr.head.repo?.full_name === watch.repo && pr.base?.ref === DEPLOY_BRANCH ? pr : null;
}

function matchesCiSource(run, watch) {
  const createdAt = Date.parse(run?.created_at);
  // A run queued in the reopen second is indistinguishable from one queued just before it.
  const fresh = watch.action === "reopened" ? createdAt > watch.at : createdAt >= watch.at;
  return run?.event === "pull_request" && typeof run.path === "string" && run.path.split("@")[0] === WORKFLOW_PATH
    && run.head_sha === watch.sha && run.head_branch === watch.headRef && run.head_repository?.full_name === watch.repo
    && fresh;
}

function associatedPull(run, watch) {
  return Array.isArray(run.pull_requests) && run.pull_requests.some((pr) => pr?.number === watch.pr && pr.base?.ref === DEPLOY_BRANCH);
}

function currentCiRun(watch, observed, gh, closed = false) {
  const run = getJson(gh, `repos/${watch.repo}/actions/runs/${observed.id}`);
  if (!matchesCiSource(run, watch) || run.id !== observed.id || run.run_attempt !== observed.attempt || run.created_at !== observed.createdAt) return null;
  // GitHub can clear a run's PR associations after closure. The original list proved this run belonged to the PR.
  if (!associatedPull(run, watch) && !(closed && Array.isArray(run.pull_requests) && !run.pull_requests.length)) return null;
  return run;
}

/** Poll once a minute for the triggering PR event's CI attempt (#13154 F5 R5: every 20 s was three times the API reads). Read failures and indexing delays wait within the existing bound. */
export function watchRun({ env = process.env, pr, read = ciRunJobs, run = spawnSync, sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  everyMs = 60_000, maxMs = 25 * 60_000, closeMs = 10 * 60_000, now = Date.now, log = (s) => console.log(s) }) {
  const identity = watchIdentity(env, pr);
  if (!identity) { log("::warning::train-red-watch: PR event identity unavailable; nothing kicked or cancelled"); return { act: "wait" }; }
  const gh = (args, opts) => ghSpawn(args, opts, run);
  let watch = identity.action === "reopened" ? null : identity;
  let held = false;
  const end = now() + maxMs;
  for (;;) {
    if (!watch) {
      const reopen = lastReopen(identity, gh);
      // An old watch replay must not switch to a later reopen's CI.
      if (reopen?.at === identity.at) watch = { ...identity, reopenId: reopen.id };
    }
    const got = watch ? read(watch, gh) : null;
    const v = got ? watchVerdict(got.jobs) : { act: "wait" };
    const pull = v.act === "kick" ? currentPull(watch, gh) : null;
    if (pull?.state === "open" && speculativeStack(pull)) {
      // #10654 row 2: the build ignores a speculative stack, so a kick now buys only a wasted screen. Keep watching:
      // a promote adds `land` to this PR with no new event or run, and the promoted train is then kicked from here.
      if (!held) log(`train-red-watch: ${v.red.name} concluded ${v.red.conclusion} on speculative stack #${pr}; no kick until it is promoted`);
      held = true;
    } else if (pull?.state === "open" && sameTrigger(watch, gh) && currentCiRun(watch, got, gh)) {
      const r = gh(kickArgs(watch.repo, pr));
      const kicked = r.status === 0;
      log(kicked ? `train-red-watch: ${v.red.name} concluded ${v.red.conclusion}; the train build is kicked (red=${pr}) and closes train #${pr}`
        : `::warning::train-red-watch: ${v.red.name} failed but the kick dispatch failed (${String(r.stderr || r.status).trim().split("\n")[0]}); the next cron or sweep build closes this train`);
      return { ...v, kicked, cancelled: kicked && cancelWhenClosed({ watch, observed: got, gh, sleep, everyMs, end: now() + closeMs, now, log }) };
    }
    if (v.act === "done") { log("train-red-watch: every guard, node-suite, sweep and lint job passed; nothing to kick"); return v; }
    if (now() + everyMs > end) { log("train-red-watch: out of time without a current verified failure; the cron or sweep build reads this train"); return { act: "wait" }; }
    sleep(everyMs);
  }
}

/** STOP A CLOSED TRAIN'S LEGS (#9345 row E): after the kick, wait for the build to CLOSE train `pr`, then cancel its
 *  CI run `runId`, so its queued browser legs never start (they did on #9295 after its guard red). Only on the close: a failure
 *  the build excuses as a quarantined flake leaves the train open, and then nothing is cancelled. Returns whether the
 *  cancel was sent. Every read failure waits; out of time cancels nothing. */
function cancelWhenClosed({ watch, observed, gh, sleep, everyMs, end, now, log }) {
  const { repo, pr } = watch;
  const { id } = observed;
  for (;;) {
    const pull = currentPull(watch, gh);
    if (pull?.state === "closed") {
      const run = pull.merged === false && sameTrigger(watch, gh) ? currentCiRun(watch, observed, gh, true) : null;
      if (!ACTIVE_RUN.has(run?.status)) {
        log(`train-red-watch: train #${pr} is closed but the watched CI run/attempt is no longer active and verified; nothing cancelled`);
        return false;
      }
      log(`train-red-watch: train #${pr} is closed; cancelling its CI run (${id}) so its remaining legs never start`);
      const c = gh(["api", "--method", "POST", `repos/${repo}/actions/runs/${id}/cancel`]);
      if (c.status !== 0) log(`::warning::train-red-watch: the cancel failed (${String(c.stderr || c.status).trim().split("\n")[0]}); the legs' own early exit stops them`);
      return c.status === 0;
    }
    if (now() + everyMs > end) { log(`train-red-watch: closure of train #${pr} on the watched head was not verified; nothing cancelled`); return false; }
    sleep(everyMs);
  }
}

/** Newest exact-source run covering the PR's trigger. Unindexed or ambiguous evidence waits. */
export function newestCiRun(listing, watch) {
  let runs;
  try { runs = JSON.parse(listing).workflow_runs || []; } catch { return null; }
  if (!Array.isArray(runs)) return null;
  const r = runs.filter((x) => matchesCiSource(x, watch))
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || b.id - a.id)[0];
  return r && associatedPull(r, watch) && Number.isSafeInteger(r.id) && r.id > 0 && Number.isSafeInteger(r.run_attempt) && r.run_attempt > 0
    ? { id: r.id, attempt: r.run_attempt, createdAt: r.created_at } : null;
}

/** The current CI run's identity and latest attempt's jobs, or null for missing or incomplete evidence. */
export function ciRunJobs(watch, gh = ghSpawn) {
  const { repo, sha } = watch;
  const r = gh(["api", `repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=pull_request&per_page=20`]);
  if (r.status !== 0) return null;
  const ci = newestCiRun(r.stdout, watch);
  if (!ci) return null;
  const jobs = jobsOfAttempt({ GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: String(ci.id), GITHUB_RUN_ATTEMPT: String(ci.attempt) }, gh);
  return jobs ? { ...ci, jobs } : null;
}

/* TRAIN-STALE (#10763): a merge train's run spent a whole screen and CI cycle on a car whose head had already moved
 * (#10761 carried #10687 at b823eb9e after its fix d1bf2ca6 was pushed); merge-train's trainRow refuses that train at
 * merge time anyway (`#n head moved to …`), so its legs' minutes buy nothing. On a train PR's run (head ref `train/`)
 * a leg's first ask re-reads the train body's manifest and the cars' live heads (API BUDGET below), and stops (red, never green) on the first
 * moved one; train-red-watch.yml then kicks the build that closes the train. Every lookup problem is "carry on". */

/** The PR number of a pull_request run (`refs/pull/<n>/merge`), or null. Pure. */
export function runPr(env) {
  const m = /^refs\/pull\/([1-9]\d*)\/(?:merge|head)$/.exec(String(env?.GITHUB_REF || ""));
  return m ? Number(m[1]) : null;
}

/** The cars of `manifest` whose live head (`heads`: a Map pr → sha of the open PRs read) differs from the head the
 *  train folded. A car not in `heads` (merged, closed, or past the one page read) is skipped: carry on. Pure. */
export function movedCars(manifest, heads) {
  const moved = [];
  for (const c of manifest?.cars || []) {
    const now = String(heads?.get(c.pr) || "").toLowerCase();
    if (/^[0-9a-f]{40}$/.test(now) && now !== c.head) moved.push({ pr: c.pr, from: c.head, to: now });
  }
  return moved;
}

/** API BUDGET (orchestrator review of #10765): a train runs ~25 legs x 2 asks, and GITHUB_TOKEN has ~1,000 REST
 *  calls an hour per repo, so one GET per car (up to 20) per ask was ~1,000 calls a train run. The check reads ONE
 *  page of the deploy branch's open PRs (it carries the train's body and every open car's head), plus one GET of the
 *  train only when the page lacks it: at most 2 calls, and only on a job's FIRST ask (firstAsk). */
export const OPEN_PULLS = (repo) => `repos/${repo}/pulls?state=open&base=${DEPLOY_BRANCH}&per_page=${PER_PAGE}`;

/** This run's train staleness: null for a non-train PR run (no lookups) or any unreadable step, else the moved cars
 *  ([] when every car's head is unchanged). `parse` is merge-train's trainManifest (injected: the watch's sparse
 *  checkout has no tools/check, which merge-train.mjs imports). */
export function trainStale({ env = process.env, gh = ghSpawn, parse }) {
  const repo = env.GITHUB_REPOSITORY;
  if (!String(env.GITHUB_HEAD_REF || "").startsWith("train/") || !repo || typeof parse !== "function") return null;
  const pr = runPr(env);
  if (!pr) return null;
  const open = getJson(gh, OPEN_PULLS(repo));
  if (!Array.isArray(open)) return null;
  const heads = new Map(open.filter((p) => Number.isInteger(p?.number)).map((p) => [p.number, p.head?.sha]));
  const train = open.find((p) => p?.number === pr) || getJson(gh, `repos/${repo}/pulls/${pr}`);
  const manifest = train?.number === pr ? parse(train.body) : null;
  return manifest ? movedCars(manifest, heads) : null;
}

/** True on a job's first ask, false on its later ones (the pre-spec ask): the first leaves a marker in the job's
 *  RUNNER_TEMP. No RUNNER_TEMP (a local run) is always a first ask; a marker that cannot be written still checks. */
export function firstAsk(env = process.env, files = fs) {
  if (!env.RUNNER_TEMP) return true;
  const mark = `${env.RUNNER_TEMP}/leg-early-exit-train.asked`;
  try { if (files.existsSync(mark)) return false; } catch { return true; }
  try { files.writeFileSync(mark, "1\n"); } catch { /* carry on: one more check, still bounded */ }
  return true;
}

/** The ::error:: line for moved cars. Pure. */
export const staleLine = (moved) => `::error title=TRAIN-STALE::${moved.map((m) => `TRAIN-STALE #${m.pr} head moved ${m.from.slice(0, 7)}→${m.to.slice(0, 7)}`).join("; ")}`
  + " — merge-gate refuses this train at merge time, so this browser leg stops instead of running its spec (tools/ci/leg-early-exit.mjs). The next train carries the new head.";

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
    try { jobs = JSON.parse(r.stdout).jobs; } catch { return null; }
    if (!Array.isArray(jobs)) return null;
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
    const got = resolveWatchPr({ pr: argv[w + 1] ?? "" });
    if (got.error) { console.log(got.error); process.exit(0); }
    watchRun({ pr: got.pr });
    process.exit(0);   // advisory: the watch never reds the run
  }
  const jobs = jobsOfAttempt(process.env);
  if (!jobs) { console.log("leg-early-exit: could not read this run's jobs — the leg runs"); process.exit(0); }
  const red = upstreamRed(jobs);
  if (!red) {
    let moved = null;
    if (String(process.env.GITHUB_HEAD_REF || "").startsWith("train/") && firstAsk()) {
      try { moved = trainStale({ parse: (await import("./merge-train.mjs")).trainManifest }); } catch { moved = null; }
    }
    if (moved?.length) { console.log(staleLine(moved)); process.exit(argv.includes("--dry-run") ? 0 : 1); }
    console.log(`leg-early-exit: no guard, node-suite or sweep job has failed (${jobs.length} jobs read)${moved ? `; every train car's head is unchanged (${moved.length} moved)` : ""} — the leg runs`);
    process.exit(0);
  }
  console.log(`::error title=Stopped before the spec::${red.name} concluded ${red.conclusion}, so this run is already red; this browser leg stops instead of running its spec (tools/ci/leg-early-exit.mjs). Fix that job first. ${red.url}`);
  process.exit(argv.includes("--dry-run") ? 0 : 1);
}
