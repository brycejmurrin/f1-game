// tools/ci/ci-freeze.mjs (#13305): the CI freeze verdict, the paused mark, the resume selection, the CLI's fail-open
// reads, ci.yml's wiring, and pr-board reading a paused run as `paused`, never green and never a red to fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { decide, pausedRun, selectResume, runDecide, runResume, FREEZE_JOB, PAUSED_STEP, RESUME_CAP, SWITCH_LABEL } from "../../tools/ci/ci-freeze.mjs";
import { evaluate } from "../../tools/ci/pr-board.mjs";

const draft = (o = {}) => ({ draft: true, labels: [], headRef: "claude/x", ...o });
const pr = (labels = [], o = {}) => draft({ labels: labels.map((name) => ({ name })), ...o });
const v = (f) => decide({ event: "pull_request", ...f }).verdict;

test("the issue's table: who runs, who pauses", () => {
  // always run
  for (const event of ["schedule", "workflow_dispatch", "push"]) assert.equal(decide({ event, tipRed: true, paused: true }).verdict, "run", event);
  assert.equal(decide({ event: "pull_request", concurrencyKey: "pages-1", pr: draft(), tipRed: true, paused: true }).verdict, "run", "the Pages train");
  assert.equal(v({ pr: pr(["deploy:red"]), tipRed: true, paused: true }), "run", "the fixer, even under the switch");
  for (const headRef of ["revert/abc", "train/12", "train-next/13"]) assert.equal(v({ pr: draft({ headRef }), tipRed: true, paused: true }), "run", headRef);
  assert.equal(v({ pr: draft({ draft: false }), tipRed: true }), "run", "a ready PR runs through a red tip");
  assert.equal(v({ pr: pr(["priority"]), tipRed: true }), "run", "priority runs through a red tip");
  // paused-tip-red
  assert.equal(v({ pr: draft(), tipRed: true }), "paused-tip-red");
  assert.equal(decide({ event: "pull_request", pr: draft(), tipRed: true, tipSha: "4b264eda0123" }).reason, "paused: tip red at 4b264eda (deploy:red is open)");
  // paused-switch: any PR but the exempt ones
  assert.equal(v({ pr: draft({ draft: false }), paused: true }), "paused-switch");
  assert.equal(v({ pr: pr(["priority"]), paused: true }), "paused-switch");
  assert.equal(v({ pr: draft(), paused: true, tipRed: true }), "paused-switch");
  // else run
  assert.equal(v({ pr: draft() }), "run");
  assert.equal(v({ pr: null, tipRed: true }), "run", "no PR facts: fail open");
  assert.equal(v({ pr: draft({ labels: ["deploy:red"] }), tipRed: true }), "run", "string labels too");
});

const freezeJob = (paused) => ({ name: FREEZE_JOB, steps: [{ name: "Decide (run, paused-tip-red or paused-switch)", conclusion: "success" },
  { name: PAUSED_STEP, conclusion: paused ? "success" : "skipped" }] });

test("pausedRun reads the freeze job's mark step, train-prefixed names too", () => {
  assert.equal(pausedRun([freezeJob(true)]), true);
  assert.equal(pausedRun([{ ...freezeJob(true), name: `ci / ${FREEZE_JOB}` }]), true);
  assert.equal(pausedRun([freezeJob(false)]), false);
  assert.equal(pausedRun([{ name: "CI", steps: [{ name: PAUSED_STEP, conclusion: "success" }] }]), false, "only the freeze job's step");
  assert.equal(pausedRun(undefined), false);
});

const sha = (c) => c.repeat(40);
const run = (id, head, o = {}) => ({ id, head_sha: sha(head), status: "completed", conclusion: "failure", ...o });
const open = (number, head, o = {}) => ({ number, draft: true, labels: [], headRef: `b${number}`, headSha: sha(head), ...o });

