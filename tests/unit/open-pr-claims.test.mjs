// @doc open-pr scoped-claim shapes (#8471): the three real claim bodies that refused workers on 2026-12-03 read as
// scoped, a bare claim still blocks, releases are unchanged, and a claim whose named PR merged stops blocking.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main as openPr, claimState, claimPrs, isScoped, releaseRe } from "../../tools/ci/open-pr.mjs";

const c = (body, url = "") => ({ body, html_url: url });
const owners = (s) => [s.blocking?.owner ?? null, s.scoped.map((x) => x.owner), s.released.map((x) => x.owner)];

// Verbatim shapes from #8471 (the session ids shortened).
const REAL = [
  [7883, "claims #7883 — cloud:session_A (PR A: R2, R4, R5, R6)"],
  [7883, "claims #7883 — cloud:session_B (pick R7 then R10 only: the HUD readers)"],
  [7930, "claims #7930 — cloud:session_C (scope: remaining m5 readers — tracks.js and hud.js)"],
];

test("the three real scoped-claim shapes from #8471 block no other member", () => {
  for (const [n, body] of REAL) {
    assert.ok(isScoped(body, n), body);
    const s = claimState([c(body, "u")], n);
    assert.equal(s.blocking, null, body);
    assert.equal(s.scoped.length, 1, body);
  }
  assert.deepEqual(owners(claimState(REAL.filter(([n]) => n === 7883).map(([, b]) => c(b)), 7883)), [null, ["cloud:session_A", "cloud:session_B"], []]);
});

test("widened ids and joiners: R/m/member/pick prefixes; then , and & + /", () => {
  for (const t of ["pick R7 then R10 only", "R2, R4 and R5 only", "m1 + m3 only", "picks 2/4 only", "member 3 then member 5 only", "pick 8 only"]) {
    assert.ok(isScoped(`claims #7 — x:A\n${t}`, 7), t);
  }
});

test("a bare claim, a member without `only`, and a non-scope parenthetical still block", () => {
  for (const body of [
    "claims #7 — cloud:A",
    "claims #7 — cloud:A (posted by grok:DAD)",
    "claims #7 — cloud:A (remaining members m1, m3)",
    "claims #7 — x:A\nScope: member 1 (tracks.js carves), one carve per PR",
    "claims #7 — x:A\n\nnote (scope: on a later line is prose, not the claim line)",
    "claims #7 — x:A (scope: )",
  ]) assert.equal(claimState([c(body)], 7).blocking?.owner.split(" ")[0], body.match(/— (\S+)/)[1], body);
});

test("release semantics unchanged across the new shapes", () => {
  const scoped = REAL[0][1];
  assert.deepEqual(owners(claimState([c("claims #7883 — cloud:Z"), c(scoped), c("releases #7883")], 7883)), [null, [], ["cloud:session_A", "cloud:Z"]], "a bare release voids every earlier claim, scoped ones included");
  assert.deepEqual(owners(claimState([c("claims #7883 — cloud:Z"), c(scoped), c("releases #7883 — cloud:Z")], 7883)), [null, ["cloud:session_A"], ["cloud:Z"]], "an owner-named release voids only that owner");
});

test("a claim naming PR #n stops blocking once the caller says every named PR merged; pure without `merged`", () => {
  const body = "claims #9 — cloud:A\n\nPR #8043";
  assert.deepEqual(claimPrs("PR #1 and PR #22, not #3 or PR A"), [1, 22]);
  assert.equal(claimState([c(body)], 9).blocking.owner, "cloud:A", "no merged set: unchanged");
  assert.equal(claimState([c(body)], 9, { merged: new Set([1]) }).blocking.owner, "cloud:A", "another PR merged: still blocks");
  const s = claimState([c(body)], 9, { merged: new Set([8043]) });
  assert.equal(s.blocking, null);
  assert.deepEqual(s.released.map((x) => x.merged), [[8043]]);
  assert.equal(claimState([c("claims #9 — cloud:A PR #1, PR #2")], 9, { merged: new Set([1]) }).blocking.owner, "cloud:A", "every named PR must be merged");
  assert.equal(claimState([c("claims #9 — cloud:A")], 9, { merged: new Set([1]) }).blocking.owner, "cloud:A", "a claim naming no PR is never voided");
});

test("open-pr reads the PRs a claim names and opens past one that merged", () => {
  const calls = [];
  const call = (p, o = {}) => {
    calls.push([o.method || "GET", p]);
    if (/^issues\/\d+$/.test(p)) return { json: { labels: [{ name: "claimed" }] } };
    if (p.startsWith("issues/42/comments?")) return { json: [{ body: "claims #42 — cloud:OTHER\n\nPR #8043", html_url: "c/1" }] };
    if (p === "pulls/8043") return { json: { number: 8043, merged_at: "2026-12-03T10:00:00Z" } };
    if (p === "pulls") return { json: { number: 99, html_url: "u/99", labels: [] } };
    return { json: [] };
  };
  const out = [];
  const rc = openPr(["--issue", "42", "--title", "T", "--body-file", "b"], { call, branchOf: () => "claude/x", readFile: () => "Closes #42", env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => out.push(l) });
  assert.equal(rc, 0, out.join("\n"));
  assert.ok(out.some((l) => /cloud:OTHER c\/1 was voided by merged PR #8043/.test(l)), out.join("\n"));
  assert.deepEqual(calls.filter(([m]) => m === "POST").map(([, p]) => p), ["pulls", "issues/99/labels", "issues/42/comments"]);
});

// #8584: a release reason after the dash is not an owner (`releases #8343 — claim hygiene` refused #8591).
test("open-pr releaseRe: only a <host>:<id> after the dash names an owner; any other text is a reason (bare release)", () => {
  assert.equal(releaseRe(8343).exec("releases #8343 — claim hygiene")[1], undefined);
  assert.equal(releaseRe(8343).exec("releases #8343 — cloud:session_A")[1], "cloud:session_A");
  assert.equal(releaseRe(8343).exec("releases #8343 — cursor:bc-12, superseded")[1], "cursor:bc-12");
  const s = claimState([c("claims #8343 — cloud:session_A"), c("releases #8343 — claim hygiene")], 8343);
  assert.equal(s.blocking, null, "the #8591 refusal: a reason-only release voids the earlier claim");
  assert.equal(claimState([c("claims #8343 — cloud:session_A"), c("releases #8343 — cloud:session_B")], 8343).blocking.owner, "cloud:session_A");
});
