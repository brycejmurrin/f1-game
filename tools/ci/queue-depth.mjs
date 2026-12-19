#!/usr/bin/env node
/**
 * @doc Informational queue gauge, never a push hold: queued + running JOBS by OS vs 40 Linux / 5 macOS slots.
 * @section runner
 * @skill dispatcher
 *
 * AGENTS.md rule 4's informational gauge (nothing holds a push on it). It replaced
 * a push hold that counted queued RUNS (">15"), but a
 * run's own queue wait is 0 for 95 % of runs — the backlog lives at JOB level.
 * Measured over 2,881 Linux jobs (docs/notes/ACTIONS-AUDIT-2026-10-14.md
 * finding 6): median job queue wait 2 s under 20 jobs in flight, 25 s at 20–35,
 * 86 s at 35–60, 264 s over 60. The account runs 40 standard and 5 macOS jobs
 * at once (GitHub Pro), so this counts jobs, by OS, against those slots.
 *
 *   node tools/ci/queue-depth.mjs            # one `= queue ok|hold (...)` line
 *   node tools/ci/queue-depth.mjs --json     # the same, as data
 *   node tools/ci/queue-depth.mjs --write    # also write apex-status/queue-depth.json (gitignored)
 *   node tools/ci/queue-depth.mjs --write /workspace/apex-status/queue-depth.json
 *   node tools/ci/queue-depth.mjs --push "git push -u origin cursor/x"   # skip when the push starts no CI
 *
 * INFORMATIONAL since 2026-10-16 (CI/CD review #2333 finding 7): nothing refuses
 * a push on this line any more — the pool ran at 39 of 40 slots all day and a
 * held push only moves its wait. The gauge state `hold` (exit 0, informational)
 * still reads when ANY of:
 *   Linux jobs in flight (queued + running) ≥ LINUX_HOLD (60; the account has 40 slots)
 *   queued jobs, any OS                     ≥ QUEUED_HOLD (10) — runner-queued only; a `pending`
 *                                             job waits in a CI concurrency lane and drives no hold
 *   macOS jobs in flight                    ≥ MACOS_SLOTS (5)
 *   the oldest queued Linux job's age       ≥ STARVED_AGE_MIN (10 min; #2266) while < LINUX_SLOTS/2 run
 * The line also prints the OBSERVED Linux running count and the oldest queued
 * age (#2266): on 2026-10-15 ~17:30Z only 7–12 Linux jobs ran while 25–36 sat
 * queued for up to 14 min, so the account had far fewer runners than the 40
 * the model assumes. A starved pool holds even under the count thresholds.
 * QUEUED RUNS FIRST (#2181, 2026-10-15). The list used to be in_progress first,
 * then queued, cut at MAX_RUNS: under load ≥ 30 runs are in progress, so no
 * queued run — where the queued jobs live — was ever read (the tool said 155
 * queued while a full scan found 545). Now runs with status queued are listed
 * (paged) alongside in_progress and pending; a round-robin sample of MAX_RUNS is
 * read job by job so empty queued attempts cannot hide running work (#6279).
 * Up to MAX_COUNTED more QUEUED runs are counted by
 * their jobs `total_count` (one per_page=1 call each; the sampled job gives
 * the OS). A count that skipped live runs is a lower bound: the line and the
 * hold reasons say `≥`.
 *
 * PUSHES THAT START NO CI ARE NOT HELD (#2182). `--push "<command>"` reads the
 * destination branch of every `git push` in the command (pushTargets); when
 * every one is a branch with no open PR (ci.yml runs on push for the deploy
 * branch only; every PR push, draft or ready, starts CI since 2026-11-03), it prints
 * `= queue skip — push starts no CI (…)` and exits 0 without measuring.
 * Anything it cannot resolve is measured as before. bash-guard.sh and
 * sync-pr.mjs --push call it this way.
 *
 * THE ONE WAITER (#2383). `--wait <min>` blocks in ONE background command instead of a
 * send_later → wake → re-run → narrate loop: it polls every `--interval` s (default 30, min 10),
 * prints one line per poll with the in-flight/queued TREND (`134→112→72`), and exits 0 on
 * `= queue ok`, 124 on timeout. Hysteresis: after a hold it stays "hold" until ok has held
 * for 2 min (HYSTERESIS_MS). Errors, truncated counts and estimates interrupt
 * that window. An API error is retried; three in a row exit 3.
 *
 * Exit: 0 ok or hold (the gauge never blocks; read the line), 2 bad args,
 * 3 no token / API unreachable, 124 --wait timeout.
 *
 * REST (read 2026-10-14):
 *   https://docs.github.com/en/rest/actions/workflow-runs?apiVersion=2022-11-28#list-workflow-runs-for-a-repository
 *     (re-read 2026-10-15: `status` filter accepts queued | in_progress | requested | waiting | pending
 *     among others — "only GitHub Actions can set a status of waiting, pending, or requested";
 *     per_page max 100, default 30; `total_count` required)
 *   https://docs.github.com/en/rest/actions/workflow-jobs?apiVersion=2022-11-28#list-jobs-for-a-workflow-run
 *     (job `status` queued | in_progress | completed | waiting | requested | pending; `labels`;
 *     `filter` latest (default) | all; per_page max 100; `total_count` required)
 *   https://docs.github.com/en/rest/pulls/pulls#list-pull-requests (`head=user:ref-name`, `state`)
 *   https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
 */
