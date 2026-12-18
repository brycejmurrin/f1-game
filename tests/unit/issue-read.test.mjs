// issue-read.mjs (#13553 I1): one call prints an issue or PR's title, labels, body, the newest claim line and at most
// 5 comments, newest last. No network: `api` is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { main, claimLine, clip, render } from "../../tools/ci/issue-read.mjs";
import { FOOTER } from "../../tools/ci/lib/write-guard.mjs";

const comment = (i, body, login = "bot") => ({ id: i, user: { login }, created_at: `2026-12-1${i % 10}T0${i % 10}:00:00Z`, body });
const COMMENTS = [
  comment(1, "claims #42 — cloud:session_A" + FOOTER),
  comment(2, "first note"), comment(3, "second note"), comment(4, "third note"),
  comment(5, "releases #42 — cloud:session_A — parked"), comment(6, "fifth note"), comment(7, "newest note" + FOOTER),
];
const ISSUE = { number: 42, title: "Batch: reads ", state: "open", labels: [{ name: "ready" }, { name: "area:tooling" }], body: "Do the thing.", user: { login: "b" }, html_url: "u/42" };

const rig = (issue = ISSUE, comments = COMMENTS, fail = () => false) => {
  const calls = [], out = [];
  const api = (p) => {
    calls.push(p);
    if (fail(p)) return { error: "HTTP 404" };
    if (p === "issues/42") return { json: issue };
    if (p.startsWith("issues/42/comments")) return { json: p.includes("page=1") ? comments : [] };
    return { error: "HTTP 404" };
  };
  return { calls, out, run: (argv) => main(argv, { api, log: (l) => out.push(l) }) };
};

test("prints title, labels, the newest claim/release line and the last 5 comments, newest last, footers dropped", () => {
  const r = rig();
  assert.equal(r.run(["42"]), 0);
  assert.deepEqual(r.out.slice(0, 4).map((l) => l.split(" (")[0]), [
    "#42 issue open — Batch: reads", "labels: ready, area:tooling", "author: b · updated - · u/42",
    "claim: releases #42 — cloud:session_A — parked",
  ], "the claim line is the newest claims/releases comment");
  assert.deepEqual(r.out.slice(4), [
    "", "## Body", "Do the thing.", "", "## Comments (last 5 of 7, newest last)",
    "", "### bot · 2026-12-13T03:00 · id 3", "second note", "", "### bot · 2026-12-14T04:00 · id 4", "third note",
    "", "### bot · 2026-12-15T05:00 · id 5", "releases #42 — cloud:session_A — parked",
    "", "### bot · 2026-12-16T06:00 · id 6", "fifth note", "", "### bot · 2026-12-17T07:00 · id 7", "newest note",
  ], "older comments cut, footers dropped, newest last");
  assert.deepEqual(r.calls.filter((p) => !p.includes("comments")), ["issues/42"], "one issue read; no write");
});

test("a PR reads as PR with its merged state; no claim reads none; --comments bounds the tail", () => {
  const pr = { ...ISSUE, state: "closed", pull_request: { merged_at: "2026-12-17T00:00:00Z" } };
  const r = rig(pr, [comment(1, "a"), comment(2, "b")]);
  assert.equal(r.run(["#42", "--comments", "1"]), 0);
  assert.equal(r.out[0], "#42 PR closed:merged — Batch: reads");
  assert.equal(r.out[3], "claim: none");
  assert.equal(r.out.filter((l) => l.startsWith("### ")).length, 1);
  assert.equal(r.out.at(-1), "b");
});

test("usage and API errors: no number exits 1, a bound out of range exits 1, a failed read exits 3", () => {
  assert.equal(rig().run([]), 1);
  assert.equal(rig().run(["42", "--comments", "99"]), 1);
  assert.equal(rig(ISSUE, COMMENTS, (p) => p === "issues/42").run(["42"]), 3);
  assert.equal(rig(ISSUE, COMMENTS, (p) => p.includes("comments")).run(["42"]), 3);
});

test("clip and claimLine are bounded and pick the newest match", () => {
  assert.equal(clip("abcdef", 3), "abc\n… (3 more chars)");
  assert.equal(clip("ab  \n", 3), "ab");
  assert.equal(claimLine([comment(1, "claims #9 — x:1"), comment(2, "claims #10 — y:2")], 9).split(" (")[0], "claims #9 — x:1");
  assert.equal(claimLine([comment(1, "note: claims #9 later")], 9), null);
  assert.equal(render(9, { title: "t", body: "x".repeat(50) }, [], { bodyMax: 10 })[6], "xxxxxxxxxx\n… (40 more chars)");
});