test("resume: paused heads only, the newest run per head, still-frozen skipped, capped, priority first", () => {
  const pausedIds = new Set([2, 3, 10, 20, 30]);
  const reads = [];
  const paused = (id) => { reads.push(id); return pausedIds.has(id); };
  const sel = selectResume({
    prs: [open(1, "a"), open(2, "b"), open(3, "c"), open(4, "d"), open(5, "e", { labels: [{ name: "priority" }] }), open(6, "f")],
    runs: [run(1, "a"), run(2, "a"), run(3, "b", { status: "in_progress", conclusion: null }), run(4, "c"), run(5, "d", { conclusion: "success" }), run(20, "e")],
    paused, tipRed: false, switchOn: false,
  });
  assert.deepEqual(sel.rerun.map((r) => [r.pr, r.run]), [[5, 20], [1, 2]], "priority first, then by number; newest run of head a is 2");
  assert.deepEqual(Object.fromEntries(sel.skipped.map((s) => [s.pr, s.why])), {
    2: "run 3 in_progress", 3: "run 4 was not paused", 4: "run 5 was not paused", 6: "no ci.yml run on the head",
  });
  assert.equal(reads.indexOf(5), -1, "a green run needs no jobs read");
  // the tip still red: a paused draft stays paused, a ready PR paused by the switch resumes
  const red = selectResume({ prs: [open(1, "a"), open(2, "b", { draft: false })], runs: [run(10, "a"), run(30, "b")], paused, tipRed: true, switchOn: false });
  assert.deepEqual(red.rerun.map((r) => r.pr), [2]);
  assert.deepEqual(red.skipped, [{ pr: 1, why: "still paused-tip-red" }]);
  // the cap
  const many = Array.from({ length: RESUME_CAP + 3 }, (_, i) => open(i + 1, String.fromCharCode(97 + i)));
  const capped = selectResume({ prs: many, runs: many.map((p, i) => run(100 + i, p.headSha[0])), paused: () => true, tipRed: false, switchOn: false });
  assert.equal(capped.rerun.length, RESUME_CAP);
  assert.deepEqual(capped.capped, [RESUME_CAP + 1, RESUME_CAP + 2, RESUME_CAP + 3]);
});

