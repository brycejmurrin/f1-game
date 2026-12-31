// @doc ship-pr.mjs --handoff (#10211 A1): the first printed send is `WATCH #n <sha8>` straight to the live PR sentinel,
// before the owner's UNOWNED line, so a shipped PR is held before its owner lets go (#10198 went red at 07:22Z with
// nobody watching); the command it names resolves the sentinel from the newest ```orchestrator block, or says none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pausedList } from "../helpers/ci-paused.mjs";
import { main as ship, watchSend, reviewLine, handoffReview, reviewCovers, reviewRefusal, issueLinkRefusal, foreignGreenStandDown, adoptReceiptRefusal, handoffEdit, nextCallsLandOnly, readyRunOf, reflipLines, READY_RUN_TRIES, safeDigest, sessionDigest } from "../../tools/ci/ship-pr.mjs";
import { main as brief } from "../../tools/ci/brief.mjs";
// Hermetic: brief's block readers pick an account from APEX_ACCOUNT / APEX_ORCH_ENV (lib/roles.mjs blockScope), which an
// orchestrator container sets; the fixtures are the default account's. Each test file is its own process.
delete process.env.APEX_ACCOUNT;
delete process.env.APEX_ORCH_ENV;
import { planHash } from "../../tools/ci/ready-gate.mjs";

const HEAD = "abcdef1234567890".padEnd(40, "0");
const BODY = ["## Goal", "x", "## Plan", "- [x] the work — 1111: pass", "- [ ] land: flip ready → `land` label → land.yml `gate` merges it",
  "## Hand-off", "```handoff", "head: 11112222", "owner: cloud:session_01ME until 2026-12-09T03:00Z", "next: land", "```"].join("\n");

function fixture(body = BODY) {
  let pr = { state: "open", draft: true, labels: [], body, head: { sha: HEAD } };
  const out = [];
  const deps = {
    run: () => 0, log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getComments: () => ({ json: [] }),
    getPr: () => ({ json: pr }), getReceipt: (n) => ({ kind: "ready", head: HEAD, planHash: planHash(body), ok: true, pr: n, at: new Date().toISOString() }),
    flip: () => { pr = { ...pr, draft: false }; return { json: null }; },
    label: () => { pr = { ...pr, labels: [{ name: "land" }] }; return { json: [] }; },
    patch: (n, body) => { pr = { ...pr, body }; return { json: {} }; },
    now: () => Date.parse("2026-12-09T01:00:00Z"), env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01ME" },
  };
  return { deps, out };
}

// #13992 (#13182 R6): a lane:codex PR ships only with a Closes #<n> line or --no-issue "<reason>".
test("issue link: a lane:codex PR with no Closes #<n> is refused before the gate unless --no-issue names a reason", () => {
  const codex = (body) => ({ labels: [{ name: "lane:codex" }], body });
  assert.equal(issueLinkRefusal(7, codex("Closes #13992\n" + BODY)).code, 0);
  assert.deepEqual(issueLinkRefusal(7, codex("Closes #13992")).lines, []);
  assert.equal(issueLinkRefusal(7, { labels: [{ name: "lane:claude" }], body: BODY }).code, 0, "other lanes are not checked");
  const r = issueLinkRefusal(7, codex(BODY));
  assert.equal(r.code, 1);
  assert.equal(r.lines[0], "ship refused #7: lane:codex PR whose body has no `Closes #<n>` line (#13992: a Codex PR links the issue it fixes).");
  assert.equal(issueLinkRefusal(7, codex(BODY), "  ").code, 1, "a blank reason is no reason");
  assert.deepEqual(issueLinkRefusal(7, codex(BODY), "tooling sweep"), { code: 0, lines: ["ship #7: lane:codex PR with no Closes #<n> — --no-issue: tooling sweep"] });

  const f = fixture();
  let ran = 0;
  f.deps.run = () => { ran++; return 0; };
  const pr = { state: "open", draft: true, labels: [{ name: "lane:codex" }], body: BODY, head: { sha: HEAD } };
  f.deps.getPr = () => ({ json: pr });
  assert.equal(ship(["--pr", "7"], f.deps), 1, f.out.join("\n"));
  assert.equal(ran, 0, "refused before ready-gate runs");
  assert.equal(ship(["--pr", "7", "--no-issue", "tooling sweep"], f.deps), 0, f.out.join("\n"));
  assert.equal(ran, 1);
  assert.equal(f.out.filter((l) => l === "ship #7: lane:codex PR with no Closes #<n> — --no-issue: tooling sweep").length, 1);
});

test("watchSend: WATCH #n <sha8> to the session `brief.mjs send sentinel` prints, with the no-sentinel fallback", () => {
  const line = watchSend(7, HEAD);
  assert.equal(line, 'send: WATCH #7 abcdef12   (FIRST, to the session `node tools/ci/brief.mjs send sentinel "WATCH #7 abcdef12"` prints; ' +
    "`= brief no-sentinel` → subscribe_pr_activity on #7 again, stay until its ready run concludes, then send UNOWNED)");
});

