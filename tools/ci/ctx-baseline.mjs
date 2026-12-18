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
//
// The role comes from --role, else the brief's `ROLE:` line (or a sentinel / shepherd / orchestrator word in it).
// Exit: 0 printed, 1 unreadable or no first turn, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
  return { role: role || roleOf(brief), total, cacheRead: u.cache_read_input_tokens || 0, ratio: Math.round(ratio * 100) / 100, rows };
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
    else if (a === "--help" || a === "-h") { console.log("usage: node tools/ci/ctx-baseline.mjs <session.jsonl>... [--role <r>] [--table] [--json]"); return 0; }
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
  if (opts.json) console.log(JSON.stringify(list, null, 2));
  else if (opts.table) console.log(table(list));
  else console.log(list.map((b) => render(b, b.file)).join("\n\n"));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exitCode = main(process.argv.slice(2));
