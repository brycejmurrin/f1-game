// @doc tip-alarm (retro 2026-11-25 item 3): a red deploy-branch pages.yml / scheduled ci.yml run posts ONE tip-red bulletin (+ deploy:red for pages.yml); the next green posts tip-green.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import cp from "node:child_process";
import { parse as parseYAML } from "yaml";
import { decide as decideFor, timedOutClean, failingTests, openBulletins, redBody, greenBody, bulletinAuthors, BULLETIN_BOT, WATCHED,
  hasByteProof, PAGES_LIVE_JOB, PAGES_BYTES_STEP } from "../../tools/ci/tip-alarm.mjs";

const DEPLOY = "claude/f1-game-project-26h3ng";
const REPO = "o/r";
/** decide() for this fixture repository. */
const decide = (q) => decideFor({ repo: REPO, ...q });
const SHA = "dc8ebfdc17596d7c2d7fa24fba6fd0a919ae3ce6";
const run = (o = {}) => ({ id: 45521203604, path: ".github/workflows/ci.yml", event: "schedule", head_branch: DEPLOY, head_repository: { full_name: REPO }, head_sha: SHA,
  conclusion: "failure", html_url: "https://github.com/o/r/actions/runs/45521203604", ...o });
const pages = (o = {}) => run({ path: ".github/workflows/pages.yml", event: "push", ...o });
/** A pages.yml attempt's live job; `bytes` is the byte step's conclusion (run 48238213314 is the success shape). */
const liveJob = (conclusion = "success", bytes = "success") => ({ name: PAGES_LIVE_JOB, conclusion,
  steps: [{ name: "Poll the live build and commit", conclusion: "success" }, { name: PAGES_BYTES_STEP, conclusion: bytes }] });
const PROOF = [{ name: "Anything new, and was this exact tree already gated?", conclusion: "success" }, liveJob()];
const comment = (id, body, at = `2026-11-25T01:0${id % 10}:00Z`, login = BULLETIN_BOT) => ({ id, body, created_at: at, html_url: `u#${id}`, user: { login } });

test("the 2026-11-25 01:00Z red: the scheduled CI run posts a tip-red bulletin (no label: ci.yml)", () => {
  const v = decide({ run: run(), deployBranch: DEPLOY, comments: [comment(1, "some Board chatter")] });
  assert.equal(v.action, "red", v.reason);
  assert.equal(v.label, null, "deploy:red follows pages.yml only");
  assert.equal(v.reason, "ci.yml run 45521203604 on dc8ebfdc concluded failure");
});

test("a red pages.yml run posts and labels; a second red under an open bulletin posts nothing but keeps the label", () => {
  const v = decide({ run: pages({ id: 10 }), deployBranch: DEPLOY });
  assert.deepEqual([v.action, v.label], ["red", "add"]);
  const open = [comment(5, "tip-red: pages.yml run 10 on dc8ebfdc failure\n\n- sha: x")];
  const again = decide({ run: pages({ id: 11 }), deployBranch: DEPLOY, comments: open, labels: [] });
  assert.deepEqual([again.action, again.label], ["none", "add"], again.reason);
  assert.equal(again.reason, "pages.yml already has an open tip-red bulletin (run 10, comment 5); not duplicating");
  assert.equal(decide({ run: pages({ id: 11 }), deployBranch: DEPLOY, comments: open, labels: ["deploy:red"] }).label, null);
  // An orchestrator's hand-posted bulletin counts the same.
  assert.equal(decide({ run: pages({ id: 12 }), deployBranch: DEPLOY, comments: [comment(6, "  tip-red: pages.yml run 9 on abc by hand", undefined, "o")] }).action, "none");
});

