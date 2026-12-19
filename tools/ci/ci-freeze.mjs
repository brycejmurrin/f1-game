#!/usr/bin/env node
// @doc CI freeze (#13305): pause draft CI while the tip is red, or all PR CI on dispatch:ci-pause; resume by re-run.
//
//   node tools/ci/ci-freeze.mjs                       # ci.yml's `ci-freeze` job: decide this run (writes $GITHUB_OUTPUT)
//   node tools/ci/ci-freeze.mjs --resume [--dry-run]  # ci-resume.yml: re-run the paused PR runs the freeze now lets run
//   node tools/ci/ci-freeze.mjs --resume --dry-run --pr 123,456   # the same, read-only, for named PRs (local: gh auth)
//
// WHY (Bryce, 2026-12-17 19:16Z, #13305): "when deploy goes red agents still push and we can't pause or stop ci runs".
// While the tip is red, `hold-all:` was only a Board note: every draft push started a full ci.yml run that competed for
// runners with the fixer's CI and the next train, and workers may not cancel runs (AGENTS.md §Coordination).
//
// THE VERDICT (decide, pure): `run | paused-tip-red | paused-switch`.
//   - always run: any event but pull_request (schedule, dispatch, the Pages train's workflow_call), a PR labelled
//     `deploy:red` (the fixer), a `revert/*` head, a `train/*` / `train-next/*` head;
//   - paused-switch: any other PR while the open `Dispatch` issue carries `dispatch:ci-pause`;
//   - run: a PR labelled `priority`, a ready (non-draft) PR;
//   - paused-tip-red: a draft PR while an open issue (the Board, #1780) carries `deploy:red` (tip-alarm.yml sets it);
//   - else run.
// A read that fails is a `run` (fail open): the freeze saves runner time, it must never block a verdict.
//
// THE PAUSED RUN never reads green: the `ci-freeze` job succeeds and marks its PAUSED_STEP, every heavy job skips, and
// ci.yml's `CI` / `CI (draft fast tier)` aggregator fails at its own paused step (a skipped run would read as a pass).
// pr-board reads the marked step (pausedRun) and shows `paused`, never a red to fix.
//
// RESUME (selectResume, pure): when the tip turns green (tip-alarm.yml's run) or the switch is lifted, ci-resume.yml
// re-runs (POST actions/runs/<id>/rerun) the NEWEST ci.yml pull_request run on each open PR's CURRENT head whose
// freeze step marked it paused and which decide() now lets run, capped at RESUME_CAP per pass. Runs are read per head
// (`runs?head_sha=`), and the PR head is re-read just before each POST: a moved head is never re-run. A re-run, not a
// workflow_dispatch: a dispatch runs ci.yml's nightly tier on the branch, never the PR's own pull_request tier.
// Env: GITHUB_REPOSITORY, GITHUB_EVENT_NAME, GH_TOKEN; the decide job also PR_NUMBER, HEAD_REF, DRAFT, LABELS
// (the event's, the fallback when the live PR read fails), CONCURRENCY_KEY, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { ghExec } from "../lib/gh-cli.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

const USAGE = `node tools/ci/ci-freeze.mjs                       ci.yml's ci-freeze job: decide this run (writes $GITHUB_OUTPUT)
node tools/ci/ci-freeze.mjs --resume [--dry-run]  ci-resume.yml: re-run the paused PR runs the freeze now lets run
node tools/ci/ci-freeze.mjs --resume --dry-run --pr 123,456   read-only, for named PRs (local: gh auth)`;
export const TIP_RED_LABEL = "deploy:red";
export const SWITCH_LABEL = "dispatch:ci-pause";
export const DISPATCH_TITLE = "Dispatch";
/** The ci-freeze job's step that runs only on a paused verdict: the mark pr-board and the resume read back. */
export const FREEZE_JOB = "ci-freeze";
export const PAUSED_STEP = "Paused: CI held (resumes automatically)";
/** Re-runs per resume pass: a tip-green must not start every open PR's CI in one burst. */
export const RESUME_CAP = 8;
export const VERDICTS = Object.freeze(["run", "paused-tip-red", "paused-switch"]);

