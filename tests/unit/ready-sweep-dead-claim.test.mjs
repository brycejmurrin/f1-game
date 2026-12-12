// ready-sweep dead claims (retro 2026-12-08 r2 row 4): a `ready` unit held only by a `claimed` label whose claim names
// affirmative terminal evidence and no open PR is listed LAUNCHABLE, marked dead-claim. The GitHub API and saved
// session pages are fixtures.
import test from "node:test";
import assert from "node:assert/strict";
import { deadClaims, sweep, render, main } from "../../tools/ci/ready-sweep.mjs";

const tree = { exists: () => false, lines: () => -1 };
const claim = (n, id, at = "2026-12-08T10:00:00Z") => ({ body: `claims #${n} — claude:${id}`, created_at: at });
const issue = (number, labels, comments = []) => ({ number, title: `Task ${number}`, body: "", labels, comments });
const SESSIONS = [
  { id: "session_live1", status_bucket: "working" },
  { id: "session_gone1", status_bucket: "completed" },
  { id: "session_arch1", status_bucket: "working", archived: true },
];

test("a claim is dead only when every live claim has terminal evidence and no open PR names the issue", () => {
  const issues = [
    issue(1, ["ready", "claimed"], [claim(1, "session_gone1")]),
    issue(2, ["ready", "claimed"], [claim(2, "session_live1")]),
    issue(3, ["ready", "claimed"], [claim(3, "session_arch1")]),
    issue(4, ["ready", "claimed"], [claim(4, "session_gone1")]),
    issue(5, ["ready", "claimed"], [{ body: "claims #5 — cursor:bc-123", created_at: "2026-12-08T10:00:00Z" }]),
    issue(6, ["ready", "claimed"], []),
    issue(7, ["ready", "claimed", "blocked"], [claim(7, "session_gone1")]),
    issue(8, ["ready", "claimed"], [claim(8, "session_gone1"), claim(8, "session_live1")]),
    issue(12, ["ready", "claimed"], [claim(12, "session_gone1")]),
  ];
  const prs = [{ number: 90, body: "Closes #4" }, { number: 91, body: "Closes: #12" }];
  const dead = deadClaims({ issues, prs, sessions: SESSIONS });
  assert.deepEqual([...dead.keys()], [1, 3, 6]);
  assert.equal(dead.get(1), "terminal sessions: session_gone1");
  assert.equal(dead.get(6), "label only, no live claim");
});

test("owner identity and session evidence must agree across aliases and every live claim", () => {
  const issues = [
    issue(1, ["ready", "claimed"], [claim(1, "session_gone1"), claim(1, "session_missing")]),
    issue(2, ["ready", "claimed"], [claim(2, "session_live1")]),
    issue(3, ["ready", "claimed"], [claim(3, "cse_gone1")]),
    issue(4, ["ready", "claimed"], [{ body: "claims #4 — codex:contains-session_gone1" }]),
    issue(5, ["ready", "claimed"], [claim(5, "session_conflict")]),
    issue(6, ["ready", "claimed"], [claim(6, "session_unknown")]),
    issue(7, ["ready", "claimed"], [claim(7, "session_missing"), { body: "releases #7 — claude:session_missing" }]),
    issue(8, ["ready", "claimed"], [claim(8, "session_ambiguous")]),
  ];
  const sessions = [
    { id: "cse_live1", status_bucket: "working" },
    { session_id: "session_gone1", status_bucket: "SESSION_STATUS_BUCKET_COMPLETED" },
    { id: "session_conflict", status_bucket: "failed" },
    { id: "cse_conflict", status_bucket: "review_ready" },
    { id: "session_unknown", status_bucket: "unrecognized" },
    { id: "session_ambiguous", session_id: "session_different", status_bucket: "completed" },
  ];
  assert.deepEqual([...deadClaims({ issues, prs: [], sessions })], [
    [3, "terminal sessions: session_gone1"],
    [7, "label only, no live claim"],
  ]);
});

