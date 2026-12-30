#!/usr/bin/env node
// @doc Resolve the last byte-verified Pages publication on the deploy commit's first-parent chain.
// @section runner
// Only a completed Pages publication that checked its live bytes can shorten
// the selection window. Successful "nothing new" ticks and superseded checks
// do not certify a publication.
import { pathToFileURL } from "node:url";
import { firstParents } from "../lib/changed-files.mjs";
import { api } from "./github-api.mjs";

const LIVE_JOB = "Live shell matches the published commit and build";
const BYTES_STEP = "Verify published runtime bytes and lazy assets";
const RUN_LIMIT = 10;
// GitHub builds this page slowly on a large re-run: for the 83-job run 52546871182, per_page=100 answered 502 after
// 10 s on every try, 50 took 8-10 s, 30 took 4.3 s and 10 took 1.7 s (2026-12-29, #15330). So: small pages.
const JOBS_PER_PAGE = 20;
const JOB_PAGES = 20;   // 400 jobs, as before
const READ_TIMEOUT_S = 15;
const SHA = /^[a-f0-9]{40}$/;
/** One shared retry budget for the whole lookup (17 s): each re-read, whatever its cause, spends the next wait. */
export const RETRY_WAITS_MS = [2000, 5000, 10_000];
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** The newest byte-verified publication at or below `live` on `chain`, or "". `log` gets one line per search that
 *  ended early, so an empty answer always says which case it was (#15330: run 52559597223 could not). */
export function verifiedBase(chain, live, branch, request, { log = console.error, sleep = sleepSync, waits = RETRY_WAITS_MS } = {}) {
  const say = (msg) => log(`verified-base: ${msg}`);
  const liveIndex = chain.indexOf(live);
  if (liveIndex < 0) { say(`live commit ${live} is not in the first-parent window (${chain.length} commits)`); return ""; }
  const left = [...waits];
  const pause = () => { if (!left.length) return false; sleep(left.shift()); return true; };
  // An array, or null once the read failed and the budget is spent.
  const read = (what, endpoint, key) => {
    for (;;) {
      const reply = request(endpoint);
      if (Array.isArray(reply?.json?.[key])) return reply.json[key];
      const again = left.length > 0;
      say(`read failed (${what}): ${reply?.error || `no ${key} array`}${again ? "; retrying" : ""}`);
      if (!pause()) return null;
    }
  };
  const runsPath = (filter) => `actions/workflows/pages.yml/runs?branch=${encodeURIComponent(branch)}&${filter}&per_page=${RUN_LIMIT}`;
  const usable = (runs) => runs.filter((r) => r?.status === "completed" && r.conclusion === "success"
    && r.head_branch === branch && SHA.test(r.head_sha) && Number.isSafeInteger(r.id)
    && Number.isSafeInteger(r.run_attempt) && r.run_attempt > 0)
    .map((r) => ({ ...r, distance: chain.indexOf(r.head_sha) }))
    .filter(({ distance }) => distance >= liveIndex);

  const listed = read("successful runs list", runsPath("status=success"), "workflow_runs");
  if (listed && !listed.length) say("the successful runs list is empty");
  let candidates = usable(listed || []);
  // THE LIST LAGS A RUN THAT JUST FINISHED. The train that published `live` can end seconds before this read, so
  // ask for the live commit's runs by sha, whatever their status. A run in progress is waited for, never accepted.
  if (!candidates.some((r) => r.head_sha === live)) {
    say(`the successful runs list has no run of the live commit ${live}; looking it up by sha`);
    for (;;) {
      const runs = read("live commit's runs", runsPath(`head_sha=${live}`), "workflow_runs");
      if (!runs) break;
      const direct = usable(runs).filter((r) => r.head_sha === live);
      if (direct.length) { candidates.push(...direct); break; }
      // This run itself is one of them on a same-sha re-verify: it can never be its own proof.
      const others = runs.filter((r) => String(r?.id) !== String(process.env.GITHUB_RUN_ID || ""));
      const settled = others.length > 0 && others.every((r) => r?.status === "completed");
      say(!others.length ? "the live commit's run is missing" : settled ? "the live commit's runs finished without success"
        : "the live commit's run is still in progress");
      if (settled || !pause()) break;
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);
  for (const run of candidates) {
    // Bind the evidence to the successful attempt named by the runs list.
    // A rerun can change the latest jobs between these two API reads.
    for (let page = 1; page <= JOB_PAGES; page++) {
      const jobs = read(`jobs of run ${run.id}`, `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=${JOBS_PER_PAGE}&page=${page}`, "jobs");
      if (!jobs) return "";
      const liveJob = jobs.find((job) => job?.name === LIVE_JOB);
      if (liveJob?.conclusion === "success"
          && liveJob.steps?.some((step) => step.name === BYTES_STEP && step.conclusion === "success")) return run.head_sha;
      if (liveJob || jobs.length < JOBS_PER_PAGE) { say(`run ${run.id} (${run.head_sha}) has no passed byte step`); break; }
      if (page === JOB_PAGES) { say(`run ${run.id}: the live job is not in its first ${JOB_PAGES * JOBS_PER_PAGE} jobs`); return ""; }
    }
  }
  say(`no byte-verified run among ${candidates.length} candidate(s)`);
  return "";
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [head, live, branch] = process.argv.slice(2);
  if (!SHA.test(head) || !SHA.test(live) || !branch) { console.error("verified-base: usage: <head sha> <live sha> <branch>"); process.exit(0); }
  try {
    const repo = process.env.GITHUB_REPOSITORY;
    if (!repo || !process.env.GH_TOKEN) { console.error("verified-base: GITHUB_REPOSITORY or GH_TOKEN is unset"); process.exit(0); }
    // verifiedBase owns the retries: one bounded budget for the whole lookup.
    const request = (endpoint) => api(`https://api.github.com/repos/${repo}/${endpoint}`, {
      token: process.env.GH_TOKEN, timeoutS: READ_TIMEOUT_S, retries: [],
    });
    process.stdout.write(verifiedBase(firstParents(head), live, branch, request));
  } catch (error) {
    console.error(`::warning::Could not read verified Pages history: ${error.message}`);
  }
}
