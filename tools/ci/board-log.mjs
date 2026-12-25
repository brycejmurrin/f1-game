#!/usr/bin/env node
// board-log.mjs — append ONE launch row to the live Board block in one idempotent call (#10556).
// @doc Appends one launch row (`#n model — why (session_…)`) to the live Board block's models: line on #1780; idempotent.
// @section runner
// @skill dispatcher
//
//   node tools/ci/board-log.mjs --launch <n|slug> --model <m> --session <session_…> [--why "<text>"] [--account <key>] [--dry-run]
//   node tools/ci/board-log.mjs --fleet sentinel|shepherd <session_…> [--account <key>] [--dry-run]   (or --session <session_…>)
//
// `--account <key>` (#15020 R21): the fleet-roles account whose live block is written (default: APEX_ACCOUNT, else
// APEX_ORCH_ENV, else the file's default). An account that does not resolve is refused: with no scope the newest block
// of ANY account would be the live one, and the row would land on the other orchestrator's block.
// `--launch` and `--why` take no `;`, `(`, `)`, backtick or newline: they separate rows on the `models:` line (R9).
//
// `--fleet` (retro R10 B1, #13426): rewrite the live block's `sentinel:` or `shepherd:` line to name the live fleet
// session (a block without the line gets one, before `predecessor:`, else `at:`; a shepherd's legacy `reviewer:` line
// is rewritten as `shepherd:`). A fleet session's STOP AT rotates it every few hours, and the block's line went stale
// (shepherd 4 named while 6 ran), so each rotation's successor runs this once. The same id already there: unchanged.
//
// The live Board block is the newest ```orchestrator block on #1780 (latest `at:`, ties to the later one, the rule
// brief.mjs and child-health read it by). A launch row is one `; `-separated entry on its `models:` line
// (skill dispatcher §Model choice): `#<n> <model> — <why> (<session>)`; `--launch` takes an issue/PR number (`#` is
// added) or a slug (`plan-10241`, `CONTINUE #10420`). A block with no `models:` line gets one, placed before
// `predecessor:` (else `at:`). The row is already there when an entry starts with the same launch label and names the
// same session: then nothing is written (`= board-log unchanged`), so a retried call changes nothing. Otherwise the
// comment is re-read just before ONE PATCH of that comment's body (refused if it moved since the read), then read
// back. Replaces the hand loop of block-file edits and comment PATCHes (fleet transcript review 2026-12-10 finding 9).
// `--launch` from an orchestrator seat (APEX_ROLE=orchestrator, session-start.sh's predicate) whose own session id
// differs from the live block's `session:` is refused before any write (#15015 m2: a seat with no block of its own
// appended its launches to the previous seat's block): post your block first. A seat that cannot name itself, and
// every non-orchestrator caller, writes as before.
// Exit: 0 written, unchanged or --dry-run; 1 usage or refused; 3 API error or a failed readback.
import { pathToFileURL } from "node:url";
import { api as githubApi } from "./github-api.mjs";
import { BOARD } from "./prepush-live-run.mjs";
import { parseOrchestratorBlocks, newestBlock, blockScope, scopeBlocks } from "./lib/roles.mjs";

const USAGE = `usage: node tools/ci/board-log.mjs --launch <n|slug> --model <m> --session <session_…> [--why "<text>"] [--account <key>] [--dry-run]
       node tools/ci/board-log.mjs --fleet sentinel|shepherd <session_…> [--account <key>] [--dry-run]
  --launch and --why take no ; ( ) \` or newline (they separate rows on the models: line; write [ ] for brackets).
  --account names the fleet-roles account whose block is written (default: APEX_ACCOUNT, APEX_ORCH_ENV, the default).
  --fleet rewrites the newest block's sentinel: or shepherd: line to that session (one PATCH; the same id: nothing written).
  Appends "#<n> <model> — <why> (<session>)" to the models: line of the newest \`\`\`orchestrator block on #${BOARD}
  and PATCHes that comment. The same launch and session already there: nothing is written.`;

