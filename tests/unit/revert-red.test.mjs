// @doc revert-red (#7048, umbrella #8022 PR 4): a code-red pages.yml tip run plans a revert/<sha> PR that passes merge-gate's fixer route (1); merge-pause and every other stand-down give no act.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse as parseYAML } from "yaml";
import { decide, gather, mergePaused, mergedPullOf, trainCars, revertBody, ownerComment, commitMessage, revertBranch,
  FIXER_LABEL as TOOL_FIXER, TRAIN_MARK as TOOL_TRAIN_MARK, REVERT_MARK, REVERT_LABELS, PAUSE_LABEL } from "../../tools/ci/revert-red.mjs";
import { baseVerdict, fixerProof, FIXER_LABEL } from "../../tools/ci/merge-gate.mjs";
import { TRAIN_MARK } from "../../tools/ci/merge-train.mjs";

const DEPLOY = "claude/f1-game-project-26h3ng";
const REPO = "o/r";
const RED = "a".repeat(40), PARENT = "b".repeat(40), SIDE = "c".repeat(40);
const run = (o = {}) => ({ id: 900, path: ".github/workflows/pages.yml", event: "push", head_branch: DEPLOY, head_repository: { full_name: REPO },
  head_sha: RED, conclusion: "failure", created_at: "2026-12-07T10:00:00Z", html_url: "https://github.com/o/r/actions/runs/900", ...o });
const JOBS = [{ name: "ci / tooling A", conclusion: "failure", steps: [] }, { name: "deploy", conclusion: "skipped", steps: [] }];
const pull = (o = {}) => ({ number: 4242, merged_at: "2026-12-07T09:55:00Z", merge_commit_sha: RED, base: { ref: DEPLOY }, head: { ref: "claude/some-fix" }, body: "", ...o });
const commit = { sha: RED, parents: [{ sha: PARENT }, { sha: SIDE }] };
const input = (o = {}) => ({ run: run(), jobs: JOBS, deployBranch: DEPLOY, repo: REPO, tipSha: RED, commit, pull: pull(), parentTip: { state: "green", evidence: "ok" }, paused: false, openReverts: [], ...o });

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

test("a merged train is reverted whole and names its cars", () => {
  const body = `train\n<!-- merge-train ${JSON.stringify({ base: PARENT, cars: [{ pr: 11, head: SIDE }, { pr: 12, head: SIDE }] })} -->`;
  const v = decide(input({ pull: pull({ head: { ref: "train/20261207T1000-11-12" }, body }) }));
  assert.equal(v.act, "revert", v.reason);
  assert.equal(v.plan.train, true);
  assert.deepEqual(v.plan.cars, [11, 12]);
  const b = revertBody(v.plan);
  const mark = JSON.parse(REVERT_MARK.exec(b)[1]);
  assert.deepEqual([mark.red, mark.pr, mark.cars, mark.run], [RED, 4242, [11, 12], 900]);
  const [car, own] = [ownerComment(v.plan, 77, 11).split("\n"), ownerComment(v.plan, 77, 4242).split("\n")];
  assert.equal(car[0].split(". pages")[0], "revert-red: this PR's merge was reverted (a car of train #4242, reverted whole)");
  assert.equal(car[2], "- revert PR: #77");
  assert.equal(own[0].split(". pages")[0], "revert-red: this PR's merge was reverted");
  assert.equal(commitMessage(v.plan).split("\n")[0], "Revert the merge of #4242 (red tip aaaaaaaa)");
});

test("pure helpers: merged PR lookup, train cars, branch name", () => {
  assert.equal(mergedPullOf(RED, [pull({ merged_at: null }), pull({ number: 2 })], DEPLOY).number, 2);
  assert.equal(mergedPullOf(RED, [pull({ base: { ref: "other" } })], DEPLOY), null);
  assert.deepEqual(trainCars("no manifest"), []);
  assert.deepEqual(trainCars("<!-- merge-train {bad json} -->"), []);
  assert.equal(revertBranch(RED.toUpperCase()), `revert/${RED.slice(0, 12)}`);
});

test("gather reads the inputs decide needs over REST (fake client)", () => {
  const P = { "actions/runs/900": run(), "actions/runs/900/jobs?filter=latest&per_page=100": { jobs: JOBS },
    [`branches/${encodeURIComponent(DEPLOY)}`]: { commit: { sha: RED } },
    [`issues?state=open&labels=${encodeURIComponent(PAUSE_LABEL)}&per_page=50`]: [],
    [`pulls?state=open&base=${encodeURIComponent(DEPLOY)}&per_page=100`]: [{ number: 3, head: { ref: "claude/x" } }],
    [`commits/${RED}`]: commit, [`commits/${RED}/pulls`]: [pull()], "pulls/4242": pull({ body: "full" }),
    [`actions/workflows/pages.yml/runs?head_sha=${PARENT}&status=completed&per_page=20`]: { workflow_runs: [run({ id: 899, head_sha: PARENT, conclusion: "success" })] } };
  const get = (p) => { if (!(p in P)) throw new Error(`unexpected read ${p}`); return P[p]; };
  const g = gather({ runId: 900, deployBranch: DEPLOY, repo: REPO, owner: "o", get });
  assert.equal(g.parentTip.state, "green");
  assert.equal(g.pull.body, "full");
  assert.deepEqual(g.openReverts, []);
  assert.equal(decide(g).act, "revert");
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
