#!/usr/bin/env node
// ci-watch.mjs — watch a pushed commit's CI (and optionally the Pages train that ships it), one line per job result.
// @doc Watches a SHA's or `--pr N`'s CI (`--pages` too); a line per job, `--tests` a red's tests + tail; `= ci <verdict>`.
// Full description: Watches every workflow run for a SHA (default HEAD) and prints one `[ci-watch]` line per job as it finishes — a red names its failing step and first annotations — then a terminal `= ci <verdict>` line; `--pages` follows the deploy train until a Pages run containing the SHA ends. Built for a Monitor (each line an event) or a background task.
// @skill steward
//
// AGENTS.md rules 12–13 + skill steward: a push is not done when it lands,
// it is done when its jobs are green — and a red found at the end of the turn
// (or never: a `cancelled` run hid a FAILED one for five days) costs a cycle.
// Waiting on a PR event alone is not enough either: webhooks arrive late or not
// at all for success, and a docs-only push (paths-ignore) or a topic-branch push
// with no PR (ci.yml runs on pull_request; the deploy branch's push starts
// pages.yml) starts NO run,
// which looks exactly like "still queued". So this polls the REST API and turns
// state into events:
//
//   [ci-watch] CI #35957643756 (push) queued …                     once, when first seen
//   [ci-watch] CI › Smoke (page boots, __apex responds) (2) → failure — step "Run smoke shard": <annotation> <url>
//   [ci-watch] = ci failed (19 jobs, 1 failed, 4 skipped) sha=e3bd067 …   terminal; the process exits
//
//   node tools/ci/ci-watch.mjs                       # HEAD, poll every 60 s, until every run completes (or 120 min)
//   node tools/ci/ci-watch.mjs --sha e3bd067 --timeout 30   # minutes; default 120 for CI and --pages together
//   node tools/ci/ci-watch.mjs --pages               # …then follow pages.yml until a run containing the SHA ends
//   node tools/ci/ci-watch.mjs --once                # print the current state and exit (no waiting)
//   node tools/ci/ci-watch.mjs --interval 30         # seconds between polls (min 10, default 60)
//   node tools/ci/ci-watch.mjs --since 2026-10-15T17:08:05Z   # count only runs created at/after this time
//   node tools/ci/ci-watch.mjs --since none          # no floor (default: the PR's last trigger event)
//   node tools/ci/ci-watch.mjs --pr 8052 --once      # the PR's head, one PR line (head, draft/ready/merged, mergeable, labels), then the `= ci` line
//   node tools/ci/ci-watch.mjs --pr 8052 --once --failures-only --tests [--tail 20]   # per red job: failing test titles + the log tail
//
// THE TRIGGER FLOOR (#2259, 2026-10-15). Started right after a trigger event,
// a watch printed `= ci passed` from the PREVIOUS run on the same head because
// the run the event started was not listed yet (PR #2224; then a `run-ci`
// label, retired 2026-11-03). A ready flip or a reopen re-runs CI on the SAME
// sha, so "newest run on the sha" can be a run from before the event. By
// default the floor is the open PR's newest trigger event (triggerFloor): runs
// created before it never count, and if no newer run appears within
// FLOOR_GRACE_MIN the line is `= ci none` (exit 124). An unreadable floor is
// `= ci unknown` (exit 3); use `--since none` to inspect historical runs.
//
// Under Claude Code, arm it as a Monitor (every line is an event; re-arm on the
// 30-min expiry — it resumes from the API, nothing is lost) or as ONE
// run_in_background task when only the verdict matters. Exit: 0 green (or no
// run started — a docs-only push), 1 red, 2 cancelled with no live sibling,
// 3 no token / API unreachable, 4 superseded (a pending run replaced by a newer
// push in the same concurrency group — pages.yml's `pages-train-*` — before it
// ran a step, or the PR merged / moved to a new head; re-arm on the `--sha` it
// names), 124 --timeout (default 120 min), or --once on `running` / `none` (not yet). (Exit 5, the hollow draft whose only
// job was the `run-ci` skip notice, went with that label on 2026-11-03: every
// draft push runs the fast tier.)
//
// FRICTION FIXES (#2384, agent friction plan WS2):
//   --failures-only   a Monitor event only for a failed/cancelled job and the final `= ci …` line
//   --wait            long-poll past a 30-min Monitor: timeout 12 h unless --timeout, exits on the final line
//   --jobs            one line per job still queued/pending, with its wait age (replaces paging list_workflow_jobs)
//   --state <file>    already-reported `<run>:<job>` keys; default artifacts/ci-watch/<sha7>.json (not under --once),
//                     so a re-armed watch never replays a job or a cancelled run; `--state none` disables
//   `= ci superseded (merged | new head <sha>)` ·
//   `= ci cancelled-external` (one run, every job cancelled within 60 s, no newer run) · the final line
//   names the run(s): `run=#<id> <event> <tier>` · a 5xx is retried with backoff (1/2/4 s) before it is an error.
//
// Auth: GH_TOKEN or GITHUB_TOKEN, else `gh auth token` (Cloud boxes often have
// gh logged in with no env token). Sent via curl's stdin config so it never
// appears in argv. Read-only: GET requests only.
//
// API budget (docs/notes/ACTIONS-AUDIT-2026-10-14.md finding 8): a tick is 3–4
// GETs, so the old 30 s default cost 360–480 requests/h per armed watch and
// ~15 concurrent watches crossed the 5,000/h token limit. The default is 60 s,
// and every GET is CONDITIONAL: the URL's last ETag rides in If-None-Match and
// a 304 reuses the cached body. "Making a conditional request does not count
// against your primary rate limit if a 304 response is returned" (authorized
// requests only) — https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests
// (read 2026-10-14; measured here: x-ratelimit-remaining unchanged across 304s).
import fs from "node:fs";
import { gitTry } from "../lib/git-run.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { api as sharedApi, request as sharedRequest, REPO, DEPLOY, AUTH_EXPIRED_HINT, isAuthExpired, githubMessage } from "./github-api.mjs";
import { failingTests } from "./tip-alarm.mjs";
import { strictFlags } from "../lib/cli-args.mjs";
import { loadQuarantine, QUARANTINE } from "../../tests/helpers/flaky-policy.mjs";
import { FAILED_JOB } from "./lib/conclusions.mjs";
import { dropStuckRuns } from "./lib/gh-rows.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export { REPO, DEPLOY };
const PAGES_WORKFLOW = 295002043;   // pages.yml (skill steward / AGENTS.md rule 13)
const DEFAULT_TIMEOUT_MIN = 120;     // no --timeout: CI (~15 min) + the gated Pages publish (median 23, p90 73 min)
export const DEFAULT_INTERVAL_S = 60;       // seconds between polls; --interval overrides (min 10)
const WAIT_TIMEOUT_MIN = 720;        // --wait: one background task outlives the 30-min Monitor expiry
const FLOOR_GRACE_MIN = 5;           // minutes to wait for a run newer than the trigger floor
const say = (...a) => console.log("[ci-watch]", ...a);

