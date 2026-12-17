// @doc claim.mjs (retro #13082 C script #1): one call claims an issue — reads the claims and open PRs first, refuses an
// older claim, a PR, a closed issue or another open PR closing it with nothing written, else posts the claim comment
// and the claimed label (each skipped when already done).
import { test } from "node:test";
import assert from "node:assert/strict";
import { main as claim } from "../../tools/ci/claim.mjs";
import { withFooter } from "../../tools/ci/lib/write-guard.mjs";

const fixture = ({ issue = { labels: [], state: "open" }, comments = [], pulls = [] } = {}) => {
  const calls = [], posts = [];
  const call = (p, o = {}) => {
    calls.push(`${o.method || "GET"} ${p.split("?")[0]}`);
    if (o.method === "POST") { posts.push([p, o.body]); return { json: {} }; }
    if (p === "issues/42") return { json: issue };
    if (p.startsWith("issues/42/comments")) return { json: comments };
    if (p.startsWith("pulls?state=open")) return { json: pulls };
    return { json: [] };
  };
  return { calls, posts, call };
};
const run = (argv, f, extra = {}) => {
  const out = [];
  const code = claim(argv, { call: f.call, branchOf: () => "claude/x", env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => out.push(l), ...extra });
  return { code, out: out.join("\n") };
};

test("a fresh claim: reads issue, comments, open PRs, then posts the claim comment and the claimed label", () => {
  const f = fixture();
  const { code, out } = run(["42"], f);
  assert.equal(code, 0, out);
  assert.deepEqual(f.calls, ["GET issues/42", "GET issues/42/comments", "GET pulls", "POST issues/42/comments", "POST issues/42/labels"]);
  assert.equal(f.posts[0][1].body, withFooter("claims #42 — cloud:session_A", "claude"), "the claim line plus the host footer");
  assert.deepEqual(f.posts[1][1], { labels: ["claimed"] });
});

test("--issue, #n and --member: same route; the member scope lands on the comment", () => {
  for (const argv of [["--issue", "42"], ["#42"]]) assert.equal(run(argv, fixture()).code, 0, argv.join(" "));
  const f = fixture();
  assert.equal(run(["42", "--member", "m3"], f).code, 0);
  assert.equal(f.posts[0][1].body, withFooter("claims #42 — cloud:session_A\n\nScope: m3 only", "claude"));
});

test("already this owner's claim and label: no write", () => {
  const f = fixture({ issue: { labels: [{ name: "claimed" }], state: "open" }, comments: [{ body: "claims #42 — cloud:session_A", html_url: "u" }] });
  const { code, out } = run(["42"], f);
  assert.equal(code, 0, out);
  assert.deepEqual(f.posts, []);
  assert.equal(out.split("\n")[0], "claim: #42 is already claimed by this owner u (no second comment)");
});

test("refusals write nothing: an older claim, a PR, a closed issue, another branch's open PR closing it", () => {
  const cases = [
    [{ comments: [{ body: "claims #42 — cloud:session_B", html_url: "u" }] }, "claim refused: #42 was claimed first by cloud:session_B u — an older claim wins: stand down (steward §Lane 1); nothing opened"],
    [{ issue: { labels: [], state: "open", pull_request: {} } }, "claim refused: #42 is a PR — adopt it: node tools/ci/gh-body.mjs --adopt --pr 42 --lease 4h"],
    [{ issue: { labels: [], state: "closed" } }, "claim refused: #42 is closed — nothing to claim (reopen it only with evidence it is not fixed)"],
    [{ pulls: [{ number: 7, head: { ref: "cursor/y" }, body: "Closes #42", html_url: "u/7" }] }, "claim refused: #42 already has open PR #7 (cursor/y) closing it u/7 — adopt that PR (gh-body.mjs --adopt --pr 7 --lease 4h), never a second one; nothing written"],
  ];
  for (const [fx, want] of cases) {
    const f = fixture(fx);
    const { code, out } = run(["42"], f);
    assert.equal(code, 1, out);
    assert.equal(out.split("\n").at(-1), want);
    assert.deepEqual(f.posts, [], out);
  }
});

test("this branch's own open PR, a released claim and a scoped claim on another member do not refuse", () => {
  assert.equal(run(["42"], fixture({ pulls: [{ number: 7, head: { ref: "claude/x" }, body: "Closes #42" }] })).code, 0);
  assert.equal(run(["42"], fixture({ comments: [{ body: "claims #42 — cloud:session_B" }, { body: "releases #42" }] })).code, 0);
  assert.equal(run(["42", "--member", "2"], fixture({ comments: [{ body: "claims #42 — cloud:session_B (scope: m5 only)" }] })).code, 0);
});

test("--dry-run writes nothing; usage errors and no owner reach no API", () => {
  const f = fixture();
  const { code, out } = run(["42", "--dry-run"], f);
  assert.equal(code, 0);
  assert.deepEqual(f.posts, []);
  assert.deepEqual(out.split("\n"), ["claim --dry-run: would add claim comment on #42", "claim --dry-run: would add label claimed on #42",
    "claim: #42 is yours (cloud:session_A); next: edit, commit, push, then open-pr.mjs --issue 42 (it reuses this claim)"]);
  const g = fixture();
  for (const argv of [[], ["x"], ["42", "--issue", "43"], ["42", "--member", "x"], ["42", "--footer", "nope"], ["42", "--bogus"]])
    assert.equal(run(argv, g).code, 1, argv.join(" "));
  assert.equal(run(["42"], g, { env: {} }).code, 1, "no session id and no --owner");
  assert.deepEqual(g.calls, []);
  assert.equal(run(["42", "--owner", "cursor:bc-1"], fixture(), { env: {} }).code, 0);
});