test("--handoff prints the WATCH line first, then UNOWNED for the orchestrator", () => {
  const f = fixture();
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], f.deps), 0);
  const sends = f.out.filter((l) => l.startsWith("send:"));
  assert.equal(sends.length, 2, f.out.join("\n"));
  assert.ok(sends[0].startsWith("send: WATCH #7 abcdef12"), sends[0]);
  assert.ok(sends[1].startsWith("send: UNOWNED #7 abcdef1 "), sends[1]);
});

test("the printed command resolves: the newest block's sentinel, else `= brief no-sentinel` naming the fallback", () => {
  const block = (extra) => `\`\`\`orchestrator\nsession: session_orch0001\naccount: acct\nenv-role: orchestrator\ntriggers: trig_a\nat: 2026-12-10T08:00:00Z\n${extra}\`\`\`\n`;
  const run = (text) => { const out = []; const rc = brief(["send", "sentinel", "WATCH #7 abcdef12", "--blocks", "b"], { log: (l) => out.push(l), read: () => text, api: () => { throw new Error("no network"); } }); return { rc, out }; };
  const live = run(block("sentinel: session_sent0002 (Sentinel 2)\n"));
  assert.equal(live.rc, 0);
  assert.deepEqual(live.out.slice(0, 1), ["session_sent0002"]);
  assert.equal(live.out[1], '= brief send session_sent0002 — the live PR sentinel (block at 2026-12-10T08:00:00Z) [source: board]; call send_message {session_id: "session_sent0002"} with the message below');
  assert.equal(live.out[2], "WATCH #7 abcdef12");
  const none = run(block(""));
  assert.equal(none.rc, 1);
  assert.equal(none.out[0], "= brief no-sentinel — " + "the newest ```orchestrator block on #1780 names no `sentinel:`: no PR sentinel is live, so keep (or re-take) subscribe_pr_activity on your PR and stay until its ready run concludes (a red is yours, skill `steward` §Red; green → unsubscribe and end)");
});

// #10558: one fixed REVIEW line in the Hand-off; the PR reviewer skips a same-head review with 0 blockers.
test("--review alone writes `review: REVIEW <sha7> blockers=N nits=M agents=K` into the Hand-off on the live head", () => {
  const f = fixture();
  let ran = 0;
  f.deps.run = () => { ran++; return 0; };
  assert.equal(ship(["--pr", "7", "--review", "commit=abcdef1 blockers=0 nits=2 agents=1"], f.deps), 0, f.out.join("\n"));
  assert.equal(ran, 0, "no gate run");
  const body = f.deps.getPr().json.body;
  const fence = /```handoff\n([\s\S]*?)```/.exec(body)[1].split("\n");
  assert.deepEqual(fence.filter((l) => l.startsWith("review:")), ["review: REVIEW abcdef1 blockers=0 nits=2 agents=1"], body);
  assert.equal(f.deps.getPr().json.draft, true, "nothing flipped");
  assert.deepEqual(handoffReview(body), { sha7: "abcdef1", blockers: 0, nits: 2, agents: 1 });
  assert.equal(reviewCovers(body, HEAD), true);
  assert.equal(reviewCovers(body, "1234567".padEnd(40, "0")), false, "another head is not covered");
  // a re-run on the same head writes nothing; a new verdict replaces the one line
  let patches = 0;
  const patch = f.deps.patch;
  f.deps.patch = (...a) => { patches++; return patch(...a); };
  assert.equal(ship(["--pr", "7", "--review", "commit=abcdef1 blockers=0 nits=2 agents=1"], f.deps), 0);
  assert.equal(patches, 0, "same verdict on the same head: no PATCH");
  assert.equal(ship(["--pr", "7", "--review", "commit=abcdef1 blockers=1 nits=0 agents=2"], f.deps), 0);
  const b2 = f.deps.getPr().json.body;
  assert.equal(b2.match(/^review:/gm).length, 1, b2);
  assert.equal(reviewCovers(b2, HEAD), false, "a blocker is never covered");
});

