#!/usr/bin/env node
// orch-launch.mjs — the orchestrator's launch, archive and notification route: one line per session in context.
// @doc Launch/archive/notifications: `prep` writes args, `archive` lists session ids, `digest` one line each.
// @skill dispatcher
//
//   node tools/ci/orch-launch.mjs prep [--issue <n>]… [--spec <spec.json>]… --admit <N> --sessions <list_sessions.json> [--sessions <page>…]
//                                      [--ask "<Bryce's words>"] [--account <key>] [--dir <d>]
//   node tools/ci/orch-launch.mjs archive --sessions <list_sessions.json> [--sessions <page>…] [--handbacks <ledger>] [--github <facts.json>]
//                                         [--blocks <comments>] [--keep <session_…>]…
//   node tools/ci/orch-launch.mjs digest <saved result>… [--kind launch|archive|notif]
//
// Why (#10548, fleet transcript review 2026-12-10 finding 2): an orchestrator compacted every 16 to 23 minutes. In
// 53 minutes `archive_session` put 81k characters in context over 24 calls (the whole session record each),
// `ReadNotifications` 107k over 24 reads, and 26 launch prompts about 76k (the brief text read back, then sent).
// An MCP result always lands in the caller's context and a script cannot call an MCP tool, so the route is:
//   1. `prep` (here, in the orchestrator): runs `brief.mjs launch` per issue and writes its CREATE_SESSION args to
//      `<dir>/issue-<n>.json`, printing ONE line per issue; the brief text never enters the orchestrator's context.
//      Its OWNED line gains the registration files a NEW tool or test needs (#13319, owned-registration.mjs): one
//      `+REG` line per added path, a `REG-MISSING` lint for the issue draft; a PROTECTED path is never added.
//   2. ONE subagent (routines.md §Launch, archive and notifications) makes the MCP calls: create_session with each
//      file's args, archive_session per id, ReadNotifications until 0 remain; it saves each raw result to a file
//      under `<dir>` and returns only `digest`'s output.
//   3. `archive` (#10725 F1): reads the saved `list_sessions` pages and prints ONE `ARCHIVE <id>…` line of the
//      finished session ids. The signal is GitHub, joined by the session's tag (#12653: the platform paraphrases the
//      row's summary, so a worker's `UNOWNED #n` line never reaches it, and `status_category` is never `finished`):
//      `apex:issue-<n>` / `apex:pr-<n>` with its PR merged, closed, or ready + `land` + held by the PR sentinel (or the
//      issue closed), `apex:task-<slug>` once `completed`; then the `--handbacks` ledger; then the old text rule.
//      The orchestrator hands that list to the same subagent; it never calls `archive_session` itself (each result is the whole session record, ~2–3 KB).
//   4. `digest` (run by that subagent): one line per saved result, `LAUNCHED #<n> <session> <status> — <title>`,
//      `ARCHIVED <session> <status> — <title>`, `NOTIF <source> <ref> <kind> — <text>`, then one `= orch-launch` tally.
// Read-only toward GitHub (brief.mjs reads issues and the tip; `archive` reads PRs, issues and the sentinel block);
// writes only under `<dir>`.
// Exit: 0 ok, 2 usage, 3 a refused issue or an unreadable result (the others still print).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fleetRole, isArchived, normalizeSessionBucket, anchorIds, blockTexts, routableBlocks, newestBlock, blockScope, scopeBlocks } from "./lib/roles.mjs";
import { ownerKey, sameOwner } from "./lib/write-guard.mjs";
import { fetchBoardTexts } from "./brief.mjs";
import { extractPage } from "./session-transcript.mjs";
import { api, fetchPr } from "./ci-watch.mjs";
import { prRow, fetchSentinel, watchState, readerAccount } from "./pr-line.mjs";
import { closingRefs } from "./closing-refs.mjs";
import { registrationPaths, ownedSuffix } from "./owned-registration.mjs";

export const DEFAULT_DIR = "artifacts/tmp/orch/launch";
/** Root files a bare token may name without a slash (same set as brief-from-issue.mjs). */
const ROOT_FILES = /^(?:AGENTS\.md|CLAUDE\.md|index\.html|sw\.js|package\.json|README\.md)$/;
/** Top-level dirs an unbackticked token may start with. */
const BARE_ROOTS = /^(?:js|tools|tests|docs|css|assets|types|scratch|artifacts|\.claude|\.github|\.agents|\.cursor|\.codex|\.githooks)\//;

