// config-carry — #9444 row 1: a `land` PR whose sync voided config-ok is named with `carry` (deploy-tip merges only,
// own config change unmoved) or `re-read`. Pure core plus measure() over an injected request; no network.
import test from "node:test";
import assert from "node:assert/strict";
import { tappedHead, chainSince, intentKey, ownIntent, ownDelta, OWN_COMMIT_CAP, decide, lineFor, footer, gateVoidsConfig, lastTapAt, candidate, judge, measure, stateOf, stateLine, stateNext } from "../../tools/ci/config-carry.mjs";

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

test("ownDelta: the union of the own commits' paths; an unreadable or capped commit is an error", () => {
  const row = (s, ...names) => ({ json: { sha: s, files: names.map((n) => ({ filename: n })) } });
  assert.deepEqual(ownDelta([row(B, "tests/unit/land-stall.test.mjs"), row(O, "js/core/log.js", "tests/unit/land-stall.test.mjs")]), { paths: ["js/core/log.js", "tests/unit/land-stall.test.mjs"] });
  assert.deepEqual(ownDelta([{ json: { sha: B, files: [{ filename: "js/core/lazy-bundles.js", previous_filename: "tools/ci/pr-line.mjs" }] } }]).paths, ["js/core/lazy-bundles.js", "tools/ci/pr-line.mjs"]);
  assert.equal(ownDelta([{ error: "HTTP 404" }]).error, "HTTP 404");
  assert.equal(ownDelta([{ json: { sha: B } }]).error, "commit bbbbbbbb lists no files");
  assert.equal(ownDelta([{ json: { sha: B, files: Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}` })) } }]).error, "commit bbbbbbbb lists 300 files (the API stops at 300)");
});

test("decide (#12051 fix 2): own commits touching plain paths only carry; a config path in the delta re-reads", () => {
  const was = ownIntent([file("tools/ci/pr-board.mjs", "-a\n+b")]);
  const chain = { chain: [{ sha: B, tipMerge: false }, { sha: M, tipMerge: true }] };
  const plain = decide({ pr: 7, head: B, from: A, chain, was, now: was, delta: { paths: ["tests/unit/land-stall.test.mjs", "js/core/log.js"] } });
  assert.equal(lineFor(plain), `#7 carry routine ${B.slice(0, 8)}`);
  assert.equal(plain.why, "1 own commit(s) since aaaaaaaa touch plain paths only (2); own config change unchanged (1 path(s))");
  const cfg = decide({ pr: 7, head: B, from: A, chain, was, now: was, delta: { paths: ["tests/unit/land-stall.test.mjs", "tools/ci/pr-line.mjs"] } });
  assert.equal(lineFor(cfg), "#7 re-read tools/ci/pr-line.mjs");
  const bad = decide({ pr: 7, head: B, from: A, chain, was, now: was, delta: { error: "HTTP 502" } });
  assert.equal(lineFor(bad), "#7 re-read (own commit(s) since the tap: bbbbbbbb (HTTP 502))");
  // A plain delta never overrides a moved own config change.
  const moved = ownIntent([file("tools/ci/pr-board.mjs", "-a\n+c")]);
  assert.equal(decide({ pr: 7, head: B, from: A, chain, was, now: moved, delta: { paths: ["js/core/log.js"] } }).verdict, "re-read");
});

// A replay of #9343 (2026-12-08): tapped at daadb8ed, one tip merge, the same own config change → carry routine.
function world({ headPatch = "@@ -50 +50 @@ moved\n-a\n+b", events = [tap("2026-12-08T08:00:00Z")], gateDesc = "= merge-gate refused — config=FAIL", ownPush = null } = {}) {
  const pr = { number: 7, draft: false, labels: [{ name: "land" }], head: { sha: M, ref: "codex/x" }, body: "" };
  const seen = [];
  const request = (path) => {
    seen.push(path);
    if (path.startsWith("pulls?")) return { json: [pr] };
    if (path.includes("/statuses")) return { json: [gate("failure", gateDesc)] };
    if (path.startsWith("issues/7/events")) return { json: events };
    if (path.includes("ci.yml/runs")) return { json: { workflow_runs: [run(A, "2026-12-08T07:50:00Z"), run(M, "2026-12-08T13:00:00Z")] } };
    if (path.startsWith("pulls/7/commits")) return { json: ownPush ? [commit(A, sha("0")), commit(M, A, T), commit(O, M)] : [commit(A, sha("0")), commit(M, A, T)] };
    if (ownPush && path === `commits/${O}`) return { json: { sha: O, files: ownPush.map((filename) => ({ filename })) } };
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

test("judge / measure (#12043 replay): a push of plain test files after the tap carries; a config file re-reads", () => {
  const at = (files) => {
    const w = world({ ownPush: files });
    w.pr.head.sha = O;
    const request = (p) => (p.includes("ci.yml/runs") ? { json: { workflow_runs: [run(A, "2026-12-08T07:50:00Z"), run(O, "2026-12-08T13:00:00Z")] } }
      : p.startsWith("compare/") && p.endsWith(O) ? w.request(p.replace(O, M)) : w.request(p));
    return { v: measure({ request, env: { APEX_PR_SNAPSHOT: "0" } }), seen: w.seen };
  };
  const plain = at(["tests/unit/land-stall.test.mjs", "tests/unit/config-carry.test.mjs", "tests/data/flaky-quarantine.json"]);
  assert.deepEqual(plain.v.rows.map(lineFor), [`#7 carry routine ${O.slice(0, 8)}`]);
  assert.deepEqual(plain.seen.filter((p) => p.startsWith("commits/") && !p.includes("/statuses")), [`commits/${O}`], "only own commits are read, not tip merges");
  assert.deepEqual(at(["tests/unit/land-stall.test.mjs", "tools/ci/pr-line.mjs"]).v.rows.map(lineFor), ["#7 re-read tools/ci/pr-line.mjs"]);
  assert.equal(OWN_COMMIT_CAP, 10);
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

// #13552 K6: one line for a PR's config push state.
test("stateOf (--state): a synced PR with unchanged own config lines → carried; changed lines → needs-tap", () => {
  const w = world();
  w.pr.labels.push({ name: "config-ok" });
  const same = stateOf(w.pr, w.request);
  // bash-guard refuses any agent removing config-ok: a voided label still on the PR is Bryce's re-tap, never a DELETE.
  assert.equal(stateLine(same), "config: own-lines-changed=no · config-ok=carried · next: ask Bryce to re-tap config-ok (it is still on the PR; an agent may not remove it)");
  assert.ok(!stateLine(same).includes("DELETE"));
  assert.equal(stateNext({ pr: 7, ok: "carried", labeled: false, voided: true }),
    "orchestrator re-adds: gh api -X POST repos/brycejmurrin/f1-game/issues/7/labels -f \"labels[]=config-ok\"");
  const moved = world({ headPatch: "@@ -1 +1 @@\n-a\n+b2" });
  assert.equal(stateLine(stateOf(moved.pr, moved.request)), "config: own-lines-changed=yes · config-ok=needs-tap · next: "
    + "read gh api repos/brycejmurrin/f1-game/pulls/7/files (tools/ci/pr-board.mjs), then orchestrator taps config-ok");
});

test("stateOf (--state): never tapped → needs-tap; no config path → not-needed; a passing gate on a carried tap → none", () => {
  const never = world({ events: [] });
  assert.equal(stateOf(never.pr, never.request).ok, "needs-tap");
  const plain = world();
  const request = (p) => (p.startsWith("compare/") ? { json: { files: [file("js/core/log.js", "+x")] } } : plain.request(p));
  assert.equal(stateLine(stateOf(plain.pr, request)), "config: own-lines-changed=no · config-ok=not-needed · next: none");
  assert.equal(stateNext({ pr: 7, ok: "carried", labeled: true, voided: false }), "none");
  assert.equal(stateNext({ pr: 7, ok: "carried", cls: "protected", labeled: true, voided: true }), "Bryce re-taps config-ok (protected)");
  const bad = world();
  assert.equal(stateOf(bad.pr, (p) => (p.includes("/statuses") ? { error: "HTTP 502" } : bad.request(p))).error, "statuses: HTTP 502");
});