test("--review refuses a malformed spec, a non-owner, and --apply without --handoff", () => {
  for (const bad of ["blockers=0 nits=2 agents=1", "commit=abcdef1 blockers=0 nits=2", "commit=abcdef1 blockers=x nits=0 agents=1", "commit=abc blockers=0 nits=0 agents=1", ""]) {
    const f = fixture();
    assert.equal(ship(["--pr", "7", "--review", bad], f.deps), 1, bad);
    assert.equal(f.deps.getPr().json.body, BODY);
  }
  const other = fixture();
  other.deps.env = { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01OTHER" };
  assert.equal(ship(["--pr", "7", "--review", "commit=abcdef1 blockers=0 nits=0 agents=1"], other.deps), 1);
  assert.equal(other.deps.getPr().json.body, BODY, "a non-owner writes nothing");
  const mixed = fixture();
  assert.equal(ship(["--pr", "7", "--review", "commit=abcdef1 blockers=0 nits=0 agents=1", "--apply", "--unsubscribed"], mixed.deps), 1);
});

test("#15417: --review on Codex: the thread on the owner: line writes it; another, malformed or empty id is refused; --apply stays Claude-only", () => {
  const thread = "6b277325-7010-83e8-a18c-bfc9e4f7f0f0", body = BODY.replace("cloud:session_01ME", `codex:${thread}`);
  const at = (CODEX_THREAD_ID) => { const f = fixture(body); f.deps.env = { CODEX_THREAD_ID }; return f; };
  const argv = ["--pr", "7", "--review", "commit=abcdef1 blockers=0 nits=1 agents=1"];
  const own = at(thread);
  assert.equal(ship(argv, own.deps), 0, own.out.join("\n"));
  assert.ok(reviewCovers(own.deps.getPr().json.body, HEAD));
  for (const [id, why] of [["ffffffff-6c1d-4f7a-9e55-0123456789ab", /the Hand-off owner is codex:6b277325/], [thread.slice(0, 8), /not a cloud session/], ["", /not a cloud session/]]) {
    const f = at(id);
    assert.equal(ship(argv, f.deps), 1, id);
    assert.match(f.out.join("\n"), why);
    assert.equal(f.deps.getPr().json.body, body, `${id}: nothing written`);
  }
  const apply = at(thread);
  assert.equal(ship([...argv, "--apply", "--unsubscribed", "--handoff"], apply.deps), 1);
  assert.match(apply.out.join("\n"), /--apply runs on Claude Code cloud only/);
  assert.equal(apply.deps.getPr().json.body, body);
  assert.equal(apply.deps.getPr().json.draft, true, "no flip");
});

test("--review with --apply --handoff joins the one hand-off PATCH", () => {
  const f = fixture();
  let patches = 0;
  const patch = f.deps.patch;
  f.deps.patch = (...a) => { patches++; return patch(...a); };
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff", "--review", "commit=abcdef1 blockers=0 nits=1 agents=1"], f.deps), 0, f.out.join("\n"));
  assert.equal(patches, 1);
  assert.equal(reviewLine("commit=abcdef1 blockers=0 nits=1 agents=1", HEAD).line, "REVIEW abcdef1 blockers=0 nits=1 agents=1");
  assert.ok(reviewCovers(f.deps.getPr().json.body, HEAD));
});

// #16030 R5: the stamp names the commit the reviewer read; a review of an older commit never stamps the head.
test("--review with a commit that is not the head is refused, alone and with --apply, and writes nothing", () => {
  const stale = "commit=1234567 blockers=0 nits=1 agents=1";
  assert.match(reviewLine(stale, HEAD).error, /the review read 1234567, but the head is abcdef1: .* read 1234567\.\.abcdef1/);
  assert.equal(reviewLine(`commit=${HEAD.toUpperCase()} blockers=0 nits=1 agents=1`, HEAD).line, "REVIEW abcdef1 blockers=0 nits=1 agents=1", "the full sha of the head matches");
  assert.equal(reviewRefusal(7, BODY, HEAD, [{ filename: "js/core/log.js" }], { pending: stale }).code, 1);
  for (const extra of [[], ["--apply", "--unsubscribed", "--handoff"]]) {
    const f = fixture();
    let ran = 0;
    f.deps.run = () => { ran++; return 0; };
    assert.equal(ship(["--pr", "7", "--review", stale, ...extra], f.deps), 1, f.out.join("\n"));
    assert.match(f.out.join("\n"), /the review read 1234567, but the head is abcdef1/);
    assert.deepEqual([ran, f.deps.getPr().json.body, f.deps.getPr().json.draft], [0, BODY, true], "no gate, no write, no flip");
  }
});

// #12652 (D-080): a --foreign-green adopt pins the head in the body's adoption marker; ship-pr --apply stands down when
// the owner pushed since (head moved), and proceeds to ready-gate while the head is still the pinned one.
const SHA_A = HEAD, SHA_B = "fedcba9876543210".padEnd(40, "0");
const RECEIPT = "01234567-89ab-cdef-0123-456789abcdef";
const MARKED = (sha) => `${BODY}\n\n<!-- adoption: ${sha} ${"a".repeat(64)} ${RECEIPT} -->`;
const adoptComment = (reason) => ({ created_at: "2026-12-09T00:30:00Z",
  body: `adopts PR #7 — cloud:session_01ME head abcdef1 (receipt ${RECEIPT})${reason ? `\nreason: ${reason}` : ""}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_` });
const GRANT = "Bryce standing grant (#12325)";

test("foreign-green adopt at sha A, head now B: --apply exits 1, runs no gate and flips nothing", () => {
  const f = fixture(MARKED(SHA_A));
  f.deps.getPr = (() => { const get = f.deps.getPr; return () => { const r = get(); return { json: { ...r.json, head: { sha: SHA_B } } }; }; })();
  f.deps.getComments = () => ({ json: [adoptComment(GRANT)] });
  let ran = 0, flips = 0, labels = 0;
  f.deps.run = () => { ran++; return 0; };
  f.deps.flip = () => { flips++; return { json: null }; };
  f.deps.label = () => { labels++; return { json: [] }; };
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], f.deps), 1, f.out.join("\n"));
  assert.deepEqual([ran, flips, labels], [0, 0, 0]);
  assert.deepEqual(f.out.filter((l) => l.startsWith("ship --apply refused")),
    ["ship --apply refused #7: stand down: the head moved since the adopt (abcdef1 → fedcba9); the owner pushed, flip nothing (a --foreign-green adopt under Bryce standing grant (#12325); D-080). Nothing flipped."]);
});

