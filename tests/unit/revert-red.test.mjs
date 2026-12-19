// @doc revert-red (#7048, umbrella #8022 PR 4): a code-red pages.yml tip run plans a revert/<sha> PR that passes merge-gate's fixer route (1); merge-pause and every other stand-down give no act.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse as parseYAML } from "yaml";
import { decide, gather, publicationStanding, baseProof, specsOfJob, baseRunSha, earliestBaseRed, mergePaused, mergedPullOf, trainCars, revertBody, ownerComment, notifyRollback, commitMessage, revertBranch,
  FIXER_LABEL as TOOL_FIXER, TRAIN_MARK as TOOL_TRAIN_MARK, REVERT_MARK, REVERT_LABELS, PAUSE_LABEL, main, reader, READ_WAIT_CAP_MS } from "../../tools/ci/revert-red.mjs";
import { api, quotaWaiter } from "../../tools/ci/github-api.mjs";
import { baseVerdict, fixerProof, FIXER_LABEL } from "../../tools/ci/merge-gate.mjs";
import { TRAIN_MARK } from "../../tools/ci/merge-train.mjs";

const DEPLOY = "claude/f1-game-project-26h3ng";
const REPO = "o/r";
const RED = "a".repeat(40), PARENT = "b".repeat(40), SIDE = "c".repeat(40);
const run = (o = {}) => ({ id: 900, path: ".github/workflows/pages.yml", event: "push", head_branch: DEPLOY, head_repository: { full_name: REPO },
  head_sha: RED, status: "completed", conclusion: "failure", run_attempt: 1, created_at: "2026-12-07T10:00:00Z", updated_at: "2026-12-07T10:05:00Z", html_url: "https://github.com/o/r/actions/runs/900", ...o });
const JOBS = [{ name: "ci / tooling A", conclusion: "failure", steps: [] }, { name: "deploy", conclusion: "skipped", steps: [] }];
const PARENT_JOBS = [{ name: "ci / tooling A", conclusion: "success" }, { name: "deploy", conclusion: "success" }];
const pull = (o = {}) => ({ number: 4242, merged_at: "2026-12-07T09:55:00Z", merge_commit_sha: RED, base: { ref: DEPLOY }, head: { ref: "claude/some-fix" }, body: "", ...o });
const commit = { sha: RED, parents: [{ sha: PARENT }, { sha: SIDE }] };
const input = (o = {}) => ({ run: run(), jobs: JOBS, deployBranch: DEPLOY, repo: REPO, tipSha: RED, commit, pull: pull(), parentTip: { state: "green", runId: 899, evidence: "ok" }, parentJobs: PARENT_JOBS, paused: false, openReverts: [], ...o });

test("a fixture red run plans a revert PR whose head contains the red sha and passes baseVerdict route (1)", () => {
  const v = decide(input());
  assert.equal(v.act, "revert", v.reason);
  const p = v.plan;
  assert.equal(p.redSha, RED);
  assert.equal(p.branch, `revert/${RED.slice(0, 12)}`);
  assert.equal(p.mainline, 1, "a merge commit reverts against its first parent");
  assert.deepEqual(p.labels, [FIXER_LABEL, "land"]);
  // The revert head is one commit on top of RED: the compare RED...head reads "ahead", the proof merge-gate takes.
  const HEAD = "d".repeat(40);
  const proof = fixerProof({ redSha: p.redSha, head: HEAD, request: (path) => (path === `compare/${RED}...${HEAD}` ? { json: { status: "ahead" } } : { error: "unexpected " + path }) });
  assert.equal(proof.contains, true);
  const tip = { state: "code-red", sha: RED, runAt: run().created_at, evidence: `pages.yml run 900 on ${RED.slice(0, 8)} concluded failure` };
  const base = baseVerdict(tip, p.labels, [], "owner", proof);
  assert.equal(base.ok, true, base.evidence);
  assert.equal(base.evidence.endsWith("(the fixer)"), true, base.evidence);
  // Without the proof (a head that does not contain the red) the same labels wait.
  assert.equal(baseVerdict(tip, p.labels, [], "owner", { contains: false }).ok, false);
});

