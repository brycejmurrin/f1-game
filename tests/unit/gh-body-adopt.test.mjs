// @doc gh-body --adopt (#9591 m3): a lapsed, released or Codex-held lease is adopted with one checked PATCH and one adopt comment; a live lease refuses and writes nothing. Fixture API only.
import test from "node:test";
import assert from "node:assert/strict";
import { main, adoptCheck, dedupeCursor, sameBody, storedBody, closedRedAtHead, redLandingReason, trainLeftOut, trainProbeRed } from "../../tools/ci/gh-body.mjs";
import { ADOPT_RE } from "../../tools/ci/lib/gh-rows.mjs";
import { handoffLease, leaseWord, ownerEvents, FOREIGN_GREEN_REASON } from "../../tools/ci/lib/lease.mjs";
import { leaseRefusal, adoptReceiptRefusal } from "../../tools/ci/ship-pr.mjs";
import { FOOTER } from "../../tools/ci/lib/write-guard.mjs";

const NOW = Date.parse("2026-12-09T02:00:00Z");
const ME = "cloud:session_me";
const body = (owner) => ["## Plan", "- [ ] **now:** x", "- [ ] land: y", "## Hand-off", "```handoff", "head: abc1234", `owner: ${owner}`, "next: push", "```"].join("\n");

function fixture(owner, { labels = [], comments = [], state = "open", conflict = false, postError = false, persist = false, rollbackFails = false, pr = {}, checkRuns = [], statuses = [], headAt = null, board = [], boardEvents = { events: [] } } = {}) {
  let saved = body(owner);
  const writes = [], out = [], boardReads = [];
  let head = "feedc0de1122";
  return {
    writes, out, comments, boardReads,
    changeHead: (sha) => { head = sha; },
    setBody: (b) => { saved = b; },
    deps: {
      get: (kind, n) => {
        if (kind === "issues") { boardReads.push(`labels ${n}`); return Array.isArray(board) ? { json: { labels: board.map((name) => ({ name })) } } : board; }
        return { json: { number: Number(n), state, body: saved, labels: labels.map((name) => ({ name })), head: { sha: head }, ...pr } };
      },
      events: (n) => { boardReads.push(`events ${n}`); return boardEvents; },
      checks: () => ({ json: checkRuns }), statuses: () => ({ json: statuses }),
      commit: () => ({ json: headAt ? { commit: { committer: { date: headAt } } } : null }),
      patch: (kind, n, b, allowShrink, expected) => {
        writes.push(["PATCH", `${kind}/${n}`, b, expected]);
        if (conflict || (rollbackFails && writes.filter((w) => w[0] === "PATCH").length > 1)) return { error: "body changed", bodyConflict: true };
        saved = b; return { json: {} };
      },
      comments: () => ({ json: comments }),
      post: (n, b) => {
        writes.push(["POST", `issues/${n}/comments`, b]);
        if (!postError || persist) comments.push({ body: b, created_at: "2026-12-09T02:01:00Z" });
        return postError ? { error: "response lost" } : { json: {} };
      },
      log: (l) => out.push(l), now: () => NOW, self: () => ME, pause: () => {},
    },
  };
}

test("adoptCheck: lapsed, released and ownerless adopt; live, parked, landing and open refuse; a Codex owner adopts while live", () => {
  const chk = (owner, labels = [], comments = []) => adoptCheck({ body: body(owner), labels, comments, number: 7, self: ME }, NOW);
  assert.deepEqual([chk("cloud:session_old until 2026-12-09T01:00Z").ok, chk("cloud:session_old until 2026-12-09T01:00Z").state], [true, "lapsed"]);
  assert.equal(chk("released cloud:session_old").state, "released");
  assert.equal(chk("none").ok, true);
  assert.equal(chk("codex:th_1 until 2026-12-09T03:00Z").ok, true, "a Codex lease may be taken over live (vendors.md §Codex)");
  assert.equal(chk("cloud:session_me until 2026-12-09T03:00Z").mine, true);
  assert.equal(chk("cloud:session_old until 2026-12-09T03:00Z").error,
    "refused: PR #7 lease is live (owner: cloud:session_old until 2026-12-09T03:00Z); the lease runs until 2026-12-09T03:00Z. Nothing written.");
  assert.equal(chk("cloud:session_old until 2026-12-09T01:00Z", ["needs-decision"]).state, "parked");
  assert.equal(chk("cloud:session_old until 2026-12-09T03:00Z", ["land"]).state, "landing");
  assert.equal(chk("cloud:session_old").state, "open");
  assert.equal(chk("codex:th_1 until 2026-12-09T01:00Z", ["needs-decision"]).ok, undefined, "a parked Codex PR still refuses");
  const rel = [{ body: "releases PR #7", created_at: "2026-12-09T01:30:00Z" }];
  assert.equal(chk("cloud:session_old until 2026-12-09T03:00Z", [], rel).state, "released", "a release comment hands it back");
});

test("--adopt on a lapsed lease: one PATCH checked against the read body, then one adopt comment ADOPT_RE reads", () => {
  const f = fixture("cloud:session_old until 2026-12-09T01:00Z", { labels: ["needs-owner"] });
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map((w) => w[0] + " " + w[1]), ["PATCH pulls/7", "POST issues/7/comments"]);
  assert.equal(f.writes[0][3], body("cloud:session_old until 2026-12-09T01:00Z"), "the PATCH carries the body it read");
  assert.ok(f.writes[0][2].startsWith(body("cloud:session_me until 2026-12-09T06:00Z")));
  const c = f.writes[1][2];
  const marker = /<!-- adoption: feedc0de1122 [a-f0-9]{64} ([a-f0-9-]{36}) -->/.exec(f.writes[0][2]);
  assert.ok(marker);
  assert.equal(c, `adopts PR #7 — cloud:session_me head feedc0d (receipt ${marker[1]})${FOOTER}`);
  assert.deepEqual(ADOPT_RE.exec(c).slice(1), ["7", "cloud:session_me"]);
  assert.equal(f.out.at(-1), "gh-body: next: gh api -X DELETE repos/brycejmurrin/f1-game/issues/7/labels/needs-owner");
  const g = fixture("codex:th_1 until 2026-12-09T03:00Z");
  assert.equal(main(["--adopt", "--pr", "7", "--owner", "cloud:cse_other", "--lease", "2h"], g.deps), 0);
  assert.ok(g.writes[0][2].startsWith(body("cloud:session_other until 2026-12-09T04:00Z")), "--owner and --lease are honoured");
});

test("--adopt refuses a live lease, a closed PR, misuse and a moved body with nothing (or no comment) written", () => {
  for (const [owner, opts, argv, rc] of [
    ["cloud:session_old until 2026-12-09T03:00Z", {}, ["--adopt", "--pr", "7"], 1],
    ["none", { state: "closed" }, ["--adopt", "--pr", "7"], 1],
    ["none", {}, ["--adopt", "--issue", "7"], 1],
    ["none", {}, ["--adopt", "--pr", "7", "--tick", "x"], 1],
    ["none", {}, ["--adopt", "--pr", "7", "--dry-run"], 1],
    ["none", {}, ["--adopt", "--pr", "7", "--lease", "9h"], 1],
  ]) {
    const f = fixture(owner, opts);
    assert.equal(main(argv, f.deps), rc, argv.join(" "));
    assert.deepEqual(f.writes, [], `${argv.join(" ")}: nothing written`);
  }
  const live = fixture("cloud:session_old until 2026-12-09T03:00Z");
  main(["--adopt", "--pr", "7"], live.deps);
  assert.deepEqual(live.out, ["gh-body: next: if get_session reads session_old archived, its lease is void: node tools/ci/gh-body.mjs --adopt --pr 7 --lease 4h --owner-archived session_old", "gh-body refused: PR #7 lease is live (owner: cloud:session_old until 2026-12-09T03:00Z); the lease runs until 2026-12-09T03:00Z. Nothing written."]);
  const moved = fixture("none", { conflict: true });
  assert.equal(main(["--adopt", "--pr", "7"], moved.deps), 3);
  assert.deepEqual(moved.writes.map((w) => w[0]), ["PATCH"], "a refused PATCH posts no adopt comment");
  const mine = fixture("cloud:session_me until 2026-12-09T03:00Z");
  assert.equal(main(["--adopt", "--pr", "7"], mine.deps), 0);
  assert.deepEqual([mine.writes, mine.out], [[], ["gh-body: PR #7 is already yours (live); renew with --pr 7 --lease 4h --head"]]);
});


