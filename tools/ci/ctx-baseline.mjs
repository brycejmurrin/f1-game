#!/usr/bin/env node
// ctx-baseline.mjs — what a fresh session's first turn is made of, per role (#13310 Step 0).
// @doc A transcript's first-turn context by part: system prompt, tool schemas per server, listings, brief.
// @skill dispatcher
//
// A local Claude Code transcript (`~/.claude/projects/<cwd>/<session>.jsonl`) records, before the first assistant
// turn, the injected blocks (attachments: deferred-tool names, MCP server instructions, skills and agent listings,
// CLAUDE.md/AGENTS.md, SessionStart hook output) and a `prompt_snapshot` holding the system prompt and the tool
// schemas sent on the wire. The first main-thread assistant `usage` block is the measured total (input + cache read +
// cache write, the measure of session-transcript.mjs --ctx). Each component's share is its character count over the
// session's chars-per-token ratio (sum of component chars / measured total), so the rows add up to the measured
// total; a row is an estimate, the total is not.
//
//   node tools/ci/ctx-baseline.mjs <session.jsonl>... [--role <r>]     # one breakdown per transcript
//   node tools/ci/ctx-baseline.mjs <session.jsonl>... --table           # one markdown table, one column per transcript
//   node tools/ci/ctx-baseline.mjs <session.jsonl>... --json
//   node tools/ci/ctx-baseline.mjs <session.jsonl>... --role <r> --suggest-stop-at [--work <N>k]   # a STOP AT (#13527)
//
// --suggest-stop-at sizes a role's STOP AT from its measured boots: p90 of the transcripts' first-turn context (the
// peak main-thread context before the session's second user message: boot, skill loads, a sentinel's handover and
// subscribes, #13527) × 1.3, plus the role's work budget (--work, else from fleet-roles.json `context.caps`: a
// `start+<N>k` cap's N, or an absolute cap less the role's `firstTurnK`). It prints the cap in the form the role's
// cap uses (`start+<N>k`, or `<N>k` for an absolute one such as the sentinel's); fleet-roles.json is not edited.
//
// The role comes from --role, else the brief's `ROLE:` line (or a sentinel / shepherd / orchestrator word in it).
// Exit: 0 printed, 1 unreadable or no first turn, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROLES_FILE } from "./lib/roles.mjs";

/** The display name of an MCP server whose id is an opaque connector uuid: the first words of its instructions. */
const CONNECTORS = [[/^Claude Docs/i, "claude-docs"], [/Drive/, "google-drive"], [/TinyFish/, "tinyfish"], [/Context7/, "context7"]];

/** Characters of text in any JSON value (string leaves only, so keys and punctuation are not counted twice). */
export function textLen(v) {
  if (v == null) return 0;
  if (typeof v === "string") return v.length;
  if (Array.isArray(v)) return v.reduce((n, x) => n + textLen(x), 0);
  if (typeof v === "object") return Object.values(v).reduce((n, x) => n + textLen(x), 0);
  return String(v).length;
}

/** `mcp__<server>__<tool>` → server, else "builtin". */
export const serverOf = (name) => /^mcp__(.+?)__/.exec(String(name || ""))?.[1] || "builtin";

const firstUserText = (lines) => {
  for (const e of lines) {
    if (e.type !== "user" || e.isSidechain || e.isMeta) continue;
    const c = e.message?.content;
    const t = typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "";
    if (t) return t;
  }
  return "";
};

/** The role a brief names. */
export function roleOf(brief) {
  const m = /^ROLE:\s*([\w-]+)/m.exec(brief);
  if (m) return m[1].toLowerCase();
  for (const r of ["sentinel", "shepherd", "orchestrator", "sync"]) if (new RegExp(`\\b${r}\\b`, "i").test(brief)) return r;
  return brief ? "unknown" : "bryce";
}

