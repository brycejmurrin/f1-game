// pr-board OWNER-GONE (#8019 C1): an open PR whose Hand-off owner session is archived, absent from the saved
// list_sessions pages, or none is flagged for the PR sentinel's watch. Rows are evaluate()'s shape (owner without the
// until-time); session rows are the list_sessions shape measured 2026-12-01 (`session_status: SESSION_STATUS_ARCHIVED`).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { liveSentinel, ownerGone, ownerGoneLines, ownerless, ownerlessDraft, evaluate, brief, foreignLapsed, foreignLapsedLines, FOREIGN_RED_HOURS, needsOrchRow, needsOrchLines, needsOrchUnread, printedExit, MAX_BOARD_COMMENT_PAGES, measureNeedsOrch, unlabelledRequests, REQUEST_SCAN_DAYS, ACK_DEADLINE_MIN, coverage, coverageLines, liveShepherd, ownerUnknownLines, boardStderr, parseArgs, coverageRecorded } from "../../tools/ci/pr-board.mjs";
import { blockScope } from "../../tools/ci/lib/roles.mjs";

const S = (id, status) => ({ id, session_status: `SESSION_STATUS_${status}` });
const SESSIONS = [S("session_017Live0001", "RUNNING"), S("session_017Gone0001", "ARCHIVED"), { id: "session_017Gone0002", status: "archived" }];

test("ownerGone: archived, missing and none are flagged; live and other hosts are not", () => {
  const rows = [
    { number: 8005, owner: "cloud:session_017Gone0001" },
    { number: 7971, owner: "landing claude:session_017Gone0002" },
    { number: 7999, owner: "cloud:session_017Never0001" },
    { number: 7991, owner: "-" },
    { number: 7987, owner: "none" },
    { number: 7955, owner: "released cloud:session_017Live0001" },
    { number: 8010, owner: "cloud:session_017Live0001" },
    { number: 8012, owner: "cursor:bc-1234" },
  ];
  const gone = ownerGone(rows, SESSIONS);
  assert.deepEqual(gone.map((g) => [g.number, g.why]), [[8005, "archived"], [7971, "archived"], [7999, "missing"], [7991, "none"], [7987, "none"], [7955, "none"]]);
  assert.equal(ownerGoneLines(gone)[0], "UNOWNED-DEAD #8005 cloud:session_017Gone0001 (archived) → WATCH #8005");
  assert.equal(ownerGoneLines(gone)[1], "OWNER-UNKNOWN #7999 cloud:session_017Never0001 (missing from saved sessions) → reconcile owner and head");
  assert.equal(ownerless(rows[2], gone.find((r) => r.number === 7999)), null);
  assert.equal(ownerGoneLines(gone).at(-1), "AT-LAND 1 PR(s) whose owner left at land (expected): #7971 → no live sentinel known: WATCH each, or launch one with SCOPE #7971");
});

// #9173 orchestrator notes: an owner archived after `land` is expected (the sentinel reconciles it), one folded line.
test("ownerGoneLines: AT-LAND rows fold into one line naming the live sentinel", () => {
  const rows = [
    { number: 1, owner: "landing cloud:session_017Gone0001", land: true },
    { number: 2, owner: "cloud:session_017Gone0002", land: true },
    { number: 3, owner: "cloud:session_017Gone0001" },
    { number: 4, owner: "none", land: true },
  ];
  const gone = ownerGone(rows, SESSIONS);
  assert.deepEqual(gone.map((g) => [g.number, g.atLand]), [[1, true], [2, true], [3, false], [4, true]]);
  const sentinel = liveSentinel([...SESSIONS, { id: "session_017Sent0001", tags: ["apex:task-pr-sentinel"], session_status: "SESSION_STATUS_RUNNING" }]);
  assert.equal(sentinel, "session_017Sent0001");
  assert.deepEqual(ownerGoneLines(gone, { sentinel }), ["UNOWNED-DEAD #3 cloud:session_017Gone0001 (archived) → WATCH #3",
    "AT-LAND 3 PR(s) whose owner left at land (expected): #1, #2, #4 → sentinel session_017Sent0001 reconciles them (HOW 4b); send nothing"]);
  assert.equal(ownerGoneLines(gone, { sentinel: { id: "session_017Unlisted01", live: false } }).at(-1),
    "AT-LAND 3 PR(s) whose owner left at land (expected): #1, #2, #4 → verify recorded sentinel session_017Unlisted01 with get_session before routing WATCH");
  const failed = ownerGone([{ number: 5, owner: "landing cloud:session_017Fail0001", land: true }], [{ id: "session_017Fail0001", status_bucket: "SESSION_STATUS_BUCKET_FAILED" }]);
  assert.deepEqual(ownerGoneLines(failed, { sentinel }), ["UNOWNED-DEAD #5 landing cloud:session_017Fail0001 (failed) → WATCH #5"], "a failed owner is still a death, not AT-LAND");
});

test("liveSentinel: a recorded id counts when no saved row is tagged; an archived one does not", () => {
  assert.equal(liveSentinel(SESSIONS, new Set(["session_017Live0001"])), "session_017Live0001");
  assert.equal(liveSentinel(SESSIONS, new Set(["session_017Gone0001"])), null);
  assert.equal(liveSentinel(SESSIONS, new Set(["session_017Unlisted01"])), null, "an unlisted recorded id still needs verification");
  assert.equal(liveSentinel(SESSIONS), null);
});

// #1780 c7405520684 rank 4 (retro #8584 D1): child-health's DEAD test, not a `cloud:` owner line, decides liveness.
test("ownerGone: a failed or disconnected owner session is UNOWNED-DEAD", () => {
  const sessions = [{ id: "session_017Fail0001", status_bucket: "SESSION_STATUS_BUCKET_FAILED" }, { id: "session_017Lost0001", status_bucket: "SESSION_STATUS_BUCKET_WORKING", connection_status: "disconnected" }, ...SESSIONS];
  const gone = ownerGone([{ number: 1, owner: "cloud:session_017Fail0001" }, { number: 2, owner: "landing cloud:session_017Lost0001" }, { number: 3, owner: "cloud:session_017Live0001" }], sessions);
  assert.deepEqual(ownerGoneLines(gone), ["UNOWNED-DEAD #1 cloud:session_017Fail0001 (failed) → WATCH #1", "UNOWNED-DEAD #2 landing cloud:session_017Lost0001 (disconnected) → WATCH #2"]);
});