test("#12853: a refused adopt comment rolls the owner line back; a re-run adopts afresh", () => {
  const release = { body: "releases PR #7", created_at: "2026-12-09T01:30:00Z" };
  const read = body("released cloud:session_old");
  const f = fixture("released cloud:session_old", { comments: [release], postError: true });
  const argv = ["--adopt", "--pr", "7"];
  assert.equal(main(argv, f.deps), 3);
  assert.deepEqual(f.writes.map(([method]) => method), ["PATCH", "POST", "POST", "POST", "PATCH"], "#13401 C4: the receipt is tried 3 times first");
  assert.deepEqual([f.writes[4][2], f.writes[4][3]], [read, f.writes[0][2]], "the rollback restores the read body, checked against the written one");
  const saved = f.deps.get("pulls", 7).json.body;
  assert.equal(saved, read, "the body's owner line is unchanged");
  assert.equal(handoffLease(saved).owner, "released cloud:session_old");
  assert.equal(f.out.at(-1), "gh-body: #7 adopt comment refused or unverified after 3 tries (response lost). Lease rolled back: the owner line is unchanged; re-run --adopt on #7.");
  const originalPost = f.deps.post;
  f.deps.post = (n, b) => {
    originalPost(n, b);
    return { json: {} };
  };
  assert.equal(main(argv, f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map(([method]) => method), ["PATCH", "POST", "POST", "POST", "PATCH", "PATCH", "POST"]);
  assert.equal(handoffLease(f.deps.get("pulls", 7).json.body).owner, "cloud:session_me", "the re-run writes a fresh lease");
});

test("#12853: a lease the rollback cannot undo stays a pending adoption whose retry posts only the comment", () => {
  const release = { body: "releases PR #7", created_at: "2026-12-09T01:30:00Z" };
  const f = fixture("released cloud:session_old", { comments: [release], postError: true, rollbackFails: true });
  const argv = ["--adopt", "--pr", "7"];
  assert.equal(main(argv, f.deps), 3);
  assert.equal(f.out.at(-1), "gh-body: #7 adopt comment refused or unverified after 3 tries (response lost). Rolling the lease back failed (body changed): re-read #7; its owner line may still name cloud:session_me.");
  const originalPost = f.deps.post;
  f.deps.post = (n, b) => (originalPost(n, b), { json: {} });
  assert.equal(main(argv, f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map(([method]) => method), ["PATCH", "POST", "POST", "POST", "PATCH", "POST"]);
  assert.equal(f.writes[1][2], f.writes[5][2], "retries the same receipt");
});

test("a lost POST response confirms the persisted receipt without a duplicate", () => {
  const f = fixture("none", { postError: true, persist: true });
  const argv = ["--adopt", "--pr", "7"];
  assert.equal(main(argv, f.deps), 0, f.out.join("\n"));
  assert.equal(main(argv, f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map(([method]) => method), ["PATCH", "POST"]);
});

test("a pending receipt refuses a replacement head or competing adoption without another write", () => {
  for (const change of [
    (f) => f.changeHead("123456789abc"),
    (f) => f.comments.push({ body: "adopts PR #7 — cloud:session_other", created_at: "2026-12-09T02:02:00Z" }),
  ]) {
    const f = fixture("none", { postError: true, rollbackFails: true });
    const argv = ["--adopt", "--pr", "7"];
    assert.equal(main(argv, f.deps), 3);
    change(f);
    assert.equal(main(argv, f.deps), 3);
    assert.deepEqual(f.writes.map(([method]) => method), ["PATCH", "POST", "POST", "POST", "PATCH"]);
  }
  const f = fixture("cloud:session_me until 2026-12-09T03:00Z",
    { comments: [{ body: "releases PR #7", created_at: "2026-12-09T01:30:00Z" }] });
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 3);
  assert.deepEqual(f.writes, []);
});

test("redLandingReason: a conflict, a failed check or a refused newest gate is red; cancelled, success and an older refusal are green", () => {
  assert.equal(redLandingReason({ pr: { mergeable_state: "dirty" } }), "conflict (mergeable_state dirty)");
  assert.equal(redLandingReason({ checkRuns: [{ name: "fast", conclusion: "success" }, { name: "unit", conclusion: "failure" }] }), "failed check unit (failure)");
  assert.equal(redLandingReason({ checkRuns: [{ name: "e2e", conclusion: "timed_out" }] }), "failed check e2e (timed_out)");
  const gate = (state, at, description) => ({ context: "gate", state, created_at: at, description });
  assert.equal(redLandingReason({ statuses: [gate("failure", "2026-12-09T01:00:00Z", "refused: ci")] }), "refused gate (failure: refused: ci)");
  assert.equal(redLandingReason({ pr: { mergeable_state: "clean" }, checkRuns: [{ name: "x", conclusion: "cancelled" }, { name: "y", conclusion: "success" }],
    statuses: [gate("failure", "2026-12-09T01:00:00Z"), gate("success", "2026-12-09T01:30:00Z"), { context: "other", state: "error" }] }), null);
});

test("--adopt re-owns a landing lease before its until-time on a red car and records why; a green car refuses with nothing written", () => {
  const landing = "landing cloud:session_old until 2026-12-09T03:00Z";
  const gate = { context: "gate", state: "failure", created_at: "2026-12-09T01:00:00Z", description: "refused: ci" };
  for (const [opts, why] of [
    [{ checkRuns: [{ name: "unit", conclusion: "failure" }] }, "failed check unit (failure)"],
    [{ statuses: [gate] }, "refused gate (failure: refused: ci)"],
    [{ pr: { mergeable_state: "dirty" } }, "conflict (mergeable_state dirty)"],
    [{ labels: ["land"], checkRuns: [{ name: "unit", conclusion: "failure" }] }, "failed check unit (failure)"],
  ]) {
    const owner = opts.labels ? "cloud:session_old until 2026-12-09T03:00Z" : landing;
    const f = fixture(owner, opts);
    assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
    assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"]);
    assert.ok(f.writes[0][2].includes(`red:${encodeURIComponent(why)} -->`), "the marker keeps the reason for a retried receipt");
    const [first, reason] = f.writes[1][2].split("\n");
    const receipt = /<!-- adoption: feedc0de1122 [a-f0-9]{64} ([a-f0-9-]{36}) red:/.exec(f.writes[0][2])?.[1];
    assert.equal(first, `adopts PR #7 — cloud:session_me head feedc0d (receipt ${receipt})`);
    assert.equal(reason, `reason: re-owned a landing lease on a red car (steward §After land): ${why}`);
    assert.deepEqual(ADOPT_RE.exec(f.writes[1][2]).slice(1), ["7", "cloud:session_me"]);
  }
  for (const owner of [landing, "cloud:session_old until 2026-12-09T03:00Z"]) {
    const f = fixture(owner, { labels: owner === landing ? [] : ["land"], pr: { mergeable_state: "clean" },
      checkRuns: [{ name: "unit", conclusion: "success" }, { name: "e2e", conclusion: "cancelled" }] });
    assert.equal(main(["--adopt", "--pr", "7"], f.deps), 1);
    assert.deepEqual(f.writes, []);
    const lease = owner === landing ? "landing cloud:session_old" : "cloud:session_old";
    assert.equal(f.out.at(-1), `gh-body refused: PR #7 lease is landing (owner: ${lease} until 2026-12-09T03:00Z); it carries \`land\`: ` +
      "re-own only on a red check, a refused gate, a conflict or a red train car (steward §After land); the car is green (no failed check, refused gate, conflict or train left-out comment at this head). Nothing written.");
  }
  const held = fixture(landing, { labels: ["hold"], checkRuns: [{ name: "unit", conclusion: "failure" }] });
  assert.equal(main(["--adopt", "--pr", "7"], held.deps), 1, "hold still vetoes a red car");
  assert.deepEqual(held.writes, []);
  const lost = fixture(landing, { checkRuns: [{ name: "unit", conclusion: "failure" }], postError: true });
  assert.equal(main(["--adopt", "--pr", "7"], lost.deps), 3);
  lost.deps.post = (n, b) => (lost.writes.push(["POST", n, b]), { json: {} });
  assert.equal(main(["--adopt", "--pr", "7"], lost.deps), 0, lost.out.join("\n"));
  assert.equal(lost.writes.at(-1)[2].split("\n")[1], "reason: re-owned a landing lease on a red car (steward §After land): failed check unit (failure)",
    "a retried receipt still records the reason");
});

// #11975 / lease.md non-cloud quiet rule: a live Cursor or Grok lease whose owner is quiet 60 min is adoptable, as
// ownerLiveness reads it; a cloud lease, `landing` and `parked` still refuse.
test("adoptCheck: a live non-cloud lease quiet 61 min adopts; 59 min, a cloud lease, landing and parked refuse", () => {
  const ago = (min) => new Date(NOW - min * 60e3).toISOString();
  const ahead = "2026-12-09T05:00:00Z";
  const chk = (owner, headAt, labels = []) => adoptCheck({ body: body(owner), labels, comments: [], number: 7, self: ME, headAt }, NOW);
  const q61 = chk(`cursor:bc-8 until ${ahead}`, ago(61));
  assert.equal(q61.ok, true, q61.error);
  assert.equal(q61.quiet, `lease until ${ahead} but quiet 61 min (non-cloud)`);
  assert.equal(chk(`grok:g1 until ${ahead}`, ago(61)).ok, true, "grok is non-cloud too");
  assert.equal(chk(`cursor:bc-8 until ${ahead}`, ago(59)).error,
    `refused: PR #7 lease is live (owner: cursor:bc-8 until ${ahead}); the lease runs until ${ahead} and the owner is quiet 59 min, under 60 (non-cloud). Nothing written.`);
  const fresh = adoptCheck({ body: body(`cursor:bc-8 until ${ahead}`), comments: [{ body: "renewed — cursor:bc-8", created_at: ago(10) }], number: 7, self: ME, headAt: ago(120) }, NOW);
  assert.equal(fresh.error, `refused: PR #7 lease is live (owner: cursor:bc-8 until ${ahead}); the lease runs until ${ahead} and the owner is quiet 10 min, under 60 (non-cloud). Nothing written.`, "an owner comment counts as activity");
  assert.equal(chk(`cursor:bc-8 until ${ahead}`, null).error, `refused: PR #7 lease is live (owner: cursor:bc-8 until ${ahead}); the lease runs until ${ahead} and no head time or owner comment measures its quiet (non-cloud). Nothing written.`, "nothing measured: the lease stands");
  assert.equal(chk(`cloud:session_old until ${ahead}`, ago(300)).error, `refused: PR #7 lease is live (owner: cloud:session_old until ${ahead}); the lease runs until ${ahead}. Nothing written.`, "a cloud lease ahead holds");
  assert.equal(chk(`cursor:bc-8 until ${ahead}`, ago(300), ["land"]).state, "landing");
  assert.equal(chk(`cursor:bc-8 until ${ahead}`, ago(300), ["land"]).ok, undefined, "landing still refuses");
  assert.equal(chk(`cursor:bc-8 until ${ahead}`, ago(300), ["needs-decision"]).ok, undefined, "parked still refuses");
});

test("--adopt reads the head commit time: a quiet Cursor owner is adopted, a 59-min one refused with nothing written", () => {
  const ago = (min) => new Date(NOW - min * 60e3).toISOString();
  const owner = "cursor:bc-8 until 2026-12-09T05:00:00Z";
  const f = fixture(owner, { headAt: ago(61) });
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map((w) => w[0] + " " + w[1]), ["PATCH pulls/7", "POST issues/7/comments"]);
  assert.ok(f.out.some((l) => /quiet 61 min \(non-cloud\)/.test(l)), f.out.join("\n"));
  const g = fixture(owner, { headAt: ago(59) });
  assert.equal(main(["--adopt", "--pr", "7"], g.deps), 1);
  assert.deepEqual(g.writes, []);
  assert.equal(g.out.at(-1), `gh-body refused: PR #7 lease is live (owner: ${owner}); the lease runs until 2026-12-09T05:00:00Z and the owner is quiet 59 min, under 60 (non-cloud). Nothing written.`);
});

test("an owner line with no until-time adopts after 2 h with no commit or comment, the unfilled template too", () => {
  const ago = (min) => new Date(NOW - min * 60e3).toISOString();
  const blank = "<host>:<session or agent id> until <ISO UTC, ≤ 4 h ahead: skill steward §Lane 3>";
  const chk = (owner, headAt, { labels = [], comments = [] } = {}) => adoptCheck({ body: body(owner), labels, comments, number: 7, self: ME, headAt }, NOW);
  for (const owner of [blank, "cursor:bc-8"]) {
    assert.equal(chk(owner, ago(120)).quiet, "no until-time and no commit or comment for 120 min", owner);
    const near = chk(owner, ago(119));
    assert.equal(near.error, `refused: PR #7 lease is open (owner: ${near.owner}); no until-time: a commit or comment under 2 h old means the owner is alive (lease.md), and the newest is 119 min old. Nothing written.`);
    assert.equal(chk(owner, null).ok, undefined, "no head time: nothing measures the quiet");
    assert.equal(chk(owner, ago(300), { comments: [{ body: "still on it", created_at: ago(20) }] }).ok, undefined, "any comment counts");
    assert.equal(chk(owner, ago(300), { labels: ["land"] }).ok, undefined, "landing still refuses");
    assert.equal(chk(owner, ago(300), { labels: ["needs-decision"] }).ok, undefined, "parked still refuses");
  }
  assert.equal(chk("cloud:session_old", ago(300)).ok, undefined, "a cloud owner is asked with get_session");
});

test("--adopt reads the head commit time for the unfilled template owner line", () => {
  const ago = (min) => new Date(NOW - min * 60e3).toISOString();
  const blank = "<host>:<session or agent id> until <ISO UTC, ≤ 4 h ahead: skill steward §Lane 3>";
  const f = fixture(blank, { headAt: ago(121) });
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.ok(f.out.some((l) => /open lease taken from a quiet non-cloud owner: no until-time .* 121 min/.test(l)), f.out.join("\n"));
  const g = fixture(blank, { headAt: ago(119) });
  assert.equal(main(["--adopt", "--pr", "7"], g.deps), 1);
  assert.deepEqual(g.writes, []);
});

// #12141: train #12174 kept leaving a green landing car out; the CI bot's left-out comment at the current head is a red car.
const BOT = { login: "apex26-ci-7341[bot]", type: "Bot" };
const leftOut = (head, { user = BOT, at = "2026-12-09T01:30:00Z", pr = 7, mark = "contextual" } = {}) => ({ user, created_at: at,
  body: `merge-train: #${pr} left out of train #12174 — fold red: e2e.\n\nThis is the fold's context.${mark && head ? `\n\n<!-- ${mark}-head ${head} -->` : ""}\n\n---\n_x_` });
const TRAIN_WHY = "red train car: merge-train: #7 left out of train #12174 — fold red: e2e.";
const landingFixture = (comments, extra = {}) => {
  const f = fixture("landing cloud:session_old until 2026-12-09T03:00Z", { comments, pr: { number: 7, mergeable_state: "clean" },
    checkRuns: [{ name: "unit", conclusion: "success" }], ...extra });
  return f;
};

test("--adopt re-owns a landing car the CI bot left out of a train at its current head, the comment quoted", () => {
  for (const comments of [[leftOut("feedc0de1122")], [leftOut("feedc0d", { mark: "excluded" })]]) {
    const f = landingFixture(comments);
    assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
    assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"]);
    assert.equal(f.writes[1][2].split("\n")[1], `reason: re-owned a landing lease on a red car (steward §After land): ${TRAIN_WHY}`);
  }
  // No marker: counts only when newer than the head commit.
  const f = landingFixture([leftOut(null, { mark: null, at: "2026-12-09T01:30:00Z" })]);
  f.deps.commit = () => ({ json: { commit: { committer: { date: "2026-12-09T01:00:00Z" } } } });
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
});

test("--adopt still refuses a landing car whose left-out comment names an older head, is not the CI bot's, or is absent", () => {
  const green = (comments, commit) => {
    const f = landingFixture(comments);
    if (commit) f.deps.commit = commit;
    assert.equal(main(["--adopt", "--pr", "7"], f.deps), 1, f.out.join("\n"));
    assert.deepEqual(f.writes, []);
    assert.equal(f.out.at(-1), "gh-body refused: PR #7 lease is landing (owner: landing cloud:session_old until 2026-12-09T03:00Z); it carries `land`: " +
      "re-own only on a red check, a refused gate, a conflict or a red train car (steward §After land); the car is green (no failed check, refused gate, conflict or train left-out comment at this head). Nothing written.");
  };
  green([leftOut("0ddba11aaaa")]);
  green([leftOut(null, { mark: null, at: "2026-12-09T00:30:00Z" })], () => ({ json: { commit: { committer: { date: "2026-12-09T01:00:00Z" } } } }));
  green([leftOut(null, { mark: null })]); // head date unreadable: a markerless comment cannot be dated
  green([leftOut("feedc0de1122", { user: { login: "brycejmurrin", type: "User" } })]);
  green([leftOut("feedc0de1122", { user: { login: "apex26-ci-7341[bot]", type: "User" } })]);
  green([leftOut("feedc0de1122", { user: { login: "other-ci[bot]", type: "Bot" } })]);
  green([leftOut("feedc0de1122", { pr: 8 })]);
  green([]);
});

test("trainLeftOut: newest matching comment's first line; marker prefix match needs 7+ hex", () => {
  const older = leftOut("feedc0de1122", { at: "2026-12-09T01:00:00Z" });
  const newer = { ...leftOut("feedc0de1122", { at: "2026-12-09T01:40:00Z" }), body: leftOut("feedc0de1122").body.replace("#12174", "#12180") };
  assert.equal(trainLeftOut({ comments: [newer, older], number: 7, sha: "feedc0de1122" }), "merge-train: #7 left out of train #12180 — fold red: e2e.");
  assert.equal(trainLeftOut({ comments: [older], number: 7, sha: "" }), null);
  assert.equal(redLandingReason({ pr: { number: 7, head: { sha: "feedc0de1122" } }, comments: [older] }), TRAIN_WHY);
});

// #12669: #11958's landing lease lapsed while trains left it out red; a lapsed lease on a `land` car takes the same red test.
test("--adopt re-owns a lapsed landing lease on a red `land` car (train left out at its head), reason recorded; green refuses", () => {
  const lapsed = "landing cloud:session_old until 2026-12-09T01:00Z";
  const f = fixture(lapsed, { labels: ["land"], comments: [leftOut("feedc0de1122")], pr: { number: 7, mergeable_state: "clean" },
    checkRuns: [{ name: "unit", conclusion: "success" }] });
  assert.equal(adoptCheck({ body: body(lapsed), labels: ["land"], comments: [], number: 7, self: ME }, NOW).state, "lapsed");
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"]);
  assert.ok(f.writes[0][2].includes(`red:${encodeURIComponent(TRAIN_WHY)} -->`));
  assert.equal(f.writes[1][2].split("\n")[1], `reason: re-owned a landing lease on a red car (steward §After land): ${TRAIN_WHY}`);
  assert.ok(f.out.some((l) => l === `gh-body: #7 lapsed lease re-owned on a red car: ${TRAIN_WHY}`), f.out.join("\n"));

  for (const owner of [lapsed, "cloud:session_old until 2026-12-09T01:00Z"]) {
    const g = fixture(owner, { labels: ["land"], pr: { number: 7, mergeable_state: "clean" }, checkRuns: [{ name: "unit", conclusion: "success" }] });
    assert.equal(main(["--adopt", "--pr", "7"], g.deps), 1);
    assert.deepEqual(g.writes, []);
    const shown = owner === lapsed ? "landing cloud:session_old" : "cloud:session_old";
    assert.equal(g.out.at(-1), `gh-body refused: PR #7 lease is lapsed (owner: ${shown} until 2026-12-09T01:00Z); it carries \`land\`: ` +
      "re-own only on a red check, a refused gate, a conflict or a red train car (steward §After land; a green car's lapsed lease is a nudge, not an adopt); " +
      "the car is green (no failed check, refused gate, conflict or train left-out comment at this head). Nothing written.");
  }
  const held = fixture(lapsed, { labels: ["land", "hold"], comments: [leftOut("feedc0de1122")], pr: { number: 7, mergeable_state: "clean" } });
  assert.equal(main(["--adopt", "--pr", "7"], held.deps), 1, "hold still vetoes");
  assert.deepEqual(held.writes, []);
});

// #12720: a same-owner release ends the prior adoption marker; they may adopt again on the same head.
test("adopt → release → adopt by the same owner renews the receipt; another owner's adoption in between refuses", () => {
  const OTHER = "cloud:session_other";
  const f = fixture("none");
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  const marker1 = /<!-- adoption: feedc0de1122 [a-f0-9]{64} ([a-f0-9-]{36}) -->/.exec(f.writes[0][2]);
  assert.ok(marker1, "first adoption writes a marker");
  const receipt1 = marker1[1];

  assert.equal(main(["--release", "--pr", "7", "--owner", ME], f.deps), 0, f.out.join("\n"));
  assert.equal(leaseWord(handoffLease(f.writes.at(-2)[2]).owner), "released", "release patches the hand-off");

  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  const adoptWrites = f.writes.filter((w) => w[0] === "PATCH" && w[1] === "pulls/7");
  const lastBody = adoptWrites.at(-1)[2];
  const marker2 = /<!-- adoption: feedc0de1122 [a-f0-9]{64} ([a-f0-9-]{36}) -->/.exec(lastBody);
  assert.ok(marker2, "second adoption refreshes the marker");
  assert.notEqual(marker2[1], receipt1, "receipt id changes after release");
  const postLines = f.writes.filter((w) => w[0] === "POST").map((w) => w[2].split(/\r?\n/, 1)[0]);
  assert.equal(postLines.filter((l) => l.startsWith("adopts PR #7")).length, 2, "two adopt comments");
  assert.equal(handoffLease(lastBody).owner, ME, "lease names the adopter");

  // Renew lease on the same head with the stale marker, then adopt again with a new receipt.
  const g = fixture("none");
  assert.equal(main(["--adopt", "--pr", "7"], g.deps), 0);
  assert.equal(main(["--release", "--pr", "7", "--owner", ME], g.deps), 0);
  assert.equal(main(["--pr", "7", "--lease", "4h", "--head", "--owner", ME], g.deps), 0);
  const staleMarker = /receipt ([a-f0-9-]{36})/.exec(g.writes.find((w) => w[0] === "POST")?.[2] || "")?.[1];
  assert.equal(main(["--adopt", "--pr", "7"], g.deps), 0, g.out.join("\n"));
  const refreshed = /receipt ([a-f0-9-]{36})/.exec(g.writes.at(-1)[2])?.[1];
  assert.notEqual(refreshed, staleMarker);

});

test("#14860: an opener (no marker) that released its own PR takes it back with one adopt comment ship-pr accepts", () => {
  // Straight after the release, and after a plain lease renewal over it (the body reads live, the history released).
  for (const renew of [false, true]) {
    const f = fixture(`${ME} until 2026-12-09T05:00:00Z`);
    assert.equal(main(["--release", "--pr", "7"], f.deps), 0, f.out.join("\n"));
    if (renew) assert.equal(main(["--pr", "7", "--lease", "4h", "--head", "--owner", ME], f.deps), 0, f.out.join("\n"));
    const before = f.writes.length;
    assert.equal(main(ADOPT7, f.deps), 0, f.out.join("\n"));
    assert.deepEqual(f.writes.slice(before).map((w) => w[0]), ["PATCH", "POST"], f.out.join("\n"));
    const saved = f.writes[before][2];
    assert.equal(handoffLease(saved).owner, ME);
    assert.ok(Date.parse(handoffLease(saved).until) > NOW, "a live lease");
    assert.equal(saved.match(/<!-- adoption: /g)?.length, 1, "one marker");
    assert.equal(f.comments.filter((c) => ADOPT_RE.test(c.body)).length, 1, "one adopts comment");
    // ship-pr --apply's lease check: newest owner act is no release, the lease agrees, the marker has its receipt.
    assert.equal(ownerEvents(f.comments, 7).at(-1).kind, "adopt");
    assert.deepEqual(leaseRefusal(7, saved, f.comments), []);
    assert.deepEqual(adoptReceiptRefusal(7, saved, f.comments), []);
  }
});

test("#14860: an opener that released is still refused once another session adopted after it", () => {
  const OTHER = "cloud:session_other", mine = `${ME} until 2026-12-09T05:00:00Z`;
  const f = fixture(mine);
  assert.equal(main(["--release", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.equal(main([...ADOPT7, "--owner", OTHER], f.deps), 0, f.out.join("\n"));
  const before = f.writes.length;
  assert.equal(main(ADOPT7, f.deps), 1, "the other session's live lease");
  f.setBody(body(mine));
  assert.equal(main(ADOPT7, f.deps), 3, "a stale body naming the opener does not outrank the history");
  assert.equal(f.out.at(-1), "gh-body: #7 saved lease conflicts with ownership history; adoption unresolved.");
  assert.equal(f.writes.length, before, "nothing written");
});

test("#14860: an opener that never released is already the owner: exit 0, nothing written", () => {
  const f = fixture(`${ME} until 2026-12-09T05:00:00Z`);
  assert.equal(main(ADOPT7, f.deps), 0);
  assert.equal(f.out.at(-1), "gh-body: PR #7 is already yours (live); renew with --pr 7 --lease 4h --head");
  assert.deepEqual(f.writes, []);
});

test("another owner's release refuses a prior adopter when the body still shows their live lease", () => {
  const OTHER = "cloud:session_other";
  const f = fixture("none");
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0);
  const staleLiveBody = f.writes[0][2];
  assert.equal(main(["--release", "--pr", "7", "--owner", ME], f.deps), 0);
  assert.equal(main(["--adopt", "--pr", "7", "--owner", OTHER], f.deps), 0);
  assert.equal(main(["--release", "--pr", "7", "--owner", OTHER], f.deps), 0);
  f.setBody(staleLiveBody);
  const writesBefore = f.writes.length;
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 3);
  assert.equal(f.out.at(-1), "gh-body: #7 ownership changed since the adoption receipt.");
  assert.equal(f.writes.length, writesBefore);
});

test("same-owner release with a renewed live lease refreshes only the adoption marker", () => {
  const f = fixture("none");
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0);
  assert.equal(main(["--release", "--pr", "7", "--owner", ME], f.deps), 0);
  assert.equal(main(["--pr", "7", "--lease", "4h", "--head", "--owner", ME], f.deps), 0);
  const ownerBefore = handoffLease(f.writes.at(-1)[2]).owner;
  const untilBefore = handoffLease(f.writes.at(-1)[2]).until;
  const writesBefore = f.writes.length;
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.equal(f.writes.length, writesBefore + 2, "one marker PATCH and one adopt comment");
  const patched = f.writes.at(-2)[2];
  assert.equal(handoffLease(patched).owner, ownerBefore);
  assert.equal(handoffLease(patched).until, untilBefore);
});

test("a live lease held by another owner refuses the prior adopter with nothing written", () => {
  const OTHER = "cloud:session_other";
  const f = fixture("none");
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0);
  assert.equal(main(["--release", "--pr", "7", "--owner", ME], f.deps), 0);
  assert.equal(main(["--adopt", "--pr", "7", "--owner", OTHER], f.deps), 0);
  const writesBefore = f.writes.length;
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 1);
  assert.equal(f.writes.length, writesBefore);
});

