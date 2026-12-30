// needs-sync — the predicate behind "sync only when you must" (sync-pr.mjs, pr-board.mjs).
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { decideSync, needsSync, exitCode, verdictLine, VERDICTS, gateRetestRefusal, gateMergeRefusal, unionTextConflicts, mergeCrossing, SYNC_VERDICTS, mergeBases, githubMergeability, needsSyncSweep, sweepLine, sweepExitCode, parseArgs, createMergeCache, missingRemoteRef, screenDefersAlone, cliOptions, cliLines, FOLD_RED, foldRedRow, newestTrain, headPushedAt, foldRedFact } from "../../tools/ci/needs-sync.mjs";
import { screenAccept, trainBody } from "../../tools/ci/merge-train.mjs";
import { syncRefusal, forceCleanBehindWarning } from "../../tools/ci/sync-pr.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { pausedList } from "../helpers/ci-paused.mjs";
import { REPO } from "../../tools/ci/github-api.mjs";

const T0 = "2026-10-16T08:00:00Z", T1 = "2026-10-16T09:00:00Z";

test("decideSync: up to date is no, even with a red", () => {
  assert.equal(decideSync({ behind: false, conflict: false, ci: "failure" }).verdict, "no");
});
test("decideSync: a conflict wins over everything", () => {
  assert.equal(decideSync({ behind: true, conflict: true, ci: "success" }).verdict, "conflict");
});
test("decideSync: red + tip moved after the run = stale-red", () => {
  assert.equal(decideSync({ behind: true, conflict: false, ci: "failure", runStartedAt: T0, tipNewestAt: T1 }).verdict, "stale-red");
});
test("decideSync: red but the tip is older than the run = no (the red is the branch's own)", () => {
  assert.equal(decideSync({ behind: true, conflict: false, ci: "failure", runStartedAt: T1, tipNewestAt: T0 }).verdict, "no");
});
test("decideSync: clean-behind green / running / unknown / none = no", () => {
  for (const ci of ["success", "in_progress", "queued", "unknown", "none", "cancelled"]) {
    assert.equal(decideSync({ behind: true, conflict: false, ci, runStartedAt: T0, tipNewestAt: T1 }).verdict, "no", ci);
  }
});
test("decideSync: a stray `distance` fact changes nothing (the verdict went with merge-gate's distance row, 2026-11-03)", () => {
  assert.equal(decideSync({ behind: true, conflict: false, ci: "success", runStartedAt: T0, tipNewestAt: T1, distance: true }).verdict, "no");
  assert.equal(decideSync({ behind: true, conflict: true, ci: "success", distance: true }).verdict, "conflict");
});
test("exit codes and verdict line", () => {
  assert.deepEqual(VERDICTS, ["conflict", "union-conflict", "github-dirty", "stale-red", "retest-refused", "gate-refused", "tip-crossed", "tip-red", "no"]);
  assert.equal(exitCode({ ok: true, verdict: "tip-crossed" }), 1, "tip-crossed is a sync");
  assert.equal(exitCode({ ok: true, verdict: "gate-refused" }), 1, "gate-refused is a sync");
  assert.equal(exitCode({ ok: true, verdict: "union-conflict" }), 1, "union-conflict is a sync");
  assert.equal(exitCode({ ok: true, verdict: "retest-refused" }), 1, "retest-refused is a sync");
  assert.equal(exitCode({ ok: true, verdict: "tip-red" }), 0, "tip-red is not a sync");
  assert.equal(exitCode({ ok: true, verdict: "conflict" }), 1);
  assert.equal(exitCode({ ok: true, verdict: "stale-red" }), 1);
  assert.equal(exitCode({ ok: true, verdict: "no" }), 0);
  assert.equal(exitCode({ ok: false }), 3);
  assert.equal(verdictLine({ verdict: "stale-red" }), "= sync needed: stale-red");
});

// A real repo: deploy tip D, branch B behind it.
function repo(tipEdit, branchEdit) {
  const dir = mkTmpDir("needs-sync-");
  const g = initRepo(dir, { branch: "deploy" });
  fs.writeFileSync(path.join(dir, "f.txt"), "base\n"); g("add", "."); g("commit", "-qm", "base");
  g("checkout", "-qb", "pr"); fs.writeFileSync(path.join(dir, branchEdit[0]), branchEdit[1]); g("add", "."); g("commit", "-qm", "pr");
  g("checkout", "-q", "deploy"); fs.writeFileSync(path.join(dir, tipEdit[0]), tipEdit[1]); g("add", "."); g("commit", "-qm", "tip");
  g("update-ref", "refs/remotes/origin/deploy", "deploy"); g("update-ref", "refs/remotes/origin/pr", "pr");
  return (args) => { const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" }); return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() }; };
}
const DEPLOY = "claude/f1-game-project-26h3ng";
const alias = (readGit) => (args) => readGit(args.map((a) => a.replace(`origin/${DEPLOY}`, "origin/deploy")));

test("needsSync on a real repo: disjoint edits are clean-behind = no", () => {
  const v = needsSync("pr", { fetch: false, offline: true, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])) });
  assert.equal(v.ok, true); assert.equal(v.behind, true); assert.equal(v.conflict, false); assert.equal(v.verdict, "no");
});
test("needsSync on a real repo: the same line edited twice = conflict", () => {
  const v = needsSync("pr", { fetch: false, offline: true, readGit: alias(repo(["f.txt", "tip\n"], ["f.txt", "pr\n"])) });
  assert.equal(v.conflict, true); assert.equal(v.verdict, "conflict");
});
test("needsSync: an unresolvable ref is an error, not a verdict", () => {
  const v = needsSync("nope", { fetch: false, offline: true, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])) });
  assert.equal(v.ok, false);
});
test("needsSync: API failure degrades to a note, never a stale-red", () => {
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: () => ({ error: "HTTP 403" }) });
  assert.equal(v.verdict, "no"); assert.match(v.note, /unreadable/);
});
test("needsSync: a green clean-behind head reads only the ci.yml runs and the deploy tip's pages.yml run (no `gate` status read since 2026-11-03) = no", () => {
  const calls = [];
  const request = (p) => { calls.push(p); return { json: { workflow_runs: [] } }; };
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request });
  assert.equal(v.verdict, "no");
  assert.equal(v.distance, undefined, "no distance fact is reported");
  assert.deepEqual([...new Set(calls.map((p) => p.split("/runs?")[0]))].sort(), ["actions/workflows/ci.yml", "actions/workflows/pages.yml"], calls.join(" "));
});
test("needsSync: red head + newer tip commit = stale-red via the injected API", () => {
  const request = () => ({ json: { workflow_runs: [{ id: 7, path: ".github/workflows/ci.yml", status: "completed", conclusion: "failure", run_started_at: "2000-01-01T00:00:00Z" }] } });
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request });
  assert.equal(v.verdict, "stale-red");
});

// #5425: tip-red — the deploy tip is red on code, so a sync would import the red.
const pagesRun = (id, conclusion) => ({ id, event: "push", head_repository: { full_name: REPO }, head_sha: "1421575aec6a36eb2390e4731d87887f713ad13f", status: "completed", conclusion });
const tipApi = (run, jobs) => (p) => p.startsWith("actions/workflows/pages.yml/runs") ? { json: { workflow_runs: run ? [run] : [] } }
  : p.startsWith(`actions/runs/${run?.id}/jobs`) ? { json: { jobs } } : { json: { workflow_runs: [] } };
test("decideSync: a code-red tip is tip-red, over conflict and stale-red; not behind stays no", () => {
  const tip = { state: "code-red", evidence: "pages.yml run 9 on abc concluded failure on code: failed job(s) `ci / CI`" };
  assert.equal(decideSync({ behind: true, conflict: false, ci: "success", tip }).verdict, "tip-red");
  assert.equal(decideSync({ behind: true, conflict: true, tip }).verdict, "tip-red", "a conflict sync would import the red too");
  assert.equal(decideSync({ behind: true, conflict: false, ci: "failure", runStartedAt: "2026-11-10T00:00:00Z", tipNewestAt: "2026-11-11T00:00:00Z", tip }).verdict, "tip-red");
  assert.equal(decideSync({ behind: true, conflict: false, tip }).why, tip.evidence + ": do not sync onto a red tip; wait for the fix to land");
  assert.equal(decideSync({ behind: false, conflict: false, tip }).verdict, "no");
  for (const state of ["green", "platform", "none"]) assert.equal(decideSync({ behind: true, conflict: false, ci: "success", tip: { state, evidence: "x" } }).verdict, "no", state);
});
test("needsSync: the deploy tip red in a spec leg = tip-red; a publish-only (platform) failure = no", () => {
  const rg = () => alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"]));
  const spec = needsSync("pr", { fetch: false, readGit: rg(), request: tipApi(pagesRun(9, "failure"), [{ name: "ci / Selected specs (change-aware gate) (selected-1)", conclusion: "failure" }, { name: "deploy", conclusion: "skipped" }]) });
  assert.equal(spec.verdict, "tip-red");
  assert.equal(spec.why, "pages.yml run 9 on 1421575a concluded failure on code: failed job(s) `ci / Selected specs (change-aware gate) (selected-1)`: do not sync onto a red tip; wait for the fix to land");
  assert.equal(exitCode(spec), 0);
  const platform = needsSync("pr", { fetch: false, readGit: rg(), request: tipApi(pagesRun(42880431465, "failure"), [{ name: "ci / CI", conclusion: "success" },
    { name: "deploy", conclusion: "failure", steps: [{ name: "Publish to Pages (retry)", conclusion: "failure" }, { name: "Pages publish failed (platform)", conclusion: "failure" }, { name: "Deploy verdict", conclusion: "failure" }] }]) });
  assert.equal(platform.verdict, "no", "run 42880431465 failed only in publish");
  const unread = needsSync("pr", { fetch: false, readGit: rg(), request: (p) => p.startsWith("actions/workflows/pages.yml") ? { error: "HTTP 502" } : { json: { workflow_runs: [] } } });
  assert.equal(unread.verdict, "no");
  assert.equal(unread.note, "deploy tip state unreadable (pages.yml runs on " + DEPLOY + ": HTTP 502): tip-red cannot be detected");
  assert.equal(needsSync("pr", { fetch: false, offline: true, readGit: rg() }).deployTip, null, "offline reads no API");
});
// A `cancelled` newest run that already had a failed job was red before the cancel (2026-11-11 mirror outage).
test("decideSync: cancelled + 1 failed job + tip moved = stale-red, and the why names the case", () => {
  const d = decideSync({ behind: true, conflict: false, ci: "cancelled", failedJobs: 1, runStartedAt: T0, tipNewestAt: T1 });
  assert.equal(d.verdict, "stale-red"); assert.match(d.why, /ci cancelled after 1 failed job\(s\)/);
});
test("decideSync: cancelled + 0 failed jobs = no (rule 8: a timeout until proven otherwise)", () => {
  const d = decideSync({ behind: true, conflict: false, ci: "cancelled", failedJobs: 0, runStartedAt: T0, tipNewestAt: T1 });
  assert.equal(d.verdict, "no"); assert.match(d.why, /0 failed jobs: a timeout until proven otherwise/);
});
test("decideSync: cancelled + failed job but the tip has not moved = no", () => {
  const d = decideSync({ behind: true, conflict: false, ci: "cancelled", failedJobs: 2, runStartedAt: T1, tipNewestAt: T0 });
  assert.equal(d.verdict, "no"); assert.match(d.why, /ci cancelled after 2 failed job\(s\) but the tip has not moved/);
});
test("decideSync: a failed-job count on a non-cancelled run changes nothing", () => {
  assert.equal(decideSync({ behind: true, conflict: false, ci: "success", failedJobs: 3, runStartedAt: T0, tipNewestAt: T1 }).verdict, "no");
  const d = decideSync({ behind: true, conflict: false, ci: "failure", runStartedAt: T0, tipNewestAt: T1 });
  assert.equal(d.verdict, "stale-red"); assert.match(d.why, /^ci\.yml is red/);
});