test("ownerless: the sentinel's reconcile test", () => {
  const gone = ownerGone([{ number: 1, owner: "cloud:session_017Gone0001" }], SESSIONS)[0];
  assert.equal(ownerless({ number: 1, owner: "cloud:session_017Gone0001" }, gone), true, "a dead owner with saved sessions");
  assert.equal(ownerless({ number: 1, owner: "cloud:session_017Gone0001" }), false, "without saved sessions a cloud owner is trusted");
  for (const owner of ["landing cloud:session_017Live0001", "released cloud:session_017Live0001", "none", "bot:land", "-", ""]) assert.equal(ownerless({ number: 2, owner }), true, owner);
  assert.equal(ownerless({ number: 3, owner: "cloud:session_017Live0001" }), false);
  assert.equal(ownerless({ number: 4, owner: "-", draft: true }), null, "a draft is its worker's");
  assert.equal(ownerless({ number: 5, owner: "codex:thread-1" }), null, "another host: FOREIGN-LAPSED");
  assert.equal(ownerless({ number: 6, owner: "cursor:bc-1", land: true }), true, "a ready land PR on another host: its host never subscribes here (#10886 a)");
  assert.equal(ownerless({ number: 7, owner: "landing codex:thread-1", land: true }), true);
  assert.equal(ownerless({ number: 8, owner: "grok:g-1", land: true, draft: true }), null, "a foreign draft stays null");
  assert.equal(ownerless({ number: 9, owner: "cloud:session_017Live0001", branch: "train/20261211T0453-1-2" }), true, "a train/ PR is always ownerless (#10886 c)");
  assert.equal(ownerless({ number: 10, owner: "-", draft: true, branch: "train/x" }), true);
});

test("ownerGone reads the owner evaluate() takes from a real Hand-off block", () => {
  const body = "## Plan\n- [ ] land: x\n\n```handoff\nhead: abc\nowner: cloud:session_017Gone0001 until 2026-12-01T20:00:00Z\nnext: land\n```";
  const { rows } = evaluate([{ pr: { number: 8005, title: "t", body, draft: false, labels: [{ name: "land" }], head: { sha: "a".repeat(40), ref: "b" } }, runs: [], checks: [], jobs: [], statuses: [], comments: [] }], { now: Date.parse("2026-12-01T18:00:00Z") });
  assert.equal(rows[0].owner, "cloud:session_017Gone0001");
  assert.deepEqual(ownerGone(rows, SESSIONS).map((g) => g.why), ["archived"]);
});

// FOREIGN-LAPSED (#8075 row 3): a cursor:/codex:/grok: owner's lapsed lease, or its land PR with a refused gate.
test("foreignLapsed: other hosts' lapsed leases and refused land gates are routed to their runner; Claude owners are not", () => {
  const rows = [
    { number: 1, owner: "cursor:bc-1", lease: "lapsed" },
    { number: 2, owner: "landing grok:DAD", lease: "landing", land: true, merge: { state: "refused" } },
    { number: 3, owner: "codex:thread-7", lease: "lapsed", land: true, merge: { state: "refused" } },
    { number: 4, owner: "cursor:bc-2", lease: "live" },
    { number: 5, owner: "cloud:session_017Gone0001", lease: "lapsed" },
    { number: 6, owner: "released cursor:bc-3", lease: "released" },
    { number: 7, owner: "landing cursor:bc-4", lease: "landing", land: true, merge: { state: "passed" } },
  ];
  const out = foreignLapsed(rows);
  assert.deepEqual(out.map((f) => [f.number, f.host, f.why]), [[1, "cursor", "lease lapsed"], [2, "grok", "land, gate refused"], [3, "codex", "lease lapsed; land, gate refused"]]);
  assert.deepEqual(foreignLapsedLines(out), [
    "FOREIGN-LAPSED #1 cursor:bc-1 (lease lapsed) → DAD (Grok launcher)",
    "FOREIGN-LAPSED #2 landing grok:DAD (land, gate refused) → DAD (Grok launcher)",
    "FOREIGN-LAPSED #3 codex:thread-7 (lease lapsed; land, gate refused) → scoped takeover",
  ]);
});

// #10510 F2-3: a foreign draft red on ci.yml past FOREIGN_RED_HOURS is listed whatever its (live) lease.
test("foreignLapsed: a live-lease red foreign draft past the window is listed; a fresh red or a green one is not", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  const ago = (h) => new Date(now - h * 3600e3).toISOString();
  const rows = [
    { number: 1, owner: "cursor:bc-9", lease: "live", draft: true, ci: "failure", ciAt: ago(5) },
    { number: 2, owner: "codex:thread-9", lease: "live", draft: true, ci: "failure", ciAt: ago(FOREIGN_RED_HOURS - 0.5) },
    { number: 3, owner: "grok:DAD", lease: "live", draft: true, ci: "success", ciAt: ago(5) },
    { number: 4, owner: "cloud:session_017Live0001", lease: "live", draft: true, ci: "failure", ciAt: ago(5) },
    { number: 5, owner: "codex:thread-10", lease: "lapsed", draft: true, ci: "failure", ciAt: ago(3) },
  ];
  assert.deepEqual(foreignLapsedLines(foreignLapsed(rows, { now })), [
    "FOREIGN-LAPSED #1 cursor:bc-9 (ci red 5h) → DAD (Grok launcher)",
    "FOREIGN-LAPSED #5 codex:thread-10 (lease lapsed; ci red 3h) → scoped takeover",
  ]);
});

test("foreignLapsed reads evaluate()'s rows: a landing cursor lease past its until-time, printed by --brief", () => {
  const body = "## Plan\n- [ ] land: x\n\n```handoff\nhead: abc\nowner: landing cursor:bc-77 until 2026-12-03T06:00:00Z\nnext: land\n```";
  const { rows } = evaluate([{ pr: { number: 8263, title: "t", body, draft: false, labels: [{ name: "land" }], head: { sha: "a".repeat(40), ref: "b" } }, runs: [], checks: [], jobs: [], statuses: [], comments: [] }], { now: Date.parse("2026-12-03T09:00:00Z") });
  assert.equal(rows[0].lease, "lapsed");
  const lines = brief({ rows }, { now: Date.parse("2026-12-03T09:00:00Z") }).split("\n");
  assert.equal(lines[1], "FOREIGN-LAPSED #8263 landing cursor:bc-77 (lease lapsed) → DAD (Grok launcher)");
  assert.equal(lines.length, 3, "one PR line, one FOREIGN-LAPSED line, the tally");
});

// NEEDS-ORCH (#8075 row 9): the needs-orchestrator queue, acked or pending, STALE past one LIGHT cycle.
const C = (id, at, body) => ({ id, created_at: at, body });
const NOW = Date.parse("2026-12-03T09:00:00Z");