test("dispatch:merge-pause (the owner's own click) gives no act", () => {
  const issues = [{ number: 7, title: "Dispatch" }];
  const ev = (login, app = null) => ({ event: "labeled", label: { name: PAUSE_LABEL }, actor: { login }, performed_via_github_app: app });
  assert.equal(mergePaused(issues, [ev("owner")], "owner"), true);
  assert.equal(mergePaused(issues, [ev("owner", { slug: "claude" })], "owner"), false, "an app's pause is not his");
  assert.equal(mergePaused(issues, [ev("someone")], "owner"), false);
  assert.equal(mergePaused([{ number: 8, title: "Other" }], [ev("owner")], "owner"), false, "only the Dispatch issue");
  const v = decide(input({ paused: true }));
  assert.deepEqual([v.act, v.code], ["none", "paused"], v.reason);
  assert.equal(v.plan, undefined);
});

test("every other stand-down gives no act", () => {
  const cases = [
    [{ run: run({ conclusion: "success" }) }, "not-code-red"],
    [{ run: run({ path: ".github/workflows/ci.yml" }) }, "not-pages"],
    [{ run: run({ head_branch: "feature" }) }, "not-tip-run"],
    [{ run: run({ event: "pull_request" }) }, "not-tip-run"],
    [{ jobs: [{ name: "deploy", conclusion: "failure", steps: [{ name: "Pages publish failed (platform)", conclusion: "failure" }] }] }, "not-code-red"],
    [{ tipSha: PARENT }, "tip-moved"],
    [{ openReverts: [{ number: 5 }] }, "revert-open"],
    [{ pull: null }, "no-merge"],
    [{ pull: pull({ head: { ref: "revert/aaaaaaaaaaaa" } }) }, "revert-of-revert"],
    [{ parentTip: { state: "code-red", evidence: "parent red" } }, "red-on-red"],
    [{ commit: { parents: [] } }, "no-parents"],
  ];
  for (const [o, code] of cases) {
    const v = decide(input(o));
    assert.deepEqual([v.act, v.code], ["none", code], `${JSON.stringify(o)}: ${v.reason}`);
  }
});

test("a whole-train rollback records each car head and gives only that car's replay scope", () => {
  const cars = [{ pr: 11, head: SIDE }, { pr: 12, head: RED }];
  const body = `train\n<!-- merge-train ${JSON.stringify({ base: PARENT, cars })} -->`;
  const { act, plan } = decide(input({ pull: pull({ head: { ref: "train/20261207T1000-11-12" }, body }) }));
  assert.equal(act, "revert");
  assert.equal(plan.train, true);
  assert.deepEqual(plan.cars, cars);
  const revert = revertBody(plan);
  const mark = JSON.parse(REVERT_MARK.exec(revert)[1]);
  assert.deepEqual([mark.red, mark.pr, mark.cars, mark.run], [RED, 4242, cars, 900]);
  for (const { pr, head } of cars) {
    const lines = ownerComment(plan, 77, pr).split("\n");
    assert.equal(lines[0].split(". Pages")[0], "revert-red: this car of train #4242 has a proposed rollback");
    assert.equal(lines[2], "- revert PR: #77");
    assert.equal(lines[3], `- car #${pr} boarded at \`${head}\`.`);
    assert.equal(lines[4], "- to re-land: After the rollback merges, reconstruct only the intended car changes on the current deploy tip. Review any dependencies separately and open a fresh PR.");
    assert.equal(lines.at(-1), `<!-- revert-red-notice 77:${pr} -->`);
  }
  assert.equal(commitMessage(plan).split("\n")[0], "Revert the merge of #4242 (red tip aaaaaaaa)");
});

test("a completed solo rollback says it merged and allows the solo inverse and fix", () => {
  const { plan } = decide(input());
  const notice = ownerComment(plan, 77, plan.pr, { merged: true }).split("\n");
  assert.equal(notice[0].split(". Pages")[0], "revert-red: this PR was rolled back");
  assert.equal(notice[3], "- to re-land: After the rollback merges, open a fresh PR from the deploy tip with the inverse of the rollback and the fix.");
});

