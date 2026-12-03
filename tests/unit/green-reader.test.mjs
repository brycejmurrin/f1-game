// green-reader.test.mjs — tools/ci/lib/green.mjs, the one "is this sha green?" reader (#8268).
//
// Bryce, 2026-12-03 (recorded on #8268): "First-attempt green": green = the newest run on that sha passed on its first
// attempt; a pass that needed a retry counts as red (AGENTS.md rule 9). Every case of that decision is pinned here;
// the callers' own tests (base-green, ci-pr-base, reuse-draft-selected, pr-board) pin their wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shaGreen, workflowVerdict, passedFirstAttempt, attemptOf, workflowOf, cli, GATE_WORKFLOWS } from "../../tools/ci/lib/green.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CI = ".github/workflows/ci.yml";
const PAGES = ".github/workflows/pages.yml";
const run = (id, wf, status, conclusion, over = {}) => ({ id, path: wf, status, conclusion, run_attempt: 1, event: "push", ...over });

test("the gate workflows are ci.yml and pages.yml", () => {
  assert.deepEqual([...GATE_WORKFLOWS], ["ci.yml", "pages.yml"]);
  assert.equal(workflowOf({ path: CI }), "ci.yml");
  assert.equal(workflowOf({}), "");
});

test("attempts: absent is 1, an unusable value is never first-attempt evidence", () => {
  assert.equal(attemptOf({}), 1);
  assert.equal(attemptOf({ run_attempt: 3 }), 3);
  for (const bad of [null, 0, -1, "1", 1.5]) assert.equal(attemptOf({ run_attempt: bad }), 0, String(bad));
  assert.equal(passedFirstAttempt(run(1, CI, "completed", "success")), true);
  assert.equal(passedFirstAttempt(run(1, CI, "completed", "success", { run_attempt: 2 })), false);
  assert.equal(passedFirstAttempt(run(1, CI, "completed", "success", { run_attempt: null })), false);
  assert.equal(passedFirstAttempt(run(1, CI, "in_progress", null)), false);
  assert.equal(passedFirstAttempt(run(1, CI, "completed", "failure")), false);
  assert.equal(passedFirstAttempt(null), false);
});

test("one workflow: green only when its newest run passed on attempt 1", () => {
  assert.deepEqual(workflowVerdict([]).verdict, "none");
  const g = workflowVerdict([run(1, CI, "completed", "success")]);
  assert.equal(g.verdict, "green"); assert.equal(g.state, "success"); assert.equal(g.run.id, 1);
  const retried = workflowVerdict([run(1, CI, "completed", "success", { run_attempt: 2 })]);
  assert.equal(retried.verdict, "red", "a retried pass is red (rule 9)");
  assert.equal(retried.state, "success", "the raw class stays success for callers mirroring merge-gate's own retry rule");
  assert.equal(retried.why, "run 1 passed on attempt 2, not its first");
  assert.equal(workflowVerdict([run(1, CI, "completed", "success"), run(2, CI, "completed", "failure")]).verdict, "red",
    "the newest run decides: an older green under a newer red");
  assert.equal(workflowVerdict([run(2, CI, "completed", "success"), run(1, CI, "completed", "failure")]).verdict, "green",
    "a newer green over an older red (order in the list does not matter)");
  assert.equal(workflowVerdict([run(1, CI, "completed", "cancelled"), run(2, CI, "completed", "success")]).verdict, "green",
    "a cancelled run that a newer run replaced is not a red");
  const lone = workflowVerdict([run(1, CI, "completed", "cancelled")]);
  assert.equal(lone.verdict, "red", "a newest cancelled run that nothing replaced is not green (rule 8)");
  assert.equal(lone.state, "cancelled");
  for (const c of ["failure", "timed_out", "startup_failure"]) assert.equal(workflowVerdict([run(1, CI, "completed", c)]).state, "failure", c);
  for (const c of ["skipped", "neutral", null]) {
    const v = workflowVerdict([run(1, CI, "completed", c)]);
    assert.equal(v.verdict, "red", `${c} is not evidence of green`); assert.equal(v.state, "none");
  }
});