/** url -> { etag, json }: the last 200 per URL, for If-None-Match. Bounded
 *  (github-api.mjs ETAG_CACHE_MAX). */
const ETAGS = new Map();

/** GET `repos/<REPO>/<pathQs>` → { json } | { error }; `cached: true` when a 304
 *  reused the stored body. `etags` (a Map, or null to disable) is the per-URL
 *  ETag store, injectable for tests. The client is github-api.mjs's (one door,
 *  2026-10-26); this wrapper only defaults the store to this process's map. */
export function api(pathQs, opts = {}) {
  const r = sharedApi(pathQs, { ...opts, etags: opts.etags === undefined ? ETAGS : opts.etags });
  // A 401 names itself (#12854): every `= ci unknown — …` line then says what to do, once, instead of a bare status.
  return r?.error && isAuthExpired(r) ? { ...r, error: `${r.error} — ${AUTH_EXPIRED_HINT}` } : r;
}

/** Every run on `sha` (up to 5 pages of 50) as a `{json:{workflow_runs}}` | `{error}`; page 1 keeps the
 *  historical URL. A later page's failure is ignored: page 1 already answers most heads.
 *  A run on the stuck-run deny-list (tests/data/stuck-runs.json, #13805) is dropped: it never leaves queued. */
export function runsForSha(request, sha) {
  const url = (page) => `actions/runs?head_sha=${sha}&per_page=50${page > 1 ? `&page=${page}` : ""}`;
  const first = request(url(1));
  const all = first?.json?.workflow_runs;
  if (first?.error || !Array.isArray(all)) return first;
  const runs = [...all];
  for (let page = 2; page <= 5 && runs.length < (first.json.total_count || 0); page++) {
    const r = request(url(page));
    if (r?.error || !Array.isArray(r?.json?.workflow_runs) || !r.json.workflow_runs.length) break;
    runs.push(...r.json.workflow_runs);
  }
  return { json: { ...first.json, workflow_runs: dropStuckRuns(runs) } };
}

/** One run per workflow: the NEWEST by creation. A push run the PR run on the
 *  same head_sha cancelled seconds in (AGENTS.md rule 8's designed dedupe) is
 *  superseded, not a red. `created_at` has one-second resolution and the two
 *  runs of that dedupe often share the second, so a tie goes to the higher run
 *  id (ids only grow) — never to whichever the API happened to list first. */
export function latestPerWorkflow(runs) {
  const by = new Map();
  for (const r of runs) {
    // Key on the workflow, not r.name: a dynamic run-name ("Land retry pr=…") is one workflow with many names.
    const key = r.workflow_id ?? r.path ?? r.name;
    const cur = by.get(key), t = Date.parse(r.created_at), ct = cur ? Date.parse(cur.created_at) : -Infinity;
    if (!cur || t > ct || (t === ct && (r.conclusion === "cancelled") === (cur.conclusion === "cancelled") && r.id > cur.id) || (t === ct && cur.conclusion === "cancelled" && r.conclusion !== "cancelled")) by.set(key, r);
  }
  return [...by.values()];
}

/** The verdict over the latest runs and their jobs. */
export function verdict(runs, jobsByRun) {
  const live = runs.filter((r) => r.status !== "completed");
  const jobs = runs.flatMap((r) => jobsByRun[r.id] || []);
  const failed = jobs.filter((j) => FAILED_JOB.has(j.conclusion));
  const skipped = jobs.filter((j) => j.conclusion === "skipped").length;
  const tail = `(${jobs.length} jobs, ${failed.length} failed, ${skipped} skipped)`;
  if (!runs.length) return { done: false, state: "none", line: "no workflow run yet" };
  if (failed.length) return { done: !live.length, state: "failed", line: `failed ${tail}`, failed };
  if (live.length) return { done: false, state: "running", line: `running ${tail}` };
  if (runs.some((r) => r.conclusion === "cancelled")) return { done: true, state: "cancelled", line: `cancelled ${tail} — a timeout until proven otherwise (AGENTS.md rule 8)` };
  // A lone skipped/neutral run proves nothing ran: at least one run must have succeeded (#7505 R8).
  if (runs.every((r) => ["success", "skipped", "neutral"].includes(r.conclusion)) && runs.some((r) => r.conclusion === "success")) return { done: true, state: "passed", line: `passed ${tail}` };
  return { done: true, state: "failed", line: `failed ${tail} — run conclusion ${runs.map((r) => r.conclusion).join(",")}` };
}

/** A cancelled run that a NEWER run of the same workflow, branch and event
 *  replaced before it ran a single step: GitHub keeps one PENDING run per
 *  concurrency group, so a deploy-branch push waiting in pages.yml's
 *  `pages-train-*` group is cancelled when the next push arrives. That is
 *  superseded, not a timeout — but only when the run never started work (a
 *  run killed mid-way that happens to have a successor is still rule 8's
 *  "timeout until proven otherwise"). Returns the newer run or null. Pure. */
export function supersededBy(run, jobs, siblings) {
  if (run.conclusion !== "cancelled") return null;
  const startedWork = (jobs || []).some((j) => (j.steps || []).some((s) => s.started_at || s.conclusion));
  if (startedWork) return null;
  return siblings
    .filter((s) => s.id > run.id && s.workflow_id === run.workflow_id && s.head_branch === run.head_branch
      && s.event === run.event && s.head_sha !== run.head_sha)
    .sort((a, b) => a.id - b.id)[0] || null;
}

/** Lines for jobs that reached a conclusion since the last poll. */
export function newJobEvents(jobs, seen, wf) {
  const out = [];
  for (const j of jobs) {
    if (j.status !== "completed" || seen.has(j.id)) continue;
    seen.add(j.id);
    if (j.conclusion === "skipped") continue;
    const bad = j.conclusion !== "success";
    const step = bad ? (j.steps || []).find((s) => FAILED_JOB.has(s.conclusion)) : null;
    out.push({ job: j, bad, line: `${wf} › ${j.name} → ${j.conclusion}${step ? ` — step "${step.name}"` : ""}${bad ? ` ${j.html_url}` : ""}` });
  }
  return out;
}

/** Return the newest containing Pages run, or null if none can be selected.
 *  containsHead returns true (contains), false (excludes), or null (unresolved).
 *  An unresolved newer candidate prevents selecting an older one. */
export function pagesVerdictRun(runs, containsHead) {
  for (const run of runs) {
    const contains = containsHead(run.head_sha);
    if (contains === null) return null;
    if (contains) return run;
  }
  return null;
}

/** Only a failed or timed-out job carries a diagnosis worth printing. */
// What "no run yet" means depends on whether a PR carries the SHA. GitHub
// starts NO pull_request run for a PR with merge conflicts, and a PR's run can
// start minutes after the push (the merge ref is built first), so "none after
// 3 min" read as green on a conflicting PR (2026-09-25). Only a SHA with no
// open PR (a docs-only push, a topic branch not yet PR'd) is a real "none".
//
// AND "no run" must be confirmed from a second source. The runs list is
// filtered by head_sha, which GitHub documents as a SEARCH (1,000-result cap);
// on 2026-09-30 it listed nothing for PR #537's head for ten minutes while
// run 36728654810 was already in progress, and this said `none-yet`. The
// commit's check-runs come from a different endpoint: when that shows checks,
// CI exists and the answer is `indexing` (keep waiting), never none/late.
export function noneVerdict(pr, waitedMs, checkRuns = 0) {
  if (checkRuns > 0) return "indexing";
  if (!pr) return waitedMs > 180_000 ? "none" : "wait";
  if (pr.mergeable_state === "dirty") return "blocked";
  return waitedMs > 600_000 ? "late" : "wait";
}

