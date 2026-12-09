#!/usr/bin/env node
// @doc Revert-first: a code-red pages.yml run on the deploy tip opens a revert/<sha> PR (deploy:red) that reverts the merge.
// @section runner
// @skill steward
//
//   node tools/ci/revert-red.mjs --plan            # print the decision for RUN_ID (writes nothing)
//   node tools/ci/revert-red.mjs --apply           # and commit + push revert/<sha12>, write GITHUB_OUTPUT for open-bot-pr
//   node tools/ci/revert-red.mjs --notify          # comment on every reverted PR (after the revert PR is open)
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
//   6. the first parent's own pages.yml verdict was not code-red (red on red: the merge did not turn it red).
//
// Token: the push uses the job's GITHUB_TOKEN (contents: write on revert/*, never the deploy branch). The PR opens
// through .github/actions/open-bot-pr with LAND_TOKEN, so its pull_request CI starts; without LAND_TOKEN that action
// dispatches ci.yml on the branch ("workflow_dispatch ... always create[s] workflow runs":
// https://docs.github.com/en/actions/concepts/security/github_token). Exit 0 always: a failed read or write is a
// `::warning::` (an act job must never be a second red to triage), except --apply's git failure, which is a red.
// Env: GITHUB_REPOSITORY, RUN_ID, DEPLOY_BRANCH, GH_TOKEN (contents: write, pull-requests/issues: write, actions: read).
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { api } from "./github-api.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { tipRun, tipState } from "./lib/deploy-tip.mjs";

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
  --notify   comment on every PR an open revert/ PR reverted
Env: GITHUB_REPOSITORY, RUN_ID, DEPLOY_BRANCH, GH_TOKEN`;
const SHA = /^[0-9a-f]{40}$/;
const PAGES_PATH = ".github/workflows/pages.yml";
const PUBLISH_JOB = "deploy";
const VERIFY_JOB = "Live shell matches the published commit and build";
const VERIFY_STEP = "Verify published runtime bytes and lazy assets";
const none = (code, reason) => ({ act: "none", code, reason });
const sha8 = (s) => String(s || "").slice(0, 8);
export const revertBranch = (sha) => `${REVERT_PREFIX}${String(sha || "").toLowerCase().slice(0, 12)}`;

/** The cars of a train PR body (merge-train manifest), [] when it carries none. Pure. */
export function trainCars(body) {
  const m = TRAIN_MARK.exec(String(body || ""));
  if (!m) return [];
  try {
    const j = JSON.parse(m[1]);
    return (Array.isArray(j?.cars) ? j.cars : []).map((c) => Number(c?.pr)).filter((n) => Number.isInteger(n) && n > 0);
  } catch { return []; }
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

/**
 * The decision, pure. `run`: the finished pages.yml run (REST); `jobs`: its jobs; `tipSha`: the deploy branch head now;
 * `commit`: the red sha's commit (REST: parents[].sha); `pull`: mergedPullOf(...); `parentTip`: tipState of the first
 * parent's newest completed pages.yml run (null: none found); `paused`; `openReverts`: open PRs with a revert/ head.
 * `standDown` carries any superseded or unresolved callback/receipt from the REST reads.
 * @returns {{ act: "revert"|"none", code?: string, reason: string, plan?: object }}  (code: the stand-down, for tests and logs)
 */
export function decide({ run, jobs = [], deployBranch, repo, tipSha, commit, pull, parentTip = null, paused = false, openReverts = [], standDown = null }) {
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
  const isTrain = ref.startsWith("train/");
  const cars = isTrain ? trainCars(pull.body) : [];
  const plan = {
    redSha: red, parent: parents[0], mainline: parents.length > 1 ? 1 : 0, pr: pull.number, ref, train: isTrain, cars,
    runId: run.id, runUrl: run.html_url || "", jobs: tip.jobs, branch: revertBranch(red), labels: [...REVERT_LABELS],
    title: `revert: #${pull.number} (red tip ${sha8(red)})`,
  };
  return { act: "revert", code: "revert", reason: `pages.yml run ${run.id} turned the tip red on ${sha8(red)}, the merge of #${pull.number}${isTrain ? ` (train, ${cars.length} car(s))` : ""}`, plan };
}

/** The revert commit message. Pure. */
export const commitMessage = (p) => `Revert the merge of #${p.pr} (red tip ${sha8(p.redSha)})\n\npages.yml run ${p.runId} went red on code at ${p.redSha}${p.jobs?.length ? ` (${p.jobs.slice(0, 3).join(", ")})` : ""}.\nRevert-first (tools/ci/revert-red.mjs): the owner re-lands from a fresh PR.`;

/** The revert PR body (open-bot-pr wraps it in the template's Plan). Pure. */
export function revertBody(p) {
  const who = p.train ? `train #${p.pr} (cars ${p.cars.map((n) => `#${n}`).join(", ") || "none listed"}), reverted whole` : `#${p.pr}`;
  return [
    `Revert-first on a red deploy tip: pages.yml run ${p.runId} went red on code at \`${p.redSha}\`, the merge of ${who}.`,
    "",
    `- red run: ${p.runUrl}${p.jobs?.length ? `\n- failed job(s): ${p.jobs.slice(0, 3).map((j) => `\`${j}\``).join(", ")}` : ""}`,
    `- this head is the red tip plus one revert commit, so merge-gate's fixer route passes it (\`${FIXER_LABEL}\` + the head contains ${sha8(p.redSha)}) once its CI is green.`,
    `- re-land: the reverted PR's owner opens a fresh PR (a revert of this revert, plus the fix).`,
    "",
    "Opened by .github/workflows/revert-red.yml (tools/ci/revert-red.mjs). A `hold` stops it as on any PR.",
    "",
    `<!-- revert-red ${JSON.stringify({ red: p.redSha, pr: p.pr, train: p.train, cars: p.cars, run: p.runId, url: p.runUrl })} -->`,
  ].join("\n");
}