test("green closes only its own workflow's open red, only from a newer run, and clears the label when no pages red is left", () => {
  const red = comment(5, "tip-red: pages.yml run 10 on dc8ebfdc failure");
  const g = decide({ run: pages({ id: 20, conclusion: "success" }), deployBranch: DEPLOY, comments: [red], labels: ["deploy:red"], jobs: PROOF });
  assert.deepEqual([g.action, g.label], ["green", "remove"], g.reason);
  assert.equal(decide({ run: pages({ id: 9, conclusion: "success" }), deployBranch: DEPLOY, comments: [red] }).action, "none", "a late green of an older run never closes a newer red");
  assert.equal(decide({ run: pages({ id: 20, conclusion: "success" }), deployBranch: DEPLOY, comments: [red, comment(7, "tip-green: pages.yml run 15 on x passed")] }).action, "none", "already green");
  assert.equal(decide({ run: pages({ id: 20, conclusion: "success" }), deployBranch: DEPLOY, comments: [] }).action, "none", "green with no open red says nothing");
  const ciRed = comment(6, "tip-red: ci.yml run 8 on x failure");
  assert.equal(decide({ run: run({ id: 20, conclusion: "success" }), deployBranch: DEPLOY, comments: [red] }).action, "none", "a green CI run never closes a Pages red");
  const ciGreen = decide({ run: run({ id: 20, conclusion: "success" }), deployBranch: DEPLOY, comments: [red, ciRed], labels: ["deploy:red"] });
  assert.deepEqual([ciGreen.action, ciGreen.label], ["green", null], "CI green: its bulletin closes, the Pages label stays");
});

test("#9710 D1: tip-alarm: a no-op does not close a Pages live verification red; exact byte proof does", () => {
  const red = comment(5, "tip-red: pages.yml run 10 on dc8ebfdc failure");
  const green = (jobs) => decide({ run: pages({ id: 48044805297, event: "schedule", conclusion: "success" }), deployBranch: DEPLOY,
    comments: [red], labels: ["deploy:red"], jobs });
  // Schedule 48044805297: "Nothing new", every CI, deploy, stage and live job skipped.
  const noop = [{ name: "Anything new, and was this exact tree already gated?", conclusion: "success" },
    { name: "Stage and stamp the site", conclusion: "skipped", steps: [] }, { name: PAGES_LIVE_JOB, conclusion: "skipped", steps: [] }];
  for (const [jobs, why] of [[noop, "a no-op tick"], [[liveJob("success", "skipped")], "a superseded live check (byte step skipped)"],
    [[liveJob("failure", "failure")], "a failed byte check"], [[], "no jobs read"], [undefined, "jobs unreadable"]]) {
    const v = green(jobs);
    assert.deepEqual([v.action, v.label, v.reason], ["none", null,
      "pages.yml run 48044805297 is green but verified no live bytes (no-op, superseded or byte check skipped): the red of run 10 stands"], why);
  }
  const ok = green(PROOF);
  assert.deepEqual([ok.action, ok.label], ["green", "remove"], ok.reason);
  assert.equal(hasByteProof(PROOF), true);
  assert.equal(hasByteProof([{ ...liveJob(), name: "another job" }]), false, "the step must sit in the live job");
  // The inlined names are pages.yml's (the alarm job checks out this file alone).
  const liveYml = parseYAML(fs.readFileSync(".github/workflows/pages.yml", "utf8")).jobs["verify-live"];
  assert.equal(liveYml.name, PAGES_LIVE_JOB);
  assert.equal(liveYml.steps.filter((st) => st.name === PAGES_BYTES_STEP).length, 1);
  // Byte proof is a Pages rule only: a scheduled CI green still closes its own red.
  const ciRed = comment(6, "tip-red: ci.yml run 8 on x failure");
  assert.equal(decide({ run: run({ id: 20, conclusion: "success" }), deployBranch: DEPLOY, comments: [ciRed] }).action, "green");
});

