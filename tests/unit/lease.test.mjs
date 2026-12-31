// lease — the owner lease grammar and states (tools/ci/lib/lease.mjs; #6887 phases 3 + 4, #7050): `landing` and
// `released`, the adopted-unleased check, and its readers (pr-board, child-health, ship-pr). Pure; no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { handoffLease, leaseOwnerKey, leaseState, leaseWord, ownerEvents, adoptedUnleased, ownerLiveness, LEASE_STATES, OWNER_LEASE_QUIET_MIN, foreignGreenCheck, standDown, ownPushOnly, ADOPTION_MARKER_RE, FOREIGN_GREEN_HOSTS, FOREIGN_GREEN_REASON, hostOutEvent } from "../../tools/ci/lib/lease.mjs";
import { evaluate, brief, leaseLabel } from "../../tools/ci/pr-board.mjs";
import { classifyChild, deadOwnedPrs } from "../../tools/ci/child-health.mjs";
import { main as ship, leaseRefusal } from "../../tools/ci/ship-pr.mjs";
import { main as ghBody, adoptCheck } from "../../tools/ci/gh-body.mjs";
import { ADOPT_RE, RELEASE_RE } from "../../tools/ci/lib/gh-rows.mjs";
import { ownerKey, ownerWriteRefusal, sameOwner } from "../../tools/ci/lib/write-guard.mjs";
import { ROOT } from "../helpers/root.mjs";

const FX = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/pr-board/lease-11-26.json"), "utf8"));
const handoff = (owner) => `## Plan\n- [ ] land: x\n\n\`\`\`handoff\nhead: abc\nowner: ${owner}\nnext: y\n\`\`\``;
const at = (iso, body) => ({ created_at: iso, body });

test("11-26 fixture: every PR that ended at land reads landing (lapsed once its until-time passed, #7837 F2); released only where the newest owner act is `releases PR #n`", () => {
  const now = Date.parse(FX.now);
  for (const f of FX.prs) {
    const labels = f.labels;
    assert.equal(leaseState({ ...handoffLease(f.body), labels, comments: f.comments, number: f.number }, now), f.expect.lease, `#${f.number}`);
  }
  assert.deepEqual(FX.prs.filter((f) => f.expect.lease === "released").map((f) => f.number), [6712]);
  const prs = FX.prs.map((f) => ({ pr: { number: f.number, title: "t", head: { sha: "s", ref: "b" }, labels: f.labels.map((name) => ({ name })), body: f.body }, runs: [], checkRuns: [], comments: f.comments }));
  const rows = evaluate(prs, { now }).rows;
  assert.deepEqual(rows.map((r) => [r.number, r.lease]), FX.prs.map((f) => [f.number, f.expect.lease]).sort((a, b) => a[0] - b[0]));
  assert.equal(leaseLabel(rows.find((r) => r.number === 6712), now), "released", "no time suffix on a released lease");
});

test("owner grammar: `owner: landing …` and `owner: released …` win over labels and the until-time", () => {
  assert.equal(leaseWord("landing claude:session_abcdef12"), "landing");
  assert.equal(leaseWord("none (released by claude:session_x)"), null, "a mid-line word is prose, not the grammar");
  const t = Date.parse("2026-11-27T00:00:00Z");
  assert.equal(leaseState({ ...handoffLease(handoff("landing claude:session_abcdef12")), labels: [] }, t), "landing");
  assert.equal(leaseState({ ...handoffLease(handoff("released claude:session_abcdef12 until 2026-11-27T03:00Z")), labels: ["land"] }, t), "released");
  assert.equal(leaseState({ ...handoffLease(handoff("none")), labels: [] }, t), "none", "owner: none with no release comment stays none");
  assert.equal(leaseState({ ...handoffLease(handoff("claude:s until 2026-11-27T03:00Z")), labels: [] }, t), "live", "the old states are unchanged");
  assert.deepEqual(LEASE_STATES, ["none", "open", "live", "parked", "lapsed", "landing", "released"]);
});

test("ownerEvents: adopts and releases for this PR only, oldest first", () => {
  const evs = ownerEvents([
    at("2026-11-26T02:00:00Z", "releases PR #7 at abc"),
    at("2026-11-26T01:00:00Z", "adopts PR #7 — claude:session_one"),
    at("2026-11-26T03:00:00Z", "adopts PR #8 — claude:session_other"),
    at("2026-11-26T04:00:00Z", "see releases PR #7 above"),
  ], 7);
  assert.deepEqual(evs.map((e) => [e.kind, e.session]), [["adopt", "claude:session_one"], ["release", null]]);
});

// #6849 at 05:52Z: `adopts PR #6849 — claude:session_01BEw9UH2EnmpdF9otmgPFuC` posted, Hand-off still `owner: none`.
const ADOPT_6849 = at("2026-11-26T05:52:08Z", "adopts PR #6849 — claude:session_01BEw9UH2EnmpdF9otmgPFuC at head ef8359cc0baa83807d3e020c4c2c10b2f9e06bbf (red: Pure-node unit suites vm-b2). Triage now.");

test("adopted-unleased: #6849's 05:52Z state is flagged; a written lease or a later release clears it", () => {
  const body = handoff("none");
  assert.deepEqual(adoptedUnleased(body, [ADOPT_6849], 6849), { session: "claude:session_01BEw9UH2EnmpdF9otmgPFuC", at: "2026-11-26T05:52:08Z" });
  assert.equal(adoptedUnleased(handoff("claude-code:session_01BEw9UH2EnmpdF9otmgPFuC until 2026-11-26T09:52Z"), [ADOPT_6849], 6849), null, "Claude provider aliases match");
  assert.equal(adoptedUnleased(handoff("codex:session_01BEw9UH2EnmpdF9otmgPFuC"), [ADOPT_6849], 6849)?.session, "claude:session_01BEw9UH2EnmpdF9otmgPFuC");
  assert.equal(adoptedUnleased(handoff("none (claude:session_01BEw9UH2EnmpdF9otmgPFuC)"), [ADOPT_6849], 6849)?.session, "claude:session_01BEw9UH2EnmpdF9otmgPFuC");
  assert.equal(adoptedUnleased(body, [ADOPT_6849, at("2026-11-26T06:30:00Z", "releases PR #6849 at ef8359cc")], 6849), null);
  assert.equal(adoptedUnleased(body, [], 6849), null, "no adoption: nothing to flag");
  // #9259 R8: `cse_X` and `session_X` are one session on either side.
  assert.equal(adoptedUnleased(handoff("cloud:cse_01BEw9UH2EnmpdF9otmgPFuC until 2026-11-26T09:52Z"), [ADOPT_6849], 6849), null, "a cse_ owner line names the session_ adopter");
  assert.ok(adoptedUnleased(handoff("codex:session_01BEw9UH2EnmpdF9otmgPFuC"), [ADOPT_6849], 6849), "the same suffix on another provider is a different owner");
  assert.equal(adoptedUnleased(handoff("cloud:session_01BEw9UH2EnmpdF9otmgPFuC until 2026-11-26T09:52Z"), [at("2026-11-26T05:52:08Z", "adopts PR #6849 — cloud:cse_01BEw9UH2EnmpdF9otmgPFuC")], 6849), null, "a cse_ adopter is named by a session_ owner line");
  assert.ok(adoptedUnleased(handoff("cloud:cse_01OTHERw9UH2EnmpdF9otm until 2026-11-26T09:52Z"), [ADOPT_6849], 6849), "another id still flags");
  const row = evaluate([{ pr: { number: 6849, title: "t", head: { sha: "s", ref: "b" }, labels: [{ name: "land" }], body }, runs: [], checkRuns: [], comments: [ADOPT_6849] }]).rows[0];
  assert.equal(row.adoptedUnleased, "claude:session_01BEw9UH2EnmpdF9otmgPFuC");
  const fields = brief({ rows: [{ ...row, suggest: "WAIT", why: "" }] }).split("\n")[0].split(" | ");
  assert.equal(fields[5], "lease landing; adopted-unleased: claude:session_01BEw9UH2EnmpdF9otmgPFuC");
});