function rollbackFixture(overrides = {}) {
  return {
    number: 77, state: "open", merged_at: null, html_url: "https://github.com/o/r/pull/77",
    base: { ref: DEPLOY }, head: { ref: revertBranch(RED), repo: { full_name: REPO } },
    body: revertBody({ ...decide(input()).plan, train: true, cars: [{ pr: 11, head: SIDE }, { pr: 12, head: PARENT }] }),
    ...overrides,
  };
}

function notices({ firstFailure = null, committed = false, comments = new Map() } = {}) {
  const writes = [], logs = [];
  let waits = 0;
  return {
    comments, writes, logs, waits: () => waits,
    options: { deployBranch: DEPLOY, repo: REPO, wait: () => { waits++; }, log: (line) => logs.push(line), request: (route, opts) => {
      const pr = Number(route.split("/")[1]);
      const received = comments.get(pr) || [];
      if (!opts) {
        const page = Number(new URLSearchParams(route.split("?")[1]).get("page"));
        return { json: received.slice((page - 1) * 100, page * 100) };
      }
      assert.equal(opts.method, "POST");
      assert.deepEqual(opts.retries, [], "the transport must not blindly retry a comment POST");
      writes.push(pr);
      if (pr === firstFailure) {
        firstFailure = null;
        if (committed) comments.set(pr, [...received, opts.body]);
        return { error: "HTTP 503", status: 503 };
      }
      comments.set(pr, [...received, opts.body]);
      return { json: opts.body };
    } },
  };
}

test("a transient car or wrapper failure retries only that recipient", () => {
  for (const missing of [11, 4242]) {
    const mock = notices({ firstFailure: missing });
    const rollback = rollbackFixture();
    assert.deepEqual(notifyRollback(rollback, mock.options), []);
    assert.deepEqual(mock.writes, [4242, 11, 12, missing]);
    assert.equal(mock.waits(), 1);
    assert.deepEqual(notifyRollback(rollback, mock.options), []);
    assert.deepEqual(mock.writes, [4242, 11, 12, missing]);
    for (const pr of [4242, 11, 12]) assert.equal(mock.comments.get(pr).length, 1);
  }
});

test("a lost POST response is recovered by rereading the recipient marker", () => {
  const mock = notices({ firstFailure: 11, committed: true });
  assert.deepEqual(notifyRollback(rollbackFixture(), mock.options), []);
  assert.deepEqual(mock.writes, [4242, 11, 12]);
  assert.equal(mock.comments.get(11).length, 1);
});

test("legacy number-only rollback notices are recovered after merge and legacy receipts suppress duplicates", () => {
  const legacy = (number) => ({ body: `revert-red: this PR's merge was reverted.\n- revert PR: #${number}\nPosted by revert-red.yml (tools/ci/revert-red.mjs).` });
  const comments = new Map([[4242, [...Array.from({ length: 100 }, () => ({ body: "other comment" })), legacy(77)]], [12, [legacy(770)]]]);
  const mock = notices({ comments });
  const body = `<!-- revert-red ${JSON.stringify({ red: RED, pr: 4242, train: true, cars: [11, 12], run: 900 })} -->`;
  const rollback = rollbackFixture({ body, state: "closed", merged_at: "2026-12-07T10:15:00Z" });
  assert.deepEqual(notifyRollback(rollback, mock.options), []);
  assert.deepEqual(mock.writes, [11, 12], "read across the wrapper's later page and distinguish rollback #77 from #770");
  const lines = mock.comments.get(11)[0].body.split("\n");
  assert.equal(lines[0].split(". Pages")[0], "revert-red: this car of train #4242 was rolled back");
  assert.equal(lines[3], "- car #11's exact head was not recorded. Recover it from train #4242 before re-landing.");
  assert.deepEqual(notifyRollback({ ...rollback, merged_at: null }, mock.options), []);
  assert.deepEqual(mock.writes, [11, 12], "a closed unmerged rollback has no current notice");
});