/** A path token as a repo path; prose symbols and bare names → null. Pure. */
export function asOwnedPath(tok) {
  const t = String(tok).trim().replace(/:\d[\d,/-]*$/, "").replace(/\s*\(new\)\s*$/i, "");
  if (/\s/.test(t) || /^[a-z]+:\/\//i.test(t) || (/[()=<>]/.test(t) && !/^\{/.test(t))) return null;
  if (/[{}]/.test(t)) return null;
  if (ROOT_FILES.test(t)) return t;
  if (!/^\.?[A-Za-z0-9_][\w.-]*\/[\w./*-]*$/.test(t)) return null;
  return t;
}

const BRACE_EXPAND_MAX = 64;

/** Expand one `a{b,c}d` brace list (one level, repeated). Refuses empty `{}`, caps at `limit` paths. Pure. */
export function expandBraces(p, { limit = BRACE_EXPAND_MAX, depth = 0 } = {}) {
  if (depth > 32 || limit <= 0) return [];
  const m = /\{([^{}]*)\}/.exec(String(p));
  if (!m) return [String(p)];
  if (!m[1].trim() || /^,/.test(m[1]) || /,$/.test(m[1])) return [];
  const head = p.slice(0, m.index);
  const tail = p.slice(m.index + m[0].length);
  const bits = m[1].split(",").map((x) => x.trim()).filter(Boolean);
  if (!bits.length) return [];
  const out = [];
  for (const b of bits) {
    for (const x of expandBraces(head + b + tail, { limit: limit - out.length, depth: depth + 1 })) {
      out.push(x);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Split an OWNED-line fragment on commas/semicolons only outside `{…}` braces (whitespace stays in each segment). Pure. */
export function splitOwnedTokens(plain) {
  const parts = [];
  let buf = "", depth = 0;
  for (const ch of String(plain || "")) {
    if (ch === "{") depth++;
    else if (ch === "}" && depth > 0) depth--;
    if (depth === 0 && /[,;]/.test(ch)) {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

/** Trim a comma-segment's trailing prose parenthetical and `(new)`. Pure. */
export function trimOwnedSegment(seg) {
  return String(seg || "").trim().replace(/\s*\(new\)\s*$/i, "").replace(/\s+\([^)]*\)\s*$/g, "").trim();
}

/** A bare root file only as a whole comma segment (optionally `plus <file>`). Pure. */
function rootFileFromSegment(seg) {
  const s = trimOwnedSegment(seg);
  if (!s) return null;
  const bare = s.replace(/[.,;:)]+$/, "");
  if (ROOT_FILES.test(bare)) return bare;
  const plus = bare.match(/^plus\s+(\S+)$/i);
  return plus && ROOT_FILES.test(plus[1].replace(/[.,;:)]+$/, "")) ? plus[1].replace(/[.,;:)]+$/, "") : null;
}

const BARE_DIR_DROP = new Set(["tests/", "tools/"]);

/** Repo paths named on a `Files (OWNED):` line: backticked and bare, `{a,b}` expanded, `(new)` stripped, never bare `tests/`. Pure. */
export function pathsFromOwnedLine(text) {
  const out = [];
  const add = (p) => {
    if (!p || BARE_DIR_DROP.has(p) || out.includes(p)) return;
    out.push(p);
  };
  for (const m of String(text || "").matchAll(/`([^`\n]+)`/g)) {
    for (const exp of expandBraces(m[1])) add(asOwnedPath(exp.replace(/[.,;:)]+$/, "")));
  }
  const plain = String(text || "").replace(/`[^`\n]*`/g, " ");
  for (const seg of splitOwnedTokens(plain)) {
    const root = rootFileFromSegment(seg);
    if (root) { add(root); continue; }
    const body = trimOwnedSegment(seg);
    if (!body || /^plus$/i.test(body)) continue;
    for (const tok of body.split(/\s+/)) {
      let t = tok.replace(/^[*"']+|[*"'.:]+$/g, "").replace(/\s*\(new\)\s*$/i, "").trim();
      if (!t || /^(?:plus|and|only|if|the|its|no|reads|touch)$/i.test(t)) continue;
      for (const expanded of expandBraces(t)) {
        const bit = expanded.replace(/[.,;:)]+$/, "").replace(/\s*\(new\)\s*$/i, "");
        if (ROOT_FILES.test(bit)) continue;
        if (!BARE_ROOTS.test(bit)) continue;
        if (!/(?:\.[A-Za-z0-9]+|\/)$/.test(bit)) continue;
        add(asOwnedPath(bit));
      }
    }
  }
  return out;
}

const BRIEF = path.join(path.dirname(fileURLToPath(import.meta.url)), "brief.mjs");
const WIDTH = 110;
const USAGE = "usage: node tools/ci/orch-launch.mjs prep [--issue <n>]… [--spec <spec.json>]… --admit <N> --sessions <file> [--sessions <page>…] [--ask \"<words>\"] [--account <key>] [--dir <d>]\n" +
  "       node tools/ci/orch-launch.mjs archive --sessions <list_sessions.json> [--sessions <page>…] [--handbacks <ledger>] [--github <facts.json>]\n" +
  "                                             [--blocks <comments>] [--keep <session_…>]…\n" +
  "       node tools/ci/orch-launch.mjs digest <saved result>… [--kind launch|archive|notif]\n" +
  "  prep     brief.mjs launch per issue or hand-written spec (a TASK, CONTINUE PR or DEPLOY-RED); writes <dir>/issue-<n>.json or\n" +
  "           <dir>/<tag>.json (task-<slug>, pr-<n>, deploy-red-<run>): create_session args, as is; one PREP or REFUSED line each,\n" +
  "           brief.mjs's note:/warning: lines as NOTE / WARN; args with no environment_id are REFUSED, never written;\n" +
  "           several --sessions pages are merged into <dir>/sessions.json for the dup check; --account names the launching\n" +
  "           account; refuses (seat-refused) when the Board's newest ```orchestrator block names another session;\n" +
  "           OWNED widened by the registration files a NEW tool/test needs (+REG, REG-MISSING, REG-PROTECTED; owned-registration.mjs)\n" +
  "  archive  one ARCHIVE line of finished session ids from the saved list_sessions pages (the orchestrator hands that\n" +
  "           list to the subagent; it never calls archive_session itself). Finished: the tag's PR merged, closed, or ready +\n" +
  "           land + sentinel-held (apex:issue-<n> / apex:pr-<n>), a completed apex:task-<slug>, a --handbacks line\n" +
  "           (`<session> UNOWNED #n <head7>` | `<session> DONE …`), else the row's own UNOWNED/DONE text; --github <file>\n" +
  "           gives the GitHub facts instead of reading them (GET-only)\n" +
  "           never an orchestrator anchor or its backup (D-081: the Board's blocks, or --blocks <saved #1780\n" +
  "           comments>) nor a --keep id\n" +
  "  digest   a saved create_session / archive_session / ReadNotifications result → one line each (kind from --kind, else the\n" +
  "           file name: issue-<n> / task-<slug> / pr-<n> / deploy-red-<run> .result.* is a launch, archive-*.* an archive, notif-*.* notifications; else sniffed)\n" +
  `  --dir    default ${DEFAULT_DIR} (prep writes there; archive names it in the next line)\n` +
  "exit: 0 ok, 2 usage, 3 a refused issue or an unreadable result";

const SESSION_RE = /\bsession_[A-Za-z0-9]{8,}\b/;

/** One line, collapsed whitespace, at most `w` characters. Pure. */
export function clip(s, w = WIDTH) {
  const t = String(s ?? "").replace(/<[^>]{0,200}>/g, " ").replace(/\s+/g, " ").trim();
  return t.length > w ? `${t.slice(0, w - 1)}…` : t;
}

/** The `CREATE_SESSION: {…}` args from `brief.mjs launch` output, or { error } with its `= brief` verdict line; either
 *  way `notes`, the `note:` / `warning:` lines brief.mjs printed outside the brief (#15018 R12: prep dropped them). Pure. */
export function parseLaunch(stdout) {
  const lines = String(stdout || "").split("\n");
  const ci = lines.findIndex((l) => l.startsWith("CREATE_SESSION: "));
  // The rendered brief (from its header line to CREATE_SESSION) is sent text, never a tool note.
  const bi = ci < 0 ? -1 : lines.findIndex((l) => l.startsWith("This message is your launch brief"));
  const notes = [];
  lines.forEach((l, i) => {
    if (bi >= 0 && i >= bi && i < ci) return;
    const m = /^(note|warning): (.+)$/.exec(l);
    if (m) notes.push({ kind: m[1] === "note" ? "NOTE" : "WARN", text: clip(m[2], 200) });
  });
  if (ci >= 0) {
    try { return { args: JSON.parse(lines[ci].slice("CREATE_SESSION: ".length)), notes }; } catch (e) { return { error: `CREATE_SESSION unparsable: ${e.message}`, notes }; }
  }
  const verdict = [...lines].reverse().find((l) => l.startsWith("= brief")) || lines.filter(Boolean).pop() || "no output";
  return { error: clip(verdict, 160), notes };
}

/** The PREP line for written args. `n` is an issue number (printed `#n`) or a spec's unit name (`task-<slug>`). Pure. */
export function prepLine(n, file, args) {
  const model = args.model || "inherited";
  const env = args.environment_id ? args.environment_id.slice(0, 14) : "env?";
  return `PREP ${/^\d+$/.test(String(n)) ? `#${n}` : n} ${file} ${env} model=${model} prompt=${String(args.prompt || "").length}c — ${clip(args.title, 70)}`;
}

/** The result-file stem of a launch that is not an issue's: its session tag without `apex:` (`task-<slug>`, `pr-<n>`,
 *  `deploy-red-<run>`), else `spec-<the spec file's base name>`. Pure. */
export function unitName(args, specFile) {
  const tag = String(args?.tags?.[0] || "").replace(/^apex:/, "");
  if (/^[A-Za-z0-9][\w.-]{0,80}$/.test(tag)) return tag;
  return `spec-${path.basename(String(specFile || "spec"), ".json").replace(/[^\w.-]+/g, "-")}`;
}

/** #15018 R4: the refusal for a `prep` run by a session that does not hold the seat, else null. `self` is this
 *  session's id (empty off a cloud session: nothing to compare); the seat is the newest Claude ```orchestrator block of
 *  the scope's account. A Board with no block refuses nothing. Pure. */
export function seatRefusal(self, texts, authors = null, scope = null) {
  if (!self) return null;
  const newest = newestBlock(scopeBlocks(routableBlocks(texts, { authors }).blocks, scope));
  if (!newest?.session || sameOwner(newest.session, self)) return null;
  return `= orch-launch prep seat-refused — the newest \`\`\`orchestrator block names ${newest.session}, not this session (${ownerKey(self)}): post your block (dispatcher rotation.md §Orchestrator rotation; Bryce's /seat) before the first launch, or message that session`;
}

/** Walk parsed JSON for the first value under any of `keys` (depth-first, objects then arrays). Pure. */
function pick(o, keys, depth = 0) {
  if (!o || typeof o !== "object" || depth > 5) return undefined;
  for (const k of keys) if (o[k] != null && typeof o[k] !== "object") return o[k];
  for (const v of Object.values(o)) { const r = pick(v, keys, depth + 1); if (r !== undefined) return r; }
  return undefined;
}

function parseJson(text) {
  const t = String(text || "").trim();
  if (!/^[[{]/.test(t)) return undefined;
  try { return JSON.parse(t); } catch { return undefined; }
}

/** A create_session or archive_session result → { session, status, title }. Pure. */
export function sessionFields(text) {
  const j = parseJson(text);
  const s = String(text || "");
  const id = (j && pick(j, ["session_id", "id"])) || (s.match(SESSION_RE) || [])[0] || null;
  const session = id && SESSION_RE.test(String(id)) ? String(id).match(SESSION_RE)[0] : (s.match(SESSION_RE) || [])[0] || null;
  const status = (j && pick(j, ["status", "session_status", "lifecycle", "state"])) ||
    (s.match(/"?(?:status|session_status|lifecycle|state)"?\s*[:=]\s*"?([A-Za-z_-]+)/) || [])[1] || "?";
  const title = (j && pick(j, ["title"])) || (s.match(/"?title"?\s*[:=]\s*"([^"]{1,200})"/) || [])[1] || "";
  return { session, status: String(status), title: String(title) };
}

/** LAUNCHED / ARCHIVED line for one saved result. `issue` is the number from the file name (launch only). Pure. */
export function sessionLine(kind, text, issue) {
  const f = sessionFields(text);
  if (!f.session) return { line: `${kind === "archive" ? "ARCHIVE" : "LAUNCH"}-UNREAD ${issue ? `#${issue} ` : ""}— ${clip(text, 80) || "empty result"}`, ok: false };
  const ref = issue ? (/^\d+$/.test(String(issue)) ? `#${issue}` : issue) : "";
  const head = kind === "archive" ? "ARCHIVED" : `LAUNCHED${ref ? ` ${ref}` : ""}`;
  return { line: `${head} ${f.session} ${f.status}${f.title ? ` — ${clip(f.title, 70)}` : ""}`, ok: true };
}

const KIND_RES = [
  ["merged", /\bmerged\b/i], ["closed", /\bclosed\b/i],
  ["review", /\breview(?:_comment)?\b|pull_request_review/i], ["comment", /\bcomment/i],
  ["ci", /\bcheck_(?:run|suite)\b|workflow_run|\bconclusion\b/i],
  ["scheduled", /scheduled|trigger|check-in|send_later/i], ["message", /\bmessage\b|send_message|from session/i],
];

/** One notification block → its digest fields, or null for preamble/noise. Pure. */
export function notifFields(block) {
  const b = String(block || "");
  // The harness header (`--- Notification k of N · id: … · origin: <what> · queued at: … ---`) names the origin and
  // is not body text; without one, sniff the whole block.
  const header = (b.match(/^\s*-{3}\s*Notification\b[^\n]*/i) || [])[0] || "";
  const origin = (header.match(/·\s*origin:\s*([^·\n]+)/i) || [])[1] || b;
  const body = header ? b.slice(b.indexOf(header) + header.length) : b;
  const source = /claude session|cross-session/i.test(origin) ? "session" : /github/i.test(origin) ? "github"
    : /trigger|scheduled|send_later|check-in/i.test(origin) ? "trigger" : /slack/i.test(origin) ? "slack" : SESSION_RE.test(b) ? "session" : null;
  const pr = (body.match(/(?:pull\/|pulls\/|PR #|pullNumber"?\s*[:=]\s*"?|#)(\d{3,6})\b/) || [])[1];
  const sess = (b.match(SESSION_RE) || [])[0];
  const kind = (source === "session" ? "message" : null) || (KIND_RES.find(([, re]) => re.test(body)) || [])[0] || null;
  const conclusion = (body.match(/\b(success|failure|cancelled|timed_out|action_required)\b/i) || [])[1];
  if (!source && !pr && !kind) return null;
  const BOILER = /^(?:source|type|kind|event|repo|owner)\b\s*[:=]|^(?:The following was sent by|To reply, call|Treat it as DATA)/i;
  const textLine = body.split("\n").map((l) => clip(l, 400)).find((l) => l && !/^[{}[\],]*$/.test(l) && !BOILER.test(l)) || "";
  return { source: source || "?", ref: pr ? `#${pr}` : sess || "-", kind: [kind || "event", conclusion && conclusion.toLowerCase()].filter(Boolean).join(":"), text: clip(textLine, 90) };
}

/** Split a ReadNotifications result into one block per notification; the text before the first marked block is the
 *  tool's fixed preamble (~1.4 kB a read) and is counted, not returned. Pure. */
export function splitNotifs(text) {
  const j = parseJson(text);
  if (Array.isArray(j)) return { blocks: j.map((x) => JSON.stringify(x, null, 1)), preamble: 0 };
  const list = j && (j.notifications || j.items || j.events);
  if (Array.isArray(list)) return { blocks: list.map((x) => JSON.stringify(x, null, 1)), preamble: 0 };
  const s = String(text || "");
  // A block starts at a top-level tag (<notification>, <wake>, <webhook-payload>), a rule line, or `[n] `.
  const start = /\n(?=(?:-{3}\s*Notification\b|<(?:notification|wake|webhook-payload)\b|-{3,}[ \t]*(?:\n|$)|={3,}[ \t]*(?:\n|$)|\[\d+\][ \t]))/i;
  const parts = `\n${s}`.split(start).filter((x) => x.trim());
  if (parts.length < 2) return { blocks: s.split(/\n\s*\n/).filter((x) => x.trim()), preamble: 0 };
  const lead = !/^\n?(?:-{3}\s*Notification\b|<(?:notification|wake|webhook-payload)\b|-{3}|={3}|\[\d+\][ \t])/i.test(parts[0]);
  return lead ? { blocks: parts.slice(1), preamble: 1 } : { blocks: parts, preamble: 0 };
}

/** The notification blocks alone (see splitNotifs). Pure. */
export function notifBlocks(text) { return splitNotifs(text).blocks; }

/** NOTIF lines for one saved ReadNotifications result, plus the `remaining` count when it says one. Pure. */
export function notifLines(text) {
  const out = [];
  const { blocks, preamble } = splitNotifs(text);
  let noise = preamble;
  for (const b of blocks) {
    const f = notifFields(b);
    if (f) out.push(`NOTIF ${f.source} ${f.ref} ${f.kind} — ${f.text}`); else noise++;
  }
  const rem = (String(text || "").match(/(\d+)\s+(?:notifications?\s+)?remain/i) || [])[1];
  return { lines: out, noise, remaining: rem == null ? null : Number(rem) };
}

/** A saved create_session result, named for its unit (#15018 R14: only issue-<n> was known, so a TASK's result was
 *  sniffed, and a record holding `"archived": false` read as an archive). Group 1 is the unit. */
const LAUNCH_RESULT = /^(issue-\d+|task-[\w.-]+|pr-\d+|deploy-red-[\w.-]+|spec-[\w.-]+)\.result\b/;

/** The digest kind for a file: --kind, else its name, else sniffed from the text. Pure. */
export function kindOf(file, text, forced) {
  if (forced) return forced;
  const base = path.basename(file);
  if (LAUNCH_RESULT.test(base) || /^launch-/.test(base)) return "launch";
  if (/^archive-/.test(base)) return "archive";
  if (/^notif/.test(base)) return "notif";
  if (/remain|notification/i.test(text) && !SESSION_RE.test(String(text).slice(0, 200))) return "notif";
  return /archiv/i.test(text) ? "archive" : "launch";
}

const HAND_UNOWNED = /\bUNOWNED #\d+\b/;
const HAND_DONE = /\bDONE\b/;
const ID_RE = /^session_[A-Za-z0-9]{8,}$/;

/** Rows of a saved list_sessions page. The subagent writes the raw MCP result: an `<other-session>` envelope,
 *  a harness content-block array (`[{type:"text"}]`), `{ccr:{data}}`, `{data:[]}` / `{sessions:[]}`, or a bare array. */
export function sessionRows(text) {
  const t = String(text || "").trim();
  let j = null;
  try { j = JSON.parse(t); } catch { /* the envelope is prose around the JSON; extractPage slices it */ }
  if (Array.isArray(j) && !j.some((b) => b && b.type === "text")) return j;
  if (j && !Array.isArray(j) && Array.isArray(j.sessions) && !Array.isArray(j.data) && !j.ccr && !j.content && !j.result) return j.sessions;
  try {
    const page = extractPage(t);
    if (!Array.isArray(page.events)) throw new Error("no array");
    return page.events;
  } catch (e) {
    throw new Error(`list_sessions JSON: ${e.message}`);
  }
}

function summaryOf(s) {
  const p = s?.post_turn_summary || {};
  return [s?.title, s?.task_summary, p.recent_action, p.status_detail, p.needs_action].filter(Boolean).join("\n");
}

/** The orchestrator's own session: its title leads with the role, or a tag names that role. A worker whose
 *  issue title merely contains the word (launchTitle: `ISSUE n: … orchestrator …`) is not one. Pure. */
function isOrchestrator(s) {
  if (/^orchestrator\b|\borchestrator anchor\b/i.test(String(s?.title || "").trim())) return true;
  return (s?.tags || []).some((t) => /^(?:apex:)?orchestrator$/i.test(String(t)) || /env-role:\s*orchestrator\b/i.test(String(t)));
}

/** A row the archive list must leave out: already archived, mid-turn (bucket working/blocked or status running),
 *  failed or disconnected, or a fleet session the orchestrator does not archive (itself, an anchor, the sentinel,
 *  the shepherd). Pure. */
function archiveSkip(s) {
  if (isArchived(s)) return true;
  const bucket = normalizeSessionBucket(s?.status_bucket);
  if (bucket === "working" || bucket === "blocked" || bucket === "failed") return true;
  if (/running/i.test(String(s?.session_status || ""))) return true;
  if (s?.connection_status === "disconnected") return true;
  if (fleetRole(s)) return true;
  return isOrchestrator(s);
}

const UNIT_RE = /^apex:(issue|pr|task)-(.+)$/;
/** The work unit a session's tag names: { kind: "issue"|"pr", n } | { kind: "task", slug } | null. Pure. */
export function unitOf(s) {
  for (const t of s?.tags || []) {
    const m = String(t).match(UNIT_RE);
    if (!m) continue;
    if (m[1] === "task") return { kind: "task", slug: m[2] };
    if (/^[1-9]\d*$/.test(m[2])) return { kind: m[1], n: Number(m[2]) };
  }
  return null;
}

/** A PR the worker has handed off: merged or closed, or ready + `land` + held by the PR sentinel. Pure. */
function prHandedOff(pr) {
  if (!pr) return false;
  if (pr.state === "merged" || pr.state === "closed") return true;
  return pr.state === "ready" && (pr.labels || []).includes("land") && /^sentinel@/.test(String(pr.watched || ""));
}

/** Why GitHub says this session's unit is done, else null (#12653). `gh` = { prs: [{ number, state, labels, closes,
 *  watched }], issues: { <n>: "open"|"closed" } } (gatherGithub). An `apex:issue-<n>` is done when the issue is closed
 *  or a PR closing it is handed off; an `apex:pr-<n>` when that PR is; an `apex:task-<slug>` when its bucket is
 *  `completed` (the skips already left out a mid-turn row). Pure. */
export function githubDone(s, gh = {}) {
  const u = unitOf(s);
  if (!u) return null;
  if (u.kind === "task") return normalizeSessionBucket(s?.status_bucket) === "completed" ? `task ${u.slug} completed` : null;
  const prs = gh.prs || [];
  if (u.kind === "pr") { const pr = prs.find((p) => p.number === u.n); return prHandedOff(pr) ? `PR #${u.n} ${pr.state}` : null; }
  if (gh.issues?.[u.n] === "closed") return `issue #${u.n} closed`;
  const pr = prs.find((p) => (p.closes || []).includes(u.n) && prHandedOff(p));
  return pr ? `PR #${pr.number} ${pr.state}` : null;
}

/** Session ids in the orchestrator's hand-back ledger: one `<session> UNOWNED #n <head7>` or `<session> DONE …` per
 *  line, written when it reads that message (the platform paraphrases the summary, so the row never carries it). Pure. */
export function handbackIds(text) {
  const ids = new Set();
  for (const l of String(text || "").split("\n")) {
    const m = l.trim().match(/^(session_[A-Za-z0-9]{8,})\s+(.*)$/);
    if (m && (HAND_UNOWNED.test(m[2]) || HAND_DONE.test(m[2]))) ids.add(m[1]);
  }
  return ids;
}

/** Archive signal, first match wins (#12653: the platform paraphrases summaries and never sets `finished`):
 *  1. GitHub (githubDone); 2. the hand-back ledger; 3. the legacy fallback: the row's own text carries `UNOWNED #<n>`
 *  or `DONE`, or `status_category` is `finished`. A bare `completed` bucket on an issue or PR worker is no signal: it
 *  also covers a worker that stopped mid-task. Pure. */
function archiveSignal(s, gh, handbacks) {
  if (githubDone(s, gh)) return true;
  if (handbacks?.has(String(s?.id || ""))) return true;
  const text = summaryOf(s);
  if (HAND_UNOWNED.test(text) || HAND_DONE.test(text)) return true;
  return /^finished$/i.test(String(s?.post_turn_summary?.status_category || ""));
}

/** Rows the archive list may take (the skips applied, valid id). Pure. */
export function archiveCandidates(rows) {
  return (rows || []).filter((s) => ID_RE.test(String(s?.id || "")) && !archiveSkip(s));
}

/** Session ids to archive, in page order, once each. `gh` and `handbacks` as in archiveSignal. `keep`: ids never
 *  listed whatever their tag, summary or status (the orchestrator anchor and its backup, D-081). Pure. */
export function archiveIds(rows, { gh = {}, handbacks = new Set(), keep = [] } = {}) {
  const out = [], seen = new Set(), kept = new Set(keep);
  for (const s of archiveCandidates(rows)) {
    const id = String(s.id);
    if (seen.has(id) || kept.has(id) || !archiveSignal(s, gh, handbacks)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** The GitHub facts githubDone reads, for the candidate rows only, GET-only: the open PRs (all pages; their closing
 *  refs and the sentinel's published watch list) when any candidate names an issue or a PR, then `pulls/<n>` for a
 *  tagged PR not open and `issues/<n>` for a tagged issue no open PR closes. Never throws: { gh, errors }. */
export function gatherGithub(rows, request = api, { account = "" } = {}) {
  const units = archiveCandidates(rows).map(unitOf).filter((u) => u && u.kind !== "task");
  const gh = { prs: [], issues: {} }, errors = [];
  if (!units.length) return { gh, errors };
  const open = [];
  for (let page = 1; page <= 10; page++) {
    const r = request(`pulls?state=open&per_page=100&page=${page}`);
    if (r?.error || !Array.isArray(r?.json)) { errors.push(`open PRs page ${page}: ${r?.error || "no list"}`); break; }
    open.push(...r.json);
    if (r.json.length < 100) break;
  }
  let acct = account;
  if (!acct) { try { acct = readerAccount(); } catch { acct = ""; } }
  const board = open.length ? fetchSentinel(request, { account: acct }) : {};
  if (board.error) errors.push(`sentinel: ${board.error}`);
  for (const p of open) gh.prs.push({ ...prRow(p), closes: closingRefs(p.body).map((x) => x.number), watched: watchState(p.number, board.sentinel) });
  for (const u of units) {
    if (u.kind === "pr" && !gh.prs.some((p) => p.number === u.n)) {
      const r = fetchPr(u.n, request);
      if (r.error) errors.push(r.error); else gh.prs.push({ ...prRow(r.pr), closes: closingRefs(r.pr.body).map((x) => x.number) });
    }
    if (u.kind === "issue" && !(u.n in gh.issues) && !gh.prs.some((p) => (p.closes || []).includes(u.n))) {
      const r = request(`issues/${u.n}`);
      if (r?.error || !r?.json?.state) errors.push(`issue #${u.n}: ${r?.error || "no state"}`); else gh.issues[u.n] = r.json.state;
    }
  }
  return { gh, errors };
}

/** The one `ARCHIVE` line (the list) and the `= orch-launch archive` next line. Pure. */
export function archiveReport(rows, { unread = 0, dir = DEFAULT_DIR, gh = {}, handbacks = new Set(), keep = [] } = {}) {
  const ids = archiveIds(rows, { gh, handbacks, keep });
  const list = ids.length ? `ARCHIVE ${ids.join(" ")}` : "ARCHIVE none";
  const tally = `= orch-launch archive ${ids.length}${unread ? `, ${unread} unread` : ""} — next: ONE subagent archive_session each id, saves each result to ${dir}/archive-<id>.txt, returns \`node tools/ci/orch-launch.mjs digest ${dir}/archive-*.txt\` only`;
  return { ids, lines: [list, tally] };
}

/** The anchor and backup ids (D-081) the Board's routable blocks name, of EVERY account: no account's orchestrator
 *  archives an anchor. `texts`/`authors` as routableBlocks. Pure. */
export function boardAnchors(texts, authors = null) {
  return [...anchorIds(routableBlocks(texts, { authors }).blocks)];
}

function archive(argv, { log, read, request, board }) {
  const files = [], keep = [];
  let ledger = null, ghFile = null, blocksFile = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (!["--sessions", "--handbacks", "--github", "--blocks", "--keep"].includes(a) || !v || v.startsWith("--")) { log(USAGE); return 2; }
    i++;
    if (a === "--sessions") files.push(v);
    else if (a === "--handbacks") ledger = v;
    else if (a === "--github") ghFile = v;
    else if (a === "--blocks") blocksFile = v;
    else if (ID_RE.test(v)) keep.push(v);
    else { log(USAGE); return 2; }
  }
  if (!files.length) { log(USAGE); return 2; }
  const rows = [];
  let unread = 0;
  for (const f of files) {
    try { rows.push(...sessionRows(read(f))); }
    catch (e) { unread++; log(`UNREAD ${f} — ${clip(e.message, 80)}`); }
  }
  // D-081: never archive an orchestrator anchor or its backup. A Board that cannot be read is UNREAD (exit 3): the
  // list then leaves out only --keep ids and the anchor-titled rows archiveSkip drops.
  try {
    const b = blocksFile ? { texts: blockTexts(read(blocksFile)), authors: null } : board();
    if (b.error) throw new Error(b.error);
    keep.push(...boardAnchors(b.texts, b.authors));
  } catch (e) { unread++; log(`UNREAD ${blocksFile || "board #1780"} — ${clip(e.message, 80)}; anchors not excluded: pass --blocks or --keep`); }
  let handbacks = new Set();
  if (ledger) {
    try { handbacks = handbackIds(read(ledger)); }
    catch (e) { if (!/ENOENT/.test(e.message)) { unread++; log(`UNREAD ${ledger} — ${clip(e.message, 80)}`); } }
  }
  let gh = {};
  if (ghFile) {
    try { gh = JSON.parse(read(ghFile)); } catch (e) { unread++; log(`UNREAD ${ghFile} — ${clip(e.message, 80)}`); }
  } else {
    const r = gatherGithub(rows, request);
    gh = r.gh;
    for (const e of r.errors) { unread++; log(`UNREAD github — ${clip(e, 90)}`); }
  }
  for (const l of archiveReport(rows, { unread, gh, handbacks, keep }).lines) log(l);
  return unread ? 3 : 0;
}

/** Widen a brief prompt's `OWNED:` line by the registration paths its NEW files need (#13319, owned-registration.mjs):
 *  returns { prompt, lines } — one `+REG #n` line per added path, one `REG-MISSING #n` lint line when the issue lacked
 *  any, one `REG-PROTECTED #n` line per PROTECTED path (never added: Bryce's config-ok). `reg` is registrationPaths. Pure given `reg`. */
export function widenOwned(n, prompt, reg = registrationPaths) {
  const text = String(prompt || "");
  const m = text.match(/^OWNED:[ \t]*(.*)$/m);
  if (!m || /^none\b/.test(m[1])) return { prompt: text, lines: [] };
  const carve = m[1].indexOf(" (a carve:");
  const list = carve >= 0 ? m[1].slice(0, carve) : m[1];
  const r = reg(pathsFromOwnedLine(list));
  const lines = [];
  if (r.add.length) lines.push(`REG-MISSING #${n} OWNED names ${r.fresh.length} new file(s) but lacks ${r.add.map((a) => a.path).join(", ")} — add them to the issue's Files (OWNED) line`);
  for (const a of r.add) lines.push(`+REG #${n} ${a.path} (${a.kind}) for ${a.for}`);
  for (const p of r.protected) lines.push(`REG-PROTECTED #${n} ${p.path} for ${p.for}: not added — a PROTECTED path needs Bryce's config-ok; say so in the issue`);
  if (!r.add.length) return { prompt: text, lines };
  const line = `OWNED: ${list}, ${ownedSuffix(r.add)}${carve >= 0 ? m[1].slice(carve) : ""}`;
  return { prompt: text.slice(0, m.index) + line + text.slice(m.index + m[0].length), lines };
}

function prep(argv, { log, run, read, write, mkdir, board, self = () => "", scope = () => null, registration = registrationPaths }) {
  const issues = [], specs = [], sessions = [], rest = [];
  let dir = DEFAULT_DIR, admit = null, ask = null, account = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--issue") { String(v || "").split(",").forEach((x) => { const n = x.trim().replace(/^#/, ""); if (n) issues.push(n); }); i++; }
    else if (a === "--spec") { specs.push(v); i++; }
    else if (a === "--dir") { dir = v; i++; }
    else if (a === "--admit") { admit = v; i++; }
    else if (a === "--sessions") { sessions.push(v); i++; }
    else if (a === "--ask") { ask = v; i++; }
    else if (a === "--account") { account = v; i++; }
    else rest.push(a);
  }
  const bare = (v) => !v || String(v).startsWith("--");
  if ((!issues.length && !specs.length) || issues.some((n) => !/^[1-9]\d*$/.test(n)) || specs.some(bare) || admit == null || !sessions.length || sessions.some(bare) ||
    (account != null && bare(account)) || !dir || rest.length) { log(USAGE); return 2; }
  // R4: only the session the Board's newest block names launches; a chat-started orchestrator posts its block first.
  const me = self();
  if (me) {
    let b = null;
    try { b = board(); } catch (e) { b = { error: e.message }; }
    if (!b || b.error) log(`WARN seat unread (${clip(b?.error || "no Board read", 80)}): the newest-block check was skipped; read \`node tools/ci/brief.mjs orchestrator\` before launching`);
    else {
      const no = seatRefusal(me, b.texts, b.authors, scope(account || ""));
      if (no) { log(no); return 3; }
    }
  }
  mkdir(dir);
  // R13: every saved list_sessions page reaches brief.mjs's dup check (its --sessions reads one file).
  let sessionsFile = sessions[0];
  if (sessions.length > 1) {
    const rows = [];
    let unread = 0;
    for (const f of sessions) {
      try { rows.push(...sessionRows(read(f))); } catch (e) { unread++; log(`UNREAD ${f} — ${clip(e.message, 80)}`); }
    }
    if (unread) { log(`= orch-launch prep 0 ready — ${unread} of ${sessions.length} sessions page(s) unread: the dup check needs every page; nothing was rendered`); return 3; }
    sessionsFile = path.join(dir, "sessions.json");
    write(sessionsFile, `${JSON.stringify(rows)}\n`);
  }
  const units = [...issues.map((n) => ({ ref: `#${n}`, n, from: ["--issue", n] })), ...specs.map((f) => ({ ref: f, from: ["--spec", f] }))];
  let refused = 0;
  for (const u of units) {
    const args = ["launch", ...u.from, "--admit", String(admit), "--sessions", sessionsFile, ...(ask ? ["--ask", ask] : []), ...(account ? ["--account", account] : [])];
    const r = parseLaunch(run(args));
    const unit = u.n || (r.args ? unitName(r.args, u.from[1]) : null), ref = u.n ? u.ref : unit || u.ref;
    r.notes.forEach((x) => log(`${x.kind} ${ref} ${x.text}`));
    if (r.error) { refused++; log(`REFUSED ${ref} ${r.error}`); continue; }
    // R12: create_session without environment_id inherits the caller's environment: the orchestrator's, never the role's.
    if (!r.args.environment_id) { refused++; log(`REFUSED ${ref} no environment_id in the CREATE_SESSION args (the fleet role's environment did not resolve${account ? ` for --account ${account}` : ": name the account with --account <key>"}); nothing written`); continue; }
    const w = widenOwned(unit, r.args.prompt, registration);
    w.lines.forEach((l) => log(l));
    if (r.args.prompt != null) r.args.prompt = w.prompt;
    const file = path.join(dir, `${u.n ? `issue-${u.n}` : unit}.json`);
    write(file, `${JSON.stringify(r.args, null, 2)}\n`);
    log(prepLine(unit, file, r.args));
  }
  const stem = specs.length ? "<unit>" : "issue-<n>", glob = specs.length ? "*" : "issue-*";
  log(`= orch-launch prep ${units.length - refused} ready, ${refused} refused — next: ONE subagent passes each ${dir}/${stem}.json to create_session as is, saves each result to ${dir}/${stem}.result.txt, returns \`node tools/ci/orch-launch.mjs digest ${dir}/${glob}.result.txt\` only`);
  return refused ? 3 : 0;
}

function digest(argv, { log, read }) {
  let forced = null;
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--kind") { forced = argv[++i]; if (!["launch", "archive", "notif"].includes(forced)) { log(USAGE); return 2; } }
    else if (argv[i].startsWith("--")) { log(USAGE); return 2; }
    else files.push(argv[i]);
  }
  if (!files.length) { log(USAGE); return 2; }
  const tally = { launch: 0, archive: 0, notif: 0, noise: 0, unread: 0 };
  let remaining = null;
  for (const f of files) {
    let text;
    try { text = read(f); } catch (e) { tally.unread++; log(`UNREAD ${f} — ${clip(e.message, 80)}`); continue; }
    const kind = kindOf(f, text, forced);
    if (kind === "notif") {
      const r = notifLines(text);
      r.lines.forEach((l) => log(l));
      tally.notif += r.lines.length; tally.noise += r.noise;
      if (r.remaining != null) remaining = r.remaining;
    } else {
      const base = path.basename(f);
      const issue = (base.match(/^issue-(\d+)\./) || [])[1];
      const r = sessionLine(kind, text, issue || (kind === "launch" ? (base.match(LAUNCH_RESULT) || [])[1] : undefined));
      log(r.line);
      if (r.ok) tally[kind]++; else tally.unread++;
    }
  }
  log(`= orch-launch digest ${tally.launch} launched, ${tally.archive} archived, ${tally.notif} notifications` +
    `${tally.noise ? ` (${tally.noise} preamble blocks dropped)` : ""}${remaining != null ? `, ${remaining} remaining` : ""}${tally.unread ? `, ${tally.unread} unread` : ""}`);
  return tally.unread ? 3 : 0;
}

export function main(argv, deps = {}) {
  const d = {
    log: console.log,
    read: (f) => fs.readFileSync(f, "utf8"),
    request: api,
    write: (f, t) => fs.writeFileSync(f, t),
    mkdir: (dir) => fs.mkdirSync(dir, { recursive: true }),
    board: () => fetchBoardTexts(),
    self: () => process.env.CLAUDE_CODE_REMOTE_SESSION_ID || "",
    scope: (account) => blockScope({ account }),
    run: (args) => { const r = spawnSync(process.execPath, [BRIEF, ...args], { encoding: "utf8", maxBuffer: 16 << 20 }); return `${r.stdout || ""}\n${r.stderr || ""}`; },
    ...deps,
  };
  const [cmd, ...rest] = argv;
  if (cmd === "prep") return prep(rest, d);
  if (cmd === "archive") return archive(rest, d);
  if (cmd === "digest") return digest(rest, d);
  d.log(USAGE);
  return cmd === "--help" ? 0 : 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exitCode = main(process.argv.slice(2));