import fs from "node:fs";
import { gitTry } from "../lib/git-run.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api, urlFor } from "./github-api.mjs";   // githubToken + curl -K - (token on stdin) + 64 MB maxBuffer
import { batchGet, POOL as SNAPSHOT_POOL } from "../lib/pr-snapshot.mjs";
import { branchPrPath } from "./lib/gh-rows.mjs";
import { createSnapshot } from "../lib/pr-snapshot.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Concurrent standard (Linux) job slots on the account. */
export const LINUX_SLOTS = 40;
/** Linux jobs in flight at which a push only adds wait: full slots with an empty queue is normal use; median queue wait is 86 s up to here, 264 s above (ACTIONS-AUDIT-2026-10-14 finding 6). */
export const LINUX_HOLD = 60;
/** Concurrent macOS job slots on the account. */
export const MACOS_SLOTS = 5;
/** Minutes the oldest queued Linux job may wait before the pool counts as starved (#2266):
 *  the median wait at 35–60 jobs in flight is 86 s; on 2026-10-15 starved jobs sat 14 min. */
export const STARVED_AGE_MIN = 10;
/** Queued jobs (any OS) at which a push only adds wait: the 35–60 band's median is 86 s. */
export const QUEUED_HOLD = 10;
/** Live runs examined per call (one jobs request each). */
export const MAX_RUNS = 30;
/** Further QUEUED runs counted by jobs total_count (one per_page=1 request each). */
const MAX_COUNTED = 60;
/** Pages of 100 runs read per status. */
const MAX_PAGES = 3;
/** Concurrent job GETs in one curl --parallel round (pr-snapshot POOL). */
export const REQUEST_CONCURRENCY = SNAPSHOT_POOL;
/** Run statuses listed, waiting-for-a-runner first: that is where queued jobs live (#2181).
 *  2026-10-26 (system audit §7): `requested` and `waiting` runs hold no runner (a waiting
 *  run waits on an environment gate, a requested one for seconds), so they are not listed.
 *  `pending` IS listed again, last (2026-11-20): GitHub reports a whole CI run as
 *  `pending` while ANY of its jobs waits in a job-level `queue: max` group (ci.yml's
 *  selected lanes), even while other legs of that run are `in_progress` on runners.
 *  Measured 2026-11-20 14:58Z: run 44744533398 read `pending` with 6 legs in_progress;
 *  17 pending CI runs held all 24 running lane legs, and the gauge said "9 Linux jobs
 *  in flight" because it never read them. Pending JOBS are still counted apart. */
export const RUN_STATUSES = ["queued", "in_progress", "pending"];
const QUEUED_RUN = new Set(["queued"]);
export const DEFAULT_OUT = "apex-status/queue-depth.json";

