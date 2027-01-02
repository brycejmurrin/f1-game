// status-board — the orchestrator's status-page builder (tools/ci/status-board.mjs). Pure parts only: role from
// launch tags, the launch verdict, train dedupe of changelog entries, and HTML escaping of hostile titles. No network:
// renderBoard takes a hand-built model.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { uncovered, main as boardMain } from "../../tools/ci/status-board.mjs";
const main = (args, opts) => boardMain(args, { admission: () => ({ ledger: { launches: new Map() } }), ...opts });
import { quietDraft, COMPARE_PAGES, GH_MAX_BUFFER, LAUNCH, batchPaths, liveFromAhead, ON_REQUEST, admitOf, boardSnapshot, changedRows, archiveLine, archiveRows, collect, costOf, dedupeTries, esc, freeStaleClaims, inputsLine, isRed, launchVerdict, mergeRate, orchHealth, ownerMatchesSession, parseChangelog, pruneTryCache, remapConfigWait, renderBoard, roleOf, rowsOf, safeUrl, spendByRole, spendRoleOf, spendRows, waitsOnBryce, whereOf } from "../../tools/ci/status-board.mjs";

test("roleOf maps launch tags and titles to roles", () => {
  const cases = [
    [{ tags: ["apex:task-pr-sentinel"] }, "Sentinel"],
    [{ tags: ["apex:task-pr-sentinel-2"] }, "Sentinel"],
    [{ tags: ["apex:task-pr-shepherd"], title: "PR shepherd fullaccess-h · 1" }, "Shepherd"],
    [{ tags: ["apex:task-pr-shepherd-2"] }, "Shepherd"],
    [{ tags: [], title: "PR shepherd fullaccess-h · 3" }, "Shepherd"],
    // back-compat for one rotation: the old tags and title; drop after 2026-12-26
    [{ tags: ["apex:task-pr-review-ship"], title: "TASK pr-review-ship" }, "Shepherd"],
    [{ tags: ["apex:task-pr-reviewer-2"] }, "Shepherd"],
    [{ tags: [], title: "TASK pr-reviewer for the orchestrator" }, "Shepherd"],
    [{ tags: ["apex:issue-10211"], title: "ISSUE 10211: fix the PR sentinel and add the PR reviewer" }, "Worker"],
    [{ tags: ["apex:task-ui-survey"] }, "Surveyor"],
    [{ tags: ["apex:task-hunt-physics"] }, "Hunter"],
    [{ tags: [], title: "planner: batch the hunts" }, "Planner"],
    [{ tags: ["apex:task-arch-cold-start"] }, "Architect"],
    [{ tags: ["apex:task-garden-render"] }, "Gardener"],
    [{ tags: ["apex:pr-7650"] }, "PR owner"],
    [{ tags: [], title: "CONTINUE PR 7651" }, "PR owner"],
    [{ tags: ["apex:issue-7600"] }, "Worker"],
    [{ tags: ["apex:deploy-red-123"] }, "Fixer"],
    [{ tags: ["apex:task-orch-status-board"] }, "Task"],
    [{}, "Task"],
  ];
  for (const [x, want] of cases) assert.equal(roleOf(x), want, JSON.stringify(x));
});

const batch = (n, claimed = false) => ({ n, title: `b${n}`, claimed, area: "area:ui" });
const many = (k, claimed = false) => Array.from({ length: k }, (_, i) => batch(i + 1, claimed));
const NOW = Date.parse("2026-12-03T20:00:00Z");
/** #15021 R26: the batch and merged lists read (empty); every other GET is offline. */
const listsOnly = (p) => p.startsWith("search/issues") ? { total_count: 0, items: [] } : { error: "offline" };
/** k member merges spread over the last 6 h (newest 1 min ago). */
const merges = (k) => Array.from({ length: k }, (_, i) => ({ n: 9000 + i, title: `fix ${i}`, at: new Date(NOW - 60e3 - i * (6 * 3600e3 - 120e3) / Math.max(1, k)).toISOString() }));

test("launchVerdict: a non-green tip stops or holds everything", () => {
  assert.deepEqual(launchVerdict({ tipState: "failure", batches: many(3) }), [["stop", "Deploy tip red: launch ONE fixer, nothing else"]]);
  assert.deepEqual(launchVerdict({ tipState: "running" }).map((v) => v[0]), ["wait"]);
  // #8022 m-a: an unread tip (the pages.yml GET failed) is not a red tip: wait, never "launch a fixer".
  assert.deepEqual(launchVerdict({ tipState: "unknown" }), [["wait", "Deploy tip state unread (the pages.yml GET failed): hold launches until it reads"]]);
});

