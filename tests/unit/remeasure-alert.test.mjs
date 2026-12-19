/**
 * tools/docs/remeasure-alert.mjs: the due list, its Board comment and the 24 h de-dup (pure, fixed dates), the CLI
 * with an injected gh, and the knowledge-gc.yml job that runs it on the deploy tip.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse as parseYAML } from "yaml";
import { dueList, listKey, renderBody, decide, main, KEY_RE, POST_AUTHOR, HEAD } from "../../tools/docs/remeasure-alert.mjs";
import { REMEASURE_WARN_DAYS } from "../../tools/docs/knowledge-gc.mjs";
import { read } from "../helpers/root.mjs";

const TODAY = "2026-12-18";
const NOW = Date.parse(`${TODAY}T07:23:00Z`);
// Fixture paths, built so docs-integrity's path scan does not read them as real files.
const N = (x) => ["docs", "notes", `${x}.md`].join("/");
const scanResult = {
  overdue: [{ file: N("B"), remeasure: "2026-12-17" }],
  remeasureSoon: [
    { file: N("D"), remeasure: "2026-12-21" },
    { file: N("A"), remeasure: "2026-12-18" },
    { file: N("C"), remeasure: "2026-12-18" },
  ],
};

test("dueList: overdue and soon notes, days left (negative when overdue), soonest first then by path", () => {
  assert.deepEqual(dueList(scanResult, TODAY), [
    { file: N("B"), remeasure: "2026-12-17", daysLeft: -1 },
    { file: N("A"), remeasure: "2026-12-18", daysLeft: 0 },
    { file: N("C"), remeasure: "2026-12-18", daysLeft: 0 },
    { file: N("D"), remeasure: "2026-12-21", daysLeft: 3 },
  ]);
  assert.deepEqual(dueList({ overdue: [], remeasureSoon: [] }, TODAY), [], "nothing due: empty");
  assert.equal(dueList({ overdue: [scanResult.overdue[0]], remeasureSoon: [scanResult.overdue[0]] }, TODAY).length, 1, "a note listed once");
});

test("REMEASURE_WARN_DAYS is 3: room for a re-measure PR to ride a second train after the nightly alert", () => {
  assert.equal(REMEASURE_WARN_DAYS, 3);
});

test("listKey ignores days left and order; renderBody lists each path, date and days left and carries the key", () => {
  const rows = dueList(scanResult, TODAY);
  const tomorrow = dueList(scanResult, "2026-12-19");
  assert.equal(listKey(rows), listKey(tomorrow), "the same notes and dates: the same key on the next day");
  assert.equal(listKey(rows), listKey([...rows].reverse()));
  const body = renderBody(rows, { today: TODAY, runUrl: "https://github.com/o/r/actions/runs/9" });
  const lines = body.split("\n");
  assert.equal(lines[0], `${HEAD} 4 measurement note(s) due within ${REMEASURE_WARN_DAYS} days (1 overdue) as of ${TODAY} UTC`);
  assert.deepEqual(lines.filter((l) => l.startsWith("| `")), [
    `| \`${N("B")}\` | 2026-12-17 | 1 d overdue |`,
    `| \`${N("A")}\` | 2026-12-18 | due today |`,
    `| \`${N("C")}\` | 2026-12-18 | due today |`,
    `| \`${N("D")}\` | 2026-12-21 | 3 d left |`,
  ], "one row per note: path, date, days left");
  assert.equal(KEY_RE.exec(body)[1], listKey(rows), "the key round-trips");
  assert.equal(lines.at(-2), "Posted by tools/docs/remeasure-alert.mjs (.github/workflows/knowledge-gc.yml), run https://github.com/o/r/actions/runs/9. The same list posts at most once per 24 h.");
});

test("decide: posts a new list; skips the same list by the bot within 24 h; a changed list, an old one or another author posts", () => {
  const rows = dueList(scanResult, TODAY);
  const body = renderBody(rows, { today: TODAY });
  const at = (h) => new Date(NOW - h * 3600_000).toISOString();
  const c = (o) => ({ user: { login: POST_AUTHOR }, created_at: at(1), body, html_url: "u", ...o });
  assert.deepEqual(decide({ rows: [], comments: [], nowMs: NOW }), { post: false, reason: "no note due", key: "" });
  assert.equal(decide({ rows, comments: [], nowMs: NOW }).post, true, "nothing posted yet");
  assert.equal(decide({ rows, comments: [c()], nowMs: NOW }).post, false, "identical within 24 h: skip");
  assert.equal(decide({ rows, comments: [c({ created_at: at(23.9) })], nowMs: NOW }).post, false);
  assert.equal(decide({ rows, comments: [c({ created_at: at(24) })], nowMs: NOW }).post, true, "24 h on: post again");
  assert.equal(decide({ rows, comments: [c({ user: { login: "someone" } })], nowMs: NOW }).post, true, "only the bot's comment counts");
  assert.equal(decide({ rows: rows.slice(1), comments: [c()], nowMs: NOW }).post, true, "a note re-measured: a new list posts");
  const tomorrowRows = dueList(scanResult, "2026-12-19");
  assert.equal(decide({ rows: tomorrowRows, comments: [c()], nowMs: NOW + 3600_000 }).post, false, "days left moved, list did not: still skipped");
  assert.equal(decide({ rows, comments: [c({ body: "chatter" })], nowMs: NOW }).post, true, "no key: not a duplicate");
});

test("main --apply: reads the Board since 24 h, posts once, then skips the identical list", () => {
  const posted = [];
  const calls = [];
  const gh = (args, input) => {
    calls.push(args.join(" "));
    if (args.includes("POST")) { posted.push({ user: { login: POST_AUTHOR }, created_at: new Date(NOW).toISOString(), body: JSON.parse(input).body }); return "{}"; }
    return JSON.stringify(posted);
  };
  const env = { GITHUB_REPOSITORY: "o/r", BOARD_ISSUE: "1780" };
  const run = () => main(["--apply"], { env, gh, now: () => NOW, scanFn: () => scanResult, log: () => {} });
  assert.equal(run(), 0);
  assert.equal(posted.length, 1);
  assert.equal(calls[0], "api repos/o/r/issues/1780/comments?since=2026-12-17T07:23:00.000Z&per_page=100&page=1", "reads only the last 24 h");
  assert.equal(run(), 0);
  assert.equal(posted.length, 1, "the second run skips");
  assert.equal(main(["--apply"], { env, gh, now: () => NOW, scanFn: () => ({}), log: () => {} }), 0);
  assert.equal(posted.length, 1, "nothing due: no read, no post");
  assert.equal(main(["--apply"], { env: {}, gh, now: () => NOW, scanFn: () => scanResult, log: () => {} }), 2, "no repo or board: usage");
  const failing = () => { throw new Error("HTTP 502"); };
  assert.equal(main(["--apply"], { env, gh: failing, now: () => NOW, scanFn: () => scanResult, log: () => {} }), 1, "a failed read is red");
  assert.equal(main([], { env: {}, gh: failing, now: () => NOW, scanFn: () => scanResult, log: () => {} }), 0, "dry run: no gh call");
});

// tools-gen-docs-01 F7: comments come oldest-first, so on a busy Board the bot's earlier post sits on page 2+.
test("main --apply pages the Board comments until a short page: a duplicate on page 2 still skips", () => {
  const body = renderBody(dueList(scanResult, TODAY), { today: TODAY });
  const chatter = Array.from({ length: 100 }, (_, i) => ({ user: { login: "someone" }, created_at: new Date(NOW - 7200_000).toISOString(), body: `c${i}` }));
  const page2 = [{ user: { login: POST_AUTHOR }, created_at: new Date(NOW - 3600_000).toISOString(), body, html_url: "u" }];
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(" "));
    if (args.includes("POST")) return "{}";
    const page = Number(/&page=(\d+)$/.exec(args.at(-1))?.[1]);
    return JSON.stringify(page === 1 ? chatter : page === 2 ? page2 : []);
  };
  const env = { GITHUB_REPOSITORY: "o/r", BOARD_ISSUE: "1780" };
  assert.equal(main(["--apply"], { env, gh, now: () => NOW, scanFn: () => scanResult, log: () => {} }), 0);
  assert.deepEqual(calls, [1, 2].map((n) => `api repos/o/r/issues/1780/comments?since=2026-12-17T07:23:00.000Z&per_page=100&page=${n}`), "two reads, no POST");
});

test("knowledge-gc.yml expiry-alert: nightly on the deploy branch, independent of the gc PR, posts with issues: write", () => {
  const wf = parseYAML(read(".github/workflows/knowledge-gc.yml"));
  const job = wf.jobs["expiry-alert"];
  assert.ok(job, "the job exists");
  assert.equal(job.needs, undefined, "never waits on the gc job (it skips while a gc PR is open)");
  assert.equal(job.if, "github.ref_name == 'claude/f1-game-project-26h3ng'");
  assert.deepEqual(job.permissions, { contents: "read", issues: "write" });
  const step = job.steps.find((s) => String(s.run || "").includes("remeasure-alert.mjs"));
  assert.equal(step.run.trim(), "node tools/docs/remeasure-alert.mjs --apply");
  assert.equal(step.env.BOARD_ISSUE, "1780");
  assert.equal(job.steps.find((s) => String(s.uses || "").startsWith("actions/checkout@")).with["persist-credentials"], false);
});