/** Job statuses that wait for a runner; `waiting` (an environment gate) holds no slot. */
const QUEUED = new Set(["queued", "requested"]);
/**
 * `pending` is a job waiting in a concurrency group. GitHub does not
 * guarantee start order for the `queue: max` smoke and selected lanes (#5536).
 * It holds no runner, so it is counted apart (`laneWaiting`) and
 * drives no hold. Counting it as queued froze the gauge at hold for hours on
 * 2026-10-15 (30 "queued", oldest 101 min, while 7 of 40 runners worked).
 * docs.github.com/en/rest/actions/concurrency-groups lists a group's members as
 * `in_progress` / `pending`.
 */
const LANE_WAITING = "pending";

/** macOS when any runner label names it (macos-latest, macos-14, macos-15-xlarge …). */
export const isMac = (job) => (job?.labels || []).some((l) => /^macos/i.test(String(l)));

/**
 * Count live jobs by OS. Pure.
 * @param {Array<{status?:string, labels?:string[]}>} jobs
 */
export function countJobs(jobs) {
  const c = { linux: { running: 0, queued: 0, oldestQueuedAt: null }, macos: { running: 0, queued: 0, oldestQueuedAt: null }, laneWaiting: 0 };
  for (const j of jobs || []) {
    if (!j) continue;
    const os = isMac(j) ? c.macos : c.linux;
    if (j.status === "in_progress") os.running++;
    else if (j.status === LANE_WAITING) c.laneWaiting++;
    else if (QUEUED.has(j.status)) {
      os.queued++;
      const t = Date.parse(j.created_at);
      if (Number.isFinite(t) && (os.oldestQueuedAt === null || t < os.oldestQueuedAt)) os.oldestQueuedAt = t;
    }
  }
  return c;
}

/**
 * The verdict over counted jobs. Pure.
 * @param {ReturnType<typeof countJobs>} c
 * @param {{ runsExamined?: number, runsCounted?: number, runsLive?: number, trainRuns?: number, incomplete?: boolean, estimated?: boolean, now?: number }} [meta]
 */
export function evaluate(c, meta = {}) {
  const now = meta.now ?? Date.now();
  const age = (os) => os.oldestQueuedAt == null ? null : Math.max(0, Math.floor((now - os.oldestQueuedAt) / 60e3));
  const linuxAge = age(c.linux), macAge = age(c.macos);
  const linuxInFlight = c.linux.running + c.linux.queued;
  const macInFlight = c.macos.running + c.macos.queued;
  const queued = c.linux.queued + c.macos.queued;
  const runsExamined = meta.runsExamined ?? 0, runsCounted = meta.runsCounted ?? 0;
  const runsLive = meta.runsLive ?? runsExamined + runsCounted;
  const truncated = !!meta.incomplete || runsLive > runsExamined + runsCounted;
  // A truncated count is a lower bound: say so in the reason itself (#2181).
  const n = (x) => truncated ? `≥${x} (a lower bound)` : `${x}`;
  const reasons = [];
  if (linuxInFlight >= LINUX_HOLD) reasons.push(`Linux jobs in flight ${n(linuxInFlight)} ≥ ${LINUX_HOLD}`);
  if (queued >= QUEUED_HOLD) reasons.push(`queued jobs ${n(queued)} ≥ ${QUEUED_HOLD}`);
  if (macInFlight >= MACOS_SLOTS) reasons.push(`macOS jobs in flight ${n(macInFlight)} ≥ ${MACOS_SLOTS}`);
  // #2266: the 40-slot model assumes runners; a queue that does not move says
  // the pool is smaller than that, whatever the counts.
  // The age is from the job's created_at, which includes any time it waited
  // `pending` in a CI lane: a leg released after a long lane wait reads as old
  // for the seconds before a runner takes it. So age alone is not starvation;
  // it holds only while fewer than half the slots run (2026-10-15 23:27Z: hold
  // on one 115-min "queued" job with 36 running).
  if (linuxAge !== null && linuxAge >= STARVED_AGE_MIN && c.linux.running < LINUX_SLOTS / 2)
    reasons.push(`oldest queued Linux job ${linuxAge} min ≥ ${STARVED_AGE_MIN} (${c.linux.running} running: runners starved)`);
  return {
    verdict: reasons.length ? "hold" : "ok",
    hold: reasons.length > 0,
    reasons,
    linux: { ...c.linux, inFlight: linuxInFlight, slots: LINUX_SLOTS, oldestQueuedMin: linuxAge },
    macos: { ...c.macos, inFlight: macInFlight, slots: MACOS_SLOTS, oldestQueuedMin: macAge },
    queued,
    laneWaiting: c.laneWaiting ?? 0,
    runsExamined,
    runsCounted,
    runsLive,
    trainRuns: meta.trainRuns ?? 0,
    truncated,
    estimated: !!meta.estimated,
  };
}