test("ship-pr refuses an adopted-unleased PR before ready-gate runs; a leased one goes on to ready-gate", () => {
  const out = [];
  let ran = 0;
  const go = (body) => { out.length = 0; return ship(["--pr", "6849"], { run: () => (ran++, 0), log: (l) => out.push(l), closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: () => ({ json: { body, head: { sha: "s" } } }), getComments: () => ({ json: [ADOPT_6849] }) }); };
  assert.equal(go(handoff("none")), 1);
  assert.equal(ran, 0, "ready-gate never ran");
  assert.equal(out[0], "ship refused #6849: adopted-unleased — claude:session_01BEw9UH2EnmpdF9otmgPFuC adopted at 2026-11-26T05:52:08Z but the Hand-off owner: line does not name it.");
  assert.deepEqual(out, leaseRefusal(6849, handoff("none"), [ADOPT_6849]));
  assert.equal(go(handoff("claude:session_01BEw9UH2EnmpdF9otmgPFuC until 2026-11-26T09:52Z")), 0);
  assert.equal(ran, 1);
  assert.equal(ship(["--pr", "6849"], { run: () => (ran++, 0), log: () => {}, closing: () => ({ ok: true, lines: [] }), getFiles: () => ({ json: [] }), getPr: () => ({ json: { body: handoff("none") } }), getComments: () => ({ error: "HTTP 500" }) }), 3, "unreadable comments prevent a ship receipt");
  assert.equal(ran, 1, "the unreadable history stopped the gate from running");
});

test("child-health reads both words: a released owner is skipped, a landing one is NONE", () => {
  const dead = classifyChild({ id: "session_deadDDDD", title: "w", status_bucket: "SESSION_STATUS_BUCKET_FAILED" }, { is_error: true, result: "boom" });
  const prs = [
    { number: 1, title: "a", body: handoff("released claude:session_deadDDDD"), labels: [] },
    { number: 2, title: "b", body: handoff("landing claude:session_deadDDDD"), labels: [] },
    { number: 3, title: "c", body: handoff("claude:session_deadDDDD until 2026-11-26T01:00Z"), labels: [] },
    // #7837 F2 (orchestrator decision): a land PR past its until-time with a dead owner is re-owned; inside it, NONE.
    { number: 4, title: "d", body: handoff("claude:session_deadDDDD until 2026-11-26T01:00Z"), labels: [{ name: "land" }] },
    { number: 5, title: "e", body: handoff("claude:session_deadDDDD until 2999-01-01T00:00Z"), labels: [{ name: "land" }] },
  ];
  assert.deepEqual(deadOwnedPrs([dead], prs).map((r) => [r.pr, r.act, r.lease]), [[2, "NONE", "landing"], [3, "PARK", "lapsed"], [4, "PARK", "lapsed"], [5, "NONE", "landing"]]);
});

test("#7507 member 3: CRLF bodies, trailing notes after the until-time, and whole-token session ids", () => {
  const crlf = handoff("claude:session_a until 2026-11-28T10:00Z").replace(/\n/g, "\r\n");
  assert.deepEqual(handoffLease(crlf), { owner: "claude:session_a", until: "2026-11-28T10:00Z" });
  const noted = handoffLease(handoff("claude:session_a until 2026-11-28T10:00Z (renewed)"));
  assert.deepEqual(noted, { owner: "claude:session_a", until: "2026-11-28T10:00Z" });
  assert.equal(leaseState(noted, Date.parse("2026-11-28T09:00Z")), "live");
  const adopt = (s) => [at("2026-11-28T08:00Z", `adopts PR #9 — claude:${s}`)];
  const body = handoff("claude:session_12 until 2026-11-28T10:00Z");
  assert.deepEqual(adoptedUnleased(body, adopt("session_1"), 9), { session: "claude:session_1", at: "2026-11-28T08:00Z" },
    "session_1 is not named by an owner line that says session_12");
  assert.equal(adoptedUnleased(body, adopt("session_12"), 9), null);
  assert.equal(adoptedUnleased(handoff("landing claude:session_1"), adopt("session_1"), 9), null);
  assert.equal(adoptedUnleased(crlf, adopt("session_a"), 9), null, "a CRLF lease names its adopter");
});