test("launchVerdict: owner for ownerless reds, workers capped at 5 a cycle and 10 in flight, hunters on request only", () => {
  const live = [{ id: "session_live01", role: "Worker" }];
  const board = [
    { number: 1, ci: "failure", owner: "released claude:session_dead01" },
    { number: 2, ci: "failure", owner: "claude-cloud:cse_live01 until 2026-11-30T12:00Z" },
    { number: 3, draft: true, ci: "success" },
  ];
  const v = launchVerdict({ tipState: "success", board, batches: many(12), live, merged: merges(18), now: NOW });
  assert.deepEqual(v[0], ["go", "CONTINUE PR worker for #1 (red, no live owner)"]);
  assert.ok(!v.some(([, t]) => t.includes("#2")), "a red with a live owner gets no launch");
  assert.ok(v.some(([k, t]) => k === "go" && /^Launch 5 batch workers/.test(t)), "at most 5 a cycle");
  assert.ok(!v.some(([k, t]) => k === "go" && /hunter|planner|surveyor/i.test(t)), "D-#13312: a low queue proposes no hunter, planner or surveyor");
  assert.ok(v.some(([k, t]) => k === "wait" && t === ON_REQUEST));
  assert.ok(!v.some(([, t]) => /gardener/.test(t)), "no gardener while a PR is red");

  const nine = Array.from({ length: 9 }, (_, i) => ({ number: 10 + i, draft: true }));
  const v2 = launchVerdict({ tipState: "success", board: nine, batches: many(5), merged: merges(42), now: NOW });
  assert.ok(v2.some(([, t]) => /^Launch 1 batch worker \(admit 5 .*; 9 in flight/.test(t)), "fills only to 10 in flight");
  assert.ok(v2.some(([k, t]) => k === "go" && /gardener/.test(t)));
});

test("red PRs with foreign or unlisted owners wait for reconciliation before dispatch", () => {
  const board = [
    { number: 1, ci: "failure", owner: "cloud:session_unlisted01" },
    { number: 2, ci: "failure", owner: "codex:session_dead01" },
    { number: 3, ci: "failure", owner: "cloud:cse_dead01" },
  ];
  const live = [{ id: "session_dead01", status: "archived" }];
  const verdict = launchVerdict({ tipState: "success", board, live });
  assert.deepEqual(verdict.slice(0, 3), [
    ["wait", "PR #1 is red and its owner is unverified; reconcile the current head and lease before dispatch"],
    ["wait", "PR #2 is red and its owner is unverified; reconcile the current head and lease before dispatch"],
    ["go", "CONTINUE PR worker for #3 (red, no live owner)"],
  ]);
});

test("launchVerdict: hunters wait on a request at any queue level, 30+ is the intake pause, a full landing queue waits", () => {
  for (const n of [0, 5, 9, 22]) assert.ok(launchVerdict({ tipState: "success", batches: many(n) }).some(([k, t]) => k === "wait" && t === ON_REQUEST), `${n} open`);
  const v = launchVerdict({ tipState: "success", batches: many(31, true) });
  assert.ok(v.some(([k, t]) => k === "stop" && /Intake pause/.test(t)));
  assert.ok(v.some(([k, t]) => k === "wait" && /No unclaimed batches/.test(t)));
  const board = [...Array.from({ length: 7 }, (_, i) => ({ number: i + 1, land: true })), ...Array.from({ length: 8 }, (_, i) => ({ number: 20 + i, draft: true }))];
  assert.ok(launchVerdict({ tipState: "success", board, batches: many(5), merged: merges(30), now: NOW }).some(([k, t]) => k === "wait" && /^No new workers: admit 0 = round\(2 h × 5\/h\) − 7 landing − 8 active drafts; only red-fix/.test(t)));
});

test("mergeRate counts member merges in the last 6 h, not trains or older ones", () => {
  const m = [...merges(12), { n: 1, title: "merge train: #1 #2", at: new Date(NOW - 600e3).toISOString() }, { n: 2, title: "old", at: new Date(NOW - 7 * 3600e3).toISOString() }];
  assert.equal(mergeRate(m, NOW), 2);
  assert.equal(mergeRate([], NOW), 0);
});

test("admitOf: clamp(round(2 h × R) − landQ − activeDrafts, 0, 5); parked drafts hold no slot; an empty pipe admits 1", () => {
  const land = (k) => Array.from({ length: k }, (_, i) => ({ number: 100 + i, land: true }));
  const draft = (k, lease = "live") => Array.from({ length: k }, (_, i) => ({ number: 200 + i, draft: true, lease }));
  // The 2026-12-03 evening (review #8502 item 2): ~5.4 merges/h, 18 queued → no launch.
  assert.deepEqual(admitOf({ board: [...land(10), ...draft(8)], merged: merges(32), now: NOW }), { admit: 0, rate: 5.3, landQ: 10, activeDrafts: 8, skipped: [], waiting: [] });
  assert.equal(admitOf({ board: draft(3), merged: merges(18), now: NOW }).admit, 3, "round(6) − 3");
  assert.equal(admitOf({ board: draft(1), merged: merges(60), now: NOW }).admit, 5, "capped at 5");
  assert.equal(admitOf({ board: [...draft(3), ...draft(4, "parked")], merged: merges(18), now: NOW }).admit, 3, "parked drafts leave the count");
  assert.equal(admitOf({ board: [{ number: 1, ci: "failure" }], merged: [], now: NOW }).admit, 1, "nothing queued, no merges: 1 restarts the pipe");
  assert.equal(admitOf({ board: draft(1), merged: [], now: NOW }).admit, 0, "a queued draft with no merges admits none");
});

// #16210 (retro #16195 row 1): nine drafts nobody worked on held `admit 0` for 1 h 40 min on 2026-12-31.
const iso = (min) => new Date(NOW - min * 60e3).toISOString();
const quiet = (o = {}) => ({ number: 300, draft: true, lease: "lapsed", owner: "codex:t1", leaseUntil: iso(30), headAt: iso(61), comments: [], ...o });
const nineOf = (o) => Array.from({ length: 9 }, (_, i) => quiet({ number: 300 + i, ...o }));
const sixLanding = Array.from({ length: 6 }, (_, i) => ({ number: 100 + i, land: true }));
const nineAdmit = (o, sessions = []) => admitOf({ board: [...sixLanding, ...nineOf(o)], sessions, merged: merges(41), now: NOW });

test("admitOf: nine quiet drafts, 6 landing and 6.8 merges/h admit 5 and are named; live or unread owners admit 0 (#16210)", () => {
  const numbers = nineOf().map((r) => r.number);
  const cloud = { owner: "cloud:session_quiet01", lease: "live", leaseUntil: iso(-60) };
  const listed = (o) => [{ id: "session_quiet01", ...o }];
  assert.deepEqual(nineAdmit(), { admit: 5, rate: 6.8, landQ: 6, activeDrafts: 0, skipped: numbers, waiting: [] });
  for (const owner of ["-", "none", "released cloud:session_quiet01", "<host>:<session id>"]) assert.equal(nineAdmit({ owner, leaseUntil: null }).admit, 5, `no owner: ${owner}`);
  assert.equal(nineAdmit({ lease: "live", leaseUntil: iso(-60) }).admit, 5, "a foreign lease ahead, but quiet an hour (#11975)");
  assert.equal(nineAdmit(cloud, listed({ status: "archived" })).admit, 5, "a dead Claude owner");
  assert.equal(nineAdmit({ ...cloud, leaseUntil: iso(5) }, listed({ status_bucket: "completed" })).admit, 5, "an idle Claude owner whose lease lapsed");
  for (const [why, o, sessions] of [
    ["a live lease", cloud, listed({ status_bucket: "completed" })],
    ["a working session", { ...cloud, leaseUntil: iso(5) }, listed({ status_bucket: "working" })],
    ["a session not in the saved list", { ...cloud, leaseUntil: iso(5) }],
    ["another Claude host spelling, working", { owner: "claude-code-cloud:session_quiet01" }, listed({ status_bucket: "working" })],
    ["another Claude host spelling, not listed", { owner: "claude-code-cloud:session_quiet01" }],
    ["a session whose status was not saved", { ...cloud, leaseUntil: iso(5) }, listed({ status_bucket: "" })],
    ["an adoption the owner line does not show yet", { adoptedUnleased: "cloud:session_new01" }],
    ["an owner line that does not parse", { owner: "`cloud:session_quiet01`" }],
    ["an owner line in angle brackets", { owner: "<cloud:session_quiet01>" }],
    ["a recent owner comment", { comments: [{ body: "codex:t1 still on it", created_at: iso(10) }] }],
    ["a head under an hour old", { headAt: iso(59) }],
    ["an unread head", { headAt: null }],
    ["unread comments", { comments: undefined }],
    ["an unread owner", { owner: undefined }],
    ["an ownership read error", { ownershipReadError: "HTTP 502", lease: "unknown" }],
    ["a row read error", { readError: "HTTP 502" }],
  ]) assert.deepEqual(nineAdmit(o, sessions), { admit: 0, rate: 6.8, landQ: 6, activeDrafts: 9, skipped: [], waiting: [] }, why);
  assert.equal(quietDraft(quiet({ draft: false }), { now: NOW }), false, "drafts only");
  assert.deepEqual(admitOf({ board: [quiet({ lease: "parked" })], now: NOW }).skipped, [], "a parked draft was never counted");
});

test("launchVerdict: quiet drafts take no in-flight slot and are named (#16210)", () => {
  const v = launchVerdict({ tipState: "success", board: [...sixLanding, ...nineOf()], batches: many(12), merged: merges(41), now: NOW });
  assert.deepEqual(v[0], ["go", "Launch 5 batch workers (admit 5 = round(2 h × 6.8/h) − 6 landing − 0 active drafts, 9 quiet drafts skipped: #300 #301 #302 #303 #304 #305 #306 #307 #308; 0 in flight, 12 unclaimed batches)"]);
  // The saved sessions reach the draft test: a working owner whose lease lapsed keeps its slot.
  const board = [...sixLanding, ...nineOf({ owner: "cloud:session_quiet01" })], live = [{ id: "session_quiet01", role: "Worker" }];
  const text = (status_bucket) => launchVerdict({ tipState: "success", board, live: [{ ...live[0], status_bucket }], batches: many(12), merged: merges(41), now: NOW })[0][1];
  assert.match(text("working"), /^No new workers: admit 0 /);
  assert.match(text("completed"), /^Launch 5 batch workers /);
});

test("remapConfigWait: a routine config-ok waits on the orchestrator; a PROTECTED path still waits on Bryce (D-042, #16359)", () => {
  assert.deepEqual(remapConfigWait({ label: "config-ok", who: "Bryce", files: ["tools/ci/pick-tests.mjs"] }), { label: "config-ok", who: "orchestrator", files: ["tools/ci/pick-tests.mjs"] });
  assert.equal(remapConfigWait({ label: "config-ok", who: "Bryce", files: ["tools/check/ratchets.mjs"] }).who, "Bryce");
  assert.equal(waitsOnBryce({ labelWaits: [remapConfigWait({ label: "config-ok", who: "Bryce", files: ["tools/ci/pick-tests.mjs"] })] }), false);
  assert.equal(waitsOnBryce({ labelWaits: [remapConfigWait({ label: "config-ok", who: "Bryce", files: ["tools/ci/merge-gate.mjs"] })] }), true);
  assert.deepEqual(remapConfigWait({ label: "ratchet-raise", who: "orchestrator", files: ["tests/data/ratchets.json"] }), { label: "ratchet-raise", who: "orchestrator", files: ["tests/data/ratchets.json"] });
});

test("admitOf: a land PR waiting on Bryce's tap leaves admit unchanged and is named; any other wait keeps its slot (#16210)", () => {
  const land = (labelWaits) => ({ number: 400, land: true, labelWaits });
  const wait = (who) => [{ label: who === "Bryce" ? "config-ok" : "ratchet-raise", who, files: ["x"] }];
  const admit = (...more) => admitOf({ board: [...sixLanding, ...more], merged: merges(24), now: NOW });
  assert.equal(admit().admit, 2);
  assert.deepEqual(admit(land(wait("Bryce"))), { admit: 2, rate: 4, landQ: 6, activeDrafts: 0, skipped: [], waiting: [400] });
  for (const w of [wait("orchestrator"), [], undefined]) assert.equal(admit(land(w)).admit, 1, JSON.stringify(w));
  const text = launchVerdict({ tipState: "success", board: [...sixLanding, land(wait("Bryce"))], batches: many(12), merged: merges(24), now: NOW })[0][1];
  assert.deepEqual(text, "Launch 2 batch workers (admit 2 = round(2 h × 4/h) − 6 landing − 0 active drafts, 1 land PR waiting on Bryce not counted: #400; 0 in flight, 12 unclaimed batches)");
});

test("admitOf: a land PR and the merge train that carries it are 1 landing, not 2 (#16727 m1)", () => {
  const car = { number: 16712, land: true, branch: "claude/x" }, train = { number: 16715, land: true, branch: "train/20270102T1004-16712" };
  const at = (board) => admitOf({ board, merged: merges(12), now: NOW });
  assert.deepEqual([at([car, train]).landQ, at([car, train]).admit], [1, 3]);
  assert.deepEqual([at([train]).landQ, at([train]).admit], [0, 4], "a train whose cars are not on the board counts nothing");
  assert.deepEqual(at([{ ...train, labelWaits: [{ label: "config-ok", who: "Bryce", files: ["x"] }] }]).waiting, [], "nor is it named as a waiting land PR");
});

test("main reads a parked land PR's labels, files and events, and leaves out those Bryce must tap (#16210, #16245)", async () => {
  const dir = await tmp(), asked = [];
  const parked = { state: "waiting", rows: [], description: "= merge-gate waiting — a train is in flight; this PR boards the next train" };
  const row = (number, o) => ({ number, title: `l${number}`, land: true, sha: `${number}`.repeat(40), branch: `claude/${number}`, merge: parked, trainCar: null, ...o });
  fs.writeFileSync(path.join(dir, "state.json"), "{}");
  fs.writeFileSync(path.join(dir, "pr-board.json"), JSON.stringify({ rows: [row(1), row(2), row(3), row(4, { trainCar: 9 }), row(5, { merge: { state: "passed", rows: [], description: "" } }), row(6, { merge: { state: "refused", rows: ["config"], description: "" } }),
    row(7, { hold: true }), row(8, { branch: "train/x", merge: { state: "refused", rows: ["config"], description: "" } })] }));
  const at = new Date(NOW); fs.utimesSync(path.join(dir, "pr-board.json"), at, at);
  const gh = (p) => {
    const m = /\/(?:pulls|issues)\/(\d)\/(labels|files|events)\?/.exec(p);
    if (!m) return listsOnly(p);
    asked.push(m[1]);
    if (m[2] === "labels") return [{ name: "land" }];
    if (m[2] === "events") return [];
    return m[1] === "3" ? { error: "HTTP 502" } : [{ filename: m[1] === "2" ? "tools/ci/pick-tests.mjs" : "tools/check/ratchets.mjs", status: "modified" }];
  };
  const lines = [];
  assert.equal(main(["--dir", dir], { gh, now: NOW, log: (l) => lines.push(l), warn: () => {} }), 0);
  assert.deepEqual(lines.filter((l) => /^admit /.test(l)), ["admit 0 (0 merges/h over 6 h, 5 landing, 0 active drafts, 2 land PRs waiting on Bryce not counted: #1 #6)"]);
  assert.deepEqual([...new Set(asked)].sort(), ["1", "2", "3", "6", "8"], "a train's car, a passed gate and a held PR are not read");
});

test("main reads each draft's head and an old head's comments, and names the skipped drafts (#16210)", async () => {
  const dir = await tmp(), asked = [];
  const row = (number, o) => ({ number, title: `d${number}`, draft: true, lease: "lapsed", owner: "codex:t1", leaseUntil: iso(30), sha: `s${number}`, ...o });
  fs.writeFileSync(path.join(dir, "state.json"), "{}");
  fs.writeFileSync(path.join(dir, "pr-board.json"), JSON.stringify({ rows: [row(1), row(2), row(3), row(4, { lease: "parked" }), row(5), row(6)] }));
  const at = new Date(NOW); fs.utimesSync(path.join(dir, "pr-board.json"), at, at);
  const gh = (p) => {
    asked.push(p);
    const head = /\/git\/commits\/s(\d)$/.exec(p)?.[1];
    if (head) return head === "3" ? { error: "HTTP 502" } : { committer: { date: iso(head === "2" ? 5 : 90) } };
    if (/\/issues\/1\/comments\?/.test(p)) return [];
    if (/\/issues\/6\/comments\?/.test(p)) return Array.from({ length: 100 }, () => ({ body: "x", created_at: iso(900) }));
    return listsOnly(p); // #5's comments fail; #6's page is full, so a newer comment may be missing
  };
  const lines = [];
  assert.equal(main(["--dir", dir], { gh, now: NOW, log: (l) => lines.push(l), warn: () => {} }), 0);
  assert.deepEqual(lines.filter((l) => /^admit /.test(l)), ["admit 0 (0 merges/h over 6 h, 0 landing, 4 active drafts, 1 quiet draft skipped: #1)"]);
  assert.deepEqual([...new Set(asked.filter((p) => /\/git\/commits\/|\/comments\?/.test(p)).map((p) => p.split("/").slice(3).join("/")))],
    ["git/commits/s1", "git/commits/s2", "git/commits/s3", "git/commits/s5", "git/commits/s6", "issues/1/comments?per_page=100", "issues/5/comments?per_page=100", "issues/6/comments?per_page=100"]);
});

test("dedupeTries credits the member PR, not the merge train that re-carries its fragment", () => {
  const entries = [{ kind: "Fixed", text: "Pit lane speed limiter holds" }];
  const train = { n: 7695, title: "Merge train 20261130T1048: #7647 #7658", at: "2026-11-30T10:50:00Z", entries: [...entries, { kind: "New", text: "Night lights at Suzuka" }], live: true, where: "x" };
  const member = { n: 7647, title: "Pit limiter fix", at: "2026-11-30T09:00:00Z", entries, live: false, where: "y" };
  const cards = dedupeTries([train, member]);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map((c) => [c.kind, c.t.n]), [["New", 7695], ["Fixed", 7647]], "New sorts first; the member PR keeps its entry");
});

