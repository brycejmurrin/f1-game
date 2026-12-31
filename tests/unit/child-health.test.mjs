// child-health — the quota watchdog (#5844). Fixtures are hand-built in the shapes measured on 2026-11-19: a
// `list_sessions {children:true}` page inside its untrusted envelope, `list_events kinds:["result"]` pages, and open
// PR bodies with a ```handoff block. The 429 text is the 2026-11-18 incident's. Pure functions plus one offline CLI
// run (--prs from a file); no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { nodeRun } from "../helpers/node-run.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { boardRed, classifyChild, reportedCause, withReportedCauses, lastRefusal, REFUSAL, sessionKey, deadOwnedPrs, isSentinel, recordedSentinels, sentinelTarget, withSentinels, landRedLines, landRedPrs, lapsedLandPrs, lastResult, lineageRows, ownerSession, render, resetOf, sessionsFrom, unwatchedLandPrs, unwatchedLines, watchingSet, sessionDeath, unownedDeadPrs, unownedDeadLines, roleLiveness, roleLivenessLines, IDLE_MIN, roleContext, anchorHealth, contextOf, CTX_AT, CTX_WINDOW, ctxMarks, capTokens, sessionsPage, pagesTruncated, cleanEnd, zeroTurn, strandedDrafts, strandedLines, STRANDED_MIN } from "../../tools/ci/child-health.mjs";
import { fleetRole, SHEPHERD_RE, blockScope } from "../../tools/ci/lib/roles.mjs";

const QUOTA_TEXT = 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"usage_limit_reached"}} · You\'ve hit your Fable limit · resets 5am (UTC)';
const envelope = (obj) => `<other-session nonce="x" untrusted="true">\nDATA\n    ${JSON.stringify({ ccr: obj })}\n</other-session nonce="x">`;
const row = (id, bucket, extra = {}) => ({ id, title: `worker ${id}`, status_bucket: `SESSION_STATUS_BUCKET_${bucket}`, updated_at: "2026-11-18T22:40:00Z", ...extra });
const resultPage = (...bodies) => envelope({ data: bodies.map(([at, b]) => ({ created_at: at, result: { internal_anthropic_catchall: b } })), has_more: false });
const handoff = (owner) => `## Plan\n- [ ] land: x\n\n\`\`\`handoff\nhead: abc\nowner: ${owner}\nnext: y\n\`\`\``;
const pr = (number, owner, labels = []) => ({ number, title: `PR ${number}`, body: handoff(owner), labels: labels.map((name) => ({ name })) });

const SESSIONS = envelope({ data: [
  row("session_quotaAAAA", "FAILED"),
  row("session_failedBBBB", "FAILED"),
  row("session_aliveCCCC", "WORKING"),
  row("session_lostDDDD", "WORKING", { connection_status: "disconnected" }),
  row("session_idleEEEE", "COMPLETED"),
], has_more: false });

test("sessionsFrom reads the enveloped list_sessions page and a bare array", () => {
  assert.equal(sessionsFrom(SESSIONS).length, 5);
  assert.deepEqual(sessionsFrom('[{"id":"session_x1y2z3"}]'), [{ id: "session_x1y2z3" }]);
});

test("lastResult picks the newest result body", () => {
  const r = lastResult(resultPage(["2026-11-18T22:00:00Z", { subtype: "success", is_error: false }], ["2026-11-18T22:32:24Z", { subtype: "error_during_execution", is_error: true, result: QUOTA_TEXT }]));
  assert.equal(r.is_error, true);
  assert.equal(r.created_at, "2026-11-18T22:32:24Z");
  assert.equal(lastResult(envelope({ data: [] })), null);
});

test("classifyChild: a 429 usage_limit_reached is quota, with its reset", () => {
  const c = classifyChild(row("session_quotaAAAA", "FAILED"), { is_error: true, subtype: "error_during_execution", result: QUOTA_TEXT, created_at: "2026-11-18T22:32:24Z" });
  assert.equal(c.dead, true);
  assert.equal(c.cause, "quota");
  assert.equal(c.resets, "5am (UTC)");
  assert.equal(c.bucket, "failed");
});

// #11469 m1: a bare 429 in a summary is a line or issue number, not a quota death; the API's own words still are.
test("classifyChild: `line 429` in a row summary is not quota; usage_limit_reached is", () => {
  assert.equal(classifyChild(row("session_line429AA", "FAILED", { task_summary: "fix bug at line 429 of foo.js (#429)" })).cause, "unknown");
  assert.equal(classifyChild(row("session_quotaRowA", "FAILED", { task_summary: "died: usage_limit_reached" })).cause, "quota");
  assert.equal(classifyChild(row("session_http429AA", "FAILED", { task_summary: "turn ended on HTTP 429" })).cause, "quota");
});

test("classifyChild: an idle child whose newest result is a quota error is dead too", () => {
  const c = classifyChild(row("session_idleEEEE", "COMPLETED"), { is_error: true, result: QUOTA_TEXT });
  assert.equal(c.dead, true);
  assert.equal(c.cause, "quota");
});

test("classifyChild: other failures, lost workers, missing pages, live children", () => {
  assert.equal(classifyChild(row("session_failedBBBB", "FAILED"), { is_error: true, result: "TypeError: x is undefined" }).cause, "failed");
  assert.equal(classifyChild(row("session_lostDDDD", "WORKING", { connection_status: "disconnected" })).cause, "disconnected");
  assert.equal(classifyChild(row("session_failedBBBB", "FAILED")).cause, "unknown");
  const alive = classifyChild(row("session_aliveCCCC", "WORKING"), { is_error: false, subtype: "success", result: "done; usage limit ok" });
  assert.equal(alive.dead, false);
  assert.equal(alive.cause, null);
});

test("resetOf reads an epoch resetsAt and the banner wording", () => {
  assert.equal(resetOf('{"resetsAt":1795669200}'), new Date(1795669200 * 1000).toISOString());
  assert.equal(resetOf("You've hit your limit · resets 5am (UTC)"), "5am (UTC)");
  assert.equal(resetOf("no reset here"), null);
});

test("ownerSession pulls the id out of a Hand-off owner value", () => {
  assert.equal(ownerSession("claude:session_01BEw9UG7X1pKmQr7hkqyiM4"), "session_01BEw9UG7X1pKmQr7hkqyiM4");
  assert.equal(ownerSession("cursor:bc-1234"), null);
  assert.equal(ownerSession("landing claude-cloud:cse_01BEw9UG7X1pKmQr7hkqyiM4 until 2026-12-08T05:00Z"), "cse_01BEw9UG7X1pKmQr7hkqyiM4");
  assert.equal(ownerSession("codex:session_01BEw9UG7X1pKmQr7hkqyiM4"), null);
  assert.equal(ownerSession("-"), null);
  // #11469 m3: every Claude cloud host spelling (write-guard CLAUDE_SESSION, lease.mjs, ship-pr.mjs) maps to the id.
  for (const host of ["cloud", "claude", "claude-cloud", "claude-code", "claude-code-cloud", "CLAUDE-CODE"]) {
    assert.equal(ownerSession(`${host}:session_ABCDEF12`), "session_ABCDEF12", host);
    assert.equal(ownerSession(`landing ${host}:session_ABCDEF12 until 2026-12-12T23:00Z`), "session_ABCDEF12", host);
  }
  assert.equal(ownerSession("session_ABCDEF12"), "session_ABCDEF12");
});

test("deadOwnedPrs: PARK, RELAUNCH, NONE for land, and live or foreign owners skipped", () => {
  const children = [
    classifyChild(row("session_quotaAAAA", "FAILED"), { is_error: true, result: QUOTA_TEXT }),
    classifyChild(row("session_failedBBBB", "FAILED"), { is_error: true, result: "boom" }),
    classifyChild(row("session_aliveCCCC", "WORKING")),
  ];
  const prs = [
    pr(5786, "claude:session_quotaAAAA"),
    pr(5778, "claude:session_quotaAAAA", ["needs-owner"]),
    pr(5768, "claude:session_failedBBBB", ["land"]),
    pr(5790, "claude:session_aliveCCCC"),
    pr(5791, "cursor:bc-1"),
    { number: 5792, title: "no handoff", body: "", labels: [] },
  ];
  const out = deadOwnedPrs(children, prs);
  assert.deepEqual(out.map((r) => [r.pr, r.act]), [[5768, "NONE"], [5778, "RELAUNCH"], [5786, "PARK"]]);
  assert.equal(out[2].next, "add needs-owner, then launch CONTINUE PR 5786 on another model (or after 5am (UTC))");
  assert.equal(out[0].cause, "failed");
  assert.deepEqual(render(children, out).split("\n"), [
    "= child-health: 3 children, 2 dead, 3 PRs with a dead owner",
    "DEAD session_quotaAAAA quota resets 5am (UTC) — worker session_quotaAAAA",
    "DEAD session_failedBBBB failed — worker session_failedBBBB",
    "NONE     #5768 owner session_failedBBBB (failed) → land PR inside its lease: never re-owned (steward §After land)",
    "RELAUNCH #5778 owner session_quotaAAAA (quota) → launch CONTINUE PR 5778 on another model (or after 5am (UTC))",
    "PARK     #5786 owner session_quotaAAAA (quota) → add needs-owner, then launch CONTINUE PR 5786 on another model (or after 5am (UTC))",
  ]);
});

