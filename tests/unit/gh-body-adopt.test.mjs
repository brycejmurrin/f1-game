// @doc gh-body --adopt (#9591 m3): a lapsed, released or Codex-held lease is adopted with one checked PATCH and one adopt comment; a live lease refuses and writes nothing. Fixture API only.
import test from "node:test";
import assert from "node:assert/strict";
import { main, adoptCheck } from "../../tools/ci/gh-body.mjs";
import { ADOPT_RE } from "../../tools/ci/lib/gh-rows.mjs";
import { FOOTER } from "../../tools/ci/lib/write-guard.mjs";

const NOW = Date.parse("2026-12-09T02:00:00Z");
const ME = "cloud:session_me";
const body = (owner) => ["## Plan", "- [ ] **now:** x", "- [ ] land: y", "## Hand-off", "```handoff", "head: abc1234", `owner: ${owner}`, "next: push", "```"].join("\n");

function fixture(owner, { labels = [], comments = [], state = "open", conflict = false, postError = false, persist = false } = {}) {
  let saved = body(owner);
  const writes = [], out = [];
  let head = "feedc0de1122";
  return {
    writes, out, comments,
    changeHead: (sha) => { head = sha; },
    deps: {
      get: (kind, n) => ({ json: { number: Number(n), state, body: saved, labels: labels.map((name) => ({ name })), head: { sha: head } } }),
      patch: (kind, n, b, allowShrink, expected) => {
        writes.push(["PATCH", `${kind}/${n}`, b, expected]);
        if (conflict) return { error: "body changed", bodyConflict: true };
        saved = b; return { json: {} };
      },
      comments: () => ({ json: comments }),
      post: (n, b) => {
        writes.push(["POST", `issues/${n}/comments`, b]);
        if (!postError || persist) comments.push({ body: b, created_at: "2026-12-09T02:01:00Z" });
        return postError ? { error: "response lost" } : { json: {} };
      },
      log: (l) => out.push(l), now: () => NOW, self: () => ME,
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
  assert.deepEqual(live.out, ["gh-body refused: PR #7 lease is live (owner: cloud:session_old until 2026-12-09T03:00Z); the lease runs until 2026-12-09T03:00Z. Nothing written."]);
  const moved = fixture("none", { conflict: true });
  assert.equal(main(["--adopt", "--pr", "7"], moved.deps), 3);
  assert.deepEqual(moved.writes.map((w) => w[0]), ["PATCH"], "a refused PATCH posts no adopt comment");
  const mine = fixture("cloud:session_me until 2026-12-09T03:00Z");
  assert.equal(main(["--adopt", "--pr", "7"], mine.deps), 0);
  assert.deepEqual([mine.writes, mine.out], [[], ["gh-body: PR #7 is already yours (live); renew with --pr 7 --lease 4h --head"]]);
});


test("a missing receipt after a saved lease retries only the comment", () => {
  const release = { body: "releases PR #7", created_at: "2026-12-09T01:30:00Z" };
  const f = fixture("released cloud:session_old", { comments: [release], postError: true });
  const argv = ["--adopt", "--pr", "7"];
  assert.equal(main(argv, f.deps), 3);
  const originalPost = f.deps.post;
  f.deps.post = (n, b) => {
    originalPost(n, b);
    return { json: {} };
  };
  assert.equal(main(argv, f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map(([method]) => method), ["PATCH", "POST", "POST"]);
  assert.equal(f.writes[1][2], f.writes[2][2], "retries the same receipt");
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
    const f = fixture("none", { postError: true });
    const argv = ["--adopt", "--pr", "7"];
    assert.equal(main(argv, f.deps), 3);
    change(f);
    assert.equal(main(argv, f.deps), 3);
    assert.deepEqual(f.writes.map(([method]) => method), ["PATCH", "POST"]);
  }
  const f = fixture("cloud:session_me until 2026-12-09T03:00Z",
    { comments: [{ body: "releases PR #7", created_at: "2026-12-09T01:30:00Z" }] });
  assert.equal(main(["--adopt", "--pr", "7"], f.deps), 3);
  assert.deepEqual(f.writes, []);
});