test("parseChangelog keeps only the four kinds", () => {
  assert.deepEqual(parseChangelog("New: a\n  Fixed:   b \nnoise\nChanged: c\n"), [{ kind: "New", text: "a" }, { kind: "Fixed", text: "b" }]);
});

test("whereOf names circuits and areas, two hints at most", () => {
  assert.equal(whereOf(["js/circuits/scenery/albert_park.js", "js/race/pit-lane.js"]), "Race at Albert Park · A full race weekend (pit stops, tyres, flags)");
  assert.equal(whereOf(["tools/ci/pr-board.mjs"]), "Anywhere in the game");
});

test("hostile titles and links are escaped in the rendered page", () => {
  const evil = `<img src=x onerror="alert(1)">'&`;
  assert.equal(esc(evil), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;");
  assert.equal(safeUrl("javascript:alert(1)"), "#");
  assert.equal(safeUrl("https://github.com/a?b=1&c=2"), "https://github.com/a?b=1&amp;c=2");
  const html = renderBoard({
    now: Date.parse("2026-11-30T11:00:00Z"),
    state: { orchestrator: evil, needs: [{ what: evil, link: "javascript:alert(1)", decision: evil }], notes: [evil] },
    board: [{ number: 5, title: evil, url: "javascript:x", ci: "failure", gate: evil, why: evil }],
    sessions: [{ id: "s", title: evil, tags: ["apex:issue-1"], status_bucket: "SESSION_STATUS_BUCKET_WORKING", doing: evil, created_at: "2026-11-30T10:00:00Z", updated_at: "2026-11-30T10:59:00Z" }],
    merged: [{ n: 9, title: evil, at: "2026-11-30T10:00:00Z" }],
    batches: [{ n: 8, title: evil, claimed: false, area: "area:ui" }],
    tries: [{ n: 9, title: evil, at: "2026-11-30T10:00:00Z", entries: [{ kind: "New", text: evil }], live: true, where: evil }],
    tipRun: { status: "completed", conclusion: "success", head_sha: "abc", html_url: "https://github.com/x", updated_at: "2026-11-30T10:30:00Z" },
  });
  const count = (needle) => html.split(needle).length - 1;
  assert.equal(count("<img"), 0, "no raw tag from a title survives");
  assert.equal(count("javascript:"), 0, "no javascript: href");
  assert.equal(count('data-l="PR"'), 1, "the open-PR row is labelled for the phone stack layout");
  assert.equal(count("Live now"), 1, "the one try card is live");
});

test("the orchestrator line prints lineage depth and context, flagged at depth 6 only (#8019 B1, B2; D-068 retired the context flag)", () => {
  assert.equal(orchHealth({ orchestrator: "session_o", lineage: "3/8", ctx: 250000 }), "<span>lineage 3/8 · context 250k</span>");
  assert.equal(orchHealth({ orchestrator: "session_o", lineage: "6/8" }, [{ id: "session_o", ctx: 557000 }]),
    '<span class="is-red">lineage 6/8 (fresh root due) · context 557k</span>');
  assert.equal(orchHealth({ orchestrator: "session_o", lineage: "3/8" }, [{ id: "session_o", ctx: 712000 }]),
    "<span>lineage 3/8 · context 712k</span>", "context alone never flags");
  assert.equal(orchHealth({}), "<span>lineage ? · context ?</span>");
  assert.equal(renderBoard({ state: { orchestrator: "session_o", lineage: "2/8", ctx: 120000 } }).split("<span>lineage 2/8 · context 120k</span>").length, 2, "the footer carries it once");
});

test("#8022 m-a: a conflicting PR counts red; an archived owner is not live, so its red PR gets a CONTINUE", () => {
  assert.equal(isRed({ ci: "success", mergeableState: "dirty" }), true);
  assert.equal(isRed({ ci: "success", mergeableState: "clean" }), false);
  const board = [{ number: 7, ci: "success", mergeableState: "dirty", owner: "cloud:session_gone01 until 2026-12-03T22:00Z" },
    { number: 8, ci: "failure", owner: "cloud:session_up0001 until 2026-12-03T22:00Z" }];
  const live = [{ id: "session_gone01", status: "archived", role: "Worker" }, { id: "session_up0001", status_bucket: "SESSION_STATUS_BUCKET_WORKING", role: "Worker" }];
  const v = launchVerdict({ tipState: "success", board, batches: many(2), live, merged: merges(6), now: NOW });
  assert.deepEqual(v.filter(([k, t]) => k === "go" && /^CONTINUE/.test(t)), [["go", "CONTINUE PR worker for #7 (red, no live owner)"]]);
});

test("#8022 m-b: a claimed batch whose claim reads stale (or label-only) is launchable; a live claim keeps it claimed", () => {
  const batches = [batch(1, true), batch(2, true), batch(3, true), batch(4)];
  const rows = [{ kind: "stale", number: 1, owner: "cloud:session_x", ageH: 5.2, members: [], live: 1 }, { kind: "label-only", number: 2 },
    { kind: "stale", number: 3, owner: "cloud:session_y", ageH: 6, members: [], live: 2 }]; // #3 also has a fresh live claim
  const freed = freeStaleClaims(batches, rows);
  assert.deepEqual(freed.map((b) => [b.n, b.claimed, b.staleClaim || ""]), [[1, false, "cloud:session_x 5.2 h"], [2, false, "label only"], [3, true, ""], [4, false, ""]],
    "one fresh claim keeps #3 claimed");
  const v = launchVerdict({ tipState: "success", batches: freed, merged: merges(18), now: NOW });
  assert.ok(v.some(([k, t]) => k === "go" && /3 unclaimed batches/.test(t)), JSON.stringify(v));
});

test("#8022 m-a/m-b: collect() records failed GETs, prints input ages and frees a stale-claimed batch with no open PR", async () => {
  const fs = await import("node:fs"); const path = await import("node:path");
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("status-board-");
  try {
    fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ orchestrator: "session_o" }));
    fs.utimesSync(path.join(dir, "state.json"), new Date(NOW - 180e3), new Date(NOW - 180e3));
    const claim = { body: "claims #50 — cloud:session_old", created_at: "2026-12-03T10:00:00Z", html_url: "https://github.com/x" };
    const gh = (p) => p.includes("label%3Abatch") ? { items: [{ number: 50, title: "batch: a", labels: [{ name: "batch" }, { name: "claimed" }] }, { number: 51, title: "batch: b", labels: [{ name: "batch" }, { name: "claimed" }] }, { number: 52, title: "batch: c", labels: [{ name: "batch" }, { name: "claimed" }] }] }
      : p.startsWith("repos/brycejmurrin/f1-game/pulls?state=open") ? [{ number: 90, body: "Refs #51" }]
      : p.includes("/issues/50/comments") ? [claim]
      : p.includes("/issues/51/comments") ? [{ ...claim, body: "claims #51 — cloud:session_old" }]
      : p.includes("/issues/52/comments") ? [{ ...claim, body: "claims #52 — cloud:session_old" }, { ...claim, body: "claims #52 — cloud:session_new", created_at: "2026-12-03T19:30:00Z" }]
      : p.includes("is%3Amerged") ? { items: [] }
      : { error: "HTTP 502" };
    const m = collect(dir, { gh, now: NOW });
    assert.deepEqual(m.batches.map((b) => [b.n, b.claimed]), [[50, false], [51, true], [52, true]], "#50: stale claim, no PR; #51: an open PR names it; #52: a fresh second claim");
    const full = (p) => p.startsWith("repos/brycejmurrin/f1-game/pulls?state=open") ? Array.from({ length: 100 }, (_, i) => ({ number: 1000 + i, body: "" })) : gh(p);
    assert.deepEqual(collect(dir, { gh: full, now: NOW }).batches.map((b) => b.claimed), [true, true, true], "a full open-PR page frees nothing");
    assert.equal(m.tipRun, null);
    const line = inputsLine(m.inputs, NOW);
    assert.match(line, /^Inputs: state\.json 3 min ago · sessions\.json missing · pr-board\.json missing · GitHub read now \(\d+ GETs failed: repos\/brycejmurrin\/f1-game\/actions\/workflows\/pages\.yml\/runs: HTTP 502/);
    assert.ok(renderBoard(m).includes(line), "the footer prints the inputs line");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#9072: collect() unwraps a list_sessions {data} sessions.json and asks compare for one commit", async () => {
  const fs = await import("node:fs"); const path = await import("node:path");
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("status-board-");
  try {
    fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ orchestrator: "session_o" }));
    fs.writeFileSync(path.join(dir, "sessions.json"), JSON.stringify({ data: [{ id: "session_o", title: "orchestrator", status_bucket: "working" }, { id: "session_w", title: "ISSUE 1", tags: ["apex:issue-1"] }], has_more: false }));
    fs.writeFileSync(path.join(dir, "costs.json"), JSON.stringify({ data: [{ id: "session_old", cost: 1 }] }));
    const asked = [];
    const gh = (p) => { asked.push(p);
      return p.includes("is%3Amerged") ? { items: [{ number: 7, title: "m", pull_request: { merged_at: "2026-12-04T08:00:00Z" } }] }
        : p.includes("status=success") ? { workflow_runs: [{ head_sha: "dep" }] }
        : p.endsWith("/pulls/7") ? { merge_commit_sha: "m7" }
        : p.includes("/pulls/7/files") ? [{ filename: "js/core/log.js", status: "modified" }]
        : p.includes("/compare/") ? { status: "ahead" }
        : { error: "HTTP 404" }; };
    const m = collect(dir, { gh, now: NOW });
    assert.deepEqual(m.sessions.map((x) => x.id), ["session_o", "session_w"]);
    assert.deepEqual(m.costs.map((x) => x.id), ["session_old"]);
    assert.doesNotThrow(() => renderBoard(m), "the page renders from the wrapper (was: sessions.map is not a function)");
    // #13684: one ahead-set compare; a pull with no base ref cannot be decided by it, so its own one-commit compare.
    assert.deepEqual(asked.filter((p) => p.includes("/compare/")), ["repos/brycejmurrin/f1-game/compare/dep...claude/f1-game-project-26h3ng?per_page=100&page=1", "repos/brycejmurrin/f1-game/compare/m7...dep?per_page=1"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#9072: rowsOf accepts a bare array and both wrappers; ghGet's buffer clears a 100-merge compare", () => {
  const rows = [{ id: "a" }];
  assert.deepEqual(rowsOf(rows), rows);
  assert.deepEqual(rowsOf({ data: rows }), rows);
  assert.deepEqual(rowsOf({ sessions: rows }), rows);
  assert.deepEqual(rowsOf({}), []);
  assert.deepEqual(rowsOf(null), []);
  assert.ok(GH_MAX_BUFFER >= 32 * 1024 * 1024, "well above spawnSync's 1 MiB default");
});

