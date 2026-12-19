#!/usr/bin/env node
// @doc Note-expiry alert: notes due for re-measure within REMEASURE_WARN_DAYS or overdue → one Board comment per 24 h.
// @skill slim-bloat
//
//   node tools/docs/remeasure-alert.mjs            # print the due list and the decision (writes nothing)
//   node tools/docs/remeasure-alert.mjs --apply    # and post it on the Board issue (knowledge-gc.yml, job expiry-alert)
//
// WHY (2026-12-18). knowledge-gc.mjs scan() already lists remeasureSoon, but only as a ::warning:: in CI logs nobody
// reads; when a note's Re-measure-by date passes, every train touching docs/notes/ goes red (three notes did it on the
// night of 2026-12-17). This posts the list where the orchestrator looks: one `note-expiry:` comment on the Board.
//
// The list is judged against the wall clock (today, UTC), not the deploy base: the tip's next merge moves its base
// to today, so the wall clock is when the trains start failing. A note is listed when its date is at most
// REMEASURE_WARN_DAYS ahead or already past. DE-DUP: the comment carries a key (each `path@date`, sorted); the post is
// skipped when a comment by the posting bot with the same key was made in the last 24 h. Days-left is not in the key,
// so the same list on the next day posts again (a daily reminder), while a retried or re-dispatched run does not.
//
// Env (--apply): GITHUB_REPOSITORY, BOARD_ISSUE, GH_TOKEN (issues: write). Exit: 0 posted, skipped or nothing due;
// 1 a GitHub read or write failed; 2 usage.
import { ghExec } from "../lib/gh-cli.mjs";
import { isMain } from "../lib/is-main.mjs";
import { exitIfHelp, makeFlags } from "../lib/cli-args.mjs";
import { scan, REMEASURE_WARN_DAYS } from "./knowledge-gc.mjs";

export const DAY_MS = 864e5;
export const DEDUP_MS = 24 * 3600_000;
export const POST_AUTHOR = "github-actions[bot]";
export const HEAD = "note-expiry:";
export const KEY_RE = /<!-- note-expiry-key: ([^>]*?) -->/;

/**
 * The due list from a scan() result: overdue and remeasureSoon notes, each with its whole days left (negative when
 * overdue), soonest first, then by path. Pure.
 * @param {{ overdue?: any[], remeasureSoon?: any[] }} r
 * @param {string} today YYYY-MM-DD
 * @returns {{ file: string, remeasure: string, daysLeft: number }[]}
 */
export function dueList(r, today) {
  const t = Date.parse(today);
  const seen = new Map();
  for (const n of [...(r.overdue || []), ...(r.remeasureSoon || [])]) {
    if (!n?.remeasure || seen.has(n.file)) continue;
    seen.set(n.file, { file: n.file, remeasure: n.remeasure, daysLeft: Math.round((Date.parse(n.remeasure) - t) / DAY_MS) });
  }
  return [...seen.values()].sort((a, b) => a.daysLeft - b.daysLeft || a.file.localeCompare(b.file));
}

/** The de-dup key: each `path@date`, sorted, `;`-joined. Days-left is left out on purpose (see the header). Pure. */
export const listKey = (rows) => rows.map((x) => `${x.file}@${x.remeasure}`).sort().join(";");

const left = (d) => (d < 0 ? `${-d} d overdue` : d === 0 ? "due today" : `${d} d left`);

/** The Board comment for `rows` (non-empty). Pure. */
export function renderBody(rows, { today, warnDays = REMEASURE_WARN_DAYS, runUrl = "" } = {}) {
  const overdue = rows.filter((x) => x.daysLeft < 0).length;
  return [
    `${HEAD} ${rows.length} measurement note(s) due within ${warnDays} days${overdue ? ` (${overdue} overdue)` : ""} as of ${today} UTC`,
    "",
    "Once a note's Re-measure-by date passes, every train touching `docs/notes/` goes red. Re-measure and move the date, or archive the note, in a PR that lands before then.",
    "",
    "| note | Re-measure-by | days |",
    "|---|---|---|",
    ...rows.map((x) => `| \`${x.file}\` | ${x.remeasure} | ${left(x.daysLeft)} |`),
    "",
    `Posted by tools/docs/remeasure-alert.mjs (.github/workflows/knowledge-gc.yml)${runUrl ? `, run ${runUrl}` : ""}. The same list posts at most once per 24 h.`,
    `<!-- note-expiry-key: ${listKey(rows)} -->`,
  ].join("\n");
}