test("deadOwnedPrs keeps parked leases through grace and reports expired leases as actionable", () => {
  const child = classifyChild(row("session_failedBBBB", "FAILED"));
  const now = Date.now();
  const owner = (hoursAgo) => `cloud:${child.id} until ${new Date(now - hoursAgo * 3600e3).toISOString()}`;
  const out = deadOwnedPrs([child], [
    pr(11, owner(-1), ["blocked"]),
    pr(12, owner(1), ["needs-decision", "needs-owner"]),
    pr(13, owner(25), ["blocked"]),
    pr(14, owner(25), ["needs-decision", "needs-owner"]),
  ]);
  assert.deepEqual(out.map(({ pr, lease, act }) => [pr, lease, act]), [
    [11, "parked", "NONE"],
    [12, "parked", "NONE"],
    [13, "lapsed", "PARK"],
    [14, "lapsed", "RELAUNCH"],
  ]);
  assert.equal(out[1].next, "parked lease: wait for the blocker to clear or the grace period to expire (steward §Lane 3)");
});

test("CLI: offline run with saved pages exits 1 and prints JSON", () => {
  const dir = path.resolve("artifacts/tmp/child-health-test");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "kids.txt"), SESSIONS);
  fs.writeFileSync(path.join(dir, "a.txt"), resultPage(["2026-11-18T22:32:24Z", { is_error: true, result: QUOTA_TEXT }]));
  fs.writeFileSync(path.join(dir, "prs.json"), JSON.stringify([pr(5786, "claude:session_quotaAAAA")]));
  const run = (extra) => spawnSync(process.execPath, ["tools/ci/child-health.mjs", "--sessions", path.join(dir, "kids.txt"),
    "--results", `session_quotaAAAA=${path.join(dir, "a.txt")}`, "--prs", path.join(dir, "prs.json"), ...extra], { encoding: "utf8" });
  const r = run(["--json"]);
  assert.equal(r.status, 1, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.prs[0].act, "PARK");
  assert.equal(j.children.filter((c) => c.dead).length, 3);
  const until = new Date(Date.now() + 3600e3).toISOString();
  fs.writeFileSync(path.join(dir, "prs.json"), JSON.stringify([pr(5786, `claude:session_quotaAAAA until ${until}`, ["blocked"])]));
  const parked = run(["--json"]);
  assert.equal(parked.status, 1, parked.stderr || "a parked PR still reports the dead owner");
  assert.equal(JSON.parse(parked.stdout).prs[0].act, "NONE");
  assert.equal(spawnSync(process.execPath, ["tools/ci/child-health.mjs"], { encoding: "utf8" }).status, 2);
  assert.equal(run(["--bogus"]).status, 2);
});

test("classifyChild: a blocked or need_input child is WAITING, not dead, and the brief names it", () => {
  const b = classifyChild(row("session_waitFFFF", "BLOCKED", { post_turn_summary: { needs_action: "approve the Bash prompt" } }));
  assert.equal(b.dead, false);
  assert.equal(b.waiting, true);
  assert.equal(b.needs, "approve the Bash prompt");
  const n = classifyChild(row("session_waitGGGG", "WORKING", { post_turn_summary: { status_category: "need_input" } }));
  assert.equal(n.waiting, true);
  assert.equal(classifyChild(row("session_aliveCCCC", "WORKING")).waiting, false);
  assert.equal(classifyChild(row("session_failedBBBB", "BLOCKED"), { is_error: true, result: "boom" }).waiting, false);
  assert.match(render([b, n], []), /^WAITING session_waitFFFF need_input — .*approve the Bash prompt → answer it/m);
});

test("#6757: --help prints a real usage line (not the file URL) and exits 0", () => {
  const r = spawnSync(process.execPath, ["tools/ci/child-health.mjs", "--help"], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.split(" ").slice(0, 3).join(" "), "usage: node tools/ci/child-health.mjs");
  assert.equal(r.stdout.split("file://").length, 1);
});

test("--blocks: the children are the lineage's live sessions, a predecessor's workers included (#8019 A2)", () => {
  const blocks = JSON.stringify([{ body: "```orchestrator\nsession: session_old\naccount: a\nenv-role: orchestrator\ntriggers: trig_a\nat: 2026-12-01T10:00:00Z\n```" },
    { body: "```orchestrator\nsession: session_new\naccount: a\nenv-role: orchestrator\ntriggers: trig_b\nat: 2026-12-01T16:41:00Z\n```" }]);
  const rows = [{ id: "session_old", status: "archived" }, { id: "session_w1", parent_session_id: "session_old", status_bucket: "failed" },
    { id: "session_w2", parent_session_id: "session_new", status_bucket: "working" }, { id: "session_z", parent_session_id: "session_elsewhere", status_bucket: "failed" }];
  assert.deepEqual(lineageRows(rows, blocks).map((r) => r.id), ["session_w1", "session_w2"]);
});

test("LAND-RED (#8075 row 1): a lapsed land PR with a refused gate or red CI is flagged; inside its lease, green, or foreign it is not", () => {
  const past = new Date(Date.now() - 2 * 3600e3).toISOString();
  const future = new Date(Date.now() + 2 * 3600e3).toISOString();
  const live = classifyChild(row("session_aliveCCCC", "WORKING"));
  const dead = classifyChild(row("session_failedBBBB", "FAILED"), { is_error: true, result: "boom" });
  const prs = [
    pr(1, `landing claude:session_failedBBBB until ${past}`, ["land"]),
    pr(2, `landing claude:session_aliveCCCC until ${past}`, ["land"]),
    pr(3, `landing claude:session_failedBBBB until ${future}`, ["land"]),
    pr(4, `landing claude:session_failedBBBB until ${past}`, ["land"]),
    pr(5, `landing cursor:bc-9 until ${past}`, ["land"]),
    pr(6, "landing claude:session_failedBBBB", ["land"]),
    pr(7, `claude:session_failedBBBB until ${past}`),
    pr(8, `landing claude:session_missingHHHH until ${past}`, ["land"]),
    pr(9, `landing claude:session_archivedHHHH until ${past}`, ["land"]),
    pr(10, `landing antigravity:e7 until ${past}`, ["land"]),
  ];
  assert.deepEqual(lapsedLandPrs(prs).map((p) => p.number), [1, 2, 4, 8, 9]);
  const board = [
    { number: 1, ci: "success", failing: [], merge: { state: "refused", rows: ["retest"] } },
    { number: 2, ci: "failure", failing: ["Unit tests"], merge: { state: "none", rows: [] } },
    { number: 3, ci: "failure", failing: [], merge: { state: "refused", rows: [] } },
    { number: 4, ci: "success", failing: [], merge: { state: "passed", rows: [] } },
    { number: 5, ci: "failure", failing: [], merge: { state: "refused", rows: [] } },
    { number: 8, ci: "failure", failing: [], merge: { state: "none", rows: [] } },
    { number: 9, ci: "failure", failing: [], merge: { state: "none", rows: [] } },
  ];
  assert.equal(boardRed(board[3]), null);
  const archived = classifyChild(row("session_archivedHHHH", "COMPLETED", { session_status: "SESSION_STATUS_ARCHIVED" }));
  const out = landRedPrs([live, dead, archived], prs, board);
  assert.deepEqual(out.map((r) => [r.pr, r.act, r.red]), [[1, "RELAUNCH", "gate refused (retest)"], [2, "NUDGE", "ci failure; red: Unit tests"], [8, "RECONCILE", "ci failure"], [9, "RELAUNCH", "ci failure"]]);
  assert.ok(!unwatchedLandPrs([live, dead], prs).some((r) => r.pr === 8));
  assert.equal(landRedLines(out)[0], `LAND-RED #1 owner landing claude:session_failedBBBB lapsed (until ${past}) · gate refused (retest) → RELAUNCH: launch CONTINUE PR 1 (steward §After land)`);
});

test("CLI: --board feeds LAND-RED offline and its rows set exit 1", () => {
  const dir = path.resolve("artifacts/tmp/child-health-test");
  fs.mkdirSync(dir, { recursive: true });
  const past = new Date(Date.now() - 3600e3).toISOString();
  fs.writeFileSync(path.join(dir, "kids2.txt"), SESSIONS);
  fs.writeFileSync(path.join(dir, "prs2.json"), JSON.stringify([pr(9, `landing claude:session_aliveCCCC until ${past}`, ["land"])]));
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ rows: [{ number: 9, ci: "failure", failing: [], merge: { state: "none" } }] }));
  // A live sentinel on a second page: without one, a land PR is also a SENTINEL-NONE line (#10211 A4).
  fs.writeFileSync(path.join(dir, "sentinel2.json"), JSON.stringify([{ id: "session_sentFFFF", title: "TASK pr-sentinel-2", tags: ["apex:task-pr-sentinel-2"], status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: new Date().toISOString() }]));
  const args = ["tools/ci/child-health.mjs", "--sessions", path.join(dir, "kids2.txt"), "--sessions", path.join(dir, "sentinel2.json"), "--prs", path.join(dir, "prs2.json"), "--watching", "#9"];
  const withBoard = spawnSync(process.execPath, [...args, "--board", path.join(dir, "board.json")], { encoding: "utf8" });
  assert.equal(withBoard.status, 1, withBoard.stderr);
  assert.equal(withBoard.stdout.trim().split("\n").pop(), `LAND-RED #9 owner landing claude:session_aliveCCCC lapsed (until ${past}) · ci failure → NUDGE: send_message session_aliveCCCC: its land PR #9 is red past its until-time`);
  const without = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(without.status, 0, "--prs without --board skips LAND-RED");
});