const PAGE = 100;
// Pages past the count's last page a forward read may take (comments posted mid-read); past it the read refuses.
const GROWTH_PAGES = 5;
// CRLF-tolerant: the spans index the RAW body, so a PATCH keeps its line endings (#13084 m3).
const FENCE_RE = /^[ \t]*```orchestrator[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gm;
const SESSION_RE = /^session_[A-Za-z0-9]+$/;
const MODEL_RE = /^[a-z][a-z0-9.-]*$/i;

/** Parse argv (space or `=` form). Returns { launch, model, session, why, account, dryRun } or { error }. Pure. */
export const FLEET_ROLES = Object.freeze(["sentinel", "shepherd"]);
export function parseArgs(argv) {
  const o = { dryRun: false };
  const keys = { "--launch": "launch", "--model": "model", "--session": "session", "--why": "why", "--fleet": "fleet", "--account": "account" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") { o.dryRun = true; continue; }
    if (a === "-h" || a === "--help") return { help: true };
    // `--fleet <role> <session_…>`: the session may follow the role as a bare argument.
    if (o.fleet && !o.session && !a.startsWith("--")) { o.session = a.trim(); continue; }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(0, eq) : a;
    if (!(name in keys)) return { error: `unknown argument ${a}` };
    const v = eq > 0 ? a.slice(eq + 1) : argv[++i];
    if (v === undefined || (eq < 0 && v.startsWith("--"))) return { error: `${name} takes a value` };
    o[keys[name]] = v.trim();
  }
  if (o.fleet !== undefined) {
    if (!FLEET_ROLES.includes(o.fleet)) return { error: `--fleet "${o.fleet}" is not ${FLEET_ROLES.join(" or ")}` };
    if (o.launch || o.model || o.why) return { error: "--fleet takes no --launch, --model or --why" };
    if (!o.session) return { error: "--fleet needs a session_… id" };
    if (!SESSION_RE.test(o.session)) return { error: `session "${o.session}" is not a session_… id` };
    return o;
  }
  for (const k of ["launch", "model", "session"]) if (!o[k]) return { error: `--${k} is required` };
  if (!SESSION_RE.test(o.session)) return { error: `--session "${o.session}" is not a session_… id` };
  if (!MODEL_RE.test(o.model)) return { error: `--model "${o.model}" is not one word (inherited, sonnet, haiku, fable)` };
  for (const k of ["launch", "why"]) {
    if (o[k] !== undefined && /[;\n\r()`]/.test(o[k])) return { error: `--${k} may not hold ; ( ) \` or a newline (row separators)` };
  }
  return o;
}

