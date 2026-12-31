#!/usr/bin/env node
/**
 * @doc Rebuild scratch/orch/ (playbook, Needs, state, sessions, PR board) from #1780, #7148 and saved MCP pages.
 * @section runner
 * @skill dispatcher
 *
 * Why (#8019 D1, drop 6): the orchestrator's working files live in gitignored scratch/orch/, so every successor and
 * every fresh container rebuilt state.json and sessions.json by hand (2026-11-30 11:02–11:37Z, 2026-12-01 16:48Z and
 * 17:24Z), and routine prompts named helpers no tracked tool wrote. GitHub holds the record; this is the one command
 * that turns it back into the files the routines and `status-board.mjs` read:
 *
 *   OVERNIGHT.md   the living-playbook mirror on the Board issue (#1780; the comment starting `## Living playbook`)
 *   needs-body.md  the `Needs Bryce` / `Overnight needs` comment on #7148
 *   state.json     status-board's state: orchestrator (newest ```orchestrator block), rotation and handoff URLs,
 *                  routines, needs[] parsed from the Needs comment, screens and statusUrl, playbook {comment, bytes}
 *   sessions.json  non-archived rows of the saved `list_sessions` pages (the MCP list is not reachable from a shell)
 *   pr-board.json  `node tools/ci/pr-board.mjs --json`
 *   bus.json       #8679's latest comment cursor and the requests without a matching ACK
 *
 *   node tools/ci/orch-restore.mjs [--dir scratch/orch] [--sessions <saved list_sessions page> ...] [--board <file> | --no-board]
 *   node tools/ci/orch-restore.mjs --offline <board comments.json> <needs comments.json> [--bus <bus comments.json>] ...
 *   node tools/ci/orch-restore.mjs --bus-only [--bus <bus comments.json>] [--host codex]
 *   node tools/ci/orch-restore.mjs --needs-only [--offline <board> <needs comments.json>]                # print the Needs list
 *   node tools/ci/orch-restore.mjs --asks [--offline <board> <needs comments.json>] [--taps <file>] [--carry <file>]
 *                                  # Bryce's /needs (#13328): every open ask, oldest first, one line each; writes nothing
 *   node tools/ci/orch-restore.mjs --list                                                       # the paths it writes (ORCH_WRITES)
 *
 * --host codex (D-083, #12917): the bus reader is the newest Codex orchestrator block's `session: codex:<id>` (or
 * APEX_CODEX_SESSION), so bus.json lists the requests to `codex` / that id, never Claude's. A `codex:` block is never a
 * Claude session: state.json keeps the newest Claude block as `orchestrator` and names the Codex one as `codex`.
 * A state.json already in --dir keeps its `screens` and `notes` (they are the orchestrator's own); every other key is
 * rebuilt. Without --sessions, sessions.json is left as it is (or written as [] when absent) and a warning says so.
 * `brief.mjs lint --routine` refuses a routine prompt or hand-off naming a scratch/ path outside ORCH_WRITES.
 * Read-only on GitHub (`gh api` GETs). Exit: 0 written, 2 bad args or unreadable input, 3 a GitHub read failed.
 */
import { execFileSync, spawn } from "node:child_process";
import { batchGet, loadStore, saveStore } from "../lib/pr-snapshot.mjs";
import { ghExec } from "../lib/gh-cli.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseOrchestratorBlocks, newestBlock, sessionHost, isArchived, trustedAuthor, blockScope, scopeBlocks } from "./lib/roles.mjs";
import { sessionsFrom } from "./child-health.mjs";
import { busActorKey, isBusActor, isBusDestination, matchesBusDestination } from "./lib/bus-routing.mjs";
import { isOrchestrator } from "../../.claude/hooks/session-ctx.mjs";

const REPO = "brycejmurrin/f1-game";
export const BOARD_ISSUE = 1780;
export const NEEDS_ISSUE = 7148;
export const BUS_ISSUE = 8679;
/** The playbook mirror's ceiling (#8019 D2): dated state only, newest 24 h. status-board warns above it. */
export const MIRROR_MAX_BYTES = 8192;
/** The orchestrator's files under scratch/orch/ that a tracked tool writes: this script, `pr-board.mjs --json >`
 *  and `status-board.mjs` (its page and try-cache). A routine prompt may name only these (brief.mjs lint --routine). */
export const ORCH_WRITES = Object.freeze([
  "scratch/orch/OVERNIGHT.md",
  "scratch/orch/needs-body.md",
  "scratch/orch/state.json",
  "scratch/orch/sessions.json",
  "scratch/orch/pr-board.json",
  "scratch/orch/try-cache.json",
  "scratch/orch/status/board.html",
  "scratch/orch/bus.json",
]);

