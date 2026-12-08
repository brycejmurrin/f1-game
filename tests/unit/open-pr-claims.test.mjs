// @doc open-pr scoped-claim shapes (#8471): the three real claim bodies that refused workers on 2026-12-03 read as
// scoped, a bare claim still blocks, releases are unchanged, and a claim whose named PR merged stops blocking.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main as openPr, claimState, claimPrs, claimTags, isScoped, releaseRe, scopedMembers, titleTag } from "../../tools/ci/open-pr.mjs";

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

// #8655: the two claims that made workers route around open-pr, verbatim (footers dropped).
const C7885_A = "claims #7885 — cloud:session_017YzwxzK7DZ5d2GqPdFwS4e — PR A = member 1 (governor one-evaluation shed latch). Members 2–8 stay for later PRs.";
const C7928_A = "claims #7928 PR A (members 1 pin, 4, 6) — cloud:session_017YzwxyUorVzcFAYvn32VE7 — draft PR #7990";
const C7928_B = "claims #7928 PR B (member 3: host deadline re-offer, link() onClose, pairFailReason, sus release + gap counters, NetHandshake.awaitOpen) — cloud:session_017Yzwxyk966t6NgbC63iE5L";

test("#8655 case 1: a claim scoped only in prose (`PR A = member 1`) blocks m1 and no other member", () => {
  assert.ok(isScoped(C7885_A, 7885));
  assert.deepEqual(scopedMembers(C7885_A, 7885), ["1"]);
  assert.equal(claimState([c(C7885_A)], 7885, { member: "m2" }).blocking, null, "m2 opens past the m1 claim (#7885 m2)");
  assert.equal(claimState([c(C7885_A)], 7885).blocking, null, "an unscoped caller is not blocked by a scoped claim (existing rule)");
  assert.equal(claimState([c(C7885_A)], 7885, { member: "1" }).blocking.owner, "cloud:session_017YzwxzK7DZ5d2GqPdFwS4e", "a live claim on the same member still refuses");
  assert.equal(claimState([c(C7885_A)], 7885, { member: "1", mergedTags: new Set(["A"]) }).blocking, null, "…until its PR A (#7993, `(#7885 A)`) merged");
});

test("#8655 case 2: the #7928 PR B claim is m3-scoped; PR A (prose-run paren) blocks until its PR #7990 merged", () => {
  assert.equal(isScoped(C7928_A, 7928), false, "`(members 1 pin, 4, 6)` runs into prose: read conservatively as unscoped");
  assert.deepEqual(scopedMembers(C7928_B, 7928), ["3"]);
  const both = [c(C7928_A), c(C7928_B)];
  assert.ok(claimState(both, 7928, { member: "m9" }).blocking, "PR A live: blocks every member");
  assert.equal(claimState(both, 7928, { member: "m9", merged: new Set([7990]) }).blocking, null, "m9 opens past PR A's merged #7990 and the m3 claim (#7928 m9)");
  assert.equal(claimState(both, 7928, { member: "3" }).blocking.url, "", "a live m3 claim refuses m3");
  assert.equal(claimState(both, 7928, { member: "3", merged: new Set([7990]), mergedTags: new Set(["B"]) }).blocking, null, "PR B merged (#8194 `(#7928 B)`): m3 free");
  assert.equal(claimState(both, 7928, { member: "3", merged: new Set([7990]), mergedTags: new Set(["A"]) }).blocking?.members.join(), "3", "another letter merged: m3 still blocks");
  assert.deepEqual(claimTags(C7928_B, 7928), ["B"]);
  assert.equal(titleTag("phone pad: 20 s host deadline re-offers the same code; sus releases controls (#7928 B)", 7928), "B");
  assert.equal(titleTag("net: peel rtc() (NetRtc) (#7928 m9)", 7928), null);
  assert.equal(titleTag("x (#7885 A)", 7928), null, "another issue's tag");
});