/** Pure: parsed transcript lines → { role, total, ratio, rows: [{ part, chars, tokens }] } or null with no first turn. */
export function baseline(lines, { role } = {}) {
  const firstAsst = lines.findIndex((e) => e.type === "assistant" && !e.isSidechain && e.message?.usage);
  if (firstAsst < 0) return null;
  const u = lines[firstAsst].message.usage;
  const total = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  const pre = lines.slice(0, firstAsst);
  const parts = new Map();
  const add = (part, chars) => { if (chars > 0) parts.set(part, (parts.get(part) || 0) + chars); };
  const label = new Map();
  for (const e of pre) {
    const a = e.attachment;
    if (a?.type !== "mcp_instructions_delta") continue;
    for (const b of a.addedBlocks || []) {
      const id = /^## (\S+)/.exec(b)?.[1];
      const body = b.replace(/^## \S+\n/, "");
      const name = CONNECTORS.find(([re]) => re.test(body.slice(0, 200)))?.[1] || id;
      if (id) label.set(id, name);
    }
  }
  const nameOf = (server) => label.get(server) || server;
  // The harness may write the tool-carrying snapshot after the first turn; the first snapshot holding each field is
  // what the first request carried (the start-up tool set does not change before a ToolSearch load).
  const snaps = lines.filter((e) => e.attachment?.type === "prompt_snapshot").map((e) => e.attachment);
  add("system prompt", textLen(snaps.find((a) => a.systemPrompt)?.systemPrompt));
  for (const t of snaps.find((a) => Array.isArray(a.tools))?.tools || []) if (!t.defer_loading) add(`tool schemas: ${nameOf(serverOf(t.name))}`, textLen(t));
  for (const e of pre) {
    const a = e.attachment;
    if (!a) continue;
    if (a.type === "deferred_tools_delta") {
      for (const n of a.addedNames || []) add(`deferred listing: ${nameOf(serverOf(n))}`, n.length + 1);
    } else if (a.type === "mcp_instructions_delta") {
      for (const b of a.addedBlocks || []) add(`mcp instructions: ${nameOf(/^## (\S+)/.exec(b)?.[1] || "?")}`, b.length);
    } else if (a.type === "skill_listing") add("skills listing", textLen(a.content));
    else if (a.type === "agent_listing_delta") add("agent-type listing", textLen(a.addedLines));
    else if (a.type === "instructions") add("CLAUDE.md + AGENTS.md + memory", textLen(a.files));
    else if (a.type === "hook_success" || a.type === "hook_additional_context") add("SessionStart hook output", textLen(a.content));
    else if (!["prompt_snapshot", "deferred_tools_record", "command_permissions", "queue-operation"].includes(a.type)) add("other injected blocks", textLen(a));
  }
  const brief = firstUserText(pre);
  add("brief (first user message)", brief.length);
  const chars = [...parts.values()].reduce((n, c) => n + c, 0);
  const ratio = chars && total ? chars / total : 4;
  const rows = [...parts].map(([part, c]) => ({ part, chars: c, tokens: Math.round(c / ratio) })).sort((a, b) => b.tokens - a.tokens);
  return { role: role || roleOf(brief), total, firstTurn: firstTurnPeak(lines, firstAsst, total), cacheRead: u.cache_read_input_tokens || 0, ratio: Math.round(ratio * 100) / 100, rows };
}

const usageTotal = (u) => (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
/** A genuine next user turn: a main-thread, non-meta user message that is not only tool results. */
const isUserTurn = (e) => e.type === "user" && !e.isSidechain && !e.isMeta && (typeof e.message?.content === "string"
  ? !!e.message.content : Array.isArray(e.message?.content) && e.message.content.some((b) => b.type !== "tool_result"));

/** Pure: the peak main-thread context of the first turn, from the first assistant usage up to the next user turn
 *  (the boot a session pays before any work: #13527's sentinel booted at 185k though its first request was ~100k). */
export function firstTurnPeak(lines, firstAsst, total) {
  let peak = total;
  for (let i = firstAsst + 1; i < lines.length; i++) {
    const e = lines[i];
    if (isUserTurn(e)) break;
    if (e.type === "assistant" && !e.isSidechain && e.message?.usage) peak = Math.max(peak, usageTotal(e.message.usage));
  }
  return peak;
}

/** Nearest-rank percentile (p in 0..100) of a number list; NaN for none. Pure. */
export function percentile(xs, p) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length, Math.max(1, Math.ceil((p / 100) * s.length))) - 1] : NaN;
}

