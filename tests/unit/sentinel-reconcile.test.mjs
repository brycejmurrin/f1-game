// sentinel-reconcile.mjs (#10549) — the PR sentinel's one reconcile route. Pure over saved REST fixtures (the
// shapes `pulls/<n>`, `issues/<n>/events`, `actions/runs?head_sha=` and `actions/runs/<id>/jobs` return).
import { test } from "node:test";
import assert from "node:assert/strict";
import { watchFileNumbers, ciWord, row, main, statusReds, recentStamp, stampPath, boardActs, sentDrafts, reportLine, mergedReports, boardEmpty, boardNoSessions, memoRequest, actLine } from "../../tools/ci/sentinel-reconcile.mjs";
import { DEPLOY, REPO } from "../../tools/ci/ci-watch.mjs";

const sha = (p) => p.padEnd(40, "0");
const GREEN = sha("a1b2c3d4"), RED = sha("e5f6a7b8"), MERGED = sha("c0ffee00");
const pull = (number, head, o = {}) => ({ number, state: "open", draft: false, merged_at: null, mergeable_state: "blocked",
  title: `PR ${number}`, created_at: "2026-12-10T18:00:00Z", updated_at: "2026-12-10T19:00:00Z",
  head: { sha: head, ref: `claude/x-${number}`, repo: { full_name: REPO } }, base: { ref: DEPLOY, repo: { full_name: REPO } },
  labels: [{ name: "land" }, { name: "lane:claude" }], ...o });
const ciRun = (id, head, number, conclusion, at) => ({ id, name: "CI", workflow_id: 7, path: ".github/workflows/ci.yml", event: "pull_request",
  head_sha: head, status: "completed", conclusion, created_at: at, run_attempt: 1, html_url: `https://x/runs/${id}`,
  pull_requests: [{ number, base: { ref: DEPLOY } }] });
const job = (id, name, conclusion) => ({ id, name, status: "completed", conclusion, steps: [] });

const FIXTURES = {
  "pulls/10198": pull(10198, RED),
  "issues/10198/events?per_page=100&page=1": [{ event: "ready_for_review", created_at: "2026-12-10T19:00:00Z" }],
  [`actions/runs?head_sha=${RED}&per_page=50`]: { total_count: 1, workflow_runs: [ciRun(501, RED, 10198, "failure", "2026-12-10T19:00:05Z")] },
  "actions/runs/501/jobs?per_page=100": { total_count: 2, jobs: [job(1, "Smoke", "failure"), job(2, "CI", "failure")] },
  "pulls/10211": pull(10211, GREEN, { draft: true, labels: [{ name: "lane:claude" }] }),
  "issues/10211/events?per_page=100&page=1": [],
  [`actions/runs?head_sha=${GREEN}&per_page=50`]: { total_count: 1, workflow_runs: [ciRun(502, GREEN, 10211, "success", "2026-12-10T19:10:00Z")] },
  "actions/runs/502/jobs?per_page=100": { total_count: 1, jobs: [job(3, "CI (draft fast tier)", "success")] },
  [`commits/${RED}/status`]: { state: "success", statuses: [] },
  [`commits/${GREEN}/status`]: { state: "success", statuses: [] },
  "pulls/10200": pull(10200, MERGED, { state: "closed", merged_at: "2026-12-10T20:02:03Z", merge_commit_sha: sha("deadbeef") }),
};
const recorder = (map) => { const calls = []; const request = (p) => { calls.push(p); return p in map ? { json: map[p] } : { error: "HTTP 404" }; }; return { calls, request }; };
const run = async (argv, map = FIXTURES, readFile, o = {}) => {
  const out = [], rec = recorder(map), writes = [];
  const code = await main(argv, { log: (l) => out.push(l), request: rec.request, ...(readFile ? { readFile } : {}),
    writeFile: (f, t) => writes.push([f, t]), ...o });
  return { code, out, calls: rec.calls, writes };
};

test("watchFileNumbers reads #n and bare numbers, keeps order, drops repeats and `# ` comments", () => {
  assert.deepEqual(watchFileNumbers("#10198 #10211\n10200, 10201\n# note about #9999\n#10300 # was red"), [10198, 10211, 10200, 10201, 10300]);
  assert.deepEqual(watchFileNumbers(""), []);
});

test("#11894 m3: an all-digit sha8 beside a #<n> is no PR number", () => {
  assert.deepEqual(watchFileNumbers("#11850 37505029"), [11850]);
  assert.deepEqual(watchFileNumbers("#11850 37505029\n#11863 a1b2c3d4\n10200, #10198"), [11850, 11863, 10198]);
});

