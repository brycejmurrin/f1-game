// ci-guard-tools — CI guards born on 2026-10-15 (weather PR #1800, the Actions jam):
//  - tools/ci/ci-rerun.mjs refuses a superseded PR run (re-running one cancelled
//    the live run on the new head), a live run, a green run, a run with a failed
//    job (#10584) and a second re-run;
//  (the ci-cancel-on-close.yml tests moved to ci-cancel-on-close.test.mjs, #9382).
// No network or browser.
//
// Run: node --test tests/unit/ci-guard-tools.test.mjs
import test from "node:test";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { parse } from "yaml";
import assert from "node:assert/strict";
import { decide, latestPrRunId, prNumberOf, runJobs } from "../../tools/ci/ci-rerun.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const ok = [{ name: "unit", conclusion: "success" }, { name: "e2e", conclusion: "cancelled" }];
const run = (o = {}) => ({ id: 1, status: "completed", conclusion: "failure", event: "pull_request", head_sha: "aaaa1111", run_attempt: 1, pull_requests: [{ number: 7 }], ...o });

test("ci-rerun: a superseded PR run is refused (the #1800 trap)", () => {
  const v = decide(run({ conclusion: "cancelled", head_sha: "82e73b048" }), "8fca23f8d");
  assert.equal(v.ok, false);
  assert.match(v.reason, /superseded/);
});

test("ci-rerun: a live run, a green run, an unreadable PR head and a second attempt are refused", () => {
  assert.equal(decide(run({ status: "queued" }), "aaaa1111").ok, false);
  assert.equal(decide(run({ status: "in_progress" }), "aaaa1111").ok, false);
  assert.equal(decide(run({ conclusion: "success" }), "aaaa1111").ok, false);
  assert.equal(decide(run(), null).ok, false);
  assert.equal(decide(run({ run_attempt: 2 }), "aaaa1111").ok, false);
  assert.equal(decide(run({ run_attempt: 2 }), "aaaa1111", { again: true, latestRunId: 1, jobs: ok }).ok, true);
});

test("ci-rerun: a run with a failed job is refused and names ci-pr-<n>; a zero-failure cancel is allowed (#10584)", () => {
  for (const conclusion of ["failure", "timed_out"]) {
    const v = decide(run(), "aaaa1111", { latestRunId: 1, jobs: [...ok, { name: "gate", conclusion }] });
    assert.deepEqual([v.ok, v.failed, v.group], [false, ["gate"], "ci-pr-7"]);
  }
  assert.equal(decide(run(), "aaaa1111", { latestRunId: 1 }).ok, false, "unreadable jobs fail closed");
  assert.equal(decide(run({ conclusion: "cancelled" }), "aaaa1111", { latestRunId: 1, jobs: ok }).ok, true);
  assert.equal(decide(run({ event: "push", pull_requests: [] }), null, { jobs: ok }).ok, true);
  assert.equal(decide(run({ event: "workflow_dispatch", pull_requests: [] }), null, { jobs: [] }).ok, true);
  assert.equal(decide(run({ conclusion: "cancelled", head_sha: "82e73b048" }), "8fca23f8d").group, "ci-pr-7");
  assert.equal(prNumberOf(run()), 7);
  assert.equal(prNumberOf(run({ pull_requests: [] })), null);
});

test("ci-rerun: a run that ci-freeze only paused is refused, never re-run by hand (#15689)", () => {
  // The paused shape: ci-freeze green with its paused step, `CI` red at the refusal step alone, every other job skipped.
  const paused = [
    { name: "ci-freeze", conclusion: "success", steps: [{ name: "Paused: CI held (resumes automatically)", conclusion: "success" }] },
    { name: "unit", conclusion: "skipped", steps: [] },
    { name: "CI", conclusion: "failure", steps: [{ name: "Not paused by ci-freeze", conclusion: "failure" }] },
  ];
  const v = decide(run(), "aaaa1111", { latestRunId: 1, jobs: paused });
  assert.equal(v.ok, false, "a failed-jobs re-run would copy the paused verdict and fail at the same step");
  assert.ok(v.reason.includes("ci-resume.yml") && v.reason.includes("paused by ci-freeze") && !v.failed, v.reason);
  // One real failure beside the pause is a red, refused by the failed-job rule and not by this one.
  const real = decide(run(), "aaaa1111", { latestRunId: 1, jobs: [...paused.slice(0, 1), { name: "unit", conclusion: "failure", steps: [{ name: "Run tests", conclusion: "failure" }] }, paused[2]] });
  assert.equal(real.ok, false);
  assert.ok(real.failed?.includes("unit"), real.reason);
});