test("needsOrchRow: pending, stale, and acknowledged by exact comment ID or nonce", () => {
  assert.equal(ACK_DEADLINE_MIN, 30);
  const issue = { number: 7854, title: "cross-host coordination", created_at: "2026-12-01T00:00:00Z" };
  const fresh = needsOrchRow(issue, [C(1, "2026-12-03T08:50:00Z", "nonce p1-a: please route #8263")], NOW);
  assert.deepEqual([fresh.state, fresh.age, fresh.kind], ["pending", "10m", "issue"]);
  assert.equal(needsOrchRow(issue, [C(1, "2026-12-02T02:53:00Z", "request p1-b")], NOW).state, "STALE");
  const standing = [C(1, "2026-12-02T02:53:00Z", "request p1-b"), C(2, "2026-12-02T03:19:00Z", "orchestrator-ack: p1-b routed"),
    C(3, "2026-12-02T05:00:00Z", "request p1-c"), C(4, "2026-12-02T05:49:00Z", "orchestrator-ack: 3"), C(5, "2026-12-02T06:00:00Z", "orchestrator: FYI")];
  assert.equal(needsOrchRow(issue, standing, NOW).state, "acked", "every request has an ack after it");
  const later = needsOrchRow(issue, [...standing, C(6, "2026-12-03T07:00:00Z", "request p1-d")], NOW);
  assert.deepEqual([later.state, later.age], ["STALE", "2h"], "an ack for an earlier request leaves a later one pending");
  const overlap = [C(12, "2026-12-03T07:40:00Z", "nonce: older"), C(13, "2026-12-03T08:52:00Z", "request-id: newer"),
    C(14, "2026-12-03T08:57:00Z", "orchestrator-ack: older"), C(15, "2026-12-03T08:58:00Z", "orchestrator-ack: unrelated")];
  assert.deepEqual([needsOrchRow(issue, overlap, NOW).state, needsOrchRow(issue, overlap, NOW).at], ["pending", overlap[1].created_at]);
  assert.equal(needsOrchRow(issue, [overlap[0], overlap[1], C(14, overlap[2].created_at, "orchestrator-ack: #13")], NOW).at, overlap[0].created_at);
  assert.equal(needsOrchRow(issue, [...overlap, C(16, "2026-12-03T08:59:00Z", "orchestrator-ack: newer")], NOW).state, "acked");
  const bare = needsOrchRow({ number: 9, title: "x", created_at: "2026-12-03T08:45:00Z", pull_request: {} }, [], NOW);
  assert.deepEqual([bare.state, bare.kind, bare.age], ["pending", "PR", "15m"], "no comment: the item's creation is the request");
  assert.deepEqual(needsOrchLines([later, fresh]), [
    "NEEDS-ORCH #7854 2h STALE (issue) — cross-host coordination [requests p1-d] → orchestrator-ack: <request-id> · <ruling> within 30 min",
    "NEEDS-ORCH #7854 10m pending (issue) — cross-host coordination [requests p1-a]",
  ]);
  assert.equal(needsOrchLines([needsOrchRow(issue, { error: "HTTP 502" }, NOW)])[0], "NEEDS-ORCH #7854 2d unknown (issue) — cross-host coordination (read error: HTTP 502)");
});

test("needsOrchRow keeps the oldest unmatched request after duplicate ACKs and unrelated comments", () => {
  const issue = { number: 9, created_at: "2026-12-03T05:00:00Z" };
  const a = C(10, "2026-12-03T07:59:00Z", "request-id: A");
  const b = C(11, "2026-12-03T08:00:00Z", "request-id: B");
  const ack = C(12, b.created_at, "orchestrator-ack: A");
  const noise = C(14, "2026-12-03T08:59:00Z", "Thanks for the status update");
  const rows = [noise, C(13, b.created_at, "orchestrator-ack: 10"), ack, a, b];
  const result = needsOrchRow(issue, rows, NOW);
  assert.equal(result.state, "STALE");
  assert.deepEqual(result.pending, [{ id: "11", nonce: "B", at: b.created_at }]);
  assert.equal(needsOrchRow(issue, [...rows, C(15, b.created_at, "orchestrator-ack: 11")], NOW).state, "acked");
  assert.equal(needsOrchRow(issue, [C(9, b.created_at, "orchestrator-ack: B"), b], NOW).state, "STALE");
});

test("#9684: a quoted or fenced marker is an example, never a Board request", () => {
  const issue = { number: 9, created_at: "2026-12-03T05:00:00Z" };
  const ask = C(10, "2026-12-03T08:00:00Z", " \r\n\r\nrequest-id: tracked\r\nPlease route.");
  const ack = C(13, "2026-12-03T08:20:00Z", "orchestrator-ack: tracked");
  const examples = [
    "Here is an example:\n```text\nrequest-id: example\n```",
    "> request-id: example",
    "Try `request-id: example` in a comment.",
    "Indented fence:\n  ~~~\n  nonce: example\n  ~~~\nthanks",
  ];
  for (const [i, text] of examples.entries()) {
    const example = C(i + 20, "2026-12-03T08:10:00Z", text);
    assert.deepEqual(needsOrchRow(issue, [example], NOW).pending, []);
    const result = needsOrchRow(issue, [ask, ack, example], NOW);
    assert.deepEqual([result.state, result.pending], ["acked", []]);
  }
  const legacy = C(30, "2026-12-03T08:40:00Z", "Could someone coordinate with the owner?");
  const wrong = C(31, "2026-12-03T08:45:00Z", "orchestrator-ack: 999");
  const legacyAck = C(32, "2026-12-03T08:46:00Z", "orchestrator-ack: 30");
  assert.deepEqual(needsOrchRow(issue, [legacy, wrong], NOW).pending, [{ id: "30", nonce: null, at: legacy.created_at }]);
  assert.equal(needsOrchRow(issue, [legacy, legacyAck], NOW).state, "acked");

  const same = C(11, "2026-12-03T08:01:00Z", "request-id: tracked");
  const exact = C(14, "2026-12-03T08:21:00Z", "orchestrator-ack: 10");
  const unrelated = C(15, "2026-12-03T08:22:00Z", "orchestrator-ack: 11-unrelated");
  assert.deepEqual(needsOrchRow(issue, [ask, same, ack], NOW).pending.map((r) => r.id), ["10", "11"]);
  assert.deepEqual(needsOrchRow(issue, [ask, same, ack, exact, unrelated], NOW).pending.map((r) => r.id), ["11"]);
});

