// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// ready-sweep — the stale-`ready` sweep (tools/ci/ready-sweep.mjs) over fixture issues and a fixture tree: which cites
// count, the four verdicts, the launchable count behind the cap row, the finding-verifier rows, and that the CLI only
// ever GETs. No network, no disk: `tree` and `api` are stand-ins. Every check is an exact equality.
import test from "node:test";
import assert from "node:assert/strict";
import { citesOf, citeState, sweepIssue, launchableReady, readyCapRow, verifierRows, sweep, render, readSweepState, main, staleClaims, renderClaims, rowSev, launchSevRank, launchTouchesGame, landedQuery, deadCombo } from "../../tools/ci/ready-sweep.mjs";

const FILES = { "src/app.js": 100, "src/race/pit.js": 20, "kit/ci/old.mjs": 50, "main.html": 10 };
const tree = {
  exists: (rel) => rel in FILES || Object.keys(FILES).some((f) => f.startsWith(`${rel}/`)),
  lines: (rel) => FILES[rel] ?? -1,
};
const issue = (number, labels, body = "", on = {}) => ({ number, title: `Task ${number}`, body, labels, ...on });

test("a cite is a repo path with an optional line; a URL, a foreign first segment and a repeat are not", () => {
  const body = "At `src/app.js:42` and src/app.js:42 again, src/race/pit.js:5-9, (main.html:3), kit/ci/new-tool.mjs,\n"
    + "see https://github.com/o/r/blob/x/src/app.js:1 and and/or.js:3 <!-- src/app.js:7 -->";
  assert.deepEqual(citesOf(body, tree), [{ file: "src/app.js", line: 42 }, { file: "src/race/pit.js", line: 5 }, { file: "main.html", line: 3 }, { file: "kit/ci/new-tool.mjs", line: null }]);
  assert.deepEqual([{ file: "src/gone.js", line: 1 }, { file: "src/gone.js", line: null }, { file: "src/app.js", line: 100 }, { file: "src/app.js", line: 101 }, { file: "src/app.js", line: null }].map((c) => citeState(c, tree)),
    ["gone", "absent", "ok", "past-end", "ok"]);
});

test("verdicts: stale = every line-cite misses, drifted = some, ok = none, none = no line-cite; a bare absent path is never judged", () => {
  const v = (body) => { const r = sweepIssue(issue(1, ["ready"], body), tree); return [r.verdict, r.bad, r.judged]; };
  assert.deepEqual(v("src/gone.js:4 and src/app.js:900"), ["stale", 2, 2]);
  assert.deepEqual(v("src/gone.js:4 and src/app.js:9"), ["drifted", 1, 2]);
  assert.deepEqual(v("src/app.js:9, add kit/ci/new-tool.mjs"), ["ok", 0, 1]);
  assert.deepEqual(v("add kit/ci/new-tool.mjs; the menu is cramped"), ["none", 0, 0]);
});

test("launchable = dispatch rule 1 without its caps: one per batch, no member, nothing claimed/blocked/undecided/epic or with an open closing PR", () => {
  const members = "## Members\n- #11 — a\n- #12 — b\n";
  const issues = [issue(10, ["ready", "batch"], members), issue(11, ["ready", "batched"]), issue(12, ["ready"]), issue(13, ["ready"]), issue(14, ["ready", "claimed"]),
    issue(15, ["ready", "blocked"]), issue(16, ["ready", "needs-decision"]), issue(17, ["ready", "epic"]), issue(18, ["ready"]), issue(19, ["bug"]),
    issue(20, ["ready", "batch"], "## Members\n- #21 — c\n"), issue(21, ["ready", "batched"])];
  const prs = [{ number: 40, body: "Closes #18", labels: [] }, { number: 41, body: "Closes #21", labels: [] }];
  assert.deepEqual(launchableReady(issues, prs).map((i) => i.number), [10, 13]);
  assert.equal(readyCapRow({ ready: 12, launchable: 2, landed: 1 }), "ready over cap: 2 launchable of 12 ready vs 1 PRs landed in 7 d");
  assert.equal(readyCapRow({ ready: 12, launchable: 2, landed: 2, days: 14 }), "ready within cap: 2 launchable of 12 ready vs 2 PRs landed in 14 d");
});