test("only the tip's verdicts speak: other branches, dispatched CI, cancels and unknown workflows are silent", () => {
  const silent = (q, why) => assert.equal(decide({ deployBranch: DEPLOY, ...q }).action, "none", why);
  silent({ run: pages({ head_branch: "claude/x" }) }, "a PR branch");
  silent({ run: run({ event: "workflow_dispatch" }) }, "a dispatched ci.yml run is a group opt-in");
  silent({ run: run({ event: "pull_request" }) }, "a PR run");
  for (const c of ["cancelled", "skipped", "neutral", null]) silent({ run: pages({ conclusion: c }) }, `${c} is not a verdict`);
  silent({ run: run({ path: ".github/workflows/dispatch.yml" }) }, "not watched");
  silent({ run: null }, "no run");
  assert.equal(decide({ run: pages({ conclusion: "timed_out" }), deployBranch: DEPLOY }).action, "red", "a timeout is a red");
});

test("openBulletins: newest per workflow wins, chatter is ignored", () => {
  const b = openBulletins([comment(2, "tip-green: pages.yml run 30 on x passed", "2026-11-25T03:00:00Z"),
    comment(1, "tip-red: pages.yml run 20 on x failure", "2026-11-25T02:00:00Z"), comment(3, "board: tip-red: pages.yml run 99")]);
  assert.deepEqual(Object.keys(b), ["pages.yml"]);
  assert.equal(b["pages.yml"].kind, "tip-green");
});

// The failing job's log, as GitHub serves it (timestamps, ANSI), excerpted from run 45521203604 job 138893491210.
const LOG = [
  "2026-11-25T00:59:37.6490535Z [00:59:37] > start   w0 tests/specs/perf-idle-pipeline-churn.spec.js › specs/perf-idle-pipeline-churn.spec.js › TLX WebGPU: steady driving builds no render pipelines after warm-up",
  "2026-11-25T01:00:17.4408757Z [01:00:17] x FAIL   1/1 tests/specs/perf-idle-pipeline-churn.spec.js › specs/perf-idle-pipeline-churn.spec.js › TLX WebGPU: steady driving builds no render pipelines after warm-up (36.0s)",
  "2026-11-25T01:00:17.4409939Z            Error: idle windows that created bind groups or non-first-draw buffers after warm-up",
  "2026-11-25T01:00:17.4410754Z            \u001b[2mexpect(\u001b[22m\u001b[31mreceived\u001b[39m",
  "2026-11-25T01:00:17.4513017Z [01:00:17] = run failed  (1/1 done, 1 failed, 0 skipped)",
].join("\n");

test("failingTests reads the test and its assertion from the run-playwright log, and the node reporters", () => {
  assert.deepEqual(failingTests(LOG), [{ test: "tests/specs/perf-idle-pipeline-churn.spec.js › specs/perf-idle-pipeline-churn.spec.js › TLX WebGPU: steady driving builds no render pipelines after warm-up",
    error: "Error: idle windows that created bind groups or non-first-draw buffers after warm-up" }]);
  assert.deepEqual(failingTests("not ok 3 - pages train rearms\n  ---\n  error: 'expected true'"), [{ test: "pages train rearms", error: "error: 'expected true'" }]);
  assert.deepEqual(failingTests("✖ decide refuses (1.2ms)\n  AssertionError [ERR_ASSERTION]: x"), [{ test: "decide refuses", error: "AssertionError [ERR_ASSERTION]: x" }]);
  assert.deepEqual(failingTests("  1) [chromium] › tests/specs/active-aero.spec.js:3:1 › boots ───\n    Error: timeout"), [{ test: "[chromium] › tests/specs/active-aero.spec.js:3:1 › boots", error: "Error: timeout" }]);
  assert.deepEqual(failingTests("all good\nok 1 - fine"), []);
  assert.equal(failingTests(Array.from({ length: 9 }, (_, i) => `not ok ${i} - t${i}`).join("\n")).length, 3, "capped");
});