test("ciWord takes the verdict word of a `= ci` line", () => {
  assert.equal(ciWord(`= ci passed (1 jobs, 0 failed, 0 skipped) sha=${GREEN}`), "passed");
  assert.equal(ciWord("= ci none-yet — PR #1 carries …"), "none-yet");
  assert.equal(ciWord("nothing"), "unknown");
});

// R10 C9: a merged PR prints its ready-to-send SENTINEL report line under the PR line.
const MERGED_10200 = "PR #10200 head=c0ffee00 merged labels=land,lane:claude ci=- merged=2026-12-10T20:02:03Z\nSENTINEL #10200 merged — https://github.com/brycejmurrin/f1-game/pull/10200 merged_at=2026-12-10T20:02:03Z";

test("row: a merged PR reads no CI and carries merged_at", () => {
  const r = row(FIXTURES["pulls/10200"], null);
  assert.equal(r.text, MERGED_10200);
  assert.deepEqual([r.row.state, r.row.merged, r.row.ci], ["merged", true, "-"]);
});

test("main: one line per PR (head, draft, labels, CI verdict, merged), one pull GET per PR, no CI read for a merged PR", async () => {
  const { code, out, calls } = await run(["10198,10211", "#10200"]);
  assert.equal(code, 0, out.join("\n"));
  assert.deepEqual(out, [
    "PR #10198 head=e5f6a7b8 ready labels=land,lane:claude ci=failed merged=no",
    "PR #10211 head=a1b2c3d4 draft labels=lane:claude ci=passed merged=no",
    MERGED_10200,
  ]);
  for (const n of [10198, 10211, 10200]) assert.equal(calls.filter((c) => c === `pulls/${n}`).length, 1, `one pulls/${n} GET`);
  assert.ok(!calls.some((c) => c.includes(MERGED)), "a merged PR reads no runs");
  assert.ok(!calls.some((c) => /check-runs|annotations|logs/.test(c)), `verdict only, no per-job reads: ${calls.join(" ")}`);
});

test("main --json and --watch-file: rows from the file, merged with argv numbers", async () => {
  const { code, out } = await run(["10211", "--watch-file", "scratch/sentinel/watch.txt", "--json"], FIXTURES, () => "#10200\n#10211\n");
  assert.equal(code, 0);
  const j = JSON.parse(out.join("\n"));
  assert.deepEqual(j.rows.map((r) => [r.number, r.state, r.ci, r.mergedAt]), [[10211, "draft", "passed", null], [10200, "merged", "-", "2026-12-10T20:02:03Z"]]);
  assert.deepEqual(j.errors, []);
});

test("main: an unreadable PR keeps its line and exits 3; usage errors exit 2", async () => {
  const bad = await run(["10198", "4242"]);
  assert.equal(bad.code, 3);
  assert.equal(bad.out[1], "PR #4242 unreadable — PR #4242 lookup: HTTP 404");
  assert.equal((await run([])).code, 2);
  assert.equal((await run(["claude/x"])).code, 2);
  assert.equal((await run(["--watch-file", "nope"], FIXTURES, () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); })).code, 2);
});

// The 20-min reconcile floor (skill fleet references/sentinel.md §Reconcile 1): a --watch-file run stamps
// scratch/sentinel/last-reconcile; inside 20 min it skips with no GET; --force (WATCH/UNWATCH, safety net) reads anyway.
const T0 = Date.parse("2026-12-14T18:00:00Z");
const files = (stamp) => (f) => {
  if (f === "scratch/sentinel/watch.txt") return "#10200 c0ffee00\n";
  if (f === "scratch/sentinel/last-reconcile" && stamp != null) return stamp;
  throw Object.assign(new Error("x"), { code: "ENOENT" });
};

test("stampPath sits beside the watch file; recentStamp reads only a stamp under 20 min old", () => {
  assert.equal(stampPath("scratch/sentinel/watch.txt"), "scratch/sentinel/last-reconcile");
  assert.equal(recentStamp("2026-12-14T17:45:00.000Z\n", T0), "2026-12-14T17:45:00.000Z");
  assert.equal(recentStamp("2026-12-14T17:40:00.000Z", T0), null);
  assert.equal(recentStamp("2026-12-14T18:05:00.000Z", T0), null);
  assert.equal(recentStamp("", T0), null);
});

