/** @doc Read repository-scoped Grok Build Cloud sessions and transcript pages. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { redact } from "../lib/cursor-transcript.mjs";
import { cleanHarnessText, limitTranscriptText, scanText } from "./apex-harness-text.mjs";

const SOURCE = "grok-build-cloud";
const AGENT_ID = /^bc-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TRANSCRIPT_CURSOR = /^([1-9][0-9]{0,7})\.([0-9a-f]{64})$/;
const MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024;
const MAX_TURNS = 8;
const MAX_CALLS_PER_TURN = 12;
const STREAM_METADATA = new Set(["available_commands", "text", "thought", "usage", "end"]);
const run = promisify(execFile);

export function grokBuildMajor(output) {
  const version = /^grok\s+(\d+)\.\d+\.\d+\b/i.exec(output.trim());
  return version ? Number(version[1]) : null;
}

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

function runOptions(root, signal, maxBuffer = 256 * 1024, timeout = 10_000, env) {
  return { cwd: root, signal, maxBuffer, timeout, killSignal: "SIGKILL", ...(env && { env }) };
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
    ...(typeof row.name === "string" && { title: safeTranscriptText(row.name, 200) }),
    status: validLabel(row.status) ? redact(row.status) : "UNKNOWN",
    agentSource: validLabel(row.source) ? redact(row.source) : null,
    createdAt: dateString(row.createdAtMs),
    updatedAt: dateString(row.updatedAtMs),
  };
}

const record = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value));

function safeTranscriptText(text, max = 4_000) {
  return limitTranscriptText(cleanHarnessText(text), max).text;
}

function safeIdentifier(text) {
  return typeof text === "string" && /^[a-z0-9_.:-]{1,120}$/i.test(text) && redact(text) === text ? text : null;
}

function decodeJson(value) {
  if (typeof value !== "string") return value;
  if (value.length > 512 * 1024) return null;
  try { return JSON.parse(value); } catch { return null; }
}

function preferFailure(statuses) {
  if (statuses.includes("failed")) return "failed";
  return statuses.includes("succeeded") ? "succeeded" : "unknown";
}

/** Read only tool protocol and logical result fields, without retaining result text. */
function resultStatus(value, depth = 0) {
  const body = decodeJson(value);
  if (depth > 4 || !record(body)) return "unknown";
  if (body.isError === true || body.is_error === true || body.ok === false || body.success === false ||
      Object.hasOwn(body, "Error")) return "failed";
  const statuses = [resultStatus(body.structuredContent, depth + 1)];
  if (Array.isArray(body.content)) {
    for (const part of body.content.slice(0, 32)) {
      if (part?.type === "text") statuses.push(resultStatus(part.text, depth + 1));
    }
    if (body.content.length > 32) return statuses.includes("failed") ? "failed" : "unknown";
  }
  if (Object.hasOwn(body, "OkayOutput")) {
    statuses.push(resultStatus(body.OkayOutput, depth + 1), "succeeded");
  }
  if (body.ok === true || body.success === true || body.isError === false || body.is_error === false) {
    statuses.push("succeeded");
  }
  return preferFailure(statuses);
}

function cloudToolStatus(resultType, value) {
  if (resultType === "mcpResult") return resultStatus(value?.result);
  if (resultType === "editFileResult") {
    if (value?.applyFailed === true || value?.diff?.hitTimeout === true) return "failed";
    if (value?.isApplied === true) return "succeeded";
  }
  if (resultType === "runTerminalCommandV2Result" &&
      Number.isInteger(value?.exitCode) && value.exitCode !== 0 && value.isRunningInBackground === false) {
    return "failed";
  }
  return "unknown";
}

function boundedEvidence(scope, turns) {
  const retained = turns.slice(-MAX_TURNS);
  let truncated = retained.length < turns.length;
  const bounded = retained.map(({ turnId, status, toolCoverage, toolCalls }) => {
    const calls = toolCalls.slice(-MAX_CALLS_PER_TURN);
    if (calls.length < toolCalls.length) {
      truncated = true;
      toolCoverage = "partial";
    }
    return { turnId, status, toolCoverage, toolCalls: calls.map(({ id, name, status: outcome, error }) =>
      ({ id, name, status: outcome, ...(error && { error }) })) };
  });
  return { scope, turns: bounded, ...(truncated && { truncated: true }) };
}