const cancelledRun = { id: 9, path: ".github/workflows/ci.yml", status: "completed", conclusion: "cancelled", run_started_at: "2000-01-01T00:00:00Z" };
const jobsApi = (pages) => (p) => {
  if (p.startsWith("actions/workflows/ci.yml/runs")) return { json: { workflow_runs: [cancelledRun] } };
  if (p.startsWith("actions/workflows/pages.yml/runs")) return { json: { workflow_runs: [] } }; // the deploy tip: no run, not red
  const m = p.match(/^actions\/runs\/9\/jobs\?per_page=100&page=(\d+)$/);
  assert.ok(m, p);
  const page = pages[Number(m[1]) - 1];
  return page.error ? page : { json: { jobs: page } };
};
test("needsSync: cancelled head with a failed job (second page) + newer tip = stale-red", () => {
  const full = Array.from({ length: 100 }, (_, i) => ({ id: i, conclusion: "cancelled" }));
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: jobsApi([full, [{ conclusion: "failure" }, { conclusion: "success" }]]) });
  assert.equal(v.verdict, "stale-red"); assert.equal(v.failedJobs, 1); assert.match(v.why, /cancelled after 1 failed job/);
});
test("needsSync: cancelled head with zero failed jobs = no", () => {
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: jobsApi([[{ conclusion: "cancelled" }, { conclusion: "success" }]]) });
  assert.equal(v.verdict, "no"); assert.equal(v.failedJobs, 0); assert.match(v.why, /rule 8/);
});
test("needsSync: a jobs read error keeps `no` and says why", () => {
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: jobsApi([{ error: "HTTP 502" }]) });
  assert.equal(v.verdict, "no"); assert.match(v.why, /jobs are unreadable \(HTTP 502\)/); assert.match(v.note, /unreadable/);
});

// A green only on run_attempt > 1 after a red attempt: merge-gate's ci row refuses it, so needs-sync calls it red.
test("decideSync: retried green after a failed job + tip moved = stale-red, and the why names the attempt", () => {
  const d = decideSync({ behind: true, conflict: false, ci: "success", attempt: 2, retryFailedJobs: 3, runStartedAt: T0, tipNewestAt: T1 });
  assert.equal(d.verdict, "stale-red"); assert.equal(d.why, "ci green only on attempt 2 after 3 failed job(s) on the head and the tip has moved since that run started");
});
test("decideSync: retried green after a failed job but the tip has not moved = no", () => {
  const d = decideSync({ behind: true, conflict: false, ci: "success", attempt: 2, retryFailedJobs: 1, runStartedAt: T1, tipNewestAt: T0 });
  assert.equal(d.verdict, "no"); assert.equal(d.why, "behind with no conflict (ci green only on attempt 2 after 1 failed job(s) but the tip has not moved since): clean-behind is not a reason");
});
test("decideSync: retried green after a cancel-only attempt = no", () => {
  const d = decideSync({ behind: true, conflict: false, ci: "success", attempt: 2, retryFailedJobs: 0, runStartedAt: T0, tipNewestAt: T1 });
  assert.equal(d.verdict, "no"); assert.equal(d.why, "behind with no conflict (ci success on attempt 2; earlier attempts had no failed job): clean-behind is not a reason");
});
test("decideSync: first-attempt green = no (a stray retry count is ignored)", () => {
  assert.equal(decideSync({ behind: true, conflict: false, ci: "success", attempt: 1, retryFailedJobs: 5, runStartedAt: T0, tipNewestAt: T1 }).verdict, "no");
});

const retriedRun = { id: 11, path: ".github/workflows/ci.yml", status: "completed", conclusion: "success", run_attempt: 3, run_started_at: "2000-01-01T00:00:00Z" };
const attemptsApi = (byAttempt, calls = []) => (p) => {
  if (p.startsWith("actions/workflows/pages.yml/runs")) return { json: { workflow_runs: [] } }; // the deploy tip: no run, not red
  if (p.startsWith("commits/")) return { json: [] }; // the head's statuses: no `gate` status (#5554)
  if (p.startsWith("actions/runs/11/jobs")) return { json: { jobs: [] } }; // the recorded-base read (#5832): no tooling A job
  if (p.startsWith("pulls?head=")) return { json: [] }; // the fold-red PR read (#10964): no open PR, so no train read
  calls.push(p);
  if (p.startsWith("actions/workflows/ci.yml/runs")) return { json: { workflow_runs: [retriedRun] } };
  const m = p.match(/^actions\/runs\/11\/attempts\/(\d+)\/jobs\?per_page=100&page=1$/);
  assert.ok(m, p);
  const a = byAttempt[Number(m[1])];
  return a.error ? a : { json: { jobs: a } };
};
test("needsSync: green on attempt 3 after a timed_out job in attempt 1 + newer tip = stale-red", () => {
  const calls = [];
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])),
    request: attemptsApi({ 1: [{ conclusion: "timed_out" }, { conclusion: "failure" }], 2: [{ conclusion: "cancelled" }] }, calls) });
  assert.equal(v.verdict, "stale-red"); assert.equal(v.retryFailedJobs, 2); assert.equal(v.why, "ci green only on attempt 3 after 2 failed job(s) on the head and the tip has moved since that run started");
  assert.ok(calls.some((p) => p.includes("/attempts/2/")), "every earlier attempt is read");
});
test("needsSync: green on attempt 3 after cancel-only attempts = no", () => {
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])),
    request: attemptsApi({ 1: [{ conclusion: "cancelled" }], 2: [{ conclusion: "cancelled" }, { conclusion: "skipped" }] }) });
  assert.equal(v.verdict, "no"); assert.equal(v.retryFailedJobs, 0);
});
test("needsSync: an attempt ci-freeze only paused is no failed job; a real failure beside it is (#15704)", () => {
  const ask = (first) => needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: attemptsApi({ 1: first, 2: pausedList() }) });
  const v = ask(pausedList());
  assert.deepEqual([v.verdict, v.retryFailedJobs], ["no", 0]);
  const red = ask([...pausedList(), { name: "Workflow and shader lints", conclusion: "failure", steps: [] }]);
  assert.deepEqual([red.verdict, red.retryFailedJobs], ["stale-red", 2]);
});
test("needsSync: an unreadable earlier attempt degrades like an unreadable CI read (no + note), never stale-red", () => {
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])),
    request: attemptsApi({ 1: { error: "HTTP 502" } }) });
  assert.equal(v.ok, true); assert.equal(v.verdict, "no"); assert.equal(v.retryFailedJobs, null);
  assert.equal(v.why, "behind with no conflict (ci success on attempt 3; its earlier attempts are unreadable (attempt 1: HTTP 502)): clean-behind is not a reason");
  assert.equal(v.note, "earlier attempts of run 11 unreadable (attempt 1: HTTP 502): a retried green counts as no");
});

