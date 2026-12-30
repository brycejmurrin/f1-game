// pr-board — the read-only PR board a Claude-run CI Watch acts from.
import test from "node:test";
import assert from "node:assert/strict";
import { pausedList } from "../helpers/ci-paused.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  brief, mergedSince, mergedLines, parseSince, fullTierPassed, handoffLease, leaseLabel, leaseState, adopters, PARK_GRACE_HOURS, CHURN_ADOPTIONS, DEPLOY, ALARM_HOURS, stalled, alarmLines, SUGGESTIONS, hasMergeHold, laneOf, handoffOwner, ageLabel, ciState, decide, suggest, evaluate, render, measure, degraded, taps, tapLines, TAP_ROWS, needsOrchRow, needsOrchLines,
} from "../../tools/ci/pr-board.mjs";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const SHA = (n) => String(n).padStart(40, "a");

const base = {
  draft: false, armed: false, mergeMethod: null, mergeableState: "clean", ci: "success", ready: "passed", fullTier: true,
};
const fullJobs = () => ["CI", "Selected specs (verdict)", "Per-circuit geometry sweeps", "Smoke (page boots, __apex responds)"].map((name) => ({ name, conclusion: "success" }));
const ctx = () => ({});

test("defaults come from github-api", () => {
  assert.equal(DEPLOY, "claude/f1-game-project-26h3ng");
  assert.deepEqual([...SUGGESTIONS].sort(), ["FIX", "FOREIGN-ARM", "LAND", "NONE", "READY", "RETRIGGER", "SYNC", "WAIT"]);
});

test("suggest: LAND — ready, not armed, no land label, gate passed, overall CI succeeded", () => {
  assert.equal(suggest({ ...base }, ctx()), "LAND");
});

test("suggest: ready PR waits for overall CI success even after guards pass", () => {
  for (const ci of ["in_progress", "queued", "none", "cancelled"]) {
    const row = { ...base, ci, mergeableState: "blocked" };
    assert.equal(suggest(row, ctx()), "WAIT", ci);
    assert.match(decide(row, ctx()).why, /full tier is not green/);
  }
  assert.equal(suggest({ ...base, ci: "failure" }, ctx()), "FIX");
  // #8268: a pass that needed a re-run is red (rule 9): FIX with a fresh commit, never LAND or READY.
  assert.equal(suggest({ ...base, ci: "retried" }, ctx()), "FIX");
  assert.equal(decide({ ...base, ci: "retried" }, ctx()).why, "ci.yml passed only on a re-run: a red (rule 9), push a fresh commit");
  assert.equal(suggest({ ...base, draft: true, ci: "retried" }, ctx()), "FIX");
});

test("suggest: LAND needs the gate; a pending or absent gate waits", () => {
  assert.equal(suggest({ ...base, ready: "pending" }, ctx()), "WAIT");
  assert.equal(suggest({ ...base, ready: "none" }, ctx()), "WAIT");
});

test("suggest: READY — draft, green, gate passed; there is no ready cap (2026-10-16)", () => {
  const d = { ...base, draft: true };
  assert.equal(suggest(d, ctx(0)), "READY");
  assert.equal(suggest(d, ctx(2)), "READY");
  assert.equal(suggest(d, ctx()), "READY", "no cap holds a green draft");
  assert.equal(suggest(d, { room: 0 }), "READY");
  assert.equal(suggest(d, { room: 1 }), "READY");
});

test("suggest: a draft waits while ci runs, without the gate, or when the fast tier is not green", () => {
  const d = { ...base, draft: true };
  assert.equal(suggest({ ...d, ci: "queued" }, ctx()), "WAIT");
  assert.equal(suggest({ ...d, ci: "in_progress" }, ctx()), "WAIT");
  assert.equal(suggest({ ...d, ready: "pending" }, ctx()), "WAIT");
  assert.equal(suggest({ ...d, ci: "cancelled" }, ctx()), "WAIT");
  assert.equal(suggest({ ...d, ci: "none" }, ctx()), "WAIT");
});

test("suggest: SYNC — dirty, and it outranks FIX and LAND", () => {
  assert.equal(suggest({ ...base, mergeableState: "dirty" }, ctx()), "SYNC");
  assert.equal(suggest({ ...base, mergeableState: "dirty", ci: "failure" }, ctx()), "SYNC");
  assert.equal(suggest({ ...base, draft: true, mergeableState: "dirty" }, ctx()), "SYNC");
});

test("suggest: FIX — ci failed on the head, or Structural guards failed", () => {
  assert.equal(suggest({ ...base, ci: "failure" }, ctx()), "FIX");
  assert.equal(suggest({ ...base, ci: "failure", armed: true, mergeMethod: "merge" }, ctx()), "FIX");
  assert.equal(suggest({ ...base, draft: true, ci: "failure", ready: "failed" }, ctx()), "FIX");
  assert.equal(suggest({ ...base, ci: "in_progress", ready: "failed" }, ctx()), "FIX");
});

test("suggest: FOREIGN-ARM — armed with squash or rebase (MERGE-COMMIT-ONLY); wins over everything", () => {
  assert.equal(suggest({ ...base, armed: true, mergeMethod: "squash" }, ctx()), "FOREIGN-ARM");
  assert.equal(suggest({ ...base, armed: true, mergeMethod: "REBASE" }, ctx()), "FOREIGN-ARM");
  assert.equal(suggest({ ...base, armed: true, mergeMethod: "squash", mergeableState: "dirty", ci: "failure" }, ctx()), "FOREIGN-ARM");
});

test("suggest: NONE — armed with MERGE and healthy; never LAND again", () => {
  const armed = { ...base, armed: true, mergeMethod: "merge" };
  assert.equal(suggest(armed, ctx()), "NONE");
  assert.equal(suggest({ ...armed, ci: "queued", ready: "pending" }, ctx()), "NONE");
  assert.equal(suggest({ ...armed, mergeMethod: "MERGE" }, ctx()), "NONE");
});

test("suggest (M6): LAND waits on the hold LABEL; a land-labelled PR is NONE (land.yml arms); no armed-PR cap, sessions never arm", () => {
  assert.equal(suggest({ ...base, hold: true }, ctx()), "WAIT");
  assert.equal(decide({ ...base, hold: true }).why, "ready and green, but it carries the hold label (the one veto)");
  assert.equal(suggest({ ...base, land: true }), "NONE");
  assert.equal(decide({ ...base, land: true }).why, "labelled land: no merge gate posted on this head yet");
  assert.equal(suggest({ ...base, land: true, ci: "failure" }), "FIX", "a red under land is still work");
  assert.equal(suggest({ ...base, mergeHold: true }), "LAND", "a legacy MERGE-HOLD: body line vetoes nothing (merge-gate ignores it)");
  assert.equal(SUGGESTIONS.includes("ARM"), false);
});