const MIRROR_RE = /^\s*#{1,3}\s*Living playbook\b/i;
const NEEDS_RE = /^\s*(?:#{1,3}\s*)?(?:Needs Bryce|Overnight needs)\b/i;
const HANDOFF_RE = /^\s*#{1,3}\s*(?:Orchestrator\s+)?hand-?off\b/i;
const ARTIFACT_RE = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+/;
const stamp = (c) => Date.parse(c?.updated_at || c?.created_at || 0) || 0;
const newest = (list) => list.reduce((a, c) => (!a || stamp(c) >= stamp(a) ? c : a), null);

/** The newest comment whose body starts with the playbook heading. Pure. */
export const findMirror = (comments) => newest((comments || []).filter((c) => MIRROR_RE.test(String(c?.body || ""))));
/** The newest `Needs Bryce` / `Overnight needs` comment. Pure. */
export const findNeeds = (comments) => newest((comments || []).filter((c) => NEEDS_RE.test(String(c?.body || ""))));
/** The newest orchestrator hand-off comment (`## Orchestrator hand-off …` / `## Hand-off for …`). Pure. */
export const findHandoff = (comments) => newest((comments || []).filter((c) => HANDOFF_RE.test(String(c?.body || ""))));

/** `- [what](link) — decision` lines of a Needs body → [{ what, link, decision }]. Pure. */
export function parseNeeds(body) {
  const out = [];
  for (const line of String(body || "").split("\n")) {
    const m = /^\s*[-*]\s+\[(.+?)\]\((https?:\/\/[^)\s]+)\)\s*(?:[—–-]\s*(.*))?$/.exec(line);
    if (m) out.push({ what: m[1].trim(), link: m[2], decision: (m[3] || "").trim() });
  }
  return out;
}

/** The text of the last ```orchestrator fence in a body. Pure. */
const newestBlockText = (body) => [...String(body || "").matchAll(/```orchestrator[ \t]*\n([\s\S]*?)```/g)].pop()?.[1] || "";

/** The comment carrying the newest ```orchestrator block, and that block; a comment by a non-Board login (#10511 H5-1)
 *  is never one, nor a block of another account than `scope`'s (lib/roles.mjs blockScope; null: any). `host`: "claude"
 *  (default) or "codex" blocks only (D-083). Pure. */
export function newestRotation(comments, scope = null, { host = "claude" } = {}) {
  let best = null;
  for (const c of comments || []) {
    if (!trustedAuthor(c?.user?.login)) continue;
    const blocks = scopeBlocks(parseOrchestratorBlocks([String(c?.body || "")]).blocks, scope);
    const b = newestBlock(blocks, { host });
    if (b && (!best || (Date.parse(b.at) || 0) >= (Date.parse(best.block.at) || 0))) best = { comment: c, block: b };
  }
  return best;
}

/** The routines a block's `triggers:` line names, with the `(:34 FULL)` note a hand-written block carries:
 *  [{ what, when, id }]. Pure. */
export function routinesOf(body) {
  const line = /^\s*triggers\s*:\s*(.*)$/m.exec(String(body || ""));
  const out = [];
  for (const m of String(line?.[1] || "").matchAll(/(trig_[A-Za-z0-9]+)(?:\s*\(([^)]*)\))?/g)) {
    const note = String(m[2] || "");
    out.push({ what: /\b(FULL|LIGHT)\b/i.exec(note)?.[1]?.toUpperCase() || "routine", when: /:\d{2}/.exec(note)?.[0] || "", id: m[1] });
  }
  return out;
}

/** list_sessions rows → sessions.json rows (status-board's shape), archived ones dropped. Pure. */
export function sessionRows(rows) {
  const gone = (s) => isArchived(s) || /archived/i.test(String(s.session_status || ""));
  return (rows || []).filter((s) => s && s.id && !gone(s)).map((s) => ({
    id: s.id, title: s.title || "", session_status: s.session_status || "", status_bucket: s.status_bucket || "",
    created_at: s.created_at || null, updated_at: s.updated_at || null, tags: s.tags || [], model: s.model || "",
    parent_session_id: s.parent_session_id || null,
    doing: s.task_summary || s.post_turn_summary?.status_detail || s.post_turn_summary?.recent_action || "",
    ...(s.ctx ? { ctx: s.ctx } : {}),
  }));
}

/** The integer on a block's `compactions:` line, else null. Pure. */
export function compactionCountFromBlock(body) {
  const m = /^\s*compactions\s*:\s*(\d+)\s*$/im.exec(String(body || ""));
  return m ? Number(m[1]) : null;
}

/** Saved `list_events` rows (kind `other`, type `compaction`) → how many compactions the session took. Pure. */
export function compactionCountFromEvents(events) {
  let n = 0;
  for (const ev of events || []) {
    if (!ev?.other) continue;
    const b = ev.other.internal_anthropic_catchall || ev.other;
    if (String(b.type || "").toLowerCase() === "compaction") n++;
  }
  return n;
}

/** One human-readable compaction tally for the restore summary line; never `null`. Pure. */
export function compactionsLabel({ rot, state, events = null } = {}) {
  const counted = state?.compactions;
  if (counted && Number.isFinite(Number(counted.count))) return `compactions ${Number(counted.count)}`;
  if (!rot) return "compactions 0 (no block)";
  const fromBlock = compactionCountFromBlock(newestBlockText(rot.comment?.body || ""));
  if (fromBlock != null) return `compactions ${fromBlock}`;
  if (events != null) return `compactions ${compactionCountFromEvents(events)}`;
  return "compactions unknown";
}

