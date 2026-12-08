/** @doc Register and read private operator exports of an exact Claude Code cloud session. */
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { REPO } from "../ci/github-api.mjs";
import { ACCOUNT_SCHEMA } from "./apex-harness-accounts.mjs";
import { cleanHarnessText } from "./apex-harness-text.mjs";

export const CLAUDE_EXPORT_SOURCE = "claude-code-operator-export";
export const claudeExportSessionId = /^(?:cse|session)_[A-Za-z0-9_-]{1,150}$/;
const accountPattern = new RegExp(ACCOUNT_SCHEMA.pattern);
const cursorPattern = /^([1-9]\d{0,3})\.([0-9a-f]{64})$/;
const MAX_TEXT_BYTES = 256 * 1024;
const MAX_RECORD_BYTES = 2 * 1024 * 1024;
const digest = (text) => createHash("sha256").update(text).digest("hex");
const fail = (error, message) => ({ ok: false, source: CLAUDE_EXPORT_SOURCE, error, message });
const privateMode = (stat) => stat.uid === process.getuid() && (stat.mode & 0o077) === 0;

async function privateDirectory(directory, create = false) {
  if (create) {
    try { await mkdir(directory, { mode: 0o700 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  const stat = await lstat(directory);
  if (!stat.isDirectory() || !privateMode(stat) || await realpath(directory) !== directory) {
    throw new Error("A private, non-symlink directory is required.");
  }
}

async function exportDirectory(profileDir, account, create = false) {
  const profile = await realpath(profileDir);
  await privateDirectory(profile);
  const exports = join(profile, "apex-claude-exports");
  await privateDirectory(exports, create);
  const directory = join(exports, account);
  await privateDirectory(directory, create);
  return directory;
}

async function privateText(file, limit, signal) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || !privateMode(stat)) throw new Error("A private regular file is required.");
    if (!stat.size || stat.size > limit) throw new RangeError("File outside size bounds.");
    const buffer = Buffer.alloc(stat.size + 1);
    let total = 0;
    while (total < buffer.length) {
      signal.throwIfAborted();
      const { bytesRead } = await fd.read(buffer, total, buffer.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total !== stat.size) throw new Error("File changed during read.");
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, total));
  } finally { await fd.close(); }
}