/** The fleet-roles `context` key for a transcript role (`pr-sentinel` → `sentinel`), or the role itself. Pure. */
export function capKey(role, caps = {}) {
  const r = String(role || "").toLowerCase();
  if (r in caps) return r;
  return Object.keys(caps).find((key) => new RegExp(`\\b${key}\\b`).test(r)) || r;
}

/** Pure: the role's work budget in k: an explicit `workK`, else its cap (`start+<N>k` → N; `<N>k` → N − firstTurnK). */
export function workBudgetK(role, ctx = {}, workK) {
  if (Number.isFinite(workK)) return { workK, cap: null, why: "--work" };
  const key = capKey(role, ctx.caps), cap = ctx.caps?.[key];
  const rel = /^start\+(\d+)k$/.exec(String(cap || "")), abs = /^(\d+)k$/.exec(String(cap || ""));
  if (rel) return { workK: +rel[1], cap, why: `${key} cap ${cap}` };
  if (abs && Number.isFinite(ctx.firstTurnK?.[key])) return { workK: Math.max(0, +abs[1] - ctx.firstTurnK[key]), cap, why: `${key} cap ${cap} − firstTurnK ${ctx.firstTurnK[key]}k` };
  return null;
}

/** Pure: transcripts' baselines → the suggested STOP AT: ceil(p90 first turn × 1.3 + work) k, written as `<N>k` when the
 *  role's cap is absolute, else `start+<N>k` with N = the suggestion less the p90 boot (the start it is added to). */
export function suggestStopAt(list, { role, ctx = {}, workK } = {}) {
  const r = role || list[0]?.role;
  const budget = workBudgetK(r, ctx, workK);
  if (!budget) return null;
  const p90K = percentile(list.map((b) => b.firstTurn ?? b.total), 90) / 1000;
  const stopK = Math.ceil(p90K * 1.3 + budget.workK);
  const absolute = /^\d+k$/.test(String(budget.cap || ""));
  const stopAt = absolute ? `${stopK}k` : `start+${Math.max(0, stopK - Math.floor(p90K))}k`;
  const ceilK = Number.isFinite(ctx.autocompactK) ? ctx.autocompactK - (ctx.marginK || 0) : null;
  return { role: r, n: list.length, p90K: Math.round(p90K * 10) / 10, workK: budget.workK, why: budget.why, stopK, stopAt, overAutocompact: ceilK != null && stopK > ceilK ? ceilK : null };
}

export function renderSuggestion(s) {
  const out = [`= ctx-baseline suggest ${s.role} STOP AT: ${s.stopAt}`,
    `  p90 first turn ${s.p90K}k over ${s.n} transcript(s) × 1.3 + work ${s.workK}k (${s.why}) = ${s.stopK}k`];
  if (s.overAutocompact != null) out.push(`  warn: ${s.stopK}k is above autocompact − margin (${s.overAutocompact}k): the session compacts before it rotates; cut the boot`);
  return out.join("\n");
}

/** Rows grouped by kind (tool schemas / deferred listing / mcp instructions → one row each) for the table. */
export function grouped(b) {
  const g = new Map();
  for (const r of b.rows) {
    const k = r.part.replace(/^(tool schemas|deferred listing|mcp instructions): .*/, "$1");
    g.set(k, (g.get(k) || 0) + r.tokens);
  }
  return g;
}

const k = (n) => `${(n / 1000).toFixed(1)}k`;

