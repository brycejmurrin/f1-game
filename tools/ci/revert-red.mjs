#!/usr/bin/env node
// @doc Revert-first: a code-red pages.yml run on the deploy tip opens a revert/<sha> PR (deploy:red) that reverts the merge.
// @section runner
// @skill steward
//
//   node tools/ci/revert-red.mjs --plan            # print the decision for RUN_ID (writes nothing)
//   node tools/ci/revert-red.mjs --apply           # and commit + push revert/<sha12>, write GITHUB_OUTPUT for open-bot-pr
//   node tools/ci/revert-red.mjs --notify          # tell the affected PRs after opening a rollback
//   node tools/ci/revert-red.mjs --notify --rollback-pr <n> # recover missed notices for a specific rollback
//
// WHY (#6913 phase 4, Bryce's "A" 2026-11-26; batch #7048, umbrella #8022 PR 4). A red tip holds every merge at the
// merge gate's `base` row until a fixer lands. Revert-first closes the red window without a diagnosis: the merge
// that turned the tip red is reverted by a bot PR whose head is the red tip plus one revert commit, so merge-gate's
// fixer route (1) passes it (`deploy:red` is set and fixerProof finds the red sha in the head) once its own CI is
// green. The reverted PR's owner re-lands from a fresh PR. A merged train is reverted whole (its merge commit), and
// every car's PR is told.
//
// The decision (decide, pure) acts only when ALL hold, else it says why it stands down:
//   1. the run is a pages.yml tip run (deploy-tip.mjs tipRun) on the deploy branch and red on CODE (tipState
//      "code-red"; a Pages-side publish failure is not the merge's fault);
//   2. Bryce's `dispatch:merge-pause` is not set (his own click on the open `Dispatch` issue, as land.yml reads it);
//   3. the red sha is still the deploy tip, the callback still names the current attempt, and no later run
//      verified a publication on that exact sha;
//   4. no revert/* PR is open (one revert in flight; a red revert waits for a person);
//   5. the red sha is the merge commit of a PR into the deploy branch, and that PR is not itself a revert/ PR;
//   6. the first parent's own pages.yml / ci.yml push / base-run.yml verdict was not code-red (red on red);
//   7. the red was ABSENT on the base, shown, not assumed (#13182 R4): every failed tip job passed on the first
//      parent's own pages.yml tip run (a `Selected specs` job by its spec paths, any other job by name). No such run, or a
//      failed spec that never ran green there, stands down `base-unproven`, naming the earliest ancestor a plain
//      base-run.yml run was red on (#12993: a 6-car train was reverted for a spec already red on 7961aa77).
//
// Token: the push uses the job's GITHUB_TOKEN (contents: write on revert/*, never the deploy branch). The PR opens
// through .github/actions/open-bot-pr with LAND_TOKEN, so its pull_request CI starts; without LAND_TOKEN that action
// dispatches ci.yml on the branch ("workflow_dispatch ... always create[s] workflow runs":
// https://docs.github.com/en/actions/concepts/security/github_token). The reads ride GH_TOKEN, which revert-red.yml
// sets to the apex26-ci app token when it mints (#10273 1). A quota 403/429 is waited out once (reader); a verdict
// that still cannot be read exits 1, and so does --apply's git failure. --notify only warns (the revert is open).
// Env: GITHUB_REPOSITORY, RUN_ID, DEPLOY_BRANCH, GH_TOKEN (contents: read, pull-requests/issues: write, actions: read).
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { api, quotaWaiter } from "./github-api.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { tipRun, tipState, codeRedJobs } from "./lib/deploy-tip.mjs";
import { getAll } from "./lib/gh-rows.mjs";

export const FIXER_LABEL = "deploy:red";   // merge-gate.mjs FIXER_LABEL (tests/unit/revert-red.test.mjs pins it)
/** Labels the revert PR carries (open-bot-pr adds them with the PR's token). `land` asks GitHub to land it. */
export const REVERT_LABELS = Object.freeze([FIXER_LABEL, "land"]);
export const REVERT_PREFIX = "revert/";
export const PAUSE_LABEL = "dispatch:merge-pause";
/** merge-train.mjs TRAIN_MARK, inlined (this job reads no train code; the test pins the copy). */
export const TRAIN_MARK = /<!-- merge-train (\{[^\n]*\}) -->/;
/** The machine-read marker on the revert PR: { red, pr, train, cars, run, url }. */
export const REVERT_MARK = /<!-- revert-red (\{[^\n]*\}) -->/;