// Spend by role (#1780 c7405520684 rank 9).
test("costOf reads row cost and the get_session usage shapes; missing is null, never 0", () => {
  assert.equal(costOf({ cost: 1.5 }), 1.5);
  assert.equal(costOf({ external_metadata: { usage: { cost_usd: 2.25 } } }), 2.25);
  assert.equal(costOf({ usage: { cost_usd: "3" } }), 3);
  assert.equal(costOf({}), null);
  assert.equal(costOf({ cost: null }), null);
});

test("spendByRole: orchestrator chain, sentinel and workers; costs.json wins by id; unpriced counted", () => {
  const NOW = Date.parse("2026-12-04T09:00:00Z");
  const state = { orchestrator: "session_orch2", orchestrators: ["session_orch1"] };
  const sessions = [
    { id: "session_orch2", title: "orchestrator 6/8", updated_at: "2026-12-04T08:50:00Z", external_metadata: { usage: { cost_usd: 40 } } },
    { id: "session_sent", title: "TASK pr-sentinel", tags: ["apex:task-pr-sentinel"], updated_at: "2026-12-04T08:00:00Z", cost: 9.35 },
    { id: "session_w1", title: "ISSUE 1", tags: ["apex:issue-1"], updated_at: "2026-12-04T08:00:00Z", cost: 2 },
    { id: "session_w2", title: "CONTINUE PR 2", tags: ["apex:pr-2"], updated_at: "2026-12-04T08:00:00Z" },
  ];
  const costs = [
    { id: "session_orch1", cost: 28.47, updated_at: "2026-12-02T07:00:00Z" },
    { id: "session_w1", cost: 3, updated_at: "2026-12-04T08:30:00Z" },
  ];
  assert.equal(spendRoleOf({ id: "x", title: "Fresh orchestrator root" }, {}), "Orchestrator");
  const rows = spendByRole({ sessions, costs, state, now: NOW });
  assert.deepEqual(rows.map((r) => [r.role, r.total, r.day, r.priced, r.unpriced]), [
    ["Orchestrator", 68.47, 40, 2, 0], ["Sentinel", 9.35, 9.35, 1, 0], ["Workers", 3, 3, 1, 1]]);
  const html = spendRows(rows);
  assert.match(html, /<b>All<\/b><\/td><td>\$52\.35<\/td><td>\$80\.82<\/td><td>4<\/td><td><span class="is-red">1<\/span>/);
});