/** A lone run whose every job was cancelled within `withinMs` of starting, with
 *  no newer run: someone or something outside the workflow cancelled it (a
 *  person, the API, a lane) — not a timeout (a timeout runs for minutes) and
 *  not the designed dedupe (that leaves a NEWER run). → seconds | null. Pure. */
export function cancelledExternal(runs, jobsByRun, withinMs = 60_000) {
  if (runs.length !== 1 || runs[0].conclusion !== "cancelled") return null;
  const jobs = jobsByRun[runs[0].id] || [];
  if (!jobs.length || !jobs.every((j) => j.conclusion === "cancelled" || j.conclusion === "skipped")) return null;
  const took = Date.parse(runs[0].updated_at) - Date.parse(runs[0].run_started_at || runs[0].created_at);
  return Number.isFinite(took) && took >= 0 && took <= withinMs ? Math.round(took / 1000) : null;
}

/** Is a still-unfinished `sha` obsolete? Its PR merged, or the PR's head moved
 *  on. → { why: "merged" | "new head", pr, head? } | null. A PR whose
 *  merge_commit_sha IS `sha` is the merge being watched, not a replacement.
 *  https://docs.github.com/en/rest/commits/commits#list-pull-requests-associated-with-a-commit */
export function supersededByPr(sha, request = api) {
  const r = request(`commits/${encodeURIComponent(sha)}/pulls?per_page=100`);
  if (r?.error || !Array.isArray(r?.json)) return null;
  const prs = r.json.filter((p) => p && p.merge_commit_sha !== sha);
  if (prs.some((p) => p.state === "open" && p.head?.sha === sha)) return null;
  const merged = prs.find((p) => p.merged_at);
  if (merged) return { why: "merged", pr: merged.number };
  const moved = prs.find((p) => p.state === "open" && /^[0-9a-f]{40}$/.test(p.head?.sha || "") && p.head.sha !== sha);
  return moved ? { why: "new head", pr: moved.number, head: moved.head.sha } : null;
}

/** Persisted "already reported" keys (`<run>:<job>`), so a re-armed watch does
 *  not replay events the last one emitted. File-backed JSON array. */
export function fileState(file, fsm) {
  let keys = new Set();
  try { keys = new Set(JSON.parse(fsm.readFileSync(file, "utf8"))); } catch { /* first run */ }
  return {
    has: (k) => keys.has(k),
    add: (k) => {
      keys.add(k);
      try { fsm.mkdirSync(path.dirname(file), { recursive: true }); fsm.writeFileSync(file, JSON.stringify([...keys])); } catch { /* best effort */ }
    },
  };
}

/** `--jobs`: one line per job still waiting for a runner or a lane, with its wait age. */
export function waitingJobs(sha, { since = null, request = api, now = Date.now, report = say } = {}) {
  const r = runsForSha(request, sha);
  if (r?.error || !Array.isArray(r?.json?.workflow_runs)) { report(`= ci unknown — API: ${r?.error || "workflow runs lookup returned no run array"}`); return 3; }
  const listed = r.json.workflow_runs;
  const runs = latestPerWorkflow(since == null ? listed : listed.filter((x) => Date.parse(x.created_at) >= since)).filter((x) => x.status !== "completed");
  let waiting = 0, running = 0;
  const kinds = {};
  for (const run of runs) {
    const j = request(`actions/runs/${run.id}/jobs?per_page=100`);
    if (j?.error || !Array.isArray(j?.json?.jobs)) { report(`= ci unknown — API: ${j?.error || `run #${run.id} jobs lookup returned no job array`}`); return 3; }
    for (const job of j.json.jobs) {
      if (job.status === "in_progress") { running++; continue; }
      if (job.status === "completed") continue;
      waiting++; kinds[job.status] = (kinds[job.status] || 0) + 1;
      const age = Math.max(0, Math.round((now() - Date.parse(job.created_at || run.created_at)) / 60_000));
      report(`${run.name} › ${job.name} — ${job.status} ${age}m (run #${run.id})`);
    }
  }
  const by = Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(", ");
  report(`= ci jobs ${waiting} waiting${by ? ` (${by})` : ""}, ${running} running sha=${sha}`);
  return 0;
}

export const wantsAnnotations = (job) => FAILED_JOB.has(job.conclusion);

/** `--pr N`'s one line (#8052 R2): number, head, state, mergeable_state, labels, title. Pure over the REST pull. */
export function prLine(pr) {
  const state = pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "ready";
  const labels = (pr.labels || []).map((l) => l?.name || l).filter(Boolean).join(",") || "-";
  return `PR #${pr.number} head=${String(pr.head?.sha || "").slice(0, 8)} ${state} mergeable=${pr.mergeable_state || "unknown"} labels=${labels} — ${String(pr.title || "").slice(0, 80)}`;
}

/** `pulls/<n>` → { pr } | { error }. */
export function fetchPr(n, request = api) {
  if (!/^[1-9]\d*$/.test(String(n))) return { error: `invalid --pr ${JSON.stringify(n)} (a PR number)` };
  const r = request(`pulls/${n}`);
  if (r?.error) return { error: `PR #${n} lookup: ${r.error}` };
  if (!/^[0-9a-f]{40}$/.test(r?.json?.head?.sha || "")) return { error: `PR #${n} lookup returned no head sha` };
  return { pr: r.json };
}

const LOG_STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/;
/** `--tests` (#8052 R3): a red job's failing test titles (tip-alarm's failingTests) and the last `tail` log lines up to
 *  the job log's LAST `##[error]` (the runner's "Process completed with exit code N" of the last failing step; with
 *  several failed steps that is the last one, and the whole log's end when there is none). Pure over the log text. */
export function testLines(log, { tail = 20, max = 10 } = {}) {
  const logText = logTextOf(log);
  if (logText == null) return [`    tests: job log unavailable (${log?.why || "expired or unreadable"}); read the job page`];
  const out = [];
  // tooling-fast shards (the commonest red) prefix their TAP: `[tooling-fast] FAIL  n/N <file>` then `  | not ok k - <title>`.
  const plain = String(logText).split(/\r?\n/).map((l) => l.replace(LOG_STAMP, "")).join("\n").replace(/^\[tooling-fast\]\s+\|\s+/gm, "");
  const files = [...plain.matchAll(/^\[tooling-fast\] FAIL\s+\d+\/\d+ (\S+)/gm)].map((m) => m[1]);
  for (const f of [...new Set(files)].slice(0, max)) out.push(`    file: ${f}`);
  const tests = failingTests(plain, max);
  if (!tests.length && !files.length) out.push("    tests: none recognised in the log (not a test step, or an unknown reporter)");
  const rows = plain.split("\n");
  for (const t of tests) {
    let err = t.error;
    // A TAP YAML block (`error: |-`) holds the message on the next line: show that, not the block marker.
    if (/^error:\s*[|>]-?$/.test(err)) {
      const at = rows.findIndex((l) => l.trim().endsWith(`- ${t.test}`));
      const i = at < 0 ? -1 : rows.findIndex((l, k) => k > at && /^\s*error:\s*[|>]-?$/.test(l));
      err = i > at && i - at < 12 ? (rows[i + 1] || "").trim() : "";
    }
    out.push(`    test: ${t.test}${err ? ` — ${err.slice(0, 200)}` : ""}`);
  }
  const lines = String(logText).split(/\r?\n/).map((l) => l.replace(LOG_STAMP, ""));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  let end = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].startsWith("##[error]")) { end = i + 1; break; }
  const n = Math.max(1, Number(tail) || 20);
  const block = lines.slice(Math.max(0, end - n), end);
  out.push(`    --- log tail (${block.length} lines) ---`, ...block.map((l) => `    | ${l}`));
  return out;
}