const USAGE = `revert-red.mjs — revert-first on a red deploy tip (revert-red.yml)
  --plan     print the decision for RUN_ID (writes nothing; the default)
  --apply    commit + push revert/<sha12> from the completed Pages event in GITHUB_EVENT_PATH
  --notify   notify affected PRs; --rollback-pr <n> targets one open or merged rollback
Env: GITHUB_REPOSITORY, RUN_ID, DEPLOY_BRANCH, GH_TOKEN`;
const SHA = /^[0-9a-f]{40}$/;
const PAGES_PATH = ".github/workflows/pages.yml";
const CI_PATH = ".github/workflows/ci.yml";
const BASE_RUN_PATH = ".github/workflows/base-run.yml";
const PARENT_RUN_SILENT = new Set(["cancelled", "skipped", "neutral", "stale"]);
const RED_RUN = new Set(["failure", "timed_out", "startup_failure"]);
const PUBLISH_JOB = "deploy";
const VERIFY_JOB = "Live shell matches the published commit and build";
const VERIFY_STEP = "Verify published runtime bytes and lazy assets";
const none = (code, reason) => ({ act: "none", code, reason });
const sha8 = (s) => String(s || "").slice(0, 8);
export const revertBranch = (sha) => `${REVERT_PREFIX}${String(sha || "").toLowerCase().slice(0, 12)}`;

/** tipState for a non-pages workflow on the deploy tip: failures are code-red (no Pages-side platform excuse). Pure. */
export function workflowTipState(run, jobs, wf) {
  if (!run) return { state: "none", runId: null, sha: null, runAt: null, jobs: [], evidence: `no completed ${wf} run on the deploy branch` };
  const id = run.id ?? null, full = String(run.head_sha || "").toLowerCase() || null, short = (full || "").slice(0, 8), runAt = run.created_at || null;
  const at = `${wf} run ${id} on ${short || "?"}`;
  if (!RED_RUN.has(run.conclusion)) return { state: "green", runId: id, sha: full, runAt, jobs: [], evidence: `${at} concluded ${run.conclusion || "?"}` };
  const red = codeRedJobs(jobs);
  if (!red.length) return { state: "code-red", runId: id, sha: full, runAt, jobs: [], evidence: `${at} concluded ${run.conclusion} with no job listed red (${(jobs || []).length} job(s)): counted as code` };
  const names = red.map((j) => j.name);
  const shown = names.slice(0, 3).map((n) => `\`${n}\``).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
  return { state: "code-red", runId: id, sha: full, runAt, jobs: names, evidence: `${at} concluded ${run.conclusion} on code: failed job(s) ${shown}` };
}

/** Keep the parent verdict that proves red-on-red: any code-red beats a clean read. Pure. */
export function mergeParentTip(a, b) {
  if (!b || b.state === "none") return a ?? null;
  if (!a || a.state === "none") return b;
  if (a.state === "code-red" && b.state === "code-red") return (Number(b.runId) || 0) > (Number(a.runId) || 0) ? b : a;
  if (a.state === "code-red") return a;
  if (b.state === "code-red") return b;
  return a;
}