test("#8075 row 1: an `owner: landing …` lease lapses past its until-time; one with no until-time still reads landing", () => {
  const t = Date.parse("2026-12-03T09:00:00Z");
  const lease = (owner) => handoffLease(handoff(owner));
  assert.deepEqual(lease("landing claude:session_abcdef12 until 2026-12-03T12:00:00Z"), { owner: "landing claude:session_abcdef12", until: "2026-12-03T12:00:00Z" });
  assert.equal(leaseState({ ...lease("landing claude:session_abcdef12 until 2026-12-03T12:00:00Z"), labels: ["land"] }, t), "landing");
  assert.equal(leaseState({ ...lease("landing claude:session_abcdef12 until 2026-12-03T08:00:00Z"), labels: ["land"] }, t), "lapsed");
  assert.equal(leaseState({ ...lease("landing cursor:bc-1 until 2026-12-03T08:00:00Z"), labels: [] }, t), "lapsed", "every host lapses alike");
  assert.equal(leaseState({ ...lease("landing claude:session_abcdef12"), labels: ["land"] }, t), "landing", "an old landing lease is not mass re-owned");
  assert.equal(leaseState({ ...lease("released claude:session_abcdef12 until 2026-12-03T08:00:00Z"), labels: [] }, t), "released", "released never lapses");
  // child-health: a dead owner's lapsed landing lease is re-owned like any PR; inside its until-time it stays NONE.
  const dead = classifyChild({ id: "session_deadDDDD", title: "w", status_bucket: "SESSION_STATUS_BUCKET_FAILED" }, { is_error: true, result: "boom" });
  const past = new Date(Date.now() - 3600e3).toISOString();
  const future = new Date(Date.now() + 3600e3).toISOString();
  const rows = deadOwnedPrs([dead], [
    { number: 1, title: "a", body: handoff(`landing claude:session_deadDDDD until ${past}`), labels: [{ name: "land" }] },
    { number: 2, title: "b", body: handoff(`landing claude:session_deadDDDD until ${future}`), labels: [{ name: "land" }] },
  ]);
  assert.deepEqual(rows.map((r) => [r.pr, r.lease, r.act]), [[1, "lapsed", "PARK"], [2, "landing", "NONE"]]);
});

// #9317: the adopter's host spelling and the owner line's may differ (claude-cloud: vs cloud:); the id decides.
test("adoptedUnleased: a claude-cloud: owner line names a cloud: adopter; another id still flags", () => {
  const body = (o) => `\`\`\`handoff\nhead: a\nowner: ${o} until 2026-12-08T09:00Z\nnext: x\n\`\`\``;
  const adopt = [{ body: "adopts PR #9 — cloud:cse_01Q", created_at: "2026-12-08T06:00:00Z" }];
  for (const o of ["claude-cloud:session_01Q", "claude:cse_01Q", "landing claude-code:session_01Q"]) assert.equal(adoptedUnleased(body(o), adopt, 9), null, o);
  assert.ok(adoptedUnleased(body("claude-cloud:session_01R"), adopt, 9));
  assert.ok(adoptedUnleased(body("claude-cloud:session_01Q2"), adopt, 9), "a whole token");
});

// #10861: the reviewer's one liveness check for any host's owner before it adopts (#10844, a live Cursor owner).
test("ownerLiveness: cursor lease future/expired, recent commit, recent comment, no lease; Claude owners take the same test plus get_session", () => {
  const now = Date.parse("2026-12-11T06:00:00Z");
  const old = "2026-12-11T05:00:00Z", recent = "2026-12-11T05:45:00Z";
  const cur = (owner, extra = {}) => ownerLiveness({ ...handoffLease(handoff(owner)), ...extra }, now);
  assert.deepEqual(cur("cursor:bc-123 until 2026-12-11T07:00:00Z"), { host: "cursor", verdict: "live", why: "lease until 2026-12-11T07:00:00Z" });
  assert.equal(cur("cursor:bc-123 until 2026-12-11T05:30:00Z", { headAt: old }).verdict, "gone", "expired lease, stale head");
  assert.equal(cur("cursor:bc-123 until 2026-12-11T05:30:00Z", { headAt: recent }).verdict, "live", "a commit 15 min ago");
  assert.equal(cur("codex:th-9", { headAt: old, comments: [at(recent, "renewed — codex:th-9")] }).verdict, "live", "an owner comment 15 min ago");
  assert.equal(cur("codex:th-9", { headAt: old, comments: [at(recent, "adopts PR #1 — cursor:other")] }).verdict, "gone", "another owner's comment is not this owner's");
  assert.equal(cur("grok:g1", { headAt: old, comments: [at(old, "grok:g1 here")] }).why, "no lease, no activity in 30 min");
  // Claude owners take the same test; get_session `working` is one more live signal, never the only one.
  assert.equal(cur("claude-code:cse_ABC until 2026-12-11T07:00:00Z").verdict, "live", "a cloud lease ahead is live without get_session");
  assert.deepEqual(cur("cloud:session_ABC until 2026-12-11T05:00:00Z", { headAt: old }), { host: "cloud", verdict: "session", why: "get_session session_ABC" });
  assert.equal(cur("cloud:session_ABC until 2026-12-11T05:00:00Z", { headAt: old, sessionStatus: "working" }).verdict, "live");
  assert.deepEqual(cur("cloud:session_ABC until 2026-12-11T05:00:00Z", { headAt: old, sessionStatus: "idle" }), { host: "cloud", verdict: "gone", why: "lease lapsed 2026-12-11T05:00:00Z, no activity in 30 min, get_session idle" });
  assert.equal(cur("cloud:session_ABC", { headAt: recent, sessionStatus: "idle" }).verdict, "live", "a fresh commit beats an idle session");
  assert.equal(cur("released cursor:bc-123").verdict, "gone");
  assert.equal(cur("none").verdict, "gone");
  assert.equal(ownerLiveness({ owner: "-" }, now).verdict, "gone");
});

// #11975: Codex/Cursor/Grok threads write 3-4 h leases and end without shipping; no get_session can ask them, so a
// non-cloud lease holds only while the owner shows activity within OWNER_LEASE_QUIET_MIN. A cloud lease is unchanged.
test("ownerLiveness: a quiet non-cloud owner reads gone despite its lease; a cloud lease still holds", () => {
  const now = Date.parse("2026-12-14T18:00:00Z");
  const ahead = "2026-12-14T21:00:00Z";
  const ago = (min) => new Date(now - min * 60e3).toISOString();
  const cur = (owner, extra = {}) => ownerLiveness({ ...handoffLease(handoff(owner)), ...extra }, now);
  assert.equal(OWNER_LEASE_QUIET_MIN, 60);
  assert.deepEqual(cur(`codex:th-1 until ${ahead}`, { headAt: ago(90) }),
    { host: "codex", verdict: "gone", why: `lease until ${ahead} but quiet 90 min (non-cloud)` });
  assert.equal(cur(`codex:th-1 until ${ahead}`, { headAt: ago(20) }).verdict, "live", "head 20 min old");
  assert.equal(cur(`cursor:bc-7 until ${ahead}`, { headAt: ago(120), comments: [at(ago(10), "renewed — cursor:bc-7")] }).verdict, "live", "an owner comment 10 min old");
  assert.equal(cur(`cursor:bc-7 until ${ahead}`, { headAt: ago(120), comments: [at(ago(10), "adopts PR #1 — codex:other")] }).verdict, "gone", "another owner's comment does not count");
  assert.equal(cur(`grok:g1 until ${ahead}`, { headAt: ago(61) }).verdict, "gone", "grok is non-cloud too");
  assert.deepEqual(cur(`cloud:session_ABC until ${ahead}`, { headAt: ago(90) }),
    { host: "cloud", verdict: "live", why: `lease until ${ahead}` }, "cloud unchanged");
  assert.equal(cur(`claude-code:cse_ABC until ${ahead}`, { headAt: ago(300) }).verdict, "live", "any Claude alias is cloud");
});