test("renderBoard prints the spend section with the quota state", () => {
  const html = renderBoard({ state: { quota: "allowed_warning" }, sessions: [{ id: "session_w1", title: "ISSUE 1", tags: ["apex:issue-1"], cost: 1 }], now: Date.parse("2026-12-04T09:00:00Z") });
  assert.match(html, /Spend by role · quota <span class="is-red">allowed_warning<\/span>/);
  assert.match(html, /<td data-l="Role">Workers<\/td>/, "the phone table labels the cell");
});

// #9173 F15: the status board prints an `archive:` row — finished workers the orchestrator archives each cycle.
test("archiveRows: a merged PR's owner and an owner gone to land are listed; working, orchestrator, sentinel, reviewer are not", () => {
  const W = (id, title, bucket = "SESSION_STATUS_BUCKET_IDLE", extra = {}) => ({ id, title, status_bucket: bucket, ...extra });
  const sessions = [
    W("session_mergedTitle", "CONTINUE PR #9001"),
    W("session_mergedOwner", "ISSUE 812"),
    W("session_atLand", "ISSUE 813"),
    W("session_working", "PR #9001", "SESSION_STATUS_BUCKET_WORKING"),
    W("session_orch2", "orchestrator"),
    W("session_sent", "TASK pr-sentinel", "SESSION_STATUS_BUCKET_IDLE", { tags: ["apex:task-pr-sentinel"] }),
    W("session_judge", "PR shepherd fullaccess-h · 1 (shipped PR #9001)", "SESSION_STATUS_BUCKET_IDLE", { tags: ["apex:task-pr-shepherd"] }),
    W("session_gone", "PR #9001", "SESSION_STATUS_BUCKET_IDLE", { session_status: "SESSION_STATUS_ARCHIVED" }),
    W("session_busy", "ISSUE 814"),
  ];
  const merged = [{ n: 9001, title: "x" }, { n: 9002, title: "y", owner: "cloud:session_mergedOwner" }];
  const board = [{ number: 9003, owner: "landing cloud:session_atLand", land: true }, { number: 9004, owner: "cloud:session_busy" }];
  const rows = archiveRows({ sessions, board, merged, state: { orchestrator: "session_orch2" } });
  assert.deepEqual(rows.map((r) => [r.id, r.why]), [["session_mergedTitle", "#9001 merged"], ["session_mergedOwner", "#9002 merged"], ["session_atLand", "#9003 at land"]]);
  assert.equal(archiveLine(rows), "archive: 3 — session_mergedTitle (#9001 merged); session_mergedOwner (#9002 merged); session_atLand (#9003 at land) → archive_session each (log each act)");
  assert.equal(archiveLine([]), "archive: none");
});

test("#13117 m1: archiveRows matches merged owner cloud:cse_* to session_* via sessionKey", () => {
  const sessions = [{ id: "session_abc12345", title: "ISSUE 812", status_bucket: "SESSION_STATUS_BUCKET_IDLE" }];
  const merged = [{ n: 9002, title: "y", owner: "cloud:cse_abc12345" }];
  const rows = archiveRows({ sessions, board: [], merged, state: {} });
  assert.deepEqual(rows.map((r) => [r.id, r.why]), [["session_abc12345", "#9002 merged"]]);
  assert.equal(ownerMatchesSession("cloud:cse_abc12345", "session_abc12345"), true);
  assert.equal(ownerMatchesSession("cloud:cse_abc12345", "session_other12"), false);
});

test("#13117 m2: collect() prunes try-cache entries outside the merged read window", async () => {
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("sb-prune-cache-");
  try {
    fs.writeFileSync(path.join(dir, "try-cache.json"), JSON.stringify({ 7: { mergeSha: "m7", files: [], entries: [], live: false, owner: "" }, 999: { mergeSha: "old", files: [], entries: [], live: false, owner: "" } }));
    const gh = (p) => p.includes("is%3Amerged") ? { items: [{ number: 7, title: "m", pull_request: { merged_at: "2026-12-04T08:00:00Z" } }] }
      : p.endsWith("/pulls/7") ? { merge_commit_sha: "m7", body: "" }
      : p.includes("/pulls/7/files") ? []
      : { error: "HTTP 404" };
    collect(dir, { gh, now: NOW });
    const cached = JSON.parse(fs.readFileSync(path.join(dir, "try-cache.json"), "utf8"));
    assert.ok("7" in cached);
    assert.ok(!("999" in cached), "PR 999 is outside the 24 h merged window");
    const empty = {};
    pruneTryCache(empty, [1, 2]);
    assert.deepEqual(empty, {});
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Surface audit S17: no scratch/orch/state.json degrades (blank Needs/lineage/quota) instead of exiting 2; the admit
// floor of 1 on an empty pipe is kept (R = 0 with nothing landing would otherwise never restart) and documented.
test("collect: a --dir without state.json still builds the board; admit floors at 1 only on an empty pipe", async () => {
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("sb-nostate-");
  const model = collect(dir, { gh: () => ({ error: "offline" }), now: NOW });
  assert.deepEqual(model.state, {});
  assert.equal(typeof renderBoard(model), "string");
  assert.equal(admitOf({ board: [], merged: [], now: NOW }).admit, 1);
  assert.equal(admitOf({ board: [{ land: true }], merged: [], now: NOW }).admit, 0);
});

// Skill audit 2026-12-14 (dispatcher): a fresh session's bare run had no pr-board.json, so admit read an empty pipe,
// and its GETs outlasted a 100 s timeout before any input warning printed. The two missing-file warnings come first.
test("main: a --dir without pr-board.json warns before the first GET; with it, no pr-board warning", async () => {
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("sb-noboard-");
  const out = path.join(dir, "board.html");
  const run = () => {
    const events = [];
    const gh = (p) => { events.push(`GET ${p.split("/")[0]}`); return listsOnly(p); };
    assert.equal(main(["--dir", dir, "--out", out], { gh, now: NOW, log: () => {}, warn: (l) => events.push(l) }), 0);
    return events;
  };
  const noState = `status-board: warning: no ${path.join(dir, "state.json")} (the orchestrator's state file; node tools/ci/orch-restore.mjs writes it): Needs, lineage and quota are blank`;
  const noBoard = `status-board: warning: no ${path.join(dir, "pr-board.json")} (node tools/ci/orch-restore.mjs, or node tools/ci/pr-board.mjs --json > it, writes it): no open PRs, and admit reads ?`;
  assert.deepEqual(run().slice(0, 3), [noState, noBoard, "GET repos"]);
  // The real shapes orch-restore.mjs writes: state.json an object, pr-board.json `pr-board.mjs --json` ({rows}).
  fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ orchestrator: "session_o" }));
  fs.writeFileSync(path.join(dir, "pr-board.json"), JSON.stringify({ rows: [{ number: 1, title: "pr 1", draft: true, ci: "running" }] }));
  assert.deepEqual(run().filter((l) => l.startsWith("status-board: warning: no ")), []);
});