const names = (labels) => (labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
const exemptHead = (ref) => /^(revert|train|train-next)\//.test(String(ref || ""));

/**
 * One run's verdict. Pure.
 * @param {{ event: string, concurrencyKey?: string, pr?: { draft: boolean, labels: Array<string|{name:string}>, headRef: string } | null,
 *           tipRed: boolean, paused: boolean, tipSha?: string }} f
 * @returns {{ verdict: "run"|"paused-tip-red"|"paused-switch", reason: string }}
 */
export function decide({ event, concurrencyKey = "", pr = null, tipRed = false, paused = false, tipSha = "" }) {
  if (event !== "pull_request" || concurrencyKey) return { verdict: "run", reason: `${concurrencyKey ? "the Pages train" : `a ${event} run`}: never paused` };
  if (!pr) return { verdict: "run", reason: "no PR facts read: fail open" };
  const labels = names(pr.labels);
  if (labels.includes(TIP_RED_LABEL)) return { verdict: "run", reason: `labelled ${TIP_RED_LABEL}: the fixer is never paused` };
  if (exemptHead(pr.headRef)) return { verdict: "run", reason: `head ${pr.headRef}: a revert or train run is never paused` };
  if (paused) return { verdict: "paused-switch", reason: `paused: ${SWITCH_LABEL} is set on the ${DISPATCH_TITLE} issue` };
  if (labels.includes("priority")) return { verdict: "run", reason: "labelled priority: runs through a red tip" };
  if (!pr.draft) return { verdict: "run", reason: "a ready PR: runs through a red tip" };
  if (tipRed) return { verdict: "paused-tip-red", reason: `paused: tip red${tipSha ? ` at ${String(tipSha).slice(0, 8)}` : ""} (${TIP_RED_LABEL} is open)` };
  return { verdict: "run", reason: "tip green, no pause" };
}

/** Did this attempt's jobs pause the run? jobs = the jobs API rows (name, steps[]). Pure. */
export function pausedRun(jobs) {
  return (jobs || []).some((j) => String(j?.name || "").replace(/^ci \/ /, "") === FREEZE_JOB
    && (j.steps || []).some((s) => s?.name === PAUSED_STEP && s?.conclusion === "success"));
}

/**
 * Which runs to re-run. Pure.
 * @param {{ prs: Array<{ number:number, draft:boolean, labels:any[], headRef:string, headSha:string }>,
 *           runs: Array<{ id:number, head_sha:string, status:string, conclusion:string|null }>,
 *           paused: (runId:number) => boolean, tipRed:boolean, switchOn:boolean, cap?:number }} f
 *   runs = ci.yml pull_request runs (any order); paused(id) = pausedRun of that run's newest attempt.
 * @returns {{ rerun: Array<{ pr:number, run:number, why:string }>, skipped: Array<{ pr:number, why:string }>, capped: number[] }}
 */
export function selectResume({ prs, runs, paused, tipRed, switchOn, cap = RESUME_CAP }) {
  const newest = new Map();
  for (const r of runs || []) {
    const cur = newest.get(r.head_sha);
    if (!cur || r.id > cur.id) newest.set(r.head_sha, r);
  }
  const rerun = [], skipped = [], capped = [];
  const order = [...(prs || [])].sort((a, b) => (names(b.labels).includes("priority") - names(a.labels).includes("priority")) || a.number - b.number);
  for (const p of order) {
    // The verdict first: a PR the freeze still holds needs no runs read (runResume reads runs only for the rest).
    const now = decide({ event: "pull_request", pr: p, tipRed, paused: switchOn });
    if (now.verdict !== "run") { skipped.push({ pr: p.number, why: `still ${now.verdict}` }); continue; }
    const r = newest.get(p.headSha);
    if (!r) { skipped.push({ pr: p.number, why: "no ci.yml run on the head" }); continue; }
    if (r.status !== "completed") { skipped.push({ pr: p.number, why: `run ${r.id} ${r.status}` }); continue; }
    // A paused run fails at its aggregator's paused step: any other conclusion needs no jobs read.
    if (r.conclusion !== "failure" || !paused(r.id)) { skipped.push({ pr: p.number, why: `run ${r.id} was not paused` }); continue; }
    if (rerun.length >= cap) { capped.push(p.number); continue; }
    rerun.push({ pr: p.number, run: r.id, sha: r.head_sha, why: now.reason });
  }
  return { rerun, skipped, capped };
}

const first = (e) => String(e?.stderr || e?.message || e).trim().split("\n")[0];
const ghCli = (args) => ghExec(["api", ...args], { maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });

/** The live brake state: an open non-PR issue labelled deploy:red; the open `Dispatch` issue labelled dispatch:ci-pause. */
export function readState(repo, gh) {
  const open = (label) => JSON.parse(gh(["--method", "GET", `repos/${repo}/issues`, "-f", "state=open", "-f", `labels=${label}`, "-f", "per_page=50"]))
    .filter((i) => !i.pull_request);
  const tipRed = open(TIP_RED_LABEL).length > 0;
  const switchOn = open(SWITCH_LABEL).some((i) => i.title === DISPATCH_TITLE);
  return { tipRed, switchOn };
}

/** ci.yml's `ci-freeze` job. Always exits 0: a failed read is a `run`. */
export function runDecide({ env = process.env, gh = ghCli, log = console.log } = {}) {
  const repo = env.GITHUB_REPOSITORY || "";
  const event = env.GITHUB_EVENT_NAME || "";
  let v;
  if (event !== "pull_request" || env.CONCURRENCY_KEY) v = decide({ event, concurrencyKey: env.CONCURRENCY_KEY || "" });
  else {
    // The event's facts are the fallback; a re-run replays the old payload, so the live PR is read when it can be.
    let pr = { draft: env.DRAFT === "true", labels: String(env.LABELS || "").split(",").filter(Boolean), headRef: env.HEAD_REF || "" };
    try {
      const live = JSON.parse(gh([`repos/${repo}/pulls/${env.PR_NUMBER}`]));
      pr = { draft: live.draft === true, labels: live.labels || [], headRef: live.head?.ref || pr.headRef };
    } catch (e) { log(`::warning::ci-freeze: live PR read failed (${first(e)}); judging the event's payload`); }
    try {
      const { tipRed, switchOn } = readState(repo, gh);
      let tipSha = "";
      if (tipRed) { try { tipSha = JSON.parse(gh([`repos/${repo}/commits/${encodeURIComponent(env.DEPLOY_BRANCH || DEPLOY_BRANCH)}`])).sha || ""; } catch { /* the reason names no sha */ } }
      v = decide({ event, pr, tipRed, paused: switchOn, tipSha });
    } catch (e) {
      v = { verdict: "run", reason: `brake read failed (${first(e)}): fail open` };
      log(`::warning::ci-freeze: ${v.reason}`);
    }
  }
  const line = `ci-freeze: ${v.verdict} — ${v.reason}`;
  log(line);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `verdict=${v.verdict}\nreason=${v.reason.replace(/\n/g, " ")}\n`);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `**${line}**\n`);
  return 0;
}

