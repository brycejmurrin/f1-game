// @doc Read local Claude Code sessions and paginated transcript text through the public Agent SDK.
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

const SOURCE = "claude-agent-sdk";
const PACKAGE = "@anthropic-ai/claude-agent-sdk";
const require = createRequire(import.meta.url);
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PAGE_CURSOR = /^([1-9]\d{0,7})\.([a-f0-9]{64})$/;
const MAX_TRANSCRIPT_BYTES = 32 * 1024 * 1024;

function sdkPath() {
  try { return require.resolve(PACKAGE); } catch { return null; }
}

export function claudeLocalCapability() {
  return {
    provider: "claude-local", source: SOURCE, configured: Boolean(sdkPath()),
    scope: "exact local checkout", requires: ["Claude Agent SDK with local session history"],
    status: "saved metadata", listPagination: true, transcriptPagination: true,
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

function visibleText(row, sessionId, safeText) {
  const role = row?.type;
  if ((role !== "user" && role !== "assistant") || row.session_id !== sessionId
      || row.parent_tool_use_id != null || row.parent_agent_id != null) return null;
  const content = row.message?.content;
  const isVisible = (value) => typeof value === "string"
    && !/^\s*<(?:system-reminder|local-command-|command-(?:name|message|args)\b)/i.test(value);
  const text = Array.isArray(content) ? content.filter((block) => block?.type === "text" && isVisible(block.text))
    .map((block) => block.text).join("\n") : isVisible(content) ? content : "";
  const clean = safeText(text).trim();
  return clean ? { role, text: clean } : null;
}

async function readPage(read, scope, anchorOf, limit, cursor) {
  const match = cursor && PAGE_CURSOR.exec(cursor);
  const offset = match ? Number(match[1]) : 0;
  const back = offset ? 1 : 0;
  const window = limit + back + 1;
  const rows = await read({ offset: offset - back, limit: window });
  if (!Array.isArray(rows) || rows.length > window) return fail("provider_error", "The Claude Agent SDK returned an unexpected page.");
  const stamp = (position, row) => createHash("sha256")
    .update(JSON.stringify([SOURCE, scope, position, anchorOf(row)])).digest("hex");
  if (match && (!rows.length || match[2] !== stamp(offset, rows[0]))) {
    return fail("stale_cursor", "Claude local history changed or the cursor is for another read. Restart at the first page.");
  }
  const items = rows.slice(back, back + limit);
  const end = offset + items.length;
  return { ok: true, source: SOURCE, items, untrustedData: true,
    nextCursor: rows.length === window ? `${end}.${stamp(end, items.at(-1))}` : null };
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
  const result = await readPage((paging) => read(() => sdk.getSessionMessages(sessionId,
    { dir: checkout, includeSystemMessages: false, ...paging })),
  [checkout, operation, sessionId, info.lastModified, info.fileSize], (row) => row?.uuid, limit, cursor);
  if (!result.ok) return result;
  const again = await read(() => sdk.getSessionInfo(sessionId, { dir: checkout }));
  if (again?.sessionId !== sessionId || !(await inScope(again)) || again.fileSize !== info.fileSize || again.lastModified !== info.lastModified) {
    return fail("stale_cursor", "The Claude local transcript changed during this read. Restart at the first page.");
  }
  result.items = result.items.map((row) => visibleText(row, sessionId, safeText)).filter(Boolean);
  return result;
}