/** status-board's state.json from the two issues' comments. `prev` (the old state.json) lends screens and notes. Pure. */
export function restoreState({ boardComments = [], needsComments = [], prev = {}, now = Date.now(), scope = null, events = null }) {
  const rot = newestRotation(boardComments, scope);
  const codex = newestRotation(boardComments, scope, { host: "codex" });
  const handoff = findHandoff(boardComments);
  const mirror = findMirror(boardComments);
  const needs = findNeeds(needsComments);
  const statusUrl = [needs?.body, mirror?.body, handoff?.body].map((b) => ARTIFACT_RE.exec(String(b || ""))?.[0]).find(Boolean) || prev.statusUrl || null;
  const problems = [];
  if (!rot && !codex) problems.push(`no \`\`\`orchestrator block on #${BOARD_ISSUE} in the comments read`);
  if (!mirror) problems.push(`no \`## Living playbook\` comment on #${BOARD_ISSUE} in the comments read`);
  if (!needs) problems.push(`no \`Needs Bryce\` comment on #${NEEDS_ISSUE} in the comments read`);
  const mirrorBytes = mirror ? Buffer.byteLength(String(mirror.body || "")) : 0;
  const blockN = rot ? compactionCountFromBlock(newestBlockText(rot.comment.body)) : null;
  let compactions = prev.compactions;
  if (blockN != null && rot?.block.session) compactions = { session: rot.block.session, count: blockN };
  else if (events != null && rot?.block.session) compactions = { session: rot.block.session, count: compactionCountFromEvents(events) };
  const state = {
    orchestrator: rot?.block.session || prev.orchestrator || "",
    codex: codex?.block.session || prev.codex || "",
    rotation: rot?.comment.html_url || prev.rotation || "",
    handoff: handoff?.html_url || prev.handoff || "",
    routines: rot ? routinesOf(newestBlockText(rot.comment.body)) : prev.routines || [],
    needs: needs ? parseNeeds(needs.body) : prev.needs || [],
    screens: prev.screens || null,
    statusUrl,
    playbook: mirror ? { comment: mirror.id, url: mirror.html_url || "", bytes: mirrorBytes } : prev.playbook || null,
    notes: prev.notes || [],
    ...(compactions ? { compactions } : {}),
    restored: { at: new Date(now).toISOString(), by: "tools/ci/orch-restore.mjs", problems },
  };
  return { state, mirror, needs, problems, mirrorBytes, rot };
}

/** The orchestrator rotates after its ROTATE_AT-th compaction in place (Bryce, 2026-12-14 06:41Z, #11894 m2: 3; raised to 6 by Bryce 2026-12-17, D-082;
 *  dispatcher rotation.md §Threshold). */
export const ROTATE_AT = 6;
/** A Codex thread rotates at the same count (#12903): it counts its own compactions in the PR Hand-off
 *  (steward host-watch.md §Codex thread rotation, which a unit test pins to this constant). */
export const CODEX_ROTATE_AT = ROTATE_AT;

/** One more compaction for `session` on top of state.json's `compactions` (a new session restarts at 1). Pure. */
export function countCompaction(prev, session) {
  const c = prev?.compactions;
  return { session, count: c && c.session === session ? (Number(c.count) || 0) + 1 : 1 };
}

/** The `= ` line the compact-resume hook surfaces (it prints only the LAST `= ` line): ROTATE from the ROTATE_AT-th
 *  compaction on, else null. Pure. */
export function rotateLine(c) {
  if (!c || c.count < ROTATE_AT) return null;
  return `= orch-restore ROTATE — compaction ${c.count} in place for ${c.session} (rotate at ${ROTATE_AT}): write the hand-off and rotate now (skill dispatcher references/rotation.md §Orchestrator rotation; depth 6+: its step 3)`;
}