test("UNOWNED-UNWATCHED: a ready land PR with no live owner and no watcher (#8502 item 6)", () => {
  const kids = sessionsFrom(SESSIONS).map((r) => classifyChild(r));
  const prs = [
    pr(1, "landing claude:session_aliveCCCC until 2026-12-03T12:00Z", ["land"]),  // owner left at land
    pr(2, "claude:session_aliveCCCC until 2099-01-01T00:00Z", ["land"]),          // live owner still holds it
    pr(3, "claude:session_failedBBBB", ["land"]),                                  // dead owner
    pr(4, "none", ["land"]),                                                       // no owner session
    { ...pr(5, "landing claude:session_aliveCCCC", ["land"]), draft: true },       // a draft is the worker's
    pr(6, "landing claude:session_aliveCCCC", []),                                 // ready, no land
    pr(7, "released claude:session_aliveCCCC", ["land"]),                          // handed back
  ];
  const rows = unwatchedLandPrs(kids, prs);
  assert.deepEqual(rows.map((r) => [r.pr, r.why]), [[1, "owner landing"], [4, "no owner session"], [7, "owner released"]], "a dead owner (#3) is UNOWNED-DEAD's, not a second line");
  assert.equal(unwatchedLines(rows)[0], "UNOWNED-UNWATCHED #1 owner landing claude:session_aliveCCCC (owner landing) → launch a PR sentinel (none live), SCOPE #1");

  const sentinelRow = { id: "session_sentFFFF", title: "TASK pr-sentinel", tags: ["apex:task-pr-sentinel"], status_bucket: "SESSION_STATUS_BUCKET_IDLE" };
  assert.ok(isSentinel(sentinelRow) && !isSentinel(row("session_x", "IDLE")));
  const withSentinel = [...kids, classifyChild(sentinelRow)];
  assert.deepEqual(unwatchedLandPrs(withSentinel, prs), [], "a live sentinel reconciles every ownerless land PR");
  const listed = unwatchedLandPrs(withSentinel, prs, { watching: watchingSet("#1, #3 7") });
  assert.deepEqual(listed.map((r) => [r.pr, r.next]), [[4, "send WATCH #4 to sentinel session_sentFFFF"]]);
  const deadSentinel = classifyChild({ ...sentinelRow, status_bucket: "SESSION_STATUS_BUCKET_FAILED" });
  assert.equal(unwatchedLandPrs([...kids, deadSentinel], prs).length, 3, "a dead sentinel watches nothing");
  const archivedSentinel = classifyChild({ ...sentinelRow, session_status: "SESSION_STATUS_ARCHIVED" });
  assert.equal(unwatchedLandPrs([...kids, archivedSentinel], prs).length, 3, "an archived sentinel watches nothing");
});

test("CLI: UNOWNED-UNWATCHED sets exit 1 and --watching clears it", () => {
  const dir = path.resolve("artifacts/tmp/child-health-test");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "kids3.txt"), SESSIONS);
  fs.writeFileSync(path.join(dir, "prs3.json"), JSON.stringify([pr(8431, "landing claude:session_aliveCCCC", ["land"])]));
  const args = ["tools/ci/child-health.mjs", "--sessions", path.join(dir, "kids3.txt"), "--prs", path.join(dir, "prs3.json")];
  const r = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  const line = "UNOWNED-UNWATCHED #8431 owner landing claude:session_aliveCCCC (owner landing) → launch a PR sentinel (none live), SCOPE #8431";
  assert.deepEqual(r.stdout.split("\n").filter((l) => l === line), [line], r.stdout);
  const watched = spawnSync(process.execPath, [...args, "--watching", "8431"], { encoding: "utf8" });
  assert.deepEqual(watched.stdout.split("\n").filter((l) => l.startsWith("UNOWNED-UNWATCHED")), [], "--watching clears the PR line");
  assert.equal(watched.stdout.split("\n").filter((l) => l.startsWith("SENTINEL-NONE (1 open land PR)")).length, 1, "a watch list with no sentinel row on the pages is still no sentinel (#10211 A4)");
});

// #10510 H5-2: an archived owner is gone; its green draft reached no report (UNOWNED-* skip drafts).
test("deadOwnedPrs: a green draft whose owner session is archived is reported with cause archived", () => {
  const archived = classifyChild(row("session_archDraftZZ", "COMPLETED", { session_status: "SESSION_STATUS_ARCHIVED" }));
  const live = classifyChild(row("session_aliveCCCC", "WORKING"));
  assert.deepEqual([archived.dead, archived.archived], [false, true], "archived is not the DEAD test; deadOwnedPrs reads it apart");
  const prs = [{ ...pr(9001, "claude:session_archDraftZZ"), draft: true }, { ...pr(9002, "claude:session_aliveCCCC"), draft: true }];
  const out = deadOwnedPrs([archived, live], prs);
  assert.deepEqual(out.map((r) => [r.pr, r.cause, r.act]), [[9001, "archived", "PARK"]]);
  assert.equal(render([archived, live], out).split("\n").at(-1), "PARK     #9001 owner session_archDraftZZ (archived) → add needs-owner, then launch CONTINUE PR 9001");
});

// UNOWNED-DEAD (#1780 c7405520684 rank 4; retro #8584 D1): the sentinel's liveness test is the DEAD test, archived too.
test("sessionDeath: archived, failed and disconnected rows; live ones are null", () => {
  assert.equal(sessionDeath({ id: "s", session_status: "SESSION_STATUS_ARCHIVED", status_bucket: "SESSION_STATUS_BUCKET_COMPLETED" }), "archived");
  assert.equal(sessionDeath(row("s", "FAILED")), "failed");
  assert.equal(sessionDeath(row("s", "WORKING", { connection_status: "disconnected" })), "disconnected");
  assert.equal(sessionDeath(row("s", "WORKING")), null);
  assert.equal(sessionDeath(row("s", "COMPLETED")), null, "an idle finished session can still be woken");
  assert.equal(sessionDeath(null), null);
});

test("unownedDeadPrs: any ready PR whose owner is dead or archived and unwatched, land or not", () => {
  const kids = [...sessionsFrom(SESSIONS), { id: "session_archGGGG", title: "w", session_status: "SESSION_STATUS_ARCHIVED" }].map((r) => classifyChild(r));
  const prs = [
    pr(10, "cloud:session_failedBBBB until 2099-01-01T00:00Z"),          // failed owner, live-looking lease, no land
    pr(11, "cloud:session_archGGGG until 2099-01-01T00:00Z", ["land"]),  // archived owner
    pr(12, "landing claude:session_lostDDDD", ["land"]),                  // disconnected owner at land
    pr(13, "cloud:session_aliveCCCC until 2099-01-01T00:00Z"),           // live owner
    { ...pr(14, "cloud:session_failedBBBB"), draft: true },               // a draft is not watched
    pr(15, "cursor:bc-1"),                                                // another host: FOREIGN-LAPSED's
    pr(17, "landing antigravity:e7", ["land"]),                           // the same (#15967)
    pr(16, "cloud:session_neverHHHH"),                                    // unlisted: OWNER-GONE / UNOWNED-UNWATCHED
  ];
  const rows = unownedDeadPrs(kids, prs);
  assert.deepEqual(rows.map((r) => [r.pr, r.why]), [[10, "unknown"], [11, "archived"], [12, "disconnected"]]);
  assert.equal(unownedDeadLines(rows)[1], "UNOWNED-DEAD #11 owner cloud:session_archGGGG (archived) → launch a PR sentinel (none live), SCOPE #11");
  assert.deepEqual(unwatchedLandPrs(kids, prs).map((r) => r.pr), [], "no PR is reported twice");
  assert.deepEqual(unownedDeadPrs(kids, prs, { watching: watchingSet("#10 11") }).map((r) => r.pr), [12]);
  const sentinel = classifyChild({ id: "session_sentFFFF", title: "TASK pr-sentinel", tags: ["apex:task-pr-sentinel"], status_bucket: "SESSION_STATUS_BUCKET_IDLE" });
  assert.deepEqual(unownedDeadPrs([...kids, sentinel], prs), [], "a live sentinel reconciles them itself (HOW 4b)");
});

