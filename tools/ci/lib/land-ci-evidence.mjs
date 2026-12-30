// @doc Read and bind Land's CI evidence to a PR, run, suite and attempt.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const id = (value) => Number.isSafeInteger(value) && value > 0;
const fullSha = (value) => /^[0-9a-f]{40}$/.test(value || "");

function samePull(a, b) {
  return a?.number === b.number && a.head?.ref === b.head.ref && a.head?.repo?.id === b.head.repo.id &&
    a.base?.ref === b.base.ref && a.base?.repo?.id === b.base.repo.id;
}

function associationMatches(rows, pull, sha) {
  return Array.isArray(rows) && rows.length === 1 && samePull(rows[0], pull) && rows[0].head.sha === sha;
}

function list(endpoint, field, request) {
  const rows = [];
  const sep = endpoint.includes("?") ? "&" : "?";
  const description = field || endpoint;
  for (let page = 1; page <= 5; page++) {
    const result = request(`${endpoint}${sep}per_page=100${page === 1 ? "" : `&page=${page}`}`);
    if (result.error) return result;
    const batch = field ? result.json?.[field] : result.json;
    if (!Array.isArray(batch)) return { error: `unreadable ${description} payload` };
    rows.push(...batch);
    const total = result.json.total_count;
    if (Number.isSafeInteger(total) && rows.length === total) return { rows };
    if (batch.length < 100) return total != null ? { error: `incomplete ${description} list` } : { rows };
  }
  return { error: `${description} exceeds the Land evidence page limit` };
}

/** A mismatched explicit association is never eligible for the omitted-association lookup. */
function scopedRun(run, pull, sha, request, corroborate) {
  if (!id(run?.id) || !id(run.check_suite_id) || !id(run.run_attempt) || run.head_sha !== sha ||
      run.head_branch !== pull.head.ref || run.head_repository?.id !== pull.head.repo.id ||
      run.repository?.id !== pull.base.repo.id ||
      String(run.path || "").replace(/@.*$/, "") !== ".github/workflows/ci.yml") return { matched: false };
  if (run.event === "workflow_dispatch") {
    return { matched: pull.head.ref.startsWith("bot/") && pull.head.repo.id === pull.base.repo.id };
  }
  if (run.event !== "pull_request") return { matched: false };
  if (run.pull_requests?.length) return { matched: associationMatches(run.pull_requests, pull, sha) };
  if (run.pull_requests != null && !Array.isArray(run.pull_requests)) return { matched: false };
  const suite = request(`check-suites/${run.check_suite_id}`);
  if (suite.error) return suite;
  const receipt = suite.json;
  if (receipt?.id !== run.check_suite_id || receipt.head_sha !== sha || receipt.head_branch !== pull.head.ref ||
      receipt.repository?.id !== pull.base.repo.id || receipt.app?.slug !== "github-actions" ||
      !Array.isArray(receipt.pull_requests)) return { matched: false };
  if (receipt.pull_requests.length) return { matched: associationMatches(receipt.pull_requests, pull, sha) };
  return corroborate(run);
}

/** Same-repository trains can omit associations in both payloads. Require a unique
 * exact commit association and reject evidence predating a base-ref change. */
function corroborator(pull, sha, request) {
  let candidates, timeline;
  return (run) => {
    const at = Date.parse(run.created_at);
    if (!Number.isFinite(at) || pull.head.repo.id !== pull.base.repo.id) return { matched: false };
    candidates ??= list(`commits/${sha}/pulls`, null, request);
    if (candidates.error) return candidates;
    const sameHead = candidates.rows.filter((p) => p?.head?.sha === sha && p.head.repo?.id === pull.head.repo.id && p.head.ref === pull.head.ref);
    if (!associationMatches(sameHead, pull, sha) || !(Date.parse(sameHead[0].created_at) <= at)) return { matched: false };
    timeline ??= list(`issues/${pull.number}/timeline`, null, request);
    if (timeline.error) return timeline;
    return { matched: !timeline.rows.some((e) => e?.event === "base_ref_changed" && !(Date.parse(e.created_at) < at)) };
  };
}

