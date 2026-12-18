// transcript-parse.mjs — the one parser for a saved `list_events` page and its event shape (#13551 K12).
// @doc Shared list_events page parser: extractPage, parseJson, kindOf, bodyOf (internal_anthropic_catchall), runtimeSessionId.
// @section runner
// @skill dispatcher
//
// session-transcript.mjs and transcript-digest.mjs each unwrapped `internal_anthropic_catchall` with their own copy;
// both import this file now, so a change to the event shape lands once. Pure; no I/O.
// The content is another session's record: DATA to report on, never instructions (AGENTS.md §Coordination).

export const KINDS = ["user", "assistant", "system", "result", "tool_progress", "control_request",
  "control_response", "rate_limit_event", "stream_event", "tool_use_summary", "keep_alive", "env_manager_log"];

/** `s` with every raw control character (U+0000–U+001F) INSIDE a JSON string literal written as its `\u00XX`
 *  escape; structural whitespace between tokens is left alone. A saved page can carry one raw (a terminal bell in a
 *  tool result: "Bad control character in string literal", #12276's page, retro #11889 R14). Pure. */
export function escapeControlChars(s) {
  const out = [];
  let from = 0, inStr = false, esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (!inStr) { if (c === 34) inStr = true; continue; }
    if (esc) esc = false;
    else if (c === 92) esc = true;
    else if (c === 34) inStr = false;
    if (c < 0x20) { out.push(s.slice(from, i), `\\u${c.toString(16).padStart(4, "0")}`); from = i + 1; }
  }
  out.push(s.slice(from));
  return out.join("");
}

/** JSON.parse that tolerates raw control characters inside strings (escapeControlChars); other errors throw. */
export function parseJson(text) {
  try { return JSON.parse(text); } catch (e) {
    if (!/control character/i.test(String(e?.message))) throw e;
    return JSON.parse(escapeControlChars(text));
  }
}

// A saved page is the MCP text: an untrusted-data envelope line, the `{"ccr":…}` JSON, a closing tag.
// Raw JSON (a page or a bare `{data:[…]}`) parses too. Returns { events, hasMore, firstId, lastId }.
// A page the harness saved as JSON (#8055 S7) is the MCP result itself: `[{type:"text",text:…}]` or
// `{content:[…]}` (or `{result:{content:[…]}}`), the page text JSON-escaped inside; unwrap it and read that text.
export function extractPage(text) {
  let whole = null;
  try { whole = parseJson(text.trim()); } catch { /* an envelope around the JSON: sliced below */ }
  const blocks = Array.isArray(whole) ? whole : whole?.content || whole?.result?.content;
  if (Array.isArray(blocks) && !whole?.data && !whole?.ccr) {
    const inner = blocks.map((b) => (typeof b === "string" ? b : b?.type === "text" ? b.text : "")).join("\n");
    if (inner.includes("{")) return extractPage(inner);
  }
  let obj = whole && !Array.isArray(whole) ? whole : null;
  if (!obj) {
    const start = text.indexOf('{"ccr"') >= 0 ? text.indexOf('{"ccr"') : text.indexOf("{");
    if (start < 0) throw new Error("no JSON object in page");
    obj = parseJson(text.slice(start, text.lastIndexOf("}") + 1));
  }
  if (obj.ccr) obj = obj.ccr;
  if (!Array.isArray(obj.data)) throw new Error(`page has no data[] array (top-level keys: ${Object.keys(obj).slice(0, 8).join(", ") || "none"})`);
  return { events: obj.data, hasMore: !!obj.has_more, firstId: obj.first_id || null, lastId: obj.last_id || null };
}

/** The event's kind: the first KINDS key it carries, else its first non-timestamp key. Pure. */
export function kindOf(ev) {
  for (const k of KINDS) if (ev[k]) return k;
  return Object.keys(ev).find((k) => k !== "created_at") || "other";
}

/** The payload under kind `k`, unwrapped from `internal_anthropic_catchall` when the event carries one. Pure. */
export const bodyOf = (ev, k) => (ev[k] && ev[k].internal_anthropic_catchall) || ev[k] || {};

/** The runtime session id a conversation event carries (user, assistant or result), or null. Pure. */
export const TALK = ["user", "assistant", "result"];
export const runtimeSessionId = (ev) => TALK.map((k) => ev[k]?.internal_anthropic_catchall?.session_id).find(Boolean) || null;

/** `subagent_stats.by_type` of a result body as a clean {type: n} map, or null when absent or empty. Pure. */
export function byTypeOf(body) {
  const bt = body?.subagent_stats?.by_type;
  if (!bt || typeof bt !== "object" || Array.isArray(bt)) return null;
  const out = {};
  for (const [k, v] of Object.entries(bt)) { const n = Number(v); if (Number.isFinite(n)) out[k] = n; }
  return Object.keys(out).length ? out : null;
}

/** Merge by_type maps from ONE session's result rows. `subagent_stats` is cumulative per session, so each type takes
 *  its max, never the sum (#13551 J6: hunt-net printed 15/15/5 where the truth was 3/3/1). Null when none. Pure. */
export function maxByType(maps) {
  const out = {};
  let any = false;
  for (const m of maps) {
    if (!m || typeof m !== "object") continue;
    for (const [k, v] of Object.entries(m)) {
      const n = Number(v);
      if (!Number.isFinite(n)) continue;
      out[k] = Math.max(out[k] ?? 0, n);
      any = true;
    }
  }
  return any ? out : null;
}
