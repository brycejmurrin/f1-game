#!/usr/bin/env node
// pr-line.mjs — one line per PR, in ANY state (open, draft, merged, closed), one REST read each.
// @doc One line per PR in any state (head, draft/ready/merged/closed, mergeable, labels, merged_at), `--files` its paths.
// @skill steward
//
//   node tools/ci/pr-line.mjs 9444 9428            # one `PR #n head=… <state> mergeable=… labels=… — title` line each
//   node tools/ci/pr-line.mjs 9444,9428 --files    # plus each PR's changed files (`+adds -dels path`)
//   node tools/ci/pr-line.mjs 9444 --json          # json keys: { prs: [{ number, head, sha, ref, state, draft, merged, mergedAt, mergeCommit, mergeable, labels, title, watched?, files? }], sentinel?, errors }
//   node tools/ci/pr-line.mjs --sentinel-block scratch/sentinel/watch.txt --session session_…   # the ```sentinel block to post (#10886)
//   node tools/ci/pr-line.mjs --sentinel-block scratch/sentinel/watch.txt --session session_… --publish   # PATCHes this seat's block on #1780, or posts one (gh-post) when it has none
//
// Why (bash-mining 2026-12-08, docs/notes/bash-mining-2026-12-08.md row 1): `gh api pulls/<n> --jq '<hand-written>'`
// was the most repeated read in 40 sessions (120 calls, ~50 distinct jq programs for the same seven fields).
// pr-board.mjs --pr skips a merged or closed PR and ci-watch.mjs --pr also resolves the head's CI; this reads only
// the pull, so "did it merge, at which head, with which labels" is one call for any number of PRs.
// The line is ci-watch's `prLine` (imported, one format), with ` merged=<ISO> as <sha8>` appended on a merged PR.
// An open PR's line ends ` watched=sentinel@<sha8>` (the PR sentinel published it at that head), ` watched=NONE` (a
// published list without it) or ` watched=?` (no list readable): #10886, Bryce 2026-12-10 22:27 PT, "I feel like we are
// missing when some go red by archiving the owner without getting sentinel on it". The list is the newest ```sentinel
// block on the Board (#1780) by a Board login, which the sentinel posts after each change to its subscriptions
// (skill fleet references/sentinel.md §HOW 4c); it is read once per call (the issue, then its last page, then one page before it).
// Read-only but --publish (one PATCH of the seat's Board comment, or one post). Exit: 0 every PR read, 2 usage, 3 at least
// one PR could not be read (the others still print), or --publish could not read the Board or write.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { api, prLine, fetchPr } from "./ci-watch.mjs";
import { makeFlags, CliArgError } from "../lib/cli-args.mjs";
import { main as ghPostMain } from "./gh-post.mjs";
import { withFooter } from "./lib/write-guard.mjs";
import { api as githubApi } from "./github-api.mjs";
import { loadAccount } from "./lib/roles.mjs";

const KNOWN_FLAGS = ["--files", "--json", "--help", "--sentinel-block", "--session", "--publish", "--dry-run", "--account"];
const USAGE = "usage: node tools/ci/pr-line.mjs <n>[,<n>…] [<n>…] [--files] [--json] [--account <key>] | --sentinel-block <watch.txt> --session <session_…> [--account <key>]\n" +
  "  <n>        PR numbers, space or comma separated (a leading # is fine); any state: draft, ready, merged, closed\n" +
  "  --files    also list each PR's changed files (`+adds -dels path`, first 100)\n" +
  "  --json     json keys: { prs: [{ number, head, sha, ref, state, draft, merged, mergedAt, mergeCommit, mergeable, labels, title, watched?, files? }], sentinel?, errors }\n" +
  "  an open PR's line ends watched=sentinel@<sha8> | watched=NONE | watched=? (the newest ```sentinel block on #1780)\n" +
  "  --sentinel-block  print the ```sentinel block for the sentinel's watch file (`#<n> <sha8>` per line), to post on #1780\n" +
  "  --account  <fleet-roles account>: with --sentinel-block, write it as the block's `account:` line; on a read, skip a\n" +
  "             block naming another account (default: APEX_ACCOUNT, else the account APEX_ORCH_ENV is in, else no filter)\n" +
  "  a missing --sentinel-block watch file is exit 2 with nothing printed or published (an empty list is an empty file)\n" +
  "  --publish  with --sentinel-block: PATCH this --session's own block on #1780 (D-089 C4), or post one through gh-post when it has none; add --dry-run to only print it\n" +
  "exit: 0 ok, 2 usage, 3 a PR could not be read";