test("foreign-green adopt at sha A, head still A: --apply proceeds to ready-gate and ships", () => {
  const f = fixture(MARKED(SHA_A));
  f.deps.getComments = () => ({ json: [adoptComment(GRANT)] });
  let ran = 0;
  f.deps.run = () => { ran++; return 0; };
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], f.deps), 0, f.out.join("\n"));
  assert.equal(ran, 1, "ready-gate ran");
  assert.equal(f.deps.getPr().json.draft, false, "flipped ready");
});

test("the head moving during ready-gate (A → B) still stands down before the flip", () => {
  const f = fixture(MARKED(SHA_A));
  f.deps.getComments = () => ({ json: [adoptComment(GRANT)] });
  let moved = false, flips = 0;
  const get = f.deps.getPr;
  f.deps.getPr = () => { const r = get(); return moved ? { json: { ...r.json, head: { sha: SHA_B } } } : r; };
  f.deps.run = () => { moved = true; return 0; };
  f.deps.flip = () => { flips++; return { json: null }; };
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed"], f.deps), 1, f.out.join("\n"));
  assert.equal(flips, 0);
});

test("foreignGreenStandDown: only an adopt under the grant is judged; a missing marker refuses", () => {
  assert.deepEqual(foreignGreenStandDown(7, MARKED(SHA_A), SHA_B, [adoptComment(null)]), [], "an ordinary adopt: not this check");
  assert.deepEqual(foreignGreenStandDown(7, MARKED(SHA_A), SHA_B, []), [], "no adopt");
  const released = [adoptComment(GRANT), { created_at: "2026-12-09T00:40:00Z", body: "releases PR #7 — cloud:session_01ME" }];
  assert.deepEqual(foreignGreenStandDown(7, MARKED(SHA_A), SHA_B, released), [], "the newest ownership event is a release");
  assert.deepEqual(foreignGreenStandDown(7, MARKED(SHA_A), SHA_A, [adoptComment(GRANT)]), []);
  assert.deepEqual(foreignGreenStandDown(7, BODY, SHA_A, [adoptComment(GRANT)]),
    ["ship --apply refused #7: no adoption marker in the body: adopt first (gh-body.mjs --adopt) (a --foreign-green adopt under Bryce standing grant (#12325); D-080). Nothing flipped."]);
});

// #12758 (#12749): gh-body PATCHed the lease and marker but printed "No adopt comment posted."; the ship went on with no
// adopt record. A marker with no matching receipt comment now refuses --apply before ready-gate, under the grant or not.
test("an adoption marker with no adopt comment holding its receipt: --apply exits 1, runs no gate, flips nothing", () => {
  for (const comments of [[], [adoptComment(GRANT)].map((c) => ({ ...c, body: c.body.replace(RECEIPT, "ffffffff-89ab-cdef-0123-456789abcdef") }))]) {
    const f = fixture(MARKED(SHA_A));
    f.deps.getComments = () => ({ json: comments });
    let ran = 0, flips = 0;
    f.deps.run = () => { ran++; return 0; };
    f.deps.flip = () => { flips++; return { json: null }; };
    assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], f.deps), 1, f.out.join("\n"));
    assert.deepEqual([ran, flips], [0, 0]);
    assert.equal(f.out.find((l) => l.startsWith("ship --apply refused")),
      `ship --apply refused #7: the body's adoption marker (head abcdef1, receipt ${RECEIPT}) has no adopt comment, so the ownership history is unverified. Nothing flipped.`);
  }
});

test("adoptReceiptRefusal: no marker or a matching receipt passes; another PR's receipt or a missing one refuses", () => {
  assert.deepEqual(adoptReceiptRefusal(7, BODY, []), [], "no marker: not an adopted PR");
  assert.deepEqual(adoptReceiptRefusal(7, MARKED(SHA_A), [adoptComment(null)]), []);
  assert.deepEqual(adoptReceiptRefusal(7, MARKED(SHA_A), [adoptComment(GRANT)]), []);
  const other = { ...adoptComment(null), body: adoptComment(null).body.replace("PR #7", "PR #8") };
  assert.equal(adoptReceiptRefusal(7, MARKED(SHA_A), [other]).length, 3);
  assert.equal(adoptReceiptRefusal(7, MARKED(SHA_A), []).length, 3);
});

