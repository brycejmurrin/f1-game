#!/usr/bin/env node
// sentinel-reconcile.mjs — the PR sentinel's one reconcile route: one line per watched PR, GET-only.
// @doc PR sentinel reconcile: one line per PR (head, state, labels, CI verdict, merged_at) from one pull GET + ci-watch.
// @skill fleet
//
//   node tools/ci/sentinel-reconcile.mjs 10198 10211          # one `PR #n head=… <state> labels=… ci=<verdict> merged=…` line each
//   node tools/ci/sentinel-reconcile.mjs --watch-file scratch/sentinel/watch.txt   # the PR numbers in that file (`#n` tokens)
//   node tools/ci/sentinel-reconcile.mjs --board scratch/sentinel/board.json --watch-file scratch/sentinel/watch.txt --drafts scratch/sentinel/drafts.txt   # act per row
//   node tools/ci/sentinel-reconcile.mjs --watch-file scratch/sentinel/watch.txt --force   # WATCH/UNWATCH or safety net: past the 20-min floor
//   node tools/ci/sentinel-reconcile.mjs 10198 --json        # { rows: [{ number, head, sha, state, draft, labels, ci, ciLine, merged, mergedAt, report }], errors }
//   node tools/ci/sentinel-reconcile.mjs --merged-since 3h --watch-file scratch/sentinel/watch.txt   # HOW 3: ONE closed-PR list read, a `SENTINEL #n merged` line per watched PR
//
// Why (#10549, fleet transcript review 2026-12-10 finding 3): 11 of 19 sentinel Bash calls were hand
// `for … gh api pulls/N` loops. This reads each pull ONCE (ci-watch's fetchPr) and, for an open PR only, its CI
// through ci-watch's own `--once` path (watchSha: the trigger floor, the newest run per workflow, the tier's
// aggregator), so the verdict word is the one `ci-watch.mjs --pr <n> --once` prints. A merged or closed PR reads no
// CI (`ci=-`). Failed jobs' annotations and logs are NOT read here: a red goes to ci-red-triage (skill fleet references/sentinel.md HOW 2b).
// Cadence (2026-12-08: reconciling on every wake took a sentinel to 188k of 300k tokens in 67 min): a --watch-file
// run stamps `last-reconcile` beside the watch file and, within 20 min of the last stamp, prints `skip: last <ISO> …`
// and reads nothing; --force (a WATCH/UNWATCH or the safety-net wake) reads anyway. The stamp is its one write, made
// only when every read succeeded.
// R10 C9 (#13426): a merged or closed row also prints its ready-to-send `SENTINEL #<n> merged|closed — <url>` report
// line (merged_at and any Hand-off `after-merge:` task included), and --merged-since reads pr-board's ONE closed-PR
// list for several merges: sentinel 2 still made 8 hand `gh api pulls/<n> --jq .merged_at` GETs for HOW 3. A --board
// file that is empty or holds no `rows` list is a named `= board-empty` error (exit 3), never a bare JSON parse error:
// sentinel 1's handover reconcile failed on an empty pr-board output.
// #13550: an open PR also reads its head's COMBINED commit status (`commits/<sha>/status`, paginated): ci-watch reads
// check-runs only, so a refused `gate` status (#13522: ratchets + retest-broad) never read RED. Each status in
// `failure`/`error` prints `RED #<n> · <context> · <description>` under the PR line; `pending` is no red. The read
// stays here, not in ci-watch.mjs, so nothing in the merge-gate's import closure changes.
// Read-only on GitHub. Exit: 0 every PR read or a skip, 2 usage, 3 at least one PR or its CI could not be read (the others still print),
// or a --board file that is empty or was made without --sessions.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { api, fetchPr, triggerFloor, watchSha, latestPerWorkflow } from "./ci-watch.mjs";
import { urlFor } from "./github-api.mjs";
import { batchGet } from "../lib/pr-snapshot.mjs";
import { prNumbers, positionals } from "./pr-line.mjs";
import { mergedSince, parseSince } from "./pr-board.mjs";
import { handoffField } from "./lib/lease.mjs";
import { makeFlags, CliArgError } from "../lib/cli-args.mjs";

