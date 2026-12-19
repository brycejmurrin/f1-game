// sync-step.mjs (#9552 m2): the sync worker's adopt / hand-back bookkeeping on a fixture PR body and comment list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, adoptPlan, leaseLine, OPEN_PULLS, aboardTrain, aboardLine, readAboard, ABOARD_EXIT, STOPPED_EXIT } from "../../tools/ci/sync-step.mjs";
import { trainCheck, ABOARD_EXIT as SYNC_PR_ABOARD, KNOWN_FLAGS } from "../../tools/ci/sync-pr.mjs";
import { applyOp } from "../../tools/ci/gh-body.mjs";
import { handoffLease } from "../../tools/ci/lib/lease.mjs";
import { ADOPT_RE } from "../../tools/ci/lib/gh-rows.mjs";

const ME = "cloud:session_SyncWorker01";
const HEAD = "abcdef1234567890abcdef1234567890abcdef12";
const BODY = "## Goal\nx\n\n```handoff\nhead: abcdef1\nowner: landing cloud:session_Owner0001 until 2026-12-08T20:00:00Z\nnext: land\n```\n";
const NOW = Date.parse("2026-12-08T23:00:00Z");
const adopt = (who, at) => ({ body: `adopts PR #9336 — ${who} head abcdef1\n\n---\nfooter`, created_at: at });

/** A fixture PR: GET pulls/<n> and its comments, POST a comment (appended, so a re-run sees it), the body via gh-body's applyOp. */
function fixture({ comments = [], verdict = "conflict" } = {}) {
  const st = { comments: [...comments], body: BODY, posts: 0, out: [] };
  const request = (p, o = {}) => {
    if (p === OPEN_PULLS) return { json: [{ number: 9336, state: "open", head: { ref: "claude/x" }, body: "" }] };
    if (p === "pulls/9336") return { json: { head: { sha: HEAD, ref: "claude/x" }, body: st.body } };
    if (p.startsWith("issues/9336/comments") && o.method === "POST") { st.posts++; st.comments.push({ body: o.body.body, created_at: "2026-12-08T23:00:00Z" }); return { json: {} }; }
    if (p.startsWith("issues/9336/comments")) return { json: /page=1\b/.test(p) ? st.comments : [] };
    return { error: `unexpected ${p}` };
  };
  const setOwner = (_n, line) => { const r = applyOp(st.body, "set", line); if (r.error) return 1; st.body = r.body; return 0; };
  const run = (argv) => main(argv, { request, setOwner, log: (l) => st.out.push(l), env: {}, now: () => NOW,
    check: () => ({ head: HEAD, branch: "claude/x", verdict }) });
  return { st, run };
}

test("adopt: posts the ADOPT_RE-shaped line once, writes the lease, and is idempotent on a re-run", () => {
  const { st, run } = fixture({ comments: [adopt("cloud:session_Owner0001", "2026-12-08T18:00:00Z")] });
  assert.equal(run(["--pr", "9336", "--adopt", "--owner", ME]), 0, st.out.join("\n"));
  assert.equal(st.posts, 1);
  const m = ADOPT_RE.exec(st.comments.at(-1).body);
  assert.deepEqual([m[1], m[2]], ["9336", ME]);
  assert.deepEqual(handoffLease(st.body), { owner: ME, until: "2026-12-09T03:00:00Z" });
  assert.equal(st.out.at(-1), "= sync-step adopted #9336 — needs-sync conflict on abcdef1: run node tools/ci/sync-pr.mjs claude/x (background)");
  assert.equal(run(["--pr", "9336", "--adopt", "--owner", ME]), 0);
  assert.equal(st.posts, 1, "a re-run does not post a second adoption");
});

test("adopt: a newer adoption by another session → HANDBACK #<n> adopted, nothing written", () => {
  const { st, run } = fixture({ comments: [adopt(ME, "2026-12-08T21:00:00Z"), adopt("cloud:session_Other0002", "2026-12-08T22:00:00Z")] });
  assert.equal(run(["--pr", "9336", "--adopt", "--owner", ME]), 4);
  assert.equal(st.out.at(-1).split("   ")[0], "HANDBACK #9336 adopted");
  assert.equal(st.posts, 0);
  assert.equal(st.body, BODY);
});