test("#8655: no new shape loosens an unscoped or non-id claim", () => {
  for (const body of ["claims #7 — cloud:A — PR A is next", "claims #7 — cloud:A (members remaining)", "claims #7 — cloud:A\nPR A = member 1 on a later line"]) {
    assert.equal(claimState([c(body)], 7, { member: "2" }).blocking?.owner, "cloud:A", body);
  }
  assert.equal(claimState([c("claims #7 — cloud:A — PR A is next")], 7, { mergedTags: new Set(["A"]) }).blocking, null, "a merged lettered PR voids even an unscoped claim");
});

test("#8655 review: ranges and run-on prose never narrow a claim; several `PR X = mN` clauses all count", () => {
  for (const body of [
    "claims #5 — cloud:A (members 1–8, one carve per PR)",
    "claims #5 — cloud:A (member 3 and the rest of the issue)",
    "claims #5 — cloud:A — PR A = members 1–8",
    "claims #5 — cloud:A — PR A = members 1-8",
    "claims #5 — cloud:A — PR A = member 3 and the rest",
  ]) assert.equal(claimState([c(body)], 5, { member: "2" }).blocking?.owner, "cloud:A", body);
  const two = "claims #5 — cloud:A — PR A = m1, then PR B = m2.";
  assert.deepEqual(scopedMembers(two, 5), ["1", "2"]);
  assert.equal(claimState([c(two)], 5, { member: "2" }).blocking?.owner, "cloud:A");
  assert.equal(claimState([c(two)], 5, { member: "3" }).blocking, null);
});

test("#8655 review: lettered tags come from the claim line only; a numbered PR outranks the claim's letter", () => {
  assert.deepEqual(claimTags("claims #5 — cloud:A\n\nbuilds on PR A", 5), []);
  assert.deepEqual(claimTags("claims #5 — cloud:A — PR A-1 first", 5), []);
  const mixed = "claims #5 — cloud:A — PR B\n\nPR #12";
  assert.ok(claimState([c(mixed)], 5, { mergedTags: new Set(["B"]) }).blocking, "its own PR #12 unmerged: live, whatever B's tag says");
  assert.equal(claimState([c(mixed)], 5, { merged: new Set([12]) }).blocking, null, "PR #12 merged: voided (#7990 carries no `(#7928 A)` tag)");
});

test("open-pr reads the timeline only when a claim names a lettered PR, and opens m9 past #7928's merged PR B", () => {
  const calls = [];
  const call = (p, o = {}) => {
    calls.push([o.method || "GET", p]);
    if (/^issues\/\d+$/.test(p)) return { json: { labels: [{ name: "claimed" }] } };
    if (p.startsWith("issues/7928/comments?")) return { json: [{ body: C7928_B, html_url: "c/b" }] };
    if (p.startsWith("issues/7928/timeline?")) return { json: [
      { event: "cross-referenced", source: { issue: { html_url: "https://github.com/someone/fork/pull/1", title: "x (#7928 C)", pull_request: { merged_at: "2026-12-02T00:00:00Z" } } } },
      { event: "cross-referenced", source: { issue: { html_url: "https://github.com/brycejmurrin/f1-game/pull/8194", title: "phone pad (#7928 B)", pull_request: { merged_at: "2026-12-02T12:36:15Z" } } } },
    ] };
    if (p === "pulls") return { json: { number: 99, html_url: "u/99", labels: [] } };
    return { json: [] };
  };
  const out = [];
  const rc = openPr(["--issue", "7928", "--member", "3", "--title", "T", "--body-file", "b"], { call, branchOf: () => "claude/x", readFile: () => "Refs #7928", env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => out.push(l) });
  assert.equal(rc, 0, out.join("\n"));
  assert.ok(out.some((l) => /voided by merged PR B/.test(l)), out.join("\n"));
  assert.ok(calls.some(([, p]) => p.startsWith("issues/7928/timeline?")));
  // Another repo's merged `(#7928 C)` PR voids nothing: a `PR C` claim still refuses.
  const callC = (p, o) => (p.startsWith("issues/7928/comments?") ? { json: [{ body: "claims #7928 — cloud:OTHER — PR C", html_url: "c/c" }] } : call(p, o));
  const outC = [];
  assert.equal(openPr(["--issue", "7928", "--title", "T", "--body-file", "b"], { call: callC, branchOf: () => "claude/x", readFile: () => "Refs #7928", env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => outC.push(l) }), 1, outC.join("\n"));
});

