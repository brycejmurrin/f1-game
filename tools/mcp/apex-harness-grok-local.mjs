/** @doc Replay host-registered Grok CLI headless streams without resuming a session. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import path from "node:path";
import { readGrokStreamEvidence } from "./apex-harness-grok.mjs";
import { limitTranscriptText, TRANSCRIPT_TEXT_LIMIT } from "./apex-harness-text.mjs";

const SOURCE = "grok-local-stream-replay";
const REGISTRY = "APEX_GROK_LOCAL_REGISTRY";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const CURSOR = /^([1-9]\d{0,4})\.([0-9a-f]{64})$/;
const MAX_SESSIONS = 32;
const MAX_FILES = 8;
const REGISTRY_BYTES = 64 * 1024;
const STREAM_BYTES = 1024 * 1024;

const fail = (error, message) => ({ ok: false, source: SOURCE, error, message });
const absolute = (value) => typeof value === "string" && path.isAbsolute(value);

export function grokLocalCapability(env) {
  return { provider: "grok-local", source: SOURCE, configured: absolute(env[REGISTRY]),
    scope: "exact host-registered checkout and Grok session", requires: [REGISTRY],
    listPagination: true, transcriptPagination: true };
}

async function boundedFile(file, limit, signal) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile()) throw new Error("expected a regular file");
    if (stat.size > limit) throw new RangeError("file exceeds limit");
    const buffer = Buffer.alloc(limit + 1);
    let total = 0;
    while (total <= limit) {
      signal.throwIfAborted();
      const { bytesRead } = await fd.read(buffer, total, buffer.length - total, total);
      if (!bytesRead) return buffer.subarray(0, total).toString("utf8");
      total += bytesRead;
    }
    throw new RangeError("file exceeds limit");
  } finally {
    await fd.close();
  }
}

async function loadRegistry(file, signal) {
  const { sessions } = JSON.parse(await boundedFile(file, REGISTRY_BYTES, signal));
  if (!Array.isArray(sessions) || sessions.length > MAX_SESSIONS) throw new Error("invalid registry");
  const ids = new Set();
  for (const entry of sessions) {
    if (typeof entry?.sessionId !== "string" || !UUID.test(entry.sessionId) || ids.has(entry.sessionId)
      || !absolute(entry.checkout) || !absolute(entry.cwd) || !Array.isArray(entry.streams)
      || !entry.streams.length || entry.streams.length > MAX_FILES || !entry.streams.every(absolute)
      || new Set(entry.streams).size !== entry.streams.length) throw new Error("invalid registration");
    ids.add(entry.sessionId);
  }
  return sessions;
}

async function registeredCwd(entry, checkout, readOrigin, signal) {
  try {
    if (await realpath(entry.checkout) !== checkout) return null;
    const cwd = await realpath(entry.cwd);
    if (cwd === checkout) return cwd;
    const [expected, actual] = await Promise.all([readOrigin(checkout, signal), readOrigin(cwd, signal)]);
    return expected && actual === expected ? cwd : null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

function paginate(rows, cursor, limit, scope, anchors = rows) {
  const digest = createHash("sha256").update(JSON.stringify([scope, anchors])).digest("hex");
  const parsed = cursor && CURSOR.exec(cursor);
  const start = parsed ? Number(parsed[1]) : 0;
  if (cursor && (!parsed || parsed[2] !== digest || start >= rows.length)) return null;
  const end = start + limit;
  return { rows: rows.slice(start, end), nextCursor: end < rows.length ? `${end}.${digest}` : null };
}

async function replay(entry, cwd, signal) {
  const turns = [];
  const knownTurnIds = new Set();
  for (const file of entry.streams) {
    const output = readGrokStreamEvidence(await boundedFile(file, STREAM_BYTES, signal), { scan: true });
    if (output.sessionId !== entry.sessionId || !absolute(output.cwd) || await realpath(output.cwd) !== cwd) return null;
    const turn = output.evidence.turns[0];
    if (turn.turnId && knownTurnIds.has(turn.turnId)) throw new Error("duplicate turn ID");
    if (turn.turnId) knownTurnIds.add(turn.turnId);
    turns.push({ ...turn, stopReason: output.stopReason, mcpTools: output.tools,
      items: output.items.map((row) => ({ ...row, turnId: turn.turnId })) });
  }
  return turns;
}

export async function readGrokLocalSession({ root, operation, sessionId, limit, cursor, signal, env, readOrigin }) {
  if (!env[REGISTRY]) return fail("scope_required", `Configure ${REGISTRY} on the MCP host.`);
  if (!absolute(env[REGISTRY])) return fail("scope_required", `${REGISTRY} must name an absolute registry file.`);
  if (operation !== "list" && (typeof sessionId !== "string" || !UUID.test(sessionId))) {
    return fail("bad_args", "Use a registered local Grok session UUID.");
  }
  let entries;
  let checkout;
  try {
    entries = await loadRegistry(env[REGISTRY], signal);
    checkout = await realpath(root);
  } catch {
    signal.throwIfAborted();
    return fail("registry_invalid", "The Grok local registry or MCP checkout could not be read.");
  }

  if (operation === "list") {
    const registered = [];
    for (const entry of entries) {
      if (await registeredCwd(entry, checkout, readOrigin, signal)) registered.push({ id: entry.sessionId });
    }
    const page = paginate(registered, cursor, limit, [checkout, operation]);
    return page ? { ok: true, source: SOURCE, items: page.rows, nextCursor: page.nextCursor }
      : fail("stale_cursor", "The Grok local registry changed. Restart at the first page.");
  }

  const entry = entries.find((candidate) => candidate.sessionId === sessionId);
  const cwd = entry && await registeredCwd(entry, checkout, readOrigin, signal);
  if (!cwd) return fail("session_out_of_scope", "The Grok local session is outside this checkout's registrations.");

  let turns;
  try {
    turns = await replay(entry, cwd, signal);
  } catch (error) {
    signal.throwIfAborted();
    return error instanceof RangeError ? fail("output_limit", "A Grok local stream exceeded the read limit.")
      : fail("provider_output", "A Grok local stream could not be read or lacked terminal evidence.");
  }
  if (!turns) return fail("session_out_of_scope", "A recorded Grok turn does not match its registered session and working directory.");
  const summaries = turns.map(({ items, ...summary }) => summary);
  const session = { id: sessionId, status: summaries.at(-1).status, stopReason: summaries.at(-1).stopReason,
    statusScope: "last_registered_turn" };
  const evidence = { scope: "session", provenance: "registered_streams", turns: summaries };
  if (operation === "status") return { ok: true, source: SOURCE, session, evidence };

  const messages = turns.flatMap((turn) => turn.items);
  const anchors = messages.map(({ role, text, turnId }) => ({ role, text: limitTranscriptText(text, TRANSCRIPT_TEXT_LIMIT).text, turnId }));
  const page = paginate(messages, cursor, limit, [checkout, sessionId, summaries], anchors);
  if (!page) return fail("stale_cursor", "The Grok local transcript changed. Restart at the first page.");
  return { ok: true, source: SOURCE, session, items: page.rows, nextCursor: page.nextCursor, evidence };
}
