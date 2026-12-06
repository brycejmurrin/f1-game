/** @doc Read repository-scoped Grok Build Cloud sessions and transcript pages. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { redact } from "../lib/cursor-transcript.mjs";

const SOURCE = "grok-build-cloud";
const AGENT_ID = /^bc-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TRANSCRIPT_CURSOR = /^([1-9][0-9]{0,7})\.([0-9a-f]{64})$/;
const run = promisify(execFile);

function failure(error, message) {
  return { ok: false, error, message, source: SOURCE };
}

function githubRepo(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:|github\.com\/)([a-z0-9-]+)\/([a-z0-9_.-]+)\/?$/i);
  if (!match) return null;
  const name = match[2].replace(/\.git$/i, "");
  if (!name || name === "." || name === "..") return null;
  return `https://github.com/${match[1].toLowerCase()}/${name.toLowerCase()}`;
}

function runOptions(root, signal, maxBuffer = 256 * 1024, timeout = 10_000) {
  return { cwd: root, signal, maxBuffer, timeout, killSignal: "SIGKILL" };
}

function processFailure(error, signal) {
  if (signal?.aborted || error.code === "ABORT_ERR") {
    return failure("aborted", "The Grok Cloud read was aborted.");
  }
  if (error.code === "ENOENT" || error.code === "EACCES") {
    return failure("provider_unavailable", "Install Grok Build 2.0 or later on the MCP host.");
  }
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return failure("output_limit", "The Grok Cloud response exceeded the read size limit.");
  }
  if (error.killed) return failure("timeout", "The Grok Cloud read timed out.");
  const diagnostics = String(error.stderr ?? "");
  if (/cloud agent not found/i.test(diagnostics)) {
    return failure("session_not_found", "The Grok Cloud session was not found in this repository.");
  }
  if (/not (?:logged in|authenticated)|unauthorized|authentication required/i.test(diagnostics)) {
    return failure("provider_auth_required", "Authenticate Grok Build on the MCP host.");
  }
  return failure("provider_failed", "Grok Build could not complete the Cloud read.");
}

function jsonLines(output) {
  const data = output.trim();
  if (data.startsWith("[")) return JSON.parse(data);
  return data ? data.split(/\r?\n/).map((row) => JSON.parse(row)) : [];
}

function dateString(milliseconds) {
  if (!Number.isFinite(milliseconds)) return null;
  const date = new Date(milliseconds);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function agentSummary(row, repository) {
  if (!AGENT_ID.test(row?.bcId ?? "") || githubRepo(row.repoUrl) !== repository) return null;
  const validLabel = (value) => typeof value === "string" && /^[A-Z][A-Z0-9_]{0,39}$/.test(value);
  return {
    id: row.bcId,
    repository,
    status: validLabel(row.status) ? redact(row.status) : "UNKNOWN",
    agentSource: validLabel(row.source) ? redact(row.source) : null,
    createdAt: dateString(row.createdAtMs),
    updatedAt: dateString(row.updatedAtMs),
  };
}

function messageRows(output) {
  const items = [];
  for (const row of jsonLines(output)) {
    if (row?.role !== "user" && row?.role !== "assistant") continue;
    const content = row.message?.content;
    const text = typeof content === "string" ? content : Array.isArray(content) ? content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text).join("\n") : "";
    if (!text.trim()) continue;
    const safe = redact(text.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, "<redacted:private-key>"));
    items.push({ role: row.role, text: safe.length <= 4_000 ? safe : `${safe.slice(0, 3_999)}…` });
  }
  return items;
}

function transcriptPage(output, session, limit, cursor) {
  const items = messageRows(output);
  const digest = createHash("sha256")
    .update(JSON.stringify([session.repository, session.id, items])).digest("hex");
  const parsed = cursor ? TRANSCRIPT_CURSOR.exec(cursor) : null;
  const offset = parsed ? Number(parsed[1]) : 0;
  if (parsed && (parsed[2] !== digest || offset >= items.length)) {
    return failure("stale_cursor", "The Grok Cloud transcript cursor no longer matches this snapshot.");
  }
  const page = [];
  let characters = 0;
  for (const item of items.slice(offset, offset + limit)) {
    if (characters + item.text.length > 32_000) break;
    characters += item.text.length;
    page.push(item);
  }
  const next = offset + page.length;
  return {
    ok: true, source: SOURCE, session, items: page,
    nextCursor: next < items.length ? `${next}.${digest}` : null,
  };
}

export async function readGrokSession({ root, operation, sessionId, limit = 20, cursor, signal }) {
  if (!["list", "status", "transcript"].includes(operation)) {
    return failure("invalid_operation", "Grok Cloud supports list, status, and transcript.");
  }
  if (operation !== "list" && (typeof sessionId !== "string" || !AGENT_ID.test(sessionId))) {
    return failure("invalid_session_id", "Use a Grok Cloud agent ID returned by list.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return failure("invalid_limit", "The Grok Cloud read limit must be an integer between 1 and 100.");
  }
  if (cursor != null && (operation !== "transcript" || typeof cursor !== "string" || !TRANSCRIPT_CURSOR.test(cursor))) {
    return failure("invalid_cursor", "Grok Cloud accepts transcript cursors returned by this tool.");
  }
  if (signal?.aborted) return failure("aborted", "The Grok Cloud read was aborted.");
  if (typeof root !== "string" || !root) {
    return failure("repository_unavailable", "The MCP checkout has no supported GitHub origin.");
  }

  let repository;
  try {
    const origin = await run("git", ["config", "--local", "--get", "remote.origin.url"], runOptions(root, signal));
    repository = githubRepo(origin.stdout);
  } catch {
    if (signal?.aborted) return failure("aborted", "The Grok Cloud read was aborted.");
  }
  if (!repository) return failure("repository_unavailable", "The MCP checkout has no supported GitHub origin.");

  const binary = process.env.APEX_GROK_BIN || "grok";
  const options = runOptions(root, signal);
  try {
    const version = await run(binary, ["--version"], options);
    // Older builds may interpret an unrecognized cloud subcommand as a prompt.
    const major = /^grok\s+(\d+)\.\d+\.\d+\b/i.exec(version.stdout.trim());
    if (!major || Number(major[1]) < 2) {
      return failure("provider_version", "Grok Cloud reads require Grok Build 2.0 or later.");
    }

    if (operation === "list") {
      const result = await run(binary, ["cloud", "list", "--format", "json", "--repo", repository, "--limit", String(limit)], options);
      const items = jsonLines(result.stdout).map((row) => agentSummary(row, repository)).filter(Boolean).slice(0, limit);
      return { ok: true, source: SOURCE, items, nextCursor: null };
    }

    const result = await run(binary, ["cloud", "get", sessionId, "--format", "json"], options);
    const session = agentSummary(JSON.parse(result.stdout), repository);
    if (session?.id !== sessionId) {
      return failure("session_not_found", "The Grok Cloud session was not found in this repository.");
    }
    if (operation === "status") return { ok: true, source: SOURCE, session };

    const transcript = await run(binary, ["cloud", "transcript", sessionId, "--stdout"], runOptions(root, signal, 8 * 1024 * 1024, 25_000));
    return transcriptPage(transcript.stdout, session, limit, cursor);
  } catch (error) {
    if (error instanceof SyntaxError) return failure("provider_output", "Grok Build returned malformed Cloud data.");
    return processFailure(error, signal);
  }
}