/** Why a job log could not be read, as one clause. A 403 off the blob-storage redirect is the Codex proxy refusing the
 *  log host (hunt #12743 row 7: 23 failed reads called it "expired"); the connector reads it. Pure. */
export function jobLogWhy(r, jobId) {
  if (r == null) return "still running, expired or not a job id";
  if (r.why) return r.why;
  if (r.error) return `log read failed: ${String(r.error).split("\n")[0]}`;
  if (isAuthExpired(r)) return AUTH_EXPIRED_HINT;
  const msg = githubMessage(r.json);
  if (r.status === 403) {
    return `HTTP 403${r.redirected ? " on the blob-storage log redirect" : msg ? ` (${msg})` : ""}: read it with the connector \`fetch_workflow_job_logs ${jobId}\``;
  }
  return `HTTP ${r.status}${msg ? ` (${msg})` : ""}`;
}

/** A job's log (302 to blob storage, so curl follows) → `{ text, status }` on a 2xx; null on a 404 (still running,
 *  expired or not a job id); any other failure keeps its status: `{ text: null, status, why }` (#12854). */
export function jobLog(jobId, req = sharedRequest) {
  const r = req(`actions/jobs/${jobId}/logs`, { follow: true, etags: null, timeoutS: 60 });
  if (!r?.error && r?.status >= 200 && r.status < 300) return { text: r.text, status: r.status };
  if (!r?.error && r?.status === 404) return null;
  return { text: null, status: r?.status || 0, why: jobLogWhy(r, jobId) };
}

/** jobLog()'s text, or null; a plain string (a test stub, an older reader) passes through. Pure. */
export const logTextOf = (x) => (typeof x === "string" ? x : x?.text ?? null);

/** Read-only triage lines for a red job (#2665): is it already red on the deploy tip, is it a known flake?
 *  `baseRun`/`baseJobs` are the deploy branch's latest completed run of the same workflow and its jobs (null = unknown);
 *  `annos` the failing annotation lines; `quarantine` the active rows (activeQuarantine). Pure. */
export function inheritedNotes({ job, annos = [], baseRun = null, baseJobs = null, quarantine = [] }) {
  const out = [];
  const same = Array.isArray(baseJobs) ? baseJobs.find((b) => b.name === job.name) : null;
  if (baseRun && same && FAILED_JOB.has(same.conclusion)) {
    out.push(`    base red since ${String(baseRun.head_sha).slice(0, 7)} — the deploy tip's run #${baseRun.id} has "${job.name}" ${same.conclusion} too: likely inherited, not this PR's`);
  }
  const text = `${job.name}\n${annos.join("\n")}`;
  const hit = (Array.isArray(quarantine) ? quarantine : []).find((q) => q && ((q.spec && text.includes(q.spec)) || (q.title && text.includes(q.title))));
  if (hit) out.push(`    in flaky-quarantine.json: ${hit.spec}${hit.title ? ` › ${String(hit.title).slice(0, 80)}` : ""} (owner ${hit.owner || "?"}, expires ${hit.expires || "?"}) — a retry pass is allowed once, but a pass that needed one is a red (rule 9)`);
  return out;
}

const baseRunCache = new Map();
/** The deploy branch's newest completed run of `workflowId` and its jobs; cached per workflow for the process. */
export function baseRunFor(workflowId, request = api) {
  if (baseRunCache.has(workflowId)) return baseRunCache.get(workflowId);
  let res = { baseRun: null, baseJobs: null };
  try {
    const r = request(`actions/workflows/${workflowId}/runs?branch=${encodeURIComponent(DEPLOY)}&status=completed&per_page=1`);
    const run = r?.json?.workflow_runs?.[0];
    if (run) {
      const j = request(`actions/runs/${run.id}/jobs?per_page=100`);
      if (Array.isArray(j?.json?.jobs)) res = { baseRun: run, baseJobs: j.json.jobs };
    }
  } catch { /* triage is advisory: no answer, no line */ }
  baseRunCache.set(workflowId, res);
  return res;
}
/** The quarantine rows that still waive a flake: the ACTIVE policies, filtered by expiry and every policy
 *  field through the same loader the reporter uses (tests/helpers/flaky-policy.mjs). Raw rows would tell an
 *  agent "a retry pass is allowed once" for a row that expired and blocks again. */
export function activeQuarantine(file = QUARANTINE, now = new Date()) {
  return loadQuarantine(file, now).policies || [];
}

function annotations(jobId) {
  const r = api(`check-runs/${jobId}/annotations?per_page=5`);
  return (r.json || []).filter((a) => a.annotation_level === "failure").slice(0, 3)
    .map((a) => `    ${a.path}:${a.start_line} ${String(a.message).split("\n").slice(0, 3).join(" | ").slice(0, 300)}`);
}

/** The `= ci` verdict word for watchSha's exit code (the USAGE's Exit line). */
export const CI_CODE_VERDICT = { 0: "passed", 1: "failed", 2: "cancelled", 3: "unknown", 4: "superseded", 124: "running" };

/** `--sync` (#13988): PR <n>'s needs-sync verdict, read through needs-sync's sweep (one fetch of refs/pull/<n>/head and
 *  the tip, so a branch never fetched or already deleted still resolves) with no local merge. needs-sync is loaded only
 *  here: its merge-gate import is heavy for a plain watch. → the verdict ({ ok, verdict, why, note? } | { ok:false, error }). */
export async function syncRead(pr, { load = () => import("./needs-sync.mjs") } = {}) {
  try {
    const ns = await load();
    const s = ns.needsSyncSweep([{ pr: Number(pr) }], { mergeCheck: null });
    if (!s.ok) return { ok: false, error: s.error };
    return s.results[0] || { ok: false, error: "no verdict" };
  } catch (e) { return { ok: false, error: e.message }; }
}