test("CLI: UNOWNED-DEAD sets exit 1", () => {
  const dir = path.resolve("artifacts/tmp/child-health-test");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "kids4.txt"), SESSIONS);
  fs.writeFileSync(path.join(dir, "prs4.json"), JSON.stringify([{ ...pr(8601, "cloud:session_lostDDDD until 2099-01-01T00:00Z"), labels: [{ name: "needs-owner" }] }]));
  const r = spawnSync(process.execPath, ["tools/ci/child-health.mjs", "--sessions", path.join(dir, "kids4.txt"), "--prs", path.join(dir, "prs4.json")], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout.trim().split("\n").pop(), "UNOWNED-DEAD #8601 owner cloud:session_lostDDDD (disconnected) → launch a PR sentinel (none live), SCOPE #8601");
});

// #9173 orchestrator notes (2026-12-08): "launch a PR sentinel (none live)" printed every cycle while one was live,
// because the sentinel row lacked the tag or the --blocks lineage filter dropped it. The recorded id fixes both.
test("recordedSentinels: state.json `sentinel` and the newest block's `sentinel:` line", () => {
  const blk = (session, at, sentinel) => `\`\`\`orchestrator\nsession: ${session}\n${sentinel ? `sentinel: ${sentinel}\n` : ""}at: ${at}\n\`\`\``;
  const blockText = JSON.stringify([{ body: blk("session_orchOld", "2026-12-07T01:00:00Z", "session_sentOld1") }, { body: blk("session_orchNew", "2026-12-08T01:00:00Z", "session_sentNew1 (sonnet)") }]);
  assert.deepEqual([...recordedSentinels({ state: { sentinel: "session_sentState" }, blockText })].sort(), ["session_sentNew1", "session_sentState"]);
  assert.deepEqual([...recordedSentinels({ state: { sentinel: ["session_aaaa01", "bad"] } })], ["session_aaaa01"]);
  assert.deepEqual([...recordedSentinels({})], []);
  // #11469 m2: a comment saved with CRLF line ends reads the same.
  const crlf = JSON.stringify([{ body: blk("session_orchNew", "2026-12-08T01:00:00Z", "session_sentCrlf").replace(/\n/g, "\r\n") }]);
  assert.deepEqual([...recordedSentinels({ blockText: crlf })], ["session_sentCrlf"]);
});

// #15059 row 3: recordedSentinels takes the newest block of THIS account; the other account's newer one is skipped.
test("#15059 recordedSentinels: the other account's newer block is skipped; no account: still counts", () => {
  const blk = (session, account, at, sentinel) => `\`\`\`orchestrator\nsession: ${session}\n${account ? `account: ${account}\n` : ""}sentinel: ${sentinel}\nat: ${at}\n\`\`\``;
  const both = JSON.stringify([
    { body: blk("session_orchMine", "fullaccess-h", "2026-12-25T10:00:00Z", "session_sentMine1") },
    { body: blk("session_orchTheirs", "w-i", "2026-12-25T11:00:00Z", "session_sentTheirs") },
  ]);
  const scope = (key) => blockScope({ account: key, env: {} });
  assert.deepEqual([...recordedSentinels({ blockText: both })].sort(), ["session_sentTheirs"], "unscoped: the newest of any account");
  assert.deepEqual([...recordedSentinels({ blockText: both, scope: scope("fullaccess-h") })], ["session_sentMine1"]);
  assert.deepEqual([...recordedSentinels({ blockText: both, scope: scope("w-i") })], ["session_sentTheirs"]);
  const legacy = JSON.stringify([
    { body: blk("session_orchMine", "fullaccess-h", "2026-12-25T10:00:00Z", "session_sentMine1") },
    { body: blk("session_orchOld", "", "2026-12-25T12:00:00Z", "session_sentLegacy") },
    { body: blk("session_orchTheirs", "w-i", "2026-12-25T13:00:00Z", "session_sentTheirs") },
  ]);
  assert.deepEqual([...recordedSentinels({ blockText: legacy, scope: scope("fullaccess-h") })], ["session_sentLegacy"], "a block with no account: still counts");
});

test("only an observed sentinel covers the PR, even when the lineage filter dropped its row", () => {
  const kids = sessionsFrom(SESSIONS).map((r) => classifyChild(r));
  const prs = [pr(1, "landing claude:session_aliveCCCC until 2026-12-03T12:00Z", ["land"])];
  const untagged = classifyChild({ id: "session_sentGGGG", title: "watcher", status_bucket: "SESSION_STATUS_BUCKET_IDLE" });
  const recorded = new Set(["session_sentGGGG"]);
  const children = withSentinels(kids, [...kids, untagged], recorded);
  assert.ok(children.some((c) => c.id === "session_sentGGGG" && c.sentinel), "the dropped row is added back as the sentinel");
  assert.deepEqual(unwatchedLandPrs(children, prs, { recorded }), [], "a live recorded sentinel reconciles it");
  const none = [...prs, pr(2, "none", ["land"])];
  for (const watching of [null, watchingSet("#9")]) {
    assert.deepEqual(unwatchedLandPrs(kids, none, { watching, recorded }).map((r) => [r.pr, r.act, r.next]), [
      [1, "RECONCILE", "verify recorded sentinel session_sentGGGG with get_session before sending WATCH #1"],
      [2, "RECONCILE", "verify recorded sentinel session_sentGGGG with get_session before sending WATCH #2"],
    ]);
  }
  assert.deepEqual(unownedDeadPrs(kids, [pr(3, "claude:cse_failedBBBB")], { recorded }).map((r) => [r.pr, r.act]), [[3, "RECONCILE"]]);
  assert.deepEqual(unownedDeadPrs(kids, [pr(3, "claude:cse_failedBBBB")]).map((r) => r.pr), [3], "a cse_ owner id is the listed session_ row (#9180)");
  assert.ok(withSentinels(kids, [...kids, untagged], new Set(["cse_sentGGGG"])).some((c) => c.id === "session_sentGGGG" && c.sentinel), "a recorded cse_ id marks the session_ row");
  assert.deepEqual(sentinelTarget(withSentinels(kids, [...kids, { ...untagged, archived: true }], recorded), recorded), null, "an archived recorded sentinel is no target");
  assert.equal(unwatchedLines(unwatchedLandPrs(kids, prs))[0], "UNOWNED-UNWATCHED #1 owner landing claude:session_aliveCCCC (owner landing) → launch a PR sentinel (none live), SCOPE #1", "nothing recorded: the launch row stands");
});

// #9259 R6: a failed session whose last tool_result is a hook or classifier refusal reads `refused`, not `unknown`.
const toolUse = (at, id) => ({ created_at: at, assistant: { message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "x" } }] } } });
const toolResult = (at, id, text, meta) => ({ created_at: at, user: { message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }] }] }, ...(meta ? { tool_result_meta: [{ id, ...meta }] } : {}) } });
const REFUSED_TEXT = "PreToolUse:Bash hook error: [.claude/hooks/bash-guard.sh]: BLOCKED: gh pr edit is a porcelain write; use gh api REST";
const refusalPage = (...evs) => envelope({ data: evs, has_more: false });

test("lastRefusal: a page ending on a hook refusal names it; a later tool or error result clears it", () => {
  const page = refusalPage(toolUse("2026-12-08T01:00:00Z", "t1"), toolResult("2026-12-08T01:00:01Z", "t1", "ok"),
    toolUse("2026-12-08T01:01:00Z", "t2"), toolResult("2026-12-08T01:01:01Z", "t2", REFUSED_TEXT),
    { created_at: "2026-12-08T01:01:05Z", result: { internal_anthropic_catchall: { subtype: "success", is_error: false } } });
  assert.deepEqual(lastRefusal(page), { text: REFUSED_TEXT.slice(0, 80), at: "2026-12-08T01:01:01Z" });
  assert.equal(lastRefusal(refusalPage(toolResult("2026-12-08T01:01:01Z", "t2", REFUSED_TEXT), toolResult("2026-12-08T01:02:00Z", "t3", "done"))), null, "a tool ran after it");
  assert.equal(lastRefusal(refusalPage(toolResult("2026-12-08T01:01:01Z", "t2", REFUSED_TEXT),
    { created_at: "2026-12-08T01:02:00Z", result: { internal_anthropic_catchall: { subtype: "error_during_execution", is_error: true, result: "boom" } } })), null, "an error result follows");
  assert.equal(lastRefusal(refusalPage(toolResult("2026-12-08T01:01:01Z", "t2", "fine output"))), null);
  assert.ok(lastRefusal(refusalPage(toolResult("2026-12-08T01:01:01Z", "t2", "x", { permission_decision: { decision: "deny", reason_type: "classifier" } }))), "a classifier deny in the result meta");
  for (const t of ["BLOCKED: no", "PreToolUse:Edit hook error", "Permission to use Bash has been denied."]) assert.match(t, REFUSAL);
  assert.doesNotMatch("all tests passed; nothing BLOCKED: here", REFUSAL);
});