test("adopt: needs-sync `no` (or tip-red) → owner: landing restored and UNOWNED printed, exit 1", () => {
  for (const verdict of ["no", "tip-red"]) {
    const { st, run } = fixture({ verdict });
    assert.equal(run(["--pr", "9336", "--adopt", "--owner", ME]), 1, verdict);
    assert.deepEqual(handoffLease(st.body), { owner: `landing ${ME}`, until: "2026-12-09T03:00:00Z" }, verdict);
    assert.equal(st.out.at(-1).split("   ")[0], "UNOWNED #9336 abcdef1", verdict);
  }
});

test("handback: restores owner: landing and prints the UNOWNED line; usage and owner refusals", () => {
  const { st, run } = fixture();
  assert.equal(run(["--pr", "9336", "--handback", "--owner", ME]), 0);
  assert.equal(handoffLease(st.body).owner, `landing ${ME}`);
  assert.equal(st.out.at(-1), "UNOWNED #9336 abcdef1");
  assert.equal(run(["--pr", "9336", "--owner", ME]), 2, "one of --adopt / --handback");
  assert.equal(run(["--pr", "x", "--adopt", "--owner", ME]), 2);
  assert.equal(run(["--pr", "9336", "--adopt"]), 2, "no owner off a cloud session");
  assert.equal(run(["--help"]), 0);
  assert.equal(st.out.at(-1).slice(0, 6), "usage:");
});

// Retro I3 (#13548): --all runs adopt → sync-pr --push → head check → hand-back in order on a mocked client and
// stops at the first step that fails, the lease held.
const NEW_HEAD = "1234567aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
function allRun({ verdict = "conflict", syncRc = 0, pushed = true, comments = [], pulls = null } = {}) {
  const st = { body: BODY, steps: [], out: [], heads: 0 };
  const request = (p, o = {}) => {
    if (p === OPEN_PULLS) return { json: pulls || [{ number: 9336, state: "open", head: { ref: "claude/x" }, body: "" }] };
    if (p === "pulls/9336") { st.heads++; return { json: { head: { sha: st.heads > 1 && pushed ? NEW_HEAD : HEAD, ref: "claude/x" }, body: st.body } }; }
    if (p.startsWith("issues/9336/comments") && o.method === "POST") { st.steps.push("adopt"); return { json: {} }; }
    if (p.startsWith("issues/9336/comments")) return { json: /page=1\b/.test(p) ? comments : [] };
    return { error: `unexpected ${p}` };
  };
  const setOwner = (_n, line) => { st.steps.push(/owner: landing/.test(line) ? "handback" : "lease"); st.body = applyOp(st.body, "set", line).body; return 0; };
  const sync = (branch) => { st.steps.push(`sync ${branch}`); return syncRc; };
  const code = main(["--pr", "9336", "--all", "--owner", ME], { request, setOwner, sync, log: (l) => st.out.push(l), env: {}, now: () => NOW,
    check: () => { st.steps.push("check"); return { head: HEAD, branch: "claude/x", verdict }; } });
  return { code, ...st };
}

test("--all: adopt, sync, head check and hand-back run in that order; UNOWNED names the pushed head", () => {
  const r = allRun();
  assert.equal(r.code, 0, r.out.join("\n"));
  assert.deepEqual(r.steps, ["adopt", "lease", "check", "sync claude/x", "handback"]);
  assert.equal(r.heads, 2, "the head is re-read once after the sync");
  assert.equal(r.out.at(-1), "UNOWNED #9336 1234567");
  assert.deepEqual(handoffLease(r.body), { owner: `landing ${ME}`, until: "2026-12-09T03:00:00Z" });
});