// #13401 R6: the refusal prints the exact re-adopt call to copy, with --owner off Claude.
test("adoptReceiptRefusal names the exact re-adopt command; a non-cloud owner gets its --owner", () => {
  assert.equal(adoptReceiptRefusal(7, MARKED(SHA_A), [])[1],
    "  re-adopt (it posts only the missing receipt, re-marking a renewed or lapsed lease of yours): node tools/ci/gh-body.mjs --adopt --pr 7 --lease 4h");
  const cursor = MARKED(SHA_A).replace("owner: cloud:session_01ME", "owner: cursor:bc-9");
  assert.match(adoptReceiptRefusal(7, cursor, [])[1], /node tools\/ci\/gh-body\.mjs --adopt --pr 7 --lease 4h --owner cursor:bc-9$/);
});

// R10 C1 (#13426): review is a ship-time rule; a code diff ships only with a same-head blockers=0 review line.
test("reviewRefusal: code files need a same-head blockers=0 line; docs-only, covered or a pending --review blockers=0 pass", () => {
  const hand = (line) => `${BODY.replace("next: land", `next: land\n${line}`)}`;
  const code = [{ filename: "js/core/log.js" }, { filename: "docs/DECISIONS.md" }];
  assert.equal(reviewRefusal(7, BODY, HEAD, [{ filename: "docs/DECISIONS.md" }, { filename: "tools/ci/ship-pr.mjs" }]), null, "no code path, no review needed");
  assert.equal(reviewRefusal(7, hand("review: REVIEW abcdef1 blockers=0 nits=0 agents=1"), HEAD, code), null, "same head, 0 blockers");
  const none = reviewRefusal(7, BODY, HEAD, code);
  assert.equal(none.code, 1);
  assert.match(none.lines[0], /touches 1 code file\(s\) \(js\/core\/log\.js\) and the PR has no `review:` Hand-off line/);
  assert.match(none.lines[1], /--review "commit=abcdef1 blockers=0/);
  assert.match(reviewRefusal(7, hand("review: REVIEW 1234567 blockers=0 nits=0 agents=1"), HEAD, code).lines[0], /a review of 1234567, not the head abcdef1/);
  assert.match(reviewRefusal(7, hand("review: REVIEW abcdef1 blockers=2 nits=0 agents=1"), HEAD, code).lines[0], /blockers=2/);
  assert.equal(reviewRefusal(7, BODY, HEAD, code, { pending: "commit=abcdef1 blockers=0 nits=2 agents=1" }), null, "--review rides the --handoff PATCH");
  assert.equal(reviewRefusal(7, BODY, HEAD, code, { pending: "commit=abcdef1 blockers=1 nits=0 agents=1" }).code, 1);
  assert.equal(reviewRefusal(7, BODY, HEAD, null).code, 3, "an unreadable file list cannot judge");
  for (const f of ["css/hud.css", "index.html", "sw.js"]) assert.equal(reviewRefusal(7, BODY, HEAD, [{ filename: f }]).code, 1, f);
});

test("main: an unreviewed code diff exits 1 before ready-gate, and --apply flips nothing", () => {
  const f = fixture();
  let ran = 0;
  const deps = { ...f.deps, run: () => (ran++, 0), getFiles: () => ({ json: [{ filename: "js/core/log.js" }] }) };
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], deps), 1);
  assert.equal(ran, 0);
  assert.ok(f.out.some((l) => /nothing flipped/.test(l)), f.out.join("\n"));
  const g = fixture();
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff", "--review", "commit=abcdef1 blockers=0 nits=0 agents=1"], { ...g.deps, getFiles: () => ({ json: [{ filename: "js/core/log.js" }] }) }), 0, g.out.join("\n"));
});

test("nextCallsLandOnly on Claude omits the off-host --apply refusal (#13041 R25)", () => {
  const lines = nextCallsLandOnly(7, undefined, "claude");
  assert.doesNotMatch(lines.join("\n"), /refuses here/);
  assert.equal(lines.length, 2);
});

test("handoffEdit --next rewrites the Hand-off next: line (#13041 R26)", () => {
  const body = BODY.replace("next: land", "next: stale step");
  const e = handoffEdit(body, { me: "cloud:session_01ME", head: HEAD, now: Date.parse("2026-12-09T01:00:00Z"), next: "back cursor; verify on tip" });
  assert.ok(e.ops.some((o) => o.flag === "--next"), e.ops);
  assert.match(e.body, /^next: back cursor; verify on tip$/m);
  const same = handoffEdit(body, { me: "cloud:session_01ME", head: HEAD, now: Date.parse("2026-12-09T01:00:00Z"), next: "stale step" });
  assert.equal(same.ops.filter((o) => o.flag === "--next").length, 0);
});

// #13288 R6 (#13194 sat ready >1 h with no ready run): after its own flip, --apply reads ci.yml's runs on the head back.
const FLIP_AT = Date.parse("2026-12-09T01:00:00Z");
const runRow = (id, created_at, extra = {}) => ({ id, head_sha: HEAD, event: "pull_request", created_at, status: "queued", ...extra });