// gh-body --release (#11992): a parked owner hands its PR back with one checked PATCH (`owner: released …`) and one
// `releases PR #<n>` comment, so pr-board reads LEASE released, ownerLiveness reads gone and --adopt takes it.
const R_NOW = Date.parse("2026-12-14T20:00:00Z");
const R_ME = "cloud:session_me";
const R_LIVE = "cloud:session_me until 2026-12-14T23:30Z";
const relBody = (owner) => ["## Plan", "- [ ] **now:** x", "- [ ] land: y", "## Hand-off", "```handoff", "head: abc12345", `owner: ${owner}`, "next: wire the HUD row", "```"].join("\n");

function relFixture(owner, { labels = [], comments = [], state = "open", postError = false } = {}) {
  let saved = relBody(owner);
  const writes = [], out = [];
  const pr = () => ({ number: 7, state, body: saved, labels: labels.map((name) => ({ name })), head: { sha: "feedc0de1122", ref: "b" }, title: "t" });
  return {
    writes, out, comments, pr, saved: () => saved,
    deps: {
      get: () => ({ json: pr() }),
      patch: (kind, n, b, allowShrink, expected) => { writes.push(["PATCH", `${kind}/${n}`, b, expected]); saved = b; return { json: {} }; },
      comments: () => ({ json: comments }),
      post: (n, b) => {
        writes.push(["POST", `issues/${n}/comments`, b]);
        if (postError) return { error: "response lost" };
        comments.push({ body: b, created_at: "2026-12-14T20:00:30Z" });
        return { json: {} };
      },
      log: (l) => out.push(l), self: () => R_ME,
    },
  };
}

test("--release on a parked worker's live cloud lease: owner: released, a releases comment, and pr-board reads LEASE released", () => {
  const f = relFixture(R_LIVE);
  assert.equal(ownerLiveness(handoffLease(f.saved()), R_NOW).verdict, "live", "before: a cloud lease ahead blocks the adopt (#11992)");
  assert.equal(ghBody(["--release", "--pr", "7", "--why", "context cap, code left"], f.deps), 0, f.out.join("\n"));
  assert.deepEqual(f.writes.map((w) => `${w[0]} ${w[1]}`), ["PATCH pulls/7", "POST issues/7/comments"]);
  assert.equal(f.writes[0][3], relBody(R_LIVE), "the PATCH carries the body it read");
  assert.equal(f.saved(), relBody(`released ${R_ME}`));
  assert.equal(f.writes[1][2].split("\n")[0], "releases PR #7 — cloud:session_me — context cap, code left");
  assert.equal(Number(RELEASE_RE.exec(f.writes[1][2])[1]), 7);
  const [row] = evaluate([{ pr: f.pr(), comments: f.comments, runs: [], jobs: [], checkRuns: [], statuses: [] }], { now: R_NOW }).rows;
  assert.equal(row.lease, "released", "the Done-when: pr-board reads LEASE released with no orchestrator message");
  assert.equal(ownerLiveness(handoffLease(f.saved()), R_NOW).verdict, "gone");
  const take = adoptCheck({ body: f.saved(), labels: [], comments: f.comments, number: 7, self: "cloud:session_next" }, R_NOW);
  assert.deepEqual([take.ok, take.state], [true, "released"], "the shepherd's --adopt now takes it");
  assert.ok(f.out.some((l) => l.includes('labels[]=needs-owner')), "prints the needs-owner recipe");
});

test("--release re-run writes only what is missing; --dry-run writes nothing", () => {
  const dry = relFixture(R_LIVE);
  assert.equal(ghBody(["--release", "--pr", "7", "--dry-run"], dry.deps), 0);
  assert.equal(dry.writes.length, 0);
  const f = relFixture(R_LIVE);
  assert.equal(ghBody(["--release", "--pr", "7"], f.deps), 0);
  assert.equal(ghBody(["--release", "--pr", "7"], f.deps), 0);
  assert.equal(f.writes.length, 2, "the second run is a no-op");
  const lost = relFixture(`released ${R_ME}`);
  assert.equal(ghBody(["--release", "--pr", "7"], lost.deps), 0);
  assert.deepEqual(lost.writes.map((w) => w[0]), ["POST"], "a released line without its comment gets the comment only");
});

test("--release refuses another owner's lease, a newer adoption, a land PR, a closed PR, and stray ops", () => {
  const other = relFixture("cloud:session_other until 2026-12-14T23:30Z");
  assert.equal(ghBody(["--release", "--pr", "7"], other.deps), 1);
  const adopted = relFixture(R_LIVE, { comments: [{ body: "adopts PR #7 — cloud:session_new head abc1234", created_at: "2026-12-14T19:00:00Z" }] });
  assert.equal(ghBody(["--release", "--pr", "7"], adopted.deps), 1);
  const land = relFixture(R_LIVE, { labels: ["land"] });
  assert.equal(ghBody(["--release", "--pr", "7"], land.deps), 1);
  const closed = relFixture(R_LIVE, { state: "closed" });
  assert.equal(ghBody(["--release", "--pr", "7"], closed.deps), 1);
  const stray = relFixture(R_LIVE);
  assert.equal(ghBody(["--release", "--pr", "7", "--tick", "x"], stray.deps), 1);
  for (const f of [other, adopted, land, closed, stray]) assert.equal(f.writes.length, 0, f.out.join("\n"));
  const cse = relFixture("cloud:cse_me until 2026-12-14T23:30Z");
  assert.equal(ghBody(["--release", "--pr", "7"], cse.deps), 0, "a cse_ alias names the same session");
  const lostPost = relFixture(R_LIVE, { postError: true });
  assert.equal(ghBody(["--release", "--pr", "7"], lostPost.deps), 3, "an unverified comment exits 3 so the caller re-runs");
});

