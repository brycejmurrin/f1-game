import assert from "node:assert/strict";
import test from "node:test";
import { nodeRun } from "../helpers/node-run.mjs";
import { ciVerdict, openVerdict, TRUSTED_ROWS } from "../../tools/ci/merge-gate.mjs";
import { assessBoard } from "../../tools/agent/assess-shepherd.mjs";

const sha = "a".repeat(40);
function draftGate(pr) {
  const rows = Object.fromEntries(TRUSTED_ROWS.map(key => [key, { ok: true }]));
  rows.open = openVerdict({ state: "open", draft: true, number: pr });
  return { pr, trusted: true, train: false, head: sha, rows, ok: false };
}

const row = (number = 1, overrides = {}, evidence = {}) => ({
  number, sha, adoptedUnleased: null, branch: "codex/example", draft: true, land: false, trainCar: null, hold: false,
  plan: { state: "done" }, ready: "passed", mergeHold: false, ci: "success", ciAt: "2026-12-20T00:00:00Z", lease: "released", ...overrides,
  evidence: {
    open: true, draft: overrides.draft ?? true, head: sha, labels: [], owner: "released", conflict: false, paths: ["js/core/log.js"],
    complete: true, ciSha: sha, diffSha: sha, reviewSha: sha, gateSha: sha, plan: true,
    blockers: 0, ready: true, merge: draftGate(number), watcher: true, ...evidence,
  },
});

test("filter before taking four oldest and keep interrupted ready transitions separate", () => {
  const rows = [row(1, { hold: true }), row(2, { lease: "live" }), row(3, { trainCar: 44 }),
    row(4, { branch: "train/test" }), row(5, {}, { paths: ["js/core/log.js", ".github/workflows/land.yml"] }),
    row(6, { draft: false }), row(7, { draft: false, land: true }), row(8, {}, { labels: ["blocked"] }),
    row(9, { ciAt: "2026-12-21T00:00:00Z" }), row(13), row(12), row(11), row(10)];
  const result = assessBoard({ rows });
  assert.equal(result.advisory, true);
  assert.deepEqual(result.candidates.map(c => c.number), [10, 11, 12, 13]);
  assert.equal(result.remaining, 1);
  assert.deepEqual(result.recovery.map(c => c.number), [6]);
  assert.deepEqual(result.deferred.map(r => r.number), [1, 2, 3, 4, 5, 7, 8]);
});

test("one degraded board read defers both shipping and recovery for the entire pass", () => {
  const rows = [row(1), row(2, { draft: false }), row(3, { hold: true, readError: "timeout" })];
  const result = assessBoard({ rows });
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.recovery, []);
  assert.equal(result.remaining, 0);
  assert.deepEqual(result.deferred.map(item => item.number), [1, 2, 3]);
  for (const item of result.deferred) {
    assert.equal(item.verdict, "UNKNOWN");
    assert.equal(item.reason, "partial board (read failed for #3)");
  }
});

test("no inference from stale reviews, silence, failed lookups or missing fields", () => {
  for (const key of Object.keys(row().evidence)) {
    const item = row();
    delete item.evidence[key];
    assert.equal(assessBoard({ rows: [item] }).deferred[0]?.verdict, "UNKNOWN", key);
  }
  for (const item of [row(1, { ownershipReadError: "timeout" }), row(1, { lease: "unknown" }),
    row(1, { plan: { state: "open" } }), row(1, { ready: "pending" }),
    row(1, {}, { owner: "quiet" }), row(1, {}, { complete: false }), row(1, {}, { watcher: false }),
    row(1, {}, { paths: ["../.claude/settings.json"] }),
    ...["head", "diffSha", "ciSha", "reviewSha", "gateSha"].flatMap(k =>
      [sha.slice(0, 7), sha.slice(0, 39) + "b"].map(value => row(1, {}, { [k]: value })))]) {
    assert.equal(assessBoard({ rows: [item] }).deferred[0].verdict, "UNKNOWN");
  }
});

test("failed checks, conflict, new hold and blockers veto even an otherwise complete verdict", () => {
  for (const evidence of [{ ready: false }, { plan: false }, { conflict: true },
    { labels: ["hold"] }, { blockers: 1 }, { owner: "live" }]) {
    assert.equal(assessBoard({ rows: [row(1, {}, evidence)] }).deferred[0].verdict, "NO-SHIP");
  }
  assert.throws(() => assessBoard({ rows: [row(), row()] }), /duplicate/);
});

test("offline CLI accepts only a snapshot and has no apply route", () => {
  const run = (...args) => nodeRun("tools/agent/assess-shepherd.mjs", args, {},
    { input: JSON.stringify({ rows: [row()] }) });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).candidates[0].verdict, "SHIP");
  assert.notEqual(run("--apply").status, 0);
});

test("a same-SHA ready flip invalidates the draft snapshot before recovery", () => {
  for (const item of [row(1, {}, { draft: false }), row(2, { draft: false }, { draft: true }),
    row(3, { adoptedUnleased: undefined }), row(4, {}, { merge: true })]) {
    assert.equal(assessBoard({ rows: [item] }).deferred[0].verdict, "UNKNOWN");
  }
});

test("only the expected draft refusal is advisory, every other trusted row must pass", () => {
  const result = merge => assessBoard({ rows: [row(1, {}, { merge })] }).deferred[0].verdict;
  for (const key of TRUSTED_ROWS) {
    const gate = draftGate(1);
    delete gate.rows[key];
    assert.equal(result(gate), "UNKNOWN", key);
    gate.rows[key] = { ok: false, evidence: "refused" };
    assert.equal(result(gate), key === "open" ? "UNKNOWN" : "NO-SHIP", key);
  }
  assert.equal(result(draftGate(2)), "UNKNOWN");
  assert.equal(result({ ...draftGate(1), head: "b".repeat(40) }), "UNKNOWN");
});

test("a missing ready-tier CI check requires a matching, first-attempt draft run", () => {
  const item = row();
  item.ciRunId = 12;
  const gate = item.evidence.merge.rows;
  gate.ci = ciVerdict([], undefined, undefined, new Set());
  const result = () => assessBoard({ rows: [item] });
  assert.equal(result().deferred[0].verdict, "UNKNOWN");
  item.evidence.draftRun = {
    run: { id: 12, head_sha: sha, run_attempt: 1, event: "pull_request", check_suite_id: 42,
      status: "completed", conclusion: "success" },
    check: { id: 34, head_sha: sha, name: "CI (draft fast tier)", app: { slug: "github-actions" },
      status: "completed", conclusion: "success", check_suite: { id: 42 },
      details_url: "https://github.com/brycejmurrin/f1-game/actions/runs/12/job/34" },
  };
  assert.equal(result().candidates[0].verdict, "SHIP");
  for (const change of [{ run_attempt: 2 }, { id: 11 }, { check_suite_id: 100 }, { conclusion: "failure" }]) {
    const before = item.evidence.draftRun.run;
    item.evidence.draftRun.run = { ...before, ...change };
    assert.equal(result().deferred[0].verdict, "UNKNOWN");
    item.evidence.draftRun.run = before;
  }
  gate.ci = { ok: false, pending: true, evidence: "CI in_progress" };
  assert.equal(result().deferred[0].verdict, "UNKNOWN");
});