test("--watch-file with no stamp reads and writes the stamp", async () => {
  const r = await run(["--watch-file", "scratch/sentinel/watch.txt"], FIXTURES, files(null), { now: () => T0 });
  assert.equal(r.code, 0, r.out.join("\n"));
  assert.deepEqual(r.out, [MERGED_10200]);
  assert.deepEqual(r.writes, [["scratch/sentinel/last-reconcile", "2026-12-14T18:00:00.000Z\n"]]);
});

test("--watch-file inside 20 min of the stamp skips with no GET; --force reads and re-stamps", async () => {
  const skip = await run(["--watch-file", "scratch/sentinel/watch.txt"], FIXTURES, files("2026-12-14T17:50:00.000Z\n"), { now: () => T0 });
  assert.equal(skip.code, 0);
  assert.deepEqual(skip.out, ["skip: last 2026-12-14T17:50:00.000Z (under 20 min; --force on a WATCH/UNWATCH or the safety-net wake)"]);
  assert.deepEqual([skip.calls, skip.writes], [[], []]);
  const forced = await run(["--watch-file", "scratch/sentinel/watch.txt", "--force"], FIXTURES, files("2026-12-14T17:50:00.000Z\n"), { now: () => T0 });
  assert.equal(forced.code, 0);
  assert.deepEqual(forced.calls, ["pulls/10200"]);
  assert.deepEqual(forced.writes, [["scratch/sentinel/last-reconcile", "2026-12-14T18:00:00.000Z\n"]]);
  const json = await run(["--watch-file", "scratch/sentinel/watch.txt", "--json"], FIXTURES, files("2026-12-14T17:50:00.000Z"), { now: () => T0 });
  assert.deepEqual(JSON.parse(json.out.join("\n")), { skip: "2026-12-14T17:50:00.000Z", rows: [], errors: [] });
});

test("tools-ci-04 F3: a --watch-file run whose reads failed writes no stamp, so the next wake retries", async () => {
  const down = await run(["--watch-file", "scratch/sentinel/watch.txt"], {}, files(null), { now: () => T0 });
  assert.equal(down.code, 3, down.out.join("\n"));
  assert.deepEqual(down.writes, [], "every read failed: no last-reconcile stamp");
  const part = await run(["10198,4242", "--watch-file", "scratch/sentinel/watch.txt"], FIXTURES, files(null), { now: () => T0 });
  assert.equal(part.code, 3);
  assert.deepEqual(part.writes, [], "one read failed: no stamp either");
});

test("--watch-file --json keeps green CI and retries an unreadable commit status on the next wake", async () => {
  const watch = "scratch/sentinel/watch.txt", status = `commits/${GREEN}/status`;
  const argv = ["--watch-file", watch, "--json"];
  const readFile = (f) => f === watch ? "#10211\n#10200\n" : files(null)(f);
  const partial = { ...FIXTURES };
  delete partial[status];
  const failed = await run(argv, partial, readFile, { now: () => T0 });
  assert.equal(failed.code, 3);
  assert.equal(failed.calls.filter((c) => c === status).length, 1);
  const { rows, errors } = JSON.parse(failed.out.join("\n"));
  assert.deepEqual(errors, ["PR #10211 commit status: HTTP 404"]);
  assert.deepEqual(rows.map((r) => [r.number, r.state, r.ci]), [[10211, "draft", "passed"], [10200, "merged", "-"]]);
  assert.deepEqual(failed.writes, []);

  const retry = await run(argv, FIXTURES, readFile, { now: () => T0 + 1000 });
  assert.equal(retry.code, 0);
  assert.equal(retry.calls.filter((c) => c === status).length, 1);
  assert.deepEqual(JSON.parse(retry.out.join("\n")).errors, []);
  assert.deepEqual(retry.writes, [["scratch/sentinel/last-reconcile", "2026-12-14T18:00:01.000Z\n"]]);
});

test("PR numbers alone (an event read, HOW 2) neither stamp nor skip", async () => {
  const r = await run(["10200"], FIXTURES, files("2026-12-14T17:50:00.000Z"), { now: () => T0 });
  assert.deepEqual([r.code, r.calls, r.writes], [0, ["pulls/10200"], []]);
});

// #12309: the PR sentinel derives its scope from the board, not from a predecessor's carried list; a
// `needs-orchestrator` PR is forwarded once.