test("readyRunOf: a pull_request run on the head created at or after the flip (1 min skew), newest first", () => {
  const draftRun = runRow(1, "2026-12-09T00:30:00Z");
  assert.equal(readyRunOf([draftRun], HEAD, FLIP_AT), null, "the draft's earlier run is not the ready run");
  assert.equal(readyRunOf([draftRun, runRow(2, "2026-12-09T00:59:30Z"), runRow(3, "2026-12-09T01:00:05Z")], HEAD, FLIP_AT).id, 3);
  assert.equal(readyRunOf([runRow(4, "2026-12-09T01:00:05Z", { head_sha: "f".repeat(40) })], HEAD, FLIP_AT), null, "another head's run");
  assert.equal(readyRunOf([runRow(5, "2026-12-09T01:00:05Z", { event: "workflow_dispatch" })], HEAD, FLIP_AT), null, "a dispatch is not the ready event");
});

test("--apply after the flip: a ready run read back prints its id; none prints the re-flip step (exit unchanged)", () => {
  const seen = fixture();
  let reads = 0;
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed"], { ...seen.deps, wait: () => {},
    ciRuns: () => (++reads < 2 ? { json: [] } : { json: [runRow(987654, "2026-12-09T01:00:04Z", { html_url: "https://x/987654" })] }) }), 0);
  assert.ok(seen.out.some((l) => l.startsWith("ship --apply: ready run 987654 on ci.yml for #7 abcdef12")), seen.out.join("\n"));
  assert.equal(seen.out.some((l) => /re-flip/.test(l)), false);

  const none = fixture();
  const waits = [];
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed"], { ...none.deps, wait: (ms) => waits.push(ms), ciRuns: () => ({ json: [] }) }), 0, "advisory: the land stands");
  assert.equal(waits.length, READY_RUN_TRIES - 1, "one shot: a bounded number of reads");
  const lines = reflipLines(7, HEAD);
  const at = none.out.indexOf(lines[0]);
  assert.deepEqual(none.out.slice(at, at + lines.length), lines, none.out.join("\n"));
  assert.ok(lines.some((l) => l.endsWith("pulls/7/ccr/convert_to_draft")) && lines.some((l) => l.endsWith("pulls/7/ccr/ready_for_review")), "names the re-flip pair");
});

test("--apply on an already-ready PR reads no run back (no flip of its own); an injected flip alone reads no live runs", () => {
  const f = fixture();
  let reads = 0;
  const deps = { ...f.deps, ciRuns: () => (reads++, { json: [] }), wait: () => {} };
  deps.getPr = () => ({ json: { state: "open", draft: false, labels: [], body: BODY, head: { sha: HEAD } } });
  ship(["--pr", "7", "--apply", "--unsubscribed"], deps);
  assert.equal(reads, 0, f.out.join("\n"));
  const g = fixture();
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed"], g.deps), 0);
  assert.equal(g.out.some((l) => /ready run|NO ready run/.test(l)), false, "no ciRuns injected beside a fixture flip: no read-back");
});

// Retro R10 A2 (#13426): the ship proves its own CI-state Plan items; the gate's plan row stays exact.
test("A2: ciTickEdit ticks only exact CI-state items with the green run id; greenRun wants a first-attempt green on the head", async () => {
  const { ciTickEdit, greenRun, isCiStateItem } = await import("../../tools/ci/ship-pr.mjs");
  const head = "abcdef1234567890abcdef1234567890abcdef12";
  const body = "## Plan\n- [x] fix: done\n- [ ] **now:** draft CI green\n- [ ] CI green but also docs\n- [ ] land: flip\n";
  const e = ciTickEdit(body, head, 4242);
  assert.deepEqual(e.ticked, ["**now:** draft CI green"]);
  // Exact: the one CI-state item ticked with the run's evidence; the loose "CI green but also docs" stays open.
  assert.equal(e.body, "## Plan\n- [x] fix: done\n- [x] **now:** draft CI green — abcdef12: draft CI green (run 4242)\n- [ ] CI green but also docs\n- [ ] land: flip\n");
  assert.ok(isCiStateItem("draft CI green.") && isCiStateItem("`draft CI green`") && !isCiStateItem("draft CI green and review"));
  const run = (o) => ({ id: 9, head_sha: head, event: "pull_request", path: ".github/workflows/ci.yml", status: "completed", conclusion: "success", run_attempt: 1, ...o });
  assert.deepEqual(greenRun([run({})], head), { id: 9, url: "" });
  assert.equal(greenRun([run({}), run({ id: 10, status: "in_progress", conclusion: null })], head), null, "the newest run decides");
  assert.equal(greenRun([run({ run_attempt: 2 })], head), null, "a re-run green is not proof");
  // #15704: ci-freeze paused attempt 1, ci-resume re-ran it. The one re-run that is proof.
  const jobsOf = (rows) => (p) => (p.startsWith("actions/runs/9/attempts/1/jobs") ? rows.error ? rows : { json: { jobs: rows, total_count: rows.length } } : { error: `unexpected ${p}` });
  const again = (rows) => greenRun([run({ run_attempt: 2 })], head, jobsOf(rows));
  const draft = pausedList("CI (draft fast tier)");
  assert.deepEqual(again(draft), { id: 9, url: "" });
  assert.equal(again([...draft, { name: "Workflow and shader lints", conclusion: "failure", steps: [] }]), null, "a real failure beside the pause");
  assert.equal(again({ error: "HTTP 502" }), null, "unread jobs stay a retry");
  assert.equal(greenRun([run({ head_sha: "0".repeat(40) })], head), null);
});