/** @param {{ json?: { jobs?: object[], total_count?: number }, error?: string }} j */
function ingestJobsPage(j, run, page, jobs, incompleteRef) {
  if (j.error) return { error: `run #${run.id} jobs: ${j.error}` };
  if (!Array.isArray(j.json?.jobs)) return { error: `run #${run.id} jobs returned no job array` };
  const total = j.json.total_count;
  if (!Number.isInteger(total) || total < j.json.jobs.length) return { error: `run #${run.id} jobs returned invalid total_count` };
  jobs.push(...j.json.jobs);
  if ((j.json.jobs.length < 100 || page === MAX_PAGES) && (page - 1) * 100 + j.json.jobs.length < total) incompleteRef.v = true;
  return { done: j.json.jobs.length < 100 || page * 100 >= total };
}

function jobsPath(runId, page) {
  return `actions/runs/${runId}/jobs?per_page=100${page === 1 ? "" : `&page=${page}`}`;
}

function requestJobsMany(pathQsList, request, batch) {
  if (!batch) return pathQsList.map((p) => request(p));
  const out = [];
  for (let off = 0; off < pathQsList.length; off += REQUEST_CONCURRENCY) {
    const chunk = pathQsList.slice(off, off + REQUEST_CONCURRENCY);
    if (chunk.length === 1) { out.push(request(chunk[0])); continue; }
    const urls = chunk.map(urlFor);
    const got = batch(urls);
    if (!got) { out.push(...chunk.map((p) => request(p))); continue; }
    for (let i = 0; i < chunk.length; i++) {
      const hit = got.get(urls[i]);
      out.push(hit || { error: "missing batch reply" });
    }
  }
  return out;
}

/**
 * Read each run's job pages (serial `request`, or injectable `batch` of full URLs for tests / curl --parallel).
 * Stops early once a count-locked hold is proven (starvation-only holds keep reading).
 */
function fetchExaminedRunJobs(examined, { request, batch, jobs, incompleteRef }) {
  if (!batch) {
    for (const run of examined) {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const r = ingestJobsPage(request(jobsPath(run.id, page)), run, page, jobs, incompleteRef);
        if (r.error) return r;
        if (r.done) break;
      }
    }
    return { examined: examined.length };
  }
  const pageState = examined.map((run) => ({ run, page: 1, done: false }));
  while (pageState.some((st) => !st.done)) {
    const wave = pageState.filter((st) => !st.done);
    const paths = wave.map((st) => jobsPath(st.run.id, st.page));
    const replies = requestJobsMany(paths, request, batch);
    for (let i = 0; i < wave.length; i++) {
      const st = wave[i];
      const r = ingestJobsPage(replies[i], st.run, st.page, jobs, incompleteRef);
      if (r.error) return r;
      // Past MAX_PAGES the run is done as read: ingestJobsPage already set incomplete, as the serial loop does.
      if (r.done || st.page >= MAX_PAGES) st.done = true;
      else st.page += 1;
    }
  }
  return { examined: examined.length };
}

