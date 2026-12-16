#!/usr/bin/env node
// orch-launch.mjs — the orchestrator's launch, archive and notification route: one line per session in context.
// @doc Launch/archive/notifications: `prep` writes args, `archive` lists session ids, `digest` one line each.
// @skill dispatcher
//
//   node tools/ci/orch-launch.mjs prep --issue <n> [--issue <n>…] --admit <N> --sessions <list_sessions.json> [--ask "<Bryce's words>"] [--dir <d>]
//   node tools/ci/orch-launch.mjs archive --sessions <list_sessions.json> [--sessions <page>…] [--blocks <comments>] [--keep <session_…>]…
//   node tools/ci/orch-launch.mjs digest <saved result>… [--kind launch|archive|notif]
//
// Why (#10548, fleet transcript review 2026-12-10 finding 2): an orchestrator compacted every 16 to 23 minutes. In
// 53 minutes `archive_session` put 81k characters in context over 24 calls (the whole session record each),
// `ReadNotifications` 107k over 24 reads, and 26 launch prompts about 76k (the brief text read back, then sent).
// An MCP result always lands in the caller's context and a script cannot call an MCP tool, so the route is:
//   1. `prep` (here, in the orchestrator): runs `brief.mjs launch` per issue and writes its CREATE_SESSION args to
//      `<dir>/issue-<n>.json`, printing ONE line per issue; the brief text never enters the orchestrator's context.
//   2. ONE subagent (routines.md §Launch, archive and notifications) makes the MCP calls: create_session with each
//      file's args, archive_session per id, ReadNotifications until 0 remain; it saves each raw result to a file
//      under `<dir>` and returns only `digest`'s output.
//   3. `archive` (#10725 F1): reads the saved `list_sessions` pages and prints ONE `ARCHIVE <id>…` line of the
//      UNOWNED / finished session ids. The orchestrator hands that list to the same subagent; it never calls
//      `archive_session` itself (each result is the whole session record, ~2–3 KB).
//   4. `digest` (run by that subagent): one line per saved result, `LAUNCHED #<n> <session> <status> — <title>`,
//      `ARCHIVED <session> <status> — <title>`, `NOTIF <source> <ref> <kind> — <text>`, then one `= orch-launch` tally.
// Read-only toward GitHub (brief.mjs reads issues and the tip); writes only under `<dir>`. `archive` only reads.
// Exit: 0 ok, 2 usage, 3 a refused issue or an unreadable result (the others still print).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fleetRole, isArchived, normalizeSessionBucket, anchorIds, blockTexts, routableBlocks } from "./lib/roles.mjs";
import { fetchBoardTexts } from "./brief.mjs";
import { extractPage } from "./session-transcript.mjs";

export const DEFAULT_DIR = "artifacts/tmp/orch/launch";
const BRIEF = path.join(path.dirname(fileURLToPath(import.meta.url)), "brief.mjs");
const WIDTH = 110;
const USAGE = "usage: node tools/ci/orch-launch.mjs prep --issue <n> [--issue <n>…] --admit <N> --sessions <file> [--ask \"<words>\"] [--dir <d>]\n" +
  "       node tools/ci/orch-launch.mjs archive --sessions <list_sessions.json> [--sessions <page>…] [--blocks <comments>] [--keep <session_…>]…\n" +
  "       node tools/ci/orch-launch.mjs digest <saved result>… [--kind launch|archive|notif]\n" +
  "  prep     brief.mjs launch per issue; writes <dir>/issue-<n>.json (create_session args, as is); one PREP or REFUSED line each\n" +
  "  archive  one ARCHIVE line of UNOWNED / finished session ids from the saved list_sessions pages (the orchestrator\n" +
  "           hands that list to the subagent; it never calls archive_session itself)\n" +
  "           never an orchestrator anchor or its backup (#12649: the Board's blocks, or --blocks <saved #1780\n" +
  "           comments>) nor a --keep id\n" +
  "  digest   a saved create_session / archive_session / ReadNotifications result → one line each (kind from --kind, else the\n" +
  "           file name: issue-<n>.result.* is a launch, archive-*.* an archive, notif-*.* notifications; else sniffed)\n" +
  `  --dir    default ${DEFAULT_DIR} (prep writes there; archive names it in the next line)\n` +
  "exit: 0 ok, 2 usage, 3 a refused issue or an unreadable result";