test("missing or unreadable pr-board.json prints `admit ?` and proposes no worker; a real empty board still admits 1 (#14153)", async () => {
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("sb-unread-"), file = path.join(dir, "pr-board.json"), out = path.join(dir, "board.html");
  const run = (argv = []) => { const l = []; assert.equal(main(["--dir", dir, "--out", out, ...argv], { gh: listsOnly, now: NOW, log: (x) => l.push(x), warn: () => {} }), 0); return l.filter((x) => /^admit /.test(x)); };
  const unread = [`admit ? (${file} is missing or unreadable: landing and active drafts unknown)`];
  assert.deepEqual(run(), unread);
  for (const text of ["", "{\"rows\": [", "null", "{}", JSON.stringify({ ok: false, error: "HTTP 502", rows: [] })]) {
    fs.writeFileSync(file, text);
    assert.deepEqual(run(), unread, text);
  }
  assert.deepEqual(run(["--since", path.join(dir, "snap.json")]), unread);
  assert.equal(typeof renderBoard(collect(dir, { gh: () => ({ error: "offline" }), now: NOW })), "string");
  fs.writeFileSync(file, JSON.stringify({ rows: [] }));
  assert.deepEqual(run(), ["admit 1 (0 merges/h over 6 h, 0 landing, 0 active drafts)"]);
  const v = launchVerdict({ tipState: "success", boardRead: false, batches: many(3), merged: merges(18), now: NOW });
  assert.deepEqual([v.some(([k, t]) => k === "go" && /batch worker/.test(t)), v.some(([k, t]) => k === "wait" && /admit \?/.test(t))], [false, true]);
});

test("--since <file> prints only rows whose state changed, plus admit; the plain call is unchanged (#9551 m3)", async () => {
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("sb-since-");
  const offline = listsOnly;
  const board = (rows) => fs.writeFileSync(path.join(dir, "pr-board.json"), JSON.stringify({ rows }));
  const pr = (number, extra = {}) => ({ number, title: `pr ${number}`, draft: true, ci: "running", ...extra });
  fs.writeFileSync(path.join(dir, "state.json"), "{}");
  fs.writeFileSync(path.join(dir, "sessions.json"), JSON.stringify([{ id: "session_a", title: "worker a", status_bucket: "working" }]));
  const out = path.join(dir, "board.html"), snap = path.join(dir, "rows.json");
  const run = (argv) => { const lines = []; assert.equal(main(argv, { gh: offline, now: NOW, log: (l) => lines.push(l) }), 0); return lines; };
  // The admit and archive lines main prints, derived from the same offline model it builds.
  const expected = () => {
    const m = collect(dir, { gh: offline, now: NOW }), a = admitOf(m);
    return { admit: `admit ${a.admit} (${a.rate} merges/h over 6 h, ${a.landQ} landing, ${a.activeDrafts} active drafts)`,
      archive: archiveLine(archiveRows(m)), card: statusCard(m).text };
  };

  // Plain call: the same three lines as before the flag existed, and no snapshot written.
  board([pr(1), pr(2)]);
  const plain = run(["--dir", dir, "--out", out]);
  const e1 = expected();
  assert.deepEqual(plain, [...e1.card, `${out}: 2 PRs, 0 batches, 0 merged 24h, tip unknown`, e1.admit, e1.archive]);
  assert.equal(fs.existsSync(snap), false);

  // First --since: no file, every row is new; the file is written (both flag spellings parse).
  const first = run([`--dir=${dir}`, "--out", out, "--since", snap]);
  assert.deepEqual(first, [...e1.card, `${out}: 4 changed rows since ${snap}, tip unknown`, `+ card ${e1.card.join(" | ")}`,
    "+ #1 draft ci=running · pr 1", "+ #2 draft ci=running · pr 2", "+ session session_a working · worker a", e1.admit]);

  // Second snapshot: #1 went green and ready, #2 closed, #3 opened; the session did not move.
  board([pr(1, { draft: false, ci: "success" }), pr(3)]);
  const second = run(["--dir", dir, "--out", out, `--since=${snap}`]);
  const e2 = expected();
  assert.deepEqual(second, [...e2.card, `${out}: 3 changed rows since ${snap}, tip unknown`,
    "~ #1 draft ci=running · pr 1 -> ready ci=success · pr 1",
    "+ #3 draft ci=running · pr 3",
    "- #2 draft ci=running · pr 2",
    e2.admit,
  ]);
  // Nothing moved: only the header and admit.
  const third = run(["--dir", dir, "--out", out, "--since", snap]);
  assert.deepEqual([...third.slice(0, 3), ...third.slice(4)], [...e2.card, `${out}: 0 changed rows since ${snap}, tip unknown`, e2.admit]);
  assert.match(third[3], /^unchanged since .+ Pacific$/);
  assert.deepEqual(changedRows(boardSnapshot({ board: [pr(9)] }), boardSnapshot({ board: [pr(9)] })), []);
  // A typo is a usage error, not a silent full board.
  assert.throws(() => main(["--sinse", snap], { gh: offline, now: NOW, log: () => {} }), (e) => e.exitCode === 2);
});

test("Launch rules text derives from the verdict's LAUNCH numbers, with no rule the verdict lacks (#10651 item 2)", () => {
  const html = renderBoard({});
  const nothing = html.match(/<tr><td>Nothing new<\/td><td class="t">(.*?)<\/td>/)[1];
  // launchVerdict has no 7-PR rule, so the row names none.
  assert.deepEqual([parseInt(nothing, 10), / admit is 0: /.test(nothing), nothing.includes("7+ PRs")], [LAUNCH.intakePause, true, false]);
  const worker = html.match(/<tr><td>Worker<\/td><td class="t">.*?fewer than (\d+) in flight.*?<\/td><td>(\d+) a cycle<\/td>/).slice(1).map(Number);
  assert.deepEqual(worker, [LAUNCH.inFlightMax, LAUNCH.admitMax]);
  // The verdict stops at exactly the row's intake number, and admit clamps at the row's cap.
  const stop = (n) => launchVerdict({ tipState: "success", batches: Array.from({ length: n }, (_, i) => ({ number: i })) }).some(([k, t]) => k === "stop" && /Intake pause/.test(t));
  assert.deepEqual([stop(LAUNCH.intakePause - 1), stop(LAUNCH.intakePause)], [false, true]);
  const merged = Array.from({ length: 600 }, (_, i) => ({ title: `pr ${i}`, at: new Date(Date.UTC(2026, 11, 10, 12) - i * 30e3).toISOString() }));
  assert.equal(admitOf({ merged, now: Date.UTC(2026, 11, 10, 12) }).admit, LAUNCH.admitMax);
});