// Orchestrator R11 (train #12797, #12672 comment 7781903586): the per-car close comment names no culprit; the base-run
// SUSPECT PROBE run `… train #T car #N` pins it. A landing lease on that car is re-owned at its current head only.
const BASE = "d0806171c78f4026d0e1cd3090f7434fae597c13";
const closedRed = (head, { cars = 5, train = 12797, at = "2026-12-09T01:30:00Z", user = BOT } = {}) => ({ user, created_at: at,
  body: `merge-train: train #${train} (${cars} car${cars > 1 ? "s" : ""}) closed red — CI failure on the train head.\n\nFirst failure: x.\n\n` +
    `${head ? `This PR rode it at \`${head}\`. ` : ""}Each car ran the failed specs alone on the train's base (SUSPECT PROBES): a car red alone is left out until its head changes.\n\n---\n_x_` });
const probe = (conclusion, { pr = 7, train = 12797, id = 49869715120, status = "completed" } = {}) =>
  ({ id, status, conclusion, display_title: `base-run ${BASE} train #${train} car #${pr}` });
const PROBE_WHY = "red train car: merge-train: train #12797 closed red and its suspect probe pinned #7 red alone at feedc0d (run 49869715120 failure), left out until its head changes";

test("--adopt re-owns a landing lease on a probe-pinned car at its current head; an older head or a car that rode green refuses", () => {
  const run = (comments, runs, extra = {}) => {
    const f = landingFixture(comments, extra);
    let reads = 0;
    f.deps.probeRuns = () => (reads++, { json: runs });
    return { f, rc: main(["--adopt", "--pr", "7"], f.deps), reads: () => reads };
  };
  const pinned = run([closedRed("feedc0de")], [probe("success", { pr: 8, id: 2 }), probe("failure")]);
  assert.equal(pinned.rc, 0, pinned.f.out.join("\n"));
  assert.deepEqual(pinned.f.writes.map((w) => w[0]), ["PATCH", "POST"]);
  assert.equal(pinned.f.writes[1][2].split("\n")[1], `reason: re-owned a landing lease on a red car (steward §After land): ${PROBE_WHY}`);
  // No rode-at sha: counts only when newer than the head commit.
  const dated = run([closedRed(null)], [probe("timed_out")], { headAt: "2026-12-09T01:00:00Z" });
  assert.equal(dated.rc, 0, dated.f.out.join("\n"));

  const refuse = (label, r) => {
    assert.equal(r.rc, 1, `${label}: ${r.f.out.join("\n")}`);
    assert.deepEqual(r.f.writes, [], label);
    assert.equal(r.f.out.at(-1).endsWith("the car is green (no failed check, refused gate, conflict or train left-out comment at this head). Nothing written."), true, label);
  };
  const older = run([closedRed("0ddba11a")], [probe("failure")]);
  refuse("older head", older);
  assert.equal(older.reads(), 0, "no close comment at this head: the probe runs are never read");
  refuse("rode green", run([closedRed("feedc0de")], [probe("success")]));
  refuse("probe still running", run([closedRed("feedc0de")], [probe(null, { status: "in_progress" })]));
  refuse("another car's probe", run([closedRed("feedc0de")], [probe("failure", { pr: 8 })]));
  refuse("another train's probe", run([closedRed("feedc0de")], [probe("failure", { train: 12000 })]));
  refuse("not the CI bot", run([closedRed("feedc0de", { user: { login: "brycejmurrin", type: "User" } })], [probe("failure")]));
  refuse("undated markerless", run([closedRed(null, { at: "2026-12-09T00:30:00Z" })], [probe("failure")], { headAt: "2026-12-09T01:00:00Z" }));

  const err = landingFixture([closedRed("feedc0de")]);
  err.deps.probeRuns = () => ({ error: "HTTP 502" });
  assert.equal(main(["--adopt", "--pr", "7"], err.deps), 3);
  assert.deepEqual(err.writes, []);
});

test("trainProbeRed / closedRedAtHead: a lone car in a red train is red at its head; newest close comment first", () => {
  assert.equal(trainProbeRed({ comments: [closedRed("feedc0de", { cars: 1 })], number: 7, sha: "feedc0de1122" }),
    "merge-train: train #12797 (1 car) closed red with this car alone at feedc0d (a car alone in a red train waits for a new head)");
  assert.equal(trainProbeRed({ comments: [closedRed("feedc0de", { cars: 1 })], number: 7, sha: "0ddba11a1122" }), null);
  const two = closedRedAtHead({ comments: [closedRed("feedc0de"), closedRed("feedc0de", { train: 12800, at: "2026-12-09T01:50:00Z" })], sha: "feedc0de1122" });
  assert.deepEqual(two.map((t) => t.train), [12800, 12797]);
  assert.equal(trainProbeRed({ comments: [closedRed("feedc0d")], number: 7, sha: "feedc0" }), null, "fewer than 7 hex never match");
});

// #12780 / #12827 T1 (#12806): a train closed red at the car's head, but the bot posted no left-out comment and no probe
// pinned it. A lapsed or released landing lease has no live owner: the closed train's own red verdict is a red car.
test("--adopt re-owns a lapsed or released `land` car on a closed-red train's verdict alone; a live landing lease still refuses", () => {
  const CLOSED_WHY = (state) => "red train car: merge-train: train #12797 (5 cars) closed red with this car at feedc0d, " +
    `and its ${state} lease left it ownerless (no left-out comment; the train's own red verdict counts)`;
  const cases = [
    ["lapsed", "landing cloud:session_old until 2026-12-09T01:00Z", []],
    ["released", "released cloud:session_old", []],
    ["released", "cloud:session_old until 2026-12-09T03:00Z", [{ body: "releases PR #7 — cloud:session_old", created_at: "2026-12-09T01:40:00Z" }]],
  ];
  for (const [state, owner, extra] of cases) {
    const f = fixture(owner, { labels: ["land"], comments: [closedRed("feedc0de"), ...extra], pr: { number: 7, mergeable_state: "clean" },
      checkRuns: [{ name: "unit", conclusion: "success" }] });
    f.deps.probeRuns = () => ({ json: [] });
    assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, `${owner}: ${f.out.join("\n")}`);
    assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"], owner);
    assert.ok(f.writes[0][2].includes(`red:${encodeURIComponent(CLOSED_WHY(state))} -->`), owner);
    assert.equal(f.writes[1][2].split("\n")[1], `reason: re-owned a landing lease on a red car (steward §After land): ${CLOSED_WHY(state)}`, owner);
    assert.ok(f.out.includes(`gh-body: #7 ${state} lease re-owned on a red car: ${CLOSED_WHY(state)}`), f.out.join("\n"));
  }
  // The live landing lease keeps the strict test: no left-out comment and no red probe → green, nothing written.
  const live = landingFixture([closedRed("feedc0de")]);
  live.deps.probeRuns = () => ({ json: [] });
  assert.equal(main(["--adopt", "--pr", "7"], live.deps), 1, live.out.join("\n"));
  assert.deepEqual(live.writes, []);
  // An older head's close comment never counts, lapsed or not.
  const old = fixture("landing cloud:session_old until 2026-12-09T01:00Z", { labels: ["land"], comments: [closedRed("0ddba11a")],
    pr: { number: 7, mergeable_state: "clean" }, checkRuns: [{ name: "unit", conclusion: "success" }] });
  assert.equal(main(["--adopt", "--pr", "7"], old.deps), 1, old.out.join("\n"));
  assert.deepEqual(old.writes, []);
});