test("#8022 m-a: tracking and needs-device issues never launch; each launchable unit prints LAUNCHABLE #n and lands in --json", () => {
  const issues = [issue(30, ["ready"]), issue(31, ["ready", "tracking"]), issue(32, ["ready", "needs-device"]), issue(33, ["ready", "bug"])];
  assert.deepEqual(launchableReady(issues, []).map((i) => i.number), [30, 33]);
  const r = sweep({ issues, prs: [], landed: 5 }, tree);
  assert.deepEqual(r.launchable, [{ number: 30, title: "Task 30" }, { number: 33, title: "Task 33" }]);
  assert.equal(r.counts.launchable, 2);
  assert.deepEqual(render(r).filter((l) => l.startsWith("LAUNCHABLE")), ["LAUNCHABLE #30 — Task 30", "LAUNCHABLE #33 — Task 33"]);
});

test("the sweep, its printed lines and the finding-verifier rows", () => {
  const issues = [issue(1, ["ready"], "src/gone.js:4"), issue(2, ["ready"], "src/app.js:900 then src/app.js:9"), issue(3, ["ready"], "src/app.js:9"), issue(4, ["ready"], "words"), issue(5, ["bug"], "src/gone.js:1")];
  const r = sweep({ issues, prs: [], landed: 3 }, tree);
  assert.deepEqual(r.counts, { ready: 4, stale: 1, drifted: 1, ok: 1, none: 1, launchable: 4, waiting: 0, landed: 3 });
  assert.deepEqual(render(r), [
    "STALE #1 1/1 line-cites: src/gone.js:4 gone  — Task 1",
    "DRIFTED #2 1/2 line-cites: src/app.js:900 past-end  — Task 2",
    "LAUNCHABLE #1 — Task 1", "LAUNCHABLE #2 — Task 2", "LAUNCHABLE #3 — Task 3", "LAUNCHABLE #4 — Task 4",
    "ready over cap: 4 launchable of 4 ready vs 3 PRs landed in 7 d",
    "= ready-sweep: 4 ready, 1 stale, 1 drifted, 1 ok, 1 with no line-cite",
  ]);
  assert.deepEqual(verifierRows(r.rows[1]), [
    "src/app.js:900 — issue #2 cites this line (past-end): Task 2",
    "src/app.js:9 — issue #2 cites this line (still inside the file): Task 2",
  ]);
});