const parentRunJobs = (run, get) => (run.conclusion === "success" ? [] : get(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`)?.jobs || []);
const runJobsLatest = (run, get) => get(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`)?.jobs || [];
const newestParentRun = (runs, pred) => (runs || []).filter(pred).sort((a, b) => Number(b.id) - Number(a.id))[0] || null;

/** Read the first parent's deploy-branch verdict from pages.yml, ci.yml (push), and base-run.yml, plus the parent's
 *  pages.yml jobs for baseProof (R4). Pure apart from `get`. → { parentTip, parentJobs }. */
export function readParentTip({ parentSha, deployBranch, repo, get }) {
  if (!parentSha) return { parentTip: null, parentJobs: [] };
  const parent = String(parentSha).toLowerCase();
  const onSha = (r) => String(r?.head_sha || "").toLowerCase() === parent
    && r?.head_branch === deployBranch && r?.head_repository?.full_name === repo
    && r?.status === "completed" && !PARENT_RUN_SILENT.has(r.conclusion);
  let parentTip = null;
  let parentJobs = [];
  const pages = newestParentRun(get(`actions/workflows/pages.yml/runs?head_sha=${parent}&status=completed&per_page=20`)?.workflow_runs, (r) => onSha(r) && tipRun(r, repo));
  if (pages) {
    parentJobs = runJobsLatest(pages, get);
    parentTip = tipState(pages, pages.conclusion === "success" ? [] : parentJobs);
  }
  const ci = newestParentRun(get(`actions/workflows/ci.yml/runs?head_sha=${parent}&status=completed&per_page=20`)?.workflow_runs, (r) => onSha(r) && r.event === "push");
  if (ci) parentTip = mergeParentTip(parentTip, workflowTipState(ci, parentRunJobs(ci, get), "ci.yml"));
  const base = newestParentRun(get(`actions/workflows/base-run.yml/runs?head_sha=${parent}&status=completed&per_page=20`)?.workflow_runs,
    (r) => onSha(r) && r.event === "workflow_dispatch" && String(r.display_title || "").toLowerCase().startsWith(`base-run ${parent}`));
  if (base) parentTip = mergeParentTip(parentTip, workflowTipState(base, parentRunJobs(base, get), "base-run.yml"));
  return { parentTip, parentJobs };
}

/** Car receipts from either a train manifest or a rollback marker. Older rollback markers carry PR numbers only. */
function carEntries(cars) {
  const entries = new Map();
  for (const car of Array.isArray(cars) ? cars : []) {
    const pr = Number(car?.pr ?? car);
    if (!Number.isSafeInteger(pr) || pr < 1) continue;
    const head = SHA.test(car?.head || "") ? car.head : null;
    if (!entries.has(pr) || head) entries.set(pr, { pr, head });
  }
  return [...entries.values()];
}

/** The cars of a train PR body (merge-train manifest), [] when it carries none. Pure. */
export function trainCars(body) {
  const m = TRAIN_MARK.exec(String(body || ""));
  if (!m) return [];
  try { return carEntries(JSON.parse(m[1])?.cars); } catch { return []; }
}

/** The PR whose merge commit is `sha` into `deployBranch`, from commits/<sha>/pulls rows; null when none. Pure. */
export function mergedPullOf(sha, pulls, deployBranch) {
  const s = String(sha || "").toLowerCase();
  return (pulls || []).find((p) => p?.merged_at && String(p.merge_commit_sha || "").toLowerCase() === s && p?.base?.ref === deployBranch) || null;
}

/** Is `paused` set: `issues` are open issues carrying PAUSE_LABEL; `events` the label events of the `Dispatch` one.
 *  Only the owner's own newest `labeled` click (no app) counts, as land.yml's merge_paused. Pure. */
export function mergePaused(issues, events, owner) {
  const dispatch = (issues || []).find((i) => i?.title === "Dispatch" && !i.pull_request);
  if (!dispatch) return false;
  const last = (events || []).filter((e) => e?.event === "labeled" && e?.label?.name === PAUSE_LABEL).at(-1);
  return !!last && last.actor?.login === owner && last.performed_via_github_app == null;
}

const RED_JOB = new Set(["failure", "timed_out"]);
/** Spec paths a job name lists (`ci / Selected specs (…) (overbudget-2, <spec paths>, ...)`). Pure. */
export const specsOfJob = (name) => String(name || "").match(/tests\/specs\/[\w./-]+?\.spec\.[cm]?[jt]s/g) || [];

/**
 * R4 (#13182): was the red ABSENT on the base? `tipJobs`: the red run's jobs; `parentTip`: tipState of the first
 * parent's newest completed tip run (null: none); `parentJobs`: that run's jobs. Proof needs every failed tip job to
 * have passed there: a job naming specs passes when each spec sits in a successful parent job's name, any other
 * job when a successful parent job has its exact name. → { ok, why }. Pure.
 */
export function baseProof(tipJobs, parentTip, parentJobs, parentSha) {
  const at = `the first parent ${sha8(parentSha)}`;
  if (!parentTip || parentTip.state === "none") return { ok: false, why: `${at} has no completed pages.yml tip run, so nothing shows the red was absent on the base` };
  const failed = (tipJobs || []).filter((j) => RED_JOB.has(j?.conclusion));
  if (!failed.length) return { ok: false, why: "the red run lists no failed job to compare with the base" };
  const passed = (parentJobs || []).filter((j) => j?.conclusion === "success").map((j) => String(j.name || ""));
  const missing = [];
  for (const j of failed) {
    const specs = specsOfJob(j.name);
    if (specs.length) missing.push(...specs.filter((s) => !passed.some((n) => n.includes(s))));
    else if (!passed.includes(j.name)) missing.push(`job \`${j.name}\``);
  }
  return missing.length
    ? { ok: false, why: `${[...new Set(missing)].slice(0, 3).join(", ")} never passed on ${at}'s pages.yml run ${parentTip.runId ?? "?"}` }
    : { ok: true, why: `every failed job passed on ${at}'s pages.yml run ${parentTip.runId ?? "?"}` };
}

/** A plain base-run.yml run's base sha (not a `car #` suspect probe), from its title (merge-train baseRunTitle). Pure. */
export const baseRunSha = (title) => /^base-run ([0-9a-f]{40}) (?!.*\bcar #)/.exec(String(title || ""))?.[1] || null;

/**
 * The decision, pure. `run`: the finished pages.yml run (REST); `jobs`: its jobs; `tipSha`: the deploy branch head now;
 * `commit`: the red sha's commit (REST: parents[].sha); `pull`: mergedPullOf(...); `parentTip`: the stronger of the
 * first parent's newest completed pages.yml tip run, ci.yml push on the deploy branch, or base-run.yml on that sha
 * (null: none found; reader-built, see `readParentTip`); `paused`; `openReverts`: open PRs with a revert/ head.
 * `standDown` carries any superseded or unresolved callback/receipt from the REST reads.
 * @returns {{ act: "revert"|"none", code?: string, reason: string, plan?: object }}  (code: the stand-down, for tests and logs)
 */
export function decide({ run, jobs = [], deployBranch, repo, tipSha, commit, pull, parentTip = null, parentJobs = [], baseRed = null, paused = false, openReverts = [], standDown = null }) {
  if (standDown) return standDown;
  if (run?.path !== PAGES_PATH) return none("not-pages", `not a pages.yml run (${run?.path || "?"})`);
  if (run.head_branch !== deployBranch || !tipRun(run, repo)) return none("not-tip-run", `run ${run.id} is not a tip run of ${repo}:${deployBranch} (${run.event} on ${run.head_branch})`);
  const tip = tipState(run, jobs);
  if (tip.state !== "code-red") return none("not-code-red", `run ${run.id}: ${tip.evidence} — not a code red`);
  const red = String(run.head_sha || "").toLowerCase();
  if (paused) return none("paused", `${PAUSE_LABEL} is set by the owner: no revert while merges are paused`);
  if (!SHA.test(red) || red !== String(tipSha || "").toLowerCase()) return none("tip-moved", `the red sha ${sha8(red)} is no longer the deploy tip (${sha8(tipSha)}): the newer push's run judges`);
  if (openReverts.length) return none("revert-open", `a revert PR is already open (#${openReverts.map((p) => p.number).join(", #")}): one revert in flight`);
  if (!pull) return none("no-merge", `${sha8(red)} is not the merge commit of a PR into ${deployBranch}: nothing to revert`);
  const ref = String(pull.head?.ref || "");
  if (ref.startsWith(REVERT_PREFIX)) return none("revert-of-revert", `${sha8(red)} merged #${pull.number} (${ref}), itself a revert: a person takes it from here`);
  if (parentTip?.state === "code-red") return none("red-on-red", `the first parent was already red (${parentTip.evidence}): #${pull.number} did not turn the tip red`);
  const parents = (commit?.parents || []).map((p) => String(p?.sha || "").toLowerCase());
  if (!parents.length) return none("no-parents", `${sha8(red)}: its parents were not read`);
  const proof = baseProof(jobs, parentTip, parentJobs, parents[0]);
  if (!proof.ok) {
    const earliest = baseRed ? `; base-run ${baseRed.runId} was already red on the ancestor ${sha8(baseRed.sha)} (earliest found)` : "";
    return none("base-unproven", `${proof.why}${earliest}: revert-first reverts only a red shown absent on the base (#13182 R4); a person or the tip fixer takes it`);
  }
  const isTrain = ref.startsWith("train/");
  const cars = isTrain ? trainCars(pull.body) : [];
  const plan = {
    redSha: red, parent: parents[0], mainline: parents.length > 1 ? 1 : 0, pr: pull.number, ref, train: isTrain, cars,
    runId: run.id, runUrl: run.html_url || "", jobs: tip.jobs, base: proof.why, branch: revertBranch(red), labels: [...REVERT_LABELS],
    title: `revert: #${pull.number} (red tip ${sha8(red)})`,
  };
  return { act: "revert", code: "revert", reason: `pages.yml run ${run.id} turned the tip red on ${sha8(red)}, the merge of #${pull.number}${isTrain ? ` (train, ${cars.length} car(s))` : ""}`, plan };
}

/** The revert commit message. Pure. */
export const commitMessage = (p) => `Revert the merge of #${p.pr} (red tip ${sha8(p.redSha)})\n\npages.yml run ${p.runId} went red on code at ${p.redSha}${p.jobs?.length ? ` (${p.jobs.slice(0, 3).join(", ")})` : ""}.\nRevert-first (tools/ci/revert-red.mjs): the owner re-lands from a fresh PR.`;

/** The revert PR body (open-bot-pr wraps it in the template's Plan). Pure. */
export function revertBody(p) {
  const who = p.train ? `train #${p.pr} (cars ${p.cars.map((car) => `#${car.pr}`).join(", ") || "none listed"})` : `#${p.pr}`;
  const replay = p.train
    ? "each car owner opens a fresh PR from the deploy tip with only their car's changes and any independently reviewed dependencies."
    : "the reverted PR's owner opens a fresh PR from the deploy tip with the inverse of this rollback and the fix, after the rollback lands.";
  return [
    `Revert-first on a red deploy tip: pages.yml run ${p.runId} went red on code at \`${p.redSha}\`, the merge of ${who}.`,
    "",
    `- red run: ${p.runUrl}${p.jobs?.length ? `\n- failed job(s): ${p.jobs.slice(0, 3).map((j) => `\`${j}\``).join(", ")}` : ""}`,
    ...(p.base ? [`- base: ${p.base} (#13182 R4).`] : []),
    `- this head is the red tip plus one revert commit, so merge-gate's fixer route passes it (\`${FIXER_LABEL}\` + the head contains ${sha8(p.redSha)}) once its CI is green.`,
    ...(p.train ? ["- rollback scope: the whole train."] : []),
    `- re-land: ${replay}`,
    "",
    "Opened by .github/workflows/revert-red.yml (tools/ci/revert-red.mjs). A `hold` stops it as on any PR.",
    "",
    `<!-- revert-red ${JSON.stringify({ red: p.redSha, pr: p.pr, train: p.train, cars: p.cars, run: p.runId, url: p.runUrl })} -->`,
  ].join("\n");
}

const noticeMarker = (rollback, target) => `<!-- revert-red-notice ${rollback}:${target} -->`;

/** A receipt-bound notice to the wrapper or one of its cars. Pure. */
export function ownerComment(p, rollback, target, { merged = false } = {}) {
  const car = p.cars.find((c) => c.pr === target);
  const subject = car ? `this car of train #${p.pr}` : p.train ? `train #${p.pr}` : "this PR";
  const state = merged ? "was rolled back" : "has a proposed rollback";
  const replay = p.train
    ? "After the rollback merges, reconstruct only the intended car changes on the current deploy tip. Review any dependencies separately and open a fresh PR."
    : "After the rollback merges, open a fresh PR from the deploy tip with the inverse of the rollback and the fix.";
  return [
    `revert-red: ${subject} ${state}. Pages run ${p.runId} went red on code at \`${sha8(p.redSha)}\`: ${p.runUrl}`,
    "",
    `- revert PR: #${rollback}`,
    ...(car ? [car.head ? `- car #${target} boarded at \`${car.head}\`.` : `- car #${target}'s exact head was not recorded. Recover it from train #${p.pr} before re-landing.`] : []),
    `- to re-land: ${replay}`,
    "",
    "Posted by revert-red.yml (tools/ci/revert-red.mjs).",
    noticeMarker(rollback, target),
  ].join("\n");
}

// ---- I/O ------------------------------------------------------------------------------------------------

/** READ WAIT (#10273 1): on 2026-12-09 revert-red runs 48216019059, 48216288460 and 48217028620 each read with an
 *  exhausted GITHUB_TOKEN, warned and concluded success. A quota 403/429 is now slept out (up to READ_WAIT_CAP_MS,
 *  once per process) and retried; what still fails throws, and main() turns that into a red run. */
export const READ_WAIT_CAP_MS = 4 * 60_000;
/** A GET that throws on any failure. `request(path, opts)` → { json } | { error, message }; `opts` reach it (a fake
 *  curl in tests). Pure apart from `request`. */
export function reader({ request = api, quotaWait = quotaWaiter({ capMs: READ_WAIT_CAP_MS, log: (s) => out(`revert-red: ${s}`) }), opts = {} } = {}) {
  return (p) => {
    const r = request(p, { ...opts, deferRateLimit: true, quotaWait });
    if (r.error) throw new Error(`${p}: ${r.error}${r.message ? ` (${r.message})` : ""}`);
    return r.json;
  };
}
let defaultRead = null;
const read = (p) => (defaultRead ||= reader())(p);

/** Validate the REST record against the original completion, or the first read on a local plan. */
function attemptStanding(expected, current) {
  if (!Number.isSafeInteger(expected?.id) || !Number.isSafeInteger(expected.run_attempt) || expected.run_attempt < 1
      || expected.status !== "completed" || !expected.conclusion || !SHA.test(expected.head_sha || "")
      || !Number.isFinite(Date.parse(expected.updated_at))
      || current?.id !== expected.id || current.head_sha !== expected.head_sha || current.path !== expected.path
      || current.head_branch !== expected.head_branch || current.head_repository?.full_name !== expected.head_repository?.full_name
      || current.event !== expected.event) {
    return none("publication-unreadable", "the Pages completion and its run identity could not be matched");
  }
  if (Number.isSafeInteger(current.run_attempt) && current.run_attempt > expected.run_attempt) {
    return none("attempt-superseded", `Pages run ${expected.id} attempt ${expected.run_attempt} was replaced by attempt ${current.run_attempt} (${current.status}/${current.conclusion || "pending"})`);
  }
  if (current.run_attempt !== expected.run_attempt || current.status !== "completed" || current.conclusion !== expected.conclusion) {
    return none("publication-unreadable", `Pages run ${expected.id} attempt ${expected.run_attempt} no longer has a matching completed verdict`);
  }
  return null;
}

function attemptJobs(run, get) {
  const result = get(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
  return Array.isArray(result?.jobs) && result.total_count === result.jobs.length ? result.jobs : null;
}

/** A complete same-SHA read is required before a callback can authorize a rollback. */
export function publicationStanding({ run, deployBranch, repo, get = read }) {
  const red = run.head_sha;
  const branch = encodeURIComponent(deployBranch);
  const history = get(`actions/workflows/pages.yml/runs?branch=${branch}&head_sha=${red}&status=completed&per_page=100`);
  const unresolved = (reason) => none("publication-unreadable", reason);
  if (!Array.isArray(history?.workflow_runs) || history.total_count !== history.workflow_runs.length) {
    return unresolved(`completed Pages run history for ${sha8(red)} is unreadable or truncated`);
  }
  if (history.workflow_runs.some((r) => !r?.path || !r.event || !r.head_branch || !r.head_repository?.full_name
      || !SHA.test(r.head_sha || "") || !r.status)) {
    return unresolved(`completed Pages run history for ${sha8(red)} contains an unidentified run`);
  }
  const sameTip = history.workflow_runs.filter((r) => r?.path === PAGES_PATH && r.head_sha === red && r.head_branch === deployBranch && tipRun(r, repo));
  const current = attemptStanding(run, sameTip.find((r) => r.id === run.id));
  if (current) return current;
  const ended = Date.parse(run.updated_at);
  let uncertain = null;
  for (const candidate of sameTip) {
    if (candidate.id === run.id || candidate.status !== "completed" || candidate.conclusion !== "success") continue;
    const candidateEnd = Date.parse(candidate.updated_at);
    if (candidateEnd < ended) continue;
    if (!Number.isFinite(candidateEnd) || !Number.isSafeInteger(candidate.id)
        || !Number.isSafeInteger(candidate.run_attempt) || candidate.run_attempt < 1) {
      uncertain ??= `cannot order or identify successful Pages run ${candidate.id} on ${sha8(red)}`;
      continue;
    }
    const jobs = attemptJobs(candidate, get);
    const publish = jobs?.find((job) => job.name === PUBLISH_JOB);
    const verify = jobs?.find((job) => job.name === VERIFY_JOB);
    if (publish?.conclusion === "skipped" && verify?.conclusion === "skipped") continue; // a no-op tick
    // A rerun can report a retained successful job. Its original verification time must still be newer.
    // The live job can also pass when superseded, with the exact-build byte check skipped.
    const verifiedAt = Date.parse(verify?.completed_at);
    const checkedBytes = verify?.steps?.some((step) => step.name === VERIFY_STEP && step.conclusion === "success");
    if (publish?.conclusion !== "success" || verify?.conclusion !== "success" || !checkedBytes
        || !Number.isFinite(verifiedAt) || verifiedAt === ended || verifiedAt > candidateEnd) {
      uncertain ??= `cannot prove whether Pages run ${candidate.id} attempt ${candidate.run_attempt} published and verified ${sha8(red)} after run ${run.id}`;
      continue;
    }
    if (verifiedAt < ended) continue;
    return none("publication-recovered", `Pages run ${candidate.id} attempt ${candidate.run_attempt} published and verified ${sha8(red)} after run ${run.id} attempt ${run.run_attempt}`);
  }
  if (uncertain) return unresolved(uncertain);
  const tip = get(`branches/${branch}`)?.commit?.sha;
  if (!SHA.test(tip || "")) return unresolved("the current deploy tip could not be read");
  if (tip !== red) return none("tip-moved", `the red sha ${sha8(red)} is no longer the deploy tip (${sha8(tip)}): the newer push's run judges`);
  return null;
}

/** R4 naming evidence, best effort: the oldest red plain base-run.yml run (of the newest 30, within 72 h before
 *  `since`) whose base is `red` or an ancestor of it (compare base...red reads ahead/identical; at most 8 compares).
 *  A failed read names nothing: the stand-down holds without it. → { sha, runId } | null. */
export function earliestBaseRed({ red, since, get, maxCompares = 8 }) {
  try {
    const t0 = (Date.parse(since || "") || Date.now()) - 72 * 3600_000;
    const runs = (get("actions/workflows/base-run.yml/runs?status=failure&per_page=30")?.workflow_runs || [])
      .map((r) => ({ runId: r?.id, sha: baseRunSha(r?.display_title), at: Date.parse(r?.created_at || "") || 0 }))
      .filter((r) => r.sha && r.at >= t0).sort((a, b) => a.at - b.at);
    const seen = new Map();
    for (const r of runs) {
      if (!seen.has(r.sha)) {
        if (seen.size >= maxCompares) break;
        const status = r.sha === red ? "identical" : get(`compare/${r.sha}...${red}`)?.status;
        seen.set(r.sha, status === "ahead" || status === "identical");
      }
      if (seen.get(r.sha)) return { sha: r.sha, runId: r.runId };
    }
  } catch { /* naming only */ }
  return null;
}

/** Every row of a list, page by page until a short page (tools-ci-03 F1/F2: page 1 is the OLDEST 100). Throws on a failed read. */
const everyRow = (get, p) => getAll((q) => ({ json: get(q) }), p);

/** Gather every input decide() needs over REST. Throws on a failed read. */
export function gather({ runId, deployBranch, repo, owner, callback = null, get = read }) {
  const run = get(`actions/runs/${runId}`);
  const base = { run: callback || run, deployBranch, repo };
  if (!callback && (run?.path !== PAGES_PATH || run.conclusion === "success")) return base;
  const standing = attemptStanding(base.run, run);
  if (standing) return { ...base, standDown: standing };
  if (run.path !== PAGES_PATH || run.head_branch !== deployBranch || !tipRun(run, repo)) return base;
  const jobs = attemptJobs(run, get);
  if (!jobs) return { ...base, standDown: none("publication-unreadable", `jobs for Pages run ${run.id} attempt ${run.run_attempt} were unreadable or truncated`) };
  if (tipState(run, jobs).state !== "code-red") return { ...base, jobs };
  const standDown = publicationStanding({ run: base.run, deployBranch, repo, get });
  if (standDown) return { ...base, standDown };
  const tipSha = run.head_sha;
  const pauseIssues = get(`issues?state=open&labels=${encodeURIComponent(PAUSE_LABEL)}&per_page=50`) || [];
  const dispatch = pauseIssues.find((i) => i?.title === "Dispatch" && !i.pull_request);
  const paused = dispatch ? mergePaused(pauseIssues, everyRow(get, `issues/${dispatch.number}/events`), owner) : false;
  const openReverts = everyRow(get, `pulls?state=open&base=${encodeURIComponent(deployBranch)}`).filter((p) => String(p?.head?.ref || "").startsWith(REVERT_PREFIX));
  const commit = get(`commits/${run.head_sha}`);
  const pull = mergedPullOf(run.head_sha, get(`commits/${run.head_sha}/pulls`), deployBranch);
  const full = pull ? get(`pulls/${pull.number}`) : null;
  const parentSha = commit?.parents?.[0]?.sha;
  const { parentTip, parentJobs } = readParentTip({ parentSha, deployBranch, repo, get });
  const baseRed = parentSha && !baseProof(jobs, parentTip, parentJobs, parentSha).ok
    ? earliestBaseRed({ red: run.head_sha, since: run.created_at, get }) : null;
  return { ...base, jobs, tipSha, commit, pull: full || pull, parentTip, parentJobs, baseRed, paused, openReverts };
}

const out = (line) => { console.log(line); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`); };
const setOutput = (k, v) => {
  if (!process.env.GITHUB_OUTPUT) return;
  const tag = `APEX_${k.toUpperCase()}_EOF`;
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}<<${tag}\n${v}\n${tag}\n`);
};

function git(args) {
  const r = spawnSync("git", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${(r.stderr || r.stdout || "").trim().split("\n")[0]}`);
  return r.stdout.trim();
}

function applyPlan(p) {
  git(["config", "user.name", "apex-revert-bot"]);
  git(["config", "user.email", "noreply@anthropic.com"]);
  git(["checkout", "-B", p.branch, p.redSha]);
  git(["revert", "--no-edit", ...(p.mainline ? ["-m", String(p.mainline)] : []), p.redSha]);
  git(["commit", "--amend", "-m", commitMessage(p)]);
  git(["push", "origin", `HEAD:refs/heads/${p.branch}`]);
  setOutput("branch", p.branch);
  setOutput("title", p.title);
  setOutput("body", revertBody(p));
  setOutput("labels", p.labels.join(","));
}

/** A legacy notice has this footer and an exact rollback PR line, so #123 cannot match #1234. */
function sawNotice(comments, rollback, target) {
  return comments.some((comment) => {
    const lines = comment.body.split("\n");
    return lines.includes(noticeMarker(rollback, target))
      || (lines[0].startsWith("revert-red: this PR's merge was reverted")
        && lines.includes(`- revert PR: #${rollback}`)
        && lines.includes("Posted by revert-red.yml (tools/ci/revert-red.mjs)."));
  });
}