// #12638 / D-080: Bryce's standing grant — `--adopt --foreign-green` takes a live codex:/cursor: lease on a green draft.
const FG_NOW = Date.parse("2026-12-16T08:00:00Z");
const FG_HEAD = "feedc0de1122";
const fgBody = (owner) => ["## Plan", "- [x] a", "- [ ] land: y", "```handoff", "head: feedc0d", `owner: ${owner}`, "next: ship", "```"].join("\n");
const GREEN = [{ name: "fast", status: "completed", conclusion: "success" }, { name: "lint", status: "completed", conclusion: "skipped" }];
function fgFixture(owner, { labels = [], draft = true, runs = GREEN, gate = 0, moveOnGate = false, headAt = "2026-12-16T07:55:00Z" } = {}) {
  let saved = fgBody(owner), head = FG_HEAD;
  const writes = [], out = [], cs = [], gates = [], pushed = [];
  const deps = {
    get: (kind, n) => ({ json: { number: Number(n), state: "open", draft, body: saved, labels: labels.map((name) => ({ name })), head: { sha: head } } }),
    checks: () => ({ json: runs }), statuses: () => ({ json: [] }),
    commit: () => ({ json: { commit: { committer: { date: headAt } } } }),
    readyGate: (n) => { gates.push(n); if (moveOnGate) head = "0123456789ab"; return gate; },
    patch: (kind, n, b) => { writes.push(["PATCH", b]); saved = b; return { json: {} }; },
    comments: () => ({ json: cs }),
    post: (n, b) => { writes.push(["POST", b]); cs.push({ body: b, created_at: "2026-12-16T08:00:30Z" }); return { json: {} }; },
    // #13797: the commits since the first push's base, as GitHub's compare lists them (the base is the adopted head).
    compare: (base, h) => ({ json: { status: "ahead", ahead_by: pushed.length, behind_by: 0, commits: pushed.filter(() => h === head) } }),
    log: (l) => out.push(l), now: () => FG_NOW, self: () => "cloud:session_shepherd",
  };
  // A push without a message is the owner's (no trailer); pass the adopter's own message to push as the adopter.
  return { deps, writes, out, gates, cs, pushed, push: (sha, message = "cursor fix") => { pushed.push({ sha, commit: { message } }); head = sha; } };
}
const LIVE = (host) => `${host}:th_1 until 2026-12-16T10:00:00Z`;

const refusal = (why) => `--foreign-green refused: ${why} (${FOREIGN_GREEN_REASON} covers green codex/cursor drafts only). Nothing written.`;

test("foreignGreenCheck: codex/cursor green draft passes; other hosts, park/hold/land, ready PR, red or pending checks, ready-gate ≠ 0 refuse", () => {
  const ok = { state: "live", labels: [], draft: true, checkRuns: GREEN, readyGateExit: 0 };
  assert.deepEqual(foreignGreenCheck({ ...ok, owner: LIVE("codex") }), { ok: true, host: "codex" });
  assert.deepEqual(foreignGreenCheck({ ...ok, owner: LIVE("cursor") }), { ok: true, host: "cursor" });
  for (const [over, why] of [
    [{ owner: LIVE("cloud") }, "owner cloud:th_1 is not a codex: or cursor: session"],
    [{ owner: LIVE("grok") }, "owner grok:th_1 is not a codex: or cursor: session"],
    [{ labels: ["hold"] }, "label hold"],
    [{ labels: ["needs-decision"], state: "parked" }, "the lease is parked"],
    [{ labels: ["blocked"] }, "label blocked"],
    [{ labels: ["land"], state: "landing" }, "the lease is landing"],
    [{ owner: "landing cursor:th_1 until 2026-12-16T10:00:00Z" }, "the lease is landing"],
    [{ draft: false }, "the PR is not a draft"],
    [{ checkRuns: [] }, "no check runs on the head"],
    [{ checkRuns: [...GREEN, { name: "unit", status: "completed", conclusion: "failure" }] }, "head checks not green: unit (failure)"],
    [{ checkRuns: [...GREEN, { name: "unit", status: "in_progress", conclusion: null }] }, "head checks not green: unit (in_progress)"],
    [{ checkRuns: [{ name: "unit", status: "completed", conclusion: "cancelled" }] }, "head checks not green: unit (cancelled)"],
    [{ readyGateExit: 1 }, "ready-gate exited 1 on the head"],
  ]) assert.equal(foreignGreenCheck({ ...ok, owner: LIVE("cursor"), ...over }).error, refusal(why), why);
});

const adoptLines = (f) => f.writes.find((w) => w[0] === "POST")[1].split("\n");

test("--adopt --foreign-green: a live cursor lease on a green draft (ready-gate 0) is adopted with the grant on the reason: line", () => {
  for (const host of ["cursor", "codex"]) {
    const f = fgFixture(LIVE(host));
    assert.equal(ghBody(["--adopt", "--foreign-green", "--pr", "7"], f.deps), 0, f.out.join("\n"));
    assert.deepEqual(f.gates, ["7"], "ready-gate ran once on the PR");
    assert.deepEqual(f.writes.map((w) => w[0]), ["PATCH", "POST"]);
    assert.deepEqual(handoffLease(f.writes[0][1]), { owner: "cloud:session_shepherd", until: "2026-12-16T12:00Z" });
    assert.deepEqual(standDown(f.writes[0][1], FG_HEAD), { ok: true, sha: FG_HEAD }, "the adoption marker pins the judged head");
    const [first, reason] = adoptLines(f);
    assert.deepEqual(ADOPT_RE.exec(first).slice(1), ["7", "cloud:session_shepherd"]);
    assert.equal(reason, `reason: ${FOREIGN_GREEN_REASON}`);
    assert.equal(FOREIGN_GREEN_REASON, "Bryce standing grant (#12325)");
  }
});

test("--adopt without --foreign-green refuses a live, active cursor lease on the same green draft; ready-gate never runs", () => {
  const f = fgFixture(LIVE("cursor"));
  assert.equal(ghBody(["--adopt", "--pr", "7"], f.deps), 1);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.gates, []);
});

test("--adopt --foreign-green refuses a live cloud lease, hold, needs-decision, a ready PR, a red head and ready-gate 1, writing nothing", () => {
  for (const [why, owner, opts, gateRuns, msg] of [
    ["cloud", LIVE("cloud"), {}, false, refusal(`owner cloud:th_1 is not a codex: or cursor: session`)],
    ["grok", LIVE("grok"), {}, false, refusal(`owner grok:th_1 is not a codex: or cursor: session`)],
    ["hold", LIVE("cursor"), { labels: ["hold"] }, false, refusal("label hold")],
    ["needs-decision", LIVE("cursor"), { labels: ["needs-decision"] }, false, refusal("the lease is parked")],
    ["ready PR", LIVE("cursor"), { draft: false }, false, refusal("the PR is not a draft")],
    ["red head", LIVE("cursor"), { runs: [{ name: "unit", status: "completed", conclusion: "failure" }] }, false, refusal("head checks not green: unit (failure)")],
    ["ready-gate 1", LIVE("cursor"), { gate: 1 }, true, refusal("ready-gate exited 1 on the head")],
  ]) {
    const f = fgFixture(owner, opts);
    assert.equal(ghBody(["--adopt", "--foreign-green", "--pr", "7"], f.deps), 1, why);
    assert.deepEqual(f.writes, [], `${why}: nothing written`);
    assert.equal(f.gates.length, gateRuns ? 1 : 0, `${why}: ready-gate ${gateRuns ? "ran" : "skipped"}`);
    assert.equal(f.out.at(-1), `gh-body: #7 ${msg}`, why);
  }
  const lone = fgFixture(LIVE("cursor"));
  assert.equal(ghBody(["--foreign-green", "--pr", "7"], lone.deps), 1, "--foreign-green needs --adopt");
});