const busFence = /^\s*```bus[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*(?:\r?\n|$)/i;
const replyKinds = new Set(["ACTIVE", "FALLBACK", "HANDBACK", "HANDOFF", "ASK", "REPORT"]);
/** A `TO: claude|all` block is a request "whatever its KIND" (dispatcher routines.md §REQUESTS 1); only an ACK answers.
 *  replyKinds missed HELLO, DONE and ROTATE (other-hosts.md §Bus), and the live bus also carries FYI, NOTICE, QUESTION
 *  and REQUEST (#12072 row 4). From ALL_KINDS_SINCE every named KIND but ACK is one; before it only replyKinds, so the
 *  ten DONE blocks of 2026-12-04..11 that nobody ACKed (they were never listed) stay history, not a backlog. */
export const ALL_KINDS_SINCE = "2026-12-15T00:00:00Z";
/** Does a block of `kind` posted at `at` await an ACK? Pure. */
export const replyKind = (kind, at) => replyKinds.has(kind)
  || (Boolean(kind) && kind !== "ACK" && Date.parse(at) >= Date.parse(ALL_KINDS_SINCE));

/** Every `ACK-ID:` line of the given texts, in order: one ACK may answer several requests (#12827 T2; a non-global exec
 *  cleared the first). Hosts write the line inside the fence or after it, so both bus readers pass both (#15580). Pure. */
export const busAckIds = (...texts) => texts.flatMap((text) =>
  [...text.matchAll(/^[ \t]*ACK-ID:[ \t]*(\d+)[ \t]*\r?$/gm)].map((m) => Number(m[1])));

function busMessage(comment) {
  const body = String(comment.body || "");
  const fence = busFence.exec(body);
  if (!fence) return null;
  const fields = Object.fromEntries([...fence[1].matchAll(/^[ \t]*(FROM|TO|KIND|RE)[ \t]*:[ \t]*([^\r\n]+)$/gim)]
    .map(([, name, value]) => [name.toUpperCase(), value.trim()]));
  if (!isBusActor(fields.FROM ?? "") || !isBusDestination(fields.TO ?? "")) return null;
  const detail = body.slice(fence[0].length);
  const refs = [...detail.matchAll(/https:\/\/github\.com\/brycejmurrin\/f1-game\/issues\/8679#issuecomment-(\d+)\b/g)];
  const explicit = busAckIds(fence[1], detail);
  const legacy = /^c(\d+)(?=[ \t]|$)/.exec(fields.RE ?? "")?.[1] ?? (refs.length === 1 ? refs[0][1] : null);
  return { id: comment.id, createdAt: comment.created_at, from: busActorKey(fields.FROM), to: busActorKey(fields.TO),
    kind: fields.KIND?.toUpperCase(), replyTo: explicit.length ? explicit : [Number(legacy)], explicit: explicit.length > 0 };
}

/** The bus identity of an orchestrator session (D-083): `codex:<id>` / `antigravity:<id>` read as that host and address;
 *  anything else as host claude, `claude:<session>` (none: the bare host). Pure. */
export function busSelf(session) {
  const s = String(session || "");
  if (s === "codex") return { host: "codex", actor: undefined };
  if (sessionHost(s) === "codex") return { host: "codex", actor: s };
  if (s === "antigravity") return { host: "antigravity", actor: undefined };
  if (sessionHost(s) === "antigravity") return { host: "antigravity", actor: s };
  return { host: "claude", actor: s ? busActorKey(`claude:${s}`) : undefined };
}

/** Rebuild from GitHub receipts every time. The scan cursor orders comments at the same second. ACKs determine
 *  which requests were handled, even after an interruption between posting an ACK and saving local state.
 *  `session` is the reader: a Claude session id, or a `codex:<id>` (D-083: the requests to `codex` / that id). */
export function restoreBus(comments, session, now = Date.now()) {
  if (!Array.isArray(comments) || comments.some((c) => !Number.isSafeInteger(c?.id) || c.id <= 0
      || !Number.isFinite(Date.parse(c.created_at)) || typeof c.body !== "string")) {
    throw new Error("malformed orchestrator bus comments");
  }
  const unique = [...new Map(comments.map((c) => [c.id, c])).values()];
  const list = unique.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  const pending = new Map();
  const { host, actor } = busSelf(session);
  for (const c of list) {
    const m = busMessage(c);
    if (!m) continue;
    if (m.kind === "ACK" && m.from.split(":")[0] === host) {
      for (const id of m.replyTo) {
        const original = pending.get(id);
        if (original && (!original.to.includes(":") || original.to === m.from)
            && (m.to === original.from || m.to === original.from.split(":")[0] || (m.to === "all" && m.explicit))) {
          pending.delete(id); // `TO: all` clears only with an exact `ACK-ID:` line (12-08: 10 such ACKs never matched)
        }
      }
    } else if (replyKind(m.kind, m.createdAt) && m.from.split(":")[0] !== host
        && matchesBusDestination(m.to, host, actor)) {
      pending.set(m.id, { ...m, url: `https://github.com/${REPO}/issues/${BUS_ISSUE}#issuecomment-${m.id}` });
    } else if (actor && replyKind(m.kind, m.createdAt) && m.to === actor && m.from !== actor) {
      // A predecessor can address its successor (same host) directly. The successor can acknowledge that handoff.
      pending.set(m.id, { ...m, url: `https://github.com/${REPO}/issues/${BUS_ISSUE}#issuecomment-${m.id}` });
    }
  }
  const last = list.at(-1);
  return { checkedAt: new Date(now).toISOString(), reader: actor || host, cursor: last ? { createdAt: last.created_at, commentId: last.id } : null,
    pending: [...pending.values()] };
}

/** A read-only tool's stdout; a non-zero exit with output (pr-board/config-carry exit 1 = "lines to act on") still
 *  counts as read. */
const runTool = (args) => {
  try { return execFileSync(process.execPath, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 300000, maxBuffer: 64 << 20 }); }
  catch (e) { if (e.status === 1 && e.stdout) return String(e.stdout); throw e; }
};
const ghGet = (p) => JSON.parse(ghExec(["api", p], { stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }));
/** Every comment updated in the last `days` days (`per_page=100&page=N`, never --paginate). Pass null for the full
 *  history (the bus needs prior ACKs). */