/** A fake `gh api` over a route table: a string key matches when the args joined by spaces contain it. */
const fakeGh = (routes, calls = []) => (args) => {
  const line = args.join(" ");
  calls.push(line);
  for (const [k, val] of Object.entries(routes)) if (line.includes(k)) { if (val instanceof Error) throw val; return JSON.stringify(val); }
  throw new Error(`HTTP 404: ${line}`);
};
const env = (o = {}) => ({ GITHUB_REPOSITORY: "o/r", GITHUB_EVENT_NAME: "pull_request", PR_NUMBER: "7", DRAFT: "true", HEAD_REF: "x", LABELS: "", ...o });
const decideWith = (routes, e = {}) => {
  const tmp = fs.mkdtempSync(path.join(ROOT, "scratch", "ci-freeze-"));
  const GITHUB_OUTPUT = path.join(tmp, "out");
  const lines = [];
  try {
    assert.equal(runDecide({ env: env({ GITHUB_OUTPUT, ...e }), gh: fakeGh(routes), log: (l) => lines.push(l) }), 0);
    const out = Object.fromEntries(fs.readFileSync(GITHUB_OUTPUT, "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    return { out, lines };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
};

test("runDecide: reads the live PR and both brakes, writes verdict and reason, fails open", () => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const live = { "pulls/7": { draft: true, labels: [], head: { ref: "x" } } };
  const red = decideWith({ ...live, "labels=deploy:red": [{ number: 1780, title: "Board" }], [`labels=${SWITCH_LABEL}`]: [], "commits/": { sha: "4b264eda99" } });
  assert.equal(red.out.verdict, "paused-tip-red");
  assert.equal(red.out.reason.startsWith("paused: tip red at 4b264eda"), true);
  // a PR labelled deploy:red counts as no tip-red (the issues list carries PRs too)
  const prOnly = decideWith({ ...live, "labels=deploy:red": [{ number: 9, pull_request: {} }], [`labels=${SWITCH_LABEL}`]: [] });
  assert.equal(prOnly.out.verdict, "run");
  // the switch counts only on the open `Dispatch` issue
  const sw = decideWith({ "pulls/7": { draft: false, labels: [], head: { ref: "x" } }, "labels=deploy:red": [], [`labels=${SWITCH_LABEL}`]: [{ number: 3899, title: "Dispatch" }] });
  assert.equal(sw.out.verdict, "paused-switch");
  const notDispatch = decideWith({ ...live, "labels=deploy:red": [], [`labels=${SWITCH_LABEL}`]: [{ number: 5, title: "Other" }] });
  assert.equal(notDispatch.out.verdict, "run");
  // the live PR wins over the stale event payload (a re-run replays the old event)
  const relabelled = decideWith({ "pulls/7": { draft: true, labels: [{ name: "deploy:red" }], head: { ref: "x" } }, "labels=deploy:red": [{ number: 1780 }], [`labels=${SWITCH_LABEL}`]: [] });
  assert.equal(relabelled.out.verdict, "run");
  // a failed PR read falls back to the payload; a failed brake read is a run
  const payload = decideWith({ "labels=deploy:red": [{ number: 1780 }], [`labels=${SWITCH_LABEL}`]: [] }, { LABELS: "priority" });
  assert.equal(payload.out.verdict, "run");
  assert.equal(payload.lines.filter((l) => l.startsWith("::warning::ci-freeze: live PR read failed")).length, 1);
  const broken = decideWith({ ...live, "labels=deploy:red": new Error("HTTP 502") });
  assert.equal(broken.out.verdict, "run");
  assert.equal(broken.out.reason.endsWith("fail open"), true);
  // not a PR run: no reads at all
  const calls = [];
  assert.equal(runDecide({ env: env({ GITHUB_EVENT_NAME: "schedule" }), gh: fakeGh({}, calls), log: () => {} }), 0);
  assert.deepEqual(calls, []);
});

test("runResume: dry run writes nothing; apply re-runs the selection; a failed read is exit 1", () => {
  const routes = {
    "labels=deploy:red": [], [`labels=${SWITCH_LABEL}`]: [],
    "pulls?state=open": [[{ number: 1, draft: true, labels: [], head: { ref: "b1", sha: sha("a") } }, { number: 2, draft: true, labels: [], head: { ref: "b2", sha: sha("b") } }]],
    "workflows/ci.yml/runs": { workflow_runs: [run(11, "a"), run(22, "b"), run(9, "z")] },
    "runs/11/jobs": { jobs: [freezeJob(true)] },
    "runs/22/jobs": { jobs: [freezeJob(false)] },
    "runs/11/rerun": {},
    "pulls/1": { head: { sha: sha("a") } },
  };
  const dryCalls = [], lines = [];
  assert.equal(runResume(["--resume", "--dry-run"], { env: { GITHUB_REPOSITORY: "o/r" }, gh: fakeGh(routes, dryCalls), log: (l) => lines.push(l) }), 0);
  assert.ok(!dryCalls.some((c) => c.includes("-X POST")), "a dry run writes nothing");
  assert.equal(lines.filter((l) => l.startsWith("- #1 run 11: would re-run")).length, 1);
  const calls = [];
  assert.equal(runResume(["--resume"], { env: { GITHUB_REPOSITORY: "o/r" }, gh: fakeGh(routes, calls), log: () => {} }), 0);
  assert.deepEqual(calls.filter((c) => c.includes("-X POST")), ["-X POST repos/o/r/actions/runs/11/rerun"]);
  // --pr narrows the PRs
  const only = [];
  runResume(["--resume", "--dry-run", "--pr", "2"], { env: { GITHUB_REPOSITORY: "o/r" }, gh: fakeGh(routes, only), log: () => {} });
  assert.ok(!only.some((c) => c.includes("runs/11/jobs")));
  assert.equal(runResume(["--resume"], { env: { GITHUB_REPOSITORY: "o/r" }, gh: fakeGh({ ...routes, "labels=deploy:red": new Error("HTTP 502") }), log: () => {} }), 1);
  // runs are read per PR head (a paused draft older than the newest 100 PR runs is still found)
  assert.deepEqual(calls.filter((c) => c.includes("workflows/ci.yml/runs")), [
    `repos/o/r/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${sha("a")}&per_page=20`,
    `repos/o/r/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${sha("b")}&per_page=20`,
  ]);
  // a PR the freeze still holds needs no runs read
  const held = [];
  runResume(["--resume", "--dry-run"], { env: { GITHUB_REPOSITORY: "o/r" }, gh: fakeGh({ ...routes, "labels=deploy:red": [{ number: 1780 }] }, held), log: () => {} });
  assert.ok(!held.some((c) => c.includes("workflows/ci.yml/runs")), "drafts stay paused while the tip is red");
  // the head moved after the PR list was read: never re-run the stale-head run (it would cancel the live one)
  const moved = [], movedLines = [];
  assert.equal(runResume(["--resume"], { env: { GITHUB_REPOSITORY: "o/r" }, gh: fakeGh({ ...routes, "pulls/1": { head: { sha: sha("n") } } }, moved), log: (l) => movedLines.push(l) }), 0);
  assert.deepEqual(moved.filter((c) => c.includes("-X POST")), []);
  assert.equal(movedLines.filter((l) => l.includes("#1: head moved")).length, 1);
});

test("pr-board: a paused run reads `paused` with no failing jobs and WAIT, never FIX or READY", () => {
  const head = sha("a");
  const item = (jobs) => ({
    pr: { number: 9, title: "t", body: "", draft: true, labels: [], head: { sha: head, ref: "b" } },
    runs: [{ id: 5, path: ".github/workflows/ci.yml", head_sha: head, status: "completed", conclusion: "failure", run_attempt: 1, created_at: "2026-12-17T19:00:00Z" }],
    jobs, jobsRunId: 5, checkRuns: [], statuses: [], comments: [],
  });
  const paused = evaluate([item([freezeJob(true), { name: "CI (draft fast tier)", conclusion: "failure", steps: [] }])]).rows[0];
  assert.equal(paused.ci, "paused");
  assert.deepEqual(paused.failing, []);
  assert.equal(paused.suggest, "WAIT");
  
  const red = evaluate([item([freezeJob(false), { name: "CI (draft fast tier)", conclusion: "failure", steps: [] }])]).rows[0];
  assert.equal(red.ci, "failure");
  assert.equal(red.suggest, "FIX");
});

test("ci.yml wiring: the freeze job, every root job gated on it, the aggregator fails a paused run", () => {
  const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const jobs = yml.slice(yml.indexOf("\njobs:\n"));
  const blocks = Object.fromEntries([...jobs.matchAll(/\n {2}([a-z0-9-]+):\n([\s\S]*?)(?=\n {2}[a-z0-9-]+:\n|$)/g)].map((m) => [m[1], m[2]]));
  const gate = "needs.ci-freeze.outputs.verdict == 'run'";
  const ungated = [];
  for (const [id, body] of Object.entries(blocks)) {
    // baseline-trial is schedule/dispatch only, never a PR
    if (id === "ci-freeze" || id === "ci-verdict" || id === "baseline-trial") continue;
    const needs = body.match(/\n {4}needs: *(\[[^\]]*\]|[a-z-]+)/);
    const root = !needs || needs[1] === "[ci-freeze]";
    const ifLine = (body.match(/\n {4}if: [^\n]*/) || [""])[0];
    const always = (ifLine.indexOf("!cancelled()") >= 0 || ifLine.indexOf("always()") >= 0) && body.indexOf("needs.select.result == 'success'") < 0;
    // a root job needs ci-freeze and skips unless run; an always-running job must skip on a paused run too
    if ((root || always) && body.indexOf(gate) < 0) ungated.push(id);
  }
  assert.deepEqual(ungated, [], "every root or always-running job is gated on the freeze verdict");
  const v = blocks["ci-verdict"] || "";
  const at = (t) => v.indexOf(t);
  const resume = fs.readFileSync(path.join(ROOT, ".github/workflows/ci-resume.yml"), "utf8");
  assert.deepEqual({
    freezeJob: (blocks["ci-freeze"] || "").indexOf("name: ci-freeze\n") >= 0,
    markStep: (blocks["ci-freeze"] || "").indexOf(`name: "${PAUSED_STEP}"`) >= 0,
    verdictNeedsFreeze: at("\n      - ci-freeze\n") >= 0,
    pausedStepBeforeAggregate: at("- name: Not paused by ci-freeze") >= 0 && at("- name: Not paused by ci-freeze") < at("- name: Aggregate job results"),
    pausedStepReadsVerdict: at("VERDICT: ${{ needs.ci-freeze.outputs.verdict }}") > at("- name: Not paused by ci-freeze"),
    resumeDryRun: resume.indexOf("dry_run:") >= 0,
    resumeRuns: resume.indexOf("node tools/ci/ci-freeze.mjs --resume") >= 0,
  }, { freezeJob: true, markStep: true, verdictNeedsFreeze: true, pausedStepBeforeAggregate: true, pausedStepReadsVerdict: true, resumeDryRun: true, resumeRuns: true });
  const labels = JSON.parse(fs.readFileSync(path.join(ROOT, ".github/labels.json"), "utf8"));
  const l = labels.find((x) => x.name === SWITCH_LABEL);
  assert.ok(l && l.description.length <= 100, "labels.json carries the switch (GitHub caps a description at 100)");
});