test("suggest (#8353 row 1): a `land` row with no CI credit on its head is RETRIGGER, not NONE; docs-only land is not", () => {
  // #8259 and #8263: flipped ready, no ci.yml run started, only the draft-tier run (no `CI` check-run); NONE hid them 16 h.
  const land = { ...base, land: true, fullTier: false };
  assert.equal(suggest({ ...land, ciCredit: false }), "RETRIGGER", "draft-tier green only");
  assert.match(decide({ ...land, ciCredit: false, ciCreditWhy: "no CI check-run from ci.yml on the head yet" }).why, /^labelled land, ci success, no CI credit \(merge gate ci row: no CI check-run/);
  assert.equal(suggest({ ...land, ci: "none", ciCredit: false }), "RETRIGGER", "no run on the head at all");
  assert.equal(suggest({ ...land, ci: "cancelled", ciCredit: false }), "RETRIGGER");
  // Orchestrator 09:48Z: #8353 #8356 #8359 #8360 read fullTier=false (docs-only: no browser legs) yet train #8375 took them.
  assert.equal(suggest({ ...land, ciCredit: true }), "NONE", "docs-only land: green `CI`, no full-tier jobs, trains take it");
  assert.equal(suggest({ ...land, ciCredit: null }), "NONE", "credit unread: never RETRIGGER on what was not read");
  assert.equal(suggest({ ...land, ci: "in_progress", ciCredit: false }), "NONE", "a live run is the ready run: wait for it");
  assert.equal(suggest({ ...land, ci: "queued", ciCredit: false }), "NONE");
  assert.equal(suggest({ ...land, ciCredit: false, armed: true, mergeMethod: "merge" }), "NONE", "armed: the ruleset merges");
  assert.equal(suggest({ ...land, ciCredit: false, ci: "failure" }), "FIX", "a red is still FIX first");
});

test("evaluate (#8353 row 1): CI credit is merge-gate's ci row on the head, not fullTier", () => {
  const SHA = "c".repeat(40);
  const pr = (number) => ({ number, title: "t", draft: false, head: { sha: SHA, ref: "claude/x" }, labels: [{ name: "land" }], body: "", auto_merge: null });
  const run = { id: 5, path: ".github/workflows/ci.yml", status: "completed", conclusion: "success", check_suite_id: 50 };
  const check = (name, suite = 50) => ({ id: 9, name, status: "completed", conclusion: "success", app: { slug: "github-actions" }, check_suite: { id: suite }, head_sha: SHA });
  const row = (checkRuns) => evaluate([{ pr: pr(1), runs: [run], jobs: [], jobsRunId: 5, checkRuns }]).rows[0];
  const docsOnly = row([check("CI"), check("Structural guards")]);
  assert.equal(docsOnly.fullTier, false);
  assert.equal(docsOnly.ciCredit, true);
  assert.equal(docsOnly.suggest, "NONE", "docs-only land PR: green CI check, no browser legs");
  const draftOnly = row([check("CI (draft fast tier)"), check("Structural guards")]);
  assert.equal(draftOnly.ciCredit, false);
  assert.equal(draftOnly.suggest, "RETRIGGER", "#8259/#8263: only the draft-tier run on the head");
  assert.equal(row([check("CI", 77)]).ciCredit, false, "a `CI` check-run from another workflow's suite earns no credit");
  assert.equal(evaluate([{ pr: pr(1), runs: [run], checkRuns: [], unread: { checks: true }, readError: "x" }]).rows[0].ciCredit, null);
});

test("hasMergeHold: a line STARTING with MERGE-HOLD:, outside comments, is the only veto", () => {
  assert.equal(hasMergeHold("## Goal\nx\nMERGE-HOLD: waiting on Bryce\n"), true);
  assert.equal(hasMergeHold("please see MERGE-HOLD: mid-sentence"), false);
  assert.equal(hasMergeHold("<!-- MERGE-HOLD: example -->\n## Goal"), false);
  assert.equal(hasMergeHold("do not merge"), false);
  assert.equal(hasMergeHold(null), false);
});

test("suggest: READY waits while the draft's Plan has open items", () => {
  const draft = { ...base, draft: true };
  assert.equal(suggest({ ...draft, plan: { state: "open", items: 3, open: ["a"] } }, ctx()), "WAIT");
  assert.equal(suggest({ ...draft, plan: { state: "done", items: 3, open: [] } }, ctx()), "READY");
  assert.equal(suggest({ ...draft, plan: { state: "none", items: 0, open: [] } }, ctx()), "READY", "no Plan: ready-gate only warns");
});

test("decide returns a reason with every action", () => {
  for (const row of [base, { ...base, draft: true }, { ...base, ci: "failure" }, { ...base, mergeableState: "dirty" }]) {
    const d = decide(row, ctx());
    assert.ok(SUGGESTIONS.includes(d.action));
    assert.ok(d.why.length > 5);
  }
});

test("ciState: none, live beats finished, newest conclusion otherwise", async () => {
  // #7935 m6: defined in needs-sync.mjs (pr-board imports it; the reverse import made a cycle) and re-exported here.
  assert.equal(ciState, (await import("../../tools/ci/needs-sync.mjs")).ciState);
  assert.deepEqual(ciState([]), { state: "none", runId: null, green: false, retried: false });
  assert.equal(ciState([{ id: 1, status: "completed", conclusion: "failure" }, { id: 2, status: "in_progress" }]).state, "in_progress");
  assert.equal(ciState([{ id: 1, status: "queued" }]).state, "queued");
  assert.equal(ciState([{ id: 1, status: "completed", conclusion: "failure" }, { id: 2, status: "completed", conclusion: "success" }]).state, "success");
  assert.equal(ciState([{ id: 5, status: "completed", conclusion: "timed_out" }]).state, "failure");
  assert.equal(ciState([{ id: 5, status: "completed", conclusion: "cancelled" }]).state, "cancelled");
  // #8268: one reader (tools/ci/lib/green.mjs). First-attempt green; a retried pass keeps state success (needs-sync
  // mirrors merge-gate's own retry rule on it) but is never green.
  assert.deepEqual(ciState([{ id: 1, status: "completed", conclusion: "cancelled" }, { id: 2, status: "completed", conclusion: "success", run_attempt: 1 }]),
    { state: "success", runId: 2, green: true, retried: false }, "a cancelled sibling a newer run replaced is not a red");
  assert.deepEqual(ciState([{ id: 3, status: "completed", conclusion: "success", run_attempt: 2 }]),
    { state: "success", runId: 3, green: false, retried: true });
  assert.equal(ciState([{ id: 3, path: ".github/workflows/pages.yml", status: "completed", conclusion: "failure" }]).state, "none", "only ci.yml counts on the board");
  assert.equal(ciState([{ id: 5, status: "completed", conclusion: "skipped" }]).state, "none");
  // rule 8: the cancelled draft-run beside a live sibling is dedupe, not a red
  assert.equal(ciState([{ id: 4, status: "completed", conclusion: "cancelled" }, { id: 6, status: "queued" }]).state, "queued");
});

const guard = (conclusion = "success", status = "completed") => [{ id: 1, name: "Structural guards", status, conclusion, completed_at: "2026-10-10T00:00:00Z" }];
const prObj = (n, extra = {}) => ({
  number: n, title: `pr ${n}`, draft: false, html_url: `https://example.test/pull/${n}`,
  head: { ref: `cursor/b${n}`, sha: SHA(n) }, auto_merge: null, mergeable_state: "clean", state: "open",
  base: { ref: DEPLOY }, ...extra,
});

test("evaluate: sorts, derives ci/gate/failing jobs, and every green draft is READY", () => {
  const items = [
    { pr: prObj(9, { draft: true }), runs: [{ id: 9, status: "completed", conclusion: "success" }], checkRuns: guard() },
    { pr: prObj(3, { draft: true }), runs: [{ id: 3, status: "completed", conclusion: "success" }], checkRuns: guard() },
    { pr: prObj(5, { auto_merge: { merge_method: "merge" } }), runs: [{ id: 5, status: "completed", conclusion: "failure" }],
      jobs: [{ name: "Smoke (2)", conclusion: "failure" }, { name: "lint", conclusion: "success" }, { name: "Smoke (2)", conclusion: "failure" }],
      checkRuns: guard("failure") },
    { pr: prObj(7), runs: [], checkRuns: guard() },
  ];
  const r = evaluate(items);
  assert.deepEqual(r.rows.map((x) => x.number), [3, 5, 7, 9]);
  assert.deepEqual(r.rows.map((x) => x.suggest), ["READY", "FIX", "WAIT", "READY"], "every green draft is READY");
  assert.deepEqual(r.rows[1].failing, ["Smoke (2)"]);
  assert.equal(r.rows[1].ready, "failed");
  assert.equal(r.rows[1].mergeMethod, "merge");
});

test("evaluate: --json rows carry linked issues parsed from pr.body (no extra GitHub read)", () => {
  const item = (body) => ({ pr: prObj(1, { body }), runs: [], checkRuns: guard() });
  assert.deepEqual(evaluate([item("Closes #12\nRefs #34")]).rows[0].issues, [12, 34]);
  assert.deepEqual(evaluate([item("Closes #12\nRefs #34")]).rows[0].closes, [12]);
  assert.deepEqual(evaluate([item("no issue refs here")]).rows[0].issues, []);
  assert.deepEqual(evaluate([item("")]).rows[0].closes, []);
});

test("render: header, one line per PR, a footer; empty board says so", () => {
  const r = evaluate([{ pr: prObj(1, { title: "x".repeat(80) }), runs: [], checkRuns: guard() }]);
  const out = render(r);
  const lines = out.split("\n");
  assert.match(lines[0], /^PR\s+LANE\s+OWNER\s+LEASE\s+ADOPTED\s+TITLE\s+STATE\s+HEAD\s+MERGEABLE\s+AUTO-MERGE\s+CI\s+FAILING JOBS\s+READY\s+MERGE\s+PLAN\s+SUGGEST$/);
  assert.match(lines[1], /^#1\s+-\s+-\s+-\s+0\s+x{39}…\s+ready\s+a{39}1\s+clean\s+-\s+none\s+-\s+passed\s+-\s+-\s+WAIT$/);
  assert.match(lines.at(-1), /^pr-board: 1 open PR\(s\)$/);
  const empty = render(evaluate([]));
  assert.match(empty, /no open PRs into claude\/f1-game-project-26h3ng/);
});

/** A fake API over the injected `request`: pr list, details, runs, check-runs, jobs. */
function fakeApi({ prs, runsBySha = {}, checksBySha = {}, jobsByRun = {}, fail = null }) {
  const calls = [];
  const request = (qs) => {
    calls.push(qs);
    if (fail && qs.includes(fail)) return { error: "HTTP 500" };
    let m;
    if (qs.startsWith("pulls?")) {
      const page = Number(/&page=(\d+)/.exec(qs)[1]);
      return { json: prs.slice((page - 1) * 100, page * 100) };
    }
    if ((m = /^pulls\/(\d+)$/.exec(qs))) {
      const p = prs.find((x) => x.number === Number(m[1]));
      return p ? { json: p } : { error: "HTTP 404" };
    }
    if (qs.startsWith("actions/workflows/ci.yml/runs?event=pull_request")) return { json: { workflow_runs: [] } };
    if ((m = /^actions\/workflows\/ci\.yml\/runs\?head_sha=([0-9a-f]+)/.exec(qs))) return { json: { workflow_runs: runsBySha[m[1]] || [] } };
    if ((m = /^commits\/([0-9a-f]+)\/check-runs/.exec(qs))) return { json: { check_runs: checksBySha[m[1]] || [] } };
    if ((m = /^actions\/runs\/(\d+)\/jobs/.exec(qs))) return { json: { jobs: (jobsByRun[m[1]] || []).slice((Number(/&page=(\d+)/.exec(qs)?.[1] || 1) - 1) * 100, Number(/&page=(\d+)/.exec(qs)?.[1] || 1) * 100) } };
    return { error: `unexpected ${qs}` };
  };
  return { request, calls };
}

test("measure pages the open PR list (101 PRs) and reads every PR", () => {
  const prs = Array.from({ length: 101 }, (_, i) => prObj(i + 1));
  const { request, calls } = fakeApi({ prs });
  const v = measure({ request });
  assert.equal(v.ok, true);
  assert.equal(v.rows.length, 101);
  assert.ok(calls.filter((c) => c.startsWith("pulls?")).some((c) => c.includes("page=2")), "second page requested");
  assert.ok(calls.includes("pulls/101"));
});

test("measure: a run ci-freeze paused, then resumed green, is not `retried` (#15704); a real red or an unread attempt is", () => {
  const full = ["CI", "Selected specs (verdict)", "Per-circuit geometry sweeps", "Smoke (page boots, __apex responds)"].map((name) => ({ name, conclusion: "success" }));
  const row = (first) => {
    const { request } = fakeApi({ prs: [prObj(1)], runsBySha: { [SHA(1)]: [{ id: 77, status: "completed", conclusion: "success", run_attempt: 2 }] }, checksBySha: { [SHA(1)]: guard() }, jobsByRun: { 77: full } });
    return measure({ request: (q) => (q.startsWith("actions/runs/77/attempts/1/jobs") ? first : request(q)) }).rows[0];
  };
  const jobs = (rows) => ({ json: { jobs: rows, total_count: rows.length } });
  const ok = row(jobs(pausedList()));
  assert.deepEqual([ok.ci, ok.fullTier, ok.suggest], ["success", true, "LAND"]);
  for (const first of [jobs([...pausedList(), { name: "Workflow and shader lints", conclusion: "failure", steps: [] }]), { error: "HTTP 502" }]) {
    const r = row(first);
    assert.deepEqual([r.ci, r.fullTier, r.suggest], ["retried", false, "FIX"]);
  }
});

test("measure: failing jobs come from the failed run; --pr reads one PR", () => {
  const prs = [prObj(1, { auto_merge: { merge_method: "squash" } }), prObj(2)];
  const { request, calls } = fakeApi({
    prs,
    runsBySha: { [SHA(1)]: [{ id: 77, status: "completed", conclusion: "failure" }] },
    jobsByRun: { 77: [{ name: "page", conclusion: "timed_out" }] },
    checksBySha: { [SHA(1)]: guard("failure"), [SHA(2)]: guard() },
  });
  const all = measure({ request });
  assert.deepEqual(all.rows.map((r) => [r.number, r.suggest]), [[1, "FOREIGN-ARM"], [2, "WAIT"]]);
  assert.deepEqual(all.rows[0].failing, ["page"]);
  calls.length = 0;
  const one = measure({ request, only: 2 });
  assert.deepEqual(one.rows.map((r) => r.number), [2]);
  assert.ok(!calls.includes("pulls/1"));
});

test("measure --pr: armed siblings on any page never hold a row back (no armed cap), and their CI details are not read", () => {
  for (const methods of [["merge", "merge"], ["squash", "rebase"], ["merge", null]]) {
    const prs = Array.from({ length: 101 }, (_, i) => prObj(i + 1, { draft: true }));
    prs[0] = prObj(1, { auto_merge: { merge_method: methods[0] } });
    prs[2] = prObj(3);
    if (methods[1]) prs[100] = prObj(101, { auto_merge: { merge_method: methods[1] } });
    const { request, calls } = fakeApi({
      prs,
      runsBySha: { [SHA(3)]: [{ id: 77, status: "completed", conclusion: "success" }] },
      jobsByRun: { 77: fullJobs() }, checksBySha: { [SHA(3)]: guard() },
    });
    const all = measure({ request });
    const expected = "LAND";
    assert.equal(all.rows.find((r) => r.number === 3).suggest, expected);
    calls.length = 0;
    const one = measure({ request, only: 3 });
    assert.equal(one.ok, true);
    assert.deepEqual(one.rows.map((r) => [r.number, r.suggest]), [[3, expected]], methods.join("/"));
    assert.ok(calls.some((q) => q.startsWith("pulls?") && q.includes("page=2")));
    assert.deepEqual(calls.filter((q) => /^pulls\/\d+$/.test(q)), ["pulls/3"]);
    assert.ok(!calls.some((q) => q.includes(`head_sha=${SHA(1)}`) || q.startsWith(`commits/${SHA(101)}/`)),
      "siblings need metadata, not per-PR CI inspection");
  }
});

test("measure --pr reads the selected PR's own armed state from its detail", () => {
  const prs = [prObj(1, { auto_merge: { merge_method: "merge" } }), prObj(3, { auto_merge: { merge_method: "merge" } })];
  const { request } = fakeApi({ prs,
    runsBySha: { [SHA(3)]: [{ id: 77, status: "completed", conclusion: "success" }] },
    jobsByRun: { 77: fullJobs() }, checksBySha: { [SHA(3)]: guard() },
  });
  const v = measure({ only: 3, request: (q) => q === "pulls/3" ? { json: prObj(3) } : request(q) });
  assert.equal(v.rows[0].suggest, "LAND", "the detail says not armed: the row suggests the land label");
});

test("measure --pr on a PR that is closed or targets another base is a bad-args error", () => {
  const { request } = fakeApi({ prs: [prObj(4, { state: "closed" }), prObj(6, { base: { ref: "main" } })] });
  for (const n of [4, 6]) {
    const v = measure({ request, only: n });
    assert.equal(v.ok, false);
    assert.equal(v.badArgs, true);
    assert.match(v.error, new RegExp(`PR #${n} is not open into`));
  }
});

test("measure: a failed open-PR LIST read still fails the whole board", () => {
  const v = measure({ request: fakeApi({ prs: [prObj(1)], fail: "pulls?" }).request });
  assert.equal(v.ok, false);
  assert.match(v.error, /HTTP 500/);
  assert.deepEqual(v.rows, []);
});

test("measure: one PR's failed read degrades that row only (#7824: jobs HTTP 502 blanked the board)", () => {
  const green = (id) => [{ id, status: "completed", conclusion: "success" }];
  const prs = [prObj(1), prObj(2), prObj(3, { draft: true })];
  const opts = {
    prs, runsBySha: { [SHA(1)]: green(91), [SHA(2)]: green(92), [SHA(3)]: green(93) },
    jobsByRun: { 91: fullJobs(), 92: fullJobs() }, checksBySha: { [SHA(1)]: guard(), [SHA(2)]: guard(), [SHA(3)]: guard() },
  };
  for (const [where, read] of [["pulls/1", "detail"], [`head_sha=${SHA(1)}`, "runs"], [`commits/${SHA(1)}/check-runs`, "check-runs"], ["runs/91/jobs", "jobs"]]) {
    const v = measure({ request: fakeApi({ ...opts, fail: where }).request });
    assert.equal(v.ok, true, where);
    assert.deepEqual(v.rows.map((r) => r.number), [1, 2, 3], `${where}: every row survives`);
    const r1 = v.rows[0];
    assert.match(r1.readError, new RegExp(`^${read}: HTTP 500`), where);
    assert.equal(r1.suggest, "WAIT", `${where}: an unread row is never LAND/READY`);
    assert.match(r1.why, /read failed/);
    if (read === "runs") assert.equal(r1.ci, "unknown");
    if (read === "check-runs") assert.equal(r1.ready, "unknown");
    assert.deepEqual(v.rows.slice(1).map((r) => [r.suggest, r.readError]), [["LAND", undefined], ["READY", undefined]], where);
    assert.deepEqual(degraded(v).map((r) => r.number), [1]);
    assert.match(brief(v), /, 1 degraded \(a read failed\)$/);
    assert.match(brief(v), /read error: /);
    assert.match(render(v), /WAIT \(READ-ERROR\)/);
    assert.match(render(v).split("\n").at(-1), /degraded \(#1/);
  }
});

test("--alarm never counts a degraded row as stalled, and decide puts readError first", () => {
  const row = { number: 1, draft: false, ci: "success", ready: "passed", hold: false, ciAt: "2026-01-01T00:00:00Z" };
  assert.equal(stalled([row]).length, 1);
  assert.equal(stalled([{ ...row, readError: "jobs: HTTP 502" }]).length, 0);
  assert.equal(decide({ ...base, readError: "jobs: HTTP 502" }).action, "WAIT");
  assert.equal(decide({ ...base, draft: true, readError: "runs: HTTP 504" }).action, "WAIT");
  assert.equal(degraded(evaluate([{ pr: prObj(1) }])).length, 0);
});

test("measure without a token reports the hint (no request leaves the box)", () => {
  const spawned = [];
  const v = measure({ run: (...a) => { spawned.push(a); return { status: 1 }; }, env: {}, gh: () => null });
  assert.equal(v.ok, false);
  assert.match(v.error, /GH_TOKEN/);
  assert.equal(spawned.length, 0);
});

test("only GET requests are ever issued: every curl the default transport spawns is a bare GET", () => {
  const prs = [prObj(1), prObj(2, { draft: true })];
  const spawned = [];
  const answer = (url) => {
    const qs = url.split("/repos/brycejmurrin/f1-game/")[1];
    return fakeApi({ prs, checksBySha: { [SHA(1)]: guard(), [SHA(2)]: guard() } }).request(qs);
  };
  const run = (cmd, args, opts) => {
    spawned.push({ cmd, args, opts });
    if (args.includes("--parallel")) {
      // The prefetch round: ONE curl --parallel fed a GET-only config on stdin (answers go to the `output` files).
      const urls = [...opts.input.matchAll(/^url = "(.*)"$/gm)].map((m) => m[1]);
      const outs = [...opts.input.matchAll(/^output = (".*")$/gm)].map((m) => JSON.parse(m[1]));
      assert.ok(!/^(request|data|form|upload-file|json)\b/m.test(opts.input), "the batch config is GET-only");
      let stdout = "";
      urls.forEach((u, i) => { const f = answer(u); fs.writeFileSync(outs[i], JSON.stringify(f.json)); stdout += `=${i} ${f.error ? 500 : 200} \n`; });
      return { status: 0, stdout, stderr: "" };
    }
    const url = args.find((a) => a.startsWith("https://api.github.com/repos/"));
    const f = answer(url);
    return { status: 0, stdout: `${JSON.stringify(f.json)}\n${f.error ? 500 : 200}`, stderr: "" };
  };
  const v = measure({ run, env: { GH_TOKEN: "t0k3n" } });
  assert.equal(v.ok, true, v.error);
  assert.ok(spawned.length > 4);
  for (const { cmd, args, opts } of spawned) {
    assert.equal(cmd, "curl");
    for (const bad of ["-X", "--request", "-d", "--data", "--data-raw", "--data-binary", "--data-urlencode", "-F", "--form", "-T", "--upload-file", "--json", "-G"]) {
      assert.ok(!args.includes(bad), `curl got ${bad}`);
    }
    assert.ok(args.every((a) => !/^(POST|PUT|PATCH|DELETE)$/i.test(a)));
    if (!args.includes("--parallel")) assert.ok(args.some((a) => /^https:\/\/api\.github\.com\/repos\/brycejmurrin\/f1-game\//.test(a)));
    assert.ok(!args.join(" ").includes("t0k3n"), "the token never appears in argv");
    assert.match(opts.input, /Authorization: Bearer t0k3n/);
  }
});

test("evaluate + render: PLAN is done/items from the body, the hold LABEL is flagged, the land label shows in STATE, no armed cap", () => {
  const body = "## Plan\n- [x] a — sha\n- [ ] **now:** b\n- [ ] ~~c~~ — dropped\n";
  // A ready-tier run posts the `CI` check-run: the train's CI credit (merge-gate ciVerdict) for the `land` row.
  const ciCheck = { id: 2, name: "CI", status: "completed", conclusion: "success", app: { slug: "github-actions" } };
  const green = (pr) => ({ pr, runs: [{ id: 1, status: "completed", conclusion: "success" }], jobs: fullJobs(), jobsRunId: 1, checkRuns: [...guard(), ciCheck] });
  const items = [
    green(prObj(1, { auto_merge: { merge_method: "merge" } })),
    green(prObj(2, { body })),
    green(prObj(3, { labels: [{ name: "hold" }] })),
    green(prObj(4)),
    green(prObj(5)),
    green(prObj(6, { body: "MERGE-HOLD: Bryce\n" })),
    green(prObj(7, { labels: [{ name: "land" }, { name: "lane:claude" }] })),
  ];
  const r = evaluate(items);
  assert.deepEqual(r.rows.map((x) => x.suggest), ["NONE", "WAIT", "WAIT", "LAND", "LAND", "LAND", "NONE"],
    "an open Plan and the hold label wait; no cap on LAND; a legacy MERGE-HOLD: line vetoes nothing; land → NONE");
  assert.match(r.rows[1].why, /1 Plan item\(s\) are open/);
  assert.deepEqual([r.rows[2].hold, r.rows[5].hold, r.rows[5].mergeHold, r.rows[6].land], [true, false, true, true]);
  const lines = render(r).split("\n");
  assert.match(lines[2], /\s2\/3\s+WAIT$/, "two of three items closed (one ticked, one struck)");
  assert.match(lines[3], /WAIT \(HOLD\)$/);
  assert.equal(lines[6].endsWith("LAND (MERGE-HOLD: legacy)"), true);
  assert.deepEqual([lines[7].includes(" ready+land "), lines[7].endsWith(" NONE")], [true, true]);
});

// 2026-10-18 dry runs: the board said ARM for #2737 (ready-gate exit 1, plan-open)
// and READY for #2789 (a hold). Neither may fire on such a row; the veto is now the `hold` label.
test("suggest: the hold label never yields LAND or READY, at any gate/ci state", () => {
  for (const draft of [false, true]) {
    for (const ci of ["success", "in_progress", "queued", "none"]) {
      const row = { ...base, draft, ci, hold: true };
      const d = decide(row, ctx());
      assert.ok(!["LAND", "READY"].includes(d.action), `${draft ? "draft" : "ready"} ci=${ci}: ${d.action}`);
    }
    const green = decide({ ...base, draft, hold: true }, ctx());
    assert.equal(green.action, "WAIT");
    assert.equal(green.why.includes("hold label"), true);
  }
  const item = (draft) => ({ pr: prObj(1, { draft, labels: [{ name: "hold" }] }), runs: [{ id: 1, status: "completed", conclusion: "success" }], jobs: fullJobs(), jobsRunId: 1, checkRuns: guard() });
  assert.equal(evaluate([item(true)]).rows[0].suggest, "WAIT", "#2789: no READY under a hold");
  assert.equal(evaluate([item(false)]).rows[0].suggest, "WAIT");
});

test("suggest: an open Plan item (ready-gate plan-open) never yields LAND", () => {
  const open = { state: "open", items: 3, open: ["**now:** b"] };
  const d = decide({ ...base, plan: open }, ctx());
  assert.equal(d.action, "WAIT");
  assert.match(d.why, /Plan item\(s\) are open/);
  assert.equal(suggest({ ...base, plan: { state: "done", items: 3, open: [] } }, ctx()), "LAND");
  assert.equal(suggest({ ...base, plan: { state: "none", items: 0, open: [] } }, ctx()), "LAND", "no Plan: ready-gate only warns");
  // #2737 end to end: the body is parsed by ready-gate's own planVerdict.
  const body = "## Plan\n- [x] a — sha\n- [ ] **now:** b\n";
  const r = evaluate([{ pr: prObj(2737, { body }), runs: [{ id: 1, status: "completed", conclusion: "success" }], jobs: fullJobs(), jobsRunId: 1, checkRuns: guard() }]);
  assert.equal(r.rows[0].plan.state, "open");
  assert.equal(r.rows[0].suggest, "WAIT");
});

// The ci-watch skill and the ci-watcher / merge-desk agents were deleted with the
// retired Merge Desk (system audit 2026-10-26); their pins went with them.

test("--alarm: ready + green + no hold + no ci run for 12 h is a stall; drafts, holds, reds and fresh pushes are not", () => {
  const now = Date.parse("2026-10-26T12:00:00Z");
  const old = "2026-10-25T20:00:00Z", fresh = "2026-10-26T10:00:00Z";
  const item = (n, over = {}, at = old, conclusion = "success") => ({ pr: prObj(n, over),
    runs: [{ id: n, status: "completed", conclusion, created_at: at }], jobs: fullJobs(), jobsRunId: n, checkRuns: guard() });
  const r = evaluate([item(1), item(2, { draft: true }), item(3, { labels: [{ name: "hold" }] }), item(4, {}, old, "failure"), item(5, {}, fresh),
    item(6, { auto_merge: { merge_method: "merge" } })]);
  assert.equal(r.rows[0].ciAt, old, "the row carries the head run's created_at");
  assert.deepEqual(stalled(r.rows, { now }).map((x) => x.number), [1, 6]);
  const lines = alarmLines(r.rows, { now });
  assert.match(lines[0], /^#1 STALLED 16h ready\+green, no hold, no push/);
  assert.match(lines[1], /armed merge/);
  assert.equal(lines.at(-1), "= alarm 2 stalled (ready > 12 h, green, no hold, no push)");
  assert.equal(alarmLines([], { now }).at(-1), "= alarm none (ready > 12 h, green, no hold, no push)");
  assert.equal(ALARM_HOURS, 12);
});

test("measure: one recent ci.yml page answers covered heads; only uncovered heads get their own runs read", () => {
  const prs = [prObj(1), prObj(2), prObj(3)];
  const { request, calls } = fakeApi({ prs, checksBySha: { [SHA(1)]: guard(), [SHA(2)]: guard(), [SHA(3)]: guard() },
    runsBySha: { [SHA(3)]: [{ id: 30, status: "completed", conclusion: "success" }] } });
  const recent = [{ id: 10, head_sha: SHA(1), status: "completed", conclusion: "failure" }, { id: 20, head_sha: SHA(2), status: "in_progress" }];
  const v = measure({ request: (q) => q === "actions/workflows/ci.yml/runs?per_page=100" ? (calls.push(q), { json: { workflow_runs: recent } }) : request(q) });
  assert.deepEqual(v.rows.map((r) => r.ci), ["failure", "in_progress", "success"]);
  assert.deepEqual(calls.filter((q) => q.includes("head_sha=")), [`actions/workflows/ci.yml/runs?head_sha=${SHA(3)}&per_page=20`]);
  assert.equal(calls.filter((q) => q === "actions/workflows/ci.yml/runs?per_page=100").length, 1);
  assert.ok(v.requests.requests >= 1, "the snapshot's request count rides on the result");
  const failed = measure({ request: (q) => q === "actions/workflows/ci.yml/runs?per_page=100" ? { error: "HTTP 502" } : request(q) });
  assert.equal(failed.ok, true, `the recent page is advisory: a failure falls back to per-head reads (${failed.error})`);
});

// tools/lib/pr-snapshot.mjs — the shared per-PR reads behind pr-board, needs-sync,
// session-status --pr and queue-depth (pinned here: pr-board is its main reader).
import { createSnapshot, loadStore, saveStore, runsByHead } from "../../tools/lib/pr-snapshot.mjs";

test("pr-snapshot: one process never asks the same URL twice; errors are not memoised; stats count requests", () => {
  const calls = [];
  let fail = true;
  const snap = createSnapshot({ request: (q) => { calls.push(q); if (q === "pulls/9" && fail) { fail = false; return { error: "HTTP 502" }; } return { json: { q } }; } });
  assert.ok(snap.pr(9).error);
  assert.deepEqual(snap.pr(9).json, { q: "pulls/9" }, "a failed read is retried on the next ask");
  snap.pr(9); snap.checkRuns("abc"); snap.checkRuns("abc");
  assert.deepEqual(calls, ["pulls/9", "pulls/9", "commits/abc/check-runs?per_page=100"]);
  assert.deepEqual(snap.stats(), { requests: 3, cached: 0 });
  assert.equal(snap.prsForBranch("cursor/x").json.q, "pulls?head=brycejmurrin:cursor%2Fx&state=open&per_page=10");
});

test("pr-snapshot: the ETag store round-trips through artifacts/ and a 304 reuse is counted", () => {
  const dir = path.join(ROOT, "artifacts", "tmp", `pr-snapshot-${process.pid}`);
  const file = path.join(dir, "etags.json");
  try {
    const url = "https://api.github.com/repos/brycejmurrin/f1-game/pulls/1";
    saveStore(new Map([[url, { etag: 'W/"a"', json: { number: 1 } }]]), file);
    assert.deepEqual(loadStore(file).get(url), { etag: 'W/"a"', json: { number: 1 } });
    fs.writeFileSync(file, "not json");
    assert.equal(loadStore(file).size, 0, "a corrupt cache is an empty cache, never a crash");
    saveStore(new Map([[url, { etag: 'W/"a"', json: { number: 1 } }]]), file);
    const seen = [];
    const run = (_c, args) => { seen.push(args); return { status: 0, stdout: '\n304 W/"a"' }; };
    const snap = createSnapshot({ cacheFile: file, run, env: { GH_TOKEN: "t" } });
    assert.deepEqual(snap.pr(1), { json: { number: 1 }, cached: true });
    assert.ok(seen[0].includes('If-None-Match: W/"a"'), "the stored ETag rides the next process's GET");
    assert.deepEqual(snap.stats(), { requests: 1, cached: 1 });
    snap.save();
    assert.ok(loadStore(file).has(url));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual([...runsByHead([{ head_sha: "a", id: 1 }, { head_sha: "a", id: 2 }, { id: 3 }]).get("a")].map((r) => r.id), [1, 2]);
});

test("--brief: one line per PR with the fields an orchestrator acts on, then a tally line", () => {
  const rows = [
    { number: 7, draft: true, land: false, ci: "success", ready: "passed", suggest: "SYNC", sha: "1234567" + SHA(1), owner: "claude:session_01ABC", title: "garage: works sheet", mergeableState: "dirty", failing: [],
      why: "merge conflict with the deploy branch", plan: { state: "open", items: 14, open: ["Close #1 as stale", "**now:** hold the sync push until #2 merges"] } },
    { number: 8, draft: false, land: true, hold: true, ci: "failure", ready: "pending", suggest: "FIX", sha: "7654321" + SHA(2), owner: null, title: "t", mergeableState: "blocked", failing: ["Structural guards"], why: "", plan: { state: "none" } },
  ];
  const out = brief({ rows }, { sync: { 7: { ok: true, verdict: "conflict" } } }).split("\n");
  assert.equal(out.length, 3);
  assert.equal(out[0], "#7 draft ci=success ready=passed merge=- → SYNC | 1234567 | plan 12/14 | session_01ABC | garage: works sheet | conflict; sync conflict | merge conflict with the deploy branch | now: hold the sync push until #2 merges");
  assert.equal(out[1], "#8 ready+land ci=failure ready=pending merge=- → FIX | 7654321 | plan - | - | t | HOLD; red: Structural guards");
  assert.equal(out[2], "= pr-board: 2 open (1 SYNC, 1 FIX)");
  assert.equal(brief({ rows: [] }), "= pr-board: 0 open");
  const cli = (...a) => { try { execFileSync(process.execPath, [path.join(ROOT, "tools/ci/pr-board.mjs"), ...a], { encoding: "utf8", stdio: "pipe" }); return 0; } catch (e) { return e.status; } };
  assert.equal(cli("--brief", "--json"), 2, "--brief with --json is a usage error, before any request");
  // #13119 m2: --state was read only on the --sessions text path; both dead combinations now refuse before any request.
  assert.equal(cli("--state", "scratch/orch/state.json"), 2, "--state without --sessions is a usage error");
  assert.equal(cli("--sessions", "page.json", "--state", "scratch/orch/state.json", "--json"), 2, "--state with --json is a usage error");
});

// #5847: the owner lease (skill `steward` §Lane 3) and the churn flag, from fixtures.
const LEASE = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/pr-board/lease-churn.json"), "utf8"));

test("lease + churn: owner, until-time, live/lapsed/parked/open/none and distinct adopters per fixture PR", () => {
  const now = Date.parse(LEASE.now);
  const items = LEASE.prs.map((f) => ({ pr: prObj(f.number, { body: f.body, labels: f.labels }), runs: [], checkRuns: guard(), comments: f.comments }));
  const r = evaluate(items, { now });
  for (const f of LEASE.prs) {
    const row = r.rows.find((x) => x.number === f.number);
    assert.deepEqual({ owner: row.owner, lease: row.lease, adopted: row.adopted, churn: row.churn }, f.expect, `#${f.number}`);
  }
  assert.equal(r.rows.find((x) => x.number === 11).leaseUntil, "2026-11-19T14:00Z");
  const byNo = (n) => r.rows.find((x) => x.number === n);
  assert.deepEqual([11, 12, 13, 15, 16].map((n) => leaseLabel(byNo(n), now)), ["live 2h", "lapsed 3h", "parked", "open", "-"]);
  const cells = (line) => line.split(/\s{2,}/);
  const table = render(r, { now }).split("\n");
  assert.deepEqual(cells(table[0]).slice(2, 5), ["OWNER", "LEASE", "ADOPTED"]);
  assert.deepEqual(cells(table.find((l) => l.startsWith("#12 "))).slice(3, 5), ["lapsed 3h", "3 churn"]);
  const flags = (n) => brief(r, { now }).split("\n").find((l) => l.startsWith(`#${n} `)).split(" | ")[5];
  assert.equal(flags(12), "lease lapsed 3h; churn: adopted 3x");
  assert.equal(flags(13), "lease parked");
  assert.equal(flags(16), "ready, ci none: the full tier is not green on the head", "owner: none prints no lease flag");
});

test("lease: a parked lease lapses PARK_GRACE_HOURS past its until-time; an unparsable until-time is an open lease", () => {
  const until = "2026-11-19T00:00:00Z";
  const t0 = Date.parse(until);
  assert.equal(leaseState({ owner: "claude:s", until, labels: ["needs-decision"] }, t0 + (PARK_GRACE_HOURS - 1) * 3600e3), "parked");
  assert.equal(leaseState({ owner: "claude:s", until, labels: ["needs-decision"] }, t0 + (PARK_GRACE_HOURS + 1) * 3600e3), "lapsed");
  assert.equal(leaseState({ owner: "claude:s", until, labels: [] }, t0 - 1), "live");
  assert.deepEqual(handoffLease("```handoff\nowner: claude:s until soon\n```"), { owner: "claude:s", until: null }, "an unparsable until-time: the owner holds an open lease");
  assert.equal(handoffOwner("no block"), "-");
  assert.equal(CHURN_ADOPTIONS, 3);
  assert.deepEqual(adopters(LEASE.prs[1].comments, 12), ["claude:session_a", "claude:session_b", "claude:session_old"]);
});

test("measure reads every comment page, so adoptions older than the newest 100 comments still count", () => {
  const pr = prObj(1, { comments: 102 });
  const page1 = [{ created_at: "2026-11-10T00:00:00Z", body: "adopts PR #1 — claude:s1" }, ...Array.from({ length: 99 }, () => ({ body: "x" }))];
  const page2 = [{ created_at: "2026-11-12T00:00:00Z", body: "adopts PR #1 — claude:s2" }, { created_at: "2026-11-13T00:00:00Z", body: "adopts PR #1 — claude:s3" }];
  const { request: inner } = fakeApi({ prs: [pr], checksBySha: { [SHA(1)]: guard() } });
  const request = (qs) => {
    const m = /^issues\/1\/comments\?per_page=100&page=(\d+)/.exec(qs);
    return m ? { json: m[1] === "1" ? page1 : page2 } : inner(qs);
  };
  const v = measure({ request, only: 1 });
  assert.equal(v.ok, true, v.error);
  assert.deepEqual([v.rows[0].adopted, v.rows[0].churn], [3, true]);
});

test("measure withholds ownership when a comment page is unavailable, malformed, short, or capped", () => {
  const body = "```handoff\nhead: aaaa\nowner: cloud:old until 2099-01-01T00:00:00Z\n```";
  const page1 = [{ created_at: "2026-12-01T04:00:00Z", body: "releases PR #1 — cloud:old" },
    ...Array.from({ length: 99 }, () => ({ body: "filler" }))];
  const page2 = [{ created_at: "2026-12-01T05:00:00Z", body: "adopts PR #1 — cloud:new" }];
  const observe = (page, total = 101) => {
    const { request } = fakeApi({ prs: [prObj(1, { body, comments: total }), prObj(2, { draft: true })],
      runsBySha: { [SHA(2)]: [{ id: 92, status: "completed", conclusion: "success" }] },
      checksBySha: { [SHA(1)]: guard(), [SHA(2)]: guard() } });
    return measure({ request: (qs) => /^issues\/1\/comments\?/.test(qs)
      ? (qs.endsWith("page=1") ? { json: page1 } : page)
      : request(qs) });
  };
  for (const [page, total, error] of [
    [{ error: "HTTP 502" }, 101, "comments page 2: HTTP 502"],
    [{ json: {} }, 101, "comments page 2: malformed comment data"],
    [{ json: [null] }, 101, "comments page 2: malformed comment data"],
    [{ json: [{ ...page2[0], created_at: "unknown" }] }, 101, "comments page 2: malformed comment data"],
    [{ json: [] }, 101, "comments page 2: short page for 101 comments"],
    [{ json: page2 }, 1001, "comments: 11 pages exceed the 10-page limit"],
  ]) {
    const v = observe(page, total);
    assert.equal(v.ok, true);
    const [unknown, other] = v.rows;
    assert.equal(unknown.ownershipReadError, error);
    assert.deepEqual([unknown.owner, unknown.lease, unknown.adopted, unknown.churn, unknown.adoptedUnleased, unknown.suggest],
      ["cloud:old", "unknown", null, null, null, "WAIT"]);
    assert.equal(unknown.why, `ownership unknown (${error}): re-run the board`);
    assert.equal(brief(v).split("\n")[0].split(" | ")[5], "lease unknown");
    assert.deepEqual(render(v).split("\n")[1].split(/\s+/).slice(3, 5), ["unknown", "unknown"]);
    assert.equal(other.suggest, "READY");
    assert.equal(other.ownershipReadError, undefined);
  }
  const recovered = observe({ json: page2 }).rows[0];
  assert.equal(recovered.ownershipReadError, undefined);
  assert.deepEqual([recovered.lease, recovered.adopted, recovered.churn, recovered.adoptedUnleased], ["live", 1, false, "cloud:new"]);
});

test("measure prefetches the per-PR reads in parallel rounds, not 3N sequential GETs (#6501 row 11)", () => {
  const prs = [1, 2, 3, 4].map((n) => prObj(n));
  const { request, calls } = fakeApi({ prs, checksBySha: Object.fromEntries(prs.map((p) => [p.head.sha, guard()])) });
  const rounds = [];
  const batch = (urls) => {
    rounds.push(urls);
    return new Map(urls.map((u) => [u, request(u.slice(u.indexOf("/repos/") + 7).replace(/^[^/]+\/[^/]+\//, ""))]));
  };
  const snapshot = createSnapshot({ request, batch, cacheFile: null });
  const v = measure({ snapshot });
  assert.equal(v.ok, true);
  assert.equal(rounds.length, 2, "one round for the PRs, one for their heads");
  assert.equal(rounds[0].filter((u) => /pulls\/\d+$/.test(u)).length, 4);
  assert.equal(rounds[1].filter((u) => /check-runs/.test(u)).length, 4);
  // each per-PR path is fetched once: the loop reuses the prefetched memo
  assert.equal(calls.filter((c) => /^pulls\/\d+$/.test(c)).length, 4);
  assert.equal(calls.filter((c) => /check-runs/.test(c)).length, 4);
});

test("measure pools later check-run pages, comment pages and job pages, and does not add GETs", () => {
  const pad = (name, n) => Array.from({ length: n }, (_, i) => ({ name: `${name}-${i}`, conclusion: "success", status: "completed" }));
  const comments = [1, 2].map((id) => ({ id, body: "note", created_at: "2026-12-01T00:00:00Z" }));
  const prs = [prObj(1, { comments: 2 }), prObj(2, { draft: true }), prObj(3)];
  const fullSha = new Set([SHA(1), SHA(3)]);
  const make = () => {
    const calls = [];
    const request = (qs) => {
      calls.push(qs);
      const page = Number(/[?&]page=(\d+)/.exec(qs)?.[1] || 1);
      if (qs.startsWith("pulls?")) return { json: prs.slice((page - 1) * 100, page * 100) };
      if (/^pulls\/\d+$/.test(qs)) {
        const p = prs.find((x) => x.number === Number(qs.slice(6)));
        return p ? { json: p } : { error: "HTTP 404" };
      }
      if (qs === "actions/workflows/ci.yml/runs?per_page=100") {
        return { json: { workflow_runs: [77, 78].map((id, i) => ({ id, head_sha: SHA(i === 0 ? 1 : 3), status: "completed", conclusion: "success" })) } };
      }
      if (qs.startsWith("actions/workflows/ci.yml/runs?head_sha=")) return { json: { workflow_runs: [] } };
      if (/^commits\/[0-9a-f]+\/check-runs/.test(qs)) {
        const sha = qs.split("/")[1];
        if (fullSha.has(sha)) return { json: { check_runs: page === 1 ? pad("check", 100) : guard() } };
        return { json: { check_runs: page === 1 ? guard() : [] } };
      }
      if (/^commits\/[0-9a-f]+\/statuses/.test(qs)) return { json: [] };
      if (qs.startsWith("branches/")) return { json: { commit: { sha: "b".repeat(40) } } };
      if (/^actions\/runs\/(77|78)\/jobs/.test(qs)) return { json: { jobs: page === 1 ? pad("pad", 100) : page === 2 ? fullJobs() : [] } };
      if (qs.startsWith("issues/1/comments")) return { json: comments };
      return { error: `unexpected ${qs}` };
    };
    return { request, calls };
  };
  const serial = make();
  const pooled = make();
  const rounds = [];
  const batch = (urls) => {
    rounds.push(urls);
    return new Map(urls.map((u) => [u, pooled.request(u.slice(u.indexOf("/repos/") + 7).replace(/^[^/]+\/[^/]+\//, ""))]));
  };
  const vSerial = measure({ request: serial.request });
  const vPooled = measure({ snapshot: createSnapshot({ request: pooled.request, batch, cacheFile: null }) });
  const sig = (v) => v.rows.map((r) => [r.number, r.suggest, r.ready, r.ci, r.fullTier, r.failing.join(","), r.readError || "", r.ownershipReadError || ""]);
  assert.equal(vSerial.ok && vPooled.ok, true);
  assert.deepEqual(sig(vPooled), sig(vSerial));
  assert.deepEqual(sig(vPooled).filter((r) => r[0] !== 2).map((r) => r.slice(0, 5)), [
    [1, "LAND", "passed", "success", true],
    [3, "LAND", "passed", "success", true],
  ]);
  assert.deepEqual(pooled.calls.slice().sort(), serial.calls.slice().sort(), "pooling does not add or drop a GET");
  assert.equal(new Set(pooled.calls).size, pooled.calls.length, "each pooled URL is fetched once");
  const flat = rounds.flat();
  assert.ok(flat.some((u) => u.includes("issues/1/comments")), "comment pages are prefetched");
  assert.ok(flat.some((u) => /check-runs\?/.test(u) && u.includes("page=2")), "check-run page 2 is prefetched");
  assert.ok(flat.some((u) => /runs\/77\/jobs/.test(u) && u.includes("page=1")), "job page 1 is prefetched");
  assert.ok(flat.some((u) => /runs\/77\/jobs/.test(u) && u.includes("page=2")), "job page 2 is prefetched");
});

test("measure --pr a,b reads only those PRs and brief prints one line each (#8055 S2)", () => {
  const prs = [prObj(1), prObj(2), prObj(3)];
  const { request, calls } = fakeApi({ prs, checksBySha: { [SHA(1)]: guard(), [SHA(2)]: guard(), [SHA(3)]: guard() } });
  const v = measure({ request, only: [1, 3] });
  assert.equal(v.ok, true);
  assert.deepEqual(v.rows.map((r) => r.number), [1, 3]);
  assert.deepEqual(calls.filter((c) => /^pulls\/\d+$/.test(c)), ["pulls/1", "pulls/3"], "only the listed PRs are read");
  const lines = brief(v).split("\n");
  assert.equal(lines.filter((l) => /^#\d+ /.test(l)).length, 2);
  assert.equal(lines.at(-1).split(" (")[0], "= pr-board: 2 open");
});

test("measure --pr a,b skips a closed or merged number instead of failing the board (#8079 review F1)", () => {
  const prs = [prObj(1), prObj(2, { state: "closed" }), prObj(3)];
  const { request } = fakeApi({ prs, checksBySha: { [SHA(1)]: guard(), [SHA(3)]: guard() } });
  const v = measure({ request, only: [1, 2, 3] });
  assert.equal(v.ok, true);
  assert.deepEqual(v.rows.map((r) => r.number), [1, 3]);
  assert.deepEqual(v.skipped, [2]);
});

test("mergedSince reports the page cap when it stops paging there (#8079 review F2)", () => {
  const T = "2026-12-01T18:00:00.000Z";
  const full = Array.from({ length: 100 }, (_, i) => ({ number: i + 1, merged_at: "2026-12-01T19:00:00Z", updated_at: "2026-12-01T19:00:00Z" }));
  assert.equal(mergedSince(T, { request: () => ({ json: full }), maxPages: 2 }).capped, 2);
  assert.equal(mergedSince(T, { request: () => ({ json: full.slice(0, 5) }) }).capped, undefined);
});

test("mergedSince: merged at/after T only, oldest first; stops paging once a page ends before T (#8055 S2)", () => {
  const T = "2026-12-01T18:00:00.000Z";
  const row = (n, merged, updated = merged) => ({ number: n, title: `t${n}`, merged_at: merged, updated_at: updated, head: { ref: `b${n}` }, html_url: `u${n}` });
  const calls = [];
  const request = (q) => { calls.push(q); return { json: [row(5, "2026-12-01T19:00:00Z"), row(4, null, "2026-12-01T18:30:00Z"), row(3, "2026-12-01T18:10:00Z"), row(2, "2026-12-01T17:00:00Z", "2026-12-01T18:20:00Z"), row(1, "2026-12-01T16:00:00Z")] }; };
  const m = mergedSince(T, { request });
  assert.deepEqual(m.prs.map((p) => p.number), [3, 5], "#2 merged before T (updated after it), #4 closed unmerged");
  assert.deepEqual(Object.keys(m.prs[0]), ["number", "title", "mergedAt", "head", "url"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0], "pulls?state=closed&base=claude%2Ff1-game-project-26h3ng&sort=updated&direction=desc&per_page=100&page=1");
  assert.deepEqual(mergedLines(T, m.prs).at(-1), `= merged since ${T}: 2`);
  assert.equal(mergedSince(T, { request: () => ({ error: "HTTP 500" }) }).error, "closed PR list: HTTP 500");
  assert.equal(parseSince("2h", Date.parse(T)), "2026-12-01T16:00:00.000Z");
  assert.equal(parseSince("later"), null);
});

test("CLI: --pr list and --merged-since usage errors exit 2 before any read", () => {
  for (const args of [["--pr", "1,x"], ["--merged-since", "soon"], ["--merged-since", "3h", "--brief"]]) {
    let code = 0;
    try { execFileSync(process.execPath, [path.join(ROOT, "tools/ci/pr-board.mjs"), ...args], { stdio: "pipe", env: { ...cleanEnv(), GH_TOKEN: "", GITHUB_TOKEN: "" } }); }
    catch (e) { code = e.status; }
    assert.equal(code, 2, args.join(" "));
  }
});

// pr-board --taps (#7739 R6, #7905 m2, #8022): the ready + `land` PRs whose merge gate refused ONLY `config` and/or
// `raise`, so the orchestrator asks Bryce for those taps in one batch.

const TAP_NOW = Date.parse("2026-12-03T23:00:00Z");
const GATE_ROWS = ["open", "hold", "plan", "ci", "base", "config", "raise", "memory", "gen", "ratchets", "retest"];
/** The `gate` status line land.yml posts (merge-gate's `= merge-gate refused — row=ok|FAIL …`), cut at 140 chars. */
const gateLine = (fail) => `= merge-gate refused — ${GATE_ROWS.map((r) => `${r}=${fail.includes(r) ? "FAIL" : "ok"}`).join(" ")}`.slice(0, 140);
const tapItem = (n, { fail, ci = "success", jobs = [], labels = ["land"], draft = false, description } = {}) => ({
  pr: { number: n, title: `PR ${n}`, draft, body: "", labels: labels.map((name) => ({ name })), head: { ref: `claude/b${n}`, sha: SHA(n) }, auto_merge: null, mergeable_state: "blocked" },
  runs: [{ id: n, status: "completed", conclusion: ci, created_at: "2026-12-03T21:00:00Z" }],
  jobs,
  jobsRunId: n,
  checkRuns: [{ name: "Structural guards", status: "completed", conclusion: "success", head_sha: SHA(n) }],
  statuses: [{ context: "gate", state: "failure", description: description ?? gateLine(fail), created_at: "2026-12-03T22:00:00Z" }],
});

test("the gate line keeps every row within 140 chars, so a full refusal reads as complete", () => {
  assert.ok(gateLine(["config"]).length <= 140);
  assert.equal(gateLine(["config"]).split(" ").at(-1), "retest=ok");
});

test("Done-when (#7739 R6): of config only, raise only and config + ci red, the first two are due", () => {
  const { rows } = evaluate([
    tapItem(1, { fail: ["config"] }),
    tapItem(2, { fail: ["raise"] }),
    tapItem(3, { fail: ["ci", "config"], ci: "failure", jobs: [{ name: "Smoke", conclusion: "failure" }] }),
  ], { now: TAP_NOW });
  const t = taps(rows);
  assert.deepEqual(t.due.map((d) => [d.number, d.needs]), [[1, ["config-ok"]], [2, ["ratchet-raise"]]]);
  assert.deepEqual(t.cut, []);
  assert.deepEqual(tapLines(t, { now: TAP_NOW }), [
    "TAP #1 config-ok — PR 1 (refused 1h)",
    "TAP #2 ratchet-raise — PR 2 (refused 1h)",
    "= taps: 2 due",
  ]);
});

test("config + raise together is one PR needing both taps", () => {
  const t = taps(evaluate([tapItem(4, { fail: ["config", "raise"] })], { now: TAP_NOW }).rows);
  assert.deepEqual(t.due.map((d) => d.needs), [["config-ok", "ratchet-raise"]]);
  assert.deepEqual(TAP_ROWS, { config: "config-ok", raise: "ratchet-raise" });
});

test("a red ci.yml keeps a config-only refusal off the list (the gate line can lag the head)", () => {
  const t = taps(evaluate([tapItem(5, { fail: ["config"], ci: "failure" }), tapItem(6, { fail: ["config"], jobs: [{ name: "Smoke", conclusion: "failure" }] })], { now: TAP_NOW }).rows);
  assert.deepEqual(t.due, []);
});

test("drafts, PRs without land, hold, other refused rows and passed gates are never due", () => {
  const rows = evaluate([
    tapItem(7, { fail: ["config"], draft: true }),
    tapItem(8, { fail: ["config"], labels: [] }),
    tapItem(9, { fail: ["config"], labels: ["land", "hold"] }),
    tapItem(10, { fail: ["config", "gen"] }),
    tapItem(11, { fail: ["retest"] }),
  ], { now: TAP_NOW }).rows;
  assert.deepEqual(taps(rows), { due: [], cut: [] });
});

test("a gate line cut before retest= cannot prove 'only': it is TAP?, not due", () => {
  const description = "= merge-gate refused — open=ok hold=ok plan=ok ci=ok base=ok config=FAIL raise=ok gen=ok ratchets=ok (a long why that pushes the rest";
  const t = taps(evaluate([tapItem(12, { description })], { now: TAP_NOW }).rows);
  assert.deepEqual(t, { due: [], cut: [{ number: 12, rows: ["config"] }] });
  assert.deepEqual(tapLines(t, { now: TAP_NOW }), [
    "TAP? #12 config=FAIL (gate line cut before retest=: read it with --pr 12)",
    "= taps: 0 due, 1 unsure",
  ]);
});

// #10727 L9 (a 304 refreshes the ETag store's LRU position) and L8 (openPrs flags a list it stopped reading).
import { batchGet, capStore, OPEN_PR_PAGES } from "../../tools/lib/pr-snapshot.mjs";
const SNAP_A = "https://api.github.com/repos/brycejmurrin/f1-game/pulls/1";
const SNAP_B = "https://api.github.com/repos/brycejmurrin/f1-game/pulls/2";
const snapEntry = (n) => ({ etag: `W/"${n}"`, json: { number: n, pad: "x".repeat(200) } });
const storeBytes = (store) => JSON.stringify(Object.fromEntries(store)).length;

test("pr-snapshot L9: a URL just revalidated by a batch 304 survives capStore over an older untouched entry", () => {
  const store = new Map([[SNAP_A, snapEntry(1)], [SNAP_B, snapEntry(2)]]);   // A is the oldest
  const got = batchGet([SNAP_A], { store, env: { GH_TOKEN: "t" }, run: () => ({ status: 0, stdout: `=0 304 W/"1"\n` }) });
  assert.deepEqual(got.get(SNAP_A), { json: snapEntry(1).json, cached: true });
  capStore(store, storeBytes(store) - 1);   // room for one entry: the oldest goes
  assert.deepEqual([...store.keys()], [SNAP_A], "the revalidated URL is kept; the untouched one is dropped");
});

test("pr-snapshot L9: a serial get() 304 moves its URL to the newest end of the saved store", () => {
  const dir = path.join(ROOT, "artifacts", "tmp", `pr-snapshot-lru-${process.pid}`);
  const file = path.join(dir, "etags.json");
  try {
    saveStore(new Map([[SNAP_A, snapEntry(1)], [SNAP_B, snapEntry(2)]]), file);
    const snap = createSnapshot({ cacheFile: file, env: { GH_TOKEN: "t" }, run: () => ({ status: 0, stdout: '\n304 W/"1"' }) });
    assert.equal(snap.pr(1).cached, true);
    snap.save();
    assert.deepEqual([...loadStore(file).keys()], [SNAP_B, SNAP_A]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("pr-snapshot L9: capStore's budget is the written JSON's exact length", () => {
  const store = new Map([[SNAP_A, snapEntry(1)], [SNAP_B, snapEntry(2)]]);
  capStore(store, storeBytes(store));
  assert.equal(store.size, 2);
  capStore(store, 1);
  assert.equal(store.size, 0);
});

test("pr-snapshot L8: openPrs carries truncated when every page it reads is full", () => {
  const full = Array.from({ length: 100 }, (_, i) => ({ number: i }));
  const asked = [];
  const r = createSnapshot({ request: (q) => { asked.push(q); return { json: full }; } }).openPrs();
  assert.equal(r.truncated, true);
  assert.equal(r.json.length, 100 * OPEN_PR_PAGES);
  assert.equal(asked.length, OPEN_PR_PAGES);
  const short = createSnapshot({ request: (q) => ({ json: q.endsWith("page=1") ? full : full.slice(0, 3) }) }).openPrs();
  assert.equal(short.truncated, undefined, "a short last page is the whole list");
  assert.equal(short.json.length, 103);
});

test("checkRuns pages until a short page: 127 runs on one head are all read (#10647)", async () => {
  const { createSnapshot } = await import("../../tools/lib/pr-snapshot.mjs");
  const runs = Array.from({ length: 127 }, (_, i) => ({ id: i + 1, name: `job ${i + 1}` }));
  const calls = [];
  const request = (qs) => {
    calls.push(qs);
    const page = Number(/&page=(\d+)/.exec(qs)?.[1] || 1);
    return { json: { total_count: runs.length, check_runs: runs.slice((page - 1) * 100, page * 100) } };
  };
  const r = createSnapshot({ request }).checkRuns(SHA(1));
  assert.equal(r.json.check_runs.length, 127);
  assert.equal(r.json.check_runs.at(-1).id, 127);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].endsWith("&page=2"));
});

test("checkRuns: an error on a later page is the answer, not a short list (#10647)", async () => {
  const { createSnapshot } = await import("../../tools/lib/pr-snapshot.mjs");
  const request = (qs) => /&page=2/.test(qs) ? { error: "HTTP 502" }
    : { json: { check_runs: Array.from({ length: 100 }, (_, i) => ({ id: i })) } };
  assert.deepEqual(createSnapshot({ request }).checkRuns(SHA(1)), { error: "HTTP 502" });
});

// #12072 row 5: a needs-orchestrator item whose request is only the label (or the body) has no comment to cite, so an
// `orchestrator-ack:` never matched it: #12065 printed `NEEDS-ORCH #12065 … pending` after its 20:49Z ack.
test("#12072: needsOrchRow settles a label-only request on any later orchestrator-ack", () => {
  const NOW = Date.parse("2026-12-14T21:30:00Z");
  const C = (id, at, body) => ({ id, created_at: at, body });
  const pr = { number: 12065, title: "ready-gate: hasLand", created_at: "2026-12-14T20:43:05Z", pull_request: {} };
  // Comment 7713455329, read-only from #12065: the only comment on the PR.
  const ack = C(7713455329, "2026-12-14T20:49:50Z", "orchestrator-ack: needs-orchestrator received. I've read the diff at 377048418.");
  const row = needsOrchRow(pr, [ack], NOW);
  assert.deepEqual([row.state, row.pending], ["acked", []]);
  // R10 E2 (#13426): an acked item that keeps the label folds into one line naming the label to drop.
  assert.deepEqual(needsOrchLines([row]), ["NEEDS-ORCH acked, still labelled: #12065 → remove needs-orchestrator (one DELETE each)"]);
  assert.equal(needsOrchRow(pr, [], NOW).state, "STALE", "no ack at all: still the item's creation, 47 min old");
  assert.equal(needsOrchRow(pr, [C(1, "2026-12-14T20:50:00Z", "orchestrator: FYI, looking")], NOW).state, "STALE", "a plain orchestrator: note is no ack");
  assert.equal(needsOrchRow(pr, [C(2, "2026-12-14T20:00:00Z", "orchestrator-ack: 1")], NOW).state, "STALE", "an ack older than the item settles nothing");
  // A request comment still needs its own ID or nonce: an unrelated ack leaves it pending, as before.
  const ask = C(3, "2026-12-14T21:20:00Z", "request-id: r1\nPlease flip.");
  assert.equal(needsOrchRow(pr, [ack, ask], NOW).state, "pending");
  assert.equal(needsOrchRow(pr, [ack, ask, C(4, "2026-12-14T21:25:00Z", "orchestrator-ack: r1")], NOW).state, "acked");
  // #13119 m1: an ack counts only from a Board login (roles.mjs trustedAuthor); an outsider's leaves the row open.
  const by = (login, c) => ({ ...c, user: { login } });
  assert.equal(needsOrchRow(pr, [by("outsider", ack)], NOW).state, "STALE", "an outsider's orchestrator-ack settles no label-only request");
  assert.equal(needsOrchRow(pr, [by("brycejmurrin", ack)], NOW).state, "acked", "the Board login's ack still settles it");
  assert.equal(needsOrchRow(pr, [ack, ask, by("outsider", C(4, "2026-12-14T21:25:00Z", "orchestrator-ack: r1"))], NOW).state, "pending", "an outsider's nonce ack settles no marked request");
  assert.equal(needsOrchRow(pr, [ask, by("outsider", C(5, "2026-12-14T21:25:00Z", "orchestrator-ack: 3"))], NOW).state, "pending", "nor one citing the request's comment id");
});