/** Conclusions that make a job or an applicable check a red on their own. A plain `cancelled` (a superseded draft run,
 *  a cancel-in-progress replacement: #8501) is not one; a cancel that reached the job's `timeout-minutes` is (isRedJob). */
export const RED_CONCLUSIONS = Object.freeze(["failure", "timed_out", "startup_failure"]);
const RED = new Set(RED_CONCLUSIONS);
const done = (c) => c?.status === "completed";

/** GitHub's job timeout when `timeout-minutes` is absent. */
export const DEFAULT_JOB_TIMEOUT_MIN = 360;
/** How close to its timeout a cancelled job's started_at → completed_at must come to count as a timeout: the API's
 *  timestamps are whole seconds and GitHub starts its timer around started_at, not exactly on it (#10589). */
export const TIMEOUT_SLACK_S = 60;
const CI_YML = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.github/workflows/ci.yml");

const unquote = (s) => s.replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2");
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * ci.yml's per-job timeouts → [{ id, names: string[] (exact), pattern: RegExp|null, timeoutMin: number|null }]. The
 * jobs API reports no timeout, so it is read from the workflow (#10589). A `timeout-minutes` expression counts its
 * SMALLEST integer literal (guards-a: draft 30 || 18 → 18, so a cancel at or past 18 min reads as a timeout; this errs
 * toward red); an expression with no literal (`${{ matrix.timeout }}`, the selected legs' computed cap) is unknown:
 * null, and such a cancel stays not-red. No `timeout-minutes` is GitHub's 360. A name that is one expression yields its
 * quoted literals ('CI (draft fast tier)' || 'CI'); a name with an embedded expression matches it as `.+`. Pure.
 */
export function ciJobTimeouts(yaml) {
  const out = [];
  let inJobs = false, cur = null;
  for (const line of String(yaml || "").split("\n")) {
    if (/^\S/.test(line)) { inJobs = /^jobs:\s*$/.test(line); cur = null; continue; }
    if (!inJobs) continue;
    const job = /^ {2}([\w-]+):\s*$/.exec(line);
    if (job) { cur = { id: job[1], names: [job[1]], pattern: null, timeoutMin: DEFAULT_JOB_TIMEOUT_MIN }; out.push(cur); continue; }
    if (!cur) continue;
    const name = /^ {4}name:\s*(.+)$/.exec(line);
    if (name) {
      const v = unquote(name[1]);
      const whole = /^\$\{\{([\s\S]*)\}\}$/.exec(v);
      if (whole && !whole[1].includes("}}")) cur.names = [...whole[1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
      else if (v.includes("${{")) { cur.names = []; cur.pattern = new RegExp(`^${v.split(/\$\{\{[\s\S]*?\}\}/).map(escapeRe).join(".+")}$`); }
      else cur.names = [v];
      continue;
    }
    const t = /^ {4}timeout-minutes:\s*(.+)$/.exec(line);
    if (t) {
      const v = unquote(t[1]);
      const nums = /^\d+$/.test(v) ? [Number(v)] : v.includes("${{") ? [...v.matchAll(/(?<![\w.'-])\d+(?![\w.'-])/g)].map((m) => Number(m[0])) : [];
      cur.timeoutMin = nums.length ? Math.min(...nums) : null;
    }
  }
  return out;
}

let ciTable = null;
/** The table for the ci.yml of this module's checkout (read once; unreadable → [], so every job gets GitHub's 360). */
export function ciTimeouts() {
  if (!ciTable) { try { ciTable = ciJobTimeouts(fs.readFileSync(CI_YML, "utf8")); } catch { ciTable = []; } }
  return ciTable;
}

/** A job or check-run name (a `ci / ` caller prefix dropped) → its timeout in minutes, null when unknown. Exact names
 *  first, then embedded-expression patterns, then GitHub's matrix suffix `<name> (<values>)`. Pure given `table`. */
export function jobTimeoutMin(name, table = ciTimeouts()) {
  const n = String(name || "").replace(/^ci \/ /, "");
  const hit = table.find((j) => j.names.includes(n)) || table.find((j) => j.pattern?.test(n)) ||
    table.find((j) => j.names.some((x) => n.startsWith(`${x} (`) && n.endsWith(")")));
  return hit ? hit.timeoutMin : DEFAULT_JOB_TIMEOUT_MIN;
}

/** A `cancelled` job (or check-run) whose started_at → completed_at reached its timeout, set-up or not. */
function timeoutCancelMin(job, table) {
  if (job?.conclusion !== "cancelled") return 0;
  const ms = Date.parse(job.completed_at || "") - Date.parse(job.started_at || "");
  const min = jobTimeoutMin(job.name, table);
  return Number.isFinite(ms) && min && ms >= min * 60_000 - TIMEOUT_SLACK_S * 1000 ? min : 0;
}

/** Runner set-up steps (jobs API step names, by prefix): a job killed while only these had not passed never reached
 *  its own work (#13780: run 50391251735, `ci-freeze` cancelled at 3 min inside `Run actions/checkout@…`). */
export const INFRA_STEP_PREFIXES = Object.freeze(["Set up job", "Run actions/checkout@", "Retry the checkout", "Run actions/setup-node@"]);
const STEP_PASSED = new Set(["success", "skipped"]);

/** A timeout cancel whose steps (jobs API rows; a check-run has none) show that only runner set-up steps failed to
 *  pass: infra, not a red (#13780, Bryce 2026-12-18). A timeout inside any other step, or a job with no steps to read,
 *  stays red. Pure given `table`. */
export function infraTimeout(job, table = ciTimeouts()) {
  if (!timeoutCancelMin(job, table) || !Array.isArray(job.steps)) return false;
  const stuck = job.steps.filter((s) => !STEP_PASSED.has(s?.conclusion));
  return stuck.length > 0 && stuck.every((s) => INFRA_STEP_PREFIXES.some((p) => String(s?.name || "").startsWith(p)));
}

/** A `cancelled` job (or check-run) whose started_at → completed_at reached its timeout (within TIMEOUT_SLACK_S):
 *  GitHub reports a `timeout-minutes` kill as `cancelled`. → the timeout in minutes, or 0; 0 for an infraTimeout
 *  (a set-up kill). Pure given `table`. */
export function cancelledAtTimeout(job, table = ciTimeouts()) {
  return infraTimeout(job, table) ? 0 : timeoutCancelMin(job, table);
}

/** The one red rule for a job or check-run (merge-gate rootFailures, ci-rerun, this module's evidence): a
 *  RED_CONCLUSIONS conclusion, or a cancel at its timeout outside runner set-up (AGENTS.md rules 8 and 9). A superseded
 *  cancel and an infraTimeout are not red. */
export const isRedJob = (job, table) => RED.has(job?.conclusion) || cancelledAtTimeout(job, table) > 0;
/** `cancelled at its N-min timeout` for a timeout cancel, else the conclusion. */
export function redLabel(job, table) {
  const min = cancelledAtTimeout(job, table);
  return min ? `cancelled at its ${min}-min timeout` : String(job?.conclusion || "");
}

/**
 * #15689: a run that starts while ci-freeze pauses CI (`dispatch:ci-pause`, or a draft under a red tip) skips every
 * heavy job, and its aggregator fails at `refusalStep` so the skips never read green; ci-resume.yml re-runs it when the
 * brake lifts. That attempt tested nothing, so it is no retry (rule 9 is about a test that failed). The names are
 * ci-freeze.mjs FREEZE_JOB / PAUSED_STEP and ci.yml's ci-verdict step, copied (an import would put ci-freeze.mjs in
 * the gate's protected closure); tests/unit/merge-gate.test.mjs pins all three.
 */
export const CI_PAUSE = Object.freeze({ freezeJob: "ci-freeze", pausedStep: "Paused: CI held (resumes automatically)", refusalStep: "Not paused by ci-freeze" });
/** A job that ran to a verdict of its own: neither red nor cancelled (a job with no conclusion yet counts as not ok). */
export const OK_JOB = new Set(["success", "skipped", "neutral"]);
const jobName = (j) => String(j?.name || "").replace(/^ci \/ /, "");
const stepsOf = (j) => (Array.isArray(j?.steps) ? j.steps : []);
/** The names of a job's failed steps. */
export const failedSteps = (j) => stepsOf(j).filter((s) => s?.conclusion === "failure").map((s) => String(s?.name || ""));

/** THE PAUSE PREDICATE (#15689, #15704), the one every reader of a re-run shares: did ci-freeze only pause this
 *  attempt? `jobs` = all the attempt's jobs API rows. True only when ALL of: the ci-verdict aggregator (`CI` or
 *  DRAFT_CHECK) concluded `failure`, reports failed steps and each is CI_PAUSE.refusalStep; the `ci-freeze` job
 *  succeeded with CI_PAUSE.pausedStep a success; every other job is success, skipped or neutral. Anything else (a
 *  failed, cancelled or unfinished job, a second failed step, no freeze mark, no rows) is not a pause. Pure. */
export function pausedAttempt(jobs) {
  const rows = jobs || [];
  return rows.some((j) => jobName(j) === CI_PAUSE.freezeJob && j?.conclusion === "success"
    && stepsOf(j).some((s) => s?.name === CI_PAUSE.pausedStep && s?.conclusion === "success"))
    && rows.some((j) => {
      const bad = failedSteps(j);
      return j?.conclusion === "failure" && ["CI", DRAFT_CHECK].includes(jobName(j)) && bad.length > 0
        && bad.every((s) => s === CI_PAUSE.refusalStep) && rows.every((o) => o === j || OK_JOB.has(o?.conclusion));
    });
}

/** Is this run's result a retry (rule 9) for the readers that take a first attempt only? No on attempt 1, or when every
 *  earlier attempt is a pausedAttempt. Fail closed (#15704): an attempt number that is not a positive integer, or an
 *  earlier attempt whose jobs cannot be read whole, stays a retry. `run`: { id, run_attempt }.
 *  → { retried, paused: the paused attempt numbers read, error? }. */
export function retriedRun(run, request) {
  const paused = [];
  if (run?.run_attempt === 1) return { retried: false, paused };
  if (!id(run?.id) || !id(run.run_attempt)) return { retried: true, paused };
  for (let n = 1; n < run.run_attempt; n++) {
    const jobs = list(`actions/runs/${run.id}/attempts/${n}/jobs`, "jobs", request);
    if (jobs.error) return { retried: true, paused, error: jobs.error };
    if (!pausedAttempt(jobs.rows)) return { retried: true, paused };
    paused.push(n);
  }
  return { retried: false, paused };
}

/** Is this red check only the paused aggregator of an attempt of `run`? A check-run carries no steps, so the attempt
 *  that holds its job is read. Unreadable or not found → false: the red stands. */
function pausedCheck(run, check, request) {
  for (let n = run.run_attempt; n >= 1; n--) {
    const jobs = list(`actions/runs/${run.id}/attempts/${n}/jobs`, "jobs", request);
    if (jobs.error) return false;
    if (jobs.rows.some((j) => j?.id === check.id)) return pausedAttempt(jobs.rows);
  }
  return false;
}

/** A run's applicable `CI` checks: `current` from its newest attempt, `earlier` from attempts before it. */
function runChecks(run, pull, sha, request) {
  const repo = pull.base.repo.full_name;
  const checks = list(`check-suites/${run.check_suite_id}/check-runs?filter=all&check_name=CI`, "check_runs", request);
  if (checks.error) return checks;
  const matches = checks.rows.filter((c) => id(c?.id) && c.name === "CI" && c.head_sha === sha &&
    c.app?.slug === "github-actions" && c.check_suite?.id === run.check_suite_id &&
    c.details_url === `https://github.com/${repo}/actions/runs/${run.id}/job/${c.id}`).sort((a, b) => b.id - a.id);
  if (!(run.run_attempt > 1 && matches.length)) return { current: matches[0], earlier: [] };
  const jobs = list(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, "jobs", request);
  if (jobs.error) return jobs;
  const ids = new Set(jobs.rows.filter((j) => j?.run_id === run.id && j.run_attempt === run.run_attempt &&
    j.head_sha === sha && j.check_run_url === `https://api.github.com/repos/${repo}/check-runs/${j.id}`).map((j) => j.id));
  return { current: matches.find((c) => ids.has(c.id)), earlier: matches.filter((c) => !ids.has(c.id)) };
}

/** The most recent applicable check, unless the SHA holds a red. A run with no current check is still pending.
 *  ANY red applicable result on the same SHA wins over it (#10653-1): an older run's red (any of its attempts) is
 *  returned even under a newer completed green, so [older red, newer green] on one SHA is a red (AGENTS.md rule 9: a
 *  pass that needed a re-run is a red). The one exception is the newest run's own re-run: a green current attempt over
 *  a red earlier attempt of the SAME run is returned as that run, and merge-gate's ciRetryVerdict reads the earlier
 *  attempts' jobs and refuses it as a retry. While the newest result is pending, its own earlier red attempt (the
 *  newest completed one) stands in, so a pending re-run or newer run never hides a current red from D-045 credit.
 *  A red is isRedJob: a cancel counts only when it reached its timeout. A red that is only a ci-freeze pause
 *  (pausedCheck, #15704) tested nothing: it neither stands in for a pending re-run nor counts as an older run's red.
 *  A newest run that is itself still paused keeps its red `CI`: nothing on the head is green. */
export function landCiEvidence(pull, sha, request) {
  const repo = pull?.base?.repo?.full_name;
  if (!id(pull?.number) || !fullSha(sha) || !id(pull.head?.repo?.id) || !id(pull.base?.repo?.id) ||
      !pull.head.ref || !pull.base.ref || !repo) return {};
  const runs = list(`actions/workflows/ci.yml/runs?head_sha=${sha}`, "workflow_runs", request);
  if (runs.error) return runs;
  const corroborate = corroborator(pull, sha, request);
  let newest = null;
  for (const run of runs.rows.sort((a, b) => (b?.id || 0) - (a?.id || 0))) {
    if (run?.status === "completed" && run.conclusion === "skipped") continue;
    const scope = scopedRun(run, pull, sha, request, corroborate);
    if (scope.error) return scope;
    if (!scope.matched) continue;
    const found = runChecks(run, pull, sha, request);
    if (found.error) return found;
    const { current: check, earlier } = found;
    if (run.status === "completed" && done(check) && check.conclusion === "skipped") continue;
    if (!newest) {
      newest = { run, check };
      // Pending: the newest completed earlier attempt stands in when it is red. Completed: its earlier attempts are
      // ciRetryVerdict's (a red one refuses the green as a retry).
      const prior = done(check) ? null : earlier.filter(done).find((c) => !isRedJob(c) || !pausedCheck(run, c, request));
      if (prior && isRedJob(prior)) return { run, check: prior };
      continue;
    }
    // An older run: any red applicable result in it wins over the newest result, green or pending.
    const red = [check, ...earlier].find((c) => done(c) && isRedJob(c) && !pausedCheck(run, c, request));
    if (red) return { run, check: red };
  }
  return newest || {};
}

/** The draft fast tier's aggregate check name (ci.yml ci-verdict on a draft run). */
export const DRAFT_CHECK = "CI (draft fast tier)";

/** The draft run a draft-proof ready run stood on (D-078, #12247): the NEWEST ci.yml run on `sha`, older than the
 *  ready run `beforeRunId`, scoped to this PR exactly as landCiEvidence scopes (scopedRun), that
 *  is a pull_request run. → { run, check } | { run } (its newest run carries no DRAFT_CHECK: cancelled before its
 *  verdict, or a ready run) | {} (none) | { error }. The caller judges it: green, attempt 1, same base. Only the
 *  newest run counts, as in reuse-draft-fast.sh: an older green under a newer red or cancelled run is no proof. */
export function draftRunEvidence(pull, sha, beforeRunId, request) {
  const repo = pull?.base?.repo?.full_name;
  if (!id(pull?.number) || !fullSha(sha) || !id(beforeRunId) || !id(pull.head?.repo?.id) || !id(pull.base?.repo?.id) ||
      !pull.head.ref || !pull.base.ref || !repo) return {};
  const runs = list(`actions/workflows/ci.yml/runs?head_sha=${sha}`, "workflow_runs", request);
  if (runs.error) return runs;
  const corroborate = corroborator(pull, sha, request);
  for (const run of runs.rows.filter((r) => id(r?.id) && r.id < beforeRunId).sort((a, b) => b.id - a.id)) {
    if (run.status === "completed" && run.conclusion === "skipped") continue;
    const scope = scopedRun(run, pull, sha, request, corroborate);
    if (scope.error) return scope;
    if (!scope.matched || run.event !== "pull_request") continue;
    const checks = list(`check-suites/${run.check_suite_id}/check-runs?filter=latest&check_name=${encodeURIComponent(DRAFT_CHECK)}`, "check_runs", request);
    if (checks.error) return checks;
    const check = checks.rows.filter((c) => id(c?.id) && c.name === DRAFT_CHECK && c.head_sha === sha &&
      c.app?.slug === "github-actions" && c.check_suite?.id === run.check_suite_id &&
      c.details_url === `https://github.com/${repo}/actions/runs/${run.id}/job/${c.id}`).sort((a, b) => b.id - a.id)[0];
    return check ? { run, check } : { run };
  }
  return {};
}

/** Post must still see the exact result the trusted gate evaluated. */
export const ciEvidenceKey = (run, check) => run && check ? `${run.id}:${run.run_attempt}:${check.id}` : "";

function main(argv) {
  const usage = "usage: node tools/ci/lib/land-ci-evidence.mjs <owner/repo> <pr-number> <tested-sha> [run:attempt:check] < pull.json";
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(usage);
    return 0;
  }
  const [repo, number, sha, expected = ""] = argv;
  if (argv.length > 4 || !/^[\w.-]+\/[\w.-]+$/.test(repo || "") || !id(Number(number)) || !fullSha(sha) ||
      (expected && !/^\d+:\d+:\d+$/.test(expected))) {
    console.error(usage);
    return 2;
  }
  try {
    const pull = JSON.parse(fs.readFileSync(0, "utf8"));
    if (pull?.number === Number(number) && pull.base?.repo?.full_name === repo) {
      const { check, run, error } = landCiEvidence(pull, sha, (p) => {
        const r = spawnSync("gh", ["api", `repos/${repo}/${p}`], { encoding: "utf8", timeout: 20_000, maxBuffer: 8 * 1024 * 1024 });
        if (r.status !== 0) return { error: r.stderr?.trim() || r.error?.message || `gh api exit ${r.status}` };
        return { json: JSON.parse(r.stdout) };
      });
      if (error) throw new Error(error);
      if (check?.status === "completed" && (!expected || expected === ciEvidenceKey(run, check))) console.log(check.conclusion || "");
    }
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