test("an unreadable comment inventory refuses that recipient and leaves a partial-delivery warning", () => {
  const mock = notices();
  const request = mock.options.request;
  mock.options.request = (route, opts) => route === "issues/11/comments?per_page=100&page=1"
    ? { error: "HTTP 403", status: 403 }
    : request(route, opts);
  assert.deepEqual(notifyRollback(rollbackFixture(), mock.options), [11]);
  assert.deepEqual(mock.writes, [4242, 12]);
  assert.equal(mock.waits(), 0);
  assert.deepEqual(mock.logs, ["commented on #4242", "commented on #12", "::warning::revert-red: rollback #77 notice still missing for #11: HTTP 403"]);
});

test("pure helpers: merged PR lookup, train cars, branch name", () => {
  assert.equal(mergedPullOf(RED, [pull({ merged_at: null }), pull({ number: 2 })], DEPLOY).number, 2);
  assert.equal(mergedPullOf(RED, [pull({ base: { ref: "other" } })], DEPLOY), null);
  assert.deepEqual(trainCars("no manifest"), []);
  assert.deepEqual(trainCars("<!-- merge-train {bad json} -->"), []);
  assert.equal(revertBranch(RED.toUpperCase()), `revert/${RED.slice(0, 12)}`);
});

const completedOnTip = `actions/workflows/pages.yml/runs?branch=${encodeURIComponent(DEPLOY)}&head_sha=${RED}&status=completed&per_page=100`;
const attemptJobsPath = (r) => `actions/runs/${r.id}/attempts/${r.run_attempt}/jobs?per_page=100`;
const jobsResult = (jobs) => ({ jobs, total_count: jobs.length });
const runsResult = (workflow_runs) => ({ workflow_runs, total_count: workflow_runs.length });
const verifyJobs = (conclusion = "success", verifiedAt = "2026-12-07T10:09:00Z", byteCheck = conclusion) => jobsResult([
  { name: "deploy", status: "completed", conclusion },
  { name: "Live shell matches the published commit and build", status: "completed", conclusion, completed_at: verifiedAt,
    steps: [{ name: "Verify published runtime bytes and lazy assets", conclusion: byteCheck }] },
]);
const recovered = (o = {}) => run({ id: 901, conclusion: "success", updated_at: "2026-12-07T10:10:00Z", ...o });

function routes(extra = {}) {
  const values = {
    "actions/runs/900": run(), [attemptJobsPath(run())]: jobsResult(JOBS),
    [completedOnTip]: runsResult([run()]),
    [`branches/${encodeURIComponent(DEPLOY)}`]: { commit: { sha: RED } },
    [`issues?state=open&labels=${encodeURIComponent(PAUSE_LABEL)}&per_page=50`]: [],
    [`pulls?state=open&base=${encodeURIComponent(DEPLOY)}&per_page=100&page=1`]: [{ number: 3, head: { ref: "claude/x" } }],
    [`commits/${RED}`]: commit, [`commits/${RED}/pulls`]: [pull()], "pulls/4242": pull({ body: "full" }),
    [`actions/workflows/pages.yml/runs?head_sha=${PARENT}&status=completed&per_page=20`]: { workflow_runs: [run({ id: 899, head_sha: PARENT, conclusion: "success" })] },
    "actions/runs/899/jobs?filter=latest&per_page=100": { jobs: PARENT_JOBS },
    [`actions/workflows/ci.yml/runs?head_sha=${PARENT}&status=completed&per_page=20`]: { workflow_runs: [] },
    [`actions/workflows/base-run.yml/runs?head_sha=${PARENT}&status=completed&per_page=20`]: { workflow_runs: [] },
    ...extra,
  };
  return (p) => { assert(Object.hasOwn(values, p), `unexpected read ${p}`); return values[p]; };
}

const gatherFrom = (get, callback = run()) => gather({ runId: 900, deployBranch: DEPLOY, repo: REPO, owner: "o", callback, get });

test("gather reads a complete current failure attempt and preserves genuine code-red rollback", () => {
  const g = gatherFrom(routes());
  assert.equal(g.parentTip.state, "green");
  assert.equal(g.pull.body, "full");
  assert.deepEqual(g.openReverts, []);
  assert.equal(decide(g).act, "revert");
  assert.equal(decide(gatherFrom(routes({
    [`branches/${encodeURIComponent(DEPLOY)}`]: { commit: { sha: PARENT } },
  }))).code, "tip-moved");
});