function notifyRecipient({ p, rollback, target, merged, request }) {
  const path = `issues/${target}/comments`;
  for (let page = 1; page <= 10; page++) {
    const result = request(`${path}?per_page=100&page=${page}`);
    if (result.error || !Array.isArray(result.json) || result.json.some((comment) => typeof comment?.body !== "string")) {
      return { error: result.error || "comment list unreadable", status: result.status };
    }
    if (sawNotice(result.json, rollback, target)) return { delivered: true };
    if (result.json.length < 100) {
      // On an ambiguous failure, re-read receipts before issuing another POST.
      return request(path, { method: "POST", retries: [], body: { body: ownerComment(p, rollback, target, { merged }) } });
    }
  }
  return { error: "comment history exhausted its read bound" };
}

/** Deliver missing notices for a verified open or merged rollback. One bounded recovery pass for transport failures. */
export function notifyRollback(rp, { deployBranch, repo, request = api, log = out, wait = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000) }) {
  if (!Number.isSafeInteger(rp?.number) || rp.number < 1 || rp.head?.repo?.full_name !== repo || rp.base?.ref !== deployBranch
      || (rp.state !== "open" && !rp.merged_at)) return [];
  const marker = REVERT_MARK.exec(String(rp.body || ""));
  let j;
  try { j = marker ? JSON.parse(marker[1]) : null; } catch { return []; }
  if (!SHA.test(j?.red || "") || rp.head.ref !== revertBranch(j.red)
      || !Number.isSafeInteger(j.pr) || j.pr < 1) return [];
  const cars = j.train === true ? carEntries(j.cars) : [];
  const p = { redSha: j.red, pr: j.pr, train: j.train === true, cars, runId: j.run || "?", runUrl: j.url || rp.html_url };
  const merged = rp.state === "closed" && Boolean(rp.merged_at);
  const deliver = (target) => {
    const result = notifyRecipient({ p, rollback: rp.number, target, merged, request });
    if (!result.error && !result.delivered) log(`commented on #${target}`);
    return result.error ? { target, ...result } : null;
  };
  const targets = new Set([p.pr, ...cars.map((car) => car.pr)]);
  let failures = [...targets].map(deliver).filter(Boolean);
  if (failures.some((f) => !f.status || f.status >= 500)) {
    const retryable = failures.filter((f) => !f.status || f.status >= 500);
    wait();
    failures = [...failures.filter((f) => f.status && f.status < 500), ...retryable.map((f) => deliver(f.target)).filter(Boolean)];
  }
  for (const f of failures) log(`::warning::revert-red: rollback #${rp.number} notice still missing for #${f.target}: ${f.error}`);
  return failures.map((f) => f.target);
}