/** Sample or batch-fetch per_page=1 job totals for queued runs past the examination cap. */
function countQueuedRunJobs(queuedSlice, { request, batch, jobs, estimatedRef }) {
  const ingestOne = (j, run) => {
    if (j.error) return { error: `run #${run.id} jobs: ${j.error}` };
    const n = j.json?.total_count;
    if (!Array.isArray(j.json?.jobs) || !Number.isInteger(n) || n < j.json.jobs.length || (n > 0 && !j.json.jobs.length))
      return { error: `run #${run.id} jobs returned invalid sample` };
    if (n > 0) estimatedRef.v = true;
    const labels = j.json?.jobs?.[0]?.labels || [];
    const created_at = j.json?.jobs?.[0]?.created_at || run.created_at;
    for (let i = 0; i < n; i++) jobs.push({ status: "queued", labels, created_at });
    return { ok: true };
  };
  let counted = 0;
  for (let off = 0; off < queuedSlice.length; off += REQUEST_CONCURRENCY) {
    const slice = queuedSlice.slice(off, off + REQUEST_CONCURRENCY);
    const paths = slice.map((run) => `actions/runs/${run.id}/jobs?per_page=1`);
    const replies = requestJobsMany(paths, request, batch);
    for (let i = 0; i < slice.length; i++) {
      const r = ingestOne(replies[i], slice[i]);
      if (r.error) return { error: r.error, counted };
      counted += 1;
    }
  }
  return { counted };
}

/** The one verdict line (`= queue ok|hold (...)`). */
export function reportLine(v) {
  const counted = v.runsCounted ? `, ${v.runsCounted} queued runs counted by job total` : "";
  const more = v.truncated || v.runsCounted
    ? `; ${v.runsExamined} of ${v.runsLive} live runs examined${counted}${v.truncated ? ", a lower bound" : ""}` : "";
  // #2266: the observed concurrency (running) and the oldest wait, beside the model's slots.
  const seen = `; ${v.linux.running} Linux running${v.linux.oldestQueuedMin == null ? "" : `, oldest queued ${v.linux.oldestQueuedMin}m`}`
    + (v.laneWaiting ? `, ${v.laneWaiting} waiting in CI lanes` : "");
  return `= queue ${v.verdict} (${v.linux.inFlight} Linux jobs in flight / ${v.linux.slots}, ${v.queued} queued, `
    + `${v.macos.inFlight} macOS / ${v.macos.slots}${seen}${more})${v.hold ? ` — info: ${v.reasons.join("; ")} (informational since 2026-10-16: no push hold)` : ""}`;
}

/**
 * Live runs (queued/in_progress/pending; paged, deduped)
 * → `maxRuns` sampled round-robin by status, up to `maxCounted` further QUEUED runs
 * counted by jobs total_count → verdict. Injectable `request` for tests.
 * @param {{ request?: typeof api, batch?: (urls: string[]) => Map<string, { json?: any, cached?: boolean }>|null, maxRuns?: number, maxCounted?: number, now?: () => number }} [opts]
 */
export function measure(opts = {}) {
  const request = opts.request || api;
  const batch = opts.batch !== undefined ? opts.batch
    : opts.request ? null
    : (urls) => batchGet(urls, { pool: REQUEST_CONCURRENCY });
  const maxRuns = opts.maxRuns ?? MAX_RUNS;
  const maxCounted = opts.maxCounted ?? MAX_COUNTED;
  const nowMs = (opts.now || Date.now)();
  const runs = new Map();
  const incompleteRef = { v: false };
  const estimatedRef = { v: false };
  for (const status of RUN_STATUSES) {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = request(`actions/runs?status=${status}&per_page=100&page=${page}`);
      if (r.error) return { error: `runs (${status}): ${r.error}` };
      const list = r.json?.workflow_runs;
      if (!Array.isArray(list)) return { error: `runs (${status}) returned no run array` };
      const total = r.json.total_count;
      if (!Number.isInteger(total) || total < list.length) return { error: `runs (${status}) returned invalid total_count` };
      for (const run of list) {
        if (!run || !Number.isInteger(run.id)) { incompleteRef.v = true; continue; }
        if (!runs.has(run.id)) runs.set(run.id, { ...run, status });
      }
      if ((list.length < 100 || page === MAX_PAGES) && (page - 1) * 100 + list.length < total) incompleteRef.v = true;
      if (list.length < 100 || page * 100 >= total) break;
    }
  }
  const buckets = RUN_STATUSES.map((status) => [...runs.values()].filter((run) => run.status === status));
  const ordered = [];
  for (let i = 0; buckets.some((bucket) => i < bucket.length); i++) {
    for (const bucket of buckets) if (bucket[i]) ordered.push(bucket[i]);
  }
  const examined = ordered.slice(0, maxRuns);
  const jobs = [];
  const examinedRes = fetchExaminedRunJobs(examined, { request, batch, jobs, incompleteRef });
  if (examinedRes.error) return { error: examinedRes.error };
  const runsExamined = examinedRes.examined ?? examined.length;
  const countedRes = countQueuedRunJobs(ordered.slice(maxRuns).filter((r) => QUEUED_RUN.has(r.status)).slice(0, maxCounted),
    { request, batch, jobs, estimatedRef });
  if (countedRes.error) return { error: countedRes.error };
  const counted = countedRes.counted;
  const trainRuns = [...runs.values()].filter((r) => TRAIN_BRANCH.test(r.head_branch || "")).length;
  const v = evaluate(countJobs(jobs), { runsExamined, runsCounted: counted, runsLive: runs.size, trainRuns, incomplete: incompleteRef.v, estimated: estimatedRef.v, now: nowMs });
  return { at: new Date(nowMs).toISOString(), ...v, line: reportLine(v) };
}

