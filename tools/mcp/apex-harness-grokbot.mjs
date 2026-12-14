/** @doc Read an account's Grok Bot bots, their setup and chat transcript pages (GrokBotService, read-only). */
import { createHash } from "node:crypto";
import { cleanHarnessText, limitTranscriptText } from "./apex-harness-text.mjs";

// Grok Bot is xAI's assistant app; its bots run on Grok Build (formerly Cursor). The app talks Connect-JSON to
// api2.cursor.sh with a session token; an account's Grok Build API key exchanges for one. Only List*/Get* methods
// are called here: this module never sends a message, edits a bot or runs a routine.
export const GROK_BOT_SOURCE = "grok-bot-api";
const API = "https://api2.cursor.sh";
export const grokBotId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SEQ = /^[1-9][0-9]{0,15}$/;
const LIST_CURSOR = /^([a-f0-9]{64})\.([1-9]\d{0,7})$/;
const MAX_BODY = 16 * 1024 * 1024;
const TOKEN_TTL_MS = 10 * 60_000;
const SETUP_TEXT_LIMIT = 4_000;
const tokens = new Map();

export class GrokBotError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const statusCodes = { 401: "provider_auth_failed", 403: "provider_auth_failed", 404: "session_not_found", 429: "rate_limited" };

/** Read at most `max` bytes of a response body, cancelling the stream at the cap instead of buffering it whole. */
async function boundedText(response, max) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => {});
      throw new GrokBotError("output_limit", "The Grok Bot response exceeded the read size limit.");
    }
    text += decoder.decode(value, { stream: true });
  }
}