test("--all stops at the first failure: adopt refusals, a failed sync-pr, an unmoved head", () => {
  const stops = [
    ["no sync due", allRun({ verdict: "no" }), 1, ["adopt", "lease", "check", "handback"], "UNOWNED #9336 abcdef1"],
    ["newer adoption", allRun({ comments: [adopt(ME, "2026-12-08T21:00:00Z"), adopt("cloud:session_Other0002", "2026-12-08T22:00:00Z")] }), 4, [], "HANDBACK #9336 adopted"],
    ["aboard", allRun({ pulls: [{ number: 9336, state: "open", head: { ref: "claude/x" }, body: "" }, { ...TRAIN, body: manifest([{ pr: 9336, head: HEAD, ref: "claude/x" }]) }] }), ABOARD_EXIT, [], "ABOARD #9336 train #13458: wait for it to merge or close"],
    ["sync-pr failed", allRun({ syncRc: 4 }), STOPPED_EXIT, ["adopt", "lease", "check", "sync claude/x"], "STOPPED #9336 at sync: sync-pr exit 4; lease held"],
    ["head unmoved", allRun({ pushed: false }), STOPPED_EXIT, ["adopt", "lease", "check", "sync claude/x"], "STOPPED #9336 at the head check: the head is still abcdef1, so the push did not land; lease held"],
  ];
  for (const [why, r, code, steps, line] of stops) {
    assert.equal(r.code, code, `${why}: ${r.out.join("\n")}`);
    assert.deepEqual(r.steps, steps, why);
    assert.equal(r.out.at(-1).split(" — ")[0].split("   ")[0], line, why);
  }
  assert.equal(STOPPED_EXIT, 6);
  for (const r of [allRun({ syncRc: 1 }), allRun({ pushed: false })]) assert.equal(handoffLease(r.body).owner, ME, "a stop keeps the lease held");
});

test("--all is exclusive with --adopt and --handback", () => {
  const { st, run } = fixture();
  for (const extra of [["--adopt"], ["--handback"]]) assert.equal(run(["--pr", "9336", "--all", ...extra, "--owner", ME]), 2, extra[0]);
  assert.equal(st.out.at(-1).slice(0, 6), "usage:");
});

test("adoptPlan and leaseLine are pure", () => {
  assert.equal(adoptPlan([], 9336, ME), "post");
  assert.equal(adoptPlan([adopt(ME.replace("cloud:", "claude-code:"), "2026-12-08T21:00:00Z")], 9336, ME), "skip", "any Claude host spelling of the same session");
  assert.equal(adoptPlan([adopt(ME, "2026-12-08T21:00:00Z"), { body: "releases PR #9336", created_at: "2026-12-08T21:30:00Z" }], 9336, ME), "post");
  assert.equal(leaseLine(ME, NOW, true), `owner: landing ${ME} until 2026-12-09T03:00:00Z`);
});

// #13464: sync-step --adopt and sync-pr refuse a car of an open train/ PR (ABOARD), read from ONE open-pulls call and
// the train manifest through merge-train's pure trainManifest; --override-train (orchestrator only) skips the check.
const sha = (c) => c.repeat(40);
const manifest = (cars) => `## Train\n<!-- merge-train ${JSON.stringify({ base: sha("a"), cars })} -->\n`;
const TRAIN = { number: 13458, state: "open", head: { ref: "train/20261218T0300-13369-13388", sha: sha("t") },
  body: manifest([{ pr: 13369, head: sha("b"), ref: "cursor/tip-a" }, { pr: 13388, head: sha("c"), ref: "claude/car-b" }]) };
const CAR = { number: 13388, state: "open", head: { ref: "claude/car-b", sha: sha("c") }, body: "" };
const OTHER = { number: 13400, state: "open", head: { ref: "claude/not-a-car", sha: sha("d") }, body: "" };

test("aboardTrain: a car is found by number or by branch; a non-car and a list with no train pass", () => {
  const pulls = [OTHER, CAR, TRAIN];
  assert.deepEqual(aboardTrain(pulls, { pr: 13388 }), { pr: 13388, train: 13458 });
  assert.deepEqual(aboardTrain(pulls, { branch: "claude/car-b" }), { pr: 13388, train: 13458 });
  assert.deepEqual(aboardTrain(pulls, { branch: "cursor/tip-a" }), { pr: 13369, train: 13458 }, "the manifest ref alone names a car");
  assert.equal(aboardTrain(pulls, { pr: 13400, branch: "claude/not-a-car" }), null);
  assert.equal(aboardTrain([OTHER, CAR], { pr: 13388, branch: "claude/car-b" }), null, "no open train");
  assert.equal(aboardTrain([CAR, { ...TRAIN, body: "no manifest" }], { pr: 13388 }), null, "a train with no manifest carries nothing");
  assert.equal(aboardLine({ pr: 13388, train: 13458 }), "ABOARD #13388 train #13458: wait for it to merge or close");
});