test("#12853: an adopt refused by a label names that label and the next step, with nothing written", () => {
  const lapsed = "cloud:session_old until 2026-12-09T01:00Z";
  const red = { checkRuns: [{ name: "unit", conclusion: "failure" }] };
  const hold = "Bryce's veto; only his own click lifts it (AGENTS.md §Coordination): stand down and report";
  const blocked = "the PR is parked on another PR: wait for that merge (the label's removal); a parked PR is never re-owned (lease.md §Park)";
  for (const [labels, label, next, opts] of [
    [["hold"], "hold", hold, {}],
    [["land", "hold"], "hold", hold, red],
    [["land", "blocked"], "blocked", blocked, red],
  ]) {
    const f = fixture(lapsed, { labels, ...opts });
    assert.equal(main(["--adopt", "--pr", "7"], f.deps), 1);
    assert.deepEqual(f.writes, []);
    assert.equal(f.out.at(-1), `gh-body: #7 adoption refused by label \`${label}\`: ${next}. Nothing written.`);
  }
});

// #13338 readback: a body GitHub stores in another form, or a stale read after the PATCH, is still this run's own write.
const RB_NOW = Date.parse("2026-12-16T08:00:00Z");
const RB_HEAD = "feedc0de1122";
const RB_ME = "cloud:session_shepherd";
const RB_LIVE = "cursor:bc-1 until 2026-12-16T10:00:00Z";
const RB_GREEN = [{ name: "fast", status: "completed", conclusion: "success" }];
// A Cursor footer like #13323's: raw HTML GitHub may hand back in another form.
const RB_FOOTER = '<div><a href="https://cursor.com/x"><picture><source media="(prefers-color-scheme: dark)" srcset="d.png"></picture></a>&nbsp;</div>';
const rbBody = (owner) => ["## Plan", "- [x] a", "- [ ] land: y", "```handoff", "head: feedc0d", `owner: ${owner}`, "next: ship", "```", "", RB_FOOTER].join("\n");