/** `--sync`'s lines: needs-sync's verdict line (its note after it), then the one combined line. Pure. */
export function syncLines({ pr, head, ciCode, sync }) {
  const out = sync?.ok ? [`= sync needed: ${sync.verdict} (${sync.why})`, ...(sync.note ? [`  needs-sync: ${sync.note}`] : [])]
    : [`= sync needed: unknown (${sync?.error || "no verdict"})`];
  out.push(`= pr #${pr} head=${String(head || "").slice(0, 8)} ci=${CI_CODE_VERDICT[ciCode] ?? `exit-${ciCode}`} sync=${sync?.ok ? sync.verdict : "unknown"}`);
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const argv = process.argv.slice(2);
export const USAGE = `usage: node tools/ci/ci-watch.mjs [--sha <sha|ref> | --pr <n> [--expected-head <full-sha>]] [--tests [--tail <n>]] [--pages] [--once] [--failures-only] [--wait] [--jobs] [--state <file|none>] [--timeout <min>] [--interval <s>] [--since <ISO>|none] [--sync]
  Polls every workflow run for a SHA (default HEAD) every 60 s, with ETag conditional GETs (a 304 is free):
  one [ci-watch] line per job, a red\'s failing step,
  then one \`= ci <verdict>\` line (passed | failed | cancelled | superseded | none). --pages adds the Pages train.
  --failures-only: only red/cancelled jobs and the final line. --wait: long poll (12 h default timeout). --jobs: list waiting legs and exit.
  --pr <n>: on an open PR, only its ci.yml run and current tier determine the verdict. Prints the PR state first.
  --expected-head <full-sha>: refuse before checking CI if the PR head differs from the relayed head.
  --tests: per red job, the failing test titles and the last --tail <n> (default 20) lines of its log up to the error.
  --sync (needs --pr): after the \`= ci\` line, the PR's \`= sync needed: <verdict> (why)\` (needs-sync, one fetch of its
  pull ref and the tip, no local merge: tip-crossed is not detected), then \`= pr #<n> head=<sha8> ci=<v> sync=<v>\`.
  The exit stays the CI one.
  --state <file|none>: reported-job keys across re-arms. --once polls one time and exits. --since: runs created earlier never count (default: the open PR's last
  ready flip / reopen; none = no floor). Details: the header of this file and skill steward (AGENTS.md rules 8, 12–13).
  Exit: 0 passed, 1 failed, 2 cancelled or usage, 3 API, 4 superseded, 124 not finished: --timeout, or --once while a run is
  still running or none has started (the line says which; a 124 under --once is "not yet", not a hang).`;
export const KNOWN_FLAGS = ["--sha", "--pr", "--expected-head", "--tests", "--tail", "--pages", "--once", "--failures-only", "--wait", "--jobs", "--state", "--timeout", "--interval", "--since", "--sync"];
// Only as the entry point: a module that imports this one keeps its own argv.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) strictFlags(argv, KNOWN_FLAGS, USAGE);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };

/** Expand `ref` (short sha, branch, HEAD) to a full 40-char commit id: local
 *  `git rev-parse` first (a unique prefix; unknown or ambiguous fails), then
 *  GitHub for a commit this clone has not fetched (a PR merge commit,
 *  2026-09-27). Never returns a short sha: { sha } or { error }. */
export function resolveSha(ref, { revParse = defaultRevParse, request = api } = {}) {
  if (typeof ref !== "string" || !/^[\w./@^~-]+$/.test(ref) || ref.startsWith("-")) return { error: `invalid --sha ${JSON.stringify(ref)}` };
  const local = (revParse(ref) || "").trim();
  if (/^[0-9a-f]{40}$/.test(local)) return { sha: local };
  const remote = request(`commits/${encodeURIComponent(ref)}`).json?.sha;
  if (typeof remote === "string" && /^[0-9a-f]{40}$/.test(remote)) return { sha: remote };
  return { error: `cannot expand --sha ${ref} to a full commit id: not a unique prefix of a commit in this clone, and GitHub did not resolve it either (git fetch, or pass the 40-char sha)` };
}
function defaultRevParse(ref) {
  return gitTry(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: ROOT });
}

// The commit-associated endpoint avoids a stale/incomplete broad open-PR
// listing. Association can include earlier commits, so confirm the current
// open head using the individual PR response before diagnosing no-run state.
// https://docs.github.com/en/rest/commits/commits#list-pull-requests-associated-with-a-commit
export function openPrFor(sha, request = api) {
  const unknown = (error) => ({ state: "unknown", pr: null, error });
  if (typeof sha !== "string" || !/^[0-9a-f]{4,40}$/i.test(sha)) return unknown("invalid commit SHA");
  const validHead = (head) => typeof head === "string" && /^[0-9a-f]{40}$/i.test(head);
  const matches = (head) => validHead(head) && head.toLowerCase().startsWith(sha.toLowerCase());
  let changed = false, detailCalls = 0;
  try {
    // A full page does not establish absence. Bound the lookup, and report
    // unknown rather than bless an incomplete commit-association list.
    for (let page = 1; page <= 10; page++) {
      const list = request(`commits/${encodeURIComponent(sha)}/pulls?per_page=100&page=${page}`);
      if (list?.error) return unknown(`associated PR lookup: ${list.error}`);
      if (!Array.isArray(list?.json)) return unknown("associated PR lookup returned no PR array");
      for (const hit of list.json) {
        if (!hit || !Number.isInteger(hit.number) || hit.number < 1 || !["open", "closed"].includes(hit.state) || !validHead(hit.head?.sha)) return unknown("associated PR lookup returned malformed PR metadata");
        if (hit.state !== "open") continue;
        // Association metadata may lag the current head. Check every open
        // candidate before filtering by head, but cap slow detail requests.
        if (detailCalls >= 10) return unknown("associated PR lookup exceeded 10 PR detail requests; absence unconfirmed");
        detailCalls++;
        const one = request(`pulls/${hit.number}`);
        if (one?.error) return unknown(`PR #${hit.number} lookup: ${one.error}`);
        const pr = one?.json;
        if (pr?.number !== hit.number || !["open", "closed"].includes(pr.state) || !validHead(pr.head?.sha)) return unknown(`PR #${hit.number} lookup returned malformed metadata`);
        if (pr.state !== "open" || !matches(pr.head.sha)) { if (matches(hit.head.sha) || pr.state !== hit.state) changed = true; continue; }
        return { state: "found", pr, error: null };
      }
      if (list.json.length < 100) return changed ? unknown("associated PR head/state changed during lookup; recheck") : { state: "none", pr: null, error: null };
    }
    return unknown("associated PR lookup exceeded 10 pages; absence unconfirmed");
  } catch (error) { return unknown(`associated PR lookup: ${error.message || error}`); }
}

/** Hard cap on issue-event pages read for the trigger floor (100 per page). */
const TRIGGER_EVENT_PAGES = 100;
/**
 * The PR's newest event that starts a ci.yml run on the SAME head:
 * `ready_for_review` or `reopened` (a label starts nothing since 2026-11-03;
 * a push moves the head, so it needs no floor). → { floor: ms|null, error? }.
 * https://docs.github.com/en/rest/issues/events#list-issue-events (oldest first, per_page max 100)
 */