test("A2: --apply ticks the CI-state item in one verified PATCH before ready-gate runs", async () => {
  const { main: ship } = await import("../../tools/ci/ship-pr.mjs");
  const head = "abcdef1234567890abcdef1234567890abcdef12";
  let body = "## Plan\n- [ ] draft CI green\n- [ ] land: flip\n\n```handoff\nowner: cloud:session_me until 2099-01-01T00:00:00Z\n```\n";
  const pr = () => ({ json: { number: 7, draft: true, state: "open", body, head: { sha: head }, labels: [] } });
  const out = [], gateBodies = [];
  ship(["--pr", "7", "--apply", "--unsubscribed"], {
    log: (l) => out.push(l), closing: () => ({ ok: true }), getPr: pr, getComments: () => ({ json: [] }), getFiles: () => ({ json: [] }),
    getRuns: () => ({ json: { workflow_runs: [{ id: 77, head_sha: head, event: "pull_request", path: ".github/workflows/ci.yml", status: "completed", conclusion: "success", run_attempt: 1 }] } }),
    patch: (_n, b) => { body = b; return { json: {} }; }, run: () => { gateBodies.push(body); return 1; }, env: { CLAUDE_CODE_REMOTE_SESSION_ID: "session_me" },
  });
  assert.ok(out.some((l) => l.includes('ticked "draft CI green"') && l.includes("(run 77)")), out.join("\n"));
  assert.equal(gateBodies[0], "## Plan\n- [x] draft CI green — abcdef12: draft CI green (run 77)\n- [ ] land: flip\n\n```handoff\nowner: cloud:session_me until 2099-01-01T00:00:00Z\n```\n", "the gate reads the ticked body");
});

// Retro R10 D3 (#13426): the hand-off end step is one paste-ready block.
test("D3: handoffBlock numbers the two brief sends, each trig_ id and the end", async () => {
  const { handoffBlock } = await import("../../tools/ci/ship-pr.mjs");
  const b = handoffBlock(7, "abcdef1234567890", "check-in trig_abc123 armed");
  assert.deepEqual(b, [
    "= handoff steps #7 (paste in order):",
    '  1. node tools/ci/brief.mjs send sentinel "WATCH #7 abcdef12"   # then send_message to the id it prints; `= brief no-sentinel`: subscribe_pr_activity #7 again and stay until the ready run concludes',
    '  2. node tools/ci/brief.mjs send orchestrator "UNOWNED #7 abcdef1"   # then send_message to the id it prints',
    "  3. delete_trigger trig_abc123   # the check-in this body names",
    "  4. end the turn: GitHub merges it, not you (unsubscribe_pr_activity is done: --unsubscribed)",
  ]);
});

test("--dry-run drops --apply: read-only, the gate and the printed calls", async () => {
  const { main: ship } = await import("../../tools/ci/ship-pr.mjs");
  const out = []; let patched = 0;
  const rc = ship(["--pr", "7", "--apply", "--unsubscribed", "--dry-run"], { log: (l) => out.push(l), closing: () => ({ ok: true }),
    getPr: () => ({ json: { number: 7, draft: true, body: "", head: { sha: "a".repeat(40) }, labels: [] } }), getComments: () => ({ json: [] }), getFiles: () => ({ json: [] }),
    patch: () => { patched++; return {}; }, flip: () => { throw new Error("no flip"); }, run: () => 0 });
  assert.equal(rc, 0);
  assert.equal(patched, 0);
  assert.equal(out[0], "ship --dry-run: read-only (no flip, label or body write)");
});

// #13317 (plan #13309 D1): the landing hand-off PATCH carries one redacted, numbers-only `digest:` line; a missing
// transcript writes `digest: none (no transcript)` and never blocks the land.
const NOW = Date.parse("2026-12-09T01:00:00Z");
const hasLine = (body, line) => String(body).split("\n").includes(line);
const LINE = "digest: calls 7 main + 2 sub · skills 3 (steward×2 check-changes×1) · agents 2 (pr-reviewer×2) · refusals 2 (denied×1 hook×1)";