export function issueComments(n, { days = 7, get = ghGet, now = Date.now() } = {}) {
  const since = days == null ? "" : `since=${new Date(now - days * 864e5).toISOString().slice(0, 19)}Z&`;
  const all = [];
  for (let page = 1; page <= 30; page++) {
    const rows = get(`repos/${REPO}/issues/${n}/comments?${since}per_page=100&page=${page}`);
    if (!Array.isArray(rows)) throw new Error(`#${n} returned malformed comments`);
    all.push(...rows);
    if (rows.length < 100) return all;
  }
  throw new Error(`#${n} comment history exceeds the page limit`);
}

/** The bus's own ETag store (#13685 3): its full pages never change, so each revalidates as a 304. */
export const BUS_ETAGS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../artifacts/pr-snapshot/bus-etags.json");

/** The bus's full comment history (#13685 3): every page in ONE `curl --parallel` round with the bus ETag store, where
 *  the serial read was a page per round trip each run. `count` is the issue's comment count; a page the round missed,
 *  or any round that cannot run, falls back to issueComments' serial read. */
export function busHistory({ get = ghGet, batch = batchGet, file = BUS_ETAGS, load = loadStore, save = saveStore, now = Date.now() } = {}) {
  const count = get(`repos/${REPO}/issues/${BUS_ISSUE}`)?.comments;
  const pages = Number.isSafeInteger(count) && count >= 0 ? Math.max(1, Math.ceil(count / 100)) : 0;
  if (pages && pages <= 30) {
    const urls = Array.from({ length: pages }, (_, i) => `https://api.github.com/repos/${REPO}/issues/${BUS_ISSUE}/comments?per_page=100&page=${i + 1}`);
    const store = load(file);
    let got = null;
    try { got = batch(urls, { store }); } catch { got = null; }
    if (got) {
      save(store, file);
      const rows = urls.map((u) => got.get(u)?.json);
      // Full pages, a short last one, ids ascending; else the round missed a page or raced a post: read it serially.
      const whole = rows.every((r, i) => Array.isArray(r) && (i < pages - 1 ? r.length === 100 : r.length < 100));
      const flat = whole ? rows.flat() : [];
      if (whole && flat.every((c, i) => Number.isSafeInteger(c?.id) && (i === 0 || c.id > flat[i - 1].id))) return flat;
    }
  }
  return issueComments(BUS_ISSUE, { days: null, get, now });
}

/** pr-board.mjs --json started in the background (#13685 3), so it runs while the Board, Needs and Bus reads do.
 *  stdout/stderr go to files (a pipe would stall a large board); `wait()` blocks until its exit and returns stdout,
 *  or throws like execFileSync (`e.stdout` kept for the degraded-rows exit 4); `cancel()` stops it. */
export function startBoard(dir, { timeoutMs = 600000, script = path.join(path.dirname(fileURLToPath(import.meta.url)), "pr-board.mjs") } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `.pr-board.${process.pid}`);
  const [out, err, code] = [`${base}.out`, `${base}.err`, `${base}.code`];
  fs.rmSync(code, { force: true });
  const child = spawn("sh", ["-c", '"$0" "$1" --json > "$2" 2> "$3"; echo $? > "$4.tmp" && mv "$4.tmp" "$4"', process.execPath, script, out, err, code],
    { stdio: "ignore" });
  child.on("error", () => {});
  const clean = () => [out, err, code, `${code}.tmp`].forEach((f) => fs.rmSync(f, { force: true }));
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  return {
    wait() {
      const until = Date.now() + timeoutMs;
      while (!fs.existsSync(code)) {
        if (Date.now() > until) { try { child.kill(); } catch { /* gone */ } clean(); throw new Error(`pr-board.mjs --json timed out after ${timeoutMs} ms`); }
        Atomics.wait(sleep, 0, 0, 100);
      }
      const status = Number(fs.readFileSync(code, "utf8").trim());
      const stdout = fs.readFileSync(out, "utf8"), stderr = fs.existsSync(err) ? fs.readFileSync(err, "utf8") : "";
      clean();
      if (status !== 0) throw Object.assign(new Error(`pr-board.mjs --json exited ${status}: ${stderr.split("\n")[0]}`), { stdout, status });
      return stdout;
    },
    cancel() { try { child.kill(); } catch { /* gone */ } clean(); },
  };
}

/** Who reads the bus: for `--host codex` APEX_CODEX_SESSION (a `codex:<id>`), else the newest Codex block on the Board
 *  (read here when --bus-only skipped it), else the bare host `codex`; for `--host antigravity` APEX_ANTIGRAVITY_SESSION
 *  (an `antigravity:<id>`), else the newest Antigravity block, else `antigravity`; otherwise the Claude session env, else
 *  the newest Claude block. */