const KNOWN_FLAGS = ["--watch-file", "--json", "--help", "--board", "--drafts", "--force", "--merged-since"];
const USAGE = "usage: node tools/ci/sentinel-reconcile.mjs [<n>[,<n>…] …] [--watch-file <file> [--force]] [--json]\n" +
  "  <n>            PR numbers, space or comma separated (a leading # is fine)\n" +
  "  --watch-file   also every `#<n>` / bare number in that file (the sentinel's scratch/sentinel/watch.txt); stamps\n" +
  "                 last-reconcile beside it; within 20 min of the last stamp prints `skip: last <ISO>`, reads nothing\n" +
  "  --force        with --watch-file: read inside the 20-min floor (a WATCH/UNWATCH message or the safety-net wake)\n" +
  "  --board        pr-board --json --sessions output: one act per row (SUBSCRIBE, LIST, UNWATCH, REPORT-DRAFT, FORWARD) vs --watch-file; reads no API;\n" +
  "                 each line leads with its act, and the line to send follows `send:` (--json: act and line apart)\n" +
  "  --drafts       with --board: the file of `#<n> <sha8>` draft heads and `#<n> orch` forwards already sent (scratch/sentinel/drafts.txt)\n" +
  "  --merged-since <ISO|30m|3h|2d>  with --watch-file: ONE pr-board closed-PR list read; a `SENTINEL #<n> merged` line per watched PR merged since T\n" +
  "  --json         { rows: [{ number, head, sha, state, draft, labels, ci, ciLine, statusReds, merged, mergedAt, report }], errors }\n" +
  "exit: 0 ok or skip, 2 usage, 3 a PR or its CI could not be read, or the --board file is empty or made without --sessions";

/** PR numbers named in a watch-list file's text: each `#123` on a line; a line with no `#<n>` gives its bare numbers.
 *  A bare token beside a `#<n>` is that PR's sha8 (`#11850 37505029`), never a PR: an all-digit sha8 read as a PR
 *  number gave a false "unreadable" row (#11894 m3). Order kept, repeats dropped; `#` comments to end of line are
 *  skipped when the `#` is followed by a space. Pure. */