test("classifyChild + render: a failed child whose page ends on a refusal prints refused; quota and failed cases unchanged", () => {
  const page = refusalPage(toolUse("2026-12-08T01:01:00Z", "t2"), toolResult("2026-12-08T01:01:01Z", "t2", REFUSED_TEXT));
  const c = classifyChild(row("session_refusedHHHH", "FAILED"), null, lastRefusal(page));
  assert.equal(c.cause, "refused");
  assert.equal(c.refused, REFUSED_TEXT.slice(0, 80));
  assert.match(render([c], []), new RegExp(`DEAD session_refusedHHHH refused — .* · last tool refused: ${REFUSED_TEXT.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.* → relay the refusal, relaunch only with the fix`));
  assert.equal(classifyChild(row("session_quotaAAAA", "FAILED"), { is_error: true, result: QUOTA_TEXT }, lastRefusal(page)).cause, "quota", "quota still wins");
  assert.equal(classifyChild(row("session_failedBBBB", "FAILED"), { is_error: true, result: "TypeError" }, lastRefusal(page)).cause, "failed", "an error result is a failure");
  assert.equal(classifyChild(row("session_failedBBBB", "FAILED")).cause, "unknown");
  assert.equal(classifyChild(row("session_aliveCCCC", "WORKING"), null, lastRefusal(page)).dead, false, "a refusal alone does not make a live child dead");
});

test("sessionKey (via ownerKey): cse_X and session_X are one session", () => {
  assert.equal(sessionKey("cse_01AB"), sessionKey("session_01AB"));
  assert.notEqual(sessionKey("session_01AB"), sessionKey("session_01AC"));
});

// #8584 m1: an `unknown` dead child takes the cause from its hook's DEAD|CAP comment line (session-report.mjs).
test("#8584 m1: a DEAD/CAP comment line names an unknown child's cause; none leaves it unknown", () => {
  const dead = classifyChild(row("session_x", "FAILED"));
  assert.equal(dead.cause, "unknown");
  const comments = [
    { created_at: "2026-12-08T10:00:00Z", body: "`DEAD session_x #123 abc1234 session-end:other`\n\nsession-report.mjs (SessionEnd)." },
    { created_at: "2026-12-08T11:00:00Z", body: "`DEAD session_x #123 abc1234 rate_limit`\n\nsession-report.mjs (StopFailure)." },
    { created_at: "2026-12-08T12:00:00Z", body: "`DEAD session_other #9 - billing_error`" },
  ];
  assert.deepEqual(reportedCause(comments, "cse_x"), { kind: "DEAD", cause: "rate_limit", pr: "#123", at: "2026-12-08T11:00:00Z" });
  const [c] = withReportedCauses([dead], comments);
  assert.equal(c.cause, "rate_limit");
  const line = render([c], []).split("\n")[1];
  assert.equal(line.split(" ").slice(0, 3).join(" "), "DEAD session_x rate_limit");
  assert.equal(line.slice(line.indexOf("(hook")), "(hook DEAD #123 2026-12-08T11:00:00Z)");
  const [u] = withReportedCauses([dead], comments.slice(2));
  assert.equal(u.cause, "unknown");
  assert.equal(render([u], []).split("\n")[1].split(" ").slice(0, 3).join(" "), "DEAD session_x unknown");
  const quota = classifyChild(row("session_x", "FAILED"), { is_error: true, result: QUOTA_TEXT });
  assert.equal(withReportedCauses([quota], comments)[0].cause, "quota", "a known cause is kept");
});

test("#8584 m1 CLI: --reports feeds the saved PR comments offline", () => {
  const dir = path.resolve("artifacts/tmp/child-health-test");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "kids-m1.txt"), envelope({ data: [row("session_xDEAD1", "FAILED")], has_more: false }));
  fs.writeFileSync(path.join(dir, "prs-m1.json"), JSON.stringify([pr(123, "claude:session_xDEAD1")]));
  fs.writeFileSync(path.join(dir, "reports-m1.json"), JSON.stringify([{ created_at: "2026-12-08T11:00:00Z", body: "`DEAD session_xDEAD1 #123 abc1234 rate_limit`" }]));
  const args = ["tools/ci/child-health.mjs", "--sessions", path.join(dir, "kids-m1.txt"), "--prs", path.join(dir, "prs-m1.json")];
  const r = spawnSync(process.execPath, [...args, "--reports", path.join(dir, "reports-m1.json")], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  const j = JSON.parse(spawnSync(process.execPath, [...args, "--reports", path.join(dir, "reports-m1.json"), "--json"], { encoding: "utf8" }).stdout);
  assert.equal(j.children[0].cause, "rate_limit");
  assert.deepEqual(j.prs.map((x) => [x.pr, x.cause]), [[123, "rate_limit"]], "the PR row carries the reported cause");
  const none = JSON.parse(spawnSync(process.execPath, [...args, "--json"], { encoding: "utf8" }).stdout);
  assert.equal(none.children[0].cause, "unknown");
});

// #10211 A4/B3: #10198 went red at 07:22Z with nobody watching; the old sentinel had been idle and disconnected since
// 07:05Z, and the shepherd had no liveness check at all. Both numbered tags count by prefix.
test("roleLiveness: SENTINEL-IDLE, SENTINEL-NONE and SHEPHERD-IDLE (#10211)", () => {
  const now = Date.parse("2026-12-10T08:00:00Z");
  const ago = (min) => new Date(now - min * 60000).toISOString();
  const sent = (o = {}) => ({ id: "session_sent2AAAA", title: "TASK pr-sentinel-2", tags: ["apex:task-pr-sentinel-2"], status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: ago(5), ...o });
  const rev = (o = {}) => ({ id: "session_judgeBBBB", title: "PR shepherd fullaccess-h · 1", tags: ["apex:task-pr-shepherd"], status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: ago(5), ...o });
  const land = [pr(10198, "landing claude:session_goneCCCC", ["land"])];
  const kinds = (rows, o = {}) => roleLiveness(rows, { prs: land, now, triggers: [], ...o }).map((r) => `${r.kind} ${r.id || "-"} ${r.why}`);
  assert.deepEqual(kinds([sent(), rev()]), [], "fresh rows are live");
  assert.deepEqual(kinds([sent({ connection_status: "disconnected" })]), ["SENTINEL-IDLE session_sent2AAAA disconnected"]);
  assert.deepEqual(kinds([sent({ updated_at: ago(IDLE_MIN + 15) })]), ["SENTINEL-IDLE session_sent2AAAA quiet 75 min, no pending send_later or routine"]);
  const net = { id: "trig_net", enabled: true, persistent_session_id: "session_sent2AAAA", run_once_at: ago(-20) };
  assert.deepEqual(kinds([sent({ updated_at: ago(75) })], { triggers: [net] }), [], "a pending send_later safety net keeps a quiet sentinel live");
  assert.deepEqual(kinds([sent({ updated_at: ago(75) })], { triggers: [{ ...net, run_once_at: ago(30) }] }).length, 1, "a send_later already past is not pending");
  assert.deepEqual(kinds([sent({ updated_at: ago(75) })], { triggers: null }), ["SENTINEL-IDLE session_sent2AAAA quiet 75 min, pending send_later unknown (pass --triggers)"]);
  assert.deepEqual(kinds([rev({ updated_at: ago(90) })]), ["SHEPHERD-IDLE session_judgeBBBB quiet 90 min, no pending send_later or routine", "SENTINEL-NONE - 1 open land PR"]);
  const hourly = { id: "trig_hourly", enabled: true, persistent_session_id: "session_judgeBBBB", cron_expression: "7 * * * *" };
  assert.deepEqual(kinds([sent(), rev({ updated_at: ago(90) })], { triggers: [hourly] }), [], "the shepherd's hourly backstop routine counts as pending");
  assert.deepEqual(kinds([sent({ session_status: "SESSION_STATUS_ARCHIVED" })]), ["SENTINEL-NONE - 1 open land PR"], "an archived sentinel is none");
  assert.deepEqual(kinds([sent({ status_bucket: "SESSION_STATUS_BUCKET_FAILED" })]), ["SENTINEL-NONE - 1 open land PR"], "a failed sentinel is none");
  assert.deepEqual(kinds([], { prs: [] }), [], "no land PR, no sentinel needed");
  assert.deepEqual(kinds([sent(), rev()], { prs: [{ ...land[0], draft: true }] }), [], "a draft needs no sentinel");
  assert.deepEqual(kinds([], { recorded: new Set(["session_recRRRR"]) }), ["SENTINEL-NONE session_recRRRR 1 open land PR"]);
  assert.deepEqual(roleLivenessLines(roleLiveness([rev({ updated_at: ago(90) })], { prs: land, now, triggers: [] })), [
    "SHEPHERD-IDLE session_judgeBBBB (quiet 90 min, no pending send_later or routine) → send_message session_judgeBBBB `SHEPHERD cycle` (wakes it); no turn within 10 min → relaunch from skill fleet references/shepherd.md §Launch",
    "SENTINEL-NONE (1 open land PR) → launch a PR sentinel (skill fleet references/sentinel.md §Launch), SCOPE #10198",
  ]);
});