test("#12309 item 1: a land PR the carried list missed but the board lists → SUBSCRIBE", () => {
  // The predecessor carried #1 only (its rotate line named 25 of 55); the board shows #2, ready + land, ownerless.
  const board = [
    { number: 1, sha: "aaaaaaaa11", ownerless: true, land: true, ci: "success" },
    { number: 2, sha: "bbbbbbbb22", ownerless: true, land: true, ci: "in_progress" },
  ];
  const acts = boardActs(board, new Set([1]), new Set());
  assert.deepEqual(acts.map((a) => a.line), ["SUBSCRIBE #2 bbbbbbbb ci=in_progress"]);
  // A successor with an empty watch.txt subscribes every ownerless row: no list needs to be carried.
  assert.deepEqual(boardActs(board, new Set(), new Set()).map((a) => `${a.act} #${a.number}`), ["SUBSCRIBE #1", "SUBSCRIBE #2"]);
});

test("#12309 item 5: a needs-orchestrator PR is FORWARDed once per PR, beside its other act", () => {
  const board = [{ number: 7, sha: "cccccccc33", ownerless: true, needsOrch: true, ci: "success" },
    { number: 8, sha: "dddddddd44", ownerless: null, needsOrch: true }];
  const acts = boardActs(board, new Set(), new Set());
  assert.deepEqual(acts.map((a) => `${a.act} #${a.number}`), ["FORWARD #7", "SUBSCRIBE #7", "FORWARD #8"]);
  assert.equal(acts[0].line, "SENTINEL #7 cccccccc: needs-orchestrator — ack within 15 min (orchestrator-ack: <request-id>)");
  const sent = sentDrafts("#7 orch\n#8 ORCH\n#9 eeeeeeee\n");
  assert.deepEqual([...sent], ["7 orch", "8 orch", "9 eeeeeeee"]);
  assert.deepEqual(boardActs(board, new Set(), sent).map((a) => a.act), ["SUBSCRIBE"]);
});

test("--board: the forward and the subscribe print, reading files only", async () => {
  const files = { "b.json": JSON.stringify({ rows: [{ number: 7, sha: "cccccccc33", ownerless: true, needsOrch: true, ownerGone: null }] }) };
  const out = [];
  const code = await main(["--board", "b.json", "--watch-file", "w.txt", "--drafts", "d.txt"], { log: (l) => out.push(l),
    request: () => { throw new Error("no API"); }, readFile: (f) => { if (!(f in files)) throw Object.assign(new Error("x"), { code: "ENOENT" }); return files[f]; } });
  assert.equal(code, 0);
  assert.deepEqual(out, ["FORWARD #7 → send: SENTINEL #7 cccccccc: needs-orchestrator — ack within 15 min (orchestrator-ack: <request-id>)",
    "SUBSCRIBE #7 cccccccc ci=?", "= board 2 act(s) over 1 rows, 0 watched"]);
});

// R10 C9 (#13426): the sentinel's HOW 3 needs no hand `pulls/<n>` GET, and an empty board is a named error.