test("one workflow: a live run wins over any finished one", () => {
  const p = workflowVerdict([run(1, CI, "completed", "failure"), run(2, CI, "in_progress", null)]);
  assert.equal(p.verdict, "pending"); assert.equal(p.state, "in_progress"); assert.equal(p.run.id, 2);
  assert.equal(workflowVerdict([run(1, CI, "queued", null)]).state, "queued");
  assert.equal(workflowVerdict([run(5, CI, "completed", "success"), run(3, CI, "in_progress", null, { run_attempt: 2 })]).verdict, "pending",
    "an older run being re-run is live: its new attempt is the newest word");
});

test("a sha: every gate workflow that ran must be green", () => {
  assert.equal(shaGreen([]).verdict, "none");
  assert.equal(shaGreen([run(1, ".github/workflows/docs-guards.yml", "completed", "success")]).verdict, "none", "not a gate workflow");
  assert.equal(shaGreen([run(1, CI, "completed", "success"), run(2, PAGES, "completed", "success")]).verdict, "green");
  assert.equal(shaGreen([run(2, PAGES, "completed", "success")]).verdict, "green", "pages.yml alone (a deploy) gates");
  const mixed = shaGreen([run(1, CI, "completed", "failure"), run(2, PAGES, "completed", "success")]);
  assert.equal(mixed.verdict, "red", "#8268: ci failure + pages success is red");
  assert.equal(mixed.run.id, 1); assert.equal(mixed.why, "ci.yml run 1 concluded failure");
  assert.equal(shaGreen([run(1, CI, "completed", "success"), run(2, PAGES, "completed", "success", { run_attempt: 2 })]).verdict, "red",
    "a retried pages.yml pass is red too");
  assert.equal(shaGreen([run(1, CI, "completed", "success"), run(2, PAGES, "in_progress", null)]).verdict, "pending");
  assert.equal(shaGreen([run(1, CI, "completed", "failure"), run(2, PAGES, "in_progress", null)]).verdict, "red", "red beats pending");
});

test("a sha: workflow, event and self filters", () => {
  const rows = [
    run(1, CI, "completed", "success", { event: "pull_request" }),
    run(2, CI, "completed", "failure", { event: "push" }),
    run(3, CI, "in_progress", null, { event: "pull_request" }),
  ];
  assert.equal(shaGreen(rows).verdict, "pending");
  assert.equal(shaGreen(rows, { workflows: ["ci.yml"], event: "pull_request" }).verdict, "pending");
  const self = shaGreen(rows, { workflows: ["ci.yml"], event: "pull_request", exclude: "3" });
  assert.equal(self.verdict, "green", "the caller's own run is excluded"); assert.equal(self.run.id, 1);
  assert.equal(shaGreen(rows, { workflows: ["pages.yml"] }).verdict, "none");
});

test("CLI: one line a shell can case on; always exit 0", () => {
  const body = JSON.stringify({ workflow_runs: [run(7, CI, "completed", "success", { run_attempt: 2 })] });
  assert.equal(cli([], body), "red 7 ci.yml run 7 passed on attempt 2, not its first");
  assert.equal(cli([], JSON.stringify([run(7, CI, "completed", "success")])), "green 7 ci.yml run 7 passed on its first attempt");
  assert.equal(cli([], JSON.stringify({ workflow_runs: [] })), "none");
  assert.equal(cli([], "not json"), "unknown");
  assert.equal(cli([], "{}"), "unknown");
  assert.equal(cli(["--workflows", "pages.yml"], body), "none");
  assert.equal(cli(["--exclude", "7"], body), "none");
  const r = spawnSync("node", [path.join(ROOT, "tools/ci/lib/green.mjs"), "--event", "push"], { input: body, encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "red 7 ci.yml run 7 passed on attempt 2, not its first");
});