// #10478: roleLiveness named SENTINEL-NONE but never the shepherd's NONE, so a fleet with no standing shepherd read healthy.
test("roleLiveness: SHEPHERD-NONE while a draft is open and no shepherd lives (#10478)", () => {
  const now = Date.parse("2026-12-10T08:00:00Z");
  const fresh = new Date(now - 5 * 60000).toISOString();
  const sent = { id: "session_sent2AAAA", tags: ["apex:task-pr-sentinel-2"], status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: fresh };
  const draft = [{ ...pr(10478, "claude:session_wrkDDDD"), draft: true }];
  const kinds = (rows, prs = draft) => roleLivenessLines(roleLiveness(rows, { prs, now, triggers: [] }));
  assert.deepEqual(kinds([sent]), ["SHEPHERD-NONE (1 open draft) → launch a PR shepherd (skill fleet references/shepherd.md §Launch)"]);
  assert.deepEqual(kinds([sent, { id: "session_oneOffEEEE", tags: ["apex:task-pr-reviewer"], status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: fresh }]).map((l) => l.split(" ")[0]),
    ["SHEPHERD-NONE"], "a one-off pr-reviewer task is not the standing shepherd");
  assert.deepEqual(kinds([sent, { id: "session_judgeBBBB", tags: ["apex:task-pr-shepherd"], status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: fresh }]), []);
  // back-compat for one rotation: the old tag still counts; drop after 2026-12-26
  assert.deepEqual(kinds([sent, { id: "session_judgeBBBB", tags: ["apex:task-pr-review-ship"], status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: fresh }]), []);
  assert.deepEqual(kinds([sent], []), [], "no draft, no shepherd needed");
});

test("isSentinel matches the tag by prefix: apex:task-pr-sentinel and apex:task-pr-sentinel-2 (#10211 A4)", () => {
  const tags = ["apex:task-pr-sentinel", "apex:task-pr-sentinel-2", "apex:task-pr-sentinel-17"];
  assert.deepEqual(tags.map((tag) => isSentinel({ id: "s", tags: [tag] })), [true, true, true]);
  assert.ok(!isSentinel({ id: "s", tags: ["apex:task-pr-shepherd"] }), "the shepherd is not a sentinel");
});

// #10478: the shepherd regex was a bare prefix, so the one-off `apex:task-pr-reviewer` task read as the standing shepherd.
test("fleetRole: the standing shepherd's tags, not the one-off apex:task-pr-reviewer (#10478)", () => {
  const role = (tags, title = "") => fleetRole({ tags, title });
  assert.equal(role(["apex:task-pr-reviewer"]), null, "the one-off review task is not the standing shepherd");
  assert.equal(role(["apex:task-pr-reviewer"], "TASK pr-reviewer"), null, "an apex: tag wins over the title");
  assert.equal(role(["apex:task-pr-shepherd"]), "Shepherd");
  assert.equal(role(["apex:task-pr-shepherd-2"]), "Shepherd", "a successor's numbered slug counts");
  assert.equal(role([], "PR shepherd fullaccess-h · 2"), "Shepherd", "a title is the fallback without tags");
  // back-compat for one rotation: the old tags and title; drop after 2026-12-26
  assert.equal(role(["apex:task-pr-review-ship"]), "Shepherd");
  assert.equal(role(["apex:task-pr-review-ship-2"]), "Shepherd");
  assert.equal(role(["apex:task-pr-reviewer-2"]), "Shepherd");
  assert.equal(role([], "TASK pr-reviewer for the orchestrator"), "Shepherd");
  assert.equal(role(["apex:task-pr-sentinel-2"]), "Sentinel");
  assert.ok(!SHEPHERD_RE.test("apex:task-pr-reviewer"));
});

// #12654: anchors had no liveness check, and a busy fleet session near its context limit never read IDLE.
const R1 = "session_017Yzwxzh2pzVA1BoLQ6ydzw", R2 = "session_017YzwxyJtYm9pLPw6RsjhnG", S23 = "session_017YzwxyYiFDaaJ3KRYZapZu";
const anchorBlock = `\`\`\`orchestrator\nsession: session_orchNOW\naccount: acct\nenv-role: orchestrator\ntriggers: none\nanchor: ${R1} (depth 1); backup ${R2}\nsentinel: ${S23}\nat: 2026-12-16T07:00:00Z\n\`\`\`\n`;
const healthyFleet = () => [
  { id: R1, title: "Orchestrator anchor R1", status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: "2026-12-16T07:00:00Z" },
  { id: R2, title: "Orchestrator anchor R2", status_bucket: "SESSION_STATUS_BUCKET_IDLE", updated_at: "2026-12-16T07:00:00Z" },
  { id: S23, title: "PR sentinel w-i · 23", tags: ["apex:task-pr-sentinel-23"], status_bucket: "SESSION_STATUS_BUCKET_WORKING", created_at: "2026-12-15T23:06:00Z",
    updated_at: "2026-12-16T07:00:00Z", context_usage: { used_tokens: 90_000, max_tokens: 300_000 } },
  { id: "session_shepAAAA", title: "PR shepherd w-i · 18", tags: ["apex:task-pr-shepherd-18"], status_bucket: "SESSION_STATUS_BUCKET_IDLE",
    updated_at: "2026-12-16T07:00:00Z", external_metadata: { context_usage: { used_tokens: 120_000, max_tokens: 300_000 } } },
];
const now12654 = Date.parse("2026-12-16T07:05:00Z");

test("#12654 anchorHealth: an archived anchor gives ANCHOR-GONE; absent and disconnected too; a healthy fleet gives none", () => {
  assert.deepEqual(anchorHealth(healthyFleet(), anchorBlock), []);
  assert.deepEqual(anchorHealth(healthyFleet(), ""), [], "no --blocks: no anchor check");
  const archived = healthyFleet().map((r) => (r.id === R1 ? { ...r, session_status: "SESSION_STATUS_ARCHIVED", status_bucket: "SESSION_STATUS_BUCKET_COMPLETED" } : r));
  const rows = anchorHealth(archived, anchorBlock);
  assert.deepEqual(rows.map((r) => [r.kind, r.id, r.why]), [["ANCHOR-GONE", R1, "primary anchor archived"]]);
  assert.deepEqual(roleLivenessLines(rows), ["ANCHOR-GONE session_017Yzwxzh2pzVA1BoLQ6ydzw (primary anchor archived) → `brief.mjs send anchor --backup` spawns the next orchestrator meanwhile; name a new anchor in the block and tell Bryce"]);
  const noBackup = healthyFleet().filter((r) => r.id !== R2);
  assert.deepEqual(anchorHealth(noBackup, anchorBlock).map((r) => [r.id, r.why]), [[R2, "backup anchor absent from the saved pages"]]);
  const lost = healthyFleet().map((r) => (r.id === R2 ? { ...r, connection_status: "disconnected" } : r));
  assert.deepEqual(anchorHealth(lost, JSON.stringify([{ body: anchorBlock }])).map((r) => r.why), ["backup anchor disconnected"]);
});

test("#12654 roleContext: a sentinel at 250k of 400k gives SENTINEL-CTX; a healthy fleet gives none", () => {
  assert.deepEqual(contextOf({ context_usage: { used_tokens: 5 } }), { used: 5, max: CTX_WINDOW });
  assert.equal(contextOf({}), null);
  assert.deepEqual(roleContext(healthyFleet(), { now: now12654 }), []);
  const hot = healthyFleet().map((r) => (r.id === S23 ? { ...r, context_usage: { used_tokens: 249_577, max_tokens: 400_000 } } : r));
  const rows = roleContext(hot, { now: now12654 });
  assert.deepEqual(rows.map((r) => [r.kind, r.id, r.why]), [["SENTINEL-CTX", S23, "250k/400k tokens, mark 245k, 8.0 h old"]]);
  assert.deepEqual(roleLivenessLines(rows), [`SENTINEL-CTX ${S23} (250k/400k tokens, mark 245k, 8.0 h old) → treat it as its \`SENTINEL rotate\`: launch the successor now (skill fleet references/sentinel.md §Rotation; successor first, its handover releases ${S23})`]);
  assert.equal(roleContext(hot, { ctxAt: { Sentinel: 260_000 }, now: now12654 }).length, 0, "the mark is a parameter");
  const shep = healthyFleet().map((r) => (r.id === "session_shepAAAA" ? { ...r, external_metadata: { context_usage: { used_tokens: CTX_AT.Shepherd } } } : r));
  assert.deepEqual(roleContext(shep, { now: now12654 }).map((r) => r.kind), ["SHEPHERD-CTX"]);
  const gone = hot.map((r) => (r.id === S23 ? { ...r, status_bucket: "SESSION_STATUS_BUCKET_FAILED" } : r));
  assert.deepEqual(roleContext(gone, { now: now12654 }), [], "a failed sentinel is SENTINEL-NONE's, not CTX");
});