test("#11419 m1: a failed pulls/N read is not cached; the next collect refetches it", async () => {
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("status-board-");
  try {
    let down = true; const asked = [];
    const gh = (p) => { asked.push(p);
      return p.includes("is%3Amerged") ? { items: [{ number: 5, title: "m", pull_request: { merged_at: "2026-12-04T08:00:00Z" } }], total_count: 1 }
        : p.endsWith("/pulls/5") ? (down ? { error: "HTTP 502" } : { merge_commit_sha: "m5", body: "" })
        : p.includes("/pulls/5/files") ? [{ filename: "js/core/log.js", status: "modified" }]
        : { error: "HTTP 404" }; };
    const first = collect(dir, { gh, now: NOW });
    assert.equal(first.quietMerges, 1, "this run still shows the row");
    assert.ok(!("5" in JSON.parse(fs.readFileSync(path.join(dir, "try-cache.json"), "utf8"))), "no key 5 after an erroring pulls/5");
    down = false; asked.length = 0;
    collect(dir, { gh, now: NOW });
    assert.ok(asked.some((p) => p.endsWith("/pulls/5")), "the next collect refetches pulls/5");
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "try-cache.json"), "utf8"))["5"].mergeSha, "m5", "a clean read is cached");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#11419 m2: 100 items with total_count 130 reads page 2; a page that fails shows an error", async () => {
  const { mkTmpDir } = await import("../helpers/tmp-dir.mjs");
  const dir = mkTmpDir("status-board-");
  try {
    const item = (n) => ({ number: n, title: `pr ${n}`, labels: [], pull_request: { merged_at: "2026-12-04T08:00:00Z" } });
    const mergedPage = (p) => /&page=1$/.test(p) ? { total_count: 130, items: Array.from({ length: 100 }, (_, i) => item(1 + i)) }
      : /&page=2$/.test(p) ? { total_count: 130, items: Array.from({ length: 30 }, (_, i) => item(101 + i)) } : { error: "HTTP 422" };
    const quiet = (p) => /\/pulls\/\d+$/.test(p) ? { merge_commit_sha: "x" } : /\/files/.test(p) ? [] : { error: "HTTP 404" };
    const gh = (p) => p.includes("is%3Amerged") ? mergedPage(p) : p.includes("label%3Abatch") ? { items: [], total_count: 0 } : quiet(p);
    const m = collect(dir, { gh, now: NOW });
    assert.equal(m.merged.length, 130, "page 2 was read");
    const broken = (p) => p.includes("is%3Amerged") && /&page=2$/.test(p) ? { error: "HTTP 502" } : gh(p);
    const b = collect(dir, { gh: broken, now: NOW });
    assert.equal(b.merged.length, 100);
    assert.match(inputsLine(b.inputs, NOW), /search\/issues: HTTP 502/, "the short read is named, not silent");
    const files = (p) => /\/pulls\/1\/files/.test(p) ? (/&page=1$/.test(p) ? Array.from({ length: 100 }, (_, i) => ({ filename: `a${i}.js`, status: "modified" })) : [{ filename: ["docs", "changelog.d", "x.md"].join("/"), status: "added" }])
      : /\/contents\//.test(p) ? { content: "" } : gh(p);
    fs.rmSync(path.join(dir, "try-cache.json"), { force: true });
    collect(dir, { gh: files, now: NOW });
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "try-cache.json"), "utf8"))["1"].files.length, 101, "pulls/N/files pages past 100");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #13684: collect()'s GETs in rounds — one ahead-set compare, pooled try-cache misses, one round for the heads.
const DEP = "claude/f1-game-project-26h3ng";
const FRAG = ["docs", "changelog.d", "a.md"].join("/"), RACE = ["js", "race", "x.js"].join("/"), TOOL = ["tools", "x.mjs"].join("/"); // fake paths, built so docs-integrity reads no reference
const R = "repos/brycejmurrin/f1-game";
const fleet = ({ ahead = ["m1", "x"], total, train = 3 } = {}) => {
  const asked = [];
  const pr = (n, base) => ({ merge_commit_sha: `m${n}`, base: { ref: base }, body: "" });
  const gh = (p) => { asked.push(p);
    return p.includes("is%3Amerged") ? { total_count: 3, items: [1, 2, train].map((n) => ({ number: n, title: `pr ${n}`, pull_request: { merged_at: "2026-12-04T08:00:00Z" } })) }
      : p.includes("label%3Abatch") ? { total_count: 1, items: [{ number: 50, title: "batch: a", labels: [{ name: "claimed" }] }] }
      : p.startsWith(`${R}/actions/workflows/pages.yml/runs?`) && p.includes("per_page=20") ? { workflow_runs: [{ head_sha: "tip", status: "in_progress" }, { head_sha: "dep", status: "completed", conclusion: "success" }] }
      : p === `${R}/pulls?state=open&per_page=100` ? [{ number: 90, body: "" }]
      : p.includes("/issues/50/comments") ? [{ body: "claims #50 — cloud:session_old", created_at: "2026-12-03T10:00:00Z" }]
      : /\/pulls\/(1|2)$/.test(p) ? pr(Number(p.slice(-1)), DEP)
      : p.endsWith(`/pulls/${train}`) ? pr(train, "train/t1")
      : /\/pulls\/1\/files/.test(p) ? [{ filename: FRAG, status: "added" }, { filename: RACE, status: "modified" }]
      : /\/pulls\/\d+\/files/.test(p) ? [{ filename: TOOL, status: "modified" }]
      : p.startsWith(`${R}/contents/${FRAG}?ref=m1`) ? { content: Buffer.from("New: pit lane\n").toString("base64") }
      : p.startsWith(`${R}/compare/dep...${DEP}?per_page=100&page=`) ? (() => { const page = Number(p.split("page=").pop()); const all = ahead; return { total_commits: total ?? all.length, commits: all.slice((page - 1) * 100, page * 100).map((sha) => ({ sha })) }; })()
      : p.includes("/compare/") ? { status: "ahead" }
      : { error: "HTTP 404" }; };
  return { gh, asked };
};
const tmp = async () => (await import("../helpers/tmp-dir.mjs")).mkTmpDir("sb-13684-");

