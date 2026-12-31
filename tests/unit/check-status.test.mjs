import { test } from "node:test";
import assert from "node:assert/strict";
import { gateStatus, ciLine, newestRun, runVerdict, shape, liveVerdict, main } from "../../tools/ci/check-status.mjs";

test("gateStatus takes the newest gate context, with its age and the STALE flag", () => {
  const now = Date.parse("2026-12-02T00:20:00Z");
  const s = [{ context: "gate", state: "pending", description: "old", updated_at: "2026-12-01T00:00:00Z" },
    { context: "gate", state: "success", description: "new", updated_at: "2026-12-02T00:00:00Z" },
    { context: "other", state: "failure", updated_at: "2026-12-03T00:00:00Z" }];
  assert.deepEqual(gateStatus(s, now), { state: "success", description: "new", age: "20m", stale: false });
  assert.equal(gateStatus([], now), null);
});

test("gateStatus flags a pending gate past pr-board's STALE_MIN (#11958: 74 min parked behind a train)", () => {
  const s = [{ context: "gate", state: "pending", created_at: "2026-12-14T17:30:29Z", updated_at: "2026-12-14T17:30:29Z",
    description: "= merge-gate waiting — a train is in flight; this PR boards the next train" }];
  assert.deepEqual(gateStatus(s, Date.parse("2026-12-14T18:44:29Z")), { state: "pending",
    description: "= merge-gate waiting — a train is in flight; this PR boards the next train", age: "1h", stale: true });
  // A refusal is an answer, not a stall: no STALE however old.
  assert.equal(gateStatus([{ ...s[0], state: "failure" }], Date.parse("2026-12-14T20:00:00Z")).stale, false);
});

test("ciLine reads ci-watch's last = ci line, prefix or not", () => {
  assert.equal(ciLine("[ci-watch] x\n[ci-watch] = ci passed (3 jobs) sha=a"), "= ci passed (3 jobs) sha=a");
  assert.equal(ciLine("= ci none"), "= ci none");
  assert.equal(ciLine("nothing"), null);
});

// Real first/last lines of artifacts/logs/ files from 2026-12-14.
const FLOOR = "[tooling-fast] --bg start at=2026-12-14T18:43:52.442Z progress=170a argv=--changed --jobs=3 --quiet\n" +
  "[tooling-fast] = run passed (48 passed, 0 failed)\n= tooling-fast passed (48 files, 0 failed)\n= bg exit 0\n";
const SKILL_DOCTOR = "Ignoring 57 permissions.allow entries from .claude/settings.json: this workspace has not been trusted.\n" +
  "Skills loaded this session\n\n  skill   \n";
const PREFLIP = "[preflip] start: expect 5-15 min (units 452 s on 2026-12-07; caps 23 min)\n[preflip] units ..\n  ok   units (392.5s)\n" +
  "= preflip passed - 4 step(s) green on the merge with tip 2f06833b (head c3d0c93a)\n";
const TEST_BG = "[test-bg] START group=smoke at=2026-12-14T18:00:00Z id=abc loadavg=1.0 workers=2\n";

test("runVerdict reads test-run logs only; a foreign log is null", () => {
  assert.equal(runVerdict(FLOOR), "passed (48 passed, 0 failed)");
  assert.equal(runVerdict(SKILL_DOCTOR), null);
  assert.equal(runVerdict("2026-12-14T08:46:03.0219850Z Current runner version: '2.338.2'\n"), null);
  assert.equal(runVerdict(PREFLIP), "passed (preflip: 4 step(s) green on the merge with tip 2f06833b (head c3d0c93a))");
  assert.equal(runVerdict(TEST_BG), "no verdict yet (running, or died before its summary)");
});

test("newestRun skips logs older than the head and non-test logs (check review: skill-doctor.log took the slot)", () => {
  const logs = [{ log: "a.log", mtimeMs: 5, verdict: runVerdict(FLOOR) }, { log: "b.log", mtimeMs: 20, verdict: runVerdict(TEST_BG) },
    { log: "artifacts/logs/skill-doctor.log", mtimeMs: 25, verdict: runVerdict(SKILL_DOCTOR) }];
  assert.equal(newestRun(logs, 10), "no verdict yet (running, or died before its summary) (b.log)");
  assert.equal(newestRun(logs, 30), null);
  assert.equal(newestRun(logs.slice(2), 10), null);
});