// #5554: the gate's retest row refuses a green head and names a sync as the cure; needs-sync must agree.
// The description is the live one on #5546 head 0cbc46d1 (land.yml cuts the summary line at 140 chars).
const REFUSED = "= merge-gate refused — open=ok hold=ok plan=ok ci=ok config=ok raise=ok gen=ok ratchets=ok retest=FAIL pr=#5546 sha=0cbc46d14aced8e4a7bd6971";
const gate = (description, more = {}) => ({ context: "gate", state: "failure", description, creator: { login: "github-actions[bot]" }, ...more });
test("gateRetestRefusal: only the newest gate status, a bot-posted refusal whose retest row was really evaluated", () => {
  assert.deepEqual(gateRetestRefusal([gate(REFUSED)]), { refused: true, evidence: REFUSED });
  assert.equal(gateRetestRefusal([{ context: "other", state: "failure", description: REFUSED }, gate(REFUSED)]).refused, true, "other contexts are skipped");
  const waiting = "= merge-gate waiting — open=ok hold=ok plan=ok ci=WAIT config=ok raise=ok pr=#5546 sha=0cbc46d1 tip=fffc8268";
  assert.equal(gateRetestRefusal([gate(waiting, { state: "pending" }), gate(REFUSED)]).refused, false, "a newer re-gate supersedes the refusal");
  assert.equal(gateRetestRefusal([gate(REFUSED.replace("ci=ok", "ci=FAIL"))]).refused, false, "a red ci row leaves retest not evaluated");
  assert.equal(gateRetestRefusal([gate(REFUSED.replace("gen=ok", "gen=FAIL"))]).refused, false, "a red gen row leaves retest not evaluated");
  assert.equal(gateRetestRefusal([gate(REFUSED.replace("retest=FAIL", "retest=ok").replace("refused", "passed"), { state: "success" })]).refused, false);
  assert.equal(gateRetestRefusal([gate(REFUSED, { creator: { login: "someone" } })]).refused, false, "not the Actions bot");
  assert.equal(gateRetestRefusal([gate(REFUSED, { state: "pending" })]).refused, false);
  for (const none of [[], null, undefined, { workflow_runs: [] }]) assert.deepEqual(gateRetestRefusal(none), { refused: false, evidence: "" });
});
test("decideSync: a retest refusal with tip merges left = retest-refused; none left, not behind, a conflict or a red tip keep their verdicts", () => {
  const base = { behind: true, conflict: false, ci: "success", runStartedAt: T0, tipNewestAt: T1 };
  const d = decideSync({ ...base, retest: { refused: true, tipMerges: 2, commits: ["fffc8268aaaaaaaa", "0123456789abcdef"] } });
  assert.deepEqual(d, { verdict: "retest-refused", why: "the gate's retest row refused this head and 2 tip merge(s) since its CI run remain (fffc8268, 01234567): sync and push, so a fresh CI run tests this combination" });
  assert.deepEqual(decideSync({ ...base, retest: { refused: true, tipMerges: 0, commits: [] } }),
    { verdict: "retest-refused", why: "the gate's retest row refused this head and the head is still behind the tip it was re-tested on: sync and push, so a fresh CI run tests this combination" },
    "#5832: a retest FAIL on a head that is still behind is a sync, whatever this clone's window counts");
  assert.equal(decideSync({ ...base, retest: { refused: false, evidence: "" } }).why, "behind with no conflict (ci success): clean-behind is not a reason");
  assert.equal(decideSync({ ...base, retest: null }).verdict, "no");
  const refused = { refused: true, tipMerges: 1, commits: ["fffc8268"] };
  assert.equal(decideSync({ ...base, behind: false, retest: refused }).verdict, "no");
  assert.equal(decideSync({ ...base, conflict: true, retest: refused }).verdict, "conflict");
  assert.equal(decideSync({ ...base, tip: { state: "code-red", evidence: "x" }, retest: refused }).verdict, "tip-red");
});
// One green ci.yml run on the head, created at `createdAt`; the `gate` statuses come from `statusesOf(sha)`.
const greenApi = (createdAt, statusesOf, calls = []) => (p) => {
  calls.push(p);
  if (p.startsWith("actions/workflows/ci.yml/runs")) return { json: { workflow_runs: [{ id: 7, path: ".github/workflows/ci.yml", status: "completed", conclusion: "success", run_attempt: 1, created_at: createdAt, run_started_at: createdAt }] } };
  const m = /^commits\/([0-9a-f]{40})\/statuses/.exec(p);
  if (m) return { json: statusesOf(m[1]) };
  return { json: { workflow_runs: [], jobs: [] } };
};
test("needsSync (a): retest FAIL on the current head, the tip merged after its CI run = retest-refused, exit 1", () => {
  const calls = [];
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: greenApi("2000-01-01T00:00:00Z", () => [gate(REFUSED)], calls) });
  assert.equal(v.verdict, "retest-refused");
  assert.equal(v.why, `the gate's retest row refused this head and 1 tip merge(s) since its CI run remain (${v.tip.slice(0, 8)}): sync and push, so a fresh CI run tests this combination`);
  assert.deepEqual(v.retest, { refused: true, evidence: REFUSED, tipMerges: 1, commits: [v.tip] });
  assert.equal(exitCode(v), 1);
  assert.equal(verdictLine(v), "= sync needed: retest-refused");
  assert.equal(calls.filter((p) => p === `commits/${v.head}/statuses?per_page=100`).length, 1, "the status read is on the current head");
});
test("needsSync (b): retest FAIL recorded on an OLDER head only = no", () => {
  const old = "0cbc46d14aced8e4a7bd6971f6fd2b344f668e0d";
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: greenApi("2000-01-01T00:00:00Z", (sha) => (sha === old ? [gate(REFUSED)] : [])) });
  assert.notEqual(v.head, old);
  assert.equal(v.verdict, "no");
  assert.equal(v.why, "behind with no conflict (ci success): clean-behind is not a reason");
  assert.deepEqual(v.retest, { refused: false, evidence: "" });
});
test("needsSync (c): retest FAIL, the window counts no tip merge, but the head is behind = retest-refused (#5832)", () => {
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: greenApi("2100-01-01T00:00:00Z", () => [gate(REFUSED)]) });
  assert.equal(v.verdict, "retest-refused");
  assert.equal(v.why, "the gate's retest row refused this head and the head is still behind the tip it was re-tested on: sync and push, so a fresh CI run tests this combination");
  assert.deepEqual(v.retest, { refused: true, evidence: REFUSED, tipMerges: 0, commits: [] });
  assert.equal(exitCode(v), 1);
});
test("needsSync (d, #7837 F4): retest FAIL on a train car (ready, land, no hold, unarmed) = no; held or draft keeps retest-refused", () => {
  const withPr = (pr) => { const api = greenApi("2000-01-01T00:00:00Z", () => [gate(REFUSED)]); return (p) => (p.startsWith("pulls?head=") ? { json: pr ? [pr] : [] } : api(p)); };
  const car = { number: 9, draft: false, auto_merge: null, base: { ref: "claude/f1-game-project-26h3ng" }, labels: [{ name: "land" }] };
  const run = (pr) => needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: withPr(pr) });
  const v = run(car);
  assert.equal(v.verdict, "no");
  assert.equal(v.why, "the gate's retest row refused this head, but it is a train car (ready, land, no hold, unarmed): the next train re-tests it on the fold; sync only for a conflict, a stale red or a real red");
  assert.equal(exitCode(v), 0);
  assert.equal(run({ ...car, labels: [{ name: "land" }, { name: "hold" }] }).verdict, "retest-refused");
  assert.equal(run({ ...car, draft: true }).verdict, "retest-refused");
  assert.equal(run(null).verdict, "retest-refused", "no open PR: the old cure");
  assert.equal(decideSync({ behind: true, conflict: false, ci: "success", retest: { refused: true, tipMerges: 1 }, boardable: true }).verdict, "no");
});
test("needsSync: an unreadable gate status is a note, never a sync; a head that is not green reads no status", () => {
  const rg = () => alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"]));
  const api = greenApi("2000-01-01T00:00:00Z", () => [gate(REFUSED)]);
  const v = needsSync("pr", { fetch: false, readGit: rg(), request: (p) => (p.startsWith("commits/") ? { error: "HTTP 502" } : api(p)) });
  assert.equal(v.verdict, "no");
  assert.equal(v.note, "gate status unreadable (HTTP 502): retest-refused and gate-refused cannot be detected");
  const calls = [];
  const red = needsSync("pr", { fetch: false, readGit: rg(), request: (p) => { calls.push(p); return p.startsWith("commits/") ? { json: [gate(REFUSED)] } : { json: { workflow_runs: [] } }; } });
  assert.equal(red.verdict, "no");
  assert.equal(calls.filter((p) => p.startsWith("commits/")).length, 0);
});

// #5832 (1): the run's merge ref sat on an OLDER tip although every tip commit predates the run (PR #5795, run
// 44481046227: merged onto e9f93c47 while the tip was already dec94440). The recorded base, not the clock, decides.
const guardsJob = { id: 501, name: "ci / Structural guards (tooling A)" };
const redApi = (base, startedAt = "2100-01-01T00:00:00Z") => (p) => {
  if (p.startsWith("actions/workflows/ci.yml/runs")) return { json: { workflow_runs: [{ id: 9, path: ".github/workflows/ci.yml", status: "completed", conclusion: "failure", run_attempt: 1, created_at: startedAt, run_started_at: startedAt }] } };
  if (p.startsWith("actions/runs/9/jobs")) return { json: { jobs: [guardsJob] } };
  if (p.startsWith("check-runs/501/annotations")) return { json: base ? [{ title: "apex-guards", message: `mode=changed base=${base}` }] : [] };
  return { json: { workflow_runs: [], jobs: [] } };
};
test("decideSync: red, the tip commit older than the run, but the run merged onto an older base = stale-red", () => {
  const f = { behind: true, conflict: false, ci: "failure", runStartedAt: T1, tipNewestAt: T0 };
  assert.equal(decideSync(f).verdict, "no", "the clock alone says not moved");
  assert.deepEqual(decideSync({ ...f, ciBase: "e9f93c47ee2bcf19aa11fadd4067022f09d71a16", baseMoved: true, baseMoves: 1 }),
    { verdict: "stale-red", why: "ci.yml is red on the head and the run merged onto e9f93c47, not the current tip (1 tip commit(s) past that base)" });
  assert.equal(decideSync({ ...f, ciBase: "e9f93c47ee2bcf19aa11fadd4067022f09d71a16", baseMoved: false, baseMoves: 0 }).verdict, "no");
});
test("needsSync: red head whose recorded base is behind the tip = stale-red, exit 0; recorded base = tip = no", () => {
  const rg = alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"]));
  const oldBase = rg(["rev-parse", "origin/pr^"]).out, tipSha = rg(["rev-parse", "origin/deploy"]).out;
  const v = needsSync("pr", { fetch: false, readGit: rg, request: redApi(oldBase) });
  assert.equal(v.verdict, "stale-red");
  assert.equal(v.ciBase, oldBase);
  assert.equal(v.baseMoved, true);
  assert.equal(v.why, `ci.yml is red on the head and the run merged onto ${oldBase.slice(0, 8)}, not the current tip (1 tip commit(s) past that base)`);
  assert.equal(exitCode(v), 1);
  const same = needsSync("pr", { fetch: false, readGit: rg, request: redApi(tipSha) });
  assert.equal(same.verdict, "no", "the run already tested the current tip: the red is the branch's own");
  assert.equal(same.baseMoved, false);
  const none = needsSync("pr", { fetch: false, readGit: rg, request: redApi("") });
  assert.equal(none.verdict, "no", "no record: judged by time, as before");
  const gone = needsSync("pr", { fetch: false, readGit: rg, request: redApi("1".repeat(40)) });
  assert.equal(gone.verdict, "no");
  assert.ok(String(gone.note).includes("recorded base 11111111 is not in this clone: judged by time only"), gone.note);
});