export function triggerFloor(pr, request = api) {
  // The endpoint lists oldest first with no direction flag, so the newest event is on the LAST page: read to the
  // short page (an old cap of 10 pages returned the oldest 1000 events, #7505 R9) and refuse past the hard cap.
  const events = [];
  for (let page = 1; ; page++) {
    if (page > TRIGGER_EVENT_PAGES) return { floor: null, error: `PR #${pr.number} events: more than ${TRIGGER_EVENT_PAGES} pages; newest unread` };
    const r = request(`issues/${pr.number}/events?per_page=100&page=${page}`);
    if (r?.error || !Array.isArray(r?.json)) return { floor: null, error: `PR #${pr.number} events: ${r?.error || "no event array"}` };
    events.push(...r.json);
    if (r.json.length < 100) break;
  }
  for (const e of events.slice().reverse()) {
    if (e?.event !== "ready_for_review" && e?.event !== "reopened") continue;
    const at = Date.parse(e.created_at);
    if (!Number.isFinite(at)) return { floor: null, error: `PR #${pr.number} ${e.event} event has no valid timestamp` };
    return { floor: at };
  }
  return { floor: null };
}

/** What a watch is about: { sha, since, tier, openPull, useTriggerFloor, lines } | { error, lines }. `pr` (a number) reads the pull once and
 *  makes it the lookup (#8052 R2: no `pulls/N --jq head.sha` chained in front); else `ref` resolves to a full sha
 *  (actions/runs?head_sha= matches a FULL sha only: a short one read as "no run", 2026-09-27, and as `associated PR
 *  lookup: HTTP 422`, 2026-10-10). `since`: an ISO time, "none", or null = the open PR's trigger floor (#2259). */
export function resolveTarget({ pr = null, ref = "HEAD", expectedHead = null, since: sinceArg = null, request = api, revParse } = {}) {
  const lines = [];
  if (expectedHead !== null && (pr === null || !/^[a-f0-9]{40}$/i.test(expectedHead))) {
    return { error: "--expected-head requires --pr and a full 40-character SHA", lines };
  }
  let prKnown = null;
  if (pr != null) {
    const got = fetchPr(pr, request);
    if (got.error) return { error: got.error, lines };
    prKnown = got.pr;
    lines.push(prLine(prKnown));
    if (expectedHead !== null && prKnown.head.sha.toLowerCase() !== expectedHead.toLowerCase()) {
      return { error: `PR #${pr} head moved to ${prKnown.head.sha}; relayed head ${expectedHead} is stale`, lines };
    }
  }
  const resolved = resolveSha(prKnown ? prKnown.head.sha : ref, { request, ...(revParse ? { revParse } : {}) });
  if (resolved.error) return { error: resolved.error, lines };
  const sha = resolved.sha;
  let since = null, tier = "";
  if (sinceArg === "none") since = null;
  else if (sinceArg != null) {
    since = Date.parse(sinceArg);
    if (!Number.isFinite(since)) return { error: `invalid --since ${JSON.stringify(sinceArg)} (an ISO time, or none)`, lines };
  } else {
    // --pr: the pull just read IS the lookup (open → its floor and tier; closed or merged → no floor, as --sha reads it).
    const lookup = prKnown ? (prKnown.state === "open" ? { state: "found", pr: prKnown } : { state: "none", pr: null }) : openPrFor(sha, request);
    if (lookup.state === "found") tier = lookup.pr.draft ? "draft/fast tier" : "ready/full tier";
    const f = lookup.state === "found" ? triggerFloor(lookup.pr, request) : { floor: null, error: lookup.error };
    if (f.error) return { error: `trigger floor unavailable (${f.error}); re-arm or use --since none for historical runs`, lines };
    since = f.floor;
  }
  const openPull = prKnown?.state === "open" ? prKnown : null;
  if (openPull) tier = openPull.draft ? "draft/fast tier" : "ready/full tier";
  return { sha, since, tier, openPull, useTriggerFloor: sinceArg == null, lines };
}

/** An explicit association proves PR identity. GitHub can omit it for fork runs: ci.yml
 * runs PR events only for the deploy base, so the exact source repository, ref and head
 * can identify that open PR when the run was created during its lifetime. */
function prWatchRun(run, pull, sha) {
  if (run.path?.split("@")[0] !== ".github/workflows/ci.yml" || run.head_sha !== sha) return false;
  if (run.event !== "pull_request") return false;
  const associated = run.pull_requests;
  if (associated?.length) return associated.some((p) => p?.number === pull.number && p.base?.ref === pull.base?.ref);
  const sameSource = run.head_branch === pull.head.ref && run.head_repository?.full_name === pull.head.repo?.full_name;
  return Boolean(sameSource && pull.head.repo?.full_name && pull.base?.ref === DEPLOY && pull.base?.repo?.full_name === REPO
    && Date.parse(run.created_at) >= Date.parse(pull.created_at));
}