function cloudTranscript(output) {
  const items = [];
  const turns = [];
  let turn;
  let adjacent;
  function newTurn() {
    turn = { turnId: null, status: "unknown", toolCoverage: "unknown", toolCalls: [],
      byId: new Map(), anonymous: new Map() };
    turns.push(turn);
  }
  for (const row of jsonLines(output)) {
    if (row?.role === "user") newTurn();
    const raw = row?.message?.content;
    const blocks = typeof raw === "string" ? [{ type: "text", text: raw }] : Array.isArray(raw) ? raw : [];
    const visible = row?.role === "user" || row?.role === "assistant";
    const text = visible ? blocks.filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text).join("\n") : "";
    if (text.trim()) items.push({ role: row.role, ...scanText(text) });
    for (const block of blocks) {
      const previous = adjacent;
      adjacent = undefined;
      if (row.role === "assistant" && block?.type === "tool_use") {
        if (!turn) newTurn();
        const id = safeIdentifier(block.id);
        const name = safeIdentifier(block.name);
        adjacent = { id, name, providerName: name, status: "unknown" };
        turn.toolCalls.push(adjacent);
        turn.toolCoverage = "partial";
        if (id) turn.byId.set(id, adjacent);
        else if (name) turn.anonymous.set(name, (turn.anonymous.get(name) || 0) + 1);
      }
      if (row.role === "tool" && block?.type === "text") {
        if (!turn) newTurn();
        turn.toolCoverage = "partial";
        const receipt = decodeJson(block.text);
        const id = safeIdentifier(receipt?.tool_call_id);
        const name = safeIdentifier(receipt?.tool_name);
        if (!id || !name || !record(receipt.tool_result)) continue;
        const { resultType, value } = receipt.tool_result;
        // The flattened export can omit the request ID. Coalesce only a unique, adjacent
        // same-name request. An ambiguous receipt still proves its own recorded outcome.
        const identified = turn.byId.get(id);
        const adjacentMatch = previous && !previous.id && previous.providerName === name && turn.anonymous.get(name) === 1;
        const call = identified || (adjacentMatch ? previous : null) || { id, name, providerName: name, status: "unknown" };
        if (!identified && !adjacentMatch) turn.toolCalls.push(call);
        if (!identified && adjacentMatch) turn.anonymous.delete(name);
        call.id = id;
        if (!identified || identified.providerName === name) {
          if (resultType === "mcpResult") call.name = safeIdentifier(value?.selectedTool) || name;
          call.status = preferFailure([call.status, cloudToolStatus(resultType, value)]);
        }
        turn.byId.set(id, call);
      }
    }
    if (!blocks.length) adjacent = undefined;
  }
  return { items, evidence: boundedEvidence("session", turns) };
}

function issueReceipt(name, output, status) {
  if (status !== "succeeded" || !name || !/(?:^|__)apex_harness_issue$/.test(name)) return undefined;
  const envelope = decodeJson(output?.OkayOutput ?? output);
  const data = envelope?.structuredContent ?? envelope;
  const issue = data?.issue;
  return data?.ok === true && Number.isSafeInteger(issue?.number) &&
    issue.number >= 1 && issue.number <= 2147483647 && ["open", "closed"].includes(issue.state)
    ? { issueNumber: issue.number, state: issue.state, ok: true } : undefined;
}

function errorCode(output, status) {
  if (status !== "failed") return undefined;
  const envelope = decodeJson(output?.Error ?? output?.OkayOutput ?? output);
  const code = (envelope?.structuredContent ?? envelope)?.error;
  return typeof code === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(code) ? code : undefined;
}

function streamCallId(wireId) {
  if (typeof wireId !== "string" || wireId.length > 124) return null;
  const plain = safeIdentifier(wireId);
  if (plain) return plain;
  // Grok has emitted composite call IDs containing a newline. Match on the
  // original bytes internally and expose a stable identifier without controls.
  if (!/\r?\n/.test(wireId) || !safeIdentifier(wireId.replace(/\r?\n/g, ""))) return null;
  return `receipt:${createHash("sha256").update(wireId).digest("hex").slice(0, 32)}`;
}

/** Parse one locally captured Grok streaming-json invocation, excluding thoughts and raw tool output. */
export function readGrokStreamEvidence(output, { scan = false } = {}) {
  if (typeof output !== "string" || Buffer.byteLength(output) > MAX_TRANSCRIPT_BYTES) {
    throw new SyntaxError("Expected a bounded Grok CLI event stream.");
  }
  const rows = jsonLines(output);
  const ends = rows.filter((row) => row?.type === "end");
  const end = ends[0];
  if (!end || rows.length < 2 || ends.length !== 1 || rows.at(-1) !== end || !safeIdentifier(end.sessionId) ||
      typeof end.cwd !== "string" || !end.cwd || end.cwd.length > 4096 ||
      !safeIdentifier(end.stopReason)) {
    throw new SyntaxError("Expected one terminal Grok CLI event.");
  }
  const calls = new Map();
  const lines = [];
  let incomplete = rows[0]?.type !== "available_commands";
  for (const row of rows) {
    if (row?.type === "text" && typeof row.data === "string") lines.push(row.data);
    if (row?.type !== "tool_call" && row?.type !== "tool_call_update") {
      if (!STREAM_METADATA.has(row?.type) || (row.type === "text" && typeof row.data !== "string")) incomplete = true;
      continue;
    }
    const wireId = row.toolCallId;
    const id = streamCallId(wireId);
    if (!id) { incomplete = true; continue; }
    let call = calls.get(wireId);
    if (!call) {
      call = { id, name: safeIdentifier(row.toolName), status: "unknown" };
      calls.set(wireId, call);
    }
    const receipt = row.rawOutput;
    const mcp = receipt?.type === "MCP";
    if (mcp) {
      call.mcp = true;
      call.name = safeIdentifier(receipt.tool_name);
      call.server = safeIdentifier(receipt.server_name);
    }
    const logical = mcp ? resultStatus(receipt.output) : "unknown";
    const completion = row.status === "failed" || receipt?.is_error === true ? "failed"
      : row.status === "completed" && !mcp ? "succeeded" : "unknown";
    call.status = preferFailure([call.status, logical, completion]);
    if (mcp) {
      call.issue = issueReceipt(call.name, receipt.output, call.status);
      call.error = errorCode(receipt.output, call.status) || call.error;
    }
  }
  const toolCalls = [...calls.values()];
  const status = end.stopReason === "end_turn" ? "completed"
    : ["cancelled", "error", "failed"].includes(end.stopReason) ? "failed" : "unknown";
  const toolCoverage = !incomplete && status === "completed" && toolCalls.every((call) => call.status !== "unknown")
    ? "complete" : toolCalls.length ? "partial" : "unknown";
  const requestId = safeIdentifier(end.requestId);
  const evidence = boundedEvidence("page", [{ turnId: requestId, status, toolCoverage, toolCalls }]);
  const line = lines.join("");
  const message = scan ? scanText(line) : { text: safeTranscriptText(line) };
  message.text = message.text.trim();
  const tools = toolCalls.slice(-MAX_CALLS_PER_TURN).filter((call) => call.mcp)
    .map((call) => ({ id: call.id, tool: call.name, status: call.status,
      ...(call.server && { server: call.server }), ...(call.issue && { issue: call.issue }),
      ...(call.error && { error: call.error }) }));
  return { sessionId: end.sessionId, cwd: end.cwd, stopReason: end.stopReason, ...(requestId && { requestId }),
    items: message.text ? [{ role: "assistant", ...message }] : [], tools, evidence };
}