test("the bulletins carry sha, job, step, test and run link, and parse back as bulletins", () => {
  const body = redBody({ run: run(), workflow: "ci.yml", jobs: [{ name: "Selected specs", step: "Run the selection", tests: [{ test: "T", error: "Error: E" }] }] });
  assert.deepEqual(body.split("\n"), ["tip-red: ci.yml run 45521203604 on dc8ebfdc failure", "", `- sha: \`${SHA}\``,
    '- job: Selected specs (step "Run the selection")', "  - test: `T` — Error: E", "- run: https://github.com/o/r/actions/runs/45521203604", "",
    "Posted by tip-alarm.yml (tools/ci/tip-alarm.mjs). Fix through a PR labelled `deploy:red` (skill steward §Red 3); the next green ci.yml run on the deploy branch posts `tip-green:`."]);
  assert.equal(openBulletins([comment(1, body)])["ci.yml"].runId, 45521203604);
  assert.deepEqual(redBody({ run: run(), workflow: "ci.yml", jobs: [{ name: "j", step: "", tests: [] }] }).split("\n").slice(3, 5),
    ["- job: j", "  - test: (none found in the log tail; read the job log)"]);
  const green = greenBody({ run: run({ id: 45521999999, conclusion: "success" }), workflow: "ci.yml", redRunId: 45521203604 });
  assert.equal(openBulletins([comment(1, body, "2026-11-25T01:00:00Z"), comment(2, green, "2026-11-25T02:00:00Z")])["ci.yml"].kind, "tip-green");
});

test("tip-alarm.yml: workflow_run on CI + Pages + Tip sweep, the deploy branch only, least privilege, one tool, never red", () => {
  const wf = parseYAML(fs.readFileSync(new URL("../../.github/workflows/tip-alarm.yml", import.meta.url), "utf8"));
  assert.deepEqual(wf.on.workflow_run.workflows, ["CI", "Deploy to GitHub Pages", "Tip sweep"]);
  assert.deepEqual(wf.on.workflow_run.branches, [DEPLOY]);
  assert.deepEqual(wf.permissions, {});
  assert.equal(wf.concurrency["cancel-in-progress"], false);
  const job = wf.jobs.alarm;
  assert.equal(job.if.replace(/\s+/g, " ").trim(), [`github.event.workflow_run.head_branch == '${DEPLOY}'`,
    "&& github.event.workflow_run.head_repository.full_name == github.repository", // this repository's branch only
    "&& ((github.event.workflow_run.name == 'Deploy to GitHub Pages'", // pages.yml's own triggers only
    `&& contains(fromJSON('["push","schedule","workflow_dispatch"]'), github.event.workflow_run.event))`,
    "|| github.event.workflow_run.event == 'schedule'",
    "|| (github.event.workflow_run.name == 'Tip sweep' && github.event.workflow_run.event == 'workflow_dispatch'))"].join(" "));
  assert.deepEqual(job.permissions, { contents: "read", issues: "write", actions: "read" });
  assert.deepEqual(job.steps.map((s) => s.run || s.uses.split("@")[0]), ["actions/checkout", "node tools/ci/tip-alarm.mjs --apply"]);
  assert.deepEqual(job.steps[0].with["sparse-checkout"].trim().split("\n"), ["tools/ci/tip-alarm.mjs", "tools/ci/lib/tip-sweep-jobs.mjs"]);
  assert.equal(job.steps[0].with.ref, DEPLOY);
  assert.equal(job.steps[1].env.BOARD_ISSUE, "1780");
  const dead = cp.spawnSync(process.execPath, ["tools/ci/tip-alarm.mjs", "--apply"], { encoding: "utf8", cwd: new URL("../../", import.meta.url),
    env: { PATH: "/nonexistent", GITHUB_REPOSITORY: "o/r", RUN_ID: "1", DEPLOY_BRANCH: DEPLOY, BOARD_ISSUE: "1780" } });
  assert.equal(dead.status, 0, "no gh at all: a warning, never a red job");
  assert.equal(dead.stdout.slice(0, 37), "::warning::tip-alarm: lookup failed (", "and it says so");
});