export async function watchSha(sha, { interval, deadline, once, since = null, grace = FLOOR_GRACE_MIN * 60_000, request = api, now = Date.now, wait = sleep, report: out = say,
  failuresOnly = false, state = null, checkSuperseded = false, tier = "", openPull = null, useTriggerFloor = true, tests = false, tail = 20, fetchLog = jobLog }) {
  const seen = new Set(), announced = new Set();
  let start = now(), firstPoll = true;
  let lastSuperseded = -Infinity;
  // --failures-only: a Monitor wakes the model only for a red job and the final line.
  const report = out;
  const note = (m) => { if (!failuresOnly) out(m); };
  // The run(s) the verdict is about, on the final line: id, event, tier.
  const via = (rs) => rs.length ? ` run=${rs.map((x) => `#${x.id} ${x.event}`).join(", ")}${tier ? ` ${tier}` : ""}` : "";
  const unknown = (message) => { report(`= ci unknown — API: ${message}`); return 3; };
  for (;;) {
    if (openPull && !firstPoll) {
      const { pr, error } = fetchPr(openPull.number, request);
      if (error) return unknown(error);
      if (pr.number !== openPull.number || !["open", "closed"].includes(pr.state) || typeof pr.draft !== "boolean") {
        return unknown(`PR #${openPull.number} lookup returned malformed metadata`);
      }
      if (pr.state === "closed") {
        const status = pr.merged_at ? "merged" : "closed";
        report(`= ci superseded (${status}) — PR #${pr.number} ${status}; this watch is moot sha=${sha}`);
        return 4;
      }
      if (pr.head.sha !== sha) {
        report(`= ci superseded (new head ${pr.head.sha.slice(0, 7)}) — PR #${pr.number} moved on; watch it: --pr ${pr.number} sha=${sha}`);
        return 4;
      }
      // A tier flip can start a new CI run on the same head. The first poll
      // uses resolveTarget's snapshot; later polls follow the current pull.
      const changedTier = pr.draft !== openPull.draft;
      const previousFloor = since;
      if (useTriggerFloor && (changedTier || pr.updated_at !== openPull.updated_at)) {
        const latest = triggerFloor(pr, request);
        if (latest.error) return unknown(`trigger floor unavailable (${latest.error})`);
        since = latest.floor;
      }
      if (changedTier || since !== previousFloor) {
        tier = pr.draft ? "draft/fast tier" : "ready/full tier";
        start = now();
        announced.delete("floor");
        announced.delete("indexing");
        note(prLine(pr));
      }
      openPull = pr;
    }
    firstPoll = false;
    const r = runsForSha(request, sha);
    if (r?.error || !Array.isArray(r?.json?.workflow_runs)) return unknown(r?.error || "workflow runs lookup returned no run array");
    const listed = openPull ? r.json.workflow_runs.filter((run) => prWatchRun(run, openPull, sha)) : r.json.workflow_runs;
    // #2259: a run from before the trigger floor does not cover it.
    const fresh = since == null ? listed : listed.filter((x) => Date.parse(x.created_at) >= since);
    if (since != null && !fresh.length && listed.length) {
      const at = new Date(since).toISOString().replace(/\.000Z$/, "Z");
      if (!announced.has("floor")) { announced.add("floor"); note(`ignoring ${listed.length} run(s) created before ${at} (the PR's last ready flip / reopen); waiting for the run it starts`); }
      if (once || now() - start > grace) {
        report(`= ci none — no run for ${sha.slice(0, 7)} created after ${at} within ${Math.round(grace / 60000)} min; the ${listed.length} older run(s) do not cover it, so theirs is not the verdict (re-arm, or --since none to read them; a flip that started no run: sync a dirty PR with sync-pr.mjs and push, else ask the orchestrator to dispatch ci.yml; a worker never dispatches)`);
        return 124;
      }
      await wait(interval);
      continue;
    }
    const runs = [];
    const jobsByRun = {};
    const expected = openPull?.draft ? "CI (draft fast tier)" : "CI";
    const other = openPull?.draft ? "CI" : "CI (draft fast tier)";
    for (const run of latestPerWorkflow(fresh)) {
      const j = request(`actions/runs/${run.id}/jobs?per_page=100`);
      if (j?.error || !Array.isArray(j?.json?.jobs)) return unknown(j?.error || `run #${run.id} jobs lookup returned no job array`);
      const jobs = [...j.json.jobs];
      if (openPull) {
        // A queued CI run may not have allocated its verdict job yet. To report
        // success, require the named aggregator for this tier in this run.
        const provesTier = (job) => job.name === expected && job.status === "completed" && job.conclusion === "success";
        const success = run.status === "completed" && run.conclusion === "success";
        // Wide runs can allocate the terminal aggregator beyond the first page.
        // Most ticks need the original single jobs request.
        for (let page = 2; success && jobs.length < (j.json.total_count ?? 0)
          && !jobs.some((job) => job.name === other || provesTier(job)) && page <= 5; page++) {
          const rest = request(`actions/runs/${run.id}/jobs?per_page=100&page=${page}`);
          if (rest?.error || !Array.isArray(rest?.json?.jobs)) return unknown(rest?.error || `run #${run.id} jobs page ${page} returned no job array`);
          if (!rest.json.jobs.length) break;
          jobs.push(...rest.json.jobs);
        }
        if (jobs.some((job) => job.name === other) || (success && !jobs.some(provesTier))) continue;
      }
      runs.push(run);
      if (!announced.has(run.id)) { announced.add(run.id); note(`${run.name} #${run.id} (${run.event}${tier ? `, ${tier}` : ""}) ${run.status} ${run.html_url}`); }
      jobsByRun[run.id] = jobs;
      for (const e of newJobEvents(jobsByRun[run.id], seen, run.name)) {
        // A re-armed watch is a new process: the file state remembers what the last one said.
        const key = `${run.id}.${run.run_attempt || 1}:${e.job.id}`;
        if (state?.has(key)) continue;
        state?.add(key);
        if (failuresOnly && !e.bad) continue;
        report(e.line);
        // Annotations only for a job that FAILED: a cancelled job's annotation is
        // the draft/ready dedupe's "higher priority waiting request" (rule 8) — as a
        // Monitor event it read as a red, eight times over, on PR #279.
        if (wantsAnnotations(e.job)) {
          const annos = annotations(e.job.id);
          for (const a of annos) console.log(a);
          const base = baseRunFor(run.workflow_id, request);
          for (const n of inheritedNotes({ job: e.job, annos, ...base, quarantine: activeQuarantine() })) console.log(n);
          if (tests) for (const l of testLines(fetchLog(e.job.id), { tail })) report(l);
        }
      }
    }
    const v = verdict(runs, jobsByRun);
    if (openPull && v.state === "none") v.line = `none — no matching ${tier} CI run yet for PR #${openPull.number}`;
    // A cancelled run replaced while pending (pages.yml's `pages-train-*` group) is
    // superseded, not a timeout: say so, and name the run that has the tree.
    if (v.state === "cancelled") {
      const cancelled = runs.filter((x) => x.conclusion === "cancelled");
      const newer = [];
      for (const c of cancelled) {
        const s = request(`actions/workflows/${c.workflow_id}/runs?branch=${encodeURIComponent(c.head_branch || "")}&event=${encodeURIComponent(c.event || "")}&per_page=20`);
        const by = Array.isArray(s?.json?.workflow_runs) ? supersededBy(c, jobsByRun[c.id], s.json.workflow_runs) : null;
        if (!by) break;
        newer.push([c, by]);
      }
      if (newer.length && newer.length === cancelled.length) {
        for (const [c, by] of newer) note(`${c.name} #${c.id} was replaced while pending by #${by.id} (head ${String(by.head_sha).slice(0, 7)}, ${by.status}) ${by.html_url}`);
        report(`= ci superseded ${v.line.replace(/^cancelled /, "").replace(/ — .*/, "")} — a newer ${newer[0][1].event} run in the same concurrency group replaced it before it started; watch it: --sha ${newer[0][1].head_sha} sha=${sha}`);
        return 4;
      }
      const external = cancelledExternal(runs, jobsByRun);
      if (external != null) {
        report(`= ci cancelled-external — run #${runs[0].id} (${runs[0].event}): every job cancelled ${external}s after it started and no newer run exists on ${sha.slice(0, 7)}; someone or something cancelled it, not a timeout — re-push, or the orchestrator re-runs it (ci-rerun.mjs for a zero-failure cancel); a worker never dispatches${via(runs)} sha=${sha}`);
        return 2;
      }
    }
    // The commit's PR merged or moved on while this verdict was still open: waiting is pointless.
    if ((!openPull || once) && checkSuperseded && ["none", "running", "cancelled"].includes(v.state) && (once || now() - lastSuperseded >= 300_000)) {
      lastSuperseded = now();
      const by = supersededByPr(sha, request);
      if (by) {
        report(by.why === "merged"
          ? `= ci superseded (merged) — PR #${by.pr} merged; this head's run is moot, read the merge commit's CI (--sha <merge sha> --pages) sha=${sha}`
          : `= ci superseded (new head ${by.head.slice(0, 7)}) — PR #${by.pr} moved on; watch it: --sha ${by.head} sha=${sha}`);
        return 4;
      }
    }
    // A sha no open PR carries starts no run at all (ci.yml has no push
    // trigger); after 3 min of nothing that is the answer, not "queued".
    if (v.state === "none" && now() - start > 180_000) {
      const lookup = openPull ? { pr: openPull } : openPrFor(sha, request);
      if (lookup.state === "unknown") return unknown(lookup.error);
      const pr = lookup.pr;
      const checked = request(`commits/${sha}/check-runs?per_page=1`);
      if (checked?.error || !Number.isInteger(checked?.json?.total_count) || checked.json.total_count < 0) return unknown(checked?.error || "commit checks lookup returned no valid count");
      const checks = checked.json.total_count;
      const nv = noneVerdict(pr, now() - start, checks);
      if (nv === "indexing" && !announced.has("indexing")) {
        announced.add("indexing");
        note(`runs list is empty for ${sha.slice(0, 7)} but the commit has ${checks} check run(s): GitHub's run search is lagging — still waiting`);
      }
      if (nv === "none") { report(`= ci none — no workflow run for ${sha.slice(0, 7)} after 3 min and no open PR carries it (not pushed yet, or a branch with no PR — ci.yml runs on every PR push, including the fast tier on drafts; the deploy branch's push starts pages.yml)`); return 0; }
      if (nv === "blocked") { report(`= ci blocked — PR #${pr.number} has merge conflicts, so GitHub starts no run for ${sha.slice(0, 7)}; merge the base (sync-pr.mjs) and push`); return 1; }
      if (nv === "late") { report(`= ci none-yet — PR #${pr.number} carries ${sha.slice(0, 7)} but no run started in 10 min (mergeable_state ${pr.mergeable_state || "unknown"}: "unknown" is GitHub still computing, "dirty" starts no run); re-arm, or check the Actions tab`); return 124; }
    }
    // `running` and `none` are NOT green: under --once a scripted `&& next`
    // used to proceed on a run still in flight (2026-09-24).
    if (v.done || once) { report(`= ci ${v.line} sha=${sha}${via(runs)}`); return { passed: 0, failed: 1, cancelled: 2, running: 124, none: 124 }[v.state] ?? 0; }
    if (now() > deadline) { report(`= ci timeout — still ${v.line} sha=${sha}; re-arm to keep watching`); return 124; }
    await wait(interval);
  }
}