test("shape prints the /check lines and drops what does not apply", () => {
  const lines = shape({ pr: { number: 7, draft: true, state: "open", head: { sha: "bbbbbbbbb" } }, branch: "b", head: "aaaaaaaaa",
    push: "pushed", ci: "= ci passed", gate: null, run: null, live: "no (open, unmerged)" });
  assert.deepEqual(lines, ["PR #7 draft · b", "head aaaaaaa · pushed", "  PR head is bbbbbbb, local aaaaaaa: push or sync first",
    "CI: = ci passed", "gate: absent (expected on a draft or a PR without land)", "run: none", "live: no (open, unmerged)"]);
  assert.equal(shape({ pr: null, branch: "b", head: "a", push: "dirty (1)", ci: null, run: null, live: null })[0], "PR none · b");
});

test("shape's gate line carries the age, and STALE only on an open PR", () => {
  const gate = { state: "pending", description: "= merge-gate waiting", age: "1h", stale: true };
  const open = { number: 7, draft: false, state: "open", head: { sha: "a" } };
  assert.equal(shape({ pr: open, branch: "b", head: "a", push: "pushed", ci: null, gate, run: null, live: null })[2],
    "gate: pending 1h STALE (= merge-gate waiting)");
  assert.equal(shape({ pr: { ...open, state: "closed", merged_at: "2026-12-14T00:00:00Z" }, branch: "b", head: "a", push: "pushed",
    ci: null, gate: { ...gate, state: "success" }, run: null, live: null })[2], "gate: success 1h (= merge-gate waiting)");
});

test("shape uses pr.head.ref on the PR line and skips push hint when merged (#13040 m1, m2)", () => {
  const merged = { number: 9, state: "closed", merged_at: "2026-12-17T00:00:00Z", head: { sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", ref: "feat/from-pr" } };
  const lines = shape({ pr: merged, branch: "cursor/wrong-local", head: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", push: "pushed",
    ci: null, gate: null, run: null, live: null });
  assert.equal(lines[0], "PR #9 merged · feat/from-pr");
  assert.equal(lines.length, 4);
  assert.ok(!lines.some((l) => l.includes("push or sync first")));
  const open = { number: 8, draft: false, state: "open", head: { sha: "b".repeat(40), ref: "pr-branch" } };
  assert.equal(shape({ pr: open, branch: "local-only", head: "a".repeat(40), push: "pushed", ci: null, gate: null, run: null, live: null })[0],
    "PR #8 ready · pr-branch");
});

test("liveVerdict falls back to compare when shallow git ancestry is inconclusive (#13040 m3)", () => {
  const sha = "a".repeat(40), live = "b".repeat(40);
  const shallowStub = { isAncestor: () => 1, isShallow: true, compare: () => "ahead" };
  assert.equal(liveVerdict(sha, live, shallowStub), `no (${live.slice(0, 7)})`);
  assert.equal(liveVerdict(sha, live, { ...shallowStub, compare: () => "behind" }), `yes (${live.slice(0, 7)})`);
  assert.equal(liveVerdict(sha, live, { isAncestor: () => 0, isShallow: true }), `yes (${live.slice(0, 7)})`);
  assert.equal(liveVerdict(sha, live, { isAncestor: (a, b) => (a === live && b === sha ? 0 : 1), isShallow: true }),
    `no (${live.slice(0, 7)})`);
  assert.match(liveVerdict(sha, live, { isAncestor: () => 128, isShallow: true, compare: () => null }),
    /^unknown \(bbbbbbb; shallow clone or missing commit: fetch and retry\)$/);
});

test("a failed PR or status read prints the error and exits 1, never `PR none` with 0 (#16087)", () => {
  const run = (argv, request) => { const out = []; const code = main(argv, { request, log: (l) => out.push(l) }); return { code, text: out.join("\n") }; };
  const denied = { error: "HTTP 403", status: 403, message: "Resource not accessible" };
  const pr = run(["--pr", "7"], () => denied);
  assert.deepEqual(pr, { code: 1, text: "= check-status error — reading PR #7: HTTP 403 (Resource not accessible)" });
  const list = run([], () => ({ error: "HTTP 403" }));
  assert.equal(list.code, 1);
  assert.match(list.text, /^= check-status error — reading the PRs of .*: HTTP 403$/);
  const statuses = run(["7"], (p) => (p.startsWith("pulls/") ? { json: { number: 7, state: "open", head: { sha: "a".repeat(40) } } } : denied));
  assert.equal(statuses.code, 1);
  assert.match(statuses.text, /reading the commit statuses of PR #7: HTTP 403/);
  assert.deepEqual(JSON.parse(run(["7", "--json"], () => ({ error: "HTTP 403" })).text), { error: "PR #7: HTTP 403" });
});