test("only this repository's runs from their own triggers, and only bulletins from the posting authors, count", () => {
  assert.deepEqual(WATCHED["pages.yml"].events, ["push", "schedule", "workflow_dispatch"]);
  assert.deepEqual(bulletinAuthors("o/r"), [BULLETIN_BOT, "o"]);
  const silent = (q, why) => assert.equal(decide({ deployBranch: DEPLOY, ...q }).action, "none", why);
  silent({ run: pages({ event: "pull_request" }) }, "a pages.yml run from any other event");
  silent({ run: pages({ head_repository: { full_name: "someone/r" } }) }, "a run of another repository's branch");
  silent({ run: pages({ head_repository: null }) }, "a run with no head repository");
  assert.equal(decideFor({ run: pages(), deployBranch: DEPLOY }).action, "none", "no repo given: nothing judged");
  for (const event of ["push", "schedule", "workflow_dispatch"]) assert.equal(decide({ run: pages({ event }), deployBranch: DEPLOY }).action, "red", event);
  const someone = comment(5, "tip-red: pages.yml run 10 on x failure", undefined, "someone");
  assert.deepEqual(openBulletins([someone], bulletinAuthors(REPO)), {}, "another author's line is chatter");
  assert.deepEqual(openBulletins([comment(5, "tip-red: pages.yml run 10 on x failure", undefined, "o")]), {}, "the default reads the bot alone");
  assert.equal(decide({ run: pages({ id: 11 }), deployBranch: DEPLOY, comments: [someone] }).action, "red", "so it never suppresses a red");
  const fakeRed = comment(6, "tip-red: pages.yml run 10 on x failure", undefined, "someone");
  assert.equal(decide({ run: pages({ id: 20, conclusion: "success" }), deployBranch: DEPLOY, comments: [fakeRed], labels: ["deploy:red"] }).action, "none", "nor opens one a green would close");
  const botGreen = comment(7, "tip-green: pages.yml run 15 on x passed", "2026-11-25T02:00:00Z", "someone");
  const red = comment(5, "tip-red: pages.yml run 10 on x failure", "2026-11-25T01:00:00Z");
  assert.equal(decide({ run: pages({ id: 20, conclusion: "success" }), deployBranch: DEPLOY, comments: [red, botGreen], jobs: PROOF }).action, "green", "nor closes the open red");
});

test("tip-sweep.yml (#7907): the verdict is the `sweep <group>` jobs, never the run's own conclusion", () => {
  const sweep = (o = {}) => run({ path: ".github/workflows/tip-sweep.yml", event: "schedule", conclusion: "success", ...o });
  const job = (name, conclusion) => ({ name, conclusion });
  const none = decide({ run: sweep(), deployBranch: DEPLOY, jobs: [job("Plan the tip sweep", "success")] });
  assert.deepEqual([none.action, none.reason], ["none", "tip-sweep.yml run 45521203604 swept no group: not a verdict"]);
  assert.equal(decide({ run: sweep({ conclusion: "failure" }), deployBranch: DEPLOY, jobs: [job("Plan the tip sweep", "failure")] }).action, "none",
    "a failed plan job is the sweep's own fault, not a tip red");
  const red = decide({ run: sweep({ conclusion: "failure" }), deployBranch: DEPLOY, jobs: [job("sweep ui", "success"), job("sweep perf-frametime", "failure")] });
  assert.deepEqual([red.action, red.label, red.workflow], ["red", null, "tip-sweep.yml"], red.reason);
  const open = [comment(5, "tip-red: tip-sweep.yml run 10 on dc8ebfdc failure")];
  const green = decide({ run: sweep({ id: 20 }), deployBranch: DEPLOY, comments: open, jobs: [job("sweep perf-frametime", "success")] });
  assert.equal(green.action, "green", green.reason);
  assert.equal(decide({ run: sweep({ id: 21 }), deployBranch: DEPLOY, comments: open, jobs: [job("sweep a", "success"), job("sweep b", "cancelled")] }).action, "none",
    "a sweep with a cancelled group is not a green");
  assert.equal(decide({ run: sweep({ event: "push" }), deployBranch: DEPLOY, jobs: [job("sweep a", "failure")] }).action, "none", "schedule / dispatch only");
});

