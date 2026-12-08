// config-carry — #9444 row 1: a `land` PR whose sync voided config-ok is named with `carry` (deploy-tip merges only,
// own config change unmoved) or `re-read`. Pure core plus measure() over an injected request; no network.
import test from "node:test";
import assert from "node:assert/strict";
import { tappedHead, chainSince, intentKey, ownIntent, decide, lineFor, footer, gateVoidsConfig, lastTapAt, candidate, judge, measure } from "../../tools/ci/config-carry.mjs";

const sha = (c) => c.repeat(40);
const A = sha("a"), B = sha("b"), M = sha("c"), T = sha("d"), O = sha("e");
const run = (head, at, pr = 7) => ({ head_sha: head, created_at: at, pull_requests: [{ number: pr }] });
const commit = (s, ...parents) => ({ sha: s, parents: parents.map((p) => ({ sha: p })) });
const file = (filename, patch, extra = {}) => ({ filename, status: "modified", patch, changes: 2, ...extra });
const gate = (state, desc, at = "2026-12-08T13:24:00Z") => ({ context: "gate", state, description: desc, created_at: at });
const tap = (at) => ({ event: "labeled", label: { name: "config-ok" }, created_at: at });

test("tappedHead: the newest run before the tap; a run on the head itself before the tap covers it", () => {
  const runs = [run(A, "2026-12-08T08:00:00Z"), run(M, "2026-12-08T13:00:00Z"), run(B, "2026-12-08T07:00:00Z", 8)];
  assert.deepEqual(tappedHead({ runs, pr: 7, head: M, labelAt: "2026-12-08T08:21:00Z" }), { from: A });
  assert.deepEqual(tappedHead({ runs, pr: 7, head: M, labelAt: "2026-12-08T14:00:00Z" }), { covered: true });
  assert.equal(tappedHead({ runs, pr: 7, head: M, labelAt: "2026-12-08T07:30:00Z" }).error, "no ci.yml run of PR #7 predates the tap at 2026-12-08T07:30:00Z");
  assert.equal(tappedHead({ runs, pr: 7, head: M, labelAt: null }).error, "no config-ok label time");
});

test("chainSince: first-parent walk; a merge whose second parent is not the PR's own is a tip merge", () => {
  const commits = [commit(A, sha("0")), commit(M, A, T), commit(O, M), commit(B, O, A)];
  assert.deepEqual(chainSince({ commits, from: A, head: M }), { chain: [{ sha: M, tipMerge: true }] });
  // B merges the PR's own A back in (not a tip merge); O is a plain own commit.
  assert.deepEqual(chainSince({ commits, from: A, head: B }).chain.map((c) => c.tipMerge), [false, false, true]);
  assert.equal(chainSince({ commits, from: T, head: M }).error, "the tapped head dddddddd is not on cccccccc's first-parent line");
});

test("intentKey: context and line numbers do not count; added or removed lines do", () => {
  const p1 = "@@ -1,3 +1,4 @@\n ctx\n-old\n+new\n+more";
  const p2 = "@@ -9,3 +9,4 @@ fn\n other ctx\n-old\n+more\n+new";
  assert.equal(intentKey(file("tools/ci/pr-board.mjs", p1)), intentKey(file("tools/ci/pr-board.mjs", p2)));
  assert.notEqual(intentKey(file("tools/ci/pr-board.mjs", p1)), intentKey(file("tools/ci/pr-board.mjs", p1 + "\n+extra")));
  assert.equal(intentKey({ filename: "big", changes: 9 }), null);
  assert.notEqual(intentKey(intentKeyFile("added")), intentKey(intentKeyFile("modified")));
});
const intentKeyFile = (status) => file("tools/ci/pr-board.mjs", "+a", { status });

test("ownIntent: config paths only, protected ones named, no patch or a capped list is an error", () => {
  const v = ownIntent([file("tools/ci/pr-board.mjs", "+a"), file("js/core/log.js", "+b"), file("tools/ci/merge-gate.mjs", "+c")]);
  assert.deepEqual([...v.keys.keys()], ["tools/ci/pr-board.mjs", "tools/ci/merge-gate.mjs"]);
  assert.deepEqual(v.protected, ["tools/ci/merge-gate.mjs"]);
  assert.equal(ownIntent([{ filename: "tools/ci/pr-board.mjs", changes: 5 }]).error, "tools/ci/pr-board.mjs shows no patch");
  assert.equal(ownIntent(Array.from({ length: 300 }, (_, i) => file(`js/f${i}.js`, "+x"))).error, "compare lists 300 files (the API stops at 300)");
  assert.equal(ownIntent(undefined).error, "compare lists no files");
});