/** `store` maps the sent body to the stored one (GitHub's normalisation); `respond` returns the stored body on the
 *  PATCH; `stale` GETs after each PATCH return the previous body; `after` runs once after the first PATCH (another
 *  writer). The PATCH refuses an `expected` body that is not the stored one exactly, as api()'s body guard does. */
function rbFixture({ store = (b) => b, respond = true, stale = 0, after = null, postError = false } = {}) {
  let saved = rbBody(RB_LIVE), prev = saved, staleLeft = 0, patches = 0;
  const writes = [], out = [], cs = [], pauses = [];
  const pr = (body) => ({ json: { number: 7, state: "open", draft: true, body, labels: [], head: { sha: RB_HEAD } } });
  const deps = {
    get: () => (staleLeft > 0 ? (staleLeft--, pr(prev)) : pr(saved)),
    checks: () => ({ json: RB_GREEN }), statuses: () => ({ json: [] }),
    commit: () => ({ json: { commit: { committer: { date: "2026-12-16T07:55:00Z" } } } }),
    readyGate: () => 0,
    patch: (kind, n, b, _shrink, expected) => {
      writes.push(["PATCH", b, expected]);
      if (expected !== undefined && expected !== saved) return { error: "body guard: changed", bodyConflict: true };
      prev = saved; saved = store(b); staleLeft = stale;
      if (++patches === 1 && after) saved = after(saved);
      return { json: respond ? { body: patches === 1 && after ? store(b) : saved } : {} };
    },
    comments: () => ({ json: cs }),
    post: (n, b) => { writes.push(["POST", b]); if (postError) return { error: "HTTP 422" }; cs.push({ body: b, created_at: "2026-12-16T08:00:30Z" }); return { json: {} }; },
    log: (l) => out.push(l), now: () => RB_NOW, self: () => RB_ME, pause: () => pauses.push(1),
  };
  return { deps, writes, out, pauses, body: () => saved };
}
const rbAdopt = (f) => main(["--adopt", "--foreign-green", "--pr", "7"], f.deps);
const rbCrlf = (b) => b.replace(/\n/g, "\r\n");
const rbEscape = (b) => b.replace(/<source ([^>]*)>/g, "`` &lt;source $1&gt; ``");