export function watchFileNumbers(text) {
  const out = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const lineText = raw.replace(/(^|\s)# .*$/, "");
    const hashed = [...lineText.matchAll(/(?:^|[\s,])#([1-9]\d*)\b/g)];
    const found = hashed.length ? hashed : [...lineText.matchAll(/(?:^|[\s,])([1-9]\d*)\b/g)];
    for (const m of found) if (!out.includes(Number(m[1]))) out.push(Number(m[1]));
  }
  return out;
}

/** A new row's act: a sign-up only for a train or a running CI (skill fleet references/sentinel.md §Scope). */
const listAct = (r) => (/^train\//.test(String(r.branch || "")) || r.ci === "queued" || r.ci === "in_progress" ? "SUBSCRIBE" : "LIST");

/** reconcile.md step 4 over pr-board rows: one act per row. `watched` = Set of PR numbers in watch.txt; `sent` = Set of
 *  `<n> <sha8>` draft heads already reported and `<n> orch` PRs already forwarded. An unwatched
 *  `ownerless: true` row is SUBSCRIBE (list it and subscribe) when it is a train/ PR or its CI runs, else LIST (into
 *  watch.txt only: the published list still covers it, #16030 R3); UNWATCH a watched `ownerless: false` row (hand
 *  back to its owner); REPORT-DRAFT an `ownerlessDraft` row once per head; FORWARD a `needsOrch` row (the `needs-orchestrator` label) once per PR, beside
 *  any other act, so a cross-host ask reaches the orchestrator inside 15 min (#12309 item 5). A null `ownerless` is
 *  left as it is. The board is the sentinel's scope: a PR it holds is listed whatever a predecessor carried (#12309).
 *  Pure. (skill-creator review 2026-12-12, PR sentinel finding 10) */
export function boardActs(rows, watched = new Set(), sent = new Set()) {
  const acts = [];
  for (const r of rows || []) {
    const sha8 = String(r.sha || "").slice(0, 8);
    if (r.needsOrch && !sent.has(`${r.number} orch`)) acts.push({ act: "FORWARD", number: r.number, sha8,
      line: `SENTINEL #${r.number} ${sha8}: needs-orchestrator — ack within 15 min (orchestrator-ack: <request-id>)` });
    if (r.ownerlessDraft) {
      if (!sent.has(`${r.number} ${sha8}`)) acts.push({ act: "REPORT-DRAFT", number: r.number, sha8,
        line: `SENTINEL #${r.number} ${sha8}: ownerless draft (owner ${r.ownerlessDraft}) ci=${r.ci || "?"}` });
    } else if (r.ownerless === true && !watched.has(r.number)) acts.push({ act: listAct(r), number: r.number, sha8, line: `${listAct(r)} #${r.number} ${sha8} ci=${r.ci || "?"}` });
    else if (r.ownerless === false && watched.has(r.number)) acts.push({ act: "UNWATCH", number: r.number, sha8, line: `SENTINEL #${r.number} handed to ${r.owner || "?"}` });
  }
  return acts;
}

/** The printed form of one boardActs act (#15012 R37): the act name leads every line, and a line to send follows
 *  `send:`. Only the SUBSCRIBE (now also LIST) line named its act, so an `UNWATCH` printed as its bare `SENTINEL #n handed to …` send
 *  and the unsubscribe it stands for was never named. Pure. */
export function actLine(a) {
  if (a.act === "SUBSCRIBE" || a.act === "LIST") return a.line;
  return `${a.act} #${a.number} → ${a.act === "UNWATCH" ? "unsubscribe, then send" : "send"}: ${a.line}`;
}

/** `#<n> <sha8>` and `#<n> orch` lines → Set of `<n> <sha8>` / `<n> orch`. Pure. */
export const sentDrafts = (text) => new Set(String(text || "").split("\n").map((l) => /^#?(\d+)\s+(orch\b|[0-9a-f]{7,40})/i.exec(l.trim()))
  .filter(Boolean).map((m) => `${m[1]} ${/^orch$/i.test(m[2]) ? "orch" : m[2].slice(0, 8).toLowerCase()}`));

/** Why a saved pr-board --json output cannot be reconciled ("empty", "not JSON", "no rows list"), or null. Pure. */
export function boardEmpty(text) {
  if (!String(text || "").trim()) return "empty (pr-board printed nothing)";
  let b;
  try { b = JSON.parse(text); } catch { return "not JSON"; }
  return b && Array.isArray(b.rows) ? null : "no rows list";
}

/** Why a board cannot judge owners, or null: pr-board writes `ownerGone` on every row only with --sessions, and without
 *  it an archived lease holder reads as live (#13890 R1). An empty board has no owner to misread. Pure. */
export function boardNoSessions(rows) {
  const n = rows.filter((r) => !Object.hasOwn(r || {}, "ownerGone")).length;
  return n ? `${n} of ${rows.length} rows carry no ownerGone (made without --sessions)` : null;
}

/** The HOW 3 report line for a merged or closed pull, ready to send; null for an open one. Pure. */
export function reportLine(pr) {
  if (!pr || (pr.state !== "closed" && !pr.merged_at)) return null;
  const url = pr.html_url || `https://github.com/brycejmurrin/f1-game/pull/${pr.number}`;
  if (!pr.merged_at) return `SENTINEL #${pr.number} closed — ${url}`;
  const after = handoffField(pr.body || "", "after-merge");
  return `SENTINEL #${pr.number} merged — ${url} merged_at=${pr.merged_at}${after ? ` after-merge: ${after}` : ""}`;
}

/** --merged-since over the watch list: the `SENTINEL #n merged` line of each watched PR in pr-board's merged list. Pure. */
export const mergedReports = (prs, watched) => (prs || []).filter((p) => watched.has(p.number))
  .map((p) => `SENTINEL #${p.number} merged — ${p.url || `https://github.com/brycejmurrin/f1-game/pull/${p.number}`} merged_at=${p.mergedAt}`);

function mergedMain(F, { log, readFile, request }) {
  const since = parseSince(F.flag("--merged-since")), wf = F.flag("--watch-file");
  if (!since) { log(`--merged-since needs an ISO time or 30m / 3h / 2d\n${USAGE}`); return 2; }
  if (!wf) { log(`--merged-since reads the watched PRs: add --watch-file <file>\n${USAGE}`); return 2; }
  let watched;
  try { watched = new Set(watchFileNumbers(readFile(wf))); } catch (e) { log(`--watch-file ${wf}: ${e.code || e.message}\n${USAGE}`); return 2; }
  const m = mergedSince(since, { request });
  if (m.error) { log(`= merged unknown — ${m.error}`); return 3; }
  const lines = mergedReports(m.prs, watched);
  if (F.has("--json")) log(JSON.stringify({ since, lines, capped: m.capped || null }, null, 1));
  else { lines.forEach((l) => log(l)); log(`= merged ${lines.length} watched of ${m.prs.length} since ${since}${m.capped ? ` (stopped at the ${m.capped}-page cap)` : ""}`); }
  return 0;
}

function boardMain(F, { log, readFile }) {
  let board, watched = new Set(), sent = new Set();
  let text;
  try { text = readFile(F.flag("--board")); } catch (e) { log(`--board ${F.flag("--board")}: ${e.code || e.message}\n${USAGE}`); return 2; }
  const empty = boardEmpty(text);
  if (empty) { log(`= board-empty — ${F.flag("--board")}: ${empty}; re-run pr-board --json --sessions <page> (read its stderr) before acting, never act on no board`); return 3; }
  board = JSON.parse(text);
  const blind = boardNoSessions(board.rows);
  if (blind) { log(`= board-no-sessions — ${F.flag("--board")}: ${blind}; a dead owner would read as live: save list_sessions and re-run pr-board --json --sessions <page>`); return 3; }
  const wf = F.flag("--watch-file"), df = F.flag("--drafts");
  try { if (wf) watched = new Set(watchFileNumbers(readFile(wf))); } catch (e) { if (e.code !== "ENOENT") { log(`--watch-file ${wf}: ${e.code || e.message}`); return 2; } }
  try { if (df) sent = sentDrafts(readFile(df)); } catch (e) { if (e.code !== "ENOENT") { log(`--drafts ${df}: ${e.code || e.message}`); return 2; } }
  const acts = boardActs(board.rows, watched, sent);
  if (F.has("--json")) log(JSON.stringify({ acts }, null, 1));
  else { acts.forEach((a) => log(actLine(a))); log(`= board ${acts.length} act(s) over ${(board.rows || []).length} rows, ${watched.size} watched`); }
  return 0;
}

export const RECONCILE_FLOOR_MS = 20 * 60 * 1000;

/** The stamp beside the watch file (scratch/sentinel/watch.txt → scratch/sentinel/last-reconcile). Pure. */
export const stampPath = (watchFile) => path.join(path.dirname(watchFile), "last-reconcile");

/** The stamp's ISO time when it is under the floor before `now`, else null (none, unparseable, older or future). Pure. */
export function recentStamp(text, now) {
  const t = Date.parse(String(text || "").trim());
  return Number.isFinite(t) && now - t >= 0 && now - t < RECONCILE_FLOOR_MS ? new Date(t).toISOString() : null;
}

const writeStamp = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

/** `= ci passed (…) sha=…` → "passed"; `= ci none-yet — …` → "none-yet"; no `= ci` line → "unknown". Pure. */
export function ciWord(ciLine) {
  const m = /^= ci ([a-z-]+)/.exec(String(ciLine || ""));
  return m ? m[1] : "unknown";
}

/** The failed commit statuses of a combined-status payload (`commits/<sha>/status`): each `failure` or `error`
 *  entry as { context, state, description }; `pending` and `success` are no red. Pure. (#13550) */
export function statusReds(combined) {
  return (combined?.statuses || []).filter((s) => s && (s.state === "failure" || s.state === "error"))
    .map((s) => ({ context: s.context || "?", state: s.state, description: String(s.description || "").trim() || s.state }));
}

/** `RED #<n> · <context> · <description>` for one failed status. Pure. */
export const statusRedLine = (n, r) => `RED #${n} · ${r.context} · ${r.description}`;

/** Keep the prefetched first URL and GitHub's default 30 contexts per page. Only report a complete read. */
export function statusFor(sha, request = api) {
  const url = `commits/${sha}/status`, pageSize = 30, maxPages = 10;
  const reds = [], contexts = new Set();
  let total, failed;
  for (let page = 1; page <= maxPages; page++) {
    const r = request(page === 1 ? url : `${url}?page=${page}`);
    const prefix = page === 1 ? "commit status: " : `commit status: page ${page}: `;
    if (r?.error) return { error: prefix + r.error };
    const { statuses, total_count: count } = r?.json || {};
    if (!Array.isArray(statuses)) return { error: prefix + "missing statuses" };
    if (page === 1) {
      if (count == null && statuses.length >= pageSize) return { error: prefix + "missing status count" };
      total = count ?? statuses.length;
      failed = r.json.state === "failure";
    }
    const remaining = total - (page - 1) * pageSize;
    if (!Number.isSafeInteger(total) || (count != null && count !== total) || statuses.length !== Math.min(pageSize, remaining))
      return { error: prefix + "incomplete or inconsistent status list" };
    for (const s of statuses) {
      if (!s?.context || contexts.has(s.context)) return { error: prefix + "missing or repeated status context" };
      contexts.add(s.context);
    }
    reds.push(...statusReds(r.json));
    if (remaining <= pageSize) {
      if (failed && !reds.length) return { error: prefix + "combined failure without a failed context" };
      return { reds };
    }
  }
  return { error: `commit status: incomplete after ${maxPages} pages` };
}

/** The row and the text line for one pull, its CI line (null for a closed or merged PR) and its failed commit
 *  statuses (null when not read). Pure. */
export function row(pr, ciLine, reds = null) {
  const labels = (pr.labels || []).map((l) => l?.name || l).filter(Boolean);
  const state = pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "ready";
  const ci = ciLine == null ? "-" : ciWord(ciLine);
  const r = { number: pr.number, head: String(pr.head?.sha || "").slice(0, 8), sha: pr.head?.sha || null, state, draft: !!pr.draft,
    labels, ci, ciLine: ciLine ?? null, statusReds: reds, merged: !!pr.merged_at, mergedAt: pr.merged_at || null, report: reportLine(pr) };
  const redText = (reds || []).map((x) => `\n${statusRedLine(r.number, x)}`).join("");
  const text = `PR #${r.number} head=${r.head} ${state} labels=${labels.join(",") || "-"} ci=${ci} merged=${r.mergedAt || "no"}${redText}${r.report ? `\n${r.report}` : ""}`;
  return { row: r, text };
}

// Every job key reads as already reported, so watchSha's --once pass prints no per-job line and reads no
// annotation or log for a failed job: the reconcile wants the verdict only (HOW 2b triages a red).
const QUIET_STATE = { has: () => true, add() {} };

/** The `= ci …` line for an open pull, through ci-watch's own --once path. Async; `request` is injectable. */
export async function ciLineFor(pr, request = api) {
  const f = triggerFloor(pr, request);
  if (f.error) return `= ci unknown — trigger floor: ${f.error}`;
  const lines = [];
  await watchSha(pr.head.sha, { once: true, since: f.floor, tier: pr.draft ? "draft/fast tier" : "ready/full tier", openPull: pr,
    request, report: (l) => lines.push(l), failuresOnly: true, state: QUIET_STATE, interval: 0, deadline: 0, wait: async () => {} });
  return lines.reverse().find((l) => l.startsWith("= ci ")) || "= ci unknown — ci-watch printed no verdict";
}

/** #13685 2: `request` behind a memo that `prefetch(paths)` fills in ONE parallel round (`batch`: pr-snapshot's
 *  batchGet, `curl --parallel`); a path the round missed falls through to `request` with its backoff. Without a
 *  batch (an injected `request`) prefetch is a no-op and every read stays serial. */
export function memoRequest(request, batch = null) {
  const memo = new Map();
  const get = (p, ...rest) => memo.get(p) || request(p, ...rest);
  get.prefetch = (paths) => {
    const want = [...new Set(paths)].filter((p) => !memo.has(p));
    if (!batch || !want.length) return 0;
    let got = null;
    try { got = batch(want.map(urlFor)); } catch { got = null; }
    if (!got) return 0;
    for (const p of want) { const r = got.get(urlFor(p)); if (r?.json !== undefined) memo.set(p, { json: r.json }); }
    return memo.size;
  };
  return get;
}

/** The three prefetch rounds for a reconcile of `nums` (#13685 2): every `pulls/<n>`, then each open head's
 *  events, runs and combined status, then the jobs of each workflow's newest run: the reads ciLineFor and statusFor
 *  make, so the per-PR pass below answers from the memo. Output order stays the input order. */
export function prefetchReconcile(get, nums) {
  get.prefetch(nums.map((n) => `pulls/${n}`));
  const open = nums.map((n) => get(`pulls/${n}`)?.json).filter((pr) => pr?.state === "open" && pr.head?.sha);
  const runsUrl = (sha) => `actions/runs?head_sha=${sha}&per_page=50`;
  get.prefetch(open.flatMap((pr) => [`issues/${pr.number}/events?per_page=100&page=1`, runsUrl(pr.head.sha), `commits/${pr.head.sha}/status`]));
  get.prefetch(open.flatMap((pr) => {
    const runs = get(runsUrl(pr.head.sha))?.json?.workflow_runs;
    return Array.isArray(runs) ? latestPerWorkflow(runs).map((r) => `actions/runs/${r.id}/jobs?per_page=100`) : [];
  }));
}

export async function main(argv, { log = console.log, request = api, readFile = (f) => fs.readFileSync(f, "utf8"),
  writeFile = writeStamp, now = Date.now, batch = request === api ? (urls) => batchGet(urls) : null } = {}) {
  let F;
  try { F = makeFlags(argv, KNOWN_FLAGS); } catch (e) { if (!(e instanceof CliArgError)) throw e; log(`${e.message}\n${USAGE}`); return 2; }
  if (F.has("--help")) { log(USAGE); return 0; }
  if (F.has("--board")) return boardMain(F, { log, readFile });
  if (F.has("--merged-since")) return mergedMain(F, { log, readFile, request });
  const wf = F.flag("--watch-file");
  if (F.has("--watch-file") && !wf) { log(`--watch-file needs a file\n${USAGE}`); return 2; }
  if (F.has("--drafts")) { log(`--drafts needs --board\n${USAGE}`); return 2; }
  const nums = prNumbers(positionals(argv, ["--watch-file", "--drafts", "--board"]));
  if (!nums) { log(`a PR number is digits (10198, #10198 or 10198,10211)\n${USAGE}`); return 2; }
  if (wf) {
    let text;
    try { text = readFile(wf); } catch (e) { log(`--watch-file ${wf}: ${e.code || e.message}\n${USAGE}`); return 2; }
    for (const n of watchFileNumbers(text)) if (!nums.includes(n)) nums.push(n);
  }
  if (!nums.length) { log(`no PR number given\n${USAGE}`); return 2; }
  const stamp = wf ? stampPath(wf) : null;
  if (stamp && !F.has("--force")) {
    let last = null;
    try { last = recentStamp(readFile(stamp), now()); } catch { /* no stamp yet: reconcile */ }
    if (last) {
      if (F.has("--json")) log(JSON.stringify({ skip: last, rows: [], errors: [] }, null, 1));
      else log(`skip: last ${last} (under 20 min; --force on a WATCH/UNWATCH or the safety-net wake)`);
      return 0;
    }
  }
  const rows = [], errors = [];
  const get = memoRequest(request, batch);
  if (batch) prefetchReconcile(get, nums);
  request = get;
  for (const n of nums) {
    const got = fetchPr(n, request);
    if (got.error) { errors.push(got.error); if (!F.has("--json")) log(`PR #${n} unreadable — ${got.error}`); continue; }
    const open = got.pr.state === "open";
    const ciLine = open ? await ciLineFor(got.pr, request) : null;
    const st = open ? statusFor(got.pr.head.sha, request) : { reds: null };
    const { row: r, text } = row(got.pr, ciLine, st.reds ?? null);
    if (r.ci === "unknown") errors.push(`PR #${n} CI: ${ciLine}`);
    if (st.error) { errors.push(`PR #${n} ${st.error}`); if (!F.has("--json")) log(`= status unknown #${n} — ${st.error}`); }
    rows.push(r);
    if (!F.has("--json")) log(text);
  }
  // A read that failed stamps nothing (tools-ci-04 F3): the next wake retries instead of skipping 20 min.
  if (stamp && !errors.length) {
    try { writeFile(stamp, `${new Date(now()).toISOString()}\n`); } catch (e) {
      errors.push(`${stamp}: ${e.code || e.message}`); if (!F.has("--json")) log(`= stamp ${stamp} not written — ${e.code || e.message}`);
    }
  }
  if (F.has("--json")) log(JSON.stringify({ rows, errors }, null, 1));
  return errors.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