// Optional browser groups and new workers leave room for land and Pages jobs.
export const OPTIONAL_LINUX_LIMIT = 35;
/** #9340 row K (2026-12-08): while a merge train's CI runs, optional work defers sooner. A sweep held 8 runners
 *  (tip-sweep.mjs LANES) while #9250's last browser shards queued 6-9 min at 35; 24 = the 40 slots less the 8 a
 *  sweep takes and 8 left for the train's late shards. */
export const OPTIONAL_LINUX_LIMIT_TRAIN = 24;
/** A live run on a merge-train branch (merge-train.mjs names them `train/<stamp>-<cars>`). */
export const TRAIN_BRANCH = /^train\//;

export function optionalWorkAdmission(snapshot) {
  const inFlight = snapshot.linux?.inFlight;
  if (snapshot.error || !Number.isFinite(inFlight) || inFlight < 0) {
    return { proceed: false, message: `queue depth unavailable (${snapshot.error || "no Linux job count"}); deferring` };
  }
  const count = snapshot.truncated ? `at least ${inFlight}` : String(inFlight);
  const train = snapshot.trainRuns > 0;
  const limit = train ? OPTIONAL_LINUX_LIMIT_TRAIN : OPTIONAL_LINUX_LIMIT;
  const why = train ? `limit ${limit} while ${snapshot.trainRuns} train run(s) are live` : `limit ${limit}`;
  if (inFlight >= limit) {
    return { proceed: false, message: `${count} Linux jobs in flight (${why})` };
  }
  if (snapshot.truncated || snapshot.estimated) {
    return { proceed: false, message: `${count} Linux jobs in flight; incomplete or estimated queue depth cannot establish spare capacity` };
  }
  return { proceed: true, message: `${count} Linux jobs in flight (${why})` };
}

// ── #2182: does this push start CI at all? ──────────────────────────────────
const DEPLOY = DEPLOY_BRANCH;
const OWNER = "brycejmurrin";
/** git push options that take a separate value. */
const PUSH_OPT_VALUE = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
/** git push options that push something other than named branches. */
const PUSH_WIDE = /^--(tags|all|branches|mirror|prune|delete)$|^-d$/;

/**
 * The destination branch of every `git … push` in a command, or null when any
 * one cannot be named (a tag/--all push, a detached HEAD, no push). Pure.
 * @param {string} text the command (quotes are treated as word breaks)
 * @param {string} current the checked-out branch ("" when detached)
 */