const SESSION_RE = /\bsession_[A-Za-z0-9]{8,}\b/;

/** One line, collapsed whitespace, at most `w` characters. Pure. */
export function clip(s, w = WIDTH) {
  const t = String(s ?? "").replace(/<[^>]{0,200}>/g, " ").replace(/\s+/g, " ").trim();
  return t.length > w ? `${t.slice(0, w - 1)}…` : t;
}

/** The `CREATE_SESSION: {…}` args from `brief.mjs launch` output, or { error } with its `= brief` verdict line. Pure. */
export function parseLaunch(stdout) {
  const lines = String(stdout || "").split("\n");
  const cs = lines.find((l) => l.startsWith("CREATE_SESSION: "));
  if (cs) {
    try { return { args: JSON.parse(cs.slice("CREATE_SESSION: ".length)) }; } catch (e) { return { error: `CREATE_SESSION unparsable: ${e.message}` }; }
  }
  const verdict = [...lines].reverse().find((l) => l.startsWith("= brief")) || lines.filter(Boolean).pop() || "no output";
  return { error: clip(verdict, 160) };
}

/** The PREP line for written args. Pure. */
export function prepLine(n, file, args) {
  const model = args.model || "inherited";
  const env = args.environment_id ? args.environment_id.slice(0, 14) : "env?";
  return `PREP #${n} ${file} ${env} model=${model} prompt=${String(args.prompt || "").length}c — ${clip(args.title, 70)}`;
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
  const head = kind === "archive" ? "ARCHIVED" : `LAUNCHED${issue ? ` #${issue}` : ""}`;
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

/** The digest kind for a file: --kind, else its name, else sniffed from the text. Pure. */
export function kindOf(file, text, forced) {
  if (forced) return forced;
  const base = path.basename(file);
  if (/^issue-\d+\.result/.test(base) || /^launch-/.test(base)) return "launch";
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

/** A row the archive list must leave out: already archived, mid-turn, failed or disconnected, or a fleet
 *  session the orchestrator does not archive (itself, an anchor, the sentinel, the shepherd). Pure. */
function archiveSkip(s) {
  if (isArchived(s)) return true;
  const bucket = normalizeSessionBucket(s?.status_bucket);
  if (bucket === "working" || bucket === "blocked" || bucket === "failed") return true;
  if (s?.connection_status === "disconnected") return true;
  if (fleetRole(s)) return true;
  return isOrchestrator(s);
}

/** UNOWNED / finished: the summary carries `UNOWNED #<n>` or `DONE` (the hand-backs the orchestrator archives on),
 *  or `post_turn_summary.status_category` is `finished`. Pure. */
function archiveSignal(s) {
  const text = summaryOf(s);
  if (HAND_UNOWNED.test(text) || HAND_DONE.test(text)) return true;
  return /^finished$/i.test(String(s?.post_turn_summary?.status_category || ""));
}

/** Session ids to archive, in page order, once each. `keep`: ids never listed whatever their summary or status
 *  (the orchestrator anchor and its backup, #12649). Pure. */
export function archiveIds(rows, { keep = [] } = {}) {
  const out = [], seen = new Set(), kept = new Set(keep);
  for (const s of rows || []) {
    const id = String(s?.id || "");
    if (!ID_RE.test(id) || seen.has(id) || kept.has(id) || archiveSkip(s) || !archiveSignal(s)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** The one `ARCHIVE` line (the list) and the `= orch-launch archive` next line. Pure. */
export function archiveReport(rows, { unread = 0, dir = DEFAULT_DIR, keep = [] } = {}) {
  const ids = archiveIds(rows, { keep });
  const list = ids.length ? `ARCHIVE ${ids.join(" ")}` : "ARCHIVE none";
  const tally = `= orch-launch archive ${ids.length}${unread ? `, ${unread} unread` : ""} — next: ONE subagent archive_session each id, saves each result to ${dir}/archive-<id>.txt, returns \`node tools/ci/orch-launch.mjs digest ${dir}/archive-*.txt\` only`;
  return { ids, lines: [list, tally] };
}

/** The anchor and backup ids (#12649) the Board's routable blocks name, of EVERY account: no account's orchestrator
 *  archives an anchor. `texts`/`authors` as routableBlocks. Pure. */
export function boardAnchors(texts, authors = null) {
  return [...anchorIds(routableBlocks(texts, { authors }).blocks)];
}

function archive(argv, { log, read, board }) {
  const files = [], keep = [];
  let blocksFile = null;
  for (let i = 0; i < argv.length; i++) {
    if (["--sessions", "--blocks", "--keep"].includes(argv[i])) {
      if (!argv[i + 1] || argv[i + 1].startsWith("--")) { log(USAGE); return 2; }
      const v = argv[++i];
      if (argv[i - 1] === "--sessions") files.push(v);
      else if (argv[i - 1] === "--blocks") blocksFile = v;
      else if (ID_RE.test(v)) keep.push(v);
      else { log(USAGE); return 2; }
    } else { log(USAGE); return 2; }
  }
  if (!files.length) { log(USAGE); return 2; }
  const rows = [];
  let unread = 0;
  for (const f of files) {
    try { rows.push(...sessionRows(read(f))); }
    catch (e) { unread++; log(`UNREAD ${f} — ${clip(e.message, 80)}`); }
  }
  // #12649: never archive an orchestrator anchor or its backup. A Board that cannot be read is UNREAD (exit 3): the
  // list then leaves out only --keep ids and the anchor-titled rows archiveSkip drops.
  try {
    const b = blocksFile ? { texts: blockTexts(read(blocksFile)), authors: null } : board();
    if (b.error) throw new Error(b.error);
    keep.push(...boardAnchors(b.texts, b.authors));
  } catch (e) { unread++; log(`UNREAD ${blocksFile || "board #1780"} — ${clip(e.message, 80)}; anchors not excluded: pass --blocks or --keep`); }
  for (const l of archiveReport(rows, { unread, keep }).lines) log(l);
  return unread ? 3 : 0;
}

function prep(argv, { log, run, write, mkdir }) {
  const issues = [], rest = [];
  let dir = DEFAULT_DIR, admit = null, sessions = null, ask = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--issue") { String(v || "").split(",").forEach((x) => { const n = x.trim().replace(/^#/, ""); if (n) issues.push(n); }); i++; }
    else if (a === "--dir") { dir = v; i++; }
    else if (a === "--admit") { admit = v; i++; }
    else if (a === "--sessions") { sessions = v; i++; }
    else if (a === "--ask") { ask = v; i++; }
    else rest.push(a);
  }
  if (!issues.length || issues.some((n) => !/^[1-9]\d*$/.test(n)) || admit == null || !sessions || !dir || rest.length) { log(USAGE); return 2; }
  mkdir(dir);
  let refused = 0;
  for (const n of issues) {
    const args = ["launch", "--issue", n, "--admit", String(admit), "--sessions", sessions, ...(ask ? ["--ask", ask] : [])];
    const r = parseLaunch(run(args));
    if (r.error) { refused++; log(`REFUSED #${n} ${r.error}`); continue; }
    const file = path.join(dir, `issue-${n}.json`);
    write(file, `${JSON.stringify(r.args, null, 2)}\n`);
    log(prepLine(n, file, r.args));
  }
  log(`= orch-launch prep ${issues.length - refused} ready, ${refused} refused — next: ONE subagent passes each ${dir}/issue-<n>.json to create_session as is, saves each result to ${dir}/issue-<n>.result.txt, returns \`node tools/ci/orch-launch.mjs digest ${dir}/issue-*.result.txt\` only`);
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
      const issue = (path.basename(f).match(/^issue-(\d+)\./) || [])[1];
      const r = sessionLine(kind, text, issue);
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
    write: (f, t) => fs.writeFileSync(f, t),
    mkdir: (dir) => fs.mkdirSync(dir, { recursive: true }),
    board: () => fetchBoardTexts(),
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