/** The comment on each reverted PR (the train PR and each car). Pure. */
export function ownerComment(p, revertPr, target) {
  const via = target === p.pr ? "" : ` (a car of train #${p.pr}, reverted whole)`;
  return [
    `revert-red: this PR's merge was reverted${via}. pages.yml run ${p.runId} went red on code at \`${sha8(p.redSha)}\`: ${p.runUrl}`,
    "",
    `- revert PR: ${revertPr ? `#${revertPr}` : `\`${p.branch}\``}`,
    "- to re-land: a fresh PR from the deploy tip that reverts that revert commit plus the fix (or, for an innocent car, the revert of the revert alone, then `land`).",
    "",
    "Posted by revert-red.yml (tools/ci/revert-red.mjs).",
  ].join("\n");
}

// ---- I/O ------------------------------------------------------------------------------------------------

const read = (p) => { const r = api(p); if (r.error) throw new Error(`${p}: ${r.error}`); return r.json; };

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
  const paused = dispatch ? mergePaused(pauseIssues, get(`issues/${dispatch.number}/events?per_page=100`) || [], owner) : false;
  const openReverts = (get(`pulls?state=open&base=${encodeURIComponent(deployBranch)}&per_page=100`) || []).filter((p) => String(p?.head?.ref || "").startsWith(REVERT_PREFIX));
  const commit = get(`commits/${run.head_sha}`);
  const pull = mergedPullOf(run.head_sha, get(`commits/${run.head_sha}/pulls`), deployBranch);
  const full = pull ? get(`pulls/${pull.number}`) : null;
  const parentSha = commit?.parents?.[0]?.sha;
  let parentTip = null;
  if (parentSha) {
    const runs = get(`actions/workflows/pages.yml/runs?head_sha=${parentSha}&status=completed&per_page=20`)?.workflow_runs || [];
    const pr = runs.find((r) => tipRun(r, repo) && !["cancelled", "skipped"].includes(r.conclusion));
    if (pr) parentTip = tipState(pr, pr.conclusion === "success" ? [] : get(`actions/runs/${pr.id}/jobs?filter=latest&per_page=100`)?.jobs || []);
  }
  return { ...base, jobs, tipSha, commit, pull: full || pull, parentTip, paused, openReverts };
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

function notify(deployBranch) {
  const prs = read(`pulls?state=open&base=${encodeURIComponent(deployBranch)}&per_page=100`).filter((x) => String(x?.head?.ref || "").startsWith(REVERT_PREFIX));
  for (const rp of prs) {
    const m = REVERT_MARK.exec(String(rp.body || ""));
    if (!m) continue;
    const j = JSON.parse(m[1]);
    const p = { redSha: j.red, pr: j.pr, train: j.train, cars: j.cars || [], runId: j.run || "?", runUrl: j.url || rp.html_url, branch: rp.head.ref };
    const said = (read(`issues/${j.pr}/comments?per_page=100`) || []).some((c) => String(c.body || "").includes(`revert PR: #${rp.number}`));
    if (said) continue;
    for (const n of [j.pr, ...p.cars]) {
      const r = api(`issues/${n}/comments`, { method: "POST", body: { body: ownerComment(p, rp.number, n) } });
      out(r.error ? `::warning::revert-red: comment on #${n} failed: ${r.error}` : `commented on #${n}`);
    }
  }
}

function main(argv) {
  exitIfHelp(argv, USAGE);
  const { GITHUB_REPOSITORY: repo = "", RUN_ID: runId = "", DEPLOY_BRANCH: deployBranch = "" } = process.env;
  const owner = process.env.GITHUB_REPOSITORY_OWNER || repo.split("/")[0];
  if (argv.includes("--notify")) {
    try { notify(deployBranch); } catch (e) { out(`::warning::revert-red --notify: ${e.message}`); }
    return 0;
  }
  if (!repo || !/^\d+$/.test(runId) || !deployBranch) { out("::warning::revert-red: GITHUB_REPOSITORY, RUN_ID and DEPLOY_BRANCH are required; nothing done"); return 0; }
  let v;
  try {
    let callback = null;
    if (process.env.GITHUB_EVENT_NAME === "workflow_run" || argv.includes("--apply")) {
      const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
      if (event.action !== "completed" || String(event.workflow_run?.id) !== runId) {
        throw new Error("the triggering Pages workflow_run completion could not be matched to RUN_ID");
      }
      callback = event.workflow_run;
    }
    const inputs = gather({ runId, deployBranch, repo, owner, callback });
    v = decide(inputs);
    if (v.act === "revert" && argv.includes("--apply")) {
      // Read again after gathering the parent/PR evidence, immediately before creating a revert branch.
      // The completed-runs index can lag a just-started rerun of this particular run.
      v = publicationStanding(inputs) || attemptStanding(inputs.run, read(`actions/runs/${runId}`)) || v;
    }
  } catch (e) {
    out(`::warning::revert-red: a read failed, nothing done: ${e.message}`);
    return 0;
  }
  out(`= revert-red ${v.act}: ${v.reason}`);
  if (v.act !== "revert" || !argv.includes("--apply")) return 0;
  try { applyPlan(v.plan); } catch (e) { out(`::error::revert-red: ${e.message}`); return 1; }
  out(`pushed ${v.plan.branch}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) process.exitCode = main(process.argv.slice(2));