// #9170: member text before the dash. Verbatim bodies of c7476812153 (#7927) and c7476424384 (#7923).
const C7927 = "claims #7927 m4b remainder (tuner latches) — cursor:bc-43d093c8-4c11-5b17-86dc-c01063687a7b";
const C7923 = "claims #7923 m8 appearance-studio-ui.js deps bag — cursor:bc-0a572c13-ac49-51f8-bcec-442c6e7eb180";
test("a claim with member text before the dash names its owner and scopes to its leading member (#9170)", () => {
  const s = claimState([c(C7923)], 7923);
  assert.equal(s.blocking, null, "scoped: blocks no unscoped caller");
  assert.equal(s.live[0].owner, "cursor:bc-0a572c13-ac49-51f8-bcec-442c6e7eb180");
  assert.deepEqual(s.live[0].members, ["8"]);
  assert.equal(claimState([c(C7923)], 7923, { member: "m17" }).blocking, null, "m17 opens past the m8 claim (#9169)");
  assert.equal(claimState([c(C7923)], 7923, { member: "m8" }).blocking.owner, "cursor:bc-0a572c13-ac49-51f8-bcec-442c6e7eb180");
  const r = claimState([c(C7923), c("releases #7923 — cursor:bc-0a572c13-ac49-51f8-bcec-442c6e7eb180")], 7923, { member: "m8" });
  assert.deepEqual([r.blocking, r.live.length, r.released.map((x) => x.owner)], [null, 0, ["cursor:bc-0a572c13-ac49-51f8-bcec-442c6e7eb180"]], "a by-owner release voids it");
  const t = claimState([c(C7927)], 7927, { member: "4" });
  assert.deepEqual([t.blocking?.owner, t.blocking?.members], ["cursor:bc-43d093c8-4c11-5b17-86dc-c01063687a7b", ["4"]], "m4b is a sub-member of m4");
  assert.equal(claimState([c(C7927)], 7927, { member: "5" }).blocking, null);
});

test("lead text that is not a member token still blocks, now under its real owner (#9170)", () => {
  for (const body of ["claims #7 remainder of the batch — cursor:bc-1", "claims #7 mobile HUD — cursor:bc-1", "claims #7 m4-m6 sweep — cursor:bc-1"]) {
    const s = claimState([c(body)], 7);
    assert.equal(s.blocking?.owner, "cursor:bc-1", body);
  }
  assert.equal(claimState([c("claims #7 m3 carve — claim hygiene")], 7).blocking.owner, "?", "no <host>:<id> after the dash: no owner, unscoped");
  assert.equal(claimState([c("claims #7 — cloud:A")], 7).blocking.owner, "cloud:A", "the canonical form is unchanged");
});

test("a claim-line `(item k: …)` scopes like `(member k: …)` (#8977 c7477802309)", () => {
  const body = "claims #8977 — cursor:bc-1 (item 1: Race Setup BACK button)";
  const s = claimState([c(body)], 8977);
  assert.deepEqual([s.blocking, s.live[0].members], [null, ["1"]]);
  assert.equal(claimState([c(body)], 8977, { member: "1" }).blocking.owner, "cursor:bc-1");
  assert.equal(claimState([c("claims #8977 — cursor:bc-1 (items 1–4 and the rest)")], 8977).blocking.owner, "cursor:bc-1", "a range still blocks");
});
