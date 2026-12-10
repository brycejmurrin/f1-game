// @doc Read and bind Land's CI evidence to a PR, run, suite and attempt.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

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

/** Conclusions that make an applicable check a red. A cancel (a superseded draft run) is not one. */
const RED = new Set(["failure", "timed_out", "startup_failure"]);
const done = (c) => c?.status === "completed";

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

/** The most recent applicable check. A run with no current check is still pending. While the newest result is
 *  pending, the newest COMPLETED applicable result on the same SHA (an earlier attempt, then an older run) stands
 *  in if it is red, so a pending re-run or newer run never hides a current red from D-045 credit. */
export function landCiEvidence(pull, sha, request) {
  const repo = pull?.base?.repo?.full_name;
  if (!id(pull?.number) || !fullSha(sha) || !id(pull.head?.repo?.id) || !id(pull.base?.repo?.id) ||
      !pull.head.ref || !pull.base.ref || !repo) return {};
  const runs = list(`actions/workflows/ci.yml/runs?head_sha=${sha}`, "workflow_runs", request);
  if (runs.error) return runs;
  const corroborate = corroborator(pull, sha, request);
  let pending = null;
  for (const run of runs.rows.sort((a, b) => (b?.id || 0) - (a?.id || 0))) {
    if (run?.status === "completed" && run.conclusion === "skipped") continue;
    const scope = scopedRun(run, pull, sha, request, corroborate);
    if (scope.error) return scope;
    if (!scope.matched) continue;
    const found = runChecks(run, pull, sha, request);
    if (found.error) return found;
    const { current: check, earlier } = found;
    if (run.status === "completed" && done(check) && check.conclusion === "skipped") continue;
    if (!pending) {
      if (done(check)) return { run, check };
      pending = { run, check };
      const prior = earlier.find(done);
      if (prior) return RED.has(prior.conclusion) ? { run, check: prior } : pending;
      continue;
    }
    // An older run: its newest completed applicable result decides whether a red stands in for the pending one.
    const last = [check, ...earlier].find(done);
    if (!last) continue;
    return RED.has(last.conclusion) ? { run, check: last } : pending;
  }
  return pending || {};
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