// tools-ci-03 F1/F2: the open-PR list and the Dispatch issue's events are read page by page until a short page.
test("gather pages the open PRs and the Dispatch events: a revert PR or the owner's pause on page 2 still stands down", () => {
  const openPrs = (page) => `pulls?state=open&base=${encodeURIComponent(DEPLOY)}&per_page=100&page=${page}`;
  const fullPage = Array.from({ length: 100 }, (_, i) => ({ number: 100 + i, head: { ref: `claude/x${i}` } }));
  const reverts = gatherFrom(routes({ [openPrs(1)]: fullPage, [openPrs(2)]: [{ number: 77, head: { ref: "revert/aaaaaaaaaaaa" } }] }));
  assert.deepEqual(reverts.openReverts.map((p) => p.number), [77]);
  assert.deepEqual([decide(reverts).act, decide(reverts).code], ["none", "revert-open"]);
  const ev = (login) => ({ event: "labeled", label: { name: PAUSE_LABEL }, actor: { login }, performed_via_github_app: null });
  const unlabel = { event: "unlabeled", label: { name: PAUSE_LABEL }, actor: { login: "o" } };
  const paused = gatherFrom(routes({
    [`issues?state=open&labels=${encodeURIComponent(PAUSE_LABEL)}&per_page=50`]: [{ number: 7, title: "Dispatch" }],
    "issues/7/events?per_page=100&page=1": [ev("someone"), ...Array.from({ length: 99 }, () => unlabel)],
    "issues/7/events?per_page=100&page=2": [ev("o")],
  }));
  assert.equal(paused.paused, true, "the owner's newest pause is on page 2");
  assert.equal(decide(paused).code, "paused");
});

test("parent red on ci.yml base-run only, pages.yml green or absent -> red-on-red", () => {
  const baseRun = {
    id: 8991, path: ".github/workflows/base-run.yml", event: "workflow_dispatch", head_branch: DEPLOY,
    head_repository: { full_name: REPO }, head_sha: PARENT, status: "completed", conclusion: "failure",
    display_title: `base-run ${PARENT} train #12954`,
  };
  const baseJobs = { jobs: [{ name: "Failed specs on the train's base", conclusion: "failure", steps: [] }] };
  const g = gatherFrom(routes({
    [`actions/workflows/pages.yml/runs?head_sha=${PARENT}&status=completed&per_page=20`]: { workflow_runs: [run({ id: 899, head_sha: PARENT, conclusion: "success" })] },
    [`actions/workflows/base-run.yml/runs?head_sha=${PARENT}&status=completed&per_page=20`]: { workflow_runs: [baseRun] },
    "actions/runs/8991/jobs?filter=latest&per_page=100": baseJobs,
  }));
  assert.equal(g.parentTip.state, "code-red");
  assert.match(g.parentTip.evidence, /base-run\.yml run 8991/);
  const v = decide(g);
  assert.deepEqual([v.act, v.code], ["none", "red-on-red"], v.reason);
});

test("an older Pages failure callback stands down after a newer verified publication on the same SHA", () => {
  // A rerun of a different, earlier-created workflow can publish later. Use the completion, not run creation or ID order.
  const newer = recovered({ id: 898, run_attempt: 2, created_at: "2026-12-07T09:59:00Z" });
  const v = decide(gatherFrom(routes({
    [completedOnTip]: runsResult([run(), newer]),
    [attemptJobsPath(newer)]: verifyJobs(),
  })));
  assert.deepEqual([v.act, v.code], ["none", "publication-recovered"]);
});

test("a same-run retry invalidates a delayed callback without reading the wrong attempt's jobs", () => {
  for (const newer of [recovered({ id: 900, run_attempt: 2 }), run({ run_attempt: 2, status: "in_progress", conclusion: null })]) {
    const v = decide(gatherFrom((p) => {
      assert.equal(p, "actions/runs/900");
      return newer;
    }));
    assert.deepEqual([v.act, v.code], ["none", "attempt-superseded"]);
  }
});