test("#9684: labelled Board inventory reads every page or reports unknown", () => {
  const first = Array.from({ length: 100 }, (_, i) => ({ number: 100 - i }));
  const last = { number: 101, pull_request: {} };
  const checked = (second, cap = false) => {
    const calls = [];
    const result = measureNeedsOrch({
      get: (p) => {
        const page = Number(p.split("&page=").at(-1));
        calls.push(page);
        if (page === 1) return { json: first };
        return cap ? { json: first.map((it) => ({ number: (page - 1) * 100 + it.number })) } : second;
      },
    }, NOW);
    return { result, calls };
  };
  const exact = checked({ json: [] });
  assert.deepEqual(exact.calls, [1, 2]);
  assert.equal(exact.result.rows.length, 100);
  assert.equal(exact.result.rows[0].number, 1);
  const next = checked({ json: [last] });
  assert.deepEqual(next.calls, [1, 2]);
  assert.equal(next.result.rows.length, 101);
  assert.deepEqual([next.result.rows.at(-1).number, next.result.rows.at(-1).kind], [101, "PR"]);

  for (const [page, error] of [
    [{ error: "HTTP 503" }, "labelled items page 2: HTTP 503"],
    [{ json: { items: [last] } }, "labelled items page 2: malformed list"],
    [{ json: [{ number: "101" }] }, "labelled items page 2: invalid or duplicate item number"],
    [{ json: [{ number: 100 }] }, "labelled items page 2: invalid or duplicate item number"],
  ]) {
    const { result, calls } = checked(page);
    assert.deepEqual(calls, [1, 2]);
    assert.deepEqual(result, { error, rows: [] });
    assert.equal(brief({ rows: [] }, { needsOrch: result }).split("\n")[0], `NEEDS-ORCH unknown (read error: ${error})`);
  }
  const capped = checked(null, true);
  assert.deepEqual(capped.calls, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(capped.result.error, "more than 10 pages of 100: truncated, refusing to judge a partial list");
  assert.deepEqual(capped.result.rows, []);
});

test("measureNeedsOrch lists labelled items with GETs only and brief prints them before the tally", () => {
  const calls = [];
  const snap = {
    get: (p) => { calls.push(p); return { json: [{ number: 7854, title: "t", comments: 2, created_at: "2026-12-01T00:00:00Z" }] }; },
    comments: (n, count) => { calls.push(`c${n}/${count}`); return { json: [C(1, "2026-12-03T08:00:00Z", "ask"), C(2, "2026-12-03T08:19:00Z", "orchestrator-ack: 1")] }; },
  };
  const m = measureNeedsOrch(snap, NOW);
  assert.deepEqual(calls, ["issues?labels=needs-orchestrator&state=open&per_page=100&page=1", "c7854/2"]);
  assert.equal(m.rows[0].state, "acked");
  const out = brief({ rows: [] }, { needsOrch: m, now: NOW }).split("\n");
  assert.deepEqual(out, ["NEEDS-ORCH acked, still labelled: #7854 → remove needs-orchestrator (one DELETE each)", "= pr-board: 0 open"]);
  assert.deepEqual(brief({ rows: [] }, { needsOrch: measureNeedsOrch({ get: () => ({ error: "HTTP 401" }) }) }).split("\n")[0], "NEEDS-ORCH unknown (read error: labelled items page 1: HTTP 401)");
});

test("measureNeedsOrch keeps requests on earlier pages and degrades on an unread page", () => {
  const issue = { number: 7854, comments: 101, created_at: "2026-12-01T00:00:00Z" };
  const request = C(1, "2026-12-02T02:53:00Z", "nonce: pending-on-page-one");
  const pages = {
    100: { json: [request, ...Array.from({ length: 99 }, (_, i) => C(i + 2, "2026-12-02T03:00:00Z", "orchestrator: FYI"))] },
    101: { json: [C(101, "2026-12-03T08:50:00Z", "orchestrator-ack: another-request")] },
  };
  const snap = { get: () => ({ json: [issue] }), comments: (_, count) => pages[count] };
  assert.equal(measureNeedsOrch(snap, NOW).rows[0].at, request.created_at);
  pages[101] = { error: "HTTP 503" };
  assert.equal(measureNeedsOrch(snap, NOW).rows[0].readError, "comments page 2: HTTP 503");
});

// #16207: the Board (#1780) carries needs-orchestrator and 2,402 comments; ordinary histories keep the 10-page cap.
/** A fake snapshot of one labelled item with `total` comments: comment 5 asks, the newest acks it. */
function boardSnap(total, { number = 1780, over = {}, recount = total, tail = null, pr = false, listedAt } = {}) {
  const at = (id) => new Date(Date.parse("2026-10-14T00:00:00Z") + id * 60_000).toISOString();
  const body = (id) => (id === 5 ? "request-id: old-ask-1" : id === total ? "orchestrator-ack: old-ask-1" : "orchestrator: note");
  const calls = [], warmed = [];
  const snap = {
    prefetch: (urls) => warmed.push(...urls),
    get: (p) => {
      calls.push(p);
      if (p.startsWith("issues?")) return { json: [{ number, comments: total, title: "Board", created_at: at(0), updated_at: listedAt ?? at(total), ...(pr ? { pull_request: {} } : {}) }] };
      if (p === `issues/${number}`) return typeof recount === "object" ? recount : { json: { comments: recount } };
      return tail || { error: `unexpected ${p}` };
    },
    comments: (n, count) => {
      const page = Math.ceil(count / 100);
      calls.push(`page ${page}`);
      const rows = Array.from({ length: Math.min(100, total - (page - 1) * 100) }, (_, i) => C((page - 1) * 100 + i + 1, at((page - 1) * 100 + i + 1), body((page - 1) * 100 + i + 1)));
      return over[page] ? over[page](rows) : { json: rows };
    },
  };
  return { snap, calls, warmed, scan: () => measureNeedsOrch(snap, NOW) };
}

test("#16207: the Board's whole history is read past 10 pages, so an old request meets its new ack", () => {
  const b = boardSnap(2402), scan = b.scan();
  assert.deepEqual([scan.rows[0].readError, scan.rows[0].state], [undefined, "acked"]);
  assert.equal(b.calls.filter((c) => c.startsWith("page ")).length, 25);
  assert.equal(b.warmed.length, 25, "the prefetch warms the same pages");
  assert.deepEqual(needsOrchUnread(scan), []);
  assert.equal(boardSnap(2500).scan().rows[0].readError, undefined, "an exact multiple of 100 has no short page");
});

test("#16207: the Board cap is finite, and no other item gets it", () => {
  const max = MAX_BOARD_COMMENT_PAGES;
  const over = boardSnap(max * 100 + 1);
  assert.equal(over.scan().rows[0].readError, `comments: ${max + 1} pages exceed the ${max}-page limit`);
  assert.equal(over.calls.length, 1, "refused before any comment page");
  for (const opts of [{ number: 7854 }, { number: 7854, pr: true }, { pr: true }])
    assert.equal(boardSnap(1001, opts).scan().rows[0].readError, "comments: 11 pages exceed the 10-page limit");
});

test("#16207: an incomplete Board history is unknown, and the scan says so", () => {
  const swap = (change) => (rows) => ({ json: rows.map((c, i) => (i === 7 ? { ...c, ...change } : c)) });
  for (const [opts, error] of [
    [{ over: { 12: () => ({ error: "HTTP 503" }) } }, "comments page 12: HTTP 503"],
    [{ over: { 12: (rows) => ({ json: rows.slice(1) }) } }, "comments page 12: short page for 2402 comments"],
    [{ over: { 12: () => ({ json: { message: "x" } }) } }, "comments page 12: malformed comment data"],
    [{ over: { 12: swap({ id: 3 }) } }, "comments: duplicate comment id across pages"],
    [{ over: { 12: swap({ id: "x" }) } }, "comments: malformed comment id or date"],
    [{ over: { 12: swap({ created_at: "soon" }) } }, "comments: malformed comment id or date"],
    [{ recount: { error: "HTTP 500" } }, "comments recount: HTTP 500"],
    [{ recount: { json: {} } }, "comments recount: invalid comment count"],
    [{ recount: 2401 }, "comments: read 2402, GitHub now counts 2401"],
    [{ recount: 2403, tail: { error: "HTTP 502" } }, "comments added during the read: HTTP 502"],
    [{ recount: 2403, tail: { json: [{ id: 2403 }] } }, "comments added during the read: malformed comment data"],
    [{ recount: 2403, tail: { json: [] } }, "comments: read 2402, GitHub now counts 2403"],
    [{ listedAt: "soon" }, "comments: the listing has no updated_at to check the read against"],
  ]) {
    const scan = boardSnap(2402, opts).scan();
    assert.equal(scan.rows[0].readError, error);
    assert.deepEqual(needsOrchUnread(scan), [`#1780: ${error}`]);
    assert.equal(printedExit({ rows: [] }, scan), 4);
    const [row] = needsOrchLines(scan.rows);
    assert.deepEqual([row.startsWith("NEEDS-ORCH #1780 "), row.includes(" unknown ")], [true, true], row);
  }
  assert.deepEqual(needsOrchUnread({ error: "HTTP 401", rows: [] }), ["HTTP 401"]);
  assert.deepEqual(needsOrchUnread(null), [], "--pr runs no scan");
  assert.deepEqual([printedExit({ rows: [] }), printedExit({ rows: [{ number: 1, readError: "x" }] }), printedExit({ rows: [] }, { rows: [] })], [0, 4, 0]);
});

test("#16207: a deletion hidden by an addition is an incomplete read, not a full count", () => {
  // Comment 5 goes after page 12 is read and one arrives: pages 13+ shift, 1201 is never seen, and 2402 still equals 2402.
  const at = (id) => new Date(Date.parse("2026-10-14T00:00:00Z") + id * 60_000).toISOString();
  const over = {};
  for (let page = 13; page <= 25; page++) over[page] = (rows) => ({ json: rows.map((c) => C(c.id + 1, at(c.id + 1), "orchestrator: note")) });
  const scan = boardSnap(2402, { over }).scan();
  assert.equal(scan.rows[0].readError, "comments: 2401 of the 2402 listed were read (one was deleted during the read)");
});

test("#16207: an open PR the unlabelled scan cannot read makes the scan incomplete", () => {
  const scan = (snap) => measureNeedsOrch({ get: () => ({ json: [] }), ...snap }, NOW);
  const prs = { openPrs: () => ({ json: [{ number: 8 }] }) };
  const many = scan({ ...prs, pr: () => ({ json: { number: 8, comments: 1001 } }) });
  assert.deepEqual(needsOrchUnread(many), ["#8: comments: 11 pages exceed the 10-page limit"]);
  assert.equal(printedExit({ rows: [] }, many), 4);
  assert.deepEqual(needsOrchUnread(scan({ ...prs, pr: () => ({ error: "HTTP 502" }) })), ["#8: HTTP 502"]);
  assert.deepEqual(needsOrchUnread(scan({ openPrs: () => ({ error: "HTTP 503" }), pr: () => null })), ["open PRs: HTTP 503"]);
  assert.deepEqual(needsOrchUnread(scan({ openPrs: () => ({ json: [], truncated: true }), pr: () => null })), ["open PRs: only the first 0 were listed"]);
});

test("#16207: a comment added while the Board is read is still seen", () => {
  const ask = C(2403, "2026-12-03T08:55:00Z", "request-id: brand-new-ask");
  const b = boardSnap(2402, { recount: 2403, tail: { json: [ask] } }), row = b.scan().rows[0];
  assert.deepEqual([row.readError, row.pending.map((r) => r.nonce)], [undefined, ["brand-new-ask"]]);
  assert.equal(b.calls.at(-1), "issues/1780/comments?since=2026-10-15T16:02:00Z&per_page=100&page=1");
});

// R10 E2 (#13426): 11 of 13 DAD asks led with `DAD:` or had no label, and 4 answered items kept the label.
test("R10 E2: a host-token-led request parses; an ack by request-id settles it", () => {
  const issue = { number: 13164, title: "hook stop", created_at: "2026-12-03T05:00:00Z", pull_request: {} };
  const ask = C(10, "2026-12-03T08:00:00Z", "DAD: request-id: dad-13164-hook-1501\n\nStopping Cursor lane …");
  const row = needsOrchRow(issue, [ask], NOW);
  assert.deepEqual([row.state, row.pending.map((p) => p.nonce)], ["STALE", ["dad-13164-hook-1501"]]);
  const ack = C(11, "2026-12-03T08:20:00Z", "orchestrator-ack: dad-13164-hook-1501 · the stop was correct (D-067)");
  assert.equal(needsOrchRow(issue, [ask, ack], NOW).state, "acked");
  const cursor = C(12, "2026-12-03T08:40:00Z", "cursor:bc-12ab request-id: cur-7 please tap config-ok");
  assert.deepEqual(needsOrchRow(issue, [cursor], NOW).pending.map((p) => p.nonce), ["cur-7"]);
  const ruling = C(13, "2026-12-03T08:50:00Z", "orchestrator ruling (D-067): fine");
  assert.equal(needsOrchRow(issue, [ask, ruling], NOW).state, "STALE", "a ruling without the ack line answers nothing");
});

// #13465: the #13171 DAD hand-back put its nonce on the LAST line, among other plain comments, and stayed STALE.
test("#13465: a request-id: line anywhere in the body is a request; its id or nonce settles it", () => {
  const issue = { number: 13171, title: "hook stop", created_at: "2026-12-03T05:00:00Z", pull_request: {} };
  const ask = C(7824107371, "2026-12-03T07:00:00Z",
    "DAD: Stopping Cursor lane on #13171 (hook refused the push)\n\nWhat I need: a ruling on the guard patch.\n\nrequest-id: dad-13171-hook-20261217-1509");
  const noise = [C(7824000001, "2026-12-03T06:00:00Z", "claims #13171 — cursor:bc-1"), C(7824200000, "2026-12-03T07:10:00Z", "Pushed abc1234.")];
  const row = needsOrchRow(issue, [...noise, ask], NOW);
  assert.deepEqual([row.state, row.pending.map((p) => [p.id, p.nonce])], ["STALE", [["7824107371", "dad-13171-hook-20261217-1509"]]]);
  for (const ref of ["7824107371", "dad-13171-hook-20261217-1509"]) {
    const ack = C(7829795149, "2026-12-03T08:14:00Z", `orchestrator-ack: ${ref} · handled`);
    assert.equal(needsOrchRow(issue, [...noise, ask, ack], NOW).state, "acked", `orchestrator-ack: ${ref}`);
  }
  assert.equal(needsOrchRow(issue, [ask, C(9, "2026-12-03T08:14:00Z", "orchestrator-ack: dad-13171-other")], NOW).state, "STALE");
  const mid = C(20, "2026-12-03T08:00:00Z", "Status first\n  nonce: n-2\nmore text");
  assert.deepEqual(needsOrchRow(issue, [mid], NOW).pending.map((p) => p.nonce), ["n-2"], "indented nonce: line mid-body");
  for (const text of ["See:\n```\nrequest-id: ex-1\n```", "Quoted:\n> request-id: ex-2", "Use `nonce: ex-3` there."]) {
    assert.deepEqual(needsOrchRow(issue, [C(21, "2026-12-03T08:00:00Z", text)], NOW).pending, [], text);
  }
  const quotedThenLive = C(22, "2026-12-03T08:00:00Z", "> request-id: quoted\nreply below\nrequest-id: live-1");
  assert.deepEqual(needsOrchRow(issue, [quotedThenLive], NOW).pending.map((p) => p.nonce), ["live-1"], "the live line wins over the quote");
  const prose = C(23, "2026-12-03T08:00:00Z", "Please add a request-id: line next time.");
  assert.deepEqual(needsOrchRow(issue, [prose], NOW).pending, [{ id: "23", nonce: null, at: prose.created_at }], "mid-line prose is a plain comment, not an example");
});

test("R10 E2: unlabelledRequests finds a pending request-id: on an open PR with no label", () => {
  const prs = {
    1: { number: 1, title: "dad ask", comments: 1, created_at: "2026-12-02T00:00:00Z" },
    2: { number: 2, title: "acked", comments: 2, created_at: "2026-12-02T00:00:00Z" },
    3: { number: 3, title: "plain chat", comments: 1, created_at: "2026-12-02T00:00:00Z" },
    4: { number: 4, title: "labelled", comments: 1, created_at: "2026-12-02T00:00:00Z" },
    5: { number: 5, title: "old ask", comments: 1, created_at: "2026-11-01T00:00:00Z" },
  };
  const old = new Date(NOW - (REQUEST_SCAN_DAYS + 1) * 86_400_000).toISOString();
  const comments = {
    1: [C(1, "2026-12-03T08:00:00Z", "DAD: request-id: dad-1-config-ok")],
    2: [C(2, "2026-12-03T08:00:00Z", "request-id: r2"), C(3, "2026-12-03T08:10:00Z", "orchestrator-ack: r2 · tapped")],
    3: [C(4, "2026-12-03T08:00:00Z", "Could someone look?")],
    4: [C(5, "2026-12-03T08:00:00Z", "request-id: r4")],
    5: [C(6, old, "request-id: r5")],
  };
  const snap = {
    openPrs: () => ({ json: Object.values(prs).map(({ number }) => ({ number })) }),
    pr: (n) => ({ json: prs[n] }),
    comments: (n) => ({ json: comments[n] }),
    get: () => ({ json: [{ number: 4, title: "labelled", comments: 1, created_at: "2026-12-02T00:00:00Z", pull_request: {} }] }),
  };
  const rows = unlabelledRequests(snap, new Set([4]), NOW);
  assert.deepEqual(rows.map((r) => [r.number, r.state, r.unlabelled]), [[1, "STALE", true]]);
  const m = measureNeedsOrch(snap, NOW);
  assert.deepEqual(m.rows.map((r) => r.number), [1, 4], "the labelled item once, plus the unlabelled ask");
  assert.deepEqual(needsOrchLines(m.rows), [
    "NEEDS-ORCH #1 1h STALE (PR, no label) — dad ask [requests dad-1-config-ok] → orchestrator-ack: <request-id> · <ruling> within 30 min",
    "NEEDS-ORCH #4 1h STALE (PR) — labelled [requests r4] → orchestrator-ack: <request-id> · <ruling> within 30 min",
  ]);
  assert.deepEqual(unlabelledRequests({ get: () => ({}) }), [], "a snapshot without openPrs (the labelled-only mock) adds nothing");
});

test("labels: needs-orchestrator and lane:grok are in .github/labels.json, the label source", () => {
  const names = JSON.parse(fs.readFileSync(new URL("../../.github/labels.json", import.meta.url), "utf8")).map((l) => l.name);
  for (const n of ["needs-orchestrator", "lane:grok"]) assert.equal(names.includes(n), true, n);
});

// Surface audit S8 (2026-12-08): 24 of 29 OWNER-GONE rows were drafts, the train PR itself, or a cse_ owner id (#9180).
test("ownerGone: drafts and train/ PRs are skipped; a cse_ owner id matches its session_ row", () => {
  const rows = [
    { number: 1, owner: "none", draft: true },
    { number: 2, owner: "none", branch: "train/2026-12-08-0040" },
    { number: 3, owner: "cloud:cse_017Live0001" },
    { number: 4, owner: "cloud:cse_017Gone0001" },
  ];
  assert.deepEqual(ownerGone(rows, SESSIONS).map((g) => [g.number, g.why]), [[4, "archived"]]);
});

test("ownerlessDraft: a draft whose owner session is dead names the death word; live, foreign, unlisted and ready rows are null (#10886 b)", () => {
  const SS = [...SESSIONS, { id: "session_017Fail0001", status_bucket: "SESSION_STATUS_BUCKET_FAILED" }];
  assert.equal(ownerlessDraft({ number: 1, draft: true, owner: "cloud:session_017Gone0001" }, SS), "archived");
  assert.equal(ownerlessDraft({ number: 2, draft: true, owner: "claude:session_017Fail0001" }, SS), "failed");
  assert.equal(ownerlessDraft({ number: 3, draft: true, owner: "cloud:session_017Live0001" }, SS), null);
  assert.equal(ownerlessDraft({ number: 4, draft: true, owner: "cloud:session_017Never0001" }, SS), null, "unlisted: unknown, not dead");
  assert.equal(ownerlessDraft({ number: 5, draft: true, owner: "cursor:bc-1" }, SS), null);
  assert.equal(ownerlessDraft({ number: 6, draft: false, owner: "cloud:session_017Gone0001" }, SS), null, "a ready row is ownerless's");
  assert.equal(ownerlessDraft({ number: 7, draft: true, owner: "cloud:session_017Gone0001" }, null), null, "no saved sessions");
  assert.equal(ownerless({ number: 1, draft: true, owner: "cloud:session_017Gone0001" }), null, "ownerless still skips the draft");
});

// pr-board --coverage (#12309 item 4): one line naming every open PR covered by neither a live owner, the live PR
// sentinel (an ownerless row) nor the live PR shepherd (a green draft whose owner is gone). Rows are evaluate()'s
// shape; session rows are the list_sessions shape.

const SC = (id, status, o = {}) => ({ id, session_status: `SESSION_STATUS_${status}`, ...o });
const SENT = SC("session_017Sent0001", "RUNNING", { tags: ["apex:task-pr-sentinel-9"] });
const SHEP = SC("session_017Shep0001", "RUNNING", { tags: ["apex:task-pr-shepherd-10"] });
const COV_SESSIONS = [SENT, SHEP, SC("session_017Live0001", "RUNNING"), SC("session_017Gone0001", "ARCHIVED")];

// The 2026-12-15 08:30Z audit's shapes: a Codex ready+land PR, a green draft whose owner was archived, a ready PR
// whose owner was archived, plus a live-owned draft, a red ownerless draft and an unlisted owner.
const COV_ROWS = [
  { number: 12300, draft: false, land: true, owner: "landing codex:th-1", ci: "in_progress", branch: "codex/x" },
  { number: 12239, draft: true, owner: "cloud:session_017Gone0001", ci: "success", branch: "claude/a" },
  { number: 12276, draft: false, owner: "cloud:session_017Gone0001", ci: "success", branch: "claude/b" },
  { number: 12310, draft: true, owner: "cloud:session_017Live0001", ci: "failure", branch: "claude/c" },
  { number: 12311, draft: true, owner: "cloud:session_017Gone0001", ci: "failure", branch: "claude/d" },
  { number: 12312, draft: false, owner: "cloud:session_017Never0001", ci: "success", branch: "claude/e" },
  { number: 12313, draft: true, owner: "codex:th-2", ci: "success", branch: "codex/y" },
];

test("liveShepherd finds the tagged, non-dead shepherd", () => {
  assert.equal(liveShepherd(COV_SESSIONS), "session_017Shep0001");
  assert.equal(liveShepherd([SC("session_017Shep0001", "ARCHIVED", { tags: ["apex:task-pr-shepherd"] })]), null);
});

test("coverage: sentinel, shepherd, owner and foreign cover; an unlisted owner is its own bucket; the rest are UNCOVERED with a reason", () => {
  const cov = coverage(COV_ROWS, COV_SESSIONS, { sentinel: SENT.id, shepherd: SHEP.id });
  assert.deepEqual(cov.map((c) => [c.number, c.by || c.why]), [
    [12300, "sentinel"], [12239, "shepherd"], [12276, "sentinel"], [12310, "owner"],
    [12311, "draft ci=failure, owner archived"], [12312, "unlisted"], [12313, "foreign"],
  ]);
  assert.deepEqual(coverageLines(cov), [
    "UNCOVERED #12311 (draft ci=failure, owner archived) → re-home: WATCH to the sentinel (ready) or REVIEW to the shepherd (green draft), else CONTINUE PR",
    "OWNER-UNLISTED #12312 (other account or later page; lease none)",
    "= coverage 7 open: owner 1, sentinel 2, shepherd 1, foreign 1, unlisted 1; uncovered 1: #12311",
  ]);
});

test("coverage: with no sentinel or shepherd live, their rows are UNCOVERED", () => {
  const cov = coverage(COV_ROWS.slice(0, 3), COV_SESSIONS, {});
  assert.deepEqual(cov.map((c) => c.why), ["ownerless, no live sentinel", "green draft, owner archived, no live shepherd", "ownerless, no live sentinel"]);
  assert.equal(coverageLines([]).at(-1), "= coverage 0 open: owner 0, sentinel 0, shepherd 0, foreign 0, unlisted 0; uncovered 0");
});

test("evaluate marks a needs-orchestrator PR (the sentinel's FORWARD act)", () => {
  const it = (labels) => ({ pr: { number: 1, title: "t", body: "", draft: true, labels, head: { sha: "a".repeat(40), ref: "b" } }, runs: [], checks: [], jobs: [], statuses: [], comments: [] });
  assert.equal(evaluate([it([{ name: "needs-orchestrator" }])]).rows[0].needsOrch, true);
  assert.equal(evaluate([it([])]).rows[0].needsOrch, false);
});

// #15015 m3: 12 of 14 open PRs printed UNCOVERED on 2026-12-25 because their owners ran on Bryce's other account.
test("coverage: an unlisted owner is unlisted, not uncovered", () => {
  const rows = [{ number: 1, draft: false, owner: "cloud:session_017Never0001", ci: "failure", branch: "claude/a", lease: "live" },
    { number: 2, draft: true, owner: "cloud:session_017Never0002", ci: "in_progress", branch: "claude/b", lease: "lapsed" }];
  const cov = coverage(rows, COV_SESSIONS, { sentinel: SENT.id, shepherd: SHEP.id });
  assert.deepEqual(cov, [{ number: 1, by: "unlisted", why: "other account or later page; lease live" }, { number: 2, by: "unlisted", why: "other account or later page; lease lapsed" }]);
  assert.deepEqual(coverageLines(cov), ["OWNER-UNLISTED #1 (other account or later page; lease live)", "OWNER-UNLISTED #2 (other account or later page; lease lapsed)",
    "= coverage 2 open: owner 0, sentinel 0, shepherd 0, foreign 0, unlisted 2; uncovered 0"]);
});

test("coverage: a green draft with an unlisted owner is not the shepherd's", () => {
  const row = { number: 3, draft: true, owner: "cloud:session_017Never0003", ci: "success", branch: "claude/c", lease: "live" };
  assert.deepEqual(coverage([row], COV_SESSIONS, { sentinel: SENT.id, shepherd: SHEP.id }).map((c) => c.by), ["unlisted"]);
  assert.deepEqual(coverage([row], COV_SESSIONS, {}).map((c) => c.by), ["unlisted"], "nor UNCOVERED for want of a shepherd");
  assert.deepEqual(coverage([{ ...row, owner: "cloud:session_017Gone0001" }], COV_SESSIONS, { shepherd: SHEP.id }).map((c) => c.by), ["shepherd"], "a listed, archived owner still is");
});

test("ownerless: a landing owner missing from the pages is still true", () => {
  const row = { number: 4, draft: false, land: true, owner: "landing cloud:session_017Never0004", ci: "success", branch: "claude/d" };
  const missing = { number: 4, owner: row.owner, session: "session_017Never0004", why: "missing", atLand: false };
  assert.equal(ownerless(row, missing), true, "the owner's own word `landing` is read before the pages");
  for (const owner of ["released cloud:session_017Never0004", "none", "-"]) assert.equal(ownerless({ ...row, owner }, { ...missing, owner }), true, owner);
  assert.equal(ownerless({ ...row, owner: "cloud:session_017Never0004" }, missing), null, "a plain unlisted owner stays unknown");
  assert.deepEqual(coverage([row], COV_SESSIONS, { sentinel: SENT.id }).map((c) => c.by), ["sentinel"], "so the sentinel takes it (a SUBSCRIBE act)");
});

test("#15012 R33: --json keeps OWNER-UNKNOWN reachable (stderr), and the fleet pages say where to read it", () => {
  const gone = [{ number: 5, owner: "cloud:session_unl", session: "session_unl", why: "missing", atLand: false },
    { number: 6, owner: "cloud:session_dead", session: "session_dead", why: "archived", atLand: false }, { number: 7, owner: "-", session: null, why: "none", atLand: true }];
  assert.deepEqual(ownerUnknownLines(gone), ["OWNER-UNKNOWN #5 cloud:session_unl (missing from saved sessions) → reconcile owner and head"]);
  assert.deepEqual(ownerUnknownLines([]), []);
  assert.deepEqual(boardStderr({ json: true, sessions: [], gone }), ownerUnknownLines(gone), "a --json --sessions run prints them on stderr");
  assert.deepEqual(boardStderr({ json: false, sessions: [], gone }), [], "the table run prints them on stdout already");
  assert.deepEqual(boardStderr({ json: true, sessions: null, gone }), [], "no --sessions: no owner is judged");
  for (const page of ["sentinel", "shepherd"]) {
    const text = fs.readFileSync(`.claude/skills/fleet/references/${page}.md`, "utf8");
    const line = text.split("\n").find((l) => l.includes("the next page only when pr-board prints"));
    assert.equal(line?.split("the next page only when pr-board prints ")[1]?.split(/[,:(]/)[0].trim(), "an `OWNER-UNKNOWN` line on stderr", `${page}.md: the rule reads stderr, where --json prints the line`);
  }
});

// #15059 row 1: --coverage reads recorded sentinels from --blocks, scoped to the caller's account.
test("#15059: --coverage parseArgs takes --blocks and --account; recorded sentinel is this account's", () => {
  const args = parseArgs(["--coverage", "--sessions", "p.json", "--blocks", "b.json", "--account", "fullaccess-h"]);
  assert.equal(args.error, undefined);
  assert.equal(args.blocks, "b.json");
  assert.equal(args.account, "fullaccess-h");
  assert.equal(parseArgs(["--coverage", "--sessions", "p.json", "--blocks"]).error, "--blocks needs a saved #1780 comments file");
  const blk = (session, account, at, sentinel) => `\`\`\`orchestrator\nsession: ${session}\n${account ? `account: ${account}\n` : ""}sentinel: ${sentinel}\nat: ${at}\n\`\`\``;
  const both = JSON.stringify([
    { body: blk("session_orchMine", "fullaccess-h", "2026-12-25T10:00:00Z", "session_sentMine1") },
    { body: blk("session_orchTheirs", "w-i", "2026-12-25T11:00:00Z", "session_sentTheirs") },
  ]);
  const mine = coverageRecorded({ blockText: both, account: "fullaccess-h", env: {} });
  assert.deepEqual([...mine], ["session_sentMine1"], "the other account's newer block is not this coverage read");
  assert.deepEqual([...coverageRecorded({ blockText: both, env: { APEX_ACCOUNT: "w-i" } })], ["session_sentTheirs"]);
  const legacy = JSON.stringify([
    { body: blk("session_orchMine", "fullaccess-h", "2026-12-25T10:00:00Z", "session_sentMine1") },
    { body: blk("session_orchOld", "", "2026-12-25T12:00:00Z", "session_sentLegacy") },
    { body: blk("session_orchTheirs", "w-i", "2026-12-25T13:00:00Z", "session_sentTheirs") },
  ]);
  assert.deepEqual([...coverageRecorded({ blockText: legacy, account: "fullaccess-h", env: {} })], ["session_sentLegacy"], "a block with no account: still counts");
  assert.equal(blockScope({ account: "fullaccess-h", env: {} }).key, "fullaccess-h");
});

test("#15012 R39: every report-line kind the sentinel page names is printed by a tool", () => {
  const page = fs.readFileSync(".claude/skills/fleet/references/sentinel.md", "utf8");
  const named = (text, kind) => text.split(kind).length > 1;
  assert.equal(named(page, "TRAIN-STALL"), false, "no tool computes a 45-min train stall: land-stall.mjs's rows are the page's train cues");
  const tools = ["tools/ci/land-stall.mjs", "tools/ci/sentinel-reconcile.mjs", "tools/ci/child-health.mjs", "tools/ci/pr-board.mjs"].map((f) => fs.readFileSync(f, "utf8")).join("\n");
  for (const kind of ["CONFLICT-STALL", "RED-FOLD", "LAND-AGE", "UNOWNED-UNWATCHED", "UNOWNED-DEAD", "SENTINEL-NONE", "SENTINEL-IDLE", "OWNER-UNKNOWN", "AT-LAND"]) {
    assert.deepEqual([named(page, kind), named(tools, kind)], [true, true], `${kind}: named on the page and printed by a tool`);
  }
});