/**
 * Post or skip. `comments` are the Board comments (any order); only `author`'s comments within `windowMs` of `nowMs`
 * whose key equals this list's key suppress the post. Pure.
 * @returns {{ post: boolean, reason: string, key: string }}
 */
export function decide({ rows, comments = [], nowMs, author = POST_AUTHOR, windowMs = DEDUP_MS }) {
  if (!rows.length) return { post: false, reason: "no note due", key: "" };
  const key = listKey(rows);
  const dup = comments.find((c) => c?.user?.login === author
    && nowMs - Date.parse(c.created_at) < windowMs
    && KEY_RE.exec(String(c.body || ""))?.[1] === key);
  return dup ? { post: false, reason: `the same list was posted ${dup.html_url || `at ${dup.created_at}`} (within 24 h)`, key }
    : { post: true, reason: `${rows.length} note(s) due; no identical list in the last 24 h`, key };
}

const ghCli = (args, input) => ghExec(args, { input, stdio: ["pipe", "pipe", "inherit"], maxBuffer: 32 << 20 });

/** The CLI. `gh`, `now`, `scanFn` and `log` are injectable for tests. */
export function main(argv, { env = process.env, gh = ghCli, now = Date.now, scanFn = scan, log = console.log } = {}) {
  exitIfHelp(argv, "usage: node tools/docs/remeasure-alert.mjs [--apply]\n  Lists notes due for re-measure; --apply posts ONE Board comment (skipped when the same list was posted within 24 h).");
  const flags = makeFlags(argv, ["--apply"]);
  const nowMs = now();
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const rows = dueList(scanFn({ today, remeasureAsOf: today }), today);
  for (const x of rows) log(`  ${x.file} (${x.remeasure}, ${left(x.daysLeft)})`);
  if (!flags.has("--apply")) { log(`= remeasure-alert ${rows.length} due (dry run; --apply posts)`); return 0; }
  if (!rows.length) { log("= remeasure-alert nothing due"); return 0; }
  const { GITHUB_REPOSITORY: repo = "", BOARD_ISSUE: board = "", GITHUB_SERVER_URL: server = "", GITHUB_RUN_ID: runId = "" } = env;
  if (!repo || !/^\d+$/.test(board)) { log("::error::remeasure-alert: GITHUB_REPOSITORY and BOARD_ISSUE are required"); return 2; }
  const since = new Date(nowMs - DEDUP_MS).toISOString();
  // Every page until a short one: comments come oldest-first, so the newest post can sit past page 1.
  const comments = [];
  try {
    for (let page = 1; ; page++) {
      if (page > 50) throw new Error("more than 50 full pages in 24 h; refusing to judge a truncated list");
      const rows = JSON.parse(gh(["api", `repos/${repo}/issues/${board}/comments?since=${since}&per_page=100&page=${page}`]) || "[]");
      comments.push(...rows);
      if (rows.length < 100) break;
    }
  } catch (e) { log(`::error::remeasure-alert: reading the Board comments failed: ${e.message}`); return 1; }
  const d = decide({ rows, comments, nowMs });
  log(`= remeasure-alert ${d.post ? "post" : "skip"}: ${d.reason}`);
  if (!d.post) return 0;
  const runUrl = server && runId ? `${server}/${repo}/actions/runs/${runId}` : "";
  try {
    gh(["api", "-X", "POST", `repos/${repo}/issues/${board}/comments`, "--input", "-"],
      JSON.stringify({ body: renderBody(rows, { today, runUrl }) }));
  } catch (e) { log(`::error::remeasure-alert: posting the Board comment failed: ${e.message}`); return 1; }
  log(`= remeasure-alert posted on #${board}`);
  return 0;
}

if (isMain(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`remeasure-alert: ${e.message}`); process.exitCode = 2; }
}