test("#12654 CLI: ANCHOR-GONE and SENTINEL-CTX set exit 1; a healthy fleet with --blocks exits 0", () => {
  const dir = path.resolve("artifacts/tmp/child-health-12654");
  fs.mkdirSync(dir, { recursive: true });
  const fresh = (r) => ({ ...r, updated_at: new Date().toISOString() });
  const write = (rows) => fs.writeFileSync(path.join(dir, "s.json"), JSON.stringify(rows.map(fresh)));
  fs.writeFileSync(path.join(dir, "b.json"), JSON.stringify([{ body: anchorBlock }]));
  fs.writeFileSync(path.join(dir, "p.json"), "[]");
  const noAcct = { APEX_ACCOUNT: "", APEX_ORCH_ENV: "" };
  const run = (env = noAcct) => nodeRun("tools/ci/child-health.mjs", ["--sessions", path.join(dir, "s.json"), "--blocks", path.join(dir, "b.json"),
    "--prs", path.join(dir, "p.json"), "--triggers", path.join(dir, "p.json"), "--state", path.join(dir, "none.json")], env);
  write(healthyFleet());
  let r = run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.split("\n").filter((l) => /^(?:ANCHOR-GONE|\w+-CTX) /.test(l)), []);
  write(healthyFleet().filter((x) => x.id !== R1).map((x) => (x.id === S23 ? { ...x, context_usage: { used_tokens: 250_000, max_tokens: 400_000 } } : x)));
  r = run();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const lines = r.stdout.split("\n");
  assert.deepEqual(lines.filter((l) => l.startsWith("ANCHOR-GONE ")).map((l) => l.split(" → ")[0]), [`ANCHOR-GONE ${R1} (primary anchor absent from the saved pages)`]);
  assert.deepEqual(lines.filter((l) => l.startsWith("SENTINEL-CTX ")).map((l) => l.split(" (")[0]), [`SENTINEL-CTX ${S23}`]);
  // #15059 row 4: clearing only APEX_ACCOUNT still falls through APEX_ORCH_ENV; both must be blank for the fixture.
  r = run({ APEX_ACCOUNT: "", APEX_ORCH_ENV: "" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.split("\n").filter((l) => l.startsWith("ANCHOR-GONE ")).map((l) => l.split(" → ")[0]), [`ANCHOR-GONE ${R1} (primary anchor absent from the saved pages)`]);
});