// #5832 (2): the gate's own gen / ratchets rows. Live shape: land.yml cuts the summary line at 140 chars.
const GEN_FAIL = "= merge-gate refused — open=ok hold=ok plan=ok ci=ok base=ok config=ok raise=ok gen=FAIL ratchets=FAIL retest=FAIL pr=#5683 sha=0cbc46d1";
const RATCHETS_FAIL = "= merge-gate refused — open=ok hold=ok plan=ok ci=ok base=ok config=ok raise=ok gen=ok ratchets=FAIL retest=ok pr=#5778 sha=0cbc46d1";
test("gateMergeRefusal: the FAILed merge rows of a bot refusal with open and ci ok; anything else is none", () => {
  assert.deepEqual(gateMergeRefusal([gate(GEN_FAIL)]), { refused: true, rows: ["gen", "ratchets", "retest"], evidence: GEN_FAIL });
  assert.deepEqual(gateMergeRefusal([gate(RATCHETS_FAIL)]).rows, ["ratchets"]);
  assert.deepEqual(gateMergeRefusal([gate(REFUSED)]).rows, ["retest"]);
  assert.equal(gateMergeRefusal([gate(GEN_FAIL.replace("open=ok", "open=FAIL"))]).refused, false, "a draft leaves the merge rows not evaluated");
  assert.equal(gateMergeRefusal([gate(GEN_FAIL.replace("ci=ok", "ci=FAIL"))]).refused, false);
  assert.equal(gateMergeRefusal([gate(GEN_FAIL, { creator: { login: "someone" } })]).refused, false);
  assert.equal(gateMergeRefusal([gate(GEN_FAIL.replace("refused", "waiting"), { state: "pending" }), gate(GEN_FAIL)]).refused, false, "the newest gate status only");
  for (const none of [[], null, undefined]) assert.deepEqual(gateMergeRefusal(none), { refused: false, rows: [], evidence: "" });
});
test("decideSync: a gen or ratchets FAIL = gate-refused (behind, no conflict, tip not red)", () => {
  const base = { behind: true, conflict: false, ci: "success", runStartedAt: T1, tipNewestAt: T0 };
  assert.deepEqual(decideSync({ ...base, gate: { refused: true, rows: ["gen", "ratchets", "retest"] } }),
    { verdict: "gate-refused", why: "the gate refused this head on gen=FAIL ratchets=FAIL (the merge onto the tip): sync and push, so this head's CI tests the combination, then fix what it shows" });
  assert.equal(decideSync({ ...base, gate: { refused: true, rows: ["retest"] } }).verdict, "no", "retest alone is the retest-refused path");
  assert.equal(decideSync({ ...base, behind: false, gate: { refused: true, rows: ["gen"] } }).verdict, "no");
  assert.equal(decideSync({ ...base, conflict: true, gate: { refused: true, rows: ["gen"] } }).verdict, "conflict");
  assert.equal(decideSync({ ...base, tip: { state: "code-red", evidence: "x" }, gate: { refused: true, rows: ["gen"] } }).verdict, "tip-red");
});
test("needsSync: a green head the gate refused on gen / ratchets = gate-refused, exit 0 (#5683, #5778 shapes)", () => {
  for (const [d, rows] of [[GEN_FAIL, ["gen", "ratchets", "retest"]], [RATCHETS_FAIL, ["ratchets"]]]) {
    const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: greenApi("2100-01-01T00:00:00Z", () => [gate(d)]) });
    assert.equal(v.verdict, "gate-refused", d);
    assert.deepEqual(v.gate.rows, rows);
    assert.equal(exitCode(v), 1);
    assert.equal(verdictLine(v), "= sync needed: gate-refused");
  }
});

// #5922: a merge=union path both sides appended to. git's union driver merges it (merge-tree clean); GitHub merges
// it as text, reports the PR dirty and never merges it, so needs-sync must name it.
function unionRepo(tipLog, prLog, { attr = "LOG.md merge=union\n", prOther = null } = {}) {
  const dir = mkTmpDir("needs-sync-union-");
  const g = initRepo(dir, { branch: "deploy" });
  const w = (f, t) => fs.writeFileSync(path.join(dir, f), t);
  w(".gitattributes", attr); w("LOG.md", "# log\n- one\n"); w("f.txt", "base\n"); g("add", "."); g("commit", "-qm", "base");
  g("checkout", "-qb", "pr"); if (prLog !== null) w("LOG.md", prLog); if (prOther) w(prOther[0], prOther[1]); g("add", "."); g("commit", "-qm", "pr");
  g("checkout", "-q", "deploy"); if (tipLog !== null) w("LOG.md", tipLog); else w("f.txt", "tip\n"); g("add", "."); g("commit", "-qm", "tip");
  g("update-ref", "refs/remotes/origin/deploy", "deploy"); g("update-ref", "refs/remotes/origin/pr", "pr");
  return (args) => { const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" }); return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() }; };
}
const BASE_LOG = "# log\n- one\n";

test("decideSync: union-conflict sits after conflict and before stale-red; tip-red still wins", () => {
  const u = { behind: true, conflict: false, unionConflicts: ["docs/notes/CEILING-HISTORY.md"], ci: "success" };
  assert.equal(decideSync(u).verdict, "union-conflict");
  assert.match(decideSync(u).why, /CEILING-HISTORY\.md conflict as text/);
  assert.equal(decideSync({ ...u, conflict: true }).verdict, "conflict");
  assert.equal(decideSync({ ...u, ci: "failure", runStartedAt: T0, tipNewestAt: T1 }).verdict, "union-conflict");
  assert.equal(decideSync({ ...u, tip: { state: "code-red", evidence: "pages red" } }).verdict, "tip-red");
  assert.equal(decideSync({ ...u, behind: false }).verdict, "no");
  assert.equal(decideSync({ ...u, unionConflicts: [] }).verdict, "no");
});

test("needsSync: both sides append to a union file = union-conflict, exit 0 (merge-tree alone says clean)", () => {
  const rg = alias(unionRepo(BASE_LOG + "- tip\n", BASE_LOG + "- pr\n"));
  const v = needsSync("pr", { fetch: false, offline: true, readGit: rg });
  assert.equal(v.ok, true, v.error);
  assert.equal(v.conflict, false, "the union driver merges it");
  assert.deepEqual(v.unionConflicts, ["LOG.md"]);
  assert.equal(v.verdict, "union-conflict");
  assert.equal(exitCode(v), 1);
});

test("needsSync: a union file changed on one side only, or edits that merge as text, stay no", () => {
  const one = needsSync("pr", { fetch: false, offline: true, readGit: alias(unionRepo(null, BASE_LOG + "- pr\n")) });
  assert.deepEqual([one.verdict, one.unionConflicts], ["no", []]);
  const apart = needsSync("pr", { fetch: false, offline: true, readGit: alias(unionRepo("# LOG\n- one\n", BASE_LOG + "- pr\n")) });
  assert.deepEqual([apart.verdict, apart.unionConflicts], ["no", []], "non-overlapping hunks merge as text too");
});

test("needsSync: the same both-sides append on a path without merge=union is a plain conflict", () => {
  const v = needsSync("pr", { fetch: false, offline: true, readGit: alias(unionRepo(BASE_LOG + "- tip\n", BASE_LOG + "- pr\n", { attr: "# none\n" })) });
  assert.equal(v.verdict, "conflict");
});

test("unionTextConflicts: a union path deleted on one side counts; a merge-base failure is an error, not a verdict", () => {
  const rg = unionRepo(BASE_LOG + "- tip\n", BASE_LOG + "- pr\n");
  assert.deepEqual(unionTextConflicts("deploy", "pr", rg), { paths: ["LOG.md"] });
  const bad = unionTextConflicts("deploy", "pr", () => ({ code: 1, out: "", err: "boom" }));
  assert.deepEqual(bad.paths, []);
  assert.match(bad.error, /merge-base failed: boom/);
  const del = (args) => (args[0] === "rev-parse" && args.at(-1).startsWith("deploy:") ? { code: 1, out: "", err: "" } : rg(args));
  assert.deepEqual(unionTextConflicts("deploy", "pr", del), { paths: ["LOG.md"] });
});

// tip-crossed: a green draft behind a tip that moved a tree-wide number (#5975 re-seeded eagerCodeBytes; #5972, #5985,
// #5959, #5952 then failed merge-gate's ratchets row on the merge). No gate status needed: a draft never gets one.
const RAT_OVER = "over a ratchet on the merge result: ratchets.mjs: tree eagerCodeBytes 4018947 (ceiling 4018312)";
const crossedMerge = { ok: true, evidence: "merges clean onto 1a2b3c4d; gen:check and scenery catalog build 0", tip: "1a2b3c4d", ratchets: { ok: false, evidence: RAT_OVER }, retest: null };
const cleanMerge = { ok: true, evidence: "merges clean onto 1a2b3c4d; gen:check and scenery catalog build 0", tip: "1a2b3c4d", ratchets: { ok: true, evidence: "ratchets.mjs and the whole-tree count tests hold on the merge result" }, retest: null };

test("mergeCrossing: merge-gate's gen / ratchets rows of one local merge; an unreadable merge is no crossing", () => {
  assert.deepEqual(mergeCrossing(crossedMerge), { rows: ["ratchets"], evidence: RAT_OVER });
  assert.deepEqual(mergeCrossing(cleanMerge), { rows: [], evidence: "" });
  assert.deepEqual(mergeCrossing({ ok: false, evidence: "gen:check fails on the merge onto 1a2b3c4d: x", tip: "1a2b3c4d" }),
    { rows: ["gen"], evidence: "gen:check fails on the merge onto 1a2b3c4d: x" }, "ratchets behind a gen FAIL is not evaluated");
  assert.deepEqual(mergeCrossing({ ok: false, evidence: "fetch x failed: boom", tip: "", error: true }), { error: "fetch x failed: boom" });
  assert.deepEqual(mergeCrossing(null), { error: "no merge result" });
});
test("decideSync: a crossing merge on a green head = tip-crossed, after every other verdict", () => {
  const base = { behind: true, conflict: false, ci: "success", runStartedAt: T1, tipNewestAt: T0, merge: { rows: ["ratchets"], evidence: RAT_OVER } };
  const d = decideSync(base);
  assert.equal(d.verdict, "tip-crossed");
  assert.equal(d.why, `a local merge onto the tip fails merge-gate's ratchets=FAIL (${RAT_OVER}): the tip moved under this green head; sync and push, so its CI tests the combination, then fix what it shows`);
  assert.equal(decideSync({ ...base, merge: { rows: [], evidence: "" } }).verdict, "no");
  assert.equal(decideSync({ ...base, merge: null }).verdict, "no");
  assert.equal(decideSync({ ...base, ci: "in_progress" }).verdict, "no", "a green head only");
  assert.equal(decideSync({ ...base, behind: false }).verdict, "no");
  assert.equal(decideSync({ ...base, conflict: true }).verdict, "conflict");
  assert.equal(decideSync({ ...base, tip: { state: "code-red", evidence: "x" } }).verdict, "tip-red");
  assert.equal(decideSync({ ...base, gate: { refused: true, rows: ["ratchets"] } }).verdict, "gate-refused");
});
test("needsSync: a green draft whose local merge crosses a ratchet = tip-crossed, exit 0 (no gate status)", () => {
  const calls = [];
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: greenApi("2100-01-01T00:00:00Z", () => []),
    mergeCheck: (a) => { calls.push(a); return crossedMerge; } });
  assert.equal(v.verdict, "tip-crossed");
  assert.deepEqual(v.merge, { rows: ["ratchets"], evidence: RAT_OVER });
  assert.equal(exitCode(v), 1);
  assert.equal(verdictLine(v), "= sync needed: tip-crossed");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].head, v.head); assert.equal(calls[0].headRef, "pr"); assert.equal(calls[0].ciAt, null, "no retest row");
});
test("needsSync: a clean local merge stays no (clean-behind is not a reason)", () => {
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: greenApi("2100-01-01T00:00:00Z", () => []), mergeCheck: () => cleanMerge });
  assert.equal(v.verdict, "no");
  assert.equal(exitCode(v), 0);
});
test("needsSync: an unreadable local merge is no sync verdict (fail safe) and names why", () => {
  const v = needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: greenApi("2100-01-01T00:00:00Z", () => []),
    mergeCheck: () => ({ ok: false, evidence: "worktree add failed: boom", tip: "1a2b3c4d", error: true }) });
  assert.equal(v.verdict, "no");
  assert.equal(exitCode(v), 0);
  assert.equal(v.merge, null);
  assert.equal(v.note, "the local merge onto the tip is unreadable (worktree add failed: boom): tip-crossed cannot be detected");
});
test("needsSync: the local merge runs only on a green head nothing else decided, never offline or unasked", () => {
  let n = 0;
  const mergeCheck = () => { n++; return crossedMerge; };
  const rg = () => alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"]));
  assert.equal(needsSync("pr", { fetch: false, offline: true, readGit: rg(), mergeCheck }).verdict, "no");
  assert.equal(needsSync("pr", { fetch: false, readGit: rg(), request: greenApi("2100-01-01T00:00:00Z", () => [gate(RATCHETS_FAIL)]), mergeCheck }).verdict, "gate-refused");
  assert.equal(needsSync("pr", { fetch: false, readGit: alias(repo(["f.txt", "x\n"], ["f.txt", "y\n"])), request: greenApi("2100-01-01T00:00:00Z", () => []), mergeCheck }).verdict, "conflict");
  assert.equal(n, 0);
  assert.equal(needsSync("pr", { fetch: false, readGit: rg(), request: greenApi("2100-01-01T00:00:00Z", () => []) }).verdict, "no", "pr-board's call: no mergeCheck");
});