test("sameBody / storedBody: whitespace-only forms match; the PATCH response is trusted only when it keeps the prepared lease", () => {
  assert.equal(sameBody("a\nb", "a\r\nb  \n"), true);
  assert.equal(sameBody("owner: x", "owner: y"), false);
  assert.equal(sameBody(undefined, ""), false);
  const p = rbBody(RB_ME);
  assert.equal(storedBody({ json: { body: rbEscape(p) } }, p), rbEscape(p), "a normalised stored form is taken");
  assert.equal(storedBody({ json: { body: rbBody("cloud:session_x") } }, p), p, "a response with another lease is not");
  assert.equal(storedBody({ json: {} }, p), p, "a response with no body falls back to the prepared string");
  assert.equal(storedBody({ error: "lost", json: { body: rbEscape(p) } }, p), p);
});

test("#13338: --adopt --foreign-green posts its adopt comment when GitHub stores a normalised body", () => {
  for (const [name, store, respond] of [["CRLF, no response body", rbCrlf, false], ["CRLF", rbCrlf, true], ["HTML rewritten", rbEscape, true]]) {
    const f = rbFixture({ store, respond });
    assert.equal(rbAdopt(f), 0, `${name}: ${f.out.join("\n")}`);
    assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"], name);
    const [first, reason] = f.writes[1][1].split("\n");
    assert.deepEqual([ADOPT_RE.exec(first)?.slice(1), reason], [["7", RB_ME], `reason: ${FOREIGN_GREEN_REASON}`], name);
    assert.equal(handoffLease(f.body()).owner, RB_ME, name);
  }
});

test("#13338: a stale read straight after the PATCH is read once more, then the adoption goes on", () => {
  const f = rbFixture({ stale: 1 });
  assert.equal(rbAdopt(f), 0, f.out.join("\n"));
  assert.deepEqual([f.writes.map((w) => w[0]), f.pauses.length], [["PATCH", "POST"], 1]);
  const still = rbFixture({ stale: 5 });
  assert.equal(rbAdopt(still), 3, "a read still stale after the retry stays unverified");
  assert.ok(!still.writes.some((w) => w[0] === "POST"), "no adopt comment");
});

test("#13338: a body another writer changed after the PATCH still refuses, with no adopt comment and no rollback over it", () => {
  for (const [name, after] of [
    ["owner line", (b) => b.replace(/^owner: .*$/m, "owner: cursor:bc-1 until 2026-12-16T11:00:00Z")],
    ["a Plan line", (b) => b.replace("- [x] a", "- [x] a\n- [ ] b")],
  ]) {
    const f = rbFixture({ store: rbEscape, after });
    assert.equal(rbAdopt(f), 3, name);
    assert.ok(!f.writes.some((w) => w[0] === "POST"), `${name}: no adopt comment`);
    assert.equal(f.writes[1][1], rbBody(RB_LIVE), `${name}: the rollback tried to restore the read body`);
    assert.equal(f.writes.length, 2, `${name}: the rollback PATCH was refused by the body guard`);
  }
});

test("#13338: a refused adopt comment rolls back against the stored (normalised) body", () => {
  const f = rbFixture({ store: rbEscape, postError: true });
  assert.equal(rbAdopt(f), 3);
  assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST", "POST", "POST", "PATCH"]);
  assert.equal(f.writes[4][2], rbEscape(f.writes[0][1]), "the rollback is checked against the stored form, not the string sent");
  assert.equal(handoffLease(f.body()).owner, "cursor:bc-1", "the read owner line is back");
});

test("#13338: a plain --set verifies against the stored form too", () => {
  const f = rbFixture({ store: rbCrlf, respond: false });
  assert.equal(main(["--pr", "7", "--set", "next: land"], f.deps), 0, f.out.join("\n"));
  const g = rbFixture({ store: rbEscape });
  assert.equal(main(["--pr", "7", "--set", "next: land"], g.deps), 0, g.out.join("\n"));
  const moved = rbFixture({ store: rbEscape, after: (b) => b.replace("next: land", "next: other") });
  assert.equal(main(["--pr", "7", "--set", "next: land"], moved.deps), 3, "another writer's edit still reads as unverified");
});

// #13401 R6: a lease whose cloud owner session is archived is void. UJpJ waited 66 min on a `landing` lease held by
// UGdK (archived 21:47Z); JPL5 and JYzFBM were refused on an owner archived 18:30:37Z.
test("#13401 R6: adoptCheck voids a live or landing lease whose archived cloud owner the adopter names; another id does not", () => {
  const chk = (owner, labels = [], archived = "session_old") => adoptCheck({ body: body(owner), labels, comments: [], number: 7, self: ME, ownerArchived: archived }, NOW);
  const live = chk("cloud:session_old until 2026-12-09T03:00Z");
  assert.deepEqual([live.ok, live.state, live.void], [true, "live", "owner cloud:session_old archived (get_session, read by the adopter)"]);
  assert.equal(chk("landing cloud:session_old until 2026-12-09T03:00Z").ok, true, "a landing lease with no `land` label");
  assert.equal(chk("cloud:session_old", [], "cse_old").ok, true, "an open lease; the cse_/session_ aliases name one session");
  assert.equal(chk("cloud:session_old until 2026-12-09T03:00Z", [], "session_other").ok, undefined, "another session voids nothing");
  assert.equal(chk("cursor:bc-1 until 2026-12-09T03:00Z", [], "bc-1").ok, undefined, "only a cloud session is archived");
  const unread = chk("cloud:session_old until 2026-12-09T03:00Z", [], null);
  assert.equal(unread.ok, undefined, "unread: the lease stands");
  assert.equal(unread.hint, "gh-body: next: if get_session reads session_old archived, its lease is void: node tools/ci/gh-body.mjs --adopt --pr 7 --lease 4h --owner-archived session_old");
  assert.equal(chk("cloud:session_old until 2026-12-09T03:00Z", ["land"], null).hint, undefined, "no hint on a `land` car: voiding cannot lift it");
});

