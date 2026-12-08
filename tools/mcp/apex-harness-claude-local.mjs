// @doc Read local Claude Code sessions and paginated transcript text through the public Agent SDK.
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { scanText } from "./apex-harness-text.mjs";
import { REPO } from "../ci/github-api.mjs";
import { readIssueProof, readToolOutcome } from "../lib/harness-receipts.mjs";

const SOURCE = "claude-agent-sdk";
const PACKAGE = "@anthropic-ai/claude-agent-sdk";
const require = createRequire(import.meta.url);
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PAGE_CURSOR = /^([1-9]\d{0,7})\.([a-f0-9]{64})$/;
const MAX_TRANSCRIPT_BYTES = 32 * 1024 * 1024;
const MAX_SCAN_ROWS = 128;
const TURN_LOOKBEHIND = 32;
const MAX_TOOL_CALLS = 32;
const TOOL_ID = /^[a-z0-9_-]{1,128}$/i;
const TOOL_NAME = /^[a-z][a-z0-9_.:-]{0,127}$/i;
const STOP_STATUS = new Map([
  ["end_turn", "completed"], ["stop_sequence", "completed"], ["max_tokens", "truncated"],
  ["model_context_window_exceeded", "truncated"], ["refusal", "refused"], ["pause_turn", "paused"],
]);

function sdkPath() {
  try { return require.resolve(PACKAGE); } catch { return null; }
}

export function claudeLocalCapability() {
  return {
    provider: "claude-local", source: SOURCE, configured: Boolean(sdkPath()),
    scope: "exact local checkout", requires: ["Claude Agent SDK with local session history"],
    status: "saved metadata", statusAvailability: "saved_metadata_only", listPagination: true, transcriptPagination: true, transcriptEvidence: "partial",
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
    id: info.sessionId, title: safeText(info.customTitle || info.summary, 250), status: "unknown", statusAvailability: "saved_metadata_only",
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
  const begins = row.type === "user" && Boolean(visible);
  const status = row.type !== "assistant" ? "unknown" : row.is_error === true || row.message?.is_error === true
    ? "failed" : STOP_STATUS.get(stop) ?? "unknown";
  const turnId = begins && typeof row.uuid === "string" && UUID.test(row.uuid) ? row.uuid : null;
  return { visible, tools, begins, turnId, status, stopReason: STOP_STATUS.has(stop) ? stop : undefined };
}

const newTurn = (id) => ({ id, calls: new Map(), orphans: new Map() });
const newCall = (turn, id, name, continued, unmatched) => ({ turn, id, name, continued, unmatched,
  status: "unknown", statusReason: "pending" });

function conflict(call, reason) {
  call.conflicted = true;
  call.status = "unknown";
  call.statusReason = reason;
  call.issue = undefined;
}

function mergeReceipt(call, block) {
  if (call.conflicted) return false;
  const { status: previousStatus, statusReason: previousReason, issue: previousIssue } = call;
  const verdict = readToolOutcome(block);
  const status = verdict === "incomplete" ? "unknown" : verdict;
  if (status !== "unknown" && call.status !== "unknown" && status !== call.status) {
    conflict(call, "conflicting_results");
  } else if (call.status === "unknown") {
    call.status = status;
    call.statusReason = status === "unknown" ? verdict === "incomplete" ? "incomplete_result" : "unclassified_result" : undefined;
  }
  if (!call.conflicted && /(?:^|__)apex_harness_issue$/.test(call.name ?? "")) {
    const issue = readIssueProof(block, status, REPO);
    if (call.issue && issue && (call.issue.issueNumber !== issue.issueNumber || call.issue.state !== issue.state)) {
      conflict(call, "conflicting_results");
    } else if (issue) call.issue = issue;
  }
  return call.status !== previousStatus || call.statusReason !== previousReason ||
    call.issue?.issueNumber !== previousIssue?.issueNumber || call.issue?.state !== previousIssue?.state;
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

  const items = [], turns = [];
  let turn, scanned = 0, seenTools = 0, toolLimitReached = false;
  function show(state) {
    if (!state.output) {
      state.output = { turnId: state.id, status: "unknown", toolCoverage: "unknown", toolCalls: [] };
      turns.push(state.output);
    }
    return state.output;
  }

  function showCall(call) {
    if (!call.output) {
      if (seenTools >= MAX_TOOL_CALLS) { toolLimitReached = true; return; }
      const owner = show(call.turn);
      owner.toolCoverage = "partial";
      call.output = { id: call.id, ...(call.continued && { continued: true }),
        ...(call.unmatched && { attribution: "unmatched_receipt" }) };
      owner.toolCalls.push(call.output);
      seenTools++;
    }
    Object.assign(call.output, { name: call.name, status: call.status });
    if (call.statusReason) call.output.statusReason = call.statusReason;
    else delete call.output.statusReason;
    if (call.issue) call.output.issue = call.issue;
    else delete call.output.issue;
  }

  function addCall(index, id, make, emit) {
    if (!id) return make();
    if (index.size >= MAX_TOOL_CALLS) {
      if (emit) toolLimitReached = true;
      return null;
    }
    const call = make();
    index.set(id, call);
    return call;
  }

  function consume(entry, emit) {
    if (!entry || (!entry.visible && entry.tools.length === 0 && entry.status === "unknown")) return;
    turn ??= newTurn(null);
    // A mixed user row finishes earlier tool work before its text opens a new turn.
    for (const block of entry.tools) {
      const isResult = block.type === "tool_result";
      const id = evidenceIdentifier(isResult ? block.tool_use_id : block.id, TOOL_ID, safeText);
      if (!id && (!emit || seenTools >= MAX_TOOL_CALLS)) {
        if (emit) toolLimitReached = true;
        continue;
      }
      const name = isResult ? null : evidenceIdentifier(block.name, TOOL_NAME, safeText);
      const index = isResult ? turn.orphans : turn.calls;
      const call = (id && (turn.calls.get(id) ?? index.get(id))) || addCall(index, id,
        () => newCall(isResult ? newTurn(null) : turn, id, name, !emit && !isResult, isResult), emit);
      if (!call) continue;
      if (isResult) {
        const alreadyReceived = call.received;
        call.received = true;
        const changed = mergeReceipt(call, block);
        if (alreadyReceived && !changed && !call.output) continue;
      } else if (call.name !== name) {
        call.name = null;
        conflict(call, "conflicting_tool_name");
      }
      if (emit) showCall(call);
    }
    if (entry.begins) turn = newTurn(entry.turnId);
    if (emit && entry.visible) {
      items.push(entry.visible);
      show(turn);
    }
    if (entry.status !== "unknown") {
      if (emit) Object.assign(show(turn), { status: entry.status, ...(entry.stopReason && { stopReason: entry.stopReason }) });
      if (entry.status !== "paused") turn = null;
    }
  }

  for (const row of rows.slice(0, before)) consume(readTurnRow(row, sessionId), false);
  for (const row of rows.slice(before, before + MAX_SCAN_ROWS)) {
    const entry = readTurnRow(row, sessionId);
    if (entry?.visible && items.length === limit) break;
    scanned++;
    consume(entry, true);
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

  if (!Number.isSafeInteger(info.fileSize) || info.fileSize < 0) return fail("size_unavailable", "The Claude Agent SDK did not report a safe local transcript size.");
  if (info.fileSize > MAX_TRANSCRIPT_BYTES) return fail("response_too_large", "The Claude local transcript exceeds 32 MiB.");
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