export function render(b, file = "") {
  const out = [`= ctx-baseline ${b.role} ${file ? path.basename(file) + " " : ""}first turn ${k(b.total)} (cache read ${k(b.cacheRead)}; ${b.ratio} chars/token)`];
  for (const r of b.rows) out.push(`${k(r.tokens).padStart(7)}  ${r.part}`);
  return out.join("\n");
}

/** One markdown table: a row per component (detail rows indented under their group), a column per transcript. */
export function table(list) {
  const names = [...new Set(list.flatMap((b) => b.rows.map((r) => r.part)))];
  const groups = [...new Set(names.map((n) => n.replace(/: .*/, "")))];
  const head = `| component | ${list.map((b) => b.role).join(" | ")} |\n|---|${list.map(() => "--:").join("|")}|`;
  const cell = (b, part) => { const r = b.rows.find((x) => x.part === part); return r ? k(r.tokens) : "–"; };
  const lines = [head, `| **first turn (measured)** | ${list.map((b) => `**${k(b.total)}**`).join(" | ")} |`];
  for (const g of groups) {
    const members = names.filter((n) => n.replace(/: .*/, "") === g);
    if (members.length === 1 && members[0] === g) { lines.push(`| ${g} | ${list.map((b) => cell(b, g)).join(" | ")} |`); continue; }
    lines.push(`| ${g} (all) | ${list.map((b) => k(grouped(b).get(g) || 0)).join(" | ")} |`);
    for (const m of members) lines.push(`| · ${m.slice(g.length + 2)} | ${list.map((b) => cell(b, m)).join(" | ")} |`);
  }
  return lines.join("\n");
}

export function readJsonl(file) {
  return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

function main(argv) {
  const files = [], opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") opts.json = true;
    else if (a === "--table") opts.table = true;
    else if (a === "--role") opts.role = argv[++i];
    else if (a === "--suggest-stop-at") opts.suggest = true;
    else if (a === "--work") { const m = /^(\d+)k?$/.exec(argv[++i] || ""); if (!m) { console.error("--work takes <N>k"); return 2; } opts.workK = +m[1]; }
    else if (a === "--roles-file") opts.rolesFile = argv[++i];
    else if (a === "--help" || a === "-h") { console.log("usage: node tools/ci/ctx-baseline.mjs <session.jsonl>... [--role <r>] [--table] [--json] [--suggest-stop-at [--work <N>k] [--roles-file <f>]]"); return 0; }
    else if (a.startsWith("--")) { console.error(`unknown flag ${a}`); return 2; }
    else files.push(a);
  }
  if (!files.length) { console.error("usage: node tools/ci/ctx-baseline.mjs <session.jsonl>... [--role <r>] [--table] [--json]"); return 2; }
  const list = [];
  for (const f of files) {
    let b;
    try { b = baseline(readJsonl(f), { role: opts.role }); } catch (e) { console.error(`= ctx-baseline unreadable ${f}: ${e.message}`); return 1; }
    if (!b) { console.error(`= ctx-baseline no-first-turn ${f}`); return 1; }
    list.push({ ...b, file: f });
  }
  if (opts.suggest) {
    let ctx = {};
    try { ctx = JSON.parse(fs.readFileSync(opts.rolesFile || ROLES_FILE, "utf8")).context || {}; } catch (e) { if (opts.workK == null) { console.error(`= ctx-baseline unreadable roles file: ${e.message}`); return 1; } }
    const s = suggestStopAt(list, { role: opts.role, ctx, workK: opts.workK });
    if (!s) { console.error(`= ctx-baseline no-work-budget ${opts.role || list[0].role}: no start+<N>k or absolute cap with a firstTurnK for this role; pass --work <N>k`); return 2; }
    console.log(opts.json ? JSON.stringify(s, null, 2) : renderSuggestion(s));
    return 0;
  }
  if (opts.json) console.log(JSON.stringify(list, null, 2));
  else if (opts.table) console.log(table(list));
  else console.log(list.map((b) => render(b, b.file)).join("\n\n"));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exitCode = main(process.argv.slice(2));