test("#13401 R6: --adopt --owner-archived takes a landing lease with no `land` label, the void recorded on the receipt", () => {
  const f = fixture("landing cloud:session_old until 2026-12-09T03:00Z");
  assert.equal(main(["--adopt", "--pr", "7", "--owner-archived", "session_old"], f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"]);
  assert.equal(handoffLease(f.deps.get("pulls", 7).json.body).owner, ME);
  assert.equal(f.writes[1][2].split("\n")[1], "reason: landing lease void: owner cloud:session_old archived (get_session, read by the adopter)");
  const live = fixture("cloud:session_old until 2026-12-09T03:00Z");
  assert.equal(main(["--adopt", "--pr", "7", "--owner-archived", "session_old"], live.deps), 0, live.out.join("\n"));
});

test("#13401 R6: --owner-archived refuses another session, a green `land` car, a park label and misuse with nothing written", () => {
  for (const [owner, opts, argv] of [
    ["cloud:session_old until 2026-12-09T03:00Z", {}, ["--adopt", "--pr", "7", "--owner-archived", "session_other"]],
    ["cloud:session_old until 2026-12-09T03:00Z", {}, ["--adopt", "--pr", "7", "--owner-archived", "not-a-session"]],
    ["cloud:session_old until 2026-12-09T03:00Z", { labels: ["land"], checkRuns: [{ name: "unit", conclusion: "success" }] }, ["--adopt", "--pr", "7", "--owner-archived", "session_old"]],
    ["cloud:session_old until 2026-12-09T01:30Z", { labels: ["needs-decision"] }, ["--adopt", "--pr", "7", "--owner-archived", "session_old"]],
    ["cloud:session_old until 2026-12-09T03:00Z", {}, ["--pr", "7", "--set", "next: x", "--owner-archived", "session_old"]],
  ]) {
    const f = fixture(owner, opts);
    assert.equal(main(argv, f.deps), 1, argv.join(" "));
    assert.deepEqual(f.writes, [], `${argv.join(" ")}: nothing written`);
  }
  const red = fixture("cloud:session_old until 2026-12-09T03:00Z", { labels: ["land"], checkRuns: [{ name: "unit", conclusion: "failure" }] });
  assert.equal(main(["--adopt", "--pr", "7", "--owner-archived", "session_old"], red.deps), 0, "a red `land` car is re-owned as before");
});

// #13401 R6 (recurs): a pending marker of this session's own whose lease was renewed since (gh-body --lease 4h --head)
// refused every re-adopt with "pending adoption no longer matches", so ship-pr's named command could never succeed.
test("#13401 R6: a re-adopt over this session's own pending marker after a lease renewal re-marks it and posts the receipt", () => {
  const f = fixture("none", { postError: true, rollbackFails: true });
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 3);
  f.setBody(f.deps.get("pulls", 7).json.body.replace("until 2026-12-09T06:00Z", "until 2026-12-09T05:30Z"));
  f.deps.patch = (kind, n, b) => (f.writes.push(["PATCH", `${kind}/${n}`, b]), f.setBody(b), { json: {} });
  f.deps.post = (n, b) => (f.writes.push(["POST", n, b]), f.comments.push({ body: b, created_at: "2026-12-09T02:03:00Z" }), { json: {} });
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  const body2 = f.deps.get("pulls", 7).json.body;
  const id = /<!-- adoption: feedc0de1122 [a-f0-9]{64} ([a-f0-9-]{36}) -->/.exec(body2)?.[1];
  assert.ok(id && f.writes.at(-1)[2].startsWith(`adopts PR #7 — ${ME} head feedc0d (receipt ${id})`), "a fresh receipt matching the new marker");
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, "then it is simply yours");
  // A moved head still refuses, naming the release-and-re-adopt pair.
  const g = fixture("none", { postError: true, rollbackFails: true });
  assert.equal(main(["--adopt", "--pr", "7"], g.deps), 3);
  g.changeHead("123456789abc");
  assert.equal(main(["--adopt", "--pr", "7"], g.deps), 3);
  assert.match(g.out.at(-1), /head \(feedc0d → 1234567\)\. If this session pushed 1234567, hand back and re-adopt: node tools\/ci\/gh-body\.mjs --release --pr 7/);
});

// #13401 C4: UG4X #13351 and UGDg #13295 re-ran --adopt by hand after the receipt POST failed.
test("#13401 C4: a failed receipt POST is retried inside --adopt; one transient failure still adopts with one receipt", () => {
  const f = fixture("none");
  let fails = 1;
  const post = f.deps.post;
  f.deps.post = (n, b) => (fails-- > 0 ? (f.writes.push(["POST", n, b]), { error: "HTTP 502" }) : post(n, b));
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST", "POST"]);
  assert.equal(f.comments.filter((c) => ADOPT_RE.test(c.body)).length, 1, "one receipt");
  assert.ok(f.out.includes("gh-body: #7 adopt comment failed (HTTP 502); retrying (2/3)"));
  // A lost response whose comment did post is confirmed by the read-back, not posted again.
  const g = fixture("none", { postError: true, persist: true });
  assert.equal(main(["--adopt", "--pr", "7"], g.deps), 0);
  assert.deepEqual(g.writes.map((w) => w[0]), ["PATCH", "POST"]);
});