test("an unrelated, earlier, pending or no-op success cannot supersede the current code red", () => {
  const noop = recovered();
  const retained = recovered({ id: 908, run_attempt: 2 });
  const rows = [run(), noop, retained, recovered({ id: 902, head_branch: "other" }), recovered({ id: 903, head_sha: SIDE }),
    recovered({ id: 904, head_repository: { full_name: "fork/r" } }), recovered({ id: 905, path: ".github/workflows/ci.yml" }),
    recovered({ id: 906, status: "in_progress" }), recovered({ id: 907, updated_at: "2026-12-07T10:04:00Z" })];
  const g = gatherFrom(routes({ [completedOnTip]: runsResult(rows), [attemptJobsPath(noop)]: verifyJobs("skipped"),
    [attemptJobsPath(retained)]: verifyJobs("success", "2026-12-07T10:01:00Z") }));
  assert.equal(decide(g).act, "revert");
});

test("unreadable, truncated, lagging or inconclusive same-SHA publication evidence stands down explicitly", () => {
  const newer = recovered();
  const timestampTie = recovered({ updated_at: run().updated_at });
  const histories = [
    { [completedOnTip]: null },
    { [completedOnTip]: { workflow_runs: [run()], total_count: 101 } },
    { [completedOnTip]: runsResult([]) },
    { [completedOnTip]: runsResult([run(), {}]) },
    { [completedOnTip]: runsResult([run(), newer]), [attemptJobsPath(newer)]: jobsResult([{ name: "deploy", conclusion: "success" }]) },
    { [completedOnTip]: runsResult([run(), newer]), [attemptJobsPath(newer)]: verifyJobs("success", undefined, "skipped") },
    { [completedOnTip]: runsResult([run(), timestampTie]), [attemptJobsPath(timestampTie)]: verifyJobs("success", run().updated_at) },
  ];
  for (const extra of histories) {
    const v = decide(gatherFrom(routes(extra)));
    assert.deepEqual([v.act, v.code], ["none", "publication-unreadable"], v.reason);
  }
});

test("the final freshness read can catch a newly visible recovery without recreating the rollback decision", () => {
  const g = gatherFrom(routes());
  assert.equal(decide(g).act, "revert");
  const newer = recovered();
  assert.equal(publicationStanding({ ...g, get: routes({
    [completedOnTip]: runsResult([run(), newer]), [attemptJobsPath(newer)]: verifyJobs(),
  }) }).code, "publication-recovered");
  const retry = recovered({ id: 900, run_attempt: 2 });
  assert.equal(publicationStanding({ ...g, get: routes({
    [completedOnTip]: runsResult([retry]),
  }) }).code, "attempt-superseded");
  assert.equal(publicationStanding({ ...g, get: routes({
    [`branches/${encodeURIComponent(DEPLOY)}`]: { commit: { sha: PARENT } },
  }) }).code, "tip-moved");
});

test("the inlined constants match their sources", () => {
  assert.equal(TOOL_FIXER, FIXER_LABEL);
  assert.equal(TOOL_TRAIN_MARK.source, TRAIN_MARK.source);
  assert.equal(REVERT_LABELS[0], FIXER_LABEL);
});

test("revert-red.yml: workflow_run on pages.yml (D-054), serialised, LAND_TOKEN only through open-bot-pr", () => {
  const src = fs.readFileSync(new URL("../../.github/workflows/revert-red.yml", import.meta.url), "utf8");
  const wf = parseYAML(src);
  assert.deepEqual(Object.keys(wf.on), ["workflow_run"]);
  assert.deepEqual(wf.on.workflow_run.workflows, ["Deploy to GitHub Pages"]);
  assert.equal(wf.concurrency["cancel-in-progress"], false);
  const steps = wf.jobs.revert.steps;
  const tokenSteps = steps.filter((s) => JSON.stringify(s).includes("LAND_TOKEN"));
  assert.deepEqual(tokenSteps.map((s) => s.uses), ["./.github/actions/open-bot-pr"]);
  const runs = steps.filter((s) => s.run && s.id !== "app_limit").map((s) => s.run); // app_limit: the app-token log (#9633, workflow-lint.test)
  assert.deepEqual(runs, ["node tools/ci/revert-red.mjs --apply", "node tools/ci/revert-red.mjs --notify"], "no run field is interpolated into a script");
});