function busReader(host, { env, boardComments, get, now }) {
  if (host === "codex") {
    if (sessionHost(env.APEX_CODEX_SESSION) === "codex") return env.APEX_CODEX_SESSION;
    const board = boardComments ?? issueComments(BOARD_ISSUE, { get, now });
    return newestRotation(board, blockScope({ env }), { host: "codex" })?.block.session || "codex";
  }
  if (host === "antigravity") {
    if (sessionHost(env.APEX_ANTIGRAVITY_SESSION) === "antigravity") return env.APEX_ANTIGRAVITY_SESSION;
    const board = boardComments ?? issueComments(BOARD_ISSUE, { get, now });
    return newestRotation(board, blockScope({ env }), { host: "antigravity" })?.block.session || "antigravity";
  }
  return env.CLAUDE_CODE_REMOTE_SESSION_ID || newestRotation(boardComments, blockScope({ env }))?.block.session;
}

/** The newest Board block's `asks:` items (`asks: #11148 config-ok, #12001 decision`; `none` → []). Pure. */
export function blockAsks(boardComments, scope = null) {
  const r = newestRotation(boardComments, scope);
  const line = /^\s*asks\s*:\s*(.*?)\s*$/m.exec(newestBlockText(r?.comment?.body))?.[1] || "";
  if (!line || /^none\b/i.test(line)) return [];
  // Split on top-level `,` and `;` only: `#1 config-ok (PROTECTED, Bryce); #2 decision` is two items.
  const items = [];
  let depth = 0, cur = "";
  for (const ch of line) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if ((ch === "," || ch === ";") && !depth) { items.push(cur); cur = ""; } else cur += ch;
  }
  items.push(cur);
  return items.map((x) => x.trim()).filter(Boolean).map((x) => {
    const n = /#(\d+)/.exec(x)?.[1];
    return { what: x, link: n ? `https://github.com/${REPO}/issues/${n}` : "", n: n ? Number(n) : null, at: r.block.at || "" };
  });
}

/**
 * Bryce's /needs list (#13328): the Needs comment's rows, the newest Board block's `asks:`, pr-board --taps' `TAP #n`
 * lines and config-carry's protected rows, joined and deduped by PR/issue number, oldest first (a row with no time
 * sorts last). Each row: { kind: decision|ask|tap|protected, n, what, link, act } where `act` is the exact label to tap
 * or the text to paste. Never applies anything. Pure.
 */
export function asksList({ needsRows = [], needsAt = "", block = [], taps = "", carry = "" } = {}) {
  const out = [], seen = new Set();
  const numOf = (link) => Number(/\/(?:issues|pull)\/(\d+)/.exec(String(link || ""))?.[1]) || null;
  const add = (r) => { const k = r.n ? `#${r.n}` : r.what; if (seen.has(k)) return; seen.add(k); out.push(r); };
  for (const x of needsRows) add({ kind: "decision", n: numOf(x.link), what: x.what, link: x.link, act: x.decision || "reply on the link", at: needsAt });
  for (const line of String(taps).split("\n")) {
    const m = /^TAP #(\d+) (.+?) — (.*?)(?: \(refused (.*)\))?$/.exec(line.trim());
    if (m) add({ kind: "tap", n: Number(m[1]), what: m[3], link: `https://github.com/${REPO}/pull/${m[1]}`, act: `add label${m[2].includes("+") ? "s" : ""} ${m[2].replace(/ \+ /g, ", ")}`, at: "" });
  }
  for (const line of String(carry).split("\n")) {
    const m = /^#(\d+) (?:carry protected|re-read .* protected)\b/.exec(line.trim());
    if (m) add({ kind: "protected", n: Number(m[1]), what: line.trim(), link: `https://github.com/${REPO}/pull/${m[1]}`, act: "add label config-ok (PROTECTED: yours alone)", at: "" });
  }
  for (const x of block) add({ kind: "ask", n: x.n, what: x.what, link: x.link, act: "see the link", at: x.at });
  return out.map((r, i) => ({ r, i })).sort((a, b) => (Date.parse(a.r.at) || Infinity) - (Date.parse(b.r.at) || Infinity) || a.i - b.i).map((x) => x.r);
}
/** One /needs row. Pure. */
export const askLine = (r) => `ASK ${r.kind} ${r.link || "(no link)"} — ${r.what} → ${r.act}`;

/** One Needs row as an act line. Pure. */
export const needsLine = (n) => `NEEDS ${n.what} ${n.link}${n.decision ? ` — ${n.decision}` : ""}`;
/** One unmatched bus request as an act line (the ACK names its id). Pure. */
export const busPendingLine = (m) => `BUS-PENDING ${m.id} ${m.kind || "?"} ${m.from} → ${m.to} ${m.url}`;

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const USAGE = `usage: node tools/ci/orch-restore.mjs [--dir scratch/orch] [--sessions <saved list_sessions page> ...] [--board <file> | --no-board] [--offline <board comments.json> <needs comments.json>] [--bus <bus comments.json>] [--bus-only] [--host claude|codex|antigravity] [--needs-only] [--asks [--taps <file>] [--carry <file>]] [--list]
Rebuilds ${ORCH_WRITES.slice(0, 5).map((p) => path.basename(p)).join(", ")} in --dir from #${BOARD_ISSUE}, #${NEEDS_ISSUE} and saved pages. Exit 0 written, 2 bad args, 3 GitHub read failed.`;