/** The launch label: a bare number or #n → `#n`; anything else as written. Pure. */
export const launchLabel = (launch) => (/^#?\d+$/.test(launch) ? `#${launch.replace(/^#/, "")}` : launch);

/** The row text for one launch. Pure. */
export const launchRow = ({ launch, model, session, why }) =>
  `${launchLabel(launch)} ${model}${why ? ` — ${why}` : ""} (${session})`;

/** True when a models: entry already records this launch for this session. Pure. */
export function hasRow(entries, { launch, session }) {
  const label = launchLabel(launch);
  return entries.some((e) => (e === label || e.startsWith(`${label} `)) && e.includes(`(${session})`));
}

/** The block's text with the row appended to its models: line (or a new line before predecessor:/at:).
 *  Returns { text, changed }. Pure. */
export function appendToBlock(blockText, args) {
  const lines = blockText.split("\n");
  const row = launchRow(args);
  const i = lines.findIndex((l) => /^\s*models\s*:/.test(l));
  if (i >= 0) {
    const m = /^(\s*models\s*:\s*)(.*?)\s*$/.exec(lines[i]);
    const entries = m[2] ? m[2].split(/\s*;\s*/).filter(Boolean) : [];
    if (hasRow(entries, args)) return { text: blockText, changed: false };
    lines[i] = `${m[1]}${[...entries, row].join("; ")}`;
    return { text: lines.join("\n"), changed: true };
  }
  let at = lines.findIndex((l) => /^\s*predecessor\s*:/.test(l));
  if (at < 0) at = lines.findIndex((l) => /^\s*at\s*:/.test(l));
  if (at < 0) at = lines.length - (lines.at(-1) === "" ? 1 : 0);
  lines.splice(at, 0, `models: ${row}`);
  return { text: lines.join("\n"), changed: true };
}

/** The block's text with its `<fleet>:` line naming `session` (retro R10 B1): an existing line (for the shepherd, a
 *  legacy `reviewer:` line too) is rewritten, else one is placed before predecessor:/at:. Returns { text, changed }.
 *  Pure. */
export function setFleetLine(blockText, { fleet, session }) {
  const lines = blockText.split("\n");
  const keys = fleet === "shepherd" ? ["shepherd", "reviewer"] : [fleet];
  const i = lines.findIndex((l) => keys.some((k) => new RegExp(`^\\s*${k}\\s*:`).test(l)));
  const line = `${fleet}: ${session}`;
  if (i >= 0) {
    // The same id under the same key (a trailing note such as `(shepherd 6)` too) is already right.
    const cur = /\bsession_[A-Za-z0-9]+\b/.exec(lines[i])?.[0];
    if (cur === session && new RegExp(`^\\s*${fleet}\\s*:`).test(lines[i])) return { text: blockText, changed: false };
    lines[i] = line;
    return { text: lines.join("\n"), changed: true };
  }
  let at = lines.findIndex((l) => /^\s*predecessor\s*:/.test(l));
  if (at < 0) at = lines.findIndex((l) => /^\s*at\s*:/.test(l));
  if (at < 0) at = lines.length - (lines.at(-1) === "" ? 1 : 0);
  lines.splice(at, 0, line);
  return { text: lines.join("\n"), changed: true };
}

/** The #1780 comments liveBlock needs as { id, body }, ascending id: the tail of the Board, read newest page first.
 *  It pages forward from the last page the count names until a short page, so a comment posted mid-read is read, not
 *  skipped or fatal (#13084 m1), then back one page at a time only until the pages read hold a live block for `scope`;
 *  no page cap, so a Board past 2000 comments still reads (#13084 m2). A full read (back to page 1) must hold at least
 *  the count; a tail read is { comments, partial: true }. { error } on a bad, unordered or short read. */
export function fetchBoard({ api = githubApi, scope = null } = {}) {
  const issue = api(`issues/${BOARD}`);
  if (issue.error) return { error: `issues/${BOARD}: ${issue.error}` };
  const count = issue.json?.comments;
  if (!Number.isSafeInteger(count) || count < 0) return { error: "invalid Board comment count" };
  const last = Math.max(1, Math.ceil(count / PAGE));
  const pages = new Map();
  const read = (p) => {
    const r = api(`issues/${BOARD}/comments?per_page=${PAGE}&page=${p}`);
    if (r.error) return { error: `Board page ${p}: ${r.error}` };
    if (!Array.isArray(r.json)) return { error: `Board page ${p}: not a list` };
    if (r.json.some((c) => !Number.isSafeInteger(c?.id) || typeof c.body !== "string"))
      return { error: `invalid Board comment on page ${p}` };
    pages.set(p, r.json.map((c) => ({ id: c.id, body: c.body })));
    return r.json;
  };
  const collect = () => {
    const out = [];
    for (const p of [...pages.keys()].sort((a, b) => a - b)) {
      for (const c of pages.get(p)) {
        if (out.length && c.id <= out.at(-1).id) return { error: `unordered Board comment on page ${p}` };
        out.push(c);
      }
    }
    return { comments: out };
  };
  for (let p = last; ; p++) {
    if (p > last + GROWTH_PAGES)
      return { error: `Board grew past ${GROWTH_PAGES} pages during the read (count ${count}); run again` };
    const r = read(p);
    if (r.error) return r;
    if (r.length < PAGE) break;
  }
  let first = last;
  for (;;) {
    const got = collect();
    if (got.error) return got;
    if (first === 1) {
      if (got.comments.length < count) return { error: `incomplete Board read (${got.comments.length} of ${count})` };
      return { comments: got.comments, partial: false };
    }
    if (!liveBlock(got.comments, scope).error) return { comments: got.comments, partial: true };
    const r = read(--first);
    if (r.error) return r;
  }
}

/** The live block: the newest ```orchestrator block of `scope`'s account (lib/roles.mjs blockScope; null: any) across
 *  the comments, with the comment that holds it and the fence's span in that body. { comment, start, end, inner, block }
 *  or { error }. Pure. */
export function liveBlock(comments, scope = null) {
  const found = [];
  for (const c of comments) {
    const body = c.body;
    for (const m of body.matchAll(FENCE_RE)) {
      const { blocks } = parseOrchestratorBlocks([m[0].replace(/\r\n/g, "\n")]);
      if (!blocks[0]) continue;
      const innerStart = m.index + m[0].indexOf("\n") + 1;
      found.push({ comment: { id: c.id, body }, start: innerStart, end: innerStart + m[1].length, inner: m[1], block: blocks[0] });
    }
  }
  const newest = newestBlock(scopeBlocks(found.map((f) => f.block), scope));
  if (!newest) return { error: `no \`\`\`orchestrator block on #${BOARD}` };
  if (!Number.isFinite(Date.parse(newest.at))) return { error: `the newest block's at: "${newest.at}" is not a timestamp` };
  return found.find((f) => f.block === newest);
}

/** The comment body with the row added to the live block. { body, changed, commentId } or { error }. Pure. */
export function plan(comments, args, scope = null) {
  const live = liveBlock(comments, scope);
  if (live.error) return live;
  // #13084 m3: edit the block LF-normalised, then restore its CRLF; the body outside the block is spliced untouched.
  const crlf = live.inner.includes("\r\n");
  const inner = crlf ? live.inner.replace(/\r\n/g, "\n") : live.inner;
  const { text: lf, changed } = args.fleet ? setFleetLine(inner, args) : appendToBlock(inner, args);
  const text = crlf ? lf.replace(/\r?\n/g, "\r\n") : lf;
  const body = live.comment.body.slice(0, live.start) + text + live.comment.body.slice(live.end);
  return { body, changed, commentId: live.comment.id, original: live.comment.body, session: live.block.session };
}

/** #12833 T5: true when a read-back comment body shows this launch row on its live block's models: line. The
 *  readback once compared the whole body byte for byte with the body it PATCHed, so GitHub's own normalising
 *  (trailing whitespace, line ends) or another row landing in between reported a written row as missing. Pure. */
export function readbackHasRow(body, args, scope = null) {
  const live = liveBlock([{ id: 0, body: String(body ?? "").replace(/\r\n/g, "\n") }], scope);
  if (live.error) return false;
  if (args.fleet) return live.block[args.fleet] === args.session;
  const line = live.inner.split("\n").find((l) => /^\s*models\s*:/.test(l));
  if (!line) return false;
  const entries = line.replace(/^\s*models\s*:\s*/, "").trim().split(/\s*;\s*/).filter(Boolean);
  return hasRow(entries, args);
}

/** Is this process an orchestrator seat? The twin of session-start.sh's `orchestrator:` predicate. Pure. */
export const orchestratorSeat = (env = process.env) => env.APEX_ROLE === "orchestrator"
  && (env.CLAUDE_CODE_CHILD_SESSION !== "1" || /^env_[A-Za-z0-9]{6,}$/.test(String(env.APEX_ORCH_ENV || "")));
const sessionKey = (id) => String(id || "").trim().replace(/^(?:session|cse)_/, "");
/** #15015 m2: why a --launch row may not go on the live block, else null: an orchestrator seat whose own session
 *  (CLAUDE_CODE_REMOTE_SESSION_ID) is not the block's. Pure. */
export function foreignBlockRefusal(blockSession, env = process.env) {
  const own = String(env.CLAUDE_CODE_REMOTE_SESSION_ID || "").trim();
  if (!orchestratorSeat(env) || !own || !blockSession || sessionKey(own) === sessionKey(blockSession)) return null;
  return `the live block on #${BOARD} is ${blockSession}'s, not this orchestrator seat's (${own}): post your block first (a \`\`\`orchestrator block naming your session), then log the launch; nothing written`;
}

export function main(argv, { api = githubApi, log = console.log, env = process.env } = {}) {
  const args = parseArgs(argv);
  if (args.help) { log(USAGE); return 0; }
  // R9: the refusal alone; the USAGE after it buried the one line that says what to change (--help prints it).
  if (args.error) { log(`board-log: ${args.error} (--help prints the usage)`); return 1; }
  const scope = blockScope({ env, account: args.account || "" });
  // R21: an account that does not resolve gives no scope, and no scope reads every account's blocks.
  if (scope.error) { log(`board-log: ${scope.error}; nothing written (pass --account <key> or fix APEX_ACCOUNT)`); return 1; }
  const board = fetchBoard({ api, scope });
  if (board.error) { log(`board-log: ${board.error}`); return 3; }
  const p = plan(board.comments, args, scope);
  if (p.error) { log(`board-log: ${p.error}`); return 1; }
  const foreign = args.fleet ? null : foreignBlockRefusal(p.session, env);
  if (foreign) { log(`board-log: ${foreign}`); return 1; }
  const row = args.fleet ? `${args.fleet}: ${args.session}` : launchRow(args);
  const what = args.fleet ? `${args.fleet}: ${args.session}` : `${launchLabel(args.launch)} (${args.session})`;
  if (!p.changed) { log(`= board-log unchanged — ${what} already on the block of ${p.session}`); return 0; }
  if (args.dryRun) { log(`= board-log dry-run — would ${args.fleet ? "set on" : "append to"} comment ${p.commentId}: ${row}`); return 0; }
  const cur = api(`issues/comments/${p.commentId}`);
  if (cur.error) { log(`board-log: re-reading comment ${p.commentId}: ${cur.error}`); return 3; }
  if (String(cur.json?.body ?? "") !== p.original) {
    log(`board-log: comment ${p.commentId} changed since the read; nothing written (run again)`);
    return 3;
  }
  const w = api(`issues/comments/${p.commentId}`, { method: "PATCH", body: { body: p.body } });
  if (w.error) log(`board-log: PATCH comment ${p.commentId}: ${w.error}${w.message ? `: ${w.message}` : ""}; reading back`);
  const back = api(`issues/comments/${p.commentId}`);
  if (back.error || !readbackHasRow(back.json?.body, args, scope)) {
    log(`board-log: readback of comment ${p.commentId} does not show ${args.fleet ? "the line" : "the row"}; nothing confirmed`);
    return 3;
  }
  log(`= board-log ${args.fleet ? "set" : "appended"} — ${row} (comment ${p.commentId})`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exitCode = main(process.argv.slice(2));