test("a merged or closed pull prints its ready-to-send SENTINEL line, after-merge task included", () => {
  assert.equal(reportLine({ number: 5, state: "open" }), null);
  assert.equal(reportLine({ number: 5, state: "closed", html_url: "u5" }), "SENTINEL #5 closed — u5");
  const body = "## Hand-off\n```handoff\nafter-merge: orchestrator — close #9\n```\n";
  assert.match(reportLine({ number: 6, state: "closed", merged_at: "2026-12-18T01:00:00Z", html_url: "u6", body }),
    /^SENTINEL #6 merged — u6 merged_at=2026-12-18T01:00:00Z/);
});

test("--merged-since reads ONE closed-PR list and reports only watched PRs", async () => {
  const calls = [], out = [];
  const request = (p) => { calls.push(p); return { json: [
    { number: 7, merged_at: "2026-12-18T00:30:00Z", updated_at: "2026-12-18T00:30:00Z", html_url: "u7", head: { ref: "a" } },
    { number: 8, merged_at: "2026-12-18T00:40:00Z", updated_at: "2026-12-18T00:40:00Z", html_url: "u8", head: { ref: "b" } }] }; };
  const code = await main(["--merged-since", "2026-12-18T00:00:00Z", "--watch-file", "w.txt"], { log: (l) => out.push(l), request, readFile: () => "#7 abcdef12\n" });
  assert.equal(code, 0);
  assert.equal(calls.length, 1, "one list read, no per-PR GET");
  assert.ok(calls[0].startsWith("pulls?state=closed"));
  assert.deepEqual(out.filter((l) => l.startsWith("SENTINEL")), ["SENTINEL #7 merged — u7 merged_at=2026-12-18T00:30:00Z"]);
  assert.deepEqual(mergedReports([{ number: 9, mergedAt: "t" }], new Set([1])), []);
});

test("an empty or rowless board is the named board-empty error (exit 3), not a parse error", async () => {
  assert.match(boardEmpty(""), /empty/);
  assert.equal(boardEmpty("{oops"), "not JSON");
  assert.equal(boardEmpty("{}"), "no rows list");
  assert.equal(boardEmpty('{"rows":[]}'), null);
  const out = [];
  assert.equal(await main(["--board", "b.json"], { log: (l) => out.push(l), readFile: () => "" }), 3);
  assert.match(out.join("\n"), /^= board-empty — b\.json: empty/);
});

test("#13890 R1: a board made without --sessions is refused (exit 3): an archived lease holder would read as live", async () => {
  const row = { number: 7, sha: "cccccccc33", ownerless: false, owner: "cloud:session_x" };
  const board = async (rows) => {
    const out = [];
    const code = await main(["--board", "b.json"], { log: (l) => out.push(l), request: () => { throw new Error("no API"); }, readFile: () => JSON.stringify({ rows }) });
    return { code, out };
  };
  const blind = await board([row, { ...row, number: 8, ownerGone: null }]);
  assert.equal(blind.code, 3);
  assert.deepEqual(blind.out, ["= board-no-sessions — b.json: 1 of 2 rows carry no ownerGone (made without --sessions); a dead owner would read as live: "
    + "save list_sessions and re-run pr-board --json --sessions <page>"], "no act line is printed");
  assert.equal((await board([{ ...row, ownerGone: null }])).code, 0);
  assert.equal((await board([])).code, 0, "an empty board has no owner to misread");
  assert.equal(boardNoSessions([{ ownerGone: { why: "archived" } }]), null);
});

test("#13120 m1: a value flag's value is never a PR token; --drafts without --board names the misuse", async () => {
  const d = await run(["10198", "--drafts", "scratch/sentinel/drafts.txt"]);
  assert.equal(d.code, 2);
  assert.match(d.out[0], /^--drafts needs --board\n/);
  assert.doesNotMatch(d.out[0], /a PR number is digits/);
  assert.deepEqual(d.calls, [], "a usage error reads nothing");
});

// #13550: ci-watch reads check-runs only, so a refused `gate` commit status (#13522) never read RED. The reconcile
// also reads the head's combined status: failure/error → one `RED #<n> · <context> · <description>` line; pending none.
const GATED = sha("9a7e0000");
const gatedFixtures = (gateState, description) => ({ ...FIXTURES,
  "pulls/13522": pull(13522, GATED), "issues/13522/events?per_page=100&page=1": [{ event: "ready_for_review", created_at: "2026-12-10T19:00:00Z" }],
  [`actions/runs?head_sha=${GATED}&per_page=50`]: { total_count: 1, workflow_runs: [ciRun(503, GATED, 13522, "success", "2026-12-10T19:20:00Z")] },
  "actions/runs/503/jobs?per_page=100": { total_count: 1, jobs: [job(4, "CI", "success")] },
  [`commits/${GATED}/status`]: { state: gateState, statuses: [{ context: "gate", state: gateState, description }] } });

test("#13550: green check-runs plus a `gate` status failure prints one RED line naming gate", async () => {
  const { code, out, calls } = await run(["13522"], gatedFixtures("failure", "REFUSED: ratchets, retest-broad"));
  assert.equal(code, 0, out.join("\n"));
  assert.deepEqual(out, ["PR #13522 head=9a7e0000 ready labels=land,lane:claude ci=passed merged=no\nRED #13522 · gate · REFUSED: ratchets, retest-broad"]);
  assert.equal(calls.filter((c) => c === `commits/${GATED}/status`).length, 1, "one combined-status GET");
  const j = JSON.parse((await run(["13522", "--json"], gatedFixtures("error", ""))).out.join("\n"));
  assert.deepEqual(j.rows[0].statusReds, [{ context: "gate", state: "error", description: "error" }]);
});

test("#13550: a pending `gate` status is no red; a merged PR reads no status; an unreadable status exits 3", async () => {
  const pending = await run(["13522"], gatedFixtures("pending", "waiting"));
  assert.deepEqual([pending.code, pending.out], [0, ["PR #13522 head=9a7e0000 ready labels=land,lane:claude ci=passed merged=no"]]);
  assert.ok(!(await run(["10200"])).calls.some((c) => c.startsWith("commits/")), "a merged PR reads no status");
  const map = { ...FIXTURES }; delete map[`commits/${GREEN}/status`];
  const bad = await run(["10211"], map);
  assert.equal(bad.code, 3);
  assert.equal(bad.out[0], `= status unknown #10211 — commit status: HTTP 404`);
  assert.deepEqual(statusReds({ statuses: [{ context: "a", state: "success" }, { context: "b", state: "pending" }] }), []);
});

test("#13685 2: the reads come in three parallel rounds; rows and order match the serial pass", async () => {
  const urlPath = (u) => u.replace(`https://api.github.com/repos/${REPO}/`, "");
  const rounds = [];
  const batch = (urls) => { rounds.push(urls.map(urlPath)); return new Map(urls.filter((u) => urlPath(u) in FIXTURES).map((u) => [u, { json: FIXTURES[urlPath(u)] }])); };
  const argv = ["10211,10198", "#10200", "--json"];
  const serial = await run(argv);
  const batched = await run(argv, FIXTURES, undefined, { batch });
  assert.equal(batched.code, serial.code);
  assert.deepEqual(batched.out, serial.out, "same rows, input order");
  assert.deepEqual(rounds, [
    ["pulls/10211", "pulls/10198", "pulls/10200"],
    ["issues/10211/events?per_page=100&page=1", `actions/runs?head_sha=${GREEN}&per_page=50`, `commits/${GREEN}/status`,
      "issues/10198/events?per_page=100&page=1", `actions/runs?head_sha=${RED}&per_page=50`, `commits/${RED}/status`],
    ["actions/runs/502/jobs?per_page=100", "actions/runs/501/jobs?per_page=100"],
  ]);
  assert.deepEqual(batched.calls, [], "every read answered from the rounds");
});

test("#13685 2: memoRequest falls through to the serial request for a miss, a failed round or no batch", () => {
  const calls = [];
  const request = (p) => { calls.push(p); return { json: `serial ${p}` }; };
  const get = memoRequest(request, (urls) => new Map([[urls[0], { json: "batched" }]]));
  get.prefetch(["a", "b"]);
  assert.deepEqual([get("a").json, get("b").json, calls], ["batched", "serial b", ["b"]]);
  const none = memoRequest(request, () => null);
  none.prefetch(["c"]);
  assert.equal(none("c").json, "serial c");
  assert.equal(memoRequest(request).prefetch(["d"]), 0, "no batch: a no-op");
});

test("#15012 R37: every --board line leads with its act; UNWATCH names the unsubscribe before its send", async () => {
  const rows = [{ number: 1, sha: "aaaaaaaa11", ownerless: true, ci: "passed", ownerGone: null }, { number: 2, sha: "bbbbbbbb22", ownerless: false, owner: "cloud:session_x", ownerGone: null },
    { number: 3, sha: "cccccccc33", ownerless: null, ownerlessDraft: "archived", ci: "failed", needsOrch: true, ownerGone: null }];
  const acts = boardActs(rows, new Set([2]), new Set());
  assert.deepEqual(acts.map(actLine), ["SUBSCRIBE #1 aaaaaaaa ci=passed", "UNWATCH #2 → unsubscribe, then send: SENTINEL #2 handed to cloud:session_x",
    "FORWARD #3 → send: SENTINEL #3 cccccccc: needs-orchestrator — ack within 15 min (orchestrator-ack: <request-id>)",
    "REPORT-DRAFT #3 → send: SENTINEL #3 cccccccc: ownerless draft (owner archived) ci=failed"]);
  const files = { "b.json": JSON.stringify({ rows }), "w.txt": "#2 bbbbbbbb\n" };
  const out = [];
  const code = await main(["--board", "b.json", "--watch-file", "w.txt"], { log: (l) => out.push(l),
    request: () => { throw new Error("no API"); }, readFile: (f) => { if (!(f in files)) throw Object.assign(new Error("x"), { code: "ENOENT" }); return files[f]; } });
  assert.equal(code, 0);
  assert.deepEqual(out.slice(0, -1), acts.map(actLine));
  assert.deepEqual(acts.map((a) => a.line)[1], "SENTINEL #2 handed to cloud:session_x", "--json keeps the bare send line");
});