test("the CLI reads with GETs only, pages issues, and reports an unreadable GitHub as exit 3", () => {
  const calls = [];
  const api = (p, opts) => {
    calls.push([p.replace(/^https:\/\/api\.github\.com\//, ""), opts?.method || "GET"]);
    if (p.startsWith("issues?")) return { json: [{ number: 1, title: "Task 1", body: "src/gone.js:4", labels: [{ name: "ready" }] }, { number: 9, title: "a PR", pull_request: {}, labels: [{ name: "ready" }] }] };
    if (p.startsWith("pulls?")) return { json: [] };
    if (p.includes("search/issues")) return { json: { total_count: 7 } };
    if (p === "issues/1") return { json: { number: 1, title: "Task 1", body: "src/gone.js:4", labels: [] } };
    return { error: "HTTP 404" };
  };
  const NOW = Date.parse("2026-11-10T12:00:00Z");
  assert.deepEqual(readSweepState({ api, now: NOW }).landed, 7);
  const out = [];
  assert.equal(main([], { api, log: (s) => out.push(s), now: () => NOW, tree, queue: () => ({ linux: { queued: 3 } }) }), 0);
  assert.deepEqual(out, ["queue ok: 3 queued Linux jobs ≤ 100", "STALE #1 1/1 line-cites: src/gone.js:4 gone  — Task 1", "LAUNCHABLE #1 — Task 1", "ready within cap: 1 launchable of 1 ready vs 7 PRs landed in 7 d", "= ready-sweep: 1 ready, 1 stale, 0 drifted, 0 ok, 0 with no line-cite"]);
  assert.deepEqual(calls.at(-1), ["search/issues?q=repo%3Abrycejmurrin%2Ff1-game%20is%3Apr%20is%3Amerged%20base%3Aclaude%2Ff1-game-project-26h3ng%20-head%3Atrain%2F%20merged%3A%3E%3D2026-11-03T12%3A00%3A00Z&per_page=1", "GET"]);
  assert.deepEqual([...new Set(calls.map((c) => c[1]))], ["GET"]);
  const one = [];
  assert.equal(main(["--issue", "1"], { api, log: (s) => one.push(s), tree }), 0);
  assert.deepEqual(one, ["src/gone.js:4 — issue #1 cites this line (gone): Task 1", "= ready-sweep: #1 stale, 1/1 line-cites do not land"]);
  const bad = [];
  assert.equal(main(["--issue", "2"], { api, log: (s) => bad.push(s), tree }), 3);
  assert.deepEqual(bad, ["ready-sweep: issues/2: HTTP 404"]);
  assert.equal(main(["--days", "0"], { api, log: () => {}, tree }), 1);
  assert.equal(main([], { api: () => ({ error: "HTTP 502" }), log: (s) => bad.push(s), now: () => NOW, tree, queue: () => ({ linux: { queued: 0 } }) }), 3);
  assert.equal(bad.at(-1), "ready-sweep: issues?state=open&per_page=100&page=1: HTTP 502");
});

// #7916 m8 (#7517 phase 8, D6 A): above 100 queued Linux jobs the sweep prints `hold` and lists nothing.
test("queue hold: above 100 queued Linux jobs the sweep prints hold first and still lists; an unreadable queue never holds", async () => {
  const { queueHold, QUEUE_HOLD_LINUX } = await import("../../tools/ci/ready-sweep.mjs");
  assert.equal(QUEUE_HOLD_LINUX, 100);
  assert.equal(queueHold({ linux: { queued: 100 } }).hold, false, "100 is not above 100");
  assert.equal(queueHold({ linux: { queued: 101 } }).hold, true);
  assert.equal(queueHold({ linux: { queued: 140 }, truncated: true }).line, "= ready-sweep: hold — ≥140 queued Linux jobs > 100; launch nothing until the queue drains (the list below is for reading)", "a lower bound over the line holds");
  for (const snap of [null, { error: "HTTP 403" }, { linux: {} }, { linux: { queued: -1 } }]) assert.equal(queueHold(snap).hold, false, JSON.stringify(snap));
  assert.equal(queueHold({ error: "HTTP 403" }).line, "queue unread (HTTP 403): no hold");
  // A hold prints first and the sweep still prints in full: no issue reads as "absent from the launchable list".
  const api = (p) => p.startsWith("issues?") ? { json: [{ number: 1, title: "Task 1", body: "", labels: [{ name: "ready" }] }] }
    : p.startsWith("pulls?") ? { json: [] } : p.includes("search/issues") ? { json: { total_count: 0 } } : { error: "HTTP 500" };
  const queue = () => ({ linux: { queued: 101, running: 40 } });
  const out = [];
  assert.equal(main([], { api, log: (s) => out.push(s), tree, queue }), 0);
  assert.deepEqual(out, ["= ready-sweep: hold — 101 queued Linux jobs > 100; launch nothing until the queue drains (the list below is for reading)",
    "LAUNCHABLE #1 — Task 1", "ready over cap: 1 launchable of 1 ready vs 0 PRs landed in 7 d", "= ready-sweep: 1 ready, 0 stale, 0 drifted, 0 ok, 1 with no line-cite"]);
  const json = [];
  assert.equal(main(["--json"], { api, log: (s) => json.push(s), tree, queue }), 0);
  assert.deepEqual([JSON.parse(json[0]).hold, JSON.parse(json[0]).counts.launchable, JSON.parse(json[0]).launchable], [true, 1, [{ number: 1, title: "Task 1" }]]);
  // The default queue reader goes through the same api: a failed queue read is a note and the sweep carries on.
  const err = [];
  assert.equal(main([], { api: () => ({ error: "HTTP 500" }), log: (s) => err.push(s), tree, queue: () => { throw new Error("boom"); } }), 3);
  assert.deepEqual(err, ["ready-sweep: issues?state=open&per_page=100&page=1: HTTP 500"]);
});

test("--claims: a live claim past --hours that no open PR names is STALE-CLAIM; a named issue, a fresh claim and a release are not (#8502 row 9)", () => {
  const c = (body, at) => ({ body, created_at: at, html_url: "u" });
  const now = Date.parse("2026-12-04T06:00:00Z");
  const issues = [
    { number: 1, title: "old", comments: [c("claims #1 — cloud:A", "2026-12-04T01:00:00Z")] },
    { number: 2, title: "has PR", comments: [c("claims #2 — cloud:B", "2026-12-04T01:00:00Z")] },
    { number: 3, title: "fresh", comments: [c("claims #3 — cloud:C", "2026-12-04T05:00:00Z")] },
    { number: 4, title: "released", comments: [c("claims #4 — cloud:D", "2026-12-04T01:00:00Z"), c("releases #4", "2026-12-04T02:00:00Z")] },
    { number: 5, title: "member", comments: [c("claims #5 — cloud:E\nScope: m2 only", "2026-12-04T00:00:00Z")] },
    { number: 12, title: "colon", comments: [c("claims #12 — cloud:F", "2026-12-04T01:00:00Z")] },
  ];
  const r = staleClaims({ issues, prs: [{ body: "Refs #2" }, { body: "Closes: #12" }], now, hours: 2 });
  assert.deepEqual(r.rows.map((x) => [x.kind, x.number]), [["stale", 1], ["label-only", 4], ["stale", 5]]);
  assert.deepEqual(renderClaims(r), [
    "STALE-CLAIM #1 cloud:A 5 h, no open PR names it — old",
    "LABEL-ONLY #4 carries `claimed` with no live claim comment — released",
    "STALE-CLAIM #5 m2 cloud:E 6 h, no open PR names it — member",
    "= ready-sweep --claims: 6 claimed, 2 stale (> 2 h, no PR), 1 label-only",
  ]);
  const seen = [], out = [];
  const api = (p, o) => {
    seen.push(o?.method || "GET");
    if (p.startsWith("issues?state=open&labels=claimed")) return { json: [issue(1, ["claimed"])] };
    if (p.startsWith("issues/1/comments")) return { json: [c("claims #1 — cloud:A", "2026-12-04T01:00:00Z")] };
    if (p.startsWith("pulls?state=open")) return { json: [] };
    return { error: `unexpected ${p}` };
  };
  assert.equal(main(["--claims", "--now", "2026-12-04T06:00:00Z"], { api, log: (l) => out.push(l) }), 0);
  assert.deepEqual([...new Set(seen)], ["GET"]);
  assert.deepEqual(out, ["STALE-CLAIM #1 cloud:A 5 h, no open PR names it — Task 1", "= ready-sweep --claims: 1 claimed, 1 stale (> 2 h, no PR), 0 label-only"]);
  assert.equal(main(["--claims"], { api: () => ({ error: "HTTP 502" }), log: () => {} }), 3);
  assert.equal(main(["--claims", "--hours", "0"], { api, log: () => {} }), 1);
});

// #14153: a launch claim still on its UUID may have a worker running: reported, never stale.
test("--claims: a codex:pending-<uuid> claim is UNRESOLVED-LAUNCH past --hours, alone and beside a stale claim", async () => {
  const { freeStaleClaims } = await import("../../tools/ci/status-board.mjs");
  const now = Date.parse("2026-12-04T06:00:00Z"), min = (m) => new Date(now - m * 6e4).toISOString();
  const P = "codex:pending-0b9f5a3e-6c1d-4f7a-9e55-0123456789ab";
  const c = (number, owner, m) => ({ body: `claims #${number} — ${owner}`, created_at: min(m), html_url: "u" });
  const issues = [
    { number: 1, title: "at 120", comments: [c(1, P, 120)] },
    { number: 2, title: "at 125", comments: [c(2, P, 125)] },
    { number: 3, title: "beside", comments: [c(3, "cloud:A", 300), c(3, P, 125)] },
    { number: 4, title: "ordinary", comments: [c(4, "cloud:B", 125)] },
    { number: 5, title: "no uuid", comments: [c(5, "codex:pending", 125)] },
  ];
  const r = staleClaims({ issues, prs: [], now });
  assert.deepEqual(r.rows.map((x) => [x.kind, x.number, x.owner]), [["unresolved-launch", 2, P], ["stale", 3, "cloud:A"], ["unresolved-launch", 3, P], ["stale", 4, "cloud:B"], ["stale", 5, "codex:pending"]]);
  const out = renderClaims(r);
  assert.equal(out[0], `UNRESOLVED-LAUNCH #2 ${P} 2.1 h, no receipt: never stale, find its Codex task before any release — at 125`);
  assert.equal(out.at(-1), "= ready-sweep --claims: 5 claimed, 3 stale (> 2 h, no PR), 0 label-only, 2 unresolved launch");
  const freed = freeStaleClaims([1, 2, 3, 4, 5].map((n) => ({ n, title: "b", claimed: true })), r.rows);
  assert.deepEqual(freed.map((b) => [b.n, b.claimed]), [[1, true], [2, true], [3, true], [4, false], [5, false]], "a batch with an unresolved launch stays claimed");
});

// #10649 1: open-pr writes `Refs #n` for a batch member; that PR takes the member (and its batch) like `Closes`.
test("launchableReady: a Refs-linked PR takes its issue and the batch that lists it", async () => {
  const { linkedIssues, closingIssues } = await import("../../tools/ci/lib/gh-rows.mjs");
  assert.deepEqual(linkedIssues("Refs #5\nCloses #6\nref #7\nsee #8"), [5, 6, 7]);
  assert.deepEqual(closingIssues("Refs #5\nCloses #6"), [6], "closing keywords alone still close");
  const ready = (number, extra = {}) => ({ number, title: `T${number}`, body: "", labels: [{ name: "ready" }], ...extra });
  const issues = [ready(5), ready(10, { labels: [{ name: "ready" }, { name: "batch" }], body: "## Members\n- #11 a\n- #12 b" }), ready(20)];
  assert.deepEqual(launchableReady(issues, [{ body: "## Goal\nRefs #5" }, { body: "Refs #12" }]).map((i) => i.number), [20]);
  assert.deepEqual(launchableReady(issues, [{ body: "mentions #5 only" }]).map((i) => i.number), [5, 10, 20]);
});

// #10649 2: an unknown or misspelt flag is a usage error, not a silent full sweep.
test("the CLI refuses unknown flags before reading GitHub", async () => {
  const { unknownFlag } = await import("../../tools/ci/ready-sweep.mjs");
  assert.equal(unknownFlag(["--json", "--days", "3", "--sessions", "a.json", "--now", "2026-01-01T00:00:00Z"]), null);
  assert.equal(unknownFlag(["--claims", "--hours", "4"]), null);
  assert.equal(unknownFlag(["--jsn"]), "--jsn");
  assert.equal(unknownFlag(["--issue", "4", "stray"]), "stray");
  const calls = [], out = [];
  assert.equal(main(["--clams"], { api: (p) => (calls.push(p), { json: [] }), log: (s) => out.push(s), tree, queue: () => ({}) }), 1);
  assert.equal(calls.length, 0, "no GitHub read");
  assert.equal(out[0], "ready-sweep: unknown argument --clams");
});

test("#13316 A3: launchableReady sorts priority, then highest member sev, then game before tooling, then oldest", () => {
  const mk = (number, labels, body, created_at, extra = {}) => ({ number, title: `B${number}`, body, labels, created_at, ...extra });
  const issues = [
    mk(1, ["ready", "batch"], "## Members\n- #101\nFiles (OWNED): `tools/ci/brief.mjs`", "2026-01-04T00:00:00Z"),
    mk(2, ["ready", "batch"], "## Members\n- #102", "2026-01-02T00:00:00Z"),
    mk(3, ["ready", "batch", "priority"], "## Members\n- #103\nFiles (OWNED): `tools/ci/ready-sweep.mjs`", "2026-01-05T00:00:00Z"),
    mk(4, ["ready", "batch"], "## Members\n- #104", "2026-01-01T00:00:00Z"),
    mk(101, ["ready", "batched"], "sev:high\nFiles (OWNED): `tools/ci/brief.mjs`"),
    mk(102, ["ready", "batched"], "sev:low\nFiles (OWNED): `js/game.js`"),
    mk(103, ["ready", "batched"], "sev:low\nFiles (OWNED): `tools/ci/ready-sweep.mjs`"),
    mk(104, ["ready", "batched"], "sev:high\nFiles (OWNED): `js/race/last-out.js`"),
  ];
  const byNum = new Map(issues.map((i) => [i.number, i]));
  assert.equal(rowSev("a finding sev:med on one line"), "med");
  assert.equal(launchSevRank(issues[0], byNum), 3);
  assert.equal(launchSevRank(issues[1], byNum), 1);
  assert.equal(launchTouchesGame(issues[1], byNum), true);
  assert.equal(launchTouchesGame(issues[0], byNum), false);
  assert.deepEqual(launchableReady(issues, []).map((i) => i.number), [3, 4, 1, 2]);
});

test("#10803: lane:cursor/codex/grok/antigravity on an issue reserves it for that host: never LAUNCHABLE for Claude, printed RESERVED", () => {
  const issues = [issue(50, ["ready"]), issue(51, ["ready", "lane:cursor"]), issue(52, ["ready", "lane:codex"]), issue(53, ["ready", "lane:grok"]), issue(54, ["ready", "lane:claude"]), issue(55, ["ready", "lane:antigravity"])];
  assert.deepEqual(launchableReady(issues, []).map((i) => i.number), [50, 54]);
  const r = sweep({ issues, prs: [], landed: 5 }, tree);
  assert.deepEqual(r.launchable.map((u) => u.number), [50, 54]);
  const out = render(r);
  assert.deepEqual(out.filter((l) => /^(?:RESERVED|LAUNCHABLE) /.test(l)), ["LAUNCHABLE #50 — Task 50", "LAUNCHABLE #54 — Task 54",
    "RESERVED #51 lane:cursor (that host launches it, not Claude) — Task 51", "RESERVED #52 lane:codex (that host launches it, not Claude) — Task 52",
    "RESERVED #53 lane:grok (that host launches it, not Claude) — Task 53", "RESERVED #55 lane:antigravity (that host launches it, not Claude) — Task 55"]);
});

test("#16371: a RESERVED row obeys the launch rule: each excluded case is dropped, Claude's rows do not move", () => {
  const codex = (n, labels = [], body = "") => ({ ...issue(n, ["ready", "lane:codex", ...labels]), body });
  const prs = [{ number: 900, body: "Closes #61" }, { number: 901, body: "Refs #1" }];
  const run = (more) => sweep({ issues: [issue(50, ["ready"]), codex(60), ...more], prs, landed: 5 }, tree);
  const base = run([]);
  assert.deepEqual(base.reserved.map((u) => u.number), [60]);
  for (const [why, more] of [
    ...["claimed", "blocked", "needs-decision", "epic", "batched", "tracking", "needs-device"].map((l) => [l, [codex(70, [l])]]),
    ["a second lane", [codex(70, ["lane:cursor"])]],
    ["an open PR", [codex(61)]],
    ["an open dependsOn PR", [codex(70, [], "dependsOn: #901")]],
    ["a member of a batch", [codex(70), { ...issue(71, ["batch"]), body: "## Members\n- #70 — x\n" }]],
  ]) {
    const r = run(more);
    assert.deepEqual(r.reserved.map((u) => u.number), [60], why);
    assert.deepEqual([r.launchable, r.waiting, r.counts.launchable], [base.launchable, [], 1], `${why}: Claude's rows`);
  }
  assert.deepEqual(run([codex(70, [], "dependsOn: #902")]).reserved.map((u) => u.number), [60, 70], "a merged dependency holds nothing");
});

test("#16557: an open issue in dependsOn holds a unit like an open PR: WAITING for Claude, left out of RESERVED", () => {
  const issues = [issue(60, ["ready"], "dependsOn: #62"), issue(61, ["ready", "lane:codex"], "dependsOn: #62"), issue(62, ["bug"]),
    issue(63, ["ready"], "dependsOn: #99"), issue(64, ["ready", "lane:codex"], "dependsOn: #99")];
  const r = sweep({ issues, prs: [], landed: 5 }, tree);
  assert.deepEqual(r.waiting, [{ number: 60, title: "Task 60", waitOn: [62] }]);
  assert.deepEqual([r.launchable, r.reserved].map((l) => l.map((u) => u.number)), [[63], [64]], "a closed dependency holds nothing");
  assert.deepEqual([r.counts.launchable, r.counts.waiting], [1, 1]);
});

// #13116 m1: the landed window is a full UTC timestamp on the deploy base, and a train PR is not counted.
test("the landed query carries the time, the deploy base and leaves train/* PRs out", () => {
  const NOW = Date.parse("2026-12-17T23:07:41.512Z");
  const q = landedQuery({ now: NOW, repo: "o/r" });
  assert.equal(q, "repo:o/r is:pr is:merged base:claude/f1-game-project-26h3ng -head:train/ merged:>=2026-12-10T23:07:41Z");
  assert.equal(landedQuery({ now: NOW, days: 1, repo: "o/r" }).split(" ").at(-1), "merged:>=2026-12-16T23:07:41Z");
  // A stub search that honours the query's qualifiers: one car PR and one train PR merged inside the window, one car
  // a day before it (inside the old date-only window), one onto another base.
  const merged = [
    { head: "claude/a", base: "claude/f1-game-project-26h3ng", at: "2026-12-12T10:00:00Z" },
    { head: "train/20261212T10-1", base: "claude/f1-game-project-26h3ng", at: "2026-12-12T11:00:00Z" },
    { head: "claude/b", base: "claude/f1-game-project-26h3ng", at: "2026-12-10T05:00:00Z" },
    { head: "claude/c", base: "other", at: "2026-12-12T12:00:00Z" },
  ];
  const queries = [];
  const api = (p) => {
    if (p.startsWith("issues?") || p.startsWith("pulls?")) return { json: [] };
    const query = decodeURIComponent(new URL(p).searchParams.get("q"));
    queries.push(query);
    const since = query.match(/merged:>=(\S+)/)[1], base = query.match(/(?:^| )base:(\S+)/)?.[1];
    const noTrain = / -head:train\//.test(query);
    const n = merged.filter((m) => Date.parse(m.at) >= Date.parse(since) && (!base || m.base === base) && !(noTrain && m.head.startsWith("train/"))).length;
    return { json: { total_count: n } };
  };
  assert.equal(readSweepState({ api, now: NOW }).landed, 1, "only the car PR on the deploy base inside the window");
  assert.equal(queries.length, 1);
  assert.equal(queries[0], landedQuery({ now: NOW }));
});

// #13116 m2: a flag the chosen mode would ignore is refused with exit 2 and one reason line, before any read.
test("the CLI refuses each dead flag combination with exit 2", () => {
  const combos = [
    [["--hours", "4"], "--hours needs --claims"],
    [["--hours", "4", "--json"], "--hours needs --claims"],
    [["--issue", "3", "--hours", "4"], "--hours needs --claims"],
    [["--claims", "--issue", "3"], "--issue does nothing with --claims"],
    [["--claims", "--sessions", "s.json"], "--sessions does nothing with --claims"],
    [["--claims", "--days", "3"], "--days does nothing with --claims"],
    [["--issue", "3", "--sessions", "s.json"], "--sessions does nothing with --issue"],
    [["--issue", "3", "--days", "3"], "--days does nothing with --issue"],
  ];
  for (const [argv, why] of combos) {
    const calls = [], out = [];
    const code = main(argv, { api: (p) => (calls.push(p), { json: [] }), log: (l) => out.push(l), tree, queue: () => ({}), read: () => "[]" });
    assert.equal(code, 2, argv.join(" "));
    assert.equal(out.length, 1, argv.join(" "));
    assert.ok(out[0].startsWith(`ready-sweep: ${why}`), out[0]);
    assert.equal(calls.length, 0, `${argv.join(" ")}: no GitHub read`);
  }
  for (const ok of [["--claims", "--hours", "4", "--json", "--now", "2026-01-01T00:00:00Z"], ["--issue", "3"], ["--days", "3", "--sessions", "s.json"], []])
    assert.equal(deadCombo(ok), null, ok.join(" "));
});