export function pushTargets(text, current) {
  const out = [];
  const re = /(?:^|[;&|({`'"\n]\s*)(?:[A-Za-z_]\w*=\S*\s+)*(?:\S*\/)?git((?:\s+-\S+(?:\s+[^-\s;&|'"]\S*)?)*?)\s+push\b([^;&|)`'"\n]*)/g;
  let m, found = 0;
  while ((m = re.exec(String(text || "")))) {
    found++;
    const toks = m[2].trim().split(/\s+/).filter(Boolean);
    const pos = [];
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (PUSH_WIDE.test(t)) return null;
      if (PUSH_OPT_VALUE.has(t)) { i++; continue; }
      if (t.startsWith("-")) continue;
      pos.push(t);
    }
    const refs = pos.slice(1);
    if (!refs.length) { if (!current) return null; out.push(current); continue; }
    for (const ref of refs) {
      let dst = ref.replace(/^\+/, "");
      if (dst.includes(":")) dst = dst.slice(dst.indexOf(":") + 1);
      dst = dst.replace(/^refs\/heads\//, "");
      if (dst === "HEAD" || dst === "@") { if (!current) return null; dst = current; }
      if (!dst || dst.includes("*") || dst.startsWith("refs/")) return null;
      out.push(dst);
    }
  }
  return found ? out : null;
}

/**
 * Does a push to `branch` start a CI run? The deploy branch's push starts
 * pages.yml (the train, which calls ci.yml); ci.yml runs on pull_request
 * otherwise, for every open PR — a draft gets the fast tier,
 * a ready PR the full tier (2026-11-03: no label or body-line opt-in).
 * `ci` is null when the lookup failed.
 */
export function pushStartsCi(branch, request = api) {
  if (branch === DEPLOY) return { ci: true, why: `${branch}: the deploy branch` };
  const r = request(branchPrPath(branch, { owner: OWNER, perPage: 10 }));
  if (r.error || !Array.isArray(r.json)) return { ci: null, why: `${branch}: PR lookup failed (${r.error || "no array"})` };
  if (!r.json.length) return { ci: false, why: `${branch}: no open PR` };
  const live = r.json.find((p) => !p.draft) || r.json[0];
  return { ci: true, why: `${branch}: PR #${live.number}${live.draft ? " (draft: fast tier)" : ""}` };
}

/** Skip the gauge only when every target is known to start no CI. */
export function pushVerdict(text, current, request = null) {
  const targets = pushTargets(text, current);
  if (!targets || !targets.length) return { skip: false, why: "push target unknown" };
  // Default transport: the shared ETag-cached PR snapshot (a 304 is free).
  let snap = null;
  if (!request) { snap = createSnapshot(); request = snap.get; }
  const reads = targets.map((b) => pushStartsCi(b, request));
  snap?.save();
  if (reads.some((x) => x.ci !== false)) return { skip: false, why: reads.map((x) => x.why).join("; ") };
  const why = reads.map((x) => x.why).join("; ");
  return { skip: true, why, line: `= queue skip — push starts no CI (${why}): not held` };
}

/** Minutes of continuous ok that turn a hold into a go (--wait). */
export const HYSTERESIS_MS = 2 * 60_000;
const WAIT_INTERVAL_S = 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const arrow = (xs) => xs.slice(-8).join("→");

/**
 * Poll `measureFn` until the gauge has read ok for HYSTERESIS_MS straight (→ 0),
 * or `minutes` pass (→ 124). Every poll reports one line ending in the
 * in-flight / queued trend. Injectable measure, clock and sleep for tests.
 * @returns {Promise<{code:number, trend:{inFlight:number[], queued:number[]}, last:object|null}>}
 */
export async function waitForOk({ minutes, intervalS = WAIT_INTERVAL_S, hysteresisMs = HYSTERESIS_MS, measureFn = measure, now = Date.now, wait = sleep, report = () => {} }) {
  const deadline = now() + minutes * 60_000;
  const trend = { inFlight: [], queued: [] };
  let okSince = null, errors = 0, last = null, status = "unknown";
  for (;;) {
    const v = measureFn();
    if (v.error) {
      okSince = null;
      status = "unknown";
      if (++errors >= 3) { report(`= queue unknown — API: ${v.error} (3 polls in a row)`); return { code: 3, trend, last }; }
      report(`= queue unknown — API: ${v.error}; retrying`);
    } else {
      errors = 0; last = v;
      trend.inFlight.push(v.linux.inFlight); trend.queued.push(v.queued);
      const incomplete = v.truncated || v.estimated;
      status = incomplete ? "unknown" : v.hold ? "hold" : "settling";
      okSince = status === "settling" ? (okSince ?? now()) : null;
      const settled = okSince !== null && now() - okSince >= hysteresisMs;
      const tail = `trend in-flight ${arrow(trend.inFlight)}, queued ${arrow(trend.queued)}`;
      if (settled) { report(`${v.line} — ok held ${Math.round((now() - okSince) / 1000)}s; ${tail}`); return { code: 0, trend, last }; }
      if (incomplete) report(`= queue unknown — ${v.truncated ? "truncated" : "estimated"} job count; ${tail}`);
      else if (okSince !== null) report(`= queue settling (ok for ${Math.round((now() - okSince) / 1000)}s of ${Math.round(hysteresisMs / 1000)}s) — ${tail}`);
      else report(`${v.line.replace(/ — .*/, "")} — ${v.reasons.join("; ")}; ${tail}`);
    }
    if (now() + intervalS * 1000 > deadline) {
      report(`= queue timeout — still ${status} after ${minutes} min; ${last ? `trend in-flight ${arrow(trend.inFlight)}, queued ${arrow(trend.queued)}` : "no reading"}`);
      return { code: 124, trend, last };
    }
    await wait(intervalS * 1000);
  }
}

export function parseArgs(argv) {
  const out = { json: false, write: null, push: null, wait: null, interval: WAIT_INTERVAL_S, intervalSet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--wait") { const n = Number(argv[++i]); if (!(n > 0)) return { error: "--wait needs a number of minutes > 0" }; out.wait = n; }
    else if (a === "--interval") { out.intervalSet = true; const n = Number(argv[++i]); if (!(n >= 10)) return { error: "--interval needs seconds ≥ 10" }; out.interval = n; }
    else if (a === "--push") { if (argv[i + 1] === undefined) return { error: "--push needs the push command" }; out.push = argv[++i]; }
    else if (a === "--write") out.write = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : DEFAULT_OUT;
    else return { error: `unknown arg: ${a}` };
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, `usage: node tools/ci/queue-depth.mjs [--json] [--write [path]] [--push "<git push command>"] [--wait <min> [--interval <s>]]
       node tools/ci/queue-depth.mjs --admit-optional

Counts queued + running Actions JOBS by OS against ${LINUX_SLOTS} Linux / ${MACOS_SLOTS} macOS slots.
Hold at ≥${LINUX_HOLD} Linux in flight, ≥${QUEUED_HOLD} queued, or ≥${MACOS_SLOTS} macOS. --write defaults to ${DEFAULT_OUT}.
--push: exit 0 with "= queue skip" when every pushed branch has no open PR.
--wait <min>: block (run it as ONE background task) until ok has held 2 min; prints the in-flight/queued trend each poll; exit 0 ok, 124 timeout.
--admit-optional: exit 1 at ${OPTIONAL_LINUX_LIMIT} Linux jobs in flight (${OPTIONAL_LINUX_LIMIT_TRAIN} while a train/* run is live) or unknown capacity to defer an optional browser group.
The normal gauge is informational and never holds a push (AGENTS.md rule 4).
Exit 0 = ok or hold (never blocks), 2 = bad args, 3 = API/token.`);
  if (argv.length === 1 && argv[0] === "--admit-optional") {
    const result = optionalWorkAdmission(measure());
    console.log(`= optional work ${result.proceed ? "admitted" : "deferred"} — ${result.message}`);
    process.exit(result.proceed ? 0 : 1);
  }
  const args = parseArgs(argv);
  if (args.error) { console.error(`queue-depth: ${args.error}`); process.exit(2); }
  if (args.intervalSet && args.wait == null) {
    console.error("queue-depth: --interval is only valid with --wait");
    process.exit(2);
  }
  if (args.push !== null) {
    const cur = gitTry(["branch", "--show-current"], { cwd: ROOT });
    const p = pushVerdict(args.push, cur);
    if (p.skip) { console.log(p.line); process.exit(0); }
  }
  if (args.wait != null) {
    const w = await waitForOk({ minutes: args.wait, intervalS: args.interval, report: (l) => console.log(l) });
    process.exit(w.code);
  }
  const v = measure();
  if (v.error) { console.log(`= queue unknown — API: ${v.error}`); process.exit(3); }
  if (args.write) {
    const file = path.resolve(ROOT, args.write);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(v, null, 2) + "\n");
  }
  console.log(args.json ? JSON.stringify(v, null, 2) : v.line);
  process.exit(0); // informational: a busy pool is not a refusal (retired 2026-10-16)
}