test("readAboard: exactly one open-pulls GET; an unreadable list is an error, not a pass", () => {
  const calls = [];
  const r = readAboard((p) => { calls.push(p); return { json: [CAR, TRAIN] }; }, { branch: "claude/car-b" });
  assert.deepEqual(r, { aboard: { pr: 13388, train: 13458 } });
  assert.deepEqual(calls, [OPEN_PULLS]);
  assert.equal(readAboard(() => ({ error: "HTTP 502" }), { pr: 1 }).error, "open pulls unreadable: HTTP 502");
});

test("sync-pr trainCheck: a car refuses with its own exit, a non-car and no train pass, --override-train skips the read", () => {
  const out = [], list = (rows) => () => ({ json: rows });
  const hit = trainCheck("claude/car-b", { request: list([OTHER, CAR, TRAIN]), report: (l) => out.push(l) });
  assert.equal(hit.code, SYNC_PR_ABOARD);
  assert.equal(SYNC_PR_ABOARD, 7);
  assert.equal(hit.line, "REFUSED: ABOARD #13388 train #13458: wait for it to merge or close (exit 7; orchestrator only: --override-train)");
  assert.equal(trainCheck("claude/not-a-car", { request: list([OTHER, CAR, TRAIN]) }), null);
  assert.equal(trainCheck("claude/car-b", { request: list([OTHER, CAR]) }), null);
  assert.equal(trainCheck("claude/car-b", { request: () => ({ error: "x" }) }).code, 3);
  let read = 0;
  assert.equal(trainCheck("claude/car-b", { override: true, request: () => { read++; return { json: [CAR, TRAIN] }; }, report: (l) => out.push(l) }), null);
  assert.equal(read, 0);
  assert.equal(out.at(-1), "WARNING: --override-train: the open-train check is skipped (orchestrator only)");
  assert.equal(KNOWN_FLAGS.filter((f) => f === "--override-train").length, 1);
});

/** sync-step --adopt on PR 13388 over a given open-pulls list; counts every write. */
function adoptAboard(rows, extra = []) {
  const st = { writes: 0, out: [] };
  const request = (p, o = {}) => {
    if (o.method) { st.writes++; return { json: {} }; }
    if (p === OPEN_PULLS) return rows ? { json: rows } : { error: "HTTP 500" };
    if (p === "pulls/13388") return { json: CAR };
    if (p.startsWith("issues/13388/comments")) return { json: [] };
    return { error: `unexpected ${p}` };
  };
  const code = main(["--pr", "13388", "--adopt", "--owner", "cloud:session_SyncWorker01", ...extra], { request, log: (l) => st.out.push(l),
    env: {}, now: () => 0, setOwner: () => { st.writes++; return 0; }, check: () => ({ head: sha("c"), branch: "claude/car-b", verdict: "conflict" }) });
  return { code, ...st };
}

test("sync-step --adopt: a car prints ABOARD, exits 5 and writes nothing; no train or --override-train adopts", () => {
  const car = adoptAboard([CAR, TRAIN]);
  assert.equal(car.code, ABOARD_EXIT);
  assert.equal(ABOARD_EXIT, 5);
  assert.equal(car.writes, 0);
  assert.equal(car.out.at(-1).split("   ")[0], "ABOARD #13388 train #13458: wait for it to merge or close");
  const free = adoptAboard([CAR]);
  assert.equal(free.code, 0, free.out.join("\n"));
  const over = adoptAboard([CAR, TRAIN], ["--override-train"]);
  assert.equal(over.code, 0, over.out.join("\n"));
  const blind = adoptAboard(null);
  assert.equal(blind.code, 3);
  assert.equal(blind.writes, 0);
});