function notify(deployBranch, repo, selectedPr) {
  if (selectedPr != null) {
    if (!/^[1-9]\d*$/.test(selectedPr)) throw new Error("--rollback-pr needs a positive PR number");
    notifyRollback(read(`pulls/${selectedPr}`), { deployBranch, repo });
    return;
  }
  const prs = everyRow(read, `pulls?state=open&base=${encodeURIComponent(deployBranch)}`);
  for (const rp of prs.filter((p) => String(p?.head?.ref || "").startsWith(REVERT_PREFIX))) {
    notifyRollback(rp, { deployBranch, repo });
  }
}

/** The CLI. Returns the exit code: a verdict that cannot be read is 1 (#10273 1: a red responder that cannot read
 *  the tip is red, never a green no-op). `get` is the reader, `env` the environment (fakes in tests). */
export function main(argv, { env = process.env, get = read } = {}) {
  exitIfHelp(argv, USAGE);
  const { GITHUB_REPOSITORY: repo = "", RUN_ID: runId = "", DEPLOY_BRANCH: deployBranch = "" } = env;
  const owner = env.GITHUB_REPOSITORY_OWNER || repo.split("/")[0];
  if (argv.includes("--notify")) {
    const option = argv.indexOf("--rollback-pr");
    try {
      if (option >= 0 && !argv[option + 1]) throw new Error("--rollback-pr needs a positive PR number");
      notify(deployBranch, repo, option < 0 ? null : argv[option + 1]);
    } catch (e) { out(`::warning::revert-red --notify: ${e.message}`); }
    return 0;
  }
  if (!repo || !/^\d+$/.test(runId) || !deployBranch) { out("::error::revert-red: GITHUB_REPOSITORY, RUN_ID and DEPLOY_BRANCH are required; nothing done"); return 1; }
  let v;
  try {
    let callback = null;
    if (env.GITHUB_EVENT_NAME === "workflow_run" || argv.includes("--apply")) {
      const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
      if (event.action !== "completed" || String(event.workflow_run?.id) !== runId) {
        throw new Error("the triggering Pages workflow_run completion could not be matched to RUN_ID");
      }
      callback = event.workflow_run;
    }
    const inputs = gather({ runId, deployBranch, repo, owner, callback, get });
    v = decide(inputs);
    if (v.act === "revert" && argv.includes("--apply")) {
      // Read again after gathering the parent/PR evidence, immediately before creating a revert branch.
      // The completed-runs index can lag a just-started rerun of this particular run.
      v = publicationStanding(inputs) || attemptStanding(inputs.run, get(`actions/runs/${runId}`)) || v;
    }
  } catch (e) {
    out(`::error::revert-red: a read failed after the quota wait, nothing done; no verdict, so this run is red (#10273): ${e.message}`);
    return 1;
  }
  out(`= revert-red ${v.act}: ${v.reason}`);
  if (v.act !== "revert" || !argv.includes("--apply")) return 0;
  try { applyPlan(v.plan); } catch (e) { out(`::error::revert-red: ${e.message}`); return 1; }
  out(`pushed ${v.plan.branch}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) process.exitCode = main(process.argv.slice(2));