test("decide: carry on tip merges with the same own change; re-read on a moved path, an own commit or an error", () => {
  const was = ownIntent([file("tools/ci/pr-board.mjs", "@@ -1 +1 @@\n-a\n+b")]);
  const same = ownIntent([file("tools/ci/pr-board.mjs", "@@ -40 +40 @@ new ctx\n-a\n+b")]);
  const moved = ownIntent([file("tools/ci/pr-board.mjs", "@@ -1 +1 @@\n-a\n+c")]);
  const prot = ownIntent([file("tools/ci/pr-board.mjs", "-a\n+b"), file(".claude/hooks/bash-guard.sh", "+x")]);
  const tip = { chain: [{ sha: M, tipMerge: true }] };
  const d = decide({ pr: 7, head: M, from: A, chain: tip, was, now: same });
  assert.equal(lineFor(d), `#7 carry routine ${M.slice(0, 8)}`);
  assert.equal(lineFor(decide({ pr: 7, head: M, from: A, chain: tip, was: prot, now: prot })), `#7 carry protected ${M.slice(0, 8)}`);
  assert.equal(lineFor(decide({ pr: 7, head: M, from: A, chain: tip, was, now: moved })), "#7 re-read tools/ci/pr-board.mjs");
  const own = decide({ pr: 7, head: B, from: A, chain: { chain: [{ sha: B, tipMerge: false }, ...tip.chain] }, was, now: same });
  assert.equal(own.verdict, "re-read");
  assert.equal(lineFor(own), "#7 re-read (own commit(s) since the tap: bbbbbbbb)");
  const err = decide({ pr: 7, head: M, from: A, chain: { error: "no walk" }, was, now: same });
  assert.equal(lineFor(err), "#7 re-read (no walk)");
  assert.equal(lineFor({ ...decide({ pr: 7, head: M, from: A, chain: tip, was: prot, now: ownIntent([file("tools/ci/pr-board.mjs", "+z"), file(".claude/hooks/bash-guard.sh", "+x")]) }) }), "#7 re-read tools/ci/pr-board.mjs protected");
});

test("footer counts each verdict", () => {
  assert.equal(footer([]), "= config-carry none");
  assert.equal(footer([{ verdict: "carry", cls: "routine" }, { verdict: "carry", cls: "protected" }, { verdict: "re-read", cls: "routine" }]),
    "= config-carry 3 due (1 carry routine, 1 carry protected, 1 re-read)");
});

test("candidate: a ready land PR without hold whose newest gate refuses config", () => {
  const pr = (labels, draft = false) => ({ draft, labels: labels.map((name) => ({ name })) });
  const fail = [gate("failure", "= merge-gate refused — open=ok config=FAIL raise=ok"), gate("success", "= ok", "2026-12-08T12:00:00Z")];
  assert.equal(gateVoidsConfig(fail), true);
  assert.equal(gateVoidsConfig([gate("pending", "= merge-gate waiting — config=ok")]), false);
  assert.equal(candidate(pr(["land"]), fail), true);
  assert.equal(candidate(pr(["land", "hold"]), fail), false);
  assert.equal(candidate(pr(["land"], true), fail), false);
  assert.equal(candidate(pr([]), fail), false);
  assert.equal(lastTapAt([tap("2026-12-08T08:00:00Z"), { event: "unlabeled", label: { name: "config-ok" }, created_at: "2026-12-08T09:00:00Z" }, tap("2026-12-08T07:00:00Z")]), "2026-12-08T08:00:00Z");
  assert.equal(lastTapAt([{ event: "labeled", label: { name: "land" }, created_at: "x" }]), null);
});

// A replay of #9343 (2026-12-08): tapped at daadb8ed, one tip merge, the same own config change → carry routine.
function world({ headPatch = "@@ -50 +50 @@ moved\n-a\n+b", events = [tap("2026-12-08T08:00:00Z")], gateDesc = "= merge-gate refused — config=FAIL" } = {}) {
  const pr = { number: 7, draft: false, labels: [{ name: "land" }], head: { sha: M, ref: "codex/x" }, body: "" };
  const seen = [];
  const request = (path) => {
    seen.push(path);
    if (path.startsWith("pulls?")) return { json: [pr] };
    if (path.includes("/statuses")) return { json: [gate("failure", gateDesc)] };
    if (path.startsWith("issues/7/events")) return { json: events };
    if (path.includes("ci.yml/runs")) return { json: { workflow_runs: [run(A, "2026-12-08T07:50:00Z"), run(M, "2026-12-08T13:00:00Z")] } };
    if (path.startsWith("pulls/7/commits")) return { json: [commit(A, sha("0")), commit(M, A, T)] };
    if (path.startsWith("compare/") && path.endsWith(A)) return { json: { files: [file("tools/ci/pr-board.mjs", "@@ -1 +1 @@\n-a\n+b")] } };
    if (path.startsWith("compare/") && path.endsWith(M)) return { json: { files: [file("tools/ci/pr-board.mjs", headPatch)] } };
    return { error: `unexpected ${path}` };
  };
  return { pr, request, seen };
}

test("judge / measure: carry routine after a clean tip merge; re-read when the merge moved the own change", () => {
  const w = world();
  const v = measure({ request: w.request, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(v.ok, true, v.error);
  assert.deepEqual(v.rows.map(lineFor), [`#7 carry routine ${M.slice(0, 8)}`]);
  const moved = world({ headPatch: "@@ -1 +1 @@\n-a\n+b2" });
  assert.deepEqual(measure({ request: moved.request, env: { APEX_PR_SNAPSHOT: "0" } }).rows.map(lineFor), ["#7 re-read tools/ci/pr-board.mjs"]);
});

test("judge: a PR that never carried config-ok, or a gate passing config, is not due", () => {
  const never = world({ events: [] });
  assert.equal(judge(never.pr, never.request), null);
  const ok = world({ gateDesc: "= merge-gate refused — ci=FAIL config=ok" });
  const v = measure({ request: ok.request, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.deepEqual(v.rows, []);
  assert.ok(!ok.seen.some((p) => p.startsWith("issues/7/events")), "no events read for a non-candidate");
});

test("measure: an unreadable statuses page is an API error", () => {
  const w = world();
  const request = (p) => (p.includes("/statuses") ? { error: "HTTP 502" } : w.request(p));
  const v = measure({ request, env: { APEX_PR_SNAPSHOT: "0" } });
  assert.equal(v.ok, false);
  assert.equal(v.error, "PR #7 statuses: HTTP 502");
});
