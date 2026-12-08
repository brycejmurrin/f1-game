// @doc Read local Claude Code sessions and paginated transcript text through the public Agent SDK.
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { scanText } from "./apex-harness-text.mjs";

const SOURCE = "claude-agent-sdk";
const PACKAGE = "@anthropic-ai/claude-agent-sdk";
const require = createRequire(import.meta.url);
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PAGE_CURSOR = /^([1-9]\d{0,7})\.([a-f0-9]{64})$/;
const MAX_TRANSCRIPT_BYTES = 32 * 1024 * 1024;
const MAX_SCAN_ROWS = 128;
const TURN_LOOKBEHIND = 32;
const MAX_TOOL_CALLS = 32;

function sdkPath() {
  try { return require.resolve(PACKAGE); } catch { return null; }
}

export function claudeLocalCapability() {
  return {
    provider: "claude-local", source: SOURCE, configured: Boolean(sdkPath()),
    scope: "exact local checkout", requires: ["Claude Agent SDK with local session history"],
    status: "saved metadata", listPagination: true, transcriptPagination: true, transcriptEvidence: "partial",
  };
}

async function loadSdk() {
  const entry = sdkPath();
  return entry ? import(pathToFileURL(entry).href) : undefined;
}

const fail = (error, message) => ({ ok: false, source: SOURCE, error, message });

async function canonicalPath(value) {
  if (typeof value !== "string" || !isAbsolute(value)) return null;
  try { return await realpath(value); } catch { return null; }
}

async function boundedRead(signal, read) {
  signal?.throwIfAborted();
  if (!signal) return read();
  let abort;
  const cancelled = new Promise((_, reject) => { abort = () => reject(signal.reason); });
  signal.addEventListener("abort", abort, { once: true });
  try { return await Promise.race([cancelled, read()]); }
  finally { signal.removeEventListener("abort", abort); }
}