function digestFixture(digest) {
  let pr = { state: "open", draft: true, labels: [], body: BODY, head: { sha: HEAD } };
  const out = [];
  let patches = 0;
  const deps = {
    // getFiles: a docs-only diff, so reviewRefusal passes and these tests exercise the digest, not the review gate.
    run: () => 0, log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getComments: () => ({ json: [] }),
    getFiles: () => ({ json: [{ filename: "docs/DECISIONS.md" }] }), getPr: () => ({ json: pr }), getReceipt: (n) => ({ kind: "ready", head: HEAD, planHash: planHash(BODY), ok: true, pr: n, at: new Date().toISOString() }),
    flip: () => { pr = { ...pr, draft: false }; return { json: null }; },
    label: () => { pr = { ...pr, labels: [{ name: "land" }] }; return { json: [] }; },
    patch: (n, body) => { patches++; pr = { ...pr, body }; return { json: {} }; },
    now: () => NOW, env: { CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01ME" }, digest,
  };
  return { deps, out, body: () => pr.body, patches: () => patches };
}

test("--handoff writes the digest: line into the Hand-off in the one PATCH", () => {
  const f = digestFixture(() => LINE);
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], f.deps), 0, f.out.join("\n"));
  assert.equal(f.patches(), 1);
  assert.ok(hasLine(f.body(), LINE), f.body());
  assert.equal(f.out.filter((l) => l === `+ ${LINE}`).length, 1, f.out.join("\n"));
});

test("no transcript: digest: none (no transcript), exit 0; a throwing reader never blocks the land", () => {
  const none = digestFixture(() => "digest: none (no transcript)");
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], none.deps), 0, none.out.join("\n"));
  assert.ok(hasLine(none.body(), "digest: none (no transcript)"), none.body());
  const boom = digestFixture(() => { throw new Error("EACCES"); });
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], boom.deps), 0, boom.out.join("\n"));
  assert.ok(hasLine(boom.body(), "digest: none (unreadable transcript)"), boom.body());
});

test("the CLI reader with no session id in env gives the none line (hermetic)", () => {
  assert.equal(sessionDigest({}, "/nonexistent-home"), "digest: none (no transcript)");
});

test("safeDigest applies transcript-digest's redaction; a non-digest line is refused", () => {
  assert.equal(safeDigest(LINE), LINE);
  assert.equal(safeDigest("digest: skills 1 (x) /root/secret me@example.com"), "digest: skills 1 (x) <path> <email>");
  assert.equal(safeDigest("owner: someone else"), "digest: none (redaction refused)");
  assert.equal(safeDigest("digest: a\nb"), "digest: a b");
});

test("a re-run writes nothing: an existing digest is kept when no other line changes", () => {
  const first = handoffEdit(BODY, { me: "cloud:session_01ME", head: HEAD, now: NOW, digest: LINE });
  assert.ok(first.ops.some((o) => o.flag === "--digest"));
  const again = handoffEdit(first.body, { me: "cloud:session_01ME", head: HEAD, now: NOW, digest: LINE.replace("7 main", "9 main") });
  assert.equal(again.body, first.body);
  assert.equal(again.ops.length, 0);
});

// #13989 m2 (#13152 Cand 3): --handoff --send resolves both targets and prints ready send_message arguments.
test("--handoff --send prints resolved send_message args, WATCH first; an unresolved target names its fallback", async () => {
  const { resolvedSends } = await import("../../tools/ci/ship-pr.mjs");
  const f = fixture(), asked = [];
  f.deps.resolveSend = (to, msg) => { asked.push([to, msg]); return to === "sentinel" ? { code: 1, line: "= brief no-sentinel — none" } : { session_id: "session_orch1", message: msg }; };
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff", "--send"], f.deps), 0, f.out.join("\n"));
  assert.deepEqual(asked, [["sentinel", "WATCH #7 abcdef12"], ["orchestrator", "UNOWNED #7 abcdef1"]]);
  const i = f.out.indexOf("= handoff sends #7 (resolved; WATCH first):");
  assert.ok(i > 0, f.out.join("\n"));
  assert.equal(f.out[i + 1], '  send-unresolved: sentinel "WATCH #7 abcdef12" — = brief no-sentinel — none; subscribe_pr_activity #7 again and stay until its ready run concludes, then send UNOWNED');
  assert.equal(f.out[i + 2], '  send_message: {"session_id":"session_orch1","message":"UNOWNED #7 abcdef1"}   (orchestrator)');
  const g = fixture();
  g.deps.resolveSend = () => { throw new Error("must not resolve without --send"); };
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--handoff"], g.deps), 0, g.out.join("\n"));
  assert.equal(g.out.some((l) => l.startsWith("= handoff sends")), false);
  const h = fixture();
  assert.equal(ship(["--pr", "7", "--apply", "--unsubscribed", "--send"], h.deps), 1);
  assert.equal(h.out.at(-1), "ship refused #7: --send resolves the --handoff sends; run --apply --unsubscribed --handoff --send");
  assert.equal(resolvedSends(7, HEAD, () => { throw new Error("boom"); })[1], 'send-unresolved: orchestrator "UNOWNED #7 abcdef1" — boom; run node tools/ci/brief.mjs send orchestrator "UNOWNED #7 abcdef1" and send what it prints');
});