test("#13684 P1: one compare decides deploy-branch merges; a train member keeps its own one-commit compare", async () => {
  const dir = await tmp();
  try {
    const { gh, asked } = fleet();
    const m = collect(dir, { gh, now: NOW });
    const cmp = asked.filter((p) => p.includes("/compare/"));
    assert.deepEqual(cmp, [`${R}/compare/dep...${DEP}?per_page=100&page=1`, `${R}/compare/m3...dep?per_page=1`]);
    const cache = JSON.parse(fs.readFileSync(path.join(dir, "try-cache.json"), "utf8"));
    assert.deepEqual([1, 2, 3].map((n) => [n, cache[n].base, cache[n].live]), [[1, DEP, false], [2, DEP, true], [3, "train/t1", true]], "#1's merge sha is ahead of the deployed sha");
    assert.equal(m.deployedSha, "dep"); assert.equal(m.tipRun.head_sha, "tip", "one runs read: the newest is the tip, the newest success is deployed");
    assert.deepEqual(m.tries.map((t) => [t.n, t.live, t.entries[0].text]), [[1, false, "pit lane"]]);
    asked.length = 0;
    collect(dir, { gh, now: NOW });
    assert.deepEqual(asked.filter((p) => p.includes("/compare/")), [`${R}/compare/dep...${DEP}?per_page=100&page=1`], "warm: live rows read nothing; one compare for #1");
    assert.ok(!asked.some((p) => /\/pulls\/\d/.test(p)), "warm: no pull or files reads");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("#13684 P1: the ahead set pages past 100; past COMPARE_PAGES it falls back to per-PR compares", async () => {
  const many = (k) => [...Array.from({ length: k - 1 }, (_, i) => `c${i}`), "m1"];
  let dir = await tmp();
  try {
    const { gh, asked } = fleet({ ahead: many(150) });
    collect(dir, { gh, now: NOW });
    assert.ok(asked.includes(`${R}/compare/dep...${DEP}?per_page=100&page=2`), "page 2 read");
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "try-cache.json"), "utf8"))[1].live, false, "m1 on page 2 is not live");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  dir = await tmp();
  try {
    const { gh, asked } = fleet({ ahead: ["x"], total: COMPARE_PAGES * 100 + 1 });
    collect(dir, { gh, now: NOW });
    assert.ok(asked.includes(`${R}/compare/m1...dep?per_page=1`) && asked.includes(`${R}/compare/m2...dep?per_page=1`), "an incomplete ahead set decides nothing");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(liveFromAhead({ mergeSha: "dep", base: "x" }, null, "dep"), true, "the deployed merge itself is live");
  assert.equal(liveFromAhead({ mergeSha: "a" }, new Set(), "dep"), null, "an old cache row with no base");
  assert.equal(liveFromAhead({ mergeSha: null }, new Set(), "dep"), false);
});

test("#13684 P2/P3: an injected batch reads in rounds, gh only for misses, and the model matches gh alone", async () => {
  const seq = await tmp(), bat = await tmp();
  try {
    const plain = fleet();
    const a = collect(seq, { gh: plain.gh, now: NOW });
    const via = fleet(); const rounds = [];
    const batch = (ps) => { rounds.push(ps); return new Map(ps.filter((p) => !p.includes("/contents/")).map((p) => [p, via.gh(p)]).filter(([, j]) => !j?.error)); };
    const viaGh = fleet();
    const b = collect(bat, { gh: viaGh.gh, batch, now: NOW });
    const pick = (m) => ({ live: m.tries.map((t) => [t.n, t.live, t.entries]), batches: m.batches, quiet: m.quietMerges, dep: m.deployedSha, tip: m.tipRun });
    assert.deepEqual(pick(b), pick(a), "the same model either way");
    assert.equal(rounds.length, 4, "heads, then comments + compare + misses, then fragments, then one per-PR compare round");
    assert.ok(rounds[0].some((p) => p.includes("per_page=20")) && rounds[0].some((p) => p.includes("is%3Amerged")) && rounds[0].some((p) => p.includes("label%3Abatch")) && rounds[0].includes(`${R}/pulls?state=open&per_page=100`));
    assert.ok(rounds[1].includes(`${R}/issues/50/comments?per_page=100`) && rounds[1].includes(`${R}/pulls/3`) && rounds[1].includes(`${R}/pulls/3/files?per_page=100&page=1`) && rounds[1].some((p) => p.includes(`/compare/dep...`)));
    assert.deepEqual(rounds[2], [`${R}/contents/${FRAG}?ref=m1`]);
    assert.deepEqual(viaGh.asked, [`${R}/contents/${FRAG}?ref=m1`], "gh alone reads only what a round missed");
    assert.deepEqual(rounds[3], [`${R}/compare/m3...dep?per_page=1`]);
  } finally { for (const d of [seq, bat]) fs.rmSync(d, { recursive: true, force: true }); }
});

test("#13684: batchPaths maps API paths to urls and keeps only the answered ones; null when the batch cannot run", () => {
  const seen = [];
  const get = (urls, opts) => { seen.push([urls, opts.pool]); return new Map([[urls[0], { json: { a: 1 } }]]); };
  const out = batchPaths(["repos/x/y/pulls/1", "search/issues?q=a"], { get, pool: 4 });
  assert.deepEqual(seen, [[["https://api.github.com/repos/x/y/pulls/1", "https://api.github.com/search/issues?q=a"], 4]]);
  assert.deepEqual([...out], [["repos/x/y/pulls/1", { a: 1 }]]);
  assert.equal(batchPaths(["a"], { get: () => null }), null);
});

// #13328: the status card (TRAIN · BLOCKER · NEXT, asks, stale inputs).
import { statusCard, CARD_STALE_MIN } from "../../tools/ci/status-board.mjs";
test("statusCard: the train row, the blocker order and the stale inputs", () => {
  const now = Date.parse("2026-12-17T20:00:00Z");
  const green = { status: "completed", conclusion: "success" };
  const quiet = statusCard({ board: [], tipRun: green, now });
  assert.deepEqual(quiet.text, ["TRAIN no open train, 0 land PR(s) queued", "BLOCKER none", "NEXT nothing for you · asks 0"]);
  const red = statusCard({ board: [{ number: 9, branch: "train/x", ci: "failure", land: true }, { number: 4, land: true, ci: "success" }], tipRun: { status: "completed", conclusion: "failure" }, now,
    state: { needs: [{ what: "a" }] }, inputs: [{ name: "state.json", at: now - (CARD_STALE_MIN + 1) * 60000 }, { name: "sessions.json" }, { name: "pr-board.json", at: now }, { name: "GitHub", at: now - 9e9 }] });
  assert.equal(red.train, "train #9 ci=failure RED, 1 land PR(s) queued");
  assert.match(red.blocker, /^deploy tip failure/);
  assert.equal(red.next, "1 ask(s) wait for you: /needs");
  assert.deepEqual(red.stale, ["state.json", "sessions.json"]);
  const trainRed = statusCard({ board: [{ number: 9, branch: "train/x", ci: "failure" }], tipRun: green, now });
  assert.match(trainRed.blocker, /^train #9 red/);
});
test("renderBoard puts the card at the top and boardSnapshot carries it", () => {
  const html = renderBoard({ state: {}, board: [], tipRun: { status: "completed", conclusion: "success" } });
  assert.ok(html.indexOf('id="card"') > 0 && html.indexOf('id="card"') < html.indexOf("<h1>"));
  assert.match(html, /TRAIN no open train/);
  const snap = boardSnapshot({ board: [], card: { text: ["TRAIN a", "BLOCKER b", "NEXT c"] } });
  assert.equal(snap.card, "TRAIN a | BLOCKER b | NEXT c");
});

// #15021 R26: `pages().rows` of a failed read is [], so a 502 on the batch or merged search printed `0 batches`, an
// `admit` number and exit 0, the only notice on stderr.
test("a failed batch or merged list prints ? and exits 4", async () => {
  const dir = await tmp(), out = path.join(dir, "board.html");
  fs.writeFileSync(path.join(dir, "state.json"), "{}");
  fs.writeFileSync(path.join(dir, "pr-board.json"), JSON.stringify({ rows: [] }));
  const run = (gh, argv = []) => { const l = []; const code = main(["--dir", dir, "--out", out, ...argv], { gh, now: NOW, log: (x) => l.push(x), warn: () => {} }); return { code, l }; };
  const failing = (word) => (p) => p.startsWith("search/issues") && decodeURIComponent(p).includes(word) ? { error: "HTTP 502" } : listsOnly(p);
  const ok = run(listsOnly);
  const head = (r) => r.l.find((x) => x.slice(0, out.length) === out), admit = (r) => r.l.filter((x) => x.slice(0, 6) === "admit ");
  assert.deepEqual([ok.code, head(ok), admit(ok)], [0, `${out}: 0 PRs, 0 batches, 0 merged 24h, tip unknown`, ["admit 1 (0 merges/h over 6 h, 0 landing, 0 active drafts)"]]);
  const noBatch = run(failing("label:batch"));
  assert.equal(noBatch.code, 4);
  assert.equal(head(noBatch), `${out}: 0 PRs, ? batches, 0 merged 24h, tip unknown`);
  assert.equal(noBatch.l[0], "= status-board: open batch list unread (GET failed or cut): counts print ?, exit 4; re-run");
  const noMerged = run(failing("is:merged"));
  assert.equal(noMerged.code, 4);
  assert.equal(head(noMerged), `${out}: 0 PRs, 0 batches, ? merged 24h, tip unknown`);
  assert.deepEqual(admit(noMerged), ["admit ? (the merged list read failed: merge rate unknown; re-run)"]);
  assert.equal(run(failing("is:merged"), ["--since", path.join(dir, "snap.json")]).code, 4);
  // The page and the verdict say the same: no count, no worker, no gardener from an unread batch list.
  const m = collect(dir, { gh: failing("label:batch"), now: NOW });
  assert.deepEqual([m.batchesRead, m.mergedRead], [false, true]);
  const v = launchVerdict({ tipState: "success", batchesRead: false, merged: merges(18), now: NOW });
  assert.deepEqual(v, [["wait", "No new workers: the open batch list read failed (re-run)"], ["wait", "Open batch count unread: no intake either"]]);
  assert.equal(admitOf({ board: [], mergedRead: false, now: NOW }).admit, null);
  assert.equal(renderBoard(m).split("list read failed").length - 1, 1);
});

// #15021 R27: admit was printed unqualified from a pr-board.json of any age.
test("a pr-board.json older than CARD_STALE_MIN prints admit ?", async () => {
  const dir = await tmp(), out = path.join(dir, "board.html"), file = path.join(dir, "pr-board.json");
  fs.writeFileSync(path.join(dir, "state.json"), "{}");
  fs.writeFileSync(file, JSON.stringify({ rows: [] }));
  const at = (min) => { const t = new Date(NOW - min * 60000); fs.utimesSync(file, t, t); };
  const run = (argv = []) => { const l = []; assert.equal(main(["--dir", dir, "--out", out, ...argv], { gh: listsOnly, now: NOW, log: (x) => l.push(x), warn: () => {} }), 0); return l.filter((x) => /^admit /.test(x)); };
  at(CARD_STALE_MIN - 1);
  const logs = [];
  const options = { gh: listsOnly, now: NOW, log: x => logs.push(x), warn: () => {} };
  const args = ["--dir", dir, "--out", out, "--codex-snapshot"];
  const tip = "a".repeat(40);
  main(args, { ...options, admission: () => ({ tip, ledger: { launches: new Map([["a", { state: "creating" }]]) } }) });
  assert.equal(logs[0], "ledger " + tip);
  assert.deepEqual(logs.filter(x => /^admit /.test(x)), ["admit 0 (0 merges/h over 6 h, 0 landing, 0 active drafts, 1 Codex reserved)"]);
  logs.length = 0;
  main(args, { ...options, admission: () => { throw new Error("missing"); } });
  // Before the ledger exists (or when it cannot be read) only Codex stops: no `ledger` line, and the number stays.
  assert.deepEqual(logs.filter(x => /^(admit|ledger|codex) /.test(x)), ["admit 1 (0 merges/h over 6 h, 0 landing, 0 active drafts)",
    "codex admit ? (admission ledger missing or unread): no Codex launch; Claude and Cursor use the admit line"]);
  assert.deepEqual(run(), ["admit 1 (0 merges/h over 6 h, 0 landing, 0 active drafts)"]);
  at(CARD_STALE_MIN + 1);
  const stale = [`admit ? (${file} is over ${CARD_STALE_MIN} min old: node tools/ci/orch-restore.mjs rewrites it)`];
  assert.deepEqual(run(), stale);
  assert.deepEqual(run(["--since", path.join(dir, "snap.json")]), stale);
  const v = launchVerdict({ tipState: "success", boardStale: true, batches: many(3), merged: merges(18), now: NOW });
  assert.deepEqual(v[0], ["wait", `No new workers: admit ?, pr-board.json is over ${CARD_STALE_MIN} min old (node tools/ci/orch-restore.mjs rewrites it)`]);
  assert.deepEqual(v.filter(([k]) => k === "go"), [["go", "One gardener survey if none ran tonight"]]);
});

test("only a matching open Codex PR replaces its reservation in the budget", () => {
  const l = { state: "delivered", issue: 7, task: "abc" };
  const ledger = { launches: new Map([["a", l]]) };
  const pr = { branch: "codex/7-work", draft: true, closes: [7], owner: "codex:abc" };
  const slots = board => admitOf({ board, merged: merges(9), now: NOW, reservations: uncovered(ledger, board) }).admit;
  assert.equal(slots([]), 2);
  assert.equal(slots([pr]), 2);
  for (const bad of [{ closes: [8] }, { owner: "codex:abcd" }, { readError: true }, { branch: "claude/x" }])
    assert.equal(slots([{ ...pr, ...bad }]), 1);
  l.state = "frozen";
  assert.equal(slots([pr]), 1);
  l.state = "retired";
  assert.equal(slots([]), 3);
  assert.equal(admitOf({ reservations: null }).admit, admitOf({}).admit);
  assert.equal(admitOf({ reservations: null, boardRead: false }).admit, null);
});