// #8412 github-dirty: a criss-cross (several merge bases) merges clean locally while GitHub reads the PR dirty
// (#8391: three bases, `mergeable:false` for hours, needs-sync said `no` and sync-pr exited 4).

const runIn = (dir) => (args) => { const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" }); return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() }; };

/** base → tip side t1, pr side p1; each side merges the other (criss-cross: bases t1 and p1); then the tip moves on. */
function crissCross({ single = false } = {}) {
  const dir = mkTmpDir("needs-sync-xx-");
  const g = initRepo(dir, { branch: "deploy" });
  const put = (f, t) => fs.writeFileSync(path.join(dir, f), t);
  put("f.txt", "base\n"); g("add", "."); g("commit", "-qm", "base");
  g("checkout", "-qb", "pr"); put("p.txt", "p1\n"); g("add", "."); g("commit", "-qm", "p1");
  g("checkout", "-q", "deploy"); put("t.txt", "t1\n"); g("add", "."); g("commit", "-qm", "t1");
  const t1 = g("rev-parse", "HEAD"), p1 = g("rev-parse", "pr");
  if (!single) {
    g("merge", "-q", "--no-ff", "-m", "tip takes p1", "pr");
    g("checkout", "-q", "pr"); g("merge", "-q", "--no-ff", "-m", "sync t1", t1);
    g("checkout", "-q", "deploy");
  }
  put("t2.txt", "t2\n"); g("add", "."); g("commit", "-qm", "t2");
  g("update-ref", "refs/remotes/origin/deploy", "deploy"); g("update-ref", "refs/remotes/origin/pr", "pr");
  return { readGit: alias(runIn(dir)), t1, p1 };
}

/** The API: no CI runs, a green tip, one open PR whose full read carries `pr`. */
const api = (pr, calls = []) => (p) => {
  calls.push(p);
  if (p.startsWith("actions/workflows/")) return { json: { workflow_runs: [] } };
  if (p.startsWith("pulls?head=")) return { json: [{ number: 8391, base: { ref: DEPLOY }, labels: [] }] };
  if (p === "pulls/8391") return pr.error ? { error: pr.error } : { json: pr };
  return { json: {} };
};

test("VERDICTS: github-dirty is a sync verdict (exit 0)", () => {
  assert.deepEqual([VERDICTS, SYNC_VERDICTS].map((l) => l.filter((v) => v === "github-dirty").length), [1, 1]);
  assert.equal(exitCode({ ok: true, verdict: "github-dirty" }), 1);
});

test("decideSync: GitHub dirty with several bases = github-dirty; one base, or behind a conflict / red tip, does not", () => {
  const githubDirty = { bases: ["6c07971e00", "0a8adf0f00", "4e23b2eb00"], evidence: "mergeable:false/dirty" };
  const d = decideSync({ behind: true, conflict: false, ci: "success", githubDirty });
  assert.equal(d.verdict, "github-dirty");
  assert.equal(d.why, "GitHub reports the PR mergeable:false/dirty while the local merge is clean: 3 merge bases (6c07971e, 0a8adf0f, 4e23b2eb), a criss-cross git's ort merges and GitHub's check does not; sync once, so the tip becomes the one merge base");
  assert.equal(decideSync({ behind: true, conflict: false, ci: "success", githubDirty: { bases: ["a"], evidence: "x" } }).verdict, "no");
  assert.equal(decideSync({ behind: true, conflict: true, githubDirty }).verdict, "conflict");
  assert.equal(decideSync({ behind: true, conflict: false, githubDirty, tip: { state: "code-red", evidence: "e" } }).verdict, "tip-red");
  assert.equal(decideSync({ behind: false, conflict: false, githubDirty }).verdict, "no");
});

test("githubMergeability: false or dirty is dirty; null is unknown; true/clean is clean", () => {
  assert.deepEqual(githubMergeability({ mergeable: false, mergeable_state: "dirty" }), { dirty: true, known: true, evidence: "mergeable:false/dirty" });
  assert.equal(githubMergeability({ mergeable: null, mergeable_state: "unknown" }).known, false);
  assert.equal(githubMergeability({ mergeable: null, mergeable_state: "unknown" }).dirty, false);
  assert.deepEqual(githubMergeability({ mergeable: true, mergeable_state: "clean" }), { dirty: false, known: true, evidence: "mergeable:true/clean" });
});

test("mergeBases: the criss-cross fixture has two bases; a plain branch has one", () => {
  const xx = crissCross();
  const b = mergeBases("origin/deploy", "origin/pr", xx.readGit);
  assert.deepEqual([...b.bases].sort(), [xx.t1, xx.p1].sort());
  assert.equal(mergeBases("origin/deploy", "origin/pr", crissCross({ single: true }).readGit).bases.length, 1);
});

test("needsSync: criss-cross + GitHub dirty = github-dirty (local merge clean), and sync-pr accepts it without --force-clean-behind", () => {
  const xx = crissCross();
  const v = needsSync("pr", { fetch: false, readGit: xx.readGit, request: api({ mergeable: false, mergeable_state: "dirty" }) });
  assert.equal(v.ok, true); assert.equal(v.behind, true); assert.equal(v.conflict, false);
  assert.equal(v.verdict, "github-dirty", v.why);
  assert.equal(v.mergeBases.length, 2);
  assert.equal(exitCode(v), 1);
  assert.equal(syncRefusal(v), null, "no force flag needed");
  assert.equal(forceCleanBehindWarning(v), null, "no override warning");
});

test("needsSync: criss-cross but GitHub clean, unknown, unreadable or offline stays no (with a note when undecided)", () => {
  const xx = crissCross();
  assert.equal(needsSync("pr", { fetch: false, readGit: xx.readGit, request: api({ mergeable: true, mergeable_state: "clean" }) }).verdict, "no");
  const pending = needsSync("pr", { fetch: false, readGit: xx.readGit, request: api({ mergeable: null, mergeable_state: "unknown" }) });
  assert.equal(pending.verdict, "no"); assert.equal(pending.note, "2 merge bases (criss-cross); GitHub has not computed mergeability yet (mergeable:null/unknown): re-run for github-dirty");
  const err = needsSync("pr", { fetch: false, readGit: xx.readGit, request: api({ error: "HTTP 502" }) });
  assert.equal(err.verdict, "no"); assert.equal(err.note, "2 merge bases (criss-cross); PR unreadable (HTTP 502): github-dirty cannot be detected");
  const off = needsSync("pr", { fetch: false, offline: true, readGit: xx.readGit });
  assert.equal(off.verdict, "no"); assert.equal(off.note, "2 merge bases (criss-cross); offline: GitHub's mergeability not read, github-dirty cannot be detected; offline: CI state not read, only a conflict can be detected");
});

test("needsSync: a single merge base never reads the PR (a clean single-base merge is what GitHub sees)", () => {
  const calls = [];
  const v = needsSync("pr", { fetch: false, readGit: crissCross({ single: true }).readGit, request: api({ mergeable: false, mergeable_state: "dirty" }, calls) });
  assert.equal(v.verdict, "no");
  assert.ok(!calls.some((p) => p.startsWith("pulls")), calls.join(" "));
});

// Sweep mode: many PRs in one call (a 27-PR loop of single calls hit a 30-minute limit at 22 PRs on 2026-12-03: each
// call paid its own fetch, its own deploy-tip read and a ~110 s local merge).

/** deploy tip + three PR heads at refs/remotes/origin/pr/<n>: #101 clean-behind, #102 conflicting, #103 clean-behind. */
function sweepRepo() {
  const dir = mkTmpDir("needs-sync-sweep-");
  const g = initRepo(dir, { branch: "deploy" });
  const put = (f, t) => fs.writeFileSync(path.join(dir, f), t);
  put("f.txt", "base\n"); g("add", "."); g("commit", "-qm", "base");
  for (const [n, file, text] of [[101, "b1.txt", "one\n"], [102, "f.txt", "pr\n"], [103, "b3.txt", "three\n"]]) {
    g("checkout", "-qb", `b${n}`, "deploy"); put(file, text); g("add", "."); g("commit", "-qm", `pr ${n}`);
    g("update-ref", `refs/remotes/origin/pr/${n}`, `b${n}`); g("update-ref", `refs/remotes/origin/b${n}`, `b${n}`);
  }
  g("checkout", "-q", "deploy"); put("f.txt", "tip\n"); g("add", "."); g("commit", "-qm", "tip");
  g("update-ref", "refs/remotes/origin/deploy", "deploy");
  const fetches = [];
  // No remote in the fixture: a fetch is recorded and answered by `onFetch` (default: it worked).
  const readGit = (onFetch = () => ({ code: 0, out: "", err: "" })) => alias((args) => (args[0] === "fetch" ? (fetches.push(args), onFetch(args, fetches.length)) : runIn(dir)(args)));
  return { readGit, fetches, tip: g("rev-parse", "deploy"), sha: (n) => g("rev-parse", `b${n}`) };
}
const pullOf = (n, more = {}) => ({ number: n, state: "open", draft: false, auto_merge: null, base: { ref: DEPLOY }, head: { ref: `b${n}` }, labels: [], ...more });
/** The API of a sweep: the open-PR list is `pulls`, every head has one green ci.yml run, no gate status. */
const sweepApi = (pulls, calls = []) => { const api = greenApi("2100-01-01T00:00:00Z", () => [], calls); return (p) => (p.startsWith("pulls?state=open") ? (calls.push(p), { json: pulls }) : api(p)); };

test("needsSyncSweep: three PRs = ONE fetch with explicit pull refspecs, ONE deploy-tip read, one verdict each", () => {
  const r = sweepRepo(), calls = [];
  const s = needsSyncSweep([{ pr: 101 }, { pr: 102 }, { pr: 103 }], { readGit: r.readGit(), request: sweepApi([101, 102, 103].map((n) => pullOf(n)), calls) });
  assert.equal(s.ok, true, s.error);
  assert.equal(r.fetches.length, 1, "one fetch for the whole sweep");
  assert.deepEqual(r.fetches[0], ["fetch", "--no-tags", "origin", "+refs/heads/claude/f1-game-project-26h3ng:refs/remotes/origin/deploy",
    "+refs/pull/101/head:refs/remotes/origin/pr/101", "+refs/pull/102/head:refs/remotes/origin/pr/102", "+refs/pull/103/head:refs/remotes/origin/pr/103"]);
  assert.equal(calls.filter((p) => p.startsWith("actions/workflows/pages.yml")).length, 1, "one deploy-tip read");
  assert.equal(calls.filter((p) => p.startsWith("pulls")).length, 1, "the open list only: no per-PR read");
  assert.deepEqual(s.results.map((v) => [v.pr, v.branch, v.verdict]), [[101, "b101", "no"], [102, "b102", "conflict"], [103, "b103", "no"]]);
  assert.deepEqual(s.results.map((v) => v.head), [101, 102, 103].map(r.sha));
  assert.equal(s.tip, r.tip);
  assert.deepEqual(s.counts, { no: 2, conflict: 1 });
  assert.equal(sweepExitCode(s), 1, "one PR needs a sync");
  assert.equal(sweepLine(s.results[1]), "= sync needed: conflict (merging the deploy tip conflicts) pr=#102 branch=b102");
  assert.equal(sweepLine(s.results[0]), "= sync needed: no (behind with no conflict (ci success): clean-behind is not a reason) pr=#101 branch=b101");
});

test("needsSyncSweep: a train-boardable car skips the local merge; other green behind heads run it, and (head, tip) caches it", () => {
  const r = sweepRepo();
  const pulls = [pullOf(101, { labels: [{ name: "land" }] }), pullOf(102, { labels: [{ name: "land" }] }), pullOf(103, { draft: true })];
  const merged = [];
  const mergeCheck = (a) => { merged.push(a.head); return { ...crossedMerge, tip: r.tip }; };
  const mergeCache = createMergeCache(null);
  const s = needsSyncSweep([{ pr: 101 }, { pr: 102 }, { pr: 103 }], { readGit: r.readGit(), request: sweepApi(pulls), mergeCheck, mergeCache });
  assert.deepEqual(merged, [r.sha(103)], "only the draft: #101 is a train car, #102 conflicts");
  assert.deepEqual(s.results.map((v) => v.verdict), ["no", "conflict", "tip-crossed"]);
  assert.equal(s.results[0].mergeSkipped, "train-car");
  assert.equal(s.results[0].note, "local merge skipped: a train car (ready, land, no hold, unarmed); the train's fold screen runs gen, ratchets and the guards on it");
  assert.deepEqual(s.merges, { run: 1, cached: 0, skippedTrainCar: 1 });
  // A held car, an armed one and a draft are not train cars: the merge runs for them.
  for (const more of [{ labels: [{ name: "land" }, { name: "hold" }] }, { labels: [{ name: "land" }], auto_merge: {} }, { labels: [{ name: "land" }], draft: true }]) {
    const one = needsSyncSweep([{ pr: 101 }], { readGit: r.readGit(), request: sweepApi([pullOf(101, more)]), mergeCheck: () => cleanMerge });
    assert.deepEqual(one.merges, { run: 1, cached: 0, skippedTrainCar: 0 }, JSON.stringify(more));
  }
  // The repeat sweep on the same head and tip is free; a merge that reports another tip is never stored.
  const again = needsSyncSweep([{ pr: 103 }], { readGit: r.readGit(), request: sweepApi(pulls), mergeCheck, mergeCache });
  assert.equal(merged.length, 1, "no second merge");
  assert.deepEqual([again.results[0].verdict, again.results[0].mergeSkipped, again.results[0].merge], ["tip-crossed", "cached", { rows: ["ratchets"], evidence: RAT_OVER }]);
  const other = createMergeCache(null);
  needsSyncSweep([{ pr: 103 }], { readGit: r.readGit(), request: sweepApi(pulls), mergeCheck: () => crossedMerge, mergeCache: other });
  assert.equal(other.get(r.sha(103), r.tip), null, "crossedMerge names tip 1a2b3c4d, not this tip");
  // The single-branch call never skips for a train car (sync-pr's and the CLI's default are unchanged).
  let n = 0;
  const single = needsSync("b101", { fetch: false, readGit: r.readGit(), request: (p) => (p.startsWith("pulls?head=") ? { json: [pulls[0]] } : sweepApi(pulls)(p)), mergeCheck: () => { n++; return cleanMerge; } });
  assert.deepEqual([n, single.verdict, "mergeSkipped" in single], [1, "no", false]);
});

test("needsSyncSweep: a deleted head branch falls back to refs/pull/<n>/head (one retry), and a PR outside the open list is read once", () => {
  const r = sweepRepo();
  const gone = (args, nth) => (nth === 1 ? { code: 128, out: "", err: "fatal: couldn't find remote ref refs/heads/train/x" } : { code: 0, out: "", err: "" });
  const request = (p) => (p.startsWith("pulls?head=") ? { json: /state=all/.test(p) ? [pullOf(103, { state: "closed" })] : [] } : sweepApi([])(p));
  const s = needsSyncSweep([{ branch: "b101" }, { branch: "train/x" }], { readGit: r.readGit(gone), request });
  assert.equal(s.ok, true, s.error);
  assert.equal(r.fetches.length, 2);
  assert.deepEqual(r.fetches[0].slice(4), ["+refs/heads/b101:refs/remotes/origin/b101", "+refs/heads/train/x:refs/remotes/origin/train/x"]);
  assert.deepEqual(r.fetches[1].slice(4), ["+refs/heads/b101:refs/remotes/origin/b101", "+refs/pull/103/head:refs/remotes/origin/pr/103"]);
  assert.deepEqual(s.results.map((v) => [v.ok, v.pr, v.branch, v.verdict]), [[true, null, "b101", "no"], [true, 103, "train/x", "no"]]);
  assert.equal(s.results[1].head, r.sha(103));
  assert.equal(s.results[1].note, "origin/train/x is gone: the head is read from refs/pull/103/head");
  assert.equal(sweepLine(s.results[0]).endsWith("reason) branch=b101"), true, "no pr= without a number");
  // A gone branch with no PR is that row's `unknown`, not the sweep's failure; with nothing to sync the exit is 3.
  const r2 = sweepRepo();
  const none = needsSyncSweep([{ branch: "b101" }, { branch: "train/x" }], { readGit: r2.readGit(gone), request: (p) => (p.startsWith("pulls?head=") ? { json: [] } : sweepApi([])(p)) });
  assert.deepEqual(none.results.map((v) => v.ok), [true, false]);
  assert.equal(sweepLine(none.results[1]), "= sync needed: unknown (origin/train/x is gone and no PR of that head into claude/f1-game-project-26h3ng was found) branch=train/x");
  assert.deepEqual([none.counts, sweepExitCode(none)], [{ no: 1, unknown: 1 }, 3]);
  // Another fetch failure fails the sweep.
  assert.deepEqual(needsSyncSweep([{ pr: 101 }], { readGit: sweepRepo().readGit(() => ({ code: 128, out: "", err: "fatal: unable to access" })), request: sweepApi([pullOf(101)]) }), { ok: false, error: "fetch failed: fatal: unable to access" });
  // #103 merged: not in the open list, so pulls/103 is read; an unreadable one is `unknown`.
  const r3 = sweepRepo();
  const closed = needsSyncSweep([{ pr: 103 }, { pr: 999 }], { readGit: r3.readGit(), request: (p) => (p === "pulls/103" ? { json: pullOf(103, { state: "closed" }) } : p === "pulls/999" ? { error: "HTTP 404" } : sweepApi([])(p)) });
  assert.deepEqual(closed.results.map((v) => [v.pr, v.ok, v.verdict || v.error]), [[103, true, "no"], [999, false, "PR #999 unreadable: HTTP 404"]]);
  assert.deepEqual(r3.fetches[0].slice(4), ["+refs/pull/103/head:refs/remotes/origin/pr/103"]);
});

/** A fetch answered as git does: exit 128 naming the first asked ref that is in `missing`. */
const missingRefs = (...missing) => (args) => {
  const hit = args.map((a) => /^\+(.+?):/.exec(a)?.[1]).find((ref) => missing.includes(ref));
  return hit ? { code: 128, out: "", err: `fatal: couldn't find remote ref ${hit}` } : { code: 0, out: "", err: "" };
};
const landPull = (n, repo = REPO) => pullOf(n, { labels: [{ name: "land" }], head: { ref: `b${n}`, repo: { full_name: repo } } });

test("needsSyncSweep: a missing pull ref reads the PR's own branch; the sweep goes on (#14204)", () => {
  const r = sweepRepo();
  const s = needsSyncSweep([], { allLand: true, readGit: r.readGit(missingRefs("refs/pull/102/head")), request: sweepApi([101, 102, 103].map((n) => landPull(n))) });
  assert.equal(s.ok, true, s.error);
  assert.deepEqual(r.fetches.map((f) => f.slice(4)), [
    ["+refs/pull/101/head:refs/remotes/origin/pr/101", "+refs/pull/102/head:refs/remotes/origin/pr/102", "+refs/pull/103/head:refs/remotes/origin/pr/103"],
    ["+refs/pull/101/head:refs/remotes/origin/pr/101", "+refs/heads/b102:refs/remotes/origin/pr/102", "+refs/pull/103/head:refs/remotes/origin/pr/103"]]);
  assert.deepEqual(s.results.map((v) => [v.pr, v.verdict]), [[101, "no"], [102, "conflict"], [103, "no"]]);
  assert.match(s.results[1].note, /^refs\/pull\/102\/head is missing on origin: the head is read from refs\/heads\/b102/);
});

test("needsSyncSweep: a PR with no readable head is that row's error; the others keep their verdicts (#14204)", () => {
  const pulls = [101, 102, 103].map((n) => landPull(n));
  const both = needsSyncSweep([], { allLand: true, readGit: sweepRepo().readGit(missingRefs("refs/pull/102/head", "refs/heads/b102")), request: sweepApi(pulls) });
  assert.equal(both.ok, true, both.error);
  assert.deepEqual(both.results.map((v) => [v.pr, v.verdict || v.error]), [[101, "no"], [102, "refs/pull/102/head is missing on origin, and so is refs/heads/b102"], [103, "no"]]);
  // A fork's branch name may exist here too: it is never read as the fork's head.
  const fork = sweepRepo();
  const f = needsSyncSweep([], { allLand: true, readGit: fork.readGit(missingRefs("refs/pull/102/head")), request: sweepApi([pulls[0], landPull(102, "someone/fork"), pulls[2]]) });
  assert.deepEqual(f.results.map((v) => [v.pr, v.verdict || v.error]), [[101, "no"], [102, "refs/pull/102/head is missing on origin"], [103, "no"]]);
  assert.ok(!fork.fetches.flat().some((a) => a.includes("refs/heads/b102")));
  // Every row missing twice stays inside the retry bound.
  const all = needsSyncSweep([], { allLand: true, request: sweepApi(pulls), readGit: sweepRepo().readGit(missingRefs(...[101, 102, 103].flatMap((n) => [`refs/pull/${n}/head`, `refs/heads/b${n}`]))) });
  assert.deepEqual([all.ok, all.counts], [true, { unknown: 3 }]);
});

test("needsSync: a single branch that is gone on origin reads its PR's pull ref; any other fetch failure is still an error", () => {
  const r = sweepRepo();
  const gone = (args, nth) => (nth === 1 ? { code: 128, out: "", err: "fatal: couldn't find remote ref train/x" } : { code: 0, out: "", err: "" });
  const request = (p) => (p.startsWith("pulls?head=") ? { json: /state=all/.test(p) ? [pullOf(103, { state: "closed" })] : [] } : sweepApi([])(p));
  const v = needsSync("train/x", { readGit: r.readGit(gone), request });
  assert.equal(v.ok, true, v.error);
  assert.deepEqual(r.fetches, [["fetch", "--no-tags", "origin", "train/x", "claude/f1-game-project-26h3ng"],
    ["fetch", "--no-tags", "origin", "+refs/heads/claude/f1-game-project-26h3ng:refs/remotes/origin/deploy", "+refs/pull/103/head:refs/remotes/origin/pr/103"]]);
  assert.deepEqual([v.branch, v.head, v.verdict, v.note], ["train/x", r.sha(103), "no", "origin/train/x is gone: the head is read from refs/pull/103/head"]);
  const noPr = needsSync("train/x", { readGit: sweepRepo().readGit(gone), request: (p) => (p.startsWith("pulls?head=") ? { json: [] } : sweepApi([])(p)) });
  assert.deepEqual(noPr, { ok: false, error: "fetch failed: fatal: couldn't find remote ref train/x" });
  assert.equal(exitCode(noPr), 3);
  const net = needsSync("b101", { readGit: sweepRepo().readGit(() => ({ code: 128, out: "", err: "fatal: unable to access" })), request: () => assert.fail("no API read for a network failure") });
  assert.deepEqual(net, { ok: false, error: "fetch failed: fatal: unable to access" });
});

test("single-branch output is unchanged: the same fetch, result keys and line; the CLI sweeps only for 2+ branches, --prs or --all-land", () => {
  const r = sweepRepo();
  const v = needsSync("b101", { readGit: r.readGit(), request: sweepApi([]) });
  assert.deepEqual(r.fetches, [["fetch", "--no-tags", "origin", "b101", "claude/f1-game-project-26h3ng"]]);
  assert.deepEqual(Object.keys(v), ["ok", "branch", "head", "tip", "behind", "conflict", "unionConflicts", "mergeBases", "githubDirty", "ci", "failedJobs", "attempt", "retryFailedJobs",
    "deployTip", "retest", "gate", "ciBase", "baseMoved", "merge", "foldRed", "verdict", "why", "note"]);
  assert.equal(`${verdictLine(v)} (${v.why})`, "= sync needed: no (behind with no conflict (ci success): clean-behind is not a reason)");
  assert.equal(v.note, null);
  const sweep = (argv) => { const a = parseArgs(argv); return a.bad ? `bad:${a.bad}` : a.flags.has("--prs") || a.flags.has("--all-land") || a.branches.length > 1; };
  assert.equal(sweep(["b101"]), false);
  assert.equal(sweep(["b101", "--json", "--offline", "--no-merge-check"]), false);
  assert.equal(sweep(["b101", "b102"]), true);
  assert.equal(sweep(["--all-land"]), true);
  assert.deepEqual(parseArgs(["--prs", "8438,#8446", "--prs=8501,8438", "--json"]), { branches: [], prs: [8438, 8446, 8501], flags: new Set(["--prs", "--json"]), bad: "" });
  assert.equal(sweep(["--prs"]), "bad:--prs");
  assert.equal(sweep(["--prs", "x,1"]), "bad:--prs x,1");
  assert.equal(sweep(["b101", "--definitely-not-a-flag"]), "bad:--definitely-not-a-flag");
  assert.equal(missingRemoteRef({ err: "fatal: couldn't find remote ref refs/heads/a/b" }), "refs/heads/a/b");
  assert.equal(missingRemoteRef({ err: "fatal: unable to access" }), "");
});

test("needsSyncSweep: five full pages of open PRs is a cut-off list, an error, never a partial sweep (#11420 m1)", () => {
  const r = sweepRepo();
  const pages = [];
  const request = (p) => { if (!p.startsWith("pulls?state=open")) return { json: [] }; pages.push(p); return { json: Array.from({ length: 100 }, (_, i) => pullOf(pages.length * 1000 + i)) }; };
  assert.deepEqual(needsSyncSweep([], { readGit: r.readGit(), request, allLand: true }), { ok: false, error: "open PRs unreadable: more than 5 pages of open PRs" });
  assert.equal(pages.length, 5);
});

test("needsSyncSweep: --all-land sweeps every open PR that carries land; offline reads refs only (no fetch, no API)", () => {
  const r = sweepRepo();
  const pulls = [pullOf(101, { labels: [{ name: "land" }] }), pullOf(102), pullOf(103, { labels: ["land"] })];
  const s = needsSyncSweep([], { readGit: r.readGit(), request: sweepApi(pulls), allLand: true });
  assert.deepEqual(s.results.map((v) => v.pr), [101, 103]);
  assert.equal(sweepExitCode(s), 0, "nothing to sync");
  assert.deepEqual(needsSyncSweep([], { readGit: r.readGit(), request: () => ({ error: "HTTP 502" }), allLand: true }), { ok: false, error: "open PRs unreadable: HTTP 502" });
  const before = r.fetches.length;
  const off = needsSyncSweep([{ pr: 102 }, { branch: "b101" }], { offline: true, readGit: r.readGit(), request: () => assert.fail("offline reads no API") });
  assert.equal(r.fetches.length, before);
  assert.deepEqual(off.results.map((v) => [v.pr, v.branch, v.verdict]), [[102, "pr/102", "conflict"], [null, "b101", "no"]]);
  assert.equal(needsSyncSweep([], { offline: true, allLand: true, readGit: r.readGit(), request: () => ({}) }).ok, false);
});

test("createMergeCache: persists by (head, tip); a corrupt file is an empty cache", () => {
  const file = path.join(mkTmpDir("needs-sync-cache-"), "sub", "merge.json");
  const a = createMergeCache(file);
  assert.equal(a.get("h", "t"), null);
  a.set("h", "t", { rows: ["gen"], evidence: "e" });
  assert.deepEqual(createMergeCache(file).get("h", "t"), { rows: ["gen"], evidence: "e" });
  assert.equal(createMergeCache(file).get("h", "t2"), null);
  fs.writeFileSync(file, "{not json");
  assert.equal(createMergeCache(file).get("h", "t"), null);
});

// #8583 A2: #8496 (tests/groups.json + 100 unit files, ~900 s alone) carried `land` 5.7 h: needs-sync said `no` (a
// train re-tests it) while every train screen dropped it alone ("rides a later train"), and a sync changed nothing. The
// broad-car lane (merge-train.mjs broadLane) boards such a car; the verdict stays `no` and names that, not the fold.
test("decideSync (#8583 A2): a retest-refused train car the screen defers alone = no, naming the broad-car lane", () => {
  const f = { behind: true, conflict: false, ci: "success", retest: { refused: true, tipMerges: 1 }, boardable: true };
  assert.equal(decideSync(f).why, "the gate's retest row refused this head, but it is a train car (ready, land, no hold, unarmed): the next train re-tests it on the fold; sync only for a conflict, a stale red or a real red");
  const alone = { ms: 900_000, files: 110, how: "the touched tests/unit files", limitMs: 336_000 };
  const d = decideSync({ ...f, screenAlone: alone });
  assert.deepEqual(d, { verdict: "no", why: "the gate's retest row refused this head, and the train screen defers it alone (retest bound ~900 s, 110 unit file(s), over the gate's 336 s line): a sync changes neither; the broad-car lane gives it a 1-car train once 3 trains have passed it over" });
  assert.equal(decideSync({ ...f, boardable: false, screenAlone: alone }).verdict, "retest-refused", "not a train car: the old cure");
});
test("screenDefersAlone (#8583 A2): the screen's own alone test on the car's merge onto the tip; every doubt is null", () => {
  const T = "a".repeat(40), H = "b".repeat(40), TREE = "c".repeat(40);
  const calls = [];
  const readGit = (args) => {
    calls.push(args.join(" "));
    if (args[0] === "merge-tree") return { code: 0, out: `${TREE}\n` };
    if (args[0] === "diff") return { code: 0, out: "tests/groups.json\nREADME.md\n" };
    return { code: 1, out: "" };
  };
  const seen = [];
  const bound = (paths, o) => { seen.push([paths, o]); return { ms: 400_000, files: ["a", "b"], how: "the touched files" }; };
  assert.deepEqual(screenDefersAlone({ tip: T, head: H, readGit, bound, limitMs: 336_000 }), { ms: 400_000, files: 2, how: "the touched files", limitMs: 336_000 });
  assert.deepEqual(seen, [[["tests/groups.json", "README.md"], { newer: [] }]], "the fold onto the deploy tip: an empty tip side, as the screen's");
  assert.deepEqual(calls, [`merge-tree --write-tree --no-messages ${T} ${H}`, `diff --name-only ${T} ${TREE}`]);
  assert.equal(screenDefersAlone({ tip: T, head: H, readGit, bound: () => ({ ms: 336_000, files: [] }), limitMs: 336_000 }), null, "at the line is not over it");
  assert.equal(screenDefersAlone({ tip: T, head: H, readGit, bound: () => ({ error: "no timings" }), limitMs: 1 }), null);
  assert.equal(screenDefersAlone({ tip: T, head: H, readGit, bound: () => { throw new Error("x"); }, limitMs: 1 }), null);
  assert.equal(screenDefersAlone({ tip: T, head: H, readGit: (a) => (a[0] === "merge-tree" ? { code: 1, out: "" } : readGit(a)), bound, limitMs: 1 }), null, "a conflict is its own verdict");
});

// #8584 row 5: the single-branch CLI reads cached refs unless --fetch, prints the verdict line first, exits 0 on `no`.
test("CLI: cached refs by default, --fetch fetches, --offline never fetches", () => {
  const opts = (argv) => cliOptions(parseArgs(argv).flags);
  assert.deepEqual(opts(["b101"]), { fetch: false, offline: false }, "default: cached refs");
  assert.deepEqual(opts(["b101", "--fetch"]), { fetch: true, offline: false });
  assert.deepEqual(opts(["b101", "--fetch", "--offline"]), { fetch: false, offline: true }, "--offline wins");
  assert.equal(parseArgs(["b101", "--fetch"]).bad, "");
  const r = sweepRepo();
  const cached = needsSync("b101", { ...opts(["b101"]), readGit: r.readGit(), request: sweepApi([]) });
  assert.deepEqual(r.fetches, [], "the cached read runs no git fetch");
  assert.equal(cached.verdict, "no");
  const fetched = needsSync("b101", { ...opts(["b101", "--fetch"]), readGit: r.readGit(), request: sweepApi([]) });
  assert.deepEqual(r.fetches, [["fetch", "--no-tags", "origin", "b101", "claude/f1-game-project-26h3ng"]]);
  assert.equal(fetched.verdict, cached.verdict);
});
test("CLI: verdict line first, then notes; a missing cached ref names --fetch; exit 0 no / 1 sync / 3 undecided", () => {
  const v = { ok: true, verdict: "no", why: "up to date", note: "a note", head: "a".repeat(40), tip: "b".repeat(40) };
  const lines = cliLines(v);
  assert.deepEqual(lines[0], { stream: "out", text: "= sync needed: no (up to date)" });
  assert.deepEqual(lines.slice(1).map((l) => l.stream), ["err", "err"]);
  assert.match(lines[2].text, /cached refs aaaaaaaa on tip bbbbbbbb .*--fetch/);
  assert.deepEqual(cliLines({ ...v, note: null }, { fetched: true }), [{ stream: "out", text: "= sync needed: no (up to date)" }], "fetched: no cached note");
  assert.equal(JSON.parse(cliLines(v, { json: true })[0].text).refs, "cached");
  assert.deepEqual(cliLines({ ok: false, error: "cannot resolve origin/x" }), [{ stream: "err", text: "needs-sync: cannot resolve origin/x (cached refs: pass --fetch)" }]);
  assert.deepEqual(cliLines({ ok: false, error: "cannot resolve origin/x" }, { fetched: true }), [{ stream: "err", text: "needs-sync: cannot resolve origin/x" }]);
  assert.equal(exitCode({ ok: true, verdict: "no" }), 0, "no sync needed exits 0");
  assert.equal(exitCode({ ok: true, verdict: "tip-red" }), 0);
  for (const s of SYNC_VERDICTS) assert.equal(exitCode({ ok: true, verdict: s }), 1, s);
  assert.equal(exitCode({ ok: false }), 3);
});

// #10964 fold-red: the newest train left a green `land` car out "red alone on the fold" at its head (#10683, #10901).
// The row is built by merge-train itself (screenAccept → trainBody), so a change of its wording fails here first.
const hx = (c) => c.repeat(40);
const foldWhy = screenAccept({ tip: hx("7"), cars: [{ pr: 9, head: hx("9"), ok: false, why: "dom-ownership.test.mjs: baseline entry", tree: hx("e"), parent: hx("f") }] })({ car: { pr: 9, head: hx("9") }, tree: hx("e"), parentTree: hx("f") }).why;
const trainPr = (body, more = {}) => ({ number: 10963, head: { ref: "train/t-1" }, base: { ref: DEPLOY }, created_at: "2026-12-11T00:00:00Z", body, ...more });
const foldBody = trainBody({ base: hx("7"), cars: [{ pr: 5, head: hx("5"), ref: "car-5" }], dropped: [{ pr: 9, why: foldWhy }, { pr: 12, why: "waiting: the next train" }] });

test("foldRedRow: reads merge-train's own 'red alone on the fold' row for one PR; other rows and PRs are none", () => {
  assert.equal(foldWhy, "red alone on the fold (screen on 77777777): dom-ownership.test.mjs: baseline entry");
  assert.deepEqual(foldRedRow(foldBody, 9), { screen: "77777777", why: "dom-ownership.test.mjs: baseline entry" });
  assert.equal(foldRedRow(foldBody, 12), null, "a waiting row is not fold-red");
  assert.equal(foldRedRow(foldBody, 1), null, "#1 is not #12's prefix");
  assert.equal(foldRedRow(foldBody, 5), null, "a car aboard");
  assert.deepEqual(foldRedRow("- #10683: red alone on the fold (screen on 731128a2)", 10683), { screen: "731128a2", why: "" }, "the issue's row shape");
  assert.equal(foldRedRow(foldBody.replace(/red alone/, "red on the cumulative fold"), 9), null, "a cumulative red is another car's context");
  assert.equal(foldRedRow(null, 9), null);
});
test("newestTrain / headPushedAt / foldRedFact: the newest train, the head's first push, the head must predate the train", () => {
  const older = trainPr("", { number: 1, created_at: "2026-12-10T00:00:00Z" });
  const other = { number: 2, head: { ref: "claude/x" }, base: { ref: DEPLOY }, created_at: "2026-12-12T00:00:00Z" };
  assert.equal(newestTrain([older, other, trainPr("")]).number, 10963);
  assert.equal(newestTrain([other]), null);
  assert.equal(newestTrain(null), null);
  assert.equal(headPushedAt([{ created_at: "2026-12-10T02:00:00Z" }, { created_at: "2026-12-10T01:00:00Z" }], "2026-12-01T00:00:00Z"), Date.parse("2026-12-10T01:00:00Z"));
  assert.equal(headPushedAt([], "2026-12-01T00:00:00Z"), Date.parse("2026-12-01T00:00:00Z"));
  assert.ok(Number.isNaN(headPushedAt([], "")));
  const t = trainPr(foldBody);
  assert.deepEqual(foldRedFact({ train: t, pr: 9, pushedAt: Date.parse("2026-12-10T00:00:00Z") }), { train: 10963, screen: "77777777", why: "dom-ownership.test.mjs: baseline entry" });
  assert.equal(foldRedFact({ train: t, pr: 9, pushedAt: Date.parse("2026-12-11T00:05:00Z") }), null, "a head pushed after the train is not the head it screened");
  assert.equal(foldRedFact({ train: t, pr: 9, pushedAt: NaN }), null);
  assert.equal(foldRedFact({ train: t, pr: 12, pushedAt: 0 }), null);
  assert.equal(foldRedFact({ train: null, pr: 9, pushedAt: 0 }), null);
});
test("decideSync: fold-red = tip-crossed with reason fold-red; conflict, tip-red and gate-refused keep theirs", () => {
  const base = { behind: true, conflict: false, ci: "success", foldRed: { train: 10963, screen: "731128a2", why: "x" } };
  const d = decideSync(base);
  assert.equal(d.verdict, "tip-crossed");
  assert.equal(d.reason, FOLD_RED);
  assert.equal(d.why, "fold-red: train #10963 left this head out, red alone on the fold (screen on 731128a2): x; its own CI never ran on that merge, so no train takes it until its head changes: sync and push, so its CI tests the combination, then fix what it shows");
  assert.equal(exitCode({ ok: true, ...d }), 1);
  assert.equal(syncRefusal({ ok: true, ...d }), null, "sync-pr syncs it without --force-clean-behind");
  assert.equal(decideSync({ ...base, behind: false }).verdict, "no");
  assert.equal(decideSync({ ...base, conflict: true }).verdict, "conflict");
  assert.equal(decideSync({ ...base, tip: { state: "code-red", evidence: "x" } }).verdict, "tip-red");
  assert.equal(decideSync({ ...base, gate: { refused: true, rows: ["ratchets"] } }).verdict, "gate-refused");
  assert.equal(decideSync({ ...base, retest: { refused: true, tipMerges: 1 }, boardable: true }).verdict, "tip-crossed", "a train car's retest `no` no longer parks it");
  assert.equal(decideSync({ ...base, foldRed: null }).reason, undefined);
});
test("needsSync: a green land car the newest train named red alone at this head = tip-crossed/fold-red, no local merge; a newer head = no", () => {
  const car = { number: 9, state: "open", draft: false, auto_merge: null, base: { ref: DEPLOY }, labels: [{ name: "land" }] };
  const api = ({ pushed = "2000-01-01T00:00:00Z", pr = car, trains = { json: [trainPr(foldBody)] }, calls = [] } = {}) => {
    const g = greenApi(pushed, () => []);
    return (p) => { calls.push(p); return p.startsWith("pulls?head=") ? { json: pr ? [pr] : [] } : p.startsWith("pulls?state=all") ? trains : g(p); };
  };
  const run = (o = {}, opts = {}) => needsSync("pr", { fetch: false, readGit: alias(repo(["a.txt", "a\n"], ["b.txt", "b\n"])), request: api(o), ...opts });
  const merges = [];
  const v = run({}, { mergeCheck: (a) => { merges.push(a); return cleanMerge; } });
  assert.equal(v.verdict, "tip-crossed");
  assert.equal(v.reason, "fold-red");
  assert.deepEqual(v.foldRed, { train: 10963, screen: "77777777", why: "dom-ownership.test.mjs: baseline entry" });
  assert.equal(exitCode(v), 1);
  assert.equal(syncRefusal(v), null);
  assert.equal(merges.length, 0, "the screen already measured the merge");
  const newer = run({ pushed: "2100-01-01T00:00:00Z" });
  assert.equal(newer.verdict, "no", "the head was pushed after the train: the row named another head");
  assert.equal(newer.foldRed, null);
  const calls = [];
  assert.equal(run({ pr: { ...car, labels: [] }, calls }).verdict, "no", "not a land PR");
  assert.equal(calls.filter((p) => p.startsWith("pulls?state=all")).length, 0, "no train read for a PR without land");
  assert.equal(run({ trains: { json: [trainPr(foldBody.replace("#9:", "#8:"))] } }).verdict, "no", "another PR's row");
  const err = run({ trains: { error: "HTTP 502" } });
  assert.equal(err.verdict, "no");
  assert.equal(err.note, "train PRs unreadable (HTTP 502): fold-red cannot be detected");
  assert.equal(run({}, { offline: true }).foldRed, null, "offline reads no train");
});