test("a tip-sweep needs every successful shard before closing a red bulletin", () => {
  const sweep = run({ id: 20, path: ".github/workflows/tip-sweep.yml", conclusion: "success" });
  const comments = [comment(5, "tip-red: tip-sweep.yml run 10 on dc8ebfdc failure")];
  const shard = (n, conclusion = "success") => ({ name: `sweep circuits ${n}/4`, conclusion });
  const full = [shard(1), shard(2), shard(3), shard(4)];
  const verdict = (jobs) => decide({ run: sweep, deployBranch: DEPLOY, comments, jobs }).action;
  assert.equal(verdict([shard(1)]), "none");
  assert.equal(verdict([shard(1), shard(1), shard(3), shard(4)]), "none");
  assert.equal(verdict([...full.slice(0, 3), shard(4, "cancelled")]), "none");
  assert.equal(verdict(full), "green");
  assert.equal(verdict([shard(1, "failure")]), "none", "the prior red stays open");
  const failure = decide({ run: sweep, deployBranch: DEPLOY, jobs: [shard(1, "failure")] });
  assert.equal(failure.action, "red", "incomplete coverage does not silence an observed failure");
});

test("#9366: a sweep job that timed out with 0 failed is INCONCLUSIVE, never RED; a real failure beside it still reds", () => {
  // Job 147188342729 (sweep circuits): GitHub concluded `failure`, the log closed on a clean timeout.
  const LOG = ["[04:24:42] = UNFINISHED 1 (killed mid-test):", "[04:24:42] = run timedout  (121/225 done, 0 failed, 0 skipped)"].join("\n");
  assert.equal(timedOutClean(LOG), true);
  assert.equal(timedOutClean("[04:24:42] = run timedout  (121/225 done, 2 failed, 0 skipped)"), false, "a timeout with failures is a red");
  assert.equal(timedOutClean("[x] x FAIL 3/9 a.spec.js › t\n= run timedout  (9/9 done, 0 failed, 0 skipped)"), false, "a FAIL row anywhere is a red");
  assert.equal(timedOutClean("= run failed (3/9 done, 1 failed)"), false);
  const sweep = (o = {}) => run({ path: ".github/workflows/tip-sweep.yml", event: "schedule", conclusion: "failure", ...o });
  const job = (name, conclusion, o = {}) => ({ name, conclusion, ...o });
  const v = decide({ run: sweep(), deployBranch: DEPLOY, jobs: [job("sweep hooks", "success"), job("sweep circuits", "failure", { timedOutClean: timedOutClean(LOG) })] });
  assert.equal(v.action, "inconclusive", v.reason);
  assert.equal(v.label, null);
  assert.equal(v.reason, `INCONCLUSIVE: tip-sweep.yml run 45521203604 on ${SHA.slice(0, 8)}: sweep circuits timed out with 0 failed (not a tip verdict)`);
  const open = [comment(5, "tip-red: tip-sweep.yml run 10 on dc8ebfdc failure")];
  assert.equal(decide({ run: sweep({ id: 20 }), deployBranch: DEPLOY, comments: open, jobs: [job("sweep circuits", "failure", { timedOutClean: true })] }).action, "inconclusive",
    "a clean timeout never closes an open red either");
  const mixed = decide({ run: sweep(), deployBranch: DEPLOY, jobs: [job("sweep circuits", "failure", { timedOutClean: true }), job("sweep hooks", "failure")] });
  assert.equal(mixed.action, "red", mixed.reason);
  assert.equal(decide({ run: sweep(), deployBranch: DEPLOY, jobs: [job("sweep circuits", "failure")] }).action, "red", "an unread log is judged red");
});