async function post(fetchImpl, path, bearer, body, signal) {
  let response;
  try {
    // A redirect would re-send the bearer to wherever it points: refuse it like the sibling control modules do.
    response = await fetchImpl(new URL(path, API), {
      method: "POST", signal, redirect: "error",
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new GrokBotError("provider_error", "The Grok Bot API request failed.");
  }
  if (!response.ok) {
    await response.body?.cancel?.();
    throw new GrokBotError(statusCodes[response.status] ?? "provider_error", `The Grok Bot API returned HTTP ${response.status}.`);
  }
  const text = await boundedText(response, MAX_BODY);
  try { return JSON.parse(text || "{}"); }
  catch { throw new GrokBotError("provider_error", "The Grok Bot API returned malformed JSON."); }
}

const tokenId = (key) => createHash("sha256").update(key).digest("hex");

/** Exchange the account's API key for a session token, cached per key for ten minutes (keyed by its hash). */
async function sessionToken(key, fetchImpl, signal, now = Date.now()) {
  const id = tokenId(key);
  const cached = tokens.get(id);
  if (cached && cached.until > now) return cached.token;
  const body = await post(fetchImpl, "/auth/exchange_user_api_key", key, {}, signal);
  if (typeof body.accessToken !== "string" || !body.accessToken) {
    throw new GrokBotError("provider_auth_failed", "The API key did not exchange for a Grok Bot session.");
  }
  tokens.set(id, { token: body.accessToken, until: now + TOKEN_TTL_MS });
  return body.accessToken;
}

export function clearGrokBotTokens() { tokens.clear(); }

/** A method call rejected with an auth error drops the cached session token and re-exchanges the key once. */
export function grokBotClient({ key, fetchImpl = fetch, signal }) {
  return async (method, body = {}) => {
    const path = `/aiserver.v1.GrokBotService/${method}`;
    const token = await sessionToken(key, fetchImpl, signal);
    try { return await post(fetchImpl, path, token, body, signal); }
    catch (error) {
      if (error?.code !== "provider_auth_failed") throw error;
      const id = tokenId(key);
      if (tokens.get(id)?.token === token) tokens.delete(id);
      return post(fetchImpl, path, await sessionToken(key, fetchImpl, signal), body, signal);
    }
  };
}

const iso = (ms) => {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : null;
};
const clip = (value, max = SETUP_TEXT_LIMIT) => limitTranscriptText(cleanHarnessText(value), max);

export function botSummary(agent) {
  return {
    id: agent.agentId, name: cleanHarnessText(agent.name ?? ""), kind: String(agent.kind ?? "").replace(/^GROK_BOT_AGENT_KIND_/, "").toLowerCase(),
    visibility: String(agent.visibility ?? "").replace(/^GROK_BOT_AGENT_VISIBILITY_/, "").toLowerCase(),
    owner: agent.viewerIsOwner === true, createdAt: iso(agent.createdAtMs), updatedAt: iso(agent.updatedAtMs),
  };
}

function parseRecord(json) {
  try { const value = JSON.parse(json); return value && typeof value === "object" ? value : {}; }
  catch { return {}; }
}

/** One transcript entry as a row: the app stores each entry's JSON base64-encoded in `body`. */
export function entryRow(entry) {
  let body = {};
  try { body = JSON.parse(Buffer.from(String(entry.body ?? ""), "base64").toString("utf8")) ?? {}; }
  catch { body = {}; }
  const kind = String(entry.entryKind ?? body.kind ?? "unknown");
  let role = "system", text;
  if (kind === "send-message") { role = "user"; text = body.message?.content; }
  else if (kind === "message") { role = body.role === "user" ? "user" : "assistant"; text = body.content; }
  else if (kind === "event") text = ["[event]", body.event?.type, body.event?.action, body.event?.automationName].filter(Boolean).join(" ");
  else if (kind === "user-attachment") { role = "user"; text = `[attachment] ${body.file_name ?? ""}`.trim(); }
  else text = `[${kind}]`;
  return {
    id: String(entry.entryId ?? entry.seq), seq: Number(entry.seq), kind, role,
    ...(body.author?.name && { author: cleanHarnessText(body.author.name) }),
    at: iso(body.timestampMs), text: cleanHarnessText(typeof text === "string" ? text : ""),
  };
}

async function findBot(call, sessionId) {
  const { agents = [] } = await call("ListGrokBotAgents", {});
  const agent = agents.find((row) => row.agentId === sessionId);
  if (!agent) throw new GrokBotError("session_not_found", "No Grok Bot bot with this id is visible to the selected account.");
  return agent;
}

/** `list` pages bots, `status` returns a bot's setup, `transcript` pages its chat backwards from the newest entry. */
export async function readGrokBot({ operation, sessionId, limit = 15, cursor, signal, fetchImpl = fetch, selected }) {
  const key = selected?.key;
  if (!key) return { ok: false, source: GROK_BOT_SOURCE, error: "scope_required", message: "Select a named grok-bot account (a Grok Build API key)." };
  const call = grokBotClient({ key, fetchImpl, signal });
  if (operation === "list") {
    const match = cursor === undefined ? null : LIST_CURSOR.exec(cursor);
    if (cursor !== undefined && !match) throw new GrokBotError("stale_cursor", "Restart the bot list at the first page.");
    const { agents = [] } = await call("ListGrokBotAgents", {});
    const rows = agents.filter((row) => typeof row?.agentId === "string" && grokBotId.test(row.agentId)).map(botSummary);
    const stamp = createHash("sha256").update(JSON.stringify(rows.map(({ id }) => id))).digest("hex");
    const offset = match ? Number(match[2]) : 0;
    if (match && (match[1] !== stamp || offset >= rows.length)) {
      throw new GrokBotError("stale_cursor", "The bot list changed. Restart at the first page.");
    }
    const end = offset + limit;
    return { ok: true, source: GROK_BOT_SOURCE, items: rows.slice(offset, end), nextCursor: rows.length > end ? `${stamp}.${end}` : null,
      listCompleteness: { state: "complete", total: rows.length } };
  }
  const agent = await findBot(call, sessionId);
  if (operation === "status") {
    const [page, skills, routines] = await Promise.all([
      call("GetGrokBotAgentPage", { agentId: sessionId }),
      call("ListGrokBotAgentSkills", { agentId: sessionId }),
      call("ListGrokBotAgentRoutines", { agentId: sessionId }),
    ]);
    const instructions = clip(page.knowledge?.instructions ?? "");
    return { ok: true, source: GROK_BOT_SOURCE, session: {
      ...botSummary(agent), description: clip(agent.description ?? "", 600).text,
      instructions: instructions.text, instructionsTruncated: instructions.textTruncated === true,
      skills: (skills.skills ?? []).map((skill) => ({ name: cleanHarnessText(skill.name ?? ""), description: clip(skill.description ?? "", 600).text })),
      routines: (routines.routines ?? []).map((routine) => {
        const record = parseRecord(routine.recordJson);
        return { name: cleanHarnessText(routine.name ?? record.name ?? ""), trigger: cleanHarnessText(routine.triggerDescription ?? ""),
          schedule: routine.schedule || null, enabled: record.isEnabled !== false, lastRunAt: record.lastRunAt ?? null };
      }),
    }, untrustedData: true };
  }
  if (cursor !== undefined && !SEQ.test(cursor)) throw new GrokBotError("stale_cursor", "Restart the transcript at the newest page.");
  const { entries = [] } = await call("ListGrokBotTranscriptEntries", { agentId: sessionId, limit, ...(cursor && { beforeSeq: cursor }) });
  const rows = entries.filter((entry) => SEQ.test(String(entry?.seq))).map(entryRow).sort((a, b) => a.seq - b.seq);
  const oldest = rows[0]?.seq;
  return { ok: true, source: GROK_BOT_SOURCE, items: rows,
    nextCursor: rows.length >= limit && oldest > 1 && (cursor === undefined || oldest < Number(cursor)) ? String(oldest) : null,
    order: "oldest-first within a page; pages walk back in time" };
}
