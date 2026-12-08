// ci-guard-tools — CI guards born on 2026-10-15 (weather PR #1800, the Actions jam):
//  - tools/ci/ci-rerun.mjs refuses a superseded PR run (re-running one cancelled
//    the live run on the new head), a live run, a green run and a second re-run;
//  (the ci-cancel-on-close.yml tests moved to ci-cancel-on-close.test.mjs, #9382).
// No network or browser.
//
// Run: node --test tests/unit/ci-guard-tools.test.mjs
import test from "node:test";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { parse } from "yaml";
import assert from "node:assert/strict";
import { decide, latestPrRunId, prNumberOf } from "../../tools/ci/ci-rerun.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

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
  assert.equal(decide(run({ run_attempt: 2 }), "aaaa1111", { again: true, latestRunId: 1 }).ok, true);
});

test("ci-rerun: a completed failed run on the current head is allowed; push/dispatch runs need no PR", () => {
  assert.equal(decide(run(), "aaaa1111", { latestRunId: 1 }).ok, true);
  assert.equal(decide(run({ event: "push", pull_requests: [] }), null).ok, true);
  assert.equal(decide(run({ event: "workflow_dispatch", pull_requests: [] }), null).ok, true);
  assert.equal(prNumberOf(run()), 7);
  assert.equal(prNumberOf(run({ pull_requests: [] })), null);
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
    latestRunId: latestPrRunId(target, 5296, get(rows)), again: true,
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