test("stand-down: a head moved during ready-gate refuses the adopt; a push after the adopt makes --stand-down exit 1 (no flip)", () => {
  const during = fgFixture(LIVE("cursor"), { moveOnGate: true });
  assert.equal(ghBody(["--adopt", "--foreign-green", "--pr", "7"], during.deps), 1);
  assert.deepEqual(during.writes, []);
  assert.equal(during.out.at(-1), "gh-body: #7 --foreign-green refused: the head moved while ready-gate ran (feedc0d → 0123456): stand down. Nothing written.");

  const f = fgFixture(LIVE("cursor"));
  assert.equal(ghBody(["--adopt", "--foreign-green", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.equal(ghBody(["--stand-down", "--pr", "7"], f.deps), 0, "the adopted head: go on");
  f.push("0123456789ab");
  assert.equal(ghBody(["--stand-down", "--pr", "7"], f.deps), 1, "the owner pushed: stand down");
  assert.equal(f.out.at(-1), "gh-body: #7 stand down: the head moved since the adopt (feedc0d → 0123456): 1 of 1 new commit(s) lack cloud:session_shepherd's Claude-Session trailer (0123456): another writer pushed; flip nothing");
  const none = fgFixture(LIVE("cursor"));
  assert.equal(ghBody(["--stand-down", "--pr", "7"], none.deps), 1, "no adoption marker refuses");
  assert.equal(standDown(fgBody("x"), FG_HEAD).error, "no adoption marker in the body: adopt first (gh-body.mjs --adopt)");
});

// #13628: a Claude owner written without its `session_` prefix (`claude:01BEw9UKbU7ELPtMss1hYom2`, #13625) named no
// session to sameOwner, so nobody could adopt, release or ship over it. Read side: it normalizes; write side: refused.
const A_ID = "01AAAAAAAAAAAAAAAAAAAAAA", B_ID = "01BBBBBBBBBBBBBBBBBBBBBB";
test("#13628: a bare Claude id reads as session_<id> under any Claude host spelling; other hosts and short ids stay as written", () => {
  assert.equal(ownerKey(`claude:${A_ID}`), `cloud:session_${A_ID}`);
  assert.equal(ownerKey(`cloud:${A_ID}`), `cloud:session_${A_ID}`);
  assert.equal(ownerKey(A_ID), `session_${A_ID}`);
  assert.equal(ownerKey(`cursor:${A_ID}`), `cursor:${A_ID}`, "another host keeps its id");
  assert.equal(ownerKey("claude:01AB"), "claude:01AB", "too short for a session id: left alone (and refused on write)");
  assert.ok(sameOwner(`claude:${A_ID}`, `cloud:session_${A_ID}`), "the #13625 release refusal named one session twice");
  assert.ok(sameOwner(`claude-cloud:${A_ID}`, `session_${A_ID}`));
  assert.ok(!sameOwner(`claude:${A_ID}`, `cloud:session_${B_ID}`));
  assert.equal(leaseOwnerKey(`claude:${A_ID} until 2026-12-18T14:52Z`), `cloud:session_${A_ID}`);
  assert.equal(adoptedUnleased(handoff(`cloud:session_${A_ID} until 2026-12-18T14:52Z`), [at("2026-12-18T10:52:00Z", `adopts PR #9 — claude:${A_ID} head 9e85a97`)], 9), null,
    "an unprefixed adopt is named by its prefixed lease");
});

test("#13628: a lease write normalizes a bare Claude id and refuses a truncated one", () => {
  assert.equal(ownerWriteRefusal(`cloud:session_${A_ID}`), null);
  assert.equal(ownerWriteRefusal("cursor:bc-1"), null);
  assert.ok(ownerWriteRefusal("claude:01AB"), "a truncated Claude id is refused");
  assert.equal(ownerWriteRefusal("cloud:s"), null, "a non-Claude-shaped test id passes (pr-write-clis fixtures)");
  const f = relFixture("none");
  assert.equal(ghBody(["--pr", "7", "--lease", "4h", "--owner", `claude:${A_ID}`], { ...f.deps, now: () => R_NOW }), 0, f.out.join("\n"));
  assert.equal(handoffLease(f.saved()).owner, `cloud:session_${A_ID}`, "normalized on write");
  for (const argv of [["--pr", "7", "--lease", "4h", "--owner", "claude:01AB"], ["--pr", "7", "--set", "owner: claude:01BEw9 until 2026-12-14T23:30Z"],
    ["--adopt", "--pr", "7", "--owner", "cloud:01BEw9UK"], ["--release", "--pr", "7", "--owner", "claude:01X"]]) {
    const g = relFixture("none");
    assert.equal(ghBody(argv, { ...g.deps, now: () => R_NOW }), 1, argv.join(" "));
    assert.equal(g.writes.length, 0, `${argv.join(" ")}: nothing written`);
  }
  const g = relFixture("none");
  assert.equal(ghBody(["--adopt", "--pr", "7", "--owner", `claude:${A_ID}`], { ...g.deps, now: () => R_NOW }), 0, g.out.join("\n"));
  assert.equal(g.writes.at(-1)[2].split("\n")[0].startsWith(`adopts PR #7 — cloud:session_${A_ID} head feedc0d`), true, "the adopt receipt carries the prefix");
});

// #13628 comment 7839001295: adopt by A (unprefixed, never leased) → owner line still B → B pushes → B ships. ship-pr
// refused adopted-unleased, --release refused (A adopted last), --adopt refused the moved head. Cure: B, the lease
// owner, releases over A's adopt once get_session reads A archived, then re-adopts at its own head.
test("#13628: adopt by A → owner line still B → B pushes → B releases over A (archived) → B re-adopts → B ships", () => {
  const B = `cloud:session_${B_ID}`;
  const comments = [
    at("2026-12-14T17:00:00Z", `adopts PR #7 — ${B} head 1111111 (receipt 00000000-0000-4000-8000-000000000001)`),
    at("2026-12-14T19:00:00Z", `adopts PR #7 — claude:${A_ID} head 9e85a97 (receipt 00000000-0000-4000-8000-000000000002)`),
  ];
  const marker = `<!-- adoption: 9e85a97000000000000000000000000000000000 ${"a".repeat(64)} 00000000-0000-4000-8000-000000000002 -->`;
  const f = relFixture(`${B} until 2026-12-14T23:30Z`, { comments });
  f.deps.self = () => B;
  f.deps.now = () => R_NOW;
  const base = f.deps.get;
  let body = `${f.saved()}\n\n${marker}`;
  f.deps.get = () => ({ json: { ...base().json, body, head: { sha: "feacc13c0000", ref: "b" } } });
  const patch = f.deps.patch;
  f.deps.patch = (...a) => { body = a[2]; return patch(...a); };
  // The deadlock, as it was.
  assert.ok(adoptedUnleased(body, comments, 7), "ship-pr refuses: adopted-unleased");
  assert.ok(leaseRefusal(7, body, comments).length);
  assert.equal(ghBody(["--release", "--pr", "7"], f.deps), 1);
  assert.ok(f.out.at(-1).endsWith(`--release --pr 7 --owner-archived session_${A_ID}`), "the refusal names the cure");
  assert.equal(ghBody(["--adopt", "--pr", "7"], f.deps), 3, "adopt still refuses the moved head");
  assert.equal(f.writes.length, 0);
  // Misuse writes nothing: another id, or the caller's own id.
  assert.equal(ghBody(["--release", "--pr", "7", "--owner-archived", `session_${"01C".padEnd(24, "C")}`], f.deps), 1);
  assert.equal(ghBody(["--release", "--pr", "7", "--owner-archived", "not-a-session"], f.deps), 1);
  assert.equal(f.writes.length, 0);
  // The cure: an unprefixed id names A too.
  assert.equal(ghBody(["--release", "--pr", "7", "--owner-archived", A_ID, "--why", "re-adopt at feacc13"], f.deps), 0, f.out.join("\n"));
  assert.equal(f.writes.at(-1)[2].split("\n")[0], `releases PR #7 — ${B} — re-adopt at feacc13; adopt by cloud:session_${A_ID} void (archived, never leased)`);
  assert.equal(ghBody(["--adopt", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.equal(handoffLease(body).owner, B);
  assert.equal(standDown(body, "feacc13c0000").ok, true, "the marker pins the new head");
  assert.equal(adoptedUnleased(body, comments, 7), null, "B ships");
  assert.deepEqual(leaseRefusal(7, body, comments), []);
});

test("#13628: --release --owner-archived refuses when the caller does not hold the lease or the PR has no owner", () => {
  const adopt = [at("2026-12-14T19:00:00Z", `adopts PR #7 — claude:${A_ID} head abc1234`)];
  const other = relFixture(`cloud:session_${B_ID} until 2026-12-14T23:30Z`, { comments: [...adopt] });
  assert.equal(ghBody(["--release", "--pr", "7", "--owner-archived", A_ID], other.deps), 1, "R_ME is not the lease owner");
  const none = relFixture("none", { comments: [...adopt] });
  assert.equal(ghBody(["--release", "--pr", "7", "--owner-archived", A_ID], none.deps), 1, "no lease to keep");
  assert.equal(other.writes.length + none.writes.length, 0);
});

// #13797 part 2: a --foreign-green adopter's own push (its Claude-Session trailer on every new commit) stays adopted.
const OWN_MSG = "review fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_shepherd";
const cmpOf = (...msgs) => ({ status: "ahead", ahead_by: msgs.length, behind_by: 0, commits: msgs.map((message, i) => ({ sha: `c0ffee${i}0000`, commit: { message } })) });

test("#13797: ownPushOnly / standDown pass a head moved only by the adopter's trailered commits; a foreign or untrailered commit refuses", () => {
  assert.deepEqual(ownPushOnly(cmpOf(OWN_MSG, OWN_MSG), "cloud:session_shepherd until 2026-12-16T12:00Z"), { ok: true, count: 2 });
  assert.deepEqual(ownPushOnly(cmpOf(OWN_MSG.replace("session_shepherd", "shepherd")), "cloud:session_shepherd"), { error: "1 of 1 new commit(s) lack cloud:session_shepherd's Claude-Session trailer (c0ffee0): another writer pushed" }, "a trailer must name session_<id>");
  for (const [why, cmp, owner, err] of [
    ["an untrailered commit", cmpOf(OWN_MSG, "cursor fix"), "cloud:session_shepherd", "1 of 2 new commit(s) lack cloud:session_shepherd's Claude-Session trailer (c0ffee1): another writer pushed"],
    ["another session's trailer", cmpOf(OWN_MSG.replace("shepherd", "other")), "cloud:session_shepherd", "1 of 1 new commit(s) lack cloud:session_shepherd's Claude-Session trailer (c0ffee0): another writer pushed"],
    ["two trailers, one foreign", cmpOf(`${OWN_MSG}\nClaude-Session: https://claude.ai/code/session_other`), "cloud:session_shepherd", "1 of 1 new commit(s) lack cloud:session_shepherd's Claude-Session trailer (c0ffee0): another writer pushed"],
    ["a non-cloud adopter", cmpOf(OWN_MSG), "cursor:th_1", "the adopter cursor:th_1 is not a cloud: session, so no Claude-Session trailer can prove its push"],
    ["a diverged head", { ...cmpOf(OWN_MSG), status: "diverged", behind_by: 2 }, "cloud:session_shepherd", "the adopted head is not an ancestor of the new head (compare diverged)"],
    ["a truncated list", { ...cmpOf(OWN_MSG), ahead_by: 300 }, "cloud:session_shepherd", "the compare lists 1 of 300 new commits"],
    ["no compare", null, "cloud:session_shepherd", "the adopted head is not an ancestor of the new head (compare unread)"],
  ]) assert.deepEqual(ownPushOnly(cmp, owner), { error: err }, why);
  const f = fgFixture(LIVE("cursor"));
  assert.equal(ghBody(["--adopt", "--foreign-green", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  const body = f.writes[0][1];
  assert.deepEqual(standDown(body, "c0ffee000000", { compare: cmpOf(OWN_MSG) }), { ok: true, sha: "c0ffee000000", ownPush: 1 });
  assert.equal(standDown(body, "c0ffee000000").error, "stand down: the head moved since the adopt (feedc0d → c0ffee0); the owner pushed, flip nothing", "no compare: the old refusal");
  assert.equal(standDown(body, "c0ffee000000", { compare: cmpOf("cursor fix") }).error, "stand down: the head moved since the adopt (feedc0d → c0ffee0): 1 of 1 new commit(s) lack cloud:session_shepherd's Claude-Session trailer (c0ffee0): another writer pushed; flip nothing");
});

test("#13797: --stand-down exits 0 on the adopter's own push and names the re-pin; --adopt --head re-pins the marker so ship-pr's stand-down passes", () => {
  const f = fgFixture(LIVE("cursor"));
  assert.equal(ghBody(["--adopt", "--foreign-green", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  f.push("a2f4dda00000", OWN_MSG);
  assert.equal(ghBody(["--stand-down", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  assert.equal(f.out.at(-1), "gh-body: #7 head a2f4dda moved by 1 commit(s) of the adopter's own: still adopted. ship-pr reads the marker: re-pin it first: node tools/ci/gh-body.mjs --adopt --pr 7 --head");
  const before = f.writes.length;
  assert.equal(ghBody(["--adopt", "--pr", "7"], f.deps), 0, "a plain --adopt: already yours");
  assert.equal(f.out.at(-1), "gh-body: PR #7 is already yours (live); renew with --pr 7 --lease 4h --head");
  assert.equal(f.writes.length, before, "a plain --adopt writes nothing and leaves the marker on the old head");
  assert.equal(ghBody(["--adopt", "--pr", "7", "--head"], f.deps), 0, f.out.join("\n"));
  const [patch, post] = f.writes.slice(before);
  assert.equal(patch[0], "PATCH");
  assert.deepEqual(standDown(patch[1], "a2f4dda00000"), { ok: true, sha: "a2f4dda00000" }, "the marker pins the pushed head");
  assert.deepEqual(handoffLease(patch[1]), { owner: "cloud:session_shepherd", until: "2026-12-16T12:00Z" }, "the lease renewed");
  const lines = post[1].split("\n");
  const marker = ADOPTION_MARKER_RE.exec(patch[1]);
  assert.equal(lines[0], `adopts PR #7 — cloud:session_shepherd head a2f4dda (receipt ${marker[3]})`, "the receipt names the new marker's id");
  assert.equal(lines[1], `reason: ${FOREIGN_GREEN_REASON}`, "the grant line carries over (ship-pr reads it)");
  assert.equal(lines[2], "re-pin: own push feedc0d → a2f4dda (1 commit(s), each with this session's Claude-Session trailer; #13797)");
  assert.equal(ghBody(["--adopt", "--pr", "7", "--head"], f.deps), 0, "a second re-pin at the same head writes nothing");
  assert.equal(f.writes.length, before + 2);
});

test("#13797: --adopt --head refuses a foreign push, another owner's lease and misuse, writing nothing", () => {
  const f = fgFixture(LIVE("cursor"));
  assert.equal(ghBody(["--adopt", "--foreign-green", "--pr", "7"], f.deps), 0, f.out.join("\n"));
  f.push("a2f4dda00000", OWN_MSG);
  f.push("0123456789ab");
  const before = f.writes.length;
  assert.equal(ghBody(["--stand-down", "--pr", "7"], f.deps), 1, "one owner commit on top stands the adopter down");
  assert.equal(ghBody(["--adopt", "--pr", "7", "--head"], f.deps), 1);
  assert.equal(f.out.at(-1), "gh-body: #7 --adopt --head refused: the head moved feedc0d → 0123456: 1 of 2 new commit(s) lack cloud:session_shepherd's Claude-Session trailer (0123456): another writer pushed. Nothing written.");
  const other = fgFixture(LIVE("cursor"));
  assert.equal(ghBody(["--adopt", "--pr", "7", "--head"], other.deps), 1);
  assert.equal(other.out.at(-1), "gh-body refused: PR #7 lease is live (owner: cursor:th_1 until 2026-12-16T10:00:00Z); the lease runs until 2026-12-16T10:00:00Z and the owner is quiet 5 min, under 60 (non-cloud). Nothing written.", "another owner's live lease refuses first");
  assert.equal(ghBody(["--adopt", "--foreign-green", "--pr", "7", "--head"], other.deps), 1);
  assert.equal(other.out.at(-1), "gh-body: --adopt --head re-pins your own adoption; it takes no --foreign-green");
  assert.equal(f.writes.length, before);
  assert.deepEqual(other.writes, []);
});

test("#14319: a live lease reads gone while Bryce's own host-out:<host> label stands; any other reading leaves it live", () => {
  const now = Date.parse("2026-12-21T20:00:00Z");
  const ev = (host, extra = {}) => ({ id: 5, event: "labeled", label: { name: `host-out:${host}` }, actor: { login: "brycejmurrin" }, performed_via_github_app: null, created_at: "2026-12-21T19:00:00Z", ...extra });
  const read = (owner, labels, events, host = "cursor") =>
    ownerLiveness({ owner, until: "2026-12-21T23:00:00Z", headAt: "2026-12-21T19:55:00Z", hostOut: hostOutEvent(labels, events, host) }, now);
  const on = ["host-out:cursor"], mine = ev("cursor");
  assert.deepEqual(read("cursor:bc-1", on, [mine]), { host: "cursor", verdict: "gone", why: "host-out:cursor set by Bryce 2026-12-21T19:00:00Z (#1780, event 5)" });
  assert.equal(read("cursor:bc-1", [{ name: "host-out:cursor" }], [mine]).verdict, "gone", "label objects read too");
  const agent = ev("cursor", { performed_via_github_app: { slug: "claude" }, created_at: "2026-12-21T19:30:00Z" });
  assert.equal(read("cursor:bc-1", on, [agent]).verdict, "live", "an agent's add");
  assert.equal(read("cursor:bc-1", on, [mine, agent]).verdict, "live", "an agent's re-add is the newest event");
  assert.equal(read("cursor:bc-1", [], [mine]).verdict, "live", "the label is off the issue");
  assert.equal(read("cursor:bc-1", ["host-out:codex"], [ev("codex")]).verdict, "live", "another host is out");
  assert.equal(read("cursor:bc-1", ["host-out:codex"], [ev("codex")], "codex").verdict, "live", "another host's event passed in");
  assert.equal(read("cursor:bc-1", on, null).verdict, "live", "events unread");
  assert.equal(read("antigravity:e7", ["host-out:antigravity"], [ev("antigravity")], "antigravity").verdict, "gone", "#15967: Antigravity's label voids its leases");
  assert.equal(hostOutEvent(["host-out:cloud"], [ev("cloud")], "cloud"), null);
  assert.equal(ownerLiveness({ owner: "cloud:session_a", until: "2026-12-21T23:00:00Z", hostOut: ev("cloud") }, now).verdict, "live", "a cloud lease is never voided");
});

test("#15967: the shared host list does not widen Bryce's foreign-green grant (D-080)", () => {
  assert.deepEqual(FOREIGN_GREEN_HOSTS, ["codex", "cursor"]);
});