test("sweep lists a dead claim as launchable and render marks it dead-claim", () => {
  const issues = [issue(1, ["ready", "claimed"]), issue(2, ["ready"])];
  const r = sweep({ issues, prs: [], landed: 0, dead: new Map([[1, "no live session: session_gone1"]]) }, tree);
  assert.deepEqual(r.launchable.map((u) => [u.number, u.deadClaim || ""]), [[2, ""], [1, "no live session: session_gone1"]]);
  assert.equal(r.counts.launchable, 2);
  assert.deepEqual(render(r).filter((l) => l.startsWith("LAUNCHABLE")), [
    "LAUNCHABLE #2 — Task 2",
    "LAUNCHABLE #1 dead-claim (no live session: session_gone1; post the release first) — Task 1",
  ]);
});

test("main: --sessions judges claims with GETs only; without it a note says they were not judged", () => {
  const calls = [];
  const api = (p, opts) => {
    calls.push([p, opts?.method || "GET"]);
    if (/search\/issues/.test(p)) return { json: { total_count: 3 } };
    if (/issues\/1\/comments/.test(p)) return { json: [claim(1, "session_gone1")] };
    if (/issues\?state=open/.test(p)) return { json: [{ number: 1, title: "Task 1", body: "", labels: [{ name: "ready" }, { name: "claimed" }] }] };
    return { json: [] };
  };
  const run = (argv) => { const out = []; const code = main(argv, { api, log: (l) => out.push(l), tree, queue: () => ({ error: "none" }), read: () => JSON.stringify(SESSIONS), now: () => Date.parse("2026-12-08T18:00:00Z") }); return { code, out }; };
  const judged = run(["--sessions", "s.json"]);
  assert.equal(judged.code, 0);
  assert.equal(judged.out.find((l) => l.startsWith("claims judged")),
    "claims judged against 3 session row(s) across 1 saved page(s) (unspecified): 1 recoverable, 0 held");
  assert.ok(judged.out.some((l) => l.startsWith("LAUNCHABLE #1 dead-claim")));
  const bare = run([]);
  assert.ok(bare.out.some((l) => l === "note: 1 claimed ready unit(s) not judged (pass --sessions <list_sessions page> to list dead claims)"));
  assert.ok(!bare.out.some((l) => l.startsWith("LAUNCHABLE")));
  assert.ok(calls.every(([, m]) => m === "GET"));
});

test("main reads all supplied pages and keeps unread or truncated provider evidence out of recovery", () => {
  const issues = [
    issue(1, ["ready", "claimed"], [claim(1, "session_live1")]),
    issue(2, ["ready", "claimed"], [claim(2, "session_gone1")]),
    issue(3, ["ready", "claimed"]),
    issue(4, ["ready", "claimed"], [claim(4, "session_missing"), { body: "releases #4" }]),
  ];
  const api = (endpoint) => {
    if (endpoint.startsWith("issues?")) return { json: issues };
    const match = /^issues\/(\d+)\/comments/.exec(endpoint);
    return { json: match ? issues[Number(match[1]) - 1].comments : [] };
  };
  const pages = {
    first: { data: [{ id: "session_live1", status_bucket: "completed" }], has_more: true },
    last: { data: [
      { id: "cse_live1", status_bucket: "working" },
      { id: "cse_gone1", session_status: "SESSION_STATUS_ARCHIVED" },
    ], has_more: false },
  };
  const paths = [];
  const read = (file) => {
    paths.push(file);
    if (!(file in pages)) throw new Error("not saved");
    return JSON.stringify(pages[file]);
  };
  const run = (flags) => {
    const out = [];
    assert.equal(main(["--json", ...flags], { api, read, tree, queue: () => ({ error: "stub" }), log: (line) => out.push(line) }), 0);
    const { sessionEvidence, launchable } = JSON.parse(out.join("\n"));
    return { sessionEvidence, launchable: launchable.map((i) => i.number) };
  };
  assert.deepEqual(run(["--sessions", "first", "--sessions", "last"]), {
    sessionEvidence: { pages: 2, rows: 3, completeness: "complete", unread: [] },
    launchable: [2, 3, 4],
  });
  assert.deepEqual(paths, ["first", "last"]);
  assert.deepEqual(run(["--sessions", "first"]), {
    sessionEvidence: { pages: 1, rows: 1, completeness: "incomplete", unread: [] },
    launchable: [3, 4],
  });
  assert.deepEqual(run(["--sessions", "first", "--sessions", "missing", "--sessions", "last"]), {
    sessionEvidence: { pages: 3, rows: 3, completeness: "incomplete", unread: ["missing: not saved"] },
    launchable: [3, 4],
  });
});