// #10273 1: Revert-red runs 48216019059, 48216288460 and 48217028620 (2026-12-09) hit "API rate limit exceeded for
// installation" on their first read, printed a warning and concluded success.
const ENV = { GITHUB_REPOSITORY: REPO, RUN_ID: "900", DEPLOY_BRANCH: DEPLOY };
test("#10273 1: a 403 on the run read exits non-zero with an ::error::, never 0 with a warning", (t) => {
  const lines = [];
  t.mock.method(console, "log", (l) => lines.push(l));
  const get = (p) => { throw new Error(`${p}: HTTP 403 (API rate limit exceeded for installation ID 1.)`); };
  assert.equal(main(["--plan"], { env: ENV, get }), 1);
  assert.ok(lines.some((l) => l.startsWith("::error::revert-red: a read failed after the quota wait") && l.includes("HTTP 403")), lines.join("\n"));
  assert.ok(!lines.some((l) => String(l).startsWith("::warning::")));
  assert.equal(main(["--plan"], { env: { ...ENV, RUN_ID: "" }, get }), 1, "a missing RUN_ID is red too");
});

/** A fake curl for github-api's requestOnce: each call returns the next [status, json, remaining, reset]. */
const curl = (replies) => {
  const calls = [];
  const run = (_cmd, args) => {
    calls.push(args.at(-1));
    const [status, json, remaining = "", reset = ""] = replies[Math.min(calls.length - 1, replies.length - 1)];
    return { status: 0, stdout: `${JSON.stringify(json)}\n${status}   ${remaining} ${reset}`, stderr: "" };
  };
  return { run, calls };
};
test("#10273 1: the reader sleeps out a spent quota (x-ratelimit-reset) once and retries; a second 403 throws", () => {
  const sleeps = [];
  const waiter = () => quotaWaiter({ capMs: READ_WAIT_CAP_MS, now: () => 1_000_000, sleep: (ms) => sleeps.push(ms) });
  const limited = [403, { message: "API rate limit exceeded for installation ID 1." }, "0", String(1_000 + 60)];
  const ok = curl([limited, [200, run()]]);
  const get = reader({ request: api, quotaWait: waiter(), opts: { run: ok.run, token: "t" } });
  assert.deepEqual(get("actions/runs/900"), run());
  assert.deepEqual(sleeps, [61_000], "slept to the reset (+1 s), once");
  assert.equal(ok.calls.length, 2);
  const still = curl([limited]);
  const get2 = reader({ request: api, quotaWait: waiter(), opts: { run: still.run, token: "t" } });
  assert.throws(() => get2("actions/runs/900"), /actions\/runs\/900: HTTP 403 \(API rate limit exceeded/);
  assert.equal(still.calls.length, 2, "one retry, no more");
  const lines = [];
  const orig = console.log; console.log = (l) => lines.push(l);
  try { assert.equal(main(["--plan"], { env: ENV, get: get2 }), 1); } finally { console.log = orig; }
});

test("revert-red.yml: the reads and notices ride the app token (GITHUB_TOKEN when it does not mint); the push stays on the checkout's", () => {
  const wf = parseYAML(fs.readFileSync(new URL("../../.github/workflows/revert-red.yml", import.meta.url), "utf8"));
  const steps = wf.jobs.revert.steps;
  const byRun = (r) => steps.find((s) => s.run === r);
  for (const r of ["node tools/ci/revert-red.mjs --apply", "node tools/ci/revert-red.mjs --notify"]) {
    assert.equal(byRun(r).env.GH_TOKEN, "${{ steps.app.outputs.token || github.token }}", r);
  }
  assert.equal(steps.find((s) => s.id === "app").with["permission-actions"], "read", "the run and job reads need actions: read");
  assert.ok(wf.jobs.revert["timeout-minutes"] * 60_000 > READ_WAIT_CAP_MS + 5 * 60_000, "the quota wait fits the job");
});

// #13182 R4: run 49994152326 reverted train #12989 (#12993) for phone-shipped-defaults, already red on 7961aa77.
const SPEC = "tests/specs/phone-shipped-defaults.spec.js";
const SPEC_JOBS = [
  { name: `ci / Selected specs (change-aware gate) (overbudget-2, ${SPEC}, 2, ...`, conclusion: "failure" },
  { name: "ci / Selected specs (verdict)", conclusion: "failure" }, { name: "deploy", conclusion: "skipped" },
];
test("R4: a revert needs the red shown absent on the base, spec by spec and job by name", () => {
  assert.deepEqual(specsOfJob(SPEC_JOBS[0].name), [SPEC]);
  const green = { state: "green", runId: 899 };
  const passedSpec = [{ name: `ci / Selected specs (change-aware gate) (overbudget-1, ${SPEC})`, conclusion: "success" }, { name: "ci / Selected specs (verdict)", conclusion: "success" }];
  assert.equal(baseProof(SPEC_JOBS, green, passedSpec, PARENT).ok, true);
  // The parent ran other specs only: the failed one never passed there.
  const other = [{ name: "ci / Selected specs (change-aware gate) (overbudget-1, tests/specs/active-aero.spec.js)", conclusion: "success" }, { name: "ci / Selected specs (verdict)", conclusion: "success" }];
  const v = baseProof(SPEC_JOBS, green, other, PARENT);
  assert.equal(v.ok, false); assert.match(v.why, /phone-shipped-defaults\.spec\.js never passed/);
  assert.match(baseProof(SPEC_JOBS, null, [], PARENT).why, /no completed pages\.yml tip run/);
  assert.equal(baseProof(JOBS, green, [{ name: "ci / tooling A", conclusion: "failure" }], PARENT).ok, false, "a non-spec job needs its exact name green");
  for (const o of [{ parentTip: null, parentJobs: [] }, { jobs: SPEC_JOBS, parentJobs: other }]) {
    assert.deepEqual([decide(input(o)).act, decide(input(o)).code], ["none", "base-unproven"]);
  }
  const named = decide(input({ parentTip: null, parentJobs: [], baseRed: { sha: SIDE, runId: 49984632597 } }));
  assert.match(named.reason, /base-run 49984632597 was already red on the ancestor cccccccc/);
});

test("R4 replay of run 49994152326: no parent tip run, so no revert, and the earlier red base-run is named", () => {
  const OLD = "7".repeat(40), PROBE = "8".repeat(40);
  const baseRuns = { workflow_runs: [
    { id: 3, display_title: `base-run ${PROBE} train #12990 car #12672`, created_at: "2026-12-07T09:00:00Z" },
    { id: 2, display_title: `base-run ${OLD} train #12954`, created_at: "2026-12-07T08:00:00Z" },
    { id: 1, display_title: `base-run ${"9".repeat(40)} train #1`, created_at: "2026-12-01T08:00:00Z" },
  ] };
  assert.equal(baseRunSha(baseRuns.workflow_runs[0].display_title), null, "a car probe is not a base verdict");
  const get = routes({
    [attemptJobsPath(run())]: jobsResult(SPEC_JOBS),
    [`actions/workflows/pages.yml/runs?head_sha=${PARENT}&status=completed&per_page=20`]: { workflow_runs: [] },
    "actions/workflows/base-run.yml/runs?status=failure&per_page=30": baseRuns,
    [`compare/${OLD}...${RED}`]: { status: "ahead" },
  });
  const v = decide(gatherFrom(get));
  assert.deepEqual([v.act, v.code], ["none", "base-unproven"], v.reason);
  assert.match(revertBody(decide(input()).plan), /- base: every failed job passed on the first parent bbbbbbbb's pages\.yml run 899/);
  assert.match(v.reason, /7777777/);
  assert.equal(earliestBaseRed({ red: RED, since: run().created_at, get: () => { throw new Error("403"); } }), null, "a failed read names nothing");
});