function redactExport(text) {
  return cleanHarnessText(text
    .replace(/(https?:\/\/[^/\s:@]+:)[^/\s@]+@/gi, "$1<redacted>@")
    .replace(/([?&#](?:access_token|refresh_token|id_token|client_secret|code|token|password|api_key|signature|x-amz-signature)=)[^&\s"'<>]+/gi, "$1<redacted>")
    .replace(/(\b(?:set-cookie|cookie)\s*:\s*)[^\r\n]+/gi, "$1<redacted>")
    .replace(/(\b[A-Z0-9_-]*(?:(?:AUTH|OAUTH|APPROVAL|DEVICE|VERIFICATION|LOGIN)[_-]?CODE|PRIVATE[_-]?KEY)["']?[ \t]*[:=][ \t]*["']?)(?!<redacted)[^\s"',;<>}\]]{4,}/gi, "$1<redacted>")
    .replace(/(\b(?:approval|verification|authorization|device|one[- ]time)\s+code(?:\s+is)?\s*[:=]?\s*["']?)(?:[A-Z0-9]{4,10}-[A-Z0-9]{4,10}|\d{4,10})\b/gi, "$1<redacted>")
    .replace(/\bcshk_[A-Za-z0-9_-]+/g, "<redacted:claude-share-key>")
    .replace(/\b(?:xox[baprs]-[0-9A-Za-z-]{12,}|AIza[0-9A-Za-z_-]{35}|ASIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g, "<redacted:credential>"));
}

function coverage(text) {
  return {
    format: "rendered_text", binding: "operator_registered", completeCloudHistory: false,
    visibleLines: text.split(/\r?\n/).filter((line) => line.trim()).length,
    collapsedOutputMarkers: (text.match(/\b(?:ctrl|shift)[+-][a-z0-9]+ to expand\b/gi) ?? []).length,
  };
}

export async function registerClaudeExport({ profileDir, account, sessionId, repository, filename, signal }) {
  if (repository !== REPO || typeof account !== "string" || !accountPattern.test(account) ||
    typeof sessionId !== "string" || !claudeExportSessionId.test(sessionId)) {
    throw new Error("A named account, exact Claude Cloud session ID, and F1 checkout are required.");
  }
  const raw = await privateText(filename, MAX_TEXT_BYTES, signal);
  if (!/\bClaude Code\b/i.test(raw.split(/\r?\n/, 5).join("\n"))) throw new Error("Expected a Claude Code text export.");
  const text = redactExport(raw);
  if (!text.trim() || Buffer.byteLength(text) > MAX_TEXT_BYTES) throw new RangeError("Export outside size bounds.");
  const directory = await exportDirectory(profileDir, account, true);
  const exportedAt = new Date().toISOString();
  const record = { version: 1, source: CLAUDE_EXPORT_SOURCE, repository, account, sessionId,
    exportedAt, digest: digest(text), text };
  const temporary = join(directory, "." + randomUUID());
  const fd = await open(temporary, "wx", 0o600);
  try {
    try { await fd.writeFile(JSON.stringify(record)); }
    finally { await fd.close(); }
    signal.throwIfAborted();
    await rename(temporary, join(directory, sessionId + ".json"));
  } finally {
    await unlink(temporary).catch((error) => { if (error.code !== "ENOENT") throw error; });
  }
  return { account, sessionId, repository, exportedAt, coverage: coverage(text) };
}

export async function readClaudeExport({ root, account, sessionId, limit, cursor, signal, selected, readOrigin }) {
  if (await readOrigin(root, signal) !== REPO || !selected?.profileDir) {
    return fail("scope_required", "Choose a named Claude Code account in the F1 checkout.");
  }
  if (!accountPattern.test(account ?? "") || !claudeExportSessionId.test(sessionId ?? "")) {
    return fail("bad_args", "Use an exact session_ or cse_ Claude Cloud session ID.");
  }
  let record;
  try {
    const directory = await exportDirectory(selected.profileDir, account);
    record = JSON.parse(await privateText(join(directory, sessionId + ".json"), MAX_RECORD_BYTES, signal));
  } catch (error) {
    signal.throwIfAborted();
    return error.code === "ENOENT" ? fail("export_not_found", "No private operator export is registered for this account and session.")
      : fail("export_invalid", "The private operator export could not be verified.");
  }
  if (record?.version !== 1 || record.source !== CLAUDE_EXPORT_SOURCE || record.repository !== REPO ||
    record.account !== account || record.sessionId !== sessionId || typeof record.text !== "string" ||
    !record.text.trim() || Buffer.byteLength(record.text) > MAX_TEXT_BYTES || digest(record.text) !== record.digest ||
    typeof record.exportedAt !== "string" || !Number.isFinite(Date.parse(record.exportedAt))) {
    return fail("export_invalid", "The private operator export did not match its registration.");
  }
  const text = redactExport(record.text);
  const stamp = digest(JSON.stringify([account, sessionId, record.exportedAt, record.digest, text]));
  const chunks = text.match(/[\s\S]{1,800}/gu) ?? [];
  const match = cursor && cursorPattern.exec(cursor);
  const start = match ? Number(match[1]) : 0;
  if (cursor && (!match || match[2] !== stamp || start >= chunks.length)) {
    return fail("stale_cursor", "The export changed or the cursor is invalid. Restart at the first page.");
  }
  const end = start + limit;
  return { ok: true, source: CLAUDE_EXPORT_SOURCE,
    items: chunks.slice(start, end).map((chunk) => ({ role: "transcript", text: chunk })),
    nextCursor: end < chunks.length ? end + "." + stamp : null,
    session: { id: sessionId, repository: REPO, exportedAt: record.exportedAt },
    transcriptCompleteness: { state: "partial", reason: "operator_export" },
    exportCoverage: coverage(text),
  };
}