function isoDate(value) {
  if (!Number.isFinite(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function summary(info, safeText) {
  return {
    id: info.sessionId, title: safeText(info.customTitle || info.summary, 250), status: "unknown",
    createdAt: isoDate(info.createdAt), updatedAt: isoDate(info.lastModified),
    ...(typeof info.archived === "boolean" && { archived: info.archived }),
  };
}

function topLevelMessage(row, sessionId) {
  const role = row?.type;
  return (role === "user" || role === "assistant") && row.session_id === sessionId
    && row.parent_tool_use_id == null && row.parent_agent_id == null;
}

function visibleText(role, content) {
  const isVisible = (value) => typeof value === "string"
    && !/^\s*<(?:system-reminder|local-command-|command-(?:name|message|args)\b)/i.test(value);
  const text = Array.isArray(content) ? content.filter((block) => block?.type === "text" && isVisible(block.text))
    .map((block) => block.text).join("\n") : isVisible(content) ? content : "";
  const row = scanText(text);
  row.text = row.text.trim();
  return row.text ? { role, ...row } : null;
}

function cursorStamp(scope, position, anchor) {
  return createHash("sha256").update(JSON.stringify([SOURCE, scope, position, anchor])).digest("hex");
}

async function readPage(read, scope, anchorOf, limit, cursor) {
  const match = cursor && PAGE_CURSOR.exec(cursor);
  const offset = match ? Number(match[1]) : 0;
  const back = offset ? 1 : 0;
  const window = limit + back + 1;
  const rows = await read({ offset: offset - back, limit: window });
  if (!Array.isArray(rows) || rows.length > window) return fail("provider_error", "The Claude Agent SDK returned an unexpected page.");
  const stamp = (position, row) => cursorStamp(scope, position, anchorOf(row));
  if (match && (!rows.length || match[2] !== stamp(offset, rows[0]))) {
    return fail("stale_cursor", "Claude local history changed or the cursor is for another read. Restart at the first page.");
  }
  const items = rows.slice(back, back + limit);
  const end = offset + items.length;
  return { ok: true, source: SOURCE, items, untrustedData: true,
    nextCursor: rows.length === window ? `${end}.${stamp(end, items.at(-1))}` : null };
}

function toolStatus(value, depth = 0) {
  if (value == null) return "unknown";
  if (depth > 6) return "incomplete";
  if (typeof value === "string") {
    if (value.length > 16_384) return "incomplete";
    if (!/^\s*[\[{]/.test(value)) return "unknown";
    let decoded;
    try { decoded = JSON.parse(value); } catch { return "incomplete"; }
    return toolStatus(decoded, depth + 1);
  }
  if (Array.isArray(value)) {
    const statuses = value.slice(0, 16).filter((block) => block?.type === "text")
      .map((block) => toolStatus(block.text, depth + 1));
    if (statuses.includes("failed")) return "failed";
    if (value.length > 16 || statuses.includes("incomplete")) return "incomplete";
    return statuses.includes("succeeded") ? "succeeded" : "unknown";
  }
  if (typeof value !== "object") return "unknown";
  if (value.is_error === true || value.isError === true || value.ok === false
      || (value.jsonrpc === "2.0" && value.error != null)) return "failed";
  // A tool_result may contain a successful transport envelope carrying an MCP application error.
  const nested = [value.structuredContent, value.content, value.jsonrpc === "2.0" ? value.result : undefined]
    .map((part) => toolStatus(part, depth + 1));
  if (nested.includes("failed")) return "failed";
  if (value.truncated === true || nested.includes("incomplete")) return "incomplete";
  if (value.is_error === false || value.isError === false || value.ok === true || nested.includes("succeeded")) return "succeeded";
  return "unknown";
}

function evidenceIdentifier(value, pattern, safeText) {
  return typeof value === "string" && pattern.test(value) && safeText(value, 128) === value ? value : null;
}

function readTurnRow(row, sessionId) {
  if (!topLevelMessage(row, sessionId)) return null;
  const { content, stop_reason: stop } = row.message ?? {};
  const visible = visibleText(row.type, content);
  const blocks = Array.isArray(content) ? content : [];
  const tools = row.type === "assistant" ? blocks.filter((block) => block?.type === "tool_use")
    : blocks.filter((block) => block?.type === "tool_result");
  const begins = row.type === "user" && Boolean(visible) && tools.length === 0;
  const status = row.type !== "assistant" ? "unknown" : row.is_error === true || row.message?.is_error === true
    ? "failed" : stop === "end_turn" ? "completed" : "unknown";
  const turnId = begins && typeof row.uuid === "string" && UUID.test(row.uuid) ? row.uuid : null;
  return { visible, tools, begins, turnId, status };
}

async function readTranscriptPage(read, scope, sessionId, safeText, limit, cursor) {
  const match = cursor && PAGE_CURSOR.exec(cursor);
  const offset = match ? Number(match[1]) : 0;
  const before = Math.min(offset, TURN_LOOKBEHIND);
  // One SDK read covers look-behind, a bounded scan, and a one-row continuation check.
  const window = before + MAX_SCAN_ROWS + 1;
  const rows = await read({ offset: offset - before, limit: window });
  if (!Array.isArray(rows) || rows.length > window) return fail("provider_error", "The Claude Agent SDK returned an unexpected page.");
  const stamp = (position, row) => cursorStamp(scope, position, row?.uuid);
  if (match && (rows.length < before || match[2] !== stamp(offset, rows[before - 1]))) {
    return fail("stale_cursor", "Claude local history changed or the cursor is for another read. Restart at the first page.");
  }

  let turnId = null;
  for (const row of rows.slice(0, before)) {
    const entry = readTurnRow(row, sessionId);
    if (entry?.begins) turnId = entry.turnId;
    if (entry && entry.status !== "unknown") turnId = null;
  }

  const items = [], turns = [];
  const ambiguousIds = new Set(), resultIds = new Set();
  let turn, scanned = 0, seenTools = 0, toolLimitReached = false;
  for (const row of rows.slice(before, before + MAX_SCAN_ROWS)) {
    const entry = readTurnRow(row, sessionId);
    if (entry?.visible && items.length === limit) break;
    scanned++;
    if (!entry || (!entry.visible && entry.tools.length === 0 && entry.status === "unknown")) continue;
    if (entry.visible) items.push(entry.visible);
    if (entry.begins) {
      turnId = entry.turnId;
      turn = undefined;
    }
    const hadTurn = Boolean(turn);
    if (!hadTurn) {
      ambiguousIds.clear();
      resultIds.clear();
    }
    turn ??= { turnId, status: "unknown", toolCoverage: "unknown", toolCalls: [] };
    let showTurn = Boolean(entry.visible) || entry.status !== "unknown";
    for (const block of entry.tools) {
      const isResult = block.type === "tool_result";
      const rawId = isResult ? block.tool_use_id : block.id;
      const id = evidenceIdentifier(rawId, /^[a-z0-9_-]{1,128}$/i, safeText);
      const name = isResult ? null : evidenceIdentifier(block.name, /^[a-z][a-z0-9_.:-]{0,127}$/i, safeText);
      const call = id && turn.toolCalls.find((candidate) => candidate.id === id);
      if (ambiguousIds.has(id)) continue;
      if (!call && seenTools >= MAX_TOOL_CALLS) {
        toolLimitReached = true;
        continue;
      }
      const verdict = isResult ? toolStatus(block) : "unknown";
      const status = verdict === "incomplete" ? "unknown" : verdict;
      if (call) {
        if (!isResult && call.name !== name) {
          call.name = null;
          call.status = "unknown";
          ambiguousIds.add(id);
        } else if (isResult && resultIds.has(id) && call.status !== status) {
          call.status = "unknown";
          ambiguousIds.add(id);
        } else if (isResult) {
          call.status = status;
          resultIds.add(id);
        }
      } else if (isResult) {
        // A result for a request outside this page or turn keeps its explicit verdict and no turn attribution.
        seenTools++;
        turns.push({ turnId: null, status: "unknown", toolCoverage: "partial", toolCalls: [{ id, name, status }] });
      } else {
        seenTools++;
        turn.toolCalls.push({ id, name, status });
        turn.toolCoverage = "partial";
        showTurn = true;
      }
    }
    if (!hadTurn && showTurn) turns.push(turn);
    if (entry.status !== "unknown") {
      turn.status = entry.status;
      turnId = null;
      turn = undefined;
    } else if (turnId === null || (!hadTurn && !showTurn)) {
      // With no observed prompt, do not group unrelated message fragments into one turn.
      turn = undefined;
    }
  }
  const hasMore = before + scanned < rows.length;
  const end = offset + scanned;
  return { ok: true, source: SOURCE, items, untrustedData: true,
    nextCursor: hasMore ? `${end}.${stamp(end, rows[before + scanned - 1])}` : null,
    evidence: { scope: "page", turns, nativeRowsScanned: scanned, scanLimitReached: hasMore && scanned === MAX_SCAN_ROWS,
      ...(toolLimitReached && { toolLimitReached: true }) },
  };
}

export async function readClaudeLocalSession({ root, operation, sessionId, limit, cursor, signal, safeText, loadClaudeLocalSdk = loadSdk }) {
  if (!["list", "status", "transcript"].includes(operation) || !Number.isSafeInteger(limit) || limit < 1 || limit > 25
      || (operation !== "list" && (typeof sessionId !== "string" || !UUID.test(sessionId)))) {
    return fail("bad_args", "Claude local reads require a valid operation, page limit, and a session UUID for status or transcript.");
  }
  if (cursor != null && (operation === "status" || typeof cursor !== "string" || !PAGE_CURSOR.test(cursor))) {
    return fail("bad_args", "Use a cursor returned by the matching Claude local list or transcript read.");
  }
  const checkout = await canonicalPath(root);
  if (!checkout) return fail("scope_required", "The local checkout could not be resolved.");
  const read = (action) => boundedRead(signal, action);
  const sdk = await read(loadClaudeLocalSdk);
  if (!sdk) return fail("provider_unavailable", "Install @anthropic-ai/claude-agent-sdk on the MCP host.");
  if (!["listSessions", "getSessionInfo", "getSessionMessages"].every((name) => typeof sdk[name] === "function")) {
    return fail("provider_unavailable", "Install a Claude Agent SDK release with local session history support.");
  }

  const inScope = async (info) => typeof info?.sessionId === "string" && UUID.test(info.sessionId)
    && await canonicalPath(info.cwd) === checkout;
  if (operation === "list") {
    const result = await readPage((paging) => read(() => sdk.listSessions({ dir: checkout, includeWorktrees: false, ...paging })),
      [checkout, operation], (row) => [row?.sessionId, row?.lastModified], limit, cursor);
    if (result.ok) {
      const scope = await Promise.all(result.items.map(inScope));
      result.items = result.items.filter((_, i) => scope[i]).map((row) => summary(row, safeText));
    }
    return result;
  }

  const info = await read(() => sdk.getSessionInfo(sessionId, { dir: checkout }));
  if (!info || info.sessionId !== sessionId || !(await inScope(info))) {
    return fail("session_not_found", "The Claude local session was not found in this checkout.");
  }
  if (operation === "status") return { ok: true, source: SOURCE, session: summary(info, safeText), untrustedData: true };

  if (!Number.isSafeInteger(info.fileSize) || info.fileSize < 0 || info.fileSize > MAX_TRANSCRIPT_BYTES) {
    return fail("response_too_large", "The Claude local transcript must have a known size of at most 32 MiB.");
  }
  const result = await readTranscriptPage((paging) => read(() => sdk.getSessionMessages(sessionId,
    { dir: checkout, includeSystemMessages: false, ...paging })),
  [checkout, operation, sessionId, info.lastModified, info.fileSize], sessionId, safeText, limit, cursor);
  if (!result.ok) return result;
  const again = await read(() => sdk.getSessionInfo(sessionId, { dir: checkout }));
  if (again?.sessionId !== sessionId || !(await inScope(again)) || again.fileSize !== info.fileSize || again.lastModified !== info.lastModified) {
    return fail("stale_cursor", "The Claude local transcript changed during this read. Restart at the first page.");
  }
  return result;
}