// #13401 C8: UGUv #13395 — a Cursor push 3843542b landed right after the adopt comment.
test("#13401 C8: a head that moves right after the adopt comment releases the PR back and exits 1", () => {
  const f = fixture("cloud:session_old until 2026-12-09T01:00Z");
  const post = f.deps.post;
  f.deps.post = (n, b) => { const r = post(n, b); f.changeHead("3843542b0000"); return r; };
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 1, f.out.join("\n"));
  assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST", "PATCH", "POST"]);
  assert.equal(handoffLease(f.deps.get("pulls", 7).json.body).owner, `released ${ME}`);
  assert.match(f.writes[3][2], /^releases PR #7 — cloud:session_me — head moved after adopt \(feedc0d → 3843542\)/);
  assert.match(f.out.at(-1), /head moved after the adopt comment \(feedc0d → 3843542\): another writer pushed; stand down, push nothing\. Released it back\.$/);
  // A red `land` car is never released: its landing lease is rolled back instead.
  const land = fixture("landing cloud:session_old until 2026-12-09T01:00Z", { labels: ["land"], checkRuns: [{ name: "unit", conclusion: "failure" }] });
  const lp = land.deps.post;
  land.deps.post = (n, b) => { const r = lp(n, b); land.changeHead("3843542b0000"); return r; };
  assert.equal(main(["--adopt", "--pr", "7"], land.deps), 1, land.out.join("\n"));
  assert.equal(handoffLease(land.deps.get("pulls", 7).json.body).owner, "landing cloud:session_old");
  assert.match(land.out.at(-1), /Lease rolled back: the owner line is unchanged; the landing owner's lease stands\.$/);
  const still = fixture("none");
  assert.equal(main(["--adopt", "--pr", "7"], still.deps), 0, "an unmoved head adopts as before");
});

// #13628: a lease written as `claude:<id>` (no session_) refused every --owner-archived form: the id check wanted
// `session_…` and sameOwner never matched `claude:<id>`. Both spellings now name the one session.
test("#13628: --adopt --owner-archived voids an unprefixed claude:<id> lease, named with or without session_", () => {
  const ID = "01BEw9UKbU7ELPtMss1hYom2";
  for (const named of [ID, `session_${ID}`, `claude:${ID}`, `cloud:session_${ID}`]) {
    const f = fixture(`claude:${ID} until 2026-12-09T03:00Z`);
    assert.equal(main(["--adopt", "--pr", "7", "--owner-archived", named], f.deps), 0, `${named}: ${f.out.join("\n")}`);
    assert.equal(handoffLease(f.deps.get("pulls", 7).json.body).owner, ME);
  }
  const other = fixture(`claude:${ID} until 2026-12-09T03:00Z`);
  assert.equal(main(["--adopt", "--pr", "7", "--owner-archived", "01BEw9UFCNBCPZyGk9PrDEhK"], other.deps), 1, "another session voids nothing");
  assert.deepEqual(other.writes, []);
});

// #13797 part 1: a Cursor body held twice (#13763, #13739): a stale copy above the wrapper and the live one inside it.
const WRAPPED = (inner) => `<!-- CURSOR_AGENT_PR_BODY_BEGIN -->\n${inner}\n<!-- CURSOR_AGENT_PR_BODY_END -->`;
const STALE = "cursor:bc-1 until 2026-12-08T22:39Z", LAPSED = "cursor:bc-1 until 2026-12-09T01:00Z";
const doubled = (outer = body(STALE), inner = body(LAPSED)) => `${outer}\n\n${WRAPPED(inner)}`;

test("#13797: dedupeCursor drops a pre-wrapper copy that repeats the wrapper up to counters; differing copies refuse", () => {
  assert.deepEqual(dedupeCursor(body(LAPSED)), { body: body(LAPSED), dropped: false }, "no wrapper: untouched");
  assert.deepEqual(dedupeCursor(WRAPPED(body(LAPSED))), { body: WRAPPED(body(LAPSED)), dropped: false }, "nothing above the wrapper");
  const preface = `Summary line\n\n${WRAPPED(body(LAPSED))}`;
  assert.deepEqual(dedupeCursor(preface), { body: preface, dropped: false }, "a preface with no handoff block is not a copy");
  assert.deepEqual(dedupeCursor(doubled()), { body: WRAPPED(body(LAPSED)), dropped: true });
  const counters = doubled(body(STALE).replace("head: abc1234", "head: 9f8e7d6").replace("\n", "\n\n"), body(LAPSED));
  assert.equal(dedupeCursor(counters).dropped, true, "a sha, an until-time and a blank line are counters");
  const crlf = doubled().replace(/\n/g, "\r\n");
  assert.equal(dedupeCursor(crlf).dropped, true, "CRLF bodies compare too");
  const ticked = doubled(body(STALE), body(LAPSED).replace("- [ ] **now:** x", "- [x] **now:** x"));
  assert.equal(dedupeCursor(ticked).error, 'the copy above CURSOR_AGENT_PR_BODY_BEGIN differs from the wrapper\'s beyond counters at line 2 (above: "- [ ] **now:** x", wrapper: "- [x] **now:** x"); keep one by hand only on an orchestrator ruling');
  const owner = doubled(body("cursor:bc-1 until 2026-12-08T22:39Z"), body("cloud:session_x until 2026-12-09T01:00Z"));
  const differ = (rest) => `the copy above CURSOR_AGENT_PR_BODY_BEGIN differs from the wrapper's beyond counters at line ${rest}; keep one by hand only on an orchestrator ruling`;
  assert.equal(dedupeCursor(owner).error, differ('7 (above: "owner: cursor:bc-# until #-#-#T#:#Z", wrapper: "owner: cloud:session_x until #-#-#T#:#Z")'), "another owner is not a counter");
  const extra = doubled(`${body(STALE)}\nnote: more`, body(LAPSED));
  assert.equal(dedupeCursor(extra).error, differ('10 (above: "note: more", wrapper: "<end>")'));
});

test("#13797: --adopt on a doubled Cursor body drops the stale copy in its lease PATCH; differing copies refuse with nothing written", () => {
  const f = fixture(LAPSED);
  const read = doubled();
  f.setBody(read);
  const shrinks = [];
  const patch = f.deps.patch;
  f.deps.patch = (kind, n, b, allowShrink, expected) => (shrinks.push(allowShrink), patch(kind, n, b, allowShrink, expected));
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"]);
  const [, , written, expected] = f.writes[0];
  assert.equal(expected, read, "the PATCH is checked against the body GitHub holds");
  assert.deepEqual(shrinks, [true], "the halved body passes the shrink guard only on a dedupe");
  const want = WRAPPED(body("cloud:session_me until 2026-12-09T06:00Z"));
  assert.equal(written.slice(0, want.length), want, "the wrapper copy stays, with the new lease");
  assert.equal(written.match(/^```handoff$/gm).length, 1, "one handoff block left");
  assert.equal(f.out.filter((l) => l === "gh-body: #7 the stale body copy above CURSOR_AGENT_PR_BODY_BEGIN repeats the wrapper's (counters aside): the lease write drops it").length, 1);

  const g = fixture(LAPSED);
  g.setBody(doubled(body(STALE), body(LAPSED).replace("next: push", "next: flip ready")));
  assert.equal(main(["--adopt", "--pr", "7"], g.deps), 1);
  assert.deepEqual(g.writes, []);
  assert.equal(g.out.at(-1), 'gh-body: #7 adoption refused: two ```handoff blocks and the copy above CURSOR_AGENT_PR_BODY_BEGIN differs from the wrapper\'s beyond counters at line 8 (above: "next: push", wrapper: "next: flip ready"); keep one by hand only on an orchestrator ruling. Nothing written.');

  const h = fixture(LAPSED);
  assert.equal(main(["--adopt", "--pr", "7"], h.deps), 0, "a single body is unchanged");
  assert.equal(h.writes[0][3], body(LAPSED));
});

// #14319: Bryce's own `host-out:<host>` label on the Board (#1780) voids that host's live and open leases.
const hostOutEvt = (host, extra = {}) => ({ id: 991, event: "labeled", label: { name: `host-out:${host}` }, actor: { login: "brycejmurrin" },
  performed_via_github_app: null, created_at: "2026-12-09T01:40:00Z", ...extra });
const hostOutReason = (host) => `reason: host-out:${host} set by Bryce 2026-12-09T01:40:00Z (#1780, event 991)`;
const FRESH = new Date(NOW - 5 * 60e3).toISOString();
const ADOPT7 = ["--adopt", "--pr", "7"];

test("#14319: --adopt takes a live or open lease of a host Bryce marked out, his label event on the receipt", () => {
  for (const [host, owner] of [
    ["cursor", "cursor:bc-8 until 2026-12-09T05:00:00Z"], ["cursor", "cursor:bc-8"],
    ["grok", "grok:g1 until 2026-12-09T05:00:00Z"], ["codex", "codex:th_1 until 2026-12-09T05:00:00Z"],
  ]) {
    const f = fixture(owner, { headAt: FRESH, board: [`host-out:${host}`], boardEvents: { events: [hostOutEvt(host)] } });
    assert.equal(main(ADOPT7, f.deps), 0, f.out.join("\n"));
    assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"]);
    assert.equal(f.writes[1][2].split("\n")[1], hostOutReason(host), owner);
    assert.deepEqual(f.boardReads, ["labels 1780", "events 1780"]);
  }
});

test("#14319: an agent's label, a lifted one, another host's and a failed read leave today's rules", () => {
  const owner = "cursor:bc-8 until 2026-12-09T05:00:00Z";
  const events = [hostOutEvt("cursor")];
  const failed = (why) => `gh-body: reading #1780 for host-out:cursor failed (${why}): treated as not set`;
  for (const [name, opts, line] of [
    ["set through the Claude app", { board: ["host-out:cursor"], boardEvents: { events: [hostOutEvt("cursor", { performed_via_github_app: { slug: "claude" } })] } }],
    ["label no longer on the issue", { board: [], boardEvents: { events } }],
    ["another host is out", { board: ["host-out:codex"], boardEvents: { events: [hostOutEvt("codex")] } }],
    ["events unread", { board: ["host-out:cursor"], boardEvents: { error: "HTTP 502" } }, failed("HTTP 502")],
    ["labels unread", { board: { error: "HTTP 403" }, boardEvents: { events } }, failed("HTTP 403")],
  ]) {
    const f = fixture(owner, { headAt: FRESH, ...opts });
    assert.equal(main(ADOPT7, f.deps), 1, name);
    assert.deepEqual(f.writes, [], name);
    assert.equal(f.out.at(-1), `gh-body refused: PR #7 lease is live (owner: ${owner}); the lease runs until 2026-12-09T05:00:00Z and the owner is quiet 5 min, under 60 (non-cloud). Nothing written.`, name);
    assert.deepEqual(f.out.slice(0, -1), line ? [line] : [], name);
  }
  // A Codex lease is adoptable without the switch, and then carries no reason.
  const c = fixture("codex:th_1 until 2026-12-09T05:00:00Z", { headAt: FRESH });
  assert.equal(main(ADOPT7, c.deps), 0);
  assert.ok(!c.writes[1][2].includes("reason:"));
});

test("#14319: a cloud lease is never voided and never reads the Board; hold, land and park labels still refuse", () => {
  const all = ["codex", "cursor", "grok", "cloud"];
  const out = { headAt: FRESH, board: all.map((h) => `host-out:${h}`), boardEvents: { events: all.map((h) => hostOutEvt(h)) } };
  const cloud = fixture("cloud:session_old until 2026-12-09T05:00:00Z", out);
  assert.equal(main(ADOPT7, cloud.deps), 1);
  assert.deepEqual([cloud.writes, cloud.boardReads], [[], []]);
  for (const host of ["cursor", "codex", "grok"]) {
    for (const label of ["hold", "land", "needs-decision", "blocked"]) {
      const f = fixture(`${host}:x1 until 2026-12-09T05:00:00Z`, { ...out, labels: [label] });
      assert.equal(main(ADOPT7, f.deps), 1, `${host} ${label}`);
      assert.deepEqual(f.writes, [], `${host} ${label}`);
    }
    const landing = fixture(`landing ${host}:x1 until 2026-12-09T05:00:00Z`, out);
    assert.equal(main(ADOPT7, landing.deps), 1, `${host} landing`);
    assert.deepEqual(landing.writes, []);
  }
});

test("#14319: --foreign-green under the switch keeps the standing grant's own reason line, which ship-pr matches whole", () => {
  const f = fixture("cursor:bc-8 until 2026-12-09T05:00:00Z", { headAt: FRESH, board: ["host-out:cursor"], boardEvents: { events: [hostOutEvt("cursor")] },
    pr: { draft: true }, checkRuns: [{ name: "unit", status: "completed", conclusion: "success" }] });
  assert.equal(main([...ADOPT7, "--foreign-green"], { ...f.deps, readyGate: () => 0 }), 0, f.out.join("\n"));
  assert.deepEqual(f.writes[1][2].split("\n").slice(1, 3), [`reason: ${FOREIGN_GREEN_REASON}`, hostOutReason("cursor")]);
});
