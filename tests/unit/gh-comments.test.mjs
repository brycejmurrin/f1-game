// tools/ci/gh-comments.mjs (#8055 S1): pages an issue's comments to the end (--last K = the K newest), reads linked
// PRs off the timeline, and --since/--decision keep only the owner's `decision:` bodies. Fixture API, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, parseSince, linkedPrs, isDecision } from "../../tools/ci/gh-comments.mjs";

const c = (i, login = "someone", body = `comment ${i}\nline 2`) => ({ user: { login }, created_at: `2026-12-01T10:${String(i % 60).padStart(2, "0")}:00Z`,
  html_url: `https://github.com/o/r/issues/7#issuecomment-${i}`, issue_url: `https://api.github.com/repos/o/r/issues/${i % 2 ? 7 : 9}`, body });
const ALL = Array.from({ length: 230 }, (_, i) => c(i + 1));   // three pages: 100 + 100 + 30

function fixture(extra = {}) {
  const calls = [];
  const request = (p) => {
    calls.push(p);
    const page = Number(/[?&]page=(\d+)/.exec(p)?.[1] || 1);
    if (p === "issues/7") return { json: { number: 7, title: "T", state: "open", labels: [{ name: "batch" }], user: { login: "brycejmurrin" }, created_at: "2026-12-01T09:00:00Z", body: "the ask" } };
    if (p.startsWith("issues/7/comments")) return { json: ALL.slice((page - 1) * 100, page * 100) };
    if (p.startsWith("issues/7/timeline")) return { json: page > 1 ? [] : [{ event: "cross-referenced", source: { issue: { number: 12, title: "fix", state: "closed", pull_request: { merged_at: "2026-12-01T11:00:00Z" } } } },
      { event: "cross-referenced", source: { issue: { number: 3, title: "an issue", state: "open" } } }, { event: "labeled" }] };
    if (p.startsWith("issues/comments")) return { json: page > 1 ? [] : extra.repo || [] };
    return { error: "HTTP 404" };
  };
  return { calls, request };
}

test("--issue --last 5 over 3 pages prints the 5 newest, title, labels and the linked PR (Done-when 1)", () => {
  const { calls, request } = fixture(), out = [];
  assert.equal(main(["--issue", "7", "--last", "5"], { log: (l) => out.push(l), request }), 0);
  const text = out.join("\n");
  assert.equal(calls.filter((p) => p.startsWith("issues/7/comments")).length, 3, "paged to the end");
  const L = text.split("\n");
  assert.deepEqual(L.slice(0, 7), ["#7 [open] T", "labels: batch · by brycejmurrin at 2026-12-01 09:00Z",
    "linked PRs: #12 merged", "", "the ask", "", "--- 5 of 230 comment(s) (the newest)"], "a cross-referenced PR, not the plain issue #3");
  assert.deepEqual([...text.matchAll(/^ {2}comment (\d+)$/gm)].map((m) => +m[1]), [226, 227, 228, 229, 230]);
  const j = [];
  main(["--issue", "7", "--last", "2", "--json"], { log: (l) => j.push(l), request });
  const doc = JSON.parse(j.join("\n"));
  assert.deepEqual(Object.keys(doc), ["issue", "comments", "total", "linkedPrs"]);
  assert.deepEqual(Object.keys(doc.comments[0]), ["author", "at", "url", "body"]);
});

test("--since --decision keeps only the owner's decision: bodies (Done-when 1)", () => {
  const repo = [c(1, "brycejmurrin", "decision: A"), c(2, "brycejmurrin", "looks good"), c(3, "agent-bot", "decision: B"), c(4, "brycejmurrin", "  Decision: C\nwhy")];
  const { calls, request } = fixture({ repo }), out = [];
  assert.equal(main(["--since", "2026-12-01T00:00:00Z", "--decision", "--json"], { log: (l) => out.push(l), request }), 0);
  const doc = JSON.parse(out.join("\n"));
  assert.deepEqual(doc.comments.map((x) => x.body), ["decision: A", "  Decision: C\nwhy"]);
  assert.deepEqual(Object.keys(doc), ["since", "comments"]);
  assert.equal(calls[0], "issues/comments?since=2026-12-01T00%3A00%3A00.000Z&sort=updated&direction=asc&per_page=100&page=1");
  assert.equal(isDecision(repo[2]), false);
});

test("parseSince, linkedPrs, usage and API errors", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  assert.equal(parseSince("3h", now), "2026-12-01T09:00:00.000Z");
  assert.equal(parseSince("2d", now), "2026-11-29T12:00:00.000Z");
  assert.equal(parseSince("soon", now), null);
  assert.deepEqual(linkedPrs([]), []);
  const log = () => {};
  assert.equal(main([], { log }), 2);
  assert.equal(main(["--issue", "x"], { log }), 2);
  assert.equal(main(["--since", "soon"], { log }), 2);
  assert.equal(main(["--issue", "7", "--last", "-1"], { log }), 2);
  assert.equal(main(["--issue", "7"], { log, request: () => ({ error: "HTTP 401" }) }), 3);
});

test("--comment reads one comment by id; --grep keeps the numbered matching lines; bad usage exits 2, an API error 3", () => {
  const one = c(5, "claude-bot", "## Board\n| E2 | open |\n| S | done |\ntail");
  const request = (p) => (p === "issues/comments/42" ? { json: one } : { error: "HTTP 404" });
  const run = (argv) => { const out = []; const code = main(argv, { log: (l) => out.push(l), request }); return { code, text: out.join("\n") }; };
  const full = run(["--comment", "42"]);
  assert.equal(full.code, 0);
  assert.equal(full.text, "[2026-12-01 10:05Z] #7 claude-bot: https://github.com/o/r/issues/7#issuecomment-5\n  ## Board\n  | E2 | open |\n  | S | done |\n  tail");
  assert.equal(run(["--comment", "42", "--grep", "^\\| S "]).text.split("\n").slice(1).join("|"), "--- 1 matching line(s)|  3: | S | done |");
  assert.deepEqual(JSON.parse(run(["--comment", "42", "--grep", "open", "--json"]).text).matches, ["2: | E2 | open |"]);
  assert.equal(run(["--comment", "43"]).code, 3);
  for (const argv of [["--comment", "x"], ["--comment", "42", "--issue", "7"], ["--comment", "42", "--grep", "("], ["--issue", "7", "--grep", "a"]]) assert.equal(run(argv).code, 2, argv.join(" "));
});