test("ci-rerun: a runner-setup timeout and the aggregators that restate it are infra, not failed jobs (#13780)", () => {
  const step = (name, conclusion) => ({ name, conclusion });
  const freeze = { name: "ci-freeze", conclusion: "cancelled", started_at: "2026-12-18T21:23:23Z", completed_at: "2026-12-18T21:26:24Z",
    steps: [step("Set up job", "success"), step("Run actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1", "cancelled"), step("Complete job", "success")] };
  const jobs = [freeze,
    { name: "Structural guards", conclusion: "failure", steps: [step("Tooling halves must be green", "failure")] },
    { name: "Structural guards (tooling A)", conclusion: "skipped", steps: [] },
    { name: "Selected specs (verdict)", conclusion: "failure", steps: [step("One answer for the change-aware gate", "failure")] },
    { name: "CI (draft fast tier)", conclusion: "failure", steps: [step("Aggregate job results", "failure")] }];
  assert.equal(decide(run(), "aaaa1111", { latestRunId: 1, jobs }).ok, true);
  const v = decide(run(), "aaaa1111", { latestRunId: 1, jobs: [...jobs, { name: "gate", conclusion: "failure", steps: [step("Run tests", "failure")] }] });
  assert.deepEqual([v.ok, v.failed], [false, ["gate"]], "a real failed job beside it still refuses");
});

test("ci-rerun: a newer run of the same workflow on the same PR head supersedes the failed run (#6081)", () => {
  const first = run({ id: 44831538329, workflow_id: 42, run_number: 10, head_branch: "topic",
    created_at: "2026-11-20T22:45:30Z", head_repository: { id: 5 }, pull_requests: [{ number: 5296 }] });
  const newer = { ...first, id: 44841724124, run_number: 11 };
  const get = (rows) => (path) => {
    const url = new URL(path, "https://example.test/");
    assert.equal(url.pathname, "/actions/workflows/42/runs");
    assert.deepEqual(Object.fromEntries(url.searchParams), { event: "pull_request", head_sha: first.head_sha,
      branch: "topic", created: `>=${first.created_at}`, per_page: "100", page: "1" });
    return { json: { total_count: rows.length, workflow_runs: rows } };
  };
  const verdict = (target, rows) => decide(target, target.head_sha, {
    latestRunId: latestPrRunId(target, 5296, get(rows)), again: true, jobs: ok,
  });
  for (const status of ["queued", "in_progress", "completed"]) {
    assert.match(verdict(first, [first, { ...newer, status }]).reason, /superseded by run 44841724124/);
  }
  assert.equal(verdict(newer, [first, newer]).ok, true);
  assert.equal(verdict(first, [first, { ...newer, pull_requests: [{ number: 22 }] }]).ok, true);
  assert.equal(verdict(first, [first, { ...newer, pull_requests: [] }]).ok, false);
  assert.equal(verdict(first, []).ok, false);
  assert.equal(latestPrRunId(first, 5296, () => ({ error: "HTTP 403" })), null);
});

test("ci-rerun: runJobs reads every page and fails closed on an error (#10584)", () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ name: `j${i}`, conclusion: "success" }));
  const get = (path) => {
    const url = new URL(path, "https://example.test/");
    assert.equal(url.pathname, "/actions/runs/9/jobs");
    const page = Number(url.searchParams.get("page"));
    return { json: { total_count: rows.length, jobs: rows.slice((page - 1) * 100, page * 100) } };
  };
  assert.equal(runJobs(9, get).length, 130);
  assert.equal(runJobs(9, () => ({ error: "HTTP 403" })), null);
});