/** `9444,9428 #9399` → [9444, 9428, 9399] (order kept, duplicates dropped) | null when a token is not a PR number. Pure. */
export function prNumbers(tokens) {
  const out = [];
  for (const t of tokens.flatMap((a) => String(a).split(","))) {
    const s = t.trim().replace(/^#/, "");
    if (!s) continue;
    if (!/^[1-9]\d*$/.test(s)) return null;
    if (!out.includes(Number(s))) out.push(Number(s));
  }
  return out;
}

/** argv minus every `--flag` and the space-form value of each flag in `valueFlags`, so `--session session_abc` never
 *  reads as a PR token (#13120 m1). Pure. */
export function positionals(argv, valueFlags = []) {
  return argv.filter((a, i) => !a.startsWith("--") && !valueFlags.includes(argv[i - 1]));
}

/** The fields sessions asked `--jq` for, from a REST pull. Pure. */
export function prRow(pr) {
  return {
    number: pr.number, head: String(pr.head?.sha || "").slice(0, 8), sha: pr.head?.sha || null, ref: pr.head?.ref || null,
    state: pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "ready",
    draft: !!pr.draft, merged: !!pr.merged_at, mergedAt: pr.merged_at || null, mergeCommit: pr.merged_at ? pr.merge_commit_sha || null : null,
    mergeable: pr.mergeable_state || "unknown", labels: (pr.labels || []).map((l) => l?.name || l).filter(Boolean), title: pr.title || "",
  };
}

/** The text line: ci-watch's prLine, plus the merge time and merge commit on a merged PR. Pure. */
export function line(pr) {
  const base = prLine(pr);
  if (!pr.merged_at) return base;
  const at = ` merged=${pr.merged_at}${pr.merge_commit_sha ? ` as ${String(pr.merge_commit_sha).slice(0, 8)}` : ""}`;
  const i = base.indexOf(" — ");
  return i < 0 ? base + at : base.slice(0, i) + at + base.slice(i);
}

/** The Board issue the sentinel publishes its watch list on, and the logins whose blocks count. */
export const BOARD_ISSUE = 1780;
const BOARD_LOGINS = ["brycejmurrin"];
const FENCE = "```";

/** `#10858 abcd1234` lines (the sentinel's watch.txt) → [[10858, "abcd1234"]], numeric order, a repeat keeps the last.
 *  A line that is not `#<n> [<sha>]` is skipped. Pure. */
export function watchEntries(text) {
  const m = new Map();
  for (const l of String(text || "").split("\n")) {
    const x = l.trim().match(/^#?([1-9]\d*)(?:[\s@]+([0-9a-f]{7,40}))?\b/i);
    if (x) m.set(Number(x[1]), x[2] ? x[2].slice(0, 8).toLowerCase() : "?");
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
}

/** The ```sentinel block the sentinel posts on #1780 after each (un)subscribe. Pure. */
export function sentinelBlock(entries, { session, at, account = "" }) {
  const watch = entries.map(([n, sha]) => `#${n}@${sha}`).join(" ") || "none";
  return `${FENCE}sentinel\nsession: ${session}\n${account ? `account: ${account}\n` : ""}at: ${at}\nwatch: ${watch}\n${FENCE}`;
}

/** A comment body's ```sentinel block → { session, at, account, watch: Map<n, sha8> } | null (no block, or no watch:
 *  line); `account` is null on a block that names none. Pure. */
export function parseSentinelBlock(body) {
  const b = String(body || "").match(/```sentinel[^\n]*\n([\s\S]*?)```/);
  if (!b) return null;
  const field = (k) => (b[1].match(new RegExp(`^${k}:[ \\t]*(.*)$`, "m")) || [])[1]?.trim() ?? null;
  const w = field("watch");
  if (w === null) return null;
  const watch = new Map(w === "none" ? [] : watchEntries(w.split(/\s+/).join("\n")));
  return { session: field("session") || "?", at: field("at") || "?", account: field("account") || null, watch };
}

/** The newest trusted block among Board comments (ascending id order, as GitHub returns them). `account` (#15012
 *  R40): each Claude account runs its own sentinel, and the other account's newer block lists none of this one's PRs
 *  (a false `watched=NONE`), so a block that names a different `account:` is skipped; a block that names none (a seat
 *  launched before the line existed) still counts. Pure. */
export function newestSentinel(comments, { account = "" } = {}) {
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i], login = c?.user?.login;
    // Stricter than roles.mjs trustedAuthor (a missing login = the caller's own file): these comments come off the
    // live API, which sends `ghost` for a deleted user, so a null user is a hand-built payload and is skipped (#13120 m2).
    if (!BOARD_LOGINS.includes(login)) continue;
    const s = parseSentinelBlock(c?.body);
    if (s && account && s.account && s.account !== account) continue;
    if (s) return s;
  }
  return null;
}

/** The account whose ```sentinel blocks a read takes (#15012 R40): `--account`, else the one the environment NAMES
 *  (APEX_ACCOUNT, or APEX_ORCH_ENV: an orchestrator's own id). "" (no filter) when only the file's default would
 *  apply: a worker's environment names no account, and guessing the default would hide the other account's sentinel
 *  from it. Throws on an account fleet-roles.json does not hold. */
export function readerAccount(account = "", env = process.env) {
  let a;
  try { a = loadAccount(undefined, { account, env }); } catch (e) { if (account || env.APEX_ACCOUNT) throw e; return ""; }
  return a.why === "default" || a.why === "flat" ? "" : a.key || "";
}

/** The published watch list: the Board's comment count, then its last page and one page before it. Never throws. */
export function fetchSentinel(request = api, { account = "" } = {}) {
  const issue = request(`issues/${BOARD_ISSUE}`);
  const count = issue?.json?.comments;
  if (issue?.error || !Number.isSafeInteger(count)) return { error: `#${BOARD_ISSUE}: ${issue?.error || "no comment count"}` };
  const last = Math.max(1, Math.ceil(count / 100));
  for (const page of [last, last - 1].filter((p) => p >= 1)) {
    const r = request(`issues/${BOARD_ISSUE}/comments?per_page=100&page=${page}`);
    if (r?.error || !Array.isArray(r?.json)) return { error: `#${BOARD_ISSUE} comments page ${page}: ${r?.error || "no list"}` };
    const s = newestSentinel(r.json, { account });
    if (s) return { sentinel: s };
  }
  return { error: `no \`\`\`sentinel block${account ? ` of account ${account}` : ""} in the newest 200 comments of #${BOARD_ISSUE}` };
}

/** `sentinel@<sha8>` | `NONE` (a list without the PR) | `?` (no list read). Pure. */
export function watchState(n, sentinel) {
  if (!sentinel) return "?";
  return sentinel.watch.has(n) ? `sentinel@${sentinel.watch.get(n)}` : "NONE";
}

/** `line` with ` watched=<state>` before the title. Pure. */
export function withWatch(text, state) {
  const i = text.indexOf(" — "), w = ` watched=${state}`;
  return i < 0 ? text + w : text.slice(0, i) + w + text.slice(i);
}

/** Most Board comment pages of 100 findSeatComment walks (#16364: a two-page tail posted a duplicate seat). */
export const SEAT_COMMENT_PAGES = 50;

/** This seat's own ```sentinel comment on the Board (D-089 C4: a seat keeps ONE and PATCHes it): the newest trusted
 *  comment whose block names `session`, walking pages newest-first. → { id } | { id: null } (none: post one) |
 *  { error } (unread or truncated: write nothing, never a duplicate). Never throws. */
export function findSeatComment(session, request = api) {
  const issue = request(`issues/${BOARD_ISSUE}`);
  const count = issue?.json?.comments;
  if (issue?.error || !Number.isSafeInteger(count)) return { error: `#${BOARD_ISSUE}: ${issue?.error || "no comment count"}` };
  const last = Math.max(1, Math.ceil(count / 100));
  const first = Math.max(1, last - SEAT_COMMENT_PAGES + 1);
  for (let page = last; page >= first; page--) {
    const r = request(`issues/${BOARD_ISSUE}/comments?per_page=100&page=${page}`);
    if (r?.error || !Array.isArray(r?.json)) return { error: `#${BOARD_ISSUE} comments page ${page}: ${r?.error || "no list"}` };
    for (let i = r.json.length - 1; i >= 0; i--) {
      const c = r.json[i];
      if (BOARD_LOGINS.includes(c?.user?.login) && parseSentinelBlock(c?.body)?.session === session && c.id) return { id: c.id };
    }
  }
  if (first > 1) return { error: `#${BOARD_ISSUE}: seat comment unread past page ${first} (${count} comments)` };
  return { id: null };
}

function blockMain(F, { log, read, now, post, request, patch }) {
  const file = F.flag("--sentinel-block"), session = F.flag("--session");
  if (!file || !/^(?:session|cse)_[A-Za-z0-9]{6,}$/.test(session || "")) { log(`--sentinel-block needs a watch file and --session <session_…>\n${USAGE}`); return 2; }
  let text;
  // #15012 R38: a missing watch file is not an empty list. HOW 1 creates it (`touch`), so its absence means a wrong
  // path or a fresh container, and publishing `watch: none` at exit 0 told every reader the seat watches nothing.
  try { text = read(file); } catch (e) {
    log(e.code === "ENOENT" ? `${file}: no such watch file, nothing printed or published (an empty list is an EMPTY file: mkdir -p scratch/sentinel && touch scratch/sentinel/watch.txt)` : `${file}: ${e.message}`);
    return 2;
  }
  const account = F.flag("--account") || "";
  if (account && !/^[a-z0-9][a-z0-9-]*$/i.test(account)) { log(`--account wants a fleet-roles account key (got ${account})\n${USAGE}`); return 2; }
  const block = sentinelBlock(watchEntries(text), { session, at: now().toISOString().slice(0, 16) + "Z", account });
  if (!F.has("--publish")) { log(block); return 0; }
  // --publish PATCHes this seat's existing block (D-089 C4: 390 sentinel blocks were 82% of #1780 in 48 h, #13344);
  // only a seat with no comment yet posts one.
  const seat = findSeatComment(session, request);
  if (seat.error) { log(`--publish: could not read the Board, nothing written (a new post could duplicate the seat's block): ${seat.error}`); return 3; }
  if (seat.id) {
    const body = withFooter(block);
    if (F.has("--dry-run")) { log(`pr-line --dry-run: would PATCH #${BOARD_ISSUE} comment ${seat.id}:\n${body}`); return 0; }
    const r = (patch || ((id, b) => githubApi(`issues/comments/${id}`, { method: "PATCH", body: { body: b } })))(seat.id, body);
    if (r?.error) { log(`--publish: PATCH comment ${seat.id} failed: ${r.error}`); return 3; }
    log(r?.json?.html_url || `patched #${BOARD_ISSUE} comment ${seat.id}`);
    return 0;
  }
  // No block of this seat's yet (skill-creator review 2026-12-12, PR sentinel finding 1: a `> scratch/sentinel/block.md`
  // redirect failed in a fresh container): hand the block to gh-post's main on stdin.
  return ghPostMain(["--issue", String(BOARD_ISSUE), ...(F.has("--dry-run") ? ["--dry-run"] : [])],
    { stdin: () => block, log, ...(post ? { post } : {}) });
}

export function main(argv, { log = console.log, request = api, read = (f) => readFileSync(f, "utf8"), now = () => new Date(), post = null, patch = null, env = process.env } = {}) {
  let F;
  try { F = makeFlags(argv, KNOWN_FLAGS); } catch (e) { if (!(e instanceof CliArgError)) throw e; log(`${e.message}\n${USAGE}`); return 2; }
  if (F.has("--help")) { log(USAGE); return 0; }
  if (F.has("--sentinel-block")) return blockMain(F, { log, read, now, post, request, patch });
  for (const f of ["--session", "--publish", "--dry-run"]) if (F.has(f)) { log(`${f} needs --sentinel-block\n${USAGE}`); return 2; }
  let account;
  try { account = readerAccount(F.flag("--account") || "", env); } catch (e) { log(`${e.message}\n${USAGE}`); return 2; }
  const nums = prNumbers(positionals(argv, ["--session", "--account"]));
  if (!nums || !nums.length) { log(`${nums ? "no PR number given" : "a PR number is digits (9444, #9444 or 9444,9428)"}\n${USAGE}`); return 2; }
  const prs = [], errors = [], text = [];
  let board = null; // read once, on the first open PR: a merged or closed PR needs no watch
  for (const n of nums) {
    const r = fetchPr(n, request);
    if (r.error) { errors.push(r.error); text.push(`PR #${n} unreadable — ${r.error}`); continue; }
    const row = prRow(r.pr);
    if (row.state === "ready" || row.state === "draft") {
      board ||= fetchSentinel(request, { account });
      row.watched = watchState(n, board.sentinel);
      text.push(withWatch(line(r.pr), row.watched));
    } else text.push(line(r.pr));
    if (F.has("--files")) {
      const f = request(`pulls/${n}/files?per_page=100`);
      if (f?.error || !Array.isArray(f?.json)) { errors.push(`PR #${n} files: ${f?.error || "no list"}`); text.push(`  files unreadable — ${f?.error || "no list"}`); }
      else {
        row.files = f.json.map((x) => ({ file: x.filename, status: x.status, additions: x.additions, deletions: x.deletions }));
        for (const x of row.files) text.push(`  +${x.additions} -${x.deletions} ${x.file}${x.status === "modified" ? "" : ` (${x.status})`}`);
        if (r.pr.changed_files > row.files.length) text.push(`  … ${r.pr.changed_files - row.files.length} more (the first 100 shown)`);
      }
    }
    prs.push(row);
  }
  const sentinel = board?.sentinel ? { session: board.sentinel.session, at: board.sentinel.at, watch: [...board.sentinel.watch.keys()] } : undefined;
  if (F.has("--json")) log(JSON.stringify({ prs, ...(board ? { sentinel: sentinel || null } : {}), errors }, null, 1));
  else {
    text.forEach((l) => log(l));
    if (board?.error) log(`watched=? — ${board.error}`);
    else if (sentinel) log(`sentinel ${sentinel.session} at ${sentinel.at} (#${BOARD_ISSUE}): ${sentinel.watch.length} watched`);
  }
  return errors.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