async function watchPages(sha, { interval, deadline }) {
  say(`pages: waiting for a pages.yml run on ${DEPLOY} whose head contains ${sha.slice(0, 7)}`);
  let announced = null;
  const contains = new Map();   // head_sha -> does it contain `sha` (a compare per head, once)
  for (;;) {
    const r = api(`actions/workflows/${PAGES_WORKFLOW}/runs?branch=${encodeURIComponent(DEPLOY)}&per_page=10`);
    if (r.error || !Array.isArray(r.json?.workflow_runs)) {
      say(`= pages unknown — API: ${r.error || "workflow runs lookup returned no run array"}`);
      return 3;
    }
    // NEWEST containing run decides (the API lists newest first). Oldest-first
    // returned on the first finished run, so a waiting train run a later tick
    // replaced (GitHub cancels a pending run in the same concurrency group) or
    // an older red read as the verdict while a newer run was about to ship the
    // SHA (2026-09-24).
    let compareError;
    const run = pagesVerdictRun(r.json.workflow_runs, (h) => {
      if (contains.has(h)) return contains.get(h);
      // Cache only definitive results. Retry an unresolved newer candidate on
      // the next tick instead of accepting an older run's verdict.
      const c = api(`compare/${sha}...${h}`);
      const status = c.json?.status;
      if (c.error || !["ahead", "identical", "behind", "diverged"].includes(status)) {
        compareError = `compare ${sha.slice(0, 7)}...${String(h).slice(0, 7)}: ${c.error || "unrecognized comparison status"}`;
        return null;
      }
      const included = status === "ahead" || status === "identical";
      contains.set(h, included);
      return included;
    });
    if (run) {
      if (announced !== run.id) { announced = run.id; say(`pages #${run.id} (${run.event}) head=${run.head_sha.slice(0, 7)} ${run.status} ${run.html_url}`); }
      if (run.status === "completed" && run.conclusion !== "cancelled") {
        say(`= pages ${run.conclusion} #${run.id} contains ${sha.slice(0, 7)} — live only once version.json's apex-sha confirms (deploy-research)`);
        return run.conclusion === "success" ? 0 : 1;
      }
      // cancelled = replaced by a later tick, or killed: wait for the next containing run
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      if (compareError) { say(`= pages unknown — API: ${compareError}; re-arm`); return 3; }
      say(`= pages timeout — no finished Pages run containing ${sha.slice(0, 7)} yet; re-arm`);
      return 124;
    }
    await sleep(Math.min(interval, remaining));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (opt("--pr", null) != null && argv.includes("--sha")) { say("= ci unknown — give --sha or --pr, not both"); process.exit(2); }
  if (argv.includes("--sync") && opt("--pr", null) == null) { say("= ci unknown — --sync needs --pr <n>"); process.exit(2); }
  const expectedHead = argv.includes("--expected-head") ? opt("--expected-head") || "" : null;
  const target = resolveTarget({ pr: opt("--pr", null), ref: opt("--sha", "HEAD"), expectedHead, since: opt("--since", null) });
  for (const l of target.lines || []) say(l);
  if (target.error) { say(`= ci unknown — ${target.error}`); process.exit(3); }
  const { sha, since, tier, openPull, useTriggerFloor } = target;
  const interval = Math.max(10, +opt("--interval", DEFAULT_INTERVAL_S) || DEFAULT_INTERVAL_S) * 1000;
  // No --timeout = DEFAULT_TIMEOUT_MIN, not forever: a `--pages` watch whose
  // train never contains the SHA (or a CI that never reports) used to poll
  // until the task was killed, and a killed task leaves no verdict line.
  const tmin = +opt("--timeout", argv.includes("--wait") ? WAIT_TIMEOUT_MIN : DEFAULT_TIMEOUT_MIN);
  const deadline = Date.now() + (tmin > 0 ? tmin : DEFAULT_TIMEOUT_MIN) * 60_000;
  if (argv.includes("--jobs")) process.exit(waitingJobs(sha, { since }));
  const once = argv.includes("--once");
  const stateArg = opt("--state", null);
  const state = once || stateArg === "none" ? null : fileState(path.resolve(ROOT, stateArg || `artifacts/ci-watch/${sha.slice(0, 7)}.json`), fs);
  let code = await watchSha(sha, { interval, deadline, once, since, state, tier, openPull, useTriggerFloor, checkSuperseded: true, failuresOnly: argv.includes("--failures-only"),
    tests: argv.includes("--tests"), tail: +opt("--tail", 20) || 20 });
  if (code === 0 && argv.includes("--pages") && !argv.includes("--once")) code = await watchPages(sha, { interval, deadline });
  if (argv.includes("--sync")) for (const l of syncLines({ pr: opt("--pr"), head: sha, ciCode: code, sync: await syncRead(opt("--pr")) })) say(l);
  process.exit(code);
}