function transcriptPage(output, session, limit, cursor) {
  const { items, evidence } = cloudTranscript(output);
  const anchors = items.map(({ role, text }) => ({ role, text: limitTranscriptText(text, 4_000).text }));
  const digest = createHash("sha256")
    .update(JSON.stringify([session.repository, session.id, anchors, evidence])).digest("hex");
  const parsed = cursor ? TRANSCRIPT_CURSOR.exec(cursor) : null;
  const offset = parsed ? Number(parsed[1]) : 0;
  if (parsed && (parsed[2] !== digest || offset >= items.length)) {
    return failure("stale_cursor", "The Grok Cloud transcript cursor no longer matches this snapshot.");
  }
  const page = [];
  let characters = 0;
  for (const anchor of anchors.slice(offset, offset + limit)) {
    if (characters + anchor.text.length > 32_000) break;
    characters += anchor.text.length;
    page.push(items[offset + page.length]);
  }
  const next = offset + page.length;
  return {
    ok: true, source: SOURCE, session, items: page, evidence,
    transcriptCompleteness: { state: "unknown", reason: "provider_export_has_no_completion_marker" },
    pagination: { offset, exportedEntries: items.length },
    nextCursor: next < items.length ? `${next}.${digest}` : null,
  };
}

export async function readGrokSession({ root, operation, sessionId, limit = 20, cursor, signal, cliEnv }) {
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

  const binary = (cliEnv ?? process.env).APEX_GROK_BIN || "grok";
  const options = runOptions(root, signal, undefined, undefined, cliEnv);
  try {
    const version = await run(binary, ["--version"], options);
    // Older builds may interpret an unrecognized cloud subcommand as a prompt.
    const major = grokBuildMajor(version.stdout);
    if (major === 1) {
      return {
        ...failure("provider_unsupported", "Grok Build 1.x has no Cloud session commands."),
        next: "Use Grok Build 2.x on the MCP host for Cloud sessions, or grok-local for registered local sessions.",
      };
    }
    if (major === null || major < 2) {
      return failure("provider_version", "Grok Cloud reads require Grok Build 2.0 or later.");
    }

    if (operation === "list") {
      const result = await run(binary, ["cloud", "list", "--format", "json", "--repo", repository, "--limit", String(limit)], options);
      const rows = jsonLines(result.stdout);
      const items = rows.map((row) => agentSummary(row, repository)).filter(Boolean).slice(0, limit);
      return { ok: true, source: SOURCE, items, nextCursor: null, untrustedData: true,
        listCompleteness: { state: "bounded", limit, limitReached: rows.length >= limit } };
    }

    const result = await run(binary, ["cloud", "get", sessionId, "--format", "json"], options);
    const session = agentSummary(JSON.parse(result.stdout), repository);
    if (session?.id !== sessionId) {
      return failure("session_not_found", "The Grok Cloud session was not found in this repository.");
    }
    if (operation === "status") return { ok: true, source: SOURCE, session, untrustedData: true };

    const transcript = await run(binary, ["cloud", "transcript", sessionId, "--stdout"], runOptions(root, signal, MAX_TRANSCRIPT_BYTES, 25_000, cliEnv));
    return transcriptPage(transcript.stdout, session, limit, cursor);
  } catch (error) {
    if (error instanceof SyntaxError) return failure("provider_output", "Grok Build returned malformed Cloud data.");
    return processFailure(error, signal);
  }
}