/** ci-resume.yml. Exit 0 when the pass ran (dry or applied), 1 on a failed read or re-run. */
export function runResume(argv, { env = process.env, gh = ghCli, log = console.log } = {}) {
  const dry = argv.includes("--dry-run") || env.DRY_RUN === "true";
  const only = (() => { const i = argv.indexOf("--pr"); return i >= 0 ? new Set(String(argv[i + 1] || "").split(",").map(Number).filter(Boolean)) : null; })();
  const repo = env.GITHUB_REPOSITORY || "brycejmurrin/f1-game";
  const out = (line) => { log(line); if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); };
  let sel, state;
  try {
    state = readState(repo, gh);
    const pulls = JSON.parse(gh(["--paginate", "--slurp", `repos/${repo}/pulls?state=open&per_page=100`])).flat()
      .filter((p) => !only || only.has(p.number))
      .map((p) => ({ number: p.number, draft: p.draft === true, labels: p.labels || [], headRef: p.head?.ref || "", headSha: p.head?.sha || "" }));
    // Runs per PR HEAD, not one page of the newest 100 PR runs: a draft paused longer than ~100 runs fell off that page
    // and was never found (all 116 ci-resume passes to 2026-12-18 logged "0 to re-run"). Only PRs the freeze now lets
    // run are read; the newest run on a head is on the first page.
    const runs = [];
    for (const p of pulls) {
      if (!p.headSha || decide({ event: "pull_request", pr: p, ...state, paused: state.switchOn }).verdict !== "run") continue;
      const rows = JSON.parse(gh([`repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${p.headSha}&per_page=20`])).workflow_runs || [];
      runs.push(...rows.filter((r) => r.head_sha === p.headSha));
    }
    const memo = new Map();
    const paused = (id) => {
      if (!memo.has(id)) memo.set(id, pausedRun(JSON.parse(gh([`repos/${repo}/actions/runs/${id}/jobs?filter=latest&per_page=100`])).jobs));
      return memo.get(id);
    };
    sel = selectResume({ prs: pulls, runs, paused, ...state });
  } catch (e) {
    log(`::error::ci-resume: read failed (${first(e)}); nothing re-run`);
    return 1;
  }
  out(`**ci-resume${dry ? " (dry run)" : ""}**: tip ${state.tipRed ? "red" : "green"}, ${SWITCH_LABEL} ${state.switchOn ? "on" : "off"}; ${sel.rerun.length} to re-run${sel.capped.length ? `, ${sel.capped.length} over the cap (${sel.capped.map((n) => `#${n}`).join(" ")}: the next pass)` : ""}`);
  for (const r of sel.rerun) out(`- #${r.pr} run ${r.run}: ${dry ? "would re-run" : "re-run"} (${r.why})`);
  for (const s of sel.skipped) log(`  #${s.pr}: ${s.why}`);
  if (dry) return 0;
  let bad = 0;
  for (const r of sel.rerun) {
    // The head may have moved since the PR list was read: a re-run of a stale-head run joins cancel-in-progress group
    // ci-pr-<n> and cancels the live run on the new head (run 50378679221, 2026-12-18). Re-read the head right before.
    let head = "";
    try { head = JSON.parse(gh([`repos/${repo}/pulls/${r.pr}`])).head?.sha || ""; } catch (e) { log(`::warning::ci-resume: #${r.pr} head read failed (${first(e)}); not re-run`); continue; }
    if (head !== r.sha) { log(`  #${r.pr}: head moved to ${head.slice(0, 8)} since run ${r.run} (${String(r.sha).slice(0, 8)}); not re-run`); continue; }
    try { gh(["-X", "POST", `repos/${repo}/actions/runs/${r.run}/rerun`]); } catch (e) { bad++; log(`::error::ci-resume: re-run of run ${r.run} (#${r.pr}) failed: ${first(e)}`); }
  }
  return bad ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, USAGE);
  process.exitCode = argv.includes("--resume") ? runResume(argv) : runDecide();
}