test("CLI without --board: the live pr-board read settles and returns rows (#12760)", () => {
  // pr-board.mjs imports child-health.mjs, so a top-level `await main()` here deadlocked main()'s dynamic import of
  // pr-board: Node exited 13 with no output. A fake curl on PATH serves the GitHub reads, so the run stays offline.
  const dir = path.resolve("artifacts/tmp/child-health-test/live-board");
  fs.mkdirSync(dir, { recursive: true });
  const past = new Date(Date.now() - 3600e3).toISOString();
  const lapsed = { ...pr(9, `landing claude:session_aliveCCCC until ${past}`, ["land"]), draft: false, state: "open",
    head: { sha: "a".repeat(40), ref: "claude/x" }, base: { ref: "claude/f1-game-project-26h3ng" } };
  fs.writeFileSync(path.join(dir, "prs.json"), JSON.stringify([lapsed]));
  fs.writeFileSync(path.join(dir, "pr9.json"), JSON.stringify(lapsed));
  fs.writeFileSync(path.join(dir, "sessions.txt"), SESSIONS);
  const curl = path.join(dir, "curl");
  // The URL is the last argument; -w's line is "<status> <etag> <retry-after>".
  fs.writeFileSync(curl, `#!/bin/sh
cat >/dev/null
for u; do :; done
case "$u" in
  *"/pulls?state=open"*) cat "${dir}/prs.json" ;;
  */pulls/9) cat "${dir}/pr9.json" ;;
  *) printf '[]' ;;
esac
printf '\\n200  '
`, { mode: 0o755 });
  const r = spawnSync(process.execPath, ["tools/ci/child-health.mjs", "--sessions", path.join(dir, "sessions.txt"), "--watching", "#9", "--json"],
    { encoding: "utf8", timeout: 60e3, env: cleanEnv({ PATH: `${dir}:${process.env.PATH}`, GH_TOKEN: "test-token", GITHUB_TOKEN: "" }) });
  assert.notEqual(r.status, 13, `unsettled top-level await: ${r.stderr}`);
  assert.ok(r.stdout.trim() || r.stderr.trim(), "never exits silently");
  assert.ok([0, 1].includes(r.status), `status ${r.status}: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.ok(Array.isArray(out.landRed), "the live board fed LAND-RED");
  assert.ok(out.children.length > 0);
});

// Retro R10 B1 (#13426): child-health and `brief.mjs reap` share lib/roles.mjs sessionFleetRole: an untagged session
// the newest block names on its shepherd: line counts as the shepherd (no SHEPHERD-NONE while it lives).
test("roleLiveness: the block's shepherd: line names an untagged session as the shepherd", () => {
  const now = Date.parse("2026-12-18T01:00:00Z");
  const prs = [{ number: 1, draft: true, state: "open", labels: [] }];
  const row = { id: "session_01SHEP", title: "untitled", status_bucket: "working", updated_at: "2026-12-18T00:59:00Z" };
  assert.deepEqual(roleLiveness([row], { prs, now, triggers: [] }).map((r) => r.kind), ["SHEPHERD-NONE"]);
  assert.deepEqual(roleLiveness([row], { prs, now, triggers: [], fleet: new Map([["session_01SHEP", "shepherd"]]) }), []);
});

// #13184 D7 / #13288 R4 R10 (issue #13611): a clean end is not DEAD; an ownerless or red-alone draft is STRANDED; a
// launch that never ran a turn is ZERO-TURN.
const NOW = Date.parse("2026-12-17T12:00:00Z");
const assistantPage = (...texts) => envelope({ data: texts.map((t, i) => ({ created_at: `2026-12-17T11:0${i}:00Z`, assistant: { message: { content: [{ type: "text", text: t }] } } })), has_more: false });

test("D7: a failed bucket whose session wrote its ledger end or a land act is completed, not DEAD", () => {
  const failed = row("session_ledgerAAAA", "FAILED");
  const page = assistantPage("LEDGER_END: report sent; detail in the ledger comment.");
  const c = classifyChild(failed, null, null, { page, now: NOW });
  assert.equal(c.dead, false, "the archive mid-turn read failed, but the work finished");
  assert.ok(c.completed?.mark, JSON.stringify(c));
  assert.equal(render([c], []).split("\n").some((l) => l.startsWith("DEAD")), false);
  const landed = classifyChild(row("session_landBBBB", "FAILED", { post_turn_summary: { recent_action: "land requested on #13223" } }), null, null, { now: NOW });
  assert.equal(landed.dead, false);
  const land = { type: "tool_use", name: "Bash", input: { command: "gh api -X POST repos/o/r/issues/7/labels -f 'labels[]=land'" } };
  assert.equal(cleanEnd({}, null, envelope({ data: [{ created_at: "x", assistant: { message: { content: [land] } } }], has_more: false })), "labels[]=land");
  assert.equal(classifyChild(failed, null, null, { page: assistantPage("still editing"), now: NOW }).dead, true, "no end mark: still DEAD");
});

test("R4: an ownerless or red-alone draft prints STRANDED; a live, dead, held or young draft does not", () => {
  const old = "2026-12-17T09:00:00Z";
  const draft = (number, owner, extra = {}) => ({ ...pr(number, owner), draft: true, updated_at: old, ...extra });
  const live = classifyChild(row("session_aliveCCCC", "WORKING"), null, null, { now: NOW });
  const ended = classifyChild(row("session_endDDDD", "FAILED", { post_turn_summary: { recent_action: "land requested" } }), null, null, { now: NOW });
  const prs = [draft(1, "none"), draft(2, "cloud:session_aliveCCCC until 2026-12-17T16:00Z"), draft(3, "released cloud:session_x1 at 2026-12-17T10:00Z"),
    draft(4, "cloud:session_endDDDD until 2026-12-17T16:00Z"), draft(5, "cloud:session_unlistedEEEE until 2026-12-17T10:00Z"),
    draft(6, "cloud:session_unlisted2FFF until 2026-12-17T16:00Z"), draft(7, "none", { labels: [{ name: "hold" }] }),
    draft(8, "none", { updated_at: new Date(NOW - (STRANDED_MIN - 5) * 60e3).toISOString() }), { ...pr(9, "none"), draft: false, updated_at: old },
    draft(10, "antigravity:e7 until 2026-12-17T16:00Z"), draft(11, "released antigravity:e7 at 2026-12-17T10:00Z")]; // #15967: pr-board's rows
  const board = [{ number: 1, ci: "failure" }, { number: 5, ci: "failure" }, { number: 10, ci: "failure" }];
  const rows = strandedDrafts([live, ended], prs, { board, now: NOW });
  assert.deepEqual(rows.map((r) => r.pr), [1, 3, 4, 5], JSON.stringify(rows));
  const lines = strandedLines(rows);
  assert.equal(lines[0], "STRANDED #1 draft owner none (no owner; ci failure) → add needs-owner, then launch CONTINUE PR 1");
  assert.equal(lines[3], "STRANDED #5 draft owner cloud:session_unlistedEEEE (owner session_unlistedEEEE unlisted; ci failure) → add needs-owner, then launch CONTINUE PR 5 (verify session_unlistedEEEE with get_session first)");
  assert.equal(strandedDrafts([], [draft(1, "none", { labels: [{ name: "needs-owner" }] })], { now: NOW })[0].act, "RELAUNCH");
});

test("R10: a session with zero assistant rows, or updated_at at created_at, prints ZERO-TURN", () => {
  const born = "2026-12-17T11:00:00Z";
  const userOnly = envelope({ data: [{ created_at: born, user: { message: { content: "ISSUE 1" } } }], has_more: false });
  const z = classifyChild(row("session_zeroAAAA", "COMPLETED", { created_at: born, updated_at: "2026-12-17T11:30:00Z" }), null, null, { page: userOnly, now: NOW });
  assert.equal(z.zeroTurn, "no assistant turn on its saved page");
  assert.ok(render([z], []).split("\n").some((l) => l.startsWith("ZERO-TURN session_zeroAAAA (no assistant turn on its saved page)")), render([z], []));
  assert.equal(zeroTurn({ created_at: born, updated_at: "2026-12-17T11:00:20Z" }, { now: NOW }), "updated_at 20 s after created_at");
  assert.equal(zeroTurn({ created_at: born, updated_at: "2026-12-17T11:00:20Z" }, { page: assistantPage("hi"), now: NOW }), null, "an assistant row is a turn");
  assert.equal(zeroTurn({ created_at: born, updated_at: "2026-12-17T11:40:00Z" }, { page: resultPage(), now: NOW }), null, "a result-only page proves nothing");
  assert.equal(zeroTurn({ created_at: "2026-12-17T11:55:00Z", updated_at: "2026-12-17T11:55:00Z" }, { now: NOW }), null, "a fresh launch is still booting");
  assert.equal(zeroTurn({ created_at: "2026-12-15T11:00:00Z", updated_at: "2026-12-15T11:00:00Z" }, { now: NOW }), null, "older than a day is history");
});

// #15012 R32-R36 (orchestration audit): the rotation mark, truncated pages, cross-account anchors, the stranded lease.
const fleetContext = JSON.parse(fs.readFileSync(path.resolve("tests/data/fleet-roles.json"), "utf8")).context;

test("#15012 R32: the -CTX marks are fleet-roles.json's caps, not a second constant", () => {
  assert.equal(capTokens({ caps: { sentinel: "245k" } }, "sentinel"), 245_000);
  assert.equal(capTokens({ caps: { shepherd: "start+160k" }, firstTurnK: { shepherd: 105 } }, "shepherd"), 265_000);
  assert.equal(capTokens({ caps: { orchestrator: null } }, "orchestrator"), null);
  assert.equal(capTokens({ caps: { shepherd: "start+160k" } }, "shepherd"), null, "no measured first turn: no mark");
  assert.deepEqual({ ...ctxMarks({ caps: { sentinel: "200k" } }) }, { Sentinel: 200_000 }, "an unread cap gives no mark, never a stale one");
  assert.deepEqual({ ...CTX_AT }, { Sentinel: capTokens(fleetContext, "sentinel"), Shepherd: capTokens(fleetContext, "shepherd") });
  assert.equal(CTX_AT.Sentinel, Number.parseInt(fleetContext.caps.sentinel, 10) * 1000, "the sentinel's absolute cap");
  assert.equal(CTX_WINDOW, fleetContext.windowK * 1000);
  const at = (used) => healthyFleet().map((r) => (r.id === S23 ? { ...r, context_usage: { used_tokens: used, max_tokens: CTX_WINDOW } } : r));
  assert.deepEqual(roleContext(at(CTX_AT.Sentinel - 95_000), { now: now12654 }), [], "95k under the cap asks for no rotation");
  assert.deepEqual(roleContext(at(CTX_AT.Sentinel), { now: now12654 }).map((r) => r.kind), ["SENTINEL-CTX"]);
});

test("#15012 R34: a truncated page asks for the next page, never a duplicate sentinel or shepherd", () => {
  const page = (rows, has_more) => envelope({ data: rows, has_more });
  const first = sessionsPage(page([row("session_w1AAAA", "WORKING")], true));
  assert.deepEqual([first.rows.length, first.hasMore], [1, true]);
  assert.deepEqual(sessionsPage('[{"id":"session_x1y2z3"}]'), { rows: [{ id: "session_x1y2z3" }], hasMore: false });
  assert.equal(pagesTruncated([first]), true);
  assert.equal(pagesTruncated([first, sessionsPage(page([], false))]), false, "a page that reads the end closes the list");
  assert.equal(pagesTruncated([sessionsPage("[]")]), false);
  const prs = [pr(1, "landing cloud:session_goneZZZZ", ["land"]), { ...pr(2, "none"), draft: true }];
  const whole = roleLiveness(first.rows, { prs, now: NOW });
  assert.equal(whole.find((r) => r.kind === "SENTINEL-NONE").next, "launch a PR sentinel (skill fleet references/sentinel.md §Launch), SCOPE #1");
  const cut = roleLiveness(first.rows, { prs, truncated: true, now: NOW });
  assert.deepEqual(cut.map((r) => [r.kind, r.why, r.next]), [["SENTINEL-NONE", "1 open land PR, pages truncated", "the saved pages are truncated (has_more): save the next list_sessions page and re-run before any launch (a sentinel on an unsaved page would get a duplicate)"],
    ["SHEPHERD-NONE", "1 open draft, pages truncated", "the saved pages are truncated (has_more): save the next list_sessions page and re-run before any launch (a shepherd on an unsaved page would get a duplicate)"]]);
  const dir = path.resolve("artifacts/tmp/child-health-15012");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "s1.txt"), page([row("session_w1AAAA", "WORKING", { updated_at: new Date().toISOString() })], true));
  fs.writeFileSync(path.join(dir, "s2.txt"), page([], false));
  fs.writeFileSync(path.join(dir, "p.json"), JSON.stringify([pr(1, "landing cloud:session_goneZZZZ", ["land"])]));
  const run = (...pages) => nodeRun("tools/ci/child-health.mjs", [...pages.flatMap((f) => ["--sessions", path.join(dir, f)]), "--prs", path.join(dir, "p.json"), "--state", path.join(dir, "none.json")], { APEX_ACCOUNT: "", APEX_ORCH_ENV: "" });
  const none = (r) => r.stdout.split("\n").filter((l) => l.split(" ")[0] === "SENTINEL-NONE").map((l) => l.split(" → ")[0]);
  assert.deepEqual(none(run("s1.txt")), ["SENTINEL-NONE (1 open land PR, pages truncated)"]);
  assert.deepEqual(none(run("s1.txt", "s2.txt")), ["SENTINEL-NONE (1 open land PR)"]);
});

test("#15012 R35: ANCHOR-GONE reads one account's blocks; the other account's newer block is not this fleet's", () => {
  const scope = (key) => ({ key, json: { default: "fullaccess-h", accounts: { "fullaccess-h": {}, "w-i": {} } } });
  const other = "session_01otherAnchorWWWW";
  const mine = anchorBlock.replace("account: acct", "account: fullaccess-h");
  const theirs = `\`\`\`orchestrator\nsession: session_orchWI\naccount: w-i\nenv-role: orchestrator\ntriggers: none\nanchor: ${other} (depth 1)\nat: 2026-12-16T08:00:00Z\n\`\`\`\n`;
  const both = JSON.stringify([{ body: mine }, { body: theirs }]);
  assert.deepEqual(anchorHealth(healthyFleet(), both).map((r) => r.id), [other], "unscoped: the newest block of any account (the old read)");
  assert.deepEqual(anchorHealth(healthyFleet(), both, { scope: scope("fullaccess-h") }), [], "this account's anchors are live");
  assert.deepEqual(anchorHealth(healthyFleet(), both, { scope: scope("w-i") }).map((r) => [r.id, r.why]), [[other, "primary anchor absent from the saved pages"]]);
  const dir = path.resolve("artifacts/tmp/child-health-15012");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "fleet.json"), JSON.stringify(healthyFleet().map((r) => ({ ...r, updated_at: new Date().toISOString() }))));
  fs.writeFileSync(path.join(dir, "b.json"), both);
  fs.writeFileSync(path.join(dir, "none.json.prs"), "[]");
  const run = (account) => nodeRun("tools/ci/child-health.mjs", ["--sessions", path.join(dir, "fleet.json"), "--blocks", path.join(dir, "b.json"),
    "--prs", path.join(dir, "none.json.prs"), "--triggers", path.join(dir, "none.json.prs"), "--state", path.join(dir, "none.json"), "--account", account]);
  const anchors = (r) => r.stdout.split("\n").filter((l) => l.split(" ")[0] === "ANCHOR-GONE").map((l) => l.split(" ")[1]);
  assert.deepEqual(anchors(run("fullaccess-h")), []);
  assert.deepEqual(anchors(run("w-i")), [other]);
  const bad = run("nope");
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.equal(bad.stderr.split(" is not in ")[0], 'child-health: account "nope" (--account)');
});

test("#15012 R36: an unlisted owner whose lease is still live does not strand its red draft", () => {
  const draft = (number, owner) => ({ ...pr(number, owner), draft: true, updated_at: "2026-12-17T09:00:00Z" });
  const prs = [draft(1, "cloud:session_unlistedEEEE until 2026-12-17T16:00Z"), draft(2, "cloud:session_unlistedFFFF until 2026-12-17T11:00Z"), draft(3, "cloud:session_unlistedGGGG")];
  const board = [1, 2, 3].map((number) => ({ number, ci: "failure" }));
  assert.deepEqual(strandedDrafts([], prs, { board, now: NOW }).map((r) => r.pr), [2, 3], "a lapsed or open lease strands; a live one holds the PR");
});