export function main(argv, { log = console.log, warn = console.error, get = ghGet, runBoard = null, now = Date.now(), env = process.env,
  bgBoard = runBoard ? null : startBoard, busRead = get === ghGet ? busHistory : null } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  if (argv.includes("--list")) { ORCH_WRITES.forEach((p) => log(p)); return 0; }
  const opt = { dir: path.join("scratch", "orch"), sessions: [], board: null, noBoard: false, offline: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dir") opt.dir = argv[++i];
    else if (a === "--sessions") opt.sessions.push(argv[++i]);
    else if (a === "--board") { opt.board = argv[++i]; if (!opt.board) { warn(USAGE); return 2; } }
    else if (a === "--no-board") opt.noBoard = true;
    else if (a === "--offline") opt.offline = [argv[++i], argv[++i]];
    else if (a === "--bus-only") opt.busOnly = true;
    else if (a === "--needs-only") opt.needsOnly = true;
    else if (a === "--asks") opt.asks = true;
    else if (a === "--taps" || a === "--carry") { opt[a.slice(2)] = argv[++i]; if (!opt[a.slice(2)]) { warn(USAGE); return 2; } }
    else if (a === "--host") { opt.host = argv[++i]; if (!["claude", "codex", "antigravity"].includes(opt.host)) { warn(`orch-restore: --host claude|codex|antigravity\n${USAGE}`); return 2; } }
    else if (a === "--bus") { opt.bus = argv[++i]; if (!opt.bus) { warn(USAGE); return 2; } }
    else { warn(`orch-restore: unknown arg ${a}\n${USAGE}`); return 2; }
  }
  if (!opt.dir || opt.sessions.some((f) => !f) || (opt.offline && opt.offline.some((f) => !f))) { warn(USAGE); return 2; }

  if (opt.asks) {
    // #13328: Bryce's /needs. Reads #7148, #1780, pr-board --taps and config-carry (or the saved --taps/--carry
    // outputs); writes nothing and applies nothing.
    let needsComments, boardComments, taps, carry;
    try {
      if (opt.offline) [boardComments, needsComments] = opt.offline.map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
      else { needsComments = issueComments(NEEDS_ISSUE, { get, now }); boardComments = issueComments(BOARD_ISSUE, { get, now }); }
      taps = opt.taps ? fs.readFileSync(opt.taps, "utf8") : opt.offline ? "" : runTool(["tools/ci/pr-board.mjs", "--taps"]);
      carry = opt.carry ? fs.readFileSync(opt.carry, "utf8") : opt.offline ? "" : runTool(["tools/ci/config-carry.mjs"]);
    } catch (e) { warn(`orch-restore: ${String(e.message).split("\n")[0]}`); return opt.offline ? 2 : 3; }
    const needs = findNeeds(needsComments);
    const rows = asksList({ needsRows: needs ? parseNeeds(needs.body) : [], needsAt: needs?.updated_at || needs?.created_at || "",
      block: blockAsks(boardComments, blockScope({ env })), taps, carry });
    rows.forEach((r) => log(askLine(r)));
    log(`= orch-restore asks: ${rows.length ? `${rows.length} item(s), oldest first` : "nothing waits for you"}`);
    return 0;
  }
  if (opt.needsOnly) {
    // D-083 (#12917): orch-cycle --host codex's Needs step; reads #7148 only, writes nothing.
    let comments;
    try { comments = opt.offline ? JSON.parse(fs.readFileSync(opt.offline[1], "utf8")) : issueComments(NEEDS_ISSUE, { get, now }); } catch (e) { warn(`orch-restore: ${String(e.message).split("\n")[0]}`); return opt.offline ? 2 : 3; }
    const needs = findNeeds(comments);
    const rows = needs ? parseNeeds(needs.body) : [];
    rows.forEach((n) => log(needsLine(n)));
    log(`= orch-restore needs: ${rows.length} item(s)${needs ? ` (${needs.html_url || `#${NEEDS_ISSUE}`})` : `: no Needs comment on #${NEEDS_ISSUE} in the comments read`}`);
    return 0;
  }
  let boardComments, needsComments, sessions = null, busComments, bus;
  try {
    if (opt.offline) [boardComments, needsComments] = opt.offline.map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
    if (opt.sessions.length) sessions = opt.sessions.flatMap((f) => sessionsFrom(fs.readFileSync(f, "utf8")));
    if (opt.bus) busComments = JSON.parse(fs.readFileSync(opt.bus, "utf8"));
  } catch (e) { warn(`orch-restore: ${e.message}`); return 2; }
  // #13685 3: pr-board (the slowest read) starts first and runs beside the Board, Needs and Bus reads.
  const bg = !opt.busOnly && !opt.board && !opt.noBoard && bgBoard ? bgBoard(opt.dir) : null;
  try {
    if (!opt.offline && !opt.busOnly) {
      boardComments = issueComments(BOARD_ISSUE, { get, now });
      needsComments = issueComments(NEEDS_ISSUE, { get, now });
    }
    if (!opt.offline && !opt.bus) busComments = busRead ? busRead({ get, now }) : issueComments(BUS_ISSUE, { days: null, get, now });
    if (busComments !== undefined) bus = restoreBus(busComments, busReader(opt.host, { env, boardComments, get, now }), now);
  } catch (e) { bg?.cancel(); warn(`orch-restore: bus or GitHub read failed: ${String(e.message).split("\n")[0]}`); return 3; }
  if (opt.busOnly && !bus) { bg?.cancel(); warn("orch-restore: --bus-only needs --bus when offline"); return 2; }

  fs.mkdirSync(opt.dir, { recursive: true });
  const at = (f) => path.join(opt.dir, f);
  const wrote = [];
  if (bus) {
    fs.writeFileSync(at("bus.json"), JSON.stringify(bus, null, 2) + "\n");
    wrote.push("bus.json");
  }
  if (opt.busOnly) {
    bus.pending.forEach((m) => log(busPendingLine(m)));
    log(`= orch-restore: ${at("bus.json")}; ${bus.pending.length} unmatched bus request(s)${opt.host === "codex" || opt.host === "antigravity" ? ` for ${bus.reader || opt.host}` : ""}`);
    return 0;
  }
  const prev = readJson(at("state.json"), {});
  const r = restoreState({ boardComments, needsComments, prev, now, scope: blockScope({ env }) });
  if (r.mirror) { fs.writeFileSync(at("OVERNIGHT.md"), String(r.mirror.body)); wrote.push("OVERNIGHT.md"); }
  if (r.needs) { fs.writeFileSync(at("needs-body.md"), String(r.needs.body)); wrote.push("needs-body.md"); }
  // The compact-resume hook (SessionStart `compact`) is the one caller of `--no-board`: for the orchestrator (the
  // guards' predicate, session-ctx isOrchestrator) each such run is one compaction in place (#11894 m2). A sentinel,
  // or a child that only inherited APEX_ROLE, shares the hook and keeps its own cap.
  let rotate = null;
  if (opt.noBoard && isOrchestrator(env)) {
    const id = String(env.CLAUDE_CODE_REMOTE_SESSION_ID || "").replace(/^cse_/, "session_") || r.state.orchestrator || "?";
    r.state.compactions = countCompaction(prev, id);
    rotate = rotateLine(r.state.compactions);
  }
  fs.writeFileSync(at("state.json"), JSON.stringify(r.state, null, 2) + "\n"); wrote.push("state.json");
  if (sessions) { fs.writeFileSync(at("sessions.json"), JSON.stringify(sessionRows(sessions), null, 1) + "\n"); wrote.push("sessions.json"); }
  else if (!fs.existsSync(at("sessions.json"))) { fs.writeFileSync(at("sessions.json"), "[]\n"); wrote.push("sessions.json (empty)"); }
  if (!sessions) warn("orch-restore: warning: no --sessions page: sessions.json NOT rebuilt (save every page of list_sessions {mine:true} and pass each)");
  if (opt.board) { fs.copyFileSync(opt.board, at("pr-board.json")); wrote.push("pr-board.json (copied)"); }
  else if (!opt.noBoard) {
    try {
      const out = runBoard ? runBoard() : bg ? bg.wait() : execFileSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "pr-board.mjs"), "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
      fs.writeFileSync(at("pr-board.json"), out); wrote.push("pr-board.json");
    } catch (e) {
      // pr-board exits 4 with every row printed when one PR's read degraded: keep that output.
      if (e.stdout && String(e.stdout).trim().startsWith("{")) { fs.writeFileSync(at("pr-board.json"), e.stdout); wrote.push("pr-board.json (degraded rows)"); }
      else {
        // #15021 R27: the old file stays, so say so on stdout; status-board prints `admit ?` once it is past CARD_STALE_MIN.
        warn(`orch-restore: warning: pr-board.mjs --json failed: ${String(e.message).split("\n")[0]}`);
        wrote.push(fs.existsSync(at("pr-board.json")) ? "pr-board.json NOT rewritten (pr-board failed: the old file stays)" : "pr-board.json NOT written (pr-board failed)");
      }
    }
  }
  r.problems.forEach((p) => warn(`orch-restore: warning: ${p}`));
  if (r.mirrorBytes > MIRROR_MAX_BYTES) warn(`orch-restore: warning: the playbook mirror is ${r.mirrorBytes} B, over ${MIRROR_MAX_BYTES} B: move stable rules to skill dispatcher references/orchestrator-brief.md and keep only dated state (#8019 D2)`);
  const compact = compactionsLabel({ rot: r.rot, state: r.state });
  log(`= orch-restore: ${opt.dir}: ${wrote.join(", ")}; orchestrator ${r.state.orchestrator || "?"}${r.state.codex ? ` (codex ${r.state.codex})` : ""}, ${compact}, ${r.state.needs.length} needs, ${r.state.routines.length} routine id(s)`);
  if (rotate) log(rotate);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
