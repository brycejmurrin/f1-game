// @doc open-pr scoped-claim shapes (#8471): the three real claim bodies that refused workers on 2026-12-03 read as
// scoped, a bare claim still blocks, releases are unchanged, and a claim whose named PR merged stops blocking.
// #9589: --body-init keeps the PR template's pinned headings and fills head/owner/Closes; the call sequence with and
// without an issue (--no-issue).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { main as openPr, TEMPLATE, TEMPLATE_HEADINGS, fillBody, headings, initBody, namedIssues, claimState, claimPrs, launchingHost, pendingLaunch, claimTags, isScoped, releaseRe, scopedMembers, titleTag } from "../../tools/ci/open-pr.mjs";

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

// #13442 m3: no --lane infers the lane from the branch prefix; claude/ (and anything else) stays lane:claude.
test("open-pr with no --lane labels lane:cursor on cursor/, lane:codex on codex/, lane:antigravity on antigravity/, lane:claude on claude/", () => {
  for (const [branch, lane] of [["cursor/x", "lane:cursor"], ["codex/x", "lane:codex"], ["antigravity/x", "lane:antigravity"], ["claude/x", "lane:claude"]]) {
    const posts = [];
    const call = (p, o = {}) => {
      if (o.method === "POST") posts.push([p, o.body]);
      if (/^issues\/\d+$/.test(p)) return { json: { labels: [] } };
      if (p === "pulls") return { json: { number: 99, html_url: "u/99", labels: [] } };
      return { json: [] };
    };
    const out = [];
    const rc = openPr(["--issue", "42", "--title", "T", "--body-file", "b"], { call, branchOf: () => branch, readFile: () => "Closes #42", env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => out.push(l) });
    assert.equal(rc, 0, `${branch}: ${out.join("\n")}`);
    const labelled = posts.filter(([p]) => p === "issues/99/labels").flatMap(([, b]) => b.labels);
    assert.deepEqual(labelled, [lane], `${branch} → ${lane}`);
  }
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

// #9589 m1/m2: --body-init and --no-issue. Lines are compared whole (behaviour), not by pattern.
const TPL = fs.readFileSync(TEMPLATE, "utf8");
const NOW = Date.parse("2026-12-09T01:00:00Z");
const BCTX = { issue: "42", head: "0123456789abcdef", owner: "cloud:session_A", now: NOW };
const LEASE = "owner: cloud:session_A until 2026-12-09T05:00Z";
/** The body's first line starting with `key`, or null. */
const lineOf = (body, key) => String(body).split("\n").find((l) => l.startsWith(key)) ?? null;
/** Lines the body has that the template lacks, in order. */
const addedTo = (base, body) => { const had = new Set(base.split("\n")); return body.split("\n").filter((l) => !had.has(l)); };

test("the PR template's headings are the ones open-pr pins (edit TEMPLATE_HEADINGS with the template)", () => {
  assert.deepEqual(headings(TPL), TEMPLATE_HEADINGS);
  assert.deepEqual(TEMPLATE_HEADINGS, ["Goal", "Plan", "Verified / Not run", "Hand-off", "Locale checklist"]);
});

test("--body-init body: the template's headings plus exactly Closes under Goal, head:, owner: … until now+4h", () => {
  const { body, error } = initBody(TPL, BCTX);
  assert.equal(error, undefined);
  assert.deepEqual(headings(body), TEMPLATE_HEADINGS);
  assert.deepEqual(addedTo(TPL, body), ["Closes #42", "head: 01234567", LEASE]);
  assert.deepEqual(addedTo(body, TPL).filter((l) => !l.startsWith("head: <") && !l.startsWith("owner: <")), ["- [ ]"],
    "besides the two filled placeholders, the blank Plan item (gh-body cannot address it) is the one line dropped");
  const ls = body.split("\n");
  assert.equal(ls[ls.indexOf("## Goal") + 1], "Closes #42");
  assert.equal(lineOf(body, "- [ ] land:"), "- [ ] land: add the `land` label once ready-gate exits 0");
  assert.deepEqual(addedTo(TPL, initBody(TPL, { ...BCTX, issue: null }).body), ["head: 01234567", LEASE], "no issue: no Closes");
});

test("initBody refuses a template whose headings or Hand-off placeholders changed", () => {
  const err = (t) => String(initBody(t, BCTX).error || "").split(":")[0];
  assert.equal(err(TPL.replace("## Verified / Not run", "## Evidence")), `${TEMPLATE} headings [Goal, Plan, Evidence, Hand-off, Locale checklist] differ from open-pr's TEMPLATE_HEADINGS [Goal, Plan, Verified / Not run, Hand-off, Locale checklist]`);
  assert.equal(err(TPL.slice(0, TPL.indexOf("## Locale checklist"))).endsWith("differ from open-pr's TEMPLATE_HEADINGS [Goal, Plan, Verified / Not run, Hand-off, Locale checklist]"), true);
  assert.equal(initBody(TPL.replace("head: <sha>", "head:"), BCTX).error, `${TEMPLATE} has no Hand-off \`head: <sha>\` / \`owner: <…>\` placeholder to fill`);
});

test("fillBody fills only the placeholders a body still has", () => {
  const own = "## Goal\nRefs #42\n```handoff\nhead: deadbeef\nowner: <host>:<id> until <t>\nnext: x\n```\n";
  assert.equal(fillBody(own, BCTX), own.replace("owner: <host>:<id> until <t>", LEASE), "head: kept, owner filled, no Closes added");
  assert.equal(fillBody(own, {}), own, "no values: unchanged");
});

const fixture = () => {
  const calls = [];
  const call = (p, o = {}) => {
    calls.push(`${o.method || "GET"} ${p.split("?")[0]}`);
    if (p === "pulls") return { json: { number: 99, html_url: "u/99", labels: [] } };
    if (p === "issues/42") return { json: { labels: [] } };
    return { json: [] };
  };
  return { calls, call };
};
const runOpen = (argv, f, extra = {}) => {
  const out = [];
  const code = openPr(argv, { call: f.call, branchOf: () => "claude/x", headOf: () => "0123456789abcdef", readTemplate: () => TPL,
    readFile: () => "Closes #42", now: NOW, env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" }, log: (l) => out.push(l), ...extra });
  return { code, out };
};

test("call sequence with an issue: read the claim, find no PR, no other PR closing the issue (#10649), open, lane label, claim comment, claimed label", () => {
  const f = fixture();
  assert.equal(runOpen(["--issue", "42", "--title", "T"], f).code, 0);
  assert.deepEqual(f.calls, ["GET issues/42", "GET issues/42/comments", "GET pulls", "GET pulls", "POST pulls", "POST issues/99/labels", "POST issues/42/comments", "POST issues/42/labels"]);
});

test("call sequence with no issue (--no-issue, or no --issue): find no PR, open, lane label; no claim", () => {
  for (const argv of [["--no-issue", "--title", "T"], ["--title", "T"], ["--no-issue", "--title", "T", "--body-file", "b"]]) {
    const f = fixture();
    const { code, out } = runOpen(argv, f, { readFile: () => "no issue named" });
    assert.equal(code, 0, out.join("\n"));
    assert.deepEqual(f.calls, ["GET pulls", "POST pulls", "POST issues/99/labels"], argv.join(" "));
    assert.equal(out[0], "open-pr: no issue: the draft PR and its lane label only; no claim (#9589 m2)");
  }
  const f = fixture();
  assert.equal(runOpen(["--no-issue", "--issue", "42", "--title", "T"], f).code, 1);
  assert.equal(runOpen(["--no-issue", "--member", "3", "--title", "T"], f).code, 1);
  assert.equal(runOpen(["--issue", "42", "--body-init", "--body-file", "b", "--title", "T"], f).code, 1);
  assert.deepEqual(f.calls, [], "usage refusals reach no API");
});

// #16210 m2 (retro #16195 row 3): #16187 and #16192 opened with --no-issue on issues other sessions had claimed.
test("--no-issue refuses a body naming a claimed issue or one another open PR names; tracking, own and free pass (#16210)", () => {
  const go = ({ body = "Refs #42", issue = {}, comments = [], open = [], mine = [], fail = null }) => {
    const posts = [];
    const call = (p, o = {}) => {
      if (o.method === "POST") { posts.push(p); return { json: p === "pulls" ? { number: 99, html_url: "u/99", labels: [] } : {} }; }
      if (fail && p.startsWith(fail) && !p.includes("head=")) return { error: "HTTP 502" };
      if (p === "issues/40") return { json: { labels: ["tracking"], state: "open" } };
      if (p === "issues/42") return issue.error ? issue : { json: { labels: [], state: "open", ...issue } };
      if (p.startsWith("issues/42/comments")) return { json: comments };
      if (p.startsWith("pulls?")) return { json: p.includes("head=") ? mine : open };
      return { json: [] };
    };
    const { code, out } = runOpen(["--no-issue", "--title", "T", "--body-file", "b"], { call }, { readFile: () => body });
    return { code, posts, out: out.join("\n") };
  };
  const theirs = [c("claims #42 — cloud:session_B", "c/1")], opened = ["pulls", "issues/99/labels"];
  const other = (body, ref = "antigravity/y") => [{ number: 7, html_url: "u/7", head: { ref }, body }];
  const refused = (o, why) => { const r = go(o); assert.deepEqual([r.code, r.posts], [1, []], `${why}: ${r.out}`); return r.out; };
  const passes = (o, why) => { const r = go(o); assert.deepEqual([r.code, r.posts], [0, opened], `${why}: ${r.out}`); };

  assert.match(refused({ comments: theirs }, "Refs"), /#42 was claimed first by cloud:session_B c\/1/);
  refused({ comments: theirs, body: "Closes #42" }, "Closes");
  assert.match(refused({ open: other("Refs #42") }, "another open PR"), /#42 is already named by open PR #7 \(antigravity\/y\)/);
  for (const body of ["Refs #41, Refs #42", "Refs #41, #42", "Closes #41 and #42", "Refs #40, #42"]) refused({ comments: theirs, body }, body);
  refused({ open: other("Refs #41, #42") }, "second in another open PR's list");
  for (const fail of ["issues/42", "issues/42/comments", "pulls?"]) {
    const r = go({ fail });
    assert.deepEqual([r.code, r.posts], [3, []], `an unread ${fail} opens nothing`);
  }

  for (const label of ["epic", "tracking"]) passes({ issue: { labels: [{ name: label }] }, comments: theirs, open: other("Refs #42") }, label);
  passes({ comments: [c("claims #42 — cloud:session_A")] }, "its own claim");
  passes({ comments: [...theirs, c("releases #42")] }, "a released claim");
  passes({}, "unclaimed");
  passes({ open: other("Refs #42", "claude/x") }, "the open list's row for this branch is not another PR");
  passes({ issue: { state: "closed" }, comments: theirs }, "a closed issue");
  passes({ issue: { pull_request: {} }, open: other("Refs #42") }, "a PR number");
  assert.deepEqual(namedIssues("Refs #1, #2, and #3\nFixes #4 & #5\nsee #6\n`Refs #7, #8`"), [1, 2, 3, 4, 5]);
  assert.deepEqual(namedIssues("Refs #1 (m1, see #9), #2; #3 / #4 (m4) and #5"), [1, 2, 3, 4, 5]);
  passes({ comments: theirs, body: "see `Refs #42`" }, "a code example links nothing");
  const again = go({ comments: theirs, mine: [{ number: 99, html_url: "u/99", labels: ["lane:claude"] }] });
  assert.deepEqual([again.code, again.posts], [0, []], "the branch's own open PR is reported, never refused");
});

test("open-pr --dry-run --body-init prints the filled body and writes nothing; a real run opens that body", () => {
  const f = fixture();
  const { code, out } = runOpen(["--issue", "42", "--title", "T", "--body-init", "--dry-run"], f);
  assert.equal(code, 0);
  assert.deepEqual(f.calls.filter((c) => !c.startsWith("GET")), []);
  const want = initBody(TPL, BCTX).body;
  assert.equal(out[0], `open-pr --dry-run: body from ${TEMPLATE}:\n${want}`);
  let opened;
  const g = fixture();
  assert.equal(runOpen(["--issue", "42", "--title", "T"], g, { call: (p, o) => (p === "pulls" && (opened = o.body.body), g.call(p, o)) }).code, 0);
  assert.equal(opened, want);
});

test("open-pr --dry-run --body-file prints that body too and writes nothing (#13990)", () => {
  const f = fixture();
  const { code, out } = runOpen(["--issue", "42", "--title", "T", "--body-file", "b.md", "--dry-run"], f);
  assert.equal(code, 0, out.join("\n"));
  assert.deepEqual(f.calls.filter((c) => !c.startsWith("GET")), []);
  assert.equal(out[0], "open-pr --dry-run: body from b.md:\nCloses #42");
});

test("open-pr defaults member PRs to Refs and preserves an explicit final-member Closes", () => {
  const argv = ["--issue", "42", "--title", "T", "--member", "m1"];
  const dry = fixture();
  const { code, out } = runOpen([...argv, "--dry-run"], dry);
  assert.equal(code, 0);
  assert.match(out[0], /^## Goal\nRefs #42$/m);
  assert.doesNotMatch(out[0], /^Closes #42$/m);
  assert.ok(dry.calls.every((call) => call.startsWith("GET")));

  for (const [bodyArgs, issueLine] of [[[], "Refs #42"], [["--body-file", "final.md"], "Closes #42"]]) {
    const f = fixture(), posts = [];
    assert.equal(runOpen([...argv, ...bodyArgs], f, { call: (path, opts) => {
      if (opts?.method === "POST") posts.push({ path, body: opts.body.body });
      return f.call(path, opts);
    } }).code, 0);
    const body = posts.find((post) => post.path === "pulls").body;
    assert.deepEqual(body.match(/^(?:Refs|Closes) #42$/gm), [issueLine]);
    assert.match(posts.find((post) => post.path === "issues/42/comments").body, /^Scope: m1 only$/m);
  }

  const writes = [];
  assert.equal(runOpen(argv, { call(path, opts) {
    if (opts?.method) writes.push(opts.method);
    if (path.startsWith("pulls?")) return { json: [{ number: 99, html_url: "u/99", labels: ["lane:claude"], body: "Closes #42" }] };
    if (path === "issues/42") return { json: { labels: ["claimed"] } };
    return { json: [c("claims #42 — cloud:session_A\n\nScope: m1 only")] };
  } }).code, 0);
  assert.deepEqual(writes, [], "reopening never rewrites the existing PR body");
});

test("--goal and --plan fill Goal and Plan in the opened body, and the lane label goes on in the same call (#10571)", () => {
  const { body } = initBody(TPL, { ...BCTX, goal: "Ship the thing.", plan: "first step; second step" });
  const ls = body.split("\n");
  assert.deepEqual(ls.slice(ls.indexOf("## Goal") + 1, ls.indexOf("## Goal") + 3), ["Closes #42", "Ship the thing."]);
  assert.deepEqual(ls.filter((l) => /^- \[ \] (\*\*now:\*\*|second|land:)/.test(l)).map((l) => l.slice(0, 26)), ["- [ ] **now:** first step", "- [ ] second step", "- [ ] land: add the `land`"]);
  const f = fixture();
  let opened;
  const g = { calls: f.calls, call: (p, o) => (p === "pulls" && (opened = o.body.body), f.call(p, o)) };
  assert.equal(runOpen(["--issue", "42", "--title", "T", "--goal", "Ship the thing.", "--plan", "first step;second step"], g).code, 0);
  assert.equal(opened, body);
  assert.deepEqual(f.calls, ["GET issues/42", "GET issues/42/comments", "GET pulls", "GET pulls", "POST pulls", "POST issues/99/labels", "POST issues/42/comments", "POST issues/42/labels"]);
  assert.equal(runOpen(["--issue", "42", "--title", "T", "--body-file", "b", "--goal", "x"], fixture()).code, 1, "--goal needs the default body");
});

// #10802: a launcher's claim (`(launching cursor)`) hands the issue to the worker it starts: no release hop needed.
test("open-pr: a launcher's hop claim yields to a worker on the named host only (#10802)", () => {
  const HOP = "claims #42 — grok:DAD (launching cursor)";
  assert.equal(launchingHost(HOP, 42), "cursor");
  assert.equal(launchingHost("claims #42 — grok:DAD", 42), null);
  const AG = "claims #42 — grok:DAD (launching antigravity)";
  assert.equal(launchingHost(AG, 42), "antigravity");
  assert.equal(claimState([c(AG)], 42, { owner: "antigravity:e7" }).blocking, null, "the antigravity worker adopts it");
  assert.equal(claimState([c(HOP)], 42, { owner: "cursor:bc-123" }).blocking, null, "the cursor worker adopts it");
  assert.equal(claimState([c(HOP)], 42, { owner: "cloud:session_A" }).blocking.owner, "grok:DAD", "another host still stands down");
  assert.equal(claimState([c(HOP), c("claims #42 — cursor:bc-999")], 42, { owner: "cursor:bc-123" }).blocking.owner, "cursor:bc-999", "a real claim behind the hop still wins");
  assert.equal(claimState([c(HOP)], 42).blocking.owner, "grok:DAD", "no caller: the hop blocks as before");
  const calls = [];
  const call = (p, o = {}) => {
    calls.push([o.method || "GET", p, o.body]);
    if (/^issues\/\d+$/.test(p)) return { json: { labels: [{ name: "claimed" }] } };
    if (p.startsWith("issues/42/comments?")) return { json: [{ body: HOP, html_url: "c/1" }] };
    if (p === "pulls") return { json: { number: 99, html_url: "u/99", labels: [] } };
    return { json: [] };
  };
  const run = (env) => { const out = []; return [openPr(["--issue", "42", "--title", "T", "--body-file", "b"], { call, branchOf: () => "cursor/x-1", readFile: () => "Closes #42", env, log: (l) => out.push(l) }), out]; };
  const [rc, out] = run({ CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: "bc-12345678-aaaa-bbbb-cccc-1234567890ab" });
  assert.equal(rc, 0, out.join("\n"));
  assert.ok(out.some((l) => /launcher hop for cursor/.test(l)), out.join("\n"));
  assert.ok(calls.some(([m, p, b]) => m === "POST" && p === "issues/42/comments" && /^claims #42 — cursor:bc-/.test(b?.body || "")), "the worker posts its own claim");
  calls.length = 0;
  const [rc2, out2] = run({ CLAUDE_CODE_REMOTE_SESSION_ID: "cse_A" });
  assert.equal(rc2, 1, out2.join("\n"));
  assert.equal(calls.filter(([m]) => m === "POST").length, 0);
});

// #14153: an unreceipted Codex launch may have a worker running, so a bare release must not free its issue.
test("a codex:pending-<uuid> claim survives a bare release and another owner's; only its exact owner releases it", () => {
  const A = "codex:pending-0b9f5a3e-6c1d-4f7a-9e55-0123456789ab", B = "codex:pending-ffffffff-6c1d-4f7a-9e55-0123456789ab";
  assert.equal(pendingLaunch(A), "0b9f5a3e-6c1d-4f7a-9e55-0123456789ab");
  for (const o of ["codex:pending", "codex:0b9f5a3e-6c1d-4f7a-9e55-0123456789ab", "cloud:session_A", "codex:pending-12", `${A}0`, "", null]) assert.equal(pendingLaunch(o), null, String(o));
  const live = (...bodies) => claimState(bodies.map((b) => c(b)), 5).live.map((x) => x.owner);
  assert.deepEqual(live(`claims #5 — ${A}`, "claims #5 — cloud:session_A", "releases #5"), [A], "a bare release voids the ordinary claim only");
  assert.deepEqual(live(`claims #5 — ${A}`, "releases #5 — claim hygiene"), [A]);
  assert.deepEqual(live(`claims #5 — ${A}`, `claims #5 — ${B}`, `releases #5 — ${B}`), [A]);
  assert.deepEqual(live(`claims #5 — ${A}`, "releases #5 — codex:pending"), [A]);
  assert.deepEqual(live(`claims #5 — ${A}`, `releases #5 — ${A}`), []);
  assert.deepEqual(live("claims #5 — codex:pending", "releases #5"), [], "a pending claim with no UUID releases as before");
});
